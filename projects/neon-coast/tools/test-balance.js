// Testes do equilíbrio dinâmico e reações (js/entities/balance.js + phys-rig.js, sem jogo e sem assets/): node tools/test-balance.js   (npm run test:balance)
//   A) geometria: envoltória convexa, distância com sinal, XCoM = CoM + v/ω0 (ω0 = √(g/h)), base de apoio só com os pés em contato;
//   B) empurrão pequeno absorvido sem passo (tronco/braços cedem no Partial e voltam), médio => 1–2 passos e fica de pé, grande => perde o equilíbrio;
//   C) queda: Active com braços de proteção e cabeça encolhida => Passive no impacto => repouso => levanta (frente/costas pela pelve);
//   D) parado em rampa não cai (controlador e rig com PD+support); apoio com a mão na parede; prioridade da máquina de estados;
//   E) independência de FPS (30/60/144), determinismo; F) custo por personagem.
'use strict';
const assert = require('assert');
const { PhysRig } = require('../js/entities/phys-rig.js');
const { Balance } = require('../js/entities/balance.js');
const M = PhysRig.math, DEG = 180 / Math.PI, G = 9.81;
const ok = m => console.log('ok: ' + m);
const SK = PhysRig.humanoid(1.75), flat = () => 0;
const near = (a, b, e, m) => assert(Math.abs(a - b) <= e, (m || '') + ' ' + a + ' vs ' + b);
const angBetween = (q1, q2) => Math.hypot(...M.qrotvec(M.qmul(q1, M.qconj(q2)))) * DEG;

/* ---------- A) geometria e XCoM ---------- */
{
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5], [0.2, 0.8]];
  const h = Balance.geom.hull2(sq); assert.strictEqual(h.length, 4, 'envoltória descarta pontos internos');
  near(Balance.geom.signedDist(h, [0.5, 0.5]), 0.5, 1e-9, 'centro do quadrado'); near(Balance.geom.signedDist(h, [1.3, 0.5]), -0.3, 1e-9, 'fora a 0,3'); near(Balance.geom.signedDist(h, [1.3, 1.4]), -Math.hypot(0.3, 0.4), 1e-9, 'canto');
  const cp = Balance.geom.closest2(h, [2, 0.5]); near(cp[0], 1, 1e-9); near(cp[1], 0.5, 1e-9);
  // XCoM
  const hh = 0.95, om = Math.sqrt(G / hh); near(Balance.omega0(hh), om, 1e-12);
  const xi = Balance.xcom([1, 2], [0.6, -0.3], hh); near(xi[0], 1 + 0.6 / om, 1e-12); near(xi[1], 2 - 0.3 / om, 1e-12);
  // base de apoio: só pés em contato (planted:false sai do polígono)
  const feet = [{ p: [0.09, 0, 0], planted: true }, { p: [-0.09, 0, 0], planted: true }];
  const two = Balance.supportPolygon(feet, 0), one = Balance.supportPolygon([feet[0], Object.assign({}, feet[1], { planted: false })], 0);
  const area = p => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return Math.abs(a) / 2; };
  assert(area(two) > area(one) * 1.8, 'dois pés têm base bem maior que um'); assert(one.length === 4);
  // ξ dentro/fora: dois pés, CoM parado dentro; com v grande para a frente ξ sai; num pé só, ξ deslocado para o lado do pé levantado sai
  const inside = Balance.geom.signedDist(two, [0, 0.05]) > 0, outFwd = Balance.geom.signedDist(two, Balance.xcom([0, 0.05], [0, 1.2], hh)) < 0, outOne = Balance.geom.signedDist(one, [-0.05, 0.02]) < 0, inOne = Balance.geom.signedDist(two, [-0.05, 0.02]) > 0;
  assert(inside && outFwd && outOne && inOne, 'XCoM dentro/fora ' + [inside, outFwd, outOne, inOne]);
  // o mesmo CoM e velocidade: com os dois pés a margem é maior que com um pé no ar
  const mk = planted => Balance.create({ c: [0, 0], v: [0, 0], yaw: 0, planted });
  const a = mk([true, true]).stability(), b = mk([true, false]).stability(); assert(a.margin > b.margin, 'levantar um pé reduz a margem: ' + a.margin.toFixed(3) + ' -> ' + b.margin.toFixed(3));
  ok('geometria: envoltória/distância com sinal, XCoM = c + v/ω0 (ω0 ' + om.toFixed(2) + ' 1/s), base só com pés em contato (' + (area(two) * 1e4).toFixed(0) + ' cm² com dois, ' + (area(one) * 1e4).toFixed(0) + ' com um); XCoM dentro/fora corretos');
}

