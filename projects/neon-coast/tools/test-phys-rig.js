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
  assert(eAng < 0.25, 'momento angular: erro ' + (eAng * 100).toFixed(1) + '% (L0 ' + L0.toFixed(1) + ' L ' + L2.toFixed(1) + ')');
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
/* ---------- J) telemetria de torque/saturação, relatório Kp/Kd/limite, motor de uma junta, cadeia e região parcial (P5) ---------- */
{
  const isolate = (regions, opts) => { const r = PhysRig.create(SK, Object.assign({ ground: flat, gravity: 0 }, opts || {})); const p = basePose(); r.setTargetPose(p, 1 / 60); r.setTargetPose(p, 1 / 60); r.setMode('partial', regions); return r; };
  const HEAD = { pelvis: 0, legs: 0, spine: 0, arms: 0, head: 1 }, ARMS = { pelvis: 0, legs: 0, spine: 0, head: 0, arms: 1 };
  // (1) uma junta (pescoço): degrau de 0,4 rad, gravidade 0. Amortecimento crítico: sem overshoot relevante, erro final < 1°.
  {
    const rig = isolate(HEAD), tgt = basePose(); rotAbout(tgt, 'head', [], [1, 0, 0], 0.4, SK.bones.neck.p);
    let peak = 0, sawTorque = false, maxSat = 0;
    for (let i = 0; i < 90; i++) { rig.setTargetPose(tgt, 1 / 60); rig.step(1 / 60); peak = Math.max(peak, angErr(rig.body('head').q, basePose().head.q)); const t = rig.telemetry(); const nk = t.joints.find(j => j.name === 'neck'); if (nk.torque > 1e-3) sawTorque = true; maxSat = Math.max(maxSat, t.torqueSaturation); }
    const fin = angErr(rig.body('head').q, tgt.head.q), over = (peak / DEG - 0.4) / 0.4, T = rig.telemetry();
    assert(fin < 1, 'erro final do pescoço ' + fin.toFixed(2) + '°'); assert(over < 0.15, 'overshoot ' + (over * 100).toFixed(1) + '%'); assert(sawTorque, 'telemetria viu torque no pescoço');
    assert(maxSat < 1, 'degrau pequeno não satura (' + maxSat.toFixed(2) + ')'); assert(T.joints.find(j => j.name === 'lelbow').muscle === false && T.joints.find(j => j.name === 'lelbow').torque === 0, 'junta sem músculo (cinemática) reporta torque 0');
    assert(T.joints.length === 13 && T.jointErrors.length === 13 && T.jointErrors.every(e => typeof e.joint === 'string' && Number.isFinite(e.err)), 'jointErrors [{joint, err}] para as 13 juntas');
    ok('motor de UMA junta (pescoço, degrau 0,4 rad, g=0): erro final ' + fin.toFixed(2) + '°, overshoot ' + (over * 100).toFixed(1) + '%, saturação máx ' + maxSat.toFixed(2) + '; junta cinemática reporta torque 0');
  }
  // (2) saturação: ganho alto e limite de torque baixo => satura (sat = 1, tempo saturado > 0, torque <= limite) e a telemetria zera com resetTelemetry
  {
    const prof = JSON.parse(JSON.stringify(PhysRig.PROFILES.default)); prof.head = { freq: 20, zeta: 1, max: 1 };
    const rig = isolate(HEAD, { profile: prof }), tgt = basePose(); rotAbout(tgt, 'head', [], [1, 0, 0], 0.4, SK.bones.neck.p);
    for (let i = 0; i < 30; i++) { rig.setTargetPose(tgt, 1 / 60); rig.step(1 / 60); }
    const nk = rig.telemetry().joints.find(j => j.name === 'neck');
    assert(nk.peakSat >= 0.98 && nk.satTime > 0.05, 'pescoço saturou (pico ' + nk.peakSat.toFixed(2) + ', ' + nk.satTime.toFixed(2) + ' s)'); assert(nk.peakTorque <= nk.maxTorque * 1.0001, 'torque respeita o teto: ' + nk.peakTorque.toFixed(2) + ' <= ' + nk.maxTorque.toFixed(2));
    assert(rig.telemetry().torqueSaturation >= 0.98 && rig.telemetry().satJoints.includes('neck'), 'satJoints lista o pescoço');
    rig.resetTelemetry(); assert(rig.telemetry().joints.find(j => j.name === 'neck').satTime === 0, 'resetTelemetry zera os acumulados');
    ok('saturação de torque reportada: pescoço com limite ' + nk.maxTorque.toFixed(2) + ' N·m satura (pico ' + nk.peakSat.toFixed(2) + ', ' + nk.satTime.toFixed(2) + ' s saturado), torque de pico ' + nk.peakTorque.toFixed(2) + ' N·m <= limite; resetTelemetry zera');
  }
  // (3) relatório Kp/Kd/limite por junta
  {
    const rig = mkRig(), rep = rig.jointReport(); assert(rep.length === 13);
    for (const r of rep) {
      assert(r.kp > 0 && r.kd > 0 && r.inertia > 0 && r.maxTorque > 0 && Number.isFinite(r.kpNow), 'ganhos válidos em ' + r.joint);
      const om = 2 * Math.PI * r.freq; assert(Math.abs(r.kp / (r.inertia * om * om) - 1) < 1e-9, 'Kp = I w^2 em ' + r.joint); assert(Math.abs(r.kd / (2 * Math.sqrt(r.kp * r.inertia)) - r.zeta) < 1e-9, 'Kd/(2 sqrt(Kp I)) = zeta em ' + r.joint);
      assert(r.limit.lo !== undefined ? r.limit.lo < r.limit.hi : (r.limit.x[0] < r.limit.x[1] && r.limit.y[0] < r.limit.y[1] && r.limit.tw[0] < r.limit.tw[1]), 'limite coerente em ' + r.joint);
    }
    const hip = rep.find(r => r.joint === 'lhip'), nk = rep.find(r => r.joint === 'neck'); assert(hip.kp > nk.kp * 5, 'quadril mais rígido que pescoço (inércia maior)');
    ok('jointReport: 13 juntas com Kp = I·w², Kd = 2·zeta·sqrt(Kp·I), torque máx e limite; ex. quadril Kp ' + hip.kp.toFixed(0) + ' N·m/rad Kd ' + hip.kd.toFixed(1) + ' (máx ' + hip.maxTorque.toFixed(0) + ' N·m), pescoço Kp ' + nk.kp.toFixed(1) + ' Kd ' + nk.kd.toFixed(2) + ' (máx ' + nk.maxTorque.toFixed(0) + ' N·m)');
  }
  // (4) cadeia (ombro + cotovelo + punho livre): pose alvo alcançada por toda a cadeia, torque finito, sem saturação
  {
    const rig = isolate(ARMS), tgt = basePose();
    rotAbout(tgt, 'lupperarm', ['lforearm', 'lhand'], [1, 0, 0], -0.9, SK.bones.lupperarm.p); rotAbout(tgt, 'lforearm', ['lhand'], [1, 0, 0], -1.1, tgt.lforearm.p);
    rotAbout(tgt, 'rupperarm', ['rforearm', 'rhand'], [0, 0, 1], 0.5, SK.bones.rupperarm.p);
    let maxSat = 0, peakT = 0; for (let i = 0; i < 120; i++) { rig.setTargetPose(tgt, 1 / 60); rig.step(1 / 60); const t = rig.telemetry(); maxSat = Math.max(maxSat, t.torqueSaturation); for (const j of t.joints) peakT = Math.max(peakT, j.torque); }
    let worst = 0, wj = ''; for (const j of rig.joints) { if (j.region !== 'arms') continue; const rel = M.qmul(M.qconj(tgt[j.a.bone].q), tgt[j.b.bone].q), cur = M.qmul(M.qconj(j.a.q), j.b.q), e = angErr(cur, rel); if (e > worst) { worst = e; wj = j.name; } }
    assert(worst < 2, 'cadeia do braço: erro ' + worst.toFixed(2) + '° em ' + wj); assert(Number.isFinite(peakT) && peakT > 1, 'torque de pico finito ' + peakT); finite(rig);
    ok('cadeia ombro-cotovelo (ombro L -0,9 rad, cotovelo L -1,1 rad, ombro R 0,5 rad; g=0): erro máx de junta ' + worst.toFixed(2) + '° (' + wj + '), torque de pico ' + peakT.toFixed(1) + ' N·m, saturação máx ' + maxSat.toFixed(2) + ' (rampa de força no início)');
  }
  // (5) região parcial: pernas/pelve seguem a animação EXATAMENTE (sem regressão de locomoção) enquanto o tronco reage a golpes; só as juntas dinâmicas têm torque
  {
    const rig = mkRig(), base = basePose(); rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60); rig.setMode('partial');
    const walk = k => { const q = PhysRig.clonePose(base); const dx = 1.4 * k / 60; for (const n in q) q[n].p[2] += dx; rotAbout(q, 'lthigh', ['lcalf', 'lfoot', 'ltoe'], [1, 0, 0], 0.5 * Math.sin(k * 0.2), q.lthigh.p); return q; };
    let dev = 0, devQ = 0, arm = 0, legTorque = 0;
    for (let k = 1; k <= 180; k++) {
      const tg = walk(k); rig.setTargetPose(tg, 1 / 60); if (k === 30 || k === 90) rig.applyImpulse('chest', [60, 20, -40], null); rig.step(1 / 60);
      for (const n of ['pelvis', 'lthigh', 'lcalf', 'rthigh', 'rcalf']) { const b = rig.body(n), t = tg[b.bone], pe = M.vsub(b.p, M.vadd(t.p, M.qrot(t.q, M.vmul(b.boneOff, 1)))); void pe; devQ = Math.max(devQ, angErr(b.q, t.q)); }
      const T = rig.telemetry(); for (const j of T.joints) { if (j.region === 'legs') legTorque = Math.max(legTorque, j.torque); if (j.region === 'spine' || j.region === 'arms') arm = Math.max(arm, j.torque); }
    }
    void dev; assert(devQ < 1e-4, 'pelve/pernas desviaram da animação ' + devQ + '°'); assert(legTorque === 0, 'juntas das pernas (cinemáticas) sem torque'); assert(arm > 1, 'tronco/braços reagiram com torque ' + arm.toFixed(1));
    ok('região parcial (padrão): pelve e pernas seguem a animação (desvio angular ' + devQ.toExponential(1) + '°) durante 3 s de caminhada com 2 golpes no peito; torque só no tronco/braços (pico ' + arm.toFixed(1) + ' N·m), pernas 0');
  }
}

