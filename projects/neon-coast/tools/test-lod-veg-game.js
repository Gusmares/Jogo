// Dentro do jogo: lote de vegetação com LOD (model.lod1.glb) x sem LOD. Planta de ~40 mil triângulos, 360 instâncias em anel de 25-110 m em volta do jogador.
//   npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-lod-veg-game.js
// Reprova se: o LOD não for carregado, as estruturas não baterem, ou os triângulos desenhados não caírem; mede os triângulos reais do renderizador (renderer.info).
(async () => {
  const check = (ok, m) => { if (!ok) throw new Error(m); };
  await Promise.all([trafficReady]);
  const ref = 'vp_oregano_var_d', meta = await mapLoadMeta(ref);
  check(meta && meta.lod && meta.lod[0], 'object.json de ' + ref + ' sem "lod" (rode node engine/tools/lod-objects.js)');
  const px = player.x, pz = player.z, defs = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 360; i++) { const a = rnd() * 6.2832, d = 25 + rnd() * 85, x = px + Math.cos(a) * d, z = pz + Math.sin(a) * d; defs.push({ type: 'gltf', ref, veg: 1, pos: [x, Hq(x, z), z], rot: [0, rnd() * 360, 0], scale: [1, 1, 1] }); }
  const antes = VEG_CHUNKS.length; buildVegGroup(defs);
  for (let t = 0; t < 100 && VEG_CHUNKS.length === antes; t++) await new Promise(r => setTimeout(r, 100));
  await new Promise(r => setTimeout(r, 500));
  const mine = VEG_CHUNKS.slice(antes), near = mine.filter(c => c.lodSide === 'near'), far = mine.filter(c => c.lodSide === 'far');
  check(mine.length > 0, 'nenhum chunk criado'); check(near.length > 0 && far.length === near.length, 'LOD não carregou/casou: near=' + near.length + ' far=' + far.length);
  const tri = (c) => c.mesh.geometry.index.count / 3;
  const medir = () => { renderer.info.autoReset = false; renderer.info.reset(); __run(0.05); return renderer.info.render.triangles; };
  camera.position.y += 0; const base = (() => { for (const c of mine) c.mesh.parent && (c.mesh.visible = false); return 0; })();
  /* com LOD (estado normal do culling) */
  const triComLod = medir(), visNear = near.filter(c => c.mesh.visible).length, visFar = far.filter(c => c.mesh.visible).length;
  /* sem LOD: some com as versões longe e trata as perto como lote simples */
  for (const c of far) { c.mesh.visible = false; VEG_CHUNKS.splice(VEG_CHUNKS.indexOf(c), 1); } for (const c of near) c.lodSide = undefined;
  const triSemLod = medir();
  const out = { chunksPerto: near.length, chunksLonge: far.length, visiveisPerto: visNear, visiveisLonge: visFar, trisPlantaCheia: tri(near[0]), trisPlantaLod: tri(far[0]), triangulosComLod: triComLod, triangulosSemLod: triSemLod, reducao: Number((1 - triComLod / triSemLod).toFixed(3)) };
  check(tri(far[0]) < tri(near[0]) * 0.5, 'LOD não é menor que o modelo completo');
  check(visFar > 0, 'nenhum chunk longe visível: a troca não ocorreu');
  check(triComLod < triSemLod * 0.85, 'sem queda de triângulos: ' + JSON.stringify(out));
  return JSON.stringify(out);
})();
