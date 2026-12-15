/* Painel de preset dos corpos d'água no editor.
   npx --no-install electron projects/neon-coast/tools/capture-water-editor.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const root = path.join(__dirname, '..');
const engine = path.resolve(root, '..', '..', 'engine');
const mapFile = path.join(root, 'maps', 'vale-do-sul.json');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'water-bodies', 'optica'
);
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-water-editor-' + Date.now()));
  const statics = require(path.join(engine, 'tools', 'static-server.js'))(root, { '/__ed/': path.join(engine, 'editor') });
  const api = require(path.join(engine, 'app', 'engine-api.js'))({
    root, engine, desktop: true,
    recent: () => [], pick: async () => [], play: async () => {}, reveal: () => {}, abrirSite: () => {}, openProject: async () => false
  });
  const server = http.createServer((req, res) => { if (!api(req, res)) statics(req, res); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  const win = new BrowserWindow({
    width: 1680, height: 1000, show: true, backgroundColor: '#101820',
    webPreferences: { backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', (...args) => {
    try {
      const ev = args.find(a => a && typeof a === 'object' && (a.message || a.level != null)) || {};
      const msg = ev.message || args.map(a => (a && a.message) || (typeof a === 'string' ? a : '')).filter(Boolean).join(' ');
      const level = ev.level != null ? ev.level : args.find(a => typeof a === 'number');
      if (level >= 2) errors.push(String(msg).slice(0, 300));
    } catch (e) { errors.push(String(e && e.message || e)); }
  });
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 420000);
  const original = fs.readFileSync(mapFile);

  async function boot() {
    const info = await win.webContents.executeJavaScript(`(async () => {
      for (let i = 0; i < 160 && (typeof WB === 'undefined' || document.getElementById('edBoot')); i++)
        await new Promise(r => setTimeout(r, 500));
      if (typeof WB === 'undefined') return { ok: false, erro: 'boot' };
      return { ok: true, file: ED.file, n: (ED.map.waterBodies || []).length };
    })()`);
    if (!info.ok) throw new Error(info.erro || 'editor não montou');
    return info;
  }
  async function abrir(id) {
    return win.webContents.executeJavaScript(`(() => {
      document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
      wbSetOn(true);
      WB.sel = ${JSON.stringify(id)};
      const body = wbBody();
      wbHandles(true);
      wbFocar(body);
      renderInspector();
      const box = document.getElementById('edInspector');
      if (box) box.scrollTop = 0;
      const ler = nome => {
        const el = document.querySelector('[data-wb="' + nome + '"]');
        return el ? el.value : null;
      };
      return {
        id: body && body.id,
        nome: body && body.name,
        preset: ler('preset'),
        turbidity: ler('turbidity'),
        wave: ler('wave'),
        flow: ler('flow'),
        texto: (box && box.innerText || '').slice(0, 500)
      };
    })()`);
  }
  async function png(name) {
    await win.webContents.executeJavaScript(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    await new Promise(r => setTimeout(r, 900));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, name), img.toPNG());
  }
  async function agua() {
    return win.webContents.executeJavaScript(`(() => {
      const gl = renderer.getContext();
      const arr = (renderer.info && renderer.info.programs) || [];
      const water = [];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        const key = String(p.cacheKey || '');
        if (key.indexOf('uWbTime') < 0 && key.indexOf('wbCaustic') < 0) continue;
        const d = p.diagnostics || null;
        const vlog = d && d.vertexShader ? String(d.vertexShader.log || '') : '';
        const flog = d && d.fragmentShader ? String(d.fragmentShader.log || '') : '';
        let link = null, infoLog = '';
        try {
          if (p.program) {
            link = !!gl.getProgramParameter(p.program, gl.LINK_STATUS);
            infoLog = String(gl.getProgramInfoLog(p.program) || '');
          }
        } catch (err) { infoLog = String(err && err.message || err); }
        if ((p.name || '') !== 'ShaderMaterial' && infoLog.indexOf('ShaderMaterial') < 0 && key.indexOf('margem') >= 0) continue;
        water.push({ typeName: p.name || '', link, programLog: infoLog, vertexLog: vlog, fragmentLog: flog });
      }
      const shader = water.filter(p => p.typeName === 'ShaderMaterial');
      return { shader, vazio: shader.length > 0 && shader.every(p => p.link && !p.programLog && !p.vertexLog && !p.fragmentLog) };
    })()`);
  }

  try {
    await new Promise((ok, fail) => {
      win.webContents.once('did-finish-load', ok);
      win.webContents.once('did-fail-load', (_e, code, desc) => fail(new Error(desc || String(code))));
      win.loadURL('http://127.0.0.1:' + port + '/__ed/editor.html');
    });
    const aberto = await boot();
    const lago = await abrir('lago-mandirituba');
    await png('editor-preset-lago.png');
    const corrego = await abrir('corrego-mandiri');
    await png('editor-preset-corrego.png');
    const log = await agua();

    await abrir('lago-mandirituba');
    const gravou = await win.webContents.executeJavaScript(`(async () => {
      const inp = document.querySelector('[data-wb="turbidity"]');
      inp.focus();
      inp.value = '0.33';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      inp.blur();
      const ok = await edSave();
      const corpo = (ED.map.waterBodies || []).find(b => b.id === 'lago-mandirituba');
      return { ok, turbidity: corpo && corpo.preset && corpo.preset.turbidity, wave: corpo && corpo.preset && corpo.preset.wave, flow: corpo && corpo.preset && corpo.preset.flow };
    })()`);
    const disco = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
    const noDisco = (disco.waterBodies || []).find(b => b.id === 'lago-mandirituba');
    const rioDisco = (disco.waterBodies || []).find(b => b.id === 'corrego-mandiri');

    await new Promise((ok, fail) => {
      win.webContents.once('did-finish-load', ok);
      win.webContents.once('did-fail-load', (_e, code, desc) => fail(new Error(desc || String(code))));
      win.loadURL('http://127.0.0.1:' + port + '/__ed/editor.html');
    });
    await boot();
    const reaberto = await abrir('lago-mandirituba');

    const prova = {
      aberto,
      lago,
      corrego,
      gravou,
      disco: noDisco && noDisco.preset,
      rio: rioDisco && rioDisco.preset,
      reaberto,
      agua: log,
      erros: errors.slice(0, 12)
    };
    console.log('EDITOR ' + JSON.stringify(prova));
    const certo = lago.preset === 'lago' && lago.turbidity === '0.28' && lago.wave === '0.7' && lago.flow === null
      && corrego.preset === 'corrego' && corrego.turbidity === '0.95' && corrego.wave === '0.24' && corrego.flow === '1'
      && gravou.ok && gravou.turbidity === 0.33
      && noDisco && noDisco.preset && noDisco.preset.turbidity === 0.33 && noDisco.preset.wave === 0.7 && noDisco.preset.clarity === 0.9
      && rioDisco && rioDisco.preset && rioDisco.preset.turbidity === 0.95 && rioDisco.preset.flow === 1
      && reaberto.turbidity === '0.33'
      && log.vazio;
    fs.writeFileSync(mapFile, original);
    clearTimeout(timer);
    app.exit(certo ? 0 : 2);
  } catch (e) {
    console.error('EDITOR FALHOU', e && e.message ? e.message : e);
    try { fs.writeFileSync(path.join(outDir, 'editor-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
    try { fs.writeFileSync(mapFile, original); } catch (_) {}
    clearTimeout(timer);
    app.exit(4);
  }
});
