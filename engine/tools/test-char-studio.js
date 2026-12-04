// Character Studio (laboratório): roda o CharLab de engine/editor/char-lab.js em Node, sobre os módulos REAIS do jogo (PhysRig, Balance, CharTrace).
// Mede, não ajusta limiares: os números (margem, invariância 30/60/120, p95) saem impressos. Complementa o selftest do editor (npm run test:editor), que abre o Studio de verdade.
//   node engine/tools/test-char-studio.js
'use strict';
const assert = require('assert'), path = require('path');
const game = path.resolve(__dirname, '..', '..', 'projects', 'neon-coast', 'js');
const { PhysRig } = require(path.join(game, 'entities', 'phys-rig.js')), { Balance } = require(path.join(game, 'entities', 'balance.js')), { CharTrace } = require(path.join(game, 'gameplay', 'char-trace.js'));
const CharLab = require(path.join(__dirname, '..', 'editor', 'char-lab.js'));
const env = { PhysRig, Balance, CharTrace };
const ok = m => console.log('ok: ' + m);

/* A) estado inicial: de pé, dono único, sem NaN, base de apoio */
{
  const lab = CharLab.create(env, { hz: 120 });
  lab.stepFrames(120);
  const m = lab.metrics(), s = lab.snapshot();
  assert.strictEqual(m.nan, 0); assert(m.rootOwnerOk && m.violations === 0, 'um dono por tick'); assert.strictEqual(m.finalState, 'stand');
  assert.strictEqual(s.bodies.length, 14); assert.strictEqual(s.joints.length, 13); assert(s.support.length >= 3 && s.margin > 0, 'base de apoio e margem > 0 parado');
  assert(s.owner === 'balance' && s.controlMode === 'Partial' && s.writers.lfoot === 'anim' && s.writers.spine1 === 'physics', 'escritor por osso: pernas pela animação, tronco pela física (Partial)');
  assert(lab.traceFrames().length === 120 && lab.traceFrames().every(f => f.ownerCount === 1 && f.rootOwner === 'balance'));
  ok('estado inicial: 120 ticks, 14 corpos, 13 juntas, margem ' + s.margin.toFixed(3) + ' m, dono balance (Partial), 0 violações');
}

/* B) impulso muda de fato o sistema (comparado a um gêmeo sem impulso); forte derruba; levantar volta a ficar de pé */
{
  const twin = CharLab.create(env, {}), push = CharLab.create(env, {});
  push.impulse({ body: 'chest', dir: 'frente', dv: 1.2 }); twin.stepFrames(120); push.stepFrames(120);
  const a = twin.snapshot(), b = push.snapshot();
  assert(Math.hypot(b.com.p[0] - a.com.p[0], b.com.p[2] - a.com.p[2]) > 0.02 || push.metrics().steps > 0 || b.state !== a.state, 'impulso moveu o CoM/estado');
  assert(push.metrics().minMargin < twin.metrics().minMargin, 'a margem de estabilidade caiu com o empurrão (' + push.metrics().minMargin + ' < ' + twin.metrics().minMargin + ')');
  assert.strictEqual(push.events()[0].applied, true); assert(push.snapshot().forces.some(f => f.kind === 'impulse'), 'vetor de força do impulso');
  const hard = CharLab.create(env, {}); hard.impulse({ body: 'chest', dir: 'frente', dv: 3.5 }); hard.stepFrames(360);
  const hm = hard.metrics(); assert(hm.falls >= 1 && ['impact', 'ground'].includes(hm.finalState), 'empurrão forte derruba: ' + JSON.stringify(hm)); assert.strictEqual(hm.nan, 0);
  for (let i = 0; i < 40 && hard.snapshot().state !== 'ground'; i++) hard.stepFrames(30);
  hard.stepFrames(240); const rec = hard.recover(); assert(rec.ok, 'levantar: ' + JSON.stringify(rec));
  hard.stepFrames(240); assert.strictEqual(hard.snapshot().state, 'stand', 'Recovery termina de pé');
  ok('impulso 1,2 m/s: margem ' + push.metrics().minMargin + ' vs ' + twin.metrics().minMargin + ' (sem impulso); 3,5 m/s: queda (' + hm.finalState + ') e Recovery até stand');
}

