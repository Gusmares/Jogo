// NEON ENGINE — bancada de testes de veículos, sem janela: roda a física do jogo (js/entities/car-physics-core.js) em cenários fixos
// (data/vehicle-tests.json). Só lê; entra pelos comandos vehicle.test e vehicle.compare do vehicle-core.
// O carro é montado como o jogo monta: model.json -> alinhamento das rodas -> reparos do modelo -> definição.
// Mesmo setup + mesmos arquivos = mesmo resultado (nada de relógio ou sorteio entra na conta).
// Setup: { id, original?: true (sem ajustes de dirigibilidade), handling?: {...} (substitui os salvos), drivetrain?: {drive, steer} | null }
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const BENCH_VERSION = 1;
const GAME_ALIGN = ['vehicleMirrorX', 'vehicleOppositeWheel', 'alignVehicleWheels', 'vehicleRepairManifest'];
const hash = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const round = (v, n = 2) => v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(n) + 0;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const DEG = 180 / Math.PI, G = 9.81;

/* as funções puras que o jogo usa para alinhar as rodas e aplicar reparos, lidas de vehicle-models.js (sem copiar a regra) */
const gameCache = new Map();
function gameFunctions(root) {
  const file = path.join(root, 'js', 'entities', 'vehicle-models.js'), source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const key = file + ':' + hash(source);
  if (!gameCache.has(key)) {
    const code = GAME_ALIGN.map(name => {
      const start = source.indexOf('\nfunction ' + name + '('), end = source.indexOf('\n}\n', start);
      if (start < 0 || end < 0) throw Error('vehicle-models.js mudou: não encontrei ' + name + '.');
      return source.slice(start + 1, end + 2);
    }).join('\n');
    gameCache.set(key, new Function(code + '\nreturn { alignVehicleWheels, vehicleRepairManifest };')());
  }
  return gameCache.get(key);
}
/* só as posições da carroceria (o alinhamento as usa quando as rodas estão fora do centro) */
function bodyGeometry(folder, mesh) {
  try {
    const data = fs.readFileSync(path.join(folder, path.basename(mesh.file))), array = new Float32Array(mesh.verts * 3);
    for (let i = 0; i < array.length; i++) array[i] = data.readFloatLE(i * 4);
    return { attributes: { position: { array } } };
  } catch (e) { return null; }
}

/* ---------- carro ---------- */
function buildVehicle(env, setup) {
  const { root } = env, { id } = setup;
  const asset = env.resolve(id).resolved.model?.asset;
  const folder = asset && path.join(root, 'assets', 'models', asset), fileMan = folder && readJson(path.join(folder, 'model.json'));
  if (!fileMan) env.fail('not_found', 'O veículo "' + id + '" não tem modelo em assets/models.');
  if (fileMan.kind === 'prop' || !(fileMan.wheels?.length >= 2)) env.fail('invalid', 'O veículo "' + id + '" não tem rodas para testar.');
  const data = name => (readJson(path.join(root, 'data', name)) || {}).models || {};
  const game = gameFunctions(root), off = Math.abs(fileMan.wheels.reduce((s, w) => s + w.pos[0], 0) / fileMan.wheels.length) > .008 || fileMan.kind !== 'bike';
  const repair = data('vehicle-repairs.json')[asset];
  let man = game.alignVehicleWheels(fileMan, { body: off && fileMan.meshes?.body ? bodyGeometry(folder, fileMan.meshes.body) : null });
  man = game.vehicleRepairManifest(man, repair && { wheels: repair.wheels });
  const VehicleDefs = require(path.join(root, 'js', 'entities', 'vehicle-defs.js'));
  VehicleDefs.set(env.index());
  man = VehicleDefs.apply({ id: asset, ...man }, id);

  const legacyAxes = Object.fromEntries(Object.entries(data('vehicle-drivetrains.json')).map(([k, v]) => [k.toLowerCase(), v]));
  let drivetrain = VehicleDefs.drivetrain(legacyAxes[asset.toLowerCase()], man) || null;
  let handling = man.handlingOverrides || null, source = 'saved';
  const notes = [];
  if (setup.original) { handling = null; drivetrain = null; source = 'original'; }
  else if (has(setup, 'handling') || has(setup, 'drivetrain')) {
    const checked = env.handlingCheck({ id, handling: setup.handling || {}, drivetrain: setup.drivetrain || null });
    if (has(setup, 'handling')) handling = Object.keys(checked.handling).length ? checked.handling : null;
    if (has(setup, 'drivetrain')) drivetrain = checked.drivetrain;
    source = 'draft';
  }
  if (man.kind === 'bike' && handling) notes.push('Motos ainda não usam ajustes de dirigibilidade.');

  const dims = man.dims;
  const car = {
    kind: man.kind || 'car', len: dims.len, wr: dims.wheelRadius, dims, modelId: id, assetId: asset, physicsCfg: man.physics || null,
    service: man.service || man.physics?.service || null, drivetrain: drivetrain || undefined, handlingOverrides: handling, partModifiers: man.partModifiers || null
  };
  const wheels = man.wheels.map(w => ({ x: w.pos[0], y: w.pos[1], z: w.pos[2], r: w.r, front: w.front }));
  const info = { id, asset, kind: car.kind, source, model: hash(fs.readFileSync(path.join(folder, 'model.json'))), handling, drivetrain, wheels, ...(man.parts && { parts: man.parts }) };
  return { car, wheels, info, notes };
}

