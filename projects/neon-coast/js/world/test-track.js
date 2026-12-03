/* NEON COAST — pista de testes de veículos, gerada por código. Só existe no modo de teste (?test=...&track=<estação>):
   fica numa plataforma sobre o mar, fora do terreno, e não muda o mapa (maps/world.json) nem o jogo normal.
   A geometria (altura e piso de cada ponto) é pura e roda em Node; o desenho usa a mesma função, então o que se vê é o que a física sente.
   O circuito urbano usa as ruas que já existem, só com arcos de passagem. */
'use strict';
(function (scope) {
  const VERSION = 1, ORIGIN = { x: 6000, z: 0 }, BASE = 2;
  const BOUNDS = { x0: -100, x1: 180, z0: -45, z1: 900 };                 // coordenadas locais da plataforma
  /* mesmos valores de piso de sampleCarGround (car-physics.js): [aderência, resistência ao rolamento] */
  const SURFACES = { asfalto: [1, 0], terra: [.7, .45], areia: [.53, .95], lama: [.38, 1.3] };
  const BUMPS = { x: -30, width: 10 }, DIRT = { x: -70, width: 12 }, PAD = { x: 100, z: 120, radii: [30, 50] }, BRAKE_LINE = 250;
  const HILL = Math.tan(20 * Math.PI / 180) * 12;                          // subida de 20° em 12 m
  const STATIONS = Object.freeze([
    { id: 'aceleracao', name: 'Reta de aceleração', hint: 'Arranque parado: 0–100 e velocidade máxima. Marcas a cada 50 m.', x: 0, z: 0 },
    { id: 'frenagem', name: 'Frenagem', hint: 'Acelere até a faixa vermelha (250 m) e freie até parar.', x: 24, z: 0 },
    { id: 'curva', name: 'Curva (skidpad)', hint: 'Siga o círculo de 30 m à esquerda, aumentando a velocidade (há outro de 50 m).', x: PAD.x - PAD.radii[0], z: PAD.z },
    { id: 'suspensao', name: 'Suspensão', hint: 'Lombadas, ondas alternadas, buracos, costelas, rampa de salto e ondulações.', x: BUMPS.x, z: 0 },
    { id: 'terra', name: 'Fora de estrada', hint: 'Terra, areia, lama, valetas e subida de 20°.', x: DIRT.x, z: 0 },
    { id: 'cidade', name: 'Circuito urbano', hint: 'Passe pelos arcos nas ruas de São Paulo (com o trânsito normal).', city: true },
    { id: 'patio', name: 'Pátio do catálogo', hint: 'Escolha os veículos por categoria com F4.', x: 110, z: -20 }
  ]);
  const CIRCUIT = [[2, 4], [4, 4], [4, 3], [5, 3], [5, 2], [2, 2]];        // cruzamentos (grade de ruas) na ordem da volta

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), TAU = Math.PI * 2;
  const bump = (u, half, h) => Math.abs(u) < half ? h * .5 * (1 + Math.cos(Math.PI * u / half)) : 0;
  const wave = (z, from, to, period, h) => z > from && z < to ? h * .5 * (1 - Math.cos(TAU * (z - from) / period)) : 0;
  const ramp = (z, a, b, c, d, h) => z <= a || z >= d ? 0 : z < b ? h * (z - a) / (b - a) : z <= c ? h : h * (d - z) / (d - c);

  /* side > 0 = lado esquerdo de quem anda para +Z */
  function bumpsHeight(z, side) {
    let h = 0;
    for (const c of [30, 48, 66]) h += bump(z - c, .6, .12);                                        // lombadas
    for (const [c, s] of [[85, 1], [88, -1], [91, 1], [94, -1]]) if (side * s > 0) h += bump(z - c, .8, .1);   // alternadas
    for (const [c, s] of [[115, 1], [122, -1], [129, 0]]) if (!s || side * s > 0) h -= bump(z - c, .7, .09);   // buracos
    h += wave(z, 145, 173, 1.4, .035);                                                              // costelas
    h += ramp(z, 200, 212, 212, 213.5, 1.4);                                                        // rampa de salto
    h += wave(z, 240, 280, 8, .22);                                                                 // ondulações
    return h;
  }
  function dirtHeight(z, side) {
    return (side > 0 ? wave(z, 260, 323, 7, .12) : wave(z, 263.5, 326.5, 7, .12))                   // valetas em diagonal
      + ramp(z, 345, 357, 367, 379, HILL);                                                          // subida e descida de 20°
  }
  const edge = (d, half) => clamp(half + 1 - d, 0, 1);                      // borda das pistas especiais desce em 1 m

  /* altura (acima da base) e piso no ponto local */
  function localGround(x, z) {
    let height = 0, name = 'asfalto';
    const b = x - BUMPS.x, d = x - DIRT.x;
    if (Math.abs(b) < BUMPS.width / 2 + 1) height = bumpsHeight(z, b) * edge(Math.abs(b), BUMPS.width / 2);
    else if (Math.abs(d) < DIRT.width / 2 + 1) {
      height = dirtHeight(z, d) * edge(Math.abs(d), DIRT.width / 2);
      if (Math.abs(d) <= DIRT.width / 2 && z >= 20 && z < 390) name = z >= 110 && z < 180 ? 'areia' : z >= 180 && z < 250 ? 'lama' : 'terra';
    }
    return { height, name };
  }
  function inside(x, z) {
    const lx = x - ORIGIN.x, lz = z - ORIGIN.z;
    return lx >= BOUNDS.x0 && lx <= BOUNDS.x1 && lz >= BOUNDS.z0 && lz <= BOUNDS.z1;
  }
  const heightAt = (x, z) => inside(x, z) ? BASE + localGround(x - ORIGIN.x, z - ORIGIN.z).height : null;
  function surfaceAt(x, z) {
    if (!inside(x, z)) return null;
    const { name } = localGround(x - ORIGIN.x, z - ORIGIN.z);
    return { name, grip: SURFACES[name][0], rolling: SURFACES[name][1] };
  }
  /* o mesmo formato que sampleCarGround devolve; null fora da plataforma */
  function sample(x, z) {
    const surface = surfaceAt(x, z);
    if (!surface) return null;
    const height = heightAt(x, z), e = .3, at = (px, pz) => { const h = heightAt(px, pz); return h === null ? height : h; };
    return { height, ...surface, gx: (at(x + e, z) - at(x - e, z)) / (2 * e), gz: (at(x, z + e) - at(x, z - e)) / (2 * e) };
  }
  const station = id => STATIONS.find(s => s.id === id) || null;
  /* posição de partida (mundo). streets = { roadC, blockC } do jogo, só para o circuito urbano */
  function pose(id, streets) {
    const s = station(id);
    if (!s) return null;
    if (s.city) return { x: streets.roadC(CIRCUIT[0][0]) - 4.2, z: streets.blockC(2), h: 0 };
    return { x: ORIGIN.x + s.x, z: ORIGIN.z + s.z, h: 0 };
  }
  /* voltas no circuito urbano */
  const createLap = () => ({ next: 0, lap: 0, start: null, last: null, best: null });
  function stepLap(state, points, x, z, time) {
    if (state.start === null) state.start = time;
    const target = points[state.next];
    if (Math.hypot(x - target.x, z - target.z) > 10) return false;
    state.next = (state.next + 1) % points.length;
    if (!state.next) {
      state.lap++;
      state.last = time - state.start;
      state.best = state.best === null ? state.last : Math.min(state.best, state.last);
      state.start = time;
    }
    return true;
  }

  const api = { VERSION, ORIGIN, BASE, BOUNDS, STATIONS, CIRCUIT, BRAKE_LINE, active: false, station, inside, heightAt, surfaceAt, sample, pose, createLap, stepLap };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  scope.TestTrack = api;

  /* ---------------- daqui para baixo: só na janela de teste do jogo com ?track= ---------------- */
  const query = new URLSearchParams(location.search);
  if (scope.NEON_EDITOR || SceneRuntime.id === 'interior' || !query.has('test') || !query.has('track')) return;
  api.active = true;
  api.requested = query.get('track');

  /* o chão do jogo passa a conhecer a plataforma (só nesta janela) */
  const baseHq = Hq, baseGround = carGroundHeight, baseSample = sampleCarGround, baseZone = zoneName;
  if (!SceneRuntime.city) {
    Hq = (x, z) => heightAt(x, z) ?? baseHq(x, z);
    carGroundHeight = (x, z) => heightAt(x, z) ?? baseGround(x, z);
    sampleCarGround = (x, z) => sample(x, z) || baseSample(x, z);
    zoneName = (x, z) => inside(x, z) ? 'Pista de testes' : baseZone(x, z);
  }

  const points = CIRCUIT.map(([i, j]) => ({ x: roadC(i), z: roadC(j) }));
  api.points = points;
  api.lap = createLap();
  api.station_ = null;
  api.car = null;

  /* ---------- desenho ---------- */
  if (!SceneRuntime.city) {
  const group = new THREE.Group(); group.name = 'pista-de-testes'; scene.add(group);
  const material = color => new THREE.MeshLambertMaterial({ color });
  const box = (w, h, d, color, x, y, z, parent = group) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material(color));
    mesh.position.set(x, y, z); mesh.receiveShadow = true; parent.add(mesh); return mesh;
  };
  const mark = (w, d, color, x, z) => box(w, .02, d, color, ORIGIN.x + x, BASE + .012, ORIGIN.z + z);
  function label(text, x, z, height = 1.4) {
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 128;
    const g = canvas.getContext('2d');
    g.fillStyle = '#0a141d'; g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#f2f6f3'; g.font = 'bold 60px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 66, 490);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas) }));
    sprite.scale.set(height * 4, height, 1); sprite.position.set(ORIGIN.x + x, BASE + 3, ORIGIN.z + z); group.add(sprite);
  }
  /* plataforma (o topo fica 1 cm abaixo do piso para não piscar com as marcas) */
  const width = BOUNDS.x1 - BOUNDS.x0, length = BOUNDS.z1 - BOUNDS.z0, cx = ORIGIN.x + (BOUNDS.x0 + BOUNDS.x1) / 2, cz = ORIGIN.z + (BOUNDS.z0 + BOUNDS.z1) / 2;
  box(width, 3, length, 0x575d63, cx, BASE - 1.51, cz);
  label('PÁTIO · F4', 137, -37);
  api.catalogBay = i => ({ x: ORIGIN.x + 116 + i * 10, z: ORIGIN.z - 30, h: Math.PI });
  for (let i = 0; i <= 6; i++) mark(.12, 15, 0xeadea5, 111 + i * 10, -30);
  for (let x = BOUNDS.x0 + 20; x < BOUNDS.x1; x += 20) mark(.08, length, 0x666d74, x, (BOUNDS.z0 + BOUNDS.z1) / 2);
  for (let z = 0; z < BOUNDS.z1; z += 20) mark(width, .08, 0x666d74, (BOUNDS.x0 + BOUNDS.x1) / 2, z);
  /* pistas especiais: malha tirada da mesma função de altura da física */
  const COLORS = { asfalto: 0x3a4046, terra: 0x8a6a45, areia: 0xd8c183, lama: 0x4d3a2a };
  function laneMesh(lane, from, to) {
    const nx = Math.round((lane.width + 2) / .5), nz = Math.round((to - from) / .25), x0 = lane.x - lane.width / 2 - 1;
    const position = [], color = [], index = [], shade = new THREE.Color();
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = x0 + i * .5, z = from + j * .25, ground = localGround(x, z);
      position.push(ORIGIN.x + x, BASE + ground.height + .006, ORIGIN.z + z);
      /* no asfalto, o que sobe fica amarelo e os buracos escuros, para dar para ver chegando */
      const flat = Math.abs(ground.height) < .015, painted = ground.name === 'asfalto' && !flat && Math.abs(x - lane.x) <= lane.width / 2;
      shade.setHex(painted ? (ground.height > 0 ? 0xc9a227 : 0x14171a) : COLORS[ground.name]).multiplyScalar(1 + clamp(ground.height, -.05, .25) * .8 + (Math.floor(z / 2) % 2 ? .04 : 0));
      color.push(shade.r, shade.g, shade.b);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    geometry.setIndex(index); geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.receiveShadow = true; group.add(mesh);
  }
  laneMesh(BUMPS, 0, 300);
  laneMesh(DIRT, 0, 400);
  for (const [z, text] of [[30, 'LOMBADAS'], [85, 'ALTERNADAS'], [115, 'BURACOS'], [145, 'COSTELAS'], [200, 'RAMPA'], [240, 'ONDULAÇÕES']]) label(text, BUMPS.x + 8, z);
  for (const [z, text] of [[20, 'TERRA'], [110, 'AREIA'], [180, 'LAMA'], [260, 'VALETAS'], [345, 'SUBIDA 20°']]) label(text, DIRT.x + 9, z);
  /* reta de aceleração e de frenagem */
  for (const x of [0, 24]) for (const side of [-5, 5]) mark(.2, 850, 0xf2f6f3, x + side, 425);
  mark(10, .5, 0xf2f6f3, 0, 3); mark(10, .5, 0xf2f6f3, 24, 3);
  for (let d = 50; d <= 800; d += 50) { mark(10, .3, 0xffe066, 0, d); if (d % 100 === 0) label(d + ' m', -8, d); }
  mark(10, 1.2, 0xe0403a, 24, BRAKE_LINE); label('FREIE', 32, BRAKE_LINE, 2);
  for (let d = 10; d <= 90; d += 10) { mark(10, .25, 0xffe066, 24, BRAKE_LINE + d); label(d + ' m', 32, BRAKE_LINE + d, 1); }
  /* skidpad */
  for (const [radius, color] of [[PAD.radii[0], 0x65e5dc], [PAD.radii[1], 0xffa94d]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius - .25, radius + .25, 128).rotateX(-Math.PI / 2), material(color));
    ring.position.set(ORIGIN.x + PAD.x, BASE + .015, ORIGIN.z + PAD.z); group.add(ring);
  }
  label('30 m / 50 m', PAD.x, PAD.z, 2.5);
  for (const s of STATIONS) if (!s.city) label(s.name.toUpperCase(), s.x - 8, s.z + 34, 1.1);          // ao lado, para não tapar a vista
  }
  /* arcos do circuito urbano (sem colisão) */
  const arches = SceneRuntime.city ? points.map((p, i) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(6, .22, 8, 32), new THREE.MeshBasicMaterial({ color: 0x65e5dc, transparent: true, opacity: .75 }));
    ring.position.set(p.x, baseGround(p.x, p.z) + 1.2, p.z);
    const from = points[(i + points.length - 1) % points.length];
    ring.rotation.y = i ? Math.atan2(p.x - from.x, p.z - from.z) : 0;
    ring.visible = false; scene.add(ring); return ring;
  }) : [];
  api.showCircuit = () => arches.forEach((ring, i) => {
    const city = api.station_?.city;
    ring.visible = !!city;
    ring.material.color.setHex(i === api.lap.next ? 0xffe066 : 0x65e5dc);
  });

  /* ---------- carro na pista ---------- */
  /* mesmo estado inicial sempre: posição da estação, parado, consertado, física recriada */
  api.restart = () => {
    const c = api.car, at = api.station_ && pose(api.station_.id, { roadC, blockC });
    if (!c || !at || !cars.includes(c)) return false;
    Object.assign(c, { x: at.x, z: at.z, h: at.h, speed: 0, steer: 0, physics: null });
    if (typeof repairVehicle === 'function') repairVehicle(c);
    ensureCarPhysics(c); renderCarPhysics(c);
    if (player.car === c) cam.a = at.h;
    api.lap = createLap(); api.showCircuit();
    if (typeof api.onRestart === 'function') api.onRestart();
    return true;
  };
  let request = 0;
  /* põe o jogador dentro do carro (carId) na estação */
  api.go = async (id, carId) => {
    const s = station(id) || STATIONS[0];
    const wanted = carId || api.car?.modelId || 'vw_gol';
    if (!!s.city !== SceneRuntime.city) {
      SceneRuntime.go(s.city ? 'city' : 'track', { track: s.id, car: wanted });
      return null;
    }
    const ticket = ++request, at = pose(s.id, { roadC, blockC });
    let type = null;
    try { type = await loadVehicleType(wanted); } catch (e) { console.warn('Pista de testes: veículo', wanted, e); if (typeof toast === 'function') toast('Veículo "' + wanted + '" não carregou', 3000); }
    if (ticket !== request) return null;
    const color = 0x2a6fdb;
    const old = api.car;
    if (old && cars.includes(old)) { if (player.car === old) player.car = null; removeCar(old); }
    const c = new Car(color, at.x, at.z, at.h, false, type ? () => makeVehicleMesh(type, color) : undefined);
    if (type) applyVehDims(c, type.man);
    c.parked = true; c.driverGone = true;
    api.car = c; api.station_ = s;
    Object.assign(player, { x: at.x, z: at.z, y: carGroundHeight(at.x, at.z), h: at.h, car: c, trans: null });
    player.mesh.visible = false; if (player.actor) player.actor.group.visible = false;
    hour = 13;
    api.restart();
    window.dispatchEvent(new Event('vehicle-test-station'));
    if (typeof toast === 'function') toast('PISTA DE TESTES — ' + s.name, 2600);
    return c;
  };
})(typeof window !== 'undefined' ? window : globalThis);
