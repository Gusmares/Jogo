/* NEON ENGINE — Vehicle Studio: rascunho do modelo (reparos, eixos e pontos mapeados) e a entrada usada pelo resto do editor.
   Um único desfazer vale para os três até salvar. A tela fica em vehicle-studio.js, vehicle-viewport.js e vehicle-panels.js. */
'use strict';

const vsRound = value => Math.round(value * 1000) / 1000;
const vsCopy = value => JSON.parse(JSON.stringify(value));
const vsStable = value => JSON.stringify(value, (key, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v);
const vsSame = (a, b) => vsStable(a) === vsStable(b);                  // a ordem das chaves não conta
const vsIsWheel = key => /^\d+$/.test(key);
const vsDegrees = euler => [euler.x, euler.y, euler.z].map(value => vsRound(THREE.MathUtils.radToDeg(value)));

function openVehicleInspector(initialId, fromLibrary) { openVehicleStudio(initialId, fromLibrary); }

/* configuração de tração/esterço que o jogo calcula para o modelo */
function vsAxesConfig(modelId, man, settings) {
  return CarPhysics.configFor({ modelId, kind: man.kind, dims: man.dims, len: man.dims.len,
    physicsCfg: man.physics, service: man.service, drivetrain: settings });
}

/* type = tipo carregado pelo jogo; info = resposta de GET vehicle?id=; mapping = pontos salvos (ou null);
   nodeInfo(key) = dados de uma peça do modelo (nó do DFF) já separada no visor;
   tuned = quem recebe a dirigibilidade: { id, model, info } (o próprio modelo ou uma variante dele) */
function createVehicleDraft(modelId, type, info, mapping, nodeInfo, tuned) {
  const { sourceMan, man } = type, overlay = info.definition || {};
  const legacy = info.legacy.repairs, legacyRepair = vsCopy(legacy || { wheels: {} });
  const state = {
    repair: vsCopy(legacyRepair),
    drivetrain: info.legacy.drivetrain ? { drive: info.legacy.drivetrain.drive, steer: info.legacy.drivetrain.steer } : null,
    mapping: mapping || { version: 1, category: ['car', 'bike', 'bus'].includes(man.kind) ? man.kind : man.kind ? 'other' : 'car', parts: {} },
    colliders: vsCopy(overlay.colliders || null),                      // colisão e âncoras ficam na definição do modelo
    anchors: vsCopy(overlay.anchors || {}),
    handling: vsCopy(tuned.info.definition?.handling || {}),
    audio: vsCopy(tuned.info.definition?.audio || {})                  // som: do modelo ou da variante em "Ajustando"
  };
  if (tuned.model) { delete state.handling.drive; delete state.handling.steer; }   // eixos do modelo: state.drivetrain
  /* a definição do próprio veículo vence os dados antigos: o rascunho mostra o que o jogo usa */
  const fromDefinition = Object.keys(overlay.wheels || {}).filter(i => man.wheels?.[i]);
  for (const i of fromDefinition) {
    const wheel = man.wheels[i];
    state.repair.wheels[i] = { pos: [...wheel.pos], r: wheel.r, rot: [...(wheel.rot || [0, 0, 0])], width: vsRound(wheel.width || 1) };
  }
  const axesFromDefinition = !!(overlay.handling?.drive || overlay.handling?.steer);
  if (axesFromDefinition) {
    const cfg = vsAxesConfig(modelId, man, VehicleDefs.drivetrain(state.drivetrain, man));
    state.drivetrain = { drive: cfg.drive, steer: cfg.steerAxles };
  }
  const saved = vsCopy(state);
  let undo = [], redo = [], pending = null;

  const centerX = sourceMan.centerX || 0;
  function original(key) {
    if (vsIsWheel(key)) {
      const wheel = sourceMan.wheels[key];
      return wheel && { pos: [...wheel.pos], r: wheel.r, rot: [...(wheel.rot || [0, 0, 0])], width: wheel.width || 1 };
    }
    if (key.startsWith('anchor:') || key.startsWith('point:') || key.startsWith('material:')) return undefined;     // não são peça
    if (key === 'door') return sourceMan.door && { pivot: [...sourceMan.door.pivot], offset: [...(sourceMan.door.offset || [0, 0, 0])], angle: sourceMan.door.angle ?? 60 };
    const node = nodeInfo(key);
    return node && { name: node.name, mesh: node.mesh, start: node.start, count: node.count, verts: node.verts, pivot: [...node.pivot],
      pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
  }
  const override = key => vsIsWheel(key) ? state.repair.wheels[key] : key === 'door' ? state.repair.door : state.repair.parts?.[key];
  /* ajuste atual de uma peça (o do rascunho ou o neutro) */
  function current(key) {
    const base = original(key), own = override(key);
    return base && (own ? { ...(vsIsWheel(key) ? { rot: [0, 0, 0], width: 1 } : key === 'door' ? { angle: base.angle } : {}), ...vsCopy(own) } : base);
  }
  function write(key, edit) {
    const base = original(key), repair = state.repair;
    if (key === 'door' && edit && edit.angle === base.angle) { edit = { ...edit }; delete edit.angle; }
    const neutral = !edit || (vsIsWheel(key) ? vsSame(base, { pos: edit.pos, r: edit.r, rot: edit.rot, width: edit.width })
      : key === 'door' ? edit.angle === undefined && vsSame([base.pivot, base.offset], [edit.pivot, edit.offset])
        : [...edit.pos, ...edit.rot].every(value => value === 0) && edit.scale.every(value => value === 1) && vsSame(edit.pivot, base.pivot));
    if (vsIsWheel(key)) { if (neutral) delete repair.wheels[key]; else repair.wheels[key] = edit; }
    else if (key === 'door') { if (neutral) delete repair.door; else repair.door = edit; }
    else {
      repair.parts = repair.parts || {};
      if (neutral) delete repair.parts[key]; else repair.parts[key] = edit;
      if (!Object.keys(repair.parts).length) delete repair.parts;
    }
  }
  const opposite = key => vehicleOppositeWheel(sourceMan.wheels, Number(key), centerX);
  /* copia o ajuste de uma roda para a do outro lado, refletido no plano central do veículo */
  function mirror(key) {
    const other = opposite(key);
    if (other < 0) return false;
    const edit = state.repair.wheels[key];
    if (!edit) { delete state.repair.wheels[other]; return true; }
    const [x, y, z] = edit.pos, [rx, ry, rz] = edit.rot || [0, 0, 0];
    write(String(other), { ...vsCopy(edit), pos: [vsRound(2 * centerX - x), y, z], rot: [rx, -ry || 0, -rz || 0] });
    return true;
  }
  function store(key, edit, mirrored) {
    write(key, edit);
    if (mirrored && vsIsWheel(key)) mirror(key);
  }
  /* gesto do gizmo: translate/rotate/scale aplicados ao objeto do visor viram o ajuste da peça */
  function fromGizmo(key, mode, object, start, mirrored) {
    if (key.startsWith('anchor:')) return setAnchor(key.slice(7), object.position.toArray());
    const edit = current(key);
    if (!edit) return;
    const limit = value => vsRound(clamp(value, .05, 10));
    if (vsIsWheel(key)) {
      if (mode === 'translate') edit.pos = object.position.toArray().map(vsRound);
      else if (mode === 'rotate') edit.rot = vsDegrees(object.rotation);
      else {
        // X = largura do pneu; Y ou Z = raio (o pneu continua redondo)
        const ry = object.scale.y / start.scale.y, rz = object.scale.z / start.scale.z;
        edit.width = limit(object.scale.x);
        edit.r = vsRound(clamp(start.r * Math.abs(Math.abs(ry - 1) > Math.abs(rz - 1) ? ry : rz), .1, 3));
      }
    } else if (key === 'door') {
      edit.offset = object.position.toArray().map((value, i) => vsRound(value + edit.pivot[i]));
    } else {
      edit.pos = object.position.toArray().map((value, i) => vsRound(value - edit.pivot[i]));
      edit.rot = vsDegrees(object.rotation);
      edit.scale = object.scale.toArray().map(limit);
    }
    store(key, edit, mirrored);
  }

  /* ---------- peças: nome, grupo e simetria ---------- */
  const label = key => state.repair.labels?.[key] || {};
  function setLabel(key, patch) {
    const next = { ...label(key), ...patch, verts: nodeInfo(key).verts }, labels = state.repair.labels || {};
    for (const k of ['name', 'group']) if (!next[k]?.trim()) delete next[k]; else next[k] = next[k].trim().slice(0, 60);
    if (next.name || next.group) labels[key] = next; else delete labels[key];
    if (Object.keys(labels).length) state.repair.labels = labels; else delete state.repair.labels;
  }
  /* peça cujo centro é o reflexo do centro desta (ou null); keys = peças separadas no visor */
  function oppositePart(key, keys) {
    const [x, y, z] = nodeInfo(key).pivot, goal = [2 * centerX - x, y, z];
    let best = null, gap = .08;
    for (const other of keys) {
      const distance = other === key ? Infinity : Math.hypot(...nodeInfo(other).pivot.map((v, i) => v - goal[i]));
      if (distance < gap) { best = other; gap = distance; }
    }
    return best;
  }
  const mirrorPoint = ([x, y, z]) => [vsRound(2 * centerX - x), y, z];
  function mirrorPart(key, other) {
    const edit = override(key);
    if (!edit) return write(other, null);
    const [x, y, z] = edit.pos, [rx, ry, rz] = edit.rot;
    write(other, { ...original(other), pos: [-x || 0, y, z], rot: [rx, -ry || 0, -rz || 0], scale: [...edit.scale], pivot: mirrorPoint(edit.pivot) });
  }
  /* ---------- volante, colisão, âncoras e materiais ---------- */
  function setSteering(value) {
    if (value) state.repair.steering = vsCopy(value); else delete state.repair.steering;
  }
  function setCollider(name, value) {
    const next = { ...state.colliders };
    if (value === null) delete next[name]; else next[name] = vsRound(value);
    state.colliders = Object.keys(next).length ? next : null;
  }
  function setAnchor(name, pos) {
    if (pos) state.anchors[name] = { ...state.anchors[name], pos: pos.map(vsRound) };
    else delete state.anchors[name];
  }
  function setMaterial(index, patch) {
    const materials = state.repair.materials || {}, tex = sourceMan.materials[index].tex || '';
    const next = patch && { ...materials[index], ...patch, tex };
    for (const k of ['like', 'finish', 'color']) if (next && (next[k] === undefined || next[k] === '')) delete next[k];
    if (next && Object.keys(next).length > 1) materials[index] = next; else delete materials[index];
    if (Object.keys(materials).length) state.repair.materials = materials; else delete state.repair.materials;
  }

  /* ---------- histórico do rascunho: uma ação = um passo ---------- */
  const snapshot = () => JSON.stringify(state);
  function push(before) {
    if (before === snapshot()) return false;
    undo.push(before);
    if (undo.length > 200) undo.shift();
    redo = [];
    return true;
  }
  function travel(from, to) {
    if (pending !== null || !from.length) return false;
    to.push(snapshot());
    Object.assign(state, JSON.parse(from.pop()));
    return true;
  }
  const dirtyParts = () => ['repair', 'drivetrain', 'mapping', 'colliders', 'anchors', 'handling', 'audio'].filter(key => !vsSame(state[key], saved[key]));

  /* dirigibilidade e som de uma variante: comando vehicle.update na definição dela */
  function variantUpdate() {
    const changed = tuned.model ? [] : dirtyParts().filter(k => k === 'handling' || k === 'audio');
    if (!changed.length) return null;
    const out = { id: tuned.id, expectedRevision: tuned.info.revision,
      unset: changed.flatMap(name => Object.keys(saved[name]).filter(k => state[name][k] === undefined).map(k => name + '.' + k)) };
    for (const name of changed) if (Object.keys(state[name]).length) out.patch = { ...out.patch, [name]: state[name] };
    return out;
  }
  /* só o que mudou, no formato do comando vehicle.model-data (null = nada a gravar no modelo) */
  function payload() {
    const out = { id: modelId, expectedRevision: info.dataRevision };
    const changed = dirtyParts().filter(k => (k !== 'handling' && k !== 'audio') || tuned.model);
    if (!changed.length) return null;
    if (changed.includes('handling')) out.handling = Object.keys(state.handling).length ? state.handling : null;
    if (changed.includes('audio')) out.audio = Object.keys(state.audio).length ? state.audio : null;
    if (changed.includes('drivetrain')) out.drivetrain = state.drivetrain;
    if (changed.includes('mapping')) out.mapping = state.mapping;
    if (changed.includes('colliders')) out.colliders = state.colliders;
    if (changed.includes('anchors')) out.anchors = state.anchors;
    if (changed.includes('repair')) {
      const repair = vsCopy(state.repair);
      const wheels = [...new Set([...Object.keys(saved.repair.wheels), ...Object.keys(state.repair.wheels)])]
        .filter(i => !vsSame(saved.repair.wheels[i], state.repair.wheels[i]));
      for (const i of fromDefinition) {                            // roda não tocada continua onde estava (na definição)
        if (wheels.includes(i)) continue;
        if (legacyRepair.wheels[i]) repair.wheels[i] = vsCopy(legacyRepair.wheels[i]); else delete repair.wheels[i];
      }
      out.repair = repair;
      out.wheels = wheels;
    }
    return out;
  }

  return {
    state, original, current, override, store, mirror, opposite, fromGizmo, payload, variantUpdate, dirtyParts,
    savedState: () => vsCopy(saved),
    fromDefinition, axesFromDefinition,
    label, setLabel, oppositePart, mirrorPart, setSteering, setCollider, setAnchor, mirrorPoint, setMaterial,
    dirty: () => dirtyParts().length > 0,
    change(action) { const before = snapshot(); action(); return push(before); },
    begin() { pending = snapshot(); },
    dragging: () => pending !== null,
    end() { const before = pending; pending = null; return before !== null && push(before); },
    canUndo: () => undo.length > 0, canRedo: () => redo.length > 0,
    undo: () => travel(undo, redo), redo: () => travel(redo, undo)
  };
}
