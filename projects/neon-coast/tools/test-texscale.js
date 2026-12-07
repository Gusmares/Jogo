/* Teste do contrato de escala das texturas PBR do mundo (TEXSCALE em js/world/solo-pbr.js) em node puro: vm sem THREE/DOM.  npm run test:texscale
   Cobre: bloco TEXSCALE carrega sem THREE/DOM; padrão 3, `?texscale=N` (1..4, fora da faixa prende, lixo = padrão); N=1 reproduz EXATAMENTE as constantes antigas (metros por tile,
   multiplicadores de uv e strings GLSL) e desliga a camada de detalhe; metros por material em N=3 (~3x; rocha e pavimentos 2x por terem pedras de tamanho físico; remendo de asfalto
   fica em 1x para casar com as marcações das vias); tabelas completas e coerentes; fonte dos shaders sem os números mágicos antigos (todas as escalas vêm de TEXSCALE); chaves de cache
   atualizadas; anisotropia >= 8 nas texturas de chão; camada de detalhe com razão 5..8 e sem sampler novo no terreno. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const raiz = path.join(__dirname, '..');
const solo = fs.readFileSync(path.join(raiz, 'js', 'world', 'solo-pbr.js'), 'utf8');
const plac = fs.readFileSync(path.join(raiz, 'js', 'world', 'placements.js'), 'utf8');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const perto = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

const m = /\/\* TEXSCALE:INICIO[\s\S]*?\/\* TEXSCALE:FIM \*\//.exec(solo);
ok(!!m, 'bloco TEXSCALE:INICIO/FIM encontrado em solo-pbr.js');
if (!m) { console.error('texscale: ' + (total - falhas) + '/' + total); process.exit(1); }
const carregar = busca => {
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Array, Map, Set, console, ...(busca === undefined ? {} : { location: { search: busca } }) });
  return vm.runInContext(m[0] + ';TEXSCALE', ctx, { filename: 'texscale-bloco.js' });
};

/* ---------- carga e flag ---------- */
{
  const T = carregar('');
  ok(T.n === 3 && T.ativo === true && T.PADRAO === 3, 'padrão: texscale=3 e ativo');
  ok(carregar(undefined).n === 3, 'sem location (node/editor sem janela): padrão 3');
  ok(carregar('?texscale=1').n === 1 && carregar('?texscale=1').ativo === false, '?texscale=1 desliga (comportamento antigo)');
  ok(carregar('?x=1&texscale=2').n === 2 && carregar('?x=1&texscale=2&y=2').n === 2, 'lê o parâmetro no meio da query');
  ok(carregar('?texscale=2.5').n === 2.5, 'aceita fracionário');
  ok(carregar('?texscale=9').n === 4, 'acima do máximo prende em 4');
  ok(carregar('?texscale=0.2').n === 1 && carregar('?texscale=-3').n === 1, 'abaixo do mínimo prende em 1');
  ok(carregar('?texscale=abc').n === 3 && carregar('?texscale=').n === 3, 'lixo/vazio volta ao padrão');
  ok(carregar('?texscale=4').mult('grama') === 4, 'N=4: material de peso 1 cresce 4x');
}

/* ---------- N=1 = antigo, exatamente ---------- */
{
  const T = carregar('?texscale=1');
  const antigo = { grama: [4.2, '4.20000'], terra: [3.8, '3.80000'], rocha: [1.5, '1.50000'], celulas: [1.45, '1.45000'], pacote: [.48, '0.48000'], falesia: [.26, '0.26000'], areia: [.5, '0.50000'], estrada: [.19, '0.19000'], asfaltoEmenda: [.25, '0.25000'] };
  for (const [nome, [v, str]] of Object.entries(antigo)) {
    ok(T.mult(nome) === 1, 'N=1: mult(' + nome + ') = 1');
    ok(T.sobre(nome, v) === v, 'N=1: sobre(' + nome + ') devolve o uv antigo');
    ok(T.glsl(nome, v) === str, 'N=1: glsl(' + nome + ') = constante antiga ' + str);
  }
  ok(perto(T.metros('grama'), 10 / 4.2) && perto(T.metros('terra'), 10 / 3.8) && perto(T.metros('rocha'), 10 / 1.5), 'N=1: metros por tile do terreno = 10/uv antigo');
  ok(perto(T.metros('estrada'), 1 / .19) && perto(T.metros('pacote'), 1 / .48) && perto(T.metros('areia'), 2), 'N=1: estrada 5,26 m, pacote 2,08 m, areia 2 m');
  ok(T.metros('pbr_calcada') === 3 && T.metros('pbr_paralelo_ocre') === 2 && T.metros('pbr_brita') === 2, 'N=1: objetos do editor com os metros antigos de MAP_SURFACES');
}

