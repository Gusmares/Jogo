// Captura os cruzamentos do mapa real (Gate 8, ruas inteligentes) em cenas FIXAS: câmera fixa, Math.random semeado, mapa vale-do-sul, perfil de clima 'sol' congelado.
//   npx electron projects/neon-coast/tools/capture-roads.js [--modes ",&noroads2=1"] [--shot prefixo] [--out resultado.json] [--n 60]
// Roda UMA janela por modo, em sequência, e termina o Electron sozinho: modo "" = G8 (recortes + remendos); "&noroads2=1" = comportamento do G7 (o "antes").
// Por cruzamento da rede (os T do mapa: via8 sai e volta na via7): vista alta, vista baixa e vista de frente; mede ms de quadro (mediana/p95 de N quadros) e roadsMedir()
// (sobreposição entre malhas de vias dentro do polígono, z-fighting <2 cm, vazios, remendo abaixo da via). Também reporta a rede (Roads.net.stats, validação) e os erros de console.
// Saída 0 = sem erro de console nem exceção em NENHUM modo; 3 = erro de console; 4 = exceção; 5 = tempo esgotado.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 60);
const modes = (arg('--modes') !== null ? arg('--modes') : ',&noroads2=1').split(',');
const HOOK = ';(function(){let a=12345;Math.random=function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};})();';
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});   // fecha uma janela por modo sem encerrar o Electron antes da hora
const PAGE = `(async () => { try {
  POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
  const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info'), px = new Uint8Array(4), fmt = v => +v.toFixed(4);
  const hideDyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
  let cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const place = () => { hideDyn(); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true); windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200; };
  const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
    const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
  const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); updateWaterVisual(performance.now(), player, []); };
  const lookAt = (x, y, z, tx, ty, tz) => { const dx = tx - x, dy = ty - y, dz = tz - z; cam = { x, y, z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }; };
  const med = v => { const q = v.slice().sort((a, b) => a - b); return [fmt(q[q.length >> 1]), fmt(q[Math.floor(q.length * .95)])]; };
  Env.config.windBaseMps = 3; climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5);
  for (let i = 0; i < 40; i++) step(1 / 20);
  const on = typeof ROADS2_ON !== 'undefined' && ROADS2_ON;
  const net = on ? ROADS_NET : (typeof Roads !== 'undefined' ? roadsConstruir() : null);
  const res = { roads2On: on, rede: net && { stats: net.stats, validacao: { erros: net.report.errors, avisos: net.report.warnings, amostra: net.report.list.slice(0, 8) },
    cruzamentos: net.junctions.map(J => ({ id: J.id, tipo: J.kind, bracos: J.arms.length, area: J.area, valido: J.polygonValid, raioFillet: J.rho, conectores: J.connectorLaneIds.length, conflitos: J.conflicts.length, vertices: J.pavement.length })) },
    remendos: scene.getObjectByName('roads-remendos') ? scene.getObjectByName('roads-remendos').userData.remendos : [], cortes: on ? [...ROADS_VCUT].map(([id, intervalos]) => ({ id, intervalos })) : [],
    medida: roadsMedir(.5), cruz: [] };
  const shots = {};
  const js = net ? net.junctions : [];
  for (let k = 0; k < js.length; k++) {
    const J = js[k], gy = (x, z) => carGroundHeight(x, z), y0 = gy(J.x, J.z), r = {};
    const vistas = { alta: [J.x + 22, y0 + 26, J.z + 30], baixa: [J.x + 9, y0 + 2.2, J.z + 16], rasa: [J.x - 14, y0 + .9, J.z + 12] };
    for (const [nome, p] of Object.entries(vistas)) {
      lookAt(p[0], p[1], p[2], J.x, y0, J.z); for (let i = 0; i < 8; i++) step(0); postRender(); shots['j' + k + '-' + nome] = renderer.domElement.toDataURL('image/png');
    }
    lookAt(vistas.alta[0], vistas.alta[1], vistas.alta[2], J.x, y0, J.z);
    for (let i = 0; i < 10; i++) { step(1 / 60); postRender(); }
    const ms = [];
    for (let i = 0; i < ${N}; i++) { const t0 = performance.now(); step(1 / 60); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
    r.id = J.id; [r.medianMs, r.p95Ms] = med(ms); res.cruz.push(r);
  }
  const rr = scene.getObjectByName('roads-remendos'); if (rr) { res.remendoTris = rr.children.reduce((a, m) => a + m.geometry.index.count / 3, 0); }
  const bg = scene.background, f = scene.fog;
  return { gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '?', size: [renderer.domElement.width, renderer.domElement.height], res, drawCalls: renderer.info.render.calls, tris: renderer.info.render.triangles,
    foliageFarCullOk: Math.abs(bg.r - f.color.r) + Math.abs(bg.g - f.color.g) + Math.abs(bg.b - f.color.b) < 0.004, shots };
} catch (e) { return { falha: String(e && e.stack || e), shots: {} }; } })()`;
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-script-profile'));
  const base = require(path.join(root, 'electron', 'static-server'))(root);
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/vendor/three.min.js')) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end(fs.readFileSync(path.join(root, 'vendor', 'three.min.js'), 'utf8') + '\n' + HOOK); return; }
    base(req, res);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 400000);
  const all = {}; let code = 0;
  for (const q of modes) {
    const label = q ? q.replace(/[^a-z0-9]/gi, '') : 'roads2';
    const win = new BrowserWindow({ width: 1280, height: 720, show: true, webPreferences: { backgroundThrottling: false } });
    const errs = [];
    win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) { errs.push(ev.message); console.log('[jogo]', ev.message); } });
    try {
      await new Promise((ok, fail) => { win.webContents.once('did-finish-load', ok); win.webContents.once('did-fail-load', (e, c, d) => fail(new Error(d))); win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=-30,0,2109,0' + q); });
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); } }, 300); })`);
      const info = await win.webContents.executeJavaScript(PAGE);
      const png = info.shots || {}; delete info.shots;
      for (const k of Object.keys(png)) if (shot) fs.writeFileSync(path.resolve(shot + '-' + label + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64'));
      info.errors = errs; all[label] = info;
      console.log('MODO', label, JSON.stringify(info.res && { roads2On: info.res.roads2On, rede: info.res.rede && info.res.rede.stats, medida: info.res.medida, cruz: info.res.cruz }), 'erros', errs.length);
      if (info.falha) { console.log('FALHA', info.falha); code = Math.max(code, 4); }
      if (errs.length) code = Math.max(code, 3);
    } catch (e) { console.log('FALHOU', label, e.message); code = Math.max(code, 4); all[label] = { falha: e.message, errors: errs }; }
    win.destroy();
  }
  const txt = JSON.stringify(all, null, 1); if (out) fs.writeFileSync(path.resolve(out), txt);
  console.log('RESULTADO', txt.length > 6000 ? txt.slice(0, 6000) + '...' : txt);
  clearTimeout(timer); server.close(); app.exit(code);
});
