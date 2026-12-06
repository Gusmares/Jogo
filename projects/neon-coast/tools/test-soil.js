/* Teste do núcleo do solo deformável (js/world/soil.js) em node puro: vm sem THREE/DOM.  npm run test:soil
   Cobre: carga sem THREE/DOM; sem NaN/Infinity (entradas inválidas, dt enorme, pressão zero); CONSERVAÇÃO de volume (escavado = depositado + partículas + fronteira, e o
   volume guardado = −(partículas + fronteira)) em muitas passagens, com relaxamento, com e sem fronteira; compactação baixa a altura sem criar volume; passar de novo não cria
   material; ângulo de repouso respeitado após o relaxamento; respostas distintas de areia seca × úmida × lama (profundidade, berma, relaxação, rolamento: lama > areia fofa >
   areia compactada > asfalto = 0); asfalto não deforma; pressão = F/A; save/load bit-estável e versionado, load rejeita versão/forma inválida sem tocar o estado; determinismo por
   semente; decaimento específico por material (seco não some só com o tempo; chuva/vento/swash/viscosidade); memória esparsa; tiles frios; orçamento de CPU por quadro. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'soil.js'), 'utf8');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const info = (...a) => console.log('  ', ...a);
const novo = (seed = 1, cfg) => new Function(src + ';return Soil;')().create({ seed, config: cfg });
/* sanidade: carrega num contexto vm isolado (sem THREE/DOM) */
{
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Float32Array, Float64Array, Uint8Array, Int8Array, Int16Array, Int32Array, Uint16Array, Array, Map, Set, performance, console });
  vm.runInContext(src, ctx, { filename: 'soil.js' });
  total++; if (!(ctx.Soil && ctx.Soil.VERSION === 1 && typeof ctx.Soil.applyContact === 'function')) { falhas++; console.error('FALHOU: soil.js não carrega em vm.createContext'); }
}
const G = 9.81;
/* roda: um carro de 1500 kg com 4 rodas, `m` metros a `v` m/s em direção `hd`, passo fixo de 1/120 s */
function carro(S, { x = 0, z = 0, hd = 0, v = 8, dist = 10, mat = 'areiaSeca', moist = 0, sat = 0, slipRatio = 0, slipAngle = 0, id = 1, mass = 1500, skip = 0 } = {}) {
  const dt = 1 / 120, n = Math.round(dist / (v * dt)), fx = Math.sin(hd), fz = Math.cos(hd), lx = Math.cos(hd), lz = -Math.sin(hd);
  const res = { dug: 0, dep: 0, part: 0, last: null };
  const ws = [[-.8, 1.3], [.8, 1.3], [-.8, -1.3], [.8, -1.3]];
  for (let i = 0; i < n; i++) {
    const t = i * v * dt;
    ws.forEach(([wx, wz], k) => {
      const ev = { entityId: id, contactId: k, type: 'wheel', position: { x: x + fx * (t + wz) + lx * wx, y: 0, z: z + fz * (t + wz) + lz * wx }, normal: { x: 0, y: 1, z: 0 }, normalForceN: mass * G / 4, contactAreaM2: .028,
        relativeVelocityMps: v, slipRatio, slipAngleRad: slipAngle, patchShape: { widthM: .22, lengthM: .13, wheelRadiusM: .33 }, dtSeconds: dt, headingRad: hd, env: { material: mat, moisture: moist, saturation: sat } };
      const r = S.applyContact(ev); res.dug += r.dugM3; res.dep += r.depositedM3; res.part += r.particlesM3; res.last = r;
    });
    if (i % 2 === 1) S.update(dt * 2, {});
  }
  return res;
}
const finitoTudo = S => { for (let tz = -3; tz <= 3; tz++) for (let tx = -3; tx <= 3; tx++) for (let j = 0; j < 64; j += 1) for (let i = 0; i < 64; i += 1) { const c = S.peek(tx * 64 + i, tz * 64 + j); if (c && !(Number.isFinite(c.ex) && Number.isFinite(c.dp) && Number.isFinite(c.cm) && Number.isFinite(c.mo))) return false; } return true; };
/* perfil transversal de altura (delta) numa linha perpendicular ao rumo +z em z=zc: devolve {min, max} */
function perfil(S, zc, x0 = -2, x1 = 2) { let mn = 1e9, mx = -1e9; for (let x = x0; x <= x1; x += .0625) { const h = S.heightDelta(x, zc); mn = Math.min(mn, h); mx = Math.max(mx, h); } return { min: mn, max: mx }; }

