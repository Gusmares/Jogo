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
  if (material.userData && material.userData.carWet) vehicleWetAttach(copy, material.userData.carWet);   // chuva nos veículos (abaixo): depois do ajuste de pintura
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

/* ---------- CHUVA NOS VEÍCULOS (item 12 do G4, parte B) ----------
   Gotas e molhado na lataria e nos vidros por UNIFORMES + onBeforeCompile nos materiais que o veículo JÁ tem (o do tipo, que todos os carros do tipo compartilham, e as cópias
   de pintura/dano): nenhum material novo por carro. Como o material é compartilhado, o estado de molhado é UM só (carWetU.wet: sobe com a chuva na câmera, evapora em alguns minutos);
   o que é por carro/por pixel vem da posição: a cobertura (Rain, textura de janela rainMapAt: o carro numa garagem/sob telhado não leva gota nova) e as coordenadas no espaço do carro
   (as gotas ficam presas na peça, não no mundo). Máscara: gotas-mascara.png (a mesma do chão, solo-pbr.js gotasCarregar).
   • vidro: gotas estáticas que CRESCEM com o molhado (limiar da máscara borrada), camada esticada que ESCORRE (gravidade, vento do carro andando no carro do jogador, vento do Env), normais
     das gotas pelas derivadas da máscara (brilho do sol/céu), vidro um pouco menos transparente nas gotas; o vento relativo do carro rápido varre as gotas do pára-brisa do carro do jogador.
     Não há limpador de pára-brisa nos modelos: nenhuma animação de limpador foi criada.
   • lataria: película (rugosidade ~0,2, leve escurecimento, brilho de borda do céu) e contas pequenas; peças que não são pintura (borracha, plástico) recebem 45%.
   • LOD: o efeito some com a distância à câmera (16 a 44 m, `length(vViewPosition)`), então carros longe/LOD baixo ficam como sempre; de dentro do carro as gotas aparecem nos vidros.
   ?nocarwet=1 (ou ?norain2=1) desliga tudo: nenhum uniforme, shader ou chave de cache novos. */