/* ---------- N=3: ~3x ---------- */
{
  const T = carregar('');
  ok(perto(T.metros('grama'), 10 / 4.2 * 3) && perto(T.metros('terra'), 10 / 3.8 * 3), 'N=3: grama ~7,1 m e terra ~7,9 m (3x)');
  ok(T.metros('grama') / (10 / 4.2) >= 2.9 && T.metros('areia') / 2 >= 2.9 && T.metros('pacote') / (1 / .48) >= 2.9, 'N=3: grama/areia/pacote crescem >= 2,9x');
  ok(perto(T.mult('estrada'), 2.6) && perto(T.mult('estradaBarro'), 2.6), 'N=3: pista de terra 2,6x (as pedras do cascalho já parecem grandes a 3x)');
  ok(perto(T.mult('rocha'), 2) && perto(T.mult('falesia'), 2), 'N=3: rocha e falésia 2x (tiles já grandes)');
  ok(perto(T.mult('pbr_calcada'), 2) && perto(T.mult('pbr_paralelo_ocre'), 2) && perto(T.mult('pbr_paralelo_cinza'), 2), 'N=3: calçada/paralelepípedo 2x (pedras de tamanho físico)');
  ok(T.mult('pbr_brita') === 3 && T.mult('pbr_areia_pedras') === 3 && T.mult('pbr_solo_musgo') === 3, 'N=3: brita/areia com pedras/solo com musgo 3x');
  ok(T.mult('asfaltoEmenda') === 1 && T.mult('asfaltoEmenda') === carregar('?texscale=4').mult('asfaltoEmenda'), 'remendo de asfalto sempre 1x (casa com o atlas das vias)');
  ok(T.mult('desconhecido') === 3, 'material fora da tabela usa peso 1');
  ok(T.sobre('grama', 4.2) < 4.2 && perto(T.sobre('grama', 4.2), 1.4), 'uv novo da grama = 4.2/3');
  ok(T.glsl('grama', 4.2) === '1.40000', 'glsl da grama em N=3');
  ok(T.metros('celulas') > 10 / 1.45 * 2 && T.metros('celulas') < 10 / 1.45 * 3, 'células da mistura estocástica crescem menos que o tile (2,3x)');
}

/* ---------- tabelas ---------- */
{
  const T = carregar('');
  const bk = Object.keys(T.BASE), pk = Object.keys(T.PESO);
  ok(bk.length === pk.length && bk.every(k => pk.includes(k)), 'BASE e PESO têm as mesmas chaves');
  ok(pk.every(k => T.PESO[k] >= 0 && T.PESO[k] <= 1), 'pesos em [0,1]');
  ok(bk.every(k => T.BASE[k] > 0 && Number.isFinite(T.BASE[k])), 'metros base finitos e positivos');
  for (const k of bk) { let a = 0; for (const n of [1, 2, 3, 4]) { const mu = carregar('?texscale=' + n).metros(k); ok(mu >= a - 1e-12, 'metros(' + k + ') não decresce com N'); a = mu; } }
  ok(T.DETALHE.razao >= 5 && T.DETALHE.razao <= 8, 'tile de detalhe a 1/5..1/8 do macro');
  ok(T.DETALHE.albedo > 0 && T.DETALHE.albedo < 1 && T.DETALHE.normal > 0 && T.DETALHE.normal < 1, 'detalhe leve (força < 1)');
  ok(T.DETALHE.perto[0] < T.DETALHE.perto[1] && T.DETALHE.perto[1] <= 40, 'fade do detalhe por distância (m) e curto');
  ok(/MAP_SURFACES/.test(plac) && ['pbr_calcada', 'pbr_paralelo_ocre', 'pbr_paralelo_cinza', 'pbr_pedra_arredondada', 'pbr_pedra_terra', 'pbr_pedra_escura', 'pbr_areia_pedras', 'pbr_brita', 'pbr_solo_musgo'].every(k => k in T.BASE), 'todas as superfícies pbr_* do editor estão na tabela');
  // os metros base batem com os de MAP_SURFACES em placements.js
  for (const k of Object.keys(T.BASE).filter(k => k.startsWith('pbr_'))) {
    const mm = new RegExp(k + ':\\s*\\{[^}]*metros:\\s*([0-9.]+)').exec(plac);
    ok(mm && Number(mm[1]) === T.BASE[k], 'metros base de ' + k + ' = MAP_SURFACES (' + (mm && mm[1]) + ')');
  }
}

