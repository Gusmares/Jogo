// Testes do rig físico + músculos virtuais (js/entities/phys-rig.js, sem jogo e sem assets/): node tools/test-phys-rig.js   (npm run test:phys-rig)
//   A) energia não explode (500 passos com velocidades aleatórias, queda e tombo) e nada vira NaN;
//   B) juntas respeitam os limites (cone elíptico, twist e dobradiças) durante um tombo violento;
//   C) ragdoll passivo cai, repousa no chão sem atravessar e adormece; atrito e restituição baixa;
//   D) momento preservado na troca Animated -> Passive (erro < 5%) e velocidade por osso derivada das poses;
//   E) PD segue a pose alvo em pé com gravidade (modo active + support): erro < 5° por junta e por osso;
//   F) independência de FPS: 30/60/144 fps dão o mesmo resultado (passo fixo 1/120 s);
//   G) modos: partial (pernas cinemáticas, tronco reage e volta), recovery (blend física -> anim, termina em animated), contatos e cápsulas de carro;
//   H) cola com ossos THREE (esqueleto sintético): skeletonFromActor/readPose/applyPose reproduzem a pose física nos ossos;
//   I) custo por rig medido (imprime ms por quadro a 60 fps) e orçamento de rigs.
'use strict';
const assert = require('assert');
globalThis.THREE = require('three');
const { PhysRig } = require('../js/entities/phys-rig.js');
const M = PhysRig.math, T = THREE;
const ok = m => console.log('ok: ' + m);
const DEG = 180 / Math.PI;
let seed = 987654321; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

const flat = () => 0;
const SK = PhysRig.humanoid(1.75);
const basePose = () => PhysRig.clonePose(SK.bones);
function rotAbout(pose, bone, children, axis, ang, pivot) { const q = M.qaxis(axis, ang); for (const n of [bone, ...children]) { pose[n].p = M.vadd(pivot, M.qrot(q, M.vsub(pose[n].p, pivot))); pose[n].q = M.qmul(q, pose[n].q); } }
const mkRig = (o) => PhysRig.create(SK, Object.assign({ ground: flat }, o || {}));
const startPhys = (rig, mode, lift, vel) => { const p = basePose(); rig.setTargetPose(p, 1 / 60); rig.setTargetPose(p, 1 / 60); if (lift) rig.translate([0, lift, 0]); if (vel) rig.inherit({ v: vel }); rig.setMode(mode || 'passive'); return p; };
const finite = rig => { for (const b of rig.bodies) for (const k of ['p', 'v', 'w', 'q']) for (const x of b[k]) assert(Number.isFinite(x), b.name + '.' + k + ' = ' + x); };
const angErr = (q1, q2) => Math.hypot(...M.qrotvec(M.qmul(q1, M.qconj(q2)))) * DEG;

/* ---------- construção ---------- */
{
  const rig = mkRig();
  assert.strictEqual(rig.bodies.length, 14); assert.strictEqual(rig.joints.length, 13);
  assert(Math.abs(rig.massTotal - 75) < 1e-6, 'massa total ' + rig.massTotal);
  const pct = PhysRig.MASS_PCT; const sum = pct.pelvis + pct.abdomen + pct.chest + pct.head + 2 * (pct.upperarm + pct.forearm + pct.thigh + pct.calf + pct.foot);
  assert(Math.abs(sum - 100) < 1e-6, 'tabela de massa soma ' + sum);
  for (const b of rig.bodies) { assert(b.mass > 0 && Number.isFinite(b.Il[0])); const tr = b.Il[0] + b.Il[4] + b.Il[8]; assert(tr > 0, 'inércia ' + b.name); }
  const c = rig.com(); assert(c.p[1] > 0.85 && c.p[1] < 1.1, 'COM em pé ' + c.p[1]);
  for (const j of rig.joints) { const e = M.vlen(M.vsub(M.vadd(j.b.p, M.qrot(j.b.q, j.rB)), M.vadd(j.a.p, M.qrot(j.a.q, j.rA)))); assert(e < 1e-9, 'âncoras coincidem ' + j.name); }
  ok('rig de 14 corpos e 13 juntas, massa 75 kg pela tabela Winter/Dempster, inércia positiva, âncoras coincidentes, COM ' + c.p[1].toFixed(2) + ' m');
}

