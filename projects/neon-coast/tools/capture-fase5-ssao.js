/* Evidência Fase 5 — SAO + contato de tela na ILHA (vale-do-sul).
   npx --no-install electron projects/neon-coast/tools/capture-fase5-ssao.js
   npx --no-install electron projects/neon-coast/tools/capture-fase5-ssao.js -- --nossao */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-5-ssao'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'fase-5-ssao');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('disable-frame-rate-limit');
app.commandLine.appendSwitch('disable-gpu-vsync');

const nossao = process.argv.includes('--nossao');
function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase5-profile-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => { if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 240)); });
  const timer = setTimeout(() => { console.log('FASE5 TIMEOUT'); app.exit(5); }, 240000);

  async function waitReady() {
    return win.webContents.executeJavaScript(`new Promise((r, bad) => {
      const t0 = performance.now();
      const t = setInterval(() => {
        try {
          if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
          const base = typeof started !== 'undefined' && started && typeof WORLD_HEIGHTFIELD !== 'undefined' && WORLD_HEIGHTFIELD;
          if (base) { clearInterval(t); setTimeout(r, 3500); }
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
      await forceNoon();

      const info = await win.webContents.executeJavaScript(`(() => {
        const P = typeof POST !== 'undefined' ? POST : null;
        return {
          ok: !LEGACY_CITY,
          legacy: !!LEGACY_CITY,
          ssao: !!(P && P.ssao),
          contact: !!(P && P.contact),
          depth: !!(P && P.rt && P.rt.depthTexture),
          hdr: !!(P && P.hdr),
          linear: !!(P && P.linear),
          scale: P ? P.scale : null,
          map: (MAPDATA && MAPDATA.__file) || null,
          spawn: (MAPDATA && MAPDATA.spawn) || null
        };
      })()`);

      /* Close pé / contato no asfalto perto do spawn */
      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 4, z = sp[2] + 2, y = Hq(x, z) + 1.0;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 1.8, y + 0.95, z + 2.4); camera.lookAt(x + 0.4, y + 0.12, z - 0.2);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 72; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName(nossao ? 'ilha-pe-sem-ssao.png' : 'ilha-pe-contato.png'), (await win.webContents.capturePage()).toPNG());

      /* Carro / midground curto: cantos e volume */
      await cam(`(() => {
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] - 6, z = sp[2] + 14, y = Hq(x, z) + 1.15;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 6.5, y + 2.2, z + 9.5); camera.lookAt(x + 4, y + 0.4, z - 2);
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 64; i++) { T += 1000 / 60; frame(T); }
        }
      })()`);
      fs.writeFileSync(shotName(nossao ? 'ilha-rua-sem-ssao.png' : 'ilha-rua-ao.png'), (await win.webContents.capturePage()).toPNG());

      /* Beira de lago: vegetação + contato no solo */
      const hasLake = await win.webContents.executeJavaScript(`!!(typeof InlandWater !== 'undefined' && InlandWater.lakes && InlandWater.lakes[0])`);
      if (hasLake) {
        await cam(`(() => {
          const L = InlandWater.lakes[0];
          const x = L.x - 14, z = L.z + 28, y = L.waterY + 1.2;
          if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
          camera.position.set(x + 4, y + 2.8, z + 8); camera.lookAt(x - 2, y + 0.2, z - 4);
          if (typeof updateNeonCSM === 'function') updateNeonCSM();
          if (typeof renderer !== 'undefined') renderer.shadowMap.needsUpdate = true;
          if (typeof frame === 'function') {
            let T = (typeof last !== 'undefined' ? last : performance.now());
            for (let i = 0; i < 70; i++) { T += 1000 / 60; frame(T); }
          }
        })()`);
        fs.writeFileSync(shotName(nossao ? 'ilha-lago-sem-ssao.png' : 'ilha-lago-ao.png'), (await win.webContents.capturePage()).toPNG());
      }

      /* Orçamento leve: mediana CPU de postRender+cena (POST.scale=1), sem timer GPU (evita crash no headless). */
      const timing = await win.webContents.executeJavaScript(`(() => {
        if (typeof POST !== 'undefined') { POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); } }
        const cpu = [];
        const X = player.x, Z = player.z, A = cam.a;
        let T = (typeof last !== 'undefined' ? last : performance.now());
        for (let i = 0; i < 36; i++) {
          paused = false;
          player.x = X; player.z = Z; player.vx = player.vz = 0;
          cam.a = A + (i % 60) * Math.PI / 180;
          T += 1000 / 60;
          const t0 = performance.now();
          frame(T);
          cpu.push(performance.now() - t0);
        }
        const s = cpu.slice(8).sort((a, b) => a - b);
        const med = s.length ? s[Math.floor(s.length * 0.5)] : null;
        const u = POST && POST.mFinal && POST.mFinal.uniforms;
        return {
          cpuMedMs: med,
          cpuN: cpu.length,
          gpuMedMs: null,
          timerGPU: false,
          ssaoLive: !!(POST && POST.ssao),
          contactLive: !!(POST && POST.contact),
          uSSAO: u && u.uSSAO ? u.uSSAO.value : null,
          uContact: u && u.uContact ? u.uContact.value : null,
          depthOk: !!(POST && POST.rt && POST.rt.depthTexture)
        };
      })()`);

      const payload = { ...info, timing, nossao, errors: errors.slice(0, 24), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName(nossao ? 'fase5-report-nossao.json' : 'fase5-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({ ok: info.ok && (nossao || info.ssao), outDir, ssao: info.ssao, contact: info.contact, timing, errors: errors.slice(0, 8) }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && (nossao || info.ssao) ? 0 : 2);
    } catch (e) {
      console.error('FASE5 FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase5-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  const q = nossao ? '&nossao=1' : '';
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200' + q);
});
