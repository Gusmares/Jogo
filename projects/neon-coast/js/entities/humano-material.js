/* NEON COAST — Materiais do herói modular (pele SSS aproximado + olho).
   Shaders via onBeforeCompile no r128; sem lib nova. CC0 só nos maps (MakeHuman). */
'use strict';

const HumanoMat = (() => {
  const SKIN = {
    wrap: 0.55,
    power: 1.35,
    scatter: new THREE.Color(0.62, 0.18, 0.12),
    scatterAmt: 0.42,
    rim: 0.22,
    rimColor: new THREE.Color(0.95, 0.55, 0.45),
    roughness: 0.58,
    metalness: 0.0
  };
  const EYE = {
    roughness: 0.18,
    metalness: 0.05,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    irisBoost: 1.15,
    sparkle: 0.35
  };

  /* passa pelo setter do fog (post.js) para criar _fdW; não lê _fdUser de outro material */
  function chainCompile(mat, patch, key) {
    const fn = function (shader, renderer) {
      patch(shader);
    };
    mat.onBeforeCompile = fn;
    const baseKey = 'humanoMat|' + key;
    mat.customProgramCacheKey = function () { return baseKey; };
  }

  function patchSkin(shader) {
    if (/uSkinWrap/.test(shader.fragmentShader)) return;
    shader.uniforms.uSkinWrap = { value: SKIN.wrap };
    shader.uniforms.uSkinPow = { value: SKIN.power };
    shader.uniforms.uSkinScatter = { value: SKIN.scatter };
    shader.uniforms.uSkinScatterAmt = { value: SKIN.scatterAmt };
    shader.uniforms.uSkinRim = { value: SKIN.rim };
    shader.uniforms.uSkinRimColor = { value: SKIN.rimColor };
    shader.fragmentShader =
      'uniform float uSkinWrap;uniform float uSkinPow;uniform vec3 uSkinScatter;uniform float uSkinScatterAmt;uniform float uSkinRim;uniform vec3 uSkinRimColor;\n' +
      shader.fragmentShader.replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  vec3 skL = directionalLights[0].direction;
  float skNdotL = dot(geometry.normal, skL);
  float skWrap = clamp((skNdotL + uSkinWrap) / (1.0 + uSkinWrap), 0.0, 1.0);
  float skSss = pow(skWrap, uSkinPow);
  float skBack = pow(clamp(-skNdotL * 0.5 + 0.5, 0.0, 1.0), 2.0);
  reflectedLight.directDiffuse += uSkinScatter * (skSss * uSkinScatterAmt + skBack * uSkinScatterAmt * 0.55) * directionalLights[0].color;
}
#endif
{
  float skFres = pow(1.0 - clamp(dot(geometry.normal, geometry.viewDir), 0.0, 1.0), 3.0);
  reflectedLight.indirectDiffuse += uSkinRimColor * (skFres * uSkinRim);
}`);
  }

  function patchEye(shader) {
    if (/uEyeIris/.test(shader.fragmentShader)) return;
    shader.uniforms.uEyeIris = { value: EYE.irisBoost };
    shader.uniforms.uEyeSparkle = { value: EYE.sparkle };
    shader.fragmentShader =
      'uniform float uEyeIris;uniform float uEyeSparkle;\n' +
      shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
{
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float iris = smoothstep(0.08, 0.55, lum) * (1.0 - smoothstep(0.72, 0.95, lum));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uEyeIris, iris);
}`)
        .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  vec3 eH = normalize(directionalLights[0].direction + geometry.viewDir);
  float eSpec = pow(clamp(dot(geometry.normal, eH), 0.0, 1.0), 96.0);
  reflectedLight.directSpecular += vec3(eSpec * uEyeSparkle) * directionalLights[0].color;
}
#endif`);
  }

  function pele(map) {
    const mat = new THREE.MeshStandardMaterial({
      map: map || undefined,
      color: 0xffffff,
      roughness: SKIN.roughness,
      metalness: SKIN.metalness,
      skinning: true,
      fog: true
    });
    chainCompile(mat, patchSkin, 'pele');
    mat.userData.humanoMat = 'pele';
    return mat;
  }

  function olho(map) {
    let mat;
    if (typeof THREE.MeshPhysicalMaterial === 'function') {
      mat = new THREE.MeshPhysicalMaterial({
        map: map || undefined,
        color: 0xffffff,
        roughness: EYE.roughness,
        metalness: EYE.metalness,
        clearcoat: EYE.clearcoat,
        clearcoatRoughness: EYE.clearcoatRoughness,
        transparent: true,
        opacity: 1,
        alphaTest: 0.15,
        skinning: true,
        fog: true
      });
    } else {
      mat = new THREE.MeshStandardMaterial({
        map: map || undefined,
        color: 0xffffff,
        roughness: EYE.roughness,
        metalness: 0.15,
        transparent: true,
        alphaTest: 0.15,
        skinning: true,
        fog: true
      });
    }
    chainCompile(mat, patchEye, 'olho');
    mat.userData.humanoMat = 'olho';
    return mat;
  }

  function roupa(map, peca) {
    const m = (peca && peca.material) || {};
    return new THREE.MeshStandardMaterial({
      map: map || undefined,
      color: m.cor ? new THREE.Color(m.cor[0], m.cor[1], m.cor[2]) : 0xffffff,
      roughness: 0.82,
      metalness: 0.04,
      transparent: !!m.transparente,
      opacity: m.opacidade == null ? 1 : m.opacidade,
      side: m.duasFaces ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: m.transparente ? 0.3 : 0,
      skinning: true,
      fog: true
    });
  }

  return { pele, olho, roupa, SKIN, EYE };
})();
