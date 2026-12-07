/* Teste de engine/tools/lod-objects.js: GLB sintético (grade 40x40 texturada, com imagem embutida) -> LOD sem textura, menos triângulos, atributos coerentes. Roda em Node puro. */
'use strict';
const { lodGLB, parseGLB, writeGLB, triangulos } = require('../../../engine/tools/lod-objects.js');
let falhas = 0, n = 0; const ok = (c, m) => { n++; if (!c) { falhas++; console.error('FALHOU: ' + m); } };
function grade(N, opc) {
  const nv = (N + 1) * (N + 1), pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = new Uint16Array(N * N * 6);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const v = j * (N + 1) + i; pos.set([i / N, 0.05 * Math.sin(i / 5) * Math.cos(j / 5), j / N], v * 3); nor.set([0, 1, 0], v * 3); uv.set([i / N, j / N], v * 2); }
  let k = 0; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx.set([a, c, b, b, c, d], k); k += 6; }
  const partes = [pos, nor, uv, idx].map(t => Buffer.from(t.buffer)), img = Buffer.from('PNGFAKE12345678'), todos = [...partes, img]; let off = 0;
  const bv = todos.map((b, i) => { const o = { buffer: 0, byteOffset: off, byteLength: b.length }; off += (b.length + 3) & ~3; return o; });
  const bin = Buffer.alloc(off); todos.forEach((b, i) => b.copy(bin, bv[i].byteOffset));
  const j = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], buffers: [{ byteLength: off }], bufferViews: bv,
    accessors: [{ bufferView: 0, componentType: 5126, count: nv, type: 'VEC3', min: [0, -1, 0], max: [1, 1, 1] }, { bufferView: 1, componentType: 5126, count: nv, type: 'VEC3' }, { bufferView: 2, componentType: 5126, count: nv, type: 'VEC2' }, { bufferView: 3, componentType: 5123, count: idx.length, type: 'SCALAR' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0, ...(opc || {}) }] }],
    materials: [{ name: 'folha', alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }], textures: [{ source: 0 }], images: [{ bufferView: 4, mimeType: 'image/png' }] };
  return writeGLB(j, bin);
}
(async () => {
  const glb = grade(40), antes = triangulos(parseGLB(glb).json); ok(antes === 3200, 'grade 40x40 = 3200 triângulos');
  const r = await lodGLB(glb); ok(!r.pular, 'gera LOD'); const { json: g, bin } = parseGLB(r.glb);
  ok(r.triangulos < antes * 0.5 && r.triangulos > 20, 'reduz forte e não zera (' + r.triangulos + ')');
  ok(triangulos(g) === r.triangulos, 'contagem do GLB gravado confere');
  ok(!g.images && !g.textures && !g.samplers, 'sem texturas no LOD');
  ok(g.materials.length === 1 && g.materials[0].alphaMode === 'MASK' && g.materials[0].doubleSided === true && !g.materials[0].pbrMetallicRoughness, 'material mínimo mantém alpha e dupla face');
  const p = g.meshes[0].primitives[0], cnt = g.accessors[p.attributes.POSITION].count;
  ok(g.accessors[p.attributes.NORMAL].count === cnt && g.accessors[p.attributes.TEXCOORD_0].count === cnt, 'todos os atributos com a mesma contagem');
  ok(g.accessors[p.indices].count === r.triangulos * 3 && g.accessors[p.indices].componentType === 5123, 'índices uint16');
  const mx = g.accessors[p.attributes.POSITION].max, mn = g.accessors[p.attributes.POSITION].min; ok(mn[0] >= -1e-6 && mx[0] <= 1 + 1e-6 && mx[2] <= 1 + 1e-6, 'caixa envolvente dentro do original');
  /* índices válidos e UV dentro de [0,1] */
  const bvI = g.bufferViews[g.accessors[p.indices].bufferView], I = new Uint16Array(bin.buffer.slice(bin.byteOffset + bvI.byteOffset, bin.byteOffset + bvI.byteOffset + bvI.byteLength)); ok(Math.max(...I) < cnt, 'índices < vértices');
  const bvU = g.bufferViews[g.accessors[p.attributes.TEXCOORD_0].bufferView], U = new Float32Array(bin.buffer.slice(bin.byteOffset + bvU.byteOffset, bin.byteOffset + bvU.byteOffset + bvU.byteLength)); ok(U.every(x => x >= 0 && x <= 1), 'UVs preservados em [0,1]');
  ok(r.glb.length < glb.length, 'LOD menor que o original');
  /* casos que devem ser pulados */
  const sk = parseGLB(glb); sk.json.skins = [{ joints: [0] }]; ok((await lodGLB(writeGLB(sk.json, sk.bin))).pular === 'esqueleto/animação', 'pula esqueleto');
  const mt = parseGLB(glb); mt.json.meshes[0].primitives[0].targets = [{}]; ok((await lodGLB(writeGLB(mt.json, mt.bin))).pular === 'morph targets', 'pula morph');
  const dr = parseGLB(glb); dr.json.extensionsRequired = ['KHR_draco_mesh_compression']; ok(/draco/i.test((await lodGLB(writeGLB(dr.json, dr.bin))).pular), 'pula Draco');
  const pequena = await lodGLB(grade(4)); ok(!pequena.pular && pequena.triangulos > 0, 'malha pequena não quebra');
  console.log(falhas ? `test-lod-objects: ${falhas} FALHA(S) em ${n}` : `test-lod-objects: ok (${n} verificações)`); process.exit(falhas ? 1 : 0);
})();
