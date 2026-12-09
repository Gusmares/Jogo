/* NEON ENGINE — painéis do editor: biblioteca, cena, propriedades, barra de ferramentas, planta da cidade, importar DFF e gerar .exe. */
'use strict';
const $e = id => document.getElementById(id);
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v === undefined || v === null || v === false) continue; if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'text') n.textContent = v; else n.setAttribute(k, v === true ? '' : v); }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c)));
  return n;
}
const fmtNum = v => (Math.round(v * 100) / 100).toString().replace('.', ',');

/* ---------------- miniaturas (um renderizador pequeno só para isso) ---------------- */
const TH = { r: null, scene: null, cam: null, cache: new Map(), queue: [], busy: false };
function thumbInit() {
  if (TH.r) return; const c = document.createElement('canvas'); c.width = 160; c.height = 120;
  TH.r = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true }); TH.r.outputEncoding = renderer.outputEncoding; TH.r.setClearColor(0x000000, 0);
  TH.scene = new THREE.Scene(); TH.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a5f66, 0.95)); const d = new THREE.DirectionalLight(0xffffff, 0.9); d.position.set(3, 5, 4); TH.scene.add(d);
  TH.cam = new THREE.PerspectiveCamera(32, 4 / 3, 0.05, 2000);
}
function thumbOf(key, make) {
  if (TH.cache.has(key)) return Promise.resolve(TH.cache.get(key));
  return new Promise(ok => { TH.queue.push({ key, make, ok }); thumbPump(); });
}
async function thumbPump() {
  if (TH.busy) return; TH.busy = true; thumbInit();
  while (TH.queue.length) {
    const j = TH.queue.shift(); let url = '', obj;
    try {
      obj = await j.make();
      const textures = new Set();
      if (typeof vehicleTextureReady !== 'undefined') obj.traverseVisible(node => {
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          const ready = material?.map && vehicleTextureReady.get(material.map);
          if (ready) textures.add(ready);
        }
      });
      await Promise.all(textures);
      TH.scene.add(obj); obj.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(obj), c = bb.getCenter(new THREE.Vector3()), r = Math.max(0.3, bb.getSize(new THREE.Vector3()).length() / 2);
      const dist = r / Math.sin(16 * DEG) * 1.02; TH.cam.position.set(c.x + dist * 0.62, c.y + dist * 0.42, c.z + dist * 0.66); TH.cam.lookAt(c); TH.cam.near = dist / 50; TH.cam.far = dist * 4; TH.cam.updateProjectionMatrix();
      TH.r.render(TH.scene, TH.cam); url = TH.r.domElement.toDataURL('image/png');
    } catch (e) { console.warn('miniatura', j.key, e); }
    finally { if (obj) TH.scene.remove(obj); }
    TH.cache.set(j.key, url); j.ok(url);
  }
  TH.busy = false;
}

