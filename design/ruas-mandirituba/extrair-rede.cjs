#!/usr/bin/env node
/* Mandirituba: vetoriza a malha viaria da captura do Google Maps (referencia-google-maps.png) em pixels.
   Etapa 1 do pipeline (a etapa 2 e gerar-ruas.cjs: escala/origem/rotacao -> ruas.json).
   Saida: rede-px.json = { w, h, br:[[x,y]...], nos:[{id,x,y,br?:s}], arestas:[{a,b,pts,larg,rural,len}] } em pixels da imagem.
   Uso: node extrair-rede.cjs [--escala 4.55] [--dang 70] [--max-vias 190] [--saida rede-px.json]
   (--escala so serve para converter os limites em metros em pixels; a escala final e aplicada em gerar-ruas.cjs) */
'use strict';
const fs = require('fs'), path = require('path');
const { PNG } = require(path.resolve(__dirname, '../../node_modules/pngjs'));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ESC = +arg('escala', 4.55);                 // m/px (so para limiares)
const DANG = +arg('dang', 90);                    // ramo pendente FINO menor que isso (m) e removido (grosso: 40%)
const MAXV = +arg('max-vias', 190);
const SAIDA = arg('saida', path.join(__dirname, 'rede-px.json'));
const PREV = arg('previa-extracao', '');
const M = m => m / ESC;                           // m -> px

/* ---------- 1. imagem e classificacao por cor ---------- */
const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, 'referencia-google-maps.png')));
const W = png.width, H = png.height, D = png.data;
const U = [244, 242, 242], G = [211, 247, 225];   // fundo urbano / verde
function dSeg(r, g, b) {                          // distancia ao segmento U-G no espaco RGB (descarta antialiasing urbano/verde)
  const d = [G[0] - U[0], G[1] - U[1], G[2] - U[2]], v = [r - U[0], g - U[1], b - U[2]];
  let t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); t = Math.max(0, Math.min(1, t));
  return Math.hypot(v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]);
}
const cls = new Uint8Array(W * H);                // 0 fundo, 1 rua, 2 rodovia, 3 texto/icone
const urbano = new Float32Array(W * H);           // 1 se o fundo local e a mancha urbana
for (let i = 0; i < W * H; i++) {
  const r = D[i * 4], g = D[i * 4 + 1], b = D[i * 4 + 2];
  let k = 0;
  if (Math.abs(r - 138) < 14 && Math.abs(g - 164) < 14 && Math.abs(b - 190) < 14) k = 2;
  else if (r < 175) k = 3;
  else if (dSeg(r, g, b) > 4.5 && !(r >= 247 && g >= 247)) k = 1;
  cls[i] = k;
  urbano[i] = (Math.abs(r - U[0]) < 6 && Math.abs(g - U[1]) < 6 && Math.abs(b - U[2]) < 6) ? 1 : 0;
}
function dilate(src, rad) {                        // disco
  const out = new Uint8Array(W * H), r2 = rad * rad;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (src[y * W + x]) {
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      if (dx * dx + dy * dy > r2) continue; const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < W && Y < H) out[Y * W + X] = 1;
    }
  }
  return out;
}
function boxBlur(src, rad) {                       // media em janela quadrada (separavel)
  const t = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) { let s = 0; for (let x = -rad; x <= rad; x++) s += src[y * W + Math.max(0, Math.min(W - 1, x))];
    for (let x = 0; x < W; x++) { t[y * W + x] = s / (2 * rad + 1); s += src[y * W + Math.min(W - 1, x + rad + 1)] - src[y * W + Math.max(0, x - rad)]; } }
  for (let x = 0; x < W; x++) { let s = 0; for (let y = -rad; y <= rad; y++) s += t[Math.max(0, Math.min(H - 1, y)) * W + x];
    for (let y = 0; y < H; y++) { o[y * W + x] = s / (2 * rad + 1); s += t[Math.min(H - 1, y + rad + 1) * W + x] - t[Math.max(0, y - rad) * W + x]; } }
  return o;
}
const urb = boxBlur(urbano, 9);                    // fracao urbana na vizinhanca

