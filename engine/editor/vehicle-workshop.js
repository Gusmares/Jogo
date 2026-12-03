/* NEON ENGINE — Vehicle Studio, oficina do modelo: busca na árvore, barra de exibição (wireframe, transparência, ortográfica,
   colisão, medir, encaixe, isolar/ocultar) e os inspetores de colisão, âncoras, materiais e nome/pivô/simetria de peça.
   Nada altera o modelo: o que é gravado são diferenças (reparos do modelo e definição do veículo). */
'use strict';

const VS_GROUPS = ['Chassi', 'Interior', 'Iluminação', 'Acessórios'];
function vsAutoGroup(name) {
  const kind = VS_NODE_GROUPS.find(([, rx]) => rx.test(name))?.[0];
  return VS_GROUPS[['interior', 'light', 'attach'].indexOf(kind) + 1];
}
/* todas têm efeito no jogo; hint = o que acontece */
const VS_ANCHORS = {
  'seat-driver': { label: 'Banco do motorista', pair: 'seat-passenger', hint: 'Posição do quadril do motorista sentado.' },
  'seat-passenger': { label: 'Banco do passageiro', pair: 'seat-driver', hint: 'Marcado: carros do trânsito deste veículo podem levar um passageiro (não em motos).' },
  'entry-driver': { label: 'Ponto de entrada', hint: 'Onde o personagem fica de pé para entrar e sair (no chão, do lado esquerdo: X maior que o do banco).' },
  'hand-left': { label: 'Mão esquerda', pair: 'hand-right', hint: 'A mão de quem dirige vai até este ponto e acompanha o volante.' },
  'hand-right': { label: 'Mão direita', pair: 'hand-left', hint: 'A mão de quem dirige vai até este ponto e acompanha o volante.' },
  'foot-left': { label: 'Pé esquerdo', pair: 'foot-right', hint: 'O pé de quem dirige vai até este ponto (pedal ou pedaleira).' },
  'foot-right': { label: 'Pé direito', pair: 'foot-left', hint: 'O pé de quem dirige vai até este ponto (pedal ou pedaleira).' },
  'camera-cockpit': { label: 'Câmera interna', hint: 'No jogo, a tecla V passa para esta vista.' },
  'camera-hood': { label: 'Câmera do capô', hint: 'No jogo, a tecla V passa para esta vista.' },
  'headlight-left': { label: 'Farol esquerdo', pair: 'headlight-right', hint: 'Brilho aceso à noite com o motor ligado.' },
  'headlight-right': { label: 'Farol direito', pair: 'headlight-left', hint: 'Brilho aceso à noite com o motor ligado.' },
  'taillight-left': { label: 'Lanterna esquerda', pair: 'taillight-right', hint: 'Brilho vermelho à noite e ao frear.' },
  'taillight-right': { label: 'Lanterna direita', pair: 'taillight-left', hint: 'Brilho vermelho à noite e ao frear.' },
  'indicator-front-left': { label: 'Pisca dianteiro esquerdo', pair: 'indicator-front-right', hint: 'Marque a lente do pisca na carroceria.' },
  'indicator-front-right': { label: 'Pisca dianteiro direito', pair: 'indicator-front-left', hint: 'Marque a lente do pisca na carroceria.' },
  'indicator-rear-left': { label: 'Pisca traseiro esquerdo', pair: 'indicator-rear-right', hint: 'Marque a lente do pisca na lanterna traseira.' },
  'indicator-rear-right': { label: 'Pisca traseiro direito', pair: 'indicator-rear-left', hint: 'Marque a lente do pisca na lanterna traseira.' },
  exhaust: { label: 'Escapamento', hint: 'Fumaça com o motor ligado.' }
};
const VS_FINISHES = { '': 'Como no modelo', solid: 'Opaco (não é vidro)', paint: 'Pintura do carro', glass: 'Vidro' };

