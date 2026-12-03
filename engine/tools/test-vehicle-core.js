// Vehicle Core: schema, comandos, histórico, referências, CLI e API. Projeto falso numa pasta temporária.
//   node engine/tools/test-vehicle-core.js
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawnSync } = require('child_process');
const { createVehicleCore, checkSchema } = require('./vehicle-core');
const { fakeMeshes } = require('./vehicle-fixture');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-vehicles-'));
const at = (...p) => path.join(root, ...p);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof data === 'string' ? data : JSON.stringify(data)); };
const model = (id, kind) => write('assets/models/' + id + '/model.json', { id, name: 'Modelo ' + id, kind, dims: { len: 4, width: 1.8 }, ...fakeMeshes(at('assets/models', id)), handling: { maxSpeed: 39 } });
const def = id => JSON.parse(fs.readFileSync(at('data/vehicles/' + id + '.json'), 'utf8'));
const exists = id => fs.existsSync(at('data/vehicles/' + id + '.json'));
const throwsCode = (code, fn) => assert.throws(fn, e => { assert.strictEqual(e.code, code, e.message); return true; });

model('gol', 'car'); model('moto', 'bike'); model('viatura', 'car'); model('w_pistola', 'prop');
write('assets/catalog.json', { vehicles: [{ id: 'gol', weight: 5, name: 'Gol', kind: 'car' }, { id: 'viatura', name: 'Viatura', kind: 'car', service: 'police' }] });
const legacy = {
  'data/vehicle-repairs.json': { version: 1, models: { gol: { wheels: { 0: { pos: [1, 0, 1], r: .3 } } } } },
  'data/vehicle-drivetrains.json': { version: 1, models: { gol: { drive: 'front', steer: 'front' } } },
  'data/vehicle-mappings/gol.json': { version: 1, category: 'car', parts: { engine: [0, 1, 2] } },
  'data/vehicle-appearance-families.json': { version: 1, families: { gol: ['gol'] } },
  'data/vehicle-import-variants.json': [{ id: 'gol', base: 'gol' }]
};
for (const [file, data] of Object.entries(legacy)) write(file, data);
write('maps/world.json', { vehicles: [] });
const career = at('career.json');
const core = createVehicleCore({ root, careerFiles: [career] });
const run = (command, args) => core.run(command, args);
const legacyBytes = () => Object.keys(legacy).map(f => fs.readFileSync(at(f), 'utf8')).join('|');
const before = legacyBytes();

