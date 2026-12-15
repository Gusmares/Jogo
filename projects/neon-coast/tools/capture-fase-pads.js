/* Evidência Fase 7 (parcial) — ped modular na ILHA (vale-do-sul).
   npx --no-install electron projects/neon-coast/tools/capture-fase-pads.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-pads'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'fase-pads');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-frame-rate-limit');
app.commandLine.appendSwitch('disable-gpu-vsync');

function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase-pads-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => {
    const m = String(ev.message || '');
    if (ev.level >= 2 || /Humano|humano|skin do jogador/.test(m)) errors.push(m.slice(0, 280));
  });
  const timer = setTimeout(() => { console.log('FASE-PADS TIMEOUT'); app.exit(5); }, 240000);

  async function waitReady() {
    return win.webContents.executeJavaScript(`new Promise((r, bad) => {
      const t0 = performance.now();
      const t = setInterval(() => {
        try {
          if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
          const base = typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD;
          const actor = typeof player !== 'undefined' && player && player.actor;
          if (base && actor) { clearInterval(t); setTimeout(r, 2500); }
          else if (base && performance.now() - t0 > 25000) { clearInterval(t); setTimeout(r, 800); }
          else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('ilha não iniciou')); }
        } catch (e) { clearInterval(t); bad(e); }
      }, 250);
    })`);
  }

  async function cam(script) {
    await win.webContents.executeJavaScript(script);
    await win.webContents.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
  }

  async function forceNoon() {
    await win.webContents.executeJavaScript(`(() => {
      if (typeof Env !== 'undefined' && Env) {
        if (typeof Env.setHour === 'function') Env.setHour(12.5);
        else if ('hour' in Env) Env.hour = 12.5;
        else if ('t' in Env) Env.t = 12.5 / 24;
      }
      if (typeof updateSky === 'function') updateSky(0.016);
      if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
    })()`);
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      /* força modular se ainda não subiu */
      await win.webContents.executeJavaScript(`(async () => {
        if (typeof loadHumanoOutfit === 'function' && (!player.actor || !player.actor.humano)) await loadHumanoOutfit(false);
        if (typeof economyReady !== 'undefined') await economyReady.catch(() => {});
        if (typeof humanoBoot !== 'undefined') await humanoBoot.catch(() => {});
        return !!(player.actor && player.actor.humano);
      })()`);
      await forceNoon();

      const info = await win.webContents.executeJavaScript(`(() => {
        const a = player && player.actor;
        const box = !a && player && player.mesh && player.mesh.visible;
        let meshes = 0, tris = 0;
        if (a && a.group) a.group.traverse(o => { if (o.isSkinnedMesh || o.isMesh) { meshes++; if (o.geometry && o.geometry.index) tris += (o.geometry.index.count / 3) | 0; } });
        return {
          ok: !LEGACY_CITY,
          legacy: !!LEGACY_CITY,
          humano: !!(a && a.humano),
          actorId: a && a.type && a.type.id,
          actorName: a && a.type && a.type.man && a.type.man.name,
          bones: a && a.bones ? a.bones.length : 0,
          meshes, tris,
          cubeFallback: !!box,
          map: (MAPDATA && MAPDATA.__file) || null,
          licencas: a && a.licencas ? a.licencas : null
        };
      })()`);

      /* Close 3/4 do ped */
      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 2, z = sp[2] + 1;
        const y = Hq(x, z);
        player.x = x; player.y = y; player.z = z; player.h = 0.6; player.vx = player.vz = 0;
        if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = player.h; }
        camera.position.set(x - 1.6, y + 1.35, z + 2.1); camera.lookAt(x + 0.1, y + 1.05, z);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 90; i++) { T += 1000 / 60; player.phase += 0.08; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName('ilha-ped-close.png'), (await win.webContents.capturePage()).toPNG());

      /* Corpo inteiro na ilha */
      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 3, z = sp[2] + 4;
        const y = Hq(x, z);
        player.x = x; player.y = y; player.z = z; player.h = -0.4; player.vx = 1.2; player.vz = 0.2;
        if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = player.h; }
        camera.position.set(x - 2.8, y + 1.55, z + 3.6); camera.lookAt(x, y + 0.95, z);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 100; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName('ilha-ped-corpo.png'), (await win.webContents.capturePage()).toPNG());

      /* Perfil / silhueta */
      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] - 1, z = sp[2] + 6;
        const y = Hq(x, z);
        player.x = x; player.y = y; player.z = z; player.h = Math.PI * 0.5; player.vx = player.vz = 0;
        if (player.mesh) { player.mesh.position.set(x, y, z); player.mesh.rotation.y = player.h; }
        camera.position.set(x + 2.4, y + 1.2, z + 0.2); camera.lookAt(x, y + 1.0, z);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 70; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName('ilha-ped-perfil.png'), (await win.webContents.capturePage()).toPNG());

      const payload = { ...info, errors: errors.slice(0, 30), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName('fase-pads-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: info.ok && info.humano, outDir, humano: info.humano, tris: info.tris, bones: info.bones, errors: errors.slice(0, 10) }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && info.humano ? 0 : 2);
    } catch (e) {
      console.error('FASE-PADS FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase-pads-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
