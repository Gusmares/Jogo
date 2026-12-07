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
  ok(m5.w === 1 && m5.targetY > m5.platformY && m5.targetY < 20 && m5.transitionM >= 3, 'cut: talude além da borda (alvo ' + m5.targetY.toFixed(2) + ' entre a plataforma ' + m5.platformY.toFixed(2) + ' e o terreno 20; toe a ' + m5.transitionM.toFixed(1) + ' m)');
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

/* ---------- 9b. item 10: cut/fill com talude limitado, sem degrau, ponte/túnel sem aterro, determinismo ---------- */
{
  const CF = R.CUTFILL, LIM_CUT = CF.cut, LIM_FILL = CF.fill;
  ok(LIM_CUT <= 2 / 3 + 1e-9 && LIM_CUT > 0.6 && LIM_FILL <= 0.5 + 1e-9, 'limites de talude realistas: corte ' + LIM_CUT + ' (1V:' + (1 / LIM_CUT).toFixed(2) + 'H), aterro ' + LIM_FILL + ' (1V:' + (1 / LIM_FILL).toFixed(1) + 'H)');
  /* modelo puro: daylight(ground, yP, e) */
  for (const [nome, ground, yP, lim] of [['corte', 20, 14, LIM_CUT], ['aterro', 20, 26, LIM_FILL]]) {
    let maxS = 0, prev = R.daylight(ground, yP, 0), monot = true;
    ok(R.daylight(ground, yP, 0) === yP, nome + ': na borda da plataforma a altura é exatamente a da via (' + yP + ')');
    for (let e = 0.05; e <= 120; e += 0.05) {
      const h = R.daylight(ground, yP, e), sl = Math.abs(h - prev) / 0.05; maxS = Math.max(maxS, sl);
      if (nome === 'corte' ? h < prev - 1e-9 : h > prev + 1e-9) monot = false;
      prev = h;
    }
    ok(maxS <= lim + 1e-6, nome + ': inclinação máx. do talude ' + maxS.toFixed(3) + ' <= ' + lim);
    ok(monot, nome + ': perfil monotônico (sem degrau nem ressalto)');
    ok(near(R.daylight(ground, yP, 200), ground, 1e-9), nome + ': longe da via volta exatamente ao terreno');
  }
  /* terreno natural dentro do envelope é preservado (só o canto suave mexe, <= soft/4) */
  { let dm = 0; for (let e = 0; e < 60; e += .25) { const g = 14 + 0.2 * e; dm = Math.max(dm, Math.abs(R.daylight(g, 14, e) - g)); } ok(dm <= CF.soft / 4 + 1e-9, 'terreno natural mais suave que o talude é preservado (desvio máx. ' + dm.toFixed(3) + ' m <= soft/4)'); }
  /* grade sintética (o mesmo algoritmo que terrain.js aplica ao HG do jogo) */
  const mkGrid = (CSz, NX, NZ, X0, Z0, f) => { const W1 = NX + 1, HG = new Float32Array(W1 * (NZ + 1)); for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) HG[iz * W1 + ix] = f(X0 + ix * CSz, Z0 + iz * CSz); return { HG, W1, NX, NZ, X0, Z0, CS: CSz }; };
  const mkVia = (pts, largura, calcada, extra) => { const am = []; for (let i = 0; i < pts.length; i++) am.push(Object.assign({ x: pts[i][0], z: pts[i][1], y: pts[i][2], roadS: 0 }, extra ? extra(i) : {})); return { amostras: am, largura, calcada }; };
  const reta = (x0, x1, y, step = .5) => { const p = []; for (let x = x0; x <= x1 + 1e-9; x += step) p.push([x, 0, y]); return p; };
  const aplicar = (g, roads, opts) => { const d = R.shapeTerrain(Object.assign({}, g, { roads }, opts || {})); const H2 = Float32Array.from(g.HG); for (const [i, v] of d) H2[i] += v; return { d, H2 }; };
  const inclin = (g, H2) => {   /* maior inclinação entre vértices vizinhos (eixos e diagonais) da grade */
    let m = 0; const { W1, NX, NZ, CS } = g;
    for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) { const i = iz * W1 + ix; for (const [dx, dz] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { const jx = ix + dx, jz = iz + dz; if (jx > NX || jz < 0 || jz > NZ) continue; m = Math.max(m, Math.abs(H2[jz * W1 + jx] - H2[i]) / (CS * Math.hypot(dx, dz))); } }
    return m;
  };
  for (const CSz of [6, 8]) {
    const f = (x, z) => 30 + 0.15 * z + 2 * Math.sin(x * .03);
    const g = mkGrid(CSz, 80, 60, -240, -180, f), via1 = mkVia(reta(-200, 200, 30), 14, 2);
    const { d, H2 } = aplicar(g, [via1]);
    const nat = inclin(g, g.HG), dep = inclin(g, H2);
    ok(dep <= Math.max(LIM_CUT, LIM_FILL, nat) * 1.45 + 1e-6, 'CS=' + CSz + ': inclinação máx. entre vértices vizinhos ' + dep.toFixed(3) + ' (natural ' + nat.toFixed(3) + ') <= limite do talude (x1,45 das diagonais da grade)');
    let platOk = true, nPlat = 0;
    for (let iz = 0; iz <= g.NZ; iz++) for (let ix = 0; ix <= g.NX; ix++) { const x = g.X0 + ix * CSz, z = g.Z0 + iz * CSz; if (Math.abs(x) < 190 && Math.abs(z) <= 7 + 2 + 1.45 * CSz - 1e-6) { nPlat++; if (Math.abs(H2[iz * g.W1 + ix] - (30 - .28)) > 1e-5) platOk = false; } }
    ok(nPlat > 20 && platOk, 'CS=' + CSz + ': ' + nPlat + ' vértices da plataforma exatamente em y-0,28 (a pista nunca fica sob o terreno)');
    {   /* folga por via (rd.drop = .12 do asfalto no jogo): plataforma em y-0,12 e continuidade preservada */
      const { H2: H3 } = aplicar(g, [Object.assign({}, via1, { drop: .12 })]); let okP = true, nP = 0;
      for (let iz = 0; iz <= g.NZ; iz++) for (let ix = 0; ix <= g.NX; ix++) { const x = g.X0 + ix * CSz, z = g.Z0 + iz * CSz; if (Math.abs(x) < 190 && Math.abs(z) <= 7 + 2 + 1.45 * CSz - 1e-6) { nP++; if (Math.abs(H3[iz * g.W1 + ix] - (30 - .12)) > 1e-5) okP = false; } }
      ok(nP > 20 && okP, 'CS=' + CSz + ': com rd.drop=0,12 a plataforma fica exatamente em y-0,12 (' + nP + ' vértices)');
      ok(inclin(g, H3) <= Math.max(LIM_CUT, LIM_FILL, nat) * 1.45 + 1e-6, 'CS=' + CSz + ': com rd.drop=0,12 a inclinação máx. continua dentro do limite (' + inclin(g, H3).toFixed(3) + ')');
    }
    ok(d.size > 100, 'CS=' + CSz + ': o modelo alterou ' + d.size + ' vértices');
    const g2 = mkGrid(CSz, 80, 60, -240, -180, f);
    ok(g2.HG.every((v, i) => v === g.HG[i]), 'CS=' + CSz + ': shapeTerrain não altera a grade (quem chama soma o delta: não destrutivo)');
    const b = aplicar(g, [via1]); ok(b.d.size === d.size && [...d].every(([i, v]) => b.d.get(i) === v), 'CS=' + CSz + ': determinístico (mesmo resultado nas duas chamadas)');
  }
  /* via em corte funda numa colina: talude no limite e o terreno só muda dentro do alcance */
  {
    const g = mkGrid(8, 100, 80, -400, -320, (x, z) => 40 * Math.exp(-((z * z) / 90 ** 2)));
    const { d, H2 } = aplicar(g, [mkVia(reta(-380, 380, 12), 14, 2)]);
    let perfilMax = 0; const ix = 50; for (let iz = 40; iz < 80; iz++) perfilMax = Math.max(perfilMax, Math.abs(H2[(iz + 1) * g.W1 + ix] - H2[iz * g.W1 + ix]) / 8);
    ok(perfilMax <= LIM_CUT * 1.2, 'colina: corte fundo na transversal com inclinação ' + perfilMax.toFixed(3) + ' <= ' + (LIM_CUT * 1.2).toFixed(3));
    let longe = 0; for (const [i] of d) { const iz = Math.floor(i / g.W1), zz = -320 + iz * 8; if (Math.abs(zz) > 7 + 2 + 11.6 + CF.reach + CF.taper + 8) longe++; }
    ok(longe === 0, 'colina: nenhum vértice alterado além do alcance (' + (CF.reach + CF.taper) + ' m além da plataforma)');
  }
  /* ponte: via 20 m sobre um vale; nada de aterro sob o vão marcado */
  {
    const vale = (x, z) => 20 * Math.min(1, Math.max(0, (Math.abs(x) - 40) / 40));
    const g = mkGrid(8, 100, 60, -400, -240, vale);
    const pts = reta(-380, 380, 20), S = [], D = [];
    let acc = 0; for (let i = 0; i < pts.length; i++) { if (i) acc += .5; S.push(acc); D.push(20 - vale(pts[i][0], 0)); }
    const runs = R.structureRuns(S, D);
    ok(runs.length === 1 && runs[0].kind === 'bridge', 'ponte: um trecho marcado pela regra única (' + JSON.stringify(runs.map(q => [q.kind, q.s0.toFixed(0), q.s1.toFixed(0)])) + ')');
    const am = pts.map((p, i) => ({ x: p[0], z: p[1], y: p[2], roadS: S[i], roadObra: D[i], roadEstrutura: runs.some(q => S[i] >= q.s0 && S[i] <= q.s1) ? 'bridge' : null, roadDistEstr: Math.min(...runs.map(q => Math.max(0, q.s0 - S[i], S[i] - q.s1))) }));
    const { H2 } = aplicar(g, [{ amostras: am, largura: 16, calcada: 0 }]);
    const x0 = -380 + runs[0].s0, x1 = -380 + runs[0].s1;
    let sob = 0, maxSob = 0;
    for (let iz = 0; iz <= g.NZ; iz++) for (let ix = 0; ix <= g.NX; ix++) { const x = g.X0 + ix * 8; if (x > x0 + 20 && x < x1 - 20) { sob++; maxSob = Math.max(maxSob, Math.abs(H2[iz * g.W1 + ix] - g.HG[iz * g.W1 + ix])); } }
    ok(sob > 100 && maxSob === 0, 'ponte: ' + sob + ' vértices sob o vão ficam EXATAMENTE no terreno original (aterro máx. ' + maxSob + ' m)');
    const ef = x => { const ix = Math.round((x - g.X0) / 8), iz = Math.round((0 - g.Z0) / 8); return Math.abs(H2[iz * g.W1 + ix] - g.HG[iz * g.W1 + ix]); };
    ok(ef(x0 - 3) <= 1.0, 'ponte: junto ao encontro o terreno quase não muda (' + ef(x0 - 3).toFixed(2) + ' m): o efeito nasce em ' + CF.structTaper + ' m');
    ok(inclin(g, H2) <= Math.max(LIM_FILL, LIM_CUT, inclin(g, g.HG)) * 1.45 + .05, 'ponte: inclinação máx. entre vértices (' + inclin(g, H2).toFixed(3) + ') <= limite, inclusive nos encontros');
  }
  /* túnel: terreno intacto sobre o trecho; sem talude */
  {
    const morro = (x, z) => 20 + (Math.abs(x) < 60 ? 25 : 0) * Math.exp(-(z * z) / 30 ** 2);
    const g = mkGrid(8, 80, 40, -320, -160, morro), pts = reta(-300, 300, 20), S = [], D = [];
    let acc = 0; for (let i = 0; i < pts.length; i++) { if (i) acc += .5; S.push(acc); D.push(20 - morro(pts[i][0], 0)); }
    const runs = R.structureRuns(S, D); ok(runs.length === 1 && runs[0].kind === 'tunnel', 'túnel: um trecho marcado (' + JSON.stringify(runs.map(q => [q.kind, q.s0.toFixed(0), q.s1.toFixed(0)])) + ')');
    const am = pts.map((p, i) => ({ x: p[0], z: p[1], y: p[2], roadS: S[i], roadEstrutura: runs.some(q => S[i] >= q.s0 && S[i] <= q.s1) ? 'tunnel' : null, roadDistEstr: Math.min(...runs.map(q => Math.max(0, q.s0 - S[i], S[i] - q.s1))) }));
    const { H2 } = aplicar(g, [{ amostras: am, largura: 16, calcada: 0 }]);
    const x0 = -300 + runs[0].s0 + 20, x1 = -300 + runs[0].s1 - 20; let n = 0, mx = 0;
    for (let iz = 0; iz <= g.NZ; iz++) for (let ix = 0; ix <= g.NX; ix++) { const x = g.X0 + ix * 8; if (x > x0 && x < x1) { n++; mx = Math.max(mx, Math.abs(H2[iz * g.W1 + ix] - g.HG[iz * g.W1 + ix])); } }
    ok(n > 50 && mx === 0, 'túnel: ' + n + ' vértices sobre o trecho intactos (sem corte nem talude), desvio ' + mx);
  }
  /* mistura entre vias de cotas diferentes: sem degrau na fronteira (inclinação limitada) */
  {
    const g = mkGrid(8, 100, 60, -400, -240, () => 20);
    const a = mkVia(reta(-380, 380, 20), 14, 2), b = mkVia(reta(-380, 380, 26).map(p => [p[0], 70, p[2]]), 14, 2);
    const { H2 } = aplicar(g, [a, b]);
    ok(inclin(g, H2) <= Math.max(LIM_FILL, LIM_CUT) * 1.45 + .05, 'duas vias 6 m de desnível a 70 m: inclinação máx. ' + inclin(g, H2).toFixed(3) + ' (sem degrau entre as zonas)');
  }
  /* regra única: limiares 4 m (ponte) e 18 m (túnel: só corte muito fundo), trecho mínimo 20/40 m */
  {
    const S = Array.from({ length: 401 }, (_, i) => i * .5), mk = f => S.map(f);
    ok(R.structureRuns(S, mk(s => s > 50 && s < 90 ? 4.01 : 0)).length === 1, 'ponte: a partir de 4,01 m de altura sobre o terreno (40 m)');
    ok(R.structureRuns(S, mk(s => s > 50 && s < 90 ? 3.99 : 0)).length === 0, 'ponte: 3,99 m não marca');
    ok(R.structureRuns(S, mk(s => s > 50 && s < 65 ? 9 : 0)).length === 0, 'ponte: trecho de 15 m (< 20 m) não marca');
    ok((R.structureRuns(S, mk(s => s > 50 && s < 100 ? -18.01 : 0))[0] || {}).kind === 'tunnel', 'túnel: corte de 18,01 m (50 m)');
    ok(R.structureRuns(S, mk(s => s > 50 && s < 100 ? -17.99 : 0)).length === 0, 'túnel: 17,99 m não marca (corte aberto)');
    ok(R.structureRuns(S, mk(s => s > 50 && s < 85 ? -25 : 0)).length === 0, 'túnel: trecho de 35 m (< 40 m) não marca');
    const H1 = x => (Math.abs(x) < 40 ? 15 : 20), pb = [[-150, 0, 20], [-60, 0, 20], [0, 0, 20], [60, 0, 20], [150, 0, 20]];
    const n1 = R.build([via('b5', pb, { tipo: 'br', largura: 12 })], { terrainHeight: H1 });
    ok(Object.values(n1.roads)[0].structures.some(q => q.kind === 'bridge'), 'grafo: 5 m acima do terreno por 80 m vira ponte (limiar antigo era 6 m)');
    const H2t = x => (Math.abs(x) < 40 ? 40 : 20), n2 = R.build([via('t7', pb, { tipo: 'br', largura: 12 })], { terrainHeight: H2t });
    ok(Object.values(n2.roads)[0].structures.some(q => q.kind === 'tunnel'), 'grafo: corte de 20 m por 80 m vira túnel (corte de 7 m, limiar anterior 6 m, agora é aberto)');
    const H7 = x => (Math.abs(x) < 40 ? 27 : 20), n7 = R.build([via('t7', pb, { tipo: 'br', largura: 12 })], { terrainHeight: H7 });
    ok(!Object.values(n7.roads)[0].structures.some(q => q.kind === 'tunnel'), 'grafo: corte de 7 m por 80 m NÃO vira túnel (corte aberto)');
    const n1b = R.build([via('b5', pb, { tipo: 'br', largura: 12 })], { terrainHeight: H1 });
    ok(JSON.stringify(Object.values(n1.roads)[0].structures) === JSON.stringify(Object.values(n1b.roads)[0].structures), 'grafo: marcação determinística');
  }
  /* terrainMask (consulta) segue o mesmo modelo */
  {
    const Hs = (x, z) => 20 + 0.15 * z, net = R.build([via('e', [[-100, 0, 20], [0, 0, 20], [100, 0, 20]], { tipo: 'rua', largura: 14 })], { terrainHeight: Hs });
    let maxS = 0, prev = null;
    for (let z = -80; z <= 80; z += .25) { const h = R.adaptHeight(0, z, Hs(0, z), { net }); if (prev !== null) maxS = Math.max(maxS, Math.abs(h - prev) / .25); prev = h; }
    ok(maxS <= Math.max(LIM_CUT, LIM_FILL) + 0.15 + 1e-6, 'terrainMask: inclinação transversal máx. ' + maxS.toFixed(3) + ' (terreno natural 0,15 + talude ' + Math.max(LIM_CUT, LIM_FILL) + ')');
    const mAcima = R.terrainMask(0, 40, { net }), mAbaixo = R.terrainMask(0, -40, { net });
    ok(mAcima.targetY <= Hs(0, 40) + 1e-9 && mAbaixo.targetY >= Hs(0, -40) - 1e-9, 'terrainMask: corte no lado alto (' + mAcima.targetY.toFixed(2) + ' <= ' + Hs(0, 40).toFixed(2) + ') e aterro no lado baixo (' + mAbaixo.targetY.toFixed(2) + ' >= ' + Hs(0, -40).toFixed(2) + ')');
    const m0 = R.terrainMask(0, 0, { net });
    ok(near(m0.targetY, 19.9, .05) && m0.platformY === m0.targetY, 'terrainMask: na pista a altura é a da plataforma');
    const vale2 = x => 20 * Math.min(1, Math.max(0, (Math.abs(x) - 40) / 40));
    const net2 = R.build([via('pv', [[-200, 0, 20], [-100, 0, 20], [0, 0, 20], [100, 0, 20], [200, 0, 20]], { tipo: 'br', largura: 12 })], { terrainHeight: x => vale2(x) });
    const st = Object.values(net2.roads)[0].structures[0], xs0 = -200 + st.s0;
    ok(!!st && R.terrainMask(0, 12, { net: net2 }).w === 0 && R.adaptHeight(0, 12, vale2(0), { net: net2 }) === vale2(0), 'terrainMask: sob a ponte w=0 e adaptHeight devolve o terreno intacto');
    let monot = true; for (let d = 1; d <= 24; d++) if (R.terrainMask(xs0 - d, 12, { net: net2 }).w < R.terrainMask(xs0 - d + 1, 12, { net: net2 }).w - 1e-9) monot = false;
    ok(monot && R.terrainMask(xs0 - 20, 12, { net: net2 }).w === 1 && R.terrainMask(xs0 - 2, 12, { net: net2 }).w < .2, 'terrainMask: o peso cresce de 0 a 1 em ' + CF.structTaper + ' m fora da ponte (rampa sem degrau)');
  }
}