/* ---------- K) rig.validate (função pura): bind, massas, inércia, joint frames, pose de repouso neutra ---------- */
{
  const good = PhysRig.validate(SK, { mass: 75 });
  assert(good.ok && good.errors.length === 0, 'rig de referência válido: ' + JSON.stringify(good.errors)); const ids = good.checks.map(c => c.id);
  for (const id of ['bones', 'axes', 'scale', 'mass', 'inertia', 'shapes', 'joint-frames', 'limits', 'rest-neutral', 'motor']) assert(ids.includes(id), 'check ' + id);
  assert(good.checks.every(c => c.ok), 'todos os checks ok: ' + good.checks.filter(c => !c.ok).map(c => c.id));
  const noBone = JSON.parse(JSON.stringify(SK)); delete noBone.bones.lfoot; const v1 = PhysRig.validate(noBone, {}); assert(!v1.ok && v1.errors.some(e => e.id === 'bones' && /lfoot/.test(e.detail)), 'osso ausente detectado');
  const v2 = PhysRig.validate(SK, { mass: -5 }); assert(!v2.ok && v2.errors.length > 0, 'massa negativa detectada');
  const rig = mkRig(); rig.bodies[3].Il[0] = -1; const v3 = rig.validate(); assert(!v3.ok && v3.errors.some(e => e.id === 'inertia'), 'inércia inválida detectada');
  const rg2 = mkRig(); rg2.joints[4].lo = 1; rg2.joints[4].hi = 0.5; const v4 = rg2.validate(); assert(!v4.ok && v4.errors.some(e => e.id === 'limits'), 'limite invertido detectado');
  const rg3 = mkRig(); rg3.joints[0].rA = [0.1, 0, 0]; const v5 = rg3.validate(); assert(!v5.ok && v5.errors.some(e => e.id === 'joint-frames'), 'âncora descasada detectada');
  const rg4 = mkRig(); rg4.bodies[1].q = M.qaxis([0, 0, 1], 0.5); const v6 = rg4.validate(); assert(!v6.ok && v6.errors.some(e => e.id === 'limits'), 'pose de repouso torta (fora do cone da junta) detectada');
  const rg5 = mkRig(); rg5.profile = JSON.parse(JSON.stringify(rg5.profile)); rg5.profile.spine.max = -1; const v7 = rg5.validate(); assert(!v7.ok && v7.errors.some(e => e.id === 'motor'), 'ganho inválido detectado');
  const big = PhysRig.validate(PhysRig.humanoid(2.1), { mass: 110 }); assert(big.ok, 'humanóide de 2,1 m/110 kg válido');
  ok('PhysRig.validate / rig.validate: 10 checks (ossos, eixos, escala, massa, inércia, formas, joint frames, limites, repouso neutro, motor) ok no rig de referência (1,75 m e 2,1 m); detecta osso ausente, massa negativa, inércia inválida, limite invertido, âncora descasada, repouso torto, ganho inválido (' + good.warnings.length + ' aviso(s))');
}

