/* Teste da REACAO DA VIA AO TERRENO ESCULPIDO (pistas modulares, lote 3, passo 7).   npm run test:roads-sculpt
   Roda DENTRO do jogo (Electron oculto, index.html?map=...), como test-roads-fit.js: mapas reais (maps/world.json e maps/vale-do-sul.json, so LIDOS: o terreno e as vias existem so em memoria)
   e fixtures sinteticas (tools/fixtures/roads-fit-fixtures.json). Nada e gravado em maps/*.json.
   Para cada cenario (elevacao +2, -2, +5 m; raios 20, 45 e 80 m; pincel de cosseno como o do editor; centros sobre a via, num cruzamento e numa ponte):
     1. volta ao terreno natural original e reconstroi tudo (aplicarTerrenoVias + malhas);
     2. soma a elevacao ao terreno NATURAL (terrenoAplicarDelta, placements.js) -> roadsReconformar (terrain.js) + malhas/remendos/colisao so das vias tocadas;
     3. exige: a pista nao flutua nem afunda mais que 2 cm fora de ponte/cabeceira/cruzamento/curva fechada/pino (mapa real: no maximo o que o mapa ja tinha + 0,5%), pilares e encontros das pontes
        acompanham o terreno novo (base nao flutua > 5 cm e fica enterrada >= 0,3 m);
     4. reconstroi TUDO do zero (aplicarTerrenoVias + roadsLigar + todas as malhas) e exige que o resultado incremental seja IGUAL (terreno, greide, malhas das vias, remendos, pilares): diferenca <= 1 mm;
     5. mede o tempo da atualizacao incremental (meta <= 100 ms na regiao tipica, pincel de 30-60 m) e da reconstrucao completa;
     6. desfazer: esculpe A, esculpe B sobreposto, desfaz B, desfaz A -> terreno, greide e malhas voltam ao original (<= 1 mm).
   Uso: electron projects/neon-coast/tools/test-roads-sculpt.js [--map maps/vale-do-sul.json ...] [--quick] [--no-fixtures] [--json saida.json] [--q "&nopistareage=1"]
   Exit 0 = OK. */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const maps = args.flatMap((a, i) => a === '--map' ? [args[i + 1]] : []);
const MAPAS = maps.length ? maps : ['maps/world.json', 'maps/vale-do-sul.json'];
const extraQ = arg('--q') || '';
const quick = args.includes('--quick');
const comFixtures = !args.includes('--no-fixtures');
const FIXTURES_USADAS = ['terra-colinas', 'asfalto-rampa', 'br-colinas', 'cruz-terra-T', 'cruz-rua-rua-encosta', 'cruz-br-rua-colinas', 'rua-ponte-vale', 'br-ponte-vale'];

/* ------------------------------------------------------------------------------------------------------------------------------
   Script avaliado NA PAGINA (jogo carregado). Devolve numeros; os veredictos ficam no node. */
