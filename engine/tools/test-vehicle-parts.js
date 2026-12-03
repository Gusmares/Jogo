// Peças e aparência (fase 5A): registro, compatibilidade, dependências, ciclos, part.install/remove, índice do jogo e
// efeito físico. Projeto falso numa pasta temporária, com a física e as definições do jogo.
//   node engine/tools/test-vehicle-parts.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createVehicleCore } = require('./vehicle-core');
const registry = require('./vehicle-parts-registry');
const { fakeMeshes } = require('./vehicle-fixture');

const game = path.join(require('./project').root(), 'js', 'entities');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-parts-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof data === 'string' ? data : JSON.stringify(data)); };
const throwsCode = (code, fn, text) => assert.throws(fn, e => { assert.strictEqual(e.code, code, e.message); if (text) assert(e.message.includes(text), e.message); return true; });

fs.mkdirSync(at('js/entities'), { recursive: true });
for (const file of ['car-physics-core.js', 'car-factory-specs.js', 'vehicle-defs.js']) fs.copyFileSync(path.join(game, file), at('js/entities', file));
const model = (id, kind) => write('assets/models/' + id + '/model.json', { id, name: id, kind, dims: { len: 4, width: 1.8, height: 1.5, wheelRadius: .3 }, ...fakeMeshes(at('assets/models', id), kind === 'bike' ? 2 : 4) });
model('gol', 'car'); model('moto', 'bike'); model('doador', 'car');
const part = (id, extra) => write('data/vehicle-parts/' + id + '.json', { schemaVersion: 1, id, name: 'Peça ' + id, slot: 'wheels', ...extra });
part('grandes', { mass: 40, modifiers: { gripFront: { mul: 1.1 } }, wheel: { radius: .36, width: .3 }, compatibility: { kinds: ['car'], factoryRadius: [.25, .35] } });
part('de_picape', { wheel: { radius: .5 }, compatibility: { factoryRadius: [.4, .5] } });
part('so_do_doador', { wheel: { from: { model: 'doador', set: 0 } }, compatibility: { vehicles: ['doador'] } });
part('freio_forte', { slot: 'brakes', modifiers: { brakeDecel: { add: 2 } }, requires: ['grandes'] });
part('mola_dura', { slot: 'suspension', modifiers: { springSag: { mul: .8 } }, conflicts: ['freio_forte'] });
part('ciclo_a', { slot: 'engine', requires: ['ciclo_b'] });
part('ciclo_b', { slot: 'tires', requires: ['ciclo_a'] });
part('orfa', { slot: 'engine', requires: ['nao_existe'] });
part('sem_efeito', { slot: 'engine', modifiers: { cambagem: { add: 1 } } });

const core = createVehicleCore({ root, careerFiles: [] }), run = (c, a) => core.run(c, a);
const VehicleDefs = require(at('js/entities/vehicle-defs.js')), CarPhysics = require(at('js/entities/car-physics-core.js'));
const def = id => JSON.parse(fs.readFileSync(at('data/vehicles/' + id + '.json'), 'utf8'));
const index = () => run('vehicle.index').vehicles;
/* carro montado como no jogo: índice -> manifesto -> física */
function built(id) {
  VehicleDefs.set(run('vehicle.index'));
  const asset = VehicleDefs.asset(id), file = JSON.parse(fs.readFileSync(at('assets/models', asset, 'model.json'), 'utf8'));
  const man = VehicleDefs.apply(file, id, { 0: .2 });
  const car = { x: 0, z: 0, h: 0, speed: 0, kind: 'car', len: 4, dims: man.dims, modelId: id, assetId: asset, physicsCfg: null, handlingOverrides: man.handlingOverrides || null, partModifiers: man.partModifiers || null };
  CarPhysics.create(car, man.wheels.map(w => ({ x: w.pos[0], y: w.pos[1], z: w.pos[2], r: w.r, front: w.front })), {}, () => ({ height: 0, name: 'asfalto' }));
  return { man, car, cfg: car.physics.cfg };
}

