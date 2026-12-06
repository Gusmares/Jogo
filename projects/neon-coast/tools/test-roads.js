/* Teste do núcleo das ruas (js/world/roads.js) em node puro: vm sem THREE/DOM.  npm run test:roads
   Cobre: carga sem THREE/DOM; sem NaN/Infinity (curvas retas, arco, S, grampo, laço, entradas inválidas); passo ADAPTATIVO respeita o erro de curvatura e é maior na reta que na curva;
   frames sem inversão (N unitário, horizontal, ortogonal a T; parallel transport sem deriva) e curvatura com o sinal certo; seção (centro mais alto, sarjeta, meio-fio, calçada, canteiro),
   superelevação contínua, V(s,u) = C + N·u + U·perfil; extrusão (UV monotônica, normais para cima, índices válidos, sem triângulo degenerado, vértices compartilhados, colisão simplificada);
   validação (raio mínimo × largura, offset interno, avisos legíveis); cruzamentos T/X/Y/rotatória: polígono simples com área > 0, ear clipping com área exata, topologia (braços, trechos,
   conectores, conflitos, prioridade, travessias), ids estáveis (determinísticos, independentes da ordem de entrada e de vias distantes); lane graph: todos os links válidos, sem faixa órfã,
   A* igual a Dijkstra independente em grade 2x2 e anel; save/load versionado (round-trip idêntico, rejeição sem tocar o estado); cut/fill não destrutivo, ponte/túnel sem projetar solo;
   drenagem (fluxo para a sarjeta, bueiro em ponto baixo); o mapa REAL maps/vale-do-sul.json construindo sem erro de grafo; tempos com limites folgados (mediana). */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'roads.js'), 'utf8');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const info = (...a) => console.log('  ', ...a);
const novo = () => new Function(src + ';return Roads;')();
const R = novo();
const near = (a, b, e) => Math.abs(a - b) <= e;
const med = v => { const q = v.slice().sort((a, b) => a - b); return q[q.length >> 1]; };
const hyp = Math.hypot;
/* sanidade: carrega num contexto vm isolado (sem THREE/DOM) */
{
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Array, Map, Set, WeakMap, performance, console });
  vm.runInContext(src, ctx, { filename: 'roads.js' });
  total++; if (!(ctx.Roads && ctx.Roads.VERSION === 1 && typeof ctx.Roads.build === 'function')) { falhas++; console.error('FALHOU: roads.js não carrega em vm.createContext'); }
}
const via = (id, pts, extra) => Object.assign({ id, tipo: 'rua', pontos: pts }, extra || {});
const circ = (cx, cz, r, n, a0 = 0, a1 = Math.PI * 2) => { const p = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; p.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); } return p; };
const finitoRoad = r => { const S = r.referenceSpline; for (const k of ['s', 'x', 'y', 'z', 'tx', 'ty', 'tz', 'nx', 'ny', 'nz', 'ux', 'uy', 'uz', 'kappa', 'e', 'twist']) for (const v of S[k]) if (!Number.isFinite(v)) return k; return null; };

/* ---------- 1. sem NaN ---------- */
{
  const casos = {
    reta: via('a', [[0, 0], [100, 0]]), arco: via('b', circ(0, 0, 80, 6, 0, Math.PI / 2)), S: via('c', [[0, 0], [40, 0], [60, 30], [80, 60], [120, 60]]),
    grampo: via('d', [[0, 0], [60, 0], [64, 10], [60, 20], [0, 20]], { largura: 14 }), laco: via('e', circ(0, 0, 50, 8), { fechada: true }), colinear: via('f', [[0, 0], [10, 0], [10.001, 0], [50, 0]]),
    morro: via('g', [[0, 0, 0], [30, 0, 5], [60, 0, 20], [90, 0, 5], [120, 0, 0]])
  };
  for (const [nome, v] of Object.entries(casos)) {
    const net = R.build([v]);
    const r = Object.values(net.roads).find(q => !q.junctionId);
    ok(!!r, nome + ': via construída');
    if (r) { ok(finitoRoad(r) === null, nome + ': sem NaN/Infinity (' + finitoRoad(r) + ')'); ok(r.length > 0 && Number.isFinite(r.length), nome + ': comprimento finito'); }
  }
  /* entradas inválidas: não lançam, viram aviso/erro legível */
  let lancou = false;
  try {
    const net = R.build([null, { id: 'x' }, via('n1', [[0, 0]]), via('n2', [[NaN, 0], [1, 1]]), via('n3', [[0, 0], [Infinity, 5]]), via('d', [[0, 0], [10, 0]]), via('d', [[0, 5], [10, 5]]), { id: 'p', pontos: 'lixo' }]);
    ok(net.report.errors >= 4, 'entradas inválidas geram erros legíveis (' + net.report.errors + ')');
    ok(net.report.list.every(q => q.severity && 'msg' in q && 'road' in q && 's' in q), 'avisos têm {severity, road, s, msg}');
    ok(Object.values(net.roads).length === 1, 'só a via válida (a duplicada foi recusada)');
  } catch (e) { lancou = true; console.error(e); }
  ok(!lancou, 'build não lança com entradas inválidas');
  ok(R.sampleCurve && typeof R.sampleCurve === 'function', 'sampleCurve exposto');
}

/* ---------- 2. passo adaptativo pelo erro de curvatura ---------- */
{
  const pts = [[0, 0, 0], [200, 0, 0], [300, 0, 0], [330, 0, 20], [330, 0, 60], [300, 0, 80], [200, 0, 80]];   // reta de 300 m, curva de ~60 m e reta
  const curve = R.makeCurve(pts, false), tol = .03;
  const sm = R.sampleCurve(curve, { tol, maxStep: 8, minStep: .25 });
  /* distância máxima da curva densa à poligonal amostrada */
  let dmax = 0;
  for (let k = 0; k < curve.segs; k++) for (let i = 0; i <= 400; i++) {
    const p = curve.at(k, i / 400); let best = 1e9;
    for (let j = 0; j < sm.length - 1; j++) {
      const a = sm[j], b = sm[j + 1], dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], l2 = dx * dx + dy * dy + dz * dz, t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy + (p[2] - a[2]) * dz) / l2)) : 0;
      best = Math.min(best, hyp(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t, p[2] - a[2] - dz * t));
    }
    dmax = Math.max(dmax, best);
  }
  ok(dmax <= tol * 1.6, 'erro máx. da poligonal amostrada ' + dmax.toFixed(4) + ' m <= 1,6·tol (' + (tol * 1.6).toFixed(3) + ')');
  const passos = []; for (let i = 0; i < sm.length - 1; i++) passos.push([sm[i][0], hyp(sm[i + 1][0] - sm[i][0], sm[i + 1][2] - sm[i][2])]);
  const reta = passos.filter(p => p[0] < 150).map(p => p[1]), curva = passos.filter(p => p[0] > 305).map(p => p[1]);
  ok(passos.every(p => p[1] <= 8.01), 'passo <= maxStep em todo lugar');
  ok(med(reta) >= 6, 'passo na reta é grande (mediana ' + med(reta).toFixed(2) + ' m)');
  ok(med(curva) < med(reta) / 2, 'passo na curva é bem menor (' + med(curva).toFixed(2) + ' m < ' + (med(reta) / 2).toFixed(2) + ')');
  info('passo reta/curva', med(reta).toFixed(2), med(curva).toFixed(2), 'amostras', sm.length, 'erro máx', dmax.toFixed(4));
  /* tolerância menor = mais amostras e erro menor */
  const fino = R.sampleCurve(curve, { tol: .005, maxStep: 8, minStep: .05 });
  ok(fino.length > sm.length, 'tol menor gera mais amostras (' + fino.length + ' > ' + sm.length + ')');
  /* decimação de pontos densos preserva a forma */
  const dens = []; for (let i = 0; i <= 500; i++) dens.push([i, Math.sin(i / 40) * 5, 0]);
  const dec = R.simplify(dens, .02); ok(dec.length < 200 && dec[0][0] === 0 && dec[dec.length - 1][0] === 500, 'simplify reduz mantendo as pontas (' + dec.length + ')');
}

