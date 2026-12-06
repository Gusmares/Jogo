/* Teste do núcleo da chuva (js/world/rain.js) em node puro: vm sem THREE/DOM.
   Cobre: W>=0 e finito sempre; fechamento do balanço (seed + chuva = armazenado + evaporado + perdido + percolado); conservação sem chuva e sem perdas;
   sobe com chuva e depois seca monotonicamente; poça só em depressão e maior com mais chuva; célula coberta não acumula (e o beiral recebe a água do telhado);
   unidades (1 mm/h por 1 h = 1 mm); determinismo por seed; save/load; entradas inválidas sem NaN; secagem mais rápida com sol/vento do que de noite/umidade alta;
   relâmpago/trovão (atraso = distância/343 m/s, limites); orçamento por quadro; texturas de janela. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'rain.js'), 'utf8');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const fresh = () => { const ctx = vm.createContext({ Math, Number, Object, String, JSON, Array, Float32Array, Uint8Array, Uint16Array, Map, Set, console }); vm.runInContext(src, ctx, { filename: 'rain.js' }); return ctx.Rain; };

/* terrenos de teste */
const PLANO = () => 10;
const BACIA = (x, z) => 10 + Math.min(1.2, 0.0025 * ((x - 32) * (x - 32) + (z - 32) * (z - 32)));   // bacia (côncavo) centrada em (32,32) dentro do bloco 0,0
const ENCOSTA = (x, z) => 10 - 0.08 * x;                                                              // declive de 8%
const config0 = R => { R.config.evapBaseMmH = 0; R.config.evapRadMmH = 0; R.config.deepMmH = 0; };
const allCells = R => { const s = R.stats(); return s.storedMm; };
const fechamento = R => { const s = R.stats(); return Math.abs(s.seedMm + s.rainMm - (s.storedMm + s.evapMm + s.lostMm + s.deepMm)); };
function mundo(height, opts = {}) {
  const R = fresh();
  R.bind({ height, precip: opts.precip || (() => 0), cover: opts.cover, perm: opts.perm, waterLevel: opts.water });
  if (opts.env) R.setEnv(opts.env);
  R.setFocus(32, 32);
  R.prime(32, 32, 40);
  return R;
}
const chuva = mm => () => mm;
const passo = (R, segSim, n = 1) => { for (let i = 0; i < n; i++) R.advance(segSim / R.config.timeScale, true); };

/* ---------- carga sem THREE/DOM ---------- */
{
  const R = fresh();
  ok(R && R.version === 1, 'Rain.version===1');
  ok(typeof R.wetnessAt === 'function' && typeof R.puddleAt === 'function' && typeof R.exposedAt === 'function' && typeof R.advance === 'function' && typeof R.save === 'function' && typeof R.load === 'function', 'API: wetnessAt/puddleAt/exposedAt/advance/save/load');
  ok(R.wetnessAt(10, 10) === 0 && R.puddleAt(10, 10) === 0 && R.exposedAt(10, 10) === 1, 'sem blocos: seco, sem poça, aberto');
}

/* ---------- unidades: 1 mm/h por 1 h = 1 mm ---------- */
{
  const R = fresh(); R.config.timeScale = 1; config0(R); R.config.microReliefMm = 50;
  R.bind({ height: PLANO, precip: chuva(1), perm: () => 0 }); R.setFocus(32, 32); R.prime(32, 32, 20);
  for (let i = 0; i < 360; i++) R.advance(10, true);   // 360 x 10 s = 1 h
  const c = R.cellAt(33, 33);
  ok(near(c.W, 1, 1e-6), 'unidades: 1 mm/h por 1 h = 1 mm (W=' + c.W + ')');
  ok(near(R.stats().t, 3600, 1e-9), 'relógio: 3600 s simulados');
  const R2 = fresh(); R2.config.timeScale = 1; config0(R2); R2.config.microReliefMm = 50;
  R2.bind({ height: PLANO, precip: chuva(10), perm: () => 0 }); R2.setFocus(32, 32); R2.prime(32, 32, 20);
  for (let i = 0; i < 180; i++) R2.advance(10, true);   // 10 mm/h por 0,5 h = 5 mm
  ok(near(R2.cellAt(33, 33).W, 5, 1e-6), 'unidades: 10 mm/h por 0,5 h = 5 mm');
}