/* registro: ciclo, dependência quebrada e modificador sem efeito ficam de fora, com o motivo */
let list = run('part.list');
assert.deepStrictEqual(list.parts.map(p => p.id).sort(), ['de_picape', 'freio_forte', 'grandes', 'mola_dura', 'so_do_doador']);
const problem = id => list.problems.find(p => p.id === id)?.message || '';
assert(/Ciclo/.test(problem('ciclo_a')) && /Ciclo/.test(problem('ciclo_b')), 'ciclo');
assert(/inexistente/.test(problem('orfa')) && /sem efeito/.test(problem('sem_efeito')));
assert(registry.checkPart({ schemaVersion: 1, id: 'x', name: 'x', slot: 'asa' }, CarPhysics.PARAMS).length, 'encaixe desconhecido');

/* compatibilidade por veículo */
list = run('part.list', { vehicle: 'gol' });
const compatible = id => list.parts.find(p => p.id === id).compatible;
assert(compatible('grandes') && !compatible('de_picape') && !compatible('so_do_doador'));
assert(!run('part.list', { vehicle: 'moto' }).parts.find(p => p.id === 'grandes').compatible, 'moto não leva roda de carro');
throwsCode('invalid', () => run('part.install', { id: 'gol', part: 'de_picape' }), 'incompatível');
throwsCode('invalid', () => run('part.install', { id: 'moto', part: 'grandes' }), 'carros');
throwsCode('invalid', () => run('part.install', { id: 'gol', part: 'freio_forte' }), 'exige');
throwsCode('not_found', () => run('part.install', { id: 'gol', part: 'ciclo_a' }), 'Ciclo');
throwsCode('invalid', () => run('vehicle.create', { definition: { id: 'torto', base: 'gol', parts: { brakes: 'grandes' } } }), 'encaixe');
assert(!fs.existsSync(at('data/vehicles/gol.json')), 'recusas não gravam');

/* instalar: dry-run, revisão, efeito físico */
const stock = built('gol');
assert(!stock.man.partModifiers && stock.man.wheels[0].r === .3);
let out = run('part.install', { id: 'gol', part: 'grandes', dryRun: true });
assert(out.effects.after.mass === out.effects.before.mass + 40 && out.effects.after.radius === .36 && !fs.existsSync(at('data/vehicles/gol.json')));
out = run('part.install', { id: 'gol', part: 'grandes', expectedRevision: null });
assert.deepStrictEqual(def('gol'), { schemaVersion: 1, id: 'gol', parts: { wheels: 'grandes' } });
throwsCode('conflict', () => run('part.remove', { id: 'gol', slot: 'wheels', expectedRevision: null }));
assert.deepStrictEqual(index().gol.parts, [{ id: 'grandes', slot: 'wheels', mass: 40, modifiers: { gripFront: { mul: 1.1 } }, wheel: { radius: .36, width: .3 } }]);
let now = built('gol');
assert(now.man.wheels.every(w => w.r === .36 && w.baseR === .3 && Math.abs(w.width - 1.5) < 1e-9), 'roda visual e física');
assert(now.car.physics.wheels.every(w => w.r === .36), 'raio físico');
assert(Math.abs(now.cfg.mass - stock.cfg.mass - 40) < 1e-6, 'massa');
assert(Math.abs(now.cfg.iy / stock.cfg.iy - now.cfg.mass / stock.cfg.mass) < 1e-6, 'inércia acompanha');
assert(now.cfg.spring[0] > stock.cfg.spring[0] && now.cfg.muF > stock.cfg.muF, 'molas e aderência');
const row = CarPhysics.describe(now.car).find(r => r.key === 'mass');
assert(row.origin === 'parts' && Math.abs(row.base - now.cfg.mass) < 1e-6, 'origem da massa: ' + row.origin);
const donor = VehicleDefs.apply({ wheels: [{ set: 0, r: .3, pos: [.8, .3, 1] }, { set: 0, r: .3, pos: [-.8, .3, 1] }] }, 'gol', {}, { set: 'P', radius: .4, width: .25, flipLeft: true });
assert(donor.wheels.every(w => w.set === 'P' && w.baseR === .4 && w.r === .36) && donor.wheels[0].flip === true && donor.wheels[1].flip === false, 'desenho de outro modelo');

