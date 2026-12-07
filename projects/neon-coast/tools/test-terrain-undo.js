/* Teste do DESFAZER/REFAZER do pincel de terreno do editor (engine/editor/terrain-tool.js) e da reacao das vias.   npm run test:terrain-undo
   Roda DENTRO do jogo (Electron oculto, index.html?map=maps/vale-do-sul.json, so LIDO: nada e gravado em maps/*.json) e avalia terrain-tool.js na pagina com os poucos
   stubs do editor (ED, setDirty, edEmit...). O bug que isto cobre: a entrada de desfazer guardava ALTURAS ABSOLUTAS por vertice; pinceladas sobrepostas deixavam relevo
   fantasma (ate 1,75 m) ao desfazer A depois de B. Agora guarda a diferenca (TT.delta) antes/depois.
   Cenario: esculpe A (subir), B (subir, sobreposta), C (suavizar) e D (nivelar) por cima da via; desfaz D, C, B, A (conferindo o estado de cada etapa) -> TT.delta volta a EXATAMENTE
   o original (bit a bit), o relevo natural (HG - corte das vias) e o greide da via voltam (<= 1 mm); refaz tudo -> igual ao estado esculpido; "Relevo original" (ttResetAll) e seu desfazer.
   Uso: electron projects/neon-coast/tools/test-terrain-undo.js [--map maps/vale-do-sul.json]     Exit 0 = OK. */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const MAPA = arg('--map') || 'maps/vale-do-sul.json';
const TT_SRC = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'engine', 'editor', 'terrain-tool.js'), 'utf8');

