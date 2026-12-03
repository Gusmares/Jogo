// NEON ENGINE — veículos pela linha de comando (mesmos comandos do editor). Saída sempre em JSON.
//   node engine/tools/vehicle-cli.js list [--query gol] [--type bus]
//   node engine/tools/vehicle-cli.js inspect <id>            validate [id | --all]    history
//   node engine/tools/vehicle-cli.js fix <id> <correção> --dry-run   (depois, sem --dry-run, com --confirm)
//   node engine/tools/vehicle-cli.js create <id> [--set base=vw_gol] [--file def.json | --data '{...}']
//   node engine/tools/vehicle-cli.js clone <origem> <novo> [--name "Nome"]
//   node engine/tools/vehicle-cli.js rename <id> <novo-id>          (só veículos criados por definição e sem referências)
//   node engine/tools/vehicle-cli.js update <id> --set handling.maxSpeed=45 [--unset handling.brake] [--file patch.json]
//   node engine/tools/vehicle-cli.js remove <id> --confirm   undo   redo
//   node engine/tools/vehicle-cli.js test <id> [--set mode=neon] [--set scenarios=["frenagem"]] [--set original=true]
//   node engine/tools/vehicle-cli.js compare <id> [outro-id]        (sem o segundo: original x salvo; ou --data '{"a":{...},"b":{...}}')
//   node engine/tools/vehicle-cli.js telemetry [gravação] [outra]   (gravações da pista de testes; com duas, compara. vehicle.spawn: só pela API)
//   node engine/tools/vehicle-cli.js variant <base> <novo> [--name "Nome"]    diff <variante>    texture <imagem.png|jpg> [--name nome]
//   node engine/tools/vehicle-cli.js handling-params                (nomes, unidades e faixas aceitos em handling.*)
//   node engine/tools/vehicle-cli.js parts [id]    install <id> <peça>    uninstall <id> <encaixe>   (peças de data/vehicle-parts)
//   node engine/tools/vehicle-cli.js model-data <modelo> --data '{"drivetrain":{"drive":"rear","steer":"front"}}'   (ou --file: repair, drivetrain, mapping, wheels, colliders, anchors, handling)
//   node engine/tools/vehicle-cli.js import <arquivo.glb|gltf|dff> --set id=meu_carro [--set displayName="Meu carro"]
//        (opcionais: txd, kind=car|bike|bus, up, forward, scale, drive, roles={"peça":"papel"})
//   node engine/tools/vehicle-cli.js import-analyze <arquivo>       reimport <id> [arquivo]
//   node engine/tools/vehicle-cli.js import-batch <arquivo> <arquivo>... [--dry-run]    (vários, como rascunhos)
//   node engine/tools/vehicle-cli.js unused                          (assets sem uso; só lista)     history --set detail=true
//   node engine/tools/vehicle-cli.js traffic [id]    traffic <id> --data '{"regions":{"rj":0},"hours":[6,20]}'   (perfil de trânsito; --data null tira)
// Em qualquer escrita: --dry-run (só mostra o diff) e --rev <revisão esperada> (--rev none = ainda sem definição).
// Projeto: --project <pasta> (padrão: o mesmo das outras ferramentas).
'use strict';
const fs = require('fs');
const P = require('./project');
const { createVehicleCore, merge, VehicleError } = require('./vehicle-core');