/* dependência e conflito */
run('part.install', { id: 'gol', part: 'freio_forte' });
assert(Math.abs(built('gol').cfg.brakeA - stock.cfg.brakeA - 2) < 1e-6);
throwsCode('invalid', () => run('part.install', { id: 'gol', part: 'mola_dura' }), 'junto');
throwsCode('invalid', () => run('part.remove', { id: 'gol', slot: 'wheels' }), 'exige');

/* o ajuste da definição vence a peça, com aviso */
run('vehicle.update', { id: 'gol', patch: { handling: { mass: 999 } } });
assert.strictEqual(built('gol').cfg.mass, 999);
assert(run('part.list', { vehicle: 'gol' }).warnings.some(w => w.code === 'part-masked'));
run('vehicle.update', { id: 'gol', unset: ['handling'] });

/* variante herda, tira a herdada (null) e o original não muda */
run('vehicle.create', { definition: { id: 'sport', base: 'gol' } });
assert.deepStrictEqual(index().sport.parts.map(p => p.id), ['freio_forte', 'grandes']);
run('part.remove', { id: 'sport', slot: 'brakes' });
run('part.remove', { id: 'sport', slot: 'wheels' });
assert.deepStrictEqual(def('sport').parts, { brakes: null, wheels: null });
assert(!index().sport.parts && index().gol.parts.length === 2);
run('history.undo');
assert.deepStrictEqual(index().sport.parts.map(p => p.id), ['grandes']);
run('history.redo');
assert(!index().sport.parts);
run('part.remove', { id: 'gol', slot: 'brakes' });
run('part.remove', { id: 'gol', slot: 'wheels' });
assert(!def('gol').parts && !built('gol').man.partModifiers && built('gol').cfg.mass === stock.cfg.mass, 'volta ao original');
assert.strictEqual(run('part.remove', { id: 'gol', slot: 'wheels' }).changed, false);

/* doador da roda fica referenciado */
assert(run('vehicle.inspect', { id: 'doador' }).references.some(r => r.type === 'part'));

/* aparência: schema, herança e índice */
for (const bad of [{ paint: { color: 'red' } }, { paint: { finish: 'cromado' } }, { glass: { opacity: 2 } }, { teto: {} }, { lights: { intensity: 9 } }])
  throwsCode('invalid', () => run('vehicle.update', { id: 'gol', patch: { appearance: bad } }));
run('vehicle.update', { id: 'gol', patch: { appearance: { paint: { color: '#102030', finish: 'matte' }, lights: { intensity: 2 } } } });
run('vehicle.update', { id: 'sport', patch: { appearance: { paint: { color: '#ff0000' } } } });
assert.deepStrictEqual(index().sport.appearance, { paint: { color: '#ff0000', finish: 'matte' }, lights: { intensity: 2 } });
assert.strictEqual(built('sport').man.appearance.paint.color, '#ff0000');

/* interferência: pontos de para-lama 36 cm acima do cubo */
const folder = at('assets/models/gol'), verts = 40, bin = Buffer.alloc(verts * 32 + 12);
for (let i = 0; i < verts; i++) [.8, .3 + .33, 1.3 + (i % 5) * .001].forEach((v, a) => bin.writeFloatLE(v, i * 12 + a * 4));
fs.writeFileSync(path.join(folder, 'body.bin'), bin);
const man = { dims: { width: 1.8 }, meshes: { body: { file: 'body.bin', verts } } }, wheels = [{ pos: [.8, .3, 1.3], r: .3, width: .2 }];
const fit = (radius, width) => registry.wheelInterference({ folder, man, wheels, radius, width, travel: .15 }).map(w => w.code);
assert.deepStrictEqual(fit(.3), []);
assert.deepStrictEqual(fit(.36), ['part-fit-body']);
assert.deepStrictEqual(fit(.31), ['part-fit-travel']);
assert.deepStrictEqual(fit(.3, .4), ['part-fit-width']);

