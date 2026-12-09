/* ---------------- ESTRADA DE CHÃO: barrancos e marcas de pneu ----------------
   BARRANCO: a estrada de terra fica "um nível abaixo" do terreno ao lado. A grade do terreno (6-8 m) não consegue escavar uma valeta estreita, então a pista continua
   na cota do chão e as BEIRADAS sobem: face de terra, topo com capim e volta suave ao terreno. p.rebaixo (m) por via; 0 = no nível do chão.
   A mesma função (terraBarranco) dá a altura da malha, da física (carGroundHeight) e do capim; onde há outra pista (cruzamento, saída) o barranco abre sozinho.
   TRILHAS: marcas que os próprios carros deixam. Guardadas em ladrilhos de 32 m (texel 0,25 m) e mostradas numa janela de 256 m ao redor da câmera. */
const TERRA_REBAIXO = .4;          // padrão (m) das estradas de chão
const TERRA_BARRANCO = 5;          // largura da faixa de cada lado (m)
const TERRA_BORDA = .6;            // o barranco começa um pouco para dentro da borda da pista (onde ela já se mistura ao solo)

function terraBarranco(x, z) {
  terraBarranco.u = Infinity;
  // as células guardam cada trecho só até a borda da pista: olhar também as vizinhas a até 6 m
  const cx0 = Math.floor((x - 6) / ROAD_CELL_SIZE), cx1 = Math.floor((x + 6) / ROAD_CELL_SIZE), cz0 = Math.floor((z - 6) / ROAD_CELL_SIZE), cz1 = Math.floor((z + 6) / ROAD_CELL_SIZE);
  let uT = Infinity, H = 0, uA = Infinity;
  for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) for (const { a, b, dx, dz, l2, limite, tipo, perfil } of ROAD_CELLS.get(cx + ',' + cz) || []) {
    const alc = limite + TERRA_BARRANCO + 1;
    if (x < (dx > 0 ? a.x : b.x) - alc || x > (dx > 0 ? b.x : a.x) + alc || z < (dz > 0 ? a.z : b.z) - alc || z > (dz > 0 ? b.z : a.z) + alc) continue;
    const sx = x - a.x, sz = z - a.z, t = clamp((sx * dx + sz * dz) / l2, 0, 1);
    const d = Math.hypot(sx - dx * t, sz - dz * t), lado = dx * sz - dz * sx >= 0 ? 1 : 0;
    const u = d - limite * lerp(a.roadSides[lado], b.roadSides[lado], t) + (tipo === 'terra' ? TERRA_BORDA : 0);
    if (tipo !== 'terra') { if (u < uA) uA = u; continue; }
    if (u >= uT) continue;
    uT = u;
    H = perfil.rebaixo || 0;
    if (a.roadEstrutura || b.roadEstrutura || a.roadLivre || b.roadLivre) H = 0;
    else if (!perfil.fechada && !perfil.anel) {      // ponta solta: o barranco morre antes do fim
      const s = lerp(a.roadS, b.roadS, t);
      if (!perfil.encaixeInicio) H *= smooth(0, 6, s);
      if (!perfil.encaixeFim) H *= smooth(0, 6, perfil.comprimento - s);
    }
  }
  terraBarranco.u = uT;
  if (!(H > 0) || uT <= 0 || uT >= TERRA_BARRANCO || uA <= .8) return 0;
  if (typeof roadsNoRemendo === 'function' && roadsNoRemendo(x, z)) return 0;
  const forma = uT < .9 ? smooth(0, .9, uT) : 1 - smooth(1.8, TERRA_BARRANCO, uT);
  const irregular = .62 + .55 * lamaRuidoV(x * .11, z * .11) + .22 * lamaRuidoV(x * .7 + 3.1, z * .7 - 5.7);
  return H * forma * irregular * smooth(.8, 5, uA);
}