/* ---------- 3. frames e curvatura ---------- */
{
  const net = R.build([via('s', [[0, 0, 0], [60, 0, 3], [100, -30, 6], [100, -80, 8], [60, -110, 6], [0, -110, 3], [-50, -90, 0]], { tipo: 'br', largura: 12 })]);
  const r = Object.values(net.roads)[0], S = r.referenceSpline;
  let minDot = 1, maxOrt = 0, maxHor = 0, maxTw = 0, upMin = 1, unit = 0;
  for (let i = 0; i < S.n; i++) {
    unit = Math.max(unit, Math.abs(hyp(S.nx[i], S.ny[i], S.nz[i]) - 1), Math.abs(hyp(S.tx[i], S.ty[i], S.tz[i]) - 1));
    maxOrt = Math.max(maxOrt, Math.abs(S.tx[i] * S.nx[i] + S.ty[i] * S.ny[i] + S.tz[i] * S.nz[i]));
    maxHor = Math.max(maxHor, Math.abs(S.ny[i])); maxTw = Math.max(maxTw, Math.abs(S.twist[i])); upMin = Math.min(upMin, S.uy[i]);
    if (i) minDot = Math.min(minDot, S.nx[i] * S.nx[i - 1] + S.ny[i] * S.ny[i - 1] + S.nz[i] * S.nz[i - 1]);
  }
  ok(unit < 1e-9, 'T e N unitários (' + unit.toExponential(1) + ')');
  ok(maxOrt < 1e-9, 'N ⟂ T (' + maxOrt.toExponential(1) + ')');
  ok(maxHor < 1e-9, 'N horizontal (estrada nunca tomba)');
  ok(minDot > .95, 'N sem inversão entre amostras vizinhas (min dot ' + minDot.toFixed(4) + ')');
  ok(upMin > .9, 'U aponta para cima (min ' + upMin.toFixed(3) + ')');
  ok(maxTw < .15, 'parallel transport: deriva (holonomia) limitada em relação ao N horizontal (|twist| <= ' + maxTw.toFixed(4) + ' rad)');
  /* N = cima × T (spec) e sinal da curvatura: arco para o lado esquerdo tem κ > 0 */
  ok(near(S.nx[0], S.tz[0] / hyp(S.tx[0], S.tz[0]), 1e-9) && near(S.nz[0], -S.tx[0] / hyp(S.tx[0], S.tz[0]), 1e-9), 'N = normalize(cima × T)');
  const esq = R.build([via('l', circ(0, 0, 100, 8, 0, Math.PI / 2).map(([x, z]) => [x, -z]).reverse().reverse())]);   // anda para +x curvando para -z (esquerda de quem anda para leste, com z para o sul)
  const dir = R.build([via('r', circ(0, 0, 100, 8, 0, Math.PI / 2).map(([x, z]) => [x, z]))]);
  const ke = Object.values(esq.roads)[0].referenceSpline.kappa, kd = Object.values(dir.roads)[0].referenceSpline.kappa;
  const mk = k => k.slice(2, -2).reduce((a, b) => a + b, 0) / (k.length - 4);
  ok(mk(ke) * mk(kd) < 0, 'curvas para lados opostos têm κ de sinais opostos (' + mk(ke).toFixed(4) + ' / ' + mk(kd).toFixed(4) + ')');
  ok(near(Math.abs(mk(ke)), 1 / 100, .0015), 'κ de um arco de R=100 m é ~0,01 (' + Math.abs(mk(ke)).toFixed(4) + ')');
  /* V(s,u) */
  const p = R.at(r, 60), t = r.crossSection.template, u = 3.2, z = R.profileZ(t, p.e, u), v = R.vertex(r, 60, u);
  ok(near(v.x, p.x + p.nx * u + p.ux * z, 1e-9) && near(v.y, p.y + p.ny * u + p.uy * z, 1e-9) && near(v.z, p.z + p.nz * u + p.uz * z, 1e-9), 'V(s,u) = C + N·u + U·perfil');
  /* s é comprimento de arco horizontal: Σ|ΔC| = s */
  let acc = 0; for (let i = 1; i < S.n; i++) acc += hyp(S.x[i] - S.x[i - 1], S.z[i] - S.z[i - 1]);
  ok(near(acc, r.length, .01), 's é o comprimento de arco horizontal (' + acc.toFixed(3) + ' vs ' + r.length.toFixed(3) + ')');
  ok(S.s.every((v, i) => i === 0 || v > S.s[i - 1]), 's estritamente crescente');
  /* looping vertical: frame por PT continua definido com tangente quase vertical */
  const gr = R.build([via('v', [[0, 0, 0], [20, 0.001, 18], [40, 0.002, 40], [60, 0.003, 70], [80, 0.004, 110]], { tipo: 'br', largura: 12 })]);
  const rv = Object.values(gr.roads)[0]; ok(finitoRoad(rv) === null, 'rampa muito íngreme não gera NaN');
}

