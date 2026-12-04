// P9: agregador da suíte de regressão de Character Dynamics (+ regressões de carro/moto/dano/editor/interface). Roda cada `npm run <script>` em sequência, com tempo e resumo final.
//   npm run test:char-all                 (tudo)
//   node projects/neon-coast/tools/test-char-all.js --only ik,char-pose      |  --skip editor,interface      |  --fast (só Node, sem Electron)      |  --list
// Código de saída: 0 se tudo passou; 1 se alguma suíte reprovou. Uma suíte que não pôde rodar (sem assets/ do dono, sem Electron) aparece como PULOU/FALHOU conforme a saída, nunca como OK.
// Mapa dos 16 itens de QA do plano (seção 13) -> suíte que os cobre (lacunas marcadas, sem fingir cobertura) impresso no fim.
'use strict';
const { spawnSync } = require('child_process'), path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
/* [script npm, rótulo, electron?, grupo] */
const SUITES = [
  ['test:char-trace', 'CharTrace: owner/flags/replay/export', false, 'char'],
  ['test:char-collide', 'Cápsula: parede/quina/teto/degrau/rampa/FPS', false, 'char'],
  ['test:locomotion', 'Locomoção (planner)', false, 'char'],
  ['test:ik', 'IK: two-bone, foot lock, curva de contato, alvo externo de pé', false, 'char'],
  ['test:phys-rig', 'Rig físico/ragdoll/auto-colisão', false, 'char'],
  ['test:balance', 'Equilíbrio: passos, brace, queda, contrato', false, 'char'],
  ['test:interactions', 'Interações: token, perfil, 384 cancelamentos', false, 'char'],
  ['test:vehicle-interactions', 'Interações de veículo (porta/assento/moto)', false, 'char'],
  ['test:char-combat', 'Combate por contato', false, 'char'],
  ['test:char-traversal', 'Vault/mantle/cobertura', false, 'char'],
  ['test:char-live', 'Ponte char-live (jogo -> engine)', false, 'char'],
  ['test:char-perf', 'Perf/LOD/timestep/critérios (P9)', false, 'char'],
  ['test:char-studio', 'Character Studio (laboratório em Node)', false, 'engine'],
  ['test:character-api', 'API de personagem da engine', false, 'engine'],
  ['test:physics', 'Física de carro', false, 'regressão'],
  ['test:bike', 'Física de moto', false, 'regressão'],
  ['test:damage', 'Dano de veículos', false, 'regressão'],
  ['test:editor', 'Editor (selftest do NEON ENGINE)', true, 'regressão'],
  ['test:interface', 'Interface do jogo', true, 'regressão'],
  ['test:char-pose', 'Pose no jogo real: cavalinho, pés, contato com pedestre', true, 'char'],
  ['test:char-combat-game', 'Combate no jogo real', true, 'char'],
  ['test:foot-slide', 'Deslize do pé em corrida reta (jogo real)', true, 'char'],
  ['test:char-perf-game', 'Orçamento/LOD/governador no jogo real', true, 'char'],
];
const QA = [
  ['idle 60 s', 'test:char-pose (parado: pose intacta) + test:ik (idempotência 190 quadros)'],
  ['walk/run/sprint com stop/pivot', 'test:locomotion + test:char-pose (andando/correndo) + test:foot-slide'],
  ['parede/quina/teto', 'test:char-collide'],
  ['degraus 5/15/30 cm', 'test:char-collide + test:ik (escada)'],
  ['plataforma móvel', 'test:ik (C: plataforma móvel)'],
  ['salto', 'test:char-collide (landing) + test:char-traversal'],
  ['rig passivo', 'test:phys-rig'],
  ['motores', 'test:phys-rig'],
  ['perturbação', 'test:balance (variabilidade) + test:char-studio'],
  ['get-up bloqueado', 'test:phys-rig + test:balance'],
  ['maçanetas', 'test:interactions + test:vehicle-interactions (+ jogo: tools/test-vehicle-interactions-game.js, sem script npm)'],
  ['sentar', 'test:interactions'],
  ['veículo + cancelamento', 'test:vehicle-interactions (seção J) + test:interactions (K)'],
  ['ataque', 'test:char-combat + test:char-combat-game'],
  ['cobertura/armas/veículos', 'test:char-traversal + test:physics + test:bike + test:editor'],
  ['replay 30/60/120 + stress NPCs', 'test:char-trace + test:char-studio (replay) + test:char-perf-game (stress N=100)'],
];
const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i >= 0 ? (args[i + 1] || '').split(',').filter(Boolean) : null; };
const only = opt('--only'), skip = opt('--skip') || [], fast = args.includes('--fast');
const sel = SUITES.filter(s => (!only || only.some(o => s[0] === o || s[0] === 'test:' + o)) && !skip.some(o => s[0] === o || s[0] === 'test:' + o) && !(fast && s[2]));
if (args.includes('--list')) { for (const s of SUITES) console.log(s[0].padEnd(28) + (s[2] ? '[electron] ' : '           ') + s[1]); process.exit(0); }
const results = [], T0 = Date.now();
const lastLines = (s, n) => s.split(/\r?\n/).filter(l => l.trim()).slice(-n).join(' | ').slice(0, 220);
for (const [script, label, electron] of sel) {
  const t = Date.now(); process.stdout.write('> ' + script.padEnd(26) + ' ... ');
  const r = spawnSync('npm run ' + script + ' --silent', { cwd: ROOT, encoding: 'utf8', shell: true, timeout: 20 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + '\n' + (r.stderr || ''), sec = ((Date.now() - t) / 1000).toFixed(1);
  const status = r.error ? 'ERRO' : r.status === 0 ? 'OK' : 'FALHOU';
  results.push({ script, label, status, sec, tail: status === 'OK' ? '' : lastLines(out, 3), electron, code: r.status });
  console.log(status + ' (' + sec + ' s)'); if (status !== 'OK') console.log('    ' + lastLines(out, 3));
}
const ok = results.filter(r => r.status === 'OK'), ko = results.filter(r => r.status !== 'OK');
console.log('\n================ RESUMO test:char-all ================');
for (const r of results) console.log((r.status === 'OK' ? 'OK    ' : 'FALHOU') + '  ' + r.script.padEnd(26) + String(r.sec).padStart(7) + ' s  ' + r.label);
console.log('------------------------------------------------------\n' + ok.length + '/' + results.length + ' suítes passaram em ' + ((Date.now() - T0) / 1000).toFixed(0) + ' s' + (ko.length ? '; FALHARAM: ' + ko.map(k => k.script.replace('test:', '')).join(', ') : ''));
console.log('\nCobertura dos 16 itens de QA do plano (seção 13):'); for (const [item, who] of QA) console.log('  - ' + item.padEnd(34) + who);
process.exit(ko.length ? 1 : 0);
