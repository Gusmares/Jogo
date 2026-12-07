// World Builder dentro do editor aberto: carimbo de montanha (altura, vias, desfazer) e receitas de bioma.
//   npm run test:editor -- --script engine/tools/test-world-builder.js
(async () => {
  const falhas = [], ok = (c, m) => { if (!c) falhas.push(m); }, out = {};
  ok(typeof WorldGen === 'object' && typeof ttStamp === 'function', 'WorldGen/ttStamp não carregaram'); ok(TT_BRUSHES.mountain === 'Montanha', 'pincel Montanha ausente');
  // ponto seguro: centro do mapa em terra
  const cx = X0 + (NX * CS) / 2, cz = Z0 + (NZ * CS) / 2; let px = cx, pz = cz;
  for (let k = 0; k < 400 && Hq(px, pz) < WL + 2; k++) { px += 40; if (px > X0 + NX * CS - 400) { px = cx; pz += 40; } }
  const antes = Hq(px, pz), antesLado = Hq(px + 130, pz);
  TT.on = true; TT.brush = 'mountain'; TT.radius = 120; TT.mHeight = 100; TT.mKind = 'pico'; TT.mSeed = 3; TT.mRough = 0.4; TT.cursor = new THREE.Vector3(px, antes, pz);
  TT.stroke = { before: new Map(), invert: false }; ttStamp(); ttStrokeEnd();
  const depois = Hq(px, pz); out.sobe = +(depois - antes).toFixed(1); ok(depois - antes > 40 && depois - antes < 130, 'montanha não subiu o esperado: ' + out.sobe);
  ok(Math.abs(Hq(px + 130, pz) - antesLado) < 0.01, 'o carimbo vazou além do raio'); ok(ED.undo.length && ED.undo[ED.undo.length - 1].terrain, 'pincelada sem entrada de desfazer');
  edUndo(); ok(Math.abs(Hq(px, pz) - antes) < 0.05, 'desfazer não devolveu o relevo: ' + (Hq(px, pz) - antes).toFixed(3));
  TT.cursor = new THREE.Vector3(px, antes, pz); TT.stroke = { before: new Map(), invert: true }; ttStamp(); ttStrokeEnd(); ok(Hq(px, pz) < antes - 10, 'Shift deveria cavar'); edUndo();
  // painel sem texto "null" e com os controles
  TT.brush = 'mountain'; renderInspector(); const box = document.getElementById('edInspector'); ok(box && !/null/.test(box.textContent) && /Montanha procedural/.test(box.textContent), 'painel da montanha incorreto');
  TT.on = false; TT.brush = 'raise'; TT.cursor = null; TT.stroke = null;
  // pintura de material PBR
  ok(TT_BRUSHES.paint && typeof ttPaint === 'function' && TERRAIN.paint && TERRAIN.geo.attributes.aPaint, 'pincel de pintura/atributo aPaint ausentes'); ok(TERRAIN.tiles.every(t => t.mesh.geometry.attributes.aPaint), 'ladrilho sem aPaint');
  const ia = Math.round((pz - Z0) / CS) * W1 + Math.round((px - X0) / CS), B = new Uint8Array(TERRAIN_PAINT.buffer); ok(!B[ia * 4] && !B[ia * 4 + 1], 'já havia pintura no ponto de teste');
  TT.on = true; TT.brush = 'paint'; TT.pMat = 'rocha'; TT.radius = 20; TT.strength = 20; TT.cursor = new THREE.Vector3(px, antes, pz);
  TT.stroke = { before: new Map(), invert: false, pbefore: new Map() }; for (let k = 0; k < 20; k++) ttApply(0.05); ttStrokeEnd();
  out.rocha = B[ia * 4 + 1]; ok(B[ia * 4 + 1] > 150 && !B[ia * 4], 'rocha não pintou no centro: ' + B[ia * 4 + 1]);
  const enc = ttPaintEncode(); ok(enc && enc.rows, 'ttPaintEncode vazio'); const dec = mapTerrainPaintDecode(enc, HG.length, W1); ok(dec && dec[ia * 4 + 1] === B[ia * 4 + 1], 'roundtrip da pintura falhou');
  TT.pMat = 'terra'; TT.stroke = { before: new Map(), invert: false, pbefore: new Map() }; for (let k = 0; k < 20; k++) ttApply(0.05); ttStrokeEnd(); ok(B[ia * 4] > 150 && B[ia * 4 + 1] < 20, 'terra deveria substituir a rocha');
  edUndo(); edUndo(); ok(!B[ia * 4] && !B[ia * 4 + 1], 'desfazer não limpou a pintura'); edRedo(); ok(B[ia * 4 + 1] > 150, 'refazer não reaplicou');  edUndo();
  TT.on = false; TT.brush = 'raise'; TT.cursor = null; TT.stroke = null;
  // sinalização vertical
  const via = ED.map.objects.find(d => d.ref === 'via-spline'); ok(!!via && typeof mapViaSinais === 'function' && typeof SINAIS_TIPOS === 'object', 'sem via-spline ou sinais.js não carregou');
  if (via) {
    edSelect(via.id); renderInspector(); let box2 = document.getElementById('edInspector'); ok(box2.textContent.includes("Sinalização (0)"), 'seção Sinalização ausente no painel da via');
    const antesP = JSON.stringify(via.p); edChange(() => { via.p = Object.assign({}, via.p, { placas: [{ t: 'pare', s: 40, lado: 'd' }, { t: 'vel60', s: 120, lado: 'e' }, { t: 'pedestre', s: 200, lado: 'd' }, { t: 'invalida', s: 5 }] }); }); edReconcile();
    const root = ED.roots.get(via.id), gs = root && root.userData.sinais; out.placas = gs ? gs.children.length : 0; ok(gs && gs.children.length === 3, 'esperava 3 placas válidas, veio ' + out.placas);
    if (gs) { const g0 = gs.children[0], pf = ROAD_BEDS.get(via.id), a = pf.amostras.reduce((m, s) => Math.abs(s.roadS - 40) < Math.abs(m.roadS - 40) ? s : m); ok(Math.hypot(g0.position.x - a.x, g0.position.z - a.z) < pf.largura / 2 + pf.calcada + 2, 'placa longe da via'); ok(Math.abs(g0.position.y - a.y) < 1.2, 'placa fora da altura da via'); }
    renderInspector(); box2 = document.getElementById('edInspector'); ok(box2.textContent.includes("Sinalização (4)"), 'lista de placas não aparece no painel');
    edUndo(); ok(JSON.stringify(edDef(via.id).p) === antesP, 'desfazer não restaurou a via'); edSelect(null);
  }
  // receitas de bioma
  ok(typeof VB_BIOMES === 'object' && Object.keys(VB_BIOMES).length >= 5, 'receitas de bioma ausentes'); const esp = new Set(vbSpecies().map(s => s[0]));
  for (const [k, B] of Object.entries(VB_BIOMES)) ok(B.sel.every(s => esp.has(s)), 'bioma ' + k + ' usa espécie inexistente');
  return JSON.stringify({ ok: falhas.length === 0, falhas, ...out });
})();
