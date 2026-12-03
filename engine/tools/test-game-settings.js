'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const Model = require('../editor/game-settings-model.js');

const valid = Model.validate(Model.DEFAULTS);
assert.strictEqual(valid.ok, true, 'padrões devem validar');
assert.deepStrictEqual(valid.data, Model.DEFAULTS, 'valores padrão são completos');

const partial = Model.validate({ version: 1, player: { walkSpeed: 6.2 } });
assert.strictEqual(partial.ok, true, 'configuração parcial deve preencher valores ausentes');
assert.strictEqual(partial.data.player.walkSpeed, 6.2);
assert.strictEqual(partial.data.deliveries.baseReward, Model.DEFAULTS.deliveries.baseReward);
assert.deepStrictEqual(partial.data.npcs, { walkerSpeedScale: 1, sceneSpeedScale: 1 });

for (const [label, value] of [
  ['texto como número', { version: 1, player: { walkSpeed: 'rápido' } }],
  ['fora do limite', { version: 1, player: { jumpSpeed: 100 } }],
  ['número não finito', { version: 1, police: { unitCountScale: Infinity } }],
  ['seção inválida', { version: 1, deliveries: [] }],
  ['multiplicador de NPC fora do limite', { version: 1, npcs: { sceneSpeedScale: 2.1 } }],
  ['id de personagem inválido', { version: 1, player: { defaultSkinId: '../script.js' } }],
  ['versão desconhecida', { version: 2 }],
  ['raiz inválida', []]
]) assert.strictEqual(Model.validate(value).ok, false, label + ' deve ser rejeitado');

const copy = JSON.parse(JSON.stringify(Model.DEFAULTS)); copy.player.walkSpeed = 99;
assert.strictEqual(Model.validate({}).data.player.walkSpeed, 4.8, 'padrões exportados não podem contaminar validações futuras');

function request(port, method, route, data) {
  return new Promise((resolve, reject) => {
    const body = data === undefined ? null : JSON.stringify(data);
    const req = http.request({ host: '127.0.0.1', port, path: '/__engine/' + route, method, headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => text += chunk); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(text) }); } catch (e) { reject(e); } });
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-game-settings-'));
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..', '..', 'engine') });
  const server = http.createServer((req, res) => handle(req, res) || (res.writeHead(404).end()));
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    let response = await request(port, 'GET', 'game-settings');
    assert.strictEqual(response.data.exists, false, 'API devolve padrões quando o arquivo ainda não existe');
    assert.strictEqual(response.data.data.player.walkSpeed, 4.8);
    const npcs = { walkerSpeedScale: 1.5, sceneSpeedScale: 0.5 };
    response = await request(port, 'POST', 'save-game-settings', Object.assign({}, Model.DEFAULTS, { npcs, player: Object.assign({}, Model.DEFAULTS.player, { walkSpeed: 6.1 }) }));
    assert.strictEqual(response.status, 200, 'API salva configuração válida');
    response = await request(port, 'GET', 'game-settings');
    assert.strictEqual(response.data.data.player.walkSpeed, 6.1, 'API retorna valor persistido');
    assert.deepStrictEqual(response.data.data.npcs, npcs);
    const project = path.resolve(__dirname, '../../projects/neon-coast');
    const context = {
      window: {},
      fetch: async () => ({ ok: true, json: async () => response.data.data }),
      acquireActor: () => ({ footOffset: 0, group: { userData: {}, position: { set() {} }, rotation: {}, scale: { x: 1 } } }),
      GAITS: [[]], R2: () => 1, npcGround: () => 0, pedInit: npc => { npc.speed = 2; }, peds: [], npcInspectorId: 0
    };
    vm.runInNewContext(fs.readFileSync(path.join(project, 'js/gameplay/config.js'), 'utf8'), context);
    assert.strictEqual(await context.window.NEON_GAME_CONFIG.ready, true);
    const source = fs.readFileSync(path.join(project, 'js/entities/npcs.js'), 'utf8');
    vm.runInNewContext(source.slice(source.indexOf('function makeNpc('), source.indexOf('function removeNpc(')), context);
    assert.strictEqual(context.makeNpc({ mode: 'walker' }).speed, 3);
    assert.strictEqual(context.makeNpc({ mode: 'scene' }).speed, 1);
    response = await request(port, 'POST', 'save-game-settings', Object.assign({}, Model.DEFAULTS, { player: Object.assign({}, Model.DEFAULTS.player, { defaultSkinId: 'player_bbthin' }) }));
    assert.strictEqual(response.status, 200); assert.strictEqual(response.data.data.player.defaultSkinId, 'player_bbthin', 'API persiste o personagem padrão do projeto');
    response = await request(port, 'POST', 'save-game-settings', { version: 1, player: { walkSpeed: 500 } });
    assert.strictEqual(response.status, 400, 'API rejeita valores fora dos limites');
    response = await request(port, 'POST', 'save-game-settings', Object.assign({}, Model.DEFAULTS, { player: Object.assign({}, Model.DEFAULTS.player, { walkSpeed: 5 }) }));
    assert.strictEqual(response.status, 200, 'API aceita uma nova versão válida');
    assert.strictEqual(fs.readdirSync(path.join(root, 'data', '.backup', 'gameplay-settings')).length, 2, 'API guarda cada cópia anterior');
    fs.writeFileSync(path.join(root, 'data', 'gameplay-settings.json'), '{ inválido');
    response = await request(port, 'GET', 'game-settings');
    assert.strictEqual(response.data.invalid, true, 'API detecta arquivo inválido sem ocultar a condição');
    console.log('game-settings: validação, personagem padrão e API OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
