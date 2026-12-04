/* NEON COAST — Character Dynamics V2, pacote P2: CharacterRuntime + ORDEM DO FRAME (divergência 6 do P1).
   Plano: character_dynamics_v2_lab.html, seção 4 (Intent > Planner > Base pose > Motor > Targets > Physics > Pose), seção 12 (CharacterRuntime / TraceFrame),
   seção 13 (root owner = 1 por tick; input -> primeiro movimento resolvido <= 2 ticks físicos; invariância 30/60/120 Hz).
   Núcleo PURO (Node: `require`, tools/test-char-collide.js, `npm run test:char-collide`). Usa Locomotion (planner), CharCollide (motor) e CharTrace (claim/note), todos opcionais no teste.

   CharacterRuntime { entityId, locomotionState, controlMode, rootOwner, contacts, velocities:{desired,resolved}, interactionToken }  + frame, ticks, stage, violations, inputLatencyTicks.

   ORDEM DO FRAME (STAGES), uma vez por quadro:  intent -> [ por tick físico (<= 1/120 s): planner -> motor -> physics ] -> base -> targets -> pose, onde base/targets/pose são do player-model
   (clipe/locomoção, depois alvos de IK, depois render; ganchos enter('base'), enter('targets'), enter('pose')). enter(nome) fora de ordem vira violação 'stage-order'.
     intent   Locomotion.intent (teclas + câmera -> direção; sem filtro)            planner  Locomotion.step (velocidade desejada, massa, giro; 1 subpasso por tick)
     motor    CharCollide.move (sweep de cápsula, slide, step-up) = velocidade RESOLVIDA   physics  CharCollide.vertical (gravidade, step-down, landing)
   Um único dono de root por quadro: claim(owner, mode) -> CharTrace.claim; segundo dono distinto no mesmo quadro = violação 'multi-owner' (também em rt.violations).
   Campos de trace que este módulo preenche (end()): desiredVelocity (planner), resolvedVelocity (motor + vy), contacts (obstáculos + chão), cpuTimes (por estágio)
   e extra { stages, ticks, inputLatencyTicks, step, blocked }. Latência de input: ticks físicos entre a intenção ser amostrada e o primeiro deslocamento resolvido >= LAT_EPS. */
