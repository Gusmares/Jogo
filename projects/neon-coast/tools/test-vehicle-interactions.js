// Testes das interações com veículos, fase 3B (js/gameplay/vehicle-interactions.js, sem jogo e sem assets/): node tools/test-vehicle-interactions.js   (npm run test:vehicle-interactions)
//   A) o carro como SmartObject (porta articulada, maçaneta local, aproximação alcançável); B) a mão segue a maçaneta com o carro andando devagar (erro < 2 cm no núcleo);
//   C) cancelamento por movimento e por batida, com estado seguro (dentro sentado / fora em pé); D) porta solta ou sem peça = entrada direta; E) roubo (puxar o motorista) e jacking sem volta;
//   F) ocupante não atravessa a cabine sob 1 g (tronco e cabeça com inércia e limites); G) capotamento: preso enquanto rola, sai depois que o carro para; ejeção sem cinto;
//   H) independência de FPS (30/60/144); I) cola com o jogo (ordem dos scripts, pontos de ligação, passageiro).
// O jogo real (Electron) é validado por tools/test-vehicle-interactions-game.js (npx electron projects/neon-coast/tools/run-game-script.js ...).
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
globalThis.THREE = require('three');
const I = require('../js/gameplay/interactions.js');
const V = require('../js/gameplay/vehicle-interactions.js');
const { NeonIK } = require('../js/entities/foot-ik.js');
const ok = m => console.log('ok: ' + m);
const B = I.CFG.BODY, DEG = Math.PI / 180, flat = () => 0;
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

/* br_vincent medido no jogo: banco, porta (dobradiça, sinal, comprimento) e raio */
const SEDAN = { id: 'sedan', kind: 'car', seat: [0.497, 0.709, 0.094], passenger: [-0.497, 0.709, 0.094], cr: 1.135, width: 2.39, standH: 1.05, door: { pivot: [1.055, 0.899, 1.087], sign: -1, len: 1.42 } };
const BIKE = { id: 'bike', kind: 'bike', seat: [0, 0.8, -0.3], cr: 0.6, width: 0.8, scale: 0.95, standH: 1.05, dur: { enter: 1.4667, exit: 0.7667 }, clips: { enter: 'BIKEh_JumpOnL', exit: 'BIKEh_GetOffLHS' } };
const mkCar = (o, pos, yaw) => { I.reset(); return V.buildCar(Object.assign({}, SEDAN, o, { pos: pos || [10, 0, 5], yaw: yaw || 0 })); };
const actorAt = (x, z, h) => ({ x, y: 0, z, h });
const env = extra => Object.assign({ ground: flat, blocked: () => false }, extra);
/* erro do braço (IK de dois ossos do núcleo) na postura de pegar a maçaneta */
function armErr(a, t, posture) {
  const sh = I.shoulderOf(a, t.chain, posture), r = NeonIK.twoBone(sh, [sh[0], sh[1] - B.L1, sh[2]], [sh[0], sh[1] - B.L1 - B.L2, sh[2]], t.pos, [0, -1, 0], { L1: B.L1, L2: B.L2 });
  return r.err;
}
/* roda a sessão em quadros de dt; hook(s, t) antes de cada quadro (movimento do carro). Devolve métricas e os instantes das fases */
function run(s, dt, tmax, hook, car) {
  const m = { err: 0, n: 0, reach: 0, follow: 0, phases: {}, events: [], t: 0 }, tg = [];
  s.opt.onEvent = ev => { m.events.push({ type: ev.type, t: m.t, target: ev.target, phase: s.phase }); if (ev.type === 'phase') m.phases[ev.to] = m.t; };
  for (let t = 0; t < tmax && !s.done; t += dt) {
    m.t = t; if (hook) hook(s, t);
    s.update(dt);
    for (const c of s.contactTargets(tg)) if (c.weight >= 0.99) {
      m.err = Math.max(m.err, armErr(s.a, c, s.slot.posture)); m.n++;
      m.reach = Math.max(m.reach, I.math.dist(I.shoulderOf(s.a, c.chain, s.slot.posture), c.pos));
      const live = s.obj.toWorld('door', s.obj.meta.handle); m.follow = Math.max(m.follow, I.math.dist(live, c.pos));
    }
  }
  m.end = s.done; return m;
}
const moving = (obj, vel, yawRate) => { const st = { x: obj.pos[0], z: obj.pos[2], v: vel }; return (dt) => { st.x += Math.sin(obj.yaw) * st.v * dt; st.z += Math.cos(obj.yaw) * st.v * dt; obj.setTransform([st.x, 0, st.z], obj.yaw + (yawRate || 0) * dt); return st; }; };

