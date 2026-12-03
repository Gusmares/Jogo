// NEON ENGINE — Vehicle Core: schema v1 das definições de veículo e os comandos (UI, CLI e IA passam por aqui).
//
// Definição: data/vehicles/<id>.json, guardando SÓ as diferenças em relação à base (base -> modelo convertido).
// Reparos, eixos e pontos mapeados (vehicle-repairs, vehicle-drivetrains, vehicle-mappings) são gravados por vehicle.model-data,
// com o mesmo histórico; import-variants e famílias são só lidos.
// O JOGO lê data/vehicles/index.json (herança já resolvida), reescrito por este core a cada mudança.
//
// Unidades SI: metros, quilogramas, segundos, newtons; rotações em graus.
// Eixos do veículo: +Z frente, +Y para cima, +X esquerda (lado do motorista); y = 0 é o chão.
//
// id            [a-z0-9_-], 1..64, único entre definições e modelos
// base          id de outro veículo do qual herda (variante)
// displayName, manufacturer, description
// vehicleType classifica a carroceria. serviceRole classifica a função, independentemente da carroceria.
// status        draft | ready          enabled, favorite  (não são herdados)
// model         { asset: pasta em assets/models, hash: sha256 do model.json }
// wheels        { "<índice>": { pos:[x,y,z] m, radius m, width m, rot:[x,y,z] graus } }
// anchors       { "<nome>": { pos:[x,y,z] m, rot:[x,y,z] graus } }
// colliders     { halfLength m, radius m }  (os círculos no plano que o jogo usa)
// handling      { drive, steer: front|rear|all, <parâmetro>: número | booleano }
//               parâmetros, unidades e limites: PARAMS em js/entities/car-physics-core.js do projeto (vehicle.handling-params)
// audio         { profile (perfil de assets/audio/manifest.json), pitch, volume, rpmMax (motor), filter, pops (escape),
//                 tirePitch, tireVolume, doorPitch, doorVolume, hornPitch, hornVolume }   limites: AUDIO; sem o campo = automático
// parts         { "<slot>": "<peça>" | null }   peças de data/vehicle-parts (vehicle-parts-registry.js); null = de fábrica
//               (rodas, mecânica e carroceria: para-choques, capô, aerofólio)
// slots         { "<slot>": { ... } }
// appearance    { paint: { color "#rrggbb", finish gloss|metallic|matte|pearl, pearl "#rrggbb" }, paint2: { color, finish },
//                 interior: { color }, glass: { color, opacity 0.05..0.95 }, lights: { head, tail (cores), intensity 0..3 },
//                 wheels: { color }, livery: { style none|stripes|side|roof|skirt|image, color, image "arquivo" },
//                 textures: { "<textura do modelo>": "arquivo" | null } }      arquivos em data/vehicle-textures/
// Variante = definição com "base": variant.create cria, variant.diff mostra o que ela muda; o resto vem da base.
// gameplay      { seatCount, trafficEnabled, trafficWeight }  (trânsito não é herdado: só entra se marcado)
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { normalizeVehicleRepair, normalizeVehicleMapping, normalizeVehicleDrivetrain } = require('./vehicle-model-data');
const { inspectModel, inspectUse, sortIssues, countIssues } = require('./vehicle-validate');
const registry = require('./vehicle-parts-registry');

const SCHEMA_VERSION = 1;
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RESERVED = /^(index|constructor|prototype|con|prn|aux|nul|com\d|lpt\d)$/;
const FIELDS = ['schemaVersion', 'id', 'base', 'displayName', 'manufacturer', 'description', 'vehicleType', 'serviceRole', 'status', 'enabled', 'favorite',
  'model', 'wheels', 'anchors', 'colliders', 'handling', 'audio', 'parts', 'slots', 'appearance', 'gameplay'];
const OWN_ONLY = ['schemaVersion', 'id', 'base', 'status', 'enabled', 'favorite'];       // não passam da base para a variante
const TYPES = ['automobile', 'pickup', 'suv', 'motorcycle', 'bus', 'truck', 'van', 'equipment', 'other'];
const SERVICE_ROLES = ['civilian', 'police', 'fire', 'medical', 'military', 'taxi', 'media', 'security', 'utility', 'funeral', 'construction', 'agriculture', 'freight', 'commercial'];
const LEGACY_SERVICE_ROLES = {
  policia: 'police', choque: 'police', pf: 'police', caveirao: 'police', bombeiros: 'fire', samu: 'medical',
  exercito: 'military', imprensa: 'media', forte: 'security', funeraria: 'funeral', rural: 'agriculture',
  obra: 'construction', carga: 'freight'
};
const KIND_TYPE = { car: 'automobile', bike: 'motorcycle', bus: 'bus' };
const TRAFFIC_REGIONS = ['sp', 'rj', 'rodovia'];
const LEGACY_FILES = ['vehicle-repairs.json', 'vehicle-drivetrains.json', 'vehicle-appearance-families.json', 'vehicle-import-variants.json'];
const KEEP_BACKUPS = 20, KEEP_HISTORY = 100;

class VehicleError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; this.http = { invalid: 422, not_found: 404 }[code] || 409; Object.assign(this, extra); }
}
const fail = (code, message, extra) => { throw new VehicleError(code, message, extra); };

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
  : isObj(v) ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v);
const revisionOf = def => def ? crypto.createHash('sha256').update(stable(def)).digest('hex').slice(0, 16) : null;
const validId = id => typeof id === 'string' && ID.test(id) && !RESERVED.test(id);
const checkId = (id, what = 'id') => { if (!validId(id)) fail('invalid', what + ' inválido: use a-z 0-9 _ - (1 a 64 caracteres, começando por letra ou número).'); return id; };

/* objetos se combinam chave a chave; listas, valores simples e null substituem */
function merge(a, b) {
  if (!isObj(a) || !isObj(b)) return clone(b);
  const out = clone(a);
  for (const k of Object.keys(b)) out[k] = has(out, k) ? merge(out[k], b[k]) : clone(b[k]);
  return out;
}
function diff(before, after, at = '', out = []) {
  if (isObj(before) && isObj(after)) for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) diff(before[k], after[k], at ? at + '.' + k : k, out);
  else if (before === undefined && isObj(after) && Object.keys(after).length) diff({}, after, at, out);
  else if (after === undefined && isObj(before) && Object.keys(before).length) diff(before, {}, at, out);
  else if (stable(before) !== stable(after)) out.push({ path: at, before, after });
  return out;
}
function inheritable(def) {
  const out = clone(def);
  for (const k of OWN_ONLY) delete out[k];
  if (out.gameplay) { delete out.gameplay.trafficEnabled; delete out.gameplay.trafficWeight; }
  return out;
}

/* aparência com efeito no jogo (vehicle-models.js): cor, lista de opções ou [mín, máx] */
const LOOK = { paint: { color: 'color', finish: ['gloss', 'metallic', 'matte', 'pearl'], pearl: 'color' },
  paint2: { color: 'color', finish: ['gloss', 'metallic', 'matte'] }, interior: { color: 'color' },
  glass: { color: 'color', opacity: [.05, .95] }, lights: { head: 'color', tail: 'color', intensity: [0, 3] }, wheels: { color: 'color' },
  livery: { style: ['none', 'stripes', 'side', 'roof', 'skirt', 'image'], color: 'color', image: 'file' } };
const TEXTURE_FILE = /^[a-z0-9][a-z0-9_-]{0,63}\.(png|jpg)$/, TEXTURE_NAME = /^[^.\\/]{1,64}$/, TEXTURE_BYTES = 4 * 1024 * 1024;

/* som do veículo com efeito no jogo (js/gameplay/sfx.js): [mín, máx] */
const AUDIO = { pitch: [.4, 2], volume: [0, 2], rpmMax: [3000, 9000], filter: [0, 12000], pops: [0, 1], tirePitch: [.5, 1.6], tireVolume: [0, 2],
  doorPitch: [.5, 1.6], doorVolume: [0, 2], hornPitch: [.3, 2], hornVolume: [0, 2] };

