/* NEON COAST — Dano dos veículos: deformação REAL da lataria, vidros, faróis, rodas e destroços.

   Cada batida deforma os vértices da própria malha do carro (todas as versões: completa, média, longe e a porta), a partir de:
   • ponto e ALTURA do impacto (para-choque de carro, para-choque alto de caminhão/ônibus, parede inteira, poste/árvore estreito,
     teto quando o carro cai capotado, assoalho quando cai de pé);
   • direção (para dentro do carro) e quanto o carro RASPOU de lado (o amassado se alonga e vira um risco comprido);
   • força (velocidade de aproximação × peso do outro lado): zona de deformação que encolhe (a frente encurta numa batida forte),
     amassado local, dobras/rugas (ruído), capô que estufa para cima, teto que cede numa batida lateral forte.
   Cada batida tem formato/ruído próprios: nunca sai igual. O metal amassado ganha sombreado facetado (normais pelas derivadas da tela),
   arranhões com o metal aparecendo; vidros trincam e quebram (o vão fica aberto só onde bateu); faróis/lanternas atingidos apagam;
   roda atingida entorta (cambagem) e o carro puxa; em batida muito forte a roda pode soltar. Saem faíscas, cacos e pedaços.
   Também guarda dano por região (frente, trás, esquerda, direita) que tira potência, desalinha e limita o esterço (car-physics-core).

   DESTRUIÇÃO PROGRESSIVA (conta em damage-model.js, aqui só o visual e o mundo): cada batida soma energia (massa x velocidade relativa) em ZONAS
   (para-choques, capô, porta-malas, porta, vidros, faróis, laterais, teto) e a zona passa por estágios: amassado leve -> solta/aberta
   (capô abre e balança, para-choque pende) -> desprendida (vira peça física: gravidade, quica, some depois; no máximo 24 ao mesmo tempo, com reuso).
   Batida frontal forte ferra o MOTOR: < 50% fumaça e perde potência, < 25% falha e morre, depois pode pegar fogo; o fogo gasta o tanque e o
   carro explode (área de dano em gente e carros, peças voam, vira carcaça queimada). Sem batida o carro é exatamente o de antes. */
'use strict';

const wheelDebris = [];
const clampD = (v, a, b) => Math.max(a, Math.min(b, v));
const vehDamage = c => c.dmg || (c.dmg = { front: 0, rear: 0, left: 0, right: 0, total: 0, lost: 0, smokeT: 0 });
const dmgState = c => { const d = vehDamage(c); return d.zn || (d.zn = VehDamageModel.createState()); };   // zonas + motor + fogo (damage-model.js)
let vehDmgParts = {};                                  // faixas de vértices do capô, porta-malas e para-choques (data/vehicle-damage-parts.json)
if (typeof fetch === 'function' && !(typeof window !== 'undefined' && window.NEON_EDITOR)) fetch('data/vehicle-damage-parts.json').then(r => r.ok ? r.json() : {}).then(j => { vehDmgParts = j || {}; }).catch(() => {});
const MAX_DEFORMED = 12;                               // carros com malha própria deformada ao mesmo tempo (os mais antigos voltam a compartilhar)
const deformedCars = [];

