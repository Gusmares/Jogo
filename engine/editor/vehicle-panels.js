/* NEON ENGINE — Vehicle Studio: árvore do veículo (estrutura da especificação) e inspetor contextual
   (campos com unidade, limites e reset por propriedade). Só aparece o que existe e tem efeito real. */
'use strict';

const VS_POINTS = { 'driver-door': 'Porta do motorista', 'front-door': 'Porta dianteira de passageiros',
  'rear-door': 'Porta traseira de passageiros', engine: 'Motor', windshield: 'Para-brisa' };
const VS_CATEGORIES = { car: 'Carro', bus: 'Ônibus', truck: 'Caminhão', van: 'Van', bike: 'Moto', other: 'Outro' };
/* nomes de nós do DFF -> grupo da árvore (o que não casar é chassi) */
const VS_NODE_GROUPS = [
  ['interior', /steer|volante|dash|painel|seat|banco|pedal|interior|console/i],
  ['light', /light|lamp|faro|lente|lanterna|pisca|indicator|headl|taill/i],
  ['attach', /exhaust|escap|spoiler|aerof|mirror|retrov|plate|placa|antenn?a/i]
];

function vsPointLabel(slot) { return VS_POINTS[slot] || 'Roda ' + slot.split('-')[1]; }
function vsWheelLabel(man, index) {
  const wheel = man.wheels[index];
  return 'Roda ' + (Number(index) + 1) + ' · ' + (wheel.front ? 'dianteira' : 'traseira') + (wheel.pos[0] > (man.centerX || 0) ? ' esquerda' : ' direita');
}

/* ctx: { type, draft, view (visor), selected, advanced, contact: [m], select(key), importPicker } */
function vsRenderTree(container, ctx) {
  const { type, draft, view } = ctx;
  for (const details of container.querySelectorAll('details')) ctx.groups.set(details.dataset.group, details.open);
  container.replaceChildren();
  if (!type || !draft) return;
  const item = (key, label, note, warn) => el('button', { type: 'button', class: 'vs-node' + (ctx.selected === key ? ' on' : '') + (warn ? ' warn' : ''),
    'data-key': key, 'aria-current': ctx.selected === key ? 'true' : undefined, onclick: () => ctx.select(key) },
  el('span', {}, label), note ? el('small', {}, note) : null);
  const group = (label, items, closed) => items.length ? el('details', { class: 'vs-group', 'data-group': label,
    open: (ctx.groups.get(label) ?? !closed) || items.some(node => node.dataset.key === ctx.selected) }, el('summary', {}, label), items) : null;
  const edited = key => draft.override(key) ? 'ajustada' : '';
  const nodeItems = new Map(VS_GROUPS.map(name => [name, []]));     // grupos padrão e os criados pelo usuário
  for (const [key, mesh] of view.nodes) {
    if (!ctx.advanced && !ctx.search && key !== ctx.selected) continue;
    const node = mesh.userData.node, own = draft.label(key);
    const target = own.group || vsAutoGroup(node.name);
    if (!nodeItems.has(target)) nodeItems.set(target, []);
    nodeItems.get(target).push(item(key, (own.name || node.name) + (node.mesh === 'door' ? ' (porta)' : ''),
      [edited(key), own.name ? node.name : ''].filter(Boolean).join(' · ')));
  }
  const { sourceMan } = type, vehicle = view.vehicle();
  const wheels = (sourceMan.wheels || []).map((wheel, index) => {
    const gap = ctx.contact[index];
    const warn = Math.abs(gap) > .04 ? 'diferença no contato: ' + fmtNum(gap * 100) + ' cm' : '';
    const origin = draft.fromDefinition.includes(String(index)) ? 'definição' : edited(String(index));
    return item(String(index), vsWheelLabel(sourceMan, index), [origin, warn].filter(Boolean).join(' · '), !!warn);
  });
  const points = [...Object.keys(VS_POINTS), ...Array.from({ length: Math.max(8, sourceMan.wheels?.length || 0) }, (_, i) => 'wheel-' + (i + 1))]
    .map(slot => item('point:' + slot, vsPointLabel(slot), draft.state.mapping.parts[slot] ? 'marcada' : ''));
  container.append(
    item('root', 'Veículo', type.man.name || type.id),
    vdTreeItem(ctx, item),
    ...[vtTreeItem(ctx, item)].filter(Boolean),
    ...[group('Chassi', [item('body', 'Carroceria'), vehicle?.userData.door ? item('door', 'Porta do motorista', edited('door')) : null, ...nodeItems.get('Chassi')].filter(Boolean)),
    group('Rodas', wheels),
    ...[...nodeItems].slice(1).map(([label, items]) => group(label, items)),
    group('Física e interação', [item('handling', 'Dirigibilidade', Object.keys(draft.state.handling).length ? 'ajustada' : ''),
      item('drivetrain', 'Tração e direção', draft.axesFromDefinition ? 'definição' : draft.state.drivetrain ? 'ajustada' : ''),
      item('collision', 'Colisão', draft.state.colliders ? 'ajustada' : 'automática'),
      item('interaction', 'Volante e portas', draft.state.repair.steering ? 'volante marcado' : ''),
      item('audio', 'Som', Object.keys(draft.state.audio).length ? 'ajustado' : 'automático')]),
    group('Peças e aparência', vpTreeItems(ctx, item)),
    group('Âncoras', Object.entries(VS_ANCHORS).map(([name, anchor]) => item('anchor:' + name, anchor.label, draft.state.anchors[name] ? 'marcada' : '')), true),
    ctx.advanced || ctx.search || ctx.selected.startsWith('material:') ? group('Materiais', (type.sourceMan.materials || []).map((material, i) =>
      item('material:' + i, vsMaterialLabel(type, i), draft.state.repair.materials?.[i] ? 'substituído' : '')), true) : null,
    group('Pontos marcados', points)].filter(Boolean));
  if (ctx.advanced && ctx.importPicker.options.length > 1) {
    container.append(group('Importação', [el('label', {}, 'Isolar no visor', ctx.importPicker)]));
  }
}

