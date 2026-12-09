// NEON ENGINE — Biblioteca de materiais PBR (rotas /__engine/materials*). Grava só em <projeto>/assets/materiais/<id>/.
// ambientCG e Poly Haven têm API pública (busca e download daqui). 3D Textures não tem API e o ShareTextures proíbe download automático:
// desses o usuário baixa no próprio site e importa o .zip ou a pasta. Os materiais dos quatro são CC0 (o ShareTextures não permite redistribuir os arquivos soltos).
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const AGENTE = { 'User-Agent': 'NeonEngine/1.0' };                       // o Poly Haven exige um nome de programa
const HOSTS = ['ambientcg.com', 'polyhaven.com', 'polyhaven.org', 'struffelproductions.com'];
const SITES = { ambientcg: 'https://ambientcg.com/', polyhaven: 'https://polyhaven.com/textures', textures3d: 'https://3dtextures.me/', sharetextures: 'https://www.sharetextures.com/' };
const MAX = 80 * 1024 * 1024, POR_PAGINA = 24;

async function baixar(url, tipo) {
  const confere = u => { const h = new URL(u); if (h.protocol !== 'https:' || !HOSTS.some(d => h.hostname === d || h.hostname.endsWith('.' + d))) throw new Error('endereço não permitido: ' + h.hostname); };
  confere(url);
  let r;
  try { r = await fetch(url, { headers: AGENTE, signal: AbortSignal.timeout(120000) }); }
  catch (e) { throw new Error('sem conexão com ' + new URL(url).hostname + ' (' + e.message + ')'); }
  confere(r.url);
  if (!r.ok) throw new Error('o site respondeu ' + r.status);
  if (+r.headers.get('content-length') > MAX) throw new Error('arquivo grande demais');
  if (tipo === 'json') return r.json();
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX) throw new Error('arquivo grande demais');
  return buf;
}

/* leitor de .zip mínimo (diretório central; métodos "guardado" e deflate) -> [{ nome, ler() }] */
function lerZip(buf) {
  let fim = buf.length - 22; while (fim >= 0 && buf.readUInt32LE(fim) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error('.zip inválido');
  const n = buf.readUInt16LE(fim + 10), out = []; let p = buf.readUInt32LE(fim + 16);
  for (let i = 0; i < n && i < 500; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('.zip inválido');
    const metodo = buf.readUInt16LE(p + 10), comp = buf.readUInt32LE(p + 20), tam = buf.readUInt32LE(p + 24), ln = buf.readUInt16LE(p + 28), le = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42), nome = buf.toString('utf8', p + 46, p + 46 + ln);
    if (!nome.endsWith('/')) out.push({ nome, ler: () => {
      if (tam > MAX) throw new Error('arquivo grande demais dentro do .zip');
      const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), dados = buf.subarray(ini, ini + comp);
      if (metodo === 0) return dados; if (metodo === 8) return zlib.inflateRawSync(dados, { maxOutputLength: MAX }); throw new Error('compressão não suportada no .zip');
    } });
    p += 46 + ln + le + lc;
  }
  return out;
}

const extensao = b => b.length > 12 && b[0] === 0xff && b[1] === 0xd8 ? '.jpg' : b.length > 12 && b.readUInt32BE(0) === 0x89504e47 ? '.png' : b.length > 12 && b.toString('ascii', 8, 12) === 'WEBP' ? '.webp' : null;
/* qual arquivo é a cor, o relevo (normal no padrão OpenGL) e a rugosidade, pelo nome */
function separar(arquivos) {
  const img = arquivos.filter(a => /\.(jpe?g|png|webp)$/i.test(a.nome) && !/__MACOSX|preview|thumb|render|sphere/i.test(a.nome));
  const nome = a => path.basename(a.nome).toLowerCase().replace(/\.\w+$/, '').replace(/[ .-]+/g, '_');
  const acha = (...rx) => { for (const r of rx) { const f = img.find(a => r.test(nome(a))); if (f) return f; } return null; };
  return {
    cor: acha(/(^|_)(color|basecolor|base_color|albedo|diffuse|diff)(_|\d|$)/, /(^|_)col(_|\d|$)/) || (img.length === 1 ? img[0] : null),
    normal: acha(/normalgl|nor_gl|normal_gl|normal_opengl/, /(^|_)(normal|norm|nor|nrm)(_(?!dx)|\d|$)/),
    rugosidade: acha(/(^|_)(roughness|rough|rgh)(_|\d|$)/),
    altura: acha(/(^|_)(displacement|disp|height)(_|\d|$)/)
  };
}
/* ajustes PBR por material (usados pelo jogo em js/world/pbr-tecnicas.js, que também completa o que faltar) */
const AJUSTES = { antiRepeticao: [0, 1], giro: [0, 1], mistura: [0, 1], triplanar: [0, 1], variacao: [0, 1], relevo: [0, 2], rugosidade: [0.4, 1.6], profundidade: [0, 20], brilho: [0.5, 3] };
const limpaAjustes = a => Object.fromEntries(Object.entries(AJUSTES).filter(([k]) => a && a[k] !== undefined && Number.isFinite(+a[k])).map(([k, [min, max]]) => [k, Math.min(max, Math.max(min, +a[k]))]));
const limpaId = s => 'lib_' + (String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50) || 'material');