/* ---------- pisos ---------- */
const flat = (surface = { name: 'asfalto', grip: 1, rolling: 0 }) => () => ({ height: 0, gx: 0, gz: 0, ...surface });
const slope = angle => { const t = Math.tan(angle / DEG); return (x, z) => ({ height: z * t, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: t }); };
/* lombada (perfil seno²) e rampa (sobe reta e acaba num degrau); "side" pega só um lado (+X = esquerda) */
function course(obstacles) {
  return (x, z) => {
    let height = 0, gz = 0;
    for (const o of obstacles) {
      const u = (z - o.z) / o.length;
      if (u < 0 || u > 1 || (o.side === 'left' && x < 0) || (o.side === 'right' && x >= 0)) continue;
      if (o.shape === 'ramp') { height += o.height * u; gz += o.height / o.length; }
      else { height += o.height * Math.sin(Math.PI * u) ** 2; gz += o.height * Math.PI / o.length * Math.sin(2 * Math.PI * u); }
    }
    return { height, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz };
  };
}

/* ---------- cenários ----------
   cada tipo devolve [[chave, nome, unidade, valor, casas], ...] */
const hold = (c, target) => c.speed < target ? 0.6 : 0.1;

function simulator(CP, vehicle) {
  const dt = CP.STEP;
  return {
    dt,
    make(sample, kmh = 0) {
      const c = { ...vehicle.car, x: 0, z: 0, h: 0, steer: 0, speed: kmh / 3.6 };
      CP.create(c, vehicle.wheels.map(w => ({ ...w })), {}, sample);
      return c;
    },
    /* "each" devolve true para encerrar antes do tempo */
    run(c, sample, seconds, input, each) {
      const steps = Math.round(seconds / dt);
      for (let i = 0; i < steps; i++) {
        CP.step(c, input(c, i * dt), dt, sample);
        if (!Number.isFinite(c.x + c.z + c.speed + c.physics.y)) throw Error('a simulação ficou instável (valores não finitos).');
        if (each && each(c, (i + 1) * dt)) return;
      }
    }
  };
}

