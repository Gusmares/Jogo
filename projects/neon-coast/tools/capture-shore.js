// Captura a costa (Gate 6) em cenas FIXAS: câmera fixa, Math.random semeado, `?test=0,0,0,0`, mapa vale-do-sul.
//   npx electron projects/neon-coast/tools/capture-shore.js [--q "&noshore=1"] [--shot prefixo] [--out resultado.json] [--n 90] [--scenes calma,medias,...]
// Sem --q usa o G6 (shore.js + água do G5); com "&noshore=1" a costa volta EXATAMENTE ao G5 (o "antes"). Sem a malha de capture-ocean: o mesmo quadro de jogo simulado (relógio, céu, luz, água).
// Cenas (praia da lagoa a leste de Mandirituba, câmera em terra olhando o mar a +x):
//   calma · medias (vento 6 m/s) · subida / pico / recuo (3 quadros sequenciais do avanço e recuo, escolhidos pela posição da frente molhada) · ressaca (pico do evento) ·
//   molhada (areia logo depois da ressaca) · seca (60 s simulados depois) · carro (carro parado na linha d'água, com aderência/rolamento medidos ao longo de uma onda)
// JSON: ms de quadro (mediana/p95: céu + água + render + readPixels) por cena, Shore.stats() (volume, fluxo de fronteira, resíduo, custo), posição da frente, solo do carro, foliageFarCullOk, erros do console.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 90);
const scenes = (arg('--scenes') || 'calma,medias,ab,subida,pico,recuo,borda,ressaca,molhada,seca,carro').split(',');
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
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 580000);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); } }, 300); })`);
      const info = await win.webContents.executeJavaScript(`(async () => { try {
        POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
        const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const S_ON = typeof SHORE_ON !== 'undefined' && SHORE_ON;
        const hideDyn = (keep) => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh && c !== keep) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        const fmt = v => +v.toFixed(4);
        const px = new Uint8Array(4);
        let cam = { x: 0, y: 0, z: 2600, yaw: -Math.PI / 2, pitch: -0.1 }, keepCar = null;
        const place = () => {
          hideDyn(keepCar); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true);
          windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200;
        };
        const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
        // um quadro de jogo simulado, na ordem de main.js: relógio, céu, câmera final, enquadrar, luz, vegetação, ÁGUA (que roda o Shore)
        const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); updateWaterVisual(performance.now(), player, []); };
        const sim = (secs, dt = 1 / 20) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) step(dt); };
        const gy = (x, z) => carGroundHeight(x, z);
        const results = {}, shots = {};
        const stats = () => { if (!S_ON) return null; const s = Shore.stats(); return { active: s.active, tile: s.tile && [s.tile.x0, s.tile.z0, s.tile.nx, s.tile.dx], order: s.order, volumeM3: fmt(s.volumeM3 || 0), boundaryInM3: fmt(s.boundaryInM3 || 0), residualM3: +(s.residualM3 || 0).toExponential(2), clippedM3: +(s.clippedM3 || 0).toExponential(2),
          maxH: fmt(s.maxH || 0), maxSpeed: fmt(s.maxSpeed || 0), etaMax: fmt(s.etaMax || 0), wetCells: s.wetCells, subsLast: s.subsLast, costMsEma: fmt(s.costMsEma), costMsMax: fmt(s.costMsMax), dropped: fmt(s.dropped), degraded: s.degraded, storm01: fmt(s.storm01), resets: s.resets }; };
        const snap = (name, extra) => { step(0); postRender(); shots[name] = renderer.domElement.toDataURL('image/png'); if (extra) results[name] = Object.assign(results[name] || {}, extra); };
        const measure = (name, extra) => {
          for (let i = 0; i < 10; i++) { step(1 / 60); postRender(); }
          const ms = [];
          for (let i = 0; i < ${N}; i++) { const t0 = performance.now(); step(1 / 60); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
          step(0); postRender();
          const a = ms.slice().sort((x, y) => x - y), bg = scene.background, f = scene.fog;
          results[name] = Object.assign({ medianMs: fmt(a[Math.floor(a.length * .5)]), p95Ms: fmt(a[Math.floor(a.length * .95)]), shore: stats(), vento: fmt(Ocean.windMps), chuva: (typeof RAIN2_ON !== 'undefined' && RAIN2_ON) ? { any: fmt(rainMapU.any.value), far: fmt(rainMapU.far.value), seco: fmt(Rain.wetnessAt(xs - 40, ZB)), longe: fmt(Rain.wetnessAt(xs + 90, ZB + 60)), terra: fmt(Rain.wetnessAt(xs - 90, ZB - 30)) } : null,
            foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004 }, extra || {});
          shots[name] = renderer.domElement.toDataURL('image/png');
        };
        const look = (x, h, z, yawDeg, pitch) => { cam = { x, y: h, z, yaw: yawDeg * Math.PI / 180, pitch }; };
        const want = ${JSON.stringify(scenes)};
        if (${!!arg('--nosink')} && S_ON) Shore.attach({ wetSink: () => false });   // diagnóstico: sem alimentar o Rain
        Env.config.windBaseMps = 4.5; climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); sim(2);
        // linha d'água em repouso ao longo de z = 2600 (de terra, andando para o mar a +x)
        const ZB = 2600; let xs = null; const perfil = [];
        for (let x = 380; x < 560; x += 2) { const g = gy(x, ZB); if (x % 10 === 0) perfil.push([x, +g.toFixed(2)]); if (xs === null && g < WL) xs = x; }
        const camBeach = () => look(xs - 16, gy(xs - 16, ZB) + 2.0, ZB, -90, -0.13);
        camBeach(); sim(1);
        // frente molhada (m, +x = mar): o ponto mais a leste onde a lâmina ainda cobre o chão, varrendo do mar para a terra
        const frente = () => { if (!S_ON) return null; const o = {}; for (let x = xs + 40; x > xs - 40; x -= .25) { const s = Shore.sample(x, ZB, o); if (s.valid && s.h < .02) return x; } return null; };
        const frenteFalsa = () => { let best = null; for (let x = xs + 40; x > xs - 40; x -= .25) { const g = gy(x, ZB), lvl = (typeof waterLevelAt === 'function') ? waterLevelAt(x, ZB) : WL; if (g >= lvl) return x; } return best; };
        const fx = () => S_ON ? frente() : frenteFalsa();
        const infoExtra = { xs: +xs.toFixed(1), perfil };
        results.cena = infoExtra;
        // ---------- calma ----------
        Env.config.windBaseMps = 1.5; camBeach(); sim(40);
        if (want.includes('calma')) measure('calma');
        // ---------- médias ----------
        Env.config.windBaseMps = 6; sim(50);
        if (want.includes('medias')) measure('medias');
        // ---------- ab: custo do Shore medido DENTRO da mesma sessão, blocos de 20 quadros alternando ligado/desligado (cancela a deriva de carga da máquina) ----------
        if (want.includes('ab') && S_ON) {
          const on = [], off = [];
          for (let b = 0; b < 16; b++) {
            const lig = b % 2 === 0; Shore.setEnabled(lig); for (let i = 0; i < 8; i++) { step(1 / 60); postRender(); }
            for (let i = 0; i < 20; i++) { const t0 = performance.now(); step(1 / 60); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); (lig ? on : off).push(performance.now() - t0); }
          }
          Shore.setEnabled(true); sim(3);
          const med = a => { const q = a.slice().sort((x, y) => x - y); return [fmt(q[q.length >> 1]), fmt(q[Math.floor(q.length * .95)])]; };
          const [m1, p1] = med(on), [m0, p0] = med(off);
          results.ab = { ligado: { medianMs: m1, p95Ms: p1 }, desligado: { medianMs: m0, p95Ms: p0 }, deltaMedianaMs: fmt(m1 - m0), deltaP95Ms: fmt(p1 - p0), amostras: on.length };
        }
        // ---------- subida / pico / recuo: 3 quadros sequenciais do ciclo de avanço e recuo ----------
        if (want.includes('subida') || want.includes('pico') || want.includes('recuo')) {
          const ser = []; for (let i = 0; i < 400; i++) { step(1 / 20); const f = fx(); if (f !== null) ser.push(f); }   // 20 s: amplitude do ciclo
          let fmin = Math.min(...ser), fmax = Math.max(...ser), fm = .5 * (fmin + fmax);
          results.cicloFrente = { min: +fmin.toFixed(2), max: +fmax.toFixed(2), n: ser.length };
          let phase = 0, prev = fx(), got = {}, t0 = Env.t;
          for (let i = 0; i < 1600 && phase < 3; i++) {
            step(1 / 20); const f = fx(); if (f === null || prev === null) { prev = f; continue; }
            const range = fmax - fmin;
            if (phase === 0 && f < fm - .15 * range && prev >= f) { snap('subida', { frenteX: +f.toFixed(2), t: +(Env.t - t0).toFixed(2) }); phase = 1; }
            else if (phase === 1 && f <= fmin + .12 * range && f > prev) { snap('pico', { frenteX: +prev.toFixed(2), t: +(Env.t - t0).toFixed(2) }); phase = 2; }
            else if (phase === 2 && f > fm + .1 * range) { snap('recuo', { frenteX: +f.toFixed(2), t: +(Env.t - t0).toFixed(2) }); phase = 3; }
            prev = f;
          }
          for (const k of ['subida', 'pico', 'recuo']) if (!shots[k]) snap(k, { aviso: 'frente não detectada: quadro por tempo' });
          for (const k of ['subida', 'pico', 'recuo']) if (!want.includes(k)) delete shots[k];
        }
        // ---------- borda: lâmina e aresta de espuma vistas de perto (1 m acima da areia, olhando ao longo da costa) ----------
        if (want.includes('borda')) { look(xs - 6, gy(xs - 6, ZB) + 0.9, ZB, -90, -0.18); sim(2.5); /* o LOD do terreno precisa de alguns quadros para montar os blocos novos */ measure('borda', { frenteX: fx() }); }
        // ---------- ressaca ----------
        if (S_ON) Shore.storm({ duration: 100, heightGain: 1.0, period: 12, setup: .4 }); Env.config.windBaseMps = S_ON ? 6 : 6 + 7;   // sem Shore o vento equivalente (a ressaca soma 7 m/s ao vento do oceano) para o antes ser comparável
        const tS0 = Env.t; let envPk = 0, etaPk = -1e9;
        for (let i = 0; i < 20 * 38; i++) { step(1 / 20); if (S_ON) { envPk = Math.max(envPk, Shore.stormEnvelope(Env.t)); etaPk = Math.max(etaPk, Shore.stats().etaMax || -1e9); } }
        look(xs - 42, gy(xs - 42, ZB) + 2.6, ZB - 4, -80, -0.22); sim(0.2);
        if (want.includes('ressaca')) measure('ressaca', { envelope: S_ON ? fmt(Shore.stormEnvelope(Env.t)) : null, etaMaxM: fmt(etaPk), frenteX: fx() });
        // ---------- molhada: logo depois da ressaca (o evento dura 100 s) ----------
        sim(75); Env.config.windBaseMps = 3; sim(10);
        look(xs - 10, gy(xs - 10, ZB) + 3.2, ZB - 6, -80, -0.42); sim(0.2);
        if (want.includes('molhada')) measure('molhada', { envelope: S_ON ? fmt(Shore.stormEnvelope(Env.t)) : null });
        if (want.includes('molhada') && typeof Rain !== 'undefined') { const T = S_ON ? Shore.tile : null, fora = []; let n = 0, mx = 0; if (T) for (let x = camera.position.x - 150; x < camera.position.x + 150; x += 6) for (let z = camera.position.z - 150; z < camera.position.z + 150; z += 6) { const r = Rain.wetnessAt(x, z); if (r > .02) { n++; if (!(x >= T.x0 && x < T.x1 && z >= T.z0 && z < T.z1)) { fora.push([Math.round(x), Math.round(z), +r.toFixed(2)]); } mx = Math.max(mx, r); } } results.molhada.wetDbg = { celulas: n, max: mx, fora: fora.slice(0, 12), nFora: fora.length, cam: [camera.position.x, camera.position.z], org: rainMapU.org.value.toArray() }; }
        // ---------- seca: 60 s simulados depois (Rain seca o molhado, 24x o relógio de jogo) ----------
        sim(60);
        if (want.includes('seca')) measure('seca');
        // ---------- carro parado na linha d'água: aderência/rolamento ao longo de ondas ----------
        if (want.includes('carro')) {
          Env.config.windBaseMps = 6; if (S_ON) Shore.storm({ duration: 60, heightGain: 0.8, period: 10, setup: .3 }); sim(S_ON ? 14 : 10);   // a ressaca alonga o espraiamento até o eixo
          const cz = ZB + 3, ch = Math.PI / 2 + .3; let xc = xs; for (let x = xs + 30; x > xs - 40; x -= .25) if (gy(x, cz) >= WL + .09 && areiaDoTerreno(x, cz, Hq(x, cz))) { xc = x; break; }
          const cx = xc - 2.2;   // o eixo dianteiro (cx + 2.2) fica onde o chão está 9 cm acima do nível do mar (só a crista cobre: lâmina > 12 cm vira "lama"): o avanço da onda cobre e descobre
          const car = new Car(0xc02a2a, cx, cz, ch, false); car.mesh.position.set(cx, gy(cx, cz), cz); car.mesh.rotation.y = ch; car.mesh.visible = true; keepCar = car;
          const kx = cx - 5.5, kz = cz - 4.5; look(kx, gy(kx, kz) + 1.9, kz, Math.atan2(-(cx + 1 - kx), -(cz - kz)) * 180 / Math.PI, -0.2); sim(.2);
          const names = {}, grips = [], rolls = [], lv = []; let hmax = 0;
          for (let i = 0; i < 20 * 24; i++) { step(1 / 20); const g = sampleCarGround(cx + 2.2, cz); names[g.name] = (names[g.name] || 0) + 1; grips.push(g.grip); rolls.push(g.rolling); lv.push(waterLevelAt(cx + 2.2, cz) - g.height); if (S_ON) { const s = Shore.sample(cx + 2.2, cz); hmax = Math.max(hmax, s.h); } }
          measure('carro', { solo: names, gripMin: fmt(Math.min(...grips)), gripMax: fmt(Math.max(...grips)), rollMin: fmt(Math.min(...rolls)), rollMax: fmt(Math.max(...rolls)), lamina: { min: fmt(Math.min(...lv)), max: fmt(Math.max(...lv)) }, hSweMax: fmt(hmax) });
        }
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [renderer.domElement.width, renderer.domElement.height], shoreOn: S_ON, ocean2: typeof OCEAN2_ON !== 'undefined' && OCEAN2_ON,
          foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, results, shots };
      } catch (e) { return { falha: String(e && e.stack || e), shots: {} }; } })()`);
      const png = info.shots; delete info.shots;
      for (const k of Object.keys(png)) if (shot) fs.writeFileSync(path.resolve(shot + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64'));
      info.errors = errs;
      const txt = JSON.stringify(info, null, 1); console.log('RESULTADO', txt); if (out) fs.writeFileSync(path.resolve(out), txt);
      clearTimeout(timer); app.exit(0);
    } catch (e) { console.log('FALHOU', e.message); clearTimeout(timer); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + (arg('--test') || '0,0,0,0') + q);
});