/* ---------------- biblioteca ---------------- */
let libTab = 'model';
const VEHICLE_CATALOG_GROUPS = {
  standard: 'Carros de rua', sport: 'Esportivos', service: 'Veículos de serviço',
  truck: 'Caminhões', bus: 'Ônibus', motorcycle: 'Motos', other: 'Outros veículos'
};
const KIND_NAME = { car: 'Carros', bike: 'Motos', bus: 'Ônibus e caminhões', object3d: 'Modelos 3D importados (FBX, GLB, OBJ…)', object: 'Objetos do GTA SA (DFF)', prop: 'Armas e acessórios' };
function libItems() {
  const q = $e('edLibSearch').value.trim().toLowerCase(), m = s => !q || s.toLowerCase().includes(q);
  const kinds = libTab === 'model' ? ['object3d', 'object', 'prop'] : ['car', 'bike', 'bus'];
  const group = model => {
    if (libTab !== 'vehicle') return model.cat || KIND_NAME[model.kind] || model.kind;
    if (model.id.startsWith('gtav_')) return 'Novos modelos de veículos';
    return VEHICLE_CATALOG_GROUPS[model.catalogClass || 'other'] || VEHICLE_CATALOG_GROUPS.other;
  };
  const compareGroup = libTab === 'vehicle'
    ? (a, b) => group(a).localeCompare(group(b), 'pt-BR')
    : (a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || String(a.cat || '').localeCompare(String(b.cat || ''));
  return ED.models.filter(x => kinds.includes(x.kind) && m(x.name + ' ' + x.id + ' ' + group(x))).sort((a, b) => compareGroup(a, b) || a.name.localeCompare(b.name, 'pt-BR')).map(x => ({ key: 'm:' + x.id, cat: group(x), name: x.name, sub: libTab === 'vehicle' ? null : x.id,
    tpl: x.kind === 'object3d' ? { type: 'gltf', ref: x.id } : libTab === 'model' ? { type: 'model', ref: x.id } : { model: x.id },
    thumb: () => x.kind === 'object3d' ? mapLoadGLB(x.id).then(s => s.clone(true)) : loadVehicleType(x.id).then(t => libTab === 'vehicle' || x.kind !== 'object' && x.kind !== 'prop' ? makeVehicleMesh(t, 0x9aa4ae) : new THREE.Mesh(t.geo.body, t.mats)) }));
}
function renderLib() {
  const box = $e('edLib'); box.textContent = '';
  const items = libItems(); let cat = null, grid = null;
  if (!items.length) box.append(el('p', { class: 'ed-empty' }, libTab === 'model' ? 'Nenhum modelo importado ainda. Use "Importar" (FBX, GLB, OBJ, DAE, STL… ou DFF do GTA SA).' : 'Nada encontrado.'));
  const io = new IntersectionObserver(ents => ents.forEach(en => { if (!en.isIntersecting) return; io.unobserve(en.target); const it = en.target.__it;
    thumbOf(it.key, it.thumb).then(u => { if (u) en.target.querySelector('.th').style.backgroundImage = 'url(' + u + ')'; }); }), { root: box });
  for (const it of items) {
    if (it.cat !== cat) { cat = it.cat; box.append(el('h4', {}, cat)); grid = el('div', { class: 'ed-grid' }); box.append(grid); }
    const b = el('button', { class: 'ed-item' + (ED.placing && ED.placing.tpl.__key === it.key ? ' on' : ''), title: it.name + (it.sub ? ' (' + it.sub + ')' : ''), onclick: () => { it.tpl.__key = it.key; edStartPlacing(it.tpl); renderLib(); } },
      el('span', { class: 'th' }), el('span', { class: 'nm' }, it.name));
    b.__it = it; grid.append(b); io.observe(b);
  }
}

/* ---------------- cena (lista) ---------------- */
const layerKinds = {
  spawn: ['Partida', 'M12 22V3m0 1h9l-3 4 3 4h-9'],
  vehicle: ['Veículo', 'M5 11l2-5h10l2 5 2 2v5h-3v2h-3v-2H9v2H6v-2H3v-5zM5 11h14M6 15h2m8 0h2'],
  road: ['Via', 'M4 21Q4 11 14 11t6-8M11 21q0-4 6-4t4-4'],
  object: ['Objeto', 'm12 3 8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9'],
  world: ['Original', 'm12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5']
};
let layerRows = [], layerAnchor = null, layerTransient = null;
function layerText(text) {
  return text.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function selectLayer(id, event) {
  const anchor = ED.selection.has(layerAnchor) ? layerAnchor : ED.sel;
  const start = layerRows.findIndex(row => row.id === anchor);
  const end = layerRows.findIndex(row => row.id === id);
  if (event.shiftKey && start >= 0 && end >= 0) {
    layerAnchor = anchor;
    edSelect(id, layerRows.slice(Math.min(start, end), Math.max(start, end) + 1).map(row => row.id));
  } else if (event.ctrlKey || event.metaKey) {
    const ids = new Set(ED.selection);
    if (ids.has(id)) ids.delete(id); else ids.add(id);
    layerAnchor = ids.has(id) ? id : null;
    edSelect(id, [...ids]);
  } else {
    layerAnchor = id;
    edSelect(id);
  }
}
function paintLayerSelection() {
  for (const row of $e('edOutliner').querySelectorAll('[data-layer]')) {
    row.setAttribute('aria-pressed', ED.selection.has(row.dataset.layer));
  }
  const count = ED.selection.size;
  const visible = layerRows.filter(row => ED.selection.has(row.id)).length;
  $e('edOutDelete').disabled = !count;
  $e('edLayerSelection').textContent = count
    ? count.toLocaleString('pt-BR') + (count === 1 ? ' selecionado' : ' selecionados') + (visible < count ? ' · ' + (count - visible) + ' fora do filtro' : '')
    : 'Shift + clique seleciona um intervalo';
}
function transientLayer() {
  return isW(ED.sel) && !ED.map.world[ED.sel.slice(2)] ? ED.sel : null;
}
function renderOutliner() {
  const box = $e('edOutliner'), top = box.scrollTop;
  const query = layerText($e('edOutSearch').value.trim()), category = $e('edOutKind').value;
  const rows = [];
  const add = (id, name, kind, tag = layerKinds[kind][0], deleted = false) => rows.push({id, name, kind, tag, deleted});
  if (ED.map.spawn) add('spawn', 'Ponto de partida', 'spawn');
  for (const d of ED.map.vehicles) add(d.id, edLabel(d), 'vehicle');
  for (const d of ED.map.objects) {
    const kind = d.ref === 'via-spline' ? 'road' : 'object';
    add(d.id, edLabel(d), kind, kind === 'road' ? 'Via modular' : ['model', 'gltf'].includes(d.type) ? 'Modelo 3D' : MAP_PREFABS[d.ref]?.cat);
  }
  layerTransient = transientLayer();
  if (layerTransient) add(layerTransient, edLabel(null, layerTransient), 'world');
  for (const [wid, ov] of Object.entries(ED.map.world)) {
    const id = 'w:' + wid;
    add(id, edLabel(null, id), 'world', ov.del ? 'Original · apagado' : 'Original · alterado', !!ov.del);
  }
  layerRows = rows.filter(row => (!category || row.kind === category) && (!query || layerText(row.name + ' ' + row.id + ' ' + row.tag).includes(query)));
  $e('edCount').textContent = layerRows.length.toLocaleString('pt-BR') + (layerRows.length === rows.length ? ' itens' : ' de ' + rows.length.toLocaleString('pt-BR'));
  $e('edOutSelectAll').disabled = !layerRows.length;
  const fragment = document.createDocumentFragment();
  for (const { id, name, kind, tag, deleted } of layerRows) {
    const icon = el('span', { class: 'ed-layer-icon', 'aria-hidden': 'true' });
    icon.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + layerKinds[kind][1] + '"/></svg>';
    const row = el('button', { type: 'button', class: 'ed-layer-row', 'data-layer': id, 'data-kind': kind, 'data-deleted': deleted ? 'true' : null, title: name + ' · ' + tag + ' · ' + id,
      onclick: event => selectLayer(id, event), ondblclick: event => { if (!event.shiftKey && !event.ctrlKey && !event.metaKey) edFocus(); } },
      icon, el('span', { class: 'ed-layer-name' }, name), el('small', {}, tag));
    fragment.append(row);
  }
  if (!layerRows.length) fragment.append(el('p', { class: 'ed-empty' }, 'Nenhuma camada neste filtro.'));
  box.replaceChildren(fragment);
  box.scrollTop = top;
  paintLayerSelection();
}

/* ---------------- propriedades ---------------- */
function numField(label, value, onInput, o) {
  o = o || {}; const inp = el('input', { type: 'number', step: o.step || 0.1, min: o.min, max: o.max, value: Math.round(value * 1000) / 1000 });
  inp.addEventListener('focus', () => edBegin()); inp.addEventListener('input', () => { const v = parseFloat(inp.value); if (isFinite(v)) onInput(v); });
  inp.addEventListener('change', () => edCommit()); inp.addEventListener('blur', () => edCommit());
  // arrastar o rótulo muda o valor (como nos editores de jogo)
  const lab = el('label', { class: 'drag', title: 'Arraste para ajustar' }, label);
  lab.addEventListener('pointerdown', e => { e.preventDefault(); edBegin(); const x0 = e.clientX, v0 = parseFloat(inp.value) || 0, st = o.step || 0.1; lab.setPointerCapture(e.pointerId);
    const mv = ev => { let v = v0 + Math.round((ev.clientX - x0) / 4) * st * (ev.shiftKey ? 10 : 1); if (o.min !== undefined) v = Math.max(o.min, v); if (o.max !== undefined) v = Math.min(o.max, v); v = Math.round(v * 1000) / 1000; inp.value = v; onInput(v); };
    const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); edCommit(); renderInspector(); };
    lab.addEventListener('pointermove', mv); lab.addEventListener('pointerup', up); });
  return el('div', { class: 'ed-num' }, lab, inp);
}
function vec3Row(title, arr, def0, onSet, o) {
  const v = arr || def0;
  return el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, title), el('div', { class: 'ed-vec' }, ['X', 'Y', 'Z'].map((ax, i) => numField(ax, v[i], x => { const n = (arr || def0).slice(); n[i] = x; onSet(n); }, o))));
}
function field(title, input) { return el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, title), input); }
function check(title, value, onSet, hint) {
  const c = el('input', { type: 'checkbox' }); c.checked = !!value; c.addEventListener('change', () => { edChange(() => onSet(c.checked)); edReconcile(); });
  return el('label', { class: 'ed-check', title: hint || '' }, c, title);
}
function colorInput(value, onSet) {
  const c = el('input', { type: 'color', value: value || '#cccccc' }); c.addEventListener('focus', () => edBegin()); c.addEventListener('input', () => onSet(c.value)); c.addEventListener('change', () => edCommit()); return c;
}
function selectInput(options, value, onSet) {
  const s = el('select', {}, options.map(([v, t]) => el('option', { value: v, selected: v === value }, t))); s.addEventListener('change', () => { edChange(() => onSet(s.value)); edReconcile(); renderInspector(); }); return s;
}
let inspId = null;
function renderInspector() {
  { const a = document.activeElement;                       // digitando num campo: não recria o painel (perderia o cursor)
    if (inspId && inspId === ED.sel && !ED.placing && a && $e('edInspector').contains(a) && (a.type === 'number' || a.type === 'text')) return refreshInspectorNumbers(); }
  const box = $e('edInspector'), id = ED.sel, def = id && edDef(id); inspId = id;
  const rolagem = TT.on ? [box.scrollTop, (box.querySelector('.ed-tintas-lista') || {}).scrollTop || 0] : null;   // escolher uma textura não volta a lista ao começo
  box.textContent = '';
  if (AE.on) return renderAnimPanel(box);
  if (SK.on) return renderSocketPanel(box);
  if (TT.on) { renderTerrainPanel(box); const l = box.querySelector('.ed-tintas-lista'); box.scrollTop = rolagem[0]; if (l) l.scrollTop = rolagem[1]; return; }
  if (VB.on) return renderVegPanel(box);
  if (ED.placing) { box.append(el('p', { class: 'ed-empty' }, 'Colocando: ', el('b', {}, edLabel(ED.placing.def)), '. Clique no mapa. R gira 15°, Shift+clique coloca vários, Esc ou botão direito cancela.')); return; }
  if (ED.selection.size > 1) {
    box.append(el('p', { class: 'ed-empty' }, 'Selecione uma camada para editar suas propriedades.'));
    return;
  }
  if (!def) {
    box.append(el('p', { class: 'ed-empty' }, 'Nada selecionado. Clique num objeto do mapa ou da lista.'),
      el('div', { class: 'ed-actions' }, el('button', { onclick: edSetSpawnHere }, 'Ponto de partida aqui'), el('button', { onclick: () => edSelect('spawn'), disabled: !ED.map.spawn }, 'Ver ponto de partida')),
      el('p', { class: 'ed-hint' }, 'Atalhos: W mover · E girar · R escala · G assentar no chão · Ctrl+D duplicar · Del apagar · Ctrl+Z desfazer · T vista de cima · X grade · F5 testar.'));
    return;
  }
  const kind = edKind(id), upd = fn => { fn(); edUpdated(id); };
  if (kind === 'world') return renderWorldInspector(box, id);
  box.append(el('div', { class: 'ed-insp-head' }, el('b', {}, edLabel(def)), el('small', {}, kind === 'object' ? (def.type === 'model' ? 'modelo · ' + def.ref : 'objeto · ' + def.ref) : kind === 'vehicle' ? 'gerador de carro' : 'onde o jogador começa')));
  if (kind !== 'spawn') { const n = el('input', { type: 'text', value: def.name || '', placeholder: edLabel(Object.assign({}, def, { name: '' })) });
    n.addEventListener('focus', () => edBegin()); n.addEventListener('input', () => { def.name = n.value || undefined; if (!def.name) delete def.name; }); n.addEventListener('change', () => { edCommit(); renderOutliner(); }); box.append(field('Nome', n)); }
  box.append(vec3Row('Posição', def.pos, [0, 0, 0], v => upd(() => { def.pos = v; }), { step: 0.1 }));
  if (kind === 'object') {
    box.append(vec3Row('Rotação °', def.rot, [0, 0, 0], v => upd(() => { def.rot = v; }), { step: 1 }));
    box.append(vec3Row('Escala', def.scale, [1, 1, 1], v => upd(() => { def.scale = v; }), { step: 0.05, min: 0.01 }));
    const F = def.type === 'prefab' && MAP_PREFABS[def.ref];
    if (F && Object.keys(F.params).length) {
      box.append(el('h4', {}, 'Parâmetros'));
      const p = mapParams(def), setP = (k, v) => { def.p = Object.assign({}, def.p || {}, { [k]: v }); };
      const names = { w: 'Largura (m)', h: 'Altura (m)', d: 'Profundidade (m)', r: 'Raio (m)', lados: 'Lados', andares: 'Andares', mat: 'Material', color: 'Cor', telhado: 'Telhado', copa: 'Copa' };
      for (const [k, spec] of Object.entries(F.params)) {
        if (Array.isArray(spec)) box.append(el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, names[k] || k), numField('↔', p[k], v => upd(() => setP(k, v)), { min: spec[1], max: spec[2], step: spec[3] })));
        else if (k === 'mat') box.append(field(names[k], selectInput(Object.entries(MAP_SURFACES).map(([v, s]) => [v, s.name]), p[k], v => setP(k, v))), el('div', { class: 'ed-actions' }, el('button', { onclick: openMaterials }, 'Mais materiais…')), mlAjustesUI(p[k], false) || '');
        else box.append(field(names[k] || k, colorInput(p[k], v => upd(() => setP(k, v)))));
      }
    }
    if (def.ref === 'via-spline' && def.p && def.p.tipo === 'terra') box.append(el('h4', {}, 'Chão'), chaoEstradaUI(), chaoBuracosUI());
    if (def.ref === 'via-spline') renderSinaisSection(box, def);
    const f = mapFlags(def);
    box.append(el('h4', {}, 'No jogo'), el('div', { class: 'ed-checks' },
      check('Colide', f.solid, v => { def.solid = v; }, def.type === 'gltf' && !def.veg ? 'Colisão automática pela forma do modelo' : 'Carros e pessoas batem nele (caixa alinhada aos eixos)'),
      f.surf ? check('Pisável', f.walk, v => { def.walk = v; }, 'Carros e pessoas andam por cima (rampas e pisos)') : null));
    const raizSel = def.type === 'gltf' && !def.veg && !def.batch ? ED.roots.get(def.id) : null;
    if (raizSel) box.append(el('div', { class: 'ed-checks' }, check('Ajustar o terreno ao modelo', mapTerrenoLigado(raizSel, def), v => { def.terreno = v; }, 'O chão sobe/desce até encostar no modelo. Desligado, ele fica onde está e o terreno é livre.')));
    if (def.type === 'gltf' && !def.veg) box.append(el('div', { class: 'ed-actions' }, el('button', { onclick: () => edVerColisao(def.id) }, 'Ver colisão')));
  }
  if (kind === 'vehicle') {
    const opts = ED.models.filter(m => ['car', 'bike', 'bus'].includes(m.kind)).map(m => [m.id, m.name]);
    box.append(field('Modelo', selectInput(opts, def.model, v => { def.model = v; })),
      el('button', { type: 'button', onclick: () => openVehicleInspector(def.model) }, 'Abrir no Studio'));
    box.append(field('Direção °', numField('↻', def.h || 0, v => upd(() => { def.h = v; }), { step: 5 })));
    const rnd = check('Cor aleatória', !def.color, v => { if (v) delete def.color; else def.color = '#2a6fdb'; });
    box.append(el('div', { class: 'ed-checks' }, rnd), ...(def.color ? [field('Cor', colorInput(def.color, v => upd(() => { def.color = v; })))] : []),
      el('p', { class: 'ed-hint' }, 'No jogo o carro aparece estacionado aqui quando você chega perto, e volta a aparecer depois que você vai embora.'));
  }
  if (kind === 'spawn') {
    box.append(field('Direção °', numField('↻', def.h || 0, v => upd(() => { def.h = v; }), { step: 5 })));
    box.append(el('div', { class: 'ed-actions' }, el('button', { onclick: edSetSpawnHere }, 'Mover para a câmera')));
  }
  box.append(el('div', { class: 'ed-actions' },
    el('button', { onclick: edDrop, title: 'G' }, 'Assentar no chão'), kind !== 'spawn' ? el('button', { onclick: edDuplicate, title: 'Ctrl+D' }, 'Duplicar') : null,
    el('button', { onclick: edFocus, title: 'F' }, 'Focar'), el('button', { class: 'danger', onclick: edDelete, title: 'Del' }, 'Apagar')));
}
/* World Builder: sinalização vertical da via selecionada (def.p.placas) */
function renderSinaisSection(box, def) {
  const placas = (def.p && def.p.placas) || [], pf = typeof ROAD_BEDS !== 'undefined' ? ROAD_BEDS.get(def.id) : null, comp = pf && pf.amostras && pf.amostras.length ? pf.amostras[pf.amostras.length - 1].roadS : 0;
  const nova = renderSinaisSection._n = renderSinaisSection._n || { t: 'pare', lado: 'd', s: Math.round(comp / 2) }, set = lista => edChange(() => { const p = Object.assign({}, def.p || {}); if (lista.length) p.placas = lista; else delete p.placas; def.p = p; });
  box.append(el('h4', {}, 'Sinalização (' + placas.length + ')'));
  placas.forEach((p, i) => box.append(el('div', { class: 'ed-actions' }, el('span', {}, (SINAIS_TIPOS[p.t] || p.t) + ' · ' + Math.round(p.s) + ' m · ' + (p.lado === 'e' ? 'esq.' : 'dir.')), el('button', { class: 'danger', onclick: () => { set(placas.filter((_, k) => k !== i)); edReconcile(); renderInspector(); } }, '×'))));
  const sel = selectInput(Object.entries(SINAIS_TIPOS), nova.t, v => { nova.t = v; }), lado = selectInput([['d', 'Direita'], ['e', 'Esquerda']], nova.lado, v => { nova.lado = v; });
  box.append(field('Placa', sel), field('Lado', lado), el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, 'Posição na via' + (comp ? ' (0–' + Math.round(comp) + ' m)' : '')), numField('m', nova.s, v => { nova.s = v; }, { min: 0, max: Math.max(1, comp), step: 1 })),
    el('div', { class: 'ed-actions' }, el('button', { onclick: () => { if (placas.length >= SINAIS_MAX) return edToast('Máximo de ' + SINAIS_MAX + ' placas por via'); set(placas.concat([{ t: nova.t, s: Math.max(0, Math.min(comp || 1e6, nova.s)), lado: nova.lado }])); edReconcile(); renderInspector(); } }, 'Adicionar placa')));
}
function renderWorldInspector(box, id) {
  const e = WENT.byId.get(id.slice(2)), wid = e.id, ov = () => ED.map.world[wid] || {}, cur = ov();
  const setOv = fn => { const o = JSON.parse(JSON.stringify(ov())); fn(o); for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
    if (o.d && o.d.every(v => v === 0)) delete o.d; if (o.r === 0) delete o.r; if (o.s === 1) delete o.s;
    if (Object.keys(o).length) ED.map.world[wid] = o; else delete ED.map.world[wid]; edReconcile(); };
  box.append(el('div', { class: 'ed-insp-head' }, el('b', {}, e.name), el('small', {}, 'mapa original · ' + wid)));
  if (cur.del) {
    box.append(el('p', { class: 'ed-warn' }, 'Apagado: não aparece no jogo.'), el('div', { class: 'ed-actions' }, el('button', { class: 'primary', onclick: () => edWorldRestore(wid) }, 'Restaurar')));
    return;
  }
  box.append(el('p', { class: 'ed-hint' }, 'Prédio gerado pelo código da cidade. Dá para mover, girar, mudar o tamanho e apagar; a alteração fica salva no mapa.'));
  box.append(vec3Row('Deslocar', cur.d, [0, 0, 0], v => setOv(o => { o.d = v.map(r2); }), { step: 0.5 }));
  box.append(field('Girar °', numField('↻', cur.r || 0, v => setOv(o => { o.r = r2(v); }), { step: 5 })));
  box.append(field('Escala', numField('×', cur.s || 1, v => setOv(o => { o.s = Math.max(0.05, r2(v)); }), { step: 0.05, min: 0.05 })));
  box.append(el('div', { class: 'ed-actions' },
    el('button', { onclick: edDrop, title: 'G' }, 'Assentar no chão'), el('button', { onclick: edFocus, title: 'F' }, 'Focar'),
    Object.keys(cur).length ? el('button', { onclick: () => edWorldRestore(wid) }, 'Restaurar original') : null,
    el('button', { class: 'danger', onclick: edDelete, title: 'Del' }, 'Apagar')));
}
/* bloco que abre e fecha (lembra se estava aberto quando o painel é recriado) */
const ED_ABERTOS = new Set();
function dobra(titulo, ...filhos) {
  const d = el('details', { class: 'ed-dobra' }, el('summary', {}, titulo), ...filhos.filter(Boolean));
  d.open = ED_ABERTOS.has(titulo); d.addEventListener('toggle', () => { if (d.open) ED_ABERTOS.add(titulo); else ED_ABERTOS.delete(titulo); });
  return d;
}
function renderTerrainPanel(box) {
  const pintar = TT.brush === 'paint';
  if (!pintar) TT.ultimoRelevo = TT.brush;
  const usar = k => { TT.brush = k; renderInspector(); };
  const slider = (label, key, min, max, step, unit) => { const v = el('span', { class: 'ed-sv' }, TT[key] + ' ' + unit), r = el('input', { type: 'range', min, max, step, value: TT[key] });
    r.addEventListener('input', () => { TT[key] = +r.value; v.textContent = TT[key] + ' ' + unit; ttRing(); }); return el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, label), el('div', { class: 'ed-slider' }, r, v)); };
  box.append(el('div', { class: 'ed-insp-head' }, el('b', {}, 'Terreno'), el('small', {}, 'B liga/desliga · Esc sai · [ ] tamanho')),
    el('div', { class: 'ed-abas' },
      el('button', { class: pintar ? '' : 'on', onclick: () => usar(TT.ultimoRelevo || 'raise') }, 'Esculpir'),
      el('button', { class: pintar ? 'on' : '', onclick: () => usar('paint') }, 'Pintar')));
  const tamanho = slider('Tamanho', 'radius', 0.5, 240, 0.5, 'm');
  if (pintar) renderPintura(box, tamanho, slider('Força', 'strength', 0.5, 40, 0.5, ''));
  else {
    const mtn = TT.brush !== 'mountain' ? null : el('div', {}, el('h4', {}, 'Montanha procedural'),
      el('div', { class: 'ed-brushes' }, Object.entries({ pico: 'Pico', cordilheira: 'Cordilheira', colina: 'Colina', planalto: 'Planalto' }).map(([k, n]) => el('button', { class: TT.mKind === k ? 'on' : '', onclick: () => { TT.mKind = k; renderInspector(); } }, n))),
      slider('Altura', 'mHeight', 5, 400, 5, 'm'), slider('Rugosidade', 'mRough', 0, 1, 0.05, ''), slider('Semente', 'mSeed', 1, 999, 1, ''), TT.mKind === 'cordilheira' ? slider('Direção', 'mAngle', 0, 180, 5, '°') : null,
      el('p', { class: 'ed-hint' }, 'Um clique carimba uma montanha no tamanho do pincel. Mude a semente para outra forma; Shift cava.'));
    box.append(...[el('div', { class: 'ed-brushes' }, Object.entries(TT_BRUSHES).filter(([k]) => k !== 'paint').map(([k, n]) => el('button', { class: TT.brush === k ? 'on' : '', onclick: () => usar(k) }, n))),
      mtn, tamanho, mtn ? null : slider('Força', 'strength', 0.5, 40, 0.5, 'm/s'),
      dobra('Como esculpir',
        el('p', { class: 'ed-hint' }, 'Segure o botão esquerdo e passe sobre o terreno. Shift inverte (subir ↔ descer). Nivelar usa a altura de onde você começou.'),
        el('p', { class: 'ed-hint' }, 'Pincel de até 16 m trabalha em detalhe fino (meio metro); maior que isso mexe no relevo geral, que as vias acompanham. Abaixo do mar vira água.'),
        el('p', { class: 'ed-hint' }, 'Árvores e grama se acomodam quando o mundo recarrega. Prédios não sobem junto: deixe a cidade plana.')),
      el('div', { class: 'ed-actions' }, el('button', { onclick: ttResetAll }, 'Relevo original'))].filter(Boolean));
  }
  box.append(el('div', { class: 'ed-actions' }, el('button', { class: 'primary', onclick: () => ttSetOn(false) }, 'Concluir')));
}
/* chão que vale para o mapa todo: textura da estrada de chão e grama natural (campos estradaTextura / gramaNatural do mapa) */
function edAplicarChao() {
  const m = ED.map; if (!m) return;
  if (MAPDATA.estradaTextura !== m.estradaTextura || MAPDATA.estradaBuracos !== m.estradaBuracos) { MAPDATA.estradaTextura = m.estradaTextura; MAPDATA.estradaBuracos = m.estradaBuracos; soloPBR.estradaTextura(); }
  if (MAPDATA.gramaNatural !== m.gramaNatural) { MAPDATA.gramaNatural = m.gramaNatural; TerrenoMateriais.refazer(); }
}
function chaoEstradaUI() {
  const opcoes = [['', 'Clara (padrão)'], ...ML.instalados.filter(m => ['Terra', 'Rochas'].includes(mlCategoria(m.nome))).map(m => [m.id, m.nome]), ['vermelha', 'Vermelha (antiga)']];
  const s = el('select', { 'data-chao': 'estrada' }, opcoes.map(([v, t]) => el('option', { value: v, selected: v === (ED.map.estradaTextura || '') }, t)));
  s.addEventListener('change', () => { edChange(() => { if (s.value) ED.map.estradaTextura = s.value; else delete ED.map.estradaTextura; }); edAplicarChao(); });
  return el('div', { class: 'ed-field', title: 'Vale para todas as estradas de chão do mapa' }, el('span', { class: 'ed-lab' }, 'Estrada de chão'), s);
}
function chaoBuracosUI() {
  const valor = () => ED.map.estradaBuracos !== undefined ? ED.map.estradaBuracos : 1, texto = n => n ? Math.round(n * 100) + '%' : 'lisa';
  const v = el('span', { class: 'ed-sv' }, texto(valor())), r = el('input', { type: 'range', min: 0, max: 2, step: 0.1, value: valor(), 'data-chao': 'buracos' });
  r.addEventListener('input', () => { v.textContent = texto(+r.value); });
  r.addEventListener('change', () => { edChange(() => { if (+r.value === 1) delete ED.map.estradaBuracos; else ED.map.estradaBuracos = +r.value; }); edAplicarChao(); });
  return el('div', { class: 'ed-field', title: 'Buracos e ondulações das estradas de chão: o que a suspensão do carro sente no jogo' }, el('span', { class: 'ed-lab' }, 'Buracos'), el('div', { class: 'ed-slider' }, r, v));
}
function chaoGramaUI() {
  const c = el('input', { type: 'checkbox', 'data-chao': 'grama' }); c.checked = ED.map.gramaNatural !== false;
  c.addEventListener('change', () => { edChange(() => { if (c.checked) delete ED.map.gramaNatural; else ED.map.gramaNatural = false; }); edAplicarChao(); });
  return el('label', { class: 'ed-mat-marca', title: 'Espalha Grass 005, Ground 037 e Grass 004 em manchas pelo gramado do mapa' }, c, 'Grama com as texturas baixadas');
}
/* aba Pintar: o que pintar (cartões com nome), o pincel e os ajustes da textura escolhida */
function renderPintura(box, tamanho, forca) {
  const escolher = k => { TT.pMat = k; renderInspector(); };
  const cartao = (k, nome, amostra) => el('button', { class: TT.pMat === k ? 'on' : '', title: nome, 'data-mat': k, onclick: () => escolher(k) }, amostra, el('span', {}, nome));
  const cor = k => el('i', { class: k === 'semCapim' || k === 'limpar' ? 'ed-am-vazio ed-am-' + k : 'ed-am-' + k });
  const lista = el('div', { class: 'ed-tintas ed-tintas-lista' }, ML.instalados.map(m => {
    const c = cartao(m.id, m.nome, el('img', { src: 'assets/materiais/' + m.id + '/' + m.mapas.cor, alt: '', loading: 'lazy' })); c.dataset.nome = m.nome; return c;
  }));
  box.append(...[
    el('h4', {}, 'Pincel'), tamanho, forca,
    el('h4', {}, 'Chão do jogo'),
    el('div', { class: 'ed-tintas ed-tintas-basicas' }, ['terra', 'rocha', 'grama', 'semCapim', 'limpar'].map(k => cartao(k, k === 'semCapim' ? 'Capim' : k === 'limpar' ? 'Apagar' : TT_PAINT_MATS[k], cor(k)))),
    el('h4', {}, 'Texturas 3D (' + ML.instalados.length + ')'),
    ML.instalados.length ? mlFiltro(lista) : el('p', { class: 'ed-hint' }, 'Nenhuma textura ainda.'),
    ML.instalados.length ? lista : null,
    el('div', { class: 'ed-actions' }, el('button', { onclick: openMaterials }, '+ Baixar ou importar')),
    mlAjustesUI(TT.pMat, true),
    el('h4', {}, 'Mapa todo'), chaoEstradaUI(), chaoBuracosUI(), chaoGramaUI(),
    dobra('Como pintar',
      el('p', { class: 'ed-hint' }, 'Escolha um cartão e passe o pincel no chão com o botão esquerdo. Shift apaga. Ctrl+Z desfaz. Vale no jogo ao salvar.'),
      el('p', { class: 'ed-hint' }, 'Terra e rocha também tiram o capim alto. Cada mapa aceita até 8 texturas da biblioteca no chão. A profundidade 3D aparece de perto (até uns 25 m).'))
  ].filter(Boolean));
}
/* o gizmo mexeu: só atualiza os números (sem recriar o painel) */
function refreshInspectorNumbers() {
  const def = ED.sel && edDef(ED.sel); if (!def || inspId !== ED.sel) return renderInspector();
  if (edKind(ED.sel) === 'world') { const w = ED.map.world[ED.sel.slice(2)] || {}, ins = $e('edInspector').querySelectorAll('.ed-num input'), v = (w.d || [0, 0, 0]).concat([w.r || 0, w.s || 1]); ins.forEach((inp, k) => { if (document.activeElement !== inp && v[k] !== undefined) inp.value = v[k]; }); return; }
  const rows = $e('edInspector').querySelectorAll('.ed-vec'), vals = [def.pos, def.rot || [0, 0, 0], def.scale || [1, 1, 1]];
  rows.forEach((r, i) => r.querySelectorAll('input').forEach((inp, k) => { if (document.activeElement !== inp && vals[i]) inp.value = Math.round(vals[i][k] * 1000) / 1000; }));
  const hd = $e('edInspector').querySelectorAll('.ed-num input'); if (edKind(ED.sel) !== 'object' && hd.length > 3 && document.activeElement !== hd[3]) hd[3].value = def.h || 0;
}

