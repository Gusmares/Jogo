/* Teste do núcleo puro do LOD do terreno (js/world/terrain.js, entre LOD-CORE-BEGIN e LOD-CORE-END) em node puro, via vm.
   Cobre: orientação, degenerados, cobertura de área, diagonal, ausência de fendas/T-junctions, costura entre ladrilhos vizinhos e erro geométrico. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const full = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'terrain.js'), 'utf8');
const a = full.indexOf('/* LOD-CORE-BEGIN */'), b = full.indexOf('/* LOD-CORE-END */');
if (a < 0 || b < a) { console.error('FALHOU: marcadores LOD-CORE não encontrados em terrain.js'); process.exit(1); }
const ctx = vm.createContext({ Math, Int32Array, Array });
vm.runInContext(full.slice(a, b) + '\nthis.__lod={terrenoLinhas,terrenoIndicesLOD,terrenoErroLOD};', ctx, { filename: 'terrain-lod-core.js' });
const { terrenoLinhas, terrenoIndicesLOD, terrenoErroLOD } = ctx.__lod;

let falhas = 0, checks = 0;
const ok = (c, msg) => { checks++; if (!c) { falhas++; if (falhas < 25) console.error('FALHOU: ' + msg); } };

/* ---- níveis das bordas: passos >= p e potência de 2 ---- */
const PASSOS = [1, 2, 4, 8];
const W1 = 130; // largura da grade "global" fictícia (>= maior ladrilho + 1)
const key = (x, z) => x * 4096 + z;

function verificarMalha(w, h, p, bN, bS, bW, bE) {
  const rot = `${w}x${h} p=${p} N${bN} S${bS} W${bW} E${bE}`;
  const idx = terrenoIndicesLOD(w, h, W1, p, bN, bS, bW, bE);
  ok(idx.length % 3 === 0 && idx.length > 0, 'índices múltiplos de 3 e não vazios ' + rot);
  const arestas = new Map(); let area = 0, ruim = false;
  const pt = i => [i % W1, (i - (i % W1)) / W1];
  for (let t = 0; t < idx.length; t += 3) {
    const A = pt(idx[t]), B = pt(idx[t + 1]), C = pt(idx[t + 2]);
    for (const q of [A, B, C]) if (q[0] < 0 || q[0] > w || q[1] < 0 || q[1] > h) ruim = true;
    // normal y de (B-A)x(C-A) = (B-A)_z*(C-A)_x - (B-A)_x*(C-A)_z : positivo = anti-horário visto de +y
    const ny = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]);
    if (!(ny > 0)) { ok(false, `triângulo ${t / 3} não anti-horário/degenerado (${ny}) ${rot}`); ruim = true; }
    area += ny / 2;
    for (const [P, Q] of [[A, B], [B, C], [C, A]]) {
      const k1 = key(P[0], P[1]), k2 = key(Q[0], Q[1]), kk = k1 < k2 ? k1 * 1048576 + k2 : k2 * 1048576 + k1;
      arestas.set(kk, (arestas.get(kk) || 0) + 1);
    }
  }
  ok(!ruim, 'vértices dentro do ladrilho ' + rot);
  ok(Math.abs(area - w * h) < 1e-6, `cobertura de área ${area} != ${w * h} ${rot}`);
  /* cada aresta aparece 1x (fronteira, só no perímetro) ou 2x (interna): isso exclui buracos, sobreposição e T-junctions */
  const bordaPorLado = { N: new Set(), S: new Set(), W: new Set(), E: new Set() };
  let arestasRuins = 0;
  for (const [kk, n] of arestas) {
    if (n > 2) { arestasRuins++; continue; }
    if (n === 2) continue;
    const k1 = Math.floor(kk / 1048576), k2 = kk % 1048576, P = [Math.floor(k1 / 4096), k1 % 4096], Q = [Math.floor(k2 / 4096), k2 % 4096];
    let lado = null;
    if (P[1] === 0 && Q[1] === 0) lado = 'N'; else if (P[1] === h && Q[1] === h) lado = 'S';
    else if (P[0] === 0 && Q[0] === 0) lado = 'W'; else if (P[0] === w && Q[0] === w) lado = 'E';
    if (!lado) { arestasRuins++; continue; }
    bordaPorLado[lado].add(P); bordaPorLado[lado].add(Q);
    bordaPorLado[lado]['arestas'] = (bordaPorLado[lado]['arestas'] || 0) + 1;
  }
  ok(arestasRuins === 0, `${arestasRuins} arestas internas sem par (fenda/T-junction) ${rot}`);
  /* a fronteira de cada lado usa exatamente os vértices da linha do passo da borda */
  const esp = { N: terrenoLinhas(w, bN).length - 1, S: terrenoLinhas(w, bS).length - 1, W: terrenoLinhas(h, bW).length - 1, E: terrenoLinhas(h, bE).length - 1 };
  for (const l of ['N', 'S', 'W', 'E']) ok((bordaPorLado[l]['arestas'] || 0) === esp[l], `lado ${l}: ${(bordaPorLado[l]['arestas'] || 0)} arestas de fronteira != ${esp[l]} ${rot}`);
  const vv = { N: terrenoLinhas(w, bN).map(x => [x, 0]), S: terrenoLinhas(w, bS).map(x => [x, h]), W: terrenoLinhas(h, bW).map(z => [0, z]), E: terrenoLinhas(h, bE).map(z => [w, z]) };
  const conjuntos = {}; for (const l in vv) conjuntos[l] = new Set(vv[l].map(q => key(q[0], q[1])));
  const usados = new Set(); for (let t = 0; t < idx.length; t++) usados.add(idx[t]);
  for (const l of ['N', 'S', 'W', 'E']) {
    // todo vértice usado que está sobre a linha do lado tem de estar na lista do passo da borda
    for (const i of usados) {
      const q = pt(i), sobre = l === 'N' ? q[1] === 0 : l === 'S' ? q[1] === h : l === 'W' ? q[0] === 0 : q[0] === w;
      if (sobre && !conjuntos[l].has(key(q[0], q[1]))) { ok(false, `vértice (${q}) fora da linha do passo no lado ${l} ${rot}`); break; }
    }
    for (const q of vv[l]) if (!usados.has(q[1] * W1 + q[0])) { ok(false, `vértice (${q}) da linha do lado ${l} não usado ${rot}`); break; }
  }
  /* diagonal da malha original (b–c = de (x1,z0) para (x0,z1)) nas células do miolo; sem costura vale para todas as arestas diagonais */
  const costura = bN > p || bS > p || bW > p || bE > p;
  if (!costura) {
    let diagRuim = 0;
    for (let t = 0; t < idx.length; t += 3) for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
      const P = pt(idx[t + i]), Q = pt(idx[t + j]), dx = Q[0] - P[0], dz = Q[1] - P[1];
      if (dx && dz && dx * dz > 0) diagRuim++;
    }
    ok(diagRuim === 0, `${diagRuim} arestas diagonais invertidas (esperado b–c) ${rot}`);
  }
  return idx;
}

