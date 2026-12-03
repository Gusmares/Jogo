// Fase 7A, no jogo real: perfis de trânsito (região e horário) valem no sorteio e no nascimento dos carros, e os comandos de
// direção assumem qualquer carro. Os perfis são postos só na memória: nada do projeto é gravado.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-traffic.js
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, vehicleDefsReady]);
  __run(0.5);
  check(trafficModels.length > 1, 'catálogo de veículos não carregou');
  const X = roadC(3), Z = roadC(3), ids = trafficModels.map(t => t.id), only = ids[0];
  const set = vehicles => VehicleDefs.setProfiles({ version: 1, vehicles });
  const all = profile => Object.fromEntries(ids.map(id => [id, profile]));
  check(trafficRegion(X, Z) === 'sp' && trafficRegion((HWY.x0 + HWY.x1) / 2, HWY.z) === 'rodovia' && trafficRegion(CITIES[1].cx, CITIES[1].cz) === 'rj', 'regiões do mapa');

  hour = 12;
  set(Object.fromEntries(ids.slice(1).map(id => [id, { regions: { sp: 0 } }])));
  for (let i = 0; i < 40; i++) check(pickTrafficType(X, Z).id === only, 'só o veículo liberado em São Paulo deveria sair');
  set(all({ hours: [22, 5] }));
  check(pickTrafficType(X, Z) === null, 'fora do horário nenhum modelo circula');
  const before = cars.length;
  for (let i = 0; i < 60; i++) { check(!spawnTrafficCar(X, Z), 'nasceu carro fora do horário'); check(!spawnParkedCar(X, Z), 'estacionou carro fora do horário'); }
  check(cars.length === before, 'carro sobrando na lista');
  hour = 23;
  check(pickTrafficType(X, Z), 'dentro do horário volta a circular');
  set({}); hour = 12;
  let born = null;
  for (let i = 0; i < 200 && !born; i++) born = spawnParkedCar(X, Z);
  check(born && born.mesh.userData.wheels, 'sem perfil o trânsito nasce como antes');

  /* comandos: o mesmo formato para jogador, motorista e teste */
  check(JSON.stringify(driveCommand({ throttle: 7, brake: -1, steer: 'x', handbrake: 1 })) === '{"throttle":1,"brake":0,"steer":0,"handbrake":true,"park":false}', 'limites do comando');
  const cx = roadC(3) - 4.2, cz = blockC(3);
  for (const c of [...cars]) if (Math.hypot(c.x - cx, c.z - cz) < 60) removeCar(c);
  const car = new Car(0x2a6fdb, cx, cz, 0, false); car.parked = true;
  player.x = cx + 20; player.z = cz; started = true; paused = false;
  __run(1);
  const start = car.z;
  setCarControl(car, { throttle: 1 }); __run(2);
  const moved = car.z - start;
  check(moved > 4, 'o comando não moveu o carro: ' + moved);
  setCarControl(car, () => ({ brake: 1 })); __run(2);
  check(Math.abs(car.speed) < 1, 'o freio por comando não parou: ' + car.speed);
  setCarControl(car, null); check(!car.control, 'o carro não foi devolvido');
  return { ok: true, modelos: ids.length, andou: +moved.toFixed(1) };
})();
