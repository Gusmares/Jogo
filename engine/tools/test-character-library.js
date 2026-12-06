// Biblioteca de personagens: registro (data/characters/index.json), descoberta e checagem de problemas, Manter/Desativar/Apagar com desfazer,
// lote, proteções, fallback sem registro, rotas HTTP, e o JOGO (pedestres, roupas, polícia, ocupantes) ignorando desativados.
// Partes 1 a 4 rodam em Node sobre um projeto falso numa pasta temporária; as partes 5 e 6 usam o Electron numa CÓPIA do projeto real
// (editor com a biblioteca aberta e o jogo de verdade); sem assets/ no PC elas rodam sem miniaturas e prévias.
//   node engine/tools/test-character-library.js   (npm run test:character-library)      Só as partes 1 a 4: --fast
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm');
const { spawnSync } = require('child_process');
const { createCharacterLibrary, LibraryError, STANDARD_BONES } = require('./character-library');
const repo = path.resolve(__dirname, '..', '..'), game = path.join(repo, 'projects', 'neon-coast');
const fast = process.argv.includes('--fast');
const ok = m => console.log('ok: ' + m);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-charlib-'));
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };

/* ---------- projeto falso: 8 personagens, cada um com um defeito diferente (ou nenhum) ---------- */
function skinFixture(root, id, o) {
  o = o || {};
  const dir = path.join(root, 'assets/models/skins', id);
  if (o.noFiles) return;
  const bones = (o.bones || STANDARD_BONES).map((name, i) => ({ name, parent: i ? 0 : -1 }));
  const verts = 4, indices = 6, textures = o.noTexture ? {} : { skin: 'textures/skin.png' };
  write(path.join(dir, 'skin.json'), { id, name: id, verts, indices, bones: o.noSkeleton ? [] : bones, minY: o.minY === undefined ? -0.9 : o.minY, maxY: o.maxY === undefined ? 0.85 : o.maxY,
    materials: [{ tex: 'skin', color: [255, 255, 255], opacity: 1 }], textures, atlas: o.atlas === false ? undefined : { file: 'atlas.png', size: 8, alpha: false }, lods: o.lods === false ? [] : [{ file: 'skin_lod1.bin', verts, indices }] });
  fs.writeFileSync(path.join(dir, 'skin.bin'), Buffer.alloc(o.shortBin ? 10 : verts * 56 + indices * 4));
  if (!o.noTexture) write(path.join(dir, 'textures/skin.png'), 'x');
  write(path.join(dir, 'atlas.png'), 'x');
}
const CAST = {
  player_emmet: { role: 'civil' }, civ_ok: { role: 'civil' }, civ_nobones: { role: 'civil', noSkeleton: true }, civ_tall: { role: 'civil', minY: -1, maxY: 4 },
  civ_notex: { role: 'civil', noTexture: true }, civ_gang: { role: 'faccao', lods: false }, cop_a: { role: 'policia', unit: 'alfa' }, cop_b: { role: 'policia', unit: 'alfa' },
  civ_missing: { role: 'civil', noFiles: true }, civ_partial: { role: 'civil', bones: STANDARD_BONES.filter(b => !/finger|brow|breast/.test(b)) }, civ_noanim: { role: 'civil', bones: STANDARD_BONES.filter(b => b !== 'lthigh' && b !== 'rcalf') },
  civ_cut: { role: 'civil', shortBin: true }
};
function makeProject(name, withAssets = true) {
  const root = path.join(temp, name);
  write(path.join(root, 'js/gameplay/economy.js'), "const DEFAULT_OUTFITS = [\n  {id:'player_emmet', name:'Emmet', role:'civil'}\n];\n");
  write(path.join(root, 'js/entities/police.js'), "const UNITS = {\n  alfa: { label: 'ALFA', models: ['m1'], skins: ['cop_a', 'cop_b'], cruise: [1, 2] },\n  beta: { label: 'BETA', models: ['m2'], skins: ['cop_b', 'cop_a'], cruise: [1, 2] }\n};\n");
  write(path.join(root, 'data/gameplay-settings.json'), { player: { defaultSkinId: 'player_emmet' } });
  if (withAssets) {
    const list = [];
    for (const [id, o] of Object.entries(CAST)) { skinFixture(root, id, o); list.push({ id, name: id.replace(/_/g, ' '), role: o.role, available: true }); }
    write(path.join(root, 'assets/models/skins/catalog.json'), list);
    write(path.join(root, 'assets/catalog.json'), { vehicles: [], weapons: [], skins: list.filter(s => s.id !== 'player_emmet').map(s => ({ id: s.id, name: s.name, role: s.role })), disabled: [] });
    write(path.join(root, 'assets/anims/ped.ifp'), 'x');
  }
  return root;
}
const fail = (code, fn) => assert.throws(fn, e => { assert(e instanceof LibraryError, String(e)); assert.strictEqual(e.code, code, e.message); return true; });

