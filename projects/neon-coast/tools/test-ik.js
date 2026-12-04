// Testes do IK procedural de personagem (sem jogo e sem assets/): node tools/test-ik.js   (npm run test:ik)
//   A) Two Bone IK analítico (js/entities/foot-ik.js, NeonIK.twoBone): alcança alvo alcançável com erro < 1 mm, não estica além dos ossos, respeita o polo;
//   B) Foot Lock (apoio fixo no mundo, deriva < 1 cm) com a velocidade do corpo diferente da do clipe, e perna sempre alcançando o alvo;
//   C) pelve em degrau de 20 cm, rampa suave do STEP_UP, plataforma móvel (contato em coordenadas locais), independência de FPS (30/60/144);
//   D) Look At (limites por osso, soma, mola sem ultrapassar, FPS), Hand IK (peso/prioridade);
//   E) cola com ossos THREE (esqueleto sintético): pé no alvo sem esticar osso, pelve, inclinação em rampa, olhar, mão e prioridade.
'use strict';
const assert = require('assert');
globalThis.THREE = require('three');
const { NeonIK, NeonFootIK } = require('../js/entities/foot-ik.js');
const { NeonLookIK } = require('../js/entities/look-ik.js');
const { NeonHandIK, NeonCharIK } = require('../js/entities/hand-ik.js');
const T = THREE, V = NeonIK.vec;
const ok = m => console.log('ok: ' + m);
let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

/* ---------- A) Two Bone IK ---------- */
{
  const L1 = 0.46, L2 = 0.48, Lmax = L1 + L2, root = [0.1, 0.9, 0.2], mid0 = [0.1, 0.5, 0.45], tip0 = [0.1, 0.1, 0.2];
  const len1 = V.dist(root, mid0), len2 = V.dist(mid0, tip0);
  let worst = 0, n = 0;
  for (let i = 0; i < 4000; i++) {
    const dir = V.norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]), d = 0.05 + rnd() * (0.99 * Lmax - 0.05 - 0.02) + 0.02, tgt = V.add(root, V.mul(dir, d));
    if (d < Math.abs(len1 - len2) + 0.02) continue;
    const r = NeonIK.twoBone(root, mid0, tip0, tgt, [0, 0, 1]);
    worst = Math.max(worst, V.dist(r.tip, tgt)); n++;
    assert(Math.abs(V.dist(root, r.mid) - len1) < 1e-9 && Math.abs(V.dist(r.mid, r.tip) - len2) < 1e-9, 'comprimento dos ossos preservado');
  }
  assert(n > 3000 && worst < 1e-3, 'erro de alcance ' + worst); ok('two-bone alcança alvos alcançáveis (' + n + ' alvos, erro máx ' + (worst * 1000).toFixed(4) + ' mm)');
  const exact = NeonIK.twoBone(root, mid0, tip0, V.add(root, [0, -0.9 * Lmax, 0]), [0, 0, 1], { soft: 0 }); assert(exact.err < 1e-9); ok('two-bone exato com soft=0');
  let maxRatio = 0;
  for (const far of [1.0, 1.05, 1.5, 3, 10]) {
    const dir = V.norm([0.3, -0.8, 0.2]), tgt = V.add(root, V.mul(dir, far * Lmax)), r = NeonIK.twoBone(root, mid0, tip0, tgt, [0, 0, 1]);
    const dd = V.dist(root, r.tip); maxRatio = Math.max(maxRatio, dd / (len1 + len2)); assert(dd < len1 + len2 - 1e-6 || Math.abs(dd - (len1 + len2)) < 1e-6, 'não passa do comprimento');
    assert(Math.abs(V.dist(root, r.mid) - len1) < 1e-9 && Math.abs(V.dist(r.mid, r.tip) - len2) < 1e-9, 'ossos intactos fora de alcance');
    const cross = V.norm(V.sub(r.tip, root)), want = V.norm(V.sub(tgt, root)); assert(V.dot(cross, want) > 0.999999, 'aponta para o alvo'); assert(r.clamped);
  }
  assert(maxRatio <= 1 + 1e-9); ok('two-bone não estica além dos ossos (alvos até 10x o alcance; razão máx ' + maxRatio.toFixed(5) + ')');
  { // polo: o joelho fica do lado do polo
    const r1 = NeonIK.twoBone(root, mid0, tip0, [0.1, 0.1, 0.2], [0, 0, 1]), r2 = NeonIK.twoBone(root, mid0, tip0, [0.1, 0.1, 0.2], [0, 0, -1]);
    assert(r1.mid[2] > root[2] + 0.05 && r2.mid[2] < root[2] - 0.05, 'polo'); ok('two-bone respeita o polo (joelho/cotovelo)');
  }
  { // continuidade perto da extensão total (sem estalo): o ângulo do joelho varia pouco por mm
    let jump = 0, prev = null; for (let d = 0.85 * Lmax; d <= 1.02 * Lmax; d += 0.0005) { const r = NeonIK.twoBone(root, mid0, tip0, V.add(root, [0, -d, 0]), [0, 0, 1]); if (prev) jump = Math.max(jump, V.dist(prev, r.mid)); prev = r.mid; }
    assert(jump < 0.01, 'salto do joelho ' + jump); ok('two-bone contínuo na extensão máxima (salto máx do joelho ' + (jump * 1000).toFixed(2) + ' mm por 0,5 mm)');
  }
}

