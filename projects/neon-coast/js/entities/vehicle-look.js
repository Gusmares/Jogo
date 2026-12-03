/* NEON COAST — carroceria e pintura das definições de veículo: peças de carroceria (para-choque, capô, aerofólio),
   perolizado e adesivos/liveries. Tudo é feito em CÓPIAS das malhas; os arquivos do modelo não mudam.
   Usado por vehicle-models.js (montagem do tipo) e damage.js (a pintura continua depois de uma batida). */
'use strict';

/* ---------- peças de carroceria ---------- */
const VEH_BODY_FINISH = { black: { color: [20, 20, 22], look: [0.55, 0.2] }, carbon: { color: [38, 40, 46], look: [0.3, 0.55] } };

/* bloco inclinável (caixa) como triângulos soltos, já com as normais */
function vehicleSlab(width, height, depth, x, y, z, tilt) {
  const box = new THREE.BoxGeometry(width, height, depth);
  if (tilt) box.rotateX(tilt);
  box.translate(x, y, z);
  const out = box.toNonIndexed(); box.dispose();
  return out;
}
/* caixa em volta dos vértices das faixas (sem faixas: a carroceria toda) */
function vehicleRangeBox(position, ranges) {
  const box = new THREE.Box3(), v = new THREE.Vector3();
  const list = ranges.length ? ranges : [{ start: 0, count: position.count }];
  for (const r of list) for (let i = r.start; i < r.start + r.count; i++) box.expandByPoint(v.fromBufferAttribute(position, i));
  return box;
}
/* maior altura numa faixa de profundidade [z0, z1] perto do meio do carro (onde a peça se apoia) */
function vehicleTopAt(position, ranges, box, z0, z1) {
  let top = -Infinity;
  const half = (box.max.x - box.min.x) * 0.3, cx = (box.max.x + box.min.x) / 2;
  for (const r of ranges.length ? ranges : [{ start: 0, count: position.count }])
    for (let i = r.start; i < r.start + r.count; i++) {
      const z = position.getZ(i);
      if (z >= z0 && z <= z1 && Math.abs(position.getX(i) - cx) <= half) top = Math.max(top, position.getY(i));
    }
  return Number.isFinite(top) ? top : box.max.y;
}
/* desenho das peças acrescentadas: lista de geometrias em coordenadas do carro */
function vehicleAddShapes(kind, position, ranges) {
  const box = vehicleRangeBox(position, ranges), whole = vehicleRangeBox(position, []);
  const cx = (box.max.x + box.min.x) / 2, width = box.max.x - box.min.x, length = whole.max.z - whole.min.z;
  const low = ranges.length ? box.min.y : whole.min.y + 0.02;
  if (kind === 'splitter') {                       // lâmina que acompanha o contorno da frente: uma tábua por faixa de largura
    const slices = 11, span = width * (ranges.length ? 0.94 : 0.82), step = span / slices;
    const front = new Array(slices).fill(-Infinity), ceiling = low + (ranges.length ? (box.max.y - low) * 0.5 : 0.4);
    for (const r of ranges.length ? ranges : [{ start: 0, count: position.count }])
      for (let i = r.start; i < r.start + r.count; i++) {
        const s = Math.floor((position.getX(i) - cx + span / 2) / step);
        if (s >= 0 && s < slices && position.getY(i) <= ceiling) front[s] = Math.max(front[s], position.getZ(i));
      }
    for (let s = 0; s < slices; s++) if (!Number.isFinite(front[s])) front[s] = front[s - 1] ?? -Infinity;     // faixa sem vértice: igual à vizinha
    for (let s = slices - 1; s >= 0; s--) if (!Number.isFinite(front[s])) front[s] = front[s + 1] ?? box.max.z;
    return front.map((z, s) => vehicleSlab(step + 0.004, 0.032, 0.2, cx - span / 2 + step * (s + 0.5), low, z - 0.06));
  }
  if (kind === 'diffuser') {
    const z = (ranges.length ? box.min.z : whole.min.z) + 0.1, w = width * 0.74;
    return [vehicleSlab(w, 0.03, 0.34, cx, low + 0.02, z, -0.2), ...[-0.4, -0.13, 0.13, 0.4].map(s => vehicleSlab(0.03, 0.11, 0.32, cx + s * w, low - 0.02, z, -0.2))];
  }
  if (kind === 'scoop') {
    const depth = box.max.z - box.min.z, z = box.min.z + depth * 0.5;
    const top = ranges.length ? vehicleTopAt(position, ranges, box, z - depth * 0.3, z + depth * 0.3) : vehicleTopAt(position, [], whole, whole.max.z - length * 0.26, whole.max.z - length * 0.16);
    return [vehicleSlab(width * 0.3, 0.1, 0.46, cx, top + 0.02, ranges.length ? z : whole.max.z - length * 0.21, 0.06)];
  }
  const rear = ranges.length ? box.min.z : whole.min.z, depth = ranges.length ? box.max.z - box.min.z : length * 0.12;
  const base = ranges.length ? box : whole, z = rear + Math.min(0.2, depth * 0.5);
  const top = vehicleTopAt(position, ranges, base, rear, rear + Math.max(0.3, depth * 0.35));
  const w = width * (ranges.length ? 0.86 : 0.7);
  if (kind === 'ducktail') return [vehicleSlab(w, 0.04, 0.24, cx, top + 0.045, z, 0.32)];
  return [vehicleSlab(w, 0.045, 0.3, cx, top + 0.27, z - 0.02, 0.12),                         // asa alta: lâmina, pontas e dois pés
    ...[-1, 1].map(s => vehicleSlab(0.035, 0.15, 0.34, cx + s * w / 2, top + 0.26, z - 0.02)),
    ...[-1, 1].map(s => vehicleSlab(0.05, 0.3, 0.1, cx + s * w * 0.3, top + 0.12, z))];
}
/* nova geometria: classify(a, b, c, material) -> -1 tira o triângulo, null mantém, número = outro material; adds = peças */
function vehicleRebuild(source, classify, adds) {
  const lists = new Map(), index = source.index.array;
  const list = material => { let l = lists.get(material); if (!l) lists.set(material, l = []); return l; };
  for (const g of source.groups) for (let i = g.start; i + 2 < g.start + g.count; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2], to = classify(a, b, c, g.materialIndex);
    if (to !== -1) list(to === null ? g.materialIndex : to).push(a, b, c);
  }
  const count = source.attributes.position.count, extra = adds.reduce((s, e) => s + e.geometry.attributes.position.count, 0);
  const position = new Float32Array((count + extra) * 3), normal = new Float32Array((count + extra) * 3), uv = new Float32Array((count + extra) * 2);
  position.set(source.attributes.position.array); normal.set(source.attributes.normal.array); uv.set(source.attributes.uv.array);
  let at = count;
  for (const { geometry, material } of adds) {
    position.set(geometry.attributes.position.array, at * 3); normal.set(geometry.attributes.normal.array, at * 3);
    const l = list(material);
    for (let i = 0; i < geometry.attributes.position.count; i++) l.push(at + i);
    at += geometry.attributes.position.count;
  }
  const out = new THREE.BufferGeometry(), total = [...lists.values()].reduce((s, l) => s + l.length, 0), merged = new Uint32Array(total);
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  let start = 0;
  for (const [material, l] of lists) { merged.set(l, start); out.addGroup(start, l.length, material); start += l.length; }
  out.setIndex(new THREE.BufferAttribute(merged, 1));
  out.computeBoundingSphere();
  return out;
}
/* para a malha simplificada: marca de cada vértice = marca do vértice detalhado mais próximo */
function vehicleNearestMarks(detail, marks, low) {
  const cell = 0.15, grid = new Map(), p = detail.attributes.position, q = low.attributes.position, v = new THREE.Vector3();
  const region = new THREE.Box3();
  for (let i = 0; i < p.count; i++) if (marks[i]) region.expandByPoint(v.fromBufferAttribute(p, i));
  region.expandByScalar(0.3);
  const key = (x, y, z) => ((x + 512) * 1024 + y + 512) * 1024 + z + 512;
  for (let i = 0; i < p.count; i++) {
    if (!region.containsPoint(v.fromBufferAttribute(p, i))) continue;
    const k = key(Math.floor(v.x / cell), Math.floor(v.y / cell), Math.floor(v.z / cell));
    let l = grid.get(k); if (!l) grid.set(k, l = []);
    l.push(i);
  }
  const out = new Uint8Array(q.count), u = new THREE.Vector3();
  for (let i = 0; i < q.count; i++) {
    if (!region.containsPoint(u.fromBufferAttribute(q, i))) continue;
    const cx = Math.floor(u.x / cell), cy = Math.floor(u.y / cell), cz = Math.floor(u.z / cell);
    let nearest = Infinity;
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (let z = cz - 1; z <= cz + 1; z++)
      for (const j of grid.get(key(x, y, z)) || []) {
        const d = u.distanceToSquared(v.fromBufferAttribute(p, j));
        if (d < nearest) { nearest = d; out[i] = marks[j]; }
      }
  }
  return out;
}
/* man.bodyParts (vehicle-defs.js) -> troca geo.body/bodyLod/bodyMid e acrescenta materiais em mats e man.materials */
function applyVehicleBodyParts(man, geo, mats) {
  const detail = geo.body, count = detail.attributes.position.count, marks = new Uint8Array(count);
  const materials = [...man.materials], finishes = [null], adds = [];
  const material = (entry, look) => {
    materials.push(entry);
    mats.push(new THREE.MeshStandardMaterial({ color: new THREE.Color(...entry.color.map(c => c / 255)), roughness: look[0], metalness: look[1] }));
    return materials.length - 1;
  };
  for (const part of man.bodyParts) {
    const ranges = part.ranges.filter(r => r.mesh === 'body' && r.verts === man.meshes.body.verts && r.start + r.count <= count);
    if (part.ranges.length && !ranges.length) continue;                       // modelo reconvertido: peça ignorada
    const { hide, finish, add, color } = part.body;
    let mark = hide ? 1 : 0;
    if (finish && VEH_BODY_FINISH[finish]) {
      const f = VEH_BODY_FINISH[finish];
      finishes.push(material({ tex: null, color: f.color, opacity: 1, glass: false, paint: false }, f.look));
      mark = finishes.length;                                                  // 2, 3, ...
    }
    if (mark) for (const r of ranges) marks.fill(mark, r.start, r.start + r.count);
    if (add) {
      const paint = color === undefined || color === 'paint';
      const index = material({ tex: null, color: paint ? [255, 255, 255] : [0, 2, 4].map(i => parseInt(color.slice(1 + i, 3 + i), 16)), opacity: 1, glass: false, paint },
        paint ? [0.55, 0.25] : [0.5, 0.35]);
      for (const geometry of vehicleAddShapes(add, detail.attributes.position, ranges)) adds.push({ geometry, material: index });
    }
  }
  const classify = vertex => (a, b, c, source) => {
    const m = vertex[a] === vertex[b] || vertex[a] === vertex[c] ? vertex[a] : vertex[b] === vertex[c] ? vertex[b] : 0;
    if (!m) return null;
    if (m === 1) return -1;
    return materials[source].paint ? finishes[m - 1] : null;                  // repinta só o que é pintado (faróis, grade e placa ficam)
  };
  for (const name of ['bodyLod', 'bodyMid']) if (geo[name]) geo[name] = vehicleRebuild(geo[name], classify(vehicleNearestMarks(detail, marks, geo[name])), adds);
  geo.body = vehicleRebuild(detail, classify(marks), adds);
  for (const { geometry } of adds) geometry.dispose();
  return { ...man, materials };
}

