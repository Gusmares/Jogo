// Fase 4A: diagnóstico e correções com casos quebrados de propósito. Projeto falso numa pasta temporária.
//   node engine/tools/test-vehicle-validate.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { createVehicleCore } = require('./vehicle-core');
const { fakeMeshes } = require('./vehicle-fixture');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-validate-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof data === 'string' ? data : JSON.stringify(data)); };
const read = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
const model = (id, change) => {
  const man = { id, name: 'Modelo ' + id, kind: 'car', dims: { len: 4.4, width: 2, height: 1.5 }, materials: [{ tex: 'glass' }], textures: {}, seats: { driver: [.4, .6, 0] }, ...fakeMeshes(at('assets/models', id)) };
  man.meshes = { ...man.meshes, body: { ...man.meshes.body, groups: [[0, 3, 0]] } };
  if (change) change(man);
  write('assets/models/' + id + '/model.json', man);
};
write('js/entities/car-physics-core.js', "module.exports = { PARAMS: [{ key: 'massKg', type: 'number', min: 100, max: 9000 }] };");
const core = createVehicleCore({ root, careerFiles: [] });
const run = (command, args) => core.run(command, args);
const check = id => run('vehicle.validate', { id });
const codes = (id, severity) => check(id).issues.filter(i => !severity || i.severity === severity).map(i => i.code).sort();
const find = (id, code) => check(id).issues.find(i => i.code === code);
const throwsCode = (code, fn) => assert.throws(fn, e => { assert.strictEqual(e.code, code, e.message); return true; });

model('bom');
assert.deepStrictEqual(check('bom').issues, [], 'modelo íntegro não tem problema');

/* estrutura e arquivos */
model('sem_malha', man => { delete man.meshes.body; delete man.meshes.wheel0Lod; man.textures = { x: 'textures/nao.png' }; });
assert.deepStrictEqual(codes('sem_malha', 'error'), ['mesh-missing']);
assert.deepStrictEqual(codes('sem_malha', 'warning'), ['mesh-missing', 'texture-missing']);
model('cortado', man => { man.meshes.body = { ...man.meshes.body, verts: 30 }; });
assert.deepStrictEqual(codes('cortado', 'error'), ['mesh-broken']);
model('roda_ruim', man => { man.wheels[2] = { set: 0 }; });
assert.deepStrictEqual(codes('roda_ruim', 'error'), ['wheel-invalid']);
assert.strictEqual(find('roda_ruim', 'wheel-invalid').target, '2', 'aponta o componente');
/* contato: raio da física 8 cm maior que o desenho (a malha de teste tem 0,30 de meia altura) */
model('roda_alta', man => { man.wheels.forEach(w => { w.r = .3; }); man.meshes.wheel0 = { ...man.meshes.wheel0, file: 'baixa.bin' }; });
const bin = fs.readFileSync(at('assets/models/roda_alta/tri.bin'));
bin.writeFloatLE(-.22, 12 * 2 + 4); bin.writeFloatLE(.22, 12 + 4); fs.writeFileSync(at('assets/models/roda_alta/baixa.bin'), bin);
assert.deepStrictEqual(codes('roda_alta', 'warning'), Array(4).fill('wheel-contact'));
/* desenho fora do eixo: o jogo centra sozinho, é só informação */
model('fora_eixo', man => { man.meshes.wheel0 = { ...man.meshes.wheel0, file: 'alta.bin' }; });
for (let v = 0; v < 3; v++) bin.writeFloatLE([-.22, .38, -.22][v], 12 * v + 4);
fs.writeFileSync(at('assets/models/fora_eixo/alta.bin'), bin);
assert.deepStrictEqual(codes('fora_eixo'), Array(4).fill('wheel-offcenter'));
model('sem_vidro', man => { man.materials = [{ tex: 'lata' }]; delete man.seats; });
assert.deepStrictEqual(codes('sem_vidro'), ['no-driver-seat', 'no-glass']);

/* porta: pivô um pouco fora é corrigível; muito longe pede conferir a geometria */
const door = pivot => man => { man.door = { pivot }; man.meshes.door = man.meshes.body; };
model('porta_longe', door([3, 0, 0]));
assert(!find('porta_longe', 'door-pivot').fix);
model('porta', door([1.3, 0, 0]));
assert.strictEqual(find('porta', 'door-pivot').target, 'door');
assert.strictEqual(find('porta', 'door-pivot').fix.id, 'door-pivot');

/* colisão larga: corrigir exige confirmação, mostra o diff, grava um passo e dá para desfazer */
model('largo', man => { man.dims.width = 4; });
assert.strictEqual(find('largo', 'collider-width').fix.id, 'collider');
const plan = run('vehicle.fix', { id: 'largo', fix: 'collider', dryRun: true });
assert(plan.diff.some(d => d.path === 'definition.colliders.radius'));
assert(!fs.existsSync(at('data/vehicles/largo.json')), 'dry-run não grava');
throwsCode('confirm', () => run('vehicle.fix', { id: 'largo', fix: 'collider' }));
throwsCode('conflict', () => run('vehicle.fix', { id: 'largo', fix: 'collider', confirm: true, expectedRevision: 'outra' }));
throwsCode('not_found', () => run('vehicle.fix', { id: 'largo', fix: 'constructor', confirm: true }));
assert(!fs.existsSync(at('data/vehicles/largo.json')));
run('vehicle.fix', { id: 'largo', fix: 'collider', confirm: true, expectedRevision: plan.revision });
assert.strictEqual(read('data/vehicles/largo.json').colliders.radius, .944);
assert.deepStrictEqual(codes('largo'), []);
run('history.undo');
assert(!fs.existsSync(at('data/vehicles/largo.json')) && codes('largo').includes('collider-width'));