/* ---------- 2. rodovia (BR-116): centro por linha, lacunas (rotulos) interpoladas ---------- */
const hwy = [];                                    // x(y)
{
  const rows = [];
  for (let y = 0; y < H; y++) {
    const segs = []; let x = 0;
    while (x < W) { if (cls[y * W + x] === 2) { const a = x; while (x < W && cls[y * W + x] === 2) x++; segs.push([a, x - 1]); } else x++; }
    const mg = []; for (const s of segs) { const l = mg[mg.length - 1]; if (l && s[0] - l[1] <= 8) l[1] = s[1]; else mg.push(s.slice()); }
    rows.push(mg.filter(s => s[1] - s[0] >= 3));
  }
  const TREVO0 = 296, TREVO1 = 372;                // forquilha do trevo: interpola o tronco
  let prev = null; const cx = new Array(H).fill(null);
  for (let y = 0; y < H; y++) {
    if (y === TREVO1 + 2) prev = null;
    let best = null;
    for (const s of rows[y]) { const w = s[1] - s[0] + 1, c = (s[0] + s[1]) / 2; if (w > 12) continue; if (prev !== null && Math.abs(c - prev) > 6) continue; if (best === null || Math.abs(c - (prev ?? c)) < Math.abs(best - (prev ?? best))) best = c; }
    cx[y] = best; if (best !== null) prev = best;
  }
  for (let y = TREVO0; y <= TREVO1; y++) cx[y] = null;
  const ys = []; cx.forEach((v, i) => { if (v !== null) ys.push(i); });
  const full = cx.map((v, i) => { if (v !== null) return v; let a = -1, b = -1; for (const j of ys) { if (j < i) a = j; else { b = j; break; } } if (a < 0) return cx[b]; if (b < 0) return cx[a]; return cx[a] + (cx[b] - cx[a]) * (i - a) / (b - a); });
  for (let i = 0; i < H; i++) { let s = 0, n = 0; for (let k = -6; k <= 6; k++) { const j = i + k; if (j >= 0 && j < H) { s += full[j]; n++; } } hwy.push(s / n); }
}
const hwyMask = dilate(cls.map(v => v === 2 ? 1 : 0), 4);   // rodovia + folga (some das ruas)

/* ---------- 3. mascara das ruas e afinamento (Zhang-Suen) ---------- */
const texto = dilate(cls.map(v => v === 3 ? 1 : 0), 3);
let rua = new Uint8Array(W * H);
for (let i = 0; i < W * H; i++) rua[i] = (cls[i] === 1 && !texto[i]) ? 1 : 0;
// fecha lacunas de 1 px e remove poeira (<25 px)
function rotular(m) { const lab = new Int32Array(W * H).fill(-1), areas = []; const st = []; let n = 0;
  for (let i = 0; i < W * H; i++) if (m[i] && lab[i] < 0) { let a = 0; st.length = 0; st.push(i); lab[i] = n;
    while (st.length) { const p = st.pop(); a++; const x = p % W, y = (p / W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const q = Y * W + X; if (m[q] && lab[q] < 0) { lab[q] = n; st.push(q); } } }
    areas.push(a); n++; }
  return { lab, areas }; }
// fecha o miolo claro das vias largas (fechamento r=2: dilata e erode) e remove poeira (<25 px)
{ const d2 = dilate(rua, 2); const inv = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) inv[i] = d2[i] ? 0 : 1;
  const er = dilate(inv, 2); for (let i = 0; i < W * H; i++) rua[i] = (!er[i] && !texto[i] && !hwyMask[i]) ? 1 : 0;
  const { lab, areas } = rotular(rua); for (let i = 0; i < W * H; i++) if (rua[i] && areas[lab[i]] < 25) rua[i] = 0; }
const rua0 = rua;
// dist. ao fundo (chanfro) para largura do tracado
function chanfro(m) { const d = new Float32Array(W * H); for (let i = 0; i < W * H; i++) d[i] = m[i] ? 1e4 : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (!d[i]) continue; let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + 1); if (y > 0) { v = Math.min(v, d[i - W] + 1); if (x > 0) v = Math.min(v, d[i - W - 1] + 1.414); if (x < W - 1) v = Math.min(v, d[i - W + 1] + 1.414); } d[i] = v; }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) { const i = y * W + x; if (!d[i]) continue; let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + 1); if (y < H - 1) { v = Math.min(v, d[i + W] + 1); if (x < W - 1) v = Math.min(v, d[i + W + 1] + 1.414); if (x > 0) v = Math.min(v, d[i + W - 1] + 1.414); } d[i] = v; }
  return d; }
