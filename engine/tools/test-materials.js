// Biblioteca de materiais sem rede: os sites são imitados (nenhum arquivo é baixado de verdade). node engine/tools/test-materials.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), assert = require('assert');
const api = require('../app/material-api.js');

const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);
function zip(entradas) {                                                 // monta um .zip com deflate (CRC não é conferido pelo leitor)
  const locais = [], centrais = []; let pos = 0;
  for (const [nome, dados] of entradas) {
    const n = Buffer.from(nome), c = zlib.deflateRawSync(dados), l = Buffer.alloc(30), d = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(8, 10); d.writeUInt32LE(c.length, 20); d.writeUInt32LE(dados.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(pos, 42);
    locais.push(l, n, c); centrais.push(d, n); pos += 30 + n.length + c.length;
  }
  const dir = Buffer.concat(centrais), fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(entradas.length, 10); fim.writeUInt32LE(dir.length, 12); fim.writeUInt32LE(pos, 16);
  return Buffer.concat([...locais, dir, fim]);
}
const pacote = zip([['Bricks001_1K-JPG_Color.jpg', jpg], ['Bricks001_1K-JPG_NormalDX.jpg', jpg], ['Bricks001_1K-JPG_NormalGL.jpg', jpg], ['Bricks001_1K-JPG_Roughness.jpg', jpg], ['Bricks001.png', jpg]]);
const respostas = url => {
  if (url.includes('ambientcg.com/api') && url.includes('id=Bricks001')) return { foundAssets: [{ assetId: 'Bricks001', displayName: 'Bricks 001', dimensionX: 150, downloadFolders: { default: { downloadFiletypeCategories: { zip: { downloads: [{ attribute: '1K-JPG', downloadLink: 'https://ambientcg.com/get?file=Bricks001_1K-JPG.zip' }] } } } } }] };
  if (url.includes('ambientcg.com/get')) return pacote;
  if (url.includes('api.polyhaven.com/files/')) return { Diffuse: { '1k': { jpg: { url: 'https://dl.polyhaven.org/a_diff.jpg' } } }, nor_gl: { '1k': { jpg: { url: 'https://dl.polyhaven.org/a_nor.jpg' } } }, Rough: { '1k': { jpg: { url: 'https://dl.polyhaven.org/a_rough.jpg' } } } };
  if (url.includes('api.polyhaven.com/info/')) return { name: 'Red Brick 03', dimensions: [1000, 1000] };
  if (url.includes('api.polyhaven.com/assets')) return { red_brick_03: { name: 'Red Brick 03', tags: ['red'], category: 'Brick', download_count: 5 }, oak: { name: 'Oak', tags: ['wood'], download_count: 9 } };
  if (url.includes('dl.polyhaven.org')) return jpg;
  if (url.includes('struffelproductions')) return jpg;
  throw new Error('pedido inesperado ' + url);
};
const agentes = [];
global.fetch = async (url, o) => {
  agentes.push(o.headers['User-Agent']);
  const r = respostas(url);
  return { ok: true, status: 200, url, headers: { get: () => null }, json: async () => r, arrayBuffer: async () => r.buffer.slice(r.byteOffset, r.byteOffset + r.length) };
};

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-mat-'));
  let resposta; const abertos = [];
  const h = api({ root, send: (res, code, obj) => { resposta = obj; }, body: async req => req.corpo, abrirSite: u => abertos.push(u) });
  const get = async url => { await h({ method: 'GET', url: '/__engine/' + url }, {}, url.split('?')[0]); return resposta; };
  const post = async (rota, corpo) => { await h({ method: 'POST', corpo }, {}, rota); return resposta; };
  const arquivos = id => fs.readdirSync(path.join(root, 'assets/materiais', id)).sort().join(',');

  let r = await post('materials-download', { fonte: 'ambientcg', id: 'Bricks001' });
  assert.deepStrictEqual([r.material.id, r.material.metros], ['lib_bricks001', 1.5]);
  assert.strictEqual(arquivos('lib_bricks001'), 'cor.jpg,material.json,normal.jpg,rugosidade.jpg');
  r = await post('materials-download', { fonte: 'polyhaven', id: 'red_brick_03' });
  assert.strictEqual(arquivos('lib_red_brick_03'), 'cor.jpg,material.json,normal.jpg,rugosidade.jpg');
  assert.strictEqual(r.material.metros, 1);
  r = await get('materials-search?fonte=polyhaven&q=brick+red&pagina=0');
  assert.deepStrictEqual(r.itens.map(i => i.id), ['red_brick_03']);

  const solta = path.join(root, 'Piso de Pedra'); fs.mkdirSync(solta);
  for (const n of ['Stone_001_basecolor.jpg', 'Stone_001_normal.jpg', 'Stone_001_roughness.jpg', 'Stone_001_height.png', 'preview.jpg']) fs.writeFileSync(path.join(solta, n), jpg);
  r = await post('materials-import', { path: solta });
  assert.strictEqual(r.material.id, 'lib_piso_de_pedra');
  assert.deepStrictEqual(Object.keys(r.material.mapas).sort(), ['altura', 'cor', 'normal', 'rugosidade']);

  r = await post('materials-ajustes', { id: 'lib_piso_de_pedra', ajustes: { giro: 0.25, relevo: 9, rugosidade: 'x', outro: 1 } });
  assert.deepStrictEqual(r.material.ajustes, { giro: 0.25, relevo: 2 });
  r = await post('materials-import', { path: solta });
  assert.deepStrictEqual(r.material.ajustes, { giro: 0.25, relevo: 2 });            // importar de novo não perde os ajustes
  r = await post('materials-ajustes', { id: 'lib_piso_de_pedra', ajustes: {} });
  assert.strictEqual(r.material.ajustes, undefined);

  r = await post('materials-size', { id: 'lib_piso_de_pedra', metros: 4 });
  assert.strictEqual(r.material.metros, 4);
  assert.strictEqual((await get('materials')).materiais.length, 3);
  await post('materials-site', { site: 'sharetextures' });
  assert.deepStrictEqual(abertos, ['https://www.sharetextures.com/']);

  await assert.rejects(post('materials-download', { fonte: 'ambientcg', id: '../x' }), /inválido/);
  await assert.rejects(post('materials-site', { site: 'https://exemplo.com' }), /desconhecido/);
  const bom = respostas('https://ambientcg.com/api?id=Bricks001'); bom.foundAssets[0].downloadFolders.default.downloadFiletypeCategories.zip.downloads[0].downloadLink = 'https://exemplo.com/x.zip';
  const f = global.fetch; global.fetch = async (url, o) => url.includes('/api/') ? { ok: true, url, headers: { get: () => null }, json: async () => bom } : f(url, o);
  await assert.rejects(post('materials-download', { fonte: 'ambientcg', id: 'Bricks001' }), /não permitido/);
  assert.ok(agentes.every(a => a === 'NeonEngine/1.0'));

  fs.rmSync(root, { recursive: true, force: true });
  console.log('materials: ok');
})().catch(e => { console.error(e); process.exit(1); });
