// Character Dynamics V2, pacote P7: vault/mantle (char-traversal.js) e cobertura (char-cover.js) — lógica pura, sem jogo e sem assets:
//   node tools/test-char-traversal.js     (npm run test:char-traversal)
// Critérios do HTML (seções 7, 10 e 13): vault só com altura válida e espaço livre (cabeça, caminho, pouso); IK de mão na superfície real (p95 <= 3 cm com o alvo alcançável, alvo impossível libera);
// warp limitado (Interactions.CFG.WARP) sem teleporte nem atravessar geometria; abortar de forma segura (cleanup idempotente, corpo despenetrado); um dono de root por quadro (CharacterRuntime/CharTrace);
// cobertura acha a borda, altura/postura pelos contatos, máscara de IK respeita mira e arma; invariância 30/60/144 fps.
'use strict';
const assert = require('assert');
const C = require('../js/gameplay/char-collide.js'), TV = require('../js/gameplay/char-traversal.js'), CV = require('../js/gameplay/char-cover.js'), IA = require('../js/gameplay/interactions.js');
const RT = require('../js/gameplay/char-runtime.js'), { create: createTrace } = require('../js/gameplay/char-trace.js');
const ok = m => console.log('ok: ' + m);
const R = C.CFG.RADIUS, FPS = [30, 60, 144];
const mkWorld = (boxes, o) => Object.assign({ ground: () => 0, boxes: () => boxes, circles: null, solid: null }, o || {});
const body = (x, z, y) => ({ x, y: y || 0, z, vy: 0, grounded: true, h: -Math.PI / 2, r: R });
const pct = (l, q) => { if (!l.length) return 0; const b = l.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(q * (b.length - 1) + 0.5))]; };
const east = { x: 1, z: 0 };
const inRect = (p, k, e) => p[0] >= k.x0 - e && p[0] <= k.x1 + e && p[2] >= k.z0 - e && p[2] <= k.z1 + e;

/* ---------- 0) contrato com Interactions (warp limitado e causas duras) ---------- */
{
  assert.deepStrictEqual(TV.WARP, IA.CFG.WARP, 'warp = Interactions.CFG.WARP'); assert.deepStrictEqual(CV.WARP, IA.CFG.WARP); assert.deepStrictEqual(TV.CFG.HARD, IA.CFG.HARD, 'causas duras = Interactions.CFG.HARD');
  assert.strictEqual(TV.CFG.BODY.radius, IA.CFG.BODY.radius, 'corpo = Interactions.CFG.BODY');
  ok('contrato: limites de warp (' + JSON.stringify(IA.CFG.WARP) + '), causas duras e medidas de corpo vêm de Interactions.CFG (nada duplicado)');
}

/* ---------- 1) percepção: altura, espessura, classificação ---------- */
const wall = (h, th, o) => Object.assign({ x0: 1.0, x1: 1.0 + (th || 0.4), z0: -3, z1: 3, h }, o || {});
{
  const cases = [[0.3, 0.4, null, 'none'], [0.45, 0.4, null, 'none'], [0.5, 0.4, 'vault'], [1.0, 0.4, 'vault'], [1.25, 0.4, 'vault'], [1.3, 0.4, null, 'too-thin'], [1.3, 0.6, 'mantle'], [2.2, 0.6, 'mantle'], [2.3, 0.6, null, 'too-high'], [1.0, 1.3, 'mantle'], [1.0, 1.2, 'vault']];
  const out = [];
  for (const [h, th, kind, why] of cases) {
    const p = TV.probe(mkWorld([wall(h, th)]), body(0, 0), east);
    if (kind) { assert(p.ok && p.kind === kind, 'h ' + h + ' espessura ' + th + ' -> ' + kind + ': ' + JSON.stringify([p.ok, p.kind, p.reason])); assert(Math.abs(p.h - h) < 1e-9 && Math.abs(p.thickness - th) < 1e-9, 'medidas'); } else assert(!p.ok && p.reason === why, 'h ' + h + ' -> ' + why + ': ' + p.reason);
    out.push(h + 'x' + th + '=' + (kind || why));
  }
  // viga alta (passarela) por cima não é obstáculo de chão; parede alta sem altura (h indefinido) não escala; longe/oblíquo/estreito
  assert.strictEqual(TV.probe(mkWorld([{ x0: 1, x1: 1.4, z0: -3, z1: 3, y0: 2.0, h: 3 }]), body(0, 0), east).reason, 'none', 'passarela a 2 m não é obstáculo');
  assert.strictEqual(TV.probe(mkWorld([{ x0: 1, x1: 1.4, z0: -3, z1: 3 }]), body(0, 0), east).reason, 'none', 'caixa sem altura (parede infinita) não escala');
  assert.strictEqual(TV.probe(mkWorld([wall(1.0)]), body(-1.5, 0), east).ok, false, 'a 2,5 m da face: longe');
  assert.strictEqual(TV.probe(mkWorld([wall(1.0, 0.4, { z0: -0.2, z1: 0.2 })]), body(0, 0), east).reason, 'narrow', 'poste estreito: dá para contornar');
  const ob = TV.probe(mkWorld([wall(1.0)]), body(0.6, 0), { x: 0.34, z: 0.94 }); assert(!ob.ok && ob.reason === 'oblique', 'direção a ~73° da normal = oblíqua: ' + ob.reason);
  const far = TV.probe(mkWorld([wall(1.0)]), body(-0.35, 0), east); assert(!far.ok && far.reason === 'too-far', 'ponto de partida a 0,8 m > warp 0,6 m: ' + far.reason + ' ' + far.warpDist);
  // piso inclinado: a altura é relativa aos PÉS
  const slope = TV.probe(mkWorld([wall(1.0)], { ground: x => 0.2 * x }), body(0, 0, 0), east); assert(slope.ok, 'rampa'); assert(Math.abs(slope.h - (0.2 * 0 + 1.0 + 0.2 * 0.0)) < 0.25, 'altura relativa ao relevo sob o personagem');
  ok('percepção: ' + out.join(', ') + '; passarela/parede infinita/poste/longe/oblíquo recusados; altura medida dos pés');
}

