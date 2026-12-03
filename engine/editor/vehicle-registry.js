/* NEON ENGINE — biblioteca de veículos (Registry): miniaturas, busca, filtros, favoritos e criar/duplicar/editar/remover.
   Toda escrita passa pelos comandos do Vehicle Core (POST __engine/vehicle-command), os mesmos da CLI. */
'use strict';

const VR_TYPES = { automobile: 'Carro', pickup: 'Picape', suv: 'SUV', motorcycle: 'Moto', bus: 'Ônibus', truck: 'Caminhão', van: 'Van', equipment: 'Máquina', other: 'Outro' };
const VR_SERVICE_ROLES = {
  police: 'Polícia', fire: 'Bombeiros', medical: 'Saúde e resgate', military: 'Forças Armadas',
  taxi: 'Táxi', media: 'Imprensa', security: 'Segurança', utility: 'Serviços urbanos',
  funeral: 'Serviço funerário', construction: 'Obras', agriculture: 'Agrícola',
  freight: 'Transporte de carga', commercial: 'Comércio', civilian: 'Uso civil'
};
const VR_FILTERS = {
  all: ['Todos', () => true], favorite: ['Favoritos', v => v.favorite], created: ['Criados por mim', v => v.source === 'definition' || v.imported],
  traffic: ['No trânsito', v => v.trafficEnabled && v.enabled !== false && v.status !== 'draft'],
  draft: ['Rascunhos', v => v.status === 'draft'], disabled: ['Desativados', v => v.enabled === false]
};
/* modelos de partida: só campos que o jogo já usa */
const VR_TEMPLATES = {
  inherit: ['Igual ao veículo base', null], front: ['Tração dianteira', 'front'], rear: ['Tração traseira', 'rear'], all: ['Tração integral', 'all']
};

