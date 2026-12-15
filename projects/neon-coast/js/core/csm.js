/* NEON COAST — Fase 3: CSM prático na ilha (contato + midground).
   3 cascatas = 3 frustums, mas só a cascata “ativa” ilumina+sombreia por frame
   (alternância temporal estável). Assim NUM_DIR_LIGHTS efetivo ≈ 1 (sem estouro
   no pipeline linear / PBR do solo) e o midground até ~50 m ganha silhueta.
   Contato: frames em cascata 0 (±20 m, 1024, bias fino).
   ?nocsm=1 = legado. */
'use strict';

const NeonCSM = {
  on: false,
  lights: [],
  cascades: 3,
  /* contato largo o bastante p/ sombra alongada do personagem */
  radii: [32, 50, 72],
  maps: [1024, 512, 512],
  biases: [-0.00032, -0.00055, -0.0009],
  lightFar: 520,
  lightDist: 160,
  frame: 0,
  /** 0=só contato; 1=contato+mid intercalado; 2=três intercaladas */
  mode: 1,
  stats: { lights: 0, active: 0 }
};

(function initNeonCSM() {
  if (typeof THREE === 'undefined') return;
  if (/[?&]nocsm=1/.test(location.search)) return;
  if (typeof sunLight === 'undefined' || typeof scene === 'undefined') return;

  function prepShadow(L, i) {
    L.castShadow = true;
    L.name = 'neon-csm-' + i;
    L.userData.neonCsm = i;
    L.shadow.mapSize.set(NeonCSM.maps[i], NeonCSM.maps[i]);
    L.shadow.bias = NeonCSM.biases[i];
    if ('normalBias' in L.shadow) L.shadow.normalBias = 0.018 + i * 0.015;
    L.shadow.radius = 1.1 + i * 0.6;
    L.shadow.camera.near = 1;
    L.shadow.camera.far = NeonCSM.lightFar;
    const r = NeonCSM.radii[i];
    Object.assign(L.shadow.camera, { left: -r, right: r, top: r, bottom: -r });
    L.shadow.camera.updateProjectionMatrix();
  }

  /* Cascata 0 = sunLight (única que ilumina; sky.js segue escrevendo nela) */
  prepShadow(sunLight, 0);
  sunLight.visible = true;
  NeonCSM.lights.push(sunLight);

  /* Cascatas 1–2: só sombra — intensity 0 na maior parte do tempo;
     nos frames em que são “ativas”, herdam a intensidade do sol e o sol
     fica só com cor (intensity 0) para não somar luz. */
  for (let i = 1; i < NeonCSM.cascades; i++) {
    const L = new THREE.DirectionalLight(0xffffff, 0);
    prepShadow(L, i);
    /* invisível até updateNeonCSM (jogo e editor): 3 dirs com sombra = estouro de samplers no solo PBR (chão branco) */
    L.visible = false;
    L.intensity = 0;
    scene.add(L, L.target);
    NeonCSM.lights.push(L);
  }

  if (typeof moonLight !== 'undefined') {
    moonLight.castShadow = false;
    scene.remove(moonLight);
    scene.add(moonLight);
  }

  NeonCSM.on = true;
  NeonCSM.stats.lights = NeonCSM.lights.length;
  window.NeonCSM = NeonCSM;
})();

function updateNeonCSM() {
  const N = NeonCSM;
  if (!N.on || !N.lights.length) return;

  const want = !(typeof POST !== 'undefined' && POST.shadows === false);
  N.frame++;

  /* Qual cascata carrega luz+sombra neste frame */
  let active = 0;
  if (N.mode >= 1) {
    const period = N.mode >= 2 ? 3 : 2;
    active = N.frame % period;
    if (active >= N.lights.length) active = 0;
    /* Bias temporal: 2/3 dos frames no contato (cascata 0) */
    if (N.mode === 1 && active === 1) active = 1;
    else if (N.mode === 1) active = 0;
    if (N.mode === 1) {
      /* contato, contato, mid, contato, contato, mid... */
      active = (N.frame % 3 === 0) ? 1 : 0;
    }
  }
  N.stats.active = active;

  let dx = 0.35, dy = 0.85, dz = 0.4;
  if (typeof sunDir !== 'undefined') {
    dx = sunDir.x; dy = Math.max(sunDir.y, 0.15); dz = sunDir.z;
  }
  const len = Math.hypot(dx, dy, dz) || 1;
  dx /= len; dy /= len; dz /= len;

  const cx = typeof camTarget !== 'undefined' ? camTarget.x : camera.position.x;
  const cz = typeof camTarget !== 'undefined' ? camTarget.z : camera.position.z;
  const cy = typeof Hq === 'function' ? Hq(cx, cz)
    : (typeof camTarget !== 'undefined' && typeof camTarget.y === 'number' ? camTarget.y : camera.position.y);

  /* Intensidade “bag” que o sky acabou de escrever no sunLight */
  const bagI = Math.max(Number(sunLight.intensity) || 0, 0);
  const bagC = sunLight.color;

  for (let i = 0; i < N.lights.length; i++) {
    const L = N.lights[i];
    const r = N.radii[i];
    const on = (i === active);

    /* visible=false tira a luz do state (evita N luzes no PBR/linear) */
    L.visible = on;
    L.castShadow = want && on;
    L.intensity = on ? bagI : 0;
    L.color.copy(bagC);

    L.target.position.set(cx, cy, cz);
    L.position.set(cx + dx * N.lightDist, cy + dy * N.lightDist, cz + dz * N.lightDist);

    const texel = (2 * r) / N.maps[i];
    L.position.x = Math.floor(L.position.x / texel) * texel;
    L.position.z = Math.floor(L.position.z / texel) * texel;
    L.target.position.x = Math.floor(cx / texel) * texel;
    L.target.position.z = Math.floor(cz / texel) * texel;
    L.target.position.y = cy;
  }
}
