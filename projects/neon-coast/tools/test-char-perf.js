// P9: profiler, LOD, governador, orçamento derivado, timestep fixo/interpolação e critérios de aceitação (js/gameplay/char-perf.js). node tools/test-char-perf.js  (npm run test:char-perf)
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path');
const { CharPerf } = require('../js/gameplay/char-perf.js');
const ok = m => console.log('ok: ' + m);
const near = (a, b, e, m) => assert(Math.abs(a - b) <= e, m + ' (' + a + ' vs ' + b + ')');

/* A) profiler: tempo EXCLUSIVO (filho descontado do pai), relógio injetado, percentis, custo por personagem */
{
  let t = 0; const P = CharPerf.createProfiler({ now: () => t });
  P.enter('ik'); t += 2; P.enter('contact'); t += 3; P.leave(); t += 1; P.leave();                       // ik: 2+1 = 3 ms exclusivos; contact: 3 ms
  P.enter('anim'); t += 5; P.leave();
  const f = P.endFrame(4); near(f.ms.ik, 3, 1e-9, 'ik exclusivo'); near(f.ms.contact, 3, 1e-9, 'contact'); near(f.ms.anim, 5, 1e-9, 'anim'); near(f.total, 11, 1e-9, 'total = soma sem dupla contagem');
  for (let i = 0; i < 99; i++) { P.enter('anim'); t += (i < 94 ? 1 : 10); P.leave(); P.endFrame(2); }
  const st = P.stats(); assert.strictEqual(st.frames, 100); near(st.frame.anim.p50, 1, 1e-9, 'p50'); assert(st.frame.anim.p95 > 1 && st.frame.anim.p99 >= st.frame.anim.p95 && st.frame.anim.max === 10, 'p95/p99/max');
  near(st.perChar.anim.p50, 0.5, 1e-9, 'custo por personagem = ms / N'); P.on = false; assert.strictEqual(P.time('ik', () => 7), 7); P.on = true;
  assert.strictEqual(P.time('physics', function (a, b) { t += 1; return a + b + this.k; }, { k: 1 }, [2, 3]), 6); assert(P.calls.physics.length === 1 && P.calls.physics[0] === 1);
  ok('profiler: tempo exclusivo por subsistema (3/3/5 ms sem dupla contagem), p50 1 / p95 ' + st.frame.anim.p95.toFixed(1) + ' / p99 ' + st.frame.anim.p99.toFixed(1) + ' / max 10 ms, custo por personagem, time() devolve o valor e preserva this');
}

/* B) instrument/uninstrument: embrulha funções reais, mede, restaura o original (idempotente), sem custo quando desligado */
{
  let calls = 0; const obj = { work(x) { calls++; return x * 2; } }, orig = obj.work;
  const P = CharPerf.instrument({ ik: [[obj, 'work']] }); assert(obj.work !== orig && obj.work.__perf, 'embrulhou'); assert.strictEqual(obj.work(4), 8); assert.strictEqual(calls, 1);
  assert.strictEqual(P.calls.ik.length, 1); CharPerf.instrument({ ik: [[obj, 'work']] }); assert(obj.work.__orig === orig, 'reinstrumentar não empilha embrulhos');
  CharPerf.uninstrument(); assert(obj.work === orig, 'restaurado'); CharPerf.uninstrument(); assert(CharPerf.profiler === null);
  ok('instrument/uninstrument: embrulha, mede, restaura o original; reinstrumentar não empilha');
}

