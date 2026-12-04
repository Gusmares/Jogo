// P9: custo de CPU por personagem e por subsistema no jogo real (Electron), com N = 1, 10, 30 NPCs perto + cenários de LOD e física.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/perf-char-npcs.js [--test ...]
// Mede com CharPerf.instrument() (tempo exclusivo: anim | ik | contact | physics | other) e o laço de NPCs (updateNpcs) por quadro; o jogador pelo cpuTimes do CharTrace (estágios do CharacterRuntime).
// Governador desligado durante a medição (custo cheio). O resultado alimenta tools/char-baseline.json (ver `derive` abaixo) — nada do projeto é gravado por este script.
(async () => {
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false)]);
  __run(1);
  const out = { env: { gpu: 'electron/headless', frames: 0, date: new Date().toISOString().slice(0, 10) }, runs: {} };
  const G = (x, z) => carGroundHeight(x, z), release = () => { for (const k of Object.keys(keys)) keys[k] = false; };
  let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const CX = -23, CZ = 40;                                           // trecho plano (corredor reto do teste de deslize)
  const clearAll = () => { for (const p of [...peds]) removeNpc(p); for (const c of [...cars]) if (c !== player.car && Math.hypot(c.x - CX, c.z - CZ) < 80) removeCar(c); };
  const place = (n, rMin, rMax) => { const a = rnd() * Math.PI * 2, d = rMin + rnd() * (rMax - rMin); n.x = CX + Math.sin(a) * d; n.z = CZ + Math.cos(a) * d; n.y = G(n.x, n.z); n.h = rnd() * 6.28; };
  const reset = () => { release(); player.x = CX; player.z = CZ; player.vx = player.vz = player.mv = 0; player.y = G(CX, CZ); player.h = 0; cam.a = 0; player.stam = 100; };
  const stat = (s, k) => ({ n: s.n, p50: +s.p50.toFixed(4), p95: +s.p95.toFixed(4), p99: +s.p99.toFixed(4), mean: +s.mean.toFixed(4), max: +s.max.toFixed(4) });
  async function scenario(name, N, rMin, rMax, opt) {
    opt = opt || {}; clearAll(); reset(); npcSpawnT = 1e9; npcSpotT = 1e9;                       // sem spawn automático: só os N do cenário
    const ns = []; for (let i = 0; i < N; i++) { const n = makeNpc({ x: CX, z: CZ, mode: 'walker', speed: 1.6 }); place(n, rMin, rMax); n.wait = 0; ns.push(n); }
    if (opt.setup) opt.setup(ns);
    __run(1.5);                                                      // aquecimento (clipes, cache de curvas do foot IK, JIT)
    if (opt.keep) opt.keep(ns);
    CharPerf.setEnabled(!!opt.gov); CharPerf.reset(); const prof = CharPerf.instrument(); const scales = [];
    const loop = [], player_ms = []; const FR = opt.frames || 360;
    for (let i = 0; i < FR; i++) { if (opt.each) opt.each(ns, i); __run(1 / 60); loop.push(CharPerf.gov.last); scales.push(CharPerf.gov.scale); }
    const st = prof.stats(); CharPerf.uninstrument();
    const tr = typeof CharTrace !== 'undefined' ? CharTrace.frames('player', 300) : []; const pm = tr.map(f => (f.cpuTimes || []).reduce((s, c) => s + (c.ms || 0), 0)).filter(v => v > 0);
    const L = CharPerf.summarize(loop), alive = ns.filter(n => peds.includes(n)).length, moving = ns.filter(n => peds.includes(n) && Math.hypot(n.x - CX, n.z - CZ) > 0).length;
    const per = {}; for (const s of CharPerf.SUBS) per[s] = { frame: stat(st.frame[s]), call: stat(st.call[s]), perChar: stat(st.perChar[s]) };
    const q = Math.floor(loop.length / 4), res = { N, alive, gov: !!opt.gov, scaleEnd: +scales[scales.length - 1].toFixed(3), loopFirstQ: +(loop.slice(0, q).reduce((a, b) => a + b, 0) / q).toFixed(3), loopLastQ: +(loop.slice(-q).reduce((a, b) => a + b, 0) / q).toFixed(3), ring: [rMin, rMax], loopMs: stat(L), loopPerNpcMs: N ? +(L.p95 / N).toFixed(4) : 0, subs: per, total: stat(st.frame.total), playerCpuMs: CharPerf.summarize(pm), ikCalls: st.call.ik.n, animCalls: st.call.anim.n, physCalls: st.call.physics.n, contactCalls: st.call.contact.n };
    res.playerCpuMs = stat(res.playerCpuMs); out.runs[name] = res; out.env.frames += FR; return res;
  }
  /* N = 0 (só o jogador + trânsito/cidade), 1, 10, 30 perto (LOD cheio, 4-20 m) */
  await scenario('N0', 0, 4, 20); await scenario('N1', 1, 4, 20); await scenario('N10', 10, 4, 20); await scenario('N30', 30, 4, 20);
  /* mesmos 30 longe (LOD reduzido: 35-100 m): quanto o LOD economiza */
  await scenario('N30_far', 30, 35, 100);
  /* LOD médio: 30 entre 24 e 60 m (sem foot IK, com pose/plant) */
  await scenario('N30_mid', 30, 26, 60);
  /* física: 6 NPCs em ragdoll acordado (Ragdoll.MAX) perto, e 6 em tropeço (Balance) */
  await scenario('rag6', 6, 4, 14, { frames: 120, setup: ns => { for (const n of ns) knock(n, 1, 0, 9, null, 5); }, each: ns => { for (const n of ns) if (n.ph !== 'hit' && n.ph !== 'down' && peds.includes(n)) { /* mantém */ } } });
  await scenario('bal6', 6, 4, 14, { frames: 90, setup: ns => { for (const n of ns) if (typeof Balance !== 'undefined') Balance.npcHit(n, [3, 1], { body: 'chest', frac: 0.5, pt: null }); } });
  /* denso: 100 NPCs a 4-24 m (pior caso de LOD cheio; NPC_MAX = 150) sem e com o governador de LOD */
  await scenario('N100', 100, 4, 24, { frames: 240 }); await scenario('N100_gov', 100, 4, 24, { frames: 720, gov: true });
  /* microbench (relógio do Electron tem resolução de 0,1 ms: mede lotes de K chamadas na mesma amostra): custo por chamada, por personagem, no LOD cheio */
  clearAll(); reset(); npcSpawnT = 1e9; npcSpotT = 1e9; { const n = makeNpc({ x: CX + 5, z: CZ + 5, mode: 'walker', speed: 1.6 }); n.y = G(n.x, n.z); __run(1); const a = n.actor, K = 400, T = () => performance.now(), mic = {};
    let t = T(); for (let k = 0; k < K; k++) a.ap.update(1 / 60); mic.anim = (T() - t) / K;
    t = T(); for (let k = 0; k < K; k++) NeonFootIK.update(a, { dt: 1 / 60, groundY: n.y, enabled: true, noPlant: true }); mic.ik = (T() - t) / K;
    t = T(); for (let k = 0; k < K; k++) plantActor(a, n.y); mic.contactPlant = (T() - t) / K;
    t = T(); for (let k = 0; k < K; k++) pedPose(n, a, 1 / 60, true); mic.contactPose = (T() - t) / K;
    t = T(); for (let k = 0; k < K; k++) a.group.updateMatrixWorld(true); mic.matrices = (T() - t) / K;
    out.micro = {}; for (const k of Object.keys(mic)) out.micro[k] = +(mic[k] * 1000).toFixed(1) + ' us'; out.microMs = mic; removeNpc(n); }
  /* custo por personagem por quadro no LOD cheio = média por quadro de cada subsistema / N (N30); "outros" = laço - subsistemas instrumentados */
  const n30 = out.runs.N30, n0 = out.runs.N0, perNpc2 = {}; for (const s of ['anim', 'ik', 'contact', 'physics']) perNpc2[s] = +(Math.max(0, n30.subs[s].frame.mean - n0.subs[s].frame.mean) / 30).toFixed(5);
  perNpc2.other = +(Math.max(0, n30.loopMs.mean - n30.total.mean - (n0.loopMs.mean - n0.total.mean)) / 30).toFixed(5);
  out.derived = CharPerf.derive({ perNpc: perNpc2, loopP95: n30.loopMs.p95, n: 30 });
  out.perNpc = perNpc2; CharPerf.setEnabled(true); CharPerf.reset(); clearAll(); npcSpawnT = 0; npcSpotT = 0;
  return out;
})()
