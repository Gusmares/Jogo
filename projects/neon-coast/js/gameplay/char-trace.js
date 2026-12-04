/* NEON COAST — Character Dynamics V2, pacote P1: FLAGS POR MÓDULO, DONO DO ROOT POR TICK, TRACE POR TICK, REPLAY E EXPORT (CharTrace).
   Núcleo PURO (sem THREE/DOM; funciona com `require` em Node: tools/test-char-trace.js, `npm run test:char-trace`) + cola fina com o jogo (ganchos de UMA chamada).
   Plano: character_dynamics_v2_lab.html, seções 4 (autoridade/ordem do frame), 12 (contratos CharacterRuntime/TraceFrame), 13 (métrica "root owner = 1 por tick", P0).

   ============================ CONTRATO (consumido pela API character.* do engine, pacote P8a) ============================
   Global do jogo: `CharTrace` (instância padrão). Em Node: `const { CharTrace, create } = require('.../char-trace.js')`. `create(opts)` devolve instância isolada
   (opts: { cap = 600 frames no anel, seed = 1, autoTick = false, recording = true }). A instância padrão usa autoTick = true quando há `window`.
   O editor (NEON_EDITOR) não executa o laço do jogo: nada é registrado e carregar o script não faz nada além de definir o global.

   ENTIDADE: string (`'player'`, `'npc:12'`...). Tudo é indexado por entityId.

   DONOS DE ROOT (rootOwner) e MODOS (controlMode, vocabulário do HTML: Animated | Partial | Active | Passive | Recovery | Seated | Attached):
     'locomotion' (Animated) · 'dead' (Animated) · 'interaction' (Attached; Seated se o slot é banco) · 'balance' (Partial em stand/absorb/step/support, Passive em fall/impact/ground, Recovery em recover)
     · 'ragdoll' (Passive, ou Recovery no get-up). Quem escreve o root do personagem NESTE tick chama claim(). Deve haver EXATAMENTE UM dono distinto por entidade e tick.

   ESCRITA (ganchos):
     claim(entityId, owner, info?)  — declara o dono do root no tick corrente. info: { mode, dt, pos:[x,y,z], phase, token, locomotionState, input, desiredVelocity, resolvedVelocity,
                                       footErrors, jointErrors, contacts, torqueSaturation, cpuTimes, pose }  (todos opcionais; mesmos campos de note()).
                                      Dois donos distintos no mesmo tick => violação 'multi-owner'. Segundo claim() do MESMO dono na mesma entidade abre um tick novo.
     note(entityId, patch)          — acrescenta campos ao frame pendente (mesmos nomes de info; `extra` é mesclado em frame.extra). `pose` = lista de quaternions [x,y,z,w]
                                      (ou {q|rot|quaternion}) ou {rotations:[...]}: valida isFinite e |q|≈1 (violações 'pose-nonfinite' / 'pose-quat').
     endTick(dt?)                   — fecha o tick: transforma os pendentes em TraceFrame e empurra no anel. No jogo roda sozinho no fim da tarefa síncrona (microtask, autoTick);
                                      em testes/replay chame à mão. Devolve os frames fechados (array) ou [].
   LEITURA:
     inspect(entityId)  -> { runtime: CharacterRuntime, flags, last: TraceFrame|null, violations:[...] }        (character.inspect)
     frames(entityId?, n?) -> TraceFrame[] (mais antigos primeiro; n = só os últimos n)                          (character.trace)
     stats() -> { ticks, frames, violations, rootOwnerOk, byOwner:{owner:ticks}, byCode:{code:n}, dropped }
     violations() -> [{ tick, entityId, code, detail }]
   FLAGS (por módulo, com rollback):  flagDefs() / flag(name) / flags() / setFlag(name, bool, {reason}) / rollback(n=1) / rollbackAll() / flagLog()      (character.setFeatureFlag)
     Flags padrão (true): footIK, lookIK, handIK, warp, interactions, balance, ragdoll, trace; (false): activeRagdoll.  Só 'interactions' (e 'trace') são aplicadas pelo código do jogo
     hoje; as demais são REGISTRADAS e entram em frame.activeFlags: o módulo dono deve consultar CharTrace.flag(nome) (pacotes P3-P5). setFlag em nome desconhecido lança erro.
     flagLog() -> [{ seq, tick, name, from, to, reason, kind:'set'|'rollback' }].
   CONTROLE:  setRecording(bool) · freeze()/unfreeze() (congela o registro: ticks descartados) · stepOnce() (com freeze, grava só o próximo tick) · clear()
   REPLAY / ENTRADA:
     rng(seed?) -> () => [0,1) (mulberry32; padrão: seed da instância) · inputs(entityId) -> [{ tick, t, dt, input }] (t = tempo acumulado ANTES do tick)
     resample(inputs, hz, duration?) -> [{ t, dt: 1/hz, input }] (segura a última entrada <= t; mesmo "mundo", outra taxa)
     replay(steps, driver, { entityId?, seed? }) -> { frames, signature }: para cada step chama driver({ i, t, dt, input, rng }) e fecha o tick com endTick(dt)
     trajectory(frames) -> [{ t, pos }] (integra rootDelta) · compareTrajectories(a, b, tol) -> { ok, maxErr, at } (interpola b nos tempos de a: invariância 30/60/120 Hz)
     signature(frames) -> string estável (dono, modo, rootDelta arredondado) · diff(framesA, framesB, tol=1e-4) -> { equal, index, field }
   EXPORT (character.telemetry.export):  toObject(opts?) · exportJSON(opts?) -> string · exportCSV(opts?) -> string · importJSON(strOrObj) -> objeto validado · load(obj)
     opts: { entityId?, last? }.

   FORMATO DO EXPORT JSON  { format:'neon-char-trace', version:1, seed, cap, tickCount, flags:{nome:bool}, flagLog:[...], runtimes:{entityId:CharacterRuntime},
                              frames:[TraceFrame], violations:[...], stats:{...} }   (determinístico: sem relógio de parede; números inalterados)
   CharacterRuntime { entityId, locomotionState, controlMode, rootOwner, contacts:[], velocities:{ desired:[x,y,z], resolved:[x,y,z] }, interactionToken, lastTick }
   TraceFrame (HTML seção 12: tick, dt, input, desiredVelocity, resolvedVelocity, rootOwner, rootDelta, footErrors[], jointErrors[], contacts[], activeFlags, interactionPhase,
               torqueSaturation, cpuTimes[]) + { entityId, t, controlMode, locomotionState, owners:[...], ownerCount, interactionToken, extra, poseOk, violations:[códigos] }
     tick: contador global (1, 2, ...), só avança em ticks com algum pendente; t: segundos acumulados antes do tick; rootDelta = pos(tick) - pos(tick anterior da entidade) ([0,0,0] no 1o);
     activeFlags: nomes das flags ligadas (ordenados); cpuTimes: [{ name, ms }]; footErrors: [{ foot, err (m) }] (preenchido pelo P3; vazio hoje);
     CSV: tick,t,entity,dt,rootOwner,controlMode,ownerCount,owners,desiredSpeed,resolvedSpeed,rootDx,rootDy,rootDz,footErrMax,contacts,interactionPhase,torqueSat,cpuMs,flags,violations.
   ========================================================================================================================================================= */
