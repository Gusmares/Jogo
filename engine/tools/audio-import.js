// NEON ENGINE — importa os sons do mod "Soundize" (GTA SA) para projects/neon-coast/assets/audio/ + manifest.json.
// Uso: node engine/tools/audio-import.js "<pasta do mod Soundize>" [--refazer]
// Só lê o mod (nada dele é executado). Precisa do ffmpeg no PATH (sons de ambiente em Vorbis).
// Se o manifest.json já existe, as escolhas feitas nele são mantidas; --refazer volta ao mapeamento padrão.
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const F = require('./fsb5');

const args = process.argv.slice(2), modDir = args.find(a => !a.startsWith('--'));
const outI = args.indexOf('--saida');
const OUT = path.resolve(outI >= 0 ? args[outI + 1] : path.join(__dirname, '../../projects/neon-coast/assets/audio'));
const BANKS = {
  carro: '(extras)/Soundize Vehicles Example/Blista Compact Sound/ks_toyota_ae86.bank',
  comum: 'modloader/Soundize/base/common.bank',
  amb: 'modloader/Soundize Ambient Sounds/Ambient.bank'
};

/* ---------- o que importar: [arquivo de saída (sem extensão), banco, nome da amostra] ---------- */
const files = [];
const add = (out, bank, sample) => { files.push([out, bank, sample]); return out; };
const car = (out, s) => add(out, 'carro', s), com = (out, s) => add(out, 'comum', s), amb = (out, s) => add(out, 'amb', s);
const series = (fn, out, names) => names.map((n, i) => fn(out + '_' + (i + 1), n));

const motor = {          // o número no nome da amostra é o giro (rpm) em que ela foi gravada
  acelerando: [['idle_1029', 1029], ['idle_2705', 2705], ['3472b_back', 3472], ['4905a', 4905], ['5490a', 5490], ['back_7348a', 7348]].map(([s, rpm]) => ({ arquivo: car('motor/acelerando_' + rpm + 'rpm', s), rpm })),
  solto: [['offlow_mix', 2400], ['4360_off', 4360], ['6459a_off', 6459]].map(([s, rpm]) => ({ arquivo: car('motor/solto_' + rpm + 'rpm', s), rpm }))
};