/* ---------- fechamento do balanço e W>=0 em terreno com declive, infiltração e evaporação ---------- */
{
  const R = mundo(ENCOSTA, { precip: chuva(30), perm: (x, z) => ((Math.floor(x / 8) + Math.floor(z / 8)) & 1) ? .9 : .2, env: { sun01: .7, windMps: 4, humidity: .5, tempC: 26 } });
  let minW = 1e9, fin = true;
  const varre = () => { for (let x = -30; x < 94; x += 2) for (let z = -30; z < 94; z += 2) { const c = R.cellAt(x, z); if (!c) continue; if (c.W < minW) minW = c.W; if (c.S < minW) minW = c.S; if (!Number.isFinite(c.W) || !Number.isFinite(c.S)) fin = false; } };
  passo(R, 300, 8); varre();
  R.bind({ precip: chuva(0) }); passo(R, 300, 12); varre();
  ok(minW >= 0, 'W e S >= 0 sempre (min=' + minW + ')'); ok(fin, 'W e S finitos');
  ok(fechamento(R) < 1e-5 * Math.max(1, R.stats().rainMm), 'fechamento do balanço: |seed+chuva-(armaz+evap+perda+perc)|=' + fechamento(R).toExponential(2));
  const s = R.stats(); ok(s.rainMm > 0 && s.evapMm > 0 && s.lostMm > 0 && s.deepMm > 0, 'todos os termos do balanço agiram (chuva/evap/escoamento/percolação)');
}

/* ---------- sem chuva e sem perdas a água total não muda; com chuva sobe; depois seca monotonicamente ---------- */
{
  const R = fresh(); config0(R); R.config.microReliefMm = 40;   // bacia funda: sem escoamento
  R.bind({ height: PLANO, precip: chuva(0), perm: () => .5 }); R.setFocus(32, 32); R.prime(32, 32, 30);
  R.setCell(33, 33, 3, 1); R.setCell(40, 20, 2, 0);
  const t0 = allCells(R); passo(R, 600, 6); const t1 = allCells(R);
  ok(near(t0, t1, 1e-9), 'sem chuva e sem perdas a água total não muda (' + t0 + ' -> ' + t1 + ')');
  R.bind({ precip: chuva(25) }); passo(R, 120, 4); const t2 = allCells(R);
  ok(t2 > t1 + 1, 'com chuva a água total sobe (' + t1 + ' -> ' + t2 + ')');
  R.bind({ precip: chuva(0) }); R.config.evapBaseMmH = .08; R.config.evapRadMmH = 1.1; R.config.deepMmH = .5;
  R.setEnv({ sun01: .8, windMps: 3, humidity: .55, tempC: 25 });
  let prev = allCells(R), mono = true, comeco = prev;
  for (let i = 0; i < 80; i++) { passo(R, 300); const v = allCells(R); if (v > prev + 1e-9) mono = false; prev = v; }
  ok(mono, 'depois da chuva a água só diminui (secagem monotônica)');
  ok(prev < comeco * .5, 'e seca de verdade (' + comeco.toFixed(1) + ' -> ' + prev.toFixed(2) + ' mm·célula)');
}

