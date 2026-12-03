// NEON ENGINE — importação de veículos (GLB/glTF e DFF) para o formato do jogo (assets/models/<id>/: *.bin + model.json)
// e Smart Vehicle Setup: sugere orientação, escala, rodas e porta por nome e posição, com a confiança de cada palpite.
//
// Comandos (a interface, a CLI e a API passam por aqui; a gravação é um passo no histórico do Vehicle Core):
//   vehicle.import-analyze { file, txd?, id?, kind?, up?, forward?, scale?, roles?, reimport?: id, preview? }
//   vehicle.import         { file, txd?, id, displayName?, kind?, up?, forward?, scale?, roles?, drive?, dryRun? }
//   vehicle.reimport       { id, file?, txd?, up?, forward?, scale?, roles?, expectedRevision?, dryRun? }
//   vehicle.import-discard {}                       apaga as prévias
//   vehicle.import-batch { files: [ "arquivo" | { file, txd?, id?, displayName?, kind? } ], taken?: [ids], dryRun? }
//        vários arquivos como rascunhos (um passo no histórico por veículo); o erro de um não para os outros
// O arquivo de origem só é lido. assets/models/<id>/import.json guarda origem, hash, ajustes escolhidos e o mapa de peças
// (fica fora do git e do executável). Papéis: body | door | wheel-lf|rf|lb|rb|lm|rm | wheel-front|rear (moto) | hide.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createVehicleCore, VehicleError } = require('./vehicle-core');
const { loadGltf } = require('./vehicle-gltf');

const ID = /^[a-z0-9][a-z0-9_]{0,63}$/;
const AXES = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
const CAR_SLOTS = ['lf', 'rf', 'lb', 'rb', 'lm', 'rm'], BIKE_SLOTS = ['front', 'rear'];
const ROLES = ['body', 'door', 'hide', ...[...CAR_SLOTS, ...BIKE_SLOTS].map(s => 'wheel-' + s)];
const fail = (message, code = 'invalid') => { throw new VehicleError(code, message); };
const r3 = v => Math.round(v * 1000) / 1000;
const sha = (data, kind = 'sha256') => crypto.createHash(kind).update(data).digest('hex');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mean = list => list.reduce((s, v) => s + v, 0) / list.length;

function bounds(list) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const part of list) for (let i = 0; i < part.pos.length; i++) {
    const k = i % 3, v = part.pos[i];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  return { min, max, center: min.map((v, k) => (v + max[k]) / 2), size: min.map((v, k) => max[k] - v) };
}
/* assinatura da geometria, independente do nome e da ordem dos vértices: reconhece peça renomeada */
function geometryHash(pos) {
  const points = [];
  for (let i = 0; i < pos.length; i += 3) points.push(Math.round(pos[i] * 1000) + ',' + Math.round(pos[i + 1] * 1000) + ',' + Math.round(pos[i + 2] * 1000));
  return sha(points.sort().join(';'), 'sha1').slice(0, 16);
}

/* ---------- origem ---------- */
function checkFile(file, extensions, what) {
  if (typeof file !== 'string' || !file) fail('Escolha o arquivo ' + what + '.');
  const full = path.resolve(file);
  if (!extensions.includes(path.extname(full).toLowerCase())) fail('Formato não suportado em "' + path.basename(full) + '": use ' + extensions.join(', ') + '.');
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) fail('Arquivo não encontrado: ' + full);
  return full;
}
function keyed(parts) {
  const used = new Map();
  for (const part of parts) {
    const n = (used.get(part.name) || 0) + 1;
    used.set(part.name, n);
    part.key = n > 1 ? part.name + '#' + n : part.name;
    part.hash = geometryHash(part.pos);
    part.n = part.pos.length / 3;
  }
  return parts;
}
function readSource(args) {
  const file = checkFile(args.file, ['.glb', '.gltf', '.dff'], '.glb, .gltf ou .dff');
  if (path.extname(file).toLowerCase() === '.dff') {
    const { convertVehicle } = require('./convert-dff');
    let txd = args.txd || null;
    if (!txd) { const side = file.replace(/\.dff$/i, '.txd'); if (fs.existsSync(side)) txd = side; }
    if (txd) txd = checkFile(txd, ['.txd'], '.txd');
    let list;
    try { list = convertVehicle({ id: 'analise', dff: file, kind: args.kind || 'car', partsOnly: true, nodesOnly: true }); }
    catch (e) { fail('Não foi possível ler o DFF: ' + e.message); }
    const parts = keyed(list.map(p => ({ name: p.name, ancestors: p.parent ? [p.parent] : [], pos: p.pos, tris: p.tris, autoRole: p.role })));
    const hash = sha(Buffer.concat([fs.readFileSync(file), txd ? fs.readFileSync(txd) : Buffer.alloc(0)]));
    return { format: 'dff', file, txd, parts, hash, warnings: txd ? [] : ['Sem TXD: o veículo fica sem as texturas próprias.'] };
  }
  let loaded;
  try { loaded = loadGltf(file); }
  catch (e) { fail('Não foi possível ler o arquivo: ' + e.message); }
  const parts = keyed(loaded.parts);
  parts.forEach(p => { p.tris = p.matIdx.length; });
  return { format: 'gltf', file, txd: null, parts, materials: loaded.materials, hash: loaded.hash, warnings: loaded.warnings };
}

/* ---------- nomes ---------- */
const tokens = names => names.join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(Boolean);
const some = (list, pattern) => list.some(t => pattern.test(t));
const isWheelName = t => some(t, /^((wheel|roda|pneu)[a-z]*|tyres?|tires?|rims?|aros?)$/) && !some(t, /steer|volante|spare|estepe|arch|well|caixa|paralama|fender|cover/);
const isDoorName = t => some(t, /^(doors?|porta|portas)([a-z]{2})?$/);
const isHidden = t => some(t, /^(lod|vlo|dam|damaged|collision|col|shadow|sombra|ucx|ubx)$/);
const says = {
  front: t => some(t, /^(front|frente|dianteira|dianteiro|diant|wheelf[lr]?)$|^(wheel|roda|door|porta)?(fl|fr|lf|rf)$/),
  rear: t => some(t, /^(rear|back|traseira|traseiro|tras|wheelr[lr]?)$|^(wheel|roda|door|porta)?(rl|rr|lr|lb|rb|bl|br)$/),
  left: t => some(t, /^(left|esquerda|esquerdo|esq|l)$|^(wheel|roda|door|porta)?(fl|lf|rl|lr|lb|bl)$/),
  right: t => some(t, /^(right|direita|direito|dir|r)$|^(wheel|roda|door|porta)?(fr|rf|rr|rb|br)$/),
  driver: t => some(t, /^(driver|motorista)$/)
};
const nameTokens = part => tokens([...part.ancestors, part.name]);

