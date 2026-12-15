/* Evidência Fase 3 — CSM + contato de sombra na ILHA (vale-do-sul).
   npx --no-install electron projects/neon-coast/tools/capture-fase3-csm.js
   npx --no-install electron projects/neon-coast/tools/capture-fase3-csm.js -- --nocsm */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-3-csm'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'fase-3-csm');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const nocsm = process.argv.includes('--nocsm');
function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase3-profile-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => { if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 240)); });
  const timer = setTimeout(() => { console.log('FASE3 TIMEOUT'); app.exit(5); }, 240000);

  async function waitReady() {
    return win.webContents.executeJavaScript(`new Promise((r, bad) => {
      const t0 = performance.now();
      const t = setInterval(() => {
        try {
          if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
          const base = typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD;
          const csmOk = typeof NeonCSM === 'undefined' || !NeonCSM.on || (NeonCSM.lights && NeonCSM.lights.length >= 2);
          if (base && csmOk) { clearInterval(t); setTimeout(r, 3500); }
          else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('ilha/csm não iniciou')); }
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
      if (typeof renderer !== 'undefined') { renderer.shadowMap.needsUpdate = true; }
    })()`);
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      await forceNoon();

      const info = await win.webContents.executeJavaScript(`(() => {
        const N = typeof NeonCSM !== 'undefined' ? NeonCSM : null;
        const lights = N && N.lights ? N.lights.map((L, i) => ({
          i, map: L.shadow.mapSize.x, bias: L.shadow.bias, intensity: L.intensity,
          left: L.shadow.camera.left, right: L.shadow.camera.right, visible: L.visible
        })) : [];
        return {
          ok: !LEGACY_CITY,
          legacy: !!LEGACY_CITY,
          csmOn: !!(N && N.on),
          cascades: N ? N.cascades : 0,
          maxFar: N ? N.maxFar : null,
          breaks: N ? N.breaks : null,
          lights,
          sunVisible: typeof sunLight !== 'undefined' ? sunLight.visible : null,
          sunCast: typeof sunLight !== 'undefined' ? sunLight.castShadow : null,
          map: (MAPDATA && MAPDATA.__file) || null,
          spawn: (MAPDATA && MAPDATA.spawn) || null
        };
      })()`);

      /* Contato perto do jogador (spawn / pé no chão) */
      await cam(`(() => {
        if (typeof NeonCSM !== 'undefined' && NeonCSM) NeonCSM.mode = 0; /* força cascata contato */
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 6, z = sp[2] + 4, y = Hq(x, z) + 1.05;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 3.2, y + 1.55, z + 4.8); camera.lookAt(x + 1.2, y + 0.35, z - 0.5);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 72; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName(nocsm ? 'ilha-contato-sem-csm.png' : 'ilha-contato-jogador.png'), (await win.webContents.capturePage()).toPNG());

      /* Midground ~35–45 m: silhueta de sombra estável */
      await cam(`(() => {
        if (typeof NeonCSM !== 'undefined' && NeonCSM) NeonCSM.mode = 1; /* contato+mid */
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] - 8, z = sp[2] + 18, y = Hq(x, z) + 1.2;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 22, y + 9.5, z + 38); camera.lookAt(x + 28, y + 0.5, z - 12);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 60; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName(nocsm ? 'ilha-midground-sem-csm.png' : 'ilha-midground-sombra.png'), (await win.webContents.capturePage()).toPNG());

      /* Beira de lago (Fase 2) com sombra de vegetação */
      const hasLake = await win.webContents.executeJavaScript(`!!(typeof InlandWater !== 'undefined' && InlandWater.lakes && InlandWater.lakes[0])`);
      if (hasLake) {
        await cam(`(() => {
          const L = InlandWater.lakes[0];
          const x = L.x - 18, z = L.z + 32, y = L.waterY + 1.3;
          if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
          camera.position.set(x + 10, y + 6.5, z + 22); camera.lookAt(L.x, L.waterY + 0.3, L.z);
          if (typeof updateNeonCSM === 'function') updateNeonCSM();
          if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
          if (typeof frame === 'function') {
            let T = (typeof last !== 'undefined' ? last : performance.now());
            for (let i = 0; i < 70; i++) { T += 1000 / 60; frame(T); }
          }
        })()`);
        fs.writeFileSync(shotName(nocsm ? 'ilha-lago-sem-csm.png' : 'ilha-lago-sombra.png'), (await win.webContents.capturePage()).toPNG());
      }

      const gpu = await win.webContents.executeJavaScript(`(() => {
        const r = typeof renderer !== 'undefined' ? renderer.info : null;
        const N = typeof NeonCSM !== 'undefined' ? NeonCSM : null;
        return {
          calls: r ? r.render.calls : null,
          triangles: r ? r.render.triangles : null,
          textures: r ? r.memory.textures : null,
          breaks: N ? N.breaks : null
        };
      })()`);

      const payload = { ...info, gpu, nocsm, errors: errors.slice(0, 24), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName(nocsm ? 'fase3-report-nocsm.json' : 'fase3-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: info.ok && (nocsm || info.csmOn), outDir, csmOn: info.csmOn, cascades: info.cascades, lights: info.lights, gpu, errors: errors.slice(0, 8) }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && (nocsm || info.csmOn) ? 0 : 2);
    } catch (e) {
      console.error('FASE3 FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase3-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  const q = nocsm ? '&nocsm=1' : '';
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200' + q);
});
