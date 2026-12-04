/* NEON COAST — Queda do piloto de moto.
   A física (car-physics-core.js: bikeFall/bikeHit) decide QUANDO a moto cai (batida, lowside/highside, empinar demais, tombo, pouso ruim) e
   deixa o evento em p.fallEv (causa, velocidade de ejeção, energia, dano). Aqui o jogo tira o piloto da moto:
   • trânsito e policiais (c.driver / c.rider): viram um pedestre arremessado pelo mesmo `knock` do atropelamento (voa, cai, levanta, foge
     ou morre pela energia), a moto fica sem IA, parada deitada, e some depois de um tempo se estiver longe;
   • jogador: sai da moto com a velocidade dela (trans 'thrown': voa, cai no chão, levanta), leva dano pela energia e pode morrer;
   • antispam: no máximo BIKE_CRASH.maxActive pilotos caídos ao mesmo tempo (moto sempre cai, o piloto some se passar disso ou se está longe);
   • levantar a moto: F perto de uma moto tombada a levanta (bikePickUp) e em seguida o jogador monta nela. */
'use strict';
const BIKE_CRASH = { maxActive: 8, farDist: 110, wreckLife: 75, wreckFar: 45 };

/* a moto leva um piloto "de verdade" (trânsito, polícia, moto sequestrada): ai ligado e ninguém tirou o piloto ainda */
const bikeRiderPresent = c => !!(c.ai && !c.driverGone);
function bikeHideRider(c) {
  c.riderSrc = c.rider || c.driver || null;                       // ator sentado (a pose do ragdoll começa nele)
  if (c.driver) c.driver.group.visible = false;
  if (c.rider) c.rider.group.visible = false;
  c.driverGone = true;
}
const bikeEjectedActive = () => { let n = 0; for (const q of peds) if (q.bikeEjected && (q.ph === 'hit' || q.ph === 'down' || q.ph === 'getup' || q.ph === 'dead')) n++; return n; };

/* ponto único: a moto c acabou de cair (ev vem de CarPhysics.bikeFall) */
function bikeApplyFall(c, ev) {
  if (!c || !ev) return;
  if (c === player.car) { playerThrown(c, ev); return; }
  const rider = ev.rider && bikeRiderPresent(c) && !(player.trans && player.trans.c === c);
  if (rider) { npcRiderEject(c, ev); c.wreck = true; c.wreckT = 0; }
  // sem piloto: a moto deita sozinha e fica ali (parada, sem IA)
  c.ai = false; c.chase = false; c.fleeT = 0; c.surrenderT = undefined; c.angryT = undefined; c.parked = true; c.claimedBy = null;
  if (c.physics) c.physics.rest = null;
}

/* piloto NPC: sai da moto como pedestre arremessado (knock) e o jogo continua a partir daí (cai, levanta e foge, ou morre) */
function npcRiderEject(c, ev) {
  const skin = c.rider ? c.rider.type : (typeof driverSkin === 'function' ? driverSkin(c) : null);
  bikeHideRider(c);
  if (typeof makeNpc !== 'function' || !npcsReady) return null;
  if (Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > BIKE_CRASH.farDist || bikeEjectedActive() >= BIKE_CRASH.maxActive) return null;   // longe ou muita gente caída: só a moto fica
  const seat = vehSeatWorld(c), n = makeNpc({ x: seat.x, z: seat.z, mode: 'walker', skin });
  n.bikeEjected = true; n.fromBike = c; n.h = c.h;
  const src = c.riderSrc;                                                           // o ragdoll nasce na pose sentada do piloto, no banco
  if (src && src.group && typeof animateActor === 'function') { n.actor.group.position.copy(src.group.position); n.actor.group.scale.copy(src.group.scale); n.actor.group.rotation.y = c.h; animateActor(n.actor, 0.1, 'sit', 0); n.actor.group.updateMatrixWorld(true); }
  let loss = ev.hp * 1.2;
  if (ev.dv >= 24 && Math.random() < 0.7) loss = Math.max(loss, 200);             // a mais de ~85 km/h quase sempre fatal
  knock(n, ev.vx, ev.vz, ev.speed, null, loss);                                    // car=null: o crime é decidido aqui, não no atropelamento de pedestre
  n.y = Math.max(npcGround(n), seat.y - 0.85); n.vy = ev.vy; n.air = true;
  if (!n.rag && (ev.soft || ev.cause === 'low') && !n.dead && hasClip('BIKE_fall_off')) {      // escorregou da moto (sem ser lançado): a queda gravada do GTA
    n.h = c.h; n.getupClip = 'getup'; n.clipRestart = true; npcPlay(n, 'BIKE_fall_off', false, 1, 0.05);
  }
  const byPlayer = !!(ev.other && player.car && ev.other === player.car);
  if (typeof aiEvent === 'function') aiEvent(ev.cause === 'car' ? (n.dead ? 'dead' : 'runover') : 'crash', n.x, n.z, { src: n, player: byPlayer });
  if (byPlayer && n.dead) crime(3, 'atropelamento fatal', true);
  if (typeof emsCall === 'function' && (n.dead || loss >= 10)) emsCall(n.x, n.z, n.dead ? 22 : 9);
  return n;
}

