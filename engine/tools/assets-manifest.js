/* NEON ENGINE — inventário e verificação dos assets (que ficam FORA do git).
     npm run assets:manifest                 grava <projeto>/assets/MANIFEST.json (por pasta: arquivos, bytes e uma impressão digital de nomes+tamanhos+datas)
     npm run assets:manifest -- --verify D:\backup\assets    compara a cópia em D:\backup\assets com o manifesto/pasta atual e lista o que falta ou difere em tamanho
   Para COPIAR (backup): robocopy "<projeto>\assets" "D:\backup\assets" /MIR /R:1 /W:1 /XD .cache   (depois rode --verify). A impressão digital não lê o conteúdo (rápido em 6,7 GB). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const projeto = process.env.NEON_PROJECT || path.resolve(__dirname, '..', '..', 'projects', 'neon-coast');
const base = path.join(projeto, 'assets');
function varrer(dir, rel, saida) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
  if (e.isDirectory()) varrer(p, r, saida); else if (e.isFile() && r !== 'MANIFEST.json') { const s = fs.statSync(p); saida.push([r, s.size, Math.round(s.mtimeMs)]); } } return saida; }
function resumo(arquivos) {
  const pastas = {};
  for (const [r, tam, mt] of arquivos) { const k = r.includes('/') ? r.split('/')[0] : '(raiz)'; const o = pastas[k] || (pastas[k] = { arquivos: 0, bytes: 0, h: crypto.createHash('sha1') }); o.arquivos++; o.bytes += tam; o.h.update(r + ':' + tam + ':' + mt + '\n'); }
  const out = {}; for (const k of Object.keys(pastas).sort()) out[k] = { arquivos: pastas[k].arquivos, bytes: pastas[k].bytes, impressao: pastas[k].h.digest('hex').slice(0, 16) }; return out;
}
if (!fs.existsSync(base)) { console.error('sem pasta de assets em ' + base); process.exit(2); }
const i = process.argv.indexOf('--verify');
if (i > 0) {
  const outro = path.resolve(process.argv[i + 1] || ''); if (!fs.existsSync(outro)) { console.error('cópia não encontrada: ' + outro); process.exit(2); }
  const A = new Map(varrer(base, '', []).map(x => [x[0], x[1]])), B = new Map(varrer(outro, '', []).map(x => [x[0], x[1]]));
  let falta = 0, difere = 0; for (const [r, t] of A) { if (!B.has(r)) { falta++; if (falta <= 20) console.log('FALTA   ' + r); } else if (B.get(r) !== t) { difere++; if (difere <= 20) console.log('DIFERE  ' + r + ` (${t} x ${B.get(r)})`); } }
  console.log(`${A.size} arquivos na origem; ${falta} faltam na cópia; ${difere} com tamanho diferente`); process.exit(falta || difere ? 1 : 0);
}
const arquivos = varrer(base, '', []), r = resumo(arquivos), total = Object.values(r).reduce((a, p) => ({ arquivos: a.arquivos + p.arquivos, bytes: a.bytes + p.bytes }), { arquivos: 0, bytes: 0 });
fs.writeFileSync(path.join(base, 'MANIFEST.json'), JSON.stringify({ formato: 'neon-assets-manifest', versao: 1, data: new Date().toISOString(), total, pastas: r }, null, 2) + '\n');
for (const k of Object.keys(r)) console.log(k.padEnd(28) + String(r[k].arquivos).padStart(8) + ' arq ' + (r[k].bytes / 2 ** 20).toFixed(0).padStart(7) + ' MB');
console.log(`total ${total.arquivos} arquivos, ${(total.bytes / 2 ** 30).toFixed(2)} GB -> assets/MANIFEST.json`);
