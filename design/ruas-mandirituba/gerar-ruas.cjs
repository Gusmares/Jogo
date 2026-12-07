#!/usr/bin/env node
/* Mandirituba: rede em pixels (rede-px.json, de extrair-rede.cjs) -> vias-spline do jogo (ruas.json).
   Pipeline completo: node extrair-rede.cjs && node gerar-ruas.cjs [opcoes]
   Opcoes:
     --escala m/px   metros por pixel da captura (padrao 4.55; ver README: ajustado pela rodovia/rotatorias do OSM, +-3%)
     --origem x,z    posicao no mapa do CENTRO da imagem (451,721 px), em metros do jogo
     --rot graus     rotacao horaria vista de cima (0 = norte da imagem para -z, como o mapa)
     --tol m         tolerancia do Douglas-Peucker (padrao 4)
     --saida arq     ruas.json (padrao: ./ruas.json)
     --mapa arq      mapa so para LEITURA do terreno (corte de agua/penhasco e relatorio)
     --sem-corte     nao corta trechos em agua/penhasco
     --previa-sobreposta arq   imagem com as vias sobre a captura
     --previa-mapa arq         vista de cima do terreno do jogo com as vias
   Saida: lista de objetos {id:'mand-NNN',type:'prefab',ref:'via-spline',name,pos,solid,walk,p:{tipo,largura,calcada,suavidade,pontos,fechada}} */
'use strict';
const fs = require('fs'), path = require('path');
const { PNG } = require(path.resolve(__dirname, '../../node_modules/pngjs'));
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const flag = k => process.argv.includes('--' + k);
const PADRAO = require('./posicao.json');                                  // origem/rot escolhidos (posicionar.cjs)
const ESC = +arg('escala', PADRAO.escala);
const [OX, OZ] = (arg('origem', PADRAO.origem.join(','))).split(',').map(Number);
const ROT = +arg('rot', PADRAO.rot) * Math.PI / 180;
const TOL = +arg('tol', 1.5);
const SAIDA = path.resolve(arg('saida', path.join(__dirname, 'ruas.json')));
const MAPA = path.resolve(__dirname, arg('mapa', '../../projects/neon-coast/maps/vale-do-sul.json'));
const rede = JSON.parse(fs.readFileSync(path.join(__dirname, 'rede-px.json')));
const CX = rede.w / 2, CY = rede.h / 2, COS = Math.cos(ROT), SIN = Math.sin(ROT);
const toGame = (px, py) => { const X = (px - CX) * ESC, Z = (py - CY) * ESC; return [OX + X * COS - Z * SIN, OZ + X * SIN + Z * COS]; };
const fromGame = (x, z) => { const dx = x - OX, dz = z - OZ; const X = dx * COS + dz * SIN, Z = -dx * SIN + dz * COS; return [X / ESC + CX, Z / ESC + CY]; };
const hyp = Math.hypot;

/* ---------- classes -> perfil do jogo (limites do motor: rua/br largura 14..32, terra 3..; ver terrain.js roadGrade) ---------- */
const PERFIL = {
  br:        { tipo: 'br',    largura: 18, calcada: 0, suavidade: 20, nome: 'BR-116' },
  principal: { tipo: 'rua',   largura: 18, calcada: 2, suavidade: 14, nome: 'Avenida' },
  rua:       { tipo: 'rua',   largura: 14, calcada: 2, suavidade: 12, nome: 'Rua' },
  terra:     { tipo: 'terra', largura: 6,  calcada: 0, suavidade: 10, nome: 'Estrada rural' }
};

