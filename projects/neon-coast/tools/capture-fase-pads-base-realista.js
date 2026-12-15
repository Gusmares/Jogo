/* Evidência Fase 7 — base Grab3D CC0 (realismo).
   npx --no-install electron projects/neon-coast/tools/capture-fase-pads-base-realista.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-pads', 'base-realista'
);
const outDir = fs.existsSync(path.dirname(path.dirname(storeMedia))) ? storeMedia : path.join(__dirname, 'bench', 'fase-pads-base-realista');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-pads-base-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => {
    const m = String(ev.message || '');
    if (ev.level >= 2 || /HumanoGrab|Grab3D|WebGL|error/i.test(m)) errors.push(m.slice(0, 280));
  });
  const timer = setTimeout(() => { console.log('PADS-BASE TIMEOUT'); app.exit(5); }, 320000);

  async function waitReady() {
    return win.webContents.executeJavaScript(`new Promise((r, bad) => {
      const t0 = performance.now();
      const t = setInterval(() => {
        try {
          if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
          const base = typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD;
          if (base) { clearInterval(t); setTimeout(r, 2500); }
          else if (performance.now() - t0 > 240000) { clearInterval(t); bad(new Error('ilha não iniciou')); }
        } catch (e) { clearInterval(t); bad(e); }
      }, 250);
    })`);
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      const boot = await win.webContents.executeJavaScript(`(async () => {
        if (typeof loadHumanoOutfit === 'function') await loadHumanoOutfit(false);
        if (typeof Env !== 'undefined' && Env) {
          if (typeof Env.setHour === 'function') Env.setHour(12.5);
          else if ('hour' in Env) Env.hour = 12.5;
        }
        if (typeof updateSky === 'function') updateSky(0.016);
        const a = player.actor;
        const bones = a && a.bones ? a.bones.map(b => b.name).slice(0, 24) : [];
        const mats = [];
        if (a && a.group) a.group.traverse(o => {
          if (!o.isMesh) return;
          for (const m of [].concat(o.material)) mats.push({ mesh: o.name, mat: m && m.name, humano: m && m.userData && m.userData.humanoMat, tris: o.geometry && o.geometry.index ? o.geometry.index.count / 3 : 0 });
        });
        return {
          ok: !!(a && a.humano),
          grab3d: !!(a && a.grab3d),
          id: a && a.type && a.type.id,
          meshes: a && a.meshes ? a.meshes.length : 0,
          bones, mats: mats.slice(0, 12),
          hasGrab: typeof HumanoGrab !== 'undefined',
          ready: typeof HumanoGrab !== 'undefined' && await HumanoGrab.ready
        };
      })()`);

      async function shotHook(name, place, restore) {
        /* updateCamera override fica ativo entre shots (rAF não devolve a 3ª pessoa). */
        await win.webContents.executeJavaScript(`(() => {
          const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
          const x = sp[0] + (${place.dx}), z = sp[2] + (${place.dz}), y = Hq(x, z);
          const H = ${place.h};
          const lookY0 = ${place.lookY != null ? place.lookY : 1.05};
          const ex0 = ${place.ex || 0}, ey0 = ${place.ey || 1.4}, ez0 = ${place.ez || 2};
          const fovWant = ${place.fov || 40};
          player.x = x; player.y = y; player.z = z; player.h = H; player.vx = player.vz = 0;
          if (typeof cam !== 'undefined') { cam.a = H; cam.p = 0.1; cam.lastMouse = performance.now(); }
          if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = H; }
          const placeCam = () => {
            player.h = H; player.vx = player.vz = 0;
            if (typeof cam !== 'undefined') cam.a = H;
            if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = H; }
            const g = player.actor && player.actor.group;
            if (g) {
              g.position.set(x, y + (player.actor.footOffset || 0), z);
              g.rotation.y = H;
              g.updateMatrixWorld(true);
            }
            camera.position.set(x + ex0, y + ey0, z + ez0);
            camera.lookAt(x, y + lookY0, z);
            camera.fov = fovWant;
            camera.updateProjectionMatrix();
            camTarget.set(x, y + lookY0, z);
          };
          if (!window.__padsCamPrev) window.__padsCamPrev = updateCamera;
          updateCamera = function () { placeCam(); };
          window.__camHook = null;
          placeCam();
          if (typeof postRender === 'function') postRender(false);
          return { eye: [camera.position.x, camera.position.y, camera.position.z], fov: camera.fov, h: player.h };
        })()`);
        await new Promise(r => setTimeout(r, 200));
        await win.webContents.executeJavaScript(`(() => {
          if (typeof postRender === 'function') postRender(false);
        })()`);
        await new Promise(r => setTimeout(r, 50));
        fs.writeFileSync(shotName(name), (await win.webContents.capturePage()).toPNG());
        if (restore) {
          await win.webContents.executeJavaScript(`(() => {
            if (window.__padsCamPrev) { updateCamera = window.__padsCamPrev; window.__padsCamPrev = null; }
            window.__camHook = null;
          })()`);
        }
      }

      /* Grab3D olha +Z local; câmera em +ez = frente. */
      await shotHook('ilha-ped-rosto.png', { dx: 2, dz: 1, h: 0.2, lookY: 1.55, ex: -0.1, ey: 1.58, ez: 1.05, fov: 30 }, false);
      await shotHook('ilha-ped-corpo.png', { dx: 3, dz: 2.5, h: 0.3, lookY: 1.05, ex: -0.4, ey: 1.35, ez: 2.6, fov: 40 }, false);
      await shotHook('ilha-ped-perfil.png', { dx: 2.2, dz: 1.4, h: 0.15, lookY: 1.48, ex: 1.25, ey: 1.52, ez: 0.35, fov: 34 }, true);

      const payload = { ...boot, errors: errors.slice(0, 24), outDir, when: new Date().toISOString(),
        nota: 'Grab3D man-base CC0 preferencial; MH com ?heroi=mh; roupa modular GTA ainda pendente nesta base' };
      fs.writeFileSync(shotName('fase-pads-base-realista-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: boot.ok && boot.grab3d, outDir, id: boot.id, meshes: boot.meshes, errors: errors.slice(0, 8) }, null, 2));
      clearTimeout(timer);
      app.exit(boot.ok && boot.grab3d ? 0 : 2);
    } catch (e) {
      console.error('PADS-BASE FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  /* nossao: grain do SAO some no close; evidência da pele sem speckles de depth */
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200&nossao=1');
});