/* ---------- A) energia ---------- */
{
  const rig = mkRig(); startPhys(rig, 'passive', 1.2, [2, 0, 1]);
  for (const b of rig.bodies) { b.v = M.vadd(b.v, [(rnd() - 0.5) * 6, (rnd() - 0.2) * 4, (rnd() - 0.5) * 6]); b.w = [(rnd() - 0.5) * 12, (rnd() - 0.5) * 12, (rnd() - 0.5) * 12]; }
  const E0 = rig.energy(); let Emax = 0, vmax = 0, pen = 0;
  for (let i = 0; i < 500; i++) { rig.step(1 / 120); finite(rig); Emax = Math.max(Emax, rig.energy()); for (const b of rig.bodies) vmax = Math.max(vmax, M.vlen(b.v)); pen = Math.max(pen, rig.state.penetration); }
  // energia mecânica inicial (com v/w aleatórios) é o teto: constraints e contatos só dissipam (tolerância 5% + 30 J do início dos erros de junta)
  assert(Emax <= E0 * 1.05 + 30, 'energia subiu: E0 ' + E0.toFixed(0) + ' max ' + Emax.toFixed(0));
  assert(vmax < 45, 'velocidade máxima ' + vmax); assert(pen < 0.06, 'penetração ' + pen);
  ok('energia não explode em 500 passos (E0 ' + E0.toFixed(0) + ' J, máx ' + Emax.toFixed(0) + ' J, vmax ' + vmax.toFixed(1) + ' m/s, penetração máx ' + (pen * 100).toFixed(1) + ' cm)');
  // 20 sementes: sem NaN e sem ganho de energia
  let worst = 0;
  for (let s = 0; s < 20; s++) {
    const r = mkRig(); startPhys(r, 'passive', 0.4 + rnd() * 2, [(rnd() - 0.5) * 12, 0, (rnd() - 0.5) * 12]);
    for (const b of r.bodies) b.w = [(rnd() - 0.5) * 20, (rnd() - 0.5) * 20, (rnd() - 0.5) * 20];
    const e0 = r.energy(); let m = 0; for (let i = 0; i < 500; i++) { r.step(1 / 120); m = Math.max(m, r.energy()); } finite(r); worst = Math.max(worst, (m - e0) / e0);
  }
  assert(worst < 0.06, 'ganho de energia pior caso ' + worst); ok('20 quedas aleatórias: nenhuma NaN, ganho de energia máx ' + (worst * 100).toFixed(2) + '%');
}

/* ---------- B) limites das juntas ---------- */
{
  const rig = mkRig(); startPhys(rig, 'passive', 1.0, [5, 0, 2]);
  const worst = {}; let N = 0;
  for (let i = 0; i < 600; i++) {
    if (i % 90 === 0 && i < 400) { const nm = ['chest', 'lthigh', 'rforearm', 'head', 'lupperarm', 'rcalf'][(i / 90) | 0], m = rig.body(nm).mass; rig.applyImpulse(nm, [(rnd() - 0.5) * 24 * m, (4 + rnd() * 8) * m, (rnd() - 0.5) * 24 * m], null); }   // 0-12 m/s de variação de velocidade por golpe
    rig.step(1 / 120); N++;
    for (const j of rig.joints) {
      const a = rig.jointAngles(j), L = j.lim;
      let v;
      if (j.hinge) v = Math.max(a.flex - j.hi, j.lo - a.flex);
      else {
        const lx = a.sx >= 0 ? L.x[1] : -L.x[0], ly = a.sy >= 0 ? L.y[1] : -L.y[0], r = Math.hypot(a.sx / lx, a.sy / ly);
        v = Math.max((r - 1) * Math.min(lx, ly), a.twist - L.tw[1], L.tw[0] - a.twist);
      }
      worst[j.name] = Math.max(worst[j.name] || -9, v);
    }
  }
  const w = Math.max(...Object.values(worst)); const wn = Object.keys(worst).find(k => worst[k] === w);
  assert(w < 0.2, 'violação de limite ' + w.toFixed(3) + ' rad em ' + wn);
  finite(rig); ok('limites respeitados durante o tombo violento (' + N + ' passos, 6 impulsos): violação máx ' + (w * DEG).toFixed(1) + '° em ' + wn);
  // várias sementes de tombo violento: a violação máxima de qualquer junta continua abaixo de 0,2 rad (o projetor de limites faz várias passadas e conserva o momento angular do par)
  { let worstAll = 0, wnAll = ''; for (let sd = 0; sd < 6; sd++) {
      const rg = mkRig(); startPhys(rg, 'passive', 0.8 + rnd() * 1.2, [(rnd() - 0.5) * 10, 0, (rnd() - 0.5) * 10]);
      for (let i = 0; i < 480; i++) {
        if (i % 70 === 0 && i < 350) { const nm = ['chest', 'lthigh', 'rforearm', 'head', 'lupperarm', 'rcalf', 'pelvis'][(rnd() * 7) | 0], m = rg.body(nm).mass; rg.applyImpulse(nm, [(rnd() - 0.5) * 24 * m, (2 + rnd() * 8) * m, (rnd() - 0.5) * 24 * m], null); }
        rg.step(1 / 120);
        for (const j of rg.joints) { const a = rg.jointAngles(j), L = j.lim; let v;
          if (j.hinge) v = Math.max(a.flex - j.hi, j.lo - a.flex); else { const lx = a.sx >= 0 ? L.x[1] : -L.x[0], ly = a.sy >= 0 ? L.y[1] : -L.y[0], r = Math.hypot(a.sx / lx, a.sy / ly); v = Math.max((r - 1) * Math.min(lx, ly), a.twist - L.tw[1], L.tw[0] - a.twist); }
          if (v > worstAll) { worstAll = v; wnAll = j.name; } }
      }
      finite(rg);
    }
    assert(worstAll < 0.2, 'violação de limite (6 sementes) ' + worstAll.toFixed(3) + ' rad em ' + wnAll); ok('6 tombos aleatórios: violação máx de limite ' + (worstAll * DEG).toFixed(1) + '° em ' + wnAll); }
  // flexão do joelho/cotovelo no sentido anatômico: com a perna esticada o joelho não hiperestende
  const r2 = mkRig(); startPhys(r2, 'passive', 0.3);
  r2.applyImpulse('lcalf', [0, 0, 80], [0, 0.3, 0]);   // chute para a frente: hiperextensão
  let minK = 9; for (let i = 0; i < 120; i++) { r2.step(1 / 120); minK = Math.min(minK, r2.jointAngles('lknee').flex); }
  assert(minK > -0.2, 'joelho hiperestendeu ' + minK); ok('joelho não hiperestende (flexão mínima ' + (minK * DEG).toFixed(1) + '°)');
}