const S = (grupo, volume, arquivos, descricao) => ({ grupo, volume, arquivos: [].concat(arquivos), descricao });
const sons = {
  'motor.partida': S('motor', 1, [], 'Partida ao entrar no carro (o mod não tem; coloque um arquivo aqui)'),
  'motor.marcha_sobe': S('motor', 0.7, car('motor/marcha_sobe', 'gearupEXT'), 'Troca de marcha para cima'),
  'motor.marcha_desce': S('motor', 0.7, car('motor/marcha_desce', 'geardnEXT'), 'Redução de marcha'),
  'motor.estouro': S('motor', 0.55, series(car, 'motor/estouro_escape', ['backfireEXT_3', 'backfireEXT_7', 'backfireEXT_9', 'backfireEXT_10', 'backfireEXT_6']), 'Estouro no escapamento ao tirar o pé (esportivos)'),
  'motor.cambio_re': S('motor', 0.3, car('motor/ronco_cambio', 'transmission'), 'Ronco do câmbio (marcha à ré), em loop'),

  'pneu.derrapagem': S('pneus', 0.85, car('pneus/derrapagem', 'skid_ext_mono'), 'Freada e derrapagem no asfalto, em loop'),
  'pneu.fritando': S('pneus', 0.85, car('pneus/fritando', 'Skid'), 'Pneu fritando (arrancada) e drift, em loop'),
  'pneu.chiado': S('pneus', 0.5, series(com, 'pneus/chiado', ['tyre_screw1_a', 'tyre_screw2_a', 'tyre_screw3_a']), 'Chiado no começo de uma derrapagem'),
  'pneu.rolando': S('pneus', 0.35, car('pneus/rolando_asfalto', 'tyre_rolling'), 'Pneu rolando no asfalto, em loop'),
  'pneu.terra': S('pneus', 0.55, com('pneus/rolando_grama', 'grass_stereo'), 'Rodando fora do asfalto (terra/grama), em loop'),
  'pneu.areia': S('pneus', 0.55, com('pneus/rolando_areia', 'sand'), 'Rodando na areia, em loop'),
  'pneu.lama': S('pneus', 0.55, com('pneus/rolando_lama', 'dirt_full'), 'Rodando na lama, em loop'),
  'pneu.estoura': S('pneus', 0.9, car('pneus/pneu_estoura', 'tyre_explosion'), 'Roda arrancada / pneu estourando'),
  'pneu.sem_roda': S('pneus', 0.6, car('pneus/pneu_arrastando', 'flat_tyre_mono'), 'Andando sem uma roda, em loop'),

  'batida.leve': S('batidas', 0.6, series(com, 'batidas/leve', ['cone1', 'cone2']), 'Encostão'),
  'batida.media': S('batidas', 0.85, series(com, 'batidas/media', ['car_hit', 'car_hit_2', 'hit']), 'Batida média'),
  'batida.forte': S('batidas', 1, series(com, 'batidas/forte', ['crash2', 'crash3']), 'Batida forte'),
  'batida.metal': S('batidas', 0.5, series(com, 'batidas/metal', ['wrench1_a', 'wrench2_a', 'wrench3_b', 'wrench4_b']), 'Metal rangendo/peças (junto da batida forte)'),
  'batida.raspando': S('batidas', 0.7, com('batidas/raspando', 'scrape3'), 'Raspando na parede ou em outro carro, em loop'),

  'carro.porta_abre': S('carro', 0.8, car('carro/porta_abre', 'door_open'), 'Porta abrindo'),
  'carro.porta_fecha': S('carro', 0.9, car('carro/porta_fecha', 'door_close'), 'Porta fechando'),
  'carro.buzina': S('carro', 0.75, car('carro/buzina', 'horn'), 'Buzina (tecla E), em loop'),
  'carro.vento': S('carro', 0.4, car('carro/vento', 'wind'), 'Vento em alta velocidade, em loop'),
  'carro.lataria': S('carro', 0.35, com('carro/lataria_tremendo', 'bodywork_light'), 'Lataria tremendo fora do asfalto, em loop'),

  'arma.pistol': S('armas', 1, [], 'Tiro de pistola/SMG (o mod não tem; vazio = som sintetizado)'),
  'arma.rifle': S('armas', 1, [], 'Tiro de fuzil/escopeta (o mod não tem; vazio = som sintetizado)'),
  'passos': S('passos', 1, [], 'Passos do jogador (o mod não tem)'),

  'ambiente.transito_leve': S('ambiente', 0.6, amb('ambiente/cidade/transito_leve', 'traffic_low'), 'Fundo da cidade à noite, em loop'),
  'ambiente.transito_medio': S('ambiente', 0.6, amb('ambiente/cidade/transito_medio', 'traffic_medium'), 'Fundo da cidade de dia, em loop'),
  'ambiente.multidao': S('ambiente', 0.35, amb('ambiente/cidade/multidao', 'crowd_low'), 'Murmúrio de gente (cidade de dia, praia), em loop'),
  'ambiente.ondas': S('ambiente', 0.9, amb('ambiente/praia/ondas', 'heavy_shoreline_waves_1'), 'Mar quebrando, em loop'),
  'ambiente.gaivotas': S('ambiente', 0.45, [...series(amb, 'ambiente/praia/gaivotas_bando', ['seagulls_flock_1b']), ...series(amb, 'ambiente/praia/gaivota', ['seagull_flock_distant_1a', 'seagull_flock_distant_1b', 'seagull_flock_distant_1e', 'seagull_flock_distant_1g'])], 'Gaivotas perto do mar, de dia'),
  'ambiente.vento': S('ambiente', 0.45, amb('ambiente/natureza/vento', 'wind_ambience_1a'), 'Vento em campo aberto, em loop'),
  'ambiente.arvores': S('ambiente', 0.35, amb('ambiente/natureza/vento_nas_arvores', 'tree_wind_1a'), 'Vento nas folhas, em loop'),
  'ambiente.passaros': S('ambiente', 0.35, [...series(amb, 'ambiente/natureza/pardal', ['bird_house_sparrow_1a', 'bird_house_sparrow_2a', 'bird_house_sparrow_3a', 'bird_house_sparrow_5a']), ...series(amb, 'ambiente/natureza/rolinha', ['bird_mourning_dove_1a', 'bird_mourning_dove_3a'])], 'Pássaros de dia'),
  'ambiente.grilos': S('ambiente', 0.35, amb('ambiente/noite/grilos', 'insect_cricket_5a'), 'Grilos à noite, em loop'),
  'ambiente.corujas': S('ambiente', 0.35, series(amb, 'ambiente/noite/coruja', ['bird_great_horned_owl_1a', 'bird_western_screech_owl_1a', 'bird_barn_owl_1a']), 'Corujas à noite, fora da cidade')
};

