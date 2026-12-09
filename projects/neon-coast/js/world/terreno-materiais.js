/* ---------------- MATERIAIS DA BIBLIOTECA PINTADOS NO CHÃO ----------------
   Até 8 materiais por mapa (os "vagas"). TERRAIN_LIB guarda o peso de cada vaga por vértice da grade (a camada fina fica em terreno-detalhe.js).
   O shader do terreno já está no limite de texturas, então eles entram no MESMO atlas do chão: quatro fileiras de 2 blocos de 1024 px abaixo do pacote original.
   No mapa: terrainLib = { mats: [id ou null x 8], rows: { linha: base64 } }. */
const TERRAIN_LIB = (() => {
  const out = new Uint8Array(W1 * (NZ + 1) * 8), L = typeof MAPDATA !== 'undefined' && MAPDATA.terrainLib;
  for (const [k, b64] of Object.entries((L && L.rows) || {})) {
    const iz = +k; if (!(iz >= 0 && iz <= NZ)) continue;
    try { const bin = atob(b64); for (let j = 0; j < Math.min(W1 * 8, bin.length); j++) out[iz * W1 * 8 + j] = bin.charCodeAt(j); }
    catch (e) { console.warn('Mapa: linha de material do chão inválida', k); }
  }
  return out;
})();