/* grupo numérico: values/original são listas; onChange(índice, valor) e onReset() só quando o valor é válido/diferente */
function vsFields({ label, unit, min, max, values, original, axes, disabled, onChange, onReset, onError }) {
  const inputs = values.map((value, index) => {
    const name = label + (axes ? ' ' + axes[index] : '');
    const field = el('input', { type: 'number', min, max, step: .001, 'aria-label': name, title: name + ' (' + unit + ', ' + min + ' a ' + max + ')', disabled });
    field.value = value;
    field.addEventListener('change', () => {
      if (!Number.isFinite(field.valueAsNumber) || field.valueAsNumber < min || field.valueAsNumber > max) {
        field.value = value;
        return onError(name + ': use um valor entre ' + min + ' e ' + max + ' ' + unit + '.');
      }
      onChange(index, vsRound(field.valueAsNumber));
    });
    return axes ? el('label', {}, axes[index], field) : field;
  });
  const reset = el('button', { type: 'button', class: 'vs-reset', 'aria-label': 'Restaurar ' + label,
    title: 'Original: ' + original.map(fmtNum).join(' / ') + ' ' + unit, disabled: disabled || vsSame(values.map(vsRound), original.map(vsRound)), onclick: onReset }, '↺');
  return el('fieldset', { class: 'vs-field' }, el('legend', {}, label + ' '),
    el('small', {}, unit + ' · ' + String(min).replace('.', ',') + ' a ' + String(max).replace('.', ',')),
    el('div', { class: 'vs-inputs' }, inputs, reset));
}

/* ctx além do da árvore: { modelId, busy, doorOpen, mirror (checkbox), importStatus, edit(key, mudança), resetPart(key), toggleDoor(),
     setCategory(v), clearPoint(slot), setAxes(settings | null), error(texto) } */