/* ---------- 2) espaço livre: cabeça, caminho e pouso ---------- */
{
  const base = wall(1.0, 0.4);
  const over = TV.probe(mkWorld([base, { x0: 1.0, x1: 3, z0: -3, z1: 3, y0: 1.6, h: 4 }]), body(0, 0), east); assert(!over.ok && over.reason === 'blocked-over', 'teto baixo sobre o obstáculo: ' + over.reason);
  const behind = TV.probe(mkWorld([base, { x0: 1.6, x1: 2.0, z0: -3, z1: 3, h: 3 }]), body(0, 0), east); assert(!behind.ok && behind.reason === 'blocked-landing' || behind.reason === 'blocked-over', 'parede logo atrás: ' + behind.reason);
  const car = TV.probe(mkWorld([base], { circles: (x, z, r, out) => { out.push({ x: 2.05, z: 0, r: 0.9, kind: 'car' }); } }), body(0, 0), east); assert(!car.ok, 'carro no pouso: ' + car.reason);
  const drop = TV.probe(mkWorld([base], { ground: x => x > 1.45 ? -1.5 : 0 }), body(0, 0), east); assert(!drop.ok && drop.reason === 'drop-too-high', 'queda de 2,5 m do topo: ' + drop.reason);
  const okDrop = TV.probe(mkWorld([base], { ground: x => x > 1.45 ? -0.4 : 0 }), body(0, 0), east); assert(okDrop.ok && Math.abs(okDrop.drop - 1.4) < 1e-9, 'queda de 1,4 m: ' + okDrop.reason + ' ' + okDrop.drop);
  const water = TV.probe(mkWorld([base], { solid: x => x > 1.45 }), body(0, 0), east); assert(!water.ok, 'água funda do outro lado: ' + water.reason);
  const m = TV.probe(mkWorld([wall(1.8, 0.8), { x0: 0.5, x1: 3, z0: -3, z1: 3, y0: 2.4, h: 4 }]), body(0, 0), east); assert(!m.ok && m.reason === 'blocked-top', 'mantle com teto baixo em cima: ' + m.reason);
  const m2 = TV.probe(mkWorld([wall(1.8, 0.8), { x0: 0.5, x1: 3, z0: -3, z1: 3, y0: 3.7, h: 6 }]), body(0, 0), east); assert(m2.ok && m2.kind === 'mantle', 'mantle com teto alto: ' + m2.reason);
  const hang = TV.probe(mkWorld([wall(1.0, 0.4)], { circles: (x, z, r, out) => { out.push({ x: 0.45, z: 0, r: 0.3, kind: 'char' }); } }), body(0, 0), east); assert(!hang.ok, 'personagem parado no ponto de partida: ' + hang.reason);
  ok('espaço livre: teto sobre o obstáculo, parede/carro/água no pouso, queda > 1,6 m, teto sobre o topo (mantle) e personagem no caminho recusam; queda de 1,4 m e teto alto passam');
}

