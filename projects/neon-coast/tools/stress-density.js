/* NEON COAST — Benchmark de estresse de densidade (carros de trânsito x NPCs) no Electron com GPU real.
   Uso (na raiz do repositório):
     npx --no-install electron projects/neon-coast/tools/stress-density.js [opções]
   Opções:
     --cars=20,50,100,200,300   níveis de carros de trânsito (IA, em movimento; sem estacionados nem polícia)
     --npcs=50,100,150,300      níveis de NPCs caminhantes
     --warm=10 --measure=10      segundos de estabilização e de medição, por nível (tempo real, pelo requestAnimationFrame do jogo)
     --map=maps/world.json      mapa carregado (?map=). O padrão do projeto hoje (maps/vale-do-sul.json, relevo por heightfield) tem LEGACY_CITY=false: a cidade SP/RJ, o trânsito e os NPCs
                                ficam DESLIGADOS no laço (main.js) — por isso o benchmark usa o mapa legado (world.json), onde essas rotinas existem.
     --size=1920x1080           tamanho da área do jogo (px; --force-device-scale-factor=1)
     --vsync                    mantém o vsync (padrão: desligado, para medir o teto de quadros e não 60 fps travados)
     --nogov                    desliga o governador de LOD dos personagens (CharPerf) — custo cheio
     --hide                     janela invisível (não recomendado: o Chromium pode reduzir a GPU)
     --out=caminho.json         onde salvar o JSON (padrão: tools/stress-density.result.json)
   O que faz: carrega o jogo (index.html?test=...), espera os assets, trava a hora (meio-dia), liga/desliga a resolução dinâmica,
   substitui manageTraffic/manageNpcs (globais do jogo) por um gerenciador de população fixa — NADA do jogo é editado — e, parado numa
   calçada do centro de SP, gira a câmera 360 graus (mesmo percurso em todos os níveis) medindo quadros reais.
   Mede por quadro: ms de CPU (JS) do quadro inteiro, ms só do postRender (envio de comandos GL), intervalo entre quadros (fps),
   tempo de GPU (EXT_disjoint_timer_query_webgl2; "n/d" se não existir), renderer.info (draw calls, triângulos), objetos vivos e memória JS.
   Amostragem: população sorteada com semente fixa (Math.random determinístico), mas a IA/física dos carros é caótica: dois runs
   dão números próximos, não idênticos. */
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const a = args.find(x => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : def; };
const flag = name => args.includes('--' + name);
const nums = s => String(s).split(',').map(Number).filter(n => n >= 0);
const cfg = {
  cars: nums(opt('cars', '20,50,100,200,300')), npcs: nums(opt('npcs', '50,100,150,300')),
  warm: Number(opt('warm', 10)), measure: Number(opt('measure', 10)), nogov: flag('nogov'), baseline: !flag('nobaseline'),
  size: opt('size', '1920x1080').split('x').map(Number), vsync: flag('vsync'), map: opt('map', 'maps/world.json'), hour: Number(opt('hour', 12)), sweep: Number(opt('sweep', 0.6283))
};
const outFile = path.resolve(opt('out', path.join(__dirname, 'stress-density.result.json')));

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
if (!cfg.vsync) { app.commandLine.appendSwitch('disable-frame-rate-limit'); app.commandLine.appendSwitch('disable-gpu-vsync'); }

/* ------------------------------------------------------------------------------------------------------------------------------
   Código que roda DENTRO da página do jogo (serializado por toString). Recebe a configuração e devolve { env, rows }.
   ------------------------------------------------------------------------------------------------------------------------------ */