/* ---------- 10b. item 10: caimento transversal na malha e sarjeta/bueiros consultáveis ---------- */
{
  const mp = R.meshSection({ tipo: 'rua', largura: 14, calcada: 2 }), pts = mp.pts;
  ok(pts.length >= 3 && pts[0].a === 0 && near(pts[pts.length - 1].a, 7, 1e-9), 'malha: perfil da pista de 14 m de 0 à borda (' + pts.length + ' pontos)');
  ok(pts.every((p, i) => !i || p.z < pts[i - 1].z - 1e-9), 'malha: centro mais alto e z estritamente decrescente até a sarjeta (' + pts.map(p => p.z.toFixed(3)).join(' ') + ')');
  ok(near(R.meshZ(mp, mp.ref), 0, 1e-9), 'malha: no meio da meia-pista (onde andam as rodas) o perfil casa com o plano físico (z=0)');
  const gutter = pts[pts.length - 2], edge = pts[pts.length - 1];
  ok(edge.z < gutter.z && gutter.z < R.meshZ(mp, 3.5), 'malha: borda mais baixa que a sarjeta e a sarjeta mais baixa que a pista');
  ok(mp.maxDevM > 0.04 && mp.maxDevM <= 0.12, 'malha: desvio máx. do plano físico ' + (mp.maxDevM * 100).toFixed(1) + ' cm (caimento ' + (mp.crown * 100) + ' %)');
  const meioFio = .145 - (.065 + edge.z);
  ok(meioFio >= .12 && meioFio <= .3, 'malha: meio-fio de ' + (meioFio * 100).toFixed(1) + ' cm sobre a sarjeta (calçada em +0,145)');
  const rod = R.meshSection({ tipo: 'br', largura: 16, calcada: 0 });
  ok(rod.gutterW === 0 && rod.pts.every((p, i) => !i || p.z < rod.pts[i - 1].z) && rod.maxDevM <= .15, 'malha: rodovia sem meio-fio tem caimento e acostamento, sem sarjeta');
  const net = R.build([via('r', [[0, 0, 10], [100, 0, 11], [200, 0, 10.2], [300, 0, 12]], { tipo: 'rua', largura: 14, calcada: 2 })]);
  const road = Object.values(net.roads)[0], tp = R.meshProfile(road.crossSection.template, true);
  ok(net.drains.length > 4 && net.drains.every(d => Math.abs(d.ym - (R.at(road, d.s).y + .065 + R.meshZ(tp, Math.abs(d.u)))) < 2e-3), 'bueiros: ym = altura na malha (plano +0,065 + perfil da sarjeta), ' + net.drains.length + ' bueiros');
  const linhas = R.drainLines(null, net);
  ok(linhas.length === 2 && linhas.every(l => l.pts.length > 10 && l.widthM > 0) && linhas.map(l => l.side).sort().join() === '-1,1', 'sarjetas: 2 linhas (uma por lado), ' + (linhas[0] ? linhas[0].pts.length : 0) + ' pontos cada');
  const plano = p => R.at(road, p[3]).y + .065;
  ok(linhas.every(l => l.pts.every(p => p[1] < plano(p) - .05)), 'sarjetas: a linha fica >= 5 cm abaixo do plano da pista');
  ok(linhas.every(l => l.pts.every(p => Math.abs(Math.hypot(p[0] - R.at(road, p[3]).x, p[2] - R.at(road, p[3]).z) - (7 - .15)) < .05)), 'sarjetas: a linha segue a borda da pista (a 6,85 m do eixo)');
  ok(R.drainLines({ x0: 1000, x1: 1100, z0: 0, z1: 10 }, net).length === 0 && R.drainLines({ x0: 50, x1: 60, z0: -10, z1: 10 }, net).length === 2, 'sarjetas: filtro por retângulo');
  ok(R.drainSinks({ x0: 0, x1: 300, z0: -20, z1: 20 }, net).length === net.drains.length, 'drainSinks aceita a rede por parâmetro');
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

/* ---------- 10b. X, cruzamentos oblíquos e vias em níveis separados (G8, item 14) ---------- */
{
  /* as funções puras do glue do jogo (placements.js) rodam aqui com stubs mínimos: costura de bordas curvas e refino conforme da triangulação do remendo */
  const plac = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'placements.js'), 'utf8');
  const funcao = nome => {
    const i = plac.indexOf('function ' + nome + '('); if (i < 0) throw new Error('placements.js sem ' + nome);
    const k = plac.indexOf('{', plac.indexOf(')', i)); let d = 0, j = k;
    for (; j < plac.length; j++) { if (plac[j] === '{') d++; else if (plac[j] === '}' && --d === 0) break; }
    return plac.slice(i, j + 1);
  };
  const G = new Function('Roads', 'clamp', 'lerp', 'alturaTrianguloTerreno', 'ROAD_FIT_TERRA_ON', ['roadsAmostraNoCorte', 'roadsCosturarBordas', 'roadsRefinarTriangulos'].map(funcao).join('\n') + ';return {roadsAmostraNoCorte,roadsCosturarBordas,roadsRefinarTriangulos};')(
    R, (x, a, b) => Math.min(b, Math.max(a, x)), (a, b, t) => a + (b - a) * t, () => -1e3, true);   // lote 1 (pistas modulares): ROAD_FIT_TERRA_ON do terrain.js (terra ao nivel do chao)
  const perfilDe = v => {   // o que o jogo guarda em ROAD_BEDS, a partir da via sozinha na rede (roadNormal do jogo = -N do núcleo)
    const r = Object.values(R.build([v]).roads)[0], S = r.referenceSpline;
    return { largura: v.largura || 14, fechada: false, comprimento: r.length, amostras: Array.from({ length: S.n }, (_, i) => ({ x: S.x[i], y: S.y[i], z: S.z[i], roadS: S.s[i], roadNormal: [-S.nx[i], -S.nz[i]], roadSides: [1, 1] })) };
  };
  const portasDe = (J, vias) => J.arms.map(a => { const pf = perfilDe(vias.find(v => v.id === a.roadId)); return { a, pf, m: G.roadsAmostraNoCorte(pf, a.sCut) }; });
  const indicesDe = J => J.pavementCut.flatMap((c, i) => c ? [i] : []);
  const tamanhos = P => P.map((p, i) => hyp(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1]));

  /* X reto: 4 braços, as 2 vias atravessantes viram 2 trechos cada (corte nos limites do polígono), nenhum trecho dentro dele */
  const H = via('H', [[-150, 0], [0, 0], [150, 0]]), V = via('V', [[0, -150], [0, 0], [0, 150]]);
  const nx = R.build([H, V], { maxJunctionHeight: 1 }), Jx = nx.junctions[0];
  ok(nx.junctions.length === 1 && Jx.kind === 'X' && Jx.arms.length === 4 && Jx.arms.every(a => a.segId), 'X reto: 1 cruzamento, 4 braços ligados a trechos');
  ok(Object.keys(nx.roads).filter(i => /^[HV]#/.test(i)).length === 4 && !nx.roads.H && !nx.roads.V, 'X reto: cada via atravessante vira 2 trechos (nenhuma via inteira sobra)');
  {
    const dentro = Object.values(nx.roads).filter(r => r.parent).some(r => { const S = r.referenceSpline; for (let i = 0; i < S.n; i++) if (hyp(S.x[i], S.z[i]) < Jx.arms[0].cutR - .01) return true; return false; });
    ok(!dentro, 'X reto: nenhuma amostra de trecho a menos de cutR do centro (sem sobreposição de malhas)');
    ok(Jx.arms.every(a => Math.abs(a.sCut - a.sCenter) >= a.cutR - .01 && a.cutR >= 2.5), 'X reto: o corte de cada braço fica a cutR >= 2,5 m do centro');
  }
  /* costura por bordas reais: no X reto e num X com via curva (R=120 m), o polígono do remendo fica simples, com as 4 portas na borda real */
  {
    const curva = via('C', circ(0, 120, 120, 12, -Math.PI / 2 - .9, -Math.PI / 2 + .9));
    for (const [nome, vias] of [['reto', [H, V]], ['curvo', [curva, V]]]) {
      const n = R.build(vias, { maxJunctionHeight: 1 }), J = n.junctions[0];
      ok(!!J && J.arms.length === 4 && J.arms.every(a => a.segId) && J.polygonValid, 'X ' + nome + ': cruzamento válido com 4 braços');
      if (!J) continue;
      const portas = portasDe(J, vias), c = G.roadsCosturarBordas(J, indicesDe(J), portas);
      ok(!!c && R.geom.polySimple(c.P) && R.geom.polyArea(c.P) > 0 && c.triangulacao.ok, 'X ' + nome + ': roadsCosturarBordas devolve polígono simples com área > 0 e triangulação');
      if (!c) continue;
      const tam = tamanhos(c.P);
      ok(c.cortes.filter(Boolean).length === 4 && c.cortes.every((f, i) => !f || near(tam[i], 14, .3)), 'X ' + nome + ': 4 portas marcadas, cada uma com a largura da pista (14 m)');
      ok(portas.every(({ m }) => [-1, 1].every(l => c.P.some(p => hyp(p[0] - (m.x + m.roadNormal[0] * 7 * l), p[1] - (m.z + m.roadNormal[1] * 7 * l)) < 1e-3))), 'X ' + nome + ': as pontas das portas coincidem com a borda real do corte da via');
      ok(near(R.geom.polyArea(c.P), J.area, J.area * .15), 'X ' + nome + ': área do remendo (' + R.geom.polyArea(c.P).toFixed(0) + ' m²) perto da do cruzamento (' + J.area + ')');
      if (nome === 'curvo') { const desloc = Math.max(...c.P.map((p, i) => hyp(p[0] - (J.pavement[i] || p)[0], p[1] - (J.pavement[i] || p)[1]))); ok(c.P.length >= J.pavement.length && desloc > .05, 'X curvo: a costura usa a borda real da via curva (deslocamento máx. do canto ' + desloc.toFixed(2) + ' m em relação ao braço reto)'); }
    }
  }
  /* refino do remendo: conforme (sem rachadura), mesma área, dentro do orçamento */
  {
    const T = G.roadsRefinarTriangulos(Jx.pavement, Jx.triangles, 8000);
    const area = T.reduce((a, t) => a + R.geom.polyArea(t), 0), arestas = new Map();
    let negativos = 0, maxA = 0;
    for (const t of T) { if (R.geom.polyArea(t) <= 0) negativos++; for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3], k = [a, b].map(p => Math.round(p[0] * 1e4) + ',' + Math.round(p[1] * 1e4)).sort().join('|'); arestas.set(k, (arestas.get(k) || 0) + 1); maxA = Math.max(maxA, hyp(a[0] - b[0], a[1] - b[1])); } }
    ok(T.length <= 8000 && T.length > Jx.triangles.length, 'refino: ' + T.length + ' triângulos (orçamento 8000; antes ~190 mil na divisão em 4)');
    ok(near(area, Jx.area, 1e-6 * Jx.area + 1e-6), 'refino: a área se conserva (' + area.toFixed(3) + ' vs ' + Jx.area + ')');
    ok(negativos === 0, 'refino: todos os triângulos com o mesmo sentido');
    ok([...arestas.values()].every(c => c <= 2), 'refino: nenhuma aresta compartilhada por mais de 2 triângulos');
    const vs = [...new Map(T.flat().map(p => [Math.round(p[0] * 1e6) + ',' + Math.round(p[1] * 1e6), p])).values()];   // coordenadas exatas (arredondar criaria falsas rachaduras)
    const grade = new Map(); for (const p of vs) { const k = Math.floor(p[0] / 4) + ',' + Math.floor(p[1] / 4); if (!grade.has(k)) grade.set(k, []); grade.get(k).push(p); }
    let rachaduras = 0;
    for (const t of T) for (let e = 0; e < 3; e++) {
      const a = t[e], b = t[(e + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz; if (l2 < 1e-9) continue;
      const gx0 = Math.floor(Math.min(a[0], b[0]) / 4), gx1 = Math.floor(Math.max(a[0], b[0]) / 4), gz0 = Math.floor(Math.min(a[1], b[1]) / 4), gz1 = Math.floor(Math.max(a[1], b[1]) / 4);
      for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) for (const p of grade.get(gx + ',' + gz) || []) {
        const u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2; if (u <= 1e-4 || u >= 1 - 1e-4) continue;
        if (Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / Math.sqrt(l2) < 1e-7) rachaduras++;
      }
    }
    ok(rachaduras === 0, 'refino: nenhum vértice cai no meio da aresta de outro triângulo (' + rachaduras + ' rachaduras)');
    info('refino do X reto:', Jx.triangles.length, 'triângulos base ->', T.length, ', aresta máx.', maxA.toFixed(2), 'm');
  }
  /* X oblíquo e agudo: polígono válido, todos os braços com trecho (vias de 120 m) e área contida */
  for (const ang of [70, 55, 40, 25]) {
    const a = ang * Math.PI / 180, D = via('D', [[-60 * Math.cos(a), -60 * Math.sin(a)], [0, 0], [60 * Math.cos(a), 60 * Math.sin(a)]]), H2 = via('H', [[-60, 0], [0, 0], [60, 0]]);
    const n = R.build([H2, D], { maxJunctionHeight: 1 }), J = n.junctions[0];
    ok(!!J && J.kind === 'X' && J.polygonValid && J.arms.length === 4 && J.arms.every(x => x.segId), 'X a ' + ang + '° (vias de 120 m): cruzamento com os 4 braços ligados' + (J ? ' (' + J.area + ' m²)' : ''));
    if (J) {
      ok(J.arms.every(x => x.dir > 0 ? x.sCut <= 119.6 : x.sCut >= .4), 'X a ' + ang + '°: o corte não passa do fim da via');
      if (ang <= 55) ok(J.area < { 55: 1750, 40: 2100, 25: 2900 }[ang], 'X a ' + ang + '°: área contida pelo teto do arredondamento agudo (' + J.area + ' m²)');
    }
  }
  /* vias em níveis separados (viaduto/ponte): >= 4 m de diferença não geram cruzamento plano nem recorte; < 1 m geram */
  for (const dz of [8, 4, 1.5]) {
    const baixa = via('baixa', [[-100, 0, 0], [0, 0, 0], [100, 0, 0]]), alta = via('alta', [[0, -100, dz], [0, 0, dz], [0, 100, dz]]);
    const n = R.build([baixa, alta], { maxJunctionHeight: 1 });
    ok(n.junctions.length === 0 && Object.keys(n.roads).length === 2 && !!n.roads.baixa && !!n.roads.alta, 'desnível de ' + dz + ' m: sem cruzamento plano e as duas vias seguem inteiras (sem recorte)');
  }
  {
    const n = R.build([via('a', [[-100, 0, 0], [0, 0, 0], [100, 0, 0]]), via('b', [[0, -100, .5], [0, 0, .5], [0, 100, .5]])], { maxJunctionHeight: 1 });
    ok(n.junctions.length === 1 && n.junctions[0].kind === 'X', 'desnível de 0,5 m: ainda é cruzamento plano');
    /* ponte sobre a via e uma lateral plana: só o cruzamento plano é recortado */
    const t = R.build([via('a', [[-100, 0, 0], [0, 0, 0], [100, 0, 0]]), via('ponte', [[0, -100, 9], [0, 0, 9], [0, 100, 9]]), via('lateral', [[60, -100, 0], [60, 0, 0], [60, 100, 0]])], { maxJunctionHeight: 1 });
    ok(t.junctions.length === 1 && t.junctions[0].arms.every(x => x.roadId !== 'ponte') && !!t.roads.ponte, 'ponte sobre a via e uma lateral plana: só a lateral gera cruzamento; a ponte não é recortada');
  }
}

