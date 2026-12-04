/* NEON COAST — Ragdoll no jogo (Character Dynamics fase 2A): cola do rig físico (phys-rig.js) com pedestres, piloto de moto e jogador.
   O rig não sabe nada do jogo; aqui moram as decisões do jogo:
   • quem vira ragdoll passivo: pedestre atropelado/explodido/atordoado (npcs.js knock), piloto NPC ejetado da moto e jogador 'thrown' (bike-crash.js);
   • velocidade herdada: por osso (duas poses da animação, 1/60 s de diferença) + o movimento do corpo/veículo (inherit) + uma rotação de tombo
     (pernas pegas pelo para-choque: o tronco gira por cima);
   • mundo: chão = carGroundHeight, paredes = pushOut na pelve (rig.translate + rig.bounce), carros = cápsulas verticais com a velocidade do carro
     (carCircles), rig adormecido acorda se um carro passa perto;
   • orçamento: no máximo Ragdoll.MAX rigs ACORDADOS e Ragdoll.MAX_TOTAL vivos; só começa a menos de Ragdoll.LOD m da câmera, senão o chamador usa
     o knock antigo (clipes KO_skid). Rig parado adormece (custo ~0); morto parado vira pose congelada nos ossos e solta o rig;
   • levantar: pela orientação do tronco escolhe getup (de costas) ou getup_front (de bruços), alinha com matchLying (ped-ai.js) e roda o modo
     'recovery' (física -> animação em REC_DUR s), reaproveitando os clipes de levantar de antes.
   • espaço para levantar (Character Dynamics V2, P5): ANTES do get-up a cápsula em pé tem que caber (CharCollide: caixas do mapa com faixa vertical, carros, personagens fixos). Cabe
     (ou só falta empurrar <= SPACE.shiftMax) => levanta. Não cabe => o corpo deitado ARRASTA-SE (SPACE.crawlSpeed) até o ponto livre mais próximo (<= SPACE.crawlMax) ou espera;
     passados SPACE.waitMax s sem achar, levanta mesmo assim no lugar despenetrado (forced, contado em stats) para nunca travar o jogo. getupGate(h, dt) é a decisão (testável).
   • telemetria: o rig expõe torque/saturação/erro por junta (rig.telemetry()); o jogador a manda para o CharTrace (torqueSaturation, jointErrors). Flag 'ragdoll' desligada => não começa. */