/* ---------- C) ragdoll cai e repousa ---------- */
{
  const rig = mkRig(); startPhys(rig, 'passive', 1.0, [2, 0, 0]);
  let pen = 0, minLow = 9, t = 0, sleptAt = -1, maxFooting = 0;
  for (let i = 0; i < 1400; i++) {
    rig.step(1 / 120); t += 1 / 120; pen = Math.max(pen, rig.state.penetration);
    for (const b of rig.bodies) for (const pt of b.pts) { const R = M.qrot(b.q, pt.l); minLow = Math.min(minLow, b.p[1] + R[1] - pt.r); }
    if (rig.state.asleep && sleptAt < 0) sleptAt = t;
  }
  assert(sleptAt > 0 && sleptAt < 9, 'adormeceu em ' + sleptAt);
  assert(minLow > -0.03, 'ponto mais baixo atravessou o chão: ' + minLow);
  const c = rig.com(); assert(c.p[1] < 0.4, 'COM em repouso ' + c.p[1]); assert(M.vlen(c.v) < 1e-6, 'adormecido parado');
  assert(rig.state.contacts > 0 && rig.contacts().length > 0, 'contatos listados');
  const ct = rig.contacts()[0]; assert(ct.body && ct.point.length === 3 && ct.normal.length === 3 && ct.force > 0, 'contato {corpo, ponto, normal, força}');
  const sumF = rig.contacts().reduce((s, k) => s + k.force * k.normal[1], 0); assert(Math.abs(sumF - 75 * 9.81) < 75 * 9.81 * 0.35, 'soma das forças de contato ~ peso: ' + sumF.toFixed(0));
  ok('ragdoll cai de 1 m com 2 m/s, repousa e adormece em ' + sleptAt.toFixed(1) + ' s; penetração máx ' + (pen * 100).toFixed(1) + ' cm, ponto mais baixo ' + (minLow * 100).toFixed(1) + ' cm, COM ' + c.p[1].toFixed(2) + ' m, ' + rig.contacts().length + ' contatos');
  // chão inclinado: repousa sem escorregar muito e a normal acompanha
  const slope = (x, z) => 0.15 * x;     // 8.5 graus
  const r2 = PhysRig.create(SK, { ground: slope }); const p = basePose(); r2.setTargetPose(p, 1 / 60); r2.setTargetPose(p, 1 / 60); r2.translate([0, 0.4, 0]); r2.setMode('passive');
  let mp = 9; for (let i = 0; i < 900; i++) { r2.step(1 / 120); for (const b of r2.bodies) for (const pt of b.pts) { const R = M.qrot(b.q, pt.l); mp = Math.min(mp, b.p[1] + R[1] - pt.r - slope(b.p[0] + R[0], 0)); } }
  assert(mp > -0.07, 'atravessou a rampa ' + mp); finite(r2); ok('chão inclinado (8.5°): sem atravessar (mín ' + (mp * 100).toFixed(1) + ' cm)');
  // atrito: corpo que chega deslizando a 6 m/s para por atrito (distância finita)
  const r3 = mkRig(); const p3 = basePose(); r3.setTargetPose(p3, 1 / 60); r3.setTargetPose(p3, 1 / 60); r3.translate([0, 0.2, 0]); r3.inherit({ v: [6, 0, 0] }); r3.setMode('passive');
  for (let i = 0; i < 1200; i++) r3.step(1 / 120); const x = r3.com().p[0]; assert(x > 1 && x < 12, 'distância de deslize ' + x); assert(M.vlen(r3.com().v) < 0.05, 'parou por atrito');
  ok('atrito: corpo lançado a 6 m/s desliza ' + x.toFixed(1) + ' m e para');
}

