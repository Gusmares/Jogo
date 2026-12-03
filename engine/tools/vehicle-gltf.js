// NEON ENGINE — leitor de GLB / glTF 2.0 para a importação de veículos (sem dependências; só lê).
// Devolve as peças (um registro por nó com malha) já em coordenadas do mundo do arquivo, e os materiais.
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const MAX_BYTES = 400e6, MAX_VERTS = 3e6;
const COMPONENT = { 5120: [Int8Array, 127], 5121: [Uint8Array, 255], 5122: [Int16Array, 32767], 5123: [Uint16Array, 65535], 5125: [Uint32Array, 1], 5126: [Float32Array, 1] };
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/* matrizes 4x4 em coluna, como no glTF */
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}
function localMatrix(node) {
  if (node.matrix) return node.matrix.slice(0, 16);
  const [x, y, z, w] = node.rotation || [0, 0, 0, 1], [sx, sy, sz] = node.scale || [1, 1, 1], [tx, ty, tz] = node.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}

function loadGltf(file) {
  const raw = fs.readFileSync(file), dir = path.dirname(path.resolve(file)), hash = crypto.createHash('sha256').update(raw);
  if (raw.length > MAX_BYTES) throw Error('Arquivo grande demais.');
  let json, binary = null;
  if (raw.length > 12 && raw.toString('ascii', 0, 4) === 'glTF') {
    if (raw.readUInt32LE(4) !== 2) throw Error('Só GLB / glTF 2.0.');
    for (let at = 12; at + 8 <= raw.length;) {
      const size = raw.readUInt32LE(at), type = raw.readUInt32LE(at + 4), chunk = raw.subarray(at + 8, at + 8 + size);
      if (type === 0x4E4F534A) json = JSON.parse(chunk.toString('utf8'));
      else if (type === 0x004E4942) binary = chunk;
      at += 8 + size;
    }
  } else json = JSON.parse(raw.toString('utf8').split(String.fromCharCode(0xFEFF)).join(''));
  if (!json || !json.asset || !String(json.asset.version).startsWith('2')) throw Error('Só GLB / glTF 2.0.');
  const unsupported = (json.extensionsRequired || []).filter(e => !/^KHR_(materials_|mesh_quantization)/.test(e));
  if (unsupported.length) throw Error('O arquivo exige recursos não suportados (' + unsupported.join(', ') + '). Exporte sem compressão.');
  const warnings = [];

  /* dados embutidos, GLB ou arquivo ao lado do .gltf (nunca fora da pasta dele) */
  function resource(uri) {
    const data = /^data:([^;,]*)(;base64)?,/.exec(uri);
    if (data) return { bytes: Buffer.from(uri.slice(data[0].length), data[2] ? 'base64' : 'utf8'), mime: data[1] };
    if (/^[a-z]+:/i.test(uri)) throw Error('Endereço externo não é aceito: ' + uri.slice(0, 60));
    const target = path.resolve(dir, decodeURIComponent(uri)), inside = path.relative(dir, target);
    if (inside.startsWith('..') || path.isAbsolute(inside)) throw Error('Arquivo fora da pasta do modelo: ' + uri.slice(0, 60));
    const bytes = fs.readFileSync(target);
    hash.update(bytes);
    return { bytes, mime: '' };
  }
  const buffers = (json.buffers || []).map((b, i) => {
    if (b.uri !== undefined) return resource(b.uri).bytes;
    if (i === 0 && binary) return binary;
    throw Error('Buffer sem dados.');
  });
  function view(index) {
    const v = json.bufferViews[index], buffer = buffers[v.buffer], start = v.byteOffset || 0;
    if (start + v.byteLength > buffer.length) throw Error('Buffer incompleto.');
    return { bytes: buffer.subarray(start, start + v.byteLength), stride: v.byteStride };
  }
  function accessor(index) {
    const a = json.accessors[index];
    if (!a || a.sparse || a.bufferView === undefined) throw Error('Acessor não suportado (esparso ou vazio).');
    const width = WIDTH[a.type], [Type, max] = COMPONENT[a.componentType] || [];
    if (!width || !Type || !(a.count >= 0) || a.count > MAX_VERTS * 6) throw Error('Acessor inválido.');
    const { bytes, stride } = view(a.bufferView), size = Type.BYTES_PER_ELEMENT, step = stride || size * width, offset = a.byteOffset || 0;
    if (a.count && offset + step * (a.count - 1) + size * width > bytes.length) throw Error('Acessor fora do buffer.');
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Float64Array(a.count * width);
    const read = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    for (let i = 0; i < a.count; i++) for (let k = 0; k < width; k++) {
      const value = data[read](offset + i * step + k * size, true);
      out[i * width + k] = a.normalized ? Math.max(-1, value / max) : value;
    }
    return { data: out, count: a.count, width };
  }

  const images = new Map();
  function image(textureIndex) {
    const texture = (json.textures || [])[textureIndex];
    const source = texture && (texture.source ?? texture.extensions?.EXT_texture_webp?.source);
    if (source === undefined) return null;
    if (images.has(source)) return images.get(source);
    const spec = json.images[source];
    const got = spec.uri !== undefined ? resource(spec.uri) : { bytes: view(spec.bufferView).bytes, mime: spec.mimeType };
    const b = got.bytes, ext = b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xFF && b[1] === 0xD8 ? 'jpg' : null;
    if (!ext) warnings.push('Textura ignorada (use PNG ou JPEG): ' + (spec.name || spec.uri || source));
    const out = ext ? { name: 'tex' + source, ext, bytes: b } : null;
    images.set(source, out);
    return out;
  }
  const srgb = v => Math.round(Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2) * 255);
  const materials = (json.materials || []).concat([{ name: '' }]).map(m => {
    const pbr = m.pbrMetallicRoughness || {}, color = pbr.baseColorFactor || [.8, .8, .8, 1];
    return {
      name: m.name || '', color: color.slice(0, 3).map(srgb), opacity: m.alphaMode === 'BLEND' ? +(color[3] ?? 1).toFixed(2) : 1,
      alpha: m.alphaMode === 'MASK', texture: pbr.baseColorTexture ? image(pbr.baseColorTexture.index) : null
    };
  });

  const parts = [];
  let total = 0;
  const seen = new Set();
  function visit(index, parentMatrix, ancestors) {
    const node = json.nodes[index];
    if (!node || seen.has(index)) throw Error('Hierarquia de nós inválida.');
    seen.add(index);
    const matrix = multiply(parentMatrix, localMatrix(node)), name = String(node.name || (json.meshes?.[node.mesh]?.name) || 'no_' + index).slice(0, 80);
    if (node.mesh !== undefined) {
      if (node.skin !== undefined) warnings.push('Malha com ossos (' + name + '): usada na pose de repouso.');
      const part = mesh(json.meshes[node.mesh], node.skin !== undefined ? IDENTITY : matrix);
      if (part) parts.push({ name, ancestors: ancestors.slice(), pivot: [matrix[12], matrix[13], matrix[14]], ...part });
    }
    for (const child of node.children || []) visit(child, matrix, ancestors.concat(name));
  }
  function mesh(spec, m) {
    const pos = [], nrm = [], uv = [], indices = [], matIdx = [];
    // normais: cofatores da parte 3x3 (inversa transposta); determinante negativo inverte a face
    const co = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
      m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
      m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];
    const mirrored = m[0] * co[0] + m[1] * co[1] + m[2] * co[2] < 0;
    for (const primitive of spec.primitives || []) {
      const mode = primitive.mode ?? 4;
      if (mode < 4 || primitive.attributes.POSITION === undefined) continue;
      const position = accessor(primitive.attributes.POSITION), n = position.count, base = pos.length / 3;
      total += n;
      if (total > MAX_VERTS) throw Error('Modelo grande demais (mais de ' + MAX_VERTS + ' vértices).');
      const normal = primitive.attributes.NORMAL !== undefined ? accessor(primitive.attributes.NORMAL) : null;
      const tex = primitive.attributes.TEXCOORD_0 !== undefined ? accessor(primitive.attributes.TEXCOORD_0) : null;
      let list = primitive.indices !== undefined ? accessor(primitive.indices).data : Float64Array.from({ length: n }, (_, i) => i);
      const material = primitive.material ?? materials.length - 1, tris = [];
      const add = (a, b, c) => { if (a >= n || b >= n || c >= n) throw Error('Índice fora da malha.'); if (a !== b && b !== c && a !== c) tris.push(a, mirrored ? c : b, mirrored ? b : c); };
      if (mode === 4) for (let i = 0; i + 2 < list.length; i += 3) add(list[i], list[i + 1], list[i + 2]);
      else if (mode === 5) for (let i = 0; i + 2 < list.length; i++) add(list[i], list[i + 1 + (i & 1)], list[i + 2 - (i & 1)]);
      else for (let i = 1; i + 1 < list.length; i++) add(list[0], list[i], list[i + 1]);
      const made = normal ? null : new Float64Array(n * 3);
      if (made) for (let t = 0; t < tris.length; t += 3) {
        const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]], p = position.data;
        const u = [0, 1, 2].map(k => p[b * 3 + k] - p[a * 3 + k]), v = [0, 1, 2].map(k => p[c * 3 + k] - p[a * 3 + k]);
        const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        for (const i of [a, b, c]) for (let k = 0; k < 3; k++) made[i * 3 + k] += mirrored ? -face[k] : face[k];
      }
      for (let i = 0; i < n; i++) {
        const x = position.data[i * 3], y = position.data[i * 3 + 1], z = position.data[i * 3 + 2];
        const w = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
        if (!w.every(v => Number.isFinite(v) && Math.abs(v) < 1e6)) throw Error('Vértice inválido.');
        pos.push(...w);
        const src = normal ? normal.data : made, nx = src[i * 3], ny = src[i * 3 + 1], nz = src[i * 3 + 2], sign = mirrored ? -1 : 1;
        const t = [0, 1, 2].map(k => sign * (co[k * 3] * nx + co[k * 3 + 1] * ny + co[k * 3 + 2] * nz));
        const length = Math.hypot(...t) || 1;
        nrm.push(t[0] / length, t[1] / length, t[2] / length);
        uv.push(tex ? tex.data[i * 2] : .5, tex ? tex.data[i * 2 + 1] : .5);
      }
      for (let t = 0; t < tris.length; t += 3) { indices.push(base + tris[t], base + tris[t + 1], base + tris[t + 2]); matIdx.push(material); }
    }
    return indices.length ? { pos: Float64Array.from(pos), nrm: Float64Array.from(nrm), uv: Float64Array.from(uv), indices, matIdx } : null;
  }
  const scene = json.scenes?.[json.scene || 0];
  const children = new Set((json.nodes || []).flatMap(n => n.children || []));
  for (const root of scene?.nodes || (json.nodes || []).map((_, i) => i).filter(i => !children.has(i))) visit(root, IDENTITY, []);
  if (!parts.length) throw Error('O arquivo não tem malhas.');
  return { parts, materials, warnings, hash: hash.digest('hex') };
}

module.exports = { loadGltf };