/* ======================= 1) descoberta e checagem ======================= */
const root = makeProject('p1'), lib = createCharacterLibrary({ root }), run = (c, a) => lib.run(c, a);
let list = run('library.list');
const card = id => run('library.inspect', { id }).character, codes = id => card(id).issues.map(i => i.code);
assert.strictEqual(list.characters.length, Object.keys(CAST).length, 'todos os personagens descobertos');
assert.deepStrictEqual(codes('civ_ok'), [], 'o bom não tem problema');
assert(card('civ_nobones').errors > 0 && codes('civ_nobones').includes('no-skeleton'), 'sem esqueleto');
assert(codes('civ_tall').includes('scale') && card('civ_tall').flagged, 'escala absurda');
assert(codes('civ_notex').includes('no-texture') && card('civ_notex').flagged, 'textura ausente');
assert(codes('civ_noanim').includes('no-animation') && card('civ_noanim').flagged, 'sem animação compatível (ossos)');
assert(codes('civ_cut').includes('no-mesh'), 'skin.bin cortado');
assert(codes('civ_missing').includes('no-files') && card('civ_missing').asset === false, 'sem arquivos');
assert(codes('civ_gang').includes('no-lod') && !card('civ_gang').flagged, 'sem LOD é só aviso');
assert(codes('civ_partial').includes('bones-partial') && !card('civ_partial').flagged, 'esqueleto parcial é só aviso');
assert.strictEqual(card('civ_nobones').status, 'needs-fix', 'o bugado aparece como "para corrigir" mesmo sem decisão gravada');
assert.strictEqual(list.summary.flagged, ['civ_nobones', 'civ_tall', 'civ_notex', 'civ_noanim', 'civ_cut', 'civ_missing'].length, 'sinalizados: ' + list.summary.flagged);
assert(card('cop_a').uses.join() === 'policial,jogador' && card('civ_ok').uses.includes('pedestre'), 'usos padrão por papel');
assert(card('player_emmet').protected && card('cop_a').usedBy.length === 2, 'protegido e quem usa');
assert(!fs.existsSync(lib.indexFile), 'listar e checar não gravam nada');
ok('descoberta de ' + list.characters.length + ' personagens; problemas: sem esqueleto, escala, textura, ossos/animação, malha cortada, sem arquivos; avisos separados');