function paginaUndo(SRC) {
  const fmt = v => +v.toFixed(5);
  // stubs do editor
  window.ED = { undo: [], redo: [] }; window.setDirty = () => {}; window.edEmit = () => {}; window.edToast = () => {}; window.confirm = () => true;
  window.edCancelPlacing = () => {}; window.edSelect = () => {}; window.edAttach = () => {};
  const api = (0, eval)(SRC + '\n;({ TT, ttInit, ttApply, ttStrokeEnd, ttUndoEntry, ttResetAll, ttViasReagem })');
  const TT = api.TT; api.ttInit();
  const desfazer = () => { const u = ED.undo.pop(); if (!u) return false; api.ttUndoEntry(u.terrain, true); ED.redo.push(u); return true; };
  const refazer = () => { const u = ED.redo.pop(); if (!u) return false; api.ttUndoEntry(u.terrain, false); ED.undo.push(u); return true; };
  const foto = () => {
    const nat = new Float32Array(HG.length); for (let i = 0; i < HG.length; i++) nat[i] = HG[i] - (ROAD_TERRAIN.get(i) || 0);
    const y = []; for (const [id, pf] of ROAD_BEDS) if (pf) for (const a of pf.amostras) y.push(a.y);
    // malha do terreno desenhada acompanha HG
    const P = TERRAIN.geo.attributes.position.array; let malha = 0; for (let i = 0; i < HG.length; i += 7) malha = Math.max(malha, Math.abs(P[i * 3 + 1] - HG[i]));
    return { delta: TT.delta.slice(), nat, y: Float32Array.from(y), malha };
  };
  const dif = (A, B) => {
    let d = 0, n = 0, dn = 0, dy = 0, bit = 0;
    for (let i = 0; i < A.delta.length; i++) { if (A.delta[i] !== B.delta[i]) bit++; dn = Math.max(dn, Math.abs(A.nat[i] - B.nat[i])); }
    for (let i = 0; i < A.y.length; i++) dy = Math.max(dy, Math.abs(A.y[i] - B.y[i]));
    return { deltaBitsDiferentes: bit, naturalMax: fmt(dn), greideMax: fmt(dy), malhaMax: fmt(Math.max(A.malha, B.malha)), n: A.y.length === B.y.length ? 0 : 1 };
  };
  // centro sobre a via mais longa
  let pf0 = null; for (const [, pf] of ROAD_BEDS) if (pf && (!pf0 || pf.comprimento > pf0.comprimento)) pf0 = pf;
  if (!pf0) return { erro: 'sem vias no mapa' };
  const am = pf0.amostras, mid = am[Math.floor(am.length * 0.4)];
  const pincelada = (brush, x, z, raio, forca, vezes) => {
    TT.brush = brush; TT.radius = raio; TT.strength = forca; TT.cursor = { x, z };
    TT.stroke = { before: new Map(), invert: false }; TT.flatH = api.ttViasReagem() ? (HG[Math.round((z - Z0) / CS) * W1 + Math.round((x - X0) / CS)] - (ROAD_TERRAIN.get(Math.round((z - Z0) / CS) * W1 + Math.round((x - X0) / CS)) || 0)) + 0.8 : Hq(x, z);
    for (let k = 0; k < vezes; k++) api.ttApply(0.1);
    api.ttStrokeEnd();
  };
  const out = { via: pf0.id || '', estagios: [], erro: null };
  try {
    const F0 = foto(); out.vertices0 = F0.delta.reduce((t, v) => t + (v ? 1 : 0), 0);
    const passos = [
      ['raise', mid.x, mid.z, 45, 8, 4], ['raise', mid.x + 25, mid.z + 12, 38, 8, 3], ['smooth', mid.x + 8, mid.z - 6, 40, 10, 6], ['flatten', mid.x - 15, mid.z + 10, 35, 10, 5]
    ];
    const F = [F0];
    for (const p of passos) { pincelada(...p); F.push(foto()); }
    out.entradas = ED.undo.length;
    out.moveu = dif(F0, F[F.length - 1]);
    // desfaz D, C, B, A: cada estagio tem que voltar ao anterior
    for (let k = passos.length; k >= 1; k--) {
      desfazer(); out.estagios.push({ rotulo: 'desfaz ' + 'ABCD'[k - 1], contraAnterior: dif(F[k - 1], foto()) });
    }
    out.final = dif(F0, foto());
    // refaz tudo
    for (let k = 1; k <= passos.length; k++) { refazer(); out.estagios.push({ rotulo: 'refaz ' + 'ABCD'[k - 1], contraEsculpido: dif(F[k], foto()) }); }
    // Relevo original + desfazer
    const Fe = foto();
    api.ttResetAll(); const Fr = foto(); out.zerou = Fr.delta.reduce((t, v) => t + (v ? 1 : 0), 0);
    // o mapa ja trazia relevo esculpido (F0.delta): sem ele o natural tem que ser F0.nat - F0.delta (o heightfield original)
    const sem = Object.assign({}, F0, { nat: F0.nat.map((v, i) => v - F0.delta[i]) });
    out.resetNatural = dif(sem, Object.assign({}, Fr, { delta: sem.delta, y: sem.y }));
    desfazer(); out.resetDesfeito = dif(Fe, foto());
  } catch (e) { out.erro = String(e && e.stack || e).slice(0, 800); }
  return out;
}

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-terrainundo-profile'));
  const server = http.createServer(require('../electron/static-server')(root)); await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const falhas = [];
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 600000);
  const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
  win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) console.log('[jogo]', String(ev.message).slice(0, 300)); });
  let out = null;
  try {
    await new Promise((ok, bad) => { win.webContents.once('did-finish-load', ok); win.webContents.once('did-fail-load', (e, c, d) => bad(new Error(d))); win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=0,0,2100,0&map=' + MAPA); });
    await win.webContents.executeJavaScript(`new Promise((r, bad) => { const t0 = performance.now(), t = setInterval(() => {
      if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
      if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2000); }
      else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('jogo nao iniciou')); }
    }, 300); })`);
    out = await win.webContents.executeJavaScript('(' + paginaUndo.toString() + ')(' + JSON.stringify(TT_SRC) + ')');
  } catch (e) { falhas.push(String(e && e.message || e)); }
  clearTimeout(timer);
  console.log('=== test-terrain-undo ===');
  if (out) {
    console.log(JSON.stringify(out, null, 1));
    const f = (c, m) => { if (!c) falhas.push(m); };
    f(!out.erro, 'erro na pagina: ' + out.erro);
    if (!out.erro) {
      f(out.moveu.naturalMax > 0.5, 'as pinceladas nao mexeram no relevo (' + out.moveu.naturalMax + ' m)');
      f(out.entradas === 4, 'esperava 4 entradas de desfazer, tem ' + out.entradas);
      for (const e of out.estagios) {
        const d = e.contraAnterior || e.contraEsculpido;
        f(d.deltaBitsDiferentes === 0, `${e.rotulo}: TT.delta difere em ${d.deltaBitsDiferentes} vertices (deve ser exato)`);
        f(d.naturalMax <= 0.0002, `${e.rotulo}: relevo natural difere ${d.naturalMax} m`);
        f(d.greideMax <= 0.001, `${e.rotulo}: greide da via difere ${d.greideMax} m (> 1 mm)`);
        f(d.malhaMax <= 0.0005, `${e.rotulo}: malha do terreno desenhada difere de HG ${d.malhaMax} m`);
      }
      f(out.final.deltaBitsDiferentes === 0, `desfazer tudo: TT.delta nao voltou a zero/original (${out.final.deltaBitsDiferentes} vertices)`);
      f(out.final.naturalMax <= 0.0002 && out.final.greideMax <= 0.001, `desfazer tudo: natural ${out.final.naturalMax} m / greide ${out.final.greideMax} m`);
      f(out.zerou === 0, `Relevo original: ficaram ${out.zerou} vertices com diferenca`);
      f(out.resetNatural.naturalMax <= 0.0005, `Relevo original: natural ${out.resetNatural.naturalMax} m longe do heightfield original`);
      f(out.resetDesfeito.deltaBitsDiferentes === 0 && out.resetDesfeito.naturalMax <= 0.0002 && out.resetDesfeito.greideMax <= 0.001, 'desfazer o Relevo original nao restaurou o esculpido');
    }
  }
  win.destroy();
  if (falhas.length) { console.log('\nFALHAS (' + falhas.length + '):'); falhas.forEach(x => console.log('  ' + x.slice(0, 300))); }
  console.log(falhas.length ? '\nRESULTADO: FALHOU' : '\nRESULTADO: OK');
  app.exit(falhas.length ? 1 : 0);
});