/* ---------- poça só em depressão e maior com mais chuva ---------- */
{
  const R = mundo(BACIA, { precip: chuva(20), perm: () => .1 });
  passo(R, 120, 15);   // 30 min simulados de chuva
  const centro = R.puddleAt(33, 33), borda = R.puddleAt(33, 6), longe = R.puddleAt(60, 60);
  ok(centro > .5, 'poça na bacia (puddle01=' + centro.toFixed(2) + ')');
  ok(borda < .1 && longe < .1, 'sem poça fora da depressão (borda=' + borda.toFixed(3) + ' longe=' + longe.toFixed(3) + ')');
  const Rp = mundo(PLANO, { precip: chuva(20), perm: () => .1 }); passo(Rp, 120, 15);
  ok(Rp.puddleAt(33, 33) < .1, 'terreno plano: sem poça (puddle01=' + Rp.puddleAt(33, 33).toFixed(3) + ')');
  const Rf = mundo(BACIA, { precip: chuva(4), perm: () => .1 }); passo(Rf, 120, 15);
  const Rg = mundo(BACIA, { precip: chuva(40), perm: () => .1 }); passo(Rg, 120, 15);
  ok(Rg.cellAt(33, 33).W > Rf.cellAt(33, 33).W + .5, 'a poça é maior com mais chuva (' + Rf.cellAt(33, 33).W.toFixed(2) + ' < ' + Rg.cellAt(33, 33).W.toFixed(2) + ' mm)');
  ok(Rf.puddleAt(33, 33) <= Rg.puddleAt(33, 33), 'puddle01 monotônico com a chuva');
  R.bind({ precip: chuva(0) }); R.setEnv({ sun01: 1, windMps: 2, humidity: .5, tempC: 26 });
  const antes = R.puddleAt(33, 33), w0 = R.cellAt(33, 33).W; passo(R, 300, 24);
  ok(R.puddleAt(33, 33) <= antes && R.cellAt(33, 33).W < w0 && R.wetnessAt(33, 33) > 0, 'a poça encolhe depois da chuva mas o chão continua úmido (memória)');
}

/* ---------- cobertura: exposição 0 não acumula; beiral recebe a água do telhado ---------- */
{
  const cover = (x0, z0, n, cell, frac, top) => {   // telhado: x,z em [20,36] (16 m), topo a 14 m
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const cx0 = x0 + i * cell, cx1 = cx0 + cell, cz0 = z0 + j * cell, cz1 = cz0 + cell;
      const ox = Math.min(36, cx1) - Math.max(20, cx0), oz = Math.min(36, cz1) - Math.max(20, cz0);
      if (ox > 0 && oz > 0) { frac[j * n + i] = Math.min(1, frac[j * n + i] + ox * oz / (cell * cell)); top[j * n + i] = Math.max(top[j * n + i], 14); }
    }
  };
  const R = mundo(PLANO, { precip: chuva(40), cover, perm: () => .3 });
  R.config.microReliefMm = 20;
  passo(R, 120, 10);
  ok(R.exposedAt(28, 28) === 0 && R.exposedAt(50, 50) === 1, 'exposedAt: 0 sob o telhado, 1 fora');
  ok(R.cellAt(28, 28).W === 0 && R.cellAt(28, 28).S === 0, 'sob o telhado não acumula água (W=' + R.cellAt(28, 28).W + ')');
  ok(R.cellAt(50, 50).W > 1, 'a céu aberto acumula');
  ok(R.wetnessAt(28, 28) === 0 && R.wetnessAt(50, 50) > .5, 'wetnessAt coerente com a exposição');
  ok(R.cellAt(18.5, 28.5).W > R.cellAt(50, 50).W * .9, 'o beiral recebe mais água (escorrimento do telhado)');
  ok(near(R.coverTopAt(28, 28), 14, 1e-6) && R.coverTopAt(50, 50) < -1e8, 'coverTopAt: topo da cobertura');
  ok(fechamento(R) < 1e-5 * R.stats().rainMm, 'fechamento do balanço com cobertura');
  const n = 64, wet = new Uint8Array(n * n * 4), cov = new Uint8Array(n * n * 4);
  const info = R.pack(0, 0, n, wet, cov);
  const p = ((14) * n + 14) * 4;   // célula (28,28)
  const top = ((cov[p] * 256 + cov[p + 1]) / 65535) * 1024 - 200;
  ok(near(top, 14, .02) && cov[p + 2] === 255 && wet[p + 3] === 0, 'pack: topo da cobertura (16 bits) e exposição 0 sob o telhado (top=' + top.toFixed(3) + ')');
  ok(info.any > 0 && info.any <= 1 && Number.isFinite(info.mean), 'pack: any/mean válidos');
  /* mudança de objetos: refreshCover reabre a célula */
  R.bind({ cover: null }); R.refreshCover(); ok(R.exposedAt(28, 28) === 1, 'refreshCover: telhado removido reabre a célula');
}