'use strict';
(function (scope) {
  const STAGES = ['intent', 'planner', 'motor', 'physics', 'base', 'targets', 'pose'];   // HTML: Intent > Planner > Base > Motor > Targets > Physics > Pose (aqui base/targets/pose vêm DEPOIS do motor: a raiz do clipe é ignorada, a pose segue o deslocamento resolvido)
  const CFG = { SUB: 1 / 120, LAT_EPS: 1e-4, MAX_TICKS: 24 };
  const IDX = {}; STAGES.forEach((s, i) => { IDX[s] = i; });
  const now = () => typeof performance !== 'undefined' && performance.now ? performance.now() : 0;

  function create(entityId, opts) {
    opts = opts || {};
    const rt = {
      entityId, locomotionState: 'idle', controlMode: 'Animated', rootOwner: null, contacts: [], velocities: { desired: [0, 0, 0], resolved: [0, 0, 0] }, interactionToken: null,
      frame: 0, ticks: 0, totalTicks: 0, stage: null, violations: [], inputLatencyTicks: null, stages: [], owners: [],
      world: opts.world || null, loco: opts.loco || null, collide: opts.collide || null, trace: opts.trace || null, timing: opts.timing !== false,
      _idx: -1, _t0: 0, _cpu: {}, _lat: null, _wasMoving: false, _res: null, _mv: null, _dt: 0
    };
    const trace = () => rt.trace || (typeof scope.CharTrace !== 'undefined' ? scope.CharTrace : null);
    const loco = () => rt.loco || scope.Locomotion, col = () => rt.collide || scope.CharCollide;
    const viol = (code, detail) => { if (rt.violations.length < 64) rt.violations.push({ frame: rt.frame, code, detail: detail || '' }); };

    rt.begin = function (dt) {
      rt.frame++; rt.ticks = 0; rt._idx = -1; rt.stage = null; rt.stages = []; rt.owners = []; rt._cpu = {}; rt._mv = null; rt._dt = dt; rt._t0 = now();
      return rt;
    };
    /* entra num estágio: ordem não decrescente (os estágios podem ser pulados); o tempo desde o estágio anterior vai para o anterior */
    rt.enter = function (name) {
      const i = IDX[name]; if (i === undefined) { viol('stage-unknown', name); return rt; }
      const t = now(); if (rt.stage && rt.timing) rt._cpu[rt.stage] = (rt._cpu[rt.stage] || 0) + (t - rt._t0); rt._t0 = t;
      if (i < rt._idx) viol('stage-order', STAGES[rt._idx] + '>' + name);
      rt._idx = i; rt.stage = name; if (rt.stages[rt.stages.length - 1] !== name) rt.stages.push(name);
      return rt;
    };
    rt.claim = function (owner, mode, info) {
      if (rt.owners.indexOf(owner) < 0) { rt.owners.push(owner); if (rt.owners.length > 1) viol('multi-owner', rt.owners.join('+')); }
      rt.rootOwner = owner; if (mode) rt.controlMode = mode;
      const T = trace(); if (T) T.claim(entityId, owner, Object.assign({ mode }, info || {}));
      return rt;
    };
    rt.note = function (patch) { const T = trace(); if (T) T.note(entityId, patch); return rt; };

    /* Planner + Motor + Physics em ticks físicos. b = corpo ({x,y,z,vy,grounded,...} + estado do Locomotion no mesmo objeto), I = intenção, c = contexto do planner (sp, sprint, aiming, stunned, camA).
       o: { jump: bool (impulso no 1º tick se grounded), jumpSpeed, onLand(res)->true interrompe o quadro, world, sub }
       devolve { ticks, dx, dz, moved, intended, hit, interrupted, landed, landVy, jumped, grounded, step } (objeto reutilizado) */
    const _R = { ticks: 0, dx: 0, dz: 0, moved: 0, intended: 0, hit: false, kind: '', interrupted: false, landed: false, landVy: 0, jumped: false, grounded: true, step: 0 };
    const _m = {}, _v = {};
    rt.locomote = function (b, I, c, dt, o) {
      o = o || {}; const L = loco(), C = col(), world = o.world || rt.world, SUB = o.sub || CFG.SUB;
      const n = Math.min(CFG.MAX_TICKS, Math.max(1, Math.ceil(dt / SUB - 1e-9))), h = dt / n, R = _R;
      R.ticks = 0; R.dx = R.dz = R.moved = R.intended = 0; R.hit = false; R.kind = ''; R.interrupted = false; R.landed = false; R.landVy = 0; R.jumped = false; R.step = 0;
      let ix = 0, iz = 0; const contacts = [];
      if (I.l > 0 && !rt._wasMoving && rt._lat === null) rt._lat = { ticks: 0, done: false }; else if (!(I.l > 0)) rt._lat = null;
      if (L.init && b.mv === undefined) L.init(b);
      for (let k = 0; k < n; k++) {
        if (k > 0) rt._idx = IDX.intent;                                // cada tick físico recomeça em planner
        rt.enter('planner'); rt.ticks = ++R.ticks; rt.totalTicks++;
        c.air = !C.groundedNow(world, b);
        let jumped = false; if (o.jump && k === 0 && !c.stunned && C.groundedNow(world, b)) { b.vy = o.jumpSpeed; jumped = true; R.jumped = true; }
        L.step(b, I, h, c); const ddx = b.dX, ddz = b.dZ; ix += ddx; iz += ddz;
        rt.enter('motor'); const m = C.move(world, b, ddx, ddz, _m); R.dx += m.dx; R.dz += m.dz;
        if (m.hit) { R.hit = true; R.kind = m.kind; for (const q of m.contacts) if (contacts.length < 6) contacts.push({ kind: q.kind, normal: [q.nx, 0, q.nz] }); }
        if (m.step > R.step) R.step = m.step;
        if (rt._lat && !rt._lat.done) { rt._lat.ticks++; if (Math.hypot(m.dx, m.dz) >= CFG.LAT_EPS) { rt._lat.done = true; rt.inputLatencyTicks = rt._lat.ticks; } }
        rt.enter('physics'); const v = C.vertical(world, b, h, _v);
        if (v.landed) { R.landed = true; R.landVy = v.landVy; if (o.onLand && o.onLand(v)) { R.interrupted = true; break; } }
      }
      R.moved = Math.hypot(R.dx, R.dz); R.intended = Math.hypot(ix, iz); R.grounded = !!b.grounded;
      rt._mv = { dt, ix, iz, dx: R.dx, dz: R.dz, vy: b.vy, contacts, grounded: R.grounded, step: R.step, hit: R.hit };
      rt._wasMoving = R.moved / dt > 0.05 || (b.mv || 0) > 0.05;
      return R;
    };
    /* resolvido pós-quadro (empurrões de NPC, etc.): atualiza a velocidade resolvida do trace */
    rt.adjustResolved = (dx, dz) => { if (rt._mv) { rt._mv.dx = dx; rt._mv.dz = dz; } };

    rt.end = function () {
      if (rt._idx < 0) return rt;                                     // quadro sem estágios
      const t = now(); if (rt.stage && rt.timing) rt._cpu[rt.stage] = (rt._cpu[rt.stage] || 0) + (t - rt._t0);
      const dt = rt._dt > 0 ? rt._dt : 1, mv = rt._mv, cpu = []; for (const s of STAGES) if (rt._cpu[s] !== undefined) cpu.push({ name: s, ms: Math.round(rt._cpu[s] * 1000) / 1000 });
      const patch = { cpuTimes: cpu, extra: { stages: rt.stages.slice(), ticks: rt.ticks, inputLatencyTicks: rt.inputLatencyTicks } };
      if (mv) {
        rt.velocities = { desired: [mv.ix / dt, 0, mv.iz / dt], resolved: [mv.dx / dt, mv.vy, mv.dz / dt] };
        rt.contacts = mv.contacts.concat([{ kind: 'ground', grounded: mv.grounded }]);
        rt.locomotionState = !mv.grounded ? 'air' : Math.hypot(mv.dx, mv.dz) / dt > 0.5 ? 'move' : 'idle';
        patch.desiredVelocity = rt.velocities.desired; patch.resolvedVelocity = rt.velocities.resolved; patch.contacts = rt.contacts;
        patch.extra.step = mv.step; patch.extra.blocked = mv.hit;
      }
      const T = trace(); if (T) T.note(rt.entityId, patch);
      rt._idx = -1; rt.stage = null; return rt;
    };
    return rt;
  }

  const api = { STAGES, CFG, create };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.CharacterRuntime = api;
})(typeof window !== 'undefined' ? window : globalThis);
