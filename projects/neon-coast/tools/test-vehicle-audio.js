// Fase 6B, no jogo real: o som definido no veículo troca motor, pneus, portas e buzina; sem a pasta de áudio nada muda.
// Os ajustes são postos só na memória: nada do projeto é gravado.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-vehicle-audio.js
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const sounds = await sfxReady;
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, vehicleDefsReady, loadPlayerOutfit(0, false)]);
  __run(0.5);
  const ID = 'br_vincent', type = await loadVehicleType(ID), X = roadC(3) - 4.2, Z = blockC(3);
  for (const c of [...cars]) if (Math.hypot(c.x - X, c.z - Z) < 40) removeCar(c);
  const car = new Car(0x2a6fdb, X, Z, 0, false, () => makeVehicleMesh(type, 0x2a6fdb));
  applyVehDims(car, type.man); if (!cars.includes(car)) cars.push(car);
  player.car = car; player.mesh.visible = false;
  if (!sounds) { __run(1); keys.KeyE = true; __run(0.5); keys.KeyE = false; sfxDoor(car, true); return { ok: true, semSons: true }; }
  if (!audio) initAudio();
  const seen = {}, shots = {};
  const loopFile = sfxLoopFile, play = sfxPlay;
  window.sfxLoopFile = (key, file, vol, rate, o) => { seen[key.startsWith('on:') ? 'motor' : key] = { vol, rate }; return loopFile(key, file, vol, rate, o) || true; };
  window.sfxPlay = (id, o) => { shots[id] = o || {}; return play(id, o); };
  const entries = {}, get = VehicleDefs.get;
  VehicleDefs.get = id => entries[id] || get(id);
  const run = () => { delete seen["horn:player"]; keys.KeyE = true; for (let i = 0; i < 30; i++) updateSfx(1 / 60); keys.KeyE = false; sfxDoor(car, true); };
  started = true; paused = false;
  run();
  check(sfx.master, 'sem contexto de áudio');
  const plain = { prof: sfxProfile(car), horn: seen['horn:player'], door: shots['carro.porta_abre'] };
  check(plain.horn.rate === plain.prof.buzina && plain.horn.vol > 0 && plain.door.vol === 1 && plain.door.rate === 1, 'padrão mudou ' + JSON.stringify(plain));
  entries[ID] = { ...(get(ID) || { asset: ID }), audio: { profile: 'pesado', hornPitch: 1.7, hornVolume: 0.5, doorPitch: 0.7, doorVolume: 0.3, tireVolume: 0 } };
  car.physics && (car.physics.surface = 'asfalto');
  run();
  const own = sfxProfile(car);
  check(own.nome === 'pesado' && own.pitch === sfx.m.perfis.pesado.pitch && own.filtro === sfx.m.perfis.pesado.filtro, 'perfil ' + JSON.stringify(own));
  check(seen['horn:player'].rate === 1.7 && Math.abs(seen["horn:player"].vol - plain.horn.vol * 0.5) < 1e-9, 'buzina ' + JSON.stringify(seen['horn:player']));
  check(shots['carro.porta_abre'].vol === 0.3 && shots['carro.porta_abre'].rate === 0.7, 'porta');
  check(seen.roll.vol === 0, 'pneus');
  entries[ID] = { asset: ID, audio: { profile: 'nao_existe' } };
  check(sfxProfile(car).nome === plain.prof.nome, 'perfil desconhecido volta ao automático');
  delete entries[ID];
  VehicleDefs.get = get; window.sfxLoopFile = loopFile; window.sfxPlay = play;
  return { ok: true, automatico: plain.prof.nome };
})()
