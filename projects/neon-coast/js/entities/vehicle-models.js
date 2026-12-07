/* NEON COAST — Carregador genérico de veículos convertidos (assets/models/<id>/): malha completa + LOD, rodas, luzes de emergência */
'use strict';

const VEH_BASE = 'assets/models/';
const vehTypes = {};            // id -> Promise do tipo carregado
const vehReady = {};            // id -> tipo já pronto (síncrono)
const vehLampMats = [];         // materiais de lanternas/faróis (emissão à noite)

/* brilho das luzes de emergência: pontos aditivos coloridos (poucas chamadas de desenho por carro) */
const glowTex = (() => {
  const cv = mkCanvas(64, 64), g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return toTex(cv);
})();
const lightPtsMat = new THREE.PointsMaterial({ size: 0.6, map: glowTex, vertexColors: true, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });

async function buildBinGeo(base, m) {
  const ab = await (await fetch(base + m.file)).arrayBuffer(), v = m.verts, g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ab, 0, v * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(ab, v * 12, v * 3), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ab, v * 24, v * 2), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(ab, v * 32, m.indices), 1));
  m.groups.forEach(([s, c, mat]) => g.addGroup(s, c, mat));
  g.computeBoundingSphere();
  return g;
}
/* texturas: cache por URL (as genéricas do vehicle.txd, em _generic/, são as mesmas para todos os carros) */
const VEH_TEX = new Map();
const vehicleTextureReady = new WeakMap();
function vehTexture(url) {
  url = new URL(url, document.baseURI).href;
  let t = VEH_TEX.get(url); if (t) return t;
  let settle;
  const ready = new Promise(resolve => { settle = resolve; });
  t = new THREE.TextureLoader().load(url, settle, undefined, settle);
  vehicleTextureReady.set(t, ready);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  VEH_TEX.set(url, t); return t;
}
/* SUJEIRA (padrão GTA SA): as peças com "vehiclegrunge256" (ou "grunge", em alguns mods) usam a textura como camada de sujeira.
   Os carros vêm LIMPOS: no lugar dela entra uma textura branca (fica só a cor da peça). Para controlar a sujeira por carro no futuro:
   o material guarda a textura original em userData.dirtUrl e cada carro tem userData.dirt (0 = limpo, único nível com efeito hoje). */
const VEH_GRUNGE_TEX = /^(vehiclegrunge[0-9]*|grunge)$/i;
const VEH_CLEAN_TEX = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat); t.needsUpdate = true; return t; })();
/* placa Mercosul desenhada em canvas: um lote de placas aleatórias, sorteadas por carro */
const PLATE_POOL = [];
function plateTexture(k) {
  const n = 28; if (k === undefined) k = (Math.random() * n) | 0; k = ((k % n) + n) % n;
  if (PLATE_POOL[k]) return PLATE_POOL[k];
  const W = 512, H = 168, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', r = (s) => s[(Math.random() * s.length) | 0], D = '0123456789';
  const txt = r(L) + r(L) + r(L) + r(D) + r(L) + r(D) + r(D);
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#fbfbf8'); g.addColorStop(1, '#e4e4de'); x.fillStyle = '#2a2a2c'; x.fillRect(0, 0, W, H);
  x.fillStyle = g; x.beginPath(); x.roundRect ? x.roundRect(5, 5, W - 10, H - 10, 14) : x.rect(5, 5, W - 10, H - 10); x.fill();
  x.fillStyle = '#0a3a9c'; x.fillRect(5, 5, W - 10, 38);                                     // faixa azul
  x.fillStyle = '#fff'; x.font = 'bold 28px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('BRASIL', W / 2, 25);
  x.strokeStyle = '#fff'; x.lineWidth = 1.5; x.beginPath(); x.arc(32, 24, 12, 0, 6.3); x.stroke();          // símbolo Mercosul
  for (let i = 0; i < 4; i++) { x.fillStyle = '#fff'; x.fillRect(27 + (i % 2) * 7, 18 + (i >> 1) * 8, 3, 3); }
  x.fillStyle = '#1f9a3a'; x.fillRect(W - 58, 12, 40, 26); x.fillStyle = '#f7d21c'; x.beginPath(); x.moveTo(W - 38, 14); x.lineTo(W - 21, 25); x.lineTo(W - 38, 36); x.lineTo(W - 55, 25); x.closePath(); x.fill();
  x.fillStyle = '#123f9a'; x.beginPath(); x.arc(W - 38, 25, 6.5, 0, 6.3); x.fill();          // bandeira
  x.fillStyle = '#111'; x.font = 'bold 104px "Arial Narrow", "Roboto Condensed", Arial, sans-serif';
  x.save(); x.translate(W / 2, 108); x.scale(0.86, 1); x.fillText(txt, 0, 0); x.restore();
  x.fillStyle = '#1b1b1b'; x.font = 'bold 15px Arial, sans-serif'; x.textAlign = 'left'; x.fillText('BR', 16, H - 22);
  x.fillStyle = 'rgba(0,0,0,0.06)'; for (let i = 0; i < 160; i++) x.fillRect(Math.random() * W, 44 + Math.random() * (H - 50), 2 + Math.random() * 6, 1);   // sujeira leve
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; PLATE_POOL[k] = t; return t;
}
function makeTexMaterial(m, base, man, extra) {
  const mat = new THREE.MeshStandardMaterial(Object.assign({
    color: new THREE.Color(m.color[0] / 255, m.color[1] / 255, m.color[2] / 255),
    roughness: m.roughness ?? (m.glass ? 0.08 : 0.55),
    metalness: m.metalness ?? (m.glass ? 0.6 : 0.25),
    side: (m.glass || m.opacity < 1) ? THREE.DoubleSide : THREE.FrontSide
  }, extra || {}));
  if (m.tex) {
    const url = base + man.textures[m.tex], grunge = VEH_GRUNGE_TEX.test(m.tex);
    if (grunge) mat.userData.dirtUrl = url;
    const t = grunge ? VEH_CLEAN_TEX : vehTexture(url); mat.map = t;
    if (m.lamp) { mat.emissiveMap = t; mat.emissive = new THREE.Color(1, 1, 1); vehLampMats.push(mat); }
    if (m.alpha) { mat.alphaTest = 0.5; mat.side = THREE.DoubleSide; }
  }
  if (m.plate) { mat.map = plateTexture(0); mat.roughness = 0.45; mat.metalness = 0.1; }
  // faróis/lanternas sem textura (cores "mágicas" do SA): brilho próprio leve
  if (m.lamp && !m.tex) { mat.emissive = mat.color.clone().multiplyScalar(m.lamp === 'tail' ? 1.4 : 1); vehLampMats.push(mat); mat.roughness = 0.2; }
  // m.solid: o Vehicle Studio marcou o material como NÃO sendo vidro (vale mais que o palpite pelo nome/cor)
  if (m.glass || (!m.solid && (/^(vidro|vidros|glass|windscreen|windshield)/i.test(m.tex || '') || (!m.tex && m.opacity>0 && m.opacity<0.82 && m.color.every(v=>v<=60))))) {
    mat.color.setRGB(0.55, 0.67, 0.74); mat.transparent = true; mat.opacity = 0.22; mat.depthWrite = false;
    mat.side = THREE.DoubleSide; mat.metalness = 0.1; mat.userData.glass = true; return mat;
  }
  if (m.opacity < 1) { mat.transparent = true; mat.opacity = Math.max(0.35, m.opacity); mat.depthWrite = false; }
  return mat;
}
/* LODs de longe com poucas chamadas de desenho: tudo que não é pintura, vidro ou recorte vira UMA malha com cor por vértice (cor do material × média da textura).
   • "fast" (médio): mantém lanternas; as rodas continuam separadas (giram e esterçam).
   • "far" (longe): lanternas achatadas e as 4 rodas "assadas" na própria malha — 3 a 6 chamadas de desenho por carro em vez de ~25.
   A pintura/vidro continuam com os materiais de sempre (a livery da viatura continua visível). */