/* arquivo de peça apagado depois: diagnóstico acusa e dá para tirar */
run('part.install', { id: 'gol', part: 'grandes' });
fs.unlinkSync(at('data/vehicle-parts/grandes.json'));
run('vehicle.reindex');
assert(!index().gol.parts);
assert(run('vehicle.validate', { id: 'gol' }).issues.some(i => i.target === 'parts' && i.severity === 'error'));
run('part.remove', { id: 'gol', slot: 'wheels' });

/* ---------- fase 5B: carroceria ---------- */
for (const bad of [{ slot: 'hood' }, { slot: 'wheels', body: { hide: true } }, { slot: 'spoiler', body: { hide: true } },
  { slot: 'hood', body: { add: 'wing' } }, { slot: 'hood', body: { hide: true, finish: 'black' } }, { slot: 'hood', body: {} }])
  assert(registry.checkPart({ schemaVersion: 1, id: 'x', name: 'x', ...bad }, CarPhysics.PARAMS).length, JSON.stringify(bad));
const ranges = registry.bodyRanges([{ mesh: 'body', name: 'bonnet_ok', parent: 'bonnet_dummy', start: 0, count: 1, verts: 3 },
  { mesh: 'body', name: 'plate_front_ok', parent: 'bump_front_ok', start: 1, count: 1, verts: 3 },
  { mesh: 'body', name: 'chassis', parent: 'chassis_dummy', start: 2, count: 1, verts: 3 }, { mesh: 'door', name: 'bump_rear_ok', start: 0, count: 1, verts: 3 }]);
assert.deepStrictEqual(Object.keys(ranges).sort(), ['frontBumper', 'hood']);
part('capo_liso', { slot: 'hood', mass: -9, body: { finish: 'carbon' } });
part('sem_traseiro', { slot: 'rearBumper', body: { hide: true } });
part('asa', { slot: 'spoiler', mass: 8, modifiers: { drag: { mul: 1.1 } }, body: { add: 'wing' } });
const partsOfGol = () => run('part.list', { vehicle: 'gol' }).parts;
write('assets/models/gol/import.json', { ranges: [{ mesh: 'body', name: 'bonnet_ok', parent: 'bonnet_dummy', start: 0, count: 2, verts: JSON.parse(fs.readFileSync(at('assets/models/gol/model.json'))).meshes.body.verts }] });
const bodyCore = createVehicleCore({ root, careerFiles: [] });
assert.strictEqual(partsOfGol().find(p => p.id === 'asa').compatible, true);
assert.strictEqual(bodyCore.run('part.list', { vehicle: 'gol' }).parts.find(p => p.id === 'capo_liso').compatible, true);
assert(!bodyCore.run('part.list', { vehicle: 'gol' }).parts.find(p => p.id === 'sem_traseiro').compatible, 'sem para-choque separado');
throwsCode('invalid', () => bodyCore.run('part.install', { id: 'gol', part: 'sem_traseiro' }), 'separada');
bodyCore.run('part.install', { id: 'gol', part: 'capo_liso' });
bodyCore.run('part.install', { id: 'gol', part: 'asa' });
let entry = bodyCore.run('vehicle.index').vehicles.gol;
assert.deepStrictEqual(entry.parts.find(p => p.id === 'capo_liso').ranges.map(r => [r.start, r.count]), [[0, 2]]);
assert.deepStrictEqual(entry.parts.find(p => p.id === 'asa').ranges, []);
assert(fs.existsSync(at('data/vehicle-body-parts.json')), 'faixas guardadas para o índice');
VehicleDefs.set(bodyCore.run('vehicle.index'));
assert.deepStrictEqual(VehicleDefs.apply({ wheels: [], materials: [] }, 'gol', {}).bodyParts.map(p => p.slot), ['hood', 'spoiler']);