const CAR_WET_ON = typeof RAIN2_ON !== 'undefined' && RAIN2_ON && typeof rainParsGLSL !== 'undefined' && typeof rainUniforms === 'function' && typeof gotasCarregar === 'function' && !/[?&]nocarwet=1/.test(location.search);
const carWetU = CAR_WET_ON ? { wet: { value: 0 }, time: { value: 0 }, speed: { value: 0 }, player: { value: new THREE.Vector3(1e6, 0, 1e6) }, wind: { value: new THREE.Vector3() } } : null;
const carWetState = { wet: 0, t: -1, last: 0, drops: 0 };
if (CAR_WET_ON) gotasCarregar();
/* uma vez por quadro (sky.js, depois de atualizar o relógio e a intensidade da chuva): sobe com a chuva, evapora conforme sol/vento/umidade (Rain.evapRate) */
function vehicleWetFrame(tempo, chuva) {
  if (!carWetU) return;
  const S = carWetState, U = carWetU, dt = S.t < 0 || tempo < S.t ? 0 : Math.min(0.25, tempo - S.t); S.t = tempo;
  const target = Math.min(1, Math.max(0, (chuva - 0.04) * 1.7));
  if (target > S.wet) S.wet += (target - S.wet) * (1 - Math.exp(-dt / 8));
  else S.wet = Math.max(0, S.wet - dt * Math.min(1.5, Math.max(0.25, Rain.evapRate())) / 150);   // ~2,5 min com sol e vento, ~10 min de noite/ar úmido
  U.wet.value = window.__cwForce !== undefined ? window.__cwForce : S.wet; U.time.value = tempo;
  const car = typeof player !== 'undefined' && player.car;
  if (car) { U.speed.value = Math.abs(car.speed || 0); U.player.value.set(car.x, car.y || 0, car.z); } else { U.speed.value = 0; U.player.value.set(1e6, 0, 1e6); }
  if (typeof Env !== 'undefined' && typeof camera !== 'undefined') { const w = Env.wind(camera.position.x, camera.position.z, Env.t); U.wind.value.set(w.x, 0, w.z); }
}
const CW_PERTURB = `
  vec3 cwPerturb(vec3 sp, vec3 sn, vec2 dH){
    vec3 sx = dFdx(sp), sy = dFdy(sp), r1 = cross(sy, sn), r2 = cross(sn, sx);
    float det = dot(sx, r1); det *= (float(gl_FrontFacing) * 2.0 - 1.0);
    vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
    return normalize(abs(det) * sn - grad);
  }
`;
function vehicleWetBody(kind) {
  const glass = kind === 'glass', K = kind === 'paint' ? '1.0' : glass ? '1.0' : '.45';
  const scale = glass ? '1.0' : '3.5', thrHi = glass ? '.80' : '.90', thrLo = glass ? '.46' : '.60';
  return `
    if (uCwWet > .004) {
      float cwNear = 1.0 - smoothstep(16.0, 44.0, length(vViewPosition));
      vec4 cwR = rainMapAt(vCwP, rainFar);
      float cwW = uCwWet * mix(.4, 1.0, cwR.w) * cwNear;
      vec3 cwN = normalize(vCwN), cwAn = abs(cwN);
      vec2 cwUv, cwG, cwAir, cwWd; float cwSteep = 1.0;
      if (cwAn.y > cwAn.x && cwAn.y > cwAn.z) { cwUv = vCwO.xz; cwWd = vCwF.xz; float l = length(cwN.xz); cwG = cwN.xz / (l + 1e-4); cwSteep = smoothstep(.04, .4, l); cwAir = vec2(0.0, -1.0); }
      else if (cwAn.x > cwAn.z) { cwUv = vec2(vCwO.z, vCwO.y); cwWd = vec2(vCwF.z, vCwF.y); cwG = vec2(0.0, -1.0); cwAir = vec2(-1.0, 0.0); }
      else { cwUv = vCwO.xy; cwWd = vCwF.xy; cwG = vec2(0.0, -1.0); cwAir = vec2(0.0, cwN.z > 0.0 ? 1.0 : 0.0); }
      float cwVert = 1.0 - smoothstep(.3, .85, cwAn.y);
      float cwSp = uCwSpeed * (1.0 - smoothstep(3.1, 3.9, distance(vCwP, uCwPlayer)));   // pedaço do carro do jogador: o vento relativo só vale nele
      float cwFall = (.016 + .06 * cwW * (${glass ? '1.0' : 'cwVert'})) * cwSteep;
      vec2 cwFlow = cwG * cwFall + cwAir * cwSp * .012 + cwWd * .004;
      float cwDrop = 0.0, cwH = 0.0;
      if (wetDropsReady > .5) {
        float gr = smoothstep(.04, .95, cwW);
        float m1 = texture2D(wetDrops, cwUv * ${scale} + vec2(.31, .77), .8).r;
        float d1 = smoothstep(mix(${thrHi}, ${thrLo}, gr), mix(${thrHi}, ${thrLo}, gr) + ${glass ? '.32' : '.2'}, m1);
        d1 *= smoothstep(.2, .55, texture2D(wetDrops, cwUv * .29 + vec2(.5, .2), 3.5).r + ${glass ? '.2' : '.0'} * gr);   // aglomerados: nem todo o vidro/lataria tem gota
        ${glass ? `d1 *= 1.0 - .7 * smoothstep(14.0, 36.0, cwSp);                       // vento do carro rápido varre as gotas paradas do vidro
        vec2 fd = cwFlow / (length(cwFlow) + 1e-5), pp = vec2(-fd.y, fd.x), cc = vec2(dot(cwUv, pp), dot(cwUv, fd));
        vec2 uvT = vec2(cc.x * 1.0 * 1.3, (cc.y - uCwTime * length(cwFlow)) * 1.0 * .6) + vec2(13.7, 4.2);
        float m2 = texture2D(wetDrops, uvT, 1.2).r;
        float trail = smoothstep(.78, .98, m2) * smoothstep(.3, .85, cwW) * smoothstep(.2, .5, texture2D(wetDrops, cwUv * .23 + vec2(.1, .6), 3.5).r + .2 * gr);
        cwDrop = clamp(max(d1, trail * .9), 0.0, 1.0); cwH = d1 * .8 + trail * .5;` :
        `${kind === 'paint' ? 'd1 *= mix(1.0, .55, cwVert); cwDrop = d1; cwH = d1;' : 'cwDrop = 0.0; cwH = 0.0;   // borracha/plástico: só a película, sem contas'}`}
        normal = cwPerturb(-vViewPosition, normal, vec2(dFdx(cwH), dFdy(cwH)) * ${glass ? '.008' : '.02'});
      }
      vec3 cwSky = rainSky;
      #ifdef FD_LINEAR
        cwSky = fdUnDisp(cwSky);
      #endif
      float cwNv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), cwF = .02 + .98 * pow(1.0 - cwNv, 5.0), cwFilm = clamp(cwW, 0.0, 1.0) * ${K};
      ${glass ? `diffuseColor.a = min(1.0, diffuseColor.a + .06 * cwFilm);
      roughnessFactor = mix(roughnessFactor, .05, cwFilm * .7);
      diffuseColor.a = mix(diffuseColor.a, .62, cwDrop * clamp(cwW * 1.4, 0.0, 1.0));
      diffuseColor.rgb *= 1.0 - cwDrop * .35;
      roughnessFactor = mix(roughnessFactor, .02, cwDrop);
      totalEmissiveRadiance += cwSky * (.3 + cwF) * cwDrop * .45;` :
      `diffuseColor.rgb *= 1.0 - cwFilm * .12;
      roughnessFactor = mix(roughnessFactor, min(roughnessFactor, .2), cwFilm * .85);
      roughnessFactor = mix(roughnessFactor, .03, cwDrop * cwFilm);
      diffuseColor.rgb *= 1.0 - cwDrop * cwFilm * .1;
      totalEmissiveRadiance += cwSky * ((.25 + 1.1 * cwF) * cwDrop * .4 + min(cwF, .55) * .22) * cwFilm;`}
    }
  `;
}
function vehicleWetShader(shader, kind) {
  const U = carWetU, u = shader.uniforms;
  rainUniforms(shader);
  u.uCwWet = U.wet; u.uCwTime = U.time; u.uCwSpeed = U.speed; u.uCwPlayer = U.player; u.uCwWind = U.wind; u.wetDrops = mascaraGotas; u.wetDropsReady = gotasImportadas;
  shader.vertexShader = 'uniform vec3 uCwWind; varying vec3 vCwP, vCwO, vCwN, vCwF;\n' + shader.vertexShader.replace('#include <worldpos_vertex>',
    `#include <worldpos_vertex>
    float cwSc = length(modelMatrix[0].xyz);                                       // escala do modelo (cada carro tem a sua): as gotas ficam em metros
    vCwP = (modelMatrix * vec4(transformed, 1.0)).xyz; vCwO = position * cwSc; vCwN = objectNormal;
    vCwF = vec3(dot(modelMatrix[0].xyz, uCwWind), dot(modelMatrix[1].xyz, uCwWind), dot(modelMatrix[2].xyz, uCwWind)) / cwSc;`);
  shader.fragmentShader = 'uniform float uCwWet, uCwTime, uCwSpeed, wetDropsReady; uniform vec3 uCwPlayer; uniform sampler2D wetDrops; varying vec3 vCwP, vCwO, vCwN, vCwF;\n'
    + rainParsGLSL + CW_PERTURB + shader.fragmentShader.replace('#include <lights_physical_fragment>', vehicleWetBody(kind) + '\n#include <lights_physical_fragment>');
}
/* embrulha o onBeforeCompile (e a chave de cache) que o material JÁ tem: a função dele roda primeiro, intacta; a chave ganha "|cw<tipo>" para não dividir programa com materiais sem o efeito.
   Chamar DEPOIS de qualquer setVehiclePaintFx/patchMat (que trocam o onBeforeCompile). Cópias (Material.clone) não levam o embrulho: quem clona chama de novo (userData.carWet guarda o tipo). */
