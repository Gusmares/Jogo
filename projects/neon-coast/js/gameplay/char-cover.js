/* NEON COAST — Character Dynamics V2, pacote P7: COBERTURA (CharCover). O jogo não tinha cobertura: ela nasce da PERCEPÇÃO GEOMÉTRICA do CharCollide (caixas AABB com altura do mapa).
   Plano: character_dynamics_v2_lab.html, seção 10 ("Cover: preservar o controlador atual; ajustar postura e altura pelos contatos; máscara de IK deve respeitar mira e arma") e seção 7
   (usar a mesma abordagem de contato para cobertura; alvo impossível libera; warp limitado).
   Núcleo PURO (sem THREE/DOM; `require` em Node: tools/test-char-traversal.js, `npm run test:char-traversal`) + cola com o jogo em CharCover.game (só no navegador/Electron).

   PERCEPÇÃO (probe): acha a caixa mais próxima (a até WARP.maxDist da face), mede ALTURA (topo - pés), a normal da face e o intervalo lateral da caixa. Altura 0,5–1,35 m = cobertura BAIXA (agacha atrás, mira por cima);
   acima de 1,35 m (ou sem altura) = ALTA (em pé, costas na parede). Mais baixa que 0,5 m não cobre. Distância até a face acima do WARP.maxDist de Interactions = 'too-far' (não teleporta).
   BORDAS: distância (m) do ponto de cobertura até cada ponta da caixa na lateral esquerda/direita (t = esquerda de quem olha a cobertura); `corner` quando a ponta está a <= CORNER m.
   MOVIMENTO: desliza ao longo da face (passo fixo <= 1/120 s, mesma trajetória a 30/60/144 fps), preso à faixa [lmin+MARGIN, lmax-MARGIN] (atrás da cobertura); mirando, pode "espiar" PEEK m além da margem; a distância à face
   é mantida em BODY_R+SKIN (corpo, não a cápsula de locomoção); cada passo validado por freeAt (CharTraversal) — nunca penetra.
   IK: ikMask({aim, armed, twoHand, oneHand}) -> quais mãos podem ir à superfície: mirando com arma, a mão da arma (e as duas, se for arma de duas mãos) ficam LIVRES do IK de cobertura (a mira vence);
   mão livre/desarmado: baixa -> na superfície do topo; alta -> na parede à altura do ombro. Peso pelo alcance do braço (ombro mais baixo agachado).
   Dono do root: claim('cover') — um por quadro. Saídas: tecla de novo, afastar-se da parede, Espaço (vira vault/mantle se der), morte/carro/atordoado/interação. */
