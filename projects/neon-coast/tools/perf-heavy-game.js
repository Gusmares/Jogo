// Mede o JOGO com vegetação densa (só em memória). Roda pelo executor do perf-terrain-lod:
//   npx --no-install electron projects/neon-coast/tools/perf-terrain-lod.js --eval projects/neon-coast/tools/perf-heavy-game.js --test 0,0,2100,0
// 20 000 plantas em lote (buildVegGroup) em volta da câmera; tempos de CPU em ms por quadro ("desenho" espera a GPU com readPixels).
(async () => {
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const med = (a, p) => { const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
  const resumo = a => ({ p50: med(a, 0.5), p95: med(a, 0.95), max: med(a, 1) });
  const gl = renderer.getContext(), px = new Uint8Array(4), cx = 0, cz = 2100;
  const pose = giro => { camera.position.set(cx, carGroundHeight(cx, cz) + 12, cz); camera.rotation.order = 'YXZ'; camera.rotation.set(-0.15, giro, 0); camera.updateMatrixWorld(true); };
  const quadros = async () => {
    const veg = [], ren = []; let calls = 0, tris = 0; renderer.info.autoReset = false;
    for (let i = 0; i < 180; i++) {
      pose(i / 180 * 6.2832); renderer.info.reset();
      const t0 = performance.now(); updateVegetationCulling(); const t1 = performance.now(); postRender(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t2 = performance.now();
      veg.push(t1 - t0); ren.push(t2 - t1); calls = Math.max(calls, renderer.info.render.calls); tris = Math.max(tris, renderer.info.render.triangles);
      if (i % 20 === 19) await espera(0);
    }
    renderer.info.autoReset = true;
    return { culling: resumo(veg), desenho: resumo(ren), chamadasMax: calls, triangulosMax: tris, blocos: VEG_CHUNKS.length };
  };
  POST.warmup = 1e12;
  for (let i = 0; i < 60; i++) { pose(i / 10); updateVegetationCulling(); postRender(); await espera(16); }
  const out = { antes: await quadros() };
  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const especies = [{ type: 'prefab', ref: 'arvore' }, { type: 'prefab', ref: 'pinheiro' }, { type: 'prefab', ref: 'arbusto' }, { type: 'gltf', ref: 'vf_abeto' }, { type: 'gltf', ref: 'iv_agave' }, { type: 'gltf', ref: 'vf_ameixeira' }];
  const defs = [];
  while (defs.length < 20000) {
    const a = rnd() * 6.2832, r = Math.sqrt(rnd()) * 600, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    defs.push(Object.assign({ id: 'perf' + defs.length, pos: [x, carGroundHeight(x, z), z], rot: [0, rnd() * 360, 0], scale: [1, 1, 1], veg: 1 }, especies[Math.floor(rnd() * especies.length)]));
  }
  for (const e of especies) buildVegGroup(defs.filter(d => d.ref === e.ref));   // um lote por espécie (monta depois que o modelo carrega)
  await espera(6000);
  for (let i = 0; i < 60; i++) { pose(i / 10); updateVegetationCulling(); postRender(); await espera(16); }
  out.depois = await quadros();
  return out;
})()
