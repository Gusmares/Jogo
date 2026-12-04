/* NEON COAST — Character Dynamics V2, pacote P7: COMBATE POR CONTATO (CharCombat).
   Plano: character_dynamics_v2_lab.html, seção 3 ("dano repetido ou soco fantasma: sweep entre poses, filtro por attackId e alvo, bloquear pela geometria, não ajustar ataque para sempre acertar")
   e seção 10 ("janela do clipe e sweep da mão/equipamento entre poses consecutivas; excluir o próprio ator; permitir erro, bloqueio e interrupção; evento com attackId, entidade,
   região, ponto, normal e intensidade; aplicar reação localizada UMA vez; não duplicar impulso do solver").
   Núcleo PURO (sem THREE/DOM; `require` em Node: tools/test-char-combat.js, `npm run test:char-combat`) + cola com o jogo em CharCombat.game (só roda no navegador/Electron).

   MODELO. Um ataque (`attack`) tem um attackId único, uma duração, janelas ativas [t0,t1] (s) e um ou mais PONTOS rastreados (mão, ponta da lâmina). A cada quadro, dentro da janela, o segmento
   percorrido por cada ponto entre a pose anterior e a atual (já cortado pelo trecho da janela que cabe no quadro: independe do FPS) é varrido de forma CONTÍNUA contra o volume de cada alvo
   (cilindro vertical, movimento do alvo incluído por movimento relativo: não atravessa nem a 30 fps). Só acerta o que a mão realmente cruza; alvo que sai do caminho = erro; parede/caixa entre o
   atacante e o ponto (CharCollide) = bloqueado pela geometria; alvo com guarda de frente = bloqueio; o próprio atacante nunca é alvo. Um (attackId, entidade) gera NO MÁXIMO um evento 'hit':
   a reação localizada (npcShot -> Balance.npcShot) roda uma vez. Tiros: um attackId por disparo, balas de escopeta somam o dano e disparam a reação uma vez por entidade (beginShot/shotHit/endShot).

   API (instância: CharCombat = create()):
     start(attackerId, def, o?) -> attack { attackId, attacker, def, t, dur, state:'active'|'done'|'cancelled', hits, events }      def: { name, dur, windows:[[t0,t1]], dmg, intensity, reach, radius, maxHits, kind }
     step(attack, dt, pts, targets, world?, ctx?) -> [evento]       pts: [[x,y,z]...] (pontos rastreados agora); targets: [{id, x, y, z, r?, h?, lying?, blocking?, yaw?, ref?}]; ctx: { origin:[x,y,z] }
        evento: { type:'hit'|'miss'|'block'|'blocked-geo'|'interrupt', attackId, attacker, entity, region, point, normal, intensity, dmg, t, ref }
     cancel(attack, reason) / claim(attackId, entityId) / applyOnce(ev, fn) / regionOf(relY) / sweepSphereCyl(...)
     beginShot(attackerId, meta) -> attackId  /  shotHit(attackId, entityId, dmg, hit, ref)  /  endShot(attackId, fn(entityId, {dmg, hit, region, pellets, ref}))  /  stats */