/* ---------- B) Foot Lock ---------- */
const HIP_H = 0.94, ANKLE = 0.10, LEG1 = 0.46, LEG2 = 0.48, HIP_X = 0.1;
const flatG = () => 0;
/* gerador de marcha: o ator anda a v, o clipe tem velocidade natural vc; devolve a posição animada do tornozelo no mundo */
function gait(t, v, vc, i, T0 = 0.9, stanceF = 0.6) {
  const S = vc * stanceF * T0, ph = ((t / T0 + (i ? 0.5 : 0)) % 1 + 1) % 1; let z, y = ANKLE;
  if (ph < stanceF) z = S / 2 - S * ph / stanceF; else { const u = (ph - stanceF) / (1 - stanceF); z = -S / 2 + S * u; y = ANKLE + 0.12 * Math.sin(Math.PI * u); }
  return [i ? -HIP_X : HIP_X, y, v * t + z];
}
/* simula e devolve métricas: segmentos de apoio (deriva), erro do solver (perna com comprimentos fixos) */
function simulate(opt) {
  const rig = NeonIK.createFootRig(), dt = opt.dt, secs = opt.secs, segs = [[], []], cur = [null, null], solverErr = [];
  let pelvisLog = [], unreachable = 0, t = 0, steps = Math.round(secs / dt);
  const state = { pelvis: 0 };
  for (let k = 0; k < steps; k++) {
    t = k * dt; const gz = opt.v * t, feet = [gait(t, opt.v, opt.vc, 0), gait(t, opt.v, opt.vc, 1)], gy = opt.gy ? opt.gy(t) : 0;
    const hips = [[HIP_X, HIP_H + gy, gz], [-HIP_X, HIP_H + gy, gz]], out = NeonIK.stepFootRig(rig, dt, { enabled: true, gy, ankleH: ANKLE, ground: opt.ground || flatG, feet, platform: opt.platform ? opt.platform(t) : null, hips, legMax: LEG1 + LEG2 });
    for (let i = 0; i < 2; i++) {
      const o = out.feet[i], hip = [i ? -HIP_X : HIP_X, HIP_H + out.pelvis + gy, gz];
      const knee0 = [hip[0], hip[1] - 0.42, hip[2] + 0.2], r = NeonIK.twoBone(hip, knee0, V.add(hip, [0, -0.84, 0]), o.target, [0, 0, 1], { L1: LEG1, L2: LEG2 });
      if (V.dist(hip, o.target) < 0.99 * (LEG1 + LEG2)) solverErr.push(r.err); else unreachable++;
      if (o.locked && o.lockW >= 0.999) { const p = opt.platform ? NeonIK.platToLocal(opt.platform(t), o.target) : o.target; if (!cur[i]) { cur[i] = { first: p, max: 0 }; segs[i].push(cur[i]); } cur[i].max = Math.max(cur[i].max, Math.hypot(p[0] - cur[i].first[0], p[2] - cur[i].first[2])); }   // deriva horizontal (o calcanhar pode subir antes de soltar)
      else cur[i] = null;
    }
    pelvisLog.push(out.pelvis); state.last = out;
  }
  return { segs, solverErr, pelvisLog, rig, unreachable, frames: steps * 2 };
}
{
  for (const [v, vc, name] of [[1.4, 1.4, 'velocidade igual à do clipe'], [1.6, 1.4, 'corpo 14% mais rápido que o clipe'], [1.2, 1.4, 'corpo 14% mais lento que o clipe']]) {
    const r = simulate({ dt: 1 / 60, secs: 8, v, vc });
    const all = r.segs[0].concat(r.segs[1]); assert(all.length >= 8, 'apoios travados: ' + all.length);
    const worst = Math.max(...all.map(s => s.max)); assert(worst < 0.01, name + ': deriva ' + worst);
    const se = Math.max(...r.solverErr); assert(se < 1e-3, 'solver deixou o pé ' + se + ' m do alvo');
    assert(r.unreachable / r.frames < 0.02, 'alvos fora de alcance: ' + r.unreachable); ok('foot lock, ' + name + ': ' + all.length + ' apoios, deriva horizontal máx ' + (worst * 1000).toFixed(2) + ' mm, erro do solver ' + (se * 1000).toFixed(3) + ' mm, ' + (100 * r.unreachable / r.frames).toFixed(1) + '% dos quadros com alvo no limite da perna');
  }
  // sem lock o pé deslizaria: com o corpo 14% mais rápido o pé animado anda ~0,07 m/s sobre o chão durante o apoio (referência do que o lock corrige)
  const slide = 1.6 - 1.4; assert(slide * 0.54 > 0.05); ok('referência: sem lock o pé deslizaria ' + (slide * 0.54 * 100).toFixed(0) + ' cm por apoio');
}