/* ---------- simulação com o rig físico ---------- */
function makeSim(opts) {
  opts = opts || {}; const ground = opts.ground || flat;
  const rig = PhysRig.create(SK, { ground }), base = PhysRig.clonePose(SK.bones);
  if (opts.groundShift) for (const n in base) base[n].p[1] += opts.groundShift;
  rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60);
  const bc = Balance.attach(rig, SK, { ground, groundY: opts.groundShift || 0, cfg: opts.cfg });
  const sim = { rig, bc, base, ctl: bc.ctl, c0: bc.ctl.c.slice(), t: 0, log: [], maxTilt: 0, minStr: 9, str0: rig.str.spine };
  sim.place = () => { const p = PhysRig.clonePose(base), dx = bc.ctl.c[0] - sim.c0[0], dz = bc.ctl.c[1] - sim.c0[1]; for (const n in p) { p[n].p[0] += dx; p[n].p[2] += dz; } return p; };
  sim.step = dt => {
    const out = bc.frame(dt, sim.place()); sim.t += dt;
    for (const e of bc.events) { e.at = sim.t; sim.log.push(e); } bc.events.length = 0;
    const st = bc.ctl.state;
    if (out && st !== 'fall' && st !== 'ground' && st !== 'impact') { sim.maxTilt = Math.max(sim.maxTilt, angBetween(rig.body('chest').q, base.spine1.q)); sim.minStr = Math.min(sim.minStr, rig.str.spine); }
    return out;
  };
  sim.ev = type => sim.log.filter(e => e.type === type);
  sim.run = (secs, dt) => { const n = Math.round(secs / (dt || 1 / 60)); for (let i = 0; i < n; i++) sim.step(dt || 1 / 60); return sim; };
  sim.run(0.4); sim.t = 0; sim.log.length = 0; sim.maxTilt = 0; sim.minStr = 9; sim.str0 = rig.str.spine;      // aquecimento: as rampas de força do Partial assentam antes do teste
  return sim;
}
const hit = (sim, dv, dir) => sim.bc.hit([dir[0] * dv * sim.rig.massTotal, 0, dir[1] * dv * sim.rig.massTotal], [0, 1.3, 0], 'chest');
const FWD = [0, 1], BACK = [0, -1], LEFT = [1, 0], RIGHT = [-1, 0];

