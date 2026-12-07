// Paridade e tempo JS x C++/WASM do solver de curvatura das vias (laço de roadLimitarCurvaturaVertical, terrain.js).   npm run test:native
// O JS testado é o trecho REAL de terrain.js. Pula (sem falhar) se native/dist/roadcurv.wasm não existe.
'use strict';
const fs = require('fs'), path = require('path'), raiz = path.join(__dirname, '..', '..');
const f = path.join(raiz, 'native', 'dist', 'roadcurv.wasm');
if (!fs.existsSync(f)) { console.log('roadcurv: roadcurv.wasm não compilado. PULADO (rode npm run build:native).'); process.exit(0); }
const fonte = fs.readFileSync(path.join(raiz, 'projects', 'neon-coast', 'js', 'world', 'terrain.js'), 'utf8');
const laco = /function roadLimitarCurvaturaVertical[\s\S]*?(  for\(let it=0;it<900;it\+\+\)\{[\s\S]*?)\r?\n  for\(let j=0;j<m-1;j\+\+\)\{/.exec(fonte);
if (!laco) { console.error('FALHOU: não achei o laço em terrain.js (mudou? atualize o C++ e este teste)'); process.exit(1); }
const js = new Function('s', 'y', 'trava', 'm', 'kmax', laco[1] + '\n  return y;');
const E = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(f)), { wasi_snapshot_preview1: new Proxy({}, { get: () => () => 0 }) }).exports;
const wasm = (s, y0, trava, m, kmax) => { const b = E.memory.buffer, y = new Float64Array(b, E.rc_y(), m); new Float64Array(b, E.rc_s(), m).set(s); y.set(y0); new Uint8Array(b, E.rc_trava(), m).set(trava); E.rc_relax(m, kmax); return y; };
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const kmax = .06 / 64, mediana = fn => { for (let i = 0; i < 20; i++) fn(); const t = []; for (let i = 0; i < 40; i++) { const a = performance.now(); fn(); t.push(performance.now() - a); } return t.sort((a, b) => a - b)[20]; };
let dif = 0, tj = 0, tw = 0;
for (const m of [3, 50, 400, 1050, 3000]) {
  const s = [], y = [], trava = new Uint8Array(m); let d = 0;
  for (let j = 0; j < m; j++) { s.push(d); d += 2.5 + rnd(); y.push(20 + 8 * Math.sin(s[j] / 60) + 2 * rnd()); }
  trava[0] = trava[m - 1] = 1; if (m > 10) trava[m >> 1] = 1;
  const a = js(s, y.slice(), trava, m, kmax), b = wasm(s, y, trava, m, kmax);
  for (let j = 0; j < m; j++) dif = Math.max(dif, Math.abs(a[j] - b[j]));
  if (m === 1050) { tj = mediana(() => js(s, y.slice(), trava, m, kmax)); tw = mediana(() => wasm(s, y, trava, m, kmax)); }
}
console.log('roadcurv: maior diferença ' + dif.toExponential(2) + ' m; 1050 nós: JS ' + tj.toFixed(2) + ' ms, WASM ' + tw.toFixed(2) + ' ms');
if (!(dif <= 1e-9)) { console.error('FALHOU: o C++ difere do JS'); process.exit(1); }
console.log('roadcurv ok');