/* ---------- determinismo por seed e save/load ---------- */
{
  const roda = seed => { const R = fresh(); R.seed = seed; R.bind({ height: BACIA, precip: chuva(25), perm: () => .3 }); R.setFocus(32, 32); R.prime(32, 32, 40); passo(R, 120, 10); R.bind({ precip: chuva(0) }); passo(R, 300, 6); return R; };
  const a = roda(7), b = roda(7), c = roda(8);
  ok(JSON.stringify(a.save()) === JSON.stringify(b.save()), 'determinismo: mesma seed = mesmo estado');
  ok(JSON.stringify(a.save()) !== JSON.stringify(c.save()), 'seeds diferentes dão microrrelevo diferente');
  const snap = JSON.parse(JSON.stringify(a.save()));
  ok(snap.version === 1 && snap.seed === 7 && Array.isArray(snap.chunks) && snap.chunks.length > 0, 'save: versionado, com seed e blocos');
  const R = fresh(); R.bind({ height: BACIA, precip: chuva(0), perm: () => .3 }); R.setFocus(32, 32);
  ok(R.load(snap) === true, 'load aceita o save');
  let maxD = 0; for (const [x, z] of [[33, 33], [40, 20], [10, 50], [50, 12], [33, 6]]) maxD = Math.max(maxD, Math.abs(R.wetnessAt(x, z) - a.wetnessAt(x, z)), Math.abs(R.puddleAt(x, z) - a.puddleAt(x, z)));
  ok(maxD < .01, 'save/load: ida e volta preserva molhado/poça (dif máx ' + maxD.toExponential(2) + ')');
  ok(near(R.stats().storedMm, a.stats().storedMm, 2e-3), 'save/load: água armazenada preservada (' + a.stats().storedMm.toFixed(3) + ' vs ' + R.stats().storedMm.toFixed(3) + ')');
  ok(R.seed === 7, 'save/load: seed restaurada');
  ok(R.load(null) === false && R.load({ version: 2, chunks: [] }) === false && R.load({ version: 1, chunks: [{ cx: 0, cz: 0, W: 'xx', S: '!!' }] }) === false, 'load rejeita lixo e versão errada');
  const Rr = fresh(); Rr.bind({ height: BACIA }); ok(Rr.load({ version: 1, seed: 'x', t: NaN, chunks: [] }) === true && Number.isFinite(Rr.t), 'load tolera campos inválidos');
}

/* ---------- entradas inválidas: sem NaN ---------- */
{
  const R = fresh();
  R.bind({ height: () => NaN, precip: () => NaN, perm: () => NaN });
  R.setEnv({ sun01: NaN, windMps: Infinity, humidity: -5, tempC: NaN }); R.setFocus(NaN, Infinity); R.setFocus(32, 32);
  R.advance(NaN, true); R.advance(-5, true); R.advance(Infinity, true); R.advance(1e9, true);
  R.prime(32, 32, NaN);
  const q = [R.wetnessAt(NaN, NaN), R.puddleAt(Infinity, 0), R.saturationAt(0, -Infinity), R.exposedAt(NaN, 1), R.puddleDepthMmAt(1e30, 1e30), R.evapRate({ sun01: NaN, windMps: NaN, humidity: NaN, tempC: NaN }), R.evapRate(null)];
  ok(q.every(Number.isFinite), 'entradas inválidas: consultas finitas (' + q.join(',') + ')');
  R.regional(NaN, true); R.setCell(NaN, NaN, NaN, NaN);
  const s = R.stats(); ok([s.rainMm, s.evapMm, s.lostMm, s.deepMm, s.storedMm].every(Number.isFinite) && s.storedMm >= 0, 'entradas inválidas: estatísticas finitas');
  const wet = new Uint8Array(16 * 16 * 4), cov = new Uint8Array(16 * 16 * 4); const i = R.pack(NaN, NaN, 16, wet, cov); ok(Number.isFinite(i.any) && Number.isFinite(i.mean), 'pack com entradas inválidas');
  ok(R.lightning(NaN, NaN) === null, 'relâmpago com entradas inválidas = null');
  const d = {}; R.derive(NaN, -3, d); ok(d.wet01 === 0 && d.puddle01 === 0 && d.sat01 === 0, 'derive(NaN,-3) = tudo 0');
}