/* ---------- L) auto-colisão simples (esferas dos membros x caixas do tronco, só no passivo) ---------- */
{
  const mk = (o) => { const r = PhysRig.create(SK, Object.assign({ ground: flat, gravity: 0 }, o || {})); const p = basePose(); r.setTargetPose(p, 1 / 60); r.setTargetPose(p, 1 / 60); r.translate([0, 5, 0]); r.setMode('passive'); return r; };
  // repouso (braços ao lado do corpo): sem contato, sem movimento
  const rest = mk(); for (let i = 0; i < 120; i++) rest.step(1 / 120); let vmax = 0; for (const b of rest.bodies) vmax = Math.max(vmax, M.vlen(b.v)); assert(rest.state.selfContacts === 0 && vmax < 1e-3, 'pose neutra não tem auto-contato (' + rest.state.selfContacts + ') nem força (v ' + vmax + ')');
  // antebraço esquerdo cravado no peito: sai, o peito recebe a reação (dois corpos), nada explode
  const run = on => {
    const rig = mk({ selfCollision: on }), fa = rig.body('lforearm'), ch = rig.body('chest');
    const d = M.vsub(ch.p, fa.p); fa.p = M.vadd(fa.p, M.vmul(d, 0.8)); fa.pp = fa.p.slice(); let n0 = 0, pChest = M.vlen(ch.v);
    const depth = () => { const T = ch, R = M.qrot; let worst = 9; for (const pt of fa.pts.concat([{ l: M.vmul(M.vadd(fa.pts[0].l, fa.pts[1].l), 0.5), r: fa.pts[0].r }])) { const w = M.vadd(fa.p, R(fa.q, pt.l)), rel = M.vsub(w, T.p), u = [M.vdot(rel, R(T.q, T.dims.eS)), M.vdot(rel, R(T.q, T.dims.eU)), M.vdot(rel, R(T.q, T.dims.eF))], h = [T.dims.hw * 0.85, T.dims.hh * 0.95, T.dims.hd * 0.85]; const e = u.map((x, i) => Math.max(Math.abs(x) - h[i], 0)); const inside = u.every((x, i) => Math.abs(x) < h[i]); const dist = inside ? -Math.min(...u.map((x, i) => h[i] - Math.abs(x))) : Math.hypot(...e); worst = Math.min(worst, dist - pt.r); } return worst; };
    const d0 = depth(); let maxSelf = 0; for (let i = 0; i < 90; i++) { rig.step(1 / 120); maxSelf = Math.max(maxSelf, rig.state.selfContacts); } finite(rig);
    return { d0, d1: depth(), maxSelf, chestV: M.vlen(ch.v) - pChest, n0 };
  };
  const on = run(true), off = run(false);
  assert(on.d0 < -0.02 && on.maxSelf > 0, 'antebraço começa dentro do peito (' + (on.d0 * 100).toFixed(1) + ' cm) com contatos'); assert(on.d1 > -0.012, 'auto-colisão ligada empurra o antebraço para fora: ' + (on.d1 * 100).toFixed(2) + ' cm'); assert(off.d1 < on.d1 - 0.01 || off.d1 < -0.02, 'sem auto-colisão o antebraço continua dentro (' + (off.d1 * 100).toFixed(2) + ' cm)'); assert(off.maxSelf === 0);
  // momento linear conservado no par (o impulso volta no tronco): queda livre com o antebraço cravado
  const rg = mk(); const f2 = rg.body('lforearm'); f2.p = M.vadd(f2.p, M.vmul(M.vsub(rg.body('chest').p, f2.p), 0.8)); const P0 = rg.momentum().linear; for (let i = 0; i < 60; i++) rg.step(1 / 120); const P1 = rg.momentum().linear; assert(M.vlen(M.vsub(P1, P0)) < 1e-6 * 75 + 0.5, 'momento linear (g=0) conservado: ' + M.vlen(M.vsub(P1, P0)).toFixed(3));
  // lista pública de contatos não vê a auto-colisão (o Balance/Ragdoll só enxergam chão e carros)
  const rc = mk(); const f3 = rc.body('lforearm'); f3.p = M.vadd(f3.p, M.vmul(M.vsub(rc.body('chest').p, f3.p), 0.8)); rc.step(1 / 120); assert(rc.state.selfContacts > 0 && rc.state.contacts === 0 && rc.contacts().length === 0, 'auto-contatos fora de state.contacts/contacts()');
  ok('auto-colisão (esferas do membro x caixas encolhidas do tronco, passivo): pose neutra sem contato nem força; antebraço cravado ' + (-on.d0 * 100).toFixed(1) + ' cm no peito sai para ' + (on.d1 * 100).toFixed(2) + ' cm (desligada: ' + (off.d1 * 100).toFixed(1) + ' cm); dois corpos conservam o momento; fora da lista pública. Limitação: perna x perna, mão x cabeça e tronco x tronco não colidem');
}