function composeLod(type, flatLamps, bakeWheels, avg, srcKey, keepBig) {
  const src = type.geo[srcKey || 'bodyLod'], man = type.man;
  const cls = i => man.materials[i].paint || (type.family && man.materials[i].tex === 'skin')
    ? 1 : (type.mats[i].transparent ? 2 : (man.materials[i].alpha ? 4 : (man.materials[i].lamp && !flatLamps ? 3 : 0)));
  const sIdx = src.index.array, nSrc = src.attributes.position.count, rest = [], keep = new Map(), extra = [];
  const bigThr = keepBig ? sIdx.length * 0.045 : Infinity;                          // grupos grandes (painéis visíveis) mantêm a textura; só os pequenos viram cor por vértice
  for (const g of src.groups) { const t = sIdx.subarray(g.start, g.start + g.count); if (cls(g.materialIndex) === 0 && g.count < bigThr) rest.push({ mi: g.materialIndex, t }); else { let l = keep.get(g.materialIndex); if (!l) keep.set(g.materialIndex, l = []); l.push(t); } }
  let nv = nSrc;
  if (bakeWheels) for (const w of man.wheels) { const wg = type.geo['wheel' + w.set + 'Lod'] || type.geo['wheel' + w.set]; if (wg) { extra.push({ w, wg, base: nv }); nv += wg.attributes.position.count; } }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * 2), color = new Float32Array(nv * 3).fill(0.5);
  P.set(src.attributes.position.array); N.set(src.attributes.normal.array); U.set(src.attributes.uv.array);
  const restIdx = rest.map(r => r.t);
  for (const e of extra) {
    const pa = e.wg.attributes.position.array, na = e.wg.attributes.normal.array, f = e.w.flip ? -1 : 1, cnt = e.wg.attributes.position.count;
    const { rotation, scale } = vehicleWheelTune(e.w), v = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < cnt; i++) {
      const o = (e.base + i) * 3;
      v.set(pa[i * 3] * f, pa[i * 3 + 1], pa[i * 3 + 2] * f).multiply(scale).applyEuler(rotation);
      n.set(na[i * 3] * f, na[i * 3 + 1], na[i * 3 + 2] * f).applyEuler(rotation);
      P[o] = v.x + e.w.pos[0]; P[o + 1] = v.y + e.w.pos[1]; P[o + 2] = v.z + e.w.pos[2]; N[o] = n.x; N[o + 1] = n.y; N[o + 2] = n.z;
    }
    U.set(e.wg.attributes.uv.array, e.base * 2);
    const wi = e.wg.index.array;
    for (const g of e.wg.groups) {
      const mi = g.materialIndex, t = new Uint32Array(g.count);
      for (let k = 0; k < g.count; k++) t[k] = wi[g.start + k] + e.base;
      if (man.materials[mi].alpha) {
        if (!keep.has(mi)) keep.set(mi, []);
        keep.get(mi).push(t);
      } else rest.push({ mi, t });
    }
  }
  let total = 0; rest.forEach(r => total += r.t.length); keep.forEach(l => l.forEach(t => total += t.length));
  const nidx = new Uint32Array(total); let o = 0; const groups = [];
  rest.forEach(r => { nidx.set(r.t, o); o += r.t.length; }); groups.push([0, o, 0]);
  for (const [mi, lists] of keep) { const st = o; lists.forEach(t => { nidx.set(t, o); o += t.length; }); groups.push([st, o - st, mi + 1]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(new THREE.BufferAttribute(nidx, 1)); groups.forEach(([st, c, m]) => g.addGroup(st, c, m)); g.computeBoundingSphere();
  const bake = () => { for (const r of rest) { const m = man.materials[r.mi], a = avg[r.mi], cr = m.color[0] / 255 * a[0], cg = m.color[1] / 255 * a[1], cb = m.color[2] / 255 * a[2]; for (let k = 0; k < r.t.length; k++) { const v = r.t[k] * 3; color[v] = cr; color[v + 1] = cg; color[v + 2] = cb; } } g.attributes.color.needsUpdate = true; };
  bake(); return { g, bake, restMats: rest.map(r => r.mi) };
}
function buildFastLod(type, base) {
  const src = type.geo.bodyLod, man = type.man; if (!src || !src.groups.length) return;
  const avg = man.materials.map(m => m.tex && !VEH_GRUNGE_TEX.test(m.tex) ? [0.5, 0.5, 0.5] : [1, 1, 1]);
  const fast = composeLod(type, false, false, avg, type.geo.bodyMid ? 'bodyMid' : 'bodyLod', !!type.geo.bodyMid); if (fast.restMats.length < 2 && !type.geo.bodyMid) return;          // nada a economizar
  const far = composeLod(type, true, true, avg);
  type.geo.bodyFast = fast.g; type.geo.bodyFar = far.g; type.restMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const bakers = [fast.bake, far.bake], seen = new Set();
  for (const mi of [...fast.restMats, ...far.restMats]) {
    const m = man.materials[mi]; if (seen.has(mi) || !m.tex || !man.textures[m.tex] || VEH_GRUNGE_TEX.test(m.tex)) continue; seen.add(mi);
    const im = new Image(); im.onload = () => { try { const c = mkCanvas(8, 8), x = c.getContext('2d'); x.drawImage(im, 0, 0, 8, 8); const d = x.getImageData(0, 0, 8, 8).data; let R = 0, G = 0, B = 0, W = 0; for (let i = 0; i < 64; i++) { const w = d[i * 4 + 3] / 255; R += d[i * 4] * w; G += d[i * 4 + 1] * w; B += d[i * 4 + 2] * w; W += w; } if (W > 2) { avg[mi] = [R / W / 255, G / W / 255, B / W / 255]; bakers.forEach(f => f()); } } catch (e) { /* mantém a cor padrão */ } };
    im.src = base + man.textures[m.tex];
  }
}
const vehicleDrivetrains = Object.create(null);
const vehicleDrivetrainsReady = fetch('data/vehicle-drivetrains.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : null)
  .then(data => {
    if (data?.version !== 1 || !data.models) return;
    for (const [id, settings] of Object.entries(data.models)) {
      if (['front', 'rear', 'all'].includes(settings?.drive) && ['front', 'rear', 'all'].includes(settings.steer)) {
        vehicleDrivetrains[id] = settings;
      }
    }
  }).catch(error => console.warn('Configuração de eixos indisponível.', error));

const vehicleRepairs = Object.create(null);
const vehicleFamilies = Object.create(null);
const vehicleSharedTextures = Object.create(null);
const vehicleMeshLoads = new Map();
const loadVehicleData = file => fetch('data/' + file, { cache: 'no-store' })
  .then(response => response.ok ? response.json() : null)
  .catch(error => { console.warn('Dados de veículos:', file, error); return null; });
const vehicleWorkshopReady = Promise.all([
  loadVehicleData('vehicle-repairs.json').then(data => {
    if (data?.version === 1 && data.models) Object.assign(vehicleRepairs, data.models);
  }),
  loadVehicleData('vehicle-appearance-families.json').then(data => {
    if (data?.version !== 1) return;
    if (data.families) Object.assign(vehicleFamilies, data.families);
    if (data.sharedTextures) Object.assign(vehicleSharedTextures, data.sharedTextures);
  })
]);
/* definições de veículo (variantes e ajustes): índice mantido pelo NEON ENGINE; sem o arquivo, nada muda */
const loadVehicleDefs = () => fetch('data/vehicles/index.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : response.status === 404 ? { version: 1, vehicles: {} } : null)
  .then(data => data ? VehicleDefs.set(data) : [])
  .catch(error => { console.warn('Definições de veículos indisponíveis.', error); return []; });
const vehicleDefsReady = loadVehicleDefs();
/* editor: relê o índice e descarta os tipos que mudaram (o próximo carregamento já vem atualizado) */
async function reloadVehicleDefs() {
  await vehicleDefsReady;
  for (const id of await loadVehicleDefs()) { delete vehTypes[id]; delete vehReady[id]; }
}
/* editor: o modelo mudou no disco (reimportação, desfazer): descarta tudo que veio dele */
function forgetVehicleType(asset) {
  for (const id of Object.keys(vehTypes)) if (VehicleDefs.asset(id) === asset || id === asset) { delete vehTypes[id]; delete vehReady[id]; }
  for (const url of [...VEH_TEX.keys()]) if (url.includes('/' + VEH_BASE + asset + '/')) VEH_TEX.delete(url);
  vehicleMeshLoads.delete(asset);
}
/* editor: relê reparos, eixos e definições (depois de salvar, desfazer ou refazer no Vehicle Studio) */
async function reloadVehicleData() {
  await Promise.all([vehicleDrivetrainsReady, vehicleWorkshopReady]);
  const changed = new Set();
  for (const [table, file] of [[vehicleRepairs, 'vehicle-repairs.json'], [vehicleDrivetrains, 'vehicle-drivetrains.json']]) {
    const data = await loadVehicleData(file);
    if (data?.version !== 1 || !data.models) continue;
    for (const id of new Set([...Object.keys(table), ...Object.keys(data.models)])) {
      if (JSON.stringify(table[id]) === JSON.stringify(data.models[id])) continue;
      if (data.models[id]) table[id] = data.models[id]; else delete table[id];
      changed.add(id);
    }
  }
  for (const id of Object.keys(vehTypes)) {                         // inclui as variantes do modelo
    if (changed.has(VehicleDefs.asset(id).toLowerCase())) { delete vehTypes[id]; delete vehReady[id]; }
  }
  await reloadVehicleDefs();
}
function vehicleAppearanceFamily(id) {
  return Object.entries(vehicleFamilies).find(([, members]) => Array.isArray(members) && members.includes(id));
}
/* ---------- alinhamento automático das rodas (vale para o jogo e o editor; os arquivos do modelo não mudam) ---------- */
/* a malha da roda gira em torno da própria origem: o centro (Y/Z) precisa coincidir com ela, senão a roda "pula" ao girar. Idempotente. */
function centerVehicleWheelMeshes(geo, wheels) {
  for (const set of new Set(wheels.map(wheel => wheel.set))) {
    const full = geo['wheel' + set];
    if (!full) continue;
    full.computeBoundingBox();
    const { min, max } = full.boundingBox, y = (min.y + max.y) / 2, z = (min.z + max.z) / 2;
    if (Math.abs(y) < .002 && Math.abs(z) < .002) continue;
    for (const mesh of [full, geo['wheel' + set + 'Lod']]) {
      if (!mesh) continue;
      mesh.translate(0, -y, -z);
      mesh.computeBoundingSphere();
    }
  }
}
/* plano de simetria da carroceria (vários mods vêm deslocados de X=0): X em que mais vértices têm um par espelhado */
function vehicleMirrorX(body) {
  const p = body.attributes.position.array, cell = .015, found = new Set();
  const key = (x, y, z) => ((x + 2048) * 4096 + y + 2048) * 4096 + z + 2048;
  for (let i = 0; i < p.length; i += 3) found.add(key(Math.round(p[i] / cell), Math.round(p[i + 1] / cell), Math.round(p[i + 2] / cell)));
  const step = 3 * Math.max(1, Math.floor(p.length / 9000));
  let best = { x: 0, score: 0 };
  for (let n = -40; n <= 40; n++) {
    const center = n * .005;
    let hits = 0, total = 0;
    for (let i = 0; i < p.length; i += step, total++) {
      const x = Math.round((2 * center - p[i]) / cell), y = Math.round(p[i + 1] / cell), z = Math.round(p[i + 2] / cell);
      hits += found.has(key(x, y, z)) ? 1 : (found.has(key(x - 1, y, z)) || found.has(key(x + 1, y, z)) ? .4 : 0);
    }
    if (hits / total > best.score) best = { x: center, score: hits / total };
  }
  return best;
}
/* roda do outro lado no mesmo eixo (ou -1) */
function vehicleOppositeWheel(wheels, index, centerX = 0) {
  const wheel = wheels[index], side = Math.sign(wheel.pos[0] - centerX);
  let best = -1, gap = .35;
  wheels.forEach((other, i) => {
    const distance = Math.abs(other.pos[2] - wheel.pos[2]);
    if (other.front === wheel.front && Math.sign(other.pos[0] - centerX) === -side && distance < gap) { best = i; gap = distance; }
  });
  return best;
}
/* pares do mesmo eixo: espelhados em X, mesmo Y/Z/raio. Bitolas quase iguais são unificadas; diferenças grandes (rodado duplo etc.) ficam. */
function alignVehicleWheels(man, geo) {
  if (!man.wheels?.length) return man;
  const wheels = man.wheels.map(wheel => ({ ...wheel, pos: [...wheel.pos] }));
  const round = value => Math.round(value * 1000) / 1000, mean = list => list.reduce((s, v) => s + v, 0) / list.length;
  if (man.kind === 'bike') {
    const x = round(mean(wheels.map(wheel => wheel.pos[0])));
    wheels.forEach(wheel => { wheel.pos[0] = x; });
    return { ...man, wheels, centerX: x };
  }
  const mids = [];
  for (const front of [true, false]) {
    const xs = wheels.filter(wheel => wheel.front === front).map(wheel => wheel.pos[0]);
    if (xs.length > 1 && Math.min(...xs) < 0 && Math.max(...xs) > 0) mids.push((Math.min(...xs) + Math.max(...xs)) / 2);
  }
  let centerX = mids.length ? mean(mids) : 0;
  if (Math.abs(centerX) > .008) {
    const mirror = geo.body && vehicleMirrorX(geo.body);
    if (mirror && mirror.score >= .6) centerX = mirror.x;
  }
  centerX = Math.abs(centerX) < .008 ? 0 : round(centerX);
  const pairs = [], used = new Set();
  wheels.forEach((wheel, i) => {
    if (used.has(i) || wheel.pos[0] <= centerX) return;
    const j = vehicleOppositeWheel(wheels, i, centerX);
    if (j < 0 || used.has(j)) return;
    used.add(i).add(j);
    const other = wheels[j];
    pairs.push({ left: wheel, right: other, front: wheel.front, set: wheel.set,
      half: (wheel.pos[0] - other.pos[0]) / 2, y: (wheel.pos[1] + other.pos[1]) / 2,
      z: (wheel.pos[2] + other.pos[2]) / 2, r: (wheel.r + other.r) / 2 });
  });
  const unify = list => { const half = mean(list.map(pair => pair.half)); list.forEach(pair => { pair.half = half; }); };
  const spread = list => Math.max(...list.map(pair => pair.half)) - Math.min(...list.map(pair => pair.half));
  const axles = [true, false].map(front => pairs.filter(pair => pair.front === front));
  for (const list of axles) if (list.length > 1 && spread(list) <= .1) unify(list);     // eixos em tandem
  if (axles[0].length && axles[1].length && spread(pairs) <= (new Set(pairs.map(pair => pair.set)).size === 1 ? .08 : .05)) unify(pairs);
  for (const pair of pairs) {
    for (const [wheel, side] of [[pair.left, 1], [pair.right, -1]]) {
      wheel.pos = [round(centerX + side * pair.half), round(pair.y), round(pair.z)];
      wheel.r = round(pair.r);
    }
  }
  return { ...man, wheels, centerX };
}
/* ajuste manual de roda (inclinação, largura e raio visual), aplicado por fora do giro */
function vehicleWheelTune(wheel) {
  const k = wheel.baseR ? wheel.r / wheel.baseR : 1, rot = (wheel.rot || [0, 0, 0]).map(THREE.MathUtils.degToRad);
  return { rotation: new THREE.Euler(...rot), scale: new THREE.Vector3(wheel.width || 1, k, k) };
}
/* ---------- ajustes por peça (nós do DFF = faixas de vértices em body.bin / door.bin) ---------- */
function vehiclePartMatrix(edit) {
  const [px, py, pz] = edit.pivot, [dx, dy, dz] = edit.pos;
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...edit.rot.map(THREE.MathUtils.degToRad)));
  return new THREE.Matrix4().compose(new THREE.Vector3(px + dx, py + dy, pz + dz), rotation, new THREE.Vector3(...edit.scale))
    .multiply(new THREE.Matrix4().makeTranslation(-px, -py, -pz));
}
/* grava os ajustes em CÓPIAS das malhas (as originais podem ser compartilhadas); os níveis simplificados seguem o vértice detalhado mais próximo */
function applyVehiclePartEdits(geo, parts) {
  const edits = Object.values(parts || {}).filter(edit => {
    const count = geo[edit.mesh]?.attributes.position.count;
    return count === edit.verts && edit.start + edit.count <= count;     // modelo reconvertido: ajuste antigo é ignorado
  });
  if (!edits.length) return geo;
  const original = { body: geo.body, door: geo.door }, result = { ...geo };
  const point = new THREE.Vector3();
  const move = (mesh, index, matrix, normalMatrix) => {
    const position = mesh.attributes.position, normal = mesh.attributes.normal;
    point.fromBufferAttribute(position, index).applyMatrix4(matrix);
    position.setXYZ(index, point.x, point.y, point.z);
    point.fromBufferAttribute(normal, index).applyMatrix3(normalMatrix).normalize();
    normal.setXYZ(index, point.x, point.y, point.z);
  };
  for (const edit of edits) {
    edit.matrix = vehiclePartMatrix(edit);
    edit.normalMatrix = new THREE.Matrix3().getNormalMatrix(edit.matrix);
  }
  const region = new THREE.Box3();
  for (const edit of edits) {
    if (result[edit.mesh] === original[edit.mesh]) result[edit.mesh] = original[edit.mesh].clone();
    for (let i = edit.start; i < edit.start + edit.count; i++) {
      region.expandByPoint(point.fromBufferAttribute(original[edit.mesh].attributes.position, i));
      move(result[edit.mesh], i, edit.matrix, edit.normalMatrix);
    }
  }
  region.expandByScalar(.3);
  const cell = .15, grid = new Map(), key = (x, y, z) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512;
  for (const name of ['body', 'door']) {
    const position = original[name]?.attributes.position;
    for (let i = 0; position && i < position.count; i++) {
      if (!region.containsPoint(point.fromBufferAttribute(position, i))) continue;
      const k = key(Math.floor(point.x / cell), Math.floor(point.y / cell), Math.floor(point.z / cell));
      let list = grid.get(k);
      if (!list) grid.set(k, list = []);
      list.push(point.x, point.y, point.z, edits.find(edit => edit.mesh === name && i >= edit.start && i < edit.start + edit.count) || null);
    }
  }
  for (const name of ['bodyLod', 'bodyMid']) {
    if (!geo[name]) continue;
    const copy = result[name] = geo[name].clone(), position = geo[name].attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      if (!region.containsPoint(v.fromBufferAttribute(position, i))) continue;
      const cx = Math.floor(v.x / cell), cy = Math.floor(v.y / cell), cz = Math.floor(v.z / cell);
      let nearest = Infinity, owner = null;
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++) {
        const list = grid.get(key(x, y, z));
        for (let j = 0; list && j < list.length; j += 4) {
          const d = (list[j] - v.x) ** 2 + (list[j + 1] - v.y) ** 2 + (list[j + 2] - v.z) ** 2;
          if (d < nearest) { nearest = d; owner = list[j + 3]; }
        }
      }
      if (owner) move(copy, i, owner.matrix, owner.normalMatrix);
    }
  }
  for (const name of ['body', 'door', 'bodyLod', 'bodyMid']) if (result[name] && result[name] !== geo[name]) result[name].computeBoundingSphere();
  for (const edit of edits) { delete edit.matrix; delete edit.normalMatrix; }
  return result;
}
/* material substituído no Vehicle Studio: { tex (conferência), like?: índice copiado, finish?: glass|paint|solid, color?: [r,g,b] } */
function vehicleMaterialEdit(list, index, edit) {
  const own = list[index];
  if (!edit || (own.tex || '') !== (edit.tex || '')) return own;          // modelo reconvertido: ajuste antigo é ignorado
  const out = { ...(list[edit.like] || own) };
  if (edit.finish === 'glass') Object.assign(out, { glass: true, paint: false, solid: false });
  else if (edit.finish === 'paint' || edit.finish === 'solid') Object.assign(out, { glass: false, paint: edit.finish === 'paint', solid: true, opacity: 1 });
  if (edit.color) out.color = edit.color.slice();
  return out;
}
function vehicleRepairManifest(source, repair) {
  if (!repair) return source;
  const vec = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const wheels = source.wheels?.map((wheel, index) => {
    const edit = repair.wheels?.[index];
    return vec(edit?.pos) && Number.isFinite(edit.r) && edit.r >= .1 && edit.r <= 3
      ? { ...wheel, pos: edit.pos, r: edit.r, baseR: wheel.r, rot: vec(edit.rot) ? edit.rot : undefined,
        width: Number.isFinite(edit.width) ? edit.width : undefined } : wheel;
  });
  const door = source.door && vec(repair.door?.pivot) && vec(repair.door?.offset)
    ? { ...source.door, pivot: repair.door.pivot, offset: repair.door.offset, ...(Number.isFinite(repair.door.angle) && { angle: repair.door.angle }) } : source.door;
  const materials = repair.materials && source.materials
    ? source.materials.map((material, index) => vehicleMaterialEdit(source.materials, index, repair.materials[index])) : source.materials;
  const steering = vec(repair.steering?.pivot) && Array.isArray(repair.steering.ranges) ? repair.steering : source.steering;
  return { ...source, wheels, door, materials, ...(steering && { steering }) };
}
function readVehicleMeshes(base, meshes) {
  const job = Promise.all(Object.entries(meshes).map(async ([name, mesh]) => [name, await buildBinGeo(base, mesh)]))
    .then(entries => Object.fromEntries(entries));
  return job;
}
async function vehicleMeshes(id, manifest) {
  const family = vehicleAppearanceFamily(id);
  const base = VEH_BASE + id + '/';
  if (!family) return { geo: await readVehicleMeshes(base, manifest.meshes), shared: false };
  const [canonical] = family;
  if (!/^[a-z0-9_-]+$/i.test(canonical)) return { geo: await readVehicleMeshes(base, manifest.meshes), shared: false };
  if (!vehicleMeshLoads.has(canonical)) {
    const original = VEH_BASE + canonical + '/';
    const job = (id === canonical ? Promise.resolve(manifest) : fetch(original + 'model.json').then(r => r.json()))
      .then(async source => ({ meshes: source.meshes, geo: await readVehicleMeshes(original, source.meshes) }));
    vehicleMeshLoads.set(canonical, job);
  }
  try {
    const shared = await vehicleMeshLoads.get(canonical);
    if (JSON.stringify(shared.meshes) === JSON.stringify(manifest.meshes)) return { geo: { ...shared.geo }, shared: true };
  } catch (error) { vehicleMeshLoads.delete(canonical); }
  return { geo: await readVehicleMeshes(base, manifest.meshes), shared: false };
}