/* junta pneu, aro, disco etc. da mesma roda (centros próximos) */
function clusters(list) {
  const out = [];
  for (const part of list) {
    const b = bounds([part]), r = [...b.size].sort((x, y) => y - x)[0] / 2;
    const near = out.find(c => Math.hypot(...c.center.map((v, k) => v - b.center[k])) < .6 * Math.max(c.r, r));
    if (!near) { out.push({ parts: [part], center: b.center, r }); continue; }
    near.parts.push(part);
    const all = bounds(near.parts);
    near.center = all.center;
    near.r = [...all.size].sort((x, y) => y - x)[0] / 2;
  }
  return out;
}

/* ---------- orientação, escala e tipo (arquivo glTF) ---------- */
function suggestSetup(parts) {
  const guess = (value, confidence, reason) => ({ value, confidence, reason });
  const wheelParts = parts.filter(p => isWheelName(nameTokens(p))), wheels = clusters(wheelParts);
  const others = parts.filter(p => !wheelParts.includes(p));
  const body = bounds(others.length ? others : parts), all = bounds(parts);
  const wheelMean = k => mean(wheels.map(w => w.center[k]));
  const spread = k => Math.max(...wheels.map(w => w.center[k])) - Math.min(...wheels.map(w => w.center[k]));
  const letter = k => 'xyz'[k], signed = (k, v) => (v < 0 ? '-' : '+') + letter(k);
  let upAxis = 1, forwardAxis = all.size[0] > all.size[2] ? 0 : 2, up, forward;
  if (wheels.length >= 3) {
    upAxis = [0, 1, 2].sort((a, b) => spread(a) - spread(b))[0];
    forwardAxis = [0, 1, 2].filter(k => k !== upAxis).sort((a, b) => spread(b) - spread(a))[0];
    up = guess(signed(upAxis, body.center[upAxis] - wheelMean(upAxis)), 'alta', 'plano das rodas e carroceria acima delas');
  } else if (wheels.length === 2) {
    forwardAxis = [0, 1, 2].sort((a, b) => spread(b) - spread(a))[0];
    upAxis = [0, 1, 2].filter(k => k !== forwardAxis).sort((a, b) => Math.abs(body.center[b] - wheelMean(b)) - Math.abs(body.center[a] - wheelMean(a)))[0];
    up = guess(signed(upAxis, body.center[upAxis] - wheelMean(upAxis)), 'média', 'carroceria acima das duas rodas');
  } else {
    if (forwardAxis === upAxis) forwardAxis = 2;
    up = guess('+y', 'baixa', 'padrão do glTF (rodas não identificadas pelo nome)');
  }
  const along = list => mean(list.map(p => bounds([p]).center[forwardAxis]));
  const front = parts.filter(p => { const t = nameTokens(p); return (isWheelName(t) || isDoorName(t)) && says.front(t); });
  const rear = parts.filter(p => { const t = nameTokens(p); return (isWheelName(t) || isDoorName(t)) && says.rear(t); });
  if (front.length && rear.length && Math.abs(along(front) - along(rear)) > 1e-6) forward = guess(signed(forwardAxis, along(front) - along(rear)), 'alta', 'nomes dianteiro/traseiro das peças');
  else forward = guess(signed(forwardAxis, 1), 'baixa', 'maior comprimento; confira na prévia qual lado é a frente');

  const length = all.size[forwardAxis];
  let scale;
  const fits = k => length * k >= 1.2 && length * k <= 20;
  if (fits(1)) scale = guess(1, 'alta', 'comprimento de ' + r3(length) + ' m');
  else {
    const found = [[.01, 'centímetros'], [.001, 'milímetros'], [.0254, 'polegadas'], [.1, 'decímetros']].find(([k]) => fits(k));
    scale = found ? guess(found[0], 'média', 'parece estar em ' + found[1]) : guess(+(4.5 / length).toPrecision(4), 'baixa', 'ajustado para 4,5 m de comprimento');
  }
  const kind = wheels.length === 2 ? guess('bike', 'média', 'duas rodas') : length * scale.value > 8 ? guess('bus', 'média', 'mais de 8 m')
    : guess('car', wheels.length >= 4 ? 'alta' : 'baixa', wheels.length >= 4 ? wheels.length + ' rodas' : 'tipo padrão');
  return { up, forward, scale, kind };
}

/* gira (+Z frente, +Y cima, +X esquerda) e escala; não altera as peças originais */
function orient(parts, up, forward, scale) {
  const u = AXES[up], f = AXES[forward];
  if (!u || !f || dot(u, f) !== 0) fail('Os eixos "para cima" e "frente" precisam ser diferentes (+x, -x, +y, -y, +z, -z).');
  if (!(scale > 0 && scale < 1e5)) fail('Escala inválida.');
  const left = cross(u, f), turn = (src, k, out) => {
    for (let i = 0; i < src.length; i += 3) {
      const p = [src[i], src[i + 1], src[i + 2]];
      out[i] = dot(p, left) * k; out[i + 1] = dot(p, u) * k; out[i + 2] = dot(p, f) * k;
    }
    return out;
  };
  return parts.map(part => ({ ...part, pos: turn(part.pos, scale, new Float64Array(part.pos.length)), nrm: turn(part.nrm, 1, new Float64Array(part.nrm.length)),
    pivot: turn(part.pivot, scale, [0, 0, 0]) }));
}