const PERNA_MIN = +arg('perna-min', 20);   // m: menor trecho reto entre vertices (fora dos nos de cruzamento)
const RMIN = { br: 1.6 * 9, principal: 1.6 * 11.15, rua: 1.6 * 9.15, terra: 5 };   // raio minimo de curva (m) por classe = 1,6 x meia-largura total do motor (outerHalf)
/* ---------- geometria 2D ---------- */
function resample(pts, step) {                     // reamostra por comprimento de arco
  const out = [pts[0].slice()]; let acc = 0, prev = pts[0];
  for (let i = 1; i < pts.length; i++) { let a = prev, b = pts[i], d = hyp(b[0] - a[0], b[1] - a[1]);
    while (acc + d >= step) { const t = (step - acc) / d; const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; out.push(p); a = p; d = hyp(b[0] - a[0], b[1] - a[1]); acc = 0; }
    acc += d; prev = pts[i]; }
  const L = out[out.length - 1], l = pts[pts.length - 1]; if (hyp(L[0] - l[0], L[1] - l[1]) > step * .3) out.push(l.slice()); else out[out.length - 1] = l.slice();
  return out;
}
function suavizar(pts, raio, fixos) {              // media movel; os pontos 'fixos' (indices) e as pontas nao se mexem (desloc. decai em +-2 amostras)
  const n = pts.length, out = pts.map(p => p.slice());
  const dist = new Array(n).fill(1e9);
  for (const f of fixos) for (let i = 0; i < n; i++) dist[i] = Math.min(dist[i], Math.abs(i - f));
  for (let i = 0; i < n; i++) { let sx = 0, sy = 0, w = 0; for (let k = -raio; k <= raio; k++) { const j = i + k; if (j < 0 || j >= n) continue; const ww = raio + 1 - Math.abs(k); sx += pts[j][0] * ww; sy += pts[j][1] * ww; w += ww; }
    const f = Math.min(1, dist[i] / 3); out[i][0] = pts[i][0] + (sx / w - pts[i][0]) * f; out[i][1] = pts[i][1] + (sy / w - pts[i][1]) * f; }
  return out;
}
function limitarCurvatura(pts, fixos, rmin, folga) {   // relaxa curvas fechadas demais (raio < rmin, em px): o motor exige raio >= ~1,5x a meia-largura total da via
  const n = pts.length, P = pts.map(p => p.slice()), k = 3, trava = new Array(n).fill(false);
  for (const f of fixos) for (let d = -folga; d <= folga; d++) if (f + d >= 0 && f + d < n) trava[f + d] = true;
  trava[0] = trava[n - 1] = true;
  const raio = i => { const a = P[i - k], b = P[i], c = P[i + k]; const ab = hyp(b[0] - a[0], b[1] - a[1]), bc = hyp(c[0] - b[0], c[1] - b[1]), ca = hyp(a[0] - c[0], a[1] - c[1]);
    const A2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])); return A2 < 1e-9 ? 1e9 : ab * bc * ca / (2 * A2); };
  if (n < 2 * k + 1) return P;
  for (let it = 0; it < 600; it++) { let mudou = 0;
    for (let i = k; i < n - k; i++) { if (trava[i]) continue; const r = raio(i); if (r >= rmin) continue;
      const mx = (P[i - k][0] + P[i + k][0]) / 2, my = (P[i - k][1] + P[i + k][1]) / 2; const f = 0.3; P[i][0] += (mx - P[i][0]) * f; P[i][1] += (my - P[i][1]) * f; mudou++; }
    if (!mudou) break; }
  return P;
}
function dp(pts, tol, keep) {                      // Douglas-Peucker preservando indices 'keep'
  const n = pts.length; if (n < 3) return pts.map((_, i) => i);
  const ks = new Set([0, n - 1, ...keep]); const idx = [...ks].sort((a, b) => a - b); const sel = new Set(idx);
  for (let s = 0; s < idx.length - 1; s++) { const stack = [[idx[s], idx[s + 1]]];
    while (stack.length) { const [a, b] = stack.pop(); let md = 0, mi = -1; const A = pts[a], B = pts[b], dx = B[0] - A[0], dy = B[1] - A[1], l2 = dx * dx + dy * dy || 1;
      for (let i = a + 1; i < b; i++) { const t = Math.max(0, Math.min(1, ((pts[i][0] - A[0]) * dx + (pts[i][1] - A[1]) * dy) / l2)); const d = hyp(pts[i][0] - A[0] - t * dx, pts[i][1] - A[1] - t * dy); if (d > md) { md = d; mi = i; } }
      if (md > tol && mi > 0) { sel.add(mi); stack.push([a, mi], [mi, b]); } } }
  return [...sel].sort((a, b) => a - b);
}

