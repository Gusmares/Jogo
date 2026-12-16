/* Queda do Córrego Mandiri até a cota do Lago Mandirituba.
   npx --no-install electron projects/neon-coast/tools/capture-creek-slope.js */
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
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-creek-slope-' + Date.now()));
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
  async function png(name) {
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
          if (along < 0.3 || along > 70) continue;
          const lat = Math.hypot(vx - dir.x * along, vy - dir.y * along, vz - dir.z * along);
          const raio = window.__esconderRaio || 3.6;
          if (lat < raio) {
            m.compose(p, q, new THREE.Vector3(0, 0, 0));
            o.setMatrixAt(i, m);
            mudou = true;
          }
        }
        if (mudou) o.instanceMatrix.needsUpdate = true;
        if (window.__boca && o.geometry && o.geometry.type === 'CylinderGeometry') {
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, m);
            m.decompose(p, q, s);
            if (Math.hypot(p.x - window.__boca[0], p.z - window.__boca[1]) < 55) {
              m.compose(p, q, new THREE.Vector3(0, 0, 0));
              o.setMatrixAt(i, m);
              o.instanceMatrix.needsUpdate = true;
            }
          }
        }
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
      return JSON.stringify({ png: out.toDataURL('image/png'), cam: [camera.position.x, camera.position.y, camera.position.z], dir: [dir.x, dir.y, dir.z], sum, w, h });
    })()`);
    const data = JSON.parse(raw);
    fs.writeFileSync(shot(name), Buffer.from(data.png.replace(/^data:image\/png;base64,/, ''), 'base64'));
    const r = n => Math.round(n * 100) / 100;
    console.log('SHOT ' + name + ' cam ' + JSON.stringify(data.cam.map(r)) + ' dir ' + JSON.stringify(data.dir.map(r)) + ' sum ' + data.sum);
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
        const body = (MAPDATA.waterBodies || []).find(b => b.id === 'corrego-mandiri');
        const pts = body.spline;
        const ys = rio.perfil || [];
        const amostras = pts.map((p, i) => {
          const s = WaterBodies.superficie(p[0], p[1]);
          return { i, x: p[0], z: p[1], perfil: ys[i], sup: s && +s.y.toFixed(3), id: s && s.id, solo: +Hq(p[0], p[1]).toFixed(2) };
        });
        const boca = pts[pts.length - 1];
        const dx = boca[0] - pts[0][0], dz = boca[1] - pts[0][1], dl = Math.hypot(dx, dz) || 1;
        const tx = dx / dl, tz = dz / dl;
        const transect = [];
        for (let t = -18; t <= 16; t += 2) {
          const x = boca[0] + tx * t, z = boca[1] + tz * t;
          const s = WaterBodies.superficie(x, z);
          transect.push({ t, solo: +Hq(x, z).toFixed(2), y: s ? +s.y.toFixed(3) : null, id: s ? s.id : null });
        }
        let fx = 0, fz = 0, n = 0, minY = 1e9, maxY = -1e9, aresta = 0, passo = 0, nyMin = 1;
        WaterBodies.malhas().forEach(m => {
          if (m.name.indexOf('corrego') < 0) return;
          const p = m.geometry.attributes.position, f = m.geometry.attributes.aFlow;
          const est = WaterBodies.estado();
          passo = (est.rivers[0] && est.rivers[0].step) || 0;
          for (let i = 0; i < p.count; i += 3) {
            const ax = p.getX(i), ay = p.getY(i), az = p.getZ(i);
            const bx = p.getX(i + 1), by = p.getY(i + 1), bz = p.getZ(i + 1);
            const cx = p.getX(i + 2), cy = p.getY(i + 2), cz = p.getZ(i + 2);
            aresta = Math.max(aresta, Math.hypot(ax - bx, ay - by, az - bz), Math.hypot(bx - cx, by - cy, bz - cz), Math.hypot(cx - ax, cy - ay, cz - az));
            const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const nl = Math.hypot(nx, ny, nz) || 1;
            nyMin = Math.min(nyMin, Math.abs(ny) / nl);
            if (ay < minY) minY = ay; if (ay > maxY) maxY = ay;
            fx += f.getX(i); fz += f.getY(i); n++;
          }
        });
        const fl = Math.hypot(fx, fz) || 1;
        const desce = ys.length > 1 && ys[0] > ys[ys.length - 1] + 0.8;
        const cola = Math.abs((ys[ys.length - 1] || 0) - lago.waterY) < 0.02;
        const margem = [];
        const vx = 86.43 - boca[0], vz = 2039.36 - boca[1], vl = Math.hypot(vx, vz) || 1;
        for (let t = 0; t <= 22; t += 2) {
          const x = boca[0] + vx / vl * t, z = boca[1] + vz / vl * t;
          const s = WaterBodies.superficie(x, z);
          margem.push({ t, solo: +Hq(x, z).toFixed(2), y: s ? +s.y.toFixed(3) : null, id: s ? s.id : null });
        }
        let sobre = 0;
        WaterBodies.malhas().forEach(m => {
          if (m.name.indexOf('corrego') < 0) return;
          const p = m.geometry.attributes.position;
          for (let i = 0; i < p.count; i += 3) {
            const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
            const z = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
            const u = (x - 104) / 48, v = (z - 2010) / 32;
            if (u * u + v * v < 0.98) sobre++;
          }
        });
        return JSON.stringify({
          lago: lago.waterY, boca: ys[ys.length - 1], perfil: ys, amostras, transect, margem, sobre,
          malha: { n, minY: +minY.toFixed(2), maxY: +maxY.toFixed(2), queda: +(maxY - minY).toFixed(2), passo, aresta: +aresta.toFixed(2), ny: +nyMin.toFixed(3) },
          fluxo: +((fx / fl) * (dx / dl) + (fz / fl) * (dz / dl)).toFixed(3),
          desce, cola, monotone: ys.every((y, i) => i === 0 || y <= ys[i - 1] + 0.001)
        });
      })()`);
      console.log('PROVA ' + prova);

      const pose = async (src, n) => {
        await win.webContents.executeJavaScript(`(() => { ${src} })()`);
        await frames(n || 20);
      };
      const soJuncao = process.argv.indexOf('juncao') >= 0;
      if (!soJuncao) await pose(`
        const ov = document.getElementById('overlay');
        if (ov) ov.style.display = 'none';
        const ld = document.getElementById('sceneLoading');
        if (ld) ld.hidden = true;
        document.body.classList.remove('in-menu');
        if (player.mesh) player.mesh.visible = false;
        player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
        scene.traverse(o => { if (o.name === 'capim rasteiro') o.visible = false; });
        const est = WaterBodies.estado();
        const rio = est.rivers[0], lago = est.lakes[0];
        const pts = (MAPDATA.waterBodies || []).find(b => b.id === 'corrego-mandiri').spline;
        const ys = rio.perfil;
        const ax = pts[0][0], az = pts[0][1], bx = pts[pts.length - 1][0], bz = pts[pts.length - 1][1];
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
        const tx = dx / len, tz = dz / len, nx = -tz, nz = tx;
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          window.__boca = null;
          camera.near = 0.08;
          camera.fov = 16;
          camera.updateProjectionMatrix();
          camera.position.set(66.99, 26.19, 2044.58);
          camera.lookAt(66.99 - 0.43 * 12, 26.19 + 0.06 * 12, 2044.58 + 0.90 * 12);
          if (typeof camTarget !== 'undefined') camTarget.set(66.99 - 0.43 * 12, 26.19 + 0.06 * 12, 2044.58 + 0.90 * 12);
        };
      `, 24);
      if (!soJuncao) await png('corrego-queda.png');

      await pose(`
        const ov = document.getElementById('overlay');
        if (ov) ov.style.display = 'none';
        const ld = document.getElementById('sceneLoading');
        if (ld) ld.hidden = true;
        document.body.classList.remove('in-menu');
        const est = WaterBodies.estado();
        const lago = est.lakes[0];
        const pts = (MAPDATA.waterBodies || []).find(b => b.id === 'corrego-mandiri').spline;
        const ax = pts[0][0], az = pts[0][1], bx = pts[pts.length - 1][0], bz = pts[pts.length - 1][1];
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
        const tx = dx / len, tz = dz / len, nx = -tz, nz = tx;
        const y = lago.waterY;
        window.__camHook = () => {
          player.x = 400; player.z = 400; player.y = 50; player.vx = player.vz = player.vy = 0;
          if (player.mesh) player.mesh.visible = false;
          camera.near = 0.08;
          camera.fov = 54;
          camera.updateProjectionMatrix();
          window.__esconderRaio = 8;
          window.__boca = [bx, bz];
          camera.position.set(86.43, 26.82, 2039.36);
          camera.lookAt(86.43 - 0.91 * 12, 26.82 - 0.09 * 12, 2039.36 - 0.41 * 12);
          if (typeof camTarget !== 'undefined') camTarget.set(86.43 - 0.91 * 12, 26.82 - 0.09 * 12, 2039.36 - 0.41 * 12);
        };
      `, 24);
      await png('corrego-juncao.png');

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
          water.push({
            link,
            programLog: infoLog.slice(0, 200),
            vertexLog: d && d.vertexShader ? String(d.vertexShader.log || '').slice(0, 200) : '',
            fragmentLog: d && d.fragmentShader ? String(d.fragmentShader.log || '').slice(0, 200) : ''
          });
        }
        return { water };
      })()`);
      const waterOk = info.water.length > 0 && info.water.every(p => p.link === true && !p.programLog && !p.vertexLog && !p.fragmentLog);
      console.log('SHADER ' + JSON.stringify({ waterOk, n: info.water.length, logs: info.water }));
      console.log('ERR ' + JSON.stringify(errors.filter(e => /shader|water-bod/i.test(e)).slice(0, 6)));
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