/* ---------- peças e aparência (data/vehicles/index.json) ---------- */
/* desenho de roda vindo de outro modelo: entra como o conjunto "P", com os materiais dele (as texturas continuam compartilhadas) */
async function vehiclePartWheel(from, man, geo) {
  try {
    const base = VEH_BASE + from.model + '/', donor = await (await fetch(base + 'model.json')).json(), key = 'wheel' + from.set;
    const meshes = { full: donor.meshes[key], lod: donor.meshes[key + 'Lod'] || donor.meshes[key] };
    const loaded = await readVehicleMeshes(base, meshes);
    centerVehicleWheelMeshes({ wheel0: loaded.full, wheel0Lod: loaded.lod }, [{ set: 0 }]);
    const used = [...new Set([...loaded.full.groups, ...loaded.lod.groups].map(g => g.materialIndex))];
    const entries = [], mats = [], textures = {};
    for (const index of used) {
      const material = { ...donor.materials[index], paint: false };
      mats.push(makeTexMaterial(material, base, donor));
      if (material.tex && donor.textures[material.tex]) {
        const name = from.model + ':' + material.tex;
        textures[name] = '../' + from.model + '/' + donor.textures[material.tex];
        material.tex = name;
      }
      entries.push(material);
    }
    for (const mesh of new Set([loaded.full, loaded.lod])) for (const group of mesh.groups) group.materialIndex = man.materials.length + used.indexOf(group.materialIndex);
    geo.wheelP = loaded.full; geo.wheelPLod = loaded.lod;
    loaded.full.computeBoundingBox();
    const size = loaded.full.boundingBox.getSize(new THREE.Vector3()), left = donor.wheels.find(w => w.set === from.set && w.pos[0] > 0);
    return { set: 'P', radius: size.y / 2, width: size.x, flipLeft: left ? !!left.flip : true, entries, mats, textures };
  } catch (error) { console.warn('Desenho de roda indisponível:', from.model, error); return null; }
}
/* cor das rodas: cópias das malhas e dos materiais de roda (a carroceria usa os mesmos índices); o pneu fica como está
   (reconhecido pelo nome do material ou por ser só a banda de fora da roda) */
