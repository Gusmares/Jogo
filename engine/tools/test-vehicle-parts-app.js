// Fase 5A numa CÓPIA do projeto (chamado por test-vehicle-registry.js): peças e aparência pelo Studio e no jogo (br_vincent).
//   electron engine/tools/test-vehicle-parts-app.js <projeto> [--shots=<pasta para capturas>]
'use strict';
const { app, BrowserWindow } = require('electron');
const assert = require('assert'), fs = require('fs'), http = require('http'), path = require('path');
const root = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || '');
const shots = (process.argv.find(a => a.startsWith('--shots=')) || '').slice(8) || process.env.NEON_SHOTS || '';
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});

const ID = 'br_vincent', sleep = ms => new Promise(ok => setTimeout(ok, ms));
const step = text => console.log('[peças] SCRIPT ' + text);
let url = '';
function open(width = 1600, height = 900) {
  const win = new BrowserWindow({ width, height, useContentSize: true, show: false, webPreferences: { backgroundThrottling: false } });
  win.errors = [];
  win.webContents.on('console-message', ev => { if (ev.level === 'error') { win.errors.push(ev.message); console.log('[jogo]', ev.message); } });
  win.page = code => win.webContents.executeJavaScript(code);
  win.until = async (code, message, tries = 600) => {
    for (let i = 0; i < tries; i++) { const value = await win.page(code).catch(() => null); if (value) return value; await sleep(200); }
    throw Error(message);
  };
  return win;
}
async function capture(win, name) {
  if (!shots) return;
  fs.mkdirSync(shots, { recursive: true });
  let image;
  for (let i = 0; i < 3; i++) {
    await sleep(700);
    win.webContents.invalidate();
    await win.page('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    image = await win.webContents.capturePage();
  }
  fs.writeFileSync(path.join(shots, name + '.png'), image.toPNG());
}
/* carroceria e pintura montadas; depois amassa o carro e confere que o ajuste de shader continua */
const LOOK = `(async () => {
  const c = cars.find(c => c.modelId === '${ID}' && c.parked) || cars.find(c => c.modelId === '${ID}');
  const type = await loadVehicleType('${ID}'), man = type.man, paint = man.materials.findIndex(m => m.paint);
  const inside = man.materials.findIndex(m => /interior/i.test(m.tex || ''));
  const out = { parts: (man.bodyParts || []).length, fx: c.mesh.userData.hiList[0].material[paint].customProgramCacheKey(),
    verts: type.geo.body.attributes.position.count, fileVerts: man.meshes.body.verts, interior: inside < 0 ? null : '#' + type.mats[inside].color.getHexString() };
  if (out.parts && typeof ensureDeform === 'function' && ensureDeform(c)) {
    const material = c.mesh.userData.hiList[0].material[paint];
    out.dented = material.vehFx ? material.customProgramCacheKey().slice(-out.fx.length) : '';
  }
  return out;
})()`;
/* carro de teste parado, medido depois de 3 s de física; "side" põe a câmera de lado */
const MEASURE = `(async () => {
  const c = cars.find(c => c.modelId === '${ID}' && c.parked) || cars.find(c => c.modelId === '${ID}');
  paused = true;
  for (let i = 0; i < 360; i++) advanceCarPhysics(c, CarPhysics.STEP, { park: true });
  renderCarPhysics(c);
  const type = await loadVehicleType('${ID}'), wheels = c.mesh.userData.wheels, paint = type.man.materials.findIndex(m => m.paint);
  const body = c.mesh.userData.hiList[0];
  return { mass: c.physics.cfg.mass, radius: c.physics.wheels.map(w => w.r), visual: wheels.map(w => w.radius), set: type.man.wheels[0].set,
    ride: c.y - Hq(c.x, c.z), paint: '#' + body.material[paint].color.getHexString(), shared: body.material[paint] === type.mats[paint], parts: type.man.parts || [] };
})()`;
const PHOTO = `(() => { const c = cars.find(c => c.modelId === '${ID}' && c.parked) || cars.find(c => c.modelId === '${ID}');
  $('overlay').style.display = 'none'; player.mesh.visible = false;
  const side = new THREE.Vector3(Math.cos(c.h), 0, -Math.sin(c.h));
  window.__photo = () => { camera.position.set(c.x + side.x * 5.2 + Math.sin(c.h) * 2.4, c.mesh.position.y + 1.5, c.z + side.z * 5.2 + Math.cos(c.h) * 2.4); camera.lookAt(c.x, c.mesh.position.y + .6, c.z); renderer.setRenderTarget(null); renderer.render(scene, camera); };
  window.updateCamera = () => {}; __photo(); return true; })()`;
async function gameState(query, name, id = ID) {
  const code = text => text.split("'" + ID + "'").join("'" + id + "'");
  const game = open(1280, 720);
  await game.loadURL(url + '/index.html?test=37,0.3,80,180&car=' + query);
  await game.until(`typeof started !== 'undefined' && started && cars.some(c => c.modelId === '${id}')`, 'carro não nasceu');
  await sleep(1500);
  const state = await game.page(code(MEASURE));
  await game.page(code(PHOTO));
  if (shots) {
    await sleep(800);
    fs.mkdirSync(shots, { recursive: true });
    const data = await game.page(`__photo(); renderer.domElement.toDataURL('image/png')`);
    fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
  state.look = await game.page(code(LOOK));
  if (shots && state.look.parts) {                                   // segunda foto depois da batida
    await sleep(800);
    const data = await game.page(`__photo(); renderer.domElement.toDataURL('image/png')`);
    fs.writeFileSync(path.join(shots, name + '-batido.png'), Buffer.from(data.split(',')[1], 'base64'));
  }
  assert.deepStrictEqual(game.errors, [], 'erros no jogo');
  game.destroy();
  return state;
}

app.whenReady().then(async () => {
  try {
    if (!fs.existsSync(path.join(root, 'assets/models', ID, 'model.json')) || fs.existsSync(path.join(root, 'data/vehicles', ID + '.json'))) {
      console.log('RESULTADO {"ok": true, "pulado": "sem ' + ID + ' limpo"}'); app.exit(0); return;
    }
    const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
    const statics = require('./static-server')(root, { '/__ed/': path.resolve(__dirname, '../editor') });
    const server = http.createServer((req, res) => handle(req, res) || statics(req, res));
    await new Promise(ok => server.listen(0, '127.0.0.1', ok));
    url = 'http://127.0.0.1:' + server.address().port;
    const definition = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'data/vehicles', ID + '.json'), 'utf8')); } catch (e) { return null; } };

    const stock = await gameState(ID, 'jogo-original');
    assert(!stock.parts.length && stock.set === 0 && stock.shared === false, JSON.stringify(stock));

    const editor = open();
    await editor.loadURL(url + '/__ed/editor.html');
    await editor.until(`typeof openVehicleInspector === 'function' && typeof ED !== 'undefined' && !document.getElementById('edBoot') && ED.models.length > 0`, 'editor não abriu');
    const ready = () => editor.until(`!!document.querySelector('.vi-dialog [data-act="close"]:not([disabled])') && !!document.querySelector('.vs-tree [data-key="parts"]') && !document.querySelector('.vi-status').textContent`, 'Studio');
    const panel = label => `document.querySelector('.vs-panel [aria-label="${label}"]')`;
    const choose = async (label, value) => {
      await editor.until(`!!${panel(label)}`, 'campo ' + label, 100);
      /* lista que chega depois (imagens enviadas): espera a opção existir */
      await editor.until(`(() => { const c = ${panel(label)}; return !!c && (c.tagName !== 'SELECT' || [...c.options].some(o => o.value === '${value}')); })()`, 'opção ' + value + ' em ' + label, 100);
      await editor.page(`(() => { const c = ${panel(label)}; c.value = '${value}'; c.dispatchEvent(new Event('change')); return true; })()`);
      await sleep(300);
      await ready();
    };
    const log = () => editor.page(`document.querySelector('.vs-log').textContent`);
    await editor.page(`openVehicleInspector('${ID}'); true`);
    await ready();
    await editor.page(`document.querySelector('.vs-tree [data-key="parts"]').click(); true`);
    await editor.until(`!!${panel('Rodas')}`, 'painel de peças', 100);
    const options = await editor.page(`[...${panel('Rodas')}.options].map(o => [o.value, o.disabled])`);
    assert.deepStrictEqual(options.filter(([v]) => v === 'rodas_altas' || v === 'rodas_aro_grande'), [['rodas_altas', true], ['rodas_aro_grande', false]]);
    assert(!definition(), 'abrir não grava');
    await choose('Rodas', 'rodas_aro_grande');
    assert.strictEqual(definition().parts.wheels, 'rodas_aro_grande', await log());
    await editor.until(`/Pouca folga|encosta/.test(document.querySelector('.vs-panel').textContent)`, 'aviso de interferência', 100);
    await capture(editor, 'studio-pecas');
    step('instalar ok');
    await editor.page(`document.querySelector('.vs-tree [data-key="appearance"]').click(); true`);
    await choose('Cor da pintura', '#c01818');
    await choose('Acabamento', 'metallic');
    await choose('Cor das rodas (aro)', '#e0a020');
    await choose('Cor do vidro', '#102030').catch(() => step('sem vidro neste modelo'));
    assert.deepStrictEqual(definition().appearance.paint, { color: '#c01818', finish: 'metallic' }, await log());
    await capture(editor, 'studio-aparencia');
    /* voltar à carroceria: a edição do modelo continua com a roda original */
    await editor.page(`document.querySelector('.vs-tree [data-key="root"]').click(); true`);
    await capture(editor, 'studio-modelo');
    const tuned = await gameState(ID, 'jogo-pecas');
    assert.strictEqual(tuned.mass, stock.mass + 24);
    assert(tuned.radius.every(r => r === .42) && tuned.visual.every(r => r === .42), JSON.stringify(tuned));
    assert(tuned.set === 'PT' && tuned.paint === '#c01818' && tuned.shared, JSON.stringify(tuned));
    assert(tuned.ride > stock.ride + .02, 'o carro sobe com a roda maior: ' + stock.ride + ' -> ' + tuned.ride);
    step('jogo ok');
    /* desfazer pelo Studio e remover a peça */
    await editor.page(`document.querySelector('[data-act="undo"]').click(); true`);
    await sleep(300); await ready();
    await editor.page(`document.querySelector('.vs-tree [data-key="parts"]').click(); true`);
    await choose('Rodas', '');
    assert(!definition().parts, await log());

    /* fase 5B: carroceria, perolizado, adesivo, interior e variante */
    await choose('Para-choque dianteiro', 'parachoque_diant_labio');
    await choose('Para-choque traseiro', 'parachoque_tras_sem');
    await choose('Capô', 'capo_carbono');
    await choose('Aerofólio', 'aerofolio_alto');
    assert.deepStrictEqual(definition().parts, { frontBumper: 'parachoque_diant_labio', rearBumper: 'parachoque_tras_sem', hood: 'capo_carbono', spoiler: 'aerofolio_alto' }, await log());
    await capture(editor, 'studio-carroceria');
    step('carroceria ok');
    await editor.page(`document.querySelector('.vs-tree [data-key="appearance"]').click(); true`);
    await choose('Cor da pintura', '#c01818');
    await choose('Acabamento', 'pearl');
    await choose('Reflexo do perolizado', '#40b0ff');
    await choose('Desenho do adesivo', 'stripes');
    await choose('Cor do adesivo', '#f4f4f4');
    await choose('Cor do interior', '#8a5a2c');
    /* envio de imagem e troca de textura pelo mesmo caminho da tela */
    const uploaded = await editor.page(`(async () => { const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
      x.fillStyle = '#ffd000'; x.fillRect(20, 14, 216, 22); x.fillStyle = '#101010'; x.font = 'bold 24px Arial'; x.fillText('NEON COAST', 56, 33);
      return await edApi('vehicle-texture', { name: 'lateral teste.png', data: c.toDataURL('image/png') }); })()`);
    assert.strictEqual(uploaded.file, 'lateral_teste.png');
    assert(await editor.page(`!!document.querySelector('.vs-panel [aria-label="Textura badge"]')`), 'texturas do modelo');
    await capture(editor, 'studio-pintura-5b');
    await editor.page(`document.querySelector('.vs-tree [data-key="variant"]').click(); true`);
    await editor.page(`(() => { const p = document.querySelector('.vs-panel'); p.querySelector('[aria-label="Nome da nova variante"]').value = 'Jetta Esportivo';
      [...p.querySelectorAll('button')].find(b => b.textContent === 'Criar variante').click(); return true; })()`);
    const variant = () => { try { return JSON.parse(fs.readFileSync(path.join(root, 'data/vehicles/jetta_esportivo.json'), 'utf8')); } catch (e) { return null; } };
    await sleep(1500); await ready();
    assert.strictEqual(variant()?.base, ID, await log());
    await editor.page(`document.querySelector('.vs-tree [data-key="appearance"]').click(); true`);
    await choose('Desenho do adesivo', 'image');
    await choose('Imagem do adesivo', 'lateral_teste.png');
    await choose('Cor da pintura', '#101418');
    await editor.page(`document.querySelector('.vs-tree [data-key="variant"]').click(); true`);
    await editor.until(`document.querySelectorAll('.vs-diff').length >= 3`, 'diferenças da variante', 100);
    await capture(editor, 'studio-variante');
    await editor.page(`document.querySelector('.vs-diff[data-path="appearance.paint.color"] button').click(); true`);
    await sleep(400); await ready();
    assert(!variant().appearance.paint, 'cor voltou a ser herdada');
    step('variante ok');
    const body = await gameState(ID, 'jogo-carroceria');
    assert(body.mass !== stock.mass && body.paint === '#c01818', JSON.stringify(body));
    assert(body.look.parts === 4 && body.look.fx === 'vfx1p' && body.look.verts > body.look.fileVerts && body.look.interior === '#8a5a2c', JSON.stringify(body.look));
    assert(body.look.dented === 'vfx1p', 'o adesivo continua depois da batida: ' + JSON.stringify(body.look));
    const child = await gameState('jetta_esportivo', 'jogo-variante', 'jetta_esportivo');
    assert(child.look.fx === 'vfx5p' && child.paint === '#c01818' && child.look.parts === 4, JSON.stringify(child));
    assert.deepStrictEqual(editor.errors, [], 'erros no editor');
    editor.destroy();
    console.log('RESULTADO {"ok": true, "pecas": "instalar, aparência, jogo, desfazer, remover"}');
    app.exit(0);
  } catch (error) { console.log('SCRIPT FALHOU', error.message, error.stack.split('\n')[1]); app.exit(4); }
});
