// Testes do trace/flags/root owner/replay/export (js/gameplay/char-trace.js, núcleo puro, sem jogo e sem assets/): node tools/test-char-trace.js   (npm run test:char-trace)
//   A) root owner: 1 por tick passa; 2 donos e 0 donos viram violação; mesmo dono duas vezes abre tick novo; stats.rootOwnerOk
//   B) TraceFrame completo (campos do HTML seção 12), rootDelta, NaN/Inf e quaternion não normalizado
//   C) flags: padrão, setFlag/rollback/log, erro em desconhecida, activeFlags no frame, flag 'trace' liga/desliga gravação
//   D) anel (cap), freeze/stepOnce
//   E) replay determinístico com seed + invariância 30/60/120 Hz (entrada recortada em outra taxa, mesma trajetória)
//   F) export JSON (roundtrip, validação) e CSV
//   G) integração: sessão simulada de dono muda locomotion -> interaction -> balance -> ragdoll, sempre 1 dono por tick
'use strict';
const assert = require('assert');
const { create, CharTrace } = require('../js/gameplay/char-trace.js');
const ok = m => console.log('ok: ' + m);
const T = () => create({ cap: 50 });

/* ---------- A) root owner ---------- */
{
  const t = T();
  t.claim('player', 'locomotion', { mode: 'Animated', dt: 1 / 60, pos: [0, 0, 0] }); t.endTick();
  let s = t.stats(); assert.strictEqual(s.rootOwnerOk, true); assert.strictEqual(s.violations, 0); assert.strictEqual(s.byOwner.locomotion, 1);
  t.claim('player', 'locomotion', { dt: 1 / 60 }); t.claim('player', 'ragdoll', { dt: 1 / 60 }); const fr = t.endTick();
  assert.strictEqual(fr[0].ownerCount, 2); assert(fr[0].violations.includes('multi-owner')); assert.strictEqual(t.stats().rootOwnerOk, false);
  assert.strictEqual(t.violations()[0].detail, 'locomotion+ragdoll');
  const u = T(); u.note('npc:1', { dt: 0.01 }); assert(u.endTick()[0].violations.includes('no-owner'));
  const v = T(); v.claim('p', 'locomotion', { dt: 0.01 }); v.claim('p', 'locomotion', { dt: 0.01 }); v.endTick();
  assert.strictEqual(v.frames('p').length, 2, 'mesmo dono duas vezes = 2 ticks'); assert.strictEqual(v.stats().rootOwnerOk, true);
  const w = T(); w.claim('a', 'locomotion', {}); w.claim('b', 'balance', {}); const f2 = w.endTick(); assert.strictEqual(f2.length, 2); assert.strictEqual(f2[0].tick, f2[1].tick); assert.strictEqual(w.stats().rootOwnerOk, true);
  ok('root owner = 1 por tick (violações multi-owner/no-owner, entidades independentes)');
}

/* ---------- B) TraceFrame ---------- */
{
  const t = T();
  t.claim('player', 'locomotion', { mode: 'Animated', dt: 1 / 60, pos: [1, 0, 1], input: { l: 1 }, desiredVelocity: [0, 0, 4], interactionPhase: null }); t.endTick();
  t.claim('player', 'locomotion', { mode: 'Animated', dt: 1 / 60, pos: [1, 0, 1.1], resolvedVelocity: [0, 0, 3.9], cpuTimes: [{ name: 'foot', ms: 0.1 }], footErrors: [{ foot: 'L', err: 0.01 }], contacts: [{ kind: 'ground' }], torqueSaturation: 0.2 });
  const f = t.endTick()[0];
  for (const k of ['tick', 'dt', 'input', 'desiredVelocity', 'resolvedVelocity', 'rootOwner', 'rootDelta', 'footErrors', 'jointErrors', 'contacts', 'activeFlags', 'interactionPhase', 'torqueSaturation', 'cpuTimes']) assert(k in f, 'campo ' + k);
  assert.strictEqual(f.tick, 2); assert(Math.abs(f.rootDelta[2] - 0.1) < 1e-12); assert.deepStrictEqual(f.resolvedVelocity, [0, 0, 3.9]); assert.strictEqual(f.footErrors[0].err, 0.01);
  const first = t.frames('player')[0]; assert.deepStrictEqual(first.rootDelta, [0, 0, 0]); assert.strictEqual(first.t, 0); assert(Math.abs(f.t - 1 / 60) < 1e-12);
  const n = T(); n.claim('p', 'locomotion', { dt: 0.01, resolvedVelocity: [NaN, 0, 0] }); assert(n.endTick()[0].violations.includes('nonfinite'));
  const q = T(); const s2 = Math.SQRT1_2; q.claim('p', 'balance', { dt: 0.01, pose: [[0, 0, 0, 1], [s2, 0, 0, s2]] }); assert.strictEqual(q.endTick()[0].poseOk, true);
  q.claim('p', 'balance', { dt: 0.01, pose: [[0, 0, 0, 1], [0.5, 0, 0, 1]] }); assert(q.endTick()[0].violations.includes('pose-quat'));
  q.claim('p', 'balance', { dt: 0.01, pose: [[0, 0, Infinity, 1]] }); assert(q.endTick()[0].violations.includes('pose-nonfinite'));
  const ins = t.inspect('player'); assert.strictEqual(ins.runtime.rootOwner, 'locomotion'); assert.strictEqual(ins.runtime.controlMode, 'Animated'); assert.strictEqual(ins.last.tick, 2);
  ok('TraceFrame completo, rootDelta, NaN/Inf e quaternion não normalizado');
}