/* C) LOD: com escala 1 as distâncias são as do jogo antes do P9; subsistemas degradam em ordem de custo; governador */
{
  CharPerf.reset(); CharPerf.setEnabled(true); CharPerf.frameBegin();
  const at = d => { const o = CharPerf.lod(d); return Object.assign({}, o); };
  const n10 = at(10), n27 = at(27), n40 = at(40), n80 = at(80), n130 = at(130), n200 = at(200);
  assert(n10.visible && n10.mesh === 1 && n10.interval === 0 && n10.ik && n10.plant && n10.pose && n10.shadow, 'perto = tudo');
  assert(n27.mesh === 2 && n27.interval === 0 && !n27.ik && n27.plant && n27.pose, '27 m: sem foot IK, mesh baixo, anima todo quadro (como antes: < 28 m)');
  near(n40.interval, 1 / 30, 1e-12, '40 m 30 Hz'); assert(n40.pose && n40.plant && !n40.ik, '40 m mantém olhar e assentar'); assert(!n80.pose && n80.plant && near(n80.interval, 1 / 15, 1e-12, '80 m 15 Hz') === undefined, '80 m sem pedPose, ainda assenta');
  assert(!n130.plant && n130.interval === 1 / 8 && n130.visible && !n200.visible, '130 m 8 Hz sem contato; 200 m invisível');
  ok('LOD por subsistema com escala 1 = distâncias de antes do P9 (IK 24, mesh 24, pose 60, plant 90, anim 28/65/115, visível 175)');
  /* teto de foot IK por quadro: ikCap */
  CharPerf.frameBegin(); let ik = 0; for (let i = 0; i < CharPerf.BUDGET.ikCap + 25; i++) if (CharPerf.lod(5).ik) ik++; assert.strictEqual(ik, CharPerf.BUDGET.ikCap); assert(CharPerf.gov.ikSkipped >= 25);
  ok('teto de foot IK por quadro = BUDGET.ikCap (' + CharPerf.BUDGET.ikCap + ', derivado da medição); o excedente cai para o LOD sem IK');
  /* governador: acima do orçamento a escala cai e as distâncias encolhem; abaixo volta a 1; desligado = 1 */
  const B = CharPerf.BUDGET.ms; CharPerf.reset(); let s = 1; for (let i = 0; i < 600; i++) s = CharPerf.govern(B * 2, 1 / 60);
  assert(s < 0.8 && s >= CharPerf.S_MIN, 'escala caiu: ' + s); const sLow = s; CharPerf.frameBegin(); const far = CharPerf.lod(20 * 1); assert(far.ik === (20 < CharPerf.LOD.ik * s), 'IK encolhe com a escala'); assert(CharPerf.lod(20).ik === false || s > 0.84);
  for (let i = 0; i < 6000; i++) s = CharPerf.govern(B * 0.3, 1 / 60); near(s, 1, 1e-9, 'recupera até 1');
  for (let i = 0; i < 6000; i++) s = CharPerf.govern(B * 100, 1 / 60); near(s, CharPerf.S_MIN, 1e-9, 'piso S_MIN'); CharPerf.setEnabled(false); assert.strictEqual(CharPerf.scale, 1, 'desligado = escala 1'); CharPerf.setEnabled(true); CharPerf.reset();
  ok('governador: custo 2x o orçamento derruba a escala (0,45 min), custo baixo devolve a 1 (histerese 85%), desligado = 1; escala mínima de 600 quadros: ' + sLow.toFixed(3));
}

/* D) orçamento derivado == baseline medida (nenhum número solto): derive(baseline) bate com BUDGET */
{
  const bl = JSON.parse(fs.readFileSync(path.join(__dirname, 'char-baseline.json'), 'utf8'));
  assert.strictEqual(bl.format, 'neon-char-baseline'); const d = CharPerf.derive({ frameMs: bl.frameMs, perNpc: bl.perNpcMs });
  near(d.ms, CharPerf.BUDGET.ms, 0.1, 'BUDGET.ms vem de derive(baseline)'); assert(Math.min(60, d.ikCap) === CharPerf.BUDGET.ikCap, 'ikCap vem de derive(baseline) (' + d.ikCap + ')');
  const n30 = bl.runs.N30, n100 = bl.runs.N100, far = bl.runs.N30_far;
  assert(n30.loop.p95 <= d.ms && n100.loop.mean <= d.ms * 1.0 && far.loop.mean < n30.loop.mean * 0.7, 'baseline coerente com o orçamento: N30 p95 ' + n30.loop.p95 + ' / N100 média ' + n100.loop.mean + ' <= ' + d.ms.toFixed(2) + '; LOD longe ' + far.loop.mean + ' < 0,7 x ' + n30.loop.mean);
  ok('orçamento medido: ' + d.ms.toFixed(2) + ' ms (25% do quadro de 16,7 ms) cabe ~' + d.fullNpcs + ' NPCs em LOD cheio (' + (d.perNpcFull * 1000).toFixed(0) + ' us cada); N30 p95 ' + n30.loop.p95 + ' ms, N100 média ' + n100.loop.mean + ' ms, 30 NPCs longe ' + far.loop.mean + ' ms (LOD economiza ' + Math.round((1 - far.loop.mean / n30.loop.mean) * 100) + '%)');
}