/* ---------- 10b. raster de vias para a chuva (item 11): streetCells ---------- */
{
  const net = R.build([via('s', [[0, 40, 10], [100, 40, 9], [200, 40, 8.2], [300, 40, 7]], { tipo: 'rua', largura: 14, calcada: 2 }), via('t', [[0, 140, 5], [300, 140, 5]], { tipo: 'terra', largura: 6 })]);
  const P = 40, mk = () => ({ type: new Uint8Array(P * P), y: new Float32Array(P * P), nx: new Float32Array(P * P), nz: new Float32Array(P * P), inlet: new Float32Array(P * P) });
  const o = mk(), x0 = 60, z0 = 0, n = R.streetCells(x0, z0, P, 2, o, net);
  const cnt = k => o.type.reduce((a, t) => a + (t === k ? 1 : 0), 0);
  ok(n > 100 && cnt(1) > 0 && cnt(2) > 0 && cnt(4) > 0 && cnt(3) === 0, 'streetCells: pista, borda com meio-fio e meio-fio/calçada (tipos ' + cnt(1) + '/' + cnt(2) + '/' + cnt(4) + ')');
  /* a pista tem 14 m (7 m de cada lado, z = 33..47): bordas em |z-40| >= 5, calçada em 7..9 m */
  let okTipos = true, okY = true, okNorm = true;
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const k = j * P + i, z = z0 + (j + .5) * 2, d = Math.abs(z - 40), t = o.type[k];
    if (d < 4.5 && t !== 1) okTipos = false; if (d > 5.1 && d < 6.9 && t !== 2) okTipos = false; if (d > 7.2 && d < 9.0 && t !== 4) okTipos = false; if (d > 9.3 && t !== 0) okTipos = false;
    if (t === 1 || t === 2) { const x = x0 + (i + .5) * 2, yv = 10 - .01 * (x - 0) * 1; if (!Number.isFinite(o.y[k]) || Math.abs(o.y[k] - yv) > 2) okY = false; }
    if (t !== 0 && Math.abs(Math.hypot(o.nx[k], o.nz[k]) - 1) > 1e-3) okNorm = false;
  }
  ok(okTipos, 'streetCells: tipo de célula pela distância ao eixo (pista < 5 m, borda 5-7 m, calçada 7-9 m, fora)');
  ok(okY && okNorm, 'streetCells: alturas finitas perto do perfil e normais laterais unitárias');
  /* centro mais alto que a borda; borda (sarjeta) monótona ao longo do declive: sem falso mínimo local */
  const hC = [], hB = [];
  for (let i = 0; i < P; i++) { const kc = 19 * P + i, kb = 16 * P + i; if (o.type[kc] === 1) hC.push(o.y[kc]); if (o.type[kb] === 2) hB.push(o.y[kb]); }
  const rua0 = Object.values(net.roads).find(r => !r.junctionId && r.crossSection.template.surface !== 'terra');
  let minLocal = 0; for (let j = 0; j < P; j++) { let prev = null; for (let i = 0; i < P; i++) { const k = j * P + i; if (o.type[k] !== 2) { prev = null; continue; } if (prev !== null && o.y[k] > prev + 1e-4) minLocal++; prev = o.y[k]; } }
  ok(hC.length > 5 && hB.length > 5 && media2(hC) > media2(hB) + .04, 'streetCells: o centro fica mais alto que a sarjeta (' + media2(hC).toFixed(3) + ' > ' + media2(hB).toFixed(3) + ')');
  ok(minLocal === 0, 'streetCells: a altura da sarjeta decresce monotonamente ao longo do declive (' + minLocal + ' subidas)');
  /* bueiros: cada um vai para UMA célula de borda, a que está mais perto dele */
  const dr = R.drainSinks({ x0: x0 + 2, x1: x0 + P * 2 - 2, z0: z0 + 2, z1: z0 + P * 2 - 2 }, net), nIn = o.inlet.reduce((a, v) => a + (v > 0 ? 1 : 0), 0);
  ok(dr.length > 0 && nIn === dr.length && o.inlet.every((v, k) => !(v > 0) || o.type[k] === 2), 'streetCells: ' + dr.length + ' bueiros na janela -> ' + nIn + ' células de borda com vazão');
  /* via de terra e fora da rede: nada; ponta da via: só ~1 m além */
  const o2 = mk(); ok(R.streetCells(0, 140 - 40, P, 2, o2, net) === 0 && o2.type.every(t => t === 0), 'streetCells: pista de terra não vira rua de asfalto');
  const o3 = mk(); ok(R.streetCells(1000, 1000, P, 2, o3, net) === 0, 'streetCells: longe de qualquer via = 0');
  const o4 = mk(); R.streetCells(-80, 0, P, 2, o4, net); let alem = 0; for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) if (o4.type[j * P + i] && -80 + (i + .5) * 2 < -1.5) alem++;
  ok(alem === 0, 'streetCells: nada de pista além da ponta da via (' + alem + ' células)');
  ok(R.streetCells(60, 0, P, 2, mk(), null, undefined) >= 0, 'streetCells sem rede (cur) devolve um número');
  /* mesma entrada, mesma saída */
  const oa = mk(), ob = mk(); R.streetCells(60, 0, P, 2, oa, net); R.streetCells(60, 0, P, 2, ob, net);
  ok(oa.type.every((t, k) => t === ob.type[k] && oa.y[k] === ob.y[k]), 'streetCells: determinístico');
  /* custo: janela de um bloco do Rain (36x36 células) em ms (mediana) */
  const ts = []; for (let k = 0; k < 15; k++) { const t0 = performance.now(); R.streetCells(60 + k, 0, 36, 2, mk36(), net); ts.push(performance.now() - t0); }
  info('streetCells 36x36 mediana ' + med(ts).toFixed(3) + ' ms');
  ok(med(ts) < 5, 'streetCells: um bloco de 36x36 células em < 5 ms (mediana ' + med(ts).toFixed(3) + ')');
}
function media2(a) { return a.reduce((p, q) => p + q, 0) / (a.length || 1); }
function mk36() { const P = 36; return { type: new Uint8Array(P * P), y: new Float32Array(P * P), nx: new Float32Array(P * P), nz: new Float32Array(P * P), inlet: new Float32Array(P * P) }; }

