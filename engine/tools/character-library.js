// NEON ENGINE — Biblioteca de personagens: registro (data/characters/index.json), descoberta, checagem de problemas e comandos library.*.
// Mesmo padrão da Vehicle Suite: o editor, a CLI e os testes passam por aqui; o JOGO só lê o índice (js/entities/character-defs.js).
//
// O registro guarda SÓ as decisões (diferenças em relação ao padrão "ativo"):
//   { version: 1, characters: { "<id>": { status?: 'retired' | 'needs-fix', hidden?: true, label?, uses?: ['pedestre'|'policial'|'jogador'|'ocupante'], weight?: 0..100, note?, updatedAt } } }
//   retired   = fora do jogo (pedestres, motoristas, loja de roupas, polícia). Reversível: nada em assets/ é apagado ou movido.
//   hidden    = "apagado": aposentado E escondido da lista principal (filtro "Apagados" mostra e restaura). Equivale ao Apagar dos veículos.
//   needs-fix = marcado como com problema (continua no jogo; só sinaliza).
//   uses      = onde o personagem pode aparecer (sem o campo = todos os usos do papel); weight = peso no sorteio de pedestres (vazio = 1; 0 = nunca).
// Histórico com desfazer/refazer em data/.backup/characters/ (cada gravação também deixa uma cópia do índice).
// Personagens vêm de assets/models/skins/catalog.json, assets/catalog.json (skins), tools/skins.json, tools/auto-catalog.json e das pastas de assets/models/skins.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const VERSION = 1;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const STATUSES = ['enabled', 'retired', 'needs-fix'];
const USES = ['pedestre', 'policial', 'jogador', 'ocupante'];
const USE_LABEL = { pedestre: 'Pedestre', policial: 'Policial', jogador: 'Jogador (roupa)', ocupante: 'Ocupante de veículo' };
const ROLE_LABEL = { civil: 'Civil', faccao: 'Facção', policia: 'Polícia' };
const KEEP_BACKUPS = 20, KEEP_HISTORY = 100;
/* esqueleto padrão do GTA SA (32 ossos): os 13 primeiros movem o corpo todo e são exigidos pelas animações do jogo */
const REQUIRED_BONES = ['spine', 'spine1', 'head', 'lthigh', 'rthigh', 'lcalf', 'rcalf', 'lupperarm', 'rupperarm', 'lforearm', 'rforearm', 'lhand', 'rhand'];
const STANDARD_BONES = ['root', 'pelvis', 'spine', 'spine1', 'neck', 'head', 'jaw', 'lbrow', 'rbrow', 'lclav', 'lupperarm', 'lforearm', 'lhand', 'lfinger', 'lfinger01', 'rclav', 'rupperarm', 'rforearm', 'rhand',
  'rfinger', 'rfinger01', 'lbreast', 'rbreast', 'belly', 'lthigh', 'lcalf', 'lfoot', 'ltoe', 'rthigh', 'rcalf', 'rfoot', 'rtoe'];
const FALLBACK_PROTECTED = ['player_argentina', 'player_bbthin', 'player_emmet'];
const HEIGHT = { errorMin: 1.1, errorMax: 2.6, warnMin: 1.5, warnMax: 2.15 };      // altura do modelo em metros (humanos reais: 1,56 a 2,22 no acervo atual)
const HEAVY_VERTS = 60000;