/* ---------- papéis das peças (já orientadas) ---------- */
function suggestRoles(parts, kind) {
  const out = new Map(), set = (part, role, confidence, reason) => out.set(part.key, { role, confidence, reason });
  const names = new Map(parts.map(p => [p, nameTokens(p)]));
  for (const p of parts) if (isHidden(names.get(p))) set(p, 'hide', 'alta', 'nome de nível simplificado, dano ou colisão');
  const left = parts.filter(p => !out.has(p.key)), all = bounds(left.length ? left : parts);
  let candidates = left.filter(p => isWheelName(names.get(p))), byShape = false;
  if (!candidates.length) {                                             // sem nomes: discos baixos (altura = comprimento, finos em X)
    byShape = true;
    candidates = left.filter(p => {
      const b = bounds([p]), [x, y, z] = b.size;
      return y > .2 && y < 2.4 && Math.abs(y - z) < .15 * y && x < .8 * y && b.min[1] < all.min[1] + .1 * all.size[1];
    });
  }
  const wheels = clusters(candidates);
  const middle = wheels.length ? mean(wheels.map(w => w.center[0])) : all.center[0];
  const slots = new Map();
  if (kind === 'bike') {
    const sorted = [...wheels].sort((a, b) => b.center[2] - a.center[2]);
    if (sorted.length >= 2) { slots.set(sorted[0], 'front'); slots.set(sorted[sorted.length - 1], 'rear'); }
  } else {
    const axles = [];
    for (const w of [...wheels].sort((a, b) => b.center[2] - a.center[2])) {
      const last = axles[axles.length - 1];
      if (last && Math.abs(last[0].center[2] - w.center[2]) < w.r) last.push(w); else axles.push([w]);
    }
    axles.forEach((axle, i) => {
      const code = i === 0 ? 'f' : i === axles.length - 1 ? 'b' : i === 1 ? 'm' : null;
      if (code) for (const w of axle) slots.set(w, (w.center[0] > middle ? 'l' : 'r') + code);
    });
  }
  for (const wheel of wheels) {
    const slot = slots.get(wheel);
    for (const part of wheel.parts) {
      if (!slot) { set(part, 'body', 'baixa', 'parece roda, mas não coube em nenhum eixo'); continue; }
      const t = names.get(part), front = slot === 'front' || slot[1] === 'f', side = kind === 'bike' ? null : slot[0] === 'l' ? 'left' : 'right';
      const wrong = (front && says.rear(t)) || (!front && says.front(t)) || (side === 'left' && says.right(t)) || (side === 'right' && says.left(t));
      const named = (says.front(t) || says.rear(t)) && (!side || says.left(t) || says.right(t));
      if (byShape) set(part, 'wheel-' + slot, 'baixa', 'formato de disco baixo (sem nome de roda)');
      else set(part, 'wheel-' + slot, wrong ? 'baixa' : named ? 'alta' : 'média', wrong ? 'o nome contradiz a posição' : named ? 'nome e posição' : 'nome de roda; eixo e lado pela posição');
    }
  }
  if (kind !== 'bike') {
    const doors = left.filter(p => !out.has(p.key) && isDoorName(names.get(p)) && !says.rear(names.get(p)) && !says.right(names.get(p)));
    const onLeft = doors.filter(p => bounds([p]).center[0] > middle).sort((a, b) => bounds([b]).center[2] - bounds([a]).center[2]);
    const named = onLeft.find(p => { const t = names.get(p); return says.driver(t) || (says.front(t) && says.left(t)); });
    const door = named || onLeft[0];
    if (door) {
      set(door, 'door', named ? 'alta' : 'média', named ? 'nome da porta do motorista' : 'porta mais à frente do lado esquerdo');
      for (const p of left) if (!out.has(p.key) && p.ancestors.includes(door.name)) set(p, 'door', 'média', 'filha da porta');
    }
  }
  for (const p of parts) if (!out.has(p.key)) set(p, 'body', 'alta', 'carroceria');
  return out;
}

/* ---------- reimportação: casa as peças novas com as antigas ---------- */
function matchNodes(before, parts) {
  const free = new Set(before), found = new Map();
  const pass = (how, test) => {
    for (const part of parts) {
      if (found.has(part.key)) continue;
      const old = [...free].find(o => test(o, part));
      if (old) { free.delete(old); found.set(part.key, { old, how }); }
    }
  };
  pass('same', (o, p) => o.key === p.key && o.hash === p.hash);
  pass('renamed', (o, p) => o.hash === p.hash);
  pass('changed', (o, p) => o.key === p.key);
  pass('similar', (o, p) => {                                           // outro nome e outra malha, mas no mesmo lugar e do mesmo tamanho
    const b = bounds([p]), size = Math.max(...o.size, 1e-6);
    return o.center.every((v, k) => Math.abs(v - b.center[k]) < .05 * size) && o.size.every((v, k) => Math.abs(v - b.size[k]) < .15 * size);
  });
  return { found, missing: [...free] };
}

