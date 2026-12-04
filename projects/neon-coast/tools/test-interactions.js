// Testes das interações contextuais (js/gameplay/interactions.js, sem jogo e sem assets/): node tools/test-interactions.js   (npm run test:interactions)
//   A) transformadas locais de objetos articulados; B) validação (alcance dos braços, distância, ocupado, bloqueado, estado, mãos);
//   C) Motion Warping limitado (limites de distância/ângulo, velocidade, caminho livre) e caminhada via locomotion até a aproximação;
//   D) porta com dobradiça: a mão segue a maçaneta real girando (erro < 1 cm), empurrar/puxar conforme o lado, inércia e fechamento sozinho;
//   E) objeto móvel: contatos em coordenadas locais (caixa carregada, parede que se move, assento em plataforma);
//   F) sentar/levantar (pelve), apoiar na parede, pegar/carregar/soltar (peso afeta a locomoção);
//   G) cancelamento/interrupção (empurrão, tiro, queda, jogador se afasta, objeto ocupado) e estado seguro; H) prioridade objeto x carro;
//   I) independência de FPS (30/60/144); J) integridade dos dados (data/interactions.json) e da cola com o jogo.
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
globalThis.THREE = require('three');
const I = require('../js/gameplay/interactions.js');
const Loco = require('../js/gameplay/locomotion.js');
const { NeonIK } = require('../js/entities/foot-ik.js');
const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/interactions.json'), 'utf8'));
const ok = m => console.log('ok: ' + m);
const T = DATA.templates, DEG = Math.PI / 180, B = I.CFG.BODY;
const mk = (tpl, id, pos, yawDeg, extra) => I.addObject(I.fromTemplate(T[tpl], Object.assign({ id, pos, yawDeg: yawDeg || 0 }, extra)));
const flat = () => 0;
const env = (boxes, extra) => Object.assign({ ground: flat, blocked: (x, z, r, obj) => (boxes || []).some(b => !(b.ignore && b.ignore === obj) && x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) }, extra);
const actorAt = (x, z, h) => ({ x, y: 0, z, h });
/* erro do braço (IK de dois ossos do núcleo): da posição do ombro ao alvo; alvo no alcance => erro ~ 0 */
function armErr(a, t) {
  const sh = I.shoulderOf(a, t.chain, t.posture), r = NeonIK.twoBone(sh, [sh[0], sh[1] - B.L1, sh[2]], [sh[0], sh[1] - B.L1 - B.L2, sh[2]], t.pos, [0, -1, 0], { L1: B.L1, L2: B.L2 });
  return r.err;
}
/* roda a sessão até acabar (ou t máx.), medindo o erro do IK da mão enquanto o contato está firme (peso >= 0.99) */
function run(s, dt, tmax, hook) {
  const m = { err: 0, n: 0, minW: 1 }, tg = [];
  for (let t = 0; t < tmax && !s.done; t += dt) {
    if (hook) hook(s, t); I.step(dt);
    for (const c of s.contactTargets(tg)) if (c.weight >= 0.99) { m.err = Math.max(m.err, armErr(s.a, c)); m.n++; }
  }
  return m;
}
const reset = () => I.reset();

/* ---------- A) transformadas ---------- */
{
  reset(); const d = mk('door', 'd', [10, 0.3, 5], 90);
  // yaw 90: +x local vai para -z do mundo (x' = x cos + z sin; z' = -x sin + z cos)
  const w = d.toWorld('root', [1, 0, 0]); assert(Math.abs(w[0] - 10) < 1e-9 && Math.abs(w[2] - 4) < 1e-9 && Math.abs(w[1] - 0.3) < 1e-9, 'yaw de 90 graus');
  for (const ang of [0, 0.4, 1.2, 1.7]) {
    d.state.angle = ang; const p = [0.36, 0.98, 0.07], wp = d.toWorld('leaf', p), back = d.toLocal('leaf', wp);
    assert(Math.hypot(back[0] - p[0], back[1] - p[1], back[2] - p[2]) < 1e-9, 'toLocal inverte toWorld (ângulo ' + ang + ')');
    const hinge = d.toWorld('root', [-0.45, 0, 0]), r0 = Math.hypot(...[0, 1, 2].map(i => d.toWorld('leaf', [0.36, 0.98, 0.07])[i] - hinge[i] * (i !== 1 ? 1 : 0) - (i === 1 ? 0 : 0)));
    assert(Math.abs(Math.hypot(wp[0] - hinge[0], wp[2] - hinge[2]) - Math.hypot(0.81, 0.07)) < 1e-9, 'a maçaneta gira em torno da dobradiça (raio constante)');
  }
  d.state.angle = 0; const cl = d.toWorld('leaf', [0.36, 0.98, 0.07]); d.state.angle = Math.PI / 2; const op = d.toWorld('leaf', [0.36, 0.98, 0.07]); assert(Math.hypot(cl[0] - op[0], cl[2] - op[2]) > 1, 'porta aberta 90 graus move a maçaneta');
  d.setTransform([20, 0, -3], 0.5); const w2 = d.toWorld('leaf', [0.36, 0.98, 0.07]); d.setTransform([10, 0.3, 5], 90 * DEG); assert(w2[0] !== w[0]);
  ok('transformadas locais: yaw do THREE, peça articulada em torno da dobradiça, toLocal inverte toWorld');
}

/* ---------- B) validação ---------- */
{
  reset(); const d = mk('door', 'd', [0, 0, 0], 0), A = d.approachOf(d.slot('push')), E = env([]);
  const near = actorAt(A.x, A.z, A.h);
  assert(I.validate(near, d, d.slot('push'), E).ok, 'perto da aproximação: válido');
  const far = I.validate(actorAt(A.x, A.z + 6, Math.PI), d, d.slot('push'), E); assert(!far.ok && far.reason === 'far', 'alvo fora do raio: rejeitado (' + far.reason + ')');
  // alcance dos braços: maçaneta alta demais para a aproximação
  const tall = I.fromTemplate(T.door, { id: 'tall', pos: [30, 0, 0] }); tall.slots[0].contacts[0].local = [0.36, 1.98, 0.07];
  let r = I.validate(actorAt(30 + 0.17, 0.33, Math.PI), tall, tall.slots[0], E); assert(!r.ok && r.reason === 'unreachable', 'maçaneta fora do alcance do braço: rejeitada (' + r.reason + ')');
  const fr = I.fromTemplate(T.door, { id: 'fr', pos: [40, 0, 0] }); fr.slots[0].approach.pos = [0.17, 0, 0.9];
  r = I.validate(actorAt(40.17, 0.9, Math.PI), fr, fr.slots[0], E); assert(!r.ok && r.reason === 'unreachable', 'aproximação longe demais da maçaneta: rejeitada');
  assert(I.validate(near, d, d.slot('push'), E).worstReach < I.armReach(near) * I.CFG.REACH_OK, 'alcance real dentro do limite');
  // ocupado, bloqueado, estado, desnível, mãos
  const s1 = I.startSession(near, d, 'push', E); assert(s1.ok);
  assert(I.validate(actorAt(A.x, A.z, A.h), d, d.slot('push'), E).reason === 'busy', 'objeto em uso: busy'); s1.session.cancel('use', { hard: true });
  assert(I.validate(near, d, d.slot('push'), env([{ x0: A.x - 0.1, x1: A.x + 0.1, z0: A.z - 0.1, z1: A.z + 0.1 }])).reason === 'blocked', 'aproximação bloqueada por colisor');
  assert(I.validate(near, d, d.slot('push'), env([{ x0: A.x - 0.1, x1: A.x + 0.1, z0: A.z - 0.1, z1: A.z + 0.1, ignore: d }])).ok, 'o colisor do próprio objeto não conta');
  d.state.angle = 0.8; assert(I.validate(near, d, d.slot('push'), E).reason === 'state', 'porta já aberta: estado'); d.state.angle = 0;
  assert(I.validate(near, d, d.slot('push'), env([], { ground: () => 1.2 })).reason === 'level', 'desnível grande até a aproximação: level');
  const cr = mk('crate', 'c', [20, 0.25, 20], 0), Ac = cr.approachOf(cr.slot('pick'));
  assert(I.validate(actorAt(Ac.x, Ac.z, Ac.h), cr, cr.slot('pick'), env([], { handsFree: false })).reason === 'hands', 'arma nas mãos: não pega a caixa');
  assert(I.validate(actorAt(Ac.x, Ac.z, Ac.h), cr, cr.slot('pick'), E).ok, 'caixa: alcance com a postura agachada');
  ok('validação: alcance dos braços, distância, ocupado, bloqueado, estado, desnível e mãos ocupadas rejeitam; válido passa');
}

