// NEON ENGINE — app desktop (Electron). Abre um PROJETO (pasta com neon.project.json) e edita o mapa dele.
// A engine mora em engine/ (este app, a interface do editor em engine/editor e as ferramentas em engine/tools);
// os projetos ficam em projects/<nome>/ (o NEON COAST é projects/neon-coast). A engine só grava dentro do projeto aberto.
//   desenvolvimento:  npm run editor  [-- --project <pasta>]
//   executável:       npm run build:editor  ->  dist/NEON ENGINE-win32-x64/NEON ENGINE.exe
'use strict';
const { app, BrowserWindow, Menu, dialog, shell } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');

/* onde está a engine (no .exe, o caminho gravado em engine.json na hora de gerar) */
const ENGINE = (() => { try { const r = JSON.parse(fs.readFileSync(path.join(__dirname, 'engine.json'), 'utf8')).root; if (r && fs.existsSync(path.join(r, 'editor', 'editor.html'))) return r; } catch (e) { /* desenvolvimento */ } return path.resolve(__dirname, '..'); })();
const P = require(path.join(ENGINE, 'tools', 'project.js'));
const isDev = process.argv.includes('--dev');
let editorWin = null, playWin = null, port = 0, current = null, handler = null;

/* projetos recentes (no perfil do usuário) */
const settingsFile = () => path.join(app.getPath('userData'), 'neon-engine.json');
function loadSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) { return { recent: [] }; } }
function saveSettings(s) { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); } catch (e) { console.warn(e.message); } }
function remember(root) { const s = loadSettings(); s.last = root; s.recent = [root].concat((s.recent || []).filter(r => path.resolve(r) !== path.resolve(root))).filter(P.isProject).slice(0, 10); saveSettings(s); }
const recent = () => (loadSettings().recent || []).filter(P.isProject).map(r => ({ root: r, name: (P.readManifest(r) || {}).name || path.basename(r), folder: path.basename(r), current: current && path.resolve(r) === path.resolve(current) }));