async function main() {
  /* consultas sobre veículos que só têm dados antigos */
  assert.deepStrictEqual(run('vehicle.list').vehicles.map(v => v.id), ['gol', 'moto', 'viatura'], 'armas/props ficam de fora');
  let info = run('vehicle.inspect', { id: 'gol' });
  assert.strictEqual(info.source, 'legacy'); assert.strictEqual(info.revision, null);
  assert.strictEqual(info.legacy.drivetrain.drive, 'front'); assert(info.legacy.repairs.wheels[0]); assert(info.legacy.mapping.parts.engine);
  assert(info.legacy.importVariant); assert.strictEqual(info.legacy.appearanceFamily.id, 'gol');
  assert.strictEqual(info.resolved.status, 'ready'); assert.strictEqual(info.resolved.gameplay.trafficEnabled, true);
  assert.strictEqual(run('vehicle.inspect', { id: 'moto' }).resolved.vehicleType, 'motorcycle');
  assert(!exists('gol'), 'consultar não grava nada');
  throwsCode('not_found', () => run('vehicle.inspect', { id: 'nada' }));
  throwsCode('invalid', () => run('vehicle.inspect', { id: '../x' }));
  throwsCode('invalid', () => run('constructor'));

  /* criar, simular, duplicar ID */
  let out = run('vehicle.create', { definition: { id: 'esporte', base: 'gol', displayName: 'Gol Esporte' }, dryRun: true });
  assert(out.diff.some(d => d.path === 'base' && d.after === 'gol')); assert(!exists('esporte'), 'dry-run não grava');
  run('vehicle.create', { definition: { id: 'esporte', base: 'gol', displayName: 'Gol Esporte', handling: { massKg: 900 } } });
  assert.deepStrictEqual(def('esporte'), { schemaVersion: 1, status: 'draft', id: 'esporte', base: 'gol', displayName: 'Gol Esporte', handling: { massKg: 900 } }, 'só as diferenças');
  info = run('vehicle.inspect', { id: 'esporte' });
  assert.strictEqual(info.resolved.model.asset, 'gol'); assert.strictEqual(info.resolved.vehicleType, 'automobile');
  assert.strictEqual(info.resolved.gameplay.trafficEnabled, false, 'veículo novo não entra no trânsito sem marcar');
  assert.strictEqual(info.legacy.drivetrain.drive, 'front', 'variante vê os dados antigos do modelo');
  for (const id of ['esporte', 'gol', 'w_pistola']) throwsCode('duplicate', () => run('vehicle.create', { definition: { id } }));
  throwsCode('duplicate', () => run('vehicle.clone', { id: 'gol', newId: 'moto' }));
  for (const id of ['Maiusculo', '../fora', 'index', 'con', '']) throwsCode('invalid', () => run('vehicle.create', { definition: { id } }));

  /* valores não finitos e campos errados */
  for (const bad of [NaN, Infinity, -Infinity, JSON.parse('1e999')]) {
    throwsCode('invalid', () => run('vehicle.update', { id: 'esporte', patch: { handling: { massKg: bad } } }));
    throwsCode('invalid', () => run('vehicle.create', { definition: { id: 'ruim', colliders: { radius: bad } } }));
    throwsCode('invalid', () => run('vehicle.clone', { id: 'gol', newId: 'ruim', displayName: bad }));
    assert.strictEqual(run('vehicle.validate', { definition: { id: 'ruim', wheels: { 0: { pos: [bad, 0, 0] } } } }).valid, false);
  }
  for (const patch of [{ handling: { massKg: 'NaN' } }, { handling: { massKg: null } }, { desconhecido: 1 }, { id: 'outro' }, { model: null }, { model: { asset: 'w_pistola' } },
    { model: { asset: 'nao_existe' } }, { handling: { drive: 'lado' } }, { wheels: { 9: { radius: .4 } } }, { gameplay: { seatCount: 1.5 } }, JSON.parse('{"parts":{"__proto__":"x"}}')]) {
    throwsCode('invalid', () => run('vehicle.update', { id: 'esporte', patch }));
  }
  assert.strictEqual(def('esporte').handling.massKg, 900); assert(!exists('ruim'));
  assert(checkSchema({ schemaVersion: 2, id: 'a' }).length);

  /* base: inexistente, ela mesma, ciclo */
  throwsCode('invalid', () => run('vehicle.create', { definition: { id: 'orfao', base: 'nada' } }));
  throwsCode('invalid', () => run('vehicle.create', { definition: { id: 'eu', base: 'eu' } }));
  run('vehicle.create', { definition: { id: 'neto', base: 'esporte' } });
  throwsCode('invalid', () => run('vehicle.update', { id: 'esporte', patch: { base: 'neto' } }));
  throwsCode('invalid', () => run('vehicle.update', { id: 'gol', patch: { base: 'neto' } }));
  assert.strictEqual(run('vehicle.inspect', { id: 'neto' }).resolved.handling.massKg, 900);
  assert.deepStrictEqual(run('vehicle.inspect', { id: 'neto' }).chain, ['neto', 'esporte', 'gol']);

  /* ready exige modelo; quem herda não pode quebrar */
  run('vehicle.create', { definition: { id: 'vazio' } });
  throwsCode('invalid', () => run('vehicle.update', { id: 'vazio', patch: { status: 'ready' } }));
  run('vehicle.update', { id: 'vazio', patch: { model: { asset: 'gol' } } });
  assert(/^[a-f0-9]{64}$/.test(def('vazio').model.hash));
  run('vehicle.create', { definition: { id: 'filho', base: 'vazio' } });
  run('vehicle.update', { id: 'filho', patch: { status: 'ready' } });
  throwsCode('invalid', () => run('vehicle.update', { id: 'vazio', unset: ['model'] }));

  /* editar: revisão esperada, diff, unset, sem mudança, backup */
  const rev = run('vehicle.inspect', { id: 'esporte' }).revision;
  out = run('vehicle.update', { id: 'esporte', expectedRevision: rev, patch: { handling: { massKg: 950, maxSpeed: 50 } } });
  assert.deepStrictEqual(out.diff.map(d => d.path).sort(), ['handling.massKg', 'handling.maxSpeed']); assert(out.backup && fs.existsSync(at(out.backup)));
  throwsCode('conflict', () => run('vehicle.update', { id: 'esporte', expectedRevision: rev, patch: { favorite: true } }));
  assert.strictEqual(run('vehicle.update', { id: 'esporte', patch: { handling: { massKg: 950 } } }).changed, false);
  run('vehicle.update', { id: 'esporte', unset: ['handling.maxSpeed', 'handling.nada', 'nada.nada'] });
  assert.deepStrictEqual(def('esporte').handling, { massKg: 950 });
  assert.strictEqual({}.polluted, undefined);

  /* overlay de veículo antigo: só a diferença, e o resto continua igual */
  assert.strictEqual(run('vehicle.update', { id: 'gol' }).changed, false); assert(!exists('gol'));
  run('vehicle.update', { id: 'gol', expectedRevision: null, patch: { displayName: 'Gol G2' } });
  assert.deepStrictEqual(def('gol'), { schemaVersion: 1, id: 'gol', displayName: 'Gol G2' });
  info = run('vehicle.inspect', { id: 'gol' });
  assert.strictEqual(info.source, 'overlay'); assert.strictEqual(info.resolved.status, 'ready'); assert.strictEqual(info.resolved.gameplay.trafficEnabled, true);
  assert.strictEqual(run('vehicle.inspect', { id: 'neto' }).resolved.gameplay.trafficEnabled, false);

  /* clonar é independente da origem */
  run('vehicle.clone', { id: 'esporte', newId: 'copia' });
  assert.strictEqual(def('copia').base, 'gol'); assert.strictEqual(def('copia').handling.massKg, 950); assert.strictEqual(def('copia').status, 'draft');
  run('vehicle.clone', { id: 'moto', newId: 'moto2', displayName: 'Outra moto' });
  assert.strictEqual(def('moto2').model.asset, 'moto'); assert.strictEqual(def('moto2').base, undefined);

  /* referências bloqueiam a remoção; remover vai para a lixeira */
  throwsCode('referenced', () => run('vehicle.remove', { id: 'esporte', confirm: true }));        // neto herda
  write('maps/world.json', { vehicles: [{ id: 'v1', model: 'copia' }] });
  write('data/vehicle-traffic.json', { profiles: [{ vehicles: ['copia'] }] });
  write('js/police.js', "const UNITS = ['copia'];");
  write('career.json', { version: 1, ownedVehicles: ['copia'] });
  run('vehicle.update', { id: 'copia', patch: { gameplay: { trafficEnabled: true } } });
  run('vehicle.create', { definition: { id: 'derivado', base: 'copia' } });
  assert.throws(() => run('vehicle.remove', { id: 'copia', confirm: true }), e => {
    assert.deepStrictEqual([...new Set(e.references.map(r => r.type))].sort(), ['career', 'code', 'data', 'map', 'traffic', 'variant']); return true;
  });
  assert(exists('copia'));
  throwsCode('confirm', () => run('vehicle.remove', { id: 'moto2' }));
  assert.strictEqual(run('vehicle.remove', { id: 'moto2', dryRun: true }).changed, true); assert(exists('moto2'));
  out = run('vehicle.remove', { id: 'moto2', confirm: true });
  assert(!exists('moto2')); assert(out.backup.startsWith('data/.backup/vehicles/trash/') && fs.existsSync(at(out.backup)));
  throwsCode('not_found', () => run('vehicle.remove', { id: 'moto', confirm: true }));
  assert(fs.existsSync(at('assets/models/moto/model.json')), 'assets nunca são apagados');

  /* desfazer / refazer */
  run('history.undo'); assert.strictEqual(def('moto2').displayName, 'Outra moto');
  assert.strictEqual(run('history.redo', { dryRun: true }).command, 'vehicle.remove'); assert(exists('moto2'));
  run('history.redo'); assert(!exists('moto2'));
  throwsCode('conflict', () => run('history.redo'));
  run('history.undo');
  run('vehicle.update', { id: 'moto2', patch: { favorite: true } });
  throwsCode('conflict', () => run('history.redo'));
  run('history.undo'); assert.strictEqual(def('moto2').favorite, undefined);
  run('history.undo'); assert(exists('moto2'));      // o próximo desfazer é a criação do "derivado"
  assert(!exists('derivado'));
  write('data/vehicles/copia.json', { ...def('copia'), description: 'editado à mão' });
  throwsCode('conflict', () => run('history.undo'));
  assert.strictEqual(def('copia').description, 'editado à mão');
  assert.strictEqual(run('vehicle.validate').valid, true);
  write('data/vehicles/quebrado.json', '{ruim');
  assert.strictEqual(run('vehicle.validate').valid, false);
  assert(run('vehicle.list').vehicles.find(v => v.id === 'quebrado').error);
  assert(run('vehicle.inspect', { id: 'quebrado' }).issues.length);
  fs.unlinkSync(at('data/vehicles/quebrado.json'));
  assert.strictEqual(legacyBytes(), before, 'dados antigos intactos');

  /* trocar o ID: um passo só no histórico, bloqueado por quem usa */
  run('vehicle.create', { definition: { id: 'antigo', base: 'gol', displayName: 'Antigo' } });
  throwsCode('invalid', () => run('vehicle.rename', { id: 'gol', newId: 'gol2' }));
  throwsCode('duplicate', () => run('vehicle.rename', { id: 'antigo', newId: 'moto' }));
  assert.strictEqual(run('vehicle.rename', { id: 'antigo', newId: 'novo_id', dryRun: true }).from, 'antigo'); assert(exists('antigo'));
  run('vehicle.rename', { id: 'antigo', newId: 'novo_id' });
  assert(!exists('antigo')); assert.strictEqual(def('novo_id').displayName, 'Antigo');
  run('history.undo'); assert(exists('antigo') && !exists('novo_id'));
  run('history.redo'); assert(exists('novo_id') && !exists('antigo'));
  run('vehicle.create', { definition: { id: 'filho_ren', base: 'novo_id' } });
  throwsCode('referenced', () => run('vehicle.rename', { id: 'novo_id', newId: 'outro_id' }));

  run('vehicle.create', { definition: { id: 'no_transito', base: 'gol', gameplay: { trafficEnabled: true } } });
  throwsCode('referenced', () => run('vehicle.remove', { id: 'no_transito', confirm: true }));
  run('history.undo'); assert(!exists('no_transito'), 'desfazer a criação não é bloqueado pela própria marcação');

  /* CLI */
  write('neon.project.json', { format: 'neon-project', version: 1, name: 'teste' });
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'vehicle-cli.js'), ...args, '--project', root], { encoding: 'utf8' });
    return { status: r.status, ...JSON.parse(r.stdout) };
  };
  assert.strictEqual(cli('create', 'pela_cli', '--set', 'base=gol', '--set', 'handling.massKg=1200').status, 0);
  assert.strictEqual(cli('clone', 'pela_cli', 'pela_cli_2').status, 0);
  assert.strictEqual(cli('update', 'pela_cli', '--set', 'handling.massKg=1300', '--set', 'displayName=Pela CLI').status, 0);
  assert.strictEqual(def('pela_cli').handling.massKg, 1300); assert.strictEqual(def('pela_cli').displayName, 'Pela CLI');
  for (const value of ['NaN', '1e999']) assert.strictEqual(cli('update', 'pela_cli', '--set', 'handling.massKg=' + value).code, 'invalid');
  assert.strictEqual(cli('undo').status, 0); assert.strictEqual(def('pela_cli').handling.massKg, 1200);
  assert.strictEqual(cli('inspect', 'pela_cli').resolved.model.asset, 'gol');
  assert.strictEqual(cli('remove', 'pela_cli_2').code, 'confirm');
  assert.strictEqual(cli('remove', 'pela_cli_2', '--confirm').status, 0);

  /* API (mesmas rotas do editor) */
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [career] });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); });
  const request = (method, route, data, headers) => new Promise((ok, bad) => {
    const text = data === undefined ? null : typeof data === 'string' ? data : JSON.stringify(data);
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path: '/__engine/' + route, method, headers: { ...(text ? { 'Content-Type': 'application/json' } : {}), ...headers } }, res => {
      let body = ''; res.setEncoding('utf8'); res.on('data', d => body += d); res.on('end', () => ok({ status: res.statusCode, ...JSON.parse(body) }));
    });
    req.on('error', bad); req.end(text);
  });
  const command = (name, args) => request('POST', 'vehicle-command', { command: name, args });
  try {
    assert((await request('GET', 'vehicles')).vehicles.some(v => v.id === 'pela_cli'));
    assert((await request('GET', 'vehicles?query=outra')).vehicles.every(v => v.id === 'moto2'));
    assert.strictEqual((await command('vehicle.create', { definition: { id: 'pela_api', base: 'gol' } })).status, 200);
    assert.strictEqual((await command('vehicle.clone', { id: 'pela_api', newId: 'pela_api_2' })).status, 200);
    const read = await request('GET', 'vehicle?id=pela_api');
    assert.strictEqual((await command('vehicle.update', { id: 'pela_api', expectedRevision: read.revision, patch: { displayName: 'API' } })).status, 200);
    assert.strictEqual((await command('vehicle.update', { id: 'pela_api', expectedRevision: read.revision, patch: { displayName: 'velha' } })).status, 409);
    let r = await request('POST', 'vehicle-command', '{"command":"vehicle.update","args":{"id":"pela_api","patch":{"handling":{"massKg":1e999}}}}');
    assert.strictEqual(r.status, 422); assert(r.issues.length);
    assert.strictEqual((await command('history.undo')).status, 200); assert.strictEqual(def('pela_api').displayName, undefined);
    assert.strictEqual((await command('history.redo')).status, 200); assert.strictEqual(def('pela_api').displayName, 'API');
    assert((await request('GET', 'vehicle-history')).undo.length);
    assert.strictEqual((await command('vehicle.remove', { id: 'copia', confirm: true })).code, 'referenced');
    assert.strictEqual((await request('GET', 'vehicle?id=nada')).status, 404);
    assert.strictEqual((await command('apagar.tudo')).status, 422);
    r = await request('POST', 'vehicle-command', { command: 'history.undo' }, { Origin: 'http://exemplo.invalid' });
    assert.strictEqual(r.status, 403);
  } finally { server.close(); }
  assert.strictEqual(legacyBytes(), before);
  await modelData();
}

