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
      const ld = document.getElementById('sceneLoading');
      if (ld) ld.hidden = true;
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
    const raw = await win.webContents.executeJavaScript(`(() => {
      if (typeof paused !== 'undefined') paused = false;
      if (typeof started !== 'undefined') started = true;
      const ov = document.getElementById('overlay');
      if (ov) ov.style.display = 'none';
      const ld = document.getElementById('sceneLoading');
      if (ld) ld.hidden = true;
      document.body.classList.remove('in-menu');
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
      const dir = new THREE.Vector3();
      camera.getWorldDirection(dir);
      return JSON.stringify({
        png: out.toDataURL('image/png'),
        cam: [camera.position.x, camera.position.y, camera.position.z],
        dir: [dir.x, dir.y, dir.z],
        sum, w, h
      });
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
            if (wb && typeof started !== 'undefined' && started && !loading && !(ld && !ld.hidden)) { clearInterval(t); setTimeout(r, 600); }
            else if (performance.now() - t0 > 90000) { clearInterval(t); bad(new Error('agua nao montou')); }
          } catch (e) { clearInterval(t); bad(e); }
        }, 250);
      })`);

      await win.webContents.executeJavaScript(`window.__wbCentro = id => {
        const meshes = WaterBodies.malhas().filter(m => m.name.indexOf(id) >= 0);
        let sx=0,sy=0,sz=0,n=0,minZ=1e9,maxZ=-1e9,minX=1e9,maxX=-1e9;
        meshes.forEach(m => { const p=m.geometry.attributes.position; if(!p) return; for (let i=0;i<p.count;i++){ const x=p.getX(i),y=p.getY(i),z=p.getZ(i); sx+=x; sy+=y; sz+=z; n++; if(z<minZ)minZ=z; if(z>maxZ)maxZ=z; if(x<minX)minX=x; if(x>maxX)maxX=x; } });
        return { x:sx/Math.max(1,n), y:sy/Math.max(1,n), z:sz/Math.max(1,n), n, minZ, maxZ, minX, maxX };
      }; 0`);
      const bounds = JSON.parse(await win.webContents.executeJavaScript(`(() => {
        const meshes = WaterBodies.malhas();
        let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9,minY=1e9,maxY=-1e9,n=0,vis=0;
        meshes.forEach(m => { if (m.visible) vis++; const p=m.geometry.attributes.position; if(!p) return; for (let i=0;i<p.count;i+=8){ const x=p.getX(i),y=p.getY(i),z=p.getZ(i); if(x<minX)minX=x; if(x>maxX)maxX=x; if(z<minZ)minZ=z; if(z>maxZ)maxZ=z; if(y<minY)minY=y; if(y>maxY)maxY=y; n++; } });
        const L = WaterBodies.lakes[0], R = WaterBodies.rivers[0];
        const probe = (x,z) => ({ x, z, h: Hq(x,z), above: Hq(x,z) - (L ? L.waterY : 0) });
        return JSON.stringify({ vis, n, minX, maxX, minZ, maxZ, minY, maxY, lake: L && [L.x, L.waterY, L.z, L.rx, L.rz], river: R && [R.x, R.waterY, R.z], samples: L ? [probe(L.x,L.z), probe(L.x,L.z+16), probe(L.x,L.z+26), probe(L.x,L.z+31)] : [] });
      })()`));
      console.log('BOUNDS ' + JSON.stringify(bounds));

      const pose = async (src, n) => {
        await win.webContents.executeJavaScript(`(() => { ${src} })()`);
        await frames(n || 24);
      };
      const aim = (extra) => `
        camera.fov = 46;
        camera.updateProjectionMatrix();
        ${extra}
      `;
      await pose(aim(`
        const L = WaterBodies.lakes[0];
        if (typeof player !== 'undefined' && player) { player.x = L.x + 90; player.y = L.waterY + 4; player.z = L.z + 90; if (player.position) player.position.set(player.x, player.y, player.z); if (player.mesh) player.mesh.visible = false; }
        const c = window.__wbCentro('lago');
        const sx = typeof sunDir !== 'undefined' ? sunDir.x : -0.3;
        const sy = typeof sunDir !== 'undefined' ? Math.abs(sunDir.y) : 0.84;
        const sz = typeof sunDir !== 'undefined' ? sunDir.z : 0.45;
        const len = Math.hypot(sx, sy * 0.62, sz) || 1;
        const vx = sx / len, vy = -(sy * 0.62) / len, vz = sz / len;
        window.__camHook = () => {
          const fx = c.x, fy = c.y, fz = c.maxZ - 2.4;
          const dist = 4.4;
          camera.position.set(fx - vx * dist, fy - vy * dist, fz - vz * dist);
          camera.lookAt(fx, fy - 0.2, fz);
          if (typeof camTarget !== 'undefined') camTarget.set(fx, fy, fz);
        };
      `), 70);
      await png('volume-raso.png');

      await pose(aim(`
        const c = window.__wbCentro('lago');
        const L = WaterBodies.lakes[0];
        const posts = (typeof StreetLights !== 'undefined' && StreetLights.fixas) ? StreetLights.fixas : [];
        let pole = null, best = 1e9;
        for (let i = 0; i < posts.length; i++) {
          const p = posts[i];
          if (!p || p[3]) continue;
          const ex = (p[0] - L.x) / L.rx, ez = (p[2] - L.z) / L.rz;
          const e = ex * ex + ez * ez;
          if (e < 0.35 || e > 1.15 || p[2] < L.z) continue;
          const d = Math.abs(e - 0.82) + Math.abs(p[2] - (L.z + L.rz * 0.75)) * 0.02;
          if (d < best) { best = d; pole = p; }
        }
        window.__pole = pole;
        const px = pole ? pole[0] : c.x + 8;
        const pz = pole ? pole[2] : c.maxZ - 1.5;
        const dx = L.x - px, dz = L.z - pz;
        const dl = Math.hypot(dx, dz) || 1;
        window.__camHook = () => {
          camera.position.set(px + dx / dl * 3.4, c.y + 0.9, pz + dz / dl * 3.4);
          camera.lookAt(px, c.y + 0.05, pz);
          if (typeof camTarget !== 'undefined') camTarget.set(px, c.y + 0.4, pz);
        };
      `));
      await png('refracao-poste.png');

      await pose(aim(`
        const c = window.__wbCentro('lago');
        window.__camHook = () => {
          camera.position.set(c.x, c.y + 0.55, c.maxZ - 7);
          camera.lookAt(c.x, c.y + 0.4, c.z - 18);
          if (typeof camTarget !== 'undefined') camTarget.set(c.x, c.y, c.z - 8);
        };
      `));
      await png('fresnel-ceu-2.png');

      await pose(aim(`
        const c = window.__wbCentro('lago');
        window.__camHook = () => {
          camera.position.set(c.x + 0.5, c.y + 1.4, c.maxZ - 1.3);
          camera.lookAt(c.x + 1.6, c.y - 0.7, c.maxZ - 3.5);
          if (typeof camTarget !== 'undefined') camTarget.set(c.x + 1, c.y, c.maxZ - 2.5);
        };
      `));
      await png('caustica-sol.png');

      const info = await win.webContents.executeJavaScript(`(() => {
        const e = WaterBodies.estado();
        const gl = renderer.getContext();
        const arr = (renderer.info && renderer.info.programs) || [];
        const water = [];
        const shaderErr = [];
        for (let i = 0; i < arr.length; i++) {
          const p = arr[i];
          const key = String(p.cacheKey || '');
          const d = p.diagnostics || null;
          const vlog = d && d.vertexShader ? String(d.vertexShader.log || '') : '';
          const flog = d && d.fragmentShader ? String(d.fragmentShader.log || '') : '';
          const plog = d ? String(d.programLog || '') : '';
          const bad = /error/i.test(vlog) || /error/i.test(flog) || /error/i.test(plog) || (d && d.runnable === false);
          if (key.indexOf('uWbTime') >= 0 || key.indexOf('wbCaustic') >= 0) {
            let link = null, infoLog = '';
            try {
              if (p.program) {
                link = !!gl.getProgramParameter(p.program, gl.LINK_STATUS);
                infoLog = String(gl.getProgramInfoLog(p.program) || '');
              }
            } catch (err) { infoLog = String(err && err.message || err); }
            water.push({
              name: 'water-body-optica',
              typeName: p.name || '',
              link,
              programLog: infoLog.slice(0, 300),
              vertexLog: vlog.slice(0, 300),
              fragmentLog: flog.slice(0, 300),
              diagnostics: d ? 'present' : 'none'
            });
          }
          if (bad) shaderErr.push((p.name || 'shader') + ' ' + (vlog || flog || plog).slice(0, 180));
        }
        const meshes = WaterBodies.malhas().filter(m => m.visible);
        const mat0 = meshes[0] && meshes[0].material;
        const cur = mat0 ? renderer.properties.get(mat0).currentProgram : null;
        return {
          optica: e.optica, tilesVisible: e.tilesVisible, triangles: e.triangles,
          sun: typeof sunDir !== 'undefined' ? [sunDir.x, sunDir.y, sunDir.z] : null,
          linear: typeof POST !== 'undefined' ? !!POST.linear : null,
          cam: [camera.position.x, camera.position.y, camera.position.z],
          visibleMeshes: meshes.length,
          currentProgram: !!cur,
          waterProgram: water,
          shaderErr
        };
      })()`);
      const names = ['volume-raso.png', 'refracao-poste.png', 'fresnel-ceu-2.png', 'caustica-sol.png'];
      const files = names.map(n => {
        const p = shot(n);
        const ok = fs.existsSync(p) && fs.statSync(p).size > 8000;
        return { name: n, path: p, bytes: ok ? fs.statSync(p).size : 0, ok };
      });
      const waterOk = info && info.waterProgram && info.waterProgram.length > 0 && info.waterProgram.every(p => p.link === true && !/error/i.test((p.programLog || '') + (p.vertexLog || '') + (p.fragmentLog || '')));
      const payload = { info, files, waterOk, errors: errors.filter(e => /shader|uTime|water-body|1282/i.test(e)).slice(0, 12) };
      fs.writeFileSync(shot('optica-report.json'), JSON.stringify(payload, null, 2));
      console.log('INFO ' + JSON.stringify({ waterOk, waterProgram: info && info.waterProgram, shaderErr: info && info.shaderErr, files: files.map(f => f.ok + ' ' + f.bytes + ' ' + f.name) }));
      clearTimeout(timer);
      app.exit(waterOk && files.every(f => f.ok) ? 0 : 2);
      return;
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