/* ---------- A) o carro como SmartObject ---------- */
{
  const car = mkCar(), drv = car.slot('driver'), ext = car.slot('driver_exit'), h = car.meta.handle;
  assert(drv && ext && car.slot('passenger') && car.frames.door, 'slots driver, driver_exit e passenger; frame da porta');
  assert(Math.abs(h[0] - 1.085) < 1e-9 && h[1] >= 0.85 && h[1] <= 1.15 && Math.abs(h[2] - (1.087 - 0.75 * 1.42)) < 1e-9, 'maçaneta na borda de trás da folha, à altura da cintura');
  // aproximação: de frente para a porta, e a maçaneta ao alcance do braço direito (postura inclinada)
  const A = car.approachOf(drv), a = actorAt(A.x, A.z, A.h), sh = I.shoulderOf(a, 'rhand', drv.posture), w = car.toWorld('door', h);
  assert(Math.abs(Math.sin(A.h) + 1) < 1e-9, 'olha para -x do carro (porta esquerda)');
  assert(I.math.dist(sh, w) < I.armReach(a) * I.CFG.REACH_OK, 'maçaneta ao alcance: ' + I.math.dist(sh, w).toFixed(3) + ' m de ' + (I.armReach(a) * I.CFG.REACH_OK).toFixed(3));
  // a porta gira em torno da dobradiça de verdade: raio constante e a maçaneta anda para fora do carro
  const hinge = car.toWorld('root', [1.055, 0, 1.087]);
  for (const f of [0, 0.3, 1]) { car.state.angle = -1 * f * 1.05 * -1; const p = car.toWorld('door', h); assert(Math.abs(Math.hypot(p[0] - hinge[0], p[2] - hinge[2]) - Math.hypot(h[0] - 1.055, h[2] - 1.087)) < 1e-9, 'raio constante'); }
  car.state.angle = 0; const closed = car.toWorld('door', h); car.state.angle = -1 * 1.05; const open = car.toWorld('door', h); assert(open[0] > closed[0] + 0.5, 'porta aberta: maçaneta para fora');
  // rootFn: inclinação do carro (rolagem) leva os pontos junto
  car.state.angle = 0; car.rootFn = p => [p[0], p[1] + 0.5 * p[0], p[2]]; assert(Math.abs(car.toWorld('root', [1, 0, 0])[1] - 0.5) < 1e-9, 'rootFn usado'); car.rootFn = null;
  // moto: sem porta, aproximação pelo lado esquerdo
  const bike = V.buildCar(Object.assign({}, BIKE, { pos: [0, 0, 0], yaw: 0 })), Ab = bike.approachOf(bike.slot('driver'));
  assert(!bike.frames.door && Math.abs(Ab.x - 0.95) < 1e-9 && bike.slot('driver').contacts.length === 0, 'moto: monta pelo lado esquerdo, sem porta');
  ok('carro como SmartObject: porta articulada, maçaneta local ao alcance, rootFn, moto sem porta');
}

