// Colisão automática por malha (js/world/mesh-collider.js): porta aberta, piso, teto e terreno sob o modelo.
const assert = require('assert'), M = require('../js/world/mesh-collider.js');
const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
// parede em z=0 de x -5 a 5, 4 m de altura, com porta de 2 m de largura e 2,5 m de altura no meio
const parede = [].concat(
  quad([-5, 0, 0], [-1, 0, 0], [-1, 4, 0], [-5, 4, 0]), quad([1, 0, 0], [5, 0, 0], [5, 4, 0], [1, 4, 0]),
  quad([-1, 2.5, 0], [1, 2.5, 0], [1, 4, 0], [-1, 4, 0]));
const idx = M.createIndex(); idx.add(M.build(parede));
const barrado = x => (idx.at(x, 0) || []).some(b => x >= b.x0 && x <= b.x1 && b.z0 <= 0.25 && b.z1 >= -0.25 && M.barra(b, 0));
assert(barrado(-3) && barrado(3), 'a parede barra');
assert(!barrado(0), 'a porta fica aberta');
assert(idx.clear(-3, 1, -2, -3, 1, 2) < 1 && idx.clear(0, 1, -2, 0, 1, 2) === 1, 'câmera para na parede e passa pela porta');
// rampa de 40 x 40 m subindo 4 m: o terreno (grade de 8 m, partindo de 0) encosta por baixo sem atravessar
const rampa = quad([20, 2, 20], [60, 6, 20], [60, 6, 60], [20, 2, 60]), G = { x0: 0, z0: 0, cs: 8, nx: 12, nz: 12 }, W1 = G.nx + 1;
const h = M.fitTerrain(M.build(rampa, { cell: 1 }), G, () => 0), alt = v => h.has(v) ? h.get(v) : 0;
let pior = 0, vao = 0;
for (let x = 20.5; x < 60; x++) for (let z = 20.5; z < 60; z++) {
  const ix = Math.floor(x / 8), iz = Math.floor(z / 8), tx = x / 8 - ix, tz = z / 8 - iz, a = iz * W1 + ix;
  const y = tx + tz <= 1 ? alt(a) * (1 - tx - tz) + alt(a + 1) * tx + alt(a + W1) * tz : alt(a + W1 + 1) * (tx + tz - 1) + alt(a + W1) * (1 - tx) + alt(a + 1) * (1 - tz);
  const d = 2 + (x - 20) * 0.1 - y; pior = Math.min(pior, d); vao = Math.max(vao, d);
}
assert(pior > -0.1, 'terreno não atravessa o piso (' + pior.toFixed(2) + ')');
assert(vao < 1, 'terreno encosta no piso (vão máx. ' + vao.toFixed(2) + ')');
assert.strictEqual(alt(0), 0, 'longe do modelo o relevo não muda');
console.log('mesh-collider: ok (vão ' + pior.toFixed(2) + ' a ' + vao.toFixed(2) + ' m)');
