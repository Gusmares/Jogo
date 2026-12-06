/* NEON ENGINE — Biblioteca de personagens: todos os personagens do projeto (pedestres, facções, policiais, roupas do jogador) numa grade ou lista, com miniatura,
   prévia 3D, filtros, busca, checagem de problemas, seleção em lote e Manter / Desativar / Apagar com desfazer. Mesmo padrão da biblioteca de veículos.
   Toda escrita passa pelos comandos library.* (engine/tools/character-library.js, POST __engine/character-library-command); o jogo lê data/characters/index.json.
   Apagar NUNCA remove arquivo de assets/: é aposentar e esconder, e dá para restaurar e desfazer. */
'use strict';

const CL_STATUS = { enabled: 'Ativo', retired: 'Desativado', 'needs-fix': 'Para corrigir' };
const CL_FILTERS = {
  shown: ['Todos (menos apagados)', c => !c.hidden], active: ['Ativos no jogo', c => !c.retired], flagged: ['Com problema (bugados)', c => c.flagged && !c.hidden],
  fix: ['Marcados para correção', c => c.registryStatus === 'needs-fix'], warn: ['Com avisos', c => c.warnings > 0 && !c.hidden], retired: ['Desativados', c => c.retired && !c.hidden],
  deleted: ['Apagados', c => c.hidden], all: ['Tudo, inclusive apagados', () => true]
};
const CL_SEVERITY = { error: 'erro', warning: 'aviso', info: 'info' };
const CL_THUMB = { r: null, cam: null, scene: null, cache: new Map(), queue: [], busy: false };

/* miniatura de corpo inteiro: o ator do jogo parado em idle (quadro congelado), câmera calculada pela altura do modelo para ocupar ~80% do quadro,
   luz de chave + preenchimento + contraluz. Fila (uma por vez, cedendo o laço entre uma e outra), cache em memória e só renderiza o que entra na viewport. */
