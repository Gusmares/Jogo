/* Evidência — óptica da água na Vale do Sul.
   npx --no-install electron projects/neon-coast/tools/capture-water-optica.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const root = path.join(__dirname, '..');
const engine = path.resolve(root, '..', '..', 'engine');
const outDir = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'water-bodies', 'optica'
);
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
const shot = name => path.join(outDir, name);

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-water-optica-' + Date.now()));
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
      if (level >= 2 || /error|WaterBodies|optica|uncaught/i.test(String(msg))) errors.push(String(level) + ' ' + String(msg).slice(0, 500));
    } catch (e) { errors.push('log ' + e.message); }
  });
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 520000);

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
  async function png(name) {
    await reveal();
    const file = shot(name);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    console.log('SHOT ' + file);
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
            if (wb && typeof startGame === 'function' && (typeof started === 'undefined' || !started)) { try { startGame(); } catch (err) {} }
            if (wb && typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 800); }
            else if (performance.now() - t0 > 90000) { clearInterval(t); bad(new Error('agua nao montou')); }
          } catch (e) { clearInterval(t); bad(e); }
        }, 250);
      })`);

      const pose = async (src) => {
        await win.webContents.executeJavaScript(`(() => { ${src} })()`);
        await frames(28);
      };
      await pose(`
        const L = WaterBodies.lakes[0];
        if (typeof player !== 'undefined' && player) { player.x = L.x; player.y = L.waterY + 2; player.z = L.z + 90; if (player.position) player.position.set(L.x, L.waterY + 2, L.z + 90); }
        window.__camHook = () => {
          camera.position.set(L.x, L.waterY + 5.5, L.z + 16);
          camera.lookAt(L.x + 2, L.waterY - 0.3, L.z - 8);
          if (typeof camTarget !== 'undefined') camTarget.set(L.x, L.waterY, L.z);
        };
      `);
      await frames(50);
      await png('transmissao-rasa.png');

      await pose(`
        const L = WaterBodies.lakes[0];
        window.__camHook = () => {
          camera.position.set(L.x + 8, L.waterY + 3.6, L.z + 8);
          camera.lookAt(L.x + 12, L.waterY - 1.2, L.z - 2);
          if (typeof camTarget !== 'undefined') camTarget.set(L.x + 10, L.waterY, L.z);
        };
      `);
      await png('causticas.png');

      await pose(`
        const L = WaterBodies.lakes[0];
        window.__camHook = () => {
          camera.position.set(L.x, L.waterY + 1.7, L.z + 18);
          camera.lookAt(L.x, L.waterY + 0.45, L.z - 20);
          if (typeof camTarget !== 'undefined') camTarget.set(L.x, L.waterY, L.z - 6);
        };
      `);
      await png('fresnel-glitter.png');

      await pose(`
        const L = WaterBodies.lakes[0];
        const sx = typeof sunDir !== 'undefined' ? sunDir.x : 0.2;
        const sy = typeof sunDir !== 'undefined' ? Math.abs(sunDir.y) : 0.7;
        const sz = typeof sunDir !== 'undefined' ? sunDir.z : 0.4;
        const len = Math.hypot(sx, sy, sz) || 1;
        const vx = sx / len, vy = -sy / len, vz = sz / len;
        const dist = 16;
        window.__camHook = () => {
          camera.position.set(L.x - vx * dist, L.waterY - vy * dist, L.z - vz * dist);
          camera.lookAt(L.x, L.waterY, L.z);
          if (typeof camTarget !== 'undefined') camTarget.set(L.x, L.waterY, L.z);
        };
      `);
      await png('brilho-sol.png');

      await pose(`
        const R = WaterBodies.rivers[0];
        window.__camHook = () => {
          camera.position.set(R.x + 2, R.waterY + 2.3, R.z + 5);
          camera.lookAt(R.x + 8, R.waterY - 0.4, R.z - 8);
          if (typeof camTarget !== 'undefined') camTarget.set(R.x + 4, R.waterY, R.z - 2);
        };
      `);
      await png('corrego-turbidez.png');

      const info = await win.webContents.executeJavaScript(`(() => {
        const e = WaterBodies.estado();
        return {
          optica: e.optica, tilesVisible: e.tilesVisible, triangles: e.triangles,
          sun: typeof sunDir !== 'undefined' ? [sunDir.x, sunDir.y, sunDir.z] : null,
          linear: typeof POST !== 'undefined' ? !!POST.linear : null,
          near: camera.near, far: camera.far
        };
      })()`);
      fs.writeFileSync(shot('optica-report.json'), JSON.stringify({ info, errors: errors.slice(0, 40) }, null, 2));
      console.log('INFO ' + JSON.stringify(info));

      if (process.env.SKIP_ED === '1') {
        clearTimeout(timer);
        app.exit(info && info.optica && info.optica.grab > 0 ? 0 : 2);
        return;
      }
      errors.length = 0;
      await new Promise((resolve, reject) => {
        win.webContents.once('did-finish-load', () => resolve());
        win.webContents.once('did-fail-load', (_e, code, desc) => reject(new Error(desc || String(code))));
        win.loadURL('http://127.0.0.1:' + port + '/__ed/editor.html');
      });
      const ed = await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 160 && (typeof ED === 'undefined' || document.getElementById('edBoot')); i++)
          await new Promise(r => setTimeout(r, 400));
        if (typeof ED === 'undefined' || typeof WaterBodies === 'undefined') return { ok: false };
        await new Promise(r => setTimeout(r, 1800));
        const L = WaterBodies.lakes[0];
        const px = L.x, py = L.waterY + 6.2, pz = L.z + 14;
        const lx = L.x + 2, ly = L.waterY - 0.3, lz = L.z - 10;
        const dx = lx - px, dy = ly - py, dz = lz - pz;
        const len = Math.hypot(dx, dy, dz) || 1;
        const pitch = Math.asin(Math.max(-1, Math.min(1, dy / len)));
        const cosP = Math.cos(pitch) || 1;
        const yaw = Math.atan2(-(dx / len) / cosP, -(dz / len) / cosP);
        fly.x = px; fly.y = py; fly.z = pz; fly.yaw = yaw; fly.pitch = pitch;
        if (typeof edCamApply === 'function') edCamApply();
        for (let i = 0; i < 30; i++) await new Promise(r => requestAnimationFrame(r));
        return { ok: true, optica: WaterBodies.estado().optica, cam: [camera.position.x, camera.position.y, camera.position.z], lake: [L.x, L.waterY, L.z] };
      })()`);
      await png('editor-optica.png');
      const payload = { info, ed, errors: errors.slice(0, 30) };
      fs.writeFileSync(shot('optica-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify(payload));
      clearTimeout(timer);
      app.exit(info && info.optica && info.optica.grab > 0 ? 0 : 2);
    } catch (e) {
      console.error('OPTICA FALHOU', e && e.message ? e.message : e);
      console.error('CONSOLE', JSON.stringify(errors.slice(0, 40)));
      try { fs.writeFileSync(shot('falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + port + '/index.html?map=maps/vale-do-sul.json&test=104,40,2060,200');
});
