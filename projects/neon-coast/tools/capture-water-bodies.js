/* Evidência — Water Body System na Vale do Sul (jogo + editor).
   npx --no-install electron projects/neon-coast/tools/capture-water-bodies.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const root = path.join(__dirname, '..');
const engine = path.resolve(root, '..', '..', 'engine');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'water-bodies'
);
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
const shot = name => path.join(outDir, name);

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-water-bodies-' + Date.now()));
  const statics = require(path.join(engine, 'tools', 'static-server.js'))(root, { '/__ed/': path.join(engine, 'editor') });
  const api = require(path.join(engine, 'app', 'engine-api.js'))({
    root, engine, desktop: true,
    recent: () => [], pick: async () => [], play: async () => {}, reveal: () => {}, abrirSite: () => {}, openProject: async () => false
  });
  const server = http.createServer((req, res) => { if (!api(req, res)) statics(req, res); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  const win = new BrowserWindow({
    width: 1440, height: 900, show: false, backgroundColor: '#17191d',
    webPreferences: { backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', (...args) => {
    try {
      const ev = args.find(a => a && typeof a === 'object' && (a.message || a.level != null)) || {};
      const msg = ev.message || args.map(a => (a && a.message) || (typeof a === 'string' ? a : '')).filter(Boolean).join(' ');
      const level = ev.level != null ? ev.level : args.find(a => typeof a === 'number');
      if (level >= 2 || /error|WaterBodies|uncaught/i.test(String(msg))) errors.push(String(level) + ' ' + String(msg).slice(0, 400));
    } catch (e) { errors.push('log ' + e.message); }
  });
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 300000);

  async function reveal() {
    await win.webContents.executeJavaScript(`(() => {
      if (typeof paused !== 'undefined') paused = false;
      if (typeof started !== 'undefined') started = true;
      const ov = document.getElementById('overlay');
      if (ov) ov.style.display = 'none';
      document.body.classList.remove('in-menu');
    })()`);
  }

  async function frames(n) {
    await win.webContents.executeJavaScript(`(() => {
      if (typeof frame !== 'function') return;
      let T = (typeof last !== 'undefined' ? last : performance.now());
      const old = DRAW && DRAW.cur ? DRAW.cur.streamMs : 0, oldMax = DRAW && DRAW.cur ? DRAW.cur.streamMax : 0;
      if (DRAW && DRAW.cur) { DRAW.cur.streamMs = 8; DRAW.cur.streamMax = 12; }
      for (let i = 0; i < ${n}; i++) { T += 1000 / 60; frame(T); }
      if (DRAW && DRAW.cur) { DRAW.cur.streamMs = old; DRAW.cur.streamMax = oldMax; }
    })()`);
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise((r, bad) => {
        const t0 = performance.now();
        const t = setInterval(() => {
          try {
            if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
            let wb = false;
            try { wb = typeof WaterBodies !== 'undefined' && WaterBodies.ready; } catch (err) { wb = false; }
            const ok = typeof started !== 'undefined' && started && wb;
            if (wb && typeof startGame === 'function' && (typeof started === 'undefined' || !started)) { try { startGame(); } catch (err) {} }
            if (ok || (wb && typeof started !== 'undefined' && started)) { clearInterval(t); setTimeout(r, 1200); }
            else if (performance.now() - t0 > 90000) {
              clearInterval(t);
              let info = '';
              try { info = JSON.stringify({ started: typeof started !== 'undefined' && !!started, est: (typeof WaterBodies !== 'undefined' && WaterBodies.estado) ? WaterBodies.estado() : null }); } catch (err) { info = String(err && err.message || err); }
              bad(new Error('agua nao montou ' + info));
            }
          } catch (e) { clearInterval(t); bad(e); }
        }, 250);
      })`);
      const report = await win.webContents.executeJavaScript(`(() => WaterBodies.estado())()`);
      const levels = (report.levels || []).map(l => l.level);
      const distinct = levels.length >= 2 && Math.abs(levels[0] - levels[1]) > 0.12;
      await win.webContents.executeJavaScript(`(() => {
        const L = WaterBodies.lakes[0];
        const x = L.x - 18, z = L.z + 36, y = L.waterY + 1.35;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(L.x - 28, L.waterY + 11, L.z + 46);
        camera.lookAt(L.x + 6, L.waterY, L.z);
      })()`);
      await frames(70);
      await reveal();
      fs.writeFileSync(shot('lago-mandirituba.png'), (await win.webContents.capturePage()).toPNG());

      await win.webContents.executeJavaScript(`(() => {
        const L = WaterBodies.lakes[0];
        camera.position.set(L.x + 16, L.waterY + 3.2, L.z + 8);
        camera.lookAt(L.x + 22, L.waterY, L.z);
      })()`);
      await frames(36);
      await reveal();
      fs.writeFileSync(shot('lago-margem-exclusao.png'), (await win.webContents.capturePage()).toPNG());

      await win.webContents.executeJavaScript(`(() => {
        const R = WaterBodies.rivers[0];
        const x = R.x, z = R.z, y = R.waterY + 1.2;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; }
        camera.position.set(x - 16, y + 8, z + 22);
        camera.lookAt(x, y, z - 8);
      })()`);
      await frames(40);
      await reveal();
      fs.writeFileSync(shot('corrego-mandiri.png'), (await win.webContents.capturePage()).toPNG());

      const gpu = await win.webContents.executeJavaScript(`(() => {
        const r = renderer.info;
        return { calls: r.render.calls, triangles: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures };
      })()`);
      const gameOk = report.ready && report.lakes.length >= 1 && report.rivers.length >= 1 && report.triangles > 80 && distinct && (report.connectivity || []).length >= 1;
      fs.writeFileSync(shot('jogo-report.json'), JSON.stringify({ report, gpu, distinct, errors: errors.slice(0, 30) }, null, 2));

      errors.length = 0;
      await new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', () => resolve());
        win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error(desc || String(code))));
        win.loadURL('http://127.0.0.1:' + port + '/__ed/editor.html');
      });
      const ed = await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 160 && (typeof ED === 'undefined' || document.getElementById('edBoot')); i++)
          await new Promise(r => setTimeout(r, 400));
        if (typeof ED === 'undefined' || typeof WaterBodies === 'undefined') return { ok: false, erro: 'editor' };
        await new Promise(r => setTimeout(r, 2500));
        const L = WaterBodies.lakes[0];
        fly.x = L.x - 30; fly.y = L.waterY + 22; fly.z = L.z + 48; fly.yaw = 0.35; fly.pitch = -0.55;
        if (typeof edCamApply === 'function') edCamApply();
        if (typeof wbSetOn === 'function') wbSetOn(true);
        for (let i = 0; i < 20; i++) await new Promise(r => requestAnimationFrame(r));
        const est = WaterBodies.estado();
        return { ok: !!est.ready, triangles: est.triangles, tiles: est.tiles, levels: est.levels, painel: !!document.getElementById('edWater'), sel: typeof WB !== 'undefined' ? WB.sel : null };
      })()`);
      fs.writeFileSync(shot('editor-lago.png'), (await win.webContents.capturePage()).toPNG());
      const payload = { gameOk, ed, errors: errors.slice(0, 30), outDir };
      fs.writeFileSync(shot('water-bodies-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify(payload, null, 2));
      clearTimeout(timer);
      app.exit(gameOk && ed && ed.ok ? 0 : 2);
    } catch (e) {
      console.error('WATER FALHOU', e && e.message ? e.message : e);
      console.error('CONSOLE', JSON.stringify(errors.slice(0, 40)));
      try { fs.writeFileSync(shot('falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shot('water-bodies-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + port + '/index.html?map=maps/vale-do-sul.json&test=104,40,2060,200');
});
