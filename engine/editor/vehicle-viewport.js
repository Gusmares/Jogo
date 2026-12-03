/* NEON ENGINE — Vehicle Studio: visor 3D (órbita, vistas, LOD, peças separadas, gizmo, destaque e marcação de pontos). */
'use strict';

const VS_VIEWS = { Perspectiva: [1, .65, 1], Frente: [0, 0, 1], Lado: [1, 0, 0], Topo: [0, 1, .001] };

/* hooks: onPick(hit | null) com { key, point (coordenadas do veículo), material }; onDragStart(); onDrag(mode, object, start); onDragEnd(); onMeasure(texto)
   Lança erro se não for possível abrir o WebGL. */
function createVehicleViewport(hooks) {
  const canvas = el('canvas', { 'aria-label': 'Prévia 3D do veículo' });
  const element = el('div', { class: 'vi-viewport' }, canvas);
  const preview = new THREE.WebGLRenderer({ canvas, antialias: true });
  preview.outputEncoding = renderer.outputEncoding;
  preview.setClearColor(0x1b232e);
  const scene = new THREE.Scene();
  const perspective = new THREE.PerspectiveCamera(36, 1, .05, 1000), orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 1000);
  let camera = perspective;
  const light = new THREE.DirectionalLight(0xffffff, .9);
  light.position.set(4, 6, 4);
  const grid = new THREE.GridHelper(20, 40, 0x8192a8, 0x405064);
  const axes = new THREE.AxesHelper(2);
  const pivotMarker = new THREE.AxesHelper(.35);
  pivotMarker.visible = false;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6c7787, 1), light, grid, axes, pivotMarker);
  const marker = new THREE.Mesh(new THREE.SphereGeometry(.065, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffb94c, depthTest: false }));
  marker.visible = false;
  marker.renderOrder = 10;
  scene.add(marker);
  const dots = [marker.clone(), marker.clone()];                 // pontas da medida (não mexem no marcador de âncora/ponto)
  dots.forEach(dot => { dot.scale.setScalar(.6); scene.add(dot); });
  const nodes = new Map();       // peças do modelo (nós do DFF): chave 'body:<início>' -> malha na prévia
  /* oficina: tudo aqui é só exibição (nada é gravado e os materiais do jogo não são alterados) */
  const display = { wire: false, ghost: false, ortho: false, solo: '', hidden: new Set(), material: -1, snap: 0, measure: false };
  const clones = new Map(), replaced = new Map(), made = new Map();       // materiais de exibição e de substituição
  let model = null;                                                        // tipo carregado (materiais e texturas)
  const lineMaterial = color => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true });
  const rings = new THREE.Group(), ringMaterial = lineMaterial(0x5ee08a);
  const ruler = new THREE.Line(new THREE.BufferGeometry(), lineMaterial(0x6fd3ff)), rulerPoints = [];
  ruler.visible = false;
  ruler.renderOrder = 9;
  scene.add(rings, ruler);
  /* dirigibilidade: centro de massa, eixos, rodas e curso da suspensão */
  const physics = new THREE.Group();
  const physicsColors = { cg: lineMaterial(0xffe14a), axle: lineMaterial(0x4aa8ff), wheel: lineMaterial(0x5ee08a), travel: lineMaterial(0xff8c3a) };
  scene.add(physics);
  const center = new THREE.Vector3(), ray = new THREE.Raycaster();
  let direction = VS_VIEWS.Perspectiva, zoom = 1, distance = 6, vehicle = null, box = null, isolated = null, wheelStart = null;
  let disposed = false;

  const gizmo = new THREE.TransformControls(camera, canvas);   // criado antes dos ouvintes de órbita: recebe o clique primeiro
  gizmo.setSize(.75);
  scene.add(gizmo);
  gizmo.addEventListener('change', () => draw());
  gizmo.addEventListener('dragging-changed', event => {
    if (!event.value) return hooks.onDragEnd();
    const wheel = vehicle?.userData.wheels.find(item => item.tune === gizmo.object);
    wheelStart = wheel ? { scale: wheel.tune.scale.clone(), r: wheel.radius } : null;
    hooks.onDragStart();
  });
  gizmo.addEventListener('objectChange', () => { if (gizmo.object) hooks.onDrag(gizmo.mode, gizmo.object, wheelStart); });

  function draw() {
    if (disposed) return;
    const width = element.clientWidth, height = element.clientHeight;
    if (!width || !height) return;
    const aspect = width / height, reach = distance * zoom * Math.max(1, 1 / aspect), half = reach * Math.tan(THREE.MathUtils.degToRad(18));
    perspective.aspect = aspect;
    Object.assign(orthographic, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
    camera.updateProjectionMatrix();
    const offset = new THREE.Vector3(...direction).normalize().multiplyScalar(reach);
    camera.position.copy(center).add(offset);
    camera.lookAt(center);
    preview.setSize(width, height, false);
    preview.render(scene, camera);
  }
  const observation = new ResizeObserver(draw);
  observation.observe(element);

  /* ---------- órbita e clique ---------- */
  let orbit = null, dragged = false, gizmoUsed = false;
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
  function keyOf(object) {
    if (object.userData.node) return object.userData.node.key;
    for (let node = object; node && node !== vehicle; node = node.parent) {
      const wheel = vehicle.userData.wheels.findIndex(item => item.pivot === node);
      if (wheel >= 0) return String(wheel);
      if (node === vehicle.userData.door?.hinge) return 'door';
    }
    return 'body';
  }
  canvas.addEventListener('click', event => {
    if (gizmoUsed) { gizmoUsed = false; return; }
    if (dragged) { dragged = false; return; }
    if (!vehicle || isolated) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera({ x: (event.clientX - rect.left) / rect.width * 2 - 1, y: 1 - (event.clientY - rect.top) / rect.height * 2 }, camera);
    const meshes = [];
    vehicle.traverseVisible(object => { if (object.isMesh && object.layers.mask & 1) meshes.push(object); });
    const hit = ray.intersectObjects(meshes, false)[0];
    if (!hit) return display.measure ? undefined : hooks.onPick(null);
    const point = snapPoint(vehicle.worldToLocal(hit.point.clone()).toArray());
    if (display.measure) return measure(point);
    const base = hit.object.userData.vsBase || hit.object.material;
    const material = model && Array.isArray(base) ? hit.face.materialIndex - (base.length - model.man.materials.length) : -1;
    hooks.onPick({ key: keyOf(hit.object), point, material });
  });
  const snapPoint = point => point.map(value => vsRound(display.snap ? Math.round(value / display.snap) * display.snap : value));

  /* ---------- medida ---------- */
  function measure(point) {
    if (rulerPoints.length >= 2) rulerPoints.length = 0;
    rulerPoints.push(new THREE.Vector3(...point));
    ruler.geometry.dispose();
    ruler.geometry = new THREE.BufferGeometry().setFromPoints(rulerPoints);
    ruler.visible = rulerPoints.length > 1;
    placeDots();
    if (rulerPoints.length < 2) return hooks.onMeasure('Medida: clique no segundo ponto.');
    const [a, b] = rulerPoints, delta = b.clone().sub(a);
    hooks.onMeasure('Distância ' + fmtNum(a.distanceTo(b)) + ' m · X ' + fmtNum(Math.abs(delta.x)) + ' · Y ' + fmtNum(Math.abs(delta.y)) + ' · Z ' + fmtNum(Math.abs(delta.z)));
  }
  function placeDots() {
    dots.forEach((dot, i) => { dot.visible = !!rulerPoints[i]; if (rulerPoints[i]) dot.position.copy(rulerPoints[i]); });
    draw();
  }
  function setMeasure(on) {
    display.measure = on;
    rulerPoints.length = 0;
    ruler.visible = false;
    hooks.onMeasure(on ? 'Medida: clique no primeiro ponto.' : '');
    placeDots();
  }

  /* ---------- exibição: wireframe, transparência, ocultar, isolar, material em destaque e substituições ---------- */
  function shown(material, index) {
    const own = replaced.get(index) || material;
    const mode = (display.wire ? 'w' : '') + (display.ghost ? 'g' : '') + (index >= 0 && display.material === index ? 'h' : '');
    if (!mode) return own;
    let list = clones.get(own);
    if (!list) clones.set(own, list = {});
    if (!list[mode]) {
      const copy = list[mode] = own.clone();
      if (display.wire) copy.wireframe = true;
      if (display.ghost) Object.assign(copy, { transparent: true, opacity: .28, depthWrite: false });
      if (mode.includes('h')) {                 // sem textura: vidro com textura quase transparente também aparece
        copy.color.set(0xff7a00);
        copy.emissive?.set(0x7a3a00);
        Object.assign(copy, { map: null, emissiveMap: null, alphaTest: 0, opacity: Math.max(copy.opacity, .85) });
      }
    }
    return list[mode];
  }
  function repaint() {
    if (!vehicle) return;
    const under = (object, root) => { for (let node = object; node; node = node.parent) if (node === root) return true; return false; };
    const solo = display.solo && objectOf(display.solo), hidden = [...display.hidden].map(objectOf).filter(Boolean);
    const count = model ? model.man.materials.length : 0;
    vehicle.traverse(object => {
      if (!object.isMesh) return;
      object.layers.set((solo && !under(object, solo)) || hidden.some(root => under(object, root)) ? 1 : 0);
      const base = object.userData.vsBase || (object.userData.vsBase = object.material);
      object.material = Array.isArray(base) ? base.map((material, i) => shown(material, i - (base.length - count))) : shown(base, -1);
    });
  }
  /* substituições de material do rascunho que ainda diferem do que foi carregado */
  function previewMaterials(man) {
    replaced.clear();
    const signature = m => JSON.stringify([m.glass, m.paint, m.solid, m.color, m.tex, m.opacity, m.lamp, m.alpha, m.plate]);
    (model && man.materials || []).forEach((material, i) => {
      if (signature(material) === signature(model.man.materials[i])) return;
      const key = signature(material);
      if (!made.has(key)) made.set(key, makeTexMaterial(material, VEH_BASE + VehicleDefs.asset(model.id) + '/', model.man));
      replaced.set(i, made.get(key));
    });
  }
  function setDisplay(patch) { Object.assign(display, patch); repaint(); draw(); }
  /* círculos de colisão exatamente como o jogo usa (carCircles), em duas alturas */
  function setCollision(circles, radius) {
    for (const ring of rings.children) ring.geometry.dispose();
    rings.clear();
    for (const [x, z] of circles || []) {
      const points = Array.from({ length: 48 }, (_, i) => new THREE.Vector3(Math.sin(i / 24 * Math.PI) * radius, 0, Math.cos(i / 24 * Math.PI) * radius));
      for (const y of [.03, .8]) {
        const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), ringMaterial);
        ring.position.set(x, y, z);
        ring.renderOrder = 9;
        rings.add(ring);
      }
    }
    draw();
  }
  function clearPhysics() {
    for (const item of physics.children) item.geometry.dispose();
    physics.clear();
  }
  /* data = { cg: [x, y, z], wheels: [{ pos, r, front, down, up }] } ou null */
  function setPhysics(data) {
    clearPhysics();
    if (!data) return draw();
    const add = (material, points, Kind = THREE.Line) => {
      const item = new Kind(new THREE.BufferGeometry().setFromPoints(points.map(p => new THREE.Vector3(...p))), physicsColors[material]);
      item.renderOrder = 11;
      physics.add(item);
    };
    const [x, y, z] = data.cg, s = .22;
    add('cg', [[x - s, y, z], [x + s, y, z], [x, y - s, z], [x, y + s, z], [x, y, z - s], [x, y, z + s]], THREE.LineSegments);
    for (const axis of [0, 1, 2]) add('cg', Array.from({ length: 24 }, (_, i) => {
      const p = [x, y, z], a = i / 12 * Math.PI;
      p[(axis + 1) % 3] += Math.cos(a) * .12; p[(axis + 2) % 3] += Math.sin(a) * .12;
      return p;
    }), THREE.LineLoop);
    add('cg', [[x, 0, z], [x, y, z]]);
    for (const front of [true, false]) {
      const axle = data.wheels.filter(wheel => wheel.front === front).sort((a, b) => a.pos[0] - b.pos[0]);
      if (axle.length) add('axle', axle.map(wheel => wheel.pos));
    }
    for (const { pos: [wx, wy, wz], r, down, up } of data.wheels) {
      const out = wx + Math.sign(wx - x) * .25;
      add('wheel', Array.from({ length: 40 }, (_, i) => [wx, wy + Math.sin(i / 20 * Math.PI) * r, wz + Math.cos(i / 20 * Math.PI) * r]), THREE.LineLoop);
      add('travel', [[out, wy - down, wz], [out, wy + up, wz], [out, wy + up, wz - .1], [out, wy + up, wz + .1],
        [out, wy - down, wz - .1], [out, wy - down, wz + .1]], THREE.LineSegments);
    }
    draw();
  }
  function setOrtho(on) {
    display.ortho = on;
    camera = on ? orthographic : perspective;
    gizmo.camera = camera;
    draw();
  }
  function setSnap(step) {
    display.snap = step;
    gizmo.setTranslationSnap(step || null);
    gizmo.setRotationSnap(step ? THREE.MathUtils.degToRad(step >= .1 ? 45 : step >= .05 ? 15 : 5) : null);
    gizmo.scaleSnap = step ? .05 : null;
  }
  function setMarker(point) { marker.visible = !!point; if (point) marker.position.fromArray(point); draw(); }

  /* ---------- destaque ---------- */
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
  function objectOf(key) {
    if (!vehicle || !key) return null;
    if (key === 'body') return vehicle.userData.tilt;
    if (key === 'door') return vehicle.userData.door?.hinge || null;
    return vsIsWheel(key) ? vehicle.userData.wheels[key]?.pivot || null : nodes.get(key) || null;
  }
  /* liga o gizmo na peça escolhida; devolve o modo em uso (ou null sem gizmo) */
  function attachGizmo(key, mode, enabled) {
    const wheel = vsIsWheel(key) && vehicle?.userData.wheels[key];
    let target = null;
    if (vehicle && enabled && !isolated) {
      if (key.startsWith('anchor:')) { target = marker.visible ? marker : null; mode = 'translate'; }
      else if (key === 'door') { target = vehicle.userData.door?.mesh; mode = 'translate'; }
      else if (wheel) target = mode === 'translate' ? wheel.pivot : wheel.tune;
      else target = nodes.get(key) || null;
    }
    if (target) {
      gizmo.setMode(mode);
      gizmo.setSpace(mode === 'translate' ? 'world' : 'local');
      gizmo.attach(target);
    } else gizmo.detach();
    draw();
    return target ? mode : null;
  }

  /* ---------- modelo ---------- */
  function clearIsolated() {
    if (isolated) {
      scene.remove(isolated);
      isolated.geometry.dispose();
      isolated = null;
    }
    if (vehicle) vehicle.visible = true;
  }
  function clear() {
    showResult(null);
    clearIsolated();
    highlight(null);
    gizmo.detach();
    marker.visible = false;
    for (const mesh of nodes.values()) mesh.geometry.dispose();
    nodes.clear();
    for (const list of clones.values()) for (const material of Object.values(list)) material.dispose();
    for (const material of made.values()) material.dispose();
    clones.clear();
    made.clear();
    replaced.clear();
    display.solo = '';
    display.hidden.clear();
    display.material = -1;
    setCollision(null);
    clearPhysics();
    ruler.visible = false;
    rulerPoints.length = 0;
    dots.forEach(dot => { dot.visible = false; });
    if (!vehicle) return;
    scene.remove(vehicle);
    // As geometrias e os materiais do catálogo pertencem ao cache do jogo.
    vehicle.userData.ownedMats.forEach(material => material.dispose());
    for (const points of Object.values(vehicle.userData.lights)) points.geometry.dispose();
    vehicle = null;
  }
  /* veículo pronto, como o jogo o monta (peças e aparência), no lugar do que está em edição; null volta */
  let built = null;
  function showResult(type) {
    if (built && built.type === type) { if (vehicle) vehicle.visible = false; return draw(); }
    if (built) {
      scene.remove(built.object);
      built.object.userData.ownedMats.forEach(material => material.dispose());
      for (const points of Object.values(built.object.userData.lights)) points.geometry.dispose();
      built = null;
      if (vehicle && !isolated) vehicle.visible = true;
    }
    if (type) {
      gizmo.detach();
      built = { type, object: makeVehicleMesh(type, undefined, type.cargoLiveries?.[0]?.id) };
      scene.add(built.object);
      if (vehicle) vehicle.visible = false;
    }
    draw();
    if (type) Promise.all(type.mats.map(material => vehicleTextureReady.get(material.map))).then(draw);
  }
  function setVehicle(next, type) {
    clear();
    model = type || null;
    vehicle = next;
    scene.add(vehicle);
    repaint();
    vehicle.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(vehicle);
    bounds.getCenter(center);
    distance = Math.max(3, bounds.getSize(new THREE.Vector3()).length() * 1.65);
    draw();
  }
  function isolate(geometry, materials) {
    clearIsolated();
    highlight(null);
    gizmo.detach();
    if (!geometry) return draw();
    isolated = new THREE.Mesh(geometry, materials);
    setCollision(null);
    vehicle.visible = false;
    scene.add(isolated);
    highlight(isolated);
  }
  function applyWheel(man, index) {
    const wheel = vehicle.userData.wheels[index], data = man.wheels[index], tune = vehicleWheelTune(data);
    wheel.pivot.position.fromArray(data.pos);
    wheel.radius = data.r;
    wheel.tune.rotation.copy(tune.rotation);
    wheel.tune.scale.copy(tune.scale);
  }
  /* aplica rodas e porta (man já com o rascunho) e os ajustes por peça */
  function applyDraft(man, parts, doorOpen) {
    if (!vehicle) return;
    const { door, wheels } = vehicle.userData;
    for (const index of wheels.keys()) applyWheel(man, index);
    if (door) {
      const [x, y, z] = man.door.pivot, [dx, dy, dz] = man.door.offset || [0, 0, 0];
      door.hinge.position.set(x, y, z);
      door.mesh.position.set(dx - x, dy - y, dz - z);
      door.hinge.rotation.y = doorOpen ? door.sign * (man.door.angle ? THREE.MathUtils.degToRad(man.door.angle) : 1.05) : 0;
    }
    for (const [key, mesh] of nodes) {
      const edit = parts?.[key], pivot = edit?.pivot || mesh.userData.node.pivot, at = mesh.userData.at;
      if (at.some((value, i) => value !== pivot[i])) {              // pivô mudou: a malha continua no lugar, o giro passa a ser nele
        mesh.geometry.translate(at[0] - pivot[0], at[1] - pivot[1], at[2] - pivot[2]);
        mesh.userData.at = [...pivot];
      }
      mesh.position.fromArray(pivot).add(new THREE.Vector3(...(edit?.pos || [0, 0, 0])));
      mesh.rotation.set(...(edit?.rot || [0, 0, 0]).map(THREE.MathUtils.degToRad));
      mesh.scale.set(...(edit?.scale || [1, 1, 1]));
    }
    vehicle.userData.repairedDoor = !!door && !!man.door.offset?.some(value => value !== 0);
    turnSteering(man.steering);
    previewMaterials(man);
    repaint();
  }
  /* prévia do volante: gira as peças marcadas (já com os ajustes delas) em torno da coluna */
  let steerPreview = 0;
  function turnSteering(steering) {
    if (!steering || !steerPreview) return;
    const turn = new THREE.Quaternion().setFromAxisAngle(vehicleSteerAxis(steering), vehicleSteerAngle(steering, steerPreview));
    const pivot = new THREE.Vector3().fromArray(steering.pivot);
    for (const mesh of nodes.values()) {
      const node = mesh.userData.node;
      if (!steering.ranges.some(r => r.mesh === node.mesh && r.start === node.start && r.count === node.count)) continue;
      mesh.position.sub(pivot).applyQuaternion(turn).add(pivot);
      mesh.quaternion.premultiply(turn);
    }
  }
  function applyWheels(man) { if (vehicle) for (const index of vehicle.userData.wheels.keys()) applyWheel(man, index); box?.update(); draw(); }
  /* troca a carroceria única por uma malha por peça, cada uma girando em torno do próprio centro */
  function buildNodes(type, list) {
    gizmo.detach();                             // a malha em uso pode ser trocada pelas peças
    const steering = vehicle.userData.steering;          // as peças separadas já trazem o volante: tira a cópia que gira
    if (steering && list.length) {
      steering.group.parent?.remove(steering.group);
      vehicle.userData.hiList.splice(vehicle.userData.hiList.indexOf(steering.mesh), 1);
      vehicle.userData.steering = null;
    }
    for (const name of ['body', 'door']) {
      const source = type.rawGeo[name], door = vehicle.userData.door;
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
        const pivot = geometry.boundingBox.getCenter(new THREE.Vector3()).toArray().map(vsRound);
        geometry.translate(-pivot[0], -pivot[1], -pivot[2]);
        const mesh = new THREE.Mesh(geometry, target.userData.vsBase || target.material);
        const key = name + ':' + part.start;
        mesh.userData.node = { ...part, key, pivot };           // pivot = centro natural da peça
        mesh.userData.at = [...pivot];                          // pivô aplicado na malha (applyDraft usa o salvo)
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

  return {
    element, nodes, draw, clear, preview: showResult, setVehicle, applyDraft, applyWheels, buildNodes, isolate, attachGizmo,
    display, setDisplay, setMeasure, setOrtho, setSnap, setCollision, setPhysics, setMarker, snapPoint,
    vehicle: () => vehicle,
    setSteerPreview(value) { steerPreview = value; },
    nodeInfo: key => nodes.get(key)?.userData.node,
    select(key) { highlight(objectOf(key), key === 'door' || vsIsWheel(key) || nodes.has(key)); },
    refreshBox() { box?.update(); draw(); },
    setView(name) { direction = VS_VIEWS[name]; zoom = 1; draw(); },
    setLod(level) { if (!vehicle) return; setVehLod(vehicle.userData, level); highlight(null); },
    dispose() {
      observation.disconnect();
      clear();
      disposed = true;
      gizmo.dispose();
      ringMaterial.dispose();
      Object.values(physicsColors).forEach(material => material.dispose());
      ruler.geometry.dispose();
      ruler.material.dispose();
      for (const helper of [grid, axes, pivotMarker]) { helper.geometry.dispose(); helper.material.dispose(); }
      marker.geometry.dispose();
      marker.material.dispose();
      preview.dispose();
      preview.forceContextLoss();
    }
  };
}