/* ---------- simulação: mesma sequência do jogo (advance com dt do quadro) ---------- */
function sim(world, b, plan, fps, hooks) {
  hooks = hooks || {}; const run = TV.start(world, b, plan, { interrupt: hooks.interrupt, onCleanup: hooks.onCleanup }), dt = 1 / fps, S = { run, frames: 0, minPen: 0, handErr: [], handErrW: [], maxW: 0, handBad: 0, steps: [], t: 0 };
  const k = plan.box; let last = run.root.slice();
  for (let f = 0; f < 20 * fps && run.state === 'run'; f++) {
    if (hooks.before) hooks.before(f, run, world); run.advance(dt, hooks.rt); S.frames++; S.t += dt;
    const r = run.root; assert(r.every(Number.isFinite), 'NaN/Inf na raiz');
    // (a) corpo livre (mesma regra do mundo) e (b) regra explícita: sobre a caixa só com os pés >= topo - STEP_UP
    if (run.state === 'run' || run.state === 'done') {
      const dx = Math.max(k.x0 - r[0], 0, r[0] - k.x1), dz = Math.max(k.z0 - r[2], 0, r[2] - k.z1), over = Math.hypot(dx, dz) < TV.CFG.BODY_R - 1e-6;
      if (over) assert(r[1] >= plan.top - C.CFG.STEP_UP - 1e-6, 'corpo dentro da caixa (pés ' + r[1].toFixed(3) + ' topo ' + plan.top + ')');
    }
    S.steps.push(Math.hypot(r[0] - last[0], r[1] - last[1], r[2] - last[2]) / dt); last = r.slice();
    const ik = run.ik(); for (const ch of ['lhand', 'rhand']) {
      const e = ik.hands[ch]; S.maxW = Math.max(S.maxW, e.weight);
      assert(Math.abs(e.pos[1] - plan.top) < 1e-9 && inRect(e.pos, k, 1e-9), 'mão fora da superfície do topo');                        // alvo exatamente no topo, dentro da caixa: não atravessa
      if (e.weight > 0.01) { S.handErrW.push(e.err); } S.handErr.push(e.err);
      if (e.err > 0.034 && e.weight > 0.01) S.handBad++;                                                                            // alvo impossível tem que ter soltado
    }
    if (hooks.after) hooks.after(f, run, S);
  }
  return S;
}
const checkSpeeds = (S, plan, tag) => {
  const mx = Math.max(...S.steps.slice(1)); assert(mx <= TV.CFG.MAX_SPEED + 0.5, tag + ': velocidade da raiz ' + mx + ' > ' + TV.CFG.MAX_SPEED + ' (teleporte?)');
  assert(S.run.maxWarp <= IA.CFG.WARP.maxDist + 1e-6, tag + ': warp ' + S.run.maxWarp + ' > ' + IA.CFG.WARP.maxDist);
  assert(S.run.warpSpeedMax <= IA.CFG.WARP.speed * 1.6, tag + ': velocidade do warp ' + S.run.warpSpeedMax);
};

/* ---------- 3) vault: caminho, IK de mão, pouso, invariância ---------- */
const finals = [];
{
  const box = wall(1.0, 0.4), world = mkWorld([box]);
  for (const fps of FPS) {
    const b = body(0, 0), plan = TV.probe(world, b, east); assert(plan.ok && plan.kind === 'vault');
    const S = sim(world, b, plan, fps), run = S.run; assert.strictEqual(run.state, 'done', 'vault terminou: ' + run.state + ' ' + run.reason); run.apply(b);
    checkSpeeds(S, plan, 'vault ' + fps);
    const g = world.ground(b.x, b.z); assert(Math.abs(b.y - g) < 1e-9 && b.grounded && b.vy === 0, 'pousou no chão (y ' + b.y + ')');
    assert(b.x > box.x1 + R && b.x < box.x1 + R + 0.3, 'pouso depois da caixa a ' + (b.x - box.x1).toFixed(2) + ' m'); assert(TV.freeAt(world, b.x, b.y, b.z, R), 'cápsula de locomoção livre no pouso');
    assert(run.phases.join('>') === 'warp>jump>cross>drop', 'fases: ' + run.phases.join('>'));
    const topY = S.run.samples.filter(s => s[4] === 'cross').map(s => s[2]); assert(topY.length && Math.min(...topY) >= plan.top - 1e-9, 'passou por cima com os pés >= topo');
    const p95 = pct(S.handErrW, 0.95); assert(S.handErrW.length >= 8, 'mãos com contato alcançável (' + S.handErrW.length + ' amostras)'); assert(p95 <= 0.03 + 1e-9 && S.handBad === 0, 'erro de mão p95 ' + p95 + ' m; alvos impossíveis com peso: ' + S.handBad);
    assert(S.maxW > 0.99, 'mão chegou a peso 1'); assert(run.cleaned && run.weights.lhand === 0 && run.weights.rhand === 0, 'cleanup ao terminar');
    finals.push({ fps, b: [b.x, b.y, b.z], t: run.total, p95, maxW: S.maxW, ticks: run.ticks, frames: S.frames, maxStep: run.maxStep });
  }
  for (const f of finals) { assert(Math.hypot(f.b[0] - finals[0].b[0], f.b[2] - finals[0].b[2]) < 1e-6 && Math.abs(f.b[1] - finals[0].b[1]) < 1e-6, 'posição final difere a ' + f.fps + ' fps'); assert(Math.abs(f.t - finals[0].t) < 0.012, 'duração difere ' + f.fps + ': ' + f.t + ' vs ' + finals[0].t); }
  ok('vault (1,0 m x 0,4 m): fases warp>jump>cross>drop, pés >= topo sobre a caixa, mão na superfície (p95 ' + finals.map(f => (f.p95 * 100).toFixed(1)).join('/') + ' cm, nenhum alvo impossível com peso), warp <= ' + IA.CFG.WARP.maxDist + ' m, pouso no chão livre; 30/60/144 fps: posição final idêntica (<= 1e-6 m), duração ' + finals.map(f => f.t.toFixed(3)).join('/') + ' s');
}

