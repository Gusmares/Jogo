/* NEON ENGINE — janelas de apoio da biblioteca de veículos: importar em lote, comparar lado a lado, histórico e assets sem uso.
   Tudo passa pelos comandos (vehicle.import-batch, vehicle.inspect/compare, history.*, vehicle.unused-assets), os mesmos da CLI. */
'use strict';

const VX_ACTIONS = { 'vehicle.create': 'Criou', 'vehicle.clone': 'Duplicou', 'vehicle.update': 'Editou', 'vehicle.rename': 'Trocou o ID:', 'vehicle.remove': 'Removeu',
  'vehicle.model-data': 'Editou no Studio:', 'vehicle.import': 'Importou', 'vehicle.reimport': 'Reimportou', 'vehicle.traffic': 'Mudou o trânsito de' };
const VX_FIELDS = { definition: '', repair: 'Peças e rodas', drivetrain: 'Tração/direção', mapping: 'Pontos', displayName: 'Nome', manufacturer: 'Fabricante', description: 'Descrição',
  status: 'Publicação', enabled: 'Ativo', favorite: 'Favorito', base: 'Base', gameplay: 'Jogo', trafficEnabled: 'no trânsito', trafficWeight: 'peso no trânsito', traffic: 'Perfil de trânsito', regions: 'Regiões', hours: 'Horário', sp: 'São Paulo', rj: 'Rio', rodovia: 'Via Dutra', handling: 'Dirigibilidade',
  audio: 'Som', wheels: 'Rodas', colliders: 'Colisão', anchors: 'Âncoras', parts: 'Peças', appearance: 'Aparência', model: 'Modelo' };
const vxCommand = (command, args) => edApi('vehicle-command', { command, args: args || {} });
const vxSize = n => n > 1048576 ? fmtNum(n / 1048576) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
const vxValue = v => v === undefined || v === null || v === '' ? '—' : v === true ? 'sim' : v === false ? 'não' : typeof v === 'object' ? JSON.stringify(v) : String(v);

/* janela comum: título, botões, situação e corpo. "busy" trava o fechamento durante uma gravação */
function vxDialog(kind, title, onClose) {
  if (document.querySelector('.vx-dialog')) return null;
  const status = el('p', { class: 'vr-status', role: 'status' }), actions = el('div', { class: 'vr-row' }), body = el('div', { class: 'vx-body' });
  const ui = { actions, body, busy: false };
  ui.dialog = el('dialog', { class: 'vx-dialog vx-' + kind, 'aria-label': title },
    el('header', {}, el('h2', {}, title), el('div', { class: 'vr-row' }, actions, el('button', { type: 'button', 'data-act': 'close', onclick: () => { if (!ui.busy) ui.dialog.close(); } }, 'Fechar'))),
    status, body);
  ui.say = (text, bad) => { status.textContent = text || ''; status.classList.toggle('bad', !!bad); };
  ui.setBusy = busy => { ui.busy = busy; ui.dialog.classList.toggle('busy', busy); };
  ui.dialog.addEventListener('cancel', e => { if (ui.busy) e.preventDefault(); });
  ui.dialog.addEventListener('close', () => { ui.dialog.remove(); onClose?.(); });
  document.body.append(ui.dialog); ui.dialog.showModal();
  return ui;
}

