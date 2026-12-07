/* Proxy (node puro) do greide do JOGO: carrega, do proprio terrain.js, roadRoundedPath + roadGrade (+ limite de curvatura vertical) e do roads.js as regras de ponte/tunel.
   Serve para saber, SEM abrir o Electron, onde o jogo vai fazer ponte/tunel numa via (greide natural = terreno suavizado + inclinacao maxima da classe; sem pinos, sem nivelamento de cruzamento).
   Usa o terreno-mapa.cjs (heightfield + relevo salvo), entao e uma aproximacao: a validacao final e o test-roads-fit.js no Electron. Nao altera nenhum arquivo do jogo.
   API: const P = require('./proxy-jogo.cjs').criar(terreno); P.estruturas({tipo,largura,calcada,suavidade,pontos}) -> {comp, pontes:[{s0,s1,altMax}], tuneis:[...], amostras:[{x,z,s,y,terr}]} */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const J = path.resolve(__dirname, '../../projects/neon-coast/js');
exports.criar = function (T) {
  const src = fs.readFileSync(path.join(J, 'world/terrain.js'), 'utf8');
  const corta = (ini, fim) => { const a = src.indexOf(ini), b = src.indexOf(fim, a); if (a < 0 || b < 0) throw new Error('proxy-jogo: trecho nao achado: ' + ini); return src.slice(a, b); };
  const fontes = corta('function roadRoundedPath(', '/* Passo 1 (lote 2)') + corta('function roadLimitarCurvaturaVertical(', 'function roadGrade(') + corta('function roadGrade(', 'function pontoNaVia(');
  const m = { exports: {} }; new Function('module', 'exports', fs.readFileSync(path.resolve(__dirname, '../../projects/neon-coast/vendor/three.min.js'), 'utf8'))(m, m.exports);
  const THREE = m.exports.THREE || m.exports;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const G = new Function('THREE', 'clamp', 'lerp', 'smooth', 'CS', 'ROAD_PINRAIO_ON', 'ROAD_FIT_CURV_ON', 'roadAlturasEditadasRaio', 'roadAlturasEditadas', 'Hq',
    fontes + ';return {roadGrade, roadRoundedPath};')(THREE, clamp, lerp, smooth, T.CS, true, true, () => null, () => null, null);
  const R = new Function(fs.readFileSync(path.join(J, 'world/roads.js'), 'utf8') + ';return Roads;')();
  const H = (x, z) => { const h = T.altura(x, z); return h === h ? h : 0; };
  function estruturas(p) {
    const g = G.roadGrade(p, H); if (!g) return null;
    const am = g.amostras, S = am.map(a => a.roadS), D = am.map(a => a.y - H(a.x, a.z));
    const on = p.tipo === 'br' ? R.BRIDGE.onBr : R.BRIDGE.on;
    const pontes = [], tuneis = [];
    if (p.tipo !== 'terra') for (const q of R.bridgeRuns(S, D, { on })) { let mx = 0; am.forEach((a, i) => { if (S[i] >= q.s0 && S[i] <= q.s1) mx = Math.max(mx, D[i]); }); pontes.push({ s0: q.s0, s1: q.s1, altMax: mx }); }
    for (const q of R.structureRuns(S, D, { bridgeH: 1e12, tunnelH: R.STRUCT.tunnelH, minBridge: 20, minTunnel: R.STRUCT.minTunnel })) if (q.kind === 'tunnel') tuneis.push({ s0: q.s0, s1: q.s1 });
    return { comp: g.comprimento, pontes, tuneis, inclinacao: g.inclinacao, amostras: am.filter((_, i) => i % 12 === 0).map(a => ({ x: a.x, z: a.z, s: a.roadS, y: a.y })) , sAt: s => { let k = 0; while (k < am.length - 1 && am[k].roadS < s) k++; return [am[k].x, am[k].z]; } };
  }
  const caminho = p => { const g = G.roadGrade(p, H); return g ? { am: g.amostras, comprimento: g.comprimento } : { am: [], comprimento: 1 }; };
  return { estruturas, roadGrade: G.roadGrade, caminho, H };
};
