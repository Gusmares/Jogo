// Captura o solo deformável (Gate 7) em cenas FIXAS: câmera fixa, Math.random semeado, `?test=0,0,0,0`, mapa vale-do-sul.
//   npx electron projects/neon-coast/tools/capture-soil.js [--q "&nosoil2=1"] [--shot prefixo] [--out resultado.json] [--n 90] [--scenes seca,umida,lama,pegadas,derrapagem,passe,custo]
// Sem --q usa o G7 (soil.js + marcasSolo); com "&nosoil2=1" o jogo volta EXATAMENTE ao G6 (marcasAreia antiga: o "antes").
// Cenas (praia da lagoa a leste de Mandirituba, z = 2600; a lama é a pista de terra perto do spawn):
//   seca        carro (Gol) sobre areia seca, 5 s de aceleração em linha reta e depois S: sulcos, bermas, piso do pneu
//   umida       carro na areia úmida logo acima do espraiamento
//   lama        pista de terra com chuva forçada (tempestade, 90 s): o carro faz sulcos de lama
//   pegadas     personagem andando e correndo (um evento por passada, pegada de sola)
//   derrapagem  carro de freio de mão + acelerador (slip alto): poeira/grãos e escavação
//   passe       as marcas da 'seca' 60 s simulados depois, SEM chuva (areia seca: só o vento/relaxamento) e COM chuva (tempestade), mesma câmera
//   neve        zona de neve de teste sobre a areia, carro passando
//   custo       carro dando voltas na areia por N quadros medidos (CPU + GPU + readPixels): a mediana/p95 de 'antes' (?nosoil2=1) e 'depois'
// JSON: ms de quadro por cena, Soil.volumeStats(), contagem de poeira emitida, solo amostrado, foliageFarCullOk, erros do console.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 90);
const scenes = (arg('--scenes') || 'seca,umida,lama,pegadas,derrapagem,passe,neve,custo').split(',');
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
        const S2 = typeof SOIL2_ON !== 'undefined' && SOIL2_ON;
        const hideDyn = (keep) => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh && c !== keep) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        const fmt = v => +v.toFixed(4);
        const px = new Uint8Array(4);
        let glue = 0, fis = 0, cam = { x: 0, y: 0, z: 2600, yaw: -Math.PI / 2, pitch: -0.1 }, keepCar = null, actor = null;
        const place = () => { hideDyn(keepCar); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true); windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200; };
        const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
        // um quadro de jogo simulado na ordem de main.js: relógio, céu, física dos carros (passo fixo), marcas no solo (Soil), câmera, luz, vegetação, água
        const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); let tp = performance.now(); if (keepCar) { updateCars(dt); } const tq = performance.now(); atualizarMarcasAreia(actor || player, cars, dt); glue = performance.now() - tq; fis = tq - tp; scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); updateWaterVisual(performance.now(), player, []); };
        const sim = (secs, dt = 1 / 20) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) step(dt); };
        const gy = (x, z) => carGroundHeight(x, z);
        const results = {}, shots = {};
        const vol = () => { if (!S2) return null; const v = Soil.volumeStats(); const o = {}; for (const k of Object.keys(v)) o[k] = typeof v[k] === 'number' ? +v[k].toPrecision(5) : v[k]; return o; };
        const snap = (name, extra) => { for (let i = 0; i < 6; i++) step(0); postRender(); shots[name] = renderer.domElement.toDataURL('image/png'); results[name] = Object.assign(results[name] || {}, { soil: vol(), poeira: S2 ? soilVfx.emitidos : null }, extra || {}); };
        const measure = (name, extra, drive) => {
          for (let i = 0; i < 10; i++) { if (drive) drive(i); step(1 / 60); postRender(); }
          const ms = [], gl_ = [], fi_ = [];
          for (let i = 0; i < ${N}; i++) { if (drive) drive(i); const t0 = performance.now(); step(1 / 60); gl_.push(glue); fi_.push(fis); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
          const med = v => { const q = v.slice().sort((x, y) => x - y); return [fmt(q[q.length >> 1]), fmt(q[Math.floor(q.length * .95)])]; };
          const a = ms.slice().sort((x, y) => x - y), bg = scene.background, f = scene.fog;
          results[name] = Object.assign({ medianMs: fmt(a[Math.floor(a.length * .5)]), p95Ms: fmt(a[Math.floor(a.length * .95)]), cpuMarcasMs: med(gl_), cpuFisicaMs: med(fi_), soil: vol(), poeira: S2 ? soilVfx.emitidos : null,
            foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004 }, extra || {});
        };
        const lookAt = (x, y, z, tx, ty, tz) => { const dx = tx - x, dy = ty - y, dz = tz - z; cam = { x, y, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }; };
        const want = ${JSON.stringify(scenes)};
        Env.config.windBaseMps = 3; climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); sim(2);
        const ZB = 2600; let xs = null;
        for (let x = 380; x < 560; x += 1) { if (xs === null && gy(x, ZB) < WL) xs = x; }
        // a praia é uma faixa diagonal (areia seca 'D' de ~8 m de largura, areia úmida 'w' do lado do mar): pista ao longo dela, rumo SO (h = -45 graus), B(s, off) = ponto da faixa
        const hB = -Math.PI / 4, nB = [Math.SQRT1_2, Math.SQRT1_2], B = (s, off = 0) => [488 - Math.SQRT1_2 * s + nB[0] * off, 2570 + Math.SQRT1_2 * s + nB[1] * off];
        const hold = (off0, thr, extra) => t => { const c = keepCar, d = (c.x - 488) * nB[0] + (c.z - 2570) * nB[1] - off0, e = Math.atan2(Math.sin(c.h - hB), Math.cos(c.h - hB)); return Object.assign({ throttle: thr, steer: clamp(-1.5 * e - .08 * d, -.5, .5) }, extra); };
        results.cena = { xs, WL, secoEm: B(-40), umidoEm: B(-40, 9), hSeco: +gy(...B(-40)).toFixed(2), hUmido: +gy(...B(-40, 9)).toFixed(2) };
        const novoCarro = (x, z, h) => { if (keepCar) { keepCar.mesh.visible = false; const i = cars.indexOf(keepCar); if (i >= 0) cars.splice(i, 1); setCarControl(keepCar, null); }
          const car = new Car(0xc02a2a, x, z, h, false); car.mesh.position.set(x, gy(x, z), z); car.mesh.rotation.y = h; car.mesh.visible = true; keepCar = car; actor = { x, z, y: gy(x, z), h, vx: 0, vz: 0, car, dead: false, trans: false }; return car; };
        const para = () => { setCarControl(keepCar, { throttle: 0, brake: 1, park: true }); };
        const solos = {};
        const rodaCena = (nome, ctl, secs, dt = 1 / 60) => { // dirige com o controle ctl(t) por secs segundos; devolve os nomes de solo sob as rodas
          const nomes = {}; const n = Math.round(secs / dt);
          for (let i = 0; i < n; i++) { setCarControl(keepCar, ctl(i * dt)); step(dt); actor.x = keepCar.x; actor.z = keepCar.z; for (const w of keepCar.physics.wheels) if (w.g) nomes[w.g.name] = (nomes[w.g.name] || 0) + 1; }
          solos[nome] = nomes; return nomes;
        };
        const camLado = (cx, cz, h, off = 6.5, alt = 2.6, ahead = 6) => { const fx = Math.sin(h), fz = Math.cos(h); lookAt(cx - fx * ahead * .2 + fz * off, gy(cx, cz) + alt, cz - fz * ahead * .2 - fx * off, cx + fx * ahead, gy(cx, cz) + .05, cz + fz * ahead); };
        let trilha = null;
        // ---------- seca ----------
        {
          const [x0, z0] = B(-45), c = novoCarro(x0, z0, hB); sim(.3);
          rodaCena('seca', t => hold(0, t < 3 ? .9 : .45)(t), 6.5);
          const mx = c.x, mz = c.z; para(); sim(1.2, 1 / 60);
          trilha = { x: mx, z: mz, h: c.h };
          camLado(mx + 7, mz - 7, hB, 6.5, 2.4, 7);
          if (want.includes('seca')) snap('seca', { carro: [+c.x.toFixed(1), +c.z.toFixed(1), +c.speed.toFixed(2)], solo: solos.seca, sampleSoil: S2 ? (() => { const s = Soil.sample(c.x, c.z); return { materialId: s.materialId, heightM: +s.heightM.toFixed(4), sinkageM: +s.sinkageM.toFixed(4), compaction01: +s.compaction01.toFixed(3), rollingResistance: +s.rollingResistance.toFixed(4), version: s.version }; })() : null });
          if (want.includes('seca')) { const g = sampleCarGround(c.x, c.z); results.seca.grip = fmt(g.grip); results.seca.rolling = fmt(g.rolling); camLado(c.x + 3, c.z - 3, hB, 1.2, .9, 2.5); sim(.1); snap('seca-perto'); }
        }
        // ---------- passe: 60 s depois (sem chuva e com chuva) a partir do MESMO estado ----------
        if (want.includes('passe') && trilha) {
          const c = keepCar; const salvo = S2 ? Soil.save() : null; const v0 = vol();
          camLado(trilha.x + 7, trilha.z - 7, hB, 6.5, 2.4, 7);
          Env.config.windBaseMps = 8; climaMapa.selecionar('sol', true); sim(60, 1 / 10);
          snap('passe-seco', { volAntes: v0 });
          if (S2) { const ok = Soil.load(salvo); results.passeLoad = ok; marcasSolo.limpar(); marcasSolo.avisar(); sim(.5, 1 / 20); const v1 = vol(); results.passeLoadVol = v1; }
          climaMapa.selecionar('tempestade', true); sim(60, 1 / 10);
          snap('passe-chuva', { chuva: fmt(climaMapa.intensidade), umidadeSolo: fmt(climaMapa.umidadeSolo) });
          climaMapa.selecionar('sol', true); Env.config.windBaseMps = 3; sim(8);
        }
        // ---------- úmida ----------
        if (want.includes('umida')) {
          const [x0, z0] = B(-5, 7), c = novoCarro(x0, z0, hB); sim(.3);
          rodaCena('umida', t => hold(7, t < 3 ? .9 : .5)(t), 5); para(); sim(1.2, 1 / 60);
          camLado(c.x + 7, c.z - 7, hB, 6, 2.3, 6);
          snap('umida', { carro: [+c.x.toFixed(1), +c.z.toFixed(1)], solo: solos.umida });
          const g = sampleCarGround(c.x, c.z); results.umida.grip = fmt(g.grip); results.umida.rolling = fmt(g.rolling);
        }
        // ---------- lama: pista de terra com tempestade forçada ----------
        if (want.includes('lama')) {
          let best = null; const P0 = { x: -41, z: 2072 };
          for (const lista of ROAD_CELLS.values()) for (const s of lista) if (s.tipo === 'terra') { const d = Math.hypot((s.a.x + s.b.x) / 2 - P0.x, (s.a.z + s.b.z) / 2 - P0.z); if (!best || d < best.d) best = { d, s }; }
          const s = best.s, h = Math.atan2(s.dx, s.dz), sx = s.a.x - Math.sin(h) * 6, sz = s.a.z - Math.cos(h) * 6;
          camLado(sx + Math.sin(h) * 6, sz + Math.cos(h) * 6, h, 5.5, 2.2, 6);   // a câmera vai para a pista ANTES da chuva (o molhado do Rain acompanha a câmera)
          climaMapa.selecionar('tempestade', true); climaMapa.fixarHora(15.5); sim(90, 1 / 20);
          climaMapa.selecionar('chuva', true); climaMapa.fixarHora(16.1); sim(4, 1 / 20);   // depois da tempestade, chuva moderada (luz melhor): a pista segue molhada (poças e lama)
          const c = novoCarro(sx, sz, h); sim(.3);
          rodaCena('lama', t => ({ throttle: t < 1.8 ? .75 : 0, brake: t < 1.8 ? 0 : .5, steer: 0 }), 3.2); para(); sim(1.2, 1 / 60);
          { const fx = Math.sin(c.h), fz = Math.cos(c.h); lookAt(c.x - fx * 7.5 + fz * 1.3, gy(c.x, c.z) + 1.5, c.z - fz * 7.5 - fx * 1.3, c.x - fx * 1.5, gy(c.x, c.z) - .1, c.z - fz * 1.5); }
          snap('lama', { inicio: [+sx.toFixed(1), +sz.toFixed(1), +h.toFixed(3), s.a.x, s.a.z, s.b.x, s.b.z, s.dx, s.dz], carro: [+c.x.toFixed(1), +c.z.toFixed(1)], lamaV: typeof lamaEstradaEm === 'function' ? fmt(lamaEstradaEm(c.x, c.z)) : null, solo: solos.lama, via: roadSurfaceAt(c.x, c.z)?.tipo || null });
          const g = sampleCarGround(c.x, c.z); results.lama.grip = fmt(g.grip); results.lama.rolling = fmt(g.rolling); results.lama.soloNome = g.name;
          climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5); sim(10);
        }
        // ---------- pegadas ----------
        if (want.includes('pegadas')) {
          if (keepCar) { keepCar.mesh.visible = false; const i = cars.indexOf(keepCar); if (i >= 0) cars.splice(i, 1); keepCar = null; }
          const [px0, pz0] = B(70); actor = { x: px0, z: pz0, y: gy(px0, pz0), h: hB, vx: 0, vz: 0, car: null, dead: false, trans: false };
          sim(.3);
          const walk = (secs, v) => { const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { actor.vx = Math.sin(actor.h) * v; actor.vz = Math.cos(actor.h) * v; actor.x += actor.vx / 60; actor.z += actor.vz / 60; actor.y = gy(actor.x, actor.z); step(1 / 60); } };
          walk(4, 1.7); walk(3, 5.5); actor.vx = actor.vz = 0; sim(.5, 1 / 60);
          const tx = actor.x + Math.SQRT1_2 * 3.5, tz = actor.z - Math.SQRT1_2 * 3.5;   // meio da trilha (atrás do personagem)
          lookAt(tx + nB[0] * 2.4 - Math.SQRT1_2 * 1.5, gy(tx, tz) + 1.5, tz + nB[1] * 2.4 + Math.SQRT1_2 * 1.5, tx, gy(tx, tz), tz);
          snap('pegadas', { passadas: S2 ? Soil.treadCount : null });
          lookAt(tx + nB[0] * .9, gy(tx, tz) + .8, tz + nB[1] * .9, tx, gy(tx, tz), tz);
          snap('pegadas-perto');
        }
        // ---------- derrapagem ----------
        if (want.includes('derrapagem')) {
          const [dx0, dz0] = B(30), c = novoCarro(dx0, dz0, hB); sim(.3); const e0 = S2 ? soilVfx.emitidos : 0;
          rodaCena('derrapagem', t => t < 1.6 ? hold(0, 1)(t) : { throttle: 1, steer: t < 3.2 ? .9 : -.9, handbrake: t < 4.6 }, 5.5); para(); sim(.6, 1 / 60);
          camLado(c.x + 5, c.z - 5, hB, 7, 3.4, 3);
          snap('derrapagem', { poeiraCena: S2 ? soilVfx.emitidos - e0 : 0, carro: [+c.x.toFixed(1), +c.z.toFixed(1)], solo: solos.derrapagem });
        }
        // ---------- neve ----------
        if (want.includes('neve') && S2) {
          const [nx0, nz0] = B(88), [sx0, sz0] = B(105), c = novoCarro(nx0, nz0, hB); soilZonaNeve(sx0, sz0, 26); sim(.3);
          rodaCena('neve', t => hold(0, t < 3 ? .8 : .4)(t), 5.5); para(); sim(1, 1 / 60);
          camLado(c.x + 6, c.z - 6, hB, 5.5, 2.3, 6);
          snap('neve', { solo: solos.neve, snowGrip: fmt(sampleCarGround(c.x, c.z).grip) }); soilZonaNeve(0, 0, 0);
        }
        // ---------- custo: carro dando voltas na areia seca, quadros medidos ----------
        if (want.includes('custo')) {
          const [kx0, kz0] = B(-48), c = novoCarro(kx0, kz0, hB); sim(.3);
          camLado(kx0 - 24, kz0 + 24, hB, 8, 3, 8);
          measure('custo', { solo: solos.custo }, i => { setCarControl(keepCar, hold(0, .7)()); actor.x = keepCar.x; actor.z = keepCar.z; });
          para(); sim(1, 1 / 60);
          results.custo.estado = S2 ? { fila: marcasSolo.fila, stats: marcasSolo.stats } : null;
        }
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [renderer.domElement.width, renderer.domElement.height], soil2On: S2,
          foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, results, solos, shots };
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
