/* NEON ENGINE — inspeção dos modelos de veículos usados no jogo. */
'use strict';

function openVehicleInspector(initialId) {
  if (document.querySelector('.vi-dialog')) return;
  let mapping = null, dirty = false, saving = false, modelId = '';
  let axesDirty = false, axesSaving = false, sourceModel = null;
  let repairDraft = null, repairDirty = false, repairSaving = false, inspectedType = null, doorOpen = false;
  let savedRepair = '', undoStack = [], redoStack = [], dragStart = null, gizmoUsed = false, gizmoMode = 'translate';
  const nodes = new Map();       // peças do modelo (nós do DFF): chave 'body:<início>' -> malha na prévia
  const models = ED.models.filter(model => ['car', 'bike', 'bus'].includes(model.kind))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const dialog = el('dialog', { class: 'vi-dialog', 'aria-labelledby': 'viTitle' });
  const closeButton = el('button', { type: 'button', onclick: () => { if (canLeave()) dialog.close(); } }, 'Fechar');
  const testVehicle = el('button', { type: 'button', disabled: true, onclick: () => {
    if (!saving && !axesSaving && !repairSaving) edPlay(modelId);
  } }, 'Testar veículo');
  const picker = el('select', { 'aria-label': 'Modelo de veículo' },
    models.map(model => el('option', { value: model.id }, model.name + ' · ' + model.id)));
  if (models.some(model => model.id === initialId)) picker.value = initialId;
  const canvas = el('canvas', { 'aria-label': 'Prévia 3D do veículo' });
  const viewport = el('div', { class: 'vi-viewport' }, canvas);
  const parts = el('div', { class: 'vi-parts' });
  const sourcePart = el('select', { 'aria-label': 'Peça da importação' });
  const sourceStatus = el('p', { role: 'status' });
  const sourceParts = el('section', { class: 'vi-mapping', hidden: true }, el('h3', {}, 'Peças da importação'),
    el('label', {}, 'Isolar no visor', sourcePart), sourceStatus);
  const status = el('p', { class: 'vi-status', role: 'status' });
  const details = el('p', { class: 'vi-details' });
  const appearance = el('select', { 'aria-label': 'Pintura da família' });
  const appearanceLabel = el('label', { class: 'vi-appearance', hidden: true }, 'Pintura da família ', appearance);
  const cargo = el('select', { 'aria-label': 'Logo do baú' });
  const cargoLabel = el('label', { hidden: true }, 'Logo do baú ', cargo);
  const repairPart = el('select', { 'aria-label': 'Peça para reparar', disabled: true, size: 9 });
  const repairFields = el('div', { class: 'vi-repair-fields' });
  const repairStatus = el('p', { role: 'status' });
  const nodeStatus = el('small', { class: 'vi-node-status' });
  const previewDoor = el('button', { type: 'button', disabled: true }, 'Abrir porta');
  const resetRepair = el('button', { type: 'button', disabled: true }, 'Restaurar peça');
  const saveRepair = el('button', { type: 'button', class: 'primary', disabled: true }, 'Salvar reparo');
  const undoButton = el('button', { type: 'button', disabled: true, title: 'Ctrl+Z', onclick: () => history(undoStack, redoStack) }, 'Desfazer');
  const redoButton = el('button', { type: 'button', disabled: true, title: 'Ctrl+Y', onclick: () => history(redoStack, undoStack) }, 'Refazer');
  const gizmoButtons = [['translate', 'Mover', 'W'], ['rotate', 'Girar', 'E'], ['scale', 'Escalar', 'R']].map(([mode, label, key]) =>
    el('button', { type: 'button', 'data-mode': mode, title: key, onclick: () => { gizmoMode = mode; attachGizmo(); } }, label));
  const mirror = el('input', { type: 'checkbox', 'aria-label': 'Espelhar na roda oposta' });
  const mirrorLabel = el('label', { class: 'vi-check', hidden: true }, mirror, ' Espelhar na roda oposta');
  const repairPanel = el('section', { class: 'vi-mapping' }, el('h3', {}, 'Peças e ajustes'),
    el('small', {}, 'Clique numa peça no visor ou na lista. W move, E gira, R escala.'),
    el('label', {}, 'Peça', repairPart), nodeStatus, el('div', { class: 'vi-views' }, gizmoButtons), mirrorLabel, repairFields, repairStatus,
    el('div', { class: 'vi-views' }, undoButton, redoButton, previewDoor, resetRepair, saveRepair));
  const category = el('select', { 'aria-label': 'Categoria do veículo', disabled: true },
    Object.entries({ car: 'Carro', bus: 'Ônibus', truck: 'Caminhão', van: 'Van', bike: 'Moto', other: 'Outro' })
      .map(([value, label]) => el('option', { value }, label)));
  const slot = el('select', { 'aria-label': 'Peça para marcar', disabled: true });
  const mappingStatus = el('p', { class: 'vi-details', role: 'status' });
  const removeMark = el('button', { type: 'button', disabled: true }, 'Limpar marcação');
  const saveMapping = el('button', { type: 'button', class: 'primary', disabled: true }, 'Salvar mapeamento');
  const mappingPanel = el('section', { class: 'vi-mapping' },
    el('h3', {}, 'Mapeamento do modelo'),
    el('label', {}, 'Categoria', category), el('label', {}, 'Peça', slot),
    el('small', {}, 'Escolha uma peça e clique no visor onde ela fica. Clique novamente para mudar o ponto.'),
    mappingStatus, el('div', { class: 'vi-views' }, removeMark, saveMapping));
  const axleSelect = (label, allLabel) => el('select', { 'aria-label': label, disabled: true },
    el('option', { value: 'front' }, 'Dianteiro'), el('option', { value: 'rear' }, 'Traseiro'),
    el('option', { value: 'all' }, allLabel));
  const drive = axleSelect('Eixo de tração', 'Integral');
  const steer = axleSelect('Eixo de esterço', 'Dianteiro e traseiro');
  const axesStatus = el('p', { role: 'status' });
  const wheelRoles = el('small', {});
  const saveAxes = el('button', { type: 'button', class: 'primary', disabled: true }, 'Salvar eixos');
  const resetAxes = el('button', { type: 'button', disabled: true }, 'Usar perfil original');
  const axesPanel = el('section', { class: 'vi-mapping' }, el('h3', {}, 'Tração e direção'),
    el('label', {}, 'Eixo que recebe torque', drive), el('label', {}, 'Eixo que esterça', steer),
    wheelRoles, axesStatus, el('div', { class: 'vi-views' }, saveAxes, resetAxes));
  const lod = el('select', { 'aria-label': 'Nível de detalhe' },
    el('option', { value: '0' }, 'Detalhado'), el('option', { value: '1' }, 'Médio'), el('option', { value: '2' }, 'Distante'));
  const directions = {
    Perspectiva: [1, .65, 1], Frente: [0, 0, 1], Lado: [1, 0, 0], Topo: [0, 1, .001]
  };
  let direction = directions.Perspectiva;
  let zoom = 1;
  const views = el('div', { class: 'vi-views' }, Object.entries(directions).map(([label, vector]) =>
    el('button', { type: 'button', onclick: () => { direction = vector; zoom = 1; draw(); } }, label)), lod,
    el('small', {}, 'Arraste para girar · role para aproximar'));
  dialog.append(el('header', {}, el('h2', { id: 'viTitle' }, 'Inspecionar veículo'), el('div', { class: 'vi-views' }, testVehicle, closeButton)),
    el('div', { class: 'vi-model' }, picker, appearanceLabel, cargoLabel, status), views,
    el('div', { class: 'vi-content' }, viewport, el('aside', {}, details, sourceParts, repairPanel, mappingPanel, axesPanel, parts)));
  document.body.append(dialog);
  dialog.showModal();

  let preview;
  try {
    preview = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch (error) {
    status.textContent = 'Não foi possível abrir o visor 3D: ' + error.message;
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    return;
  }
  preview.outputEncoding = renderer.outputEncoding;
  preview.setClearColor(0x1b232e);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, .05, 1000);
  const light = new THREE.DirectionalLight(0xffffff, .9);
  light.position.set(4, 6, 4);
  const grid = new THREE.GridHelper(20, 40, 0x8192a8, 0x405064);
  const axes = new THREE.AxesHelper(2);
  const pivotMarker = new THREE.AxesHelper(.35);
  pivotMarker.visible = false;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6c7787, 1), light, grid, axes, pivotMarker);
  const center = new THREE.Vector3();
  let distance = 6, vehicle, box, currentLoad = 0;
  let isolated = null, sourceRequest = 0;
  const ray = new THREE.Raycaster();
  const marker = new THREE.Mesh(new THREE.SphereGeometry(.065, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0xffb94c, depthTest: false }));
  marker.visible = false;
  marker.renderOrder = 10;
  scene.add(marker);

  const gizmo = new THREE.TransformControls(camera, canvas);   // criado antes dos ouvintes de órbita: recebe o clique primeiro
  gizmo.setSize(.75);
  scene.add(gizmo);
  gizmo.addEventListener('change', () => draw());
  gizmo.addEventListener('dragging-changed', event => (event.value ? startDrag() : endDrag()));
  gizmo.addEventListener('objectChange', () => applyDrag());

  function canLeave() {
    return !saving && !axesSaving && !repairSaving
      && (!(dirty || axesDirty || repairDirty) || confirm('Descartar as alterações não salvas deste veículo?'));
  }
  const round = value => Math.round(value * 1000) / 1000;
  const copy = value => JSON.parse(JSON.stringify(value));
  const degrees = euler => [euler.x, euler.y, euler.z].map(value => round(THREE.MathUtils.radToDeg(value)));
  const isWheel = key => /^\d+$/.test(key);
  /* ajuste atual de uma peça (o salvo no rascunho ou o neutro) */
  function currentEdit(key) {
    const source = inspectedType?.sourceMan;
    if (!source || !key) return null;
    if (isWheel(key)) {
      const wheel = source.wheels[key];
      return wheel && { rot: [0, 0, 0], width: 1, ...copy(repairDraft.wheels[key] || { pos: wheel.pos, r: wheel.r }) };
    }
    if (key === 'door') return source.door && copy(repairDraft.door || { pivot: source.door.pivot, offset: [0, 0, 0] });
    const node = nodes.get(key)?.userData.node;
    return node && copy(repairDraft.parts?.[key] || { name: node.name, mesh: node.mesh, start: node.start, count: node.count,
      verts: node.verts, pivot: node.pivot, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] });
  }
  function storeEdit(key, edit) {
    if (isWheel(key)) repairDraft.wheels[key] = edit;
    else if (key === 'door') repairDraft.door = edit;
    else {
      repairDraft.parts = repairDraft.parts || {};
      if (edit && [...edit.pos, ...edit.rot].every(value => value === 0) && edit.scale.every(value => value === 1)) edit = null;
      if (edit) repairDraft.parts[key] = edit;
      else delete repairDraft.parts[key];
      if (!Object.keys(repairDraft.parts).length) delete repairDraft.parts;
    }
    if (mirror.checked && isWheel(key)) mirrorWheel(key);
  }
  /* copia o ajuste de uma roda para a do outro lado, refletido no plano central do veículo */
  function mirrorWheel(key) {
    const { sourceMan } = inspectedType, centerX = sourceMan.centerX || 0;
    const other = vehicleOppositeWheel(sourceMan.wheels, Number(key), centerX);
    if (other < 0) { repairStatus.textContent = 'Esta roda não tem par no outro lado.'; return; }
    const edit = repairDraft.wheels[key];
    if (!edit) { delete repairDraft.wheels[other]; return; }
    const [x, y, z] = edit.pos, [rx, ry, rz] = edit.rot || [0, 0, 0];
    repairDraft.wheels[other] = { ...copy(edit), pos: [round(2 * centerX - x), y, z], rot: [rx, -ry || 0, -rz || 0] };
  }
  /* uma ação = um passo no histórico */
  function change(action) {
    const before = JSON.stringify(repairDraft);
    action();
    if (JSON.stringify(repairDraft) !== before) {
      undoStack.push(before);
      if (undoStack.length > 200) undoStack.shift();
      redoStack.length = 0;
      repairStatus.textContent = 'Prévia de reparo · alterações a salvar';
    }
    refreshRepair();
  }
  function history(from, to) {
    if (repairSaving || dragStart !== null || !from.length) return;
    to.push(JSON.stringify(repairDraft));
    repairDraft = JSON.parse(from.pop());
    repairStatus.textContent = JSON.stringify(repairDraft) === savedRepair ? 'Igual ao salvo.' : 'Prévia de reparo · alterações a salvar';
    refreshRepair();
  }
  function refreshRepair() {
    repairDirty = JSON.stringify(repairDraft) !== savedRepair;
    previewRepair();
    renderRepair();
  }
  function applyWheel(man, index) {
    const wheel = vehicle.userData.wheels[index], data = man.wheels[index], tune = vehicleWheelTune(data);
    wheel.pivot.position.fromArray(data.pos);
    wheel.radius = data.r;
    wheel.tune.rotation.copy(tune.rotation);
    wheel.tune.scale.copy(tune.scale);
  }
  function previewRepair() {
    if (!vehicle || !inspectedType) return;
    const man = vehicleRepairManifest(inspectedType.sourceMan, repairDraft);
    const { door, wheels } = vehicle.userData;
    for (const index of wheels.keys()) applyWheel(man, index);
    if (door) {
      const [x, y, z] = man.door.pivot, [dx, dy, dz] = man.door.offset || [0, 0, 0];
      door.hinge.position.set(x, y, z);
      door.mesh.position.set(dx - x, dy - y, dz - z);
      door.hinge.rotation.y = doorOpen ? door.sign * 1.05 : 0;
    }
    for (const [key, mesh] of nodes) {
      const { pivot } = mesh.userData.node, edit = repairDraft.parts?.[key];
      mesh.position.fromArray(pivot).add(new THREE.Vector3(...(edit?.pos || [0, 0, 0])));
      mesh.rotation.set(...(edit?.rot || [0, 0, 0]).map(THREE.MathUtils.degToRad));
      mesh.scale.set(...(edit?.scale || [1, 1, 1]));
    }
    vehicle.userData.repairedDoor = !!door && !!man.door.offset?.some(value => value !== 0);
    lod.value = '0';
    setVehLod(vehicle.userData, 0);
    refreshLodOptions();
    const selected = selectedObject();
    highlight(selected, !nodes.has(repairPart.value));
    attachGizmo();
  }
  function selectedObject() {
    const key = repairPart.value;
    if (!vehicle || !key) return null;
    if (key === 'door') return vehicle.userData.door?.hinge;
    return isWheel(key) ? vehicle.userData.wheels[key]?.pivot : nodes.get(key);
  }
  function attachGizmo() {
    const key = repairPart.value, wheel = isWheel(key) && vehicle?.userData.wheels[key];
    let target = null, mode = gizmoMode;
    if (vehicle && !isolated && !repairSaving && lod.value === '0') {
      if (key === 'door') { target = vehicle.userData.door?.mesh; mode = 'translate'; }
      else if (wheel) target = mode === 'translate' ? wheel.pivot : wheel.tune;
      else target = nodes.get(key) || null;
    }
    for (const button of gizmoButtons) {
      button.disabled = !key || (key === 'door' && button.dataset.mode !== 'translate');
      button.classList.toggle('active', !!key && button.dataset.mode === mode);
    }
    mirrorLabel.hidden = !isWheel(key);
    if (target) {
      gizmo.setMode(mode);
      gizmo.setSpace(mode === 'translate' ? 'world' : 'local');
      gizmo.attach(target);
    } else gizmo.detach();
    draw();
  }
  function startDrag() {
    dragStart = JSON.stringify(repairDraft);
    gizmoUsed = true;
    const key = repairPart.value;
    if (isWheel(key)) gizmo.userData.wheelStart = { scale: vehicle.userData.wheels[key].tune.scale.clone(), r: vehicle.userData.wheels[key].radius };
  }
  function applyDrag() {
    const key = repairPart.value, edit = currentEdit(key), object = gizmo.object;
    if (!edit || !object || dragStart === null) return;
    const limit = value => round(clamp(value, .05, 10));
    if (isWheel(key)) {
      if (gizmo.mode === 'translate') edit.pos = object.position.toArray().map(round);
      else if (gizmo.mode === 'rotate') edit.rot = degrees(object.rotation);
      else {
        // X = largura do pneu; Y ou Z = raio (o pneu continua redondo)
        const start = gizmo.userData.wheelStart, ry = object.scale.y / start.scale.y, rz = object.scale.z / start.scale.z;
        edit.width = limit(object.scale.x);
        edit.r = round(clamp(start.r * Math.abs(Math.abs(ry - 1) > Math.abs(rz - 1) ? ry : rz), .1, 3));
      }
    } else if (key === 'door') {
      edit.offset = object.position.toArray().map((value, i) => round(value + edit.pivot[i]));
    } else {
      const { pivot } = nodes.get(key).userData.node;
      edit.pos = object.position.toArray().map((value, i) => round(value - pivot[i]));
      edit.rot = degrees(object.rotation);
      edit.scale = object.scale.toArray().map(limit);
    }
    storeEdit(key, edit);
    if (isWheel(key)) {
      const man = vehicleRepairManifest(inspectedType.sourceMan, repairDraft);
      for (const index of vehicle.userData.wheels.keys()) applyWheel(man, index);
    }
    box?.update();
    renderRepair();
    draw();
  }
  function endDrag() {
    const before = dragStart;
    dragStart = null;
    if (before === null || before === JSON.stringify(repairDraft)) return;
    undoStack.push(before);
    redoStack.length = 0;
    repairStatus.textContent = 'Prévia de reparo · alterações a salvar';
    // o gizmo ainda está encerrando o gesto
    queueMicrotask(refreshRepair);
  }
  /* troca a carroceria única por uma malha por peça, cada uma girando em torno do próprio centro */
  function buildNodes(list) {
    for (const name of ['body', 'door']) {
      const source = inspectedType.rawGeo[name], door = vehicle.userData.door;
      const target = name === 'body' ? vehicle.userData.hiList[0] : door?.mesh;
      const entries = list.filter(part => part.mesh === name && part.verts === source?.attributes.position.count);
      if (!source || !target || !entries.length) continue;
      const owner = new Int16Array(source.attributes.position.count).fill(-1);
      entries.forEach((part, i) => owner.fill(i, part.start, part.start + part.count));
      const buckets = entries.map(() => new Map()), index = source.index.array;
      for (const group of source.groups) {
        for (let i = group.start; i < group.start + group.count; i += 3) {
          const i0 = owner[index[i]];
          if (i0 < 0) continue;
          let list3 = buckets[i0].get(group.materialIndex);
          if (!list3) buckets[i0].set(group.materialIndex, list3 = []);
          const { start } = entries[i0];
          list3.push(index[i] - start, index[i + 1] - start, index[i + 2] - start);
        }
      }
      const holder = new THREE.Group();
      holder.position.copy(target.position);
      entries.forEach((part, i) => {
        const geometry = new THREE.BufferGeometry(), all = [];
        for (const [attribute, size] of [['position', 3], ['normal', 3], ['uv', 2]]) {
          geometry.setAttribute(attribute, new THREE.BufferAttribute(
            source.attributes[attribute].array.slice(part.start * size, (part.start + part.count) * size), size));
        }
        for (const [material, triangles] of buckets[i]) {
          geometry.addGroup(all.length, triangles.length, material);
          for (const value of triangles) all.push(value);
        }
        if (!all.length) return;
        geometry.setIndex(all);
        geometry.computeBoundingBox();
        const pivot = geometry.boundingBox.getCenter(new THREE.Vector3()).toArray().map(round);
        geometry.translate(-pivot[0], -pivot[1], -pivot[2]);
        const mesh = new THREE.Mesh(geometry, target.material);
        const key = name + ':' + part.start;
        mesh.userData.node = { ...part, key, pivot: repairDraft.parts?.[key]?.pivot || pivot };
        if (repairDraft.parts?.[key]) {                       // mantém o pivô com que o ajuste foi salvo
          const saved = repairDraft.parts[key].pivot;
          geometry.translate(pivot[0] - saved[0], pivot[1] - saved[1], pivot[2] - saved[2]);
        }
        holder.add(mesh);
        nodes.set(key, mesh);
      });
      const parent = target.parent;
      parent.remove(target);
      parent.add(holder);
      vehicle.userData.hiList[vehicle.userData.hiList.indexOf(target)] = holder;
      holder.visible = target.visible;
      if (name === 'door') door.mesh = holder;
    }
  }
  function fillParts() {
    const wheels = inspectedType.sourceMan.wheels, centerX = inspectedType.sourceMan.centerX || 0;
    const side = wheel => (wheel.front ? 'dianteira' : 'traseira') + (wheel.pos[0] > centerX ? ' esquerda' : ' direita');
    const group = (label, options) => options.length ? [el('optgroup', { label }, options)] : [];
    const selected = repairPart.value;
    repairPart.replaceChildren(el('option', { value: '' }, 'Nenhuma peça'),
      ...group('Rodas e porta', [...wheels.map((wheel, index) => el('option', { value: index }, 'Roda ' + (index + 1) + ' · ' + side(wheel))),
        ...(vehicle.userData.door ? [el('option', { value: 'door' }, 'Porta do motorista')] : [])]),
      ...group('Peças do modelo', [...nodes.values()].map(mesh => {
        const node = mesh.userData.node;
        return el('option', { value: node.key }, node.name + (node.mesh === 'door' ? ' (porta)' : ''));
      })));
    repairPart.value = selected;
  }
  async function loadNodes(id, request) {
    nodeStatus.textContent = 'Lendo as peças do modelo…';
    try {
      const result = await edApi('vehicle-parts?id=' + encodeURIComponent(id));
      if (!dialog.open || request !== currentLoad || !vehicle) return;
      if (result.ok === false) throw Error(result.error);
      buildNodes(result.parts.parts);
      fillParts();
      nodeStatus.textContent = nodes.size + ' peças do modelo disponíveis.';
      if (repairPart.value || repairDraft.parts) previewRepair();
      else draw();
    } catch (error) {
      if (dialog.open && request === currentLoad) nodeStatus.textContent = 'Peças separadas indisponíveis: ' + error.message;
    }
  }
  function refreshLodOptions() {
    lod.options[1].disabled = !!vehicle.userData.repairedDoor;
    lod.options[2].disabled = !!vehicle.userData.repairedDoor || !vehicle.userData.farM;
  }
  function renderRepair() {
    const key = repairPart.value;
    const isDoor = key === 'door';
    const edit = currentEdit(key);
    repairFields.replaceChildren();
    repairPart.disabled = !inspectedType || repairSaving;
    previewDoor.disabled = !edit || !isDoor || repairSaving;
    previewDoor.textContent = doorOpen ? 'Fechar porta' : 'Abrir porta';
    resetRepair.disabled = !edit || repairSaving || !(isWheel(key) ? repairDraft.wheels[key] : isDoor ? repairDraft.door : repairDraft.parts?.[key]);
    saveRepair.disabled = !inspectedType || !repairDirty || repairSaving;
    undoButton.disabled = repairSaving || !undoStack.length;
    redoButton.disabled = repairSaving || !redoStack.length;
    if (!edit) return;
    function numeric(label, value, min, max, set) {
      const field = el('input', { type: 'number', value, min, max, step: .001, disabled: repairSaving });
      field.value = value;
      field.addEventListener('change', () => {
        if (!Number.isFinite(field.valueAsNumber) || field.valueAsNumber < min || field.valueAsNumber > max) {
          field.value = value;
          repairStatus.textContent = 'Use um valor entre ' + min + ' e ' + max + '.';
          return;
        }
        // o campo é recriado depois do passo
        change(() => { set(round(field.valueAsNumber)); storeEdit(key, edit); });
      });
      return el('label', {}, label, field);
    }
    function vector(title, values, min, max, set = (index, value) => { values[index] = value; }) {
      return el('div', { class: 'vi-repair-vector' }, ['X', 'Y', 'Z'].map((axis, index) =>
        numeric(title + ' ' + axis, values[index], min, max, value => set(index, value))));
    }
    if (isDoor) repairFields.append(vector('Pivô', edit.pivot, -30, 30), vector('Malha', edit.offset, -10, 10));
    else if (isWheel(key)) {
      repairFields.append(vector('Centro', edit.pos, -30, 30), vector('Rotação °', edit.rot, -360, 360),
        numeric('Raio físico (m)', edit.r, .1, 3, value => { edit.r = value; }),
        numeric('Largura (×)', edit.width, .05, 10, value => { edit.width = value; }));
    } else {
      const position = edit.pivot.map((value, index) => round(value + edit.pos[index]));
      repairFields.append(vector('Posição', position, -30, 30, (index, value) => { edit.pos[index] = round(value - edit.pivot[index]); }),
        vector('Rotação °', edit.rot, -360, 360), vector('Escala', edit.scale, .05, 10));
    }
  }
  function refreshAxes(reset = false) {
    const editable = sourceModel && sourceModel.kind !== 'bike' && vehicle?.userData.wheels.some(wheel => wheel.front)
      && vehicle.userData.wheels.some(wheel => !wheel.front);
    const settings = vehicleDrivetrains[modelId.toLowerCase()];
    drive.disabled = steer.disabled = !editable || axesSaving;
    saveAxes.disabled = !editable || axesSaving || !axesDirty;
    resetAxes.disabled = !editable || axesSaving || !settings;
    wheelRoles.textContent = '';
    if (!editable) return;
    if (reset) {
      const man = sourceModel;
      const cfg = CarPhysics.configFor({ modelId, kind: man.kind, dims: man.dims, len: man.dims.len,
        physicsCfg: man.physics, service: man.service, drivetrain: settings });
      drive.value = cfg.drive;
      steer.value = cfg.steerAxles;
    }
    const wheelList = predicate => vehicle.userData.wheels.map((wheel, index) => predicate(wheel) ? index + 1 : null).filter(Boolean).join(', ');
    const powered = wheelList(wheel => CarPhysics.drivenWheel({ drive: drive.value }, wheel.front));
    const turning = wheelList(wheel => CarPhysics.wheelSteer({ steerAxles: steer.value }, wheel.front, 1) !== 0);
    wheelRoles.textContent = 'Recebem torque: rodas ' + powered + ' · Esterçam: rodas ' + turning;
  }
  function refreshMapping() {
    const enabled = !!mapping && !saving;
    category.disabled = slot.disabled = !enabled;
    const point = mapping?.parts[slot.value];
    removeMark.disabled = !enabled || !point;
    saveMapping.disabled = !enabled || !dirty;
    marker.visible = !!point;
    if (point) marker.position.fromArray(point);
    mappingStatus.textContent = mapping
      ? (point ? 'Ponto XYZ ' + point.map(fmtNum).join(' / ') + ' m' : 'Peça sem marcação') + (dirty ? ' · Alterações a salvar' : '')
      : '';
    draw();
  }
  function fillSlots() {
    const keys = {
      'driver-door': 'Porta do motorista', 'front-door': 'Porta dianteira de passageiros',
      'rear-door': 'Porta traseira de passageiros', engine: 'Motor', windshield: 'Para-brisa'
    };
    for (let i = 1; i <= Math.max(8, vehicle.userData.wheels.length); i++) keys['wheel-' + i] = 'Roda ' + i;
    slot.replaceChildren(el('option', { value: '' }, 'Selecione uma peça'),
      ...Object.entries(keys).map(([value, label]) => el('option', { value }, label + (mapping.parts[value] ? ' · marcada' : ''))));
  }

  function draw() {
    if (!preview || !dialog.open) return;
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const offset = new THREE.Vector3(...direction).normalize().multiplyScalar(distance * zoom * Math.max(1, 1 / camera.aspect));
    camera.position.copy(center).add(offset);
    camera.lookAt(center);
    preview.setSize(width, height, false);
    preview.render(scene, camera);
  }
  const observation = new ResizeObserver(draw);
  observation.observe(viewport);
  let orbit = null, dragged = false;
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    gizmoUsed = !!(gizmo.object && gizmo.axis);
    if (gizmoUsed) return;
    dragged = false;
    const spherical = new THREE.Spherical().setFromVector3(new THREE.Vector3(...direction));
    orbit = { id: event.pointerId, x: event.clientX, y: event.clientY, spherical };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!orbit || event.pointerId !== orbit.id) return;
    const dx = event.clientX - orbit.x, dy = event.clientY - orbit.y;
    if (!dragged && Math.hypot(dx, dy) < 4) return;
    dragged = true;
    const angle = orbit.spherical;
    direction = new THREE.Vector3().setFromSphericalCoords(1, clamp(angle.phi - dy * .006, .02, Math.PI - .02), angle.theta - dx * .006).toArray();
    draw();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => { orbit = null; });
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    zoom = clamp(zoom * Math.exp(event.deltaY * .001), .3, 4);
    draw();
  }, { passive: false });

  function highlight(object, showPivot = false) {
    if (box) {
      scene.remove(box);
      box.geometry.dispose();
      box.material.dispose();
      box = null;
    }
    pivotMarker.visible = !!(object && showPivot);
    if (object) {
      box = new THREE.BoxHelper(object, 0xffca63);
      scene.add(box);
      if (showPivot) object.getWorldPosition(pivotMarker.position);
    }
    draw();
  }
  function clearVehicle() {
    clearIsolated();
    highlight(null);
    gizmo.detach();
    for (const mesh of nodes.values()) mesh.geometry.dispose();
    nodes.clear();
    if (!vehicle) return;
    scene.remove(vehicle);
    // As geometrias e os materiais do catálogo pertencem ao cache do jogo.
    vehicle.userData.ownedMats.forEach(material => material.dispose());
    for (const points of Object.values(vehicle.userData.lights)) points.geometry.dispose();
    vehicle = null;
  }
  function clearIsolated() {
    sourceRequest++;
    if (isolated) {
      scene.remove(isolated);
      isolated.geometry.dispose();
      isolated = null;
    }
    if (vehicle) vehicle.visible = true;
  }
  sourcePart.addEventListener('change', async () => {
    clearIsolated();
    highlight(null);
    gizmo.detach();
    const part = inspectedType?.man.workshopParts?.find(record => record.id === sourcePart.value);
    sourceStatus.textContent = '';
    if (!part) return;
    const request = sourceRequest;
    sourceStatus.textContent = 'Carregando peça…';
    try {
      const geometry = await buildBinGeo(VEH_BASE + modelId + '/', part.mesh);
      if (!dialog.open || request !== sourceRequest) { geometry.dispose(); return; }
      isolated = new THREE.Mesh(geometry, inspectedType.mats);
      vehicle.visible = false;
      scene.add(isolated);
      const origin = part.parentName ? ' · nó pai: ' + part.parentName : '';
      sourceStatus.textContent = part.name + origin + ' · pivô ' + part.pivot.map(fmtNum).join(' / ') + ' m';
      highlight(isolated);
    } catch (error) {
      if (dialog.open && request === sourceRequest) sourceStatus.textContent = 'Falha ao carregar a peça: ' + error.message;
    }
  });
  function partButton(label, object, note, showPivot = false) {
    return el('button', { type: 'button', onclick: () => highlight(object, showPivot) }, el('b', {}, label), el('small', {}, note));
  }
  function meshFloor(geometry) {
    const positions = geometry.getAttribute('position'), indices = geometry.getIndex();
    let minY = Infinity;
    for (let i = 0; i < (indices ? indices.count : positions.count); i++) {
      minY = Math.min(minY, positions.getY(indices ? indices.getX(i) : i));
    }
    return minY;
  }
  async function load() {
    const id = picker.value, request = ++currentLoad;
    clearVehicle();
    testVehicle.disabled = true;
    sourceParts.hidden = true;
    sourcePart.replaceChildren();
    mapping = null;
    dirty = false;
    axesDirty = false;
    sourceModel = null;
    inspectedType = null;
    repairDraft = null;
    repairDirty = doorOpen = false;
    repairPart.replaceChildren();
    repairStatus.textContent = nodeStatus.textContent = '';
    undoStack = [];
    redoStack = [];
    dragStart = null;
    mirror.checked = false;
    appearanceLabel.hidden = true;
    cargoLabel.hidden = true;
    renderRepair();
    modelId = id;
    axesStatus.textContent = '';
    refreshAxes();
    slot.replaceChildren();
    refreshMapping();
    parts.replaceChildren();
    details.textContent = '';
    lod.value = '0';
    lod.disabled = true;
    draw();
    if (!id) { status.textContent = 'Nenhum veículo disponível no catálogo.'; return; }
    status.textContent = 'Carregando modelo…';
    try {
      const type = await loadVehicleType(id);
      if (!dialog.open || request !== currentLoad) return;
      vehicle = makeVehicleMesh(type, undefined, type.cargoLiveries?.[0]?.id);
      if (vehicle.userData.cargo) {
        cargo.replaceChildren(...type.cargoLiveries.map(livery => el('option', { value: livery.id }, livery.label)));
        cargo.value = vehicle.userData.cargo.id;
        cargoLabel.hidden = false;
      }
      const importParts = type.man.workshopParts;
      if (importParts?.length) {
        sourcePart.replaceChildren(el('option', { value: '' }, 'Veículo completo'),
          ...importParts.map(record => el('option', { value: record.id }, record.name + (record.included ? '' : ' · fora da montagem'))));
        sourceParts.hidden = false;
      }
      testVehicle.disabled = false;
      inspectedType = type;
      repairDraft = copy(vehicleRepairs[id] || { wheels: {} });
      savedRepair = JSON.stringify(repairDraft);
      fillParts();
      repairPart.value = '';
      renderRepair();
      attachGizmo();
      const family = vehicleAppearanceFamily(id);
      if (family) {
        appearance.replaceChildren(...family[1].flatMap(member => {
          const model = models.find(item => item.id === member);
          return model ? [el('option', { value: member }, model.name.split(' · ').at(-1))] : [];
        }));
        appearance.value = id;
        appearanceLabel.hidden = appearance.options.length < 2;
      }
      scene.add(vehicle);
      vehicle.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(vehicle);
      bounds.getCenter(center);
      distance = Math.max(3, bounds.getSize(new THREE.Vector3()).length() * 1.65);
      const { dims, materials, door } = type.man;
      const { tilt, wheels } = vehicle.userData;
      const glass = materials.filter(material => material.glass).length;
      details.textContent = [dims.len, dims.width, dims.height].map(fmtNum).join(' × ') + ' m · ' + glass + ' materiais de vidro';
      parts.append(partButton('Carroceria', tilt, 'Limites da montagem'));
      if (door && vehicle.userData.door) parts.append(partButton('Porta do motorista', vehicle.userData.door.hinge, 'Pivô ' + door.pivot.map(fmtNum).join(' / ') + ' m', true));
      const floors = new Map();
      for (const [index, wheel] of wheels.entries()) {
        const { pos: [, y], set } = type.man.wheels[index];
        if (!floors.has(set)) floors.set(set, meshFloor(type.geo['wheel' + set]));
        const offset = floors.get(set) * wheel.tune.scale.y + wheel.radius;
        const note = (wheel.front ? 'Dianteira' : 'Traseira') + ' · raio ' + fmtNum(wheel.radius) + ' m · centro Y ' + fmtNum(y) + ' m';
        const discrepancy = Math.abs(offset) > .04 ? ' · diferença no contato: ' + fmtNum(offset * 100) + ' cm' : '';
        parts.append(partButton('Roda ' + (index + 1), wheel.pivot, note + discrepancy, true));
      }
      status.textContent = '';
      sourceModel = type.man;
      refreshAxes(true);
      if (drive.disabled) axesStatus.textContent = 'Disponível para veículos com eixos dianteiro e traseiro, exceto motos.';
      lod.disabled = false;
      refreshLodOptions();
      draw();
      loadNodes(id, request);
      Promise.all(type.mats.map(material => vehicleTextureReady.get(material.map))).then(() => {
        if (dialog.open && request === currentLoad) draw();
      });
      try {
        const result = await edApi('vehicle-mapping?id=' + encodeURIComponent(id));
        if (!dialog.open || request !== currentLoad) return;
        mapping = result.data || { version: 1, category: type.man.kind || 'car', parts: {} };
        category.value = mapping.category;
        if (!category.value) category.value = mapping.category = 'other';
        fillSlots();
        refreshMapping();
      } catch (error) {
        if (dialog.open && request === currentLoad) mappingStatus.textContent = 'Mapeamento indisponível: ' + error.message;
      }
    } catch (error) {
      if (!dialog.open || request !== currentLoad) return;
      clearVehicle();
      status.textContent = 'Falha ao carregar ' + id + ': ' + error.message;
      draw();
    }
  }
  picker.addEventListener('change', () => { if (canLeave()) load(); else picker.value = modelId; });
  cargo.addEventListener('change', () => { if (vehicle && setVehicleCargoLivery(vehicle, cargo.value)) draw(); });
  appearance.addEventListener('change', () => {
    if (!canLeave()) { appearance.value = modelId; return; }
    picker.value = appearance.value;
    load();
  });
  dialog.addEventListener('cancel', event => { if (!canLeave()) event.preventDefault(); });
  category.addEventListener('change', () => { mapping.category = category.value; dirty = true; refreshMapping(); });
  slot.addEventListener('change', refreshMapping);
  function updatePoint(point) {
    const key = slot.value;
    if (point) mapping.parts[key] = point;
    else delete mapping.parts[key];
    dirty = true;
    fillSlots();
    slot.value = key;
    refreshMapping();
  }
  function keyOf(object) {
    if (object.userData.node) return object.userData.node.key;
    for (let node = object; node && node !== vehicle; node = node.parent) {
      const wheel = vehicle.userData.wheels.findIndex(item => item.pivot === node);
      if (wheel >= 0) return String(wheel);
      if (node === vehicle.userData.door?.hinge) return 'door';
    }
    return '';
  }
  function selectPart(key) {
    if (!key || repairSaving) return;
    repairPart.value = key;
    repairPart.dispatchEvent(new Event('change'));
  }
  dialog.addEventListener('vi-key', ({ detail: event }) => {   // repassado por edKeyDown (engine.js)
    const command = event.ctrlKey || event.metaKey;
    if (command && (event.code === 'KeyZ' || event.code === 'KeyY')) {
      event.preventDefault();
      if (event.code === 'KeyY' || event.shiftKey) history(redoStack, undoStack);
      else history(undoStack, redoStack);
      return;
    }
    const mode = { KeyW: 'translate', KeyE: 'rotate', KeyR: 'scale' }[event.code];
    if (mode && !command && !/^(INPUT|SELECT)$/.test(event.target.tagName)) { gizmoMode = mode; attachGizmo(); }
  });
  mirror.addEventListener('change', () => {
    const key = repairPart.value;
    if (mirror.checked && isWheel(key) && repairDraft.wheels[key]) change(() => mirrorWheel(key));
  });
  removeMark.addEventListener('click', () => updatePoint(null));
  canvas.addEventListener('click', event => {
    if (gizmoUsed) { gizmoUsed = false; return; }
    if (dragged) { dragged = false; return; }
    if (!vehicle || saving || isolated) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera({ x: (event.clientX - rect.left) / rect.width * 2 - 1,
      y: 1 - (event.clientY - rect.top) / rect.height * 2 }, camera);
    const meshes = [];
    vehicle.traverseVisible(object => { if (object.isMesh) meshes.push(object); });
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!slot.value || !mapping) {                     // sem marcação em andamento: o clique escolhe a peça
      if (hit) selectPart(keyOf(hit.object));
      return;
    }
    if (!hit) { mappingStatus.textContent = 'Clique diretamente na superfície do veículo.'; return; }
    updatePoint(vehicle.worldToLocal(hit.point).toArray().map(n => Math.round(n * 1000) / 1000));
  });
  saveMapping.addEventListener('click', async () => {
    if (!mapping || saving || axesSaving || repairSaving || !dirty) return;
    saving = picker.disabled = closeButton.disabled = true;
    refreshMapping();
    mappingStatus.textContent = 'Salvando…';
    try {
      const result = await edApi('save-vehicle-mapping', { id: modelId, data: mapping });
      mapping = result.data;
      dirty = false;
      mappingStatus.textContent = 'Mapeamento salvo.';
    } catch (error) {
      mappingStatus.textContent = 'Falha ao salvar: ' + error.message;
    } finally {
      const message = mappingStatus.textContent;
      saving = picker.disabled = closeButton.disabled = false;
      refreshMapping();
      mappingStatus.textContent = message;
    }
  });
  for (const control of [drive, steer]) control.addEventListener('change', () => {
    axesDirty = true;
    axesStatus.textContent = 'Alterações a salvar.';
    refreshAxes();
  });
  async function storeAxes(settings) {
    if (axesSaving || saving || repairSaving) return;
    axesSaving = picker.disabled = closeButton.disabled = true;
    refreshAxes();
    axesStatus.textContent = 'Salvando…';
    try {
      const result = await edApi('save-vehicle-drivetrain', { id: modelId, settings });
      const id = modelId.toLowerCase();
      if (result.settings) vehicleDrivetrains[id] = result.settings;
      else delete vehicleDrivetrains[id];
      axesDirty = false;
      axesStatus.textContent = 'Salvo. Abra um novo Testar para dirigir com esta configuração.';
    } catch (error) {
      axesStatus.textContent = 'Falha ao salvar: ' + error.message;
    } finally {
      axesSaving = picker.disabled = closeButton.disabled = false;
      refreshAxes(!axesDirty);
    }
  }
  saveAxes.addEventListener('click', () => storeAxes({ drive: drive.value, steer: steer.value }));
  resetAxes.addEventListener('click', () => storeAxes(null));
  repairPart.addEventListener('change', () => {
    doorOpen = false;
    previewRepair();
    renderRepair();
  });
  previewDoor.addEventListener('click', () => {
    doorOpen = !doorOpen;
    previewRepair();
    previewDoor.textContent = doorOpen ? 'Fechar porta' : 'Abrir porta';
  });
  resetRepair.addEventListener('click', () => {
    const key = repairPart.value;
    change(() => {
      if (isWheel(key)) { delete repairDraft.wheels[key]; if (mirror.checked) mirrorWheel(key); }
      else if (key === 'door') delete repairDraft.door;
      else storeEdit(key, null);
    });
    repairStatus.textContent = 'Peça restaurada. Salve para aplicar.';
  });
  saveRepair.addEventListener('click', async () => {
    if (saving || axesSaving || repairSaving || !repairDirty) return;
    repairSaving = picker.disabled = appearance.disabled = closeButton.disabled = true;
    repairStatus.textContent = 'Salvando…';
    renderRepair();
    attachGizmo();
    try {
      const result = await edApi('save-vehicle-repair', { id: modelId, repair: repairDraft });
      if (result.ok === false) throw Error(result.error);
      repairDraft = result.repair;
      if (repairDraft.door || repairDraft.parts || Object.keys(repairDraft.wheels).length) vehicleRepairs[modelId] = copy(repairDraft);
      else delete vehicleRepairs[modelId];
      delete vehTypes[modelId];          // o próximo carregamento (inspetor, mapa) já aplica o ajuste
      savedRepair = JSON.stringify(repairDraft);
      repairDirty = false;
      repairStatus.textContent = 'Salvo. Abra um novo Testar para aplicar.';
    } catch (error) {
      repairStatus.textContent = 'Falha ao salvar: ' + error.message;
    } finally {
      repairSaving = picker.disabled = appearance.disabled = closeButton.disabled = false;
      renderRepair();
      attachGizmo();
    }
  });
  lod.addEventListener('change', () => {
    if (!vehicle) return;
    setVehLod(vehicle.userData, Number(lod.value));
    highlight(null);
    attachGizmo();
  });
  dialog.addEventListener('close', () => {
    observation.disconnect();
    clearVehicle();
    gizmo.dispose();
    for (const helper of [grid, axes, pivotMarker]) { helper.geometry.dispose(); helper.material.dispose(); }
    marker.geometry.dispose();
    marker.material.dispose();
    preview.dispose();
    preview.forceContextLoss();
    dialog.remove();
  }, { once: true });
  load();
}

document.getElementById('edVehicleInspect')?.addEventListener('click', () => openVehicleInspector());