/* ---------- importar em lote ---------- */
function openVehicleBatchImport({ changed }) {
  let rows = [], stop = false, wrote = false;
  const ui = vxDialog('batch', 'Importar em lote', () => { vxCommand('vehicle.import-discard').catch(() => {}); if (wrote) changed(); });
  if (!ui) return;
  const files = el('textarea', { rows: 4, 'aria-label': 'Arquivos, um por linha', placeholder: 'Um caminho por linha: C:\\…\\carro.glb, .gltf ou .dff' });
  const list = el('div', {});
  const check = el('button', { type: 'button', 'data-act': 'check', onclick: () => analyze() }, 'Conferir arquivos');
  const apply = el('button', { type: 'button', class: 'primary', 'data-act': 'apply', onclick: () => importAll() }, 'Importar marcados');
  const halt = el('button', { type: 'button', 'data-act': 'stop', onclick: () => { stop = true; } }, 'Parar');
  const pick = el('button', { type: 'button', 'data-act': 'pick', onclick: async () => {
    try {
      const out = await edApi('pick', { title: 'Escolha os modelos', multi: true, filters: [{ name: 'Modelo', extensions: ['glb', 'gltf', 'dff'] }] });
      if (out.files?.length) { files.value = [files.value.trim(), ...out.files].filter(Boolean).join('\n'); files.dispatchEvent(new Event('input')); }
    } catch (e) { ui.say(e.message + ' (digite os caminhos)', true); }
  } }, 'Escolher arquivos…');
  ui.actions.append(check, apply, halt);
  ui.body.append(el('small', {}, 'Cada arquivo vira um rascunho, com as sugestões automáticas. Os originais só são lidos. Quem tiver problema fica de fora: importe um a um para ajustar. DFF usa o TXD de mesmo nome.'),
    files, el('div', { class: 'vr-row' }, pick), list);
  files.addEventListener('input', () => { rows = []; list.textContent = ''; sync(); });
  function sync() {
    const marked = rows.filter(r => r.use.checked).length;
    pick.disabled = files.disabled = ui.busy;
    check.disabled = ui.busy || !files.value.trim();
    apply.disabled = ui.busy || !marked;
    apply.textContent = 'Importar marcados' + (marked ? ' (' + marked + ')' : '');
    halt.hidden = !ui.busy;
  }
  /* um pedido por arquivo: dá para acompanhar e parar */
  async function each(items, text, work) {
    stop = false; ui.setBusy(true); sync();
    let done = 0;
    for (const item of items) {
      if (stop) break;
      ui.say(text + ' ' + (done + 1) + ' de ' + items.length + '…');
      await work(item);
      done++;
    }
    ui.setBusy(false); sync();
    return done;
  }
  const one = async args => {
    try { return (await vxCommand('vehicle.import-batch', args)).results[0]; }
    catch (e) { return { ok: false, problems: [e.message], warnings: [] }; }
  };
  const state = (row, ok, text) => { row.state.textContent = text; row.state.classList.toggle('vx-bad', !ok); };
  async function analyze() {
    const paths = [...new Set(files.value.split('\n').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean))];
    if (ui.busy || !paths.length) return;
    rows = [];
    const body = el('tbody', {}), taken = [];
    list.replaceChildren(el('table', { class: 'vs-compare' }, el('thead', {}, el('tr', {}, ['', 'Arquivo', 'Nome', 'ID', 'Situação'].map(t => el('th', {}, t)))), body));
    const done = await each(paths, 'Conferindo', async file => {
      const found = await one({ files: [{ file }], taken, dryRun: true });
      const row = { file,
        use: el('input', { type: 'checkbox', 'aria-label': 'Importar ' + file, onchange: sync }),
        name: el('input', { type: 'text', maxlength: 80, 'aria-label': 'Nome de ' + file }),
        id: el('input', { type: 'text', maxlength: 64, 'aria-label': 'ID de ' + file }),
        state: el('td', {}) };
      row.name.value = found.displayName || ''; row.id.value = found.id || '';
      row.use.checked = found.ok; row.use.disabled = !found.ok;
      if (found.ok) taken.push(found.id);
      state(row, found.ok, found.ok ? ['Pronto para importar', ...found.warnings].join(' · ') : found.problems.join(' '));
      body.append(el('tr', { 'data-file': file }, el('td', {}, row.use), el('td', { title: file }, file.split(/[\\/]/).pop()), el('td', {}, row.name), el('td', {}, row.id), row.state));
      rows.push(row);
    });
    const good = rows.filter(r => r.use.checked).length;
    ui.say(done + ' conferido(s): ' + good + ' pronto(s), ' + (done - good) + ' com problema.' + (done < paths.length ? ' Parado antes do fim.' : ''));
  }
  async function importAll() {
    const marked = rows.filter(r => r.use.checked);
    if (ui.busy || !marked.length) return;
    let ok = 0;
    const done = await each(marked, 'Importando', async row => {
      const result = await one({ files: [{ file: row.file, id: row.id.value.trim(), displayName: row.name.value.trim() }] });
      state(row, result.ok, result.ok ? 'Importado como rascunho' : result.problems.join(' '));
      if (!result.ok) return;
      ok++; wrote = true;
      row.use.checked = false; row.use.disabled = row.name.disabled = row.id.disabled = true;
      forgetVehicleType(row.id.value.trim());
    });
    sync();
    ui.say(ok + ' importado(s), ' + (done - ok) + ' com erro.' + (done < marked.length ? ' Parado: ' + (marked.length - done) + ' não foram importados.' : '') + ' Cada um é um passo no desfazer.');
  }
  sync();
}