function paginaSculpt(CFG) {
  const fmt = v => v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(4);
  const pctl = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return fmt(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
  const BANDA = 0.02, RAIO_VIZ = 30;
  const tri = (x, z) => {
    const fx = (x - X0) / CS, fz = (z - Z0) / CS;
    if (fx < 0 || fz < 0 || fx >= NX || fz >= NZ) return null;
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * W1 + ix;
    return tx + tz <= 1 ? HG[i] + tx * (HG[i + 1] - HG[i]) + tz * (HG[i + W1] - HG[i]) : HG[i + W1 + 1] + (1 - tx) * (HG[i + W1] - HG[i + W1 + 1]) + (1 - tz) * (HG[i + 1] - HG[i + W1 + 1]);
  };
  function hash(a, b) { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }
  function vnoise(x, z) { const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz); const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1); return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v; }
  function alturaFix(termos, x, z) {
    let h = 0;
    for (const t of termos) {
      if (t.tipo === 'plano') h += t.base;
      else if (t.tipo === 'rampa') h += t.base + t.sx * x + t.sz * z;
      else if (t.tipo === 'colinas') h += t.base + t.amp * Math.sin(x / t.onda * 2 * Math.PI) * Math.cos(z / (t.onda * 1.3) * 2 * Math.PI + 1);
      else if (t.tipo === 'ruido') h += t.amp * (vnoise(x / t.escala, z / t.escala) - .5) * 2;
      else if (t.tipo === 'vale') h -= t.prof * Math.exp(-((x / t.larg) ** 2));
    }
    return h;
  }

  /* ---- ajuste da pista ao terreno (mesma ideia do test-roads-fit: greide - folga de projeto x terreno final), so o essencial ---- */
  function ajuste() {
    const out = { asf: { m: 0, normalM: 0, flutM: 0, afunM: 0, max: 0 }, terra: { m: 0, normalM: 0, flutM: 0, afunM: 0, max: 0 }, pontes: { n: 0, baseFlutuaMax: 0, baseEnterraMin: 1e9, colunas: 0, vaoMax: 0, planejadasSemMalha: 0 }, exemplos: [] };
    const juncoes = ROADS_NET ? ROADS_NET.junctions.map(J => [J.x, J.z]) : [];
    const todas = [];
    for (const [id2, pf2] of ROAD_BEDS) if (pf2) for (let k = 0; k < pf2.amostras.length; k += 4) todas.push([pf2.amostras[k].x, pf2.amostras[k].z, pf2.amostras[k].roadS, id2]);
    for (const [id, pf] of ROAD_BEDS) {
      if (!pf) continue;
      const terra = pf.tipo === 'terra', C = terra ? out.terra : out.asf, am = pf.amostras, n = am.length - 1, esp = (am[n].roadS - am[0].roadS) / Math.max(1, n), stride = Math.max(1, Math.round(3 / Math.max(.01, esp))), mLinha = stride * esp;
      const drop = terra ? ROAD_DROP_TERRA : ROAD_DROP_ASFALTO, metade = pf.largura / 2, pinos = (pf.cotasFixas || []).filter(k => k > 0 && k < n);
      // terra: a pista JA e a superficie (terreno + 1,2 cm): mede a malha desenhada (vertice central de cada secao) contra o terreno final
      const meioTerra = new Map();
      if (terra) { const raiz = roadsRaizDe(id); if (raiz && raiz.userData.visual) for (const g of raiz.userData.visual.children) { const pv = g.userData.roadGrade, P = g.children[0].geometry.attributes.position.array, l = Math.ceil(pv.largura / .45 / 2) * 2 + 1, mid = (l - 1) / 2; for (let i = 0; i < pv.amostras.length; i++) { const o = (i * l + mid) * 3; meioTerra.set(pv.amostras[i], [P[o], P[o + 1], P[o + 2]]); } } }
      const raioCurva = i => { const e = Math.max(1, Math.round(8 / Math.max(.01, esp))), a = am[Math.max(0, i - e)], b = am[i], c = am[Math.min(n, i + e)]; const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z), A2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)); return A2 < 1e-9 ? 1e9 : ab * bc * ca / (2 * A2); };
      const curvaZ = new Uint8Array(n + 1); { const dil = Math.round(20 / Math.max(.01, esp)); for (let i = 0; i <= n; i++) if (raioCurva(i) < 60) for (let j = Math.max(0, i - dil); j <= Math.min(n, i + dil); j++) curvaZ[j] = 1; }
      for (let i = 0; i <= n; i += stride) {
        const c = am[i], s = c.roadS; C.m += mLinha;
        if (c.roadEstrutura || c.roadLivre || (c.roadDistEstr !== undefined && c.roadDistEstr < 24) || curvaZ[i] || c.roadJunc > 0.001) continue;
        if ((pf.estruturas || []).some(q => q.kind === 'tunnel' && Math.max(0, q.s0 - s, s - q.s1) < 40)) continue;
        if (pinos.some(k => Math.abs(am[k].roadS - s) < 24)) continue;
        if (juncoes.some(j => Math.hypot(j[0] - c.x, j[1] - c.z) < 45)) continue;
        if (todas.some(b => b[3] !== id ? Math.hypot(b[0] - c.x, b[1] - c.z) < RAIO_VIZ : Math.abs(b[2] - s) > 90 && Math.hypot(b[0] - c.x, b[1] - c.z) < RAIO_VIZ)) continue;   // outro ramo a < 30 m (a mistura 1/d^4 das plataformas, passo 6 do lote 2)
        const nx = c.roadNormal[0], nz = c.roadNormal[1];
        let mx = -1e9, mn = 1e9;
        if (terra) { const m = meioTerra.get(c); if (!m) continue; const th = tri(m[0], m[2]); if (th === null) continue; mx = mn = (m[1] - th) - 0.012; }
        else for (const f of [-1, -.5, 0, .5, 1]) { const th = tri(c.x + nx * f * metade, c.z + nz * f * metade); if (th === null) continue; const dev = (c.y - drop) - th; mx = Math.max(mx, dev); mn = Math.min(mn, dev); }
        if (mx < -1e8) continue;
        C.normalM += mLinha; C.max = Math.max(C.max, mx, -mn);
        if (mx > BANDA) C.flutM += mLinha;
        if (mn < -BANDA) C.afunM += mLinha;
        if ((mx > BANDA || mn < -BANDA) && out.exemplos.length < 6) out.exemplos.push({ via: id, tipo: pf.tipo, s: fmt(s), x: fmt(c.x), z: fmt(c.z), mx: fmt(mx), mn: fmt(mn) });
      }
      for (const pt of pf.pontes || []) {
        out.pontes.n++;
        const apoios = [pt.s0, ...pt.pilares.map(q => q.s), pt.s1]; for (let k = 0; k < apoios.length - 1; k++) out.pontes.vaoMax = Math.max(out.pontes.vaoMax, apoios[k + 1] - apoios[k] - pt.S);
        for (const pl of pt.pilares) for (const c of pl.cols) { const th = tri(c.x, c.z); if (th === null) continue; out.pontes.colunas++; out.pontes.baseFlutuaMax = Math.max(out.pontes.baseFlutuaMax, c.base - th); out.pontes.baseEnterraMin = Math.min(out.pontes.baseEnterraMin, th - c.base); }
        if (pt.pilares.length !== Math.ceil(pt.L / pt.S) - 1) out.pontes.planejadasSemMalha++;
      }
    }
    if (out.pontes.baseEnterraMin > 1e8) out.pontes.baseEnterraMin = null;
    return out;
  }

  /* ---- fotografia do estado (terreno, greide, malhas, pilares) e comparacao ---- */
  function foto() {
    if (typeof terraBarrancoDescarregar === 'function') terraBarrancoDescarregar();   // barrancos da estrada de chao sao refeitos logo depois da pincelada
    const ids = [...ROAD_BEDS.keys()].sort();
    const F = { hg: HG.slice(), am: {}, malhas: {}, pil: {}, remendos: {} };
    for (const id of ids) {
      const pf = ROAD_BEDS.get(id); if (!pf) continue;
      F.am[id] = { y: Float64Array.from(pf.amostras, a => a.y), obra: Float64Array.from(pf.amostras, a => a.roadObra), est: Int8Array.from(pf.amostras, a => a.roadEstrutura === 'bridge' ? 1 : a.roadEstrutura === 'tunnel' ? 2 : 0) };
      F.pil[id] = (pf.pontes || []).map(p => [p.s0, p.L, p.pilares.length, ...p.pilares.flatMap(q => q.cols.flatMap(c => [c.x, c.z, c.base]))]);
      const raiz = roadsRaizDe(id); if (!raiz) continue;
      const lista = [];
      if (raiz.userData.visual) raiz.userData.visual.traverse(o => { if (o.isMesh) lista.push(o.geometry.attributes.position.array.slice()); });
      if (raiz.userData.ponte) raiz.userData.ponte.traverse(o => { if (o.isMesh) lista.push(o.geometry.attributes.position.array.slice()); });
      F.malhas[id] = lista;
    }
    const g = roadsRemendosGrupo();
    if (g) for (const m of g.children) if (m.isMesh) F.remendos[m.name] = m.geometry.attributes.position.array.slice();
    return F;
  }
  function comparar(A, B) {
    const R = { hg: 0, am: 0, malha: 0, remendo: 0, pilar: 0, malhaIncompativel: [], hgOnde: null };
    for (let i = 0; i < A.hg.length; i++) { const d = Math.abs(A.hg[i] - B.hg[i]); if (d > R.hg) { R.hg = d; R.hgOnde = [X0 + (i % W1) * CS, Z0 + Math.floor(i / W1) * CS]; } }
    for (const id of Object.keys(A.am)) {
      if (!B.am[id]) { R.malhaIncompativel.push('via ' + id + ' ausente'); continue; }
      if (A.am[id].y.length !== B.am[id].y.length) { R.malhaIncompativel.push('via ' + id + ' amostras ' + A.am[id].y.length + '/' + B.am[id].y.length); continue; }
      for (let i = 0; i < A.am[id].y.length; i++) { R.am = Math.max(R.am, Math.abs(A.am[id].y[i] - B.am[id].y[i]), Math.abs(A.am[id].obra[i] - B.am[id].obra[i])); if (A.am[id].est[i] !== B.am[id].est[i]) R.malhaIncompativel.push('via ' + id + ' estrutura na amostra ' + i); }
      const pa = A.pil[id], pb = B.pil[id];
      if (JSON.stringify(pa.map(p => p.length)) !== JSON.stringify(pb.map(p => p.length))) R.malhaIncompativel.push('via ' + id + ' pilares ' + JSON.stringify(pa.map(p => p[2])) + '/' + JSON.stringify(pb.map(p => p[2])));
      else for (let k = 0; k < pa.length; k++) for (let j = 0; j < pa[k].length; j++) R.pilar = Math.max(R.pilar, Math.abs(pa[k][j] - pb[k][j]));
      const la = A.malhas[id] || [], lb = B.malhas[id] || [];
      if (la.length !== lb.length) { R.malhaIncompativel.push('via ' + id + ' partes ' + la.length + '/' + lb.length); continue; }
      for (let k = 0; k < la.length; k++) {
        if (la[k].length !== lb[k].length) { R.malhaIncompativel.push('via ' + id + ' malha ' + k + ' vertices ' + la[k].length / 3 + '/' + lb[k].length / 3); continue; }
        for (let j = 0; j < la[k].length; j++) { const d = Math.abs(la[k][j] - lb[k][j]); if (d > R.malha) R.malha = d; }
      }
    }
    for (const nome of Object.keys(A.remendos)) {
      const a = A.remendos[nome], b = B.remendos[nome];
      if (!b || a.length !== b.length) { R.malhaIncompativel.push(nome + ' vertices ' + a.length / 3 + '/' + (b ? b.length / 3 : 'ausente')); continue; }
      for (let j = 0; j < a.length; j++) R.remendo = Math.max(R.remendo, Math.abs(a[j] - b[j]));
    }
    for (const k of ['hg', 'am', 'malha', 'remendo', 'pilar']) R[k] = fmt(R[k]);
    return R;
  }

  /* ---- alvo: reconstrucao completa a partir do terreno natural guardado ---- */
  let nat0 = null, defs = null, ids = null, raizes = null;
  function completo() {
    aplicarTerrenoVias(defs);
    roadsAtualizarVias({ completo: true, C: ids.slice(), vias: ids.slice(), mundo: null });   // completo: roadsLigar + todas as malhas + todos os remendos
  }
  function reset() {
    for (let i = 0; i < HG.length; i++) HG[i] = nat0[i];
    ROAD_TERRAIN.clear();
    completo();
  }
  function esculpir(cx, cz, r, amp) {
    const idx = [], dh = [];
    const ix0 = Math.max(1, Math.floor((cx - r - X0) / CS)), ix1 = Math.min(NX - 1, Math.ceil((cx + r - X0) / CS)), iz0 = Math.max(1, Math.floor((cz - r - Z0) / CS)), iz1 = Math.min(NZ - 1, Math.ceil((cz + r - Z0) / CS));
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const d = Math.hypot(X0 + ix * CS - cx, Z0 + iz * CS - cz); if (d > r) continue;
      const v = amp * (0.5 + 0.5 * Math.cos(Math.PI * d / r)); if (Math.abs(v) < 1e-5) continue;
      idx.push(iz * W1 + ix); dh.push(v);
    }
    return { idx: Int32Array.from(idx), dh: Float32Array.from(dh) };
  }
  const pontoVia = (id, f) => { const pf = ROAD_BEDS.get(id), a = pf.amostras[Math.max(0, Math.min(pf.amostras.length - 1, Math.round(f * (pf.amostras.length - 1))))]; return [a.x, a.z]; };

  /* ---- prepara o alvo: mapa real (raizes do jogo) ou fixture (terreno sintetico + vias) ---- */
  function preparar(fx) {
    if (fx) {
      aplicarTerrenoVias([]);
      const [cx, cz] = CFG.centro, meia = CFG.meia;
      const i0 = Math.ceil((cx - meia - X0) / CS), i1 = Math.floor((cx + meia - X0) / CS), j0 = Math.ceil((cz - meia - Z0) / CS), j1 = Math.floor((cz + meia - Z0) / CS);
      for (let iz = j0; iz <= j1; iz++) for (let ix = i0; ix <= i1; ix++) HG[iz * W1 + ix] = alturaFix(fx.terreno, X0 + ix * CS - cx, Z0 + iz * CS - cz);
      defs = fx.vias.map(v => ({ id: v.id, type: 'prefab', ref: 'via-spline', name: 'fixture', pos: [0, 0, 0], p: { suavidade: 12, calcada: v.p.tipo === 'terra' ? 0 : 2, ...v.p, pontos: v.p.pontos.map(q => [q[0] + cx, q[1] + cz, ...(q.length > 2 ? [q[2], q[3]] : [])]) } }));
      aplicarTerrenoVias(defs); roadsLigar(defs);
      raizes = defs.map(d => mapBuildObject(d)); for (const r of raizes) mapObjects.push(r);
      if (typeof scene !== 'undefined') for (const r of raizes) scene.add(r);
    } else {
      raizes = mapObjects.filter(r => r.userData.def && r.userData.def.ref === 'via-spline');
      defs = raizes.map(r => r.userData.def);
    }
    ids = defs.map(d => d.id);
    nat0 = HG.slice(); for (const [i, d] of ROAD_TERRAIN) nat0[i] -= d;   // terreno NATURAL
    completo();
  }
  function limpar(fx) {
    if (!fx) return;
    for (const r of raizes) { if (r.userData.ponte && r.userData.ponte.userData.colRegistrados) for (const b of r.userData.ponte.userData.colisores) removeCollider(b); mapObjects.splice(mapObjects.indexOf(r), 1); if (r.parent) r.parent.remove(r); }
    const g = roadsRemendosGrupo(); if (g && g.parent) g.parent.remove(g);
  }

  /* ---- centros de esculpir: sobre cada via, num cruzamento e numa ponte ---- */
  function centros() {
    const L = [];
    for (const id of ids) {
      const pf = ROAD_BEDS.get(id); if (!pf) continue;
      L.push({ nome: 'via ' + id + ' 40%', p: pontoVia(id, .4) }, { nome: 'via ' + id + ' 75%', p: pontoVia(id, .75) });
      const q = (pf.estruturas || []).find(e => e.kind === 'bridge'); if (q) { const a = pf.amostras.find(a => a.roadS >= (q.s0 + q.s1) / 2); if (a) L.push({ nome: 'ponte ' + id, p: [a.x, a.z], ponte: true }); }
    }
    if (ROADS_NET) for (const J of ROADS_NET.junctions.slice(0, 2)) L.push({ nome: 'cruzamento ' + J.id, p: [J.x, J.z], cruz: true });
    return L;
  }

  const resultados = [];
  function cenario(rotulo, c, r, amp) {
    reset();
    const F0 = foto(), A0 = ajuste();
    const { idx, dh } = esculpir(c.p[0], c.p[1], r, amp);
    const t0 = performance.now(); const res = terrenoAplicarDelta(idx, dh); const ms = performance.now() - t0;
    const out = { rotulo, centro: c.nome, raio: r, amp, vertices: idx.length, ms: fmt(ms), msCalculo: res ? fmt(res.msCalculo) : null, msTerreno: res ? fmt(res.msTerreno) : null, msMalhas: res ? fmt(res.msMalhas) : null, completo: !!(res && res.completo), motivo: res && res.motivo, vias: res ? res.vias.length : 0, afetadas: res ? res.C.length : 0, mudadas: res ? res.mudadas : 0, partes: res ? res.partes : null };
    if (res && res.regiao) out.regiao = [res.regiao.ix1 - res.regiao.ix0 + 1, res.regiao.iz1 - res.regiao.iz0 + 1];
    out.ajuste = ajuste(); out.ajusteAntes = A0;
    const F1 = foto();
    const tc = performance.now(); completo(); out.msCompleto = fmt(performance.now() - tc);
    const F2 = foto();
    out.igual = comparar(F1, F2);
    out.mudou = comparar(F0, F2);   // quanto o esculpir mexeu (para ver que o teste exercita algo)
    return out;
  }
  function desfazer(rotulo, c, r, amp) {
    reset();
    const F0 = foto();
    const a = esculpir(c.p[0], c.p[1], r, amp), b = esculpir(c.p[0] + r * .6, c.p[1] + r * .3, r * .8, -amp * .6);
    terrenoAplicarDelta(a.idx, a.dh); terrenoAplicarDelta(b.idx, b.dh);
    terrenoAplicarDelta(b.idx, Float32Array.from(b.dh, v => -v)); terrenoAplicarDelta(a.idx, Float32Array.from(a.dh, v => -v));
    const F1 = foto(), nat1 = HG.slice(); for (const [i, d] of ROAD_TERRAIN) nat1[i] -= d;
    let dn = 0; for (let i = 0; i < nat1.length; i++) dn = Math.max(dn, Math.abs(nat1[i] - nat0[i]));
    const cmp = comparar(F0, F1); cmp.naturalMax = fmt(dn);
    return { rotulo, centro: c.nome, raio: r, amp, igualOriginal: cmp };
  }

  function rodarAlvo(fx) {
    preparar(fx);
    const out = { alvo: fx ? fx.id : 'real', vias: ids.length, comprimento: fmt([...ROAD_BEDS.values()].reduce((t, p) => t + (p ? p.comprimento : 0), 0)), cenarios: [], desfazer: [], erro: null };
    try {
      const C = centros(), principal = C.filter(c => !c.cruz && !c.ponte), especiais = C.filter(c => c.cruz || c.ponte);
      const combos = CFG.quick ? [[45, 2], [45, -2], [80, 5]] : [[20, 2], [45, 2], [80, 2], [20, -2], [45, -2], [80, -2], [20, 5], [45, 5], [80, 5]];
      const c0 = principal[0] || C[0];
      for (const [r, amp] of combos) out.cenarios.push(cenario('grade', c0, r, amp));
      for (const c of principal.slice(1, CFG.quick ? 2 : 4)) out.cenarios.push(cenario('via', c, 45, 3));
      for (const c of especiais.slice(0, CFG.quick ? 2 : 4)) { out.cenarios.push(cenario('especial', c, 45, 2), cenario('especial', c, 60, -2)); }
      out.desfazer.push(desfazer('desfazer', c0, 45, 3));
      if (especiais[0]) out.desfazer.push(desfazer('desfazer', especiais[0], 45, 2));
      // linha de base de ajuste (sem esculpir): terreno original
      reset(); out.base = ajuste();
      // tempo da reconstrucao completa de referencia
      const t = performance.now(); completo(); out.msCompletoRef = fmt(performance.now() - t);
    } catch (e) { out.erro = String(e && e.stack || e).slice(0, 800); }
    // devolve o terreno natural original
    try { for (let i = 0; i < HG.length; i++) HG[i] = nat0[i]; ROAD_TERRAIN.clear(); } catch (e) { /* sem importancia */ }
    limpar(fx);
    return out;
  }

  const res = { map: MAPDATA.__file || '', alvos: [] };
  scene.updateMatrixWorld(true);
  if (!CFG.soFixtures) { const r = rodarAlvo(null); if (r.vias) res.alvos.push(r); }
  for (const fx of CFG.fixtures) res.alvos.push(rodarAlvo(fx));
  return res;
}

