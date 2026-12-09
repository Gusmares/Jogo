/* NEON ENGINE — esculpir o terreno (pincéis: subir, descer, suavizar, nivelar, ruído).
   Mexe na grade de alturas do projeto (HG, terrain.js) e na malha ao vivo; guarda só a DIFERENÇA para o relevo original,
   que vai para maps/world.json -> terrain (uma linha base64 por faixa da grade que mudou) e é somada pelo jogo ao abrir.
   O mar continua no nível de sempre: baixar o chão abaixo dele cria água (lagos, baías, canais); subir cria terra nova. */
'use strict';
const TT = { pMat: 'terra', mKind: 'pico', mHeight: 80, mRough: 0.5, mSeed: 1, mAngle: 0, on: false, brush: 'raise', radius: 24, strength: 8, fino: 16, viasCusto: 0, delta: null, stroke: null, cursor: null, flatH: 0, ring: null, unit: 0.05 };
const TT_BRUSHES = { raise: 'Subir', lower: 'Descer', smooth: 'Suavizar', flatten: 'Nivelar', noise: 'Irregular', mountain: 'Montanha', paint: 'Pintar material' };
const TT_PAINT_MATS = { terra: 'Terra', rocha: 'Rocha', grama: 'Grama', semCapim: 'Tirar capim', limpar: 'Apagar pintura' }, TT_PAINT_CH = { terra: 0, rocha: 1, grama: 2 };
/* pincel pequeno (até TT.fino m): trabalha na camada fina (~0,5 m, terreno-detalhe.js); maior: na grade grossa, que é a que as vias seguem */
const ttFino = () => TT.brush !== 'mountain' && TT.radius <= TT.fino;
function ttInit() {
  TT.delta = typeof TERRAIN_DELTA !== 'undefined' && TERRAIN_DELTA ? Float32Array.from(TERRAIN_DELTA) : new Float32Array(HG.length);
  TT.p32 = typeof TERRAIN_PAINT !== 'undefined' ? new Uint32Array(TERRAIN_PAINT.buffer) : null;   // 4 canais (terra, rocha, grama, sem capim) de um vértice = 1 palavra: desfazer barato
  TT.l32 = new Uint32Array(TERRAIN_LIB.buffer);                    // 8 vagas da biblioteca = 2 palavras por vértice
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
  for (let k = 0; k <= 96; k++) { const a = k / 96 * Math.PI * 2, x = c.x + Math.cos(a) * TT.radius, z = c.z + Math.sin(a) * TT.radius; P[k * 3] = x; P[k * 3 + 1] = Math.max(alturaTrianguloTerreno(x, z), WL) + Math.min(0.4, 0.04 + TT.radius * 0.015); P[k * 3 + 2] = z; }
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
function ttStrokeBegin(e) { ttMove(e); if (!TT.cursor) return; TT.stroke = { before: new Map(), invert: e.shiftKey, pbefore: new Map(), det: new Map(), caixa: null, capim: 0 }; TT.flatH = ttFino() ? alturaTrianguloTerreno(TT.cursor.x, TT.cursor.z) : ttViasReagem() ? ttNatQ(TT.cursor.x, TT.cursor.z) : Hq(TT.cursor.x, TT.cursor.z); if (TT.brush === 'mountain') ttStamp(); }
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
  const S = TT.stroke; TT.stroke = null;
  if (!S) return;
  if (S.before.size && typeof edTerrenoSujo === 'function') edTerrenoSujo(S.before.keys());
  ttVias();                                                       // fecha a pincelada com as vias exatas
  ttCapim(S, true);
  if (!S.before.size && !S.pbefore?.size && !S.det?.size) return;
  // desfazer exato: guarda a DIFERENÇA (TT.delta) antes/depois por vértice, não alturas absolutas (que deixavam relevo fantasma ao desfazer pinceladas sobrepostas)
  const idx = Int32Array.from(S.before.keys()), t = { idx, before: Float32Array.from(S.before.values()), after: Float32Array.from(idx, i => TT.delta[i]) };
  if (S.pbefore?.size) { const pidx = Int32Array.from(S.pbefore.keys()), antes = [...S.pbefore.values()]; t.paint = { idx: pidx, before: Uint32Array.from(antes.flat()), after: Uint32Array.from([...pidx].flatMap(ttPalavras)) }; }
  if (S.det?.size) t.det = [...S.det].map(([k, antes]) => [k, antes, TerrenoDetalhe.copiar(k)]);
  ED.undo.push({ terrain: t }); if (ED.undo.length > 300) ED.undo.shift(); ED.redo.length = 0; setDirty(true); edEmit('history');
}
/* refaz as vias sobre a região suja, medindo o custo (durante o arrasto só roda se for barato: sem travar o pincel) */
function ttVias(opt) {
  if (typeof roadsProcessarSujo !== 'function') return;
  const t0 = performance.now(), r = roadsProcessarSujo(opt), ms = performance.now() - t0;
  if (r || ms > 4) TT.viasCusto = ms;
}
/* o capim é refeito na região mexida: no máximo a cada 200 ms durante o arrasto e no fim da pincelada */
function ttCapim(S, fim) {
  if (!S.caixa || typeof capimRasteiro === 'undefined' || (!fim && performance.now() - S.capim < 200)) return;
  S.capim = performance.now(); capimRasteiro.invalidar(...S.caixa);
}
function ttCaixa(S, c, r) { const k = S.caixa; S.caixa = k ? [Math.min(k[0], c.x - r), Math.min(k[1], c.z - r), Math.max(k[2], c.x + r), Math.max(k[3], c.z + r)] : [c.x - r, c.z - r, c.x + r, c.z + r]; }
/* relevo na camada fina */
function ttApplyFino(dt, brush) {
  const c = TT.cursor, S = TT.stroke, r = TT.radius, T = TerrenoDetalhe, p = T.passo(), st = TT.strength * dt * Math.max(0.06, Math.min(1, r / 20)), k = TT.strength * dt, muda = [];
  T.percorrer(c.x, c.z, r, (i, j, x, z, d) => {
    const f = 0.5 + 0.5 * Math.cos(Math.PI * d / r); let dh = 0;
    if (brush === 'raise') dh = st * f; else if (brush === 'lower') dh = -st * f;
    else if (brush === 'flatten') dh = (TT.flatH - alturaTrianguloTerreno(x, z)) * Math.min(1, f * k * 0.35);
    else if (brush === 'smooth') dh = ((alturaTrianguloTerreno(x - p, z) + alturaTrianguloTerreno(x + p, z) + alturaTrianguloTerreno(x, z - p) + alturaTrianguloTerreno(x, z + p)) / 4 - alturaTrianguloTerreno(x, z)) * Math.min(1, f * k * 0.9);
    else if (brush === 'noise') dh = (vnoise(x * 1.1, z * 1.1) - 0.5) * 2 * st * f;
    if (dh) muda.push(i, j, dh);                                  // calcula tudo antes de aplicar (suavizar lê os vizinhos sem mudança)
  });
  for (let n = 0; n < muda.length; n += 3) T.somarAltura(muda[n], muda[n + 1], muda[n + 2], S.det);
  T.aplicar(); ttCaixa(S, c, r + 1); ttCapim(S); ttRing();
}
/* pintura de um vértice em 3 palavras: base (4 canais) + biblioteca (8 vagas) */
const ttPalavras = i => [TT.p32[i], TT.l32[i * 2], TT.l32[i * 2 + 1]];
/* a vaga tem tinta em algum lugar (grade ou camada fina)? */
function ttVagaEmUso(k) {
  if (TerrenoMateriais.pintadoNaGrade(k)) return true;
  return TerrenoDetalhe.chaves().some(c => { const p = TerrenoDetalhe.copiar(c); if (p && p.q) for (let i = k; i < p.q.length; i += 8) if (p.q[i] > 0) return true; return false; });
}
/* canal do material escolhido: 0-2 base, 4-11 biblioteca; null = nenhuma vaga livre */
function ttCanal() {
  if (!String(TT.pMat).startsWith('lib_')) return TT_PAINT_CH[TT.pMat] ?? 0;
  const vaga = TerrenoMateriais.vagaPara(TT.pMat, ttVagaEmUso);
  return vaga < 0 ? null : 4 + vaga;
}
/* pintura de material: soma peso do material escolhido e tira dos outros; 'Apagar' devolve ao automático. Guarda o que havia antes, por vértice. */
function ttPaint(dt) {
  const c = TT.cursor, S = TT.stroke, r = TT.radius, erase = TT.pMat === 'limpar' || S.invert, semCapim = TT.pMat === 'semCapim', ch = erase || semCapim ? 0 : ttCanal(), N = TerrenoDetalhe.CANAIS;
  if (ch === null) { if (!S.avisou) edToast('O chão aceita no máximo 8 texturas da biblioteca por mapa. Apague uma delas para liberar a vaga.', 6000); S.avisou = true; return; }
  // mistura num ponto (12 canais: terra, rocha, grama, sem capim, 8 vagas)
  const mistura = (v, inc) => {
    if (erase) { for (let k = 0; k < N; k++) v[k] = Math.max(0, v[k] - inc); }
    else if (semCapim) v[3] = Math.min(255, v[3] + inc);
    else { v[ch] = Math.min(255, v[ch] + inc); for (let k = 0; k < N; k++) if (k !== ch && k !== 3) v[k] = Math.max(0, v[k] - inc); if (ch === 2) v[3] = Math.max(0, v[3] - inc); }
  };
  const quanto = d => Math.max(1, Math.round((0.5 + 0.5 * Math.cos(Math.PI * d / r)) * TT.strength * dt * 0.3 * 255));
  ttCaixa(S, c, r + 1);
  if (ttFino()) {
    TerrenoDetalhe.percorrer(c.x, c.z, r, (i, j, x, z, d) => TerrenoDetalhe.pintar(i, j, v => mistura(v, quanto(d)), S.det));
    TerrenoDetalhe.aplicar(); ttCapim(S); return;
  }
  const ix0 = Math.max(0, Math.floor((c.x - r - X0) / CS)), ix1 = Math.min(NX, Math.ceil((c.x + r - X0) / CS)), iz0 = Math.max(0, Math.floor((c.z - r - Z0) / CS)), iz1 = Math.min(NZ, Math.ceil((c.z + r - Z0) / CS));
  const v = new Array(N);
  for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
    const x = X0 + ix * CS, z = Z0 + iz * CS, d = Math.hypot(x - c.x, z - c.z); if (d > r) continue;
    const i = iz * W1 + ix;
    if (!S.pbefore.has(i)) S.pbefore.set(i, ttPalavras(i));
    for (let k = 0; k < N; k++) v[k] = k < 4 ? TERRAIN_PAINT[i * 4 + k] : TERRAIN_LIB[i * 8 + k - 4];
    mistura(v, quanto(d));
    for (let k = 0; k < N; k++) if (k < 4) TERRAIN_PAINT[i * 4 + k] = v[k]; else TERRAIN_LIB[i * 8 + k - 4] = v[k];
  }
  terrenoPintarAtualizar(iz0, iz1);
  TerrenoDetalhe.sujarGrade(ix0, ix1, iz0, iz1); TerrenoDetalhe.aplicar(); ttCapim(S);
}
/* para salvar os materiais da biblioteca: quais ocupam as vagas e as linhas pintadas */
function ttLibEncode() {
  const rows = {};
  for (let iz = 0; iz <= NZ; iz++) {
    const a = TERRAIN_LIB.subarray(iz * W1 * 8, (iz + 1) * W1 * 8); if (!a.some(v => v)) continue;
    let s = ''; for (let k = 0; k < a.length; k += 4096) s += String.fromCharCode.apply(null, a.subarray(k, k + 4096)); rows[iz] = btoa(s);
  }
  const mats = TerrenoMateriais.mats.map((id, k) => id && ttVagaEmUso(k) ? id : null);
  return mats.some(Boolean) ? { mats, rows } : null;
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
  let brush = TT.brush; if (S.invert && brush === 'raise') brush = 'lower'; else if (S.invert && brush === 'lower') brush = 'raise';
  if (ttFino()) return ttApplyFino(dt, brush);
  const r = TT.radius, ix0 = Math.max(1, Math.floor((c.x - r - X0) / CS)), ix1 = Math.min(NX - 1, Math.ceil((c.x + r - X0) / CS)), iz0 = Math.max(1, Math.floor((c.z - r - Z0) / CS)), iz1 = Math.min(NZ - 1, Math.ceil((c.z + r - Z0) / CS));
  if (ix0 > ix1 || iz0 > iz1) return;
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
  // vias: marca a região; durante o arrasto só reconforma se isso for barato (senão uma vez, ao soltar o mouse)
  if (typeof roadsSujar === 'function') { roadsSujar(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1); if (TT.viasCusto < 60) ttVias({ minMs: 100 }); }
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
  if (t.det) { for (const [k, antes, depois] of t.det) TerrenoDetalhe.restaurar(k, back ? antes : depois); TerrenoDetalhe.aplicar(); if (typeof capimRasteiro !== 'undefined') capimRasteiro.invalidar(X0, Z0, X0 + NX * CS, Z0 + NZ * CS); }
  if (t.paint) { const P = t.paint, pv = back ? P.before : P.after; let r0 = 1e9, r1 = -1; for (let k = 0; k < P.idx.length; k++) { const i = P.idx[k]; TT.p32[i] = pv[k * 3]; TT.l32[i * 2] = pv[k * 3 + 1]; TT.l32[i * 2 + 1] = pv[k * 3 + 2]; const r = Math.floor(P.idx[k] / W1); if (r < r0) r0 = r; if (r > r1) r1 = r; } if (r1 >= 0) { terrenoPintarAtualizar(r0, r1); TerrenoDetalhe.sujarGrade(0, NX, r0, r1); TerrenoDetalhe.aplicar(); } }
  const v = back ? t.before : t.after; let a = 1e9, b = -1, c = 1e9, d = -1;
  if (typeof edTerrenoSujo === 'function') edTerrenoSujo(t.idx);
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
  const det = TerrenoDetalhe.chaves().map(k => [k, TerrenoDetalhe.copiar(k), null]);
  if (!idx.length && !det.length) return;
  const t = { idx: Int32Array.from(idx), before: Float32Array.from(before), after: Float32Array.from(after), det };
  ttUndoEntry(t, false); ED.undo.push({ terrain: t }); ED.redo.length = 0; setDirty(true); edEmit('history'); edToast('Relevo original restaurado');
}
