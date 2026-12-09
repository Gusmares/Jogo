/* NEON COAST — Cenário de benchmark de iluminação/renderização (Electron com GPU real). Mede o custo de CADA efeito, ligando e desligando um por vez.
   Uso (na raiz do repositório; abre uma janela e leva alguns minutos; deixe o PC parado):
     npm run bench:luz
     npm run bench:luz -- --label=antes-csm --maps=maps/vale-do-sul.json --hours=12,22 --warm=4 --measure=6 --size=1920x1080 --shots=pasta
     npm run bench:luz -- --variantes=completo,sem-linear --vsync
   Saída: tools/bench/luz/<label>.json e uma tabela no terminal.
   Percurso fixo: o jogador fica no ponto de partida e a câmera gira em passo fixo; resolução dinâmica desligada (escala 1), vsync desligado.
   Variantes: as de "URL" recarregam o jogo (flags que já existem no projeto); as "ao vivo" desligam um efeito na mesma sessão.
   GPU: EXT_disjoint_timer_query_webgl2 em volta do QUADRO INTEIRO (inclui o passe de nuvens, que roda fora do postRender). Sem a extensão, "gpu" fica nulo.
   Nada do jogo é editado: tudo é feito por fora, na página. */
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os'), cp = require('child_process');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (nome, def) => { const a = args.find(x => x.startsWith('--' + nome + '=')); return a ? a.slice(nome.length + 3) : def; };
const cfg = {
  maps: opt('maps', 'maps/vale-do-sul.json,maps/world.json').split(','),
  hours: opt('hours', '12,18,22').split(',').map(Number),
  warm: Number(opt('warm', 4)), measure: Number(opt('measure', 5)),
  size: opt('size', '1920x1080').split('x').map(Number),
  shots: opt('shots', null),
  variantes: opt('variantes', null) && opt('variantes', null).split(','),   // só essas (padrão: todas)
  vsync: args.includes('--vsync')                                          // fluidez como o jogador vê; sem ele mede o teto
};
const quer = v => !cfg.variantes || cfg.variantes.includes(v);
const URL_VARIANTES = [['completo', ''], ['sem-nuvens-3d', '&noclouds3d=1'], ['sem-atmosfera', '&noatm=1'], ['sem-linear', '&linear=0']];
const AO_VIVO = ['completo', 'sem-sombras', 'sem-bloom', 'sem-auto-exposicao', 'sem-postes'];

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
if (!cfg.vsync) { app.commandLine.appendSwitch('disable-frame-rate-limit'); app.commandLine.appendSwitch('disable-gpu-vsync'); }

/* ---- roda dentro da página do jogo (serializado por toString) ---- */
async function preparar() {
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const t0 = performance.now();
  while (!(typeof started !== 'undefined' && started && typeof SceneRuntime !== 'undefined' && !SceneRuntime.loading)) {
    if (typeof paused !== 'undefined' && paused) paused = false;
    if (performance.now() - t0 > 180000) throw new Error('jogo não iniciou em 180 s (a pasta assets/ existe?)');
    await espera(300);
  }
  window.pauseGame = () => {}; startGame();             // a janela sem foco abriria o menu de pausa por cima da cena
  await espera(6000);                                   // modelos e texturas que chegam depois do início
  window.publishRuntimeInspector = () => {};
  POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }
  renderer.info.autoReset = false;
  const gl = renderer.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const X = player.x, Z = player.z, A = cam.a;
  const B = window.__bench = { rec: null, pend: [], gpu: [], i: 0, ultimo: 0 };
  const ler = () => {
    if (!tq) return;
    const ruim = gl.getParameter(tq.GPU_DISJOINT_EXT);
    while (B.pend.length && gl.getQueryParameter(B.pend[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = B.pend.shift(); if (!ruim) B.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q);
    }
  };
  const original = window.frame;
  window.frame = function (agora) {
    paused = false;
    player.x = X; player.z = Z; player.vx = player.vz = 0; player.hp = 100;
    for (const k in keys) keys[k] = false;
    cam.a = A + (B.i++ % 360) * Math.PI / 180;           // um grau por quadro: mesmo percurso em qualquer fps
    renderer.info.reset();
    let q = null; if (B.rec && tq) { q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); }
    const t = performance.now(); original(agora); const cpu = performance.now() - t;
    if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); B.pend.push(q); }
    if (B.rec) B.rec.push({ cpu, iv: B.ultimo ? agora - B.ultimo : 0, calls: renderer.info.render.calls, tris: renderer.info.render.triangles });
    B.ultimo = agora; ler();
  };
  B.ler = ler;
  await espera(500);
  const di = gl.getExtension('WEBGL_debug_renderer_info');
  return { gpu: di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : null, webgl: gl.getParameter(gl.VERSION), timerGPU: !!tq, webgpuDisponivel: !!navigator.gpu,
    canvas: [renderer.domElement.width, renderer.domElement.height], hdr: POST.hdr, linear: POST.linear, posicao: [Math.round(X), Math.round(Z)], mapa: (typeof MAPDATA !== 'undefined' && MAPDATA.__file) || null };
}
async function medir(hora, variante, warm, measure) {
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const B = window.__bench;
  sunLight.castShadow = variante !== 'sem-sombras'; POST.shadows = sunLight.castShadow;
  POST.bloom = variante !== 'sem-bloom';
  if (B.aePadrao === undefined) B.aePadrao = POST.ae;
  POST.ae = B.aePadrao && variante !== 'sem-auto-exposicao';
  if (typeof StreetLights !== 'undefined') { if (B.postes === undefined) B.postes = StreetLights.cfg.linear; StreetLights.cfg.linear = variante === 'sem-postes' ? 0 : B.postes; }
  climaMapa.fixarHora(hora);
  B.rec = null; await espera(warm * 1000);
  B.pend.length = 0; B.gpu.length = 0; B.i = 0; B.rec = [];
  await espera(measure * 1000);
  const q = B.rec.slice(2); B.rec = null; await espera(200); B.ler();
  const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 100) / 100; };
  const media = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
  const iv = q.map(f => f.iv).filter(v => v > 0);
  return { quadros: q.length, fps: Math.round(10000 / media(iv)) / 10, quadro: { p50: pct(iv, .5), p95: pct(iv, .95) }, cpu: { p50: pct(q.map(f => f.cpu), .5), p95: pct(q.map(f => f.cpu), .95) },
    gpu: B.gpu.length > 5 ? { p50: pct(B.gpu, .5), p95: pct(B.gpu, .95) } : null, drawCalls: Math.round(media(q.map(f => f.calls))), triangulos: Math.round(media(q.map(f => f.tris))) };
}