function vsRenderInspector(container, ctx) {
  const { type, draft, view, selected: key } = ctx;
  container.replaceChildren();
  if (!type || !draft) return;
  if (key === 'diagnostics') return vdRender(container, ctx);
  if (key === 'testlab') return vtRender(container, ctx);
  const disabled = ctx.busy;
  const title = (text, note) => container.append(el('h3', {}, text), note ? el('p', { class: 'vs-origin' }, note) : '');
  const button = (label, onclick, off) => el('button', { type: 'button', disabled: disabled || off, onclick }, label);
  const select = (label, options, value, onchange, off) => {
    const control = el('select', { 'aria-label': label, disabled: disabled || off }, options.map(([v, t]) => el('option', { value: v }, t)));
    control.value = value;
    control.addEventListener('change', () => onchange(control.value));
    return el('label', {}, label, control);
  };
  /* um campo de três eixos (ou um escalar) ligado a uma propriedade do ajuste */
  function property(label, unit, min, max, name, options = {}) {
    const edit = draft.current(key), base = draft.original(key);
    const read = options.read || (e => e[name]);
    const write = options.write || ((e, value) => { e[name] = value; });
    const vector = Array.isArray(read(edit));
    const list = v => vector ? v : [v];
    container.append(vsFields({ label, unit, min, max, disabled, onError: ctx.error,
      values: list(read(edit)), original: list(read(base)), axes: vector ? ['X', 'Y', 'Z'] : null,
      onChange: (index, value) => ctx.edit(key, e => { if (!vector) return write(e, value); const next = [...read(e)]; next[index] = value; write(e, next); }),
      onReset: () => ctx.edit(key, e => write(e, vsCopy(read(base)))) }));
  }

  const ui = { title, button, select };
  if (key === 'parts') return vpRenderParts(container, ctx, ui);
  if (key === 'appearance') return vpRenderLook(container, ctx, ui);
  if (key === 'variant') return vpRenderVariant(container, ctx, ui);
  if (key === 'handling') return vsRenderHandling(container, ctx, ui);
  if (key === 'audio') return vsRenderAudio(container, ctx, ui);
  if (key === 'collision') return vsRenderCollision(container, ctx, ui);
  if (key === 'interaction') return vsRenderInteraction(container, ctx, ui);
  if (key.startsWith('anchor:')) return vsRenderAnchor(container, ctx, ui);
  if (key.startsWith('material:')) return vsRenderMaterial(container, ctx, ui);
  if (key === 'root' || key === 'body') {
    const { dims, materials } = type.man;
    title(key === 'root' ? 'Veículo' : 'Carroceria', 'Modelo ' + ctx.modelId);
    container.append(el('p', {}, [dims.len, dims.width, dims.height].map(fmtNum).join(' × ') + ' m (comprimento × largura × altura)'),
      el('p', {}, (type.man.wheels?.length || 0) + ' rodas · ' + materials.filter(m => m.glass).length + ' materiais de vidro'));
    if (key === 'root') container.append(select('Categoria do veículo', Object.entries(VS_CATEGORIES), draft.state.mapping.category, ctx.setCategory));
    else vsMaterialShortcuts(container, ctx, ui);
    return;
  }
  if (key === 'drivetrain') {
    const editable = type.man.kind !== 'bike' && view.vehicle()?.userData.wheels.some(w => w.front) && view.vehicle().userData.wheels.some(w => !w.front);
    title('Tração e direção', draft.axesFromDefinition ? 'Origem: definição do veículo' : draft.state.drivetrain ? 'Origem: ajuste salvo' : 'Origem: perfil original');
    if (!editable) return container.append(el('p', {}, 'Disponível para veículos com eixos dianteiro e traseiro, exceto motos.'));
    const cfg = vsAxesConfig(ctx.modelId, type.man, draft.state.drivetrain);
    const options = all => [['front', 'Dianteiro'], ['rear', 'Traseiro'], ['all', all]];
    const change = (name, value) => ctx.setAxes({ drive: cfg.drive, steer: cfg.steerAxles, [name]: value });
    const list = predicate => view.vehicle().userData.wheels.map((w, i) => predicate(w) ? i + 1 : null).filter(Boolean).join(', ');
    const powered = list(w => CarPhysics.drivenWheel({ drive: cfg.drive }, w.front));
    const turning = list(w => CarPhysics.wheelSteer({ steerAxles: cfg.steerAxles }, w.front, 1) !== 0);
    container.append(select('Eixo de tração', options('Integral'), cfg.drive, v => change('drive', v)),
      select('Eixo de esterço', options('Dianteiro e traseiro'), cfg.steerAxles, v => change('steer', v)),
      el('small', {}, 'Recebem torque: rodas ' + powered + ' · Esterçam: rodas ' + turning),
      button('Usar perfil original', () => ctx.setAxes(null), !draft.state.drivetrain));
    for (const control of container.querySelectorAll('select')) control.setAttribute('title', 'Vale ao dirigir; salve antes de testar');
    return;
  }
  if (key.startsWith('point:')) {
    const slot = key.slice(6), point = draft.state.mapping.parts[slot];
    title(vsPointLabel(slot), 'Ponto marcado');
    container.append(el('p', {}, 'Clique no visor onde a peça fica. Clique de novo para mudar o ponto.'),
      el('p', { class: 'vs-point' }, point ? 'Ponto XYZ ' + point.map(fmtNum).join(' / ') + ' m' : 'Peça sem marcação'),
      button('Limpar marcação', () => ctx.clearPoint(slot), !point));
    return;
  }
  if (!draft.current(key)) return;
  const resetPart = button('Restaurar peça', () => ctx.resetPart(key), !draft.override(key));
  if (vsIsWheel(key)) {
    const wheel = view.vehicle().userData.wheels[key], gap = ctx.contact[key];
    title(vsWheelLabel(type.sourceMan, key), draft.fromDefinition.includes(key) ? 'Origem: definição do veículo'
      : draft.override(key) ? 'Origem: ajuste salvo' : 'Origem: modelo');
    if (wheel) container.append(el('p', {}, 'Raio ' + fmtNum(wheel.radius) + ' m' + (Math.abs(gap) > .04 ? ' · diferença no contato: ' + fmtNum(gap * 100) + ' cm' : '')));
    property('Centro', 'm', -30, 30, 'pos');
    property('Raio físico', 'm', .1, 3, 'r');
    property('Largura', '×', .05, 10, 'width');
    if (ctx.advanced) property('Rotação', '°', -360, 360, 'rot');
    ctx.mirror.disabled = disabled;
    container.append(el('label', { class: 'vi-check' }, ctx.mirror, ' Espelhar na roda oposta'), resetPart);
  } else if (key === 'door') {
    title('Porta do motorista', draft.override(key) ? 'Origem: ajuste salvo' : 'Origem: modelo');
    property('Pivô', 'm', -30, 30, 'pivot');
    property('Malha', 'm', -10, 10, 'offset');
    vsDoorAngleField(container, ctx);
    container.append(button(ctx.doorOpen ? 'Fechar porta' : 'Abrir porta', ctx.toggleDoor),
      button('Pivô pelo clique', () => ctx.pick('Clique na dobradiça da porta (a altura do pivô é mantida).', point => {
        const next = draft.current('door');
        draft.store('door', { ...next, pivot: [point[0], next.pivot[1], point[2]] });
      })), resetPart);
  } else {
    const info = view.nodeInfo(key), center = info.pivot;
    title(draft.label(key).name || info.name, draft.override(key) ? 'Origem: ajuste salvo' : 'Origem: modelo');
    property('Posição', 'm', -30, 30, 'pos', { read: e => e.pos.map((n, i) => vsRound(n + center[i])), write: (e, v) => { e.pos = v.map((n, i) => vsRound(n - center[i])); } });
    if (ctx.advanced) {
      property('Rotação', '°', -360, 360, 'rot');
      property('Escala', '×', .05, 10, 'scale');
    }
    vsRenderPartExtras(container, ctx, ui, property);
    container.append(resetPart);
    vsMaterialShortcuts(container, ctx, ui);
  }
}