'use strict';
(function (scope) {
  const CC = () => scope.CharCollide || (typeof require === 'function' ? require('./char-collide.js') : null);
  const TV = () => scope.CharTraversal || (typeof require === 'function' ? require('./char-traversal.js') : null);
  const ia = scope.Interactions || (typeof require === 'function' ? (() => { try { return require('./interactions.js'); } catch (e) { return null; } })() : null);
  const WARP = ia && ia.CFG && ia.CFG.WARP ? ia.CFG.WARP : { maxDist: 0.6, maxAngle: 1.0, speed: 1.3, turn: 4.5, minDur: 0.22 };
  const BODY = ia && ia.CFG && ia.CFG.BODY ? ia.CFG.BODY : { shoulderH: 1.48, halfW: 0.2, L1: 0.257, L2: 0.281, standH: 1.05, radius: 0.28 };
  const CFG = {
    LOW_MIN: 0.5, LOW_MAX: 1.35, BOT_MAX: 0.6, MARGIN: 0.2, PEEK: 0.45, CORNER: 0.5, SKIN: 0.05, BODY_R: BODY.radius, SUB: 1 / 120,
    SPEED: { low: 2.0, high: 2.4, aim: 1.0 }, SHOULDER: { crouch: 0.95, stand: BODY.shoulderH }, HEAD: { crouch: 1.05, stand: 1.8 }, HAND_SIDE: 0.2, HAND_IN: 0.1, HAND_WALL_H: 1.3,
    EXIT_AWAY: 0.6, EXIT_T: 0.25, REACH_OK: 0.97, REACH_OUT: 1.06, WARP, BODY
  };
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const boxTop = (k, g) => k.h === undefined ? Infinity : k.y0 !== undefined ? k.h : g + k.h, boxBot = k => k.y0 !== undefined ? k.y0 : -Infinity, EMPTY = [];

  /* ---------------------------------------------------------------- percepção */
  function probe(world, b, opt) {
    opt = opt || {}; const C = CC(), T = TV(), R = b.r || C.CFG.RADIUS, g0 = world.ground(b.x, b.z), reach = (opt.maxDist !== undefined ? opt.maxDist : WARP.maxDist) + CFG.BODY_R + CFG.SKIN + 0.4;
    let best = null; const seen = new Set();
    for (const [px, pz] of [[b.x, b.z], [b.x + reach, b.z], [b.x - reach, b.z], [b.x, b.z + reach], [b.x, b.z - reach]]) for (const k of (world.boxes ? world.boxes(px, pz) || EMPTY : EMPTY)) {
      if (seen.has(k)) continue; seen.add(k);
      const top = boxTop(k, g0), h = top - b.y; if (h < CFG.LOW_MIN) continue; if (boxBot(k) > b.y + CFG.BOT_MAX) continue;
      const dx = b.x < k.x0 ? k.x0 - b.x : b.x > k.x1 ? b.x - k.x1 : 0, dz = b.z < k.z0 ? k.z0 - b.z : b.z > k.z1 ? b.z - k.z1 : 0; if (dx === 0 && dz === 0) continue;
      const d = Math.hypot(dx, dz); if (d > reach) continue; if (!best || d < best.d) best = { k, d, dx, dz, top, h };
    }
    if (!best) return { ok: false, reason: 'none' };
    const { k, top, h } = best, n = best.dx > best.dz ? [b.x < k.x0 ? -1 : 1, 0] : [0, b.z < k.z0 ? -1 : 1], t = [-n[1], n[0]];
    const faceDot = n[0] === 0 && n[1] === 0 ? 0 : (n[0] > 0 ? k.x1 * n[0] : n[0] < 0 ? k.x0 * n[0] : n[1] > 0 ? k.z1 * n[1] : k.z0 * n[1]);
    const cs = [[k.x0, k.z0], [k.x0, k.z1], [k.x1, k.z0], [k.x1, k.z1]].map(p => p[0] * t[0] + p[1] * t[1]), lmin = Math.min(...cs), lmax = Math.max(...cs);
    const res = { ok: false, reason: '', box: k, top, h, n, t, faceDot, lmin, lmax, kind: h <= CFG.LOW_MAX ? 'low' : 'high' }; res.stance = res.kind === 'low' ? 'crouch' : 'stand';
    if (lmax - lmin < 2 * CFG.MARGIN + 0.2) { res.reason = 'narrow'; return res; }
    const lat = clamp(b.x * t[0] + b.z * t[1], lmin + CFG.MARGIN, lmax - CFG.MARGIN), off = faceDot + CFG.BODY_R + CFG.SKIN;
    res.lat = lat; res.point = { x: t[0] * lat + n[0] * off, z: t[1] * lat + n[1] * off, y: b.y }; res.warpDist = Math.hypot(res.point.x - b.x, res.point.z - b.z);
    if (res.warpDist > (opt.maxDist !== undefined ? opt.maxDist : WARP.maxDist)) { res.reason = 'too-far'; return res; }
    for (let s = 0; s <= 1.0001; s += 0.1) if (!T.freeAt(world, b.x + (res.point.x - b.x) * s, b.y, b.z + (res.point.z - b.z) * s, CFG.BODY_R)) { res.reason = 'blocked'; return res; }
    res.edgeL = lmax - lat; res.edgeR = lat - lmin; res.corner = Math.min(res.edgeL, res.edgeR) <= CFG.CORNER; res.headY = b.y + CFG.HEAD[res.stance]; res.yaw = Math.atan2(-n[0], -n[1]);
    res.ok = true; return res;
  }

  /* ---------------------------------------------------------------- estado de cobertura */
  function enter(world, b, pr, opt) {
    opt = opt || {}; const cs = { plan: pr, box: pr.box, top: pr.top, kind: pr.kind, stance: pr.stance, n: pr.n, t: pr.t, faceDot: pr.faceDot, lmin: pr.lmin, lmax: pr.lmax, lat: b.x * pr.t[0] + b.z * pr.t[1], off: (b.x * pr.n[0] + b.z * pr.n[1]) - pr.faceDot,
      pos: [b.x, b.y, b.z], state: 'run', reason: '', t0: 0, away: 0, peeking: false, aim: false, moved: 0, ticks: 0, events: [], cleaned: false, world, body: b, interrupt: opt.interrupt || null, y: b.y, vy: 0, edgeL: pr.edgeL, edgeR: pr.edgeR, headY: pr.headY, yaw: pr.yaw, maxStepSpeed: 0 };
    const ev = (type, extra) => cs.events.push(Object.assign({ type, t: cs.t0 }, extra || {})); ev('enter', { kind: cs.kind, h: pr.h });
    cs.target = (lat, off) => [cs.t[0] * lat + cs.n[0] * (cs.faceDot + off), cs.y, cs.t[1] * lat + cs.n[1] * (cs.faceDot + off)];
    /* input: { along (+ = esquerda de quem olha a cobertura), away (+ = afastando da parede), aim, exit }; rt opcional (ordem do frame) */
    cs.advance = function (dt, input, rt) {
      if (cs.state !== 'run') return cs; input = input || {}; const C = CC(), T = TV(), n = Math.min(60, Math.max(1, Math.ceil(dt / CFG.SUB - 1e-9))), h = dt / n;
      if (rt) rt.enter('planner');
      cs.aim = !!input.aim;
      const speed = cs.aim ? CFG.SPEED.aim : cs.kind === 'low' ? CFG.SPEED.low : CFG.SPEED.high, tgtOff = CFG.BODY_R + CFG.SKIN, along = clamp(input.along || 0, -1, 1);
      const hard = cs.interrupt && cs.interrupt(); if (hard) { cs.exit(hard); return cs; }
      if (input.exit) { cs.exit('toggle'); return cs; }
      if ((input.away || 0) > CFG.EXIT_AWAY) { cs.away += dt; if (cs.away >= CFG.EXIT_T) { cs.exit('away'); return cs; } } else cs.away = Math.max(0, cs.away - dt);
      const lo = cs.lmin + CFG.MARGIN - (cs.aim ? CFG.PEEK : 0), hi = cs.lmax - CFG.MARGIN + (cs.aim ? CFG.PEEK : 0);
      if (rt) rt.enter('motor');
      for (let k = 0; k < n; k++) {
        cs.ticks++; const lat0 = cs.lat, off0 = cs.off;
        let lat = cs.lat + along * speed * h;                                              // dentro de [lo,hi] anda livre; fora (espiada que acabou) volta na mesma velocidade, sem estalo
        if (lat > hi) lat = cs.lat > hi ? Math.max(hi, cs.lat - speed * h) : hi; else if (lat < lo) lat = cs.lat < lo ? Math.min(lo, cs.lat + speed * h) : lo;
        let off = cs.off + clamp(tgtOff - cs.off, -CFG.WARP.speed * h, CFG.WARP.speed * h);
        if (!(lat >= cs.lmin - 1 && lat <= cs.lmax + 1)) lat = lat0;
        // validação: o corpo cabe no passo? senão não anda (nunca penetra)
        const p = cs.target(lat, off); if (!T.freeAt(world, p[0], cs.y, p[2], CFG.BODY_R)) { lat = lat0; if (!T.freeAt(world, cs.target(lat, off)[0], cs.y, cs.target(lat, off)[2], CFG.BODY_R)) off = off0; }
        cs.moved += Math.abs(lat - lat0); cs.maxStepSpeed = Math.max(cs.maxStepSpeed, Math.hypot(lat - lat0, off - off0) / h); cs.lat = lat; cs.off = off; cs.t0 += h;
      }
      const q = cs.target(cs.lat, cs.off); cs.pos = [q[0], cs.y, q[2]]; cs.edgeL = cs.lmax - cs.lat; cs.edgeR = cs.lat - cs.lmin; cs.peeking = cs.aim && (cs.lat > cs.lmax - CFG.MARGIN + 1e-6 || cs.lat < cs.lmin + CFG.MARGIN - 1e-6);
      // a caixa continua ali? (destruída/removida): sai
      if (world.boxes) { let still = false; for (const bx of world.boxes(cs.pos[0], cs.pos[2]) || EMPTY) if (bx === cs.box) { still = true; break; } if (!still) { cs.exit('lost'); return cs; } }
      if (rt) rt.enter('physics');
      return cs;
    };
    cs.exit = function (why) { if (cs.state !== 'run') return cs; cs.state = 'exited'; cs.reason = why || 'exit'; cs.cleanup(); ev('exit', { why: cs.reason }); return cs; };
    cs.cleanup = function () { if (cs.cleaned) return; cs.cleaned = true; if (opt.onCleanup) opt.onCleanup(cs); };
    cs.apply = function (bb) { bb = bb || b; bb.x = cs.pos[0]; bb.z = cs.pos[2]; return bb; };
    /* máscara de IK respeitando mira e arma (função pura) */
    cs.ikMask = function (ctx) { return ikMask(cs, ctx); };
    return cs;
  }

  /* ---------------------------------------------------------------- IK de cobertura */
  function handTarget(cs, side) {                                              // side +1 = esquerda
    const lt = clamp(cs.lat + side * CFG.HAND_SIDE, cs.lmin + 0.03, cs.lmax - 0.03);
    if (cs.kind === 'low') return [cs.t[0] * lt + cs.n[0] * (cs.faceDot - CFG.HAND_IN), cs.top, cs.t[1] * lt + cs.n[1] * (cs.faceDot - CFG.HAND_IN)];
    return [cs.t[0] * lt + cs.n[0] * cs.faceDot, cs.y + CFG.HAND_WALL_H, cs.t[1] * lt + cs.n[1] * cs.faceDot];
  }
  function handWeight(cs, side, target) {
    const sh = [cs.pos[0] + cs.t[0] * side * BODY.halfW, cs.y + CFG.SHOULDER[cs.stance], cs.pos[2] + cs.t[1] * side * BODY.halfW], L = BODY.L1 + BODY.L2;
    const dist = Math.hypot(sh[0] - target[0], sh[1] - target[1], sh[2] - target[2]), r = dist / L;
    return { w: r <= CFG.REACH_OK ? 1 : r >= CFG.REACH_OUT ? 0 : 1 - (r - CFG.REACH_OK) / (CFG.REACH_OUT - CFG.REACH_OK), dist, err: Math.max(0, dist - L) };
  }
  /* ctx: { aim, armed, twoHand, oneHand } -> { lhand:{pos,weight,err}|null, rhand:..., spine:bool, reason } — null = a mão NÃO recebe IK de cobertura (arma/mira vence) */
  function ikMask(cs, ctx) {
    ctx = ctx || {}; const out = { lhand: null, rhand: null, spine: !ctx.armed, look: true, reason: '' };
    const busy = { lhand: !!(ctx.armed && ctx.aim && (ctx.twoHand || ctx.lhand)), rhand: !!(ctx.armed && ctx.aim) };
    if (ctx.armed && ctx.aim) out.reason = ctx.twoHand ? 'aim-two-hand' : 'aim-one-hand'; else if (ctx.armed) out.reason = 'armed-rest';
    // arma de repouso (sem mirar) em cobertura alta/baixa: mão da arma continua com ela (rhand ocupada); a outra pode apoiar
    if (ctx.armed && !ctx.aim) busy.rhand = true; if (ctx.armed && !ctx.aim && ctx.twoHand) busy.lhand = true;
    for (const [ch, s] of [['lhand', 1], ['rhand', -1]]) {
      if (busy[ch]) continue; const tg = handTarget(cs, s), hw = handWeight(cs, s, tg); out[ch] = { pos: tg, weight: hw.w, err: hw.err, dist: hw.dist };
    }
    return out;
  }

  /* ---------------------------------------------------------------- cola com o jogo */
  const G = { cs: null, want: 0, exitReq: false, last: null, entered: 0, exited: 0, lastReason: '', cd: 0 };
  const inGame = () => typeof window !== 'undefined' && !window.NEON_EDITOR && typeof player !== 'undefined' && typeof THREE !== 'undefined' && typeof CharCollide !== 'undefined';
  if (typeof window !== 'undefined' && !window.NEON_EDITOR) addEventListener('keydown', e => { if (e.code === 'KeyC' && !e.repeat && !(typeof player !== 'undefined' && player.car)) G.want = 1; }, true);
  const hardCause = () => {
    if (player.dead) return 'dead'; if (player.car) return 'car'; if (player.trans) return 'trans'; if (player.stun > 0) return 'stun'; if (player.grabbedBy) return 'hurt';
    if (typeof Interactions !== 'undefined' && Interactions.game && Interactions.game.session) return 'interaction'; return null;
  };
  G.cleanup = function () {
    const a = player.actor; if (a && a._hik && typeof NeonHandIK !== 'undefined') for (const c of ['lhand', 'rhand']) if (a._hik[c] && a._hik[c].prio === 6 && a._hik[c].active) NeonHandIK.clear(a, c, 0.1);
    if (player.ia && player.ia._cover) player.ia = null; player.coverState = null;
  };
  G.active = () => !!G.cs;
  /* saída pedida de fora (travessia, teste): encerra já, sem esperar o próximo quadro de cobertura (a travessia toma o quadro e a cobertura velha reaplicaria a posição depois) */
  G.exit = r => { const cs = G.cs; if (!cs) return; cs.exit(r || 'external'); if (cs.state === 'run') return; G.cleanup(); G.cd = r === 'traversal' ? 0 : 0.3; G.exited++; G.lastReason = cs.reason; G.cs = null; };
  /* uma chamada em updateFootBody (update.js), depois da travessia. Devolve true se cuidou do quadro inteiro. */
  G.frame = function (dt, I, rt) {
    if (!inGame()) return false; G.cd = Math.max(0, G.cd - dt);
    if (!G.cs) {
      if (!G.want) return false; G.want = 0; if (G.cd > 0 || hardCause() || !CharCollide.groundedNow(CharCollide.gameWorld, player)) return false;
      const pr = probe(CharCollide.gameWorld, { x: player.x, y: player.y, z: player.z, r: CharCollide.CFG.RADIUS }); G.last = pr;
      if (!pr.ok) { G.lastReason = pr.reason; if (typeof toast === 'function') toast(pr.reason === 'too-far' ? 'Chegue mais perto da cobertura' : 'Sem cobertura aqui', 900); return false; }
      G.cs = enter(CharCollide.gameWorld, player, pr, { interrupt: hardCause, onCleanup: G.cleanup }); G.entered++; player.vx = player.vz = 0; player.mv = 0; if (typeof toast === 'function') toast(pr.kind === 'low' ? 'Cobertura baixa' : 'Cobertura', 700);
    }
    const cs = G.cs, A = typeof weapons !== 'undefined' && weapons.selected >= 0 ? (typeof wAnim === 'function' ? wAnim(weapons.items[weapons.selected]) : null) : null, aim = typeof weaponAim === 'function' && !!weaponAim() && !!A;
    const jump = typeof CharTraversal !== 'undefined' && CharTraversal.game.want > 0;                       // Espaço: o travessia assume (vault por cima da cobertura) ou vira pulo
    const inp = { along: I && I.mag > 0.05 ? (I.dx * cs.t[0] + I.dz * cs.t[1]) * Math.min(1, I.mag) : 0, away: I && I.mag > 0.05 ? (I.dx * cs.n[0] + I.dz * cs.n[1]) * Math.min(1, I.mag) : 0, aim, exit: G.want === 1 || jump };
    G.want = 0; rt.claim('cover', 'Animated', { dt, pos: [player.x, player.y, player.z], phase: cs.kind });   // dono do root neste quadro (mesmo no quadro da saída: o próximo já é locomoção)
    cs.y = player.y; cs.advance(dt, inp, rt); cs.apply(player);
    { const v = CharCollide.vertical(CharCollide.gameWorld, player, dt, {}); if (v.landed && typeof Balance !== 'undefined' && v.landVy <= -10) Balance.playerLand(v.landVy); }
    player.vx = player.vz = 0; player.mv = Math.abs(inp.along) * (aim ? CFG.SPEED.aim : cs.kind === 'low' ? CFG.SPEED.low : CFG.SPEED.high);
    const a = player.actor;
    const left = cs.state !== 'run';
    if (left) { G.cleanup(); G.cd = jump ? 0 : 0.3; G.exited++; G.lastReason = cs.reason; G.cs = null; if (typeof toast === 'function' && cs.reason !== 'toggle' && cs.reason !== 'traversal') toast('Saiu da cobertura', 600); if (typeof updatePlayerActor === 'function') updatePlayerActor(dt, 0, true, player.y, 0); return true; }
    player.h = typeof Locomotion !== 'undefined' ? Locomotion.turnTo(player.h, aim ? cam.a : cs.yaw, aim ? 18 : 10, dt) : cs.yaw; player.lean = player.pitchLean = 0;
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
    player.coverState = { kind: cs.kind, stance: cs.stance, n: cs.n, edgeL: cs.edgeL, edgeR: cs.edgeR, peeking: cs.peeking, headY: player.y + CFG.HEAD[cs.stance] };
    if (!aim && cs.kind === 'low') { const ia2 = player.ia || (player.ia = {}); ia2._cover = true; ia2.clip = typeof findClip === 'function' && findClip(Math.abs(inp.along) > 0.2 ? 'guncrouchfwd' : 'weapon_crouch') ? (Math.abs(inp.along) > 0.2 ? 'guncrouchfwd' : 'weapon_crouch') : 'IDLE_stance'; ia2.loop = true; ia2.noFoot = false; ia2.fit = false; ia2.gait = false; ia2.lookYaw = undefined; ia2.lookPitch = undefined; }
    else if (player.ia && player.ia._cover) player.ia = null;
    if (a && typeof NeonHandIK !== 'undefined') {
      const m = cs.ikMask({ aim, armed: !!A, twoHand: !!(A && A.twoHand), lhand: !!(A && A.lhand) });
      for (const ch of ['lhand', 'rhand']) { const e = m[ch]; if (e && e.weight > 0.01) NeonHandIK.set(a, ch, { pos: e.pos, weight: e.weight, fade: 0.1, prio: 6 }); else if (a._hik && a._hik[ch] && a._hik[ch].prio === 6) NeonHandIK.clear(a, ch, 0.1); }
    }
    if (typeof CharTrace !== 'undefined') CharTrace.note('player', { pos: [player.x, player.y, player.z], resolvedVelocity: [0, 0, 0], locomotionState: 'cover', extra: { cover: { kind: cs.kind, stance: cs.stance, edgeL: +cs.edgeL.toFixed(2), edgeR: +cs.edgeR.toFixed(2), peeking: cs.peeking } } });
    if (typeof updatePlayerActor === 'function') updatePlayerActor(dt, player.mv, true, player.y, 0);
    return true;
  };

  const api = { CFG, WARP, probe, enter, ikMask, handTarget, handWeight, game: G };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.CharCover = api;
})(typeof window !== 'undefined' ? window : globalThis);
