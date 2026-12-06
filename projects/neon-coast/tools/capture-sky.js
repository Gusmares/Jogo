// Captura o céu (Gate 2 — atmosfera) em horas FIXAS, com câmera fixa, Math.random semeado, perfil 'sol', sem carros/pedestres.
//   npx electron projects/neon-coast/tools/capture-sky.js [--q "&noatm=1"] [--shot prefixo] [--out resultado.json] [--hours 6,12,18,21] [--n 60] [--noclouds] [--profiles]
// Sem ?noatm=1 usa a atmosfera física (js/world/atmosphere.js + domo em sky.js); com ?noatm=1 o céu antigo (o "antes").
// Por hora gera 3 vistas: 'horiz' (azimute oposto ao sol, pitch 0), 'horizsol' (azimute do sol, pitch 3°) e 'disco' (mira o sol, ou a lua se o sol está abaixo do horizonte).
// --profiles captura os 7 perfis de clima (sol, tarde, garoa, chuva, tempestade, amanhecer, noite) em vez de horas fixas.
// --noclouds esconde as nuvens (para olhar só o domo).
// JSON: luminância média (0..1, Rec.601 sobre o quadro final) do quadro todo / terço de cima (céu) / terço de baixo (terreno), RGB médio do céu, ms de quadro
// (mediana/p95 de postRender com readPixels síncrono) e o custo de updateSky durante uma "deriva" de hora (como na transição de perfis do clima).
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const noClouds = args.includes('--noclouds'), q = arg('--q') || '', out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 60);
const hours = (arg('--hours') || '6,12,18,21').split(',').map(Number);
const profiles = args.includes('--profiles') ? ['sol', 'tarde', 'garoa', 'chuva', 'tempestade', 'amanhecer', 'noite'] : null;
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
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 420000);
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
        const stats = () => { // luminância média do quadro (readPixels: origem embaixo)
          let all = 0, top = 0, bot = 0, nt = 0, nb = 0, r = 0, g = 0, b = 0; const t3 = Math.floor(H / 3);
          for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 4, l = (0.299 * buf[k] + 0.587 * buf[k + 1] + 0.114 * buf[k + 2]) / 255; all += l;
            if (j >= H - t3) { top += l; nt++; r += buf[k]; g += buf[k + 1]; b += buf[k + 2]; } else if (j < t3) { bot += l; nb++; } }
          return { lumAll: fmt(all / (W * H)), lumSky: fmt(top / nt), lumGround: fmt(bot / nb), skyRGB: [r, g, b].map(v => Math.round(v / nt)) };
        };
        const place = (yaw, pitch) => {
          dyn(); camera.position.set(P.x, y, P.z); camera.rotation.order = 'YXZ'; camera.rotation.set(pitch, yaw, 0); camera.updateMatrixWorld(true);
          windU.value = 3.0; scene.fog.near = 150; scene.fog.far = 1200;   // camera.js (updateCamera) refaz isso a cada quadro; sem ele enquadrar() multiplicaria o fog a cada chamada
          updateSky(0); climaMapa.enquadrar();
          sunLight.target.position.set(P.x, 0, P.z); sunLight.position.set(P.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, P.z + sunDir.z * 160);
          sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
          const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate();
          sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position);
          updateVegetationCulling();
          if (${noClouds}) for (const o of scene.children) if (o.material && o.material.fragmentShader && o.material.fragmentShader.includes('marchClouds')) o.visible = false;
        };
        const yawOf = d => Math.atan2(-d.x, -d.z);   // câmera olha para -Z com yaw 0
        const PROF = ${JSON.stringify(profiles)}, hz = PROF || ${JSON.stringify(hours)};
        for (const h of hz) {
          if (PROF) { climaMapa.selecionar(h, true); for (let i = 0; i < 240; i++) window.__run(1 / 60); }   // perfil de clima completo (7 perfis)
          else { __game.setHour(h); for (let i = 0; i < 90; i++) window.__run(1 / 60); }       // aplica hora/luz/sombras (modo manual: a hora não anda)
          updateSky(0);
          const sd = sunDir.clone(), md = (typeof moonDir !== 'undefined') ? moonDir.clone() : sd.clone().negate();
          const sunUp = sd.y > -0.02, tgt = sunUp ? sd : md;
          const views = {
            horiz: [yawOf({ x: -sd.x, z: -sd.z }), 0],
            horizsol: [yawOf(sd), 3 * Math.PI / 180],
            disco: [yawOf(tgt), Math.asin(Math.max(-0.5, Math.min(0.95, tgt.y)))]
          };
          for (const [name, [yaw, pitch]] of Object.entries(views)) {
            if (PROF && name === 'disco') continue;
            for (let i = 0; i < 6; i++) { place(yaw, pitch); postRender(); }
            const ms = [];
            for (let i = 0; i < ${N}; i++) { place(yaw, pitch); const t0 = performance.now(); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
            place(yaw, pitch); postRender(); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            const s = stats(); const png = renderer.domElement.toDataURL('image/png');
            const so = ms.slice().sort((a, b) => a - b);
            results[h + '_' + name] = Object.assign({ hour: h, view: name, medianMs: fmt(so[Math.floor(so.length * 0.5)]), p95Ms: fmt(so[Math.floor(so.length * 0.95)]), sunY: fmt(sd.y), fogNF: [fmt(scene.fog.near), fmt(scene.fog.far)], cam: [fmt(camera.rotation.x), fmt(camera.rotation.y)], fog: [scene.fog.color.r, scene.fog.color.g, scene.fog.color.b].map(fmt),
              hemi: fmt(hemi.intensity), sun: fmt(sunLight.intensity), sunColor: [sunLight.color.r, sunLight.color.g, sunLight.color.b].map(fmt) }, s, { png });
          }
        }
        // custo de updateSky durante uma deriva de hora (0,2 h/s durante 10 s, a 60 quadros/s) — como na troca de perfis
        __game.setHour(5.0); updateSky(0);
        const us = []; let hh = 5.0;
        for (let i = 0; i < 600; i++) { hh += 0.2 / 60; __game.setHour(hh); const t0 = performance.now(); updateSky(1 / 60); us.push(performance.now() - t0); }
        const su = us.slice().sort((a, b) => a - b);
        const bg = scene.background, f = scene.fog;
        return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [W, H], atm: typeof ATM_ON !== 'undefined' ? ATM_ON : null, foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004,
          updateSkyMs: { mean: fmt(us.reduce((a, b) => a + b, 0) / us.length), p95: fmt(su[Math.floor(su.length * 0.95)]), max: fmt(su[su.length - 1]) }, results };
      })()`);
      const png = {};
      for (const k of Object.keys(info.results)) { png[k] = info.results[k].png; delete info.results[k].png; if (shot && png[k]) fs.writeFileSync(path.resolve(shot + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64')); }
      info.errors = errs;
      const txt = JSON.stringify(info, null, 1); console.log('RESULTADO', txt); if (out) fs.writeFileSync(path.resolve(out), txt);
      clearTimeout(timer); app.exit(0);
    } catch (e) { console.log('FALHOU', e.message); clearTimeout(timer); app.exit(4); }
  });
  win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + (arg('--test') || '0,0,0,0') + q);
});