/* ---------- busca ---------- */
const vsFold = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function vsFilterTree(tree, query) {
  const words = vsFold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return;
  for (const node of tree.querySelectorAll('.vs-node')) {
    const group = node.closest('details')?.dataset.group || '', text = vsFold(node.textContent + ' ' + group);
    node.hidden = !words.every(word => text.includes(word));
  }
  for (const group of tree.querySelectorAll('details')) {
    group.hidden = !group.querySelector('.vs-node:not([hidden])');
    group.open = true;
    delete group.dataset.group;                     // aberto por causa da busca: não vira preferência
  }
  if (!tree.querySelector('.vs-node:not([hidden])')) tree.append(el('p', { role: 'status' }, 'Nada encontrado.'));
}

/* ---------- barra de exibição sobre o visor (só muda a visualização) ---------- */
function vsWorkshopTools(view, hooks) {
  let collision = false;
  const part = () => { const key = hooks.selected(); return key === 'body' || key === 'door' || vsIsWheel(key) || view.nodes.has(key) ? key : ''; };
  const toggle = (name, label, title, read, write) => {
    const button = el('button', { type: 'button', 'data-tool': name, title, 'aria-pressed': 'false', onclick: () => { write(!read()); update(); } }, label);
    button.vsRead = read;
    return button;
  };
  const action = (name, label, title, run) => el('button', { type: 'button', 'data-tool': name, title, onclick: () => { run(); update(); } }, label);
  const isolate = toggle('solo', 'Isolar', 'Mostra só a peça selecionada', () => !!view.display.solo, on => {
    if (on && !part()) return hooks.error('Selecione uma peça, roda, porta ou a carroceria para isolar.');
    view.setDisplay({ solo: on ? part() : '' });
  });
  const hide = action('hide', 'Ocultar', 'Oculta a peça selecionada (só no visor)', () => {
    if (!part()) return hooks.error('Selecione uma peça, roda, porta ou a carroceria para ocultar.');
    view.display.hidden.add(part());
    view.setDisplay({});
  });
  const showAll = action('show-all', 'Mostrar tudo', 'Desfaz isolar e ocultar', () => { view.display.hidden.clear(); view.setDisplay({ solo: '' }); });
  const snap = el('select', { 'aria-label': 'Encaixe', title: 'Encaixe do gizmo e dos cliques' },
    [[0, 'Sem encaixe'], [.01, '1 cm · 5°'], [.05, '5 cm · 15°'], [.1, '10 cm · 45°']].map(([value, label]) => el('option', { value }, label)));
  snap.addEventListener('change', () => view.setSnap(Number(snap.value)));
  const toggles = [
    toggle('wire', 'Wireframe', 'Malha em arame', () => view.display.wire, on => view.setDisplay({ wire: on })),
    toggle('ghost', 'Transparente', 'Carro translúcido para ver pivôs e âncoras', () => view.display.ghost, on => view.setDisplay({ ghost: on })),
    toggle('ortho', 'Ortográfica', 'Sem perspectiva (Frente, Lado e Topo ficam em escala)', () => view.display.ortho, on => view.setOrtho(on)),
    toggle('collision', 'Colisão', 'Círculos que o jogo usa para colidir', () => collision, on => { collision = on; hooks.collision(on); }),
    toggle('measure', 'Medir', 'Clique em dois pontos do veículo', () => view.display.measure, on => view.setMeasure(on)),
    isolate
  ];
  const element = el('div', { class: 'vs-tools', role: 'toolbar', 'aria-label': 'Exibição' }, toggles, hide, showAll, snap);
  function update() {
    for (const button of toggles) button.setAttribute('aria-pressed', String(button.vsRead()));
    showAll.disabled = !view.display.solo && !view.display.hidden.size;
  }
  update();
  return { element, update };
}

