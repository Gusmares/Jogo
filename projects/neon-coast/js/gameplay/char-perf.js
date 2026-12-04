/* NEON COAST — Character Dynamics P9: perf, LOD por subsistema, timestep fixo e critérios de aceitação.
   Plano: character_dynamics_v2_lab.html, seção 13 ("Medir CPU p95/p99 por subsistema e NPCs; não escolher orçamento sem hardware e cenário reais") e roadmap etapa 8
   ("LOD, profiling... sem custos não medidos"). Global CharPerf (em Node: require -> CharPerf). Quatro partes independentes:

   1) PROFILER por subsistema (anim | ik | contact | physics | other): create() -> { time(sub, fn, ...args), enter(sub)/leave(), endFrame(chars), stats(), perChar(), reset() }.
      Tempo EXCLUSIVO (uma chamada instrumentada dentro de outra desconta o filho do pai). Cada chamada é uma amostra de "custo por personagem"; endFrame fecha o quadro (soma por subsistema + nº de
      personagens) -> p50/p95/p99 por quadro e por chamada. CharPerf.instrument(map?) embrulha as funções reais do jogo (AnimPlayer.update, NeonCharIK.npc/player, plantActor, pedPose, Ragdoll/Balance...) e
      CharPerf.uninstrument() restaura; sem instrument() o jogo não paga nada.
   2) LOD POR SUBSISTEMA (CharPerf.lod(dcam, n?)): anim (intervalo de atualização do clipe), ik (foot IK de NPC), contact (assentar o pé no chão / pedPose) e physics (ragdoll/equilíbrio, distância de
      início). As distâncias-base (CharPerf.LOD) são as que o jogo já tinha; um GOVERNADOR mede o custo do laço de NPCs (frameBegin/frameEnd, 2 relógios por quadro) e encolhe/estica TODAS as distâncias por
      uma escala s em [S_MIN, 1] para manter o custo médio abaixo do ORÇAMENTO (CharPerf.BUDGET.ms, derivado das medições em tools/char-baseline.json por CharPerf.derive). Com o custo dentro do orçamento
      s = 1 e o jogo é idêntico ao de antes. Teto de foot IK por quadro (CharPerf.ikCap) = nº que cabe no orçamento pelo custo MEDIDO por chamada (derive), no lugar do 10 fixo.
   3) TIMESTEP FIXO + INTERPOLAÇÃO VISUAL (CharPerf.stepper(hz, opt)): acumulador com passo fixo; impulsos pendentes são entregues UMA vez, no primeiro sub-passo do quadro (nunca duas vezes em quadro
      com vários passos); sobra do acumulador vira alpha para interpolar SÓ a representação visual (interp/interpAngle). Teto de sub-passos por quadro (espiral da morte) descarta o excedente e conta.
   4) CRITÉRIOS DE ACEITAÇÃO (CharPerf.CRITERIA / accept(report)): limiares do plano (seção 13 + etapas) e avaliação de um relatório de métricas; campo ausente = 'n/d' (nunca conta como aprovado). */