/* ---------- B) pequeno / médio / grande ---------- */
{
  for (const [name, dir] of [['frente', FWD], ['lado', LEFT], ['lado oposto', RIGHT]]) {
    const s = makeSim(); const f0 = s.ctl.feet.map(f => f.p.slice()); hit(s, 0.3, dir); s.run(4);
    assert.strictEqual(s.ev('step').length, 0, 'empurrão pequeno (' + name + ') sem passo'); assert.strictEqual(s.ev('fall').length, 0); assert.strictEqual(s.ctl.state, 'stand', 'assentou');
    assert(s.ev('settled').length === 1 && s.ev('settled')[0].at < 2.5, 'assentou em ' + (s.ev('settled')[0] || {}).at);
    for (let i = 0; i < 2; i++) assert(M.vlen(M.vsub(s.ctl.feet[i].p, f0[i])) < 1e-6, 'pés parados');
    assert(s.maxTilt > 0.8, 'o tronco reagiu (' + s.maxTilt.toFixed(1) + '°)'); const end = angBetween(s.rig.body('chest').q, s.base.spine1.q); assert(end < 2.5, 'tronco voltou (' + end.toFixed(2) + '°)');
    assert(s.minStr < s.str0 - 0.01, 'rigidez do tronco reduzida durante a absorção (' + s.minStr.toFixed(2) + ' < ' + s.str0.toFixed(2) + ')'); assert(Math.abs(s.rig.str.spine - s.str0) < 0.12, 'rigidez volta');
    if (dir === FWD) ok('empurrão pequeno (0,3 m/s) ' + name + ': absorvido sem passo (tornozelo), tronco cede até ' + s.maxTilt.toFixed(1) + '° e volta (' + end.toFixed(2) + '°), rigidez ' + s.minStr.toFixed(2) + ' -> ' + s.rig.str.spine.toFixed(2) + ', assentou em ' + s.ev('settled')[0].at.toFixed(2) + ' s');
  }
  for (const [name, dir, dv] of [['frente', FWD, 1.1], ['trás', BACK, 0.9], ['lado', LEFT, 1.0], ['lado oposto', RIGHT, 1.0]]) {
    const s = makeSim(); hit(s, dv, dir); s.run(6);
    const n = s.ev('step').length; assert(n >= 1 && n <= 2, 'empurrão médio (' + name + ') ' + n + ' passos'); assert.strictEqual(s.ev('fall').length, 0, 'não cai'); assert.strictEqual(s.ctl.state, 'stand', 'fica de pé');
    assert(s.ev('land').length === n && s.ctl.feet.every(f => f.planted && !f.swing), 'pousou todos os passos'); const end = angBetween(s.rig.body('chest').q, s.base.spine1.q); assert(end < 4, 'tronco ereto (' + end.toFixed(1) + '°)'); assert(s.rig.state.mode === 'partial' && !s.rig.state.asleep);
    const first = s.ev('step')[0], fi = first.foot, f0 = [(fi ? -1 : 1) * 0.09, 0];
    assert(((first.to[0] - f0[0]) * dir[0] + (first.to[1] - f0[1]) * dir[1]) > 0.15, 'o passo cai na direção do empurrão (capture point)');
    ok('empurrão médio (' + dv + ' m/s) ' + name + ': ' + n + ' passo(s) (pé ' + (first.foot ? 'dir' : 'esq') + ' em ' + first.to.map(x => x.toFixed(2)) + '), fica de pé, assentou em ' + s.ev('settled')[0].at.toFixed(2) + ' s, tronco ' + end.toFixed(1) + '°');
  }
  for (const [name, dir, dv] of [['frente', FWD, 3.2], ['trás', BACK, 3.0], ['lado', LEFT, 2.0]]) {
    const s = makeSim(); hit(s, dv, dir); s.run(0.6); assert(s.ev('fall').length === 1 && s.ctl.state !== 'stand', 'empurrão grande (' + name + ') perde o equilíbrio');
  }
  ok('empurrão grande (3,2 frente, 3,0 trás, 2,0 lado) perde o equilíbrio: ξ sem captura em até 3 passos');
}