function vehicleTyreGroup(geometry, group, radius) {
  const p = geometry.attributes.position, index = geometry.index.array;
  let inner = Infinity, outer = 0;
  for (let i = group.start; i < group.start + group.count; i++) {
    const r = Math.hypot(p.getY(index[i]), p.getZ(index[i]));
    inner = Math.min(inner, r); outer = Math.max(outer, r);
  }
  return outer > radius * .92 && inner > radius * .55;
}
function tintVehicleWheels(man, geo, mats, color) {
  const copies = new Map(), sets = new Map();
  const tinted = index => {
    const material = man.materials[index];
    if (/tyre|tire|pneu/i.test(material.tex || '')) return index;
    if (!copies.has(index)) {
      const copy = mats[index].clone();
      copy.color.set(color);
      copies.set(index, mats.length);
      mats.push(copy);
      man.materials.push({ ...material, paint: false, color: [0, 2, 4].map(i => parseInt(color.slice(1 + i, 3 + i), 16)) });
    }
    return copies.get(index);
  };
  man.wheels = man.wheels.map(wheel => {
    if (!sets.has(wheel.set)) {
      const next = wheel.set + 'T';
      for (const lod of ['', 'Lod']) {
        const source = geo['wheel' + wheel.set + lod];
        if (!source) continue;
        const copy = geo['wheel' + next + lod] = source.clone();
        source.computeBoundingBox();
        const radius = (source.boundingBox.max.y - source.boundingBox.min.y) / 2;
        for (const group of copy.groups) if (!vehicleTyreGroup(copy, group, radius)) group.materialIndex = tinted(group.materialIndex);
      }
      sets.set(wheel.set, next);
    }
    return { ...wheel, set: sets.get(wheel.set) };
  });
}
/* pintura (primária e secundária), interior, vidros e faróis da definição: materiais do TIPO (todas as cópias do veículo compartilham) */
const VEH_FINISH = { gloss: [0.3, 0.35], metallic: [0.26, 0.65], matte: [0.92, 0.04], pearl: [0.2, 0.45] };    // [rugosidade, metal]
const VEH_INTERIOR_TEX = /interior|seat|banco|dash|painel|steering/i;
function applyVehicleLook(man, mats) {
  const { paint, paint2, interior, glass, lights } = man.appearance || {};
  man.materials.forEach((material, i) => {
    const mat = mats[i];
    if (mat.userData.glass) {
      if (glass?.color) mat.color.set(glass.color);
      if (glass?.opacity !== undefined) mat.opacity = glass.opacity;
    } else if (material.paint && (paint || paint2)) {
      const own = material.paint2 ? paint2 || {} : {};                    // sem ajuste próprio, a cor secundária segue a principal
      const color = own.color || paint?.color, finish = own.finish || paint?.finish;
      if (color) mat.color.set(color);
      if (VEH_FINISH[finish]) [mat.roughness, mat.metalness] = VEH_FINISH[finish];
    } else if (interior?.color && VEH_INTERIOR_TEX.test(material.tex || material.missingTex || '')) {
      mat.color.set(interior.color);
    } else if (material.lamp && lights) {
      const tint = material.lamp === 'tail' ? lights.tail : lights.head;
      if (tint) mat.emissive.set(tint);
      if (lights.intensity !== undefined) mat.userData.glow = mat.emissiveIntensity = lights.intensity;
    }
  });
}

