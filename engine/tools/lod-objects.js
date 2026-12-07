/* NEON ENGINE — gera LODs dos objetos 3D (assets/objects/<id>/model.glb) com o simplificador do meshoptimizer.
     node engine/tools/lod-objects.js [<pasta do projeto>] [--all] [--only texto] [--min 500] [--dry] [--force]
   Para cada objeto com mais de --min triângulos grava model.lod1.glb (SÓ geometria: sem texturas nem materiais; o jogo reaproveita os materiais do modelo
   completo, então nada de memória de textura em dobro) e acrescenta em object.json:  "lod": [{ "file": "model.lod1.glb", "triangles": N, "ratio": R, "erro": E }].
   O jogo (placements.js, buildVegGroup) troca o lote inteiro de uma célula para o LOD além de lodDist. Objetos sem LOD continuam como antes. Rollback: ?nolodveg=1.
   Regras de segurança: pula (e avisa) modelos com esqueleto, animação, morph targets, accessors esparsos, Draco/meshopt ou primitivas sem índices; nunca altera o model.glb. */
'use strict';
const fs = require('fs'), path = require('path');
const { MeshoptSimplifier } = require('meshoptimizer');

const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function parseGLB(buf) {
  if (buf.readUInt32LE(0) !== 0x46546C67) throw new Error('não é GLB');
  let off = 12, json = null, bin = null;
  while (off + 8 <= buf.length) { const len = buf.readUInt32LE(off), tipo = buf.readUInt32LE(off + 4), d = buf.subarray(off + 8, off + 8 + len);
    if (tipo === 0x4E4F534A) json = JSON.parse(d.toString('utf8')); else if (tipo === 0x004E4942 && !bin) bin = d; off += 8 + len; off = (off + 3) & ~3; }
  if (!json) throw new Error('GLB sem JSON'); return { json, bin: bin || Buffer.alloc(0) };
}
function writeGLB(json, bin) {
  let j = Buffer.from(JSON.stringify(json), 'utf8'); j = Buffer.concat([j, Buffer.alloc((4 - j.length % 4) % 4, 0x20)]);
  const b = Buffer.concat([bin, Buffer.alloc((4 - bin.length % 4) % 4)]), total = 12 + 8 + j.length + (b.length ? 8 + b.length : 0), out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546C67, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  out.writeUInt32LE(j.length, 12); out.writeUInt32LE(0x4E4F534A, 16); j.copy(out, 20);
  if (b.length) { const o = 20 + j.length; out.writeUInt32LE(b.length, o); out.writeUInt32LE(0x004E4942, o + 4); b.copy(out, o + 8); } return out;
}
/* lê um accessor como TypedArray novo (já sem intercalação) */
function lerAccessor(g, bin, i) {
  const a = g.accessors[i]; if (a.sparse) throw new Error('accessor esparso');
  const T = CT[a.componentType], n = NC[a.type], bv = g.bufferViews[a.bufferView], out = new T(a.count * n);
  const esz = T.BYTES_PER_ELEMENT, stride = bv.byteStride || esz * n, base = (bv.byteOffset || 0) + (a.byteOffset || 0);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)[{ 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType]](base + k * stride + c * esz, true);
  return { data: out, n, a };
}
function triangulos(g) { let t = 0; for (const m of g.meshes || []) for (const p of m.primitives) if (p.indices !== undefined && (p.mode === undefined || p.mode === 4)) t += g.accessors[p.indices].count / 3; return t; }

