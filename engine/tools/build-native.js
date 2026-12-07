// Compila os módulos C++ de native/ para WebAssembly (saída em native/dist, fora do git).   npm run build:native
// Procura, nesta ordem: emcc (Emscripten), zig c++ (alvo wasm32-wasi), clang++ (--target=wasm32-wasi).
// Sem compilador: avisa e sai com código 0 — o jogo e o editor continuam no JS (o C++ é sempre opcional).
'use strict';
const { spawnSync } = require('child_process'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', '..'), src = path.join(root, 'native'), dist = path.join(src, 'dist');
const MODULOS = [{ nome: 'worldgen', fonte: 'worldgen/worldgen.cpp', exports: ['wg_mountain', 'wg_stamp'] },
  { nome: 'roadcurv', fonte: 'roadcurv/roadcurv.cpp', exports: ['rc_max', 'rc_s', 'rc_y', 'rc_trava', 'rc_relax'] }];
const run = (cmd, args) => spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
function compilador() {
  if (run('emcc', ['--version']).status === 0) return 'emcc';
  if (run('zig', ['version']).status === 0) return 'zig';
  if (run('clang++', ['--version']).status === 0) return 'clang++';
  return null;
}
const c = compilador();
if (!c) {
  console.log('build:native: nenhum compilador C++/WASM encontrado (emcc, zig ou clang++). Nada a fazer; o jogo e o editor seguem no JS.');
  console.log('Instale UM deles (ex.: Zig, https://ziglang.org/download/ ) e rode de novo.');
  process.exit(0);
}
fs.mkdirSync(dist, { recursive: true });
let falhou = false;
for (const m of MODULOS) {
  const out = path.join(dist, m.nome + '.wasm'), file = path.join(src, m.fonte), ex = m.exports.map(e => '-Wl,--export=' + e);
  const args = c === 'emcc' ? [file, '-O3', '-o', out, '--no-entry', '-sSTANDALONE_WASM=1', ...ex]
    : c === 'zig' ? ['c++', '-target', 'wasm32-wasi', '-O3', '-nostartfiles', '-Wl,--no-entry', ...ex, '-o', out, file]
    : ['--target=wasm32-wasi', '-O3', '-nostartfiles', '-Wl,--no-entry', ...ex, '-o', out, file];
  const r = run(c, args);
  if (r.status !== 0) { falhou = true; console.error('FALHOU ' + m.nome + '\n' + (r.stderr || r.stdout)); }
  else console.log('ok ' + m.nome + ' -> ' + path.relative(root, out) + ' (' + fs.statSync(out).size + ' bytes)');
}
process.exit(falhou ? 1 : 0);
