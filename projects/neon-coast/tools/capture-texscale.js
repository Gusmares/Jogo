// Captura as texturas PBR do mundo (escala em metros por tile) em cenas FIXAS: câmera fixa, Math.random semeado, mapa vale-do-sul, perfil de clima 'sol' congelado.
//   npx electron projects/neon-coast/tools/capture-texscale.js [--modes ",&texscale=1"] [--shot prefixo] [--scenes a,b,c] [--ab 3] [--n 300] [--out resultado.json]
// Uma janela por modo (modo "" = padrão do jogo; "&texscale=1" = comportamento antigo, o "antes"). `--shot` grava um PNG por cena e por modo.
// `--scenes custo,custo_chao` mede ms de quadro (mediana/p95 de N quadros, CPU + GPU via readPixels) com terreno + pista de terra + asfalto em primeiro plano; `--ab 3` alterna os modos A,B,A,B,A,B
// (3 repetições) para a máquina ocupada não viciar a comparação. Sem --scenes tira todas as vistas (sem custo).
// Cenas (mapa vale-do-sul, Mandirituba): grama/terra de perto e de longe, pista de asfalto, pista de terra, areia da lagoa, penhasco, calçada PBR (placa 'pbr_calcada'),
// paralelepípedo, pedra PBR, e uma vista de 30 m de altura que mostra repetição.
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const out = arg('--out'), shot = arg('--shot'), N = +(arg('--n') || 300), AB = +(arg('--ab') || 1);
const modes = (arg('--modes') !== null ? arg('--modes') : ',&texscale=1').split(',');
const SCENES = (arg('--scenes') || 'grama_perto,grama_longe,terra_perto,asfalto,pista_terra,areia,penhasco,calcada,paralelo,pedra,alto30').split(',');
const HOOK = ';(function(){let a=12345;Math.random=function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};})();';
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});
/* cena: cam [x, z, olho acima do chão], alvo [x, z, dy acima do chão] */
const VISTAS = {
  grama_perto: { cam: [-130, 2020, 1.7], tgt: [-130, 2028, 0] },
  grama_longe: { cam: [-130, 2020, 1.7], tgt: [-130, 2120, 4] },
  terra_perto: { cam: [-215, 2330, 1.7], tgt: [-215, 2337, 0] },
  asfalto: { cam: [-8, 2112, 1.7], tgt: [-8, 2129.5, 0] },
  pista_terra: { cam: [-62, 2086, 1.7], tgt: [-65, 2100, 0] },
  areia: { cam: [250, 2795, 1.7], tgt: [262, 2788, 0] },
  penhasco: { cam: [196, 2764, 1.7], tgt: [200, 2780, 3] },
  calcada: { cam: [-130, 2012, 1.7], tgt: [-130, 2020, 0], placa: ['pbr_calcada', -130, 2022] },
  paralelo: { cam: [-150, 2012, 1.7], tgt: [-150, 2020, 0], placa: ['pbr_paralelo_ocre', -150, 2022] },
  pedra: { cam: [-170, 2012, 1.7], tgt: [-170, 2020, 0], placa: ['pbr_pedra_arredondada', -170, 2022] },
  alto30: { cam: [-130, 2060, 30], tgt: [-130, 2110, 0] }
};
const PAGE = `(async () => { try {
  const VISTAS = ${JSON.stringify(VISTAS)}, SCENES = ${JSON.stringify(SCENES)}, N = ${N};
  POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
  const gl = renderer.getContext(), dbg = gl.getExtension('WEBGL_debug_renderer_info'), px = new Uint8Array(4), fmt = v => +v.toFixed(4);
  const hideDyn = () => { for (const r of scene.children) { let sk = false; r.traverse(o => { if (o.isSkinnedMesh) sk = true; }); if (sk) r.visible = false; } for (const c of cars) if (c.mesh) c.mesh.visible = false; for (const n of peds) if (n.a && n.a.group) n.a.group.visible = false; player.mesh.visible = false; };
  let cam = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
  const place = () => { hideDyn(); camera.position.set(cam.x, cam.y, cam.z); camera.rotation.order = 'YXZ'; camera.rotation.set(cam.pitch, cam.yaw, 0); camera.updateMatrixWorld(true); windU.value = Env.t; scene.fog.near = 150; scene.fog.far = 1200; };
  const lightSun = () => { sunLight.target.position.set(cam.x, 0, cam.z); sunLight.position.set(cam.x + sunDir.x * 160, Math.max(sunDir.y, 0.15) * 160, cam.z + sunDir.z * 160); sunLight.target.updateMatrixWorld(true); sunLight.updateMatrixWorld(true);
    const md = (typeof moonDir !== 'undefined') ? moonDir : sunDir.clone().negate(); sunMesh.position.copy(camera.position).addScaledVector(sunDir, 2000); moonMesh.position.copy(camera.position).addScaledVector(md, 2000); stars.position.copy(camera.position); };
  const step = dt => { place(); Env.advance(dt); windU.value = Env.t; updateSky(dt); scene.fog.near = 150; scene.fog.far = 1200; climaMapa.enquadrar(); lightSun(); updateVegetationCulling(); updateWaterVisual(performance.now(), player, []); };
  const look = v => { const gy = carGroundHeight(v.cam[0], v.cam[1]) + v.cam[2], ty = carGroundHeight(v.tgt[0], v.tgt[1]) + v.tgt[2], dx = v.tgt[0] - v.cam[0], dz = v.tgt[1] - v.cam[1];
    cam = { x: v.cam[0], y: gy, z: v.cam[1], yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(ty - gy, Math.hypot(dx, dz)) }; };
  const med = v => { const q = v.slice().sort((a, b) => a - b); return [fmt(q[q.length >> 1]), fmt(q[Math.floor(q.length * .95)])]; };
  Env.config.windBaseMps = 3; climaMapa.selecionar('sol', true); climaMapa.fixarHora(13.5);
  for (let i = 0; i < 40; i++) step(1 / 20);
  const res = { texscale: typeof TEXSCALE !== 'undefined' ? { n: TEXSCALE.n, ativo: TEXSCALE.ativo } : null }, shots = {};
  const extras = [];
  for (const nome of SCENES) {
    if (nome === 'custo' || nome === 'custo_chao') continue;
    const v = VISTAS[nome]; if (!v) continue;
    if (v.placa) {   // placa PBR de 24 x 24 m no chão (calçada/paralelepípedo/pedra): mostra o material de objeto do editor
      const y = carGroundHeight(v.placa[1], v.placa[2]);
      const m = MAP_PREFABS.plataforma.make({ w: 24, h: .3, d: 24, mat: v.placa[0], color: '#d8d6d0' }); m.position.set(v.placa[1], y - .1, v.placa[2]); scene.add(m); extras.push(m);
      const mat = m.material; if (mat && mat.userData && mat.userData.pacotesReady) await mat.userData.pacotesReady;
    }
    look(v); for (let i = 0; i < 12; i++) { step(1 / 60); postRender(); } shots[nome] = renderer.domElement.toDataURL('image/png');
  }
  for (const [nome, v] of [['custo', { cam: [-52, 2098, 1.7], tgt: [-30, 2127, 0] }], ['custo_chao', { cam: [-130, 2020, 1.7], tgt: [-130, 2023, -.5] }]]) {
    if (!SCENES.includes(nome)) continue;   // custo: terreno + pista de terra + asfalto; custo_chao: só o chão de perto (grama/terra) ocupando a tela (pior caso da camada de detalhe)
    look(v);
    for (let i = 0; i < 30; i++) { step(1 / 60); postRender(); }
    const ms = []; for (let i = 0; i < N; i++) { const t0 = performance.now(); step(1 / 60); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); ms.push(performance.now() - t0); }
    const [m, p] = med(ms); res[nome] = { medianMs: m, p95Ms: p, n: N };
  }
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
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 1500000);
  const all = {}; let code = 0;
  const sequencia = []; for (let r = 0; r < AB; r++) for (const q of modes) sequencia.push([q, r]);
  for (const [q, rep] of sequencia) {
    const label = (q ? q.replace(/[^a-z0-9]/gi, '') : 'padrao') + (AB > 1 ? '-r' + rep : '');
    const win = new BrowserWindow({ width: 1280, height: 720, show: true, webPreferences: { backgroundThrottling: false } });
    const errs = [];
    win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) { errs.push(ev.message); console.log('[jogo]', ev.message); } });
    try {
      await new Promise((ok, fail) => { win.webContents.once('did-finish-load', ok); win.webContents.once('did-fail-load', (e, c, d) => fail(new Error(d))); win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=-30,0,2109,0' + q); });
      await win.webContents.executeJavaScript(`new Promise(r => { const t = setInterval(() => { if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 3500); } }, 300); })`);
      const info = await win.webContents.executeJavaScript(PAGE);
      const png = info.shots || {}; delete info.shots;
      for (const k of Object.keys(png)) if (shot) fs.writeFileSync(path.resolve(shot + '-' + label + '-' + k + '.png'), Buffer.from(png[k].split(',')[1], 'base64'));
      info.errors = errs; all[label] = info;
      console.log('MODO', label, JSON.stringify(info.res), 'erros', errs.length);
      if (info.falha) { console.log('FALHA', info.falha); code = Math.max(code, 4); }
      if (errs.length) code = Math.max(code, 3);
    } catch (e) { console.log('FALHOU', label, e.message); code = Math.max(code, 4); all[label] = { falha: e.message, errors: errs }; }
    win.destroy();
  }
  const txt = JSON.stringify(all, null, 1); if (out) fs.writeFileSync(path.resolve(out), txt);
  clearTimeout(timer); server.close(); app.exit(code);
});