/* devolve { glb: Buffer, triangulos, antes, erro } ou { pular: 'motivo' } */
async function lodGLB(buf, opc) {
  opc = opc || {}; await MeshoptSimplifier.ready;
  const { json: g, bin } = parseGLB(buf), antes = triangulos(g);
  const req = (g.extensionsRequired || []).filter(e => /draco|meshopt/i.test(e)); if (req.length) return { pular: 'extensão ' + req[0] };
  if ((g.skins || []).length || (g.animations || []).length) return { pular: 'esqueleto/animação' };
  const razao = opc.razao || (antes > 8000 ? 0.15 : antes > 2000 ? 0.25 : 0.4), erroAlvo = opc.erro || 0.05;
  const novasViews = [], novosAcc = []; let totalDepois = 0, erroMax = 0;
  const addView = (T, dados, alvo) => { const bytes = Buffer.from(dados.buffer, dados.byteOffset, dados.byteLength); novasViews.push({ bytes, alvo }); return novasViews.length - 1; };
  for (const m of g.meshes || []) for (const p of m.primitives) {
    if (p.targets) return { pular: 'morph targets' };
    if (p.indices === undefined || (p.mode !== undefined && p.mode !== 4)) return { pular: 'primitiva sem índices/triângulos' };
    const pos = lerAccessor(g, bin, p.attributes.POSITION); if (pos.a.componentType !== 5126 || pos.n !== 3) return { pular: 'POSITION não é float vec3' };
    const idx = lerAccessor(g, bin, p.indices), indices = Uint32Array.from(idx.data), nv = pos.a.count;
    const uv = p.attributes.TEXCOORD_0 !== undefined ? lerAccessor(g, bin, p.attributes.TEXCOORD_0) : null, nor = p.attributes.NORMAL !== undefined ? lerAccessor(g, bin, p.attributes.NORMAL) : null;
    const tris = indices.length / 3, alvo = Math.max(3 * 12, Math.floor(indices.length * razao / 3) * 3);
    let novos = indices;
    if (tris > 40) {
      /* atributos extras na métrica do erro: UV (peso alto, textura não pode "escorregar") e normal */
      const uk = uv && uv.a.normalized ? { 5121: 255, 5123: 65535 }[uv.a.componentType] || 1 : 1, na = (uv ? 2 : 0) + (nor ? 3 : 0), at = new Float32Array(nv * na), w = []; if (uv) w.push(1, 1); if (nor) w.push(0.5, 0.5, 0.5);
      for (let v = 0; v < nv; v++) { let o = v * na; if (uv) { at[o++] = uv.data[v * 2] / uk; at[o++] = uv.data[v * 2 + 1] / uk; } if (nor) { at[o++] = nor.data[v * 3]; at[o++] = nor.data[v * 3 + 1]; at[o++] = nor.data[v * 3 + 2]; } }
      const r = na ? MeshoptSimplifier.simplifyWithAttributes(indices, pos.data, 3, at, na, w, null, alvo, erroAlvo, []) : MeshoptSimplifier.simplify(indices, pos.data, 3, alvo, erroAlvo, []);
      novos = r[0]; erroMax = Math.max(erroMax, r[1]);
    }
    /* compacta: só os vértices usados, na ordem de primeiro uso */
    const mapa = new Int32Array(nv).fill(-1); let nu = 0; const idxNovo = new Uint32Array(novos.length);
    for (let i = 0; i < novos.length; i++) { const v = novos[i]; if (mapa[v] < 0) mapa[v] = nu++; idxNovo[i] = mapa[v]; }
    const attrs = {};
    for (const [nome, ai] of Object.entries(p.attributes)) {
      const src = lerAccessor(g, bin, ai), T = src.data.constructor, dst = new T(nu * src.n);
      for (let v = 0; v < nv; v++) { const d = mapa[v]; if (d >= 0) for (let c = 0; c < src.n; c++) dst[d * src.n + c] = src.data[v * src.n + c]; }
      const acc = { bufferView: addView(T, dst, 34962), componentType: src.a.componentType, count: nu, type: src.a.type };
      if (src.a.normalized) acc.normalized = true;
      if (nome === 'POSITION') { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (let v = 0; v < nu; v++) for (let c = 0; c < 3; c++) { const x = dst[v * 3 + c]; if (x < mn[c]) mn[c] = x; if (x > mx[c]) mx[c] = x; } acc.min = mn; acc.max = mx; }
      novosAcc.push(acc); attrs[nome] = novosAcc.length - 1;
    }
    const usa32 = nu > 65535, IdxT = usa32 ? Uint32Array : Uint16Array, idxFinal = IdxT.from(idxNovo);
    novosAcc.push({ bufferView: addView(IdxT, idxFinal, 34963), componentType: usa32 ? 5125 : 5123, count: idxFinal.length, type: 'SCALAR' });
    p.attributes = attrs; p.indices = novosAcc.length - 1; totalDepois += idxFinal.length / 3;
  }
  /* reempacota tudo: só as views novas; sem imagens/texturas; materiais mínimos (o jogo usa os do modelo completo) */
  const partes = []; let off = 0; g.bufferViews = novasViews.map(v => { const d = { buffer: 0, byteOffset: off, byteLength: v.bytes.length, target: v.alvo }; partes.push(v.bytes); const pad = (4 - v.bytes.length % 4) % 4; if (pad) partes.push(Buffer.alloc(pad)); off += v.bytes.length + pad; return d; });
  g.accessors = novosAcc; g.buffers = [{ byteLength: off }];
  delete g.images; delete g.textures; delete g.samplers; delete g.extensionsUsed; delete g.extensionsRequired; delete g.extensions;
  g.materials = (g.materials || []).map(m => { const o = { name: m.name }; if (m.doubleSided) o.doubleSided = true; if (m.alphaMode) o.alphaMode = m.alphaMode; if (m.alphaCutoff !== undefined) o.alphaCutoff = m.alphaCutoff; return o; });
  return { glb: writeGLB(g, Buffer.concat(partes)), triangulos: totalDepois, antes, erro: erroMax, razao };
}
/* ---- API para o painel do editor (engine/app/neon-api.js): mesmas regras da linha de comando ---- */
const MIN_TRI = 500;
const dirObjetos = projeto => path.join(projeto, 'assets', 'objects');
const idValido = id => typeof id === 'string' && /^[\w.-]+$/.test(id) && !id.includes('..');
function listarObjetos(projeto) {
  const dir = dirObjetos(projeto), out = []; if (!fs.existsSync(dir)) return out;
  for (const id of fs.readdirSync(dir).sort()) {
    const mj = path.join(dir, id, 'object.json'); if (!fs.existsSync(mj) || !fs.existsSync(path.join(dir, id, 'model.glb'))) continue;
    let m; try { m = JSON.parse(fs.readFileSync(mj, 'utf8')); } catch (e) { continue; }
    const tri = m.triangles || 0, lod = m.lod && m.lod[0] ? m.lod[0] : null, arq = lod ? path.join(dir, id, lod.file) : null;
    out.push({ id, name: m.name || id, triangles: tri, veg: !!m.veg, eligible: tri > MIN_TRI, lod: lod && fs.existsSync(arq) ? { file: lod.file, triangles: lod.triangles, ratio: lod.ratio, erro: lod.erro, bytes: fs.statSync(arq).size } : null, lodMissingFile: !!(lod && !fs.existsSync(arq)) });
  }
  return out;
}
async function gerarLod(projeto, id, opc) {
  if (!idValido(id)) return { id, status: 'erro', motivo: 'id inválido' };
  const dir = path.join(dirObjetos(projeto), id), mj = path.join(dir, 'object.json'), glb = path.join(dir, 'model.glb');
  if (!fs.existsSync(mj) || !fs.existsSync(glb)) return { id, status: 'erro', motivo: 'objeto não encontrado' };
  const meta = JSON.parse(fs.readFileSync(mj, 'utf8')); if (!(opc && opc.force) && meta.lod && meta.lod.length && fs.existsSync(path.join(dir, meta.lod[0].file))) return { id, status: 'ja-tem' };
  const buf = fs.readFileSync(glb), tris = triangulos(parseGLB(buf).json); if (tris <= MIN_TRI) return { id, status: 'pequeno', antes: tris };
  let r; try { r = await lodGLB(buf, opc); } catch (e) { return { id, status: 'erro', motivo: e.message }; }
  if (r.pular) return { id, status: 'pulado', motivo: r.pular };
  fs.writeFileSync(path.join(dir, 'model.lod1.glb'), r.glb);
  meta.lod = [{ file: 'model.lod1.glb', triangles: r.triangulos, ratio: Number(r.razao.toFixed(2)), erro: Number(r.erro.toFixed(4)) }]; fs.writeFileSync(mj, JSON.stringify(meta, null, 2) + '\n');
  return { id, status: 'gerado', antes: r.antes, depois: r.triangulos, bytes: r.glb.length };
}
/* remove SÓ o que esta ferramenta gerou (model.lod1.glb e o campo "lod"); nunca toca no model.glb */
function removerLod(projeto, id) {
  if (!idValido(id)) return { id, status: 'erro', motivo: 'id inválido' };
  const dir = path.join(dirObjetos(projeto), id), mj = path.join(dir, 'object.json'); if (!fs.existsSync(mj)) return { id, status: 'erro', motivo: 'objeto não encontrado' };
  const meta = JSON.parse(fs.readFileSync(mj, 'utf8')); const files = (meta.lod || []).map(l => l.file).filter(f => /^model\.lod\d+\.glb$/.test(f));
  for (const f of files) { const p = path.join(dir, f); if (fs.existsSync(p)) fs.unlinkSync(p); }
  if (meta.lod) { delete meta.lod; fs.writeFileSync(mj, JSON.stringify(meta, null, 2) + '\n'); }
  return { id, status: files.length ? 'removido' : 'sem-lod' };
}
module.exports = { lodGLB, parseGLB, writeGLB, triangulos, listarObjetos, gerarLod, removerLod, MIN_TRI };