/* p=1 sem costura = exatamente a malha original (mesmos triângulos, mesma diagonal) */
for (const [w, h] of [[128, 128], [127, 128]]) {
  const orig = new Set();
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) { const A = z * W1 + x, B = A + 1, C = A + W1, D = C + 1; orig.add([A, C, B].join()); orig.add([B, C, D].join()); }
  const idx = terrenoIndicesLOD(w, h, W1, 1, 1, 1, 1, 1);
  ok(idx.length / 3 === orig.size, `p=1 tem ${idx.length / 3} triângulos, original ${orig.size}`);
  let diff = 0;
  for (let t = 0; t < idx.length; t += 3) {
    // rotação cíclica equivalente: procura a rotação que bate
    const r = [[idx[t], idx[t + 1], idx[t + 2]], [idx[t + 1], idx[t + 2], idx[t]], [idx[t + 2], idx[t], idx[t + 1]]];
    if (!r.some(q => orig.has(q.join()))) diff++;
  }
  ok(diff === 0, `p=1: ${diff} triângulos diferentes da malha original (${w}x${h})`);
}

/* todas as combinações de passo do miolo e bordas (>= p, potência de 2) */
let combos = 0;
for (const [w, h] of [[128, 128], [127, 128]]) {
  for (const p of PASSOS) {
    const bs = PASSOS.filter(v => v >= p);
    for (const bN of bs) for (const bS of bs) for (const bW of bs) for (const bE of bs) { verificarMalha(w, h, p, bN, bS, bW, bE); combos++; }
  }
}