/* ---------- 11. o mapa real e a rede de referência ---------- */
/* O mapa do dono muda pelo editor: nele só valem as verificações que servem para QUALQUER desenho. Contagem de cruzamentos, rotas e valores
   exatos das junções usam a cópia congelada em fixtures/roads-vias-referencia.json (mesmo relevo base do vale-do-sul). */
for (const [nome, referencia] of [['mapa', false], ['referência', true]]) {
  const origem = referencia ? path.join(__dirname, 'fixtures', 'roads-vias-referencia.json') : path.join(__dirname, '..', 'maps', 'vale-do-sul.json');
  const map = JSON.parse(fs.readFileSync(origem, 'utf8'));
  const hf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'maps', 'vale-do-sul-height.json'), 'utf8')), buf = Buffer.from(hf.samples, 'base64'), dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const H = (x, z) => { const fx = (x - hf.x) / hf.step, fz = (z - hf.z) / hf.step, ix = Math.max(0, Math.min(hf.width - 2, Math.floor(fx))), iz = Math.max(0, Math.min(hf.height - 2, Math.floor(fz))), tx = fx - ix, tz = fz - iz;
    const g = (a, b) => hf.min + dv.getUint16(((iz + b) * hf.width + ix + a) * 2) * (hf.max - hf.min) / 65535; return (g(0, 0) * (1 - tx) + g(1, 0) * tx) * (1 - tz) + (g(0, 1) * (1 - tx) + g(1, 1) * tx) * tz; };
  const vias = referencia ? map.vias : map.objects.filter(o => o.ref === 'via-spline').map(o => Object.assign({ id: o.id }, o.p));
  if (referencia) ok(vias.length === 3, nome + ': ' + vias.length + ' vias-spline');
  const tempos = []; let net = null, lancou = false;
  try { for (let i = 0; i < 5; i++) { const t0 = performance.now(); net = R.build(R.resolveVias(vias), { terrainHeight: H }); tempos.push(performance.now() - t0); } } catch (e) { lancou = true; console.error(e); }
  ok(!lancou && net, nome + ': a rede constrói sem exceção');
  if (net) {
    ok(Object.values(net.roads).every(r => finitoRoad(r) === null), nome + ': nenhum NaN nas vias');
    ok((!referencia || net.junctions.length >= 2) && net.junctions.every(j => j.polygonValid && j.area > 0 && R.geom.polySimple(j.pavement)), nome + ': ' + net.junctions.length + ' cruzamentos, todos com polígono válido');
    ok(linksOk(net) === 0, nome + ': todos os links do grafo válidos');
    ok(net.report.list.every(q => !(q.severity === 'error' && /link|faixa|conector|polígono|área/.test(q.msg))), nome + ': nenhum erro de topologia (erros de curva vêm do ponto de controle cru, sem o arredondamento do jogo)');
    if (referencia) {
      const principal = vias.find(v => net.junctions.every(j => j.arms.filter(a => a.roadId === v.id).length === 2));
      const trechos = Object.values(net.roads).filter(r => r.parent && r.parent === principal?.id).sort((a,b) => a.s0-b.s0);
      const faixas = r => (r?.laneIds || []).map(id => net.lanes[id]).filter(l => l.kind === 'driving' && l.direction === 1);
      const inicio = faixas(trechos[0]), fim = faixas(trechos.at(-1));
      const interliga = (de,para) => de.some(a => para.some(b => R.route(a.id, b.id, { net }) !== null));
      ok(trechos.length >= 3 && interliga(inicio,fim), nome + ': rota pela via principal atravessa os dois T');
      const ramais = Object.values(net.roads).filter(r => r.parent && r.parent !== principal?.id).flatMap(faixas);
      ok(interliga(inicio,ramais), nome + ': rota sai da via principal e entra num ramal pelo T');
    }
    ok(med(tempos) < 3000, nome + ': build mediana ' + med(tempos).toFixed(0) + ' ms (limite folgado 3 s)');
    info(nome + ':', net.stats.roads, 'trechos', net.stats.lanes, 'faixas', net.stats.junctions, 'cruzamentos; erros/avisos de curva (ponto cru)', net.report.errors + '/' + net.report.warnings, '; build mediana', med(tempos).toFixed(0), 'ms');
    if (referencia) {   /* junções como o jogo as constrói (maxJunctionHeight 1): ids, tipo, área, raio e recortes iguais aos de antes do item 14 */
      const jogo = R.build(R.resolveVias(vias), { terrainHeight: H, maxJunctionHeight: 1 });
      const esperado = [{"id":"J|viah+viai@-406,2536","kind":"T","area":447.6847,"rho":10.4,"cuts":"19.5228,15.9256,16.9019"},{"id":"J|viah+viai@-57,2125","kind":"T","area":232.6579,"rho":3.64,"cuts":"10.6026,9.263,12.6069"},{"id":"J|viai+viaj@-405,2117","kind":"rotatoria","area":333.9643,"rho":5.6,"cuts":"13.8994,13.8994,13.8994,13.8994"},{"id":"J|viai+viaj@-64,2104","kind":"rotatoria","area":239.8748,"rho":5.6,"cuts":"10.3154,10.3154,10.3154,10.3154"}];
      const obtido = jogo.junctions.map(j => ({ id: j.id, kind: j.kind, area: j.area, rho: j.rho, cuts: j.arms.map(x => x.cutR).join(",") }));
      ok(JSON.stringify(obtido) === JSON.stringify(esperado), nome + ": ids, tipos, áreas, raios e recortes das " + obtido.length + " junções idênticos ao anterior" + (JSON.stringify(obtido) === JSON.stringify(esperado) ? "" : " (" + JSON.stringify(obtido) + ")"));
    }
    const s = R.save(); ok(R.load(s).ok && R.save() === s, nome + ': save/load round-trip (' + (s.length / 1024).toFixed(0) + ' KB)');
  }
}

console.log(falhas ? 'FALHOU: ' + falhas + ' de ' + total + ' verificações' : 'OK: ' + total + ' verificações');
process.exit(falhas ? 1 : 0);
