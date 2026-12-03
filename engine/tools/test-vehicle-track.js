// Fase 4C sem janela nem assets: geometria da pista, física dirigindo em cada estação, resumo/CSV da telemetria e o arquivo das gravações.
//   node engine/tools/test-vehicle-track.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const project = path.resolve(__dirname, '../../projects/neon-coast');
const CarPhysics = require(path.join(project, 'js/entities/car-physics-core.js'));
const Track = require(path.join(project, 'js/world/test-track.js'));
const Telemetry = require(path.join(project, 'js/gameplay/vehicle-telemetry.js'));
const store = require('./vehicle-telemetry-store');
const O = Track.ORIGIN, flat = { height: Track.BASE, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: 0 };
const sample = (x, z) => Track.sample(x, z) || flat;
let tests = 0;
const test = (name, fn) => { fn(); tests++; console.log('ok', name); };

function newCar(station) {
  const at = Track.pose(station);
  const c = { x: at.x, z: at.z, h: at.h, speed: 0, steer: 0, kind: 'car', len: 4.2, modelId: 'teste', dims: { len: 4.2, width: 1.8, height: 1.4, wheelRadius: .33 }, wr: .33 };
  CarPhysics.create(c, [[.78, 1.3, true], [-.78, 1.3, true], [.78, -1.3, false], [-.78, -1.3, false]].map(([x, z, front]) => ({ x, y: .33, z, r: .33, front })), {}, sample);
  return c;
}
/* drive(t, carro) devolve o comando; grava como o jogo grava */
function run(station, seconds, drive, car = newCar(station)) {
  const sampler = Telemetry.createSampler(O), rows = [], names = Telemetry.wheelNames(car.physics.wheels);
  for (let i = 0; i < seconds * 120; i++) {
    const input = drive(i / 120, car);
    CarPhysics.step(car, input, CarPhysics.STEP, sample);
    const row = sampler(car, input, CarPhysics.STEP, 0);
    if (row) rows.push(row);
  }
  const recording = { kind: 'neon-telemetry', version: 1, createdAt: new Date().toISOString(), vehicle: { id: 'teste', name: 'Teste' }, station, columns: Telemetry.columns(names), rows };
  recording.summary = Telemetry.summarize(recording);
  return { car, recording, column: key => { const i = recording.columns.findIndex(c => c.key === key); assert(i >= 0, 'coluna ' + key); return rows.map(r => r[i]); } };
}
/* acelera até a velocidade, segurando a pista */
const hold = (kmh, lane) => (t, c) => ({ throttle: c.speed * 3.6 < kmh ? 1 : .2, steer: lane === undefined ? 0 : Math.max(-.3, Math.min(.3, (lane - c.x) * .08 - c.h * 1.5)) });

