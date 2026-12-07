#!/usr/bin/env node
/* Mescla ruas.json (vias 'mand-*') numa COPIA do mapa. NUNCA grava no mapa de entrada.
   Uso: node aplicar-ruas.cjs --saida design/ruas-mandirituba/vale-do-sul.com-ruas.json [--entrada projects/neon-coast/maps/vale-do-sul.json] [--ruas ruas.json]
   - remove do mapa todas as vias cujo id comeca por "mand-" (versoes anteriores) e insere as novas no fim de objects[];
   - valida (ids unicos, pontos finitos, <=128 pontos, largura/calcada nos limites do motor, sem NaN, distancia minima entre pontos);
   - se --saida ja existir, guarda copia .bak-<data> antes de sobrescrever; imprime o diff (ids removidos/adicionados, comprimento, contagem por tipo).
   Para o dono aplicar de verdade: feche o editor, copie a saida por cima do mapa (ou abra a saida no editor) e confira. */
'use strict';
const fs = require('fs'), path = require('path');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const raiz = path.resolve(__dirname, '../..');
const ENTRADA = path.resolve(raiz, arg('entrada', 'projects/neon-coast/maps/vale-do-sul.json'));
const RUAS = path.resolve(arg('ruas', path.join(__dirname, 'ruas.json')));
const sai = arg('saida', '');
if (!sai) { console.error('Informe --saida <arquivo> (uma COPIA; o mapa original nunca e alterado).'); process.exit(2); }
const SAIDA = path.resolve(sai);
if (SAIDA.toLowerCase() === ENTRADA.toLowerCase()) { console.error('Recusado: --saida e o proprio mapa de entrada. Use uma copia.'); process.exit(2); }
const emMaps = path.relative(path.join(raiz, 'projects/neon-coast/maps'), SAIDA);
if (!emMaps.startsWith('..') && !path.isAbsolute(emMaps)) console.warn('AVISO: a saida esta dentro de projects/neon-coast/maps/. Confira que o editor nao esta com esse arquivo aberto.');

const mapa = JSON.parse(fs.readFileSync(ENTRADA, 'utf8'));
const ruas = JSON.parse(fs.readFileSync(RUAS, 'utf8'));
const erros = [];
const ids = new Set();
for (const o of ruas) {
  if (!/^mand-\d+$/.test(o.id)) erros.push(`id invalido ${o.id}`);
  if (ids.has(o.id)) erros.push(`id duplicado ${o.id}`); ids.add(o.id);
  if (o.type !== 'prefab' || o.ref !== 'via-spline') erros.push(`${o.id}: tipo/ref`);
  const p = o.p || {}, pts = p.pontos || [];
  if (!['rua', 'br', 'terra'].includes(p.tipo)) erros.push(`${o.id}: tipo ${p.tipo}`);
  if (pts.length < 2 || pts.length > 128) erros.push(`${o.id}: ${pts.length} pontos (2..128)`);
  if (p.tipo !== 'terra' && !(p.largura >= 14 && p.largura <= 32)) erros.push(`${o.id}: largura ${p.largura} fora de 14..32`);
  if (p.tipo === 'terra' && !(p.largura >= 3)) erros.push(`${o.id}: largura terra ${p.largura}`);
  if (!(p.calcada >= 0 && p.calcada <= 6)) erros.push(`${o.id}: calcada`);
  if (!(p.suavidade >= 0 && p.suavidade <= 30)) erros.push(`${o.id}: suavidade`);
  pts.forEach((q, i) => { if (!Array.isArray(q) || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) erros.push(`${o.id}: ponto ${i} invalido`); else if (i && Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) < 0.2) erros.push(`${o.id}: pontos ${i - 1}/${i} a < 0,2 m`); });
}
if (erros.length) { console.error('Validacao falhou:\n  ' + erros.slice(0, 30).join('\n  ') + (erros.length > 30 ? `\n  ... +${erros.length - 30}` : '')); process.exit(1); }
// colisao de ids com vias que NAO sao 'mand-'
const outrosIds = new Set((mapa.objects || []).filter(o => !String(o.id).startsWith('mand-')).map(o => o.id));
for (const o of ruas) if (outrosIds.has(o.id)) { console.error('id ja usado por outro objeto: ' + o.id); process.exit(1); }

const antes = (mapa.objects || []).length, removidos = (mapa.objects || []).filter(o => String(o.id).startsWith('mand-')).map(o => o.id);
mapa.objects = (mapa.objects || []).filter(o => !String(o.id).startsWith('mand-')).concat(ruas);
let backup = null;
if (fs.existsSync(SAIDA)) { backup = SAIDA + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-'); fs.copyFileSync(SAIDA, backup); }
fs.mkdirSync(path.dirname(SAIDA), { recursive: true });
fs.writeFileSync(SAIDA, JSON.stringify(mapa, null, 2) + '\n');
const comp = o => o.p.pontos.reduce((s, q, i, a) => i ? s + Math.hypot(q[0] - a[i - 1][0], q[1] - a[i - 1][1]) : 0, 0);
const tipos = {}; for (const o of ruas) tipos[o.p.tipo] = (tipos[o.p.tipo] || 0) + 1;
console.log(JSON.stringify({ entrada: ENTRADA, saida: SAIDA, backup, objetosAntes: antes, removidos: removidos.length, adicionados: ruas.length, objetosDepois: mapa.objects.length, vias: tipos, comprimentoKm: +(ruas.reduce((s, o) => s + comp(o), 0) / 1000).toFixed(1) }, null, 1));
console.log('diff: -' + removidos.length + ' (mand-* antigas) +' + ruas.length + ' (mand-001..' + ruas.at(-1).id.slice(5) + '); demais objetos intactos (' + (antes - removidos.length) + ').');