/* ---------- comparar lado a lado ---------- */
function vxFacts(info) {
  const r = info.resolved || {}, m = info.model || {}, game = r.gameplay || {}, dims = m.dims || {};
  const meters = v => v === undefined ? undefined : fmtNum(v) + ' m';
  const wheels = (m.wheels || []).map((w, i) => r.wheels?.[i]?.radius ?? w.r);
  const tuning = Object.entries(r.handling || {}).filter(([k]) => k !== 'drive' && k !== 'steer');
  const parts = Object.values(r.parts || {}).filter(Boolean);
  const drive = { front: 'Dianteira', rear: 'Traseira', all: 'Integral' };
  return [
    ['Nome', r.displayName], ['Fabricante', r.manufacturer], ['Tipo', VR_TYPES[r.vehicleType]], ['Base', r.base], ['Modelo 3D', r.model?.asset],
    ['Publicação', r.status === 'ready' ? 'Pronto' : 'Rascunho'], ['Ativo no jogo', r.enabled !== false], ['No trânsito', !!game.trafficEnabled], ['Peso no trânsito', game.trafficWeight],
    ['Comprimento', meters(dims.len)], ['Largura', meters(dims.width)], ['Altura', meters(dims.height)],
    ['Rodas', wheels.length || undefined], ['Raio das rodas', wheels.length ? [...new Set(wheels.map(meters))].join(' / ') : undefined],
    ['Tração', drive[r.handling?.drive || info.legacy?.drivetrain?.drive] || 'Padrão do jogo'],
    ['Dirigibilidade ajustada', tuning.length ? tuning.map(([k, v]) => k + ' = ' + vxValue(v)).join(', ') : 'nada'],
    ['Peças', parts.length ? parts.join(', ') : 'de fábrica'], ['Aparência', Object.keys(r.appearance || {}).length ? 'personalizada' : 'original'],
    ['Usado por', info.references.length ? info.references.length + ' referência(s)' : 'ninguém']
  ];
}
function openVehicleCompare({ vehicles, selected }) {
  const ui = vxDialog('compare', 'Comparar veículos');
  if (!ui) return;
  const usable = vehicles.filter(v => !v.error);
  if (usable.length < 2) return ui.say('São necessários pelo menos dois veículos.', true);
  const choose = (label, id) => { const s = el('select', { 'aria-label': label, onchange: () => load() }, usable.map(v => el('option', { value: v.id }, (v.displayName || v.id) + ' · ' + v.id))); s.value = id; return s; };
  const first = usable.find(v => v.id === selected) || usable[0];
  const second = usable.find(v => v.id === first.base) || usable.find(v => v.id !== first.id);
  const a = choose('Primeiro veículo', first.id), b = choose('Segundo veículo', second.id);
  const only = el('input', { type: 'checkbox', 'aria-label': 'Só o que é diferente', onchange: () => filter() });
  const out = el('div', {}), bench = el('div', {});
  const measure = el('button', { type: 'button', class: 'primary', 'data-act': 'measure', onclick: () => run() }, 'Medir na bancada');
  ui.actions.append(measure);
  ui.body.append(el('div', { class: 'vr-row' }, a, 'com', b, el('label', { class: 'vr-row' }, only, 'Só o que é diferente')), out, bench);
  let ticket = 0;
  const filter = () => out.querySelectorAll('tbody tr').forEach(tr => { tr.hidden = only.checked && !tr.classList.contains('changed'); });
  const table = (head, rows) => el('table', { class: 'vs-compare vs-bench' }, el('thead', {}, el('tr', {}, head.map(t => el('th', {}, t)))), el('tbody', {}, rows));
  async function load() {
    const mine = ++ticket, ids = [a.value, b.value];
    bench.textContent = ''; ui.say('Lendo…'); measure.disabled = true;
    try {
      const infos = await Promise.all(ids.map(id => edApi('vehicle?id=' + encodeURIComponent(id))));
      if (mine !== ticket) return;
      const [x, y] = infos.map(vxFacts), names = infos.map(i => i.resolved?.displayName || i.id);
      const thumbs = infos.map(info => {
        const box = el('span', { class: 'vr-th' }), asset = info.model?.asset;
        if (asset) thumbOf('vr:' + info.id + ':' + JSON.stringify([VehicleDefs.get(info.id), vehicleRepairs[asset]]), () => loadVehicleType(info.id).then(t => makeVehicleMesh(t, 0x9aa4ae)))
          .then(url => { if (url) box.style.backgroundImage = 'url(' + url + ')'; });
        return box;
      });
      out.replaceChildren(el('div', { class: 'vx-thumbs' }, thumbs), table(['', ...names], x.map(([label, value], i) =>
        el('tr', { 'data-row': label, class: vxValue(value) !== vxValue(y[i][1]) ? 'changed' : '' }, el('th', {}, label), el('td', {}, vxValue(value)), el('td', {}, vxValue(y[i][1]))))));
      filter();
      measure.disabled = ids[0] === ids[1] || infos.some(i => !i.model);
      ui.say(ids[0] === ids[1] ? 'Escolha dois veículos diferentes.' : '');
    } catch (e) { if (mine === ticket) { out.textContent = ''; ui.say(e.message, true); } }
  }
  async function run() {
    const mine = ticket;
    measure.disabled = true; ui.say('Medindo nas pistas fixas…');
    try {
      const result = await vxCommand('vehicle.compare', { a: { id: a.value }, b: { id: b.value }, mode: CarPhysics.mode });
      if (mine !== ticket) return;
      const cell = v => v === null ? '—' : vsNumber(v), rows = [];
      let scenario = '';
      for (const row of result.rows) {
        if (row.scenario !== scenario) { scenario = row.scenario; rows.push(el('tr', { class: 'vs-scenario' }, el('th', { colSpan: 3 }, row.name))); }
        rows.push(el('tr', { 'data-metric': row.scenario + '.' + row.key, class: row.a !== row.b ? 'changed' : '' },
          el('th', {}, row.label + ' (' + row.unit + ')'), el('td', {}, cell(row.a)), el('td', {}, cell(row.b))));
      }
      bench.replaceChildren(el('h3', {}, 'Medidas na bancada (modo ' + (result.b.mode === 'neon' ? 'NEON' : 'GTA IV') + ')'),
        table(['Medida', a.value, b.value], rows), el('small', {}, '— = não chegou lá no tempo do teste.'));
      bench.scrollIntoView({ block: 'nearest' });
      ui.say(result.changed + ' medida(s) diferente(s).');
    } catch (e) { if (mine === ticket) ui.say(e.message, true); }
    if (mine === ticket) measure.disabled = false;
  }
  load();
}