/* jogador: sai da moto com a velocidade dela (o resto é updatePlayerThrown, chamado por updateVehicleTransition) */
function playerThrown(c, ev) {
  const a = player.actor;
  if (!ev.rider || !a || player.dead || (player.trans && player.trans.c === c)) return;
  const seat = vehSeatWorld(c), gy = carGroundHeight(seat.x, seat.z);
  player.car = null; player.mesh.visible = true;
  const sp = ev.spawn;                                            // ponto de saída diferente do banco (capotado: pela porta que ficou para cima)
  player.x = sp ? sp.x : seat.x; player.z = sp ? sp.z : seat.z; player.y = sp ? Math.max(carGroundHeight(sp.x, sp.z), sp.y) : Math.max(gy, seat.y - 0.85);
  player.vx = ev.vx * 0.9; player.vz = ev.vz * 0.9; player.vy = ev.vy; player.mv = 0;
  const slide = ev.soft || ev.cause === 'low', fromFront = Math.sin(c.h) * ev.vx + Math.cos(c.h) * ev.vz < 0, vl = Math.hypot(ev.vx, ev.vz) || 1;
  let clip = fromFront ? 'KO_skid_back' : 'KO_skid_front', getup = fromFront ? 'getup' : 'getup_front';
  player.h = Math.atan2(fromFront ? -ev.vx / vl : ev.vx / vl, fromFront ? -ev.vz / vl : ev.vz / vl);
  if (slide && findClip('BIKE_fall_off')) { clip = 'BIKE_fall_off'; getup = 'getup'; player.h = c.h; }
  if (!findClip(clip)) clip = 'FALL_fall';
  if (!findClip(getup)) getup = 'getup';
  player.trans = { kind: 'thrown', c, phase: 'fly', t: 0, clip, getup, downT: clamp(1.1 + ev.hp * 0.05, 1.1, 4.5) };
  a.group.visible = true; a.group.scale.setScalar(1);
  // ragdoll físico (ragdoll.js) a partir da pose sentada na moto; sem orçamento cai no arremesso antigo com clipe
  const ragOk = typeof Ragdoll !== 'undefined' && !player.dead && (a.group.position.set(player.x, player.y + a.footOffset, player.z), a.group.rotation.y = c.h, typeof animateActor === 'function' && animateActor(a, 0.1, 'sit', 0), Ragdoll.playerBegin(player.trans, a, player.vx, ev.vy, player.vz, ev.speed));
  if (!ragOk && findClip(clip)) { a.ap.play(clip, { loop: false, fade: 0.05, restart: true }); a.ap.speed = 1.15; a.ap.update(0.001); }
  player.stun = Math.max(player.stun, 0.5);
  shake = Math.max(shake, Math.min(1, ev.dv / 20));
  let loss = ev.hp * 0.7; if (ev.dv >= 24 && Math.random() < 0.7) loss = 999;
  if (typeof aiEvent === 'function') aiEvent('crash', c.x, c.z);
  if (typeof emsCall === 'function' && loss >= 8) emsCall(player.x, player.z, loss);
  if (typeof hurt === 'function') hurt(loss, ev.hurtMsg || 'Queda de moto');
  if (player.dead) player.y = gy;
  else if (typeof toast === 'function') toast(ev.toastMsg || 'Você caiu da moto!', 1600);
}
/* a cada quadro enquanto dura: voa (balística como o knock dos NPCs), desliza, fica caído e levanta (o mesmo getup do roubo de carro) */
function updatePlayerThrown(dt) {
  const tr = player.trans, a = player.actor;
  if (player.dead || !a) { if (typeof Ragdoll !== 'undefined') Ragdoll.playerRelease(tr); player.trans = null; player.stun = 0; player.mesh.visible = true; return; }
  if (tr.rag && Ragdoll.playerUpdate(tr, a, dt)) return;                 // ragdoll físico: voa, rola, repousa, levanta em 'recovery'
  tr.t += dt; player.stun = Math.max(player.stun, 0.3);
  let air = false;
  if (tr.phase === 'fly' || tr.phase === 'down') {
    player.vy -= 9.8 * dt;
    const ox = player.x, oz = player.z, q = { x: ox + player.vx * dt, z: oz + player.vz * dt };
    if (pushOut(q, 0.5, nearby(q.x, q.z))) { player.vx *= -0.3; player.vz *= -0.3; }
    if (Hq(q.x, q.z) < -1.6) { q.x = ox; q.z = oz; player.vx = player.vz = 0; }
    player.x = q.x; player.z = q.z;
    const gy = carGroundHeight(player.x, player.z); air = player.y > gy + 0.02 || player.vy > 0; player.y += player.vy * dt;
    if (player.y <= gy) { player.y = gy; player.vy = player.vy < -2 ? -player.vy * 0.2 : 0; const f = Math.exp(-dt * 3.2); player.vx *= f; player.vz *= f; }
    if (tr.phase === 'fly' && tr.t > 0.4 && Math.hypot(player.vx, player.vz) < 0.5 && player.y <= gy + 0.03) { tr.phase = 'down'; tr.t = 0; }
    if (tr.phase === 'down' && tr.t >= tr.downT) { const m = matchLying(a, player.h, tr.getup); player.x = m.x; player.z = m.z; player.h = m.h; tr.phase = 'getup'; tr.t = 0; air = false; }
  }
  const gy = carGroundHeight(player.x, player.z);
  if (tr.phase === 'getup') player.y = gy;
  a.group.position.set(player.x, player.y + a.footOffset, player.z); a.group.rotation.y = player.h; a.ap.update(dt);
  if (!air) plantOnGround(a, player.y);
  player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
  if (tr.phase === 'getup' && tr.t >= (findClip(tr.getup) || { duration: 1.37 }).duration * 0.95) {
    const p = { x: player.x, z: player.z }; pushOut(p, 0.5, nearby(p.x, p.z));
    player.x = p.x; player.z = p.z; player.y = gy; player.vx = player.vz = player.vy = 0; player.mv = 0; player.trans = null; player.stun = 0;
  }
}

