/* NEON COAST — interações do personagem com o veículo, vindas do Vehicle Studio: âncoras (entrada, mãos, pés, passageiro, câmeras,
   faróis, lanternas e escapamento), volante que gira, estado do jogador e eventos.
   Âncoras ficam na definição (man.anchors); o volante e o ângulo da porta ficam nos reparos do modelo (man.steering, man.door.angle).
   Veículo sem nada disso se comporta como antes. Só define funções: não faz nada enquanto o laço do jogo não roda (editor).

   Eventos: VehicleEvents.on('OnVehicleEntered' | 'OnVehicleExited' | 'OnDoorOpened' | 'OnEngineStarted', fn) -> função que cancela.
   fn recebe { car, id }; OnVehicleEntered/OnEngineStarted são do jogador, OnDoorOpened vale para qualquer porta aberta. */
'use strict';

const VehicleEvents = (() => {
  const list = new Map();
  return {
    on(name, fn) {
      if (!list.has(name)) list.set(name, new Set());
      list.get(name).add(fn);
      return () => list.get(name).delete(fn);
    },
    emit(name, car) {
      for (const fn of list.get(name) || []) {
        try { fn({ car, id: car && car.modelId || null }); } catch (error) { console.error(error); }   // quem escuta não derruba o jogo
      }
    }
  };
})();

const vehMan = c => { const t = c && c.modelId && vehReady[c.modelId]; return t ? t.man : null; };
const vehAnchor = (c, name) => { const man = vehMan(c); return man && man.anchors && man.anchors[name] || null; };

/* ---------- volante ---------- */
const VEH_STEER_RATIO = 5, VEH_STEER_TILT = 20;
/* eixo da coluna: aponta do volante para o motorista (para trás e para cima) */
function vehicleSteerAxis(steering) {
  const t = THREE.MathUtils.degToRad(steering.tilt ?? VEH_STEER_TILT);
  return new THREE.Vector3(0, Math.sin(t), -Math.cos(t));
}
/* giro do volante para um esterço das rodas (positivo = esquerda = anti-horário para quem dirige) */
const vehicleSteerAngle = (steering, steer) => clamp((steer || 0) * (steering.ratio ?? VEH_STEER_RATIO), -Math.PI * 1.5, Math.PI * 1.5);
/* separa as faixas do volante: devolve { body, wheel } com os MESMOS vértices (só os triângulos mudam de malha), ou null */
function vehicleSteeringSplit(body, steering) {
  const count = body.attributes.position.count;
  const ranges = (steering && steering.ranges || []).filter(r => r.mesh === 'body' && r.verts === count);   // modelo reconvertido: ignorado
  if (!ranges.length) return null;
  const owner = new Uint8Array(count);
  for (const r of ranges) owner.fill(1, r.start, r.start + r.count);
  const split = want => {
    const out = new THREE.BufferGeometry(), index = body.index.array, kept = [];
    for (const [name, attribute] of Object.entries(body.attributes)) out.setAttribute(name, attribute);
    for (const g of body.groups) {
      const start = kept.length;
      for (let i = g.start; i + 2 < g.start + g.count; i += 3) if (owner[index[i]] === want) kept.push(index[i], index[i + 1], index[i + 2]);
      if (kept.length > start) out.addGroup(start, kept.length - start, g.materialIndex);
    }
    out.setIndex(new THREE.BufferAttribute(new Uint32Array(kept), 1));
    out.boundingBox = body.boundingBox; out.computeBoundingSphere();
    return kept.length ? out : null;
  };
  const wheel = split(1), rest = wheel && split(0);
  return rest ? { body: rest, wheel } : null;
}

