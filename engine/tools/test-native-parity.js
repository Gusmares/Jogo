// Paridade JS x C++/WASM do WorldGen: compara wg_mountain com WorldGen.mountain ponto a ponto.   npm run test:native
// Pula (sem falhar) se native/dist/worldgen.wasm não existe (precisa de npm run build:native com emcc/zig/clang++).
'use strict';
const fs = require('fs'), path = require('path'), W = require('../editor/world-gen.js');
const f = path.join(__dirname, '..', '..', 'native', 'dist', 'worldgen.wasm');
if (!fs.existsSync(f)) { console.log('test:native: worldgen.wasm não compilado. PULADO (rode npm run build:native com um compilador C++/WASM).'); process.exit(0); }
(async () => {
  const wasi = new Proxy({}, { get: () => () => 0 });
  const mod = await WebAssembly.instantiate(fs.readFileSync(f), { wasi_snapshot_preview1: wasi }), E = mod.instance.exports;
  const KIND = { pico: 0, cordilheira: 1, colina: 2, planalto: 3 };
  let max = 0, n = 0;
  for (const k of W.KINDS) for (const seed of [1, 7, 999]) for (let x = -120; x <= 120; x += 7.3) for (let z = -120; z <= 120; z += 6.1) {
    const o = { height: 150, rough: 0.55, seed, kind: k, angle: 35 };
    const a = W.mountain(x, z, 110, o), b = E.wg_mountain(x, z, 110, 150, 0.55, seed, KIND[k], 35);
    max = Math.max(max, Math.abs(a - b)); n++;
  }
  console.log('paridade: ' + n + ' pontos, maior diferença ' + max.toExponential(2) + ' m');
  if (max > 1e-6) { console.error('FALHOU: o C++ difere do JS'); process.exit(1); }
  console.log('test:native ok');
})();
