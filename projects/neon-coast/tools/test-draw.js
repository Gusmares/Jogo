// Teste do DRAW (distância de renderização): presets coerentes, rollback ?draw=baixo igual ao de antes e contas do fade/alcance.
//   node projects/neon-coast/tools/test-draw.js
// Extrai o bloco `const DRAW = ...` de js/core/util.js e o executa num vm com um THREE mínimo.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'js/core/util.js'), 'utf8').replace(/\r\n/g, '\n');
const a = src.indexOf('const DRAW = (() => {'), b = src.indexOf('const FARC = [];');
if (a < 0 || b < 0) { console.error('bloco DRAW não encontrado em util.js'); process.exit(2); }
let fails = 0, total = 0;
const ok = (c, m) => { total++; if (!c) { fails++; console.error('FALHOU:', m); } };

function carregar(search) {
  const camera = { far: 2800, updateProjectionMatrix() { this.n = (this.n || 0) + 1; } };
  const ctx = { location: { search }, window: {}, THREE: { Vector4: class { constructor(x, y, z, w) { this.set(x, y, z, w); } set(x, y, z, w) { this.x = x; this.y = y; this.z = z; this.w = w; return this; } } }, console, camera };
  vm.createContext(ctx);
  vm.runInContext(src.slice(a, b) + '\nthis.DRAW = DRAW; this.camera = camera;', ctx);
  return ctx;
}

// 1) padrão e consulta
let c = carregar('');
ok(c.DRAW.name === 'padrao', 'sem query o preset é padrao');
ok(carregar('?x=1&draw=baixo').DRAW.name === 'baixo', '?draw=baixo');
ok(carregar('?draw=alto').DRAW.name === 'alto', '?draw=alto');
ok(carregar('?draw=xyz').DRAW.name === 'padrao', 'valor inválido cai no padrao');
ok(typeof c.window.setDrawDistance === 'function', 'window.setDrawDistance exposta');

// 2) rollback: 'baixo' = valores de antes
const B = c.DRAW.presets.baixo;
ok(B.far === 2800 && B.fogNear === 190 && B.fogFar === 1000, 'baixo: far 2800, fog +190/+1000');
ok(B.rangeMul === 1 && B.treeMul === 1 && B.capimMul === 1 && B.impostor === 0 && B.dither === 0 && B.terrenoPo === 0, 'baixo: multiplicadores 1, sem cartaz/dither/polygonOffset');
ok(B.terrenoMargem === 5 && B.terrenoDist[0] === 950 && B.terrenoDist[1] === 2100, 'baixo: margem do LOD do terreno 5 m entre 950-2100 m');

// 3) monotonia baixo <= padrao <= alto e coerência interna
const P = c.DRAW.presets, ordem = ['baixo', 'padrao', 'alto'];
for (const k of ['far', 'fogNear', 'fogFar', 'rangeMul', 'treeMul', 'capimMul', 'impostor', 'terrenoMargem']) {
  ok(P.baixo[k] <= P.padrao[k] && P.padrao[k] <= P.alto[k], 'monotônico: ' + k);
}
for (const n of ordem) {
  const p = P[n], fogFinal = 1200 + p.fogFar;
  ok(p.far > fogFinal * 1.1 || n === 'baixo', n + ': far além do fog.far (nada some por corte do plano distante)');
  ok(n === 'baixo' ? p.far >= fogFinal : p.far >= fogFinal + 1000, n + ': far >= fog final');
  ok(p.far < 12000, n + ': far < 12 km (precisão de profundidade)');
  ok(p.streamMs > 0 && p.streamMs <= 4, n + ': orçamento de criação 0..4 ms');
  ok(p.terrenoDist[0] < p.terrenoDist[1], n + ': faixa do terreno crescente');
  ok(p.impostor === 0 || p.impostor >= fogFinal, n + ': cartaz alcança o fog.far (' + p.impostor + ' >= ' + fogFinal + ')');
}

// 4) faixa de dissolução >= 15% do alcance e sem corte seco
ok(1 - c.DRAW.fadeStart >= 0.15, 'faixa de dissolução >= 15% do alcance (' + (1 - c.DRAW.fadeStart).toFixed(2) + ')');

// 5) uniformes e troca ao vivo
const u = c.DRAW.uDf.value;
c.DRAW.set('baixo');
ok(u.y === 0 && u.z === 1 && u.w === 1, 'uniforme em baixo: dither desligado, multiplicadores 1');
ok(c.camera.far === 2800, 'camera.far = 2800 em baixo');
let chamado = null; c.DRAW.onChange.push((cur, n) => { chamado = n; });
c.DRAW.set('alto');
ok(chamado === 'alto' && c.camera.far === 9500 && u.y === 1 && u.z === 1.8 && u.w === 2, 'troca ao vivo para alto: far, uniforme e callback');
ok(c.DRAW.set('inexistente') === 'alto' && c.DRAW.name === 'alto', 'preset inexistente não muda nada');
c.window.setDrawDistance('padrao');
ok(c.DRAW.name === 'padrao' && c.camera.far === 7000, 'window.setDrawDistance troca o preset e o far');

// 6) a conta do fade no JS (espelho do shader): complementaridade 3D x cartaz e faixa de 28%
const smooth = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
let buraco = 0, dobro = 0;
for (let d = 0; d <= 400; d += 1) for (let n = 0; n < 1; n += 0.05) {
  const R = 360, k3d = 1 - smooth(R * 0.72, R, d), tem3d = !(k3d < n);
  const cartaz = k3d < n;                                       // o shader do cartaz descarta quando dfK >= ruído; o do 3D descarta quando dfK < ruído
  if (d < R && !(tem3d || cartaz)) buraco++;
  if (tem3d && cartaz) dobro++;
}
ok(buraco === 0 && dobro === 0, 'complementar: nenhum pixel sem versão nem com as duas (' + buraco + '/' + dobro + ')');
ok(smooth(360 * 0.72, 360, 360 * 0.72) === 0 && smooth(360 * 0.72, 360, 360) === 1, 'fade vai de 0 a 1 entre 72% e 100% do alcance');

console.log(fails ? 'FALHAS: ' + fails + ' de ' + total : 'OK: ' + total + ' verificações');
process.exit(fails ? 1 : 0);