/* ---------- colisão ---------- */
/* o que o jogo calcula (applyVehDims) com os ajustes do rascunho; sem eles, o automático */
function vsCollider(type, colliders) {
  const car = {};
  applyVehDims(car, { ...type.sourceMan, colliders: colliders || undefined, handling: null });
  return { cr: car.cr, hl: car.hl };
}
function vsRenderCollision(container, ctx, ui) {
  const { type, draft } = ctx, own = draft.state.colliders || {}, auto = vsCollider(type, null), used = vsCollider(type, own);
  const { dims } = type.sourceMan;
  ui.title('Colisão', draft.state.colliders ? 'Origem: definição do veículo' : 'Origem: automática (pelas medidas do modelo)');
  const field = (label, name, min, max, value, original) => container.append(vsFields({
    label, unit: 'm', min, max, disabled: ctx.busy, values: [vsRound(value)], original: [vsRound(original)], onError: ctx.error,
    onChange: (index, next) => ctx.change(() => draft.setCollider(name, next)),
    onReset: () => ctx.change(() => draft.setCollider(name, null)) }));
  field('Raio dos círculos', 'radius', .1, 10, used.cr, auto.cr);
  field('Meio comprimento', 'halfLength', 0, 30, used.hl, own.radius === undefined ? auto.hl : Math.max(0, dims.len / 2 - used.cr));
  const circles = carCircles({ x: 0, z: 0, h: 0, ...used }).length;
  container.append(el('p', { class: 'vs-point' }, circles + ' círculos · área de colisão ' + fmtNum(2 * (used.hl + used.cr)) + ' × ' + fmtNum(2 * used.cr) + ' m'),
    el('p', {}, 'Medidas do modelo: ' + fmtNum(dims.len) + ' × ' + fmtNum(dims.width) + ' m (comprimento × largura).'),
    el('small', {}, 'O jogo colide com círculos no plano, centrados no eixo do veículo. Salve e teste para sentir o efeito.'),
    ui.button('Ver de cima', ctx.lookFromTop),
    ui.button('Voltar ao automático', () => ctx.change(() => { draft.state.colliders = null; }), !draft.state.colliders));
}