/* E) timestep fixo + interpolação visual: impulso entregue UMA vez, invariância 30/60/120/144, descarte de espiral da morte, alpha */
{
  const sim = (hz, dur, imp) => {                                        // massa com atrito: input constante + 1 impulso em t = 0,5 s; render a 'hz'
    const S = CharPerf.stepper(120), st = { x: 0, v: 0 }, hist = [], dt = 1 / hz; let t = 0, delivered = 0, prev = { x: 0 }, cur = { x: 0 }, maxMulti = 0;
    for (let f = 0; f < Math.round(dur * hz); f++) {
      t += dt; if (imp && t >= 0.5 && !sim.done) { S.impulse(3); sim.done = true; }
      const r = S.advance(dt, (h, k, imps) => { prev = { x: st.x }; for (const j of imps) { st.v += j; delivered++; } st.v += (2 - 1.5 * st.v) * h; st.x += st.v * h; cur = { x: st.x }; });
      maxMulti = Math.max(maxMulti, r.steps); hist.push(CharPerf.interp([prev.x], [cur.x], r.alpha)[0]);
    }
    sim.done = false; return { x: st.x, v: st.v, delivered, S, maxMulti, hist };
  };
  const ref = sim(120, 2, true); assert.strictEqual(ref.delivered, 1, 'impulso 1x');
  let worst = 0; for (const hz of [30, 60, 144, 240, 20]) { const r = sim(hz, 2, true); assert.strictEqual(r.delivered, 1, 'impulso entregue exatamente 1x a ' + hz + ' Hz (' + r.delivered + ')'); worst = Math.max(worst, Math.abs(r.x - ref.x)); }
  assert(worst < 0.02, 'invariância de posição ' + worst); const r30 = sim(30, 1, true); assert(r30.maxMulti >= 4, 'quadro de 30 Hz roda 4 sub-passos a 120 Hz (' + r30.maxMulti + ')');
  ok('timestep fixo 120 Hz: impulso entregue exatamente 1x mesmo com ' + r30.maxMulti + ' sub-passos no quadro; posição final a 20/30/60/144/240 Hz difere ' + (worst * 100).toFixed(2) + ' cm do render a 120 Hz (jitter de quantização do último passo)');
  const S = CharPerf.stepper(60, { maxSub: 4 }); let n = 0; const r = S.advance(0.2, () => n++); assert.strictEqual(n, 4); assert(S.dropped >= 8 && r.alpha === 0, 'espiral da morte descartada (' + S.dropped + ')');
  const S2 = CharPerf.stepper(100); const a1 = S2.advance(0.025, () => { }); near(a1.alpha, 0.5, 1e-9, 'alpha = sobra/h'); assert.strictEqual(a1.steps, 2);
  near(CharPerf.interpAngle(3.0, -3.0, 0.5), Math.PI, 0.2, 'interpAngle pelo caminho curto'); assert(Math.abs(CharPerf.interpAngle(3.0, -3.0, 0.5) - Math.PI) < 0.2 || Math.abs(CharPerf.interpAngle(3.0, -3.0, 0.5) + Math.PI) < 0.2);
  let mono = true; for (let i = 1; i < ref.hist.length; i++) if (ref.hist[i] < ref.hist[i - 1] - 1e-9) mono = false; assert(mono, 'posição interpolada monotônica (sem tremor visual)');
  ok('estepador: espiral da morte limitada (' + S.dropped + ' passos descartados), alpha = sobra/h, interpolação de ângulo pelo caminho curto, posição visual monotônica');
}

/* F) critérios de aceitação: 'n/d' nunca conta como aprovado; falha reprova */
{
  const good = { rootOwnerViolations: 0, nonFinite: 0, inputLatencyTicks: 1, footDriftP95: 0.001, footClearP95: 0, kneeFlips: 0, handErrP95: 0.0009, orphans: 0, fpsInvarianceM: 0.014, replayIdentical: true, ragdollOk: true, cpuP95Ms: 2.2, cpuP99Ms: 2.6 };
  const r = CharPerf.accept(good); assert(r.ok && r.fail === 0 && r.nd === 0 && r.pass === CharPerf.CRITERIA.length, 'tudo medido e dentro');
  const bad = CharPerf.accept(Object.assign({}, good, { footDriftP95: 0.035, cpuP95Ms: 9 })); assert(!bad.ok && bad.fail === 2 && bad.items.filter(i => i.status === 'FALHA').map(i => i.id).join() === 'foot-drift,cpu-p95');
  const nd = CharPerf.accept({ rootOwnerViolations: 0 }); assert(nd.ok && nd.pass === 1 && nd.nd === CharPerf.CRITERIA.length - 1, 'n/d não aprova'); assert(!CharPerf.accept({}).ok, 'nada medido não é aprovado');
  ok('critérios de aceitação: ' + CharPerf.CRITERIA.length + ' itens do plano; n/d nunca vira aprovado; reprova nomeia o critério');
}
console.log('\nTodos os testes de perf/LOD passaram.');