/* ---------- C) queda com braços de proteção, impacto, chão, levantar ---------- */
{
  for (const [name, dir, dv, wantFacing] of [['frente', FWD, 3.2, 'front'], ['trás', BACK, 3.0, 'back']]) {
    const s = makeSim(); hit(s, dv, dir);
    const modes = [s.rig.state.mode], seq = []; let armsAhead = -9, tuck = -9, rec = null;
    for (let i = 0; i < 60 * 10; i++) {
      s.step(1 / 60);
      if (modes[modes.length - 1] !== s.rig.state.mode) modes.push(s.rig.state.mode);
      if (seq[seq.length - 1] !== s.ctl.state) seq.push(s.ctl.state);
      if (s.ctl.state === 'fall') {                                    // antes do impacto: mãos à frente da pelve na direção da queda; cabeça encolhida
        const pel = s.rig.body('pelvis').p, fd = s.ctl.out.fallDir;
        const hand = side => { const b = s.rig.body(side + 'forearm'); return M.vadd(b.p, M.vmul(s.rig.segDir(side + 'forearm'), b.L / 2)); };
        const ah = side => (hand(side)[0] - pel[0]) * fd[0] + (hand(side)[2] - pel[2]) * fd[1];
        armsAhead = Math.max(armsAhead, ah('l'), ah('r')); tuck = Math.max(tuck, s.rig.jointAngles('neck').sx);
      }
      if (s.ctl.state === 'ground' && s.ctl.rest && !rec) rec = s.bc.beginRecovery(0.6);
      if (rec) { const st = PhysRig.clonePose(s.base), c = s.rig.body('pelvis').p; for (const n in st) { st[n].p[0] += c[0]; st[n].p[2] += c[2]; } if (s.bc.recoverFrame(1 / 60, st)) break; }
    }
    if (modes[modes.length - 1] !== s.rig.state.mode) modes.push(s.rig.state.mode);
    const impactBody = s.ev('impact')[0] && s.ev('impact')[0].body;
    assert(seq.indexOf('fall') < seq.indexOf('impact') && seq.indexOf('impact') < seq.indexOf('ground') && seq.indexOf('ground') < seq.indexOf('recover'), 'fall -> impact -> ground -> recover: ' + seq);
    assert(modes.join() === 'partial,active,passive,recovery,animated', 'modos do rig: ' + modes);
    assert(armsAhead > 0.28, 'braços de proteção à frente da pelve na direção da queda: ' + armsAhead.toFixed(2) + ' m'); assert(tuck > 0.2, 'cabeça encolhida: ' + tuck.toFixed(2) + ' rad');
    assert(impactBody, 'houve impacto: ' + impactBody);
    assert.strictEqual(rec, wantFacing, 'levanta ' + rec + ' (pela orientação da pelve)'); assert(s.rig.state.done && s.rig.state.mode === 'animated', 'recovery termina em animated');
    const pel = s.rig.body('pelvis').p; assert(pel[1] > 0.85 && pel[1] < 1.1, 'de pé de novo: pelve a ' + pel[1].toFixed(2) + ' m');
    s.bc.finish([s.ctl.feet[0].p, s.ctl.feet[1].p], [pel[0], pel[2]]); assert(s.ctl.state === 'stand' && s.rig.state.mode === 'partial', 'volta a ser controlador de personagem em pé');
    ok('queda ' + name + ' (' + dv + ' m/s): ' + seq.join(' > ') + '; modos ' + modes.join(' > ') + '; mãos ' + armsAhead.toFixed(2) + ' m à frente da pelve, cabeça encolhida ' + (tuck * DEG).toFixed(0) + '°, 1º contato ' + impactBody + ', levanta de ' + (rec === 'front' ? 'bruços' : 'costas'));
  }
  // um impulso novo durante a queda não reverte o estado (prioridade)
  const s = makeSim(); hit(s, 3.2, FWD); s.run(0.2); assert(s.ctl.state === 'fall'); assert.strictEqual(s.ctl.push([-2, 0]), false); s.ctl._enter('stand'); assert(s.ctl.state === 'fall', 'fall não volta para stand');
  const P = Balance.PRIORITY; assert(P.stand < P.absorb && P.absorb < P.step && P.step < P.support && P.support < P.fall && P.fall < P.impact && P.impact < P.ground && P.ground < P.recover);
  ok('prioridade explícita da máquina de estados: stand < absorb < step < support < fall < impact < ground < recover (queda não reverte)');
}

