// Bancada de testes da física de veículos (fora do jogo), com carros REAIS (assets/models/<id>/model.json).
//   node tools/test-car-physics.js                  carros de referência
//   node tools/test-car-physics.js br_sultan vw_gol    só esses
//   node tools/test-car-physics.js --all            todos (tabela resumida)
//   node tools/test-car-physics.js --baseline       grava a referência em tools/physics-baseline.json (carros de referência, modos gta4 e neon)
//   node tools/test-car-physics.js --check          compara com a referência e falha (código 1) se algo mudou
//   node tools/test-car-physics.js --params         handling por definição: cada parâmetro de CarPhysics.PARAMS muda uma métrica (não usa assets/)
//   node tools/test-car-physics.js --rollover       capotamento/impacto de carroceria (regime livre; não usa assets/; também roda no modo padrão)
//   --base-file <arquivo>                           com --baseline/--check: usa outro arquivo de referência
'use strict';
const fs = require('fs'), path = require('path');
const CP = require('../js/entities/car-physics-core.js');
const root = path.resolve(__dirname, '..');
// eixos de tração/esterço salvos pelo inspetor (o jogo aplica em c.drivetrain)
const drivetrains = (() => { try { return JSON.parse(fs.readFileSync(path.join(root, 'data/vehicle-drivetrains.json'), 'utf8')).models || {}; } catch (e) { return {}; } })();
// modo da física: --modo gta4 (padrão) ou --modo neon; a tabela do GTA IV vem de assets/physics/gta4-handling.json (gerada por engine/tools/gta4-handling.js)
{ const mi = process.argv.indexOf('--modo'); CP.setMode(mi > 0 ? process.argv[mi + 1] : 'neon'); const tf = path.join(root, 'assets/physics/gta4-handling.json'); if (fs.existsSync(tf)) CP.setGTA4(JSON.parse(fs.readFileSync(tf, 'utf8'))); }
const flat = (grip = 1, name = 'asfalto') => () => ({ height: 0.06, name, grip, rolling: name === 'asfalto' ? 0 : 0.45, gx: 0, gz: 0 });
const slope = deg => { const t = Math.tan(deg * Math.PI / 180); return (x, z) => ({ height: 0.06 + z * t, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: t }); };

function load(id) {
  const man = JSON.parse(fs.readFileSync(path.join(root, 'assets/models', id, 'model.json'), 'utf8'));
  return { id, drivetrain: drivetrains[id.toLowerCase()], name: man.name, kind: man.kind, len: man.dims.len, dims: man.dims, physicsCfg: man.physics || null, service: man.service || (man.physics && man.physics.service),
    wheels: man.wheels.map(w => ({ x: w.pos[0], y: w.pos[1], z: w.pos[2], r: w.r, front: w.front })) };
}
function make(M, sample, speed = 0, h = 0) {
  const c = { x: 0, z: 0, h, speed, steer: 0, kind: M.kind, len: M.len, modelId: M.id, dims: M.dims, physicsCfg: M.physicsCfg, service: M.service, drivetrain: M.drivetrain, wr: M.wheels[0].r };
  CP.create(c, M.wheels.map(w => ({ ...w })), {}, sample); return c;
}
function run(c, secs, inputFn, sample, onStep) { const dt = CP.STEP; for (let t = 0; t < secs; t += dt) { CP.step(c, inputFn(t, c), dt, sample); if (onStep) onStep(t, c); } }
const f = (v, n = 1) => (+v).toFixed(n), kmh = v => (v * 3.6).toFixed(0), deg = r => (r * 57.3).toFixed(0);
const hold = (c, v) => c.speed < v ? 0.6 : 0.1;       // mantém velocidade