/* F perto de moto tombada: levanta (parada deitada -> em pé) e então o jogador monta. true = tratou o pedido. */
function bikePickUp(c) {
  const p = c && c.physics; if (!p || !p.bike || !p.bikeState || p.bikeState === 'riding') return false;
  if (!(p.raiseT > 0)) {
    if (!CarPhysics.bikeRaise(c)) { if (typeof toast === 'function') toast('Espere a moto parar', 1200); return true; }
    if (typeof toast === 'function') toast('Levantando a moto...', 1400);
  }
  c.raiseEnter = true; return true;
}
/* por quadro: motos caídas de NPC somem depois de um tempo se estão longe/fora de vista; moto levantada pelo jogador abre o embarque */
function updateBikeCrashes(dt) {
  const px = player.car ? player.car.x : player.x, pz = player.car ? player.car.z : player.z;
  for (let i = cars.length - 1; i >= 0; i--) {
    const c = cars[i], p = c.physics; if (!p || !p.bike) continue;
    if (c.wreck && p.bikeState !== 'riding' && c !== player.car) {
      c.wreckT = (c.wreckT || 0) + dt;
      if (c.wreckT > BIKE_CRASH.wreckLife && !c.personal && Math.hypot(c.x - px, c.z - pz) > BIKE_CRASH.wreckFar && !(typeof inCamView === 'function' && inCamView(c.x, c.z))) { removeCar(c); continue; }
    }
    if (c.raiseEnter && p.bikeState === 'riding') {
      c.raiseEnter = false; c.wreck = false;
      if (!player.car && !player.trans && !player.dead && Math.hypot(player.x - c.x, player.z - c.z) < 5 && typeof startEnterCar === 'function') startEnterCar(c);
    }
  }
}
