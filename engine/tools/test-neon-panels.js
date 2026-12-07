// Painel "Tecnologia" do editor (neon-panels.js + /__engine/neon-*), dentro do editor aberto:
//   npm run test:editor -- --script engine/tools/test-neon-panels.js
// Abre as 3 abas, confere o conteúdo e a API; NÃO gera nem remove LODs de verdade (só pedidos inválidos/sem efeito). O valor final é impresso como JSON.
(async () => {
  const falhas = [], ok = (c, m) => { if (!c) falhas.push(m); };
  const espera = ms => new Promise(r => setTimeout(r, ms));
  ok(typeof NeonPanels === 'object', 'NeonPanels não carregou'); ok(document.getElementById('edNtPerf') && document.getElementById('edNtSys') && document.getElementById('edNtLod'), 'faltam botões no menu Desenvolvimento');
  const out = {};

  /* Desempenho */
  Prof.desligar(); Prof.limpar(); NeonPanels.open('perf'); await espera(300);
  let ov = document.querySelector('.nt-panel'); ok(!!ov, 'painel não abriu');
  document.querySelector('.nt-btn').click(); await espera(3000);                 // liga o perfilador (o editor pode demorar a estabilizar)
  ok(Prof.on === true, 'botão não ligou o Prof');
  const r = Prof.resumo(); out.zonas = Object.keys(r.zonas); out.quadros = r.quadros.n;
  ok(r.zonas.render && r.zonas.render.n > 10, 'zona render sem dados'); ok(r.zonas.ceu && r.zonas.ceu.n > 10, 'zona ceu sem dados'); ok(r.zonas.vegetacao && r.zonas.vegetacao.n > 10, 'zona vegetacao sem dados'); ok(r.quadros.n > 10, 'Prof.quadro não conta quadros');
  ok(document.querySelectorAll('.nt-panel .nt-cards .nt-card').length >= 4, 'cartões ao vivo ausentes'); ok(document.querySelectorAll('.nt-panel .nt-table').length >= 1, 'tabela de zonas ausente');
  ok(JSON.parse(Prof.exportarTrace()).traceEvents.length > 20, 'trace vazio');
  await espera(800); out.benchTabelas = document.querySelectorAll('.nt-panel .nt-table').length; ok(out.benchTabelas >= 2, 'tabela de benchmarks não apareceu (tools/bench/results)');
  Prof.desligar(); Prof.limpar();

  /* Subsistemas e bibliotecas */
  NeonPanels.open('sys'); await espera(800);
  const linhas = [...document.querySelectorAll('.nt-panel .nt-table tbody tr')].map(t => t.textContent); out.linhasSys = linhas.length;
  ok(linhas.some(t => /Jolt Physics/.test(t) && /em teste/.test(t)), 'Jolt não listado como em teste'); ok(linhas.some(t => /Meshoptimizer/.test(t) && /em uso/.test(t)), 'Meshoptimizer não listado em uso');
  ok(linhas.some(t => /WebAssembly/.test(t) && /disponível/.test(t)), 'WebAssembly não aparece'); out.isolado = NeonWasm.info().isolado;

  /* LOD */
  NeonPanels.open('lod'); await espera(1000);
  const cards = [...document.querySelectorAll('.nt-panel .nt-card')].map(c => c.textContent); out.cartoesLod = cards.length; ok(cards.length >= 4, 'cartões de LOD ausentes');
  const nl = document.querySelectorAll('.nt-panel .nt-table tbody tr').length; out.linhasLod = nl; ok(nl > 5, 'lista de objetos vazia');
  const d = await edApi('neon-lod'); out.resumo = d.resumo; ok(d.resumo.total > 0 && d.resumo.comLod >= 0, 'neon-lod sem dados');
  const bad = await edApi('neon-lod-run', { ids: ['../x'] }); ok(bad.results[0].status === 'erro', 'id inválido deveria dar erro');
  const sem = await edApi('neon-lod-remove', { ids: ['id_que_nao_existe'] }); ok(sem.results[0].status === 'erro', 'remover objeto inexistente deveria dar erro');
  let vazio = false; try { await edApi('neon-lod-run', { ids: [] }); } catch (e) { vazio = true; } ok(vazio, 'lista vazia deveria ser rejeitada');
  NeonPanels.close(); ok(!document.querySelector('.nt-panel'), 'painel não fechou');
  return JSON.stringify({ ok: falhas.length === 0, falhas, ...out });
})();