/* ---------- C) Motion Warping limitado + caminhada ---------- */
{
  reset(); const L = I.CFG.WARP;
  const p1 = I.Warp.plan({ x: 0, z: 0, h: 0 }, { x: 0.3, z: 0.2, h: 0.5 }, L); assert(p1.ok && p1.dur >= L.minDur, 'dentro do limite: ok');
  assert(I.Warp.plan({ x: 0, z: 0, h: 0 }, { x: 1.2, z: 0, h: 0 }, L).reason === 'dist', 'além da distância máxima: fora do limite');
  assert(I.Warp.plan({ x: 0, z: 0, h: 0 }, { x: 0.1, z: 0, h: 2 }, L).reason === 'angle', 'além do ângulo máximo: fora do limite');
  const pl = I.Warp.plan({ x: 0, z: 0, h: 0 }, { x: 0.6, z: 0, h: 0 }, L); assert(Math.abs(pl.dur - 0.6 / L.speed) < 1e-9, 'a duração respeita a velocidade máxima (sem teleporte)');
  // sessão: velocidade do corpo durante o warp nunca passa do limite; aproximação aparece quando fora do limite
  const d = mk('door', 'd', [0, 0, 0], 0), A = d.approachOf(d.slot('push')), E = env([]);
  const a = actorAt(A.x + 0.4, A.z + 0.25, Math.PI + 0.5), r = I.startSession(a, d, 'push', E); assert(r.ok && r.session.phase === 'align', 'dentro do limite: começa direto no warp');
  let maxV = 0, maxW = 0, px = a.x, pz = a.z, ph = a.h; const dt = 1 / 60;
  while (r.session.phase === 'align' && !r.session.done) { I.step(dt); maxV = Math.max(maxV, Math.hypot(a.x - px, a.z - pz) / dt); maxW = Math.max(maxW, Math.abs(Math.atan2(Math.sin(a.h - ph), Math.cos(a.h - ph))) / dt); px = a.x; pz = a.z; ph = a.h; }
  assert(maxV <= L.speed * 1.6 + 1e-6 && maxW <= L.turn * 1.6 + 1e-6, 'velocidade do warp limitada (' + maxV.toFixed(2) + ' m/s, ' + maxW.toFixed(2) + ' rad/s)');
  assert(Math.hypot(a.x - A.x, a.z - A.z) < 0.02 && Math.abs(Math.atan2(Math.sin(a.h - A.h), Math.cos(a.h - A.h))) < 0.02, 'o warp termina exatamente na pose de aproximação');
  r.session.cancel('use', { hard: true });
  // fora do limite: caminha via locomotion até a aproximação (Locomotion real) e só então faz o warp
  reset(); const d2 = mk('door', 'd2', [0, 0, 0], 0), A2 = d2.approachOf(d2.slot('push')), E2 = env([]);
  const p = Loco.create(); p.x = A2.x + 1.5; p.z = A2.z + 1.2; p.y = 0; p.h = Math.PI * 0.2; Loco.init(p);
  const st = I.startSession(p, d2, 'push', E2); assert(st.ok && st.session.phase === 'approach' && st.validation.walk, 'fora do limite: fase approach (caminhada)');
  const It = {}, ctx = { sp: 2, sprint: false, aiming: false, air: false, stunned: false, camA: 0 }; let seen = false, dmax = 0;
  for (let t = 0; t < 8 && !st.session.done; t += dt) {
    if (st.session.phase === 'approach') { const it = st.session.intent(It); Object.assign(It, Loco.intent({}, 0, 0, 0), { l: it.l, mag: it.mag, dx: it.dx, dz: it.dz, heading: it.heading }); ctx.sp = it.speed; Loco.step(p, It, dt, ctx); p.x += p.dX; p.z += p.dZ; seen = true; dmax = Math.max(dmax, Math.hypot(p.vx, p.vz)); }
    I.step(dt); if (st.session.phase === 'contact') break;
  }
  assert(seen && st.session.phase === 'contact', 'chegou pela locomoção e passou por align -> contact (fase ' + st.session.phase + ')');
  assert(dmax <= I.CFG.APPROACH.speedMax + 0.3, 'caminhada limitada (' + dmax.toFixed(2) + ' m/s)');
  assert(Math.hypot(p.x - A2.x, p.z - A2.z) < 0.03, 'na aproximação ao tocar');
  st.session.cancel('use', { hard: true });
  // caminho bloqueado: o warp não atravessa geometria
  reset(); const d3 = mk('door', 'd3', [0, 0, 0], 0), A3 = d3.approachOf(d3.slot('push')); const wall = [{ x0: A3.x - 0.6, x1: A3.x + 0.6, z0: A3.z + 0.15, z1: A3.z + 0.25 }];
  const a3 = actorAt(A3.x, A3.z + 0.5, A3.h), r3 = I.startSession(a3, d3, 'push', env(wall)); assert(!r3.ok && r3.reason === 'blocked', 'caminho com colisor no meio: rejeitado em vez de atravessar (' + r3.reason + ')');
  // a pose de aproximação muda de lugar durante a caminhada (porta anda): continua válido e termina no lugar novo
  // timeout/travado/jogador se mexe cancelam a aproximação sem mexer em nada
  reset(); const d4 = mk('door', 'd4', [0, 0, 0], 0), A4 = d4.approachOf(d4.slot('push')); const a4 = actorAt(A4.x + 1.4, A4.z + 0.5, 0), r4 = I.startSession(a4, d4, 'push', env([]));
  for (let t = 0; t < 2; t += dt) I.step(dt); assert(r4.session.done && r4.session.reason === 'stuck', 'parado longe da aproximação: cancela (stuck) sem tocar no objeto'); assert(d4.state.angle === 0 && !d4.lock);
  reset(); const a5 = actorAt(A4.x + 1.4, A4.z + 0.5, 0), d5 = mk('door', 'd5', [0, 0, 0], 0), r5 = I.startSession(a5, d5, 'push', env([])); r5.session.input.move = true; I.step(dt);
  assert(r5.session.done && r5.session.reason === 'moved', 'jogador mexe nas teclas na aproximação: cancela');
  ok('Motion Warping: limites de distância/ângulo, velocidade máxima, caminho livre; fora do limite caminha pela locomotion até a aproximação');
}

