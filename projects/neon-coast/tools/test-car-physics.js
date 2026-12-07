// Bancada de testes da física de veículos (fora do jogo), com carros REAIS (assets/models/<id>/model.json).
//   node tools/test-car-physics.js                  carros de referência
//   node tools/test-car-physics.js br_sultan vw_gol    só esses
//   node tools/test-car-physics.js --all            todos (tabela resumida)
//   node tools/test-car-physics.js --baseline       grava a referência em tools/physics-baseline.json (carros de referência, modos gta4 e neon)
//   node tools/test-car-physics.js --check          compara com a referência e falha (código 1) se algo mudou
//   node tools/test-car-physics.js --params         handling por definição: cada parâmetro de CarPhysics.PARAMS muda uma métrica (não usa assets/)
//   node tools/test-car-physics.js --rollover       capotamento/impacto de carroceria (regime livre; não usa assets/; também roda no modo padrão)
//   node tools/test-car-physics.js --wet            grip por célula molhada: frenagem seco/molhado/poça, aquaplanagem, poça de um lado, adaptador real com Rain/Soil (roda também no teste padrão)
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
  // energia mecânica: translação + gravidade + giro (tensor principal p.I nos eixos do carro; w no mundo em p.W no regime livre)
  const energy = (p, y0, c) => { const R = CP.rotMat(c.h, p.pitch, p.roll), w = p.W || [0, 0, 0]; let rot = 0; for (let i = 0; i < 3; i++) rot += 0.5 * p.I[i] * (w[0] * R[i] + w[1] * R[3 + i] + w[2] * R[6 + i]) ** 2;
    return 0.5 * p.cfg.mass * (p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) + p.cfg.mass * G * (p.y - y0) + rot; };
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
    /* de lado: caído a 90° o carro pode firmar na lateral ou tombar de volta para as rodas (o ponto de apoio fica sob o centro de massa: físico, nunca por endireitar automático);
       de lado já inclinado sobre o teto (±115°) ele repousa de lado, estável */
    for (const roll0 of [PI / 2, -PI / 2]) { const c = car(), p = c.physics; p.roll = roll0; p.y = 1.2; p.vx = 1;
      const t = settle(c, 8);
      const side = p.flipRest && Math.abs(p.upDot) < 0.65 && p.state === 'side', other = p.flipRest && p.state === 'inverted' || !p.flipRest && !p.rolling && Math.abs(p.roll) < 0.1;
      assert(sane(p) && (side || other), mode + ' lado: t=' + t.toFixed(2) + ' up=' + p.upDot.toFixed(2) + ' ' + p.state); }
    for (const roll0 of [1.9, -1.9]) { const c = car(), p = c.physics; p.roll = roll0; p.y = 0.8;
      const t = settle(c, 8), y0 = p.y, r0 = p.roll; sim(c, 3);
      assert(sane(p) && p.flipRest && Math.abs(p.upDot) < 0.65 && p.state === 'side' && p.y === y0 && p.roll === r0, mode + ' repouso de lado: t=' + t.toFixed(2) + ' up=' + p.upDot.toFixed(2) + ' ' + p.state); }
    /* 4) queda em pé: continua no código normal (mesmo impacto de antes, sem evento de teto) */
    { const run = off => { const c = car(), p = c.physics; if (off) p.cfg.rollover = false; p.y += 1; let imp = 0;
        sim(c, 3, null, S, (t, q) => { imp = Math.max(imp, q.physics.impact); q.physics.impact = 0; });
        assert(!p.rolling && !p.hits.length && Math.abs(p.roll) < 0.05, mode + ' queda em pé entrou no regime livre'); return [imp, p.y, p.pitch]; };
      const a = run(false), b = run(true); assert.deepStrictEqual(a, b, mode + ' queda em pé mudou'); assert(a[0] > 2, 'sem impacto de pouso'); }
    /* 5) energia: nunca sobe entre passos (cada quique só perde) e o quique é baixo */
    { const c = car(), p = c.physics; p.roll = PI; p.y = roofY(p) + 2.4; p.vz = 0.5; const y0 = roofY(p), E0 = energy(p, y0, c), drop = 2.4; let prev = E0, worst = 0, bounce = 0, hit = false, ymin = p.y;
      sim(c, 4, null, S, (t, q) => { const E = energy(q.physics, y0, q); worst = Math.max(worst, E - prev); prev = E; hit = hit || q.physics.bodyContact; if (hit) { ymin = Math.min(ymin, q.physics.y); bounce = Math.max(bounce, q.physics.y - ymin); } });
      assert(hit && worst < 0.003 * E0 && prev < 0.05 * E0, mode + ' energia subiu: passo ' + worst.toFixed(0) + ' J, final ' + (prev / E0).toFixed(3) + ' de E0');
      assert(bounce < 0.15 * drop, mode + ' quique alto: ' + bounce.toFixed(3)); }
    /* 6) atrito de Coulomb: deslize de teto a 15 m/s para em ~ v²/(2·mu·g); em grama (mu menor) desliza mais */
    { const dist = (S2, mu) => { const c = car(null, S2), p = c.physics; p.roll = PI; p.y = roofY(p) + 0.004; p.vz = 15; const z0 = c.z;
        for (let t = 0; t < 12 && Math.hypot(p.vx, p.vz) > 0.3; t += dt) CP.step(c, {}, dt, S2);
        const d = c.z - z0, exp = 15 * 15 / (2 * mu * G); assert(Math.abs(d - exp) / exp < 0.25, mode + ' deslize de teto: ' + d.toFixed(1) + ' m, esperado ' + exp.toFixed(1)); return d; };
      const a = dist(S, CP.ROLLOVER.mu), g = dist(grass, CP.ROLLOVER.muSoft); assert(g > a * 1.3, mode + ' grama não desliza mais: ' + a.toFixed(1) + ' / ' + g.toFixed(1)); }
    /* 7) tropeço (meio-fio): 60 km/h com 6 m/s de deslize lateral, o impulso trava as rodas de um lado (energia crítica ~4 m/s com cg 0,95 e ~8 m/s com cg 0,4). Capota com cg alto/estreito, não com cg baixo */
    { const trip = (h, secs) => { const c = car(h), p = c.physics, cg = p.cfg.cg; c.speed = p.vz = 60 / 3.6; p.vx = 6; let mr = 0;
        const j = p.cfg.mass * p.vx / (1 + p.cfg.mass * cg * cg / p.I[2]); CP.kick(c, -j, 0, 0, 0, -cg, 0);          // impulso lateral na altura do chão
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
  /* ---------- física dinâmica (modo neon, que é o do jogo) ---------- */
  CP.setMode('neon');
  /* 12) freio de mão a 25 m/s: o pneu escorrega de lado e o carro alto capota (momento da força lateral no chão contra o centro de massa); o baixo desliza sem capotar */
  const handbrake = (mk, v0 = 25, hbT = 1, steer = 1, step = dt) => { const c = mk(), p = c.physics; c.speed = p.vz = v0; let mr = 0, roll = 0;
    for (let t = 0; t < 6; t += step) { CP.step(c, { steer: t < hbT ? steer : 0, handbrake: t < hbT }, step, S); mr = Math.max(mr, Math.abs(p.roll)); assert(sane(p), 'freio de mão: estado inválido'); }
    return { mr, p, c, speed: Math.hypot(p.vx, p.vz) }; };
  { const tall = handbrake(() => car({ cgHeight: 0.95 })), low = handbrake(() => car({ cgHeight: 0.4 })), left = handbrake(() => car({ cgHeight: 0.95 }), 25, 1, -1);
    assert(tall.mr > PI / 2 && left.mr > PI / 2, 'freio de mão a 25 m/s: carro alto não capotou (' + tall.mr.toFixed(2) + ' / ' + left.mr.toFixed(2) + ' rad)');
    assert(low.mr < 0.5 && !low.p.rolling && low.speed < 12, 'carro baixo: ' + low.mr.toFixed(2) + ' rad, regime livre ' + low.p.rolling + ', ' + low.speed.toFixed(1) + ' m/s');
    const slow = handbrake(() => car({ cgHeight: 0.95 }), 16, 1, 1);                         // abaixo de ~60 km/h não tropeça: a condução comum não muda
    assert(slow.mr < 0.5, 'freio de mão a 16 m/s não deveria capotar: ' + slow.mr.toFixed(2));
    const a = handbrake(() => car({ cgHeight: 0.95 }), 25, 1, 1, dt), b = handbrake(() => car({ cgHeight: 0.95 }), 25, 1, 1, 2 * dt);
    assert(b.mr > PI / 2, 'passo de tempo 2x: carro alto não capotou (' + b.mr.toFixed(2) + ')'); }
  /* carros REAIS (se o pacote de modelos estiver no PC): hilux/sadler/ônibus capotam, o Infernus desliza */
  { const have = id => fs.existsSync(path.join(root, 'assets/models', id, 'model.json')), real = id => handbrake(() => make(load(id), flat()));
    for (const id of ['hilux_tor', 'br_sadler', 'br_bus']) if (have(id)) { const r = real(id); assert(r.mr > PI / 2, id + ' deveria capotar com freio de mão a 25 m/s: ' + r.mr.toFixed(2) + ' rad'); }
    if (have('br_infernus')) { const r = real('br_infernus'); assert(r.mr < 0.5 && !r.p.rolling, 'br_infernus deveria deslizar sem capotar: ' + r.mr.toFixed(2) + ' rad'); } }
  /* 13) rampa em quarto de círculo (morro íngreme, raio 10 m, borda a 70°): o carro sai girando (arfagem herdada da curva da rampa), o momento angular se conserva no ar
     (sem trava de ângulo nem amortecimento), dá mais de uma volta e pousa de ponta cabeça, em repouso estável. Euler é refeito da matriz: passa de 90° de arfagem sem gimbal */
  { const R0 = 10, zL = R0 * 0.94, ramp = (x, z) => { if (z < 0 || z > zL) return { height: GY, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: 0 }; const q = Math.sqrt(R0 * R0 - z * z); return { height: GY + R0 - q, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: z / q }; };
    const launch = step => { const c = car(); c.z = -15; c.speed = c.physics.vz = 20; c.physics.y = GY + c.physics.cfg.cg + 0.0; const p = c.physics;
      const R = () => CP.rotMat(c.h, p.pitch, p.roll); let last = Math.atan2(R()[5], R()[8]), turns = 0, air = 0, Lmin = Infinity, Lmax = 0, Lair = null, maxPitch = 0, clear = 0;
      const Lmag = () => { const M = R(), w = p.W; let L = [0, 0, 0]; for (let i = 0; i < 3; i++) { const a = p.I[i] * (w[0] * M[i] + w[1] * M[3 + i] + w[2] * M[6 + i]); L[0] += a * M[i]; L[1] += a * M[3 + i]; L[2] += a * M[6 + i]; } return Math.hypot(L[0], L[1], L[2]); };
      for (let t = 0; t < 14; t += step) { CP.step(c, { throttle: c.speed < 20 ? 0.6 : 0.2 }, step, ramp); assert(sane(p)); const M = R(), ang = Math.atan2(M[5], M[8]); let d = ang - last; d -= 2 * PI * Math.round(d / (2 * PI)); last = ang;
        maxPitch = Math.max(maxPitch, Math.abs(p.pitch));
        clear = p.grounded === 0 && !p.bodyContact && p.freeActive && p.y > 3 ? clear + step : 0;
        if (clear > 0) { turns += d; air += step; }
        if (Lair !== null && clear === 0) Lair = -1;                                                      // L só vale no 1º arco de voo (depois do pouso o carro amassa e perde giro de propósito)
        if (clear > 0.3 && Lair !== -1) { const L = Lmag(); if (Lair === null) Lair = L; Lmin = Math.min(Lmin, L); Lmax = Math.max(Lmax, L); }          // L só é medido depois de 0,3 s sem nenhum contato (a saída da rampa raspa)
        if (p.flipRest) break; }
      return { p, turns: Math.abs(turns) / (2 * PI), air, drift: Lmax > 0 ? (Lmax - Lmin) / Lmax : 1, maxPitch }; };
    const r = launch(dt);
    assert(r.air > 1 && r.turns >= 1, 'rampa: deu só ' + r.turns.toFixed(2) + ' volta(s) no ar (' + r.air.toFixed(2) + ' s)');
    assert(r.drift < 0.02, 'momento angular no ar derivou ' + (r.drift * 100).toFixed(2) + '%');
    assert(r.p.flipRest && r.p.upDot < 0.65 && r.turns < 3.5, 'rampa: não assentou capotada ou rolou demais: ' + r.p.state + ' up=' + r.p.upDot.toFixed(2) + ', ' + r.turns.toFixed(2) + ' voltas no ar');
    assert(Math.abs(r.p.pitch) <= PI / 2 + 1e-9, 'arfagem fora de ±90°');
    const q = launch(2 * dt); assert(q.turns >= 1 && Math.abs(q.turns - r.turns) < 0.25 * r.turns && q.drift < 0.02, 'passo de tempo 2x: rampa deu ' + q.turns.toFixed(2) + ' voltas contra ' + r.turns.toFixed(2)); }   // (o pouso em si é caótico: só as voltas no ar precisam bater)
  /* 14) gimbal: giro livre em arfagem passando de 90° várias vezes — L e energia de giro conservados, matriz continua ortonormal */
  { const c = car(), p = c.physics; p.y = 400; p.pitchV = 5; p.rollV = 0.8; p.yawV = 0.3; sim(c, 0.01); const R = () => CP.rotMat(c.h, p.pitch, p.roll);
    const inv = () => { const M = R(), w = p.W; let L = [0, 0, 0], E = 0; for (let i = 0; i < 3; i++) { const q = w[0] * M[i] + w[1] * M[3 + i] + w[2] * M[6 + i], a = p.I[i] * q; L[0] += a * M[i]; L[1] += a * M[3 + i]; L[2] += a * M[6 + i]; E += 0.5 * p.I[i] * q * q; } return [Math.hypot(...L), E, L]; };
    const [L0, E0, Lv0] = inv(); let crossings = 0, lastPitch = p.pitch, minCos = 1;
    sim(c, 4, null, S, () => { if (Math.abs(p.pitch) > 1.45) crossings++; minCos = Math.min(minCos, Math.hypot(Math.cos(p.pitch) * Math.cos(c.h), 1)); });
    const [L1, E1, Lv1] = inv();
    assert(crossings > 0 && Math.abs(L1 - L0) / L0 < 0.01 && Math.abs(E1 - E0) / E0 < 0.02, 'giro livre passando do gimbal: L ' + ((L1 / L0 - 1) * 100).toFixed(2) + '%, E ' + ((E1 / E0 - 1) * 100).toFixed(2) + '%, cruzou ' + crossings);
    assert(Math.hypot(Lv1[0] - Lv0[0], Lv1[1] - Lv0[1], Lv1[2] - Lv0[2]) / L0 < 0.01, 'vetor L girou'); }
  /* 15) sem pirueta: carro em queda/batida/derrapagem normal rola no máximo ~1-2 voltas e assenta (a energia de giro se dissipa nas pancadas e no arrasto);
     só rampa/batida muito forte dá mais. Mede a rotação acumulada (integral de |w|, em voltas) e se o carro acabou parado */
  { const spin = c => { const p = c.physics; return p.freeActive && p.W ? Math.hypot(p.W[0], p.W[1], p.W[2]) : Math.hypot(p.yawV, p.pitchV, p.rollV); };
    const turns = (c, secs, input) => { let rot = 0; for (let t = 0; t < secs; t += dt) { CP.step(c, input ? input(t) : {}, dt, S); rot += spin(c) * dt; assert(sane(c.physics), 'pirueta: estado inválido'); } return { turns: rot / (2 * PI), end: spin(c), speed: Math.hypot(c.physics.vx, c.physics.vz), p: c.physics }; };
    const tall = { cgHeight: 0.95 }, hb = (mk, v0 = 25) => { const c = mk(); c.speed = c.physics.vz = v0; return turns(c, 8, t => ({ steer: t < 1 ? 1 : 0, handbrake: t < 1 })); };
    const crash = (mk, dv) => { const c = mk(); CP.crashKick(c, 1, 0, dv); return turns(c, 8); };
    const r1 = hb(() => car(tall)); assert(r1.turns < 3 && r1.end < 0.3 && r1.speed < 0.5, 'freio de mão a 25 m/s: ' + r1.turns.toFixed(2) + ' voltas, giro final ' + r1.end.toFixed(2));
    const r0 = hb(() => car({ cgHeight: 0.4 })); assert(r0.turns < 0.8, 'carro baixo no freio de mão: ' + r0.turns.toFixed(2) + ' voltas');
    for (const h of [tall, { cgHeight: 0.4 }]) {
      const a = crash(() => car(h), 12), b = crash(() => car(h), 20);
      assert(a.turns < 1.5 && a.end < 0.3, 'batida lateral 12 m/s: ' + a.turns.toFixed(2) + ' voltas, giro final ' + a.end.toFixed(2));
      assert(b.turns < 2.2 && b.end < 0.3, 'batida lateral 20 m/s: ' + b.turns.toFixed(2) + ' voltas, giro final ' + b.end.toFixed(2)); }
    { const c = car(); c.physics.y += 3; const d = turns(c, 6); assert(d.turns < 0.2, 'queda de 3 m em pé girou ' + d.turns.toFixed(2) + ' voltas');
      const e = car(); e.physics.y += 3; e.physics.roll = 0.4; e.physics.pitch = 0.2; e.physics.vz = 8; const g = turns(e, 6); assert(g.turns < 0.6 && g.end < 0.3, 'queda de 3 m inclinada: ' + g.turns.toFixed(2) + ' voltas'); }
    const have = id => fs.existsSync(path.join(root, 'assets/models', id, 'model.json')), real = id => () => make(load(id), flat());
    for (const id of ['hilux_tor', 'br_sadler', 'br_bus']) if (have(id)) { const r = hb(real(id)); assert(r.turns < 2.8 && r.end < 0.3, id + ' freio de mão a 25 m/s: ' + r.turns.toFixed(2) + ' voltas, giro final ' + r.end.toFixed(2)); }
    for (const id of ['br_infernus', 'br_sultan', 'br_voodoo']) if (have(id)) { const r = hb(real(id)); assert(r.turns < 1 && r.p.state !== 'inverted', id + ' freio de mão a 25 m/s: ' + r.turns.toFixed(2) + ' voltas');
      const c12 = crash(real(id), 12); assert(c12.turns < 1.5 && c12.end < 0.3, id + ' batida lateral 12 m/s: ' + c12.turns.toFixed(2) + ' voltas'); }
    for (const id of ['hilux_tor', 'br_sadler', 'br_bus', 'br_infernus']) if (have(id)) { const c20 = crash(real(id), 20); assert(c20.turns < 2.5 && c20.end < 0.3, id + ' batida lateral 20 m/s: ' + c20.turns.toFixed(2) + ' voltas'); } }
  CP.setMode('neon');
  console.log('OK: capotamento (regime livre): sem pirueta (voltas limitadas), rotação livre, repouso de teto/lado, energia, atrito, tropeço, sem contato fantasma, dano e passo de tempo (modos neon e gta4); freio de mão a 25 m/s (alto capota, baixo desliza), rampa em quarto de círculo (volta completa, ponta cabeça) e giro sem gimbal');
}
/* ---------- grip por célula molhada (--wet; roda também no teste padrão): item 12 do G4 ---------- */
function testWetGrip() {
  const assert = require('assert'), vm = require('vm'), dt = CP.STEP;
  CP.setMode('neon');
  /* 1) a função pura: seco = 1/0 exato, molhado ~0,58 do mu do carro (mu absoluto ~0,72), poça tira mais, aquaplanagem gradual com a velocidade, entradas inválidas sem NaN */
  { const W = CP.wetAsphalt;
    for (const v of [0, 10, 30, 50]) { const o = W(0, 0, v); assert(o.grip === 1 && o.rolling === 0, 'seco mudou: ' + JSON.stringify(o)); }
    const drizzle = W(0.1, 0, 20); assert(drizzle.grip === 1 && drizzle.rolling === 0, 'garoa fraca (wet<0,15) não pode mudar nada: ' + JSON.stringify(drizzle));
    const film = W(1, 0, 25); assert(film.grip > 0.5 && film.grip < 0.65 && film.rolling > 0 && film.rolling < 0.1, 'película: ' + JSON.stringify(film));
    let prev = 1; for (const w of [0.2, 0.4, 0.6, 0.8, 1]) { const g = W(w, 0, 20).grip; assert(g <= prev + 1e-12, 'grip cresce com o molhado'); prev = g; }
    const deep = d => v => W(1, d, v / 3.6).grip, d6 = deep(6), d3 = deep(3);
    assert(d6(40) > 0.7 * film.grip * 0.8 && d6(40) < film.grip, 'poça a 40 km/h: só a lâmina parada (' + d6(40).toFixed(3) + ')');   // abaixo de ~65 km/h ainda não aquaplana
    let p = Infinity; for (const v of [40, 60, 70, 80, 90, 100, 110, 120, 140]) { const g = d6(v); assert(g <= p + 1e-12, 'grip da poça sobe com a velocidade'); p = g; }
    assert(d6(120) < 0.25 * film.grip + 0.02 && d6(120) < d6(70) * 0.6, 'aquaplanagem funda a 120 km/h: ' + d6(120).toFixed(3));
    assert(d3(110) > d6(110) && d3(110) < film.grip, 'a perda é proporcional à profundidade: 3 mm perde menos que 6 mm');
    assert(Math.abs(deep(0.5)(130) - film.grip) < 1e-9, 'lâmina de 0,5 mm não aquaplana');
    for (const w of [W(NaN, NaN, NaN), W(-5, -3, -80), W(Infinity, Infinity, Infinity), W(undefined, undefined, undefined), W(1e9, 1e9, 1e9)]) assert(Number.isFinite(w.grip) && Number.isFinite(w.rolling) && w.grip > 0 && w.grip <= 1 && w.rolling >= 0, 'entrada inválida: ' + JSON.stringify(w));
    assert(W(1, 6, 30).rolling > W(1, 2, 30).rolling && W(1, 2, 30).rolling > film.rolling, 'rolamento sobe com a lâmina'); }

  const DIMS = { height: 1.5, width: 1.8, len: 4.4 };
  const WHEELS = [[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => ({ x, y: 0.33, z, r: 0.33, front: z > 0 }));
  const car = (speed = 0, h = 0, S) => { const c = { x: 0, z: 0, h, speed, steer: 0, kind: 'car', len: DIMS.len, modelId: 'teste', dims: DIMS, wr: 0.33 }; CP.create(c, WHEELS.map(w => ({ ...w })), {}, S); return c; };
  /* o mesmo contrato do adaptador do jogo: o solver passa a velocidade como 3º argumento e o estado do chão é lido NA POSIÇÃO da roda */
  const wetS = field => (x, z, v) => { const s = field(x, z), f = CP.wetAsphalt(s.wet, s.d, v); return { height: 0.06, name: 'asfalto', grip: f.grip, rolling: f.rolling, gx: 0, gz: 0 }; };
  const DRY = () => ({ wet: 0, d: 0 }), WET = () => ({ wet: 1, d: 0 }), PUD = d => () => ({ wet: 1, d });
  const sane = p => [p.vx, p.vy, p.vz, p.yawV, p.pitchV, p.rollV, p.roll, p.pitch, p.y].every(Number.isFinite);
  const brake = (field, make = car) => { const S = wetS(field), c = make(100 / 3.6, 0, S); let d = 0; for (let t = 0; t < 14 && c.speed > 0.3; t += dt) { CP.step(c, { brake: 1 }, dt, S); d += c.speed * dt; assert(sane(c.physics), 'frenagem: NaN'); } return { d, h: c.h, x: c.x, c }; };

  /* 2) frenagem 100 -> 0 km/h: seco, molhado e poça funda (distâncias plausíveis; molhado 1,3-1,6x o seco em carros de rua) */
  { const dry = brake(DRY), wet = brake(WET), pud = brake(PUD(6)), p2 = brake(PUD(2));
    const r = wet.d / dry.d;
    assert(dry.d > 30 && dry.d < 45, 'seco 100->0: ' + dry.d.toFixed(1) + ' m');
    assert(r >= 1.3 && r <= 1.6, 'molhado deveria frear em 1,3-1,6x o seco: ' + r.toFixed(2) + ' (' + wet.d.toFixed(1) + ' / ' + dry.d.toFixed(1) + ')');
    assert(p2.d >= wet.d && pud.d > p2.d * 1.15 && pud.d < dry.d * 2.6, 'poça funda: ' + pud.d.toFixed(1) + ' m (2 mm ' + p2.d.toFixed(1) + ', molhado ' + wet.d.toFixed(1) + ')');
    assert(Math.abs(dry.h) < 1e-6 && Math.abs(wet.h) < 1e-6, 'frenagem reta virou');
    console.log('  frenagem 100->0 km/h (carro sintético): seco ' + dry.d.toFixed(1) + ' m, molhado ' + wet.d.toFixed(1) + ' m (' + r.toFixed(2) + 'x), poça 2 mm ' + p2.d.toFixed(1) + ' m, poça 6 mm ' + pud.d.toFixed(1) + ' m (' + (pud.d / dry.d).toFixed(2) + 'x)');
    /* carros reais (se houver assets): tabela informativa; o limite 1,3-1,6x só vale onde o freio não manda (picape off-road reduz 55% do efeito da superfície, por contrato do solver) */
    const have = id => fs.existsSync(path.join(root, 'assets/models', id, 'model.json')), rows = [];
    for (const id of ['vw_gol', 'br_sultan', 'br_infernus', 'palio_rp', 'hilux_tor', 'br_bus']) if (have(id)) {
      const M = load(id), mk = (v, h, S) => make(M, S, v, h), a = brake(DRY, mk), b = brake(WET, mk), c6 = brake(PUD(6), mk);
      rows.push(id + ' seco ' + a.d.toFixed(0) + ' molhado ' + b.d.toFixed(0) + ' (' + (b.d / a.d).toFixed(2) + 'x) poça ' + c6.d.toFixed(0) + ' (' + (c6.d / a.d).toFixed(2) + 'x)');
      assert(b.d >= a.d && c6.d >= b.d && b.d / a.d < 1.8 && c6.d / a.d < 2.6, id + ': distâncias fora do plausível');
      if (['vw_gol', 'br_sultan', 'palio_rp'].includes(id)) assert(b.d / a.d >= 1.25 && b.d / a.d <= 1.6, id + ' molhado ' + (b.d / a.d).toFixed(2) + 'x'); }
    if (rows.length) console.log('  carros reais: ' + rows.join(' | ')); }

  /* 3) aquaplanagem: faixa de poça funda na pista; a 120 km/h o grip das rodas cai na poça e volta ao sair; a 50 km/h quase não muda */
  { const field = (x, z) => z > 60 && z < 100 ? { wet: 1, d: 6 } : { wet: 1, d: 0 };
    const pass = kmh => { const S = wetS(field), c = car(kmh / 3.6, 0, S); let inMin = 9, before = 9, after = 0; const hold = cc => ({ throttle: cc.speed < kmh / 3.6 ? 0.6 : 0.1 });
      for (let t = 0; t < 14 && c.z < 160; t += dt) { CP.step(c, hold(c), dt, S); const g = Math.min(...c.physics.wheels.map(w => w.g ? w.g.grip : 9)); if (c.z < 55) before = Math.min(before, g); else if (c.z > 62 && c.z < 98) inMin = Math.min(inMin, g); else if (c.z > 125) after = Math.max(after, g); assert(sane(c.physics)); }
      return { before, inMin, after, z: c.z }; };
    const fast = pass(120), slow = pass(50);
    assert(fast.z > 150 && fast.inMin < 0.25 * fast.before && fast.after > 0.9 * fast.before, 'aquaplanagem a 120 km/h: antes ' + fast.before.toFixed(2) + ' na poça ' + fast.inMin.toFixed(2) + ' depois ' + fast.after.toFixed(2));
    assert(slow.inMin > 0.7 * slow.before && slow.inMin > 2.5 * fast.inMin && slow.after > 0.9 * slow.before, 'a 50 km/h não aquaplana: antes ' + slow.before.toFixed(2) + ' na poça ' + slow.inMin.toFixed(2) + ' depois ' + slow.after.toFixed(2) + ' (120 km/h na poça ' + fast.inMin.toFixed(2) + ')');
    console.log('  aquaplanagem (poça 6 mm): grip na roda 120 km/h ' + fast.before.toFixed(2) + ' -> ' + fast.inMin.toFixed(2) + ' -> ' + fast.after.toFixed(2) + '; 50 km/h ' + slow.before.toFixed(2) + ' -> ' + slow.inMin.toFixed(2) + ' -> ' + slow.after.toFixed(2)); }

  /* 4) poça de um lado só: freando a 100 km/h o carro puxa para o lado seco; espelhado, para o outro; simétrico, não puxa */
  { const side = sign => (x, z) => x * sign > 0 && z > 2 ? { wet: 1, d: 4 } : { wet: 1, d: 0 };
    const sym = brake(() => ({ wet: 1, d: 0 })), a = brake(side(1)), b = brake(side(-1));
    assert(Math.abs(sym.h) < 1e-6, 'molhado simétrico puxou: ' + sym.h);
    assert(Math.abs(a.h) > 0.02 && Math.abs(b.h) > 0.02 && Math.sign(a.h) === -Math.sign(b.h) && Math.abs(a.h + b.h) < 0.4 * Math.abs(a.h), 'poça de um lado deveria puxar para lados opostos: ' + a.h.toFixed(3) + ' / ' + b.h.toFixed(3));
    console.log('  poça de um lado: rumo ao fim da frenagem ' + a.h.toFixed(3) + ' rad (espelhada ' + b.h.toFixed(3) + ', simétrico ' + sym.h.toExponential(0) + ')'); }

  /* 5) curva a 60 km/h: molhado segura menos g lateral que o seco; determinismo (duas execuções iguais bit a bit) */
  { const corner = field => { const S = wetS(field), c = car(60 / 3.6, 0, S); let g = 0, n = 0; for (let t = 0; t < 4; t += dt) { CP.step(c, { throttle: c.speed < 60 / 3.6 ? 0.6 : 0.1, steer: 1 }, dt, S); if (t > 2) { g += Math.abs(c.physics.yawV * c.speed) / 9.81; n++; } assert(sane(c.physics)); } return { g: g / n, p: JSON.stringify([c.x, c.z, c.h, c.speed, c.physics.vx, c.physics.vz]) }; };
    const d = corner(DRY), w = corner(WET), w2 = corner(WET);
    assert(w.g < 0.8 * d.g && w.g > 0.3 * d.g, 'g lateral molhado ' + w.g.toFixed(2) + ' contra seco ' + d.g.toFixed(2));
    assert(w.p === w2.p, 'não determinístico');
    console.log('  curva a 60 km/h: g lateral seco ' + d.g.toFixed(2) + ', molhado ' + w.g.toFixed(2)); }

  /* 6) o adaptador REAL do jogo (js/entities/car-physics.js) com o Rain REAL (rain.js) e o Soil REAL, em vm: seco intacto, célula molhada e poça por roda, flags de rollback */
  { const readJs = f => fs.readFileSync(path.join(root, 'js', f), 'utf8'), carSrc = readJs('entities/car-physics.js');
    const a = carSrc.indexOf('const WETGRIP_ON'), b = carSrc.indexOf('function sampleCarGround');
    assert(a > 0 && b > a, 'adaptador não encontrado em car-physics.js');
    const base = { Math, Number, Object, String, JSON, Array, Float32Array, Float64Array, Uint8Array, Int8Array, Int16Array, Int32Array, Uint16Array, Map, Set, performance, console };
    const rainCtx = vm.createContext({ ...base }); vm.runInContext(readJs('world/rain.js'), rainCtx);
    const soilCtx = vm.createContext({ ...base }); vm.runInContext(readJs('world/soil.js'), soilCtx);
    const Rain = rainCtx.Rain, Soil = soilCtx.Soil;
    Rain.bind({ height: (x, z) => 10 + Math.min(1.2, 0.0025 * ((x - 32) * (x - 32) + (z - 32) * (z - 32))), precip: () => 0 }); Rain.setFocus(32, 32); Rain.prime(32, 32, 40);   // bacia em (32,32): retém poça
    const load2 = (search, rain2 = true, soil2 = true) => { const g = vm.createContext({ ...base, RAIN2_ON: rain2, SOIL2_ON: soil2, Rain, Soil, CarPhysics: CP, location: { search } });
      vm.runInContext(carSrc.slice(a, b) + '\n;globalThis.__w={on:WETGRIP_ON,adapt:wetGripAdapt,stats:wetGripStats};', g); return g.__w; };
    const W = load2(''), asf = () => ({ name: 'asfalto', grip: 1, rolling: 0 });
    assert(W.on === true, 'WETGRIP_ON deveria estar ligado');
    for (const q of ['?nowetgrip=1', '?noroadrain=1', '?nocutfill=1', '?noroads2=1', '?x=1&nowetgrip=1']) assert(load2(q).on === false, q + ' deveria desligar');
    assert(load2('', false, true).on === false, '?norain2=1 (RAIN2_ON=false) deveria desligar');
    assert(load2('', true, false).on === false, '?nosoil2=1 (SOIL2_ON=false) deveria desligar');
    const sample = (x, z, v, mk = asf) => { const r = mk(); W.adapt(r, x, z, null, v); return r; };
    let r = sample(50, 30, 33); assert(r.grip === 1 && r.rolling === 0 && r.wet01 === undefined, 'seco: nada pode mudar (regressão)');
    Rain.setCell(50, 30, 0.1, 0); r = sample(50, 30, 33); assert(r.grip === 1 && r.rolling === 0, 'chuva fraca (película mínima) não muda nada: ' + r.grip);
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) Rain.setCell(50 + i * 2, 30 + j * 2, 0.6, 0);
    r = sample(50, 30, 20); assert(r.grip > 0.5 && r.grip < 0.65 && r.rolling > 0 && Math.abs(r.waterMm || 0) < 1.5, 'molhado do Rain real: ' + JSON.stringify(r));
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) Rain.setCell(32 + i * 2, 32 + j * 2, 6.6, 0);   // poça de ~6 mm no fundo da bacia
    const pf = sample(32, 32, 33), ps = sample(32, 32, 10); assert(pf.waterMm > 5 && pf.grip < 0.2 && ps.grip > 0.4 && ps.grip < 0.62, 'poça a 120 km/h ' + pf.grip.toFixed(2) + ' (' + pf.waterMm.toFixed(1) + ' mm) e a 36 km/h ' + ps.grip.toFixed(2));
    const left = sample(32, 32, 33), right = sample(50, 30, 33); assert(left.grip < 0.5 * right.grip, 'rodas em células diferentes têm grip diferente: ' + left.grip.toFixed(2) + ' / ' + right.grip.toFixed(2));
    r = sample(1e5, 1e5, 33); assert(Number.isFinite(r.grip) && r.grip === 1, 'fora da janela e sem blocos: seco');
    r = sample(NaN, NaN, NaN); assert(Number.isFinite(r.grip), 'NaN');
    /* chão aberto: razão do material do Soil (grama), seco intacto */
    const gr = () => ({ name: 'terra', grip: 0.7, rolling: 0.45, sb: Soil.ID.grama, sm: 0, ss: 0 }); let o = sample(0, 0, 10, gr); assert(o.grip === 0.7 && o.rolling === 0.45, 'grama seca intacta');
    const g2 = () => ({ name: 'terra', grip: 0.7, rolling: 0.45, sb: Soil.ID.grama, sm: 0.7, ss: 0.2 }); o = sample(0, 0, 10, g2); assert(o.grip < 0.7 && o.grip > 0.7 * 0.5 && o.rolling > 0.45, 'grama molhada: ' + o.grip.toFixed(3) + ' / ' + o.rolling.toFixed(3));
    const g3 = () => ({ name: 'terra', grip: 0.7, rolling: 0.45, sb: Soil.ID.grama, sm: 1, ss: 1 }); const o3 = sample(0, 0, 10, g3); assert(o3.grip < o.grip && o3.grip >= 0.7 * 0.5, 'grama encharcada vira lama: ' + o3.grip.toFixed(3));
    const ar = () => ({ name: 'areia', grip: 0.6, rolling: 0.9 }); o = sample(50, 30, 10, ar); assert(o.grip === 0.6 && o.rolling === 0.9, 'areia: não soma de novo (já é por posição)');
    const via = { tipo: 'terra' }, rd = { name: 'terra', grip: 0.5, rolling: 1, sb: Soil.ID.terra, sm: 1, ss: 1 }; W.adapt(rd, 0, 0, via, 10); assert(rd.grip === 0.5, 'estrada de terra: a lama já cobre (sem duplicar)');
    console.log('  adaptador real + Rain/Soil reais: seco intacto, molhado ' + sample(50, 30, 20).grip.toFixed(2) + ', poça 120 km/h ' + pf.grip.toFixed(2) + ' / 36 km/h ' + ps.grip.toFixed(2) + ', grama molhada ' + sample(0, 0, 10, g2).grip.toFixed(2) + '; flags de rollback ok'); }
  console.log('OK: grip por célula molhada (película, poça, aquaplanagem, lado a lado, rolamento, determinismo, sem NaN, rollback)');
}
if (process.argv.includes('--wet')) { testWetGrip(); return; }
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
testWetGrip();       // grip por célula molhada (item 12 do G4; sintético + adaptador real em vm)
const bad = [];
console.log('id'.padEnd(26) + 'cat     kg   tr  0-100  máx  fr100  g60  g100 β100  raio  resp  βsolta βpé  freioMão slalomβ terra rolagem');
for (const id of list) {
  const M = load(id); if (M.kind === 'bike') { const r = benchBike(M), k = r.cfg; console.log(id.slice(0, 25).padEnd(26) + ('moto/' + k.bikeType).padEnd(14) + String(Math.round(k.mass)).padStart(5) + 'kg ' + Math.round(k.hp) + 'cv  0-100 ' + (r.t100 ? f(r.t100) + 's' : '--') + '  máx ' + kmh(r.vtop) + '  freio100 ' + f(r.brake100, 0) + 'm  raio@25 ' + f(r.r25, 1) + 'm  g@60 ' + f(r.g60, 2) + '  inclinação@60 ' + deg(r.lean60) + '°'); continue; }
  const r = bench(M), k = r.cfg;
  console.log(id.slice(0, 25).padEnd(26) + String(k.iv ? k.iv.slice(0, 9) : k.category).padEnd(10) + String(Math.round(k.mass)).padStart(6) + ' ' + k.drive[0] + '  ' + (r.t100 ? f(r.t100).padStart(5) : '  -- ') + kmh(r.vtop).padStart(6) + f(r.brake100, 0).padStart(6) + 'm' + f(r.g60, 2).padStart(6) + f(r.g100, 2).padStart(6) + (deg(r.b100) + '°').padStart(5) + (f(r.radius, 1) + 'm').padStart(7) + (r.resp ? f(r.resp, 2) : '--').padStart(6) + (deg(r.liftBeta) + '°').padStart(7) + (deg(r.powerBeta) + '°').padStart(5) + (deg(r.hb) + '°').padStart(9) + (deg(r.slalomBeta) + '°').padStart(8) + f(r.gDirt, 2).padStart(6) + (deg(r.roll) + '°').padStart(7));
  if (r.liftBeta > 0.6 || r.slalomBeta > 0.5 || r.g60 < 0.5 || r.radius > 14 || !(r.vtop > 15)) bad.push(id);
}
if (bad.length) console.log('\nATENÇÃO (rodou, não vira ou não anda):', bad.join(', '));
