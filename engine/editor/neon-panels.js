/* NEON ENGINE — painel "Tecnologia" (menu Desenvolvimento): Desempenho (Prof + benchmarks), Subsistemas e bibliotecas, LOD de objetos.
   Lê Prof, NeonSys e NeonWasm do próprio jogo carregado no editor e usa as rotas /__engine/neon-* (engine/app/neon-api.js). Só textContent (nada de innerHTML com dados). */
'use strict';
(() => {
  const btns = { perf: document.getElementById('edNtPerf'), sys: document.getElementById('edNtSys'), lod: document.getElementById('edNtLod') };
  if (!btns.perf && !btns.sys && !btns.lod) return;
  const TABS = [['perf', 'Desempenho'], ['sys', 'Subsistemas e bibliotecas'], ['lod', 'LOD de objetos']];
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const fmt = (v, d = 2) => (Number.isFinite(v) ? Number(v).toFixed(d) : '—');
  const fmtN = v => (Number.isFinite(v) ? Math.round(v).toLocaleString('pt-BR') : '—');
  const fmtB = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB');
  let overlay = null, body = null, tab = 'perf', timer = 0, status = null;

  function table(head, rows) {
    const t = el('table', 'nt-table'), th = el('thead'), hr = el('tr'); for (const h of head) hr.append(el('th', '', h)); th.append(hr); t.append(th);
    const tb = el('tbody'); for (const r of rows) { const tr = el('tr'); for (const c of r) { if (c instanceof Node) { const td = el('td'); td.append(c); tr.append(td); } else tr.append(el('td', '', c === undefined || c === null ? '' : String(c))); } tb.append(tr); } t.append(tb); return t;
  }
  const badge = (txt, kind) => el('span', 'nt-badge nt-' + kind, txt);
  const button = (txt, fn, cls) => { const b = el('button', 'nt-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const say = (txt, err) => { if (status) { status.textContent = txt || ''; status.classList.toggle('error', !!err); } };

  function close() { if (!overlay) return; clearInterval(timer); timer = 0; overlay.remove(); overlay = null; body = status = null; }
  function open(which) {
    tab = which || tab;
    if (!overlay) {
      overlay = el('div', 'gs-overlay'); const panel = el('div', 'gs-panel nt-panel'), head = el('div', 'gs-head'), title = el('div');
      title.append(el('small', '', 'NEON ENGINE'), el('h2', '', 'Tecnologia')); const x = el('button', 'gs-close', '×'); x.type = 'button'; x.addEventListener('click', close); head.append(title, x);
      const tabs = el('div', 'nt-tabs'); tabs.id = 'ntTabs'; status = el('p', 'gs-status'); body = el('div', 'nt-body');
      panel.append(head, tabs, status, body); overlay.append(panel); overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); }); document.body.append(overlay);
      addEventListener('keydown', function esc(e) { if (!overlay) return removeEventListener('keydown', esc); if (e.key === 'Escape') close(); });
    }
    const tabs = overlay.querySelector('#ntTabs'); tabs.replaceChildren();
    for (const [id, nome] of TABS) { const b = el('button', 'nt-tab' + (id === tab ? ' on' : ''), nome); b.type = 'button'; b.addEventListener('click', () => open(id)); tabs.append(b); }
    clearInterval(timer); timer = 0; say(''); body.replaceChildren();
    ({ perf: viewPerf, sys: viewSys, lod: viewLod })[tab]();
  }

  /* ---------------- Desempenho ---------------- */
  function viewPerf() {
    const bar = el('div', 'nt-bar'), live = el('div', 'nt-cards'), zonas = el('div'), bench = el('div');
    const tog = button('', () => { if (Prof.on) Prof.desligar(); else Prof.ligar(); refresh(); });
    bar.append(tog, button('Limpar', () => { Prof.limpar(); refresh(); }), button('Exportar trace', () => {
      const a = el('a'); a.href = URL.createObjectURL(new Blob([Prof.exportarTrace()], { type: 'application/json' })); a.download = 'neon-trace-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json'; document.body.append(a); a.click(); a.remove(); say('Trace exportado: abra em chrome://tracing ou ui.perfetto.dev.');
    }), button('Medir triângulos e chamadas', measureCalls));
    body.append(bar, live, el('h3', 'nt-h', 'Zonas medidas (ms)'), zonas, el('h3', 'nt-h', 'Benchmarks gravados'), bench);
    const card = (k, v, sub) => { const c = el('div', 'nt-card'); c.append(el('small', '', k), el('b', '', v), el('span', '', sub || '')); return c; };
    function refresh() {
      tog.textContent = Prof.on ? 'Perfilador: LIGADO (clique para desligar)' : 'Perfilador: desligado (clique para ligar)'; tog.classList.toggle('on', Prof.on);
      const r = Prof.resumo(), q = r.quadros, info = typeof renderer !== 'undefined' ? renderer.info : null, mem = performance.memory;
      live.replaceChildren();
      live.append(card('FPS do editor', typeof edFps === 'number' ? fmt(edFps, 0) : '—', 'média dos últimos 0,5 s'));
      live.append(card('Quadro (Prof)', Prof.on && q.n ? fmt(q.media) + ' ms' : '—', Prof.on && q.n ? 'p95 ' + fmt(q.p95) + ' · p99 ' + fmt(q.p99) + ' · máx ' + fmt(q.max) : 'ligue o perfilador'));
      live.append(card('Geometrias / texturas', info ? fmtN(info.memory.geometries) + ' / ' + fmtN(info.memory.textures) : '—', info ? fmtN(info.programs ? info.programs.length : 0) + ' shaders' : ''));
      live.append(card('Memória JS', mem ? fmt(mem.usedJSHeapSize / 1048576, 0) + ' MB' : '—', mem ? 'limite ' + fmt(mem.jsHeapSizeLimit / 1048576, 0) + ' MB' : ''));
      if (typeof VEG_CHUNKS !== 'undefined') { const near = VEG_CHUNKS.filter(c => c.lodSide === 'near'), far = VEG_CHUNKS.filter(c => c.lodSide === 'far');
        live.append(card('Lotes de vegetação', fmtN(VEG_CHUNKS.length), near.length ? 'com LOD: ' + near.filter(c => c.mesh.visible).length + ' perto / ' + far.filter(c => c.mesh.visible).length + ' longe visíveis' : 'nenhum com LOD neste mapa')); }
      const nomes = Object.keys(r.zonas).sort((a, b) => r.zonas[b].total - r.zonas[a].total);
      zonas.replaceChildren(nomes.length ? table(['Zona', 'Chamadas', 'Média', 'p95', 'Máx', 'Total'], nomes.map(n => { const z = r.zonas[n]; return [n, fmtN(z.n), fmt(z.media, 3), fmt(z.p95, 3), fmt(z.max, 3), fmt(z.total, 1)]; }))
        : el('p', 'nt-empty', Prof.on ? 'Aguardando quadros…' : 'Ligue o perfilador para medir as zonas do laço (céu, vegetação, render).'));
    }
    async function measureCalls() {
      if (typeof renderer === 'undefined') return say('Renderizador indisponível.', true);
      if (!Prof.on) Prof.ligar();
      const n0 = (Prof.resumo().zonas.render || { n: 0 }).n; renderer.info.autoReset = false; renderer.info.reset();
      say('Medindo por 1 s…'); await new Promise(r => setTimeout(r, 1000));
      const n1 = (Prof.resumo().zonas.render || { n: 0 }).n, frames = Math.max(1, n1 - n0), calls = renderer.info.render.calls / frames, tris = renderer.info.render.triangles / frames;
      renderer.info.autoReset = true; renderer.info.reset(); say('Por quadro (média de ' + frames + ' quadros): ' + fmtN(calls) + ' chamadas de desenho · ' + fmtN(tris) + ' triângulos.'); refresh();
    }
    refresh(); timer = setInterval(refresh, 500);
    edApi('neon-bench').then(d => renderBench(bench, d.results || [])).catch(e => bench.append(el('p', 'nt-empty', 'Sem acesso à API: ' + e.message)));
  }
  const NEUTRA = /(_ok|_n|_frac|_m|_t_s)$|^ref\./;
  function renderBench(host, results) {
    host.replaceChildren(); const bons = results.filter(r => r.metricas);
    if (bons.length < 1) { host.append(el('p', 'nt-empty', 'Nenhum resultado em tools/bench/results. Rode npm run bench.')); return; }
    const sel = () => { const s = el('select', 'nt-sel'); bons.forEach((r, i) => s.add(new Option(r.arquivo.replace('.json', '') + ' (' + (r.commit || '?') + ')', i))); return s; };
    const a = sel(), b = sel(); a.value = Math.min(1, bons.length - 1); b.value = 0; const out = el('div');
    const draw = () => {
      const A = bons[a.value].metricas, B = bons[b.value].metricas, rows = [];
      for (const k of Object.keys(B)) { const x = A[k], y = B[k]; if (!x) { rows.push([k, '—', fmt(y.mediana, 3), 'nova']); continue; }
        const d = x.mediana ? (y.mediana - x.mediana) / x.mediana * 100 : 0, ruido = Math.max(x.ruido, y.ruido) * 100, ruim = !NEUTRA.test(k) && d > 15 && d > ruido * 1.5;
        const cel = el('span', ruim ? 'nt-bad' : (d < -5 && !NEUTRA.test(k) ? 'nt-good' : ''), (d >= 0 ? '+' : '') + fmt(d, 1) + '%' + (ruim ? ' REGRIDE' : '')); rows.push([k, fmt(x.mediana, 3), fmt(y.mediana, 3), cel]); }
      out.replaceChildren(table(['Métrica', 'Antes (A)', 'Depois (B)', 'Variação'], rows));
    };
    a.addEventListener('change', draw); b.addEventListener('change', draw); const row = el('div', 'nt-bar'); row.append(el('span', 'nt-lbl', 'A:'), a, el('span', 'nt-lbl', 'B:'), b); host.append(row, out); draw();
  }

  /* ---------------- Subsistemas e bibliotecas ---------------- */
  function viewSys() {
    const w = typeof NeonWasm !== 'undefined' ? NeonWasm.info() : null;
    body.append(el('h3', 'nt-h', 'Ambiente'));
    body.append(table(['Recurso', 'Estado'], [['WebAssembly', w ? (w.wasm ? 'disponível' : 'indisponível') : 'NeonWasm não carregado'], ['Isolamento de origem (COOP/COEP)', w ? (w.isolado ? 'ativo' : 'inativo') : '—'], ['Threads / SharedArrayBuffer', w ? (w.threads ? 'disponível' : 'indisponível') : '—'], ['Perfilador (Prof)', typeof Prof !== 'undefined' && Prof.on ? 'ligado' : 'desligado']]));
    body.append(el('h3', 'nt-h', 'Subsistemas substituíveis (NeonSys)'));
    const nomes = typeof NeonSys !== 'undefined' ? NeonSys.sistemas() : [];
    body.append(nomes.length ? table(['Sistema', 'Pedido', 'Ativo', 'Motivo', 'ms'], nomes.map(n => { const s = NeonSys.estado(n); return [n, s.pedido || '—', s.ativo, s.motivo, fmt(s.ms, 1)]; }))
      : el('p', 'nt-empty', 'Nenhum subsistema registrado ainda: Jolt e Recast foram só medidos (spikes) e não entraram no jogo. Quando entrarem, aparecem aqui com a implementação ativa e o motivo de uma eventual volta ao legado.'));
    body.append(el('h3', 'nt-h', 'Bibliotecas avaliadas'));
    const host = el('div'); body.append(host);
    edApi('neon-libs').then(d => {
      const kind = { 'em-uso': 'ok', spike: 'warn', planejada: 'info', condicional: 'info', descartada: 'off', adiada: 'off' }, nome = { 'em-uso': 'em uso', spike: 'em teste', planejada: 'planejada', condicional: 'condicional', descartada: 'descartada', adiada: 'adiada' };
      host.append(table(['Biblioteca', 'Estado', 'Licença', 'Versão', 'Onde / como ver', 'Nota'], d.libs.map(l => [l.nome, badge(nome[l.estado] || l.estado, kind[l.estado] || 'off'), l.licenca, l.versao || '—', l.onde, l.nota])));
      host.append(el('p', 'nt-empty', 'Licenças fora do npm ainda precisam de conferência nos repositórios oficiais (THIRD-PARTY.md). Rodar os testes de Jolt e Recast: npm run spike:jolt e npm run spike:recast.'));
    }).catch(e => host.append(el('p', 'nt-empty', 'Sem acesso à API: ' + e.message)));
  }

  /* ---------------- LOD de objetos ---------------- */
  function viewLod() {
    const sum = el('div', 'nt-cards'), bar = el('div', 'nt-bar'), prog = el('div', 'nt-prog'), fill = el('i'), host = el('div'); prog.append(fill); prog.hidden = true;
    const filtro = el('input', 'nt-input'); filtro.placeholder = 'Filtrar por nome…'; filtro.type = 'search';
    const so = el('label', 'nt-chk'), soCb = el('input'); soCb.type = 'checkbox'; so.append(soCb, el('span', '', 'só elegíveis (> 500 triângulos)')); soCb.checked = true;
    let data = null; const marcados = new Set();
    bar.append(button('Gerar LOD dos que faltam', () => run(data.objects.filter(o => o.eligible && !o.lod).map(o => o.id), false), 'primary'),
      button('Refazer marcados', () => run([...marcados], true)), button('Remover LOD dos marcados', async () => { if (!marcados.size) return say('Marque objetos na lista.', true); if (!confirm('Remover o LOD de ' + marcados.size + ' objeto(s)? Só os arquivos model.lodN.glb gerados e o campo "lod" são apagados; o model.glb não é tocado.')) return; await batch('neon-lod-remove', [...marcados], false); }),
      filtro, so);
    body.append(sum, bar, prog, el('p', 'nt-empty', 'O LOD troca a malha por distância só em objetos pintados em lote (vegetação/props). Depois de gerar ou remover, recarregue o editor (ou use Testar) para o mundo carregar os arquivos novos. Rollback no jogo: ?nolodveg=1.'), host);
    const render = () => {
      const r = data.resumo; sum.replaceChildren();
      const c = (k, v, s) => { const d = el('div', 'nt-card'); d.append(el('small', '', k), el('b', '', v), el('span', '', s || '')); sum.append(d); };
      c('Objetos 3D', fmtN(r.total), fmtN(r.elegiveis) + ' elegíveis'); c('Com LOD', fmtN(r.comLod), fmtN(r.semLod) + ' elegíveis sem LOD');
      c('Triângulos (com LOD)', r.triAntes ? fmtN(r.triDepois) + ' de ' + fmtN(r.triAntes) : '—', r.triAntes ? fmt(100 * r.triDepois / r.triAntes, 0) + '% do original' : ''); c('Arquivos de LOD', fmtB(r.bytesLod || 0));
      const q = filtro.value.trim().toLowerCase(), rows = data.objects.filter(o => (!soCb.checked || o.eligible) && (!q || (o.id + ' ' + o.name).toLowerCase().includes(q))).slice(0, 400);
      host.replaceChildren(table(['', 'Objeto', 'Triângulos', 'LOD', 'Redução', 'Erro'], rows.map(o => {
        const cb = el('input'); cb.type = 'checkbox'; cb.checked = marcados.has(o.id); cb.addEventListener('change', () => { if (cb.checked) marcados.add(o.id); else marcados.delete(o.id); });
        return [cb, o.name === o.id ? o.id : o.name + ' (' + o.id + ')', fmtN(o.triangles), o.lod ? fmtN(o.lod.triangles) : (o.lodMissingFile ? 'arquivo faltando' : (o.eligible ? 'falta' : '—')), o.lod && o.triangles ? fmt(100 * (1 - o.lod.triangles / o.triangles), 0) + '%' : '', o.lod && o.lod.erro !== undefined ? fmt(o.lod.erro, 3) : ''];
      })));
      if (data.objects.length && rows.length === 400) host.append(el('p', 'nt-empty', 'Mostrando os 400 primeiros; use o filtro.'));
    };
    async function load() { try { data = await edApi('neon-lod'); render(); } catch (e) { say('Sem acesso à API: ' + e.message, true); } }
    async function batch(route, ids, force) {
      if (!ids.length) { say('Nada a fazer.'); return; }
      prog.hidden = false; fill.style.width = '0%'; const cont = { gerado: 0, 'ja-tem': 0, pequeno: 0, pulado: 0, erro: 0, removido: 0, 'sem-lod': 0 }, erros = [];
      for (let i = 0; i < ids.length; i += 12) {
        const lote = ids.slice(i, i + 12); say((route === 'neon-lod-run' ? 'Gerando… ' : 'Removendo… ') + Math.min(i + 12, ids.length) + ' de ' + ids.length);
        try { const r = await edApi(route, { ids: lote, force }); for (const x of r.results) { cont[x.status] = (cont[x.status] || 0) + 1; if (x.status === 'erro' || x.status === 'pulado') erros.push(x.id + ': ' + (x.motivo || x.status)); } } catch (e) { erros.push(e.message); break; }
        fill.style.width = Math.min(100, (i + 12) / ids.length * 100) + '%';
      }
      prog.hidden = true; marcados.clear(); await load();
      say('Pronto: ' + Object.entries(cont).filter(([, v]) => v).map(([k, v]) => v + ' ' + k).join(' · ') + (erros.length ? ' — problemas: ' + erros.slice(0, 3).join('; ') : '') + '. Recarregue o editor para ver no mundo.', erros.length > 0);
    }
    const run = (ids, force) => batch('neon-lod-run', ids, force);
    filtro.addEventListener('input', () => data && render()); soCb.addEventListener('change', () => data && render());
    load();
  }

  if (btns.perf) btns.perf.addEventListener('click', () => open('perf'));
  if (btns.sys) btns.sys.addEventListener('click', () => open('sys'));
  if (btns.lod) btns.lod.addEventListener('click', () => open('lod'));
  window.NeonPanels = { open, close };   // para testes: NeonPanels.open('perf'|'sys'|'lod')
})();
