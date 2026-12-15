/* Evidência JOG-9 — chrome do editor Neon Engine.
   npx --no-install electron engine/tools/capture-fase-engine-ui.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const ENGINE = path.resolve(__dirname, '..');
const PROJECT = path.resolve(ENGINE, '..', 'projects', 'neon-coast');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-engine-ui'
);
const outDir = fs.existsSync(path.dirname(path.dirname(storeMedia))) ? storeMedia : path.join(__dirname, 'bench', 'fase-engine-ui');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-engine-ui-' + Date.now()));
  const P = require(path.join(ENGINE, 'tools', 'project.js'));
  const statics = require(path.join(ENGINE, 'tools', 'static-server.js'))(PROJECT, { '/__ed/': path.join(ENGINE, 'editor') });
  const api = require(path.join(ENGINE, 'app', 'engine-api.js'))({
    root: PROJECT, engine: ENGINE, desktop: true,
    recent: () => [], pick: async () => [], play: async () => {}, reveal: () => {}, abrirSite: () => {}, openProject: async () => false
  });
  const server = http.createServer((req, res) => { if (!api(req, res)) statics(req, res); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({
    width: 1600, height: 920, show: false, backgroundColor: '#17191d',
    webPreferences: { contextIsolation: true, backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', ev => {
    if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 200));
  });
  const timer = setTimeout(() => { console.log('ENGINE-UI TIMEOUT'); app.exit(5); }, 240000);

  win.webContents.once('did-finish-load', async () => {
    try {
      const boot = await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 120 && (typeof ED === 'undefined' || document.getElementById('edBoot')); i++)
          await new Promise(r => setTimeout(r, 500));
        if (typeof ED === 'undefined') return { ok: false, erro: 'boot' };
        /* fecha menus abertos; garante chrome principal */
        document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
        await new Promise(r => setTimeout(r, 800));
        return {
          ok: true,
          projeto: ED.project && ED.project.manifest && ED.project.manifest.name,
          objetos: ED.map && ED.map.objects ? ED.map.objects.length : 0,
          tabs: [...document.querySelectorAll('#edLeft .ed-tabs button')].map(b => b.textContent.trim()),
          topH: document.getElementById('edTop') && document.getElementById('edTop').getBoundingClientRect().height
        };
      })()`);
      if (!boot.ok) throw new Error(boot.erro || 'editor não montou');

      async function shot(name, fn) {
        if (fn) await win.webContents.executeJavaScript(`(${fn})()`);
        await new Promise(r => setTimeout(r, 400));
        fs.writeFileSync(path.join(outDir, name), (await win.webContents.capturePage()).toPNG());
      }

      await shot('editor-chrome.png', null);
      await shot('editor-menu-biblioteca.png', `() => {
        const d = document.querySelector('.ed-command-nav .ed-command-menu');
        if (d) d.open = true;
      }`);
      await shot('editor-painel-direito.png', `() => {
        document.querySelectorAll('details[open]').forEach(d => { d.open = false; });
        const right = document.getElementById('edRight');
        if (right) right.scrollTop = 0;
      }`);

      const payload = { ...boot, errors: errors.slice(0, 16), outDir, when: new Date().toISOString(), nota: 'JOG-9 chrome: tabs 2 col, transform ícone, marca teal, sem rosa' };
      fs.writeFileSync(path.join(outDir, 'fase-engine-ui-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: true, outDir, topH: boot.topH, tabs: boot.tabs }, null, 2));
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error('ENGINE-UI FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(path.join(outDir, 'editor-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/__ed/editor.html');
});
