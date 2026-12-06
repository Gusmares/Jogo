/* NEON COAST — catálogo e acerto rápido da pista de testes. */
'use strict';
if (!window.NEON_EDITOR && TestTrack.active) (() => {
  const groups = { newModels: 'Novos modelos de veículos', street: 'Carros de rua', sport: 'Esportivos', service: 'Serviço', truck: 'Caminhões',
    bus: 'Ônibus', van: 'Vans', pickup: 'Picapes', suv: 'SUVs', motorcycle: 'Motos', other: 'Outros' };
  const group = v => v.id.startsWith('gtav_') ? 'newModels' : ['service', 'sport'].includes(v.catalogClass) ? v.catalogClass :
    groups[v.vehicleType] ? v.vehicleType : v.vehicleType === 'automobile' ? 'street' : 'other';
  const values = [['maxSpeed', 'Velocidade máxima (km/h)', 'vmax', 3.6], ['mass', 'Massa (kg)', 'mass', 1],
    ['power', 'Potência (cv)', 'power', 1 / 735.49875], ['brakeDecel', 'Frenagem (m/s²)', 'brakeA', 1],
    ['maxForce', 'Força nas rodas (N)', 'fmax', 1], ['gripFront', 'Aderência dianteira', 'muF', 1]];
  const dialog = document.createElement('dialog');
  dialog.className = 'vehicle-test-yard';
  dialog.setAttribute('aria-label', 'Pátio de testes de veículos');
  dialog.innerHTML = '<header><h2>Pátio de testes</h2><button data-close>Voltar à pista</button></header>' +
    '<div class="yard-row"><select aria-label="Categoria"></select><select aria-label="Ficha de fábrica"><option value="">Todas as fichas</option><option value="found">Com referência</option><option value="pending">Pendentes</option></select><input type="search" aria-label="Buscar veículo" placeholder="Buscar veículo">' +
    '<select aria-label="Estação"></select><button data-course>Ir à estação</button></div>' +
    '<div class="yard-models"></div><div class="yard-row"><button data-prev>Anterior</button><small></small><button data-next>Próxima</button></div>' +
    '<h3>Acerto rápido</h3><p class="yard-reference"></p><div class="yard-fields"></div><button data-save>Salvar acerto</button><p role="status"></p>';
  document.body.append(dialog);
  const get = selector => dialog.querySelector(selector);
  const option = (id, label) => new Option(label, id);
  const category = get('[aria-label="Categoria"]'), course = get('[aria-label="Estação"]'), search = get('[type="search"]');
  const reference = get('[aria-label="Ficha de fábrica"]');
  category.append(option('', 'Todas as categorias'), ...Object.entries(groups).map(([id, label]) => option(id, label)));
  course.append(...TestTrack.STATIONS.map(s => option(s.id, s.name)));
  const save = get('[data-save]'), status = get('[role="status"]'), previews = [];
  let catalog, catalogRequest, car, revision, edits = {}, page = 0, busy = false, placement = 0;
  const draftKey = id => 'neon-test-yard:' + id;
  function readDraft(id) {
    try { return JSON.parse(sessionStorage.getItem(draftKey(id)) || 'null'); }
    catch { return null; }
  }
  function rememberDraft(id, draft) {
    try {
      if (draft) sessionStorage.setItem(draftKey(id), JSON.stringify(draft));
      else sessionStorage.removeItem(draftKey(id));
    } catch {}
  }
  function applyDraft(target, draft) {
    if (!draft?.edits || !target.physics || target.physics.bike) return;
    target.handlingOverrides = { ...target.handlingOverrides, ...draft.edits };
    CarPhysics.retune(target);
  }

  async function command(name, args = {}) {
    const response = await fetch('/__engine/vehicle-command', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: name, args })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw Error(data.error || 'Abra o pátio pela NEON ENGINE.');
    return data;
  }
  function loadCatalog() {
    if (catalog) return Promise.resolve();
    if (!catalogRequest) catalogRequest = command('vehicle.list').then(data => {
      catalog = data.vehicles.filter(v => v.asset && v.enabled !== false && !v.error)
        .sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
    }).finally(() => { catalogRequest = null; });
    return catalogRequest;
  }
  const inputs = values.map(([key, label, , scale]) => {
    const wrapper = document.createElement('label'), input = document.createElement('input');
    const param = CarPhysics.PARAMS.find(param => param.key === key);
    Object.assign(input, {type: 'number', step: 'any', min: param.min * scale, max: param.max * scale, required: true});
    wrapper.append(label, input); get('.yard-fields').append(wrapper);
    input.oninput = () => {
      if (!car || !input.checkValidity()) { sync(); return; }
      edits[key] = Number(input.value) / scale;
      car.handlingOverrides = { ...car.handlingOverrides, ...edits };
      CarPhysics.retune(car);
      rememberDraft(car.modelId, { revision, edits });
      status.textContent = 'Ajuste em uso no carro. Salve para gravar no projeto.';
      sync();
    };
    return input;
  });
  const hint = document.createElement('div');
  hint.className = 'vehicle-test-yard-hint';
  hint.textContent = 'F4 · Pátio e acerto';
  document.getElementById('hud').append(hint);
  function sync() {
    for (const input of inputs) input.disabled = busy || !car?.physics || car.physics.bike;
    save.disabled = busy || !Object.keys(edits).length || inputs.some(input => !input.checkValidity());
    get('[data-close]').disabled = busy;
  }
  async function run(task) {
    if (busy) return;
    busy = true; sync();
    try { await task(); } catch (error) { status.textContent = error.message; }
    finally { busy = false; sync(); }
  }
  async function select(next) {
    if (!next?.modelId) { car = null; return; }
    const info = await command('vehicle.inspect', { id: next.modelId });
    car = next; revision = info.revision;
    const draft = readDraft(car.modelId);
    edits = draft && draft.revision === revision ? draft.edits : {};
    if (Object.keys(edits).length) applyDraft(car, draft);
    const cfg = car.physics?.cfg || CarPhysics.configFor(car);
    const factory = cfg.factory;
    const number = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
    get('.yard-reference').textContent = factory ? [
      'Referência: ' + factory.version,
      factory.torque && (number(factory.torque) + ' N·m'),
      factory.gears && (factory.gears + ' marchas'),
      factory.zeroTo100 && ('0–100 de fábrica: ' + number(factory.zeroTo100) + ' s'),
      factory.fuelLPer100Km && ('Consumo de referência: ' + number(100 / factory.fuelLPer100Km) + ' km/L'),
      factory.cityKmpl && ('Cidade / estrada: ' + number(factory.cityKmpl) + ' / ' + number(factory.highwayKmpl) + ' km/L'),
      factory.rearDiscMm && ('Discos dianteiros/traseiros: ' + factory.frontDiscMm + '/' + factory.rearDiscMm + ' mm'),
      factory.frontDiscMm && factory.rearDrumMm && ('Disco dianteiro / tambor traseiro: ' + factory.frontDiscMm + '/' + factory.rearDrumMm + ' mm')
    ].filter(Boolean).join(' · ') : 'Ficha de fábrica pendente. O carro usa os valores de simulação do projeto.';
    values.forEach(([, , key, scale], i) => { inputs[i].value = Number.isFinite(cfg[key]) ? +(cfg[key] * scale).toFixed(2) : ''; });
    get('h3').textContent = 'Acerto rápido · ' + (info.resolved?.displayName || car.modelId);
    status.textContent = car.physics?.bike ? 'Moto disponível para dirigir. Acerto rápido disponível para automóveis.' : '';
  }
  async function park(entries) {
    const ticket = ++placement;
    for (const v of previews.splice(0)) if (v !== player.car && cars.includes(v)) removeCar(v);
    if (TestTrack.station_?.id !== 'patio') return;
    const outcomes = await Promise.allSettled(entries.map(async (entry, i) => {
      const type = await loadVehicleType(entry.id);
      if (ticket !== placement || TestTrack.station_?.id !== 'patio') return;
      const { x, z, h } = TestTrack.catalogBay(i), color = 0x456e89;
      const v = new Car(color, x, z, h, false, () => makeVehicleMesh(type, color));
      applyVehDims(v, type.man); v.parked = true; v.driverGone = true;
      previews.push(v);
    }));
    outcomes.forEach((result, i) => {
      if (result.status === 'rejected') console.warn('Pátio de testes: ' + entries[i].id, result.reason);
    });
  }
  function render() {
    if (!catalog) return;
    const query = search.value.trim().toLocaleLowerCase('pt-BR');
    const filtered = catalog.filter(v =>
      (!category.value || group(v) === category.value) &&
      (!reference.value || !!CarPhysics.factorySpec({ modelId: v.id, assetId: v.asset }) === (reference.value === 'found')) &&
      v.displayName.toLocaleLowerCase('pt-BR').includes(query));
    const pages = Math.max(1, Math.ceil(filtered.length / 6));
    page = Math.max(0, Math.min(page, pages - 1));
    const entries = filtered.slice(page * 6, page * 6 + 6);
    get('.yard-models').replaceChildren(...entries.map(entry => {
      const button = document.createElement('button'); button.textContent = entry.displayName;
      button.onclick = () => run(async () => {
        if (Object.keys(edits).length && !confirm('Trocar de veículo e descartar o acerto que ainda não foi salvo?')) return;
        if (car) rememberDraft(car.modelId, null);
        await select(await TestTrack.go(course.value, entry.id));
        park(entries);
      });
      return button;
    }));
    get('small').textContent = (page + 1) + ' / ' + pages + ' · ' + filtered.length + ' veículos';
    get('[data-prev]').disabled = !page; get('[data-next]').disabled = page >= pages - 1;
    park(entries);
  }
  get('[data-prev]').onclick = () => { page--; render(); };
  get('[data-next]').onclick = () => { page++; render(); };
  get('[data-close]').onclick = () => dialog.close();
  category.onchange = reference.onchange = search.oninput = () => { page = 0; render(); };
  get('[data-course]').onclick = () => run(async () => {
    const handling = car?.handlingOverrides;
    const next = await TestTrack.go(course.value, car?.modelId);
    if (next && handling) { next.handlingOverrides = handling; CarPhysics.retune(next); }
    car = next;
    render(); dialog.close();
  });
  save.onclick = () => run(async () => {
    const result = await command('vehicle.update', { id: car.modelId, patch: { handling: edits }, expectedRevision: revision });
    revision = result.revision; edits = {};
    rememberDraft(car.modelId, null);
    await reloadVehicleData();
    status.textContent = 'Acerto gravado no projeto.';
  });
  function open() {
    if (!started || paused || player.dead || player.trans || window.vehicleAccess?.active) return;
    closeSelectionWheel(false); closeVehicleCabinPanel();
    paused = true; Object.keys(keys).forEach(key => { keys[key] = false; });
    if (document.pointerLockElement) document.exitPointerLock();
    course.value = TestTrack.station_?.id || 'patio';
    dialog.showModal();
    run(async () => {
      await loadCatalog();
      const target = player.car || TestTrack.car;
      if (target !== car) await select(target);
      render();
    });
  }
  addEventListener('vehicle-test-station', () => {
    const active = TestTrack.car;
    const draft = active?.modelId && readDraft(active.modelId);
    if (draft) command('vehicle.inspect', { id: active.modelId }).then(info => {
      if (TestTrack.car === active && info.revision === draft.revision) applyDraft(active, draft);
    }).catch(() => {});
    if (TestTrack.station_?.id === 'patio') loadCatalog().then(render).catch(() => {});
    else park([]);
  });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => startGame());
  addEventListener('keydown', event => {
    if (event.code !== 'F4' && !(dialog.open && event.code === 'Escape')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.repeat) return;
    if (dialog.open) { if (!busy) dialog.close(); } else open();
  }, true);
})();