/* ---------- material: metal amassado facetado, arranhões, vidro trincado/quebrado, farol apagado ---------- */
function dmgPatch(shader) {
  const glass = !!(this.userData && this.userData.dmgGlass);
  shader.uniforms.uBurn = (this.userData && this.userData.burn) || { value: 0 };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float aDmg; varying float vDmg; varying vec3 vDmgP;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n vDmg = aDmg; vDmgP = position;');
  let fs = shader.fragmentShader.replace('#include <common>', `#include <common>
varying float vDmg; varying vec3 vDmgP; uniform float uBurn;
float dmgN(vec3 p){ return fract(sin(dot(floor(p), vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float dmgNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(dmgN(i), dmgN(i + vec3(1,0,0)), f.x), mix(dmgN(i + vec3(0,1,0)), dmgN(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(dmgN(i + vec3(0,0,1)), dmgN(i + vec3(1,0,1)), f.x), mix(dmgN(i + vec3(0,1,1)), dmgN(i + vec3(1,1,1)), f.x), f.y), f.z); }`);
  if (glass) fs = fs.replace('#include <map_fragment>', `#include <map_fragment>
  if (uBurn > 0.6) discard;                                                               // carcaça queimada: sem vidro
  if (vDmg > 0.01) { float n = dmgNoise(vDmgP * 9.0) * 0.6 + dmgNoise(vDmgP * 23.0) * 0.4;
    if (vDmg > 0.3 + 0.25 * n) discard;                                                   // vidro estourado: o vão fica aberto
    float crack = smoothstep(0.02, 0.3, vDmg) * (0.55 + 0.45 * step(0.62, fract(n * 7.0)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.92), crack * 0.75); diffuseColor.a = mix(diffuseColor.a, 0.82, crack); }`);
  else fs = fs.replace('#include <map_fragment>', `#include <map_fragment>
  if (uBurn > 0.01) { float bn = dmgNoise(vDmgP * 6.0) * 0.6 + dmgNoise(vDmgP * 31.0) * 0.4; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.04, 0.036) * (0.5 + 1.1 * bn), clamp(uBurn * (0.6 + 0.5 * bn), 0.0, 0.96)); }   // fuligem
  if (vDmg > 0.01) { float n = dmgNoise(vDmgP * 14.0), s = dmgNoise(vDmgP * vec3(3.0, 40.0, 3.0));
    diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.05, 0.8, vDmg) * (0.6 + 0.4 * n);                         // tinta suja/sombreada
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.56, 0.58) * (0.7 + 0.5 * n), smoothstep(0.35, 0.95, vDmg) * step(0.55, s) * 0.85); }`)   // arranhão: metal aparecendo
    .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
  if (vDmg > 0.04) { vec3 fdx = dFdx(vViewPosition), fdy = dFdy(vViewPosition); vec3 fn = normalize(cross(fdx, fdy));
    normal = normalize(mix(normal, fn, clamp(vDmg * 1.8, 0.0, 0.9))); }`)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= (1.0 - smoothstep(0.08, 0.3, vDmg)) * (1.0 - step(0.2, uBurn));');      // farol/lanterna quebrado apaga
  shader.fragmentShader = fs;
}
function patchMat(m, glass, burn) {
  const cm = m.clone(); cm.userData = { dmgGlass: glass, burn }; cm.customProgramCacheKey = () => 'dmg' + (glass ? 'G' : '') + (cm.isMeshLambertMaterial ? 'L' : '') + (m.vehFx ? vehicleFxKey(m.vehFx) : '');
  const fx = m.vehFx; cm.onBeforeCompile = fx ? shader => { dmgPatch.call(cm, shader); vehiclePaintPatch(shader, fx); } : dmgPatch;   // perolizado e adesivo continuam
  if (fx) cm.vehFx = fx;
  if (m.userData && m.userData.carWet) vehicleWetAttach(cm, m.userData.carWet);   // chuva nos veículos (vehicle-look.js): depois do dano/pintura
  if (typeof vehLampMats !== 'undefined' && vehLampMats.includes(m)) { vehLampMats.push(cm); cm.addEventListener('dispose', () => { const i = vehLampMats.indexOf(cm); if (i >= 0) vehLampMats.splice(i, 1); }); }
  return cm;
}

/* ---------- geometria própria do carro (posições + dano por vértice), compartilhando índices/normais/UV com o tipo ---------- */
function glassMask(type, geo, offset) {                // vértices de vidro (para trincar/estourar e não "amassar" como lata)
  if (geo.userData.glassMask) return geo.userData.glassMask;
  const n = geo.attributes.position.count, mask = new Uint8Array(n), idx = geo.index.array, man = type.man;
  for (const g of geo.groups) { const mi = g.materialIndex - offset, m = man.materials[mi], tm = type.mats[mi];
    if (!m || !(m.glass || (tm && tm.transparent && tm.opacity < 0.5))) continue;
    for (let k = g.start; k < g.start + g.count; k++) mask[idx[k]] = 1; }
  return geo.userData.glassMask = mask;
}
/* grade espacial dos vértices (uma vez por geometria do tipo): a batida só percorre as células da região atingida */
const VG_CELL = 0.35;
function vertexGrid(src) {
  if (src.userData.vgrid) return src.userData.vgrid;
  const P = src.attributes.position.array, n = src.attributes.position.count;
  let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
  for (let i = 0; i < n; i++) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z; }
  const nx = Math.max(1, Math.ceil((x1 - x0) / VG_CELL) + 1), ny = Math.max(1, Math.ceil((y1 - y0) / VG_CELL) + 1), nz = Math.max(1, Math.ceil((z1 - z0) / VG_CELL) + 1);
  const cellOf = new Int32Array(n), count = new Int32Array(nx * ny * nz + 1);
  for (let i = 0; i < n; i++) { const c = (Math.floor((P[i * 3 + 2] - z0) / VG_CELL) * ny + Math.floor((P[i * 3 + 1] - y0) / VG_CELL)) * nx + Math.floor((P[i * 3] - x0) / VG_CELL); cellOf[i] = c; count[c + 1]++; }
  for (let c = 1; c < count.length; c++) count[c] += count[c - 1];
  const order = new Int32Array(n), fill = count.slice(0, -1); for (let i = 0; i < n; i++) order[fill[cellOf[i]]++] = i;
  return src.userData.vgrid = { x0, y0, z0, nx, ny, nz, start: count, order };
}
function ownGeo(src, type, offset) {
  const g = new THREE.BufferGeometry();
  for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
  g.setIndex(src.index); g.groups = src.groups.map(x => ({ ...x }));
  const pos = src.attributes.position.clone(); g.setAttribute('position', pos);
  const n = pos.count; g.setAttribute('aDmg', new THREE.BufferAttribute(new Float32Array(n), 1));
  if (src.boundingSphere) g.boundingSphere = src.boundingSphere.clone(); if (src.boundingBox) g.boundingBox = src.boundingBox.clone();
  return { g, base: src.attributes.position.array, P: pos.array, A: g.attributes.aDmg.array, n, glass: glassMask(type, src, offset), grid: vertexGrid(src), src, type, off: offset };
}
function ensureDeform(c) {
  const u = c.mesh.userData; if (u.def) return u.def;
  const type = vehReady[c.modelId]; if (!type || !u.hiList || !u.hiList[0] || !u.loList || !u.loList[0]) return null;
  // limite de carros deformados: o mais antigo (que não é o do jogador) volta para a malha original
  while (deformedCars.length >= MAX_DEFORMED) { const o = deformedCars.find(x => x !== player.car && !x.personal) || deformedCars[0]; releaseDeform(o); }
  const geo = type.geo, def = { list: [], hits: 0 };
  const hi = u.hiList[0], lo = u.loList[0], far = u.farM, door = u.door && u.door.mesh;
  const burn = { value: 0 }, srcMats = hi.material, mats = srcMats.map((m, i) => patchMat(m, !!(type.man.materials[i] && type.man.materials[i].glass) || (m.transparent && m.opacity < 0.5), burn));
  const loMats = Array.isArray(lo.material) && lo.material.length === mats.length + 1 ? [patchMat(lo.material[0], false, burn)].concat(mats) : mats;
  const attach = (mesh, mm, off, role) => { if (!mesh) return; const d = ownGeo(mesh.geometry, type, off); d.role = role; d.mesh = mesh; d.orig = mesh.geometry; mesh.geometry = d.g; mesh.material = mm; def.list.push(d); };
  attach(hi, mats, 0, 'hi'); attach(lo, loMats, loMats === mats ? 0 : 1, 'lo'); if (far) attach(far, loMats, loMats === mats ? 0 : 1, 'far'); if (door) attach(door, mats, 0, 'door');
  def.mats = loMats === mats ? mats : loMats; def.burn = burn; def.pmats = mats;
  u.ownedMats = (u.ownedMats || []).concat(def.mats); u.def = def; c.deformed = true; deformedCars.push(c);
  const bb = (geo.body.boundingBox || (geo.body.computeBoundingBox(), geo.body.boundingBox)); def.box = bb;
  if (c.dmg && c.dmg.zn) syncDamageVisuals(c, def);                       // o carro já vinha machucado (estava longe da câmera ou veio do save)
  return def;
}
function releaseDeform(c) {
  const i = deformedCars.indexOf(c); if (i >= 0) deformedCars.splice(i, 1);
  const u = c.mesh && c.mesh.userData, def = u && u.def; if (!def) return;
  const type = vehReady[c.modelId];
  clearPartVisuals(c);
  for (const d of def.list) { d.mesh.geometry = d.orig; d.g.dispose(); }
  if (type) { u.hiList[0].material = type.mats.slice(); if (u.door) u.door.mesh.material = u.hiList[0].material; }
  u.def = null; c.deformed = false;
}

/* ---------- a deformação ---------- */
// imp: I (ponto local), N (para dentro), T (tangente do raspão), depth, R (raio lateral), vy (escala vertical), elong (alongamento no raspão), up (estufar capô), seed
function deformList(def, imp) {
  const { I, N, T, depth, R, vy, elong, seed } = imp, cap = imp.cap || 1.25, R2r = (R * 2.4) ** 2, dz = depth * 2.6, s1 = seed * 17.3, s2 = seed * 7.1;
  const bx = (N[1] * T[2] - N[2] * T[1]), by = (N[2] * T[0] - N[0] * T[2]), bz = (N[0] * T[1] - N[1] * T[0]);   // binormal (vertical da batida)
  let touched = 0;
  const ext = Math.max(R * 2.4 * elong, R * 2.4 * vy, dz, 0.9) + 0.05;        // caixa de influência
  for (const d of def.list) {
    const P = d.P, Bs = d.base, A = d.A, G = d.glass, vg = d.grid;
    const cx0 = Math.max(0, Math.floor((I[0] - ext - vg.x0) / VG_CELL)), cx1 = Math.min(vg.nx - 1, Math.floor((I[0] + ext - vg.x0) / VG_CELL));
    const cy0 = Math.max(0, Math.floor((I[1] - ext - vg.y0) / VG_CELL)), cy1 = Math.min(vg.ny - 1, Math.floor((I[1] + ext - vg.y0) / VG_CELL));
    const cz0 = Math.max(0, Math.floor((I[2] - ext - vg.z0) / VG_CELL)), cz1 = Math.min(vg.nz - 1, Math.floor((I[2] + ext - vg.z0) / VG_CELL));
    for (let gz = cz0; gz <= cz1; gz++) for (let gy = cy0; gy <= cy1; gy++) { const row = (gz * vg.ny + gy) * vg.nx;
    for (let k = vg.start[row + cx0], kEnd = vg.start[row + cx1 + 1]; k < kEnd; k++) {
      const i = vg.order[k], o = i * 3, x = Bs[o], y = Bs[o + 1], z = Bs[o + 2];
      const rx = x - I[0], ry = y - I[1], rz = z - I[2];
      const s = rx * N[0] + ry * N[1] + rz * N[2];                      // profundidade a partir da superfície atingida (para dentro > 0)
      if (s > dz || s < -0.9) continue;
      const ux = rx - N[0] * s, uy = ry - N[1] * s, uz = rz - N[2] * s;  // deslocamento lateral
      const t = (ux * T[0] + uy * T[1] + uz * T[2]) / elong, v = (ux * bx + uy * by + uz * bz) / vy;
      const q2 = t * t + v * v; if (q2 > R2r) continue;
      const wl = Math.exp(-q2 / (R * R) * 2.0);
      const crush = s <= 0 ? 1 : Math.pow(Math.max(0, 1 - s / dz), 1.6);
      const nz = 0.5 + 0.5 * Math.sin(x * 9.1 + s1) * Math.sin(y * 11.7 + z * 6.3 + s2);                 // dobras da lata
      const fold = Math.sin(t * 7.0 + s2) * Math.sin(v * 5.0 + s1);
      let push = depth * wl * crush * (0.72 + 0.56 * nz);
      if (push < 0.002) continue;
      if (G[i]) { A[i] = Math.min(1, A[i] + wl * crush * (0.35 + depth * 1.4)); push *= 0.5; }          // vidro: trinca/estoura mais do que amassa
      else A[i] = Math.min(1, A[i] + Math.min(1, push * 2.6 + wl * crush * 0.15));
      // deslocamento: para dentro, rugas para os lados, capô/porta-malas estufa (impacto de frente/trás) ou teto cede (lateral)
      const side = Math.abs(N[0]) > 0.6, up = (!side && y > I[1] + 0.15) ? push * imp.up * Math.min(1, (y - I[1]) / 0.6) : side && y > I[1] + 0.5 ? -push * 0.18 : 0;
      let dx = N[0] * push + T[0] * fold * push * 0.22, dy = N[1] * push + up + fold * push * 0.1, dz2 = N[2] * push + T[2] * fold * push * 0.22;
      const cx = P[o] + dx - x, cy = P[o + 1] + dy - y, cz = P[o + 2] + dz2 - z, cl = Math.hypot(cx, cy, cz);
      if (cl > cap) { const k = cap / cl; dx = cx * k - (P[o] - x); dy = cy * k - (P[o + 1] - y); dz2 = cz * k - (P[o + 2] - z); }   // limite de amassado acumulado
      P[o] += dx; P[o + 1] += dy; P[o + 2] += dz2; touched++;
    } }
    d.g.attributes.position.needsUpdate = true; d.g.attributes.aDmg.needsUpdate = true;
  }
  return touched;
}

/* ---------- destroços: faíscas, cacos de vidro, pedaços de plástico/tinta ---------- */
const DEBRIS_MAX = 90, debris = [], debrisGeo = new THREE.BoxGeometry(1, 1, 1);
const debrisMats = { glass: new THREE.MeshStandardMaterial({ color: 0xcfe6ee, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.75 }), plastic: new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.7 }) };
const SPARK_N = 240, sparkPos = new Float32Array(SPARK_N * 3), sparkVel = new Float32Array(SPARK_N * 3), sparkLife = new Float32Array(SPARK_N); let sparkHead = 0;
const sparkGeo = new THREE.BufferGeometry(); sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
const sparkTex = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 32; const g = cv.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, 'rgba(255,255,230,1)'); gr.addColorStop(0.35, 'rgba(255,200,90,0.9)'); gr.addColorStop(1, 'rgba(255,120,20,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(cv); })();
const sparks = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ map: sparkTex, color: 0xffffff, size: 0.12, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
sparks.frustumCulled = false; scene.add(sparks); for (let i = 0; i < SPARK_N; i++) sparkPos[i * 3 + 1] = -1000;
function spawnSparks(x, y, z, vx, vz, n) { for (let k = 0; k < n; k++) { const i = sparkHead = (sparkHead + 1) % SPARK_N; sparkPos.set([x, y, z], i * 3); sparkVel.set([vx * 0.5 + R2(-3, 3), R2(1, 4.5), vz * 0.5 + R2(-3, 3)], i * 3); sparkLife[i] = R2(0.25, 0.6); } }
function spawnDebris(x, y, z, vx, vz, n, kind, color) {
  for (let k = 0; k < n; k++) {
    let mat = debrisMats[kind]; if (kind === 'paint') { mat = new THREE.MeshStandardMaterial({ color: color || 0x777777, roughness: 0.4, metalness: 0.4 }); }
    const m = new THREE.Mesh(debrisGeo, mat), s = kind === 'glass' ? R2(0.03, 0.07) : R2(0.05, 0.16); m.scale.set(s * R2(0.6, 1.6), s * 0.25, s * R2(0.6, 1.4));
    m.position.set(x + R2(-0.3, 0.3), y + R2(-0.1, 0.2), z + R2(-0.3, 0.3)); m.castShadow = false; scene.add(m);
    debris.push({ m, vx: vx * 0.6 + R2(-2.5, 2.5), vy: R2(1, 4), vz: vz * 0.6 + R2(-2.5, 2.5), wx: R2(-12, 12), wz: R2(-12, 12), life: R2(6, 12), own: kind === 'paint' });
    while (debris.length > DEBRIS_MAX) { const o = debris.shift(); scene.remove(o.m); if (o.own) o.m.material.dispose(); }
  }
}

/* ---------- batida ----------
   impact = velocidade de aproximação (m/s) no ponto (px, pz); other = o outro veículo (ou null); nx,nz = normal no mundo (empurra ESTE carro para fora);
   info.kind: 'wall' | 'pole' | 'land' (queda) */
function applyVehicleDamage(c, impact, other, px, pz, nx, nz, info) {
  if (!c.physics) return;
  const p = c.physics, kind = info && info.kind || (other ? 'car' : 'wall');
  if (p.cfg && p.cfg.deform) impact *= 0.5 + 0.5 * p.cfg.deform / 0.8;                     // modo GTA IV: multiplicador de deformação do carro (handling.dat)
  // velocidade de raspão (tangente ao contato)
  let vt = 0, tx = 0, tz = 0;
  if (nx !== undefined) { const ovx = other && other.physics ? other.physics.vx : 0, ovz = other && other.physics ? other.physics.vz : 0, rvx = p.vx - ovx, rvz = p.vz - ovz; tx = -nz; tz = nx; vt = rvx * tx + rvz * tz; }
  const scrape = Math.abs(vt) > 7 && impact < 3.5 && kind !== 'land';
  if (impact < 3.5 && !scrape) return;
  if (scrape) { if ((c.scrapeCd || 0) > 0) return; c.scrapeCd = 0.18; }
  else { if ((c.dmgCd || 0) > 0 && impact <= (c.lastImpact || 0) * 1.25) return; c.lastImpact = impact; c.dmgCd = 0.45; }
  if (typeof sfxImpact === 'function') sfxImpact(c, impact, scrape, px === undefined ? c.x : px, pz === undefined ? c.z : pz, kind);
  const mass = p.cfg.mass, om = other && other.physics ? other.physics.cfg.mass : kind === 'pole' ? 2500 : 14000;
  const sev = scrape ? 0.05 : clampD((impact - 3.5) / 26, 0, 1.2) * clampD(Math.sqrt(om / mass), 0.4, 1.7);
  const d = vehDamage(c), ddx = px - c.x, ddz = pz - c.z, sh = Math.sin(c.h), ch = Math.cos(c.h);
  const lz = ddx * sh + ddz * ch, lx = ddx * ch - ddz * sh;                       // local: +z frente, +x esquerda
  const front = Math.abs(lz) >= Math.abs(lx) * 0.8;
  if (!scrape) {
    if (front) d[lz > 0 ? 'front' : 'rear'] = clampD(d[lz > 0 ? 'front' : 'rear'] + sev * 0.8, 0, 1);
    d[lx > 0 ? 'left' : 'right'] = clampD(d[lx > 0 ? 'left' : 'right'] + sev * (front ? 0.25 : 0.8), 0, 1);
    d.total = clampD(d.total + sev * 0.45, 0, 1);
  }
  /* a malha própria entra ANTES de somar as zonas: o primeiro estágio já é animado (e não só sincronizado) */
  const far = c !== player.car && Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 75;
  const def = far ? c.mesh.userData.def || null : ensureDeform(c);
  /* zonas: energia (massa dos dois lados x velocidade relativa) distribuída pelo ponto/altura/lado do contato */
  const M = VehDamageModel, zst = dmgState(c), upsideLand = kind === 'land' && Math.cos(p.roll) * Math.cos(p.pitch) < 0.2;
  const tough = clampD(Math.sqrt(mass / 1600), 0.8, 1.6) * (c.cop || c.police ? 1.1 : 1);
  const zs = scrape ? 0.04 : kind === 'land' ? M.severity(mass, Infinity, impact * (upsideLand ? 0.85 : 0.6), tough) : M.severity(mass, other ? om : kind === 'pole' ? 2500 : Infinity, impact, tough);
  const u0 = c.mesh.userData, dh = (c.dims && c.dims.height) || 1.5, oh0 = other && other.dims ? other.dims.height : other ? 1.5 : 1;
  const zhit = { s: zs, scrape,
    side: kind === 'land' ? (upsideLand ? 'roof' : 'under') : front ? (lz > 0 ? 'front' : 'rear') : (lx > 0 ? 'left' : 'right'),
    lat: clampD(lx / (((c.dims && c.dims.width) || 2) / 2), -1, 1), along: clampD(lz / ((c.len || 4.4) / 2), -1, 1),
    high: clampD((kind === 'car' ? 0.28 + oh0 * 0.2 : kind === 'pole' ? 0.7 : 0.55) / dh, 0, 1),
    doorSide: u0.door && u0.door.hinge ? (u0.door.hinge.position.x > 0 ? 'left' : 'right') : null };
  const zacc = ({ front: Math.max(zst.z.bumperF, zst.z.hood), rear: Math.max(zst.z.bumperR, zst.z.trunk), left: zst.z.sideL, right: zst.z.sideR, roof: zst.z.roof, under: 0 })[zhit.side] || 0;   // dano já acumulado ali: estrutura enfraquecida
  const zres = M.applyHit(zst, zhit);
  zst.lastHit = { nx: nx || 0, nz: nz || 0, s: zs };
  /* geometria da batida no espaço do modelo */
  const gy = p.y - p.cfg.cg, wy = Math.max(0.2, gy);
  let N, I, depth, R, vy, elong = 1, up = 0.3;
  if (def) {
    const b = def.box, cz0 = p.centerZ;
    if (kind === 'land') {
      const upside = Math.cos(p.roll) * Math.cos(p.pitch) < 0.2;                   // capotado: o teto amassa
      N = upside ? [0, -1, 0] : [0, 1, 0];
      I = [lx * 0.5, upside ? b.max.y : b.min.y + 0.15, cz0 + R2(-0.6, 0.6)];
      depth = clampD((impact - 6) * (upside ? 0.045 : 0.012), 0, upside ? 0.55 : 0.12); R = upside ? 1.0 + depth : 1.4; vy = upside ? 1.3 : 1.2; up = 0;
      if (upside) d.total = clampD(d.total + 0.25, 0, 1);
    } else {
      // normal para dentro, em coordenadas do carro
      // nx,nz empurram o carro para FORA do obstáculo = do ponto de contato para dentro da lataria; passa para o espaço do carro
      let lnx = nx !== undefined ? nx * ch - nz * sh : -Math.sign(lx || 1) * (front ? 0.2 : 1), lnz = nx !== undefined ? nx * sh + nz * ch : -Math.sign(lz || 1) * (front ? 1 : 0.2);
      const ln = Math.hypot(lnx, lnz) || 1; lnx /= ln; lnz /= ln;
      // ponto de entrada: do centro local, sai na direção oposta à normal até a caixa do modelo
      const ox = clampD(lx, b.min.x, b.max.x), oz = clampD(lz + cz0, b.min.z, b.max.z);
      let tmax = 1e9; if (lnx > 1e-3) tmax = Math.min(tmax, (ox - b.min.x) / lnx); if (lnx < -1e-3) tmax = Math.min(tmax, (ox - b.max.x) / lnx);
      if (lnz > 1e-3) tmax = Math.min(tmax, (oz - b.min.z) / lnz); if (lnz < -1e-3) tmax = Math.min(tmax, (oz - b.max.z) / lnz);
      tmax = Math.max(0, Math.min(tmax, 6));
      // altura: para-choque do outro veículo (caminhão/ônibus bate alto), parede pega a frente inteira, poste é estreito e alto
      const oh = other && other.dims ? other.dims.height : other ? 1.5 : 1.0;
      const hitY = kind === 'car' ? clampD(0.28 + oh * 0.2 + (other && other.physics && other.physics.cfg ? (other.physics.y - (other.physics.cfg.cg || 0.5)) - wy : 0), 0.3, 1.5) : kind === 'pole' ? R2(0.5, 0.9) : R2(0.45, 0.7);
      I = [ox - lnx * tmax, b.min.y + hitY, oz - lnz * tmax]; N = [lnx, 0, lnz];
      const k = scrape ? 0.02 + Math.min(0.08, Math.abs(vt) * 0.004) : clampD(0.012 * Math.pow(impact, 1.35) * clampD(Math.sqrt(om / mass), 0.45, 1.9), 0, 0.95);
      depth = k * R2(0.85, 1.15) * (scrape ? 1 : 1 + 0.5 * clampD(zacc, 0, 1));
      R = kind === 'pole' ? 0.26 + depth * 0.18 : kind === 'wall' ? 0.85 + depth * 0.8 : 0.7 + depth * 0.65;
      vy = kind === 'pole' ? 4 : kind === 'wall' ? 0.9 : 0.55 + oh * 0.12;
      if (scrape || Math.abs(vt) > 4) elong = 1 + Math.min(3.5, Math.abs(vt) / 5);
      up = Math.abs(lnz) > 0.6 ? R2(0.2, 0.45) : 0;
    }
    const T = [tx ? (tx * ch - tz * sh) : -N[2], 0, tx ? (tx * sh + tz * ch) : N[0]], tl = Math.hypot(T[0], T[2]) || 1; T[0] /= tl; T[2] /= tl;
    if (Math.abs(N[1]) > 0.5) { T[0] = 1; T[1] = 0; T[2] = 0; }
    if (![...I, ...N, depth, R, vy, elong].every(Number.isFinite)) return;      // dados de colisão inválidos: não amassa
    const imp = { I, N, T, depth, R, vy, elong, up, seed: Math.random() * 100, cap: clampD(0.5 + 0.8 * Math.max(zacc, zs * 0.6), 0.5, 1.3) };   // teto do amassado: cresce com o dano acumulado da zona
    if (c.personal) rememberHit(c, imp);                                      // carro do jogador: o amassado vai para o save
    def.hits++; deformList(def, imp);
    syncDamageVisuals(c, def, zres, { nx, nz, impact });                      // vidros, faróis e peças que mudaram de estágio
    // roda perto da batida entorta (cambagem); muito perto + muito forte: pode soltar
    if (!scrape && kind !== 'land') {
      // as rodas perto da zona amassada são empurradas junto (visual; a física continua com o entre-eixos original)
      const u = c.mesh.userData;
      p.wheels.forEach((w, i) => { const wv = u.wheels[i]; if (!wv || w.lost) return; const rx = w.x - I[0], ry = w.y - I[1], rz = w.z - I[2], s = rx * N[0] + ry * N[1] + rz * N[2];
        const ux = rx - N[0] * s, uz = rz - N[2] * s, q2 = ux * ux + uz * uz, dz = depth * 2.6; if (s > dz || q2 > (R * 2.4) ** 2) return;
        const push = Math.min(0.45, depth * Math.exp(-q2 / (R * R) * 1.2) * (s <= 0 ? 1 : Math.pow(1 - s / dz, 1.6)) * 0.8);
        if (!wv.home) wv.home = wv.pivot.position.clone(); wv.pivot.position.x += N[0] * push; wv.pivot.position.z += N[2] * push;
        const off = Math.hypot(wv.pivot.position.x - wv.home.x, wv.pivot.position.z - wv.home.z); if (off > 0.5) { wv.pivot.position.x = wv.home.x + (wv.pivot.position.x - wv.home.x) * 0.5 / off; wv.pivot.position.z = wv.home.z + (wv.pivot.position.z - wv.home.z) * 0.5 / off; } });
      let best = -1, bd = 1e9;
      p.wheels.forEach((w, i) => { if (w.lost) return; const dd = Math.hypot(w.x - I[0], w.z - I[2]); if (dd < bd) { bd = dd; best = i; } });
      if (best >= 0 && bd < 1.2 && depth > 0.18 && u.wheels[best]) { const wv = u.wheels[best]; wv.camber = clampD((wv.camber || 0) + Math.sign(p.wheels[best].x || 1) * depth * R2(0.25, 0.5), -0.4, 0.4); wv.pivot.rotation.z = wv.camber; d[p.wheels[best].x > 0 ? 'left' : 'right'] = clampD(d[p.wheels[best].x > 0 ? 'left' : 'right'] + 0.15, 0, 1); }
      if (impact > 20 && sev > 0.6 && best >= 0 && bd < 1.6 && Math.random() < clampD((impact - 20) / 20, 0, 1) * 0.25) detachWheel(c, best, impact);
    }
  }
  /* faíscas e pedaços */
  const wyHit = wy + (I ? I[1] : 0.5), vx0 = p.vx, vz0 = p.vz;
  if (kind !== 'land') spawnSparks(px, wyHit, pz, vx0, vz0, scrape ? 10 : Math.round(8 + sev * 30));
  if (!scrape && sev > 0.12 && Math.hypot(px - camera.position.x, pz - camera.position.z) < 80) {
    spawnDebris(px, wyHit, pz, vx0, vz0, Math.round(2 + sev * 8), 'plastic');
    if (sev > 0.3) spawnDebris(px, wyHit + 0.3, pz, vx0, vz0, Math.round(4 + sev * 14), 'glass');
    if (sev > 0.25) { spawnDebris(px, wyHit, pz, vx0, vz0, Math.round(1 + sev * 4), 'paint', paintHex(c, def)); }
  }
  if (c === player.car && sev > 0.35) toast(d.total > 0.7 ? 'Veículo muito danificado!' : 'Veículo danificado', 1300);
}

function paintHex(c, def) {                            // cor da pintura do carro (material marcado como pintura no modelo)
  const type = vehReady[c.modelId], u = c.mesh.userData; if (!type) return 0x777777;
  const i = type.man.materials.findIndex(m => m.paint); const mm = i >= 0 && u.hiList && u.hiList[0] && u.hiList[0].material[i];
  return mm && mm.color ? mm.color.getHex() : 0x777777;
}
/* carro removido/trocado: devolve a memória da malha deformada */
function disposeDeform(c) { if (c) clearPartVisuals(c); if (c && c.mesh && c.mesh.userData.def) { for (const d of c.mesh.userData.def.list) d.g.dispose(); c.mesh.userData.def = null; } const i = deformedCars.indexOf(c); if (i >= 0) deformedCars.splice(i, 1); }
function detachWheel(c, i, impact) {
  const p = c.physics, u = c.mesh.userData, w = p.wheels[i], d = vehDamage(c);
  w.lost = true; d.lost++; if (u.wheels[i]) u.wheels[i].pivot.visible = false;
  const q = CarPhysics.point(c, w), type = vehReady[c.modelId], set = (type && type.man.wheels[i]) ? type.man.wheels[i].set : 0;
  let mesh;
  if (type && type.geo['wheel' + set]) mesh = new THREE.Mesh(type.geo['wheel' + set], type.mats);
  else mesh = new THREE.Mesh(new THREE.CylinderGeometry(w.r, w.r, 0.25, 14).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x151515 }));
  const holder = new THREE.Group(); holder.add(mesh); holder.position.set(q.x, q.y, q.z); holder.rotation.y = c.h + (w.x < 0 ? 0 : Math.PI); scene.add(holder);
  const side = w.x > 0 ? 1 : -1;
  wheelDebris.push({ g: holder, spinMesh: mesh, x: q.x, y: q.y, z: q.z, vx: p.vx * 0.8 + Math.cos(c.h) * side * R2(2, 6), vy: R2(3, 7), vz: p.vz * 0.8 - Math.sin(c.h) * side * R2(2, 6), r: w.r, ang: 0, life: 30 });
  while (wheelDebris.length > 8) { const o = wheelDebris.shift(); scene.remove(o.g); }
  if (c === player.car) { toast('A RODA SOLTOU!', 1800); shake = Math.max(shake, 1); }
  p.impact = 0;
}

/* Marcas de pneu em lote, amostradas no mesmo piso usado pela suspensão. */
const skidTracks = new WeakMap();
const skidClock = { value: 0 };
let skidBatch;
function makeSkidBatch() {
  const capacity = 1400;
  const position = new Float32Array(capacity * 12), data = new Float32Array(capacity * 8);
  const uv = new Float32Array(capacity * 8), indices = new Uint16Array(capacity * 6);
  for (let i = 0; i < capacity; i++) {
    const j = i * 4;
    uv.set([0, 0, 1, 0, 0, 1, 1, 1], i * 8);
    indices.set([j, j + 2, j + 1, j + 1, j + 2, j + 3], i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('skidData', new THREE.BufferAttribute(data, 2).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);
  const material = new THREE.MeshBasicMaterial({
    color: 0x171515, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.skidClock = skidClock;
    shader.vertexShader = 'attribute vec2 skidData; varying vec3 vSkid;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvSkid = vec3(skidData, uv.x);');
    shader.fragmentShader = 'uniform float skidClock; varying vec3 vSkid;\n' + shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\nfloat edge = min(vSkid.z, 1.0 - vSkid.z);\ndiffuseColor.a *= vSkid.y * smoothstep(0.01, 0.21, edge) * (1.0 - smoothstep(26.0, 44.0, skidClock - vSkid.x));');
  };
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { capacity, head: 0, count: 0, geo, position, data, lastMark: 0, mesh };
}
function laySkidMark(a, x, z, width, strength) {
  const dx = x - a.x, dz = z - a.z, distance = Math.hypot(dx, dz);
  const nx = dz / distance * width, nz = -dx / distance * width;
  const batch = skidBatch || (skidBatch = makeSkidBatch());
  const at = batch.head;
  const points = [[a.x + nx, a.z + nz], [a.x - nx, a.z - nz], [x + nx, z + nz], [x - nx, z - nz]];
  for (const [index, [px, pz]] of points.entries()) {
    batch.position.set([px, carGroundHeight(px, pz) + .023, pz], at * 12 + index * 3);
    batch.data.set([skidClock.value, strength], at * 8 + index * 2);
  }
  batch.head = (at + 1) % batch.capacity;
  batch.count = Math.min(batch.capacity, batch.count + 1);
  batch.geo.setDrawRange(0, batch.count * 6);
  batch.geo.attributes.position.needsUpdate = batch.geo.attributes.skidData.needsUpdate = true;
  batch.lastMark = skidClock.value;
  batch.mesh.visible = true;
}

/* Puffs com lobos iluminados na textura e volume aparente pela sobreposição em 3D. */
const activeVehicleSmoke = [], freeVehicleSmoke = [];
let vehicleSmokeTexture;
function makeVehicleSmokeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  for (const [x, y, radius] of [[47, 50, 29], [33, 48, 25], [61, 53, 24], [42, 32, 22], [57, 33, 21], [46, 64, 22], [29, 57, 16], [64, 41, 17]]) {
    const gradient = ctx.createRadialGradient(x - 4, y - 8, 2, x, y, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,.42)');
    gradient.addColorStop(.42, 'rgba(222,226,229,.26)');
    gradient.addColorStop(.78, 'rgba(178,183,187,.08)');
    gradient.addColorStop(1, 'rgba(169,175,179,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  return new THREE.CanvasTexture(canvas);
}
function emitVehicleSmoke(x, y, z, color, strength, vx, vy, vz, life, size, growth, dust = false) {
  if (activeVehicleSmoke.length >= (dust ? 64 : 96)) return;
  let puff = freeVehicleSmoke.pop();
  if (!puff) {
    const map = vehicleSmokeTexture || (vehicleSmokeTexture = makeVehicleSmokeTexture());
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false }));
    puff = { sprite };
    scene.add(sprite);
  }
  Object.assign(puff, { strength, vx, vy, vz, life, age: 0, size, growth, dust, twist: R2(-.45, .45) });
  puff.sprite.position.set(x, y, z);
  puff.sprite.scale.setScalar(size);
  puff.sprite.material.color.setHex(color);
  puff.sprite.material.opacity = strength * .15;
  puff.sprite.material.rotation = R2(-Math.PI, Math.PI);
  puff.sprite.visible = true;
  activeVehicleSmoke.push(puff);
}
function updateVehicleSmoke(dt, dryness) {
  for (let i = activeVehicleSmoke.length - 1; i >= 0; i--) {
    const puff = activeVehicleSmoke[i], sprite = puff.sprite;
    puff.age += dt;
    if (puff.age >= puff.life || (puff.dust && dryness === 0)) {
      sprite.visible = false;
      freeVehicleSmoke.push(puff);
      activeVehicleSmoke[i] = activeVehicleSmoke[activeVehicleSmoke.length - 1];
      activeVehicleSmoke.pop();
      continue;
    }
    const t = puff.age / puff.life;
    sprite.position.x += puff.vx * dt; sprite.position.y += puff.vy * dt; sprite.position.z += puff.vz * dt;
    puff.vx *= Math.exp(-dt * .65); puff.vz *= Math.exp(-dt * .65);
    sprite.scale.setScalar(puff.size + puff.growth * t);
    sprite.material.rotation += puff.twist * dt;
    sprite.material.opacity = puff.strength * Math.min(1, .15 + t * 7) * (1 - t) ** 1.35;
  }
}
const tireDustNext = new WeakMap();
function updateSkidEffects(dt, dryness) {
  skidClock.value += dt;
  if (skidBatch && skidClock.value - skidBatch.lastMark > 44) skidBatch.mesh.visible = false;
  for (const c of cars) {
    const p = c.physics;
    if (!p || p.bike || c.sleep || Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 65) continue;
    const speed = Math.hypot(p.vx, p.vz);
    for (const w of p.wheels) {
      if (dryness > 0 && w.contact && !w.lost && w.g?.name === 'terra' &&
          speed > 1.5 && skidClock.value >= (tireDustNext.get(w) || 0) &&
          typeof roadSurfaceAt === 'function' && roadSurfaceAt(w.mx, w.mz)?.tipo === 'terra') {
        const motion = Math.min(1, (speed - 1.5) / 12 + (w.skidEffect || 0) * .35);
        const amount = motion * dryness;
        tireDustNext.set(w, skidClock.value + .065 + .31 * (1 - amount) + R2(0, .06));
        emitVehicleSmoke(w.mx, w.g.height + .12, w.mz, 0xb49a77, .58 * amount,
          p.vx * .23 + R2(-.35, .35), R2(.24, .68), p.vz * .23 + R2(-.35, .35),
          R2(1.2, 2.1), R2(.33, .52), R2(1.15, 2.1), true);
      }
      let track = skidTracks.get(w);
      if (!w.contact || w.lost || !(w.skidEffect > .15)) {
        if (track) track.active = false;
        continue;
      }
      if (!track) { track = { active: false, smoke: 0 }; skidTracks.set(w, track); }
      const x = w.mx, z = w.mz, paved = w.g.name === 'asfalto';
      const fresh = track.active && skidClock.value - track.at < .14;
      const distance = fresh ? Math.hypot(x - track.x, z - track.z) : Infinity;
      if (paved && fresh && distance >= .16 && distance <= 4) {
        laySkidMark(track, x, z, Math.min(.22, w.r * .31), .32 + w.skidEffect * .47);
      }
      if (!fresh || distance >= .16) { track.x = x; track.z = z; }
      track.active = paved;
      track.at = skidClock.value;
      if (!paved || skidClock.value < track.smoke) continue;
      track.smoke = skidClock.value + .06 + (1 - w.skidEffect) * .16;
      emitVehicleSmoke(x, w.g.height + .17, z, 0xe2e6ec, .42 + w.skidEffect * .34,
        p.vx * .14 + R2(-.75, .75), R2(.32, .72), p.vz * .14 + R2(-.75, .75),
        R2(.9, 1.6), R2(.38, .62), R2(1.3, 2.3));
    }
  }
}

/* a cada quadro: rodas soltas, faíscas, destroços e fumaça */
function updateDamageEffects(dt) {
  const dryness = typeof climaMapa === 'undefined' ? 1 :
    climaMapa.intensidade > .025 ? 0 : Math.max(0, 1 - climaMapa.umidadeSolo / .48) ** 2;
  updateVehicleSmoke(dt, dryness);
  updateDestruction(dt);
  updateSkidEffects(dt, dryness);
  if (typeof terraTrilhas !== 'undefined') terraTrilhas.atualizar(cars, camera);   // marcas dos pneus na estrada de chão
  for (const c of cars) { if (c.dmgCd > 0) c.dmgCd -= dt; if (c.scrapeCd > 0) c.scrapeCd -= dt; }
  for (let i = deformedCars.length - 1; i >= 0; i--) if (!cars.includes(deformedCars[i])) deformedCars.splice(i, 1);
  for (let i = wheelDebris.length - 1; i >= 0; i--) {
    const o = wheelDebris[i]; o.life -= dt;
    o.vy -= 9.81 * dt; o.x += o.vx * dt; o.y += o.vy * dt; o.z += o.vz * dt;
    const gh = Hq(o.x, o.z) + o.r;
    if (o.y < gh) { o.y = gh; if (o.vy < 0) o.vy = -o.vy * 0.38; if (Math.abs(o.vy) < 0.8) o.vy = 0; const f = Math.exp(-dt * 0.55); o.vx *= f; o.vz *= f; }
    if (o.y <= gh + 0.01) { const sp = Math.hypot(o.vx, o.vz); o.ang += sp * dt / o.r; }
    o.g.position.set(o.x, o.y, o.z); o.spinMesh.rotation.x = o.ang;
    if (o.life <= 0 || o.y < -3) { scene.remove(o.g); wheelDebris.splice(i, 1); }
  }
  let anySpark = false;
  for (let i = 0; i < SPARK_N; i++) { if (sparkLife[i] <= 0) continue; anySpark = true; sparkLife[i] -= dt; const o = i * 3;
    sparkVel[o + 1] -= 9.81 * dt; sparkPos[o] += sparkVel[o] * dt; sparkPos[o + 1] += sparkVel[o + 1] * dt; sparkPos[o + 2] += sparkVel[o + 2] * dt;
    if (sparkLife[i] <= 0) sparkPos[o + 1] = -1000; }
  if (anySpark) sparkGeo.attributes.position.needsUpdate = true;
  for (let i = debris.length - 1; i >= 0; i--) {
    const o = debris[i], m = o.m; o.life -= dt;
    if (o.vy !== 0 || m.position.y > 0) { o.vy -= 9.81 * dt; m.position.x += o.vx * dt; m.position.y += o.vy * dt; m.position.z += o.vz * dt; m.rotation.x += o.wx * dt; m.rotation.z += o.wz * dt;
      const gh = (typeof carGroundHeight === 'function' ? carGroundHeight(m.position.x, m.position.z) : Hq(m.position.x, m.position.z)) + 0.01;
      if (m.position.y < gh) { m.position.y = gh; o.vy = Math.abs(o.vy) > 1.2 ? -o.vy * 0.3 : 0; o.vx *= 0.5; o.vz *= 0.5; o.wx *= 0.4; o.wz *= 0.4; if (o.vy === 0) { o.vx = o.vz = 0; m.rotation.x = 0; m.rotation.z = 0; } } }
    if (o.life <= 0) { scene.remove(m); if (o.own) m.material.dispose(); debris.splice(i, 1); }
  }
  for (const c of cars) {                              // fumaça saindo do capô quando a frente está muito destruída (só perto da câmera)
    const d = c.dmg; if (!d || d.front < 0.45 && d.total < 0.7) continue;
    d.smokeT -= dt; if (d.smokeT > 0) continue;
    if (Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 90) continue;
    d.smokeT = 0.12 + (1 - Math.max(d.front, d.total)) * 0.35;
    const fx = Math.sin(c.h), fz = Math.cos(c.h), len = c.len * 0.32, y = (c.physics ? c.physics.y - c.physics.cfg.cg : Hq(c.x, c.z)) + 1.1;
    emitVehicleSmoke(c.x + fx * len, y, c.z + fz * len, 0x555960, .82,
      R2(-.45, .45), R2(.9, 1.55), R2(-.45, .45), R2(1.8, 2.8), .78, R2(2.6, 3.5));
  }
}

/* ---------- dano salvo na carreira: níveis, rodas e a lista de batidas (repetidas na mesma ordem dão o mesmo amassado) ---------- */
const MAX_SAVED_HITS = 40;
const round3 = n => Math.round(n * 1000) / 1000;
function rememberHit(c, m) {
  const list = c.dmgHits || (c.dmgHits = []);
  list.push([...m.I, ...m.N, ...m.T, m.depth, m.R, m.vy, m.elong, m.up, m.seed].map(round3));
  if (list.length > MAX_SAVED_HITS) list.splice(list.reduce((min, h, i) => h[9] < list[min][9] ? i : min, 0), 1);   // sai a mais rasa
}
function captureVehicleDamage(c) {
  const d = c.dmg; if (!d) return null;
  const wheels = (c.mesh.userData.wheels || []).map(w => [w.pivot.visible ? 0 : 1, round3(w.camber || 0),
    w.home ? round3(w.pivot.position.x - w.home.x) : 0, w.home ? round3(w.pivot.position.z - w.home.z) : 0]);
  const zn = d.zn && { z: Object.fromEntries(Object.entries(d.zn.z).map(([k, v]) => [k, round3(v)])), eng: round3(d.zn.eng), boom: d.zn.exploded ? 1 : 0 };
  return { front: round3(d.front), rear: round3(d.rear), left: round3(d.left), right: round3(d.right), total: round3(d.total), wheels, hits: c.dmgHits || [], zn };
}
/* chamado depois de ensureCarPhysics; dados estranhos no save são ignorados */
function restoreVehicleDamage(c, s) {
  if (!s || typeof s !== 'object') return;
  const d = vehDamage(c), u = c.mesh.userData;
  for (const k of ['front', 'rear', 'left', 'right', 'total']) if (Number.isFinite(s[k])) d[k] = clampD(s[k], 0, 1);
  const hits = (Array.isArray(s.hits) ? s.hits : []).filter(h => Array.isArray(h) && h.length === 15 && h.every(n => Number.isFinite(n) && Math.abs(n) < 200) && h[10] > 0 && h[11] > 0 && h[12] > 0).slice(-MAX_SAVED_HITS);
  c.dmgHits = hits;
  if (s.zn && s.zn.z && typeof s.zn.z === 'object') {                                  // zonas, motor e carcaça (dado estranho é ignorado)
    const st = dmgState(c); for (const k of VehDamageModel.ZONES) if (Number.isFinite(s.zn.z[k])) st.z[k] = clampD(s.zn.z[k], 0, VehDamageModel.ZONE_MAX);
    if (Number.isFinite(s.zn.eng)) st.eng = clampD(s.zn.eng, 0, 1);
    if (s.zn.boom) { st.exploded = true; st.dead = true; st.eng = 0; st.tank = 0; st.burnt = 1; st.smolder = 0; st.burning = false; st.fire = 0; c.wreck = true; }
    else if (st.eng < VehDamageModel.ENGINE_DEAD) { st.dead = true; st.smoking = true; }
  }
  const zoned = d.zn && (d.zn.exploded || VehDamageModel.ZONES.some(k => d.zn.z[k] > 0.1));
  const def = hits.length || zoned ? ensureDeform(c) : null;
  if (def) for (const h of hits) { def.hits++; deformList(def, { I: h.slice(0, 3), N: h.slice(3, 6), T: h.slice(6, 9), depth: h[9], R: h[10], vy: h[11], elong: h[12], up: h[13], seed: h[14] }); }
  (u.wheels || []).forEach((w, i) => {
    const saved = Array.isArray(s.wheels) && s.wheels[i]; if (!Array.isArray(saved)) return;
    const [lost, camber, dx, dz] = saved.map(n => Number.isFinite(n) ? n : 0);
    if (camber) { w.camber = clampD(camber, -0.4, 0.4); w.pivot.rotation.z = w.camber; }
    if (dx || dz) { w.home = w.pivot.position.clone(); w.pivot.position.x += clampD(dx, -0.5, 0.5); w.pivot.position.z += clampD(dz, -0.5, 0.5); }
    if (lost && c.physics && c.physics.wheels[i]) { c.physics.wheels[i].lost = true; w.pivot.visible = false; d.lost++; }
  });
}

/* o conserto (reposicionar o carro) desamassa, devolve vidros, faróis e rodas e zera o dano */
function repairVehicle(c) {
  const u = c.mesh.userData; c.dmg = null; c.dmgHits = null; c.wreck = false; clearPartVisuals(c);
  if (u.def && u.def.burn) u.def.burn.value = 0;
  if (u.def) for (const d of u.def.list) { if (d.ownIdx) { d.g.index.array.set(d.orig.index.array); d.g.index.needsUpdate = true; } d.P.set(d.base); d.A.fill(0); d.g.attributes.position.needsUpdate = true; d.g.attributes.aDmg.needsUpdate = true; }
  if (u.wheels) u.wheels.forEach(w => { w.pivot.visible = true; w.camber = 0; w.pivot.rotation.z = 0; if (w.home) { w.pivot.position.x = w.home.x; w.pivot.position.z = w.home.z; } });
}

/* ======================================================================================================================
   DESTRUIÇÃO PROGRESSIVA: vidros e faróis por zona, peças (capô, porta-malas, para-choques, porta), motor, fogo e explosão.
   O que decide cada estágio está em damage-model.js (lógica pura, testada no Node); aqui ficam as malhas, as partículas e o mundo.
   ====================================================================================================================== */
const PART_ZONES = ['hood', 'trunk', 'bumperF', 'bumperR', 'door'];
const GLASS_CODE = { 1: 'glassF', 2: 'glassR', 3: 'glassS' }, LAMP_CODE = { 4: 'lampFL', 5: 'lampFR', 6: 'lampRL', 7: 'lampRR' };
const crackLevel = v => v < 0.1 ? 0 : clampD((v - 0.1) / 0.5, 0, 1) * 0.7;          // aDmg do vidro: trinca desde ~0.02, o vão abre acima de ~0.4
const lampLevel = v => v < 0.2 ? 0 : v < 0.35 ? 0.12 : 0.5;                          // 0.12 = fraco, 0.5 = apagado

/* vértices de vidro por região (frente/trás/lados) e de farol/lanterna por canto; uma vez por malha do carro */
function zoneMasks(d) {
  if (d.zi) return d;
  const n = d.n, P = d.base, G = d.glass, code = new Uint8Array(n);
  let zmin = 1e9, zmax = -1e9, xmax = 0.01;
  for (let i = 0; i < n; i++) if (G[i]) { const z = P[i * 3 + 2], ax = Math.abs(P[i * 3]); if (z < zmin) zmin = z; if (z > zmax) zmax = z; if (ax > xmax) xmax = ax; }
  const R = zmax - zmin;
  for (let i = 0; i < n; i++) if (G[i]) { const x = P[i * 3], z = P[i * 3 + 2]; code[i] = d.role === 'door' || R < 0.5 || Math.abs(x) > 0.82 * xmax ? 3 : z >= zmin + 0.72 * R ? 1 : z <= zmin + 0.2 * R ? 2 : 3; }
  const idx = d.src.index && d.src.index.array;
  if (idx && d.type && d.type.man) for (const g of d.src.groups) {
    const m = d.type.man.materials[g.materialIndex - d.off]; if (!m || !m.lamp) continue;
    for (let k = g.start; k < g.start + g.count; k++) { const i = idx[k]; if (G[i]) continue; code[i] = (P[i * 3 + 2] >= 0 ? 4 : 6) + (P[i * 3] >= 0 ? 0 : 1); }
  }
  let cnt = 0; for (let i = 0; i < n; i++) if (code[i]) cnt++;
  const zi = new Int32Array(cnt); cnt = 0; for (let i = 0; i < n; i++) if (code[i]) zi[cnt++] = i;
  d.zc = code; d.zi = zi; return d;
}
/* aplica o nível de vidro/farol de cada zona (só sobe) */
function applyZoneLevels(def, st) {
  const lvl = [0]; for (let k = 1; k <= 3; k++) lvl[k] = crackLevel(st.z[GLASS_CODE[k]]); for (let k = 4; k <= 7; k++) lvl[k] = lampLevel(st.z[LAMP_CODE[k]]);
  for (const d of def.list) {
    zoneMasks(d); const A = d.A, zi = d.zi, zc = d.zc; let ch = false;
    for (let k = 0; k < zi.length; k++) { const i = zi[k], v = lvl[zc[i]]; if (v > A[i]) { A[i] = v; ch = true; } }
    if (ch) d.g.attributes.aDmg.needsUpdate = true;
  }
}

/* ---------- peças: faixas de vértices -> malha própria (presa ao carro ou solta) ---------- */
function partRanges(c, zone) {
  const e = vehDmgParts[c.modelId] || vehDmgParts[c.assetId], hi = c.mesh.userData.def && c.mesh.userData.def.list[0], r = e && e[zone];
  return r && hi && e.verts === hi.n ? r : null;
}
function partMask(def, ranges) {
  const d = def.list[0], n = d.n, remap = new Int32Array(n).fill(-1), box = new THREE.Box3(), v = new THREE.Vector3(); let k = 0;
  for (const [s0, cnt] of ranges) for (let i = s0; i < s0 + cnt && i < n; i++) { remap[i] = k++; box.expandByPoint(v.set(d.base[i * 3], d.base[i * 3 + 1], d.base[i * 3 + 2])); }
  return k ? { remap, k, box, ranges } : null;
}
function ownIndex(d) { if (!d.ownIdx && d.orig.index) { d.g.setIndex(new THREE.BufferAttribute(d.orig.index.array.slice(), 1)); d.ownIdx = true; } return d.ownIdx; }
/* some com a peça da carroceria: triângulos 100% dentro da faixa (malha completa) ou dentro da caixa dela (malhas simplificadas) */
function hidePart(def, mask) {
  const bx = mask.box.clone().expandByScalar(0.03);
  for (const d of def.list) {
    if (d.role === 'door' || !ownIndex(d)) continue;
    const I = d.g.index.array, hi = d.role === 'hi', B = d.base, R = mask.remap; let ch = false;
    const inBox = i => B[i * 3] >= bx.min.x && B[i * 3] <= bx.max.x && B[i * 3 + 1] >= bx.min.y && B[i * 3 + 1] <= bx.max.y && B[i * 3 + 2] >= bx.min.z && B[i * 3 + 2] <= bx.max.z;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], e = I[t + 2]; if (a === b && b === e) continue;
      if (hi ? R[a] >= 0 && R[b] >= 0 && R[e] >= 0 : inBox(a) && inBox(b) && inBox(e)) { I[t] = I[t + 1] = I[t + 2] = 0; ch = true; }
    }
    if (ch) d.g.index.needsUpdate = true;
  }
}
/* geometria compacta só da peça, com os vértices JÁ amassados (cópia: batidas seguintes não deformam a peça solta) */
function panelGeometry(def, mask) {
  const d = def.list[0], src = d.orig, idx = src.index && src.index.array; if (!idx) return null;
  const g = new THREE.BufferGeometry(), k = mask.k;
  const copy = (name, arr, size, norm) => {
    const out = new arr.constructor(k * size); let o = 0;
    for (const [s0, cnt] of mask.ranges) { const c = Math.min(cnt, d.n - s0); out.set(arr.subarray(s0 * size, (s0 + c) * size), o * size); o += c; }
    g.setAttribute(name, new THREE.BufferAttribute(out, size, norm));
  };
  for (const name in src.attributes) { if (name === 'position') continue; const a = src.attributes[name]; copy(name, a.array, a.itemSize, a.normalized); }
  copy('position', d.P, 3, false); copy('aDmg', d.A, 1, false);
  const out = [], groups = [], R = mask.remap, gs = src.groups && src.groups.length ? src.groups : [{ start: 0, count: idx.length, materialIndex: 0 }];
  for (const gr of gs) {
    const s0 = out.length;
    for (let t = gr.start; t < gr.start + gr.count; t += 3) { const a = R[idx[t]], b = R[idx[t + 1]], e = R[idx[t + 2]]; if (a >= 0 && b >= 0 && e >= 0) out.push(a, b, e); }
    if (out.length > s0) groups.push({ start: s0, count: out.length - s0, materialIndex: gr.materialIndex });
  }
  if (!out.length) { g.dispose(); return null; }
  g.setIndex(new THREE.BufferAttribute(k > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1)); g.groups = groups; g.computeBoundingSphere();
  return g;
}
/* peça presa ao carro, articulada: capô/porta-malas abrem na dobradiça, para-choque pende por uma ponta */
function attachPanel(c, def, zone) {
  const ranges = partRanges(c, zone), mask = ranges && partMask(def, ranges); if (!mask) return null;
  const geo = panelGeometry(def, mask); if (!geo) return null;
  hidePart(def, mask);
  const u = c.mesh.userData, bb = mask.box, mesh = new THREE.Mesh(geo, def.pmats), pivot = new THREE.Group(), center = bb.getCenter(new THREE.Vector3());
  mesh.frustumCulled = false; mesh.castShadow = false;
  const bumper = zone === 'bumperF' || zone === 'bumperR', side = Math.random() < 0.5 ? 1 : -1;
  if (zone === 'hood') pivot.position.set(0, bb.max.y, bb.min.z); else if (zone === 'trunk') pivot.position.set(0, bb.max.y, bb.max.z);
  else pivot.position.set(side * bb.max.x * 0.9, center.y, center.z);
  mesh.position.copy(pivot.position).negate(); pivot.add(mesh); u.tilt.add(pivot);
  return { zone, mask, geo, mesh, pivot, center, box: bb, side, bumper, a: 0, av: 0, ph: Math.random() * 6.28,
    target: bumper ? R2(0.1, 0.34) : R2(0.4, 1.15), swing: R2(0.08, 0.3), mats: def.pmats };
}
function disposePanel(c, P) { if (!P) return; c.mesh.userData.tilt.remove(P.pivot); if (P.geo) P.geo.dispose(); P.geo = null; }
function clearPartVisuals(c) {
  const u = c && c.mesh && c.mesh.userData, pv = u && u.pv; if (!pv) return;
  for (const k in pv) if (pv[k].panel) disposePanel(c, pv[k].panel);
  u.pv = null;
  if (u.door && u.door.mesh) { u.door.mesh.scale.setScalar(1); u.door.gone = false; }
}

/* ---------- peças soltas: física simples (gravidade, quique, atrito), pool de malhas e limite de 24 ao mesmo tempo ---------- */
const partLimit = VehDamageModel.createPartLimit(VehDamageModel.MAX_FLYING_PARTS), flyingParts = partLimit.list, flyFree = [];
const genericPartGeo = new THREE.BoxGeometry(1, 1, 1);
function acquireFlyer() {
  const o = flyFree.pop() || (() => { const holder = new THREE.Group(), mesh = new THREE.Mesh(); holder.add(mesh); return { holder, mesh }; })();
  o.mesh.frustumCulled = false; o.mesh.scale.set(1, 1, 1); o.holder.scale.set(1, 1, 1); o.holder.rotation.set(0, 0, 0); o.geo = null; o.ownMat = null; return o;
}
function recycleFlyer(o) {
  scene.remove(o.holder); partLimit.remove(o);
  if (o.geo) { o.geo.dispose(); o.geo = null; }
  if (o.ownMat) { o.ownMat.dispose(); o.ownMat = null; }
  if (flyFree.length < 12) flyFree.push(o);
}
function launchFlyer(o, c, wx, wy, wz, ctx, r) {
  const p = c.physics, boom = ctx && ctx.boom, spd = boom ? R2(6, 15) : R2(2.2, 6.5), ang = Math.random() * 6.283;
  o.holder.position.set(wx, wy, wz); scene.add(o.holder);
  Object.assign(o, { vx: (p ? p.vx : 0) * 0.85 + (boom ? Math.cos(ang) * R2(3, 9) : R2(-2.5, 2.5)), vy: (p ? p.vy : 0) + spd, vz: (p ? p.vz : 0) * 0.85 + (boom ? Math.sin(ang) * R2(3, 9) : R2(-2.5, 2.5)),
    wx: R2(-9, 9), wy: R2(-6, 6), wz: R2(-9, 9), life: R2(28, 45), r: r || 0.12, rest: false });
  for (const e of partLimit.add(o)) recycleFlyer(e);                                  // acima do limite: a peça mais antiga some e o objeto volta ao pool
}
/* sai do carro com o capô/para-choque que já estava pendurado (ou recém-criado) */
function launchPanel(c, P, ctx) {
  const u = c.mesh.userData; c.mesh.updateMatrixWorld(true);
  const W = P.mesh.matrixWorld, wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3();
  const cw = P.center.clone().applyMatrix4(W); W.decompose(wp, wq, ws);
  const o = acquireFlyer(); o.mesh.geometry = P.geo; o.mesh.material = P.mats; o.geo = P.geo; P.geo = null;
  o.mesh.position.copy(P.center).negate(); o.holder.quaternion.copy(wq);
  u.tilt.remove(P.pivot); launchFlyer(o, c, cw.x, cw.y, cw.z, ctx, Math.max(0.05, Math.min(0.25, (P.box.max.y - P.box.min.y) / 2)));
}
function launchGeneric(c, def, zone, ctx) {                              // modelo sem faixas mapeadas: chapa genérica na cor da pintura
  const u = c.mesh.userData, b = def.box, hw = ((c.dims && c.dims.width) || 2) / 2, len = c.len || 4.4;
  const spec = { hood: [hw * 0.8, 0.06, len * 0.26, 0, b.max.y * 0.62, len * 0.24], trunk: [hw * 0.75, 0.06, len * 0.2, 0, b.max.y * 0.62, -len * 0.33],
    bumperF: [hw * 1.7, 0.2, 0.3, 0, b.min.y + 0.4, len * 0.5], bumperR: [hw * 1.7, 0.2, 0.3, 0, b.min.y + 0.4, -len * 0.5], door: [0.07, 0.7, 1.0, hw, b.min.y + 0.8, 0.1] }[zone];
  if (!spec) return;
  c.mesh.updateMatrixWorld(true);
  const o = acquireFlyer(), w = u.tilt.localToWorld(new THREE.Vector3(spec[3], spec[4], spec[5]));
  o.ownMat = new THREE.MeshStandardMaterial({ color: paintHex(c, def), roughness: 0.4, metalness: 0.5 });
  o.mesh.geometry = genericPartGeo; o.mesh.material = o.ownMat; o.mesh.scale.set(spec[0], spec[1], spec[2]); o.mesh.position.set(0, 0, 0);
  o.holder.quaternion.setFromEuler(new THREE.Euler(0, c.h, 0)); launchFlyer(o, c, w.x, w.y, w.z, ctx, Math.max(0.05, spec[1]));
}
function detachDoor(c, def, ctx, instant) {
  const u = c.mesh.userData, door = u.door; if (!door || !door.mesh || door.gone) return;
  door.gone = true;
  if (instant) { door.mesh.scale.setScalar(0.0001); return; }
  c.mesh.updateMatrixWorld(true);
  const geo = door.mesh.geometry.clone(); geo.computeBoundingBox(); const center = geo.boundingBox.getCenter(new THREE.Vector3());
  const W = door.mesh.matrixWorld, wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3(); W.decompose(wp, wq, ws);
  const cw = center.clone().applyMatrix4(W), o = acquireFlyer();
  o.mesh.geometry = geo; o.mesh.material = def.pmats; o.geo = geo; o.mesh.position.copy(center).negate(); o.holder.quaternion.copy(wq);
  door.mesh.scale.setScalar(0.0001);                                    // setVehLod religa 'visible' da malha da porta; a escala zerada a mantém fora
  launchFlyer(o, c, cw.x, cw.y, cw.z, ctx, 0.1);
}
function updateFlyingParts(dt) {
  for (let i = flyingParts.length - 1; i >= 0; i--) {
    const o = flyingParts[i], h = o.holder; o.life -= dt;
    if (o.life <= 0) { recycleFlyer(o); continue; }
    const pos = h.position;
    if (!o.rest) {
      o.vy -= 9.81 * dt; pos.x += o.vx * dt; pos.y += o.vy * dt; pos.z += o.vz * dt;
      h.rotation.x += o.wx * dt; h.rotation.y += o.wy * dt; h.rotation.z += o.wz * dt;
      const gh = (typeof carGroundHeight === 'function' ? carGroundHeight(pos.x, pos.z) : Hq(pos.x, pos.z)) + o.r;
      if (pos.y < gh) {
        pos.y = gh; if (o.vy < 0) o.vy = Math.abs(o.vy) > 1.6 ? -o.vy * 0.32 : 0;
        const f = Math.exp(-dt * 6); o.vx *= f; o.vz *= f; o.wx *= 0.55; o.wy *= 0.7; o.wz *= 0.55;
        if (o.vy === 0 && Math.hypot(o.vx, o.vz) < 0.4) o.rest = true;
      }
    }
    if (o.life < 3) h.scale.setScalar(Math.max(0.01, o.life / 3));      // some encolhendo
  }
}

/* ---------- estágios ---------- */
function loosePart(c, def, zone, cur) {
  if (zone !== 'door') cur.panel = cur.panel || attachPanel(c, def, zone);
}
function detachPart(c, def, zone, cur, instant, ctx) {
  if (zone === 'door') { detachDoor(c, def, ctx, instant); return; }
  let P = cur.panel; cur.panel = null;
  if (!P && partRanges(c, zone)) {
    if (instant) { const m = partMask(def, partRanges(c, zone)); if (m) hidePart(def, m); return; }
    P = attachPanel(c, def, zone);
  }
  if (P) { if (instant) disposePanel(c, P); else launchPanel(c, P, ctx); }
  else if (!instant) launchGeneric(c, def, zone, ctx);
}
/* leva o visual ao estado das zonas: vidros/faróis (só sobe) e peças (só avançam). res = resultado do último impacto (com efeitos) ou nada (só sincroniza) */
function syncDamageVisuals(c, def, res, ctx) {
  const st = c.dmg && c.dmg.zn; def = def || c.mesh.userData.def; if (!st || !def) return;
  const u = c.mesh.userData, pv = u.pv || (u.pv = {}), instant = !res;
  applyZoneLevels(def, st);
  for (const zone of PART_ZONES) {
    const to = VehDamageModel.stageOf(zone, st.z[zone]), cur = pv[zone] || (pv[zone] = { stage: 0, panel: null });
    if (to <= cur.stage) continue;
    if (to >= 3) { detachPart(c, def, zone, cur, instant, ctx); if (!instant) partBreakFx(c, zone); }
    else if (to === 2) { loosePart(c, def, zone, cur); if (!instant) partBreakFx(c, zone); }
    cur.stage = to;
  }
  if (def.burn) def.burn.value = Math.max(def.burn.value, st.exploded ? Math.max(0.85, st.burnt) : st.burnt * 0.6);
  if (res) for (const e of res.events) {
    if (e.zone.startsWith('glass') && e.to >= 1) partGlassFx(c, e.zone, e.to);
    else if (e.zone.startsWith('lamp') && e.to >= 2 && typeof sfxPartBreak === 'function') sfxPartBreak(c, 'lamp');
  }
}
function partBreakFx(c, zone) {
  if (typeof sfxPartBreak === 'function') sfxPartBreak(c, zone);
  if (Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 90) return;
  const f = c.physics ? c.physics : { vx: 0, vz: 0 }, front = zone === 'bumperF' || zone === 'hood', rear = zone === 'bumperR' || zone === 'trunk', k = front ? 1 : rear ? -1 : 0, len = (c.len || 4.4) * 0.45;
  const x = c.x + Math.sin(c.h) * len * k, z = c.z + Math.cos(c.h) * len * k, y = (c.physics ? c.physics.y - c.physics.cfg.cg : 0) + 0.7;
  spawnSparks(x, y, z, f.vx, f.vz, 14); spawnDebris(x, y, z, f.vx, f.vz, 4, 'plastic');
}
function partGlassFx(c, zone, stage) {
  if (typeof sfxPartBreak === 'function') sfxPartBreak(c, 'glass');
  if (stage < 2 || Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 80) return;
  const f = c.physics ? c.physics : { vx: 0, vz: 0 }, y = (c.physics ? c.physics.y - c.physics.cfg.cg : 0) + 1.2, k = zone === 'glassF' ? 0.2 : zone === 'glassR' ? -0.25 : 0, len = c.len || 4.4;
  spawnDebris(c.x + Math.sin(c.h) * len * k, y, c.z + Math.cos(c.h) * len * k, f.vx, f.vz, 8, 'glass');
}
/* capô/para-choque pendurados: balançam com a velocidade; em alta velocidade o vento arranca o que já está solto */
function animateParts(c, dt) {
  const u = c.mesh.userData, pv = u.pv; if (!pv) return;
  const spd = Math.abs(c.speed || 0), t = (c._dpT = (c._dpT || 0) + dt), st = c.dmg && c.dmg.zn;
  for (const zone in pv) {
    const P = pv[zone].panel; if (!P) continue;
    const vib = Math.min(1, spd / 20) * Math.sin(t * (P.bumper ? 23 : 17) + P.ph);
    let rip = false;
    if (P.bumper) {
      P.a += (1 - P.a) * Math.min(1, dt * 7);
      P.pivot.rotation.z = P.target * P.side * P.a + vib * 0.04; P.pivot.rotation.y = P.swing * (zone === 'bumperF' ? 1 : -1) * P.side * P.a + vib * 0.03;
      rip = spd > 24 && Math.random() < dt * 0.35;
    } else {
      const want = P.target * (spd > 16 ? 1.12 : 1);
      P.av += ((want - P.a) * 150 - P.av * 9) * dt; P.a += P.av * dt;                    // mola amortecida: abre com um tranco
      P.pivot.rotation.x = (zone === 'hood' ? -1 : 1) * (P.a + vib * 0.07);
      rip = spd > 26 && Math.random() < dt * 0.5;
    }
    if (rip && st) { st.z[zone] = Math.max(st.z[zone], VehDamageModel.STAGE_AT[zone][2] + 0.01); syncDamageVisuals(c, u.def, { events: [] }, { wind: true }); break; }
  }
}

/* ---------- fogo (sprites aditivos em pool) ---------- */
const FLAME_MAX = 72, flames = [], flamesFree = [];
function emitFlame(x, y, z, size, life, rise, vx, vz) {
  if (flames.length >= FLAME_MAX) return;
  let f = flamesFree.pop();
  if (!f) { f = { sprite: new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, color: 0xff9a30, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })) }; scene.add(f.sprite); }
  Object.assign(f, { age: 0, life, size, rise, vx: vx === undefined ? R2(-0.35, 0.35) : vx, vz: vz === undefined ? R2(-0.35, 0.35) : vz });
  f.sprite.position.set(x, y, z); f.sprite.scale.setScalar(size); f.sprite.material.rotation = R2(-3, 3); f.sprite.visible = true; flames.push(f);
}
function updateFlames(dt) {
  for (let i = flames.length - 1; i >= 0; i--) {
    const f = flames[i], s = f.sprite; f.age += dt;
    if (f.age >= f.life) { s.visible = false; flamesFree.push(f); flames[i] = flames[flames.length - 1]; flames.pop(); continue; }
    const t = f.age / f.life;
    s.position.x += f.vx * dt; s.position.y += f.rise * dt * (1 - t * 0.4); s.position.z += f.vz * dt;
    s.scale.setScalar(f.size * (0.7 + 0.7 * Math.sin(Math.min(1, t * 1.4) * 1.9)) * (1 - 0.35 * t));
    s.material.opacity = Math.pow(1 - t, 1.4) * 0.95; s.material.color.setHex(t < 0.35 ? 0xffc44a : t < 0.7 ? 0xff7a1c : 0xc2340c);
  }
}

/* ---------- motor: potência, fumaça, falha, fogo, explosão ---------- */
/* chamado por advanceCarPhysics antes do passo da física: motor ruim entrega menos aceleração; sem dano devolve a MESMA entrada */
function damageDriveInput(c, input) {
  const st = c.dmg && c.dmg.zn; if (!st) return input;
  const pw = VehDamageModel.enginePower(st); if (pw >= 1) return input;
  return { ...input, throttle: input.throttle * pw, brake: st.exploded ? Math.max(input.brake || 0, 0.6) : input.brake, handbrake: input.handbrake || st.exploded };
}
const engineActive = st => st.eng < 1 || st.burning || st.igniteIn >= 0 || st.exploded;
function engineFront(c) {
  const f = (c.len || 4.4) * 0.3, y = (c.physics ? c.physics.y - c.physics.cfg.cg : Hq(c.x, c.z)) + 0.95;
  return [c.x + Math.sin(c.h) * f, y, c.z + Math.cos(c.h) * f];
}
function stepCarEngine(c, st, dt) {
  const M = VehDamageModel, near = Math.hypot(c.x - camera.position.x, c.z - camera.position.z) < 130;
  st.wet = typeof carGroundHeight === 'function' && carGroundHeight(c.x, c.z) < (typeof waterLevelAt === 'function' ? waterLevelAt(c.x, c.z) : WL) - 0.15;           // dentro d'água o fogo apaga
  const evs = M.stepEngine(st, dt), mine = c === player.car;
  for (const e of evs) {
    if (e === 'stall') { if (typeof sfxPartBreak === 'function') sfxPartBreak(c, 'stall'); if (mine) toast('O motor está falhando!', 1400); }
    else if (e === 'dead') {
      if (typeof sfxPartBreak === 'function') sfxPartBreak(c, 'engine');
      if (mine) toast('MOTOR FUNDIDO!', 2200);
      else if (c.ai && !c.cop && !c.police && !c.ems && !c.chase && c.driver && !c.driverGone && typeof aiDriverExit === 'function') aiDriverExit(c, 'flee');   // o motorista larga o carro
    } else if (e === 'fire') {
      if (mine) toast('O CARRO PEGOU FOGO! SAIA!', 2600);
      if (typeof aiEvent === 'function') aiEvent('crash', c.x, c.z);
      if (typeof emsCall === 'function') emsCall(c.x, c.z, 22);                                       // SAMU e Bombeiros
    } else if (e === 'out' && mine) toast('O fogo apagou', 1600);
    else if (e === 'explode') blowUpVehicle(c);
  }
  if (st.dead) { if (c.cabin && c.cabin.engineOn !== false) c.cabin.engineOn = false; c.engineRunning = false; }
  const def = c.mesh.userData.def; if (def && def.burn) def.burn.value = Math.max(def.burn.value, st.exploded ? Math.max(0.85, st.burnt) : st.burnt * 0.6);
  if (mine && st.burning && !st.exploded && st.fire > 0.4 && !player.dead && typeof hurt === 'function') hurt(dt * (3 + 7 * st.fire), 'Queimado dentro do carro');
  if (!near) return;
  const [ex, ey, ez] = engineFront(c), smoke = M.smokeLevel(st), hw = (c.dims ? c.dims.width / 2 : 1);
  st.fxT = (st.fxT || 0) - dt;
  if (smoke > 0 && st.fxT <= 0) {                                                                    // fumaça: branca (vapor) -> escura (óleo/fogo)
    st.fxT = 0.2 - 0.14 * smoke;
    emitVehicleSmoke(ex + R2(-0.3, 0.3), ey, ez + R2(-0.3, 0.3), st.burning || st.exploded ? 0x141414 : smoke > 0.55 ? 0x3a3b3d : 0xcfd2d4, 0.5 + 0.4 * smoke, R2(-0.3, 0.3), R2(1.2, 2.2) * (0.7 + smoke * 0.6), R2(-0.3, 0.3), R2(1.8, 3), 0.7 + 0.4 * smoke, R2(2.4, 4.2));
  }
  if (st.fire > 0.02) {
    const n = Math.min(4, st.fire * 28 * dt + Math.random());                                         // chamas no cofre (e na cabine quando forte)
    for (let k = 0; k < Math.floor(n); k++) emitFlame(ex + R2(-0.55, 0.55) * hw, ey + R2(-0.15, 0.25), ez + R2(-0.4, 0.4), R2(0.8, 1.5) * (0.5 + st.fire), R2(0.35, 0.8), R2(1.4, 2.8));
    if (st.fire > 0.55 && Math.random() < dt * 14) emitFlame(c.x + R2(-0.4, 0.4), ey + 0.2, c.z + R2(-0.5, 0.5), R2(0.9, 1.5), R2(0.4, 0.8), R2(1.6, 3));
    if (Math.random() < dt * 9 * st.fire) spawnSparks(ex, ey, ez, 0, 0, 2);
    if (typeof sfxPartBreak === 'function' && Math.random() < dt * 3 * st.fire) sfxPartBreak(c, 'crackle');
  }
}
/* explosão: bola de fogo, peças voando, dano em área (gente, carros, jogador), carcaça queimada */
function blowUpVehicle(c) {
  const M = VehDamageModel, p = c.physics, x = c.x, z = c.z, y = (p ? p.y - p.cfg.cg : Hq(x, z)) + 0.9;
  const near = Math.hypot(x - camera.position.x, z - camera.position.z) < 200, st = dmgState(c);
  for (const k of ['bumperF', 'bumperR', 'hood', 'trunk', 'door']) st.z[k] = Math.max(st.z[k], 1.1);        // tudo que dá para soltar, solta
  for (const k of ['glassF', 'glassR', 'glassS', 'lampFL', 'lampFR', 'lampRL', 'lampRR']) st.z[k] = Math.max(st.z[k], 1);
  st.z.roof = Math.max(st.z.roof, 0.7); st.z.sideL = Math.max(st.z.sideL, 0.6); st.z.sideR = Math.max(st.z.sideR, 0.6);
  const def = near ? ensureDeform(c) : c.mesh.userData.def;
  if (def) syncDamageVisuals(c, def, { events: [] }, { boom: true });
  if (p) {
    p.vy += R2(4, 7); p.rollV = (p.rollV || 0) + R2(-1.4, 1.4); p.pitchV = (p.pitchV || 0) + R2(-0.7, 0.7);
    if (p.wheels) { let off = 0; p.wheels.forEach((w, i) => { if (!w.lost && off < 2 && Math.random() < 0.5 && c.mesh.userData.wheels[i]) { detachWheel(c, i, 30); off++; } }); }
  }
  c.wreck = true; c.ai = false; c.chase = false; c.parked = true; c.fleeT = 0; c.speed *= 0.4;
  if (c.driver && !c.driverGone) { c.driver.group.visible = false; c.driverGone = true; }
  if (near) {
    emitFlame(x, y + 0.6, z, 14, 0.2, 0, 0, 0);                                                         // clarão
    for (let k = 0; k < 14; k++) { const a = Math.random() * 6.283, v = R2(1, 6); emitFlame(x + Math.cos(a) * R2(0, 1.3), y + R2(0, 1.2), z + Math.sin(a) * R2(0, 1.3), R2(3.2, 6.5), R2(0.6, 1.3), R2(2, 6), Math.cos(a) * v, Math.sin(a) * v); }
    for (let k = 0; k < 16; k++) { const a = Math.random() * 6.283, v = R2(0.5, 3); emitVehicleSmoke(x + Math.cos(a) * 1.2, y + R2(0, 1.5), z + Math.sin(a) * 1.2, 0x121212, 0.9, Math.cos(a) * v, R2(2.2, 5), Math.sin(a) * v, R2(3.2, 5.5), R2(2, 3.2), R2(6, 9)); }
    spawnSparks(x, y, z, 0, 0, 60); spawnDebris(x, y, z, 0, 0, 14, 'paint', paintHex(c, def)); spawnDebris(x, y, z, 0, 0, 10, 'plastic');
  }
  if (typeof sfxPartBreak === 'function') sfxPartBreak(c, 'explosion');
  shake = Math.max(shake, clampD(1.2 - Math.hypot(x - camera.position.x, z - camera.position.z) / 70, 0, 1.2));
  if (typeof aiEvent === 'function') aiEvent('explosion', x, z);
  if (typeof emsCall === 'function') emsCall(x, z, 30);
  const R = M.BLAST_RADIUS;
  if (typeof peds !== 'undefined' && typeof knock === 'function') for (const n of peds) {                // gente: arremessada, morre perto
    if (n.dead || n.ph === 'dead') continue;
    const dx = n.x - x, dz = n.z - z, dd = Math.hypot(dx, dz), f = M.blastFalloff(dd, R); if (f <= 0) continue;
    const sp = 5 + 12 * f, ux = dx / (dd || 1), uz = dz / (dd || 1);
    if (f < 0.22 && typeof Balance !== 'undefined' && Balance.npcBlast(n, x, z, f)) continue;        // borda do raio: impulso radial, ele tropeça (balance.js); o ragdoll fica para quem está perto
    knock(n, ux * sp, uz * sp, sp, null, 190 * f);
  }
  const pl = player.car || null, pdd = Math.hypot((pl ? pl.x : player.x) - x, (pl ? pl.z : player.z) - z);
  if (pl === c) { if (typeof hurt === 'function') hurt(250, 'O carro explodiu'); }
  else if (!player.dead && typeof hurt === 'function') { const f = M.blastFalloff(pdd, R); if (f > 0) hurt((pl ? 45 : 95) * f, 'Explosão de veículo'); if (!pl && !player.dead && f > 0 && typeof Balance !== 'undefined') Balance.playerBlast(x, z, f); }
  for (const o of cars) {                                                                              // outros carros: empurrados, amassados, podem pegar fogo
    if (o === c || !o.physics) continue;
    const dx = o.x - x, dz = o.z - z, dd = Math.hypot(dx, dz), f = M.blastFalloff(dd, R); if (f <= 0) continue;
    const ux = dx / (dd || 1), uz = dz / (dd || 1), po = o.physics;
    if (typeof CarPhysics !== 'undefined') CarPhysics.impulse(o, ux * po.cfg.mass * 6 * f, uz * po.cfg.mass * 6 * f, 0, 0);
    M.igniteFrom(dmgState(o), 0.55 * f);
    applyVehicleDamage(o, 6 + 16 * f, null, o.x - ux * (o.cr || 1), o.z - uz * (o.cr || 1), ux, uz, { kind: 'wall' });
  }
}

/* a cada quadro (chamado em updateDamageEffects): motor/fogo dos carros machucados, peças pendentes e soltas, chamas */
function updateDestruction(dt) {
  for (const c of cars) {
    const d = c.dmg, st = d && d.zn; if (!st || !engineActive(st)) continue;
    stepCarEngine(c, st, dt);
  }
  for (const c of deformedCars) if (c.mesh.userData.pv) animateParts(c, dt);
  updateFlyingParts(dt); updateFlames(dt);
}