/* ======================= 2) decisões, lote, desfazer ======================= */
const dry = run('library.set-status', { ids: ['civ_ok'], status: 'retired', dryRun: true });
assert(dry.dryRun && dry.changed && !fs.existsSync(lib.indexFile), 'dry-run não grava');
let out = run('library.set-status', { ids: ['civ_ok'], status: 'retired' });
assert(out.changed && card('civ_ok').retired && card('civ_ok').status === 'retired' && !card('civ_ok').hidden, 'desativado');
const registry = () => JSON.parse(fs.readFileSync(lib.indexFile, 'utf8'));
assert.strictEqual(registry().version, 1); assert.strictEqual(registry().characters.civ_ok.status, 'retired');
run('library.set-status', { ids: ['civ_ok'], status: 'retired', hidden: true });
assert(card('civ_ok').hidden && card('civ_ok').retired, 'apagado = aposentado + escondido');
assert(fs.existsSync(path.join(root, 'assets/models/skins/civ_ok/skin.json')), 'apagar NUNCA remove arquivo de assets');
run('library.set-status', { ids: ['civ_ok'], status: 'enabled' });
assert(!card('civ_ok').retired && !registry().characters.civ_ok, 'manter/restaurar limpa a decisão (registro enxuto)');
out = run('library.set-status', { ids: ['civ_tall', 'civ_notex', 'civ_nobones'], status: 'retired', hidden: true });
assert.strictEqual(out.ids.length, 3, 'lote'); assert(['civ_tall', 'civ_notex', 'civ_nobones'].every(id => card(id).hidden));
const hist = run('library.history'); assert(hist.undo.length >= 4 && hist.redo.length === 0, 'histórico');
run('library.undo'); assert(['civ_tall', 'civ_notex', 'civ_nobones'].every(id => !card(id).hidden && !card(id).retired), 'desfazer o lote devolve os 3');
run('library.redo'); assert(card('civ_tall').hidden, 'refazer');
run('library.undo');
fail('invalid', () => run('library.set-status', { ids: ['civ_ok'], status: 'qualquer' }));
fail('invalid', () => run('library.set-status', { ids: [] , status: 'retired' }));
fail('invalid', () => run('library.set-status', { ids: ['../x'], status: 'retired' }));
fail('not_found', () => run('library.set-status', { ids: ['nao_existe'], status: 'retired' }));
fail('not_found', () => run('library.nada', {}));
fail('invalid', () => run('library.update', { id: 'civ_ok', patch: { weight: 500 } }));
fail('invalid', () => run('library.update', { id: 'civ_ok', patch: { uses: ['voar'] } }));
fail('invalid', () => run('library.update', { id: 'civ_ok', patch: { status: 'retired' } }));
const rev = run('library.list').revision;
run('library.set-status', { ids: ['civ_ok'], status: 'needs-fix', note: 'cabeça torta' });
fail('conflict', () => run('library.set-status', { ids: ['civ_ok'], status: 'enabled', expectedRevision: rev }));
assert.strictEqual(card('civ_ok').status, 'needs-fix'); assert.strictEqual(card('civ_ok').note, 'cabeça torta');
run('library.set-status', { ids: ['civ_ok'], status: 'enabled' });
run('library.update', { id: 'civ_ok', patch: { label: 'Seu Zé', uses: ['pedestre'], weight: 3 } });
assert(card('civ_ok').name === 'Seu Zé' && card('civ_ok').uses.join() === 'pedestre' && card('civ_ok').weight === 3, 'nome, usos e peso');
run('library.update', { id: 'civ_ok', patch: {}, unset: ['label', 'uses', 'weight', 'note'] }); assert(!registry().characters.civ_ok, 'limpar tudo remove a entrada');
ok('desativar, apagar (reversível, arquivos intactos), manter, lote, dry-run, histórico com desfazer/refazer, conflito de revisão, validações');

/* proteções */
fail('protected', () => run('library.set-status', { ids: ['player_emmet'], status: 'retired' }));
run('library.set-status', { ids: ['cop_a'], status: 'retired' });
fail('referenced', () => run('library.set-status', { ids: ['cop_b'], status: 'retired' }));      // a unidade BETA só tem cop_a; ALFA ficaria sem ninguém
try { run('library.set-status', { ids: ['cop_b'], status: 'retired' }); } catch (e) { assert(e.references && e.references.some(r => /ALFA/.test(r.detail)), 'referências nomeiam a unidade'); }
assert(!card('cop_b').retired, 'recusado não grava');
run('library.set-status', { ids: ['cop_a'], status: 'enabled' });
ok('roupa padrão do jogador e último fardamento de cada unidade policial não podem ser aposentados');