function loadVehicleType(id) {
  if (!vehTypes[id]) vehTypes[id] = (async () => {
    await vehicleDefsReady;
    const asset = VehicleDefs.asset(id);                          // variante usa a pasta (e os ajustes antigos) do modelo
    const base = VEH_BASE + asset + '/', fileMan = await (await fetch(base + 'model.json')).json();
    await Promise.all([vehicleDrivetrainsReady, vehicleWorkshopReady]);
    const [{ geo, shared }, cargoLiveries] = await Promise.all([
      vehicleMeshes(asset, fileMan),
      Promise.all((fileMan.cargoLiveries || []).map(async livery => ({ ...livery, geometry: await buildBinGeo(base, livery.mesh) })))
    ]);
    const family = vehicleAppearanceFamily(asset);
    centerVehicleWheelMeshes(geo, fileMan.wheels || []);
    const sourceMan = alignVehicleWheels(fileMan, geo);          // "original" = já alinhado; o ajuste manual vem por cima
    let man = vehicleRepairManifest(sourceMan, vehicleRepairs[asset]);
    const canonical = family?.[0], sharedTextures = vehicleSharedTextures[canonical];
    if (shared && canonical !== asset && Array.isArray(sharedTextures)) {
      const textures = { ...man.textures };
      for (const name of sharedTextures) {
        const file = textures[name];
        if (typeof file === 'string' && file.startsWith('textures/')) textures[name] = '../' + canonical + '/' + file;
      }
      man = { ...man, textures };
    }
    const rawGeo = { body: geo.body, door: geo.door };
    Object.assign(geo, applyVehiclePartEdits(geo, vehicleRepairs[asset]?.parts));
    let donor = null;
    const entry = VehicleDefs.get(id);
    if (entry) {                                                   // definição por cima: model.json -> reparos -> peças -> definição
      const from = entry.parts?.find(p => p.wheel?.from)?.wheel.from;
      if (from) donor = await vehiclePartWheel(from, man, geo);
      const widths = {};
      for (const wheel of man.wheels || []) {
        const mesh = geo['wheel' + wheel.set];
        if (mesh) { mesh.computeBoundingBox(); widths[wheel.set] = mesh.boundingBox.max.x - mesh.boundingBox.min.x; }
      }
      man = VehicleDefs.apply(man, id, widths, donor);
      const swaps = Object.entries(man.appearance?.textures || {}).filter(([name, file]) => file && man.textures?.[name]);
      if (swaps.length) {                                          // textura trocada: o caminho sai da pasta do modelo para data/
        const textures = { ...man.textures };
        for (const [name, file] of swaps) textures[name] = '../../../data/vehicle-textures/' + file;
        man = { ...man, textures };
      }
    }
    const mats = man.materials.map(m => makeTexMaterial(m, base, man));
    if (donor) {
      man = { ...man, materials: [...man.materials, ...donor.entries], textures: { ...man.textures, ...donor.textures } };
      mats.push(...donor.mats);
    }
    if (man.appearance?.wheels?.color) {
      man = { ...man, materials: [...man.materials] };
      tintVehicleWheels(man, geo, mats, man.appearance.wheels.color);
    }
    if (man.bodyParts) man = applyVehicleBodyParts(man, geo, mats);
    applyVehicleLook(man, mats);
    applyVehiclePaintFx(man, geo, mats, vehTexture);
    vehicleWetAttachAll(man, mats);                             // chuva nos veículos (vehicle-look.js): por último, depois de qualquer ajuste de shader da pintura
    const split = man.steering && vehicleSteeringSplit(geo.body, man.steering);      // volante que gira (vehicle-interact.js)
    if (split) Object.assign(geo, { bodyCab: split.body, steeringWheel: split.wheel });
    const type = { id, man, sourceMan, geo, rawGeo, family, cargoLiveries, mats };
    buildFastLod(type, base);
    vehReady[id] = type; return type;
  })();
  return vehTypes[id];
}

