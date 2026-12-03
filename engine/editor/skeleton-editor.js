/* Editor estrutural. Trabalha em cópia do rig e da geometria; nunca altera o cache de skins. */
'use strict';
const SE = { on: false, doc: null, actor: null, saved: '', undo: [], redo: [], filter: '', collection: '', selected: null, axes: true, bind: false, weightsView: false, vertex: 0, isolation: false, helpers: new THREE.Group(), material: null };
function seCapture(a, skin) {
  const sk = a.mesh.skeleton, ix = a.mesh.geometry.attributes.skinIndex, wt = a.mesh.geometry.attributes.skinWeight;
  const bones = a.info.map((b, i) => ({ id: b.id, name: b.name, parent: b.parent >= 0 ? a.info[b.parent].id : null,
    pos: a.ap.restP[i].toArray(), rot: a.ap.restQ[i].toArray(), scale: [1, 1, 1], inverse: sk.boneInverses[i].toArray(),
    length: .1, collection: (aeBoneGroups(a)[i] || 'body'), hidden: false, locked: false, target: null, limits: [[-180, 180], [-180, 180], [-180, 180]] }));
  const weights = [];
  for (const b of bones) { const child = bones.find(c => c.parent === b.id); if (child) b.length = Math.max(.001, Math.hypot(...child.pos)); }
  for (let v = 0; v < ix.count; v++) { const m = new Map(); for (const get of ['getX', 'getY', 'getZ', 'getW']) { const w = wt[get](v), b = a.info[ix[get](v)]; if (w > 0 && b) m.set(b.id, (m.get(b.id) || 0) + w); } const row = [...m], sum = row.reduce((s, p) => s + p[1], 0); weights.push(sum ? row.map(p => [p[0], p[1] / sum]) : [[bones[0].id, 1]]); }
  return { version: 1, skin, bones, weights, sockets: [] };
}
function seDirty() { return !!SE.doc && JSON.stringify(SE.doc) !== SE.saved; }
function seBone() { return SE.doc && SE.doc.bones.find(b => b.id === SE.selected); }
function seTopological(doc) {
  const sorted = [], pending = doc.bones.slice(), seen = new Set();
  while (pending.length) { const i = pending.findIndex(b => b.parent === null || seen.has(b.parent)); if (i < 0) throw new Error('A operação criaria um ciclo de parentesco.'); const b = pending.splice(i, 1)[0]; sorted.push(b); seen.add(b.id); }
  doc.bones = sorted;
}
function seApply(a, doc) {
  const valid = validateSkeleton(doc); if (!valid.ok) throw new Error(valid.error);
  if (a.mesh.geometry.attributes.position.count !== doc.weights.length) throw new Error('O número de vértices mudou. Este rig pertence a outra malha.');
  const old = a.mesh.skeleton, map = new Map(), bones = [], info = [], index = {}, restW = [];
  // Preserva objetos anexados ao osso, pelo ID estável.
  const attached = [];
  a.bones.forEach((b, i) => b.children.filter(c => !c.isBone).forEach(o => attached.push([o, a.info[i].id])));
  a.bones.filter(b => !b.parent || !b.parent.isBone).forEach(b => { if (b.parent) b.parent.remove(b); });
  doc.bones.forEach((b, i) => {
    const bone = new THREE.Bone(); bone.name = b.name; bone.position.fromArray(b.pos); bone.quaternion.fromArray(b.rot); bone.scale.fromArray(b.scale);
    const parent = b.parent === null ? -1 : map.get(b.parent); if (parent >= 0) bones[parent].add(bone); else a.mesh.add(bone);
    map.set(b.id, i); index[b.name] = i; bones.push(bone); bone.updateMatrix();
    info.push({ id: b.id, name: b.name, parent, local: bone.matrix.toArray(), inverse: b.inverse.slice() });
    restW.push(parent >= 0 ? restW[parent].clone().multiply(bone.quaternion) : bone.quaternion.clone());
  });
  a.bones = bones; a.info = info; a.index = index; a.restW = restW;
  const geometry = a.mesh.geometry.clone(); a.mesh.geometry = geometry;
  const indices = [], weights = [];
  doc.weights.forEach(row => { for (let i = 0; i < 4; i++) { indices.push(row[i] ? map.get(row[i][0]) : 0); weights.push(row[i] ? row[i][1] : 0); } });
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4)); geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  if (a._seGeometry) a._seGeometry.dispose(); a._seGeometry = geometry;
  a.group.updateMatrixWorld(true); a.mesh.bind(new THREE.Skeleton(bones, doc.bones.map(b => new THREE.Matrix4().fromArray(b.inverse))), new THREE.Matrix4()); old.dispose();
  attached.forEach(([o, id]) => { const i = map.get(id); bones[i === undefined ? 0 : i].add(o); });
  a.ap = new AnimPlayer(a); a._seDoc = JSON.parse(JSON.stringify(doc));
  if (a.rig) { a.rig = null; } // Le rig já contém os ossos estendidos; não estender novamente.
}
function seRefreshActor() {
  const a = aeA(); if (!a || !SE.doc) return;
  // Restaura materiais de viewport antes de trocar a geometria de edição.
  const entry = AVP.materials.get(a.mesh); if (entry && entry.geometry) { a.mesh.geometry.dispose(); a.mesh.geometry = entry.geometry; entry.geometry = null; }
  seApply(a, SE.doc); AE.apKey = ''; avSelect(-1); aeRigSync();
  const i = a.info.findIndex(b => b.id === SE.selected); if (i >= 0) aeSelectBone(i); SE.actor = a; SE.visualKey = ''; seRenderUI();
}
function seChange(fn) {
  if (!SE.on || !SE.doc) return;
  const before = JSON.stringify(SE.doc);
  try { fn(SE.doc); seTopological(SE.doc);
    for (const b of JSON.parse(before).bones.filter(b => b.locked)) { const after = SE.doc.bones.find(c => c.id === b.id); if (!after) throw new Error('Osso bloqueado: ' + b.name); if (after.locked && ['name', 'parent', 'pos', 'rot', 'scale', 'length', 'inverse', 'target', 'limits'].some(k => JSON.stringify(b[k]) !== JSON.stringify(after[k]))) throw new Error('Desbloqueie ' + b.name + ' antes de editar.'); }
    const r = validateSkeleton(SE.doc); if (!r.ok) throw new Error(r.error); }
  catch (e) { SE.doc = JSON.parse(before); edToast(e.message, 5000); seRenderUI(); return; }
  SE.undo.push(before); if (SE.undo.length > 20) SE.undo.shift(); SE.redo = []; seRefreshActor();
}
function seHistory(redo) { const from = redo ? SE.redo : SE.undo, to = redo ? SE.undo : SE.redo; if (!from.length) return; to.push(JSON.stringify(SE.doc)); SE.doc = JSON.parse(from.pop()); seRefreshActor(); }
async function seOpen() {
  if (!AE.ready || !aeA()) { edToast('Espere o personagem carregar.'); return; }
  if (AE.dirty && !(await aeSave())) return;
  AE.playing = false; SE.actor = aeA(); SE.doc = SE.actor._seDoc ? JSON.parse(JSON.stringify(SE.actor._seDoc)) : seCapture(SE.actor, AE.skin);
  SE.saved = JSON.stringify(SE.doc); SE.selected = SE.doc.bones[0].id; SE.undo = []; SE.redo = []; SE.on = true; SE.bind = false;
  SE.original = JSON.parse(SE.saved); SE.isolation = false; SE.weightsView = false; seRenderUI();
}
function seClose() {
  if (seDirty() && !confirm('Descartar as alterações não salvas do esqueleto?')) return false;
  if (seDirty()) { SE.doc = JSON.parse(SE.saved); seRefreshActor(); }
  SE.on = false; SE.bind = false; SE.weightsView = false; SE.helpers.visible = false; AE.apKey = '';
  const entry = aeA() && AVP.materials.get(aeA().mesh); if (entry) aeA().mesh.material = Array.isArray(entry.original) ? entry.variants : entry.variants[0];
  const ui = document.getElementById('sePanel'); if (ui) ui.remove(); document.body.classList.remove('ed-skeleton'); aeAttachGizmo(); return true;
}
async function seSave() {
  const r = validateSkeleton(SE.doc); if (!r.ok) { edToast(r.error, 5000); return; }
  const snapshot = JSON.stringify(SE.doc);
  try { await edApi('save-skeleton', JSON.parse(snapshot)); SE.saved = snapshot; edToast('Esqueleto salvo para ' + SE.doc.skin); seRenderUI(); } catch (e) { edToast('Não salvou o esqueleto: ' + e.message, 5000); }
}
function seNew(kind) {
  const b = seBone(); if (!b) return;
  const name = prompt(kind === 'virtual' ? 'Nome do osso virtual:' : 'Nome do novo osso:', b.name + '_novo'); if (!name) return;
  seChange(d => {
    let id = 1; while (d.bones.some(b => b.id === id)) id++;
    const child = { ...JSON.parse(JSON.stringify(b)), id, name: name.trim(), parent: b.id, pos: [0, b.length, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1], target: kind === 'virtual' ? b.id : null, hidden: false, locked: false };
    d.bones.push(child); SE.selected = id;
  });
}
function seDelete() {
  const b = seBone(); if (!b || b.parent === null || b.locked) { edToast('A raiz e ossos bloqueados não podem ser excluídos.'); return; }
  if (!confirm('Excluir ' + b.name + '? Filhos, sockets e pesos serão transferidos para o pai.')) return;
  seChange(d => {
    const a = aeA(), parentIndex = a.info.findIndex(x => x.id === b.parent), inverse = a.bones[parentIndex].matrixWorld.clone().invert();
    for (const child of d.bones) if (child.parent === b.id) { const i = a.info.findIndex(x => x.id === child.id), local = inverse.clone().multiply(a.bones[i].matrixWorld), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); local.decompose(p, q, s); child.pos = p.toArray(); child.rot = q.toArray(); child.scale = s.toArray(); child.parent = b.parent; }
    d.bones.forEach(c => { if (c.target === b.id) c.target = b.parent; });
    d.weights = d.weights.map(row => { const m = new Map(); row.forEach(([id, w]) => { id = id === b.id ? b.parent : id; m.set(id, (m.get(id) || 0) + w); }); return [...m]; });
    d.sockets.forEach(s => { if (s.bone === b.id) s.bone = b.parent; }); d.bones = d.bones.filter(x => x.id !== b.id); SE.selected = b.parent;
  });
}
function seDuplicate(mirror) {
  const source = seBone(); if (!source) return;
  const name = prompt('Nome da cópia:', source.name + (mirror ? '_espelho' : '_copia')); if (!name) return;
  seChange(d => { let id = 1; while (d.bones.some(b => b.id === id)) id++; const b = JSON.parse(JSON.stringify(source)); b.id = id; b.name = name.trim(); b.locked = false;
    if (mirror) { b.pos[0] *= -1; b.rot[1] *= -1; b.rot[2] *= -1; const m = new THREE.Matrix4().makeScale(-1, 1, 1); b.inverse = m.clone().multiply(new THREE.Matrix4().fromArray(b.inverse)).multiply(m).toArray(); }
    // Duplicar a raiz cria um filho dela, mantendo uma única raiz.
    if (b.parent === null) b.parent = source.id; d.bones.push(b); SE.selected = id;
  });
}
function seReparent(id) {
  const b = seBone(); if (!b || b.locked || b.parent === null) return;
  seChange(d => {
    if (id === b.id) throw new Error('Um osso não pode ser pai dele mesmo.');
    const a = aeA(), i = a.info.findIndex(x => x.id === b.id), pi = a.info.findIndex(x => x.id === id);
    const local = a.bones[pi].matrixWorld.clone().invert().multiply(a.bones[i].matrixWorld), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); local.decompose(p, q, s);
    b.parent = id; b.pos = p.toArray(); b.rot = q.toArray(); b.scale = s.toArray();
  });
}
function seSetWeight(value) {
  const b = seBone(); if (!b || b.locked) return;
  seChange(d => { const row = d.weights[SE.vertex]; if (!row) throw new Error('Vértice inválido'); let other = row.filter(p => p[0] !== b.id).sort((a, b) => b[1] - a[1]).slice(0, 3); const sum = other.reduce((s, p) => s + p[1], 0);
    if (!other.length && value < 1) { const parent = b.parent ?? d.bones.find(x => x.id !== b.id)?.id; if (parent == null) value = 1; else { other = [[parent, 1]]; } }
    const total = sum || 1; d.weights[SE.vertex] = (value > 0 ? [[b.id, value]] : []).concat(other.map(p => [p[0], p[1] / total * (1 - value)])).filter(p => p[1] > 0);
  });
}
function sePose() {
  if (!SE.on || !aeA() || !SE.doc) return false;
  const a = aeA();
  if (SE.bind) a.mesh.skeleton.pose();
  else SE.doc.bones.forEach((b, i) => { a.bones[i].position.fromArray(b.pos); a.bones[i].quaternion.fromArray(b.rot); a.bones[i].scale.fromArray(b.scale); });
  a.group.updateMatrixWorld(true);
  SE.doc.bones.forEach((b, i) => { if (b.target == null || SE.bind) return; const target = a.bones[SE.doc.bones.findIndex(x => x.id === b.target)], bone = a.bones[i]; if (!target) return; const p = target.getWorldPosition(new THREE.Vector3()); bone.parent.worldToLocal(p); bone.position.copy(p); });
  a.group.updateMatrixWorld(true); return true;
}
function seApplyRuntime(a) {
  const doc = a._seDoc; if (!doc || SE.on && a === aeA()) return;
  doc.bones.forEach((b, i) => {
    const rest = new THREE.Quaternion().fromArray(b.rot), delta = rest.clone().invert().multiply(a.bones[i].quaternion), e = new THREE.Euler().setFromQuaternion(delta, 'XYZ'), values = [e.x, e.y, e.z];
    for (let k = 0; k < 3; k++) values[k] = Math.max(b.limits[k][0] * Math.PI / 180, Math.min(b.limits[k][1] * Math.PI / 180, values[k]));
    a.bones[i].quaternion.copy(rest).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...values)));
  });
  a.group.updateMatrixWorld(true);
  doc.bones.forEach((b, i) => { if (b.target == null) return; const index = doc.bones.findIndex(c => c.id === b.target), bone = a.bones[i]; if (index < 0) return; const p = a.bones[index].getWorldPosition(new THREE.Vector3()); bone.parent.worldToLocal(p); bone.position.copy(p); });
  a.group.updateMatrixWorld(true);
}
function seVisuals() {
  if (!SE.on || !SE.doc || !aeA()) { SE.helpers.visible = false; return; }
  const a = aeA(); SE.helpers.visible = true;
  if (AE.skel) SE.doc.bones.forEach((b, i) => { const visible = !b.hidden && (!SE.isolation || SE.selected === b.id); AE.skel.joints[i].visible = visible; if (!visible) { const j = i * 6; for (let k = 0; k < 3; k++) AE.skel.pos[j + k] = AE.skel.pos[j + 3 + k]; AE.skel.lines.geometry.attributes.position.needsUpdate = true; } });
  const key = [SE.selected, SE.axes, SE.bind, SE.isolation, SE.weightsView, SE.vertex, SE.undo.length, SE.redo.length].join('|');
  const entry = AVP.materials.get(a.mesh);
  if (SE.visualKey === key) { if (SE.weightsView && SE.material) a.mesh.material = SE.material; return; }
  SE.visualKey = key;
  while (SE.helpers.children.length) { const c = SE.helpers.children[0]; SE.helpers.remove(c); c.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(x => x.dispose()); } }); }
  SE.doc.bones.forEach((b, i) => {
    const visible = !b.hidden && (!SE.isolation || SE.selected === b.id); if (AE.skel) { AE.skel.joints[i].visible = visible; if (!visible) { const j = i * 6; AE.skel.pos[j] = AE.skel.pos[j + 3]; AE.skel.pos[j + 1] = AE.skel.pos[j + 4]; AE.skel.pos[j + 2] = AE.skel.pos[j + 5]; AE.skel.lines.geometry.attributes.position.needsUpdate = true; } }
    if (!visible) return;
    if (SE.axes || b.id === SE.selected) { const axes = new THREE.AxesHelper(b.length); a.bones[i].getWorldPosition(axes.position); a.bones[i].getWorldQuaternion(axes.quaternion); SE.helpers.add(axes); }
    if (b.id === SE.selected) for (let axis = 0; axis < 3; axis++) { const points = [], limit = b.limits[axis]; for (let n = 0; n <= 24; n++) { const t = THREE.MathUtils.degToRad(limit[0] + (limit[1] - limit[0]) * n / 24), x = Math.sin(t) * .14, y = Math.cos(t) * .14; points.push(axis === 0 ? new THREE.Vector3(0, x, y) : axis === 1 ? new THREE.Vector3(x, 0, y) : new THREE.Vector3(x, y, 0)); } const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color: [0xb47d7d, 0x86a88a, 0x869bb5][axis], depthTest: false })); a.bones[i].getWorldPosition(line.position); a.bones[i].parent.getWorldQuaternion(line.quaternion); SE.helpers.add(line); }
  });
  for (const socket of SE.doc.sockets) { const i = SE.doc.bones.findIndex(b => b.id === socket.bone), axes = new THREE.AxesHelper(.08); const local = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(socket.pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...socket.rot.map(v => v * Math.PI / 180))), new THREE.Vector3(1, 1, 1)); local.premultiply(a.bones[i].matrixWorld); local.decompose(axes.position, axes.quaternion, axes.scale); SE.helpers.add(axes); }
  AVP.scene.add(SE.helpers);
  if (SE.weightsView) {
    const colors = [], selected = SE.selected; SE.doc.weights.forEach(row => { const w = (row.find(p => p[0] === selected) || [0, 0])[1]; colors.push(w, .15 + .6 * w, 1 - w); });
    a.mesh.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    if (!SE.material) SE.material = new THREE.MeshBasicMaterial({ vertexColors: true, skinning: true, side: THREE.DoubleSide }); a.mesh.material = SE.material;
  } else if (entry) a.mesh.material = Array.isArray(entry.original) ? entry.variants : entry.variants[0];
}
function seRenderUI() {
  if (!SE.on) return; document.body.classList.add('ed-skeleton'); let root = document.getElementById('sePanel'); if (!root) { root = document.createElement('div'); root.id = 'sePanel'; document.getElementById('edLeft').append(root); } root.replaceChildren();
  const button = (label, fn) => { const e = document.createElement('button'); e.textContent = label; e.onclick = fn; root.append(e); return e; };
  const label = (text, e) => { const l = document.createElement('label'); l.append(document.createTextNode(text), e); root.append(l); return e; };
  const input = (title, value, fn, type = 'text') => { const e = document.createElement('input'); e.type = type; e.value = value; e.onchange = () => fn(type === 'number' ? +e.value : e.value); return label(title, e); };
  const choose = (title, values, value, fn) => { const e = document.createElement('select'); values.forEach(([v, t]) => e.add(new Option(t, v))); e.value = value; e.onchange = () => fn(e.value); return label(title, e); };
  const toggle = (title, value, fn) => { const e = document.createElement('input'); e.type = 'checkbox'; e.checked = value; e.onchange = () => fn(e.checked); return label(title, e); };
  const h = document.createElement('h3'); h.textContent = 'Esqueleto' + (seDirty() ? ' · não salvo' : ''); root.append(h);
  button('Salvar rig', seSave); button('Voltar à animação', seClose); button('Desfazer', () => seHistory(false)).disabled = !SE.undo.length; button('Refazer', () => seHistory(true)).disabled = !SE.redo.length;
  input('Buscar osso', SE.filter, v => { SE.filter = v; seRenderUI(); });
  choose('Bone Collection', [['', 'Todas'], ...[...new Set(SE.doc.bones.map(b => b.collection))].sort().map(v => [v, v])], SE.collection, v => { SE.collection = v; seRenderUI(); });
  const tree = document.createElement('div'); tree.className = 'se-tree'; root.append(tree);
  for (const b of SE.doc.bones) {
    if (SE.filter && !b.name.toLowerCase().includes(SE.filter.toLowerCase()) || SE.collection && b.collection !== SE.collection) continue;
    let depth = 0, p = b.parent; while (p != null) { depth++; p = SE.doc.bones.find(x => x.id === p).parent; }
    const e = document.createElement('button'); e.style.paddingLeft = (6 + depth * 10) + 'px'; e.classList.toggle('on', b.id === SE.selected); e.textContent = (b.locked ? '🔒 ' : '') + b.name + (b.target != null ? ' · virtual' : ''); e.onclick = () => { SE.selected = b.id; aeSelectBone(SE.doc.bones.indexOf(b)); seRenderUI(); }; tree.append(e);
  }
  button('Criar osso', () => seNew('bone')); button('Virtual Bone', () => seNew('virtual')); button('Duplicar', () => seDuplicate(false)); button('Espelhar em X', () => seDuplicate(true)); button('Excluir osso', seDelete);
  const b = seBone(); if (!b) return;
  toggle('Bloquear edição', b.locked, v => seChange(() => b.locked = v)); toggle('Ocultar osso', b.hidden, v => seChange(() => b.hidden = v)); toggle('Isolar osso', SE.isolation, v => SE.isolation = v); toggle('Eixos e comprimento', SE.axes, v => SE.axes = v);
  const editable = document.createElement('fieldset'); editable.disabled = b.locked; root.append(editable); const start = root.children.length;
  input('Nome', b.name, v => seChange(() => b.name = v.trim())); input('Coleção / região', b.collection, v => seChange(() => b.collection = v.trim()));
  if (b.parent !== null) choose('Pai', SE.doc.bones.filter(x => x.id !== b.id).map(x => [x.id, x.name]), b.parent, v => seReparent(+v));
  if (b.target != null) choose('Alvo virtual', SE.doc.bones.filter(x => x.id !== b.id).map(x => [x.id, x.name]), b.target, v => seChange(() => b.target = +v));
  input('Comprimento (m)', b.length, v => seChange(d => { const ratio = v / b.length; d.bones.filter(c => c.parent === b.id).forEach(c => c.pos = c.pos.map(n => n * ratio)); b.length = v; }), 'number').step = .01;
  choose('Limites anatômicos', [['', 'Escolher preset…'], ['elbow', 'Cotovelo · eixo X'], ['knee', 'Joelho · eixo X'], ['free', 'Livre']], '', v => { if (!v) return; seChange(() => b.limits = v === 'free' ? [[-180,180],[-180,180],[-180,180]] : v === 'elbow' ? [[0,145],[-10,10],[-10,10]] : [[0,150],[-5,5],[-5,5]]); });
  for (let axis = 0; axis < 3; axis++) {
    input('Pivô ' + 'XYZ'[axis] + ' (m)', b.pos[axis], v => seChange(() => b.pos[axis] = v), 'number').step = .001;
    const euler = new THREE.Euler().setFromQuaternion(new THREE.Quaternion().fromArray(b.rot));
    input('Orientação ' + 'XYZ'[axis] + ' (°)', THREE.MathUtils.radToDeg(euler.toArray()[axis]), v => seChange(() => { const arr = euler.toArray(); arr[axis] = THREE.MathUtils.degToRad(v); b.rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(...arr)).toArray(); }), 'number').step = 1;
    for (let end = 0; end < 2; end++) input('Limite ' + 'XYZ'[axis] + (end ? ' máximo' : ' mínimo'), b.limits[axis][end], v => seChange(() => b.limits[axis][end] = v), 'number');
  }
  button('Resetar transformação', () => seChange(() => { const original = SE.original.bones.find(x => x.id === b.id); if (original) { b.pos = original.pos.slice(); b.rot = original.rot.slice(); b.scale = original.scale.slice(); } else { b.pos = [0, 0, 0]; b.rot = [0, 0, 0, 1]; b.scale = [1, 1, 1]; } }));
  [...root.children].slice(start).forEach(e => editable.append(e));
  choose('Pose de referência', [['rest', 'Rest Pose'], ['bind', 'Bind Pose']], SE.bind ? 'bind' : 'rest', v => SE.bind = v === 'bind');
  button('Usar Rest Pose como Bind Pose', () => { if (!confirm('Recalcular o vínculo da malha usando a Rest Pose atual?')) return; seChange(d => { SE.bind = false; sePose(); const a = aeA(), actorMatrix = a.group.matrixWorld.clone(); d.bones.forEach((b, i) => b.inverse = a.bones[i].matrixWorld.clone().invert().multiply(actorMatrix).toArray()); }); });
  button('Criar socket neste osso', () => { const name = prompt('Nome do socket:', b.name + '_socket'); if (name) seChange(d => d.sockets.push({ name, bone: b.id, pos: [0, 0, 0], rot: [0, 0, 0] })); });
  for (const socket of SE.doc.sockets.filter(s => s.bone === b.id)) { for (let axis = 0; axis < 3; axis++) { input(socket.name + ' · posição ' + 'XYZ'[axis], socket.pos[axis], v => seChange(() => socket.pos[axis] = v), 'number').step = .01; input(socket.name + ' · rotação ' + 'XYZ'[axis], socket.rot[axis], v => seChange(() => socket.rot[axis] = v), 'number').step = 1; } button('Remover socket ' + socket.name, () => seChange(d => d.sockets = d.sockets.filter(s => s !== socket))); }
  toggle('Mapa de Skin Weights', SE.weightsView, v => SE.weightsView = v);
  input('Vértice (0 a ' + (SE.doc.weights.length - 1) + ')', SE.vertex, v => { SE.vertex = Math.max(0, Math.min(SE.doc.weights.length - 1, Math.floor(v) || 0)); seRenderUI(); }, 'number');
  const row = SE.doc.weights[SE.vertex], report = document.createElement('p'); report.textContent = row.map(([id, weight]) => SE.doc.bones.find(x => x.id === id).name + ': ' + weight.toFixed(3)).join(' · '); root.append(report);
  const w = input('Peso do osso selecionado (0–1)', (row.find(p => p[0] === b.id) || [0, 0])[1], v => { if (v >= 0 && v <= 1) seSetWeight(v); else edToast('O peso deve ficar entre 0 e 1.'); }, 'number'); w.min = 0; w.max = 1; w.step = .05; w.disabled = b.locked;
  button('Validar esqueleto', () => { const r = validateSkeleton(SE.doc); edToast(r.ok ? 'Estrutura válida: hierarquia, IDs, pesos, sockets e transformações.' : r.error, 6000); });
  const note = document.createElement('p'); note.textContent = 'Rig exclusivo da engine. Pesos são normalizados por vértice (até 4 influências). Limites restringem a rotação em relação à Rest Pose no preview; ajuste os eixos ao seu rig.'; root.append(note);
}
async function seLoadActor(a, skin) {
  try { const r = await edApi('skeleton?skin=' + encodeURIComponent(skin)); if (r.data) seApply(a, r.data); }
  catch (e) { edToast('Rig salvo não carregou: ' + e.message, 6000); }
  return a;
}
addEventListener('beforeunload', e => { if (SE.on && seDirty()) { e.preventDefault(); e.returnValue = ''; } });
