// NEON ENGINE — rotas do painel "Tecnologia" do editor (/__engine/neon-*). A conferência de origem e Content-Type é do engine-api.js.
//   GET  neon-libs                       bibliotecas avaliadas (estado, licença, versão instalada) — informação, nada é instalado
//   GET  neon-lod                        objetos 3D com triângulos e LOD (listarObjetos)
//   POST neon-lod-run    { ids:[...], force? }   gera model.lod1.glb (no máximo 12 por chamada; o painel envia em lotes)
//   POST neon-lod-remove { ids:[...] }   remove SÓ os model.lodN.glb gerados e o campo "lod" (nunca toca no model.glb)
//   GET  neon-bench                      resultados de tools/bench/results (últimos 40)
// Nenhuma regra mora aqui: tools/lod-objects.js decide; este arquivo só transporta.
'use strict';
const fs = require('fs'), path = require('path');
const LOD = require(path.join(__dirname, '..', 'tools', 'lod-objects.js'));
const REPO_NODE = path.join(__dirname, '..', '..', 'node_modules');

/* estado de cada tecnologia avaliada (decisões do relatório de 07/12/2026; "pkg" = pacote npm para ler a versão instalada) */
const LIBS = [
  { nome: 'Meshoptimizer', pkg: 'meshoptimizer', licenca: 'MIT', estado: 'em-uso', onde: 'LOD de objetos em lote (aba LOD)', nota: 'Simplifica malhas offline; o jogo troca perto/longe por célula. Rollback: ?nolodveg=1.' },
  { nome: 'Prof (perfilador próprio)', pkg: null, licenca: 'próprio', estado: 'em-uso', onde: 'aba Desempenho; zonas no laço do jogo e do editor', nota: 'Substitui o Tracy (nativo, sem versão JS).' },
  { nome: 'NeonSys / NeonWasm', pkg: null, licenca: 'próprio', estado: 'em-uso', onde: 'aba Subsistemas', nota: 'Registro de subsistemas com volta automática ao legado e carregador de WebAssembly.' },
  { nome: 'Jolt Physics', pkg: 'jolt-physics', licenca: 'MIT', estado: 'spike', onde: 'npm run spike:jolt', nota: 'Custo ≈ 13–21 µs/carro (núcleo atual ≈ 10 µs); capotamento completo não demonstrado. Recomendação: não substituir o núcleo de carro; talvez só colisão 3D/ragdoll.' },
  { nome: 'Recast Navigation', pkg: 'recast-navigation', licenca: 'MIT (núcleo zlib)', estado: 'spike', onde: 'npm run spike:recast', nota: 'Navmesh de 512 m em 64 ms; 500 agentes em 1,5 ms/passo. Falta o mundo vivo voltar ao Vale do Sul e ligar prédios/vias ao navmesh.' },
  { nome: 'FastNoise Lite', pkg: null, licenca: 'MIT', estado: 'planejada', onde: 'Fase 6', nota: 'Só se a dispersão procedural de vegetação precisar. (FastNoise2 não tem versão JS.)' },
  { nome: 'Effekseer', pkg: null, licenca: 'MIT', estado: 'planejada', onde: 'Fase 6', nota: 'Efeitos de fogo/fumaça/explosão; compatibilidade com Three r128 a testar.' },
  { nome: 'Ozz Animation', pkg: null, licenca: 'zlib/MIT', estado: 'condicional', onde: 'Fase 6', nota: 'Sem build JS oficial; só se o perfil mostrar a amostragem de animação como gargalo.' },
  { nome: 'Flecs / EnTT', pkg: null, licenca: 'MIT', estado: 'descartada', onde: '—', nota: 'EnTT é só C++; o pacote JS do Flecs está parado desde 2023. Se precisar, arrays tipados próprios.' },
  { nome: 'Bullet (ammo.js)', pkg: null, licenca: 'zlib', estado: 'descartada', onde: '—', nota: 'Redundante com o Jolt; ammo.js sem atualização desde 2022.' },
  { nome: 'bgfx / Filament', pkg: null, licenca: 'BSD-2 / Apache-2', estado: 'descartada', onde: '—', nota: 'Trocariam o renderizador: reescrever terreno, céu, nuvens, oceano e pós-processamento.' },
  { nome: 'Assimp', pkg: null, licenca: 'BSD-3', estado: 'descartada', onde: '—', nota: 'O editor já importa FBX, OBJ, DAE, STL, PLY e 3DS.' },
  { nome: 'Dear ImGui / RmlUi', pkg: null, licenca: 'MIT', estado: 'descartada', onde: '—', nota: 'O editor e o HUD já são HTML.' },
  { nome: 'SDL3 / Miniaudio', pkg: null, licenca: 'zlib / MIT-0', estado: 'descartada', onde: '—', nota: 'Electron e Web Audio já cobrem janela, entrada e áudio.' },
  { nome: 'Lua / sol2', pkg: null, licenca: 'MIT', estado: 'descartada', onde: '—', nota: 'Os scripts já são JavaScript (js/custom/); uma segunda linguagem não traz ganho.' },
  { nome: 'GameNetworkingSockets', pkg: null, licenca: 'BSD-3', estado: 'adiada', onde: '—', nota: 'Nativa (UDP): o navegador não usa. Online exige antes separar simulação e imagem.' }
];
const versao = pkg => { if (!pkg) return null; try { return JSON.parse(fs.readFileSync(path.join(REPO_NODE, pkg, 'package.json'), 'utf8')).version; } catch (e) { return null; } };

