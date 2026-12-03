// Fase 3C, de ponta a ponta: o jogo em ?test servido pela API do editor; massa e freio mudam com o carro andando e nada é salvo.
// Chamado por test-vehicle-registry.js numa CÓPIA do projeto: electron engine/tools/test-vehicle-live-game.js <projeto>
'use strict';
const { app, BrowserWindow } = require('electron');
const assert = require('assert'), fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || '');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  setTimeout(() => { console.log('SCRIPT TEMPO ESGOTADO'); app.exit(5); }, 200000);
  try {
    const catalog = JSON.parse(fs.readFileSync(path.join(root, 'assets/catalog.json'), 'utf8')).vehicles;
    const ID = ['vw_gol', ...catalog.filter(v => v.kind === 'car').map(v => v.id)]
      .find(id => fs.existsSync(path.join(root, 'assets/models', id, 'model.json')) && !fs.existsSync(path.join(root, 'data/vehicles', id + '.json')));
    const files = () => ['data/vehicles', 'data'].flatMap(dir => fs.readdirSync(path.join(root, dir)).filter(f => f.endsWith('.json'))
      .map(f => f + ':' + fs.readFileSync(path.join(root, dir, f), 'utf8'))).join('|');
    const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
    const statics = require('./static-server')(root);
    const server = http.createServer((req, res) => handle(req, res) || statics(req, res));
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    const before = files();
    const url = 'http://127.0.0.1:' + server.address().port;
    const command = (name, args) => fetch(url + '/__engine/vehicle-command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: name, args }) }).then(r => r.json());
    const win = new BrowserWindow({ width: 960, height: 600, show: false, webPreferences: { backgroundThrottling: false } });
    const page = code => win.webContents.executeJavaScript(code);
    const until = async (read, message) => {
      for (let i = 0; i < 600; i++) { const value = await read(); if (value) return value; await new Promise(ok => setTimeout(ok, 200)); }
      throw Error(message);
    };
    await win.loadURL(url + '/index.html?test=37,0.3,80,180&car=' + ID);
    await until(() => page(`typeof started !== 'undefined' && started && cars.some(c => c.modelId === '${ID}' && c.parked)`), 'o carro de teste não nasceu');
    /* anda e pausa, como quem volta para o editor */
    const moving = await page(`(() => {
      const c = cars.find(c => c.modelId === '${ID}' && c.parked); window.__c = c; paused = true; player.car = c;
      c.x = roadC(3) - 4.2; c.z = blockC(3); c.h = 0; c.physics = null;                 // rua livre
      for (let i = 0; i < 600; i++) advanceCarPhysics(c, CarPhysics.STEP, { throttle: i < 120 ? 0 : 1 });
      return { speed: c.speed, x: c.x, z: c.z, mass: c.physics.cfg.mass, brake: c.physics.cfg.brakeA }; })()`);
    assert(moving.speed > 5, 'o carro não andou: ' + moving.speed);
    await until(async () => (await command('vehicle.live-status')).windows.length, 'o jogo não se apresentou ao canal');
    const sent = await command('vehicle.live-apply', { id: ID, handling: { mass: moving.mass + 700, brakeDecel: 3 } });
    assert(sent.ok, sent.error);
    await until(() => page(`__c.physics.cfg.mass === ${moving.mass + 700}`), 'a massa nova não chegou');
    const after = await page(`({ speed: __c.speed, brake: __c.physics.cfg.brakeA, x: __c.x, z: __c.z })`);
    assert.strictEqual(after.brake, 3);
    assert.strictEqual(after.speed, moving.speed, 'a velocidade precisa ser mantida');
    assert(Math.hypot(after.x - moving.x, after.z - moving.z) < 0.5, 'o carro pulou de lugar');
    await until(async () => (await command('vehicle.live-status')).windows.some(w => w.applied >= sent.seq && w.cars >= 1), 'o jogo não confirmou');
    const driven = await page(`(() => { const v = __c.speed; for (let i = 0; i < 120; i++) advanceCarPhysics(__c, CarPhysics.STEP, { brake: 1 });
      renderCarPhysics(__c); return { lost: v - __c.speed, up: __c.physics.y - __c.physics.cfg.cg - carGroundHeight(__c.x, __c.z) }; })()`);
    assert(driven.lost > 2 && driven.lost < Math.min(5, moving.brake * 0.75) && Math.abs(driven.up) < 0.5, 'freio novo: ' + JSON.stringify(driven));
    assert.strictEqual(files(), before, 'nada pode ser salvo');
    /* reabrir o teste: volta ao que está salvo */
    await win.loadURL(url + '/index.html?test=37,0.3,80,180&car=' + ID);
    await until(() => page(`typeof started !== 'undefined' && started && cars.some(c => c.modelId === '${ID}' && c.parked)`), 'o carro não voltou');
    await new Promise(ok => setTimeout(ok, 1500));
    assert.strictEqual(await page(`(() => { const c = cars.find(c => c.modelId === '${ID}' && c.parked); return CarPhysics.configFor(c).mass; })()`), moving.mass);
    console.log('RESULTADO {"ok": true, "veiculo": "' + ID + '", "velocidade": ' + moving.speed.toFixed(1) + '}');
    app.exit(0);
  } catch (error) { console.log('SCRIPT FALHOU', error.message); app.exit(4); }
});