const dist = chanfro(rua0);
function zhangSuen(src) {
  const s = Uint8Array.from(src); const rm = [];
  const nb = i => [s[i - W], s[i - W + 1], s[i + 1], s[i + W + 1], s[i + W], s[i + W - 1], s[i - 1], s[i - W - 1]];
  let ch = true;
  while (ch) { ch = false;
    for (let pass = 0; pass < 2; pass++) { rm.length = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!s[i]) continue;
        const p = nb(i), B = p[0] + p[1] + p[2] + p[3] + p[4] + p[5] + p[6] + p[7]; if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++; if (A !== 1) continue;
        if (pass === 0) { if (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) continue; } else { if (p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue; }
        rm.push(i); }
      if (rm.length) ch = true; for (const i of rm) s[i] = 0; } }
  return s;
}
for(let x=0;x<W;x++){rua[x]=0;rua[(H-1)*W+x]=0;}for(let y=0;y<H;y++){rua[y*W]=0;rua[y*W+W-1]=0;}
const sk = zhangSuen(rua);

/* ---------- 4. grafo do esqueleto ---------- */
const OFF = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
function cn(i) { const p = OFF.map(([dx, dy]) => sk[i + dy * W + dx]); let c = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) c++; let n = 0; for (const v of p) n += v; return { c, n }; }
const nodeAt = new Int32Array(W * H).fill(-1); const nodes = [];
{ const isN = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!sk[i]) continue; const { c, n } = cn(i); if (n === 1 || c >= 3 || (n >= 3 && c !== 2 && c !== 0 && false)) isN[i] = 1; if (n === 0) sk[i] = 0; }
  const st = [];
  for (let i = 0; i < W * H; i++) if (isN[i] && nodeAt[i] < 0) { const id = nodes.length; let sx = 0, sy = 0, n = 0; st.length = 0; st.push(i); nodeAt[i] = id;
    while (st.length) { const p = st.pop(); sx += p % W; sy += (p / W) | 0; n++; for (const [dx, dy] of OFF) { const q = p + dy * W + dx; if (isN[q] && nodeAt[q] < 0) { nodeAt[q] = id; st.push(q); } } }
    nodes.push({ id, x: sx / n + .5, y: sy / n + .5, n, edges: [] }); } }
const edges = []; const vis = new Uint8Array(W * H);
for (const nd of nodes) {
  // pixels do no
  const px = []; { const x0 = Math.floor(nd.x - 8), y0 = Math.floor(nd.y - 8); for (let y = Math.max(1, y0); y < Math.min(H - 1, y0 + 17); y++) for (let x = Math.max(1, x0); x < Math.min(W - 1, x0 + 17); x++) if (nodeAt[y * W + x] === nd.id) px.push(y * W + x); }
  for (const p0 of px) for (const [dx, dy] of OFF) {
    const q0 = p0 + dy * W + dx; if (!sk[q0] || nodeAt[q0] === nd.id || vis[q0]) continue;
    const pts = [[nd.x, nd.y]]; let prev = p0, cur = q0, end = -1, guard = 0;
    while (guard++ < 20000) {
      if (nodeAt[cur] >= 0 && nodeAt[cur] !== nd.id) { end = nodeAt[cur]; break; }
      if (nodeAt[cur] === nd.id) { if (pts.length > 4) { end = nd.id; } break; }
      vis[cur] = 1; pts.push([cur % W + .5, ((cur / W) | 0) + .5]);
      let nxt = -1, pref = -1;
      for (const [ex, ey] of OFF) { const q = cur + ey * W + ex; if (q === prev || !sk[q]) continue; if (nodeAt[q] >= 0) { if (nodeAt[q] === nd.id && pts.length < 8) continue; pref = q; break; } if (!vis[q] && nxt < 0) nxt = q; }
      const nn = pref >= 0 ? pref : nxt; if (nn < 0) break; prev = cur; cur = nn;
    }
    if (end < 0) continue;
    pts.push([nodes[end].x, nodes[end].y]);
    const e = { a: nd.id, b: end, pts }; edges.push(e);
  }
}
// duplicatas (mesmo par a-b com mesmos pixels sao evitadas por vis); remove arestas a==b curtas (rotatorias, ruido)
function plen(p) { let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; }

