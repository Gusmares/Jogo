/* Evidência JOG-10 — chão após fix CSM no editor.
   npx --no-install electron engine/tools/capture-chao-branco-fix.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const ENGINE = path.resolve(__dirname, '..');
const PROJECT = path.resolve(ENGINE, '..', 'projects', 'neon-coast');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'chao-branco-fix'
);
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-chao-fix-' + Date.now()));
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
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 300000);

  win.webContents.once('did-finish-load', async () => {
    try {
      const info = await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 160 && (typeof ED === 'undefined' || document.getElementById('edBoot')); i++)
          await new Promise(r => setTimeout(r, 500));
        if (typeof ED === 'undefined') return { ok: false, erro: 'boot' };
        await new Promise(r => setTimeout(r, 6000));
        try {
          fly.x = -62; fly.y = 45; fly.z = 1784; fly.yaw = 0.15; fly.pitch = -0.55;
          if (typeof edCamApply === 'function') edCamApply();
        } catch (e) {}
        for (let i = 0; i < 12; i++) {
          if (typeof updateNeonCSM === 'function') updateNeonCSM();
          await new Promise(r => setTimeout(r, 50));
        }
        await new Promise(r => setTimeout(r, 800));
        const dirs = scene.children.filter(o => o.isDirectionalLight).map(l => ({
          name: l.name, i: +l.intensity.toFixed(3), sh: !!l.castShadow, vis: !!l.visible
        }));
        const visShadow = dirs.filter(d => d.vis && d.sh).length;
        return {
          ok: true,
          csmOn: !!(window.NeonCSM && NeonCSM.on),
          visShadow,
          dirs,
          edHasCsmCall: !!(typeof updateNeonCSM === 'function')
        };
      })()`);
      fs.writeFileSync(path.join(outDir, 'depois.png'), (await win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(outDir, 'depois-report.json'), JSON.stringify({ ...info, when: new Date().toISOString() }, null, 2));
      console.log(JSON.stringify({ ok: info.ok, visShadow: info.visShadow, csmOn: info.csmOn, outDir }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && info.visShadow <= 1 ? 0 : 3);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/__ed/editor.html');
});
