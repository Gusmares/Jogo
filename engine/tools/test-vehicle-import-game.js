// Roda dentro do jogo (cópia do projeto): o veículo importado pelo teste da interface nasce e anda. Ver test-vehicle-registry.js.
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false)]);
  paused = true; started = true; $('overlay').style.display = 'none';
  const type = await loadVehicleType('glb_ui');
  const car = new Car(0x2a6fdb, roadC(3) - 4.2, blockC(3), 0, false, () => makeVehicleMesh(type, 0x2a6fdb));
  applyVehDims(car, type.man); player.car = car;
  for (let i = 0; i < 300; i++) advanceCarPhysics(car, CarPhysics.STEP, { park: true });
  check(car.physics.grounded === 4, 'quatro rodas no chão');
  const from = car.z;
  for (let i = 0; i < 360; i++) advanceCarPhysics(car, CarPhysics.STEP, { throttle: 1 });
  renderCarPhysics(car);
  check(car.z - from > 8 && car.speed > 5, 'não andou: ' + (car.z - from) + ' m, ' + car.speed + ' m/s');
  check(car.mesh.userData.door && car.mesh.userData.wheels.length === 4, 'porta e rodas');
  return { ok: true, metros: +(car.z - from).toFixed(1) };
})()