/* sinalizar bugados em lote */
const flagged = run('library.flag-broken');
assert.strictEqual(flagged.ids.length, 6, 'sinalizou ' + flagged.ids.length); assert(card('civ_nobones').registryStatus === 'needs-fix');
assert.strictEqual(run('library.flag-broken').changed, false, 'segunda vez não muda nada');
run('library.undo'); assert(card('civ_nobones').registryStatus === 'enabled', 'desfazer a sinalização');
ok('"sinalizar bugados" grava needs-fix nos 6 com erro e desfaz');

/* ======================= 3) fallback: registro ausente, vazio, corrompido; sem assets ======================= */
fs.unlinkSync(lib.indexFile);
assert(run('library.list').characters.every(c => !c.retired), 'sem registro: tudo ativo');
write(lib.indexFile, ''); assert(run('library.list').characters.every(c => !c.retired), 'registro vazio');
write(lib.indexFile, '{ isto não é json'); assert(run('library.list').characters.every(c => !c.retired), 'registro corrompido');
write(lib.indexFile, { version: 1, characters: { civ_ok: { status: 'retired' }, '../x': { status: 'retired' }, civ_tall: 'lixo', cop_a: { status: 'nope' } } });
list = run('library.list'); assert(card('civ_ok').retired && !card('civ_tall').retired && !card('cop_a').retired && !list.characters.some(c => c.id === '../x'), 'entradas válidas valem; lixo é ignorado');
write(lib.indexFile, { version: 9, characters: { civ_ok: { status: 'retired' } } }); assert(!card('civ_ok').retired, 'versão desconhecida = ignorado');
const bare = createCharacterLibrary({ root: makeProject('p2', false) }).run('library.list');
assert(bare.summary.assetsPresent === false && bare.summary.flagged === 0 && bare.global.length, 'sem assets/: checagem de arquivos pulada, nada sinalizado, aviso global');
ok('fallback: registro ausente, vazio, corrompido, versão desconhecida e projeto sem assets/ — tudo continua ativo e nada quebra');

/* ======================= 4) o jogo: CharacterDefs, pedestres, roupas, polícia e ocupantes (código real do jogo) ======================= */
const Defs = require(path.join(game, 'js/entities/character-defs.js'));
Defs.set(null); assert(Defs.enabled('x') && Defs.allows('x', 'pedestre') && Defs.weight('x') === 1 && Defs.retiredIds().length === 0, 'sem registro');
assert.deepStrictEqual(Defs.set({ version: 1, characters: { a: { status: 'retired' }, b: { hidden: true }, c: { status: 'needs-fix' }, d: { uses: ['jogador'] }, e: { weight: 0 }, f: { weight: 5 } } }).sort(), ['a', 'b', 'c', 'd', 'e', 'f']);
assert(Defs.retired('a') && Defs.retired('b') && !Defs.retired('c') && !Defs.allows('a', 'pedestre') && !Defs.allows('d', 'pedestre') && Defs.allows('d', 'jogador'), 'aposentado/apagado/usos');
assert.deepStrictEqual(Defs.usable(['a', 'b', 'c', 'd', 'g'], 'pedestre'), ['c', 'g']);
assert.deepStrictEqual(Defs.unitSkins(['a', 'g']), ['g']); assert.deepStrictEqual(Defs.unitSkins(['a', 'b']), ['a'], 'unidade nunca fica sem fardamento');
let counts = { e: 0, f: 0, g: 0 }; for (let i = 0; i < 6000; i++) counts[Defs.pick([{ id: 'e' }, { id: 'f' }, { id: 'g' }]).id]++;
assert(counts.e === 0 && counts.f > counts.g * 3, 'peso 0 nunca sai; peso 5 sai mais que peso 1: ' + JSON.stringify(counts));
assert.strictEqual(Defs.pick([{ id: 'e' }]), null);
Defs.set({ version: 3, characters: {} }); assert(Defs.retiredIds().length === 0, 'versão errada = nada aposentado');
Defs.set({ version: 1, characters: { '../../x': { status: 'retired' }, ok1: 5 } }); assert(Defs.retiredIds().length === 0, 'id inválido e entrada que não é objeto ignorados');
ok('CharacterDefs: aposentado/apagado/usos/peso/fallback');

