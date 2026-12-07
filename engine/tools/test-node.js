/* NEON ENGINE — roda TODOS os testes que não precisam de janela (comandos "test:*" do package.json que começam com "node") e mostra um resumo.
     npm run test:node                  roda todos (4 em paralelo)
     npm run test:node -- --only roads  só os que contêm o texto
     npm run test:node -- --serial      um de cada vez
   Falhas esperadas ficam em engine/tools/test-node-known.json ({ "test:nome": "motivo" }): não derrubam o resultado, mas aparecem como CONHECIDA.
   Uma falha conhecida que passou a passar aparece como "AGORA PASSA" (remova-a do arquivo). Código de saída 1 só para falha NÃO conhecida. */
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const raiz = path.resolve(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
const conhecidas = (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'test-node-known.json'), 'utf8')); } catch (e) { return {}; } })();
const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : null; };
const only = arg('only'), serial = process.argv.includes('--serial'), limite = Number(arg('timeout') || 180) * 1000;

/* meta-testes que abrem janelas Electron por dentro: ficam de fora (rode-os à mão) */
const EXCLUIDOS = new Set(['test:char-all']);
const lista = Object.entries(pkg.scripts).filter(([n, c]) => n.startsWith('test:') && /^node\s/.test(c) && n !== 'test:node' && !EXCLUIDOS.has(n) && (!only || n.includes(only)));

function rodar([nome, comando]) {
  return new Promise(resolve => {
    const t0 = Date.now(); let saida = '';
    const p = cp.spawn(comando, { cwd: raiz, shell: true, env: Object.assign({}, process.env, { NEON_TEST_NODE: '1' }) });
    const acum = d => { saida += d; if (saida.length > 200000) saida = saida.slice(-100000); };
    p.stdout.on('data', acum); p.stderr.on('data', acum);
    const timer = setTimeout(() => { saida += '\n[tempo esgotado]'; try { cp.execSync('taskkill /pid ' + p.pid + ' /T /F', { stdio: 'ignore' }); } catch (e) { p.kill(); } }, limite);
    p.on('close', codigo => { clearTimeout(timer); resolve({ nome, comando, codigo, ms: Date.now() - t0, saida }); });
  });
}

(async () => {
  const t0 = Date.now(), resultados = [], fila = lista.slice(), n = serial ? 1 : Math.max(2, Math.min(4, os.cpus().length - 1));
  await Promise.all(Array.from({ length: n }, async () => { while (fila.length) resultados.push(await rodar(fila.shift())); }));
  resultados.sort((a, b) => a.nome.localeCompare(b.nome));
  let ruins = 0, conhecidasFalhas = 0, agoraPassa = 0;
  for (const r of resultados) {
    const passou = r.codigo === 0, conhecida = Object.prototype.hasOwnProperty.call(conhecidas, r.nome);
    let estado;
    if (passou && conhecida) { estado = 'AGORA PASSA'; agoraPassa++; }
    else if (passou) estado = 'ok';
    else if (conhecida) { estado = 'CONHECIDA'; conhecidasFalhas++; }
    else { estado = 'FALHOU'; ruins++; }
    const ultima = r.saida.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || '';
    console.log(estado.padEnd(12) + r.nome.padEnd(30) + (r.ms / 1000).toFixed(1).padStart(6) + 's  ' + (passou ? '' : ultima.slice(0, 110)));
    if (estado === 'FALHOU') console.log(r.saida.trim().split(/\r?\n/).slice(-12).map(l => '    | ' + l.slice(0, 160)).join('\n'));
    if (estado === 'CONHECIDA') console.log('    (conhecida: ' + conhecidas[r.nome] + ')');
  }
  console.log(`\n${resultados.length} testes em ${((Date.now() - t0) / 1000).toFixed(0)}s: ${resultados.length - ruins - conhecidasFalhas - agoraPassa} ok, ${agoraPassa} agora passam, ${conhecidasFalhas} falhas conhecidas, ${ruins} FALHAS NOVAS`);
  process.exit(ruins ? 1 : 0);
})();