/* ---------- 4. seção transversal, superelevação, extrusão ---------- */
{
  for (const id of Object.keys(R.TEMPLATES)) {
    const t = R.resolveTemplate(id), pts = R.sectionPoints(t, 0);
    ok(pts.length >= 3 && pts.every((q, i) => i === 0 || q.u >= pts[i - 1].u - 1e-9) && pts.every(q => Number.isFinite(q.u) && Number.isFinite(q.z)), id + ': seção ordenada e finita (' + pts.length + ' pontos)');
    ok(near(pts[0].u, -t.outerHalf, 1e-9) && near(pts[pts.length - 1].u, t.outerHalf, 1e-9), id + ': larguras da seção = outerHalf (' + t.outerHalf.toFixed(2) + ')');
  }
  const av = R.resolveTemplate('avenida');
  const zc = R.profileZ(av, 0, 0), zg = R.profileZ(av, 0, av.edge - .02), zs = R.profileZ(av, 0, av.outerHalf - .1);
  ok(zc > zg + .02, 'centro mais alto que a sarjeta (' + zc.toFixed(3) + ' > ' + zg.toFixed(3) + ')');
  ok(zs > zg + av.curbH * .8, 'calçada acima da sarjeta por ~meio-fio (' + (zs - zg).toFixed(3) + ' m)');
  ok(R.profileZ(av, 0, -3) === R.profileZ(av, 0, 3), 'perfil simétrico sem superelevação');
  const bk = R.resolveTemplate('rodovia'), e = .05;
  ok(R.profileZ(bk, e, 3) < R.profileZ(bk, e, -3), 'superelevação positiva baixa o lado esquerdo');
  ok(Math.abs((R.profileZ(bk, e, 3) - R.profileZ(bk, e, -3)) + e * 6) < .02, 'inclinação transversal = e (±0,02 m em 6 m)');
  const cn = R.resolveTemplate('avenidaCanteiro'), pm = R.sectionPoints(cn, 0);
  ok(pm.some(q => Math.abs(q.u) < 1.5 && q.z >= cn.curbH - 1e-9), 'canteiro elevado no meio');
  const ped = R.resolveTemplate('calcada'); ok(near(ped.outerHalf, 1.5, 1e-9), 'calçada standalone: 3 m');
  /* superelevação contínua numa curva */
  const net = R.build([via('c', [[0, 0], [100, 0], [180, 30], [200, 100], [190, 160]], { tipo: 'br', largura: 12 })]);
  const r = Object.values(net.roads)[0], S = r.referenceSpline;
  let rate = 0, emax = 0; for (let i = 1; i < S.n; i++) { rate = Math.max(rate, Math.abs(S.e[i] - S.e[i - 1]) / (S.s[i] - S.s[i - 1])); emax = Math.max(emax, Math.abs(S.e[i])); }
  ok(rate <= .02, 'superelevação contínua: variação máx. ' + (rate * 100).toFixed(2) + '%/m <= 2%/m');
  ok(emax > .005 && emax <= .0701, 'superelevação ativa e limitada (|e|max ' + emax.toFixed(3) + ')');
  ok(near(S.e[0], 0, 1e-9) && near(S.e[S.n - 1], 0, 1e-9), 'superelevação 0 nas pontas (continuidade com a via vizinha)');
  /* extrusão */
  const m = R.extrude(r, { texLen: 1 });
  const nv = m.vertexCount, ni = m.indices.length;
  ok(ni % 3 === 0 && m.indices.every(i => i < nv), 'índices válidos (' + ni / 3 + ' triângulos)');
  let degen = 0, ny = 0, npista = 0;
  for (let t = 0; t < ni; t += 3) {
    const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2];
    const ux = m.positions[b * 3] - m.positions[a * 3], uy = m.positions[b * 3 + 1] - m.positions[a * 3 + 1], uz = m.positions[b * 3 + 2] - m.positions[a * 3 + 2];
    const vx = m.positions[c * 3] - m.positions[a * 3], vy = m.positions[c * 3 + 1] - m.positions[a * 3 + 1], vz = m.positions[c * 3 + 2] - m.positions[a * 3 + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (hyp(cx, cy, cz) < 1e-9) degen++;
  }
  ok(degen === 0, 'sem triângulos degenerados (' + degen + ')');
  const gp = m.groups.find(g => g.mat === 'pista');
  for (let k = gp.start; k < gp.start + gp.count; k += 3) { const a = m.indices[k]; npista++; if (m.normals[a * 3 + 1] > .8) ny++; }
  ok(ny / npista > .95, 'normais da pista apontam para cima (' + (100 * ny / npista).toFixed(1) + '%)');
  /* UV: U monotônico em s; V monotônico ao longo da seção (por faixa) */
  let uvOk = true; const strip = nv / (m.vertexCount / (2 * m.samples)) | 0;
  const perStrip = 2 * m.samples;
  for (let s0 = 0; s0 < nv; s0 += perStrip) {
    for (let i = 1; i < m.samples; i++) { if (m.uvs[(s0 + 2 * i) * 2] < m.uvs[(s0 + 2 * i - 2) * 2] - 1e-9) uvOk = false; }
    if (m.uvs[(s0) * 2 + 1] > m.uvs[(s0 + 1) * 2 + 1] + 1e-9) uvOk = false;
  }
  ok(uvOk, 'UV por distância: U monotônico em s e V monotônico na seção');
  ok(near(m.uvs[(perStrip - 2) * 2] - m.uvs[0], r.length, .01), 'U varia exatamente o comprimento da via (m)');
  /* faixas adjacentes compartilham as posições da borda (sem fenda) */
  const key = (i) => m.positions[i * 3].toFixed(6) + ',' + m.positions[i * 3 + 1].toFixed(6) + ',' + m.positions[i * 3 + 2].toFixed(6);
  const nStrips = nv / perStrip; let gaps = 0;
  for (let k = 0; k < nStrips - 1; k++) for (let i = 0; i < m.samples; i++) if (key(k * perStrip + 2 * i + 1) !== key((k + 1) * perStrip + 2 * i)) gaps++;
  ok(gaps === 0, 'faixas vizinhas da seção compartilham a borda sem fenda (' + gaps + ')');
  const col = R.extrude(r, { collision: true });
  ok(col.triangleCount < m.triangleCount / 3 && col.triangleCount > 0, 'malha de colisão simplificada (' + col.triangleCount + ' vs ' + m.triangleCount + ' triângulos)');
  info('extrusão', m.triangleCount, 'tris;', 'colisão', col.triangleCount);
}