/* ---------- 5. grafo editavel ---------- */
const G2 = { nodes: new Map(), edges: new Map() }; let eid = 0;
for (const n of nodes) G2.nodes.set(n.id, { id: n.id, x: n.x, y: n.y, e: new Set() });
let nid = nodes.length;
function addEdge(a, b, pts) { const e = { id: eid++, a, b, pts, len: plen(pts) }; G2.edges.set(e.id, e); G2.nodes.get(a).e.add(e.id); G2.nodes.get(b).e.add(e.id); return e; }
function delEdge(e) { G2.edges.delete(e.id); G2.nodes.get(e.a)?.e.delete(e.id); G2.nodes.get(e.b)?.e.delete(e.id); }
function other(e, n) { return e.a === n ? e.b : e.a; }
for (const e of edges) addEdge(e.a, e.b, e.pts);

/* largura e ruralidade por aresta (antes de qualquer fusao) */
function stats(e) {
  const ws = [], us = []; for (let i = 1; i < e.pts.length - 1; i++) { const x = e.pts[i][0] | 0, y = e.pts[i][1] | 0, k = y * W + x; ws.push(dist[k] * 2 - 1); us.push(urb[k]); }
  if (!ws.length) return { larg: 1, urb: .5 };
  ws.sort((a, b) => a - b); const med = ws[ws.length >> 1];
  return { larg: med, urb: us.reduce((a, b) => a + b, 0) / us.length };
}
for (const e of G2.edges.values()) Object.assign(e, stats(e));

/* ---------- 5b. pontes sobre lacunas (rotulos/icones cortam as ruas) ---------- */
{
  const GAP = M(110);                                   // lacuna maxima (m)
  const tang = (n) => { const e = G2.edges.get([...n.e][0]); const pts = e.a === n.id ? e.pts : e.pts.slice().reverse(); const k = Math.min(pts.length - 1, 8); return Math.atan2(pts[0][1] - pts[k][1], pts[0][0] - pts[k][0]); };
  const pontas = [...G2.nodes.values()].filter(n => n.e.size === 1);
  const feitos = new Set();
  for (const n of pontas) {
    if (feitos.has(n.id) || n.e.size !== 1) continue;
    const t = tang(n); let best = null, bd = 1e9;
    for (const m of G2.nodes.values()) {
      if (m.id === n.id) continue; const dx = m.x - n.x, dy = m.y - n.y, d = Math.hypot(dx, dy); if (d > GAP || d < 1.5) continue;
      let da = Math.abs(Math.atan2(dy, dx) - t); da = Math.min(da, 2 * Math.PI - da); if (da > 0.5) continue;
      if (m.e.size === 1) { let db = Math.abs(tang(m) - Math.atan2(-dy, -dx)); db = Math.min(db, 2 * Math.PI - db); if (db > 0.6) continue; }
      // nao fecha laco com o proprio ramo
      const cost = d * (1 + da); if (cost < bd) { bd = cost; best = m; }
    }
    if (!best) continue;
    const e0 = G2.edges.get([...n.e][0]); const ne = addEdge(n.id, best.id, [[n.x, n.y], [best.x, best.y]]); ne.larg = e0.larg; ne.urb = e0.urb; ne.ponte = true; feitos.add(n.id); if (best.e.size <= 2) feitos.add(best.id);
  }
}
/* ---------- 6. conexao com a BR-116 ---------- */
const brPts = hwy.map((x, y) => [x + .5, y + .5]);
const HW_SNAP = M(45);                              // ate 45 m (~10 px) do eixo: ponta de rua encosta na BR
function nearBR(x, y) { let bd = 1e9, bi = 0; const y0 = Math.max(0, Math.floor(y - 25)), y1 = Math.min(H - 1, Math.ceil(y + 25)); for (let i = y0; i <= y1; i++) { const d = Math.hypot(brPts[i][0] - x, brPts[i][1] - y); if (d < bd) { bd = d; bi = i; } } return { d: bd, i: bi }; }
const brNode = new Map();                           // indice de linha da BR -> no
const brJuncoes = [];                               // {y, nodeId}
function brJunction(y) { // reaproveita juncao a menos de 5 px ao longo
  for (const j of brJuncoes) if (Math.abs(j.y - y) <= 6) return j; const n = { id: nid++, x: brPts[Math.round(y)][0], y: brPts[Math.round(y)][1], e: new Set(), br: true }; G2.nodes.set(n.id, n); const j = { y, nodeId: n.id }; brJuncoes.push(j); return j; }
