/* NEON COAST — Comandos da cabine, por veículo. */
'use strict';

function ensureVehicleCabin(c) {
  return c.cabin || (c.cabin = {
    engineOn: undefined, parkingBrake: false, headlights: 'auto',
    left: false, right: false, hazard: false, blinkTime: 0,
    windows: { driver: 0, passenger: 0 },
    windowTargets: { driver: 0, passenger: 0 }
  });
}

function vehicleCabinEngineOn(c) { return c?.cabin?.engineOn !== false; }
function vehicleCabinParked(c) { return !!c?.cabin?.parkingBrake; }
function vehicleCabinHeadlightMode(c) { return c?.cabin?.headlights || 'auto'; }
function vehicleCabinHeadlightIntensity(c, night) {
  const mode = vehicleCabinHeadlightMode(c);
  return mode === 'on' ? 1 : mode === 'off' ? 0 : night;
}

function vehicleCabinSignal(c, side) {
  const state = c?.cabin;
  return !!(state && (state.hazard || state[side]));
}

function vehicleCabinBlinkVisible(c) { return (c?.cabin?.blinkTime || 0) < 0.4; }

function vehicleSignalSurface(geometry, materials, target, front) {
  const positions = geometry?.attributes.position, index = geometry?.index;
  if (!positions) return target;
  const point = new THREE.Vector3(), best = target.clone();
  let score = Infinity;
  for (const group of geometry.groups) {
    const material = materials?.[group.materialIndex];
    const lamp = material?.lamp === true || material?.lamp === (front ? 'head' : 'tail');
    for (let i = group.start; i < group.start + group.count; i++) {
      point.fromBufferAttribute(positions, index ? index.getX(i) : i);
      if (point.x * target.x <= 0 || Math.abs(point.z - target.z) > 1.1) continue;
      const distance = point.distanceToSquared(target) + (lamp ? 0 : 0.6);
      if (distance < score) { score = distance; best.copy(point); }
    }
  }
  return best;
}

function createVehicleCabinSignalLamps(c) {
  const u = c.mesh.userData;
  const man = vehMan(c), fallback = !man;
  const body = man && u.hiList?.[0]?.geometry;
  if (body && !body.boundingBox) body.computeBoundingBox();
  const box = body?.boundingBox;
  const bumper = Math.max(0.4, (c.dims?.width || c.cr * 1.8) * 0.46);
  const height = fallback ? 0.75 : Math.max(0.3, (c.dims?.height || 1.6) * 0.42);
  const half = c.len / 2;
  const group = new THREE.Group();
  group.visible = false;
  (u.tilt || c.mesh).add(group);
  const lamps = [];
  for (const side of ['left', 'right']) {
    for (const front of [true, false]) {
      const at = vehAnchor(c, `indicator-${front ? 'front' : 'rear'}-${side}`);
      const running = at || vehAnchor(c, `${front ? 'headlight' : 'taillight'}-${side}`);
      const direction = front ? 1 : -1;
      const x = (side === 'left' ? 1 : -1) * bumper;
      const z = front ? box?.max.z ?? half : box?.min.z ?? -half;
      const lamp = new THREE.Sprite(vehicleCabinSignalMaterial());
      if (running) {
        lamp.position.set(running[0], running[1], running[2] + direction * 0.018);
      } else {
        lamp.position.copy(vehicleSignalSurface(body, man?.materials, new THREE.Vector3(x * 0.87, height, z), front));
        lamp.position.z += direction * 0.018;
      }
      lamp.scale.setScalar(c.kind === 'bike' ? 0.13 : 0.19);
      group.add(lamp);
      lamps.push({ lamp, side, front });
    }
  }
  return { mesh: c.mesh, group, lamps };
}

let cabinSignalMaterial;
function vehicleCabinSignalMaterial() {
  return cabinSignalMaterial || (cabinSignalMaterial = new THREE.SpriteMaterial({
    map: glowTex, color: 0xffa21f, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false
  }));
}

/* A porta importada tem malha própria. Identifica o vidro pelo material do modelo. */
function inspectVehicleCabinWindows(c) {
  const state = ensureVehicleCabin(c);
  if (state.windowParts?.mesh === c.mesh) return state.windowParts;
  const parts = state.windowParts = { mesh: c.mesh, panes: {} };
  const u = c.mesh.userData, door = u.door?.mesh;
  if (door && Array.isArray(door.material)) {
    const materials = vehMan(c)?.materials;
    const glass = new Set(door.geometry.groups.map(group => group.materialIndex).filter(i => {
      const info = materials?.[i], material = door.material[i];
      return info?.glass || material?.userData?.glass || material?.userData?.dmgGlass ||
        (info?.opacity > 0.05 && info.opacity < 0.8 && !info.lamp && !info.paint && !info.alpha);
    }));
    if (glass.size) parts.panes.driver = measureVehicleCabinPane(door, glass);
  } else if (!c.modelId && u.tilt) {
    const shell = u.tilt.children.find(mesh => mesh.material === glassMat && mesh.geometry?.type === 'BoxGeometry');
    if (shell) {
      // No BoxGeometry de cabine, as primeiras faces são +X (motorista) e −X (passageiro).
      parts.panes.driver = measureVehicleCabinPane(shell, new Set([0]));
      parts.panes.passenger = measureVehicleCabinPane(shell, new Set([1]));
    }
  }
  return parts;
}