test('estações e geometria', () => {
  assert.deepStrictEqual(Track.STATIONS.map(s => s.id), [...store.STATIONS]);
  for (const s of Track.STATIONS.filter(s => !s.city)) {
    const at = Track.pose(s.id);
    assert.strictEqual(Track.heightAt(at.x, at.z), Track.BASE, 'partida plana: ' + s.id);
    assert(Track.BASE > -.05 + 1, 'acima da água');
  }
  assert.strictEqual(Track.sample(0, 0), null, 'fora da plataforma o jogo usa o chão normal');
  assert(Track.ORIGIN.x + Track.BOUNDS.x0 > 3200, 'a plataforma fica fora do terreno');
  /* sem degrau no caminho das rodas */
  for (const lane of [-30, -70]) for (const side of [-.8, .8]) for (let z = 0, last = null; z < 400; z += .05) {
    const h = Track.heightAt(O.x + lane + side, z);
    if (last !== null) assert(Math.abs(h - last) < .08, 'degrau em ' + lane + ' z=' + z.toFixed(2));
    last = h;
  }
});
test('ficha de fábrica e relações de marcha são usadas pelo solver', () => {
  const c = newCar('aceleracao');
  c.modelId = 'br_stretch';
  const cfg = CarPhysics.configFor(c);
  assert.equal(cfg.mode, 'neon');
  assert.equal(cfg.mass, 1505);
  assert.equal(cfg.power, 283000);
  assert.equal(cfg.gearN, 8);
  assert.equal(cfg.factory.ratios.length, cfg.gearN);
  assert.equal(cfg.drive, 'rear');
  c.handlingOverrides = { maxSpeed: 60 };
  assert.equal(CarPhysics.configFor(c).vmax, 60);
});
test('aceleração e frenagem', () => {
  const r = run('frenagem', 24, (t, c) => c.z < Track.BRAKE_LINE ? { throttle: 1 } : { brake: c.speed > .6 ? 1 : 0, park: c.speed <= .6 });
  const s = r.recording.summary;
  assert(s.maxSpeed > 80 && s.t0to60 > 1 && s.t0to100 > s.t0to60, JSON.stringify(s));
  assert(s.brakeDistance > 15 && s.brakeDistance < 200 && s.brakeTime > 1 && s.brakeFrom > 60, JSON.stringify(s));
  assert(s.maxBrakeG > .3 && s.maxAccelG > .2 && s.maxLoad > 1000);
  assert(Math.max(...r.column('driveForce')) > 500 && Math.max(...r.column('brakeForce')) > 500 && Math.min(...r.column('DE.forceLong')) < -200);
  assert(Math.max(...r.column('gear')) > 1 && Math.max(...r.column('rpm')) > 2000);
});
test('curva de rua sem efeitos e freio de mão com derrapagem', () => {
  const c = newCar('aceleracao');
  c.modelId = 'vw_gol';
  CarPhysics.retune(c);
  c.physics.vz = 11;
  let normal = 0, locked = 0;
  for (let i = 0; i < 180; i++) {
    CarPhysics.step(c, { throttle: 0.12, steer: 0.35 }, CarPhysics.STEP, () => flat);
    normal = Math.max(normal, ...c.physics.wheels.map(w => w.skidEffect || 0));
  }
  for (let i = 0; i < 50; i++) {
    CarPhysics.step(c, { steer: 0.55, handbrake: true }, CarPhysics.STEP, () => flat);
    locked = Math.max(locked, ...c.physics.wheels.map(w => w.skidEffect || 0));
  }
  assert(normal < 0.12 && locked > 0.4, JSON.stringify({ normal, locked }));
});
test('esterço de teclado com acelerador em curva comum', () => {
  for (const id of ['vw_gol', 'br_vincent', 'br_admiral', 'br_elegy', 'br_supergt', 'br_journey']) {
    for (const kmh of [30, 45, 60]) {
      const c = newCar('aceleracao');
      c.modelId = id;
      CarPhysics.retune(c);
      c.physics.vz = kmh / 3.6;
      let skid = 0;
      for (let i = 0; i < 155; i++) {
        CarPhysics.step(c, { throttle: 1, steer: 1 }, CarPhysics.STEP, () => flat);
        skid = Math.max(skid, ...c.physics.wheels.map(w => w.skidEffect || 0));
      }
      assert(skid < .15, id + ' a ' + kmh + ' km/h: efeito ' + skid);
      assert(c.h > .45, id + ' ainda responde ao volante');
    }
  }
});
test('curva: aceleração lateral e forças', () => {
  const center = { x: O.x + 100, z: 120 };
  const r = run('curva', 25, (t, c) => {
    const radial = Math.hypot(c.x - center.x, c.z - center.z) - 30, ahead = Math.atan2(center.x - c.x, center.z - c.z) - Math.PI / 2 - c.h;
    return { throttle: c.speed * 3.6 < 20 + t * 1.5 ? .8 : 0, steer: Math.max(-1, Math.min(1, Math.atan2(Math.sin(ahead), Math.cos(ahead)) * 2 + radial * .15 + .15)) };
  });
  assert(r.recording.summary.maxLatG > .4, 'g lateral ' + r.recording.summary.maxLatG);
  assert(Math.max(...r.column('DD.forceLat').map(Math.abs)) > 1000 && r.recording.summary.maxRoll > .5);
});
test('suspensão: compressão e salto', () => {
  const r = run('suspensao', 22, hold(60, O.x - 30)), base = run('aceleracao', 22, hold(60, O.x));
  assert(r.car.z > 240, 'atravessou: z=' + r.car.z);
  assert(r.recording.summary.maxCompression > base.recording.summary.maxCompression + 5, 'compressão ' + r.recording.summary.maxCompression + ' x ' + base.recording.summary.maxCompression);
  assert(r.recording.summary.airTime > .1 && !(base.recording.summary.airTime > 0), 'salto ' + r.recording.summary.airTime);
});
test('fora de estrada: pisos e subida', () => {
  let top = 0;
  const r = run('terra', 45, (t, c) => { top = Math.max(top, c.physics.y); return hold(35, O.x - 70)(t, c); });
  const surfaces = new Set(r.column('surface').map(i => Telemetry.SURFACES[i]));
  for (const name of ['asfalto', 'terra', 'areia', 'lama']) assert(surfaces.has(name), 'piso ' + name + ': ' + [...surfaces]);
  assert(r.car.z > 380 && top > Track.BASE + 4, 'subida de 20°: z=' + r.car.z + ' topo=' + top);
});
test('mesmo estado inicial, mesmo resultado; ajuste muda a medida', () => {
  const drive = hold(60, O.x - 30), a = run('suspensao', 10, drive), b = run('suspensao', 10, drive);
  assert.deepStrictEqual(a.recording.rows, b.recording.rows);
  const heavy = newCar('suspensao');
  heavy.handlingOverrides = { mass: 3000 };
  CarPhysics.retune(heavy);
  const c = run('suspensao', 10, drive, heavy);
  assert(c.recording.summary.maxLoad > a.recording.summary.maxLoad * 1.3);
});
test('circuito: arcos e voltas', () => {
  const points = [{ x: 0, z: 100 }, { x: 100, z: 100 }], lap = Track.createLap();
  assert(!Track.stepLap(lap, points, 0, 0, 1));
  assert(Track.stepLap(lap, points, 2, 99, 5) && lap.next === 1 && lap.lap === 0);
  assert(Track.stepLap(lap, points, 100, 100, 9) && lap.next === 0 && lap.lap === 1 && lap.best === 8);
});
test('CSV, gravar, listar, comparar e recusar', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-telemetry-'));
  try {
    const a = run('aceleracao', 6, hold(200)).recording, b = run('aceleracao', 8, hold(200)).recording;
    const csv = Telemetry.toCSV(a).trim().split('\n');
    assert(csv.length === a.rows.length + 1 && csv[0].startsWith('t [s];x [m]'));
    const first = store.save(root, a), second = store.save(root, b);
    assert.notStrictEqual(first, second, 'nunca sobrescreve');
    assert.strictEqual(store.list(root, 'teste').length, 2);
    assert.strictEqual(store.list(root, 'outro').length, 0);
    assert.deepStrictEqual(store.read(root, first).rows, a.rows);
    const diff = store.compare(root, first, second);
    assert(diff.diff.duration > 1.5 && diff.diff.maxSpeed > 0 && diff.sameStation, JSON.stringify(diff.diff));
    assert.throws(() => store.read(root, '../x'), /inválido/);
    assert.throws(() => store.save(root, { ...a, rows: [[1]] }), /inválida/);
    assert.throws(() => store.save(root, { ...a, vehicle: { id: '../fora' } }), /inválida/);
    assert(store.folder(root).includes(path.join('data', '.backup')), 'fora do executável');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
console.log('\n' + tests + ' testes da pista e da telemetria: OK');