/* ---------- C) pelve, degrau, plataforma, FPS ---------- */
const STEP = (x, z) => z < 0.05 ? -0.2 : 0;       // degrau de 20 cm (lado z < 0.05 é mais baixo)
function stand(dt, secs, ground, gyFn, feetFn) {
  const rig = NeonIK.createFootRig(), log = []; let out;
  for (let k = 0; k < Math.round(secs / dt); k++) {
    const gy = gyFn ? gyFn(k * dt) : 0; out = NeonIK.stepFootRig(rig, dt, { enabled: true, gy, ankleH: ANKLE, ground, feet: feetFn ? feetFn(k * dt, gy) : [[HIP_X, gy + ANKLE, -0.1], [-HIP_X, gy + ANKLE, 0.3]] });
    log.push({ t: (k + 1) * dt, p: out.pelvis, l: out.feet[0].target.slice(), r: out.feet[1].target.slice(), need: [out.feet[0].need, out.feet[1].need] });
  }
  return { out, log, rig };
}
{
  const s = stand(1 / 60, 1.5, STEP);
  const last = s.log[s.log.length - 1]; assert(Math.abs(last.p + 0.2) < 0.003, 'pelve no degrau ' + last.p);
  assert(Math.abs(last.l[1] - (-0.2 + ANKLE)) < 1e-3 && Math.abs(last.r[1] - ANKLE) < 1e-3, 'pés no chão de cada nível');
  let mono = true, over = false; for (let i = 1; i < s.log.length; i++) { if (s.log[i].p > s.log[i - 1].p + 1e-9) mono = false; if (s.log[i].p < -0.2 - 1e-6) over = true; }
  assert(mono && !over, 'pelve desce monotonicamente, sem ultrapassar');
  const t95 = s.log.find(e => e.p < -0.19).t; assert(t95 < 0.35, 'pelve atingiu 95% em ' + t95);
  // sem a pelve o pé baixo não alcançaria (perna quase esticada): a pelve é o que torna o degrau possível
  const hip = [HIP_X, HIP_H, -0.1], noPelvis = NeonIK.twoBone(hip, [hip[0], hip[1] - 0.42, hip[2] + 0.2], V.add(hip, [0, -0.84, 0]), last.l, [0, 0, 1], { L1: LEG1, L2: LEG2 }); assert(noPelvis.err > 0.02, 'sem pelve o pé baixo não alcança');
  const hip2 = [HIP_X, HIP_H + last.p, -0.1], withP = NeonIK.twoBone(hip2, [hip2[0], hip2[1] - 0.42, hip2[2] + 0.2], V.add(hip2, [0, -0.84, 0]), last.l, [0, 0, 1], { L1: LEG1, L2: LEG2 }); assert(withP.err < 1e-3);
  ok('pelve em degrau de 20 cm: ' + (last.p * 100).toFixed(1) + ' cm, 95% em ' + t95.toFixed(3) + ' s, sem ultrapassar; pé baixo alcança o chão (sem a pelve faltariam ' + (noPelvis.err * 100).toFixed(1) + ' cm)');
}
{ // inclinação do pé: normal da rampa limitada
  const slope = (x, z) => 0.268 * z, n0 = NeonIK.normalAt(slope, 0, 0);
  assert(Math.abs(Math.acos(n0[1]) - Math.atan(0.268)) < 1e-3); const lim = NeonIK.limitTilt(n0, 0.1); assert(Math.abs(Math.acos(lim[1]) - 0.1) < 1e-6); assert(NeonIK.limitTilt(n0, 1) === n0);
  const s = stand(1 / 60, 0.5, slope, null, () => [[HIP_X, 0.268 * -0.1 + ANKLE, -0.1], [-HIP_X, 0.268 * 0.3 + ANKLE, 0.3]]);
  assert(Math.abs(Math.acos(s.out.feet[0].n[1]) - Math.atan(0.268)) < 1e-3 && s.out.feet[0].tiltW > 0.99); ok('normal da rampa 15 graus e limite de inclinação do pé');
}
{ // STEP_UP: o corpo (gy) sobe 0,3 m de uma vez; os pés seguem presos ao chão baixo -> a altura ABSOLUTA do corpo (gy + pelve) varia como rampa, sem salto
  const dt = 1 / 60; let G = 0; const gyF = t => t < 0.3 ? 0 : 0.3, gnd = () => G, rig = NeonIK.createFootRig(); let prev = null, maxStep = 0;
  for (let k = 0; k < 60; k++) { const t = k * dt, gy = gyF(t); G = gy; const out = NeonIK.stepFootRig(rig, dt, { enabled: true, gy, ankleH: ANKLE, ground: gnd, feet: [[HIP_X, gy + ANKLE, -0.1], [-HIP_X, gy + ANKLE, 0.3]] }); const abs = gy + out.pelvis; if (prev !== null) maxStep = Math.max(maxStep, Math.abs(abs - prev)); prev = abs; }
  assert(maxStep < 0.02, 'salto da altura do corpo ' + maxStep); ok('degrau de altura do corpo (STEP_UP 0,3 m) suavizado: variação máx da altura absoluta ' + (maxStep * 100).toFixed(2) + ' cm por quadro');
}
{ // plataforma móvel: apoio em coordenadas locais (veículo andando e girando)
  const pf = t => ({ id: 'caminhao', pos: [4 * t, 0.5, 0], yaw: 0.5 * t });
  const feetOn = (t, gy) => { const p = pf(t), drift = 0.03 * t; return [NeonIK.platToWorld(p, [HIP_X, ANKLE, 0.1 + drift]), NeonIK.platToWorld(p, [-HIP_X, ANKLE, 0.3 + drift])]; };
  const dt = 1 / 60, rig = NeonIK.createFootRig(); let lockedFrames = 0, total = 0, worst = 0; const first = [null, null];
  for (let k = 0; k < 360; k++) {
    const t = k * dt, p = pf(t), feet = feetOn(t), out = NeonIK.stepFootRig(rig, dt, { enabled: true, gy: p.pos[1], ankleH: ANKLE, ground: flatG, feet, platform: p });
    if (k > 20) for (let i = 0; i < 2; i++) { total++; if (out.feet[i].locked && out.feet[i].lockW > 0.999) { lockedFrames++; const l = NeonIK.platToLocal(p, out.feet[i].target); if (!first[i]) first[i] = l; worst = Math.max(worst, Math.hypot(l[0] - first[i][0], l[2] - first[i][2])); } }
  }
  assert(lockedFrames / total > 0.95 && worst < 0.01, 'plataforma: travado ' + lockedFrames / total + ', deriva local ' + worst); ok('plataforma móvel (4 m/s, girando): contato travado em coordenadas locais, deriva local ' + (worst * 1000).toFixed(2) + ' mm');
}
{ // independência de FPS: degrau (pelve) e marcha (deriva) em 30/60/144 e com dt de 0,05
  const ref = stand(1 / 144, 1.2, STEP).log, at = (log, t) => log.reduce((b, e) => Math.abs(e.t - t) < Math.abs(b.t - t) ? e : b);
  for (const fps of [30, 60, 144]) {
    const s = stand(1 / fps, 1.2, STEP).log;
    for (const [t, tol] of [[0.15, 0.012], [0.3, 0.006], [0.6, 0.003], [1.2, 0.002]]) { const d = Math.abs(at(s, t).p - at(ref, t).p); assert(d < tol, fps + ' fps, t=' + t + ' dif ' + d); }
    const g = simulate({ dt: 1 / fps, secs: 6, v: 1.6, vc: 1.4 }), all = g.segs[0].concat(g.segs[1]), w = Math.max(...all.map(x => x.max));
    assert(all.length >= 6 && w < 0.01 && Math.max(...g.solverErr) < 1e-3, fps + ' fps marcha');
  }
  const g = simulate({ dt: 0.05, secs: 5, v: 1.4, vc: 1.4 }); assert(g.pelvisLog.every(Number.isFinite) && Math.max(...g.solverErr) < 1e-3); ok('independente de FPS: pelve no degrau igual em 30/60/144 (tolerâncias de 12 a 2 mm) e deriva do lock < 1 cm; dt 0,05 sem NaN');
}
{ // entra/sai com suavidade: peso geral vai a 0 (no ar/veículo) sem salto e libera o rig
  const rig = NeonIK.createFootRig(), dt = 1 / 60; let prev = null, maxJump = 0, out;
  for (let k = 0; k < 240; k++) { const en = k < 90 || k >= 150 ? (k < 90) : false; out = NeonIK.stepFootRig(rig, dt, { enabled: en, gy: 0, ankleH: ANKLE, ground: STEP, feet: [[HIP_X, ANKLE, -0.1], [-HIP_X, ANKLE, 0.3]] }); if (out.active) { if (prev !== null) maxJump = Math.max(maxJump, Math.abs(out.pelvis - prev)); prev = out.pelvis; } else prev = null; }
  assert(!out.active && maxJump < 0.035, 'salto ' + maxJump); ok('peso do IK entra/sai suavemente (salto máx da pelve ' + (maxJump * 100).toFixed(2) + ' cm/quadro) e desliga limpo');
}