/* porta corrigida pelo reparo */
run('vehicle.fix', { id: 'porta', fix: 'door-pivot', confirm: true });
assert(read('data/vehicle-repairs.json').models.porta.door.pivot[0] < 1.3);
assert.deepStrictEqual(codes('porta'), []);

/* ajustes gravados que sobraram: avisa e só apaga com confirmação, mantendo o resto */
const repairs = { version: 1, models: { bom: { wheels: { 0: { pos: [.8, .3, 1.3], r: .3 }, 9: { pos: [0, 0, 0], r: .3 } } } } };
write('data/vehicle-repairs.json', repairs);
assert.deepStrictEqual(codes('bom'), ['stale-repair']);
assert.deepStrictEqual(read('data/vehicle-repairs.json'), repairs, 'diagnosticar não altera nada');
run('vehicle.fix', { id: 'bom', fix: 'stale-repair', confirm: true });
assert.deepStrictEqual(Object.keys(read('data/vehicle-repairs.json').models.bom.wheels), ['0']);
write('data/vehicle-repairs.json', '{ruim');
assert(codes('bom', 'error').includes('data-repair'));
fs.unlinkSync(at('data/vehicle-repairs.json'));

/* referências: modelo trocado, trânsito ignorado, mapa, base perdida */
run('vehicle.create', { definition: { id: 'variante', base: 'bom', model: { asset: 'bom' }, gameplay: { trafficEnabled: true } } });
assert.deepStrictEqual(codes('variante'), ['traffic-ignored']);
run('vehicle.fix', { id: 'variante', fix: 'traffic-off', confirm: true });
model('bom', man => { man.name = 'mudou'; });
assert.deepStrictEqual(codes('variante'), ['model-changed']);
run('vehicle.fix', { id: 'variante', fix: 'model-hash', confirm: true });
assert.deepStrictEqual(codes('variante'), []);
write('maps/world.json', { vehicles: [{ id: 'v1', model: 'variante' }] });
const map = fs.readFileSync(at('maps/world.json'), 'utf8');
run('vehicle.update', { id: 'variante', patch: { enabled: false } });
assert.deepStrictEqual(codes('variante'), ['map-disabled']);
write('data/vehicles/orfao.json', { schemaVersion: 1, id: 'orfao', base: 'sumiu' });
assert.deepStrictEqual(codes('orfao', 'error'), ['base']);
write('data/vehicles/torto.json', { schemaVersion: 1, id: 'torto', base: 'bom', handling: { massKg: 10 } });
assert.strictEqual(find('torto', 'definition').category, 'physics');

/* erro crítico bloqueia publicar; aviso não bloqueia */
run('vehicle.create', { definition: { id: 'quebrada', base: 'sem_malha' } });
throwsCode('invalid', () => run('vehicle.update', { id: 'quebrada', patch: { status: 'ready' } }));
throwsCode('invalid', () => run('vehicle.create', { definition: { id: 'quebrada2', base: 'cortado', status: 'ready' } }));
assert.strictEqual(read('data/vehicles/quebrada.json').status, 'draft');
run('vehicle.update', { id: 'quebrada', patch: { displayName: 'Ainda rascunho' } });
run('vehicle.create', { definition: { id: 'larga', base: 'largo', status: 'ready' } });

/* lote: tudo, sem travar num veículo ruim, e sem alterar dados */
write('assets/models/lixo/model.json', { kind: 'car', wheels: 'x', meshes: 3, dims: null, materials: [] });
write('data/vehicles/ilegivel.json', '{ruim');
const all = run('vehicle.validate', { all: true });
assert.strictEqual(all.results.length, run('vehicle.list').vehicles.length);
assert(all.results.every(r => !r.fixes && r.counts));
assert(!all.valid && all.results.find(r => r.id === 'ilegivel').counts.error && all.results.find(r => r.id === 'lixo').counts.error);
assert.strictEqual(fs.readFileSync(at('maps/world.json'), 'utf8'), map);

/* CLI */
write('neon.project.json', { format: 'neon-project', version: 1, name: 'teste' });
const cli = (...args) => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'vehicle-cli.js'), ...args, '--project', root], { encoding: 'utf8' }).stdout);
assert(cli('validate', '--all').results.length > 5);
assert(cli('fix', 'largo', 'collider', '--dry-run').diff.length);
assert.strictEqual(cli('fix', 'largo', 'collider').code, 'confirm');
assert.strictEqual(cli('fix', 'largo', 'collider', '--confirm').ok, true);

fs.rmSync(root, { recursive: true, force: true });
console.log('Diagnóstico de veículos: OK');
