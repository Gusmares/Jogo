/* Evidência Fase 4 — rede de luz noturna real na ILHA (vale-do-sul).
   npx --no-install electron projects/neon-coast/tools/capture-fase4-luz.js
   npx --no-install electron projects/neon-coast/tools/capture-fase4-luz.js -- --nopostes */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'fase-4-luz-noturna'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'fase-4-luz-noturna');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const nopostes = process.argv.includes('--nopostes');
function shotName(name) { return path.join(outDir, name); }

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-fase4-profile-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1440, height: 900, show: false, webPreferences: { backgroundThrottling: false } });
  const errors = [];
  win.webContents.on('console-message', ev => { if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 240)); });
  const timer = setTimeout(() => { console.log('FASE4 TIMEOUT'); app.exit(5); }, 240000);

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

  async function forceNight() {
    await win.webContents.executeJavaScript(`(() => {
      if (typeof climaMapa !== 'undefined' && climaMapa) {
        if (typeof climaMapa.fixarHora === 'function') climaMapa.fixarHora(22.25);
        else if (typeof climaMapa.selecionar === 'function') climaMapa.selecionar('noite', true);
      }
      if (typeof hour !== 'undefined') hour = 22.25;
      if (typeof updateSky === 'function') {
        for (let i = 0; i < 12; i++) updateSky(0.05);
      }
      if (typeof StreetLights !== 'undefined' && camera) StreetLights.update(camera, typeof nightF !== 'undefined' ? Math.max(nightF, 0.95) : 1);
    })()`);
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await waitReady();
      await forceNight();

      const info = await win.webContents.executeJavaScript(`(() => {
        const S = typeof StreetLights !== 'undefined' ? StreetLights : null;
        const ilha = typeof STREET_LIGHTS_ILHA !== 'undefined' ? STREET_LIGHTS_ILHA : null;
        const U = S && S.uniforms;
        let ativos = 0;
        if (U && U.uLuzRuaP && U.uLuzRuaP.value) {
          for (const v of U.uLuzRuaP.value) {
            const w = v.w > 1.5 ? v.w - 2 : v.w;
            if (w > 0.02) ativos++;
          }
        }
        return {
          ok: !LEGACY_CITY,
          legacy: !!LEGACY_CITY,
          postesOn: !!(S && S.on),
          fixas: S && S.fixas ? S.fixas.length : 0,
          ilha,
          ativos,
          nightF: typeof nightF !== 'undefined' ? nightF : null,
          cor: S && S.cfg ? { r: S.cfg.cor.r, g: S.cfg.cor.g, b: S.cfg.cor.b } : null,
          corFria: S && S.cfg && S.cfg.corFria ? { r: S.cfg.corFria.r, g: S.cfg.corFria.g, b: S.cfg.corFria.b } : null,
          map: (MAPDATA && MAPDATA.__file) || null,
          spawn: (MAPDATA && MAPDATA.spawn) || null
        };
      })()`);

      /* Rua perto do spawn — chão lendo luz de poste */
      await forceNight();
      await cam(`(() => {
        if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        const x = sp[0] + 4, z = sp[2] - 12, y = Hq(x, z) + 1.1;
        if (typeof player !== 'undefined' && player) { player.x = x; player.y = y; player.z = z; if (player.position) player.position.set(x, y, z); }
        camera.position.set(x - 2.5, y + 1.45, z + 6.5); camera.lookAt(x + 8, y + 0.4, z - 14);
        if (typeof StreetLights !== 'undefined') StreetLights.update(camera, 1);
        if (typeof updateSky === 'function') updateSky(0.016);
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 72; i++) {
            if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
            T += 1000 / 60; frame(T);
          }
        }
      })()`);
      fs.writeFileSync(shotName(nopostes ? 'ilha-rua-sem-postes.png' : 'ilha-rua-noite.png'), (await win.webContents.capturePage()).toPNG());

      /* Poste próximo — chão com calor âmbar */
      await forceNight();
      await cam(`(() => {
        if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
        const S = StreetLights;
        let best = null, bd = 1e9;
        const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 31.6, 2064];
        for (const p of (S.fixas || [])) {
          if (p[3]) continue;
          const d = Math.hypot(p[0] - sp[0], p[2] - sp[2]);
          if (d < bd) { bd = d; best = p; }
        }
        const px = best ? best[0] : sp[0] + 20, pz = best ? best[2] : sp[2], py = Hq(px, pz) + 1.05;
        if (typeof player !== 'undefined' && player) { player.x = px; player.y = py; player.z = pz; if (player.position) player.position.set(px, py, pz); }
        camera.position.set(px - 4.5, py + 1.6, pz + 3.2); camera.lookAt(px + 1.5, py + 0.2, pz - 1);
        if (typeof StreetLights !== 'undefined') StreetLights.update(camera, 1);
        if (typeof updateSky === 'function') updateSky(0.016);
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 70; i++) {
            if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
            T += 1000 / 60; frame(T);
          }
        }
      })()`);
      fs.writeFileSync(shotName(nopostes ? 'ilha-poste-sem-postes.png' : 'ilha-poste-asfalto.png'), (await win.webContents.capturePage()).toPNG());

      /* Igreja / praça — janelas frias + postes */
      await forceNight();
      await cam(`(() => {
        if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
        const o = (MAPDATA.objects || []).find(x => x && x.ref === 'igreja_e_praca_mandirituba');
        const ix = o && o.pos ? o.pos[0] : 178.5, iz = o && o.pos ? o.pos[2] : 1768.5;
        const y = Hq(ix + 18, iz + 10) + 1.2;
        if (typeof player !== 'undefined' && player) { player.x = ix + 18; player.y = y; player.z = iz + 10; if (player.position) player.position.set(ix + 18, y, iz + 10); }
        camera.position.set(ix + 28, y + 4.5, iz + 22); camera.lookAt(ix, y + 6, iz);
        if (typeof StreetLights !== 'undefined') StreetLights.update(camera, 1);
        if (typeof updateSky === 'function') updateSky(0.016);
        if (typeof frame === 'function') {
          let T = (typeof last !== 'undefined' ? last : performance.now());
          for (let i = 0; i < 70; i++) {
            if (typeof climaMapa !== 'undefined' && climaMapa && climaMapa.fixarHora) climaMapa.fixarHora(22.25);
            T += 1000 / 60; frame(T);
          }
        }
      })()`);
      fs.writeFileSync(shotName(nopostes ? 'ilha-igreja-sem-postes.png' : 'ilha-igreja-noite.png'), (await win.webContents.capturePage()).toPNG());

      const gpu = await win.webContents.executeJavaScript(`(() => {
        const r = typeof renderer !== 'undefined' ? renderer.info : null;
        const S = typeof StreetLights !== 'undefined' ? StreetLights : null;
        let ativos = 0, ambar = 0, fria = 0;
        if (S && S.uniforms && S.uniforms.uLuzRuaP) {
          for (const v of S.uniforms.uLuzRuaP.value) {
            if (v.w > 1.5) { fria++; ativos++; }
            else if (v.w > 0.02) { ambar++; ativos++; }
          }
        }
        return {
          calls: r ? r.render.calls : null,
          triangles: r ? r.render.triangles : null,
          textures: r ? r.memory.textures : null,
          ativos, ambar, fria,
          fixas: S && S.fixas ? S.fixas.length : 0
        };
      })()`);

      const payload = { ...info, gpu, nopostes, errors: errors.slice(0, 24), outDir, when: new Date().toISOString() };
      fs.writeFileSync(shotName(nopostes ? 'fase4-report-nopostes.json' : 'fase4-report.json'), JSON.stringify(payload, null, 2));
      console.log(JSON.stringify({
        ok: info.ok && (nopostes || (info.fixas > 0 && info.postesOn)),
        outDir, fixas: info.fixas, ilha: info.ilha, gpu, nightF: info.nightF, errors: errors.slice(0, 8)
      }, null, 2));
      clearTimeout(timer);
      app.exit(info.ok && (nopostes || info.fixas > 0) ? 0 : 2);
    } catch (e) {
      console.error('FASE4 FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(shotName('ilha-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      try { fs.writeFileSync(shotName('fase4-errors.json'), JSON.stringify({ error: String(e && e.message || e), errors }, null, 2)); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  const q = (nopostes ? '&nopostes=1' : '') + '&weather=noite';
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200' + q);
});