/* ---------- 4) mantle: pendurar, puxar, ficar em cima; pés na face ---------- */
{
  const box = wall(1.9, 1.6), world = mkWorld([box]), res = [];
  for (const fps of FPS) {
    const b = body(0, 0), plan = TV.probe(world, b, east); assert(plan.ok && plan.kind === 'mantle', 'mantle: ' + plan.reason);
    const S = sim(world, b, plan, fps, { after: (f, run) => { const ik = run.ik(); if (ik.feet) for (const ch of ['lfoot', 'rfoot']) { const p = ik.feet[ch]; assert(Math.abs(p[0] * plan.n[0] + p[2] * plan.n[1] - plan.faceDot) < 1e-9, 'pé fora do plano da face'); assert(p[1] >= 0 && p[1] <= plan.top, 'pé fora da altura da face'); res.feet = (res.feet || 0) + 1; } } });
    const run = S.run; assert.strictEqual(run.state, 'done', 'mantle terminou: ' + run.state + run.reason); run.apply(b); checkSpeeds(S, plan, 'mantle ' + fps);
    assert(Math.abs(b.y - plan.top) < 1e-9 && b.x > box.x0 && b.x < box.x1, 'ficou em cima do obstáculo: ' + [b.x, b.y]); assert(TV.freeAt(world, b.x, b.y, b.z, R), 'cápsula livre em cima');
    assert(run.phases.join('>') === 'warp>jump>pull>stand', 'fases: ' + run.phases.join('>'));
    const p95 = pct(S.handErrW, 0.95); assert(p95 <= 0.03 + 1e-9 && S.handBad === 0 && S.maxW > 0.99, 'mão p95 ' + p95);
    res.push([fps, +p95.toFixed(4), b.x.toFixed(3), run.total.toFixed(3)]);
  }
  assert(res.feet > 50, 'alvos de pé na face foram gerados');
  assert(res.every(r => r[2] === res[0][2]), 'mesma posição final em 30/60/144 fps: ' + JSON.stringify(res));
  ok('mantle (1,9 m x 1,6 m): fases warp>jump>pull>stand, mãos na borda (p95 ' + res.map(r => (r[1] * 100).toFixed(1)).join('/') + ' cm), pés exatamente no plano da face entre o chão e o topo, termina em cima com a cápsula livre; posição final idêntica a 30/60/144 fps');
}