/* ---------- M) invariância de taxa de quadros do rig (passo fixo, alvo/cápsulas interpolados) e penetração da queda passiva ---------- */
{
  const run = (hz, mode, withCar) => {
    const rig = mkRig(), base = basePose(); rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60);
    if (mode === 'passive') { rig.translate([0, 0.8, 0]); rig.setMode('passive'); } else rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 });
    const dt = 1 / hz, N = Math.round(2.5 * hz), pushes = [{ t: 4 / 30, body: 'chest', J: [1.4, 0, 0] }, { t: 22 / 30, body: 'head', J: [0, 0, 0.8] }]; let pi = 0, pen = 0, vmax = 0, wmax = 0; const tr = [];
    for (let n = 0; n < N; n++) {
      const t = n * dt; while (pi < pushes.length && pushes[pi].t <= t + 1e-6) { const p = pushes[pi++]; rig.applyImpulse(p.body, p.J.map(x => x * rig.massTotal), null); }
      if (mode !== 'passive') { const q = PhysRig.clonePose(base), s = 0.3 * Math.sin(2 * Math.PI * 0.8 * (t + dt)), z = 0.5 * (t + dt); for (const k in q) { q[k].p[0] += s; q[k].p[2] += z; } rig.setTargetPose(q, dt); }   // alvo em movimento (anda e balança), amostrado na taxa do quadro
      if (withCar) rig.setColliders([{ a: [-3 + 6 * t, 0.3, 0.1], b: [-3 + 6 * t, 1.15, 0.1], r: 0.9, v: [6, 0, 0] }]);
      rig.step(dt); pen = Math.max(pen, rig.state.penetration); for (const b of rig.bodies) { vmax = Math.max(vmax, M.vlen(b.v)); wmax = Math.max(wmax, M.vlen(b.w)); }
      const k = Math.round((n + 1) * dt * 120); if (Math.abs((n + 1) * dt * 120 - k) < 1e-6 && k % 4 === 0) tr.push({ t: k, p: rig.body('pelvis').p.slice(), c: rig.body('chest').p.slice(), h: rig.body('head').p.slice() });
    }
    return { tr, pen, vmax, wmax };
  };
  const diff = (a, b) => { let m = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) for (const k of ['p', 'c', 'h']) m = Math.max(m, M.vlen(M.vsub(a[i][k], b[i][k]))); return m; };
  const out = [], stab = [];
  for (const [mode, car, label] of [['partial', false, 'Partial + alvo em movimento'], ['passive', false, 'Passive (queda de 0,8 m)'], ['passive', true, 'Passive + carro a 6 m/s'], ['partial', true, 'Partial (alvo móvel) + carro a 6 m/s']]) {
    const r120 = run(120, mode, car), r60 = run(60, mode, car), r30 = run(30, mode, car), d60 = diff(r60.tr, r120.tr), d30 = diff(r30.tr, r120.tr);
    assert(Number.isFinite(d60) && Number.isFinite(d30)); if (car) { assert(r120.vmax < 40 && r120.wmax < 250 && r60.vmax < 40 && r30.vmax < 40, label + ': instável (v máx ' + r120.vmax.toFixed(1) + ' m/s, w máx ' + r120.wmax.toFixed(0) + ' rad/s)'); stab.push(label + ' v máx ' + r120.vmax.toFixed(1) + ' m/s, w máx ' + r120.wmax.toFixed(0) + ' rad/s'); } const tol = mode === 'partial' && car ? 0.03 : 0.005; assert(d60 < tol && d30 < tol, label + ': 30/60 Hz divergem de 120 Hz ' + (d30 * 100).toFixed(3) + '/' + (d60 * 100).toFixed(3) + ' cm'); out.push(label + ' 30 Hz ' + (d30 * 100).toFixed(3) + ' cm / 60 Hz ' + (d60 * 100).toFixed(3) + ' cm');
  }
  ok('invariância do rig (impulsos nos mesmos instantes, pelve/peito/cabeça vs 120 Hz): ' + out.join(' | ') + ' (meta do plano <= 3 cm; o Studio com Balance agora também fica <= 3 cm: controlador por tick fixo, ver test-balance seção I)');
  ok('cápsula de carro a 6 m/s contra rig Partial com alvo móvel estável (antes explodia, v até 1e40 m/s; causa: warm start das juntas sem o do contato com a pelve cinemática): ' + stab.join(' | '));
  // queda passiva de 0,8 m: penetração <= 2 cm (meta do plano, seção 13: clearance)
  const pr = mkRig(); startPhys(pr, 'passive', 0.8); let pen = 0, lowest = 9; for (let i = 0; i < 360; i++) { pr.step(1 / 120); pen = Math.max(pen, pr.state.penetration); for (const b of pr.bodies) for (const pt of b.pts) lowest = Math.min(lowest, b.p[1] + M.qrot(b.q, pt.l)[1] - pt.r); }
  assert(pen <= 0.02, 'penetração da queda de 0,8 m ' + (pen * 100).toFixed(2) + ' cm (> 2 cm)'); assert(lowest > -0.02, 'ponto mais baixo ' + lowest);
  const lift = [0.3, 0.5, 1.0, 1.5]; let worstLift = 0; for (const l of lift) { const r = mkRig(); startPhys(r, 'passive', l, [1.5, 0, 0]); let pm = 0; for (let i = 0; i < 360; i++) { r.step(1 / 120); pm = Math.max(pm, r.state.penetration); } worstLift = Math.max(worstLift, pm); assert(pm <= 0.02, 'queda de ' + l + ' m penetra ' + (pm * 100).toFixed(2) + ' cm'); }
  ok('queda passiva de 0,8 m: penetração máx ' + (pen * 100).toFixed(2) + ' cm (meta <= 2 cm; era 3,1 cm); quedas de 0,3/0,5/1,0/1,5 m com 1,5 m/s: pior ' + (worstLift * 100).toFixed(2) + ' cm');
}

