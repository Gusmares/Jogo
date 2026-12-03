/* NEON ENGINE — Vehicle Studio: diagnóstico do veículo aberto e do catálogo (comando vehicle.validate) e correções (vehicle.fix).
   Nada muda sem a pessoa ver o que vai mudar e clicar em "Aplicar correção". */
'use strict';

const VD_SEVERITY = { error: ['Erro', 'erro(s)'], warning: ['Aviso', 'aviso(s)'], info: ['Info', 'informação(ões)'] };
const VD_CATEGORY = { structure: 'Estrutura', physics: 'Física', data: 'Dados', assets: 'Arquivos', references: 'Uso no jogo' };

/* env: { refresh(), log(texto, nível), apply(id, plano), open(modelo) -> boolean } */
function createVehicleDiagnostics(env) {
  const state = { id: '', report: null, error: '', filter: '', plan: null, batch: null, ticket: 0 };
  const command = (name, args) => edApi('vehicle-command', { command: name, args });

  async function load(id) {
    const ticket = ++state.ticket;
    Object.assign(state, { id, report: null, error: '', plan: null });
    try {
      const report = await command('vehicle.validate', { id });
      if (ticket !== state.ticket) return;
      state.report = report;
      const { error, warning } = report.counts;
      if (error || warning) env.log('Diagnóstico de ' + id + ': ' + error + ' erro(s), ' + warning + ' aviso(s).', error ? 'error' : 'warn');
    } catch (e) {
      if (ticket !== state.ticket) return;
      state.error = e.message;
      env.log('Diagnóstico indisponível: ' + e.message, 'warn');
    }
    env.refresh();
  }
  /* mostra o que a correção vai mudar, sem gravar */
  async function preview(fix) {
    const id = state.id;
    try {
      const plan = await command('vehicle.fix', { id, fix, dryRun: true });
      if (id !== state.id) return;
      state.plan = plan;
    } catch (e) { env.log('Falha: ' + e.message, 'error'); }
    env.refresh();
  }
  /* um pedido por veículo: a tela continua respondendo e dá para parar */
  async function runBatch() {
    const batch = state.batch = { done: 0, total: 0, results: [], running: true };
    env.refresh();
    try {
      const { vehicles } = await edApi('vehicles');
      batch.total = vehicles.length;
      for (const v of vehicles) {
        if (state.batch !== batch || !batch.running || !document.querySelector('.vi-dialog')) break;
        let result;
        try { result = await command('vehicle.validate', { id: v.id }); }
        catch (e) { result = { id: v.id, asset: null, counts: { error: 1, warning: 0 }, issues: [{ severity: 'error', message: e.message }] }; }
        batch.results.push({ ...result, name: v.displayName });
        if (++batch.done % 10 === 0) env.refresh();
      }
      env.log('Catálogo verificado: ' + batch.done + ' de ' + batch.total + ' veículo(s).', 'ok');
    } catch (e) { env.log('Falha na verificação do catálogo: ' + e.message, 'error'); }
    batch.running = false;
    env.refresh();
  }
  return { state, load, preview, runBatch, apply: () => env.apply(state.id, state.plan), open: env.open,
    cancel() { state.plan = null; env.refresh(); }, stop() { if (state.batch) state.batch.running = false; },
    setFilter(value) { state.filter = value; env.refresh(); } };
}

function vdSummary(counts) {
  return Object.entries(VD_SEVERITY).filter(([k]) => counts[k]).map(([k, [, plural]]) => counts[k] + ' ' + plural).join(', ') || 'sem problemas';
}
function vdTreeItem(ctx, item) {
  const counts = ctx.diagnostics.state.report?.counts;
  const note = counts && (counts.error || counts.warning) ? [counts.error && counts.error + ' erro(s)', counts.warning && counts.warning + ' aviso(s)'].filter(Boolean).join(', ') : '';
  return item('diagnostics', 'Diagnóstico', note, !!note);
}
const vdValue = value => value === undefined || value === null ? 'nada' : JSON.stringify(value).slice(0, 120);