const CL_TW = 240, CL_TH = 320, CL_FILL = 0.88, CL_FOV = 24;
function clThumbInit() {
  if (CL_THUMB.r) return;
  const canvas = document.createElement('canvas'); canvas.width = CL_TW; canvas.height = CL_TH;
  CL_THUMB.r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  CL_THUMB.r.outputEncoding = renderer.outputEncoding; CL_THUMB.r.setClearColor(0x000000, 0);
  CL_THUMB.scene = new THREE.Scene(); CL_THUMB.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x4a4f58, 0.7));
  const key = new THREE.DirectionalLight(0xfff2e0, 0.95); key.position.set(2.5, 3.5, 4);
  const fill = new THREE.DirectionalLight(0xb8ccff, 0.4); fill.position.set(-3, 1.5, 3);
  const rim = new THREE.DirectionalLight(0x9fd8ff, 0.5); rim.position.set(-1, 3, -4);
  CL_THUMB.scene.add(key, fill, rim);
  CL_THUMB.cam = new THREE.PerspectiveCamera(CL_FOV, CL_TW / CL_TH, 0.05, 100);
}
/* o ator de verdade com a pose idle congelada; sem animação disponível cai na malha estática (pose de repouso) */
async function clThumbActor(id) {
  if (typeof loadSkin !== 'function' || typeof makeActor !== 'function') return null;
  const had = !!skinTypes[id], type = await loadSkin(id), actor = makeActor(type);
  try { if (typeof animateActor === 'function' && typeof ifpReady !== 'undefined' && Object.keys(ifpReady).length) for (let i = 0; i < 4; i++) animateActor(actor, 0.12, 'idle', 0); } catch (e) { /* fica na pose de repouso */ }
  const group = actor.group; group.position.y = actor.footOffset; group.updateMatrixWorld(true);
  group.userData.dispose = () => {
    if (actor.mesh && actor.mesh.skeleton) actor.mesh.skeleton.dispose();
    if (!had) { const t = skinReady[id]; delete skinTypes[id]; delete skinReady[id]; if (t) { t.geo.dispose(); (t.lods || []).forEach(g => g.dispose()); (t.mats || []).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); }); if (t.atlasMat) { if (t.atlasMat.map) t.atlasMat.map.dispose(); t.atlasMat.dispose(); } } }
  };
  return group;
}
async function clStaticMesh(id) {
  const base = 'assets/models/skins/' + id + '/', man = await (await fetch(base + 'skin.json', { cache: 'no-store' })).json();
  const lod = man.lods && man.lods.length && man.atlas && man.atlas.file ? man.lods[0] : null, file = lod ? lod.file : 'skin.bin', verts = lod ? lod.verts : man.verts, count = lod ? lod.indices : man.indices;
  const buffer = await (await fetch(base + file)).arrayBuffer(), geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(buffer, 0, verts * 3), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(buffer, verts * 12, verts * 3), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buffer, verts * 24, verts * 2), 2));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(buffer, verts * 56, count), 1));
  let map = null;
  if (lod) map = await new Promise(ok => { const t = new THREE.TextureLoader().load(base + man.atlas.file, () => ok(t), undefined, () => ok(null)); });
  if (map) map.anisotropy = 2;
  const material = new THREE.MeshLambertMaterial(map ? { map, alphaTest: man.atlas.alpha ? 0.5 : 0, side: man.atlas.alpha ? THREE.DoubleSide : THREE.FrontSide } : { color: 0x9aa4ae });
  const mesh = new THREE.Mesh(geometry, material), group = new THREE.Group(); group.add(mesh);
  group.userData.dispose = () => { geometry.dispose(); material.dispose(); if (map) map.dispose(); };
  return group;
}
function clThumbOf(id, alive, height) {
  if (CL_THUMB.cache.has(id)) return Promise.resolve(CL_THUMB.cache.get(id));
  return new Promise(ok => { CL_THUMB.queue.push({ id, ok, alive, height }); clThumbPump(); });
}
/* sinal de "miniaturas prontas": resolve quando a fila esvazia e nenhuma está sendo gerada (testes e telas podem aguardar em vez de adivinhar tempo) */
function clThumbsIdle() { return new Promise(ok => { const tick = () => (!CL_THUMB.busy && !CL_THUMB.queue.length) ? ok() : setTimeout(tick, 50); tick(); }); }
async function clThumbPump() {
  if (CL_THUMB.busy) return; CL_THUMB.busy = true; clThumbInit();
  while (CL_THUMB.queue.length) {
    const job = CL_THUMB.queue.pop();                                 // o mais recente primeiro: o que está na tela agora
    if (CL_THUMB.cache.has(job.id)) { job.ok(CL_THUMB.cache.get(job.id)); continue; }
    if (job.alive && !job.alive()) { job.ok(''); continue; }          // o cartão saiu da tela / a lista foi refeita
    let url = '', obj = null;
    try {
      obj = await clThumbActor(job.id).catch(() => null) || await clStaticMesh(job.id);
      CL_THUMB.scene.add(obj); obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
      if (job.height > 0.5 && job.height < 3) { size.set(job.height * 0.5, job.height, job.height * 0.3); center.y = job.height / 2; }   // altura do catálogo manda: a caixa da malha com pele às vezes sai errada (e os pés ficam em y=0)
      const half = Math.tan(CL_FOV * DEG / 2), dist = Math.max(size.y / CL_FILL / 2 / half, size.x * 1.15 / 2 / half / (CL_TW / CL_TH)) + size.z / 2;
      CL_THUMB.cam.position.set(center.x + dist * 0.3, center.y + size.y * 0.03, center.z + dist); CL_THUMB.cam.lookAt(center.x, center.y, center.z); CL_THUMB.cam.updateProjectionMatrix();
      CL_THUMB.r.render(CL_THUMB.scene, CL_THUMB.cam); url = CL_THUMB.r.domElement.toDataURL('image/png');
    } catch (e) { console.warn('miniatura de personagem', job.id, e); }
    finally { if (obj) { CL_THUMB.scene.remove(obj); if (obj.userData.dispose) obj.userData.dispose(); } }
    CL_THUMB.cache.set(job.id, url); job.ok(url);
    await new Promise(r => setTimeout(r, 0));                        // cede ao navegador entre miniaturas
  }
  CL_THUMB.busy = false;
}