const TYPES = {
  accel(sim, s) {
    const ground = flat(), c = sim.make(ground);
    let t60 = null, t100 = null, t400 = null, top = 0;
    sim.run(c, ground, s.seconds, () => ({ throttle: 1 }), (car, t) => {
      const kmh = car.speed * 3.6;
      if (t60 === null && kmh >= 60) t60 = t;
      if (t100 === null && kmh >= 100) t100 = t;
      if (t400 === null && car.z >= 400) t400 = t;
      top = Math.max(top, kmh);
    });
    return [['t60', '0 a 60 km/h', 's', t60], ['t100', '0 a 100 km/h', 's', t100], ['t400', '400 m parado', 's', t400], ['top', 'Velocidade máxima', 'km/h', top, 1]];
  },
  brake(sim, s) {
    const ground = flat(), c = sim.make(ground, s.speed);
    let distance = null, time = null, travelled = 0;
    sim.run(c, ground, s.seconds, () => ({ brake: 1 }), (car, t) => {
      travelled += Math.abs(car.speed) * sim.dt;
      if (car.speed >= 0.3) return false;
      distance = travelled; time = t;
      return true;
    });
    return [['distance', 'Distância até parar', 'm', distance, 1], ['time', 'Tempo até parar', 's', time], ['drift', 'Desvio lateral', 'm', Math.abs(c.x)]];
  },
  skidpad(sim, s) {
    const out = [], ground = flat();
    for (const speed of s.speeds) {
      const c = sim.make(ground, speed);
      let g = 0, yaw = 0, v = 0, beta = 0, n = 0;
      sim.run(c, ground, s.seconds, car => ({ throttle: hold(car, speed / 3.6), steer: 1 }), (car, t) => {
        if (t <= s.measureFrom) return false;
        const rate = Math.abs(car.physics.yawV);
        g += rate * Math.abs(car.speed) / G; yaw += rate; v += Math.abs(car.speed); beta = Math.max(beta, Math.abs(car.physics.beta || 0)); n++;
        return false;
      });
      out.push(['v' + speed, 'Velocidade mantida a ' + speed, 'km/h', v / n * 3.6, 1], ['g' + speed, 'Aderência lateral a ' + speed, 'g', g / n], ['radius' + speed, 'Raio da curva a ' + speed, 'm', yaw / n > 1e-3 ? v / yaw : null, 1],
        ['beta' + speed, 'Derrapagem máxima a ' + speed, '°', beta * DEG, 1]);
    }
    return out;
  },
  course(sim, s) {
    const ground = course(s.obstacles), c = sim.make(ground, s.speed);
    let roll = 0, pitch = 0, air = 0, compression = 0, bottom = 0, down = false, time = null;
    sim.run(c, ground, s.seconds, car => ({ throttle: hold(car, s.speed / 3.6) }), (car, t) => {
      const p = car.physics, deepest = Math.max(...p.wheels.map(w => w.compression || 0));
      roll = Math.max(roll, Math.abs(p.roll)); pitch = Math.max(pitch, Math.abs(p.pitch));
      if (!p.grounded) air += sim.dt;
      compression = Math.max(compression, deepest);
      if (!p.bike && deepest >= 0.98 && !down) bottom++;
      down = deepest >= 0.98;
      if (car.z < s.end) return false;
      time = t;
      return true;
    });
    return [['time', 'Tempo no percurso', 's', time], ['roll', 'Rolagem máxima', '°', roll * DEG, 1], ['pitch', 'Mergulho máximo', '°', pitch * DEG, 1],
      ['air', 'Tempo no ar', 's', air], ['impact', 'Pancada na queda', 'm/s', c.physics.impact], ['compression', 'Suspensão usada', '%', compression * 100, 0],
      ['bottom', 'Batidas no fim do curso', 'x', bottom, 0], ['heading', 'Desvio de direção', '°', Math.abs(c.h) * DEG, 1]];
  },
  climb(sim, s) {
    const ground = slope(s.angle), c = sim.make(ground);
    sim.run(c, ground, s.seconds, () => ({ throttle: 1 }));
    return [['distance', 'Distância subida', 'm', c.z, 1], ['speed', 'Velocidade no fim', 'km/h', c.speed * 3.6, 1]];
  },
  surface(sim, s) {
    const ground = flat(s.surface), c = sim.make(ground);
    sim.run(c, ground, s.seconds, () => ({ throttle: 1 }));
    const corner = sim.make(ground, s.cornerSpeed);
    let g = 0, beta = 0, n = 0;
    sim.run(corner, ground, 5, car => ({ throttle: hold(car, s.cornerSpeed / 3.6), steer: 1 }), (car, t) => {
      if (t > 2.5) { g += Math.abs(car.physics.yawV * car.speed) / G; beta = Math.max(beta, Math.abs(car.physics.beta || 0)); n++; }
    });
    return [['distance', 'Distância arrancando', 'm', c.z, 1], ['speed', 'Velocidade no fim', 'km/h', c.speed * 3.6, 1],
      ['g', 'Aderência lateral', 'g', g / n], ['beta', 'Derrapagem máxima', '°', beta * DEG, 1]];
  }
};

