// Mede o terreno (Gate 1B): triângulos, draw calls e ms de quadro em cenas FIXAS (mesma câmera, Math.random semeado, sem carros/pedestres).
//   npx electron projects/neon-coast/tools/perf-terrain-lod.js [--q "&nolod=1"] [--out resultado.json] [--shot prefixo] [--wire] [--n 120]
// Sem ?nolod=1 usa o LOD por ladrilho; com ?nolod=1 todos os ladrilhos ficam no nível 0 (= malha cheia, o "antes").
// 3 câmeras: praia (baixa, junto à água), panorâmica (alta), estrada (na altura do carro, olhando ao longo da via).
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 120), wire = args.includes('--wire');
const HOOK = ';(function(){let a=12345;Math.random=function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};})();';
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-script-profile'));
  const base = require(path.join(root, 'electron', 'static-server'))(root);
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/vendor/three.min.js')) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(fs.readFileSync(path.join(root, 'vendor', 'three.min.js'), 'utf8') + '\n' + HOOK); return; }
    base(req, res);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: 1280, height: 720, show: true, webPreferences: { backgroundThrottling: false } });
  const errs = [];
  win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) { errs.push(ev.message); console.log('[jogo]', ev.message); } });
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 300000);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); } }, 300); })`);
      const ev = arg('--eval'); if (ev) { console.log('EVAL', JSON.stringify(await win.webContents.executeJavaScript(`window.__run = secs => { let T = last; const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { T += 1000 / 60; frame(T); } };` + fs.readFileSync(path.resolve(ev), 'utf8')), null, 1)); clearTimeout(timer); app.exit(0); return; }
      const info = await win.webContents.executeJavaScript(`(async () => {
        window.__run = secs => { let T = last; const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { T += 1000 / 60; frame(T); } };
        POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
        const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const tm = TERRAIN.tiles.length ? TERRAIN.tiles[0].mesh.material : null;
        if (${wire ? 'true' : 'false'} && tm) { tm.wireframe = true; tm.needsUpdate = true; }
        // câmeras: [nome, x, y(acima do chão; null = absoluto), z, yaw°, pitch°]
        const cx0 = X0 + NX * CS / 2, cz0 = Z0 + NZ * CS / 2;
        const poses = window.__poses || [];
        const results = {};
        const dyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        for (const P of (window.__cfg || [])) {
          player.x = P.x; player.z = P.z; player.y = carGroundHeight(P.x, P.z); player.vx = player.vz = 0; cam.a = player.h = P.yaw * Math.PI / 180; updateMapGens(0, true);
          for (let i = 0; i < 120; i++) { if (i % 30 === 0) updateMapGens(0.5); window.__run(1 / 60); }
          const y = P.abs ? P.y : carGroundHeight(P.x, P.z) + P.y;
          const place = () => { dyn(); camera.position.set(P.x, y, P.z); camera.rotation.order = 'YXZ'; camera.rotation.set(P.pitch * Math.PI / 180, (P.yaw + 180) * Math.PI / 180, 0); camera.updateMatrixWorld(true); windU.value = 3.0; sunLight.target.position.set(P.x, 0, P.z); sunLight.position.set(P.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, P.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true); updateVegetationCulling(); };
          for (let i = 0; i < 40; i++) { place(); postRender(); }
          let tc = 0, tris = 0; const hooks = TERRAIN.tiles.map(t => { const m = t.mesh, o = m.onBeforeRender; m.onBeforeRender = function () { tc++; tris += m.geometry.drawRange.count === Infinity ? m.geometry.index.count / 3 : m.geometry.drawRange.count / 3; }; return [m, o]; });
          const ms = [], calls = [], trisAll = [], px = new Uint8Array(4); renderer.info.autoReset = false;
          for (let i = 0; i < ${N}; i++) {
            place(); renderer.info.reset(); tc = 0; tris = 0;
            const t0 = performance.now(); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0);
            calls.push(renderer.info.render.calls); trisAll.push(renderer.info.render.triangles);
          }
          const terrTiles = tc, terrTris = Math.round(tris);
          for (const [m, o] of hooks) m.onBeforeRender = o; renderer.info.autoReset = true;
          place(); postRender(); const png = renderer.domElement.toDataURL('image/png');
          const s = ms.slice().sort((a, b) => a - b), pct = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
          results[P.name] = { medianMs: +pct(0.5).toFixed(2), p95Ms: +pct(0.95).toFixed(2), meanMs: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2), drawCallsFrame: calls[calls.length - 1], trianglesFrame: trisAll[trisAll.length - 1], terrainDrawsPerFrame: terrTiles, terrainTrianglesPerFrame: terrTris, lod: (TERRAIN.lod && TERRAIN.lod.stats) ? TERRAIN.lod.stats() : null, png };
        }
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [renderer.domElement.width, renderer.domElement.height], fog: [scene.fog.near, scene.fog.far], map: MAPDATA.__file, tiles: TERRAIN.tiles.length, results };
      })()`.replace('window.__cfg || []', JSON.stringify(cfg())));
      const png = {};
      for (const k of Object.keys(info.results)) { png[k] = info.results[k].png; delete info.results[k].png; if (shot && png[k]) fs.writeFileSync(path.resolve(shot + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64')); }
      info.errors = errs;
      const txt = JSON.stringify(info, null, 1); console.log('RESULTADO', txt); if (out) fs.writeFileSync(path.resolve(out), txt);
      clearTimeout(timer); app.exit(0);
    } catch (e) { console.log('FALHOU', e.message); clearTimeout(timer); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + (arg('--test') || '0,0,0,0') + q);
});
function cfg() {
  const c = arg('--cfg'); if (c) return JSON.parse(fs.readFileSync(path.resolve(c), 'utf8'));
  // mapa vale-do-sul (padrão): praia da lagoa a leste de Mandirituba, vista alta sobre a planície e a estrada de terra 'via7'
  return [
    { name: 'praia', x: 440, z: 2600, y: 2.2, yaw: 90, pitch: -1 },
    { name: 'panoramica', x: 0, z: 2064, y: 420, abs: false, yaw: 20, pitch: -14 },
    { name: 'estrada', x: -41, z: 2070, y: 1.9, yaw: 0, pitch: -1 }
  ];
}
