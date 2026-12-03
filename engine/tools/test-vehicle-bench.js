// Fase 4B: bancada sem janela. Projeto falso numa pasta temporária, com a física e as definições de verdade.
//   node engine/tools/test-vehicle-bench.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { createVehicleCore } = require('./vehicle-core');
const { fakeMeshes } = require('./vehicle-fixture');

const game = path.resolve(__dirname, '../../projects/neon-coast');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-bench-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), JSON.stringify(data)); };
const files = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const snapshot = () => files(root).sort().map(f => f + ':' + fs.readFileSync(f, 'base64').length + ':' + fs.statSync(f).mtimeMs);

try {
  for (const rel of ['js/entities/car-physics-core.js', 'js/entities/car-factory-specs.js', 'js/entities/vehicle-defs.js', 'js/entities/vehicle-models.js', 'data/vehicle-tests.json']) {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.copyFileSync(path.join(game, rel), at(rel));
  }
  const model = (id, kind, wheels) => write('assets/models/' + id + '/model.json', {
    id, name: id, kind, dims: { len: 4.4, width: 1.8, height: 1.5, wheelRadius: .3 }, materials: [{}], textures: {}, ...fakeMeshes(at('assets/models', id), wheels)
  });
  model('carro', 'car', 4);
  model('moto', 'bike', 2);
  const man = JSON.parse(fs.readFileSync(at('assets/models/moto/model.json')));
  man.wheels.forEach((w, i) => { w.pos = [0, .3, i ? -.7 : .7]; w.front = !i; });
  write('assets/models/moto/model.json', man);
  const core = createVehicleCore({ root, careerFiles: [] }), run = (command, args) => core.run(command, args);
  const refused = (code, fn) => assert.throws(fn, e => { assert.strictEqual(e.code, code, e.message); return true; });
  const metric = (result, scenario, key) => result.results.find(r => r.id === scenario).metrics.find(m => m.key === key).value;

  /* determinismo: no mesmo processo e em processos diferentes; nada é gravado */
  const before = snapshot();
  const first = run('vehicle.test', { id: 'carro' });
  assert.deepStrictEqual(run('vehicle.test', { id: 'carro' }), first, 'duas execuções iguais');
  const cli = () => {
    const out = spawnSync(process.execPath, [path.join(__dirname, 'vehicle-cli.js'), 'test', 'carro', '--project', root], { encoding: 'utf8' });
    assert.strictEqual(out.status, 0, out.stdout + out.stderr);
    return JSON.parse(out.stdout);
  };
  const outside = cli();
  assert.deepStrictEqual(cli(), outside, 'dois processos, mesmo resultado');
  assert.deepStrictEqual(outside.results, JSON.parse(JSON.stringify(first.results)));
  assert.deepStrictEqual(snapshot(), before, 'a bancada não grava nada');

  /* o que o resultado registra */
  assert.deepStrictEqual(first.results.map(r => r.id), ['aceleracao', 'frenagem', 'skidpad', 'lombadas', 'subida', 'terra', 'areia', 'lama']);
  assert(first.bench === 1 && first.scenariosVersion === 1 && first.mode === 'neon' && first.step === 1 / 120);
  assert(first.vehicle.model && first.vehicle.config && first.physics && first.results.every(r => r.version && r.initial && r.conditions && !r.error), 'versões e estado inicial');
  assert(first.results.every(r => r.metrics.every(m => m.value === null || Number.isFinite(m.value))));
  assert(metric(first, 'aceleracao', 'top') > 80 && metric(first, 'frenagem', 'distance') > 20 && metric(first, 'skidpad', 'g70') > .3);
  assert(metric(first, 'lombadas', 'time') > 0 && metric(first, 'lombadas', 'air') > 0 && metric(first, 'subida', 'distance') > 5);
  assert(metric(first, 'terra', 'g') > metric(first, 'areia', 'g') && metric(first, 'areia', 'g') > metric(first, 'lama', 'g'), 'pisos');

  /* os pisos dos cenários são os do jogo (car-physics.js) */
  const source = fs.readFileSync(path.join(game, 'js/entities/car-physics.js'), 'utf8');
  for (const s of JSON.parse(fs.readFileSync(at('data/vehicle-tests.json'))).scenarios.filter(item => item.type === 'surface')) {
    const found = source.match(new RegExp("name='" + s.surface.name + "'[,;]grip=([0-9.]+)[,;]rolling=([0-9.]+)"));
    assert(found && Number(found[1]) === s.surface.grip && Number(found[2]) === s.surface.rolling, 'piso ' + s.surface.name + ' diferente do jogo');
  }

  /* comparar dois setups */
  const same = run('vehicle.compare', { a: { id: 'carro' }, b: { id: 'carro' } });
  assert(same.changed === 0 && same.rows.length > 20 && same.rows.every(r => r.delta === 0 || r.delta === null));
  const draft = run('vehicle.compare', { a: { id: 'carro', original: true }, b: { id: 'carro', handling: { brakeDecel: 4 }, drivetrain: { drive: 'all' } }, scenarios: ['frenagem'] });
  const distance = draft.rows.find(r => r.key === 'distance');
  assert(distance.b > distance.a * 1.3 && Math.abs(distance.delta - (distance.b - distance.a)) < .05, 'freio fraco anda mais: ' + JSON.stringify(distance));
  assert(draft.a.vehicle.source === 'original' && draft.b.vehicle.source === 'draft' && draft.a.vehicle.config !== draft.b.vehicle.config);

  /* definição salva e variante entram; "original" ignora os ajustes */
  run('vehicle.create', { definition: { id: 'pesado', base: 'carro', handling: { mass: 4000, maxForce: 3000 } } });
  const saved = run('vehicle.compare', { a: { id: 'carro' }, b: { id: 'pesado' }, scenarios: ['aceleracao'] });
  assert(saved.rows.find(r => r.key === 't60').delta > 0 || saved.rows.find(r => r.key === 't60').b === null);
  assert.strictEqual(saved.b.vehicle.handling.mass, 4000);
  assert.strictEqual(run('vehicle.test', { id: 'pesado', original: true, scenarios: ['aceleracao'] }).vehicle.config, first.vehicle.config);
  /* rascunho vazio = apagar os ajustes salvos */
  assert.strictEqual(run('vehicle.test', { id: 'pesado', handling: {}, scenarios: ['frenagem'] }).vehicle.config, first.vehicle.config);
  /* ajuste antigo de tração do modelo vale na bancada, como no jogo */
  write('data/vehicle-drivetrains.json', { version: 1, models: { carro: { drive: 'all' } } });
  assert.strictEqual(run('vehicle.test', { id: 'carro', scenarios: ['frenagem'] }).vehicle.drivetrain.drive, 'all');

  /* modos e moto; o modo da física volta ao que estava */
  const CP = require(at('js/entities/car-physics-core.js')), mode = CP.mode;
  assert.strictEqual(run('vehicle.test', { id: 'carro', mode: 'neon', scenarios: ['skidpad'] }).mode, 'neon');
  assert.strictEqual(CP.mode, mode);
  const bike = run('vehicle.test', { id: 'moto' });
  assert(bike.results.every(r => !r.error) && metric(bike, 'aceleracao', 'top') > 40, 'moto: ' + JSON.stringify(bike.results.find(r => r.error)));

  /* recusas */
  refused('invalid', () => run('vehicle.test', { id: 'carro', handling: { naoExiste: 1 } }));
  refused('invalid', () => run('vehicle.test', { id: 'carro', handling: { mass: -1 } }));
  refused('invalid', () => run('vehicle.test', { id: 'carro', scenarios: ['pista'] }));
  refused('invalid', () => run('vehicle.test', { id: 'carro', mode: 'x' }));
  refused('invalid', () => run('vehicle.compare', { a: { id: 'carro' } }));
  refused('not_found', () => run('vehicle.test', { id: 'sumiu' }));
  console.log('OK: bancada determinística; ' + first.results.length + ' cenários, comparação de setups, pisos iguais aos do jogo');
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