/* ---------- D) porta ---------- */
{
  for (const [slotId, ch, sign] of [['push', 'rhand', 1], ['pull', 'lhand', -1]]) {
    reset(); const yawD = 37, door = mk('door', 'd', [10, 0.3, 5], yawD), slot = door.slot(slotId), A = door.approachOf(slot), E = env([]);
    // o ator começa na aproximação (rodada com o objeto); mede erro da mão contra a maçaneta REAL (toWorld da folha) durante todo o contato
    const a = actorAt(A.x, A.z, A.h); a.y = 0.3; const E2 = env([], { ground: () => 0.3 });
    const r = I.startSession(a, door, slotId, E2); assert(r.ok, slotId + ' válido (' + r.reason + ')'); const s = r.session, events = []; s.on(e => events.push(e));
    let worst = 0, handleErr = 0, n = 0, maxAng = 0, tg = [], held = 0;
    for (let t = 0; t < 8 && !s.done; t += 1 / 60) {
      I.step(1 / 60); maxAng = Math.max(maxAng, door.state.angle);
      for (const c of s.contactTargets(tg)) if (c.weight >= 0.99) {
        const handle = door.toWorld('leaf', s.slot.contacts[0].local); handleErr = Math.max(handleErr, Math.hypot(c.pos[0] - handle[0], c.pos[1] - handle[1], c.pos[2] - handle[2]));
        worst = Math.max(worst, armErr(a, c)); n++; held = Math.max(held, door.state.angle);
      }
    }
    assert(n > 25, 'mão ficou firme por ' + n + ' quadros'); assert(worst < 0.01, slotId + ': mão acompanha a porta girando, erro máx do braço ' + (worst * 1000).toFixed(3) + ' mm < 10 mm'); assert(handleErr < 1e-9);
    assert(held > 0.25, 'a mão segurou a maçaneta com a porta já girando (' + (held / DEG).toFixed(0) + ' graus)');
    assert(s.result === 'completed' && maxAng > 70 * DEG, slotId + ': porta abriu ' + (maxAng / DEG).toFixed(0) + ' graus');
    assert(events.some(e => e.type === 'contact' && e.on) && events.some(e => e.type === 'contact' && !e.on), 'eventos de contato (entrada e saída)');
    assert(events.filter(e => e.type === 'phase').map(e => e.to).join() === 'contact,action,release,done', 'fases em ordem: ' + events.filter(e => e.type === 'phase').map(e => e.to).join());
    // atravessou: terminou do outro lado da porta (eixo z local) — push vai para -z local, pull para +z local
    const loc = door.toLocal('root', [a.x, 0.3, a.z]); assert(loc[2] * sign < -0.7 || (slotId === 'pull' && loc[2] > 0.7), slotId + ': atravessou a porta (z local ' + loc[2].toFixed(2) + ')');
    assert(!door.lock && !door.occupant[slotId], 'liberou o objeto');
    // a porta fecha sozinha depois de um tempo (e não antes de abrir)
    const ang0 = door.state.angle; for (let t = 0; t < 14; t += 1 / 60) I.step(1 / 60); assert(door.state.angle < 0.05 && ang0 > 0.5, 'a porta fecha sozinha (' + ang0.toFixed(2) + ' -> ' + door.state.angle.toFixed(3) + ')');
    assert(I.validate(actorAt(A.x, A.z, A.h), door, slot, E2).ok, 'fechada, pode usar de novo');
  }
  // lado certo: dentro da mesma porta, o slot mais próximo do ator vence (empurrar de um lado, puxar do outro)
  reset(); const door = mk('door', 'd', [0, 0, 0], 0), E = env([]);
  const front = I.pickObject(actorAt(0.2, 0.6, Math.PI), Math.PI, E), back = I.pickObject(actorAt(0.2, -0.6, 0), 0, E);
  assert(front && front.slot.id === 'push' && back && back.slot.id === 'pull', 'o lado em que o ator está decide empurrar ou puxar');
  assert(I.pickObject(actorAt(0.2, 1.4, 0), 0, E) === null, 'de costas para a porta não oferece o uso');
  // inércia: depois de solta a porta continua girando e perde velocidade (atrito); dinâmica independente do dt
  reset(); const dA = mk('door', 'a', [0, 0, 0], 0), dB = mk('door', 'b', [0, 0, 0], 0); dA.dyn.drive = 1.0; dB.dyn.drive = 1.0;
  for (let t = 0; t < 0.6; t += 1 / 30) I.tickObject(dA, 1 / 30); for (let t = 0; t < 0.6; t += 1 / 144) I.tickObject(dB, 1 / 144);
  dA.dyn.drive = dB.dyn.drive = null; for (let t = 0; t < 1; t += 1 / 30) I.tickObject(dA, 1 / 30); for (let t = 0; t < 1; t += 1 / 144) I.tickObject(dB, 1 / 144);
  assert(Math.abs(dA.state.angle - dB.state.angle) < 0.03, 'dinâmica da porta igual a 30 e 144 fps (' + dA.state.angle.toFixed(3) + ' x ' + dB.state.angle.toFixed(3) + ')');
  assert(dA.state.angle <= dA.dyn.max + 1e-9 && dA.state.angle >= dA.dyn.min - 1e-9, 'respeita os limites da dobradiça');
  ok('porta: mão segue a maçaneta real girando (erro < 10 mm; contato exato), empurra/puxa conforme o lado, inércia e fecha sozinha');
}