/* ---------------- janela modal ---------------- */
function modal(title, body, wide) { $e('edModalTitle').textContent = title; const b = $e('edModalBody'); b.textContent = ''; b.append(body); $e('edModal').hidden = false; $e('edModal').classList.toggle('wide', !!wide); }
function closeModal() { $e('edModal').hidden = true; }

/* ---------------- planta da cidade ---------------- */
const BLOCK_TYPES = { R: ['Residencial', '#7fbf6a'], M: ['Prédios médios', '#d8b26a'], T: ['Torres', '#6aa6d8'], I: ['Industrial', '#9a8f86'], C: ['Shopping', '#c77dd1'], S: ['Estádio', '#e0675a'],
  P: ['Parque', '#3f9a4a'], Z: ['Praça', '#9fcf7a'], A: ['Orla (prédios de frente p/ o mar)', '#e8d49a'], V: ['Terreno vazio', '#5d636b'] };
function openPlan() {
  const cities = CITIES.map(c => c.id); let city = 'sp', brush = 'R', lmBrush = null;
  const layouts = {}; for (const c of cities) layouts[c] = (ED.map.layouts && ED.map.layouts[c] ? ED.map.layouts[c] : (c === 'sp' ? LAYOUT_SP : LAYOUT_RJ)).map(r => r.split(''));
  const lms = Object.assign({}, ED.map.landmarks && ED.map.landmarks.sp ? ED.map.landmarks.sp : SP_LM);
  const wrap = el('div', { class: 'ed-plan' }), gridBox = el('div', { class: 'ed-plan-grid' }), pal = el('div', { class: 'ed-plan-pal' });
  const draw = () => {
    gridBox.textContent = ''; const L = layouts[city], C = CITIES.find(c => c.id === city); gridBox.style.gridTemplateColumns = 'repeat(' + C.ni + ', 1fr)';
    for (let j = 0; j < C.nj; j++) for (let i = 0; i < C.ni; i++) {
      const lm = city === 'sp' ? lms[i + ',' + j] : null, t = L[j][i], col = lm ? (SP_PARKS.has(lm) ? '#3f9a4a' : '#e0b83f') : (BLOCK_TYPES[t] || ['?', '#444'])[1];
      const cell = el('button', { class: 'cell', style: 'background:' + col, title: (lm ? 'Marco: ' + lm : (BLOCK_TYPES[t] || [t])[0]) + ' — quarteirão ' + i + ',' + j + '  (Ctrl+clique: ir até lá)' }, el('b', {}, lm ? lm : t));
      const paint = () => { if (lmBrush) { if (city === 'sp') lms[i + ',' + j] = lmBrush; } else { L[j][i] = brush; if (city === 'sp') delete lms[i + ',' + j]; } draw(); };
      cell.addEventListener('pointerdown', e => { if (e.ctrlKey) { closeModal(); const x = blockC(C.i0 + i), z = blockC(C.j0 + j); edLookAtPoint(x, 0.3, z, 120); return; } paint(); });
      cell.addEventListener('pointerenter', e => { if (e.buttons === 1 && !e.ctrlKey) paint(); });
      gridBox.append(cell);
    }
    pal.querySelectorAll('[data-b]').forEach(b => b.classList.toggle('on', !lmBrush && b.dataset.b === brush)); lmSel.disabled = city !== 'sp'; lmSel.value = lmBrush || '';
  };
  for (const [k, [n, c]] of Object.entries(BLOCK_TYPES)) pal.append(el('button', { 'data-b': k, onclick: () => { brush = k; lmBrush = null; draw(); } }, el('i', { style: 'background:' + c }), k + ' — ' + n));
  const lmSel = el('select', {}, el('option', { value: '' }, 'Marco de SP…'), Object.keys(SP_BUILD).map(k => el('option', { value: k }, k)));
  lmSel.addEventListener('change', () => { lmBrush = lmSel.value || null; draw(); }); pal.append(lmSel);
  const tabs = el('div', { class: 'ed-tabs' }, cities.map(c => el('button', { class: c === city ? 'on' : '', onclick: e => { city = c; tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === e.currentTarget)); draw(); } }, CITIES.find(x => x.id === c).name)));
  const apply = async () => {
    edChange(() => { ED.map.layouts = {}; for (const c of cities) ED.map.layouts[c] = layouts[c].map(r => r.join('')); ED.map.landmarks = { sp: lms }; });
    if (await edSave()) { edToast('Recarregando o mundo com a planta nova…', 4000); setTimeout(() => location.reload(), 300); }
  };
  const reset = () => { if (!confirm('Voltar a planta e os marcos para os do jogo original?')) return; edChange(() => { delete ED.map.layouts; delete ED.map.landmarks; }); closeModal(); edSave().then(ok => ok && location.reload()); };
  wrap.append(tabs, el('div', { class: 'ed-plan-body' }, gridBox, pal),
    el('p', { class: 'ed-hint' }, 'Cada quadrado é um quarteirão (56 m) entre as ruas. Pinte com o tipo escolhido (dá para arrastar). Os prédios de cada tipo são gerados pelo jogo; para detalhes use a biblioteca de Modelos. Norte para cima, como no mapa do jogo. Mudar a planta sorteia de novo os prédios da cidade.'),
    el('div', { class: 'ed-actions' }, el('button', { onclick: reset }, 'Planta original'), el('span', { class: 'ed-spacer' }), el('button', { onclick: closeModal }, 'Cancelar'), el('button', { class: 'primary', onclick: apply }, 'Aplicar (salva e recarrega o mundo)')));
  modal('Planta da cidade', wrap, true); draw();
}