/* ---------- B) a mão segue a maçaneta com o carro andando devagar ---------- */
{
  for (const [vel, yawRate] of [[0, 0], [0.4, 0], [0.8, 0.04]]) {
    const car = mkCar(), drv = car.slot('driver'), A = car.approachOf(drv), a = actorAt(A.x - 0.4, A.z + 0.2, A.h + 0.3), mv = moving(car, vel, yawRate);
    const sp = { vx: 0, vz: 0 }; const e = env({ interrupt: V.makeInterrupt(() => sp) });
    const r = V.startSlot(a, car, 'driver', e, {}); assert(r.ok, 'entrada válida'); const s = r.session;
    const m = run(s, 1 / 60, 8, (_s, t) => { const st = mv(1 / 60); sp.vx = Math.sin(car.yaw) * vel; sp.vz = Math.cos(car.yaw) * vel; }, car);
    assert(s.done && s.outcome === 'inside' && s.result === 'completed', 'entrou andando a ' + vel + ' m/s (' + s.result + ', ' + s.reason + ')');
    assert(m.n >= 10, 'contato firme em vários quadros (' + m.n + ')');
    assert(m.err < 0.02, 'erro do IK da mão < 2 cm com o carro a ' + vel + ' m/s: ' + (m.err * 1000).toFixed(2) + ' mm');
    assert(m.follow < 1e-9, 'o alvo da mão é a maçaneta viva (coordenadas locais da porta): ' + m.follow);
    assert(m.reach < I.armReach(a) * I.CFG.REACH_OUT, 'dentro do alcance: ' + m.reach.toFixed(3));
    // a pelve termina no banco do carro vivo
    const S = car.toWorld('root', SEDAN.seat); assert(I.math.dist(s.pelvis, S) < 1e-6, 'pelve alinhada ao banco (' + I.math.dist(s.pelvis, S).toFixed(4) + ')');
  }
  // a mão acompanha o arco: a maçaneta sai do lugar fechado e o alvo vai junto
  { const car = mkCar(), A = car.approachOf(car.slot('driver')), a = actorAt(A.x, A.z, A.h), s = V.startSlot(a, car, 'driver', env(), {}).session, closed = car.toWorld('door', car.meta.handle).slice(); let maxMove = 0, w1 = 0; const tg = [];
    for (let t = 0; t < 3 && !s.done; t += 1 / 60) { s.update(1 / 60); for (const c of s.contactTargets(tg)) if (c.weight > 0.5) { maxMove = Math.max(maxMove, I.math.dist(c.pos, closed)); w1 = c.weight; } }
    assert(maxMove > 0.1, 'a mão anda com a maçaneta ao longo do arco da porta (' + maxMove.toFixed(3) + ' m)'); }
  ok('mão segue a maçaneta real: erro < 2 cm com o carro parado, a 0,4 m/s e a 0,8 m/s girando; pelve no banco');
}

/* ---------- C) cancelamento por movimento e por batida ---------- */
{
  const scenario = (kind, fn, slot, startAt) => {
    const car = mkCar(), A = car.approachOf(car.slot(slot || 'driver')), sp = { vx: 0, vz: 0 }, a = slot === 'driver_exit' ? actorAt(A.x, A.z, A.h) : actorAt(A.x - 0.4, A.z + 0.2, A.h + 0.3);
    const e = env({ interrupt: V.makeInterrupt(() => sp) }), r = V.startSlot(a, car, slot || 'driver', e, {}); assert(r.ok); const s = r.session, m = run(s, 1 / 60, 10, (_s, t) => fn(sp, s, t, car), car); return { s, m, car, a };
  };
  // entrando: carro arranca antes de a mão pegar -> fica fora, porta fecha, sem pelve
  { const { s, m, a, car } = scenario('move', (sp, s, t) => { if (s.phase === 'contact') sp.vz = Math.min(3, sp.vz + 5 / 60); });        // o carro começa a rodar (rampa de 5 m/s², bem abaixo de uma pancada) e passa de 1,2 m/s
    assert(s.done && s.result === 'cancelled' && s.reason === 'vmove' && s.outcome === 'outside' && s.pelvis === null, 'carro andando durante o contato cancela por fora: ' + s.reason + '/' + s.outcome);
    assert(m.events.some(e => e.type === 'door' && e.target === 0), 'a porta volta a fechar');
    assert(I.math.dist([a.x, 0, a.z], car.toWorld('root', [car.slot('driver').approach.pos[0], 0, car.slot('driver').approach.pos[2]])) < 0.5, 'o personagem fica de pé ao lado da porta'); }
  // entrando: batida ainda de pé -> por fora; batida com a pelve já passada do meio -> dentro sentado
  { const { s } = scenario('hit', (sp, s, t) => { if (s.phase === 'contact' && s.t > 0.2) { sp.vx = 0; sp.vz = 4; } });
    assert(s.done && s.reason === 'vhit' && s.outcome === 'outside', 'batida antes de sentar: fica fora (' + s.reason + '/' + s.outcome + ')'); }
  { const { s } = scenario('hit', (sp, s, t) => { if (s.phase === 'action' && s.u > 0.7) { sp.vx = 3; sp.vz = 0; } });
    assert(s.done && s.reason === 'vhit' && s.outcome === 'inside' && s.pelvis, 'batida já passando do banco: dentro sentado (' + s.outcome + ')'); }
  // empurrão lento e constante (< 1,2 m/s) não cancela; acima disso sim
  { const { s } = scenario('slow', (sp) => { sp.vz = 1.0; }); assert(s.result === 'completed', 'carro a 1 m/s não cancela'); }
  { const { s } = scenario('fast', (sp, s) => { if (s.phase === 'action') sp.vz = Math.min(1.6, sp.vz + 5 / 60); }); assert(s.reason === 'vmove', 'carro a 1,6 m/s cancela'); }
  // saindo: batida no começo da saída volta ao banco; depois da metade sai (e o Balance cuida do tropeço)
  { const { s } = scenario('xhit', (sp, s) => { if (s.u > 0.2) { sp.vz = 5; } }, 'driver_exit');
    assert(s.reason === 'vhit' && s.outcome === 'inside' && s.pelvis, 'batida no começo da saída: volta sentado (' + s.outcome + ')'); }
  { const { s } = scenario('xhit2', (sp, s) => { if (s.u > 0.7) { sp.vz = 5; } }, 'driver_exit');
    assert(s.reason === 'vhit' && s.outcome === 'outside' && s.pelvis === null, 'batida no fim da saída: fica fora (' + s.outcome + ')'); }
  // sair com o carro andando (a velocidade de partida não conta); acelerar além de 2 m/s durante a saída cancela
  { const { s } = scenario('xmove', (sp) => { sp.vz = 6; }, 'driver_exit'); assert(s.result === 'completed' && s.outcome === 'outside', 'sair com o carro a 6 m/s vale'); }
  { const { s } = scenario('xgain', (sp, s) => { sp.vz = s.phase === 'action' ? Math.min(9, Math.max(6, sp.vz) + 4 / 60) : 6; }, 'driver_exit'); assert(s.reason === 'vmove' || s.reason === 'vhit', 'o carro acelerando muito durante a saída cancela (' + s.reason + ')'); }
  // sem interrupt no ambiente: tudo igual (compatível com a 3A)
  { const car = mkCar(), A = car.approachOf(car.slot('driver')), s = V.startSlot(actorAt(A.x, A.z, A.h), car, 'driver', env(), {}).session; run(s, 1 / 60, 8); assert(s.result === 'completed', 'sem interrupção: completa'); }
  ok('cancelamento: carro andando (vmove) e pancada (vhit) com estado seguro por fase; sair andando vale; empurrão lento tolerado');
}

