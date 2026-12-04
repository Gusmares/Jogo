// Testes da física de moto e da queda do piloto (sem jogo e sem assets/): node tools/test-bike.js   (npm run test:bike)
//   A) física (car-physics-core.js): lean em curva, contra-esterço, derrapagem (lowside/highside) por limiar, empinar/stoppie, batidas
//      (parede e carro em ~10 e ~20 m/s), antispam, escorregar até parar e levantar a moto;
//   B) camada do jogo (js/entities/bike-crash.js) com o mundo simulado por stubs: piloto de trânsito/polícia sai do estado de condução
//      (vira pedestre arremessado, moto sem IA), jogador sai da moto e cai/levanta, limite de pilotos caídos ao mesmo tempo.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const CP = require('../js/entities/car-physics-core.js');
CP.setMode('neon');
const flat = (grip = 1, name = 'asfalto') => () => ({ height: 0.06, name, grip, rolling: name === 'asfalto' ? 0 : 0.45, gx: 0, gz: 0 });
const S = flat();
const BW = [{ x: 0, y: 0.3, z: 0.7, r: 0.3, front: true }, { x: 0, y: 0.3, z: -0.7, r: 0.3, front: false }];
const CW = [[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => ({ x, y: 0.33, z, r: 0.33, front: z > 0 }));
const bike = (v = 0, id = 'moto', sample = S, x = 0, z = 0) => { const c = { x, z, h: 0, speed: v, steer: 0, kind: 'bike', len: 2, modelId: id, dims: { height: 1.1, width: 0.8, len: 2.1 }, wr: 0.3 }; CP.create(c, BW.map(w => ({ ...w })), {}, sample); return c; };
const car = (v = 0, x = 0, z = -3) => { const c = { x, z, h: 0, speed: v, steer: 0, kind: 'car', len: 4.4, modelId: 'teste', dims: { height: 1.5, width: 1.8, len: 4.4 }, wr: 0.33 }; CP.create(c, CW.map(w => ({ ...w })), {}, S); return c; };
const run = (c, secs, fn, each, sample = S) => { const dt = CP.STEP; for (let t = 0; t < secs; t += dt) { CP.step(c, fn(t, c), dt, sample); if (each) each(t, c); } };
const hold = (c, v) => c.speed < v ? 0.7 : 0.15;
const ok = msg => console.log('ok: ' + msg);
const finite = c => { const p = c.physics; for (const k of ['x', 'z', 'h']) assert(Number.isFinite(c[k]), k); for (const k of ['vx', 'vz', 'y', 'roll', 'pitch', 'yawV', 'pw']) assert(Number.isFinite(p[k]), k); };
/* uma batida de carro (relative impact) em uma moto: devolve { impact, ev } com a moto em (0,0) e o carro atrás, na mesma direção */
function carHitsBike(vCar, vBike = 0, id = 'moto') {
  const b = bike(vBike, id), k = car(vCar);
  const impact = CP.collide(b, k, 0, 1, 0.1, 0, -1.2);
  return { b, k, impact, ev: CP.bikeHit(b, impact, k, 0, 1) };
}

/* ---------- A) física ---------- */
{ // lean estável em curva: roll = alvo do lean, sem derrapar nem cair
  for (const [id, type] of [['moto', 'sport'], ['bf400', 'street'], ['sanchez', 'dirt'], ['cop_moto', 'police'], ['faggio', 'scooter']]) for (const v of [8, 15, 25]) for (const sign of [1, -1]) {
    const c = bike(v, id); assert.strictEqual(c.physics.cfg.bikeType, type);
    run(c, 5, (t, q) => ({ throttle: hold(q, v), steer: sign }));
    const p = c.physics, k = p.cfg, leanMax = Math.min(k.lean, Math.atan(k.grip * 1.1)), expect = leanMax * 1 / (1 + Math.pow(v / 60, 2));
    assert.strictEqual(p.bikeState, 'riding', `${id} ${v} m/s caiu em curva (${p.fallEv && p.fallEv.cause})`);
    assert(Math.abs(Math.abs(p.roll) - expect) < 0.04 && Math.sign(p.roll) === -sign, `${id} ${v}: roll ${p.roll.toFixed(3)} esperado ${(-sign * expect).toFixed(3)}`);
    assert(p.slipR < 0.25 && !p.fallEv, id + ' ' + v + ' slipR ' + p.slipR + ' use ' + p.use + ' roll ' + p.roll); finite(c);
  }
  ok('lean estável em curva (5 tipos x 3 velocidades x 2 lados): sem queda, roll = alvo');
}
{ // em piso de baixa aderência (terra, areia, lama) a curva plena também não derruba (o lean cai com a aderência)
  for (const [grip, name] of [[0.7, 'terra'], [0.53, 'areia'], [0.38, 'lama']]) for (const v of [8, 15]) {
    const sample = flat(grip, name), c = bike(v, 'moto', sample);
    run(c, 5, (t, q) => ({ throttle: hold(q, v), steer: 1 }), null, sample);
    assert.strictEqual(c.physics.bikeState, 'riding', `${name} ${v}: caiu (${c.physics.fallEv && c.physics.fallEv.cause})`);
  }
  ok('curva plena em terra/areia/lama não derruba sozinha');
}
{ // contra-esterço: ao pedir curva a 25 m/s a moto primeiro afunda para o lado oposto, depois vai para dentro da curva
  const c = bike(25); run(c, 2, (t, q) => ({ throttle: hold(q, 25) }));
  let first = 0; run(c, 0.4, (t, q) => ({ throttle: hold(q, 25), steer: 1 }), (t, q) => { first = Math.max(first, q.physics.roll); });
  run(c, 2, (t, q) => ({ throttle: hold(q, 25), steer: 1 }));
  assert(first > 0.03, 'sem afundamento inicial para o lado oposto: ' + first); assert(c.physics.roll < -0.5 && c.physics.bikeState === 'riding', 'não inclinou para dentro: ' + c.physics.roll);
  const d = bike(5); run(d, 1, (t, q) => ({ throttle: hold(q, 5) }));   // devagar não há contra-esterço
  let f2 = 0; run(d, 0.3, (t, q) => ({ throttle: hold(q, 5), steer: 1 }), (t, q) => { f2 = Math.max(f2, q.physics.roll); }); assert(f2 < 0.01, 'contra-esterço em baixa velocidade: ' + f2);
  ok('contra-esterço: transitório acima de 8 m/s (' + (first * 57.3).toFixed(1) + '° para fora), depois lean estável');
}
{ // parada: não tomba sozinha
  const c = bike(0); run(c, 3, () => ({})); assert(Math.abs(c.physics.roll) < 0.01 && c.physics.bikeState === 'riding' && !c.physics.fallEv);
  const d = bike(0); run(d, 3, () => ({ steer: 1 })); assert(Math.abs(d.physics.roll) < 0.2 && d.physics.bikeState === 'riding', 'parada com volante virado');
  ok('parada (e com volante virado) não tomba');
}
{ // freio forte inclinado => lowside; freio em reta => nada; ejeção suave (a moto desliza com o piloto)
  const c = bike(25); run(c, 2, (t, q) => ({ throttle: hold(q, 25), steer: 1 })); assert.strictEqual(c.physics.bikeState, 'riding');
  let ev = null, tf = 0; run(c, 2, () => ({ brake: 1, steer: 1 }), (t, q) => { if (!ev && q.physics.fallEv) { ev = q.physics.fallEv; tf = t; } });
  assert(ev && ev.cause === 'low', 'freio em curva deveria dar lowside: ' + (ev && ev.cause)); assert(ev.vy <= 0.5 && ev.dv > 5 && ev.rider);
  assert(c.physics.bikeState === 'slide' || c.physics.bikeState === 'down'); assert(Math.hypot(ev.vx, ev.vz) > 5, 'o piloto sai com a velocidade da moto');
  const d = bike(25); run(d, 2, (t, q) => ({ throttle: hold(q, 25) })); run(d, 3, () => ({ brake: 1 })); assert.strictEqual(d.physics.bikeState, 'riding'); assert(!d.physics.fallEv);
  const e = bike(25); run(e, 2, (t, q) => ({ throttle: hold(q, 25), steer: 1 })); run(e, 2, () => ({ brake: 0.2, steer: 1 })); assert.strictEqual(e.physics.bikeState, 'riding', 'freio leve em curva não derruba');
  ok(`lowside: freio forte a 25 m/s com lean cai em ${tf.toFixed(2)} s (dv ${ev.dv.toFixed(1)}); freio em reta e freio leve em curva não`);
}
{ // acelerar forte inclinado em marcha baixa => highside (lança o piloto para cima e para fora da curva). No asfalto a traseira segura; em terra/areia/lama não.
  const dirt = flat(0.7, 'terra'), c = bike(6, 'moto', dirt); let ev = null, tf = 0; run(c, 4, () => ({ throttle: 1, steer: 1 }), (t, q) => { if (!ev && q.physics.fallEv) { ev = q.physics.fallEv; tf = t; } }, dirt);
  assert(ev && ev.cause === 'high', 'acelerar em curva na terra deveria dar highside: ' + (ev && ev.cause)); assert(ev.vy > 3.5 && ev.rider, 'highside lança para cima: ' + ev.vy);
  assert(c.physics.bikeState === 'slide' || c.physics.bikeState === 'down', 'depois do highside a moto fica deitada');
  const d = bike(6, 'moto', dirt); run(d, 4, () => ({ throttle: 0.5, steer: 1 }), null, dirt); assert.strictEqual(d.physics.bikeState, 'riding', 'meio acelerador não derruba');
  const e = bike(6, 'moto', dirt); run(e, 4, () => ({ throttle: 1, steer: 0.35 }), null, dirt); assert.strictEqual(e.physics.bikeState, 'riding', 'pouca inclinação não derruba');
  const f = bike(6); run(f, 4, () => ({ throttle: 1, steer: 1 })); assert.strictEqual(f.physics.bikeState, 'riding', 'no asfalto a traseira segura');
  ok(`highside: acelerador cheio com lean na terra cai em ${tf.toFixed(2)} s (vy ${ev.vy.toFixed(1)}); meio acelerador, pouco lean e asfalto não`);
}
{ // empinar (arrancada), stoppie (freada) e empinar demais derruba para trás
  const c = bike(0); let pw = 0; run(c, 3, () => ({ throttle: 1 }), (t, q) => { pw = Math.min(pw, q.physics.pw); });
  assert(pw < -0.2 && c.physics.bikeState === 'riding', 'arrancada deveria empinar: ' + pw);
  const s = bike(0, 'faggio'); let ps = 0; run(s, 3, () => ({ throttle: 1 }), (t, q) => { ps = Math.min(ps, q.physics.pw); }); assert(ps > -0.05, 'scooter não empina: ' + ps);
  const d = bike(25); run(d, 1, (t, q) => ({ throttle: hold(q, 25) })); let st = 0; run(d, 2, () => ({ brake: 1 }), (t, q) => { st = Math.max(st, q.physics.pw); });
  assert(st > 0.05 && st <= 0.31 && d.physics.bikeState === 'riding', 'freada forte deveria levantar a traseira (stoppie): ' + st);
  const w = bike(0); w.physics.cfg.cg = 0.95; let ev = null; run(w, 4, () => ({ throttle: 1 }), (t, q) => { if (!ev && q.physics.fallEv) ev = q.physics.fallEv; });
  assert(ev && ev.cause === 'wheelie' && ev.vx * Math.sin(w.h) + ev.vz * Math.cos(w.h) < ev.speed, 'empinar demais derruba para trás: ' + (ev && ev.cause));
  ok(`empinar ${(-pw * 57.3).toFixed(0)}° / stoppie ${(st * 57.3).toFixed(0)}° / scooter sem empinar / empinar demais cai para trás`);
}
{ // batida na parede: 3 m/s nada; 6 m/s cai sem lançar; 12 m/s ejeta; scooter mais sensível
  const wall = (v, id) => { const b = bike(v, id); b.physics.vPx = 0; b.physics.vPz = v; return { b, ev: CP.bikeHit(b, v, null, 0, -1) }; };
  assert(!wall(3).ev, 'batida fraca não derruba');
  const soft = wall(6).ev; assert(soft && soft.soft && soft.vy < 1 && soft.hp < 5 && soft.cause === 'wall', 'queda leve: sem ejeção forte');
  const hard = wall(12).ev; assert(hard && !hard.soft && hard.vy > 2.5 && hard.vz > 8 && hard.hp > 10, 'queda forte: piloto ejetado para a frente');
  const fast = wall(16).ev; assert(fast && !fast.soft, 'acima de 14 m/s sempre ejeta');
  assert(wall(4.5, 'faggio').ev && !wall(4.5).ev, 'scooter cai com menos');
  ok('parede: 3 m/s nada, 6 m/s cai suave, 12 m/s ejeta (hp ' + hard.hp.toFixed(0) + '), scooter mais sensível');
}
{ // carro batendo na moto parada: ~10 e ~20 m/s ejetam o piloto (na direção do carro); batida fraca não
  const a = carHitsBike(10), b = carHitsBike(20), w = carHitsBike(3), m = carHitsBike(8, 6);
  assert(a.ev && a.ev.cause === 'car' && !a.ev.soft && a.ev.vz > 5 && a.ev.hp > 5, 'carro a 10 m/s: ejeta ' + JSON.stringify(a.ev)); assert(a.ev.other === a.k);
  assert(b.ev && b.ev.vz > a.ev.vz && b.ev.hp >= 95, 'carro a 20 m/s: ejeta mais forte e quase fatal (hp ' + (b.ev && b.ev.hp) + ')');
  assert(!w.ev, 'batida fraca (3 m/s) não derruba'); assert(m.impact > 1 && m.impact < 3 && !m.ev, 'carro 8 vs moto 6: pancada relativa pequena não derruba');
  assert(a.b.physics.bikeState === 'slide' && a.b.physics.riderOff && a.b.physics.fallEv === a.ev);
  ok(`carro x moto: 10 m/s (impacto ${a.impact.toFixed(1)}, hp ${a.ev.hp.toFixed(0)}) e 20 m/s (impacto ${b.impact.toFixed(1)}, hp ${b.ev.hp.toFixed(0)}) ejetam; 3 m/s não`);
}
{ // antispam: depois de cair, nada cai de novo até levantar e passar o cooldown
  const { b, ev } = carHitsBike(15); const p = b.physics; assert(ev);
  assert(!CP.bikeHit(b, 20, null, 0, 1) && !CP.bikeFall(b, 'low'), 'já caída: sem novo evento');
  run(b, 6, () => ({ brake: 0.4 })); assert.strictEqual(p.bikeState, 'down', 'escorregou até parar: ' + p.bikeState); assert(Math.abs(Math.abs(p.roll) - 1.45) < 0.05, 'deitada: ' + p.roll);
  assert(CP.bikeRaise(b) && p.raiseT > 0); run(b, 1.4, () => ({})); assert(p.bikeState === 'riding' && Math.abs(p.roll) < 0.01, 'levantada'); assert(p.riderOff, 'moto levantada fica sem piloto');
  const q = bike(0), pq = q.physics; assert(CP.bikeFall(q, 'tip', { side: 1 })); run(q, 0.4, () => ({})); assert.strictEqual(pq.bikeState, 'down');   // caída parada: levantar leva 1,2 s, o cooldown de 3 s ainda vale
  assert(CP.bikeRaise(q)); run(q, 1.3, () => ({})); assert.strictEqual(pq.bikeState, 'riding');
  assert(pq.fallCd > 0 && !CP.bikeHit(q, 20, null, 0, 1) && !CP.bikeFall(q, 'low'), 'cooldown (3 s) depois da queda');
  run(q, 2, () => ({})); const e2 = CP.bikeHit(q, 20, null, 0, 1); assert(e2 && !e2.rider, 'passado o cooldown cai de novo, mas sem piloto para ejetar');
  ok('antispam: sem evento duplo, cooldown de 3 s, moto levantada volta vazia');
}
{ // escorregar: perde velocidade pelo atrito de deslizamento, sem NaN, para e fica no chão; no ar/água não explode
  const c = bike(15); run(c, 1, (t, q) => ({ throttle: hold(q, 15) })); const x0 = c.z; CP.bikeFall(c, 'low', { side: 1 });
  let maxSpeed = 0; run(c, 8, () => ({ brake: 0.4 }), (t, q) => { maxSpeed = Math.max(maxSpeed, q.speed); finite(q); });
  const dist = c.z - x0; assert(dist > 12 && dist < 32, 'distância de deslize ' + dist.toFixed(1)); assert(c.physics.bikeState === 'down' && c.speed === 0 && c.physics.lift > 0.2, 'parada deitada');
  ok(`moto tombada desliza ${dist.toFixed(0)} m e para deitada (state ${c.physics.bikeState})`);
}
{ // carros não mudam: um carro nunca ganha estado de moto e crashKick/step seguem iguais
  const k = car(20); const p = k.physics; assert(!p.bike && !CP.bikeHit(k, 30, null, 0, 1) && !CP.bikeFall(k, 'low') && !CP.bikeRaise(k));
  ok('carro ignora as funções de queda de moto');
}

/* ---------- B) camada do jogo (bike-crash.js) em um mundo simulado ---------- */
function world() {
  const W = { peds: [], cars: [], knocks: [], events: [], crimes: [], ems: [], toasts: [], hurts: [], removed: [], shake: 0 };
  const vec = (x, y, z) => ({ x, y, z });
  Object.assign(W, {
    CarPhysics: CP, npcsReady: true, clamp: (v, a, b) => Math.max(a, Math.min(b, v)), shake: 0,
    camera: { position: vec(0, 5, 0) }, R2: (a, b) => a + (b - a) * 0.5,
    player: { car: null, trans: null, stun: 0, hp: 100, dead: false, actor: null, x: 0, y: 0, z: 0, vx: 0, vz: 0, vy: 0, h: 0, mv: 0, mesh: { visible: false, position: { set() {} }, rotation: {} } },
    makeNpc(o) { const n = Object.assign({ hp: 100, ph: 'normal', x: 0, z: 0, y: 0, vx: 0, vz: 0, vy: 0, h: 0 }, o); W.peds.push(n); return n; },
    knock(n, vx, vz, speed, c, dmg) { n.hp -= dmg; n.ph = 'hit'; n.vx = vx * 0.9; n.vz = vz * 0.9; n.vy = 1.6 + speed * 0.3; n.air = true; if (n.hp <= 0) n.dead = true; W.knocks.push({ n, vx, vz, speed, c, dmg }); },
    npcGround: () => 0, hasClip: () => true, npcPlay() {}, driverSkin: c => c.driverType || null, vehSeatWorld: c => vec(c.x, 1.0, c.z),
    aiEvent: (type, x, z, o) => { W.events.push({ type, x, z, o }); }, crime: (pts, why) => { W.crimes.push({ pts, why }); }, emsCall: (x, z, sev) => { W.ems.push(sev); },
    toast: m => { W.toasts.push(m); }, removeCar: c => { W.removed.push(c); const i = W.cars.indexOf(c); if (i >= 0) W.cars.splice(i, 1); }, inCamView: () => false,
    hurt: (n, why) => { if (W.player.dead || n <= 0) return; W.player.hp = Math.max(0, W.player.hp - n); W.hurts.push({ n, why }); if (W.player.hp <= 0) { W.player.dead = true; W.player.trans = null; } },
    carGroundHeight: () => 0, Hq: () => 0, pushOut: () => false, nearby: () => [],
    findClip: n => ({ duration: 1 }), plantOnGround() {}, matchLying: (a, h) => ({ h, x: W.player.x, z: W.player.z }), startEnterCar: c => { W.entered = c; }
  });
  vm.createContext(W);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/entities/bike-crash.js'), 'utf8') + '\n;this.G = { bikeApplyFall, npcRiderEject, playerThrown, updatePlayerThrown, bikePickUp, updateBikeCrashes, BIKE_CRASH };', W);
  return W;
}
const fakeActor = () => { const log = []; return { log, footOffset: 0, group: { visible: true, scale: { setScalar() {} }, position: { set() {} }, rotation: { y: 0 } }, ap: { play(n) { log.push(n); }, update() {}, speed: 1 } }; };
function gameBike(W, o = {}) {
  const c = bike(o.v || 0, 'moto', S, o.x || 0, o.z || 0); Object.assign(c, { ai: true, speed: o.v || 0, driver: { group: { visible: true } }, driverType: 'skinX', cr: 1, hl: 0.5 }, o.extra || {}); W.cars.push(c); return c;
}
const fall = (W, c, ev) => { c.physics.fallEv = null; W.G.bikeApplyFall(c, ev); return ev; };
{ // piloto de trânsito: moto de IA bate -> piloto vira pedestre arremessado (knock), moto sem IA parada, depois some
  const W = world(), c = gameBike(W, { v: 15 }), p = c.physics;
  const ev = CP.bikeHit(c, 12, car(0), 0, -1); assert(ev); p.fallEv = null; W.G.bikeApplyFall(c, ev);
  assert(!c.ai && c.driverGone && !c.driver.group.visible && c.parked && c.wreck, 'moto: sem IA, piloto fora');
  assert.strictEqual(W.peds.length, 1); const n = W.peds[0]; assert(n.bikeEjected && n.ph === 'hit' && n.hp < 100 && n.skin === 'skinX' && n.fromBike === c, 'piloto NPC virou pedestre arremessado');
  assert(W.knocks.length === 1 && W.knocks[0].c === null && W.knocks[0].dmg > 10 && n.vy === ev.vy, 'usa o knock com dano por energia');
  assert(W.events.length === 1 && W.events[0].type === 'runover' && W.events[0].o.player === false, 'testemunhas'); assert(W.crimes.length === 0);
  // a moto fica no chão e some depois (longe da câmera/jogador)
  for (let t = 0; t < 100; t += 1) W.G.updateBikeCrashes(1); assert.strictEqual(W.removed.length, 0, 'perto do jogador não some'); c.x = 200; for (let t = 0; t < 100; t += 1) W.G.updateBikeCrashes(1);
  assert(W.removed.includes(c), 'moto caída longe some depois de ~75 s');
  ok('trânsito: piloto sai do estado de condução (driverGone, ai=false), vira pedestre arremessado com dano e a moto some longe');
}
{ // batida mortal (~20 m/s): piloto morre; se foi o jogador no carro, vira crime
  const W = world(), c = gameBike(W, { v: 20 }); const k = car(20); W.player.car = k;
  const { ev } = (() => { const e = CP.bikeHit(c, 20, k, 0, -1); c.physics.fallEv = null; return { ev: e }; })(); W.G.bikeApplyFall(c, ev);
  assert(W.peds[0].dead && W.peds[0].hp <= 0, 'a 20 m/s o piloto morre'); assert(W.crimes.some(x => x.pts === 3) && W.events[0].type === 'dead' && W.events[0].o.player === true && W.ems.length);
  const W2 = world(), c2 = gameBike(W2, { v: 8 }); const e2 = CP.bikeHit(c2, 6, null, 0, -1); c2.physics.fallEv = null; W2.G.bikeApplyFall(c2, e2);
  assert(!W2.peds[0].dead && W2.peds[0].hp >= 95, 'queda leve: quase sem dano');
  ok('NPC: 20 m/s mata (crime se foi o jogador), 6 m/s quase não machuca');
}
{ // policial de moto (c.rider): mesma queda, a viatura sai de serviço
  const W = world(), c = gameBike(W, { v: 15, extra: { rider: { group: { visible: true }, type: 'copSkin' }, cop: true, police: true, chase: true, driver: null } });
  const ev = CP.bikeHit(c, 12, car(0), 0, -1); c.physics.fallEv = null; W.G.bikeApplyFall(c, ev);
  assert(!c.ai && !c.chase && c.driverGone && !c.rider.group.visible && W.peds[0].skin === 'copSkin', 'policial ejetado com a própria roupa');
  ok('policial de moto: ejetado, ai/chase desligados');
}
{ // limite de pilotos caídos (antispam) e piloto longe não gera corpo
  const W = world(); for (let i = 0; i < 12; i++) { const c = gameBike(W, { v: 15, x: i * 3 }); const ev = CP.bikeHit(c, 12, null, 0, -1); c.physics.fallEv = null; W.G.bikeApplyFall(c, ev); assert(!c.ai && c.driverGone); }
  assert.strictEqual(W.peds.length, W.G.BIKE_CRASH.maxActive, 'no máximo ' + W.G.BIKE_CRASH.maxActive + ' pilotos caídos: ' + W.peds.length);
  const W2 = world(), far = gameBike(W2, { v: 15, x: 400 }); const e = CP.bikeHit(far, 12, null, 0, -1); far.physics.fallEv = null; W2.G.bikeApplyFall(far, e);
  assert(W2.peds.length === 0 && far.driverGone && !far.ai, 'longe: só a moto cai');
  const W3 = world(), empty = gameBike(W3, { v: 15, extra: { ai: false, driverGone: true } }); const e3 = CP.bikeHit(empty, 12, null, 0, -1); empty.physics.fallEv = null; W3.G.bikeApplyFall(empty, e3);
  assert(W3.peds.length === 0 && !empty.wreck, 'moto estacionada: cai sem piloto');
  ok('antispam: no máximo 8 pilotos caídos, longe só a moto cai, moto parada cai vazia');
}
{ // jogador: sai da moto com a velocidade dela, leva dano pela energia, cai e levanta (trans 'thrown')
  const W = world(), c = gameBike(W, { v: 15, extra: { ai: false, driverGone: true } }); W.player.car = c; W.player.actor = fakeActor(); W.player.x = c.x; W.player.z = c.z;
  const ev = CP.bikeHit(c, 12, null, 0, -1); c.physics.fallEv = null; W.G.bikeApplyFall(c, ev);
  const pl = W.player; assert(pl.car === null && pl.trans && pl.trans.kind === 'thrown' && pl.trans.c === c, 'jogador saiu da moto'); assert(pl.hp < 100 && pl.hp > 60 && pl.stun > 0, 'dano por energia (hp ' + pl.hp.toFixed(0) + ')');
  assert(Math.hypot(pl.vx, pl.vz) > 8 && pl.vy > 2, 'sai com a velocidade da moto'); assert(W.hurts[0].why === 'Queda de moto' && W.player.actor.log.length === 1);
  let t = 0; while (pl.trans && t < 20) { W.G.updatePlayerThrown(1 / 60); t += 1 / 60; }
  assert(!pl.trans && pl.stun === 0 && pl.y === 0 && Math.hypot(pl.vx, pl.vz) === 0, 'voou, ficou caído e levantou em ' + t.toFixed(1) + ' s'); assert(t > 2.5 && t < 8);
  // queda suave: sem dano, mas a moto também cai e ele sai
  const W2 = world(), c2 = gameBike(W2, { v: 6, extra: { ai: false, driverGone: true } }); W2.player.car = c2; W2.player.actor = fakeActor();
  const e2 = CP.bikeHit(c2, 6, null, 0, -1); c2.physics.fallEv = null; W2.G.bikeApplyFall(c2, e2); assert(W2.player.trans && W2.player.hp === 100 && W2.player.actor.log[0] === 'BIKE_fall_off', 'queda leve: sem dano, escorrega da moto');
  // pancada mortal
  const W3 = world(), c3 = gameBike(W3, { v: 25, extra: { ai: false, driverGone: true } }); W3.player.car = c3; W3.player.actor = fakeActor();
  const e3 = CP.bikeHit(c3, 25, null, 0, -1); c3.physics.fallEv = null; const vmMath = vm.runInContext('Math', W3), rnd0 = vmMath.random; vmMath.random = () => 0; try { W3.G.bikeApplyFall(c3, e3); } finally { vmMath.random = rnd0; }   // dv>=24 é fatal com 70% de chance no jogo: fixa o sorteio NO contexto vm (o vm tem o próprio Math; trocar o Math.random do host não valia e o teste oscilava)
  assert(W3.player.hp === 0 && W3.player.dead, 'a 25 m/s o piloto morre');
  ok('jogador: sai da moto e cai (hp ' + pl.hp.toFixed(0) + '), levanta em ' + t.toFixed(1) + ' s; queda leve sem dano; 25 m/s mata');
}
{ // levantar a moto tombada: F levanta e depois monta
  const W = world(), c = gameBike(W, { v: 15, extra: { ai: false, driverGone: true } }); CP.bikeFall(c, 'low', { side: 1 }); c.physics.fallEv = null;
  assert(W.G.bikePickUp(c) && W.toasts.pop() === 'Espere a moto parar', 'ainda escorregando');
  const dt = 1 / 120; for (let i = 0; i < 120 * 8; i++) CP.step(c, { brake: 0.4 }, dt, S); assert.strictEqual(c.physics.bikeState, 'down');
  assert(W.G.bikePickUp(c) && c.physics.raiseT > 0 && c.raiseEnter); W.player.x = c.x + 1; W.player.z = c.z;
  for (let i = 0; i < 120 * 2; i++) { CP.step(c, {}, dt, S); if (i % 2 === 0) W.G.updateBikeCrashes(dt * 2); }
  assert(c.physics.bikeState === 'riding' && !c.raiseEnter && W.entered === c, 'depois de levantar o jogador monta');
  ok('levantar moto tombada: espera parar, levanta em ~1,2 s e abre o embarque');
}
console.log('\nTudo certo.');