/* ---------- gravação no formato do jogo (glTF) ---------- */
function mergeParts(parts, material) {
  const P = [], N = [], U = [], buckets = new Map();
  let base = 0;
  for (const part of parts) {
    for (let i = 0; i < part.pos.length; i++) { P.push(part.pos[i]); N.push(part.nrm[i]); }
    for (let i = 0; i < part.uv.length; i += 2) U.push(part.uv[i], 1 - part.uv[i + 1]);
    for (let t = 0; t < part.matIdx.length; t++) {
      const m = material(part.matIdx[t]);
      if (!buckets.has(m)) buckets.set(m, []);
      buckets.get(m).push(part.indices[t * 3] + base, part.indices[t * 3 + 1] + base, part.indices[t * 3 + 2] + base);
    }
    base += part.pos.length / 3;
  }
  const idx = [], groups = [];
  for (const m of [...buckets.keys()].sort((a, b) => a - b)) { const list = buckets.get(m); groups.push([idx.length, list.length, m]); for (const v of list) idx.push(v); }
  return { P, N, U, idx, groups, verts: base };
}
/* nível simplificado: agrupa vértices numa grade cada vez mais grossa até caber no alvo */
function decimate(mesh, target) {
  if (mesh.idx.length / 3 <= target) return mesh;
  const material = new Int32Array(mesh.verts).fill(-1);
  for (const [start, count, m] of mesh.groups) for (let i = start; i < start + count; i++) material[mesh.idx[i]] = m;
  const box = bounds([{ pos: mesh.P }]);
  let cell = Math.hypot(...box.size) / 300 || 1e-3, out = mesh;
  for (let round = 0; round < 60 && out.idx.length / 3 > target; round++, cell *= 1.2) {
    const ids = new Map(), map = new Int32Array(mesh.verts), sum = [];
    for (let i = 0; i < mesh.verts; i++) {
      const key = Math.floor(mesh.P[i * 3] / cell) + ',' + Math.floor(mesh.P[i * 3 + 1] / cell) + ',' + Math.floor(mesh.P[i * 3 + 2] / cell) + ',' + material[i];
      let id = ids.get(key);
      if (id === undefined) { id = sum.length; ids.set(key, id); sum.push([0, 0, 0, 0, 0, 0, 0, 0, 0]); }
      const s = sum[id];
      for (let k = 0; k < 3; k++) { s[k] += mesh.P[i * 3 + k]; s[3 + k] += mesh.N[i * 3 + k]; }
      s[6] += mesh.U[i * 2]; s[7] += mesh.U[i * 2 + 1]; s[8]++; map[i] = id;
    }
    const P = [], N = [], U = [], idx = [], groups = [];
    for (const s of sum) {
      const length = Math.hypot(s[3], s[4], s[5]) || 1;
      P.push(s[0] / s[8], s[1] / s[8], s[2] / s[8]); N.push(s[3] / length, s[4] / length, s[5] / length); U.push(s[6] / s[8], s[7] / s[8]);
    }
    for (const [start, count, m] of mesh.groups) {
      const from = idx.length;
      for (let i = start; i < start + count; i += 3) {
        const a = map[mesh.idx[i]], b = map[mesh.idx[i + 1]], c = map[mesh.idx[i + 2]];
        if (a !== b && b !== c && a !== c) idx.push(a, b, c);
      }
      if (idx.length > from) groups.push([from, idx.length - from, m]);
    }
    out = { P, N, U, idx, groups, verts: sum.length };
  }
  return out;
}
function writeMesh(dir, file, mesh) {
  fs.writeFileSync(path.join(dir, file), Buffer.concat([Float32Array.from(mesh.P), Float32Array.from(mesh.N), Float32Array.from(mesh.U), Uint32Array.from(mesh.idx)].map(a => Buffer.from(a.buffer))));
  return { file, verts: mesh.verts, indices: mesh.idx.length, groups: mesh.groups };
}
function missingWheels(kind, slots) {
  return (kind === 'bike' ? BIKE_SLOTS : CAR_SLOTS.slice(0, 4)).filter(s => !slots.includes(s));
}

