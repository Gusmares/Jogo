/* NEON ENGINE — Character Studio: LABORATÓRIO (núcleo puro, sem DOM/THREE; roda no editor e em Node: engine/tools/test-char-studio.js).
   É a "cena mínima com rig conhecido" do plano (character_dynamics_v2_lab.html, seções 3, 11 e 13): um humanoide de teste que roda os sistemas REAIS do jogo —
   PhysRig (rig físico), Balance (equilíbrio), CharTrace (dono do root, trace por tick, flags, replay, export) — em passo fixo, sem nenhuma simulação própria.
   Nada aqui é ilustrativo: os números do Studio saem de rig.bodies/joints/contacts, Balance.ctl, CharTrace.frames e dos tempos medidos de cada etapa.

     CharLab.create({ PhysRig, Balance, CharTrace }, { height, mass, profile, hz, seed, mode, drop, entity, cap }) -> lab
     modos (autoridade, seção 4 do plano): 'balance' (Partial + controlador de equilíbrio), 'animated', 'active' (exige a flag activeRagdoll), 'passive' (exige a flag ragdoll)
     lab.advance(segundos)   acumula e roda ticks de 1/hz (passo fixo)      lab.stepFrames(n)  n ticks exatos        lab.impulse({ body, dir, dv, point })  impulso de teste
     lab.snapshot()          dados de depuração (poses, colisores, juntas, contatos, CoM, base de apoio, forças, erros, escritor por osso)
     lab.metrics()  lab.perf()  lab.export*()  lab.baselineDiff(a, b)   CharLab.runReplay(env, opts, events, duration, hz)  CharLab.invariance(...)  CharLab.applyRigOverrides(PhysRig, overrides) */