/* ---------- D) momento e velocidade herdada ---------- */
{
  const rig = mkRig(), dt = 1 / 60, V = 5;
  const p0 = basePose(); let pose = PhysRig.clonePose(p0);
  // anim: corpo todo anda a 5 m/s em +X e o braço esquerdo balança (velocidade angular derivada)
  const frame = k => { const q = PhysRig.clonePose(p0); for (const n in q) q[n].p[0] += V * dt * k; rotAbout(q, 'lupperarm', ['lforearm', 'lhand'], [1, 0, 0], 0.6 * Math.sin(k * 0.3), q.lupperarm.p); return q; };
  for (let k = 0; k < 12; k++) rig.setTargetPose(frame(k), dt);
  rig.translate([0, 3, 0]);                               // longe do chão (queda livre limpa)
  const c0 = rig.com(), mom0 = rig.momentum();
  // velocidade linear do COM herdada por diferença finita de poses (tolerância do filtro de pose)
  const vExpected = V; assert(Math.abs(c0.v[0] - vExpected) / vExpected < 0.05, 'v do COM por diferença de poses ' + c0.v[0]);
  const wArm = rig.body('lupperarm').w[0]; const wTrue = 0.6 * 0.3 * Math.cos(11.5 * 0.3) / dt; assert(Math.abs(wArm - wTrue) / Math.abs(wTrue) < 0.1, 'w do braço ' + wArm.toFixed(2) + ' vs ' + wTrue.toFixed(2));
  rig.setMode('passive');
  const c1 = rig.com(), mom1 = rig.momentum();
  assert(M.vlen(M.vsub(c1.v, c0.v)) < 1e-9, 'a troca de modo não zera/altera velocidades'); assert(M.vlen(M.vsub(mom1.linear, mom0.linear)) < 1e-6);
  // 0,4 s em queda livre: o momento horizontal é conservado (juntas são internas); o angular em torno do COM idem
  for (let i = 0; i < 48; i++) rig.step(1 / 120);
  const mom2 = rig.momentum(), c2 = rig.com();
  const eLin = Math.abs(mom2.linear[0] - mom0.linear[0]) / Math.abs(mom0.linear[0]); const eLinZ = Math.abs(mom2.linear[2]) / Math.abs(mom0.linear[0]);
  assert(eLin < 0.05 && eLinZ < 0.05, 'momento linear horizontal: erro ' + (eLin * 100).toFixed(2) + '%');
  const L0 = M.vlen(mom0.angular), L2 = M.vlen(mom2.angular), eAng = Math.abs(L2 - L0) / Math.max(L0, 1);
  assert(eAng < 0.15, 'momento angular: erro ' + (eAng * 100).toFixed(1) + '% (L0 ' + L0.toFixed(1) + ' L ' + L2.toFixed(1) + ')');
  assert(Math.abs(c2.v[1] + 9.81 * 0.4) < 0.15, 'queda livre vy ' + c2.v[1]);
  ok('Animated -> Passive: v do COM por diferença de poses ' + c0.v[0].toFixed(2) + ' m/s (esperado 5); momento linear horizontal conservado (erro ' + (eLin * 100).toFixed(2) + '%), angular em torno do COM (erro ' + (eAng * 100).toFixed(1) + '%)');
  // inherit: momento do veículo
  const r2 = mkRig(); startPhys(r2, 'animated', 2); r2.setMode('passive'); const before = r2.momentum().linear; r2.inherit({ v: [10, 0, 4], w: [0, 1.5, 0] });
  const after = r2.com(); assert(Math.abs(after.v[0] - 10) < 1e-6 && Math.abs(after.v[2] - 4) < 1e-6, 'inherit soma v ao COM'); void before;
  ok('inherit({v,w}) soma o movimento do veículo a todos os corpos (v do COM = 10, 4 m/s)');
}

