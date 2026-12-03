// Fase 4C, a fatia inteira numa CÓPIA do projeto (chamado por test-vehicle-registry.js):
//   importar -> editar -> validar -> salvar -> spawn -> dirigir -> testar -> reabrir
// mais cada estação da pista no jogo, a telemetria (rodapé, gravação, exportação, comparação) e o item "Pista de testes" do Studio.
//   electron engine/tools/test-vehicle-slice.js <projeto> [--shots=<pasta para capturas>]
'use strict';
const { app, BrowserWindow } = require('electron');
const assert = require('assert'), fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || '');
const shots = (process.argv.find(a => a.startsWith('--shots=')) || '').slice(8) || process.env.NEON_SHOTS || '';
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});

const ID = 'fatia_teste', sleep = ms => new Promise(ok => setTimeout(ok, ms));
const step = text => console.log('[fatia] SCRIPT ' + text);
let server = null, url = '';
/* "ligar a engine": API nova (memória zerada), como depois de reiniciar */
async function boot() {
  if (server) { server.closeAllConnections(); await new Promise(ok => server.close(ok)); }
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
  const statics = require('./static-server')(root, { '/__ed/': path.resolve(__dirname, '../editor') });
  server = http.createServer((req, res) => handle(req, res) || statics(req, res));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  url = 'http://127.0.0.1:' + server.address().port;
}
const command = (name, args) => fetch(url + '/__engine/vehicle-command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ command: name, args }) }).then(r => r.json());
const ok = async (name, args) => { const result = await command(name, args); assert(result.ok, name + ': ' + result.error + ' ' + JSON.stringify(result.issues || '')); return result; };
function open(width = 1600, height = 900) {
  const win = new BrowserWindow({ width, height, useContentSize: true, show: false, webPreferences: { backgroundThrottling: false } });
  win.errors = [];
  win.webContents.on('console-message', ev => { if (ev.level === 'error') { win.errors.push(ev.message); console.log('[jogo]', ev.message); } });
  win.page = code => win.webContents.executeJavaScript(code);
  win.until = async (code, message, tries = 900) => {
    for (let i = 0; i < tries; i++) { const value = await win.page(code).catch(() => null); if (value) return value; await sleep(200); }
    throw Error(message);
  };
  return win;
}
async function capture(win, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  let image;
  for (let i = 0; i < 3; i++) {                                       // janela escondida: a primeira captura pode trazer um quadro velho
    await sleep(700);
    win.webContents.invalidate();
    await win.page('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    image = await win.webContents.capturePage();
  }
  fs.writeFileSync(path.join(shots, name + '.png'), image.toPNG());
}
const ready = id => `typeof TestTrack !== 'undefined' && started && TestTrack.car?.modelId === '${id}' && player.car === TestTrack.car`;
/* dirige com o teclado, em passos de física (o laço da tela fica pausado) */
const DRIVE = `window.__drive = (seconds, keysFor) => {
  paused = true;
  for (let i = 0; i < Math.round(seconds * 120); i++) {
    const c = player.car, want = keysFor(c, i / 120);
    for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space']) keys[k] = !!want[k];
    stepCars(CarPhysics.STEP);
  }
  for (const k in keys) keys[k] = false;
  renderCarPhysics(player.car);
  const c = player.car, p = c.physics;
  return { x: c.x - TestTrack.ORIGIN.x, z: c.z - TestTrack.ORIGIN.z, kmh: c.speed * 3.6, surface: p.surface, grounded: p.grounded, up: p.y - p.cfg.cg - carGroundHeight(c.x, c.z), mass: p.cfg.mass };
}; true`;
const show = win => win.page(`paused = false; true`);

app.whenReady().then(async () => {
  setTimeout(() => { console.log('SCRIPT TEMPO ESGOTADO'); app.exit(5); }, 280000);
  try {
    await boot();
    /* 1. importar */
    const file = path.join(root, 'fixture/carro.glb');
    await ok('vehicle.import', { file, id: ID, displayName: 'Carro da fatia' });
    assert(fs.existsSync(path.join(root, 'assets/models', ID, 'model.json')));
    step('importar ok');
    /* 2. editar (handling e colisão) e 4/5. escala pela reimportação */
    const dims = () => JSON.parse(fs.readFileSync(path.join(root, 'assets/models', ID, 'model.json'), 'utf8')).dims;
    const before = dims(), imported = JSON.parse(fs.readFileSync(path.join(root, 'assets/models', ID, 'import.json'), 'utf8'));
    await ok('vehicle.reimport', { id: ID, scale: imported.settings.scale * 1.1 });
    assert(Math.abs(dims().len / before.len - 1.1) < .02, 'escala pela reimportação: ' + before.len + ' -> ' + dims().len);
    await ok('vehicle.model-data', { id: ID, colliders: { radius: .9, halfLength: 1.1 }, handling: { mass: 1600, maxForce: 7000 } });
    step('editar ok');
    /* 3. validar */
    const report = await ok('vehicle.validate', { id: ID });
    assert.strictEqual(report.counts.error, 0, JSON.stringify(report.issues));
    step('validar ok (' + report.counts.warning + ' aviso(s))');
    /* 4. salvar: passou pelos comandos, está no disco */
    await ok('vehicle.update', { id: ID, patch: { status: 'ready' } });
    const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'data/vehicles', ID + '.json'), 'utf8'));
    assert.strictEqual(saved().handling.mass, 1600);
    step('salvar ok');
    /* 5. spawn: sem janela devolve o endereço da pista */
    const spawn = await ok('vehicle.spawn', { id: ID, station: 'aceleracao' });
    assert(spawn.delivered === 0 && spawn.url.includes('track=aceleracao'), JSON.stringify(spawn));
    assert.strictEqual((await command('vehicle.spawn', { id: 'nao_existe' })).ok, false);
    assert.strictEqual((await command('vehicle.spawn', { id: ID, station: 'lua' })).ok, false);
    const game = open();
    await game.webContents.session.clearCache();
    await game.loadURL(url + '/' + spawn.url);
    await game.until(ready(ID), 'o carro não nasceu na pista');
    await game.page(DRIVE);
    assert.strictEqual(await game.page(`TestTrack.station_.id + ':' + !!document.getElementById('vtelemetry')`), 'aceleracao:true');
    step('spawn ok');
    /* 6. dirigir, gravando */
    const record = async seconds => {
      await game.page(`TestTrack.restart(); paused = true; VehicleTelemetry.start()`);
      const moved = await game.page(`__drive(${seconds}, () => ({ KeyW: true }))`);
      await game.page(`__drive(6, c => ({ KeyS: c.speed > 1, Space: c.speed <= 1 }))`);
      await game.page(`VehicleTelemetry.stop(); true`);
      await game.until(`VehicleTelemetry.saved.startsWith('salva:')`, 'a gravação não foi salva', 100).catch(async e => { throw Error(e.message + ': ' + await game.page(`JSON.stringify([VehicleTelemetry.saved, VehicleTelemetry.history.length, VehicleTelemetry.history.at(-1)?.rows.length, VehicleTelemetry.history.at(-1)?.summary])`)); });
      return { moved, name: await game.page(`VehicleTelemetry.history.at(-1).name`) };
    };
    const first = await record(10);
    assert(first.moved.kmh > 60 && first.moved.z > 60 && Math.abs(first.moved.up) < .5 && first.moved.mass === 1600, JSON.stringify(first.moved));
    await show(game); await sleep(800);
    assert((await game.page(`document.getElementById('vtelemetry').textContent`)).includes('Velocidade máxima'), 'rodapé sem o resumo');
    step('dirigir ok');
    /* 7. editar durante o teste (sem salvar) e comparar duas gravações */
    await ok('vehicle.live-apply', { id: ID, handling: { mass: 2600, maxForce: 7000 } });
    await game.until(`player.car.physics.cfg.mass === 2600`, 'ajuste ao vivo não chegou');
    const second = await record(10);
    assert.strictEqual(saved().handling.mass, 1600, 'ao vivo não grava');
    const compared = await ok('vehicle.telemetry', { compare: [first.name, second.name] });
    assert(compared.diff.t0to60 > .3, 'mais pesado precisa demorar mais: ' + JSON.stringify(compared.diff));
    assert(compared.a.summary.brakeDistance > 5 && compared.a.summary.maxCompression > 10, JSON.stringify(compared.a.summary));
    const live = await game.until(`fetch('__engine/vehicle-command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{"command":"vehicle.telemetry","args":{}}' }).then(r => r.json()).then(r => r.live.length && r)`, 'sem telemetria ao vivo na API', 50);
    assert(live.live[0].vehicle === ID && live.live[0].columns.length === live.live[0].row.length && live.recordings.length === 2);
    await ok('vehicle.live-apply', { id: ID, handling: { mass: 1600, maxForce: 7000 } });
    await game.until(`player.car.physics.cfg.mass === 1600`, 'volta ao salvo');
    step('testar ao vivo e comparar ok: 0-60 ' + compared.a.summary.t0to60 + ' -> ' + compared.b.summary.t0to60 + ' s');
    /* vehicle.spawn com a janela aberta troca a estação; depois cada estação é percorrida */
    const sent = await ok('vehicle.spawn', { id: ID, station: 'frenagem' });
    assert(sent.delivered >= 1 && !sent.opened, JSON.stringify(sent));
    await game.until(`TestTrack.station_?.id === 'frenagem' && ${ready(ID)}`, 'vehicle.spawn não chegou à janela');
    const lane = x => `c => ({ KeyW: c.speed < ${x}, KeyA: Math.atan2(Math.sin(c.h), Math.cos(c.h)) < -.01 || (TestTrack.station_.x - (c.x - TestTrack.ORIGIN.x)) > .5 && c.h < .03, KeyD: Math.atan2(Math.sin(c.h), Math.cos(c.h)) > .01 || (TestTrack.station_.x - (c.x - TestTrack.ORIGIN.x)) < -.5 && c.h > -.03 })`;
    for (const [station, seconds, speed, at] of [['aceleracao', 8, 40, 0], ['frenagem', 12, 40, 0], ['curva', 6, 8, 0], ['suspensao', 14, 13, 0], ['terra', 17, 9, 0], ['cidade', 4, 10, 0]]) {
      await game.page(`TestTrack.go('${station}').then(() => { paused = true; return true; })`);
      const end = await game.page(station === 'curva' ? `__drive(${seconds}, c => ({ KeyW: c.speed < 8, KeyA: Math.hypot(c.x - TestTrack.ORIGIN.x - 100, c.z - 120) > 29.7 }))` : `__drive(${seconds}, ${lane(speed)})`);
      assert(end.grounded >= 3 && Math.abs(end.up) < .8 && Number.isFinite(end.kmh), station + ': ' + JSON.stringify(end));
      if (station === 'suspensao') assert(end.z > 130, 'suspensão: ' + JSON.stringify(end));
      if (station === 'terra') assert(end.surface !== 'asfalto' && end.z > 100, 'terra: ' + JSON.stringify(end));
      if (station === 'cidade') assert(end.surface === 'asfalto', 'cidade: ' + JSON.stringify(end));
      step(station + ' ' + JSON.stringify({ z: Math.round(end.z), kmh: Math.round(end.kmh), piso: end.surface }));
      if (shots) {
        await game.page(`TestTrack.go('${station}').then(() => { paused = true; __drive(${station === 'curva' ? 2 : station === 'suspensao' ? 3.4 : station === 'terra' ? 5 : 1.5}, ${lane(9)}); paused = false; return true; })`);
        await capture(game, 'pista-' + station);
      }
    }
    if (shots) { game.setContentSize(1280, 720); await game.page(`TestTrack.go('suspensao').then(() => { paused = false; return true; })`); await capture(game, 'pista-1280'); }
    assert.deepStrictEqual(game.errors, [], 'erros no jogo');
    /* teste na bancada */
    const bench = await ok('vehicle.test', { id: ID });
    assert(bench.results && bench.vehicle, JSON.stringify(Object.keys(bench)));
    step('bancada ok');
    game.destroy();
    /* 8. reabrir: engine e jogo novos */
    await boot();
    const again = open();
    await again.loadURL(url + '/index.html?test=37,0.3,80,180&car=' + ID + '&track=aceleracao');
    await again.until(ready(ID), 'não reabriu');
    const restored = await again.page(`({ mass: player.car.physics.cfg.mass, cr: player.car.cr, hl: player.car.hl, name: player.car.vehName })`);
    assert.deepStrictEqual(restored, { mass: 1600, cr: .9, hl: 1.1, name: 'Carro da fatia' });
    assert.strictEqual((await ok('vehicle.telemetry', { id: ID })).recordings.length, 2, 'gravações continuam depois de reabrir');
    again.destroy();
    step('reabrir ok');
    /* sem ?track o teste continua como antes: sem pista, sem rodapé */
    const plain = open(960, 600);
    await plain.loadURL(url + '/index.html?test=37,0.3,80,180&car=' + ID);
    await plain.until(`typeof started !== 'undefined' && started && cars.some(c => c.modelId === '${ID}' && c.parked)`, 'teste normal');
    assert.strictEqual(await plain.page(`TestTrack.active || !!document.getElementById('vtelemetry') || !!scene.getObjectByName('pista-de-testes')`), false);
    assert.strictEqual(await plain.page(`carGroundHeight(${6000}, 0)`), -12);
    plain.destroy();
    /* Studio: item "Pista de testes" com as estações, as gravações e a comparação */
    const editor = open();
    await editor.loadURL(url + '/__ed/editor.html');
    await editor.until(`typeof openVehicleInspector === 'function' && typeof ED !== 'undefined' && !document.getElementById('edBoot') && ED.models.length > 0`, 'editor não abriu', 600);
    await editor.page(`openVehicleInspector('${ID}'); true`);
    await editor.until(`!!document.querySelector('.vi-dialog .vs-tree [data-key="testlab"]') && !document.querySelector('.vi-status').textContent`, 'Studio');
    await editor.page(`document.querySelector('.vs-tree [data-key="testlab"]').click(); true`);
    await editor.until(`document.querySelectorAll('.vs-recordings li').length === 2`, 'gravações no Studio', 100);
    assert.strictEqual(await editor.page(`document.querySelectorAll('[data-act="track"]').length`), 6);
    const drive = await editor.page(`(() => { const old = window.edPlay, got = []; window.edPlay = (...a) => got.push(a); document.querySelector('[data-station="suspensao"]').click(); window.edPlay = old; return got[0]; })()`);
    assert.deepStrictEqual(drive, [ID, 'suspensao']);
    for (let i = 0; i < 2; i++) { await editor.page(`document.querySelectorAll('.vs-recordings input')[${i}].click(); true`); await sleep(100); }
    await editor.until(`!!document.querySelector('[data-role="telemetry-compare"]') && !!document.querySelector('.vs-chart')`, 'comparação no Studio', 100);
    await capture(editor, 'studio-pista');
    await editor.page(`document.querySelector('.vs-chart').scrollIntoView(false); true`);
    await capture(editor, 'studio-comparacao');
    step('Studio ok');
    /* remover pelo comando (item 2 do checklist) */
    await ok('vehicle.remove', { id: ID, confirm: true });
    assert(!fs.existsSync(path.join(root, 'data/vehicles', ID + '.json')));
    console.log('RESULTADO {"ok": true, "fatia": "importar, editar, validar, salvar, spawn, dirigir, testar, reabrir"}');
    app.exit(0);
  } catch (error) { console.log('SCRIPT FALHOU', error.message, error.stack.split('\n')[1]); app.exit(4); }
});
