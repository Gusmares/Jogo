/* NEON COAST — Cabelo em cascas + highlight anisotrópico (estilo fios, barato).
   Cascas = cópia da geo com push na normal (bind pose), NÃO scale no root.
   Alpha: sem mip-bleed + cobertura suave — evita furo pro céu (mancha clara) / pele (faixa laranja). */
'use strict';

const CabeloFios = (() => {
  const SHELLS = 2;
  const SHELL_PUSH = [0.0012, 0.0024]; /* metros — volume sem afastar do couro */
  const HAIR = {
    roughness: 0.68,
    metalness: 0.0,
    aniso: 0.48,
    shine: 0.22,
    shift: 0.08,
    tint: new THREE.Color(0.045, 0.035, 0.03),
    alphaCut: 0.05
  };

  function chainCompile(mat, patch, key) {
    const fn = function (shader, renderer) { patch(shader); };
    mat.onBeforeCompile = fn;   /* setter do fog (post.js) cria _fdW */
    const baseKey = 'cabeloFios|' + key;
    mat.customProgramCacheKey = function () { return baseKey; };
  }

  /* MH hair atlas: mipmaps misturam alpha do fundo preto → alphaTest fura a malha (céu/pele). */
  function prepMap(map) {
    if (!map) return map;
    if (!map.userData) map.userData = {};
    if (map.userData.cabeloPrep) return map;
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    map.anisotropy = 1;
    map.needsUpdate = true;
    map.userData.cabeloPrep = true;
    return map;
  }

  function patchHair(shader) {
    if (/uHairAniso/.test(shader.fragmentShader)) return;
    shader.uniforms.uHairAniso = { value: HAIR.aniso };
    shader.uniforms.uHairShine = { value: HAIR.shine };
    shader.uniforms.uHairShift = { value: HAIR.shift };
    shader.uniforms.uHairTint = { value: HAIR.tint };
    shader.fragmentShader =
      'uniform float uHairAniso;uniform float uHairShine;uniform float uHairShift;uniform vec3 uHairTint;\n' +
      shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
{
  /* cobertura: fio semi-transparente vira tint escuro (não fura p/ céu nem pele SSS) */
  float hairA = diffuseColor.a;
  float hairKeep = smoothstep(0.02, 0.28, hairA);
  float hairFill = smoothstep(0.01, 0.12, hairA);
  diffuseColor.rgb = mix(uHairTint * 0.55, diffuseColor.rgb * uHairTint * 2.2, hairKeep);
  diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.16));
  /* preenche buracos de atlas/mip: alpha baixo ainda opaca o suficiente p/ tapar a pele */
  diffuseColor.a = max(hairA, max(hairKeep, hairFill * 0.85));
}`)
        .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  vec3 hT = normalize(dFdx(geometry.position));
  if (dot(hT, hT) < 1e-8) hT = normalize(cross(geometry.normal, vec3(0.0, 1.0, 0.0)));
  vec3 hL = directionalLights[0].direction;
  vec3 hV = geometry.viewDir;
  float hDotL = dot(hT, hL);
  float hDotV = dot(hT, hV);
  float hSinL = sqrt(max(1.0 - hDotL * hDotL, 0.0));
  float hSinV = sqrt(max(1.0 - hDotV * hDotV, 0.0));
  float hDir = hSinL * hSinV - hDotL * hDotV;
  float hSpec1 = pow(clamp(hDir + uHairShift, 0.0, 1.0), mix(28.0, 10.0, 1.0 - uHairAniso));
  float hSpec2 = pow(clamp(hDir - uHairShift * 0.5, 0.0, 1.0), mix(48.0, 18.0, 1.0 - uHairAniso));
  float hN = clamp(dot(geometry.normal, hL) * 0.5 + 0.5, 0.0, 1.0);
  vec3 hCol = mix(uHairTint * 3.5, vec3(0.55, 0.48, 0.4), 0.35);
  reflectedLight.directSpecular += hCol * ((hSpec1 * 0.35 + hSpec2 * 0.55) * uHairShine * hN) * directionalLights[0].color;
  reflectedLight.directDiffuse *= mix(0.9, 1.02, hN);
}
#endif`);
  }

  function makeMat(map, peca, fade, key) {
    const m = (peca && peca.material) || {};
    const f = fade == null ? 1 : fade;
    prepMap(map);
    const mat = new THREE.MeshStandardMaterial({
      map: map || undefined,
      color: 0xffffff,
      roughness: HAIR.roughness,
      metalness: HAIR.metalness,
      transparent: true,
      opacity: (m.opacidade == null ? 1 : m.opacidade) * f,
      side: THREE.DoubleSide,
      alphaTest: HAIR.alphaCut + (1.0 - f) * 0.12,
      depthWrite: f > 0.92,
      skinning: true,
      fog: true
    });
    chainCompile(mat, patchHair, key || 'base');
    mat.userData.humanoMat = 'cabelo';
    mat.userData.hairShell = f < 0.999;
    return mat;
  }

  function material(map, peca) { return makeMat(map, peca, 1, 'base'); }

  function materialFino(map, peca) {
    const mat = makeMat(map, peca, 1, 'fino');
    mat.alphaTest = 0.28;
    mat.depthWrite = false;
    mat.userData.humanoMat = (peca && peca.tipo) || 'fino';
    return mat;
  }

  /* push na normal em bind pose — skinning aplica o mesmo deform que a base */
  function pushGeometry(src, push) {
    const g = src.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) + nor.getX(i) * push,
        pos.getY(i) + nor.getY(i) * push,
        pos.getZ(i) + nor.getZ(i) * push
      );
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  }

  function addShells(group, meshBase, map, peca, skeleton) {
    const out = [];
    for (let i = 0; i < SHELLS; i++) {
      const fade = 0.62 - i * 0.2;
      const mat = makeMat(map, peca, fade, 'shell' + i);
      mat.depthWrite = false;
      const geo = pushGeometry(meshBase.geometry, SHELL_PUSH[i] || (0.0015 * (i + 1)));
      mat.polygonOffset = true;
      mat.polygonOffsetFactor = -2 - i;
      mat.polygonOffsetUnits = -2 - i;
      const shell = new THREE.SkinnedMesh(geo, mat);
      shell.frustumCulled = false;
      shell.castShadow = false;
      shell.renderOrder = (meshBase.renderOrder || 0) + i + 1;
      shell.bind(skeleton);
      group.add(shell);
      out.push(shell);
    }
    return out;
  }

  function shellsEnabled() {
    if (typeof location === 'undefined' || !location.search) return true;
    if (/[?&]cabecasca=0/.test(location.search)) return false;
    return true; /* on por padrão; ?cabecasca=0 desliga */
  }

  return { material, materialFino, addShells, prepMap, shellsEnabled, SHELLS, SHELL_PUSH, HAIR };
})();