const geral = { volume: 0.9, motor: 0.5, pneus: 0.55, batidas: 0.85, carro: 0.7, armas: 0.8, passos: 0.5, ambiente: 0.4 };
/* um só motor gravado (4 cilindros): as categorias mudam afinação, filtro e volume */
const P = (pitch, volume, filtro, rpmMax, estouros, buzina) => ({ pitch, volume, filtro, rpmMax, estouros, buzina });
const perfis = {
  popular: P(1, 0.9, 6500, 6600, 0, 1), rebaixado: P(0.95, 1.1, 0, 7000, 0.45, 1.05), esportivo: P(1.12, 1.15, 0, 7350, 0.55, 0.95),
  muscle: P(0.72, 1.2, 3800, 6600, 0.2, 0.85), utilitario: P(0.82, 1, 4200, 5600, 0, 0.82), pesado: P(0.5, 1.25, 1800, 4800, 0, 0.6),
  moto: P(1.38, 0.95, 0, 7350, 0.25, 1.35), moto_pequena: P(1.65, 0.7, 5200, 5600, 0, 1.5)
};
/* a primeira expressão que casar com o id do modelo escolhe o perfil; sem nenhuma: moto/pesado pelo tipo, senão "popular" */
const veiculos = [
  ['moto_pequena', 'biz|faggio|pizzaboy|scooter'],
  ['pesado', 'bus|onibus|caminhao|coach|firetruk|firela|linerun|petro|rdtrain|dumper|dozer|cement|trash|packer|flatbed|barracks|dft30|yankee|mule|benson|boxville|boxburg|mrwhoop|sweeper|tractor|rhino|towtruck|securica'],
  ['moto', 'moto|bf400|fcr900|freeway|nrg500|pcj600|sanchez|copbike|quad'],
  ['rebaixado', '^baixo_|^fla_'],
  ['esportivo', 'infernus|bullet|cheetah|turismo|banshee|comet|supergt|zr350|jester|elegy|sultan|flash|uranus|euros|buffalo|alpha|hotring|hotrin|audi|windsor'],
  ['muscle', 'sabre|phoenix|buccanee|clover|tampa|voodoo|slamvan|blade|picador|hotknife|hermes|remingtn|broadway|savanna'],
  ['utilitario', 'suv|trailblazer|toyota|picape|saveiro|bobcat|sadler|sadlshit|walton|landstal|huntley|patriot|rancher|rnchlure|mesa|sandking|monster|burrito|pony|rumpo|moonbeam|camper|journey|ambulan|enforcer|swatvan|fbitruck|fbiranch|newsvan|topfun|hotdog|yosemite']
].map(([perfil, modelos]) => ({ perfil, modelos }));