/* ---------- N) Ragdoll: get-up só com a cápsula livre (CharCollide), arrastar/esperar, forçar no fim, flag e trace ---------- */
{
  globalThis.CharCollide = require('../js/gameplay/char-collide.js'); globalThis.PhysRig = PhysRig; globalThis.carGroundHeight = () => 0;
  const { Ragdoll: R } = require('../js/entities/ragdoll.js');
  const { CharTrace: CT0 } = require('../js/gameplay/char-trace.js'); const CT = CT0.create({ autoTick: false, recording: true, cap: 64 }); globalThis.CharTrace = CT;
  const lie = () => { const rig = mkRig(); startPhys(rig, 'passive', 0.15, [0, 0, 0]); for (let i = 0; i < 1500 && !rig.state.asleep; i++) rig.step(1 / 120); return { rig }; };
  const world = (boxes, circles) => ({ ground: () => 0, boxes: () => boxes, solid: () => false, circles: (x, z, r, out) => { for (const c of circles || []) out.push(c); } });
  const S = R.SPACE, dt = 1 / 60;
  // a) espaço livre: levanta já, sem empurrar
  { const h = lie(); R.setWorld(world([], [])); const p0 = h.rig.body('pelvis').p.slice(), g = R.getupGate(h, dt); assert(g.ok && !g.shifted && !g.forced, 'livre: levanta'); assert(M.vlen(M.vsub(h.rig.body('pelvis').p, p0)) < 1e-12, 'livre: não mexe no corpo'); }
  // b) parede fina atravessando o corpo: o corpo se arrasta (sem teleporte) até o ponto livre e então levanta
  { const h = lie(); const p0 = h.rig.body('pelvis').p.slice(); R.setWorld(world([{ x0: p0[0] - 0.1, x1: p0[0] + 0.1, z0: p0[2] - 3, z1: p0[2] + 3, h: 3 }], []));
    let frames = 0, maxStep = 0, last = p0.slice(), crawling = 0, res; for (; frames < 600; frames++) { res = R.getupGate(h, dt); const p = h.rig.body('pelvis').p; maxStep = Math.max(maxStep, Math.hypot(p[0] - last[0], p[2] - last[2])); last = p.slice(); if (res.ok) break; if (res.crawling) crawling++; }
    const moved = Math.hypot(last[0] - p0[0], last[2] - p0[2]); assert(res.ok && !res.forced, 'chegou ao ponto livre e levantou (sem forçar)'); assert(crawling > 10 && moved > 0.3, 'arrastou-se ' + moved.toFixed(2) + ' m em ' + crawling + ' quadros'); assert(maxStep <= S.crawlSpeed * dt + 1e-9 + S.shiftMax, 'sem teleporte (passo máx ' + maxStep.toFixed(3) + ' m)'); assert(R.freeAt(R.world(), last[0], last[2], S.R), 'posição final livre');
    ok('get-up bloqueado por parede: arrastou-se ' + moved.toFixed(2) + ' m em ' + (crawling * dt).toFixed(1) + ' s (' + S.crawlSpeed + ' m/s, passo máx ' + (maxStep * 100).toFixed(2) + ' cm/quadro, sem teleporte), cápsula livre ao levantar'); }
  // c) carro (círculo) em cima: arrasta-se para fora
  { const h = lie(); const p0 = h.rig.body('pelvis').p.slice(); R.setWorld(world([], [{ x: p0[0], z: p0[2], r: 1.2, kind: 'car' }])); let ok2 = false, n = 0; for (; n < 900; n++) { const g = R.getupGate(h, dt); if (g.ok) { ok2 = true; break; } } assert(ok2, 'saiu de baixo do carro'); const p = h.rig.body('pelvis').p; assert(Math.hypot(p[0] - p0[0], p[2] - p0[2]) > 0.6, 'afastou-se do círculo do carro'); }
  // d) poço sem saída (nenhum ponto livre até crawlMax): espera waitMax s e então levanta forçado (nunca trava), contado em stats
  { const h = lie(); const p0 = h.rig.body('pelvis').p.slice(); const forced0 = R.stats.getupForced, blocked0 = R.stats.getupBlocked;
    R.setWorld(world([{ x0: p0[0] - 8, x1: p0[0] + 8, z0: p0[2] - 8, z1: p0[2] + 8, h: 3 }], [])); let n = 0, res, waited = 0; for (; n < 2000; n++) { res = R.getupGate(h, dt); if (res.ok) break; if (res.waiting) waited++; }
    assert(res.ok && res.forced, 'forçou o get-up'); assert(n * dt >= S.waitMax - dt && n * dt < S.waitMax + 0.5, 'esperou waitMax (' + (n * dt).toFixed(2) + ' s)'); assert(R.stats.getupForced === forced0 + 1 && R.stats.getupBlocked === blocked0 + 1, 'stats contam o bloqueio e o forçado'); finite(h.rig);
    ok('get-up sem saída: espera ' + (n * dt).toFixed(1) + ' s (waitMax ' + S.waitMax + ') e levanta forçado no lugar despenetrado, 1 bloqueio e 1 forçado em Ragdoll.stats'); }
  // e) empurrão instantâneo pequeno (<= shiftMax): sem esperar
  { const h = lie(); const p0 = h.rig.body('pelvis').p; R.setWorld(world([{ x0: p0[0] + 0.3, x1: p0[0] + 1, z0: p0[2] - 2, z1: p0[2] + 2, h: 3 }], [])); const g = R.getupGate(h, dt); assert(g.ok && g.shifted > 0 && g.shifted <= S.shiftMax + 1e-9, 'encosta na parede: ajusta ' + (g.shifted * 100).toFixed(0) + ' cm e levanta'); }
  R.setWorld(null);
  // f) flag 'ragdoll' do CharTrace desliga o início do ragdoll; telemetria vai para o trace do jogador
  { assert(R.canStart(0, 0) === true, 'canStart com a flag ligada'); CT.setFlag('ragdoll', false, { reason: 'test' }); assert(R.canStart(0, 0) === false, 'flag ragdoll desligada: não começa'); CT.setFlag('ragdoll', true, { reason: 'test' }); assert(R.canStart(0, 0) === true);
    const rig = mkRig(); startPhys(rig, 'passive', 0.5, [1, 0, 0]); for (let i = 0; i < 30; i++) rig.step(1 / 120); const h = { rig };
    CT.claim('player', 'ragdoll', { mode: 'Passive', dt: 1 / 60, pos: [0, 0, 0] }); R.noteTrace(h, 'player'); const fr = CT.endTick(1 / 60)[0];
    assert(fr && Number.isFinite(fr.torqueSaturation) && fr.jointErrors.length === 13 && fr.jointErrors.every(e => e.joint && Number.isFinite(e.err)), 'frame do trace com torqueSaturation e jointErrors'); assert(fr.violations.length === 0, 'sem violações: ' + fr.violations);
    ok('flag ragdoll respeitada em Ragdoll.canStart; trace do jogador recebe torqueSaturation e jointErrors (13 juntas) do rig via CharTrace.note, 0 violações'); }
}

console.log('todos os testes do rig físico passaram');
