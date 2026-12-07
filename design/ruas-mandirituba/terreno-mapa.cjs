/* Leitura (somente leitura) da altura do terreno do mapa: heightfield 'maps/<nome>-height.json' (uint16 big-endian) + relevo esculpido salvo no mapa.
   Nao inclui o corte/aterro das vias nem o ondular de praias do jogo (aproximacao para escolher posicao e relatar declividade). */
'use strict';
const fs = require('fs'), path = require('path');
exports.carregar = function (mapaPath, dirAltura) {
  const map = JSON.parse(fs.readFileSync(mapaPath, 'utf8'));
  const hf = JSON.parse(fs.readFileSync(path.join(dirAltura || path.dirname(mapaPath), path.basename(map.heightfield)), 'utf8'));
  const N = hf.width, M = hf.height, bin = Buffer.from(hf.samples, 'base64'), HG = new Float32Array(N * M);
  for (let i = 0; i < N * M; i++) HG[i] = hf.min + bin.readUInt16BE(i * 2) * (hf.max - hf.min) / 65535;
  if (map.terrain && map.terrain.rows) { const u = map.terrain.unit || .05; for (const [k, b64] of Object.entries(map.terrain.rows)) { const iz = +k, b = Buffer.from(b64, 'base64'); for (let ix = 0; ix < Math.min(N, b.length >> 1); ix++) { const v = b.readInt16LE(ix * 2); if (v) HG[iz * N + ix] += v * u; } } }
  const X0 = hf.x, Z0 = hf.z, CS = hf.step;
  const altura = (x, z) => { const fx = (x - X0) / CS, fz = (z - Z0) / CS, ix = Math.floor(fx), iz = Math.floor(fz); if (ix < 0 || iz < 0 || ix >= N - 1 || iz >= M - 1) return NaN; const tx = fx - ix, tz = fz - iz;
    const a = HG[iz * N + ix], b = HG[iz * N + ix + 1], c = HG[(iz + 1) * N + ix], d = HG[(iz + 1) * N + ix + 1]; return a * (1 - tx) * (1 - tz) + b * tx * (1 - tz) + c * (1 - tx) * tz + d * tx * tz; };
  const declive = (x, z) => { const e = 16, dx = (altura(x + e, z) - altura(x - e, z)) / (2 * e), dz = (altura(x, z + e) - altura(x, z - e)) / (2 * e); const g = Math.hypot(dx, dz); return g === g ? g : 9; };
  return { map, altura, declive, sea: hf.sea, X0, Z0, CS, N, M, HG };
};