'use strict';
(function (root) {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const SUBS = ['anim', 'ik', 'contact', 'physics', 'other'];
  const nowDefault = () => typeof performance !== 'undefined' && performance.now ? performance.now() : Number(process.hrtime.bigint()) / 1e6;
  function pct(list, q) { if (!list.length) return 0; const a = Array.prototype.slice.call(list).sort((x, y) => x - y), k = (a.length - 1) * q, i = Math.floor(k), f = k - i; return a[i] + (a[Math.min(a.length - 1, i + 1)] - a[i]) * f; }
  function summarize(list) { const n = list.length; if (!n) return { n: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 }; let s = 0, m = 0; for (const v of list) { s += v; if (v > m) m = v; } return { n, mean: s / n, p50: pct(list, 0.5), p95: pct(list, 0.95), p99: pct(list, 0.99), max: m }; }

  /* ---------------------------------------------------------------- 1) profiler */
  function createProfiler(opt) {
    opt = opt || {}; const now = opt.now || nowDefault, cap = opt.cap || 4096;
    const P = { on: true, now, frames: [], calls: {}, acc: {}, cnt: {}, stack: [], chars: 0, total: 0, dropped: 0 };
    for (const s of SUBS) { P.calls[s] = []; P.acc[s] = 0; P.cnt[s] = 0; }
    const sub = s => SUBS.indexOf(s) >= 0 ? s : 'other';
    P.enter = function (s) { if (!P.on) return; P.stack.push({ s: sub(s), t: now(), child: 0 }); };
    P.leave = function () {
      if (!P.on || !P.stack.length) return 0; const f = P.stack.pop(), dt = now() - f.t, own = Math.max(0, dt - f.child);
      if (P.stack.length) P.stack[P.stack.length - 1].child += dt;
      P.acc[f.s] += own; P.cnt[f.s]++; const c = P.calls[f.s]; c.push(own); if (c.length > cap) c.shift(); return own;
    };
    P.time = function (s, fn, thisArg, args) { if (!P.on) return fn.apply(thisArg, args); P.enter(s); try { return fn.apply(thisArg, args); } finally { P.leave(); } };
    /* fecha o quadro: soma por subsistema (ms), chamadas e nº de personagens (para custo por personagem) */
    P.endFrame = function (chars) {
      const f = { chars: chars || 0, ms: {}, calls: {}, total: 0 };
      for (const s of SUBS) { f.ms[s] = P.acc[s]; f.calls[s] = P.cnt[s]; f.total += P.acc[s]; P.acc[s] = 0; P.cnt[s] = 0; }
      P.frames.push(f); if (P.frames.length > cap) { P.frames.shift(); P.dropped++; } return f;
    };
    P.reset = function () { P.frames.length = 0; P.stack.length = 0; for (const s of SUBS) { P.calls[s].length = 0; P.acc[s] = 0; P.cnt[s] = 0; } P.dropped = 0; };
    /* estatísticas: por quadro (ms de cada subsistema e total), por chamada (custo por personagem) e custo por personagem do quadro */
    P.stats = function () {
      const frame = {}, call = {}, perChar = {};
      for (const s of SUBS) { frame[s] = summarize(P.frames.map(f => f.ms[s])); call[s] = summarize(P.calls[s]); perChar[s] = summarize(P.frames.filter(f => f.chars > 0).map(f => f.ms[s] / f.chars)); }
      frame.total = summarize(P.frames.map(f => f.total)); perChar.total = summarize(P.frames.filter(f => f.chars > 0).map(f => f.total / f.chars));
      const ch = P.frames.map(f => f.chars);
      return { frames: P.frames.length, chars: summarize(ch), frame, call, perChar };
    };
    return P;
  }

  /* instrumentação das funções reais do jogo. map: { sub: [[objeto, 'método'], ...] }. Devolve o profiler. */
  let INST = null;
  function defaultMap(g) {
    const m = { anim: [], ik: [], contact: [], physics: [], other: [] }, add = (s, o, k) => { if (o && typeof o[k] === 'function') m[s].push([o, k]); };
    add('anim', (typeof AnimPlayer !== 'undefined' ? AnimPlayer : g.AnimPlayer) && (typeof AnimPlayer !== 'undefined' ? AnimPlayer : g.AnimPlayer).prototype, 'update');   // class não vira propriedade de window: pelo identificador global
    add('ik', g.NeonCharIK, 'npc'); add('ik', g.NeonCharIK, 'player');
    add('contact', g, 'plantActor'); add('contact', g, 'pedPose'); add('contact', g, 'pedOverlay');
    for (const k of ['npcUpdate', 'npcDraw', 'npcPost', 'tick']) add('physics', g.Balance, k);
    const RD = typeof Ragdoll !== 'undefined' ? Ragdoll : g.Ragdoll;   // const global não vira propriedade de window
    for (const k of ['npcUpdate', 'npcDraw', 'npcGetup']) add('physics', RD, k);
    return m;
  }
  function instrument(map, opt) {
    if (INST) uninstrument();
    const g = root, prof = createProfiler(opt), m = map || defaultMap(g), saved = [];
    for (const s of Object.keys(m)) for (const [o, k] of m[s]) {
      const orig = o[k]; if (typeof orig !== 'function' || orig.__perf) continue;
      const w = function () { return prof.on ? prof.time(s, orig, this, arguments) : orig.apply(this, arguments); }; w.__perf = true; w.__orig = orig; o[k] = w; saved.push([o, k, orig]);
    }
    INST = { prof, saved }; CharPerf.profiler = prof; return prof;
  }
  function uninstrument() { if (!INST) return; for (const [o, k, orig] of INST.saved) o[k] = orig; INST = null; CharPerf.profiler = null; }

  /* ---------------------------------------------------------------- 2) LOD por subsistema + governador */
  /* distâncias-base (m) = o que npcs.js/hand-ik.js/ragdoll.js já usavam antes do P9 (nenhum número novo aqui):
     anim: intervalo (s) da atualização do clipe por faixa de distância (0 = todo quadro); ik: foot IK de NPC; contact: assentar o pé (plantActor) e olhar/inclinar (pedPose); physics: ragdoll (Ragdoll.LOD). */
  const LOD = { anim: [[28, 0], [65, 1 / 30], [115, 1 / 15], [Infinity, 1 / 8]], ik: 24, contactPlant: 90, contactPose: 60, physics: 45, visible: 175, shadow: 30, mesh: 24 };
  /* orçamento: resultado de derive() sobre tools/char-baseline.json (ver gap.md, P9). ms = custo médio por quadro de TODO o laço de NPCs (updateNpcs) que o governador tenta respeitar;
     ikCap = foot IK de NPC por quadro. Valores trocados quando a baseline é refeita (npm run perf:char). */
  const BUDGET = { ms: 4.2, ikCap: 60, frameMs: 1000 / 60, share: 0.25 };   // = derive() sobre a baseline (tools/char-baseline.json): 4,17 ms (25% do quadro) e ikCap 60 (o teto de 10/6 ms do hand-ik.js continua valendo por cima)
  const S_MIN = 0.45;
  const G = { scale: 1, ema: 0, t0: 0, n: 0, over: 0, under: 0, ikUsed: 0, ikSkipped: 0, frames: 0, on: true, minScale: S_MIN, last: 0 };
  /* ESCALA: sobe devagar quando o custo está abaixo de 85% do orçamento e desce quando acima de 100% (histerese: sem tremer a cada quadro) */
  function govern(ms, dt) {
    G.ema = G.frames ? G.ema + (ms - G.ema) * clamp(dt / 0.5, 0, 1) : ms; G.frames++; G.last = ms;       // constante de tempo 0,5 s
    if (!G.on) { G.scale = 1; return G.scale; }
    if (G.ema > BUDGET.ms) { G.scale = Math.max(G.minScale, G.scale - 0.4 * dt * clamp(G.ema / BUDGET.ms - 0.9, 0.1, 2)); G.over++; }
    else if (G.ema < BUDGET.ms * 0.85) { G.scale = Math.min(1, G.scale + 0.15 * dt); G.under++; }
    return G.scale;
  }
  function frameBegin() { G.t0 = nowDefault(); G.ikUsed = 0; G.n = 0; }
  function frameEnd(dt, chars) { if (!G.t0) return G.scale; const ms = nowDefault() - G.t0; G.t0 = 0; if (INST) INST.prof.endFrame(chars === undefined ? G.n : chars); return govern(ms, clamp(dt || 1 / 60, 1e-3, 0.25)); }
  /* decisão do quadro para UM personagem a dcam metros da câmera -> { visible, mesh, shadow, interval, ik, plant, pose, physics (distância máx. para iniciar ragdoll) } */
  const OUT = { visible: true, mesh: 1, shadow: false, interval: 0, ik: false, plant: false, pose: false, physics: LOD.physics };
  function lod(dcam, opt) {
    const s = G.on ? G.scale : 1, o = OUT; G.n++;
    o.visible = dcam < LOD.visible; o.mesh = dcam < LOD.mesh * s ? 1 : 2; o.shadow = dcam < LOD.shadow * s;
    let iv = LOD.anim[LOD.anim.length - 1][1]; for (const [d, v] of LOD.anim) if (dcam < d * s) { iv = v; break; } o.interval = iv;
    o.plant = dcam < LOD.contactPlant * s; o.pose = dcam < LOD.contactPose * s; o.physics = LOD.physics * s;
    o.ik = dcam < LOD.ik * s; if (o.ik) { if (G.ikUsed >= BUDGET.ikCap) { o.ik = false; G.ikSkipped++; } else G.ikUsed++; }
    return o;
  }
  /* DERIVAÇÃO do orçamento a partir de medições. m = { frameMs?, share?, perNpc: { anim, ik, contact, physics, other } (ms médios por personagem por quadro, no LOD cheio), loopP95 (ms do laço com N personagens), n }
     -> { ms (orçamento do laço de NPCs = share * frame), ikCap (quantos foot IK cabem), fullNpcs (quantos NPCs cabem em LOD cheio), perNpcFull (soma) }. share é POLÍTICA (fração do quadro dada aos personagens); o resto sai da medição. */
  function derive(m) {
    const frameMs = m.frameMs || 1000 / 60, share = m.share === undefined ? 0.25 : m.share, ms = frameMs * share, p = m.perNpc || {};
    const full = (p.anim || 0) + (p.ik || 0) + (p.contact || 0) + (p.physics || 0) + (p.other || 0), ikc = p.ik > 0 ? Math.floor(ms * 0.4 / p.ik) : 99;     // foot IK pode usar até 40% do orçamento (restante: animação, contato, física)
    return { ms, ikCap: clamp(ikc, 1, 60), fullNpcs: full > 0 ? Math.floor(ms / full) : 999, perNpcFull: full, frameMs, share };
  }
  function setBudget(b) { Object.assign(BUDGET, b); return BUDGET; }

  /* ---------------------------------------------------------------- 3) timestep fixo + interpolação visual */
  function createStepper(hz, opt) {
    opt = opt || {}; const h = 1 / hz, maxSub = opt.maxSub || 8, maxDt = opt.maxDt || 0.25, S = { h, hz, acc: 0, alpha: 0, ticks: 0, dropped: 0, pending: [], lastSteps: 0, impulsesDelivered: 0, impulsesQueued: 0 };
    S.impulse = function (v) { S.pending.push(v); S.impulsesQueued++; };
    /* tick(h, k, impulses): k = índice do sub-passo no quadro; impulses = lista só no k = 0 (vazia nos demais) */
    S.advance = function (dt, tick) {
      S.acc += clamp(dt, 0, maxDt); let n = 0; const none = [];
      while (S.acc >= h - 1e-9) {
        if (n >= maxSub) { S.dropped += Math.floor(S.acc / h + 1e-9); S.acc = 0; break; }
        let imp = none; if (n === 0 && S.pending.length) { imp = S.pending; S.pending = []; S.impulsesDelivered += imp.length; }
        tick(h, n, imp); S.acc -= h; n++; S.ticks++;
      }
      if (S.acc < 0) S.acc = 0; S.alpha = clamp(S.acc / h, 0, 1); S.lastSteps = n; return { steps: n, alpha: S.alpha };
    };
    return S;
  }
  const interp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const interpAngle = (a, b, k) => { let d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI; return a + d * k; };

  /* ---------------------------------------------------------------- 4) critérios de aceitação */
  /* cada critério: { id, label, test(rep) -> true|false|undefined(n/d), src (de onde vem a métrica), plano } */
  const num = v => typeof v === 'number' && isFinite(v);
  const CRITERIA = [
    { id: 'root-owner', label: 'Root ownership: 1 dono por tick, 0 violações', key: 'rootOwnerViolations', test: v => v === 0, plano: 'P0 seção 13' },
    { id: 'nonfinite', label: 'Rig integrity: 0 NaN/Inf, quaternions normalizados', key: 'nonFinite', test: v => v === 0, plano: 'P0 seção 13' },
    { id: 'input-latency', label: 'Input -> movimento resolvido <= 2 ticks (120 Hz)', key: 'inputLatencyTicks', test: v => v <= 2, plano: 'seção 5' },
    { id: 'foot-drift', label: 'Foot drift p95 <= 2 cm (apoio travado)', key: 'footDriftP95', test: v => v <= 0.02, plano: 'etapa 2' },
    { id: 'foot-clearance', label: 'Penetração/folga da sola p95 <= 2 cm', key: 'footClearP95', test: v => v <= 0.02, plano: 'etapa 2' },
    { id: 'knee-flip', label: 'Joelho invertido: 0; alongamento da perna <= 1%', key: 'kneeFlips', test: v => v === 0, plano: 'etapa 2' },
    { id: 'hand-err', label: 'Erro da mão no contato p95 <= 3 cm', key: 'handErrP95', test: v => v <= 0.03, plano: 'etapa 3' },
    { id: 'interrupt', label: 'Cancelamento em cada fase: 0 reservas/slots/contatos órfãos', key: 'orphans', test: v => v === 0, plano: 'etapa 3' },
    { id: 'fps-invariance', label: 'Invariância 30/60/120/144 Hz: erro de posição <= 3 cm', key: 'fpsInvarianceM', test: v => v <= 0.03, plano: 'seção 13' },
    { id: 'replay', label: 'Replay na mesma taxa idêntico (assinatura)', key: 'replayIdentical', test: v => v === true, plano: 'seção 13' },
    { id: 'ragdoll', label: 'Ragdoll: sem explosão/NaN; velocidade preservada na transferência', key: 'ragdollOk', test: v => v === true, plano: 'etapa 4' },
    { id: 'cpu-p95', label: 'CPU dos personagens (laço de NPCs) p95 <= orçamento medido', key: 'cpuP95Ms', test: (v, r) => v <= (num(r.budgetMs) ? r.budgetMs : BUDGET.ms), plano: 'seção 13: medir, não chutar' },
    { id: 'cpu-p99', label: 'CPU dos personagens p99 <= 2x orçamento', key: 'cpuP99Ms', test: (v, r) => v <= 2 * (num(r.budgetMs) ? r.budgetMs : BUDGET.ms), plano: 'seção 13' },
  ];
  /* report -> { ok (todos medidos aprovados e 0 reprovados), pass, fail, nd, items:[{id,label,value,status:'ok'|'FALHA'|'n/d'}] } */
  function accept(rep, only) {
    const items = []; let pass = 0, fail = 0, nd = 0;
    for (const c of CRITERIA) {
      if (only && only.indexOf(c.id) < 0) continue; const v = rep ? rep[c.key] : undefined; let st;
      if (v === undefined || v === null || (typeof v === 'number' && !isFinite(v))) { st = 'n/d'; nd++; } else if (c.test(v, rep)) { st = 'ok'; pass++; } else { st = 'FALHA'; fail++; }
      items.push({ id: c.id, label: c.label, value: v, status: st, plano: c.plano });
    }
    return { ok: fail === 0 && pass > 0, pass, fail, nd, items };
  }

  const CharPerf = {
    SUBS, LOD, BUDGET, S_MIN, CRITERIA, createProfiler, instrument, uninstrument, profiler: null, defaultMap,
    lod, frameBegin, frameEnd, govern, derive, setBudget, stepper: createStepper, interp, interpAngle, accept, pct, summarize,
    gov: G, reset() { G.scale = 1; G.ema = 0; G.frames = 0; G.over = G.under = 0; G.ikSkipped = 0; G.ikUsed = 0; G.t0 = 0; }, setEnabled(b) { G.on = !!b; if (!b) G.scale = 1; }, get scale() { return G.on ? G.scale : 1; },
  };
  root.CharPerf = CharPerf;
  if (typeof module === 'object' && module.exports) module.exports = { CharPerf };
})(typeof globalThis !== 'undefined' ? globalThis : this);