class LibraryError extends Error {
  constructor(code, message, extra) { super(message); this.code = code; this.http = { invalid: 422, not_found: 404 }[code] || 409; Object.assign(this, extra); }
}
const fail = (code, message, extra) => { throw new LibraryError(code, message, extra); };
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']' : isObj(v) ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}' : JSON.stringify(v);
const revisionOf = data => crypto.createHash('sha256').update(stable(data)).digest('hex').slice(0, 16);
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/* uma entrada do registro: só campos conhecidos, tipos checados; devolve a entrada limpa (ou lança 'invalid') */
function cleanEntry(id, raw) {
  if (!isObj(raw)) fail('invalid', 'Entrada de "' + id + '" precisa ser um objeto.');
  const out = {};
  if (raw.status !== undefined && raw.status !== 'enabled') {
    if (!STATUSES.includes(raw.status)) fail('invalid', 'Situação inválida em "' + id + '": ' + raw.status);
    out.status = raw.status;
  }
  if (raw.hidden === true) out.hidden = true;
  if (raw.label !== undefined && raw.label !== null && raw.label !== '') {
    if (typeof raw.label !== 'string' || raw.label.length > 80) fail('invalid', 'Nome inválido em "' + id + '" (texto de até 80 caracteres).');
    out.label = raw.label.trim();
  }
  if (raw.uses !== undefined && raw.uses !== null) {
    if (!Array.isArray(raw.uses) || raw.uses.some(u => !USES.includes(u))) fail('invalid', 'Usos inválidos em "' + id + '". Use: ' + USES.join(', ') + '.');
    out.uses = USES.filter(u => raw.uses.includes(u));
  }
  if (raw.weight !== undefined && raw.weight !== null) {
    if (typeof raw.weight !== 'number' || !Number.isFinite(raw.weight) || raw.weight < 0 || raw.weight > 100) fail('invalid', 'Peso inválido em "' + id + '" (0 a 100).');
    out.weight = raw.weight;
  }
  if (raw.note !== undefined && raw.note !== null && raw.note !== '') {
    if (typeof raw.note !== 'string' || raw.note.length > 500) fail('invalid', 'Anotação inválida em "' + id + '" (até 500 caracteres).');
    out.note = raw.note.trim();
  }
  if (typeof raw.updatedAt === 'string') out.updatedAt = raw.updatedAt.slice(0, 40);
  if (out.hidden && out.status !== 'retired') out.status = 'retired';        // apagado sempre é aposentado
  return out;
}
const meaningful = e => !!e && Object.keys(e).some(k => k !== 'updatedAt');