function vehicleWetAttach(mat, kind) {
  if (!carWetU || !kind || !mat || mat._cwKind === kind || !mat.isMeshStandardMaterial) return;
  mat._cwKind = kind; mat.userData.carWet = kind;
  const desc = Object.getOwnPropertyDescriptor(THREE.Material.prototype, 'onBeforeCompile'), hooked = !!(desc && desc.get);     // post.js (fog por pixel) troca onBeforeCompile por um acessor
  const prev = hooked ? (mat._fdUser || null) : mat.onBeforeCompile;
  const ownKey = Object.prototype.hasOwnProperty.call(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey : null;
  const defKey = hooked ? (prev ? prev.toString() + '|fd' : 'fd') : (prev ? prev.toString() : '');
  mat.onBeforeCompile = function (shader, renderer) { if (prev) prev.call(this, shader, renderer); vehicleWetShader(shader, kind); };
  mat.customProgramCacheKey = function () { return (ownKey ? ownKey.call(this) : defKey) + '|cw' + kind; };
  mat.needsUpdate = true;
}
/* tipo do efeito por material do manifesto: vidro, pintura, outros (borracha/plástico); farol, placa e recorte (grade) ficam de fora */
function vehicleWetKind(info, mat) {
  if (mat.userData.glass) return 'glass';
  if (!info || info.lamp || info.plate || info.alpha || mat.alphaTest > 0) return null;
  if (mat.transparent && mat.opacity < 0.8 && !info.paint) return 'glass';   // vidro que o manifesto não marcou (ex.: Sultan: opacidade 0,49 sem flag glass)
  if (info.paint) return 'paint';
  return VEH_INTERIOR_TEX.test(info.tex || info.missingTex || mat.name || '') ? null : 'other';   // interior (painel, bancos) não molha
}
function vehicleWetAttachAll(man, mats) {
  if (!carWetU) return;
  mats.forEach((mat, i) => vehicleWetAttach(mat, vehicleWetKind(man.materials[i], mat)));
}