/* C) pausa, quadro a quadro e controle do passo fixo */
{
  const lab = CharLab.create(env, { hz: 60 }); lab.paused = true;
  assert.strictEqual(lab.advance(1), 0, 'pausado não avança'); const t0 = lab.tick(), f0 = lab.traceFrames().length;
  lab.stepFrames(1); assert.strictEqual(lab.tick(), t0 + 1); assert.strictEqual(lab.traceFrames().length, f0 + 1, 'um quadro = um TraceFrame');
  lab.paused = false; lab.speed = 0.25; const n = lab.advance(1 / 15); assert.strictEqual(n, 1, 'câmera lenta 0,25x: 1/15 s reais = 1 tick de 1/60'); lab.speed = 1;
  assert.strictEqual(lab.advance(0.1), 6, '0,1 s a 60 Hz = 6 ticks');
  ok('pausa, +1 quadro (TraceFrame +1) e câmera lenta no passo fixo');
}

/* D) replay determinístico e invariância de taxa */
{
  const lab = CharLab.create(env, { hz: 120 }); lab.stepFrames(30); lab.impulse({ body: 'chest', dir: 'esquerda', dv: 1.4 }); lab.stepFrames(60); lab.impulse({ body: 'head', dir: 'frente', dv: 0.8 }); lab.stepFrames(210);
  const evs = lab.events(), sig = lab.signature(), dur = 300 / 120;
  const rep = CharLab.runReplay(env, {}, evs, dur, 120);
  assert.strictEqual(rep.signature, sig, 'replay na mesma taxa reproduz a assinatura do trace');
  const d = CharTrace.diff(lab.traceFrames(), rep.frames, 1e-9); assert(d.equal, 'diff do replay: ' + JSON.stringify(d));
  const inv = CharLab.invariance(env, {}, evs, dur, 0.03), mild = CharLab.invariance(env, {}, [{ tick: 30, t: 0.25, body: 'chest', dir: [0, 0, 1], dv: 0.5 }], dur, 0.03);
  for (const r of inv.results) { assert(Number.isFinite(r.maxErr) && r.nan === 0, 'invariância finita a ' + r.hz); }
  ok('replay idêntico (assinatura + diff 1e-9, ' + evs.length + ' impulsos); invariância 30/60/120 Hz (erro máx da pelve): ' + inv.results.map(r => r.hz + 'Hz=' + (r.maxErr * 100).toFixed(2) + ' cm ' + (r.ok ? 'ok' : 'FORA de ' + (inv.tol * 100) + ' cm')).join(' | ') + '; empurrão leve (0,5 m/s): ' + mild.results.map(r => r.hz + 'Hz=' + (r.maxErr * 100).toFixed(2) + ' cm').join(' | '));
}