/* ---------- D) rampa, parede ---------- */
{
  const slope = (x, z) => 0.27 * z + 0.1 * x;      // ~16°
  const s = makeSim({ ground: slope, groundShift: slope(0, 0) }); s.run(5);
  assert(s.log.filter(e => e.type !== 'state').length === 0 && s.ctl.state === 'stand', 'parado em rampa: nenhum evento'); assert(s.ctl.out.margin > 0.05);
  hit(s, 0.3, FWD); s.run(3); assert(s.ev('step').length === 0 && s.ev('fall').length === 0 && s.ctl.state === 'stand', 'rampa: empurrão pequeno absorvido');
  const s2 = makeSim({ ground: slope, groundShift: slope(0, 0) }); hit(s2, 1.1, FWD); s2.run(6); assert(s2.ev('fall').length === 0 && s2.ctl.state === 'stand', 'rampa: empurrão médio fica de pé');
  for (const q of s2.ctl.feet) near(q.p[1], slope(q.p[0], q.p[2]) + s2.ctl.cfg.ankleH, 1e-6, 'pé acompanha o terreno');
  // rig em Active com PD + support (em pé de verdade, sem controlador) na rampa: não cai e fica ereto
  const rig = PhysRig.create(SK, { ground: slope }), p = PhysRig.clonePose(SK.bones); for (const n in p) p[n].p[1] += slope(0, 0);
  rig.setTargetPose(p, 1 / 60); rig.setTargetPose(p, 1 / 60); rig.setMode('active'); rig.setSupport(1);
  for (let i = 0; i < 60 * 4; i++) { rig.setTargetPose(p, 1 / 60); rig.step(1 / 60); }
  const tilt = angBetween(rig.body('chest').q, p.spine1.q); assert(tilt < 8 && rig.com().p[1] - slope(rig.com().p[0], rig.com().p[2]) > 0.85, 'rig em pé na rampa: tronco ' + tilt.toFixed(1) + '°, COM ' + rig.com().p[1].toFixed(2));
  ok('parado em rampa (16°) não cai: controlador sem eventos 5 s, pequeno absorvido, médio de pé com os pés no terreno; rig Active+support em pé (tronco ' + tilt.toFixed(1) + '°)');
}
{
  // apoio com a mão: parede à esquerda a 0,55 m (normal para o personagem = -X); sem parede esse empurrão lateral de 1,4 m/s cai, com parede apoia
  const mk = wall => { const s = makeSim(); if (wall) s.ctl.setSurfaces([{ p: [0.55, 0], n: [-1, 0] }]); hit(s, 1.4, LEFT); s.run(6); return s; };
  const no = mk(false), yes = mk(true);
  assert(no.ev('fall').length === 1, 'sem parede cai'); assert(yes.ev('fall').length === 0 && yes.ev('support').length === 1 && yes.ctl.state === 'stand', 'com parede: apoia e fica de pé');
  const hands = []; { const s = makeSim(); s.ctl.setSurfaces([{ p: [0.55, 0], n: [-1, 0] }]); hit(s, 1.4, LEFT); for (let i = 0; i < 120; i++) { s.step(1 / 60); if (s.ctl.out.hands) hands.push(s.ctl.out.hands[0]); } }
  assert(hands.length > 5 && hands[0].side === 'l' && Math.abs(hands[0].target[0] - 0.55) < 0.1 && hands[0].target[1] > 0.9, 'alvo do hand IK na parede, na altura do ombro');
  assert(yes.ctl.c[0] <= 0.55 - yes.ctl.cfg.handClear + 0.02, 'CoM respeita a folga à parede');
  ok('apoio em parede/carro ao alcance: o empurrão lateral de 1,4 m/s que derruba sem parede é segurado com a mão (support, hand IK em ' + hands[0].target.map(x => x.toFixed(2)) + ')');
}