for (const n of [...G2.nodes.values()]) {
  if (n.br) continue; const deg = n.e.size; if (deg !== 1) continue;
  const nb = nearBR(n.x, n.y); if (nb.d > HW_SNAP) continue;
  const j = brJunction(nb.i); const t = G2.nodes.get(j.nodeId);
  const e = G2.edges.get([...n.e][0]); if (!e) continue;
  addEdge(n.id, t.id, [[n.x, n.y], [t.x, t.y]]).conn = true;
  // pontos finais: aresta curta de ligacao herda largura/ruralidade da vizinha
  const last = [...G2.edges.values()].at(-1); last.larg = e.larg; last.urb = e.urb;
}
// nos de juncao (deg>=3) coladinhos na BR
for (const n of [...G2.nodes.values()]) { if (n.br || n.e.size < 3) continue; const nb = nearBR(n.x, n.y); if (nb.d > M(25)) continue;
  const j = brJunction(nb.i); const t = G2.nodes.get(j.nodeId); const e = addEdge(n.id, t.id, [[n.x, n.y], [t.x, t.y]]); e.larg = 3; e.urb = .8; e.conn = true; }

/* ---------- 6b. ligacoes manuais (trevo da BR-116 x BR-138 simplificado: o acesso cruza a rodovia em nivel) ---------- */
{
  const LIG = [ // waypoints em px; 'BR' = cruzamento com o eixo da rodovia na linha y indicada
    [[566.5, 350.5], [575, 340], [587, 328], [614, 324], 'BR326', [650, 323], [668, 316], [686, 298], [695, 270]]
  ];
  const nearNode = (x, y, r) => { let b = null, bd = r; for (const n of G2.nodes.values()) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; b = n; } } return b; };
  for (const L of LIG) {
    const pts = []; let prev = null;
    const flush = (nd) => { if (prev && pts.length) { const e = addEdge(prev.id, nd.id, [[prev.x, prev.y], ...pts, [nd.x, nd.y]]); e.larg = 3; e.urb = .9; e.manual = true; } pts.length = 0; prev = nd; };
    L.forEach((w, i) => {
      if (typeof w === 'string') { const y = +w.slice(2); const j = brJunction(y); flush(G2.nodes.get(j.nodeId)); return; }
      if (i === 0 || i === L.length - 1) { let nd = nearNode(w[0], w[1], 25); if (!nd) { nd = { id: nid++, x: w[0], y: w[1], e: new Set() }; G2.nodes.set(nd.id, nd); } if (i === 0) prev = nd; else flush(nd); return; }
      pts.push([w[0], w[1]]);
    });
  }
}
/* ---------- 7. limpeza ---------- */
function deg(n) { return G2.nodes.get(n).e.size; }
function contrair(e) {                              // funde os dois nos de uma aresta curta (juncao-juncao)
  const A = G2.nodes.get(e.a), B = G2.nodes.get(e.b); if (e.a === e.b) { delEdge(e); return; }
  const keep = A.br ? A : B.br ? B : A, drop = keep === A ? B : A;
  if (!keep.br) { keep.x = (A.x + B.x) / 2; keep.y = (A.y + B.y) / 2; }
  delEdge(e);
  for (const id of [...drop.e]) { const f = G2.edges.get(id); if (f.a === drop.id) f.a = keep.id; if (f.b === drop.id) f.b = keep.id; keep.e.add(id); }
  G2.nodes.delete(drop.id);
  for (const id of keep.e) { const f = G2.edges.get(id); if (f.a === keep.id) f.pts[0] = [keep.x, keep.y]; if (f.b === keep.id) f.pts[f.pts.length - 1] = [keep.x, keep.y]; if (f.a === f.b) delEdge(f); }
}
function limpar(dang, compMin) {
  let mudou = true, it = 0;
  while (mudou && it++ < 50) { mudou = false;
    for (const e of [...G2.edges.values()]) { if (!G2.edges.has(e.id)) continue;
      if (e.a === e.b && e.len * ESC < 160) { delEdge(e); mudou = true; continue; }
      const da = deg(e.a), db = deg(e.b), A = G2.nodes.get(e.a), B = G2.nodes.get(e.b);
      if (A.br && B.br && e.len * ESC < 160 && !e.manual) { delEdge(e); mudou = true; continue; }
      const pendente = (da === 1 && !A.br) || (db === 1 && !B.br);
      const lenM = e.len * ESC, grossa = e.larg >= 2.5;
      if (pendente && lenM < dang * (grossa ? .4 : 1)) { delEdge(e); mudou = true; continue; }
      if (da >= 3 && db >= 3 && lenM < 26 && !(A.br && B.br)) { contrair(e); mudou = true; continue; }
    }
    for (const n of [...G2.nodes.values()]) if (n.e.size === 0 && !n.br) G2.nodes.delete(n.id);
  }
  // componentes pequenos
  const seen = new Set(); const comp = [];
  for (const n of G2.nodes.values()) { if (seen.has(n.id)) continue; const st = [n.id], ids = []; seen.add(n.id); let L = 0, hasBR = false;
    while (st.length) { const c = st.pop(); ids.push(c); const N = G2.nodes.get(c); if (N.br) hasBR = true; for (const id of N.e) { const f = G2.edges.get(id); L += f.len * ESC / 2; const o = other(f, c); if (!seen.has(o)) { seen.add(o); st.push(o); } } }
    comp.push({ ids, L, hasBR }); }
  for (const c of comp) if (!c.hasBR && c.L < compMin) for (const id of c.ids) { const N = G2.nodes.get(id); for (const e of [...N.e]) delEdge(G2.edges.get(e)); G2.nodes.delete(id); }
}