/* ---------- perolizado e adesivos: ajustes no shader da pintura ---------- */
const VEH_LIVERY = { stripes: 1, side: 2, roof: 3, skirt: 4, image: 5 };
function vehiclePaintPatch(shader, fx) {
  const u = shader.uniforms;
  u.uFxPearl = { value: fx.pearl || new THREE.Color(0, 0, 0) };
  u.uFxColor = { value: fx.color || new THREE.Color(1, 1, 1) };
  u.uFxBox = { value: new THREE.Vector4(...fx.box) };                         // z mínimo, comprimento, y mínimo, altura
  u.uFxMap = { value: fx.map || null };
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFxP; varying vec3 vFxN;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n vFxP = position; vFxN = normal;');
  const h = 'float fxH = (vFxP.y - uFxBox.z) / uFxBox.w;';
  const code = {
    1: 'float fxX = abs(vFxP.x); if (fxX > 0.07 && fxX < 0.27) diffuseColor.rgb = uFxColor;',
    2: h + ' if (abs(vFxN.x) > 0.5 && fxH > 0.36 && fxH < 0.44) diffuseColor.rgb = uFxColor;',
    3: h + ' if (fxH > 0.79) diffuseColor.rgb = uFxColor;',
    4: h + ' if (fxH < 0.38) diffuseColor.rgb = uFxColor;',
    5: h + ` if (abs(vFxN.x) > 0.45) { float fxU = (vFxP.z - uFxBox.x) / uFxBox.y; if (vFxP.x > 0.0) fxU = 1.0 - fxU;
      vec4 fxT = texture2D(uFxMap, vec2(fxU, fxH)); diffuseColor.rgb = mix(diffuseColor.rgb, fxT.rgb, fxT.a); }`
  }[fx.mode] || '';
  let fragment = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vFxP; varying vec3 vFxN; uniform vec3 uFxPearl; uniform vec3 uFxColor; uniform vec4 uFxBox; uniform sampler2D uFxMap;')
    .replace('#include <map_fragment>', '#include <map_fragment>\n { ' + code + ' }');
  if (fx.pearl) fragment = fragment.replace('#include <tonemapping_fragment>',
    ` { float fxF = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 1.4);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uFxPearl * (0.3 + dot(gl_FragColor.rgb, vec3(0.4))), fxF * 0.8) + uFxPearl * 0.07; }
    #include <tonemapping_fragment>`);
  shader.fragmentShader = fragment;
}
const vehicleFxKey = fx => 'vfx' + fx.mode + (fx.pearl ? 'p' : '');
function setVehiclePaintFx(material, fx) {
  material.vehFx = fx;
  material.onBeforeCompile = shader => vehiclePaintPatch(shader, fx);
  material.customProgramCacheKey = () => vehicleFxKey(fx);
}
/* cópia de material de pintura: Material.clone() não leva os ajustes de shader */
function cloneVehicleMaterial(material) {
  const copy = material.clone();
  if (material.vehFx) setVehiclePaintFx(copy, material.vehFx);
  return copy;
}
/* aplica aos materiais de pintura do TIPO; texture(url) é o carregador com cache de vehicle-models.js */
function applyVehiclePaintFx(man, geo, mats, texture) {
  const { paint, livery } = man.appearance || {};
  const pearl = paint?.finish === 'pearl' ? new THREE.Color(paint.pearl || '#9fd8ff') : null;
  let mode = VEH_LIVERY[livery?.style] || 0;
  if (mode === 5 && !livery.image) mode = 0;
  if (!pearl && !mode) return;
  geo.body.computeBoundingBox();
  const box = geo.body.boundingBox, map = mode === 5 ? texture('data/vehicle-textures/' + livery.image) : null;
  const color = new THREE.Color(livery?.color || '#f2f2f2');
  man.materials.forEach((material, i) => {
    if (!material.paint || mats[i].userData.glass) return;
    setVehiclePaintFx(mats[i], { mode, color, map, pearl: material.paint2 ? null : pearl,
      box: [box.min.z, box.max.z - box.min.z, box.min.y, box.max.y - box.min.y] });
  });
}