/* ---------- schema (sem olhar o disco) ---------- */
function checkSchema(def) {
  const issues = [], err = (p, message) => issues.push({ severity: 'error', path: p, message });
  if (!isObj(def)) { err('', 'A definição precisa ser um objeto.'); return issues; }
  let nodes = 0;
  (function walk(v, p, depth) {                                        // vale para tudo: números finitos, sem chaves perigosas, tamanho limitado
    if (++nodes > 20000 || depth > 8) { if (!issues.some(i => i.path === '*')) err('*', 'Definição grande ou aninhada demais.'); return; }
    if (typeof v === 'number') { if (!Number.isFinite(v)) err(p, 'Número não finito.'); }
    else if (typeof v === 'string') { if (v.length > 2000) err(p, 'Texto longo demais.'); }
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '.' + i, depth + 1));
    else if (isObj(v)) for (const k of Object.keys(v)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') err(p ? p + '.' + k : k, 'Nome de campo proibido.');
      else walk(v[k], p ? p + '.' + k : k, depth + 1);
    }
    else if (v !== null && typeof v !== 'boolean') err(p, 'Tipo de valor não aceito.');
  })(def, '', 0);
  if (issues.length) return issues;

  const num = (v, p, min, max) => { if (typeof v !== 'number' || v < min || v > max) err(p, 'Precisa ser um número entre ' + min + ' e ' + max + '.'); };
  const vec = (v, p, lim) => { if (!Array.isArray(v) || v.length !== 3 || v.some(n => typeof n !== 'number' || Math.abs(n) > lim)) err(p, 'Precisa ser [x, y, z] com módulo até ' + lim + '.'); };
  const obj = (v, p) => { if (isObj(v)) return true; err(p, 'Precisa ser um objeto.'); return false; };
  const only = (v, p, keys) => { for (const k of Object.keys(v)) if (!keys.includes(k)) err(p ? p + '.' + k : k, 'Campo desconhecido.'); };
  const entries = (v, p, key, each) => {
    if (!obj(v, p)) return;
    for (const [k, x] of Object.entries(v)) if (!key.test(k)) err(p + '.' + k, 'Nome inválido.'); else each(x, p + '.' + k, k);
  };

  only(def, '', FIELDS);
  if (def.schemaVersion !== SCHEMA_VERSION) err('schemaVersion', 'schemaVersion precisa ser ' + SCHEMA_VERSION + '.');
  if (!validId(def.id)) err('id', 'ID inválido (a-z 0-9 _ -, 1 a 64 caracteres).');
  if (def.base !== undefined && !validId(def.base)) err('base', 'ID de base inválido.');
  for (const [k, max] of [['displayName', 80], ['manufacturer', 80], ['description', 2000]]) {
    if (def[k] !== undefined && (typeof def[k] !== 'string' || def[k].length > max || (k === 'displayName' && !def[k].trim()))) err(k, 'Texto inválido (até ' + max + ' caracteres).');
  }
  if (def.vehicleType !== undefined && !TYPES.includes(def.vehicleType)) err('vehicleType', 'Use ' + TYPES.join(', ') + '.');
  if (def.serviceRole !== undefined && !SERVICE_ROLES.includes(def.serviceRole)) err('serviceRole', 'Função de serviço desconhecida.');
  if (def.status !== undefined && !['draft', 'ready'].includes(def.status)) err('status', 'Use draft ou ready.');
  for (const k of ['enabled', 'favorite']) if (def[k] !== undefined && typeof def[k] !== 'boolean') err(k, 'Precisa ser verdadeiro ou falso.');
  if (def.model !== undefined && obj(def.model, 'model')) {
    only(def.model, 'model', ['asset', 'hash']);
    if (def.model.asset !== undefined && !validId(def.model.asset)) err('model.asset', 'Nome de asset inválido (pasta em assets/models).');
    if (def.model.hash !== undefined && !/^[a-f0-9]{64}$/.test(def.model.hash)) err('model.hash', 'Hash precisa ser sha256 em hexadecimal.');
  }
  if (def.wheels !== undefined) entries(def.wheels, 'wheels', /^(0|[1-9]\d?)$/, (w, p) => {
    if (!obj(w, p)) return;
    only(w, p, ['pos', 'radius', 'width', 'rot']);
    if (w.pos !== undefined) vec(w.pos, p + '.pos', 30);
    if (w.rot !== undefined) vec(w.rot, p + '.rot', 360);
    if (w.radius !== undefined) num(w.radius, p + '.radius', .1, 3);
    if (w.width !== undefined) num(w.width, p + '.width', .05, 10);
  });
  if (def.anchors !== undefined) entries(def.anchors, 'anchors', /^[a-z][a-z0-9_-]{0,63}$/, (a, p) => {
    if (!obj(a, p)) return;
    only(a, p, ['pos', 'rot']);
    if (a.pos !== undefined) vec(a.pos, p + '.pos', 100);
    if (a.rot !== undefined) vec(a.rot, p + '.rot', 360);
  });
  if (def.colliders !== undefined && obj(def.colliders, 'colliders')) {
    only(def.colliders, 'colliders', ['halfLength', 'radius']);
    if (def.colliders.halfLength !== undefined) num(def.colliders.halfLength, 'colliders.halfLength', 0, 30);
    if (def.colliders.radius !== undefined) num(def.colliders.radius, 'colliders.radius', .1, 10);
  }
  // aqui só tipo e finitude; nomes e limites são conferidos contra a física do projeto em check()
  if (def.handling !== undefined) entries(def.handling, 'handling', /^[A-Za-z][A-Za-z0-9]{0,39}$/, (v, p, k) => {
    if (k === 'drive' || k === 'steer') { if (!['front', 'rear', 'all'].includes(v)) err(p, 'Use front, rear ou all.'); return; }
    const n = x => typeof x === 'number' && Math.abs(x) <= 1e7;
    if (!(n(v) || typeof v === 'boolean' || (Array.isArray(v) && v.length <= 32 && v.every(n)))) err(p, 'Precisa ser número, booleano ou lista de números.');
  });
  if (def.audio !== undefined && obj(def.audio, 'audio')) {
    only(def.audio, 'audio', ['profile', ...Object.keys(AUDIO)]);
    const { profile } = def.audio;
    if (profile !== undefined && !(typeof profile === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(profile))) err('audio.profile', 'Use o nome de um perfil de assets/audio/manifest.json.');
    for (const [k, [min, max]] of Object.entries(AUDIO)) if (def.audio[k] !== undefined) num(def.audio[k], 'audio.' + k, min, max);
  }
  if (def.parts !== undefined) entries(def.parts, 'parts', /^[A-Za-z][A-Za-z0-9_-]{0,63}$/, (v, p) => { if (v !== null && !validId(v)) err(p, 'Use o ID da peça ou null.'); });
  if (def.slots !== undefined) entries(def.slots, 'slots', /^[A-Za-z][A-Za-z0-9_-]{0,63}$/, (v, p) => { obj(v, p); });
  if (def.appearance !== undefined && obj(def.appearance, 'appearance')) {
    only(def.appearance, 'appearance', [...Object.keys(LOOK), 'textures']);
    const textures = def.appearance.textures;
    if (textures !== undefined) entries(textures, 'appearance.textures', TEXTURE_NAME, (v, p) => {
      if (v !== null && !(typeof v === 'string' && TEXTURE_FILE.test(v))) err(p, 'Use o nome de um arquivo de data/vehicle-textures ou null.');
    });
    for (const [part, fields] of Object.entries(LOOK)) {
      const v = def.appearance[part], p = 'appearance.' + part;
      if (v === undefined || !obj(v, p)) continue;
      only(v, p, Object.keys(fields));
      for (const [k, rule] of Object.entries(fields)) {
        if (v[k] === undefined) continue;
        if (rule === 'color') { if (typeof v[k] !== 'string' || !/^#[0-9a-f]{6}$/i.test(v[k])) err(p + '.' + k, 'Use uma cor no formato #rrggbb.'); }
        else if (rule === 'file') { if (typeof v[k] !== 'string' || !TEXTURE_FILE.test(v[k])) err(p + '.' + k, 'Use o nome de um arquivo de data/vehicle-textures.'); }
        else if (typeof rule[0] === 'string') { if (!rule.includes(v[k])) err(p + '.' + k, 'Use ' + rule.join(', ') + '.'); }
        else num(v[k], p + '.' + k, rule[0], rule[1]);
      }
    }
  }
  if (def.gameplay !== undefined && obj(def.gameplay, 'gameplay')) {
    const g = def.gameplay;
    only(g, 'gameplay', ['seatCount', 'trafficEnabled', 'trafficWeight']);
    if (g.seatCount !== undefined && (!Number.isInteger(g.seatCount) || g.seatCount < 0 || g.seatCount > 100)) err('gameplay.seatCount', 'Precisa ser um inteiro de 0 a 100.');
    if (g.trafficEnabled !== undefined && typeof g.trafficEnabled !== 'boolean') err('gameplay.trafficEnabled', 'Precisa ser verdadeiro ou falso.');
    if (g.trafficWeight !== undefined) num(g.trafficWeight, 'gameplay.trafficWeight', 0, 100);
  }
  return issues;
}

/* a carreira do jogo desktop fica no perfil do usuário (electron/career-storage.js); só leitura */
function defaultCareerFiles(root) {
  const base = process.env.APPDATA || (process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : path.join(os.homedir(), '.config'));
  let pkg = {}; try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch (e) { /* projeto sem package.json */ }
  return [...new Set([pkg.productName, pkg.name].filter(n => typeof n === 'string' && n && !/[\\/]/.test(n)))].flatMap(n => ['career-v1.json', 'career-v2.json'].map(file => path.join(base, n, file)));
}

function createVehicleCore(opts) {
  const root = path.resolve(opts.root);
  const dataDir = path.join(root, 'data'), defDir = path.join(dataDir, 'vehicles'), modelDir = path.join(root, 'assets', 'models');
  const textureDir = path.join(dataDir, 'vehicle-textures');
  const backupDir = path.join(dataDir, '.backup', 'vehicles'), trashDir = path.join(backupDir, 'trash'), historyFile = path.join(backupDir, 'history.json');
  const careerFiles = opts.careerFiles || defaultCareerFiles(root);
  const physicsFile = path.join(root, 'js', 'entities', 'car-physics-core.js');
  const params = (fs.existsSync(physicsFile) && require(physicsFile).PARAMS) || null;   // projeto sem essa lista: só o schema

  let memo = null;                                                      // só durante list(): são ~200 veículos relendo os mesmos arquivos
  const readFile = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  const readJson = file => { if (!memo) return readFile(file); if (!memo.has(file)) memo.set(file, readFile(file)); return memo.get(file); };
  const quiet = file => { try { return readJson(file); } catch (e) { return null; } };
  const writeAtomic = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.' + process.pid + '.tmp';
    try { fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8'); fs.renameSync(tmp, file); }
    finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
  };
  const defFile = id => path.join(defDir, checkId(id) + '.json');
  const manifestFile = id => path.join(modelDir, id, 'model.json');
  const manifest = id => validId(id) ? quiet(manifestFile(id)) : null;
  const legacyVehicle = id => { const m = manifest(id); return m && has(KIND_TYPE, m.kind || 'car') ? m : null; };   // armas e props ficam de fora
  const modelHash = id => { try { return crypto.createHash('sha256').update(fs.readFileSync(manifestFile(id))).digest('hex'); } catch (e) { return undefined; } };
  const catalogEntry = id => ((quiet(path.join(root, 'assets', 'catalog.json')) || {}).vehicles || []).find(v => v.id === id);
  const catalogLabels = () => quiet(path.join(dataDir, 'vehicle-catalog-labels.json')) || {};
  const groupFor = (groups, id) => Object.keys(groups || {}).find(key => Array.isArray(groups[key]) && groups[key].includes(id));
  function catalogClass(asset, type, role) {
    if (role !== 'civilian' && role !== 'freight' && !(type === 'truck' && role === 'construction')) return 'service';
    if (groupFor(catalogLabels().classes, asset) === 'sport' && ['automobile', 'pickup', 'suv'].includes(type)) return 'sport';
    if (type === 'truck' || type === 'bus' || type === 'motorcycle') return type;
    return ['automobile', 'pickup', 'suv', 'van'].includes(type) ? 'standard' : 'other';
  }
  /* modelo trazido pela importação (assets/models/<id>/import.json): sai junto com o veículo */
  const importFile = id => path.join(modelDir, id, 'import.json');
  const imported = id => validId(id) && fs.existsSync(importFile(id));
  const inProject = rel => path.join(root, ...rel.split('/'));
  const relative = file => path.relative(root, file).replace(/\\/g, '/');
  function moveDir(from, to) {                                          // caminhos relativos ao projeto
    const a = inProject(from), b = inProject(to);
    fs.mkdirSync(path.dirname(b), { recursive: true });
    try { fs.renameSync(a, b); }
    catch (e) {                                                         // assets em outro disco, ou pasta em uso no Windows
      if (!['EXDEV', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      fs.cpSync(a, b, { recursive: true, errorOnExist: true, force: false });
      fs.rmSync(a, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  function moveAll(moves) {                                              // se um movimento falhar, os já feitos voltam
    const done = [];
    try { for (const [a, b] of moves) { moveDir(a, b); done.push([a, b]); } }
    catch (e) { for (const [a, b] of done.reverse()) moveDir(b, a); throw e; }
  }
  const trashModel = id => { let n = 0, target; do target = path.join(trashDir, 'models', id + '@' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + n++); while (fs.existsSync(target)); return relative(target); };
  const definitionIds = () => fs.existsSync(defDir) ? fs.readdirSync(defDir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).filter(validId).sort() : [];

  function readDef(id) {
    let def;
    try { def = readJson(defFile(id)); } catch (e) { fail('invalid', 'Definição de "' + id + '" ilegível: ' + e.message); }
    if (def !== null && (!isObj(def) || def.id !== id)) fail('invalid', 'O arquivo data/vehicles/' + id + '.json não contém o veículo "' + id + '".');
    return def;
  }
  /* "pending" troca definições ainda não gravadas (null = removida), para validar antes de escrever */
  const lookup = (id, pending) => pending && has(pending, id) ? pending[id] : validId(id) ? readDef(id) : null;

  /* base -> variante. Devolve { chain, resolved }; ciclo e base inexistente são recusados. */
  function resolve(id, pending) {
    const chain = [], defs = [];
    let next = id;
    while (next) {
      if (chain.includes(next)) fail('invalid', 'Ciclo de base: ' + [...chain, next].join(' -> ') + '.');
      if (chain.length >= 16) fail('invalid', 'Cadeia de base longa demais.');
      const def = lookup(next, pending);
      if (!def && !legacyVehicle(next)) fail('not_found', (chain.length ? 'Base inexistente: ' : 'Veículo inexistente: ') + next + '.');
      chain.push(next); if (def) defs.push(def);
      next = def && def.base;
    }
    const own = lookup(id, pending), merged = defs.reverse().reduce((acc, d) => merge(acc, inheritable(d)), {});
    const asset = (merged.model && merged.model.asset) || (legacyVehicle(chain[chain.length - 1]) ? chain[chain.length - 1] : undefined);
    const man = asset && legacyVehicle(asset), listed = catalogEntry(id);
    const labels = catalogLabels(), displayName = labels.names?.[asset];
    const service = asset && (catalogEntry(asset)?.service || man?.service || man?.physics?.service);
    const serviceRole = groupFor(labels.roles, asset) || (has(LEGACY_SERVICE_ROLES, service) ? LEGACY_SERVICE_ROLES[service] : 'civilian');
    const resolved = merge(man ? {
      displayName: typeof displayName === 'string' && displayName ? displayName : man.name || id,
      vehicleType: groupFor(labels.types, asset) || KIND_TYPE[man.kind || 'car'], serviceRole, model: { asset }
    } : { displayName: id, serviceRole: 'civilian' }, merged);
    if (asset) resolved.model = { ...resolved.model, asset };
    Object.assign(resolved, { schemaVersion: SCHEMA_VERSION, id });
    if (own && own.base) resolved.base = own.base;
    resolved.status = (own && own.status) || (legacyVehicle(id) ? 'ready' : 'draft');
    resolved.enabled = !(own && own.enabled === false);
    resolved.favorite = !!(own && own.favorite);
    const marked = own?.gameplay?.trafficEnabled;           // sem marcação: o que o catálogo já faz hoje
    resolved.gameplay = { ...resolved.gameplay, ...(own && own.gameplay), trafficEnabled: marked !== undefined ? marked : !!(listed && listed.weight > 0 && !listed.service) };
    return { chain, resolved };
  }

  function check(def, pending) {
    const issues = checkSchema(def);
    if (issues.length) return issues;
    const add = (severity, p, message) => issues.push({ severity, path: p, message });
    let r;
    try { r = resolve(def.id, { ...pending, [def.id]: def }).resolved; }
    catch (e) { if (!(e instanceof VehicleError)) throw e; add('error', 'base', e.message); return issues; }
    const assets = fs.existsSync(modelDir), asset = r.model && r.model.asset, ready = r.status === 'ready';
    if (!asset) add(ready ? 'error' : 'warning', 'model.asset', 'Sem modelo 3D.');
    else if (!legacyVehicle(asset)) {
      if (!assets) add('warning', 'model.asset', 'Pasta assets/ ausente: não foi possível conferir o modelo.');
      else add('error', 'model.asset', 'Modelo de veículo inexistente: ' + asset + '.');
    } else {
      if (def.model && def.model.hash && def.model.hash !== modelHash(asset)) add('warning', 'model.hash', 'O modelo mudou desde que foi registrado.');
      const count = (legacyVehicle(asset).wheels || []).length;
      for (const k of Object.keys(def.wheels || {})) if (+k >= count) add('error', 'wheels.' + k, 'O modelo não tem a roda ' + k + '.');
    }
    checkHandling(def, asset && legacyVehicle(asset), add);
    for (const file of [r.appearance?.livery?.image, ...Object.values(r.appearance?.textures || {})]) {
      if (typeof file === 'string' && !fs.existsSync(path.join(textureDir, file))) add('warning', 'appearance', 'Imagem ausente em data/vehicle-textures: ' + file + '.');
    }
    if (Object.values(r.parts || {}).some(v => v !== null)) {
      for (const i of registry.checkInstalled(r.parts, partRegistry(), partTarget(def.id, { ...pending, [def.id]: def }))) add('error', 'parts.' + i.slot, i.message);
    }
    return issues;
  }
  /* ---------- partes da carroceria (faixas de vértices por modelo) ----------
     Vêm do registro da importação ou do DFF de origem (vehicle-parts.js, processo à parte). O resultado usado por algum
     veículo fica em data/vehicle-body-parts.json, para o índice não depender de assets/ nem do mod. */
  const bodyFile = path.join(dataDir, 'vehicle-body-parts.json'), bodyMemory = new Map();
  function bodyInfo(asset, save) {
    const man = legacyVehicle(asset), stored = quiet(bodyFile)?.models?.[asset], verts = man?.meshes?.body?.verts;
    if (stored && (!man || stored.verts === verts)) return stored.slots;
    if (!man || !verts) return null;
    let slots = bodyMemory.get(asset + ':' + verts);
    if (!slots) {
      let list = quiet(path.join(modelDir, asset, 'import.json'))?.ranges;
      if (!list && fs.existsSync(path.join(root, 'neon.project.json'))) {
        try {
          const out = require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'vehicle-parts.js'), asset],
            { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NEON_PROJECT: root }, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 30000, windowsHide: true });
          list = JSON.parse(out.slice(out.indexOf('{'))).parts;
        } catch (e) { /* sem o DFF de origem: modelo sem partes separadas */ }
      }
      slots = registry.bodyRanges((list || []).filter(r => r.mesh !== 'body' || r.verts === verts));
      bodyMemory.set(asset + ':' + verts, slots);
    }
    if (save && Object.keys(slots).length) {
      const table = quiet(bodyFile) || { version: 1, models: {} };
      table.models[asset] = { verts, slots };
      writeAtomic(bodyFile, table);
    }
    return slots;
  }
  /* ---------- peças ---------- */
  const partRegistry = () => registry.loadParts(dataDir, params);
  /* rodas do modelo com os reparos antigos: é o "de fábrica" que as peças substituem */
  function factoryWheels(asset) {
    const man = legacyVehicle(asset), repair = readData('repair', asset)?.wheels || {};
    return (man?.wheels || []).map((w, i) => {
      const r = repair[i], native = registry.wheelMeshWidth(path.join(modelDir, asset), man, w.set);
      return { pos: r?.pos || w.pos, r: r?.r ?? w.r, width: native ? native * (r?.width ?? 1) : undefined, front: w.front };
    });
  }
  /* o que a compatibilidade olha: identidade (com bases e modelo), tipo e raio de fábrica */
  function partTarget(id, pending) {
    const { chain, resolved } = resolve(id, pending), asset = resolved.model?.asset, man = asset && legacyVehicle(asset);
    const wheels = man ? factoryWheels(asset) : [];
    return { ids: [...new Set([...chain, asset].filter(Boolean))], asset, man, resolved, wheels, kind: man ? man.kind || 'car' : null,
      factoryRadius: wheels.length ? wheels.reduce((s, w) => s + w.r, 0) / wheels.length : null,
      get body() { return asset ? bodyInfo(asset) : null; } };                       // só calculado se alguma peça olhar
  }
  /* massa efetiva, raio das rodas e avisos de encaixe de um veículo ("pending" = definição ainda não gravada) */
  function partEffects(id, pending) {
    const target = partTarget(id, pending), { man, asset, resolved, wheels } = target;
    const out = { mass: null, radius: null, warnings: [] };
    if (!man || !params) return out;
    const list = registry.gameParts(resolved.parts, partRegistry()), wheel = list.find(p => p.wheel)?.wheel;
    const physics = require(physicsFile), { drive, steer, ...tuning } = resolved.handling || {};
    const car = { kind: man.kind || 'car', len: man.dims?.len, dims: man.dims || {}, modelId: id, assetId: asset, physicsCfg: man.physics || null,
      service: man.service || man.physics?.service || null, handlingOverrides: tuning, partModifiers: gameModifiers(list) };
    const cfg = physics.configFor(car);
    out.mass = cfg.bike ? null : Math.round(cfg.mass * 10) / 10;
    const radius = (i, w) => resolved.wheels?.[i]?.radius ?? wheel?.radius ?? w.r;
    out.radius = wheels.length ? Math.round(Math.max(...wheels.map((w, i) => radius(i, w))) * 1000) / 1000 : null;
    if (wheel) {
      out.warnings = registry.wheelInterference({ folder: path.join(modelDir, asset), man, wheels, radius: wheel.radius, width: wheel.width, travel: cfg.travel || .15 });
      const fixed = Object.keys(resolved.wheels || {}).filter(i => resolved.wheels[i].radius !== undefined || resolved.wheels[i].width !== undefined);
      if (fixed.length) out.warnings.push({ severity: 'warning', code: 'part-masked', message: 'A definição fixa raio/largura da(s) roda(s) ' + fixed.map(i => +i + 1).join(', ') + ': nelas esse valor vale por cima da peça.' });
      if (wheel.from && !legacyVehicle(wheel.from.model)?.meshes?.['wheel' + wheel.from.set]) out.warnings.push({ severity: 'warning', code: 'part-no-mesh', message: 'O desenho da roda (' + wheel.from.model + ') não está em assets/: fica a roda original com as medidas da peça.' });
    }
    if (list.some(p => p.mass) && has(tuning, 'mass')) out.warnings.push({ severity: 'warning', code: 'part-masked', message: 'A massa está fixada na Dirigibilidade: o peso das peças não muda nada.' });
    if (cfg.bike && list.some(p => p.mass || p.modifiers)) out.warnings.push({ severity: 'warning', code: 'part-bike', message: 'Motos usam só o visual e o raio das rodas: peso e modificadores não têm efeito.' });
    return out;
  }
  const gameModifiers = list => require(path.join(root, 'js', 'entities', 'vehicle-defs.js')).partModifiers(list);
  function partList(args = {}) {
    const reg = partRegistry(), id = args.vehicle === undefined ? null : checkId(args.vehicle);
    const target = id && partTarget(id), installed = Object.fromEntries(Object.entries(target?.resolved.parts || {}).filter(([, v]) => v !== null));
    const own = id ? readDef(id)?.parts || {} : {};
    const parts = [...reg.parts.values()].map(p => {
      const reasons = target ? registry.compatibility(p, target) : [];
      return { ...p, ...(target && { compatible: !reasons.length, reasons, installed: installed[p.slot] === p.id }) };
    });
    return { slots: registry.SLOTS, parts, problems: reg.problems, ...(id && { vehicle: id, installed, own, revision: revisionOf(readDef(id)), ...partEffects(id) }) };
  }
  /* grava parts.<slot> pelo comando de sempre (um passo no histórico) e devolve o antes/depois */
  function partChange(id, args, change) {
    const before = partEffects(id), out = update({ id, ...change, dryRun: !!args.dryRun, expectedRevision: args.expectedRevision });
    const after = partEffects(id, out.definition ? { [id]: out.definition } : undefined);
    return { ...out, effects: { before: { mass: before.mass, radius: before.radius }, after: { mass: after.mass, radius: after.radius } }, warnings: after.warnings };
  }
  function partInstall(args) {
    const id = checkId(args.id), part = partRegistry();
    const found = typeof args.part === 'string' ? part.parts.get(args.part) : null;
    if (!found) fail('not_found', part.problems.find(p => p.id === args.part)?.message || 'Peça inexistente: ' + args.part + '.');
    return partChange(id, args, { patch: { parts: { [found.slot]: found.id } } });
  }
  function partRemove(args) {
    const id = checkId(args.id), slot = args.slot;
    if (!has(registry.SLOTS, slot)) fail('invalid', '"slot" precisa ser ' + Object.keys(registry.SLOTS).join(', ') + '.');
    const own = readDef(id), base = own?.base ? resolve(own.base).resolved.parts?.[slot] : null;
    return partChange(id, args, base ? { patch: { parts: { [slot]: null } } } : { unset: ['parts.' + slot] });
  }
  function checkHandling(def, man, add) {
    if (!params) return;
    for (const [k, v] of Object.entries(def.handling || {})) {
      if (k === 'drive' || k === 'steer') continue;                     // conferidos no schema
      const d = params.find(x => x.key === k), p = 'handling.' + k;
      if (!d) add('error', p, 'Parâmetro de handling sem efeito na física: ' + k + '.');
      else if (d.type === 'boolean') { if (typeof v !== 'boolean') add('error', p, 'Precisa ser verdadeiro ou falso.'); }
      else if (typeof v !== 'number' || v < d.min || v > d.max || (d.integer && !Number.isInteger(v)))
        add('error', p, 'Precisa ser um número ' + (d.integer ? 'inteiro ' : '') + 'entre ' + d.min + ' e ' + d.max + (d.unit ? ' ' + d.unit : '') + '.');
      if (d && man && man.kind === 'bike') add('warning', p, 'Motos ainda não usam este ajuste.');
    }
  }
  const errors = issues => issues.filter(i => i.severity === 'error');
  /* ajuste avulso (edição ao vivo): as mesmas regras do salvar, sem gravar nada */
  function handlingCheck(args) {
    const id = checkId(args.id), handling = args.handling || {}, drivetrain = args.drivetrain || null;
    if (!readDef(id) && !legacyVehicle(id)) fail('not_found', 'Veículo inexistente: ' + id + '.');
    if (!isObj(handling) || has(handling, 'drive') || has(handling, 'steer')) fail('invalid', '"handling" precisa ser um objeto sem drive/steer (use "drivetrain").');
    if (drivetrain && (!isObj(drivetrain) || Object.keys(drivetrain).some(k => k !== 'drive' && k !== 'steer'))) fail('invalid', '"drivetrain" aceita só drive e steer.');
    const def = { schemaVersion: SCHEMA_VERSION, id, handling: { ...handling, ...drivetrain } };
    const issues = checkSchema(def), asset = resolve(id).resolved.model?.asset;
    if (!issues.length) checkHandling(def, asset && legacyVehicle(asset), (severity, p, message) => issues.push({ severity, path: p, message }));
    const bad = errors(issues);
    if (bad.length) fail('invalid', bad[0].path + ': ' + bad[0].message, { issues });
    return { id, handling, drivetrain, issues };
  }

  /* ---------- dados antigos (só leitura) ---------- */
  function legacyData(asset) {
    const out = { repairs: null, drivetrain: null, mapping: null, importVariant: null, appearanceFamily: null, problems: [] };
    if (!validId(asset)) return out;
    const get = (name, pick) => { try { const d = readJson(path.join(dataDir, name)); return d ? pick(d) || null : null; } catch (e) { out.problems.push(name + ': ' + e.message); return null; } };
    const model = d => d.models && has(d.models, asset) && d.models[asset];
    out.repairs = get('vehicle-repairs.json', model);
    out.drivetrain = get('vehicle-drivetrains.json', model);
    out.mapping = get(path.join('vehicle-mappings', asset + '.json'), d => d);
    out.importVariant = get('vehicle-import-variants.json', d => Array.isArray(d) && d.find(v => v.id === asset));
    out.appearanceFamily = get('vehicle-appearance-families.json', d => { const f = Object.entries(d.families || {}).find(([, m]) => m.includes(asset)); return f && { id: f[0], members: f[1] }; });
    return out;
  }

  /* ---------- dados por modelo gravados pelo Studio ---------- */
  const DATA_FILES = { repair: 'vehicle-repairs.json', drivetrain: 'vehicle-drivetrains.json', traffic: 'vehicle-traffic.json' };
  const tableKey = kind => kind === 'traffic' ? 'vehicles' : 'models';
  const dataFile = (kind, id) => kind === 'mapping' ? path.join(dataDir, 'vehicle-mappings', id + '.json') : path.join(dataDir, DATA_FILES[kind]);
  function readTable(kind) {                                            // { version: 1, models: { id: valor } }
    const data = readFile(dataFile(kind));
    if (data === null) return { version: 1, [tableKey(kind)]: {} };
    if (data.version !== 1 || !isObj(data[tableKey(kind)])) fail('invalid', 'Arquivo data/' + DATA_FILES[kind] + ' inválido.');
    return data;
  }
  function readData(kind, id) {
    try {
      if (kind === 'mapping') return readFile(dataFile(kind, id));
      const models = readTable(kind)[tableKey(kind)];
      return has(models, id) ? models[id] : null;
    } catch (e) { if (e instanceof VehicleError) throw e; return fail('invalid', 'Dados de "' + id + '" ilegíveis: ' + e.message); }
  }
  function writeData(kind, id, value) {                                 // null = tira a entrada; a versão anterior vai para o backup
    const file = dataFile(kind, id), name = kind === 'mapping' ? 'mapping-' + id : 'vehicle-' + kind;
    if (fs.existsSync(file)) {
      const dir = path.join(backupDir, 'data');
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(file, stampedFile(dir, name));
      const old = fs.readdirSync(dir).filter(f => f.startsWith(name + '@')).sort();
      while (old.length > KEEP_BACKUPS) fs.unlinkSync(path.join(dir, old.shift()));
    }
    if (kind === 'mapping') {
      if (value === null) { if (fs.existsSync(file)) fs.unlinkSync(file); } else writeAtomic(file, value);
      return;
    }
    const table = readTable(kind);
    const rows = table[tableKey(kind)];
    if (value === null) delete rows[id]; else rows[id] = value;
    writeAtomic(file, table);
  }
  /* para quem só consulta o perfil de trânsito: um arquivo de outro formato não pode travar inspeção, remoção nem importação */
  const profileOf = id => { try { return readData('traffic', id); } catch (e) { return null; } };
  const modelState = id => ({ repair: readData('repair', id), drivetrain: readData('drivetrain', id), mapping: readData('mapping', id), definition: readDef(id) });
  /* tira da definição o que esconderia o que está sendo gravado (rodas tocadas, eixos) */
  function unmask(def, wheels, axes) {
    const after = clone(def);
    for (const i of wheels) if (after.wheels) delete after.wheels[i];
    if (axes && after.handling) { delete after.handling.drive; delete after.handling.steer; }
    for (const k of ['wheels', 'handling']) if (after[k] && !Object.keys(after[k]).length) delete after[k];
    return after;
  }
  /* reparos, eixos, pontos, colisão, âncoras e dirigibilidade de UM modelo num único passo do histórico.
     args: { id, repair?, drivetrain? (null = perfil original), mapping?, colliders? (null = automática), anchors? (todas; null = nenhuma),
             handling? (todos os ajustes, sem drive/steer; null = nenhum), audio? (todo o som; null = automático), wheels?: [rodas que passam a valer pelo reparo], expectedRevision?, dryRun? }
     Roda do reparo que mudou (ou listada em "wheels") e eixos gravados saem da definição do mesmo veículo, para não serem ignorados.
     Colisão e âncoras ficam na definição do modelo (criada se preciso): as variantes com base nele herdam. */
  function modelData(args) {
    const id = checkId(typeof args.id === 'string' ? args.id.toLowerCase() : args.id), man = legacyVehicle(id);
    if (!man) fail('not_found', 'Modelo de veículo desconhecido: ' + id + '.');
    const current = modelState(id);
    expect(args, current, id);
    const normal = (fn, value) => { try { return fn(value); } catch (e) { return fail('invalid', e.message); } };
    const next = {}, touched = [];
    if (args.wheels !== undefined) {
      if (!Array.isArray(args.wheels) || !args.wheels.every(i => /^(0|[1-9]\d?)$/.test(String(i)))) fail('invalid', '"wheels" precisa ser uma lista de índices de roda.');
      touched.push(...args.wheels.map(String));
    }
    if (args.repair !== undefined) {
      const repair = args.repair === null ? { wheels: {} } : normal(normalizeVehicleRepair, args.repair);
      const count = (man.materials || []).length;
      if (Object.keys(repair.wheels).some(i => !(man.wheels || [])[i]) || (repair.door && (!man.door || !man.meshes?.door))
        || Object.values(repair.parts || {}).some(part => man.meshes?.[part.mesh]?.verts !== part.verts)
        || Object.entries(repair.labels || {}).some(([key, label]) => man.meshes?.[key.split(':')[0]]?.verts !== label.verts)
        || Object.entries(repair.materials || {}).some(([i, m]) => +i >= count || (m.like !== undefined && m.like >= count))) fail('invalid', 'Peça de reparo ausente no modelo.');
      if ((repair.steering?.ranges || []).some(r => man.meshes?.[r.mesh]?.verts !== r.verts)) fail('invalid', 'Peça do volante ausente no modelo.');
      next.repair = !repair.door && !repair.steering && !repair.parts && !repair.labels && !repair.materials && !Object.keys(repair.wheels).length ? null : repair;       // tudo restaurado
      const before = current.repair?.wheels || {};
      for (const i of new Set([...Object.keys(before), ...Object.keys(repair.wheels)])) if (stable(before[i]) !== stable(repair.wheels[i])) touched.push(i);
    }
    if (args.drivetrain !== undefined) next.drivetrain = normal(normalizeVehicleDrivetrain, args.drivetrain);
    if (args.mapping !== undefined) next.mapping = args.mapping === null ? null : normal(normalizeVehicleMapping, args.mapping);

    const steps = [], changes = [], axes = args.drivetrain !== undefined;
    for (const kind of ['repair', 'drivetrain', 'mapping']) {
      if (next[kind] === undefined || stable(next[kind]) === stable(current[kind])) continue;
      steps.push({ data: kind, id, before: current[kind], after: next[kind] });
      changes.push(...diff(current[kind] || undefined, next[kind] || undefined, kind));
    }
    let issues = [], definition = current.definition;
    const own = ['colliders', 'anchors', 'audio'].filter(k => args[k] !== undefined);
    for (const k of own) {
      if (args[k] === null) continue;
      const bad = checkSchema({ schemaVersion: SCHEMA_VERSION, id, [k]: args[k] });
      if (bad.length) fail('invalid', bad[0].path + ': ' + bad[0].message, { issues: bad });
    }
    const tuning = args.handling;                                       // eixos entram por "drivetrain"
    if (tuning !== undefined && tuning !== null) {
      if (!isObj(tuning) || has(tuning, 'drive') || has(tuning, 'steer')) fail('invalid', '"handling" precisa ser um objeto sem drive/steer (use "drivetrain").');
      const bad = checkSchema({ schemaVersion: SCHEMA_VERSION, id, handling: tuning });
      if (bad.length) fail('invalid', bad[0].path + ': ' + bad[0].message, { issues: bad });
    }
    const filled = k => !!args[k] && Object.keys(args[k]).length > 0;
    if (definition || own.some(filled) || filled('handling')) {
      const start = definition || { schemaVersion: SCHEMA_VERSION, id }, after = unmask(start, touched, axes);
      for (const k of own) if (filled(k)) after[k] = clone(args[k]); else delete after[k];
      if (tuning !== undefined) {
        const merged = { ...tuning };
        for (const k of ['drive', 'steer']) if (after.handling?.[k]) merged[k] = after.handling[k];
        if (Object.keys(merged).length) after.handling = merged; else delete after.handling;
      }
      if (stable(after) !== stable(start)) {
        issues = assertValid(id, after);
        steps.push({ id, before: definition, after, ...(!definition && { overlay: true }) });
        changes.push(...diff(definition || undefined, after, 'definition'));
        definition = after;
      }
    }
    /* variantes que continuam com ajuste próprio no que foi gravado: não são alteradas, só avisadas */
    const variants = [];
    for (const other of definitionIds()) {
      const d = quiet(defFile(other));
      if (other === id || !d) continue;
      let asset; try { asset = resolve(other).resolved.model?.asset; } catch (e) { continue; }
      if (asset !== id) continue;
      const wheels = [...new Set(touched)].filter(i => d.wheels && has(d.wheels, i)), ownAxes = axes && !!(d.handling?.drive || d.handling?.steer);
      const fields = own.filter(k => d[k] && stable(current.definition?.[k]) !== stable(definition?.[k]));
      const retuned = tuning === undefined ? [] : Object.keys(d.handling || {}).filter(k => k !== 'drive' && k !== 'steer'
        && current.definition?.handling?.[k] !== definition?.handling?.[k]);
      if (wheels.length || ownAxes || fields.length || retuned.length) variants.push({ id: other, wheels, axes: ownAxes, ...(fields.length && { fields }), ...(retuned.length && { tuning: retuned }), revision: revisionOf(d) });
    }
    const value = kind => next[kind] === undefined ? current[kind] : next[kind];
    const state = { repair: value('repair'), drivetrain: value('drivetrain'), mapping: value('mapping'), definition };
    const out = { id, dryRun: !!args.dryRun, changed: !!steps.length, diff: changes, ...state, revision: revisionOf(state), issues, variants };
    if (args.dryRun || !steps.length) return out;
    const history = readHistory();
    for (const step of steps) { if (step.data) writeData(step.data, id, step.after); else store(id, step.after); }
    history.undo.push({ command: 'vehicle.model-data', id, steps, at: new Date().toISOString() });
    history.undo.splice(0, history.undo.length - KEEP_HISTORY);
    history.redo = [];
    writeAtomic(historyFile, history);
    reindex();
    return out;
  }

  /* ---------- perfil de trânsito (data/vehicle-traffic.json) ----------
     { regions?: { sp?, rj?, rodovia?: vezes o peso (0 = não circula lá) }, hours?: [das, até] (horas do jogo; pode virar a meia-noite) }
     Não coloca ninguém no trânsito: continua valendo a marcação (gameplay.trafficEnabled) e o que o catálogo já faz. */
  function trafficProfile(value) {
    if (value === null) return null;
    const bad = (p, message) => fail('invalid', p + ': ' + message, { issues: [{ severity: 'error', path: p, message }] });
    const number = (v, p, max) => { if (typeof v !== 'number' || !(v >= 0 && v <= max)) bad(p, 'Precisa ser um número entre 0 e ' + max + '.'); return v; };
    if (!isObj(value) || Object.keys(value).some(k => k !== 'regions' && k !== 'hours')) bad('perfil', 'Use "regions" e/ou "hours".');
    const out = {};
    if (value.regions !== undefined) {
      if (!isObj(value.regions)) bad('regions', 'Precisa ser um objeto.');
      const regions = {};
      for (const [name, f] of Object.entries(value.regions)) {
        if (!TRAFFIC_REGIONS.includes(name)) bad('regions.' + name, 'Regiões: ' + TRAFFIC_REGIONS.join(', ') + '.');
        if (number(f, 'regions.' + name, 10) !== 1) regions[name] = f;
      }
      if (Object.keys(regions).length) out.regions = regions;
    }
    if (value.hours !== undefined) {
      const h = value.hours;
      if (!Array.isArray(h) || h.length !== 2) bad('hours', 'Precisa ser [das, até].');
      h.forEach(v => number(v, 'hours', 24));
      if (h[0] % 24 === h[1] % 24 && !(h[0] === 0 && h[1] === 24)) bad('hours', 'O começo e o fim não podem ser iguais.');
      if (!(h[0] === 0 && h[1] === 24)) out.hours = [h[0] % 24, h[1] || 24];
    }
    return Object.keys(out).length ? out : null;
  }
  /* { } lista tudo; { id } lê; { id, profile } grava (null = tira o perfil) */
  function traffic(args = {}) {
    if (args.id === undefined) return { regions: TRAFFIC_REGIONS, vehicles: readTable('traffic').vehicles };
    const id = checkId(args.id), before = readData('traffic', id);
    if (args.profile === undefined) return { id, profile: before, revision: revisionOf(before) };
    if (!readDef(id) && !legacyVehicle(id)) fail('not_found', 'Veículo inexistente: ' + id + '.');
    expect(args, before, id);
    const after = trafficProfile(args.profile);
    const out = { id, dryRun: !!args.dryRun, changed: stable(before) !== stable(after), profile: after, revision: revisionOf(after), diff: diff(before || undefined, after || undefined, 'traffic') };
    if (args.dryRun || !out.changed) return out;
    apply('vehicle.traffic', id, [{ data: 'traffic', id, before, after }], []);
    return out;
  }

  /* ---------- quem usa este veículo ---------- */
  function references(id) {
    checkId(id);
    const out = [], rel = file => path.relative(root, file).replace(/\\/g, '/');
    const add = (type, file, detail) => out.push({ type, file, detail });
    const scan = (file, type) => {
      let data; try { data = readJson(file); } catch (e) { add(type, rel(file), 'arquivo ilegível: não dá para garantir que não usa o veículo'); return; }
      const hits = [];
      (function walk(v, p, key) {
        if (v === id && !['id', 'name', 'label'].includes(key)) hits.push(p);
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, p ? p + '.' + k : k, Array.isArray(v) ? key : k);
      })(data, '', '');
      if (hits.length) add(type, rel(file), hits.slice(0, 5).join(', ') + (hits.length > 5 ? ' (+' + (hits.length - 5) + ')' : ''));
    };
    const jsonIn = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => path.join(dir, f)) : [];
    for (const file of jsonIn(path.join(root, 'maps'))) scan(file, 'map');
    for (const file of jsonIn(dataDir)) if (!LEGACY_FILES.includes(path.basename(file))) scan(file, 'data');
    for (const p of partRegistry().parts.values()) {
      if (p.wheel?.from?.model === id) add('part', 'data/vehicle-parts/' + p.id + '.json', 'usa o desenho da roda deste modelo');
    }
    (function code(dir) {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, e.name);
        if (e.isDirectory()) code(file);
        else if (e.name.endsWith('.js') && new RegExp('([\'"`])' + id + '\\1').test(fs.readFileSync(file, 'utf8'))) add('code', rel(file), 'citado no código');
      }
    })(path.join(root, 'js'));
    const listed = catalogEntry(id), own = quiet(defFile(id));
    if (listed && (listed.weight > 0 || listed.service)) add('traffic', 'assets/catalog.json', listed.service ? 'veículo de serviço' : 'no trânsito (peso ' + listed.weight + ')');
    if (own && own.gameplay && own.gameplay.trafficEnabled) add('traffic', rel(defFile(id)), 'marcado para o trânsito');
    for (const other of definitionIds()) {
      if (other === id) continue;
      const d = quiet(defFile(other));
      if (!d) add('variant', rel(defFile(other)), 'definição ilegível: não dá para garantir que não usa o veículo');
      else if (d.base === id) add('variant', rel(defFile(other)), 'usa como base');
      else if (d.model && d.model.asset === id) add('variant', rel(defFile(other)), 'usa o modelo');
    }
    const imports = quiet(path.join(dataDir, 'vehicle-import-variants.json'));
    if (Array.isArray(imports)) for (const v of imports) if (v.base === id && v.id !== id) add('variant', 'data/vehicle-import-variants.json', v.id + ' é convertido a partir dele');
    for (const file of careerFiles) {
      const c = quiet(file);
      if (c && Array.isArray(c.ownedVehicles) && c.ownedVehicles.includes(id)) add('career', file, 'comprado na carreira');
    }
    return out;
  }
  /* se o modelo continua existindo, apagar a definição só devolve o comportamento original: só quem herda dela depende.
     "whole" = o modelo sai junto (veículo importado): qualquer uso bloqueia */
  const blockers = (id, whole) => references(id).filter(r => whole || !legacyVehicle(id) || (r.type === 'variant' && r.detail === 'usa como base'));

  /* ---------- consultas ---------- */
  function summary(id) {
    let own = null;
    const source = () => own ? (legacyVehicle(id) ? 'overlay' : 'definition') : 'legacy';
    try {
      own = readDef(id);
      const { resolved: r } = resolve(id);
      const asset = r.model?.asset || null;
      return { id, source: source(), imported: imported(id), displayName: r.displayName, manufacturer: r.manufacturer || '', vehicleType: r.vehicleType || null, serviceRole: r.serviceRole, catalogClass: catalogClass(asset, r.vehicleType, r.serviceRole), base: r.base || null, asset,
        status: r.status, enabled: r.enabled, favorite: r.favorite, trafficEnabled: r.gameplay.trafficEnabled, revision: revisionOf(own) };
    } catch (e) {
      if (!(e instanceof VehicleError)) throw e;
      return { id, source: 'definition', displayName: id, error: e.message, revision: revisionOf(own) };
    }
  }
  function list(args = {}) {
    const legacy = fs.existsSync(modelDir) ? fs.readdirSync(modelDir).filter(id => legacyVehicle(id)) : [];
    const q = String(args.query || '').toLowerCase();
    let all;
    memo = new Map();
    try { all = [...new Set([...legacy, ...definitionIds()])].sort().map(summary); } finally { memo = null; }
    const vehicles = all.filter(v => (!q || (v.id + ' ' + v.displayName + ' ' + (v.manufacturer || '')).toLowerCase().includes(q))
        && (!args.vehicleType || v.vehicleType === args.vehicleType) && (!args.serviceRole || v.serviceRole === args.serviceRole)
        && (!args.catalogClass || v.catalogClass === args.catalogClass) && (!args.source || v.source === args.source));
    return { vehicles };
  }
  function inspect({ id } = {}) {
    checkId(id);
    let own = null, resolved = null, chain = [id];
    const issues = [];
    try { own = readDef(id); } catch (e) { issues.push({ severity: 'error', path: '', message: e.message }); }
    if (!own && !issues.length && !legacyVehicle(id)) fail('not_found', 'Veículo inexistente: ' + id + '.');
    try { ({ resolved, chain } = resolve(id)); } catch (e) { if (!own) issues.push({ severity: 'error', path: '', message: e.message }); }
    if (own) issues.push(...check(own));
    const asset = (resolved && resolved.model && resolved.model.asset) || id, man = legacyVehicle(asset);
    const legacy = legacyData(asset);
    for (const message of legacy.problems) issues.push({ severity: 'warning', path: 'legacy', message });
    return {
      id, source: own ? (legacyVehicle(id) ? 'overlay' : 'definition') : 'legacy', imported: imported(id), importRecord: imported(asset) ? quiet(importFile(asset)) : null, revision: revisionOf(own), definition: own, resolved, chain,
      model: man ? { asset, hash: modelHash(asset), name: man.name, kind: man.kind || 'car', dims: man.dims || null, wheels: man.wheels || [], seats: man.seats || null, door: man.door || null, handling: man.handling || null, physics: man.physics || null } : null,
      legacy, trafficProfile: profileOf(id), trafficRevision: revisionOf(profileOf(id)), dataRevision: man ? revisionOf(modelState(asset)) : null, references: references(id), issues
    };
  }
  /* ---------- diagnóstico (regras em vehicle-validate.js) ---------- */
  function mapUses(id) {
    const dir = path.join(root, 'maps');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).filter(f => {
      const list = quiet(path.join(dir, f))?.vehicles;
      return Array.isArray(list) && list.some(v => v?.model === id);
    }).map(f => 'maps/' + f);
  }
  /* "pending" troca definições ainda não gravadas, para conferir antes de publicar */
  function diagnose(id, pending) {
    let own = null, resolved = null, issues = [], fixes = {};
    const broken = (code, message, category = 'data', where = '') => issues.push({ severity: 'error', category, code, path: where, message, target: 'root' });
    const done = () => ({ id, asset: resolved?.model?.asset || null, valid: !errors(issues).length, counts: countIssues(issues), issues: sortIssues(issues), fixes });
    try { own = lookup(id, pending); } catch (e) { broken('unreadable', e.message); return done(); }
    if (!own && !legacyVehicle(id)) fail('not_found', 'Veículo inexistente: ' + id + '.');
    try { ({ resolved } = resolve(id, pending)); } catch (e) { if (!(e instanceof VehicleError)) throw e; broken('base', e.message, 'references', 'base'); return done(); }
    if (own) {
      for (const i of check(own, pending)) {
        const first = i.path.split('.')[0];
        issues.push({ ...i, code: 'definition', category: first === 'handling' ? 'physics' : first === 'base' ? 'references' : first === 'model' ? 'assets' : 'data',
          target: first === 'handling' ? 'handling' : first === 'colliders' ? 'collision' : first === 'parts' ? 'parts' : first === 'audio' ? 'audio' : first === 'appearance' ? 'appearance' : 'root' });
      }
      issues = issues.filter(i => i.path !== 'model.hash');                // o diagnóstico do modelo já avisa, com correção
    }
    const asset = resolved.model?.asset, man = asset && legacyVehicle(asset);
    let repair = null;
    for (const kind of ['repair', 'drivetrain', 'mapping']) {
      if (!asset) break;
      try {
        const value = readData(kind, asset);
        if (value === null) continue;
        const normal = { repair: normalizeVehicleRepair, drivetrain: normalizeVehicleDrivetrain, mapping: normalizeVehicleMapping }[kind](value);
        if (kind === 'repair') repair = normal;
      } catch (e) { broken('data-' + kind, 'Dados gravados inválidos (' + { repair: 'peças', drivetrain: 'tração/direção', mapping: 'pontos' }[kind] + '): ' + e.message); }
    }
    const use = inspectUse({ own, resolved, mapUses: mapUses(id) });
    issues.push(...use.issues); Object.assign(fixes, use.fixes);
    if (man) {
      const found = inspectModel({ modelDir, man, own, resolved, repair, hash: modelHash(asset) });
      issues.push(...found.issues); Object.assign(fixes, found.fixes);
    } else if (!own || !issues.some(i => i.path === 'model.asset')) {
      issues.push({ severity: fs.existsSync(modelDir) && resolved.status === 'ready' ? 'error' : 'warning', category: 'assets', code: 'no-model', path: 'model.asset', target: 'root', message: 'Sem modelo 3D para conferir.' });
    }
    if (man && resolved.parts && !errors(issues).some(i => i.target === 'parts')) {
      for (const w of partEffects(id, pending).warnings) issues.push({ ...w, category: 'physics', path: 'parts', target: 'parts' });
    }
    return done();
  }
  /* o que o resto do mundo vê (as receitas das correções ficam dentro do core) */
  const report = ({ fixes, ...out }) => out;
  /* revisão de tudo o que uma correção pode mexer */
  const fixRevision = (id, asset) => revisionOf({ definition: readDef(id), model: asset && legacyVehicle(asset) ? modelState(asset) : null });
  /* aplica UMA correção do diagnóstico, por um comando de sempre (um passo no histórico).
     { id, fix, dryRun? | confirm: true, expectedRevision? (a "revision" devolvida pelo dryRun) } */
  function fix(args) {
    const id = checkId(args.id), found = diagnose(id);
    const recipe = typeof args.fix === 'string' && has(found.fixes, args.fix) ? found.fixes[args.fix] : null;
    if (!recipe) fail('not_found', 'Correção indisponível para "' + id + '": ' + args.fix + '.');
    const revision = fixRevision(id, found.asset);
    if (args.expectedRevision !== undefined && args.expectedRevision !== revision) fail('conflict', '"' + id + '" mudou desde a leitura. Diagnostique de novo.', { revision });
    if (!args.dryRun && args.confirm !== true) fail('confirm', 'Corrigir altera dados: confira com dryRun e envie confirm: true.');
    const target = recipe.write === 'model' ? found.asset : id;
    const out = recipe.write === 'model' ? modelData({ ...clone(recipe.args), id: target, dryRun: !!args.dryRun })
      : update({ ...clone(recipe.args), id: target, dryRun: !!args.dryRun });
    return { id, target, fix: args.fix, label: recipe.label, dryRun: !!args.dryRun, changed: out.changed, diff: out.diff, variants: out.variants || [], revision };
  }
  /* publicar ("ready") é recusado enquanto houver erro crítico */
  function assertPublishable(id, before, after) {
    if (after?.status !== 'ready' || before?.status === 'ready') return;
    const bad = errors(diagnose(id, { [id]: after }).issues);
    if (bad.length) fail('invalid', 'Não dá para publicar "' + id + '" como pronto: ' + bad.slice(0, 3).map(i => i.message).join(' '), { issues: bad });
  }
  function validate(args = {}) {
    if (args.all) {
      memo = new Map();
      try {
        const results = list().vehicles.map(v => { memo = memo || new Map(); return report(diagnose(v.id)); });
        return { valid: results.every(r => r.valid), results };
      } finally { memo = null; }
    }
    if (args.definition !== undefined) {
      const def = args.definition, issues = check(isObj(def) ? { schemaVersion: SCHEMA_VERSION, ...def } : def);
      return { valid: !errors(issues).length, issues };
    }
    if (args.id !== undefined) return report(diagnose(checkId(args.id)));
    const results = definitionIds().map(id => report(diagnose(id)));
    return { valid: results.every(r => r.valid), results };
  }

  /* ---------- índice que o jogo lê (data/vehicles/index.json) ----------
     Só usa os arquivos de definição: dá o mesmo resultado num PC sem a pasta assets/. */
  function indexEntry(id) {
    const chain = [], defs = [];
    let next = id;
    while (next) {
      if (chain.includes(next) || chain.length >= 16) return null;
      const def = readDef(next);
      chain.push(next);
      if (!def) break;                                                  // fim da cadeia: modelo convertido
      defs.push(def); next = def.base;
    }
    const own = defs[0];
    if (!own) return null;
    const merged = defs.reverse().reduce((acc, d) => merge(acc, inheritable(d)), {}), game = own.gameplay || {};
    const out = { asset: (merged.model && merged.model.asset) || chain[chain.length - 1] };
    if (merged.displayName) out.name = merged.displayName;
    if (own.base) out.base = own.base;
    if (own.status) out.status = own.status;
    if (own.enabled === false) out.enabled = false;
    if (game.trafficEnabled !== undefined) out.traffic = game.trafficEnabled;
    if (game.trafficWeight !== undefined) out.weight = game.trafficWeight;
    if (merged.gameplay?.seatCount !== undefined) out.seats = merged.gameplay.seatCount;
    for (const k of ['wheels', 'colliders', 'anchors', 'handling', 'audio', 'appearance']) if (merged[k] && Object.keys(merged[k]).length) out[k] = merged[k];
    const parts = merged.parts ? registry.gameParts(merged.parts, partRegistry()) : [];
    for (const part of parts) if (part.body) {                       // o jogo precisa saber onde a parte de fábrica está
      const slots = bodyInfo(out.asset, true) || {};
      part.ranges = slots[part.slot === 'spoiler' ? 'trunk' : part.slot] || [];
    }
    if (parts.length) out.parts = parts;
    return out;
  }
  function buildIndex() {
    const vehicles = {};
    for (const id of definitionIds()) {
      let entry = null;
      try { entry = indexEntry(id); } catch (e) { if (!(e instanceof VehicleError)) throw e; }   // arquivo ilegível fica de fora
      if (entry) vehicles[id] = entry;
    }
    return { version: 1, vehicles };
  }
  function reindex() {
    const index = buildIndex(), file = path.join(defDir, 'index.json');
    if (!fs.existsSync(defDir)) return { changed: false, index };
    let current = null; try { current = readFile(file); } catch (e) { /* corrompido: regrava */ }
    const changed = stable(current) !== stable(index);
    if (changed) writeAtomic(file, index);
    return { changed, index };
  }

  /* ---------- escrita: tudo passa por commit() ---------- */
  const stampedFile = (dir, id) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let n = 0, file;
    do file = path.join(dir, id + '@' + stamp + '-' + String(n++).padStart(3, '0') + '.json'); while (fs.existsSync(file));
    return file;
  };
  function store(id, def) {                                             // def null = manda para a lixeira (nunca apaga)
    const file = defFile(id), exists = fs.existsSync(file);
    if (!def) {
      if (!exists) return null;
      fs.mkdirSync(trashDir, { recursive: true });
      const target = stampedFile(trashDir, id); fs.renameSync(file, target);
      return path.relative(root, target).replace(/\\/g, '/');
    }
    let backup = null;
    if (exists) {
      fs.mkdirSync(backupDir, { recursive: true });
      const target = stampedFile(backupDir, id); fs.copyFileSync(file, target); backup = path.relative(root, target).replace(/\\/g, '/');
      const old = fs.readdirSync(backupDir).filter(f => f.startsWith(id + '@')).sort();
      while (old.length > KEEP_BACKUPS) fs.unlinkSync(path.join(backupDir, old.shift()));
    }
    writeAtomic(file, def);
    return backup;
  }
  function readHistory() {
    try { const h = readJson(historyFile); return h && Array.isArray(h.undo) && Array.isArray(h.redo) ? h : { undo: [], redo: [] }; }
    catch (e) { fs.renameSync(historyFile, stampedFile(backupDir, 'history-corrompido')); return { undo: [], redo: [] }; }
  }
  const expect = (args, current, id) => {
    if (args.expectedRevision !== undefined && args.expectedRevision !== revisionOf(current)) {
      fail('conflict', '"' + id + '" mudou desde a leitura (revisão atual: ' + revisionOf(current) + '). Releia e tente de novo.', { revision: revisionOf(current) });
    }
  };
  /* o estado novo precisa ser válido e não pode quebrar quem herda dele */
  function assertValid(id, after) {
    const issues = after ? check(after) : [];
    if (errors(issues).length) fail('invalid', errors(issues).map(i => (i.path ? i.path + ': ' : '') + i.message).join(' '), { issues });
    for (const other of definitionIds()) {
      if (other === id) continue;
      const d = quiet(defFile(other));
      if (!d) continue;
      const broke = errors(check(d, { [id]: after })).length > errors(check(d)).length;
      if (broke) fail('invalid', 'A mudança quebraria o veículo "' + other + '".');
    }
    return issues;
  }
  function assertUnused(id, undoing, whole) {
    const ownFlag = r => r.type === 'traffic' && r.file === 'data/vehicles/' + id + '.json';     // desfazer a criação desfaz a própria marcação
    const refs = blockers(id, whole).filter(r => !(undoing && ownFlag(r)));
    if (refs.length) fail('referenced', '"' + id + '" está em uso: ' + refs.map(r => r.type + ' (' + r.file + ': ' + r.detail + ')').join('; ') + '.', { references: refs });
  }
  function commit(command, id, before, after, args) {
    const changes = diff(before || undefined, after || undefined);
    assertPublishable(id, before, after);
    const issues = after ? assertValid(id, after) : (assertValid(id, null), []);
    const out = { id, dryRun: !!args.dryRun, changed: !!changes.length || !before !== !after, diff: changes, definition: after, revision: revisionOf(after), issues };
    if (args.dryRun || !out.changed) return out;
    const history = readHistory();
    out.backup = store(id, after);
    history.undo.push({ command, id, before, after, at: new Date().toISOString() });
    history.undo.splice(0, history.undo.length - KEEP_HISTORY);
    history.redo = [];
    writeAtomic(historyFile, history);
    reindex();
    return out;
  }
  const withHash = def => {
    if (def.model && validId(def.model.asset) && !def.model.hash) { const hash = modelHash(def.model.asset); if (hash) def.model.hash = hash; }
    return def;
  };
  const assertFree = id => { if (readDef(id) || manifest(id)) fail('duplicate', 'Já existe um veículo ou modelo com o ID "' + id + '".'); };

  function create(args) {
    const input = args.definition;
    if (!isObj(input)) fail('invalid', 'Envie "definition" com pelo menos o id.');
    const id = checkId(input.id);
    assertFree(id);
    const def = withHash(clone({ schemaVersion: SCHEMA_VERSION, status: 'draft', ...input }));
    for (const i of checkSchema(input.schemaVersion === undefined ? { ...input, schemaVersion: SCHEMA_VERSION } : input)) if (i.severity === 'error') fail('invalid', i.path + ': ' + i.message, { issues: [i] });   // antes do clone: NaN viraria null
    return commit('vehicle.create', id, null, def, args);
  }
  function duplicate(args) {
    const source = checkId(args.id, 'id de origem'), id = checkId(args.newId, 'newId');
    const own = readDef(source), { resolved } = resolve(source);
    expect(args, own, source);
    assertFree(id);
    const def = { ...(own ? clone(own) : { schemaVersion: SCHEMA_VERSION }), id, status: 'draft', displayName: args.displayName !== undefined ? args.displayName : (resolved.displayName + ' (cópia)').slice(0, 80) };
    delete def.favorite;
    if (def.gameplay) { delete def.gameplay.trafficEnabled; delete def.gameplay.trafficWeight; }
    if (!def.base && resolved.model && resolved.model.asset) def.model = { ...def.model, asset: resolved.model.asset };
    return commit('vehicle.clone', id, null, withHash(def), args);
  }
  function update(args) {
    const id = checkId(args.id), before = readDef(id);
    if (!before && !legacyVehicle(id)) fail('not_found', 'Veículo inexistente: ' + id + '.');
    expect(args, before, id);
    const patch = args.patch === undefined ? {} : args.patch, unset = args.unset === undefined ? [] : args.unset;
    if (!isObj(patch) || !Array.isArray(unset) || !unset.every(p => typeof p === 'string')) fail('invalid', 'Use "patch" (objeto) e/ou "unset" (lista de caminhos).');
    if ((patch.id !== undefined && patch.id !== id) || (patch.schemaVersion !== undefined && patch.schemaVersion !== SCHEMA_VERSION) || unset.includes('id') || unset.includes('schemaVersion')) fail('invalid', 'id e schemaVersion não podem mudar (use clone).');
    const start = before || { schemaVersion: SCHEMA_VERSION, id };
    for (const i of checkSchema({ schemaVersion: SCHEMA_VERSION, id, ...patch })) fail('invalid', i.path + ': ' + i.message, { issues: [i] });      // antes do clone: NaN viraria null
    const after = merge(start, patch);
    if (patch.model && patch.model.asset !== undefined && patch.model.hash === undefined) delete after.model.hash;
    for (const p of unset) {
      const keys = p.split('.'), last = keys.pop();
      const parents = [after];
      for (const k of keys) { const next = parents[parents.length - 1]; parents.push(isObj(next) && has(next, k) ? next[k] : undefined); }
      const target = parents[parents.length - 1];
      if (!isObj(target) || !has(target, last)) continue;
      delete target[last];
      for (let i = keys.length - 1; i >= 0 && !Object.keys(parents[i + 1]).length; i--) delete parents[i][keys[i]];     // não deixa objetos vazios
    }
    if (!before && stable(after) === stable(start)) return { id, dryRun: !!args.dryRun, changed: false, diff: [], definition: null, revision: null, issues: [] };
    return commit('vehicle.update', id, before, withHash(after), args);
  }
  /* veículo importado: definição, ajustes e a pasta do modelo vão juntos para a lixeira (dá para desfazer) */
  function removeImported(args, id, before) {
    expect(args, before, id);
    assertUnused(id, false, true);
    if (!args.dryRun && args.confirm !== true) fail('confirm', 'Remover exige confirm: true (definição e modelo vão para a lixeira em data/.backup/vehicles/trash/).');
    const steps = before ? [{ id, before, after: null }] : [];
    for (const data of ['repair', 'drivetrain', 'mapping', 'traffic']) { const value = data === 'traffic' ? profileOf(id) : readData(data, id); if (value !== null) steps.push({ data, id, before: value, after: null }); }
    const moves = [[relative(path.join(modelDir, id)), trashModel(id)]];
    const out = { id, dryRun: !!args.dryRun, changed: true, moved: true, diff: diff(before || undefined, undefined), definition: null, revision: null, issues: assertValid(id, null) || [] };
    if (!args.dryRun) apply('vehicle.remove', id, steps, moves);
    return out;
  }
  /* grava vários passos (definição, dados por modelo e pastas) como um único item do histórico */
  function apply(command, id, steps, moves) {
    const history = readHistory();
    moveAll(moves);
    for (const step of steps) { if (step.data) writeData(step.data, step.id, step.after); else store(step.id, step.after); }
    history.undo.push({ command, id, steps, moves, at: new Date().toISOString() });
    history.undo.splice(0, history.undo.length - KEEP_HISTORY);
    history.redo = [];
    writeAtomic(historyFile, history);
    reindex();
  }
  /* importação e reimportação (chamado só por vehicle-import.js, que já converteu o modelo para a pasta "staged").
     { command, id, staged, definition, data?: { repair, drivetrain, mapping }, expectedRevision? } */
  function commitImport(args) {
    const id = checkId(args.id), before = readDef(id), reimport = args.command === 'vehicle.reimport';
    if (reimport) { if (!imported(id)) fail('invalid', '"' + id + '" não é um veículo importado.'); expect(args, before, id); }
    else assertFree(id);
    const after = args.definition ? withHash(clone(args.definition)) : null;
    if (after) for (const i of checkSchema(after)) if (i.severity === 'error') fail('invalid', i.path + ': ' + i.message, { issues: [i] });
    const staged = relative(args.staged), target = relative(path.join(modelDir, id));
    if (!fs.existsSync(path.join(args.staged, 'model.json'))) fail('invalid', 'Modelo convertido ausente.');
    const moves = reimport ? [[target, trashModel(id)], [staged, target]] : [[staged, target]];
    if (!reimport && fs.existsSync(path.join(modelDir, id))) fail('duplicate', 'Já existe a pasta assets/models/' + id + '.');
    const steps = [];
    if (stable(before) !== stable(after)) steps.push({ id, before, after });
    for (const data of ['repair', 'drivetrain', 'mapping', 'traffic']) {
      const current = data === 'traffic' ? profileOf(id) : readData(data, id), next = args.data && args.data[data] !== undefined ? args.data[data] : reimport ? current : null;       // modelo novo: sobras de um ID antigo saem
      if (stable(current) !== stable(next)) steps.push({ data, id, before: current, after: next });
    }
    apply(args.command, id, steps, moves);
    return { id, changed: true, moved: true, definition: after, revision: revisionOf(after), diff: diff(before || undefined, after || undefined) };
  }
  function remove(args) {
    const id = checkId(args.id), before = readDef(id);
    if (imported(id)) return removeImported(args, id, before);
    if (!before) fail('not_found', legacyVehicle(id) ? '"' + id + '" não tem definição para remover (para tirar do jogo, use update com enabled: false).' : 'Veículo inexistente: ' + id + '.');
    expect(args, before, id);
    assertUnused(id);
    if (!args.dryRun && args.confirm !== true) fail('confirm', 'Remover exige confirm: true (a definição vai para a lixeira em data/.backup/vehicles/trash/).');
    const profile = profileOf(id);
    if (profile === null) return commit('vehicle.remove', id, before, null, args);
    const out = { id, dryRun: !!args.dryRun, changed: true, diff: diff(before, undefined), definition: null, revision: null, issues: assertValid(id, null) || [] };   // o perfil de trânsito sai junto
    if (!args.dryRun) apply('vehicle.remove', id, [{ id, before, after: null }, { data: 'traffic', id, before: profile, after: null }], []);
    return out;
  }
  /* troca o ID de um veículo criado por definição: o arquivo antigo vai para a lixeira; um desfazer volta os dois */
  function rename(args) {
    const id = checkId(args.id), newId = checkId(args.newId, 'newId'), before = readDef(id);
    if (legacyVehicle(id)) fail('invalid', 'O ID de um modelo convertido não muda (duplique o veículo).');
    if (!before) fail('not_found', 'Veículo inexistente: ' + id + '.');
    expect(args, before, id);
    assertFree(newId);
    assertUnused(id, true);                                              // a marcação de trânsito vai junto com a definição
    const after = { ...clone(before), id: newId }, issues = assertValid(newId, after);
    const out = { id: newId, from: id, dryRun: !!args.dryRun, changed: true, diff: [{ path: 'id', before: id, after: newId }], definition: after, revision: revisionOf(after), issues };
    if (args.dryRun) return out;
    const history = readHistory();
    store(newId, after);
    out.backup = store(id, null);
    const entry = { command: 'vehicle.rename', id: newId, before: null, after, also: { id, before, after: null }, at: new Date().toISOString() };
    const profile = profileOf(id);
    if (profile !== null) {                                              // o perfil de trânsito acompanha o ID
      entry.steps = [{ id: newId, before: null, after }, entry.also, { data: 'traffic', id, before: profile, after: null }, { data: 'traffic', id: newId, before: profileOf(newId), after: profile }];
      for (const step of entry.steps.slice(2)) writeData('traffic', step.id, step.after);
    }
    history.undo.push(entry);
    history.undo.splice(0, history.undo.length - KEEP_HISTORY);
    history.redo = [];
    writeAtomic(historyFile, history);
    reindex();
    return out;
  }
  function travel(args, from, to) {
    const history = readHistory(), entry = history[from][history[from].length - 1];
    if (!entry) fail('conflict', from === 'undo' ? 'Nada para desfazer.' : 'Nada para refazer.');
    /* pastas movidas pela operação: desfazer volta na ordem inversa */
    const moves = (entry.moves || []).map(([a, b]) => from === 'undo' ? [b, a] : [a, b]);
    if (from === 'undo') moves.reverse();
    const present = new Map(), exists = rel => present.has(rel) ? present.get(rel) : fs.existsSync(inProject(rel));
    for (const [a, b] of moves) {
      if (!exists(a) || exists(b)) fail('conflict', 'A pasta ' + a + ' ou ' + b + ' foi alterada por fora do histórico; nada foi mudado.');
      present.set(a, false); present.set(b, true);
    }
    const leaving = moves.length > 0 && !present.get(relative(path.join(modelDir, entry.id)));      // o modelo sai de assets/models
    const steps = (entry.steps || [entry, entry.also].filter(Boolean)).map(step => {      // confere tudo antes de gravar qualquer arquivo
      const { id, data } = step, current = data ? readData(data, id) : readDef(id), target = from === 'undo' ? step.before : step.after, expected = from === 'undo' ? step.after : step.before;
      if (revisionOf(current) !== revisionOf(expected)) fail('conflict', '"' + id + '" foi alterado por fora do histórico; nada foi mudado.', { revision: revisionOf(current) });
      if (data) return { id, data, current, target, issues: [] };
      if (!target && !step.overlay) assertUnused(id, true, leaving);          // overlay do Studio: o modelo continua lá para quem herda
      return { id, current, target, issues: moves.length ? [] : assertValid(id, target) };      // com pastas: o estado de destino já existiu válido
    });
    if (leaving && !steps.some(s => !s.data && !s.target)) assertUnused(entry.id, true, true);
    const defs = steps.filter(s => !s.data), data = steps.filter(s => s.data);
    const main = defs.find(s => s.target) || defs[0];
    const { id, current, target, issues } = main || { id: entry.id, current: null, target: null, issues: [] };
    const changes = main ? diff(current || undefined, target || undefined) : [];
    for (const s of data) changes.push(...diff(s.current || undefined, s.target || undefined, s.data));
    const out = { id, command: entry.command, dryRun: !!args.dryRun, changed: true, moved: moves.length > 0, diff: changes, definition: target, revision: revisionOf(target), issues, data: data.map(s => s.data) };
    if (args.dryRun) return out;
    moveAll(moves);
    for (const step of steps) {
      if (step.data) { writeData(step.data, step.id, step.target); continue; }
      const backup = store(step.id, step.target); if (step === main) out.backup = backup;
    }
    history[to].push(history[from].pop());
    writeAtomic(historyFile, history);
    reindex();
    return out;
  }

  /* ---------- variantes ---------- */
  function variantCreate(args) {
    const base = checkId(args.base, 'base'), id = checkId(args.id);
    const { resolved } = resolve(base), name = args.displayName !== undefined ? args.displayName : (resolved.displayName + ' (variante)').slice(0, 80);
    return create({ definition: { id, base, displayName: name }, dryRun: args.dryRun });
  }
  /* valores simples e listas de um objeto, como { "a.b.c": valor } */
  const leaves = (v, at, out = {}) => {
    if (isObj(v)) for (const k of Object.keys(v)) leaves(v[k], at ? at + '.' + k : k, out);
    else out[at] = v;
    return out;
  };
  /* o que a variante muda em relação à base e o que continua herdado */
  function variantDiff(args) {
    const id = checkId(args.id), own = readDef(id);
    if (!own?.base) fail('invalid', '"' + id + '" não é uma variante.');
    const base = resolve(own.base).resolved, mine = inheritable(own), inherited = inheritable(base);
    for (const side of [mine, inherited]) { delete side.model; delete side.base; }
    if (mine.gameplay && !Object.keys(mine.gameplay).length) delete mine.gameplay;
    const a = leaves(inherited, ''), b = leaves(mine, '');
    const rows = Object.keys(b).filter(Boolean).sort().map(p => ({ path: p, base: a[p] === undefined ? null : a[p], own: b[p] }));
    const kept = Object.keys(a).filter(p => /^(parts|appearance|handling|audio|wheels|colliders|anchors)\./.test(p) && b[p] === undefined).sort();
    return { id, base: own.base, baseName: base.displayName, revision: revisionOf(own), rows, inherited: kept.map(p => ({ path: p, value: a[p] })) };
  }

  /* ---------- imagens de pintura/adesivo (data/vehicle-textures) ---------- */
  const textureList = () => fs.existsSync(textureDir) ? fs.readdirSync(textureDir).filter(f => TEXTURE_FILE.test(f)).sort() : [];
  /* { name, data: base64 de PNG ou JPEG }. Nunca sobrescreve nem apaga: nome repetido com outro conteúdo ganha número. */
  function textureAdd(args) {
    if (typeof args.data !== 'string' || !args.data) fail('invalid', 'Envie a imagem em "data" (base64).');
    const bytes = Buffer.from(args.data.replace(/^data:[^,]*,/, ''), 'base64');
    const ext = bytes.length > 8 && bytes.readUInt32BE(0) === 0x89504e47 ? 'png' : bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg' : null;
    if (!ext) fail('invalid', 'Use uma imagem PNG ou JPEG.');
    if (bytes.length > TEXTURE_BYTES) fail('invalid', 'Imagem grande demais (máximo 4 MB).');
    const stem = String(args.name || 'imagem').replace(/\.[a-z0-9]+$/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+/, '').slice(0, 56) || 'imagem';
    let file = stem + '.' + ext, n = 2;
    while (fs.existsSync(path.join(textureDir, file)) && !fs.readFileSync(path.join(textureDir, file)).equals(bytes)) file = stem + '_' + n++ + '.' + ext;
    if (!args.dryRun && !fs.existsSync(path.join(textureDir, file))) { fs.mkdirSync(textureDir, { recursive: true }); fs.writeFileSync(path.join(textureDir, file), bytes); }
    return { file, bytes: bytes.length };
  }

  /* bancada de testes (vehicle-bench.js): só lê */
  /* ---------- histórico detalhado ---------- */
  const short = v => v !== undefined && JSON.stringify(v).length > 80 ? '…' : v;
  function historyList(args = {}) {
    const h = readHistory();
    const brief = e => {
      const out = { command: e.command, id: e.id, at: e.at };
      if (!args.detail) return out;
      const steps = e.steps || [e, ...(e.also ? [e.also] : [])];
      const all = steps.flatMap(s => diff(s.before || undefined, s.after || undefined, s.data || 'definition'));
      out.changes = all.slice(0, 12).map(c => ({ path: c.path, before: short(c.before), after: short(c.after) }));
      out.more = all.length - out.changes.length;
      if (e.also) out.from = e.also.id;
      if (e.moves) out.model = true;                                    // a pasta do modelo também anda
      return out;
    };
    return { undo: h.undo.map(brief), redo: h.redo.map(brief) };
  }

  /* ---------- assets sem uso (só lista: apagar é manual) ---------- */
  const sizeOf = file => {
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isDirectory()) return stat.isSymbolicLink() ? 0 : stat.size;
      return fs.readdirSync(file).reduce((sum, name) => sum + sizeOf(path.join(file, name)), 0);
    } catch (e) { return 0; }
  };
  const entriesOf = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
  function unusedAssets() {
    memo = new Map();
    try {
      const used = new Set(), warnings = [];
      const read = file => { try { return readJson(file); } catch (e) { warnings.push(relative(file) + ' ilegível: confira à mão o que ele usa.'); return null; } };
      const walk = (v, key) => {
        if (typeof v === 'string') { if (!['id', 'name', 'label'].includes(key)) used.add(v); }
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? key : k);
      };
      const jsonIn = dir => entriesOf(dir).filter(e => e.name.endsWith('.json')).map(e => path.join(dir, e.name));
      for (const file of jsonIn(path.join(root, 'maps'))) walk(read(file));
      for (const file of jsonIn(dataDir)) if (!LEGACY_FILES.includes(path.basename(file))) walk(read(file));
      let code = '';
      (function scan(dir) {
        for (const e of entriesOf(dir)) {
          if (e.isDirectory()) scan(path.join(dir, e.name));
          else if (e.name.endsWith('.js')) code += fs.readFileSync(path.join(dir, e.name), 'utf8');
        }
      })(path.join(root, 'js'));
      for (const m of code.matchAll(/(['"`])([a-z0-9][a-z0-9_-]{0,63})\1/g)) used.add(m[2]);
      for (const v of quiet(path.join(root, 'assets', 'catalog.json'))?.vehicles || []) if (v.weight > 0 || v.service) used.add(v.id);
      const imports = quiet(path.join(dataDir, 'vehicle-import-variants.json'));
      if (Array.isArray(imports)) for (const v of imports) if (v.base !== v.id) used.add(v.base);
      for (const file of careerFiles) for (const id of quiet(file)?.ownedVehicles || []) used.add(id);
      for (const p of partRegistry().parts.values()) if (p.wheel?.from?.model) used.add(p.wheel.from.model);
      const images = new Set(), installed = new Set();
      for (const id of definitionIds()) {
        const d = read(defFile(id));
        if (!d) continue;
        if (d.base) used.add(d.base);
        if (d.model?.asset && d.model.asset !== id) used.add(d.model.asset);
        if (d.gameplay?.trafficEnabled) used.add(id);
        for (const file of [d.appearance?.livery?.image, ...Object.values(d.appearance?.textures || {})]) if (file) images.add(file);
        for (const part of Object.values(d.parts || {})) if (part) installed.add(part);
      }
      const item = (id, rel, detail) => ({ id, path: rel, size: sizeOf(inProject(rel)), detail });
      const groups = [];
      const group = (kind, title, note, items) => groups.push({ kind, title, note, items });
      group('vehicles', 'Veículos que o jogo não usa sozinho', 'Fora do trânsito, da loja, do mapa, do código, da carreira e de variantes. Ainda aparecem na biblioteca e no "Testar".',
        list().vehicles.filter(v => !used.has(v.id)).map(v => item(v.id, manifest(v.id) ? 'assets/models/' + v.id : 'data/vehicles/' + v.id + '.json',
          [v.displayName, v.imported && 'importado', v.source === 'definition' && (v.base ? 'variante de ' + v.base : 'criado'), v.status === 'draft' && 'rascunho'].filter(Boolean).join(' · '))));
      group('folders', 'Pastas soltas em assets/models', 'Sem model.json (o jogo não carrega) e não citadas no código, ou sobras de prévia de importação.',
        entriesOf(modelDir).filter(e => e.isDirectory() && !fs.existsSync(path.join(modelDir, e.name, 'model.json')) && (e.name.startsWith('_preview_') || !code.includes(e.name)))
          .map(e => item(e.name, 'assets/models/' + e.name, e.name.startsWith('_preview_') ? 'prévia de importação' : 'sem model.json')));
      const history = JSON.stringify(readHistory());
      group('textures', 'Imagens de textura sem veículo', 'Em data/vehicle-textures e em nenhuma definição.',
        textureList().filter(f => !images.has(f)).map(f => item(f, 'data/vehicle-textures/' + f, history.includes(f) ? 'ainda aparece no histórico: desfazer pode precisar dela' : '')));
      group('parts', 'Peças não instaladas', 'Disponíveis no Studio, mas em nenhum veículo. Normal para peças novas.',
        [...partRegistry().parts.values()].filter(p => !installed.has(p.id)).map(p => item(p.id, 'data/vehicle-parts/' + p.id + '.json', p.name || p.displayName || '')));
      const trash = [['', trashDir], ['models', path.join(trashDir, 'models')]].flatMap(([sub, dir]) => entriesOf(dir).filter(e => sub || e.name !== 'models')
        .map(e => item(e.name, relative(dir) + '/' + e.name, 'removido; apagar impede desfazer essa remoção')));
      group('trash', 'Lixeira', 'O que foi removido pela biblioteca.', trash);
      return { groups, warnings, assets: fs.existsSync(modelDir) };
    } finally { memo = null; }
  }

  const bench = () => require('./vehicle-bench').createBench({ root, resolve, index: buildIndex, handlingCheck, fail });

  const commands = {
    'vehicle.test': a => bench().test(a), 'vehicle.compare': a => bench().compare(a),
    'vehicle.list': list, 'vehicle.inspect': inspect, 'vehicle.validate': validate, 'vehicle.fix': fix,
    'vehicle.handling-params': () => ({ params: params || [] }), 'vehicle.handling-check': handlingCheck,
    'vehicle.index': buildIndex, 'vehicle.reindex': reindex, 'vehicle.model-data': modelData, 'vehicle.traffic': traffic,
    'part.list': partList, 'part.install': partInstall, 'part.remove': partRemove,
    'variant.create': variantCreate, 'variant.diff': variantDiff,
    'vehicle.texture-add': textureAdd, 'vehicle.textures': () => ({ textures: textureList() }),
    'vehicle.create': create, 'vehicle.clone': duplicate, 'vehicle.update': update, 'vehicle.rename': rename, 'vehicle.remove': remove,
    'history.undo': a => travel(a, 'undo', 'redo'), 'history.redo': a => travel(a, 'redo', 'undo'),
    'history.list': historyList, 'vehicle.unused-assets': unusedAssets
  };
  function run(command, args = {}) {
    if (!has(commands, command)) fail('invalid', 'Comando desconhecido: ' + command + '.');
    if (!isObj(args)) fail('invalid', 'Argumentos precisam ser um objeto.');
    return commands[command](args);
  }
  return { run, resolve, references, commitImport, commands: Object.keys(commands) };
}

module.exports = { createVehicleCore, checkSchema, merge, diff, revisionOf, VehicleError, SCHEMA_VERSION };