const VALUE = ['set', 'unset', 'data', 'file', 'query', 'type', 'name', 'rev', 'project'], SWITCH = ['dry-run', 'confirm', 'all'];
function parse(argv) {
  const words = [], flags = { set: [], unset: [] };
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { words.push(argv[i]); continue; }
    const name = argv[i].slice(2);
    if (SWITCH.includes(name)) { flags[name] = true; continue; }
    if (!VALUE.includes(name)) throw Error('Opção desconhecida: ' + argv[i]);
    const value = argv[++i];
    if (value === undefined) throw Error('Falta o valor de --' + name);
    if (Array.isArray(flags[name])) flags[name].push(value); else flags[name] = value;
  }
  return { words, flags };
}
/* --set a.b.c=valor: o valor é lido como JSON; se não for, vira texto */
function patchFrom(flags) {
  let patch = flags.file ? JSON.parse(fs.readFileSync(flags.file, 'utf8').split(String.fromCharCode(0xFEFF)).join('')) : flags.data ? JSON.parse(flags.data) : {};
  for (const item of flags.set) {
    const eq = item.indexOf('=');
    if (eq < 1) throw Error('Use --set caminho=valor.');
    let value = item.slice(eq + 1);
    try { value = JSON.parse(value); } catch (e) { /* texto */ }
    const keys = item.slice(0, eq).split('.');
    if (keys.some(k => ['__proto__', 'constructor', 'prototype'].includes(k))) throw Error('Caminho proibido: ' + item);
    patch = merge(patch, keys.reduceRight((acc, k) => ({ [k]: acc }), value));
  }
  return patch;
}
function main(argv) {
  const { words, flags } = parse(argv);
  const [verb, first, second] = words;
  const core = createVehicleCore({ root: flags.project || P.projectRoot() });
  const command = { undo: 'history.undo', redo: 'history.redo', history: 'history.list', parts: 'part.list', install: 'part.install', uninstall: 'part.remove',
    unused: 'vehicle.unused-assets', variant: 'variant.create', diff: 'variant.diff', texture: 'vehicle.texture-add', textures: 'vehicle.textures' }[verb] || (String(verb).includes('.') ? verb : 'vehicle.' + verb);
  const args = {};
  if (command === 'vehicle.telemetry') {
    const store = require('./vehicle-telemetry-store'), root = flags.project || P.projectRoot();
    return second ? store.compare(root, first, second) : first ? { recording: store.read(root, first) } : { recordings: store.list(root) };
  }
  if (/^vehicle\.(import|import-analyze|import-batch|import-discard|reimport)$/.test(command)) {
    Object.assign(args, patchFrom(flags));
    if (command === 'vehicle.import-batch') { if (first) args.files = words.slice(1); }
    else if (command === 'vehicle.reimport') Object.assign(args, { id: first }, second ? { file: second } : {});
    else if (first) args.file = first;
    if (flags['dry-run']) args.dryRun = true;
    if (flags.rev !== undefined) args.expectedRevision = flags.rev === 'none' ? null : flags.rev;
    return require('./vehicle-import').importCommand(flags.project || P.projectRoot(), command, args);
  }
  if (flags['dry-run']) args.dryRun = true;
  if (flags.rev !== undefined) args.expectedRevision = flags.rev === 'none' ? null : flags.rev;
  if (command === 'vehicle.list') Object.assign(args, { query: flags.query, vehicleType: flags.type });
  else if (command === 'vehicle.create') args.definition = merge(patchFrom(flags), first ? { id: first } : {});
  else if (command === 'vehicle.clone') Object.assign(args, { id: first, newId: second, displayName: flags.name });
  else if (command === 'variant.create') Object.assign(args, { base: first, id: second }, flags.name !== undefined ? { displayName: flags.name } : {});
  else if (command === 'vehicle.texture-add') Object.assign(args, { name: flags.name || require('path').basename(String(first)), data: fs.readFileSync(first).toString('base64') });
  else if (command === 'part.list') { if (first) args.vehicle = first; }
  else if (command === 'part.install') Object.assign(args, { id: first, part: second });
  else if (command === 'part.remove') Object.assign(args, { id: first, slot: second });
  else if (command === 'vehicle.rename') Object.assign(args, { id: first, newId: second });
  else if (command === 'vehicle.update') Object.assign(args, { id: first, patch: patchFrom(flags), unset: flags.unset });
  else if (command === 'vehicle.remove') Object.assign(args, { id: first, confirm: !!flags.confirm });
  else if (command === 'vehicle.fix') Object.assign(args, { id: first, fix: second, confirm: !!flags.confirm });
  else if (command === 'vehicle.test') Object.assign(args, patchFrom(flags), { id: first });
  else if (command === 'vehicle.compare') Object.assign(args, first ? { a: second ? { id: first } : { id: first, original: true }, b: { id: second || first } } : {}, patchFrom(flags));
  else if (command === 'vehicle.validate') Object.assign(args, { id: first, all: !!flags.all });
  else if (command === 'vehicle.model-data') Object.assign(args, patchFrom(flags), { id: first });
  else if (command === 'history.list') Object.assign(args, patchFrom(flags));
  else if (command === 'vehicle.traffic') Object.assign(args, { id: first }, flags.data || flags.file || flags.set.length ? { profile: patchFrom(flags) } : {});
  else if (first !== undefined) args.id = first;
  return core.run(command, args);
}

if (require.main === module) {
  try {
    if (process.argv.length < 3) throw Error('Uso: node engine/tools/vehicle-cli.js <list|inspect|create|clone|update|remove|validate|undo|redo|history> (detalhes no topo do arquivo)');
    const out = main(process.argv.slice(2));
    console.log(JSON.stringify({ ok: true, ...out }, null, 2));
    if (out.valid === false) process.exitCode = 1;
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: e.message, code: e instanceof VehicleError ? e.code : 'usage', issues: e.issues, references: e.references }, null, 2));
    process.exitCode = 1;
  }
}
module.exports = { main };