const TerrenoMateriais = (() => {
  const VAGAS = 8, T = 1024, M = 8, LARG = 2048, ALT_BASE = 2048, ALT = 6144;   // 2 colunas x 4 fileiras de 1024 abaixo do pacote; M = borda repetida
  const salvo = (typeof MAPDATA !== 'undefined' && MAPDATA.terrainLib && MAPDATA.terrainLib.mats) || [];
  /* GRAMA NATURAL com as texturas baixadas: entram no lugar de três blocos do pacote original (grama, grama variada e manchas), que o shader já espalha por ruído.
     MAPDATA.gramaNatural === false volta ao original; textura que não estiver na pasta também fica a original. */
  const NATURAL = { 0: ['lib_grass005', 1.3], 1: ['lib_ground037', 1.2], 9: ['lib_grass004', 1.45] };   // [textura, brilho]
  const mats = Array.from({ length: VAGAS }, (_, i) => /^lib_[a-z0-9_]+$/.test(salvo[i] || '') ? salvo[i] : null);
  const uniformes = { packV: { value: new THREE.Vector2(0, 1) }, libOn: { value: 0 }, libEsc: { value: new Array(VAGAS).fill(.5) }, libMedia: { value: Array.from({ length: VAGAS }, () => new THREE.Vector3(.2, .2, .2)) }, libA: { value: Array.from({ length: VAGAS }, () => new THREE.Vector4()) }, libB: { value: Array.from({ length: VAGAS }, () => new THREE.Vector4()) }, libBri: { value: new Array(VAGAS).fill(1) }, gramaLib: { value: 0 } };
  /* ajustes PbrTecnicas da vaga: libA = anti-repetição, giro, mistura por altura, variação; libB = triplanar, relevo, rugosidade, profundidade em metros */
  const aplicarAjustes = (i, aj) => { uniformes.libA.value[i].set(aj.antiRepeticao, aj.giro, aj.mistura, aj.variacao); uniformes.libB.value[i].set(aj.triplanar, aj.relevo, aj.rugosidade, aj.profundidade / 100); uniformes.libBri.value[i] = aj.brilho; };
  const alvos = [];                  // o chão tem mais de um material (terreno e barranco das vias): todos recebem o mesmo atlas
  let atlas = null, versao = 0, pronto = Promise.resolve();
  const entregar = (cor, normal) => { for (const a of alvos) { a.amostras.packColor.value = cor || a.base; a.amostras.packNormal.value = normal || a.normal; a.amostras.packReady.value = 1; } };
  const imagem = url => new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('não carregou ' + url)); i.src = url; });
  const tela = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  /* desenha a imagem num bloco com borda repetida (sem emenda ao filtrar nem nos mipmaps) */
  const bloco = img => {
    const c = tela(T, T), g = c.getContext('2d', { willReadFrequently: true }), n = T - 2 * M;
    // foto larga ou alta (2:1...) entra repetida, sem espremer: o bloco continua cobrindo um quadrado de "metros" por "metros"
    const colunas = Math.min(4, Math.max(1, Math.round(img.height / img.width))), fileiras = Math.min(4, Math.max(1, Math.round(img.width / img.height))), w = n / colunas, h = n / fileiras;
    for (let y = -1; y <= fileiras; y++) for (let x = -1; x <= colunas; x++) g.drawImage(img, M + x * w, M + y * h, w, h);
    return { c, g };
  };
  const linear = v => Math.pow(v / 255, 2.2);
  /* altura no alfa da cor, de 128 a 255 (o canvas guarda a cor pré-multiplicada: alfa baixo estragaria a cor). Sem mapa de altura usa o brilho da própria cor.
     Estica entre os 2% mais baixos e mais altos para a mistura por altura ter o mesmo efeito em qualquer material. */
  function gravarAltura(alvo, fonte) {
    const n = alvo.length / 4, h = new Uint8Array(n), hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) { const v = (fonte[i * 4] * 77 + fonte[i * 4 + 1] * 150 + fonte[i * 4 + 2] * 29) >> 8; h[i] = v; hist[v]++; }
    let lo = 0, hi = 255; for (let s = hist[0]; s < n * .02 && lo < 255; s += hist[++lo]); for (let s = hist[255]; s < n * .02 && hi > 0; s += hist[--hi]);
    const k = hi - lo > 4 ? 127 / (hi - lo) : 0;
    for (let i = 0; i < n; i++) alvo[i * 4 + 3] = k ? 128 + Math.min(127, Math.max(0, (h[i] - lo) * k)) : 192;
  }

  async function carregarVaga(id) {
    const pasta = 'assets/materiais/' + id + '/', info = await (await fetch(pasta + 'material.json', { cache: 'no-store' })).json();
    const [cor, normal, rugosa, altura] = await Promise.all([info.mapas.cor, info.mapas.normal, info.mapas.rugosidade, info.mapas.altura].map(f => f ? imagem(pasta + f) : null));
    const c = bloco(cor), mini = tela(8, 8).getContext('2d'); mini.drawImage(cor, 0, 0, 8, 8);
    const px = mini.getImageData(0, 0, 8, 8).data, media = [0, 0, 0];
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) media[k] += linear(px[i + k]) / 64;
    const n = normal ? bloco(normal) : { c: tela(T, T) }; if (!normal) { n.g = n.c.getContext('2d'); n.g.fillStyle = '#8080ff'; n.g.fillRect(0, 0, T, T); }
    const dados = n.g.getImageData(0, 0, T, T), r = rugosa ? bloco(rugosa).g.getImageData(0, 0, T, T).data : null;   // rugosidade vai no alfa, como no pacote
    for (let i = 0; i < dados.data.length; i += 4) dados.data[i + 3] = r ? 130 + r[i + 1] * 125 / 255 : 218;   // chão: nunca polido demais (brilhava como vidro moído)
    n.g.putImageData(dados, 0, 0);
    const pc = c.g.getImageData(0, 0, T, T); gravarAltura(pc.data, altura ? bloco(altura).g.getImageData(0, 0, T, T).data : pc.data); c.g.putImageData(pc, 0, 0);
    return { cor: c.c, normal: n.c, media, metros: info.metros || 2, ajustes: PbrTecnicas.normalizar(info.ajustes, id) };
  }

  /* bloco de 512 do pacote original (3 px de borda): cor, e relevo com a rugosidade no alfa */
  async function carregarNatural(tile, [id, brilho]) {
    const pasta = 'assets/materiais/' + id + '/', resp = await fetch(pasta + 'material.json', { cache: 'no-store' });
    if (!resp.ok) return null;
    const info = await resp.json(), [cor, normal, rugosa] = await Promise.all([info.mapas.cor, info.mapas.normal, info.mapas.rugosidade].map(f => f ? imagem(pasta + f) : null));
    const P = 512, faz = img => { const c = tela(P, P), g = c.getContext('2d', { willReadFrequently: true }), n = P - 6; if (!img) { g.fillStyle = '#8080ff'; g.fillRect(0, 0, P, P); } else for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) g.drawImage(img, 3 + x * n, 3 + y * n, n, n); return { c, g }; };
    const c = faz(cor), claro = tela(P, P).getContext('2d'); claro.filter = 'brightness(' + brilho + ')'; claro.drawImage(c.c, 0, 0);
    const n = faz(normal), dados = n.g.getImageData(0, 0, P, P), r = rugosa ? faz(rugosa).g.getImageData(0, 0, P, P).data : null;
    for (let i = 0; i < dados.data.length; i += 4) dados.data[i + 3] = r ? Math.max(150, r[i + 1]) : 218;
    n.g.putImageData(dados, 0, 0);
    return { tile: +tile, cor: claro.canvas, normal: n.c };
  }

  /* monta o atlas (pacote original em cima, materiais embaixo) e entrega ao material do terreno */
  async function montar() {
    if (!alvos.length) return;
    const natural = typeof MAPDATA !== 'undefined' && MAPDATA.gramaNatural === false ? [] : Object.entries(NATURAL);
    const minha = ++versao, [vagas, gramas] = await Promise.all([
      Promise.all(mats.map(id => id ? carregarVaga(id).catch(e => { console.warn('Material do chão ' + id + ': ' + e.message); return null; }) : null)),
      Promise.all(natural.map(([tile, id]) => carregarNatural(tile, id).catch(() => null))).then(l => l.filter(Boolean))]);
    if (minha !== versao) return;
    const temLib = vagas.some(Boolean);
    if (!temLib && !gramas.length) { entregar(); uniformes.packV.value.set(0, 1); uniformes.libOn.value = 0; uniformes.gramaLib.value = 0; return; }
    const alto = temLib ? ALT : ALT_BASE;                  // sem textura pintada o atlas fica do tamanho do pacote original
    if (atlas && atlas.cor.image.height !== alto) { atlas.cor.dispose(); atlas.normal.dispose(); atlas = null; }
    if (!atlas) {
      const faz = (original, srgb) => {
        const t = new THREE.CanvasTexture(tela(LARG, alto)); t.minFilter = temLib ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.generateMipmaps = temLib; t.anisotropy = original.anisotropy; if (srgb) t.encoding = THREE.sRGBEncoding;
        return t;
      };
      atlas = { cor: faz(alvos[0].base, true), normal: faz(alvos[0].normal, false) };
    }
    const gc = atlas.cor.image.getContext('2d'), gn = atlas.normal.image.getContext('2d');
    gc.clearRect(0, 0, LARG, ALT_BASE); gn.clearRect(0, 0, LARG, ALT_BASE);
    gc.drawImage(alvos[0].base.image, 0, 0, LARG, ALT_BASE); gn.drawImage(alvos[0].normal.image, 0, 0, LARG, ALT_BASE);
    for (const g of gramas) { const x = (g.tile % 4) * 512, y = Math.floor(g.tile / 4) * 512; gc.clearRect(x, y, 512, 512); gc.drawImage(g.cor, x, y); gn.clearRect(x, y, 512, 512); gn.drawImage(g.normal, x, y); }
    uniformes.gramaLib.value = gramas.length ? 1 : 0;
    vagas.forEach((v, i) => {
      if (!v) return;
      const x = (i % 2) * T, y = ALT_BASE + Math.floor(i / 2) * T;
      gc.clearRect(x, y, T, T); gc.drawImage(v.cor, x, y); gn.clearRect(x, y, T, T); gn.drawImage(v.normal, x, y);
      uniformes.libEsc.value[i] = 1 / v.metros; uniformes.libMedia.value[i].set(...v.media); aplicarAjustes(i, v.ajustes);
    });
    atlas.cor.needsUpdate = atlas.normal.needsUpdate = true;
    entregar(atlas.cor, atlas.normal);
    if (temLib) uniformes.packV.value.set(2 / 3, 1 / 3); else uniformes.packV.value.set(0, 1);
    uniformes.libOn.value = temLib ? 1 : 0;
  }
  const refazer = () => (pronto = montar());

  return {
    VAGAS, mats, uniformes,
    ligar(amostras, base, normal) { alvos.push({ amostras, base, normal }); return refazer(); },
    refazer,
    /* vaga do material (reaproveita a dele, uma livre ou uma sem nada pintado); -1 = as 8 estão em uso */
    vagaPara(id, emUso) {
      let i = mats.indexOf(id); if (i >= 0) return i;
      i = mats.indexOf(null); if (i < 0) i = mats.findIndex((_, k) => !emUso(k)); if (i < 0) return -1;
      mats[i] = id; refazer(); return i;
    },
    /* mudou um ajuste no editor: vale na hora, sem remontar o atlas */
    ajustar(id, ajustes) { const i = mats.indexOf(id); if (i >= 0) aplicarAjustes(i, PbrTecnicas.normalizar(ajustes, id)); },
    recarregar(id) { if (mats.includes(id)) return refazer(); return pronto; },
    pronto: () => pronto,
    /* a vaga tem tinta em algum ponto da grade? */
    pintadoNaGrade(k) { for (let i = k; i < TERRAIN_LIB.length; i += 8) if (TERRAIN_LIB[i]) return true; return false; }
  };
})();