/* parts já orientadas; roles: Map key -> { role }. Devolve { manifest, ranges, slots, shift } */
function writeModel(dir, id, name, kind, source, parts, roles) {
  const role = p => roles.get(p.key).role;
  const shown = parts.filter(p => role(p) !== 'hide');
  const slotNames = (kind === 'bike' ? BIKE_SLOTS : CAR_SLOTS).filter(s => shown.some(p => role(p) === 'wheel-' + s));
  const wheelParts = slotNames.map(s => shown.filter(p => role(p) === 'wheel-' + s));
  const doorParts = kind === 'bike' ? [] : shown.filter(p => role(p) === 'door');
  const bodyParts = shown.filter(p => !role(p).startsWith('wheel-') && !doorParts.includes(p));
  if (!bodyParts.length) fail('Nenhuma peça marcada como carroceria.');
  const boxes = wheelParts.map(bounds), shell = bounds(bodyParts.concat(doorParts)), all = bounds(shown);
  const x0 = boxes.length ? mean(boxes.map(b => b.center[0])) : shell.center[0];
  const y0 = boxes.length ? Math.min(...boxes.map(b => b.center[1] - Math.max(b.size[1], b.size[2]) / 2)) : all.min[1];
  const shift = [x0, y0, shell.center[2]];
  const moved = part => { const pos = Float64Array.from(part.pos); for (let i = 0; i < pos.length; i++) pos[i] -= shift[i % 3]; return { ...part, pos }; };
  if (shell.size.some(v => v > 60) || Math.max(...shell.size) < .3) fail('Tamanho fora do esperado (' + shell.size.map(r3).join(' x ') + ' m): confira a escala.');

  fs.mkdirSync(path.join(dir, 'textures'), { recursive: true });
  const materials = [], textures = {}, byIndex = new Map();
  const material = index => {
    if (byIndex.has(index)) return byIndex.get(index);
    const m = source.materials[index], t = tokens([m.name]);
    const glass = some(t, /^(glass|vidro|vidros|window|windows|windscreen|windshield|parabrisa)$/) || (m.opacity > 0 && m.opacity < .7);
    const paint = !glass && some(t, /^(paint|carpaint|bodypaint|pintura|primary)$/);
    const entry = { tex: null, color: glass || paint ? [255, 255, 255] : m.color, opacity: glass ? .24 : m.opacity, glass, paint };
    if (some(t, /^(headlight|headlights|farol|farois)$/) || (some(t, /^head$/) && some(t, /^lights?$/))) entry.lamp = 'head';
    else if (some(t, /^(taillight|taillights|brakelight|lanterna|lanternas)$/) || (some(t, /^(tail|brake)$/) && some(t, /^lights?$/))) entry.lamp = 'tail';
    if (m.alpha) entry.alpha = true;
    if (m.texture) {
      entry.tex = m.texture.name;
      textures[m.texture.name] = 'textures/' + m.texture.name + '.' + m.texture.ext;
      fs.writeFileSync(path.join(dir, textures[m.texture.name]), m.texture.bytes);
    }
    byIndex.set(index, materials.length);
    materials.push(entry);
    return materials.length - 1;
  };

  const meshes = {}, ranges = [];
  const solid = (meshName, list) => {
    const placed = list.map(moved), mesh = mergeParts(placed, material);
    let start = 0;
    for (const p of placed) { ranges.push({ key: p.key, mesh: meshName, name: p.name, parent: p.ancestors[p.ancestors.length - 1] || null, start, count: p.n, verts: mesh.verts }); start += p.n; }
    meshes[meshName] = writeMesh(dir, meshName + '.bin', mesh);
    return placed;
  };
  const body = solid('body', bodyParts), door = doorParts.length ? solid('door', doorParts) : [];
  meshes.bodyLod = writeMesh(dir, 'body_lod.bin', decimate(mergeParts(body.concat(door), material), 10000));

  const sets = new Map(), wheels = [];
  slotNames.forEach((slot, i) => {
    const box = boxes[i], center = box.center.map((v, k) => v - shift[k]), r = Math.max(box.size[1], box.size[2]) / 2;
    const local = wheelParts[i].map(p => { const pos = Float64Array.from(p.pos); for (let j = 0; j < pos.length; j++) pos[j] -= box.center[j % 3]; return { ...p, pos }; });
    const mesh = mergeParts(local, material), signature = geometryHash(mesh.P) + JSON.stringify(mesh.groups);
    if (!sets.has(signature)) {                                         // rodas idênticas dividem a mesma malha
      const set = sets.size;
      sets.set(signature, set);
      meshes['wheel' + set] = writeMesh(dir, 'wheel' + set + '.bin', mesh);
      meshes['wheel' + set + 'Lod'] = writeMesh(dir, 'wheel' + set + '_lod.bin', decimate(mesh, 500));
    }
    wheels.push({ set: sets.get(signature), pos: center.map(r3), front: slot === 'front' || slot[1] === 'f', flip: false, r: r3(r) });
  });

  const final = bounds(body.concat(door));
  const dims = { len: r3(final.size[2]), width: r3(final.size[0]), height: r3(final.max[1]), wheelRadius: wheels.length ? wheels[0].r : .38, ground: r3(-y0) };
  let doorInfo = null;
  if (door.length) {
    const b = bounds(door), origin = door[0].pivot.map((v, k) => v - shift[k]);
    // dobradiça: a origem do nó, se estiver na borda da frente da porta; senão, o canto dianteiro externo
    const atEdge = Math.abs(origin[2] - b.max[2]) < .3 * b.size[2] && origin[0] > b.min[0] - .3 && origin[0] < b.max[0] + .3 && origin[1] > b.min[1] - .5 && origin[1] < b.max[1] + .5;
    const pivot = (atEdge ? origin : [b.max[0], b.center[1], b.max[2]]).map(r3);
    doorInfo = { pivot, sign: b.center[2] < pivot[2] ? -1 : 1, len: r3(b.size[2]) };
  }
  const seatX = r3(Math.min(.45, dims.width * .25)), seatY = r3(dims.height * .4);
  const manifest = { id, name, kind, version: 4, dims, materials, textures, meshes, wheels, lights: [],
    seats: kind === 'bike' ? null : { driver: [seatX, seatY, 0], passenger: [-seatX, seatY, 0], rear: null }, door: doorInfo, handling: null, trafficWeight: 0, driveClip: null };
  fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(manifest));
  return { manifest, ranges, slots: slotNames, shift };
}

/* ---------- DFF: o conversor de sempre; aqui só dá para esconder peças ---------- */
function writeDff(dir, id, name, kind, source, roles) {
  const { convertVehicle } = require('./convert-dff'), { loadDFF } = require('./dff');
  const hide = source.parts.filter(p => roles.get(p.key).role === 'hide').map(p => p.name);
  const emergencyFrames = loadDFF(source.file).frames.some(f => /^foglight_/i.test(f.name));
  const log = console.log;
  try {
    console.log = () => {};
    convertVehicle({ id, name, kind, dff: source.file, txd: source.txd || undefined, hide, outputDir: dir, emergency: emergencyFrames ? undefined : false });
  } catch (e) { fail('Falha ao converter o DFF: ' + e.message); }
  finally { console.log = log; }
  const manifest = readJson(path.join(dir, 'model.json'));
  const layout = convertVehicle({ id: 'analise', dff: source.file, kind, hide, partsOnly: true });
  const ranges = [];
  for (const mesh of ['body', 'door']) {
    let start = 0;
    for (const node of layout[mesh]) {
      const part = source.parts.find(p => p.name === node.name && p.n === node.count && !ranges.some(r => r.key === p.key));
      ranges.push({ key: part ? part.key : node.name + '@' + start, mesh, name: node.name, parent: node.parent, start, count: node.count, verts: manifest.meshes[mesh]?.verts });
      start += node.count;
    }
  }
  return { manifest, ranges, slots: slotsOf(manifest), shift: [0, -manifest.dims.ground, 0] };
}
function slotsOf(manifest) {
  if (manifest.kind === 'bike') return manifest.wheels.map(w => w.front ? 'front' : 'rear');
  const rearZ = Math.min(...manifest.wheels.filter(w => !w.front).map(w => w.pos[2]));
  return manifest.wheels.map(w => (w.pos[0] > 0 ? 'l' : 'r') + (w.front ? 'f' : w.pos[2] - rearZ > w.r ? 'm' : 'b'));
}

