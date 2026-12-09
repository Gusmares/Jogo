/* ---------------- TERRENO FINO: relevo e pintura em detalhe, só onde alguém mexeu ----------------
   A grade do terreno (HG) tem 6-8 m por ponto. Aqui cada célula dela pode ganhar 16 x 16 pontos (~0,5 m) que guardam a DIFERENÇA para o chão grosso:
   altura (m) e pintura (4 canais: terra, rocha, grama, sem capim). Altura final = chão grosso + diferença, então a física, o personagem e o capim sentem o detalhe,
   e esculpir o chão grosso depois carrega o detalhe junto. Célula sem nada não custa nada.
   Na tela: a célula detalhada sai da malha grossa e entra num bloco de 8 x 8 células com malha fina (as bordas coincidem com a grossa: sem frestas). */
const TerrenoDetalhe = (() => {
  const S = 16, N = S + 1, VERTS = N * N, IND = S * S * 6, VAGAS = 64, LIMITE = 60;
  const CANAIS = 12;                 // 0-3 pintura base (terra, rocha, grama, sem capim); 4-11 materiais da biblioteca (terreno-materiais.js)
  const pedacos = new Map();        // célula -> { h: Float32Array|null, p: Int16Array|null (canais 0-3), q: Int16Array|null (4-11), m: Float32Array|null (máscara das vias) }
  const ativas = new Set(), sujas = new Set(), blocos = new Map(), semGrossa = new Map();   // semGrossa: ladrilho grosso -> Set de células tiradas
  const chave = (cx, cz) => cz * NX + cx;
  let iniciado = false;             // a malha do terreno (TERRAIN) só existe depois que terrain.js terminou
  const passo = () => CS / S;

  /* sobre uma via o detalhe some (a pista manda): 0 na pista, 1 a partir de 1,8 m dela */
  function mascara(cx, cz) {
    const m = new Float32Array(S * S).fill(1);
    if (typeof ROAD_CELLS === 'undefined' || !ROAD_CELLS.size) return m;
    for (let l = 0; l < S; l++) for (let k = 0; k < S; k++) {
      const x = X0 + (cx + k / S) * CS, z = Z0 + (cz + l / S) * CS;
      let folga = Infinity;
      for (let gx = Math.floor((x - 2) / ROAD_CELL_SIZE); gx <= Math.floor((x + 2) / ROAD_CELL_SIZE); gx++)
        for (let gz = Math.floor((z - 2) / ROAD_CELL_SIZE); gz <= Math.floor((z + 2) / ROAD_CELL_SIZE); gz++)
          for (const { a, dx, dz, l2, limite, b } of ROAD_CELLS.get(gx + ',' + gz) || []) {
            if (a.roadEstrutura || b.roadEstrutura) continue;
            const sx = x - a.x, sz = z - a.z, t = clamp((sx * dx + sz * dz) / l2, 0, 1);
            folga = Math.min(folga, Math.hypot(sx - dx * t, sz - dz * t) - limite);
          }
      if (folga < 1.8) m[l * S + k] = smooth(.3, 1.8, folga);
    }
    return m;
  }
  /* diferença de altura no ponto fino (fx,fz) da grade inteira */
  function valor(fx, fz) {
    const cx = fx >> 4, cz = fz >> 4, p = pedacos.get(chave(cx, cz));
    if (!p || !p.h) return 0;
    const i = (fz & 15) * S + (fx & 15);
    return p.h[i] * (p.m || (p.m = mascara(cx, cz)))[i];
  }
  function altura(x, z) {
    if (!ativas.size) return 0;
    const gx = (x - X0) / CS, gz = (z - Z0) / CS;
    if (!(gx >= 0 && gz >= 0 && gx < NX && gz < NZ) || !ativas.has(chave(Math.floor(gx), Math.floor(gz)))) return 0;
    const u = gx * S, w = gz * S, i = Math.floor(u), j = Math.floor(w), tx = u - i, tz = w - j;
    if (tx + tz <= 1) { const a = valor(i, j); return a + tx * (valor(i + 1, j) - a) + tz * (valor(i, j + 1) - a); }
    const d = valor(i + 1, j + 1);
    return d + (1 - tx) * (valor(i, j + 1) - d) + (1 - tz) * (valor(i + 1, j) - d);
  }
  /* pesos da célula grossa nos seus 4 cantos, na mesma triangulação da malha */
  const cantos = (a, u, v) => u + v <= 1 ? [a, 1 - u - v, a + 1, u, a + W1, v] : [a + W1 + 1, u + v - 1, a + 1, 1 - v, a + W1, 1 - u];
  const grossa = (c, canal) => { const A = canal < 4 ? TERRAIN_PAINT : TERRAIN_LIB, n = canal < 4 ? 4 : 8, k = canal < 4 ? canal : canal - 4; return A[c[0] * n + k] * c[1] + A[c[2] * n + k] * c[3] + A[c[4] * n + k] * c[5]; };
  function ajusteDePintura(fx, fz, canal) {
    const p = pedacos.get(chave(fx >> 4, fz >> 4));
    if (!p) return 0;
    const i = (fz & 15) * S + (fx & 15);
    return canal < 4 ? (p.p ? p.p[i * 4 + canal] : 0) : (p.q ? p.q[i * 8 + canal - 4] : 0);
  }
  /* pintura efetiva (0..255) num ponto qualquer: a grossa mais o ajuste fino */
  function pintura(x, z, canal) {
    const gx = (x - X0) / CS, gz = (z - Z0) / CS;
    if (!(gx >= 0 && gz >= 0 && gx < NX && gz < NZ)) return 0;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const base = grossa(cantos(iz * W1 + ix, gx - ix, gz - iz), canal);
    return ativas.has(chave(ix, iz)) ? clamp(base + ajusteDePintura(Math.round(gx * S), Math.round(gz * S), canal), 0, 255) : base;
  }

  /* quanto o chão está coberto (0..1) por algo que tira o capim: terra, rocha, "tirar capim" ou material da biblioteca */
  function coberto(x, z) {
    let v = Math.max(pintura(x, z, 0), pintura(x, z, 1), pintura(x, z, 3));
    if (v < 255 && TerrenoMateriais.mats.some(Boolean)) { let s = 0; for (let k = 4; k < CANAIS; k++) s += pintura(x, z, k); v = Math.max(v, Math.min(255, s)); }
    return v / 255;
  }

  /* ---------------- edição ---------------- */
  /* pontos finos dentro do círculo */
  function percorrer(x, z, raio, fn) {
    const p = passo(), cu = (x - X0) / p, cw = (z - Z0) / p, r = raio / p;
    for (let j = Math.max(1, Math.ceil(cw - r)); j <= Math.min(NZ * S - 1, Math.floor(cw + r)); j++)
      for (let i = Math.max(1, Math.ceil(cu - r)); i <= Math.min(NX * S - 1, Math.floor(cu + r)); i++) {
        const d = Math.hypot(i - cu, j - cw) * p;
        if (d <= raio) fn(i, j, X0 + i * p, Z0 + j * p, d);
      }
  }
  const copia = p => p ? { h: p.h && p.h.slice(), p: p.p && p.p.slice(), q: p.q && p.q.slice() } : null;
  function pedacoPara(fx, fz, antes) {
    const cx = fx >> 4, cz = fz >> 4, k = chave(cx, cz);
    let p = pedacos.get(k);
    if (antes && !antes.has(k)) antes.set(k, copia(p));
    if (!p) pedacos.set(k, p = { h: null, p: null, q: null, m: null });
    return p;
  }
  function marcar(fx, fz) {
    for (let cz = (fz - 1) >> 4; cz <= (fz + 1) >> 4; cz++) for (let cx = (fx - 1) >> 4; cx <= (fx + 1) >> 4; cx++)
      if (cx >= 0 && cz >= 0 && cx < NX && cz < NZ) sujas.add(chave(cx, cz));
    for (let cz = (fz - 1) >> 4; cz <= fz >> 4; cz++) for (let cx = (fx - 1) >> 4; cx <= fx >> 4; cx++)
      if (cx >= 0 && cz >= 0) ativas.add(chave(cx, cz));
  }
  function somarAltura(fx, fz, dh, antes) {
    const p = pedacoPara(fx, fz, antes), i = (fz & 15) * S + (fx & 15);
    if (!p.h) p.h = new Float32Array(S * S);
    p.h[i] = clamp(p.h[i] + dh, -LIMITE, LIMITE);
    marcar(fx, fz);
  }
  /* muda a pintura do ponto: fn recebe os 12 canais efetivos (0..255) e altera no lugar */
  const valores = new Array(CANAIS).fill(0), base = new Array(CANAIS).fill(0);
  function pintar(fx, fz, fn, antes) {
    const p = pedacoPara(fx, fz, antes), cx = Math.min(NX - 1, fx >> 4), cz = Math.min(NZ - 1, fz >> 4);
    const c = cantos(cz * W1 + cx, fx / S - cx, fz / S - cz), i = (fz & 15) * S + (fx & 15);
    for (let k = 0; k < CANAIS; k++) { base[k] = grossa(c, k); valores[k] = clamp(base[k] + ajusteDePintura(fx, fz, k), 0, 255); }
    fn(valores);
    for (let k = 0; k < CANAIS; k++) {
      const d = Math.round(clamp(valores[k], 0, 255) - base[k]);
      if (k < 4) { if (!p.p) { if (!d) continue; p.p = new Int16Array(S * S * 4); } p.p[i * 4 + k] = d; }
      else { if (!p.q) { if (!d) continue; p.q = new Int16Array(S * S * 8); } p.q[i * 8 + k - 4] = d; }
    }
    marcar(fx, fz);
  }
  function marcarCelula(k) {
    const cx = k % NX, cz = Math.floor(k / NX);
    for (let z = cz - 1; z <= cz + 1; z++) for (let x = cx - 1; x <= cx + 1; x++) if (x >= 0 && z >= 0 && x < NX && z < NZ) sujas.add(chave(x, z));
    for (let z = cz - 1; z <= cz; z++) for (let x = cx - 1; x <= cx; x++) if (x >= 0 && z >= 0) ativas.add(chave(x, z));
  }
  function restaurar(k, snap) {
    if (snap) pedacos.set(k, Object.assign(copia(snap), { m: null }));
    else pedacos.delete(k);
    marcarCelula(k);
  }
  const copiar = k => copia(pedacos.get(k));
  /* o chão grosso mudou nessa região de vértices: refaz as células finas que estão nela */
  function sujarGrade(ix0, ix1, iz0, iz1) {
    if (!ativas.size) return;
    for (const k of ativas) { const cx = k % NX, cz = Math.floor(k / NX); if (cx >= ix0 - 1 && cx <= ix1 && cz >= iz0 - 1 && cz <= iz1) sujas.add(k); }
  }
  function viasMudaram() {
    if (!pedacos.size) return;
    for (const p of pedacos.values()) p.m = null;
    for (const k of ativas) sujas.add(k);
    aplicar();
  }

  /* ---------------- desenho ---------------- */
  const temAlgo = (cx, cz) => {
    for (let l = 0; l <= S; l++) for (let k = 0; k <= S; k++) {
      const fx = cx * S + k, fz = cz * S + l, p = pedacos.get(chave(fx >> 4, fz >> 4));
      if (!p) continue;
      const i = (fz & 15) * S + (fx & 15);
      if (p.h && Math.abs(p.h[i]) > .004) return true;
      if (p.p && (p.p[i * 4] || p.p[i * 4 + 1] || p.p[i * 4 + 2] || p.p[i * 4 + 3])) return true;
      if (p.q) for (let q = 0; q < 8; q++) if (p.q[i * 8 + q]) return true;
    }
    return false;
  };
  function novoBloco(id) {
    const g = new THREE.BufferGeometry(), n = VAGAS * VERTS;
    const attr = (nome, Tipo, itens, normalizado) => g.setAttribute(nome, new THREE.BufferAttribute(new Tipo(n * itens), itens, normalizado).setUsage(THREE.DynamicDrawUsage));
    attr('position', Float32Array, 3); attr('normal', Float32Array, 3); attr('color', Float32Array, 3); attr('uv', Float32Array, 2); attr('aPaint', Uint8Array, 4, true); attr('aLib0', Uint8Array, 3, true); attr('aLib1', Uint8Array, 3, true); attr('aLib2', Uint8Array, 2, true);
    const ind = new Uint32Array(VAGAS * IND);
    for (let s = 0, o = 0; s < VAGAS; s++) for (let l = 0; l < S; l++) for (let k = 0; k < S; k++) {
      const a = s * VERTS + l * N + k, b = a + 1, c = a + N, d = c + 1;
      ind[o++] = a; ind[o++] = c; ind[o++] = b; ind[o++] = b; ind[o++] = c; ind[o++] = d;
    }
    g.setIndex(new THREE.BufferAttribute(ind, 1));
    g.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(g, TERRAIN.tiles[0].mesh.material);
    mesh.name = 'terreno-detalhe'; mesh.receiveShadow = true; scene.add(mesh);
    const bloco = { id, mesh, celulas: [], onde: new Map() };
    blocos.set(id, bloco);
    return bloco;
  }
  function escrever(bloco, vaga, cx, cz) {
    const G = TERRAIN.geo.attributes, A = bloco.mesh.geometry.attributes, a = cz * W1 + cx, base = vaga * VERTS, p = passo();
    const GN = G.normal.array, GC = G.color.array, P = A.position.array, NO = A.normal.array, C = A.color.array, U = A.uv.array, PI = A.aPaint.array, L = [A.aLib0.array, A.aLib1.array, A.aLib2.array];
    for (let l = 0; l <= S; l++) for (let k = 0; k <= S; k++) {
      const v = base + l * N + k, fx = cx * S + k, fz = cz * S + l, c = cantos(a, k / S, l / S), x = X0 + (cx + k / S) * CS, z = Z0 + (cz + l / S) * CS;
      const [i0, w0, i1, w1, i2, w2] = c;
      P[v * 3] = x; P[v * 3 + 1] = HG[i0] * w0 + HG[i1] * w1 + HG[i2] * w2 + valor(fx, fz); P[v * 3 + 2] = z;
      // normal e cor interpoladas da malha grossa (sem emenda visível), com a inclinação do detalhe somada na normal
      let nx = GN[i0 * 3] * w0 + GN[i1 * 3] * w1 + GN[i2 * 3] * w2;
      const ny = GN[i0 * 3 + 1] * w0 + GN[i1 * 3 + 1] * w1 + GN[i2 * 3 + 1] * w2;
      let nz = GN[i0 * 3 + 2] * w0 + GN[i1 * 3 + 2] * w1 + GN[i2 * 3 + 2] * w2;
      nx -= (valor(fx + 1, fz) - valor(fx - 1, fz)) / (2 * p) * ny;
      nz -= (valor(fx, fz + 1) - valor(fx, fz - 1)) / (2 * p) * ny;
      const len = Math.hypot(nx, ny, nz) || 1;
      NO[v * 3] = nx / len; NO[v * 3 + 1] = ny / len; NO[v * 3 + 2] = nz / len;
      for (let q = 0; q < 3; q++) C[v * 3 + q] = GC[i0 * 3 + q] * w0 + GC[i1 * 3 + q] * w1 + GC[i2 * 3 + q] * w2;
      U[v * 2] = x * .1; U[v * 2 + 1] = z * .1;
      for (let q = 0; q < 4; q++) PI[v * 4 + q] = clamp(Math.round(grossa(c, q) + ajusteDePintura(fx, fz, q)), 0, 255);
      for (let q = 0; q < 8; q++) { const a3 = L[q / 3 | 0], tam = q < 6 ? 3 : 2; a3[v * tam + q % 3] = clamp(Math.round(grossa(c, q + 4) + ajusteDePintura(fx, fz, q + 4)), 0, 255); }
    }
  }
  function ladrilhoDe(cx, cz) {
    const bx = Math.floor(cx / TERRAIN.tw), bz = Math.floor(cz / TERRAIN.th);
    return TERRAIN.tiles.find(t => t.bx === bx && t.bz === bz);
  }
  function indiceGrosso(t, fora) {
    const ids = [];
    for (let iz = t.iz0; iz < t.iz0 + t.h; iz++) for (let ix = t.ix0; ix < t.ix0 + t.w; ix++) {
      if (fora.has(chave(ix, iz))) continue;
      const a = iz * W1 + ix, b = a + 1, c = a + W1, d = c + 1;
      ids.push(a, c, b, b, c, d);
    }
    return new THREE.BufferAttribute(new Uint32Array(ids), 1);
  }
  /* aplica na tela o que mudou desde a última chamada */
  function aplicar() {
    if (!sujas.size) return;
    const pronto = iniciado && TERRAIN.geo && TERRAIN.tiles.length;
    const tocados = new Map(), ladrilhos = new Set();
    for (const k of sujas) {
      const cx = k % NX, cz = Math.floor(k / NX), tem = temAlgo(cx, cz);
      if (tem) ativas.add(k); else ativas.delete(k);
      if (!pronto) continue;
      const id = (cx >> 3) + ',' + (cz >> 3);
      let bloco = blocos.get(id), vaga = bloco ? bloco.onde.get(k) : undefined;
      const t = ladrilhoDe(cx, cz);
      if (tem) {
        if (!bloco) bloco = novoBloco(id);
        if (vaga === undefined) {
          vaga = bloco.celulas.push(k) - 1; bloco.onde.set(k, vaga);
          if (t) { if (!semGrossa.has(t)) semGrossa.set(t, new Set()); semGrossa.get(t).add(k); ladrilhos.add(t); }
        }
        escrever(bloco, vaga, cx, cz);
        tocados.set(bloco, true);
      } else if (vaga !== undefined) {
        const ultima = bloco.celulas.pop(); bloco.onde.delete(k);
        if (ultima !== k) { bloco.celulas[vaga] = ultima; bloco.onde.set(ultima, vaga); escrever(bloco, vaga, ultima % NX, Math.floor(ultima / NX)); }
        tocados.set(bloco, true);
        if (t && semGrossa.has(t)) { semGrossa.get(t).delete(k); ladrilhos.add(t); }
      }
    }
    sujas.clear();
    for (const bloco of tocados.keys()) {
      const g = bloco.mesh.geometry;
      if (!bloco.celulas.length) { scene.remove(bloco.mesh); g.dispose(); blocos.delete(bloco.id); continue; }
      g.setDrawRange(0, bloco.celulas.length * IND);
      for (const nome of ['position', 'normal', 'color', 'uv', 'aPaint', 'aLib0', 'aLib1', 'aLib2']) g.attributes[nome].needsUpdate = true;
      const caixa = new THREE.Box3(), P = g.attributes.position.array, v = new THREE.Vector3();
      for (let i = 0, n = bloco.celulas.length * VERTS; i < n; i++) caixa.expandByPoint(v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
      caixa.getBoundingSphere(g.boundingSphere);
    }
    for (const t of ladrilhos) {
      const fora = semGrossa.get(t);
      if (fora && fora.size) { t.det = true; t.key = 'det'; t.mesh.geometry.setIndex(indiceGrosso(t, fora)); }
      else { semGrossa.delete(t); t.det = false; t.key = '1|1|1|1|1'; t.lv = 0; t.mesh.geometry.setIndex(t.cache.get(t.key)); }
    }
    if (ladrilhos.size && TERRAIN.lod) TERRAIN.lod.update(true);   // vizinhos de um ladrilho detalhado ficam na malha cheia
  }

  /* ---------------- arquivo do mapa ---------------- */
  const paraB64 = a => { const b = new Uint8Array(a.buffer); let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode.apply(null, b.subarray(i, i + 4096)); return btoa(s); };
  const deB64 = s => { const bin = atob(s), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return new Int16Array(b.buffer); };
  function codificar() {
    const h = {}, p = {}, mat = {};
    for (const [k, q] of pedacos) {
      if (q.h) { const a = Int16Array.from(q.h, v => Math.round(v * 100)); if (a.some(v => v)) h[k] = paraB64(a); }
      if (q.p && q.p.some(v => v)) p[k] = paraB64(q.p);
      if (q.q && q.q.some(v => v)) mat[k] = paraB64(q.q);
    }
    return Object.keys(h).length || Object.keys(p).length || Object.keys(mat).length ? { s: S, w: NX, h, p, q: mat } : null;
  }
  function ler(dados) {
    pedacos.clear();
    if (dados && dados.s === S && dados.w === NX) {
      const pega = k => { let q = pedacos.get(k); if (!q) pedacos.set(k, q = { h: null, p: null, q: null, m: null }); return q; };
      for (const [k, b64] of Object.entries(dados.h || {})) { const a = deB64(b64); if (a.length === S * S) pega(+k).h = Float32Array.from(a, v => v / 100); }
      for (const [k, b64] of Object.entries(dados.p || {})) { const a = deB64(b64); if (a.length === S * S * 4) pega(+k).p = a; }
      for (const [k, b64] of Object.entries(dados.q || {})) { const a = deB64(b64); if (a.length === S * S * 8) pega(+k).q = a; }
    }
    for (const k of pedacos.keys()) marcarCelula(k);
    for (const k of sujas) if (!temAlgo(k % NX, Math.floor(k / NX))) ativas.delete(k);
  }
  ler(typeof MAPDATA !== 'undefined' ? MAPDATA.terrainDetail : null);

  return {
    S, CANAIS, passo, altura, pintura, coberto, valor, percorrer, somarAltura, pintar, copiar, restaurar, sujarGrade, viasMudaram, aplicar, codificar, ler,
    iniciar() { iniciado = true; for (const k of ativas) sujas.add(k); aplicar(); },
    chaves: () => [...pedacos.keys()],
    estado: () => ({ pedacos: pedacos.size, celulas: ativas.size, blocos: blocos.size, ladrilhos: semGrossa.size })
  };
})();
