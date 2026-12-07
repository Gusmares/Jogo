/* SPIKE Fase 4 — Recast/Detour (WASM) em Node, SEM tocar no jogo. Gera um navmesh de pedestres a partir do relevo REAL do mapa atual
   (maps/vale-do-sul-height.json) e mede: tempo de geração, polígonos, 1000 consultas de caminho e o custo de uma multidão (Detour Crowd).
   Uso: node engine/spikes/recast-navmesh.mjs [--size 512] [--agents 200]    Imprime "BENCH {json}" (menor é melhor, salvo *_ok e *_n). */
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
import { init, NavMeshQuery, Crowd } from 'recast-navigation'; import { generateSoloNavMesh } from 'recast-navigation/generators';
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'projects', 'neon-coast');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? Number(process.argv[i + 1]) : d; };
const TAM = arg('size', 512), NAG = arg('agents', 200), out = {};
const t0 = performance.now(); await init(); out['recast.carga_wasm_ms'] = performance.now() - t0;

/* relevo: uint16 big-endian, altura = min + v * (max-min)/65535 (mesma conta de js/world/terrain.js) */
const h = JSON.parse(fs.readFileSync(path.join(raiz, 'maps/vale-do-sul-height.json'), 'utf8')), buf = Buffer.from(h.samples, 'base64'), W = h.width, Hh = h.height, escala = (h.max - h.min) / 65535;
const alt = (i, j) => h.min + buf.readUInt16BE((j * W + i) * 2) * escala;
/* janela de TAM m com mais terra firme (>2 m) e menos penhasco */
const n = Math.round(TAM / h.step); let melhor = null;
for (let j0 = 0; j0 + n < Hh; j0 += 32) for (let i0 = 0; i0 + n < W; i0 += 32) { let terra = 0, tot = 0; for (let j = j0; j < j0 + n; j += 4) for (let i = i0; i < i0 + n; i += 4) { tot++; if (alt(i, j) > 2) terra++; } if (!melhor || terra / tot > melhor.f) melhor = { i0, j0, f: terra / tot }; }
const pos = new Float32Array((n + 1) * (n + 1) * 3), idx = new Uint32Array(n * n * 6);
for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.set([(i) * h.step, alt(melhor.i0 + i, melhor.j0 + j), (j) * h.step], (j * (n + 1) + i) * 3);
let k = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.set([a, c, b, b, c, d], k); k += 6; }
out['mapa.janela_m'] = TAM; out['mapa.fracao_terra'] = melhor.f;

/* geração: pedestre 0,4 m de raio, 1,8 m de altura, sobe degrau de 0,4 m, rampa máx. 40 graus; célula de 1 m (o relevo tem passo de 8 m) */
const cs = 1, ch = 0.5; const ini = performance.now();
const r = generateSoloNavMesh(pos, idx, { cs, ch, walkableSlopeAngle: 40, walkableHeight: Math.ceil(1.8 / ch), walkableClimb: Math.ceil(0.4 / ch), walkableRadius: Math.ceil(0.4 / cs), maxEdgeLen: 24, maxSimplificationError: 1.3, minRegionArea: 8, mergeRegionArea: 20, maxVertsPerPoly: 6, detailSampleDist: 6, detailSampleMaxError: 1 });
out['navmesh.gerar_ms'] = performance.now() - ini; out['navmesh.ok'] = r.success ? 1 : 0;
if (!r.success) { console.log('BENCH ' + JSON.stringify(out)); process.exit(1); }
const nav = r.navMesh;
const q = new NavMeshQuery(nav);
/* 1000 consultas entre pontos aleatórios navegáveis */
let acertos = 0, tentativas = 0, somaPts = 0; const pts = []; for (let i = 0; i < 400; i++) { const p = q.findRandomPoint(); if (p.success) pts.push(p.randomPoint); }
const t1 = performance.now(); for (let i = 0; i < 1000; i++) { const a = pts[i % pts.length], b = pts[(i * 7 + 3) % pts.length]; tentativas++; const c = q.computePath(a, b); if (c.success && c.path.length > 1) { acertos++; somaPts += c.path.length; } }
out['caminho.consulta_us'] = (performance.now() - t1) * 1000 / 1000; out['caminho.sucesso_frac'] = acertos / tentativas; out['caminho.pontos_medios_n'] = somaPts / Math.max(1, acertos);
/* multidão */
const crowd = new Crowd(nav, { maxAgents: NAG, maxAgentRadius: 0.5 }); const ags = [];
for (let i = 0; i < NAG; i++) { const p = pts[i % pts.length]; const a = crowd.addAgent(p, { radius: 0.4, height: 1.8, maxAcceleration: 6, maxSpeed: 1.6 + (i % 5) * 0.2, collisionQueryRange: 4, pathOptimizationRange: 8, separationWeight: 1 }); ags.push(a); a.requestMoveTarget(pts[(i * 13 + 5) % pts.length]); }
for (let i = 0; i < 60; i++) crowd.update(1 / 60);   // aquece
const t2 = performance.now(), passos = 300; for (let i = 0; i < passos; i++) crowd.update(1 / 60);
out['multidao.passo_' + NAG + '_ms'] = (performance.now() - t2) / passos;
let moveu = 0; for (const a of ags) { const p = a.position(), s = a.velocity(); if (Math.hypot(s.x, s.z) > 0.05) moveu++; } out['multidao.andando_frac'] = moveu / NAG;
for (const kk of Object.keys(out)) out[kk] = Number(Number(out[kk]).toFixed(3));
for (const kk of Object.keys(out)) console.log('  ' + kk.padEnd(26) + out[kk]);
console.log('BENCH ' + JSON.stringify(out));
process.exit(out['navmesh.ok'] === 1 && out['caminho.sucesso_frac'] > 0.95 && out['multidao.andando_frac'] > 0.8 ? 0 : 1);
