/* Diagnóstico JOG-10 — chão branco no editor (Vale do Sul).
   npx --no-install electron engine/tools/diag-chao-branco.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

const ENGINE = path.resolve(__dirname, '..');
const PROJECT = path.resolve(ENGINE, '..', 'projects', 'neon-coast');
const storeMedia = path.join(
  process.env.USERPROFILE || '',
  'AppData', 'Local', 'Cursor', 'AgentStores', 'cursor_agent_stores',
  'bc-5d2ab1dd-234d-4b39-9270-40068159c01b', 'files', 'media', 'chao-branco-fix'
);
const outDir = fs.existsSync(path.dirname(storeMedia)) ? storeMedia : path.join(__dirname, 'bench', 'chao-branco-fix');
fs.mkdirSync(outDir, { recursive: true });
app.commandLine.appendSwitch('ignore-gpu-blocklist');

app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-chao-diag-' + Date.now()));
  const statics = require(path.join(ENGINE, 'tools', 'static-server.js'))(PROJECT, { '/__ed/': path.join(ENGINE, 'editor') });
  const api = require(path.join(ENGINE, 'app', 'engine-api.js'))({
    root: PROJECT, engine: ENGINE, desktop: true,
    recent: () => [], pick: async () => [], play: async () => {}, reveal: () => {}, abrirSite: () => {}, openProject: async () => false
  });
  const server = http.createServer((req, res) => { if (!api(req, res)) statics(req, res); });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({
    width: 1600, height: 920, show: false, backgroundColor: '#17191d',
    webPreferences: { contextIsolation: true, backgroundThrottling: false }
  });
  const errors = [];
  win.webContents.on('console-message', ev => {
    if (ev.level >= 2) errors.push(String(ev.message || '').slice(0, 240));
  });
  const timer = setTimeout(() => { console.log('CHAO DIAG TIMEOUT'); app.exit(5); }, 300000);

  win.webContents.once('did-finish-load', async () => {
    try {
      const boot = await win.webContents.executeJavaScript(`(async () => {
        for (let i = 0; i < 160 && (typeof ED === 'undefined' || document.getElementById('edBoot')); i++)
          await new Promise(r => setTimeout(r, 500));
        if (typeof ED === 'undefined') return { ok: false, erro: 'boot' };
        /* espera texturas do solo */
        if (TERRAIN && TERRAIN.mat && TERRAIN.mat.userData) {
          try { await Promise.race([
            Promise.all([TERRAIN.mat.userData.ready, TERRAIN.mat.userData.pacotesReady].filter(Boolean)),
            new Promise(r => setTimeout(r, 45000))
          ]); } catch (e) {}
        }
        await new Promise(r => setTimeout(r, 1500));
        /* câmera sobre a ilha perto do spawn típico */
        try {
          if (typeof cam !== 'undefined' && cam) {
            cam.position.set(-62, 45, 1784);
            if (typeof camTarget !== 'undefined' && camTarget) camTarget.set(-40, 22, 1760);
            cam.lookAt(-40, 22, 1760);
          }
        } catch (e) {}
        await new Promise(r => setTimeout(r, 600));

        const mat = TERRAIN && TERRAIN.mat;
        const prog = mat && renderer && renderer.properties && renderer.properties.get(mat);
        const info = {
          ok: true,
          mapa: ED.file,
          objetos: ED.map && ED.map.objects ? ED.map.objects.length : 0,
          hasTerrain: !!mat,
          matType: mat && mat.type,
          matColor: mat && mat.color && mat.color.getHexString(),
          hasMap: !!(mat && mat.map),
          mapImg: mat && mat.map && mat.map.image ? [mat.map.image.width || mat.map.image.naturalWidth, mat.map.image.height || mat.map.image.naturalHeight] : null,
          packReady: mat && mat.userData && null,
          texscale: typeof TEXSCALE !== 'undefined' ? { n: TEXSCALE.n, ativo: TEXSCALE.ativo } : null,
          POST: typeof POST !== 'undefined' ? { linear: POST.linear, hdr: POST.hdr, enabled: POST.enabled, gain: POST.gain } : null,
          hemiI: typeof hemi !== 'undefined' ? hemi.intensity : null,
          sunI: typeof sunLight !== 'undefined' ? sunLight.intensity : null,
          sunColor: typeof sunLight !== 'undefined' && sunLight.color ? sunLight.color.getHexString() : null,
          glErrors: [],
          program: prog && prog.currentProgram ? !!prog.currentProgram : null,
          shaderErrors: (typeof renderer !== 'undefined' && renderer.info) ? renderer.info.programs && renderer.info.programs.length : null
        };
        try {
          const u = mat && mat.userData;
          /* uniforms vivem no programa compilado; tenta via onBeforeCompile cache */
          if (typeof TerrenoMateriais !== 'undefined') {
            info.libOn = TerrenoMateriais.uniformes.libOn.value;
            info.gramaLib = TerrenoMateriais.uniformes.gramaLib.value;
            info.packV = [TerrenoMateriais.uniformes.packV.value.x, TerrenoMateriais.uniformes.packV.value.y];
          }
        } catch (e) { info.libErr = String(e.message || e); }
        try {
          const gl = renderer.getContext();
          const ext = gl.getExtension('WEBGL_debug_shaders');
          info.webgl2 = !!(renderer.capabilities && renderer.capabilities.isWebGL2);
          info.maxTex = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
          info.maxFrag = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
          /* amostra pixel do centro do viewport */
          const c = renderer.domElement;
          const w = c.width, h = c.height;
          const px = new Uint8Array(4);
          gl.readPixels(Math.floor(w / 2), Math.floor(h / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          info.centerPixel = [px[0], px[1], px[2], px[3]];
          const px2 = new Uint8Array(4);
          gl.readPixels(Math.floor(w * 0.55), Math.floor(h * 0.35), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px2);
          info.groundPixel = [px2[0], px2[1], px2[2], px2[3]];
        } catch (e) { info.glErr = String(e.message || e); }
        /* força um frame com renderer direto se POST ativo */
        try {
          if (typeof postRender === 'function') postRender(false);
          else renderer.render(scene, camera);
        } catch (e) {}
        await new Promise(r => setTimeout(r, 200));
        try {
          const gl = renderer.getContext();
          const c = renderer.domElement;
          const px = new Uint8Array(4);
          gl.readPixels(Math.floor(c.width * 0.5), Math.floor(c.height * 0.4), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          info.groundPixel2 = [px[0], px[1], px[2], px[3]];
        } catch (e) {}
        /* inspeção do atlas pack */
        try {
          const base = TerrenoMateriais && TerrenoMateriais.uniformes;
          const mats = TerrenoMateriais.mats;
          info.mats = mats && mats.slice();
          info.readyOk = !!(await (TERRAIN.mat.userData.ready || Promise.resolve(false)));
          info.pacotesOk = !!(await (TERRAIN.mat.userData.pacotesReady || Promise.resolve(false)));
        } catch (e) { info.readyErr = String(e.message || e); }
        return info;
      })()`);

      fs.writeFileSync(path.join(outDir, 'diag-live.json'), JSON.stringify({ ...boot, errors: errors.slice(0, 40), when: new Date().toISOString() }, null, 2));
      fs.writeFileSync(path.join(outDir, 'diag-viewport.png'), (await win.webContents.capturePage()).toPNG());
      console.log(JSON.stringify({ ok: boot.ok, outDir, ground: boot.groundPixel2 || boot.groundPixel, pack: boot.pacotesOk, ready: boot.readyOk, libOn: boot.libOn, POST: boot.POST, errors: errors.slice(0, 12) }, null, 2));
      clearTimeout(timer);
      app.exit(boot.ok ? 0 : 3);
    } catch (e) {
      console.error('CHAO DIAG FALHOU', e && e.message ? e.message : e);
      try { fs.writeFileSync(path.join(outDir, 'diag-falha.png'), (await win.webContents.capturePage()).toPNG()); } catch (_) {}
      clearTimeout(timer);
      app.exit(4);
    }
  });

  win.loadURL('http://127.0.0.1:' + server.address().port + '/__ed/editor.html');
});