/* ---------- monta as vias (em px) ---------- */
const nodeById = new Map(rede.nos.map(n => [n.id, n])), edgeById = new Map(rede.arestas.map(e => [e.id, e]));
const vias = [];                                    // {cls, pts(px), nosAt:[{i,id,grau}]}
// BR-116: eixo + nos de juncao
{
  const brNos = rede.nos.filter(n => n.br && n.grau > 0).sort((a, b) => a.y - b.y);
  vias.push({ cls: 'br', pts: rede.br.map(p => p.slice()), juncoes: brNos.map(n => ({ x: n.x, y: n.y, id: n.id })) });
}
for (const c of rede.cadeias) {
  let pts = [], nos = [];
  c.arestas.forEach((eid, k) => { const e = edgeById.get(eid), a = c.nos[k], seg = e.a === a ? e.pts : e.pts.slice().reverse(); for (let i = k ? 1 : 0; i < seg.length; i++) pts.push(seg[i].slice()); });
  if (pts.length < 2) continue;
  // cls: maioria por comprimento
  const lens = {}; for (const eid of c.arestas) { const e = edgeById.get(eid); lens[e.cls] = (lens[e.cls] || 0) + e.len; }
  const cls = Object.entries(lens).sort((a, b) => b[1] - a[1])[0][0];
  const L = pts.reduce((s, p, i) => i ? s + hyp(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0) * ESC;
  const ids = c.nos.slice();
  const ends = [nodeById.get(ids[0]), nodeById.get(ids.at(-1))];
  if (ends[0].br && ends[1].br && L < 160) continue;           // alca curta colada na rodovia (ruido)
  vias.push({ cls, pts, nosIds: ids, L });
}

/* nos compartilhados: posicao final de cada no (px) = onde a BR/ruas se encontram */
const nosPos = new Map(rede.nos.map(n => [n.id, [n.x, n.y]]));
// pontas que tocam a BR: o no na BR esta exatamente sobre o eixo (brPts[y]); a BR passa por ele (vertice fixo)
const grauNo = new Map(); for (const v of vias) if (v.nosIds) for (const id of v.nosIds) grauNo.set(id, (grauNo.get(id) || 0) + 1);

function processar(v, idx) {
  // 1) reamostra 1 px, marca vertices fixos (nos de juncao)
  let pts = v.pts.slice();
  if (v.cls !== 'br') { pts[0] = nosPos.get(v.nosIds[0]).slice(); pts[pts.length - 1] = nosPos.get(v.nosIds.at(-1)).slice(); }
  const rs = resample(pts, 1);
  const fixos = [0, rs.length - 1];
  const marcas = [];                                   // [{i, tipo}] nos de juncao por onde a via passa
  const nearestIdx = (x, y) => { let b = 0, bd = 1e9; for (let i = 0; i < rs.length; i++) { const d = hyp(rs[i][0] - x, rs[i][1] - y); if (d < bd) { bd = d; b = i; } } return { i: b, d: bd }; };
  if (v.cls === 'br') {
    for (const j of v.juncoes) { const q = nearestIdx(j.x, j.y); if (q.d < 3) { fixos.push(q.i); marcas.push(q.i); rs[q.i] = [j.x, j.y]; } }
  } else if (v.nosIds) {
    // nos internos da cadeia (juncoes com outras ruas): posicao de cada um
    for (let k = 1; k < v.nosIds.length - 1; k++) { const p = nosPos.get(v.nosIds[k]); const q = nearestIdx(p[0], p[1]); fixos.push(q.i); marcas.push(q.i); rs[q.i] = p.slice(); }
  }
  const sm = suavizar(rs, 3, fixos);
  for (const f of fixos) sm[f] = rs[f].slice();
  const rmin = RMIN[v.cls] / ESC; const sm2 = limitarCurvatura(sm, fixos, rmin, 2);
  for (let i = 0; i < sm.length; i++) sm[i] = sm2[i];
  // 2) DP em metros
  const tolPx = TOL / ESC;
  const sel = dp(sm, tolPx, fixos);
  return { sm, sel, marcas, fixos };
}

/* ---------- terreno (leitura) ---------- */
let T = null; if (!flag('sem-corte') || arg('previa-mapa', '')) { try { T = require('./terreno-mapa.cjs').carregar(MAPA); } catch (e) { console.warn('terreno indisponivel:', e.message); } }
const CORTE = { agua: +arg("corte-agua", 0.6), declive: 0.35 };
function corteTerreno(ptsPx) {                       // devolve intervalos validos (indices de amostras 10 m)
  const pm = ptsPx.map(p => toGame(p[0], p[1]));
  const s = []; let L = 0; for (let i = 0; i < pm.length; i++) { if (i) L += hyp(pm[i][0] - pm[i - 1][0], pm[i][1] - pm[i - 1][1]); s.push(L); }
  return { pm, s, L };
}

/* ---------- ponte/tunel: o jogo faz ponte onde o greide fica >6 m acima do terreno (>8 m na BR) e tunel >18 m abaixo; estrada de terra nunca.
   Trechos que dariam ponte ou tunel sao CORTADOS (margem 14 m) com o mesmo greide do jogo (proxy-jogo.cjs); na BR so as pontes ALTAS (> 14 m) e tuneis (viaduto baixo de rodovia e realista). --sem-pontes desliga. ---------- */
let PJ = null; if (T && !flag('sem-pontes')) PJ = require('./proxy-jogo.cjs').criar(T);
const MARGEM_PONTE = 14;
function semPontes(cls, t, nivel) {                                    // t: [[x,z]...] em metros do jogo -> lista de trechos sem ponte/tunel
  if (!PJ || t.length < 2 || nivel > 4) return [t];
  const per = PERFIL[cls], e = PJ.estruturas({ tipo: per.tipo, largura: per.largura, calcada: per.calcada, suavidade: per.suavidade, pontos: t });
  if (!e) return [t];
  const baixaH = +arg('ponte-baixa-h', 0), baixaL = +arg('ponte-baixa-l', 130);   // ponte BAIXA numa rua/avenida (altura <= baixaH, vao <= baixaL) fica: liga bairros separados por grota
  const vaos = (cls === 'br' ? e.pontes.filter(q => q.altMax > 14) : cls === 'terra' ? e.pontes : e.pontes.filter(q => !(q.altMax <= baixaH && q.s1 - q.s0 <= baixaL))).concat(e.tuneis); if (!vaos.length) return [t];   // BR: ponte baixa (viaduto <= 14 m) fica; alta ou tunel corta
  const dens = resample(t, 2), Ld = (dens.length - 1) * 2, f = Ld / e.comp, ruim = new Array(dens.length).fill(false);
  for (const q of vaos) { const a = (q.s0 - MARGEM_PONTE) * f, b = (q.s1 + MARGEM_PONTE) * f; dens.forEach((_, i) => { const d = i * 2; if (d >= a && d <= b) ruim[i] = true; }); }
  const pedacos = []; let ini = null;
  ruim.forEach((b, i) => { if (!b && ini === null) ini = i; if ((b || i === ruim.length - 1) && ini !== null) { const fim = b ? i - 1 : i; if ((fim - ini) * 2 >= (cls === 'br' ? 150 : 60)) pedacos.push(dens.slice(ini, fim + 1)); ini = null; } });
  relat.cortadoPonte += Math.max(0, Ld - pedacos.reduce((s, p) => s + (p.length - 1) * 2, 0));
  const out = []; for (const p of pedacos) { const sel = dp(p, TOL, []).map(i => p[i]); out.push(...semPontes(cls, sel, nivel + 1)); }
  return out;
}
/* ---------- emissao ---------- */
const objetos = [], relat = { porClasse: {}, cortado: 0, cortadoPonte: 0, total: 0, pontos: 0, avisos: [] };
let seq = 1;
const nomeSeq = { principal: 0, rua: 0, terra: 0 };
const EXCLUIR = new Set(flag('sem-exclusoes') ? [] : arg('excluir', (PADRAO.excluir || []).join(',')).split(',').filter(Boolean));   // ids de trechos que o test-roads-fit reprovou (ver analisar-fit.cjs); o contador de ids continua, entao os demais nao mudam
const EXCLUIR_PTS = flag('sem-exclusoes') ? [] : (PADRAO.excluirPontos || []);            // alternativa estavel a ids: trecho cujo ponto medio cai a < 30 m de [x,z] e excluido (sobrevive a mudancas na extracao)
function pontoMeio(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += hyp(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); let a = 0; for (let i = 1; i < pts.length; i++) { const d = hyp(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (a + d >= L / 2) { const t = (L / 2 - a) / (d || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; } a += d; } return pts[0]; }
function emitir(cls, pontosGame, nomeBase) {
  const per = PERFIL[cls]; const id = 'mand-' + String(seq++).padStart(3, '0');
  const meio = pontoMeio(pontosGame);
  if (EXCLUIR.has(id) || EXCLUIR_PTS.some(q => hyp(q[0] - meio[0], q[1] - meio[1]) < 30)) { relat.excluidos = (relat.excluidos || 0) + 1; return; }
  const nome = nomeBase || (per.nome + ' ' + (++nomeSeq[cls]));
  objetos.push({ id, type: 'prefab', ref: 'via-spline', name: 'Mandirituba · ' + nome, pos: [0, 0, 0], solid: false, walk: false,
    p: { tipo: per.tipo, largura: per.largura, calcada: per.calcada, suavidade: per.suavidade, pontos: pontosGame.map(p => [+p[0].toFixed(2), +p[1].toFixed(2)]), fechada: false } });
  relat.pontos += pontosGame.length;
}
const estruturas = [];                              // para preview (px)
vias.forEach((v, idx) => {
  const r = processar(v, idx);
  let sel = r.sel;
  // limite do motor: 128 pontos por via
  let tol = TOL; while (sel.length > 120 && tol < 30) { tol += 2; sel = dp(r.sm, tol / ESC, r.fixos); }
  // pontos auxiliares retos nas juncoes (o motor arredonda cada vertice: o eixo precisa passar reto pelo no)
  // vertices a menos de PERNA_MIN m do anterior (e fora dos nos) viram curva fechada demais para a largura da via: sao removidos
  const marcaIdx = new Set(r.marcas); let selF = sel.slice();
  for (let mudou = true; mudou;) { mudou = false;
    for (let k = 1; k < selF.length - 1; k++) { if (marcaIdx.has(selF[k]) || r.fixos.includes(selF[k])) continue; const a = r.sm[selF[k - 1]], b = r.sm[selF[k]]; if (hyp(b[0] - a[0], b[1] - a[1]) * ESC < PERNA_MIN) { selF.splice(k, 1); mudou = true; break; } } }
  let pts = selF.map(i => r.sm[i]);
  const marcSet = new Set(r.marcas.map(i => selF.indexOf(i)).filter(k => k >= 0));
  const fin = [];
  const HELP = (v.cls === 'br' ? 10 : 7) / ESC;      // px
  pts.forEach((p, k) => {
    if (!marcSet.has(k) || k === 0 || k === pts.length - 1) { fin.push(p); return; }
    const a = pts[k - 1], b = pts[k + 1]; let tx = b[0] - a[0], ty = b[1] - a[1]; const tl = hyp(tx, ty) || 1; tx /= tl; ty /= tl;
    const da = hyp(p[0] - a[0], p[1] - a[1]), db = hyp(p[0] - b[0], p[1] - b[1]);
    const ha = Math.min(HELP, da * .4), hb = Math.min(HELP, db * .4);
    fin.push([p[0] - tx * ha, p[1] - ty * ha], p, [p[0] + tx * hb, p[1] + ty * hb]);
  });
  // para pontas ligadas a no de outra via, o ultimo vertice ja esta sobre o no; ajuda reta de entrada
  if (fin.length > 126) { relat.avisos.push(`via ${idx} com ${fin.length} pontos`); }
  let pm = fin.map(p => toGame(p[0], p[1]));
  relat.total += (fin.reduce((s, p, i) => i ? s + hyp(p[0] - fin[i - 1][0], p[1] - fin[i - 1][1]) : 0, 0)) * ESC;
  // corte por terreno: marca amostras ruins a cada ~10 m
  let trechos = [pm];
  if (T && !flag('sem-corte')) {
    const dens = resample(pm, 10); const ruim = dens.map(p => { const h = T.altura(p[0], p[1]); return !(h === h) || h < T.sea + CORTE.agua; });
    const ib = ruim.map((b, i) => b ? i : -1).filter(i => i >= 0);
    if (ib.length) {
      // intervalos validos em amostras densas
      const validos = []; let ini = null;
      ruim.forEach((b, i) => { if (!b && ini === null) ini = i; if ((b || i === ruim.length - 1) && ini !== null) { const fim = b ? i - 1 : i; if (fim > ini) validos.push([ini, fim]); ini = null; } });
      trechos = validos.map(([a, b]) => dens.slice(a, b + 1)).filter(t => t.length * 10 >= (v.cls === 'br' ? 200 : 60));
      relat.cortado += dens.length * 10 - trechos.reduce((s, t) => s + t.length * 10, 0);
      if (trechos.length === 0) { relat.avisos.push(`via ${idx} (${v.cls}) removida: so agua`); return; }
      // simplifica os trechos reamostrados
      trechos = trechos.map(t => { const sel2 = dp(t, TOL, []); return sel2.map(i => t[i]); });
    }
  }
  trechos = trechos.flatMap(t => semPontes(v.cls, t, 0));
  trechos.forEach((t, k) => { if (t.length < 2) return; emitir(v.cls, t, v.cls === 'br' ? 'BR-116' + (trechos.length > 1 ? ' (' + (k + 1) + ')' : '') : null); });
  relat.porClasse[v.cls] = (relat.porClasse[v.cls] || 0) + trechos.length;
  estruturas.push({ cls: v.cls, pts: fin });
});

/* relatorio de declividade (aprox.) ao longo de todas as vias emitidas */
let decl = null;
if (T) {
  const ds = []; let ingreme = 0, n = 0, agua = 0;
  for (const o of objetos) { const d = resample(o.p.pontos, 20); for (const p of d) { const h = T.altura(p[0], p[1]); n++; if (!(h === h) || h < T.sea + .5) { agua++; continue; } const g = T.declive(p[0], p[1]); ds.push(g); if (g > .12) ingreme++; } }
  ds.sort((a, b) => a - b); decl = { amostras: n, agua: +(agua / n * 100).toFixed(1), medianaPct: +(ds[ds.length >> 1] * 100).toFixed(1), p90Pct: +(ds[Math.floor(ds.length * .9)] * 100).toFixed(1), acima12Pct: +(ingreme / n * 100).toFixed(1) };
}
/* ---------- encaixe das pontas (T): a ponta de uma via que termina SOBRE outra via vira ponto com encaixe [x,z,y,{id,fracao}] (o formato que o editor grava, ver via3).
   Sem isso a ponta segue o greide proprio (suavizado so de um lado) e em terreno ingreme fica >1 m acima/abaixo da outra via: o motor nao forma o cruzamento (maxJunctionHeight = 1 m) e a rua fica solta.
   Com o encaixe o jogo coloca o ponto EXATO no eixo da outra via (x,z,y). A via "dominante" e a de maior classe (BR > avenida > rua > terra; empate: id menor), o que evita ciclos de encaixe. ---------- */
const nEnc = { n: 0 };
function ligarPontas(objs) {
  if (!PJ || !flag('encaixe')) return;   // desligado por padrao (--encaixe liga): nos testes nao formou mais cruzamentos e gerou reprovacao de pino
  const rank = o => o.p.tipo === 'br' ? 4 : o.p.tipo === 'rua' && o.p.largura >= 18 ? 3 : o.p.tipo === 'rua' ? 2 : 1;
  const grade = new Map(), amost = o => { let g = grade.get(o.id); if (!g) { g = PJ.caminho({ tipo: o.p.tipo, largura: o.p.largura, calcada: o.p.calcada, suavidade: o.p.suavidade, pontos: o.p.pontos.map(q => [q[0], q[1]]) }); grade.set(o.id, g); } return g; };
  const dseg = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)); return hyp(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); };
  const comp = o => o.p.pontos.reduce((q, p, i, a) => i ? q + hyp(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) : 0, 0);
  const TOLENC = 7, MARGEM = 18;
  for (const X of objs) for (const fim of [0, 1]) {
    const pts = X.p.pontos, p = fim ? pts[pts.length - 1] : pts[0]; let melhor = null;
    for (const Y of objs) { if (Y === X) continue; if (!(rank(Y) > rank(X) || (rank(Y) === rank(X) && Y.id < X.id))) continue;
      const q = Y.p.pontos; let d = 1e9; for (let i = 1; i < q.length; i++) d = Math.min(d, dseg(p, q[i - 1], q[i]));
      if (d <= TOLENC && (!melhor || d < melhor.d)) melhor = { Y, d }; }
    if (!melhor) continue;
    const { am, comprimento } = amost(melhor.Y); let k = 0, bd = 1e9; am.forEach((a, i) => { const d = hyp(a.x - p[0], a.z - p[1]); if (d < bd) { bd = d; k = i; } });
    const s0 = am[k].roadS; if (s0 < MARGEM || comprimento - s0 < MARGEM) continue;       // perto da ponta da outra via: continuacao/Y, nao T
    const novo = [+am[k].x.toFixed(2), +am[k].z.toFixed(2), +am[k].y.toFixed(2), { id: melhor.Y.id, fracao: +(s0 / comprimento).toFixed(5) }];
    if (fim) pts[pts.length - 1] = novo; else pts[0] = novo; nEnc.n++;
  }
}
ligarPontas(objetos);
fs.writeFileSync(SAIDA, JSON.stringify(objetos));
const cont = {}; for (const o of objetos) cont[o.p.tipo + (o.p.largura >= 18 && o.p.tipo === 'rua' ? '(avenida)' : '')] = (cont[o.p.tipo + (o.p.largura >= 18 && o.p.tipo === 'rua' ? '(avenida)' : '')] || 0) + 1;
console.log(JSON.stringify({ vias: objetos.length, porTipo: cont, pontos: relat.pontos, comprimentoKm: +(objetos.reduce((q, o) => q + o.p.pontos.reduce((a, p, i) => i ? a + hyp(p[0] - o.p.pontos[i - 1][0], p[1] - o.p.pontos[i - 1][1]) : 0, 0), 0) / 1000).toFixed(1), cortadoM: Math.round(relat.cortado), cortadoPonteM: Math.round(relat.cortadoPonte), excluidos: relat.excluidos || 0, encaixes: nEnc.n, brKm: +(objetos.filter(o => o.p.tipo === 'br').reduce((q, o) => q + o.p.pontos.reduce((a, p, i) => i ? a + hyp(p[0] - o.p.pontos[i - 1][0], p[1] - o.p.pontos[i - 1][1]) : 0, 0), 0) / 1000).toFixed(2), declividade: decl, escala: ESC, origem: [OX, OZ], rotGraus: +arg('rot', PADRAO.rot), avisos: relat.avisos }));