async function pageMain(cfg) {
  const log = m => console.log('[stress] ' + m);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
  const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
  const r2 = v => Math.round(v * 100) / 100;

  /* ---- espera o jogo iniciar com os assets (index.html?test=... começa sozinho) ---- */
  const t0 = performance.now();
  while (!(typeof started !== 'undefined' && started && typeof npcsReady !== 'undefined' && npcsReady)) {
    if (typeof paused !== 'undefined' && paused) paused = false;      // a janela sem foco pausa o jogo (blur)
    if (performance.now() - t0 > 150000) throw new Error('jogo não iniciou em 150 s (assets/ presentes?)');
    if (Math.floor((performance.now() - t0) / 5000) !== Math.floor((performance.now() - 300 - t0) / 5000)) log('aguardando jogo: started=' + (typeof started !== 'undefined' && started) + ' peds=' + (typeof peds !== 'undefined' ? peds.length : 'n/d'));
    await sleep(300);
  }
  if (!LEGACY_CITY) throw new Error('LEGACY_CITY=false neste mapa (' + (typeof MAPDATA !== "undefined" && MAPDATA.name) + '): trânsito e NPCs não rodam no laço. Use --map=maps/world.json');
  await Promise.all([trafficReady, pedestriansReady, ifpLoaded]);
  await sleep(1500);
  log('jogo pronto: peds=' + peds.length + ' carros=' + cars.length + ' modelosTrafego=' + trafficModels.length);

  /* ---- ambiente fixo e repetível ---- */
  window.publishRuntimeInspector = () => {};          // (?test publica o estado a cada 0,5 s para o editor: ruído para a medição)
  climaMapa.fixarHora(cfg.hour);
  POST.warmup = 1e12; if (POST.scale !== 1) { POST.scale = 1; postResize(); }   // sem resolução dinâmica: escala 1
  renderer.info.autoReset = false;
  if (cfg.nogov && typeof CharPerf !== 'undefined') CharPerf.setEnabled(false);
  let seed = 20261204;
  Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  const gl = renderer.getContext();
  const env = { canvas: [renderer.domElement.width, renderer.domElement.height], dpr: devicePixelRatio, window: [innerWidth, innerHeight], map: typeof MAPDATA !== 'undefined' ? (MAPDATA.__file || MAPDATA.name) : null, legacyCity: LEGACY_CITY, hour: cfg.hour, shadows: !!sunLight.castShadow, governor: !cfg.nogov };
  try { const di = gl.getExtension('WEBGL_debug_renderer_info'); env.gpu = di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); env.glVersion = gl.getParameter(gl.VERSION); } catch (e) {}
  const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'); env.timerQuery = !!tq;

  /* ---- posição e percurso: calçada do centro de SP, câmera girando 360 graus (sempre o mesmo) ---- */
  const X = roadC(4), Z = roadC(4) + 9;
  if (player.car) { player.car = null; player.mesh.visible = true; }
  player.x = X; player.z = Z; player.y = carGroundHeight(X, Z); player.vx = player.vz = 0; player.h = 1.5708; cam.a = player.h; player.hp = 100;
  updateMapGens(0, true);
  const baseA = 1.5708;

  /* ---- gerenciador de população fixa no lugar dos do jogo ---- */
  window.manageTraffic = () => {};
  window.manageNpcs = () => {};
  const dist = o => Math.hypot(o.x - X, o.z - Z);
  const traffic = () => cars.filter(c => isTrafficCar(c) && c !== player.car);
  const walkers = () => peds.filter(n => n.mode === 'walker');
  function spawnCar() {
    const s = roadSpot(X, Z, 12, 400); if (!s) return null;
    const x = s.x + (-s.dz) * 4.2, z = s.z + s.dx * 4.2;
    if (cars.some(o => Math.hypot(o.x - x, o.z - z) < 8.5)) return null;
    const type = window.upgradeTrafficCar ? pickTrafficType(x, z) : undefined; if (type === null) return null;
    const c = new Car(CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)], x, z, Math.atan2(s.dx, s.dz), true);
    if (type) window.upgradeTrafficCar(c, type);
    c.from = [s.i, s.j]; c.to = s.b; setTarget(c); c.speed = c.cruise; return c;
  }
  function spawnWalker() {
    for (let t = 0; t < 40; t++) {
      const [bi0, bj0, C] = blockIJ(X, Z), bi = clamp(bi0 + Math.floor(R2(-3, 4)), C.i0, C.i0 + C.ni - 1), bj = clamp(bj0 + Math.floor(R2(-3, 4)), C.j0, C.j0 + C.nj - 1);
      if (parkSet.has(bi + ',' + bj) && Math.random() < 0.5) continue;
      const s = Math.random() * RING_L, q = ringPoint(bi, bj, s), x = q[0], z = q[1];
      let crowded = false; forNear(x, z, 1.0, () => { crowded = true; }); if (crowded) continue;
      const n = makeNpc({ x, z, mode: 'walker', nav: { kind: 'ring', bi, bj, s, dir: Math.random() < 0.5 ? 1 : -1, cross: false } }); n.h = Math.random() * 6.28; return n;
    }
    return null;
  }
  // limpa o que o jogo já tinha (carros parados, polícia, ambulância, motos) e os pedestres de cena: só a população do benchmark
  for (const c of cars.slice()) if (c !== player.car) removeCar(c);
  for (const n of peds.slice()) removeNpc(n);
  let want = { cars: 0, npcs: 0 };
  function maintain(budgetSpawn) {
    // recicla quem se afastou demais (como o jogo faz) e completa até a meta
    let tr = traffic(); for (const c of tr) if (dist(c) > 300) { removeCar(c); }
    tr = traffic();
    let guard = budgetSpawn * 8; while (tr.length < want.cars && guard-- > 0 && budgetSpawn > 0) { if (spawnCar()) { tr = traffic(); budgetSpawn--; } }
    if (tr.length > want.cars) { tr.sort((a, b) => dist(b) - dist(a)); for (const c of tr.slice(0, tr.length - want.cars)) removeCar(c); }
    let w = walkers(); for (const n of w) if (dist(n) > 230 || (n.ph === 'dead' && n.deadT > 8)) removeNpc(n);
    w = walkers(); let g2 = 200;
    while (w.length < want.npcs && g2-- > 0 && budgetSpawn > 0) { if (spawnWalker()) { w = walkers(); budgetSpawn--; } }
    if (w.length > want.npcs) { w.sort((a, b) => dist(b) - dist(a)); for (const n of w.slice(0, w.length - want.npcs)) removeNpc(n); }
  }

  /* ---- instrumentação do quadro ---- */
  const PH = ['updateCars', 'stepCars', 'updatePeds', 'updatePolice', 'updateGators', 'updateWeapons', 'updateVegetationCulling', 'updateTrafficLights', 'drawMinimap', 'updateCamera', 'updateSky', 'updateWaterVisual', 'updateSfx', 'updateRadio', 'updateAudio', 'postRender'];
  let cur = null;
  for (const n of PH) { const f = window[n]; if (typeof f !== 'function') continue; window[n] = function () { const t = performance.now(); const r = f.apply(this, arguments); const d = performance.now() - t; if (cur) { cur[n] = (cur[n] || 0) + d; if (n === 'stepCars') cur.steps = (cur.steps || 0) + 1; } return r; }; }
  let pending = [], gpuQ = [], queryOn = false;
  const postW = window.postRender;
  window.postRender = function () {
    let q = null;
    if (queryOn && tq) { q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); }
    const r = postW.apply(this, arguments);
    if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); pending.push(q); }
    return r;
  };
  function pollQueries() {
    if (!tq || !pending.length) return; const dis = gl.getParameter(tq.GPU_DISJOINT_EXT);
    while (pending.length) { const q = pending[0]; if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break; pending.shift(); if (!dis) gpuQ.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
  }
  const origFrame = window.frame; let rec = null, lastNow = 0, sweepT = 0, maintAt = 0, frames = 0, simDt = 0;
  window.frame = function (now) {
    if (paused) paused = false;                        // o jogo pausa sozinho ao perder o foco da janela
    player.x = X; player.z = Z; player.vx = player.vz = 0; player.hp = 100; player.dead = false; player.stun = 0;
    const dtS = lastNow ? Math.min(0.1, (now - lastNow) / 1000) : 0; sweepT += dtS; cam.a = baseA + sweepT * cfg.sweep;
    for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight']) keys[k] = false;
    if (now - maintAt > 300) { maintAt = now; maintain(4); }
    renderer.info.reset(); cur = rec ? {} : null;
    const t0 = performance.now(); origFrame(now); const t1 = performance.now();
    if (rec) {
      cur.cpu = t1 - t0; cur.iv = lastNow ? now - lastNow : 0; cur.calls = renderer.info.render.calls; cur.tris = renderer.info.render.triangles;
      cur.heap = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0; cur.gov = typeof CharPerf !== 'undefined' ? CharPerf.scale : 1; rec.push(cur);
    }
    lastNow = now; cur = null; frames++;
    if (queryOn) pollQueries();
  };
  // a cadeia de rAF atual já está agendada com o `frame` original: o primeiro quadro passa por ele e os seguintes pelo wrapper
  await sleep(500);

  function census() {
    const c = { objetosNaCena: 0, malhas: 0, malhasVisiveis: 0, skinned: 0, luzes: 0 };
    scene.traverse(o => { c.objetosNaCena++; if (o.isLight) c.luzes++; if (o.isMesh) { c.malhas++; if (o.visible) c.malhasVisiveis++; if (o.isSkinnedMesh) c.skinned++; } });
    const i = renderer.info; c.geometrias = i.memory.geometries; c.texturas = i.memory.textures; c.programas = i.programs ? i.programs.length : 0;
    // quantos carros/NPCs estão no campo de visão (frustum) e a menos de 100 m
    const fr = new THREE.Frustum(), m = new THREE.Matrix4(); m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); fr.setFromProjectionMatrix(m);
    const sp = new THREE.Sphere(new THREE.Vector3(), 3), inV = a => { let k = 0; for (const o of a) { sp.center.set(o.x, (o.y || 0) + 1, o.z); if (fr.intersectsSphere(sp)) k++; } return k; };
    const tr = traffic(), w = walkers();
    c.carros = cars.length; c.carrosTrafego = tr.length; c.carrosNoFrustum = inV(tr); c.carrosAte100m = tr.filter(o => dist(o) < 100).length;
    c.npcs = peds.length; c.npcsAndando = w.length; c.npcsNoFrustum = inV(w); c.npcsAte100m = w.filter(o => dist(o) < 100).length; c.npcsEmFisica = peds.filter(n => n.rag || n.ph === 'hit' || n.ph === 'down').length;
    return c;
  }

  /* ---- varredura ---- */
  const rows = [];
  async function level(nCars, nNpcs, label) {
    want = { cars: nCars, npcs: nNpcs };
    // preenche até a meta (sem esperar quadros): pode levar alguns segundos com 300 carros / 300 NPCs
    const tf0 = performance.now(); let guard = 0;
    while ((traffic().length < nCars || walkers().length < nNpcs) && guard++ < 400) { maintain(30); }
    maintain(0);
    const fillMs = performance.now() - tf0;
    rec = null; queryOn = false; await sleep(cfg.warm * 1000);              // estabiliza (compila shaders, sobe geometrias, assenta a IA)
    pending = []; gpuQ = []; rec = []; queryOn = true; sweepT = 0;
    await sleep(cfg.measure * 1000);
    queryOn = false; const R = rec; rec = null; await sleep(150); pollQueries();
    const fr = R.slice(2), ok = fr.filter(f => f.iv > 0), cpu = fr.map(f => f.cpu), iv = ok.map(f => f.iv), post = fr.map(f => f.postRender || 0);
    const c = census();
    const row = {
      carsWanted: nCars, npcsWanted: nNpcs, carsAlive: c.carrosTrafego, npcsAlive: c.npcsAndando, frames: fr.length,
      fps: r2(1000 / mean(iv)), fps1pLow: r2(1000 / pct(iv, 0.99)),
      intervalMs: { p50: r2(pct(iv, 0.5)), p95: r2(pct(iv, 0.95)), p99: r2(pct(iv, 0.99)), max: r2(Math.max(0, ...iv)) },
      cpuMs: { mean: r2(mean(cpu)), p50: r2(pct(cpu, 0.5)), p95: r2(pct(cpu, 0.95)), p99: r2(pct(cpu, 0.99)), max: r2(Math.max(0, ...cpu)) },
      simMsMean: r2(mean(fr.map(f => f.cpu - (f.postRender || 0)))), renderSubmitMsMean: r2(mean(post)),
      gpuMs: gpuQ.length > 5 ? { p50: r2(pct(gpuQ, 0.5)), p95: r2(pct(gpuQ, 0.95)), p99: r2(pct(gpuQ, 0.99)), n: gpuQ.length } : null,
      drawCalls: { mean: Math.round(mean(fr.map(f => f.calls))), max: Math.max(0, ...fr.map(f => f.calls)) },
      triangles: { mean: Math.round(mean(fr.map(f => f.tris))), max: Math.max(0, ...fr.map(f => f.tris)) },
      heapMB: { mean: r2(mean(fr.map(f => f.heap))), max: r2(Math.max(0, ...fr.map(f => f.heap))) },
      charGovernorScale: r2(mean(fr.map(f => f.gov))), census: c, fillMs: Math.round(fillMs),
      phasesMs: {}
    };
    for (const n of PH) { const v = fr.map(f => f[n] || 0); if (mean(v) > 0.01) row.phasesMs[n] = r2(mean(v)); }
    // passos de física de carro por quadro (CarPhysics.STEP = 1/120 s, acumulador até 0,15 s): a 10 fps são ~12 passos por quadro
    row.carPhysics = { stepsPerFrame: r2(mean(fr.map(f => f.steps || 0))), msPerStep: r2(mean(fr.map(f => f.stepCars || 0)) / Math.max(0.01, mean(fr.map(f => f.steps || 0)))), usPerCarStep: Math.round(1000 * mean(fr.map(f => f.stepCars || 0)) / Math.max(0.01, mean(fr.map(f => f.steps || 0))) / Math.max(1, c.carrosTrafego)) };
    rows.push(row);
    log((label || '') + ' carros=' + row.carsAlive + '/' + nCars + ' npcs=' + row.npcsAlive + '/' + nNpcs + ' fps=' + row.fps + ' cpu p50/p95/p99=' + row.cpuMs.p50 + '/' + row.cpuMs.p95 + '/' + row.cpuMs.p99 +
      ' gpu p50=' + (row.gpuMs ? row.gpuMs.p50 : 'n/d') + ' calls=' + row.drawCalls.mean + ' tris=' + row.triangles.mean + ' heap=' + row.heapMB.mean + 'MB');
    return row;
  }
  console.log('[stress-env] ' + JSON.stringify(env));
  for (const [n, m] of cfg.levels) { const row = await level(n, m, ''); console.log('[stress-row] ' + JSON.stringify(row)); }
  want = { cars: 0, npcs: 0 }; maintain(0);
  return true;
}