/* ---------- D) Look At e Hand IK ---------- */
{
  const dist = NeonLookIK.distribute, lim = NeonLookIK.LOOK_DEFAULTS.limit.yaw, sh = NeonLookIK.LOOK_DEFAULTS.share.yaw, o = [0, 0, 0, 0], sumL = lim.reduce((a, b) => a + b, 0);
  for (const tot of [0.1, 0.5, 1.0, 1.5, 2.0, sumL, sumL + 1, -0.7, -1.9]) {
    dist(tot, sh, lim, o); const s = o.reduce((a, b) => a + b, 0);
    assert(Math.abs(s - Math.sign(tot) * Math.min(Math.abs(tot), sumL)) < 1e-9, 'soma ' + tot); o.forEach((x, i) => assert(Math.abs(x) <= lim[i] + 1e-9 && (x === 0 || Math.sign(x) === Math.sign(tot)), 'limite do osso ' + i));
  }
  ok('look: distribuição entre ossos respeita limites por osso e a soma (satura no limite total)');
  const run = (fps, tgt, secs) => { const L = NeonLookIK.createLook(), dt = 1 / fps, log = []; let out; for (let k = 0; k < Math.round(secs * fps); k++) { out = NeonLookIK.stepLook(L, dt, { enabled: true, yaw: tgt, pitch: 0.2, spine: true }); log.push({ t: (k + 1) * dt, y: out.totalYaw }); } return { log, out }; };
  const a = run(144, 1.0, 2), b = run(60, 1.0, 2), c = run(30, 1.0, 2);
  const at = (log, t) => log.reduce((m, e) => Math.abs(e.t - t) < Math.abs(m.t - t) ? e : m);
  for (const t of [0.1, 0.3, 0.8]) { const d1 = Math.abs(at(a.log, t).y - at(b.log, t).y), d2 = Math.abs(at(a.log, t).y - at(c.log, t).y); assert(d1 < 0.02 && d2 < 0.04, 'FPS look t=' + t + ' ' + d1 + ' ' + d2); }
  let over = false; for (const e of a.log) if (e.y > 1.0 * NeonLookIK.createLook().w + 1.0001) over = true; // peso sobe até 1; o alvo é 1.0
  assert(!over && Math.abs(a.log[a.log.length - 1].y - 1.0) < 1e-3); ok('look: mola sem ultrapassar o alvo, converge a 1,0 rad e é igual em 30/60/144 fps');
  const back = run(60, 3.1, 1.5); assert(Math.abs(back.out.totalYaw) < 0.3, 'alvo atrás volta ao neutro'); const side = run(60, 5, 0) ; ok('look: alvo nas costas volta ao neutro (sem torcer para o lado errado)');
  const L = NeonLookIK.createLook(); let o2; for (let k = 0; k < 120; k++) o2 = NeonLookIK.stepLook(L, 1 / 60, { enabled: true, yaw: 1.2, pitch: 0, spine: false }); assert(Math.abs(o2.yaw[0]) + Math.abs(o2.yaw[1]) < 0.02 && o2.totalYaw > 1.1, 'coluna travada: pescoço/cabeça assumem'); ok('look: com coluna travada (arma) pescoço e cabeça assumem o giro');
}
{
  assert.strictEqual(NeonHandIK.targetWeight({ active: true, weight: 0.8 }, false, false), 0.8);
  assert.strictEqual(NeonHandIK.targetWeight({ active: true, weight: 1 }, true, false), 0); assert.strictEqual(NeonHandIK.targetWeight({ active: true, weight: 1 }, false, true), 0); assert.strictEqual(NeonHandIK.targetWeight({ active: false, weight: 1 }, false, false), 0);
  ok('hand ik: peso efetivo 0 quando a mão está ocupada (arma/assento), desligada ou liberada');
}

