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
     'recovery' (física -> animação em REC_DUR s), reaproveitando os clipes de levantar de antes. */
'use strict';
const Ragdoll = (function () {
  const R = { MAX: 6, MAX_TOTAL: 24, LOD: 45, REC_DUR: 0.5, ready: () => typeof PhysRig !== 'undefined', live: [], stats: { started: 0, denied: 0, awake: 0, total: 0, frozen: 0 } };
  const camDist = (x, z) => { const c = typeof camera !== 'undefined' ? camera.position : null; return c ? Math.hypot(x - c.x, z - c.z) : 0; };
  const awake = () => { let k = 0; for (const h of R.live) if (h.rig && !h.rig.state.asleep) k++; return k; };
  R.awakeCount = awake;
  R.canStart = function (x, z) {
    if (!R.ready() || typeof carGroundHeight !== 'function') return false;
    if (camDist(x, z) > R.LOD || awake() >= R.MAX || R.live.length >= R.MAX_TOTAL) { R.stats.denied++; return false; }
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
    if (h.frozen || !h.rig) return true;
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
    if (h.mode === 'passive') {
      R.step(h, dt); placeFromPelvis(); R.apply(h);
      if (tr.phase === 'fly' && R.restReady(h)) { tr.phase = 'down'; tr.t = 0; }
      if (tr.phase === 'down' && tr.t >= tr.downT) {
        const g = R.beginGetup(h, player.h); if (!g) { R.release(h); tr.rag = null; return false; }
        tr.getup = g.clip; player.x = g.x; player.z = g.z; player.h = g.h; player.y = carGroundHeight(player.x, player.z); tr.phase = 'getup'; tr.t = 0;
      }
      return true;
    }
    player.vx = player.vz = 0; a.group.position.set(player.x, player.y + a.footOffset, player.z); a.group.rotation.y = player.h; a.ap.update(dt);
    if (R.recoveryFrame(h, dt, player.y)) { R.release(h); tr.rag = null; tr.t = R.REC_DUR; }
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
    return true;
  };
  R.playerRelease = function (tr) { if (tr && tr.rag) { R.release(tr.rag); tr.rag = null; } };
  return R;
})();
