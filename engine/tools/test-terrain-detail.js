// Relevo e pintura finos (terreno-detalhe.js) dentro do editor aberto: pincel pequeno, física, desfazer, salvar e custo.
//   npm run test:terrain-detail
(async () => {
  const falhas = [], ok = (c, m) => { if (!c) falhas.push(m); }, out = {};
  // chão seco e longe das vias
  let px = X0 + NX * CS / 2, pz = Z0 + NZ * CS / 2;
  for (let k = 0; k < 600 && (Hq(px, pz) < WL + 2 || roadSurfaceAt(px, pz) || roadSurfaceAt(px + 12, pz) || roadSurfaceAt(px - 12, pz)); k++) px += 17;
  const h0 = carGroundHeight(px, pz), lado0 = carGroundHeight(px + 3, pz), grade = HG.slice();
  const tri = () => TERRAIN.tiles.reduce((n, t) => n + (t.det ? t.mesh.geometry.index.count : 0), 0);
  const pincelada = (brush, raio, vezes, extra) => {
    TT.on = true; TT.brush = brush; TT.radius = raio; TT.strength = 20; Object.assign(TT, extra);
    TT.cursor = new THREE.Vector3(px, h0, pz);
    TT.stroke = { before: new Map(), invert: false, pbefore: new Map(), det: new Map(), caixa: null, capim: 0 };
    const t0 = performance.now(); for (let k = 0; k < vezes; k++) ttApply(0.05); const ms = (performance.now() - t0) / vezes;
    ttStrokeEnd(); return ms;
  };
  out.msPorQuadroRaio1 = +pincelada('raise', 1, 20).toFixed(1);
  out.sobe = +(carGroundHeight(px, pz) - h0).toFixed(2);
  ok(out.sobe > 0.2, 'pincel de 1 m não levantou o chão: ' + out.sobe);
  ok(Math.abs(carGroundHeight(px + 3, pz) - lado0) < 0.005, 'detalhe vazou para 3 m do centro');
  ok(HG.every((v, i) => v === grade[i]), 'pincel fino mexeu na grade grossa');
  out.estado = TerrenoDetalhe.estado();
  ok(out.estado.blocos > 0 && out.estado.ladrilhos > 0, 'malha fina não apareceu');
  // a malha desenhada no centro bate com a altura da física
  const blocos = scene.children.filter(o => o.name === 'terreno-detalhe');
  const raio = new THREE.Raycaster(new THREE.Vector3(px, h0 + 50, pz), new THREE.Vector3(0, -1, 0));
  const toque = raio.intersectObjects(blocos)[0];
  out.malhaMenosFisica = toque ? +(toque.point.y - carGroundHeight(px, pz)).toFixed(3) : null;
  ok(toque && Math.abs(out.malhaMenosFisica) < 0.02, 'malha fina diferente da física: ' + out.malhaMenosFisica);
  out.msPorQuadroRaio16 = +pincelada('lower', 16, 10).toFixed(1);
  edUndo();
  pincelada('paint', 2, 20, { pMat: 'semCapim' });
  out.semCapim = Math.round(TerrenoDetalhe.pintura(px, pz, 3));
  ok(out.semCapim > 200, 'tirar capim não pintou: ' + out.semCapim);
  pincelada('paint', 2, 20, { pMat: 'terra' });
  ok(TerrenoDetalhe.pintura(px, pz, 0) > 200, 'terra fina não pintou');
  // arquivo do mapa: ida e volta
  const salvo = TerrenoDetalhe.codificar(), alturaSalva = carGroundHeight(px, pz);
  out.kbNoArquivo = +(JSON.stringify(salvo).length / 1024).toFixed(1);
  ok(edStringify({ objects: [], vehicles: [], world: {}, terrainDetail: salvo }).includes('"terrainDetail"'), 'edStringify perdeu o terrainDetail');
  TerrenoDetalhe.ler(salvo); TerrenoDetalhe.aplicar();
  ok(Math.abs(carGroundHeight(px, pz) - alturaSalva) < 0.02 && TerrenoDetalhe.pintura(px, pz, 0) > 200, 'recarregar do arquivo mudou o detalhe');
  edUndo(); edUndo(); edUndo();
  ok(Math.abs(carGroundHeight(px, pz) - h0) < 0.001 && TerrenoDetalhe.pintura(px, pz, 3) < 1, 'desfazer não devolveu o chão');
  out.depoisDeDesfazer = TerrenoDetalhe.estado();
  ok(out.depoisDeDesfazer.celulas === 0 && out.depoisDeDesfazer.blocos === 0 && tri() === 0, 'sobrou malha fina depois de desfazer');
  edRedo(); ok(carGroundHeight(px, pz) - h0 > 0.2, 'refazer não reaplicou'); edUndo();
  // em cima de uma via o detalhe não aparece
  const pf = [...ROAD_BEDS.values()][0];
  if (pf) {
    const a = pf.amostras[Math.floor(pf.amostras.length / 2)], antes = carGroundHeight(a.x, a.z);
    const guarda = [px, pz]; px = a.x; pz = a.z;
    pincelada('raise', 1.5, 10);
    out.naVia = +(carGroundHeight(a.x, a.z) - antes).toFixed(3);
    ok(Math.abs(out.naVia) < 0.02, 'detalhe atravessou a pista: ' + out.naVia);
    edUndo(); [px, pz] = guarda;
  }
  renderInspector(); TT.brush = 'paint'; renderInspector();
  ok(/Tirar capim/.test(document.getElementById('edInspector').textContent), 'painel sem o botão Tirar capim');
  TT.on = false; TT.brush = 'raise'; TT.cursor = null; TT.stroke = null;
  return JSON.stringify({ ok: !falhas.length, falhas, ...out });
})()
