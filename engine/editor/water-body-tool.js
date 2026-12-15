/* NEON ENGINE — edição dos corpos d'água (nível, spline, exclusão). A malha é a do jogo. */
'use strict';
const WB = { on: false, sel: null, drag: null, sig: '' };
const wbHandleMat = new THREE.MeshBasicMaterial({ color: 0x7ee7da, depthTest: false });
const wbHandlesRoot = new THREE.Group();
wbHandlesRoot.name = 'wb-handles';
wbHandlesRoot.visible = false;
scene.add(wbHandlesRoot);

function wbLista() {
  return (ED.map && Array.isArray(ED.map.waterBodies)) ? ED.map.waterBodies : [];
}
function wbBody() {
  return wbLista().find(b => b.id === WB.sel) || null;
}
function wbMarcarSig() {
  WB.sig = JSON.stringify(wbLista());
}
function wbAplicar(recavar) {
  if (typeof WaterBodies === 'undefined' || !WaterBodies.aplicar) return;
  WaterBodies.aplicar(wbLista(), { recavar: !!recavar });
  wbMarcarSig();
  if (WB.on) wbHandles(true);
}
function wbDepoisHistorico() {
  const now = JSON.stringify(wbLista());
  if (now === WB.sig) return;
  wbAplicar(true);
  if (typeof renderInspector === 'function' && WB.on) renderInspector();
}
function wbHandles(on) {
  wbHandlesRoot.visible = !!on && WB.on;
  while (wbHandlesRoot.children.length) {
    const c = wbHandlesRoot.children.pop();
    if (c.geometry) c.geometry.dispose();
  }
  const body = wbBody();
  if (!on || !body) return;
  const y = (body.level || 0) + 0.85;
  const add = (x, z, kind, index, color) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(kind === 'exclusion' ? 0.7 : 0.85, 10, 8), wbHandleMat);
    m.position.set(x, y, z);
    m.userData.wb = { kind, index };
    m.renderOrder = 12;
    m.material = wbHandleMat.clone();
    m.material.color.setHex(color);
    m.material.depthTest = false;
    wbHandlesRoot.add(m);
  };
  (body.spline || []).forEach((p, i) => add(p[0], p[1], 'spline', i, 0x7ee7da));
  (body.exclusions || []).forEach((ex, i) => {
    const x = ex.x != null ? ex.x : (ex.center ? ex.center[0] : 0);
    const z = ex.z != null ? ex.z : (ex.center ? ex.center[1] : 0);
    add(x, z, 'exclusion', i, 0xe0a15a);
  });
}
function wbSetOn(v) {
  WB.on = !!v;
  const b = document.getElementById('edWater');
  if (b) b.classList.toggle('on', WB.on);
  if (WB.on) {
    if (typeof ttSetOn === 'function' && TT.on) ttSetOn(false);
    if (typeof vbSetOn === 'function' && VB.on) vbSetOn(false);
    if (!WB.sel && wbLista()[0]) WB.sel = wbLista()[0].id;
    if (typeof tc !== 'undefined') tc.detach();
  }
  wbHandles(WB.on);
  if (typeof renderInspector === 'function') renderInspector();
}
const WB_PACOTE = {
  lago: { id: 'lago', clarity: 0.9, turbidity: 0.28, milk: 0, wave: 0.7, length: 1.8, flow: 0.16 },
  corrego: { id: 'corrego', clarity: 0.34, turbidity: 0.95, milk: 1, wave: 0.24, length: 1.05, flow: 1 }
};
function wbPresetId(body) {
  const p = body && body.preset;
  if (p && (p.id === 'lago' || p.id === 'corrego')) return p.id;
  return body && body.kind === 'river' ? 'corrego' : 'lago';
}
function wbNumPreset(body, chave, reserva) {
  const p = body && body.preset;
  return p && typeof p[chave] === 'number' && isFinite(p[chave]) ? p[chave] : reserva;
}
function wbGravarOpt(body, chave, v) {
  if (!body.preset || typeof body.preset !== 'object') body.preset = { id: wbPresetId(body) };
  body.preset[chave] = Math.round(v * 1000) / 1000;
  wbAplicar(false);
}
function wbTrocarPreset(body, id) {
  const pacote = WB_PACOTE[id];
  if (!pacote || !body) return;
  const atual = body.preset && typeof body.preset === 'object' ? body.preset : {};
  if (atual.id === id) return;
  body.preset = Object.assign({}, pacote);
  wbAplicar(true);
}
function wbFocar(body) {
  if (!body || typeof edLookAtPoint !== 'function') return;
  const x = body.center ? body.center[0] : (body.spline && body.spline[0] ? body.spline[0][0] : 0);
  const z = body.center ? body.center[1] : (body.spline && body.spline[0] ? body.spline[0][1] : 0);
  edLookAtPoint(x, (body.level || 0) + 1.6, z, body.kind === 'river' ? 36 : 58);
}
function wbPainel(box) {
  const lista = wbLista();
  const est = (typeof WaterBodies !== 'undefined' && WaterBodies.estado) ? WaterBodies.estado() : { connectivity: [], triangles: 0, tiles: 0, tilesVisible: 0 };
  box.append(el('div', { class: 'ed-insp-head' }, el('b', {}, 'Corpos d\'água'), el('small', {}, est.triangles + ' tris · ' + est.tilesVisible + '/' + est.tiles + ' tiles')));
  if (!lista.length) {
    box.append(el('p', { class: 'ed-empty' }, 'Nenhum corpo no mapa. O demo mora em waterBodies do Vale do Sul.'));
    return;
  }
  box.append(el('div', { class: 'ed-actions' }, ...lista.map(b => el('button', {
    class: b.id === WB.sel ? 'on' : '',
    onclick: () => { WB.sel = b.id; wbHandles(true); wbFocar(b); renderInspector(); }
  }, (b.kind === 'river' ? 'Rio · ' : 'Lago · ') + (b.name || b.id)))));
  const body = wbBody();
  if (!body) return;
  const presetId = wbPresetId(body);
  const pacote = WB_PACOTE[presetId];
  const optica = el('div', { class: 'wb-optica' });
  const presetSel = selectInput([['lago', 'Lago'], ['corrego', 'Córrego']], presetId, id => wbTrocarPreset(body, id));
  presetSel.dataset.wb = 'preset';
  optica.append(field('Preset', presetSel));
  const turb = numField('0–2', wbNumPreset(body, 'turbidity', pacote.turbidity), v => wbGravarOpt(body, 'turbidity', v), { step: 0.01, min: 0, max: 2 });
  turb.querySelector('input').dataset.wb = 'turbidity';
  optica.append(field('Turbidez', turb));
  const onda = numField('0–2', wbNumPreset(body, 'wave', pacote.wave), v => wbGravarOpt(body, 'wave', v), { step: 0.01, min: 0, max: 2 });
  onda.querySelector('input').dataset.wb = 'wave';
  optica.append(field('Altura da onda', onda));
  if (presetId === 'corrego') {
    const fluxo = numField('0–3', wbNumPreset(body, 'flow', pacote.flow), v => wbGravarOpt(body, 'flow', v), { step: 0.01, min: 0, max: 3 });
    fluxo.querySelector('input').dataset.wb = 'flow';
    optica.append(field('Fluxo', fluxo));
  }
  box.append(optica);
  box.append(el('p', { class: 'ed-hint' }, 'Salvar grava o preset em waterBodies. Trocar Lago/Córrego repõe os números desse tipo.'));
  box.append(field('Nível (m)', numField('Y', body.level || 0, v => {
    body.level = Math.round(v * 100) / 100;
    delete body.levelOffset;
    wbAplicar(false);
  }, { step: 0.05 })));
  box.append(el('p', { class: 'ed-hint' }, 'Cada corpo tem o próprio nível. A margem recorta onde o terreno fica acima da lâmina. A esfera laranja é uma exclusão.'));
  if (body.spline && body.spline.length) {
    box.append(el('h4', {}, 'Spline'));
    body.spline.forEach((p, i) => {
      box.append(el('div', { class: 'ed-field' }, el('span', { class: 'ed-lab' }, 'Ponto ' + (i + 1)), el('div', { class: 'ed-vec' },
        numField('X', p[0], v => { p[0] = r2(v); wbAplicar(true); }, { step: 0.5 }),
        numField('Z', p[1], v => { p[1] = r2(v); wbAplicar(true); }, { step: 0.5 })
      )));
    });
    box.append(el('p', { class: 'ed-hint' }, 'Arraste as esferas ciano no mapa para mover a curva.'));
  }
  const exs = body.exclusions || [];
  box.append(el('h4', {}, 'Exclusões (' + exs.length + ')'));
  exs.forEach((ex, i) => box.append(el('div', { class: 'ed-actions' }, el('span', {}, (ex.shape || 'ellipse') + ' · r ' + (ex.rx || 4) + ' m'), el('button', {
    class: 'danger',
    onclick: () => { edChange(() => { body.exclusions = exs.filter((_, k) => k !== i); }); wbAplicar(true); renderInspector(); }
  }, 'Tirar'))));
  box.append(el('div', { class: 'ed-actions' }, el('button', { onclick: () => {
    const x = body.center ? body.center[0] + 14 : (body.spline ? body.spline[0][0] : fly.x);
    const z = body.center ? body.center[1] + 6 : (body.spline ? body.spline[0][1] : fly.z);
    edChange(() => { body.exclusions = (body.exclusions || []).concat([{ shape: 'ellipse', x: r2(x), z: r2(z), rx: 6, rz: 4.5 }]); });
    wbAplicar(true); renderInspector();
  } }, 'Nova exclusão'), el('button', { onclick: () => wbFocar(body) }, 'Focar')));
  if (est.connectivity && est.connectivity.length) {
    box.append(el('h4', {}, 'Conexão'), el('p', { class: 'ed-hint' }, est.connectivity.map(l => l.a + ' ↔ ' + l.b + ' (' + l.via + ')').join(' · ')));
  } else box.append(el('p', { class: 'ed-hint' }, 'Nenhuma ligação entre corpos nesta leva.'));
}
function wbPickHandle(e) {
  if (!wbHandlesRoot.visible) return null;
  edRay.ray.copy(edMouseRay(e));
  const h = edRay.intersectObjects(wbHandlesRoot.children, false)[0];
  return h ? h.object.userData.wb : null;
}
function wbPickWater(e) {
  if (typeof WaterBodies === 'undefined' || !WaterBodies.malhas) return null;
  edRay.ray.copy(edMouseRay(e));
  const h = edRay.intersectObjects(WaterBodies.malhas(), false)[0];
  return h && h.object.userData.bodyId;
}
function wbDown(e) {
  if (!WB.on || e.button !== 0) return;
  const hit = wbPickHandle(e);
  if (!hit) return;
  edBegin();
  WB.drag = { id: e.pointerId, kind: hit.kind, index: hit.index };
  e.stopPropagation();
  e.preventDefault();
}
function wbMove(e) {
  if (!WB.drag || WB.drag.id !== e.pointerId) return;
  const t = edGroundT(edMouseRay(e));
  if (t == null) return;
  const p = edRay.ray.at(t, new THREE.Vector3());
  const body = wbBody();
  if (!body) return;
  if (WB.drag.kind === 'spline' && body.spline && body.spline[WB.drag.index]) {
    body.spline[WB.drag.index][0] = r2(p.x);
    body.spline[WB.drag.index][1] = r2(p.z);
  } else if (WB.drag.kind === 'exclusion' && body.exclusions && body.exclusions[WB.drag.index]) {
    body.exclusions[WB.drag.index].x = r2(p.x);
    body.exclusions[WB.drag.index].z = r2(p.z);
  }
  wbHandles(true);
  e.stopPropagation();
}
function wbUp(e) {
  if (WB.drag && WB.drag.id === e.pointerId) {
    WB.drag = null;
    edCommit();
    wbAplicar(true);
    if (typeof renderInspector === 'function') renderInspector();
    e.stopPropagation();
    return;
  }
  if (!WB.on || e.button !== 0 || (typeof fly !== 'undefined' && fly.moved > 5)) return;
  const id = wbPickWater(e);
  if (!id) return;
  WB.sel = id;
  wbHandles(true);
  if (typeof renderInspector === 'function') renderInspector();
  e.stopPropagation();
}
function wbInit() {
  const veg = document.getElementById('edVeg');
  if (veg && veg.parentElement && !document.getElementById('edWater')) {
    const b = document.createElement('button');
    b.id = 'edWater';
    b.type = 'button';
    b.title = 'Editar lagos e rios: nível, curva e exclusão';
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 16c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2"/><path d="M3 20c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2"/></svg><span>Corpos d\'água</span>';
    b.addEventListener('click', () => { wbSetOn(!WB.on); const det = b.closest('details'); if (det) det.open = false; });
    veg.insertAdjacentElement('afterend', b);
  }
  if (typeof renderInspector === 'function' && !wbInit.wrapped) {
    wbInit.wrapped = true;
    const prev = renderInspector;
    renderInspector = function () {
      if (WB.on && !(typeof AE !== 'undefined' && AE.on) && !(typeof SK !== 'undefined' && SK.on) && !(typeof TT !== 'undefined' && TT.on) && !(typeof VB !== 'undefined' && VB.on)) {
        const box = $e('edInspector');
        const a = document.activeElement;
        if (a && box.contains(a) && (a.type === 'number' || a.type === 'text')) return;
        box.textContent = '';
        wbPainel(box);
        return;
      }
      return prev.apply(this, arguments);
    };
    const prevUndo = edUndo, prevRedo = edRedo;
    edUndo = function () { prevUndo(); wbDepoisHistorico(); };
    edRedo = function () { prevRedo(); wbDepoisHistorico(); };
  }
  const cv = renderer.domElement;
  cv.addEventListener('pointerdown', wbDown, true);
  cv.addEventListener('pointermove', wbMove, true);
  cv.addEventListener('pointerup', wbUp, true);
  wbMarcarSig();
}
if (typeof edStart === 'function') {
  const prevStart = edStart;
  edStart = async function () {
    const r = await prevStart.apply(this, arguments);
    try { wbInit(); } catch (e) { console.error('corpos d\'água', e); }
    return r;
  };
}