/* ---------- E) cola com ossos THREE (esqueleto sintético) ---------- */
function makeActor() {
  const names = ['root', 'pelvis', 'spine', 'spine1', 'neck', 'head', 'lupperarm', 'lforearm', 'lhand', 'rupperarm', 'rforearm', 'rhand', 'lthigh', 'lcalf', 'lfoot', 'ltoe', 'rthigh', 'rcalf', 'rfoot', 'rtoe'];
  const rest = { root: [null, 0, 0, 0], pelvis: ['root', 0, HIP_H, 0], spine: ['pelvis', 0, 0.15, 0], spine1: ['spine', 0, 0.2, 0], neck: ['spine1', 0, 0.25, 0], head: ['neck', 0, 0.1, 0],
    lupperarm: ['spine1', 0.2, 0.2, 0], lforearm: ['lupperarm', 0, -0.28, 0.02], lhand: ['lforearm', 0, -0.27, -0.02], rupperarm: ['spine1', -0.2, 0.2, 0], rforearm: ['rupperarm', 0, -0.28, 0.02], rhand: ['rforearm', 0, -0.27, -0.02],
    lthigh: ['pelvis', HIP_X, 0, 0], lcalf: ['lthigh', 0, -0.42, 0.2], lfoot: ['lcalf', 0, -0.42, -0.2], ltoe: ['lfoot', 0, -0.05, 0.15], rthigh: ['pelvis', -HIP_X, 0, 0], rcalf: ['rthigh', 0, -0.42, 0.2], rfoot: ['rcalf', 0, -0.42, -0.2], rtoe: ['rfoot', 0, -0.05, 0.15] };
  const group = new T.Group(), bones = [], index = {}; names.forEach((n, i) => { const b = new T.Bone(); b.name = n; b.position.set(rest[n][1], rest[n][2], rest[n][3]); bones.push(b); index[n] = i; if (rest[n][0]) bones[index[rest[n][0]]].add(b); });
  group.add(bones[0]); group.updateMatrixWorld(true);
  const info = bones.map(b => ({ name: b.name, inverse: new T.Matrix4().copy(b.matrixWorld).invert().toArray() }));
  const a = { group, bones, index, info, type: { man: { minY: 0 } }, footOffset: 0, restQ: bones.map(b => b.quaternion.clone()) };
  a.resetPose = () => { bones.forEach((b, i) => { b.quaternion.copy(a.restQ[i]); b.position.set(rest[b.name][1], rest[b.name][2], rest[b.name][3]); }); };
  return a;
}
const wp = b => new T.Vector3().setFromMatrixPosition(b.matrixWorld);
{
  globalThis.plantActor = (a, g) => { a.group.position.y = g + a.footOffset; a.group.updateMatrixWorld(true); return 0; };
  const a = makeActor(); assert(Math.abs(NeonFootIK.ankleHeight(a) - 0) < 1, 'ankleH'); const ah = NeonFootIK.ankleHeight(a);
  const lens = () => ['lcalf', 'lfoot', 'rcalf', 'rfoot'].map(n => wp(a.bones[a.index[n]]).distanceTo(wp(a.bones[a.index[n].valueOf() - 1])));
  const L0 = lens(), dt = 1 / 60; let lastRes;
  const ground = (x, z) => z < 0.05 ? -0.2 : 0; globalThis.carGroundHeight = ground;
  a.group.position.set(0, 0, 0.1);
  for (let k = 0; k < 120; k++) {                                                    // parado na borda do degrau (corpo no lado alto, pé esquerdo no baixo)
    a.resetPose(); a.group.position.set(0, 0, 0.1); a.group.updateMatrixWorld(true);
    // o ator está em z=0.1: pé esquerdo em z=0.1, direito idem; empurramos o esquerdo para trás via pose (anima-se o pé esquerdo mais atrás)
    const lt = a.bones[a.index.lthigh]; lt.rotation.x = 0.25; a.group.updateMatrixWorld(true);
    lastRes = NeonCharIK.player(a, { dt, groundY: 0, feet: true, lookOn: false, busy: {} }); assert(lastRes.plant);
  }
  const lf = wp(a.bones[a.index.lfoot]), rf = wp(a.bones[a.index.rfoot]), gL = ground(lf.x, lf.z), gR = ground(rf.x, rf.z);
  assert(Math.abs(lf.y - ah * 1 - gL) < 2e-3 && Math.abs(rf.y - ah - gR) < 2e-3, 'pés no chão: ' + (lf.y - ah - gL) + ' ' + (rf.y - ah - gR));
  const L1 = lens(); L0.forEach((l, i) => assert(Math.abs(l - L1[i]) < 1e-5, 'osso esticou ' + i));
  assert(a.group.position.y < -0.01, 'pelve (grupo) desceu ' + a.group.position.y); ok('glue THREE: pés nos níveis do degrau (erro < 2 mm), ossos sem esticar, pelve desceu ' + (a.group.position.y * 100).toFixed(1) + ' cm');
  delete globalThis.carGroundHeight;
  // sem habilitar: não assume nada e o rig fica em repouso
  const b = makeActor(); const r0 = NeonCharIK.player(b, { dt, groundY: 0, feet: false, lookOn: false }); assert(!r0.plant && !r0.look); ok('glue: IK desligado não assume plantActor nem headLook');
}
{ // rampa: pé inclinado ao terreno (limite) e alcança o chão
  const a = makeActor(), slope = (x, z) => 0.268 * z; const prevCar = globalThis.carGroundHeight; globalThis.carGroundHeight = slope; const dt = 1 / 60;
  for (let k = 0; k < 90; k++) { a.resetPose(); a.group.position.set(0, 0, 0); a.group.updateMatrixWorld(true); NeonCharIK.player(a, { dt, groundY: 0, feet: true }); }
  const f = a.bones[a.index.lfoot], up = new T.Vector3(0, 1, 0).applyQuaternion(f.getWorldQuaternion(new T.Quaternion())), n = NeonIK.normalAt(slope, 0, 0);
  const ang = Math.acos(Math.min(1, up.dot(new T.Vector3(n[0], n[1], n[2])))); assert(ang < 0.01, 'sola paralela ao plano ' + ang); const p = wp(f); assert(Math.abs(p.y - NeonFootIK.ankleHeight(a) - slope(p.x, p.z)) < 3e-3);
  ok('glue THREE: sola do pé paralela à rampa de 15 graus (erro ' + ang.toFixed(4) + ' rad)'); globalThis.carGroundHeight = prevCar;
}
{ // olhar, mão e prioridade
  const a = makeActor(), dt = 1 / 60, head = a.bones[a.index.head], fwd = () => new T.Vector3(0, 0, 1).applyQuaternion(head.getWorldQuaternion(new T.Quaternion()));
  for (let k = 0; k < 150; k++) { a.resetPose(); a.group.updateMatrixWorld(true); NeonCharIK.player(a, { dt, groundY: 0, feet: false, lookOn: true, lookYaw: 0.8, lookPitch: 0, spine: true }); }
  let yaw = Math.atan2(fwd().x, fwd().z); assert(Math.abs(yaw - 0.8) < 0.02, 'cabeça ' + yaw);
  for (let k = 0; k < 150; k++) { a.resetPose(); a.group.updateMatrixWorld(true); NeonCharIK.player(a, { dt, groundY: 0, feet: false, lookOn: true, lookYaw: 3.0, lookPitch: 0, spine: true }); }
  yaw = Math.atan2(fwd().x, fwd().z); assert(Math.abs(yaw) < 0.2, 'alvo atrás: cabeça volta (' + yaw + ')');
  for (let k = 0; k < 150; k++) { a.resetPose(); a.group.updateMatrixWorld(true); NeonCharIK.player(a, { dt, groundY: 0, feet: false, lookOn: true, lookYaw: 0.8, lookPitch: 0, spine: false }); }
  const sp = a.bones[a.index.spine1].quaternion.angleTo(a.restQ[a.index.spine1]); assert(sp < 0.01, 'coluna travada ' + sp);
  ok('glue THREE: cabeça gira ao alvo (0,8 rad), alvo nas costas volta ao neutro, coluna fica parada com arma');
  const tgt = [-0.3, 1.2, 0.3], hand = a.bones[a.index.rhand];
  NeonHandIK.set(a, 'rhand', { pos: tgt, hint: [1, 0, 0] });
  const run = (busy, n) => { for (let k = 0; k < n; k++) { a.resetPose(); a.group.updateMatrixWorld(true); NeonCharIK.player(a, { dt, groundY: 0, feet: false, busy }); } return wp(hand); };
  let p = run({}, 120); assert(p.distanceTo(new T.Vector3(...tgt)) < 2e-3, 'mão no alvo ' + p.distanceTo(new T.Vector3(...tgt)));
  const lenA = wp(a.bones[a.index.rforearm]).distanceTo(wp(a.bones[a.index.rupperarm])); assert(Math.abs(lenA - 0.2811) < 5e-3, 'braço esticou ' + lenA);
  a.resetPose(); a.group.updateMatrixWorld(true); const home = wp(hand).clone();
  p = run({ rhand: true }, 120); assert(p.distanceTo(home) < 2e-3, 'mão ocupada (arma): IK sai e a pose do clipe vale ' + p.distanceTo(home));
  p = run({}, 120); assert(p.distanceTo(new T.Vector3(...tgt)) < 2e-3, 'alvo guardado volta quando a mão fica livre');
  NeonHandIK.clear(a, 'rhand', 0.05); p = run({}, 90); assert(p.distanceTo(home) < 2e-3 && !a._hik.rhand); ok('glue THREE: mão alcança o alvo (<2 mm) com polo, sai quando a mão está ocupada (arma/assento), volta livre e solta limpa');
  const far = [3, 1, 3]; NeonHandIK.set(a, 'lhand', { pos: far }); run({}, 120); const sh = wp(a.bones[a.index.lupperarm]), hd = wp(a.bones[a.index.lhand]); assert(sh.distanceTo(hd) <= 0.552, 'braço não estica além dos ossos: ' + sh.distanceTo(hd)); ok('glue THREE: alvo fora de alcance não estica o braço');
}