/* ---------- D) porta solta / sem peça = entrada direta ---------- */
{
  const withDoor = mkCar(), A = withDoor.approachOf(withDoor.slot('driver')), s1 = V.startSlot(actorAt(A.x, A.z, A.h), withDoor, 'driver', env(), {}).session, m1 = run(s1, 1 / 60, 8);
  const solta = mkCar({ door: { pivot: [1.055, 0.899, 1.087], sign: -1, len: 1.42, gone: true } }), A2 = solta.approachOf(solta.slot('driver')), s2 = V.startSlot(actorAt(A2.x, A2.z, A2.h), solta, 'driver', env(), {}).session, m2 = run(s2, 1 / 60, 8);
  assert(!solta.frames.door && solta.slot('driver').contacts.length === 0, 'porta solta: sem frame de porta nem contato de mão');
  assert(s2.result === 'completed' && s2.outcome === 'inside' && !m2.events.some(e => e.type === 'door') && m2.n === 0, 'porta solta: entra direto, sem evento de porta e sem mão na maçaneta');
  assert(m2.phases.action !== undefined && m2.phases.action <= m1.phases.action - 0.5, 'sem a animação de abrir a porta a ação começa antes (' + m2.phases.action.toFixed(2) + ' x ' + m1.phases.action.toFixed(2) + ' s)');
  assert(m1.events.some(e => e.type === 'door' && e.target === 1) && m1.events.some(e => e.type === 'door' && e.target === 0), 'com porta: abre e fecha');
  // a peça some no meio da entrada (dano): a mão larga e a entrada segue direta (a cola faz isto com off = 'approach')
  { const car = mkCar(), A3 = car.approachOf(car.slot('driver')), s = V.startSlot(actorAt(A3.x, A3.z, A3.h), car, 'driver', env(), {}).session; let dropped = false;
    run(s, 1 / 60, 8, (ss, t) => { if (!dropped && ss.phase === 'contact' && ss.t > 0.3) { dropped = true; for (const c of ss.contacts) c.off = 'approach'; } });
    assert(dropped && s.result === 'completed' && s.contacts.every(c => c.w < 0.01), 'porta destruída durante a entrada: a mão solta e a entrada completa'); }
  ok('porta solta/destruída: entrada direta, sem animação de porta nem contato; peça que some no meio da entrada solta a mão');
}