/* ---------- mãos e pés (IK) sobre a animação de sentado ---------- */
const VEH_LIMBS = { 'hand-left': 'lhand', 'hand-right': 'rhand', 'foot-left': 'lfoot', 'foot-right': 'rfoot' };
const VEH_HAND_TURN = 1.2;                                            // as mãos acompanham o volante até ~70°; depois deslizam
/* modelo com volante marcado mas sem âncoras de mão: as mãos vão às 9 e 3 horas do aro (o volante gira com o esterço) */
function vehicleDerivedHands(man) {
  const s = man && man.steering, ctr = s && s.pivot; if (!ctr || man.kind === 'bike') return null;
  const axis = vehicleSteerAxis(s), u = new THREE.Vector3(1, 0, 0), v = new THREE.Vector3().crossVectors(axis, u), r = s.radius || 0.17, a = THREE.MathUtils.degToRad(-15), at = x => new THREE.Vector3().fromArray(ctr).addScaledVector(u, r * Math.cos(a) * x).addScaledVector(v, r * Math.sin(a)).toArray();
  return { 'hand-left': at(1), 'hand-right': at(-1) };
}
function vehicleLimbTargets(c) {
  const man = vehMan(c), anchors = (man && man.anchors) || vehicleDerivedHands(man), ped = c._vi;
  if (!anchors) return null;
  const out = [];
  for (const [name, chain] of Object.entries(VEH_LIMBS)) {
    if (!anchors[name]) continue;
    const point = new THREE.Vector3().fromArray(anchors[name]);
    if (ped && name === 'foot-right') point.add(new THREE.Vector3(0.07 * ped.brk, -0.035 * ped.thr - 0.04 * ped.brk, 0.02 * ped.thr));      // pé direito: acelerador afunda, freio vai para o lado do pedal
    if (man.steering && chain.endsWith('hand')) {
      const pivot = new THREE.Vector3().fromArray(man.steering.pivot);
      const angle = clamp(vehicleSteerAngle(man.steering, c.steer), -VEH_HAND_TURN, VEH_HAND_TURN);
      point.sub(pivot).applyAxisAngle(vehicleSteerAxis(man.steering), angle).add(pivot);
    }
    out.push({ chain, point });
  }
  return out.length ? out : null;
}
/* chamado depois de posicionar o personagem sentado: leva mãos e pés até os pontos marcados */
function applySeatIk(a, c) {
  const targets = typeof animIkApply === 'function' && vehicleLimbTargets(c);
  if (!targets) return;
  const tilt = c.mesh.userData.tilt;
  tilt.updateWorldMatrix(true, false);
  animIkApply(a, { ik: targets.map(t => ({ chain: t.chain, weight: [[0, 1]], target: { space: 'world', pos: tilt.localToWorld(t.point).toArray() } })) }, 0);
}

