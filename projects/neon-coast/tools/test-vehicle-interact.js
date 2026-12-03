// Fase 6A, no jogo real: entrar, sair e roubar em sedã, ônibus e moto (sem ajuste e com âncoras/volante), eventos, cancelamento,
// mãos no volante, passageiro, câmeras, luzes e escape. Os ajustes são postos só na memória: nada do projeto é gravado.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-interact.js
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, vehicleDefsReady, vehicleWorkshopReady, loadPlayerOutfit(0, false)]);
  __run(0.5);
  const events = [];
  for (const name of ['OnVehicleEntered', 'OnVehicleExited', 'OnDoorOpened', 'OnEngineStarted']) VehicleEvents.on(name, () => events.push(name));
  VehicleEvents.on('OnVehicleEntered', () => { throw new Error('quem escuta não pode derrubar o jogo (esperado)'); });
  const key = (code, secs) => { keys[code] = true; __run(secs); keys[code] = false; };
  const X = roadC(3) - 4.2, Z = blockC(3);
  async function spawn(id) {
    for (const c of [...cars]) if (Math.hypot(c.x - X, c.z - Z) < 40) removeCar(c);
    const type = await loadVehicleType(id);
    const car = new Car(0x2a6fdb, X, Z, 0, false, () => makeVehicleMesh(type, 0x2a6fdb));
    applyVehDims(car, type.man); if (!cars.includes(car)) cars.push(car);
    player.car = null; player.trans = null; player.dead = false; player.hp = 100; player.stun = 0; player.mesh.visible = true;
    player.x = X + car.cr + 1.6; player.z = Z; player.y = Hq(player.x, player.z);
    __run(1);
    return car;
  }
  const wait = (find, secs, message) => { for (let i = 0; i < secs * 10; i++) { if (find()) return; __run(0.1); } check(false, message + ' (' + playerVehicleState() + ')'); };
  async function cycle(id, label) {
    const car = await spawn(id);
    events.length = 0;
    interact(); check(playerVehicleState() === 'entrando', label + ': não começou a entrar');
    wait(() => player.car === car, 12, label + ': não entrou');
    __run(0.3);
    check(playerVehicleState() === 'dirigindo' && events.includes('OnVehicleEntered') && events.includes('OnEngineStarted'), label + ': eventos de entrada ' + events);
    check(!car.mesh.userData.door || events.includes('OnDoorOpened'), label + ': porta sem evento');
    car.speed = 0; if (car.physics) car.physics.vx = car.physics.vz = 0;
    __run(0.5); interact();
    check(playerVehicleState() === 'saindo' && !events.includes('OnVehicleExited'), label + ': saiu cedo demais ' + events);
    wait(() => playerVehicleState() === 'a_pe', 8, label + ': não saiu');
    __run(0.1);
    check(events.filter(e => e === 'OnVehicleExited').length === 1, label + ': evento de saída ' + events);
    return car;
  }
  const out = {};
  const SEDAN = 'br_vincent', BUS = 'br_bus', BIKE = 'br_fcr900';
  /* sem ajuste: nada novo aparece */
  const plain = await cycle(SEDAN, 'sedã');
  check(!plain.mesh.userData.steering && !plain.glows && !vehMan(plain).anchors, 'sedã sem definição mudou');
  await cycle(BUS, 'ônibus'); await cycle(BIKE, 'moto');

  /* cancelar: F de novo e um passo novo devolvem o carro como estava */
  let car = await spawn(SEDAN);
  player.x += 3; car.driverGone = false; events.length = 0;
  interact(); __run(0.1); interact();
  check(!player.trans && !player.car && car.driverGone === false, 'F de novo não cancelou');
  interact(); __run(0.1); key('KeyS', 0.1);
  check(!player.trans && !player.car, 'andar não cancelou');
  __run(0.5); check(!events.length, 'cancelar não é entrar: ' + events);

  /* com ajustes (só na memória) */
  const type = await loadVehicleType(SEDAN), seat = type.man.seats.driver;
  const part = await spawn(SEDAN), body = type.geo.body;
  const verts = body.attributes.position.count, wheelAt = [seat[0], seat[1] + 0.32, seat[2] + 0.42];
  vehicleRepairs[SEDAN] = { wheels: {}, steering: { ranges: [{ mesh: 'body', start: 0, count: 300, verts }], pivot: wheelAt, tilt: 20, ratio: 5 },
    door: { pivot: type.man.door.pivot, offset: type.man.door.offset || [0, 0, 0], angle: 85 } };
  const s = (dx, dy, dz) => ({ pos: [seat[0] + dx, seat[1] + dy, seat[2] + dz] });
  const anchors = { 'entry-driver': { pos: [part.cr + 0.8, 0, seat[2] - 0.2] }, 'seat-passenger': { pos: [-seat[0], seat[1], seat[2]] },
    'hand-left': s(0.16, 0.34, 0.4), 'hand-right': s(-0.16, 0.34, 0.4), 'foot-left': s(0.12, -0.35, 0.6), 'foot-right': s(-0.12, -0.35, 0.6),
    'camera-cockpit': s(0, 0.68, 0.08), 'camera-hood': { pos: [0, 1.35, 1] },
    'headlight-left': { pos: [0.7, 0.7, 2.8] }, 'taillight-left': { pos: [0.7, 0.8, -2.8] }, exhaust: { pos: [-0.6, 0.35, -2.8] } };
  const ride = {};
  ride[SEDAN] = { asset: SEDAN, anchors };
  VehicleDefs.set({ version: 1, vehicles: ride });
  delete vehTypes[SEDAN]; delete vehReady[SEDAN];
  await loadVehicleType(SEDAN);
  car = await spawn(SEDAN);
  check(car.mesh.userData.steering && Math.abs(car.mesh.userData.door.open - 85 * Math.PI / 180) < 1e-6, 'volante ou abertura da porta');
  const door = doorPoint(car), local = car.mesh.worldToLocal(new THREE.Vector3(door.x, car.mesh.position.y, door.z));
  check(Math.abs(local.x - anchors['entry-driver'].pos[0]) < 0.02, 'ponto de entrada: ' + local.x);
  car = await cycle(SEDAN, 'sedã ajustado');

  interact(); wait(() => player.car === car, 12, 'voltar ao carro'); __run(0.5);
  key('KeyA', 0.4); keys.KeyA = true; __run(0.2);
  check(car.steer > 0.01 && car.mesh.userData.steering.group.quaternion.angleTo(new THREE.Quaternion()) > 0.05, 'o volante não girou: ' + car.steer);
  keys.KeyA = false; __run(1.5);
  const reach = () => Math.max(...vehicleLimbTargets(car).filter(t => t.chain.endsWith('hand')).map(t => {
    car.mesh.updateMatrixWorld(true);
    const bone = player.seat.bones[player.seat.index[t.chain]];
    return new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).distanceTo(car.mesh.userData.tilt.localToWorld(t.point.clone()));
  }));
  out.maosCm = Math.round(reach() * 100);
  check(out.maosCm < 12, 'mãos longe do volante: ' + out.maosCm + ' cm');

  /* câmeras: V passa pelas vistas marcadas e volta */
  const head = () => player.seat.bones[player.seat.index.head].scale.x;
  cycleCarCamera(); __run(0.3);
  check(carCameraView(car) === 'camera-cockpit' && camera.near < 0.2 && head() < 0.1, 'câmera interna');
  const eye = car.mesh.userData.tilt.localToWorld(new THREE.Vector3(...anchors['camera-cockpit'].pos));
  check(camera.position.distanceTo(eye) < 0.3, 'câmera longe da âncora');
  cycleCarCamera(); __run(0.2); check(carCameraView(car) === 'camera-hood' && head() === 1, 'câmera do capô');
  cycleCarCamera(); __run(0.2); check(!carCameraView(car) && camera.near === 0.5, 'câmera externa');

  /* luzes à noite e escape */
  hour = 23; keys.KeyW = true; __run(0.6); keys.KeyW = false;
  check(car.glows && car.glows.length === 2 && car.glows.every(g => g.visible), 'faróis');
  check(EXHAUST.list.some(p => p.visible), 'escapamento');
  hour = 13.5;
  car.speed = 0; if (car.physics) car.physics.vx = car.physics.vz = 0;
  __run(0.5); interact(); wait(() => playerVehicleState() === 'a_pe', 8, 'sair');

  /* passageiro e roubo: o motorista é puxado e o passageiro desce */
  car = await spawn(SEDAN);
  car.ai = true; car.parked = false; car.hasPassenger = true; car.cruise = 0;
  for (let i = 0; i < 20; i++) { updateNpcDriver(car, 5, 1 / 60); }
  check(car.driver && car.passenger, 'motorista e passageiro');
  car.triedLock = true; car.speed = 0;
  events.length = 0; interact();
  check(playerVehicleState() === 'entrando', 'não começou o roubo');
  wait(() => player.car === car, 15, 'roubo não terminou'); __run(0.3);
  check(!car.passenger && car.driverGone, 'o passageiro ficou no carro');
  check(events.includes('OnVehicleEntered') && !events.includes('OnEngineStarted'), 'carro roubado já estava ligado: ' + events);
  out.eventos = events.slice();
  out.ok = true;
  return out;
})()