module.exports = function neonApi({ root, send, body }) {
  const get = req => req.method === 'GET';
  const ids = b => (Array.isArray(b && b.ids) ? b.ids : []).filter(x => typeof x === 'string').slice(0, 12);
  async function handle(req, res, route) {
    if (get(req) && route === 'neon-libs') { send(res, 200, { ok: true, libs: LIBS.map(l => ({ ...l, versao: versao(l.pkg) })) }); return true; }
    if (get(req) && route === 'neon-lod') {
      const objects = LOD.listarObjetos(root), com = objects.filter(o => o.lod), el = objects.filter(o => o.eligible);
      send(res, 200, { ok: true, minTriangulos: LOD.MIN_TRI, objects, resumo: { total: objects.length, elegiveis: el.length, comLod: com.length, semLod: el.filter(o => !o.lod).length,
        triAntes: com.reduce((a, o) => a + o.triangles, 0), triDepois: com.reduce((a, o) => a + (o.lod.triangles || 0), 0), bytesLod: com.reduce((a, o) => a + (o.lod.bytes || 0), 0) } });
      return true;
    }
    if (req.method === 'POST' && route === 'neon-lod-run') {
      const b = (await body(req, 64 * 1024)) || {}, lista = ids(b), out = [];
      if (!lista.length) { send(res, 400, { ok: false, error: 'informe "ids" (até 12 por chamada)' }); return true; }
      for (const id of lista) out.push(await LOD.gerarLod(root, id, { force: !!b.force }));
      send(res, 200, { ok: true, results: out }); return true;
    }
    if (req.method === 'POST' && route === 'neon-lod-remove') {
      const b = (await body(req, 64 * 1024)) || {}, lista = ids(b);
      if (!lista.length) { send(res, 400, { ok: false, error: 'informe "ids" (até 12 por chamada)' }); return true; }
      send(res, 200, { ok: true, results: lista.map(id => LOD.removerLod(root, id)) }); return true;
    }
    if (get(req) && route === 'neon-bench') {
      const dir = path.join(root, 'tools', 'bench', 'results'); let files = [];
      try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 40); } catch (e) { /* sem resultados */ }
      const results = [];
      for (const { f } of files) { try { const p = path.join(dir, f); if (fs.statSync(p).size > 200 * 1024) continue; const j = JSON.parse(fs.readFileSync(p, 'utf8')); results.push({ arquivo: f, data: j.data, commit: j.commit, maquina: j.maquina, metricas: j.metricas || null, manual: j.formato === 'neon-bench-manual' ? j : undefined }); } catch (e) { /* ignora arquivo ilegível */ } }
      send(res, 200, { ok: true, results }); return true;
    }
    return false;
  }
  return handle;
};
