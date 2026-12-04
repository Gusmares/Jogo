/* NEON COAST — Character Dynamics V2, pacote P7: VAULT / MANTLE (CharTraversal) — obstáculos baixos (pular por cima) e altos (subir).
   Plano: character_dynamics_v2_lab.html, seção 10 ("Vault / mantle: detectar borda, altura, superfície e volume livre; validar caminho da cápsula e targets de mãos/pés; abortar de forma segura")
   e seção 7 (IK de mão no alvo real, alvo impossível libera, warp limitado, nunca teleportar nem atravessar geometria).
   Núcleo PURO (sem THREE/DOM; `require` em Node: tools/test-char-traversal.js, `npm run test:char-traversal`) + cola com o jogo em CharTraversal.game (só no navegador/Electron).

   PERCEPÇÃO (probe) — usa o MESMO mundo do CharCollide (caixas AABB com altura, terreno, círculos de carros/personagens):
     1) sonda à frente na direção do movimento e acha a caixa-obstáculo (topo acima do degrau caminhável STEP_UP e abaixo do teto que dá para escalar, base perto do chão);
     2) mede ALTURA (topo - pés), ESPESSURA (profundidade da caixa na direção da travessia), largura lateral e a normal da face;
     3) VAULT (altura <= VAULT_MAX e espessura <= VAULT_DEPTH): exige volume livre por cima do topo ao longo de todo o caminho, pouso livre do outro lado (cápsula inteira) e queda <= DROP_MAX;
        MANTLE (altura <= MANTLE_MAX e topo com >= MIN_TOP de profundidade): exige a cápsula livre em cima do obstáculo (espaço para a cabeça) e o ponto de pendurar livre;
     4) alinhamento por WARP LIMITADO (mesmos limites de Interactions.CFG.WARP: distância, ângulo e velocidade); fora do limite = não começa (reason 'too-far' / 'oblique');
     5) alvos de IK: mãos NA SUPERFÍCIE do topo (peso por alcance do braço: 1 até 0,97·alcance, cai a 0 em 1,06·alcance = alvo impossível libera, como em Interactions) e pés NA FACE do obstáculo.
   EXECUÇÃO (start/advance): fases warp > jump > cross|pull > (drop | stand), passo fixo de no máximo 1/120 s (mesma trajetória a 30/60/144 fps). A cada tick o corpo (raio de corpo BODY_R = 0,28) é
   validado contra a geometria (freeAt); qualquer invalidez, interrupção (Interactions.CFG.HARD: tiro, queda, morte, carro...), obstáculo novo no caminho ou timeout = ABORT seguro: o corpo fica onde está,
   é despenetrado e cai por gravidade; cleanup() idempotente (alvos de IK, dono do root).
   Dono do root: claim('traversal') no CharacterRuntime/CharTrace — um por quadro.

   API: probe(world, b, dir, opt?) -> plan | { ok:false, reason }     start(world, b, plan, opt?) -> run { phase, t, state, root, ik(), advance(dt, rt?), abort(reason), cleanup() }
        freeAt(world, x, y, z, R?)  /  CFG */