/* ---------- C) flags ---------- */
{
  const t = T();
  assert.strictEqual(t.flag('footIK'), true); assert.strictEqual(t.flag('activeRagdoll'), false);
  assert.throws(() => t.setFlag('naoExiste', true), /desconhecida/);
  t.setFlag('footIK', false, { reason: 'isolar FK' }); t.setFlag('balance', false);
  t.claim('player', 'locomotion', { dt: 0.01 }); const f = t.endTick()[0];
  assert(!f.activeFlags.includes('footIK') && !f.activeFlags.includes('balance') && f.activeFlags.includes('ragdoll'));
  assert.strictEqual(t.rollback(1), 1); assert.strictEqual(t.flag('balance'), true); assert.strictEqual(t.flag('footIK'), false);
  t.rollbackAll(); assert.strictEqual(t.flag('footIK'), true);
  const lg = t.flagLog(); assert.strictEqual(lg.length, 4); assert.strictEqual(lg[0].reason, 'isolar FK'); assert.strictEqual(lg[3].kind, 'rollback');
  t.setFlag('trace', false); t.claim('p', 'locomotion', {}); assert.deepStrictEqual(t.endTick(), []); t.setFlag('trace', true); t.claim('p', 'locomotion', { dt: 0.01 }); assert.strictEqual(t.endTick().length, 1);
  assert(t.flagDefs().find(d => d.name === 'interactions').enforced);
  ok('flags: padrão, set/rollback/log, activeFlags no frame, trace liga/desliga');
}

/* ---------- D) anel e freeze ---------- */
{
  const t = create({ cap: 10 });
  for (let i = 0; i < 25; i++) { t.claim('p', 'locomotion', { dt: 0.01 }); t.endTick(); }
  assert.strictEqual(t.frames('p').length, 10); assert.strictEqual(t.frames('p')[0].tick, 16); assert.strictEqual(t.stats().dropped, 15); assert.strictEqual(t.frames('p', 3).length, 3);
  t.freeze(); t.claim('p', 'locomotion', { dt: 0.01 }); assert.deepStrictEqual(t.endTick(), []); t.stepOnce(); t.claim('p', 'locomotion', { dt: 0.01 }); assert.strictEqual(t.endTick().length, 1);
  t.claim('p', 'locomotion', { dt: 0.01 }); assert.deepStrictEqual(t.endTick(), []); t.unfreeze(); t.claim('p', 'locomotion', { dt: 0.01 }); assert.strictEqual(t.endTick().length, 1);
  ok('anel circular (cap), freeze/stepOnce/unfreeze');
}

/* ---------- E) replay determinístico e invariância 30/60/120 ---------- */
{
  // "jogo" mínimo: velocidade segue a entrada com aceleração fixa (m/s²), integra com o dt do passo; ruído vem do rng da semente
  const run = (steps, seed) => {
    const t = create({ cap: 5000, seed }); let x = 0, v = 0, rngSum = 0;
    const res = t.replay(steps, ({ dt, input, rng }) => {
      const target = input.fwd * 5, a = 20; v += Math.max(-a * dt, Math.min(a * dt, target - v)); x += v * dt; rngSum += rng();
      t.claim('player', 'locomotion', { mode: 'Animated', dt, pos: [x, 0, 0], input, desiredVelocity: [target, 0, 0], resolvedVelocity: [v, 0, 0] });
    }, { entityId: 'player', seed });
    return { t, res, x, rngSum };
  };
  const base = []; for (let i = 0; i < 120; i++) base.push({ t: i / 60, dt: 1 / 60, input: { fwd: i < 60 ? 1 : 0 } });
  const A = run(base, 7), B = run(base, 7), C = run(base, 8);
  assert.strictEqual(A.res.signature, B.res.signature); assert(A.res.signature.length > 100); assert.strictEqual(A.rngSum, B.rngSum); assert.notStrictEqual(A.rngSum, C.rngSum);
  assert(A.t.diff(A.res.frames, B.res.frames).equal); assert.strictEqual(A.t.diff(A.res.frames, B.res.frames.slice(1)).field, 'length');
  const inputs = A.t.inputs('player'); assert.strictEqual(inputs.length, 120);
  const errs = {};
  const ref = A.t.trajectory(A.res.frames);
  for (const hz of [30, 60, 120]) {
    const steps = A.t.resample(inputs, hz, 2); assert.strictEqual(steps.length, 2 * hz);
    const R = run(steps, 7), c = A.t.compareTrajectories(R.t.trajectory(R.res.frames), ref, 0.05); errs[hz] = c.maxErr; assert(c.ok, hz + ' Hz: erro de trajetória ' + c.maxErr + ' m em t=' + c.at);
  }
  assert(A.t.compareTrajectories(A.t.trajectory(A.res.frames), A.t.trajectory(run(base.map(s => ({ ...s, input: { fwd: 0 } })), 7).res.frames), 0.05).ok === false, 'trajetórias diferentes são detectadas');
  ok('replay determinístico com seed; invariância 30/60/120 Hz (erro máx ' + Object.keys(errs).map(k => k + 'Hz=' + (errs[k] * 100).toFixed(2) + 'cm').join(', ') + ')');
}