/* ---------- 8. cadeias (vias) ---------- */
const clsEdge = e => (e.urb < .45 ? 'terra' : (e.larg >= 2.5 ? 'principal' : 'rua'));
function montarCadeias() {
  const ang = (n, e) => { const k = Math.min(e.pts.length - 1, Math.max(1, Math.round(M(25)))); const p = e.a === n ? e.pts[k] : e.pts[e.pts.length - 1 - k]; const N = G2.nodes.get(n); return Math.atan2(p[1] - N.y, p[0] - N.x); };
  const par = new Map();
  for (const n of G2.nodes.values()) { if (n.br) continue; const es = [...n.e].map(id => G2.edges.get(id)); if (es.length < 2) continue; const cand = [];
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) { const a = ang(n.id, es[i]), b = ang(n.id, es[j]); let d = Math.abs(a - b); d = Math.min(d, 2 * Math.PI - d); cand.push({ i, j, d, same: clsEdge(es[i]) === clsEdge(es[j]) }); }
    cand.sort((p, q) => q.d - p.d); const used = new Set();
    const so2 = es.length === 2;   // no de grau 2 (so um canto): a via continua, qualquer angulo/classe (evita pontas soltas lado a lado)
    for (const c of cand) { if (used.has(c.i) || used.has(c.j) || (!so2 && (c.d < 2.0 || !c.same))) continue; used.add(c.i); used.add(c.j); par.set(n.id + ':' + es[c.i].id, es[c.j]); par.set(n.id + ':' + es[c.j].id, es[c.i]); } }
  const usado = new Set(), out = [];
  // pontas: arestas cujo no extremo nao tem parceira
  const start = [];
  for (const e of G2.edges.values()) { for (const n of [e.a, e.b]) { if (!par.get(n + ':' + e.id)) start.push([e, n]); } }
  const trace = (e, n0) => { // percorre a partir do no n0 (extremidade) ao longo de e
    const ch = { edges: [], nos: [n0], pts: [] }; let cur = e, from = n0;
    while (cur && !usado.has(cur.id)) { usado.add(cur.id); const to = other(cur, from); const pts = cur.a === from ? cur.pts : cur.pts.slice().reverse();
      ch.edges.push(cur); ch.nos.push(to); for (let i = ch.pts.length ? 1 : 0; i < pts.length; i++) ch.pts.push(pts[i]); const nx = par.get(to + ':' + cur.id); from = to; cur = nx && !usado.has(nx.id) ? nx : null; }
    return ch; };
  for (const [e, n] of start) if (!usado.has(e.id)) out.push(trace(e, n));
  for (const e of G2.edges.values()) if (!usado.has(e.id)) out.push(trace(e, e.a));    // lacos
  return out;
}