/* ------------------------------------------------------------------------------------------------------------------------------ */
app.whenReady().then(async () => {
  app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'neon-stress-')));
  const server = http.createServer(require('../electron/static-server')(root));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const win = new BrowserWindow({ width: cfg.size[0], height: cfg.size[1], useContentSize: true, show: !flag('hide'), x: 0, y: 0, webPreferences: { backgroundThrottling: false } });
  const rows = [], levels = [];
  if (cfg.baseline) levels.push([0, 0]);
  for (const m of cfg.npcs) for (const n of cfg.cars) levels.push([n, m]);
  let env = null; const crashes = [];
  win.webContents.on('console-message', ev => {
    const m = ev.message;
    if (m.startsWith('[stress-row] ')) rows.push(JSON.parse(m.slice(13)));
    else if (m.startsWith('[stress-env] ')) env = JSON.parse(m.slice(13));
    else if (m.startsWith('[stress]')) console.log(m);
    else if (ev.level === 'error' && !/404|Failed to load resource/.test(m)) console.log('[jogo erro]', m.slice(0, 300));
  });
  win.webContents.on('render-process-gone', (e, d) => console.log('[renderer gone]', JSON.stringify(d)));
  app.on('child-process-gone', (e, d) => console.log('[child gone]', d.type, d.reason, d.exitCode));
  const total = levels.length * (cfg.warm + cfg.measure + 4) + 600;
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); save(); app.exit(5); }, Math.min(40 * 60, total * 1.5) * 1000 + 120000);
  const info = { when: new Date().toISOString(), electron: process.versions.electron, chrome: process.versions.chrome, cpu: os.cpus()[0].model, cpuThreads: os.cpus().length, ramGB: Math.round(os.totalmem() / 1073741824), os: os.release() };
  const save = () => fs.writeFileSync(outFile, JSON.stringify({ info, config: cfg, env, crashes, rows }, null, 1));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html?test=37,0.3,80,180&map=' + encodeURIComponent(cfg.map).replace(/%2F/g, '/');
  const doneKey = r => r.carsWanted + 'x' + r.npcsWanted;
  let failsInARow = 0;
  while (true) {
    const todo = levels.filter(([n, m]) => !rows.some(r => doneKey(r) === n + 'x' + m) && !crashes.some(c => c.cars === n && c.npcs === m));
    if (!todo.length) break;
    try {
      await win.loadURL(url);
      await win.webContents.executeJavaScript('(' + pageMain.toString() + ')(' + JSON.stringify(Object.assign({}, cfg, { levels: todo })) + ')', true);
    } catch (e) {
      const next = todo[0];
      console.log('[stress] FALHA/queda do renderer (' + (e && e.message) + ') no nivel carros=' + next[0] + ' npcs=' + next[1] + (failsInARow ? ' (2a vez: marcado como queda)' : ' (tentando de novo)'));
      if (rows.length && todo.length === levels.length - rows.length) { /* o nivel em curso e o primeiro de todo */ }
      failsInARow++;
      if (failsInARow >= 2) { crashes.push({ cars: next[0], npcs: next[1], error: String(e && e.message) }); failsInARow = 0; }
      save(); continue;
    }
    failsInARow = 0;
  }
  save(); clearTimeout(timer);
  const f = v => String(v).padStart(7);
  if (env) { console.log('\nGPU: ' + env.gpu + ' | mapa ' + env.map + ' | canvas ' + env.canvas.join('x') + ' | governador de LOD: ' + (env.governor ? 'ligado' : 'desligado') + ' | timer query GPU: ' + (env.timerQuery ? 'sim' : 'nao')); }
  console.log('CPU: ' + info.cpu + ' (' + info.cpuThreads + ' threads) | Electron ' + info.electron + ' / Chromium ' + info.chrome);
  console.log(['carros', 'npcs', 'fps', '1%low', 'cpu50', 'cpu95', 'cpu99', 'gpu50', 'gpu95', 'calls', 'tris(k)', 'heapMB', 'objs', 'noFrust(c/n)'].map(f).join(' '));
  for (const r of rows) console.log([r.carsAlive, r.npcsAlive, r.fps, r.fps1pLow, r.cpuMs.p50, r.cpuMs.p95, r.cpuMs.p99, r.gpuMs ? r.gpuMs.p50 : 'n/d', r.gpuMs ? r.gpuMs.p95 : 'n/d', r.drawCalls.mean, Math.round(r.triangles.mean / 1000), Math.round(r.heapMB.mean), r.census.objetosNaCena, r.census.carrosNoFrustum + '/' + r.census.npcsNoFrustum].map(f).join(' '));
  for (const c of crashes) console.log('QUEDA do renderer/GPU: carros=' + c.cars + ' npcs=' + c.npcs + ' (' + c.error + ')');
  console.log('JSON salvo em ' + outFile);
  app.exit(0);
});