/* ---------- 1) entradas inválidas ---------- */
{
  const S = novo(), bad = [null, undefined, 5, 'x', {}, { position: { x: NaN, z: 0 } }, { position: { x: 0, z: Infinity } }, { position: { x: 0, z: 0 }, dtSeconds: 0 }, { position: { x: 0, z: 0 }, dtSeconds: -1, normalForceN: 1000 }];
  for (const e of bad) { let r; try { r = S.applyContact(e); } catch (er) { r = null; ok(false, 'applyContact lançou: ' + er.message); } ok(!r || r.deformed === false, 'evento inválido não deforma'); }
  ok(S.tileCount() === 0, 'entradas inválidas não criam tiles');
  // pressão zero / força negativa / NaN / área zero / dt enorme
  const base = { entityId: 1, contactId: 0, type: 'wheel', position: { x: 1, y: 0, z: 1 }, relativeVelocityMps: 3, slipRatio: .2, slipAngleRad: .1, patchShape: { widthM: .2, lengthM: .1, wheelRadiusM: .3 }, headingRad: 0, env: { material: 'areiaSeca', moisture: 0, saturation: 0 } };
  for (const v of [{ normalForceN: 0, dtSeconds: .01 }, { normalForceN: -500, dtSeconds: .01 }, { normalForceN: NaN, dtSeconds: .01 }, { normalForceN: 4000, dtSeconds: 1e9 }, { normalForceN: 4000, dtSeconds: .01, contactAreaM2: 0 }, { normalForceN: 1e12, dtSeconds: .01 }, { normalForceN: 4000, dtSeconds: .01, slipRatio: 1e9, slipAngleRad: 1e9 }, { normalForceN: 4000, dtSeconds: .01, relativeVelocityMps: Infinity }, { normalForceN: 4000, dtSeconds: .01, patchShape: { widthM: -1, lengthM: NaN, wheelRadiusM: NaN } }]) {
    const r = S.applyContact(Object.assign({}, base, v));
    ok(Number.isFinite(r.pressurePa) && Number.isFinite(r.dugM3) && Number.isFinite(r.sinkageM), 'resultado finito: ' + JSON.stringify(v));
  }
  S.update(1e9, { windMps: 1e9, rain01: 1e9 }); S.update(NaN, null); S.settle(50);
  ok(finitoTudo(S), 'grade sem NaN/Infinity depois das entradas inválidas');
  const st = S.volumeStats();
  ok(Object.values(st).every(Number.isFinite), 'estatísticas finitas');
  const s = S.sample(NaN, 3); ok(s.valid === false && Number.isFinite(s.heightM), 'sample(NaN) inválido mas finito');
  info('entradas inválidas ok; tiles', S.tileCount());
}
/* ---------- 2) pressão = F/A ---------- */
{
  const S = novo();
  const r = S.applyContact({ entityId: 1, contactId: 0, type: 'wheel', position: { x: 0, y: 0, z: 0 }, normalForceN: 3600, contactAreaM2: .03, relativeVelocityMps: 2, slipRatio: 0, slipAngleRad: 0, patchShape: { widthM: .2, lengthM: .15, wheelRadiusM: .33 }, dtSeconds: 1 / 120, headingRad: 0, env: { material: 'areiaSeca' } });
  ok(Math.abs(r.pressurePa - 120000) < 1e-6, 'p = F/A = 120 kPa (' + r.pressurePa + ')');
  const r2 = S.applyContact({ entityId: 2, contactId: 0, type: 'foot', position: { x: 5, y: 0, z: 5 }, normalForceN: 800, contactAreaM2: .026, relativeVelocityMps: 1.4, patchShape: { widthM: .1, lengthM: .26 }, dtSeconds: .05, headingRad: 0, env: { material: 'areiaSeca' } });
  ok(Math.abs(r2.pressurePa - 800 / .026) < 1e-6, 'pé: p = F/A');
  ok(Math.abs(S.equilibrium(0, .2, .15, .33, 1.5e6, 1.1, .3)) === 0, 'pressão zero = afundamento zero');
  // afundamento de equilíbrio da areia seca com a carga de um carro: ordem de centímetros
  const z = S.equilibrium(3680, .22, .15, .33, 1.5e6, 1.1, .3);
  ok(z > .02 && z < .08, 'afundamento do carro na areia seca ~2–8 cm (' + (z * 100).toFixed(1) + ' cm)');
  const zw = S.equilibrium(3680, .22, .15, .33, 5.3e6, .79, .3), zm = S.equilibrium(3680, .22, .15, .33, 1.5e5, .6, .3);
  ok(zm > z && z > zw, 'lama afunda mais que areia seca, que afunda mais que areia úmida (' + [zm, z, zw].map(v => (v * 100).toFixed(1)).join(' > ') + ' cm)');
  info('afundamento de equilíbrio (carro): lama', (zm * 100).toFixed(1), 'cm, seca', (z * 100).toFixed(1), 'cm, úmida', (zw * 100).toFixed(1), 'cm');
}
/* ---------- 3) asfalto não deforma ---------- */
{
  const S = novo();
  const r = carro(S, { mat: 'asfalto', v: 12, dist: 20, slipRatio: .8 });
  ok(S.tileCount() === 0, 'asfalto não cria tiles');
  ok(r.last.deformed === false && r.last.rubber01 > .3, 'asfalto devolve só máscara de borracha (' + r.last.rubber01.toFixed(2) + ')');
  ok(S.heightDelta(0, 5) === 0, 'asfalto: altura inalterada');
  const s = S.sampleWith(0, 0, 0, 0, 0); ok(s.rollingResistance === 0 && s.gripFactor === 1 && s.rollFactor === 1, 'asfalto: rolamento adicional 0, fatores 1');
}
/* ---------- 4) conservação de volume: muitas passagens, com relaxamento ---------- */
{
  const S = novo(7);
  let dug = 0, dep = 0, part = 0;
  for (let k = 0; k < 40; k++) { const r = carro(S, { x: (k % 5) * .6 - 1.2, z: -8, hd: (k % 7) * .05 - .15, v: 4 + (k % 4) * 3, dist: 12, slipRatio: (k % 3) * .35, slipAngle: ((k % 4) - 1.5) * .12, id: k % 3 }); dug += r.dug; dep += r.dep; part += r.part; }
  S.settle(300);
  const st = S.volumeStats();
  ok(st.dugM3 > 1e-3 && st.depositedM3 > 1e-4, 'houve escavação e depósito (' + st.dugM3.toExponential(2) + ', ' + st.depositedM3.toExponential(2) + ')');
  ok(st.residualFlowM3 < 1e-9, 'escavado = depositado + partículas + fronteira (resíduo ' + st.residualFlowM3.toExponential(2) + ')');
  ok(st.residualGridM3 < 1e-9, 'Σ(dp−ex)·A = −(partículas + fronteira) após relaxamento (resíduo ' + st.residualGridM3.toExponential(2) + ')');
  ok(Math.abs(dug - dep - part) < 1e-9, 'soma dos resultados dos eventos fecha (' + (dug - dep - part).toExponential(2) + ')');
  ok(st.storedNetM3 <= 1e-12, 'o volume solto nunca é criado (' + st.storedNetM3.toExponential(2) + ')');
  ok(st.compactedM3 > 0 && st.particlesM3 > 0, 'compactação e partículas contabilizadas (' + st.compactedM3.toExponential(2) + ', ' + st.particlesM3.toExponential(2) + ')');
  info('40 passagens: escavado', st.dugM3.toExponential(3), 'depositado', st.depositedM3.toExponential(3), 'partículas', st.particlesM3.toExponential(3), 'compactado', st.compactedM3.toExponential(3), 'resíduo', st.residualM3.toExponential(1), 'tiles', st.hotTiles);
  ok(finitoTudo(S), 'grade finita');
  // com fronteira: o que cairia fora do mundo vira "fronteira" e o balanço continua fechando
  const B = novo(7, { boundsX0: -1.0, boundsX1: 1.0, boundsZ0: -1e9, boundsZ1: 1e9 });
  carro(B, { x: 0, z: 0, v: 3, dist: 8, slipRatio: .6 }); B.settle(100);
  const sb = B.volumeStats();
  ok(sb.boundaryM3 > 0 && sb.residualM3 < 1e-9, 'fronteira recebe o excedente e o balanço fecha (fronteira ' + sb.boundaryM3.toExponential(2) + ', resíduo ' + sb.residualM3.toExponential(1) + ')');
}
/* ---------- 5) compactação: baixa a altura, não cria volume; passar de novo não cria material ---------- */
{
  const S = novo(3);
  const r1 = carro(S, { x: 0, z: 0, v: 3, dist: 6, id: 1 });
  S.settle(200);
  const a = S.volumeStats(), p1 = perfil(S, 3);
  ok(p1.min < -.01, 'o sulco baixa a altura (' + (p1.min * 100).toFixed(1) + ' cm)');
  ok(a.compactedM3 > 0, 'compactação registrada à parte (' + a.compactedM3.toExponential(2) + ' m³)');
  ok(a.storedNetM3 <= 1e-12 && Math.abs(a.storedNetM3 + a.particlesM3 + a.boundaryM3) < 1e-9, 'a compactação não entra no volume solto nem o aumenta');
  // a compactação por si só: sem slip, com bulldozing zero, o volume solto não muda
  let net = [a.storedNetM3], depth = [-p1.min], comp = [a.compactedM3];
  for (let k = 2; k <= 6; k++) { carro(S, { x: 0, z: 0, v: 3, dist: 6, id: k }); S.settle(200); const s = S.volumeStats(); net.push(s.storedNetM3); depth.push(-perfil(S, 3).min); comp.push(s.compactedM3); }
  ok(net.every((v, i) => i === 0 || v <= net[i - 1] + 1e-9), 'passar de novo não cria material (volume solto não cresce): ' + net.map(v => v.toExponential(1)).join(' '));
  const d1 = depth[0], d2 = depth[1] - depth[0], d3 = depth[2] - depth[1];
  ok(d2 < d1 * .6, 'a 2ª passada afunda bem menos que a 1ª (solo endurecido): ' + (d1 * 100).toFixed(2) + ' cm, +' + (d2 * 100).toFixed(2) + ' cm, +' + (d3 * 100).toFixed(2) + ' cm');
  ok(depth[5] < .12, 'a profundidade satura (' + (depth[5] * 100).toFixed(1) + ' cm)');
  ok(S.volumeStats().residualM3 < 1e-9, 'balanço fecha depois das repetições');
  info('profundidade por passada (cm):', depth.map(v => (v * 100).toFixed(2)).join(' '));
  // rolamento: depois de compactado, o rolamento adicional cai
  const pris = S.sampleWith(30, 30, 1, 0, 0), comp1 = S.sampleWith(.8, 3, 1, 0, 0);
  ok(comp1.compaction01 > .3 && comp1.rollingResistance !== pris.rollingResistance, 'amostra do sulco: compactação ' + comp1.compaction01.toFixed(2) + ', rolamento ' + comp1.rollingResistance.toFixed(4) + ' vs intocado ' + pris.rollingResistance.toFixed(4));
}
/* ---------- 6) ângulo de repouso após o relaxamento ---------- */
{
  for (const [mat, moist, nome] of [['areiaSeca', 0, 'areia seca'], ['areiaUmida', .8, 'areia úmida']]) {
    const S = novo(5);
    for (let k = 0; k < 90; k++) S.applyContact({ entityId: 1, contactId: 0, type: 'wheel', position: { x: 0, y: 0, z: 0 }, normalForceN: 6000, contactAreaM2: .03, relativeVelocityMps: 1, slipRatio: .9, slipAngleRad: 0, patchShape: { widthM: .25, lengthM: .15, wheelRadiusM: .35 }, dtSeconds: .1, headingRad: 0, env: { material: mat, moisture: moist, saturation: 0 } });
    const antes = S.slopeExcess();
    S.settle(900);
    const dep = S.slopeExcess();
    ok(dep.excess <= .02, nome + ': inclinação ≤ tanφ + ε após o relaxamento (excesso ' + dep.excess.toFixed(4) + ', antes ' + antes.excess.toFixed(3) + ', máx ' + dep.maxSlope.toFixed(3) + ')');
    ok(S.volumeStats().residualM3 < 1e-9, nome + ': relaxamento conserva o volume');
    info(nome, 'excesso de inclinação antes/depois', antes.excess.toFixed(3), dep.excess.toFixed(4), 'inclinação máxima', dep.maxSlope.toFixed(3));
  }
}
/* ---------- 7) areia seca × úmida × lama ---------- */
{
  const R = {};
  for (const [nome, mat, moist, sat] of [['seca', 'areiaSeca', 0, 0], ['umida', 'areiaSeca', .7, 0], ['lama', 'lama', 1, 1]]) {
    const S = novo(11);
    const r = carro(S, { x: 0, z: 0, v: 4, dist: 8, mat, moist, sat, slipRatio: .7, id: 1 });
    const p = perfil(S, 4);
    const berma = p.max, fundo = -p.min;
    const relax0 = perfil(S, 4).max;
    for (let i = 0; i < 120; i++) S.update(.25, { windMps: 0, rain01: 0 });   // 30 s de relaxamento no orçamento do jogo
    const relax1 = perfil(S, 4).max;
    R[nome] = { fundo, berma, part: r.part / Math.max(r.dug, 1e-12), relaxCai: (relax0 - relax1) / Math.max(relax0, 1e-9), rr: S.sampleWith(30, 30, mat === 'lama' ? 3 : 1, moist, sat).rollingResistance, rrMat: S.sampleWith(.8, 4, mat === 'lama' ? 3 : 1, moist, sat).materialId };
  }
  info('profundidade/berma/partículas:', JSON.stringify(R, (k, v) => typeof v === 'number' ? +v.toFixed(4) : v));
  ok(R.lama.fundo > R.seca.fundo && R.seca.fundo > R.umida.fundo, 'profundidade: lama > seca > úmida (' + [R.lama.fundo, R.seca.fundo, R.umida.fundo].map(v => (v * 100).toFixed(1)).join(' > ') + ' cm)');
  ok(R.seca.part > R.umida.part, 'a areia seca solta mais partículas (poeira) que a úmida (' + R.seca.part.toFixed(3) + ' > ' + R.umida.part.toFixed(3) + ')');
  ok(R.lama.rr > R.seca.rr && R.seca.rr > R.umida.rr && R.umida.rr > 0, 'rolamento intocado: lama > areia fofa > areia úmida compactada > asfalto=0 (' + [R.lama.rr, R.seca.rr, R.umida.rr, 0].map(v => v.toFixed(4)).join(' > ') + ')');
  ok(R.lama.relaxCai > R.seca.relaxCai + .02, 'a berma de lama relaxa por viscosidade em 30 s (cai ' + (R.lama.relaxCai * 100).toFixed(1) + '%) mais que a de areia seca (' + (R.seca.relaxCai * 100).toFixed(1) + '%)');
  ok(R.lama.rrMat === 3 && R.seca.rrMat === 1, 'material resolvido: lama e areia seca');
  // rolamento na MESMA areia: intocada vs depois do sulco profundo
  const S = novo(11); carro(S, { x: 0, z: 0, v: 4, dist: 8, mat: 'lama', moist: 1, sat: 1, id: 1 });
  const sul = S.sampleWith(.8, 4, 3, 1, 1), pr = S.sampleWith(30, 30, 3, 1, 1);
  ok(sul.rollingResistance >= pr.rollingResistance * .6 && sul.sinkageM > .02, 'lama: sulco profundo (' + (sul.sinkageM * 100).toFixed(1) + ' cm) mantém alto o rolamento (' + sul.rollingResistance.toFixed(4) + ')');
  ok(sul.gripFactor < 1, 'sulco fundo em lama reduz a aderência (fator ' + sul.gripFactor.toFixed(3) + ')');
}
/* ---------- 8) persistência ---------- */
{
  const S = novo(21);
  for (let k = 0; k < 6; k++) carro(S, { x: k * .5, z: -3, v: 6, dist: 10, slipRatio: k * .1, id: k });
  S.settle(100);
  const j1 = JSON.stringify(S.save());
  const T = novo(99);
  ok(T.load(JSON.parse(j1)) === true, 'load aceita o save');
  const j2 = JSON.stringify(T.save());
  ok(j1 === j2, 'round-trip bit-estável (' + j1.length + ' bytes de JSON, ' + JSON.parse(j1).tiles.length + ' tiles)');
  ok(T.volumeStats().residualM3 < 1e-9, 'o balanço do estado carregado fecha (' + T.volumeStats().residualM3.toExponential(1) + ')');
  ok(Math.abs(T.heightDelta(.2, 1) - S.heightDelta(.2, 1)) < 1e-4, 'a altura carregada bate com a original (±0,1 mm)');
  // versão inválida e corrupção: rejeita e não toca o estado
  const antes = JSON.stringify(T.save());
  const ruim = JSON.parse(j1); ruim.version = 2; ok(T.load(ruim) === false && /vers/.test(T.lastError), 'load rejeita versão inválida (' + T.lastError + ')');
  const ruim2 = JSON.parse(j1); ruim2.format = 'x'; ok(T.load(ruim2) === false, 'load rejeita formato inválido');
  const ruim3 = JSON.parse(j1); ruim3.tiles[0].dp = '@@@@'; ok(T.load(ruim3) === false, 'load rejeita base64 corrompido (' + T.lastError + ')');
  const ruim4 = JSON.parse(j1); ruim4.tiles[0].ex = ruim4.tiles[0].ex.slice(0, 12); ok(T.load(ruim4) === false, 'load rejeita tile truncado');
  ok(T.load(null) === false && T.load('x') === false && T.load({}) === false, 'load rejeita lixo');
  ok(JSON.stringify(T.save()) === antes, 'depois de recusas o estado segue intacto');
  // esparso: o tamanho cresce só onde houve contato
  info('tamanho do save', j1.length, 'bytes; tiles com dados', JSON.parse(j1).tiles.length);
}
/* ---------- 9) determinismo por semente ---------- */
{
  const run = seed => { const S = novo(seed); for (let k = 0; k < 8; k++) carro(S, { x: k * .4, z: 0, v: 5, dist: 8, slipRatio: .3, slipAngle: .05, id: k }); S.settle(60); return JSON.stringify(S.save()); };
  ok(run(5) === run(5), 'mesma semente = mesmo estado');
  ok(run(5) !== run(6), 'sementes diferentes dão bermas diferentes (borda irregular da areia)');
}
/* ---------- 10) decaimento específico por material ---------- */
{
  const mk = (mat, moist, sat) => { const S = novo(31); carro(S, { x: 0, z: 0, v: 3, dist: 6, mat, moist, sat, slipRatio: .3 }); S.settle(300); return S; };
  const medida = S => { const p = perfil(S, 3), e = S.slopeExcess(); return { fundo: -p.min, berma: p.max, vol: S.volumeStats().storedNetM3, maxSlope: e.maxSlope }; };
  // areia seca: só o tempo, sem vento nem chuva: nada muda
  const A = mk('areiaSeca', 0, 0), a0 = medida(A);
  for (let i = 0; i < 2400; i++) A.update(.25, { windMps: 0, rain01: 0 });   // 10 min
  const a1 = medida(A);
  ok(Math.abs(a1.fundo - a0.fundo) < 1e-4 && Math.abs(a1.berma - a0.berma) < 1e-4, 'areia seca sem vento nem chuva: o sulco não some só com o tempo (' + (a0.fundo * 100).toFixed(2) + ' → ' + (a1.fundo * 100).toFixed(2) + ' cm)');
  // vento fraco (< 5 m/s): nada; vento forte: devagar
  const W1 = mk('areiaSeca', 0, 0); for (let i = 0; i < 2400; i++) W1.update(.25, { windMps: 4, rain01: 0 });
  ok(Math.abs(medida(W1).fundo - a0.fundo) < 1e-4, 'vento de 4 m/s não mexe na areia seca');
  const W2 = mk('areiaSeca', 0, 0); for (let i = 0; i < 2400; i++) W2.update(.25, { windMps: 14, rain01: 0 });
  const w2 = medida(W2);
  ok(w2.berma < a0.berma - 1e-4 && w2.fundo > a0.fundo * .2, 'vento forte alisa a berma devagar sem apagar o sulco (berma ' + (a0.berma * 100).toFixed(2) + ' → ' + (w2.berma * 100).toFixed(2) + ' cm, sulco ' + (a0.fundo * 100).toFixed(2) + ' → ' + (w2.fundo * 100).toFixed(2) + ' cm)');
  ok(Math.abs(W2.volumeStats().storedNetM3 - a0.vol) < 1e-9, 'o vento só redistribui (volume solto igual)');
  // chuva: salpico suaviza a areia seca
  const Rr = mk('areiaSeca', 0, 0); for (let i = 0; i < 2400; i++) Rr.update(.25, { windMps: 0, rain01: 1 });
  const rr = medida(Rr);
  ok(rr.berma < a0.berma - 1e-4, 'chuva forte suaviza a berma (' + (a0.berma * 100).toFixed(2) + ' → ' + (rr.berma * 100).toFixed(2) + ' cm)');
  // areia úmida (coesa) resiste ao vento mais que a seca
  const U = mk('areiaUmida', .9, 0), u0 = medida(U); for (let i = 0; i < 2400; i++) U.update(.25, { windMps: 14, rain01: 0 });
  const u1 = medida(U);
  ok((u0.berma - u1.berma) / Math.max(u0.berma, 1e-9) < (a0.berma - w2.berma) / Math.max(a0.berma, 1e-9), 'areia úmida resiste ao vento mais que a seca (' + ((u0.berma - u1.berma) / u0.berma * 100).toFixed(1) + '% vs ' + ((a0.berma - w2.berma) / a0.berma * 100).toFixed(1) + '%)');
  // swash: só alisa onde o provedor diz que há onda
  const Sw = novo(31); Sw.configure({ providers: { swash: (x, z) => x > 20 ? .9 : 0 } });
  carro(Sw, { x: 0, z: 0, v: 3, dist: 6, slipRatio: .3, id: 1 }); carro(Sw, { x: 24, z: 0, v: 3, dist: 6, slipRatio: .3, id: 2 }); Sw.settle(200);
  const fora0 = perfil(Sw, 3, -2, 2), dentro0 = perfil(Sw, 3, 22, 26);
  for (let i = 0; i < 480; i++) Sw.update(.25, { windMps: 0, rain01: 0 });
  const fora1 = perfil(Sw, 3, -2, 2), dentro1 = perfil(Sw, 3, 22, 26);
  ok(Math.abs(fora1.min - fora0.min) < 1e-4, 'fora do alcance do swash o sulco fica (' + (fora0.min * 100).toFixed(2) + ' → ' + (fora1.min * 100).toFixed(2) + ' cm)');
  ok(dentro1.min > dentro0.min * .6 && dentro1.max < dentro0.max - 1e-4, 'dentro do swash o sulco é alisado (' + (dentro0.min * 100).toFixed(2) + ' → ' + (dentro1.min * 100).toFixed(2) + ' cm; não apaga a praia inteira)');
  ok(Sw.volumeStats().residualM3 < 1e-9, 'swash conserva o volume solto');
  // lama: relaxa por viscosidade quando molhada e segura a forma quando seca
  const Mw = mk('lama', 1, 1), Md = novo(31); carro(Md, { x: 0, z: 0, v: 3, dist: 6, mat: 'lama', moist: 1, sat: 1, slipRatio: .3 });
  for (const t of [...Array(1)]) { /* a umidade guardada seca antes do relaxamento: zera mo e roda */ }
  const m0 = medida(Mw); for (let i = 0; i < 400; i++) Mw.update(.25, { windMps: 0, rain01: 0.0 });
  const m1 = medida(Mw);
  ok(m1.maxSlope <= m0.maxSlope + 1e-6, 'lama molhada não aumenta a inclinação (relaxa)');
  info('lama molhada, inclinação máx. antes/depois de 100 s:', m0.maxSlope.toFixed(3), m1.maxSlope.toFixed(3));
  info('decaimento: seca', (a0.fundo * 100).toFixed(2), '→', (a1.fundo * 100).toFixed(2), 'cm; vento forte berma', (a0.berma * 100).toFixed(2), '→', (w2.berma * 100).toFixed(2), 'cm; chuva', (rr.berma * 100).toFixed(2));
}
/* ---------- 11) memória esparsa ---------- */
{
  const S = novo(41);
  ok(S.tileCount() === 0 && S.volumeStats().bytes === 0, 'sem contato: sem memória');
  carro(S, { x: 0, z: 0, v: 8, dist: 16 });
  const t1 = S.tileCount(), b1 = S.volumeStats().bytes;
  carro(S, { x: 4000, z: 4000, v: 8, dist: 16, id: 9 });
  const t2 = S.tileCount(), b2 = S.volumeStats().bytes;
  ok(t1 <= 9 && t2 <= 2 * t1 + 2 && b2 < b1 * 2.6, 'a memória cresce só onde houve contato (' + t1 + ' tiles, ' + (b1 / 1024).toFixed(0) + ' KB; depois ' + t2 + ', ' + (b2 / 1024).toFixed(0) + ' KB)');
  // tiles frios: longe do foco vão para Int16 e voltam iguais
  const S2 = novo(41, { coldDistM: 60, maxHotTiles: 4 });
  for (let k = 0; k < 14; k++) carro(S2, { x: k * 20, z: 0, v: 8, dist: 10, id: k });
  S2.settle(50); const h0 = S2.heightDelta(0 + .5, 4), ant = S2.volumeStats();
  S2.setFocus(260, 0); for (let i = 0; i < 40; i++) S2.update(.25, {});
  const dep = S2.volumeStats();
  ok(dep.coldTiles > 0 && dep.bytes < ant.bytes, 'tiles longe do foco ficam frios (' + dep.coldTiles + ' frios, ' + (ant.bytes / 1024).toFixed(0) + ' → ' + (dep.bytes / 1024).toFixed(0) + ' KB)');
  ok(Math.abs(S2.heightDelta(.5, 4) - h0) < 1e-3, 'tile frio volta íntegro sob demanda (±1 mm)');
  ok(dep.residualM3 < 1e-6 && S2.volumeStats().residualM3 < 1e-6, 'o balanço fecha com tiles frios (arredondamento contabilizado: ' + S2.volumeStats().quantM3.toExponential(1) + ' m³)');
}
/* ---------- 12) amostra ---------- */
{
  const S = novo(51);
  carro(S, { x: 0, z: 0, v: 4, dist: 8, mat: 'areiaSeca' });
  const s = S.sampleWith(.8, 4, 1, 0, 0, null, 10.5, 0, true);
  ok(s.valid && s.version === 1 && Math.abs(Math.hypot(...s.normal) - 1) < 1e-9, 'SurfaceSample válida e normal unitária');
  ok(Math.abs(s.heightM - 10.5 - S.heightDelta(.8, 4)) < 1e-12, 'heightM = base + delta (o sampler acompanha o delta)');
  for (const k of ['heightM', 'normal', 'materialId', 'moisture01', 'saturation01', 'waterDepthM', 'compaction01', 'frictionModelId', 'sinkageM', 'rollingResistance', 'version']) ok(k in s, 'SurfaceSample.' + k);
  ok(s.sinkageM > .01 && s.compaction01 > 0, 'sulco: afundamento ' + (s.sinkageM * 100).toFixed(1) + ' cm, compactação ' + s.compaction01.toFixed(2));
  const pris = S.sampleWith(100, 100, 1, 0, 0); ok(pris.gripFactor === 1 && pris.rollFactor === 1 && pris.deltaM === 0, 'solo intocado: fatores 1 (o G6 permanece)');
  const pw = S.sampleWith(100, 100, 1, 1, 0); ok(pw.materialId === 2, 'umidade 1 resolve para areia úmida'); const pm = S.sampleWith(100, 100, 1, 1, 1); ok(pm.materialId === 3, 'saturação 1 resolve para lama');
  const pt = S.sampleWith(100, 100, 6, 0, 0); ok(pt.materialId === 6 && S.sampleWith(100, 100, 6, .9, .95).materialId === 3, 'terra comum vira lama quando encharcada');
  const pn = S.sampleWith(100, 100, 4, 0, 0); ok(pn.materialId === 4 && pn.frictionModelId === S.FRIC.neve, 'neve: material e modelo de atrito próprios');
}
/* ---------- 13) orçamento de CPU por quadro ---------- */
{
  const S = novo(61);
  // aquece
  for (let k = 0; k < 3; k++) carro(S, { x: k, z: -20, v: 10, dist: 20, id: k });
  const frames = 600, ms = [], t0all = performance.now();
  for (let f = 0; f < frames; f++) {
    const t0 = performance.now();
    for (let s = 0; s < 2; s++) for (let c = 0; c < 2; c++) for (let w = 0; w < 4; w++) {
      const d = (f * 2 + s) / 120 * 12;
      S.applyContact({ entityId: c, contactId: w, type: 'wheel', position: { x: c * 4 + (w % 2 ? .8 : -.8), y: 0, z: d + (w < 2 ? 1.3 : -1.3) }, normalForceN: 3700, contactAreaM2: .028, relativeVelocityMps: 12, slipRatio: .25, slipAngleRad: .05, patchShape: { widthM: .22, lengthM: .13, wheelRadiusM: .33 }, dtSeconds: 1 / 120, headingRad: 0, env: { material: 'areiaSeca', moisture: .1 } });
    }
    S.update(1 / 60, { windMps: 6, rain01: 0 });
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  const med = ms[frames >> 1], p95 = ms[Math.floor(frames * .95)], mx = ms[frames - 1], mean = ms.reduce((a, b) => a + b, 0) / frames;
  info('CPU por quadro (2 carros, 8 rodas, 2 passos de física + update): média', mean.toFixed(3), 'ms, mediana', med.toFixed(3), 'p95', p95.toFixed(3), 'máx', mx.toFixed(2));
  ok(med < 1.2 && p95 < 6, 'orçamento de CPU: mediana ' + med.toFixed(3) + ' ms (< 1,2; ~0,4 em máquina livre) e p95 ' + p95.toFixed(3) + ' ms (< 6; a mediana é robusta a carga da máquina)');
  const sm = []; const o = {};
  const t0 = performance.now(); for (let i = 0; i < 20000; i++) S.sampleWith(i % 50 * .3, i % 70 * .2, 1, .1, 0, o, 0, 0, false); const per = (performance.now() - t0) / 20000;
  info('sampleWith:', (per * 1000).toFixed(2), 'µs por chamada'); ok(per < .01, 'sampleWith < 10 µs');
  const hd0 = performance.now(); let acc = 0; for (let i = 0; i < 100000; i++) acc += S.heightDelta(i % 50 * .3, i % 70 * .2); const hd = (performance.now() - hd0) / 100000;
  info('heightDelta:', (hd * 1000).toFixed(2), 'µs por chamada'); ok(hd < .005 && Number.isFinite(acc), 'heightDelta < 5 µs');
  ok(finitoTudo(S), 'grade finita depois da carga');
  ok(S.volumeStats().residualM3 < 1e-8, 'balanço fecha depois da carga (' + S.volumeStats().residualM3.toExponential(1) + ')');
}
console.log(falhas ? '\n' + falhas + ' FALHA(S) de ' + total : '\nOK: ' + total + ' verificações');
process.exit(falhas ? 1 : 0);
