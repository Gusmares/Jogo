/* NEON COAST — inspeção externa, tampas articuladas e capacidade do compartimento de carga. */
'use strict';
window.vehicleAccess = (() => {
  // Faixas [primeiro vértice, quantidade], conferidas contra o body.bin por vehicle-parts.
  let parts = {}, catalog = {};
  const read = async file => {
    const response = await fetch(file);
    if (!response.ok) throw Error('Dados do veículo indisponíveis: ' + file);
    return response.json();
  };
  const ready = window.NEON_EDITOR ? Promise.resolve() :
    Promise.all([
      read('data/vehicle-access-parts.json').then(data => { parts = data; }).catch(error => console.warn(error)),
      read('data/vehicle-catalog-labels.json').then(data => { catalog = data; }).catch(error => console.warn(error))
    ]);
  let session = null;
  const moving = new Set();
  const eye = new THREE.Vector3(), focus = new THREE.Vector3(), facing = new THREE.Quaternion();
  const cargoTrucks = /(?:^br_(?:mule|boxville|boxburg|benson|yankee)$|ba[uú]|furgão)/i;
  const assetKey = car => car.assetId || car.modelId;
  const modelParts = car => parts[car.modelId] || parts[assetKey(car)];
  const vehicleLabel = car => catalog.names?.[car.modelId] || catalog.names?.[assetKey(car)] || car.vehName || 'Automóvel';
  const classified = (list, car) => list?.includes(car.modelId) || list?.includes(assetKey(car));
  function vehicleType(car) {
    return Object.keys(catalog.types || {}).find(type => classified(catalog.types[type], car)) ||
      (car.kind === 'truck' || car.physicsCfg?.cat === 'truck' ? 'truck' : null);
  }
  function policeVehicle(car) {
    return car.cop || ['policia', 'pf', 'choque', 'caveirao'].includes(car.service || car.physicsCfg?.service) ||
      classified(catalog.roles?.police, car);
  }
  function canInspect(car, kind) {
    if (kind === 'hood') return !policeVehicle(car);
    if (assetKey(car) === 'br_towtruck') return false;
    return vehicleType(car) !== 'truck' || !!modelParts(car)?.trunk?.length;
  }
  function rearOf(car) {
    const half = (car.len || 4.4) / 2;
    const mapped = modelParts(car)?.rearZ;
    return mapped < -half * 0.55 ? mapped : -half;
  }

  function capacity(c) {
    const d = c.dims || { len: 4.4, width: 2, height: 1.6 };
    const volume = d.len * d.width * d.height;
    const id = assetKey(c);
    const cat = vehicleType(c);
    if ((cat === 'truck' && modelParts(c)?.rearDoors) || cargoTrucks.test(id || '') || cargoTrucks.test(vehicleLabel(c))) {
      return Math.max(1200, Math.round(volume * 45 / 50) * 50);
    }
    const factor = ({ truck: 14, bus: 11, van: 10, pickup: 9, suv: 6.5 })[cat] || 4.8;
    return Math.max(35, Math.round(volume * factor / 5) * 5);
  }

  function find() {
    if (window.NEON_EDITOR || player.car || player.trans || player.dead || player.grabbedBy || player.stun > 0) return null;
    let hit = null, best = Infinity;
    for (const car of cars) {
      if (car.kind === 'bike' || Math.abs(car.speed) > 0.5 || (car.ai && !car.parked && !car.driverGone)) continue;
      if (Math.abs(player.y - car.mesh.position.y) > 1.6) continue;
      const dx = player.x - car.x, dz = player.z - car.z;
      const half = (car.len || 4.4) / 2;
      const rear = rearOf(car);
      if (dx * dx + dz * dz > (Math.max(half, -rear) + 2.6) ** 2) continue;
      const sin = Math.sin(car.h), cos = Math.cos(car.h);
      const x = dx * cos - dz * sin, z = dx * sin + dz * cos;
      const width = car.dims?.width || 2;
      const inFront = z > 0;
      const kind = inFront ? 'hood' : 'trunk';
      if (!canInspect(car, kind)) continue;
      const edge = inFront ? half : rear;
      if (Math.abs(x) > Math.min(1.35, width * 0.55) || (inFront ? z < edge - 0.45 : z > edge + 0.35)) continue;
      const distance = Math.hypot(x, z - edge - (inFront ? 0.4 : -0.4));
      if (distance > 1.7 || distance >= best) continue;
      best = distance;
      hit = { car, kind };
    }
    return hit;
  }

  function specs(c) {
    const cfg = c.physics?.cfg || CarPhysics.configFor(c);
    const format = (n, digits = 0) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });
    return [
      ['Potência simulada', format(cfg.power / 735.49875) + ' cv'],
      ['Tração', ({ front: 'Dianteira', rear: 'Traseira', all: 'Integral' })[cfg.drive]],
      ['Câmbio', cfg.gearN + ' marchas'],
      ['Velocidade máxima', format(cfg.vmax * 3.6) + ' km/h'],
      ['Aceleração teórica', format(cfg.fmax / cfg.mass, 1) + ' m/s²'],
      ['Massa', format(cfg.mass) + ' kg']
    ].filter(([, value]) => value && !value.startsWith('NaN'));
  }

  // A malha de colisão/danos continua com a geometria original. Durante a inspeção,
  // desenhamos os mesmos atributos com índices separados para a tampa e a parte fixa.
  function geometrySlice(source, groups) {
    const geometry = new THREE.BufferGeometry(), indices = [];
    for (const [name, attr] of Object.entries(source.attributes)) geometry.setAttribute(name, attr);
    for (const { materialIndex, triangles } of groups) {
      const start = indices.length;
      for (const idx of triangles) indices.push(idx);
      geometry.addGroup(start, indices.length - start, materialIndex);
    }
    geometry.setIndex(indices);
    return geometry;
  }

  function importedPanel(car, kind, rig) {
    const u = car.mesh.userData, body = u.hiList[0], source = body.geometry;
    const pos = source.attributes.position, entry = modelParts(car);
    if (!entry || entry.verts !== pos.count || !entry[kind] || !source.index) return;
    const cargoDoors = kind === 'trunk' && entry.rearDoors;
    const cabinDoors = kind === 'doors';
    const pickup = kind === 'trunk' && !cargoDoors &&
      (entry.tailgate || vehicleType(car) === 'pickup' || assetKey(car) === 'br_walton');
    const ranges = cabinDoors ? entry.doors : cargoDoors || [entry[kind]];
    const count = ranges.length, owners = new Uint8Array(pos.count);
    const boxes = Array.from({ length: count }, () => new THREE.Box3());
    const v = new THREE.Vector3();
    ranges.forEach((list, i) => {
      for (const [start, length] of list) owners.fill(i + 1, start, start + length);
      const hingeRanges = kind === 'trunk' && entry.trunkHinge ? entry.trunkHinge : list;
      for (const [start, length] of hingeRanges) {
        for (let j = start; j < start + length; j++) boxes[i].expandByPoint(v.fromBufferAttribute(pos, j));
      }
    });
    if (cargoDoors) {
      for (const [start, length] of entry.trunkOverlay || []) owners.fill(255, start, start + length);
    }
    const grouped = Array.from({ length: count + 1 }, () => []);
    const index = source.index.array;
    for (const g of source.groups) {
      const lists = grouped.map(() => []);
      for (let i = g.start; i < g.start + g.count; i += 3) {
        const list = lists[owners[index[i]]];
        if (list) list.push(index[i], index[i + 1], index[i + 2]);
      }
      lists.forEach((triangles, n) => { if (triangles.length) grouped[n].push({ materialIndex: g.materialIndex, triangles }); });
    }
    if (grouped.slice(1).some(group => !group.length)) return;
    rig.body = body;
    grouped.forEach((groups, i) => {
      const bounds = boxes[i - 1];
      const depth = bounds ? bounds.max.z - bounds.min.z : 0;
      const tailgate = !!bounds && pickup && (entry.tailgate || bounds.max.y - bounds.min.y > depth && depth < .55);
      const materials = i && (kind === 'hood' || tailgate) ? body.material.map((material, index) => {
        if (material.side === THREE.DoubleSide || !groups.some(group => group.materialIndex === index)) return material;
        const panelMaterial = material.clone();
        panelMaterial.onBeforeCompile = material.onBeforeCompile;
        panelMaterial.customProgramCacheKey = material.customProgramCacheKey;
        panelMaterial.vehFx = material.vehFx;
        panelMaterial.side = THREE.DoubleSide;
        rig.materials.push(panelMaterial);
        return panelMaterial;
      }) : body.material;
      const mesh = new THREE.Mesh(geometrySlice(source, groups), materials);
      mesh.frustumCulled = false;
      rig.geometries.push(mesh.geometry);
      if (!i) { rig.group.add(mesh); return; }
      const pivot = new THREE.Group();
      const left = bounds.max.x + bounds.min.x > 0;
      const front = kind === 'hood';
      const nearZ = front ? bounds.min.z : bounds.max.z;
      // A borda junto à cabine pode ser bem mais baixa que o centro de uma tampa abaulada.
      const anchor = typeof vehAnchor === 'function' && vehAnchor(car, kind + '-hinge');
      if (anchor) pivot.position.fromArray(anchor);
      else if (cabinDoors) pivot.position.set((bounds.min.x + bounds.max.x) / 2, bounds.min.y, bounds.max.z);
      else if (tailgate) pivot.position.set(0, bounds.min.y, (bounds.min.z + bounds.max.z) / 2);
      else pivot.position.set(cargoDoors ? (left ? bounds.max.x : bounds.min.x) : 0, bounds.max.y, cargoDoors ? bounds.min.z : nearZ);
      mesh.position.copy(pivot.position).multiplyScalar(-1);
      pivot.add(mesh); rig.group.add(pivot);
      const side = cargoDoors || cabinDoors;
      const angle = side ? (left ? -1 : 1) * (cargoDoors ? 1.65 : 1.05) :
        tailgate ? -Math.PI / 2 : (front ? -1 : 1) * 1.18;
      rig.hinges.push({ pivot, axis: side ? 'y' : 'x', angle });
    });
  }

  // A carroceria básica é uma caixa. Substitui temporariamente o tampo por uma
  // chapa móvel, duas bordas e um fundo escuro, inclusive quando não há assets instalados.
  function basicPanel(car, kind, rig) {
    const u = car.mesh.userData, body = u.tilt.children[0], front = kind === 'hood', sign = front ? 1 : -1;
    const paint = body.material, dark = new THREE.MeshStandardMaterial({ color: 0x222629, roughness: 0.96 });
    rig.materials.push(dark); rig.body = body;
    function box(parent, w, h, d, x, y, z, mat) {
      const geometry = new THREE.BoxGeometry(w, h, d), mesh = new THREE.Mesh(geometry, mat);
      rig.geometries.push(geometry); mesh.position.set(x, y, z); parent.add(mesh);
    }
    const hingeZ = front ? 0.91 : -1.4, depth = 2.2 - Math.abs(hingeZ), midZ = hingeZ + sign * depth / 2;
    box(rig.group, 2, 0.7, 4.4 - depth, 0, 0.65, -sign * depth / 2, paint);
    box(rig.group, 1.96, 0.07, depth, 0, 0.34, midZ, dark);
    for (const x of [-0.96, 0.96]) box(rig.group, 0.08, 0.68, depth, x, 0.65, midZ, paint);
    box(rig.group, 2, 0.58, 0.08, 0, 0.6, sign * 2.16, paint);
    const pivot = new THREE.Group(); pivot.position.set(0, 1, hingeZ); rig.group.add(pivot);
    box(pivot, 1.84, 0.055, depth, 0, -0.028, sign * depth / 2, paint);
    rig.hinges.push({ pivot, angle: -sign * 1.18, axis: 'x' });
  }

  function makeRig(target) {
    const { car, kind } = target, u = car.mesh.userData;
    const rig = { car, kind, group: new THREE.Group(), hinges: [], geometries: [], materials: [], progress: 0, opening: true };
    if (u.hiList?.[0]) importedPanel(car, kind, rig);
    else if (kind !== 'doors' && !car.modelId && u.tilt) basicPanel(car, kind, rig);
    if (u.tilt) u.tilt.add(rig.group);
    moving.add(rig);
    return rig;
  }

  function release(rig) {
    if (rig.body) rig.body.visible = rig.car.mesh.userData.lodLevel === 0 || !rig.car.mesh.userData.hiList;
    rig.group.parent?.remove(rig.group);
    for (const geo of rig.geometries) geo.dispose();
    for (const mat of rig.materials) mat.dispose();
    moving.delete(rig);
  }

  function setDoors(car, open) {
    const existing = [...moving].find(rig => rig.car === car && rig.kind === 'doors');
    if (existing) { existing.opening = open; return; }
    if (!open || !modelParts(car)?.doors) return;
    makeRig({ car, kind: 'doors' });
  }

  function open(target, closeKey = 'E') {
    if (session || !target || !window.vehicleAccessPanel) return false;
    const valid = find();
    if (!valid || target.car !== valid.car || target.kind !== valid.kind) return false;
    const { car, kind } = valid;
    for (const prev of moving) if (prev.car === car) release(prev);
    const rig = makeRig(valid);
    session = { car, kind, rig, startEye: camera.position.clone(), startFacing: camera.quaternion.clone(), elapsed: 0 };
    player.vx = player.vz = player.mv = 0;
    const animated = rig.hinges.length > 0;
    window.vehicleAccessPanel.show(kind, {
      name: vehicleLabel(car), capacityKg: capacity(car), specs: kind === 'hood' ? specs(car) : [], closeKey, animated
    });
    if (animated && typeof sfxDoor === 'function') sfxDoor(car, true);
    return true;
  }

  function close() {
    if (!session) return false;
    const { car, rig } = session;
    session = null; rig.opening = false;
    window.vehicleAccessPanel?.hide();
    if (rig.hinges.length && typeof sfxDoor === 'function') sfxDoor(car, false);
    return true;
  }

  function update(dt) {
    if (session) {
      const { car } = session;
      if (player.dead || player.car || player.trans || player.grabbedBy || player.stun > 0 || !cars.includes(car) || Math.abs(car.speed) > 0.8 ||
          Math.hypot(player.x - car.x, player.z - car.z) > Math.max((car.len || 4.4) / 2, -rearOf(car)) + 3) close();
    }
    for (const rig of moving) {
      const u = rig.car.mesh.userData;
      if (!cars.includes(rig.car)) { release(rig); continue; }
      if (rig.kind === 'doors' && rig.car !== player.car) rig.opening = false;
      rig.progress = Math.max(0, Math.min(1, rig.progress + (rig.opening ? 1 : -1) * dt * 1.7));
      if (!rig.opening && rig.progress === 0) { release(rig); continue; }
      if (rig.body) {
        if (u.hiList) setVehLod(u, true);
        rig.body.visible = false;
      }
      const fraction = rig.progress ** 2 * (3 - 2 * rig.progress);
      for (const hinge of rig.hinges) hinge.pivot.rotation[hinge.axis] = hinge.angle * fraction;
    }
  }

  function inspectCamera(dt) {
    if (!session) return false;
    const { car, kind } = session, u = car.mesh.userData, frame = u.tilt || car.mesh;
    const sign = kind === 'hood' ? 1 : -1, half = (car.len || 4.4) / 2;
    const h = car.dims?.height || 1.6, w = car.dims?.width || 2;
    frame.updateWorldMatrix(true, false);
    const edge = kind === 'hood' ? half : rearOf(car);
    frame.localToWorld(eye.set(sign * (w * 0.85 + 0.5), h * 0.65 + 1.0, edge + sign * Math.max(2.1, w * 1.1)));
    frame.localToWorld(focus.set(0, h * 0.52, edge - sign * 0.35));
    eye.y = Math.max(eye.y, Hq(eye.x, eye.z) + 0.65);
    session.elapsed += dt;
    const t = Math.min(1, session.elapsed / 0.45), blend = t * t * (3 - 2 * t);
    setCameraNear(0.12);
    camera.position.copy(eye); camera.lookAt(focus); facing.copy(camera.quaternion);
    camera.position.lerpVectors(session.startEye, eye, blend);
    camera.quaternion.slerpQuaternions(session.startFacing, facing, blend);
    camTarget.copy(focus);
    if (window.__camHook) window.__camHook(camera);
    return true;
  }
  return { ready, find, open, close, setDoors, update, camera: inspectCamera, get active() { return !!session; } };
})();