/* ---------- fonte: nada de número mágico antigo, tudo via TEXSCALE ---------- */
{
  const velhos = ['vUv*4.2', 'vUv*3.8', 'vUv*1.5', 'vUv*1.45', 'sandWorld.xz*.48', 'sandWorld.xz*.26', 'sandWorld.xz*.50', 'estradaMundo.xz*.19', 'estradaMundo.xz*.25'];
  for (const v of velhos) ok(!solo.includes(v), 'solo-pbr.js sem o literal antigo ' + v);
  ok(solo.includes("TEXSCALE.glsl('grama',4.2)") && solo.includes("TEXSCALE.glsl('estrada',.19)") && solo.includes("TEXSCALE.glsl('areia',.5)") && solo.includes("TEXSCALE.glsl('pacote',.48)"), 'escalas do terreno/estrada/areia/pacote via TEXSCALE.glsl');
  ok(solo.includes('neon-solo-pbr-costa-v13') && !solo.includes('neon-solo-pbr-costa-v12'), 'cache key do terreno atualizada (v12 -> v13)');
  ok(solo.includes('neon-estrada-terreno-v10') && !solo.includes('neon-estrada-terreno-v9'), 'cache key da estrada atualizada (v9 -> v10: lote 1 das pistas modulares, atributo estradaPista)');
  ok(/'-ts'\+TEXSCALE\.n/.test(solo), 'cache key inclui o N do texscale');
  ok(!/relevo\.anisotropy=4/.test(solo), 'altura do chão com anisotropia 8 (não 4)');
  ok(/anisotropy=8/.test(solo.slice(solo.indexOf('function digitalizado'), solo.indexOf('function terreno'))), 'digitalizado(): anisotropia 8');
  // o detalhe do terreno não cria sampler novo (unidades de textura no limite): só usa os já declarados
  const terr = solo.slice(solo.indexOf('const DET_SOLO_GLSL'), solo.indexOf('const DET_ESTRADA_GLSL'));
  ok(!/uniform\s+sampler2D/.test(terr), 'detalhe do terreno/areia sem sampler novo');
  ok(/mapTexelToLinear/.test(terr) && /detMediaG/.test(terr) && /detMediaA/.test(terr), 'detalhe do terreno/areia é razão cor/média (neutro)');
  ok(/TEXSCALE\.ativo/.test(plac) && /TEXSCALE\.mult\(p\.mat\)/.test(plac), 'placements.js: tile dos objetos PBR do editor via TEXSCALE.mult');
  ok(/detalheAsfalto/.test(plac), 'placements.js: grão de asfalto nas vias');
  ok(/mediaLinear/.test(solo) && /detalheObjeto/.test(solo), 'média linear e detalhe de objeto exportados por soloPBR');
}

/* ---------- sintaxe ---------- */
for (const f of ['js/world/solo-pbr.js', 'js/world/placements.js', 'tools/capture-texscale.js', 'tools/test-texscale.js']) {
  try { new vm.Script(fs.readFileSync(path.join(raiz, f), 'utf8').replace(/^#!.*/, ''), { filename: f }); ok(true, ''); } catch (e) { ok(false, f + ' com erro de sintaxe: ' + e.message); }
}

console.log('texscale: ' + (total - falhas) + '/' + total + (falhas ? ' — ' + falhas + ' FALHAS' : ' ok'));
process.exit(falhas ? 1 : 0);
