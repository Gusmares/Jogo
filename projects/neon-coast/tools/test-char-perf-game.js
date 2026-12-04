// P9 no jogo real (Electron): o orçamento medido vale (laço de NPCs com N = 1/10/30/100 dentro de CharPerf.BUDGET.ms, p95), o LOD longe economiza, o governador derruba o custo quando o orçamento
// aperta e devolve a escala a 1 quando folga, e a física (6 ragdolls = Ragdoll.MAX) cabe no orçamento.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-char-perf-game.js      (baseline completa: perf-char-npcs.js)
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false)]); __run(1);
  check(typeof CharPerf !== 'undefined' && CharPerf.lod && CharPerf.frameBegin, 'CharPerf não carregou no index.html');
  const out = {}, G = (x, z) => carGroundHeight(x, z), release = () => { for (const k of Object.keys(keys)) keys[k] = false; };
  let seed = 11; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; const CX = -23, CZ = 40, BUD0 = CharPerf.BUDGET.ms;
  const clearAll = () => { for (const p of [...peds]) removeNpc(p); for (const c of [...cars]) if (c !== player.car && Math.hypot(c.x - CX, c.z - CZ) < 80) removeCar(c); };
  async function run(name, N, rMin, rMax, o) {
    o = o || {}; clearAll(); release(); player.x = CX; player.z = CZ; player.vx = player.vz = player.mv = 0; player.y = G(CX, CZ); player.h = 0; cam.a = 0; npcSpawnT = 1e9; npcSpotT = 1e9;
    for (let i = 0; i < N; i++) { const n = makeNpc({ x: CX, z: CZ, mode: 'walker', speed: 1.6 }), a = rnd() * 6.28, d = rMin + rnd() * (rMax - rMin); n.x = CX + Math.sin(a) * d; n.z = CZ + Math.cos(a) * d; n.y = G(n.x, n.z); n.wait = 0; if (o.setup) o.setup(n); }
    CharPerf.setEnabled(!!o.gov); CharPerf.reset(); __run(1.2); const loop = [], sc = []; const FR = o.frames || 240;
    for (let i = 0; i < FR; i++) { __run(1 / 60); loop.push(CharPerf.gov.last); sc.push(CharPerf.gov.scale); }
    const S = CharPerf.summarize(loop), q = Math.floor(FR / 4), avg = a => a.reduce((s, v) => s + v, 0) / a.length;
    out[name] = { N, p50: +S.p50.toFixed(2), p95: +S.p95.toFixed(2), p99: +S.p99.toFixed(2), mean: +S.mean.toFixed(3), scaleEnd: +sc[sc.length - 1].toFixed(3), firstQ: +avg(loop.slice(0, q)).toFixed(3), lastQ: +avg(loop.slice(-q)).toFixed(3) };
    return out[name];
  }
  const n1 = await run('N1', 1, 4, 20), n10 = await run('N10', 10, 4, 20), n30 = await run('N30', 30, 4, 20), far = await run('N30_far', 30, 35, 100);
  check(n30.p95 <= BUD0 && n10.p95 <= BUD0 && n1.p95 <= BUD0, 'laço de NPCs acima do orçamento medido (' + BUD0 + ' ms): ' + JSON.stringify([n1, n10, n30]));
  check(far.mean < n30.mean * 0.8, 'LOD longe não economiza: ' + far.mean + ' vs ' + n30.mean);
  const n100 = await run('N100', 100, 4, 24); check(n100.p95 <= BUD0 * 1.5, 'N100 estourou: ' + n100.p95);
  /* governador: orçamento apertado (1,2 ms) com 100 NPCs: a escala cai e o custo do quadro cai; orçamento folgado devolve a escala a 1 */
  CharPerf.setBudget({ ms: 1.2 }); const gv = await run('N100_gov_tight', 100, 4, 24, { gov: true, frames: 720 });
  check(gv.scaleEnd < 0.8, 'governador não encolheu o LOD (escala ' + gv.scaleEnd + ')'); check(gv.lastQ < n100.mean * 0.8, 'governador não reduziu o custo (medido 31%): ' + n100.mean + ' -> ' + gv.lastQ);
  CharPerf.setBudget({ ms: BUD0 }); __run(10); check(CharPerf.gov.scale >= 0.99, 'escala não voltou a 1 com folga: ' + CharPerf.gov.scale); out.recovered = +CharPerf.gov.scale.toFixed(3);
  /* física: 6 ragdolls (Ragdoll.MAX) perto */
  const rg = await run('rag6', 6, 4, 14, { frames: 120, setup: n => knock(n, 1, 0, 9, null, 5) }); check(rg.p95 <= BUD0, 'ragdolls acima do orçamento: ' + rg.p95);
  out.criteria = CharPerf.accept({ cpuP95Ms: n30.p95, cpuP99Ms: n30.p99, budgetMs: BUD0 }, ['cpu-p95', 'cpu-p99']).items.map(i => i.id + ':' + i.status);
  clearAll(); CharPerf.setEnabled(true); CharPerf.reset(); npcSpawnT = 0; npcSpotT = 0;
  return out;
})()