/* ---------- âncoras ---------- */
/* posição que o jogo usa quando a âncora não está marcada (null = sem efeito até marcar) */
function vsAnchorDefault(type, name) {
  const man = type.sourceMan, seats = man.seats;
  if (name !== 'seat-driver') return null;
  if (man.kind === 'bike') {
    const rear = Math.min(...man.wheels.map(wheel => wheel.pos[2]));
    return seats?.driver ? [seats.driver[0], seats.driver[1], vsRound(seats.driver[2] - .3)] : [0, .8, vsRound(rear + .55)];
  }
  return seats?.driver || GENERIC_DRIVER_SEAT;
}
/* ponto de partida para uma âncora nova, pelas medidas do modelo e pelo banco */
function vsAnchorSuggestion(type, draft, name) {
  const man = type.sourceMan, { dims } = man, center = man.centerX || 0;
  const seat = draft.state.anchors['seat-driver']?.pos || vsAnchorDefault(type, 'seat-driver');
  const side = name.endsWith('left') ? 1 : -1, wheel = draft.state.repair.steering;
  const point = (x, y, z) => [x, y, z].map(vsRound);
  if (name === 'seat-driver') return seat;
  if (name === 'seat-passenger') return man.seats?.passenger || draft.mirrorPoint(seat);
  if (name === 'entry-driver') return point(man.kind === 'bike' ? .95 : vsCollider(type, draft.state.colliders).cr + .5, 0, seat[2]);
  if (name.startsWith('hand-')) {
    return wheel ? point(wheel.pivot[0] + side * .17, wheel.pivot[1] + .04, wheel.pivot[2])
      : point(seat[0] + side * .18, seat[1] + .32, seat[2] + .42);
  }
  if (name.startsWith('foot-')) return point(seat[0] + side * .13, seat[1] - .42, seat[2] + .68);
  if (name === 'camera-cockpit') return point(seat[0], seat[1] + .68, seat[2] + .08);
  if (name === 'camera-hood') return point(center, dims.height * .82, dims.len * .18);
  if (name.startsWith('headlight')) return point(center + side * dims.width * .32, dims.height * .42, dims.len / 2);
  if (name.startsWith('taillight')) return point(center + side * dims.width * .32, dims.height * .5, -dims.len / 2);
  return point(center - dims.width * .28, .35, -dims.len / 2);
}
function vsRenderAnchor(container, ctx, ui) {
  const { type, draft } = ctx, name = ctx.selected.slice(7), anchor = VS_ANCHORS[name];
  const own = draft.state.anchors[name]?.pos, base = vsAnchorDefault(type, name);
  ui.title(anchor.label, own ? 'Origem: definição do veículo' : base ? 'Origem: modelo' : 'Não marcada');
  container.append(el('p', {}, anchor.hint));
  const set = pos => ctx.change(() => draft.setAnchor(name, pos));
  const value = own || base;
  if (value) {
    container.append(vsFields({ label: 'Posição', unit: 'm', min: -100, max: 100, axes: ['X', 'Y', 'Z'], disabled: ctx.busy, onError: ctx.error,
      values: value.map(vsRound), original: (base || value).map(vsRound),
      onChange: (index, next) => { const pos = [...value]; pos[index] = next; set(pos); }, onReset: () => set(null) }));
  }
  container.append(ui.button('Marcar pelo clique', () => ctx.pick('Clique no veículo onde fica: ' + anchor.label + '.', point => draft.setAnchor(name, point))));
  if (!own) container.append(ui.button(base ? 'Ajustar a partir daqui' : 'Criar na posição sugerida', () => set(vsAnchorSuggestion(type, draft, name))));
  if (anchor.pair) {
    container.append(ui.button('Copiar para o outro lado', () => ctx.change(() => draft.setAnchor(anchor.pair, draft.mirrorPoint(own))), !own));
  }
  container.append(ui.button('Remover marcação', () => set(null), !own),
    el('small', {}, 'Salve e use "Testar veículo" para ver no jogo.'));
}

