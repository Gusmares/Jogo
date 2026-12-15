/* NEON COAST — Cabelo em cascas + highlight anisotrópico (estilo fios, barato).
   Cascas = cópias com scale leve; specular tipo Kajiya-Kay aproximado. Maps CC0 MakeHuman. */
'use strict';

const CabeloFios = (() => {
  const SHELLS = 2;
  const SHELL_SCALE = [1.014, 1.028];
  const HAIR = { roughness: 0.48, metalness: 0.12, aniso: 0.72, shine: 0.55, shift: 0.12 };

  function chainCompile(mat, patch, key) {
    const fn = function (shader, renderer) { patch(shader); };
    mat.onBeforeCompile = fn;   /* setter do fog (post.js) cria _fdW */
    const baseKey = 'cabeloFios|' + key;
    mat.customProgramCacheKey = function () { return baseKey; };
  }

  function patchHair(shader) {
    if (/uHairAniso/.test(shader.fragmentShader)) return;
    shader.uniforms.uHairAniso = { value: HAIR.aniso };
    shader.uniforms.uHairShine = { value: HAIR.shine };
    shader.uniforms.uHairShift = { value: HAIR.shift };
    shader.fragmentShader =
      'uniform float uHairAniso;uniform float uHairShine;uniform float uHairShift;\n' +
      shader.fragmentShader.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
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
  float hSpec1 = pow(clamp(hDir + uHairShift, 0.0, 1.0), mix(32.0, 8.0, 1.0 - uHairAniso));
  float hSpec2 = pow(clamp(hDir - uHairShift * 0.5, 0.0, 1.0), mix(64.0, 16.0, 1.0 - uHairAniso));
  float hN = clamp(dot(geometry.normal, hL) * 0.5 + 0.5, 0.0, 1.0);
  reflectedLight.directSpecular += directionalLights[0].color * ((hSpec1 * 0.55 + hSpec2 * 0.9) * uHairShine * hN);
  reflectedLight.directDiffuse *= mix(0.88, 1.04, hN);
}
#endif`);
  }

  function makeMat(map, peca, fade, key) {
    const m = (peca && peca.material) || {};
    const f = fade == null ? 1 : fade;
    const mat = new THREE.MeshStandardMaterial({
      map: map || undefined,
      color: m.cor ? new THREE.Color(m.cor[0], m.cor[1], m.cor[2]) : 0xffffff,
      roughness: HAIR.roughness,
      metalness: HAIR.metalness,
      transparent: true,
      opacity: (m.opacidade == null ? 1 : m.opacidade) * f,
      side: THREE.DoubleSide,
      alphaTest: 0.24 + (1.0 - f) * 0.2,
      depthWrite: f > 0.95,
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
    mat.alphaTest = 0.35;
    mat.depthWrite = false;
    mat.userData.humanoMat = (peca && peca.tipo) || 'fino';
    return mat;
  }

  function addShells(group, meshBase, map, peca, skeleton) {
    const out = [];
    for (let i = 0; i < SHELLS; i++) {
      const fade = 0.7 - i * 0.22;
      const mat = makeMat(map, peca, fade, 'shell' + i);
      mat.depthWrite = false;
      const shell = new THREE.SkinnedMesh(meshBase.geometry, mat);
      shell.frustumCulled = false;
      shell.castShadow = false;
      shell.renderOrder = (meshBase.renderOrder || 0) + i + 1;
      shell.scale.setScalar(SHELL_SCALE[i] || (1.01 + i * 0.012));
      shell.bind(skeleton);
      group.add(shell);
      out.push(shell);
    }
    return out;
  }

  return { material, materialFino, addShells, SHELLS, HAIR };
})();