'use strict';
(function (root) {
  const OWNERS = ['locomotion', 'dead', 'interaction', 'balance', 'ragdoll'];
  const MODES = ['Animated', 'Partial', 'Active', 'Passive', 'Recovery', 'Seated', 'Attached'];
  const FLAG_DEFS = {
    footIK: [true, 'Foot IK / foot lock (foot-ik.js)', false], lookIK: [true, 'Olhar por IK (look-ik.js)', false], handIK: [true, 'IK de mão / contatos (hand-ik.js)', false],
    warp: [true, 'Warp limitado de aproximação das interações', false], interactions: [true, 'Interações contextuais (interactions.js)', true],
    balance: [true, 'Equilíbrio dinâmico e reações (balance.js)', false], ragdoll: [true, 'Ragdoll passivo (ragdoll.js)', false],
    activeRagdoll: [false, 'Ragdoll ativo de corpo inteiro (proibido como pré-requisito)', false], trace: [true, 'Gravação do trace por tick', true],
  };
  const NOTE_KEYS = ['input', 'desiredVelocity', 'resolvedVelocity', 'footErrors', 'jointErrors', 'contacts', 'interactionPhase', 'interactionToken', 'torqueSaturation', 'cpuTimes', 'locomotionState'];
  const vec = v => (v && v.length >= 3) ? [+v[0], +v[1], +v[2]] : [0, 0, 0];
  const round = (x, d) => { const k = Math.pow(10, d); return Math.round(x * k) / k; };

  function allFinite(v, depth) {                                          // número, array ou objeto: tudo finito?
    if (typeof v === 'number') return isFinite(v);
    if (!v || typeof v !== 'object' || (depth || 0) > 6) return true;
    for (const k in v) if (!allFinite(v[k], (depth || 0) + 1)) return false;
    return true;
  }
  function quatOf(e) { return Array.isArray(e) ? e : e && (e.q || e.rot || e.quaternion || (e.length === undefined && e.x !== undefined ? [e.x, e.y, e.z, e.w] : null)); }
  function checkPose(pose, tol) {                                         // assert isFinite(pose) && isNormalized(rotations)
    const list = Array.isArray(pose) ? pose : pose && pose.rotations; tol = tol || 1e-3; const out = [];
    if (!list) return out;
    if (!allFinite(pose)) out.push('pose-nonfinite');
    for (const e of list) { const q = quatOf(e); if (q && q.length >= 4 && isFinite(q[0] + q[1] + q[2] + q[3]) && Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) > tol) { out.push('pose-quat'); break; } }
    return out;
  }
  const rngOf = seed => { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

  function create(opts) {
    opts = opts || {};
    const S = { cap: opts.cap || 600, seed: opts.seed || 1, autoTick: !!opts.autoTick, recording: opts.recording !== false, frozen: false, step: 0, tick: 0, t: 0, dropped: 0, sched: false };
    const ring = [], pend = new Map(), runtimes = {}, lastPos = {}, viol = [], byOwner = {}, byCode = {}, flagVal = {}, undo = [], log = [], readers = [];
    for (const k in FLAG_DEFS) flagVal[k] = FLAG_DEFS[k][0];
    let seq = 0;
    const T = {};

    /* ---- flags ---- */
    T.flagDefs = () => Object.keys(FLAG_DEFS).map(n => ({ name: n, default: FLAG_DEFS[n][0], desc: FLAG_DEFS[n][1], enforced: FLAG_DEFS[n][2], value: flagVal[n] }));
    T.flag = n => !!flagVal[n];
    T.flags = () => Object.assign({}, flagVal);
    T.flagLog = () => log.slice();
    T.setFlag = (n, v, meta) => {
      if (!(n in flagVal)) throw new Error('flag desconhecida: ' + n);
      v = !!v; const from = flagVal[n]; if (from === v) return v;
      flagVal[n] = v; if (n === 'trace') T.setRecording(v); undo.push({ n, from }); log.push({ seq: ++seq, tick: S.tick, name: n, from, to: v, reason: (meta && meta.reason) || '', kind: 'set' });
      return v;
    };
    T.rollback = n => {
      let k = 0; n = n === undefined ? 1 : n;
      while (k < n && undo.length) { const u = undo.pop(), cur = flagVal[u.n]; flagVal[u.n] = u.from; if (u.n === 'trace') T.setRecording(u.from); log.push({ seq: ++seq, tick: S.tick, name: u.n, from: cur, to: u.from, reason: 'rollback', kind: 'rollback' }); k++; }
      return k;
    };
    T.rollbackAll = () => T.rollback(undo.length);

    /* ---- escrita ---- */
    const activeFlags = () => Object.keys(flagVal).filter(k => flagVal[k]).sort();
    function pending(id) {
      let p = pend.get(id);
      if (!p) {
        p = { id, claims: [], owners: [], f: {}, extra: null, pos: null, dt: undefined, mode: null, poseV: [] }; pend.set(id, p);
        for (const r of readers) { try { const x = r(id); if (x) T.note(id, x); } catch (e) { /* leitor opcional */ } }
        if (S.autoTick && !S.sched && typeof queueMicrotask === 'function') { S.sched = true; queueMicrotask(() => { S.sched = false; T.endTick(); }); }
      }
      return p;
    }
    T.note = (id, patch) => {
      if (!S.recording || !patch) return;
      const p = pending(id);
      for (const k of NOTE_KEYS) if (patch[k] !== undefined) p.f[k] = patch[k];
      if (patch.pos) p.pos = vec(patch.pos);
      if (patch.dt !== undefined) p.dt = patch.dt;
      if (patch.phase !== undefined) p.f.interactionPhase = patch.phase;
      if (patch.token !== undefined) p.f.interactionToken = patch.token;
      if (patch.extra) p.extra = Object.assign(p.extra || {}, patch.extra);
      if (patch.pose) for (const c of checkPose(patch.pose)) if (p.poseV.indexOf(c) < 0) p.poseV.push(c);
    };
    T.claim = (id, owner, info) => {
      if (!S.recording) return;
      let p = pend.get(id);
      if (p && p.claims.some(c => c.owner === owner)) { T.endTick(); p = null; }     // mesmo dono de novo = tick novo
      p = pending(id);
      p.claims.push({ owner, mode: info && info.mode || null });
      if (p.owners.indexOf(owner) < 0) p.owners.push(owner);
      if (!p.mode && info && info.mode) p.mode = info.mode;
      if (info) T.note(id, info);
    };

    /* ---- fechamento do tick ---- */
    function build(p, tick, t) {
      const rt = runtimes[p.id] || (runtimes[p.id] = { entityId: p.id, locomotionState: 'idle', controlMode: 'Animated', rootOwner: null, contacts: [], velocities: { desired: [0, 0, 0], resolved: [0, 0, 0] }, interactionToken: null, lastTick: 0 });
      const dt = p.dt !== undefined ? p.dt : 0, f = p.f, pos = p.pos, prev = lastPos[p.id];
      const rootDelta = pos && prev ? [pos[0] - prev[0], pos[1] - prev[1], pos[2] - prev[2]] : [0, 0, 0];
      if (pos) lastPos[p.id] = pos;
      const owner = p.owners.length ? p.owners[0] : null, fr = {
        tick, t, entityId: p.id, dt, input: f.input || null, desiredVelocity: vec(f.desiredVelocity), resolvedVelocity: vec(f.resolvedVelocity), rootOwner: owner, controlMode: p.mode || (owner ? 'Animated' : null),
        locomotionState: f.locomotionState || null, rootDelta, footErrors: f.footErrors || [], jointErrors: f.jointErrors || [], contacts: f.contacts || [], activeFlags: activeFlags(),
        interactionPhase: f.interactionPhase || null, interactionToken: f.interactionToken || null, torqueSaturation: f.torqueSaturation || 0, cpuTimes: f.cpuTimes || [],
        owners: p.owners.slice(), ownerCount: p.owners.length, extra: p.extra, poseOk: p.poseV.length === 0, violations: [],
      };
      if (p.owners.length === 0) fr.violations.push('no-owner'); else if (p.owners.length > 1) fr.violations.push('multi-owner');
      if (!allFinite(fr.input) || !allFinite(fr.desiredVelocity) || !allFinite(fr.resolvedVelocity) || !allFinite(fr.rootDelta) || !isFinite(dt) || !allFinite(fr.footErrors) || !allFinite(fr.jointErrors) || !isFinite(fr.torqueSaturation)) fr.violations.push('nonfinite');
      for (const c of p.poseV) fr.violations.push(c);
      for (const c of fr.violations) { viol.push({ tick, entityId: p.id, code: c, detail: c === 'multi-owner' ? p.owners.join('+') : '' }); byCode[c] = (byCode[c] || 0) + 1; }
      byOwner[owner || 'none'] = (byOwner[owner || 'none'] || 0) + 1;
      Object.assign(rt, { locomotionState: fr.locomotionState || rt.locomotionState, controlMode: fr.controlMode || rt.controlMode, rootOwner: owner, contacts: fr.contacts, interactionToken: fr.interactionToken, lastTick: tick });
      rt.velocities = { desired: fr.desiredVelocity, resolved: fr.resolvedVelocity };
      return fr;
    }
    T.endTick = dt => {
      if (!pend.size) return [];
      const list = Array.from(pend.values()); pend.clear();
      if (S.frozen) { if (S.step <= 0) return []; S.step--; }
      const tick = ++S.tick, t0 = S.t, out = []; let dmax = 0;
      for (const p of list) { if (p.dt === undefined && dt !== undefined) p.dt = dt; const fr = build(p, tick, t0); out.push(fr); ring.push(fr); if (fr.dt > dmax) dmax = fr.dt; }
      S.t += dmax; while (ring.length > S.cap) { ring.shift(); S.dropped++; }
      return out;
    };

    /* ---- controle ---- */
    T.setRecording = b => { S.recording = !!b; if (!b) pend.clear(); };
    T.freeze = () => { S.frozen = true; S.step = 0; };
    T.unfreeze = () => { S.frozen = false; S.step = 0; };
    T.stepOnce = () => { S.step++; };
    T.clear = () => { ring.length = 0; pend.clear(); viol.length = 0; for (const k in byOwner) delete byOwner[k]; for (const k in byCode) delete byCode[k]; for (const k in runtimes) delete runtimes[k]; for (const k in lastPos) delete lastPos[k]; S.tick = 0; S.t = 0; S.dropped = 0; };
    T.addReader = fn => { readers.push(fn); };
    T.state = () => ({ cap: S.cap, seed: S.seed, recording: S.recording, frozen: S.frozen, autoTick: S.autoTick, tick: S.tick });

    /* ---- leitura ---- */
    T.frames = (id, n) => { const a = id ? ring.filter(f => f.entityId === id) : ring.slice(); return n ? a.slice(-n) : a; };
    T.violations = () => viol.slice();
    T.stats = () => ({ ticks: S.tick, frames: ring.length, violations: viol.length, rootOwnerOk: viol.every(v => v.code !== 'multi-owner' && v.code !== 'no-owner'), byOwner: Object.assign({}, byOwner), byCode: Object.assign({}, byCode), dropped: S.dropped });
    T.inspect = id => { const fs = T.frames(id, 1); return { runtime: runtimes[id] || null, flags: T.flags(), last: fs.length ? fs[0] : null, violations: viol.filter(v => v.entityId === id) }; };
    T.runtimes = () => Object.assign({}, runtimes);

    /* ---- replay ---- */
    T.rng = seed => rngOf(seed === undefined ? S.seed : seed);
    T.inputs = id => T.frames(id).map(f => ({ tick: f.tick, t: f.t, dt: f.dt, input: f.input }));
    T.resample = (inputs, hz, duration) => {
      const out = [], dt = 1 / hz; if (!inputs.length) return out;
      const end = duration !== undefined ? duration : inputs[inputs.length - 1].t + inputs[inputs.length - 1].dt;
      let j = 0; for (let i = 0; i * dt < end - 1e-9; i++) { const t = i * dt; while (j + 1 < inputs.length && inputs[j + 1].t <= t + 1e-9) j++; out.push({ t, dt, input: inputs[j].input }); }
      return out;
    };
    T.replay = (steps, driver, o) => {
      o = o || {}; const rnd = T.rng(o.seed), first = T.state().tick, mine = [];
      for (let i = 0; i < steps.length; i++) { const s = steps[i]; driver({ i, t: s.t, dt: s.dt, input: s.input, rng: rnd }); for (const fr of T.endTick(s.dt)) if (!o.entityId || fr.entityId === o.entityId) mine.push(fr); }
      return { frames: mine, signature: T.signature(mine), fromTick: first + 1 };
    };
    T.trajectory = frames => { const out = []; let p = [0, 0, 0]; for (const f of frames) { p = [p[0] + f.rootDelta[0], p[1] + f.rootDelta[1], p[2] + f.rootDelta[2]]; out.push({ t: f.t + f.dt, pos: p }); } return out; };
    T.compareTrajectories = (a, b, tol) => {
      let maxErr = 0, at = 0; if (!a.length || !b.length) return { ok: false, maxErr: Infinity, at: 0 };
      for (const pa of a) {
        let j = 0; while (j + 1 < b.length && b[j + 1].t < pa.t) j++;
        const p0 = b[j], p1 = b[Math.min(j + 1, b.length - 1)], k = p1.t > p0.t ? Math.min(1, Math.max(0, (pa.t - p0.t) / (p1.t - p0.t))) : 0;
        const e = Math.hypot(...[0, 1, 2].map(i => pa.pos[i] - (p0.pos[i] + (p1.pos[i] - p0.pos[i]) * k)));
        if (e > maxErr) { maxErr = e; at = pa.t; }
      }
      return { ok: maxErr <= (tol === undefined ? 0.02 : tol), maxErr, at };
    };
    T.signature = frames => frames.map(f => [f.entityId, f.rootOwner, f.controlMode, f.ownerCount, f.rootDelta.map(x => round(x, 4)).join(',')].join('|')).join(';');
    T.diff = (A, B, tol) => {
      tol = tol === undefined ? 1e-4 : tol; if (A.length !== B.length) return { equal: false, index: Math.min(A.length, B.length), field: 'length' };
      for (let i = 0; i < A.length; i++) {
        const a = A[i], b = B[i];
        if (a.rootOwner !== b.rootOwner) return { equal: false, index: i, field: 'rootOwner' };
        if (a.controlMode !== b.controlMode) return { equal: false, index: i, field: 'controlMode' };
        for (let k = 0; k < 3; k++) { if (Math.abs(a.rootDelta[k] - b.rootDelta[k]) > tol) return { equal: false, index: i, field: 'rootDelta' }; if (Math.abs(a.resolvedVelocity[k] - b.resolvedVelocity[k]) > tol) return { equal: false, index: i, field: 'resolvedVelocity' }; }
      }
      return { equal: true, index: -1, field: null };
    };

    /* ---- export ---- */
    T.toObject = o => {
      o = o || {}; const id = o.entityId, fr = T.frames(id, o.last), rts = {};
      for (const k in runtimes) if (!id || k === id) rts[k] = runtimes[k];
      return { format: 'neon-char-trace', version: 1, seed: S.seed, cap: S.cap, tickCount: S.tick, flags: T.flags(), flagLog: T.flagLog(), runtimes: JSON.parse(JSON.stringify(rts)), frames: JSON.parse(JSON.stringify(fr)), violations: id ? viol.filter(v => v.entityId === id) : viol.slice(), stats: T.stats() };
    };
    T.exportJSON = o => JSON.stringify(T.toObject(o));
    const CSV_COLS = ['tick', 't', 'entity', 'dt', 'rootOwner', 'controlMode', 'ownerCount', 'owners', 'desiredSpeed', 'resolvedSpeed', 'rootDx', 'rootDy', 'rootDz', 'footErrMax', 'contacts', 'interactionPhase', 'torqueSat', 'cpuMs', 'flags', 'violations'];
    T.exportCSV = o => {
      o = o || {}; const rows = [CSV_COLS.join(',')], esc = s => { s = String(s === null || s === undefined ? '' : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      for (const f of T.frames(o.entityId, o.last)) {
        const fe = f.footErrors.reduce((m, e) => Math.max(m, typeof e === 'number' ? e : (e && e.err) || 0), 0), cpu = f.cpuTimes.reduce((s, c) => s + (typeof c === 'number' ? c : (c && c.ms) || 0), 0);
        rows.push([f.tick, f.t, f.entityId, f.dt, f.rootOwner, f.controlMode, f.ownerCount, f.owners.join('+'), Math.hypot(f.desiredVelocity[0], f.desiredVelocity[2]), Math.hypot(f.resolvedVelocity[0], f.resolvedVelocity[2]),
          f.rootDelta[0], f.rootDelta[1], f.rootDelta[2], fe, f.contacts.length, f.interactionPhase, f.torqueSaturation, cpu, f.activeFlags.join('+'), f.violations.join('+')].map(esc).join(','));
      }
      return rows.join('\n');
    };
    T.importJSON = s => {
      const o = typeof s === 'string' ? JSON.parse(s) : s;
      if (!o || o.format !== 'neon-char-trace') throw new Error('formato inválido (esperado neon-char-trace)');
      if (o.version !== 1) throw new Error('versão não suportada: ' + o.version);
      if (!Array.isArray(o.frames)) throw new Error('frames ausente');
      return o;
    };
    T.load = s => { const o = T.importJSON(s); T.clear(); S.seed = o.seed || S.seed; for (const f of o.frames) ring.push(f); for (const v of o.violations || []) { viol.push(v); byCode[v.code] = (byCode[v.code] || 0) + 1; } for (const k in o.runtimes || {}) runtimes[k] = o.runtimes[k]; S.tick = o.tickCount || 0; return T; };

    T.checkPose = checkPose; T.OWNERS = OWNERS; T.MODES = MODES;
    return T;
  }

  /* ---- instância padrão + cola com o jogo ---- */
  const CharTrace = create({ autoTick: typeof window !== 'undefined', recording: true });
  CharTrace.create = create;
  CharTrace.addReader(id => {                                              // fase/token da interação em curso (só jogador)
    const I = root.Interactions, s = id === 'player' && I && I.game && I.game.session;
    if (!s) return null;
    return { phase: s.phase, token: (s.obj && s.obj.id !== undefined ? s.obj.id : '') + ':' + (s.slot ? s.slot.id : '') };
  });
  root.CharTrace = CharTrace;
  if (typeof module === 'object' && module.exports) module.exports = { CharTrace, create, checkPose };
})(typeof globalThis !== 'undefined' ? globalThis : this);