/* ---------- E) roubo: puxa o motorista e não há volta ---------- */
{
  const car = mkCar({ jack: true }), A = car.approachOf(car.slot('driver')), sp = { vx: 0, vz: 0 }, s = V.startSlot(actorAt(A.x, A.z, A.h), car, 'driver', env({ interrupt: V.makeInterrupt(() => sp) }), {}).session;
  const m = run(s, 1 / 60, 10, (ss) => { if (ss.ctx.jacked) { sp.vz = 5; } });         // depois de puxar o motorista o carro "foge": a sessão ignora (ele já saiu)
  const jacks = m.events.filter(e => e.type === 'carjack'); assert(jacks.length === 1, 'carjack uma vez');
  assert(Math.abs(jacks[0].t - (m.phases.contact + car.meta.vehicle.durOpen)) < 0.05, 'o motorista é puxado depois de abrir a porta (' + jacks[0].t.toFixed(2) + ' s)');
  assert(s.result === 'completed' && s.outcome === 'inside', 'terminou sentado: ' + s.result);
  const dur = car.slot('driver').timing.contact; assert(Math.abs(dur - (0.7 * 0.92 + 2.3 * 0.97)) < 1e-9, 'contato = abrir + puxar');
  // clipes por fase
  const s2 = V.startSlot(actorAt(A.x, A.z, A.h), mkCar({ jack: true }), 'driver', env(), {}).session; const seen = {};
  for (let t = 0; t < 8 && !s2.done; t += 1 / 60) { s2.update(1 / 60); seen[s2.pose.clip] = 1; }
  assert(seen.car_open_lhs && seen.CAR_pullout_LHS && seen.CAR_getin_LHS, 'toca car_open_lhs, CAR_pullout_LHS e CAR_getin_LHS: ' + Object.keys(seen));
  // sem motorista (jack falso) não há puxão; moto não puxa
  const nj = mkCar(), s3 = V.startSlot(actorAt(A.x, A.z, A.h), nj, 'driver', env(), {}).session, m3 = run(s3, 1 / 60, 8); assert(!m3.events.some(e => e.type === 'carjack'), 'sem motorista, sem puxão');
  ok('roubo: porta -> puxa o motorista (evento carjack) -> senta; interrupções ignoradas depois do puxão; clipes certos por fase');
}