/* ---------- secagem: sol e vento secam mais rápido que noite e umidade alta ---------- */
{
  const seco = { sun01: 1, windMps: 8, humidity: .45, tempC: 28 }, umido = { sun01: 0, windMps: 0, humidity: .95, tempC: 18 };
  const R = fresh();
  ok(R.evapRate(seco) > R.evapRate(umido) * 5, 'evaporação potencial: sol+vento >> noite+ar úmido (' + R.evapRate(seco).toFixed(2) + ' vs ' + R.evapRate(umido).toFixed(3) + ' mm/h)');
  ok(R.evapRate({ sun01: 1, windMps: 8, humidity: .6, tempC: 25 }) > R.evapRate({ sun01: 1, windMps: 0, humidity: .6, tempC: 25 }), 'o vento aumenta a evaporação');
  ok(R.evapRate({ sun01: 1, windMps: 2, humidity: .5, tempC: 25 }) > R.evapRate({ sun01: .2, windMps: 2, humidity: .5, tempC: 25 }), 'o sol aumenta a evaporação');
  ok(R.evapRate({ sun01: 1, windMps: 2, humidity: .5, tempC: 25 }) > R.evapRate({ sun01: 1, windMps: 2, humidity: .9, tempC: 25 }), 'a umidade do ar reduz a evaporação');
  const seca = env => { const W = mundo(BACIA, { precip: chuva(0), perm: () => .3, env }); W.regional(1, true); W.setCell(33, 33, 8, 3); passo(W, 600, 12); return W.stats().storedMm; };
  const a = seca(seco), b = seca(umido);
  ok(a < b * .75, 'simulado: sob sol+vento sobra bem menos água que de noite com ar úmido (' + a.toFixed(1) + ' vs ' + b.toFixed(1) + ')');
  const ps = (R2 => { R2.bind({ height: BACIA, precip: chuva(0), perm: () => .1 }); R2.setEnv(seco); R2.setFocus(32, 32); R2.prime(32, 32, 30); R2.setCell(33, 33, 8, 0); passo(R2, 300, 6); return R2.cellAt(33, 33).W; })(fresh());
  const pn = (R2 => { R2.bind({ height: BACIA, precip: chuva(0), perm: () => .1 }); R2.setEnv(umido); R2.setFocus(32, 32); R2.prime(32, 32, 30); R2.setCell(33, 33, 8, 0); passo(R2, 300, 6); return R2.cellAt(33, 33).W; })(fresh());
  ok(ps < pn, 'a poça encolhe mais rápido com sol+vento (' + ps.toFixed(2) + ' < ' + pn.toFixed(2) + ')');
}

/* ---------- água: mar recebe chuva e não acumula; escoamento chega ao mar ---------- */
{
  const H = (x, z) => x < 0 ? 5 : 10;
  const R = mundo(H, { precip: chuva(30), water: 6, perm: () => .1 }); passo(R, 120, 10);
  ok(R.cellAt(-10, 10).kind === 1 && R.cellAt(-10, 10).W === 0, 'célula de água não acumula');
  ok(fechamento(R) < 1e-5 * R.stats().rainMm, 'fechamento com água');
}