/* luzes: dois grupos (esquerda/direita) que piscam em fases opostas */
function buildLightPoints(man) {
  const P = { A: [], B: [] }, C = { A: [], B: [] };
  for (const l of man.lights) { const k = l.s > 0 ? 'A' : 'B', c = new THREE.Color('#' + l.c); P[k].push(...l.p); C[k].push(c.r, c.g, c.b); }
  const mk = k => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P[k], 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C[k], 3)); const p = new THREE.Points(g, lightPtsMat); p.frustumCulled = false; p.visible = false; return p; };
  return { A: mk('A'), B: mk('B') };
}
function makeVehicleMesh(type, color, cargoId) {
  if (type?.man.appearance?.paint?.color) color = undefined;      // pintura da definição vale mais que a cor sorteada
  const { man, geo } = type, mats = type.mats.map((m,i) => { if (man.materials[i].plate) { const copy = m.clone(); copy.map = plateTexture(); return copy; } if (color === undefined || !man.materials[i].paint || (man.materials[i].paint2 && man.appearance?.paint2?.color)) return m; const copy = cloneVehicleMaterial(m); copy.color.setHex(color); return copy; });
  const root = new THREE.Group(), tilt = new THREE.Group(); root.add(tilt);
  const hiList = [], loList = [];
  const fast = !!geo.bodyFast, fmats = fast ? [type.restMat].concat(mats) : mats, hi = new THREE.Mesh(geo.bodyCab || geo.body, mats), lo = new THREE.Mesh(fast ? geo.bodyFast : geo.bodyLod, fmats), farM = fast ? new THREE.Mesh(geo.bodyFar, fmats) : null; tilt.add(hi, lo); hiList.push(hi); loList.push(lo); if (farM) tilt.add(farM);
  // porta do motorista: malha própria do modelo (door.bin), articulada na dobradiça; só existe no nível de detalhe 0 (nos outros ela fica fechada e embutida na carroceria)
  let door = null;
  if (man.door && geo.door) {
    const p = man.door.pivot, offset = man.door.offset || [0, 0, 0], hinge = new THREE.Group(), dm = new THREE.Mesh(geo.door, mats);
    hinge.position.fromArray(p); dm.position.set(offset[0] - p[0], offset[1] - p[1], offset[2] - p[2]);
    hinge.add(dm); tilt.add(hinge); hiList.push(dm);
    door = { hinge, mesh: dm, a: 0, target: 0, rate: 3, sign: man.door.sign, len: man.door.len,
      open: man.door.angle ? THREE.MathUtils.degToRad(man.door.angle) : undefined };
  }
  let steering = null;
  if (geo.steeringWheel) {
    const p = man.steering.pivot, group = new THREE.Group(), wheel = new THREE.Mesh(geo.steeringWheel, mats);
    group.position.fromArray(p); wheel.position.set(-p[0], -p[1], -p[2]);
    group.add(wheel); tilt.add(group); hiList.push(wheel);
    steering = { group, mesh: wheel, axis: vehicleSteerAxis(man.steering) };
  }
  const wheels = [];
  for (const w of man.wheels) {
    const pivot = new THREE.Group(), tune = new THREE.Group(), spin = new THREE.Group();
    pivot.position.set(w.pos[0], w.pos[1], w.pos[2]);
    const wh = new THREE.Mesh(geo['wheel' + w.set], mats), wl = new THREE.Mesh(geo['wheel' + w.set + 'Lod'], mats);
    spin.add(wh, wl); hiList.push(wh); loList.push(wl);
    if (w.flip) spin.rotation.y = Math.PI;           // face externa do pneu para o lado esquerdo
    const adjust = vehicleWheelTune(w);
    tune.rotation.copy(adjust.rotation); tune.scale.copy(adjust.scale);
    tune.add(spin); pivot.add(tune); root.add(pivot); wheels.push({ pivot, tune, w: spin, front: w.front, radius:w.r });
  }
  const L = buildLightPoints(man); tilt.add(L.A, L.B);
  const choices = type.cargoLiveries || [];
  const selected = choices.length ? choices.find(livery => livery.id === cargoId) || choices[Math.floor(Math.random() * choices.length)] : null;
  const cargo = selected ? { mesh: new THREE.Mesh(selected.geometry, mats), choices, id: selected.id } : null;
  if (cargo) tilt.add(cargo.mesh);
  const repairedDoor = !!door && man.door.offset?.some(value => value !== 0);
  root.userData = { door, steering, tilt, wheels, lights: L, hiList, loList, farM, cargo, repairedDoor, lodLevel: -1, lodHi: null, typeId: man.id, kind: man.kind, dirt: 0, ownedMats: mats.filter((m,i)=>m!==type.mats[i]) };
  setVehLod(root.userData, true);
  return root;
}
function setVehicleCargoLivery(vehicle, id) {
  const cargo = vehicle.userData.cargo;
  const choice = cargo?.choices.find(livery => livery.id === id);
  if (!choice) return false;
  cargo.mesh.geometry = choice.geometry;
  cargo.id = choice.id;
  return true;
}
/* nível de detalhe: malha completa de perto, simplificada de longe */
/* nível: 0 = detalhe total (perto), 1 = médio, 2 = longe (true/false = 0/1 por compatibilidade) */
function setVehLod(u, lvl, own) {
  if (u.repairedDoor) lvl = 0; // Os LODs importados contêm a porta na posição anterior ao reparo.
  lvl = lvl === true ? 0 : lvl === false ? 1 : lvl; if (lvl === 2 && !u.farM) lvl = 1;
  if (u.lodLevel === lvl) return; u.lodLevel = lvl; u.lodHi = lvl === 0;
  u.hiList.forEach(m => { m.visible = lvl === 0; m.castShadow = lvl === 0 && !!own; });         // só o carro do jogador projeta sombra com o modelo completo (centenas de milhares de triângulos)
  u.loList.forEach(m => { m.visible = lvl === 1; m.castShadow = lvl === 1; });
  if (u.farM) { u.farM.visible = lvl === 2; u.farM.castShadow = lvl === 2; }
}
/* dimensões de colisão a partir do modelo */
function applyVehDims(c, man) {
  const d = man.dims, col = man.colliders || {}, cr = col.radius ?? clamp(d.width / 2 * 0.95, 0.4, 1.6);
  c.cr = cr; c.hl = col.halfLength ?? Math.max(0, d.len / 2 - cr); c.len = d.len; c.wr = d.wheelRadius; c.kind = man.kind;
  c.handling = man.handling || {}; c.modelId = man.id; c.physicsCfg = man.physics || null; c.dims = man.dims; c.service = man.service || (man.physics && man.physics.service) || null; c.vehName = man.name;
  c.assetId = man.assetId || man.id;                              // modelo por trás de uma variante (física e som se guiam por ele)
  c.drivetrain = VehicleDefs.drivetrain(vehicleDrivetrains[c.assetId.toLowerCase()], man);
  c.handlingOverrides = man.handlingOverrides || null;            // handling da definição, aplicado por cima do perfil (car-physics-core.js)
  c.partModifiers = man.partModifiers || null;                    // peso e efeitos das peças instaladas (antes do handling)
  if (c.handling.cruise) c.cruise = R2(...c.handling.cruise);
}
