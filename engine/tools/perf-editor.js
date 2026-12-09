// Mede o editor com cenas pesadas (só em memória: nada é salvo no mapa).
//   npx --no-install electron engine/app --selftest --project projects/neon-coast --script engine/tools/perf-editor.js [--cpuprofile saida.cpuprofile]
// Cenas: (1) esculpir longe das vias e sobre uma via, raios 24 e 80 m; (2) 4000 plantas pintadas perto da câmera;
// (3) 4000 plantas pequenas espalhadas num raio de 700 m, olhando para o horizonte, sem e com o corte por distância (vbCull).
// Tempos em ms de CPU na thread principal; "quadro" inclui um readPixels para esperar a GPU.
(async () => {
  const espera = ms => new Promise(r => setTimeout(r, ms));
  await espera(4000);
  const med = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
  const resumo = a => ({ n: a.length, p50: med(a, 0.5), p95: med(a, 0.95), max: med(a, 1) });
  const T = {}, medir = (obj, nome, rotulo) => {
    const f = obj && obj[nome]; if (typeof f !== 'function') return () => {};
    obj[nome] = function (...a) { const t0 = performance.now(); try { return f.apply(this, a); } finally { (T[rotulo] || (T[rotulo] = [])).push(performance.now() - t0); } };
    return () => { obj[nome] = f; };
  };
  const out = { grade: [NX, NZ, CS], vias: ROAD_BEDS.size, objetos: ED.map.objects.length, vegChunks: VEG_CHUNKS.length };

  /* pontos de teste: sobre a via mais longa e num lugar em terra a >300 m de qualquer via */
  const perfis = [...ROAD_BEDS.values()].filter(Boolean).sort((a, b) => b.comprimento - a.comprimento);
  const naVia = perfis[0].amostras[Math.floor(perfis[0].amostras.length * 0.4)];
  const amostras = perfis.flatMap(p => p.amostras.filter((_, i) => i % 8 === 0));
  let longe = null;
  for (let r = 400; r < 2000 && !longe; r += 100) for (let k = 0; k < 24 && !longe; k++) {
    const x = naVia.x + Math.cos(k / 24 * 6.2832) * r, z = naVia.z + Math.sin(k / 24 * 6.2832) * r;
    if (x > X0 + 100 && z > Z0 + 100 && x < X0 + NX * CS - 100 && z < Z0 + NZ * CS - 100 && Hq(x, z) > WL + 3 && amostras.every(a => Math.hypot(a.x - x, a.z - z) > 300)) longe = { x, z };
  }
  const olhar = p => { fly.x = p.x; fly.z = p.z + 90; fly.y = carGroundHeight(p.x, p.z) + 70; fly.yaw = 0; fly.pitch = -0.62; edCamApply(); };

  /* 1. esculpir */
  out.esculpir = {};
  for (const [onde, p] of [['longe', longe], ['via', naVia]]) for (const raio of [24, 80]) for (const brush of ['raise', 'smooth']) {
    if (!p) continue;
    olhar(p); await espera(300);
    for (const k of Object.keys(T)) delete T[k];
    const desfaz = [medir(window, 'terrenoAtualizarRegiao', 'malha'), medir(TERRAIN, 'lodRefresh', 'malha.lod'), medir(window, 'refreshWaterDepth', 'malha.agua'),
      medir(typeof capimRasteiro !== 'undefined' ? capimRasteiro : null, 'invalidar', 'malha.capim'), medir(window, 'roadsProcessarSujo', 'vias')];
    TT.on = true; TT.brush = brush; TT.radius = raio; TT.strength = 8; TT.cursor = new THREE.Vector3(p.x, Hq(p.x, p.z), p.z);
    TT.stroke = { before: new Map(), invert: false, pbefore: new Map() };
    const total = [];
    for (let i = 0; i < 90; i++) { const t0 = performance.now(); ttApply(1 / 60); total.push(performance.now() - t0); if (i % 15 === 14) await espera(0); }
    const t1 = performance.now(); ttStrokeEnd(); const soltar = performance.now() - t1;
    desfaz.forEach(f => f()); edUndo(); TT.on = false; TT.stroke = null; TT.cursor = null;
    const r = { total: resumo(total), soltar: +soltar.toFixed(1) };
    for (const k of Object.keys(T)) r[k] = resumo(T[k].filter(v => k !== 'vias' || v > 0.05));
    out.esculpir[onde + ' r' + raio + ' ' + brush] = r;
    await espera(100);
  }

  /* 2. quadro do editor, antes e depois de 4000 plantas */
  const gl = renderer.getContext(), px = new Uint8Array(4);
  const quadros = async () => {
    const veg = [], ren = [], tot = []; let calls = 0, tris = 0;
    renderer.info.autoReset = false;
    for (let i = 0; i < 90; i++) {
      renderer.info.reset();
      const t0 = performance.now(); updateVegetationCulling(); const t1 = performance.now(); postRender(false); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t2 = performance.now();
      veg.push(t1 - t0); ren.push(t2 - t1); tot.push(t2 - t0); calls = renderer.info.render.calls; tris = renderer.info.render.triangles;
      if (i % 15 === 14) await espera(0);
    }
    renderer.info.autoReset = true;
    return { culling: resumo(veg), desenho: resumo(ren), quadro: resumo(tot), chamadas: calls, triangulos: tris };
  };
  olhar(naVia); await espera(1000);
  out.quadroAntes = await quadros();

  let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const especies = vbSpecies().filter(s => s[2].type === 'prefab').slice(0, 4).concat(vbSpecies().filter(s => s[2].type === 'gltf').slice(0, 4));
  const antes = ED.map.objects.length, novos = [];
  while (novos.length < 4000) {
    const a = rnd() * 6.2832, r = Math.sqrt(rnd()) * 160, x = naVia.x + Math.cos(a) * r, z = naVia.z + Math.sin(a) * r;
    const sp = especies[Math.floor(rnd() * especies.length)];
    novos.push(Object.assign(JSON.parse(JSON.stringify(sp[2])), { id: 'perf' + novos.length, pos: [x, carGroundHeight(x, z), z], rot: [0, rnd() * 360, 0], scale: [1, 1, 1], veg: 1 }));
  }
  let t0 = performance.now(); ED.map.objects.push(...novos); edReconcile(); out.colocar4000ms = +(performance.now() - t0).toFixed(0);
  await espera(8000);
  out.quadroDepois = await quadros();
  out.especies = especies.map(s => s[0]);
  t0 = performance.now(); VB.stroke = { erase: false, grid: new Map() }; for (const d of ED.map.objects) if (d.veg) vbGridAdd(d); out.pincelIniciarMs = +(performance.now() - t0).toFixed(1);
  VB.cursor = new THREE.Vector3(naVia.x, 0, naVia.z); VB.radius = 20; VB.density = 6; VB.sel = new Set(['g:vf_carvalho']);
  const pincel = []; for (let i = 0; i < 20; i++) { const a = performance.now(); vbSpecies(); pincel.push(performance.now() - a); }
  out.listarEspeciesMs = resumo(pincel); VB.stroke = null; VB.cursor = null;
  ED.map.objects.length = antes; edReconcile();

  /* 3. campo grande de plantas pequenas, câmera baixa */
  const pequenas = ['sp_dandelion_2', 'sp_purple_flor_grouped_2', 'vf_framboeseira_arbusto', 'sp_ground_cover_bunch_grouped'];
  const campo = [];
  while (campo.length < 4000) {
    const a = rnd() * 6.2832, r = Math.sqrt(rnd()) * 700, x = naVia.x + Math.cos(a) * r, z = naVia.z + Math.sin(a) * r;
    campo.push({ type: 'gltf', ref: pequenas[Math.floor(rnd() * pequenas.length)], id: 'campo' + campo.length, pos: [x, carGroundHeight(x, z), z], rot: [0, rnd() * 360, 0], scale: [1, 1, 1], veg: 1 });
  }
  ED.map.objects.push(...campo); edReconcile(); await espera(8000);
  fly.x = naVia.x; fly.z = naVia.z + 300; fly.y = carGroundHeight(fly.x, fly.z) + 40; fly.yaw = 0; fly.pitch = -0.15; edCamApply();
  const visiveis = () => campo.filter(d => ED.roots.get(d.id).visible).length;
  VB.cull = false; VB.tick = 0; vbCull(); await espera(500); out.campoSemCorte = Object.assign(await quadros(), { plantasLigadas: visiveis() });
  VB.cull = true; VB.tick = 0; let t2 = performance.now(); vbCull(); out.corteMs = { primeiro: +(performance.now() - t2).toFixed(1) };
  VB.tick = 0; t2 = performance.now(); vbCull(); out.corteMs.depois = +(performance.now() - t2).toFixed(1);
  await espera(500); out.campoComCorte = Object.assign(await quadros(), { plantasLigadas: visiveis() });
  ED.map.objects.length = antes; edReconcile();
  return out;
})();
