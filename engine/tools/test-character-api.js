// Character API: schemas, flags, rig/IK/interações/cenários sobre os módulos reais do jogo, transações, dry-run, histórico e rollback, HTTP.
// Projeto falso numa pasta temporária (só data/interactions.json é copiado); os módulos js/ do projeto neon-coast são carregados como nos testes do jogo.
//   node engine/tools/test-character-api.js   (npm run test:character-api)
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { createCharacterCore, CharacterError } = require('./character-core');
const gameRoot = path.resolve(__dirname, '..', '..', 'projects', 'neon-coast');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-character-'));
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.copyFileSync(path.join(gameRoot, 'data', 'interactions.json'), path.join(root, 'data', 'interactions.json'));
const ok = m => console.log('ok: ' + m);
const cfgFile = path.join(root, 'data', 'character-config.json');
let fakeTrace = null;
const core = createCharacterCore({ root, gameRoot, trace: () => fakeTrace });
const run = (c, a) => core.run(c, a);
const code = (c, fn) => assert.throws(fn, e => { assert(e instanceof CharacterError, String(e)); assert.strictEqual(e.code, c, e.message); return true; });

async function main() {
  /* A) catálogo e schemas tipados */
  const names = ['character.inspect', 'character.trace', 'character.setFeatureFlag', 'character.transaction', 'rig.validate', 'rig.configureJoint', 'ik.inspect', 'ik.setTarget', 'interaction.validate', 'interaction.run', 'interaction.cancel', 'scenario.run', 'telemetry.export', 'history.undo', 'history.redo', 'history.list', 'config.diff'];
  const tools = run('character.commands').commands;
  for (const n of names) { const t = tools.find(x => x.name === n); assert(t && t.description && t.inputSchema.type === 'object', 'comando ' + n); }
  assert(tools.find(t => t.name === 'rig.configureJoint').destructive && tools.find(t => t.name === 'character.inspect').annotations.readOnlyHint, 'anotações MCP');
  code('invalid', () => run('character.setFeatureFlag', { flag: 'nao-existe', value: true }));
  code('invalid', () => run('character.setFeatureFlag', { flag: 'footIK', value: 'sim' }));
  code('invalid', () => run('character.setFeatureFlag', { flag: 'footIK', value: true, extra: 1 }));
  code('invalid', () => run('ik.setTarget', { chain: 'lleg', pos: [0, 1] }));
  code('invalid', () => run('scenario.run', { scenario: 'rig.drop', hz: 5 }));
  code('notfound', () => run('nada.disso', {}));
  try { run('rig.configureJoint', { joint: 'lknee', patch: { lo: 'x' } }); assert.fail(); } catch (e) { assert(e.issues && /lo/.test(e.issues[0]), 'issues apontam o campo'); }
  ok('catálogo com ' + tools.length + ' comandos tipados (schema = inputSchema MCP); propriedade desconhecida, tipo errado e faixa inválida recusados');

  /* B) inspect + flags: dry-run, aplicar, conflito, histórico, undo/redo, live */
  const ins = run('character.inspect');
  assert(ins.flags.footIK.value === true && ins.modules.PhysRig.available && ins.modules.Interactions.available && ins.modules.Locomotion.available && ins.modules.Balance.available, 'módulos reais carregam: ' + JSON.stringify(ins.modules));
  assert.strictEqual(ins.trace.available, false, 'sem CharTrace: trace indisponível, sem falhar');
  const r0 = ins.revision;
  const dry = run('character.setFeatureFlag', { flag: 'footIK', value: false, dryRun: true });
  assert(dry.dryRun && dry.changed && dry.diff[0].path === 'flags.footIK' && !fs.existsSync(cfgFile), 'dry-run não grava');
  const ap = run('character.setFeatureFlag', { flag: 'footIK', value: false, reason: 'isolar pernas', expectedRevision: r0 });
  assert(ap.applied && ap.previousRevision === r0 && ap.revision !== r0 && JSON.parse(fs.readFileSync(cfgFile, 'utf8')).flags.footIK === false);
  code('conflict', () => run('character.setFeatureFlag', { flag: 'lookIK', value: false, expectedRevision: r0 }));
  assert.strictEqual(run('character.inspect', { section: 'flags' }).flags.footIK.value, false);
  assert(run('character.setFeatureFlag', { flag: 'trace', value: false, dryRun: true }).preview.warning, 'flag de segurança avisa');
  assert.strictEqual(run('character.setFeatureFlag', { flag: 'footIK', value: false }).changed, false, 'repetir não muda nada');
  const poll = core.pollLive(0); assert(poll.entries.some(e => e.kind === 'config' && e.data.flags.footIK === false) && poll.flags.footIK === false, 'jogo recebe a flag ao vivo');
  let hist = run('history.list'); assert.strictEqual(hist.undo.length, 1); assert.strictEqual(hist.undo[0].reason, 'isolar pernas');
  const und = run('history.undo', { dryRun: true }); assert(und.dryRun && und.diff.length === 1, 'undo dry-run mostra diff');
  assert(run('history.undo', {}).applied && run('character.inspect', { section: 'flags' }).flags.footIK.value === true, 'undo restaura');
  assert(run('history.redo', {}).applied && run('character.inspect', { section: 'flags' }).flags.footIK.value === false, 'redo reaplica');
  run('history.undo', {});
  fs.writeFileSync(cfgFile, JSON.stringify({ version: 1, flags: { lookIK: false }, rig: { joints: {}, profiles: {} } }));       // alteração fora do histórico
  code('conflict', () => run('history.redo', {}));
  run('character.setFeatureFlag', { flag: 'lookIK', reset: true });
  ok('flags: dry-run, aplicação com revisão, conflito, histórico com motivo, undo/redo, recusa de redo sobre alteração externa, entrega ao vivo');

  /* C) rig.validate / rig.configureJoint (destrutivo: preview + confirm) */
  const rv = run('rig.validate', {});
  assert(rv.ok, 'rig padrão válido: ' + JSON.stringify(rv.issues));
  for (const id of ['build', 'mass', 'inertia', 'joint-frames', 'limits', 'motor', 'settle-finite', 'settle-stable', 'stretch']) assert(rv.checks.find(c => c.id === id && c.ok), 'check ' + id);
  assert(run('rig.validate', { height: 1.9, mass: 90, profile: 'weak' }).ok, 'outras proporções/perfis');
  const nChecks = rv.checks.length;
  const jd = run('rig.configureJoint', { joint: 'lknee', patch: { hi: 2.2 }, dryRun: true });
  assert(jd.dryRun && jd.destructive && jd.preview.defaults.hi === 2.6 && jd.preview.validation.ok && jd.diff[0].path === 'rig.joints.lknee' && jd.diff[0].after.hi === 2.2, 'preview com validação');
  code('confirm', () => run('rig.configureJoint', { joint: 'lknee', patch: { hi: 2.2 } }));
  assert(!JSON.parse(fs.readFileSync(cfgFile, 'utf8')).rig.joints.lknee, 'sem confirm nada gravou');
  const bad = run('rig.configureJoint', { joint: 'lknee', patch: { lo: 1.0, hi: 0.5 }, dryRun: true });
  assert(!bad.preview.validation.ok && bad.preview.validation.failed.includes('limits'), 'preview acusa limites invertidos: ' + JSON.stringify(bad.preview.validation.failed));
  code('invalid', () => run('rig.configureJoint', { joint: 'lknee', patch: { lim: { x: [-1, 1] } }, dryRun: true }));
  code('invalid', () => run('rig.configureJoint', { joint: 'lknee', dryRun: true }));
  const PR = require(path.join(gameRoot, 'js/entities/phys-rig.js')).PhysRig, hiOrig = PR.JOINT_DEFS.find(j => j.n === 'lknee').hi;
  const cj = run('rig.configureJoint', { joint: 'lknee', patch: { hi: 2.2 }, confirm: true, reason: 'joelho mais curto' });
  assert(cj.applied && PR.JOINT_DEFS.find(j => j.n === 'lknee').hi === hiOrig, 'o preview não vaza para o PhysRig carregado');
  assert(run('rig.validate', { useConfig: true }).ok);
  const pj = run('rig.configureJoint', { profile: 'default', region: 'legs', gains: { max: 250 }, confirm: true });
  const cd = run('config.diff', {});
  assert(pj.applied && cd.joints.length === 1 && cd.overrides === 2, 'overrides listados');
  assert(cd.joints[0].diff[0].path === 'hi', 'config.diff mostra o parâmetro');
  hist = run('history.list'); assert(hist.undo.length >= 2);
  const hd = run('config.diff', { against: 'history', id: hist.undo[0].id, side: 'before' }); assert(hd.diff.length >= 1);
  run('history.undo', {}); run('history.undo', {});
  assert.strictEqual(run('config.diff', {}).overrides, 0, 'rollback completo');
  ok('rig.validate (' + nChecks + ' checagens) e rig.configureJoint: preview com validação, confirm obrigatório, sem vazar no módulo, undo; limites inválidos acusados');

  /* D) IK */
  const rest = run('ik.inspect', { chain: 'lleg' }).chains[0];
  assert(rest.rest && rest.L1 > 0.3 && Math.abs(rest.range[1] - (rest.L1 + rest.L2 - 0.02)) < 1e-3 && !rest.kneeFlip, 'cadeia em repouso: faixa [|L1-L2|+eps, L1+L2-eps]');
  const t1 = run('ik.setTarget', { chain: 'lleg', pos: [0.09, 0.2, 0.2], dryRun: true });
  assert(t1.dryRun && t1.ok && t1.solve.error < 1e-3 && run('ik.inspect', {}).targets === 0, 'dry-run não guarda alvo');
  const t2 = run('ik.setTarget', { chain: 'lleg', pos: [0.09, 0.2, 0.2] });
  assert(t2.applied && t2.ok && t2.solve.lengthError < 1e-4 && !t2.solve.kneeFlip, 'alvo alcançável: erro ~ 0, ossos preservados, joelho para frente');
  const far = run('ik.setTarget', { chain: 'rarm', pos: [0, 5, 0] });
  assert(!far.ok && far.solve.clamped && !far.solve.reachable && far.warning, 'fora de alcance: clamp + aviso');
  const cw = { pos: [10, 0, 5], yaw: Math.PI / 2 }, wt = run('ik.setTarget', { chain: 'rleg', pos: [-0.09, 0.2, 0.25], space: 'model', characterWorld: cw, dryRun: true });
  const back = run('ik.setTarget', { chain: 'rleg', pos: wt.target.world, space: 'world', characterWorld: cw, dryRun: true });
  assert(Math.hypot(...back.target.model.map((x, i) => x - [-0.09, 0.2, 0.25][i])) < 1e-3, 'world <-> model: inverse(characterWorld) * worldTarget');
  assert(core.pollLive(0).ik.lleg && run('ik.setTarget', { chain: 'lleg', clear: true }).cleared && !core.pollLive(0).ik.lleg, 'alvos de teste vão ao vivo e podem ser limpos');
  run('ik.setTarget', { chain: 'rarm', clear: true });
  ok('IK: faixa alcançável, alvo no alcance sem erro, fora do alcance com clamp, conversão de espaço model/world, alvos ao vivo');

  /* E) interações reais */
  const iv = run('interaction.validate', {});
  assert(iv.results.length >= 3 && iv.results.every(r => r.profileOk), 'perfis de data/interactions.json válidos: ' + JSON.stringify(iv.results.filter(r => !r.profileOk)));
  assert(iv.ok, 'todos os slots válidos na aproximação: ' + JSON.stringify(iv.results.flatMap(r => r.slots.filter(s => !s.ok).map(s => r.template + '/' + s.slot + ':' + s.reason))));
  const far2 = run('interaction.validate', { template: 'door', actor: { x: 0, z: 9, h: 0 } });
  assert(far2.results[0].slots.every(s => s.reason === 'far'), 'ator longe: far');
  const full = run('interaction.run', { template: 'door', slot: 'push' });
  assert(full.started && full.result === 'completed' && full.timeline.map(t => t.to).join() === 'contact,action,release,done' && full.cleanup.clean && full.contacts.on >= 1 && full.contacts.off >= 1, JSON.stringify(full));
  const cc = run('interaction.cancel', { template: 'door', slot: 'push', cancelAt: 'action', hard: false });
  assert(cc.reason === 'api' && cc.cancelApplied && cc.timeline.some(t => t.to === 'release') && cc.duration < full.duration && cc.cleanup.clean, 'cancelamento soft na ação (saída acelerada): ' + JSON.stringify(cc));
  const ch = run('interaction.cancel', { template: 'door', slot: 'push', cancelAt: 'contact', hard: true });
  assert(ch.result === 'cancelled' && ch.done && ch.cleanup.clean && ch.cleanup.activeContacts === 0 && ch.cleanup.sessions === 0, 'hard: estado seguro imediato');
  assert.strictEqual(run('interaction.run', { template: 'door', slot: 'push', actor: { x: 0, z: 20, h: 0 } }).started, false, 'longe: nem começa');
  const all = run('scenario.run', { scenario: 'interaction.cancel-all' });
  assert(all.metrics.cases >= 24 && all.metrics.applied >= 20 && all.metrics.orphaned === 0, 'cancelar em CADA fase de cada slot (soft/hard): 0 órfãos em ' + all.metrics.applied + ' cancelamentos aplicados (' + all.metrics.skipped + ' fases não visitadas)');
  ok('interações: perfis válidos, sessão completa, cancelamento soft/hard com cleanup, ' + all.metrics.applied + ' cancelamentos por fase/slot sem órfãos');

  /* F) cenários reprodutíveis + telemetria */
  const d1 = run('scenario.run', { scenario: 'rig.drop', seed: 7, hz: 120, invariance: true });
  assert(d1.metrics.nan === 0 && d1.metrics.penetrationCm < 6 && d1.metrics.vmax < 40, JSON.stringify(d1.metrics));
  assert(Object.keys(d1.invariance.spread).length >= 3 && d1.invariance.metrics.length === 3, 'invariância 30/60/120 calculada: ' + JSON.stringify(d1.invariance.spread));
  const d2 = run('scenario.run', { scenario: 'rig.drop', seed: 7, hz: 120 }); assert.deepStrictEqual(d2.metrics, d1.metrics, 'mesma seed, mesmo resultado');
  const p1 = run('scenario.run', { scenario: 'rig.perturb', seed: 3, dv: 1.2 }), p2 = run('scenario.run', { scenario: 'rig.perturb', seed: 3, dv: 1.2 });
  assert.deepStrictEqual(p1.metrics, p2.metrics); assert(p1.metrics.nan === 0);
  const small = run('scenario.run', { scenario: 'balance.push', dv: 0.3, dir: [0, 1] }), big = run('scenario.run', { scenario: 'balance.push', dv: 3, dir: [0, 1] });
  assert(!small.metrics.fell && big.metrics.fell, 'equilíbrio: empurrão pequeno absorvido, grande derruba (' + small.metrics.finalState + ' / ' + big.metrics.finalState + ')');
  const lo = run('scenario.run', { scenario: 'locomotion.input', invariance: true });
  assert(lo.metrics.firstMoveTick === 1 && lo.metrics.inputToMoveTicks120 <= 2 && lo.metrics.distance > 3, 'input -> primeiro movimento <= 2 ticks físicos: ' + JSON.stringify(lo.metrics));
  assert(lo.invariance.spread.distance < 0.05, 'locomoção invariante a 30/60/120 Hz (spread ' + lo.invariance.spread.distance + ' m)');
  const ej = run('telemetry.export', { run: d1.id }), parsed = JSON.parse(ej.data);
  assert(parsed.seed === 7 && parsed.rows.length > 10 && parsed.metrics.nan === 0);
  const ec = run('telemetry.export', { run: d1.id, format: 'csv' });
  assert(/^t,pelvisX/.test(ec.data) && ec.data.trim().split('\n').length === parsed.rows.length + 1, 'CSV com cabeçalho e uma linha por amostra');
  const sv = run('telemetry.export', { run: d1.id, file: 'queda-1' }); assert(fs.existsSync(path.join(root, sv.file)) && !sv.data);
  code('conflict', () => run('telemetry.export', { run: d1.id, file: 'queda-1' }));
  code('notfound', () => run('telemetry.export', { run: 'run999' }));
  ok('cenários: rig.drop/rig.perturb determinísticos por seed, balance.push, locomotion.input (' + lo.metrics.inputToMoveTicks120 + ' tick), invariância 30/60/120, export JSON/CSV/arquivo sem sobrescrever');

  /* G) CharTrace (P1) opcional + snapshot ao vivo */
  assert.strictEqual(run('character.trace', { action: 'export' }).available, false);
  const { create } = require(path.join(gameRoot, 'js/gameplay/char-trace.js'));
  const real = create({ seed: 5 }); fakeTrace = real;
  real.claim('player', 'locomotion', { mode: 'Animated', pos: [0, 0, 0] }); real.endTick(1 / 60); real.claim('player', 'locomotion', { mode: 'Animated', pos: [0, 0, 0.07] }); real.endTick(1 / 60);
  const ts = run('character.trace', {}); assert(ts.available && ts.stats.ticks === 2 && ts.stats.rootOwnerOk && ts.flags.footIK === true, 'status usa CharTrace.stats/flags');
  const ri = run('character.inspect', { section: 'trace' }); assert(ri.rootOwner === 'locomotion' && ri.trace.runtime.rootOwner === 'locomotion' && ri.trace.last.tick === 2, 'inspect mostra owner/último frame do CharTrace');
  assert.strictEqual(run('character.trace', { action: 'frames', entity: 'player', last: 1 }).value.length, 1);
  const csvT = run('telemetry.export', { source: 'trace', format: 'csv', entity: 'player' }); assert(/^tick,t,entity/.test(csvT.data) && csvT.data.trim().split('\n').length === 3, 'export CSV do CharTrace');
  assert.strictEqual(JSON.parse(run('telemetry.export', { source: 'trace', entity: 'player' }).data).format, 'neon-char-trace');
  real.claim('player', 'locomotion', {}); real.claim('player', 'ragdoll', {}); real.endTick(1 / 60);
  assert(run('character.trace', { action: 'violations' }).value.some(v => v.code === 'multi-owner') && !run('character.trace', {}).stats.rootOwnerOk, 'violação de dono duplicado visível pela API');
  const sy = run('character.setFeatureFlag', { flag: 'footIK', value: false, reason: 'teste' });
  assert(sy.traceSynced.includes('footIK') && real.flag('footIK') === false && real.flagLog().some(f => f.name === 'footIK' && /character-api/.test(f.reason)), 'a flag chega ao CharTrace com motivo');
  assert(run('history.undo', {}).traceSynced.includes('footIK') && real.flag('footIK') === true, 'undo também sincroniza o CharTrace');
  assert.strictEqual(run('character.trace', { action: 'stop' }).source, 'CharTrace'); run('character.trace', { action: 'start' }); run('character.trace', { action: 'clear' }); assert.strictEqual(run('character.trace', {}).stats.frames, 0);
  fakeTrace = { stats: () => ({ ticks: 0 }) };
  assert.strictEqual(run('character.trace', { action: 'freeze' }).supported, false, 'função ausente no CharTrace: informa, não quebra');
  fakeTrace = null;
  core.postSnapshot({ rootOwner: 'locomotion', lastError: null, frames: [{ tick: 9 }] });
  const li = run('character.inspect', { section: 'live' }); assert(li.live.available && li.rootOwner === 'locomotion');
  assert.strictEqual(run('character.trace', { action: 'frames' }).frames[0].tick, 9, 'frames do snapshot ao vivo');
  ok('CharTrace real (create()): status, inspect, frames, violations, export JSON/CSV, flags sincronizadas com motivo; ausente/incompleto não quebra; snapshot ao vivo');

  /* H) transação atômica */
  const rb = run('character.inspect').revision;
  const ops = [{ command: 'character.setFeatureFlag', args: { flag: 'footIK', value: false } }, { command: 'rig.configureJoint', args: { joint: 'rhip', patch: { str: 0.8 } } }, { command: 'character.setFeatureFlag', args: { flag: 'handIK', value: false } }];
  const td = run('character.transaction', { ops, dryRun: true, label: 'isolar pernas' });
  assert(td.dryRun && td.diff.length === 3 && td.preview.ops.length === 3 && td.destructive);
  code('confirm', () => run('character.transaction', { ops }));
  code('invalid', () => run('character.transaction', { ops: [{ command: 'character.setFeatureFlag', args: { flag: 'footIK', value: false } }, { command: 'rig.configureJoint', args: { joint: 'rhip', patch: { str: 99 } } }], confirm: true }));
  code('invalid', () => run('character.transaction', { ops: [{ command: 'character.setFeatureFlag', args: { flag: 'footIK', value: false } }, { command: 'rig.configureJoint', args: { joint: 'rhip' } }], confirm: true }));
  assert.strictEqual(run('character.inspect').revision, rb, 'transação com operação inválida não grava nada');
  const nUndo = run('history.list').undo.length;
  const tc = run('character.transaction', { ops, confirm: true, label: 'isolar pernas', expectedRevision: rb }); assert(tc.applied);
  const f2 = run('character.inspect').flags; assert(!f2.footIK.value && !f2.handIK.value && run('config.diff', {}).joints.length === 1);
  assert.strictEqual(run('history.list').undo.length, nUndo + 1, 'uma entrada de histórico para a transação'); run('history.undo', {});
  const f3 = run('character.inspect').flags; assert(f3.footIK.value && f3.handIK.value && run('config.diff', {}).overrides === 0 && run('character.inspect').revision === rb, 'um undo desfaz tudo');
  ok('transação: preview, confirm, validação prévia de todas as operações (nada grava se uma falha), um undo reverte tudo');

  /* I) HTTP (mesma camada) */
  const characterApi = require('../app/character-api.js');
  const send = (res, c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  const bodyOf = req => new Promise(ok2 => { const p = []; req.on('data', d => p.push(d)); req.on('end', () => ok2(p.length ? JSON.parse(Buffer.concat(p)) : {})); });
  const handler = characterApi({ root, send, body: bodyOf, gameRoot });
  const server = http.createServer(async (req, res) => { const route = req.url.split('?')[0].replace('/__engine/', ''); if (!(await handler(req, res, route))) send(res, 404, { ok: false }); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  const call = (method, p, b) => new Promise((ok2, bad) => { const rq = http.request({ host: '127.0.0.1', port, path: '/__engine/' + p, method, headers: { 'Content-Type': 'application/json' } }, res => { let t = ''; res.on('data', d => t += d); res.on('end', () => ok2({ status: res.statusCode, body: JSON.parse(t) })); }); rq.on('error', bad); rq.end(b ? JSON.stringify(b) : undefined); });
  let r = await call('GET', 'character-commands'); assert(r.status === 200 && r.body.tools.length === tools.length && r.body.tools[0].inputSchema);
  r = await call('POST', 'character-command', { command: 'character.setFeatureFlag', args: { flag: 'footIK', value: false, dryRun: true } }); assert(r.status === 200 && r.body.dryRun && r.body.diff.length === 1);
  r = await call('POST', 'character-command', { command: 'rig.configureJoint', args: { joint: 'lknee', patch: { hi: 2.1 } } }); assert(r.status === 409 && r.body.code === 'confirm' && r.body.diff.length === 1);
  r = await call('POST', 'character-command', { command: 'character.setFeatureFlag', args: { flag: 'x' } }); assert(r.status === 400 && r.body.code === 'invalid' && r.body.issues.length);
  r = await call('POST', 'character-command', { command: 'scenario.run', args: { scenario: 'locomotion.input' } }); assert(r.status === 200 && r.body.metrics.firstMoveTick === 1);
  r = await call('POST', 'character-live', { snapshot: { rootOwner: 'ragdoll' } }); assert(r.status === 200 && r.body.ok);
  r = await call('GET', 'character-state?section=live'); assert(r.body.rootOwner === 'ragdoll');
  r = await call('GET', 'character-live?after=0'); assert(r.status === 200 && typeof r.body.seq === 'number' && r.body.flags);
  r = await call('GET', 'character-history'); assert(r.status === 200 && Array.isArray(r.body.undo));
  server.close(); ok('HTTP: character-commands, character-command (erros 400/409 tipados), character-live, character-state, character-history');
  fs.rmSync(root, { recursive: true, force: true });
  console.log('test-character-api: tudo ok');
}
main().catch(e => { console.error(e); process.exit(1); });
