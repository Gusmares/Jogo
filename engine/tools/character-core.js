// NEON ENGINE — Character API: comandos tipados sobre os sistemas REAIS de personagem do jogo (Character Dynamics), plano em
// C:\...\character_dynamics_v2_lab.html (seções 11 e 12). Uma só camada de operações para o editor visual (Character Studio),
// a CLI/HTTP (engine/app/character-api.js) e agentes de IA (futuro MCP: ver tools()).
//
//   createCharacterCore({ root, gameRoot?, trace? }).run(comando, args)  ->  objeto JSON, ou lança CharacterError { code, http, issues }
//
// Comandos (nomes do plano):  character.commands  character.inspect  character.trace  character.setFeatureFlag  character.transaction
//   rig.validate  rig.configureJoint  ik.inspect  ik.setTarget  interaction.validate  interaction.run  interaction.cancel
//   scenario.run  telemetry.export  history.list  history.undo  history.redo  config.diff
//
// Regras: (1) todo argumento passa por um schema tipado (propriedade desconhecida, tipo errado ou fora de faixa = erro 'invalid');
//   (2) comandos que gravam (setFeatureFlag, configureJoint, transaction) aceitam dryRun (diff + revisão, nada vai para o disco) e expectedRevision (conflito = 'conflict');
//   (3) os DESTRUTIVOS (configureJoint, transaction com configureJoint) exigem preview (dryRun) e confirm:true; (4) cada gravação vira uma entrada de histórico (undo/redo)
//   em data/.backup/character/history.json e a configuração fica em data/character-config.json; (5) o que depende do jogo (módulos, CharTrace) é carregado sob demanda e,
//   se não existir, o comando responde 'available:false' em vez de falhar. Nada aqui edita js/ do jogo: os módulos só são lidos/executados (Node) como nos testes do jogo.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

class CharacterError extends Error {
  constructor(code, message, extra) { super(message); this.name = 'CharacterError'; this.code = code; this.http = { invalid: 400, notfound: 404, conflict: 409, confirm: 409, unavailable: 503 }[code] || 400; Object.assign(this, extra); }
}
const fail = (code, message, extra) => { throw new CharacterError(code, message, extra); };

/* ---------- utilidades ---------- */
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x);
const revisionOf = v => crypto.createHash('sha256').update(stable(v === undefined ? null : v)).digest('hex').slice(0, 16);
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const rnd = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const num = (x, d = 4) => Number.isFinite(x) ? +x.toFixed(d) : x;
function diff(a, b, base = '', out = []) {
  if (isObj(a) && isObj(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], base ? base + '.' + k : k, out); }
  else if (stable(a) !== stable(b)) out.push({ path: base || '(raiz)', before: a === undefined ? null : a, after: b === undefined ? null : b });
  return out;
}
function percentile(sorted, p) { return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0; }

/* ---------- schema tipado (subconjunto pequeno: o suficiente para validar e para virar inputSchema de MCP) ---------- */
const T = {
  str: (o = {}) => ({ type: 'string', ...o }), bool: (o = {}) => ({ type: 'boolean', ...o }), int: (o = {}) => ({ type: 'integer', ...o }), numb: (o = {}) => ({ type: 'number', ...o }),
  vec3: (o = {}) => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, ...o }),
  obj: (properties = {}, o = {}) => ({ type: 'object', properties, additionalProperties: false, ...o }),
  arr: (items, o = {}) => ({ type: 'array', items, ...o })
};
function check(schema, value, at, issues) {
  const bad = m => issues.push(at + ': ' + m);
  if (value === undefined) return;
  const t = schema.type;
  if (t === 'string') { if (typeof value !== 'string') return bad('esperado texto'); if (schema.enum && !schema.enum.includes(value)) bad('valor deve ser um de: ' + schema.enum.join(', ')); if (schema.pattern && !new RegExp(schema.pattern).test(value)) bad('formato inválido'); if (schema.maxLength && value.length > schema.maxLength) bad('texto longo demais'); }
  else if (t === 'number' || t === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return bad('esperado número finito'); if (t === 'integer' && !Number.isInteger(value)) bad('esperado inteiro');
    if (schema.minimum !== undefined && value < schema.minimum) bad('mínimo ' + schema.minimum); if (schema.maximum !== undefined && value > schema.maximum) bad('máximo ' + schema.maximum);
  }
  else if (t === 'boolean') { if (typeof value !== 'boolean') bad('esperado verdadeiro/falso'); }
  else if (t === 'array') {
    if (!Array.isArray(value)) return bad('esperado lista'); if (schema.minItems !== undefined && value.length < schema.minItems) bad('mínimo de ' + schema.minItems + ' itens'); if (schema.maxItems !== undefined && value.length > schema.maxItems) bad('máximo de ' + schema.maxItems + ' itens');
    if (schema.items) value.forEach((v, i) => check(schema.items, v, at + '[' + i + ']', issues));
  }
  else if (t === 'object') {
    if (!isObj(value)) return bad('esperado objeto'); const props = schema.properties || {};
    if (schema.additionalProperties === false) for (const k of Object.keys(value)) if (!(k in props)) bad('propriedade desconhecida "' + k + '"');
    for (const k of schema.required || []) if (value[k] === undefined) issues.push(at + '.' + k + ': obrigatório');
    for (const k of Object.keys(props)) check(props[k], value[k], at + '.' + k, issues);
  }
  else if (t === 'any') { /* livre */ }
}

/* ---------- registros estáticos ---------- */
/* Flags de módulo (plano, seção 3/12: "desligar módulos por flag individualmente"). O jogo as lê pelo registro de flags do diagnóstico (CharDiag/CharTrace) ou pela
   caixa de correio ao vivo (character-live); aqui só ficam definição, padrão e dono. */
const FLAGS = {
  footIK: { default: true, desc: 'Foot IK / foot lock (foot-ik.js)', module: 'foot-ik.js' },
  lookIK: { default: true, desc: 'Olhar por IK (look-ik.js)', module: 'look-ik.js' },
  handIK: { default: true, desc: 'IK de mão / contatos (hand-ik.js)', module: 'hand-ik.js' },
  warp: { default: true, desc: 'Warp limitado de aproximação das interações', module: 'interactions.js' },
  interactions: { default: true, desc: 'Interações contextuais (interactions.js)', module: 'interactions.js' },
  interactionsDemo: { default: true, desc: 'Pátio de exemplo (data/interactions.json demo.enabled)', module: 'interactions.js', local: true },
  balance: { default: true, desc: 'Equilíbrio dinâmico e reações (balance.js)', module: 'balance.js' },
  ragdoll: { default: true, desc: 'Ragdoll passivo e recuperação (ragdoll.js)', module: 'ragdoll.js' },
  activeRagdoll: { default: false, desc: 'Ragdoll ativo de corpo inteiro (proibido como pré-requisito pelo plano)', module: 'phys-rig.js' },
  trace: { default: true, desc: 'Gravação do trace por tick e verificação de dono do root (CharTrace)', module: 'char-trace.js', safety: true }
};
const IK_CHAINS = { lleg: { kind: 'leg', bones: ['lthigh', 'lcalf', 'lfoot'] }, rleg: { kind: 'leg', bones: ['rthigh', 'rcalf', 'rfoot'] }, larm: { kind: 'arm', bones: ['lupperarm', 'lforearm', 'lhand'] }, rarm: { kind: 'arm', bones: ['rupperarm', 'rforearm', 'rhand'] } };
const PHASES = ['approach', 'align', 'contact', 'action', 'hold', 'release', 'done'];
const SCENARIOS = ['rig.drop', 'rig.perturb', 'balance.push', 'locomotion.input', 'interaction.cancel-all'];
const CHAINS_HAND = ['lhand', 'rhand', 'lfoot', 'rfoot'];
const MAX_LIVE = 2 * 1024 * 1024;
const KEEP_HISTORY = 100;
const EMPTY_CONFIG = () => ({ version: 1, flags: {}, rig: { joints: {}, profiles: {} } });