/* dados por modelo (reparos, eixos, pontos): um passo no histórico, e a definição não esconde o que foi gravado */
async function modelData() {
  write('assets/models/uno/model.json', { id: 'uno', kind: 'car', wheels: [{}, {}], door: {}, meshes: { door: { verts: 9 } } });
  const json = file => JSON.parse(fs.readFileSync(at(file), 'utf8'));
  const repairs = () => json('data/vehicle-repairs.json').models.uno;
  const wheel = r => ({ pos: [1, 0, 1], r });
  run('vehicle.update', { id: 'uno', patch: { wheels: { 0: { radius: .5 }, 1: { radius: .6 } }, handling: { drive: 'rear', brake: 3 } } });
  run('vehicle.create', { definition: { id: 'uno_sport', base: 'uno', wheels: { 0: { radius: .7 } } } });
  const revision = run('vehicle.inspect', { id: 'uno' }).dataRevision;
  const args = { id: 'uno', expectedRevision: revision, repair: { wheels: { 0: wheel(.3) } }, drivetrain: { drive: 'all', steer: 'front' },
    mapping: { version: 1, category: 'car', parts: { engine: [0, 1, 2] } } };
  let out = run('vehicle.model-data', { ...args, dryRun: true });
  assert(out.changed && !fs.existsSync(at('data/vehicle-mappings/uno.json')), 'dry-run não grava');
  const count = run('history.list').undo.length;
  out = run('vehicle.model-data', args);
  assert.strictEqual(run('history.list').undo.length, count + 1, 'um passo só');
  assert.deepStrictEqual(repairs().wheels, { 0: wheel(.3) });
  assert.deepStrictEqual(def('uno').wheels, { 1: { radius: .6 } }, 'só a roda gravada sai da definição');
  assert.deepStrictEqual(def('uno').handling, { brake: 3 });
  assert.deepStrictEqual(out.variants.map(v => [v.id, v.wheels, v.axes]), [['uno_sport', ['0'], false]], 'avisa a variante');
  assert.strictEqual(def('uno_sport').wheels[0].radius, .7, 'a variante não é alterada');
  assert.strictEqual(json('data/vehicle-repairs.json').models.gol.wheels[0].r, .3, 'os outros modelos ficam');
  throwsCode('conflict', () => run('vehicle.model-data', args));
  for (const bad of [{ repair: { wheels: { 5: wheel(.3) } } }, { repair: { wheels: { 0: wheel(NaN) } } }, { drivetrain: { drive: 'x' } }, { mapping: {} }, { wheels: ['__proto__'] }]) {
    throwsCode('invalid', () => run('vehicle.model-data', { id: 'uno', ...bad }));
  }
  throwsCode('not_found', () => run('vehicle.model-data', { id: 'nada', drivetrain: null }));

  run('history.undo');
  assert.strictEqual(repairs(), undefined); assert.strictEqual(def('uno').wheels[0].radius, .5); assert.strictEqual(def('uno').handling.drive, 'rear');
  assert(!fs.existsSync(at('data/vehicle-mappings/uno.json')));
  run('history.redo');
  assert.strictEqual(repairs().wheels[0].r, .3); assert.strictEqual(def('uno').wheels[0], undefined);
  write('data/vehicle-repairs.json', { version: 1, models: { uno: { wheels: { 0: wheel(.9) } } } });
  throwsCode('conflict', () => run('history.undo'));
  assert(fs.existsSync(at('data/vehicle-mappings/uno.json')), 'conflito não desfaz nada pela metade');

  /* oficina (2C): colisão, âncoras, nomes de peça e materiais; a definição do modelo nasce e some com o desfazer, mesmo com variante */
  {
    write('assets/models/carro/model.json', { id: 'carro', name: 'Carro', kind: 'car', dims: { len: 4, width: 1.8 },
      materials: [{ tex: null, color: [1, 2, 3] }, { tex: 'v', color: [4, 5, 6], glass: true }], meshes: { body: { verts: 30 } }, wheels: [] });
    run('vehicle.create', { definition: { id: 'carro_x', base: 'carro' } });
    const repair = { wheels: {}, labels: { 'body:0': { verts: 30, name: ' Capô ', group: 'Frente' } }, materials: { 1: { tex: 'v', finish: 'solid' } } };
    const anchors = { 'seat-driver': { pos: [.4, .9, 0] } };
    const out = run('vehicle.model-data', { id: 'carro', repair, colliders: { radius: 1, halfLength: 1.2 }, anchors });
    assert.strictEqual(out.repair.labels['body:0'].name, 'Capô');
    assert.deepStrictEqual(def('carro'), { schemaVersion: 1, id: 'carro', colliders: { radius: 1, halfLength: 1.2 }, anchors });
    const index = () => run('vehicle.index').vehicles;
    assert.deepStrictEqual([index().carro_x.colliders.radius, index().carro_x.anchors], [1, anchors], 'a variante herda');
    for (const bad of [{ colliders: { radius: 99 } }, { anchors: { x: { pos: [1] } } }, { repair: { wheels: {}, materials: { 7: { tex: '', finish: 'solid' } } } },
      { repair: { wheels: {}, labels: { 'body:0': { verts: 31, name: 'x' } } } }, { repair: { wheels: {}, materials: { 0: { tex: '', finish: 'x' } } } }]) {
      throwsCode('invalid', () => run('vehicle.model-data', { id: 'carro', ...bad }));
    }
    run('history.undo');
    assert.strictEqual(index().carro, undefined, 'desfazer tira a definição criada, mesmo com variante');
    assert.strictEqual(index().carro_x.colliders, undefined);
    run('history.redo');
    run('vehicle.update', { id: 'carro_x', patch: { colliders: { radius: .8 } } });
    const again = run('vehicle.model-data', { id: 'carro', colliders: null, anchors: {} });
    assert.deepStrictEqual(again.variants.map(v => [v.id, v.fields]), [['carro_x', ['colliders']]], 'avisa a variante com colisão própria');
    assert.deepStrictEqual(def('carro'), { schemaVersion: 1, id: 'carro' });
    run('history.undo'); run('history.undo'); run('history.undo'); run('history.undo');
  }

  /* dirigibilidade do modelo (3B): um passo, sem mexer nos eixos da definição; variante com ajuste próprio é avisada */
  {
    write('assets/models/hand/model.json', { id: 'hand', kind: 'car', dims: { len: 4 }, wheels: [] });
    run('vehicle.update', { id: 'hand', patch: { handling: { drive: 'rear', mass: 900 } } });
    run('vehicle.create', { definition: { id: 'hand_x', base: 'hand', handling: { mass: 2000 } } });
    let out = run('vehicle.model-data', { id: 'hand', handling: { mass: 1500, travel: .2 } });
    assert.deepStrictEqual(def('hand').handling, { mass: 1500, travel: .2, drive: 'rear' });
    assert.deepStrictEqual(out.variants.map(v => [v.id, v.tuning]), [['hand_x', ['mass']]]);
    for (const bad of [{ mass: "x" }, { drive: 'all' }, { mass: NaN }, 5]) throwsCode('invalid', () => run('vehicle.model-data', { id: 'hand', handling: bad }));
    out = run('vehicle.model-data', { id: 'hand', handling: null });
    assert.deepStrictEqual(def('hand').handling, { drive: 'rear' });
    run('history.undo');
    assert.strictEqual(def('hand').handling.mass, 1500);
    /* fase 6B: som por veículo */
    out = run('vehicle.model-data', { id: 'hand', audio: { profile: 'pesado', hornPitch: 1.5 } });
    assert.strictEqual(out.definition.audio.profile, 'pesado');
    assert.strictEqual(JSON.parse(fs.readFileSync(at('data/vehicles/index.json'), 'utf8')).vehicles.hand.audio.hornPitch, 1.5);
    for (const bad of [{ pitch: 9 }, { profile: 'A B' }, { radio: 1 }, 5]) throwsCode('invalid', () => run('vehicle.model-data', { id: 'hand', audio: bad }));
    out = run('vehicle.model-data', { id: 'hand', audio: null });
    assert(!out.definition?.audio);
    run('history.undo'); run('history.undo');
    run('history.undo'); run('history.undo'); run('history.undo');
  }

  /* rotas antigas do inspetor entram no mesmo histórico */
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [career] });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const post = (route, data) => fetch('http://127.0.0.1:' + server.address().port + '/__engine/' + route,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(r => r.json());
  try {
    assert.strictEqual((await post('save-vehicle-repair', { id: 'uno', repair: { wheels: { 1: wheel(.4) } } })).repair.wheels[1].r, .4);
    assert.strictEqual(def('uno').wheels, undefined);
    assert.strictEqual(run('history.list').undo.pop().command, 'vehicle.model-data');
    assert.strictEqual((await post('save-vehicle-drivetrain', { id: 'uno', settings: null })).settings, null);
    assert.strictEqual(json('data/vehicle-drivetrains.json').models.uno, undefined);
    assert.strictEqual((await post('save-vehicle-mapping', { id: 'uno', data: { version: 1, category: 'bus', parts: {} } })).data.category, 'bus');
    assert.strictEqual((await post('save-vehicle-repair', { id: 'uno', repair: { wheels: { 0: wheel(99) } } })).ok, false);
    run('history.undo'); run('history.undo'); run('history.undo');
    assert.strictEqual(json('data/vehicle-mappings/uno.json').category, 'car');
    assert.strictEqual(json('data/vehicle-drivetrains.json').models.uno.drive, 'all');
    assert.deepStrictEqual(def('uno').wheels, { 1: { radius: .6 } });
  } finally { server.close(); }
}

main().then(() => console.log('Vehicle Core: OK'), e => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
