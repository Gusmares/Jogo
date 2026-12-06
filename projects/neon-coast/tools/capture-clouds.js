// Captura as nuvens (Gate 3) em perfis de clima FIXOS, com câmera fixa e Math.random semeado; mede ms de quadro e a estabilidade temporal.
//   npx electron projects/neon-coast/tools/capture-clouds.js [--q "&noclouds3d=1"] [--shot prefixo] [--out resultado.json] [--profiles sol,tarde,chuva,tempestade]
//                                                           [--hour 13.5] [--views horiz,zenite,sol] [--n 120] [--seq] [--flicker] [--nocloud]
// Sem --q usa as nuvens 3D (js/world/clouds.js + passe de ray marching em sky.js); com "&noclouds3d=1" as nuvens do G2 (o "antes").
// Vistas: 'horiz' (azimute oposto ao sol, pitch 8°: bases e horizonte), 'zenite' (pitch 70°), 'sol' (azimute do sol, pitch 12°), 'baixo' (pitch 0°).
// --seq: 5 quadros espaçados 2 s de tempo de jogo (câmera fixa) da vista 'horiz' do 1º perfil: confere movimento coerente e ausência de ghosting.
// --flicker: com câmera parada e com câmera girando 0,25°/quadro, mede a diferença média absoluta entre quadros consecutivos no céu (0..255).
// --pre "js": código executado na página antes das capturas (experimentos: uniforms em climaMapa.nuvens3d.uniforms).
// --nocloud: esconde as nuvens (custo-base do quadro, para subtrair).
// JSON: ms de quadro (mediana/p95 de postRender+readPixels), luminância do terço de cima, foliageFarCullOk, estado das nuvens (passes/resets) e erros do console.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 60), HOUR = arg('--hour');
const profiles = (arg('--profiles') || 'sol,tarde,chuva,tempestade').split(',');
const viewNames = (arg('--views') || 'horiz,zenite,sol').split(',');
const PRE = arg('--pre') || '', SEQ = args.includes('--seq'), FLICKER = args.includes('--flicker'), NOCLOUD = args.includes('--nocloud');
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
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 540000);
  win.webContents.once('did-finish-load', async () => {
    try {
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); } }, 300); })`);
      const info = await win.webContents.executeJavaScript(`(async () => {
        window.__run = secs => { let T = last; const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { T += 1000 / 60; frame(T); } };
        POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
        const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const dyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
        const P = { x: 0, z: 2064, up: 30 };
        player.x = P.x; player.z = P.z; player.y = carGroundHeight(P.x, P.z); player.vx = player.vz = 0; updateMapGens(0, true);
        climaMapa.selecionar('sol', true);
        for (let i = 0; i < 120; i++) { if (i % 30 === 0) updateMapGens(0.5); window.__run(1 / 60); }
        const y = carGroundHeight(P.x, P.z) + P.up, results = {}, fmt = v => +v.toFixed(4);
        const W = renderer.domElement.width, H = renderer.domElement.height, buf = new Uint8Array(W * H * 4), px = new Uint8Array(4);
        const topLum = () => { let s = 0, n = 0; for (let j = H - Math.floor(H / 3); j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 4; s += (0.299 * buf[k] + 0.587 * buf[k + 1] + 0.114 * buf[k + 2]) / 255; n++; } return s / n; };
        const place = (yaw, pitch) => {
          dyn(); camera.position.set(P.x, y, P.z); camera.rotation.order = 'YXZ'; camera.rotation.set(pitch, yaw, 0); camera.updateMatrixWorld(true);
          windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200;
          updateSky(0); climaMapa.enquadrar();
          sunLight.target.position.set(P.x, 0, P.z); sunLight.position.set(P.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, P.z + sunDir.z * 160);
          sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate();
          sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position);
          updateVegetationCulling();
          if (${NOCLOUD}) for (const o of scene.children) if (o.material && o.material.fragmentShader && (o.material.fragmentShader.includes('marchClouds') || o.material.fragmentShader.includes('tClouds'))) o.visible = false;
        };
        const yawOf = d => Math.atan2(-d.x, -d.z);
        const deg = Math.PI / 180;
        const snapClima = () => { if (typeof Clouds !== 'undefined') Clouds.update(0, Clouds.readClimate(), { snap: true }); };
        const shotNow = () => renderer.domElement.toDataURL('image/png');
        ${PRE}
        const frames = [];
        for (const prof of ${JSON.stringify(profiles)}) {
          climaMapa.selecionar(prof, true);
          ${HOUR ? 'if (climaMapa.fixarHora) climaMapa.fixarHora(' + HOUR + ');' : ''}
          for (let i = 0; i < 180; i++) window.__run(1 / 60);
          snapClima(); updateSky(0);
          const sd = sunDir.clone();
          const views = { horiz: [yawOf({ x: -sd.x, z: -sd.z }), 8 * deg], zenite: [yawOf({ x: -sd.x, z: -sd.z }), 70 * deg], sol: [yawOf(sd), 12 * deg], baixo: [yawOf({ x: -sd.x, z: -sd.z }), 0] };
          for (const name of ${JSON.stringify(viewNames)}) {
            const [yaw, pitch] = views[name];
            for (let i = 0; i < 12; i++) { place(yaw, pitch); postRender(); }
            const ms = [];
            for (let i = 0; i < ${N}; i++) { place(yaw, pitch); const t0 = performance.now(); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
            place(yaw, pitch); postRender(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            const png = shotNow(), so = ms.slice().sort((a, b) => a - b), nv = climaMapa.nuvens3d;
            results[prof + '_' + name] = { profile: prof, view: name, medianMs: fmt(so[Math.floor(so.length * 0.5)]), p95Ms: fmt(so[Math.floor(so.length * 0.95)]), lumSky: fmt(topLum()),
              sunY: fmt(sd.y), sunI: fmt(sunLight.intensity), sombraSolo: fmt(climaMapa.sombraSolo === undefined ? 1 : climaMapa.sombraSolo), clouds3d: nv ? { passes: nv.estat.passes, resets: nv.estat.resets, last: nv.ultimoReset, size: [nv.larg, nv.alt] } : null,
              state: typeof Clouds !== 'undefined' ? { fair: fmt(Clouds.state.fair), ci: fmt(Clouds.state.ci), rain: fmt(Clouds.state.rain), frente: fmt(Clouds.state.frente) } : null, png };
          }
        }
        if (${SEQ}) {   // 5 quadros espaçados 2 s de jogo, câmera fixa
          climaMapa.selecionar(${JSON.stringify(profiles[0])}, true); for (let i = 0; i < 180; i++) window.__run(1 / 60); snapClima(); updateSky(0);
          const sd = sunDir.clone(), yaw = yawOf({ x: -sd.x, z: -sd.z });
          for (let k = 0; k < 5; k++) {
            if (k) window.__run(2);
            for (let i = 0; i < 8; i++) { place(yaw, 8 * deg); postRender(); }
            frames.push(shotNow());
          }
        }
        const flick = {};
        if (${FLICKER}) {
          climaMapa.selecionar(${JSON.stringify(profiles[0])}, true); for (let i = 0; i < 180; i++) window.__run(1 / 60); snapClima(); updateSky(0);
          const sd = sunDir.clone(), yaw0 = yawOf({ x: -sd.x, z: -sd.z });
          const skyRows = (a, b) => { let s = 0, n = 0; for (let j = H - Math.floor(H / 3); j < H; j++) for (let i = 0; i < W; i += 2) { const k = (j * W + i) * 4; s += Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]); n += 3; } return s / n; };
          for (const mode of ['parada', 'girando']) {
            let prev = null; const ds = []; let yaw = yaw0;
            for (let i = 0; i < 60; i++) {
              if (mode === 'girando') yaw += 0.25 * deg;
              window.__run(1 / 60); place(yaw, 8 * deg); postRender(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
              if (mode === 'girando' && prev) { /* compara com o mesmo quadro sem histórico: reseta e re-renderiza */ }
              if (prev && i > 20) ds.push(skyRows(buf, prev));
              prev = new Uint8Array(buf);
            }
            flick[mode] = fmt(ds.reduce((a, b) => a + b, 0) / ds.length);
          }
        }
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [W, H], clouds3d: !!climaMapa.nuvens3d, atm: typeof ATM_ON !== 'undefined' ? ATM_ON : null,
          foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, flicker: flick, results, frames };
      })()`);
      const png = {};
      for (const k of Object.keys(info.results)) { png[k] = info.results[k].png; delete info.results[k].png; if (shot && png[k]) fs.writeFileSync(path.resolve(shot + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64')); }
      (info.frames || []).forEach((d, i) => { if (shot) fs.writeFileSync(path.resolve(shot + '-seq' + i + '.png'), Buffer.from(d.split(',')[1], 'base64')); });
      delete info.frames;
      info.errors = errs;
      const txt = JSON.stringify(info, null, 1); console.log('RESULTADO', txt); if (out) fs.writeFileSync(path.resolve(out), txt);
      clearTimeout(timer); app.exit(0);
    } catch (e) { console.log('FALHOU', e.message); clearTimeout(timer); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + (arg('--test') || '0,0,0,0') + q);
});