/* ---------------- importar objeto de mod (DFF + TXD) ---------------- */
function openImport() {
  const dff = el('input', { type: 'text', placeholder: 'C:\\...\\objeto.dff' }), txd = el('input', { type: 'text', placeholder: 'C:\\...\\objeto.txd' }), id = el('input', { type: 'text', placeholder: 'automático (obj_nome)' }), name = el('input', { type: 'text', placeholder: 'nome na biblioteca' });
  const log = el('pre', { class: 'ed-log' }), go = el('button', { class: 'primary' }, 'Importar');
  const pick = async (inp, ext) => { try { const r = await edApi('pick', { title: 'Escolha o .' + ext, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }); if (r.files && r.files[0]) { inp.value = r.files[0]; if (ext === 'dff' && !txd.value) txd.value = r.files[0].replace(/\.dff$/i, '.txd'); } } catch (e) { edToast(e.message); } };
  go.addEventListener('click', async () => {
    go.disabled = true; log.textContent = 'Convertendo…';
    try { const { job } = await edApi('import', { dff: dff.value.trim(), txd: txd.value.trim(), id: id.value.trim() || undefined, name: name.value.trim() || undefined });
      const j = await edJob(job, t => { log.textContent = t; });
      if (j.code === 0) { const m = /IMPORTADO (.*)/.exec(j.log), info = m ? JSON.parse(m[1]) : null; await edLoadModels(); libTab = 'model'; setLibTab('model');
        log.textContent += '\nPronto! Está na aba Modelos da biblioteca.'; if (info) { edToast('Importado: ' + info.name); edStartPlacing({ type: 'model', ref: info.id, __key: 'm:' + info.id }); closeModal(); } }
      else log.textContent += '\nNão deu certo (código ' + j.code + ').';
    } catch (e) { log.textContent = 'Erro: ' + e.message; }
    go.disabled = false;
  });
  const row = (t, inp, ext) => field(t, el('div', { class: 'ed-pick' }, inp, ED.desktop && ext ? el('button', { onclick: () => pick(inp, ext) }, 'Procurar…') : null));
  modal('Importar objeto do GTA SA (DFF + TXD)', el('div', {},
    el('p', { class: 'ed-hint' }, 'Traz um modelo de mod (poste, placa, quiosque, prédio…) para a biblioteca, com textura. Usa o mesmo conversor dos carros. Os arquivos convertidos vão para assets/models/<id>.'),
    row('Modelo .dff', dff, 'dff'), row('Texturas .txd', txd, 'txd'), field('ID', id), field('Nome', name),
    ED.api ? null : el('p', { class: 'ed-warn' }, 'Precisa do servidor do editor (npm run editor ou npm run serve).'),
    el('div', { class: 'ed-actions' }, el('span', { class: 'ed-spacer' }), go), log));
}

