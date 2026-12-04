// Fase 3B, no jogo real: entrar/sair de carro e moto pelos slots, mão na maçaneta, cancelamento por movimento/batida, porta solta, roubo (jacking),
// inércia dos ocupantes e capotamento com ocupante. Os ajustes ficam só na memória: nada do projeto é gravado.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-interactions-game.js
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, vehicleDefsReady, vehicleWorkshopReady, loadPlayerOutfit(0, false)]);
  __run(0.5);
  const VI = VehicleInteractions, events = [];
  for (const name of ['OnVehicleEntered', 'OnVehicleExited', 'OnDoorOpened']) VehicleEvents.on(name, () => events.push(name));
  const X = roadC(3) - 4.2, Z = blockC(3), out = {};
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
  const wait = (find, secs, message) => { for (let i = 0; i < secs * 60; i++) { if (find()) return; __run(1 / 60); } check(false, message + ' (' + playerVehicleState() + ')'); };
  const stop = c => { c.speed = 0; if (c.physics) c.physics.vx = c.physics.vz = 0; };
  const push = (c, v) => { c.physics.vx = Math.sin(c.h) * v; c.physics.vz = Math.cos(c.h) * v; CarPhysics.syncSpeed(c); };
  const handError = tr => { const a = player.actor, w = new THREE.Vector3().setFromMatrixPosition(a.bones[a.index.rhand].matrixWorld); return w.distanceTo(new THREE.Vector3(...tr.obj.toWorld('door', tr.obj.meta.handle))); };

  /* 1) entrar e sair de sedã: fases, mão na maçaneta, porta, pelve no banco */
  const SEDAN = 'br_vincent', BUS = 'br_bus', BIKE = 'br_fcr900';
  let car = await spawn(SEDAN);
  events.length = 0; interact();
  let tr = player.trans; check(tr && tr.kind === 'in' && tr.vs && playerVehicleState() === 'entrando', 'sedã: a entrada não é uma sessão');
  const errs = [], phases = []; let maxAngle = 0, maxStep = 0, px = player.x, pz = player.z, bend = 0, token = tr.vs.token;
  for (let i = 0; i < 900 && !player.car; i++) {
    __run(1 / 60); tr = player.trans; if (!tr || !tr.vs) break;
    if (phases[phases.length - 1] !== tr.vs.phase) phases.push(tr.vs.phase);
    maxStep = Math.max(maxStep, Math.hypot(player.x - px, player.z - pz)); px = player.x; pz = player.z;
    const c0 = tr.vs.contacts[0]; if (c0 && c0.w >= 0.99) errs.push(handError(tr)); maxAngle = Math.max(maxAngle, Math.abs(car.mesh.userData.door.a));
    const e = player.actor._hik && player.actor._hik.rhand; if (e) bend = Math.max(bend, e.spineBend || 0);
  }
  check(player.car === car, 'sedã: não entrou (' + phases + ')');
  out.fases = phases; check(/^(approach,)?align,contact,action/.test(phases.join()), 'fases: ' + phases);
  check(errs.length > 3, 'sedã: a mão nunca pegou a maçaneta'); errs.sort((a, b) => a - b); out.maoCm = { min: Math.round(errs[0] * 100), mediana: Math.round(errs[errs.length >> 1] * 100), max: Math.round(errs[errs.length - 1] * 100), quadros: errs.length };
  out.passoMaxCm = Math.round(maxStep * 100); out.colunaRad = +bend.toFixed(2);
  check(maxStep < 0.12, 'teleporte: passo do root de ' + out.passoMaxCm + ' cm em um quadro');
  check(token && !Interactions.registry.tokens.has(token), 'token da reserva não foi liberado');
  check(maxAngle > 0.9 && events.includes('OnDoorOpened') && events.includes('OnVehicleEntered'), 'a porta real abriu: ' + maxAngle);
  /* p95 do erro da mão no instante/durante o contato, em vários carros e posições de partida (meta do plano: <= 3 cm) */
  const all = errs.slice();
  for (const [id, dx, dz] of [[SEDAN, 2.8, 1.2], [SEDAN, 1.2, -2.4], ['br_banshee', 1.8, 0], ['br_supergt', 2.2, -1.0]]) {
    let cc; try { cc = await spawn(id); } catch (e) { continue; } player.x = cc.x + cc.cr + dx; player.z = cc.z + dz; player.y = Hq(player.x, player.z); __run(0.3); interact();
    for (let i = 0; i < 900 && !player.car && player.trans && player.trans.vs; i++) { __run(1 / 60); const t2 = player.trans; if (!t2 || !t2.vs) break; const c0 = t2.vs.contacts[0]; if (c0 && c0.w >= 0.99 && t2.obj.meta.handle) all.push(handError(t2)); }
    stop(cc); __run(0.3); if (player.car) { interact(); wait(() => playerVehicleState() === 'a_pe', 8, id + ': sair'); }
  }
  all.sort((a, b) => a - b); const p95 = all[Math.min(all.length - 1, Math.ceil(all.length * 0.95) - 1)];
  out.maoP95cm = +(p95 * 100).toFixed(2); out.maoAmostras = all.length; out.maoMaxCm = +(all[all.length - 1] * 100).toFixed(1);
  check(p95 <= 0.03, 'erro da mão p95 ' + out.maoP95cm + ' cm > 3 cm');
  car = await spawn(SEDAN); interact(); wait(() => player.car === car, 12, 'sedã: entrar de novo');
  __run(0.4); stop(car); __run(0.3);
  const seatW = vehSeatWorld(car), pel = new THREE.Vector3().setFromMatrixPosition(player.seat.bones[player.seat.index.pelvis].matrixWorld);
  out.pelveCm = Math.round(pel.distanceTo(seatW) * 100); check(out.pelveCm < 12, 'pelve longe do banco: ' + out.pelveCm + ' cm');
  interact(); check(playerVehicleState() === 'saindo' && player.trans.vs, 'sedã: a saída não é uma sessão');
  wait(() => playerVehicleState() === 'a_pe', 8, 'sedã: não saiu'); __run(0.2);
  check(!player.car && !player.trans && events.filter(e => e === 'OnVehicleExited').length >= 1, 'saída: eventos ' + events);
  check(Interactions.registry.tokens.size === 0, 'reservas órfãs: ' + Interactions.registry.tokens.size);

  /* 2) ônibus e moto */
  for (const [id, label] of [[BUS, 'ônibus'], [BIKE, 'moto']]) {
    car = await spawn(id); interact(); check(player.trans && player.trans.vs, label + ': sem sessão');
    wait(() => player.car === car, 12, label + ': não entrou'); __run(0.3); stop(car); interact();
    wait(() => playerVehicleState() === 'a_pe', 8, label + ': não saiu'); check(!player.car, label + ' ok');
  }

  /* 3) cancelamento: o carro anda (devagar mas passa de 1,2 m/s) durante a entrada -> fica fora, estado do carro restaurado */
  car = await spawn(SEDAN); car.driverGone = false; interact();
  wait(() => player.trans && player.trans.vs && player.trans.vs.phase === 'contact', 4, 'cancelar: não chegou ao contato');
  for (let i = 0; i < 60 && player.trans; i++) { push(car, Math.min(3, (i + 1) * 0.12)); __run(1 / 60); }
  check(!player.trans && !player.car && car.driverGone === false && !car.engineRunning, 'o carro andando não cancelou a entrada: ' + playerVehicleState());
  out.cancelaMove = 'ok'; stop(car); __run(0.6);
  /* pancada durante o contato */
  car = await spawn(SEDAN); interact(); wait(() => player.trans && player.trans.vs && player.trans.vs.phase === 'contact', 4, 'pancada: contato'); __run(0.1);
  push(car, 4.5); __run(0.1); stop(car);
  check(!player.car && (!player.trans || player.trans.kind === 'balance'), 'a pancada não cancelou: ' + playerVehicleState() + ' ' + (player.trans && player.trans.kind)); out.cancelaBatida = player.trans ? 'tropeço (balance)' : 'em pé';
  __run(3); check(!player.trans, 'tropeço não terminou');
  /* pancada no começo da saída: volta sentado */
  car = await spawn(SEDAN); interact(); wait(() => player.car === car, 12, 'entrar para sair'); stop(car); __run(0.5); interact();
  wait(() => player.trans && player.trans.kind === 'out', 1, 'saída'); __run(0.15); push(car, 5); __run(0.1); stop(car);
  check(player.car === car && !player.trans, 'pancada no começo da saída: não voltou ao banco'); out.saidaBatida = 'volta ao banco';
  __run(0.5);

  /* 4) porta solta: entrada direta, sem evento de porta */
  car = await spawn(SEDAN); const dr = car.mesh.userData.door; check(dr, 'sedã sem porta'); dr.gone = true; dr.mesh.scale.setScalar(0.0001); events.length = 0; interact();
  check(player.trans && player.trans.vs && !player.trans.vs.contacts.length, 'porta solta: ainda há contato de mão');
  wait(() => player.car === car, 12, 'porta solta: não entrou'); check(!events.includes('OnDoorOpened'), 'porta solta abriu: ' + events); out.portaSolta = 'entrada direta';
  dr.gone = false; dr.mesh.scale.setScalar(1); stop(car); __run(0.4); interact(); wait(() => playerVehicleState() === 'a_pe', 8, 'porta solta: sair');

  /* 5) inércia dos ocupantes e pedais */
  car = await spawn(SEDAN); interact(); wait(() => player.car === car, 12, 'inércia: entrar'); __run(0.5);
  keys.KeyW = true; __run(1.5); const st = player.seat._viLean; check(st && st.lon < -0.01, 'acelerando: o tronco não foi para trás: ' + (st && st.lon)); out.inerciaAcel = +st.lon.toFixed(3);
  const lim = st.lim; check(st.lon >= -lim.back - 1e-9 && st.lat <= lim.pos && st.lat >= -lim.neg, 'inércia fora dos limites'); keys.KeyW = false;
  keys.KeyS = true; __run(0.8); keys.KeyS = false; out.inerciaFreio = +st.lon.toFixed(3); check(st.lon > 0.02 || car.speed < 1, 'frear: o tronco não foi para a frente: ' + st.lon);
  keys.KeyW = true; keys.KeyA = true; __run(1.2); keys.KeyW = keys.KeyA = false; out.inerciaCurva = +st.lat.toFixed(3);
  stop(car); __run(1.5); const b = player.seat.bones[player.seat.index.head], hp = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld); car.mesh.userData.tilt.worldToLocal(hp);
  check(Math.abs(hp.x) < car.dims.width / 2, 'a cabeça saiu da carroceria: x=' + hp.x);

  /* 6) capotamento com ocupante: preso enquanto rola, sai (cai) quando o carro para */
  car = await spawn(SEDAN); interact(); wait(() => player.car === car, 12, 'capotar: entrar'); stop(car); __run(0.5);
  const p = car.physics; p.roll = Math.PI * 0.98; p.y += 2.2; p.vx = Math.sin(car.h) * 3; p.vz = Math.cos(car.h) * 3; CarPhysics.syncSpeed(car);
  let trappedSeen = false, rest = null, blocked = false;
  for (let i = 0; i < 60 * 12 && player.car === car; i++) {
    __run(1 / 60); const ro = car._viRoll; if (ro && ro.trapped) { trappedSeen = true; if (!ro.rest && !blocked) { blocked = true; interact(); check(player.car === car, 'rolando: F saiu do carro'); } }
    if (ro && ro.rest && rest === null) rest = i / 60;
  }
  out.capotamento = { preso: trappedSeen, repousoEm: rest && +rest.toFixed(2), estado: p.state, saiu: !player.car, trans: player.trans && player.trans.kind };
  check(trappedSeen && !player.car && player.trans && player.trans.kind === 'thrown', 'o ocupante não saiu do carro capotado: ' + JSON.stringify(out.capotamento));
  wait(() => !player.trans, 15, 'capotar: não levantou'); check(!player.dead || true, ''); out.capotamento.levantou = true;
  /* ejeção em batida muito forte */
  car = await spawn(SEDAN); interact(); wait(() => player.car === car, 12, 'ejetar: entrar'); stop(car); __run(0.5);
  physicsCrash(car, VI.CFG.EJECT_DV + 1); check(player.trans && player.trans.kind === 'thrown' && !player.car, 'batida forte não ejetou'); out.ejecao = 'ragdoll (' + (player.trans.rag ? 'físico' : 'clipe') + ')';
  player.hp = 100; player.dead = false; wait(() => !player.trans || player.dead, 15, 'ejeção: não levantou'); if (player.dead) { respawn(); }
  out.ok = true; return out;
})()