/* ---------- histórico ---------- */
function openVehicleHistory({ changed }) {
  let history = { undo: [], redo: [] }, wrote = false;
  const ui = vxDialog('history', 'Histórico de veículos', () => { if (wrote) changed(); });
  if (!ui) return;
  const only = el('select', { 'aria-label': 'Mostrar veículo', onchange: () => render() });
  const list = el('div', {});
  ui.body.append(el('div', { class: 'vr-row' }, only, el('small', {}, 'Mais recente em cima. Guarda os últimos 100 passos.')), list);
  const path = p => p.split('.').map(k => VX_FIELDS[k] ?? k).filter(Boolean).join(' › ') || 'Definição';
  const title = e => (VX_ACTIONS[e.command] || e.command) + ' ' + (e.from ? e.from + ' → ' : '') + e.id;
  const word = v => v === 'draft' ? 'Rascunho' : v === 'ready' ? 'Pronto' : vxValue(v);
  function entry(e, which, steps) {
    const when = e.at ? new Date(e.at).toLocaleString('pt-BR') : '';
    const detail = (e.changes || []).filter(c => !/(schemaVersion|.id|.hash)$/.test(c.path))
      .map(c => path(c.path) + ': ' + word(c.before) + ' → ' + word(c.after)).join(' · ') + (e.more ? ' · e mais ' + e.more : '');
    return el('div', { class: 'vx-item' + (which === 'redo' ? ' undone' : ''), 'data-id': e.id, 'data-which': which },
      el('b', {}, title(e) + (which === 'redo' ? ' (desfeito)' : '')),
      el('button', { type: 'button', 'data-act': which, disabled: ui.busy, onclick: () => travel(which, steps, e) }, which === 'undo' ? 'Desfazer até aqui' : 'Refazer até aqui'),
      el('small', {}, [when, e.model && 'inclui a pasta do modelo', detail].filter(Boolean).join(' · ')));
  }
  function render() {
    const match = e => !only.value || e.id === only.value;
    // os dois são pilhas (o próximo é o último): o número é quantos passos até chegar nele
    const redo = history.redo.map((e, i) => [e, history.redo.length - i]).filter(([e]) => match(e));
    const undo = history.undo.map((e, i) => [e, history.undo.length - i]).reverse().filter(([e]) => match(e));
    list.replaceChildren(...redo.map(([e, n]) => entry(e, 'redo', n)), ...undo.map(([e, n]) => entry(e, 'undo', n)));
    if (!redo.length && !undo.length) list.append(el('p', {}, 'Nada no histórico.'));
  }
  async function load() {
    history = await vxCommand('history.list', { detail: true });
    const ids = [...new Set([...history.undo, ...history.redo].map(e => e.id))].sort(), keep = only.value;
    only.replaceChildren(el('option', { value: '' }, 'Todos os veículos'), ...ids.map(id => el('option', { value: id }, id)));
    only.value = ids.includes(keep) ? keep : '';
    render();
  }
  /* voltar até um passo desfaz também os mais novos, de qualquer veículo */
  async function travel(which, steps, target) {
    if (ui.busy) return;
    const verb = which === 'undo' ? 'Desfazer' : 'Refazer';
    if (steps > 1 && !confirm(verb + ' ' + steps + ' passos, até "' + title(target) + '"? Os passos no meio (de qualquer veículo) também entram.')) return;
    ui.setBusy(true); render();
    let done = 0, message = '', bad = false;
    try {
      for (; done < steps; done++) {
        const out = await vxCommand('history.' + which);
        wrote = true;
        if (out.moved) forgetVehicleType(out.id);
      }
      message = done + ' passo(s) ' + (which === 'undo' ? 'desfeito(s).' : 'refeito(s).');
    } catch (e) { message = (done ? 'Parou após ' + done + ' passo(s). ' : '') + e.message; bad = true; }
    ui.setBusy(false);
    await load().then(() => ui.say(message, bad)).catch(e => ui.say(e.message, true));
  }
  ui.say('Carregando…');
  load().then(() => ui.say('')).catch(e => ui.say(e.message, true));
}