function openVehicleRegistry(initialId) {
  if (document.querySelector('.vr-dialog')) return;
  let vehicles = [], selected = null, mode = 'view', formDirty = false, busy = false, request = 0, observer = null;

  const status = el('p', { class: 'vr-status', role: 'status' });
  const search = el('input', { type: 'search', placeholder: 'Buscar veículo…', 'aria-label': 'Buscar veículo', oninput: () => renderGrid() });
  const typeFilter = el('select', { 'aria-label': 'Filtrar por categoria', onchange: () => renderGrid() },
    el('option', { value: '' }, 'Todas as categorias'), Object.entries(VEHICLE_CATALOG_GROUPS).map(([v, t]) => el('option', { value: v }, t)));
  const bodyFilter = el('select', { 'aria-label': 'Filtrar por carroceria', onchange: () => renderGrid() },
    el('option', { value: '' }, 'Todas as carrocerias'), Object.entries(VR_TYPES).map(([v, t]) => el('option', { value: v }, t)));
  const serviceFilter = el('select', { 'aria-label': 'Filtrar por função', onchange: () => renderGrid() },
    el('option', { value: '' }, 'Todas as funções'), Object.entries(VR_SERVICE_ROLES).map(([v, t]) => el('option', { value: v }, t)));
  const showFilter = el('select', { 'aria-label': 'Filtrar por situação', onchange: () => renderGrid() },
    Object.entries(VR_FILTERS).map(([v, [t]]) => el('option', { value: v }, t)));
  const count = el('small', {});
  const grid = el('div', { class: 'vr-grid' });
  const side = el('aside', { class: 'vr-side' });
  const undoButton = el('button', { type: 'button', 'data-act': 'undo', onclick: () => travel('history.undo') }, 'Desfazer');
  const redoButton = el('button', { type: 'button', 'data-act': 'redo', onclick: () => travel('history.redo') }, 'Refazer');
  const dialog = el('dialog', { class: 'vr-dialog', 'aria-labelledby': 'vrTitle' },
    el('header', {}, el('h2', { id: 'vrTitle' }, 'Biblioteca de veículos'),
      el('button', { type: 'button', 'data-act': 'close', onclick: () => { if (canLeave()) dialog.close(); } }, 'Fechar')),
    el('div', { class: 'vr-row', role: 'toolbar', 'aria-label': 'Ações da biblioteca' },
      el('button', { type: 'button', onclick: () => edPlay(undefined, 'patio') }, 'Pátio de testes'),
      el('button', { type: 'button', class: 'primary', 'data-act': 'new', onclick: () => { if (canLeave()) showCreate(); } }, 'Novo veículo'),
      el('button', { type: 'button', 'data-act': 'import', title: 'GLB, glTF ou DFF', onclick: () => { if (!canLeave()) return; dialog.close(); openVehicleImport(); } }, 'Importar modelo'),
      el('button', { type: 'button', 'data-act': 'batch', title: 'Vários GLB, glTF ou DFF de uma vez', onclick: () => tool(openVehicleBatchImport) }, 'Importar em lote'),
      el('button', { type: 'button', 'data-act': 'compare', onclick: () => tool(openVehicleCompare) }, 'Comparar'),
      el('button', { type: 'button', 'data-act': 'history', onclick: () => tool(openVehicleHistory) }, 'Histórico'),
      el('button', { type: 'button', 'data-act': 'unused', title: 'Só lista; apagar é manual', onclick: () => tool(openVehicleUnused) }, 'Sem uso'),
      undoButton, redoButton),
    el('div', { class: 'vr-row' }, search, typeFilter, serviceFilter, bodyFilter, showFilter, count), status,
    el('div', { class: 'vr-content' }, grid, side));
  dialog.addEventListener('cancel', e => { if (!canLeave()) e.preventDefault(); });
  dialog.addEventListener('close', () => { observer?.disconnect(); dialog.remove(); });
  document.body.append(dialog); dialog.showModal();

  const canLeave = () => !busy && (!formDirty || confirm('Descartar as alterações não salvas?'));
  const say = (text, bad) => { status.textContent = text || ''; status.classList.toggle('bad', !!bad); };
  const byId = id => vehicles.find(v => v.id === id);
  /* janelas de apoio (vehicle-registry-tools.js) abrem por cima; ao fechar, a biblioteca se atualiza se algo mudou */
  function tool(openTool) {
    if (!canLeave()) return;
    if (formDirty) show(selected);
    openTool({ vehicles, selected, changed: () => refresh().then(() => show(selected)).catch(e => say(e.message, true)) });
  }
  const command = (name, args) => edApi('vehicle-command', { command: name, args: args || {} });
  const name = v => v.displayName || v.id;
  const button = (act, label, run, attrs) => el('button', { type: 'button', 'data-act': act, onclick: run, ...attrs }, label);
  const input = (label, attrs, value) => { const i = el(attrs.rows ? 'textarea' : 'input', { 'aria-label': label, ...attrs }); i.value = value || ''; return i; };
  const select = (label, options, value) => { const s = el('select', { 'aria-label': label }, options.map(([v, t]) => el('option', { value: v }, t))); s.value = value; return s; };
  const labeled = (text, control) => el('label', {}, text, control);
  const slug = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|_+$/g, '').slice(0, 64);
  const freeId = base => { let id = base, n = 2; while (byId(id)) id = base.slice(0, 60) + '_' + n++; return id; };

  /* ---------- dados ---------- */
  async function refresh() {
    await edLoadModels();                                   // relê o índice do jogo: miniaturas, biblioteca do mapa e teste ficam atuais
    vehicles = (await edApi('vehicles')).vehicles.sort((a, b) => name(a).localeCompare(name(b), 'pt-BR'));
    const history = await edApi('vehicle-history');
    undoButton.disabled = !history.undo.length; redoButton.disabled = !history.redo.length;
    const last = history.undo[history.undo.length - 1], next = history.redo[history.redo.length - 1];
    undoButton.title = last ? last.command + ' · ' + last.id : ''; redoButton.title = next ? next.command + ' · ' + next.id : '';
    renderGrid();
  }
  /* uma operação de escrita por vez; erro do core aparece na tela (com a lista de quem usa o veículo) */
  async function write(work, done) {
    if (busy) return false;
    busy = true; dialog.classList.add('busy');
    try {
      const id = await work();
      formDirty = false;
      await refresh();
      await show(id !== undefined ? id : selected);
      say(done);
      return true;
    } catch (e) {
      say(e.message, true);
      if (e.data?.references) showReferences(e.data.references);
      return false;
    } finally { busy = false; dialog.classList.remove('busy'); }
  }
  async function travel(which) {
    if (!canLeave()) return;
    await write(async () => {
      const out = await command(which);
      if (out.moved) forgetVehicleType(out.id);                       // a pasta do modelo mudou (importação, reimportação, remoção)
      return out.definition || out.data?.length ? out.id : null;
    },
      which === 'history.undo' ? 'Desfeito.' : 'Refeito.');
  }

  /* ---------- lista ---------- */
  function shown() {
    const q = search.value.trim().toLowerCase(), filter = VR_FILTERS[showFilter.value][1];
    return vehicles.filter(v => filter(v) && (!typeFilter.value || (v.catalogClass || 'other') === typeFilter.value)
      && (!bodyFilter.value || v.vehicleType === bodyFilter.value)
      && (!serviceFilter.value || v.serviceRole === serviceFilter.value)
      && (!q || (v.id + ' ' + name(v) + ' ' + (v.manufacturer || '')).toLowerCase().includes(q)));
  }
  function renderGrid() {
    observer?.disconnect();
    observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      const id = entry.target.dataset.id;
      thumbOf('vr:' + id + ':' + JSON.stringify([VehicleDefs.get(id), vehicleRepairs[VehicleDefs.asset(id)]]), () => loadVehicleType(id).then(t => makeVehicleMesh(t, 0x9aa4ae)))
        .then(url => { if (url) entry.target.querySelector('.vr-th').style.backgroundImage = 'url(' + url + ')'; });
    }), { root: grid, rootMargin: '120px' });
    const list = shown();
    grid.textContent = '';
    count.textContent = list.length + ' de ' + vehicles.length;
    if (!list.length) grid.append(el('p', {}, 'Nenhum veículo com esses filtros.'));
    function renderCards(entries, label) {
      for (const v of entries) {
        const badges = [v.source === 'definition' && 'novo', v.imported && 'importado', v.status === 'draft' && 'rascunho', v.enabled === false && 'desativado', v.error && 'com erro'].filter(Boolean);
        const role = v.serviceRole !== 'civilian' && VR_SERVICE_ROLES[v.serviceRole];
        const open = el('button', { type: 'button', class: 'vr-open', onclick: () => { if (selected === v.id && mode === 'view') return; if (canLeave()) show(v.id); } },
          el('span', { class: 'vr-th' }), el('b', {}, name(v)), el('small', {}, [role, VR_TYPES[v.vehicleType] || label].filter(Boolean).join(' · ')), el('small', { class: 'vr-badges' }, badges.join(' · ')));
        const star = el('button', { type: 'button', class: 'vr-star' + (v.favorite ? ' on' : ''), 'aria-label': (v.favorite ? 'Tirar dos favoritos: ' : 'Favoritar: ') + name(v), 'aria-pressed': String(!!v.favorite),
          onclick: () => { if (canLeave()) write(async () => { await command('vehicle.update', { id: v.id, expectedRevision: v.revision, ...(v.favorite ? { unset: ['favorite'] } : { patch: { favorite: true } }) }); }); } }, v.favorite ? '★' : '☆');
        const card = el('div', { class: 'vr-card' + (v.id === selected ? ' on' : ''), 'data-id': v.id }, open, star);
        grid.append(card);
        if (v.asset) observer.observe(card);
      }
    }
    for (const [category, label] of Object.entries(VEHICLE_CATALOG_GROUPS)) {
      const entries = list.filter(vehicle => (vehicle.catalogClass || 'other') === category);
      if (!entries.length) continue;
      grid.append(el('h3', { class: 'vr-category' }, label));
      if (category !== 'service') { renderCards(entries, label); continue; }
      for (const [role, service] of Object.entries(VR_SERVICE_ROLES)) {
        const group = entries.filter(vehicle => vehicle.serviceRole === role);
        if (!group.length) continue;
        grid.append(el('h4', { class: 'vr-category vr-service-group' }, service));
        renderCards(group, label);
      }
    }
  }
  const markSelected = () => grid.querySelectorAll('.vr-card').forEach(c => c.classList.toggle('on', c.dataset.id === selected));

  /* ---------- painel da direita ---------- */
  function showReferences(references) {
    side.querySelector('.vr-refs')?.remove();
    side.append(el('div', { class: 'vr-refs' }, el('h4', {}, 'Quem usa este veículo'),
      el('ul', {}, references.map(r => el('li', {}, r.type + ' — ' + r.file + ': ' + r.detail)))));
  }
  async function show(id) {
    const ticket = ++request;
    mode = 'view'; formDirty = false; selected = id && byId(id) ? id : null; markSelected(); say('');
    side.textContent = '';
    if (!selected) { side.append(el('p', {}, 'Escolha um veículo na lista ou crie um novo.')); return; }
    let info;
    try { info = await edApi('vehicle?id=' + encodeURIComponent(selected)); }
    catch (e) { say(e.message, true); return; }
    if (ticket !== request) return;
    renderDetails(info);
  }
  function renderDetails(info) {
    const v = byId(info.id), r = info.resolved || {}, game = r.gameplay || {}, own = info.source === 'definition';
    const fields = {
      displayName: input('Nome', { type: 'text', maxlength: 80 }, r.displayName),
      manufacturer: input('Fabricante', { type: 'text', maxlength: 80 }, r.manufacturer),
      description: input('Descrição', { rows: 3, maxlength: 2000 }, r.description),
      vehicleType: select('Carroceria do veículo', Object.entries(VR_TYPES), r.vehicleType || 'other'),
      serviceRole: select('Função do veículo', Object.entries(VR_SERVICE_ROLES), r.serviceRole || 'civilian'),
      status: select('Publicação', [['draft', 'Rascunho'], ['ready', 'Pronto']], r.status || 'draft'),
      enabled: el('input', { type: 'checkbox', 'aria-label': 'Ativo no jogo' }),
      traffic: el('input', { type: 'checkbox', 'aria-label': 'Circula no trânsito' }),
      weight: input('Peso no trânsito', { type: 'number', min: 0, max: 100, step: 1 }, game.trafficWeight === undefined ? '' : String(game.trafficWeight))
    };
    /* perfil de trânsito: onde e quando (data/vehicle-traffic.json, comando vehicle.traffic) */
    const profile = info.trafficProfile || {}, regions = profile.regions || {}, hours = profile.hours || [];
    const number = (label, max, value) => input(label, { type: 'number', min: 0, max, step: 'any' }, value === undefined ? '' : String(value));
    const where = { sp: number('Vezes em São Paulo', 10, regions.sp), rj: number('Vezes no Rio', 10, regions.rj), rodovia: number('Vezes na Via Dutra', 10, regions.rodovia),
      from: number('Circula das (hora)', 24, hours[0]), to: number('Até (hora)', 24, hours[1]) };
    Object.assign(fields, where);
    const readProfile = () => {
      const picked = {}, out = {};
      for (const k of ['sp', 'rj', 'rodovia']) if (where[k].value !== '') picked[k] = Number(where[k].value);
      if (Object.keys(picked).length) out.regions = picked;
      if (where.from.value !== '' || where.to.value !== '') out.hours = [where.from, where.to].map(c => c.value === '' ? null : Number(c.value));
      return Object.keys(out).length ? out : null;
    };
    fields.enabled.checked = r.enabled !== false; fields.traffic.checked = !!game.trafficEnabled;
    const initial = {};
    for (const [k, c] of Object.entries(fields)) initial[k] = c.type === 'checkbox' ? c.checked : c.value;
    const save = button('save', 'Salvar dados', () => {
      const patch = {}, unset = [], changed = k => (fields[k].type === 'checkbox' ? fields[k].checked : fields[k].value) !== initial[k];
      for (const k of ['displayName', 'manufacturer', 'description', 'status', 'vehicleType', 'serviceRole']) if (changed(k)) patch[k] = fields[k].value.trim();
      if (changed('enabled')) patch.enabled = fields.enabled.checked;
      if (changed('traffic')) patch.gameplay = { trafficEnabled: fields.traffic.checked };
      if (changed('weight')) {
        if (fields.weight.value === '') unset.push('gameplay.trafficWeight');
        else patch.gameplay = { ...patch.gameplay, trafficWeight: Number(fields.weight.value) };
      }
      write(async () => {
        const traffic = Object.keys(where).some(changed) && { id: info.id, expectedRevision: info.trafficRevision, profile: readProfile() };
        if (traffic) await command('vehicle.traffic', { ...traffic, dryRun: true });   // horário ou peso errado: nada é gravado
        if (Object.keys(patch).length || unset.length) await command('vehicle.update', { id: info.id, expectedRevision: info.revision, patch, unset });
        if (traffic) await command('vehicle.traffic', traffic);
      }, 'Salvo. Abra um novo Testar para ver no jogo.');
    }, { class: 'primary', disabled: true });
    const touched = () => { formDirty = Object.entries(fields).some(([k, c]) => (c.type === 'checkbox' ? c.checked : c.value) !== initial[k]); save.disabled = !formDirty; };
    for (const c of Object.values(fields)) { c.addEventListener('input', touched); c.addEventListener('change', touched); }

    const saved = () => !formDirty || (say('Salve ou descarte as alterações antes.', true), false);
    const hasModel = !!info.model, model = r.model && r.model.asset;
    side.append(el('h3', {}, name(v)), el('details', {}, el('summary', {}, 'Dados técnicos'),
      el('small', {}, info.id + (r.base ? ' · variante de ' + r.base : '') + (model && model !== info.id ? ' · modelo ' + model : ''))),
      el('div', { class: 'vr-row' },
        button('test', 'Testar', () => { if (saved()) edPlay(info.id); }, { disabled: !hasModel, title: 'Abre o jogo já dentro deste veículo' }),
        button('place', 'Colocar no mapa', () => { if (!saved()) return; dialog.close(); edStartPlacing({ model: info.id, __key: 'm:' + info.id }); }, { disabled: !hasModel }),
        button('inspect', 'Abrir no Studio', () => {
          if (!canLeave()) return;
          if (formDirty) show(selected);
          const scroll = grid.scrollTop;
          openVehicleInspector(info.id, (back, id) => {
            if (!back) { if (dialog.open) dialog.close(); return; }
            refresh().then(() => {
              grid.scrollTop = scroll;
              return show(id);
            }).catch(error => say(error.message, true));
          });
        }, { disabled: !hasModel }),
        info.imported ? button('reimport', 'Reimportar', () => { if (!saved()) return; dialog.close(); openVehicleImport(info); }) : '',
        button('duplicate', 'Duplicar', () => { if (canLeave()) showDuplicate(info); }),
        button('variant', 'Criar variante', () => { if (canLeave()) showCreate(info.id); })),
      labeled('Nome', fields.displayName), labeled('Fabricante', fields.manufacturer), labeled('Descrição', fields.description),
      labeled('Carroceria', fields.vehicleType), labeled('Função', fields.serviceRole),
      labeled('Publicação', fields.status),
      el('label', { class: 'vr-check' }, fields.enabled, 'Ativo no jogo'),
      el('label', { class: 'vr-check' }, fields.traffic, 'Circula no trânsito'),
      labeled('Peso no trânsito (vazio = padrão)', fields.weight),
      el('small', {}, 'Veículo novo só circula marcado e com publicação "Pronto".'),
      el('h4', {}, 'Onde e quando aparece no trânsito'),
      el('small', {}, 'Multiplica o peso em cada região: vazio = normal, 2 = o dobro, 0 = não aparece. Não coloca no trânsito quem não circula.'),
      labeled('São Paulo (vezes)', where.sp), labeled('Rio de Janeiro (vezes)', where.rj), labeled('Via Dutra (vezes)', where.rodovia),
      labeled('Das (hora do jogo, vazio = o dia todo)', where.from), labeled('Até (hora)', where.to),
      save);
    if (own) {
      const newId = input('Novo ID', { type: 'text', maxlength: 64 }, info.id);
      side.append(labeled('ID', el('span', { class: 'vr-row' }, newId, button('rename', 'Trocar ID', () => {
        const to = newId.value.trim();
        if (!saved() || to === info.id) return;
        if (inOpenMap(info.id)) return;
        write(async () => (await command('vehicle.rename', { id: info.id, newId: to, expectedRevision: info.revision })).id, 'ID alterado.');
      }))));
    }
    const whole = own || info.imported;                                   // some da biblioteca (importado leva o modelo para a lixeira)
    if (info.definition || info.imported) side.append(button('remove', whole ? 'Remover veículo' : 'Remover ajustes (volta ao original)', () => remove(info, whole), { class: 'danger' }));
    else side.append(el('small', {}, 'Modelo original: não pode ser removido. Para tirar do jogo, desmarque "Ativo no jogo".'));
    if (info.issues.length) side.append(el('div', { class: 'vr-refs' }, el('h4', {}, 'Avisos'), el('ul', {}, info.issues.map(i => el('li', {}, (i.path ? i.path + ': ' : '') + i.message)))));
  }
  /* o mapa aberto pode usar o veículo sem ainda estar salvo em disco (o core só enxerga o arquivo) */
  function inOpenMap(id) {
    const used = ED.map.vehicles.filter(d => d.model === id).length;
    if (used) say('Em uso no mapa aberto (' + used + ' gerador(es) de carro). Apague ou troque o modelo deles antes.', true);
    return !!used;
  }
  async function remove(info, own) {
    if (formDirty && !confirm('Descartar as alterações não salvas?')) return;
    if (own && inOpenMap(info.id)) return;
    formDirty = false;
    try { await command('vehicle.remove', { id: info.id, expectedRevision: info.revision, dryRun: true }); }
    catch (e) { say(e.data?.code === 'referenced' ? 'Remoção bloqueada: o veículo está em uso.' : e.message, true); if (e.data?.references) showReferences(e.data.references); return; }
    if (!confirm((own ? 'Remover o veículo "' : 'Remover os ajustes de "') + info.id + '"? ' + (info.imported ? 'A definição e o modelo vão' : 'O arquivo vai') + ' para a lixeira (dá para desfazer).')) return;
    await write(async () => { await command('vehicle.remove', { id: info.id, expectedRevision: info.revision, confirm: true }); if (info.imported) forgetVehicleType(info.id); return own ? null : info.id; }, 'Removido (está na lixeira).');
  }

  /* formulário de criação: ID sugerido a partir do nome até a pessoa editar o ID */
  function newForm(title, defaultName, extra, submitLabel, submit) {
    ++request; mode = 'form'; formDirty = false; say('');
    side.textContent = '';
    const displayName = input('Nome do novo veículo', { type: 'text', maxlength: 80 }, defaultName);
    const id = input('ID do novo veículo', { type: 'text', maxlength: 64 }, defaultName ? freeId(slug(defaultName)) : '');
    let typed = false;
    displayName.addEventListener('input', () => { formDirty = true; if (!typed) id.value = displayName.value.trim() ? freeId(slug(displayName.value)) : ''; });
    id.addEventListener('input', () => { formDirty = true; typed = true; });
    side.append(el('h3', {}, title), labeled('Nome', displayName), labeled('ID (a-z, 0-9, _ e -)', id), ...extra,
      el('div', { class: 'vr-row' },
        button('submit', submitLabel, () => {
          if (!displayName.value.trim() || !id.value.trim()) return say('Preencha nome e ID.', true);
          write(async () => (await submit(id.value.trim(), displayName.value.trim())).id, 'Criado como rascunho.');
        }, { class: 'primary' }),
        button('cancel', 'Cancelar', () => { if (canLeave()) show(selected); })));
    displayName.focus();
  }
  function showCreate(baseId) {
    const usable = vehicles.filter(v => v.asset && !v.error);
    if (!usable.length) return say('Nenhum modelo de veículo disponível (a pasta assets/ está presente?).', true);
    const base = select('Veículo base', usable.map(v => [v.id, name(v)]), usable.some(v => v.id === (baseId || selected)) ? baseId || selected : usable[0].id);
    const template = select('Modelo de partida', Object.entries(VR_TEMPLATES).map(([k, [t]]) => [k, t]), 'inherit');
    const sync = () => { const bike = byId(base.value)?.vehicleType === 'motorcycle'; template.disabled = bike; if (bike) template.value = 'inherit'; };
    base.addEventListener('change', sync); sync();
    newForm('Novo veículo', '', [labeled('Veículo base (herda dele)', base), labeled('Modelo de partida', template)], 'Criar', (id, displayName) => {
      const drive = VR_TEMPLATES[template.value][1];
      return command('vehicle.create', { definition: { id, base: base.value, displayName, ...(drive && { handling: { drive } }) } });
    });
  }
  function showDuplicate(info) {
    newForm('Duplicar ' + info.id, ((info.resolved?.displayName || info.id) + ' (cópia)').slice(0, 80), [el('small', {}, 'Cópia independente das diferenças; o original não muda.')], 'Duplicar',
      (newId, displayName) => command('vehicle.clone', { id: info.id, newId, displayName, expectedRevision: info.revision }));
  }

  say('Carregando…');
  refresh().then(() => show(initialId)).catch(e => say(e.message, true));
}
document.getElementById('edVehicleInspect')?.addEventListener('click', () => openVehicleRegistry());