/* ---------- passageiro: só nos veículos com o banco do passageiro marcado (e não limitados a 1 lugar) ---------- */
const VEH_PASSENGER_CHANCE = 0.5;
function vehicleHasPassengerSeat(c) {
  const man = vehMan(c);
  return !!(man && man.kind !== 'bike' && man.anchors && man.anchors['seat-passenger'] && man.seatCount !== 1);
}
function updateNpcPassenger(c, near, dt) {
  if (c.hasPassenger === undefined) {
    if (!vehicleHasPassengerSeat(c) || c.cop || c.ems || c.unit) return;
    c.hasPassenger = Math.random() < VEH_PASSENGER_CHANCE;
  }
  if (!c.hasPassenger || c.driverGone) return;
  if (near && !c.passenger && typeof pedestrianTypes !== 'undefined' && pedestrianTypes.length) {
    const a = makeActor(pedestrianTypes[Math.floor(Math.random() * pedestrianTypes.length)], true);
    a.clips = { sit: 'CAR_sit' };
    seatActor(a, c.mesh.userData.tilt, vehAnchor(c, 'seat-passenger'), 1);
    c.passenger = a;
  }
  if (c.passenger) {
    c.passenger.group.visible = near;
    if (near) { c.passenger.setLod(2); animatePassenger(c.passenger, c, dt); }
  }
}
/* passageiro sentado: pelve no banco marcado, tronco com a inércia do carro, pés nos pedais (espelho do motorista) e mãos nas coxas */
function animatePassenger(a, c, dt) {
  animateActor(a, dt, 'sit', 0);
  const anchor = vehAnchor(c, 'seat-passenger'), parent = a.group.parent; if (!anchor || !parent) return;
  a.group.position.set(0, 0, 0); parent.updateWorldMatrix(true, true);
  const pelvis = new THREE.Vector3().setFromMatrixPosition(a.bones[a.index.pelvis].matrixWorld); parent.worldToLocal(pelvis);
  a.group.position.set(anchor[0] - pelvis.x, anchor[1] - pelvis.y, anchor[2] - pelvis.z);
  if (typeof VehicleInteractions !== 'undefined' && VehicleInteractions.game) VehicleInteractions.game.seatLean(a, c, dt, true);
  applyPassengerIk(a, c, anchor);
}
function applyPassengerIk(a, c, seat) {
  const anchors = vehMan(c)?.anchors, drv = vehicleSeat(c);
  if (typeof animIkApply !== 'function' || !anchors || !anchors['foot-left'] || !anchors['foot-right']) return;
  const tilt = c.mesh.userData.tilt, rest = (dx, dz) => [seat[0] + dx, seat[1] + 0.1, seat[2] + dz], targets = [
    ['lfoot', [seat[0] + anchors['foot-left'][0] - drv[0], seat[1] + anchors['foot-left'][1] - drv[1], seat[2] + anchors['foot-left'][2] - drv[2]]],
    ['rfoot', [seat[0] + anchors['foot-right'][0] - drv[0], seat[1] + anchors['foot-right'][1] - drv[1], seat[2] + anchors['foot-right'][2] - drv[2]]],
    ['lhand', rest(0.17, 0.26)], ['rhand', rest(-0.17, 0.26)]];
  tilt.updateWorldMatrix(true, false);
  animIkApply(a, { ik: targets.map(([chain, p]) => ({ chain, weight: [[0, 1]], target: { space: 'world', pos: tilt.localToWorld(new THREE.Vector3().fromArray(p)).toArray() } })) }, 0);
}
/* o motorista saiu (ou o jogador assumiu): o passageiro desce pelo outro lado e foge */
function dropPassenger(c) {
  const a = c.passenger;
  if (a && a.group.parent) a.group.parent.remove(a.group);
  c.passenger = null; c.hasPassenger = false;
  if (!a || typeof npcsReady === 'undefined' || !npcsReady) return;
  c.mesh.updateMatrixWorld(true);
  const w = c.mesh.localToWorld(new THREE.Vector3(-(c.cr + 0.6), 0, vehAnchor(c, 'seat-passenger')?.[2] || 0));
  const p = { x: w.x, z: w.z };
  pushOut(p, 0.5, nearby(p.x, p.z));
  const n = makeNpc({ x: p.x, z: p.z, mode: 'walker', skin: a.type });
  n.ph = 'panic'; n.panicT = R2(6, 10); n.t = 0; n.fx = c.x; n.fz = c.z; n.cower = false;
}

/* ---------- faróis, lanternas e escapamento ---------- */
const VEH_GLOWS = [['headlight-left', 0xfff1c4, 0.75], ['headlight-right', 0xfff1c4, 0.75], ['taillight-left', 0xff2a1a, 0.45], ['taillight-right', 0xff2a1a, 0.45]];
const vehicleEngineRunning = c => c === player.car ? vehicleCabinEngineOn(c) : !!(c.engineRunning || (c.ai && !c.parked && !c.driverGone));
function updateVehicleGlows(c, running, dt) {
  const light = c === player.car ? vehicleCabinHeadlightIntensity(c, nightF) : running ? nightF : 0;
  let glows = c.glows;
  if (!glows) {
    if ((light < 0.2 && c !== player.car) || !VEH_GLOWS.some(([name]) => vehAnchor(c, name))) return;
    glows = c.glows = [];
    for (const [name, color, size] of VEH_GLOWS) {
      const at = vehAnchor(c, name);
      if (!at) continue;
      const front = name.startsWith('head');
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sprite.position.set(at[0], at[1], at[2] + (front ? 0.08 : -0.08));       // um pouco para fora, para a lataria não cortar
      sprite.userData = { front, size };
      c.mesh.userData.tilt.add(sprite);
      glows.push(sprite);
    }
  }
  const lost = (c.speed - (c.glowSpeed ?? c.speed)) / Math.max(dt, 0.001);
  c.glowSpeed = c.speed;
  const braking = c === player.car ? !!(keys.Space || vehicleCabinParked(c) || (keys.KeyS && c.speed > 0.5)) : lost < -3;
  for (const s of glows) {
    const { front, size } = s.userData, broken = c.dmg && (front ? c.dmg.front : c.dmg.rear) > 0.6;
    s.visible = !broken && (light > 0.2 || (!front && braking));
    s.material.opacity = front ? light : braking ? 1 : light * 0.55;
    s.scale.setScalar(size * (!front && braking ? 1.5 : 1));
  }
}
const EXHAUST = { list: [], next: 0 };
function spawnExhaust(c, at) {
  if (!EXHAUST.list.length) {
    for (let i = 0; i < 32; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0x9a9a9a, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false; s.userData = { life: 0, v: new THREE.Vector3() };
      scene.add(s); EXHAUST.list.push(s);
    }
  }
  const s = EXHAUST.list[EXHAUST.next = (EXHAUST.next + 1) % EXHAUST.list.length], tilt = c.mesh.userData.tilt;
  tilt.updateWorldMatrix(true, false);
  tilt.localToWorld(s.position.fromArray(at));
  s.userData.v.set(-Math.sin(c.h) * 1.2 + (Math.random() - 0.5) * 0.3, 0.35, -Math.cos(c.h) * 1.2 + (Math.random() - 0.5) * 0.3);
  s.userData.life = 0.8; s.visible = true;
}
function updateExhaustPuffs(dt) {
  for (const s of EXHAUST.list) {
    if (!s.visible) continue;
    const u = s.userData;
    u.life -= dt;
    if (u.life <= 0) { s.visible = false; continue; }
    s.position.addScaledVector(u.v, dt);
    s.scale.setScalar(0.18 + (0.8 - u.life) * 0.7);
    s.material.opacity = u.life * 0.4;
  }
}

