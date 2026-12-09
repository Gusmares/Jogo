/* NEON COAST — Interações com veículos (Character Dynamics, fase 3B): entrar, sair, roubar, inércia dos ocupantes e capotamento, tudo sobre o sistema de interações da fase 3A (interactions.js).
   Núcleo PURO (sem THREE, sem DOM): roda no jogo, no editor e em Node (tools/test-vehicle-interactions.js). A cola com o jogo fica no fim (VehicleInteractions.game).
   Documentação: engine/docs/character-dynamics-fase3.md (seção 3B).

   O que é um veículo aqui: um SmartObject (`buildCar`) que anda — pos/yaw são atualizados todo quadro pelo jogo e TODOS os pontos de contato ficam em coordenadas LOCAIS do carro:
     frame 'door'   a porta do motorista (a MESMA peça do modelo, door_lf), articulada na dobradiça (pivot) com o ângulo de verdade (sinal e abertura do modelo);
     maçaneta       ponto local da folha da porta (contato da mão direita): a mão acompanha o arco da porta enquanto ela abre;
     slots          'driver' (entrar), 'driver_exit' (sair), 'passenger' (opcional) — mesmas fases da 3A (approach, align, contact, action, release, done).
   Comportamentos (registrados em Interactions.behaviors): vehicle_in (porta -> [puxa o motorista] -> senta alinhando a pelve ao assento) e vehicle_out (pelve do assento até a porta).
   O mesmo clipe do GTA SA de antes (car_open_lhs, CAR_getin_LHS, CAR_pullout_LHS, CAR_getout_LHS, BIKE*) é tocado com o tempo preso à fase (`fit`).
   Interrupções (`makeInterrupt`): carro que anda (vmove) ou leva pancada (vhit) cancela com estado seguro: `session.outcome` = 'inside' (já com a pelve no banco: fica/volta sentado) ou 'outside' (fica fora, em pé).
   Também aqui, puro e testado: SeatInertia (tronco/cabeça seguem aceleração com mola e limites dentro da cabine), RollOut (capotamento: preso enquanto rola, sai depois que para) e ejectCheck. */