/* ---------- E) PD segue a pose alvo ---------- */
{
  const rig = mkRig();
  const tgt = basePose();
  rotAbout(tgt, 'lupperarm', ['lforearm', 'lhand'], [1, 0, 0], -Math.PI / 2, SK.bones.lupperarm.p);       // braço esquerdo à frente (pior caso de gravidade)
  rotAbout(tgt, 'lforearm', ['lhand'], [1, 0, 0], -1.0, tgt.lforearm.p);
  rotAbout(tgt, 'rcalf', ['rfoot', 'rtoe'], [1, 0, 0], 0.5, SK.bones.rcalf.p);                              // joelho direito dobrado
  rotAbout(tgt, 'spine1', ['neck', 'head', 'lupperarm', 'lforearm', 'lhand', 'rupperarm', 'rforearm', 'rhand'], [1, 0, 0], 0.12, SK.bones.spine1.p);
  rig.setTargetPose(tgt, 1 / 60); rig.setTargetPose(tgt, 1 / 60); rig.setMode('active'); rig.setSupport(1);
  for (let i = 0; i < 480; i++) rig.step(1 / 120);
  let worstJ = 0, wj = '', worstB = 0, wb = '';
  for (const j of rig.joints) {
    const rel = M.qmul(M.qconj(tgt[j.a.bone].q), tgt[j.b.bone].q), cur = M.qmul(M.qconj(j.a.q), j.b.q), e = angErr(cur, rel);
    // pés: o chão impõe a inclinação (contato), mede-se o resto
    if (j.name.endsWith('ankle')) continue; if (e > worstJ) { worstJ = e; wj = j.name; }
  }
  for (const b of rig.bodies) { if (b.kind === 'foot') continue; const e = angErr(b.q, tgt[b.bone].q); if (e > worstB) { worstB = e; wb = b.name; } }
  assert(worstJ < 5, 'erro de junta ' + worstJ.toFixed(2) + '° em ' + wj); assert(worstB < 5, 'erro de osso ' + worstB.toFixed(2) + '° em ' + wb);
  const com = rig.com(); assert(Math.abs(com.p[1] - 0.99) < 0.06, 'em pé com suporte, COM ' + com.p[1]);
  ok('PD (active + support, gravidade ligada) segue a pose alvo: erro máx de junta ' + worstJ.toFixed(2) + '° (' + wj + '), de osso ' + worstB.toFixed(2) + '° (' + wb + '), estável por 4 s');
  // sem support o rig ativo cai (o equilíbrio é da fase 2B): comprova que o suporte é o que sustenta
  const r2 = mkRig(); r2.setTargetPose(basePose(), 1 / 60); r2.setTargetPose(basePose(), 1 / 60); r2.setMode('active');
  for (let i = 0; i < 480; i++) r2.step(1 / 120); assert(r2.com().p[1] < 0.5, 'sem support o rig ativo cai'); finite(r2);
  ok('sem support o modo active cai como esperado (COM ' + r2.com().p[1].toFixed(2) + ' m): o equilíbrio ativo é da fase 2B');
  // perfis: weak tem erro maior que strong sob carga
  const err = prof => { const r = PhysRig.create(SK, { ground: flat, profile: prof }); r.setTargetPose(tgt, 1 / 60); r.setTargetPose(tgt, 1 / 60); r.setMode('active'); r.setSupport(1); for (let i = 0; i < 360; i++) r.step(1 / 120); return angErr(r.body('lupperarm').q, tgt.lupperarm.q); };
  const eW = err('weak'), eS = err('strong'); assert(eW > eS, 'perfil fraco erra mais: ' + eW.toFixed(2) + ' > ' + eS.toFixed(2)); assert(Object.keys(PhysRig.PROFILES).length >= 4);
  ok('perfis (' + Object.keys(PhysRig.PROFILES).join(', ') + '): fraco erra ' + eW.toFixed(1) + '° no ombro, forte ' + eS.toFixed(1) + '°');
}

/* ---------- F) independência de FPS ---------- */
{
  const run = fps => {
    const rig = mkRig(); startPhys(rig, 'passive', 1.0, [3, 0, 1]); const dt = 1 / fps; let steps = 0;
    for (let f = 0; f < Math.round(2 * fps); f++) steps += rig.step(dt);
    return { c: rig.com().p, steps, e: rig.energy() };
  };
  const a = run(30), b = run(60), c = run(144);
  assert(a.steps === b.steps && b.steps === c.steps, 'mesmo nº de passos: ' + [a.steps, b.steps, c.steps]);
  const d = Math.max(M.vlen(M.vsub(a.c, b.c)), M.vlen(M.vsub(b.c, c.c)));
  assert(d < 1e-6, 'COM difere ' + d); ok('independência de FPS: 30/60/144 fps => ' + a.steps + ' passos de 1/120 s e COM idêntico (diferença ' + d.toExponential(1) + ' m)');
  // quadro longo (50 ms): sem NaN e dentro do limite de passos
  const rig = mkRig(); startPhys(rig, 'passive', 1.0); for (let i = 0; i < 60; i++) rig.step(0.05 + (i % 3) * 0.04); finite(rig); ok('quadros longos (50-130 ms): sem NaN, no máx. ' + rig.maxSteps + ' passos por quadro');
}