function measureVehicleCabinPane(mesh, indices) {
  const { geometry } = mesh, vertices = geometry.attributes.position, index = geometry.index;
  let bottom = Infinity, top = -Infinity;
  for (const group of geometry.groups) {
    if (!indices.has(group.materialIndex)) continue;
    for (let i = group.start; i < group.start + group.count; i++) {
      const y = vertices.getY(index ? index.getX(i) : i);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
  }
  return top > bottom ? { mesh, indices, bottom, travel: top - bottom + 0.02, offset: { value: 0 } } : null;
}

function configureVehicleCabinWindowMaterials(c, panes) {
  const active = Object.values(panes).filter(Boolean);
  const mesh = active[0]?.mesh;
  if (!mesh || active.every(pane => pane.assigned === mesh.material)) return;
  const source = mesh.material;
  const materials = Array.isArray(source) ? source.slice() : mesh.geometry.groups.map(() => source);
  const owned = mesh.userData.cabinWindowMaterials || [];
  for (const material of owned) material.dispose();
  owned.length = 0;
  for (const pane of active) {
    for (const index of pane.indices) {
      const base = materials[index];
      const material = base.clone();
      material.customProgramCacheKey = () => `cabin-window/${base.customProgramCacheKey()}`;
      material.vehFx = base.vehFx;
      material.onBeforeCompile = function (shader, renderer) {
        base.onBeforeCompile.call(this, shader, renderer);
        shader.uniforms.uCabinGlassOffset = pane.offset;
        shader.uniforms.uCabinGlassBottom = { value: pane.bottom };
        shader.vertexShader = 'uniform float uCabinGlassOffset; varying float vCabinGlassY;\n' + shader.vertexShader
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.y -= uCabinGlassOffset;\nvCabinGlassY = transformed.y;');
        shader.fragmentShader = 'uniform float uCabinGlassOffset; uniform float uCabinGlassBottom; varying float vCabinGlassY;\n' + shader.fragmentShader
          .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (uCabinGlassOffset > 0.0 && vCabinGlassY < uCabinGlassBottom) discard;');
      };
      materials[index] = material;
      owned.push(material);
    }
    pane.assigned = materials;
  }
  mesh.userData.cabinWindowMaterials = owned;
  mesh.material = materials;
  const u = c.mesh.userData;
  u.ownedMats = (u.ownedMats || []).filter(material => !material.userData.cabinWindow);
  for (const material of owned) material.userData.cabinWindow = true;
  u.ownedMats.push(...owned);
}

function vehicleCabinWindowAvailable(c, side) { return !!inspectVehicleCabinWindows(c).panes[side]; }

function operateVehicleCabin(c, action) {
  const state = ensureVehicleCabin(c);
  const door = c.mesh.userData.door;
  if (action === 'engine') {
    state.engineOn = !vehicleCabinEngineOn(c);
    c.engineRunning = state.engineOn;
    if (state.engineOn) VehicleEvents.emit('OnEngineStarted', c);
    else c._sfxRunning = false;
  } else if (action === 'parking') {
    state.parkingBrake = !state.parkingBrake;
  } else if (action === 'headlights') {
    state.headlights = { auto: 'on', on: 'off', off: 'auto' }[state.headlights];
  } else if (action === 'left' || action === 'right') {
    const enabled = state.hazard || !state[action];
    state[action === 'left' ? 'right' : 'left'] = false;
    state[action] = enabled;
    state.blinkTime = 0;
    state.hazard = false;
  } else if (action === 'hazard') {
    state.hazard = !state.hazard;
    state.blinkTime = 0;
  } else if (action === 'door') {
    if (!door || (!door.target && Math.abs(c.speed) > 1)) return false;
    doorTo(c, door.target ? 0 : 1);
    window.vehicleAccess.setDoors(c, door.target > 0);
  } else if (action === 'driver' || action === 'passenger') {
    if (!vehicleCabinWindowAvailable(c, action)) return false;
    state.windowTargets[action] = 1 - state.windowTargets[action];
  } else {
    return false;
  }
  return true;
}

function updateVehicleCabin(dt) {
  for (const c of cars) {
    const state = c.cabin;
    if (!state) continue;
    const signaling = state.left || state.right || state.hazard;
    if (signaling) {
      if (state.signalLamps?.mesh !== c.mesh) state.signalLamps = createVehicleCabinSignalLamps(c);
      state.blinkTime = (state.blinkTime + dt) % 0.8;
    }
    if (state.signalLamps) {
      const { group, lamps } = state.signalLamps;
      group.visible = signaling && vehicleCabinBlinkVisible(c);
      if (group.visible) {
        for (const { lamp, side, front } of lamps) {
          const broken = c.dmg && (front ? c.dmg.front : c.dmg.rear) > 0.6;
          lamp.visible = vehicleCabinSignal(c, side) && !broken;
        }
      }
    }
    if (!Object.values(state.windowTargets).some(Boolean) && !Object.values(state.windows).some(Boolean)) continue;
    const { panes } = inspectVehicleCabinWindows(c);
    configureVehicleCabinWindowMaterials(c, panes);
    for (const [side, pane] of Object.entries(panes)) {
      if (!pane) continue;
      const progress = state.windows[side], delta = state.windowTargets[side] - progress;
      state.windows[side] += Math.sign(delta) * Math.min(Math.abs(delta), dt * 1.65);
      pane.offset.value = state.windows[side] * pane.travel;
    }
  }
}