'use strict';
(function (scope) {
  const CC = () => scope.CharCollide || (typeof require === 'function' ? require('./char-collide.js') : null);
  const IAN = () => scope.Interactions || (typeof require === 'function' ? (() => { try { return require('./interactions.js'); } catch (e) { return null; } })() : null);
  const ia = IAN(), WARP = ia && ia.CFG && ia.CFG.WARP ? ia.CFG.WARP : { maxDist: 0.6, maxAngle: 1.0, speed: 1.3, turn: 4.5, minDur: 0.22 };
  const HARD = ia && ia.CFG && ia.CFG.HARD ? ia.CFG.HARD : ['push', 'shot', 'fall', 'hurt', 'dead', 'car', 'stun', 'trans'];
  const BODY = ia && ia.CFG && ia.CFG.BODY ? ia.CFG.BODY : { shoulderH: 1.48, halfW: 0.2, L1: 0.257, L2: 0.281, standH: 1.05, radius: 0.28 };
  const CFG = {
    VAULT_MAX: 1.25, MANTLE_MAX: 2.2, VAULT_DEPTH: 1.2, MIN_TOP: 0.5, DROP_MAX: 1.6,
    REACH: 0.9,                          // a face precisa estar a até REACH da borda da cápsula
    BODY_R: BODY.radius, SKIN: 0.05, LAND_PAD: 0.12, HANG: 1.15, MAX_SPEED: 8.5, ANGLE: 1.1, MIN_LAT: 0.5, BOT_MAX: 0.6,
    DUR: { jump: 0.7, cross: 0.34, pull: 0.72, stand: 0.18, warpMin: WARP.minDur }, TIMEOUT: 4, SUB: 1 / 120,
    LEAN: 0.25, HAND_IN: 0.08, HAND_SIDE: 0.2, REACH_OK: 0.97, REACH_OUT: 1.06, WARP, HARD, BODY
  };
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x, smooth = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const boxTop = (k, g) => k.h === undefined ? Infinity : k.y0 !== undefined ? k.h : g + k.h, boxBot = k => k.y0 !== undefined ? k.y0 : -Infinity;
  const EMPTY = [];

  /* a cápsula (raio R, altura HEIGHT) com os pés em y cabe em (x,z)? Mesma regra de bloqueio do CharCollide (topo > pés+STEP_UP e base < pés+HEIGHT), círculos e água funda */
  function freeAt(world, x, y, z, R) {
    const C = CC(); R = R === undefined ? CFG.BODY_R : R; const g = world.ground(x, z), bx = world.boxes ? world.boxes(x, z) || EMPTY : EMPTY, rr = R - 1e-4;
    if (world.solid && world.solid(x, z)) return false;
    for (const k of bx) { if (!C.blocks(k, y, g)) continue; const cx = clamp(x, k.x0, k.x1), cz = clamp(z, k.z0, k.z1), ex = x - cx, ez = z - cz; if (ex * ex + ez * ez < rr * rr) return false; }
    if (world.circles) { const out = []; world.circles(x, z, R, out); for (const c of out) if (Math.hypot(x - c.x, z - c.z) < R + c.r - 1e-4) return false; }
    return true;
  }
  /* entrada do raio (px,pz)+s·(dx,dz) no retângulo da caixa: { sIn, sOut, nx, nz } (normal da FACE de entrada, para fora do obstáculo) ou null (começa dentro / não cruza) */
  function rectRay(px, pz, dx, dz, k) {
    let tmin = -Infinity, tmax = Infinity, nx = 0, nz = 0;
    if (Math.abs(dx) < 1e-9) { if (px < k.x0 || px > k.x1) return null; } else { let t1 = (k.x0 - px) / dx, t2 = (k.x1 - px) / dx, s = -1; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; s = 1; } if (t1 > tmin) { tmin = t1; nx = s; nz = 0; } if (t2 < tmax) tmax = t2; }
    if (Math.abs(dz) < 1e-9) { if (pz < k.z0 || pz > k.z1) return null; } else { let t1 = (k.z0 - pz) / dz, t2 = (k.z1 - pz) / dz, s = -1; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; s = 1; } if (t1 > tmin) { tmin = t1; nx = 0; nz = s; } if (t2 < tmax) tmax = t2; }
    if (tmin > tmax || tmax < 0 || tmin < 0 || (nx === 0 && nz === 0)) return null;
    return { sIn: tmin, sOut: tmax, nx, nz };
  }

  /* ---------------------------------------------------------------- percepção */
  function probe(world, b, dir, opt) {
    opt = opt || {}; const C = CC(), R = b.r || C.CFG.RADIUS, dl = Math.hypot(dir.x, dir.z); if (dl < 1e-6) return { ok: false, reason: 'no-dir' };
    const d = { x: dir.x / dl, z: dir.z / dl }, g0 = world.ground(b.x, b.z), cand = [], seen = new Set();
    for (const [px, pz] of [[b.x, b.z], [b.x + d.x * (R + CFG.REACH * 0.5), b.z + d.z * (R + CFG.REACH * 0.5)], [b.x + d.x * (R + CFG.REACH), b.z + d.z * (R + CFG.REACH)]]) for (const k of (world.boxes ? world.boxes(px, pz) || EMPTY : EMPTY)) if (!seen.has(k)) { seen.add(k); cand.push(k); }
    let best = null, sawWall = false;
    for (const k of cand) {
      const top = boxTop(k, g0); if (top === Infinity) { continue; }
      const h = top - b.y; if (h <= C.CFG.STEP_UP + 1e-4) continue;                         // caminhável (degrau), não é obstáculo
      if (boxBot(k) > b.y + CFG.BOT_MAX) continue;                                          // viga/passarela por cima: não é obstáculo de chão
      const ray = rectRay(b.x, b.z, d.x, d.z, k); if (!ray) continue;
      if (ray.sIn - R > CFG.REACH) continue;                                                // longe demais
      if (h > CFG.MANTLE_MAX + 1e-6) { sawWall = true; continue; }
      if (!best || ray.sIn < best.ray.sIn) best = { k, top, h, ray };
    }
    if (!best) return { ok: false, reason: sawWall ? 'too-high' : 'none' };
    const { k, top, h, ray } = best, n = [ray.nx, ray.nz], t = [-n[1], n[0]], c = [-n[0], -n[1]];
    const thickness = Math.abs(n[0]) > 0.5 ? k.x1 - k.x0 : k.z1 - k.z0;
    const face = [b.x + d.x * ray.sIn, b.z + d.z * ray.sIn], faceDot = face[0] * n[0] + face[1] * n[1];
    const corners = [[k.x0, k.z0], [k.x0, k.z1], [k.x1, k.z0], [k.x1, k.z1]].map(p => p[0] * t[0] + p[1] * t[1]), lmin = Math.min(...corners), lmax = Math.max(...corners);
    const res = { ok: false, reason: '', box: k, top, h, thickness, n, c, t, faceDot, lmin, lmax, ray };
    if (lmax - lmin < CFG.MIN_LAT) { res.reason = 'narrow'; return res; }
    const ang = Math.acos(clamp(d.x * c[0] + d.z * c[1], -1, 1)); res.angle = ang; if (ang > CFG.ANGLE) { res.reason = 'oblique'; return res; }
    const lat = clamp(b.x * t[0] + b.z * t[1], lmin + 0.2, lmax - 0.2), at = (a, y) => ({ x: t[0] * lat + n[0] * a, z: t[1] * lat + n[1] * a, y });
    const kind = h <= CFG.VAULT_MAX + 1e-6 && thickness <= CFG.VAULT_DEPTH + 1e-6 ? 'vault' : thickness >= CFG.MIN_TOP - 1e-6 ? 'mantle' : null; res.kind = kind;
    if (!kind) { res.reason = 'too-thin'; return res; }
    const launch = at(faceDot + R + CFG.SKIN, b.y), hang = at(faceDot + CFG.BODY_R + CFG.SKIN, b.y); Object.assign(res, { lat, launch, hang });
    const warpDist = Math.hypot(launch.x - b.x, launch.z - b.z); res.warpDist = warpDist;
    if (warpDist > WARP.maxDist) { res.reason = 'too-far'; return res; }
    // espaço livre: caminho do corpo até o ponto de partida (cápsula cheia) e ponto de pendurar (corpo)
    // o caminho usa o raio do corpo (quem sai de uma cobertura já está a BODY_R da face, dentro do raio da cápsula); a cápsula cheia só precisa caber no ponto de partida
    for (let s = 0; s <= 1.0001; s += 0.1) { const x = b.x + (launch.x - b.x) * s, z = b.z + (launch.z - b.z) * s; if (!freeAt(world, x, b.y, z, s >= 0.999 ? R : CFG.BODY_R)) { res.reason = 'blocked-approach'; return res; } }
    if (!freeAt(world, hang.x, hang.y, hang.z, CFG.BODY_R)) { res.reason = 'blocked-hang'; return res; }
    // vault: volume livre por cima do topo (pés no topo) e pouso; mantle: cápsula livre em cima
    const steps = 12;
    if (kind === 'vault') {
      const land = at(faceDot - thickness - (R + CFG.LAND_PAD), 0); land.y = C.support(world, land.x, land.z, top); res.land = land; res.drop = top - land.y;
      if (res.drop > CFG.DROP_MAX) { res.reason = 'drop-too-high'; return res; }
      if (res.drop < -C.CFG.STEP_UP) { res.reason = 'landing-too-high'; return res; }
      for (let s = 0; s <= steps; s++) { const A = (CFG.BODY_R + CFG.SKIN) + (-thickness - (R + CFG.LAND_PAD) - (CFG.BODY_R + CFG.SKIN)) * s / steps, p = at(faceDot + A, top); if (!freeAt(world, p.x, top, p.z, CFG.BODY_R)) { res.reason = 'blocked-over'; return res; } }
      if (!freeAt(world, land.x, land.y, land.z, R)) { res.reason = 'blocked-landing'; return res; }
      res.end = land;
    } else {
      const inset = Math.min(thickness * 0.5, 0.45), end = at(faceDot - inset, top); res.end = end;
      for (let s = 0; s <= steps; s++) { const A = (CFG.BODY_R + CFG.SKIN) + (-inset - (CFG.BODY_R + CFG.SKIN)) * s / steps, p = at(faceDot + A, top); if (!freeAt(world, p.x, top, p.z, CFG.BODY_R)) { res.reason = 'blocked-top'; return res; } }
    }
    // alvos de IK: mãos na superfície do topo (um pouco para dentro da borda) e pés na face
    const side = Math.min(CFG.HAND_SIDE, Math.max(0.05, (lmax - lmin) / 2 - 0.05)), hin = Math.min(CFG.HAND_IN, thickness / 2);
    const hp = s => { const lt = clamp(lat + s * side, lmin + 0.03, lmax - 0.03); return [t[0] * lt + n[0] * (faceDot - hin), top, t[1] * lt + n[1] * (faceDot - hin)]; };
    res.hands = { lhand: hp(1), rhand: hp(-1) };
    const fp = (s, y) => { const lt = clamp(lat + s * 0.15, lmin + 0.03, lmax - 0.03); return [t[0] * lt + n[0] * faceDot, y, t[1] * lt + n[1] * faceDot]; };
    res.feetAt = y => { const fy = Math.min(y + 0.12, top - 0.05); return { lfoot: fp(1, fy), rfoot: fp(-1, fy) }; };   // pés na face, nunca acima do topo
    res.ok = true; res.reason = ''; res.yaw = Math.atan2(c[0], c[1]); return res;
  }

  /* peso de uma mão: 1 até 0,97·alcance a partir do ombro, cai a 0 em 1,06·alcance (alvo impossível libera). Devolve { w, dist, err } (err = o quanto a mão fica longe do alvo: max(0, dist - alcance)) */
  function handWeight(root, side, target, plan, lean) {
    /* lean (m): a coluna assistida do hand-ik.js (spine1/spine, até ~0,5 rad) leva o ombro para frente e para baixo (0,5·lean) em direção ao alvo */
    lean = lean || 0; const t = plan.t, c = plan.c, sh = [root[0] + t[0] * side * BODY.halfW + c[0] * lean, root[1] + BODY.shoulderH - lean * 0.5, root[2] + t[1] * side * BODY.halfW + c[1] * lean], L = BODY.L1 + BODY.L2;
    const dist = Math.hypot(sh[0] - target[0], sh[1] - target[1], sh[2] - target[2]), r = dist / L;
    return { w: r <= CFG.REACH_OK ? 1 : r >= CFG.REACH_OUT ? 0 : 1 - (r - CFG.REACH_OK) / (CFG.REACH_OUT - CFG.REACH_OK), dist, err: Math.max(0, dist - L) };
  }

  /* ---------------------------------------------------------------- execução */
  function start(world, b, plan, opt) {
    opt = opt || {}; const C = CC(), at = (a, y) => [plan.t[0] * plan.lat + plan.n[0] * a, y, plan.t[1] * plan.lat + plan.n[1] * a];
    const warpDur = Math.max(CFG.DUR.warpMin, plan.warpDist / WARP.speed), top = plan.top, y0 = b.y, vault = plan.kind === 'vault';
    const hangA = plan.faceDot + CFG.BODY_R + CFG.SKIN, launchA = plan.faceDot + (b.r || C.CFG.RADIUS) + CFG.SKIN, yHang = vault ? y0 : Math.max(y0, top - CFG.HANG);
    const start = [b.x, b.y, b.z], launch = [plan.launch.x, y0, plan.launch.z], hang = [plan.hang.x, 0, plan.hang.z], end = plan.end;
    const crossDur = vault ? clamp((plan.thickness + (CFG.BODY_R + CFG.SKIN) + (b.r || C.CFG.RADIUS) + CFG.LAND_PAD) / 3.0, 0.25, 0.5) : CFG.DUR.pull;
    const run = {
      plan, kind: plan.kind, phase: 'warp', t: 0, pt: 0, state: 'run', reason: '', root: [b.x, b.y, b.z], vy: 0, yaw: b.h, ticks: 0, maxStep: 0, maxWarp: 0, warpSpeedMax: 0, events: [], cleaned: false, landVy: 0, world, body: b,
      weights: { lhand: 0, rhand: 0 }, handErr: { lhand: 0, rhand: 0 }, samples: [], total: 0, phases: [], interrupt: opt.interrupt || null, aborted: null
    };
    const ev = (type, extra) => { run.events.push(Object.assign({ type, phase: run.phase, t: run.total, kind: run.kind }, extra || {})); };
    ev('start', { top, h: plan.h, thickness: plan.thickness });
    const setPhase = p => { run.phase = p; run.pt = 0; run.phases.push(p); ev('phase', { to: p }); }; run.phases.push('warp');
    /* alvo da raiz na fase atual (pt = tempo na fase) */
    function target() {
      const p = run.phase, T = CFG.DUR;
      if (p === 'warp') { const u = smooth(run.pt / warpDur); return [start[0] + (launch[0] - start[0]) * u, y0, start[2] + (launch[2] - start[2]) * u]; }
      if (p === 'jump') { const u = smooth(run.pt / T.jump), la = launchA + (hangA - launchA) * u, q = at(la, 0); return [q[0], vault ? y0 + (top - y0) * smooth((run.pt / T.jump - 0.62) / 0.38) : y0 + (yHang - y0) * u, q[2]]; }   // vault: primeiro as mãos pegam o topo (corpo ainda baixo), depois o corpo sobe e passa por cima
      if (p === 'cross') { const u = run.pt / crossDur, a0 = hangA, a1 = end.x * plan.n[0] + end.z * plan.n[1], q = at(a0 + (a1 - a0) * smooth(u), 0); return [q[0], top, q[2]]; }
      if (p === 'pull') {
        const u = run.pt / T.pull, y = yHang + (top - yHang) * smooth(u), pr = smooth(clamp((u - 0.62) / 0.38, 0, 1)), a1 = end.x * plan.n[0] + end.z * plan.n[1], q = at(hangA + (a1 - hangA) * pr, 0); return [q[0], y, q[2]];
      }
      if (p === 'stand') return [end.x, top, end.z];
      return run.root;
    }
    run.advance = function (dt, rt) {
      const tOut = []; if (run.state !== 'run') return run;
      const n = Math.min(60, Math.max(1, Math.ceil(dt / CFG.SUB - 1e-9))), h = dt / n;
      if (rt) { rt.enter('planner'); }
      for (let k = 0; k < n && run.state === 'run'; k++) {
        const hard = run.interrupt && run.interrupt(); if (hard) { run.abort(hard); break; }
        run.ticks++; run.total += h; run.pt += h; if (run.total > CFG.TIMEOUT) { run.abort('timeout'); break; }
        const prev = run.root.slice();
        if (run.phase === 'drop') {                                         // gravidade (mesma do CharCollide): termina ao pousar
          if (rt && k === 0) rt.enter('motor');
          const bb = { x: run.root[0], y: run.root[1], z: run.root[2], vy: run.vy, grounded: false }, v = C.vertical(world, bb, h, {});
          if (!freeAt(world, bb.x, bb.y, bb.z, b.r || C.CFG.RADIUS) && bb.y > v.support + 1e-6) { run.abort('blocked'); break; }
          run.root = [bb.x, bb.y, bb.z]; run.vy = bb.vy; if (v.landed || bb.grounded) { run.landVy = v.landVy || run.vy; run.vy = 0; run.root[1] = v.support; run.finish('landed'); }
        } else {
          const tg = target(); if (!tg.every(Number.isFinite)) { run.abort('nonfinite'); break; }
          if (rt && k === 0) rt.enter('motor');
          const step = Math.hypot(tg[0] - prev[0], tg[1] - prev[1], tg[2] - prev[2]), sp = step / h;
          if (run.phase === 'warp') { run.maxWarp = Math.max(run.maxWarp, Math.hypot(tg[0] - start[0], tg[2] - start[2])); run.warpSpeedMax = Math.max(run.warpSpeedMax, Math.hypot(tg[0] - prev[0], tg[2] - prev[2]) / h); }
          if (sp > CFG.MAX_SPEED && run.ticks > 1) { run.abort('speed'); break; }
          if (!freeAt(world, tg[0], tg[1], tg[2], run.phase === 'warp' && run.pt >= warpDur - 1e-9 ? (b.r || C.CFG.RADIUS) : CFG.BODY_R)) { run.abort('blocked'); break; }   // no caminho do warp vale o corpo (saindo de cobertura já se está a BODY_R da face); a cápsula cheia vale no ponto de partida
          run.root = tg; run.maxStep = Math.max(run.maxStep, step);
          if (sp > 0.05) run.yaw = Math.atan2(plan.c[0], plan.c[1]);
          const dur = { warp: warpDur, jump: CFG.DUR.jump, cross: crossDur, pull: CFG.DUR.pull, stand: CFG.DUR.stand }[run.phase];
          if (run.pt >= dur - 1e-9) {
            if (run.phase === 'warp') setPhase('jump'); else if (run.phase === 'jump') setPhase(vault ? 'cross' : 'pull');
            else if (run.phase === 'cross') { run.vy = 0; setPhase('drop'); } else if (run.phase === 'pull') setPhase('stand'); else if (run.phase === 'stand') run.finish('stood');
          }
        }
        if (rt && k === n - 1) rt.enter('physics');
        run.samples.length < 4096 && run.samples.push([run.total, run.root[0], run.root[1], run.root[2], run.phase]);
        run.updateIk();
      }
      return run;
    };
    /* alvos de IK do instante: mãos (peso por alcance e por fase) e pés na face (só pendurado/subindo) */
    run.updateIk = function () {
      run.lean = run.phase === 'jump' ? CFG.LEAN * smooth(run.pt / CFG.DUR.jump * 2) : run.phase === 'cross' || run.phase === 'pull' ? CFG.LEAN : run.phase === 'stand' ? CFG.LEAN * clamp(1 - run.pt / CFG.DUR.stand, 0, 1) : 0;
      const on = run.phase === 'jump' || run.phase === 'cross' || run.phase === 'pull' || run.phase === 'stand', fade = run.phase === 'stand' ? clamp(1 - run.pt / CFG.DUR.stand, 0, 1) : run.phase === 'cross' ? clamp(1 - Math.max(0, run.pt / crossDur - 0.15) / 0.3, 0, 1) : 1;
      for (const [ch, s] of [['lhand', 1], ['rhand', -1]]) { const hw = handWeight(run.root, s, plan.hands[ch], plan, run.lean); run.weights[ch] = on ? hw.w * fade : 0; run.handErr[ch] = hw.err; }
    };
    run.ik = function () {
      const r = { hands: {}, feet: null }; for (const ch of ['lhand', 'rhand']) r.hands[ch] = { pos: plan.hands[ch], weight: run.weights[ch], err: run.handErr[ch] };
      if (!vault && (run.phase === 'jump' || run.phase === 'pull')) { r.feet = plan.feetAt(run.root[1]); }
      return r;
    };
    run.finish = function (why) { if (run.state !== 'run') return; run.state = 'done'; run.reason = why; run.cleanup(); ev('done', { why }); };
    /* abort seguro: o corpo fica onde está (última posição válida), despenetra e cai por gravidade; idempotente */
    run.abort = function (reason) {
      if (run.state !== 'run') return run; run.state = 'aborted'; run.reason = reason; run.aborted = reason;
      b.x = run.root[0]; b.y = run.root[1]; b.z = run.root[2]; b.vy = run.vy; b.grounded = false; C.resolve(world, b);
      const g = C.support(world, b.x, b.z, b.y);                          // onde ele vai ficar ao cair: se a cápsula inteira ali penetra algo, despenetra já (no máx. ~R de deslocamento)
      if (g < b.y - 0.01) { const t = { x: b.x, y: g, z: b.z, r: b.r || C.CFG.RADIUS }; C.resolve(world, t); b.x = t.x; b.z = t.z; }
      run.root = [b.x, b.y, b.z]; run.cleanup(); ev('abort', { reason }); return run;
    };
    run.cleanup = function () { if (run.cleaned) return; run.cleaned = true; run.weights.lhand = run.weights.rhand = 0; if (opt.onCleanup) opt.onCleanup(run); };
    /* escreve a raiz no corpo (CharCollide-compatível) */
    run.apply = function (bb) { bb = bb || b; bb.x = run.root[0]; bb.y = run.root[1]; bb.z = run.root[2]; bb.vy = run.state === 'run' && run.phase === 'drop' ? run.vy : 0; if (run.state === 'done') { bb.vy = 0; bb.grounded = true; } else bb.grounded = false; return bb; };
    return run;
  }

  /* ---------------------------------------------------------------- cola com o jogo */
  const G = { run: null, want: 0, last: null, cd: 0, started: 0, aborted: 0, lastReason: '', _kb: false };
  const inGame = () => typeof window !== 'undefined' && !window.NEON_EDITOR && typeof player !== 'undefined' && typeof THREE !== 'undefined' && typeof CharCollide !== 'undefined';
  if (typeof window !== 'undefined' && !window.NEON_EDITOR) addEventListener('keydown', e => { if (e.code === 'Space' && !e.repeat) G.want = 0.2; }, true);   // buffer de 0,2 s: o pulo vira vault se houver obstáculo
  const hardCause = () => {
    if (player.dead) return 'dead'; if (player.car) return 'car'; if (player.trans) return 'trans'; if (player.stun > 0) return 'stun'; if (player.grabbedBy) return 'hurt';
    if (typeof Interactions !== 'undefined' && Interactions.game && Interactions.game.session) return 'interaction'; return null;
  };
  G.cleanup = function () {
    const a = player.actor; if (a && a._hik && typeof NeonHandIK !== 'undefined') for (const c of ['lhand', 'rhand']) if (a._hik[c] && a._hik[c].prio === 6 && a._hik[c].active) NeonHandIK.clear(a, c, 0.1);
    if (a && a._fext && typeof NeonFootIK !== 'undefined' && NeonFootIK.clear) for (const f of ['lfoot', 'rfoot']) NeonFootIK.clear(a, f, 0.1);   // P9: alvos externos de pé (prio 6) saem com fade
    if (player.ia && player.ia._trav) player.ia = null;
  };
  const CLIPS = { jump: 'climb_jump', cross: 'climb_pull', pull: 'climb_pull', stand: 'climb_stand_finish', drop: 'jump_land', warp: 'IDLE_stance' };
  /* uma chamada em updateFootBody (update.js), depois de Interactions.game.frame. Devolve true se cuidou do quadro inteiro (o controlador a pé não roda). */
  G.frame = function (dt, I, rt) {
    if (!inGame()) return false; if (typeof CharTrace !== 'undefined' && CharTrace.flag && CharTrace.flag('warp') === false && !G.run) { G.want = 0; return false; }
    G.want = Math.max(0, G.want - dt); G.cd = Math.max(0, G.cd - dt);
    if (!G.run) {
      if (G.want <= 0 || G.cd > 0 || hardCause() || (typeof weapons !== 'undefined' && weapons.reloading > 0)) return false;
      const dx = I && I.mag > 0.1 ? I.dx : Math.sin(player.h), dz = I && I.mag > 0.1 ? I.dz : Math.cos(player.h), b = { x: player.x, y: player.y, z: player.z, r: CharCollide.CFG.RADIUS, h: player.h };
      if (!CharCollide.groundedNow(CharCollide.gameWorld, player)) { G.want = 0; return false; }
      const pl = probe(CharCollide.gameWorld, b, { x: dx, z: dz }); G.last = pl; G.want = 0;
      if (!pl.ok) { G.lastReason = pl.reason; return false; }
      if (typeof CharCover !== 'undefined' && CharCover.game.active()) CharCover.game.exit('traversal');
      G.run = start(CharCollide.gameWorld, player, pl, { interrupt: hardCause, onCleanup: G.cleanup }); G.started++; player.vx = player.vz = 0; player.mv = 0;
      if (typeof weapons !== 'undefined') { weapons.aimT = 0; weapons.trigger = false; }
    }
    const run = G.run;
    rt.claim('traversal', 'Animated', { dt, pos: [player.x, player.y, player.z], phase: run.phase });
    run.advance(dt, rt);
    run.apply(player);
    const a = player.actor, d = Math.hypot(run.root[0] - player.mesh.position.x, run.root[2] - player.mesh.position.z);
    player.vx = dt > 0 ? (run.root[0] - (player._tx !== undefined ? player._tx : run.root[0])) / dt : 0; player.vz = dt > 0 ? (run.root[2] - (player._tz !== undefined ? player._tz : run.root[2])) / dt : 0; player._tx = run.root[0]; player._tz = run.root[2];
    player.mv = Math.min(Math.hypot(player.vx, player.vz), 6); player.h = typeof Locomotion !== 'undefined' ? Locomotion.turnTo(player.h, run.yaw, 12, dt) : run.yaw; player.lean = player.pitchLean = 0;
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
    if (run.state === 'run') {
      const ia = player.ia || (player.ia = {}), cl = CLIPS[run.phase], u = clamp(run.pt / ({ warp: 0.3, jump: CFG.DUR.jump, cross: 0.34, pull: CFG.DUR.pull, stand: CFG.DUR.stand, drop: 0.3 }[run.phase] || 0.3), 0, 1);
      ia._trav = true; ia.clip = typeof findClip === 'function' && findClip(cl) ? cl : 'IDLE_stance'; ia.loop = false; ia.fit = true; ia.fitFrom = 0; ia.fitTo = 1; ia.u = u; ia.noFoot = true; ia.gait = false; ia.speed = 0; ia.lean = false; ia.lookYaw = undefined; ia.lookPitch = undefined;
      if (a && typeof NeonHandIK !== 'undefined') { const ik = run.ik(); for (const ch of ['lhand', 'rhand']) NeonHandIK.set(a, ch, { pos: ik.hands[ch].pos, weight: ik.hands[ch].weight, fade: 0.01, prio: 6 });
        if (typeof NeonFootIK !== 'undefined' && NeonFootIK.setTarget) for (const ch of ['lfoot', 'rfoot']) { if (ik.feet) NeonFootIK.setTarget(a, ch, { pos: ik.feet[ch], weight: 1, fade: 0.12, prio: 6 }); else NeonFootIK.clear(a, ch, 0.12); } }   // P9: pés na face (jump/pull) pela API de alvo externo do foot IK
    } else { G.cleanup(); G.cd = 0.25; if (run.state === 'aborted') { G.aborted++; G.lastReason = run.reason; if (typeof toast === 'function') toast('Travessia interrompida', 900); } G.run = null; player._tx = undefined; player._tz = undefined; }
    if (typeof CharTrace !== 'undefined') CharTrace.note('player', { pos: [player.x, player.y, player.z], resolvedVelocity: [player.vx, 0, player.vz], locomotionState: 'traversal', extra: { traversal: { kind: run.kind, phase: run.phase, state: run.state } } });
    if (typeof updatePlayerActor === 'function') updatePlayerActor(dt, player.mv, true, player.y, d);   // gy = altura atual: 'no ar' (JUMP/FALL) não vence o clipe da travessia
    return true;
  };
  G.active = () => !!G.run;
  G.abort = r => { if (G.run) G.run.abort(r || 'external'); };

  const api = { CFG, WARP, probe, start, freeAt, handWeight, rectRay, game: G };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.CharTraversal = api;
})(typeof window !== 'undefined' ? window : globalThis);