/* ---------- ajustes já feitos (reimportação) ---------- */
function carryAdjustments(record, next, matches, definition, repair) {
  const report = { kept: [], lost: [], review: [] };
  const wheelIndex = old => next.slots.indexOf(record.slots[Number(old)]);
  const wheelMap = (wheels, where) => {
    if (!wheels) return wheels;
    const out = {};
    for (const [old, value] of Object.entries(wheels)) {
      const slot = record.slots[Number(old)], index = wheelIndex(old);
      if (index < 0) { report.lost.push(where + ': roda ' + (slot || old) + ' não existe mais'); continue; }
      out[index] = value;
      const was = record.wheelPos?.[Number(old)], now = next.manifest.wheels[index].pos;
      if (was && Math.hypot(...now.map((v, k) => v - was[k])) > .05) report.review.push(where + ': roda ' + slot + ' mudou de lugar no modelo; o ajuste foi mantido');
      else report.kept.push(where + ': roda ' + slot);
    }
    return out;
  };
  let def = definition && JSON.parse(JSON.stringify(definition));
  if (def?.wheels) { def.wheels = wheelMap(def.wheels, 'definição'); if (!Object.keys(def.wheels).length) delete def.wheels; }
  let data = null;
  if (repair) {
    data = { wheels: wheelMap(repair.wheels || {}, 'reparo') };
    const parts = {};
    for (const [key, edit] of Object.entries(repair.parts || {})) {
      const old = record.ranges.find(r => r.mesh === edit.mesh && r.start === edit.start && r.count === edit.count);
      const target = old && [...matches.found].find(([, m]) => m.old.key === old.key);
      const range = target && next.ranges.find(r => r.key === target[0]);
      if (!range) { report.lost.push('reparo da peça ' + (edit.name || key) + ': a peça não existe mais'); continue; }
      parts[range.mesh + ':' + range.start] = { ...edit, name: range.name, mesh: range.mesh, start: range.start, count: range.count, verts: range.verts };
      if (target[1].how === 'same' || target[1].how === 'renamed') report.kept.push('reparo da peça ' + range.name);
      else report.review.push('reparo da peça ' + range.name + ': a malha mudou');
    }
    if (Object.keys(parts).length) data.parts = parts;
    const labels = {};
    for (const [key, label] of Object.entries(repair.labels || {})) {
      const old = record.ranges.find(r => key === r.mesh + ':' + r.start);
      const target = old && [...matches.found].find(([, m]) => m.old.key === old.key);
      const range = target && next.ranges.find(r => r.key === target[0]);
      if (range) labels[range.mesh + ':' + range.start] = { ...label, verts: range.verts };
      else report.lost.push('nome da peça ' + (label.name || key) + ': a peça não existe mais');
    }
    if (Object.keys(labels).length) data.labels = labels;
    const list = next.manifest.materials || [], materials = {};
    for (const [index, edit] of Object.entries(repair.materials || {})) {
      if (list[index] && (list[index].tex || '') === edit.tex && (edit.like === undefined || list[edit.like])) materials[index] = edit;
      else report.lost.push('material ' + (Number(index) + 1) + ' substituído: o modelo novo é diferente');
    }
    if (Object.keys(materials).length) data.materials = materials;
    if (repair.steering) {
      const ranges = repair.steering.ranges.map(edit => {
        const old = record.ranges.find(r => r.mesh === edit.mesh && r.start === edit.start && r.count === edit.count);
        const target = old && [...matches.found].find(([, m]) => m.old.key === old.key);
        return target && next.ranges.find(r => r.key === target[0]);
      });
      if (ranges.every(r => r && r.mesh === 'body')) {
        data.steering = { ...repair.steering, ranges: ranges.map(({ mesh, start, count, verts }) => ({ mesh, start, count, verts })) };
        report.kept.push('volante');
      } else report.lost.push('volante: a peça não existe mais');
    }
    if (repair.door) {
      if (next.manifest.door) { data.door = repair.door; report.kept.push('reparo da porta'); }
      else report.lost.push('reparo da porta: o modelo novo não tem porta');
    }
    if (!data.parts && !data.door && !data.steering && !data.labels && !data.materials && !Object.keys(data.wheels).length) data = null;
  }
  return { definition: def, repair: data, report };
}