/* ---------- G) modos ---------- */
{
  // partial: pelve e pernas cinemáticas (anim manda); tronco/braços dinâmicos reagem ao impulso e voltam
  const rig = mkRig(); const tgt = basePose(); rig.setTargetPose(tgt, 1 / 60); rig.setTargetPose(tgt, 1 / 60); rig.setMode('partial');
  assert(rig.body('pelvis').kin && rig.body('lthigh').kin && !rig.body('chest').kin && !rig.body('head').kin, 'regiões do padrão');
  rig.applyImpulse('chest', [0, 0, 160], rig.body('chest').p);
  const pel0 = rig.body('pelvis').p.slice(); let maxDev = 0;
  for (let i = 0; i < 90; i++) { rig.setTargetPose(tgt, 1 / 60); rig.step(1 / 60); maxDev = Math.max(maxDev, angErr(rig.body('chest').q, tgt.spine1.q)); if (i === 0) rig.setTargetPose(tgt, 1 / 60); }
  for (let i = 0; i < 90; i++) { rig.setTargetPose(tgt, 1 / 60); rig.step(1 / 60); }
  const fin = angErr(rig.body('chest').q, tgt.spine1.q);
  assert(maxDev > 3, 'o tronco reagiu ao impulso (' + maxDev.toFixed(1) + '°)'); assert(fin < 5, 'o tronco voltou à pose (' + fin.toFixed(2) + '°)');
  assert(M.vlen(M.vsub(rig.body('pelvis').p, pel0)) < 1e-6 && angErr(rig.body('lthigh').q, tgt.lthigh.q) < 1e-6, 'pelve/coxa seguem a anim (cinemáticas)');
  ok('partial: tronco reagiu ' + maxDev.toFixed(1) + '° ao impulso e voltou (' + fin.toFixed(2) + '°), pelve/pernas seguiram a animação');
  // partial com blend numérico
  const r2 = mkRig(); r2.setTargetPose(tgt, 1 / 60); r2.setTargetPose(tgt, 1 / 60); r2.setMode('partial', { legs: 0.5, arms: 0, spine: 0.3 }); assert(!r2.body('lthigh').kin && r2.body('lupperarm').kin && !r2.body('abdomen').kin);
  ok('partial aceita pesos por região ({legs: .5, arms: 0, spine: .3})');

  // recovery: ragdoll no chão -> volta à animação em 0,6 s
  const rr = mkRig(); startPhys(rr, 'passive', 0.6, [2, 0, 0]); for (let i = 0; i < 360; i++) rr.step(1 / 120);
  const lie = basePose(); const q = M.qaxis([1, 0, 0], -Math.PI / 2); for (const n in lie) { lie[n].p = M.vadd([0, 0.12, 0], M.qrot(q, lie[n].p)); lie[n].q = M.qmul(q, lie[n].q); lie[n].p[0] += rr.com().p[0]; }
  rr.setTargetPose(lie, 1 / 60); rr.setMode('recovery', 0.6);
  let prevVis = 2, mono = true, doneAt = -1, t = 0;
  for (let i = 0; i < 200 && !rr.state.done; i++) { rr.setTargetPose(lie, 1 / 60); rr.step(1 / 60); t += 1 / 60; if (rr.state.visual > prevVis + 1e-9) mono = false; prevVis = rr.state.visual; if (rr.state.done) doneAt = t; }
  assert(rr.state.done && rr.state.mode === 'animated', 'recovery terminou em animated'); assert(mono, 'peso visual da física decresce monotonicamente'); assert(Math.abs(doneAt - 0.6) < 0.05, 'duração ' + doneAt);
  const pose = {}; PhysRig.clonePose(lie); rr.writePose(pose, 1); assert(Object.keys(pose).length === 0, 'animated não escreve pose (anim manda)');
  assert(angErr(rr.body('chest').q, lie.spine1.q) < 1e-6 && M.vlen(M.vsub(M.vadd(rr.body('pelvis').p, M.qrot(rr.body('pelvis').q, rr.body('pelvis').boneOff)), lie.pelvis.p)) < 1e-3, 'ao fim os corpos estão na pose da animação');
  ok('recovery: física -> anim em ' + doneAt.toFixed(2) + ' s (peso visual monotônico), termina em animated e cola nos ossos da anim');
  // writePose blenda: peso 0.5 fica entre a física e a anim
  const r3 = mkRig(); startPhys(r3, 'passive', 1.0, [0, 0, 0]); for (let i = 0; i < 60; i++) r3.step(1 / 120);
  const animP = basePose(); const w0 = r3.writePose(PhysRig.clonePose(animP), 0), w1 = r3.writePose(PhysRig.clonePose(animP), 1), wh = r3.writePose(PhysRig.clonePose(animP), 0.5);
  assert(M.vlen(M.vsub(w0.pelvis.p, animP.pelvis.p)) < 1e-12, 'peso 0 = anim'); const dFull = M.vlen(M.vsub(w1.pelvis.p, animP.pelvis.p)), dHalf = M.vlen(M.vsub(wh.pelvis.p, animP.pelvis.p));
  assert(dFull > 0.02 && Math.abs(dHalf - dFull / 2) < dFull * 0.02, 'peso 0.5 = metade do caminho ' + dFull + ' ' + dHalf); ok('writePose(pose, peso): 0 = anim, 1 = física, 0.5 = metade');

  // cápsula de carro: atropela um corpo em pé
  const rc = mkRig(); const tp = basePose(); rc.setTargetPose(tp, 1 / 60); rc.setTargetPose(tp, 1 / 60); rc.setMode('passive');
  let car = { a: [-4, 0.3, -1], b: [-4, 1.1, 1], r: 0.9, v: [12, 0, 0] };
  let maxVx = 0, kinds = new Set();
  for (let i = 0; i < 90; i++) { car.a[0] += 12 / 120; car.b[0] += 12 / 120; rc.setColliders([car]); rc.step(1 / 120); maxVx = Math.max(maxVx, rc.com().v[0]); for (const k of rc.contacts()) kinds.add(k.kind); }
  assert(maxVx > 4 && maxVx < 15, 'o carro empurra o corpo (vx máx ' + maxVx.toFixed(1) + ')'); assert(kinds.has('collider'), 'contato com collider listado'); finite(rc);
  ok('cápsula de carro a 12 m/s empurra o ragdoll (vx do COM até ' + maxVx.toFixed(1) + ' m/s), contatos "collider" listados');
  // impulso acorda o rig adormecido
  const rs = mkRig(); startPhys(rs, 'passive', 0.2); for (let i = 0; i < 1200; i++) rs.step(1 / 120); assert(rs.state.asleep); rs.applyImpulse('chest', [200, 100, 0], null); assert(!rs.state.asleep); for (let i = 0; i < 20; i++) rs.step(1 / 120); assert(rs.com().v[0] > 0.2); ok('applyImpulse acorda o rig adormecido');
}

