/* Diagnóstico CSM — npx --no-install electron projects/neon-coast/tools/diag-fase3-csm.js */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), path = require('path');
const root = path.join(__dirname, '..');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-diag-csm-' + Date.now()));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
  const logs = [];
  win.webContents.on('console-message', ev => logs.push({ level: ev.level, msg: String(ev.message || '').slice(0, 400) }));
  const timer = setTimeout(() => { console.log('TIMEOUT'); app.exit(5); }, 180000);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise((r, bad) => {
        const t0 = performance.now();
        const t = setInterval(() => {
          if (typeof paused !== 'undefined' && paused && started) paused = false;
          if (started && WORLD_HEIGHTFIELD) { clearInterval(t); setTimeout(r, 4000); }
          else if (performance.now() - t0 > 150000) { clearInterval(t); bad(new Error('timeout')); }
        }, 200);
      })`);
      const diag = await win.webContents.executeJavaScript(`(() => {
        const gl = renderer.getContext();
        const logs = [];
        const prog = renderer.info.programs || [];
        let meshes = 0, lit = 0, errMat = [];
        scene.traverse(o => {
          if (!o.isMesh) return;
          meshes++;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            if (m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || (m.isShaderMaterial && m.lights)) lit++;
          }
        });
        // força um frame e lê pixel central
        renderer.shadowMap.needsUpdate = true;
        if (typeof updateNeonCSM === 'function') updateNeonCSM();
        if (typeof frame === 'function') {
          let T = performance.now();
          for (let i = 0; i < 30; i++) { T += 16.6; frame(T); }
        }
        const w = renderer.domElement.width, h = renderer.domElement.height;
        const buf = new Uint8Array(4);
        try {
          // lê do canvas após post
          const ctx = renderer.domElement.getContext('webgl2') || renderer.domElement.getContext('webgl');
        } catch (e) {}
        // amostra via readRenderTarget se POST.rt
        let pixel = null;
        try {
          if (POST && POST.rt) {
            renderer.readRenderTargetPixels(POST.rt, (POST.rt.width/2)|0, (POST.rt.height/2)|0, 1, 1, buf);
            pixel = [buf[0], buf[1], buf[2], buf[3]];
          }
        } catch (e) { pixel = String(e.message || e); }
        const dirLights = [];
        scene.traverse(o => {
          if (o.isDirectionalLight) dirLights.push({
            name: o.name || '', visible: o.visible, intensity: o.intensity,
            castShadow: o.castShadow, map: o.shadow && o.shadow.mapSize ? o.shadow.mapSize.x : 0,
            color: o.color ? [o.color.r, o.color.g, o.color.b] : null
          });
        });
        return {
          csmOn: !!(window.NeonCSM && NeonCSM.on),
          injects: window.NeonCSM && NeonCSM.stats ? NeonCSM.stats.injects : 0,
          meshes, lit,
          programs: prog.length,
          textures: renderer.info.memory.textures,
          geoms: renderer.info.memory.geometries,
          calls: renderer.info.render.calls,
          tris: renderer.info.render.triangles,
          dirLights,
          sunVisible: sunLight.visible,
          chunkHasCSM: !!(THREE.ShaderChunk.lights_fragment_begin && THREE.ShaderChunk.lights_fragment_begin.indexOf('CSM_cascades') >= 0),
          chunkHasDefine: !!(THREE.ShaderChunk.lights_pars_begin && THREE.ShaderChunk.lights_pars_begin.indexOf('#define USE_CSM') >= 0),
          loopCSM: !!(THREE.ShaderChunk.lights_fragment_begin && THREE.ShaderChunk.lights_fragment_begin.indexOf('i < CSM_CASCADES') >= 0),
          loopNUM: !!(THREE.ShaderChunk.lights_fragment_begin && THREE.ShaderChunk.lights_fragment_begin.indexOf('i < NUM_DIR_LIGHTS') >= 0),
          pixel,
          glError: gl.getError(),
          glErrors: (() => { const e=[]; let x; while((x=gl.getError())!==0 && e.length<8) e.push(x); return e; })(),
          fog: scene.fog ? { near: scene.fog.near, far: scene.fog.far, color: scene.fog.color.getHexString() } : null,
          cam: { y: camera.position.y, far: camera.far, near: camera.near }
        };
      })()`);
      console.log(JSON.stringify({ diag, logs: logs.filter(l => l.level >= 1).slice(0, 40) }, null, 2));
      clearTimeout(timer);
      app.exit(0);
    } catch (e) {
      console.error(e);
      console.log(JSON.stringify({ logs: logs.slice(0, 50) }, null, 2));
      clearTimeout(timer);
      app.exit(4);
    }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?map=maps/vale-do-sul.json&test=-48,32,2064,200');
});