/* ---------- volante (gira no jogo com o esterço) e abertura da porta ---------- */
const vsSteeringName = /steer|volante/i;
/* peças da carroceria separadas no visor que formam o volante */
const vsSteeringKeys = (view, steering) => [...view.nodes.keys()].filter(key => {
  const node = view.nodes.get(key).userData.node;
  return (steering?.ranges || []).some(r => r.mesh === node.mesh && r.start === node.start && r.count === node.count);
});
/* centro e inclinação estimados pelos vértices: a normal do aro é a direção em que a nuvem é mais "fina" */
function vsSteeringShape(view, keys) {
  const points = [], v = new THREE.Vector3();
  for (const key of keys) {
    const mesh = view.nodes.get(key), position = mesh.geometry.attributes.position, pivot = new THREE.Vector3().fromArray(mesh.userData.at);
    for (let i = 0; i < position.count; i++) points.push(v.fromBufferAttribute(position, i).clone().add(pivot));
  }
  const center = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3());
  let yy = 0, yz = 0, zz = 0;
  for (const p of points) { const y = p.y - center.y, z = p.z - center.z; yy += y * y; yz += y * z; zz += z * z; }
  const angle = .5 * Math.atan2(2 * yz, yy - zz);                       // eixo de maior espalhamento no plano YZ (a partir de Y)
  const tilt = Math.abs(THREE.MathUtils.radToDeg(angle));
  return { pivot: center.toArray().map(vsRound), tilt: points.length && tilt <= 80 ? vsRound(Math.round(tilt)) : VEH_STEER_TILT };
}
/* marca ou desmarca peças como volante; centro e inclinação são recalculados */
function vsSetSteering(view, draft, keys) {
  if (!keys.length) return draft.setSteering(null);
  const ranges = keys.map(key => { const { mesh, start, count, verts } = view.nodes.get(key).userData.node; return { mesh, start, count, verts }; });
  draft.setSteering({ ranges, ...vsSteeringShape(view, keys), ratio: draft.state.repair.steering?.ratio ?? VEH_STEER_RATIO });
}
function vsDoorAngleField(container, ctx) {
  const door = ctx.draft.current('door');
  if (!door) return;
  container.append(vsFields({ label: 'Abertura da porta', unit: '°', min: 20, max: 110, disabled: ctx.busy, onError: ctx.error,
    values: [door.angle], original: [ctx.draft.original('door').angle],
    onChange: (index, value) => ctx.edit('door', edit => { edit.angle = value; }),
    onReset: () => ctx.edit('door', edit => { edit.angle = ctx.draft.original('door').angle; }) }));
}
function vsRenderInteraction(container, ctx, ui) {
  const { draft, view } = ctx, steering = draft.state.repair.steering;
  ui.title('Volante e portas', steering ? 'Volante marcado' : 'Volante não marcado');
  const mark = keys => ctx.change(() => vsSetSteering(view, draft, keys));
  if (steering) {
    const keys = vsSteeringKeys(view, steering);
    container.append(el('p', {}, 'Peças: ' + (keys.map(key => draft.label(key).name || view.nodeInfo(key).name).join(', ') || steering.ranges.length + ' faixa(s) do modelo') + '.'));
    const field = (label, unit, min, max, name, axes) => container.append(vsFields({ label, unit, min, max, axes, disabled: ctx.busy, onError: ctx.error,
      values: [steering[name]].flat(), original: [steering[name]].flat(),
      onChange: (index, value) => ctx.change(() => {
        const next = vsCopy(steering);
        if (axes) next[name][index] = value; else next[name] = value;
        draft.setSteering(next);
      }) }));
    field('Centro', 'm', -30, 30, 'pivot', ['X', 'Y', 'Z']);
    field('Inclinação da coluna', '°', 0, 90, 'tilt');
    field('Giro (vezes o esterço das rodas)', '×', 0, 15, 'ratio');
    const slider = el('input', { type: 'range', min: -.55, max: .55, step: .01, 'aria-label': 'Prévia do volante' });
    slider.addEventListener('input', () => ctx.setSteerPreview(-Number(slider.value)));
    slider.value = -ctx.steerPreview;
    container.append(el('label', {}, 'Prévia (esquerda / direita)', slider),
      ui.button('Remover volante', () => mark([])));
  } else {
    const found = [...view.nodes.keys()].filter(key => {
      const node = view.nodes.get(key).userData.node;
      return node.mesh === 'body' && node.count > 20 && vsSteeringName.test(node.name);
    });
    container.append(el('p', {}, view.nodes.size ? 'Selecione a peça do volante na árvore e use "Usar como volante".'
      : 'Este modelo não tem peças separadas, então o volante não pode girar.'),
    ui.button(found.length ? 'Usar as peças chamadas volante (' + found.length + ')' : 'Nenhuma peça chamada volante', () => mark(found), !found.length));
  }
  vsDoorAngleField(container, ctx);
  container.append(el('small', {}, 'Entrada, mãos, pés, câmeras, luzes e escapamento ficam em "Âncoras".'));
}