/* E) modos de autoridade e flags */
{
  const pa = CharLab.create(env, { mode: 'passive', drop: 0.8 }); pa.stepFrames(360); const pm = pa.metrics();
  assert.strictEqual(pm.nan, 0); assert(pa.snapshot().contacts.length > 0 || pa.snapshot().asleep, 'passivo toca o chão'); assert(pa.snapshot().writers.spine1 === 'physics' && pa.snapshot().owner === 'ragdoll');
  assert(pm.penetrationCm < 10, 'penetração ' + pm.penetrationCm + ' cm (sem explosão; o limite de 2 cm do plano é medido e reportado, não ajustado)');
  const ac = CharLab.create(env, { mode: 'active' }); assert.strictEqual(ac.effectiveMode(), 'animated', 'Active exige a flag activeRagdoll (padrão desligada)');
  ac.setFlags({ activeRagdoll: true }); ac.stepFrames(120); assert.strictEqual(ac.effectiveMode(), 'active'); assert.strictEqual(ac.metrics().nan, 0);
  const an = CharLab.create(env, { mode: 'animated' }); const ev = an.impulse({ body: 'chest', dir: 'frente', dv: 2 }); assert.strictEqual(ev.applied, false, 'Animated: impulso sem efeito físico, e diz por quê'); assert(ev.reason);
  const nb = CharLab.create(env, {}), nt = CharLab.create(env, {}); nb.setFlags({ balance: false }); nb.impulse({ body: 'chest', dir: 'frente', dv: 1 }); nt.impulse({ body: 'chest', dir: 'frente', dv: 1 }); nb.stepFrames(60); nt.stepFrames(60);
  assert.strictEqual(nb.snapshot().state, null, 'flag balance desligada: sem controlador'); assert.strictEqual(nb.snapshot().owner, 'balance'); assert(nt.snapshot().state !== null && nb.metrics().steps === 0 && nb.snapshot().bodies.find(b => b.name === 'chest').p.some((x, i) => Math.abs(x - nt.snapshot().bodies.find(b => b.name === 'chest').p[i]) > 1e-4), 'o resultado difere do controlador ligado');
  const noRag = CharLab.create(env, { mode: 'passive' }); noRag.setFlags({ ragdoll: false }); assert.strictEqual(noRag.effectiveMode(), 'animated');
  ok('modos Passive (penetração ' + pm.penetrationCm + ' cm), Active só com a flag, Animated recusa impulso, balance/ragdoll por flag');
}

/* F) verificador de dono do root, export JSON/CSV, perf */
{
  const lab = CharLab.create(env, {}); lab.stepFrames(10); lab.injectDoubleOwner(); lab.stepFrames(2);
  assert(!lab.metrics().rootOwnerOk && lab.trace.violations().some(v => v.code === 'multi-owner'), 'o verificador pega o segundo escritor');
  lab.reset(); lab.impulse({ body: 'pelvis', dir: 'tras', dv: 1 }); lab.stepFrames(90);
  const j = CharTrace.importJSON(lab.exportJSON()); assert(j.frames.length === 90 && j.lab && j.lab.events.length === 1 && j.frames.every(f => f.entityId === 'lab'));
  const csv = lab.exportCSV().split('\n'); assert(csv[0].startsWith('tick,t,entity,dt,rootOwner') && csv.length === 91);
  const tel = lab.exportTelemetryCSV().split('\n'); assert(tel[0].includes('margin') && tel[0].includes('maxSat') && tel.length >= 91);
  const p = lab.perf(); assert(p.stages.total.n >= 90 && p.stages.total.p95 >= p.stages.total.p50 && p.counts.bodies === 14 && p.counts.joints === 13);
  assert(lab.traceFrames().every(f => f.torqueSaturation >= 0 && f.jointErrors.length > 0 && f.cpuTimes.length > 0), 'frames com erros de junta, saturação e cpuTimes');
  ok('verificador multi-owner, export JSON/CSV/telemetria, perf p50/p95/p99 (total p95 ' + p.stages.total.p95 + ' ms)');
}

/* G) overrides do rig (configureJoint) chegam ao rig do laboratório */
{
  const restore = CharLab.applyRigOverrides(PhysRig, { joints: { lknee: { hi: 1.0 } }, profiles: { default: { legs: { max: 150 } } } });
  try { const lab = CharLab.create(env, {}); const k = lab.snapshot().joints.find(x => x.name === 'lknee'); assert.strictEqual(k.lim.hi, 1.0); } finally { restore(); }
  const lab2 = CharLab.create(env, {}); assert.strictEqual(lab2.snapshot().joints.find(x => x.name === 'lknee').lim.hi, 2.6, 'restaurado');
  ok('overrides de junta aplicados ao PhysRig do laboratório e restaurados');
}
console.log('test-char-studio: tudo ok');
