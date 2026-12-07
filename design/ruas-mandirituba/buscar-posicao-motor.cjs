#!/usr/bin/env node
/* Busca de posicao pelo greide do jogo (proxy-jogo.cjs): para cada (x,z,rot) gera as vias, calcula o greide como o jogo e soma
   metros de PONTE e TUNEL (so isso importa para encaixe) mais o que o mar/penhasco corta. Menor pontuacao = melhor.
   Uso: node buscar-posicao-motor.cjs [--xs a,b] [--zs a,b] [--rots a,b] [--saida arq.json]
   pontuacao = metros de ponte (BR conta metade) + 1,5 x metros de tunel + 0,05 x metros cortados pelo mar */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const lista = (k, d) => arg(k, d).split(',').map(Number);
const XS = lista('xs', '-400,-300,-200,-100,0,100,200,300,400'), ZS = lista('zs', '500,600,700,800,900,1000,1100,1200,1300,1400'), ROTS = lista('rots', '-30,-15,0,15,30,45');
const mapaP = path.resolve(__dirname, '../../projects/neon-coast/maps/vale-do-sul.json');
const T = require('./terreno-mapa.cjs').carregar(mapaP); const P = require('./proxy-jogo.cjs').criar(T);
const tmp = path.join(require('os').tmpdir(), 'mand-busca.json'); const out = [];
for (const rot of ROTS) for (const x of XS) for (const z of ZS) {
  let rel; try { rel = JSON.parse(cp.execFileSync('node', [path.join(__dirname, 'gerar-ruas.cjs'), '--origem', x + ',' + z, '--rot', String(rot), '--saida', tmp, '--sem-pontes'], { encoding: 'utf8' })); } catch (e) { continue; }
  const ruas = JSON.parse(fs.readFileSync(tmp, 'utf8')); let ponte = 0, tunel = 0, nP = 0;
  for (const o of ruas) { const e = P.estruturas(o.p); if (!e) continue; for (const q of e.pontes) { ponte += (q.s1 - q.s0) * (o.p.tipo === 'br' ? .5 : 1); nP++; } for (const q of e.tuneis) tunel += q.s1 - q.s0; }
  const score = ponte + 1.5 * tunel + .05 * rel.cortadoM;
  const e = { x, z, rot, vias: rel.vias, km: rel.comprimentoKm, cortadoM: rel.cortadoM, nPontes: nP, ponteM: Math.round(ponte), tunelM: Math.round(tunel), score: Math.round(score) };
  out.push(e); console.log(JSON.stringify(e));
}
out.sort((a, b) => a.score - b.score); console.log('TOP'); for (const e of out.slice(0, 10)) console.log(JSON.stringify(e));
const s = arg('saida', ''); if (s) fs.writeFileSync(s, JSON.stringify(out, null, 1));
