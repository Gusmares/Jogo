// Captura a chuva e as superfícies molhadas (Gate 4) em cenas FIXAS: câmera fixa, Math.random semeado, `?test=0,0,0,0`, mapa vale-do-sul.
//   npx electron projects/neon-coast/tools/capture-rain.js [--q "&norain2=1"] [--shot prefixo] [--out resultado.json] [--n 90] [--scenes seco,chuva,...]
// Sem --q usa o G4 (rain.js + sky.js + solo-pbr.js); com "&norain2=1" o comportamento do G3 (o "antes").
// Cenas (todas na pista de terra do vale-do-sul, perto do spawn):
//   seco        sol, nada molhado
//   chuva       tempestade, 90 s simulados de chuva forte (vista alta) e chuva-baixa (câmera a 0,9 m, olhando para a pista)
//   poca        chuva parou há ~12 s; câmera mira a maior poça da grade (se houver), a 1,3 m de altura
//   secando     sol, 60 s simulados depois da chuva (mesma vista de 'chuva')
//   coberto     galpão de teste (caixa de colisão + telhado) ao lado da pista, tempestade: 'coberto-fora' (vista lateral do galpão) e 'coberto-dentro' (de dentro para fora)
//   relampago   tempestade ao anoitecer, no pico do clarão de um raio
// JSON: ms de quadro (mediana/p95 de atualização do céu+chuva + render + readPixels), custo de CPU do Rain por quadro, estatísticas da grade (blocos, células, poças), erros do console.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 90);
const scenes = (arg('--scenes') || 'seco,chuva,poca,secando,coberto,relampago').split(',');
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
        const R2 = typeof RAIN2_ON !== 'undefined' && RAIN2_ON;
        const dyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        const P = { x: -41, z: 2072 };
        player.x = P.x; player.z = P.z; player.y = carGroundHeight(P.x, P.z); player.vx = player.vz = 0; updateMapGens(0, true);
        camera.position.set(P.x, carGroundHeight(P.x, P.z) + 1.7, P.z);
        const fmt = v => +v.toFixed(4), deg = Math.PI / 180;
        const W = renderer.domElement.width, H = renderer.domElement.height, px = new Uint8Array(4);
        let cam = { x: P.x, y: carGroundHeight(P.x, P.z) + 1.7, z: P.z, yaw: Math.PI, pitch: -0.06 };
        const place = () => {
          dyn(); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true);
          windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200;
        };
        const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
        // um quadro de jogo simulado: relógio, céu (avanca+chuva), câmera final, enquadrar (nuvens, chuva, janelas de textura)
        const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); };
        const sim = (secs, dt = 1 / 20) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) step(dt); };
        const semFlash = () => { const nv = climaMapa.nuvens3d; for (let i = 0; i < 40 && nv && nv.uniforms.uFlash.value > 0; i++) step(0.05); };
        const shotNow = () => renderer.domElement.toDataURL('image/png');
        const lum = (a, b) => { const buf = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); let s = 0, n = 0; for (let j = Math.floor(H * a); j < Math.floor(H * b); j++) for (let i = 0; i < W; i += 2) { const k = (j * W + i) * 4; s += (0.299 * buf[k] + 0.587 * buf[k + 1] + 0.114 * buf[k + 2]) / 255; n++; } return s / n; };
        const results = {}, shots = {};
        const measure = (name, extra) => {
          for (let i = 0; i < 10; i++) { step(1 / 60); postRender(); }
          const ms = [], cpu = [];
          for (let i = 0; i < ${N}; i++) {
            const t0 = performance.now(); step(1 / 60); const t1 = performance.now(); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t2 = performance.now();
            ms.push(t2 - t0); cpu.push(t1 - t0);
          }
          step(0); postRender();
          const so = a => a.slice().sort((x, y) => x - y), a = so(ms), c = so(cpu);
          const png = shotNow();
          const wet = (typeof Rain !== 'undefined' && R2) ? { local: fmt(Rain.wetnessAt(cam.x, cam.z)), puddle: fmt(Rain.puddleAt(cam.x, cam.z)) } : null;
          results[name] = Object.assign({ medianMs: fmt(a[Math.floor(a.length * .5)]), p95Ms: fmt(a[Math.floor(a.length * .95)]), stepCpuMedianMs: fmt(c[Math.floor(c.length * .5)]), stepCpuP95Ms: fmt(c[Math.floor(c.length * .95)]),
            lumBottom: fmt(lum(0, .4)), chuva: fmt(climaMapa.intensidade), umidadeSolo: fmt(climaMapa.umidadeSolo), wet }, extra || {});
          if (!(name === 'relampago' && shots.relampago)) shots[name] = png;
        };
        const grade = () => { if (!R2) return null; const s = Rain.stats(); let maxP = 0, nP = 0, best = null; const hist = [0, 0, 0, 0, 0]; for (let x = cam.x - 110; x < cam.x + 110; x += 2) for (let z = cam.z - 110; z < cam.z + 110; z += 2) { const d = Rain.puddleDepthMmAt(x, z); if (d > 1.2) nP++; hist[d > 100 ? 4 : d > 20 ? 3 : d > 5 ? 2 : d > 1.2 ? 1 : 0]++; if (d > maxP) { maxP = d; best = [x, z]; } } return { chunks: s.chunks, storedMm: fmt(s.storedMm), rainMm: fmt(s.rainMm), evapMm: fmt(s.evapMm), lostMm: fmt(s.lostMm), deepMm: fmt(s.deepMm), puddleCells: nP, maxPuddleMm: fmt(maxP), best, hist, topCell: best && Rain.cellAt(best[0], best[1]), hAround: best && [[-2,0],[2,0],[0,-2],[0,2]].map(o => +(gy(best[0]+o[0], best[1]+o[1]) - gy(best[0], best[1])).toFixed(3)) }; };
        window.__R = { sim, step };
        const gy = (x, z) => carGroundHeight(x, z);
        const want = ${JSON.stringify(scenes)};
        // --- seco
        climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); sim(3);
        if (want.includes('seco')) measure('seco');
        // --- chuva forte
        climaMapa.selecionar('tempestade', true); climaMapa.fixarHora(15.5);
        sim(${arg('--chuva') || 90}); semFlash();
        if (want.includes('chuva')) { measure('chuva', { grade: grade() }); cam = Object.assign({}, cam, { y: gy(P.x, P.z) + 0.9, pitch: -0.12 }); sim(0.2); semFlash(); measure('chuva-baixa'); cam = Object.assign({}, cam, { y: gy(P.x, P.z) + 1.7, pitch: -0.06 }); }
        // --- chuva parou: poça
        climaMapa.selecionar('sol', false); climaMapa.fixarHora(15.5); sim(12);
        const g1 = grade();
        if (want.includes('poca')) {
          const b = g1 && g1.best, c0 = Object.assign({}, cam);
          if (b) { const dx = b[0] - P.x, dz = b[1] - P.z, d = Math.max(1, Math.hypot(dx, dz)), ux = dx / d, uz = dz / d; cam = { x: b[0] - ux * 8 + (-uz) * 1.5, y: gy(b[0] - ux * 8, b[1] - uz * 8) + 1.3, z: b[1] - uz * 8 + ux * 1.5, yaw: Math.atan2(-ux, -uz), pitch: -0.10 }; }
          sim(0.2); measure('poca', { grade: g1, alvo: b }); cam = c0;
        }
        // --- secando: 60 s simulados depois da chuva
        if (want.includes('secando')) { sim(48); step(0); measure('secando', { grade: grade() }); }
        // --- cobertura: galpão de teste ao lado da pista
        if (want.includes('coberto')) {
          const x0 = P.x + 7, x1 = P.x + 21, z0 = P.z + 10, z1 = P.z + 24, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
          let top = -1e9; for (let x = x0; x <= x1; x += 2) for (let z = z0; z <= z1; z += 2) top = Math.max(top, Hq(x, z));
          const ry = top + 3.6, mk = (w, h, d, x, y, z, c) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), materialMolhado(new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }), 0.78)); m.position.set(x, y, z); scene.add(m); return m; };
          mk(x1 - x0 + 1.2, 0.3, z1 - z0 + 1.2, cx, ry, cz, 0x8a8f94);
          for (const [px_, pz_] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) mk(0.35, ry - top + 1, 0.35, px_, (ry + top - 1) / 2, pz_, 0x6a6d70);
          addCollider({ x0: x0 - .6, x1: x1 + .6, z0: z0 - .6, z1: z1 + .6, h: ry + 0.15, y0: top, map: true });
          if (R2) { Rain.refreshCover(); }
          climaMapa.selecionar('tempestade', true); climaMapa.fixarHora(15.5); sim(${arg('--chuva') || 90}); semFlash();
          const look = (fx, fz, tx, tz, h) => ({ x: fx, y: gy(fx, fz) + h, z: fz, yaw: Math.atan2(-(tx - fx), -(tz - fz)), pitch: -0.05 });
          cam = look(cx - 17, cz - 3, cx, cz, 1.7); sim(0.2); semFlash();
          measure('coberto-fora', { cobertura: R2 ? { sob: fmt(Rain.exposedAt(cx, cz)), fora: fmt(Rain.exposedAt(cx - 22, cz)), wetSob: fmt(Rain.wetnessAt(cx, cz)), wetFora: fmt(Rain.wetnessAt(cx - 22, cz)) } : null });
          cam = look(cx, cz, cx - 20, cz - 2, 1.7); cam.y = Math.max(cam.y, gy(cx, cz) + 1.7); sim(0.2); semFlash(); measure('coberto-dentro');
          cam = { x: P.x, y: gy(P.x, P.z) + 1.7, z: P.z, yaw: Math.PI, pitch: -0.06 };
        }
        // --- relâmpago
        if (want.includes('relampago')) {
          climaMapa.selecionar('tempestade', true); climaMapa.fixarHora(19.4); sim(25); semFlash();
          let ev = climaMapa.relampago ? climaMapa.relampago() : null; for (let i = 0; i < 12 && R2 && !ev; i++) { sim(2); semFlash(); ev = climaMapa.relampago(); }
          for (let i = 0; i < 2; i++) step(0.02);
          postRender(); shots.relampago = shotNow();   // o clarão dura ~0,4 s: o PNG sai já no pico, antes de qualquer laço de medição
          measure('relampago', { raio: ev ? { dist: fmt(ev.dist), delayS: fmt(ev.tHear - ev.strikeT), flash01: fmt(ev.flash01) } : null });
        }
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [W, H], rain2: R2, atm: typeof ATM_ON !== 'undefined' ? ATM_ON : null,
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
