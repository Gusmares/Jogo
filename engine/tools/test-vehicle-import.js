// Importação e reimportação de veículos (GLB/glTF) num projeto falso em pasta temporária: sugestões, formato do jogo,
// rascunho, física, reimportação com peça renomeada, remoção para a lixeira, histórico, API e CLI.
//   node engine/tools/test-vehicle-import.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawnSync } = require('child_process');
const { makeGlb } = require('./vehicle-fixture');
const { createVehicleCore } = require('./vehicle-core');
const project = path.resolve(__dirname, '../../projects/neon-coast');
const VehicleDefs = require(path.join(project, 'js/entities/vehicle-defs.js'));
const CarPhysics = require(path.join(project, 'js/entities/car-physics-core.js'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-import-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data)); };
const json = rel => JSON.parse(fs.readFileSync(at(rel), 'utf8'));
const has = rel => fs.existsSync(at(rel));
const throwsCode = (code, fn) => assert.throws(fn, e => { assert.strictEqual(e.code, code, e.message); return true; });

write('neon.project.json', { name: 'teste' });
write('maps/world.json', { vehicles: [] });
write('origem/carro.glb', makeGlb());
const file = at('origem/carro.glb'), original = fs.readFileSync(file);
process.env.NEON_PROJECT = root;
const { importCommand } = require('./vehicle-import');
const imp = (command, args) => importCommand(root, command, args, []);
const core = createVehicleCore({ root, careerFiles: [] });
const run = (command, args) => core.run(command, args);
const model = id => json('assets/models/' + id + '/model.json');
const previews = () => has('assets/models') ? fs.readdirSync(at('assets/models')).filter(d => d.startsWith('_preview_')) : [];

function checkBins(id) {
  const man = model(id);
  for (const mesh of Object.values(man.meshes)) {
    const bytes = fs.readFileSync(at('assets/models', id, mesh.file));
    assert.strictEqual(bytes.length, mesh.verts * 32 + mesh.indices * 4, mesh.file);
    assert(mesh.groups.every(g => g[2] < man.materials.length), mesh.file + ': material');
  }
  for (const texture of Object.values(man.textures)) assert(has('assets/models/' + id + '/' + texture), texture);
  return man;
}
/* o modelo anda com o solver do jogo */
function drive(man, id) {
  const ground = () => ({ height: 0, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: 0 });
  const car = { x: 0, z: 0, h: 0, speed: 0, steer: 0, kind: man.kind, len: man.dims.len, modelId: id, dims: man.dims, wr: man.wheels[0].r };
  CarPhysics.create(car, man.wheels.map(w => ({ x: w.pos[0], y: w.pos[1], z: w.pos[2], r: w.r, front: w.front })), {}, ground);
  for (let t = 0; t < 6; t += CarPhysics.STEP) CarPhysics.step(car, { throttle: 1 }, CarPhysics.STEP, ground);
  assert(car.speed > 8 && car.z > 20 && Math.abs(car.x) < 2, 'o veículo importado precisa andar: ' + car.speed + ' m/s, x=' + car.x + ' z=' + car.z);
}

