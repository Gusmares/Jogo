#!/usr/bin/env node
/* Mandirituba: busca a melhor origem/rotacao da malha no mapa (so LEITURA de maps/vale-do-sul*.json).
   Uso: node posicionar.cjs [--escala 4.55] [--rot-passo 15] [--grade 150] [--mapa ../../projects/neon-coast/maps/vale-do-sul.json] [--top 8]
   Penaliza: agua, declividade, vias ja existentes no mapa, sobreposicao com zonas do dono (exceto as de Mandirituba). */
'use strict';
const fs = require('fs'), path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const ESC = +arg('escala', 4.55), RP = +arg('rot-passo', 15), GR = +arg('grade', 150), TOP = +arg('top', 8);
const MAPA = path.resolve(__dirname, arg('mapa', '../../projects/neon-coast/maps/vale-do-sul.json'));
const T = require('./terreno-mapa.cjs').carregar(MAPA);
const rede = JSON.parse(fs.readFileSync(path.join(__dirname, 'rede-px.json')));
const CX = rede.w / 2, CY = rede.h / 2;
// amostras da malha (px) a cada ~40 m, com peso (BR conta mais)
const amostras = [];
function amostrar(pts, peso, passoM) {
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]) * ESC, n = Math.max(1, Math.round(L / passoM));
    for (let k = 0; k < n; k++) amostras.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, peso]); }
}
amostrar(rede.br, 4, 40);
for (const e of rede.arestas) amostrar(e.pts, 1, 40);
const outras = (T.map.zones || []).filter(z => !/Mandirituba/.test(z.name));
const viasEx = []; for (const o of T.map.objects || []) if (o.ref === 'via-spline') viasEx.push(o.p.pontos);
function distVia(x, z) { let d = 1e9; for (const pts of viasEx) for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1; let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = Math.max(0, Math.min(1, t)); d = Math.min(d, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)); } return d; }
function avaliar(x0, z0, rotDeg) {
  const c = Math.cos(rotDeg * Math.PI / 180), s = Math.sin(rotDeg * Math.PI / 180);
  let agua = 0, fora = 0, ingreme = 0, decl = 0, zona = 0, via = 0, W = 0, n = 0;
  for (const a of amostras) {
    const X = (a[0] - CX) * ESC, Z = (a[1] - CY) * ESC, x = x0 + X * c - Z * s, z = z0 + X * s + Z * c, w = a[2];
    const h = T.altura(x, z); W += w; n++;
    if (!(h === h)) { fora += w; continue; }
    if (h < T.sea + 1.0) { agua += w; continue; }
    const g = T.declive(x, z); decl += g * w; if (g > .12) ingreme += w * Math.min(2, g / .12);
    for (const zn of outras) if (Math.abs(x - zn.x) < zn.width / 2 + 40 && Math.abs(z - zn.z) < zn.depth / 2 + 40) { zona += w; break; }
    if (distVia(x, z) < 45) via += w;
  }
  const [cx, cz] = [x0 + (455 - CX) * ESC * c - (890 - CY) * ESC * s, z0 + (455 - CX) * ESC * s + (890 - CY) * ESC * c]; // Centro (455,890 px)
  const dCentro = Math.hypot(cx - (-56), cz - 2072);
  const score = (agua + fora) * 30 + ingreme * 4 + decl / W * 60 + zona * 6 + via * 5 + dCentro / 1000 * (+arg('peso-centro', 3));
  return { dCentro: Math.round(dCentro), score: score / W, agua: agua / W, fora: fora / W, ingreme: ingreme / W, declMedia: decl / W, zona: zona / W, via: via / W };
}
if (arg('avaliar', '')) { const [x, z, r] = arg('avaliar', '').split(',').map(Number); console.log(JSON.stringify(avaliar(x, z, r))); process.exit(0); }
const res = [];
const [BX0, BX1, BZ0, BZ1] = arg('caixa', '-3400,1200,-1400,3900').split(',').map(Number);
for (let rot = +arg('rot-min', 0); rot < +arg('rot-max', 360); rot += RP)
  for (let x0 = BX0; x0 <= BX1; x0 += GR) for (let z0 = BZ0; z0 <= BZ1; z0 += GR) {
    // descarte rapido: centro precisa ser terra
    const hc = T.altura(x0, z0); if (!(hc === hc) || hc < T.sea + 1) continue;
    const r = avaliar(x0, z0, rot); res.push({ x0, z0, rot, ...r });
  }
res.sort((a, b) => a.score - b.score);
console.log('escala', ESC, 'avaliadas', res.length);
for (const r of res.slice(0, TOP)) console.log(JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]))));
fs.writeFileSync(path.join(__dirname, 'posicoes-candidatas.json'), JSON.stringify(res.slice(0, 40), null, 1));