/* prévia 3D do personagem escolhido: o ator de verdade do jogo (malha com pele, 32 ossos), parado em idle; arraste para girar, roda para aproximar */
function createCharacterPreview() {
  const canvas = el('canvas', { 'aria-label': 'Prévia 3D do personagem', 'data-role': 'cl-canvas' });
  const element = el('div', { class: 'cl-preview' }, canvas), message = el('p', { class: 'cl-preview-msg' }, '');
  element.append(message);
  let gl = null, scene = null, camera = null, actor = null, loaded = false, ticket = 0, raf = 0, last = 0, theta = 0.5, dist = 3.1, disposed = false, current = null;
  try {
    gl = new THREE.WebGLRenderer({ canvas, antialias: true }); gl.outputEncoding = renderer.outputEncoding; gl.setClearColor(0x131b24);
    scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x6c7787, 1), new THREE.GridHelper(4, 16, 0x8192a8, 0x34465a));
    const light = new THREE.DirectionalLight(0xffffff, 0.8); light.position.set(2, 4, 3); scene.add(light);
  } catch (e) { gl = null; message.textContent = 'Prévia 3D indisponível: ' + e.message; }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, t: theta }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => { if (drag) theta = drag.t - (e.clientX - drag.x) * 0.01; });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); dist = Math.min(7, Math.max(1.4, dist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });
  function release() {
    if (!actor) return;
    scene.remove(actor.group); if (actor.mesh.skeleton) actor.mesh.skeleton.dispose(); actor = null;
    if (current && !loaded) {      // só descarta o que a prévia carregou (o que o jogo já usava continua em cache)
      const type = skinReady[current]; delete skinTypes[current]; delete skinReady[current];
      if (type) { type.geo.dispose(); (type.lods || []).forEach(g => g.dispose()); (type.mats || []).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); }); if (type.atlasMat) { if (type.atlasMat.map) type.atlasMat.map.dispose(); type.atlasMat.dispose(); } }
    }
    current = null;
  }
  function frame(now) {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const w = element.clientWidth, h = element.clientHeight; if (!gl || !w || !h) return;
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    try { if (actor) { if (typeof animateActor === 'function' && typeof ifpReady !== 'undefined' && Object.keys(ifpReady).length) animateActor(actor, dt, 'idle', 0); } } catch (e) { /* rotina de animação indisponível: fica na pose de repouso */ }
    camera.aspect = w / h; camera.updateProjectionMatrix(); gl.setSize(w, h, false);
    camera.position.set(Math.sin(theta) * dist, 1.05, Math.cos(theta) * dist); camera.lookAt(0, 0.9, 0); gl.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);
  return {
    element, canvas,
    get ready() { return !!actor; },
    async show(id) {
      const mine = ++ticket; release(); message.textContent = id ? 'Carregando…' : '';
      if (!id || !gl) return false;
      if (typeof loadSkin !== 'function') { message.textContent = 'Prévia indisponível.'; return false; }
      loaded = !!skinTypes[id]; current = id;
      try {
        const type = await loadSkin(id);
        if (mine !== ticket || disposed) { if (!loaded && mine !== ticket) { /* troca rápida: o próximo show() limpa */ } return false; }
        actor = makeActor(type); actor.group.rotation.y = 0; scene.add(actor.group); actor.group.position.y = actor.footOffset;
        message.textContent = ''; return true;
      } catch (e) { if (mine === ticket) message.textContent = 'Não foi possível carregar o modelo: ' + e.message; current = null; return false; }
    },
    dispose() { disposed = true; cancelAnimationFrame(raf); ticket++; try { release(); } catch (e) { /* já saiu */ } if (gl) gl.dispose(); }
  };
}