/* ---------------- gerar o .exe ---------------- */
async function openBuild() {
  if (!ED.api) { edToast('Precisa do servidor do editor (npm run editor).'); return; }
  if (ED.dirty && !(await edSave())) return;
  const log = el('pre', { class: 'ed-log' }, 'Gerando o NEON COAST.exe com o mapa atual… (leva alguns minutos)');
  modal('Gerar executável', el('div', {}, log));
  try { const { job } = await edApi('build', {}); const j = await edJob(job, t => { log.textContent = t; log.scrollTop = log.scrollHeight; });
    log.textContent += j.code === 0 ? '\n\nPronto! O .exe está em dist/NEON COAST-win32-x64/.' : '\n\nFalhou (código ' + j.code + ').';
    if (j.code === 0 && ED.desktop) edApi('reveal', { path: 'dist/NEON COAST-win32-x64/NEON COAST.exe' }).catch(() => {});
  } catch (e) { log.textContent += '\nErro: ' + e.message; }
}

/* ---------------- projetos ---------------- */
async function openProjects() {
  let info = ED.project; try { info = await edApi('project'); ED.project = info; } catch (e) { /* sem servidor */ }
  const m = (info && info.manifest) || {}, box = el('div', { class: 'ed-projects' });
  const open = async p => {
    if (ED.dirty && !confirm('Há alterações não salvas neste mapa. Trocar de projeto mesmo assim?')) return;
    try { const r = await edApi('open-project', p ? { root: p.root } : {}); if (r.opened) { ED.dirty = false; edToast('Abrindo o projeto…', 3000); } } catch (e) { edToast(e.message, 4000); }
  };
  box.append(el('div', { class: 'ed-proj-cur' }, el('span', { class: 'ed-lab' }, 'Projeto aberto'), el('b', {}, m.name || (info && info.folder) || '—'),
    m.description ? el('p', { class: 'ed-hint' }, m.description) : null,
    el('small', {}, (info && info.root) || (info && info.folder) || ''), el('small', {}, 'Criado no NEON ENGINE ' + (m.engine || '') + (m.created ? ' · ' + m.created : '') + ' · mapa: ' + (m.map || ED.file))));
  const all = []; const seen = new Set();
  for (const p of ((info && info.recent) || []).concat((info && info.projects) || [])) { const k = p.root || p.folder; if (seen.has(k)) continue; seen.add(k); all.push(p); }
  box.append(el('h4', {}, 'Projetos'));
  for (const p of all) box.append(el('div', { class: 'ed-row' + (p.current ? ' on' : '') }, el('span', {}, p.name || p.folder), el('small', {}, p.current ? 'aberto' : ''),
    !p.current && ED.desktop ? el('button', { onclick: () => open(p) }, 'Abrir') : null));
  if (!all.length) box.append(el('p', { class: 'ed-empty' }, 'Nenhum outro projeto encontrado.'));
  box.append(el('div', { class: 'ed-actions' },
    ED.desktop ? el('button', { onclick: () => open(null) }, 'Abrir outra pasta…') : el('p', { class: 'ed-hint' }, 'No navegador o projeto é o que o servidor abriu (npm run serve -- <pasta>).'),
    ED.desktop ? el('button', { onclick: () => edApi('reveal', { path: 'neon.project.json' }) }, 'Mostrar pasta do projeto') : null));
  modal('Projeto', box);
}

