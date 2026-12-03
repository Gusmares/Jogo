/* NEON ENGINE — Vehicle Studio: barra (salvar, desfazer, testar, Básico/Avançado), árvore, visor, inspetor e console.
   Toda gravação é o comando vehicle.model-data (um passo no histórico de veículos, o mesmo da biblioteca e da CLI). */
'use strict';

const VS_MODE_KEY = 'neon.vehicleStudio.mode';

function openVehicleStudio(initialId, fromLibrary) {
  if (document.querySelector('.vi-dialog')) return;
  let modelId = '', type = null, draft = null, info = null, busy = false, selected = 'root', doorOpen = false, steerPreview = 0;
  let gizmoMode = 'translate', request = 0, importRequest = 0, history = { undo: [], redo: [] }, contact = [];
  let advanced = localStorage.getItem(VS_MODE_KEY) !== 'basic';
  let returningToLibrary = false;
  let picking = null, lastMaterial = -1, showCollision = false;             // oficina
  let target = '', tuned = null, tab = 'chassis';                             // dirigibilidade: modelo ou variante
  const groups = new Map();                                                 // grupos da árvore abertos/fechados
  const written = new Set(), partsCache = new Map();      // ids gravados nesta janela (o desfazer salvo só mexe neles)
  const diagnostics = createVehicleDiagnostics({
    refresh() {                                              // só árvore e inspetor: a resposta pode chegar a qualquer hora
      if (!dialog.open || !draft || draft.dragging()) return;
      const scroll = [tree.scrollTop, panel.scrollTop];
      vsRenderTree(tree, context());
      vsFilterTree(tree, search.value);
      if (selected === 'diagnostics') vsRenderInspector(panel, context());
      [tree.scrollTop, panel.scrollTop] = scroll;
    },
    log: (text, level) => log(text, level),
    apply: (id, plan) => writing(async () => {
      const result = await command('vehicle.fix', { id, fix: plan.fix, expectedRevision: plan.revision, confirm: true });
      written.add(result.target);
      log('Correção aplicada: ' + result.label + '. "Desfazer" volta atrás.', 'ok');
      warnVariants(result.variants);
    }),
    open: id => { if (!models.some(model => model.id === id) || !canLeave()) return false; picker.value = id; load(true); return true; }
  });
  const testlab = createVehicleTestLab({
    refresh() {                                              // como no diagnóstico: só o inspetor
      if (!dialog.open || !draft || draft.dragging() || selected !== 'testlab') return;
      const scroll = panel.scrollTop;
      vsRenderInspector(panel, context());
      panel.scrollTop = scroll;
    },
    log: (text, level) => log(text, level),
    vehicle: () => tuned?.id || modelId,
    drive(station) {
      if (busy) return;
      if (draft?.dirty() && !liveBox.checked) log('O teste usa o que está salvo: há alterações não salvas.', 'warn');
      edPlay(tuned?.id || modelId, station);
    }
  });
  const partsPanel = createVehicleParts({
    refresh() {                                              // como no diagnóstico: só o inspetor
      if (!dialog.open || !draft || draft.dragging() || !['parts', 'appearance', 'variant'].includes(selected)) return;
      const scroll = panel.scrollTop;
      vsRenderInspector(panel, context());
      panel.scrollTop = scroll;
    }
  });
  const asVariant = ED.models.find(model => model.id === initialId && model.variant);
  if (asVariant) target = asVariant.id;
  initialId = asVariant?.asset || VehicleDefs.asset(initialId);                          // o Studio ajusta modelos
  const models = ED.models.filter(model => !model.variant && ['car', 'bike', 'bus'].includes(model.kind))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  const button = (label, onclick, attrs) => el('button', { type: 'button', onclick, ...attrs }, label);
  const picker = el('select', { 'aria-label': 'Modelo de veículo' }, models.map(model => el('option', { value: model.id }, model.name)));
  if (models.some(model => model.id === initialId)) picker.value = initialId;
  const saveButton = button('Salvar', () => save(), { class: 'primary', title: 'Ctrl+S', 'data-act': 'save' });
  const undoButton = button('Desfazer', () => step('undo'), { 'data-act': 'undo' });
  const redoButton = button('Refazer', () => step('redo'), { 'data-act': 'redo' });
  const testButton = button('Testar veículo', () => {
    if (busy) return;
    if (draft?.dirty() && !liveBox.checked) log('O teste usa o que está salvo: há alterações não salvas.', 'warn');
    edPlay(tuned?.id || modelId);
  }, { 'data-act': 'test' });
  const liveBox = el('input', { type: 'checkbox', 'aria-label': 'Ao vivo' });
  const liveLabel = el('label', { class: 'vs-live', title: 'Manda a dirigibilidade para a janela de teste aberta, sem salvar' }, liveBox, ' Ao vivo');
  const modeButtons = [['basic', 'Básico'], ['advanced', 'Avançado']].map(([mode, label]) => button(label, () => {
    advanced = mode === 'advanced';
    localStorage.setItem(VS_MODE_KEY, mode);
    refresh();
  }, { 'data-mode-ui': mode }));
  const closeButton = button('Fechar', () => { if (canLeave()) dialog.close(); }, { 'data-act': 'close' });
  const libraryButton = button('Voltar à biblioteca', () => {
    if (!canLeave()) return;
    returningToLibrary = true;
    dialog.close();
  }, { 'data-act': 'back-to-library', class: 'vs-back' });
  const appearance = el('select', { 'aria-label': 'Pintura da família' });
  const appearanceLabel = el('label', { class: 'vi-appearance', hidden: true }, 'Pintura da família ', appearance);
  const cargo = el('select', { 'aria-label': 'Logo do baú' });
  const cargoLabel = el('label', { hidden: true }, 'Logo do baú ', cargo);
  const status = el('p', { class: 'vi-status', role: 'status' });
  const metrics = el('small', { class: 'vs-metrics' });
  const consoleList = el('ul', { class: 'vs-log', 'aria-label': 'Console' });
  const tree = el('nav', { class: 'vs-tree', 'aria-label': 'Hierarquia do veículo' });
  const search = el('input', { type: 'search', 'aria-label': 'Buscar na árvore', placeholder: 'Buscar peça, material, âncora…', autocomplete: 'off' });
  search.addEventListener('input', () => {                                  // só a árvore muda
    if (!draft) return;
    vsRenderTree(tree, context());
    vsFilterTree(tree, search.value);
  });
  const readout = el('output', { class: 'vs-readout', hidden: true });
  const panel = el('aside', { class: 'vs-panel', 'aria-label': 'Inspetor' });
  const importPicker = el('select', { 'aria-label': 'Peça da importação' });
  const mirror = el('input', { type: 'checkbox', 'aria-label': 'Espelhar na roda oposta' });
  const gizmoButtons = [['translate', 'Mover', 'W'], ['rotate', 'Girar', 'E'], ['scale', 'Escalar', 'R']].map(([mode, label, key]) =>
    button(label, () => { gizmoMode = mode; attachGizmo(); }, { 'data-mode': mode, title: key }));
  const lod = el('select', { 'aria-label': 'Nível de detalhe' },
    el('option', { value: '0' }, 'Detalhado'), el('option', { value: '1' }, 'Médio'), el('option', { value: '2' }, 'Distante'));
  const dialog = el('dialog', { class: 'vi-dialog', 'aria-labelledby': 'viTitle' },
    el('header', {}, libraryButton, el('h2', { id: 'viTitle' }, 'Vehicle Studio'), closeButton),
    el('div', { class: 'vs-bar', role: 'toolbar', 'aria-label': 'Ações do veículo' },
      picker, saveButton, undoButton, redoButton, testButton, liveLabel,
      el('span', { class: 'vs-modes' }, modeButtons)),
    el('div', { class: 'vs-row' }, appearanceLabel, cargoLabel,
      el('span', { class: 'vs-row' }, Object.keys(VS_VIEWS).map(label => button(label, () => view?.setView(label)))), lod,
      el('span', { class: 'vs-row' }, gizmoButtons), status));
  document.body.append(dialog);
  dialog.showModal();

  /* ---------- console ---------- */
  function log(text, level, action) {
    const line = el('li', { class: level || '' }, el('time', {}, new Date().toLocaleTimeString('pt-BR')), ' ', el('span', {}, text));
    if (action) line.append(' ', button(action.label, () => { line.querySelector('button').disabled = true; action.run(); }));
    consoleList.append(line);
    while (consoleList.children.length > 100) consoleList.firstChild.remove();
    consoleList.scrollTop = consoleList.scrollHeight;
  }

  let view = null;
  try {
    view = createVehicleViewport({
      onPick(hit) {
        if (busy || !draft) return;
        if (picking) {
          if (!hit) return log('Clique diretamente na superfície do veículo.', 'warn');
          const apply = picking;
          picking = null;
          draft.change(() => apply(hit.point));
          return refresh();
        }
        if (selected.startsWith('material:') && hit?.material >= 0) return select('material:' + hit.material);
        if (selected.startsWith('point:')) {
          if (!hit) return log('Clique diretamente na superfície do veículo.', 'warn');
          const slot = selected.slice(6);
          draft.change(() => { draft.state.mapping.parts[slot] = hit.point; });
          return refresh();
        }
        if (hit) { lastMaterial = hit.material; select(hit.key); }
      },
      onMeasure(text) { readout.textContent = text; readout.hidden = !text; },
      onDragStart() { draft?.begin(); },
      onDrag(mode, object, start) {
        if (!draft?.dragging()) return;
        draft.fromGizmo(selected, mode, object, start, mirror.checked);
        if (vsIsWheel(selected)) view.applyWheels(vehicleRepairManifest(type.sourceMan, draft.state.repair));
        view.refreshBox();
        if (selected.startsWith('anchor:')) view.setMarker(draft.state.anchors[selected.slice(7)].pos);
        vsRenderInspector(panel, context());
        updateBar();
      },
      onDragEnd() { if (draft?.end()) queueMicrotask(refresh); }                // o gizmo ainda está encerrando o gesto
    });
  } catch (error) {
    status.textContent = 'Não foi possível abrir o visor 3D: ' + error.message;
    dialog.append(el('p', {}, status.textContent));
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.querySelector('header .vs-bar').replaceChildren(closeButton);
    return;
  }
  const tools = vsWorkshopTools(view, {
    selected: () => draft ? selected : '',
    collision(on) { showCollision = on; refresh(); },
    error: text => log(text, 'warn')
  });
  view.element.append(tools.element, readout);
  const content = el('div', { class: 'vi-content' }, el('div', { class: 'vs-left' }, search, tree), view.element, panel);
  dialog.append(content,
    el('footer', {}, metrics, consoleList));

  /* ---------- estado -> tela ---------- */
  const context = () => ({
    diagnostics, testlab, parts: partsPanel, writeTuned, createVariant, reload: () => refresh(), tuned, tab, setTab(value) { tab = value; refresh(); }, setTarget, log: text => log(text),
    type, draft, view, selected, advanced, contact, modelId, busy, doorOpen, mirror, importPicker, select,
    groups, search: search.value.trim(), lastMaterial,
    change(mutate) { draft.change(mutate); refresh(); },
    pick(text, apply) { picking = apply; log(text); },                       // o próximo clique no visor entrega o ponto
    lookFromTop() { view.setView('Topo'); },
    error: text => log(text, 'error'),
    edit(key, mutate) {
      draft.change(() => { const edit = draft.current(key); mutate(edit); draft.store(key, edit, mirror.checked); });
      refresh();
    },
    resetPart(key) {
      draft.change(() => { draft.store(key, null, false); if (mirror.checked && vsIsWheel(key)) draft.mirror(key); });
      log('Peça restaurada. Salve para aplicar.');
      refresh();
    },
    toggleDoor() { doorOpen = !doorOpen; refresh(); },
    steerPreview, setSteerPreview(value) {                  // só o visor: redesenhar o painel soltaria o controle deslizante
      steerPreview = value;
      view.setSteerPreview(value);
      view.applyDraft(vehicleRepairManifest(type.sourceMan, draft.state.repair), draft.state.repair.parts, doorOpen);
      view.draw();
    },
    setCategory(value) { draft.change(() => { draft.state.mapping.category = value; }); refresh(); },
    clearPoint(slot) { draft.change(() => { delete draft.state.mapping.parts[slot]; }); refresh(); },
    setAxes(settings) { draft.change(() => { draft.state.drivetrain = settings; }); refresh(); }
  });
  function attachGizmo() {
    const key = selected, anchor = !!draft && key.startsWith('anchor:') && !!draft.state.anchors[key.slice(7)];
    const part = draft && (key === 'door' || vsIsWheel(key) || view.nodes.has(key) || anchor);
    const mode = view.attachGizmo(part ? key : '', gizmoMode, !!part && !busy && lod.value === '0');
    for (const item of gizmoButtons) {
      item.disabled = !part || ((key === 'door' || anchor) && item.dataset.mode !== 'translate');
      item.classList.toggle('active', item.dataset.mode === mode);
    }
  }
  function updateBar() {
    const dirty = !!draft?.dirty();
    saveButton.disabled = busy || !dirty;
    saveButton.textContent = dirty ? 'Salvar •' : 'Salvar';
    for (const [which, item, local] of [['undo', undoButton, !!draft?.canUndo()], ['redo', redoButton, !!draft?.canRedo()]]) {
      const top = history[which][history[which].length - 1];
      const stored = !!draft && !dirty && !!top && !/^vehicle\.(import|remove)$/.test(top.command) && (top.id === modelId || top.id === tuned?.id || written.has(top.id));      // criar/apagar o modelo: só na biblioteca
      item.disabled = busy || !(local || stored);
      item.title = (which === 'undo' ? 'Ctrl+Z' : 'Ctrl+Y') + (local ? ' · alteração não salva' : stored ? ' · gravado: ' + top.command + ' · ' + top.id : '');
    }
    testButton.disabled = busy || !type;
    picker.disabled = appearance.disabled = closeButton.disabled = busy;
    for (const item of modeButtons) item.classList.toggle('active', (item.dataset.modeUi === 'advanced') === advanced);
  }
  /* reaplica o rascunho no visor e redesenha árvore, inspetor e barra */
  function refresh() {
    if (!draft) { tree.replaceChildren(); panel.replaceChildren(); metrics.textContent = ''; return updateBar(); }
    view.display.material = selected.startsWith('material:') ? Number(selected.slice(9)) : -1;
    if (selected !== 'interaction') steerPreview = 0;
    view.setSteerPreview(steerPreview);
    view.applyDraft(vehicleRepairManifest(type.sourceMan, draft.state.repair), draft.state.repair.parts, doorOpen);
    const vehicle = view.vehicle();
    lod.options[1].disabled = !!vehicle.userData.repairedDoor;
    lod.options[2].disabled = !!vehicle.userData.repairedDoor || !vehicle.userData.farM;
    if (lod.options[lod.selectedIndex].disabled) lod.value = '0';
    view.setLod(Number(lod.value));
    view.select(/^(point|anchor|material):|^(root|drivetrain|collision|interaction|handling|audio|diagnostics|testlab|parts|appearance|variant)$/.test(selected) ? '' : selected);
    view.preview(['parts', 'appearance', 'variant'].includes(selected) ? tuned.type : null);     // como o jogo monta
    view.setMarker(selected.startsWith('point:') ? draft.state.mapping.parts[selected.slice(6)]
      : selected.startsWith('anchor:') ? draft.state.anchors[selected.slice(7)]?.pos : null);
    if (showCollision || selected === 'collision') {
      const { cr, hl } = vsCollider(type, draft.state.colliders);
      view.setCollision(carCircles({ x: 0, z: 0, h: 0, cr, hl }), cr);
    } else view.setCollision(null);
    view.setPhysics(selected === 'handling' ? vsHandlingOverlay(context()) : null);
    content.classList.toggle('vs-wide', ['handling', 'audio', 'diagnostics', 'testlab', 'parts', 'appearance', 'variant'].includes(selected));
    attachGizmo();
    tools.update();
    live.update();
    const scroll = [tree.scrollTop, panel.scrollTop];
    vsRenderTree(tree, context());
    vsFilterTree(tree, search.value);
    vsRenderInspector(panel, context());
    [tree.scrollTop, panel.scrollTop] = scroll;
    const names = { repair: 'peças', drivetrain: 'tração e direção', mapping: 'pontos', colliders: 'colisão', anchors: 'âncoras', handling: 'dirigibilidade', audio: 'som' };
    const { dims } = type.man, changed = draft.dirtyParts().map(k => names[k]);
    metrics.textContent = (models.find(model => model.id === modelId)?.name || modelId) + ' · ' + [dims.len, dims.width, dims.height].map(fmtNum).join(' × ') + ' m · ' + view.nodes.size
      + ' peças do modelo · ' + (changed.length ? 'a salvar: ' + changed.join(', ') : 'igual ao salvo');
    updateBar();
  }
  function select(key) {
    if (!draft || busy) return;
    if (key !== selected) { doorOpen = false; picking = null; if (selected === 'audio') sfxPreviewStop(); }
    if (key === 'testlab' && selected !== 'testlab') testlab.state.id = '';                // abrir o item relê as gravações
    lod.value = '0';                                         // edição sempre no nível detalhado
    selected = key;
    if (importPicker.value) { importPicker.value = ''; view.isolate(null); }
    refresh();
  }

  /* ---------- edição ao vivo: só memória da janela de teste, nada é gravado ---------- */
  const live = createLive();
  function createLive() {
    let timer = 0, queued = Promise.resolve(), sent = null, known = new Set(), report = '';
    const touched = new Set();                              // veículos que o teste recebeu desta janela do Studio
    const say = (text, level, key = text) => { if (key !== report) { report = key; log(text, level); } };
    const send = payload => {
      touched.add(payload.id);
      return queued = queued.then(() => edApi('vehicle-command', { command: 'vehicle.live-apply', args: payload }))
        .then(() => {}, error => say('Ao vivo: ' + error.message, 'error'));
    };
    /* manda o rascunho quando a dirigibilidade dele muda */
    function update() {
      if (!liveBox.checked || !draft || !tuned || busy) return;
      const payload = vsLivePayload(context()), text = JSON.stringify(payload);
      if (sent?.text === text) return;
      sent = { payload, text };
      send(payload);
    }
    /* acompanha as janelas de teste: reenvia a quem abriu depois e avisa o que foi aplicado */
    async function watch() {
      try {
        const status = await edApi('vehicle-command', { command: 'vehicle.live-status' });
        if (!liveBox.checked) return;
        const fresh = status.windows.some(w => !known.has(w.client));
        known = new Set(status.windows.map(w => w.client));
        if (!status.windows.length) say('Ao vivo: nenhuma janela de teste aberta. Use "Testar veículo".', 'warn');
        else if (fresh && sent) await send(sent.payload);
        else if (status.windows.every(w => w.applied >= status.seq)) {
          const count = status.windows.reduce((sum, w) => sum + w.cars, 0);
          say(count ? 'Ao vivo: aplicado em ' + count + ' carro(s) no teste. Nada foi salvo.'
            : 'Ao vivo: o teste está aberto, mas sem carro deste veículo (motos não aceitam).', count ? 'ok' : 'warn', status.seq + ':' + count);
        }
      } catch (error) { say('Ao vivo: ' + error.message, 'error'); }
      clearTimeout(timer);
      if (liveBox.checked) timer = setTimeout(watch, 800);
    }
    function stop() {
      clearTimeout(timer);
      sent = null;
      known = new Set();
      report = '';
    }
    liveBox.addEventListener('change', () => {
      stop();
      if (!liveBox.checked) return log('Ao vivo desligado.');
      update();
      timer = setTimeout(watch, 300);
    });
    return {
      update, stop,
      /* rascunho descartado: o teste volta ao que está salvo */
      discard() {
        if (!draft?.dirty() || !tuned || !touched.has(tuned.id)) return;
        sent = null;
        send(vsLivePayload({ draft: { state: draft.savedState() }, tuned }));
      }
    };
  }

  /* ---------- carga ---------- */
  function meshFloor(geometry) {
    const positions = geometry.getAttribute('position'), indices = geometry.getIndex();
    let minY = Infinity;
    for (let i = 0; i < (indices ? indices.count : positions.count); i++) minY = Math.min(minY, positions.getY(indices ? indices.getX(i) : i));
    return minY;
  }
  async function loadHistory() {
    try { history = await edApi('vehicle-history'); } catch (error) { history = { undo: [], redo: [] }; }
  }
  async function load(keep) {
    const id = picker.value, current = ++request;
    const stale = () => !dialog.open || current !== request;
    view.clear();
    type = draft = info = tuned = null;
    importRequest++;
    partsPanel.reset();
    importPicker.replaceChildren();
    cargoLabel.hidden = appearanceLabel.hidden = true;
    doorOpen = false;
    picking = null;
    if (!keep) { selected = 'root'; mirror.checked = false; lod.value = '0'; }
    modelId = id;
    refresh();
    if (!id) { status.textContent = 'Nenhum veículo disponível no catálogo.'; return; }
    status.textContent = 'Carregando modelo…';
    try {
      await reloadVehicleData();                                  // o disco pode ter mudado (CLI, biblioteca, desfazer)
      const [loaded, inspected] = await Promise.all([loadVehicleType(id), edApi('vehicle?id=' + encodeURIComponent(id))]);
      let mapping = null;
      try { mapping = (await edApi('vehicle-mapping?id=' + encodeURIComponent(id))).data; }
      catch (error) { log('Mapeamento salvo inválido, começando vazio: ' + error.message, 'error'); }
      await loadHistory();
      const targets = [[id, 'Modelo (vale para as variantes sem ajuste próprio)'],
        ...ED.models.filter(model => model.variant && model.asset === id).map(model => [model.id, 'Variante: ' + model.name])];
      if (!targets.some(([value]) => value === target)) target = id;
      const own = target === id, targetInfo = own ? inspected : await edApi('vehicle?id=' + encodeURIComponent(target));
      const base = targetInfo.definition?.base;
      const baseResolved = base ? (await edApi('vehicle?id=' + encodeURIComponent(base))).resolved || {} : {};
      const inherited = baseResolved.handling || {};
      const targetType = own ? null : await loadVehicleType(target);
      if (stale()) return;
      type = loaded;
      info = inspected;
      tuned = { id: target, model: own, info: targetInfo, man: targetType?.man || null, type: targetType || loaded, inherited, inheritedAudio: baseResolved.audio || {}, targets };
      /* a edição do modelo parte da roda original; peça e cor de roda aparecem nos itens "Peças" e "Aparência" */
      const swapped = type.man.partWheel || type.man.appearance?.wheels?.color;
      const stock = swapped ? { ...type, man: { ...type.man, wheels: type.sourceMan.wheels } } : type;
      const vehicle = makeVehicleMesh(stock, undefined, type.cargoLiveries?.[0]?.id);
      if (vehicle.userData.cargo) {
        cargo.replaceChildren(...type.cargoLiveries.map(livery => el('option', { value: livery.id }, livery.label)));
        cargo.value = vehicle.userData.cargo.id;
        cargoLabel.hidden = false;
      }
      const imported = type.man.workshopParts || [];
      importPicker.replaceChildren(el('option', { value: '' }, 'Veículo completo'),
        ...imported.map(record => el('option', { value: record.id }, record.name + (record.included ? '' : ' · fora da montagem'))));
      const family = vehicleAppearanceFamily(id);
      if (family) {
        appearance.replaceChildren(...family[1].flatMap(member => {
          const model = models.find(item => item.id === member);
          return model ? [el('option', { value: member }, model.name.split(' · ').at(-1))] : [];
        }));
        appearance.value = id;
        appearanceLabel.hidden = appearance.options.length < 2;
      }
      view.setVehicle(vehicle, type);
      const floors = new Map();
      contact = vehicle.userData.wheels.map((wheel, index) => {
        const { set } = stock.man.wheels[index];
        if (!floors.has(set)) floors.set(set, meshFloor(type.geo['wheel' + set]));
        return floors.get(set) * wheel.tune.scale.y + wheel.radius;
      });
      draft = createVehicleDraft(modelId, type, info, mapping, view.nodeInfo, tuned);
      diagnostics.load(tuned.id);
      status.textContent = '';
      if (!keep) {
        const bad = contact.map((gap, i) => Math.abs(gap) > .04 ? 'roda ' + (i + 1) + ' (' + fmtNum(gap * 100) + ' cm)' : null).filter(Boolean);
        log('Aberto ' + id + '.' + (bad.length ? ' Diferença no contato: ' + bad.join(', ') + '.' : ''), bad.length ? 'warn' : '');
        if (draft.fromDefinition.length || draft.axesFromDefinition) log('Há ajustes na definição deste veículo: o Studio mostra o valor que o jogo usa e grava por cima.', 'warn');
      }
      refresh();
      Promise.all(type.mats.map(material => vehicleTextureReady.get(material.map))).then(() => { if (!stale()) view.draw(); });
      loadNodes(id, current);
    } catch (error) {
      if (stale()) return;
      view.clear();
      type = draft = null;
      status.textContent = 'Falha ao carregar ' + id + ': ' + error.message;
      log(status.textContent, 'error');
      refresh();
    }
  }
  async function loadNodes(id, current) {
    try {
      if (!partsCache.has(id)) {
        const result = await edApi('vehicle-parts?id=' + encodeURIComponent(id));
        if (result.ok === false) throw Error(result.error);
        partsCache.set(id, result.parts.parts);
      }
      if (!dialog.open || current !== request || !draft) return;
      view.buildNodes(type, partsCache.get(id));
      refresh();
    } catch (error) {
      if (dialog.open && current === request) log('Peças separadas indisponíveis: ' + error.message, 'warn');
    }
  }

  /* ---------- gravação e histórico ---------- */
  const command = (name, args) => edApi('vehicle-command', { command: name, args: args || {} });
  /* grava, atualiza o cache do jogo e recarrega do disco; uma operação por vez */
  async function writing(work) {
    if (busy) return;
    busy = true;
    updateBar();
    attachGizmo();
    let reload = false;
    /* continua ocupado até a recarga começar: um redesenho no meio mostraria os botões com o histórico antigo */
    try { await work(); reload = true; await edLoadModels(); }
    catch (error) { log('Falha: ' + error.message, 'error'); }
    finally { busy = false; }
    if (!reload) refresh();
    else if (dialog.open) await load(true);
  }
  function warnVariants(variants) {
    for (const variant of variants || []) {
      const fields = variant.fields || [], tuning = variant.tuning || [];
      const what = [...variant.wheels.map(i => 'roda ' + (Number(i) + 1)), variant.axes ? 'tração/direção' : null,
        ...fields.map(name => ({ colliders: 'colisão', anchors: 'âncoras', audio: 'som' })[name]), tuning.length ? 'dirigibilidade' : null].filter(Boolean).join(', ');
      log('A variante ' + variant.id + ' tem ajuste próprio (' + what + ') e continua com ele.', 'warn', { label: 'Usar o do modelo', run: () => writing(async () => {
        await command('vehicle.update', { id: variant.id, expectedRevision: variant.revision,
          unset: [...variant.wheels.map(i => 'wheels.' + i), ...(variant.axes ? ['handling.drive', 'handling.steer'] : []), ...tuning.map(k => 'handling.' + k), ...fields] });
        written.add(variant.id);
        log('Variante ' + variant.id + ' agora usa o ajuste do modelo.');
      }) });
    }
  }
  function save() {
    if (busy || !draft?.dirty()) return;
    const args = draft.payload(), variant = draft.variantUpdate();
    return writing(async () => {
      let changed = false, variants = [];
      if (args) {
        const result = await command('vehicle.model-data', args);
        written.add(modelId);
        ({ changed, variants } = result);
      }
      if (variant) {
        changed = (await command('vehicle.update', variant)).changed || changed;
        written.add(variant.id);
      }
      log(changed ? 'Salvo. Abra um novo Testar para aplicar.' : 'Nada mudou no disco.', 'ok');
      warnVariants(variants);
    });
  }
  /* primeiro as alterações não salvas; sem elas, o histórico gravado (só passos deste veículo) */
  function step(which) {
    if (busy || !draft || (which === 'undo' ? undoButton : redoButton).disabled) return;
    if (which === 'undo' ? draft.canUndo() : draft.canRedo()) {
      if (draft[which]()) refresh();
      return;
    }
    return writing(async () => {
      const result = await command('history.' + which);
      if (result.moved) { forgetVehicleType(result.id); partsCache.delete(result.id); }
      written.add(result.id);
      log((which === 'undo' ? 'Desfeito no disco: ' : 'Refeito no disco: ') + result.command + ' · ' + result.id, 'ok');
    });
  }
  function canLeave() {
    if (busy || (draft?.dirty() && !confirm('Descartar as alterações não salvas deste veículo?'))) return false;
    live.discard();
    return true;
  }
  /* peças e aparência do veículo escolhido em "Ajustando": um comando, um passo no histórico */
  function writeTuned(name, args, message) {
    if (busy || !tuned) return;
    if (draft.dirty()) { log('Salve ou desfaça as outras alterações antes de mudar peças ou aparência.', 'warn'); return refresh(); }
    const id = tuned.id, expectedRevision = tuned.info.revision;
    return writing(async () => {
      const result = await command(name, { ...args, id, expectedRevision });
      written.add(id);
      log(message, 'ok');
      const { before, after } = result.effects || {};
      if (after && (before.mass !== after.mass || before.radius !== after.radius))
        log([after.mass !== null ? 'Massa ' + vpKg(before.mass) + ' -> ' + vpKg(after.mass) : '',
          after.radius !== null ? 'raio da roda ' + vpNumber(before.radius) + ' -> ' + vpNumber(after.radius) + ' m' : ''].filter(Boolean).join('; ') + '.');
      for (const warning of result.warnings || []) log(warning.message, 'warn');
    });
  }
  /* variante do veículo escolhido: herda tudo dele; o Studio passa a ajustar a nova */
  function createVariant(name) {
    if (busy || !tuned) return;
    if (draft.dirty()) return log('Salve ou desfaça as outras alterações antes de criar a variante.', 'warn');
    const base = tuned.id;
    const stem = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 56) || 'variante';
    let id = stem, n = 2;
    while (ED.models.some(model => model.id === id)) id = stem + '_' + n++;
    return writing(async () => {
      await command('variant.create', { base, id, displayName: name });
      written.add(id);
      target = id;
      log('Variante criada: ' + name + ' (' + id + ').', 'ok');
    });
  }
  function setTarget(id) {
    if (!canLeave()) return refresh();
    target = id;
    load(true);
  }

  /* ---------- eventos ---------- */
  picker.addEventListener('change', () => { if (canLeave()) load(); else picker.value = modelId; });
  appearance.addEventListener('change', () => {
    if (!canLeave()) { appearance.value = modelId; return; }
    picker.value = appearance.value;
    load();
  });
  cargo.addEventListener('change', () => { if (view.vehicle() && setVehicleCargoLivery(view.vehicle(), cargo.value)) view.draw(); });
  lod.addEventListener('change', () => { if (draft) refresh(); });
  mirror.addEventListener('change', () => {
    if (!mirror.checked || !vsIsWheel(selected) || !draft.override(selected)) return;
    if (draft.opposite(selected) < 0) return log('Esta roda não tem par no outro lado.', 'warn');
    draft.change(() => draft.mirror(selected));
    refresh();
  });
  importPicker.addEventListener('change', async () => {
    const current = ++importRequest, part = type?.man.workshopParts?.find(record => record.id === importPicker.value);
    view.isolate(null);
    if (!part) return refresh();
    try {
      const geometry = await buildBinGeo(VEH_BASE + modelId + '/', part.mesh);
      if (!dialog.open || current !== importRequest) { geometry.dispose(); return; }
      view.isolate(geometry, type.mats);
      attachGizmo();
      const origin = part.parentName ? ' · nó pai: ' + part.parentName : '';
      panel.replaceChildren(el('h3', {}, 'Peça da importação'), el('p', { role: 'status' }, part.name + origin + ' · pivô ' + part.pivot.map(fmtNum).join(' / ') + ' m'));
    } catch (error) {
      if (dialog.open && current === importRequest) log('Falha ao carregar a peça: ' + error.message, 'error');
    }
  });
  dialog.addEventListener('vi-key', ({ detail: event }) => {   // repassado por edKeyDown (engine.js)
    const control = event.ctrlKey || event.metaKey;
    if (control && event.code === 'KeyS') { event.preventDefault(); save(); return; }
    if (control && (event.code === 'KeyZ' || event.code === 'KeyY')) {
      if (event.target.matches?.('input[type="text"], input[type="search"]')) return;     // desfazer do próprio campo
      event.preventDefault();
      step(event.code === 'KeyY' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    const mode = { KeyW: 'translate', KeyE: 'rotate', KeyR: 'scale' }[event.code];
    if (mode && !control && !/^(INPUT|SELECT)$/.test(event.target.tagName)) { gizmoMode = mode; attachGizmo(); }
  });
  dialog.addEventListener('cancel', event => {
    if (!canLeave()) event.preventDefault();
    else returningToLibrary = !!fromLibrary;
  });
  dialog.addEventListener('close', () => {
    liveBox.checked = false;
    live.stop();
    sfxPreviewStop();
    view.dispose();
    dialog.remove();
    const id = tuned?.id || modelId || asVariant?.id || initialId;
    if (fromLibrary) fromLibrary(returningToLibrary, id);
    else if (returningToLibrary) openVehicleRegistry(id);
  }, { once: true });
  if (asVariant) log('"' + asVariant.name + '" é uma variante: a Dirigibilidade é ajustada nela; o resto do Studio edita o modelo ' + initialId + '.', 'warn');
  load();
}