function openCharacterLibrary(initialId, opts) {
  if (document.querySelector('.cl-dialog')) return null;
  opts = opts || {};
  let items = [], selected = null, busy = false, request = 0, observer = null, viewMode = 'grid', revision = null, summary = null, global = [], lastIndex = -1, noteDirty = false;
  const picked = new Set(), preview = createCharacterPreview();

  const status = el('p', { class: 'vr-status', role: 'status' });
  const search = el('input', { type: 'search', placeholder: 'Buscar personagem…', 'aria-label': 'Buscar personagem', oninput: () => renderList() });
  const roleFilter = el('select', { 'aria-label': 'Filtrar por papel', onchange: () => renderList() }, el('option', { value: '' }, 'Todos os papéis'),
    [['civil', 'Civil'], ['faccao', 'Facção'], ['policia', 'Polícia']].map(([v, t]) => el('option', { value: v }, t)));
  const useFilter = el('select', { 'aria-label': 'Filtrar por uso', onchange: () => renderList() }, el('option', { value: '' }, 'Todos os usos'),
    [['pedestre', 'Pedestre'], ['policial', 'Policial'], ['jogador', 'Jogador (roupa)'], ['ocupante', 'Ocupante de veículo']].map(([v, t]) => el('option', { value: v }, t)));
  const showFilter = el('select', { 'aria-label': 'Filtrar por situação', onchange: () => { renderList(); } }, Object.entries(CL_FILTERS).map(([v, [t]]) => el('option', { value: v }, t)));
  const count = el('small', { class: 'cl-count' }), banner = el('p', { class: 'cl-banner' });
  const grid = el('div', { class: 'vr-grid cl-grid' }), side = el('aside', { class: 'vr-side cl-side' });
  const button = (act, label, run, attrs) => el('button', { type: 'button', 'data-act': act, onclick: run, ...attrs }, label);
  const undoButton = button('undo', 'Desfazer', () => travel('library.undo')), redoButton = button('redo', 'Refazer', () => travel('library.redo'));
  const viewButton = button('view', 'Ver em lista', () => { viewMode = viewMode === 'grid' ? 'list' : 'grid'; viewButton.textContent = viewMode === 'grid' ? 'Ver em lista' : 'Ver em grade'; renderList(); });
  const batch = {
    keep: button('batch-keep', 'Manter', () => batchApply('enabled')), disable: button('batch-disable', 'Desativar', () => batchApply('retired')),
    remove: button('batch-delete', 'Apagar', () => batchApply('retired', true), { class: 'danger' }), flag: button('batch-flag', 'Marcar para correção', () => batchApply('needs-fix'))
  };
  const selectInfo = el('small', { class: 'cl-selinfo' });
  const dialog = el('dialog', { class: 'vr-dialog cl-dialog', 'aria-labelledby': 'clTitle' },
    el('header', {}, el('h2', { id: 'clTitle' }, 'Biblioteca de personagens'), button('close', 'Fechar', () => { if (canLeave()) dialog.close(); })),
    el('div', { class: 'vr-row', role: 'toolbar', 'aria-label': 'Ações da biblioteca' },
      button('flag-broken', 'Sinalizar bugados', () => flagBroken(), { title: 'Marca como "Para corrigir" todo personagem com erro na checagem (modelo sem esqueleto, textura ausente, escala absurda…). Nada sai do jogo.' }),
      button('select-visible', 'Selecionar visíveis', () => { for (const c of shown()) picked.add(c.id); syncSelection(); }),
      button('clear-selection', 'Limpar seleção', () => { picked.clear(); syncSelection(); }),
      selectInfo, batch.keep, batch.disable, batch.remove, batch.flag, viewButton, undoButton, redoButton),
    el('div', { class: 'vr-row' }, search, roleFilter, useFilter, showFilter, count), banner, status,
    el('div', { class: 'vr-content' }, grid, side));
  dialog.addEventListener('cancel', e => { if (!canLeave()) e.preventDefault(); });
  dialog.addEventListener('close', () => { observer?.disconnect(); preview.dispose(); dialog.remove(); });
  document.body.append(dialog); dialog.showModal();

  const canLeave = () => !busy;
  const say = (text, bad) => { status.textContent = text || ''; status.classList.toggle('bad', !!bad); };
  const byId = id => items.find(c => c.id === id);
  const ask = text => opts.noConfirm ? true : confirm(text);
  const command = (name, args) => edApi('character-library-command', { command: name, args: args || {} });
  const labeled = (text, control) => el('label', {}, text, control);

  /* ---------- dados ---------- */
  async function refresh() {
    const out = await edApi('character-library');
    items = out.characters; revision = out.revision; summary = out.summary; global = out.global || [];
    const history = await edApi('character-library-history');
    undoButton.disabled = !history.undo.length; redoButton.disabled = !history.redo.length;
    const last = history.undo[history.undo.length - 1], next = history.redo[history.redo.length - 1];
    undoButton.title = last ? last.command + ' · ' + last.ids.length + ' personagem(ns)' : ''; redoButton.title = next ? next.command + ' · ' + next.ids.length + ' personagem(ns)' : '';
    for (const id of [...picked]) if (!byId(id)) picked.delete(id);
    if (typeof reloadCharacterDefs === 'function') await reloadCharacterDefs();         // o mundo do editor passa a respeitar a decisão na hora
    renderList();
  }
  /* uma escrita por vez; erro do core aparece na tela (com a lista de quem usa o personagem) */
  async function write(work, done) {
    if (busy) return false;
    busy = true; dialog.classList.add('busy');
    try {
      const out = await work(); noteDirty = false;
      await refresh(); await show(selected);
      say(typeof done === 'function' ? done(out) : done); return true;
    } catch (e) {
      say(e.message, true);
      if (e.data?.references) showReferences(e.data.references);
      return false;
    } finally { busy = false; dialog.classList.remove('busy'); }
  }
  const travel = which => write(() => command(which), which === 'library.undo' ? 'Desfeito.' : 'Refeito.');

  /* ---------- lista ---------- */
  function shown() {
    const q = search.value.trim().toLowerCase(), filter = CL_FILTERS[showFilter.value][1];
    return items.filter(c => filter(c) && (!roleFilter.value || c.role === roleFilter.value) && (!useFilter.value || c.uses.includes(useFilter.value))
      && (!q || (c.id + ' ' + c.name + ' ' + c.originalName + ' ' + c.roleLabel + ' ' + (c.unit || '')).toLowerCase().includes(q)));
  }
  const badgesOf = c => [c.hidden && 'apagado', !c.hidden && c.retired && 'desativado', c.registryStatus === 'needs-fix' && 'para corrigir', c.flagged && 'com problema', !c.flagged && c.warnings > 0 && c.warnings + ' aviso(s)', c.protected && 'padrão do jogador'].filter(Boolean);
  function syncSelection() {
    for (const card of grid.querySelectorAll('[data-id]')) {
      const on = picked.has(card.dataset.id), box = card.querySelector('input[type=checkbox]');
      card.classList.toggle('picked', on); if (box) box.checked = on;
    }
    const n = picked.size;
    selectInfo.textContent = n ? n + ' selecionado(s)' : '';
    for (const b of Object.values(batch)) { b.disabled = !n; b.title = n ? n + ' personagem(ns)' : 'Marque personagens para agir em lote'; }
  }
  function toggle(id, on, range) {
    const list = shown().map(c => c.id), at = list.indexOf(id);
    if (range && lastIndex >= 0 && at >= 0) { const [a, b] = [Math.min(lastIndex, at), Math.max(lastIndex, at)]; for (const x of list.slice(a, b + 1)) on ? picked.add(x) : picked.delete(x); }
    else on ? picked.add(id) : picked.delete(id);
    lastIndex = at; syncSelection();
  }
  function renderList() {
    observer?.disconnect();
    observer = new IntersectionObserver(entries => entries.slice().reverse().forEach(entry => {      // a fila é LIFO: em lote, empurra de baixo para cima para o cartão do topo sair primeiro
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      const id = entry.target.dataset.id, th = entry.target.querySelector('.cl-th');
      th.classList.add('loading'); clThumbOf(id, () => th.isConnected, (byId(id).meta || {}).height).then(url => { th.classList.remove('loading'); if (url && th.isConnected) { th.style.backgroundImage = 'url(' + url + ')'; th.classList.add('ready'); } });
    }), { root: grid, rootMargin: '160px' });
    const list = shown();
    grid.textContent = ''; grid.classList.toggle('cl-list', viewMode === 'list');
    count.textContent = list.length + ' de ' + items.length;
    banner.textContent = [global.join(' '), summary ? summary.flagged + ' com problema · ' + summary.retired + ' desativado(s) · ' + summary.deleted + ' apagado(s) · ' + summary.enabled + ' ativo(s) no jogo' + (summary.registry ? '' : ' · sem registro ainda (todos ativos)') : ''].filter(Boolean).join(' — ');
    if (!list.length) grid.append(el('p', {}, 'Nenhum personagem com esses filtros.'));
    for (const c of list) {
      const check = el('input', { type: 'checkbox', class: 'cl-check', 'aria-label': 'Selecionar ' + c.name, onclick: e => { e.stopPropagation(); toggle(c.id, e.target.checked, e.shiftKey); } });
      const meta = [c.roleLabel, c.unit && c.unit.toUpperCase(), c.meta && c.meta.height && c.meta.height.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' m'].filter(Boolean).join(' · ');
      const badges = badgesOf(c).join(' · '), seal = c.flagged || c.registryStatus === 'needs-fix' ? 'bad' : c.retired || c.hidden ? 'off' : c.warnings > 0 ? 'warn' : '';
      const open = el('button', { type: 'button', class: 'vr-open', onclick: () => { if (canLeave()) show(c.id); } },
        viewMode === 'grid' ? el('span', { class: 'vr-th cl-th' }, seal ? el('i', { class: 'cl-seal ' + seal, title: badges }, badges.split(' · ')[0]) : null) : el('span', { class: 'cl-th cl-th-small' }),
        el('b', {}, c.name), el('small', {}, viewMode === 'grid' ? meta : c.id + ' · ' + meta), el('small', { class: 'vr-badges' + (c.flagged ? ' bad' : '') }, badges));
      const card = el('div', { class: 'vr-card cl-card st-' + c.status + (c.retired ? ' off' : '') + (c.id === selected ? ' on' : '') + (picked.has(c.id) ? ' picked' : ''), 'data-id': c.id }, open, check);
      check.checked = picked.has(c.id); grid.append(card);
      if (c.asset) observer.observe(card);
    }
    syncSelection();
  }
  const markSelected = () => grid.querySelectorAll('.cl-card').forEach(c => c.classList.toggle('on', c.dataset.id === selected));

  /* ---------- painel da direita ---------- */
  function showReferences(references) {
    side.querySelector('.vr-refs.cl-refs')?.remove();
    side.append(el('div', { class: 'vr-refs cl-refs' }, el('h4', {}, 'Quem usa este personagem'), el('ul', {}, references.map(r => el('li', {}, r.type + ' — ' + r.file + ': ' + r.detail)))));
  }
  async function show(id) {
    const ticket = ++request;
    selected = id && byId(id) ? id : null; markSelected(); noteDirty = false;
    side.textContent = '';
    if (!selected) { preview.show(null); side.append(el('p', {}, 'Escolha um personagem na lista. Marque as caixinhas para agir em vários de uma vez.')); return; }
    const c = byId(selected);
    renderDetails(c);
    if (ticket === request && c.asset) preview.show(selected);
    else if (!c.asset) preview.show(null);
  }
  function decide(c, newStatus, hidden) {
    const verb = hidden ? 'Apagado (aposentado; os arquivos continuam em assets/ e dá para restaurar).' : newStatus === 'retired' ? 'Desativado: não aparece mais no jogo.' : newStatus === 'needs-fix' ? 'Marcado para correção.' : 'Mantido no jogo.';
    return write(() => command('library.set-status', { ids: [c.id], status: newStatus, hidden: !!hidden, expectedRevision: revision }), verb);
  }
  function renderDetails(c) {
    const edit = {
      label: el('input', { type: 'text', maxlength: 80, 'aria-label': 'Nome', placeholder: c.originalName }),
      weight: el('input', { type: 'number', min: 0, max: 100, step: 'any', 'aria-label': 'Peso entre os pedestres', placeholder: '1' }),
      note: el('textarea', { rows: 3, maxlength: 500, 'aria-label': 'Anotação' })
    };
    edit.label.value = c.label; edit.weight.value = c.weight === null ? '' : String(c.weight); edit.note.value = c.note;
    const usesBox = el('div', { class: 'cl-uses', role: 'group', 'aria-label': 'Onde pode aparecer' });
    const useChecks = {};
    for (const [u, text] of [['pedestre', 'Pedestre'], ['policial', 'Policial'], ['jogador', 'Jogador (roupa)'], ['ocupante', 'Ocupante de veículo']]) {
      useChecks[u] = el('input', { type: 'checkbox', 'aria-label': 'Uso: ' + text }); useChecks[u].checked = c.uses.includes(u);
      usesBox.append(el('label', { class: 'vr-check' }, useChecks[u], text));
    }
    const initial = { label: edit.label.value, weight: edit.weight.value, note: edit.note.value, uses: Object.keys(useChecks).filter(u => useChecks[u].checked).join() };
    const save = button('save', 'Salvar dados', () => {
      const patch = {}, unset = [], usesNow = Object.keys(useChecks).filter(u => useChecks[u].checked);
      if (edit.label.value.trim()) patch.label = edit.label.value.trim(); else unset.push('label');
      if (edit.weight.value !== '') patch.weight = Number(edit.weight.value); else unset.push('weight');
      if (edit.note.value.trim()) patch.note = edit.note.value.trim(); else unset.push('note');
      if (usesNow.join() !== c.uses.join()) patch.uses = usesNow;
      write(() => command('library.update', { id: c.id, patch, unset, expectedRevision: revision }), 'Dados salvos.');
    }, { class: 'primary', disabled: true });
    const touched = () => { noteDirty = edit.label.value !== initial.label || edit.weight.value !== initial.weight || edit.note.value !== initial.note || Object.keys(useChecks).filter(u => useChecks[u].checked).join() !== initial.uses; save.disabled = !noteDirty; };
    for (const control of [...Object.values(edit), ...Object.values(useChecks)]) { control.addEventListener('input', touched); control.addEventListener('change', touched); }

    side.append(el('h3', {}, c.name), preview.element,
      el('small', {}, [c.id, c.roleLabel, c.unit && 'unidade ' + c.unit.toUpperCase()].filter(Boolean).join(' · ')),
      el('p', { class: 'cl-state st-' + c.status, 'data-role': 'state' }, 'Situação: ' + (c.hidden ? 'apagado' : CL_STATUS[c.status]) + (c.status === 'needs-fix' && c.registryStatus === 'enabled' ? ' (detectado pela checagem)' : '')),
      el('div', { class: 'vr-row cl-actions' },
        button('keep', 'Manter', () => decide(c, 'enabled'), { title: 'Confirma que fica no jogo (limpa desativado/apagado/para corrigir)', disabled: c.registryStatus === 'enabled' }),
        button('disable', 'Desativar', () => decide(c, 'retired'), { title: 'Tira do jogo; continua na lista (filtro Desativados)', disabled: c.retired && !c.hidden }),
        button('delete', 'Apagar', () => { if (ask('Apagar "' + c.name + '"? Ele sai do jogo e da lista principal. Os arquivos em assets/ NÃO são removidos e dá para restaurar (filtro Apagados) ou desfazer.')) decide(c, 'retired', true); }, { class: 'danger', disabled: c.hidden }),
        button('fix', 'Marcar para correção', () => decide(c, 'needs-fix'), { disabled: c.registryStatus === 'needs-fix' })),
      c.protected ? el('small', { class: 'cl-warn' }, 'Roupa padrão do jogador: não pode ser desativada nem apagada.') : '',
      labeled('Nome (vazio = original)', edit.label), el('h4', {}, 'Onde pode aparecer'), usesBox,
      labeled('Peso no sorteio de pedestres (vazio = 1; 0 = nunca)', edit.weight), labeled('Anotação', edit.note), save);
    const real = c.issues;
    side.append(el('div', { class: 'vr-refs cl-issues', 'data-role': 'issues' }, el('h4', {}, real.length ? 'Checagem: ' + c.errors + ' erro(s), ' + c.warnings + ' aviso(s)' : 'Checagem: sem problemas'),
      real.length ? el('ul', {}, real.map(i => el('li', { class: 'sev-' + i.severity }, CL_SEVERITY[i.severity] + ': ' + i.message))) : ''));
    const tech = [c.meta?.verts && c.meta.verts.toLocaleString('pt-BR') + ' vértices', c.meta?.bones && c.meta.bones + ' ossos', c.meta?.height && c.meta.height + ' m', c.meta?.hasLod === false ? 'sem LOD' : '', c.inGameCatalog ? 'no catálogo do jogo' : 'fora do catálogo do jogo'].filter(Boolean).join(' · ');
    side.append(el('details', {}, el('summary', {}, 'Dados técnicos'), el('small', {}, tech), el('small', {}, 'Fontes: ' + (c.sources.join(', ') || '—'))));
    if (c.usedBy.length) side.append(el('div', { class: 'vr-refs' }, el('h4', {}, 'Onde é usado'), el('ul', {}, c.usedBy.map(r => el('li', {}, r.type + ' — ' + r.file + ': ' + r.detail)))));
  }

  /* ---------- lote ---------- */
  async function batchApply(newStatus, hidden) {
    const ids = [...picked]; if (!ids.length) return say('Marque personagens primeiro.', true);
    const what = hidden ? 'Apagar' : newStatus === 'retired' ? 'Desativar' : newStatus === 'needs-fix' ? 'Marcar para correção' : 'Manter';
    if (newStatus === 'retired' && !ask(what + ' ' + ids.length + ' personagem(ns)? Saem do jogo' + (hidden ? ' e da lista principal' : '') + '. Nada é removido de assets/ e dá para desfazer.')) return;
    const done = await write(() => command('library.set-status', { ids, status: newStatus, hidden: !!hidden, expectedRevision: revision }), out => what + ': ' + (out && out.ids ? out.ids.length : ids.length) + ' personagem(ns) alterado(s).');
    if (done) { picked.clear(); syncSelection(); }
  }
  async function flagBroken() {
    const probe = await command('library.flag-broken', { dryRun: true }).catch(e => { say(e.message, true); return null; });
    if (!probe) return;
    if (!probe.ids.length) return say('Nenhum personagem com erro ainda sem marcação.');
    if (!ask('Marcar ' + probe.ids.length + ' personagem(ns) com erro como "Para corrigir"? Eles continuam no jogo; é só uma marcação.')) return;
    await write(() => command('library.flag-broken', { expectedRevision: revision }), out => out.ids.length + ' marcado(s) para correção. Use o filtro "Marcados para correção" e Desativar/Apagar em lote.');
  }

  say('Carregando…');
  const ready = refresh().then(() => show(initialId)).then(() => say('')).catch(e => say(e.message, true));
  return { dialog, ready, refresh, show, preview, picked, shown, get items() { return items; }, get selected() { return selected; }, setView: v => { viewMode = v; renderList(); } };
}
document.getElementById('edCharLibrary')?.addEventListener('click', () => openCharacterLibrary());