/* ------------------------------------------------------------------------------------------------------------------------------
   Veredictos (node). */
function veredicto(mapa, r, falhas, avisos, base) {
  const nome = mapa + '#' + r.alvo, f = (c, m) => { if (!c) falhas.push(nome + ': ' + m); }, a = (c, m) => { if (c) avisos.push(nome + ': ' + m); };
  if (r.erro) { falhas.push(nome + ': erro no cenario: ' + r.erro); return; }
  const real = r.alvo === 'real';
  for (const c of r.cenarios) {
    const t = `[${c.rotulo} ${c.centro} r${c.raio} ${c.amp > 0 ? '+' : ''}${c.amp} m]`;
    f(c.vertices > 0, `${t} sem vertices esculpidos`);
    // incremental == completo
    f(c.igual.hg <= 0.001, `${t} terreno incremental x completo difere ${c.igual.hg} m (> 1 mm) em ${JSON.stringify(c.igual.hgOnde)}`);
    f(c.igual.am <= 0.001, `${t} greide incremental x completo difere ${c.igual.am} m (> 1 mm)`);
    f(c.igual.malha <= 0.001, `${t} malha da via incremental x completa difere ${c.igual.malha} m (> 1 mm)`);
    f(c.igual.remendo <= 0.001, `${t} remendo incremental x completo difere ${c.igual.remendo} m (> 1 mm)`);
    f(c.igual.pilar <= 0.001, `${t} pilar/encontro incremental x completo difere ${c.igual.pilar} m (> 1 mm)`);
    f(c.igual.malhaIncompativel.length === 0, `${t} malhas incompativeis: ${c.igual.malhaIncompativel.slice(0, 3).join('; ')}`);
    // flutua/afunda
    for (const tipo of ['asf', 'terra']) {
      const A = c.ajuste[tipo], A0 = c.ajusteAntes[tipo]; if (!A.normalM) continue;
      const frac = (A.flutM + A.afunM) / A.normalM, frac0 = (A0.flutM + A0.afunM) / Math.max(1, A0.normalM);
      if (real && tipo === 'asf') { f(A.max <= 0.06 || A.max <= A0.max + 0.005, `${t} asfalto fora do greide em ${A.max} m (> 6 cm)`); f(frac <= frac0 + 0.005 + 0.05 * 0, `${t} asfalto fora de +-2 cm em ${(frac * 100).toFixed(1)}% (antes ${(frac0 * 100).toFixed(1)}%)`); }
      else { f(A.flutM === 0 && A.afunM === 0, `${t} ${tipo} fora de +-2 cm: flutua ${A.flutM.toFixed(0)} m / afunda ${A.afunM.toFixed(0)} m de ${A.normalM.toFixed(0)} m (max ${A.max} m) ${JSON.stringify(A.exemplos || c.ajuste.exemplos.slice(0, 2))}`); }
    }
    const P = c.ajuste.pontes;
    f(P.baseFlutuaMax <= 0.05, `${t} base de pilar flutua ${P.baseFlutuaMax} m (> 5 cm)`);
    f(P.baseEnterraMin === null || P.baseEnterraMin >= 0.3, `${t} base de pilar so ${P.baseEnterraMin} m abaixo do terreno (< 0,3 m)`);
    f(P.planejadasSemMalha === 0 && P.vaoMax <= 0.5, `${t} plano de pilares inconsistente (planos ${P.planejadasSemMalha}, vao excedente ${P.vaoMax} m)`);
    a(c.completo, `${t} caiu na reconstrucao completa: ${c.motivo}`);
  }
  for (const d of r.desfazer) {
    const t = `[${d.rotulo} ${d.centro}]`, g = d.igualOriginal;
    f(g.naturalMax <= 0.0001, `${t} desfazer: terreno natural nao voltou ao original (${g.naturalMax} m)`);
    f(g.hg <= 0.001 && g.am <= 0.001 && g.malha <= 0.001 && g.remendo <= 0.001 && g.pilar <= 0.001, `${t} desfazer: estado difere do original (terreno ${g.hg}, greide ${g.am}, malha ${g.malha}, remendo ${g.remendo}, pilar ${g.pilar} m)`);
    f(g.malhaIncompativel.length === 0, `${t} desfazer: malhas incompativeis ${g.malhaIncompativel.slice(0, 2).join('; ')}`);
  }
}

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-roadssculpt-profile'));
  const server = http.createServer(require('../electron/static-server')(root)); await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const fixturesJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'roads-fit-fixtures.json'), 'utf8'));
  const resultados = [], falhas = [], avisos = [];
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 1500000);
  for (const mapa of MAPAS) {
    const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
    win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) console.log('[jogo]', String(ev.message).slice(0, 300)); });
    const teste = /world/.test(mapa) ? '37,0.3,80,180' : '0,0,2100,0';
    try {
      await new Promise((ok, bad) => { win.webContents.once('did-finish-load', ok); win.webContents.once('did-fail-load', (e, c, d) => bad(new Error(d))); win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + teste + '&map=' + mapa + extraQ); });
      await win.webContents.executeJavaScript(`new Promise((r, bad) => { const t0 = performance.now(), t = setInterval(() => {
        if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
        if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); }
        else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('jogo nao iniciou')); }
      }, 300); })`);
      const fixtures = comFixtures && /vale-do-sul/.test(mapa) ? fixturesJson.fixtures.filter(f => FIXTURES_USADAS.includes(f.id)) : [];
      const CFG = { centro: fixturesJson.centro, meia: fixturesJson.meia, fixtures, quick, soFixtures: false };
      const res = await win.webContents.executeJavaScript('(' + paginaSculpt.toString() + ')(' + JSON.stringify(CFG) + ')');
      resultados.push({ mapa, res });
      for (const r of res.alvos) veredicto(mapa, r, falhas, avisos);
    } catch (e) { falhas.push(mapa + ': ' + (e && e.message || e)); }
    win.destroy();
  }
  clearTimeout(timer);
  console.log('\n=== test-roads-sculpt ===');
  const tempos = [], temposTipicos = [], temposEspeciais = [];
  for (const { mapa, res } of resultados) for (const r of res.alvos) {
    if (r.erro) { console.log((mapa + '#' + r.alvo).padEnd(44), 'ERRO', r.erro.slice(0, 200)); continue; }
    const cs = r.cenarios, igual = cs.reduce((m, c) => Math.max(m, c.igual.hg, c.igual.am, c.igual.malha, c.igual.remendo, c.igual.pilar), 0);
    const ms = cs.map(c => c.ms), tip = cs.filter(c => c.raio >= 30 && c.raio <= 60 && !c.completo && c.rotulo !== 'especial').map(c => c.ms);
    tempos.push(...ms); temposTipicos.push(...tip); temposEspeciais.push(...cs.filter(c => c.rotulo === 'especial').map(c => c.ms));
    const flut = Math.max(...cs.map(c => ['asf', 'terra'].reduce((m, t) => Math.max(m, c.ajuste[t].normalM ? (c.ajuste[t].flutM + c.ajuste[t].afunM) / c.ajuste[t].normalM : 0), 0)));
    const mexeu = Math.max(...cs.map(c => c.mudou.hg));
    console.log((mapa + '#' + r.alvo).padEnd(44), `${String(r.vias).padStart(2)} via(s) ${String(r.comprimento).padStart(6)} m | cenarios ${String(cs.length).padStart(2)} | incr==compl max ${igual.toFixed(4)} m | fora +-2cm ${(flut * 100).toFixed(1)}% | esculpiu ate ${mexeu} m | ms incr p50 ${pct(ms, .5)} max ${Math.max(...ms).toFixed(0)} (r30-60: p50 ${pct(tip, .5)} max ${tip.length ? Math.max(...tip).toFixed(0) : '-'}) | completo ${r.msCompletoRef} ms`);
  }
  function pct(a, p) { if (!a.length) return '-'; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(0); }
  console.log(`tempo da atualizacao incremental (todas): p50 ${pct(tempos, .5)} p95 ${pct(tempos, .95)} max ${tempos.length ? Math.max(...tempos).toFixed(0) : '-'} ms; regiao tipica (r 30-60 m): p50 ${pct(temposTipicos, .5)} p95 ${pct(temposTipicos, .95)} max ${temposTipicos.length ? Math.max(...temposTipicos).toFixed(0) : '-'} ms`);
  const lim = quick ? 250 : 250;
  if (temposTipicos.length && Math.max(...temposTipicos) > lim) falhas.push(`tempo: atualizacao incremental max ${Math.max(...temposTipicos).toFixed(0)} ms na regiao tipica (> ${lim} ms de teto duro; meta 100 ms)`);
  // cruzamento/ponte sob o pincel: refaz remendos do cruzamento e a malha mesclada da ponte (mais caro); teto duro 400 ms, meta 100 ms
  if (temposEspeciais.length && Math.max(...temposEspeciais) > 400) falhas.push(`tempo: atualizacao incremental max ${Math.max(...temposEspeciais).toFixed(0)} ms com cruzamento/ponte sob o pincel (> 400 ms)`);
  if (temposEspeciais.length) avisos.push(`[meta] com cruzamento/ponte sob o pincel: p50 ${pct(temposEspeciais, .5)} max ${Math.max(...temposEspeciais).toFixed(0)} ms (meta <= 100 ms; refaz remendos e a malha da ponte)`);
  if (temposTipicos.length) avisos.push(`[meta] atualizacao incremental na regiao tipica: p50 ${pct(temposTipicos, .5)} p95 ${pct(temposTipicos, .95)} max ${Math.max(...temposTipicos).toFixed(0)} ms (meta <= 100 ms)`);
  if (avisos.length) { console.log('\nAVISOS (' + avisos.length + '):'); avisos.slice(0, 40).forEach(x => console.log('  ' + x)); }
  const j = arg('--json'); if (j) fs.writeFileSync(path.resolve(j), JSON.stringify(resultados, null, 1));
  if (falhas.length) { console.log('\nFALHAS (' + falhas.length + '):'); falhas.slice(0, 60).forEach(x => console.log('  ' + x.slice(0, 400))); }
  console.log(falhas.length ? '\nRESULTADO: FALHOU' : '\nRESULTADO: OK');
  app.exit(falhas.length ? 1 : 0);
});