'use strict';
(function (scope) {
  const CFG = {
    TARGET_R: 0.34, TARGET_H: 1.78, HAND_R: 0.11, BLADE_R: 0.07,
    BLOCK_COS: 0.3,                     // guarda: o ataque vem da frente do alvo se cos(ângulo) >= isto
    MAX_KEEP: 512,                      // attackIds lembrados para o dedupe
    REGION: { head: 1.55, chest: 1.15, abdomen: 0.85, pelvis: 0.6 }   // limite inferior (m acima dos pés) de cada região; abaixo de pelvis = legs
  };
  /* ataques do jogador desarmado (clipes do SA: FightA_1..3): janelas como fração da duração do clipe (medidas no jogo, ver tools/test-char-combat-game.js) */
  const ATTACKS = {
    punch1: { name: 'punch1', clip: 'FightA_1', dur: 0.53, win: [[0.2, 0.55]], limb: 'rhand', dmg: 14, intensity: 0.4, reach: 1.7, radius: CFG.HAND_R, maxHits: 1, kind: 'punch' },
    punch2: { name: 'punch2', clip: 'FightA_2', dur: 0.77, win: [[0.24, 0.55]], limb: 'lhand', dmg: 16, intensity: 0.5, reach: 1.7, radius: CFG.HAND_R, maxHits: 1, kind: 'punch' },
    punch3: { name: 'punch3', clip: 'FightA_3', dur: 0.83, win: [[0.28, 0.6]], limb: 'rhand', dmg: 24, intensity: 0.8, reach: 1.8, radius: CFG.HAND_R + 0.02, maxHits: 1, kind: 'punch' }
  };
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const CC = () => scope.CharCollide || (typeof require === 'function' ? require('./char-collide.js') : null);

  const regionOf = relY => relY >= CFG.REGION.head ? 'head' : relY >= CFG.REGION.chest ? 'chest' : relY >= CFG.REGION.abdomen ? 'abdomen' : relY >= CFG.REGION.pelvis ? 'pelvis' : 'legs';

  /* ponto que se move de p0 a p1 (esfera de raio rr) contra o cilindro vertical do alvo (base em tp, raio r, altura h), com o alvo indo de tp0 a tp1 no mesmo quadro.
     Movimento relativo = linear: círculo (quadrática) ∩ faixa vertical. -> { t, point:[x,y,z], rel:[x,y,z] } ou null */
  function sweepSphereCyl(p0, p1, tp0, tp1, rr, r, h) {
    const q0 = [p0[0] - tp0[0], p0[1] - tp0[1], p0[2] - tp0[2]], q1 = [p1[0] - tp1[0], p1[1] - tp1[1], p1[2] - tp1[2]];
    const dx = q1[0] - q0[0], dy = q1[1] - q0[1], dz = q1[2] - q0[2], R = r + rr, a = dx * dx + dz * dz, c = q0[0] * q0[0] + q0[2] * q0[2] - R * R;
    let lo = 0, hi = 1;
    if (c > 0) {                                                  // começa fora do círculo: precisa entrar
      if (a < 1e-12) return null; const b = 2 * (q0[0] * dx + q0[2] * dz), disc = b * b - 4 * a * c; if (disc < 0) return null;
      const s = Math.sqrt(disc), t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a); lo = Math.max(0, t1); hi = Math.min(1, t2); if (lo > hi) return null;
    } else if (a > 1e-12) {                                       // começa dentro: sai em t2
      const b = 2 * (q0[0] * dx + q0[2] * dz), disc = b * b - 4 * a * c, s = Math.sqrt(Math.max(0, disc)); hi = Math.min(1, (-b + s) / (2 * a));
    }
    const ylo = -rr, yhi = h + rr;                                // faixa vertical (tampas com folga do raio da esfera)
    if (Math.abs(dy) < 1e-12) { if (q0[1] < ylo || q0[1] > yhi) return null; }
    else { let ta = (ylo - q0[1]) / dy, tb = (yhi - q0[1]) / dy; if (ta > tb) { const q = ta; ta = tb; tb = q; } lo = Math.max(lo, ta); hi = Math.min(hi, tb); if (lo > hi) return null; }
    const rel = [q0[0] + dx * lo, q0[1] + dy * lo, q0[2] + dz * lo];
    return { t: lo, point: lerp3(p0, p1, lo), rel };
  }

  /* algo na geometria do mundo entre a origem do atacante e o ponto do contato? (CharCollide: caixas AABB com altura; sweep de ponto) */
  function occluded(world, from, to) {
    const C = CC(); if (!world || !world.boxes || !C) return false;
    const dx = to[0] - from[0], dz = to[2] - from[2]; if (dx * dx + dz * dz < 1e-8) return false;
    const mx = (from[0] + to[0]) / 2, mz = (from[2] + to[2]) / 2, bx = world.boxes(mx, mz) || [];
    for (const b of bx) {
      const g = world.ground ? world.ground(mx, mz) : 0, top = b.h === undefined ? Infinity : b.y0 !== undefined ? b.h : g + b.h, bot = b.y0 !== undefined ? b.y0 : -Infinity;
      const hit = C.sweepCircleBox(from[0], from[2], dx, dz, 0.02, b); if (!hit || hit.t >= 0.98) continue;
      const y = from[1] + (to[1] - from[1]) * hit.t; if (y <= top && y >= bot) return true;
    }
    return false;
  }

  function create(opts) {
    opts = opts || {};
    const cm = { nextId: 1, attacks: new Map(), stats: { attacks: 0, hits: 0, misses: 0, blocks: 0, blockedGeo: 0, interrupts: 0, duplicatesBlocked: 0, shots: 0 }, claimed: new Set(), claimOrder: [], shots: new Map() };

    /* (attackId, entidade) -> true só na primeira vez */
    cm.claim = function (attackId, entityId) {
      const k = attackId + ':' + entityId; if (cm.claimed.has(k)) { cm.stats.duplicatesBlocked++; return false; }
      cm.claimed.add(k); cm.claimOrder.push(k); if (cm.claimOrder.length > CFG.MAX_KEEP) cm.claimed.delete(cm.claimOrder.shift()); return true;
    };
    /* roda a reação (dano + impulso localizado) uma única vez por (attackId, entidade); devolve se rodou */
    cm.applyOnce = function (ev, fn) { if (!ev || ev.type !== 'hit') return false; if (ev.applied) { cm.stats.duplicatesBlocked++; return false; } ev.applied = true; fn(ev); return true; };

    cm.start = function (attackerId, def, o) {
      o = o || {}; const dur = def.dur || 0.6, wins = def.windows || (def.win || [[0.2, 0.6]]).map(w => [w[0] * dur, w[1] * dur]);
      const at = { attackId: cm.nextId++, attacker: attackerId, def, t: 0, dur, windows: wins, state: 'active', hits: 0, prev: null, tp: new Map(), seen: new Set(), geo: new Set(), events: [], maxHits: def.maxHits || 1, origin: o.origin || null, ref: o.ref || null };
      cm.attacks.set(at.attackId, at); cm.stats.attacks++; return at;
    };
    cm.cancel = function (at, reason) {
      if (!at || at.state !== 'active') return null; at.state = 'cancelled';
      cm.stats.interrupts++; return { type: 'interrupt', attackId: at.attackId, attacker: at.attacker, reason: reason || 'interrupt', t: at.t, hits: at.hits };
    };
    function finish(at, evs) {
      at.state = 'done'; cm.attacks.delete(at.attackId);
      if (at.hits === 0) { cm.stats.misses++; evs.push({ type: 'miss', attackId: at.attackId, attacker: at.attacker, t: at.t, def: at.def.name || null }); }
    }
    cm.step = function (at, dt, pts, targets, world, ctx) {
      const evs = []; if (!at || at.state !== 'active') return evs;
      ctx = ctx || {}; const t0 = at.t, t1 = t0 + dt, rr = at.def.radius || CFG.HAND_R, origin = ctx.origin || at.origin;
      const prev = at.prev || pts;
      for (const w of at.windows) {
        const a = Math.max(t0, w[0]), b = Math.min(t1, w[1]); if (b < a) continue;
        const fa = dt > 0 ? clamp((a - t0) / dt, 0, 1) : 0, fb = dt > 0 ? clamp((b - t0) / dt, 0, 1) : 1, cand = [];
        for (const tg of targets) {
          if (tg.id === at.attacker || at.seen.has(tg.id) || at.geo.has(tg.id)) continue;
          if (tg.lying && !at.def.hitLying) continue;
          const tp = at.tp.get(tg.id) || [tg.x, tg.y, tg.z], cur = [tg.x, tg.y, tg.z], r = tg.r || CFG.TARGET_R, h = tg.h || CFG.TARGET_H;
          let best = null;
          for (let k = 0; k < pts.length; k++) {
            const P0 = lerp3(prev[k] || pts[k], pts[k], fa), P1 = lerp3(prev[k] || pts[k], pts[k], fb), T0 = lerp3(tp, cur, fa), T1 = lerp3(tp, cur, fb);
            const s = sweepSphereCyl(P0, P1, T0, T1, k === 0 ? rr : (at.def.tipRadius || rr), r, h);
            if (s && (!best || s.t < best.t)) { best = { t: s.t, ab: fa + (fb - fa) * s.t, point: s.point, rel: s.rel, tg }; }
          }
          if (best) cand.push(best);
        }
        cand.sort((x, y) => x.ab - y.ab);
        for (const c of cand) {
          if (at.hits >= at.maxHits) break; const tg = c.tg;
          if (at.def.reach && origin && Math.hypot(c.point[0] - origin[0], c.point[1] - origin[1], c.point[2] - origin[2]) > at.def.reach) continue;   // longe demais do atacante: o braço não chega
          const hx = Math.hypot(c.rel[0], c.rel[2]) || 1e-6, nrm = [c.rel[0] / hx, 0, c.rel[2] / hx], tHit = t0 + dt * c.ab, base = { attackId: at.attackId, attacker: at.attacker, entity: tg.id, point: c.point, normal: nrm, intensity: at.def.intensity || 0.5, dmg: at.def.dmg || 0, t: tHit, ref: tg.ref };
          if (origin && occluded(world, origin, c.point)) { at.geo.add(tg.id); cm.stats.blockedGeo++; evs.push(Object.assign({ type: 'blocked-geo', region: regionOf(c.point[1] - tg.y) }, base)); continue; }
          if (tg.blocking && tg.yaw !== undefined) {                 // guarda: o atacante está na frente do alvo?
            const fx = Math.sin(tg.yaw), fz = Math.cos(tg.yaw), ox = origin ? origin[0] - tg.x : -nrm[0], oz = origin ? origin[2] - tg.z : -nrm[2], l = Math.hypot(ox, oz) || 1;
            if ((fx * ox + fz * oz) / l >= CFG.BLOCK_COS) { at.seen.add(tg.id); cm.stats.blocks++; evs.push(Object.assign({ type: 'block', region: regionOf(c.point[1] - tg.y) }, base)); continue; }
          }
          if (!cm.claim(at.attackId, tg.id)) continue;               // dedupe: já houve contato com esta entidade neste ataque
          at.seen.add(tg.id); at.hits++; cm.stats.hits++; evs.push(Object.assign({ type: 'hit', region: regionOf(c.point[1] - tg.y) }, base));
        }
      }
      at.prev = pts.map(p => p.slice()); for (const tg of targets) at.tp.set(tg.id, [tg.x, tg.y, tg.z]);
      at.t = t1;
      if (at.hits >= at.maxHits) { at.state = 'done'; cm.attacks.delete(at.attackId); }                  // acertou o que podia: o resto do golpe não conta mais
      else if (at.t >= at.dur - 1e-9) finish(at, evs);                                                   // terminou sem acertar: erro
      at.events.push(...evs); return evs;
    };

    /* ----- tiros: um attackId por disparo; todas as balas que acertam a mesma entidade somam o dano e geram UMA reação ----- */
    cm.beginShot = function (attackerId, meta) { const id = cm.nextId++, s = { attackId: id, attacker: attackerId, meta: meta || null, ents: new Map(), pellets: 0 }; cm.shots.set(id, s); cm.stats.shots++; return id; };
    cm.shotHit = function (attackId, entityId, dmg, hit, ref) {
      const s = cm.shots.get(attackId); if (!s) return false; s.pellets++;
      let e = s.ents.get(entityId); if (!e) { e = { dmg: 0, hit, ref, pellets: 0, best: -1 }; s.ents.set(entityId, e); }
      e.dmg += dmg; e.pellets++; if (dmg > e.best) { e.best = dmg; e.hit = hit; }       // o ponto/região vem da bala mais forte (tiro na cabeça vence)
      return true;
    };
    cm.endShot = function (attackId, fn) {
      const s = cm.shots.get(attackId); const out = []; if (!s) return out; cm.shots.delete(attackId);
      for (const [ent, e] of s.ents) {
        if (!cm.claim(attackId, ent)) continue;
        const region = e.hit && e.hit.y !== undefined && e.ref && e.ref.y !== undefined ? regionOf(e.hit.y - e.ref.y) : (e.hit && e.hit.region) || 'chest';
        const rec = { type: 'hit', kind: 'shot', attackId, attacker: s.attacker, entity: ent, region, point: e.hit ? [e.hit.x, e.hit.y, e.hit.z] : null, dmg: e.dmg, pellets: e.pellets, ref: e.ref, hit: e.hit };
        cm.stats.hits++; out.push(rec); if (fn) fn(ent, rec);
      }
      return out;
    };
    return cm;
  }

  const CharCombat = create(); CharCombat.create = create; CharCombat.CFG = CFG; CharCombat.ATTACKS = ATTACKS; CharCombat.regionOf = regionOf; CharCombat.sweepSphereCyl = sweepSphereCyl; CharCombat.occluded = occluded; CharCombat.enabled = true;

  /* ================================================================ cola com o jogo (só no navegador/Electron; no editor/Node nada disso roda)
     Pontos de ligação (cada um é UMA chamada): weapons.js — updateWeapons (soco desarmado + CharCombat.game.update), meleeAttack (faca/katana), fireWeapon (beginShot/shotHit/endShot);
     ped-ai.js — soco do pedestre (npcStart). player-model.js toca weapons.meleeClip também desarmado. Sem o módulo, valem o golpe instantâneo e o tiro de antes. */
  const G = { list: [], combo: 0, comboT: 0, last: null };
  const inGame = () => typeof window !== 'undefined' && !window.NEON_EDITOR && typeof player !== 'undefined' && typeof THREE !== 'undefined';
  const _v = typeof THREE !== 'undefined' ? new THREE.Vector3() : null;
  const bonePos = (a, limb) => { const b = a && a.bones && a.index && a.bones[a.index[limb]]; if (!b) return null; _v.setFromMatrixPosition(b.matrixWorld); return [_v.x, _v.y, _v.z]; };
  const clipDur = (name, d) => { const c = typeof findClip === 'function' ? findClip(name) : null; return c && c.duration ? c.duration : d; };
  const lying = n => n.ph === 'down' || n.ph === 'dead' || (n.ph === 'hit' && !n.air);

  /* pontos rastreados do atacante: mão (e ponta da lâmina à frente, para faca/katana) */
  function samplePoints(att) {
    const a = att.actor; if (!a || !a.group) return null; a.group.updateMatrixWorld(true);
    /* os clips de soco do SA alternam a mao que ataca; rastreia as duas maos (dedupe por attackId evita dano duplo) */
    const hand = bonePos(a, att.limb); if (!hand) return null; const pts = [hand];
    if (att.bothHands) { const o = bonePos(a, att.limb === 'rhand' ? 'lhand' : 'rhand'); if (o) pts.push(o); }
    if (att.blade) { const fx = Math.sin(att.yawNow()), fz = Math.cos(att.yawNow()); pts.push([hand[0] + fx * att.blade, hand[1], hand[2] + fz * att.blade]); }
    return pts;
  }
  function playerTargets(out) {
    out.length = 0; if (typeof forNear !== 'function') return out;
    forNear(player.x, player.z, 3.2, o => {
      if (o.ph === 'dead' || o === player) return; const id = G.entityId(o);
      out.push({ id, x: o.x, y: o.y !== undefined ? o.y : (typeof Hq === 'function' ? Hq(o.x, o.z) : 0), z: o.z, r: o.r || CFG.TARGET_R, h: CFG.TARGET_H, lying: lying(o), blocking: !!o.blocking, yaw: o.h, ref: o });
    });
    return out;
  }
  const _tg = [];
  G.apply = function (ev, att) {
    const n = ev.ref, st = CharCombat.stats;
    if (ev.type === 'hit') {
      CharCombat.applyOnce(ev, () => {
        if (att.kind === 'npc') {                                    // NPC acertou o jogador
          if (typeof player === 'undefined' || player.car || player.dead) return;
          if (typeof hurt === 'function') hurt(ev.dmg, 'Briga com pedestre');
          const nx = ev.normal[0], nz = ev.normal[2];
          if (player.dead || typeof Balance === 'undefined' || !Balance.playerHit([-nx * 1.3, -nz * 1.3], { body: ev.region === 'head' ? 'head' : ev.region === 'legs' ? 'pelvis' : ev.region, frac: 0.5 })) player.stun = Math.max(player.stun || 0, 0.25);
          if (typeof shake !== 'undefined') shake = Math.max(shake, 0.25);
          return;
        }
        if (n && n.isOfficer) { if (typeof crime === 'function') crime(2, 'agressão a policial', true); if (typeof hitMarker === 'function') hitMarker(false); return; }
        if (n && typeof npcShot === 'function') npcShot(n, ev.dmg, { x: ev.point[0], y: ev.point[1], z: ev.point[2] });   // dano e reação localizada: só aqui, uma vez por (attackId, entidade)
        if (typeof puff === 'function') puff(ev.point[0], ev.point[1], ev.point[2], 0xaa2222, 0.4, 0.3);
        if (typeof hitMarker === 'function') hitMarker(ev.region === 'head');
        if (typeof crime === 'function' && !att.crimed) { att.crimed = true; crime(1, 'agressão', true); }
        if (typeof shake !== 'undefined') shake = Math.max(shake, 0.1 + 0.2 * ev.intensity);
      });
    } else if (ev.type === 'block' && typeof puff === 'function') puff(ev.point[0], ev.point[1], ev.point[2], 0xcfcfcf, 0.3, 0.2);
    G.last = ev;
  };
  function startAttack(att, def, kind) {
    const a = CharCombat.start(kind === 'npc' ? 'npc:' + att.n.id : 'player', def, {});
    att.attack = a; att.kind = kind; G.list.push(att); return att;
  }
  /* soco do jogador desarmado: combo de 3 golpes; a janela fica na parte do clipe em que a mão estica */
  G.punch = function () {
    if (!CharCombat.enabled || !inGame() || !player.actor) return false;
    const names = ['punch1', 'punch2', 'punch3']; G.combo = G.comboT > 0 ? (G.combo + 1) % 3 : 0; G.comboT = 1.2;
    const base = ATTACKS[names[G.combo]], dur = clipDur(base.clip, base.dur), def = Object.assign({}, base, { dur });
    weapons.cooldown = dur * 0.85; weapons.meleeClip = base.clip; weapons.meleeT = dur; weapons.meleeId = (weapons.meleeId || 0) + 1;
    startAttack({ actor: player.actor, limb: base.limb, bothHands: true, yawNow: () => player.h, origin: () => [player.x, player.y + 1.3, player.z] }, def, 'player');
    if (typeof npcPanic === 'function') npcPanic(player.x, player.z, 14);
    return true;
  };
  /* faca/katana: o mesmo mecanismo com a lâmina (mão + ponta à frente), alvos até 2 por golpe */
  G.melee = function (w, A) {
    if (!CharCombat.enabled || !inGame() || !player.actor) return false;
    const dur = weapons.meleeT || 0.6, def = { name: w.name || 'melee', dur, win: [[0.2, 0.6]], dmg: A.dmg, intensity: 0.7, reach: (A.reach || 1.4) + 0.5, radius: CFG.BLADE_R + 0.05, tipRadius: CFG.BLADE_R + 0.05, maxHits: 2, kind: 'blade' };
    startAttack({ actor: player.actor, limb: 'rhand', blade: (A.reach || 1.4) * 0.6, yawNow: () => player.h, origin: () => [player.x, player.y + 1.3, player.z] }, def, 'player');
    if (typeof npcPanic === 'function') npcPanic(player.x, player.z, 14);
    return true;
  };
  /* soco do pedestre (ped-ai.js, confront): a mão dele varre o corpo do jogador, e erra se o jogador sai do caminho */
  G.npcStart = function (n, clip) {
    if (!CharCombat.enabled || !inGame() || !n.actor || n._cc) return false;
    const dur = clipDur(clip, 0.7), base = ATTACKS.punch1, def = { name: 'npc-punch', dur, win: [[0.22, 0.6]], dmg: 4 + Math.random() * 4, intensity: 0.4, reach: 1.9, radius: CFG.HAND_R + 0.02, maxHits: 1, kind: 'punch' };
    n._cc = startAttack({ n, actor: n.actor, limb: 'rhand', bothHands: true, yawNow: () => n.h, origin: () => [n.x, (n.y || 0) + 1.3, n.z] }, def, 'npc'); n._cc.owner = n; return true;
  };
  G.entityId = o => o.isOfficer ? 'officer:' + (o.id || 'x') : 'npc:' + (o.id !== undefined ? o.id : (o._ccid || (o._ccid = 'n' + Math.random().toString(36).slice(2, 8))));
  G.owns = n => !!(n && n._cc && n._cc.attack && n._cc.attack.state === 'active');
  /* a cada quadro (updateWeapons): amostra a pose já escrita, varre e aplica */
  G.update = function (dt) {
    if (!inGame()) return; G.comboT = Math.max(0, G.comboT - dt);
    for (let i = G.list.length - 1; i >= 0; i--) {
      const att = G.list[i], a = att.attack; let drop = false;
      if (a.state !== 'active') drop = true;
      else {
        const dead = att.kind === 'npc' ? (att.n.ph === 'dead' || att.n.ph === 'hit' || att.n.ph === 'down' || att.n.ph === 'flinch' || att.n.ph === 'stumble' || att.n.bal || att.n.rag || !att.n.actor) : (player.dead || player.car || player.stun > 0 || player.trans);
        if (dead) { CharCombat.cancel(a, 'interrupt'); drop = true; }
        else {
          const pts = samplePoints(att); if (!pts) { CharCombat.cancel(a, 'no-pose'); drop = true; }
          else {
            let tg; if (att.kind === 'npc') { tg = _tg; tg.length = 0; if (!player.car && !player.dead) tg.push({ id: 'player', x: player.x, y: player.y, z: player.z, r: 0.34, h: CFG.TARGET_H, ref: player }); } else tg = playerTargets(_tg);
            const evs = CharCombat.step(a, dt, pts, tg, inGame() && typeof CharCollide !== 'undefined' ? CharCollide.gameWorld : null, { origin: att.origin() });
            for (const ev of evs) G.apply(ev, att);
            if (a.state !== 'active') drop = true;
          }
        }
      }
      if (drop) { G.list.splice(i, 1); if (att.n) att.n._cc = null; }
    }
  };

  CharCombat.game = G;
  if (typeof module === 'object' && module.exports) module.exports = CharCombat; else scope.CharCombat = CharCombat;
})(typeof window !== 'undefined' ? window : globalThis);
