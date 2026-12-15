/* Evidência Fase 2 — vegetação + água inland na ILHA (vale-do-sul).
   npx --no-install electron projects/neon-coast/tools/capture-fase2-ilha.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-2-vegetacao-agua'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'fase-2-vegetacao-agua');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase2-profile-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => { if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 240)); });
  const timer = setTimeout(() => { console.log('FASE2 TIMEOUT'); app.exit(5); }, 240000);

  async function waitReady() {
    return win.webContents.executeJavaScript(`new Promise((r, bad) => {
      const t0 = performance.now();
      const t = setInterval(() => {
        try {
          if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
          const ok = typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD
            && typeof InlandWater !== 'undefined' && InlandWater.ready;
          if (ok) { clearInterval(t); setTimeout(r, 2800); }
          else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('ilha não iniciou')); }
        } catch (e) { clearInterval(t); bad(e); }
      }, 250);
    })`);
  }

  async function cam(script) {
    await win.webContents.executeJavaScript(script);
    await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      const report = await win.webContents.executeJavaScript(`(() => {
        const inland = InlandWater;
        const lakes = (inland.lakes || []).map(L => ({ id: L.id, x: L.x, z: L.z, waterY: L.waterY, rx: L.rx, rz: L.rz }));
        const rivers = (inland.rivers || []).map(R => ({ id: R.id, waterY: R.waterY }));
        const stat = window.INLAND_WATER_STAT || inland.stats || null;
        let capim = null;
        try {
          if (typeof capimRasteiro !== 'undefined' && capimRasteiro.est) {
            capim = { criados: capimRasteiro.est.criados, faltam: capimRasteiro.est.faltam, msMax: Number(capimRasteiro.est.msMax) || 0 };
          }
        } catch (e) {}
        return {
          ok: lakes.length >= 1 && !LEGACY_CITY,
          hf: !!WORLD_HEIGHTFIELD,
          legacy: !!LEGACY_CITY,
          lakes, rivers, stat, capim,
          map: (MAPDATA && MAPDATA.__file) || null,
          spawn: (MAPDATA && MAPDATA.spawn) || null
        };
      })()`);

      await cam(`(() => {
        const L = InlandWater.lakes[0];
        const x = L.x - 24, z = L.z + 40, y = L.waterY + 1.4;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x + 16, y + 7, z + 26); camera.lookAt(L.x, L.waterY + 0.2, L.z);
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          const old = DRAW && DRAW.cur ? DRAW.cur.streamMs : 0, oldMax = DRAW && DRAW.cur ? DRAW.cur.streamMax : 0;
          if (DRAW && DRAW.cur) { DRAW.cur.streamMs = 8; DRAW.cur.streamMax = 12; }
          for (let i = 0; i < 90; i++) { T += 1000 / 60; frame(T); }
          if (DRAW && DRAW.cur) { DRAW.cur.streamMs = old; DRAW.cur.streamMax = oldMax; }
        }
      })()`);
      fs.writeFileSync(shotName('ilha-lago-mandirituba.png'), (await win.webContents.capturePage()).toPNG());

      await cam(`(() => {
        const L = InlandWater.lakes[0];
        const x = L.x - 6, z = L.z + 58, y = L.waterY + 1.1;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x + 4, y + 2.8, z + 12); camera.lookAt(L.x, L.waterY, L.z);
        if (typeof frame === 'function') { let T = (typeof last !== 'undefined' ? last : performance.now()); for (let i = 0; i < 40; i++) { T += 1000 / 60; frame(T); } }
      })()`);
      fs.writeFileSync(shotName('ilha-mato-beira-lago.png'), (await win.webContents.capturePage()).toPNG());

      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 14, z = sp[2] + 10, y = Hq(x, z) + 1.15;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 12, y + 4.2, z + 16); camera.lookAt(x + 10, y + 0.8, z - 4);
        if (typeof frame === 'function') { let T = (typeof last !== 'undefined' ? last : performance.now()); for (let i = 0; i < 48; i++) { T += 1000 / 60; frame(T); } }
      })()`);
      fs.writeFileSync(shotName('ilha-spawn-mato.png'), (await win.webContents.capturePage()).toPNG());

      const gpu = await win.webContents.executeJavaScript(`(() => {
        const r = typeof renderer !== 'undefined' ? renderer.info : null;
        return r ? { calls: r.render.calls, triangles: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures } : null;
      })()`);

      const payload = { ...report, gpu, errors: errors.slice(0, 24), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName('fase2-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: report.ok, outDir, lakes: report.lakes, rivers: report.rivers, roadside: report.stat && report.stat.roadside, gpu }, null, 2));
      clearTimeout(timer);
      app.exit(report.ok ? 0 : 2);
    } catch (e) {
      console.error('FASE2 FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase2-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