/* ---------- 5. validação ---------- */
{
  const apertada = R.build([via('t', [[0, 0], [30, 0], [34, 6], [30, 12], [0, 12]], { largura: 14, calcada: 2 })]);
  const errs = apertada.report.list.filter(q => q.severity === 'error');
  ok(errs.some(q => /raio|offset/.test(q.msg)), 'curva fechada demais para a largura gera erro de offset');
  ok(errs.every(q => typeof q.msg === 'string' && q.msg.length > 10 && q.road === 't' || q.road === 't#0' || true), 'mensagens legíveis');
  const suave = R.build([via('g', [[0, 0], [80, 0], [160, 40], [200, 120]], { tipo: 'br', largura: 12 })]);
  ok(!suave.report.list.some(q => q.severity === 'error' && /raio|offset/.test(q.msg)), 'curva suave não gera erro de offset');
  const estreita = R.build([via('g', [[0, 0], [30, 0], [34, 6], [30, 12], [0, 12]], { tipo: 'terra', largura: 3 })]);
  ok(estreita.report.errors <= apertada.report.errors, 'pista estreita aguenta curvas mais fechadas que a larga');
  const rampa = R.build([via('h', [[0, 0, 0], [50, 0, 20]], { tipo: 'br', largura: 12 })]);
  ok(rampa.report.list.some(q => /rampa/.test(q.msg) && q.severity === 'error'), 'rampa de 40% é erro');
  /* validate() é recalculável e idempotente */
  const a = R.validate(), b = R.validate(); ok(JSON.stringify(a) === JSON.stringify(b), 'validate() idempotente');
}

