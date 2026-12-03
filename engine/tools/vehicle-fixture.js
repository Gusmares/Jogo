// GLB pequeno para testar a importação de veículos: em centímetros, com a frente em -Z e rodas separadas.
// (No arquivo, o lado do motorista é -X.) Uso: makeGlb({ rename: { 'Wheel_RR': 'pneu_x' }, extra: true })
'use strict';
const zlib = require('zlib');

function png(r, g, b) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4);
    let c = 0xFFFFFFFF;
    for (const byte of body) { c ^= byte; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    out.writeUInt32BE((c ^ 0xFFFFFFFF) >>> 0, out.length - 4);
    return out;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.from([0, r, g, b]))), chunk('IEND', Buffer.alloc(0))]);
}
function box(sx, sy, sz, cx = 0, cy = 0, cz = 0) {
  const pos = [], nrm = [], uv = [], idx = [], half = [sx / 2, sy / 2, sz / 2], center = [cx, cy, cz];
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3, base = pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [0, 0, 0], n = [0, 0, 0];
      p[axis] = side * half[axis]; p[u] = a * half[u]; p[v] = b * half[v]; n[axis] = side;
      pos.push(...p.map((x, k) => x + center[k])); nrm.push(...n); uv.push((a + 1) / 2, (b + 1) / 2);
    }
    const quad = side > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    idx.push(...quad.map(i => i + base));
  }
  return { pos, nrm, uv, idx };
}
/* cilindro com o eixo em X */
function wheel(radius, width, steps = 20) {
  const pos = [], nrm = [], uv = [], idx = [];
  for (const side of [-1, 1]) for (let i = 0; i < steps; i++) {
    const a = i / steps * Math.PI * 2;
    pos.push(side * width / 2, Math.cos(a) * radius, Math.sin(a) * radius); nrm.push(0, Math.cos(a), Math.sin(a)); uv.push(i / steps, side > 0 ? 1 : 0);
  }
  for (let i = 0; i < steps; i++) { const j = (i + 1) % steps; idx.push(i, j, steps + j, i, steps + j, steps + i); }
  for (const side of [0, 1]) {
    const center = pos.length / 3;
    pos.push((side ? 1 : -1) * width / 2, 0, 0); nrm.push(side ? 1 : -1, 0, 0); uv.push(.5, .5);
    for (let i = 0; i < steps; i++) { const j = (i + 1) % steps; idx.push(...(side ? [center, steps + i, steps + j] : [center, j, i])); }
  }
  return { pos, nrm, uv, idx };
}

/* malha mínima no formato do jogo (um triângulo: posição, normal, UV e índices), para os projetos falsos dos testes.
   Grava em "folder" e devolve os campos meshes/wheels do model.json. */
function fakeMeshes(folder, wheels = 4) {
  const fs = require('fs'), path = require('path');
  const bin = Buffer.alloc(3 * 32 + 3 * 4);
  [[0, 0, -.3], [1, .3, .3], [0, -.3, 0]].forEach((p, i) => p.forEach((v, a) => bin.writeFloatLE(v, i * 12 + a * 4)));
  [0, 1, 2].forEach(i => bin.writeUInt32LE(i, 3 * 32 + i * 4));
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'tri.bin'), bin);
  const mesh = { file: 'tri.bin', verts: 3, indices: 3, groups: [] };
  return {
    meshes: { body: mesh, bodyLod: mesh, wheel0: mesh, wheel0Lod: mesh },
    wheels: Array.from({ length: wheels }, (_, i) => ({ set: 0, r: .3, front: i < 2, pos: [i % 2 ? -.8 : .8, .3, i < 2 ? 1.3 : -1.3] }))
  };
}

function makeGlb(options = {}) {
  const rename = options.rename || {}, chunks = [], views = [], accessors = [], meshes = [], nodes = [];
  let length = 0;
  const view = data => {
    const pad = (4 - data.length % 4) % 4;
    views.push({ buffer: 0, byteOffset: length, byteLength: data.length });
    chunks.push(data, Buffer.alloc(pad)); length += data.length + pad;
    return views.length - 1;
  };
  const accessor = (array, type, width, extra) => {
    const data = new (type === 5126 ? Float32Array : Uint16Array)(array);
    accessors.push({ bufferView: view(Buffer.from(data.buffer)), componentType: type, count: array.length / width, type: { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3' }[width], ...extra });
    return accessors.length - 1;
  };
  const addMesh = (shape, material) => {
    meshes.push({ primitives: [{ attributes: { POSITION: accessor(shape.pos, 5126, 3), NORMAL: accessor(shape.nrm, 5126, 3), TEXCOORD_0: accessor(shape.uv, 5126, 2) }, indices: accessor(shape.idx, 5123, 1), material }] });
    return meshes.length - 1;
  };
  const node = (name, mesh, translation, children) => {
    nodes.push({ name: rename[name] || name, mesh, ...(translation && { translation }), ...(children && { children }) });
    return nodes.length - 1;
  };
  const roots = [];
  roots.push(node('Body', addMesh(box(180, 90, 420), 0), [0, 95, 0]));
  roots.push(node('Cabin', addMesh(box(160, 50, 200), 1), [0, 165, 30]));
  roots.push(node('Door_FL', addMesh(box(6, 75, 100, -3, 0, 50), 0), [-92, 100, -90]));          // origem na dobradiça (borda da frente)
  const tyre = addMesh(wheel(33, 22), 2);
  for (const [name, x, z] of [['Wheel_FL', -80, -130], ['Wheel_FR', 80, -130], ['Wheel_RL', -80, 130], ['Wheel_RR', 80, 130]]) {
    let children;
    if (name === 'Wheel_FL' && !options.noRim) children = [node('Rim', addMesh(wheel(20, 24), 0))];
    roots.push(node(name, tyre, [x, 33, z], children));
  }
  if (options.extra) roots.push(node('Spoiler', addMesh(box(150, 8, 30), 0), [0, 150, 200]));
  const image = view(png(200, 40, 40));
  const json = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: roots }], nodes, meshes, accessors, bufferViews: views,
    materials: [{ name: 'paint', pbrMetallicRoughness: { baseColorFactor: [.8, .1, .1, 1] } },
      { name: 'glass', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [.1, .1, .1, .3] } },
      { name: 'tyre', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ bufferView: image, mimeType: 'image/png' }],
    buffers: [{ byteLength: length }]
  };
  let text = Buffer.from(JSON.stringify(json));
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
  const binary = Buffer.concat(chunks), head = Buffer.alloc(12), a = Buffer.alloc(8), b = Buffer.alloc(8);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + text.length + 8 + binary.length, 8);
  a.writeUInt32LE(text.length, 0); a.writeUInt32LE(0x4E4F534A, 4);
  b.writeUInt32LE(binary.length, 0); b.writeUInt32LE(0x004E4942, 4);
  return Buffer.concat([head, a, text, b, binary]);
}
module.exports = { makeGlb, fakeMeshes };
