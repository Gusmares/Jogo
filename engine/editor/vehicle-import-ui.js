/* NEON ENGINE — importar/reimportar veículo (GLB/glTF ou DFF): arquivo, sugestões com confiança, prévia 3D no formato do jogo
   e ajuste manual das peças. Tudo passa por vehicle.import-analyze / vehicle.import / vehicle.reimport (os mesmos da CLI). */
'use strict';

const VIM_ROLES = {
  body: 'Carroceria', door: 'Porta do motorista', hide: 'Não incluir', wheel: 'Roda',
  'wheel-lf': 'Roda dianteira esquerda', 'wheel-rf': 'Roda dianteira direita', 'wheel-lb': 'Roda traseira esquerda', 'wheel-rb': 'Roda traseira direita',
  'wheel-lm': 'Roda do meio esquerda', 'wheel-rm': 'Roda do meio direita', 'wheel-front': 'Roda dianteira', 'wheel-rear': 'Roda traseira'
};
const VIM_AXES = ['+x', '-x', '+y', '-y', '+z', '-z'];

function openVehicleImport(existing) {                                  // existing = resposta de GET vehicle?id= de um veículo importado
  if (document.querySelector('.vim-dialog')) return;
  const record = existing?.importRecord, reimport = existing ? existing.id : null;
  let analysis = null, stale = true, busy = false, selected = null, overrides = {};

  const status = el('p', { class: 'vr-status', role: 'status' });
  const say = (text, bad) => { status.textContent = text || ''; status.classList.toggle('bad', !!bad); };
  const button = (act, label, run, attrs) => el('button', { type: 'button', 'data-act': act, onclick: run, ...attrs }, label);
  const input = (label, value, attrs) => { const i = el('input', { type: 'text', 'aria-label': label, ...attrs }); i.value = value ?? ''; return i; };
  const select = (label, options, value) => { const s = el('select', { 'aria-label': label }, options.map(([v, t]) => el('option', { value: v }, t))); s.value = value; return s; };
  const hint = el('small', {});
  const labeled = (text, control, extra) => el('label', {}, text, control, extra || '');

  const file = input('Arquivo do modelo', record?.source.file, { placeholder: 'C:\\…\\carro.glb, .gltf ou .dff' });
  const txd = input('Arquivo TXD', record?.source.txd, { placeholder: 'vazio = mesmo nome do DFF' });
  const name = input('Nome do veículo', existing?.resolved?.displayName, { maxlength: 80, disabled: !!reimport });
  const id = input('ID do veículo', reimport, { maxlength: 64, disabled: !!reimport });
  const settings = record?.settings || {};
  const auto = [['', reimport ? 'Como na importação' : 'Automático']];
  const kind = select('Tipo', [...auto, ['car', 'Carro'], ['bike', 'Moto'], ['bus', 'Ônibus / caminhão']], '');
  const up = select('Eixo para cima do arquivo', [...auto, ...VIM_AXES.map(a => [a, a.toUpperCase()])], '');
  const forward = select('Eixo da frente do arquivo', [...auto, ...VIM_AXES.map(a => [a, a.toUpperCase()])], '');
  const scale = input('Escala', '', { type: 'number', min: 0, step: 'any', placeholder: reimport ? String(settings.scale ?? 'automática') : 'automática' });
  const drive = select('Tração', [['', 'Padrão do jogo'], ['front', 'Dianteira'], ['rear', 'Traseira'], ['all', 'Integral']], '');
  const parts = el('div', { class: 'vim-parts' });
  const notes = el('div', { class: 'vim-notes' });
  const canvas = el('canvas', { class: 'vim-canvas', width: 560, height: 380, 'aria-label': 'Prévia do veículo (arraste para girar)' });

  const analyzeButton = button('analyze', 'Analisar e ver prévia', () => analyze(), {});
  const applyButton = button('apply', reimport ? 'Reimportar' : 'Importar como rascunho', () => apply(), { class: 'primary', disabled: true });
  const dialog = el('dialog', { class: 'vim-dialog', 'aria-labelledby': 'vimTitle' },
    el('header', {}, el('h2', { id: 'vimTitle' }, reimport ? 'Reimportar ' + reimport : 'Importar veículo'),
      el('div', { class: 'vr-row' }, analyzeButton, applyButton, button('close', 'Fechar', () => { if (!busy) dialog.close(); }))),
    status,
    el('div', { class: 'vim-content' },
      el('section', {},
        canvas,
        el('div', { class: 'vr-row' }, [['3/4', .7, .35], ['Lado', Math.PI / 2, 0], ['Frente', 0, 0], ['Topo', Math.PI / 2, 1.55]].map(([label, y, p]) =>
          button('view', label, () => { yaw = y; pitch = p; draw(); }))),
        el('small', {}, 'Seta amarela = frente. Anéis = rodas. A caixa mostra a peça escolhida na lista.'),
        notes),
      el('section', {},
        el('div', { class: 'vim-form' },
          el('label', { class: 'vim-wide' }, 'Arquivo do modelo', el('span', { class: 'vr-row' }, file, button('pick', 'Escolher…', () => pick(file, 'Modelo', ['glb', 'gltf', 'dff'])))),
          el('label', { class: 'vim-wide' }, 'TXD (só DFF)', el('span', { class: 'vr-row' }, txd, button('pick-txd', 'Escolher…', () => pick(txd, 'Texturas', ['txd'])))),
          labeled('Nome', name), labeled('ID (a-z, 0-9, _)', id), labeled('Tipo', kind), labeled('Tração', drive),
          labeled('Para cima', up), labeled('Frente', forward), labeled('Escala', scale)),
        hint, parts)));
  if (reimport) drive.disabled = true;
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  dialog.addEventListener('close', () => {
    renderer3d?.dispose(); renderer3d?.forceContextLoss(); dialog.remove();
    edApi('vehicle-command', { command: 'vehicle.import-discard' }).catch(() => {});
  });
  document.body.append(dialog); dialog.showModal();

  /* ---------- pedidos ---------- */
  const command = (cmd, args) => edApi('vehicle-command', { command: cmd, args });
  const request = () => ({
    file: file.value.trim(), ...(txd.value.trim() && { txd: txd.value.trim() }), ...(kind.value && { kind: kind.value }), ...(up.value && { up: up.value }),
    ...(forward.value && { forward: forward.value }), ...(scale.value && { scale: Number(scale.value) }), roles: overrides
  });
  function sync() {
    applyButton.disabled = busy || stale || !analysis || !!analysis.problems.length || (!reimport && (!name.value.trim() || !id.value.trim()));
    analyzeButton.disabled = busy;
    dialog.classList.toggle('busy', busy);
  }
  function changed() { stale = true; if (analysis) say('Ajustes mudaram: atualize a prévia.'); sync(); }
  for (const control of [file, txd, kind, up, forward, scale]) control.addEventListener(control.tagName === 'SELECT' ? 'change' : 'input', () => {
    if (control === file) { overrides = {}; selected = null; if (!reimport) { if (!name.value.trim() || name.dataset.auto) suggestName(); } }
    changed();
  });
  const slug = text => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  function suggestName() {
    const base = file.value.split(/[\\/]/).pop().replace(/\.[a-z]+$/i, '');
    name.value = base.slice(0, 80); name.dataset.auto = '1';
    if (!id.dataset.typed) id.value = slug(base);
  }
  name.addEventListener('input', () => { delete name.dataset.auto; if (!id.dataset.typed) id.value = slug(name.value); sync(); });
  id.addEventListener('input', () => { id.dataset.typed = '1'; sync(); });
  async function pick(target, label, extensions) {
    try {
      const out = await edApi('pick', { title: 'Escolha o arquivo', filters: [{ name: label, extensions }] });
      if (out.files?.[0]) { target.value = out.files[0]; target.dispatchEvent(new Event('input')); }
    } catch (e) { say(e.message + ' (digite o caminho do arquivo)', true); }
  }

  async function analyze() {
    if (busy) return;
    busy = true; sync(); say('Lendo e convertendo… modelos grandes demoram alguns segundos.');
    try {
      const out = await command('vehicle.import-analyze', { ...request(), preview: true, ...(reimport && { reimport }) });
      analysis = out; stale = false;
      render();
      await showPreview();
      say(out.problems.length ? out.problems.join(' ') : 'Confira a prévia e as peças.', !!out.problems.length);
    } catch (e) { analysis = null; say(e.message, true); }
    finally { busy = false; sync(); }
  }
  async function apply() {
    if (busy || stale || !analysis) return;
    const report = analysis.report;
    if (report) {
      const doubts = report.ambiguous.length + report.missing.length + (report.adjustments?.lost.length || 0) + (report.adjustments?.review.length || 0);
      if (doubts && !confirm('A reimportação tem ' + doubts + ' ponto(s) para conferir (listados abaixo da prévia). Continuar?')) return;
    }
    busy = true; sync(); say('Gravando…');
    try {
      const target = reimport || id.value.trim();
      await command(reimport ? 'vehicle.reimport' : 'vehicle.import', { ...request(), id: target,
        ...(reimport ? { expectedRevision: analysis.revision } : { displayName: name.value.trim(), ...(drive.value && { drive: drive.value }) }) });
      forgetVehicleType(target);
      for (const key of [...TH.cache.keys()]) if (key.startsWith('vr:' + target + ':') || key === 'm:' + target) TH.cache.delete(key);
      await edLoadModels();
      busy = false; dialog.close();
      openVehicleRegistry(target);
      edToast((reimport ? 'Reimportado: ' : 'Importado como rascunho: ') + target, 4000);
    } catch (e) { say(e.message, true); busy = false; sync(); }
  }

  /* ---------- lista de peças, sugestões e relatório ---------- */
  function render() {
    const a = analysis, s = a.suggestions;
    const gltf = a.format === 'gltf';
    up.disabled = forward.disabled = scale.disabled = !gltf;
    txd.disabled = gltf;
    const level = (label, g, value) => label + ': ' + value + (g ? ' (confiança ' + g.confidence + ' — ' + g.reason + ')' : '');
    hint.textContent = gltf
      ? ['up', 'forward', 'scale', 'kind'].map(k => level({ up: 'Cima', forward: 'Frente', scale: 'Escala', kind: 'Tipo' }[k], String(s[k]?.value) === String(a.settings[k]) ? s[k] : null, String(a.settings[k]).toUpperCase())).join(' · ')
      : 'DFF: orientação, escala, rodas e porta vêm da hierarquia do arquivo. Dá para esconder peças; rodas e pivôs são ajustados no Studio.';
    const bike = a.settings.kind === 'bike';
    const roles = bike ? ['body', 'wheel-front', 'wheel-rear', 'hide'] : ['body', 'door', 'wheel-lf', 'wheel-rf', 'wheel-lb', 'wheel-rb', 'wheel-lm', 'wheel-rm', 'hide'];
    parts.replaceChildren(...a.nodes.map(node => {
      const options = gltf ? roles : [node.auto, 'hide'];                // DFF: incluir (papel da hierarquia) ou não
      const role = select('Papel de ' + node.key, options.map(r => [r, VIM_ROLES[r] || r]), node.role);
      role.addEventListener('change', () => {
        overrides[node.key] = role.value;
        changed();
      });
      const row = el('div', { class: 'vim-part' + (node.key === selected ? ' on' : ''), 'data-key': node.key },
        el('button', { type: 'button', title: node.parent ? 'dentro de ' + node.parent : node.key, onclick: () => {
          selected = node.key;
          parts.querySelectorAll('.vim-part').forEach(p => p.classList.toggle('on', p.dataset.key === selected));
          highlight(); draw();
        } }, node.key), role,
        el('small', { class: 'vim-' + ({ alta: 'high', média: 'mid', baixa: 'low' }[node.confidence] || 'manual'), title: node.reason }, node.confidence + ' · ' + node.reason));
      return row;
    }));
    const list = (title, items, bad) => items?.length ? el('div', { class: 'vr-refs' + (bad ? ' vim-bad' : '') }, el('h4', {}, title), el('ul', {}, items.map(i => el('li', {}, i)))) : '';
    const r = a.report;
    notes.replaceChildren(
      el('small', {}, a.dims ? 'Resultado: ' + a.dims.len + ' x ' + a.dims.width + ' x ' + a.dims.height + ' m · ' + a.wheels.length + ' rodas' + (a.door ? ' · porta' : ' · sem porta') : ''),
      list('Avisos', a.warnings), ...(r ? [
        el('small', {}, r.unchanged + ' peça(s) sem mudança.'),
        list('Renomeadas (reconhecidas)', r.renamed.map(x => x.from + ' → ' + x.to + ' · ' + (VIM_ROLES[x.role] || x.role))),
        list('Malha mudou (papel mantido)', r.changed),
        list('Ambíguas: confira', r.ambiguous.map(x => x.name + ' · ' + (VIM_ROLES[x.role] || x.role) + ' · ' + x.reason), true),
        list('Sumiram do arquivo', r.missing.map(x => x.name + ' · ' + (VIM_ROLES[x.role] || x.role)), true),
        list('Ajustes mantidos', r.adjustments?.kept), list('Ajustes para conferir', r.adjustments?.review, true), list('Ajustes perdidos', r.adjustments?.lost, true)
      ] : []));
  }

  /* ---------- prévia ---------- */
  let renderer3d = null, scene3d, camera3d, model = null, marks = null, box = null, yaw = .7, pitch = .35, radius = 3;
  const center = new THREE.Vector3();
  function init3d() {
    if (renderer3d) return;
    renderer3d = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer3d.outputEncoding = renderer.outputEncoding;
    scene3d = new THREE.Scene();
    scene3d.add(new THREE.HemisphereLight(0xffffff, 0x5a5f66, .95));
    const sun = new THREE.DirectionalLight(0xffffff, .9); sun.position.set(3, 5, 4); scene3d.add(sun);
    camera3d = new THREE.PerspectiveCamera(32, canvas.width / canvas.height, .05, 500);
  }
  function draw() {
    if (!renderer3d || !dialog.open) return;
    const distance = radius / Math.sin(16 * Math.PI / 180) * 1.05, flat = Math.cos(pitch) * distance;
    camera3d.position.set(center.x + Math.sin(yaw) * flat, center.y + Math.sin(pitch) * distance, center.z + Math.cos(yaw) * flat);
    camera3d.lookAt(center);
    renderer3d.render(scene3d, camera3d);
  }
  function highlight() {
    if (box) { scene3d.remove(box); box = null; }
    const node = analysis?.nodes.find(n => n.key === selected);
    if (!node || !model) return;
    const half = new THREE.Vector3(...node.size).multiplyScalar(.5), mid = new THREE.Vector3(...node.center);
    box = new THREE.Box3Helper(new THREE.Box3(mid.clone().sub(half), mid.clone().add(half)), 0xff4fa0);
    box.material.depthTest = false;
    scene3d.add(box);
  }
  async function showPreview() {
    init3d();
    for (const old of [model, marks, box]) if (old) scene3d.remove(old);
    model = marks = box = null;
    if (!analysis.preview) { renderer3d.clear(); return; }
    const type = await loadVehicleType(analysis.preview);
    delete vehTypes[analysis.preview]; delete vehReady[analysis.preview];
    model = makeVehicleMesh(type, 0x9aa4ae);
    scene3d.add(model);
    marks = new THREE.Group();
    for (const wheel of analysis.wheels) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(wheel.r * 1.08, .02, 6, 40), new THREE.MeshBasicMaterial({ color: wheel.slot.endsWith('f') || wheel.slot === 'front' ? 0x52e0c0 : 0xffca63, depthTest: false }));
      ring.position.fromArray(wheel.pos); ring.rotation.y = Math.PI / 2; marks.add(ring);
    }
    const dims = analysis.dims;
    marks.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, dims.height + .2, 0), dims.len * .6, 0xffe14a, .4, .25));
    scene3d.add(marks);
    center.set(0, dims.height / 2, 0);
    radius = Math.max(dims.len, dims.width, dims.height) * .62;
    highlight(); draw();
    setTimeout(draw, 300); setTimeout(draw, 1500);                      // texturas chegam depois
  }
  let drag = null;
  canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    yaw -= (e.clientX - drag[0]) * .01;
    pitch = Math.min(1.55, Math.max(-.4, pitch + (e.clientY - drag[1]) * .01));
    drag = [e.clientX, e.clientY];
    draw();
  });

  say(reimport ? 'Escolha o arquivo novo (ou mantenha) e analise.' : 'Escolha um arquivo .glb, .gltf ou .dff. O original não é alterado.');
  sync();
  if (reimport && file.value) analyze();
}