/* ---------- comandos ---------- */
function createImporter({ root, careerFiles }) {
  const core = createVehicleCore({ root, careerFiles });
  const modelDir = path.join(root, 'assets', 'models');
  const token = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const discard = () => {
    if (!fs.existsSync(modelDir)) return;
    for (const dir of fs.readdirSync(modelDir)) if (/^_preview_[a-z0-9]+$/.test(dir)) fs.rmSync(path.join(modelDir, dir), { recursive: true, force: true, maxRetries: 3 });
  };
  function previous(id) {
    if (typeof id !== 'string' || !ID.test(id)) fail('ID de veículo inválido.');
    const record = readJson(path.join(modelDir, id, 'import.json'));
    if (!record) fail('"' + id + '" não é um veículo importado.');
    return record;
  }

  /* lê a origem e decide ajustes e papéis (sem gravar nada) */
  function plan(args, record) {
    const given = { ...args, file: args.file || record?.source.file, txd: args.txd || (args.file ? undefined : record?.source.txd) };
    given.kind = args.kind || record?.settings.kind;
    const source = readSource(given), settings = {}, suggestions = source.format === 'gltf' ? suggestSetup(source.parts) : {};
    if (record && record.format !== source.format) fail('A reimportação precisa do mesmo formato (' + record.format + ').');
    settings.kind = given.kind || suggestions.kind?.value || (source.parts.some(p => /^wheel_front$/i.test(p.name)) ? 'bike' : 'car');
    if (!['car', 'bike', 'bus'].includes(settings.kind)) fail('Tipo inválido: car, bike ou bus.');
    let parts = source.parts;
    if (source.format === 'gltf') {
      settings.up = args.up || record?.settings.up || suggestions.up.value;
      settings.forward = args.forward || record?.settings.forward || suggestions.forward.value;
      settings.scale = Number(args.scale || record?.settings.scale || suggestions.scale.value);
      parts = orient(source.parts, settings.up, settings.forward, settings.scale);
    }
    const roles = source.format === 'gltf' ? suggestRoles(parts, settings.kind)
      : new Map(parts.map(p => [p.key, { role: p.autoRole === 'wheel' ? 'body' : p.autoRole, confidence: 'alta', reason: 'hierarquia do DFF (conversor)' }]));
    if (source.format === 'dff') for (const p of parts) if (p.autoRole === 'wheel') roles.set(p.key, { role: 'wheel', confidence: 'alta', reason: 'roda sob um dummy do DFF' });

    let matches = null, report = null;
    if (record) {
      matches = matchNodes(record.nodes, source.parts);
      report = { unchanged: 0, renamed: [], changed: [], ambiguous: [], missing: matches.missing.map(o => ({ name: o.key, role: o.role })) };
      for (const part of source.parts) {
        const match = matches.found.get(part.key);
        if (!match) { const now = roles.get(part.key); report.ambiguous.push({ name: part.key, role: now.role, reason: 'peça nova' }); now.confidence = 'baixa'; now.reason = 'peça nova: ' + now.reason; continue; }
        const { old, how } = match;
        // no DFF o papel vem da hierarquia; da importação anterior só se mantém o que foi escondido
        const keep = source.format === 'gltf' || old.role === 'hide';
        if (keep) roles.set(part.key, { role: old.role, confidence: how === 'similar' ? 'baixa' : 'alta',
          reason: { same: 'igual à importação anterior', renamed: 'renomeada (mesma geometria que ' + old.key + ')', changed: 'mesmo nome, malha diferente', similar: 'parece ser ' + old.key }[how] });
        if (how === 'same') report.unchanged++;
        else if (how === 'renamed') report.renamed.push({ from: old.key, to: part.key, role: old.role });
        else if (how === 'changed') report.changed.push(part.key);
        else report.ambiguous.push({ name: part.key, role: old.role, reason: 'nome e malha diferentes de ' + old.key });
      }
    }
    const overrides = args.roles === undefined ? {} : args.roles;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) fail('"roles" precisa ser { peça: papel }.');
    for (const [key, role] of Object.entries(overrides)) {
      if (!roles.has(key)) fail('Peça desconhecida: ' + key);
      const own = parts.find(p => p.key === key).autoRole;              // DFF: o papel que a hierarquia dá (para voltar a incluir)
      if (!ROLES.includes(role) && role !== roles.get(key).role && role !== own) fail('Papel inválido para ' + key + ': ' + role);
      if (source.format === 'dff' && role !== 'hide' && role !== own && role !== roles.get(key).role) fail('No DFF os papéis vêm da hierarquia do arquivo; só dá para esconder peças (' + key + ').');
      if (role !== roles.get(key).role) roles.set(key, { role, confidence: 'manual', reason: 'escolhido à mão' });
    }
    if (source.format === 'dff') {                                       // o conversor esconde pelo nome: vale para todas as peças homônimas
      const hidden = new Set(source.parts.filter(p => roles.get(p.key).role === 'hide').map(p => p.name));
      for (const p of source.parts) if (hidden.has(p.name)) roles.set(p.key, { role: 'hide', confidence: 'manual', reason: 'escondida pelo nome' });
    }
    const problems = [];
    if (source.format === 'gltf') {
      const used = [...roles.values()].map(r => r.role);
      const missing = missingWheels(settings.kind, used.filter(r => r.startsWith('wheel-')).map(r => r.slice(6)));
      if (missing.length) problems.push('Falta marcar a(s) roda(s): ' + missing.join(', ') + '. As rodas precisam ser peças separadas no arquivo.');
      if (!used.includes('body')) problems.push('Nenhuma peça marcada como carroceria.');
    }
    return { source, parts, settings, suggestions, roles, matches, report, problems };
  }
  function build(p, dir, id, name) {
    const out = p.source.format === 'gltf' ? writeModel(dir, id, name, p.settings.kind, p.source, p.parts, p.roles) : writeDff(dir, id, name, p.settings.kind, p.source, p.roles);
    const count = p.settings.kind === 'bike' ? 2 : 4;
    if (out.manifest.wheels.length < count) fail('O modelo convertido ficou com ' + out.manifest.wheels.length + ' roda(s); são necessárias ' + count + '.');
    return out;
  }
  function describe(p, built) {
    const shift = built ? built.shift : [0, 0, 0];
    return {
      format: p.source.format, file: p.source.file, txd: p.source.txd, settings: p.settings, suggestions: p.suggestions,
      nodes: p.parts.map(part => {
        const b = bounds([part]);
        return { key: part.key, name: part.name, parent: part.ancestors[part.ancestors.length - 1] || null, tris: part.tris, ...p.roles.get(part.key), auto: part.autoRole,
          center: b.center.map((v, k) => r3(v - shift[k])), size: b.size.map(r3) };
      }),
      problems: p.problems, warnings: p.source.warnings, report: p.report,
      dims: built ? built.manifest.dims : null, door: built ? built.manifest.door : null,
      wheels: built ? built.manifest.wheels.map((w, i) => ({ slot: built.slots[i], pos: w.pos, r: w.r })) : []
    };
  }
  function recordOf(p, built) {
    const hidden = k => p.roles.get(k).role;
    return {
      version: 1, format: p.source.format, source: { file: p.source.file, txd: p.source.txd, hash: p.source.hash }, settings: p.settings,
      nodes: p.source.parts.map(part => { const b = bounds([part]); return { key: part.key, name: part.name, hash: part.hash, role: hidden(part.key), center: b.center.map(r3), size: b.size.map(r3) }; }),
      slots: built.slots, wheelPos: built.manifest.wheels.map(w => w.pos), ranges: built.ranges, importedAt: new Date().toISOString()
    };
  }

  function analyze(args) {
    const record = args.reimport !== undefined ? previous(args.reimport) : null;
    const p = plan(args, record);
    discard();
    let built = null, preview = null, adjustments = null;
    if (!p.problems.length && (args.preview || record)) {
      preview = '_preview_' + token();
      const dir = path.join(modelDir, preview);
      try { built = build(p, dir, preview, 'Prévia'); }
      catch (e) { if (!(e instanceof VehicleError)) throw e; p.problems.push(e.message); preview = null; fs.rmSync(dir, { recursive: true, force: true }); }
    }
    if (record && built) {
      const info = core.run('vehicle.inspect', { id: args.reimport });
      adjustments = carryAdjustments(record, built, p.matches, info.definition, info.legacy.repairs).report;
    }
    const out = { ...describe(p, built), preview: args.preview ? preview : null, revision: record ? core.run('vehicle.inspect', { id: args.reimport }).revision : undefined };
    if (out.report) out.report.adjustments = adjustments;
    if (preview && !args.preview) discard();
    return out;
  }

  function commit(args, reimport) {
    const id = reimport ? args.id : String(args.id || '');
    if (!ID.test(id)) fail('ID inválido: use a-z, 0-9 e _ (começando por letra ou número).');
    const record = reimport ? previous(id) : null;
    if (!reimport && (fs.existsSync(path.join(modelDir, id)) || fs.existsSync(path.join(root, 'data', 'vehicles', id + '.json')))) fail('Já existe um veículo ou modelo com o ID "' + id + '".', 'duplicate');
    const p = plan(args, record);
    if (p.problems.length) fail(p.problems.join(' '));
    const info = reimport ? core.run('vehicle.inspect', { id }) : null;
    const name = reimport ? readJson(path.join(modelDir, id, 'model.json')).name : String(args.displayName || '').trim().slice(0, 80) || id;
    const drive = args.drive || null;
    if (drive && !['front', 'rear', 'all'].includes(drive)) fail('Tração inválida: front, rear ou all.');
    const staged = path.join(root, 'data', '.backup', 'vehicles', 'import', id + '-' + token());
    try {
      const built = build(p, staged, id, name);
      fs.writeFileSync(path.join(staged, 'import.json'), JSON.stringify(recordOf(p, built), null, 1));
      const hash = sha(fs.readFileSync(path.join(staged, 'model.json')));
      let definition, repair, adjustments = null;
      if (reimport) {
        const carried = carryAdjustments(record, built, p.matches, info.definition, info.legacy.repairs);
        definition = carried.definition; repair = carried.repair; adjustments = carried.report;
        if (definition) definition.model = { ...definition.model, asset: id, hash };
        const users = info.references.filter(r => r.type === 'variant');
        if (users.length) adjustments.review.push('Confira os veículos que usam este modelo: ' + users.map(r => r.file).join(', '));
      } else definition = { schemaVersion: 1, id, status: 'draft', displayName: name, model: { asset: id, hash }, ...(drive && p.settings.kind !== 'bike' && { handling: { drive } }) };
      const report = p.report && { ...p.report, adjustments };
      if (args.dryRun) return { id, dryRun: true, changed: false, definition, ...describe(p, built), report };
      const out = core.commitImport({ command: reimport ? 'vehicle.reimport' : 'vehicle.import', id, staged, definition,
        data: reimport ? { repair } : {}, expectedRevision: args.expectedRevision });
      discard();
      return { ...out, ...describe(p, built), report };
    } finally { fs.rmSync(staged, { recursive: true, force: true }); }
  }

  /* lote: ID e nome saem do nome do arquivo; ID dado à mão e repetido é recusado, o automático ganha número */
  function batch(args) {
    if (!Array.isArray(args.files) || !args.files.length || args.files.length > 100) fail('"files" precisa ser uma lista de 1 a 100 arquivos.');
    const taken = new Set(Array.isArray(args.taken) ? args.taken : []);
    const exists = id => taken.has(id) || fs.existsSync(path.join(modelDir, id)) || fs.existsSync(path.join(root, 'data', 'vehicles', id + '.json'));
    const results = args.files.map(entry => {
      const item = typeof entry === 'string' ? { file: entry } : { ...entry };
      const base = String(item.file || '').split(/[\\/]/).pop().replace(/\.[a-z]+$/i, '');
      const out = { file: item.file, id: item.id, displayName: String(item.displayName || '').trim() || base.slice(0, 80), ok: false, problems: [], warnings: [] };
      try {
        if (!item.file) fail('Falta o arquivo.');
        if (!out.id) {
          const slug = base.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 56) || 'veiculo';
          out.id = slug;
          for (let n = 2; exists(out.id); n++) out.id = slug + '_' + n;
        } else if (exists(out.id)) fail('Já existe um veículo ou modelo com o ID "' + out.id + '".', 'duplicate');
        const info = args.dryRun ? analyze({ file: item.file, ...(item.txd && { txd: item.txd }), ...(item.kind && { kind: item.kind }) })
          : commit({ ...item, id: out.id, displayName: out.displayName }, false);
        out.problems = info.problems; out.warnings = info.warnings; out.kind = info.settings.kind;
        out.ok = !out.problems.length;
        if (out.ok) taken.add(out.id);
      } catch (e) { out.problems = [e.message]; }
      return out;
    });
    return { dryRun: !!args.dryRun, results, imported: args.dryRun ? 0 : results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).length };
  }

  const commands = {
    'vehicle.import-batch': batch,
    'vehicle.import-analyze': analyze,
    'vehicle.import': args => commit(args, false),
    'vehicle.reimport': args => { previous(args.id); return commit(args, true); },
    'vehicle.import-discard': () => { discard(); return {}; }
  };
  function run(command, args = {}) {
    if (!Object.prototype.hasOwnProperty.call(commands, command)) fail('Comando desconhecido: ' + command + '.');
    return commands[command](args || {});
  }
  return { run, commands: Object.keys(commands) };
}

/* o conversor DFF e as texturas genéricas usam o projeto do ambiente: precisa ser definido antes de carregá-los */
function importCommand(root, command, args, careerFiles) {
  process.env.NEON_PROJECT = path.resolve(root);
  return createImporter({ root: path.resolve(root), careerFiles }).run(command, args);
}

if (require.main === module) {                                          // processo à parte usado pela API: pedido em JSON na entrada padrão
  const chunks = [];
  process.stdin.on('data', d => chunks.push(d));
  process.stdin.on('end', () => {
    let out;
    try {
      const { root, command, args, careerFiles } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      out = { ok: true, ...importCommand(root, command, args, careerFiles) };
    } catch (e) {
      if (!(e instanceof VehicleError)) console.error(e.stack || e);
      out = { ok: false, error: e.message, code: e.code, issues: e.issues, references: e.references, revision: e.revision, http: e.http || 400 };
    }
    process.stdout.write('\n@@RESULT ' + JSON.stringify(out));
  });
}

module.exports = { importCommand, createImporter, suggestSetup, suggestRoles, ROLES };