/* ---------- materiais ---------- */
function vsMaterialLabel(type, index) {
  const m = type.sourceMan.materials[index];
  return 'Material ' + (index + 1) + ' · ' + (m.tex || 'cor ' + m.color.join(' ')) + (m.glass ? ' (vidro)' : m.paint ? ' (pintura)' : '');
}
const vsHex = color => '#' + color.map(v => v.toString(16).padStart(2, '0')).join('');
function vsRenderMaterial(container, ctx, ui) {
  const { type, draft } = ctx, index = Number(ctx.selected.slice(9)), list = type.sourceMan.materials, material = list[index];
  if (!material) return;
  const own = draft.state.repair.materials?.[index] || {}, result = vehicleMaterialEdit(list, index, own.tex === undefined ? null : own);
  const set = patch => ctx.change(() => draft.setMaterial(index, patch));
  ui.title(vsMaterialLabel(type, index), own.tex === undefined ? 'Origem: modelo' : 'Origem: ajuste salvo');
  container.append(el('p', {}, 'Em destaque no visor. Clique no carro para identificar o material de outra parte.'),
    ui.select('Acabamento', Object.entries(VS_FINISHES), own.finish || '', finish => set({ finish })),
    ui.select('Usar a aparência de', [['', 'O próprio material'], ...list.map((m, i) => [String(i), vsMaterialLabel(type, i)]).filter(([i]) => Number(i) !== index)],
      own.like === undefined ? '' : String(own.like), like => set({ like: like === '' ? undefined : Number(like) })));
  const color = el('input', { type: 'color', 'aria-label': 'Cor do material', value: vsHex(result.color), disabled: ctx.busy || !!result.glass });
  color.addEventListener('change', () => set({ color: [1, 3, 5].map(at => parseInt(color.value.slice(at, at + 2), 16)) }));
  container.append(el('label', {}, 'Cor', color),
    el('small', {}, result.glass ? 'O vidro usa a cor e a transparência padrão do jogo.' : result.paint ? 'No trânsito a pintura recebe cores sorteadas.' : 'A cor multiplica a textura, se houver.'),
    ui.button('Restaurar material', () => set(null), own.tex === undefined));
}
/* atalhos no inspetor da peça: o material clicado no visor */
function vsMaterialShortcuts(container, ctx, ui) {
  const index = ctx.lastMaterial;
  if (ctx.type.sourceMan.materials?.[index]) {
    container.append(ui.button('Material clicado: ' + vsMaterialLabel(ctx.type, index), () => ctx.select('material:' + index)));
  }
}

/* ---------- peça do modelo: nome, grupo, pivô e simetria ---------- */
function vsRenderPartExtras(container, ctx, ui, property) {
  const { draft, view, selected: key } = ctx, info = view.nodeInfo(key), own = draft.label(key);
  const text = (label, value, placeholder, field, attrs) => {
    const input = el('input', { type: 'text', 'aria-label': label, maxlength: 60, placeholder, disabled: ctx.busy, ...attrs });
    input.value = value || '';
    input.addEventListener('change', () => ctx.change(() => draft.setLabel(key, { [field]: input.value })));
    return el('label', {}, label, input);
  };
  const groups = new Set([...VS_GROUPS, ...Object.values(draft.state.repair.labels || {}).map(label => label.group).filter(Boolean)]);
  container.append(text('Nome na árvore', own.name, info.name, 'name'),
    text('Grupo na árvore', own.group, vsAutoGroup(info.name), 'group', { list: 'vsGroupList' }),
    el('datalist', { id: 'vsGroupList' }, [...groups].map(name => el('option', { value: name }))));
  if (info.mesh === 'body') {
    const keys = vsSteeringKeys(view, draft.state.repair.steering), on = keys.includes(key);
    container.append(ui.button(on ? 'Tirar do volante' : 'Usar como volante',
      () => ctx.change(() => vsSetSteering(view, draft, on ? keys.filter(k => k !== key) : [...keys, key]))));
  }
  const setPivot = (e, pivot) => { e.pivot = pivot; };
  property('Pivô', 'm', -30, 30, 'pivot', { write: setPivot });
  const other = draft.oppositePart(key, [...view.nodes.keys()]);
  container.append(
    ui.button('Pivô pelo clique', () => ctx.pick('Clique no ponto em torno do qual a peça deve girar.', point => draft.store(key, { ...draft.current(key), pivot: point }))),
    ui.button(other ? 'Espelhar em ' + (draft.label(other).name || view.nodeInfo(other).name) : 'Sem peça oposta',
      () => ctx.change(() => draft.mirrorPart(key, other)), !other));
}
