/* NEON ENGINE — esculpir o terreno (pincéis: subir, descer, suavizar, nivelar, ruído).
   Mexe na grade de alturas do projeto (HG, terrain.js) e na malha ao vivo; guarda só a DIFERENÇA para o relevo original,
   que vai para maps/world.json -> terrain (uma linha base64 por faixa da grade que mudou) e é somada pelo jogo ao abrir.
   O mar continua no nível de sempre: baixar o chão abaixo dele cria água (lagos, baías, canais); subir cria terra nova. */
'use strict';
const TT = { pMat: 'terra', mKind: 'pico', mHeight: 80, mRough: 0.5, mSeed: 1, mAngle: 0, on: false, brush: 'raise', radius: 24, strength: 8, delta: null, stroke: null, cursor: null, flatH: 0, ring: null, unit: 0.05 };
const TT_BRUSHES = { raise: 'Subir', lower: 'Descer', smooth: 'Suavizar', flatten: 'Nivelar', noise: 'Irregular', mountain: 'Montanha', paint: 'Pintar material' };
const TT_PAINT_MATS = { terra: 'Terra', rocha: 'Rocha', grama: 'Grama', limpar: 'Apagar pintura' }, TT_PAINT_CH = { terra: 0, rocha: 1, grama: 2 };
function ttInit() {
  TT.delta = typeof TERRAIN_DELTA !== 'undefined' && TERRAIN_DELTA ? Float32Array.from(TERRAIN_DELTA) : new Float32Array(HG.length);
  TT.p32 = typeof TERRAIN_PAINT !== 'undefined' ? new Uint32Array(TERRAIN_PAINT.buffer) : null;   // 4 canais (terra, rocha, grama, reserva) de um vértice = 1 palavra: desfazer barato
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(97 * 3), 3));
  TT.ring = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x40e0ff, depthTest: false, transparent: true, opacity: 0.95 })); TT.ring.renderOrder = 998; TT.ring.visible = false; TT.ring.frustumCulled = false; scene.add(TT.ring);
}
function ttSetOn(v) {
  if (v && typeof AE !== 'undefined' && AE.on && !aeSetOn(false)) return;           // editor de animação aberto: sai dele antes (pergunta se há alterações não salvas)
  TT.on = v; if (v) { edCancelPlacing(); edSelect(null); if (typeof VB !== 'undefined' && VB.on) vbSetOn(false); if (typeof SK !== 'undefined' && SK.on) skSetOn(false); } else { TT.stroke = null; }
  TT.ring.visible = v && !!TT.cursor; document.body.classList.toggle('ed-terrain', v);
  const b = document.getElementById('edTerrain'); if (b) b.classList.toggle('on', v);
  edAttach(); edEmit('terrain');
}
function ttRing() {
  const c = TT.cursor; if (!c) { TT.ring.visible = false; return; }
  const P = TT.ring.geometry.attributes.position.array;
  for (let k = 0; k <= 96; k++) { const a = k / 96 * Math.PI * 2, x = c.x + Math.cos(a) * TT.radius, z = c.z + Math.sin(a) * TT.radius; P[k * 3] = x; P[k * 3 + 1] = Math.max(Hq(x, z), WL) + 0.4; P[k * 3 + 2] = z; }
  TT.ring.geometry.attributes.position.needsUpdate = true; TT.ring.visible = TT.on;
}
function ttMove(e) { const t = edGroundT(edMouseRay(e)); TT.cursor = t === null ? null : edRay.ray.at(t, new THREE.Vector3()); ttRing(); if (TT.cursor) edEmit('cursor', TT.cursor); }
/* lote 3: com as vias reagindo ao terreno, suavizar/nivelar trabalham no relevo NATURAL (HG menos o corte/aterro das vias): a via é refeita a partir dele */
const ttViasReagem = () => typeof ROAD_REAGE_ON !== 'undefined' && ROAD_REAGE_ON && typeof ROAD_TERRAIN !== 'undefined' && ROAD_TERRAIN.size > 0;
const ttNat = i => HG[i] - (ROAD_TERRAIN.get(i) || 0);
function ttNatQ(x, z) {   // altura natural interpolada (mesma triangulação da malha não importa para o nível do nivelar)
  const fx = Math.max(0, Math.min(NX - 1e-6, (x - X0) / CS)), fz = Math.max(0, Math.min(NZ - 1e-6, (z - Z0) / CS)), ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * W1 + ix;
  return (ttNat(i) * (1 - tx) + ttNat(i + 1) * tx) * (1 - tz) + (ttNat(i + W1) * (1 - tx) + ttNat(i + W1 + 1) * tx) * tz;
}
function ttStrokeBegin(e) { ttMove(e); if (!TT.cursor) return; TT.stroke = { before: new Map(), invert: e.shiftKey, pbefore: new Map() }; TT.flatH = ttViasReagem() ? ttNatQ(TT.cursor.x, TT.cursor.z) : Hq(TT.cursor.x, TT.cursor.z); if (TT.brush === 'mountain') ttStamp(); }
/* World Builder: carimba UMA montanha procedural (WorldGen.mountain) no cursor; Shift cava (cratera/vale). Um clique = uma pincelada desfazível. */
function ttStamp() {
  const c = TT.cursor, S = TT.stroke, r = TT.radius, sg = S.invert ? -1 : 1, o = { height: TT.mHeight, rough: TT.mRough, seed: TT.mSeed, kind: TT.mKind, angle: TT.mAngle };
  const ix0 = Math.max(1, Math.floor((c.x - r - X0) / CS)), ix1 = Math.min(NX - 1, Math.ceil((c.x + r - X0) / CS)), iz0 = Math.max(1, Math.floor((c.z - r - Z0) / CS)), iz1 = Math.min(NZ - 1, Math.ceil((c.z + r - Z0) / CS));
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, dh = sg * WorldGen.mountain(x - c.x, z - c.z, r, o); if (!dh) continue;
    const i = iz * W1 + ix; if (!S.before.has(i)) S.before.set(i, TT.delta[i]); HG[i] += dh; TT.delta[i] += dh;
  }
  ttRefresh(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1); if (typeof roadsSujar === 'function') { roadsSujar(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1); roadsProcessarSujo({ minMs: 0 }); }
}
function ttStrokeEnd() {
  const S = TT.stroke; TT.stroke = null; if (typeof roadsProcessarSujo === 'function') roadsProcessarSujo();   // lote 3: fecha a pincelada com as vias exatas
  if (S && S.pbefore && S.pbefore.size && !S.before.size) {   // pincelada só de pintura de material
    const pidx = Int32Array.from(S.pbefore.keys()), pb = Uint32Array.from(S.pbefore.values()), pa = Uint32Array.from(pidx, i => TT.p32[i]);
    ED.undo.push({ terrain: { idx: new Int32Array(0), before: new Float32Array(0), after: new Float32Array(0), paint: { idx: pidx, before: pb, after: pa } } }); if (ED.undo.length > 300) ED.undo.shift(); ED.redo.length = 0; setDirty(true); edEmit('history'); return;
  }
  if (!S || !S.before.size) return;
  // desfazer exato: guarda a DIFERENÇA (TT.delta) antes/depois por vértice, não alturas absolutas (que deixavam relevo fantasma ao desfazer pinceladas sobrepostas)
  const idx = Int32Array.from(S.before.keys()), before = Float32Array.from(S.before.values()), after = Float32Array.from(idx, i => TT.delta[i]);
  ED.undo.push({ terrain: { idx, before, after } }); if (ED.undo.length > 300) ED.undo.shift(); ED.redo.length = 0; setDirty(true); edEmit('history');
}
/* pintura de material PBR: soma peso do material escolhido (terra/rocha/grama) e tira dos outros; 'Apagar' devolve ao automático. Guarda a palavra de 4 canais antes, por vértice. */
function ttPaint(dt) {
  const c = TT.cursor, S = TT.stroke, r = TT.radius, bytes = new Uint8Array(TERRAIN_PAINT.buffer), erase = TT.pMat === 'limpar' || S.invert, ch = TT_PAINT_CH[TT.pMat] ?? 0;
  const ix0 = Math.max(0, Math.floor((c.x - r - X0) / CS)), ix1 = Math.min(NX, Math.ceil((c.x + r - X0) / CS)), iz0 = Math.max(0, Math.floor((c.z - r - Z0) / CS)), iz1 = Math.min(NZ, Math.ceil((c.z + r - Z0) / CS));
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, d = Math.hypot(x - c.x, z - c.z); if (d > r) continue;
    const f = 0.5 + 0.5 * Math.cos(Math.PI * d / r), inc = Math.max(1, Math.round(f * TT.strength * dt * 0.12 * 255)), i = iz * W1 + ix, o = i * 4;
    if (!S.pbefore.has(i)) S.pbefore.set(i, TT.p32[i]);
    if (erase) { for (let k = 0; k < 4; k++) bytes[o + k] = Math.max(0, bytes[o + k] - inc); }
    else { bytes[o + ch] = Math.min(255, bytes[o + ch] + inc); for (let k = 0; k < 3; k++) if (k !== ch) bytes[o + k] = Math.max(0, bytes[o + k] - inc); }
  }
  terrenoPintarAtualizar(iz0, iz1);
}
/* para salvar: só as linhas com pintura (uma linha base64 por faixa) */
function ttPaintEncode() {
  if (typeof TERRAIN_PAINT === 'undefined') return null; const rows = {};
  for (let iz = 0; iz <= NZ; iz++) {
    const a = TERRAIN_PAINT.subarray(iz * W1 * 4, (iz + 1) * W1 * 4); let any = false; for (let j = 0; j < a.length; j++) if (a[j]) { any = true; break; } if (!any) continue;
    let s = ''; for (let k = 0; k < a.length; k += 4096) s += String.fromCharCode.apply(null, a.subarray(k, k + 4096)); rows[iz] = btoa(s);
  }
  return Object.keys(rows).length ? { rows } : null;
}
/* aplica o pincel em volta do cursor (chamado a cada quadro enquanto o botão está apertado) */
function ttApply(dt) {
  const c = TT.cursor, S = TT.stroke; if (!c || !S || TT.brush === 'mountain') return;
  if (TT.brush === 'paint') return ttPaint(dt);
  const r = TT.radius, ix0 = Math.max(1, Math.floor((c.x - r - X0) / CS)), ix1 = Math.min(NX - 1, Math.ceil((c.x + r - X0) / CS)), iz0 = Math.max(1, Math.floor((c.z - r - Z0) / CS)), iz1 = Math.min(NZ - 1, Math.ceil((c.z + r - Z0) / CS));
  if (ix0 > ix1 || iz0 > iz1) return;
  let brush = TT.brush; if (S.invert && brush === 'raise') brush = 'lower'; else if (S.invert && brush === 'lower') brush = 'raise';
  const nat = ttViasReagem(), st = TT.strength * dt, so = (iz0 - 1) * W1;
  let src = brush === 'smooth' ? HG.slice((iz0 - 1) * W1, (iz1 + 2) * W1) : null;
  if (src && nat) for (let k = 0; k < src.length; k++) src[k] -= ROAD_TERRAIN.get(k + so) || 0;
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, d = Math.hypot(x - c.x, z - c.z); if (d > r) continue;
    const f = 0.5 + 0.5 * Math.cos(Math.PI * d / r), i = iz * W1 + ix, h = nat ? ttNat(i) : HG[i]; let dh = 0;
    if (brush === 'raise') dh = st * f; else if (brush === 'lower') dh = -st * f;
    else if (brush === 'flatten') dh = (TT.flatH - h) * Math.min(1, f * st * 0.35);
    else if (brush === 'smooth') { const j = i - so, avg = (src[j - 1] + src[j + 1] + src[j - W1] + src[j + W1] + src[j - W1 - 1] + src[j - W1 + 1] + src[j + W1 - 1] + src[j + W1 + 1]) / 8; dh = (avg - h) * Math.min(1, f * st * 0.4); }
    else if (brush === 'noise') dh = (vnoise(x * 0.09, z * 0.09) - 0.5) * 2 * st * f;
    if (!dh) continue;
    if (!S.before.has(i)) S.before.set(i, TT.delta[i]);
    HG[i] += dh; TT.delta[i] += dh;
  }
  ttRefresh(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1);
  // vias: marca a região; durante o arrasto reconforma no máx. 10 Hz (só as vias tocadas), o resto no soltar do mouse
  if (typeof roadsSujar === 'function') { roadsSujar(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1); roadsProcessarSujo({ minMs: 100 }); }
}
/* atualiza malha (altura, normal, cor) e as esferas de recorte dos ladrilhos na região */
function ttRefresh(ix0, ix1, iz0, iz1) {
  if (typeof terrenoAtualizarRegiao === 'function') return terrenoAtualizarRegiao(ix0, ix1, iz0, iz1);   // lote 3: a atualização da malha mora em terrain.js (a mesma do jogo)
  ix0 = Math.max(0, ix0); iz0 = Math.max(0, iz0); ix1 = Math.min(NX, ix1); iz1 = Math.min(NZ, iz1);
  const g = TERRAIN.geo, P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, h = (ix, iz) => HG[Math.min(NZ, Math.max(0, iz)) * W1 + Math.min(NX, Math.max(0, ix))];
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const i = iz * W1 + ix; P.array[i * 3 + 1] = HG[i];
    const nx = -(h(ix + 1, iz) - h(ix - 1, iz)) / (2 * CS), nz = -(h(ix, iz + 1) - h(ix, iz - 1)) / (2 * CS), l = Math.hypot(nx, 1, nz);
    N.array[i * 3] = nx / l; N.array[i * 3 + 1] = 1 / l; N.array[i * 3 + 2] = nz / l;
    if (TERRAIN.color) TERRAIN.color(i, C.array);
  }
  const range = { offset: iz0 * W1 * 3, count: (iz1 - iz0 + 1) * W1 * 3 };
  if(typeof capimRasteiro!=='undefined')capimRasteiro.invalidar(X0+ix0*CS,Z0+iz0*CS,X0+ix1*CS,Z0+iz1*CS);
  if (typeof refreshWaterDepth === 'function') refreshWaterDepth(ix0, ix1, iz0, iz1);
  for (const a of [P, N, C]) { a.updateRange = Object.assign({}, range); a.needsUpdate = true; }
  for (const t of TERRAIN.tiles) {
    const tx0 = t.bx * TERRAIN.tw, tx1 = Math.min(NX, (t.bx + 1) * TERRAIN.tw), tz0 = t.bz * TERRAIN.th, tz1 = Math.min(NZ, (t.bz + 1) * TERRAIN.th);
    if (tx1 < ix0 || tx0 > ix1 || tz1 < iz0 || tz0 > iz1) continue;
    let lo = 1e9, hi = -1e9; for (let iz = tz0; iz <= tz1; iz += 2) for (let ix = tx0; ix <= tx1; ix += 2) { const v = HG[iz * W1 + ix]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const x0 = X0 + tx0 * CS, x1 = X0 + tx1 * CS, z0 = Z0 + tz0 * CS, z1 = Z0 + tz1 * CS, sp = t.mesh.geometry.boundingSphere;
    sp.center.set((x0 + x1) / 2, (lo + hi) / 2, (z0 + z1) / 2); sp.radius = Math.hypot((x1 - x0) / 2, (z1 - z0) / 2, (hi - lo) / 2) + 4;
  }
  if (TERRAIN.lodRefresh) TERRAIN.lodRefresh(ix0, ix1, iz0, iz1);   // LOD (G1B): recalcula o erro dos ladrilhos esculpidos
}
/* desfazer/refazer de uma pincelada */
function ttUndoEntry(t, back) {
  if (t.paint) { const P = t.paint, pv = back ? P.before : P.after; let r0 = 1e9, r1 = -1; for (let k = 0; k < P.idx.length; k++) { TT.p32[P.idx[k]] = pv[k]; const r = Math.floor(P.idx[k] / W1); if (r < r0) r0 = r; if (r > r1) r1 = r; } if (r1 >= 0) terrenoPintarAtualizar(r0, r1); }
  const v = back ? t.before : t.after; let a = 1e9, b = -1, c = 1e9, d = -1;
  // v = valor de TT.delta a restaurar (exato); a altura sai da diferença, então o relevo natural volta ao que era (e as vias refazem-se a partir dele)
  for (let k = 0; k < t.idx.length; k++) { const i = t.idx[k], dh = v[k] - TT.delta[i]; HG[i] += dh; TT.delta[i] = v[k]; const ix = i % W1, iz = (i - ix) / W1; a = Math.min(a, ix); b = Math.max(b, ix); c = Math.min(c, iz); d = Math.max(d, iz); }
  if (b >= 0) {
    ttRefresh(a - 1, b + 1, c - 1, d + 1);
    if (typeof roadsSujar === 'function') { roadsSujar(a - 1, b + 1, c - 1, d + 1); roadsProcessarSujo(); }
  }
}
/* para salvar: só as linhas da grade que mudaram */
function ttEncode() {
  if (!TT.delta) return null; const rows = {}, u = TT.unit;
  for (let iz = 0; iz <= NZ; iz++) {
    const a = new Int16Array(W1); let any = false;
    for (let ix = 0; ix < W1; ix++) { const q = Math.max(-32767, Math.min(32767, Math.round(TT.delta[iz * W1 + ix] / u))); a[ix] = q; if (q) any = true; }
    if (!any) continue;
    const by = new Uint8Array(a.buffer); let s = ''; for (let k = 0; k < by.length; k += 4096) s += String.fromCharCode.apply(null, by.subarray(k, k + 4096));
    rows[iz] = btoa(s);
  }
  return Object.keys(rows).length ? { unit: u, rows } : null;
}
function ttResetAll() {
  if (!confirm('Voltar todo o relevo para o original do jogo? (dá para desfazer só até salvar)')) return;
  const idx = [], before = [], after = [];
  for (let i = 0; i < HG.length; i++) if (TT.delta[i]) { idx.push(i); before.push(TT.delta[i]); after.push(0); }
  if (!idx.length) return;
  const t = { idx: Int32Array.from(idx), before: Float32Array.from(before), after: Float32Array.from(after) };
  ttUndoEntry(t, false); ED.undo.push({ terrain: t }); ED.redo.length = 0; setDirty(true); edEmit('history'); edToast('Relevo original restaurado');
}