/* env: { root, resolve(id), index(), handlingCheck(args), fail(code, message) } — fornecido pelo vehicle-core */
function createBench(env) {
  const { root, fail } = env;
  function load(args) {
    const file = readJson(path.join(root, 'data', 'vehicle-tests.json'));
    if (!file || !Array.isArray(file.scenarios)) fail('not_found', 'Sem cenários: falta data/vehicle-tests.json no projeto.');
    const mode = args.mode || file.mode || 'neon';
    if (!['gta4', 'neon'].includes(mode)) fail('invalid', '"mode" precisa ser gta4 ou neon.');
    let scenarios = file.scenarios;
    if (args.scenarios !== undefined) {
      if (!Array.isArray(args.scenarios) || !args.scenarios.length) fail('invalid', '"scenarios" precisa ser uma lista de ids.');
      scenarios = args.scenarios.map(id => file.scenarios.find(s => s.id === id) || fail('invalid', 'Cenário inexistente: ' + id + '.'));
    }
    for (const s of scenarios) if (!has(TYPES, s.type)) fail('invalid', 'Cenário "' + s.id + '": tipo desconhecido ' + s.type + '.');
    return { version: file.version, mode, scenarios };
  }
  function measure(plan, setup) {
    if (!setup || typeof setup !== 'object') fail('invalid', 'Setup precisa ser um objeto com "id".');
    const vehicle = buildVehicle(env, setup);
    const physics = path.join(root, 'js', 'entities', 'car-physics-core.js'), CP = require(physics);
    const table = path.join(root, 'assets', 'physics', 'gta4-handling.json'), iv = readJson(table);
    const before = CP.mode, ivBefore = CP.gta4;
    try {
      CP.setMode(plan.mode); CP.setGTA4(iv);
      const sim = simulator(CP, vehicle);
      const config = hash(JSON.stringify([sim.make(flat()).physics.cfg, vehicle.wheels]));
      const results = plan.scenarios.map(s => {
        const out = { id: s.id, name: s.name, version: hash(JSON.stringify(s)), initial: { speed: s.type === 'brake' || s.type === 'course' ? s.speed : 0, x: 0, z: 0, heading: 0 }, conditions: s };
        try { out.metrics = TYPES[s.type](sim, s).map(([key, label, unit, value, digits]) => ({ key, label, unit, value: round(value, digits) })); }
        catch (e) { out.metrics = []; out.error = e.message; }
        return out;
      });
      return {
        bench: BENCH_VERSION, scenariosVersion: plan.version, mode: plan.mode, step: CP.STEP,
        gta4Table: plan.mode === 'gta4' && iv ? hash(fs.readFileSync(table)) : null, physics: hash(fs.readFileSync(physics, 'utf8').replace(/\r\n/g, '\n')),
        vehicle: { ...vehicle.info, config }, notes: vehicle.notes, results
      };
    } finally { CP.setMode(before); CP.setGTA4(ivBefore); }
  }
  function test(args) {
    const { scenarios, mode, ...setup } = args;
    return measure(load(args), setup);
  }
  function compare(args) {
    const plan = load(args), a = measure(plan, args.a), b = measure(plan, args.b);
    const rows = [];
    for (const [i, first] of a.results.entries()) {
      const second = b.results[i];
      const keys = [...new Set([...first.metrics, ...second.metrics].map(m => m.key))];
      for (const key of keys) {
        const x = first.metrics.find(m => m.key === key), y = second.metrics.find(m => m.key === key), { label, unit } = x || y;
        const va = x ? x.value : null, vb = y ? y.value : null;
        rows.push({ scenario: first.id, name: first.name, key, label, unit, a: va, b: vb, delta: va === null || vb === null ? null : round(vb - va) });
      }
    }
    return { a, b, rows, changed: rows.filter(r => r.a !== r.b).length };
  }
  return { test, compare };
}

module.exports = { createBench, BENCH_VERSION };