if (require.main === module) (async () => {
  const args = process.argv.slice(2), pos = args.filter((a, i) => !a.startsWith('--') && !['--only', '--min'].includes(args[i - 1]));
  const projeto = path.resolve(pos[0] || process.env.NEON_PROJECT || path.join(__dirname, '..', '..', 'projects', 'neon-coast')), dir = path.join(projeto, 'assets', 'objects');
  const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : null; }, min = Number(opt('min') || 500), only = opt('only'), dry = args.includes('--dry'), force = args.includes('--force');
  let feitos = 0, pulados = 0, somaAntes = 0, somaDepois = 0, bytesLod = 0;
  for (const id of fs.readdirSync(dir).sort()) {
    if (only && !id.includes(only)) continue;
    const mj = path.join(dir, id, 'object.json'), glb = path.join(dir, id, 'model.glb'); if (!fs.existsSync(mj) || !fs.existsSync(glb)) continue;
    const meta = JSON.parse(fs.readFileSync(mj, 'utf8')); if (!force && meta.lod && meta.lod.length) continue;
    const buf = fs.readFileSync(glb), tris = triangulos(parseGLB(buf).json); if (tris <= min) continue;
    let r; try { r = await lodGLB(buf); } catch (e) { r = { pular: e.message }; }
    if (r.pular) { pulados++; console.log('pulou   ' + id + ' (' + r.pular + ')'); continue; }
    somaAntes += r.antes; somaDepois += r.triangulos; bytesLod += r.glb.length; feitos++;
    console.log((dry ? 'veria   ' : 'gerou   ') + id.padEnd(44) + String(r.antes).padStart(7) + ' -> ' + String(r.triangulos).padStart(6) + ' tri  erro ' + r.erro.toFixed(4) + '  ' + (r.glb.length / 1024).toFixed(0) + ' KB');
    if (!dry) { fs.writeFileSync(path.join(dir, id, 'model.lod1.glb'), r.glb); meta.lod = [{ file: 'model.lod1.glb', triangles: r.triangulos, ratio: Number(r.razao.toFixed(2)), erro: Number(r.erro.toFixed(4)) }]; fs.writeFileSync(mj, JSON.stringify(meta, null, 2) + '\n'); }
  }
  console.log(`${feitos} LODs (${pulados} pulados): ${somaAntes} -> ${somaDepois} triângulos (${somaAntes ? (100 * somaDepois / somaAntes).toFixed(0) : 0}%), ${(bytesLod / 1048576).toFixed(1)} MB em LODs${dry ? ' [simulação, nada gravado]' : ''}`);
})();