/* ---------- 9. execucao ---------- */
let dang = DANG, compMin = 160, nCad = 0;
for (let tent = 0; tent < 12; tent++) {
  // refaz o grafo a cada tentativa
  limpar(dang, compMin);
  nCad = montarCadeias().length + 1;                  // +1: a BR
  if (nCad <= MAXV) break;
  dang += 20; compMin += 40;
}
const out = montarCadeias();
const rede = { w: W, h: H, escalaLimiares: ESC, dang, compMin, br: brPts.map(p => [+p[0].toFixed(2), +p[1].toFixed(2)]), nos: [], arestas: [] };
for (const n of G2.nodes.values()) rede.nos.push({ id: n.id, x: +n.x.toFixed(2), y: +n.y.toFixed(2), br: !!n.br, grau: n.e.size });
for (const e of G2.edges.values()) rede.arestas.push({ id: e.id, a: e.a, b: e.b, larg: +e.larg.toFixed(2), urb: +e.urb.toFixed(2), cls: clsEdge(e), len: +(e.len * ESC).toFixed(1), conn: !!e.conn, pts: e.pts.map(p => [+p[0].toFixed(2), +p[1].toFixed(2)]) });
rede.cadeias = out.map(c => ({ arestas: c.edges.map(e => e.id), nos: c.nos, cls: clsEdge(c.edges[0]) }));
fs.writeFileSync(SAIDA, JSON.stringify(rede));
const cc = {}; for (const e of rede.arestas) cc[e.cls] = (cc[e.cls] || 0) + e.len;
console.log(`nos ${rede.nos.length} arestas ${rede.arestas.length} cadeias ${out.length}(+BR) dang=${dang} compMin=${compMin} comprimento por classe (m):`, Object.fromEntries(Object.entries(cc).map(([k, v]) => [k, Math.round(v)])));
if (PREV) {
  const o = new PNG({ width: W, height: H }); png.data.copy(o.data);
  const px = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const i = (y * W + x) * 4; o.data[i] = c[0]; o.data[i + 1] = c[1]; o.data[i + 2] = c[2]; };
  const line = (a, b, c) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])) + 1; for (let i = 0; i <= n; i++) px(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, c); };
  const COL = { terra: [160, 90, 0], rua: [220, 0, 200], principal: [0, 120, 255] };
  for (const e of rede.arestas) for (let i = 1; i < e.pts.length; i++) line(e.pts[i - 1], e.pts[i], COL[e.cls]);
  for (let i = 1; i < brPts.length; i++) line(brPts[i - 1], brPts[i], [255, 0, 0]);
  for (const n of rede.nos) if (n.grau >= 3 || n.br) for (let d = -2; d <= 2; d++) { px(n.x + d, n.y, [0, 160, 0]); px(n.x, n.y + d, [0, 160, 0]); }
  fs.writeFileSync(PREV, PNG.sync.write(o));
}
if (arg('dump-sk', '')) { const o = new PNG({ width: W, height: H }); for (let i = 0; i < W * H; i++) { const v = sk[i] ? 0 : (rua[i] ? 160 : 255); o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = v; o.data[i * 4 + 3] = 255; } fs.writeFileSync(arg('dump-sk', ''), PNG.sync.write(o)); }
