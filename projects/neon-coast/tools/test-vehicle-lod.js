// Fase 7C, no jogo real: LOD de simulação (car-physics.js). Carro parado entra em repouso e acorda com qualquer coisa; trânsito
// distante anda por cinemática, com histerese, e volta ao solver sem tranco.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-lod.js
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, vehicleDefsReady]);
  __run(0.5);
  check(SIM_LOD.enabled && SIM_LOD.NEAR < SIM_LOD.FAR, 'LOD ligado e com histerese');
  window.spawnTrafficCar = window.spawnParkedCar = () => null;         // só os carros do teste
  window.markPedsAhead = () => {};
  for (const c of [...cars]) if (c !== player.car) removeCar(c);
  started = true; paused = false;
  const type = trafficModels.find(t => t.man.kind !== 'bike');
  check(type, 'catálogo de veículos não carregou');
  const make = (x, z, h) => { const c = new Car(0x2a6fdb, x, z, h, false, () => makeVehicleMesh(type, 0x2a6fdb)); applyVehDims(c, type.man); return c; };
  const stand = (x, z) => { player.x = x; player.z = z; player.y = carGroundHeight(x, z); player.vx = player.vz = player.vy = 0; player.hp = 100; };
  const X = roadC(3) - 4.2, Z = blockC(3);

  /* repouso */
  stand(X + 20, Z);
  const a = make(X, Z, 0); a.parked = true;
  __run(4);
  check(a.physics.rest, 'carro parado não entrou em repouso');
  const still = [a.x, a.z, a.h, a.physics.y]; __run(2);
  check(still.every((v, i) => v === [a.x, a.z, a.h, a.physics.y][i]), 'carro em repouso se mexeu');
  SIM_LOD.enabled = false; __run(2); SIM_LOD.enabled = true;
  check(Math.hypot(a.x - still[0], a.z - still[1]) < .02 && Math.abs(a.physics.y - still[3]) < .005, 'o solver completo ficaria em outro lugar');
  const rest = () => { __run(6); check(a.physics.rest, 'não voltou ao repouso'); };
  const wakes = (name, act, moved) => { rest(); const before = [a.x, a.z, a.physics.y]; act(); __run(.1); check(!a.physics.rest, name + ': não acordou'); if (moved) { __run(.4); check(Math.hypot(a.x - before[0], a.z - before[1], a.physics.y - before[2]) > .02, name + ': não se mexeu'); } };
  wakes('empurrão', () => CarPhysics.impulse(a, a.physics.cfg.mass * 3, 0, 0, 1), true);
  wakes('comando', () => setCarControl(a, { throttle: 1 }), true);
  setCarControl(a, null);
  wakes('roda solta', () => { a.physics.wheels[0].lost = true; }, true);
  a.physics.wheels[0].lost = false;
  wakes('jogador assume', () => { player.car = a; });
  player.car = null; stand(a.x + 20, a.z);
  const mode = CarPhysics.mode;
  wakes('troca de física (F7)', () => togglePhysicsMode());
  if (CarPhysics.mode !== mode) togglePhysicsMode();
  rest();
  const rammer = make(a.x - Math.sin(a.h) * 12, a.z - Math.cos(a.h) * 12, a.h), hit = [a.x, a.z];
  setCarControl(rammer, { throttle: 1 }); __run(3);
  check(Math.hypot(a.x - hit[0], a.z - hit[1]) > .3, 'batida não acordou o carro em repouso');
  removeCar(rammer); removeCar(a);
  const bikeType = trafficModels.find(t => t.man.kind === 'bike') || await loadVehicleType('honda_biz').catch(() => null);
  if (bikeType) {                                                      // motos: repousam, mas nunca viram distantes
    const bike = new Car(0x2a6fdb, X, Z, 0, false, () => makeVehicleMesh(bikeType, 0x2a6fdb)); applyVehDims(bike, bikeType.man); bike.parked = true;
    __run(5); check(bike.physics.rest, 'moto parada não entrou em repouso');
    bike.ai = true; stand(bike.x + SIM_LOD.FAR + 60, bike.z); camera.position.set(player.x, player.y + 3, player.z); updateSimLod(0);
    check(!bike.simFar, 'moto deveria ficar no solver'); removeCar(bike); stand(X + 20, Z);
  }

  /* longe: distâncias em relação ao jogador (a câmera vai junto) */
  const car = make(X, Z, 0); car.ai = true; car.from = [3, 3]; car.to = [3, 4]; setTarget(car); car.speed = car.cruise = 10;
  const away = d => { stand(car.x + d, car.z); __run(1 / 60); camera.position.set(player.x, player.y + 3, player.z); __run(1 / 60); };
  const follow = (secs, d, each) => { for (let i = 0; i < secs * 4; i++) { stand(car.x + d, car.z); camera.position.set(player.x, player.y + 3, player.z); __run(.25); if (each) each(); } };
  follow(1, 60);
  check(!car.simFar && car.physics.grounded >= car.physics.wheels.length - 1, 'perto: solver completo ' + car.physics.grounded);
  away(SIM_LOD.FAR - 15); check(!car.simFar, 'vindo de perto, só vira distante depois de FAR');
  away(SIM_LOD.FAR + 60); check(car.simFar, 'longe: cinemática');
  away((SIM_LOD.FAR + SIM_LOD.NEAR) / 2); check(car.simFar, 'histerese: continua distante entre NEAR e FAR');
  away(SIM_LOD.NEAR - 15); check(!car.simFar, 'abaixo de NEAR volta ao solver');
  away((SIM_LOD.FAR + SIM_LOD.NEAR) / 2); check(!car.simFar, 'histerese: continua no solver entre NEAR e FAR');
  follow(2, 60);

  let travelled = 0, offRoad = 0, top = 0, px = car.x, pz = car.z;
  follow(40, SIM_LOD.FAR + 60, () => {
    check(car.simFar && [car.x, car.z, car.h, car.speed, car.physics.y].every(Number.isFinite), 'estado inválido no distante');
    travelled += Math.hypot(car.x - px, car.z - pz); px = car.x; pz = car.z; top = Math.max(top, car.speed);
    const road = v => Math.abs(v - roadC(Math.round((v - roadC(0)) / (roadC(1) - roadC(0)))));
    offRoad = Math.max(offRoad, Math.min(road(car.x), road(car.z)));
  });
  check(travelled > 80 && top > 5 && top < car.cruise + 1, 'trânsito distante não segue a rota: ' + travelled.toFixed(0) + ' m, ' + top.toFixed(1) + ' m/s');
  check(offRoad < 11, 'trânsito distante saiu da rua: ' + offRoad.toFixed(1) + ' m do eixo');

  /* volta ao solver andando: mesma velocidade e rumo, sem pulo nem dano */
  for (let i = 0; i < 120 && !(car.speed > 6); i++) follow(.25, SIM_LOD.FAR + 60);
  const speed = car.speed, h = car.h, y = car.physics.y;
  stand(car.x + 50, car.z); camera.position.set(player.x, player.y + 3, player.z);
  let jump = 0, bounce = 0;
  for (let i = 0; i < 12; i++) { __run(1 / 60); jump = Math.max(jump, Math.abs(car.physics.y - y)); bounce = Math.max(bounce, Math.abs(car.physics.vy)); }
  check(!car.simFar && Math.abs(car.speed - speed) < 2.5 && Math.abs(wrap(car.h - h)) < .4, 'volta ao solver perdeu velocidade ou rumo');
  check(jump < .15 && bounce < .8 && car.physics.grounded >= car.physics.wheels.length - 1 && !car.dmg, 'volta ao solver deu tranco: ' + jump.toFixed(3) + ' m, ' + bounce.toFixed(2) + ' m/s');

  /* batida num carro distante: os dois voltam ao solver */
  stand(car.x + SIM_LOD.FAR + 60, car.z); camera.position.set(player.x, player.y + 3, player.z); updateSimLod(0);
  check(car.simFar, 'deveria estar distante antes da batida');
  const other = make(car.x + Math.sin(car.h) * car.len * .6, car.z + Math.cos(car.h) * car.len * .6, car.h);
  ensureCarPhysics(other); stepCars(CarPhysics.STEP); updateSimLod(0);
  check(!car.simFar && car.simHold > 0, 'carro distante atingido deveria voltar ao solver'); removeCar(other); car.simHold = 0;

  /* quem nunca vira distante */
  for (const flag of ['cop', 'chase', 'personal', 'control', 'fleeT']) {
    car[flag] = flag === 'control' ? { brake: 1 } : flag === 'fleeT' ? 5 : true;
    stand(car.x + SIM_LOD.FAR + 60, car.z); camera.position.set(player.x, player.y + 3, player.z); updateSimLod(0);
    check(!car.simFar, flag + ' deveria ficar no solver');
    delete car[flag];
  }
  return { ok: true, repouso: true, distanteAndou: +travelled.toFixed(0), foraDoEixo: +offRoad.toFixed(1), tranco: +jump.toFixed(3) };
})();