/* ---------- 5) abortar com segurança ---------- */
{
  const box = wall(1.0, 0.4), mk = () => mkWorld([box]);
  const check = (S, world, b, why, tag) => {
    const run = S.run; assert.strictEqual(run.state, 'aborted', tag + ': estado ' + run.state); assert.strictEqual(run.reason, why, tag + ': motivo ' + run.reason);
    assert(run.cleaned, tag + ': cleanup'); assert(run.weights.lhand === 0 && run.weights.rhand === 0, tag + ': pesos de IK zerados');
    assert(TV.freeAt(world, b.x, b.y, b.z, R) || b.y > world.ground(b.x, b.z) + 0.2, tag + ': corpo despenetrado ao abortar (' + [b.x, b.y, b.z].map(v => v.toFixed(2)) + ')');
    // depois do abort: gravidade devolve o corpo ao chão sem atravessar nada
    for (let i = 0; i < 300 && !(b.grounded && b.vy === 0); i++) C.vertical(world, b, 1 / 120, {}); assert(b.grounded, tag + ': voltou ao chão'); assert(TV.freeAt(world, b.x, b.y, b.z, R), tag + ': livre depois de cair');
    run.cleanup(); run.abort('again'); assert.strictEqual(run.reason, why, tag + ': abort/cleanup repetido é idempotente');
  };
  for (const cause of ['shot', 'stun', 'dead', 'car', 'interaction']) {
    const world = mk(), b = body(0, 0), plan = TV.probe(world, b, east); let cleans = 0, now = 0;
    const S = sim(world, b, plan, 60, { onCleanup: () => cleans++, before: (f, run) => { now = run.total; }, interrupt: () => now > 0.55 ? cause : null }); S.run.apply(b); check(S, world, b, cause, 'interrupção ' + cause); assert.strictEqual(cleans, 1, 'onCleanup roda uma vez');
  }
  { const world = mk(), b = body(0, 0), plan = TV.probe(world, b, east); let spawned = false; const circles = [];
    world.circles = (x, z, r, out) => { for (const c of circles) out.push(c); };
    const S = sim(world, b, plan, 60, { before: (f, run) => { if (!spawned && run.phase === 'cross' && run.pt > 0.05) { spawned = true; circles.push({ x: plan.land.x, z: plan.land.z, r: 0.6, kind: 'car' }); } } }); S.run.apply(b);
    assert(spawned && S.run.state === 'aborted' && S.run.reason === 'blocked', 'carro entra no pouso durante o vault: aborta (' + S.run.state + ' ' + S.run.reason + ')'); check(S, world, b, 'blocked', 'obstáculo novo');
    for (const s of S.run.samples) assert(Math.hypot(s[1] - plan.land.x, s[3] - plan.land.z) >= 0.6 + TV.CFG.BODY_R - 0.01 || s[2] > 0.5 || s[0] < 0, 'nenhuma amostra dentro do carro'); }
  { const world = mk(), b = body(0, 0), plan = TV.probe(world, b, east), saved = TV.CFG.TIMEOUT; TV.CFG.TIMEOUT = 0.5; const S = sim(world, b, plan, 60); TV.CFG.TIMEOUT = saved; S.run.apply(b); check(S, world, b, 'timeout', 'timeout'); }
  { const world = mk(), b = body(0, 0), plan = TV.probe(world, b, east); let added = false; const bx = [box];
    world.boxes = () => bx; const S = sim(world, b, plan, 120, { before: (f, run) => { if (!added && run.phase === 'cross') { added = true; bx.push({ x0: plan.hang.x - 0.3, x1: plan.land.x + 0.5, z0: -3, z1: 3, y0: plan.top + 0.6, h: plan.top + 3 }); } } }); S.run.apply(b);
    assert(S.run.state === 'aborted' && S.run.reason === 'blocked', 'teto aparece sobre o caminho: aborta (' + S.run.state + ')'); }
  ok('abort seguro: tiro/atordoado/morte/carro/interação (causas de Interactions.CFG.HARD), carro que entra no pouso, teto que aparece e timeout -> estado aborted, IK zerado, corpo despenetrado, volta ao chão, cleanup/abort idempotentes (onCleanup 1x)');
}

/* ---------- 6) dono único do root e ordem do frame (CharacterRuntime + CharTrace) ---------- */
{
  const world = mkWorld([wall(1.0, 0.4)]), b = body(0, 0), plan = TV.probe(world, b, east), trace = createTrace({ autoTick: false }), rt = RT.create('player', { world, trace }), run = TV.start(world, b, plan, {});
  let frames = 0; while (run.state === 'run' && frames < 400) { rt.begin(1 / 60); rt.enter('intent'); rt.claim('traversal', 'Animated', { dt: 1 / 60, pos: run.root }); run.advance(1 / 60, rt); rt.enter('base'); rt.enter('targets'); rt.enter('pose'); rt.end(); trace.endTick(1 / 60); frames++; }
  const st = trace.stats(); assert.strictEqual(run.state, 'done'); assert(st.rootOwnerOk && st.violations === 0, 'violações: ' + JSON.stringify(st)); assert.strictEqual(st.byOwner.traversal, frames, 'um dono (traversal) por quadro'); assert.strictEqual(rt.violations.length, 0, 'ordem do frame: ' + JSON.stringify(rt.violations));
  // dois donos no mesmo quadro (travessia + locomoção) seria violação detectada
  rt.begin(1 / 60); rt.claim('traversal', 'Animated'); rt.claim('locomotion', 'Animated'); assert(rt.violations.some(v => v.code === 'multi-owner'), 'multi-owner detectável');
  ok('root owner: ' + frames + ' quadros de vault com 1 dono (traversal), 0 violações, ordem intent > planner > motor > physics > base > targets > pose; multi-owner detectado quando locomoção e travessia competem');
}

