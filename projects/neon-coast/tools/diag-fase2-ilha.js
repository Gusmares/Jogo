'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), path = require('path');
const root = path.join(__dirname, '..');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-f2-diag'));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
  const errs = [];
  win.webContents.on('console-message', ev => {
    if (ev.level >= 2) errs.push(String(ev.message || '').slice(0, 500));
  });
  const timer = setTimeout(() => {
    console.log(JSON.stringify({ timeout: true, errs: errs.slice(-40) }, null, 2));
    app.exit(5);
  }, 180000);
  win.webContents.once('did-finish-load', async () => {
    try {
      const r = await win.webContents.executeJavaScript(`new Promise((resolve) => {
        const t0 = performance.now();
        const t = setInterval(() => {
          const st = typeof started !== 'undefined' && started;
          const hf = typeof WORLD_HEIGHTFIELD !== 'undefined' && !!WORLD_HEIGHTFIELD;
          if (st && hf) {
            clearInterval(t);
            resolve({
              ok: true,
              inland: !!(typeof InlandWater !== 'undefined' && InlandWater.ready),
              lakes: (typeof InlandWater !== 'undefined' && InlandWater.lakes) ? InlandWater.lakes.length : 0,
              rivers: (typeof InlandWater !== 'undefined' && InlandWater.rivers) ? InlandWater.rivers.length : 0,
              stat: window.INLAND_WATER_STAT || null,
              legacy: !!(typeof LEGACY_CITY !== 'undefined' && LEGACY_CITY),
              map: (typeof MAPDATA !== 'undefined' && MAPDATA.__file) || null
            });
          } else if (performance.now() - t0 > 150000) {
            clearInterval(t);
            resolve({
              ok: false,
              reason: 'timeout',
              hf: typeof WORLD_HEIGHTFIELD !== 'undefined' && !!WORLD_HEIGHTFIELD,
              started: !!(typeof started !== 'undefined' && started),
              inlandType: typeof InlandWater
            });
          }
        }, 300);
      })`);
      console.log(JSON.stringify({ r, errs: errs.slice(-40) }, null, 2));
      clearTimeout(timer);
      app.exit(r.ok ? 0 : 2);
    } catch (e) {
      console.log(JSON.stringify({ execFail: String(e && e.message || e), errs: errs.slice(-40) }, null, 2));
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