'use strict';
(function (root) {
  const I = root.Interactions || (typeof require === 'function' ? require('./interactions.js') : null);
  if (!I) return;
  const { clamp, lerp, wrap, smooth, rotY, sub, DEG } = I.math, hyp = Math.hypot;

  const CFG = {
    MOVE_SPEED: 1.2,        // m/s: carro andando acima disso cancela entrar/sair (o carro "foge")
    START_SPEED: 3,         // m/s: acima disso nem começa a entrar ("Carro em movimento")
    EXIT_GAIN: 2.0,         // m/s: sair com o carro andando vale; ele ACELERAR além disso durante a saída cancela
    HIT_ACC: 22, HIT_WIN: 0.05, HIT_DV: 1.5,       // pancada: aceleração média numa janela de 50 ms (m/s²) ou salto de velocidade de uma amostra (m/s)
    COMMIT: 0.5,            // a partir de metade da ação a pelve já passou do ponto sem volta (entrando: senta; saindo: sai)
    APPROACH_X: 0.5, POSTURE: { shoulderH: 1.40, shoulderFwd: 0.2 },    // o personagem para a 0,5 m da maçaneta e se inclina para pegar
    PULL: 0.22, PULL_RATE: 0.55, OPEN_RATE: 3.6, CLOSE_RATE: 3.4,       // a mão puxa a porta até 22% da abertura; depois ela abre sozinha
    EJECT_DV: 20,           // m/s de batida (sem cinto) a partir de onde o ocupante é lançado para fora (ragdoll)
    CRAWL_DELAY: 1.0, REST_SPEED: 0.3,                                  // capotado e parado há tanto tempo: o ocupante sai
    LEAN: { gain: 0.02, gainLat: 0.02, w: 9, z: 0.45, wh: 7, zh: 0.4, torso: 0.62, clearFwd: 0.30, back: 0.14, shoulder: 0.2 }   // tronco: rad por m/s², mola (rad/s) e amortecimento; cabeça atrasa mais
  };
  for (const r of ['vmove', 'vhit']) if (I.CFG.HARD.indexOf(r) < 0) I.CFG.HARD.push(r);

  I.defineAnim('vehicle_in', { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'car_open_lhs', fit: true, noFoot: true }, action: { clip: 'CAR_getin_LHS', fit: true, noFoot: true }, release: { clip: 'IDLE_stance', loop: true } });
  I.defineAnim('vehicle_out', { action: { clip: 'CAR_getout_LHS', fit: true, noFoot: true }, release: { clip: 'IDLE_stance', loop: true } });
  I.defineAnim('bike_in', { align: { clip: 'IDLE_stance', loop: true }, contact: { clip: 'IDLE_stance', loop: true }, action: { clip: 'BIKEh_JumpOnL', fit: true, noFoot: true }, release: { clip: 'IDLE_stance', loop: true } });
  I.defineAnim('bike_out', { action: { clip: 'BIKEh_GetOffLHS', fit: true, noFoot: true }, release: { clip: 'IDLE_stance', loop: true } });

  /* ---------------------------------------------------------------- o veículo como SmartObject */
  /* o: { id, kind:'car'|'bike', pos, yaw, seat:[x,y,z] (pelve do motorista, local do carro), passenger?, cr, width, scale (moto 0,95), standH (pelve em pé),
          door?:{ pivot, sign, open, len, gone? } (peça real; ausente ou gone = entrada direta), handle?, entry? ([x,y,z] âncora entry-driver),
          jack (tem motorista a puxar), locked, clips{open,pull,enter,exit}, dur{...} (duração dos clipes, s) } */
  function buildCar(o) {
    o = Object.assign({ kind: 'car', pos: [0, 0, 0], yaw: 0, seat: [0.45, 0.74, 0], cr: 1.0, width: 2, scale: 1, standH: 1.05, id: 'car' }, o);
    const bike = o.kind === 'bike', seat = o.seat, door = o.door && !o.door.gone && o.door.pivot ? o.door : null, out = 1;      // as animações do jogo entram e saem pela esquerda (+x)
    const dur = Object.assign({ open: 0.7, pull: 2.3, enter: 0.933, exit: 0.933 }, o.dur), clips = Object.assign({ open: 'car_open_lhs', pull: 'CAR_pullout_LHS', enter: 'CAR_getin_LHS', exit: 'CAR_getout_LHS' }, o.clips);
    const marked = !!(o.entry && o.entry[0] > seat[0]), exitPos = [marked ? o.entry[0] : bike ? 0.95 : o.cr + 0.5, marked ? o.entry[2] : seat[2]];
    const frames = {}; let handle = null;
    if (door) {
      frames.door = { pivot: [door.pivot[0], 0, door.pivot[2]], key: 'angle' };
      handle = o.handle || [door.pivot[0] + 0.03, clamp(seat[1] + 0.3, 0.85, 1.15), door.pivot[2] - 0.75 * (door.len || 1.0)];       // maçaneta: perto da borda de trás da folha, à altura da cintura
    }
    const pullOk = !!(o.jack && !bike && clips.pull && dur.pull > 0), approach = door ? [handle[0] + CFG.APPROACH_X, handle[2] + 0.2] : exitPos;
    const vehicle = { kind: o.kind, seat, hasDoor: !!door, door: door ? { sign: door.sign === undefined ? 1 : door.sign, open: door.open || 1.05 } : null, jack: !!o.jack, pull: pullOk ? clips.pull : null, clips, dur, scale: o.scale,
      standH: o.standH, durOpen: door ? dur.open * 0.92 : 0, durPull: pullOk ? dur.pull * 0.97 : 0, enterPos: approach, exitPos };
    const contacts = door ? [{ chain: 'rhand', frame: 'door', local: handle, on: 'contact', off: 'action', optional: true, fadeIn: 0.12, fadeOut: 0.15, weight: 1 }] : [];
    const slots = [{
      id: 'driver', prompt: 'Entrar', approach: { pos: approach, yaw: -out * Math.PI / 2, tol: 0.2 }, warp: { maxDist: 0.9, maxAngle: Math.PI, speed: 1.6, turn: 6, minDur: 0.2 },
      useRadius: 8, posture: CFG.POSTURE, contacts, behavior: 'vehicle_in', anim: bike ? 'bike_in' : 'vehicle_in', startPhase: null,
      timing: { contact: vehicle.durOpen + vehicle.durPull, action: dur.enter, release: 0 }, vehicle, lock: true, require: { locked: { max: 0 } }
    }, {
      id: 'driver_exit', prompt: 'Sair', approach: { pos: exitPos, yaw: out * Math.PI / 2, tol: 0.3 }, warp: { maxDist: 99, maxAngle: Math.PI },
      useRadius: 8, behavior: 'vehicle_out', anim: bike ? 'bike_out' : 'vehicle_out', startPhase: 'action',
      timing: { contact: 0, action: dur.exit, release: 0 }, vehicle, lock: true
    }];
    if (o.passenger && !bike) {             // passageiro JOGÁVEL: entra/sai pelo lado direito (-x) com os clipes RHS, sem a trava do carro (motorista e passageiro são reservas independentes)
      const px = o.passenger, pc = Object.assign({ enter: 'CAR_getin_RHS', exit: 'CAR_getout_RHS' }, o.passengerClips), pd = Object.assign({ enter: dur.enter, exit: dur.exit }, o.passengerDur), pAp = [-exitPos[0], px[2]];
      const v2 = Object.assign({}, vehicle, { seat: px, hasDoor: false, door: null, jack: false, pull: null, durOpen: 0, durPull: 0, clips: Object.assign({}, clips, pc), dur: Object.assign({}, dur, pd), enterPos: pAp, exitPos: pAp, side: -1 });
      slots.push({ id: 'passenger', prompt: 'Entrar (passageiro)', approach: { pos: pAp, yaw: out * Math.PI / 2, tol: 0.2 }, warp: { maxDist: 0.9, maxAngle: Math.PI }, useRadius: 8, behavior: 'vehicle_in', anim: 'vehicle_in',
        timing: { contact: 0, action: pd.enter, release: 0 }, vehicle: v2, lock: false, require: { locked: { max: 0 } }, collisionPolicy: 'path' },
      { id: 'passenger_exit', prompt: 'Sair (passageiro)', approach: { pos: pAp, yaw: -out * Math.PI / 2, tol: 0.3 }, warp: { maxDist: 99, maxAngle: Math.PI },
        useRadius: 8, behavior: 'vehicle_out', anim: 'vehicle_out', startPhase: 'action', timing: { contact: 0, action: pd.exit, release: 0 }, vehicle: v2, lock: false, collisionPolicy: 'none' });
    }
    const obj = new I.SmartObject({ id: o.id, type: bike ? 'bike' : 'car', pos: o.pos, yaw: o.yaw, frames, slots, state: { angle: 0, locked: o.locked ? 1 : 0 }, radius: Math.max(2.5, o.cr * 2) });
    obj.meta.vehicle = vehicle; obj.meta.handle = handle; return obj;
  }

  /* ---------------------------------------------------------------- comportamentos */
  const B = I.behaviors;
  const capture = s => { if (s.ctx.rel) return; const o = s.obj, a = s.a; s.ctx.rel = rotY(-o.yaw, [a.x - o.pos[0], 0, a.z - o.pos[2]]); s.ctx.hrel = wrap(a.h - o.yaw); };   // posição do personagem em coordenadas do carro: o corpo anda junto
  const follow = s => { const o = s.obj, w = rotY(o.yaw, s.ctx.rel); s.moveRoot(o.pos[0] + w[0], o.pos[2] + w[2]); s.a.h = o.yaw + s.ctx.hrel; };
  function setDoor(s, target, rate) { const D = s.ctx.door; if (!D || D.target === target) return; D.target = target; D.rate = rate; s.emit({ type: 'door', target, rate }); }
  function doorStep(s, h) { const D = s.ctx.door; if (!D) return; const df = D.target - D.frac; if (df) D.frac += Math.sign(df) * Math.min(Math.abs(df), D.rate * h); s.obj.state.angle = D.sign * D.frac * D.open; }
  function carjack(s) { if (s.ctx.jacked) return; s.ctx.jacked = true; s.emit({ type: 'carjack' }); }
  const seatOf = s => s.obj.toWorld('root', s.ctx.v.seat);
  function begin(s) {
    const v = s.slot.vehicle; s.ctx.v = v; s.ctx.door = v.hasDoor ? { frac: 0, target: 0, rate: 1, sign: v.door.sign, open: v.door.open } : null;
    s.scale = s.slot.behavior === 'vehicle_out' ? v.scale : 1; s.outcome = null; s.committed = false;
  }

  B.vehicle_in = {
    begin,
    enter(s, ph) {
      const v = s.ctx.v;
      if (ph === 'contact' || ph === 'action') capture(s);
      if (ph === 'contact') setDoor(s, CFG.PULL, CFG.PULL_RATE);                // a mão puxa a maçaneta: a folha começa a abrir
      if (ph === 'action') {
        s.ctx.P0 = [s.a.x, (s.a.y || 0) + v.standH, s.a.z]; s.ctx.h0 = s.ctx.hrel; setDoor(s, 1, CFG.OPEN_RATE);
        if (v.jack && !v.pull) carjack(s);                                      // sem puxar o motorista (porta/clipe ausente): ele sai agora
      }
    },
    step(s, ph, u, h) {
      const v = s.ctx.v, o = s.obj;
      if (ph === 'action') s.ctx.hrel = s.ctx.h0 * (1 - smooth((u - 0.2) / 0.7));          // gira de "de lado para a porta" até olhando para a frente do carro
      if (s.ctx.rel) follow(s);
      doorStep(s, h);
      if (ph === 'contact') { if (v.pull && s.t >= v.durOpen) carjack(s); }
      else if (ph === 'action') {
        const e = smooth((u - 0.18) / 0.8), S = seatOf(s), P0 = s.ctx.P0;
        s.setPelvis([lerp(P0[0], S[0], e), lerp(P0[1], S[1], e), lerp(P0[2], S[2], e)]); s.scale = lerp(1, v.scale, e);
        if (u > 0.7) setDoor(s, 0, CFG.CLOSE_RATE);                                  // fecha a porta depois que sentou
        if (u >= CFG.COMMIT) s.committed = true;
      }
    },
    finish(s, how) {
      const D = s.ctx.door; s.outcome = how === 'completed' ? 'inside' : (s.phase === 'action' && s.u >= CFG.COMMIT) ? 'inside' : 'outside';
      if (D) setDoor(s, 0, CFG.CLOSE_RATE);
      s.pelvis = s.outcome === 'inside' && s.ctx.v ? seatOf(s) : null;
    },
    pose(s, p) {
      const v = s.ctx.v; if (!v) return;
      if (s.phase === 'contact') {
        p.loop = false; p.fit = true; p.fitFrom = 0; p.fitTo = 1; p.noFoot = true;
        if (v.pull && s.t >= v.durOpen) { p.clip = v.pull; p.u = clamp((s.t - v.durOpen) / Math.max(v.durPull, 1e-6), 0, 1); }
        else if (v.hasDoor) { p.clip = v.clips.open; p.u = clamp(s.t / Math.max(v.durOpen, 1e-6), 0, 1); }
        else { p.clip = 'IDLE_stance'; p.loop = true; p.fit = false; p.noFoot = false; }
      } else if (s.phase === 'action') { p.clip = v.clips.enter; p.u = s.phaseU(); }
    }
  };

  B.vehicle_out = {
    begin,
    enter(s, ph) { if (ph === 'action') setDoor(s, 1, 5); },
    step(s, ph, u, h) {
      const o = s.obj, v = s.ctx.v, A = o.approachOf(s.slot), gy = A.yAbs !== undefined ? A.yAbs : (s.a.y || 0);
      doorStep(s, h);
      if (ph === 'action') {
        const e = smooth((u - 0.1) / 0.8), S = seatOf(s);
        s.setPelvis([lerp(S[0], A.x, e), lerp(S[1], gy + v.standH, e), lerp(S[2], A.z, e)]); s.scale = lerp(v.scale, 1, e);
        s.a.h = o.yaw + wrap(A.h - o.yaw) * smooth((u - 0.05) / 0.6); s.moveRoot(A.x, A.z);
        if (u > 0.55) setDoor(s, 0, 3);
        if (u >= CFG.COMMIT) s.committed = true;
      } else if (ph === 'release') { s.setPelvis([A.x, gy + v.standH, A.z]); s.scale = 1; s.a.h = A.h; s.moveRoot(A.x, A.z); }
    },
    finish(s, how) {
      const A = s.obj.approachOf(s.slot); s.outcome = how === 'completed' ? 'outside' : (s.phase === 'action' && s.u < CFG.COMMIT) ? 'inside' : 'outside';
      if (s.ctx.door) setDoor(s, 0, CFG.CLOSE_RATE);
      if (s.outcome === 'outside') { s.moveRoot(A.x, A.z); s.a.h = A.h; s.pelvis = null; } else s.pelvis = seatOf(s);
    },
    pose(s, p) {
      const v = s.ctx.v; if (!v) return;
      if (s.phase === 'action') { p.clip = v.clips.exit; p.u = s.phaseU(); p.loop = false; p.fit = true; p.fitFrom = 0; p.fitTo = 1; p.noFoot = true; }
    }
  };

  /* ---------------------------------------------------------------- interrupções: carro que anda ou leva pancada */
  /* read() -> { vx, vz } velocidade do carro no mundo (ou null). Devolve a função env.interrupt(sessão): 'vhit' | 'vmove' | null.
     Sair com o carro andando vale (a velocidade de partida é referência); depois que o motorista foi puxado (carjack) não há volta. */
  function makeInterrupt(read, opt) {
    const O = Object.assign({}, CFG, opt), st = { t0: null, vx: 0, vz: 0, px: 0, pz: 0, sp0: 0 };
    return function (s) {
      if (s.ctx && s.ctx.jacked) return null;
      const v = read(); if (!v) return null; const sp = hyp(v.vx, v.vz);
      if (st.t0 === null) { st.t0 = s.tt; st.vx = st.px = v.vx; st.vz = st.pz = v.vz; st.sp0 = sp; }
      const inst = hyp(v.vx - st.px, v.vz - st.pz); st.px = v.vx; st.pz = v.vz;
      if (inst >= O.HIT_DV) return 'vhit';
      const dt = s.tt - st.t0; if (dt >= O.HIT_WIN) { const a = hyp(v.vx - st.vx, v.vz - st.vz) / dt; st.t0 = s.tt; st.vx = v.vx; st.vz = v.vz; if (a >= O.HIT_ACC) return 'vhit'; }
      if (s.slot.behavior === 'vehicle_out') return sp - st.sp0 >= O.EXIT_GAIN ? 'vmove' : null;
      return sp >= O.MOVE_SPEED ? 'vmove' : null;
    };
  }
  /* início seguro: carro ocupado, trancado ou longe demais não começa (sem validar alcance/nível: o carro já está ali) */
  function startSlot(a, obj, slotId, env, opt) {
    const slot = obj.slot(slotId); if (!slot) return { ok: false, reason: 'noslot' };
    for (const k in slot.require || {}) { const r = slot.require[k], val = obj.state[k]; if (r.max !== undefined && !(val <= r.max)) return { ok: false, reason: 'state' }; }
    if (obj.occupant[slot.id] || (slot.lock && obj.lock)) return { ok: false, reason: 'busy' };
    const A = obj.approachOf(slot), d = hyp(A.x - a.x, A.z - a.z); if (d > slot.useRadius) return { ok: false, reason: 'far' };
    return { ok: true, session: new I.Session(a, obj, slot, env, opt).start(), distance: d };
  }

  /* ---------------------------------------------------------------- inércia dos ocupantes (tronco e cabeça) */
  /* limites dentro da cabine: o tronco gira em torno da pelve e a cabeça nunca passa da parede/porta, nem do volante.
     o: { seat:[x,y,z], width, door? (pivot.x = parede do lado da porta) } -> { fwd, back, pos, neg, wall, box } (ângulos em rad; pos = para +x, neg = para -x) */
  function limitsFor(o) {
    const L = CFG.LEAN, sx = o.seat[0], hw = (o.width || 2) / 2, wallP = o.door ? o.door.pivot[0] : hw * 0.9, wallN = -wallP;
    const roomP = Math.max(0.03, wallP - 0.1 - sx - L.shoulder), roomN = Math.max(0.03, sx - wallN - 0.1 - L.shoulder), fwdRoom = Math.max(0.05, L.clearFwd), asin = x => Math.asin(clamp(x / L.torso, 0, 0.95));
    const lim = { fwd: asin(fwdRoom), back: L.back, pos: asin(roomP), neg: asin(roomN) };
    lim.box = { x0: wallN + 0.1, x1: wallP - 0.1, zFwd: o.seat[2] + fwdRoom, zBack: o.seat[2] - L.torso * Math.sin(L.back) - 1e-9 };
    return lim;
  }
  /* posição (local do carro) do ponto do tronco a `torso` metros acima da pelve, para um par de ângulos */
  const headLocal = (seat, lon, lat, torso) => { const t = torso === undefined ? CFG.LEAN.torso : torso; return [seat[0] + t * Math.sin(lat), seat[1] + t * Math.cos(Math.max(Math.abs(lon), Math.abs(lat))), seat[2] + t * Math.sin(lon)]; };
  class SeatInertia {
    constructor(o) { this.o = Object.assign({}, CFG.LEAN, o); this.lim = this.o.lim || { fwd: 0.5, back: 0.14, pos: 0.4, neg: 0.4 }; this.lon = this.lat = this.vlon = this.vlat = 0; this.hlon = this.hlat = this.hvlon = this.hvlat = 0; }
    /* ax: aceleração lateral do carro (+ = para a esquerda), az: longitudinal (+ = acelerando para a frente), m/s², no referencial do carro */
    step(dt, ax, az) {
      const L = this.o, lim = this.lim, n = Math.max(1, Math.ceil(dt * 240 - 1e-9)), h = dt / n, c = 2 * L.z * L.w, ch = 2 * L.zh * L.wh;
      for (let i = 0; i < n; i++) {
        const eqLon = clamp(-L.gain * az, -lim.back, lim.fwd), eqLat = clamp(-L.gainLat * ax, -lim.neg, lim.pos);
        this.vlon += (L.w * L.w * (eqLon - this.lon) - c * this.vlon) * h; this.lon += this.vlon * h;
        this.vlat += (L.w * L.w * (eqLat - this.lat) - c * this.vlat) * h; this.lat += this.vlat * h;
        if (this.lon > lim.fwd) { this.lon = lim.fwd; if (this.vlon > 0) this.vlon = 0; } else if (this.lon < -lim.back) { this.lon = -lim.back; if (this.vlon < 0) this.vlon = 0; }
        if (this.lat > lim.pos) { this.lat = lim.pos; if (this.vlat > 0) this.vlat = 0; } else if (this.lat < -lim.neg) { this.lat = -lim.neg; if (this.vlat < 0) this.vlat = 0; }
        this.hvlon += (L.wh * L.wh * (this.lon - this.hlon) - ch * this.hvlon) * h; this.hlon += this.hvlon * h;       // a cabeça segue o tronco com atraso
        this.hvlat += (L.wh * L.wh * (this.lat - this.hlat) - ch * this.hvlat) * h; this.hlat += this.hvlat * h;
        this.hlon = clamp(this.hlon, -lim.back, lim.fwd); this.hlat = clamp(this.hlat, -lim.neg, lim.pos);
      }
      return this;
    }
    head(seat) { return headLocal(seat, this.hlon, this.hlat, this.o.torso); }
  }

  /* ---------------------------------------------------------------- capotamento com ocupantes */
  /* p: estado da física { state, upDot, flipRest }. 'upright' | 'rolling' | 'rest-side' | 'rest-inverted' */
  function occupantMode(p) {
    if (!p) return 'upright';
    if (p.flipRest) return p.upDot < -0.65 ? 'rest-inverted' : 'rest-side';
    if (p.state === 'tumbling' || (p.upDot !== undefined && p.upDot < 0.5)) return 'rolling';
    return 'upright';
  }
  /* preso enquanto o carro rola; parado de lado/de ponta-cabeça por CRAWL_DELAY s, o ocupante sai (update devolve 'out' uma vez) */
  class RollOut {
    constructor(o) { this.o = Object.assign({ delay: CFG.CRAWL_DELAY, restSpeed: CFG.REST_SPEED }, o); this.mode = 'upright'; this.t = 0; this.trapped = false; this.rest = false; this.done = false; }
    update(dt, p, speed) {
      this.mode = occupantMode(p); this.trapped = this.mode !== 'upright'; this.rest = this.mode === 'rest-side' || this.mode === 'rest-inverted';
      if (!this.trapped) { this.t = 0; this.done = false; return 'free'; }
      if (this.rest && speed <= this.o.restSpeed) this.t += dt; else this.t = 0;
      if (this.rest && this.t >= this.o.delay && !this.done) { this.done = true; return 'out'; }
      return this.done ? 'out-done' : 'trapped';
    }
  }
  /* batida forte sem cinto lança o ocupante para fora */
  const ejectCheck = (dv, belted) => !belted && dv >= CFG.EJECT_DV;

  const api = { CFG, buildCar, makeInterrupt, startSlot, limitsFor, headLocal, SeatInertia, occupantMode, RollOut, ejectCheck, math: { expA: (dt, tau) => 1 - Math.exp(-dt / Math.max(tau, 1e-6)) } };
  root.VehicleInteractions = Object.assign(root.VehicleInteractions || {}, api);
  if (typeof module === 'object' && module.exports) module.exports = root.VehicleInteractions;
})(typeof globalThis !== 'undefined' ? globalThis : this);

