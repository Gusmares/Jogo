// Fases 1C a 4C: biblioteca, Vehicle Studio, oficina e importação no editor, e o resultado no jogo. Roda numa CÓPIA temporária
// do projeto, com perfil próprio. Em assets/ cada pasta existente entra por junção (só leitura); a pasta assets/models da cópia é real,
// então modelos importados e prévias ficam só na cópia.
//   node engine/tools/test-vehicle-registry.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawnSync } = require('child_process');
const { makeGlb } = require('./vehicle-fixture');
const repo = path.resolve(__dirname, '../..'), project = path.join(repo, 'projects/neon-coast');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-registry-')), copy = path.join(temp, 'project'), links = [];
const skip = new Set(['assets', 'node_modules', 'dist', '.backup']);

/* pastas viram junções; arquivos soltos são copiados */
function mirror(from, to, real) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name);
    if (!entry.isDirectory()) { if (!/\.zip$/i.test(entry.name)) fs.copyFileSync(source, target); }
    else if (real.includes(entry.name)) mirror(source, target, []);
    else if (entry.name !== 'mods') { fs.symlinkSync(source, target, 'junction'); links.push(target); }
  }
}
let code = 1;
function electron(args, marker) {
  const run = spawnSync(require('electron'), args, { encoding: 'utf8', timeout: 300000 });
  const out = (run.stdout || '') + (run.stderr || '');
  console.log(out.split(/\r?\n/).filter(l => /EDITOR|\[editor\]|\[jogo\]|RESULTADO|SCRIPT|"/.test(l)).join('\n'));
  if (run.status !== 0 || !marker.test(out)) code = 1;
}
try {
  fs.cpSync(project, copy, { recursive: true, filter: from => from === project || !skip.has(path.basename(from)) });
  mirror(path.join(project, 'assets'), path.join(copy, 'assets'), ['models']);
  /* a oficina separa as peças do DFF de origem: só o pacote usado por ela entra (junção, só leitura) */
  const mods = path.join(project, 'assets/mods');                       // mods ficam em assets/mods/<situação>/<pacote>
  for (const state of fs.existsSync(mods) ? fs.readdirSync(mods) : []) {
    for (const name of ['Pack-PMERJ', 'Pack_185_vehicles_Extras_-_GTA_Brasil_v4.1_-_ImVehSys']) {       // o segundo: carroceria do br_vincent
      const pack = path.join(mods, state, name), link = path.join(copy, 'assets/mods', state, name);
      if (!fs.existsSync(pack)) continue;
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(pack, link, 'junction');
      links.push(link);
    }
  }
  fs.mkdirSync(path.join(copy, 'fixture'));
  fs.writeFileSync(path.join(copy, 'fixture/carro.glb'), makeGlb());
  fs.writeFileSync(path.join(copy, 'fixture/carro2.glb'), makeGlb({ rename: { Wheel_RR: 'pneu_x', Body: 'Casco' } }));
  code = 0;
  for (const script of ['test-vehicle-registry-renderer.js', 'test-vehicle-studio-renderer.js', 'test-vehicle-workshop-renderer.js', 'test-vehicle-handling-renderer.js', 'test-vehicle-audio-renderer.js', 'test-vehicle-diagnostics-renderer.js', 'test-vehicle-import-renderer.js', 'test-vehicle-registry-tools-renderer.js']) {
    electron([path.join(repo, 'engine/app'), '--selftest', '--project', copy, '--script', path.join(__dirname, script),
      '--user-data-dir=' + path.join(temp, 'profile')], /EDITOR SCRIPT \{"ok":true/);
  }
  /* handling definido pela mesma via de comandos, para conferir no carro que nasce */
  const SHOP = 'pmerj_viatura_seda_3_pmerj', core = require('./vehicle-core').createVehicleCore({ root: copy, careerFiles: [] });
  if (fs.existsSync(path.join(copy, 'data/vehicles', SHOP + '.json'))) core.run('vehicle.update', { id: SHOP, patch: { handling: { mass: 3000, gripFront: 1.1 } } });
  /* edição ao vivo: o jogo em ?test recebendo ajustes pela API do editor */
  electron([path.join(__dirname, 'test-vehicle-live-game.js'), copy, '--user-data-dir=' + path.join(temp, 'game3')], /"ok": true/);
  /* fase 4C: a fatia inteira (importar até reabrir), a pista e a telemetria; NEON_SHOTS=<pasta> guarda capturas */
  electron([path.join(__dirname, 'test-vehicle-slice.js'), copy, '--user-data-dir=' + path.join(temp, 'game4')], /"ok": true/);
  /* fase 5A: peças e aparência pelo Studio e no jogo */
  electron([path.join(__dirname, 'test-vehicle-parts-app.js'), copy, '--user-data-dir=' + path.join(temp, 'game5')], /"ok": true/);
  /* o importado (deixado pelo teste da interface) dirigindo no jogo */
  electron([path.join(copy, 'tools/run-game-script.js'), path.join(__dirname, 'test-vehicle-import-game.js'), '--user-data-dir=' + path.join(temp, 'game')], /"ok": true/);
  electron([path.join(copy, 'tools/run-game-script.js'), path.join(__dirname, 'test-vehicle-workshop-game.js'), '--user-data-dir=' + path.join(temp, 'game2')], /"ok": true/);
} finally {
  for (const link of links) try { fs.unlinkSync(link); } catch (e) { /* já saiu */ }          // tira só as junções, nunca o conteúdo
  if (links.every(link => !fs.existsSync(link))) fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(code ? 'Biblioteca, Studio e importação de veículos: FALHOU' : 'Biblioteca, Studio e importação de veículos: OK');
process.exit(code);