/* ================================================================ COBERTURA ================================================================ */
const cwall = (h, x0, x1, extra) => Object.assign({ x0, x1, z0: -1.5, z1: 1.5, h }, extra || {});
{
  // o personagem chega pelo lado -x olhando para a cobertura em +x; faces em x = 1.0 (n = (-1,0)); a caixa vai de z = -1,5 a 1,5
  const w = mkWorld([cwall(1.0, 1.0, 1.4)]), p = CV.probe(w, body(0.2, 0.3));
  assert(p.ok && p.kind === 'low' && p.stance === 'crouch', 'baixa: ' + p.reason); assert(p.n[0] === -1 && p.n[1] === 0, 'normal da face'); assert(Math.abs(p.h - 1.0) < 1e-9);
  // t = esquerda de quem olha a cobertura (olhando +x, a esquerda é +z... ver convenção: esquerda = (cos h, -sin h))
  const lat = p.lat, left = p.edgeL, right = p.edgeR; assert(Math.abs(left + right - 3.0) < 1e-9 + 0.0 + 0, 'esquerda + direita = largura 3,0 m (descontada a margem? não: do ponto à ponta): ' + (left + right));
  assert(Math.abs(p.edgeL - (p.lmax - p.lat)) < 1e-12 && p.edgeL > 0 && p.edgeR > 0);
  const near = CV.probe(mkWorld([cwall(1.0, 1.0, 1.4)]), body(0.2, 1.2)); assert(near.corner && near.edgeL < CV.CFG.CORNER + 1e-9 || near.edgeR < CV.CFG.CORNER + 1e-9, 'perto da ponta = corner: ' + JSON.stringify([near.edgeL, near.edgeR, near.corner]));
  const hi = CV.probe(mkWorld([cwall(2.2, 1.0, 1.4)]), body(0.2, 0)); assert(hi.ok && hi.kind === 'high' && hi.stance === 'stand', 'alta = em pé');
  const inf = CV.probe(mkWorld([{ x0: 1.0, x1: 1.4, z0: -1.5, z1: 1.5 }]), body(0.2, 0)); assert(inf.ok && inf.kind === 'high', 'parede sem altura = alta');
  assert.strictEqual(CV.probe(mkWorld([cwall(0.3, 1.0, 1.4)]), body(0.2, 0)).reason, 'none', 'mais baixa que 0,5 m não cobre');
  assert.strictEqual(CV.probe(mkWorld([cwall(1.0, 1.0, 1.4)]), body(-1.2, 0)).ok, false, 'longe: sem cobertura');
  const tf = CV.probe(mkWorld([cwall(1.0, 1.0, 1.4)]), body(-0.3, 0)); assert(!tf.ok && tf.reason === 'too-far', 'a 1,3 m da face: chegue mais perto (sem teleportar): ' + tf.reason);
  const pick = CV.probe(mkWorld([cwall(1.0, 1.0, 1.4), { x0: -0.9, x1: -0.6, z0: -1, z1: 1, h: 1.0 }]), body(0.2, 0)); assert(pick.ok && pick.n[0] === -1, 'escolhe a mais próxima');
  assert.strictEqual(CV.probe(mkWorld([cwall(1.0, 1.0, 1.4, { y0: 2.5, h: 3.5 })]), body(0.2, 0)).reason, 'none', 'viga por cima não é cobertura');
  // as quatro faces: aproximando por cada lado
  for (const [bx, bz, nx, nz] of [[0.2, 0, -1, 0], [2.2, 0, 1, 0]].concat([[1.2, 1.9, 0, 1], [1.2, -1.9, 0, -1]].map(a => a))) { const pp = CV.probe(mkWorld([{ x0: 1, x1: 1.4, z0: -1.5, z1: 1.5, h: 1.0 }]), body(bx, bz)); if (pp.ok) assert(pp.n[0] === nx && pp.n[1] === nz, 'normal ' + [nx, nz] + ' obtida ' + pp.n); }
  ok('percepção de cobertura: baixa (1,0 m, agachado) x alta (2,2 m / sem altura, em pé), normal da face, bordas esquerda+direita = largura, corner perto da ponta, mais baixa que 0,5 m / longe / viga / far (warp) recusados, escolhe a mais próxima');
}
{
  // movimento ao longo da face, invariância e margem; espiada ao mirar
  const box = cwall(1.0, 1.0, 1.4), world = mkWorld([box]), res = {};
  for (const fps of FPS) {
    const b = body(0.2, 0.0), pr = CV.probe(world, b), cs = CV.enter(world, b, pr, {}); cs.y = 0; const dt = 1 / fps; let pen = 0, off = [];
    for (let f = 0; f < Math.round(3 * fps); f++) { cs.advance(dt, { along: 1, aim: false }); const q = cs.pos; if (!TV.freeAt(world, q[0], q[1], q[2], CV.CFG.BODY_R)) pen++; off.push((q[0] - box.x0) * -1); }
    assert.strictEqual(pen, 0, 'sem penetração ao deslizar'); res[fps] = { lat: cs.lat, off: off[off.length - 1], atMargin: Math.abs(cs.lat - (cs.lmax - CV.CFG.MARGIN)) < 1e-9, offMin: Math.min(...off), offMax: Math.max(...off) };
    assert(res[fps].atMargin, 'para na margem atrás da cobertura'); assert(Math.abs(res[fps].off - (CV.CFG.BODY_R + CV.CFG.SKIN)) < 1e-6, 'distância à face = ' + res[fps].off); assert(cs.maxStepSpeed <= CV.CFG.SPEED.low + 0.01 + CV.CFG.WARP.speed, 'velocidade ' + cs.maxStepSpeed);
  }
  assert(Math.abs(res[30].lat - res[144].lat) < 1e-9 && Math.abs(res[60].lat - res[144].lat) < 1e-9, 'mesma posição final a 30/60/144 fps'); res.pos = {};
  // posição no meio do deslize (1 s) idêntica nos três FPS
  for (const fps of FPS) { const b = body(0.2, -1.0), cs = CV.enter(world, b, CV.probe(world, b), {}); cs.y = 0; for (let f = 0; f < fps; f++) cs.advance(1 / fps, { along: 1 }); res.pos[fps] = cs.lat; } assert(Math.abs(res.pos[30] - res.pos[144]) < 1e-9 && Math.abs(res.pos[60] - res.pos[144]) < 1e-9, '1 s de deslize igual: ' + JSON.stringify(res.pos));
  { const b = body(0.2, 0), cs = CV.enter(world, b, CV.probe(world, b), {}); cs.y = 0; for (let f = 0; f < 200; f++) cs.advance(1 / 60, { along: 1, aim: true }); assert(Math.abs(cs.lat - (cs.lmax - CV.CFG.MARGIN + CV.CFG.PEEK)) < 1e-9 && cs.peeking, 'espia ' + CV.CFG.PEEK + ' m além da margem ao mirar');
    const lat1 = cs.lat; for (let f = 0; f < 200; f++) cs.advance(1 / 60, { along: 0, aim: false }); assert(Math.abs(cs.lat - (cs.lmax - CV.CFG.MARGIN)) < 1e-9 && !cs.peeking, 'volta à margem ao parar de mirar (sem estalo: ' + (lat1 - cs.lat).toFixed(2) + ' m em 3,3 s)');
    const b2 = body(0.2, 0), c2 = CV.enter(world, b2, CV.probe(world, b2), {}); c2.y = 0; let big = 0, prev = c2.lat; for (let f = 0; f < 120; f++) { c2.advance(1 / 60, { along: 1, aim: true }); } prev = c2.lat; for (let f = 0; f < 120; f++) { c2.advance(1 / 60, { along: 0, aim: false }); big = Math.max(big, Math.abs(c2.lat - prev)); prev = c2.lat; } assert(big <= CV.CFG.SPEED.low / 60 + 1e-9, 'a volta da espiada não passa da velocidade de andar: ' + big); }
  // obstáculo no caminho (personagem parado ao lado): não penetra
  { const b = body(0.2, -1.0), w2 = mkWorld([box], { circles: (x, z, r, out) => { out.push({ x: 0.67, z: 0.0, r: 0.4, kind: 'char' }); } }), cs = CV.enter(w2, b, CV.probe(w2, b), {}); cs.y = 0; let pen = 0; for (let f = 0; f < 300; f++) { cs.advance(1 / 60, { along: 1 }); if (!TV.freeAt(w2, cs.pos[0], 0, cs.pos[2], CV.CFG.BODY_R)) pen++; } assert.strictEqual(pen, 0, 'não entra no personagem parado') }
  ok('deslize em cobertura: trajetória idêntica a 30/60/144 fps (1 s e 3 s), para na margem de ' + CV.CFG.MARGIN + ' m, distância à face constante (' + (CV.CFG.BODY_R + CV.CFG.SKIN).toFixed(2) + ' m), 0 penetrações; mirando espia ' + CV.CFG.PEEK + ' m além da ponta e volta sem estalo; personagem no caminho trava');
}
{
  // saídas, mundo mudando, ordem do frame
  const box = cwall(1.0, 1.0, 1.4), world = mkWorld([box]); let cleans = 0;
  const b = body(0.2, 0), cs = CV.enter(world, b, CV.probe(world, b), { onCleanup: () => cleans++ }); cs.y = 0;
  for (let f = 0; f < 30; f++) cs.advance(1 / 60, { along: 0, away: 1 }); assert.strictEqual(cs.state, 'exited'); assert.strictEqual(cs.reason, 'away', 'afastar-se da parede sai'); assert.strictEqual(cleans, 1); cs.exit('x'); cs.cleanup(); assert.strictEqual(cleans, 1, 'cleanup idempotente');
  for (const [why, inp] of [['toggle', { exit: true }]]) { const c2 = CV.enter(world, body(0.2, 0), CV.probe(world, body(0.2, 0)), {}); c2.advance(1 / 60, inp); assert.strictEqual(c2.reason, why); }
  for (const hard of ['shot', 'dead', 'car', 'stun']) { const c3 = CV.enter(world, body(0.2, 0), CV.probe(world, body(0.2, 0)), { interrupt: () => hard }); c3.advance(1 / 60, {}); assert.strictEqual(c3.reason, hard); }
  const bx = [box]; const w3 = mkWorld(bx); w3.boxes = () => bx; const c4 = CV.enter(w3, body(0.2, 0), CV.probe(w3, body(0.2, 0)), {}); c4.y = 0; c4.advance(1 / 60, {}); bx.length = 0; c4.advance(1 / 60, {}); assert.strictEqual(c4.reason, 'lost', 'caixa removida: sai');
  // um dono de root por quadro
  const trace = createTrace({ autoTick: false }), rt = RT.create('player', { world, trace }), c5 = CV.enter(world, body(0.2, 0), CV.probe(world, body(0.2, 0)), {}); c5.y = 0; let frames = 0;
  for (; frames < 120; frames++) { rt.begin(1 / 60); rt.enter('intent'); rt.claim('cover', 'Animated', { dt: 1 / 60, pos: c5.pos }); c5.advance(1 / 60, { along: frames < 60 ? 1 : -1 }, rt); rt.enter('base'); rt.enter('targets'); rt.enter('pose'); rt.end(); trace.endTick(1 / 60); }
  const st = trace.stats(); assert(st.rootOwnerOk && st.violations === 0 && st.byOwner.cover === frames && rt.violations.length === 0, 'owner/ordem: ' + JSON.stringify([st, rt.violations]));
  ok('cobertura: sai ao afastar-se da parede / tecla / causas duras (tiro, morte, carro, atordoado) / caixa removida, cleanup idempotente; 120 quadros com 1 dono (cover), 0 violações de ordem do frame');
}
{
  // máscara de IK: mira e arma vencem
  const box = cwall(1.0, 1.0, 1.4), world = mkWorld([box]), b = body(0.2, 0), cs = CV.enter(world, b, CV.probe(world, b), {}); cs.y = 0; for (let f = 0; f < 120; f++) cs.advance(1 / 60, {});
  const both = cs.ikMask({ aim: true, armed: true, twoHand: true }); assert(!both.lhand && !both.rhand && !both.spine, 'mirando com arma de duas mãos: nenhuma mão recebe IK de cobertura'); assert.strictEqual(both.reason, 'aim-two-hand');
  const one = cs.ikMask({ aim: true, armed: true, oneHand: true }); assert(!one.rhand && one.lhand && one.lhand.weight > 0.5, 'mirando com pistola: mão da arma livre, a outra apoia'); assert.strictEqual(one.reason, 'aim-one-hand');
  const rest = cs.ikMask({ aim: false, armed: true, twoHand: true }); assert(!rest.rhand && !rest.lhand, 'fuzil em repouso: duas mãos ocupadas');
  const un = cs.ikMask({ aim: false, armed: false }); assert(un.lhand && un.rhand && un.spine, 'desarmado: as duas mãos apoiam');
  for (const ch of ['lhand', 'rhand']) { const e = un[ch]; assert(Math.abs(e.pos[1] - 1.0) < 1e-9, 'cobertura baixa: mão no topo (y ' + e.pos[1] + ')'); assert(e.pos[0] >= box.x0 - 1e-9 && e.pos[0] <= box.x1 + 1e-9 && e.pos[2] >= box.z0 && e.pos[2] <= box.z1, 'mão dentro da caixa'); assert(e.err <= 0.03 + 1e-9 && e.weight > 0.99, 'alcançável: erro ' + e.err + ' peso ' + e.weight); }
  const hb = body(0.2, 0), hw = mkWorld([cwall(2.4, 1.0, 1.4)]), hc = CV.enter(hw, hb, CV.probe(hw, hb), {}); hc.y = 0; for (let f = 0; f < 120; f++) hc.advance(1 / 60, {});
  const hm = hc.ikMask({ aim: false, armed: false }); for (const ch of ['lhand', 'rhand']) { const e = hm[ch]; assert(Math.abs(e.pos[0] * hc.n[0] + e.pos[2] * hc.n[1] - hc.faceDot) < 1e-9, 'cobertura alta: mão NA parede (plano da face)'); assert(Math.abs(e.pos[1] - CV.CFG.HAND_WALL_H) < 1e-9); assert(e.weight > 0.99 && e.err <= 0.03 + 1e-9, 'alcançável'); }
  // alvo impossível libera: corpo longe da face (agachado a 0,9 m) -> peso 0
  const far = CV.enter(world, body(0.2, 0), CV.probe(world, body(0.2, 0)), {}); far.y = 0; far.off = 0.9; far.pos = [far.target(far.lat, 0.9)[0], 0, far.target(far.lat, 0.9)[2]]; const fm = far.ikMask({ aim: false, armed: false }); assert(fm.lhand.weight === 0 && fm.rhand.weight === 0, 'alvo inalcançável tem peso 0: ' + fm.lhand.weight);
  ok('IK de cobertura: mirando com arma de duas mãos nenhuma mão recebe IK; pistola mirando libera a mão da arma e a outra apoia; desarmado apoia as duas (baixa: no topo, alta: na parede), erro <= 3 cm, alvo inalcançável solta (peso 0)');
}
console.log('TUDO OK');