'use strict';
const Ragdoll = (function () {
  const R = { MAX: 6, MAX_TOTAL: 24, LOD: 45, REC_DUR: 0.5, ready: () => typeof PhysRig !== 'undefined', live: [], stats: { started: 0, denied: 0, awake: 0, total: 0, frozen: 0, getupBlocked: 0, getupCrawl: 0, getupForced: 0, getupShifted: 0 },
    SPACE: { R: 0.4, step: 0.2, shiftMax: 0.2, crawlMax: 2.5, crawlSpeed: 0.45, waitMax: 5 } };
  const camDist = (x, z) => { const c = typeof camera !== 'undefined' ? camera.position : null; return c ? Math.hypot(x - c.x, z - c.z) : 0; };
  const awake = () => { let k = 0; for (const h of R.live) if (h.rig && !h.rig.state.asleep) k++; return k; };
  R.awakeCount = awake;
  R.canStart = function (x, z) {
    if (!R.ready() || typeof carGroundHeight !== 'function') return false;
    if (typeof CharTrace !== 'undefined' && CharTrace.flag && CharTrace.flag('ragdoll') === false) return false;       // flag de módulo (char-trace.js): desligada => o chamador usa o knock antigo
    if (camDist(x, z) > R.LOD * (typeof CharPerf !== 'undefined' ? CharPerf.scale : 1) || awake() >= R.MAX || R.live.length >= R.MAX_TOTAL) { R.stats.denied++; return false; }
    return true;
  };
  const groundFn = (x, z) => carGroundHeight(x, z);
  const buf = {};

  /* cria o ragdoll a partir da pose atual do ator. o: { v:[x,y,z] (movimento do corpo/veículo), speed (tombo), dir:[x,z] (direção do impacto) } */
  R.start = function (a, o) {
    if (!R.ready() || !a || !a.ap) return null; o = o || {};
    a.group.updateMatrixWorld(true);
    const sk = PhysRig.skeletonFromActor(a), rig = PhysRig.create(sk, { ground: groundFn, mass: o.mass || 72 });
    const p0 = PhysRig.clonePose(PhysRig.readPose(a, {}));
    rig.setTargetPose(p0, 1 / 60);
    a.ap.update(1 / 60); a.group.updateMatrixWorld(true);                 // segunda pose: a velocidade de cada osso sai da diferença das duas
    rig.setTargetPose(PhysRig.readPose(a, {}), 1 / 60);
    const v = o.v || [0, 0, 0], sp = o.speed || 0, d = o.dir || [v[0], v[2]], dl = Math.hypot(d[0], d[1]);
    let w = [0, 0, 0]; if (dl > 1e-3 && sp > 1.5) { const k = Math.min(5, sp * 0.45), ux = d[0] / dl, uz = d[1] / dl; w = [-uz * k, 0, ux * k]; }   // direção x cima: o tronco gira para trás sobre o capô
    rig.inherit({ v, w });
    rig.setMode('passive');
    const qc = PhysRig.math.qconj(rig.body('pelvis').q), fwdLocal = PhysRig.math.qrot(qc, sk.axes.fwd);       // orientação pela PELVE (o tronco gira demais nos braços de proteção)
    const h = { rig, a, t: 0, mode: 'passive', fwdLocal, rest: 0, still: false, frozen: false, air: true, cols: [], dead: false };
    R.live.push(h); R.stats.started++; return h;
  };
  R.release = function (h) { if (!h) return; const i = R.live.indexOf(h); if (i >= 0) R.live.splice(i, 1); h.rig = null; };

  const _q = { x: 0, z: 0 };
  /* carros perto -> cápsulas (círculos do carro, verticais, com a velocidade do carro) */
  function colliders(h, x, z) {
    const out = h.cols; out.length = 0;
    if (typeof cars === 'undefined' || typeof carCircles !== 'function') return out;
    for (const c of cars) {
      const dx = x - c.x, dz = z - c.z, reach = c.len * 0.5 + 3; if (dx * dx + dz * dz > reach * reach) continue;
      const vx = c.physics ? c.physics.vx : Math.sin(c.h) * c.speed, vz = c.physics ? c.physics.vz : Math.cos(c.h) * c.speed, base = c.physics && c.physics.y !== undefined ? c.physics.y : carGroundHeight(c.x, c.z);
      for (const [cx, cz] of carCircles(c)) { if (out.length >= 6) return out; out.push({ a: [cx, base + 0.3, cz], b: [cx, base + 1.15, cz], r: c.cr || 0.9, v: [vx, 0, vz] }); }
    }
    return out;
  }
  /* um passo de física do jogo: colisores, rig, paredes, repouso. Devolve h.rig.state */
  R.step = function (h, dt) {
    const rig = h.rig; if (!rig) return null; dt = Math.min(dt, 1 / 20); h.t += dt;
    const pel = rig.body('pelvis'), px = pel.p[0], pz = pel.p[2];
    if (rig.state.asleep) { // um carro que passa por cima de quem está deitado acorda o rig
      if (typeof cars !== 'undefined') for (const c of cars) { const dx = px - c.x, dz = pz - c.z, r = c.len * 0.5 + 2; if (dx * dx + dz * dz < r * r && Math.abs(c.speed || 0) > 1.5) { rig.wake(); break; } }
      if (rig.state.asleep) return rig.state;
    }
    if (h.mode === 'passive') rig.setColliders(colliders(h, px, pz));
    rig.step(dt); R.post(h);
    return rig.state;
  };
  /* Balance (balance.js) passa o passo do rig por conta própria (bc.frame): antes dele os carros viram colisores, depois as paredes empurram a pelve */
  R.pre = function (h) { const rig = h.rig; if (!rig) return; const p = rig.body('pelvis').p; rig.setColliders(colliders(h, p[0], p[2])); };
  R.post = function (h) {
    const rig = h.rig; if (!rig) return; const p = rig.body('pelvis').p; _q.x = p[0]; _q.z = p[2];
    if (typeof pushOut === 'function' && typeof nearby === 'function') {
      const hit = pushOut(_q, 0.34, nearby(_q.x, _q.z));
      if (hit) { rig.translate([_q.x - p[0], 0, _q.z - p[2]]); rig.bounce([-hit.nx, 0, -hit.nz], 0.15); }
    }
  };
  const upFacing = h => { const q = h.rig.body('pelvis').q, f = PhysRig.math.qrot(q, h.fwdLocal); return f[1] > 0; };       // frente da pelve para cima = de costas
  R.facing = h => upFacing(h) ? 'back' : 'front';
  R.restReady = h => !!h.rig && h.mode === 'passive' && h.t > 0.5 && (h.rig.state.asleep || h.t > 8);

  /* a pose física (e, em recovery, misturada com a da animação) vai para os ossos do ator */
  R.apply = function (h) {
    const a = h.a; PhysRig.readPose(a, buf); h.rig.writePose(buf, 1); PhysRig.applyPose(a, buf, h.rig);
  };
  /* ------------------------------ espaço para levantar ------------------------------ */
  R.setWorld = w => { R._world = w || null; };
  R.world = () => R._world || (typeof CharCollide !== 'undefined' && typeof carGroundHeight === 'function' && typeof nearby === 'function' ? CharCollide.gameWorld : null);
  /* a cápsula em pé (raio r) cabe em (x,z)? w = { ground, boxes, circles, solid? } (CharCollide.gameWorld). Livre = sem caixa que barra na faixa vertical, sem círculo, sem água funda. */
  R.freeAt = function (w, x, z, r) {
    if (w.solid && w.solid(x, z)) return false;
    if (w.circles) { const out = []; w.circles(x, z, r, out); for (const c of out) if (Math.hypot(x - c.x, z - c.z) < r + c.r - 1e-3) return false; }   // círculo (carro): checagem direta, resolve ignora centro exato
    const b = { x, z, y: w.ground(x, z), r }; return !CharCollide.resolve(w, b);
  };
  /* ponto livre mais próximo de (x,z) até maxShift (anéis de SPACE.step, 16 direções). -> { ok, x, z, d } */
  R.findSpace = function (w, x, z, r, maxShift) {
    if (R.freeAt(w, x, z, r)) return { ok: true, x, z, d: 0 };
    const st = R.SPACE.step;
    for (let d = st; d <= maxShift + 1e-9; d += st) for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d; if (R.freeAt(w, px, pz, r)) return { ok: true, x: px, z: pz, d }; }
    return { ok: false, x, z, d: Infinity };
  };
  /* decisão de levantar neste quadro (h.rig adormecido/deitado). { ok:true } = pode (shifted: empurrão instantâneo <= shiftMax já aplicado; forced: esperou waitMax e levanta no lugar despenetrado);
     { ok:false, crawling|waiting } = ainda não: o corpo se arrasta para o ponto livre ou espera. Sem mundo (editor/testes sem mapa) sempre ok. */
  R.getupGate = function (h, dt) {
    const w = R.world(), rig = h && h.rig; if (!w || !rig || typeof CharCollide === 'undefined') return { ok: true };
    const g = h.gu || (h.gu = { wait: 0, crawl: 0, blocked: false, forced: false }), p = rig.body('pelvis').p, S = R.SPACE; dt = dt > 0 ? dt : 1 / 60;
    const f = R.findSpace(w, p[0], p[2], S.R, S.shiftMax);
    if (f.ok) { if (f.d > 0) { rig.translate([f.x - p[0], 0, f.z - p[2]]); R.stats.getupShifted++; } return { ok: true, shifted: f.d, waited: g.wait, crawled: g.crawl, forced: g.forced }; }
    if (!g.blocked) { g.blocked = true; R.stats.getupBlocked++; }
    g.wait += dt;
    if (g.wait < S.waitMax) {
      const c = R.findSpace(w, p[0], p[2], S.R, S.crawlMax);
      if (c.ok) { const dx = c.x - p[0], dz = c.z - p[2], d = Math.hypot(dx, dz) || 1, s = Math.min(d, S.crawlSpeed * dt); rig.translate([dx / d * s, 0, dz / d * s]); g.crawl += s; if (s > 0) R.stats.getupCrawl++; return { ok: false, crawling: true, wait: g.wait, to: [c.x, c.z] }; }
      return { ok: false, waiting: true, wait: g.wait };
    }
    g.forced = true; R.stats.getupForced++;
    const b = { x: p[0], z: p[2], y: w.ground(p[0], p[2]), r: S.R }; CharCollide.resolve(w, b); rig.translate([b.x - p[0], 0, b.z - p[2]]);
    return { ok: true, forced: true, waited: g.wait, crawled: g.crawl };
  };
  /* torque/saturação/erro por junta do rig para o trace do jogador (char-trace.js: note) */
  R.noteTrace = function (h, id, extra) {
    if (typeof CharTrace === 'undefined' || !h || !h.rig || !CharTrace.note) return;
    const t = h.rig.telemetry(), o = { torqueSaturation: t.torqueSaturation, jointErrors: t.jointErrors };
    if (extra) o.extra = extra; CharTrace.note(id, o);
  };
  /* inicia o levantar: escolhe o clipe pela orientação, alinha o clipe deitado com o corpo físico e liga o 'recovery'. Devolve { clip, x, z, h } ou null */
  R.beginGetup = function (h, hdg) {
    const rig = h.rig, a = h.a; if (!rig) return null;
    const clip = upFacing(h) ? 'getup' : 'getup_front', use = typeof findClip === 'function' && findClip(clip) ? clip : 'getup';
    R.apply(h); a.group.updateMatrixWorld(true);
    const m = typeof matchLying === 'function' ? matchLying(a, hdg, use) : { x: rig.body('pelvis').p[0], z: rig.body('pelvis').p[2], h: hdg };
    h.mode = 'recovery'; h.gy = null; rig.setMode('recovery', R.REC_DUR);
    return { clip: use, x: m.x, z: m.z, h: m.h };
  };
  /* um quadro de recovery (depois de ap.update): alvo = pose da animação, física decai. true quando terminou (o chamador solta o rig) */
  R.recoveryFrame = function (h, dt, gy) {
    const a = h.a, rig = h.rig; if (!rig) return true;
    if (typeof plantActor === 'function') plantActor(a, gy);
    PhysRig.readPose(a, buf); rig.setTargetPose(buf, dt); R.step(h, dt); rig.writePose(buf, 1); PhysRig.applyPose(a, buf, rig);
    return !!rig.state.done;
  };
  /* congela a pose atual (corpo parado e morto): solta o rig, os ossos ficam como estão */
  R.freeze = function (h) { if (!h || !h.rig) return; R.apply(h); h.frozen = true; R.stats.frozen++; R.release(h); h.rig = null; };

  /* ------------------------------ pedestre ------------------------------ */
  /* knock: pedestre vira ragdoll (n.rag). Devolve true se assumiu (senão o chamador usa o knock antigo) */
  R.npcBegin = function (n, vx, vy, vz, speed) {
    if (!R.canStart(n.x, n.z) || n.rag || n.anchored) return false;
    const a = n.actor; a.group.rotation.y = n.h;
    const h = R.start(a, { v: [vx, vy, vz], speed, dir: [vx, vz] }); if (!h) return false;
    n.rag = h; h.n = n; return true;
  };
  /* por quadro (updateNpc: hit/down/dead): passos de física, posição do NPC = pelve. Devolve true se tratou */
  R.npcUpdate = function (n, dt) {
    const h = n.rag; if (!h) return false;
    if (h.frozen || !h.rig) return true; h.lastDt = dt;
    if (h.mode === 'passive') {
      R.step(h, dt); const pel = h.rig.body('pelvis'); n.x = pel.p[0]; n.z = pel.p[2];
      const gy = carGroundHeight(n.x, n.z); n.y = gy; n.air = pel.p[1] > gy + 0.45 && !h.rig.state.contacts; n.vx = h.rig.com().v[0]; n.vz = h.rig.com().v[2]; n.vy = 0;
      if (n.ph === 'hit' && R.restReady(h)) { n.ph = n.dead ? 'dead' : 'down'; n.t = 0; n.downT = R2(2.5, 5); }
      if (n.ph === 'dead' && h.rig.state.asleep && n.t > 1) R.freeze(h);       // morto parado: pose congelada, rig solto
    }
    return true;
  };
  /* fim do 'down': começa a levantar (clipe + recovery). Devolve true se tratou */
  R.npcGetup = function (n) {
    const h = n.rag; if (!h || !h.rig || h.frozen) return false;
    if (!R.getupGate(h, h.lastDt).ok) return false;                 // sem espaço: rasteja/espera (o NPC fica em 'down' e tenta de novo no quadro seguinte)
    const g = R.beginGetup(h, n.h); if (!g) return false;
    n.getupClip = g.clip; n.x = g.x; n.z = g.z; n.h = g.h; n.y = carGroundHeight(n.x, n.z); n.vx = n.vz = 0;
    n.ph = 'getup'; n.t = 0; n.clip = g.clip; n.clipRestart = false; n.clipMove = false; n.animAcc = 0; return true;
  };
  /* drawNpc: true = o ragdoll cuida da pose deste quadro (o chamador sai) */
  R.npcDraw = function (n, dt) {
    const h = n.rag; if (!h) return false; const a = n.actor;
    if (h.frozen || !h.rig) return true;                                    // pose congelada nos ossos
    if (h.mode === 'passive') { R.apply(h); return true; }
    a.group.position.set(n.x, n.y + a.footOffset * a.group.scale.x, n.z); a.group.rotation.y = n.h;
    a.ap.update(dt); n.animAcc = 0;
    if (R.recoveryFrame(h, dt, n.y)) { R.release(h); n.rag = null; n.plantD = undefined; }
    return true;
  };
  R.npcRelease = function (n) { if (n.rag) { R.release(n.rag); n.rag = null; } };

  /* ------------------------------ jogador (bike-crash.js: trans 'thrown') ------------------------------ */
  R.playerBegin = function (tr, a, vx, vy, vz, speed) {
    if (!R.canStart(player.x, player.z)) return false;
    a.group.position.set(player.x, player.y + a.footOffset, player.z); a.group.rotation.y = player.h;
    const h = R.start(a, { v: [vx, vy, vz], speed, dir: [vx, vz] }); if (!h) return false; tr.rag = h; return true;
  };
  /* devolve true se o ragdoll tratou o quadro (o chamador sai); false = segue o código antigo (levantar já com o clipe) */
  R.playerUpdate = function (tr, a, dt) {
    const h = tr.rag; if (!h) return false;
    if (!h.rig) { tr.rag = null; return false; }
    const placeFromPelvis = () => { const pel = h.rig.body('pelvis'); player.x = pel.p[0]; player.z = pel.p[2]; player.y = carGroundHeight(player.x, player.z); const v = h.rig.com().v; player.vx = v[0]; player.vz = v[2]; player.vy = 0; player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h; };
    tr.t += dt; player.stun = Math.max(player.stun, 0.3);
    if (typeof CharTrace !== 'undefined') CharTrace.claim('player', 'ragdoll', { mode: h.mode === 'passive' ? 'Passive' : 'Recovery', dt, pos: [player.x, player.y, player.z], locomotionState: tr.phase });   // trace/dono do root (char-trace.js)
    if (h.mode === 'passive') {
      R.step(h, dt); placeFromPelvis(); R.apply(h); R.noteTrace(h, 'player');
      if (tr.phase === 'fly' && R.restReady(h)) { tr.phase = 'down'; tr.t = 0; }
      if (tr.phase === 'down' && tr.t >= tr.downT) {
        const gate = R.getupGate(h, dt);
        if (!gate.ok) { if (typeof CharTrace !== 'undefined' && CharTrace.note) CharTrace.note('player', { extra: { getupBlocked: true, getupWait: gate.wait, getupCrawling: !!gate.crawling } }); return true; }   // sem espaço: rasteja/espera
        const g = R.beginGetup(h, player.h); if (!g) { R.release(h); tr.rag = null; return false; }
        tr.getup = g.clip; player.x = g.x; player.z = g.z; player.h = g.h; player.y = carGroundHeight(player.x, player.z); tr.phase = 'getup'; tr.t = 0;
      }
      return true;
    }
    player.vx = player.vz = 0; a.group.position.set(player.x, player.y + a.footOffset, player.z); a.group.rotation.y = player.h; a.ap.update(dt);
    if (R.recoveryFrame(h, dt, player.y)) { R.release(h); tr.rag = null; tr.t = R.REC_DUR; } else R.noteTrace(h, 'player');
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
    return true;
  };
  R.playerRelease = function (tr) { if (tr && tr.rag) { R.release(tr.rag); tr.rag = null; } };
  return R;
})();
if (typeof module !== 'undefined' && module.exports) module.exports = { Ragdoll };