/* ---------- previas ---------- */
const PS = arg('previa-sobreposta', '');
if (PS) {
  const png = PNG.sync.read(fs.readFileSync(path.join(__dirname, 'referencia-google-maps.png'))); const o = new PNG({ width: png.width, height: png.height }); png.data.copy(o.data);
  const px = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= o.width || y >= o.height) return; const i = (y * o.width + x) * 4; o.data[i] = c[0]; o.data[i + 1] = c[1]; o.data[i + 2] = c[2]; };
  const line = (a, b, c) => { const n = Math.ceil(hyp(b[0] - a[0], b[1] - a[1])) + 1; for (let i = 0; i <= n; i++) px(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, c); };
  const COL = { br: [255, 0, 0], principal: [0, 90, 255], rua: [230, 0, 200], terra: [170, 90, 0] };
  for (const ob of objetos) { const cls = ob.p.tipo === 'br' ? 'br' : ob.p.tipo === 'terra' ? 'terra' : ob.p.largura >= 18 ? 'principal' : 'rua'; const pts = resample(ob.p.pontos, 6).map(p => fromGame(p[0], p[1])); for (let i = 1; i < pts.length; i++) line(pts[i - 1], pts[i], COL[cls]); }
  // nos
  for (const n of rede.nos) if (n.grau >= 3 || n.br) for (let d = -2; d <= 2; d++) { px(n.x + d, n.y, [0, 150, 0]); px(n.x, n.y + d, [0, 150, 0]); }
  fs.writeFileSync(PS, PNG.sync.write(o));
}
const PM = arg('previa-mapa', '');
if (PM && T) {
  // vista de cima (ortografica): relevo sombreado + agua + vias; recorte automatico sobre as vias
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const ob of objetos) for (const p of ob.p.pontos) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  x0 -= 300; x1 += 300; z0 -= 300; z1 += 300;
  const maxPx = 1500; const S = Math.max((x1 - x0) / maxPx, (z1 - z0) / maxPx, 3); const W = Math.ceil((x1 - x0) / S), H = Math.ceil((z1 - z0) / S);
  const o = new PNG({ width: W, height: H });
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = x0 + x * S, Z = z0 + y * S, h = T.altura(X, Z), i = (y * W + x) * 4; let c;
    if (!(h === h)) c = [20, 20, 30]; else if (h < T.sea + .3) c = [40, 100, 200]; else { const sh = (T.altura(X - S, Z - S) - T.altura(X + S, Z + S)) / (2 * S) * 3 + .6; const k = Math.max(.35, Math.min(1.2, sh)); const t = Math.min(1, Math.max(0, (h - 20) / 180)); c = [(60 + t * 120) * k, (130 + t * 60) * k, (60 + t * 70) * k]; }
    o.data[i] = Math.min(255, c[0]); o.data[i + 1] = Math.min(255, c[1]); o.data[i + 2] = Math.min(255, c[2]); o.data[i + 3] = 255; }
  const px = (X, Z, c, r = 0) => { const x = Math.round((X - x0) / S), y = Math.round((Z - z0) / S); for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const a = x + dx, b = y + dy; if (a < 0 || b < 0 || a >= W || b >= H) continue; const i = (b * W + a) * 4; o.data[i] = c[0]; o.data[i + 1] = c[1]; o.data[i + 2] = c[2]; } };
  for (const zn of T.map.zones) { for (let a = -zn.width / 2; a <= zn.width / 2; a += S) { px(zn.x + a, zn.z - zn.depth / 2, [255, 255, 0]); px(zn.x + a, zn.z + zn.depth / 2, [255, 255, 0]); } for (let b = -zn.depth / 2; b <= zn.depth / 2; b += S) { px(zn.x - zn.width / 2, zn.z + b, [255, 255, 0]); px(zn.x + zn.width / 2, zn.z + b, [255, 255, 0]); } }
  for (const ob of T.map.objects || []) if (ob.ref === 'via-spline') for (const q of resample(ob.p.pontos.map(p => [p[0], p[1]]), S)) px(q[0], q[1], [255, 255, 255], 1);
  const COL = { br: [255, 0, 0], rua: [255, 0, 220], terra: [200, 120, 20] };
  for (const ob of objetos) for (const q of resample(ob.p.pontos, S)) px(q[0], q[1], COL[ob.p.tipo], ob.p.tipo === 'br' ? 1 : 0);
  fs.writeFileSync(PM, PNG.sync.write(o));
}