/* inspetor do item "Diagnóstico" */
function vdRender(container, ctx) {
  const { diagnostics, draft } = ctx, { state } = diagnostics, { report, batch } = state;
  const button = (label, onclick, off, attrs) => el('button', { type: 'button', onclick, disabled: ctx.busy || off, ...attrs }, label);
  container.append(el('h3', {}, 'Diagnóstico'), el('p', { class: 'vs-origin' }, 'Confere o que está salvo de ' + state.id + '. Erro impede publicar como "Pronto".'));
  if (draft.dirty()) container.append(el('p', { class: 'vs-note' }, 'Há alterações não salvas: salve ou desfaça antes de aplicar correções.'));
  container.append(el('div', { class: 'vs-row' }, button('Verificar de novo', () => diagnostics.load(state.id), false, { 'data-act': 'diag-run' }),
    batch?.running ? button('Parar', () => diagnostics.stop(), false, { 'data-act': 'diag-stop' }) : button('Verificar catálogo inteiro', () => diagnostics.runBatch(), false, { 'data-act': 'diag-all' })));

  if (state.plan) {
    const plan = state.plan;
    container.append(el('div', { class: 'vs-plan' }, el('h4', {}, plan.label),
      el('p', {}, 'O que muda em ' + plan.target + (plan.target !== state.id ? ' (modelo; vale para as variantes sem ajuste próprio)' : '') + ':'),
      el('ul', {}, plan.diff.map(d => el('li', {}, d.path + ': ' + vdValue(d.before) + ' → ' + vdValue(d.after)))),
      el('div', { class: 'vs-row' }, button('Aplicar correção', () => diagnostics.apply(), draft.dirty() || !plan.changed, { class: 'primary', 'data-act': 'diag-apply' }),
        button('Cancelar', () => diagnostics.cancel(), false, { 'data-act': 'diag-cancel' }))));
  }

  if (!report) container.append(el('p', { role: 'status' }, state.error || 'Verificando…'));
  else {
    const filter = el('select', { 'aria-label': 'Filtrar problemas' }, [['', 'Tudo'], ...Object.entries(VD_SEVERITY).map(([k, [one]]) => [k, 'Só ' + one.toLowerCase()])].map(([v, t]) => el('option', { value: v }, t)));
    filter.value = state.filter;
    filter.addEventListener('change', () => diagnostics.setFilter(filter.value));
    container.append(el('p', { role: 'status' }, vdSummary(report.counts) + '.'), el('label', {}, 'Mostrar', filter));
    for (const issue of report.issues.filter(i => !state.filter || i.severity === state.filter)) {
      container.append(el('div', { class: 'vs-issue ' + issue.severity, 'data-code': issue.code },
        el('b', {}, VD_SEVERITY[issue.severity][0] + ' · ' + (VD_CATEGORY[issue.category] || 'Dados')), el('span', {}, issue.message),
        el('div', { class: 'vs-row' },
          issue.target && issue.target !== 'root' ? button('Mostrar', () => ctx.select(issue.target), false, { 'data-act': 'diag-focus' }) : null,
          issue.fix ? button('Corrigir…', () => diagnostics.preview(issue.fix.id), false, { title: issue.fix.label, 'data-act': 'diag-fix', 'data-fix': issue.fix.id }) : null)));
    }
  }

  if (batch) {
    const bad = batch.results.filter(r => r.counts.error || r.counts.warning).sort((a, b) => b.counts.error - a.counts.error || b.counts.warning - a.counts.warning);
    container.append(el('h4', {}, 'Catálogo'), el('p', { role: 'status', 'data-role': 'diag-batch' }, (batch.running ? 'Verificando ' : 'Verificados ') + batch.done + ' de ' + batch.total + ' · ' + bad.length + ' com problemas.'));
    for (const r of bad) {
      container.append(el('details', { class: 'vs-issue ' + (r.counts.error ? 'error' : 'warning') }, el('summary', {}, r.name + ' · ' + vdSummary(r.counts)),
        el('ul', {}, r.issues.filter(i => i.severity !== 'info').map(i => el('li', {}, i.message))),
        r.asset ? button('Abrir', () => { if (diagnostics.open(r.asset)) ctx.select('diagnostics'); }, false, { title: r.id }) : null));
    }
  }
}