(async () => {
  /* análise: nada é gravado */
  const a = imp('vehicle.import-analyze', { file });
  assert.deepStrictEqual([a.settings.up, a.settings.forward, a.settings.scale, a.settings.kind], ['+y', '-z', .01, 'car']);
  assert.strictEqual(a.suggestions.forward.confidence, 'alta');
  const roles = Object.fromEntries(a.nodes.map(n => [n.key, n.role]));
  assert.deepStrictEqual(roles, { Body: 'body', Cabin: 'body', Door_FL: 'door', Wheel_FL: 'wheel-lf', Rim: 'wheel-lf', Wheel_FR: 'wheel-rf', Wheel_RL: 'wheel-lb', Wheel_RR: 'wheel-rb' });
  assert.deepStrictEqual(a.problems, []); assert.strictEqual(a.preview, null); assert(!has('assets/models') || !fs.readdirSync(at('assets/models')).length);
  const shown = imp('vehicle.import-analyze', { file, preview: true });
  assert(has('assets/models/' + shown.preview + '/model.json'));
  imp('vehicle.import-discard', {}); assert.deepStrictEqual(previews(), []);
  const manual = imp('vehicle.import-analyze', { file, roles: { Wheel_RR: 'body' } });
  assert(manual.problems.join().includes('rb'));
  throwsCode('invalid', () => imp('vehicle.import', { file, id: 'carro_glb', roles: { Wheel_RR: 'body' } }));
  throwsCode('invalid', () => imp('vehicle.import', { file, id: '../fora' }));
  throwsCode('invalid', () => imp('vehicle.import', { file: at('neon.project.json'), id: 'x' }));
  write('origem/ruim.gltf', { asset: { version: '2.0' }, buffers: [{ uri: '../neon.project.json', byteLength: 1 }] });
  assert.throws(() => imp('vehicle.import-analyze', { file: at('origem/ruim.gltf') }), /fora da pasta/);

  /* importar: dryRun não grava; depois, rascunho completo */
  assert.strictEqual(imp('vehicle.import', { file, id: 'carro_glb', dryRun: true }).changed, false);
  assert(!has('assets/models/carro_glb') && !has('data/vehicles/carro_glb.json'));
  imp('vehicle.import', { file, id: 'carro_glb', displayName: 'Carro GLB', drive: 'rear' });
  let man = checkBins('carro_glb');
  assert.deepStrictEqual([man.dims.len, man.dims.wheelRadius, man.wheels.length, man.trafficWeight], [4.2, .33, 4, 0]);
  assert(man.wheels[0].pos[0] > 0 && man.wheels[0].pos[2] > 0 && man.wheels[0].front, 'roda 0 = dianteira esquerda');
  assert(man.wheels[1].pos[0] < 0 && man.wheels[2].pos[2] < 0);
  assert(man.door && man.door.sign === -1 && man.door.pivot[0] > .8 && man.door.pivot[2] > .8, 'dobradiça na origem da porta');
  assert(man.materials.some(m => m.paint) && man.materials.some(m => m.glass) && Object.keys(man.textures).length === 1);
  drive(man, 'carro_glb');
  assert.deepStrictEqual(fs.readFileSync(file), original, 'o arquivo de origem não muda');
  let info = run('vehicle.inspect', { id: 'carro_glb' });
  assert(info.imported && info.resolved.status === 'draft' && info.resolved.handling.drive === 'rear' && info.importRecord.source.hash);
  assert.strictEqual(info.issues.length, 0);
  VehicleDefs.set(json('data/vehicles/index.json'));
  assert.strictEqual(VehicleDefs.apply(man, 'carro_glb').axes.drive, 'rear');
  assert.deepStrictEqual(VehicleDefs.traffic([{ id: 'carro_glb', weight: 0 }]), []);
  throwsCode('duplicate', () => imp('vehicle.import', { file, id: 'carro_glb' }));
  const parts = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'vehicle-parts.js'), 'carro_glb'], { env: { ...process.env, NEON_PROJECT: root }, encoding: 'utf8' }).stdout);
  assert.deepStrictEqual(parts.parts.map(p => p.name), ['Body', 'Cabin', 'Door_FL']);

  /* ajustes manuais antes de reimportar */
  const cabin = parts.parts[1];
  run('vehicle.update', { id: 'carro_glb', patch: { wheels: { 3: { radius: .36 } } } });
  run('vehicle.model-data', { id: 'carro_glb', repair: { wheels: { 1: { pos: [-.8, .33, 1.3], r: .31 } },
    parts: { ['body:' + cabin.start]: { name: 'Cabin', mesh: 'body', start: cabin.start, count: cabin.count, verts: cabin.verts, pivot: [0, 1.6, 0], pos: [0, .1, 0], rot: [0, 0, 0], scale: [1, 1, 1] } } } });

  /* reimportar com roda e carroceria renomeadas, peça nova e uma a menos */
  write('origem/carro2.glb', makeGlb({ rename: { Wheel_RR: 'pneu_x', Body: 'Casco' }, noRim: true, extra: true }));
  const again = at('origem/carro2.glb');
  const preview = imp('vehicle.import-analyze', { reimport: 'carro_glb', file: again, preview: true });
  assert.deepStrictEqual(preview.report.renamed.map(r => [r.from, r.to, r.role]).sort(), [['Body', 'Casco', 'body'], ['Wheel_RR', 'pneu_x', 'wheel-rb']]);
  assert.deepStrictEqual(preview.report.ambiguous.map(x => x.name), ['Spoiler']);
  assert.deepStrictEqual(preview.report.missing.map(x => x.name), ['Rim']);
  assert.strictEqual(preview.settings.forward, '-z');
  assert.strictEqual(model('carro_glb').meshes.body.verts, man.meshes.body.verts, 'analisar não reimporta');
  throwsCode('conflict', () => imp('vehicle.reimport', { id: 'carro_glb', file: again, expectedRevision: 'velha' }));
  const result = imp('vehicle.reimport', { id: 'carro_glb', file: again });
  assert.strictEqual(result.report.adjustments.lost.length, 0, JSON.stringify(result.report.adjustments));
  man = checkBins('carro_glb');
  info = run('vehicle.inspect', { id: 'carro_glb' });
  assert.strictEqual(info.definition.wheels[3].radius, .36);
  assert.strictEqual(info.legacy.repairs.wheels[1].r, .31);
  const moved = Object.values(info.legacy.repairs.parts)[0];
  assert(moved.name === 'Cabin' && moved.verts === man.meshes.body.verts && moved.verts !== cabin.verts, 'reparo remapeado para as faixas novas');
  assert(info.importRecord.nodes.some(n => n.key === 'pneu_x' && n.role === 'wheel-rb'));
  assert.strictEqual(info.issues.length, 0, JSON.stringify(info.issues));
  drive(man, 'carro_glb');
  const newVerts = man.meshes.body.verts;
  assert(run('history.undo').moved);
  assert.notStrictEqual(model('carro_glb').meshes.body.verts, newVerts);
  assert.strictEqual(Object.values(run('vehicle.inspect', { id: 'carro_glb' }).legacy.repairs.parts)[0].verts, cabin.verts);
  run('history.redo');
  assert.strictEqual(model('carro_glb').meshes.body.verts, newVerts);

  /* remover: bloqueado enquanto usado; modelo e definição vão para a lixeira e voltam */
  run('vehicle.create', { definition: { id: 'variante', base: 'carro_glb' } });
  throwsCode('referenced', () => run('vehicle.remove', { id: 'carro_glb', confirm: true }));
  run('vehicle.remove', { id: 'variante', confirm: true });
  throwsCode('confirm', () => run('vehicle.remove', { id: 'carro_glb' }));
  run('vehicle.remove', { id: 'carro_glb', confirm: true });
  assert(!has('assets/models/carro_glb') && !has('data/vehicles/carro_glb.json'));
  assert(fs.readdirSync(at('data/.backup/vehicles/trash/models')).length >= 2);
  assert(!json('data/vehicles/index.json').vehicles.carro_glb);
  assert(!json('data/vehicle-repairs.json').models.carro_glb);
  run('history.undo');
  assert(has('assets/models/carro_glb/model.json') && has('data/vehicles/carro_glb.json'));
  assert(json('data/vehicle-repairs.json').models.carro_glb);
  run('history.redo'); assert(!has('assets/models/carro_glb'));
  run('history.undo');

  /* desfazer a própria importação */
  imp('vehicle.import', { file, id: 'outro' });
  write('maps/world.json', { vehicles: [{ model: 'outro' }] });
  throwsCode('referenced', () => run('history.undo'));
  assert(has('assets/models/outro/model.json'));
  write('maps/world.json', { vehicles: [] });
  run('history.undo'); assert(!has('assets/models/outro') && !has('data/vehicles/outro.json'));
  run('history.redo'); assert(has('assets/models/outro/model.json') && has('data/vehicles/outro.json'));

  /* CLI */
  const cli = (...args) => { const r = spawnSync(process.execPath, [path.join(__dirname, 'vehicle-cli.js'), ...args, '--project', root], { encoding: 'utf8' }); return { status: r.status, ...JSON.parse(r.stdout) }; };
  assert.deepStrictEqual(cli('import-analyze', file).problems, []);
  assert.strictEqual(cli('import', file, '--set', 'id=pela_cli').status, 0);
  assert.strictEqual(cli('reimport', 'pela_cli', again).status, 0);
  assert.strictEqual(cli('import', file, '--set', 'id=pela_cli').code, 'duplicate');

  /* lote: conferir não grava; o erro de um não para os outros; cada um é um passo no histórico */
  write('origem/lote um.glb', makeGlb());
  write('origem/quebrado.glb', 'nada');
  const files = [at('origem/lote um.glb'), at('origem/quebrado.glb'), { file }, { file, id: 'pela_cli' }];
  const steps = run('history.list').undo.length;
  const checked = imp('vehicle.import-batch', { files, taken: ['carro'], dryRun: true });
  assert.deepStrictEqual(checked.results.map(r => r.ok), [true, false, true, false]);
  assert.strictEqual(checked.results[0].id, 'lote_um');
  assert.strictEqual(checked.results[2].id, 'carro_2', 'ID automático repetido ganha número');
  assert(!has('assets/models/lote_um') && run('history.list').undo.length === steps && !previews().length);
  const done = imp('vehicle.import-batch', { files });
  assert.strictEqual(done.imported, 2); assert.strictEqual(done.failed, 2);
  assert.strictEqual(run('vehicle.inspect', { id: 'lote_um' }).definition.status, 'draft');
  assert.strictEqual(run('history.list').undo.length, steps + 2);
  const detail = run('history.list', { detail: true }).undo.pop();
  assert(detail.model && detail.changes.some(c => c.path === 'definition.status' && c.after === 'draft'), JSON.stringify(detail));
  throwsCode('invalid', () => imp('vehicle.import-batch', { files: [] }));
  assert.strictEqual(cli('import-batch', at('origem/lote um.glb'), file, '--dry-run').status, 0);

  /* assets sem uso: só lista */
  write('assets/models/_preview_abc/x.bin', 'x');
  write('assets/models/solta/x.bin', 'x');
  write('data/vehicle-textures/orfa.png', 'png');
  write('maps/world.json', { vehicles: [{ model: 'lote_um' }] });
  const unused = run('vehicle.unused-assets'), group = kind => unused.groups.find(g => g.kind === kind).items.map(i => i.id);
  assert(!group('vehicles').includes('lote_um') && group('vehicles').includes('pela_cli'), group('vehicles').join());
  assert(group('folders').includes('_preview_abc') && group('folders').includes('solta'), group('folders').join());
  assert(group('textures').includes('orfa.png'));
  assert(has('assets/models/solta/x.bin') && has('data/vehicle-textures/orfa.png'), 'listar não apaga nada');
  write('maps/world.json', { vehicles: [] });
  fs.rmSync(at('assets/models/_preview_abc'), { recursive: true });

  /* API (mesmo caminho do editor) */
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const command = (name, args) => new Promise((ok, bad) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/__engine/vehicle-command', method: 'POST', headers: { 'Content-Type': 'application/json' } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', d => { body += d; }); res.on('end', () => ok({ status: res.statusCode, ...JSON.parse(body) }));
    });
    req.on('error', bad); req.end(JSON.stringify({ command: name, args }));
  });
  try {
    const analyzed = await command('vehicle.import-analyze', { file, preview: true });
    assert.strictEqual(analyzed.status, 200, analyzed.error); assert(analyzed.preview);
    assert.strictEqual((await command('vehicle.import', { file, id: 'pela_api' })).status, 200);
    assert.strictEqual((await command('vehicle.import', { file, id: 'pela_api' })).code, 'duplicate');
    assert.strictEqual((await command('vehicle.inspect', { id: 'pela_api' })).imported, true);
    assert.deepStrictEqual(previews(), []);
    const batch = await command('vehicle.import-batch', { files: [file], dryRun: true });
    assert.strictEqual(batch.status, 200, batch.error); assert.strictEqual(batch.results[0].ok, true);
  } finally { server.close(); }
  console.log('Importação de veículos: OK');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
