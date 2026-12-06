/* Teste de ponta a ponta (Electron, como no .exe) da persistência do mundo dinâmico no save REAL da carreira (career-v2.json do perfil).
   npm run test:world-save-game   (perfil temporário: nunca toca o save do usuário; encerra sozinho)
   1) abre o jogo no mapa padrão (vale-do-sul), põe o clima em chuva (modo auto, meio de ciclo), anda 8 s com a chuva caindo e dirige um carro na areia da praia;
   2) grava (captura forçada + saveCareer) e confere o campo `world` no ARQUIVO (tamanho, formato) e o custo (ms) de capturar e de gravar;
   3) janela nova, OUTRA porta: confere ANTES do primeiro quadro que hora/perfil/relógio, água do chão e sulcos voltaram, e que o jogo segue rodando sem erros;
   4) rollback: janelas com ?nosoil2=1 e ?norain2=1 não restauram o módulo desligado e, ao salvar, repassam a seção dele (o arquivo não perde o sulco nem a água);
      janela ?test= não restaura nem grava (arquivo intacto, mesmo salvando); save antigo sem o campo carrega normal. */
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
const root = path.resolve(__dirname, '..'), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-world-save-'));
app.setPath('userData', profile); app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});
const file = path.join(profile, 'career-v2.json');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } else console.log('ok: ' + msg); };
const lerArquivo = () => JSON.parse(fs.readFileSync(file, 'utf8'));
app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('Tempo esgotado'); app.exit(2); }, 420000);
  const erros = [];
  const abrir = async (query = '') => {
    const server = http.createServer(require('../electron/static-server')(root)); await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const win = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { backgroundThrottling: false, preload: path.join(root, 'electron/preload.js') } });
    require('../electron/career-storage')(win, origin);
    win.webContents.on('console-message', e => { if (e.level === 'error' || e.level === 3) erros.push(e.message); });
    await win.loadURL(origin + '/index.html' + query);
    await win.webContents.executeJavaScript('Promise.all([economyReady,menuReady])');
    return { win, server, origin, run: code => win.webContents.executeJavaScript(code, true) };
  };
  /* roda `secs` segundos de jogo em quadros de 1/60 s sem depender do relógio (sem multiplicar as cadeias de requestAnimationFrame) */
  const PREP = `window.__run = secs => { const raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; try { let T = last; const n = Math.round(secs * 60); for (let i = 0; i < n; i++) { T += 1000 / 60; frame(T); } } finally { window.requestAnimationFrame = raf; } }; true`;
  const SONDA = `(() => { const px = window.__spot.x, pz = window.__spot.z; const cel = [];
      for (let z = pz - 14; z <= pz + 40; z += .5) for (let x = px - 30; x <= px + 30; x += .5) { const p = Soil.peek(Math.floor(x / .125), Math.floor(z / .125)); if (p && (p.ex > 5e-4 || p.cm > 5e-4)) cel.push([x, z, p.ex, p.dp, p.cm]); }
      cel.sort((a, b) => (b[2] + b[4]) - (a[2] + a[4])); const top = cel.slice(0, 40);
      let wet = 0, pud = 0, sat = 0, n = 0; for (let z = pz - 60; z <= pz + 60; z += 4) for (let x = px - 60; x <= px + 60; x += 4) { wet += Rain.wetnessAt(x, z); pud += Rain.puddleAt(x, z); sat += Rain.saturationAt(x, z); n++; }
      const c = climaMapa.exportar();
      return { hora: c.hora, modo: c.modo, estado: c.estado, envT: Env.t, seed: Env.seed, clima: c, wet: wet / n, pud: pud / n, sat: sat / n, rutCells: cel.length, top, tiles: Soil.tileCount(), rainChunks: Rain.stats().chunks, rainT: Rain.t, clock: clockStr() }; })()`;
  try {
    /* ===== 1) jogar ===== */
    const A = await abrir('');
    const pre = await A.run(`({ soil: SOIL2_ON, rain: RAIN2_ON, map: MAPDATA.__file, world: typeof WorldSave, legacy: LEGACY_CITY, saved: neonDesktop.loadCareer().data && neonDesktop.loadCareer().data.world || null })`);
    ok(pre.soil && pre.rain && pre.world === 'object' && pre.saved === null, 'jogo carregou com Soil e Rain ligados no mapa ' + pre.map + ' e save inicial sem o campo world');
    await A.run(PREP);
    await A.run(`(() => {
      const hB = -Math.PI / 4, B = (s, off = 0) => [488 - Math.SQRT1_2 * s + Math.SQRT1_2 * off, 2570 + Math.SQRT1_2 * s + Math.SQRT1_2 * off];
      const [px, pz] = B(-15); window.__spot = { x: px, z: pz };
      started = true; paused = false;
      player.x = px; player.z = pz; player.y = carGroundHeight(px, pz); player.h = hB; cam.a = hB;
      camera.position.set(px, player.y + 4, pz);
      climaMapa.restaurar({ modo: 'auto', estado: 'chuva', hora: 17.3, duracao: 5, chuva: .55, umidadeSolo: .5, umidadeReg: .5, frente: 4500, origem: [px, pz] });
      Rain.regional(.5, true);
      const [cx, cz] = B(-40); const car = new Car(0xc02a2a, cx, cz, hB, false); car.mesh.position.set(cx, carGroundHeight(cx, cz), cz); car.mesh.rotation.y = hB; car.mesh.visible = true; window.__car = car;
      setCarControl(car, { throttle: 1, steer: 0 });
      return true; })()`);
    const dirige = async s => { await A.run(`(() => { const hB = -Math.PI / 4, c = window.__car, e = Math.atan2(Math.sin(c.h - hB), Math.cos(c.h - hB)); setCarControl(c, { throttle: Math.hypot(c.vx || 0, c.vz || 0) > 12 ? .3 : 1, steer: Math.max(-1, Math.min(1, -1.5 * e)) }); __run(${s}); return true; })()`); };
    for (let i = 0; i < 8; i++) await dirige(1);
    await A.run('setCarControl(window.__car,{throttle:0,brake:1,park:true});__run(1);true');
    const salvo = await A.run(SONDA);
    console.log('  estado salvo: hora ' + salvo.hora.toFixed(3) + ' (' + salvo.clock + ') modo ' + salvo.modo + ' perfil ' + salvo.estado + ' Env.t ' + salvo.envT.toFixed(2) + ' molhado ' + salvo.wet.toFixed(3) + ' poça ' + salvo.pud.toFixed(3) + ' sulco(células) ' + salvo.rutCells + ' tiles ' + salvo.tiles + ' blocos ' + salvo.rainChunks);
    console.log('  top 8 do sulco (ex,dp,cm em mm): ' + salvo.top.slice(0, 8).map(c => c.slice(2).map(v => (v * 1000).toFixed(1)).join('/')).join('  '));
    ok(salvo.rutCells > 100 && salvo.wet > .05 && salvo.estado === 'chuva' && salvo.modo === 'auto' && salvo.envT > 5, 'estado antes de salvar é não trivial (sulco, molhado, chuva em modo auto, relógio andando)');
    const custo = await A.run(`(() => { const t0 = performance.now(); captureWorld(true); const t1 = performance.now(); const ok = saveCareer(); const t2 = performance.now(); return { capturaMs: t1 - t0, gravaMs: t2 - t1, ok, snapshotMs: WorldSave.stats.snapshotMs, bytes: JSON.stringify(worldBlock).length }; })()`);
    console.log('  captura ' + custo.capturaMs.toFixed(1) + ' ms; saveCareer (arquivo) ' + custo.gravaMs.toFixed(1) + ' ms; world ' + custo.bytes + ' bytes');
    ok(custo.ok === true && custo.capturaMs < 90 && custo.gravaMs < 80, 'captura e gravação do mundo sem engasgo (' + custo.capturaMs.toFixed(1) + ' + ' + custo.gravaMs.toFixed(1) + ' ms)');
    const disco = lerArquivo(), W = disco.world;
    ok(!!W && W.format === 'neon-world' && W.v === 1 && W.map === pre.map && W.env && W.clima && W.rain && W.soil, 'o campo world está no career-v2.json do perfil (formato, versão, mapa e as 4 seções)');
    const tamanho = JSON.stringify(W).length;
    console.log('  world no arquivo: ' + tamanho + ' bytes (' + (tamanho / 1024).toFixed(1) + ' KB), arquivo todo ' + fs.statSync(file).size + ' bytes; rain ' + JSON.stringify(W.rain).length + ', soil ' + JSON.stringify(W.soil).length + '; tiles ' + W.soil.tiles.length + ', blocos ' + W.rain.chunks.length);
    ok(tamanho < 110000, 'tamanho do world no arquivo < 110 KB (' + tamanho + ')');
    ok(disco.version === 2 && Number.isSafeInteger(disco.money) && disco.garage, 'o resto da carreira segue válido e intacto no arquivo');
    /* custo de capturas repetidas dirigindo (a cada 20 s no máximo): mede mais algumas vezes */
    const rep = await A.run(`(() => { const v = []; for (let i = 0; i < 8; i++) { const t = performance.now(); WorldSave.snapshot({ x: player.x, z: player.z, map: worldMapId(), carry: storedWorld }); v.push(performance.now() - t); } v.sort((a, b) => a - b); return { med: v[4], max: v[7] }; })()`);
    console.log('  snapshot repetido: mediana ' + rep.med.toFixed(1) + ' ms, máx ' + rep.max.toFixed(1) + ' ms');
    ok(rep.max < 60, 'snapshot repetido < 60 ms (' + rep.max.toFixed(1) + ')');
    /* fecha de verdade: o pagehide (sair do jogo) também grava */
    const mt0 = fs.statSync(file).mtimeMs;
    await A.run('window.__marca = performance.now(); true');
    A.win.close(); await new Promise(r => setTimeout(r, 1500));
    const mt1 = fs.statSync(file).mtimeMs;
    ok(mt1 !== mt0, 'fechar a janela (pagehide) regravou o arquivo do perfil');
    A.server.close();

    /* ===== 3) reabrir noutra porta: restaurado ANTES do primeiro quadro ===== */
    const B = await abrir('');
    ok(B.origin !== A.origin, 'janela nova em outra porta HTTP');
    /* o ponto de referência é o mesmo da janela A: recalculado a partir do mapa */
    await B.run(`(() => { const B = (s, off = 0) => [488 - Math.SQRT1_2 * s + Math.SQRT1_2 * off, 2570 + Math.SQRT1_2 * s + Math.SQRT1_2 * off]; const [px, pz] = B(-15); window.__spot = { x: px, z: pz }; return true; })()`);
    const antesQuadro = await B.run(`({ started, sonda: ${SONDA} })`);
    const b = antesQuadro.sonda;
    console.log('  restaurado (antes de qualquer quadro): hora ' + b.hora.toFixed(3) + ' (' + b.clock + ') modo ' + b.modo + ' perfil ' + b.estado + ' Env.t ' + b.envT.toFixed(2) + ' molhado ' + b.wet.toFixed(3) + ' sulco(células) ' + b.rutCells + ' tiles ' + b.tiles + ' blocos ' + b.rainChunks);
    ok(antesQuadro.started === false, 'conferido com started=false (antes do primeiro quadro do mundo)');
    ok(Math.abs(b.hora - salvo.hora) < 1e-9 && b.modo === salvo.modo && b.estado === salvo.estado && b.envT === salvo.envT && b.seed === salvo.seed, 'hora, modo, perfil, relógio de mundo e seed voltaram idênticos');
    ok(JSON.stringify(b.clima) === JSON.stringify(salvo.clima), 'clima (duração do perfil, chuva, umidades, frente) voltou idêntico');
    ok(b.wet > .05 && Math.abs(b.wet - salvo.wet) < .06 && Math.abs(b.sat - salvo.sat) < .06, 'água do chão voltou (molhado ' + b.wet.toFixed(3) + ' vs ' + salvo.wet.toFixed(3) + ', saturação ' + b.sat.toFixed(3) + ' vs ' + salvo.sat.toFixed(3) + ')');
    ok(b.rutCells > .85 * salvo.rutCells, 'sulcos voltaram (' + b.rutCells + ' células vs ' + salvo.rutCells + ')');
    const sulco = await B.run(`(() => { const top = ${JSON.stringify(salvo.top)}; let maxd = 0, perdidas = 0; for (const [x, z, ex, dp, cm] of top) { const p = Soil.peek(Math.floor(x / .125), Math.floor(z / .125)); if (!p) { perdidas++; continue; } maxd = Math.max(maxd, Math.abs(p.ex - ex), Math.abs(p.dp - dp), Math.abs(p.cm - cm)); } return { maxd, perdidas, n: top.length }; })()`);
    ok(sulco.perdidas === 0 && sulco.maxd < .00025, 'as 40 células mais fundas do sulco voltaram dentro de 0,25 mm (erro máx ' + (sulco.maxd * 1000).toFixed(2) + ' mm, perdidas ' + sulco.perdidas + ')');
    ok(b.clock === salvo.clock, 'clockStr() (relógio do HUD) mostra a mesma hora (' + b.clock + ')');
    const nErrAntes = erros.length;
    await B.run(PREP);
    await B.run('started = true; paused = false; __run(3); true');
    const depois = await B.run(SONDA);
    ok(depois.estado === 'chuva' && Math.abs(depois.hora - salvo.hora) < .3 && depois.envT > salvo.envT && depois.rutCells > .7 * salvo.rutCells, 'o jogo continua do ponto salvo depois de alguns segundos (hora ' + depois.hora.toFixed(2) + ', sulco ' + depois.rutCells + ')');
    ok(erros.length === nErrAntes, 'sem erros no console ao continuar jogando (' + erros.slice(nErrAntes).join(' | ') + ')');
    const dadosB = fs.readFileSync(file, 'utf8');
    await B.run('(() => { captureWorld(true); return saveCareer(); })()');
    const mundoRegravado = lerArquivo().world;
    ok(mundoRegravado && mundoRegravado.env.t > W.env.t && mundoRegravado.soil.tiles.length > 0, 'ao jogar mais e salvar de novo, o world do arquivo avança (Env.t ' + W.env.t.toFixed(1) + ' -> ' + mundoRegravado.env.t.toFixed(1) + ')');
    B.win.destroy(); B.server.close();

    /* ===== 4) rollback e modo teste ===== */
    const baseJson = JSON.stringify(lerArquivo().world);
    const C = await abrir('?nosoil2=1');
    const c1 = await C.run('({ soil: SOIL2_ON, rain: RAIN2_ON, tiles: typeof Soil.tileCount === "function" ? Soil.tileCount() : -1, chunks: Rain.stats().chunks })');
    ok(c1.soil === false && c1.rain === true && c1.tiles === 0 && c1.chunks > 0, '?nosoil2=1: solo ignorado (0 tiles) e chuva restaurada (' + c1.chunks + ' blocos)');
    await C.run('started = true; paused = false; captureWorld(true); saveCareer()');
    const w2 = lerArquivo().world;
    ok(JSON.stringify(w2.soil) === JSON.stringify(JSON.parse(baseJson).soil) && w2.rain.chunks.length > 0, '?nosoil2=1: ao salvar, o arquivo mantém a seção soil intacta');
    C.win.destroy(); C.server.close();
    const D = await abrir('?norain2=1');
    const d1 = await D.run('({ soil: SOIL2_ON, rain: RAIN2_ON, tiles: Soil.tileCount(), chunks: Rain.stats().chunks })');
    ok(d1.soil === true && d1.rain === false && d1.tiles > 0 && d1.chunks === 0, '?norain2=1: chuva ignorada (0 blocos) e solo restaurado (' + d1.tiles + ' tiles)');
    const antesD = JSON.stringify(lerArquivo().world.rain);
    await D.run('started = true; paused = false; captureWorld(true); saveCareer()');
    ok(JSON.stringify(lerArquivo().world.rain) === antesD, '?norain2=1: ao salvar, o arquivo mantém a seção rain intacta');
    D.win.destroy(); D.server.close();
    const E = await abrir('?test=0,0,0,0');
    const e1 = await E.run('({ hour: climaMapa.exportar().hora, tiles: Soil.tileCount(), on: WORLD_SAVE_ON })');
    const antesE = fs.readFileSync(file, 'utf8');
    await E.run('started = true; paused = false; captureWorld(true); changeMoney(1); saveCareer()');
    const depE = lerArquivo();
    ok(e1.on === false && e1.tiles === 0 && Math.abs(e1.hour - salvo.hora) > .5, '?test=: não restaura o mundo do save (hora ' + e1.hour.toFixed(2) + ', tiles ' + e1.tiles + ')');
    ok(JSON.stringify(depE.world) === JSON.stringify(JSON.parse(antesE).world) && depE.money === JSON.parse(antesE).money + 1, '?test=: salva a carreira normalmente mas repassa o world do arquivo sem alterar');
    E.win.destroy(); E.server.close();
    /* save antigo (sem o campo) e versão desconhecida */
    const velho = lerArquivo(); delete velho.world; fs.writeFileSync(file, JSON.stringify(velho));
    const F = await abrir('');
    const f1 = await F.run('({ money, w: careerSnapshot().world === undefined, hour: climaMapa.exportar().hora, tiles: Soil.tileCount() })');
    ok(f1.money === velho.money && f1.w && f1.hour === 13.5 && f1.tiles === 0, 'save antigo sem o campo world carrega normal (dinheiro ' + f1.money + ', mundo limpo)');
    F.win.destroy(); F.server.close();
    const futuro = JSON.parse(JSON.stringify(velho)); futuro.world = { format: 'neon-world', v: 99, map: pre.map, env: { lixo: true } }; fs.writeFileSync(file, JSON.stringify(futuro));
    const G = await abrir('');
    const g1 = await G.run('({ restored: Soil.tileCount(), hour: climaMapa.exportar().hora })');
    await G.run('started = true; paused = false; captureWorld(true); saveCareer()');
    ok(g1.restored === 0 && g1.hour === 13.5 && JSON.stringify(lerArquivo().world) === JSON.stringify(futuro.world), 'world de versão mais nova: ignorado ao carregar e nunca sobrescrito ao salvar');
    G.win.destroy(); G.server.close();
    const corrompido = JSON.parse(JSON.stringify(velho)); corrompido.world = { format: 'neon-world', v: 1, map: pre.map, env: { version: 1, t: 'x', seed: 1, hour: 3, mode: 'auto', profile: 'sol' }, rain: { codec: 'dv1', version: 1, rel: true, seed: 1, t: 0, regional: 0, q: 32, chunks: [{ cx: 0, cz: 0, W: '@@', S: '@@' }] }, soil: 'x' }; fs.writeFileSync(file, JSON.stringify(corrompido));
    const H = await abrir('');
    const h1 = await H.run('({ restored: Soil.tileCount(), hour: climaMapa.exportar().hora, money })');
    ok(h1.restored === 0 && h1.hour === 13.5 && h1.money === velho.money, 'world corrompido (seções inválidas): ignorado sem quebrar o jogo nem mexer no clima');
    H.win.destroy(); H.server.close();
    const outroMapa = JSON.parse(JSON.stringify(velho)); outroMapa.world = Object.assign(JSON.parse(baseJson), { map: 'maps/outro.json' }); fs.writeFileSync(file, JSON.stringify(outroMapa));
    const I = await abrir('');
    const i1 = await I.run('({ restored: Soil.tileCount(), hour: climaMapa.exportar().hora })');
    ok(i1.restored === 0 && i1.hour === 13.5, 'world salvo em outro mapa: ignorado');
    I.win.destroy(); I.server.close();
    ok(erros.filter(m => !/Autofill|favicon|net::ERR/.test(m)).length === 0, 'nenhum erro de console em todas as janelas' + (erros.length ? ': ' + erros.slice(0, 3).join(' | ') : ''));
  } catch (e) { falhas++; console.error('ERRO:', e); }
  clearTimeout(timeout);
  console.log(falhas ? 'test-world-save-game: ' + falhas + ' FALHA(S) de ' + total : 'test-world-save-game: ' + total + ' verificações ok');
  app.exit(falhas ? 1 : 0);
});
