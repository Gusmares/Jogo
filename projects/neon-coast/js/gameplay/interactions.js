/* NEON COAST — Interações contextuais (Character Dynamics, fase 3A): SmartObjects, slots, Motion Warping limitado, Contact Constraints e cancelamento.
   Núcleo PURO (sem THREE, sem DOM): roda no jogo, no editor e em Node (tools/test-interactions.js). A cola com o jogo fica no fim do arquivo (Interactions.game).
   Documentação e contrato para a fase 3B (veículos): engine/docs/character-dynamics-fase3.md.

   Modelo:
     SmartObject  { id, type, pos, yaw, frames, state, slots[], dyn, manip }. Os pontos de contato ficam em coordenadas LOCAIS de um quadro (frame) do objeto
                  ('root' ou uma peça articulada, ex.: a folha da porta, que gira em torno de uma dobradiça): se o objeto anda ou gira, o contato vai junto.
     Slot         um jeito de usar o objeto: aproximação (pose local + tolerância), contatos de mão/pé/pelve, alvo do olhar, animação-base GENÉRICA (ANIMS: push_door, sit, pickup,
                  lean… um clipe serve a vários objetos), comportamento (behaviors: door, sit, lean, carry) e fases approach -> align -> contact -> action -> (hold) -> release -> done.
     Session      uma tentativa de uso: máquina de fases em passos fixos de no máx. 1/120 s (mesmo resultado a 30/60/144 fps), contatos com blend de entrada/saída, cancelamento.
   Convenções: yaw gira em torno de +Y como o THREE (x' = x·cos + z·sin, z' = −x·sin + z·cos); frente do personagem = (sin h, cos h); ESQUERDA do personagem = (cos h, −sin h).
   Nunca garante contato atravessando geometria: o Motion Warping só corrige dentro de limites e só por caminho livre; fora dos limites o personagem anda até a aproximação (locomotion). */