function bench(M) {
  const S = flat(), r = {};
  let c = make(M, S), t100 = null;
  run(c, 40, () => ({ throttle: 1 }), S, (t, cc) => { if (t100 === null && cc.speed * 3.6 >= 100) t100 = t; });
  r.t100 = t100; r.vtop = c.speed;
  c = make(M, S, 100 / 3.6); let dist = 0, stop = null;
  run(c, 12, () => ({ brake: 1 }), S, (t, cc) => { if (stop === null) { dist += cc.speed * CP.STEP; if (cc.speed < 0.3) stop = t; } }); r.brake100 = dist;
  // aderência em regime (volante cheio, mantendo a velocidade): g laterais e quanto o carro "anda de lado"
  for (const v of [60, 100]) { c = make(M, S, v / 3.6); let g = 0, b = 0, cnt = 0;
    run(c, 4, (t, cc) => ({ throttle: hold(cc, v / 3.6), steer: 1 }), S, (t, cc) => { if (t > 2) { g += Math.abs(cc.physics.yawV * cc.speed) / 9.81; b = Math.max(b, Math.abs(cc.physics.beta)); cnt++; } });
    r['g' + v] = g / cnt; r['b' + v] = b; r['v' + v] = c.speed * 3.6; }
  // raio de giro a 15 km/h
  c = make(M, S, 15 / 3.6); let yaw = 0, k = 0; run(c, 4, (t, cc) => ({ throttle: hold(cc, 15 / 3.6), steer: 1 }), S, (t, cc) => { if (t > 2) { yaw += Math.abs(cc.physics.yawV); k++; } }); r.radius = (15 / 3.6) / (yaw / k);
  // resposta da direção a 80 km/h: tempo até 63% do giro final
  c = make(M, S, 80 / 3.6); let tr = null; const yawF = (() => { const cc = make(M, S, 80 / 3.6); run(cc, 2.5, (t, q) => ({ throttle: hold(q, 80 / 3.6), steer: 0.5 }), S); return Math.abs(cc.physics.yawV); })();
  run(c, 2.5, (t, cc) => ({ throttle: hold(cc, 80 / 3.6), steer: 0.5 }), S, (t, cc) => { if (tr === null && Math.abs(cc.physics.yawV) > yawF * 0.63) tr = t; }); r.resp = tr;
  // curva rápida soltando o acelerador (tendência de rodar): deriva máxima
  c = make(M, S, 110 / 3.6); let bmax = 0; run(c, 3, (t) => ({ throttle: t < 1 ? 0.5 : 0, steer: 1 }), S, (t, cc) => { bmax = Math.max(bmax, Math.abs(cc.physics.beta)); }); r.liftBeta = bmax;
  // freio de mão a 60 km/h com volante: quanto gira em 1,2 s
  c = make(M, S, 60 / 3.6); const h0 = c.h; run(c, 1.2, (t) => ({ steer: 1, handbrake: t < 0.6 }), S); r.hb = Math.abs(c.h - h0);
  // saída de traseira no acelerador (30 km/h, pé embaixo, volante cheio)
  c = make(M, S, 30 / 3.6); let pb = 0; run(c, 2.5, () => ({ throttle: 1, steer: 1 }), S, (t, cc) => { pb = Math.max(pb, Math.abs(cc.physics.beta)); }); r.powerBeta = pb;
  // slalom a 90 km/h
  c = make(M, S, 90 / 3.6); let sb = 0, roll = 0; run(c, 6, (t, cc) => ({ throttle: hold(cc, 25), steer: Math.sin(t * 2.4) }), S, (t, cc) => { sb = Math.max(sb, Math.abs(cc.physics.beta)); roll = Math.max(roll, Math.abs(cc.physics.roll)); }); r.slalomBeta = sb; r.roll = roll;
  // rampa 20°
  { const SL = slope(20); c = make(M, SL); run(c, 10, () => ({ throttle: 1 }), SL); r.ramp = c.z; }
  // terra
  { const T = flat(0.7, 'terra'); c = make(M, T, 60 / 3.6); let g = 0, cnt = 0; run(c, 4, (t, cc) => ({ throttle: hold(cc, 60 / 3.6), steer: 1 }), T, (t, cc) => { if (t > 2) { g += Math.abs(cc.physics.yawV * cc.speed) / 9.81; cnt++; } }); r.gDirt = g / cnt; }
  r.cfg = c.physics.cfg; return r;
}
function benchBike(M) {
  const S = flat(), r = {}; let c = make(M, S), t100 = null;
  run(c, 40, () => ({ throttle: 1 }), S, (t, cc) => { if (t100 === null && cc.speed * 3.6 >= 100) t100 = t; }); r.t100 = t100; r.vtop = c.speed;
  c = make(M, S, 100 / 3.6); let dist = 0, stop = null; run(c, 12, () => ({ brake: 1 }), S, (t, cc) => { if (stop === null) { dist += cc.speed * CP.STEP; if (cc.speed < 0.3) stop = t; } }); r.brake100 = dist;
  for (const v of [25, 60]) { c = make(M, S, v / 3.6); let y = 0, n = 0; run(c, 4, (t, cc) => ({ throttle: hold(cc, v / 3.6), steer: 1 }), S, (t, cc) => { if (t > 2) { y += Math.abs(cc.physics.yawV); n++; } }); r['r' + v] = c.speed / (y / n); r['g' + v] = (y / n) * c.speed / 9.81; r['lean' + v] = Math.abs(c.physics.roll); }
  r.cfg = c.physics.cfg; return r;
}
/* ---------- handling por definição (--params): carro sintético, nos dois modos ---------- */
function testParams() {
  const assert = require('assert'), VehicleDefs = require('../js/entities/vehicle-defs.js');
  const DIMS = { height: 1.5, width: 1.8, len: 4.4 };
  const WHEELS = [[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => ({ x, y: 0.33, z, r: 0.33, front: z > 0 }));
  const S = flat(), dirt = flat(0.5, 'terra');
  const car = (o, kmhStart = 0, S2 = S, wheels = WHEELS) => {
    const { drive, steer, ...handling } = o || {};
    const c = { x: 0, z: 0, h: 0, speed: kmhStart / 3.6, steer: 0, kind: 'car', len: DIMS.len, modelId: 'teste', dims: DIMS, wr: 0.33,
      drivetrain: drive || steer ? { drive, steer } : undefined, handlingOverrides: Object.keys(handling).length ? handling : null };
    CP.create(c, wheels.map(w => ({ ...w })), {}, S2); return c;
  };
  const sim = (c, secs, input, S2 = S, each) => run(c, secs, typeof input === 'function' ? input : () => input, S2, each);
  const peak = (c, secs, input, read, S2) => { let m = 0; sim(c, secs, input, S2, (t, cc) => { m = Math.max(m, Math.abs(read(cc))); }); return m; };
  const keep = (v, steer) => (t, c) => ({ throttle: hold(c, v / 3.6), steer });
  const M = {
    speed: secs => o => { const c = car(o); sim(c, secs, { throttle: 1 }); return c.speed; },
    reverse: o => { const c = car(o); sim(c, 10, { throttle: -1 }); return -c.speed; },
    yawEarly: o => { const c = car(o, 60); sim(c, 0.25, keep(60, 1)); return c.physics.yawV; },
    yawSteady: o => { const c = car(o, 80); sim(c, 3, keep(80, 1)); return c.physics.yawV; },
    roll: o => { const c = car(o, 60); return peak(c, 3, keep(60, 1), q => q.physics.roll); },
    pitch: o => { const c = car(o, 80); return peak(c, 1.5, { brake: 1 }, q => q.physics.pitch); },
    braking: o => { const c = car(o, 100); sim(c, 2, { brake: 1 }); return c.speed; },
    brakeTurn: o => { const c = car(o, 90); sim(c, 1.5, { brake: 1, steer: 1 }); return c.h; },
    gearBrake: o => { const c = car(o); let m = 0; sim(c, 20, { throttle: 1 }, S, (t, q) => { m = Math.max(m, q.physics.gear); }); return m; },
    rpmMax: o => { const c = car(o); return peak(c, 10, { throttle: 1 }, q => q.physics.rpm); },
    rpmIdle: o => { const c = car(o); sim(c, 2, {}); return c.physics.rpm; },
    handTurn: o => { const c = car(o, 60); sim(c, 1.2, t => ({ steer: 1, handbrake: t < 0.8 })); return c.h; },
    handStop: o => { const c = car(o, 60); sim(c, 1.5, { handbrake: true }); return c.speed; },
    lowTurn: o => { const c = car(o, 6); sim(c, 3, keep(6, 1)); return c.physics.yawV; },
    wheel: o => { const c = car(o); sim(c, 0.08, { steer: 1 }); return c.steer; },
    wheelFast: o => { const c = car(o, 90); sim(c, 1.5, keep(90, 1)); return c.steer; },
    powerTurn: o => { const c = car(o, 30); sim(c, 2, { throttle: 1, steer: 1 }); return c.h; },
    drop: o => { const c = car(o); c.physics.y += 0.5; let sum = 0; sim(c, 3, {}, S, (t, q) => { sum += Math.abs(q.physics.y - q.physics.cfg.cg - 0.06) * CP.STEP; }); return sum; },
    coast: o => { const c = car(o, 120); sim(c, 4, {}); return c.speed; },
    counter: o => { const c = car(o, 60); c.physics.vx = 4; sim(c, 0.1, {}); return c.steer; },
    bottomOut: o => { const c = car(o); c.physics.vy = -6; let low = 9; sim(c, 1, {}, S, (t, q) => { low = Math.min(low, q.physics.y - q.physics.cfg.cg); }); return low; },
    sway: o => { const c = car(o); c.physics.rollV = 1; let s = 0; sim(c, 1, {}, S, (t, q) => { s += Math.abs(q.physics.roll) * CP.STEP; }); return s; },
    nod: o => { const c = car(o); c.physics.pitchV = 1; let s = 0; sim(c, 1, {}, S, (t, q) => { s += Math.abs(q.physics.pitch) * CP.STEP; }); return s; },
    dirtTurn: o => { const c = car(o, 60, dirt); sim(c, 3, keep(60, 1), dirt); return c.physics.yawV; }
  };
  const strong = { maxForce: 20000, power: 400000 };
  // [valor A, valor B, métrica, ajustes extras do cenário]
  const CASES = {
    mass: [900, 2800, M.speed(4)], yawInertia: [1200, 6000, M.yawEarly], cgHeight: [0.35, 0.9, M.roll], frontWeight: [0.38, 0.62, M.yawSteady],
    power: [40000, 300000, M.speed(8)], maxForce: [2500, 9000, M.speed(1.5)], maxSpeed: [20, 60, M.speed(40)], reverseSpeed: [3, 15, M.reverse],
    drive: ['front', 'rear', M.powerTurn, strong], awdFront: [0.1, 0.9, M.powerTurn, Object.assign({ drive: 'all', tractionControl: 0.4 }, strong)],
    gears: [3, 7, M.gearBrake], redline: [4000, 9000, M.rpmMax], idle: [600, 1500, M.rpmIdle],
    brakeDecel: [4, 11, M.braking], brakeFront: [0.3, 0.8, M.brakeTurn], handbrakeGrip: [0.1, 0.9, M.handTurn], handbrakeForce: [0.1, 1, M.handStop],
    steer: ['front', 'all', M.lowTurn], steerLock: [15, 45, M.lowTurn], steerRate: [60, 400, M.wheel],
    gripFront: [0.6, 1.3, M.yawSteady], gripRear: [0.8, 1.6, M.yawSteady], slideGrip: [0.4, 0.95, M.handTurn], peakSlip: [4, 16, M.wheelFast], relaxLength: [0, 1.5, M.yawEarly], offroad: [false, true, M.dirtTurn],
    springSag: [0.06, 0.2, M.roll], springFront: [0.3, 0.7, M.pitch], travel: [0.08, 0.35, M.bottomOut], dampingCompression: [0.1, 1.2, M.drop], dampingRebound: [0.1, 1.2, M.drop],
    rollDamping: [0.5, 8, M.sway], pitchDamping: [0.5, 8, M.nod], weightTransfer: [0.2, 1.5, M.roll], rollStop: [0, 1, M.roll],
    drag: [0.5, 6, M.coast], rollingResistance: [0.005, 0.08, M.coast],
    stability: [0, 1, M.powerTurn, Object.assign({ tractionControl: 0.35 }, strong)], counterSteer: [0, 1, M.counter], tractionControl: [0.1, 1, M.powerTurn, strong]
  };
  assert.deepStrictEqual(Object.keys(CASES).sort(), CP.PARAMS.map(d => d.key).sort(), 'todo parâmetro publicado precisa de um caso (e vice-versa)');
  for (const d of CP.PARAMS) assert(d.label && d.group && ['hot', 'rebuild', 'respawn'].includes(d.apply) && (d.type !== 'number' || d.min < d.max), d.key + ': ficha incompleta');
  const same = (a, b) => Math.abs(a - b) <= Math.max(1e-6, 1e-6 * Math.abs(a));
  const all = o => [M.speed(6), M.yawSteady, M.roll, M.pitch, M.braking, M.handTurn, M.drop, M.counter, M.rpmMax, M.bottomOut].map(m => m(o));
  const table = [];
  for (const mode of ['gta4', 'neon']) {
    CP.setMode(mode);
    const info = CP.describe(car()), plain = all();
    assert.strictEqual(info.length, CP.PARAMS.length);
    assert.deepStrictEqual(CP.configFor(Object.assign(car(), { handlingOverrides: {} })), CP.configFor(car()), 'sem ajuste a configuração não muda');
    for (const [key, [a, b, metric, extra]] of Object.entries(CASES)) {
      const va = metric({ ...extra, [key]: a }), vb = metric({ ...extra, [key]: b });
      assert(Number.isFinite(va) && Number.isFinite(vb) && Math.abs(va - vb) > Math.max(1e-4, 0.01 * Math.abs(va)), mode + ' ' + key + ' não mudou a métrica: ' + va + ' / ' + vb);
      table.push(mode + ' ' + key.padEnd(20) + String(a).padStart(6) + ' -> ' + va.toFixed(3).padStart(9) + '   ' + String(b).padStart(6) + ' -> ' + vb.toFixed(3).padStart(9));
      /* o valor efetivo informado é o que o solver usa: repetir o próprio valor não muda nada (unidade e padrão certos) */
      const d = info.find(x => x.key === key);
      assert(d.origin !== 'definition' && d.value !== undefined, key + ': valor efetivo ausente');
      all({ [key]: d.value }).forEach((v, i) => assert(same(plain[i], v), mode + ' ' + key + '=' + d.value + ' (valor atual) mudou o carro: ' + plain[i] + ' / ' + v));
      const now = CP.describe(car({ [key]: b })).find(x => x.key === key);
      assert(d.type === 'number' ? same(now.value, b) : now.value === b, mode + ' ' + key + ': efetivo ' + now.value + ' != ' + b);
      if (b !== d.value) assert.strictEqual(now.origin, 'definition', key);
    }
  }
  /* valor absoluto: o mesmo nos dois modos, inclusive depois de trocar de modo com o carro criado (F7) */
  const wanted = Object.fromEntries(CP.PARAMS.filter(d => d.type === 'number').map(d => [d.key, CASES[d.key][1]]));
  CP.setMode('gta4'); const c = car(wanted), read = () => Object.fromEntries(CP.describe(c).filter(d => d.type === 'number').map(d => [d.key, +d.value.toFixed(6)]));
  const iv = read(); CP.setMode('neon'); CP.reconfig(c); const neon = read();
  assert.deepStrictEqual(iv, wanted); assert.deepStrictEqual(neon, wanted);
  /* derivados: só quando o valor próprio não foi definido */
  const base = CP.configFor(car()), heavy = CP.configFor(car({ mass: base.mass * 2 }));
  assert(same(heavy.iy, base.iy * 2)); assert(CP.configFor(car({ maxSpeed: 90 })).power > base.power);
  assert.strictEqual(CP.configFor(car({ maxSpeed: 20 })).power, base.power);
  /* arquivo editado à mão: tipo errado e chave desconhecida são ignorados, fora da faixa é limitado */
  const bad = CP.configFor(car({ mass: 'NaN', power: NaN, gears: 99, offroad: 3, naoExiste: 1 }));
  assert(bad.mass === base.mass && bad.power === base.power && bad.gearN === 10 && bad.offroad === base.offroad);
  /* moto fica de fora */
  const bike = { x: 0, z: 0, h: 0, speed: 0, steer: 0, kind: 'bike', len: 2, modelId: 'moto', dims: DIMS, handlingOverrides: { mass: 5000 } };
  assert(CP.configFor(bike).mass < 400 && CP.describe(bike).length === 0);
  /* raio de roda (definição "wheels"): o visual guarda o raio de origem para escalar, e o pneu continua encostando no chão */
  VehicleDefs.set({ version: 1, vehicles: { teste: { asset: 'teste', wheels: { 0: { radius: 0.42 }, 1: { radius: 0.42 }, 2: { radius: 0.42 }, 3: { radius: 0.42 } }, handling: { drive: 'front', mass: 1500 } } } });
  const man = VehicleDefs.apply({ id: 'teste', wheels: WHEELS.map(w => ({ pos: [w.x, w.y, w.z], r: w.r, front: w.front })) }, 'teste');
  assert.deepStrictEqual(man.handlingOverrides, { mass: 1500 }); assert.deepStrictEqual(man.axes, { drive: 'front' });
  assert(man.wheels.every(w => w.r === 0.42 && w.baseR === 0.33));
  for (const r of [0.33, 0.42]) {
    const q = car(null, 0, S, WHEELS.map(w => ({ ...w, r }))); sim(q, 6, {});
    for (const w of q.physics.wheels) { const bottom = CP.point(q, { x: w.x, y: w.y + w.offset, z: w.z }).y - w.r; assert(Math.abs(bottom - 0.06) < 0.03, 'pneu fora do chão com raio ' + r + ': ' + bottom); }
  }
  /* edição ao vivo: retune num carro andando = carro recém-criado com os mesmos ajustes, sem pular nem perder velocidade */
  for (const mode of ['gta4', 'neon']) {
    CP.setMode(mode);
    const c = car(null, 60);
    sim(c, 2, keep(60, 0.3));
    const p = c.physics, origin = () => { const o = CP.rotate({ x: 0, y: p.cfg.cg, z: p.centerZ }, c.h, p.pitch, p.roll); return [c.x - o.x, p.y - o.y, c.z - o.z]; };
    assert.strictEqual(CP.retune(c), null, mode + ': sem mudança não refaz nada');
    const before = origin(), speed = [p.vx, p.vy, p.vz, p.yawV], handling = { mass: 2600, cgHeight: 0.8, frontWeight: 0.6, springSag: 0.15, brakeDecel: 5 };
    c.handlingOverrides = handling; c.drivetrain = { drive: 'all' };
    assert.strictEqual(CP.retune(c), 'rebuild');
    origin().forEach((v, i) => assert(Math.abs(v - before[i]) < 1e-9, mode + ': o modelo saiu do lugar'));
    assert.deepStrictEqual([p.vx, p.vy, p.vz, p.yawV], speed);
    const fresh = car({ ...handling, drive: 'all' }).physics;
    assert.deepStrictEqual(p.cfg, fresh.cfg, mode + ': configuração diferente de um carro novo');
    for (const k of ['centerZ', 'a', 'b', 'ix', 'iy', 'iz']) assert(same(p[k], fresh[k]), mode + ' ' + k);
    sim(c, 4, {});
    assert(Math.abs(p.y - p.cfg.cg - 0.06) < 0.08 && Math.abs(p.roll) < 0.05, mode + ': não assentou depois da troca');
    c.handlingOverrides = { ...handling, brakeDecel: 11 };
    assert.strictEqual(CP.retune(c), 'hot');
    c.handlingOverrides = null; c.drivetrain = null; CP.retune(c);
    assert.deepStrictEqual(p.cfg, car().physics.cfg, mode + ': voltar ao original');
  }
  if (process.argv.includes('--verbose')) console.log(table.join('\n'));
  console.log('OK: ' + CP.PARAMS.length + ' parâmetros de handling mudam uma métrica (modos gta4 e neon)');
}
/* ---------- capotamento / impacto de carroceria (--rollover; roda também no modo padrão): carro sintético, sem assets/ ---------- */
function testRollover() {
  const assert = require('assert'), dt = CP.STEP, G = 9.81, PI = Math.PI;
  const DIMS = { height: 1.5, width: 1.8, len: 4.4 };
  const WHEELS = [[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => ({ x, y: 0.33, z, r: 0.33, front: z > 0 }));
  const S = flat(), grass = flat(0.5, 'grama'), GY = 0.06;
  const car = (handling, S2 = S) => { const c = { x: 0, z: 0, h: 0, speed: 0, steer: 0, kind: 'car', len: DIMS.len, modelId: 'teste', dims: DIMS, wr: 0.33, handlingOverrides: handling || null }; CP.create(c, WHEELS.map(w => ({ ...w })), {}, S2); return c; };
  const sim = (c, secs, input, S2 = S, each, step = dt) => { for (let t = 0; t < secs; t += step) { CP.step(c, input || {}, step, S2); if (each) each(t, c); } };
  const sane = p => [p.vx, p.vy, p.vz, p.yawV, p.pitchV, p.rollV, p.roll, p.pitch, p.y].every(Number.isFinite);
  const roofY = p => GY + p.body.top - p.cfg.cg;                         // altura do centro de massa com o teto encostando no chão (de cabeça para baixo)
  const energy = (p, y0) => 0.5 * p.cfg.mass * (p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) + p.cfg.mass * G * (p.y - y0) + 0.5 * (p.ix * p.pitchV ** 2 + p.iy * p.yawV ** 2 + p.iz * p.rollV ** 2);
  const settle = (c, secs, step = dt) => { let t = 0; for (; t < secs; t += step) { CP.step(c, {}, step, S); if (c.physics.flipRest) break; } return t; };
  for (const mode of ['neon', 'gta4']) {
    CP.setMode(mode);
    /* 1) sem regressão: slalom a 90 km/h não entra no regime livre */
    { const c = car(), p = c.physics; c.speed = p.vz = 90 / 3.6; let roll = 0, free = false;
      for (let t = 0; t < 6; t += dt) { CP.step(c, { throttle: c.speed < 25 ? 0.6 : 0.1, steer: Math.sin(t * 2.4) }, dt, S); roll = Math.max(roll, Math.abs(p.roll)); free = free || p.rolling; }
      assert(roll < CP.ROLLOVER.free && !free && !p.hits.length, mode + ' slalom entrou no regime livre: ' + roll); }
    /* 2) rotação livre no ar: dá várias voltas sem trava de ângulo e conserva o momento angular (amortecimento pequeno) */
    { const c = car(), p = c.physics; p.y = 300; p.rollV = 6; let turned = 0, last = p.roll;
      sim(c, 1.2, null, S, (t, q) => { let d = q.physics.roll - last; if (d > PI) d -= 2 * PI; if (d < -PI) d += 2 * PI; turned += Math.abs(d); last = q.physics.roll; if (Math.abs(t - 1) < dt / 2) assert(Math.abs(q.physics.rollV - 6) / 6 < 0.05, mode + ' momento angular não conservado: ' + q.physics.rollV); });
      assert(turned > 2 * PI && sane(p) && Math.abs(p.roll) <= PI + 1e-9, mode + ' não girou livre: ' + turned); }
    /* 3) queda no teto e de lado: repouso estável, sem endireitar sozinho */
    { const c = car(), p = c.physics; p.roll = PI; p.y = 2.4; p.vz = 2;
      const t = settle(c, 6), touched = p.hits.some(h => h.kind === 'roof');
      assert(p.flipRest && t < 6 && sane(p) && p.upDot < -0.65 && Math.abs(p.roll) > 2.5 && touched && p.state === 'inverted', mode + ' teto: t=' + t.toFixed(2) + ' up=' + p.upDot.toFixed(2) + ' ' + p.state);
      const y0 = p.y; sim(c, 3); assert(p.flipRest && p.y === y0 && Math.abs(p.roll) > 2.5, mode + ' invertido não ficou parado'); }
    for (const roll0 of [PI / 2, -PI / 2]) { const c = car(), p = c.physics; p.roll = roll0; p.y = 1.2; p.vx = 1;
      const t = settle(c, 8);
      /* repouso de lado; no modo GTA IV (centro de massa baixo) a queda pode balançar para o teto ou de volta para as rodas, o que é físico (nunca por endireitar automático) */
      const side = p.flipRest && Math.abs(p.upDot) < 0.65 && p.state === 'side', other = p.flipRest && p.state === 'inverted' || !p.flipRest && !p.rolling && Math.abs(p.roll) < 0.1;
      assert(sane(p) && (side || (other && mode === 'gta4')), mode + ' lado: t=' + t.toFixed(2) + ' up=' + p.upDot.toFixed(2) + ' ' + p.state); }
    /* 4) queda em pé: continua no código normal (mesmo impacto de antes, sem evento de teto) */
    { const run = off => { const c = car(), p = c.physics; if (off) p.cfg.rollover = false; p.y += 1; let imp = 0;
        sim(c, 3, null, S, (t, q) => { imp = Math.max(imp, q.physics.impact); q.physics.impact = 0; });
        assert(!p.rolling && !p.hits.length && Math.abs(p.roll) < 0.05, mode + ' queda em pé entrou no regime livre'); return [imp, p.y, p.pitch]; };
      const a = run(false), b = run(true); assert.deepStrictEqual(a, b, mode + ' queda em pé mudou'); assert(a[0] > 2, 'sem impacto de pouso'); }
    /* 5) energia: nunca sobe entre passos (cada quique só perde) e o quique é baixo */
    { const c = car(), p = c.physics; p.roll = PI; p.y = roofY(p) + 2.4; p.vz = 0.5; const y0 = roofY(p), E0 = energy(p, y0), drop = 2.4; let prev = E0, worst = 0, bounce = 0, hit = false, ymin = p.y;
      sim(c, 4, null, S, (t, q) => { const E = energy(q.physics, y0); worst = Math.max(worst, E - prev); prev = E; hit = hit || q.physics.bodyContact; if (hit) { ymin = Math.min(ymin, q.physics.y); bounce = Math.max(bounce, q.physics.y - ymin); } });
      assert(hit && worst < 0.003 * E0 && prev < 0.05 * E0, mode + ' energia subiu: passo ' + worst.toFixed(0) + ' J, final ' + (prev / E0).toFixed(3) + ' de E0');
      assert(bounce < 0.15 * drop, mode + ' quique alto: ' + bounce.toFixed(3)); }
    /* 6) atrito de Coulomb: deslize de teto a 15 m/s para em ~ v²/(2·mu·g); em grama (mu menor) desliza mais */
    { const dist = (S2, mu) => { const c = car(null, S2), p = c.physics; p.roll = PI; p.y = roofY(p) + 0.004; p.vz = 15; const z0 = c.z;
        for (let t = 0; t < 12 && Math.hypot(p.vx, p.vz) > 0.3; t += dt) CP.step(c, {}, dt, S2);
        const d = c.z - z0, exp = 15 * 15 / (2 * mu * G); assert(Math.abs(d - exp) / exp < 0.25, mode + ' deslize de teto: ' + d.toFixed(1) + ' m, esperado ' + exp.toFixed(1)); return d; };
      const a = dist(S, CP.ROLLOVER.mu), g = dist(grass, CP.ROLLOVER.muSoft); assert(g > a * 1.3, mode + ' grama não desliza mais: ' + a.toFixed(1) + ' / ' + g.toFixed(1)); }
    /* 7) tropeço (meio-fio): 60 km/h com 14 m/s de deslize lateral, o impulso trava as rodas de um lado. Capota com cg alto/estreito, não com cg baixo */
    { const trip = (h, secs) => { const c = car(h), p = c.physics, cg = p.cfg.cg; c.speed = p.vz = 60 / 3.6; p.vx = 14; let mr = 0;
        const j = p.cfg.mass * p.vx / (1 + p.cfg.mass * cg * cg / p.iz); CP.kick(c, -j, 0, 0, 0, -cg, 0);          // impulso lateral na altura do chão
        sim(c, secs, { throttle: 0.2 }, S, () => { mr = Math.max(mr, Math.abs(p.roll)); });
        assert(sane(p)); return { mr, p, ssf: p.track / (2 * cg) }; };
      const hi = trip({ cgHeight: 0.95 }, 4), lo = trip({ cgHeight: 0.4 }, 6);
      assert(hi.ssf < 1.2 && hi.mr > PI / 2 && lo.mr < PI / 2, mode + ' tropeço: cg alto ' + hi.mr.toFixed(2) + ' rad, cg baixo ' + lo.mr.toFixed(2) + ' rad');
      assert(!lo.p.rolling && Math.abs(lo.p.roll) < 0.1, mode + ' cg baixo não voltou ao normal depois do tropeço'); }
    /* 8) sem contato fantasma: de cabeça para baixo as rodas não tocam, não puxam e não empurram */
    { const c = car(), p = c.physics; p.roll = PI; p.y = roofY(p) + 1; let bad = 0, steps = 0;
      sim(c, 3, { throttle: 1, steer: 1 }, S, () => { steps++; if (p.wheels.some(w => w.contact || w.load || w.fLon || w.fLat) || p.grounded) bad++; });
      assert(bad === 0 && steps > 0, mode + ' contato fantasma das rodas invertido: ' + bad); }
    /* 9) dano: um evento por quique; raspagem e repouso não geram evento; impacto compatível (p.impact) */
    { const c = car(), p = c.physics; p.roll = PI; p.y = roofY(p) + 0.004; p.vz = 15; sim(c, 2);
      assert(p.hits.length === 0 && p.scrape > 0, mode + ' raspagem: eventos ' + p.hits.length + ', scrape ' + p.scrape);
      const d = car(), q = d.physics; q.roll = PI; q.y = roofY(q) + 1.5; q.vz = 1; let impact = 0;
      sim(d, 5, null, S, () => { impact = Math.max(impact, q.impact); q.impact = 0; });
      const events = q.hits.length;
      assert(events >= 1 && events <= 3 && q.hits[0].kind === 'roof' && q.hits[0].j > 0 && impact > 1 && q.hits[0].dv > 1, mode + ' eventos de teto: ' + events);
      sim(d, 10); assert(q.hits.length === events && q.flipRest, mode + ' repouso gerou eventos novos'); }
    /* 10) passo de tempo: STEP e 2·STEP chegam ao mesmo estado final */
    for (const roll0 of [PI, PI / 2]) { const end = step => { const c = car(), p = c.physics; p.roll = roll0; p.y = 1.6; p.vz = 2; settle(c, 8, step); return p; };
      const a = end(dt), b = end(2 * dt), diff = Math.abs(Math.abs(a.roll) - Math.abs(b.roll));
      assert(a.state === b.state && a.flipRest && b.flipRest && diff < 0.1 * Math.max(Math.abs(a.roll), 1), mode + ' passo de tempo (' + roll0.toFixed(2) + '): ' + a.state + ' ' + a.roll.toFixed(2) + ' / ' + b.state + ' ' + b.roll.toFixed(2)); }
    /* 11) batida lateral (crashKick, como o jogo faz depois de collide): forte capota cg alto; leve ou cg baixo não */
    { const crash = (h, dv) => { const c = car(h), p = c.physics; c.speed = p.vz = 0; CP.crashKick(c, 1, 0, dv); let mr = 0;
        sim(c, 4, {}, S, () => { mr = Math.max(mr, Math.abs(p.roll)); }); assert(sane(p)); return mr; };
      const hi = crash({ cgHeight: 0.95 }, 12), lo = crash({ cgHeight: 0.4 }, 12), soft = crash({ cgHeight: 0.95 }, 4);
      assert(hi > PI / 2 && lo < PI / 2 && soft < PI / 2, mode + ' batida lateral: alto ' + hi.toFixed(2) + ', baixo ' + lo.toFixed(2) + ', leve ' + soft.toFixed(2)); }
  }
  CP.setMode('neon');
  console.log('OK: capotamento (regime livre): rotação livre, repouso de teto/lado, energia, atrito, tropeço, sem contato fantasma, dano e passo de tempo (modos neon e gta4)');
}
if (process.argv.includes('--rollover')) { testRollover(); return; }
if (process.argv.includes('--params')) { testParams(); return; }

const ids = process.argv.slice(2).filter((a, i, A) => !a.startsWith('--') && A[i - 1] !== '--modo' && A[i - 1] !== '--base-file');
const all = process.argv.includes('--all');
const REF = ['honda_biz', 'moto_rocam', 'moto_moto_esportiva', 'br_pcj600', 'br_faggio', 'br_sanchez', 'moto_moto_custom', 'pmsp_moto_pm_sp', 'vw_gol', 'vw_fusca', 'palio_rp', 'br_sultan', 'br_voodoo', 'br_admiral', 'br_infernus', 'br_sentinel', 'hilux_tor', 'br_sadler', 'br_bus', 'br_linerun'];
const list = all ? fs.readdirSync(path.join(root, 'assets/models')).filter(id => { try { const m = JSON.parse(fs.readFileSync(path.join(root, 'assets/models', id, 'model.json'))); return m.kind !== 'prop' && m.wheels && m.wheels.length >= 2; } catch (e) { return false; } }) : (ids.length ? ids : REF).filter(id => fs.existsSync(path.join(root, 'assets/models', id, 'model.json')));

/* ---------- linha de base (--baseline / --check) ---------- */
const BASE_FILE = (i => i > 0 ? path.resolve(process.argv[i + 1]) : path.join(__dirname, 'physics-baseline.json'))(process.argv.indexOf('--base-file'));
// tolerâncias: relativa, com piso absoluto (a simulação é determinística; a folga só cobre arredondamento entre máquinas)
const TOL = { rel: 0.005, abs: 0.005 }, CFG_TOL = { rel: 1e-5, abs: 1e-6 };
const sha = file => { try { return require('crypto').createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 12); } catch (e) { return null; } };
const clean = v => typeof v === 'number' ? (Number.isFinite(v) ? +v.toPrecision(7) : String(v)) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x !== 'function' && x !== undefined).map(([k, x]) => [k, clean(x)])) : v;
function snapshot() {
  const out = { version: 1, step: CP.STEP, gta4Table: sha(path.join(root, 'assets/physics/gta4-handling.json')), modes: {} };
  for (const mode of ['gta4', 'neon']) {
    CP.setMode(mode); const cars = out.modes[mode] = {};
    for (const id of REF) {
      const file = path.join(root, 'assets/models', id, 'model.json');
      if (!fs.existsSync(file)) continue;
      const M = load(id), { cfg, ...metrics } = M.kind === 'bike' ? benchBike(M) : bench(M);
      cars[id] = clean({ model: sha(file), drivetrain: M.drivetrain || null, cfg, metrics });
    }
  }
  return out;
}
function diff(a, b, tol, at, out) {
  if (typeof a === 'number' && typeof b === 'number') { if (Math.abs(a - b) > Math.max(tol.abs, tol.rel * Math.abs(a))) out.push(at + ': ' + a + ' -> ' + b); }
  else if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], k === 'cfg' ? CFG_TOL : tol, at ? at + '.' + k : k, out); }
  else if (a !== b) out.push(at + ': ' + JSON.stringify(a) + ' -> ' + JSON.stringify(b));
}
if (process.argv.includes('--baseline') || process.argv.includes('--check')) {
  const check = process.argv.includes('--check'), now = snapshot(), n = Object.keys(now.modes.gta4).length;
  if (!check) {
    if (n < REF.length) { console.error('Faltam ' + (REF.length - n) + ' carros de referência em assets/models; linha de base não gravada.'); process.exit(1); }
    fs.writeFileSync(BASE_FILE, JSON.stringify(now, null, 1) + '\n'); console.log('Linha de base gravada: ' + BASE_FILE + ' (' + n + ' veículos x 2 modos)'); process.exit(0);
  }
  let ref; try { ref = JSON.parse(fs.readFileSync(BASE_FILE, 'utf8')); } catch (e) { console.error('Sem linha de base legível (' + e.message + '). Rode com --baseline.'); process.exit(1); }
  const errs = []; diff(ref, now, TOL, '', errs);
  if (errs.length) { console.error('FALHOU: ' + errs.length + ' diferença(s) para a linha de base\n  ' + errs.slice(0, 40).join('\n  ') + (errs.length > 40 ? '\n  ...' : '')); process.exitCode = 1; }
  else console.log('OK: física igual à linha de base (' + n + ' veículos x 2 modos)');
  return;
}