/* ---------- E) objeto móvel: contato em coordenadas locais ---------- */
{
  reset(); const E = env([]), crate = mk('crate', 'c', [5, 0.25, 5], 20), Ac = crate.approachOf(crate.slot('pick')), a = actorAt(Ac.x, Ac.z, Ac.h);
  const r = I.startSession(a, crate, 'pick', E); assert(r.ok, 'caixa válida (' + r.reason + ')'); const s = r.session; let worst = 0, n = 0, tg = [];
  // pega (contato + levantar), depois anda em círculo carregando: a caixa gira e anda com o ator; as mãos seguem os pontos locais
  const dt = 1 / 60; let t = 0;
  while (s.phase !== 'hold' && t < 6) { I.step(dt); t += dt; for (const c of s.contactTargets(tg)) if (c.weight >= 0.99) { worst = Math.max(worst, armErr(a, Object.assign({ posture: s.phase === 'hold' ? null : s.slot.posture }, c))); n++; } }
  assert(s.phase === 'hold' && crate.carried === s, 'chegou ao carregar (' + s.phase + ')');
  let moved = 0, minW = 1, hmax = 0;
  for (let k = 0; k < 360; k++) {
    a.h += 1.5 * dt; a.x += Math.sin(a.h) * 1.8 * dt; a.z += Math.cos(a.h) * 1.8 * dt; I.step(dt);
    const g1 = crate.toWorld('root', [0.26, 0, 0]), g2 = crate.toWorld('root', [-0.26, 0, 0]); moved = Math.max(moved, Math.hypot(g1[0] - g2[0], g1[2] - g2[2]));
    for (const c of s.contactTargets(tg)) { minW = Math.min(minW, c.weight); const loc = crate.toLocal('root', c.pos), want = s.slot.contacts.find(q => q.chain === c.chain).local; assert(Math.hypot(loc[0] - want[0], loc[1] - want[1], loc[2] - want[2]) < 1e-9, 'contato fica no mesmo ponto LOCAL da caixa'); if (c.weight >= 0.99) { worst = Math.max(worst, armErr(a, c)); n++; } }
    hmax = Math.max(hmax, Math.abs(crate.pos[1] - (a.y + s.ctx.m.anchor[1])));
  }
  assert(n > 300 && worst < 0.01, 'caixa carregada em curva: erro da mão ' + (worst * 1000).toFixed(3) + ' mm'); assert(minW >= 0.99, 'as mãos não soltam andando (peso mín. ' + minW.toFixed(2) + ')'); assert(hmax < 0.03, 'a caixa fica na altura do peito');
  const sc = s.locoScale(); assert(sc && sc.speed < 1 && sc.speed >= 0.5 && sc.sprint === false, 'peso reduz a velocidade (' + sc.speed.toFixed(2) + ') e proíbe correr');
  s.cancel('use'); // sem hard: solta animado
  // parede que se move (objeto com contato local): o corpo acompanha e a mão continua na superfície
  reset(); const wall = mk('wall', 'w', [0, 0, 0], 0), Aw = wall.approachOf(wall.slot('lean')), aw = actorAt(Aw.x, Aw.z, Aw.h), rw = I.startSession(aw, wall, 'lean', E); assert(rw.ok, 'parede válida'); const sw = rw.session;
  let tt = 0; while (sw.phase !== 'hold' && tt < 4) { I.step(dt); tt += dt; } assert(sw.phase === 'hold', 'encostou');
  let worstW = 0, nw = 0; for (let k = 0; k < 240; k++) { wall.setTransform([wall.pos[0] + 0.7 * dt, 0, wall.pos[2] + 0.3 * dt], wall.yaw + 0.2 * dt); I.step(dt); for (const c of sw.contactTargets(tg)) if (c.weight >= 0.99) { worstW = Math.max(worstW, armErr(aw, c)); nw++; const loc = wall.toLocal('root', c.pos); assert(Math.abs(loc[2]) < 1e-9, 'a mão fica NA superfície local da parede'); } }
  assert(nw > 200 && worstW < 0.01, 'parede que se move: contato local mantido (erro ' + (worstW * 1000).toFixed(3) + ' mm)'); assert(Math.hypot(aw.x - wall.approachOf(wall.slot('lean')).x, aw.z - wall.approachOf(wall.slot('lean')).z) < 0.2, 'o corpo acompanha a parede');
  sw.cancel('use', { hard: true });
  // assento em plataforma que anda e gira: a pelve segue o assento
  reset(); const ch = mk('chair', 'ch', [0, 0, 0], 0), Ach = ch.approachOf(ch.slot('sit')), ac = actorAt(Ach.x, Ach.z, Ach.h), rc = I.startSession(ac, ch, 'sit', E); assert(rc.ok); const sc2 = rc.session;
  tt = 0; while (sc2.phase !== 'hold' && tt < 6) { I.step(dt); tt += dt; } assert(sc2.phase === 'hold', 'sentou');
  let perr = 0; for (let k = 0; k < 240; k++) { ch.setTransform([ch.pos[0] + 1.2 * dt, 0, ch.pos[2] + 0.5 * dt], ch.yaw + 0.5 * dt); I.step(dt); const S = ch.toWorld('root', [0, 0.59, -0.1]); perr = Math.max(perr, Math.hypot(sc2.pelvis[0] - S[0], sc2.pelvis[1] - S[1], sc2.pelvis[2] - S[2])); }
  assert(perr < 0.01, 'a pelve segue o assento em movimento (erro ' + (perr * 1000).toFixed(2) + ' mm)');
  sc2.cancel('use', { hard: true });
  ok('objeto móvel: caixa carregada, parede deslizando e assento em plataforma mantêm contato/pelve nos pontos locais');
}

