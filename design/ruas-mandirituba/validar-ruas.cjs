#!/usr/bin/env node
/* Validacao no motor de vias (js/world/roads.js, em node puro como tools/test-roads.js) do mapa-copia com as ruas de Mandirituba.
   Uso: node validar-ruas.cjs [--mapa vale-do-sul.com-ruas.json] [--json saida.json]
   Mede: trechos/cruzamentos (por tipo), avisos/erros do motor (curva), A* pela BR-116 de ponta a ponta e entre bairros, tempo de build. Sai com 1 se algo critico falhar. */
'use strict';
const fs = require('fs'), path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const MAPA = path.resolve(__dirname, arg('mapa', 'vale-do-sul.com-ruas.json'));
const src = fs.readFileSync(path.join(__dirname, '../../projects/neon-coast/js/world/roads.js'), 'utf8');
const R = new Function(src + ';return Roads;')();
const T = require('./terreno-mapa.cjs').carregar(MAPA, path.resolve(__dirname, '../../projects/neon-coast/maps'));
const H = (x, z) => { const h = T.altura(x, z); return h === h ? h : 0; };
const PJ = require('./proxy-jogo.cjs').criar(T);   // greide do jogo (terrain.js roadGrade): o motor recebe a MESMA geometria do jogo (samples), nao os pontos crus
const todas = (T.map.objects || []).filter(o => o.ref === 'via-spline').map(o => { const p = Object.assign({ id: o.id }, o.p); const g = PJ.roadGrade(p, PJ.H); return g ? { id: o.id, tipo: g.tipo, largura: g.largura, calcada: g.calcada, fechada: g.fechada, samples: g.amostras.map(a => [a.x, a.y, a.z]) } : null; }).filter(Boolean);
const vias = todas.filter(v => String(v.id).startsWith('mand-')); const bruto = (T.map.objects || []).filter(o => o.ref === 'via-spline' && String(o.id).startsWith('mand-'));
const res = { vias: vias.length, outrasVias: todas.length - vias.length };
const tempos = []; let net = null;
for (let i = 0; i < 3; i++) { const t0 = performance.now(); net = R.build(todas, { terrainHeight: H, keepSamples: true, maxJunctionHeight: 1, bridges2: true }); tempos.push(performance.now() - t0); }
tempos.sort((a, b) => a - b); res.buildMs = { min: Math.round(tempos[0]), mediana: Math.round(tempos[1]), max: Math.round(tempos[2]) };
res.trechos = Object.keys(net.roads).length; res.faixas = Object.keys(net.lanes).length;
const pontes = { n: 0, comprimentoM: 0, porVia: {} }; for (const r of Object.values(net.roads)) { if (r.junctionId) continue; for (const q of r.structures || []) { if (q.kind !== 'bridge') continue; pontes.n++; pontes.comprimentoM += q.s1 - q.s0; const k = r.parent || r.id; pontes.porVia[k] = (pontes.porVia[k] || 0) + Math.round(q.s1 - q.s0); } } pontes.comprimentoM = Math.round(pontes.comprimentoM); res.pontes = pontes;
const kinds = {}; for (const j of net.junctions) kinds[j.kind] = (kinds[j.kind] || 0) + 1; res.cruzamentos = { total: net.junctions.length, porTipo: kinds, poligonoInvalido: net.junctions.filter(j => !j.polygonValid || !j.triangulationOk).length };
const rep = net.report || { errors: 0, warnings: 0, list: [] };
res.motor = { erros: rep.errors, avisos: rep.warnings };
const msgs = {}; for (const q of rep.list || []) { const k = q.severity + ': ' + String(q.msg).replace(/[0-9.,-]+/g, '#').slice(0, 80); msgs[k] = (msgs[k] || 0) + 1; }
res.avisosPorTipo = Object.fromEntries(Object.entries(msgs).sort((a, b) => b[1] - a[1]).slice(0, 12));
const W = net.warnings || []; const wk = {}; for (const q of W) { const k = q.severity + ': ' + String(q.msg).replace(/[0-9.,-]+/g, '#').slice(0, 80); wk[k] = (wk[k] || 0) + 1; }
res.avisosBuild = Object.fromEntries(Object.entries(wk).sort((a, b) => b[1] - a[1]).slice(0, 10));
// A*
const faixas = r => (r && r.laneIds || []).map(id => net.lanes[id]).filter(l => l.kind === 'driving');
const seg = id => Object.values(net.roads).filter(r => r.parent === id || r.id === id).sort((a, b) => (a.s0 || 0) - (b.s0 || 0));
const rota = (a, b) => { for (const la of a) for (const lb of b) { const r = R.route(la.id, lb.id, { net }); if (r) return r; } return null; };
const brSegs = seg('mand-001');
res.br = { trechos: brSegs.length, comprimentoM: Math.round(brSegs.reduce((s, r) => s + r.length, 0)) };
if (brSegs.length >= 2) { const r1 = rota(faixas(brSegs[0]), faixas(brSegs.at(-1))); res.br.rotaPontaAPonta = !!r1; if (r1) res.br.rotaComprimentoM = Math.round(r1.length || r1.cost || 0); const r2 = rota(faixas(brSegs.at(-1)), faixas(brSegs[0])); res.br.rotaInversa = !!r2; }
else if (brSegs.length === 1) res.br.rotaPontaAPonta = true;
// entre bairros: pontos de referencia em px -> jogo (transformacao de posicao.json)
const P = require('./posicao.json'); const rede = JSON.parse(fs.readFileSync(path.join(__dirname, 'rede-px.json')));
const CX = rede.w / 2, CY = rede.h / 2, rot = P.rot * Math.PI / 180, C = Math.cos(rot), S = Math.sin(rot);
const toGame = (px, py) => { const X = (px - CX) * P.escala, Z = (py - CY) * P.escala; return [P.origem[0] + X * C - Z * S, P.origem[1] + X * S + Z * C]; };
const pertoDe = (x, z) => { let best = null, bd = 1e9; for (const r of Object.values(net.roads)) { if (r.connector || r.junctionId || !String(r.parent || r.id).startsWith('mand-')) continue; const Rf = r.referenceSpline; for (let i = 0; i < Rf.n; i += 2) { const d = Math.hypot(Rf.x[i] - x, Rf.z[i] - z); if (d < bd) { bd = d; best = r; } } } return { r: best, d: bd }; };
const bairros = { Lagoinha: [486, 424], VilaPortes: [650, 520], Centro: [420, 890], Queimados1: [270, 1059], CampoDoCapao: [690, 250] };
const ptsB = Object.fromEntries(Object.entries(bairros).map(([n, p]) => { const g = toGame(p[0], p[1]); const q = pertoDe(g[0], g[1]); return [n, q]; }));
res.bairros = Object.fromEntries(Object.entries(ptsB).map(([n, q]) => [n, q.r ? { via: q.r.parent || q.r.id, distM: Math.round(q.d) } : null]));
const pares = [['Lagoinha', 'Centro'], ['Centro', 'Queimados1'], ['Lagoinha', 'Queimados1'], ['CampoDoCapao', 'Centro']]; res.rotasBairros = {};
for (const [a, b] of pares) { const A = ptsB[a].r, B = ptsB[b].r; if (!A || !B) { res.rotasBairros[a + '->' + b] = 'sem via'; continue; } const r = rota(faixas(A), faixas(B)) || rota(faixas(B), faixas(A)); res.rotasBairros[a + '->' + b] = r ? 'ok' : 'SEM ROTA'; }
// componentes conexos no nivel de TRECHOS (uniao de trechos ligados por faixas/conectores de cruzamento), medidos em comprimento de via mand-*
const pai = new Map(); const raiz = x => { while (pai.get(x) !== x) { pai.set(x, pai.get(pai.get(x))); x = pai.get(x); } return x; };
for (const id of Object.keys(net.roads)) pai.set(id, id);
for (const l of Object.values(net.lanes)) for (const n of l.nextLaneIds || []) { const q = net.lanes[n]; if (q && pai.has(l.roadId) && pai.has(q.roadId)) pai.set(raiz(l.roadId), raiz(q.roadId)); }
const compL = new Map(); let totalL = 0; for (const r of Object.values(net.roads)) { if (r.junctionId || !String(r.parent || r.id).startsWith('mand-')) continue; const k = raiz(r.id); compL.set(k, (compL.get(k) || 0) + r.length); totalL += r.length; }
const cl = [...compL.values()].sort((x, y) => y - x);
res.componentesConexos = { total: cl.length, maioresKm: cl.slice(0, 6).map(v => +(v / 1000).toFixed(1)), pctNoMaior: +(100 * cl[0] / totalL).toFixed(1), totalKm: +(totalL / 1000).toFixed(1) };
// vias curtas/curvas fechadas
let minR = 1e9, nCurva = 0; for (const r of Object.values(net.roads)) { if (!String(r.parent || r.id).startsWith('mand-')) continue; const k = r.referenceSpline.kappa; for (const v of k) { const a = Math.abs(v); if (a > 1e-6) minR = Math.min(minR, 1 / a); } nCurva++; }
res.raioMinimoCurvaM = Math.round(minR);
console.log(JSON.stringify(res, null, 1));
const j = arg('json', ''); if (j) fs.writeFileSync(path.resolve(j), JSON.stringify(res, null, 1));
const falha = res.cruzamentos.poligonoInvalido > 0 || res.br.rotaPontaAPonta === false || res.buildMs.mediana > 2000;
process.exit(falha ? 1 : 0);