/* ---------------- barra de status ---------------- */
function onCursor(p) {
  $e('edStCursor').textContent = 'X ' + fmtNum(p.x) + '  Y ' + fmtNum(p.y) + '  Z ' + fmtNum(p.z);
  let z = ''; try { z = zoneName(p.x, p.z) || ''; } catch (e) { /* fora do mapa */ } $e('edStZone').textContent = z;
}
function setLibTab(t) { libTab = t; document.querySelectorAll('[data-lib]').forEach(b => b.classList.toggle('on', b.dataset.lib === t)); renderLib(); }

function edWeatherSync() {
  const slider=$e('edHour'), output=$e('edHourVal');
  const minutes=Math.floor(hour*60+1e-6)%1440;
  const label=String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
  if(output.value!==label){output.value=label;slider.value=hour;}
}

function edUiStart() {
  // a interface do editor não repassa teclado/mouse para o jogo que está carregado por baixo
  for (const id of ['edTop', 'edLeft', 'edRight', 'edStatus', 'edModal']) for (const t of ['keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'wheel', 'click']) $e(id).addEventListener(t, e => e.stopPropagation());
  document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => edSetTool(b.dataset.tool)));
  document.querySelectorAll('[data-lib]').forEach(b => b.addEventListener('click', () => setLibTab(b.dataset.lib)));
  document.querySelectorAll('[data-lib-open]').forEach(b => b.addEventListener('click', () => {
    setLibTab(b.dataset.libOpen);
    $e('edLibSearch').focus();
  }));
  const menus = [...document.querySelectorAll('.ed-command-menu')];
  document.addEventListener('click', e => {
    for (const menu of menus) if (!menu.contains(e.target)) menu.open = false;
  }, true);
  for (const menu of menus) {
    const summary = menu.querySelector('summary');
    menu.addEventListener('toggle', () => {
      if (menu.open) for (const other of menus) if (other !== menu) other.open = false;
    });
    menu.addEventListener('click', e => {
      if (e.target.closest('button:not(:disabled)')) {
        if (menu.contains(document.activeElement)) summary.focus();
        menu.open = false;
      }
    });
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape' && menu.open) {
        e.preventDefault();
        menu.open = false;
        summary.focus();
      }
    });
  }
  $e('edLibSearch').addEventListener('input', renderLib); $e('edOutSearch').addEventListener('input', renderOutliner);
  $e('edOutKind').addEventListener('change', renderOutliner);
  $e('edOutSelectAll').addEventListener('click', () => {
    layerAnchor = layerRows[0]?.id;
    edSelect(layerAnchor, layerRows.map(row => row.id));
  });
  $e('edOutDelete').addEventListener('click', edDelete);
  $e('edSnap').addEventListener('click', () => edSetSnap(!ED.snap)); $e('edSpace').addEventListener('click', () => edSetSpace(ED.space === 'world' ? 'local' : 'world'));
  $e('edTopView').addEventListener('click', () => edSetTop(!ED.top));
  $e('edUndo').addEventListener('click', edUndo); $e('edRedo').addEventListener('click', edRedo);
  $e('edSave').addEventListener('click', edSave); $e('edPlay').addEventListener('click', edPlay); $e('edBuild').addEventListener('click', openBuild);
  $e('edRoads').disabled = typeof mapRoadSpline !== 'function';
  $e('edRoads').addEventListener('click', () => edViaAbrir());
  viaCampo('Type').addEventListener('change', () => {
    const perfil = MAP_ROAD_PROFILES[viaCampo('Type').value];
    viaCampo('Width').min = perfil.larguraMin;
    viaCampo('Width').value = perfil.largura;viaCampo('Sidewalk').value = perfil.calcada;
    edViaRedesenhar();
  });
  for (const campo of ['Width','Sidewalk','Smooth']) viaCampo(campo).addEventListener('input', edViaRedesenhar);
  viaCampo('Height').addEventListener('change',()=>{
    const campo=viaCampo('Height');
    if(campo.validity.badInput||campo.validity.rangeOverflow||campo.validity.rangeUnderflow){edViaRedesenhar();return;}
    edViaAltura(edVia.ponto,campo.valueAsNumber);
  });
  viaCampo('Lower').addEventListener('click',()=>edViaAjustarAltura(-1));
  viaCampo('Raise').addEventListener('click',()=>edViaAjustarAltura(1));
  viaCampo('AutoHeight').addEventListener('click',()=>edViaAltura(edVia.ponto));
  viaCampo('Point').addEventListener('change', () => {
    edVia.ponto = viaCampo('Point').value === '' ? -1 : Number(viaCampo('Point').value);edViaRedesenhar();
  });
  viaCampo('Remove').addEventListener('click', () => {
    if (!edVia || edVia.ponto < 0) return;
    edVia.pontos.splice(edVia.ponto,1);edVia.ponto = -1;edViaRedesenhar();
  });
  viaCampo('Apply').addEventListener('click', edViaAplicar);
  viaCampo('Cancel').addEventListener('click', edViaFechar);
  viaCampo('Branch').addEventListener('click', () => { edViaFechar(); edViaAbrir(true); });
  viaCampo('Loop').addEventListener('click', () => {
    edVia.fechada=!edVia.fechada;
    edVia.ponto=-1;
    edViaRedesenhar();
  });
  $e('edPlayInterior').addEventListener('click', () => edPlay(undefined, 'interior'));
  $e('edPlan').addEventListener('click', openPlan); $e('edExport').addEventListener('click', openExport); $e('edTerrain').addEventListener('click', () => ttSetOn(!TT.on)); $e('edVeg').addEventListener('click', () => vbSetOn(!VB.on)); edOn('terrain', renderInspector); $e('edImport').addEventListener('click', openImport3D); $e('edMaterials').addEventListener('click', openMaterials); mlCarregar().then(renderInspector); edOn('history', edAplicarChao);
  $e('edModalClose').addEventListener('click', closeModal); $e('edModal').addEventListener('pointerdown', e => { if (e.target === $e('edModal')) closeModal(); });
  $e('edModal').addEventListener('keydown', e => { if (e.code === 'Escape') closeModal(); });
  const weather=$e('edWeather'), hr=$e('edHour');
  $e('edSea').addEventListener('change',e=>setWaterMode(e.target.value));
  $e('edCoastWave').addEventListener('click',()=>{
    edToast(testarOndaCosteira(camera.position.x,camera.position.z)
      ? 'O mar começou a recuar. Observe a costa.'
      : 'Aproxime a câmera da costa para testar a onda.',3500);
  });
  $e('edCoastReset').addEventListener('click',encerrarOndaCosteira);
  $e('edTornado').addEventListener('click',()=>{
    if(!climaMapa.iniciarTornado())return;
    edToast('Tornado em formação à frente da câmera.',3500);
  });
  $e('edTornadoReset').addEventListener('click',climaMapa.pararTornado);
  weather.addEventListener('change',()=>{climaMapa.selecionar(weather.value,true);edWeatherSync();});
  hr.addEventListener('input',()=>{
    weather.value='manual';
    climaMapa.selecionar('manual',true,hr.valueAsNumber);
    edWeatherSync();
  });
  { const m = ED.project && ED.project.manifest; $e('edProjName').textContent = (m && m.name) || 'Projeto'; $e('edMapName').textContent = ED.file + (ED.desktop ? '' : ED.api ? ' · navegador' : ' · sem servidor'); }
  $e('edProject').addEventListener('click', openProjects);
  edOn('scene', renderOutliner);
  edOn('select', () => {
    if (layerTransient !== transientLayer()) renderOutliner(); else paintLayerSelection();
    renderInspector();
  });
  edOn('transform', refreshInspectorNumbers);
  edOn('placing', () => { renderInspector(); renderLib(); }); edOn('models', renderLib); edOn('cursor', onCursor);
  edOn('fps', f => { $e('edStFps').textContent = Math.round(f) + ' fps'; $e('edStCam').textContent = 'câmera ' + Math.round(fly.speed) + ' m/s'; });
  edOn('history', () => { $e('edUndo').disabled = !ED.undo.length; $e('edRedo').disabled = !ED.redo.length; });
  edEmit('history'); renderLib(); renderOutliner(); renderInspector();
}
