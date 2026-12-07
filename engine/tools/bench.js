/* NEON ENGINE — suíte de benchmark com linha de base. Todas as métricas são "menor é melhor".
     npm run bench                               roda os benches de Node (3 execuções, mediana) e grava tools/bench/results/<rótulo>.json
     npm run bench -- --label antes-jolt         rótulo do arquivo (padrão: data-hora + commit)
     npm run bench -- --runs 5                   número de execuções
     npm run bench:compare -- <a.json> <b.json>  tabela com variação %; REGRIDE quando passa do limite (--limit 15, em %)
     npm run bench:compare -- --last             compara os dois resultados mais recentes
   Cada bench é um script que imprime uma linha "BENCH {json}" (ver projects/neon-coast/tools/bench-core.js). Para adicionar outro: coloque em BENCHES.
   Renderização/densidade precisa de GPU: rode `npx --no-install electron projects/neon-coast/tools/stress-density.js --out=<arquivo>` e guarde o JSON ao lado.
   Boas práticas: PC parado, mesma energia/clock, 3+ execuções; o ruído entre execuções vem registrado em "ruido" (variação máx-mín / mediana). */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const raiz = path.resolve(__dirname, '..', '..');
const dirRes = path.join(raiz, 'projects', 'neon-coast', 'tools', 'bench', 'results');
const BENCHES = [{ nome: 'core', comando: 'node projects/neon-coast/tools/bench-core.js' }, { nome: 'jolt', comando: 'node engine/spikes/jolt-vehicles.mjs' }, { nome: 'recast', comando: 'node engine/spikes/recast-navmesh.mjs' }];
const NEUTRA = /(_ok|_n|_frac|_m|_t_s)$|^ref./;   // contagens, flags e referências: não entram na regra de regressão
const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const mediana = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const git = () => { try { return cp.execSync('git rev-parse --short HEAD', { cwd: raiz }).toString().trim(); } catch (e) { return 'sem-git'; } };

function comparar(fa, fb) {
  const A = JSON.parse(fs.readFileSync(fa, 'utf8')), B = JSON.parse(fs.readFileSync(fb, 'utf8')), lim = Number(arg('limit') || 15);
  console.log(`A = ${path.basename(fa)} (${A.commit})   B = ${path.basename(fb)} (${B.commit})   limite ${lim}%`);
  let regride = 0;
  for (const k of Object.keys(B.metricas)) {
    const a = A.metricas[k], b = B.metricas[k]; if (a === undefined) { console.log('  ' + k.padEnd(28) + '(nova) ' + b.mediana); continue; }
    const d = a.mediana ? (b.mediana - a.mediana) / a.mediana * 100 : 0, ruido = Math.max(a.ruido, b.ruido) * 100;
    const ruim = !NEUTRA.test(k) && d > lim && d > ruido * 1.5; if (ruim) regride++;
    console.log('  ' + k.padEnd(28) + String(a.mediana).padStart(12) + String(b.mediana).padStart(12) + (d >= 0 ? '  +' : '  ') + d.toFixed(1).padStart(6) + '%  ruído ' + ruido.toFixed(0) + '%' + (ruim ? '  REGRIDE' : ''));
  }
  console.log(regride ? `\n${regride} métrica(s) regrediram` : '\nsem regressão além do limite'); process.exit(regride ? 1 : 0);
}

if (process.argv.includes('--compare')) {
  const i = process.argv.indexOf('--compare'), nomes = process.argv.slice(i + 1).filter(x => !x.startsWith('--') && x !== arg('limit'));
  if (process.argv.includes('--last') || nomes.length < 2) { const l = fs.readdirSync(dirRes).filter(f => f.endsWith('.json')).map(f => ({ f, t: fs.statSync(path.join(dirRes, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    if (l.length < 2) { console.error('precisa de pelo menos dois resultados em ' + dirRes); process.exit(2); } comparar(path.join(dirRes, l[1].f), path.join(dirRes, l[0].f)); }
  const r = f => fs.existsSync(f) ? f : path.join(dirRes, f); comparar(r(nomes[0]), r(nomes[1]));
} else {
  const runs = Number(arg('runs') || 3), amostras = {};
  for (const b of BENCHES) for (let r = 0; r < runs; r++) {
    process.stdout.write(`${b.nome} execução ${r + 1}/${runs}... `);
    const t0 = Date.now(), saida = cp.execSync(b.comando, { cwd: raiz, maxBuffer: 1 << 26 }).toString(), linha = saida.split(/\r?\n/).find(l => l.startsWith('BENCH '));
    if (!linha) { console.error('\nsem linha BENCH em ' + b.nome); process.exit(2); }
    const m = JSON.parse(linha.slice(6)); for (const k of Object.keys(m)) (amostras[k] = amostras[k] || []).push(m[k]);
    console.log(((Date.now() - t0) / 1000).toFixed(1) + 's');
  }
  const metricas = {}; for (const k of Object.keys(amostras)) { const a = amostras[k], med = mediana(a); metricas[k] = { mediana: Number(med.toFixed(3)), min: Math.min(...a), max: Math.max(...a), ruido: med ? Number(((Math.max(...a) - Math.min(...a)) / med).toFixed(3)) : 0 }; }
  const cpu = os.cpus()[0];
  const resultado = { formato: 'neon-bench', versao: 1, data: new Date().toISOString(), commit: git(), runs, maquina: { cpu: cpu && cpu.model, nucleos: os.cpus().length, memoriaGB: Math.round(os.totalmem() / 2 ** 30), node: process.version, so: os.platform() + ' ' + os.release() }, metricas };
  const rotulo = (arg('label') || (new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '-' + resultado.commit)).replace(/[^\w.-]/g, '_');
  fs.mkdirSync(dirRes, { recursive: true }); const f = path.join(dirRes, rotulo + '.json'); fs.writeFileSync(f, JSON.stringify(resultado, null, 2) + '\n');
  for (const k of Object.keys(metricas)) console.log('  ' + k.padEnd(28) + String(metricas[k].mediana).padStart(12) + '   ruído ' + (metricas[k].ruido * 100).toFixed(0) + '%');
  console.log('gravado: ' + path.relative(raiz, f));
}