module.exports = function materialApi({ root, send, body, abrirSite }) {
  const DIR = path.join(root, 'assets', 'materiais');
  const ler = id => { try { return JSON.parse(fs.readFileSync(path.join(DIR, id, 'material.json'), 'utf8')); } catch (e) { return null; } };
  const listar = () => fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(d => /^lib_[a-z0-9_]+$/.test(d)).map(ler).filter(Boolean).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) : [];

  function gravar(id, info, mapas) {                                     // mapas = { cor: Buffer, normal?: Buffer, rugosidade?: Buffer, altura?: Buffer }
    if (!mapas.cor) throw new Error('não achei a imagem de cor (color/diffuse/albedo) nesse material');
    const arquivos = {};
    for (const [canal, buf] of Object.entries(mapas)) { if (!buf) continue; const ext = extensao(buf); if (!ext) throw new Error('imagem inválida (' + canal + ')'); arquivos[canal] = canal + ext; }
    const dir = path.join(DIR, id); fs.mkdirSync(dir, { recursive: true });
    for (const canal of Object.keys(arquivos)) fs.writeFileSync(path.join(dir, arquivos[canal]), mapas[canal]);
    const antigo = ler(id), meta = Object.assign({ id, metros: 2 }, info, antigo && antigo.ajustes ? { ajustes: antigo.ajustes } : {}, { mapas: arquivos });   // baixar de novo não perde os ajustes
    fs.writeFileSync(path.join(dir, 'material.json'), JSON.stringify(meta, null, 2));
    return meta;
  }
  const metrosOk = v => Number.isFinite(+v) && +v > 0 ? Math.min(100, Math.max(0.1, Math.round(+v * 100) / 100)) : 2;

  /* ---------- busca ---------- */
  let phLista = null;
  async function buscar(fonte, q, pagina) {
    if (fonte === 'ambientcg') {
      const j = await baixar('https://ambientcg.com/api/v2/full_json?' + new URLSearchParams({ type: 'Material', q, sort: 'Popular', limit: POR_PAGINA, offset: pagina * POR_PAGINA, include: 'imageData' }), 'json');
      return { total: j.numberOfResults || 0, itens: (j.foundAssets || []).map(a => ({ id: a.assetId, nome: a.displayName || a.assetId, miniatura: a.previewImage && (a.previewImage['256-JPG-FFFFFF'] || a.previewImage['256-PNG']) })) };
    }
    if (fonte === 'polyhaven') {
      if (!phLista) phLista = Object.entries(await baixar('https://api.polyhaven.com/assets?type=textures', 'json')).sort((a, b) => (b[1].download_count || 0) - (a[1].download_count || 0));
      const termos = q.toLowerCase().split(/\s+/).filter(Boolean);
      const achados = phLista.filter(([id, a]) => { const t = [id, a.name, a.category, ...(a.tags || []), ...(a.categories || [])].join(' ').toLowerCase(); return termos.every(x => t.includes(x)); });
      return { total: achados.length, itens: achados.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA).map(([id, a]) => ({ id, nome: a.name || id, miniatura: a.thumbnail_url })) };
    }
    throw new Error('fonte desconhecida');
  }
  /* ---------- download (1K JPG) ---------- */
  async function instalar(fonte, ext) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(ext || '')) throw new Error('material inválido');
    if (fonte === 'ambientcg') {
      const j = await baixar('https://ambientcg.com/api/v2/full_json?' + new URLSearchParams({ id: ext, include: 'downloadData,dimensionsData' }), 'json');
      const a = (j.foundAssets || [])[0]; if (!a) throw new Error('material não encontrado');
      const lista = a.downloadFolders?.default?.downloadFiletypeCategories?.zip?.downloads || [], d = lista.find(x => x.attribute === '1K-JPG') || lista.find(x => x.attribute === '1K-PNG');
      if (!d) throw new Error('esse material não tem versão 1K');
      const m = separar(lerZip(await baixar(d.downloadLink)));
      return gravar(limpaId(ext), { nome: a.displayName || ext, fonte: 'ambientCG', origem: 'https://ambientcg.com/a/' + ext, metros: metrosOk(a.dimensionX / 100) }, { cor: m.cor?.ler(), normal: m.normal?.ler(), rugosidade: m.rugosidade?.ler(), altura: m.altura?.ler() });
    }
    if (fonte === 'polyhaven') {
      const [arq, info] = await Promise.all([baixar('https://api.polyhaven.com/files/' + ext, 'json'), baixar('https://api.polyhaven.com/info/' + ext, 'json')]);
      const url = rx => { const k = Object.keys(arq).find(k => rx.test(k)), r = k && arq[k]['1k']; return r && (r.jpg || r.png)?.url; };
      const pega = async u => u ? baixar(u) : null;
      const [cor, normal, rugosidade, altura] = await Promise.all([url(/^(diffuse|diff|color|col|col_?0?1|albedo)$/i), url(/^nor_gl$/i), url(/^rough(ness)?$/i), url(/^(displacement|disp|height)$/i)].map(pega));
      return gravar(limpaId(ext), { nome: info.name || ext, fonte: 'Poly Haven', origem: 'https://polyhaven.com/a/' + ext, metros: metrosOk(info.dimensions?.[0] / 1000) }, { cor, normal, rugosidade, altura });
    }
    throw new Error('fonte desconhecida');
  }
  /* ---------- importar do computador (.zip, pasta ou uma imagem) ---------- */
  function importar(origem) {
    if (typeof origem !== 'string' || !fs.existsSync(origem)) throw new Error('escolha o .zip ou a pasta do material');
    let arquivos;
    if (fs.statSync(origem).isDirectory()) {
      const varre = (dir, nivel) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (nivel < 2 ? varre(path.join(dir, e.name), nivel + 1) : []) : [{ nome: path.join(dir, e.name), ler: () => { const f = path.join(dir, e.name); if (fs.statSync(f).size > MAX) throw new Error('imagem grande demais'); return fs.readFileSync(f); } }]);
      arquivos = varre(origem, 0).slice(0, 500);
    } else {
      if (fs.statSync(origem).size > MAX) throw new Error('arquivo grande demais (máximo 80 MB)');
      arquivos = /\.zip$/i.test(origem) ? lerZip(fs.readFileSync(origem)) : [{ nome: origem, ler: () => fs.readFileSync(origem) }];
    }
    const m = separar(arquivos), nome = path.basename(origem).replace(/\.(zip|jpe?g|png|webp)$/i, '');
    return gravar(limpaId(nome), { nome, fonte: 'Importado' }, { cor: m.cor?.ler(), normal: m.normal?.ler(), rugosidade: m.rugosidade?.ler(), altura: m.altura?.ler() });
  }

  return async function handle(req, res, route) {
    if (!route.startsWith('materials')) return false;
    if (req.method === 'GET' && route === 'materials') send(res, 200, { ok: true, materiais: listar() });
    else if (req.method === 'GET' && route === 'materials-search') {
      const u = new URL(req.url, 'http://x').searchParams;
      send(res, 200, Object.assign({ ok: true, porPagina: POR_PAGINA }, await buscar(u.get('fonte'), String(u.get('q') || '').slice(0, 80), Math.max(0, Math.min(200, +u.get('pagina') | 0)))));
    } else if (req.method === 'POST') {
      const b = await body(req, 16 * 1024);
      if (route === 'materials-download') send(res, 200, { ok: true, material: await instalar(b.fonte, b.id) });
      else if (route === 'materials-import') send(res, 200, { ok: true, material: importar(b.path) });
      else if (route === 'materials-size') {
        const m = /^lib_[a-z0-9_]+$/.test(b.id || '') && ler(b.id); if (!m) throw new Error('material não encontrado');
        m.metros = metrosOk(b.metros); fs.writeFileSync(path.join(DIR, b.id, 'material.json'), JSON.stringify(m, null, 2)); send(res, 200, { ok: true, material: m });
      } else if (route === 'materials-ajustes') {
        const m = /^lib_[a-z0-9_]+$/.test(b.id || '') && ler(b.id); if (!m) throw new Error('material não encontrado');
        const aj = limpaAjustes(b.ajustes); if (Object.keys(aj).length) m.ajustes = aj; else delete m.ajustes;   // vazio = voltar ao padrão
        fs.writeFileSync(path.join(DIR, b.id, 'material.json'), JSON.stringify(m, null, 2)); send(res, 200, { ok: true, material: m });
      } else if (route === 'materials-site') {
        if (!SITES[b.site]) throw new Error('site desconhecido');
        if (abrirSite) abrirSite(SITES[b.site]);
        send(res, 200, { ok: true, url: SITES[b.site], aberto: !!abrirSite });
      } else return false;
    } else return false;
    return true;
  };
};
Object.assign(module.exports, { lerZip, separar, limpaId });