app.whenReady().then(async () => {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'neon-bench-luz-')));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: cfg.size[0], height: cfg.size[1], useContentSize: true, show: true, x: 0, y: 0, webPreferences: { backgroundThrottling: false } });
  const erros = new Set();
  win.webContents.on('console-message', ev => { if (ev.level === 'error' && !/404|Failed to load resource/.test(ev.message)) erros.add(ev.message.slice(0, 200)); });
  let commit = 'sem-git', sujo = null;
  try { commit = cp.execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); sujo = !!cp.execSync('git status --porcelain', { cwd: root }).toString().trim(); } catch (e) {}
  const rotulo = opt('label', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '-' + commit).replace(/[^\w.-]/g, '_');
  const destino = path.join(__dirname, 'bench', 'luz', rotulo + '.json');
  const res = { formato: 'neon-bench-luz', versao: 1, data: new Date().toISOString(), commit, comAlteracoesLocais: sujo, maquina: { cpu: os.cpus()[0].model, ramGB: Math.round(os.totalmem() / 2 ** 30), electron: process.versions.electron }, config: Object.assign({}, cfg, { shots: cfg.shots && path.basename(cfg.shots) }), ambientes: {}, linhas: [], erros: [] };
  const gravar = () => { res.erros = [...erros]; fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, JSON.stringify(res, null, 1) + '\n'); };
  let falhas = 0;
  for (const mapa of cfg.maps) {
    const dados = JSON.parse(fs.readFileSync(path.join(root, mapa), 'utf8'));
    const p = dados.spawn && dados.spawn.pos, teste = p ? [p[0], p[1], p[2], dados.spawn.h || 0].join(',') : '37,0.3,80,180';
    for (const [urlVar, flags] of URL_VARIANTES) {
      const lista = (urlVar === 'completo' ? AO_VIVO : [urlVar]).filter(quer);
      if (!lista.length) continue;
      try {
        await win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + teste + '&map=' + mapa + flags);
        const amb = await win.webContents.executeJavaScript('(' + preparar + ')()', true);
        if (urlVar === 'completo') res.ambientes[mapa] = amb;
        for (const hora of cfg.hours) for (const v of lista) {
          const m = await win.webContents.executeJavaScript('(' + medir + ')(' + [hora, JSON.stringify(v), cfg.warm, cfg.measure].join(',') + ')', true);
          res.linhas.push(Object.assign({ mapa, hora, variante: v }, m)); gravar();
          console.log([path.basename(mapa, '.json'), hora + 'h', v.padEnd(20), 'fps ' + m.fps, 'quadro p95 ' + m.quadro.p95, 'cpu ' + m.cpu.p50, 'gpu ' + (m.gpu ? m.gpu.p50 : 'n/d'), 'calls ' + m.drawCalls, 'tris ' + m.triangulos].join('  '));
          if (cfg.shots) { fs.mkdirSync(cfg.shots, { recursive: true }); fs.writeFileSync(path.join(cfg.shots, path.basename(mapa, '.json') + '-' + hora + 'h-' + v + '.png'), (await win.webContents.capturePage()).toPNG()); }
        }
      } catch (e) { falhas++; console.log('FALHA em ' + mapa + ' / ' + urlVar + ': ' + e.message); erros.add(urlVar + ': ' + e.message); }
    }
  }
  gravar();
  console.log('gravado: ' + destino + (erros.size ? '  (' + erros.size + ' erro(s) registrados)' : ''));
  app.exit(falhas ? 4 : 0);
});
