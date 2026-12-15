/* Evidência Fase 7 materiais — SSS/olho/fios no herói (ilha).
   npx --no-install electron projects/neon-coast/tools/capture-fase-pads-materiais.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-pads', 'materiais'
);
const outDir = fs.existsSync(path.dirname(path.dirname(storeMedia))) ? storeMedia : path.join(__dirname, 'bench', 'fase-pads-materiais');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-frame-rate-limit');
app.commandLine.appendSwitch('disable-gpu-vsync');

function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-pads-mat-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => {
    const m = String(ev.message || '');
    if (ev.level >= 2 || /Humano|humano|Skin|WebGL|error/i.test(m)) errors.push(m.slice(0, 280));
  });
  const timer = setTimeout(() => { console.log('PADS-MAT TIMEOUT'); app.exit(5); }, 320000);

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

  async function cam(script) {
    await win.webContents.executeJavaScript(script);
    await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      await win.webContents.executeJavaScript(`(async () => {
        if (typeof loadHumanoOutfit === 'function') await loadHumanoOutfit(false);
        if (typeof Env !== 'undefined' && Env) {
          if (typeof Env.setHour === 'function') Env.setHour(12.5);
          else if ('hour' in Env) Env.hour = 12.5;
        }
        if (typeof updateSky === 'function') updateSky(0.016);
        return !!(player.actor && player.actor.humano);
      })()`);

      const info = await win.webContents.executeJavaScript(`(() => {
        const a = player.actor;
        const kinds = {};
        let shells = 0;
        if (a && a.group) a.group.traverse(o => {
          if (!o.isMesh && !o.isSkinnedMesh) return;
          const k = (o.material && o.material.userData && o.material.userData.humanoMat) || 'outro';
          kinds[k] = (kinds[k] || 0) + 1;
          if (o.material && o.material.userData && o.material.userData.hairShell) shells++;
        });
        return {
          ok: !LEGACY_CITY && !!(a && a.humano),
          humano: !!(a && a.humano),
          meshes: a && a.meshes ? a.meshes.length : 0,
          kinds, shells,
          hasHumanoMat: typeof HumanoMat !== 'undefined',
          hasCabeloFios: typeof CabeloFios !== 'undefined',
          olhos: a && a.type && Humano && Humano.PRESET_JOGADOR && Humano.PRESET_JOGADOR.olhos
        };
      })()`);

      /* Close-ups via __camHook (frame() sobrescreve camera.position) */
      async function shotHook(name, place) {
        await cam(`(() => {
          const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
          const x = sp[0] + (${place.dx}), z = sp[2] + (${place.dz}), y = Hq(x, z);
          player.x = x; player.y = y; player.z = z; player.h = ${place.h}; player.vx = player.vz = 0;
          if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = player.h; }
          const lookY = y + (${place.lookY});
          const eye = { x: x + (${place.ex}), y: y + (${place.ey}), z: z + (${place.ez}) };
          window.__camHook = (cam) => { cam.position.set(eye.x, eye.y, eye.z); cam.lookAt(x, lookY, z); cam.fov = ${place.fov || 40}; cam.updateProjectionMatrix(); };
          if (typeof updateNeonCSM === 'function') updateNeonCSM();
          if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
          if (typeof frame === 'function') {
            let T = (typeof last !== 'undefined' ? last : performance.now());
            for (let i = 0; i < 70; i++) { T += 1000 / 60; frame(T); }
          }
        })()`);
        fs.writeFileSync(shotName(name), (await win.webContents.capturePage()).toPNG());
        await win.webContents.executeJavaScript('window.__camHook = null;');
      }

      await shotHook('ilha-ped-rosto.png', { dx: 2, dz: 1, h: 0.4, lookY: 1.55, ex: -0.45, ey: 1.58, ez: 0.7, fov: 35 });
      await shotHook('ilha-ped-cabelo.png', { dx: 2.2, dz: 1.2, h: -1.0, lookY: 1.6, ex: 0.55, ey: 1.68, ez: 0.45, fov: 32 });
      await shotHook('ilha-ped-materiais.png', { dx: 3, dz: 3, h: 0.55, lookY: 1.15, ex: -1.4, ey: 1.4, ez: 1.9, fov: 45 });

      const payload = { ...info, errors: errors.slice(0, 24), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName('fase-pads-materiais-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: info.ok && info.hasHumanoMat && info.hasCabeloFios, outDir, kinds: info.kinds, shells: info.shells, errors: errors.slice(0, 8) }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && info.hasHumanoMat ? 0 : 2);
    } catch (e) {
      console.error('PADS-MAT FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase-pads-materiais-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
