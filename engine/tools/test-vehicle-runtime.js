// Fase 1B: índice que o jogo lê e resolução das definições no jogo (VehicleDefs). Projeto falso numa pasta temporária.
//   node engine/tools/test-vehicle-runtime.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { createVehicleCore } = require('./vehicle-core');
const { fakeMeshes } = require('./vehicle-fixture');
const project = path.resolve(__dirname, '../../projects/neon-coast');
const VehicleDefs = require(path.join(project, 'js/entities/vehicle-defs.js'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-runtime-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof data === 'string' ? data : JSON.stringify(data)); };
const index = () => JSON.parse(fs.readFileSync(at('data/vehicles/index.json'), 'utf8'));
const model = id => write('assets/models/' + id + '/model.json', { id, name: 'Modelo ' + id, kind: 'car', dims: { len: 4, width: 1.8 }, meshes: fakeMeshes(at('assets/models', id)).meshes, wheels: [{ pos: [1, .3, 1], r: .3, set: 0 }, { pos: [-1, .3, 1], r: .3, set: 0 }], trafficWeight: 6 });
const manifest = id => JSON.parse(fs.readFileSync(at('assets/models/' + id + '/model.json'), 'utf8'));
model('gol'); model('fusca'); model('viatura');
const core = createVehicleCore({ root, careerFiles: [] });
const run = (command, args) => core.run(command, args);
const catalog = [{ id: 'gol', weight: 6, name: 'Gol' }, { id: 'fusca', weight: 4, name: 'Fusca' }, { id: 'viatura', weight: 0, name: 'Viatura', service: 'police' }];
const load = () => VehicleDefs.set(index());

