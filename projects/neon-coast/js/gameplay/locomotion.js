/* NEON COAST — Locomoção do jogador a pé (lógica pura: roda no jogo, no editor e em Node, sem assets).
   Camadas:
     1) INTENÇÃO  intent(): teclas + câmera -> direção desejada (resposta imediata, sem filtro de entrada);
     2) VELOCIDADE DESEJADA: ctx.sp (andar/correr/mirar/vadear), vinda do update.js;
     3) FÍSICA    step(): massa só na velocidade (aceleração/desaceleração), giro com taxa angular limitada e sem overshoot, meia-volta
                  brusca freia antes de virar. Subpassos de no máximo 1/120 s e suavizações 1-exp(-k·dt): mesma trajetória a 30/60/144 fps;
     4) POSE      pose(): blend space 1D walk/run/sprint por velocidade, fase da passada integrada pela DISTÂNCIA percorrida
                  (stride matching: taxa do clipe = velocidade física / velocidade de passada do clipe) e fases alinhadas entre clipes.
   predict() expõe a trajetória prevista (posições futuras) para motion matching.
   O estado fica no próprio objeto (o `player`): h, vx, vz, mv, skidT, stopT, lean, pitchLean, sph (fase), moving. */
'use strict';
(function (scope) {
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const frac = x => x - Math.floor(x);

  const CFG = {
    SUB: 1 / 120,            // subpasso máximo da física (s)
    TURN_MAX: 15,            // teto de giro do corpo (rad/s) = 14,3°/quadro a 60 fps
    TURN_K: 16,              // ganho do giro (1/s): chega ao alvo sem overshoot
    AIM_K: 18, AIR_K: 14,    // giro do corpo mirando (rumo à câmera) / no ar (rumo à velocidade)
    STEER_GROUND: 12, STEER_AIR: 3,   // mirando/no ar: velocidade vetorial segue a entrada
    ACC_START: 7.5, ACC_RUN: 6, ACC_SPRINT: 5, DEC_SHARP: 17, DEC_STEER: 7, DEC_FREE: 9.5,
    SHARP_ANGLE: 2.3, SHARP_SPEED: 3.6, SKID_TIME: 0.45, STOP_SPEED: 4.2, STOP_TIME: 0.55,
    MOVE_ON: 0.6, MOVE_OFF: 0.4,     // histerese parado <-> andando (m/s)
    RATE_MIN: 0.3, RATE_MAX: 2.2,    // limites de segurança da taxa do clipe
    PREDICT: [0.2, 0.4, 0.6, 0.8, 1.0]
  };

  /* ---------- camada 1: intenção ---------- */
  function intent(out, mx, mz, camA) {
    const sa = Math.sin(camA), ca = Math.cos(camA), dx = sa * mx - ca * mz, dz = ca * mx + sa * mz, l = Math.hypot(dx, dz);
    out.l = l > 0 ? 1 : 0; out.mag = Math.min(1, l);
    out.dx = l > 0 ? dx / l : 0; out.dz = l > 0 ? dz / l : 0;
    out.heading = l > 0 ? Math.atan2(dx, dz) : 0;
    return out;
  }
  function init(st) {
    if (st.h === undefined) st.h = 0;
    for (const k of ['vx', 'vz', 'mv', 'skidT', 'stopT', 'lean', 'pitchLean', 'mvPrev', 'sph', 'dX', 'dZ']) if (st[k] === undefined) st[k] = 0;
    if (st.moving === undefined) st.moving = false;
    return st;
  }
  function create() { return init({}); }

  /* gira h rumo a target: aproximação exponencial (sem overshoot) com teto de taxa angular; exata para qualquer dt */
  function turnTo(h, target, k, dt, maxRate) {
    const s = wrap(target - h) * (1 - Math.exp(-k * dt)), m = (maxRate === undefined ? CFG.TURN_MAX : maxRate) * dt;
    return h + (s > m ? m : s < -m ? -m : s);
  }

  /* ---------- camada 3: física (um subpasso) ---------- */
  function sub(st, I, c, h) {
    const l = I.l, sp = c.sp * (I.mag > 0 ? I.mag : 1);
    if (c.stunned) { st.vx = st.vz = st.mv = 0; st.skidT = Math.max(0, st.skidT - h); st.stopT = Math.max(0, st.stopT - h); return; }
    if (c.aiming || c.air) {
      const k = 1 - Math.exp(-(c.air ? CFG.STEER_AIR : CFG.STEER_GROUND) * h), tx = l > 0 ? I.dx * sp : 0, tz = l > 0 ? I.dz * sp : 0;
      st.vx += (tx - st.vx) * k; st.vz += (tz - st.vz) * k; st.mv = Math.hypot(st.vx, st.vz); st.skidT = 0; st.stopT = 0;
      if (c.aiming) st.h = turnTo(st.h, c.camA, CFG.AIM_K, h);
      else if (st.mv > 0.4) st.h = turnTo(st.h, Math.atan2(st.vx, st.vz), CFG.AIR_K, h);
      return;
    }
    const mv = st.mv, diff = l > 0 ? wrap(I.heading - st.h) : 0, ad = Math.abs(diff), want = l > 0 ? sp : 0;
    const sharp = l > 0 && ad > CFG.SHARP_ANGLE && mv > CFG.SHARP_SPEED;           // meia-volta correndo: primeiro freia
    if (sharp && !(st.skidT > 0)) st.skidT = CFG.SKID_TIME;
    if (l > 0) {
      const rate = Math.min(CFG.TURN_MAX, mv < 1.2 ? 12 : lerp(9, 3.8, clamp((mv - 1.2) / 7.8, 0, 1)));
      const scale = ad > CFG.SHARP_ANGLE ? 1 - smooth(CFG.SHARP_SPEED, 7, mv) : 1;   // virada brusca rápida: gira só depois de perder velocidade (contínuo, sem trava)
      st.h = turnTo(st.h, I.heading, CFG.TURN_K, h, rate * scale);
    }
    const target = sharp ? 0 : want * (1 - 0.35 * smooth(0.6, 1.6, ad) * smooth(1.5, 2.5, mv));
    const acc = target > mv ? lerp(CFG.ACC_START, c.sprint ? CFG.ACC_SPRINT : CFG.ACC_RUN, smooth(1.5, 2.5, mv)) : (sharp ? CFG.DEC_SHARP : l > 0 ? CFG.DEC_STEER : CFG.DEC_FREE);
    if (l === 0 && mv > CFG.STOP_SPEED && !(st.stopT > 0)) st.stopT = CFG.STOP_TIME;  // soltou a corrida: freada
    st.mv = mv + clamp(target - mv, -acc * h, acc * h);
    st.vx = Math.sin(st.h) * st.mv; st.vz = Math.cos(st.h) * st.mv;
    st.skidT = Math.max(0, st.skidT - h); st.stopT = l > 0 ? 0 : Math.max(0, st.stopT - h);
  }

  /* um quadro: subpassos com ponto médio (posição exata para aceleração constante). Devolve st com o deslocamento em st.dX/st.dZ */
  function step(st, I, dt, c) {
    init(st);
    if (!(dt > 0)) { st.dX = st.dZ = 0; return st; }
    const n = Math.max(1, Math.ceil(dt / CFG.SUB - 1e-9)), h = dt / n, h0 = st.h, mv0 = st.mvPrev;
    let dx = 0, dz = 0, dh = 0;
    for (let i = 0; i < n; i++) {
      const vx = st.vx, vz = st.vz, hh = st.h; sub(st, I, c, h);
      dx += (vx + st.vx) * 0.5 * h; dz += (vz + st.vz) * 0.5 * h; dh += wrap(st.h - hh);
    }
    st.dX = dx; st.dZ = dz;
    /* corpo inclinado para dentro da curva e para a frente ao arrancar (suavização independente de FPS) */
    const free = !(c.aiming || c.stunned), tr = dh / dt, acc = (st.mv - mv0) / dt; st.mvPrev = st.mv;
    const lt = free ? clamp(-tr * st.mv * 0.045, -0.2, 0.2) : 0, pt = free ? clamp(acc * 0.018, -0.09, 0.1) : 0;
    st.lean += (lt - st.lean) * (1 - Math.exp(-7 * dt)); st.pitchLean += (pt - st.pitchLean) * (1 - Math.exp(-5 * dt));
    return st;
  }
  /* bateu em algo: o deslocamento real (moved, m/s) foi bem menor que o pretendido -> perde a velocidade */
  function collided(st, movedSpeed) { if (movedSpeed < st.mv * 0.6) st.mv = Math.max(movedSpeed, 0); }

  /* ---------- trajetória prevista (sem colisão): mesma física, mantendo a intenção atual ----------
     out[i] = { t, x, z, h, speed } nos instantes CFG.PREDICT; reutiliza `out` se for passado */
  const _ps = {};
  function predict(st, I, c, out, x0, z0) {
    out = out || []; for (const k in st) if (typeof st[k] === 'number' || typeof st[k] === 'boolean') _ps[k] = st[k];
    let x = x0 === undefined ? st.x || 0 : x0, z = z0 === undefined ? st.z || 0 : z0, t = 0;
    CFG.PREDICT.forEach((T, i) => {
      step(_ps, I, T - t, c); x += _ps.dX; z += _ps.dZ; t = T;
      const o = out[i] || (out[i] = { t: 0, x: 0, z: 0, h: 0, speed: 0 }); o.t = T; o.x = x; o.z = z; o.h = _ps.h; o.speed = _ps.mv;
    });
    out.length = CFG.PREDICT.length; return out;
  }

  /* ---------- camada 4: pose (stride matching + blend space 1D) ----------
     info de clipe: dur (s), speed (m/s da raiz no próprio clipe), pk (fase 0..1 em que a coxa esquerda atinge o extremo: referência para alinhar os ciclos).
     Tabela medida nos .ifp do jogo (tools/test-locomotion.js confere com os arquivos reais quando existem); no jogo o valor vem do clipe carregado. */
  const TABLE = {
    walk_player: { dur: 1.1167, speed: 1.5444, pk: 0.8955 }, run_player: { dur: 0.7333, speed: 5.7009, pk: 0.75 }, sprint_civi: { dur: 0.5333, speed: 9.5618, pk: 0 },
    walk_armed: { dur: 1.1333, speed: 1.5217, pk: 0.8824 }, run_armed: { dur: 0.7333, speed: 5.7022, pk: 0.75 },
    gunmove_fwd: { dur: 1, speed: 1.8535, pk: 0.9 }, gunmove_bwd: { dur: 1.0333, speed: 1.8523, pk: 0.5484 }, gunmove_l: { dur: 1, speed: 1.8027, pk: 0.8667 }, gunmove_r: { dur: 1, speed: 1.8027, pk: 0.1333 }
  };
  const GAITS = { unarmed: ['WALK_player', 'run_player', 'sprint_civi'], armed: ['WALK_armed', 'run_armed'] };
  function measure(clip) {                     // dur/speed/pk direto do clipe carregado (nós: raiz = osso 0, coxa esquerda = osso 41)
    if (clip._loco) return clip._loco;
    let speed = 0, pk = 0;
    const r = clip.nodes && clip.nodes.find(n => n.bone === 0 && n.trans && n.frames > 1);
    if (r) { const f = r.frames - 1, span = r.times[f] - r.times[0]; if (span > 0) speed = Math.hypot(r.trans[f * 3] - r.trans[0], r.trans[f * 3 + 1] - r.trans[1]) / span; }
    if (clip._eid && speed > 15) speed = 15;
    const th = clip.nodes && clip.nodes.find(n => n.bone === 41 && n.frames > 1);
    if (th && clip.duration > 0) { let mx = -9; for (let i = 0; i < th.frames; i++) { const x = th.quats[i * 4] * (th.quats[i * 4 + 3] < 0 ? -1 : 1); if (x > mx) { mx = x; pk = th.times[i] / clip.duration; } } }
    return clip._loco = { dur: clip.duration, speed, pk: frac(pk) };
  }
  function clipInfo(name) {
    if (typeof scope.findClip === 'function') { const c = scope.findClip(name); if (c && c.duration > 0) { const m = measure(c); if (m.speed > 0.05) return m; } }
    return TABLE[name.toLowerCase()] || null;
  }
  const _L = { move: false, clip: '', mix: '', w: 0, rate: 1, t0: 0, mixOff: 0, phase: 0, speed: 0, stride: 0 };
  /* clips: lista de clipes de locomoção em ordem crescente de velocidade; spd: velocidade física (m/s); dist: deslocamento real do quadro (m);
     force: já está andando (mirando) -> ignora a histerese. Devolve (objeto reutilizado):
       clip/mix/w  clipe principal, clipe misturado e peso do mix (0..1)   t0  tempo do clipe principal no INÍCIO do quadro
       rate        taxa efetiva do clipe principal (avança a fase exatamente pela distância)   mixOff  deslocamento de fase do mix
       stride      comprimento da passada misturada (m/ciclo)   phase  fase após o quadro */
  function pose(st, clips, spd, dist, dt, force) {
    init(st); const L = _L; L.move = false; L.mix = ''; L.w = 0;
    const was = st.moving; st.moving = force ? spd > 0.05 : spd > (was ? CFG.MOVE_OFF : CFG.MOVE_ON);
    if (!st.moving) return L;
    const nodes = []; for (const n of clips) { const i = clipInfo(n); if (i) nodes.push({ n, d: i.dur, s: i.speed, pk: i.pk, S: i.speed * i.dur }); }
    if (!nodes.length) { st.moving = false; return L; }
    if (!was) st.sph = 0.25;                                     // saindo do parado: a perna começa passando (não no extremo)
    let a = nodes[0], b = null, w = 0;
    if (spd >= nodes[nodes.length - 1].s) a = nodes[nodes.length - 1];
    else if (spd > nodes[0].s) { let i = 0; while (i < nodes.length - 2 && spd >= nodes[i + 1].s) i++; a = nodes[i]; b = nodes[i + 1]; w = (spd - a.s) / (b.s - a.s); }
    const S = b ? lerp(a.S, b.S, w) : a.S, adv = Math.max(0, dist) / S, ph0 = st.sph;
    st.sph = frac(ph0 + adv);
    L.move = true; L.clip = a.n; L.mix = b ? b.n : ''; L.w = b ? w : 0; L.mixOff = b ? b.pk - a.pk : 0;
    L.t0 = frac(ph0 + a.pk) * a.d; L.stride = S; L.phase = st.sph; L.speed = spd;
    L.rate = dt > 0 ? clamp(adv / dt * a.d, CFG.RATE_MIN, CFG.RATE_MAX) : 1;
    return L;
  }

  const api = { CFG, GAITS, TABLE, intent, init, create, turnTo, step, collided, predict, pose, clipInfo, wrap, smooth };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.Locomotion = api;
})(typeof window !== 'undefined' ? window : globalThis);
