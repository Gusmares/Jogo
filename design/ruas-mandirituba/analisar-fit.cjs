#!/usr/bin/env node
/* Le o --json do test-roads-fit.js (rodado sobre a copia do mapa com as ruas) e lista os trechos mand-* que reprovaram, para por em posicao.json "excluir":
   - ponte por BAIXO/CIMA ou pilar fantasma (inclusive pontes de vias do dono sob as quais passa um trecho mand-*: exclui os trechos que passam a < 30 m do vao);
   - cruzamento com degrau remendo-via > 2 cm ou desnivel entre bracos > 2 cm (exclui o trecho medido);
   - (opcional, --com-asfalto) asfalto fora do greide (> 6 cm) em trechos que nao sao a BR; por padrao fica como aviso (e a lista "problemas conhecidos").
   Uso: node analisar-fit.cjs fit.json --mapa mapa-com-ruas.json [--com-asfalto]   (a BR nunca e excluida: vira "problema conhecido") */
'use strict';
const fs = require('fs');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const j = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))[0], r = j.real;
const mapa = JSON.parse(fs.readFileSync(arg('mapa'), 'utf8'));
const vias = new Map((mapa.objects || []).filter(o => o.ref === 'via-spline').map(o => [o.id, o.p.pontos]));
const ehMand = id => String(id).startsWith('mand-');
const ehBR = id => { const p = (mapa.objects.find(o => o.id === id) || {}).p; return p && p.tipo === 'br'; };
const ruim = {};
const add = (id, m) => { if (ehMand(id) && !ehBR(id)) (ruim[id] = ruim[id] || []).push(m); };
const pontoEm = (pts, s) => { let a = 0; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (a + d >= s) { const t = (s - a) / d; return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; } a += d; } return pts[pts.length - 1]; };
const dseg = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); };
const dPoli = (p, pts) => { let m = 1e9; for (let i = 1; i < pts.length; i++) m = Math.min(m, dseg(p, pts[i - 1], pts[i])); return m; };
for (const p of r.pontesPlano || []) {
  const falha = (p.porBaixo !== null && Math.abs(p.porBaixo) > 0.05) || (p.porCima !== null && Math.abs(p.porCima) > 0.07) || (p.pilares && p.pilarHitBaixo === false);
  if (!falha) continue;
  const motivo = 'ponte ' + p.via + '@' + Math.round(p.s0) + ' (baixo ' + p.porBaixo + ', cima ' + p.porCima + ', pilar ' + p.pilarHitBaixo + ')';
  if (ehMand(p.via)) { add(p.via, motivo); continue; }
  const pts = vias.get(p.via); if (!pts) continue;                                // via do dono: exclui quem passa perto do vao
  const amostras = []; for (let s = p.s0; s <= p.s0 + p.L; s += 10) amostras.push(pontoEm(pts, s));
  for (const [id, q] of vias) if (ehMand(id) && !ehBR(id) && amostras.some(a => dPoli(a, q) < 30)) add(id, 'passa sob/perto da ponte ' + motivo);
}
const comp = id => { const p = vias.get(id) || []; let L = 0; for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return L; };
for (const q of (r.juntas && r.juntas.piores) || []) {            // exclui o braco mand-* mais CURTO do cruzamento (nao a arteria longa)
  const ids = ((/J[|](.+)@/.exec(q.junta) || [])[1] || '').split('+').filter(id => ehMand(id) && !ehBR(id)).sort((a, b) => comp(a) - comp(b));
  if (ids.length) add(ids[0], 'degrau ' + q.passo + ' em ' + q.junta);
}
const jf = arg('juntas', '');   // lista de cruzamentos com desnivel entre bracos (script em-pagina; ver README) {lista:[{jid,d}]}
if (jf) for (const q of JSON.parse(fs.readFileSync(jf, 'utf8')).lista || []) {
  if (q.d <= 1.0) continue;
  const ids = ((/J[|](.+)@/.exec(q.jid) || [])[1] || '').split('+').filter(id => ehMand(id) && !ehBR(id)).sort((a, b) => comp(a) - comp(b));
  if (ids.length) add(ids[0], 'desnivel ' + q.d + ' entre bracos em ' + q.jid);
}
for (const q of r.exemplos || []) if (q.mag > 0.06 && process.argv.includes('--com-asfalto')) add(q.via, 'asfalto fora do greide ' + q.mag.toFixed(3) + ' @' + Math.round(q.s));
let b = 0, t = 0; for (const p of r.pontes || []) if (ehMand(p.via)) { if (p.kind === 'bridge') b += p.s1 - p.s0; else t += p.s1 - p.s0; }
console.log(JSON.stringify({ pontesMandM: Math.round(b), tuneisMandM: Math.round(t) }));
for (const [id, m] of Object.entries(ruim)) console.log(id, [...new Set(m)].join(' | '));
console.log('excluir:', Object.keys(ruim).join(','));