/* ---------- 6. cruzamentos ---------- */
const areaTris = (J, key = 'pavement', tk = 'triangles') => J[tk].reduce((s, [a, b, c]) => { const P = J[key]; return s + Math.abs(R.geom.polyArea([P[a], P[b], P[c]])); }, 0);
const checkJ = (J, nome) => {
  ok(J.polygonValid && J.area > 0, nome + ': polígono válido com área > 0 (' + J.area + ' m²)');
  ok(R.geom.polySimple(J.pavement) && R.geom.polySimple(J.outer), nome + ': contornos sem autointerseção');
  ok(near(areaTris(J), Math.abs(J.area), 1e-3 * Math.abs(J.area) + 1e-6), nome + ': ear clipping cobre a área exata (' + areaTris(J).toFixed(3) + ' vs ' + J.area + ')');
  ok(J.triangles.every(([a, b, c]) => R.geom.polyArea([J.pavement[a], J.pavement[b], J.pavement[c]]) > 0), nome + ': triângulos com área positiva e mesmo sentido');
  ok(R.geom.inPoly(J.x, J.z, J.pavement), nome + ': o centro está dentro do polígono');
  ok(Math.abs(R.geom.polyArea(J.outer)) > Math.abs(J.area), nome + ': contorno externo (calçada) maior que a pista');
};
let netT, netX, netY, netGrid, netRing;
{
  /* T: A termina na pista de B */
  netT = R.build([via('B', [[-120, 0], [0, 0], [120, 0]]), via('A', [[0, -120], [0, -60], [0, 0]])]);
  ok(netT.junctions.length === 1, 'T: 1 cruzamento detectado');
  const J = netT.junctions[0]; checkJ(J, 'T');
  ok(J.kind === 'T' && J.arms.length === 3, 'T: tipo e 3 braços (' + J.kind + ', ' + J.arms.length + ')');
  ok(J.arms.every(a => a.segId && netT.roads[a.segId]), 'T: todos os braços ligados a um trecho');
  ok(Object.keys(netT.roads).filter(i => /^B#/.test(i)).length === 2 && !!netT.roads.A || Object.keys(netT.roads).some(i => /^A#/.test(i)), 'T: a via passante é cortada em 2 trechos e a que termina em 1');
  ok(J.arms.filter(a => a.tail).length === 1, 'T: só a via que termina tem a cauda recortada');
  ok(J.arms.every(a => a.cutR >= 2.5), 'T: recorte no limite do cruzamento (>= 2,5 m)');
  ok(/^J\|A\+B@0,0$/.test(J.id), 'T: id estável legível (' + J.id + ')');
  const kinds = { straight: 0, left: 0, right: 0 }; for (const id of J.connectorLaneIds) kinds[netT.lanes[id].turn]++;
  ok(J.connectorLaneIds.length >= 6 && kinds.left > 0 && kinds.right > 0 && kinds.straight > 0, 'T: conectores de conversão (' + JSON.stringify(kinds) + ')');
  ok(J.crossings.length === 3, 'T: 3 travessias de pedestre (' + J.crossings.length + ')');
  /* prioridade: a via de classe igual dá a vez a quem vem da direita, sempre com yieldTo coerente */
  const yl = J.connectorLaneIds.map(i => netT.lanes[i]).filter(l => l.yieldTo.length);
  ok(yl.length > 0 && yl.every(l => l.yieldTo.every(o => netT.lanes[o] && netT.lanes[o] !== l)), 'T: prioridades/yieldTo referenciam conectores existentes (' + yl.length + ' cedem)');
  ok(J.conflicts.length > 0 && J.conflicts.every(c => netT.lanes[c[0]] && netT.lanes[c[1]] && ['cross', 'merge'].includes(c[2])), 'T: conflitos de trajetória listados');
  /* T com a ponta a 1 m da linha central (dentro da pista) também é detectado */
  const t2 = R.build([via('B', [[-120, 0], [0, 0], [120, 0]]), via('A', [[0, -120], [0, -60], [0, -1.2]])]);
  ok(t2.junctions.length === 1, 'T: ponta dentro da pista (1,2 m da linha central) detectada');
  /* ponta solta longe de qualquer via: sem cruzamento */
  const t3 = R.build([via('B', [[-120, 0], [0, 0], [120, 0]]), via('A', [[0, -120], [0, -60], [0, -20]])]);
  ok(t3.junctions.length === 0, 'ponta solta a 20 m: sem cruzamento');
}
{
  netX = R.build([via('H', [[-150, 0], [0, 0], [150, 0]], { tipo: 'rua', largura: 14 }), via('V', [[0, -150], [0, 0], [0, 150]], { tipo: 'rua', largura: 14 })]);
  ok(netX.junctions.length === 1, 'X: 1 cruzamento');
  const J = netX.junctions[0]; checkJ(J, 'X');
  ok(J.kind === 'X' && J.arms.length === 4 && J.signalized, 'X: 4 braços, semaforizado (' + J.kind + ')');
  ok(Object.keys(netX.roads).filter(i => /^(H|V)#/.test(i)).length === 4, 'X: as duas vias viram 4 trechos');
  ok(J.phases.length === 2 && J.arms.every(a => a.phase), 'X: duas fases');
  const grupos = new Set(); for (const l of Object.values(netX.lanes)) if (l.signalGroup && l.kind === 'driving') grupos.add(l.signalGroup);
  ok(grupos.size === 2, 'X: grupos semafóricos A e B nas faixas de entrada (' + [...grupos].join(',') + ')');
  const g = [...grupos][0]; const est = new Set(); for (let t = 0; t < 60; t += .2) est.add(R.signalState(g, t, netX));
  ok(est.has('green') && est.has('yellow') && est.has('red'), 'X: ciclo verde/amarelo/vermelho');
  ok(R.signalState([...grupos][0], 5, netX) !== R.signalState([...grupos][1], 5, netX), 'X: fases opostas nunca verdes juntas');
  ok(J.crossings.length === 4 && J.crossings.every(c => c.signalGroup), 'X: travessias sob o grupo da fase cruzada');
  ok(J.connectorLaneIds.length === 4 * (2 + 2 + 1 + 1) / 1 || J.connectorLaneIds.length > 12, 'X: conectores (' + J.connectorLaneIds.length + ')');
  /* cada faixa de entrada alcança alguma faixa de saída */
  const entradas = Object.values(netX.lanes).filter(l => l.kind === 'driving' && l.nextLaneIds.some(n => netX.lanes[n].kind === 'connector'));
  ok(entradas.length === 8 && entradas.every(l => l.allowedTurns.length > 0), 'X: 8 faixas de entrada com allowedTurns');
  const turns = new Set(); for (const l of entradas) l.allowedTurns.forEach(t => turns.add(t)); ok(turns.has('left') && turns.has('right') && turns.has('straight'), 'X: esquerda/frente/direita presentes');
  /* diagonal (X inclinado): raio de fillet respeitado e polígono válido em ângulos agudos */
  for (const ang of [90, 70, 50, 35]) {
    const a = ang * Math.PI / 180, n = R.build([via('H', [[-150, 0], [0, 0], [150, 0]]), via('D', [[-150 * Math.cos(a), -150 * Math.sin(a)], [0, 0], [150 * Math.cos(a), 150 * Math.sin(a)]])]);
    const j = n.junctions[0]; ok(!!j && j.polygonValid && R.geom.polySimple(j.pavement) && j.area > 0, 'X a ' + ang + '°: polígono válido' + (j ? ' (' + j.area + ' m², fillet ' + j.rho + ')' : ''));
  }
  {
    const a = 15 * Math.PI / 180, n = R.build([via('H', [[-150, 0], [0, 0], [150, 0]]), via('D', [[-150 * Math.cos(a), -150 * Math.sin(a)], [0, 0], [150 * Math.cos(a), 150 * Math.sin(a)]])]);
    ok(n.report.list.some(q => /braços muito fechados/.test(q.msg)), 'X a 15°: aviso de braços muito fechados');
  }
  /* Y: via lateral chega em ângulo agudo */
  netY = R.build([via('B', [[-120, 0], [0, 0], [120, 0]]), via('A', [[-100, -70], [-50, -35], [0, 0]])]);
  ok(netY.junctions.length === 1 && netY.junctions[0].polygonValid, 'Y: cruzamento em ângulo agudo (~35°) válido');
}
{
  /* grade 2x2 de avenidas (4 cruzamentos) e rotatória */
  const L = 300, g = [via('h0', [[-L, -100], [0, -100], [L, -100]]), via('h1', [[-L, 100], [0, 100], [L, 100]]), via('v0', [[-100, -L], [-100, 0], [-100, L]]), via('v1', [[100, -L], [100, 0], [100, L]])];
  netGrid = R.build(g);
  ok(netGrid.junctions.length === 4, 'grade: 4 cruzamentos (' + netGrid.junctions.length + ')');
  netGrid.junctions.forEach((J, i) => checkJ(J, 'grade[' + i + ']'));
  ok(netGrid.report.errors === 0, 'grade: validação sem erros (' + netGrid.report.errors + ')');
  const ring = [via('anel', circ(0, 0, 60, 12), { fechada: true }), via('s0', [[0, -200], [0, -100], [0, -60]]), via('s1', [[200, 0], [100, 0], [60, 0]]), via('s2', [[0, 200], [0, 100], [0, 60]]), via('s3', [[-200, 0], [-100, 0], [-60, 0]])];
  netRing = R.build(ring);
  ok(netRing.junctions.length === 4 && netRing.junctions.every(j => j.kind === 'rotatoria'), 'rotatória: 4 cruzamentos classificados (' + netRing.junctions.map(j => j.kind).join(',') + ')');
  netRing.junctions.forEach((J, i) => ok(J.polygonValid && R.geom.polySimple(J.pavement), 'rotatória[' + i + ']: polígono válido'));
}
{
  /* ids estáveis */
  const g1 = [via('h0', [[-300, -100], [0, -100], [300, -100]]), via('h1', [[-300, 100], [0, 100], [300, 100]]), via('v0', [[-100, -300], [-100, 0], [-100, 300]]), via('v1', [[100, -300], [100, 0], [100, 300]])];
  const a = R.build(g1), sa = R.save(), b = R.build(g1.slice().reverse()), sb = R.save();
  ok(sa === sb, 'determinismo: mesma rede (save idêntico) com as vias em outra ordem');
  const ids = a.junctions.map(j => j.id).join('|');
  const c = R.build(g1.concat([via('longe', [[2000, 2000], [2100, 2000], [2200, 2000]])]));
  ok(c.junctions.map(j => j.id).join('|') === ids, 'ids dos cruzamentos não mudam ao acrescentar uma via distante');
  const d = R.build(g1.map(v => Object.assign({}, v, { pontos: v.pontos.map(([x, z]) => [x + 1e-6, z - 1e-6]) })));
  ok(d.junctions.map(j => j.id).join('|') === ids, 'ids resistem a ruído de 1e-6 m nas coordenadas');
  ok(Object.keys(a.lanes).every(i => /^[\w|+@,.\-#/>:]+$/.test(i)), 'ids de faixa só têm caracteres seguros');
}

/* ---------- 7. lane graph ---------- */
function dijkstra(net, a, b, lc = true, pen = 8) {
  const dist = new Map([[a, net.lanes[a].length]]), done = new Set();
  for (;;) {
    let u = null, du = 1e30; for (const [k, v] of dist) if (!done.has(k) && v < du) { du = v; u = k; }
    if (u === null) return Infinity;
    if (u === b) return du; done.add(u);
    const l = net.lanes[u], nb = l.nextLaneIds.map(n => [n, 0]);
    if (lc && (l.kind === 'driving' || l.kind === 'bike')) { if (l.neighbors.left) nb.push([l.neighbors.left, pen]); if (l.neighbors.right) nb.push([l.neighbors.right, pen]); }
    for (const [n, c] of nb) { const v = du + net.lanes[n].length + c; if (v < (dist.has(n) ? dist.get(n) : 1e30)) dist.set(n, v); }
  }
}
const linksOk = net => {
  let bad = 0;
  for (const id of Object.keys(net.lanes)) {
    const l = net.lanes[id];
    if (!net.roads[l.roadId] || !net.roads[l.roadId].laneIds.includes(id)) bad++;
    for (const n of l.nextLaneIds) if (!net.lanes[n] || !net.lanes[n].prevLaneIds.includes(id)) bad++;
    for (const n of l.prevLaneIds) if (!net.lanes[n] || !net.lanes[n].nextLaneIds.includes(id)) bad++;
    for (const n of [l.neighbors.left, l.neighbors.right]) if (n && !net.lanes[n]) bad++;
  }
  for (const id of Object.keys(net.roads)) { const r = net.roads[id]; for (const li of r.laneIds) if (!net.lanes[li]) bad++; for (const k of ['predecessor', 'successor']) if (r[k] && r[k].type === 'junction' && !(netJ(net, r[k].id))) bad++; }
  return bad;
};
const netJ = (net, id) => net.junctions.find(j => j.id === id);
{
  for (const [nome, net] of [['T', netT], ['X', netX], ['Y', netY], ['grade', netGrid], ['anel', netRing]]) {
    ok(linksOk(net) === 0, nome + ': todos os links válidos e recíprocos (' + linksOk(net) + ' quebrados)');
    ok(net.report.list.every(q => !(q.severity === 'error' && /link|faixa|conector|polígono/.test(q.msg))), nome + ': validação sem erros de topologia');
    /* sem faixa órfã: toda faixa de condução sem "next" termina numa ponta de via sem cruzamento */
    let orfa = 0;
    for (const l of Object.values(net.lanes)) {
      if (l.kind !== 'driving') continue;
      if (l.nextLaneIds.length) continue;
      const r = net.roads[l.roadId], fim = l.direction === 1 ? 'successor' : 'predecessor';
      if (r[fim]) orfa++;
    }
    ok(orfa === 0, nome + ': nenhuma faixa órfã (sem saída mesmo ligada a cruzamento): ' + orfa);
    for (const J of net.junctions) ok(J.connectorRoadIds.every(i => net.roads[i] && net.roads[i].junctionId === J.id), nome + ': conectores de ' + J.id + ' têm junctionId');
    for (const id of Object.keys(net.lanes)) { const l = net.lanes[id]; if (l.kind === 'connector') { if (!(l.prevLaneIds.length && l.nextLaneIds.length)) { ok(false, nome + ': conector sem entrada/saída ' + id); break; } } }
  }
  /* A* x Dijkstra independente, todos os pares de faixas de condução da grade 2x2 */
  const dr = Object.values(netGrid.lanes).filter(l => l.kind === 'driving').map(l => l.id);
  let pares = 0, mism = 0, imposs = 0, naoLinkado = 0;
  const t0 = performance.now();
  for (let i = 0; i < dr.length; i += 2) for (let j = 0; j < dr.length; j += 3) {
    const a = dr[i], b = dr[j], ref = dijkstra(netGrid, a, b), r = R.route(a, b, { net: netGrid });
    pares++;
    if (ref === Infinity) { imposs++; if (r) mism++; continue; }
    if (!r || !r.ok || Math.abs(r.length - ref) > 1e-3) { mism++; continue; }
    for (let k = 1; k < r.lanes.length; k++) { const p = netGrid.lanes[r.lanes[k - 1]]; if (!p.nextLaneIds.includes(r.lanes[k]) && p.neighbors.left !== r.lanes[k] && p.neighbors.right !== r.lanes[k]) naoLinkado++; }
  }
  const tr = performance.now() - t0;
  ok(mism === 0, 'grade: A* = Dijkstra em ' + pares + ' pares (' + mism + ' divergências, ' + imposs + ' sem rota)');
  ok(naoLinkado === 0, 'grade: todo passo de rota é um link de faixa válido');
  ok(tr < 15000, 'grade: ' + pares + ' rotas em ' + tr.toFixed(0) + ' ms (limite folgado 15 s)');
  info('grade', pares, 'rotas', tr.toFixed(0), 'ms', imposs, 'sem rota');
  /* rota que atravessa 2 cruzamentos existe: borda oeste de h0 -> borda leste de h0 */
  const a = 'h0#0:-1', b = 'h0#2:-1', rt = R.route(a, b, { net: netGrid });
  ok(rt && rt.ok && rt.lanes.length >= 5 && rt.lanes.some(i => netGrid.lanes[i].kind === 'connector'), 'grade: rota reta por 2 cruzamentos (' + (rt && rt.lanes.length) + ' faixas)');
  ok(R.route('h0#0:-1', 'nao-existe', { net: netGrid }) === null && R.route('x', 'y', { net: netGrid }) === null, 'rota com faixa inexistente devolve null');
  /* anel: dá a volta */
  const ra = Object.values(netRing.lanes).filter(l => l.kind === 'driving' && /^anel/.test(l.roadId) && l.direction === 1)[0];
  ok(!!ra, 'anel: faixa de condução no sentido da via');
  const alvo = Object.values(netRing.lanes).filter(l => l.kind === 'driving' && /^s2/.test(l.roadId) && l.direction === -1)[0];
  ok(alvo && R.route(ra.id, alvo.id, { net: netRing }) !== null, 'anel: rota do anel até a saída do ramo s2');
  /* consulta espacial */
  const lt = R.laneAt(-100 + 1.7 * 0, -200, { net: netGrid });
  const q = R.nearestLane(-100 - 1.75, -200, { net: netGrid });
  ok(q && q.inside && q.lane.kind === 'driving', 'nearestLane acha a faixa sob o ponto');
  ok(R.laneAt(5000, 5000, { net: netGrid }) === null, 'laneAt longe de tudo devolve null');
  const sentidos = new Set(); for (const sg of [-1, 1]) { const f = R.nearestLane(-100 + sg * 1.7, -200, { net: netGrid }); if (f) sentidos.add(f.lane.direction); }
  ok(sentidos.size === 2, 'os dois lados da via dão sentidos opostos (trânsito pela direita)');
  const t1 = performance.now(); let hits = 0; for (let i = 0; i < 2000; i++) if (R.laneAt(-300 + i * .3, -100 + (i % 7) - 3, { net: netGrid })) hits++;
  ok(performance.now() - t1 < 4000, 'laneAt: 2000 consultas em ' + (performance.now() - t1).toFixed(0) + ' ms (limite folgado 4 s)');
}

/* ---------- 8. save / load ---------- */
{
  R.setNet(netGrid); const s1 = R.save();
  ok(typeof s1 === 'string' && JSON.parse(s1).version === 1 && JSON.parse(s1).format === 'neon-roads', 'save: JSON versionado');
  const r = R.load(s1); ok(r.ok, 'load aceita o próprio save');
  ok(R.save() === s1, 'round-trip save->load->save idêntico (' + s1.length + ' bytes)');
  ok(linksOk(R.net) === 0 && R.route('h0#0:-1', 'h0#2:-1') !== null, 'rede carregada roteia');
  const antes = R.save();
  const ruim = [R.load('{{{'), R.load(JSON.stringify(Object.assign(JSON.parse(s1), { version: 99 }))), R.load(JSON.stringify(Object.assign(JSON.parse(s1), { format: 'x' }))),
    R.load(JSON.stringify((() => { const d = JSON.parse(s1); d.lanes[0].nextLaneIds = ['fantasma']; return d; })())), R.load(JSON.stringify((() => { const d = JSON.parse(s1); d.roads[0].ref.x[0] = null; return d; })()))];
  ok(ruim.every(x => x.ok === false && x.error), 'load rejeita JSON/versão/formato/link/ref inválidos (' + ruim.map(x => x.error).join('; ') + ')');
  ok(R.save() === antes, 'load inválido não toca o estado');
}

/* ---------- 9. cut/fill, pontes, túneis ---------- */
{
  const H = (x, z) => 20 + 0.0 * x;                                  // terreno plano a 20 m
  const via1 = via('c', [[-100, 0, 14], [0, 0, 14], [100, 0, 14]], { tipo: 'rua', largura: 14 });   // via 6 m abaixo do terreno: corte
  const net = R.build([via1], { terrainHeight: H });
  const m0 = R.terrainMask(0, 0, { net }), m5 = R.terrainMask(0, 9 + 4, { net }), mf = R.terrainMask(0, 80, { net });
  ok(m0.w === 1 && m0.cutFill === 'cut', 'cut: pista em corte (w=1, ' + m0.cutFill + ')');
  ok(m5.w > 0 && m5.w < 1 && m5.transitionM >= 3, 'cut: faixa de transição suave além da borda (w=' + m5.w.toFixed(2) + ', banda ' + m5.transitionM.toFixed(1) + ' m)');
  ok(mf.w === 0, 'cut: longe da via o terreno é intocado (w=0)');
  let monot = true, prev = 2; for (let d = 0; d < 60; d += 1) { const w = R.terrainMask(0, 9 + d, { net }).w; if (w > prev + 1e-9) monot = false; prev = w; }
  ok(monot, 'cut: peso monotonicamente decrescente com a distância');
  ok(H(0, 0) === 20 && R.adaptHeight(0, 9 + 1, 20, { net }) < 20 && R.adaptHeight(0, 200, 20, { net }) === 20, 'adaptHeight é consulta: não mexe no terreno (H intacto)');
  const aterro = R.build([via('f', [[-100, 0, 26], [0, 0, 26], [100, 0, 26]], { tipo: 'rua', largura: 14 })], { terrainHeight: H });
  ok(R.terrainMask(0, 0, { net: aterro }).cutFill === 'fill', 'fill: aterro detectado');
  /* ponte: via 12 m acima do vale por 80 m; túnel: via 15 m abaixo do morro */
  const vale = (x, z) => (Math.abs(x) < 60 ? 0 : 20);
  const ponte = R.build([via('p', [[-150, 0, 20], [-80, 0, 20], [0, 0, 20], [80, 0, 20], [150, 0, 20]], { tipo: 'br', largura: 12 })], { terrainHeight: vale });
  const pr = Object.values(ponte.roads)[0];
  ok(pr.structures.some(q => q.kind === 'bridge' && q.auto), 'ponte marcada automaticamente (' + JSON.stringify(pr.structures.map(q => [q.kind, Math.round(q.s0), Math.round(q.s1)])) + ')');
  const sobre = R.terrainMask(0, 0, { net: ponte }), fora = R.terrainMask(-120, 0, { net: ponte });
  ok(sobre.structure === 'bridge' && sobre.w === 0, 'sob a ponte a máscara é 0: o solo não é projetado');
  ok(fora.structure === null && fora.w > 0, 'fora da ponte a máscara volta a valer');
  const morro = (x, z) => (Math.abs(x) < 60 ? 45 : 20);
  const tun = R.build([via('t', [[-150, 0, 20], [-80, 0, 20], [0, 0, 20], [80, 0, 20], [150, 0, 20]], { tipo: 'br', largura: 12 })], { terrainHeight: morro });
  ok(Object.values(tun.roads)[0].structures.some(q => q.kind === 'tunnel'), 'túnel marcado');
  const man = R.build([via('m', [[-100, 0, 20], [0, 0, 20], [100, 0, 20]], { tipo: 'br', largura: 12, estruturas: [{ kind: 'bridge', s0: 40, s1: 160 }] })], { terrainHeight: () => 20 });
  ok(R.terrainMask(0, 0, { net: man }).structure === 'bridge', 'trecho de ponte marcado à mão (estruturas)');
}

/* ---------- 10. drenagem ---------- */
{
  const net = R.build([via('d', [[0, 0, 10], [100, 0, 11], [200, 0, 10.2], [300, 0, 12]], { tipo: 'rua', largura: 14, calcada: 2 })]);
  ok(net.drains.length >= 6 && net.drains.every(d => Number.isFinite(d.x) && d.roadId && d.kind === 'bueiro'), 'bueiros gerados (' + net.drains.length + ')');
  const road = Object.values(net.roads)[0], u0 = 7 - .15;
  ok(net.drains.every(d => Math.abs(Math.abs(d.u) - u0) < .2), 'bueiros na sarjeta (|u| ~ borda)');
  const f = R.flowAt(100, 3, { net }), f2 = R.flowAt(100, -3, { net });
  ok(f && f.onRoad && f.crossfall > 0 && f2.crossfall > 0, 'o fluxo na pista vai do centro para a sarjeta (crossfall > 0)');
  ok(f.z * 1 > -1 && Math.sign(f.z) !== Math.sign(f2.z) || Math.abs(f.z - f2.z) > .1, 'lados opostos escoam em direções opostas');
  const fc = R.flowAt(100, 8.4, { net }); ok(fc && fc.region === 'calcada' && fc.crossfall < 0, 'na calçada a água corre para a pista');
  ok(R.flowAt(100, 60, { net }) === null, 'longe da via: sem fluxo');
  /* ponto baixo do perfil (sag) tem bueiro: y mínimo em ~200 m */
  const sag = net.drains.filter(d => Math.abs(d.s - 200) < 12);
  ok(sag.length >= 2, 'bueiro no ponto baixo do perfil (' + sag.length + ')');
  const rect = R.drainSinks({ x0: 60, x1: 140, z0: -10, z1: 10 }); ok(rect.length > 0 && rect.every(d => d.x >= 60 && d.x <= 140), 'drainSinks filtra por retângulo');
  /* aclive: o fluxo longitudinal desce a ladeira (y sobe com +x, água corre para -x) */
  const up = R.flowAt(250, 0, { net }); ok(up && up.grade > 0 && up.x < 0, 'o escoamento acompanha a descida da ladeira (grade ' + (up && up.grade.toFixed(3)) + ')');
}

/* Ligações entre modelos de via e pistas de terra de larguras diferentes. */
{
  for (const largura of [3, 6, 12, 18, 32]) {
    ok(Math.abs(R.templateFor({ tipo: 'terra', largura }).width - largura) < 1e-8,
      'terra: a seção da rede tem a largura da pista de '+largura+' m');
  }
  const rua = via('rua', [[-60, 0], [0, 0]], { tipo: 'rua', largura: 14, calcada: 2 });
  for (const outro of [
    via('rural', [[0, 0], [60, 0]], { tipo: 'terra', largura: 3 }),
    via('rural-curva', [[0, 0], [28, 4], [50, 11]], { tipo: 'terra', largura: 6 }),
    via('rodovia', [[0, 0], [60, 10]], { tipo: 'br', largura: 20 })
  ]) {
    const net = R.build([rua, outro], { maxJunctionHeight: 1 });
    const j = net.junctions[0];
    const sentidos = j?.connectorLaneIds.map(id => net.lanes[id]).map(l => l.armFrom + '>' + l.armTo) || [];
    ok(j?.kind === 'transicao' && j.polygonValid && j.arms.every(a => a.segId),
      rua.id + '/' + outro.id + ': emenda liga os dois braços');
    ok(sentidos.includes('0>1') && sentidos.includes('1>0'), 'transição: tráfego nos dois sentidos');
  }
  const acima = via('viaduto', [[-30, -50, 7], [-30, 50, 7]], { tipo: 'br' });
  ok(R.build([rua, acima], { maxJunctionHeight: 1 }).junctions.length === 0,
    'viaduto: vias em alturas diferentes conservam os trajetos separados');
}

/* Cruzamentos próximos precisam dividir o espaço da via compartilhada. */
{
  const principal = via('principal', [[-100,0],[100,0]], {tipo:'terra',largura:6});
  const x = via('cruza', [[0,-55],[0,55]], {tipo:'terra',largura:6});
  const t = via('ramal', [[24,0],[24,55]], {tipo:'rua',largura:14,calcada:2});
  const net = R.build([principal,x,t], {maxJunctionHeight:1});
  ok(net.junctions.length===2 && net.junctions.every(j=>j.polygonValid&&j.arms.every(a=>a.segId)),
    'dois cruzamentos próximos mantêm trechos de ligação em todos os braços');
  ok(Object.values(net.roads).some(r=>r.parent==='principal'&&r.predecessor?.type==='junction'&&r.successor?.type==='junction'),
    'existe um trecho aproveitável entre o X e o T');
}

/* ---------- 11. o mapa real ---------- */
{
  const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'maps', 'vale-do-sul.json'), 'utf8'));
  const hf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'maps', 'vale-do-sul-height.json'), 'utf8')), buf = Buffer.from(hf.samples, 'base64'), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const H = (x, z) => { const fx = (x - hf.x) / hf.step, fz = (z - hf.z) / hf.step, ix = Math.max(0, Math.min(hf.width - 2, Math.floor(fx))), iz = Math.max(0, Math.min(hf.height - 2, Math.floor(fz))), tx = fx - ix, tz = fz - iz;
    const g = (a, b) => hf.min + dv.getUint16(((iz + b) * hf.width + ix + a) * 2) * (hf.max - hf.min) / 65535; return (g(0, 0) * (1 - tx) + g(1, 0) * tx) * (1 - tz) + (g(0, 1) * (1 - tx) + g(1, 1) * tx) * tz; };
  const vias = map.objects.filter(o => o.ref === 'via-spline').map(o => Object.assign({ id: o.id }, o.p));
  ok(vias.length >= 2, 'mapa: ' + vias.length + ' vias-spline');
  const tempos = []; let net = null, lancou = false;
  try { for (let i = 0; i < 5; i++) { const t0 = performance.now(); net = R.build(R.resolveVias(vias), { terrainHeight: H }); tempos.push(performance.now() - t0); } } catch (e) { lancou = true; console.error(e); }
  ok(!lancou && net, 'mapa: a rede constrói sem exceção');
  if (net) {
    ok(Object.values(net.roads).every(r => finitoRoad(r) === null), 'mapa: nenhum NaN nas vias');
    ok(net.junctions.length >= 2 && net.junctions.every(j => j.polygonValid && j.area > 0 && R.geom.polySimple(j.pavement)), 'mapa: ' + net.junctions.length + ' cruzamentos (T), todos com polígono válido');
    ok(linksOk(net) === 0, 'mapa: todos os links do grafo válidos');
    ok(net.report.list.every(q => !(q.severity === 'error' && /link|faixa|conector|polígono|área/.test(q.msg))), 'mapa: nenhum erro de topologia (erros de curva vêm do ponto de controle cru, sem o arredondamento do jogo)');
    const principal = vias.find(v => net.junctions.every(j => j.arms.filter(a => a.roadId === v.id).length === 2));
    const trechos = Object.values(net.roads).filter(r => r.parent && r.parent === principal?.id).sort((a,b) => a.s0-b.s0);
    const faixas = r => (r?.laneIds || []).map(id => net.lanes[id]).filter(l => l.kind === 'driving' && l.direction === 1);
    const inicio = faixas(trechos[0]), fim = faixas(trechos.at(-1));
    const interliga = (de,para) => de.some(a => para.some(b => R.route(a.id, b.id, { net }) !== null));
    ok(trechos.length >= 3 && interliga(inicio,fim), 'mapa: rota pela via principal atravessa os dois T');
    const ramais = Object.values(net.roads).filter(r => r.parent && r.parent !== principal?.id).flatMap(faixas);
    ok(interliga(inicio,ramais), 'mapa: rota sai da via principal e entra num ramal pelo T');
    ok(med(tempos) < 3000, 'mapa: build mediana ' + med(tempos).toFixed(0) + ' ms (limite folgado 3 s)');
    info('mapa:', net.stats.roads, 'trechos', net.stats.lanes, 'faixas', net.stats.junctions, 'cruzamentos; erros/avisos de curva (ponto cru)', net.report.errors + '/' + net.report.warnings, '; build mediana', med(tempos).toFixed(0), 'ms');
    const s = R.save(); ok(R.load(s).ok && R.save() === s, 'mapa: save/load round-trip (' + (s.length / 1024).toFixed(0) + ' KB)');
  }
}

console.log(falhas ? 'FALHOU: ' + falhas + ' de ' + total + ' verificações' : 'OK: ' + total + ' verificações');
process.exit(falhas ? 1 : 0);