'use strict';
(function (root) {
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
  const wrap = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const len = a => Math.hypot(a[0], a[1], a[2]), dist = (a, b) => len(sub(a, b));
  const rotY = (yaw, v) => { const c = Math.cos(yaw), s = Math.sin(yaw); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
  const expA = (dt, tau) => 1 - Math.exp(-dt / Math.max(tau, 1e-6));
  const DEG = Math.PI / 180;

  const CFG = {
    SUB: 1 / 120,                    // passo máximo da simulação da sessão (s)
    BODY: { shoulderH: 1.48, halfW: 0.2, L1: 0.257, L2: 0.281, standH: 1.05, radius: 0.28 },   // modelo do corpo (m): ombro, braço (osso do braço + antebraço), altura da pelve em pé
    REACH_OK: 0.97, REACH_OUT: 1.06, // fração do alcance (L1+L2) em que o contato começa a perder peso / some
    USE_RADIUS: 2.0, STEP_UP: 0.45,  // distância máxima até a aproximação, desnível máximo até ela
    WARP: { maxDist: 0.6, maxAngle: 1.0, speed: 1.3, turn: 4.5, minDur: 0.22 },
    TIMING: { contact: 0.3, action: 1.2, release: 0.3 }, FADE_IN: 0.2, FADE_OUT: 0.15,
    APPROACH: { speedMin: 1.0, speedMax: 2.4, gain: 1.6, timeout: 6, stuckT: 1.3, stuckD: 0.08, turnRate: 5 },
    PICK: { gaze: 1.5, minCos: 0.2, near: 0.8, car: 4.8 },    // custo = distância + gaze·(1−cosθ); só olhando para o objeto (cosθ ≥ minCos) a menos que esteja a < near
    HARD: ['push', 'shot', 'fall', 'hurt', 'dead', 'car', 'stun', 'trans'],   // causas que devolvem o personagem ao estado seguro NA HORA (sem animação de saída)
    PROTECTED: ['dead', 'removed', 'cleanup', 'flag', 'despawn'],            // causas que NENHUM perfil pode ignorar (morte, objeto removido, limpeza do token, flag desligada)
    POLICIES: ['block', 'path', 'none']                                       // collisionPolicy: block = aproximação e caminho livres; path = só o caminho do warp; none = ator já está no lugar (sem checagem)
  };

  /* ---------------------------------------------------------------- animações-base genéricas
     spec por fase: { clip, loop, fit (tempo do clipe = u·duração, de from a to), gait (clipe de andar com taxa pela velocidade), noFoot (sem Foot IK), lean }.
     O jogo toca o clipe (player-model.js); o núcleo só diz qual e em que ponto. Um clipe adaptado serve a vários objetos. */
  const ANIMS = {
    push_door: { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'IDLE_stance', loop: true }, action: { clip: 'WALK_player', loop: true, gait: true }, release: { clip: 'IDLE_stance', loop: true } },
    sit: { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'IDLE_stance', loop: true }, action: { clip: 'SEAT_down', fit: true, noFoot: true }, hold: { clip: 'SEAT_idle', loop: true, noFoot: true }, release: { clip: 'SEAT_up', fit: true, noFoot: true } },
    pickup: { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'pickup_box', fit: true, to: 0.5 }, action: { clip: 'pickup_box', fit: true, from: 0.5, to: 1 }, hold: { clip: 'IDLE_stance', loop: true, gait: true }, release: { clip: 'pickup_box', fit: true, from: 1, to: 0.5 } },
    lean: { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'IDLE_stance', loop: true }, action: { clip: 'IDLE_stance', loop: true, lean: true }, hold: { clip: 'Plyrlean_loop', loop: true, lean: true }, release: { clip: 'IDLE_stance', loop: true, lean: true } }
  };
  function defineAnim(name, spec) { ANIMS[name] = spec; return spec; }

  /* ---------------------------------------------------------------- SmartObject */
  class SmartObject {
    constructor(def) {
      this.id = def.id; this.type = def.type || 'generic'; this.pos = (def.pos || [0, 0, 0]).slice(); this.yaw = def.yaw !== undefined ? def.yaw : (def.yawDeg || 0) * DEG;
      this.frames = def.frames || {}; this.state = Object.assign({}, def.state);
      this.version = def.version || 1; this.objectType = def.objectType || this.type; this.slots = (def.slots || []).map(sl => normalizeSlot(sl, def)); this.dyn = def.dyn ? Object.assign({ vel: 0, drive: null, idleT: 0, key: 'angle' }, def.dyn) : null;
      if (this.dyn && this.state[this.dyn.key] === undefined) this.state[this.dyn.key] = 0;
      this.radius = def.radius || 1.6; this.manip = def.manip || null; this.cond = def.cond || null; this.meta = def.meta || {};
      this.occupant = {}; this.lock = null; this.carried = null; this.mesh = null; this.onTransform = null;
    }
    setTransform(pos, yaw) { this.pos[0] = pos[0]; this.pos[1] = pos[1]; this.pos[2] = pos[2]; if (yaw !== undefined) this.yaw = yaw; if (this.onTransform) this.onTransform(this); }
    /* ponto local de um quadro -> mundo (peças articuladas giram em torno do pivô pelo ângulo de state[key]) */
    toWorld(frame, l) {
      let p = l.slice(), f = frame; const chain = [];
      while (f && f !== 'root') { const fr = this.frames[f]; if (!fr) break; chain.push(fr); f = fr.parent; }
      for (const fr of chain) { const a = this.state[fr.key || 'angle'] || 0, q = sub(p, fr.pivot); p = add(fr.pivot, rotY(a, q)); }
      return this.rootFn ? this.rootFn(p) : add(this.pos, rotY(this.yaw, p));         // rootFn (opcional): raiz -> mundo com inclinação (veículos: carroceria que rola/arfa)
    }
    toLocal(frame, w) {
      let p = rotY(-this.yaw, sub(w, this.pos)); const chain = []; let f = frame;
      while (f && f !== 'root') { const fr = this.frames[f]; if (!fr) break; chain.push(fr); f = fr.parent; }
      for (let i = chain.length - 1; i >= 0; i--) { const fr = chain[i], a = this.state[fr.key || 'angle'] || 0, q = sub(p, fr.pivot); p = add(fr.pivot, rotY(-a, q)); }
      return p;
    }
    yawOf(frame) { let y = this.yaw, f = frame; while (f && f !== 'root') { const fr = this.frames[f]; if (!fr) break; y += this.state[fr.key || 'angle'] || 0; f = fr.parent; } return y; }
    slot(id) { return this.slots.find(s => s.id === id) || null; }
    /* pose de aproximação do slot no mundo (acompanha o objeto se ele se move) */
    approachOf(slot) { const l = slot.approach.pos, w = this.toWorld('root', [l[0], l[1] || 0, l[2]]); return { x: w[0], z: w[2], yAbs: slot.approach.y !== undefined ? this.pos[1] + slot.approach.y : undefined, h: this.yaw + slot.approach.yaw }; }
  }
  /* InteractionProfile (plano V2, seção 7) = SmartObject + slot: version, objectType, approachSlots[] = slots[], gripSockets = contacts[], seatSockets (slot.seat), allowedActions, reachLimits (REACH_OK/OUT), warpLimits (slot.warp),
     collisionPolicy ('block'|'path'|'none'; padrão do objeto, depois 'block'), animationPhases (ANIMS[slot.anim]) e interruptRules { hard:[causas], soft:[causas], ignore:[causas] } (o padrão do objeto vale para o slot que não declara). */
  function normalizeRules(r) { r = r || {}; return { hard: (r.hard || []).slice(), soft: (r.soft || []).slice(), ignore: (r.ignore || []).slice() }; }
  function normalizeSlot(s, parent) {
    parent = parent || {};
    const o = Object.assign({}, s), ap = Object.assign({ pos: [0, 0, 0.5], yaw: 0, tol: 0.15, tolYaw: 0.25 }, s.approach || {});
    if (ap.pos.length === 2) ap.pos = [ap.pos[0], 0, ap.pos[1]];
    if (s.approach && s.approach.yawDeg !== undefined) ap.yaw = s.approach.yawDeg * DEG;
    o.approach = ap; o.warp = Object.assign({}, CFG.WARP, s.warp); if (o.warp.maxAngleDeg !== undefined) o.warp.maxAngle = o.warp.maxAngleDeg * DEG;
    o.timing = Object.assign({}, CFG.TIMING, s.timing); o.useRadius = s.useRadius || CFG.USE_RADIUS; o.contacts = (s.contacts || []).map(c => Object.assign({ frame: 'root', on: 'contact', off: null, optional: false }, c));
    o.version = s.version || parent.version || 1; o.collisionPolicy = s.collisionPolicy || parent.collisionPolicy || 'block'; o.interruptRules = normalizeRules(s.interruptRules || parent.interruptRules); o.allowedActions = (s.allowedActions || parent.allowedActions || [s.behavior || 'door']).slice(); o.reachLimits = Object.assign({ ok: CFG.REACH_OK, out: CFG.REACH_OUT }, s.reachLimits);
    o.anim = s.anim || 'push_door'; o.behavior = s.behavior || 'door'; o.hold = !!s.hold; o.owns = s.owns !== false; o.lock = !!s.lock; o.posture = s.posture || null; o.prompt = s.prompt || 'Usar';
    return o;
  }
  const bodyOf = a => Object.assign({}, CFG.BODY, a && a.body);
  /* ombro do braço (chain 'lhand'|'rhand') no mundo, com postura opcional (agachado: shoulderH menor; inclinado: shoulderFwd) */
  function shoulderOf(a, chain, posture) {
    const b = bodyOf(a), p = posture || {}, side = chain[0] === 'l' ? 1 : -1, o = rotY(a.h, [side * b.halfW, p.shoulderH !== undefined ? p.shoulderH : b.shoulderH, p.shoulderFwd || 0]);
    return [a.x + o[0], (a.y || 0) + o[1], a.z + o[2]];
  }
  const armReach = a => { const b = bodyOf(a); return b.L1 + b.L2; };

  /* ---------------------------------------------------------------- Motion Warping limitado */
  const Warp = {
    /* plano: ok só se distância e ângulo ficam nos limites. dur respeita velocidade máx. de translação e giro (nada de teleporte) */
    plan(from, to, lim) {
      lim = Object.assign({}, CFG.WARP, lim); const dist_ = Math.hypot(to.x - from.x, to.z - from.z), ang = Math.abs(wrap(to.h - from.h));
      const ok = dist_ <= lim.maxDist + 1e-9 && ang <= lim.maxAngle + 1e-9, dur = Math.max(lim.minDur, dist_ / lim.speed, ang / lim.turn);
      return { ok, reason: ok ? null : dist_ > lim.maxDist ? 'dist' : 'angle', dist: dist_, ang, dur };
    },
    eval(from, to, u) { const p = smooth(u); return { x: lerp(from.x, to.x, p), z: lerp(from.z, to.z, p), h: from.h + wrap(to.h - from.h) * p }; },
    /* o caminho do warp está livre? (amostra o segmento com o teste de colisão do ambiente) */
    sweepFree(from, to, r, env, ignore) {
      if (!env || !env.blocked) return true; const n = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.1));
      for (let i = 0; i <= n; i++) { const t = i / n; if (env.blocked(lerp(from.x, to.x, t), lerp(from.z, to.z, t), r, ignore)) return false; }
      return true;
    }
  };

  /* ---------------------------------------------------------------- validação antes de iniciar */
  /* actor: { x, y, z, h, body? }  env: { ground(x,z), blocked(x,z,r,obj), handsFree?, scene? }. Devolve { ok, reason, approach, dist, walk, worstReach } */
  function validate(a, obj, slot, env, opt) {
    env = env || {}; opt = opt || {}; const res = { ok: false, reason: null, approach: null, dist: 0, walk: false, worstReach: 0 };
    if (obj.cond && obj.cond(obj, a, env)) { res.reason = 'cond'; return res; }
    if (slot.cond && typeof slot.cond === 'function' && slot.cond(obj, a, env)) { res.reason = 'cond'; return res; }
    if (slot.require && !slotRequire(slot.require, obj)) { res.reason = 'state'; return res; }
    if (obj.occupant[slot.id] || (slot.lock && obj.lock)) { res.reason = 'busy'; return res; }
    const A = obj.approachOf(slot); res.approach = A; res.dist = Math.hypot(A.x - a.x, A.z - a.z);
    if (res.dist > slot.useRadius) { res.reason = 'far'; return res; }
    const gy = A.yAbs !== undefined ? A.yAbs : env.ground ? env.ground(A.x, A.z) : a.y || 0;
    if (Math.abs(gy - (a.y || 0)) > CFG.STEP_UP) { res.reason = 'level'; return res; }
    if (slot.needHands && env.handsFree === false) { res.reason = 'hands'; return res; }
    const pol = slot.collisionPolicy;
    if (pol === 'block' && env.blocked && env.blocked(A.x, A.z, bodyOf(a).radius, obj)) { res.reason = 'blocked'; return res; }
    if (pol !== 'none' && env.blocked && !Warp.sweepFree({ x: a.x, z: a.z }, A, bodyOf(a).radius, env, obj)) { res.reason = 'blocked'; return res; }
    /* alcance dos braços: da pose de aproximação até cada contato obrigatório (no estado de início) */
    const pa = { x: A.x, y: gy, z: A.z, h: A.h, body: a.body };
    for (const c of slot.contacts) {
      if (c.optional) continue; const w = obj.toWorld(c.frame, c.local), sh = shoulderOf(pa, c.chain, c.posture || slot.posture), d = dist(sh, w); res.worstReach = Math.max(res.worstReach, d);
      if (d > armReach(a) * slot.reachLimits.ok) { res.reason = 'unreachable'; return res; }
    }
    const w = Warp.plan({ x: a.x, z: a.z, h: a.h }, A, slot.warp); res.walk = res.dist > slot.warp.maxDist || w.reason === 'angle'; res.ok = true; return res;
  }
  function slotRequire(req, obj) { for (const k in req) { const v = obj.state[k], r = req[k]; if (typeof r === 'object') { if (r.max !== undefined && !(v <= r.max)) return false; if (r.min !== undefined && !(v >= r.min)) return false; } else if (v !== r) return false; } return true; }

  /* ---------------------------------------------------------------- comportamentos (o que cada tipo de interação faz com o objeto e com o corpo) */
  const behaviors = {};
  const lookAt = (s) => { const L = s.slot.look; return L ? s.obj.toWorld(L.frame || 'root', L.local) : null; };

  /* ---- porta com dobradiça: a mão empurra/puxa a maçaneta; a folha gira com inércia (obj.dyn) e a mão segue a maçaneta real (contato local na folha) ---- */
  behaviors.door = {
    begin(s) { s.ctx.d = Object.assign({ pushAngle: 1.0, pushEnd: 0.5 }, s.slot.door); },
    enter(s, ph) { if (ph === 'action') s.obj.dyn.idleT = 0; if (ph === 'release' || ph === 'done') s.obj.dyn.drive = null; if (ph === 'action') { s.ctx.p0 = { x: s.a.x, z: s.a.z }; } },
    step(s, ph, u, h) {
      const o = s.obj, d = s.ctx.d;
      if (ph === 'action') {
        o.dyn.idleT = 0; o.dyn.drive = u < d.pushEnd ? d.pushAngle * smooth(u / d.pushEnd) : null;
        const P = s.slot.path; if (P) {                          // caminho do corpo: marcas [x, z, u] em coordenadas locais do objeto; o corpo segue o alvo com folga de 0,12 s (parte/chega suave)
          const pts = P.pts, n = pts.length; let q = null, u0 = 0, p0 = [s.ctx.p0.x, s.ctx.p0.z];
          for (let i = 0; i < n && !q; i++) { const ue = pts[i][2] !== undefined ? pts[i][2] : (i + 1) / n, w = o.toWorld('root', [pts[i][0], 0, pts[i][1]]); if (u <= ue || i === n - 1) { const t = ue > u0 ? clamp((u - u0) / (ue - u0), 0, 1) : 1; q = [lerp(p0[0], w[0], t), lerp(p0[1], w[2], t)]; } else { u0 = ue; p0 = [w[0], w[2]]; } }
          const k = expA(h, 0.12); s.moveRoot(s.a.x + (q[0] - s.a.x) * k, s.a.z + (q[1] - s.a.z) * k);
        }
      }
    },
    finish(s) { s.obj.dyn.drive = null; }
  };

  /* ---- sentar / levantar: a pelve vai da altura em pé até o assento (objeto móvel: segue a pose atual) ---- */
  behaviors.sit = {
    begin(s) { s.ctx.seat = s.slot.seat || { local: [0, 0.46 + 0.13, -0.1] }; },
    seatWorld(s) { return s.obj.toWorld('root', s.ctx.seat.local); },
    enter(s, ph) {
      const b = bodyOf(s.a);
      if (ph === 'action') s.ctx.P0 = [s.a.x, s.a.y + b.standH, s.a.z];
      if (ph === 'release') s.ctx.P0 = s.pelvis ? s.pelvis.slice() : [s.a.x, s.a.y + b.standH, s.a.z];
      if (ph === 'release') s.ctx.exit = this.exitPose(s);
    },
    /* saída: a aproximação se estiver livre; senão tenta de lado e atrás; senão o ponto do próprio assento (o chamador sempre fica de pé em algum lugar) */
    exitPose(s) {
      const A = s.obj.approachOf(s.slot), r = bodyOf(s.a).radius, env = s.env; if (!env.blocked || !env.blocked(A.x, A.z, r, s.obj)) return { x: A.x, z: A.z, h: A.h };
      for (const off of s.slot.exits || [[0.7, 0.2], [-0.7, 0.2], [0, 0.9]]) { const w = s.obj.toWorld('root', [s.slot.approach.pos[0] + off[0], 0, s.slot.approach.pos[2] + off[1]]); if (!env.blocked(w[0], w[2], r, s.obj)) return { x: w[0], z: w[2], h: A.h }; }
      return { x: A.x, z: A.z, h: A.h };
    },
    step(s, ph, u, h) {
      const b = bodyOf(s.a), S = this.seatWorld(s);
      if (ph === 'action') { const P0 = s.ctx.P0, kx = smooth(u / 0.75), ky = smooth((u - 0.2) / 0.8); s.setPelvis([lerp(P0[0], S[0], kx), lerp(P0[1], S[1], ky), lerp(P0[2], S[2], kx)]); s.moveRoot(s.pelvis[0], s.pelvis[2]); }
      else if (ph === 'hold') { s.setPelvis(S); s.moveRoot(S[0], S[2]); s.a.h += wrap(s.obj.yaw + (s.slot.approach.yaw) - s.a.h) * expA(h, 0.08); }
      else if (ph === 'release') { const E = s.ctx.exit, P0 = s.ctx.P0, T = [E.x, s.a.y + b.standH, E.z], ky = smooth(u / 0.7), kx = smooth((u - 0.15) / 0.85); s.setPelvis([lerp(P0[0], T[0], kx), lerp(P0[1], T[1], ky), lerp(P0[2], T[2], kx)]); s.moveRoot(s.pelvis[0], s.pelvis[2]); s.a.h += wrap(E.h - s.a.h) * expA(h, 0.1); }
    },
    finish(s, how, hard) {
      const E = s.ctx.exit || this.exitPose(s); if (s.pelvis || s.phase === 'action' || s.phase === 'hold') { s.moveRoot(E.x, E.z); s.a.h = E.h; }   // estado seguro: em pé em um lugar livre
      s.pelvis = null;
    }
  };

  /* ---- apoiar numa parede/cobertura: o corpo se inclina e a mão toca a superfície ---- */
  behaviors.lean = {
    begin(s) { s.ctx.lean = Object.assign({ angle: 0.16 }, s.slot.lean); },
    enter(s, ph) { if (ph === 'release') s.ctx.leanFrom = s.lean; },
    step(s, ph, u, h) {
      const L = s.ctx.lean.angle;
      if (ph === 'action') s.lean = L * smooth(u); else if (ph === 'hold') s.lean = L; else if (ph === 'release') s.lean = (s.ctx.leanFrom || 0) * (1 - smooth(u));
      if (ph === 'hold') { const A = s.obj.approachOf(s.slot), k = expA(h, 0.1); s.moveRoot(s.a.x + (A.x - s.a.x) * k, s.a.z + (A.z - s.a.z) * k); s.a.h += wrap(A.h - s.a.h) * k; }   // parede que se move: o corpo acompanha
    },
    finish(s) { s.lean = 0; }
  };

  /* ---- pegar / carregar / soltar objeto manipulável: as mãos vão aos pontos de pega (locais ao objeto), o objeto sobe até a frente do peito e segue o personagem ---- */
  behaviors.carry = {
    begin(s) { const m = s.obj.manip || {}; s.ctx.m = Object.assign({ mass: 8, anchor: [0, 1.0, 0.42], putDist: 0.55, restY: 0.25 }, m); s.ctx.rest = { pos: s.obj.pos.slice(), yaw: s.obj.yaw }; },
    anchorWorld(s) { const m = s.ctx.m, w = rotY(s.a.h, m.anchor); return [s.a.x + w[0], (s.a.y || 0) + w[1], s.a.z + w[2]]; },
    groundWorld(s) { const m = s.ctx.m, w = rotY(s.a.h, [0, 0, m.putDist]), x = s.a.x + w[0], z = s.a.z + w[2], g = s.env.ground ? s.env.ground(x, z) : s.a.y || 0; return [x, g + m.restY, z]; },
    enter(s, ph) {
      if (ph === 'action') s.ctx.from = { pos: s.obj.pos.slice(), yaw: s.obj.yaw };
      if (ph === 'hold') { s.obj.carried = s; s.carryMass = s.ctx.m.mass; }
      if (ph === 'release') { s.ctx.from = { pos: s.obj.pos.slice(), yaw: s.obj.yaw }; s.ctx.to = this.groundWorld(s); s.carryMass = 0; }
    },
    step(s, ph, u, h) {
      const o = s.obj;
      if (ph === 'action') { const to = this.anchorWorld(s), k = smooth(u), F = s.ctx.from; o.setTransform([lerp(F.pos[0], to[0], k), lerp(F.pos[1], to[1], k) + Math.sin(Math.PI * k) * 0.06, lerp(F.pos[2], to[2], k)], F.yaw + wrap(s.a.h - F.yaw) * k); }
      else if (ph === 'hold') { const to = this.anchorWorld(s), k = expA(h, 0.05); o.setTransform([lerp(o.pos[0], to[0], k), lerp(o.pos[1], to[1], k), lerp(o.pos[2], to[2], k)], o.yaw + wrap(s.a.h - o.yaw) * expA(h, 0.1)); }
      else if (ph === 'release') { const F = s.ctx.from, to = s.ctx.to, k = smooth(u); o.setTransform([lerp(F.pos[0], to[0], k), lerp(F.pos[1], to[1], k), lerp(F.pos[2], to[2], k)], o.yaw); }
    },
    finish(s, how, hard) {
      const o = s.obj; if (s.ctx.m && (o.carried === s || s.phase === 'action' || s.phase === 'release')) { const g = this.groundWorld(s); o.setTransform(g, o.yaw); }   // cancelou: o objeto cai no chão à frente
      o.carried = null; s.carryMass = 0;
    }
  };

  function polyAt(pts, k) {
    let L = 0; const seg = []; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); L += d; }
    if (L < 1e-9) return pts[pts.length - 1]; let s = k * L;
    for (let i = 0; i < seg.length; i++) { if (s <= seg[i] || i === seg.length - 1) { const t = seg[i] > 0 ? clamp(s / seg[i], 0, 1) : 1; return [lerp(pts[i][0], pts[i + 1][0], t), lerp(pts[i][1], pts[i + 1][1], t)]; } s -= seg[i]; }
    return pts[pts.length - 1];
  }

  /* ---------------------------------------------------------------- sessão */
  const ORDER = ['approach', 'align', 'contact', 'action', 'hold', 'release', 'done'];
  const registry = { objects: [], sessions: new Set(), tokens: new Map(), seq: 0 };     // tokens: reservationToken -> sessão viva (reserva transacional; vazio = nenhuma reserva órfã)
  class Session {
    constructor(a, obj, slot, env, opt) {
      this.a = a; this.obj = obj; this.slot = slot; this.env = env || {}; this.opt = opt || {}; this.B = behaviors[slot.behavior] || {};
      this.t = 0; this.tt = 0; this.phase = 'approach'; this.done = false; this.result = null; this.reason = null; this.events = []; this.input = { move: false, release: false };
      this.ctx = {}; this.pelvis = null; this.lean = 0; this.carryMass = 0; this.fast = 1; this.rootSpeed = 0; this.releaseReq = false; this.warp = null; this.from = null;
      this.contacts = slot.contacts.map(c => Object.assign({}, c, { w: 0, active: false, d: 0, ready: false, lost: false })); this.pose = { clip: 'IDLE_stance', loop: true, u: 0 };
      this.hasHold = slot.hold; this.stuck = { t: 0, x: a.x, z: a.z }; this.stepDist = 0;
      this.token = 'rt' + (++registry.seq) + ':' + obj.id + '/' + slot.id; this.input = { move: false, release: false }; this.cleaned = false;
      obj.occupant[slot.id] = this; if (slot.lock) obj.lock = this; registry.sessions.add(this); registry.tokens.set(this.token, this);          // RESERVA: slot + trava + token
    }
    on(fn) { this.opt.onEvent = fn; return this; }
    emit(ev) { ev.session = this; this.events.push(ev); if (this.opt.onEvent) this.opt.onEvent(ev); }
    dur(ph) { return ph === 'align' ? (this.warp ? this.warp.dur : this.slot.warp.minDur) : (this.slot.timing[ph] || 0) / (ph === 'release' ? this.fast : 1); }
    start() {
      this.B.begin && this.B.begin(this);
      const A = this.obj.approachOf(this.slot), w = Warp.plan({ x: this.a.x, z: this.a.z, h: this.a.h }, A, this.slot.warp);
      this.emit({ type: 'start', token: this.token }); this.goto(this.slot.startPhase || (w.ok ? 'align' : 'approach')); return this;      // startPhase: o personagem já está no ponto (sair do carro)
    }
    goto(ph) {
      const from = this.phase; if (ph === 'hold' && !this.hasHold) ph = 'release';
      this.phase = ph; this.t = 0; this.emit({ type: 'phase', from, to: ph });
      if (ph === 'align') {
        const A = this.obj.approachOf(this.slot); this.from = { x: this.a.x, z: this.a.z, h: this.a.h }; this.warp = Warp.plan(this.from, A, this.slot.warp);
        if (!this.warp.ok && this.opt.strict !== false && (this.warp.reason === 'dist')) { this.cancel('warp-limit', { hard: true }); return; }
        if (this.slot.collisionPolicy !== 'none' && !Warp.sweepFree(this.from, A, bodyOf(this.a).radius, this.env, this.obj)) { this.cancel('blocked', { hard: true }); return; }
      }
      if (ph === 'done') { this.finish('completed'); return; }
      this.B.enter && this.B.enter(this, ph);
    }
    /* intenção de locomoção enquanto anda até a aproximação (out: { l, mag, dx, dz, heading, speed }) */
    intent(out) {
      const A = this.obj.approachOf(this.slot), dx = A.x - this.a.x, dz = A.z - this.a.z, d = Math.hypot(dx, dz), P = CFG.APPROACH; out = out || {};
      const arrive = d <= this.slot.warp.maxDist * 0.85;
      out.l = d > 0.04 && !arrive ? 1 : 0; out.mag = out.l; out.dx = d > 1e-6 ? dx / d : 0; out.dz = d > 1e-6 ? dz / d : 0; out.heading = Math.atan2(dx, dz);
      out.speed = clamp(P.speedMin * 0.7 + d * P.gain, P.speedMin, P.speedMax); return out;
    }
    moveRoot(x, z) { const a = this.a, dx = x - a.x, dz = z - a.z; this.stepDist += Math.hypot(dx, dz); a.x = x; a.z = z; }
    setPelvis(p) { this.pelvis = p; }
    update(dt) {
      if (this.done || !(dt > 0)) return this;
      const n = Math.max(1, Math.ceil(dt / CFG.SUB - 1e-9)), h = dt / n; this.stepDist = 0;
      for (let i = 0; i < n && !this.done; i++) this.sub(h);
      this.rootSpeed += (this.stepDist / dt - this.rootSpeed) * expA(dt, 0.08); this.poseOut(); return this;
    }
    sub(h) {
      const a = this.a, env = this.env, inp = this.input; this.t += h; this.tt += h;
      if (!this.alive()) return;
      switch (this.phase) {
        case 'approach': {
          const A = this.obj.approachOf(this.slot), d = Math.hypot(A.x - a.x, A.z - a.z), P = CFG.APPROACH;
          if (inp.move) { this.cancel('moved'); return; }
          if (this.t > P.timeout) { this.cancel('timeout'); return; }
          if (d > this.slot.useRadius * 2) { this.cancel('far'); return; }
          this.stuck.t += h; if (Math.hypot(a.x - this.stuck.x, a.z - this.stuck.z) > P.stuckD) { this.stuck.t = 0; this.stuck.x = a.x; this.stuck.z = a.z; } else if (this.stuck.t > P.stuckT) { this.cancel('stuck'); return; }
          if (d <= this.slot.warp.maxDist * 0.85) {                       // chegou: gira no lugar (a sessão gira o corpo) até o ângulo caber no limite do warp
            const dh = wrap(A.h - a.h), step = P.turnRate * h; if (Math.abs(dh) > this.slot.warp.maxAngle) a.h += clamp(dh, -step, step); else this.goto('align');
          }
          break;
        }
        case 'align': {
          const A = this.obj.approachOf(this.slot), u = this.warp.dur > 0 ? Math.min(1, this.t / this.warp.dur) : 1, p = Warp.eval(this.from, A, u);
          this.moveRoot(p.x, p.z); a.h = p.h; this.setGround(A);
          if (this.t >= this.warp.dur) this.goto('contact');
          break;
        }
        case 'contact': case 'action': case 'release': {
          const D = this.dur(this.phase), u = D > 0 ? Math.min(1, this.t / D) : 1; this.u = u; this.setGround(this.obj.approachOf(this.slot));
          this.B.step && this.B.step(this, this.phase, u, h);
          if (this.phase === 'release') { if (this.t >= D) this.goto('done'); }
          else if (this.t >= D) this.goto(this.phase === 'contact' ? 'action' : 'hold');
          break;
        }
        case 'hold': {
          this.u = 0; this.setGround(this.obj.approachOf(this.slot)); this.B.step && this.B.step(this, 'hold', 0, h);
          if (this.releaseReq || inp.release || (inp.move && this.slot.breakOnMove !== false && this.slot.owns)) { this.releaseReq = false; this.goto('release'); }
          break;
        }
      }
      this.updateContacts(h);
    }
    setGround(A) { const a = this.a; if (A.yAbs !== undefined) a.y = A.yAbs; else if (this.env.ground) a.y = this.env.ground(a.x, a.z); }
    /* interrupções automáticas (o jogo também chama cancel() de fora) */
    alive() {
      const a = this.a, env = this.env; if (env.interrupt) { const r = env.interrupt(this); if (r) { this.cancel(r); return false; } }
      return !this.done;
    }
    /* contatos: janela on/off por fase, blend de entrada/saída, perda suave quando o alvo sai do alcance do braço */
    updateContacts(h) {
      const ip = ORDER.indexOf(this.phase), reach = armReach(this.a);
      for (const c of this.contacts) {
        const on = parsePh(c.on, 0), off = c.off ? parsePh(c.off, 0) : { i: ORDER.indexOf('release'), u: 0 };
        let want = ip > on.i || (ip === on.i && (this.phaseU() >= on.u));
        if (ip > off.i || (ip === off.i && this.phaseU() >= off.u)) want = false;
        if (this.phase === 'approach' || this.phase === 'align') want = false;
        c.active = want; const w = this.obj.toWorld(c.frame, c.local), sh = shoulderOf(this.a, c.chain, c.posture || this.slot.posture); c.d = dist(sh, w);
        const rf = clamp((CFG.REACH_OUT * reach - c.d) / ((CFG.REACH_OUT - CFG.REACH_OK) * reach), 0, 1);       // 1 dentro do alcance, 0 além dele
        if (want && rf < 1 && !c.lost && c.w > 0.5) { c.lost = true; this.emit({ type: 'contact', chain: c.chain, on: false, why: 'reach' }); }
        const tgt = want ? rf * (c.weight === undefined ? 1 : c.weight) : 0, step = h / (tgt > c.w ? (c.fadeIn || CFG.FADE_IN) : (c.fadeOut || CFG.FADE_OUT) / this.fast);
        c.w += clamp(tgt - c.w, -step, step);
        if (!c.ready && c.w >= 0.99) { c.ready = true; this.emit({ type: 'contact', chain: c.chain, on: true }); }
        if (c.ready && !want && c.w < 0.01) { c.ready = false; c.lost = false; this.emit({ type: 'contact', chain: c.chain, on: false, why: 'release' }); }
      }
    }
    phaseU() { const D = this.phase === 'align' ? (this.warp ? this.warp.dur : 0) : this.dur(this.phase); return D > 0 ? Math.min(1, this.t / D) : (this.phase === 'hold' ? 1 : 0); }
    /* alvos dos contatos no mundo (lidos todo quadro: acompanham o objeto, mesmo girando ou andando) */
    contactTargets(out) {
      out = out || []; out.length = 0; for (const c of this.contacts) if (c.w > 0.002 || c.active) out.push({ chain: c.chain, pos: this.obj.toWorld(c.frame, c.local), weight: c.w, hint: c.hint ? this.obj.toWorld(c.frame, c.hint) : null, d: c.d }); return out;
    }
    owns() { return this.phase !== 'approach' && !this.done && (this.phase !== 'hold' || this.slot.owns); }
    /* escala de locomoção quando carrega peso (fora da posse) */
    locoScale() { const m = this.carryMass; return m > 0 ? { speed: clamp(1 - 0.011 * m, 0.5, 1), sprint: m < 8 } : null; }
    request(what) { if (what === 'release') this.releaseReq = true; }
    /* cancelamento: hard = estado seguro imediato; soft = animação de saída acelerada */
    cancel(reason, o) {
      if (this.done) return; const R = this.slot.interruptRules, force = !!(o && o.force) || CFG.PROTECTED.indexOf(reason) >= 0;
      if (!force && R.ignore.indexOf(reason) >= 0) { this.emit({ type: 'ignored', reason }); return; }                               // o perfil ignora esta causa
      const hard = o && o.hard !== undefined ? o.hard : R.hard.indexOf(reason) >= 0 ? true : R.soft.indexOf(reason) >= 0 ? false : CFG.HARD.indexOf(reason) >= 0; this.reason = reason; this.emit({ type: 'cancel', reason, hard });
      if (hard || this.phase === 'approach' || this.phase === 'align' || this.phase === 'contact') { this.finish('cancelled', hard); return; }
      if (this.phase === 'release') return;
      this.fast = 2; this.goto('release');
    }
    finish(how, hard) {
      if (this.done) return; this.B.finish && this.B.finish(this, how, hard); this.done = true; this.result = how; this.phase = 'done';
      this.cleanup(); this.pose = { clip: 'IDLE_stance', loop: true, u: 0 }; this.emit({ type: 'done', result: how, reason: this.reason });
    }
    /* cleanup(token) idempotente: solta contatos (peso 0), slot, trava, dono da dinâmica, input e a reserva. Chamado por TODA saída (concluir, cancelar, erro, remoção do objeto). */
    cleanup() {
      for (const c of this.contacts) { c.active = false; c.w = 0; c.ready = false; }
      if (this.obj.occupant[this.slot.id] === this) delete this.obj.occupant[this.slot.id]; if (this.obj.lock === this) this.obj.lock = null;
      if (this.obj.dyn && this.obj.dyn.holder === this) this.obj.dyn.holder = null; if (this.obj.carried === this) this.obj.carried = null;
      this.input.move = false; this.input.release = false; this.releaseReq = false; this.carryMass = 0; registry.sessions.delete(this); const had = registry.tokens.delete(this.token); const first = !this.cleaned; this.cleaned = true; return had || first;
    }
    poseOut() {
      const sp = ANIMS[this.slot.anim] || {}, ph = this.phase === 'approach' ? 'align' : this.phase === 'done' ? 'release' : this.phase, e = sp[ph] || sp.align || { clip: 'IDLE_stance', loop: true }, p = this.pose;
      p.clip = e.clip; p.loop = !!e.loop; p.fit = !!e.fit; p.fitFrom = e.from || 0; p.fitTo = e.to === undefined ? 1 : e.to; p.u = this.phase === 'hold' ? 1 : this.phaseU();
      p.gait = !!e.gait && this.rootSpeed > 0.25; p.speed = this.rootSpeed; p.noFoot = !!e.noFoot; p.lean = this.lean || 0; p.pelvis = this.pelvis; p.look = lookAt(this);
      p.phase = this.phase; p.scale = this.scale === undefined ? 1 : this.scale; if (this.B.pose) this.B.pose(this, p); return p;     // B.pose: o comportamento escolhe clipe/tempo (veículos)
    }
  }
  function parsePh(str, u0) { const m = /^(\w+)(?:@([\d.]+))?$/.exec(str || 'contact'); return { i: ORDER.indexOf(m ? m[1] : 'contact'), u: m && m[2] ? +m[2] : u0 }; }

  /* inicia uma sessão: valida e devolve { ok, reason, session } (a sessão já nasce em approach ou align) */
  function startSession(a, obj, slotId, env, opt) {
    const slot = typeof slotId === 'string' ? obj.slot(slotId) : slotId; if (!slot) return { ok: false, reason: 'noslot' };
    const v = validate(a, obj, slot, env, opt); if (!v.ok) return { ok: false, reason: v.reason, validation: v };
    const s = new Session(a, obj, slot, env, opt).start(); return { ok: true, session: s, validation: v };
  }

  /* ---------------------------------------------------------------- dinâmica do objeto (porta): mola quando a mão empurra, atrito depois, fecha sozinha */
  function tickObject(o, dt, opt) {
    const d = o.dyn; if (!d || !(dt > 0)) return false; opt = opt || {};
    const n = Math.max(1, Math.ceil(dt / CFG.SUB - 1e-9)), h = dt / n; let a = o.state[d.key], w = d.vel;
    for (let i = 0; i < n; i++) {
      let acc;
      if (d.drive !== null && d.drive !== undefined) { acc = (d.k || 140) * (d.drive - a) - (d.c || 21) * w; d.idleT = 0; }
      else {
        acc = -(d.friction || 2.5) * w; d.idleT += h;
        if (d.closer && d.idleT > d.closer.delay && !(opt.blocked && opt.blocked(o))) acc += -(d.closer.k || 3) * a - (d.closer.c || 3.4) * w;
      }
      w += acc * h; a += w * h;
      if (a < d.min) { a = d.min; if (w < 0) w = -w * (d.bounce || 0.15); } else if (a > d.max) { a = d.max; if (w > 0) w = -w * (d.bounce || 0.15); }
    }
    const changed = Math.abs(a - o.state[d.key]) > 1e-7; o.state[d.key] = a; d.vel = w; return changed;
  }

  /* ---------------------------------------------------------------- prioridade: objeto x entrar no carro (mesma tecla)
     candidatos: [{ kind:'object'|'car', dist, cos }] — cos = alinhamento do olhar com o alvo. Custo = distância + gaze·(1−cos). Objeto só vale olhando para ele (cos ≥ minCos) ou muito perto.
     Empate/dúvida: o carro (comportamento de sempre). */
  function choose(cands) {
    const P = CFG.PICK; let best = null, bc = Infinity;
    for (const c of cands) {
      if (c.kind === 'object' && c.cos < P.minCos && c.dist > P.near) continue; if (c.kind === 'car' && c.dist > P.car) continue;
      const cost = c.dist + P.gaze * (1 - c.cos) * (c.kind === 'car' ? 0.5 : 1); c.cost = cost;
      if (cost < bc - 1e-9 || (Math.abs(cost - bc) <= 1e-9 && c.kind === 'car')) { bc = cost; best = c; }
    }
    return best;
  }
  /* melhor (objeto, slot) para o ator: gaze = yaw do olhar. Devolve { obj, slot, dist, cos, kind:'object', validation } ou null */
  function pickObject(a, gaze, env, objects, vfn) {
    const list = objects || registry.objects, fx = Math.sin(gaze), fz = Math.cos(gaze); let best = null;
    for (const o of list) {
      if (Math.hypot(o.pos[0] - a.x, o.pos[2] - a.z) > o.radius + CFG.USE_RADIUS + 1) continue;
      for (const slot of o.slots) {
        const v = (vfn || validate)(a, o, slot, env); if (!v.ok) continue;
        const tx = slot.look ? o.toWorld(slot.look.frame || 'root', slot.look.local) : o.pos, dx = tx[0] - a.x, dz = tx[2] - a.z, dd = Math.hypot(dx, dz) || 1e-6, cos = (dx * fx + dz * fz) / dd;
        const c = { kind: 'object', obj: o, slot, dist: v.dist, cos, validation: v }; c.cost = v.dist + CFG.PICK.gaze * (1 - cos);
        if (cos < CFG.PICK.minCos && v.dist > CFG.PICK.near) continue; if (!best || c.cost < best.cost) best = c;
      }
    }
    return best;
  }

  /* ---------------------------------------------------------------- API pura do plano V2: validateProfile / run / cancel / cleanup (engine: interaction.validate / run / cancel) */
  const fin3 = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  /* valida um perfil (template do JSON, def de SmartObject ou SmartObject). -> { ok, errors:[{path,msg}], warnings:[{path,msg}] }. Não executa nada nem toca o registro. */
  function validateProfile(def) {
    const errors = [], warnings = [], E = (path, msg) => errors.push({ path, msg }), W = (path, msg) => warnings.push({ path, msg });
    if (!def || typeof def !== 'object') { E('', 'perfil ausente'); return { ok: false, errors, warnings }; }
    const frames = def.frames || {}, slots = def.slots || [];
    if (def.version !== undefined && !(Number.isInteger(def.version) && def.version >= 1)) E('version', 'version deve ser inteiro >= 1'); else if (def.version === undefined) W('version', 'sem version (assume 1)');
    if (def.collisionPolicy !== undefined && CFG.POLICIES.indexOf(def.collisionPolicy) < 0) E('collisionPolicy', 'política desconhecida: ' + def.collisionPolicy);
    for (const k in frames) { const f = frames[k]; if (!fin3(f.pivot)) E('frames.' + k + '.pivot', 'pivot deve ter 3 números'); if (f.parent && f.parent !== 'root' && !frames[f.parent]) E('frames.' + k + '.parent', 'quadro pai inexistente: ' + f.parent); let g = f, n = 0; while (g && g.parent && g.parent !== 'root' && n++ < 16) g = frames[g.parent]; if (n >= 16) E('frames.' + k, 'ciclo de quadros'); }
    if (!Array.isArray(slots) || !slots.length) E('slots', 'o perfil precisa de ao menos um slot');
    const ids = new Set(), checkRules = (path, r) => {
      if (r === undefined) return; if (typeof r !== 'object' || !r) { E(path, 'interruptRules deve ser objeto'); return; } const seen = {};
      for (const kind of ['hard', 'soft', 'ignore']) { const l = r[kind]; if (l === undefined) continue; if (!Array.isArray(l) || l.some(x => typeof x !== 'string')) { E(path + '.' + kind, 'lista de causas (strings)'); continue; }
        for (const c of l) { if (seen[c] && seen[c] !== kind) E(path, 'causa "' + c + '" em ' + seen[c] + ' e ' + kind); seen[c] = kind; if (kind === 'ignore' && CFG.PROTECTED.indexOf(c) >= 0) E(path + '.ignore', 'causa protegida não pode ser ignorada: ' + c); } }
    };
    checkRules('interruptRules', def.interruptRules);
    const body = Object.assign({}, CFG.BODY, def.body);
    for (let i = 0; i < slots.length; i++) {
      const raw = slots[i], P = 'slots[' + i + ']'; if (!raw || typeof raw.id !== 'string' || !raw.id) { E(P + '.id', 'slot sem id'); continue; }
      if (ids.has(raw.id)) E(P + '.id', 'id duplicado: ' + raw.id); ids.add(raw.id); let sl; try { sl = normalizeSlot(raw, def); } catch (e) { E(P, 'slot inválido: ' + e.message); continue; }
      const pos = sl.approach.pos; if (!fin3(pos)) E(P + '.approach.pos', 'aproximação deve ter 2 ou 3 números'); if (!Number.isFinite(sl.approach.yaw)) E(P + '.approach.yaw', 'yaw inválido');
      if (!behaviors[sl.behavior]) E(P + '.behavior', 'comportamento desconhecido: ' + sl.behavior); if (!ANIMS[sl.anim]) E(P + '.anim', 'animação-base desconhecida: ' + sl.anim);
      if (CFG.POLICIES.indexOf(sl.collisionPolicy) < 0) E(P + '.collisionPolicy', 'política desconhecida: ' + sl.collisionPolicy);
      if (!Number.isInteger(sl.version) || sl.version < 1) E(P + '.version', 'version inválida'); checkRules(P + '.interruptRules', raw.interruptRules);
      for (const k of ['maxDist', 'maxAngle', 'speed', 'turn', 'minDur']) if (!(sl.warp[k] > 0)) E(P + '.warp.' + k, 'limite do warp deve ser > 0');
      for (const k of ['contact', 'action', 'release']) if (!(sl.timing[k] >= 0)) E(P + '.timing.' + k, 'duração inválida');
      if (!(sl.reachLimits.ok > 0 && sl.reachLimits.out >= sl.reachLimits.ok)) E(P + '.reachLimits', 'precisa 0 < ok <= out');
      if (sl.behavior === 'door' && !(def.dyn)) E(P, 'comportamento door exige dyn no objeto');
      if (sl.behavior === 'sit' && !sl.hold) W(P + '.hold', 'sentar sem hold: levanta sozinho'); if ((sl.behavior === 'carry' || sl.behavior === 'lean') && !sl.hold) W(P + '.hold', sl.behavior + ' sem hold');
      const tmpObj = new SmartObject({ id: 'v', pos: [0, 0, 0], yaw: 0, frames, state: Object.assign({}, def.state), slots: [], dyn: null });
      sl.contacts.forEach((c, j) => {
        const C = P + '.contacts[' + j + ']'; if (c.chain !== 'lhand' && c.chain !== 'rhand') E(C + '.chain', 'cadeia deve ser lhand/rhand'); if (c.frame !== 'root' && !frames[c.frame]) E(C + '.frame', 'quadro inexistente: ' + c.frame); if (!fin3(c.local)) E(C + '.local', 'local deve ter 3 números');
        for (const k of ['on', 'off']) if (c[k] && parsePh(c[k], 0).i < 0) E(C + '.' + k, 'fase inválida: ' + c[k]);
        if (!c.optional && fin3(c.local) && fin3(pos) && (c.frame === 'root' || frames[c.frame]) && (c.chain === 'lhand' || c.chain === 'rhand')) {
          const w = tmpObj.toWorld(c.frame, c.local), pa = { x: pos[0], y: 0, z: pos[2], h: sl.approach.yaw, body }, d = dist(shoulderOf(pa, c.chain, c.posture || sl.posture), w);
          if (d > (body.L1 + body.L2) * sl.reachLimits.ok) W(C, 'alvo fora do alcance a partir da aproximação (' + d.toFixed(2) + ' m)');
        }
      });
    }
    return { ok: errors.length === 0, errors, warnings };
  }
  /* inicia (valida o perfil uma vez por slot, reserva, devolve o token). -> { ok, token, session, reason, validation } */
  function run(a, obj, slotId, env, opt) {
    const slot = typeof slotId === 'string' ? obj.slot(slotId) : slotId; if (!slot) return { ok: false, reason: 'noslot' };
    if (!slot._profileOk) { const v = validateProfile({ id: obj.id, version: obj.version, frames: obj.frames, state: obj.state, dyn: obj.dyn, slots: [slot], body: a && a.body }); if (!v.ok) return { ok: false, reason: 'profile', errors: v.errors }; slot._profileOk = true; }
    const r = startSession(a, obj, slot, env, opt); if (r.ok) r.token = r.session.token; return r;
  }
  const bySession = x => typeof x === 'string' ? registry.tokens.get(x) || null : x && x.token ? x : null;
  /* cancela pela reserva (token ou sessão). Idempotente: token já liberado/desconhecido => { ok:true, found:false }. */
  function cancel(ref, reason, o) {
    const s = bySession(ref); if (!s) return { ok: true, found: false }; if (!s.done) s.cancel(reason || 'cancel', o);
    return { ok: true, found: true, done: s.done, phase: s.phase, reason: s.reason };
  }
  /* cleanup(token): estado seguro NA HORA e libera tudo (contatos, slot, trava, token). Idempotente; devolve true se havia algo a limpar. */
  function cleanup(ref, reason) {
    const s = bySession(ref); if (!s) return false; if (!s.done) { s.cancel(reason || 'cleanup', { hard: true, force: true }); return true; } return s.cleanup();
  }
  /* reservas vivas (inspeção e testes: vazio = nada órfão) */
  const reservations = () => Array.from(registry.tokens.values()).map(s => ({ token: s.token, object: s.obj.id, slot: s.slot.id, phase: s.phase }));

  /* ---------------------------------------------------------------- registro e passo global */
  function addObject(def) { const o = def instanceof SmartObject ? def : new SmartObject(def); registry.objects.push(o); return o; }
  function removeObject(o) { const i = registry.objects.indexOf(o); if (i >= 0) registry.objects.splice(i, 1); for (const s of Array.from(registry.sessions)) if (s.obj === o) s.cancel('removed', { hard: true }); }
  function reset() { for (const s of Array.from(registry.sessions)) s.finish('cancelled', true); registry.objects.length = 0; registry.sessions.clear(); }
  /* um quadro: dinâmica dos objetos + todas as sessões ativas (testes e jogo) */
  function step(dt, opt) { for (const o of registry.objects) if (o.dyn) tickObject(o, dt, opt); for (const s of Array.from(registry.sessions)) s.update(dt); }

  /* ---------------------------------------------------------------- modelos (data/interactions.json) -> SmartObject */
  function fromTemplate(tpl, inst) {
    const def = JSON.parse(JSON.stringify(tpl)); def.id = inst.id; def.pos = inst.pos; def.yaw = inst.yaw !== undefined ? inst.yaw : (inst.yawDeg || 0) * DEG; def.type = inst.type || tpl.type; if (inst.state) def.state = Object.assign(def.state || {}, inst.state);
    if (def.dyn && def.dyn.maxDeg !== undefined) def.dyn.max = def.dyn.maxDeg * DEG; if (def.dyn && def.dyn.minDeg !== undefined) def.dyn.min = def.dyn.minDeg * DEG;
    if (def.dyn && def.dyn.min === undefined) def.dyn.min = 0;
    for (const s of def.slots || []) { if (s.door && s.door.pushDeg !== undefined) s.door.pushAngle = s.door.pushDeg * DEG; if (s.lean && s.lean.angleDeg !== undefined) s.lean.angle = s.lean.angleDeg * DEG; }
    if (def.dyn && def.dyn.closer === undefined) def.dyn.closer = null;
    return new SmartObject(def);
  }

  /* ================================================================ cola com o jogo (só roda no jogo; no editor/Node nada disso é chamado)
     Pontos de ligação (cada um é UMA chamada): updateFoot -> Interactions.game.frame(dt, I) no começo e .post(dt) antes de desenhar o ator;
     interact() (tecla F) -> .use(); HUD (prompt) -> .promptFor(carro); player-model.js lê player.ia (clipe/pelve/olhar); Balance.playerHit/Blast são embrulhados para cancelar. */
  const G = { ready: false, loading: false, data: null, templates: {}, session: null, demo: [], env: null, moveEdge: false, hp: 0, intent: {}, worldCount: 0, demoSpot: null };
  const inGame = () => typeof window !== 'undefined' && !window.NEON_EDITOR && typeof player !== 'undefined' && typeof THREE !== 'undefined' && typeof carGroundHeight === 'function';
  const DOORCOL = new Map();                                       // objeto -> caixa de colisão da folha (sai da grade quando a porta abre)

  function boxHit(b, x, z, r) { const cx = clamp(x, b.x0, b.x1), cz = clamp(z, b.z0, b.z1), dx = x - cx, dz = z - cz; return dx * dx + dz * dz < r * r; }
  function makeEnv() {
    return {
      ground: (x, z) => carGroundHeight(x, z),
      blocked(x, z, r, obj) {                                       // colisores do jogo (caixas) e carros; o próprio objeto não conta
        const ownR = obj ? (obj.meta.ownR !== undefined ? obj.meta.ownR : 1.3) : 0;
        if (typeof nearby === 'function') for (const b of nearby(x, z)) {
          if (b.ia && b.ia === obj) continue;
          if (b.malha && !MeshCollider.barra(b, carGroundHeight(x, z))) continue;
          if (obj && !b.ia && b.map && (b.x1 - b.x0) < 2.4 && (b.z1 - b.z0) < 2.4 && Math.hypot((b.x0 + b.x1) / 2 - obj.pos[0], (b.z0 + b.z1) / 2 - obj.pos[2]) < ownR) continue;
          if (boxHit(b, x, z, r)) return true;
        }
        if (typeof cars !== 'undefined' && typeof carCircles === 'function') for (const c of cars) { const dx0 = x - c.x, dz0 = z - c.z, reach = c.len * 0.5 + 2; if (dx0 * dx0 + dz0 * dz0 > reach * reach) continue; for (const [cx, cz] of carCircles(c)) if (Math.hypot(x - cx, z - cz) < r + (c.cr || 0.9)) return true; }
        return false;
      },
      get handsFree() { return !(typeof weapons !== 'undefined' && weapons.selected >= 0); },
      occupied(obj, slot) {                                         // pedestre de cena já sentado no ponto
        if (typeof peds === 'undefined' || !slot.seat) return false; const w = obj.toWorld('root', slot.seat.local);
        for (const n of peds) if ((n.anchored || n.mode === 'scene') && Math.hypot(n.x - w[0], n.z - w[2]) < 0.7) return true; return false;
      },
      interrupt() {
        if (player.dead) return 'dead'; if (player.car) return 'car'; if (player.trans) return 'trans'; if (player.stun > 0) return 'stun'; if (player.grabbedBy) return 'hurt';
        if (player.hp < G.hp - 0.01) { G.hp = player.hp; return 'hurt'; } G.hp = player.hp;
        if (typeof weaponAim === 'function' && weaponAim()) return 'aim'; return null;
      }
    };
  }
  /* uma vaga com pedestre vira "busy" */
  function validateGame(a, obj, slot, env, opt) { if (env && env.occupied && env.occupied(obj, slot)) return { ok: false, reason: 'busy' }; return validate(a, obj, slot, env, opt); }

  /* ---------- carregamento: data/interactions.json + objetos do mapa por tipo/modelo + pátio de exemplo ---------- */
  G.ensure = function () {
    if (G.ready || G.loading || !inGame()) return; G.loading = true; G.env = makeEnv(); installBalanceHooks();
    addEventListener('keydown', e => { if (!e.repeat && G.session && (/^Key[WASD]$/.test(e.code) || /^Arrow/.test(e.code))) G.moveEdge = true; }, true);
    fetch('data/interactions.json').then(r => r.ok ? r.json() : null).then(d => { G.data = d; if (d) buildWorld(d); G.ready = true; }).catch(e => { console.warn('Interações: data/interactions.json', e); G.ready = true; });
  };
  function buildWorld(d) {
    G.templates = d.templates || {}; let n = 0;
    const defs = typeof MAPDATA !== 'undefined' && Array.isArray(MAPDATA.objects) ? MAPDATA.objects : [];
    for (const b of d.bind || []) {
      const tpl = G.templates[b.template]; if (!tpl) continue;
      for (const def of defs) {
        if (def.type !== b.match.type || def.ref !== b.match.ref) continue;
        const o = fromTemplate(tpl, { id: 'w:' + (def.id || n), pos: def.pos, yawDeg: ((def.rot || [0, 0, 0])[1] || 0) + (b.yawOffsetDeg || 0), type: tpl.type }); o.meta.world = def.id; addObject(o); n++;
        if (b.movable && typeof mapObjects !== 'undefined') { const rt = mapObjects.find(r => r.userData && r.userData.def === def); if (rt) { o.mesh = rt; o.onTransform = ob => { rt.position.set(ob.pos[0], ob.pos[1], ob.pos[2]); rt.rotation.y = ob.yaw; }; } }
      }
    }
    G.worldCount = n; if (d.demo && d.demo.enabled) buildDemo(d.demo);
  }
  function flatFree(x, z, w, dpt, env, minH) {
    const g0 = carGroundHeight(x, z); if (!(g0 > minH)) return false;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (Math.abs(carGroundHeight(x + i * w / 2, z + j * dpt / 2) - g0) > 0.06) return false;
    for (let ix = Math.floor((x - w / 2) / 4); ix <= Math.floor((x + w / 2) / 4); ix++) for (let iz = Math.floor((z - dpt / 2) / 4); iz <= Math.floor((z + dpt / 2) / 4); iz++) if (env.blocked(ix * 4 + 2, iz * 4 + 2, 3.2)) return false;
    return true;
  }
  /* procura um terreno plano e livre (sem colisores) perto do ponto de partida e monta o pátio de exemplo ali (geometria simples, por código) */
  function buildDemo(dm) {
    const S = Object.assign({ cx: 20, cz: 0, minR: 6, maxR: 70 }, dm.search), env = G.env; let spot = null;
    for (const minH of [0.25, -1]) for (let r = S.minR; r <= S.maxR && !spot; r += 4) for (let k = 0; k < 24 && !spot; k++) { const an = k / 24 * Math.PI * 2, x = S.cx + Math.cos(an) * r, z = S.cz + Math.sin(an) * r; if (flatFree(x, z, 16, 14, env, minH)) spot = [x, z]; }   // primeiro calçada/praça (laje a 0,3 m), senão qualquer terreno plano
    if (!spot) { console.info('Interações: sem terreno livre para o pátio de exemplo'); return; }
    const gy = carGroundHeight(spot[0], spot[1]), mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.05 });
    const box = (w, h, dd, x, y, z, m, par) => { const me = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), m); me.position.set(x, y, z); me.castShadow = me.receiveShadow = true; par.add(me); return me; };
    const col = (x0, x1, z0, z1, o) => { const b = { x0: spot[0] + x0, x1: spot[0] + x1, z0: spot[1] + z0, z1: spot[1] + z1, h: gy + 2.4, y0: gy, map: true, ia: o || true }; addCollider(b); return b; };
    G.demo = [];
    for (const it of dm.items) {
      const tpl = G.templates[it.template]; if (!tpl) continue;
      const wx = spot[0] + it.at[0], wz = spot[1] + it.at[1], o = fromTemplate(tpl, { id: 'demo:' + it.kind, pos: [wx, gy + (it.kind === 'crate' ? 0.25 : 0), wz], yawDeg: it.yawDeg || 0, type: tpl.type }); o.meta.demo = true; addObject(o); G.demo.push(o);
      const g = new THREE.Group(); g.position.set(wx, gy, wz); g.rotation.y = o.yaw; scene.add(g);
      if (it.kind === 'wall') { box(4, 2.4, 0.3, 0, 1.2, -0.15, mat(0xb9b2a2), g); col(it.at[0] - 2, it.at[0] + 2, it.at[1] - 0.3, it.at[1]); }
      else if (it.kind === 'door') {                              // batente: duas paredes e verga; folha articulada na dobradiça (x = −0,45)
        box(3, 2.4, 0.25, -2.0, 1.2, 0, mat(0xb9b2a2), g); box(3, 2.4, 0.25, 2.0, 1.2, 0, mat(0xb9b2a2), g); box(1.0, 0.3, 0.25, 0, 2.25, 0, mat(0xb9b2a2), g);
        col(it.at[0] - 3.5, it.at[0] - 0.5, it.at[1] - 0.15, it.at[1] + 0.15); col(it.at[0] + 0.5, it.at[0] + 3.5, it.at[1] - 0.15, it.at[1] + 0.15);
        const piv = new THREE.Group(); piv.position.set(-0.45, 0, 0); g.add(piv); box(0.9, 2.1, 0.05, 0.45, 1.05, 0, mat(0x6b3f27), piv); box(0.12, 0.05, 0.16, 0.8, 1.12, 0, mat(0xd4c28a), piv);
        o.mesh = piv; DOORCOL.set(o, { box: col(it.at[0] - 0.45, it.at[0] + 0.45, it.at[1] - 0.12, it.at[1] + 0.12, o), on: true });
      }
      else if (it.kind === 'chair') { box(0.46, 0.05, 0.46, 0, 0.46, 0, mat(0xe9e6df), g); box(0.46, 0.45, 0.05, 0, 0.7, -0.22, mat(0xe9e6df), g); for (const sx of [-0.19, 0.19]) for (const sz of [-0.19, 0.19]) box(0.04, 0.44, 0.04, sx, 0.22, sz, mat(0x3a3a3c), g); }
      else if (it.kind === 'crate') { g.position.y = gy + 0.25; box(0.5, 0.5, 0.5, 0, 0, 0, mat(0xa87b4a), g); o.mesh = g; o.onTransform = ob => { g.position.set(ob.pos[0], ob.pos[1], ob.pos[2]); g.rotation.y = ob.yaw; }; }
    }
    G.demoSpot = spot;
  }
  /* porta: gira a folha visual e tira/põe a colisão (aberta não bloqueia) */
  function syncObject(o) {
    if (o.type !== 'door' || !o.mesh) return; o.mesh.rotation.y = o.state.angle || 0; const d = DOORCOL.get(o); if (!d) return;
    const open = o.state.angle > 0.14; if (open && d.on) { removeCollider(d.box); d.on = false; } else if (!open && !d.on && o.state.angle < 0.1) { addCollider(d.box); d.on = true; }
  }
  function worldTick(dt) {
    const blocked = ob => Math.hypot(player.x - ob.pos[0], player.z - ob.pos[2]) < 1.1;
    for (const o of registry.objects) if (o.dyn && (tickObject(o, dt, { blocked }) || DOORCOL.has(o))) syncObject(o);
  }

  /* ---------- Balance (empurrão, explosão, queda): cancela antes/depois, devolvendo o personagem ao estado seguro ---------- */
  function installBalanceHooks() {
    const B = typeof Balance !== 'undefined' ? Balance : null; if (!B || B._ia) return; B._ia = true;
    for (const k of ['playerHit', 'playerBlast']) { const f = B[k]; if (typeof f === 'function') B[k] = function () { if (G.session) G.cancel('push'); return f.apply(this, arguments); }; }
    for (const k of ['playerLand', 'playerTerrain']) { const f = B[k]; if (typeof f === 'function') B[k] = function () { const r = f.apply(this, arguments); if (r && G.session) G.cancel('fall'); return r; }; }
  }

  /* ---------- escolha do alvo: objeto x entrar no carro (mesma tecla) ---------- */
  G.best = function (car) {
    if (!G.ready || !inGame() || player.car || player.trans || player.dead) return null;
    const gaze = typeof cam !== 'undefined' ? cam.a : player.h, cands = [], fx = Math.sin(gaze), fz = Math.cos(gaze);
    const obj = pickObject(player, gaze, G.env, null, validateGame); if (obj) cands.push(obj);
    if (car) { const dx = car.x - player.x, dz = car.z - player.z, d = Math.hypot(dx, dz) || 1e-6; cands.push({ kind: 'car', car, dist: d, cos: (dx * fx + dz * fz) / d }); }
    return choose(cands);
  };
  G.promptFor = function (car) {
    G.ensure(); const s = G.session;
    if (s) return s.phase === 'hold' ? '<kbd>F</kbd> ' + (s.slot.behavior === 'sit' ? 'Levantar' : s.slot.behavior === 'carry' ? 'Soltar' : 'Soltar') : null;
    const t = G.best(car); return t && t.kind === 'object' ? '<kbd>F</kbd> ' + t.slot.prompt : null;
  };
  /* F: devolve true se tratou (então o jogo NÃO entra no carro) */
  G.use = function () {
    G.ensure(); if (!inGame() || player.car || player.trans) return false; if (player.actor) player.body = measureBody(player.actor) || undefined;
    const s = G.session;
    if (s) { if (s.phase === 'hold') s.request('release'); else if (s.phase !== 'release') s.cancel('use'); return true; }
    const car = typeof nearestCar === 'function' ? nearestCar() : null, t = G.best(car); if (!t || t.kind !== 'object') return false;
    const r = run(player, t.obj, t.slot, G.env, { onEvent: G.onEvent });
    if (!r.ok) { if (r.reason === 'hands' && typeof toast === 'function') { toast('Guarde a arma para usar as mãos', 1400); return true; } return false; }
    G.session = r.session; G.hp = player.hp; G.moveEdge = false; player.vx = player.vz = 0; return true;
  };
  G.onEvent = function (ev) { if (ev.type === 'done') G.end(ev.session); };
  G.cancel = function (reason, hard) { const s = G.session; if (s) s.cancel(reason, hard === undefined ? undefined : { hard }); };
  G.end = function (s) {
    if (G.session === s) G.session = null; const a = player.actor; cleanup(s);                                  // reserva liberada (idempotente)
    if (a && a._hik && typeof NeonHandIK !== 'undefined') for (const c of ['lhand', 'rhand']) if (a._hik[c] && a._hik[c].prio === 5) NeonHandIK.clear(a, c, 0.1);
    player.ia = null; if (player.mv !== undefined) { player.vx = player.vz = player.mv = 0; }
  };

  /* medidas do corpo (ombro, braço, pelve) lidas dos ossos VIVOS com o personagem em pé e parado: o alcance e a postura usam o corpo real do skin. Em movimento: padrões (e tenta de novo) */
  function measureBody(a) {
    if (a._iaBody) return a._iaBody; if ((player.mv || 0) > 0.4 || player.y > carGroundHeight(player.x, player.z) + 0.1) return null;
    try {
      a.group.updateMatrixWorld(true); const P = n => new THREE.Vector3().setFromMatrixPosition(a.bones[a.index[n]].matrixWorld), g = player.y;
      const rs = P('rupperarm'), ls = P('lupperarm'), el = P('rforearm'), wr = P('rhand'), pel = P('pelvis'), sc = a.group.scale.x || 1;
      if (!(rs.y - g > 1.2 && rs.y - g < 1.9)) return null;
      return a._iaBody = { shoulderH: rs.y - g, halfW: rs.distanceTo(ls) / 2, L1: rs.distanceTo(el), L2: el.distanceTo(wr), standH: pel.y - g, radius: 0.28 * sc };
    } catch (e) { return null; }
  }
  G.measureBody = measureBody;

  /* ---------- hand IK: os contatos viram alvos de mão (mundo), atualizados todo quadro com o peso do blend ---------- */
  const _tmp = [];
  function feedHands(s) {
    const a = player.actor; if (!a || typeof NeonHandIK === 'undefined') return;
    const t = s.contactTargets(_tmp), seen = {};
    for (const c of t) { seen[c.chain] = 1; NeonHandIK.set(a, c.chain, { pos: c.pos, hint: c.hint || null, weight: c.weight, fade: 0.008, prio: 5 }); }
    for (const ch of ['lhand', 'rhand']) if (!seen[ch] && a._hik && a._hik[ch] && a._hik[ch].prio === 5 && a._hik[ch].active) NeonHandIK.clear(a, ch, 0.1);
  }
  function applyOwned(s, dt) {
    const p = s.pose, a = player.actor, gy = player.y;
    if (typeof CharTrace !== 'undefined') CharTrace.claim('player', 'interaction', { mode: s.slot && s.slot.behavior === 'sit' ? 'Seated' : 'Attached', dt, pos: [player.x, gy, player.z], phase: s.phase, token: s.token });   // trace/dono do root (char-trace.js)
    player.vx = player.vz = player.vy = 0; player.mv = 0; player.lean = player.pitchLean = 0; player.moving = false;
    player.mesh.position.set(player.x, gy, player.z); player.mesh.rotation.y = player.h;
    const ia = player.ia || (player.ia = {}); ia.clip = p.clip; ia.loop = p.loop; ia.fit = p.fit; ia.fitFrom = p.fitFrom; ia.fitTo = p.fitTo; ia.u = p.u; ia.gait = p.gait; ia.speed = p.speed; ia.noFoot = p.noFoot; ia.lean = p.lean;
    if (p.look) { const dx = p.look[0] - player.x, dz = p.look[2] - player.z; ia.lookYaw = clamp(wrap(Math.atan2(dx, dz) - player.h), -1.5, 1.5); ia.lookPitch = clamp(-(p.look[1] - (gy + 1.62)) / Math.max(0.5, Math.hypot(dx, dz)), -0.5, 0.5); } else { ia.lookYaw = undefined; ia.lookPitch = undefined; }
    feedHands(s);
    if (typeof updatePlayerActor === 'function') updatePlayerActor(dt, 0, true, gy, 0);
    traceHands(s, a);
    if (a && p.pelvis && typeof placeByPelvis === 'function') placeByPelvis(a, p.pelvis[0], p.pelvis[1], p.pelvis[2], player.h, a.group.scale.x || 1);
  }
  /* trace (char-trace.js): erro de cada mão com contato (m) e peso dos contatos; o erro vem do IK real (NeonHandIK: a._hik[cadeia].err) */
  function traceHands(s, a) {
    if (typeof CharTrace === 'undefined' || !a || !a._hik) return; const je = [], ct = [];
    for (const c of s.contacts) { const e = a._hik[c.chain]; if (e && e.active) { je.push({ joint: c.chain, err: e.err || 0, spine: e.spineBend || 0 }); ct.push({ chain: c.chain, w: +c.w.toFixed(3) }); } }
    CharTrace.note('player', { interactionPhase: s.phase, interactionToken: s.token, jointErrors: je, contacts: ct });
  }
  /* início do quadro do jogador a pé. Devolve null (segue normal), { own:true } (a interação cuida do quadro inteiro) ou { own:false, walking, speed | scale } */
  G.frame = function (dt, I) {
    G.ensure(); if (!inGame()) return null; worldTick(dt);
    if (typeof CharTrace !== 'undefined' && !CharTrace.flag('interactions')) { if (G.session) G.cancel('flag', true); return null; }   // flag por módulo (char-trace.js)
    const s = G.session; if (!s) { if (player.ia) player.ia = null; return null; }
    if (s.phase === 'hold' && !s.owns()) { player.ia = null; return { own: false, scale: s.locoScale() }; }     // carregando: anda normal (com peso); o objeto segue em post()
    s.input.move = G.moveEdge; G.moveEdge = false; s.update(dt);
    if (s.done || G.session !== s) { player.ia = null; return null; }
    if (s.phase === 'approach') { player.ia = null; if (typeof CharTrace !== 'undefined') CharTrace.note('player', { interactionPhase: s.phase, interactionToken: s.token }); const it = s.intent(G.intent); I.l = it.l; I.mag = it.mag; I.dx = it.dx; I.dz = it.dz; I.heading = it.heading; return { own: false, walking: true, speed: it.speed }; }
    if (s.owns()) { applyOwned(s, dt); return { own: true }; }
    player.ia = null; return { own: false, scale: s.locoScale() };
  };
  /* depois da locomoção: o objeto carregado acompanha a posição nova e as mãos seguem os pontos de pega */
  G.post = function (dt) {
    const s = G.session; if (!s || s.phase !== 'hold' || s.owns()) return;
    s.input.move = false; s.update(dt); if (!s.done) feedHands(s);
  };

  const api = { CFG, ANIMS, validateProfile, run, cancel, cleanup, reservations, normalizeSlot, defineAnim, SmartObject, Session, Warp, behaviors, registry, validate, startSession, tickObject, choose, pickObject, addObject, removeObject, reset, step, fromTemplate,
    shoulderOf, armReach, bodyOf, game: G, math: { rotY, wrap, smooth, lerp, clamp, polyAt, add, sub, dist, DEG } };
  root.Interactions = Object.assign(root.Interactions || {}, api);
  if (typeof module === 'object' && module.exports) module.exports = root.Interactions;
})(typeof globalThis !== 'undefined' ? globalThis : this);
