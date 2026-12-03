'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const Model = require('../editor/game-logic-model.js');

const sample = { version: 1, rules: [
  { id: 'rule_first', name: 'Entrou na praça', enabled: true, trigger: { type: 'area_enter', x: 0, z: 0, radius: 10, once: true }, conditions: [{ type: 'money_min', value: 50 }, { type: 'in_vehicle', value: false }], actions: [{ type: 'money_add', amount: 25 }, { type: 'variable_set', name: 'opened', value: 1 }, { type: 'message', text: 'Bem-vindo' }] },
  { id: 'rule_second', name: 'Abrir entrega', enabled: true, trigger: { type: 'area_enter', x: 0, z: 0, radius: 10, once: true }, conditions: [{ type: 'variable_equals', name: 'opened', value: 1 }], actions: [{ type: 'start_delivery' }] },
  { id: 'rule_script', name: 'Executar script', enabled: true, trigger: { type: 'area_enter', x: 0, z: 0, radius: 10, once: true }, conditions: [], actions: [{ type: 'run_script', file: 'js/custom/porta.js' }] }
] };

assert.strictEqual(Model.validate(Model.DEFAULTS).ok, true, 'padrões validam');
assert.strictEqual(Model.validate(sample).ok, true, 'regras encadeadas validam');
for (const bad of [
  { version: 2, rules: [] },
  { version: 1, rules: [Object.assign({}, sample.rules[0], { trigger: { type: 'area_enter', x: 0, z: 0, radius: 0 } })] },
  { version: 1, rules: [Object.assign({}, sample.rules[0], { actions: [] })] },
  { version: 1, rules: [Object.assign({}, sample.rules[0], { actions: [{ type: 'run_script', file: 'js/fora.js' }] })] },
  { version: 1, rules: [sample.rules[0], sample.rules[0]] },
  { version: 1, rules: [Object.assign({}, sample.rules[0], { conditions: [{ type: 'unknown' }] })] }
]) assert.strictEqual(Model.validate(bad).ok, false, 'regra inválida deve ser bloqueada');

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-game-logic-'));
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..', '..', 'engine') });
  const server = http.createServer((req, res) => handle(req, res) || (res.writeHead(404).end()));
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    let response = await request(port, 'GET', 'game-logic'); assert.strictEqual(response.data.exists, false);
    response = await request(port, 'POST', 'save-game-logic', sample); assert.strictEqual(response.status, 200);
    response = await request(port, 'GET', 'game-logic'); assert.strictEqual(response.data.data.rules.length, 3);
    response = await request(port, 'POST', 'save-game-logic', { version: 1, rules: [{ ...sample.rules[0], trigger: { type: 'area_enter', x: 0, z: 0, radius: -5 } }] }); assert.strictEqual(response.status, 400);
    response = await request(port, 'POST', 'save-game-logic', { version: 1, rules: [] }); assert.strictEqual(response.status, 200);
    assert.strictEqual(fs.readdirSync(path.join(root, 'data', '.backup', 'gameplay-logic')).length, 1, 'salvamento cria backup anterior');

    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'neon-coast', 'js', 'gameplay', 'logic.js'), 'utf8');
    const messages = [], deliveries = []; let balance = 100;
    const context = { console, Map, Set, Math, Number, Promise, fetch: async file => file === 'data/gameplay-logic.json' ? ({ ok: true, json: async () => sample }) : ({ ok: true, text: async () => "api.message('Script ligado'); api.setVariable('custom', 7);" }), player: { x: 0, z: 0, car: null }, money: balance,
      wantedStars: () => 0, changeMoney: amount => { balance = Math.max(0, balance + amount); context.money = balance; }, toast: value => messages.push(value), newObjective: () => deliveries.push(true) };
    context.window = {}; vm.runInNewContext(source, context, { filename: 'logic.js' }); await context.window.NEON_GAME_LOGIC.ready;
    context.updateGameLogic(0.016);
    assert.strictEqual(balance, 125, 'ação altera saldo real do runtime'); assert.strictEqual(context.window.NEON_GAME_LOGIC.variables.opened, 1);
    assert.strictEqual(messages[0], 'Bem-vindo'); assert.strictEqual(deliveries.length, 1, 'regra encadeada inicia entrega');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.strictEqual(context.window.NEON_GAME_LOGIC.variables.custom, 7, 'script associado executa e altera variável pela API');
    assert(messages.includes('Script ligado'), 'script associado pode mostrar mensagem');
    context.updateGameLogic(0.016); assert.strictEqual(balance, 125, 'regra de uma vez não repete enquanto o jogador permanece na área');
    console.log('game-logic: 17 verificações OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