/* ---------- extração ---------- */
/* ganho que leva cada arquivo ao mesmo volume médio (-14 dBFS), medido nos trechos com som */
function levelGain(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '22050', '-f', 'f32le', '-'], { maxBuffer: 1e9 });
  const n = raw.length >> 2, blocks = [];
  let peak = 0;
  for (let i = 0; i < n; i += 1102) {
    let sum = 0; const end = Math.min(n, i + 1102);
    for (let j = i; j < end; j++) { const v = raw.readFloatLE(j * 4); sum += v * v; peak = Math.max(peak, Math.abs(v)); }
    blocks.push(Math.sqrt(sum / (end - i)));
  }
  const top = Math.max(...blocks), loud = blocks.filter(v => v > top * 0.15);
  const rms = Math.sqrt(loud.reduce((a, v) => a + v * v, 0) / (loud.length || 1));
  return { ganho: +Math.max(0.1, Math.min(14, Math.pow(10, -14 / 20) / (rms || 1), 1.6 / (peak || 1))).toFixed(2), segundos: +(n / 22050).toFixed(2) };
}

function main() {
  if (!modDir || !fs.existsSync(path.join(modDir, BANKS.comum))) {
    console.error('Uso: node engine/tools/audio-import.js "<pasta do mod Soundize>" [--refazer]  (não achei ' + BANKS.comum + ')');
    process.exit(1);
  }
  const banks = {}, arquivos = {}, ext = {}, missing = [];
  for (const [out, key, name] of files) {
    if (ext[out]) continue;
    const file = path.join(modDir, BANKS[key]);
    if (!fs.existsSync(file)) { missing.push(out); continue; }
    const bank = banks[key] || (banks[key] = F.readBank(file));
    const sample = bank.samples.find(s => s.name === name);
    if (!sample) { missing.push(out + ' (' + name + ')'); continue; }
    const r = F.extract(bank, sample);
    ext[out] = out + r.ext;
    const dest = path.join(OUT, ext[out]);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, r.data);
    arquivos[ext[out]] = { ...levelGain(dest), origem: path.basename(BANKS[key]) + '#' + name };
  }
  const resolve = out => ext[out];
  for (const list of Object.values(motor)) for (let i = list.length - 1; i >= 0; i--) { list[i].arquivo = resolve(list[i].arquivo); if (!list[i].arquivo) list.splice(i, 1); }
  for (const s of Object.values(sons)) s.arquivos = s.arquivos.map(resolve).filter(Boolean);

  let manifest = { versao: 1, origem: 'Soundize 06-26 (Junior_Djjr, MixMods) — uso local; ver LEIAME.txt', geral, motor, sons, perfis, veiculos, arquivos };
  const mf = path.join(OUT, 'manifest.json');
  if (fs.existsSync(mf) && !args.includes('--refazer')) {
    const old = JSON.parse(fs.readFileSync(mf, 'utf8'));
    manifest = { ...manifest, ...old, sons: { ...sons, ...old.sons }, arquivos: { ...old.arquivos, ...arquivos } };
    console.log('manifest.json já existia: mapeamento mantido (use --refazer para o padrão).');
  }
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 1));
  fs.writeFileSync(path.join(OUT, 'LEIAME.txt'), [
    'Sons importados por engine/tools/audio-import.js do mod "Soundize" (Junior_Djjr, MixMods.com.br).',
    'Link oficial: https://www.mixmods.com.br/2025/06/soundize/',
    'A licença do mod pede contato com o autor para uso em projeto e proíbe redistribuição desatualizada.',
    'Os nomes das amostras indicam conteúdo de terceiros (ex.: ks_toyota_ae86, do jogo Assetto Corsa/Kunos).',
    'NÃO publique nem distribua um executável com estes arquivos sem autorização.', ''].join('\r\n'));
  console.log(Object.keys(arquivos).length + ' arquivos em ' + OUT + (missing.length ? '\nFaltando: ' + missing.join(', ') : ''));
}
main();