/* ---------- F) regressão "cavalinho": em pé parado a pose do clipe fica intacta (pernas retas, joelho p/ frente, sola no chão), IK idempotente ---------- */
/* esqueleto como o do jogo: info[i].local (matriz local do manifesto) e inverse de bind num espaço de esqueleto GIRADO (o Y dele é o eixo lateral: +x no pé esquerdo, -x no direito) */
function makeGtaLikeActor() {
  const a = makeActor(), R = new T.Matrix4().makeRotationZ(Math.PI / 2);      // x -> y: o "Y" do bind vira o lado do corpo
  a.group.updateMatrixWorld(true);
  a.info = a.bones.map((b, i) => ({ name: b.name, parent: b.parent && a.index[b.parent.name] !== undefined ? a.index[b.parent.name] : -1, local: b.matrix.toArray(), inverse: new T.Matrix4().copy(R).multiply(b.matrixWorld).invert().toArray() }));
  return a;
}
const angleAt = (a, t, c, f) => { const k = wp(a.bones[a.index[c]]), u = wp(a.bones[a.index[t]]).sub(k).normalize(), v = wp(a.bones[a.index[f]]).sub(k).normalize(); return Math.acos(Math.max(-1, Math.min(1, u.dot(v)))) * 180 / Math.PI; };
{
  const a = makeGtaLikeActor();
  assert(Math.abs(NeonFootIK.ankleHeight(a) - ANKLE) < 2e-3, 'ankleH com bind girado deve ser a altura real do tornozelo (' + NeonFootIK.ankleHeight(a) + ' vs ' + ANKLE + ')');
  ok('ankleHeight com inverso de bind em espaço girado (como o GTA) = altura real do pé (' + (NeonFootIK.ankleHeight(a) * 100).toFixed(1) + ' cm; antes: média de +x/-x = 0 -> teto 25 cm, pé 15 cm no ar)');
}
{
  globalThis.plantActor = (a, g) => { a.group.position.y = g + a.footOffset; a.group.updateMatrixWorld(true); return 0; };
  globalThis.carGroundHeight = () => 0;
  const a = makeGtaLikeActor(), dt = 1 / 60; a.resetPose(); a.group.position.set(0, 0, 0); a.group.updateMatrixWorld(true);
  const snap = () => { a.group.updateMatrixWorld(true); const o = {}; for (const n of ['lthigh', 'lcalf', 'lfoot', 'rthigh', 'rcalf', 'rfoot', 'pelvis']) o[n] = wp(a.bones[a.index[n]]).toArray(); o.kl = angleAt(a, 'lthigh', 'lcalf', 'lfoot'); o.kr = angleAt(a, 'rthigh', 'rcalf', 'rfoot'); return o; };
  const rest = snap(); let s10 = null, s200 = null;
  for (let k = 1; k <= 200; k++) { NeonCharIK.player(a, { dt, groundY: 0, feet: true, lookOn: false, busy: {} }); if (k === 10) s10 = snap(); if (k === 200) s200 = snap(); }   // sem resetPose: o IK roda sobre a própria saída, quadro a quadro
  let drift = 0; for (const n of Object.keys(rest)) if (Array.isArray(rest[n])) { drift = Math.max(drift, V.dist(s10[n], s200[n])); }
  assert(drift < 1e-3, 'IK acumulou entre o quadro 10 e o 200: ' + drift);
  let dRest = 0; for (const n of ['lthigh', 'lcalf', 'lfoot', 'rthigh', 'rcalf', 'rfoot', 'pelvis']) dRest = Math.max(dRest, V.dist(rest[n], s200[n]));
  assert(dRest < 5e-3, 'em pé parado a pose do clipe deve ficar intacta (desvio ' + dRest + ' m)');
  assert(Math.abs(s200.kl - rest.kl) < 1 && Math.abs(s200.kr - rest.kr) < 1, 'ângulo do joelho igual ao do clipe: ' + s200.kl + ' ' + s200.kr + ' vs ' + rest.kl);
  assert(Math.abs(wp(a.bones[a.index.lfoot]).y - ANKLE) < 0.01 && Math.abs(wp(a.bones[a.index.rfoot]).y - ANKLE) < 0.01, 'sola no chão (erro <= 1 cm)');
  const fwd = new T.Vector3(0, 0, 1);
  for (const [t, c, f, sign] of [['lthigh', 'lcalf', 'lfoot', 1], ['rthigh', 'rcalf', 'rfoot', -1]]) {
    const th = wp(a.bones[a.index[t]]), kn = wp(a.bones[a.index[c]]), fo = wp(a.bones[a.index[f]]), kv = kn.clone().sub(th.clone().add(fo).multiplyScalar(0.5));
    assert(kv.dot(fwd) > 0.02, 'joelho aponta para frente ' + kv.dot(fwd)); assert(kv.x * sign < 0.01, 'joelho não abre para o lado (cavalinho) ' + kv.x * sign);
  }
  assert(Math.abs(a._fik.pelvis) < 1e-3, 'pelve não desce em plano: ' + a._fik.pelvis);
  ok('em pé parado (esqueleto tipo GTA): pose do clipe intacta (desvio < 5 mm), joelho ' + s200.kl.toFixed(1) + ' graus = clipe ' + rest.kl.toFixed(1) + ', joelho p/ frente sem abrir, sola a ' + (Math.abs(wp(a.bones[a.index.lfoot]).y - ANKLE) * 1000).toFixed(1) + ' mm do chão, IK idempotente (deriva ' + (drift * 1000).toFixed(3) + ' mm em 190 quadros)');
  delete globalThis.carGroundHeight;
}
{ // meio-fio / degrau entre os pés: a pelve respeita o alcance das pernas (pé baixo alcança, perna alta dobra no máximo bendMax), nada de perna esticada pendurada nem agachar demais
  const run = (gyBody, ground, secs, P0, P1) => {
    const rig = NeonIK.createFootRig(); let out; const hips = [[HIP_X, gyBody + HIP_H, 0], [-HIP_X, gyBody + HIP_H, 0]];
    for (let k = 0; k < secs * 60; k++) out = NeonIK.stepFootRig(rig, 1 / 60, { enabled: true, gy: gyBody, ankleH: ANKLE, ground, feet: [P0, P1], hips, legMax: LEG1 + LEG2 });
    return { out, hips };
  };
  const reach = (r, i) => V.dist([r.hips[i][0], r.hips[i][1] + r.out.pelvis, r.hips[i][2]], r.out.feet[i].target);
  const curb = (x, z) => z < 0 ? 0 : 0.24;
  // corpo no lado alto (y 0,24), pé esquerdo no alto, direito no baixo
  let r = run(0.24, curb, 1.5, [HIP_X, 0.24 + ANKLE, 0.05], [-HIP_X, 0.24 + ANKLE, -0.05]);
  assert(reach(r, 0) <= 0.99 * (LEG1 + LEG2) && reach(r, 1) <= 0.99 * (LEG1 + LEG2) + 1e-6, 'alcance dos dois pés no meio-fio: ' + reach(r, 0) + ' ' + reach(r, 1));
  assert(Math.abs(r.out.feet[1].target[1] - ANKLE) < 1e-3 && Math.abs(r.out.feet[0].target[1] - (0.24 + ANKLE)) < 1e-3, 'cada pé no seu nível'); assert(r.out.pelvis >= -0.24 - 1e-3 && r.out.pelvis <= -0.1, 'pelve ' + r.out.pelvis);
  const p1 = r.out.pelvis;
  // corpo no lado baixo, pé direito subiu no meio-fio: antes a pelve subia 24 cm e o outro pé ficava pendurado fora de alcance
  r = run(0, curb, 1.5, [HIP_X, ANKLE, -0.05], [-HIP_X, 0.24 + ANKLE, 0.05]);
  const p2 = r.out.pelvis; assert(p2 <= 0.1 + 1e-3, 'pelve sobe só até a perna baixa esticar: ' + p2); assert(reach(r, 0) <= 0.99 * (LEG1 + LEG2) + 1e-6, 'pé baixo ainda alcança o chão (' + reach(r, 0) + ')');
  // desnível exagerado (50 cm): não agacha além de bendMax
  r = run(0.5, (x, z) => z < 0 ? 0 : 0.5, 1.5, [HIP_X, 0.5 + ANKLE, 0.05], [-HIP_X, 0.5 + ANKLE, -0.05]); assert(r.out.pelvis >= -NeonIK.FOOT_DEFAULTS.bendMax - 1e-3, 'agachada limitada: ' + r.out.pelvis);
  assert(NeonIK.edgeStepAt(curb, 0, 0.02, 0.12) === true && NeonIK.edgeStepAt((x, z) => 0.268 * z, 0, 0, 0.12) === false && NeonIK.edgeStepAt(() => 0, 0, 0, 0.12) === false, 'borda detectada só no degrau (rampa de 15 graus não)');
  ok('meio-fio de 24 cm entre os pés: pelve ' + (p1 * 100).toFixed(1) + ' cm, ambos os pés no seu nível dentro do alcance; pelve sobe só ' + (p2 * 100).toFixed(1) + ' cm (limite 10) para o pé baixo alcançar; agachada limitada a ' + NeonIK.FOOT_DEFAULTS.bendMax * 100 + ' cm; sola plana na borda');
}

console.log('\nTodos os testes de IK passaram.');
