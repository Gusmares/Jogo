/* Viewport de animação: palco isolado, câmera, seleção, diagnóstico e comparação. */
'use strict';
const AVP = {
  scene: new THREE.Scene(), ortho: new THREE.OrthographicCamera(-2, 2, 2, -2, .01, 500), projection: 'perspective',
  selected: new Set(), hidden: new Set(), isolated: false, mode: 'lit', xray: false, grid: true, floor: true,
  onion: false, onionStep: .12, trajectory: false, limits: false, attachments: true, actors: [], ghosts: [],
  proxy: new THREE.Object3D(), snapshots: null, version: 0, sampleKey: '', sampled: [], materials: new Map(),
  light: 2, fill: .8, azimuth: 45, background: '#30343b', floorColor: '#444950', stage: 'studio',
  customLimits: {}, pending: 0, generation: 0, stageScale: 1, limitAxis: 'z', docs: new Map()
};
AVP.scene.background = new THREE.Color(AVP.background);
AVP.keyLight = new THREE.DirectionalLight(0xfff4e5, 2); AVP.fillLight = new THREE.HemisphereLight(0xdce6ef, 0x54504a, .8);
AVP.scene.add(AVP.keyLight, AVP.keyLight.target, AVP.fillLight);
AVP.path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xc4b88f, depthTest: false })); AVP.path.frustumCulled = false; AVP.scene.add(AVP.path);
AVP.limitGroup = new THREE.Group(); AVP.scene.add(AVP.limitGroup);
AVP.fixture = new THREE.Group(); AVP.scene.add(AVP.fixture);
// O runtime do projeto ainda usa o formato rot/pos. A engine preserva a extensão
// de escala ao validar/salvar, e a aplica no palco depois de avaliar o clipe.
const avBaseValidate = globalThis.animValidate;
globalThis.animValidate = function (doc) {
  const result = avBaseValidate(doc); if (!result.ok) return result;
  try {
    for (const [id, bone] of Object.entries(doc.bones)) if (bone.scale !== undefined) {
      let last = -1;
      if (!Array.isArray(bone.scale) || !bone.scale.length || bone.scale.length > 600) throw new Error('Trilha de escala inválida');
      const scale = bone.scale.map(f => { if (!Array.isArray(f) || f.length !== 4 || !f.every(Number.isFinite) || f[0] <= last || f[0] < 0 || f[0] > doc.duration || f.slice(1).some(v => v < .01 || v > 10)) throw new Error('Escala inválida: valores de 0,01 a 10 e tempos crescentes dentro do clipe'); last = f[0]; return f.slice(); });
      result.data.bones[String(+id)].scale = scale;
    }
    return result;
  } catch (e) { return { ok: false, erro: e.message }; }
};
function avCamera() { return AVP.projection === 'ortho' ? AVP.ortho : camera; }
function avSelect(i, additive) {
  if (!additive) AVP.selected.clear();
  if (additive && AVP.selected.has(i)) AVP.selected.delete(i); else if (i >= 0) AVP.selected.add(i);
  AE.sel = AVP.selected.has(i) ? i : ([...AVP.selected].pop() ?? -1); AVP.sampleKey = ''; if (AVP.isolated) avParts();
}
function avEnter() {
  AVP.generation++; AVP.selected.clear(); AVP.hidden.clear(); AVP.isolated = false; AVP.sampleKey = ''; avBuildUI();
  if (!AVP.hooked) {
    AVP.hooked = true;
    AE.tc.addEventListener('mouseDown', avDragStart);
    AE.tc.addEventListener('mouseUp', () => { AVP.snapshots = null; AVP.sampleKey = ''; });
  }
}
function avDisposeActor(a) {
  if (!a) return; if (a.group.parent) a.group.parent.remove(a.group);
  if (a.mesh && a.mesh.skeleton) a.mesh.skeleton.dispose();
  // Os materiais de visualização são privados; geometria/texturas pertencem ao cache de skins.
  a.group.traverse(o => { if (o.userData.avPrivate) { const mats = Array.isArray(o.material) ? o.material : [o.material]; mats.forEach(m => m.dispose()); } });
}
function avExit() {
  AVP.generation++; AVP.actors.forEach(r => avDisposeActor(r.actor)); AVP.actors = []; AVP.ghosts.forEach(avDisposeActor); AVP.ghosts = [];
  for (const [mesh, entry] of AVP.materials) { mesh.material = entry.original; entry.variants.forEach(m => m.dispose()); if (entry.geometry) { mesh.geometry.dispose(); mesh.geometry = entry.geometry; } }
  AVP.materials.clear(); if (AVP.proxy.parent) AVP.proxy.parent.remove(AVP.proxy); AVP.selected.clear(); AVP.snapshots = null; AVP.sampleKey = ''; AE.tc.camera = camera;
}
function avApplyScale(actor, doc, t) {
  if (typeof SE !== 'undefined' && SE.on && actor === aeA()) return;
  actor.bones.forEach((b, i) => { const tr = doc && doc.bones[String(actor.info[i].id)]; if (tr && tr.scale) b.scale.fromArray(aeSampleTr(tr.scale, t, 3)); else { const rig = actor._seDoc && actor._seDoc.bones.find(v => v.id === actor.info[i].id); b.scale.fromArray(rig ? rig.scale : [1, 1, 1]); } });
  actor.group.updateMatrixWorld(true);
  if (typeof seApplyRuntime === 'function') seApplyRuntime(actor);
  if (typeof atMask === 'function') atMask(actor);
}
function avAttach() {
  if (typeof SE !== 'undefined' && SE.on) { if (AE.tc) AE.tc.detach(); return true; }
  if (!AE.on || !AE.ready || !aeA() || !AE.tc || AE.target === 'ik') return false;
  if (AE.sel < 0 || !AE.doc) { AE.tc.detach(); return true; }
  if (!AVP.selected.size) AVP.selected.add(AE.sel);
  if (AE.drag) return true;
  const a = aeA(), bone = a.bones[AE.sel]; a.group.updateMatrixWorld(true);
  scene.add(AVP.proxy); bone.getWorldPosition(AVP.proxy.position); AVP.proxy.scale.set(1, 1, 1);
  AVP.proxy.quaternion.identity();
  if (AE.space === 'local') bone.getWorldQuaternion(AVP.proxy.quaternion);
  if (AE.space === 'parent' && bone.parent) bone.parent.getWorldQuaternion(AVP.proxy.quaternion);
  AVP.proxy.updateMatrixWorld(true); AE.tc.camera = avCamera(); AE.tc.attach(AVP.proxy); AE.tc.visible = true;
  AE.tc.setMode(AE.gizmo); AE.tc.setSpace(AE.space === 'world' ? 'world' : 'local'); return true;
}
function avDragStart() {
  if (AE.tc.object !== AVP.proxy) return;
  const a = aeA(); a.group.updateMatrixWorld(true); AVP.proxy.updateMatrixWorld(true);
  AVP.startMatrix = AVP.proxy.matrixWorld.clone(); AVP.snapshots = new Map();
  // Só as raízes selecionadas recebem a transformação; filhos acompanham os pais.
  for (const i of AVP.selected) {
    let p = a.info[i].parent, ancestor = false;
    while (p >= 0) { if (AVP.selected.has(p)) ancestor = true; p = a.info[p].parent; }
    if (!ancestor) AVP.snapshots.set(i, a.bones[i].matrixWorld.clone());
  }
}
function avTransform() {
  if (!AE.on || !AE.doc || AE.tc.object !== AVP.proxy) return false;
  if (!AVP.snapshots) return true;
  const a = aeA(), field = AE.gizmo === 'scale' ? 'scale' : AE.gizmo === 'translate' ? 'pos' : 'rot';
  if (!AE.autoKey && [...AVP.snapshots.keys()].some(i => { const b = AE.doc.bones[String(a.info[i].id)]; return !b || aeKeyIdx(b[field], AE.t) < 0; })) return true;
  AVP.proxy.updateMatrixWorld(true);
  const delta = AVP.proxy.matrixWorld.clone().multiply(AVP.startMatrix.clone().invert());
  for (const [i, original] of AVP.snapshots) {
    const bone = a.bones[i], world = delta.clone().multiply(original), local = bone.parent.matrixWorld.clone().invert().multiply(world);
    local.decompose(bone.position, bone.quaternion, bone.scale);
    const id = a.info[i].id;
    const track = aeEnsureBone(id, AE.t); if (!track) continue;
    if (!track.rot.length) aeSetRot(id, 0, a.ap.restQ[i]);
    if (field === 'rot') aeSetRot(id, AE.t, bone.quaternion);
    else if (field === 'pos') aeSetPos(id, AE.t, bone.position.toArray());
    else {
      const b = aeEnsureBone(id, AE.t); if (!b) continue;
      if (!b.rot.length) aeSetRot(id, 0, bone.quaternion);
      if (!b.scale) b.scale = [[0, 1, 1, 1]];
      aeInsert(b.scale, [AE_R6(AE.t), ...bone.scale.toArray().map(v => Math.max(.01, Math.min(10, AE_R6(v))))]);
    }
  }
  AE.syncDirty = true; AE.dirty = true; AE.tl.dirty = true; AVP.sampleKey = ''; return true;
}
function avMaterials() {
  const a = aeA(); if (!a) return;
  a.group.traverse(mesh => {
    if (!mesh.isMesh || (mesh !== a.mesh && !mesh.isSkinnedMesh)) return;
    let e = AVP.materials.get(mesh);
    if (!e) { e = { original: mesh.material, variants: [], mode: '' }; AVP.materials.set(mesh, e); }
    const key = AVP.mode + AVP.xray;
    if (e.mode !== key) {
      e.variants.forEach(m => m.dispose()); e.variants = [];
      const src = Array.isArray(e.original) ? e.original : [e.original];
      e.variants = src.map(m => {
        let n;
        if (AVP.mode === 'lit') n = m.clone();
        else if (AVP.mode === 'solid') n = new THREE.MeshStandardMaterial({ color: 0xb0b3b6, roughness: .8, skinning: !!mesh.isSkinnedMesh, side: THREE.DoubleSide });
        else n = new THREE.MeshBasicMaterial({ color: AVP.mode === 'wire' ? 0xc8d0d8 : 0xffffff, map: AVP.mode === 'textured' ? m.map : null, skinning: !!mesh.isSkinnedMesh, wireframe: AVP.mode === 'wire', side: THREE.DoubleSide });
        if (AVP.xray) { n.transparent = true; n.opacity = .22; n.depthWrite = false; }
        return n;
      }); mesh.material = Array.isArray(e.original) ? e.variants : e.variants[0]; e.mode = key;
    }
  });
}
function avParts() {
  const a = aeA(); if (!a || !a.mesh.geometry.attributes.skinIndex) return;
  avMaterials(); const mesh = a.mesh, e = AVP.materials.get(mesh); if (!e) return;
  if (!e.geometry) { e.geometry = mesh.geometry; mesh.geometry = mesh.geometry.clone(); }
  const selected = new Set();
  for (let i = 0; i < a.bones.length; i++) { let p = i; while (p >= 0) { if (AVP.selected.has(p)) { selected.add(i); break; } p = a.info[p].parent; } }
  const geo = e.geometry, indices = geo.index ? Array.from(geo.index.array) : Array.from({ length: geo.attributes.position.count }, (_, i) => i), skin = geo.attributes.skinIndex, weights = geo.attributes.skinWeight;
  const visibleVertex = v => { let best = skin.getX(v), weight = weights.getX(v); for (const get of ['getY', 'getZ', 'getW']) if (weights[get](v) > weight) { weight = weights[get](v); best = skin[get](v); } return !AVP.hidden.has(best) && (!AVP.isolated || selected.has(best)); };
  const out = [], groups = geo.groups.length ? geo.groups : [{ start: 0, count: indices.length, materialIndex: 0 }]; mesh.geometry.clearGroups();
  for (const group of groups) { const start = out.length; for (let j = group.start; j < Math.min(indices.length, group.start + group.count); j += 3) if ([indices[j], indices[j + 1], indices[j + 2]].some(visibleVertex)) out.push(indices[j], indices[j + 1], indices[j + 2]); mesh.geometry.addGroup(start, out.length - start, group.materialIndex); }
  mesh.geometry.setIndex(out);
}
async function avAddActor(clip, skin, ghost) {
  const generation = AVP.generation; AVP.pending++;
  try {
    const actor = await aeBuildActor(skin || AE.skin);
    if (!AE.on || generation !== AVP.generation) { avDisposeActor(actor); return null; }
    actor.group.traverse(m => { if (m.isMesh) { const src = Array.isArray(m.material) ? m.material : [m.material]; const materials = src.map(mat => { const n = mat.clone(); if (ghost) { n.transparent = true; n.opacity = .18; n.depthWrite = false; n.color.set(ghost < 0 ? 0x829fb7 : 0xc4ac8b); } return n; }); m.material = Array.isArray(m.material) ? materials : materials[0]; m.userData.avPrivate = true; } });
    AVP.scene.add(actor.group);
    if (ghost) AVP.ghosts.push(actor); else {
      AVP.actors.push({ actor, clip, skin: skin || AE.skin, offset: AVP.actors.length * 1.5 + 1.5, time: 0, speed: 1 });
      if (AE.anims.some(d => d.id === clip)) { try { const r = await edApi('anim?id=' + encodeURIComponent(clip)); AVP.docs.set(clip, r.anim); } catch (_) { edToast('Não carregou os dados extras do clipe de comparação.'); } }
    }
    return actor;
  } catch (e) { edToast('Não carregou o personagem: ' + e.message, 5000); return null; }
  finally { AVP.pending--; avActorList(); }
}
function avPoseOther(row) {
  const a = row.actor, clip = findClip(row.clip); if (!clip) return;
  a.ap.play(row.clip, { loop: true, restart: a.ap.name !== row.clip }); a.ap.prev = null; a.ap.fade = 1;
  a.ap.time = ((AE.t * row.speed + row.time) % clip.duration + clip.duration) % clip.duration; a.ap.update(0);
  avApplyScale(a, AE.doc && AE.doc.id === row.clip ? AE.doc : AVP.docs.get(row.clip), a.ap.time);
  a.group.position.copy(aeA().group.position); a.group.position.x += row.offset; a.group.updateMatrixWorld(true);
}
function avSamples() {
  if (typeof SE !== 'undefined' && SE.on) { AVP.ghosts.forEach(g => g.group.visible = false); AVP.path.visible = false; return; }
  if (!AVP.onion && !AVP.trajectory) { AVP.ghosts.forEach(g => g.group.visible = false); AVP.path.visible = false; return; }
  const a = aeA(), name = AE.doc ? AE.doc.id : AE.preview && AE.preview.name;
  if (!name || AE.drag) return;
  const docKey = [name, AE.sel, AE.skin, AE.compose, AE.topName, AE.baseName, AE.doc ? JSON.stringify(AE.doc) : '', AE.wi].join('|');
  const key = [docKey, Math.floor(AE.t * 15), AVP.onionStep, AVP.onion, AVP.trajectory].join('|');
  if (AVP.sampleKey === key) return; AVP.sampleKey = key;
  const t = AE.t, doc = AE.doc, original = a.bones.map(b => ({ p: b.position.clone(), q: b.quaternion.clone(), s: b.scale.clone() }));
  try {
    AVP.ghosts.forEach((g, index) => {
      g.group.visible = AVP.onion; if (!AVP.onion) return;
      const time = Math.max(0, Math.min(aeDur(), t + (index === 0 ? -1 : 1) * AVP.onionStep));
      aePoseAt(time); avApplyScale(a, doc, time);
      for (let i = 0; i < g.bones.length; i++) { const j = a.index[g.info[i].name]; if (j === undefined) continue; g.bones[i].position.copy(a.bones[j].position); g.bones[i].quaternion.copy(a.bones[j].quaternion); g.bones[i].scale.copy(a.bones[j].scale); }
      g.group.position.copy(a.group.position); g.group.updateMatrixWorld(true);
    });
    AVP.path.visible = AVP.trajectory && AE.sel >= 0;
    if (AVP.path.visible && AVP.pathKey !== docKey) {
      const points = []; for (let k = 0; k <= 48; k++) { const time = aeDur() * k / 48; aePoseAt(time); avApplyScale(a, doc, time); points.push(a.bones[AE.sel].getWorldPosition(new THREE.Vector3())); }
      AVP.path.geometry.dispose(); AVP.path.geometry = new THREE.BufferGeometry().setFromPoints(points); AVP.pathKey = docKey;
    }
  } finally {
    aePoseAt(t); original.forEach((v, i) => { a.bones[i].position.copy(v.p); a.bones[i].quaternion.copy(v.q); a.bones[i].scale.copy(v.s); }); a.group.updateMatrixWorld(true);
  }
}
function avLimits() {
  AVP.limitGroup.visible = AVP.limits && AE.sel >= 0; if (!AVP.limitGroup.visible) return;
  const a = aeA(), bone = a.bones[AE.sel], id = a.info[AE.sel].name, limits = AVP.customLimits[id] || [-90, 90];
  while (AVP.limitGroup.children.length) { const c = AVP.limitGroup.children[0]; AVP.limitGroup.remove(c); c.geometry.dispose(); c.material.dispose(); }
  const pts = []; for (let i = 0; i <= 32; i++) { const angle = THREE.MathUtils.degToRad(limits[0] + (limits[1] - limits[0]) * i / 32), x = Math.sin(angle) * .18, y = Math.cos(angle) * .18; pts.push(AVP.limitAxis === 'x' ? new THREE.Vector3(0, x, y) : AVP.limitAxis === 'y' ? new THREE.Vector3(x, 0, y) : new THREE.Vector3(x, y, 0)); }
  AVP.limitGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xd1b27a, depthTest: false })));
  bone.getWorldPosition(AVP.limitGroup.position); if (bone.parent) bone.parent.getWorldQuaternion(AVP.limitGroup.quaternion);
}
function avRender() {
  const a = aeA(); if (!a) return;
  const cam = avCamera(), vp = document.getElementById('viewport'), ratio = vp.clientWidth / Math.max(1, vp.clientHeight);
  if (AVP.projection === 'ortho') { const h = AE.o.dist * Math.tan(camera.fov * Math.PI / 360); cam.left = -h * ratio; cam.right = h * ratio; cam.top = h; cam.bottom = -h; cam.position.copy(camera.position); cam.quaternion.copy(camera.quaternion); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); }
  AE.tc.camera = cam;
  avApplyScale(a, AE.doc, AE.t); avMaterials(); avSamples(); avLimits(); aeSkelUpdate();
  if (AE.skel) for (let i = 0; i < a.bones.length; i++) {
    let inSelection = !AVP.isolated, p = i;
    while (!inSelection && p >= 0) { if (AVP.selected.has(p)) inSelection = true; p = a.info[p].parent; }
    const visible = !AVP.hidden.has(i) && inSelection; AE.skel.joints[i].visible = visible;
    if (!visible) { const at = i * 6; AE.skel.pos[at] = AE.skel.pos[at + 3]; AE.skel.pos[at + 1] = AE.skel.pos[at + 4]; AE.skel.pos[at + 2] = AE.skel.pos[at + 5]; }
  }
  if (!AE.drag) avAttach();
  AVP.scene.background.set(AVP.background);
  const center = a.group.position, az = THREE.MathUtils.degToRad(AVP.azimuth);
  AVP.keyLight.position.copy(center).add(new THREE.Vector3(Math.sin(az) * 5, 6, Math.cos(az) * 5)); AVP.keyLight.target.position.copy(center); AVP.keyLight.intensity = AVP.light; AVP.fillLight.intensity = AVP.fill;
  AVP.actors.forEach(avPoseOther);
  if (AE.skel) { AE.skel.floor.visible = AVP.floor || AVP.grid; AE.skel.floor.children[0].visible = AVP.floor; AE.skel.floor.children[0].material.color.set(AVP.floorColor); AE.skel.floor.children[1].visible = AVP.grid; }
  AVP.fixture.position.copy(center); AVP.fixture.position.y -= a.footOffset; AVP.fixture.scale.setScalar(AVP.stageScale);
  const objects = [a.group, AE.skel && AE.skel.group, AE.skel && AE.skel.floor, AE.ikMarker, AE.tc, AVP.proxy].filter(Boolean), parents = objects.map(o => o.parent);
  const weapon = typeof weapons !== 'undefined' && weapons.mesh, weaponVisible = weapon && weapon.visible;
  if (weapon) weapon.visible = AVP.attachments && weaponVisible;
  const auto = renderer.autoClear;
  try { objects.forEach(o => AVP.scene.add(o)); if (typeof seVisuals === 'function') seVisuals(); renderer.autoClear = true; renderer.setRenderTarget(null); renderer.render(AVP.scene, cam); }
  finally { objects.forEach((o, i) => { if (parents[i]) parents[i].add(o); else if (o.parent) o.parent.remove(o); }); if (weapon) weapon.visible = weaponVisible; renderer.autoClear = auto; }
}
function avStage() {
  AVP.fixture.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); AVP.fixture.clear();
  const add = (x, y, z, w, h, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0x686b70, roughness: 1 })); m.position.set(x, y, z); AVP.fixture.add(m); };
  if (AVP.stage === 'stairs') for (let i = 0; i < 4; i++) add(-1.5, (i + 1) * .1, i * .4, 1, (i + 1) * .2, .4);
  if (AVP.stage === 'room') { add(0, 1.5, -2, 6, 3, .1); add(-3, 1.5, 0, .1, 3, 4); }
  if (AVP.stage === 'obstacle') add(-1.3, .45, 0, .6, .9, .6);
}
function avBuildUI() {
  const old = document.getElementById('avOptions'); if (old) old.remove();
  const root = document.createElement('details'); root.id = 'avOptions'; root.innerHTML = '<summary>Viewport · opções</summary>'; const content = document.createElement('div'); root.append(content);
  const section = title => { const d = document.createElement('details'); const s = document.createElement('summary'); s.textContent = title; d.append(s); content.append(d); return d; };
  const select = (box, label, pairs, value, fn) => { const l = document.createElement('label'); l.textContent = label; const e = document.createElement('select'); pairs.forEach(([v, text]) => e.add(new Option(text, v))); e.value = value; e.onchange = () => fn(e.value); l.append(e); box.append(l); return e; };
  const check = (box, label, key, fn) => { const l = document.createElement('label'), e = document.createElement('input'); e.type = 'checkbox'; e.checked = AVP[key]; e.onchange = () => { AVP[key] = e.checked; if (fn) fn(); }; l.append(e, document.createTextNode(label)); box.append(l); };
  const number = (box, label, value, min, max, step, fn) => { const l = document.createElement('label'); l.textContent = label; const e = document.createElement('input'); e.type = 'number'; Object.assign(e, { value, min, max, step }); e.onchange = () => { const n = Number(e.value); if (Number.isFinite(n)) { e.value = Math.max(min, Math.min(max, n)); fn(+e.value); } }; l.append(e); box.append(l); return e; };
  const button = (box, label, fn) => { const b = document.createElement('button'); b.textContent = label; b.onclick = fn; box.append(b); };
  const cam = section('Câmera e transformação'); cam.open = true;
  button(cam, 'Abrir Skeleton Editor', () => seOpen());
  select(cam, 'Projeção', [['perspective', 'Perspectiva'], ['ortho', 'Ortográfica']], AVP.projection, v => { AVP.projection = v; AE.tc.camera = avCamera(); });
  select(cam, 'Gizmo', [['translate', 'Posição'], ['rotate', 'Rotação'], ['scale', 'Escala']], AE.gizmo, v => { AE.gizmo = v; AE.target = 'bone'; avAttach(); });
  select(cam, 'Coordenadas', [['world', 'Global'], ['local', 'Local'], ['parent', 'Osso pai']], AE.space, v => { AE.space = v; avAttach(); });
  button(cam, 'Selecionar todos os ossos', () => { if (!aeA()) return; AVP.selected = new Set(aeA().bones.map((_, i) => i)); AE.sel = 0; aeAttachGizmo(); aeRefreshAll(); });
  button(cam, 'Limpar seleção', () => { avSelect(-1); aeAttachGizmo(); aeRefreshAll(); });
  const hint = document.createElement('p'); hint.textContent = 'Shift/Ctrl + clique adiciona ou remove ossos. A transformação usa o último osso como pivô.'; cam.append(hint);
  const draw = section('Aparência e partes');
  select(draw, 'Exibição', [['wire', 'Wireframe'], ['solid', 'Solid'], ['textured', 'Textured'], ['lit', 'Lit']], AVP.mode, v => AVP.mode = v);
  check(draw, 'X-Ray', 'xray'); check(draw, 'Objetos anexados', 'attachments');
  button(draw, 'Ocultar seleção e descendentes', () => { const a = aeA(); if (!a) return; a.info.forEach((_, i) => { let p = i; while (p >= 0) { if (AVP.selected.has(p)) { AVP.hidden.add(i); break; } p = a.info[p].parent; } }); avParts(); });
  check(draw, 'Isolar seleção e descendentes', 'isolated', avParts);
  button(draw, 'Mostrar personagem inteiro', () => { AVP.hidden.clear(); AVP.isolated = false; avParts(); avBuildUI(); });
  const stage = section('Cenário e iluminação'); check(stage, 'Grid', 'grid'); check(stage, 'Plano de chão', 'floor');
  select(stage, 'Cenário', [['studio', 'Estúdio'], ['room', 'Sala'], ['stairs', 'Escada'], ['obstacle', 'Obstáculo']], AVP.stage, v => { AVP.stage = v; avStage(); });
  number(stage, 'Tamanho do cenário', AVP.stageScale, .2, 4, .1, v => AVP.stageScale = v);
  for (const [key, title] of [['background', 'Fundo'], ['floorColor', 'Chão']]) { const l = document.createElement('label'); l.textContent = title; const c = document.createElement('input'); c.type = 'color'; c.value = AVP[key]; c.oninput = () => AVP[key] = c.value; l.append(c); stage.append(l); }
  number(stage, 'Luz principal', AVP.light, 0, 6, .1, v => AVP.light = v); number(stage, 'Luz ambiente', AVP.fill, 0, 4, .1, v => AVP.fill = v); number(stage, 'Direção da luz (°)', AVP.azimuth, -180, 180, 5, v => AVP.azimuth = v);
  const debug = section('Poses e movimento');
  check(debug, 'Onion Skin: anterior e posterior', 'onion', async () => { if (AVP.onion && AVP.ghosts.length < 2 && !AVP.pending) { await avAddActor('', AE.skin, -1); if (AE.on && AVP.onion) await avAddActor('', AE.skin, 1); AVP.sampleKey = ''; } });
  number(debug, 'Intervalo das poses (s)', AVP.onionStep, .01, 2, .01, v => { AVP.onionStep = v; AVP.sampleKey = ''; });
  check(debug, 'Trajetória do osso selecionado', 'trajectory', () => AVP.sampleKey = ''); check(debug, 'Limites de articulação', 'limits');
  select(debug, 'Eixo do limite', [['x', 'X do pai'], ['y', 'Y do pai'], ['z', 'Z do pai']], AVP.limitAxis, v => AVP.limitAxis = v);
  const lim = document.createElement('p'); lim.textContent = 'Guia angular relativo ao pai; configure o intervalo do osso selecionado. Não impõe restrição física.'; debug.append(lim);
  let low = -90, high = 90;
  number(debug, 'Ângulo mínimo (°)', low, -180, 180, 1, v => low = v); number(debug, 'Ângulo máximo (°)', high, -180, 180, 1, v => high = v);
  button(debug, 'Aplicar limites ao osso', () => { if (AE.sel < 0 || !aeA()) return; if (low > high) { edToast('O mínimo deve ser menor que o máximo.'); return; } AVP.customLimits[aeA().info[AE.sel].name] = [low, high]; });
  const chars = section('Personagens e comparação');
  const skin = select(chars, 'Personagem', PLAYER_SKINS.map(s => [s, s]), AE.skin, () => {});
  const clip = document.createElement('input'); clip.placeholder = 'Nome do clipe para comparar'; clip.setAttribute('list', 'aeClipNames'); clip.setAttribute('aria-label', 'Animação do personagem de comparação'); chars.append(clip);
  button(chars, 'Adicionar personagem', () => { if (AVP.actors.length + AVP.pending >= 4) { edToast('Até quatro personagens adicionais no palco.'); return; } const name = clip.value.trim() || (AE.doc ? AE.doc.id : AE.preview && AE.preview.name); if (!name || !findClip(name)) { edToast('Escolha um clipe existente.'); return; } avAddActor(name, skin.value); });
  AVP.actorList = document.createElement('div'); chars.append(AVP.actorList); avActorList();
  root.addEventListener('pointerdown', e => e.stopPropagation()); root.addEventListener('wheel', e => e.stopPropagation());
  document.getElementById('viewport').append(root);
}
function avActorList() {
  const box = AVP.actorList; if (!box) return; box.replaceChildren();
  AVP.actors.forEach((row, i) => {
    const d = document.createElement('div'); d.className = 'av-actor'; const name = document.createElement('b'); name.textContent = (i + 1) + ' · ' + row.clip; d.append(name);
    for (const [key, label, min, max, step] of [['offset', 'Posição lateral (m)', -8, 8, .1], ['time', 'Deslocamento no tempo (s)', -120, 120, .1], ['speed', 'Velocidade', 0, 3, .1]]) { const l = document.createElement('label'); l.textContent = label; const e = document.createElement('input'); Object.assign(e, { type: 'number', min, max, step, value: row[key] }); e.onchange = () => { if (Number.isFinite(+e.value)) row[key] = Math.max(min, Math.min(max, +e.value)); }; l.append(e); d.append(l); }
    const focus = document.createElement('button'); focus.textContent = 'Focar'; focus.onclick = () => { AE.o.target.copy(row.actor.group.position).add(new THREE.Vector3(0, 1, 0)); AE.o.dist = 3; }; d.append(focus);
    const remove = document.createElement('button'); remove.textContent = 'Remover do palco'; remove.onclick = () => { avDisposeActor(row.actor); AVP.actors.splice(AVP.actors.indexOf(row), 1); avActorList(); }; d.append(remove); box.append(d);
  });
}
