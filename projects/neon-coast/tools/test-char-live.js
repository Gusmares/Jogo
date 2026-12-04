// Testes da ponte jogo <-> Character Studio (js/gameplay/char-live.js), sem navegador e sem engine real: node tools/test-char-live.js
//   A) config no início: flags via CharTrace.setFlag e overrides de junta/PD em PhysRig (reversível), config inexistente = silêncio
//   B) sem servidor (404, erro de rede, resposta sem {ok,seq}, file://): UMA sonda, zero timers, status 'off'/'config'
//   C) com servidor (character-core real): poll aplica flags/config/alvos de IK; snapshot do CharTrace chega ao character.inspect; baixa frequência; pausa escondido
//   D) editor (NEON_EDITOR) não inicia; carregar o script não quebra sem window/CharTrace/PhysRig
'use strict';
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os');
const ok = m => console.log('ok: ' + m);
const { create } = require('../js/gameplay/char-live.js');
const { create: createTrace } = require('../js/gameplay/char-trace.js');
const { PhysRig } = require('../js/entities/phys-rig.js');
const resp = (body, status) => ({ ok: (status || 200) < 400, status: status || 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(body))) });
const sleep = () => new Promise(r => setImmediate(r));
function fakeTimers() { const q = []; return { setTimeout: (f, ms) => { const t = { f, ms }; q.push(t); return t; }, clearTimeout: t => { const i = q.indexOf(t); if (i >= 0) q.splice(i, 1); }, pending: () => q.length, run: () => { const t = q.shift(); if (t) t.f(); return !!t; } }; }
const flush = async () => { for (let i = 0; i < 20; i++) await sleep(); };