/* ---------- estado do jogador e eventos ---------- */
let vehicleOccupied = null;
/* 'a_pe' | 'entrando' | 'dirigindo' | 'saindo' */
function playerVehicleState() {
  const tr = player.trans;
  if (tr && tr.kind === 'balance') return 'a_pe';                     // tropeçando a pé (balance.js)
  if (tr) return tr.kind === 'out' || tr.kind === 'jacked' || tr.kind === 'thrown' ? 'saindo' : 'entrando';
  return player.car ? 'dirigindo' : 'a_pe';
}
/* um observador só: vale para qualquer caminho (animação, saída imediata, morte, entrega do carro) */
function watchPlayerVehicle() {
  const car = player.car, previous = vehicleOccupied;
  if (car === previous) return;
  const leaving = previous && player.trans && player.trans.c === previous && (player.trans.kind === 'out' || player.trans.kind === 'jacked');
  if (leaving && !car) return;                                         // só conta como fora quando a animação termina
  vehicleOccupied = car;
  if (previous) {
    if (previous.cabin?.engineOn === undefined) previous.engineRunning = false;
    VehicleEvents.emit('OnVehicleExited', previous);
  }
  if (car) {
    VehicleEvents.emit('OnVehicleEntered', car);
    if (!car.engineRunning && vehicleCabinEngineOn(car)) { car.engineRunning = true; VehicleEvents.emit('OnEngineStarted', car); }
  }
}

/* ---------- a cada quadro ---------- */
const _steerQ = new THREE.Quaternion();
function updateVehicleInteractions(dt) {
  watchPlayerVehicle();
  if (typeof VehicleInteractions !== 'undefined' && VehicleInteractions.game) VehicleInteractions.game.tick(dt);       // aceleração dos ocupantes, pedais, capotamento (vehicle-interactions.js)
  updateExhaustPuffs(dt);
  for (const c of cars) {
    const u = c.mesh.userData, man = vehMan(c);
    if (!man) continue;
    if (c.passenger && (c.driverGone || c === player.car)) dropPassenger(c);
    else if (c === player.car && c.hasPassenger) c.hasPassenger = false;
    if (!man.steering && !man.anchors) continue;
    const near = Math.hypot(c.x - camera.position.x, c.z - camera.position.z);
    if (u.steering && near < 40) u.steering.group.quaternion.copy(_steerQ.setFromAxisAngle(u.steering.axis, vehicleSteerAngle(man.steering, c.steer)));
    if (!man.anchors) continue;
    const running = vehicleEngineRunning(c);
    if (near < 150 || c.glows) updateVehicleGlows(c, running && near < 150, dt);
    const exhaust = man.anchors.exhaust;
    if (exhaust && running && near < 45) {
      const push = c === player.car ? !!(keys.KeyW || keys.KeyS) : Math.abs(c.speed) > 1;
      c.exhaustT = (c.exhaustT || 0) - dt;
      if (c.exhaustT <= 0) { c.exhaustT = push ? 0.08 : 0.3; spawnExhaust(c, exhaust); }
    }
  }
}