'use strict';
(function (root) {
  const TICK_HZ = 120, H120 = 1 / TICK_HZ;      // tick fixo do rig e do Balance: eventos do laboratório são agendados em ticks de 1/120 s, em qualquer taxa de quadros
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const vlen = a => Math.hypot(a[0], a[1], a[2]);
  const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
  const r4 = x => Math.round(x * 1e4) / 1e4;
  const pct = (arr, p) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const MODES = ['balance', 'animated', 'active', 'passive'];
  const MODE_LABEL = { balance: 'Partial (equilíbrio)', animated: 'Animated', active: 'Active', passive: 'Passive' };
  const BODIES = ['pelvis', 'abdomen', 'chest', 'head', 'lupperarm', 'lforearm', 'rupperarm', 'rforearm', 'lthigh', 'lcalf', 'lfoot', 'rthigh', 'rcalf', 'rfoot'];
  const DIRS = { frente: [0, 0, 1], tras: [0, 0, -1], esquerda: [1, 0, 0], direita: [-1, 0, 0], cima: [0, 1, 0], baixo: [0, -1, 0] };
  /* ligações do esqueleto para desenhar (osso a osso) */
  const SKEL_LINES = [['pelvis', 'spine'], ['spine', 'spine1'], ['spine1', 'neck'], ['neck', 'head'],
    ['spine1', 'lupperarm'], ['lupperarm', 'lforearm'], ['lforearm', 'lhand'], ['spine1', 'rupperarm'], ['rupperarm', 'rforearm'], ['rforearm', 'rhand'],
    ['pelvis', 'lthigh'], ['lthigh', 'lcalf'], ['lcalf', 'lfoot'], ['lfoot', 'ltoe'], ['pelvis', 'rthigh'], ['rthigh', 'rcalf'], ['rcalf', 'rfoot'], ['rfoot', 'rtoe']];
  const OWNER_OF = { balance: 'balance', animated: 'locomotion', active: 'balance', passive: 'ragdoll' };
  const STATE_MODE = { stand: 'Partial', absorb: 'Partial', step: 'Partial', support: 'Partial', fall: 'Active', impact: 'Passive', ground: 'Passive', recover: 'Recovery' };

  /* aplica overrides de data/character-config.json (mesma regra do character-core) nos objetos reais do PhysRig; devolve a função que restaura */
  function applyRigOverrides(P, rigCfg) {
    const saved = [], clone = v => JSON.parse(JSON.stringify(v));
    for (const [name, o] of Object.entries((rigCfg && rigCfg.joints) || {})) {
      const j = P.JOINT_DEFS.find(x => x.n === name); if (!j) continue; saved.push([j, clone(j)]);
      if (o.str !== undefined) j.str = o.str; if (o.lo !== undefined) j.lo = o.lo; if (o.hi !== undefined) j.hi = o.hi; if (o.lim) j.lim = Object.assign({}, j.lim, clone(o.lim));
    }
    for (const [pn, regs] of Object.entries((rigCfg && rigCfg.profiles) || {})) {
      const p = P.PROFILES[pn]; if (!p) continue; saved.push([p, clone(p)]);
      for (const [rg, v] of Object.entries(regs)) if (p[rg]) Object.assign(p[rg], v);
    }
    return () => { for (const [obj, snap] of saved.reverse()) { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, snap); } };
  }

  function create(env, opts) {
    const { PhysRig: P, Balance: B, CharTrace: CT } = env;
    if (!P || !B || !CT || !CT.create) throw new Error('CharLab: PhysRig, Balance e CharTrace são necessários');
    const O = Object.assign({ height: 1.75, mass: 75, profile: 'default', hz: 120, seed: 1, mode: 'balance', drop: 1.0, entity: 'lab', cap: 8000 }, opts || {});
    const M = P.math, flat = () => 0;
    const trace = CT.create({ cap: O.cap, seed: O.seed, autoTick: false, recording: true });
    const L = { opts: O, trace, MODES, MODE_LABEL, BODIES, DIRS, SKEL_LINES };
    let sk, rig, base, bc, c0, tickN = 0, tAcc = 0, accum = 0, fine = 0, fineAcc = 0, final = {}, baseNow = {}, events = [], rows = [], forces = [], injectOwner = false, cpuRing = {}, nanCount = 0;
    let lastRecover = null, finalFull = {}, errs = {}, flags = { balance: true, ragdoll: true, activeRagdoll: false, trace: true, footIK: true, lookIK: true, handIK: true, warp: true, interactions: true };
    let cpuStage = { rig: 0, balance: 0 }, penMax = 0, satMax = 0, eMin = Infinity, eMax = -Infinity, minMargin = Infinity, falls = 0, steps = 0, lastEventsCount = 0;
    const ringPush = (name, v) => { const a = cpuRing[name] || (cpuRing[name] = []); a.push(v); if (a.length > 1200) a.shift(); };
    const effMode = () => {
      let m = O.mode;
      if (m === 'passive' && !flags.ragdoll) m = 'animated';
      if (m === 'active' && !flags.activeRagdoll) m = 'animated';
      return m;
    };
    L.effectiveMode = effMode;

    function build() {
      sk = P.humanoid(O.height); rig = P.create(sk, { ground: flat, profile: O.profile, mass: O.mass, scale: O.height / 1.75 });
      base = P.clonePose(sk.bones); rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60);
      const origStep = rig.step.bind(rig); rig.step = dt => { const t = now(); const r = origStep(dt); cpuStage.rig += now() - t; return r; };      // mede só esta instância
      bc = null; c0 = null; final = {}; baseNow = P.clonePose(base); finalFull = {}; errs = {}; lastRecover = null;
      const m = effMode();
      if (m === 'balance' && flags.balance) { bc = B.attach(rig, sk, { ground: flat, groundY: 0 }); c0 = bc.ctl.c.slice(); }
      else if (m === 'passive') { rig.translate([0, O.drop, 0]); rig.setMode('passive'); }
      else if (m === 'active') { rig.setMode('active'); rig.setSupport(1); }
      else if (m === 'balance') rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 });      // flag balance desligada: Partial sem controlador
      else rig.setMode('animated');
    }
    const placed = () => {                                  // pose da animação acompanhando o CoM do controlador (igual ao cenário balance.push da API)
      const p = P.clonePose(base); if (!bc) return p;
      const dx = bc.ctl.c[0] - c0[0], dz = bc.ctl.c[1] - c0[1]; for (const n in p) { p[n].p[0] += dx; p[n].p[2] += dz; } return p;
    };
    function settle() { if (!bc || !flags.balance) return; for (let i = 0; i < Math.round(0.4 * 120); i++) { bc.frame(1 / 120, placed()); bc.events.length = 0; } cpuStage.rig = 0; }

    L.reset = function (patch) {
      if (patch) Object.assign(O, patch);
      tickN = 0; tAcc = 0; accum = 0; fine = 0; fineAcc = 0; events = []; rows = []; sched = null; forces = []; cpuRing = {}; nanCount = 0; penMax = 0; satMax = 0; eMin = Infinity; eMax = -Infinity; minMargin = Infinity; falls = 0; steps = 0; injectOwner = false;
      cpuStage = { rig: 0, balance: 0 }; trace.clear(); build(); settle(); L.paused = L.paused === undefined ? false : L.paused;
      L.snap = null; return L;
    };
    L.paused = false; L.speed = 1;

    L.setFlags = function (f, resetAfter) {
      let changed = false;
      for (const k of Object.keys(f || {})) { if (flags[k] !== !!f[k]) { flags[k] = !!f[k]; changed = true; } try { if (trace.flags()[k] !== undefined) trace.setFlag(k, !!f[k], { reason: 'character-studio' }); } catch (e) { /* flag desconhecida */ } }
      if (changed && resetAfter !== false) L.reset();
      return changed;
    };
    L.flags = () => Object.assign({}, flags);
    L.setMode = m => { if (!MODES.includes(m)) throw new Error('modo inválido: ' + m); return L.reset({ mode: m }); };
    L.setProfile = p => L.reset({ profile: p });
    L.setHz = hz => L.reset({ hz });

    /* ---------------- impulsos de teste (entrada registrada para replay) ---------------- */
    L.impulse = function (o) {
      o = o || {}; const body = o.body || 'chest'; if (!BODIES.includes(body)) throw new Error('corpo desconhecido: ' + body);
      let d = typeof o.dir === 'string' ? DIRS[o.dir] : o.dir; if (!d) d = DIRS.frente; const dl = vlen(d) || 1, dv = o.dv === undefined ? 1.0 : o.dv;
      const J = [d[0] / dl * dv * rig.massTotal, d[1] / dl * dv * rig.massTotal, d[2] / dl * dv * rig.massTotal];
      return applyEvent({ tick: tickN, t: r4(fine / TICK_HZ), ft: fine, body, J: J.map(r4), point: o.point || null, dv, dir: d.map(x => r4(x / dl)) });
    };
    function applyEvent(ev) {
      const m = effMode(); let applied = true, reason = null; const pt = ev.point || rig.body(ev.body).p.slice();
      if (m === 'animated') { applied = false; reason = 'modo Animated: a animação manda, o impulso não tem efeito físico'; }
      else if (m === 'balance' && bc) bc.hit(ev.J, pt, ev.body);
      else rig.applyImpulse(ev.body, ev.J, pt);
      const rec = Object.assign({}, ev, { applied, reason }); events.push(rec); forces.push({ at: pt.slice(), vec: ev.J.map(x => x / rig.massTotal), kind: 'impulse', label: ev.body, age: 0, J: vlen(ev.J) });
      if (events.length > 500) events.shift(); return rec;
    }
    L.events = () => events.map(e => Object.assign({}, e));
    /* reprodução ao vivo: aplica os impulsos de uma sessão gravada nos instantes certos (mesma taxa: pelo número do tick; outra taxa: pelo tempo) */
    let sched = null;
    const ftOf = e => e.ft !== undefined ? e.ft : Math.round(e.t * TICK_HZ);      // instante do evento em ticks de 1/120 s (independe da taxa em que foi gravado)
    L.schedule = (evs) => { sched = evs ? { list: evs.slice().sort((a, b) => ftOf(a) - ftOf(b) || a.t - b.t), i: 0 } : null; };
    L.scheduled = () => !!sched && sched.i < sched.list.length;
    function runSchedule() { if (!sched) return; while (sched.i < sched.list.length) { const e = sched.list[sched.i]; if (ftOf(e) > fine) break; sched.i++; L.impulse({ body: e.body, dir: e.dir, dv: e.dv, point: e.point }); } }
    /* tempo do quadro em ticks de 1/120 s: antes de cada tick roda o agendamento (impulsos entram entre ticks, nunca no meio de um) */
    function fineTicks(dt, fn) { fineAcc += dt; const n = Math.floor((fineAcc + 1e-9) / H120); fineAcc = Math.max(0, fineAcc - n * H120); for (let i = 0; i < n; i++) { runSchedule(); fine++; if (fn) fn(); } return n; }
    L.randomImpulse = function (seed, dvMax) {                         // direção/corpo vindos de CharTrace.rng(seed): reproduzível
      const r = CT.create({ seed }).rng(seed + events.length), body = ['chest', 'head', 'pelvis', 'abdomen'][Math.floor(r() * 4)], a = r() * Math.PI * 2;
      return L.impulse({ body, dir: [Math.sin(a), 0, Math.cos(a)], dv: 0.4 + r() * ((dvMax || 2.5) - 0.4) });
    };
    L.injectDoubleOwner = () => { injectOwner = true; };           // teste do verificador de root owner: 2º escritor no próximo tick
    L.recover = function () {
      if (!bc || bc.state() !== 'ground') return { ok: false, reason: 'só dá para levantar no estado ground (o equilíbrio leva até lá depois de uma queda)' };
      const f = bc.beginRecovery(0.6); lastRecover = { facing: f, t: tAcc }; return { ok: !!f, facing: f };
    };

    /* ---------------- um tick fixo ---------------- */
    function simTick() {
      const dt = 1 / O.hz, m = effMode(), T0 = now(); cpuStage.rig = 0; cpuStage.balance = 0;
      let stage = 'balance', finalOut = null;
      baseNow = placed();
      if (m === 'balance' && flags.balance && bc) {
        const t1 = now();
        if (lastRecover) { const pel = rig.body('pelvis').p, p = P.clonePose(base), dx = pel[0] - base.pelvis.p[0], dz = pel[2] - base.pelvis.p[2]; for (const n in p) { p[n].p[0] += dx; p[n].p[2] += dz; } baseNow = p; fineTicks(dt); const out = bc.recoverFrame(dt, p); finalOut = rig.writePose({}, 1); if (out) { bc.finish([[p.lfoot.p[0], p.lfoot.p[1], p.lfoot.p[2]], [p.rfoot.p[0], p.rfoot.p[1], p.rfoot.p[2]]], [pel[0], pel[2]]); lastRecover = null; } }
        else finalOut = bc.frame(dt, baseNow, () => { runSchedule(); fine++; });
        cpuStage.balance = Math.max(0, now() - t1 - cpuStage.rig); stage = 'balance';
        for (const e of bc.events.splice(0)) { if (e.type === 'fall') falls++; if (e.type === 'step') steps++; }
      } else if (m === 'balance') { rig.setTargetPose(baseNow, dt); fineTicks(dt, () => rig.step(H120)); finalOut = rig.writePose({}, 1); stage = 'rig'; }
      else if (m === 'animated') { rig.setTargetPose(baseNow, dt); fineTicks(dt, () => rig.step(H120)); finalOut = Object.assign({}, baseNow); stage = 'rig'; }
      else if (m === 'active') { rig.setTargetPose(baseNow, dt); fineTicks(dt, () => rig.step(H120)); finalOut = rig.writePose({}, 1); stage = 'rig'; }
      else { fineTicks(dt, () => rig.step(H120)); finalOut = rig.writePose({}, 1); stage = 'rig'; }
      final = finalOut || {};
      /* composição: o rig só escreve 14 ossos; o resto (pescoço, mãos, dedos do pé) segue a animação, como no jogo */
      finalFull = {}; for (const n in baseNow) finalFull[n] = final[n] ? final[n] : baseNow[n];
      const T1 = now();
      /* medições reais deste tick */
      let finite = true; for (const b of rig.bodies) { for (const k of ['p', 'v', 'w', 'q']) for (const x of b[k]) if (!Number.isFinite(x)) finite = false; }
      if (!finite) nanCount++;
      const pel = rig.body('pelvis').p, com = rig.com(), pen = rig.state.penetration || 0, en = rig.energy(), sat = jointStats().maxSat;
      penMax = Math.max(penMax, pen); satMax = Math.max(satMax, sat); if (Number.isFinite(en)) { eMin = Math.min(eMin, en); eMax = Math.max(eMax, en); }
      let margin = null, bstate = null; if (bc) { const st = bc.ctl.stability ? bc.ctl.stability() : null; if (st) { margin = st.margin; minMargin = Math.min(minMargin, margin); } bstate = bc.state(); }
      const errList = poseErrors(); errs = errList.byBone;
      const owner = OWNER_OF[m], mode = m === 'balance' ? (STATE_MODE[bstate] || 'Partial') : m === 'animated' ? 'Animated' : m === 'active' ? 'Active' : 'Passive';
      const cs = rig.contacts().map(c => ({ body: c.body, force: r4(c.force), kind: c.kind }));
      const info = { mode, dt, pos: pel, locomotionState: bstate || m, input: events.length && events[events.length - 1].tick === tickN ? { impulse: events[events.length - 1].body, dv: events[events.length - 1].dv } : null,
        desiredVelocity: [0, 0, 0], resolvedVelocity: com.v, contacts: cs, torqueSaturation: sat,
        footErrors: [{ foot: 'L', err: r4(errs.lfoot ? errs.lfoot.pos : 0) }, { foot: 'R', err: r4(errs.rfoot ? errs.rfoot.pos : 0) }],
        jointErrors: errList.joints, cpuTimes: [{ name: stage === 'balance' ? 'balance' : 'rig', ms: r4(stage === 'balance' ? cpuStage.balance : 0) }, { name: 'rig.step', ms: r4(cpuStage.rig) }] };
      const poseList = []; for (const n in final) poseList.push(final[n].q); info.pose = poseList;
      trace.claim(O.entity, owner, info);
      if (injectOwner) { injectOwner = false; trace.claim(O.entity, owner === 'ragdoll' ? 'locomotion' : 'ragdoll', { mode }); }
      const frs = trace.endTick(dt);
      const T2 = now(), tc = T2 - T1;
      ringPush('rig.step', cpuStage.rig); ringPush('balance', cpuStage.balance); ringPush('trace+telemetria', tc); ringPush('total', T2 - T0);
      const row = { tick: tickN + 1, t: r4(tAcc + dt), state: bstate || '', mode, owner, pelvisX: r4(pel[0]), pelvisY: r4(pel[1]), pelvisZ: r4(pel[2]), comX: r4(com.p[0]), comY: r4(com.p[1]), comZ: r4(com.p[2]),
        vx: r4(com.v[0]), vy: r4(com.v[1]), vz: r4(com.v[2]), margin: margin === null ? '' : r4(margin), energy: r4(en), maxSat: r4(sat), contacts: cs.length, penetration: r4(pen), poseErrMax: r4(errList.maxPos), violations: frs.length ? frs[0].violations.join('+') : '', cpuMs: r4(T2 - T0) };
      rows.push(row); if (rows.length > O.cap) rows.shift();
      tickN++; tAcc += dt; for (const f of forces) f.age += dt; while (forces.length && forces[0].age > 1.2) forces.shift();
      L.snap = null;
    }
    L.tick = () => tickN; L.time = () => tAcc;
    L.advance = function (secs) {
      if (L.paused) return 0; accum += Math.min(secs, 0.25) * L.speed; const dt = 1 / O.hz; let n = 0;
      while (accum >= dt - 1e-9 && n < 600) { simTick(); accum -= dt; n++; }
      return n;
    };
    L.stepFrames = function (n) { n = n || 1; for (let i = 0; i < n; i++) simTick(); return tickN; };

    /* ---------------- leitura para depuração ---------------- */
    function writerOf(bone) {                              // quem escreve o osso neste tick: animação, física, IK ou mistura
      const m = effMode(); if (m === 'animated') return 'anim';
      const body = rig.bodies.find(b => b.bone === bone); if (!body) return 'anim';
      if (m === 'passive' || m === 'active') return 'physics';
      const s = bc ? bc.state() : 'stand';
      if (s === 'fall' || s === 'impact' || s === 'ground') return 'physics';
      if (s === 'recover') return 'blend';
      if (bc && bc.ctl.out && bc.ctl.out.hands && /hand|forearm|upperarm/.test(bone)) return 'ik';
      if (bc && s === 'step' && /foot|calf|thigh/.test(bone)) return 'ik';
      return rig.phys[body.region] > 0.001 ? 'physics' : 'anim';
    }
    const qang = (a, b) => 2 * Math.acos(clamp(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]), 0, 1));
    function poseErrors() {
      const byBone = {}, joints = []; let maxPos = 0, maxAng = 0;
      for (const n in final) {
        const b = baseNow[n], f = final[n]; if (!b || !f) continue;
        const pe = Math.hypot(f.p[0] - b.p[0], f.p[1] - b.p[1], f.p[2] - b.p[2]), ae = qang(f.q, b.q);
        byBone[n] = { pos: pe, ang: ae }; maxPos = Math.max(maxPos, pe); maxAng = Math.max(maxAng, ae); joints.push({ joint: n, err: r4(ae) });
      }
      return { byBone, joints, maxPos, maxAng };
    }
    function jointStats() {
      const h = 1 / 120 / rig.substeps; let maxSat = 0; const out = [];
      for (const j of rig.joints) {
        let ang, usage = 0, lim;
        try { ang = rig.jointAngles(j); } catch (e) { ang = {}; }
        if (j.hinge) { usage = ang.flex >= 0 ? (j.hi > 1e-6 ? ang.flex / j.hi : 0) : (j.lo < -1e-6 ? ang.flex / j.lo : 0); lim = { lo: j.lo, hi: j.hi }; }
        else { const Lm = j.lim, lx = ang.sx >= 0 ? Lm.x[1] : -Lm.x[0], ly = ang.sy >= 0 ? Lm.y[1] : -Lm.y[0], tw = ang.twist >= 0 ? Lm.tw[1] : -Lm.tw[0]; usage = Math.max(Math.hypot(ang.sx / (lx || 1), ang.sy / (ly || 1)), Math.abs(ang.twist) / (tw || 1)); lim = { x: Lm.x.slice(), y: Lm.y.slice(), tw: Lm.tw.slice() }; }
        const accM = j.accM || [0, 0, 0], cap = j.cap || 0, mag = vlen(accM);
        const sat = j.sat !== undefined ? j.sat : (cap > 1e-9 && j.mOn ? mag / cap : 0), torque = j.torque !== undefined ? j.torque : (j.mOn ? mag / h : 0);
        maxSat = Math.max(maxSat, sat);
        out.push({ name: j.name, a: j.a.name, b: j.b.name, region: j.region, hinge: !!j.hinge, str: j.str, angle: ang, lim, usage: clamp(usage, 0, 2), torque, maxTorque: j.maxT || 0, sat: clamp(sat, 0, 1.5), muscle: !!j.mOn });
      }
      return { list: out, maxSat };
    }
    L.snapshot = function () {
      if (L.snap) return L.snap;
      const com = rig.com(), mode = effMode(), bstate = bc ? bc.state() : null, st = bc && bc.ctl.stability ? bc.ctl.stability() : null;
      const copy = pose => { const o = {}; for (const n in pose) o[n] = { p: pose[n].p.slice(), q: pose[n].q.slice() }; return o; };
      const js = jointStats(), joints = js.list.map((j, i) => { const rj = rig.joints[i], A = rj.a, anchor = M.vadd(A.p, M.qrot(A.q, rj.rA)); return Object.assign(j, { anchor, axis: M.qrot(A.q, rj.hinge ? rj.hA : rj.e1), axis2: rj.hinge ? M.qrot(A.q, rj.pu) : M.qrot(A.q, rj.e2) }); });
      const bodies = rig.bodies.map(b => ({ name: b.name, bone: b.bone, shape: b.shape, p: b.p.slice(), q: b.q.slice(), r: b.r, L: b.L, segL: b.segL.slice(), dims: b.dims ? { hw: b.dims.hw, hh: b.dims.hh, hd: b.dims.hd, eS: b.dims.eS.slice(), eU: b.dims.eU.slice(), eF: b.dims.eF.slice() } : null,
        mass: b.mass, region: b.region, kin: !!b.kin, speed: vlen(b.v), writer: writerOf(b.bone), Il: b.Il.slice(0, 9) }));
      const writers = {}; for (const n in baseNow) writers[n] = writerOf(n);
      const ctl = bc ? bc.ctl : null, out = ctl ? ctl.out : null;
      const hands = out && out.hands ? out.hands.map(h => ({ side: h.side, target: h.target.slice() })) : [];
      const feet = ctl ? ctl.feet.map((f, i) => ({ foot: i ? 'R' : 'L', p: f.p.slice(), planted: !!f.planted, swing: !!f.swing })) : [];
      const contacts = rig.contacts().map(c => ({ body: c.body, point: c.point.slice(), normal: c.normal.slice(), force: c.force, kind: c.kind }));
      const fr = trace.frames(O.entity, 1)[0] || null;
      const mom = rig.momentum();
      L.snap = { tick: tickN, t: tAcc, hz: O.hz, mode, wantedMode: O.mode, owner: OWNER_OF[mode], controlMode: fr ? fr.controlMode : null, state: bstate, rigMode: rig.state.mode, asleep: !!rig.state.asleep,
        base: copy(baseNow), final: copy(finalFull), bodies, joints, contacts, writers, errors: errs, hands, feet,
        com: { p: com.p.slice(), v: com.v.slice(), mass: com.mass }, xi: st ? st.xi.slice() : null, margin: st ? st.margin : null, support: st ? st.poly.map(p => p.slice()) : [], full: ctl ? (() => { const b = ctl._base(false, null); return b.full.map(p => p.slice()); })() : [],
        forces: forces.map(f => ({ at: f.at.slice(), vec: f.vec.slice(), kind: f.kind, label: f.label, age: f.age, J: f.J })),
        energy: rig.energy(), momentum: { linear: mom.linear.slice(), angular: mom.angular.slice() }, penetration: rig.state.penetration || 0, simSteps: rig.state.steps, frame: fr,
        flags: Object.assign({}, flags), recovering: !!lastRecover, root: { owner: OWNER_OF[mode], pelvis: rig.body('pelvis').p.slice() } };
      return L.snap;
    };

    L.rows = () => rows.slice();
    L.metrics = function () {
      const s = trace.stats(), tot = cpuRing.total || [];
      return { ticks: tickN, seconds: r4(tAcc), hz: O.hz, mode: effMode(), finalState: bc ? bc.state() : null, falls, steps, minMargin: Number.isFinite(minMargin) ? r4(minMargin) : null, maxTorqueSaturation: r4(satMax), penetrationCm: r4(penMax * 100),
        nan: nanCount, energyGain: eMin === Infinity ? 0 : r4(Math.max(0, eMax - eMin)), rootOwnerOk: s.rootOwnerOk, violations: s.violations, cpuP95Ms: r4(pct(tot, 0.95)), events: events.length };
    };
    L.perf = function () {
      const out = {}; for (const k of Object.keys(cpuRing)) { const a = cpuRing[k]; out[k] = { n: a.length, p50: r4(pct(a, 0.5)), p95: r4(pct(a, 0.95)), p99: r4(pct(a, 0.99)), last: r4(a[a.length - 1] || 0) }; }
      const sn = rig; return { stages: out, counts: { bodies: sn.bodies.length, joints: sn.joints.length, contacts: sn.contacts().length, ikChains: bc && bc.ctl.out && bc.ctl.out.hands ? bc.ctl.out.hands.length + 2 : 0, events: events.length, trace: trace.frames(O.entity).length, steps: sn.state.steps } };
    };
    L.traceFrames = n => trace.frames(O.entity, n);
    L.exportJSON = function () {
      const o = trace.toObject({ entityId: O.entity }); o.lab = { opts: Object.assign({}, O), events: L.events(), metrics: L.metrics(), flags: L.flags(), rows: rows.length };
      return JSON.stringify(o);
    };
    L.exportCSV = () => trace.exportCSV({ entityId: O.entity });
    L.exportTelemetryCSV = function () {
      if (!rows.length) return ''; const cols = Object.keys(rows[0]), q = v => { v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      return cols.join(',') + '\n' + rows.map(r => cols.map(c => q(r[c])).join(',')).join('\n') + '\n';
    };
    L.signature = () => trace.signature(trace.frames(O.entity));
    L.dispose = () => { rig = null; bc = null; };
    L.reset();
    return L;
  }

  /* ---------------- replay determinístico: refaz a sessão do zero com os mesmos eventos, em qualquer taxa ---------------- */
  function runReplay(env, opts, events, duration, hz) {
    const lab = create(env, Object.assign({}, opts, { hz })), dt = 1 / hz, total = Math.round(duration / dt);
    lab.schedule(events);      // eventos em ticks de 1/120 s (ft), aplicados entre ticks do rig/Balance: a taxa de quadros não muda o instante do golpe
    lab.stepFrames(total);
    return { lab, frames: lab.traceFrames(), signature: lab.signature(), metrics: lab.metrics() };
  }
  function invariance(env, opts, events, duration, tol) {
    const CT = env.CharTrace, rates = [30, 60, 120], runs = rates.map(hz => runReplay(env, opts, events, duration, hz)), ref = CT.create({}).trajectory(runs[2].frames);
    return { tol: tol === undefined ? 0.03 : tol, rates, results: runs.map((r, k) => { const c = CT.create({}).compareTrajectories(CT.create({}).trajectory(r.frames), ref, tol); return { hz: rates[k], maxErr: r4(c.maxErr), at: r4(c.at), ok: c.ok, finalState: r.metrics.finalState, falls: r.metrics.falls, nan: r.metrics.nan }; }) };
  }
  function baselineDiff(a, b) {
    const out = []; for (const k of new Set([...Object.keys(a || {}), ...Object.keys(b || {})])) { const x = a && a[k], y = b && b[k]; if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ key: k, baseline: x === undefined ? null : x, now: y === undefined ? null : y, delta: typeof x === 'number' && typeof y === 'number' ? r4(y - x) : null }); }
    return out;
  }

  const CharLab = { create, runReplay, invariance, baselineDiff, applyRigOverrides, MODES, MODE_LABEL, BODIES, DIRS, SKEL_LINES };
  root.CharLab = CharLab;
  if (typeof module === 'object' && module.exports) module.exports = CharLab;
})(typeof globalThis !== 'undefined' ? globalThis : this);