/* ---------- F) sentar, pegar/soltar ---------- */
{
  reset(); const dt = 1 / 60, E = env([]), ch = mk('chair', 'ch', [3, 0, 3], 180), A = ch.approachOf(ch.slot('sit')), a = actorAt(A.x, A.z, A.h);
  const r = I.startSession(a, ch, 'sit', E); assert(r.ok); const s = r.session; let t = 0, minY = 9, noFoot = false;
  while (s.phase !== 'hold' && t < 6) { I.step(dt); t += dt; if (s.pelvis) minY = Math.min(minY, s.pelvis[1]); noFoot = noFoot || s.pose.noFoot; }
  const S = ch.toWorld('root', [0, 0.59, -0.1]); assert(s.phase === 'hold' && Math.hypot(s.pelvis[0] - S[0], s.pelvis[1] - S[1], s.pelvis[2] - S[2]) < 1e-6, 'pelve no assento'); assert(Math.abs(t - (0.05 + 1.5 + 0.2)) < 0.5, 'tempo de sentar ' + t.toFixed(2) + ' s');
  assert(noFoot && s.pose.clip === 'SEAT_idle' && s.owns(), 'sentado: clipe SEAT_idle, sem Foot IK, personagem sob controle da interação');
  assert(I.validate(actorAt(A.x, A.z, A.h), ch, ch.slot('sit'), E).reason === 'busy', 'cadeira ocupada');
  s.request('release'); t = 0; while (!s.done && t < 4) { I.step(dt); t += dt; }
  assert(s.result === 'completed' && Math.hypot(a.x - A.x, a.z - A.z) < 0.02 && Math.abs(a.y) < 1e-9, 'levantou na aproximação, em pé no chão'); assert(!ch.occupant.sit, 'liberou a cadeira');
  // a pelve desce suave (sem salto > 12 cm por quadro) e chega ao assento
  { reset(); const c2 = mk('chair', 'c2', [0, 0, 0], 0), A2 = c2.approachOf(c2.slot('sit')), a2 = actorAt(A2.x, A2.z, A2.h), s2 = I.startSession(a2, c2, 'sit', E).session; let prev = null, jump = 0; for (let k = 0; k < 300 && s2.phase !== 'hold'; k++) { I.step(dt); if (s2.pelvis) { if (prev) jump = Math.max(jump, Math.hypot(s2.pelvis[0] - prev[0], s2.pelvis[1] - prev[1], s2.pelvis[2] - prev[2])); prev = s2.pelvis.slice(); } } assert(jump < 0.04, 'pelve sem saltos (' + (jump * 100).toFixed(1) + ' cm/quadro)'); s2.cancel('use', { hard: true }); }
  // saída bloqueada na frente: sai de lado (exits) em vez de ficar preso no móvel
  { reset(); const c3 = mk('chair', 'c3', [0, 0, 0], 0), A3 = c3.approachOf(c3.slot('sit')), a3 = actorAt(A3.x, A3.z, A3.h), blockers = [], E3 = env(blockers); const s3 = I.startSession(a3, c3, 'sit', E3).session; while (s3.phase !== 'hold') I.step(dt);
    blockers.push({ x0: A3.x - 0.35, x1: A3.x + 0.35, z0: A3.z - 0.35, z1: A3.z + 0.35 }); s3.request('release'); while (!s3.done) I.step(dt);
    assert(!E3.blocked(a3.x, a3.z, 0.28, c3) && Math.hypot(a3.x - A3.x, a3.z - A3.z) > 0.3, 'saída bloqueada: levanta ao lado (' + a3.x.toFixed(2) + ',' + a3.z.toFixed(2) + ')'); }
  // pegar e soltar
  reset(); const cr = mk('crate', 'cr', [8, 0.25, 8], 0), Ac = cr.approachOf(cr.slot('pick')), ap = actorAt(Ac.x, Ac.z, Ac.h), rp = I.startSession(ap, cr, 'pick', E); const sp = rp.session; t = 0;
  while (sp.phase !== 'hold' && t < 5) { I.step(dt); t += dt; } assert(sp.phase === 'hold' && !sp.owns(), 'carregando: jogador livre (owns=false)'); assert(Math.abs(cr.pos[1] - 1.12) < 0.05, 'caixa subiu ao peito (y=' + cr.pos[1].toFixed(2) + ')');
  assert(sp.pose.clip === 'IDLE_stance' && !sp.pose.noFoot, 'carregando: Foot IK ligado');
  sp.request('release'); t = 0; while (!sp.done && t < 4) { I.step(dt); t += dt; }
  const gy = 0.25; assert(sp.result === 'completed' && Math.abs(cr.pos[1] - gy) < 0.01 && Math.hypot(cr.pos[0] - (ap.x + Math.sin(ap.h) * 0.6), cr.pos[2] - (ap.z + Math.cos(ap.h) * 0.6)) < 0.02, 'soltou no chão à frente'); assert(cr.carried === null && sp.locoScale() === null);
  // encostar
  reset(); const wl = mk('wall', 'wl', [0, 0, 0], 0), Aw = wl.approachOf(wl.slot('lean')), aw = actorAt(Aw.x, Aw.z, Aw.h), sw = I.startSession(aw, wl, 'lean', E).session; t = 0;
  while (sw.phase !== 'hold' && t < 4) { I.step(dt); t += dt; } assert(Math.abs(sw.lean - 9 * DEG) < 1e-6 && sw.pose.clip === 'Plyrlean_loop', 'encostado: corpo inclinado e clipe de apoio'); sw.input.move = true; I.step(dt); I.step(dt); while (!sw.done) I.step(dt); assert(sw.result === 'completed' && sw.lean === 0, 'tecla de andar solta o apoio');
  ok('sentar/levantar (pelve), saída alternativa, pegar/carregar/soltar com peso, apoiar na parede');
}

/* ---------- G) cancelamento e interrupção ---------- */
{
  const dt = 1 / 60, E = env([]);
  // empurrão no meio da porta (hard): estado seguro imediato, mão solta, porta livre e assentando sozinha
  reset(); let door = mk('door', 'd', [0, 0, 0], 0), A = door.approachOf(door.slot('push')), a = actorAt(A.x, A.z, A.h), s = I.startSession(a, door, 'push', E).session; const ev = []; s.on(e => ev.push(e));
  while (s.phase !== 'action') I.step(dt); for (let k = 0; k < 20; k++) I.step(dt); const px = a.x, pz = a.z;
  s.cancel('push'); assert(s.done && s.result === 'cancelled' && s.reason === 'push', 'empurrão cancela na hora'); assert(ev.some(e => e.type === 'cancel' && e.hard), 'evento de cancelamento duro');
  assert(s.contacts.every(c => c.w === 0 && !c.active) && s.contactTargets([]).length === 0, 'mãos soltas imediatamente'); assert(!door.lock && !door.occupant.push && door.dyn.drive === null, 'porta liberada e sem mão');
  assert(Math.hypot(a.x - px, a.z - pz) < 1e-9, 'o personagem fica onde está (Balance assume dali)'); const x0 = a.x; for (let k = 0; k < 30; k++) I.step(dt); assert(a.x === x0, 'sessão encerrada não mexe mais no personagem');
  for (let k = 0; k < 60 * 12; k++) I.step(dt); assert(door.state.angle < 0.05, 'a porta solta termina fechando sozinha');
  // interrupções automáticas via env.interrupt: tiro (hurt), queda, Balance (trans)
  for (const why of ['hurt', 'fall', 'trans', 'stun', 'dead']) {
    reset(); door = mk('door', 'd', [0, 0, 0], 0); A = door.approachOf(door.slot('pull')); a = actorAt(A.x, A.z, A.h); let fire = false; const E2 = env([], { interrupt: () => fire ? why : null }); s = I.startSession(a, door, 'pull', E2).session;
    while (s.phase !== 'action') I.step(dt); fire = true; I.step(dt); assert(s.done && s.reason === why && s.contacts.every(c => c.w === 0), 'interrupção ' + why + ' devolve ao estado seguro');
  }
  // sentado + empurrão/tiro: levanta em lugar livre, não fica dentro do móvel; carregando + tiro: caixa cai no chão à frente
  reset(); const ch = mk('chair', 'ch', [0, 0, 0], 0), Ac = ch.approachOf(ch.slot('sit')); a = actorAt(Ac.x, Ac.z, Ac.h); s = I.startSession(a, ch, 'sit', E).session; while (s.phase !== 'hold') I.step(dt);
  assert(Math.hypot(a.x - Ac.x, a.z - Ac.z) > 0.3, 'sentado: raiz no assento'); s.cancel('push'); assert(s.done && Math.hypot(a.x - Ac.x, a.z - Ac.z) < 1e-6 && s.pelvis === null, 'empurrão sentado: em pé na aproximação, sem pelve forçada');
  reset(); const cr = mk('crate', 'c', [4, 0.25, 4], 0), Acr = cr.approachOf(cr.slot('pick')); a = actorAt(Acr.x, Acr.z, Acr.h); s = I.startSession(a, cr, 'pick', E).session; while (s.phase !== 'hold') I.step(dt);
  s.cancel('shot'); assert(s.done && cr.carried === null && Math.abs(cr.pos[1] - 0.25) < 1e-6 && s.locoScale() === null, 'tiro carregando: caixa cai no chão'); assert(Math.hypot(cr.pos[0] - a.x, cr.pos[2] - a.z) < 1, 'perto do personagem');
  // cancelamento suave (F de novo / jogador se afasta): animação de saída acelerada, sem pular
  reset(); const ch2 = mk('chair', 'ch2', [0, 0, 0], 0), A2 = ch2.approachOf(ch2.slot('sit')); a = actorAt(A2.x, A2.z, A2.h); s = I.startSession(a, ch2, 'sit', E).session; while (s.phase !== 'action') I.step(dt); for (let k = 0; k < 20; k++) I.step(dt);
  s.cancel('use'); assert(!s.done && s.phase === 'release', 'cancelamento suave a meio caminho de sentar: anima a volta'); let t = 0; while (!s.done && t < 3) { I.step(dt); t += dt; } assert(s.done && t < 1.0, 'volta rápida (' + t.toFixed(2) + ' s)'); assert(Math.hypot(a.x - A2.x, a.z - A2.z) < 0.02, 'terminou em pé na aproximação');
  // removeram o objeto no meio: cancelamento duro
  reset(); door = mk('door', 'd', [0, 0, 0], 0); A = door.approachOf(door.slot('push')); a = actorAt(A.x, A.z, A.h); s = I.startSession(a, door, 'push', E).session; I.step(dt); I.removeObject(door); assert(s.done && s.reason === 'removed');
  // objeto ocupado: segunda tentativa na mesma porta é rejeitada; vagas diferentes do mesmo objeto são independentes
  reset(); door = mk('door', 'd', [0, 0, 0], 0); A = door.approachOf(door.slot('push')); a = actorAt(A.x, A.z, A.h); const r1 = I.startSession(a, door, 'push', E), r2 = I.startSession(actorAt(A.x, A.z, A.h), door, 'push', E), r3 = I.startSession(actorAt(0.2, -0.33, 0), door, 'pull', E);
  assert(r1.ok && !r2.ok && r2.reason === 'busy' && !r3.ok && r3.reason === 'busy', 'porta em uso trava as duas faces');
  ok('cancelamento: empurrão/tiro/queda/stun/morte -> estado seguro na hora (mão solta, porta/caixa/cadeira liberadas); suave anima a volta; ocupado rejeita');
}