(async () => {
  /* ---------- A) config no início ---------- */
  {
    const tr = createTrace({ cap: 10 }), P = PhysRig, j0 = JSON.stringify(P.JOINT_DEFS.find(x => x.n === 'lknee')), pr0 = JSON.stringify(P.PROFILES.default.legs);
    const cfg = { version: 1, flags: { footIK: false, balance: false, naoExiste: false, trace: true }, rig: { joints: { lknee: { str: 0.4, hi: 2.2 }, fantasma: { str: 9 } }, profiles: { default: { legs: { freq: 3.3 } } } } };
    const calls = []; const tf = fakeTimers();
    const L = create({ trace: tr, phys: P, isHttp: false, setTimeout: tf.setTimeout, clearTimeout: tf.clearTimeout, fetch: u => { calls.push(u); return Promise.resolve(resp(cfg)); } });
    await L.start(); await flush();
    assert.strictEqual(tr.flag('footIK'), false); assert.strictEqual(tr.flag('balance'), false); assert.strictEqual(tr.flag('trace'), true); assert.strictEqual(tr.flag('lookIK'), true, 'flags não citadas ficam no padrão');
    const kn = P.JOINT_DEFS.find(x => x.n === 'lknee'); assert.strictEqual(kn.str, 0.4); assert.strictEqual(kn.hi, 2.2); assert.strictEqual(P.PROFILES.default.legs.freq, 3.3);
    const rg = P.create(P.humanoid(1.75), { ground: () => 0 }); assert(rg.joints.length > 5, 'rig ainda constrói com o override');
    assert.deepStrictEqual(tr.flagLog().map(f => f.name).sort(), ['balance', 'footIK'], 'só as flags conhecidas e diferentes do padrão foram gravadas'); assert(tr.flagLog().every(f => f.reason === 'char-live'));
    assert.deepStrictEqual(calls, ['data/character-config.json'], 'sem http: só o arquivo de config, nenhuma sonda'); assert.strictEqual(tf.pending(), 0); assert.strictEqual(L.status().mode, 'config'); assert.strictEqual(L.status().config.joints, 1);
    L.restore(); assert.strictEqual(JSON.stringify(P.JOINT_DEFS.find(x => x.n === 'lknee')), j0); assert.strictEqual(JSON.stringify(P.PROFILES.default.legs), pr0, 'restore volta aos padrões');
    const L2 = create({ trace: createTrace({ cap: 5 }), phys: P, isHttp: false, fetch: () => Promise.resolve(resp({}, 404)) }); await L2.start(); assert.strictEqual(L2.status().mode, 'off'); assert.strictEqual(L2.status().config.loaded, false);
    ok('config no início: flags (só as conhecidas) via CharTrace.setFlag e overrides de junta/PD aplicados no PhysRig e revertidos por restore(); arquivo ausente = silêncio');
  }

  /* ---------- B) sem servidor ---------- */
  {
    const cases = { '404': () => Promise.resolve(resp({}, 404)), 'rede': () => Promise.reject(new Error('net')), 'html': () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('not json')) }), 'sem seq': () => Promise.resolve(resp({ ok: true })) };
    for (const [name, f] of Object.entries(cases)) {
      let n = 0; const tf = fakeTimers(), L = create({ trace: createTrace({ cap: 5 }), phys: PhysRig, isHttp: true, setTimeout: tf.setTimeout, clearTimeout: tf.clearTimeout, fetch: u => { n++; return f(u); } });
      await L.start(); await flush(); assert.strictEqual(n, 2, name + ': config + UMA sonda'); assert.strictEqual(tf.pending(), 0, name + ': nenhum timer'); assert.strictEqual(L.status().mode, 'off'); assert.strictEqual(L.status().polls, 0);
    }
    let n = 0; const L = create({ isHttp: false, fetch: () => { n++; return Promise.reject(new Error('file')); } }); await L.start(); await flush(); assert.strictEqual(n, 1, 'file://: só tenta o arquivo, sem sonda'); assert.strictEqual(L.status().mode, 'off');
    const L3 = create({ fetch: () => Promise.reject(new Error('x')), isHttp: true }); assert.strictEqual(await L3.start(), false); const gt = globalThis.CharTrace; delete globalThis.CharTrace; assert.strictEqual(L3.snapshot(), null, 'sem CharTrace não há snapshot'); globalThis.CharTrace = gt;
    ok('sem servidor (404, rede, não-JSON, sem seq, file://, sem fetch): uma sonda, zero timers, modo off — silencioso e sem custo');
  }

  /* ---------- C) com servidor (character-core real) ---------- */
  {
    const { createCharacterCore } = require('../../../engine/tools/character-core.js');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'charlive-')); fs.mkdirSync(path.join(tmp, 'data'));
    const core = createCharacterCore({ root: tmp, gameRoot: path.join(__dirname, '..') });
    const tr = createTrace({ cap: 60 }), tf = fakeTimers(); let t = 0, hidden = false; const reqs = [];
    const fetchFn = (u, o) => {
      reqs.push((o && o.method || 'GET') + ' ' + u);
      if (u.startsWith('data/')) return Promise.resolve(resp({}, 404));
      if (o && o.method === 'POST') return Promise.resolve(resp(core.postSnapshot(JSON.parse(o.body).snapshot)));
      return Promise.resolve(resp({ ok: true, ...core.pollLive(new URL(u, 'http://x').searchParams.get('after')) }));
    };
    const L = create({ trace: tr, phys: PhysRig, isHttp: true, setTimeout: tf.setTimeout, clearTimeout: tf.clearTimeout, fetch: fetchFn, now: () => t, hidden: () => hidden, pollMs: 1500, postMs: 1000 });
    for (let i = 0; i < 5; i++) { tr.claim('player', 'locomotion', { mode: 'Animated', dt: 1 / 60, pos: [i * 0.1, 0, 0], locomotionState: 'walk' }); tr.endTick(); }
    await L.start(); await flush();
    assert.strictEqual(L.status().mode, 'live'); assert(reqs.some(r => r.startsWith('POST')), 'postou o snapshot logo na sonda'); assert.strictEqual(tf.pending(), 1, 'um timer de poll');
    const live = core.live.snapshot; assert(live && live.entity === 'player' && live.rootOwner === 'locomotion' && Array.isArray(live.frames) && live.frames.length === 5, 'snapshot do jogador chegou na caixa'); assert.strictEqual(live.flags.balance, true);
    const insp = core.run('character.inspect', { section: 'live' }); assert.strictEqual(insp.live.available, true); assert.strictEqual(insp.rootOwner, 'locomotion', 'character.inspect enxerga o jogador real');
    // o Studio liga/desliga flag e põe um alvo de IK de teste -> o jogo aplica no próximo poll
    core.run('character.setFeatureFlag', { flag: 'balance', value: false, confirm: true }); core.run('ik.setTarget', { chain: 'larm', pos: [0.3, 1.1, 0.4], space: 'model', weight: 0.8 });
    t = 400; tf.run(); await flush(); assert.strictEqual(tr.flag('balance'), false, 'flag vinda do Studio aplicada no CharTrace'); assert(L.ikTarget('larm') && L.ikTarget('larm').weight === 0.8, 'alvo de IK de teste recebido'); assert.deepStrictEqual(L.ikTarget('larm').model, [0.3, 1.1, 0.4]);
    const nPost1 = reqs.filter(r => r.startsWith('POST')).length; assert.strictEqual(nPost1, 1, 'não posta antes de postMs (baixa frequência)');
    t = 1500; tf.run(); await flush(); assert.strictEqual(reqs.filter(r => r.startsWith('POST')).length, 2, 'posta de novo depois de postMs');
    core.run('ik.setTarget', { chain: 'larm', clear: true }); t = 3000; tf.run(); await flush(); assert.strictEqual(L.ikTarget('larm'), null, 'alvo limpo pelo Studio');
    core.run('rig.configureJoint', { joint: 'lknee', patch: { str: 0.5 }, confirm: true }); t = 4500; tf.run(); await flush(); assert.strictEqual(PhysRig.JOINT_DEFS.find(x => x.n === 'lknee').str, 0.5, 'override de junta vindo do Studio aplicado ao vivo'); assert.strictEqual(L.status().config.joints, 1);
    // aba escondida: não consulta
    hidden = true; const before = reqs.length; t = 6000; tf.run(); await flush(); assert.strictEqual(reqs.length, before, 'escondida: nenhuma requisição'); assert.strictEqual(tf.pending(), 1, 'mas continua agendado');
    // servidor some: desiste depois de maxFailures
    hidden = false; let okCalls = 0; const tf2 = fakeTimers();
    const L2 = create({ trace: createTrace({ cap: 5 }), phys: PhysRig, isHttp: true, setTimeout: tf2.setTimeout, clearTimeout: tf2.clearTimeout, maxFailures: 3, fetch: (u, o) => (u.startsWith('data/') ? Promise.resolve(resp({}, 404)) : o && o.method === 'POST' ? Promise.resolve(resp({ ok: true })) : okCalls++ < 1 ? Promise.resolve(resp({ ok: true, seq: 0, entries: [], flags: {}, ik: {} })) : Promise.reject(new Error('caiu'))) });
    await L2.start(); await flush(); assert.strictEqual(L2.status().mode, 'live'); for (let i = 0; i < 8; i++) { tf2.run(); await flush(); }
    assert.strictEqual(L2.status().polls, 3, 'parou de tentar depois de 3 falhas seguidas'); assert.strictEqual(tf2.pending(), 0); assert.strictEqual(L2.status().mode, 'off');
    L.restore(); L.stop(); fs.rmSync(tmp, { recursive: true, force: true });
    ok('com servidor: snapshot do jogador (dono, frames, flags) visível em character.inspect; flag e alvo de IK do Studio aplicados no poll; posta no máx. 1x/s e consulta a cada 1,5 s; pausa com aba escondida; desiste após falhas seguidas');
  }

  /* ---------- D) editor / carregamento ---------- */
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'gameplay', 'char-live.js'), 'utf8'); assert(/NEON_EDITOR !== true/.test(src), 'não inicia no editor');
    const vm = require('vm'); let reqs = 0; const win = { NEON_EDITOR: true, document: { hidden: false }, location: { protocol: 'http:' }, fetch: () => { reqs++; return Promise.reject(new Error('x')); }, setTimeout, clearTimeout }; win.window = win; vm.createContext(win); vm.runInContext(src, win);
    await new Promise(r => setTimeout(r, 20)); assert.strictEqual(reqs, 0, 'editor: nenhuma requisição'); assert(win.CharLive && typeof win.CharLive.status === 'function' && win.CharLive.status().mode === 'off'); assert(win.NEON_CHAR_IK_TEST && typeof win.NEON_CHAR_IK_TEST === 'object');
    const win2 = { document: { hidden: false }, location: { protocol: 'file:' }, fetch: () => { reqs++; return Promise.reject(new Error('x')); }, setTimeout, clearTimeout }; win2.window = win2; vm.createContext(win2); vm.runInContext(src, win2); await new Promise(r => setTimeout(r, 20));
    assert.strictEqual(reqs, 1, 'jogo offline (file://): só tenta o arquivo de config'); assert.strictEqual(win2.CharLive.status().mode, 'off');
    ok('editor (NEON_EDITOR) não faz requisição; offline/.exe (file://) só tenta data/character-config.json e fica off; carregar sem CharTrace/PhysRig não quebra');
  }
  console.log('todos os testes do char-live passaram');
})().catch(e => { console.error(e); process.exit(1); });