/* ---------- H) cola com ossos THREE (esqueleto sintético, hierarquia do SA) ---------- */
{
  const PARENT = { root: null, pelvis: 'root', spine: 'pelvis', spine1: 'spine', neck: 'spine1', head: 'neck', lclav: 'neck', rclav: 'neck', lupperarm: 'lclav', lforearm: 'lupperarm', lhand: 'lforearm', rupperarm: 'rclav', rforearm: 'rupperarm', rhand: 'rforearm', lthigh: 'pelvis', lcalf: 'lthigh', lfoot: 'lcalf', ltoe: 'lfoot', rthigh: 'pelvis', rcalf: 'rthigh', rfoot: 'rcalf', rtoe: 'rfoot' };
  const names = Object.keys(PARENT), W = Object.assign({ root: { p: [0, 0, 0] }, lclav: SK.bones.neck, rclav: SK.bones.neck }, SK.bones);
  const actor = { group: new T.Group(), bones: [], info: [], index: {}, sole: 0.04 }; const bones = {};
  names.forEach((n, i) => { const b = new T.Bone(); b.name = n; bones[n] = b; actor.bones.push(b); actor.info.push({ name: n, parent: PARENT[n] ? names.indexOf(PARENT[n]) : -1 }); actor.index[n] = i; });
  for (const n of names) { const par = PARENT[n]; const wp = new T.Vector3(...W[n].p); if (par) { const pp = new T.Vector3(...W[par].p); bones[n].position.copy(wp.sub(pp)); bones[par].add(bones[n]); } else bones[n].position.copy(wp); }
  const mesh = new T.Object3D(); mesh.add(bones.root); actor.group.add(mesh); actor.group.position.set(5, 0, -3); actor.group.rotation.y = 0.7; actor.group.updateMatrixWorld(true);
  const sk = PhysRig.skeletonFromActor(actor);
  assert(Math.abs(sk.axes.fwd[0] - Math.sin(0.7)) < 1e-6 && Math.abs(sk.axes.side[0] - Math.cos(0.7)) < 1e-6, 'eixos do modelo seguem a rotação do grupo');
  const rig = PhysRig.create(sk, { ground: flat }); assert(rig.bodies.length === 14);
  const pose = PhysRig.readPose(actor); rig.setTargetPose(pose, 1 / 60); rig.setTargetPose(pose, 1 / 60);
  const p0 = pose.pelvis.p.slice(); rig.translate([0, 0.4, 0]); rig.setMode('passive'); for (let i = 0; i < 100; i++) rig.step(1 / 120);
  const out = {}; rig.writePose(out, 1); PhysRig.applyPose(actor, out, rig); actor.group.updateMatrixWorld(true);
  // os ossos de corpo reproduzem a orientação física; a pelve cai onde o corpo físico está
  let worst = 0; const q = new T.Quaternion();
  for (const b of rig.bodies) { bones[b.bone].getWorldQuaternion(q); worst = Math.max(worst, angErr([q.x, q.y, q.z, q.w], out[b.bone].q)); }
  assert(worst < 0.01, 'ossos reproduzem a rotação física (erro ' + worst + '°)');
  const pw = new T.Vector3().setFromMatrixPosition(bones.pelvis.matrixWorld), pe = out.pelvis.p;
  assert(Math.hypot(pw.x - pe[0], pw.y - pe[1], pw.z - pe[2]) < 0.2, 'pelve do osso na pose física (alvo interpolado)');
  assert(Math.hypot(pw.x - p0[0], pw.z - p0[2]) < 0.5 && pw.y < p0[1] + 0.4, 'ator desceu em direção ao chão'); const dpos = Math.hypot(pw.x - pe[0], pw.y - pe[1], pw.z - pe[2]);
  ok('cola THREE: skeletonFromActor/readPose/applyPose reproduzem a rotação dos 14 ossos (erro ' + worst.toExponential(1) + '°) e a posição da pelve (' + (dpos * 1000).toFixed(1) + ' mm); hierarquia com grupo girado');
  // ossos que não são corpo (clavícula, mão, dedo do pé) continuam seguindo a animação local
  assert(bones.lhand.quaternion.angleTo(new T.Quaternion()) < 1e-9, 'mão mantém a rotação local da animação');
}

