/* electron tools/run-game-script.js tools/test-vehicle-controls-game.js */
(async () => {
  const check = (condition, description) => { if (!condition) throw Error(description); };
  await Promise.all([vehicleAccess.ready, vehicleDefsReady, vehicleWorkshopReady]);
  const sedanType = await loadVehicleType('br_vincent');
  const truckType = await loadVehicleType('br_mule');
  const longTruckType = await loadVehicleType('br_yankee');
  const vanType = await loadVehicleType('br_boxburg');
  const smallVanType = await loadVehicleType('br_rumpo');
  const fiorinoType = await loadVehicleType('br_topfun');
  const unoType = await loadVehicleType('br_caddy');
  const x = roadC(3) - 4.2, z = blockC(3);
  for (const car of [...cars]) if (Math.hypot(car.x - x, car.z - z) < 50) removeCar(car);
  const spawn = (type, offset) => {
    const car = new Car(0x547cb1, x + offset, z, 0, false, type && (() => makeVehicleMesh(type, 0x547cb1)));
    if (type) applyVehDims(car, type.man);
    return car;
  };
  const keysEvent = (code, type = 'keydown', shiftKey = false) => {
    dispatchEvent(new KeyboardEvent(type, { code, shiftKey, bubbles: true, cancelable: true }));
  };
  function inspect(car, kind, rearOffset = -(car.len / 2 + 0.4), doubleDoors = false) {
    player.car = player.trans = null;
    player.x = car.x;
    player.z = car.z + (kind === 'hood' ? car.len / 2 + 0.4 : rearOffset);
    player.y = car.mesh.position.y;
    const before = camera.position.clone();
    const tilt = car.mesh.userData.tilt, original = new Set(tilt.children);
    check(vehicleAccess.find()?.kind === kind, 'Aproximação pelo lado correto');
    keysEvent('KeyE');
    vehicleAccess.update(0.6);
    check(vehicleAccess.active && vehicleAccess.camera(0.6), 'Abertura da inspeção e câmera');
    check(camera.position.distanceTo(before) > 0.1, 'Posição da câmera da inspeção');
    check(car.mesh.userData.hiList[0].visible === false, 'Chapa importada com animação');
    const rig = tilt.children.find(child => !original.has(child));
    if (doubleDoors) {
      const opened = rig.children.filter(child => child.isGroup).map(child => child.rotation.y);
      check(opened.length === 2 && opened.some(angle => angle > 1) && opened.some(angle => angle < -1),
        'Duas folhas traseiras com abertura lateral em ' + car.modelId);
    }
    return rig;
  }
  function closeInspection(car) {
    keysEvent('KeyE');
    vehicleAccess.update(0.65);
    check(!vehicleAccess.active && car.mesh.userData.hiList[0].visible, 'Fecha e restaura a malha');
  }
  const sedan = spawn(sedanType, 0), truck = spawn(truckType, 16);
  const van = spawn(vanType, 26), smallVan = spawn(smallVanType, 36), longTruck = spawn(longTruckType, 48);
  inspect(sedan, 'trunk');
  const sedanCapacity = document.querySelector('.vehicle-access-meter').max;
  closeInspection(sedan);
  inspect(truck, 'trunk', undefined, true);
  const truckCapacity = document.querySelector('.vehicle-access-meter').max;
  check(truckCapacity > sedanCapacity * 5, 'Baú suporta mais carga');
  closeInspection(truck);
  inspect(van, 'trunk', undefined, true);
  const vanCapacity = document.querySelector('.vehicle-access-meter').max;
  check(vanCapacity > sedanCapacity && vanCapacity < truckCapacity, 'Capacidade intermediária da van');
  closeInspection(van);
  inspect(smallVan, 'trunk', undefined, true);
  closeInspection(smallVan);
  inspect(longTruck, 'trunk', -7.35, true);
  closeInspection(longTruck);
  const fiorino = spawn(fiorinoType, 60);
  const fiorinoRig = inspect(fiorino, 'trunk', undefined, true);
  const mapping = await fetch('data/vehicle-access-parts.json').then(response => response.json());
  const [overlayStart, overlayLength] = mapping.br_topfun.trunkOverlay[0];
  const fixed = fiorinoRig.children.find(child => child.isMesh);
  check(!fixed.geometry.index.array.some(index => index >= overlayStart && index < overlayStart + overlayLength),
    'Tampa inferior alternativa não bloqueia o vão da Fiorino');
  closeInspection(fiorino);
  const uno = spawn(unoType, 72);
  const hood = inspect(uno, 'hood').children.find(child => child.isGroup).children[0];
  check(hood.geometry.groups.every(group => hood.material[group.materialIndex].side === THREE.DoubleSide),
    'Face interna do capô fica visível');
  closeInspection(uno);
  for (const [id, start, offset] of [['br_admiral', 4984, 84], ['br_sultan', 3166, 96]]) {
    const car = spawn(await loadVehicleType(id), offset);
    const rig = inspect(car, 'trunk');
    const fixed = rig.children.find(child => child.isMesh);
    const lid = rig.children.find(child => child.isGroup).children[0];
    check(lid.geometry.index.array.includes(start) && !fixed.geometry.index.array.includes(start),
      'Aerofólio acompanha a tampa em ' + id);
    closeInspection(car);
  }
  function blockedAccess(car, side) {
    player.car = player.trans = null;
    player.x = car.x; player.z = car.z + side * (car.len / 2 + .4); player.y = car.mesh.position.y;
    check(!vehicleAccess.find(), 'Sem interação desse lado em ' + car.modelId);
    keysEvent('KeyE');
    check(!vehicleAccess.active, 'E não abre painel bloqueado em ' + car.modelId);
  }
  const policeCar = spawn(await loadVehicleType('palio_rp'), 108);
  blockedAccess(policeCar, 1);
  inspect(policeCar, 'trunk');
  closeInspection(policeCar);
  const tractor = spawn(await loadVehicleType('br_petro'), 120);
  blockedAccess(tractor, -1);
  blockedAccess(spawn(await loadVehicleType('br_towtruck'), 156), -1);
  for (const [id, offset] of [['br_journey', 132], ['br_picador', 144]]) {
    const pickup = spawn(await loadVehicleType(id), offset);
    const pivot = inspect(pickup, 'trunk').children.find(child => child.isGroup);
    const liftedEdge = new THREE.Vector3(0, .5, 0).applyEuler(pivot.rotation);
    check(liftedEdge.z < -.49 && Math.abs(liftedEdge.y) < .01,
      'Tampa baixa e prolonga a caçamba em ' + id);
    closeInspection(pickup);
  }
  inspect(sedan, 'hood');
  check(document.querySelector('.vehicle-access-specs').textContent.includes('Aceleração'), 'Ficha técnica');
  closeInspection(sedan);

  player.car = sedan;
  keysEvent('KeyC');
  check(vehicleCabinPanel.open, 'C abre o painel');
  keysEvent('Digit1');
  check(!vehicleCabinEngineOn(sedan), 'Desliga o motor');
  ensureCarPhysics(sedan);
  keys.KeyW = true;
  drivePlayerPhysics(sedan, 1 / 120);
  check(sedan.physics.throttle === 0, 'Motor desligado não transmite força');
  keys.KeyW = false;
  keysEvent('Digit1');
  keysEvent('Digit2');
  keysEvent('Digit3');
  keysEvent('Digit6');
  check(vehicleCabinEngineOn(sedan) && vehicleCabinParked(sedan), 'Liga o motor e trava o freio');
  check(vehicleCabinHeadlightIntensity(sedan, 0) === 1, 'Faróis ligados de dia');
  check(vehicleCabinSignal(sedan, 'left') && vehicleCabinSignal(sedan, 'right'), 'Pisca-alerta aciona ambos');
  keysEvent('Digit9');
  check(sedan.mesh.userData.door?.target === 1, 'Abre porta articulada');
  vehicleAccess.update(0.6);
  check(!sedan.mesh.userData.hiList[0].visible, 'Articula as demais portas mapeadas');
  keysEvent('Digit9');
  check(sedan.mesh.userData.door?.target === 0, 'Fecha porta articulada');
  vehicleAccess.update(0.65);
  check(sedan.mesh.userData.hiList[0].visible, 'Fechar as portas restaura a carroceria');
  keysEvent('KeyC', 'keyup');
  check(!vehicleCabinPanel.open, 'Soltar C fecha o painel');
  keysEvent('BracketLeft');
  check(vehicleCabinSignal(sedan, 'left') && !vehicleCabinSignal(sedan, 'right'), 'Atalho de pisca esquerdo');
  keysEvent('BracketRight');
  check(!vehicleCabinSignal(sedan, 'left') && vehicleCabinSignal(sedan, 'right'), 'Atalho de pisca direito');
  const volume = radio.volume;
  keysEvent(volume >= 0.95 ? 'BracketLeft' : 'BracketRight', 'keydown', true);
  check(radio.volume !== volume && vehicleCabinSignal(sedan, 'right'), 'Volume continua disponível com Shift');
  const basic = spawn(null, 28);
  player.car = basic;
  keysEvent('KeyC');
  keysEvent('Digit7');
  updateVehicleCabin(0.65);
  check(basic.cabin.windows.driver === 1, 'Vidro separável abaixa');
  keysEvent('Digit7');
  updateVehicleCabin(0.65);
  check(basic.cabin.windows.driver === 0, 'Vidro separável levanta');
  keysEvent('KeyC', 'keyup');
  return { ok: true, sedanCapacity };
})();