function createCharacterLibrary({ root }) {
  if (!root) throw new Error('createCharacterLibrary: informe a pasta do projeto (root).');
  const dataDir = path.join(root, 'data'), indexFile = path.join(dataDir, 'characters', 'index.json');
  const backupDir = path.join(dataDir, '.backup', 'characters'), historyFile = path.join(backupDir, 'history.json');
  const skinsDir = path.join(root, 'assets', 'models', 'skins');
  const scanCache = new Map();

  /* ---------- registro ---------- */
  function loadRegistry() {
    const raw = readJson(indexFile), out = {};
    if (!isObj(raw) || raw.version !== VERSION || !isObj(raw.characters)) return out;      // ausente, vazio ou ilegível = tudo ativo (o jogo faz o mesmo)
    for (const [id, e] of Object.entries(raw.characters)) {
      if (!ID.test(id)) continue;
      try { const c = cleanEntry(id, e); if (meaningful(c)) out[id] = c; } catch (err) { /* entrada corrompida: ignora */ }
    }
    return out;
  }
  function saveRegistry(entries) {
    fs.mkdirSync(path.dirname(indexFile), { recursive: true });
    if (fs.existsSync(indexFile)) {
      fs.mkdirSync(backupDir, { recursive: true });
      fs.copyFileSync(indexFile, path.join(backupDir, 'index-' + stamp() + '.json'));
      const old = fs.readdirSync(backupDir).filter(f => /^index-.*\.json$/.test(f)).sort();
      while (old.length > KEEP_BACKUPS) fs.unlinkSync(path.join(backupDir, old.shift()));
    }
    const sorted = {}; for (const id of Object.keys(entries).sort()) sorted[id] = entries[id];
    const tmp = indexFile + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ version: VERSION, characters: sorted }, null, 2) + '\n', 'utf8'); fs.renameSync(tmp, indexFile);
  }
  const loadHistory = () => { const h = readJson(historyFile); return isObj(h) && Array.isArray(h.undo) && Array.isArray(h.redo) ? h : { undo: [], redo: [] }; };
  const saveHistory = h => { fs.mkdirSync(backupDir, { recursive: true }); fs.writeFileSync(historyFile, JSON.stringify(h) + '\n', 'utf8'); };

  /* ---------- descoberta ---------- */
  function usage() {
    const protectedIds = new Set(FALLBACK_PROTECTED), units = {}, byId = {};
    const economy = (() => { try { return fs.readFileSync(path.join(root, 'js', 'gameplay', 'economy.js'), 'utf8'); } catch (e) { return ''; } })();
    const block = /const DEFAULT_OUTFITS\s*=\s*\[([\s\S]*?)\];/.exec(economy);
    if (block) { protectedIds.clear(); for (const m of block[1].matchAll(/id\s*:\s*['"]([\w-]+)['"]/g)) protectedIds.add(m[1]); }
    const settings = readJson(path.join(dataDir, 'gameplay-settings.json'));
    if (settings && settings.player && typeof settings.player.defaultSkinId === 'string' && ID.test(settings.player.defaultSkinId)) protectedIds.add(settings.player.defaultSkinId);
    let police = ''; try { police = fs.readFileSync(path.join(root, 'js', 'entities', 'police.js'), 'utf8'); } catch (e) { /* sem polícia no projeto */ }
    for (const m of police.matchAll(/^\s*(\w+):\s*\{[^\n]*?skins:\s*\[([^\]]*)\]/gm)) {
      const ids = [...m[2].matchAll(/['"]([\w-]+)['"]/g)].map(x => x[1]);
      units[m[1]] = ids;
      for (const id of ids) (byId[id] = byId[id] || []).push({ type: 'unidade', file: 'js/entities/police.js', detail: 'unidade ' + m[1].toUpperCase() });
    }
    return { protectedIds, units, byId };
  }
  function discover() {
    const found = new Map();
    const put = (e, src, rank) => {
      if (!e || !ID.test(e.id || '')) return;
      const cur = found.get(e.id) || { id: e.id, sources: [], rank: 99 };
      if (rank < cur.rank) { cur.rank = rank; if (e.name) cur.name = e.name; }
      if (!cur.name && e.name) cur.name = e.name;
      if (e.role && !cur.role) cur.role = e.role;
      if (e.unit && !cur.unit) cur.unit = e.unit;
      if (e.available === false) cur.available = false;
      cur.sources.push(src); found.set(e.id, cur);
    };
    const list = f => { const j = readJson(f); return Array.isArray(j) ? j : []; };
    list(path.join(skinsDir, 'catalog.json')).forEach(e => put(e, 'skins', 1));
    const gameCatalog = readJson(path.join(root, 'assets', 'catalog.json')), game = new Set();
    for (const e of gameCatalog && Array.isArray(gameCatalog.skins) ? gameCatalog.skins : []) { put(e, 'catalogo', 2); if (e && e.id) game.add(e.id); }
    list(path.join(root, 'tools', 'skins.json')).forEach(e => put(e, 'tools', 3));
    const auto = readJson(path.join(root, 'tools', 'auto-catalog.json'));
    for (const e of auto && Array.isArray(auto.skins) ? auto.skins : []) put(e, 'auto', 4);
    if (fs.existsSync(skinsDir)) for (const d of fs.readdirSync(skinsDir, { withFileTypes: true })) if (d.isDirectory() && fs.existsSync(path.join(skinsDir, d.name, 'skin.json'))) put({ id: d.name, name: d.name }, 'pasta', 5);
    return { found, game };
  }

  /* ---------- checagem de problemas (só leitura; guarda o resultado até o arquivo mudar) ---------- */
  function inspectFiles(id) {
    const dir = path.join(skinsDir, id), manifestFile = path.join(dir, 'skin.json'), issues = [], meta = {};
    const add = (severity, code, message) => issues.push({ severity, code, message });
    let stat; try { stat = fs.statSync(manifestFile); } catch (e) { stat = null; }
    const binStat = (() => { try { return fs.statSync(path.join(dir, 'skin.bin')); } catch (e) { return null; } })();
    const key = stat ? stat.mtimeMs + ':' + stat.size + ':' + (binStat ? binStat.mtimeMs + ':' + binStat.size : 'x') : 'none';
    const hit = scanCache.get(id); if (hit && hit.key === key) return hit.value;
    let man = null;
    if (!stat) add('error', 'no-files', 'Sem skin.json: o modelo não foi convertido (pasta ausente em assets/models/skins).');
    else { man = readJson(manifestFile); if (!isObj(man)) { add('error', 'bad-manifest', 'skin.json ilegível ou corrompido.'); man = null; } }
    if (man) {
      const bones = Array.isArray(man.bones) ? man.bones : [], names = bones.map(b => b && b.name);
      meta.bones = bones.length; meta.verts = man.verts; meta.triangles = Math.round((man.indices || 0) / 3); meta.hasLod = !!(man.lods && man.lods.length);
      if (!bones.length) add('error', 'no-skeleton', 'Modelo sem esqueleto (nenhum osso): não anima.');
      else {
        const missing = REQUIRED_BONES.filter(n => !names.includes(n));
        if (missing.length) add('error', 'no-animation', 'Sem animação compatível: faltam ossos do esqueleto padrão (' + missing.join(', ') + ').');
        else if (STANDARD_BONES.some(n => !names.includes(n))) add('warning', 'bones-partial', 'Esqueleto sem alguns ossos padrão (' + STANDARD_BONES.filter(n => !names.includes(n)).join(', ') + '): sem rosto ou dedos.');
        if (bones.length > 64) add('warning', 'bones-many', 'Esqueleto com ' + bones.length + ' ossos (o jogo espera 32).');
      }
      if (!(man.verts > 0) || !(man.indices > 0)) add('error', 'no-mesh', 'Modelo sem malha (0 vértices ou triângulos).');
      else if (!binStat) add('error', 'no-mesh', 'skin.bin ausente: a malha não carrega.');
      else if (binStat.size < man.verts * 56 + man.indices * 4) add('error', 'no-mesh', 'skin.bin menor que o esperado (arquivo cortado).');
      else if (man.verts > HEAVY_VERTS) add('warning', 'heavy', 'Malha pesada (' + man.verts + ' vértices).');
      if (typeof man.minY === 'number' && typeof man.maxY === 'number') {
        const h = man.maxY - man.minY; meta.height = Math.round(h * 100) / 100;
        if (!(h >= HEIGHT.errorMin && h <= HEIGHT.errorMax)) add('error', 'scale', 'Escala absurda: ' + h.toFixed(2) + ' m de altura (esperado de ' + HEIGHT.warnMin + ' a ' + HEIGHT.warnMax + ' m).');
        else if (h < HEIGHT.warnMin || h > HEIGHT.warnMax) add('warning', 'scale', 'Altura incomum: ' + h.toFixed(2) + ' m (faixa típica ' + HEIGHT.warnMin + ' a ' + HEIGHT.warnMax + ' m).');
      } else add('error', 'scale', 'Sem medidas de altura (minY/maxY) no skin.json.');
      const texFiles = isObj(man.textures) ? man.textures : {}, wanted = [...new Set((man.materials || []).map(m => m && m.tex).filter(Boolean))];
      const missingTex = wanted.filter(t => !texFiles[t] || !fs.existsSync(path.join(dir, texFiles[t])));
      meta.textures = wanted.length;
      if (missingTex.length && missingTex.length === wanted.length) add('error', 'no-texture', 'Nenhuma textura encontrada (' + wanted.length + ' esperada(s)): o modelo fica sem cor.');
      else if (missingTex.length) add('warning', 'no-texture', 'Textura ausente: ' + missingTex.slice(0, 3).join(', ') + (missingTex.length > 3 ? ' e mais ' + (missingTex.length - 3) : '') + '.');
      if (man.atlas && man.atlas.file && !fs.existsSync(path.join(dir, man.atlas.file))) add('warning', 'no-atlas', 'Atlas ' + man.atlas.file + ' ausente: a multidão usa o modelo completo (mais pesado).');
      if (!meta.hasLod) add('warning', 'no-lod', 'Sem níveis de detalhe (LOD): pesado para a multidão.');
    }
    const value = { issues, meta }; scanCache.set(id, { key, value }); return value;
  }

  /* ---------- cartões ---------- */
  function defaultUses(card) { return card.role === 'policia' ? ['policial', 'jogador'] : ['pedestre', 'ocupante', 'jogador']; }
  function build(registry) {
    const { found, game } = discover(), use = usage(), assetsPresent = fs.existsSync(skinsDir);
    const cards = [];
    const ids = new Set([...found.keys(), ...Object.keys(registry)]);
    for (const id of ids) {
      const f = found.get(id) || { id, sources: [], missing: true }, entry = registry[id] || {};
      const role = f.role || (use.byId[id] ? 'policia' : 'civil');
      const files = assetsPresent ? inspectFiles(id) : { issues: [], meta: {} };
      const issues = files.issues.slice();
      if (f.available === false) issues.push({ severity: 'warning', code: 'unavailable', message: 'Marcado como indisponível no catálogo de roupas (available: false).' });
      if (f.missing) issues.push({ severity: 'warning', code: 'unknown', message: 'Está no registro, mas não existe mais nos catálogos.' });
      if (assetsPresent && !f.missing && !game.has(id) && role !== 'policia' && !use.protectedIds.has(id)) issues.push({ severity: 'info', code: 'not-in-catalog', message: 'Fora de assets/catalog.json: não entra no rodízio de pedestres (só como roupa do jogador).' });
      const errors = issues.filter(i => i.severity === 'error').length, warnings = issues.filter(i => i.severity === 'warning').length;
      const card = { id, name: entry.label || f.name || id, originalName: f.name || id, role, roleLabel: ROLE_LABEL[role] || role, unit: f.unit || null, available: f.available !== false,
        inGameCatalog: game.has(id), sources: f.sources, asset: assetsPresent && !f.missing && !issues.some(i => i.code === 'no-files' || i.code === 'bad-manifest'),
        registryStatus: entry.status || 'enabled', hidden: !!entry.hidden, label: entry.label || '', weight: entry.weight === undefined ? null : entry.weight, note: entry.note || '', updatedAt: entry.updatedAt || null,
        issues, errors, warnings, flagged: errors > 0, meta: files.meta, protected: use.protectedIds.has(id), usedBy: use.byId[id] || [], customUses: !!entry.uses };
      card.uses = entry.uses ? entry.uses.slice() : defaultUses(card);
      card.retired = card.registryStatus === 'retired';
      card.status = card.registryStatus !== 'enabled' ? card.registryStatus : errors ? 'needs-fix' : 'enabled';
      cards.push(card);
    }
    cards.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return { cards, use, assetsPresent };
  }
  const summarize = (cards, extra) => ({ total: cards.length, enabled: cards.filter(c => !c.retired).length, retired: cards.filter(c => c.retired && !c.hidden).length, deleted: cards.filter(c => c.hidden).length,
    needsFix: cards.filter(c => c.status === 'needs-fix').length, flagged: cards.filter(c => c.flagged).length, withWarnings: cards.filter(c => c.warnings > 0).length,
    byRole: cards.reduce((o, c) => (o[c.role] = (o[c.role] || 0) + 1, o), {}), ...extra });

  /* ---------- escrita com histórico ---------- */
  function checkUnits(registry, use) {      // uma unidade policial precisa manter ao menos um fardamento ativo
    const refs = [];
    for (const [unit, ids] of Object.entries(use.units)) {
      if (ids.length && ids.every(id => registry[id] && registry[id].status === 'retired')) refs.push({ type: 'unidade', file: 'js/entities/police.js', detail: 'a unidade ' + unit.toUpperCase() + ' ficaria sem nenhum fardamento (' + ids.join(', ') + ')' });
    }
    if (refs.length) fail('referenced', 'Aposentar estes personagens deixaria uma unidade policial sem fardamento. Mantenha ao menos um por unidade.', { references: refs });
  }
  function mutate(command, ids, args, change) {
    const registry = loadRegistry(), before = {}, next = clone(registry), { cards, use } = build(registry), known = new Set(cards.map(c => c.id));
    const expected = args && args.expectedRevision;
    if (expected !== undefined && expected !== revisionOf(registry)) fail('conflict', 'O registro mudou desde que foi lido. Atualize a lista e tente de novo.', { revision: revisionOf(registry) });
    for (const id of ids) {
      if (!ID.test(id)) fail('invalid', 'ID de personagem inválido: ' + id);
      if (!known.has(id)) fail('not_found', 'Personagem não encontrado: ' + id);
      before[id] = registry[id] ? clone(registry[id]) : null;
      const current = next[id] ? clone(next[id]) : {}, made = change(current, id, cards.find(c => c.id === id));
      const cleaned = cleanEntry(id, made); cleaned.updatedAt = new Date().toISOString();
      if (meaningful(cleaned)) next[id] = cleaned; else delete next[id];
    }
    const touched = ids.filter(id => stable(before[id] ? { ...before[id], updatedAt: 0 } : null) !== stable(next[id] ? { ...next[id], updatedAt: 0 } : null));
    if (touched.some(id => next[id] && next[id].status === 'retired' && !(registry[id] && registry[id].status === 'retired'))) {
      for (const id of touched) if (next[id] && next[id].status === 'retired' && use.protectedIds.has(id))
        fail('protected', '"' + id + '" é uma roupa padrão do jogador e não pode ser aposentada.', { references: [{ type: 'jogador', file: 'js/gameplay/economy.js', detail: 'roupa padrão do jogador' }] });
      checkUnits(next, use);
    }
    const diff = touched.map(id => ({ id, before: before[id] || null, after: next[id] || null }));
    const result = { command, changed: touched.length > 0, ids: touched, diff, revision: revisionOf(next) };
    if (args && args.dryRun || !touched.length) return Object.assign(result, { dryRun: !!(args && args.dryRun) });
    saveRegistry(next);
    const h = loadHistory(); h.undo.push({ command, ids: touched, before: Object.fromEntries(touched.map(id => [id, before[id] || null])), after: Object.fromEntries(touched.map(id => [id, next[id] || null])), at: new Date().toISOString() });
    while (h.undo.length > KEEP_HISTORY) h.undo.shift(); h.redo = []; saveHistory(h);
    return result;
  }
  function travel(which) {
    const h = loadHistory(), from = which === 'undo' ? h.undo : h.redo, to = which === 'undo' ? h.redo : h.undo, item = from.pop();
    if (!item) fail('invalid', which === 'undo' ? 'Nada para desfazer.' : 'Nada para refazer.');
    const registry = loadRegistry(), state = which === 'undo' ? item.before : item.after;
    for (const [id, e] of Object.entries(state)) { if (e && meaningful(e)) registry[id] = e; else delete registry[id]; }
    saveRegistry(registry); to.push(item); saveHistory(h);
    return { moved: which, command: item.command, ids: item.ids, revision: revisionOf(registry) };
  }
  const idList = args => {
    const ids = Array.isArray(args && args.ids) ? args.ids : args && args.id ? [args.id] : [];
    if (!ids.length) fail('invalid', 'Informe "ids" (lista de personagens).');
    if (ids.length > 400) fail('invalid', 'Lote grande demais (máximo 400 por vez).');
    return [...new Set(ids)];
  };

  const commands = {
    'library.list'() {
      const registry = loadRegistry(), { cards, use, assetsPresent } = build(registry);
      const global = []; if (!assetsPresent) global.push('Pasta assets/models/skins ausente: a checagem de arquivos foi pulada.');
      else if (!fs.existsSync(path.join(root, 'assets', 'anims', 'ped.ifp'))) global.push('assets/anims/ped.ifp ausente: sem as animações de pedestre.');
      return { characters: cards, summary: summarize(cards, { assetsPresent, registry: fs.existsSync(indexFile) }), revision: revisionOf(registry), uses: USES.map(u => [u, USE_LABEL[u]]), units: use.units, global };
    },
    'library.inspect'(args) {
      const id = args && args.id, registry = loadRegistry(), card = build(registry).cards.find(c => c.id === id);
      if (!card) fail('not_found', 'Personagem não encontrado: ' + id);
      return { character: card, entry: registry[id] || null, revision: revisionOf(registry) };
    },
    'library.set-status'(args) {
      const ids = idList(args), status = args.status;
      if (!STATUSES.includes(status)) fail('invalid', 'Situação inválida. Use: ' + STATUSES.join(', ') + '.');
      return mutate('library.set-status:' + status + (args.hidden ? ':apagado' : ''), ids, args, entry => {
        if (status === 'enabled') { delete entry.status; delete entry.hidden; } else entry.status = status;
        if (status === 'retired') { if (args.hidden) entry.hidden = true; else delete entry.hidden; }
        if (status === 'needs-fix') delete entry.hidden;
        if (args.note !== undefined) entry.note = args.note;
        return entry;
      });
    },
    'library.update'(args) {
      const id = args && args.id, patch = isObj(args && args.patch) ? args.patch : {}, unset = Array.isArray(args && args.unset) ? args.unset : [];
      for (const k of Object.keys(patch)) if (!['label', 'uses', 'weight', 'note'].includes(k)) fail('invalid', 'Campo não editável: ' + k + '.');
      for (const k of unset) if (!['label', 'uses', 'weight', 'note'].includes(k)) fail('invalid', 'Campo não editável: ' + k + '.');
      return mutate('library.update', [id], args, entry => { for (const k of unset) delete entry[k]; return Object.assign(entry, patch); });
    },
    'library.flag-broken'(args) {      // grava "needs-fix" em todo personagem com erro que ainda não tem decisão
      const registry = loadRegistry(), ids = build(registry).cards.filter(c => c.flagged && c.registryStatus === 'enabled').map(c => c.id);
      if (!ids.length) return { command: 'library.flag-broken', changed: false, ids: [], diff: [], revision: revisionOf(registry), dryRun: !!(args && args.dryRun) };
      return mutate('library.flag-broken', ids, args, entry => { entry.status = 'needs-fix'; return entry; });
    },
    'library.history'() { const h = loadHistory(); return { undo: h.undo.map(i => ({ command: i.command, ids: i.ids, at: i.at })), redo: h.redo.map(i => ({ command: i.command, ids: i.ids, at: i.at })) }; },
    'library.undo'() { return travel('undo'); },
    'library.redo'() { return travel('redo'); },
    'library.reindex'() { const registry = loadRegistry(); saveRegistry(registry); return { revision: revisionOf(registry), entries: Object.keys(registry).length }; }
  };
  function run(command, args) {
    const fn = Object.prototype.hasOwnProperty.call(commands, command) ? commands[command] : null;
    if (!fn) fail('not_found', 'Comando desconhecido: ' + command);
    return fn(isObj(args) ? args : {});
  }
  return { run, commands: Object.keys(commands), indexFile, historyFile };
}

module.exports = { createCharacterLibrary, LibraryError, USES, USE_LABEL, STATUSES, REQUIRED_BONES, STANDARD_BONES, HEIGHT, FALLBACK_PROTECTED };

if (require.main === module) {      // CLI: node engine/tools/character-library.js <projeto> list | retire <id…> | delete <id…> | restore <id…> | flag | undo | redo
  const [projectArg, cmd, ...rest] = process.argv.slice(2);
  if (!projectArg || !cmd) { console.log('uso: node engine/tools/character-library.js <pasta-do-projeto> list|retire|delete|restore|flag|undo|redo [ids…]'); process.exit(2); }
  const lib = createCharacterLibrary({ root: path.resolve(projectArg) });
  try {
    const out = cmd === 'list' ? lib.run('library.list') : cmd === 'retire' ? lib.run('library.set-status', { ids: rest, status: 'retired' }) : cmd === 'delete' ? lib.run('library.set-status', { ids: rest, status: 'retired', hidden: true })
      : cmd === 'restore' ? lib.run('library.set-status', { ids: rest, status: 'enabled' }) : cmd === 'flag' ? lib.run('library.flag-broken') : cmd === 'undo' ? lib.run('library.undo') : cmd === 'redo' ? lib.run('library.redo') : null;
    if (!out) throw new LibraryError('invalid', 'Comando desconhecido: ' + cmd);
    if (out.characters) { for (const c of out.characters) console.log([c.status.padEnd(9), c.id.padEnd(36), c.name, c.issues.filter(i => i.severity !== 'info').map(i => i.code).join(',')].join('  ')); console.log(JSON.stringify(out.summary)); }
    else console.log(JSON.stringify(out));
  } catch (e) { console.error(e.message); process.exit(1); }
}
