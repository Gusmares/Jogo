/* Micro-benchmarks dos núcleos puros (Node, sem janela nem assets). Imprime UMA linha "BENCH {json}" com métricas (todas "menor é melhor").
   Não use direto para decidir nada: rode pelo `npm run bench` (3 execuções, mediana, grava JSON em tools/bench/results/).
   Métricas:
     fisica.passo_us        custo médio de CarPhysics.step (µs) em carro sintético acelerando em reta, 120 Hz
     fisica.curva_us        idem em curva fechada com freio (mais contato e transferência de carga)
     fisica.tombamento_us   idem num capotamento forçado (regime livre da carroceria)
     mapa.json_ms           ler e fazer parse de maps/<mapa>.json (mapa do project.json)
     mapa.relevo_ms         ler e decodificar o relevo base (heightfield em base64)
     prof.zona_ns           custo de uma zona do Prof ligada (ns), e prof.zona_off_ns desligada
   O bench de renderização/densidade é outro: npx --no-install electron projects/neon-coast/tools/stress-density.js (precisa de GPU). */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const CP = require('../js/entities/car-physics-core.js');
CP.setMode('neon');
const us = (t0, n) => Number(process.hrtime.bigint() - t0) / 1000 / n;
const out = {};

/* ---- física: carro sintético (mesmo do test-car-physics --params) ---- */
const DIMS = { height: 1.5, width: 1.8, len: 4.4 };
const WHEELS = [[0.8, 1.35], [-0.8, 1.35], [0.8, -1.35], [-0.8, -1.35]].map(([x, z]) => ({ x, y: 0.33, z, r: 0.33, front: z > 0 }));
const chao = () => ({ height: 0.06, name: 'asfalto', grip: 1, rolling: 0, gx: 0, gz: 0 });
function carro(kmh) {
  const c = { x: 0, z: 0, h: 0, speed: kmh / 3.6, steer: 0, kind: 'car', len: DIMS.len, modelId: 'bench', dims: DIMS, wr: 0.33 };
  CP.create(c, WHEELS.map(w => ({ ...w })), {}, chao); return c;
}
function medir(c, passos, entrada) { const dt = CP.STEP; for (let i = 0; i < 600; i++) CP.step(c, entrada(i, c), dt, chao);   // aquecimento (JIT)
  const t0 = process.hrtime.bigint(); for (let i = 0; i < passos; i++) CP.step(c, entrada(i, c), dt, chao); return us(t0, passos); }

out['fisica.passo_us'] = medir(carro(0), 20000, () => ({ throttle: 1 }));
out['fisica.curva_us'] = medir(carro(90), 20000, (i) => ({ throttle: i % 400 < 200 ? 0.6 : 0, brake: i % 400 >= 200 ? 0.8 : 0, steer: i % 800 < 400 ? 1 : -1 }));
{ let c = carro(110); let t = 0; const dt = CP.STEP;
  /* provoca capotamento: esterço máximo em alta velocidade, em chão com grip alto */
  const t0 = process.hrtime.bigint(); let n = 0;
  for (; n < 20000; n++) { CP.step(c, { throttle: 0.5, steer: n % 600 < 300 ? 1 : -1, brake: 0 }, dt, chao); if (n % 3000 === 2999) c = carro(110); }
  out['fisica.tombamento_us'] = us(t0, n); }

/* ---- carga do mapa ---- */
{ const proj = JSON.parse(fs.readFileSync(path.join(root, 'neon.project.json'), 'utf8')), mapa = path.join(root, proj.map || 'maps/world.json');
  let t0 = process.hrtime.bigint(); const m = JSON.parse(fs.readFileSync(mapa, 'utf8')); out['mapa.json_ms'] = us(t0, 1) / 1000;
  if (m.heightfield) { const hf = path.join(root, m.heightfield);
    t0 = process.hrtime.bigint(); const h = JSON.parse(fs.readFileSync(hf, 'utf8')), b = Buffer.from(h.samples, 'base64'), dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let soma = 0; for (let i = 0; i + 1 < b.length; i += 2) soma += dv.getInt16(i, true); out['mapa.relevo_ms'] = us(t0, 1) / 1000; out._soma = soma; } }

/* ---- custo do próprio perfilador ---- */
{ const { Prof } = (() => { const vm = require('vm'), c = vm.createContext({ Math, Date, performance, JSON, Object }); vm.runInContext(fs.readFileSync(path.join(root, 'js/core/prof.js'), 'utf8') + ';this.Prof=Prof;', c); return c; })();
  const N = 200000; let t0 = process.hrtime.bigint(); for (let i = 0; i < N; i++) { Prof.begin('x'); Prof.end('x'); } out['prof.zona_off_ns'] = us(t0, N) * 1000;
  Prof.ligar(); t0 = process.hrtime.bigint(); for (let i = 0; i < N; i++) { Prof.begin('x'); Prof.end('x'); } out['prof.zona_ns'] = us(t0, N) * 1000; }

delete out._soma;
for (const k of Object.keys(out)) out[k] = Number(out[k].toFixed(3));
console.log('BENCH ' + JSON.stringify(out));