/* ---------- relâmpago e trovão ---------- */
{
  const R = fresh();
  ok(R.lightning(0, 0) === null, 'sem tempestade, sem raio');
  const e = R.lightning(10, 1);
  ok(e && Number.isFinite(e.dist) && e.dist >= 150 && e.dist <= 9000, 'raio: distância plausível (' + (e && e.dist.toFixed(0)) + ' m)');
  ok(e && near(e.tHear - e.strikeT, e.dist / 343, 1e-12), 'trovão atrasa dist/343 s (' + (e && (e.tHear - e.strikeT).toFixed(2)) + ' s)');
  ok(e && e.flash01 >= .4 && e.flash01 <= 1 && e.gain > 0 && e.gain <= 1, 'clarão e ganho limitados');
  ok(R.lightning(11, 1) === null && R.lightning(13, 1) === null, 'intervalo mínimo entre raios');
  ok(R.popThunder(10 + e.dist / 343 - .01).length === 0 && R.popThunder(10 + e.dist / 343 + .01).length === 1 && R.popThunder(1e9).length === 0, 'popThunder entrega só depois do atraso, uma vez');
  let n = 0, t = 100; for (let i = 0; i < 200; i++) { t += R.config.flashMinGapS + .01; if (t < 100 + 60) if (R.lightning(t, 1)) n++; }
  ok(n <= R.config.flashMaxPerMin, 'no máximo ' + R.config.flashMaxPerMin + ' raios por minuto (' + n + ')');
  const A = fresh(), B = fresh(), seq = X => { const o = []; for (let i = 0; i < 6; i++) { const v = X.lightning(i * 10, .8); o.push(v ? v.dist.toFixed(3) : 'x'); } return o.join(','); };
  ok(seq(A) === seq(B), 'raios determinísticos por seed');
  const near1 = fresh(), far1 = fresh(); let dn = 0, df = 0; for (let i = 0; i < 40; i++) { dn += near1.lightning(i * 12, 1).dist; df += far1.lightning(i * 12, .1).dist; }
  ok(dn < df, 'tempestade mais intensa = raios mais próximos (média ' + (dn / 40).toFixed(0) + ' < ' + (df / 40).toFixed(0) + ')');
}

/* ---------- orçamento por quadro ---------- */
{
  const R = fresh(); R.bind({ height: BACIA, precip: chuva(30), perm: () => .3 }); R.setFocus(32, 32);
  let maxCreated = 0, prev = 0;
  for (let i = 0; i < 40; i++) { R.advance(1 / 60); const c = R.stats().chunks; maxCreated = Math.max(maxCreated, c - prev); prev = c; }
  ok(maxCreated <= R.config.maxCreatePerAdvance, 'criação de blocos limitada por quadro (' + maxCreated + ')');
  let maxCells = 0; for (let i = 0; i < 60; i++) { R.advance(1 / 60); maxCells = Math.max(maxCells, R.stats().cellsLast); }
  ok(maxCells <= R.config.budgetCells + R.CHUNK * R.CHUNK, 'células processadas por quadro <= orçamento (' + maxCells + ' <= ' + (R.config.budgetCells + 1024) + ')');
  ok(R.stats().chunks > 10, 'janela preenchida (' + R.stats().chunks + ' blocos)');
}

/* ---------- consultas: bilinear contínua entre células e blocos ---------- */
{
  const R = mundo(BACIA, { precip: chuva(20), perm: () => .2 }); passo(R, 120, 8);
  let maxJump = 0, prev = R.wetnessAt(0, 33);
  for (let x = .05; x < 64; x += .05) { const v = R.wetnessAt(x, 33); maxJump = Math.max(maxJump, Math.abs(v - prev)); prev = v; }
  ok(maxJump < .06, 'wetnessAt é contínua entre células e blocos (salto máx ' + maxJump.toFixed(3) + ' por 5 cm)');
}

console.log(falhas ? '\n' + falhas + ' FALHA(S) em ' + total + ' verificações' : 'OK: ' + total + ' verificações passaram');
process.exit(falhas ? 1 : 0);
