// Núcleo da geração procedural de relevo (engine/editor/world-gen.js): determinismo, borda sem degrau, altura, tipos.  npm run test:world-gen
'use strict';
const W = require('../editor/world-gen.js'); let falhas = 0;
const ok = (c, m) => { if (!c) { falhas++; console.error('FALHOU:', m); } };
for (const kind of W.KINDS) {
  const o = { height: 120, kind, seed: 7, rough: 0.6, angle: 30 }; let mx = 0, borda = 0, soma = 0;
  for (let x = -100; x <= 100; x += 4) for (let z = -100; z <= 100; z += 4) { const h = W.mountain(x, z, 100, o); ok(Number.isFinite(h) && h >= 0, kind + ' valor inválido'); ok(h === W.mountain(x, z, 100, o), kind + ' não determinístico'); mx = Math.max(mx, h); soma += h; }
  for (let a = 0; a < 360; a += 3) borda = Math.max(borda, W.mountain(99.5 * Math.cos(a / 57.3), 99.5 * Math.sin(a / 57.3), 100, o));
  ok(mx > 120 * 0.5 && mx < 120 * 1.3, kind + ' altura fora da faixa: ' + mx.toFixed(1)); ok(borda < 0.05 * 120, kind + ' degrau na borda: ' + borda.toFixed(2)); ok(W.mountain(150, 0, 100, o) === 0, kind + ' fora do raio deve ser 0'); ok(soma > 0, kind + ' vazio');
}
const a = W.mountain(10, 20, 100, { height: 100, seed: 1 }), b = W.mountain(10, 20, 100, { height: 100, seed: 2 }); ok(a !== b, 'sementes diferentes devem dar formas diferentes');
const liso = [], rug = []; for (let x = -50; x <= 50; x += 5) { liso.push(W.mountain(x, 3, 100, { height: 100, seed: 5, rough: 0 })); rug.push(W.mountain(x, 3, 100, { height: 100, seed: 5, rough: 1 })); }
const tv = v => v.reduce((s, y, i) => i ? s + Math.abs(y - v[i - 1]) : 0, 0); ok(tv(rug) > tv(liso), 'rugosidade 1 deve variar mais que 0');
if (falhas) { console.error(falhas + ' falha(s)'); process.exit(1); } console.log('world-gen: ok');