const catalog = [...Array(40).keys()].map(i => ({ id: 'civ' + i, role: i % 5 === 0 ? 'faccao' : 'civil' })).concat([{ id: 'cop1', role: 'policia' }]);
const retiredSet = new Set(catalog.filter((s, i) => i % 2 === 0).map(s => s.id));
function gameContext(index, registryStatus) {
  const timers = [], ctx = { console, Math, Promise, JSON, Set, Array, Object, SceneRuntime: { city: true }, ifpLoaded: Promise.resolve(), setInterval: fn => timers.push(fn), clearInterval() {},
    fetch: async url => url === 'assets/catalog.json' ? { ok: true, json: async () => ({ skins: catalog }) } : { ok: registryStatus !== 404, status: registryStatus || 200, json: async () => index },
    loadSkin: async id => ({ id }), document: {} };
  ctx.window = ctx; vm.createContext(ctx);
  const load = f => vm.runInContext(fs.readFileSync(path.join(game, f), 'utf8'), ctx, { filename: f });
  load('js/entities/character-defs.js'); load('js/entities/pedestrians.js');
  return { ctx, timers, ev: code => vm.runInContext(code, ctx) };
}
async function pedestrianRun(index, status) {
  const g = gameContext(index, status); await g.ev('pedestriansReady');
  const seen = new Set(g.ev('pedestrianTypes.map(t => t.id)'));
  for (let i = 0; i < 400; i++) { await g.timers[0](); for (const t of g.ev('pedestrianTypes')) seen.add(t.id); }      // 400 trocas do rodízio de 25 s
  return { seen, ctx: g };
}
(async () => {
  const withRegistry = await pedestrianRun({ version: 1, characters: Object.fromEntries([...retiredSet].map(id => [id, { status: 'retired' }])) });
  assert(withRegistry.seen.size > 5, 'sorteou pedestres: ' + withRegistry.seen.size);
  assert([...withRegistry.seen].every(id => !retiredSet.has(id)), 'pedestre desativado nasceu: ' + [...withRegistry.seen].filter(id => retiredSet.has(id)));
  assert(![...withRegistry.seen].includes('cop1'), 'policial não vira pedestre');
  const hidden = await pedestrianRun({ version: 1, characters: { civ1: { hidden: true, status: 'retired' }, civ3: { weight: 0 }, civ5: { uses: ['jogador'] } } });
  assert(!hidden.seen.has('civ1') && !hidden.seen.has('civ3') && !hidden.seen.has('civ5') && hidden.seen.has('civ7'), 'apagado, peso 0 e uso sem "pedestre" não nascem');
  for (const [label, index, status] of [['sem arquivo (404)', null, 404], ['registro vazio', { version: 1, characters: {} }], ['registro corrompido', 'lixo']]) {
    const free = await pedestrianRun(index, status);
    assert(free.seen.size > 30 && free.seen.has('civ0'), 'fallback ' + label + ': todos ativos (' + free.seen.size + ')');
  }
  const defaults = gameContext(null, 404); await defaults.ev('pedestriansReady'); assert(defaults.ev('pedCatalog.some(s => s.id === "player_emmet")'), 'as roupas padrão continuam entre os pedestres');
  ok('pedestrians.js real: 400 trocas do rodízio sem nenhum desativado/apagado/peso 0; sem registro (404, vazio, corrompido) todos nascem');

  /* roupas do jogador (player-model.js), polícia (police.js) e ocupantes (occupants.js) — trechos reais do código */
  const grab = (file, re) => { const m = re.exec(fs.readFileSync(path.join(game, file), 'utf8').replace(/\r\n/g, '\n')); assert(m, 'trecho não achado em ' + file); return m[0]; };
  const outfitCode = grab('js/entities/player-model.js', /const outfitCatalogReady = [\s\S]*?\n\}\);/);
  const outfitCtx = { PLAYER_SKINS: ['player_a', 'player_b'], characterDefsReady: Promise.resolve(), CharacterDefs: Defs, console,
    fetch: async () => ({ ok: true, json: async () => [{ id: 'player_a' }, { id: 'sk_1', available: true }, { id: 'sk_2' }, { id: 'sk_3' }, { id: 'sk_off', available: false }] }) };
  vm.createContext(outfitCtx);
  Defs.set({ version: 1, characters: { sk_2: { status: 'retired' }, sk_3: { uses: ['pedestre'] }, player_a: { status: 'retired' } } });
  const shownOutfits = await vm.runInContext(outfitCode + '; outfitCatalogReady', outfitCtx);
  assert.deepStrictEqual(shownOutfits.map(s => s.id), ['player_a', 'sk_1', 'sk_off'], 'lista de roupas: sem desativado nem sem uso "jogador"; roupa-padrão fica sempre');
  assert.deepStrictEqual([...outfitCtx.PLAYER_SKINS], ['player_a', 'player_b', 'sk_1'], 'troca de roupa (O) só com roupas liberadas (indisponível segue a regra antiga)');
  const police = fs.readFileSync(path.join(game, 'js/entities/police.js'), 'utf8'), occupants = fs.readFileSync(path.join(game, 'js/entities/occupants.js'), 'utf8');
  assert(/unitSkins = k => typeof CharacterDefs === 'undefined' \? UNITS\[k\]\.skins : CharacterDefs\.unitSkins\(UNITS\[k\]\.skins\)/.test(police) && /unitSkinReady = k => unitSkins\(k\)/.test(police) && /unitSkins\(k\)\.map\(loadSkin\)/.test(police), 'polícia usa o registro');
  assert(/allows\(t\.id, 'ocupante'\)/.test(occupants) && /allows\(id, 'ocupante'\)/.test(occupants), 'ocupantes usam o registro');
  const html = fs.readFileSync(path.join(game, 'index.html'), 'utf8');
  assert(html.indexOf('js/entities/character-defs.js') > html.indexOf('js/entities/vehicle-models.js') && html.indexOf('js/entities/character-defs.js') < html.indexOf('js/entities/skins.js'), 'character-defs.js carrega antes de skins.js/pedestrians.js');
  assert(/vehicle-defs\.js"><\/script>\s*<script src="js\/entities\/vehicle-models\.js/.test(html), 'a ordem dos scripts de veículos não mudou');
  ok('roupas do jogador, polícia e ocupantes respeitam o registro; character-defs.js entra no index.html sem reordenar nada');

  /* HTTP: as rotas da engine (mesmo handler do editor), sobre o projeto falso */
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const body = req => new Promise(r => { let s = ''; req.on('data', d => { s += d; }); req.on('end', () => r(s ? JSON.parse(s) : null)); });
  const api = require('../app/character-library-api.js')({ root: makeProject('p3'), send, body });
  const server = http.createServer(async (req, res) => { const route = req.url.split('?')[0].slice('/__engine/'.length); if (!(await api(req, res, route))) send(res, 404, { ok: false }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const call = async (route, data) => { const r = await fetch('http://127.0.0.1:' + server.address().port + '/__engine/' + route, data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); return { status: r.status, json: await r.json() }; };
  const l = await call('character-library'); assert(l.status === 200 && l.json.ok && l.json.characters.length === Object.keys(CAST).length, 'GET lista');
  const w = await call('character-library-command', { command: 'library.set-status', args: { ids: ['civ_ok'], status: 'retired', hidden: true } }); assert(w.status === 200 && w.json.changed, 'POST apagar');
  assert((await call('character-library-item?id=civ_ok')).json.character.hidden, 'GET item');
  const bad = await call('character-library-command', { command: 'library.set-status', args: { ids: ['player_emmet'], status: 'retired' } }); assert(bad.status === 409 && bad.json.code === 'protected' && bad.json.references.length, 'proteção vira 409 com referências');
  assert((await call('character-library-command', { command: 'library.set-status', args: { ids: ['x_y'], status: 'retired' } })).status === 404, 'inexistente = 404');
  assert((await call('character-library-command', { command: 'library.undo' })).json.moved === 'undo' && (await call('character-library-history')).json.redo.length === 1, 'undo e histórico');
  assert((await call('character-library-command', {})).status === 400, 'sem command = 400');
  server.close(); ok('rotas HTTP: lista, item, comando, histórico, 409 (protegido), 404, 400');

  /* ======================= 5 e 6) editor e jogo reais (Electron) numa cópia do projeto ======================= */
  let code = 0;
  if (!fast) {
    const copy = path.join(temp, 'project'), links = [];
    const skip = new Set(['assets', 'node_modules', 'dist', '.backup']);
    fs.cpSync(game, copy, { recursive: true, filter: from => from === game || !skip.has(path.basename(from)) });
    if (fs.existsSync(path.join(game, 'assets'))) { fs.symlinkSync(path.join(game, 'assets'), path.join(copy, 'assets'), 'junction'); links.push(path.join(copy, 'assets')); }
    fs.rmSync(path.join(copy, 'data/characters'), { recursive: true, force: true });
    const electron = (args, marker, label) => {
      const r = spawnSync(require('electron'), args, { encoding: 'utf8', timeout: 300000 }), text = (r.stdout || '') + (r.stderr || '');
      console.log(text.split(/\r?\n/).filter(x => /EDITOR|\[editor\]|\[jogo\]|RESULTADO|SCRIPT|"ok"/.test(x)).join('\n'));
      if (r.status !== 0 || !marker.test(text)) { code = 1; console.log('FALHOU: ' + label); } else ok(label);
    };
    try {
      electron([path.join(repo, 'engine/app'), '--selftest', '--project', copy, '--script', path.join(__dirname, 'test-character-library-renderer.js'), '--user-data-dir=' + path.join(temp, 'profile')], /EDITOR SCRIPT \{"ok":true/, 'editor: biblioteca (grade, lista, filtros, lote, desativar, apagar, restaurar, desfazer, sinalizar, proteção)');
      /* o registro que o editor gravou na cópia vale no jogo de verdade */
      const lib2 = createCharacterLibrary({ root: copy }), everyone = lib2.run('library.list').characters;
      const civil = everyone.filter(c => c.role !== 'policia' && !c.protected && !c.hidden).map(c => c.id);
      lib2.run('library.set-status', { ids: civil.filter((x, i) => i % 2 === 0), status: 'retired' });
      lib2.run('library.set-status', { ids: civil.filter((x, i) => i % 7 === 1), status: 'retired', hidden: true });
      const unitSkin = Object.values(lib2.run('library.list').units).find(ids => ids.length > 1);
      if (unitSkin) lib2.run('library.set-status', { ids: [unitSkin[0]], status: 'retired' });
      electron([path.join(copy, 'tools/run-game-script.js'), path.join(__dirname, 'test-character-library-game.js'), '--user-data-dir=' + path.join(temp, 'game')], /"ok": true/, 'jogo real: pedestres, NPCs, roupas e polícia ignoram os desativados');
    } finally { for (const link of links) try { fs.unlinkSync(link); } catch (e) { /* já saiu */ } }
  }
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  console.log(code ? 'Biblioteca de personagens: FALHOU' : 'Biblioteca de personagens: OK');
  process.exit(code);
})().catch(e => { console.error(e); try { fs.rmSync(temp, { recursive: true, force: true }); } catch (e2) { /* segue */ } process.exit(1); });
