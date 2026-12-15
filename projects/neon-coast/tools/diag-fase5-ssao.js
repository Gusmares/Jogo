/* Diagnóstico Fase 5 — confirma shader AO + diferença forçada.
   npx --no-install electron projects/neon-coast/tools/diag-fase5-ssao.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-5-ssao'
);
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase5-diag-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
  const timer = setTimeout(() => app.exit(5), 200000);

  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise((r, bad) => {
        const t0 = performance.now();
        const t = setInterval(() => {
          if (typeof paused !== 'undefined' && paused && started) paused = false;
          if (typeof started !== 'undefined' && started && WORLD_HEIGHTFIELD) { clearInterval(t); setTimeout(r, 2500); }
          else if (performance.now() - t0 > 160000) { clearInterval(t); bad(new Error('timeout')); }
        }, 250);
      })`);

      const info = await win.webContents.executeJavaScript(`(() => {
        const fs = POST.mFinal.fragmentShader || '';
        const u = POST.mFinal.uniforms;
        return {
          hasScreenAO: fs.indexOf('screenAO') >= 0,
          hasWorldAO: fs.indexOf('worldAO') >= 0,
          hasDepthAO: fs.indexOf('depthAO') >= 0,
          ssaoFlag: POST.ssao,
          depth: !!POST.rt.depthTexture,
          uSSAO: u.uSSAO.value,
          uContact: u.uContact.value,
          near: camera.near, far: camera.far,
          shaderLen: fs.length
        };
      })()`);

      /* Intensidade absurda — se o multiply funciona, o close escurece nos cantos/contato. */
      await win.webContents.executeJavaScript(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 4, z = sp[2] + 2, y = Hq(x, z) + 1.0;
        player.x = x; player.y = y; player.z = z;
        if (player.position) player.position.set(x, y, z);
        camera.position.set(x - 1.8, y + 0.95, z + 2.4); camera.lookAt(x + 0.4, y + 0.12, z - 0.2);
        POST.ssao = true; POST.contact = true;
        POST.ssaoIntensity = 2.2; POST.contactIntensity = 2.5;
        POST.ssaoFloor = 0.05;
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        renderer.shadowMap.needsUpdate = true;
        let T = performance.now();
        for (let i = 0; i < 48; i++) { T += 1000/60; frame(T); }
      })()`);
      fs.writeFileSync(path.join(outDir, 'diag-ao-force.png'), (await win.webContents.capturePage()).toPNG());

      fs.writeFileSync(path.join(outDir, 'fase5-diag.json'), JSON.stringify(info, null, 2));
      console.log(JSON.stringify(info, null, 2));
      clearTimeout(timer);
      app.exit(info.hasScreenAO && info.depth ? 0 : 2);
    } catch (e) {
      console.error(e);
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
