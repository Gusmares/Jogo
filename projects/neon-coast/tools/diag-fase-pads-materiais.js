/* Diagnóstico rápido materiais do herói.
   npx --no-install electron projects/neon-coast/tools/diag-fase-pads-materiais.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-pads', 'materiais'
);
fs.mkdirSync(outDir, { recursive: true });

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-pads-diag-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
  const logs = [];
  win.webContents.on('console-message', ev => logs.push({ level: ev.level, msg: String(ev.message || '').slice(0, 400) }));
  const timer = setTimeout(() => { console.log('DIAG TIMEOUT'); app.exit(5); }, 120000);

  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise((r, bad) => {
        const t0 = performance.now();
        const t = setInterval(() => {
          if (typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD) {
            if (paused) paused = false;
            clearInterval(t); setTimeout(r, 1500);
          } else if (performance.now() - t0 > 90000) { clearInterval(t); bad(new Error('mapa')); }
        }, 200);
      })`);

      const info = await win.webContents.executeJavaScript(`(async () => {
        const out = {
          HumanoMat: typeof HumanoMat,
          CabeloFios: typeof CabeloFios,
          Humano: typeof Humano,
          actorBefore: !!(player && player.actor),
          humanoBefore: !!(player && player.actor && player.actor.humano)
        };
        let err = null;
        try {
          out.attach = await Humano.attachPlayer(Humano.PRESET_JOGADOR);
        } catch (e) { err = String(e && e.stack || e); out.attach = false; }
        out.err = err;
        out.actorAfter = !!(player && player.actor);
        out.humanoAfter = !!(player && player.actor && player.actor.humano);
        out.meshes = player.actor && player.actor.meshes ? player.actor.meshes.length : 0;
        const kinds = {};
        if (player.actor && player.actor.group) player.actor.group.traverse(o => {
          if (!o.material || !o.material.userData) return;
          const k = o.material.userData.humanoMat || (o.material.userData.hairShell ? 'shell' : null);
          if (k) kinds[k] = (kinds[k] || 0) + 1;
        });
        out.kinds = kinds;
        /* força 1 frame pra pegar erro de shader */
        try {
          if (typeof frame === 'function') {
            const T = (typeof last !== 'undefined' ? last : performance.now()) + 16;
            frame(T);
          }
        } catch (e) { out.frameErr = String(e && e.message || e); }
        return out;
      })()`);

      fs.writeFileSync(path.join(outDir, 'diag.json'), JSON.stringify({ info, logs: logs.slice(0, 40) }, null, 2));
      console.log(JSON.stringify({ info, logs: logs.filter(l => l.level >= 2 || /Humano|error|WebGL|Shader/i.test(l.msg)).slice(0, 20) }, null, 2));
      clearTimeout(timer);
      app.exit(info.humanoAfter ? 0 : 2);
    } catch (e) {
      console.error('DIAG FALHOU', e && e.message || e);
      fs.writeFileSync(path.join(outDir, 'diag-error.json'), JSON.stringify({ error: String(e && e.message || e), logs }, null, 2));
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