/* ---------- H) prioridade: objeto x entrar no carro ---------- */
{
  const ch = I.choose;
  assert(ch([{ kind: 'object', dist: 1.0, cos: 0.9 }, { kind: 'car', dist: 3.0, cos: 0.5 }]).kind === 'object', 'objeto perto e à frente vence o carro distante');
  assert(ch([{ kind: 'object', dist: 3.0, cos: 0.9 }, { kind: 'car', dist: 1.5, cos: 0.3 }]).kind === 'car', 'carro mais perto vence');
  assert(ch([{ kind: 'object', dist: 1.5, cos: -0.5 }, { kind: 'car', dist: 4.0, cos: 0.6 }]).kind === 'car', 'objeto atrás (sem olhar) não rouba a tecla do carro');
  assert(ch([{ kind: 'object', dist: 0.5, cos: -0.5 }, { kind: 'car', dist: 4.0, cos: 0.6 }]).kind === 'object', 'objeto colado vale mesmo sem olhar');
  assert(ch([{ kind: 'object', dist: 1.2, cos: 0.7 }, { kind: 'car', dist: 1.2, cos: 0.7 }]).kind === 'car', 'empate: o carro (comportamento de sempre)');
  assert(ch([{ kind: 'object', dist: 1.0, cos: 0.9 }, { kind: 'car', dist: 5.5, cos: 1 }]).kind === 'object' && ch([{ kind: 'car', dist: 5.5, cos: 1 }]) === null, 'carro além de 4,8 m não entra na disputa');
  assert(ch([{ kind: 'object', dist: 2.4, cos: 0.95 }, { kind: 'car', dist: 2.3, cos: 0.2 }]).kind === 'object', 'o olhar desempata: olhando para o objeto, carro de lado perde');
  assert(ch([]) === null && ch([{ kind: 'object', dist: 1, cos: 0.1 }]) === null, 'sem candidato válido: nada');
  // pickObject: olhar decide entre objetos; fora do olhar (e longe) não escolhe
  reset(); mk('chair', 'a', [0, 0, 0], 0); mk('crate', 'b', [0, 0.25, -3], 0); const Ea = env([]);
  const tgt = I.pickObject(actorAt(0, 0.62, 0), 0, Ea); assert(tgt && tgt.obj.id === 'a', 'na aproximação da cadeira: cadeira');
  const tg2 = I.pickObject(actorAt(0, -4.0, 0), 0, Ea); assert(tg2 && tg2.obj.id === 'b', 'perto da caixa e olhando para ela: caixa');
  ok('prioridade: distância + olhar; empate/dúvida vai para o carro; objeto colado vale; carro longe fora da disputa');
}

/* ---------- I) independência de FPS ---------- */
{
  const outs = {};
  for (const fps of [30, 60, 144]) {
    const dt = 1 / fps; reset(); const door = mk('door', 'd', [0, 0, 0], 25), A = door.approachOf(door.slot('push')), E = env([]);
    const p = Loco.create(); p.x = A.x + 1.2 * Math.sin(A.h), p.z = A.z + 1.2 * Math.cos(A.h) * -1; p.y = 0; p.h = A.h; Loco.init(p);
    const r = I.startSession(p, door, 'push', E); assert(r.ok, 'válido a ' + fps + ' fps'); const s = r.session, It = {}, ctx = { sp: 2, sprint: false, aiming: false, air: false, stunned: false, camA: 0 }; const ph = {}; s.on(e => { if (e.type === 'phase') ph[e.to] = s.tt; });
    let worst = 0, tg = [], n = 0, T = 0, angAt = {};
    for (T = 0; T < 5 - 1e-9; T += dt) {
      if (s.phase === 'approach') { const it = s.intent(It); Object.assign(It, Loco.intent({}, 0, 0, 0), { l: it.l, mag: it.mag, dx: it.dx, dz: it.dz, heading: it.heading }); ctx.sp = it.speed; Loco.step(p, It, dt, ctx); p.x += p.dX; p.z += p.dZ; }
      I.step(dt); for (const c of s.contactTargets(tg)) if (c.weight >= 0.99) { worst = Math.max(worst, armErr(p, c)); n++; }
      for (const k of [1, 2, 3]) if (T < k + 1e-9 && T + dt >= k - 1e-9) angAt[k] = door.state.angle;
    }
    // sessão e porta continuam a mesma coisa em T = 5 s
    outs[fps] = { ang: door.state.angle, x: p.x, z: p.z, h: p.h, ph, worst, angAt, done: s.done, res: s.result };
    assert(s.done && worst < 0.01 && n > 20, fps + ' fps: sessão completa, erro da mão ' + (worst * 1000).toFixed(3) + ' mm');
  }
  const o30 = outs[30], o60 = outs[60], o144 = outs[144];
  for (const o of [o30, o144]) {
    assert(Math.abs(o.ang - o60.ang) < 0.04, 'ângulo da porta final igual (' + o.ang.toFixed(3) + ' x ' + o60.ang.toFixed(3) + ')');
    assert(Math.hypot(o.x - o60.x, o.z - o60.z) < 0.06, 'posição final igual (' + Math.hypot(o.x - o60.x, o.z - o60.z).toFixed(3) + ' m)');
    for (const k of ['align', 'contact', 'action', 'release']) assert(o.ph[k] !== undefined && Math.abs(o.ph[k] - o60.ph[k]) < 0.1, 'fase ' + k + ' no mesmo instante (' + o.ph[k].toFixed(2) + ' x ' + o60.ph[k].toFixed(2) + ')');
  }
  // sentar a 30/60/144: pelve final e tempo
  const sit = {}; for (const fps of [30, 60, 144]) { const dt = 1 / fps; reset(); const ch = mk('chair', 'ch', [0, 0, 0], 0), A = ch.approachOf(ch.slot('sit')), a = actorAt(A.x + 0.3, A.z + 0.2, A.h + 0.4), s = I.startSession(a, ch, 'sit', env([])).session; let t = 0; while (s.phase !== 'hold' && t < 6) { I.step(dt); t += dt; } sit[fps] = { t, p: s.pelvis.slice() }; }
  assert(Math.abs(sit[30].t - sit[60].t) < 0.1 && Math.abs(sit[144].t - sit[60].t) < 0.1 && Math.hypot(...[0, 1, 2].map(i => sit[30].p[i] - sit[144].p[i])) < 1e-6, 'sentar: mesmo tempo e pelve a 30/60/144 fps');
  ok('independência de FPS: porta (ângulo, posição, instantes das fases) e sentar iguais a 30/60/144 fps');
}