/* ---------- assets sem uso (só lista) ---------- */
function openVehicleUnused() {
  const ui = vxDialog('unused', 'Assets sem uso');
  if (!ui) return;
  let text = '';
  const copy = el('button', { type: 'button', 'data-act': 'copy', disabled: true, onclick: () => navigator.clipboard.writeText(text).then(() => ui.say('Lista copiada.'), () => ui.say('Não foi possível copiar.', true)) }, 'Copiar lista');
  ui.actions.append(copy);
  ui.say('Procurando…');
  vxCommand('vehicle.unused-assets').then(out => {
    ui.body.append(el('p', { class: 'vx-note' }, 'Nada é apagado aqui. Confira antes de apagar à mão: nomes montados pelo código não são detectados.'),
      ...out.warnings.map(w => el('p', { class: 'vx-bad' }, w)));
    if (!out.assets) ui.body.append(el('p', { class: 'vx-bad' }, 'A pasta assets/ não está presente.'));
    for (const group of out.groups) {
      const total = group.items.reduce((sum, i) => sum + i.size, 0);
      ui.body.append(el('details', { 'data-group': group.kind, open: group.items.length > 0 && group.items.length <= 20 },
        el('summary', {}, group.title + ' — ' + group.items.length + (total ? ' · ' + vxSize(total) : '')),
        el('small', {}, group.note),
        group.items.map(i => el('div', { class: 'vx-item', 'data-id': i.id }, el('b', {}, i.id),
          el('button', { type: 'button', title: 'Abre a pasta no Explorador', onclick: () => edApi('reveal', { path: i.path }).catch(e => ui.say(e.message, true)) }, 'Mostrar'),
          el('small', {}, [i.path, vxSize(i.size), i.detail].filter(Boolean).join(' · '))))));
    }
    text = out.groups.map(g => g.title + '\n' + g.items.map(i => i.path).join('\n')).join('\n\n');
    copy.disabled = false;
    ui.say('');
  }).catch(e => ui.say(e.message, true));
}