/* ---------------- selftest do editor (npm run test:editor): só LÊ — abre a biblioteca de verdade e confere lista, filtros, seleção e prévia, sem gravar nada ---------------- */
async function edCharacterLibrarySelfTest() {
  const out = { ok: false, steps: [] }, step = (name, info) => out.steps.push(name + (info !== undefined ? ' — ' + info : ''));
  const wait = async (fn, msg, ms = 20000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('tempo esgotado: ' + (typeof msg === 'function' ? msg() : msg)); await new Promise(r => setTimeout(r, 50)); } };
  const errors = [], onerr = e => errors.push(e.message); addEventListener('error', onerr);
  let lib = null;
  try {
    const button = document.getElementById('edCharLibrary'); if (!button) throw new Error('botão #edCharLibrary ausente no editor');
    button.click(); lib = { dialog: document.querySelector('.cl-dialog') }; if (!lib.dialog || !lib.dialog.open) throw new Error('a biblioteca não abriu');
    const d = lib.dialog, q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)];
    await wait(() => qa('.cl-card').length > 0 || /Nenhum|indispon|falh/i.test(q('.vr-status').textContent) && !/Carregando/.test(q('.vr-status').textContent), 'lista de personagens');
    if (q('.vr-status').classList.contains('bad')) throw new Error('erro ao listar: ' + q('.vr-status').textContent);
    const total = Number(/de (\d+)/.exec(q('.cl-count').textContent)?.[1] || 0), cards = qa('.cl-card').length;
    step('biblioteca aberta', cards + ' cartão(ões) visíveis de ' + total);
    const api = await edApi('character-library'); if (api.characters.length !== total) throw new Error('lista da tela (' + total + ') difere da API (' + api.characters.length + ')');
    if (total) {
      const search = q('[aria-label="Buscar personagem"]'), first = api.characters[0]; search.value = first.id; search.dispatchEvent(new Event('input'));
      if (!q('.cl-card[data-id="' + first.id + '"]')) throw new Error('a busca não achou ' + first.id); search.value = ''; search.dispatchEvent(new Event('input'));
      const role = q('[aria-label="Filtrar por papel"]'); role.value = 'policia'; role.dispatchEvent(new Event('change'));
      const pol = qa('.cl-card').length, expect = api.characters.filter(c => c.role === 'policia' && !c.hidden).length; if (pol !== expect) throw new Error('filtro de papel: ' + pol + ' ≠ ' + expect);
      role.value = ''; role.dispatchEvent(new Event('change')); step('busca e filtro por papel', 'polícia: ' + pol);
      const box = q('.cl-card .cl-check'); box.click(); if (!qa('.cl-card.picked').length || q('[data-act="batch-disable"]').disabled) throw new Error('seleção em lote não habilitou as ações');
      q('[data-act="clear-selection"]').click(); if (qa('.cl-card.picked').length || !q('[data-act="batch-disable"]').disabled) throw new Error('limpar seleção falhou');
      q('[data-act="view"]').click(); if (!q('.cl-grid.cl-list')) throw new Error('modo lista'); q('[data-act="view"]').click(); step('seleção em lote e modo lista');
      const withAsset = api.characters.find(c => c.asset && !c.hidden);
      if (withAsset) {
        q('.cl-card[data-id="' + withAsset.id + '"] .vr-open').click(); await wait(() => q('.cl-side h3')?.textContent === withAsset.name, 'painel de detalhes');
        if (!q('[data-role="cl-canvas"]')) throw new Error('prévia 3D ausente'); await wait(() => q('.cl-preview-msg')?.textContent === '', 'modelo carregado na prévia', 30000);
        if (!q('[data-role="issues"]')) throw new Error('checagem ausente'); step('detalhes + prévia 3D', withAsset.id);
        const th = q('.cl-card[data-id="' + withAsset.id + '"] .cl-th'); th.scrollIntoView({ block: 'nearest' });      // a miniatura só é gerada para o que entra na viewport da lista
        /* a fila é serial (uma miniatura por vez, ~0,3 s cada, bem mais com a máquina ocupada): o prazo cresce com o que está pendente em vez de um limite fixo de 30 s */
        await wait(() => th.style.backgroundImage.startsWith('url("data:image/png'), () => 'miniatura 3D (fila ' + CL_THUMB.queue.length + ', ocupada ' + CL_THUMB.busy + ', em cache ' + CL_THUMB.cache.has(withAsset.id) + (CL_THUMB.cache.get(withAsset.id) === '' ? ' — a geração FALHOU' : '') + ')', 30000 + 1000 * (CL_THUMB.queue.length + 5)); step('miniatura 3D');
      } else step('detalhes + prévia 3D', 'sem modelos convertidos (assets/ ausente): pulado');
    }
    const filter = q('[aria-label="Filtrar por situação"]'); for (const v of Object.keys(CL_FILTERS)) { filter.value = v; filter.dispatchEvent(new Event('change')); }
    step('filtros de situação', Object.keys(CL_FILTERS).length + ' alternados'); filter.value = 'shown'; filter.dispatchEvent(new Event('change'));
    d.close(); await wait(() => !document.querySelector('.cl-dialog'), 'fechar'); lib = null;
    if (errors.length) throw new Error('erros de script: ' + errors.join(' | '));
    out.ok = true; out.personagens = total; out.sinalizados = api.summary.flagged;
  } catch (e) { out.erro = e.message; if (lib && lib.dialog && lib.dialog.open) { try { lib.dialog.close(); } catch (e2) { /* segue */ } } }
  removeEventListener('error', onerr); return out;
}
