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
  // receitas de bioma
  ok(typeof VB_BIOMES === 'object' && Object.keys(VB_BIOMES).length >= 5, 'receitas de bioma ausentes'); const esp = new Set(vbSpecies().map(s => s[0]));
  for (const [k, B] of Object.entries(VB_BIOMES)) ok(B.sel.every(s => esp.has(s)), 'bioma ' + k + ' usa espécie inexistente');
  return JSON.stringify({ ok: falhas.length === 0, falhas, ...out });
})();