/* ================================================================ cola com o jogo (só roda no jogo; no editor/Node nada disso é chamado)
   Pontos de ligação: vehicle-anim.js (startEnterCar/startExitCar criam a sessão; updateVehicleTransition chama game.update), occupants.js (seatLean), vehicle-interact.js (pedais, passageiro, tick),
   mission.js (F dentro de carro capotado: exitBlocked), car-physics.js (physicsCrash embrulhado para ejetar). */
(function (root) {
  const V = root.VehicleInteractions, I = root.Interactions; if (!V || !I || typeof THREE === 'undefined' || typeof window === 'undefined') return;
  const { clamp, lerp, wrap } = I.math, hyp = Math.hypot, G = {}, CFG = V.CFG;
  const inGame = () => typeof window !== 'undefined' && !window.NEON_EDITOR && typeof player !== 'undefined' && typeof cars !== 'undefined' && typeof placeByPelvis === 'function' && typeof THREE !== 'undefined';
  const clipLen = (n, d) => { const c = typeof findClip === 'function' ? findClip(n) : null; return c ? c.duration : d; };

  /* descrição do carro atual para buildCar (porta solta ou sem peça = entrada direta) */
  G.specFor = function (c, opt) {
    opt = opt || {}; const man = vehMan(c), u = c.mesh.userData, d = u.door, bike = isBikeCar(c), cl = opt.cl || transClips(c);
    const doorOk = !!(man && man.door && d && d.mesh && !d.gone && d.mesh.scale.x > 0.5 && !bike), entry = vehAnchor(c, 'entry-driver'), pass = vehAnchor(c, 'seat-passenger');
    const clips = { open: 'car_open_lhs', pull: 'CAR_pullout_LHS', enter: cl.enter, exit: cl.exit };
    return { id: 'car:' + (c.id || c.modelId || ''), kind: bike ? 'bike' : 'car', pos: [c.mesh.position.x, c.mesh.position.y, c.mesh.position.z], yaw: c.mesh.rotation.y, seat: vehicleSeat(c), passenger: pass || (vehicleHasPassengerSeat(c) ? man.seats && man.seats.passenger : null),
      cr: c.cr, width: (c.dims && c.dims.width) || 2, scale: cl.scale || 1, standH: opt.standH || 1.05, door: doorOk ? { pivot: d.hinge.position.toArray(), sign: d.sign, open: d.open, len: d.len, gone: false } : null, entry: entry || null,
      jack: !!opt.jack, locked: !!c.locked, clips, passengerClips: { enter: 'CAR_getin_RHS', exit: 'CAR_getout_RHS' }, passengerDur: { enter: clipLen('CAR_getin_RHS', 0.933), exit: clipLen('CAR_getout_RHS', 0.933) }, dur: { open: clipLen(clips.open, 0.7), pull: clipLen(clips.pull, 2.3), enter: clipLen(clips.enter, 0.933), exit: clipLen(clips.exit, 0.933) } };
  };
  const _v = [];
  function syncCar(c, obj) {
    const m = c.mesh, t = m.userData.tilt; obj.pos[0] = m.position.x; obj.pos[1] = m.position.y; obj.pos[2] = m.position.z; obj.yaw = m.rotation.y;
    m.updateMatrixWorld(true); const e = t.matrixWorld.elements;
    obj.rootFn = p => { const x = p[0], y = p[1], z = p[2]; return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]; };
    const d = m.userData.door; if (d && obj.frames.door && !d.gone) obj.state.angle = d.sign * d.a * (d.open || 1.05);
    return d;
  }
  /* colisão do caminho/aproximação: caixas do jogo e os OUTROS carros (o próprio não conta) */
  function makeEnv(c, extra) {
    return {
      ground: (x, z) => carGroundHeight(x, z),
      blocked(x, z, r) {
        if (typeof nearby === 'function') for (const b of nearby(x, z)) { if (b.malha && !MeshCollider.barra(b, carGroundHeight(x, z))) continue; const cx = clamp(x, b.x0, b.x1), cz = clamp(z, b.z0, b.z1); if ((x - cx) * (x - cx) + (z - cz) * (z - cz) < r * r) return true; }
        for (const o of cars) { if (o === c) continue; const dx = x - o.x, dz = z - o.z, reach = o.len * 0.5 + 2; if (dx * dx + dz * dz > reach * reach) continue; for (const [cx, cz] of carCircles(o)) if (hyp(x - cx, z - cz) < r + (o.cr || 0.9)) return true; }
        return false;
      },
      interrupt: extra
    };
  }
  /* kind 'in' | 'out'. Devolve { session, obj } (o chamador guarda em tr.vs) ou null (ocupado/trancado/longe: segue o fluxo antigo) */
  G.begin = function (kind, c, tr, opt) {
    if (!inGame() || !c.mesh) return null; opt = opt || {}; const a = player;
    if (player.actor && I.game && I.game.measureBody) a.body = I.game.measureBody(player.actor) || a.body;
    const spec = G.specFor(c, { cl: tr.cl, jack: opt.jack, standH: kind === 'out' ? tr.ph : (player.actor && typeof standPelvisH === 'function' ? standPelvisH(player.actor) : 1.05) }), obj = V.buildCar(spec); syncCar(c, obj);
    const read = () => { const p = c.physics; return p && p.vx !== undefined ? { vx: p.vx, vz: p.vz } : { vx: Math.sin(c.h) * c.speed, vz: Math.cos(c.h) * c.speed }; };
    const env = makeEnv(c, V.makeInterrupt(read)), onEvent = ev => {
      if (ev.type === 'door') doorTo(c, ev.target, ev.rate);
      else if (ev.type === 'carjack') { tr.jacked = true; if (tr.jack && typeof aiCarjacked === 'function') aiCarjacked(c); }
    };
    const pax = !!opt.passenger && !!obj.slot('passenger'), sid = kind === 'in' ? (pax ? 'passenger' : 'driver') : (pax ? 'passenger_exit' : 'driver_exit'); tr.passenger = pax;
    if (kind === 'out') { const A = obj.approachOf(obj.slot(sid)); a.x = A.x; a.z = A.z; a.y = Hq(A.x, A.z); a.h = c.h + (pax ? -Math.PI / 2 : 0); }
    const r = V.startSlot(a, obj, sid, env, { onEvent });
    if (!r.ok) return null; tr.vs = r.session; tr.obj = obj; return r.session;
  };

  const _fv = new THREE.Vector3();
  /* anda até o ponto de aproximação (cinemática simples e colisão de paredes, como antes) */
  function walkTo(tr, A, dt) {
    tr.t += dt; const dx = A.x - player.x, dz = A.z - player.z, d = hyp(dx, dz), sp = Math.min(d / Math.max(dt, 0.001), d > 2.5 ? 8 : 4.8), a = player.actor;
    const k = Math.min(1, dt * 14); player.vx += (dx / Math.max(d, 1e-6) * sp - player.vx) * k; player.vz += (dz / Math.max(d, 1e-6) * sp - player.vz) * k;
    const q = { x: player.x + player.vx * dt, z: player.z + player.vz * dt }; if (typeof pushOut === 'function') pushOut(q, 0.35, nearby(q.x, q.z));
    player.x = q.x; player.z = q.z; player.y = Hq(player.x, player.z);
    if (hyp(player.vx, player.vz) > 0.3) player.h += wrap(Math.atan2(player.vx, player.vz) - player.h) * Math.min(1, dt * 14);
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h; a.group.visible = true; a.group.scale.setScalar(1);
    updatePlayerActor(dt, hyp(player.vx, player.vz), true, player.y);
  }
  function feedHands(s, a, dt) {
    if (typeof NeonHandIK === 'undefined') return; const seen = {};
    for (const c of s.contactTargets([])) { seen[c.chain] = 1; NeonHandIK.set(a, c.chain, { pos: c.pos, hint: c.hint || null, weight: c.weight, fade: 0.008, prio: 5 }); }
    for (const ch of ['lhand', 'rhand']) if (!seen[ch] && a._hik && a._hik[ch] && a._hik[ch].prio === 5 && a._hik[ch].active) NeonHandIK.clear(a, ch, 0.1);
    if (a._hik) NeonHandIK.update(a, { dt, busy: {}, disabled: false });
  }
  /* o personagem sob controle da sessão: clipe com tempo preso à fase, pelve no caminho do banco, mão na maçaneta (hand IK) */
  function show(tr, s, dt) {
    const a = player.actor, p = s.pose, sc = p.scale || 1; player.vx = player.vz = 0; player.mv = 0; player.h = s.a.h;
    if (p.clip && findClip(p.clip)) {
      if (!a.ap || a.ap.name !== p.clip) playClip(a, p.clip, p.loop, 1, { fade: 0.08 });
      const cl = findClip(p.clip); if (p.fit && a.ap) { a.ap.time = (p.fitFrom + (p.fitTo - p.fitFrom) * p.u) * cl.duration; a.ap.speed = 0.0001; }
    }
    a.group.visible = true; a.group.scale.setScalar(sc); a.group.rotation.y = player.h; a.ap.update(dt);
    if (p.pelvis) placeByPelvis(a, p.pelvis[0], p.pelvis[1], p.pelvis[2], player.h, sc);
    else { a.group.position.set(player.x, player.y + a.footOffset * sc, player.z); plantOnGround(a, player.y); }
    feedHands(s, a, dt);
    if (typeof CharTrace !== 'undefined') {                                         // trace/dono do root (char-trace.js): a sessão de veículo é dona do personagem enquanto dura
      CharTrace.claim('player', 'interaction', { mode: s.phase === 'action' || s.phase === 'release' ? 'Seated' : 'Attached', dt, pos: [player.x, player.y, player.z], phase: s.phase, token: s.token });
      const je = [], ct = []; for (const c of s.contacts) { const e = a._hik && a._hik[c.chain]; if (e && e.active) { je.push({ joint: c.chain, err: e.err || 0, spine: e.spineBend || 0 }); ct.push({ chain: c.chain, w: +c.w.toFixed(3) }); } }
      CharTrace.note('player', { interactionPhase: s.phase, interactionToken: s.token, jointErrors: je, contacts: ct });
    }
    player.mesh.position.set(p.pelvis ? a.group.position.x : player.x, player.y, p.pelvis ? a.group.position.z : player.z); player.mesh.rotation.y = player.h;
  }
  function cleanHands(a) { if (!a) return; if (a._hik && typeof NeonHandIK !== 'undefined') for (const ch of ['lhand', 'rhand']) if (a._hik[ch] && a._hik[ch].prio === 5) { NeonHandIK.clear(a, ch, 0.05); delete a._hik[ch]; } }

  /* tropeço (Balance) para o lado oposto ao carro depois de uma pancada, se há espaço para reação */
  function stumble(c, k) {
    if (typeof Balance === 'undefined' || !Balance.playerHit || player.trans || player.car || player.dead) return false;
    const dx = player.x - c.x, dz = player.z - c.z, d = hyp(dx, dz) || 1; return Balance.playerHit([dx / d * k, dz / d * k], { body: 'abdomen', frac: 0.5 });
  }
  /* sessão terminou: estado final seguro */
  function finalize(tr, s) {
    const c = tr.c, a = player.actor, out = s.outcome, why = s.reason; cleanHands(a); I.cleanup(s); tr.vs = null; tr.obj = null;
    if (tr.kind === 'in') {
      if (out === 'inside') { finishEnter(c); if (why === 'vhit') shake = Math.max(shake, 0.4); return; }
      if (typeof revertEnter === 'function') revertEnter(tr);
      if (a) a.group.scale.setScalar(1); doorTo(c, 0, 3.4);
      if (why === 'vhit' && hyp(player.x - c.x, player.z - c.z) < c.cr + 2.5) stumble(c, 1.7);
      return;
    }
    // sair
    if (out === 'inside') { player.trans = null; player.car = c; player.mesh.visible = false; if (a) { a.group.scale.setScalar(1); a.group.visible = false; } doorTo(c, 0, 3.4); if (typeof toast === 'function') toast('Você voltou para o banco', 1200); return; }
    const p = { x: player.x, z: player.z }; pushOut(p, 0.5, nearby(p.x, p.z));
    player.x = p.x; player.z = p.z; player.y = Hq(p.x, p.z); player.vx = player.vz = 0; player.h = s.a.h; player.mesh.position.set(player.x, player.y, player.z); player.mesh.visible = true;
    if (a) a.group.scale.setScalar(1); player.trans = null; doorTo(c, 0, 3);
    if (why === 'vhit') stumble(c, 1.7);
  }
  /* por quadro, no lugar do updateFoot (vehicle-anim.js). true = tratou */
  G.update = function (tr, dt) {
    const s = tr.vs, c = tr.c, a = player.actor; if (!s || !a) return false;
    const d = syncCar(c, tr.obj);
    if (d && d.gone && s.ctx.door && !s.ctx.doorLost) { s.ctx.doorLost = true; for (const ct of s.contacts) ct.off = 'approach'; }        // porta destruída durante a entrada: a mão solta, a entrada segue direta
    if (s.ctx.door && d) s.ctx.door.frac = d.a;
    if (s.phase === 'approach') walkTo(tr, s.obj.approachOf(s.slot), dt);
    s.update(dt);
    tr.phase = tr.kind === 'out' ? 'clip' : s.ctx.jacked ? 'pull' : s.phase === 'approach' || s.phase === 'align' ? 'walk' : s.phase === 'contact' ? 'open' : 'clip'; tr.u = s.u || 0;
    if (s.done) { finalize(tr, s); return true; }
    if (s.phase !== 'approach') show(tr, s, dt);
    return true;
  };

  /* ---------- ocupantes: aceleração do carro e inércia do tronco ---------- */
  G.tick = function (dt) {
    if (!inGame() || !(dt > 0)) return; G.hook();
    for (const c of cars) {
      const own = c === player.car;
      if (!own && !c.driver && !c.passenger) { c._vi = null; continue; }
      const p = c.physics, vx = p && p.vx !== undefined ? p.vx : (c._vi ? (c.x - c._vi.x) / dt : 0), vz = p && p.vz !== undefined ? p.vz : (c._vi ? (c.z - c._vi.z) / dt : 0), vi = c._vi || (c._vi = { x: c.x, z: c.z, vx, vz, ax: 0, az: 0, aw: [0, 0], thr: 0, brk: 0 });
      let awx = (vx - vi.vx) / dt, awz = (vz - vi.vz) / dt; const g = 29;
      awx = clamp(awx, -g, g); awz = clamp(awz, -g, g); const k = V.math.expA(dt, 0.04); vi.aw[0] += (awx - vi.aw[0]) * k; vi.aw[1] += (awz - vi.aw[1]) * k;
      const sh = Math.sin(c.h), ch = Math.cos(c.h); vi.az = vi.aw[0] * sh + vi.aw[1] * ch; vi.ax = vi.aw[0] * ch - vi.aw[1] * sh; vi.vx = vx; vi.vz = vz; vi.x = c.x; vi.z = c.z;
      const thr = own ? (keys.KeyW ? 1 : 0) : vi.az > 0.8 ? 1 : 0, brk = own ? ((keys.KeyS && c.speed > 0.5) || keys.Space ? 1 : 0) : vi.az < -1.6 ? 1 : 0, kp = V.math.expA(dt, 0.08);
      vi.thr += (thr - vi.thr) * kp; vi.brk += (brk - vi.brk) * kp;
    }
    const c = player.car, p = c && c.physics;                          // capotamento: preso enquanto rola, sai (cai) depois que o carro para de lado/de ponta-cabeça
    if (c && p && !p.bike && !player.trans && !player.dead) {
      const ro = c._viRoll || (c._viRoll = new V.RollOut());
      if (ro.update(dt, p, hyp(p.vx || 0, p.vy || 0, p.vz || 0)) === 'out') G.crawlOut(c);
    } else if (c && c._viRoll) c._viRoll.update(dt, null, 0);
  };
  /* tronco e cabeça do ocupante seguem a aceleração (osso a osso, por cima da animação de sentado) */
  const LEAN = [['spine', 0.3, 0], ['spine1', 0.4, 0], ['neck', 0.12, 0.4], ['head', 0.18, 0.6]];
  const _qt = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qd = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _ti = new THREE.Quaternion(), _ex = new THREE.Vector3(1, 0, 0), _ez = new THREE.Vector3(0, 0, 1);
  function applyLean(a, tilt, st) {
    tilt.updateWorldMatrix(true, false); tilt.getWorldQuaternion(_qt); _ti.copy(_qt).invert(); a.group.updateMatrixWorld(true);
    for (const [name, w, hd] of LEAN) {
      const b = a.bones[a.index[name]]; if (!b || !b.parent) continue; const ud = b.userData;
      if (ud.viLean && b.quaternion.equals(ud.viLean.after)) b.quaternion.copy(ud.viLean.before); ud.viLean = null;           // o clipe pode não reescrever o osso: desfaz a nossa parte antes de aplicar de novo
      const lon = st.lon * w + (st.hlon - st.lon) * hd, lat = st.lat * w + (st.hlat - st.lat) * hd; if (Math.abs(lon) + Math.abs(lat) < 1e-4) continue;
      _qa.setFromAxisAngle(_ex, lon); _qb.setFromAxisAngle(_ez, -lat); _qd.copy(_qa).multiply(_qb);
      _qw.copy(_qt).multiply(_qd).multiply(_ti); b.parent.getWorldQuaternion(_qp); _qi.copy(_qp).invert();
      const before = b.quaternion.clone(); b.quaternion.premultiply(_qd.copy(_qi).multiply(_qw).multiply(_qp)); ud.viLean = { before, after: b.quaternion.clone() }; b.updateMatrixWorld(true);
    }
  }
  G.seatLean = function (a, c, dt, passenger) {
    const vi = c._vi; if (!vi || !a.bones || !a.group.parent || (a.lod === 2 && c !== player.car)) return;
    const key = passenger ? '_viLeanP' : '_viLean'; let st = a[key];
    if (!st) { const d = c.mesh.userData.door, seat = passenger ? (vehAnchor(c, 'seat-passenger') || vehicleSeat(c)) : vehicleSeat(c); st = a[key] = new V.SeatInertia({ lim: V.limitsFor({ seat, width: (c.dims && c.dims.width) || 2, door: d && d.hinge && !passenger ? { pivot: d.hinge.position.toArray() } : null }) }); }
    st.step(dt, vi.ax, vi.az); applyLean(a, c.mesh.userData.tilt, st); return st;
  };

  /* ---------- capotamento e batida forte ---------- */
  G.belted = c => !!(c.cabin && c.cabin.seatbelt) || !!player.belt;
  G.exitBlocked = function (c) {
    const ro = c && c._viRoll; if (!ro || !ro.trapped) return false;
    if (ro.rest) { G.crawlOut(c); return true; }
    if (typeof toast === 'function') toast('Preso! Espere o carro parar', 1200); return true;
  };
  /* sai caindo pelo lado que ficou para cima (ragdoll, o mesmo do arremesso da moto), sem a velocidade da batida */
  G.crawlOut = function (c) {
    if (player.car !== c || player.trans || player.dead || typeof playerThrown !== 'function') return false;
    const t = c.mesh.userData.tilt; t.updateWorldMatrix(true, false); const m = t.matrixWorld.elements, side = m[1] >= 0 ? 1 : -1;       // y do mundo do eixo +x do carro: + = a porta esquerda está para cima
    const seat = vehicleSeat(c), w = t.localToWorld(_fv.set(side * ((c.dims ? c.dims.width / 2 : 1) + 0.35), seat[1], seat[2]).clone());
    const ev = { rider: true, vx: 0, vz: 0, vy: 0.3, speed: 0, hp: 2, dv: 0, soft: true, cause: 'rollover', spawn: { x: w.x, y: w.y - 0.6, z: w.z }, toastMsg: 'Você saiu do carro capotado', hurtMsg: 'Capotamento' };
    c._viRoll.done = true; playerThrown(c, ev); return true;
  };
  G.eject = function (c, dv) {
    if (player.car !== c || player.trans || player.dead || typeof playerThrown !== 'function') return false;
    const sh = Math.sin(c.h), ch = Math.cos(c.h), v = dv * 0.8;
    playerThrown(c, { rider: true, vx: sh * v, vz: ch * v, vy: 2.5, speed: dv, hp: dv * 1.6, dv, soft: false, cause: 'crash', toastMsg: 'Você foi lançado para fora do carro!', hurtMsg: 'Lançado do carro' }); return true;
  };
  let hooked = false;
  G.hook = function () {
    if (hooked || typeof physicsCrash !== 'function') return; hooked = true; const f = physicsCrash;
    window.physicsCrash = function (c, impact) { const r = f.apply(this, arguments); if (c === player.car && !(c.physics && c.physics.bike) && V.ejectCheck(impact, G.belted(c))) G.eject(c, impact); return r; };
  };

  V.game = G;
})(typeof globalThis !== 'undefined' ? globalThis : this);