/* ---------- I) custo ---------- */
{
  const mkAwake = () => { const r = mkRig(); startPhys(r, 'passive', 1.0, [3, 0, 1]); return r; };
  // custo de passo de um rig acordado (queda + tombo; ~2,5 s antes de adormecer)
  const N = 12, rigs = []; for (let i = 0; i < N; i++) rigs.push(mkAwake());
  for (const r of rigs) for (let i = 0; i < 60; i++) r.step(1 / 60);       // aquece o JIT
  const rigs2 = []; for (let i = 0; i < N; i++) rigs2.push(mkAwake());
  const t0 = process.hrtime.bigint(); let frames = 0, rigFrames = 0;
  for (let f = 0; f < 120; f++) { for (const r of rigs2) { if (!r.state.asleep) { r.step(1 / 60); rigFrames++; } } frames++; }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6, perRigFrame = ms / rigFrames;
  console.log('custo: ' + perRigFrame.toFixed(3) + ' ms por rig por quadro (60 fps, 2 passos de 1/120 s), ' + N + ' rigs: ' + (ms / frames).toFixed(2) + ' ms por quadro enquanto acordados');
  assert(perRigFrame < 0.6, 'custo por rig ' + perRigFrame.toFixed(3) + ' ms'); 
  const stepUs = perRigFrame * 1000 / 2;
  // adormecidos custam ~0
  const r = mkRig(); startPhys(r, 'passive', 0.2); for (let i = 0; i < 1500; i++) r.step(1 / 120); assert(r.state.asleep);
  const t1 = process.hrtime.bigint(); for (let i = 0; i < 100000; i++) r.step(1 / 60); const us = Number(process.hrtime.bigint() - t1) / 1000 / 100000; assert(us < 2, 'rig adormecido ' + us + ' us'); 
  ok('custo medido: ' + stepUs.toFixed(0) + ' us por passo de 1/120 s (' + perRigFrame.toFixed(2) + ' ms por rig por quadro); rig adormecido ' + us.toFixed(2) + ' us; orçamento do jogo: Ragdoll.MAX rigs acordados (ragdoll.js)');
}
console.log('todos os testes do rig físico passaram');