/* ---------- F) ocupante não atravessa a cabine sob aceleração ---------- */
{
  const G = 9.81, seat = SEDAN.seat, lim = V.limitsFor(SEDAN), box = lim.box;
  const inside = st => { const h = st.head(seat), eps = 1e-6; return h[0] >= box.x0 - eps && h[0] <= box.x1 + eps && h[2] <= box.zFwd + eps && h[2] >= box.zBack - 1e-3; };
  const sim = (ax, az, T, fps) => { const st = new V.SeatInertia({ lim }), dt = 1 / fps; let peak = [0, 0], ok2 = true; for (let t = 0; t < T; t += dt) { st.step(dt, ax(t), az(t)); ok2 = ok2 && inside(st); peak = [Math.max(peak[0], Math.abs(st.lon)), Math.max(peak[1], Math.abs(st.lat))]; } return { st, ok: ok2, peak }; };
  for (const fps of [30, 60, 144]) {
    for (const [name, ax, az] of [['acelera 1 g', () => 0, () => G], ['freia 1 g', () => 0, () => -G], ['curva 1 g esq.', () => G, () => 0], ['curva 1 g dir.', () => -G, () => 0], ['1 g diagonal', () => G * 0.7, () => -G * 0.7]]) {
      const r = sim(ax, az, 3, fps); assert(r.ok, name + ' a ' + fps + ' fps: a cabeça saiu da cabine');
      assert(r.peak[0] + r.peak[1] > 0.1, name + ': o tronco se move com a aceleração (' + r.peak.map(x => x.toFixed(3)) + ')');
    }
  }
  // 3 g aleatórios e 10 g (pancada): clampados dentro da cabine
  { let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 * 2 - 1; const r = sim(() => 29 * rnd(), () => 29 * rnd(), 8, 60); assert(r.ok, 'aceleração violenta aleatória: sempre dentro da cabine'); }
  { const r = sim(() => 98, () => -98, 2, 60); assert(r.ok && r.st.lon <= lim.fwd + 1e-9 && r.st.lat <= lim.pos + 1e-9, '10 g: parado no limite'); }
  // para para frente 1 g: ~ g·gain, e o limite da cabine (volante) vale; a cabeça atrasa em relação ao tronco
  { const st = new V.SeatInertia({ lim }); for (let t = 0; t < 2; t += 1 / 120) st.step(1 / 120, 0, -G); assert(Math.abs(st.lon - 0.0196 * 10) < 0.02 && Math.abs(st.head(seat)[2] - (seat[2] + 0.62 * Math.sin(st.hlon))) < 1e-9, 'tronco inclina ~11° a 1 g (' + (st.lon / DEG).toFixed(1) + '°)');
    const st2 = new V.SeatInertia({ lim }); st2.step(0.05, 0, -G); assert(Math.abs(st2.hlon) < Math.abs(st2.lon), 'a cabeça atrasa em relação ao tronco'); }
  // 30/60/144 fps chegam ao mesmo lugar
  { const f = {}; for (const fps of [30, 60, 144]) f[fps] = sim(() => 5 * Math.sin(1.3), () => -G, 1.5, fps).st; assert(Math.abs(f[30].lon - f[144].lon) < 0.01 && Math.abs(f[60].lon - f[144].lon) < 0.005, 'inércia igual a 30/60/144 fps (' + [30, 60, 144].map(k => f[k].lon.toFixed(4)) + ')'); }
  // passageiro: limites do lado oposto (a parede da porta não existe no centro)
  { const lp = V.limitsFor({ seat: SEDAN.passenger, width: 2.39, door: null }); assert(lp.pos > 0 && lp.neg > 0 && lp.fwd > 0.3, 'limites do passageiro'); }
  ok('inércia do tronco e da cabeça: dentro da cabine sob 1 g (frear, acelerar, curvas, diagonal) e sob 3-10 g, a 30/60/144 fps');
}

/* ---------- G) capotamento e ejeção ---------- */
{
  assert(V.occupantMode(null) === 'upright' && V.occupantMode({ state: 'grounded', upDot: 0.99 }) === 'upright', 'em pé');
  assert(V.occupantMode({ state: 'tumbling', upDot: 0.2 }) === 'rolling' && V.occupantMode({ state: 'airborne', upDot: 0.1 }) === 'rolling', 'rolando');
  assert(V.occupantMode({ flipRest: true, upDot: 0.0, state: 'side' }) === 'rest-side' && V.occupantMode({ flipRest: true, upDot: -0.95, state: 'inverted' }) === 'rest-inverted', 'parado de lado / invertido');
  for (const fps of [30, 60, 144]) for (const rest of [{ flipRest: true, upDot: 0.05, state: 'side' }, { flipRest: true, upDot: -0.97, state: 'inverted' }]) {
    const ro = new V.RollOut(), dt = 1 / fps; let t = 0, outAt = null, trapped = 0, outs = 0;
    for (; t < 2.5; t += dt) { const r = ro.update(dt, { state: 'tumbling', upDot: Math.cos(t * 6), flipRest: false }, 12); if (r === 'out') outs++; if (ro.trapped) trapped++; }
    assert(outs === 0 && trapped > 0, fps + ' fps: preso enquanto rola (nada de saída)');
    for (let k = 0; k < 4 * fps; k++, t += dt) { const r = ro.update(dt, rest, 0.05); if (r === 'out') { outs++; outAt = outAt === null ? t - 2.5 : outAt; } }
    assert(outs === 1 && outAt >= CFG_DELAY() - 2 * dt && outAt <= CFG_DELAY() + 0.1 + 2 * dt, fps + ' fps: sai uma vez, ' + (outAt && outAt.toFixed(2)) + ' s depois de parar (atraso ' + CFG_DELAY() + ' s)');
  }
  function CFG_DELAY() { return V.CFG.CRAWL_DELAY; }
  { const ro = new V.RollOut(); let out = false; for (let t = 0; t < 3; t += 1 / 60) if (ro.update(1 / 60, { flipRest: true, upDot: 0, state: 'side' }, 2) === 'out') out = true; assert(!out, 'parado de lado mas ainda deslizando (v > 0,3 m/s): não sai'); }
  { const ro = new V.RollOut(); for (let t = 0; t < 1.5; t += 1 / 60) ro.update(1 / 60, { flipRest: true, upDot: 0, state: 'side' }, 0); assert(ro.update(1 / 60, { state: 'grounded', upDot: 0.99 }, 0) === 'free' && !ro.trapped, 'carro voltou às rodas: livre'); }
  assert(!V.ejectCheck(V.CFG.EJECT_DV - 1, false) && V.ejectCheck(V.CFG.EJECT_DV + 1, false) && !V.ejectCheck(40, true), 'ejeção só acima do limiar e sem cinto');
  ok('capotamento: preso enquanto rola, sai (cai) CRAWL_DELAY s depois de parar de lado/invertido a 30/60/144 fps; ejeção por dv sem cinto');
}