async function main() {
  /* variante: só as diferenças no arquivo; o índice leva a herança resolvida */
  run('vehicle.create', { definition: { id: 'gol_x', base: 'gol', displayName: 'Gol X', colliders: { radius: .9 }, handling: { drive: 'rear', massKg: 900 }, wheels: { 1: { radius: .4, width: .3, pos: [-1.1, .4, 1] } } } });
  assert.deepStrictEqual(index().vehicles.gol_x, { asset: 'gol', name: 'Gol X', base: 'gol', status: 'draft', wheels: { 1: { radius: .4, width: .3, pos: [-1.1, .4, 1] } }, colliders: { radius: .9 }, handling: { drive: 'rear', massKg: 900 } });
  load();
  VehicleDefs.set({ version: 1, vehicles: { gol: { asset: 'gol', anchors: { 'seat-driver': { pos: [.4, .9, .1] }, exhaust: { pos: [0, 0, -2] } } } } });
  const seated = VehicleDefs.apply(manifest('gol'), 'gol');
  assert.deepStrictEqual(seated.seatAnchor, [.4, .9, .1], 'âncora do banco vale no jogo');
  assert.strictEqual(seated.trafficWeight, 6, 'definição só de âncora não muda o trânsito');
  load();
  const source = manifest('gol'), frozen = JSON.stringify(source);
  const out = VehicleDefs.apply(source, 'gol_x', { 0: .2 });
  assert.strictEqual(out.id, 'gol_x'); assert.strictEqual(out.assetId, 'gol'); assert.strictEqual(out.name, 'Gol X');
  assert.strictEqual(out.wheels[1].r, .4); assert.strictEqual(out.wheels[1].baseR, .3); assert(Math.abs(out.wheels[1].width - 1.5) < 1e-9, 'largura em metros vira escala');
  assert.deepStrictEqual(out.wheels[1].pos, [-1.1, .4, 1]); assert.strictEqual(out.wheels[0].r, .3);
  assert.deepStrictEqual(out.colliders, { radius: .9 });
  assert.deepStrictEqual(VehicleDefs.drivetrain({ drive: 'front', steer: 'front' }, out), { drive: 'rear', steer: 'front' });
  assert.strictEqual(out.trafficWeight, 1, 'variante não herda o peso de trânsito do modelo');
  assert.deepStrictEqual(out.handlingOverrides, { massKg: 900 }, 'handling vai para a física; eixos ficam em axes');
  out.wheels[1].pos[0] = 99; out.colliders.radius = 5;
  assert.strictEqual(JSON.stringify(source), frozen, 'o manifesto do original não muda');
  assert.strictEqual(VehicleDefs.apply(source, 'gol_x').colliders.radius, .9, 'instâncias não compartilham estado');
  assert.strictEqual(VehicleDefs.apply(source, 'gol'), source, 'sem definição passa intacto');
  assert.strictEqual(VehicleDefs.asset('gol_x'), 'gol'); assert.strictEqual(VehicleDefs.asset('constructor'), 'constructor');
  assert.deepStrictEqual(VehicleDefs.traffic(catalog).map(v => v.id), ['gol', 'fusca'], 'veículo novo não entra no trânsito sem marcar');

  /* base -> variante da variante; mudança na base propaga e o override permanece */
  run('vehicle.create', { definition: { id: 'gol_y', base: 'gol_x', colliders: { halfLength: 1.1 } } });
  run('vehicle.update', { id: 'gol', patch: { handling: { steer: 'all' } } });
  run('vehicle.update', { id: 'gol_x', patch: { colliders: { radius: 1 } } });
  const y = index().vehicles.gol_y;
  assert.deepStrictEqual(y.colliders, { radius: 1, halfLength: 1.1 }); assert.strictEqual(y.asset, 'gol'); assert.strictEqual(y.handling.steer, 'all'); assert.strictEqual(y.handling.drive, 'rear');

  /* trânsito: só marcado e publicado; enabled false tira de circulação e da loja */
  run('vehicle.update', { id: 'gol_x', patch: { gameplay: { trafficEnabled: true, trafficWeight: 2 } } });
  load(); assert(!VehicleDefs.traffic(catalog).some(v => v.id === 'gol_x'), 'rascunho não circula');
  run('vehicle.update', { id: 'gol_x', patch: { status: 'ready' } });
  run('vehicle.update', { id: 'fusca', patch: { enabled: false } });
  run('vehicle.update', { id: 'viatura', patch: { gameplay: { trafficEnabled: true } } });
  load();
  assert.deepStrictEqual(VehicleDefs.traffic(catalog).map(v => v.id + ':' + v.weight), ['gol:6', 'viatura:1', 'gol_x:2']);
  assert(!VehicleDefs.traffic(catalog).some(v => v.id === 'gol_y'), 'a marcação não é herdada');
  assert.deepStrictEqual(VehicleDefs.catalog(catalog).map(v => v.id), ['gol', 'viatura']);
  assert.strictEqual(VehicleDefs.apply(manifest('fusca'), 'fusca').disabled, true);
  run('vehicle.update', { id: 'gol', patch: { gameplay: { trafficEnabled: false } } });
  load(); assert(!VehicleDefs.traffic(catalog).some(v => v.id === 'gol'));
  assert(VehicleDefs.traffic(catalog).some(v => v.id === 'gol_x'));

  /* perfis de trânsito: região e horário só mudam a frequência de quem já circula */
  const profiles = () => JSON.parse(fs.readFileSync(at('data/vehicle-traffic.json'), 'utf8'));
  for (const bad of [{ regions: { bahia: 1 } }, { regions: { sp: -1 } }, { hours: [5] }, { hours: [5, 5] }, { hours: [null, 5] }, { peso: 1 }]) {
    assert.throws(() => run('vehicle.traffic', { id: 'gol_x', profile: bad }), e => e.code === 'invalid', JSON.stringify(bad));
  }
  assert.throws(() => run('vehicle.traffic', { id: 'nada', profile: { hours: [1, 2] } }), e => e.code === 'not_found');
  const night = { regions: { rj: 0, sp: 2, rodovia: 1 }, hours: [22, 5] };
  assert.strictEqual(run('vehicle.traffic', { id: 'gol_y', profile: night, dryRun: true }).changed, true);
  assert(!fs.existsSync(at('data/vehicle-traffic.json')), 'dry-run não grava');
  run('vehicle.traffic', { id: 'gol_y', profile: night, expectedRevision: null });
  assert.deepStrictEqual(profiles().vehicles.gol_y, { regions: { rj: 0, sp: 2 }, hours: [22, 5] });
  assert.throws(() => run('vehicle.traffic', { id: 'gol_y', profile: null, expectedRevision: null }), e => e.code === 'conflict');
  assert.deepStrictEqual(run('vehicle.inspect', { id: 'gol_y' }).trafficProfile, profiles().vehicles.gol_y);
  load(); VehicleDefs.setProfiles(profiles());
  assert(!VehicleDefs.traffic(catalog).some(v => v.id === 'gol_y'), 'perfil não coloca veículo no trânsito');
  assert.strictEqual(VehicleDefs.trafficFactor('gol_y', 'sp', 23), 2);
  assert.strictEqual(VehicleDefs.trafficFactor('gol_y', 'rodovia', 3), 1);
  assert.strictEqual(VehicleDefs.trafficFactor('gol_y', 'rj', 23), 0);
  assert.strictEqual(VehicleDefs.trafficFactor('gol_y', 'sp', 12), 0, 'fora do horário');
  assert.strictEqual(VehicleDefs.trafficFactor('fusca', 'sp', 12), 1, 'sem perfil nada muda');
  assert.strictEqual(VehicleDefs.pickWeighted(['a', 'b'], v => v === 'b' ? 3 : 0, () => 0), 'b');
  assert.strictEqual(VehicleDefs.pickWeighted(['a'], () => 0), null);
  VehicleDefs.setProfiles(null); assert.strictEqual(VehicleDefs.trafficFactor('gol_y', 'rj', 12), 1);
  run('history.undo'); assert(!profiles().vehicles.gol_y); run('history.redo'); assert(profiles().vehicles.gol_y);
  run('vehicle.rename', { id: 'gol_y', newId: 'gol_z' });
  assert(profiles().vehicles.gol_z && !profiles().vehicles.gol_y, 'o perfil acompanha o ID');
  run('history.undo'); assert(profiles().vehicles.gol_y && !profiles().vehicles.gol_z);
  run('vehicle.remove', { id: 'gol_y', confirm: true }); assert(!profiles().vehicles.gol_y, 'o perfil sai junto com o veículo');
  run('history.undo'); assert(profiles().vehicles.gol_y && index().vehicles.gol_y);

  /* índice acompanha desfazer/remover, é refeito se estragar e não depende de assets/ */
  run('vehicle.remove', { id: 'gol_y', confirm: true });
  assert(!index().vehicles.gol_y);
  run('history.undo'); assert(index().vehicles.gol_y);
  const good = index();
  write('data/vehicles/index.json', '{ruim');
  assert.strictEqual(run('vehicle.reindex').changed, true); assert.deepStrictEqual(index(), good);
  assert.strictEqual(run('vehicle.reindex').changed, false);
  fs.renameSync(at('assets'), at('sem_assets'));
  assert.deepStrictEqual(createVehicleCore({ root, careerFiles: [] }).run('vehicle.index'), good, 'igual sem assets e depois de reiniciar');
  fs.renameSync(at('sem_assets'), at('assets'));

  /* o editor lista a variante com o modelo por trás */
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  try {
    const { models } = await (await fetch('http://127.0.0.1:' + server.address().port + '/__engine/models')).json();
    const variant = models.find(m => m.id === 'gol_x');
    assert(variant && variant.variant && variant.asset === 'gol' && variant.kind === 'car' && variant.name === 'Gol X');
    assert(!models.find(m => m.id === 'gol').variant);
  } finally { server.close(); }

  /* handling: com a lista de parâmetros da física do projeto, nome e faixa são conferidos antes de gravar */
  fs.mkdirSync(at('js/entities'), { recursive: true });
  fs.copyFileSync(path.join(project, 'js/entities/car-physics-core.js'), at('js/entities/car-physics-core.js'));
  fs.copyFileSync(path.join(project, 'js/entities/car-factory-specs.js'), at('js/entities/car-factory-specs.js'));
  const checked = createVehicleCore({ root, careerFiles: [] }), set = handling => checked.run('vehicle.update', { id: 'viatura', patch: { handling } });
  const list = checked.run('vehicle.handling-params').params;
  assert(list.length > 30 && list.every(d => d.key && d.label && d.apply) && list.find(d => d.key === 'mass').unit === 'kg');
  for (const bad of [{ massKg: 900 }, { mass: 5 }, { mass: true }, { gears: 4.5 }, { offroad: 1 }]) assert.throws(() => set(bad), e => e.code === 'invalid', JSON.stringify(bad));
  assert.strictEqual(set({ mass: 1800, offroad: true, drive: 'all' }).changed, true);
  assert.deepStrictEqual(index().vehicles.viatura.handling, { mass: 1800, offroad: true, drive: 'all' });
  assert(checked.run('vehicle.validate', { id: 'gol_x' }).issues.some(i => i.path === 'handling.massKg' && i.severity === 'error'));
  write('assets/models/moto/model.json', { id: 'moto', kind: 'bike', wheels: [{}, {}] });
  assert(checked.run('vehicle.update', { id: 'moto', patch: { handling: { mass: 200 } } }).issues.some(i => i.severity === 'warning'), 'moto: aviso de que não vale');

  /* o que o executável precisa está no include do projeto; o índice do repositório está em dia */
  const include = JSON.parse(fs.readFileSync(path.join(project, 'neon.project.json'), 'utf8')).build.include;
  assert(include.includes('data') && include.includes('js'));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(project, 'data/vehicles/index.json'), 'utf8')), createVehicleCore({ root: project, careerFiles: [] }).run('vehicle.index'));
  assert(/vehicle-defs\.js"><\/script>\s*<script src="js\/entities\/vehicle-models\.js/.test(fs.readFileSync(path.join(project, 'index.html'), 'utf8')));
}

main().then(() => console.log('Vehicle runtime: OK'), e => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