/* variante: a base propaga, o que é da variante permanece, e o diff mostra cada coisa */
bodyCore.run('variant.create', { base: 'gol', id: 'gol_gt', displayName: 'Gol GT' });
bodyCore.run('vehicle.update', { id: 'gol_gt', patch: { handling: { mass: 1234 }, appearance: { paint: { color: '#00ff00' } } } });
bodyCore.run('vehicle.update', { id: 'gol', patch: { appearance: { paint: { color: '#000001', finish: 'pearl', pearl: '#ff88ff' }, paint2: { color: '#222222' },
  interior: { color: '#333333' }, livery: { style: 'stripes', color: '#ffffff' } } } });
entry = bodyCore.run('vehicle.index').vehicles.gol_gt;
assert.deepStrictEqual([entry.appearance.paint.color, entry.appearance.paint.finish, entry.appearance.livery.style], ['#00ff00', 'pearl', 'stripes']);
assert(entry.parts.some(p => p.id === 'asa') && entry.handling.mass === 1234, 'peças da base chegam à variante');
bodyCore.run('part.remove', { id: 'gol', slot: 'spoiler' });
assert(!bodyCore.run('vehicle.index').vehicles.gol_gt.parts.some(p => p.id === 'asa'), 'mudança na base propaga');
let differences = bodyCore.run('variant.diff', { id: 'gol_gt' });
const diffRow = p => differences.rows.find(r => r.path === p);
assert(diffRow("appearance.paint.color").base === "#000001" && diffRow("appearance.paint.color").own === "#00ff00" && diffRow("handling.mass").own === 1234);
assert(differences.inherited.some(r => r.path === 'appearance.livery.style') && differences.inherited.some(r => r.path === 'parts.hood'));
bodyCore.run('vehicle.update', { id: 'gol_gt', unset: ['appearance.paint.color'] });
assert.strictEqual(bodyCore.run('vehicle.index').vehicles.gol_gt.appearance.paint.color, '#000001', 'voltou a herdar');
throwsCode('invalid', () => bodyCore.run('variant.diff', { id: 'gol' }), 'variante');
throwsCode('duplicate', () => bodyCore.run('variant.create', { base: 'gol', id: 'gol_gt' }));
throwsCode('not_found', () => bodyCore.run('variant.create', { base: 'nada', id: 'x1' }));

/* imagens e texturas */
const picture = Buffer.from('89504e470d0a1a0a0000000d', 'hex'), added = bodyCore.run('vehicle.texture-add', { name: 'Faixa Ção.png', data: picture.toString('base64') });
assert.strictEqual(added.file, 'faixa_cao.png');
assert.strictEqual(bodyCore.run('vehicle.texture-add', { name: 'faixa_cao', data: picture.toString('base64') }).file, 'faixa_cao.png', 'mesmo conteúdo não duplica');
assert.strictEqual(bodyCore.run('vehicle.texture-add', { name: 'faixa_cao', data: Buffer.concat([picture, picture]).toString('base64') }).file, 'faixa_cao_2.png', 'nunca sobrescreve');
throwsCode('invalid', () => bodyCore.run('vehicle.texture-add', { name: 'x', data: Buffer.from('texto qualquer').toString('base64') }), 'PNG');
for (const bad of [{ livery: { style: 'fogo' } }, { livery: { image: '../x.png' } }, { textures: { porta: '../../x.png' } }, { paint: { pearl: 'azul' } }])
  throwsCode('invalid', () => bodyCore.run('vehicle.update', { id: 'gol', patch: { appearance: bad } }));
bodyCore.run('vehicle.update', { id: 'gol', patch: { appearance: { livery: { style: 'image', image: 'faixa_cao.png' }, textures: { porta: 'faixa_cao.png' } } } });
assert.strictEqual(bodyCore.run('vehicle.index').vehicles.gol.appearance.textures.porta, 'faixa_cao.png');

/* peças publicadas no projeto: todas válidas */
const real = registry.loadParts(path.join(require('./project').root(), 'data'), CarPhysics.PARAMS);
assert.deepStrictEqual(real.problems, []);
assert(real.parts.size >= 13 && ['frontBumper', 'rearBumper', 'hood', 'spoiler'].every(s => [...real.parts.values()].some(p => p.slot === s)));

fs.rmSync(root, { recursive: true, force: true });
console.log('Peças e aparência: OK');