/* ---------- H) independência de FPS ---------- */
{
  const res = {};
  for (const fps of [30, 60, 144]) {
    const car = mkCar(), A = car.approachOf(car.slot('driver')), s = V.startSlot(actorAt(A.x - 0.3, A.z + 0.1, A.h + 0.2), car, 'driver', env(), {}).session, m = run(s, 1 / fps, 8);
    res[fps] = { t: m.phases, pel: s.pelvis.slice(), done: s.result, err: m.err, ang: car.state.angle };
    assert(s.result === 'completed' && m.err < 0.02, fps + ' fps: completa, erro da mão ' + (m.err * 1000).toFixed(2) + ' mm');
  }
  for (const ph of ['contact', 'action', 'release']) assert(Math.abs(res[30].t[ph] - res[144].t[ph]) < 0.03 && Math.abs(res[60].t[ph] - res[144].t[ph]) < 0.03, 'fase ' + ph + ' no mesmo instante: ' + [30, 60, 144].map(k => res[k].t[ph].toFixed(3)));
  assert(I.math.dist(res[30].pel, res[144].pel) < 1e-6 && Math.abs(res[30].ang - res[144].ang) < 0.02, 'pelve final e porta iguais');
  const ex = {}; for (const fps of [30, 60, 144]) { const car = mkCar(), A = car.approachOf(car.slot('driver_exit')), s = V.startSlot(actorAt(A.x, A.z, A.h), car, 'driver_exit', env(), {}).session, m = run(s, 1 / fps, 4); ex[fps] = m.phases.release; assert(s.result === 'completed', fps + ' fps: saiu'); }
  assert(Math.abs(ex[30] - ex[144]) < 0.04, 'saída no mesmo instante a 30/144 fps');
  ok('independência de FPS: entrar/sair iguais a 30/60/144 fps (fases, pelve, porta, erro da mão)');
}

