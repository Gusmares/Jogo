/* NEON COAST — Herói base realista CC0 (Grab3D man-base, PBR 4K, rig + walk/run).
   Substitui a malha MakeHuman como presença visual. Roupas modulares GTA vêm depois
   (esta base ainda traz camiseta/shorts baked; não é o pack modular final). */
'use strict';

const HumanoGrab = (() => {
  const URL = 'assets/humanos/grab3d/man-base-character-rigged.glb';
  const META = {
    id: 'grab3d_man_base',
    nome: 'Base realista (Grab3D CC0)',
    licenca: 'CC0',
    autor: 'Grab3D (AI-assisted Meshy + cleanup)',
    fonte: 'https://grab3d.com/models/characters/man-base-character/'
  };
  let bufCache = null, loaderReady = null;

  function needLoader() {
    if (typeof THREE !== 'undefined' && THREE.GLTFLoader) return Promise.resolve();
    if (loaderReady) return loaderReady;
    loaderReady = new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'vendor/GLTFLoader.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('vendor/GLTFLoader.js'));
      document.head.appendChild(s);
    });
    return loaderReady;
  }

  async function loadBuffer() {
    if (bufCache) return bufCache;
    const r = await fetch(URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(URL + ' ' + r.status);
    bufCache = await r.arrayBuffer();
    return bufCache;
  }

  function parseGltf(buf) {
    return new Promise((ok, fail) => {
      new THREE.GLTFLoader().parse(buf, '', ok, fail);
    });
  }

  /* NÃO troca material do GLB por HumanoMat.pele — a base Grab3D é 1 malha multi-atlas;
     forçar SSS na peça inteira deixa camisa/cabelo/pele no mesmo tom “barro”.
     Tom: o atlas Meshy + saturação do post deixam a pele “laranja”; esfria e dessatura
     um pouco no albedo (roupa/cabelo no mesmo atlas — leve de propósito). */
  function toneAlbedo(shader) {
    if (/uGrabTone/.test(shader.fragmentShader)) return;
    shader.uniforms.uGrabTone = { value: new THREE.Vector3(0.86, 0.90, 0.98) };
    shader.uniforms.uGrabSat = { value: 0.68 };
    shader.uniforms.uGrabGrain = { value: 0.7 };
    /* troca o sample do map por 5 taps (mata grain Meshy) + tom frio/dessat */
    shader.fragmentShader =
      'uniform vec3 uGrabTone;uniform float uGrabSat;uniform float uGrabGrain;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `
#ifdef USE_MAP
{
  vec2 _gt = vec2(1.0) / vec2(textureSize(map, 0));
  vec4 _t0 = texture2D(map, vUv);
  vec4 _tb = _t0
    + texture2D(map, vUv + vec2(_gt.x, 0.0))
    + texture2D(map, vUv - vec2(_gt.x, 0.0))
    + texture2D(map, vUv + vec2(0.0, _gt.y))
    + texture2D(map, vUv - vec2(0.0, _gt.y));
  _tb *= 0.2;
  vec4 texelColor = mapTexelToLinear(mix(_t0, _tb, uGrabGrain));
  diffuseColor *= texelColor;
}
#endif
{
  diffuseColor.rgb *= uGrabTone;
  float _gLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(vec3(_gLum), diffuseColor.rgb, uGrabSat);
  float _warm = max(0.0, diffuseColor.r - max(diffuseColor.g, diffuseColor.b) * 0.95);
  diffuseColor.r -= _warm * 0.48;
  diffuseColor.g += _warm * 0.1;
  diffuseColor.b += _warm * 0.22;
}`);
  }

  function upgradeMaterials(root) {
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
      const mats = [].concat(o.material || []);
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!m) continue;
        m.skinning = !!o.isSkinnedMesh;
        /* fog direcional no close pinta a pele de pôr-do-sol; personagem sem fog */
        m.fog = false;
        if (m.color) m.color.setRGB(0.96, 0.97, 1.0);
        if (m.map) {
          if (typeof THREE.sRGBEncoding !== 'undefined') m.map.encoding = THREE.sRGBEncoding;
          m.map.anisotropy = Math.max(m.map.anisotropy || 1, 8);
          m.map.minFilter = THREE.LinearMipmapLinearFilter;
          m.map.magFilter = THREE.LinearFilter;
          m.map.generateMipmaps = true;
          m.map.needsUpdate = true;
        }
        if (m.normalMap) {
          /* normal Meshy é ruidoso no close — reduz bastante o grain “areia” */
          m.normalMap.minFilter = THREE.LinearMipmapLinearFilter;
          m.normalMap.magFilter = THREE.LinearFilter;
          if (m.normalScale) m.normalScale.set(0.28, 0.28);
          m.normalMap.needsUpdate = true;
        }
        /* roughness/metal maps do atlas costumam ser speckled; albedo + rough fixo fica mais limpo */
        if (m.roughnessMap) { m.roughnessMap = null; }
        if (m.metalnessMap) { m.metalnessMap = null; }
        if (m.aoMap) { m.aoMap = null; }
        m.roughness = 0.56;
        m.metalness = 0.02;
        if (m.isMeshStandardMaterial) m.envMapIntensity = 0.55;
        /* setter de fog/onBeforeCompile (post.js) encadeia o FOGDIR mesmo com fog:false */
        m.onBeforeCompile = function (shader) { toneAlbedo(shader); };
        m.customProgramCacheKey = function () { return 'grab3d|tone-v5'; };
        m.userData.grabTone = true;
        m.needsUpdate = true;
      }
      o.material = mats.length === 1 ? mats[0] : mats;
    });
  }

  function collectBones(root) {
    const bones = [], index = {}, info = [];
    root.traverse(o => {
      if (!o.isBone) return;
      index[o.name] = bones.length;
      info.push({ name: o.name, parent: o.parent && o.parent.isBone ? o.parent.name : null });
      bones.push(o);
    });
    /* aliases SA-ish / MH-ish quando o auto-rig Meshy usa nomes comuns */
    const alias = {
      lthigh: ['LeftUpLeg', 'mixamorigLeftUpLeg', 'thigh_l', 'UpperLeg.L'],
      rthigh: ['RightUpLeg', 'mixamorigRightUpLeg', 'thigh_r', 'UpperLeg.R'],
      lcalf: ['LeftLeg', 'mixamorigLeftLeg', 'calf_l', 'LowerLeg.L'],
      rcalf: ['RightLeg', 'mixamorigRightLeg', 'calf_r', 'LowerLeg.R'],
      lfoot: ['LeftFoot', 'mixamorigLeftFoot', 'foot_l', 'Foot.L'],
      rfoot: ['RightFoot', 'mixamorigRightFoot', 'foot_r', 'Foot.R'],
      spine: ['Spine', 'mixamorigSpine', 'spine_01'],
      spine1: ['Spine1', 'mixamorigSpine1', 'spine_02'],
      neck: ['Neck', 'mixamorigNeck', 'neck_01'],
      head: ['Head', 'mixamorigHead', 'head']
    };
    for (const k of Object.keys(alias)) {
      if (index[k] != null) continue;
      for (const n of alias[k]) if (index[n] != null) { index[k] = index[n]; break; }
    }
    return { bones, index, info };
  }

  function plantGroup(group) {
    group.position.set(0, 0, 0);
    group.updateMatrixWorld(true);
    let minY = 1e9;
    const v = new THREE.Vector3();
    group.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      const pos = o.geometry.getAttribute('position');
      if (!pos) return;
      o.updateMatrixWorld(true);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (v.y < minY) minY = v.y;
      }
    });
    if (!Number.isFinite(minY) || minY > 1e8) minY = 0;
    const footOffset = -minY;
    group.position.y = footOffset;
    group.updateMatrixWorld(true);
    let sole = 1e9;
    group.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      const pos = o.geometry.getAttribute('position');
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (v.y < sole) sole = v.y;
      }
    });
    return { footOffset, sole: Number.isFinite(sole) ? sole : 0, minY };
  }

  async function makeActor() {
    await needLoader();
    const buf = await loadBuffer();
    const gltf = await parseGltf(buf);
    const group = gltf.scene;
    group.rotation.set(0, 0, 0);
    group.scale.set(1, 1, 1);
    upgradeMaterials(group);
    const skel = collectBones(group);
    const plant = plantGroup(group);
    const meshes = [];
    group.traverse(o => { if (o.isMesh) meshes.push(o); });
    const mesh = meshes.find(m => m.isSkinnedMesh) || meshes[0] || group;

    const mixer = new THREE.AnimationMixer(group);
    const actions = Object.create(null);
    for (const clip of (gltf.animations || [])) {
      const key = clip.name.toLowerCase();
      actions[key] = mixer.clipAction(clip);
      if (/walk/.test(key)) actions.walk = actions.walk || actions[key];
      if (/run/.test(key)) actions.run = actions.run || actions[key];
      if (/idle|stand|tpose|a-pose|bind/.test(key)) actions.idle = actions.idle || actions[key];
    }

    return {
      humano: true, grab3d: true, kind: 'humano-grab3d',
      type: { id: META.id, man: { name: META.nome, minY: plant.minY } },
      group, mesh, meshes, bones: skel.bones, index: skel.index, info: skel.info,
      restW: skel.bones.map(b => b.quaternion.clone()),
      phase: 0, cur: {}, mode: 'idle', footOffset: plant.footOffset, sole: plant.sole,
      ap: null, clips: {}, mixer, actions, clipName: '',
      licencas: [{ peca: 'grab3d/man-base', licenca: META.licenca, autor: META.autor, fonte: META.fonte }]
    };
  }

  function animate(a, dt, mode, speed) {
    if (!a || !a.mixer) return;
    const want = mode === 'run' && a.actions.run ? 'run' : mode === 'walk' && a.actions.walk ? 'walk' : (a.actions.idle ? 'idle' : '');
    if (want !== a.clipName) {
      if (a.clipName && a.actions[a.clipName]) a.actions[a.clipName].fadeOut(0.18);
      a.clipName = want;
      if (want && a.actions[want]) {
        const act = a.actions[want];
        act.reset().fadeIn(0.18).play();
        act.setLoop(THREE.LoopRepeat, Infinity);
      }
    }
    if (want && a.actions[want]) {
      const base = want === 'run' ? 5.5 : want === 'walk' ? 2.2 : 1;
      const rate = want === 'idle' ? 1 : Math.min(1.6, Math.max(0.45, (speed || base) / base));
      a.actions[want].setEffectiveTimeScale(rate);
    }
    a.mixer.update(dt);
  }

  async function attachPlayer() {
    if (typeof player === 'undefined' || typeof scene === 'undefined') return false;
    try {
      const a = await makeActor();
      if (player.actor) {
        scene.remove(player.actor.group);
        if (player.actor.mixer) player.actor.mixer.stopAllAction();
        if (player.actor.mesh && player.actor.mesh.skeleton) player.actor.mesh.skeleton.dispose();
      }
      player.actor = a;
      scene.add(a.group);
      if (player.mesh) player.mesh.traverse(o => { if (o.isMesh) o.visible = false; });
      if (typeof economy !== 'undefined') economy.equipped = META.id;
      if (typeof console !== 'undefined') console.info('[HumanoGrab] OK', META.id, a.meshes.length + ' meshes');
      return true;
    } catch (e) {
      console.warn('[HumanoGrab] falha', e);
      return false;
    }
  }

  const ready = (typeof fetch === 'function')
    ? fetch(URL, { method: 'HEAD', cache: 'no-store' }).then(r => r.ok).catch(() => false)
    : Promise.resolve(false);

  function preferred() {
    if (typeof location !== 'undefined' && /[?&]heroi=mh\b/.test(location.search)) return false;
    return true;
  }

  return { META, URL, ready, makeActor, attachPlayer, animate, preferred };
})();