/* ---------- núcleo ---------- */
function createCharacterCore(opts) {
  const root = path.resolve(opts.root), gameRoot = path.resolve(opts.gameRoot || opts.root);
  const dataDir = path.join(root, 'data'), configFile = path.join(dataDir, 'character-config.json');
  const backupDir = path.join(dataDir, '.backup', 'character'), historyFile = path.join(backupDir, 'history.json');
  const traceProvider = opts.trace || (() => globalThis.CharTrace || (globalThis.window && globalThis.window.CharTrace) || null);
  const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
  const writeAtomic = (f, data) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n'); fs.renameSync(tmp, f); };

  /* módulos do jogo, sob demanda (sem THREE: tudo que é usado aqui é núcleo puro) */
  const modCache = {};
  function game(name) {
    if (name in modCache) return modCache[name];
    const files = { PhysRig: ['js/entities/phys-rig.js', 'PhysRig'], Balance: ['js/entities/balance.js', 'Balance'], FootIK: ['js/entities/foot-ik.js', 'NeonIK'], Interactions: ['js/gameplay/interactions.js', null], Locomotion: ['js/gameplay/locomotion.js', null] };
    const [rel, key] = files[name] || fail('invalid', 'módulo desconhecido: ' + name);
    let value = null, error = null;
    try { const m = require(path.join(gameRoot, rel)); value = key ? m[key] : m; } catch (e) { error = e.message; }
    modCache[name] = value; if (!value) modCache[name + '.error'] = error; return value;
  }
  const need = name => game(name) || fail('unavailable', 'módulo do jogo indisponível: ' + name + ' (' + modCache[name + '.error'] + ')');

  /* configuração persistida + histórico */
  function readConfig() {
    let c; try { c = readJson(configFile); } catch (e) { if (e.code !== 'ENOENT') fail('invalid', 'data/character-config.json inválido: ' + e.message); c = null; }
    const base = EMPTY_CONFIG(); if (!c) return base;
    return { version: 1, flags: isObj(c.flags) ? c.flags : {}, rig: { joints: (c.rig && c.rig.joints) || {}, profiles: (c.rig && c.rig.profiles) || {} } };
  }
  const configRevision = cfg => revisionOf(cfg);
  function readHistory() {
    try { const h = readJson(historyFile); if (h && Array.isArray(h.undo) && Array.isArray(h.redo)) return h; } catch (e) { if (e.code !== 'ENOENT') { try { fs.renameSync(historyFile, historyFile.replace(/\.json$/, '-corrompido-' + Date.now() + '.json')); } catch (e2) { /* segue */ } } }
    return { undo: [], redo: [] };
  }
  const effectiveFlags = cfg => Object.fromEntries(Object.entries(FLAGS).map(([k, d]) => [k, k in cfg.flags ? cfg.flags[k] : d.default]));

  /* caixa de correio ao vivo entre engine/agentes e a janela do jogo (mesmo padrão do vehicle-api): o jogo lê entradas novas e posta um snapshot */
  const live = { seq: 0, entries: [], snapshot: null, snapshotAt: 0, ik: {} };
  const pushLive = (kind, data) => { live.entries.push({ seq: ++live.seq, kind, data: clone(data) }); if (live.entries.length > 200) live.entries.shift(); return live.seq; };

  /* ---------- comandos ---------- */
  const commands = {};
  const def = (name, spec) => { commands[name] = { name, mutating: false, destructive: false, ...spec }; };
  const dryRunProps = { dryRun: T.bool({ description: 'só calcula e mostra o diff, não grava' }), confirm: T.bool({ description: 'obrigatório para aplicar comandos destrutivos (depois do preview)' }), expectedRevision: T.str({ description: 'revisão devolvida pela leitura/preview; conflito se a configuração mudou' }), reason: T.str({ maxLength: 200 }) };

  /* gravação: `plan(cfg)` altera uma CÓPIA da configuração e devolve { label, preview? }. Preview/dry-run, confirmação, conflito e histórico ficam aqui. */
  function commit(command, args, plan, destructive) {
    const before = readConfig(), rev = configRevision(before);
    if (args.expectedRevision !== undefined && args.expectedRevision !== rev) fail('conflict', 'a configuração mudou desde a leitura (revisão atual: ' + rev + '). Releia e tente de novo.', { revision: rev });
    const after = clone(before), info = plan(after) || {}, changes = diff(before, after), nextRevision = configRevision(after);
    const out = { command, dryRun: !!args.dryRun, changed: !!changes.length, destructive: !!destructive, label: info.label || command, diff: changes, revision: rev, nextRevision, ...(info.preview && { preview: info.preview }) };
    if (args.dryRun || !changes.length) return out;
    if (destructive && args.confirm !== true) fail('confirm', 'Alteração destrutiva: confira o preview (dryRun:true) e envie confirm:true.', { diff: changes, preview: info.preview });
    writeAtomic(configFile, after);
    const history = readHistory();
    history.undo.push({ id: history.undo.length ? history.undo[history.undo.length - 1].id + 1 : 1, command, label: out.label, reason: args.reason || null, before, after, at: new Date().toISOString() });
    history.undo.splice(0, history.undo.length - KEEP_HISTORY); history.redo = [];
    writeAtomic(historyFile, history);
    const seq = pushLive('config', { flags: effectiveFlags(after), rig: after.rig }), synced = syncTrace(effectiveFlags(after), out.label);
    return { ...out, applied: true, revision: nextRevision, previousRevision: rev, liveSeq: seq, ...(synced && { traceSynced: synced }) };
  }

  def('character.commands', {
    desc: 'Lista os comandos, schemas e o que cada um altera (contrato para o Studio e para agentes/MCP).',
    schema: T.obj({ command: T.str() }),
    run(a) { const list = tools().filter(t => !a.command || t.name === a.command); if (a.command && !list.length) fail('notfound', 'comando desconhecido: ' + a.command); return { commands: list, scenarios: SCENARIOS, flags: Object.keys(FLAGS), phases: PHASES }; }
  });

  def('character.inspect', {
    desc: 'Configuração, flags efetivas, disponibilidade dos módulos do jogo, dono do root, último erro e estado por tick (CharTrace/jogo ao vivo).',
    schema: T.obj({ section: T.str({ enum: ['all', 'flags', 'modules', 'live', 'trace', 'config'] }), entity: T.str({ pattern: '^[a-z0-9:_-]{1,40}$', description: 'entityId do CharTrace (player, npc:12...)' }) }),
    run(a) {
      const s = a.section || 'all', cfg = readConfig(), out = { revision: configRevision(cfg) };
      if (s === 'all' || s === 'flags') out.flags = Object.fromEntries(Object.entries(FLAGS).map(([k, d]) => [k, { value: k in cfg.flags ? cfg.flags[k] : d.default, default: d.default, overridden: k in cfg.flags, desc: d.desc, module: d.module, ...(d.safety && { safety: true }) }]));
      if (s === 'all' || s === 'modules') out.modules = Object.fromEntries(['PhysRig', 'Balance', 'FootIK', 'Interactions', 'Locomotion'].map(n => [n, { available: !!game(n), ...(modCache[n + '.error'] && { error: modCache[n + '.error'] }) }]));
      if (s === 'config') out.config = cfg;
      if (s === 'all' || s === 'live') { const fresh = live.snapshot && Date.now() - live.snapshotAt < 10000; out.live = { available: !!fresh, snapshot: fresh ? live.snapshot : null, seq: live.seq }; if (fresh) { const sn = live.snapshot; out.rootOwner = sn.rootOwner !== undefined ? sn.rootOwner : sn.owner; out.lastError = sn.lastError || null; } }
      if (s === 'all' || s === 'trace') { out.trace = traceStatus(); const tr = traceProvider(); if (tr && typeof tr.inspect === 'function') { try { const ins = tr.inspect(a.entity || 'player'); out.trace.entity = a.entity || 'player'; out.trace.runtime = ins.runtime; out.trace.last = ins.last; out.trace.entityViolations = ins.violations; if (ins.runtime && out.rootOwner === undefined) out.rootOwner = ins.runtime.rootOwner; } catch (e) { out.trace.error = e.message; } } }
      return out;
    }
  });

  /* CharTrace (P1, js/gameplay/char-trace.js) é OPCIONAL: só se globalThis/window.CharTrace existir (no jogo, no Studio embutido ou injetado por opts.trace).
     Contrato usado: stats() inspect(id) frames(id,n) flags() setFlag(n,v,{reason}) exportJSON/exportCSV({entityId,last}) clear() setRecording(b) freeze()/unfreeze()/stepOnce() violations().
     Cada chamada é detectada por nome: uma versão sem a função responde supported:false em vez de falhar. */
  const has = (tr, n) => tr && typeof tr[n] === 'function';
  function traceStatus() {
    const tr = traceProvider(); if (!tr) return { available: false, reason: 'CharTrace não está carregado neste processo (o jogo roda em outra janela: use o snapshot ao vivo, POST character-live).' };
    const out = { available: true, api: Object.keys(tr).filter(k => typeof tr[k] === 'function').slice(0, 60) };
    try { if (has(tr, 'stats')) out.stats = tr.stats(); if (has(tr, 'flags')) out.flags = tr.flags(); } catch (e) { out.error = e.message; }
    return out;
  }
  /* aplica as flags efetivas da configuração no CharTrace (o jogo consulta CharTrace.flag(nome)); só as que ele conhece e que mudaram */
  function syncTrace(flags, reason) {
    const tr = traceProvider(); if (!has(tr, 'flags') || !has(tr, 'setFlag')) return null;
    const cur = tr.flags(), changed = [];
    for (const [k, v] of Object.entries(flags)) if (k in cur && cur[k] !== v) { try { tr.setFlag(k, v, { reason: 'character-api: ' + (reason || 'config') }); changed.push(k); } catch (e) { /* flag desconhecida nesta versão */ } }
    return changed;
  }
  def('character.trace', {
    desc: 'Estado por tick via CharTrace (se existir) ou do último snapshot ao vivo: status, frames, violations, export, clear, start/stop (gravação), freeze/unfreeze/step.',
    schema: T.obj({ action: T.str({ enum: ['status', 'frames', 'violations', 'export', 'clear', 'start', 'stop', 'freeze', 'unfreeze', 'step'] }), entity: T.str({ pattern: '^[a-z0-9:_-]{1,40}$' }), last: T.int({ minimum: 1, maximum: 5000 }), format: T.str({ enum: ['json', 'csv'] }) }),
    run(a) {
      const action = a.action || 'status', tr = traceProvider();
      if (action === 'status') return { ...traceStatus(), live: live.snapshot ? { at: live.snapshotAt, keys: Object.keys(live.snapshot).slice(0, 30) } : null };
      if (!tr) { if (action === 'frames' && live.snapshot && Array.isArray(live.snapshot.frames)) return { available: true, source: 'live', frames: live.snapshot.frames.slice(-(a.last || 120)) }; return { available: false, action, reason: 'CharTrace indisponível' }; }
      const fn = { frames: 'frames', violations: 'violations', export: a.format === 'csv' ? 'exportCSV' : 'exportJSON', clear: 'clear', start: 'setRecording', stop: 'setRecording', freeze: 'freeze', unfreeze: 'unfreeze', step: 'stepOnce' }[action];
      if (!has(tr, fn)) return { available: true, supported: false, action, reason: 'esta versão do CharTrace não expõe ' + fn };
      let value; try {
        if (action === 'frames') value = tr.frames(a.entity, a.last || 120);
        else if (action === 'export') value = tr[fn]({ entityId: a.entity, last: a.last });
        else if (action === 'start' || action === 'stop') value = tr[fn](action === 'start');
        else value = tr[fn]();
      } catch (e) { fail('invalid', 'CharTrace.' + fn + ': ' + e.message); }
      return { available: true, source: 'CharTrace', action, fn, ...(value !== undefined && { value }) };
    }
  });

  def('character.setFeatureFlag', {
    desc: 'Liga/desliga um módulo (ambiente de teste), com registro no histórico e rollback (history.undo).',
    mutating: true, schema: T.obj({ flag: T.str({ enum: Object.keys(FLAGS) }), value: T.bool(), reset: T.bool({ description: 'volta ao padrão' }), ...dryRunProps }, { required: ['flag'] }),
    run(a) {
      if (a.value === undefined && !a.reset) fail('invalid', 'informe value ou reset:true');
      return commit('character.setFeatureFlag', a, cfg => planFlag(cfg, a));
    }
  });
  function planFlag(cfg, a) {
    {
      {
        const d = FLAGS[a.flag], was = a.flag in cfg.flags ? cfg.flags[a.flag] : d.default;
        if (a.reset) delete cfg.flags[a.flag]; else if (a.value === d.default) delete cfg.flags[a.flag]; else cfg.flags[a.flag] = a.value;
        const now = a.flag in cfg.flags ? cfg.flags[a.flag] : d.default;
        return { label: 'flag ' + a.flag + ': ' + was + ' -> ' + now, preview: { flag: a.flag, was, now, safety: !!d.safety, warning: d.safety && !now ? 'desliga a gravação do trace e a verificação P0 de dono único do root' : undefined } };
      }
    }
  }

  /* ---------- rig ---------- */
  const rigDefaults = () => { const P = need('PhysRig'); return { joints: Object.fromEntries(P.JOINT_DEFS.map(j => [j.n, jointView(j)])), profiles: clone(P.PROFILES) }; };
  const jointView = j => ({ region: j.region, str: j.str, ...(j.hinge ? { hinge: true, lo: j.lo, hi: j.hi } : { lim: clone(j.lim) }) });
  /* aplica a configuração (overrides) nos objetos reais do PhysRig e devolve a função de restauração: o jogo e a API enxergam as mesmas definições */
  function applyRigConfig(rigCfg) {
    const P = need('PhysRig'), saved = [];
    for (const [name, o] of Object.entries((rigCfg && rigCfg.joints) || {})) {
      const j = P.JOINT_DEFS.find(x => x.n === name); if (!j) continue; saved.push([j, clone(j)]);
      if (o.str !== undefined) j.str = o.str; if (o.lo !== undefined) j.lo = o.lo; if (o.hi !== undefined) j.hi = o.hi; if (o.lim) j.lim = { ...j.lim, ...clone(o.lim) };
    }
    for (const [pn, regs] of Object.entries((rigCfg && rigCfg.profiles) || {})) {
      const p = P.PROFILES[pn]; if (!p) continue; saved.push([p, clone(p)]);
      for (const [rg, v] of Object.entries(regs)) if (p[rg]) Object.assign(p[rg], v);
    }
    return () => { for (const [obj, snap] of saved.reverse()) { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, snap); } };
  }
  function rigValidate(a, rigCfg) {
    const P = need('PhysRig'), restore = applyRigConfig(rigCfg), issues = [], checks = [], H = a.height || 1.75, mass = a.mass || 75;
    const add = (id, ok, detail, severity) => { checks.push({ id, ok, detail }); if (!ok) issues.push({ id, severity: severity || 'error', detail }); };
    try {
      const sk = P.humanoid(H); let rig;
      try { rig = P.create(sk, { mass, scale: H / 1.75, profile: a.profile || 'default', ground: () => 0 }); } catch (e) { add('build', false, e.message); return { ok: false, checks, issues }; }
      add('build', true, rig.bodies.length + ' corpos, ' + rig.joints.length + ' juntas');
      add('mass', rig.bodies.every(b => b.mass > 0 && Number.isFinite(b.mass)) && Math.abs(rig.massTotal - mass) < 1e-6, 'massa total ' + num(rig.massTotal, 3) + ' kg (esperado ' + mass + '), todas as massas positivas');
      { const m = P.MASS_PCT, sum = m.pelvis + m.abdomen + m.chest + m.head + 2 * (m.upperarm + m.forearm + m.thigh + m.calf + m.foot); add('mass-table', Math.abs(sum - 100) < 1e-6, 'tabela de massa soma ' + num(sum, 3) + '%'); }
      add('inertia', rig.bodies.every(b => b.Il.every(Number.isFinite) && b.Il[0] + b.Il[4] + b.Il[8] > 0), 'inércia local finita e positiva em todos os corpos');
      let anchor = 0; for (const j of rig.joints) { const m = P.math, e = m.vlen(m.vsub(m.vadd(j.b.p, m.qrot(j.b.q, j.rB)), m.vadd(j.a.p, m.qrot(j.a.q, j.rA)))); anchor = Math.max(anchor, e); }
      add('joint-frames', anchor < 1e-6, 'âncoras de junta coincidem na pose de referência (erro ' + num(anchor * 1000, 4) + ' mm)');
      const lims = [];
      for (const j of rig.joints) {
        if (j.hinge) { if (!(j.lo < j.hi)) lims.push(j.name + ': lo >= hi'); if (!(j.lo <= 0.05 && j.hi >= -0.05)) lims.push(j.name + ': pose de repouso fora da dobradiça'); }
        else { const L = j.lim; if (!(L.x[0] < L.x[1] && L.y[0] < L.y[1] && L.tw[0] < L.tw[1])) lims.push(j.name + ': faixa invertida'); if (!(L.x[0] <= 0 && L.x[1] >= 0 && L.y[0] <= 0 && L.y[1] >= 0 && L.tw[0] <= 0 && L.tw[1] >= 0)) lims.push(j.name + ': pose de repouso fora do cone'); }
        const ang = rig.jointAngles(j); if (j.hinge) { if (ang.flex < j.lo - 1e-6 || ang.flex > j.hi + 1e-6) lims.push(j.name + ': ângulo de repouso fora dos limites'); } else { const L = j.lim, lx = ang.sx >= 0 ? L.x[1] : -L.x[0], ly = ang.sy >= 0 ? L.y[1] : -L.y[0]; if (Math.hypot(ang.sx / lx, ang.sy / ly) > 1 + 1e-6 || ang.twist < L.tw[0] - 1e-6 || ang.twist > L.tw[1] + 1e-6) lims.push(j.name + ': ângulo de repouso fora dos limites'); }
      }
      add('limits', !lims.length, lims.length ? lims.join('; ') : 'limites coerentes e ângulos de repouso dentro deles');
      const prof = rig.profile, missing = ['spine', 'head', 'arms', 'legs'].filter(r => !prof[r] || !(prof[r].freq > 0) || !(prof[r].max > 0) || !(prof[r].zeta >= 0));
      add('motor', !missing.length && prof.support && prof.support.maxForce > 0, missing.length ? 'região sem ganho válido: ' + missing.join(',') : 'ganhos (freq/zeta/torque máx) válidos por região');
      /* assentamento: 1,5 s em pé (active + support) seguindo a pose de referência; sem NaN/Inf, sem penetração, sem explosão, pose mantida */
      rig.setTargetPose(P.clonePose(sk.bones), 1 / 60); rig.setTargetPose(P.clonePose(sk.bones), 1 / 60); rig.setMode('active'); rig.setSupport(1);
      let finite = true, vmax = 0, pen = 0;
      for (let i = 0; i < 180; i++) { rig.step(1 / 120); for (const b of rig.bodies) for (const k of ['p', 'v', 'w', 'q']) for (const x of b[k]) if (!Number.isFinite(x)) finite = false; for (const b of rig.bodies) vmax = Math.max(vmax, P.math.vlen(b.v)); pen = Math.max(pen, rig.state.penetration || 0); }
      add('settle-finite', finite, finite ? 'sem NaN/Inf após 180 passos' : 'NaN/Inf na simulação');
      add('settle-stable', vmax < 2 && pen < 0.02, 'vmax ' + num(vmax, 2) + ' m/s, penetração máx ' + num(pen * 100, 2) + ' cm');
      let maxStretch = 0; for (const j of rig.joints) { const m = P.math, e = m.vlen(m.vsub(m.vadd(j.b.p, m.qrot(j.b.q, j.rB)), m.vadd(j.a.p, m.qrot(j.a.q, j.rA)))); maxStretch = Math.max(maxStretch, e); }
      add('stretch', maxStretch < 0.01 * H, 'alongamento máx de junta ' + num(maxStretch * 100, 3) + ' cm (<= 1% da altura)');
      add('self-collision', true, 'sem colisão entre corpos do mesmo rig (limitação documentada, ver P5)', 'info');
    } finally { restore(); }
    return { ok: !issues.some(i => i.severity === 'error'), height: H, mass, profile: a.profile || 'default', checks, issues };
  }
  def('rig.validate', {
    desc: 'Valida o rig físico real (PhysRig): massas, inércia, joint frames, limites, motor neutro, ganhos e assentamento sem NaN/explosão. Com `useConfig` aplica data/character-config.json.',
    schema: T.obj({ height: T.numb({ minimum: 0.5, maximum: 3 }), mass: T.numb({ minimum: 10, maximum: 300 }), profile: T.str({ enum: ['default', 'strong', 'weak', 'stunned', 'limp'] }), useConfig: T.bool() }),
    run(a) { return rigValidate(a, a.useConfig === false ? null : readConfig().rig); }
  });

  const jointPatch = T.obj({ str: T.numb({ minimum: 0.05, maximum: 3 }), lo: T.numb({ minimum: -3.2, maximum: 3.2 }), hi: T.numb({ minimum: -3.2, maximum: 3.2 }),
    lim: T.obj({ x: T.arr(T.numb({ minimum: -3.2, maximum: 3.2 }), { minItems: 2, maxItems: 2 }), y: T.arr(T.numb({ minimum: -3.2, maximum: 3.2 }), { minItems: 2, maxItems: 2 }), tw: T.arr(T.numb({ minimum: -3.2, maximum: 3.2 }), { minItems: 2, maxItems: 2 }) }) });
  def('rig.configureJoint', {
    desc: 'Altera limites/ganho de uma junta (ou ganhos de uma região de um perfil). Destrutivo: preview com rig.validate aplicado, depois confirm:true. Persiste em data/character-config.json (overrides); o jogo lê via loader de P5.',
    mutating: true, destructive: true,
    schema: T.obj({ joint: T.str({ enum: ['abdomen', 'chest', 'neck', 'lshoulder', 'lelbow', 'lhip', 'lknee', 'lankle', 'rshoulder', 'relbow', 'rhip', 'rknee', 'rankle'] }), patch: jointPatch,
      profile: T.str({ enum: ['default', 'strong', 'weak', 'stunned', 'limp'] }), region: T.str({ enum: ['spine', 'head', 'arms', 'legs', 'support'] }), gains: T.obj({ freq: T.numb({ minimum: 0.5, maximum: 40 }), zeta: T.numb({ minimum: 0, maximum: 4 }), max: T.numb({ minimum: 0, maximum: 2000 }), maxForce: T.numb({ minimum: 0, maximum: 20000 }), maxTorque: T.numb({ minimum: 0, maximum: 5000 }) }),
      reset: T.bool({ description: 'remove o override' }), ...dryRunProps }),
    run(a) { return commit('rig.configureJoint', a, cfg => planJoint(cfg, a), true); }
  });
  function planJoint(cfg, a) {
    const byJoint = a.joint !== undefined, byProfile = a.profile !== undefined;
    if (byJoint === byProfile) fail('invalid', 'use joint+patch (junta) OU profile+region+gains (ganhos de região)');
    if (byJoint && !a.patch && !a.reset) fail('invalid', 'informe patch ou reset:true');
    if (byProfile && (!a.region || (!a.gains && !a.reset))) fail('invalid', 'profile exige region e gains (ou reset:true)');
    {
      {
        const defs = rigDefaults(); let label, jb;
        if (byJoint) {
          const base = defs.joints[a.joint]; jb = base;
          if (a.reset) delete cfg.rig.joints[a.joint];
          else {
            const p = clone(a.patch), hinge = !!base.hinge;
            if (hinge && p.lim) fail('invalid', a.joint + ' é dobradiça: use lo/hi, não lim'); if (!hinge && (p.lo !== undefined || p.hi !== undefined)) fail('invalid', a.joint + ' é cone/twist: use lim, não lo/hi');
            const next = { ...(cfg.rig.joints[a.joint] || {}), ...p }; if (p.lim) next.lim = { ...((cfg.rig.joints[a.joint] || {}).lim || {}), ...p.lim };
            for (const k of Object.keys(next)) if (stable(next[k]) === stable(k === 'lim' ? base.lim : base[k]) && k !== 'lim') delete next[k];
            if (next.lim && stable({ ...base.lim, ...next.lim }) === stable(base.lim)) delete next.lim;
            if (Object.keys(next).length) cfg.rig.joints[a.joint] = next; else delete cfg.rig.joints[a.joint];
          }
          label = 'junta ' + a.joint + (a.reset ? ' (padrão)' : ': ' + Object.keys(a.patch).join(','));
        } else {
          const base = defs.profiles[a.profile][a.region], slot = (cfg.rig.profiles[a.profile] = cfg.rig.profiles[a.profile] || {});
          if (a.reset) delete slot[a.region]; else { const next = { ...(slot[a.region] || {}), ...a.gains }; for (const k of Object.keys(next)) if (!(k in base)) fail('invalid', 'região ' + a.region + ' não tem o ganho "' + k + '"'); slot[a.region] = next; }
          if (!Object.keys(slot).length) delete cfg.rig.profiles[a.profile]; label = 'perfil ' + a.profile + '/' + a.region + (a.reset ? ' (padrão)' : '');
        }
        const chk = rigValidate({ profile: byProfile ? a.profile : undefined }, cfg.rig);
        return { label, preview: { target: byJoint ? a.joint : a.profile + '/' + a.region, defaults: byJoint ? jb : defs.profiles[a.profile][a.region], validation: { ok: chk.ok, issues: chk.issues, failed: chk.checks.filter(c => !c.ok).map(c => c.id) } } };
      }
    }
  }

  /* ---------- IK ---------- */
  const rot = (yaw, v) => { const c = Math.cos(yaw), s = Math.sin(yaw); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
  const toWorld = (cw, v) => { const r = rot(cw.yaw || 0, v); return [r[0] + cw.pos[0], r[1] + cw.pos[1], r[2] + cw.pos[2]]; };           // worldTarget = characterWorld * local
  const toModel = (cw, w) => rot(-(cw.yaw || 0), [w[0] - cw.pos[0], w[1] - cw.pos[1], w[2] - cw.pos[2]]);                                  // boneTargetInModel = inverse(characterWorld) * worldTarget
  function solveChain(chain, target, hint) {
    const IK = need('FootIK'), P = need('PhysRig'), sk = P.humanoid(1.75), c = IK_CHAINS[chain], b = c.bones.map(n => sk.bones[n].p);
    const L1 = Math.hypot(...b[0].map((x, i) => x - b[1][i])), L2 = Math.hypot(...b[1].map((x, i) => x - b[2][i])), eps = 0.02;
    const dir = c.kind === 'leg' ? [0, 0, 1] : [0, 0, -1];                                      // joelho dobra para frente, cotovelo para trás (espaço do modelo, +Z = frente)
    const r = IK.twoBone(b[0], b[1], b[2], target, hint || dir, { L1, L2 });
    const dMid = Math.hypot(...r.mid.map((x, i) => x - b[0][i])), dTip = Math.hypot(...r.tip.map((x, i) => x - r.mid[i]));
    const bend = r.mid[2] - (b[0][2] + r.tip[2]) / 2, dist = Math.hypot(...target.map((x, i) => x - b[0][i]));
    return { chain, bones: c.bones, root: b[0], L1: num(L1), L2: num(L2), range: [num(Math.abs(L1 - L2) + eps), num(L1 + L2 - eps)], distance: num(dist), reachable: dist >= Math.abs(L1 - L2) + eps - 1e-9 && dist <= L1 + L2 - eps + 1e-9,
      mid: r.mid.map(x => num(x)), tip: r.tip.map(x => num(x)), reach: num(r.reach), clamped: r.clamped, error: num(r.err, 5), lengthError: num(Math.max(Math.abs(dMid - L1), Math.abs(dTip - L2)), 6), kneeFlip: c.kind === 'leg' ? bend < -1e-6 : bend > 1e-6 };
  }
  const ikSpace = a => { const cw = a.characterWorld || { pos: [0, 0, 0], yaw: 0 }; return { cw, world: a.space === 'model' ? toWorld(cw, a.pos) : a.pos, model: a.space === 'model' ? a.pos : toModel(cw, a.pos) }; };
  const ikProps = { chain: T.str({ enum: Object.keys(IK_CHAINS) }) };
  def('ik.inspect', {
    desc: 'Cadeias de IK de dois ossos (pernas/braços): comprimentos, faixa alcançável [|L1-L2|+eps, L1+L2-eps], alvos de teste ativos e erro/clamp/joelho invertido (NeonIK.twoBone real).',
    schema: T.obj({ ...ikProps }),
    run(a) {
      const chains = Object.keys(IK_CHAINS).filter(c => !a.chain || c === a.chain), out = [];
      for (const c of chains) { const t = live.ik[c]; const rest = need('PhysRig').humanoid(1.75).bones[IK_CHAINS[c].bones[2]].p; out.push({ ...solveChain(c, t ? t.model : rest, t && t.hint), target: t ? { world: t.world, model: t.model, weight: t.weight, space: t.space } : null, rest: !t }); }
      return { chains: out, targets: Object.keys(live.ik).length, spaces: 'boneTargetInModel = inverse(characterWorld) * worldTarget; yaw em torno de +Y (x\' = x cos + z sin)' };
    }
  });
  def('ik.setTarget', {
    desc: 'Define (ou limpa) um alvo de teste de IK; resolve com NeonIK.twoBone e informa alcance/erro. Alvo de teste (memória + ao vivo), não persiste; dryRun só calcula.',
    schema: T.obj({ ...ikProps, pos: T.vec3(), space: T.str({ enum: ['world', 'model'] }), characterWorld: T.obj({ pos: T.vec3(), yaw: T.numb() }, { required: ['pos'] }), hint: T.vec3(), weight: T.numb({ minimum: 0, maximum: 1 }), clear: T.bool(), dryRun: T.bool() }, { required: ['chain'] }),
    run(a) {
      if (a.clear) { const had = !!live.ik[a.chain]; if (!a.dryRun) { delete live.ik[a.chain]; pushLive('ik', { chain: a.chain, clear: true }); } return { chain: a.chain, cleared: had, dryRun: !!a.dryRun }; }
      if (!a.pos) fail('invalid', 'informe pos (ou clear:true)');
      const sp = ikSpace({ ...a, space: a.space || 'world' }), res = solveChain(a.chain, sp.model, a.hint);
      const entry = { world: sp.world.map(x => num(x)), model: sp.model.map(x => num(x)), hint: a.hint || null, weight: a.weight === undefined ? 1 : a.weight, space: a.space || 'world' };
      if (!a.dryRun) { live.ik[a.chain] = entry; pushLive('ik', { chain: a.chain, ...entry }); }
      return { dryRun: !!a.dryRun, applied: !a.dryRun, target: entry, solve: res, ok: res.reachable && !res.kneeFlip && res.lengthError < 1e-4, ...(!res.reachable && { warning: 'alvo fora do alcance: o IK limita (clamp) e a interação deve liberar/abortar' }) };
    }
  });

  /* ---------- interações ---------- */
  function templates() { try { return readJson(path.join(root, 'data', 'interactions.json')); } catch (e) { return fail('notfound', 'data/interactions.json não encontrado/ inválido: ' + e.message); } }
  function profileIssues(tpl, name) {
    const out = [], P = n => out.push({ id: n[0], severity: n[2] || 'error', detail: n[1] });
    if (!tpl.slots || !tpl.slots.length) P(['slots', name + ': sem slots']);
    const frames = new Set(['root', ...Object.keys(tpl.frames || {})]);
    for (const s of tpl.slots || []) {
      const id = name + '/' + s.id;
      if (!s.id || !s.anim) P(['slot', id + ': id/anim ausentes']);
      if (!s.approach || !Array.isArray(s.approach.pos) || s.approach.pos.length !== 3) P(['approach', id + ': aproximação sem pos[3]']);
      if (!s.warp || !(s.warp.maxDist > 0)) P(['warp', id + ': warp ilimitado (defina maxDist/maxAngleDeg)']);
      if (!s.contacts || !s.contacts.length) P(['contacts', id + ': sem contatos', 'warning']);
      for (const c of s.contacts || []) { if (!frames.has(c.frame || 'root')) P(['frame', id + ': contato usa quadro inexistente "' + c.frame + '"']); if (!CHAINS_HAND.includes(c.chain)) P(['chain', id + ': cadeia desconhecida "' + c.chain + '"']); if (!Array.isArray(c.local) || c.local.length !== 3 || !c.local.every(Number.isFinite)) P(['contact-local', id + ': contato sem local[3]']); }
      if (s.look && !frames.has(s.look.frame || 'root')) P(['look', id + ': olhar usa quadro inexistente']);
      for (const k of Object.keys(s.timing || {})) if (!(s.timing[k] >= 0)) P(['timing', id + ': tempo inválido em ' + k]);
    }
    return out;
  }
  /* altura de colocação padrão (como o pátio de exemplo do jogo): a caixa fica sobre o piso, os demais objetos no chão; sobrescreva com pos */
const PLACE_Y = { crate: 0.25 };
function buildObject(I, tpls, template, state, pos) {
    const tpl = tpls.templates && tpls.templates[template]; if (!tpl) fail('notfound', 'template desconhecido: ' + template + ' (existentes: ' + Object.keys(tpls.templates || {}).join(', ') + ')');
    I.reset(); const o = I.addObject(I.fromTemplate(tpl, { id: 'api:' + template, pos: pos || [0, PLACE_Y[tpl.type] || PLACE_Y[template] || 0, 0], yawDeg: 0, type: tpl.type })); if (state) Object.assign(o.state, state); return { tpl, obj: o };
  }
  const envOf = (blocked) => ({ ground: () => 0, blocked: (x, z, r) => (blocked || []).some(b => x + r > b.x0 && x - r < b.x1 && z + r > b.z0 && z - r < b.z1) });
  const pos3 = T.vec3({ description: 'posição do objeto (padrão: origem, caixa a 0,25 m)' });
const boxes = T.arr(T.obj({ x0: T.numb(), x1: T.numb(), z0: T.numb(), z1: T.numb() }, { required: ['x0', 'x1', 'z0', 'z1'] }), { maxItems: 32 });
  const actorProp = T.obj({ x: T.numb(), y: T.numb(), z: T.numb(), h: T.numb() });
  def('interaction.validate', {
    desc: 'Valida um perfil de interação (data/interactions.json) — quadros, contatos locais, warp limitado — e o testa com Interactions.validate (alcance, estado, ocupado, bloqueado) a partir da aproximação ou de um ator dado.',
    schema: T.obj({ template: T.str(), slot: T.str(), pos: pos3, actor: actorProp, blocked: boxes, state: T.obj({}, { additionalProperties: true }) }),
    run(a) {
      const I = need('Interactions'), tpls = templates(), names = a.template ? [a.template] : Object.keys(tpls.templates || {}), results = [];
      for (const name of names) {
        const { tpl, obj } = buildObject(I, tpls, name, a.state, a.pos), issues = profileIssues(tpl, name), slots = [];
        for (const s of obj.slots.filter(x => !a.slot || x.id === a.slot)) {
          const A = obj.approachOf(s), actor = a.actor ? { y: 0, ...a.actor } : { x: A.x, y: 0, z: A.z, h: A.h }, v = I.validate(actor, obj, s, envOf(a.blocked));
          slots.push({ slot: s.id, ok: v.ok, reason: v.reason, worstReach: num(v.worstReach), armReach: num(I.armReach(actor)), walk: v.walk, dist: num(v.dist) });
        }
        if (a.slot && !slots.length) fail('notfound', 'slot desconhecido: ' + name + '/' + a.slot);
        results.push({ template: name, profileOk: !issues.some(i => i.severity === 'error'), issues, slots });
      }
      I.reset(); return { ok: results.every(r => r.profileOk && r.slots.every(s => s.ok)), results };
    }
  });
  /* roda uma sessão real em passo fixo; cancelAt = fase em que cancela. Devolve linha do tempo e relatório de limpeza (nada órfão) */
  function runSession(a) {
    const I = need('Interactions'), tpls = templates(), { obj } = buildObject(I, tpls, a.template, a.state, a.pos);
    const slot = obj.slots.find(s => s.id === (a.slot || (obj.slots[0] && obj.slots[0].id))) || fail('notfound', 'slot desconhecido: ' + a.template + '/' + a.slot);
    const A = obj.approachOf(slot), actor = a.actor ? { y: 0, ...a.actor } : { x: A.x, y: 0, z: A.z, h: A.h }, env = envOf(a.blocked), dt = 1 / (a.hz || 60), tmax = a.tmax || 12;
    const r = I.startSession(actor, obj, slot, env, {}); if (!r.ok) { I.reset(); return { template: a.template, slot: slot.id, started: false, reason: r.reason, cleanup: { clean: true } }; }
    const s = r.session, timeline = [], contactsSeen = { on: 0, off: 0 }; s.on(ev => { if (ev.type === 'phase') timeline.push({ t: num(tTotal, 3), from: ev.from, to: ev.to }); else if (ev.type === 'contact') contactsSeen[ev.on ? 'on' : 'off']++; });
    let tTotal = 0, cancelled = false, tick = 0;
    for (; tTotal < tmax && !s.done; tTotal += dt, tick++) {
      if (a.cancelAt && !cancelled && s.phase === a.cancelAt && (a.cancelDelay === undefined || s.t >= a.cancelDelay)) { cancelled = true; s.cancel(a.reason || 'api', { hard: !!a.hard }); if (s.done) break; }
      if (s.phase === 'hold' && s.t >= (a.holdFor === undefined ? 0.5 : a.holdFor) && a.cancelAt !== 'hold') s.request('release');      // sentado/carregando: sai sozinho depois de holdFor s
      I.step(dt);
    }
    for (let i = 0; i < 4 && !s.done; i++) I.step(dt);     // folga para a animação de saída (cancelamento suave) terminar
    const orphan = { sessions: I.registry.sessions.size, occupied: Object.keys(obj.occupant).filter(k => obj.occupant[k]), lock: !!obj.lock, activeContacts: s.contacts.filter(c => c.active).length, residualWeight: s.contacts.filter(c => c.w > 0.01).length, holder: !!(obj.dyn && obj.dyn.holder) };
    const cleanSoft = s.done && orphan.sessions === 0 && !orphan.occupied.length && !orphan.lock && !orphan.holder;
    const out = { template: a.template, slot: slot.id, started: true, cancelAt: a.cancelAt || null, cancelApplied: cancelled, ...(a.cancelAt && !cancelled && { skipped: 'a sessão não passou pela fase ' + a.cancelAt }), hard: !!a.hard, done: s.done, result: s.result, reason: s.reason, duration: num(tTotal, 3), ticks: tick, timeline, contacts: contactsSeen,
      cleanup: { clean: cleanSoft && orphan.activeContacts === 0 && (!(a.hard && cancelled) || orphan.residualWeight === 0), ...orphan } };
    I.reset(); return out;
  }
  const runProps = { template: T.str(), slot: T.str(), pos: pos3, actor: actorProp, blocked: boxes, state: T.obj({}, { additionalProperties: true }), hz: T.int({ minimum: 20, maximum: 240 }), tmax: T.numb({ minimum: 0.5, maximum: 60 }), holdFor: T.numb({ minimum: 0, maximum: 30, description: 'tempo em hold (sentado/carregando) antes de pedir a saída' }) };
  def('interaction.run', {
    desc: 'Executa uma interação inteira (Interactions.startSession real, passo fixo) e devolve fases, contatos, erro de alcance e relatório de cleanup (0 slots/locks/contatos órfãos).',
    schema: T.obj(runProps, { required: ['template'] }), run: runSession
  });
  def('interaction.cancel', {
    desc: 'Cancela a interação na fase indicada (soft ou hard) e confere o cleanup idempotente: slot liberado, lock solto, contatos desligados.',
    schema: T.obj({ ...runProps, cancelAt: T.str({ enum: PHASES.slice(0, 6) }), hard: T.bool(), cancelDelay: T.numb({ minimum: 0 }), reason: T.str() }, { required: ['template', 'cancelAt'] }),
    run: runSession
  });

  /* ---------- cenários reprodutíveis (seed + hz) ---------- */
  const runs = new Map(); let runSeq = 0;
  const store = r => { r.id = 'run' + (++runSeq); runs.set(r.id, r); if (runs.size > 20) runs.delete(runs.keys().next().value); return r; };
  function scRigDrop(a, hz, perturb) {
    const P = need('PhysRig'), rand = rnd(a.seed === undefined ? 1 : a.seed), sk = P.humanoid(1.75), rig = P.create(sk, { ground: () => 0, profile: a.profile || 'default' }), rows = [];
    const base = P.clonePose(sk.bones); rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60); rig.translate([0, a.height === undefined ? 1.0 : a.height, 0]);
    if (perturb) { rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 }); rig.setTargetPose(base, 1 / hz); } else rig.setMode('passive');
    const secs = a.seconds || 2.5, n = Math.round(secs * hz), m = rig.massTotal; let nan = 0, vmax = 0, pen = 0, e0 = null, emax = 0;
    const dirs = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
    for (let i = 0; i < n; i++) {
      const t = i / hz; if (perturb && i === Math.round(0.3 * hz)) { const d = dirs[Math.floor(rand() * 4)], dv = a.dv || 1.2; rig.applyImpulse('chest', [d[0] * dv * m, 0, d[2] * dv * m], rig.body('chest').p); }
      if (perturb) rig.setTargetPose(base, 1 / hz);
      rig.step(1 / hz);
      for (const b of rig.bodies) { for (const k of ['p', 'v', 'w', 'q']) for (const x of b[k]) if (!Number.isFinite(x)) nan++; vmax = Math.max(vmax, P.math.vlen(b.v)); }
      pen = Math.max(pen, rig.state.penetration || 0); const en = rig.energy(); if (e0 === null) e0 = en; emax = Math.max(emax, en);
      if (i % Math.max(1, Math.round(hz / 20)) === 0) { const c = rig.com(), pl = rig.body('pelvis').p; rows.push({ t: num(t, 3), pelvisX: num(pl[0], 4), pelvisY: num(pl[1], 4), pelvisZ: num(pl[2], 4), comY: num(c.p[1], 4), energy: num(en, 2), vmax: num(vmax, 3) }); }
    }
    const pl = rig.body('pelvis').p;
    return { metrics: { nan, vmax: num(vmax, 3), penetrationCm: num(pen * 100, 3), energyGain: num(e0 ? Math.max(0, emax - e0) / Math.abs(e0 || 1) : 0, 4), asleep: !!rig.state.asleep, finalPelvis: pl.map(x => num(x, 4)) }, rows };
  }
  function scBalancePush(a, hz) {
    const P = need('PhysRig'), B = need('Balance'), sk = P.humanoid(1.75), flat = () => 0, rig = P.create(sk, { ground: flat }), base = P.clonePose(sk.bones);
    rig.setTargetPose(base, 1 / 60); rig.setTargetPose(base, 1 / 60); const bc = B.attach(rig, sk, { ground: flat, groundY: 0 }), c0 = bc.ctl.c.slice(), log = [], dir = a.dir || [0, 1], dvv = a.dv === undefined ? 1.0 : a.dv;
    const place = () => { const p = P.clonePose(base), dx = bc.ctl.c[0] - c0[0], dz = bc.ctl.c[1] - c0[1]; for (const n in p) { p[n].p[0] += dx; p[n].p[2] += dz; } return p; };
    let t = 0, minMargin = Infinity; const rows = [], warm = Math.round(0.4 * hz);
    for (let i = 0; i < warm; i++) { bc.frame(1 / hz, place()); bc.events.length = 0; }
    const dl = Math.hypot(dir[0], dir[1]) || 1; bc.hit([dir[0] / dl * dvv * rig.massTotal, 0, dir[1] / dl * dvv * rig.massTotal], [0, 1.3, 0], 'chest');
    const n = Math.round((a.seconds || 4) * hz);
    for (let i = 0; i < n; i++) {
      bc.frame(1 / hz, place()); t += 1 / hz; for (const e of bc.events) log.push({ at: num(t, 3), type: e.type, ...(e.state && { state: e.state }) }); bc.events.length = 0;
      const st = bc.ctl.stability ? bc.ctl.stability() : null; if (st) minMargin = Math.min(minMargin, st.margin);
      if (i % Math.max(1, Math.round(hz / 20)) === 0) rows.push({ t: num(t, 3), state: bc.state(), cx: num(bc.ctl.c[0] - c0[0], 4), cz: num(bc.ctl.c[1] - c0[1], 4), margin: st ? num(st.margin, 4) : null });
    }
    const final = bc.state(), steps = log.filter(e => e.type === 'step').length;
    return { metrics: { dv: dvv, finalState: final, fell: log.some(e => e.type === 'fall' || e.state === 'fall') || final === 'ground' || final === 'recover', steps, minMargin: num(minMargin, 4), events: log.length }, rows, events: log.slice(0, 60) };
  }
  function scLocomotion(a, hz) {
    const L = need('Locomotion'), st = L.create(), I = { l: 1, mag: 1, dx: 0, dz: 1, heading: 0 }, c = { sp: a.speed || 4.5, camA: 0 }, h = 1 / hz;
    let x = 0, z = 0, first = null, tk = 0; const rows = [], hold = a.hold === undefined ? 1.2 : a.hold, total = hold + 1.2;
    for (let t = 0; t < total - 1e-9; t += h, tk++) {
      if (t >= hold - 1e-9) { I.l = 0; I.mag = 0; I.dx = I.dz = 0; }
      L.step(st, I, h, c); x += st.dX; z += st.dZ; if (first === null && Math.hypot(st.dX, st.dZ) > 1e-6) first = tk + 1;
      if (tk % Math.max(1, Math.round(hz / 20)) === 0) rows.push({ t: num(t, 3), z: num(z, 4), x: num(x, 4), mv: num(st.mv, 4) });
    }
    const physTick = 1 / 120;
    return { metrics: { firstMoveTick: first, firstMoveMs: first === null ? null : num(first * h * 1000, 2), inputToMoveTicks120: first === null ? null : num(first * h / physTick, 2), distance: num(z, 4), lateral: num(x, 4), finalSpeed: num(st.mv, 4) }, rows };
  }
  function scInteractionCancelAll(a) {
    const I = need('Interactions'), tpls = templates(), rows = []; let bad = 0, total = 0, applied = 0, skipped = 0;
    for (const name of Object.keys(tpls.templates || {})) {
      const probe = buildObject(I, tpls, name); I.reset();
      for (const slot of probe.obj.slots) for (const ph of PHASES.slice(0, 6)) for (const hard of [false, true]) {
        const r = runSession({ template: name, slot: slot.id, cancelAt: ph, hard, hz: a.hz || 60, tmax: 12 }); total++; if (r.cancelApplied) applied++; else if (r.skipped) skipped++;
        if (r.started && !r.cleanup.clean) { bad++; rows.push({ template: name, slot: slot.id, cancelAt: ph, hard, cleanup: r.cleanup }); }
      }
    }
    return { metrics: { cases: total, applied, skipped, orphaned: bad }, rows };
  }
  def('scenario.run', {
    desc: 'Executa um cenário reprodutível (seed + hz) sobre os sistemas reais: rig.drop, rig.perturb, balance.push, locomotion.input, interaction.cancel-all. Compara 30/60/120 Hz com invariance:true.',
    schema: T.obj({ scenario: T.str({ enum: SCENARIOS }), seed: T.int({ minimum: 0, maximum: 4294967295 }), hz: T.int({ minimum: 20, maximum: 240 }), invariance: T.bool(), seconds: T.numb({ minimum: 0.2, maximum: 20 }), height: T.numb({ minimum: 0, maximum: 5 }),
      dv: T.numb({ minimum: 0, maximum: 8 }), dir: T.arr(T.numb(), { minItems: 2, maxItems: 2 }), speed: T.numb({ minimum: 0.5, maximum: 12 }), hold: T.numb({ minimum: 0.1, maximum: 10 }), profile: T.str({ enum: ['default', 'strong', 'weak', 'stunned', 'limp'] }) }, { required: ['scenario'] }),
    run(a) {
      const fn = { 'rig.drop': (x, hz) => scRigDrop(x, hz, false), 'rig.perturb': (x, hz) => scRigDrop(x, hz, true), 'balance.push': scBalancePush, 'locomotion.input': scLocomotion, 'interaction.cancel-all': scInteractionCancelAll }[a.scenario];
      const hz = a.hz || 120, t0 = process.hrtime.bigint(), main = fn(a, hz), ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const res = store({ scenario: a.scenario, seed: a.seed === undefined ? 1 : a.seed, hz, params: clone(a), cpuMs: num(ms, 2), ...main });
      if (a.invariance && a.scenario !== 'interaction.cancel-all') {
        const rates = [30, 60, 120], per = rates.map(r => ({ hz: r, ...fn(a, r) }));
        const keys = Object.keys(per[0].metrics).filter(k => typeof per[0].metrics[k] === 'number'), spread = {};
        for (const k of keys) { const v = per.map(p => p.metrics[k]); spread[k] = num(Math.max(...v) - Math.min(...v), 4); }
        res.invariance = { rates, spread, metrics: per.map(p => ({ hz: p.hz, ...p.metrics })) };
      }
      return { id: res.id, scenario: res.scenario, seed: res.seed, hz, cpuMs: res.cpuMs, metrics: res.metrics, ...(res.invariance && { invariance: res.invariance }), rows: res.rows.length, ...(res.events && { events: res.events.length }), sample: res.rows.slice(0, 5) };
    }
  });

  const csv = rows => { if (!rows.length) return ''; const cols = [...new Set(rows.flatMap(r => Object.keys(r)))], q = v => v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v); return cols.join(',') + '\n' + rows.map(r => cols.map(c => q(r[c])).join(',')).join('\n') + '\n'; };
  def('telemetry.export', {
    desc: 'Exporta métricas e linhas por tick de um cenário (run) ou do CharTrace/snapshot ao vivo (source:trace), em JSON ou CSV.',
    schema: T.obj({ source: T.str({ enum: ['run', 'trace'] }), run: T.str(), entity: T.str({ pattern: '^[a-z0-9:_-]{1,40}$' }), last: T.int({ minimum: 1, maximum: 5000 }), format: T.str({ enum: ['json', 'csv'] }), file: T.str({ pattern: '^[a-z0-9][a-z0-9_.-]{0,80}$' }) }),
    run(a) {
      const format = a.format || 'json'; let payload, rows;
      if ((a.source || 'run') === 'trace') {
        const tr = commands['character.trace'].run({ action: 'export', format, entity: a.entity, last: a.last }); if (!tr.available || tr.supported === false) { const f = commands['character.trace'].run({ action: 'frames', entity: a.entity, last: 5000 }); if (!f.available) return { available: false, reason: tr.reason || 'sem trace disponível' }; rows = f.frames; payload = { source: f.source, frames: rows }; } else { payload = tr.value; if (Array.isArray(payload)) rows = payload; }
      } else {
        const r = a.run ? runs.get(a.run) : [...runs.values()].pop(); if (!r) fail('notfound', a.run ? 'run desconhecido: ' + a.run : 'nenhum cenário executado ainda (scenario.run)');
        rows = r.rows; payload = { run: r.id, scenario: r.scenario, seed: r.seed, hz: r.hz, params: r.params, metrics: r.metrics, ...(r.invariance && { invariance: r.invariance }), rows: r.rows, ...(r.events && { events: r.events }) };
      }
      const data = format === 'csv' ? (typeof payload === 'string' ? payload : csv(rows || [])) : (typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2));
      const out = { format, bytes: Buffer.byteLength(data), data };
      if (a.file) { const f = path.join(backupDir, 'telemetry', a.file + (a.file.endsWith('.' + format) ? '' : '.' + format)); fs.mkdirSync(path.dirname(f), { recursive: true }); if (fs.existsSync(f)) fail('conflict', 'já existe: ' + path.basename(f) + ' (gravações nunca são sobrescritas)'); fs.writeFileSync(f, data); out.file = path.relative(root, f).split(path.sep).join('/'); delete out.data; }
      return out;
    }
  });

  /* ---------- histórico, diff e transação ---------- */
  def('history.list', { desc: 'Histórico de alterações de configuração (desfazer/refazer).', schema: T.obj({ limit: T.int({ minimum: 1, maximum: 100 }) }),
    run(a) { const h = readHistory(), view = e => ({ id: e.id, command: e.command, label: e.label, reason: e.reason, at: e.at, changes: diff(e.before, e.after).length }); return { revision: configRevision(readConfig()), undo: h.undo.slice(-(a.limit || 30)).reverse().map(view), redo: h.redo.slice(-(a.limit || 30)).reverse().map(view) }; } });
  function move(from, to, name, args) {
    const h = readHistory(), e = h[from][h[from].length - 1]; if (!e) fail('notfound', 'nada para ' + name);
    const cur = readConfig(), want = from === 'undo' ? e.after : e.before, back = from === 'undo' ? e.before : e.after, rev = configRevision(cur);
    if (args.expectedRevision !== undefined && args.expectedRevision !== rev) fail('conflict', 'a configuração mudou (revisão ' + rev + ')', { revision: rev });
    if (configRevision(want) !== rev) fail('conflict', 'a configuração foi alterada fora do histórico; ' + name + ' recusado para não perder alterações.', { revision: rev });
    const changes = diff(cur, back); if (args.dryRun) return { dryRun: true, entry: { id: e.id, label: e.label }, diff: changes, revision: rev, nextRevision: configRevision(back) };
    writeAtomic(configFile, back); h[from].pop(); h[to].push(e); writeAtomic(historyFile, h); const seq = pushLive('config', { flags: effectiveFlags(back), rig: back.rig }), synced = syncTrace(effectiveFlags(back), name);
    return { ...(synced && { traceSynced: synced }), applied: true, entry: { id: e.id, label: e.label }, diff: changes, revision: configRevision(back), previousRevision: rev, liveSeq: seq };
  }
  const hp = T.obj({ dryRun: T.bool(), expectedRevision: T.str() });
  def('history.undo', { desc: 'Desfaz a última alteração (rollback).', mutating: true, schema: hp, run: a => move('undo', 'redo', 'desfazer', a) });
  def('history.redo', { desc: 'Refaz a última alteração desfeita.', mutating: true, schema: hp, run: a => move('redo', 'undo', 'refazer', a) });
  def('config.diff', {
    desc: 'Diferenças de parâmetros: atual x padrão do jogo (defaults), x uma entrada do histórico (history+id, antes ou depois) ou x as flags/overrides vivos.',
    schema: T.obj({ against: T.str({ enum: ['defaults', 'history'] }), id: T.int({ minimum: 1 }), side: T.str({ enum: ['before', 'after'] }) }),
    run(a) {
      const cur = readConfig();
      if ((a.against || 'defaults') === 'history') {
        const h = readHistory(), e = [...h.undo, ...h.redo].find(x => x.id === a.id); if (!e) fail('notfound', 'entrada de histórico ' + a.id + ' não encontrada');
        return { against: 'history', id: e.id, label: e.label, side: a.side || 'before', diff: diff(e[a.side || 'before'], cur), revision: configRevision(cur) };
      }
      const d = rigDefaults(), eff = { flags: effectiveFlags(cur), rig: { joints: cur.rig.joints, profiles: cur.rig.profiles } };
      return { against: 'defaults', flags: diff(Object.fromEntries(Object.entries(FLAGS).map(([k, v]) => [k, v.default])), eff.flags), overrides: Object.keys(cur.rig.joints).length + Object.keys(cur.rig.profiles).length, joints: Object.entries(cur.rig.joints).map(([n, o]) => ({ joint: n, diff: diff(d.joints[n], { ...d.joints[n], ...o, ...(o.lim && { lim: { ...d.joints[n].lim, ...o.lim } }) }) })), revision: configRevision(cur) };
    }
  });
  const opSchema = T.obj({ command: T.str({ enum: ['character.setFeatureFlag', 'rig.configureJoint'] }), args: T.obj({}, { additionalProperties: true }) }, { required: ['command', 'args'] });
  def('character.transaction', {
    desc: 'Aplica várias alterações como UMA transação atômica (tudo ou nada, uma entrada de histórico). Destrutiva se contiver rig.configureJoint: exige preview e confirm.',
    mutating: true, destructive: true, schema: T.obj({ label: T.str({ maxLength: 120 }), ops: T.arr(opSchema, { minItems: 1, maxItems: 20 }), ...dryRunProps }, { required: ['ops'] }),
    run(a) {
      const destructive = a.ops.some(o => commands[o.command].destructive);
      /* valida cada operação ANTES, contra o schema do comando, e depois simula todas em sequência numa cópia: se qualquer uma falhar, nada é gravado */
      a.ops.forEach((o, i) => { const c = commands[o.command], issues = []; check(c.schema, o.args, 'ops[' + i + '].args', issues); if (issues.length) fail('invalid', 'operação ' + i + ' (' + o.command + ') inválida', { issues }); });
      return commit('character.transaction', a, cfg => {
        const previews = [];
        a.ops.forEach((o, i) => {
          const tmp = clone(cfg); let r;
          try { r = (o.command === 'character.setFeatureFlag' ? planFlag : planJoint)(tmp, o.args); } catch (e) { if (e instanceof CharacterError) { e.message = 'operação ' + i + ' (' + o.command + '): ' + e.message; e.opIndex = i; } throw e; }
          cfg.flags = tmp.flags; cfg.rig = tmp.rig; previews.push({ op: i, command: o.command, label: r.label, ...(r.preview && { preview: r.preview }) });
        });
        return { label: a.label || 'transação (' + a.ops.length + ' operações)', preview: { ops: previews } };
      }, destructive);
    }
  });
  /* ---------- despacho ---------- */
  const NAMES = Object.keys(commands);
  function tools() {
    return Object.values(commands).map(c => ({ name: c.name, description: c.desc, mutating: c.mutating, destructive: c.destructive, inputSchema: c.schema,
      annotations: { readOnlyHint: !c.mutating && !['interaction.run', 'interaction.cancel', 'scenario.run', 'ik.setTarget'].includes(c.name), destructiveHint: c.destructive, idempotentHint: !c.mutating } }));
  }
  function run(command, args) {
    const c = commands[command]; if (!c) fail('notfound', 'comando desconhecido: ' + command + ' (use character.commands)');
    args = args === undefined || args === null ? {} : args; const issues = []; check(c.schema, args, 'args', issues);
    if (issues.length) fail('invalid', command + ': argumentos inválidos', { issues });
    return c.run(args);
  }
  return { run, tools, commands: NAMES, live, pushLive, FLAGS, SCENARIOS, PHASES, revision: () => configRevision(readConfig()), readConfig,
    postSnapshot(snap) {
      if (!isObj(snap)) fail('invalid', 'snapshot deve ser um objeto'); const raw = JSON.stringify(snap); if (raw.length > MAX_LIVE) fail('invalid', 'snapshot grande demais');
      live.snapshot = JSON.parse(raw); live.snapshotAt = Date.now(); return { ok: true, seq: live.seq };
    },
    pollLive(after) { const from = Number(after) || 0; return { seq: live.seq, entries: live.entries.filter(e => e.seq > from), flags: effectiveFlags(readConfig()), ik: clone(live.ik) }; }
  };
}

module.exports = { createCharacterCore, CharacterError, FLAGS, SCENARIOS, PHASES, IK_CHAINS, check, diff, revisionOf };