/* ---------- F) export ---------- */
{
  const t = T(); t.setFlag('lookIK', false, { reason: 'teste' });
  for (let i = 0; i < 4; i++) t.claim('player', i < 2 ? 'locomotion' : 'balance', { mode: i < 2 ? 'Animated' : 'Partial', dt: 1 / 60, pos: [i, 0, 0], contacts: [{ kind: 'ground' }], cpuTimes: [{ name: 'a', ms: 0.5 }, { name: 'b', ms: 0.25 }], footErrors: [{ foot: 'L', err: 0.02 }] }), t.endTick();
  t.claim('npc:3', 'ragdoll', { mode: 'Passive', dt: 1 / 60 }); t.endTick();
  const js = t.exportJSON(), o = JSON.parse(js);
  assert.strictEqual(o.format, 'neon-char-trace'); assert.strictEqual(o.version, 1); assert.strictEqual(o.frames.length, 5); assert.strictEqual(o.flags.lookIK, false); assert.strictEqual(o.flagLog[0].reason, 'teste');
  assert.strictEqual(o.runtimes.player.rootOwner, 'balance'); assert.strictEqual(o.runtimes['npc:3'].controlMode, 'Passive'); assert.strictEqual(js, t.exportJSON(), 'determinístico');
  assert.strictEqual(t.toObject({ entityId: 'npc:3' }).frames.length, 1); assert.strictEqual(t.toObject({ last: 2 }).frames.length, 2);
  const u = T().load(js); assert.strictEqual(u.frames('player').length, 4); assert.strictEqual(u.exportJSON(), JSON.stringify({ ...o, stats: u.toObject().stats, flags: u.toObject().flags, flagLog: u.toObject().flagLog, seed: o.seed }));
  assert.throws(() => t.importJSON('{"format":"x"}'), /formato/); assert.throws(() => t.importJSON({ format: 'neon-char-trace', version: 9, frames: [] }), /versão/);
  const csv = t.exportCSV().split('\n'); assert.strictEqual(csv.length, 6); assert(csv[0].startsWith('tick,t,entity,dt,rootOwner,controlMode')); assert(csv[1].split(',')[2] === 'player'); assert(csv[1].includes('0.75')); assert(csv[1].includes('0.02'));
  ok('export JSON (formato, roundtrip, determinístico) e CSV');
}

/* ---------- G) sequência de troca de dono ---------- */
{
  const t = create({ cap: 500 }); const seq = [['locomotion', 'Animated'], ['interaction', 'Attached'], ['interaction', 'Seated'], ['locomotion', 'Animated'], ['balance', 'Partial'], ['balance', 'Passive'], ['ragdoll', 'Passive'], ['ragdoll', 'Recovery'], ['locomotion', 'Animated']];
  let x = 0; for (let k = 0; k < 90; k++) { const [o, m] = seq[Math.floor(k / 10)]; t.claim('player', o, { mode: m, dt: 1 / 60, pos: [x += 0.01, 0, 0] }); if (o === 'locomotion') t.note('player', { resolvedVelocity: [0.6, 0, 0] }); t.endTick(); }
  const s = t.stats(); assert.strictEqual(s.ticks, 90); assert.strictEqual(s.violations, 0); assert.strictEqual(s.rootOwnerOk, true); assert.strictEqual(s.byOwner.locomotion, 30); assert.strictEqual(s.byOwner.ragdoll, 20);
  assert.strictEqual(t.frames('player').filter(f => f.ownerCount !== 1).length, 0);
  assert.strictEqual(CharTrace.flag('interactions'), true); assert(typeof CharTrace.claim === 'function');
  ok('troca de dono locomotion/interaction/balance/ragdoll: 90 ticks, 0 violações');
}
console.log('TODOS OS TESTES PASSARAM (char-trace)');