/* ---------- E) FPS e determinismo ---------- */
{
  const res = {};
  for (const fps of [30, 60, 144]) {
    const s = makeSim(); hit(s, 1.1, FWD); s.run(5, 1 / fps);
    const l = makeSim(); hit(l, 3.2, LEFT); l.run(0.5, 1 / fps);
    res[fps] = { c: s.ctl.c.slice(), steps: s.ev('step').length, landAt: s.ev('land').map(e => e.at), state: s.ctl.state, fall: l.ev('fall').length, feet: s.ctl.feet.map(f => f.p.slice()) };
  }
  for (const fps of [30, 144]) {
    assert.strictEqual(res[fps].steps, res[60].steps); assert.strictEqual(res[fps].state, res[60].state); assert.strictEqual(res[fps].fall, res[60].fall);
    assert(M.vlen(M.vsub([res[fps].c[0], 0, res[fps].c[1]], [res[60].c[0], 0, res[60].c[1]])) < 0.01, 'posição final do CoM a ' + fps + ' fps'); for (let i = 0; i < 2; i++) assert(M.vlen(M.vsub(res[fps].feet[i], res[60].feet[i])) < 0.01, 'pés a ' + fps + ' fps');
    for (let i = 0; i < res[60].landAt.length; i++) assert(Math.abs(res[fps].landAt[i] - res[60].landAt[i]) <= 1 / fps + 1 / 60 + 1e-9, 'pouso a ' + fps + ' fps');
  }
  const a = makeSim(); hit(a, 1.1, FWD); a.run(4); const b = makeSim(); hit(b, 1.1, FWD); b.run(4); assert.deepStrictEqual(a.ctl.c, b.ctl.c, 'determinístico');
  ok('independência de FPS: 30/60/144 => mesmo número de passos (' + res[60].steps + '), mesmos pousos e posição final (diferença < 1 cm); queda grande igual; execuções idênticas (determinístico)');
}

/* ---------- F) custo ---------- */
{
  const s = makeSim(); const frames = 60 * 3; hit(s, 1.1, FWD);
  const t0 = process.hrtime.bigint(); for (let i = 0; i < frames; i++) { s.step(1 / 60); if (i % 90 === 40) hit(s, 1.0, i % 180 ? LEFT : RIGHT); } const ms = Number(process.hrtime.bigint() - t0) / 1e6 / frames;
  const c = Balance.create({ c: [0, 0], v: [0, 0], yaw: 0 }); const t1 = process.hrtime.bigint(); for (let i = 0; i < 6000; i++) { c.update(1 / 60); if (i % 100 === 0) c.push([0.8, 0]); } const ms2 = Number(process.hrtime.bigint() - t1) / 1e6 / 6000;
  assert(ms < 1.5, 'custo ' + ms);
  console.log('custo: ' + ms.toFixed(3) + ' ms por personagem por quadro (controlador + poses + rig partial, 60 fps, empurrões a cada 1,5 s); só o controlador ' + (ms2 * 1000).toFixed(1) + ' us');
  ok('custo: ' + ms.toFixed(2) + ' ms por personagem em reação ativa (6 personagens ~ ' + (ms * 6).toFixed(1) + ' ms); controlador sozinho ' + (ms2 * 1000).toFixed(0) + ' us/quadro');
}
console.log('todos os testes do equilíbrio passaram');

/* ---------- G) contato jogador x pedestre: andar não derruba ---------- */
{
  const g = Balance.game, walk = 4.8, sprint = 9; globalThis.NEON_GAME_CONFIG = { player: { walkSpeed: walk, sprintSpeed: sprint } };
  assert(g.shoveMin() > walk + 0.5 && g.shoveMin() < sprint - 1, 'limiar do empurrão entre andar e correr: ' + g.shoveMin());
  const n = { x: 0, z: 1, y: 0 };
  assert.strictEqual(g.npcShove(n, 0, 0, 0, walk), false, 'esbarrar andando (4,8 m/s) não faz o pedestre tropeçar');
  assert.strictEqual(g.npcShove(n, 0, 0, 0, 4.3), false, 'nem em 4,3 m/s (antigo limiar 4,2 pegava o andar)');
  delete globalThis.NEON_GAME_CONFIG; ok('contato: esbarrar andando não dispara tropeço (limiar ' + (Math.max(5.6, walk * 1.2)).toFixed(1) + ' m/s, correndo = ' + sprint + ')');
}
console.log('contato jogador x pedestre ok');
