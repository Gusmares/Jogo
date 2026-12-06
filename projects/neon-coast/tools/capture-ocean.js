// Captura o oceano (Gate 5) em cenas FIXAS: câmera fixa, Math.random semeado, `?test=0,0,0,0`, mapa vale-do-sul.
//   npx electron projects/neon-coast/tools/capture-ocean.js [--q "&noocean2=1"] [--shot prefixo] [--out resultado.json] [--n 90] [--scenes praia,alto,...]
// Sem --q usa o G5 (ocean.js + water.js); com "&noocean2=1" a água do G4 (o "antes": malha única, 2 senoides, WL fixo).
// Cenas: praia (lagoa a leste de Mandirituba, na linha d'água) · alto (vista alta do mar) · perto (1 m acima das ondas) · fraco / forte (vento 1,5 e 11 m/s, mesma vista)
//        tempestade (perfil 'tempestade') · submersa (câmera 1,2 m abaixo da superfície) · lago (corpo pequeno: ondulação baixa).
// JSON: ms de quadro (mediana/p95: céu + água + render + readPixels), erro RMS/máx altura física x visual (waterError: CPU Ocean.sample contra o vértice da GPU, por faixa e por corpo),
//       foliageFarCullOk, erros do console.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 90);
const scenes = (arg('--scenes') || 'praia,alto,perto,fraco,forte,tempestade,submersa,lago').split(',');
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
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 560000);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); } }, 300); })`);
      const info = await win.webContents.executeJavaScript(`(async () => {
        POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
        const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const O2 = typeof OCEAN2_ON !== 'undefined' && OCEAN2_ON;
        const dyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        const fmt = v => +v.toFixed(4);
        const W = renderer.domElement.width, H = renderer.domElement.height, px = new Uint8Array(4);
        let cam = { x: 452, y: 0, z: 2600, yaw: -Math.PI / 2, pitch: -0.05 };
        const place = () => {
          dyn(); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true);
          windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200;
        };
        const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
        // um quadro de jogo simulado, na ordem de main.js: relógio, céu, câmera final, enquadrar, luz, vegetação, ÁGUA
        const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); updateWaterVisual(performance.now(), player, []); };
        const sim = (secs, dt = 1 / 20) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) step(dt); };
        const gy = (x, z) => carGroundHeight(x, z);
        const shotNow = () => renderer.domElement.toDataURL('image/png');
        const results = {}, shots = {};
        const measure = (name, extra) => {
          for (let i = 0; i < 10; i++) { step(1 / 60); postRender(); }
          const ms = [];
          for (let i = 0; i < ${N}; i++) {
            const t0 = performance.now(); step(1 / 60); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0);
          }
          step(0); postRender();
          const a = ms.slice().sort((x, y) => x - y), png = shotNow();
          let err = null; if (O2) { try { err = waterError({ n: 32 }); } catch (e) { err = { erro: String(e && e.message || e) }; } }
          const bg = scene.background, f = scene.fog;
          results[name] = Object.assign({ medianMs: fmt(a[Math.floor(a.length * .5)]), p95Ms: fmt(a[Math.floor(a.length * .95)]),
            vento: O2 ? fmt(Ocean.windMps) : null, uw: O2 ? fmt(oceanUw) : null, hs: O2 ? fmt(4 * Math.sqrt(Ocean.heightVariance())) : null, chuva: fmt(climaMapa.intensidade),
            foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, erro: err }, extra || {});
          shots[name] = png;
        };
        const snapWind = () => { if (O2) oceanWind = -1; };
        const look = (x, h, z, yawDeg, pitch) => { cam = { x, y: h, z, yaw: yawDeg * Math.PI / 180, pitch }; };
        const want = ${JSON.stringify(scenes)};
        Env.config.windBaseMps = 4.5; climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); sim(2);
        const WLv = WL;
        // praia: câmera na linha d'água olhando o mar (leste)
        look(452, gy(452, 2600) + 1.7, 2600, -90, -0.04); snapWind(); sim(4);
        if (want.includes('praia')) measure('praia');
        // alto: 90 m sobre o mar, olhando para o horizonte
        look(470, 90, 2600, -90, -0.30); sim(0.5);
        if (want.includes('alto')) measure('alto');
        // perto: 1,6 m acima da superfície, em água de ~7 m
        look(520, WLv + 1.6, 2600, -90, -0.16); sim(0.5);
        if (want.includes('perto')) measure('perto');
        // vento fraco x forte, mesma vista (a deriva do vento e a amplitude seguem o espectro)
        look(520, WLv + 3.0, 2600, -90, -0.14);
        if (want.includes('fraco')) { Env.config.windBaseMps = 1.5; snapWind(); sim(3); measure('fraco'); }
        if (want.includes('forte')) { Env.config.windBaseMps = 11; snapWind(); sim(3); measure('forte'); }
        Env.config.windBaseMps = 4.5;
        // tempestade
        if (want.includes('tempestade')) { climaMapa.selecionar('tempestade', true); climaMapa.fixarHora(15.5); snapWind(); sim(60); look(470, 12, 2600, -90, -0.12); sim(0.2); measure('tempestade'); climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); snapWind(); sim(3); }
        // submersa: 1,2 m abaixo da superfície
        if (want.includes('submersa')) { look(520, WLv - 1.2, 2600, -90, 0.05); sim(8); measure('submersa', { dbg: { camY: fmt(camera.position.y), gy: fmt(gy(cam.x, cam.z)), surf: O2 ? fmt(Ocean.surfaceY(cam.x, cam.z, Env.t)) : null, WL: WLv } }); }
        // lago pequeno (corpo 2): câmera 2 m acima da água
        if (want.includes('lago')) { look(-2071, WLv + 2.0, -1761, -90, -0.10); sim(3); measure('lago'); }
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [W, H], ocean2: O2, atm: typeof ATM_ON !== 'undefined' ? ATM_ON : null,
          foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, results, shots };
      })()`);
      const png = info.shots; delete info.shots;
      for (const k of Object.keys(png)) if (shot) fs.writeFileSync(path.resolve(shot + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64'));
      info.errors = errs;
      const txt = JSON.stringify(info, null, 1); console.log('RESULTADO', txt); if (out) fs.writeFileSync(path.resolve(out), txt);
      clearTimeout(timer); app.exit(0);
    } catch (e) { console.log('FALHOU', e.message); clearTimeout(timer); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + (arg('--test') || '0,0,0,0') + q);
});
