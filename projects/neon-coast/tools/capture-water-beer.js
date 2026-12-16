/* Absorção por profundidade. Não grava corrego-queda.png nem corrego-juncao.png.
   npx --no-install electron projects/neon-coast/tools/capture-water-beer.js */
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
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-water-beer-' + Date.now()));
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
      if (level >= 2 || /error|uncaught/i.test(String(msg))) errors.push(String(level) + ' ' + String(msg).slice(0, 400));
    } catch (e) { errors.push('log ' + e.message); }
  });
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 180000);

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
  async function png(file) {
    const raw = await win.webContents.executeJavaScript(`(() => {
      if (typeof frame === 'function') frame((typeof last !== 'undefined' ? last : performance.now()) + 16);
      if (player && player.mesh) player.mesh.visible = false;
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      const cam = camera.position;
      const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
      scene.traverse(o => {
        if (o.name === 'capim rasteiro') o.visible = false;
        if (!o.isInstancedMesh) return;
        let mudou = false;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          m.decompose(p, q, s);
          if (s.x < 0.02 && s.y < 0.02) continue;
          const vx = p.x - cam.x, vy = p.y - cam.y, vz = p.z - cam.z;
          const along = vx * dir.x + vy * dir.y + vz * dir.z;
          if (along < 0.3 || along > 40) continue;
          const lat = Math.hypot(vx - dir.x * along, vy - dir.y * along, vz - dir.z * along);
          if (lat < 4) {
            m.compose(p, q, new THREE.Vector3(0, 0, 0));
            o.setMatrixAt(i, m);
            mudou = true;
          }
        }
        if (mudou) o.instanceMatrix.needsUpdate = true;
      });
      if (typeof frame === 'function') frame((typeof last !== 'undefined' ? last : performance.now()) + 16);
      const gl = renderer.getContext();
      gl.finish();
      const c = renderer.domElement;
      const w = c.width, h = c.height;
      const pix = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pix);
      let sum = 0;
      for (let i = 0; i < pix.length; i += 16) sum += pix[i] + pix[i + 1] + pix[i + 2];
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      const ctx = out.getContext('2d');
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) img.data.set(pix.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
      ctx.putImageData(img, 0, 0);
      camera.getWorldDirection(dir);
      return JSON.stringify({ png: out.toDataURL('image/png'), cam: [camera.position.x, camera.position.y, camera.position.z], dir: [dir.x, dir.y, dir.z], sum });
    })()`);
    const data = JSON.parse(raw);
    fs.writeFileSync(file, Buffer.from(data.png.replace(/^data:image\/png;base64,/, ''), 'base64'));
    const r = n => Math.round(n * 100) / 100;
    console.log('SHOT ' + path.basename(file) + ' cam ' + JSON.stringify(data.cam.map(r)) + ' dir ' + JSON.stringify(data.dir.map(r)) + ' sum ' + data.sum);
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
            const loading = typeof SceneRuntime !== 'undefined' && SceneRuntime.loading;
            const ld = document.getElementById('sceneLoading');
            if (wb && typeof started !== 'undefined' && started && !loading && !(ld && !ld.hidden)) { clearInterval(t); setTimeout(r, 500); }
            else if (performance.now() - t0 > 90000) { clearInterval(t); bad(new Error('agua nao montou')); }
          } catch (e) { clearInterval(t); bad(e); }
        }, 250);
      })`);
      await frames(8);
      const prova = await win.webContents.executeJavaScript(`(() => {
        const est = WaterBodies.estado();
        const rio = est.rivers[0], lago = est.lakes[0];
        return JSON.stringify({ perfil: rio.perfil, lago: lago.waterY, boca: rio.perfil[rio.perfil.length - 1] });
      })()`);
      console.log('PROVA ' + prova);
      const pose = async (src) => {
        const antes = await win.webContents.executeJavaScript(`(() => { ${src}; const t = typeof window.__camHook; if (window.__camHook) window.__camHook(camera); return t + ' ' + camera.position.x.toFixed(2) + ',' + camera.position.y.toFixed(2) + ',' + camera.position.z.toFixed(2); })()`);
        console.log('POSE ' + antes);
        await frames(6);
        const depois = await win.webContents.executeJavaScript(`(() => camera.position.x.toFixed(2)+','+camera.position.y.toFixed(2)+','+camera.position.z.toFixed(2))()`);
        console.log('DEPOIS ' + depois);
      };
      const base = `
        const ov = document.getElementById('overlay');
        if (ov) ov.style.display = 'none';
        const ld = document.getElementById('sceneLoading');
        if (ld) ld.hidden = true;
        document.body.classList.remove('in-menu');
        player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
        if (player.mesh) player.mesh.visible = false;
        scene.traverse(o => { if (o.name === 'capim rasteiro') o.visible = false; });
        camera.near = 0.08;
      `;
      const soLeite = process.argv.indexOf('leitoso') >= 0;
      if (!soLeite) {
      await pose(base + `
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          camera.near = 0.08; camera.fov = 52; camera.updateProjectionMatrix();
          camera.position.set(120, 26.7, 2034);
          camera.lookAt(138, 25.4, 2026);
          if (typeof camTarget !== 'undefined') camTarget.set(138, 25.4, 2026);
        };
      `);
      await png(shot('lago-raso.png'));
      await pose(base + `
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          camera.near = 0.08; camera.fov = 48; camera.updateProjectionMatrix();
          camera.position.set(104, 26.8, 2038);
          camera.lookAt(104, 25.0, 1995);
          if (typeof camTarget !== 'undefined') camTarget.set(104, 25.0, 1995);
        };
      `);
      await png(shot('lago-fundo.png'));
      }
      await pose(base + `
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          camera.near = 0.08; camera.fov = 30; camera.updateProjectionMatrix();
          camera.position.set(29.6, 32.35, 2140);
          camera.lookAt(33.2, 30.7, 2118);
          if (typeof camTarget !== 'undefined') camTarget.set(33.2, 30.7, 2118);
        };
      `);
      await png(shot('corrego-leitoso.png'));
      if (!soLeite) {
      await pose(base + `
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          camera.near = 0.08; camera.fov = 54; camera.updateProjectionMatrix();
          camera.position.set(86.43, 26.82, 2039.36);
          camera.lookAt(86.43 - 0.91 * 12, 26.82 - 0.09 * 12, 2039.36 - 0.41 * 12);
          if (typeof camTarget !== 'undefined') camTarget.set(86.43 - 0.91 * 12, 26.82 - 0.09 * 12, 2039.36 - 0.41 * 12);
        };
      `);
      await png(path.join(__dirname, '_boca.png'));
      }
      const info = await win.webContents.executeJavaScript(`(() => {
        const gl = renderer.getContext();
        const arr = (renderer.info && renderer.info.programs) || [];
        const water = [];
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          const key = String(p.cacheKey || '');
          if (key.indexOf('uWbTime') < 0 && key.indexOf('wbCaustic') < 0) continue;
          const d = p.diagnostics || null;
          let link = null, infoLog = '';
          try {
            if (p.program) {
              link = !!gl.getProgramParameter(p.program, gl.LINK_STATUS);
              infoLog = String(gl.getProgramInfoLog(p.program) || '');
            }
          } catch (err) { infoLog = String(err && err.message || err); }
          water.push({ link, programLog: infoLog.slice(0, 200), vertexLog: d && d.vertexShader ? String(d.vertexShader.log || '').slice(0, 200) : '', fragmentLog: d && d.fragmentShader ? String(d.fragmentShader.log || '').slice(0, 200) : '' });
        }
        return { water };
      })()`);
      const waterOk = info.water.length > 0 && info.water.every(p => p.link === true && !p.programLog && !p.vertexLog && !p.fragmentLog);
      console.log('SHADER ' + JSON.stringify({ waterOk, n: info.water.length, logs: info.water }));
      clearTimeout(timer);
      app.exit(waterOk ? 0 : 2);
    } catch (e) {
      console.error('FALHOU', e && e.stack ? e.stack : e);
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + port + '/index.html?map=maps/vale-do-sul.json&test=52,40,2082,200');
});
