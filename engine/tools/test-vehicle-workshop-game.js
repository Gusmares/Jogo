// Roda dentro do jogo (cópia do projeto): o que a oficina salvou vale no carro que nasce. Ver test-vehicle-registry.js.
(async () => {
  const ID = 'pmerj_viatura_seda_3_pmerj';
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false)]);
  paused = true; started = true; $('overlay').style.display = 'none';
  await vehicleDefsReady;
  if (!VehicleDefs.get(ID)) return { ok: true, pulado: 'a oficina não rodou' };
  const type = await loadVehicleType(ID);
  const car = new Car(0x2a6fdb, roadC(3) - 4.2, blockC(3), 0, false, () => makeVehicleMesh(type, 0x2a6fdb));
  applyVehDims(car, type.man); player.car = car;
  check(car.cr === 1.05 && car.hl === 1.5, 'colisão: ' + car.cr + ' / ' + car.hl);
  check(car.mesh.userData.wheels[0].radius === .4 && car.mesh.userData.door.hinge.position.z === .8, 'roda e dobradiça');
  check(vehicleSeat(car)[1] === .9, 'banco do motorista');
  for (let i = 0; i < 300; i++) advanceCarPhysics(car, CarPhysics.STEP, { park: true });
  const from = car.z;
  for (let i = 0; i < 360; i++) advanceCarPhysics(car, CarPhysics.STEP, { throttle: 1 });
  renderCarPhysics(car);
  check(car.z - from > 8, 'não andou: ' + (car.z - from) + ' m');
  const tuned = () => car.physics.cfg.mass === 3000 && car.physics.cfg.muF === 1.1;
  check(tuned(), 'handling da definição: ' + car.physics.cfg.mass + ' / ' + car.physics.cfg.muF);
  togglePhysicsMode(); check(tuned(), 'handling no outro modo'); togglePhysicsMode(); check(tuned(), 'handling de volta ao modo');
  return { ok: true, cr: car.cr, hl: car.hl };
})()