function initialProject() {
  const a = process.argv.indexOf('--project'), cands = [a > 0 ? process.argv[a + 1] : null, process.env.NEON_PROJECT, loadSettings().last].concat(P.listProjects().map(p => p.root));
  for (const c of cands) if (c && P.isProject(c)) return path.resolve(c);
  return null;
}
async function pickProjectFolder() {
  const r = await dialog.showOpenDialog(editorWin, { title: 'Abrir projeto do NEON ENGINE (pasta com neon.project.json)', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  if (!P.isProject(r.filePaths[0])) { dialog.showMessageBoxSync(editorWin, { type: 'warning', title: 'NEON ENGINE', message: 'Essa pasta não é um projeto do NEON ENGINE (falta o neon.project.json).' }); return null; }
  return r.filePaths[0];
}
/* troca o projeto servido (mesma porta, a janela recarrega) */
function useProject(root) {
  current = path.resolve(root); remember(current);
  const statics = require(path.join(ENGINE, 'tools', 'static-server.js'))(current, { '/__ed/': path.join(ENGINE, 'editor') });
  // O executável já lê a interface e as ferramentas do workspace. A API deve
  // vir da mesma instalação para que a interface e as rotas evoluam juntas.
  const apiPath = require.resolve(path.join(ENGINE, 'app', 'engine-api.js'));
  delete require.cache[apiPath];
  const api = require(apiPath)({
    root: current, engine: ENGINE, desktop: true, recent,
    pick: async b => { const r = await dialog.showOpenDialog(editorWin, { title: b.title || 'Escolher arquivo', properties: [b.dir ? 'openDirectory' : 'openFile'].concat(b.multi ? ['multiSelections'] : []), filters: b.filters || [] }); return r.canceled ? [] : r.filePaths; },
    play: async b => openGame(b),
    reveal: p => shell.showItemInFolder(p),
    abrirSite: url => shell.openExternal(url),   // só os sites fixos de material-api.js
    openProject: async b => { const root = b.root && P.isProject(b.root) ? b.root : await pickProjectFolder(); if (!root) return false; setTimeout(() => { useProject(root); loadEditor(); }, 50); return true; }
  });
  handler = (req, res) => { if (!api(req, res)) statics(req, res); };
  const m = P.readManifest(current) || {}; if (editorWin) editorWin.setTitle('NEON ENGINE — ' + (m.name || path.basename(current)));
}
const loadEditor = () => editorWin.loadURL('http://127.0.0.1:' + port + '/__ed/editor.html');

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

async function start() {
  const server = http.createServer((req, res) => handler ? handler(req, res) : (res.writeHead(503), res.end()));
  await new Promise(ok => server.listen(0, '127.0.0.1', ok)); port = server.address().port;
  editorWin = new BrowserWindow({ width: 1680, height: 960, minWidth: 1100, minHeight: 640, backgroundColor: '#101216', title: 'NEON ENGINE', show: false, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  if (!isDev) Menu.setApplicationMenu(null);
  let root = initialProject();
  if (!root) { root = await pickProjectFolder(); if (!root) { app.quit(); return; } }
  useProject(root);
  editorWin.once('ready-to-show', () => { editorWin.maximize(); editorWin.show(); });
  editorWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') editorWin.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.key === 'F11') editorWin.setFullScreen(!editorWin.isFullScreen());
  });
  editorWin.on('close', e => {       // pergunta antes de fechar com alterações não salvas
    if (editorWin.__allowClose) return;
    e.preventDefault();
    editorWin.webContents.executeJavaScript('window.__engineDirty ? window.__engineDirty() : false').then(dirty => {
      if (!dirty || dialog.showMessageBoxSync(editorWin, { type: 'question', buttons: ['Sair sem salvar', 'Cancelar'], defaultId: 1, cancelId: 1, title: 'NEON ENGINE', message: 'Há alterações no mapa que não foram salvas.' }) === 0) { editorWin.__allowClose = true; editorWin.close(); }
    }).catch(() => { editorWin.__allowClose = true; editorWin.close(); });
  });
  if (process.argv.includes('--selftest')) {     // verificação automática: abre o editor, espera montar o mundo, imprime o estado e sai
    editorWin.webContents.on('console-message', ev => { if (ev.level === 'error') console.log('[editor]', ev.message); });
    editorWin.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        const r = await editorWin.webContents.executeJavaScript(`(async()=>{for(let i=0;i<120&&(typeof ED==='undefined'||document.getElementById('edBoot'));i++)await new Promise(r=>setTimeout(r,500));
          if(typeof ED==='undefined')return{ok:false,erro:document.getElementById('edBootMsg').textContent+' '+document.getElementById('edBootErr').textContent};
          return{ok:true,projeto:ED.project&&ED.project.manifest&&ED.project.manifest.name,pasta:ED.project&&ED.project.root,api:ED.api,desktop:ED.desktop,arquivo:ED.file,objetos:ED.map.objects.length,carros:ED.map.vehicles.length,modelos:ED.models.length,prefabs:Object.keys(MAP_PREFABS).length,erros:document.getElementById('edBootErr')?document.getElementById('edBootErr').textContent:''}})()`);
        if (r.ok && process.argv.indexOf('--script') < 0) {      // Character Studio (P8b; só no selftest simples, não nos --script): abre a janela, aplica impulso, pausa/avança quadro, replay e exporta telemetria sem erro
          const cs = await editorWin.webContents.executeJavaScript(`(typeof edCharStudioSelfTest==='function')?edCharStudioSelfTest():Promise.resolve({ok:false,erro:'edCharStudioSelfTest ausente'})`);
          console.log('CHARACTER STUDIO SELFTEST', JSON.stringify(cs)); if (!cs.ok) r.ok = false;
          const cl = await editorWin.webContents.executeJavaScript(`(typeof edCharacterLibrarySelfTest==='function')?edCharacterLibrarySelfTest():Promise.resolve({ok:false,erro:'edCharacterLibrarySelfTest ausente'})`);      // Biblioteca de personagens: só lê, não grava no projeto
          console.log('CHARACTER LIBRARY SELFTEST', JSON.stringify(cl)); if (!cl.ok) r.ok = false;
          const rv = await editorWin.webContents.executeJavaScript(`(typeof edRoadCheckSelfTest==='function')?edRoadCheckSelfTest():{ok:false,erro:'edRoadCheckSelfTest ausente'}`);      // Validar vias: só lê o mapa aberto, abre o painel, confere a lista, o foco da câmera e o caso sem vias
          console.log('ROAD CHECK SELFTEST', JSON.stringify(rv)); if (!rv.ok) r.ok = false;
        }
        console.log('EDITOR SELFTEST', JSON.stringify(r));
        const si = process.argv.indexOf('--script');                   // teste extra: roda um script dentro do editor e imprime o resultado
        const pi = process.argv.indexOf('--cpuprofile'), dbg = editorWin.webContents.debugger;   // perfil de CPU (formato do DevTools) só durante o --script
        if (r.ok && si > 0 && pi > 0) { dbg.attach('1.3'); await dbg.sendCommand('Profiler.enable'); await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 200 }); await dbg.sendCommand('Profiler.start'); }
        if (r.ok && si > 0) { try { const out = await editorWin.webContents.executeJavaScript(fs.readFileSync(process.argv[si + 1], 'utf8')); console.log('EDITOR SCRIPT', JSON.stringify(out)); } catch (err) { console.log('EDITOR SCRIPT FALHOU', err.message); r.ok = false; } }
        if (si > 0 && pi > 0 && dbg.isAttached()) { fs.writeFileSync(process.argv[pi + 1], JSON.stringify((await dbg.sendCommand('Profiler.stop')).profile)); dbg.detach(); }
        editorWin.__allowClose = true; app.exit(r.ok ? 0 : 3);
      } catch (err) { console.log('EDITOR SELFTEST FALHOU:', err.message); app.exit(4); }
    }, 500));
  }
  loadEditor();
}
/* "Testar": abre o jogo do projeto numa janela própria, começando onde a câmera do editor está */
function openGame(b) {
  const m = P.readManifest(current) || {}, entry = m.entry || 'index.html';
  const q = 'test=' + [b.x, b.y, b.z, b.h].map(v => (+v || 0).toFixed(2)).join(',') + (b.map ? '&map=' + encodeURIComponent(b.map) : '') + (b.car ? '&car=' + encodeURIComponent(b.car) : '') + (b.track ? '&track=' + encodeURIComponent(b.track) : '') + (b.weather ? '&weather=' + encodeURIComponent(b.weather) + '&weatherHour=' + encodeURIComponent(b.weatherHour) : '') + (b.sea ? '&sea=' + encodeURIComponent(b.sea) : '');
  if (playWin && !playWin.isDestroyed()) playWin.close();
  playWin = new BrowserWindow({ width: 1600, height: 900, backgroundColor: '#000000', title: (m.name || 'Jogo') + ' — teste', autoHideMenuBar: true, webPreferences: { contextIsolation: true, backgroundThrottling: false } });   // sem o preload do jogo: o save de carreira (IPC síncrono) não existe aqui, o teste usa o localStorage
  playWin.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'F12') playWin.webContents.toggleDevTools(); if (input.type === 'keyDown' && input.key === 'F11') playWin.setFullScreen(!playWin.isFullScreen()); });
  playWin.maximize();
  playWin.loadURL('http://127.0.0.1:' + port + '/' + entry + '?' + q);
}
app.whenReady().then(start);
app.on('window-all-closed', () => app.quit());