testRollover();      // capotamento (sintético): falha o comando se algo quebrar
const bad = [];
console.log('id'.padEnd(26) + 'cat     kg   tr  0-100  máx  fr100  g60  g100 β100  raio  resp  βsolta βpé  freioMão slalomβ terra rolagem');
for (const id of list) {
  const M = load(id); if (M.kind === 'bike') { const r = benchBike(M), k = r.cfg; console.log(id.slice(0, 25).padEnd(26) + ('moto/' + k.bikeType).padEnd(14) + String(Math.round(k.mass)).padStart(5) + 'kg ' + Math.round(k.hp) + 'cv  0-100 ' + (r.t100 ? f(r.t100) + 's' : '--') + '  máx ' + kmh(r.vtop) + '  freio100 ' + f(r.brake100, 0) + 'm  raio@25 ' + f(r.r25, 1) + 'm  g@60 ' + f(r.g60, 2) + '  inclinação@60 ' + deg(r.lean60) + '°'); continue; }
  const r = bench(M), k = r.cfg;
  console.log(id.slice(0, 25).padEnd(26) + String(k.iv ? k.iv.slice(0, 9) : k.category).padEnd(10) + String(Math.round(k.mass)).padStart(6) + ' ' + k.drive[0] + '  ' + (r.t100 ? f(r.t100).padStart(5) : '  -- ') + kmh(r.vtop).padStart(6) + f(r.brake100, 0).padStart(6) + 'm' + f(r.g60, 2).padStart(6) + f(r.g100, 2).padStart(6) + (deg(r.b100) + '°').padStart(5) + (f(r.radius, 1) + 'm').padStart(7) + (r.resp ? f(r.resp, 2) : '--').padStart(6) + (deg(r.liftBeta) + '°').padStart(7) + (deg(r.powerBeta) + '°').padStart(5) + (deg(r.hb) + '°').padStart(9) + (deg(r.slalomBeta) + '°').padStart(8) + f(r.gDirt, 2).padStart(6) + (deg(r.roll) + '°').padStart(7));
  if (r.liftBeta > 0.6 || r.slalomBeta > 0.5 || r.g60 < 0.5 || r.radius > 14 || !(r.vtop > 15)) bad.push(id);
}
if (bad.length) console.log('\nATENÇÃO (rodou, não vira ou não anda):', bad.join(', '));