/* contagem de triângulos decresce com o passo */
{
  const n = p => terrenoIndicesLOD(128, 128, W1, p, p, p, p, p).length / 3;
  ok(n(1) === 128 * 128 * 2 && n(2) === 64 * 64 * 2 && n(4) === 32 * 32 * 2 && n(8) === 16 * 16 * 2, 'contagem de triângulos 32768/8192/2048/512: ' + [1, 2, 4, 8].map(n));
}

/* costura entre ladrilhos vizinhos: com o mesmo passo de borda os vértices da fronteira são idênticos (em coordenadas globais) */
{
  const tw = 128, th = 128;
  for (const s of PASSOS) {
    // A à esquerda (borda leste = s) e B à direita (borda oeste = s): linha x=tw, z global = 0..th
    const lA = terrenoLinhas(th, s), lB = terrenoLinhas(th, s);
    ok(JSON.stringify(lA) === JSON.stringify(lB), 'linha compartilhada idêntica passo ' + s);
    // vértices realmente usados na borda de cada malha
    for (const [w, h, bE, bW] of [[tw, th, s, s]]) {
      const iA = terrenoIndicesLOD(w, h, W1, Math.min(s, 2), 8, 8, 8, bE), iB = terrenoIndicesLOD(w, h, W1, Math.min(s, 2), 8, 8, bW, 8);
      const zsA = new Set(), zsB = new Set();
      for (const i of iA) if (i % W1 === w) zsA.add((i - w) / W1);
      for (const i of iB) if (i % W1 === 0) zsB.add(i / W1);
      ok(JSON.stringify([...zsA].sort((x, y) => x - y)) === JSON.stringify([...zsB].sort((x, y) => x - y)), `vértices da fronteira E/W diferem com passo ${s}`);
    }
    // idem N/S
    const iC = terrenoIndicesLOD(128, 128, W1, 1, 1, s, 1, 1), iD = terrenoIndicesLOD(128, 128, W1, 1, s, 1, 1, 1);
    const xsC = new Set(), xsD = new Set();
    for (const i of iC) if (Math.floor(i / W1) === 128) xsC.add(i % W1);
    for (const i of iD) if (Math.floor(i / W1) === 0) xsD.add(i % W1);
    ok(JSON.stringify([...xsC].sort((x, y) => x - y)) === JSON.stringify([...xsD].sort((x, y) => x - y)), `vértices da fronteira N/S diferem com passo ${s}`);
  }
}

/* erro geométrico: p=1 → 0; monótono não decrescente com p; positivo num terreno ondulado */
{
  const rnd = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  for (const [w, h] of [[128, 128], [127, 128]]) {
    const HG = new Float32Array(W1 * (h + 1)); const r = rnd(7);
    for (let z = 0; z <= h; z++) for (let x = 0; x <= w; x++) HG[z * W1 + x] = 12 * Math.sin(x * .05) * Math.cos(z * .037) + 3 * Math.sin(x * .21 + z * .13) + .4 * Math.sin(x * .9) * Math.sin(z * 1.1) + 0.05 * r();
    const e = PASSOS.map(p => terrenoErroLOD(HG, W1, 0, w, h, p));
    ok(e[0] === 0, 'erro(p=1)=0, obtido ' + e[0]);
    ok(e[1] <= e[2] + 1e-9 && e[2] <= e[3] + 1e-9 && e[0] <= e[1], `erro monótono: ${e}`);
    ok(e[1] > 0 && e[3] > e[1], `erro cresce em terreno ondulado: ${e}`);
    // plano inclinado: erro ~0 em todos os níveis (a malha reproduz um plano)
    const P = new Float32Array(W1 * (h + 1)); for (let z = 0; z <= h; z++) for (let x = 0; x <= w; x++) P[z * W1 + x] = 3 + .5 * x - .25 * z;
    ok(PASSOS.every(p => terrenoErroLOD(P, W1, 0, w, h, p) < 1e-3), 'erro de um plano ≈ 0');
    // com deslocamento de base (ladrilho no meio de uma grade maior)
    const base = 5 * W1 + 7; ok(terrenoErroLOD(HG, W1, base, 64, 64, 1) === 0, 'erro p=1 com base ≠ 0');
  }
}

console.log(falhas ? `${falhas} FALHA(S) em ${checks} verificações (${combos} combinações)` : `OK: ${checks} verificações, ${combos} combinações de passo/borda, todas sem fendas`);
process.exit(falhas ? 1 : 0);