/* ---------- I) cola com o jogo ---------- */
{
  const html = read('index.html'), i0 = html.indexOf('js/gameplay/interactions.js'), i1 = html.indexOf('js/gameplay/vehicle-interactions.js');
  assert(i0 > 0 && i1 > i0, 'vehicle-interactions.js carrega depois de interactions.js');
  assert(/VehicleInteractions\.game\.begin\('in'/.test(read('js/gameplay/vehicle-anim.js')) && /game\.begin\('out'/.test(read('js/gameplay/vehicle-anim.js')) && /game\.update\(tr, dt\)/.test(read('js/gameplay/vehicle-anim.js')), 'vehicle-anim.js usa as sessões (entrar, sair, atualizar)');
  assert(/seatLean/.test(read('js/entities/occupants.js')) && /animatePassenger/.test(read('js/entities/vehicle-interact.js')) && /exitBlocked/.test(read('js/gameplay/mission.js')) && /game\.tick\(dt\)/.test(read('js/entities/vehicle-interact.js')), 'ligações: occupants (inércia), passageiro, mission (preso), tick');
  assert(typeof V.game === 'undefined', 'em Node a cola do jogo não é montada (não quebra o editor/testes)');
  ok('cola com o jogo: ordem dos scripts, pontos de ligação, sem efeitos fora do jogo');
}
/* ---------- J) P4: slot de passageiro jogável, perfil válido, token e cancelamento em cada fase ---------- */
{
  const dt = 1 / 60, car = mkCar({}), P = car.slot('passenger'), PX = car.slot('passenger_exit'), D = car.slot('driver');
  assert(P && PX && !P.lock && !PX.lock && P.vehicle.clips.enter === 'CAR_getin_RHS' && PX.vehicle.clips.exit === 'CAR_getout_RHS', 'passageiro: slots de entrada/saída pelo lado direito, clipes RHS, sem trava global');
  for (const sl of car.slots) assert(sl.version === 1 && I.CFG.POLICIES.indexOf(sl.collisionPolicy) >= 0 && sl.interruptRules, 'perfil normalizado em ' + sl.id);
  const prof = I.validateProfile({ id: 'car', version: 1, frames: car.frames, state: car.state, slots: car.slots }); assert(prof.ok, 'perfil do carro válido: ' + JSON.stringify(prof.errors));
  // motorista e passageiro usam o MESMO carro ao mesmo tempo (reservas independentes); dois no mesmo slot, não
  const aD = actorAt(10 + D.approach.pos[0], 5 + D.approach.pos[1], D.approach.yaw), aP = actorAt(10 + P.approach.pos[0], 5 + P.approach.pos[1], P.approach.yaw), aQ = actorAt(10 + P.approach.pos[0], 5 + P.approach.pos[1] + 0.2, P.approach.yaw);
  const rD = V.startSlot(aD, car, 'driver', env(), {}), rP = V.startSlot(aP, car, 'passenger', env(), {}), rQ = V.startSlot(aQ, car, 'passenger', env(), {});
  assert(rD.ok && rP.ok && !rQ.ok && rQ.reason === 'busy', 'motorista + passageiro juntos; segundo passageiro no mesmo slot: busy');
  assert(I.reservations().length === 2 && rD.session.token !== rP.session.token, 'duas reservas, dois tokens');
  let maxStep = 0, last = [aP.x, aP.z], phases = []; const sp = rP.session; for (let t = 0; t < 6 && !sp.done; t += dt) { sp.update(dt); maxStep = Math.max(maxStep, Math.hypot(aP.x - last[0], aP.z - last[1])); last = [aP.x, aP.z]; if (phases[phases.length - 1] !== sp.phase) phases.push(sp.phase); }
  assert(sp.done && sp.result === 'completed' && sp.outcome === 'inside' && /align,contact,action/.test(phases.join()) || sp.phase === 'done', 'passageiro entra: ' + phases + ' ' + sp.outcome); assert(maxStep < 0.1, 'sem teleporte do passageiro (passo máx. ' + (maxStep * 100).toFixed(1) + ' cm)');
  const S = car.toWorld('root', P.vehicle.seat); assert(sp.pelvis && Math.hypot(sp.pelvis[0] - S[0], sp.pelvis[1] - S[1], sp.pelvis[2] - S[2]) < 1e-6, 'pelve do passageiro no banco direito');
  I.cleanup(rD.session);
  // saída do passageiro e cancelamento em cada fase de cada slot de veículo: 0 reservas / travas / contatos; outcome coerente
  let combos = 0;
  for (const sid of ['driver', 'driver_exit', 'passenger', 'passenger_exit']) for (const ph of ['approach', 'align', 'contact', 'action', 'release']) for (const reason of ['push', 'use', 'vmove', 'vhit']) {
    const c2 = mkCar({}), sl = c2.slot(sid), a = actorAt(10 + sl.approach.pos[0] + 0.1, 5 + sl.approach.pos[1] + 0.1, sl.approach.yaw), r = V.startSlot(a, c2, sid, env(), {}); assert(r.ok, sid + ' inicia'); const s = r.session; let g = 0;
    while (s.phase !== ph && !s.done && g++ < 900) s.update(dt); if (s.phase !== ph) { I.cleanup(s); continue; } combos++;
    s.cancel(reason); for (let k = 0; k < 300 && !s.done; k++) s.update(dt);
    const L = sid + ' @' + ph + ' por ' + reason; assert(s.done && !I.reservations().length && !c2.lock && !Object.keys(c2.occupant).length && s.contacts.every(c => !c.active && c.w === 0), L + ': nada órfão');
    assert(s.outcome === 'inside' || s.outcome === 'outside', L + ': outcome definido (' + s.outcome + ')'); assert(I.cleanup(s.token) === false, L + ': cleanup idempotente'); assert(Number.isFinite(a.x + a.z + a.h), L + ': ator finito');
  }
  assert(combos >= 30, 'matriz de veículo: ' + combos);
  ok('P4 veículos: passageiro jogável (RHS, reservas independentes, sem teleporte), perfil válido, ' + combos + ' cancelamentos slot x fase x causa sem reserva/contato órfão');
}
console.log('TUDO OK');