/* ---------- J) dados e cola com o jogo ---------- */
{
  reset();
  for (const [name, tpl] of Object.entries(T)) {
    const o = I.fromTemplate(tpl, { id: name, pos: [100, name === 'crate' ? 0.25 : 0, 100], yawDeg: 33 }); I.addObject(o);
    for (const slot of o.slots) {
      assert(I.ANIMS[slot.anim], name + '/' + slot.id + ': animação-base "' + slot.anim + '" existe'); assert(I.behaviors[slot.behavior], 'comportamento "' + slot.behavior + '" existe');
      const A = o.approachOf(slot), v = I.validate(actorAt(A.x, A.z, A.h), o, slot, env([])); assert(v.ok, name + '/' + slot.id + ' válido em campo aberto (' + v.reason + ')');
      for (const c of slot.contacts) assert(c.frame === 'root' || o.frames[c.frame], name + '/' + slot.id + ': quadro "' + c.frame + '" existe');
      for (const k of ['align', 'contact', 'action', 'release']) assert(I.ANIMS[slot.anim][k], 'anim ' + slot.anim + ' tem a fase ' + k);
    }
  }
  const fromBind = (DATA.bind || []).every(b => T[b.template] && b.match && b.match.ref); assert(fromBind, 'bind aponta para templates existentes');
  const clips = new Set(); for (const a of Object.values(I.ANIMS)) for (const ph of Object.values(a)) clips.add(ph.clip); ok('animações-base genéricas reutilizam só ' + clips.size + ' clipes existentes: ' + [...clips].join(', '));
  // cola: sem jogo (Node) nada quebra e nada é chamado
  assert(I.game && typeof I.game.frame === 'function' && I.game.frame(0.016, {}) === null && I.game.use() === false && I.game.promptFor(null) === null, 'cola inofensiva sem o jogo');
  // o editor carrega o arquivo: sem player/THREE.window nada executa em tempo de carga (já provado por este require)
  ok('dados: templates, bind e animações válidos; cola com o jogo inofensiva fora do jogo');
}
/* ---------- K) pacote P4: perfil versionado, token transacional, cleanup idempotente, cancelamento em cada fase de cada slot ---------- */
{
  // perfil: todos os templates do JSON validam; defeitos são apontados por caminho
  for (const [name, tpl] of Object.entries(T)) { const v = I.validateProfile(tpl); assert(v.ok, 'perfil ' + name + ': ' + JSON.stringify(v.errors)); assert(tpl.version >= 1 && tpl.objectType && tpl.interruptRules, name + ': campos do InteractionProfile'); }
  const bad = JSON.parse(JSON.stringify(T.door)); bad.version = 0; bad.slots[0].collisionPolicy = 'xx'; bad.slots[1].id = 'push'; bad.slots[0].contacts[0].frame = 'nope'; bad.slots[0].contacts[0].chain = 'head'; bad.slots[0].behavior = 'voar'; bad.slots[0].interruptRules = { ignore: ['dead'], soft: ['a'], hard: ['a'] }; bad.slots[0].warp = { maxDist: 0 };
  const vb = I.validateProfile(bad), paths = vb.errors.map(e => e.path + ' ' + e.msg).join(' | '); assert(!vb.ok && vb.errors.length >= 7, 'perfil inválido rejeitado: ' + paths);
  for (const k of ['version', 'collisionPolicy', 'id', 'frame', 'chain', 'behavior', 'ignore', 'warp']) assert(paths.indexOf(k) >= 0, 'erro apontado: ' + k);
  assert(!I.validateProfile(null).ok && !I.validateProfile({ slots: [] }).ok, 'perfil nulo/vazio inválido');
  assert(I.run(actorAt(0, 0, 0), I.fromTemplate(Object.assign({}, T.door, { slots: [Object.assign({}, T.door.slots[0], { behavior: 'voar' })] }), { id: 'bad', pos: [0, 0, 0] }), 'push', env([])).reason === 'profile', 'run recusa perfil inválido');

  // token: reserva no start, idempotência de cleanup/cancel, nada órfão
  reset(); const E0 = env([]), dt = 1 / 60, ch = mk('chair', 'k1', [3, 0, 3], 180), A0 = ch.approachOf(ch.slot('sit')), a0 = actorAt(A0.x, A0.z, A0.h);
  const r0 = I.run(a0, ch, 'sit', E0); assert(r0.ok && typeof r0.token === 'string' && r0.token === r0.session.token, 'run devolve o reservationToken'); assert(I.reservations().length === 1 && ch.occupant.sit === r0.session, 'reserva do slot');
  assert(I.run(actorAt(A0.x, A0.z, A0.h), ch, 'sit', E0).reason === 'busy', 'segundo uso do mesmo slot: busy');
  assert(r0.session.events.some(e => e.type === 'start' && e.token === r0.token), 'evento start leva o token');
  for (let t = 0; t < 0.5; t += dt) I.step(dt);
  assert(I.cleanup(r0.token) === true && r0.session.done && r0.session.result === 'cancelled' && !I.reservations().length && !ch.occupant.sit, 'cleanup(token) libera tudo');
  assert(I.cleanup(r0.token) === false && I.cleanup(r0.token) === false && I.cancel(r0.token, 'x').found === false && I.cancel('rt999:nada', 'x').ok, 'cleanup/cancel idempotentes e tolerantes a token desconhecido');
  assert(!r0.session.input.move && !r0.session.input.release, 'input devolvido');
  // perfil: ignore / soft / hard por causa; causas protegidas nunca são ignoradas
  reset(); const cr = mk('crate', 'k2', [5, 0.25, 5], 0), Ac = cr.approachOf(cr.slot('pick')), ac = actorAt(Ac.x, Ac.z, Ac.h), rc = I.run(ac, cr, 'pick', E0); assert(rc.ok, 'caixa'); const sc = rc.session;
  sc.cancel('aim'); assert(!sc.done && sc.events.some(e => e.type === 'ignored' && e.reason === 'aim'), 'aim é ignorado no perfil da caixa'); sc.cancel('dead'); assert(sc.done && sc.reason === 'dead', 'dead nunca é ignorado');
  reset(); const dr = mk('door', 'k3', [0, 0, 0], 0), Ad = dr.approachOf(dr.slot('push')), ad = actorAt(Ad.x, Ad.z, Ad.h), rd = I.run(ad, dr, 'push', E0); const sd = rd.session; for (let t = 0; t < 0.4; t += dt) I.step(dt);
  dr.slot('push').interruptRules.hard.push('use'); sd.cancel('use'); assert(sd.done, 'regra hard do perfil: use encerra na hora');
  // collisionPolicy
  reset(); const pc = I.fromTemplate(Object.assign({}, T.door, { collisionPolicy: 'none' }), { id: 'k4', pos: [0, 0, 0] }); I.addObject(pc); const Ap = pc.approachOf(pc.slot('push')), wall = env([{ x0: Ap.x - 0.3, x1: Ap.x + 0.3, z0: Ap.z - 0.3, z1: Ap.z + 0.3 }]);
  assert(I.validate(actorAt(Ap.x, Ap.z + 1, Ap.h), mk('door', 'k5', [0, 0, 0], 0), mk('door', 'k6', [0, 0, 0], 0).slot('push'), wall).reason === 'blocked', 'política block: bloqueado');
  assert(I.validate(actorAt(Ap.x, Ap.z + 1, Ap.h), pc, pc.slot('push'), wall).ok, 'política none: não checa colisão');
  ok('P4 perfil: validateProfile (templates ok, defeitos apontados), token/cleanup idempotente, interruptRules (ignore/soft/hard, causas protegidas), collisionPolicy');

  // cancelamento em CADA fase de CADA slot (templates + veículos): 0 reservas, slots, travas, contatos, pesos, dono de dinâmica, objeto carregado, input; ator em estado seguro (finito)
  const VI = require('../js/gameplay/vehicle-interactions.js');
  const cases = [];
  for (const [name, tpl] of Object.entries(T)) for (const sl of tpl.slots) cases.push({ label: name + '/' + sl.id, mk: () => { const o = mk(name, 'c:' + name, [10, name === 'crate' ? 0.25 : 0, 10], 30); const A = o.approachOf(o.slot(sl.id)); return { o, slot: sl.id, a: actorAt(A.x + 0.05, A.z + 0.05, A.h), E: env([]) }; } });
  const carSpec = { id: 'car', pos: [10, 0, 10], yaw: 0.3, seat: [0.45, 0.74, 0], passenger: [-0.45, 0.74, 0], jack: true, door: { pivot: [0.95, 0, 0.5], sign: 1, open: 1.05, len: 1.1 }, cr: 1.0 };
  for (const sid of ['driver', 'driver_exit', 'passenger', 'passenger_exit']) cases.push({ label: 'carro/' + sid, vehicle: true, mk: () => { const o = VI.buildCar(carSpec), A = o.approachOf(o.slot(sid)); return { o, slot: sid, a: actorAt(A.x, A.z, A.h), E: env([]) }; } });
  const PH = ['approach', 'align', 'contact', 'action', 'hold', 'release'], REASONS = [['push', undefined], ['use', undefined], ['removed', undefined], ['cleanup', undefined]]; let combos = 0, skipped = 0;
  for (const cs of cases) for (const ph of PH) for (const [reason] of REASONS) for (const via of ['session', 'token']) {
    reset(); const x = cs.mk(), o = x.o; if (!cs.vehicle) I.addObject(o);
    const res = cs.vehicle ? VI.startSlot(x.a, o, x.slot, x.E, {}) : I.run(x.a, o, x.slot, x.E); assert(res.ok, cs.label + ': inicia (' + res.reason + ')'); const s = res.session, tok = s.token; let guard = 0;
    while (s.phase !== ph && !s.done && guard++ < 1200) { s.input.move = false; I.step(dt); if (s.phase === 'hold' && ph !== 'hold') s.request('release'); if (s.phase === 'approach' && ph !== 'approach') { const A = o.approachOf(s.slot); x.a.x += (A.x - x.a.x) * 0.2; x.a.z += (A.z - x.a.z) * 0.2; } }
    if (s.phase !== ph) { skipped++; if (!s.done) I.cleanup(tok); continue; }
    combos++; s.input.move = true; s.input.release = true;
    if (via === 'token') I.cancel(tok, reason, reason === 'removed' || reason === 'cleanup' ? { hard: true } : undefined); else s.cancel(reason);
    for (let k = 0; k < 400 && !s.done; k++) I.step(dt);            // soft: a animação de saída acelerada termina sozinha
    const L = cs.label + ' @' + ph + ' por ' + reason + ' (' + via + ')';
    assert(s.done && s.reason === reason && (s.result === 'cancelled' || s.result === 'completed'), L + ': terminou com a causa registrada (' + s.result + '/' + s.reason + ')');
    assert(!I.reservations().length && !registry().tokens.size, L + ': reserva órfã'); assert(!o.lock && !Object.keys(o.occupant).length, L + ': slot/trava órfãos');
    assert(s.contacts.every(c => !c.active && c.w === 0 && !c.ready), L + ': contato/peso de IK órfão'); assert(!o.carried && !(o.dyn && o.dyn.holder) && !(o.dyn && o.dyn.drive !== null && o.dyn.drive !== undefined), L + ': objeto ainda preso à sessão');
    assert(!s.input.move && !s.input.release && !s.releaseReq && !s.carryMass, L + ': input não devolvido'); assert(Number.isFinite(x.a.x + x.a.z + x.a.h) && !(s.pelvis && !cs.vehicle), L + ': ator em estado seguro');
    assert(I.cleanup(tok) === false, L + ': cleanup não é idempotente'); assert(s.events.filter(e => e.type === 'done').length === 1, L + ': evento done único');
  }
  assert(combos > 150, 'matriz de cancelamento exercitada (' + combos + ' combinações, ' + skipped + ' fases inexistentes)');
  // erro/despawn: remover o objeto no meio e cleanup depois de concluir também não deixam nada
  reset(); const ob = mk('door', 'k7', [0, 0, 0], 0), Ab = ob.approachOf(ob.slot('push')), rb = I.run(actorAt(Ab.x, Ab.z, Ab.h), ob, 'push', env([])); for (let t = 0; t < 0.8; t += dt) I.step(dt); I.removeObject(ob); assert(rb.session.done && !I.reservations().length && rb.session.reason === 'removed', 'objeto removido no meio: sessão e reserva liberadas');
  reset(); const oc = mk('door', 'k8', [0, 0, 0], 0), Ac2 = oc.approachOf(oc.slot('push')), rc2 = I.run(actorAt(Ac2.x, Ac2.z, Ac2.h), oc, 'push', env([])); for (let t = 0; t < 6 && !rc2.session.done; t += dt) I.step(dt); assert(rc2.session.result === 'completed' && !I.reservations().length && I.cleanup(rc2.token) === false, 'concluída: token liberado e cleanup idempotente');
  ok('P4 cancelamento: ' + combos + ' combinações slot x fase x causa x via (sessão/token) deixam 0 reservas, slots, travas, contatos, pesos de IK, objetos presos; input devolvido; cleanup idempotente');
}
function registry() { return I.registry; }

console.log('TODOS OS TESTES DE INTERAÇÕES PASSARAM');