/* malha das duas beiradas de uma via de terra: grupo 0 = face de terra exposta (material próprio), grupo 1 = topo gramado (material do terreno) */
function terraBarrancoGeo(perfil, k0 = 0, k1 = perfil.amostras.length - 1) {
  const { largura } = perfil, amostras = [];
  for (let k = k0; k <= k1; k++) { const a = perfil.amostras[k]; if (k === k0 || k === k1 || a.roadS - amostras[amostras.length - 1].roadS >= 1.4) amostras.push(a); }
  const n = amostras.length - 1, colunas = [0, .22, .45, .68, .92, 1.4, 2.1, 3, 4, TERRA_BARRANCO], l = colunas.length;
  const pos = [], uv = [], cor = [], alt = [], face = [], topo = [];
  const base = typeof TERRAIN !== 'undefined' && TERRAIN.geo ? TERRAIN.geo.attributes.color.array : null;
  for (const lado of [-1, 1]) {
    const inicio = alt.length;
    for (let i = 0; i <= n; i++) {
      const c = amostras[i], [nx, nz] = c.roadNormal, escala = c.roadSides?.[lado < 0 ? 0 : 1] ?? 1;
      for (let k = 0; k < l; k++) {
        const d = lado * (largura * .5 * escala - TERRA_BORDA + colunas[k]), x = c.x + nx * d, z = c.z + nz * d;
        const b = terraBarranco(x, z);
        pos.push(x, alturaTrianguloTerreno(x, z) + b + .018, z);
        uv.push(x * .1, z * .1);
        const ix = clamp(Math.round((x - X0) / CS), 0, NX), iz = clamp(Math.round((z - Z0) / CS), 0, NZ), v = (iz * W1 + ix) * 3;
        const r = base ? base[v] : .36, g = base ? base[v + 1] : .5, bl = base ? base[v + 2] : .22;
        if (k < 4) { const m = .85 + .3 * lamaRuidoV(x * 1.3, z * 1.3); cor.push(.78 * m, .42 * m, .24 * m); } else cor.push(r, g, bl);
        alt.push(b);
      }
      if (i) for (let k = 0; k < l - 1; k++) {
        const a = inicio + (i - 1) * l + k, q = a + l;
        const tris = lado > 0 ? [[a, a + 1, q], [a + 1, q + 1, q]] : [[a, q, a + 1], [a + 1, q, q + 1]];
        for (const t of tris) if (alt[t[0]] > .012 || alt[t[1]] > .012 || alt[t[2]] > .012) (k < 4 ? face : topo).push(...t);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cor, 3));
  g.setIndex(face.concat(topo)); g.computeVertexNormals();
  g.addGroup(0, face.length, 0); g.addGroup(face.length, topo.length, 1);
  return g;
}

let terraFaceMat = null;
function terraBarrancoMateriais(pista) {
  if (!terraFaceMat) {
    terraFaceMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    const copiar = () => {
      terraFaceMat.map = pista.map; terraFaceMat.needsUpdate = true;
      // as cores dos vértices são de terra vermelha: com textura clara escolhida a face clareia junto
      if (pista.userData.estradaRegistro?.variantes.estradaPropria.value) terraFaceMat.color.setRGB(1, 1.5, 2.1); else terraFaceMat.color.setRGB(1, 1, 1);
    };
    copiar(); pista.userData.pacotesReady?.then(copiar);
    if (pista.userData.estradaRegistro) pista.userData.estradaRegistro.aoVestir = copiar;
    materialMolhado(terraFaceMat, .7);
  }
  return [terraFaceMat, mapRoadSpline.talude ||= soloPBR.terreno()];
}

/* o barranco de uma via em pedaços de ~64 m: o que está fora da tela não é desenhado e esculpir só refaz os pedaços tocados */
function terraBarrancoCriar(perfil, pista) {
  const grupo = new THREE.Group(), am = perfil.amostras, mats = terraBarrancoMateriais(pista);
  grupo.name = 'barranco';
  for (let k0 = 0; k0 < am.length - 1;) {
    let k1 = k0 + 1;
    while (k1 < am.length - 1 && am[k1].roadS - am[k0].roadS < 64) k1++;
    const m = new THREE.Mesh(terraBarrancoGeo(perfil, k0, k1), mats);
    m.receiveShadow = true; m.userData.ownGeo = true; m.userData.trecho = [k0, k1];
    grupo.add(m); k0 = k1;
  }
  return grupo;
}
/* refeito logo DEPOIS da pincelada (não trava o pincel); com várias seguidas, uma vez só, com o último perfil. terraBarrancoDescarregar() força na hora (testes) */
const terraBarrancoPendentes = new Set();
let terraBarrancoEspera = 0;
function terraBarrancoDescarregar() {
  clearTimeout(terraBarrancoEspera);
  for (const m of terraBarrancoPendentes) { m.geometry.dispose(); m.geometry = terraBarrancoGeo(m.userData.perfil, ...m.userData.trecho); }
  terraBarrancoPendentes.clear();
}
function terraBarrancoAtualizar(grupo, perfil, i0, i1) {
  for (const m of grupo.children) if (m.userData.trecho[1] >= i0 - 8 && m.userData.trecho[0] <= i1 + 8) { m.userData.perfil = perfil; terraBarrancoPendentes.add(m); }
  clearTimeout(terraBarrancoEspera);
  terraBarrancoEspera = setTimeout(terraBarrancoDescarregar, 160);
}

/* ---------------- marcas de pneu na terra ---------------- */
const terraTrilhas = (() => {
  const T = 32, N = 128, J = 8, LADO = N * J, TEXEL = T / N;
  const dados = new Uint8Array(LADO * LADO), ladrilhos = new Map(), vagas = new Array(J * J).fill(null), antes = new WeakMap();
  const textura = new THREE.DataTexture(dados, LADO, LADO, THREE.LuminanceFormat, THREE.UnsignedByteType);
  textura.wrapS = textura.wrapT = THREE.RepeatWrapping;
  textura.magFilter = textura.minFilter = THREE.LinearFilter;
  textura.generateMipmaps = false; textura.unpackAlignment = 1; textura.needsUpdate = true;
  const uniformes = { trilhaMapa: { value: textura }, trilhaFoco: { value: new THREE.Vector2(1e9, 1e9) } };
  let sujo = false, ultimoEnvio = 0;
  const mod = (v, m) => ((v % m) + m) % m;

  function enquadrar(x, z) {                       // põe na textura os ladrilhos ao redor do foco
    uniformes.trilhaFoco.value.set(x, z);
    const cx = Math.floor(x / T), cz = Math.floor(z / T);
    for (let tz = cz - J / 2; tz < cz + J / 2; tz++) for (let tx = cx - J / 2; tx < cx + J / 2; tx++) {
      const vx = mod(tx, J), vz = mod(tz, J), chave = tx + ',' + tz;
      if (vagas[vz * J + vx] === chave) continue;
      vagas[vz * J + vx] = chave;
      const l = ladrilhos.get(chave);
      for (let r = 0; r < N; r++) {
        const o = (vz * N + r) * LADO + vx * N;
        if (l) dados.set(l.subarray(r * N, (r + 1) * N), o); else dados.fill(0, o, o + N);
      }
      sujo = true;
    }
  }
  function somar(x, z, quanto) {                   // um carimbo redondo (largura de um pneu)
    const px = x / TEXEL - .5, pz = z / TEXEL - .5, raio = 1.05;
    for (let j = Math.ceil(pz - raio); j <= pz + raio; j++) for (let i = Math.ceil(px - raio); i <= px + raio; i++) {
      const peso = 1 - Math.hypot(i - px, j - pz) / (raio + .35);
      if (peso <= 0) continue;
      const tx = Math.floor(i / N), tz = Math.floor(j / N), chave = tx + ',' + tz, o = (j - tz * N) * N + i - tx * N;
      let l = ladrilhos.get(chave);
      if (!l) ladrilhos.set(chave, l = new Uint8Array(N * N));
      const v = Math.min(255, l[o] + Math.round(quanto * peso));
      l[o] = v;
      const vx = mod(tx, J), vz = mod(tz, J);
      if (vagas[vz * J + vx] === chave) { dados[(vz * N + j - tz * N) * LADO + vx * N + i - tx * N] = v; sujo = true; }
    }
  }
  /* trecho percorrido por UMA roda */
  function riscar(x0, z0, x1, z1, forca = 1) {
    const d = Math.hypot(x1 - x0, z1 - z0), passos = Math.max(1, Math.ceil(d / .14));
    for (let k = 1; k <= passos; k++) somar(lerp(x0, x1, k / passos), lerp(z0, z1, k / passos), 52 * forca * (d / passos) / .14);
  }
  function atualizar(lista, camera) {
    enquadrar(camera.position.x, camera.position.z);
    const molhado = typeof umidadeVisual !== 'undefined' ? umidadeVisual.valor.value : 0;
    for (const c of lista) {
      const p = c.physics;
      if (!p || Math.hypot(c.x - camera.position.x, c.z - camera.position.z) > 140) continue;
      const s = Math.sin(c.h), k = Math.cos(c.h), bitola = p.bike ? 0 : .76;
      const rodas = [];
      for (const eixo of [p.a, -p.b]) for (const lado of p.bike ? [0] : [-1, 1]) rodas.push([c.x + s * eixo + k * lado * bitola, c.z + k * eixo - s * lado * bitola]);
      let a = antes.get(c);
      if (!a || a.length !== rodas.length) { antes.set(c, rodas); continue; }
      const andou = Math.hypot(rodas[0][0] - a[0][0], rodas[0][1] - a[0][1]);
      if (andou < .18) continue;
      if (andou < 6) for (let r = 0; r < rodas.length; r++) {
        const [x, z] = rodas[r];
        if (roadSurfaceAt(x, z)?.tipo === 'terra') riscar(a[r][0], a[r][1], x, z, (p.bike ? .8 : .62) * (1 + molhado));
      }
      antes.set(c, rodas);
    }
    const agora = performance.now();
    if (sujo && agora - ultimoEnvio > 90) { textura.needsUpdate = true; sujo = false; ultimoEnvio = agora; }
  }
  /* valor 0..1 da marca no ponto (para testes e, no futuro, a dinâmica na lama) */
  function valorEm(x, z) {
    const i = Math.floor(x / TEXEL), j = Math.floor(z / TEXEL), tx = Math.floor(i / N), tz = Math.floor(j / N);
    const l = ladrilhos.get(tx + ',' + tz);
    return l ? l[(j - tz * N) * N + i - tx * N] / 255 : 0;
  }
  return { uniformes, atualizar, riscar, enquadrar, valorEm, limpar() { ladrilhos.clear(); vagas.fill(null); dados.fill(0); textura.needsUpdate = true; } };
})();
