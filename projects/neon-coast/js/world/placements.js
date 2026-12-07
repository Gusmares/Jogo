/* NEON COAST — Objetos do mapa (NEON ENGINE)
   O que o editor coloca no mundo, lido de maps/world.json (MAPDATA, em util.js). Equivale ao par IDE/IPL do GTA SA:
   • definições (o "IDE"): objetos prontos (MAP_PREFABS: primitivas, prédio, mobiliário de rua, árvores) e modelos convertidos de mods (assets/models/<id>);
   • instâncias (o "IPL"): MAPDATA.objects = [{ id, type:'prefab'|'model', ref, pos:[x,y,z], rot:[x,y,z] (graus), scale:[x,y,z], p:{parâmetros}, solid, walk }];
   • geradores de carro: MAPDATA.vehicles = [{ id, model, pos, h (graus), color }] — o carro aparece estacionado quando o jogador chega perto (como os "car generators" do SA);
   • ponto de partida: MAPDATA.spawn = { pos, h }.
   O mesmo código monta os objetos no jogo e no editor (editor/*.js), então o que se vê no editor é o que aparece no jogo. */
'use strict';
const DEG = Math.PI / 180;
const MAP_MAT_CACHE = new Map();
/* materiais das primitivas: cor lisa, pisos da cidade (8 m por repetição) ou fachadas (andares de 3,2 m) */
const MAP_SURFACES = {
  cor: { name: 'Cor lisa' }, concreto: { name: 'Concreto', tex: 'concreto' }, asfalto: { name: 'Asfalto', tex: 'asphalt' }, portuguesa: { name: 'Pedra portuguesa', tex: 'portuguesa' },
  intertravado: { name: 'Intertravado', tex: 'intertravado' }, grama: { name: 'Grama', tex: 'grass' },
  vidro: { name: 'Fachada de vidro', facade: 'glass' }, escritorio: { name: 'Fachada de escritório PBR', facade: 'office' }, fconcreto: { name: 'Fachada de concreto', facade: 'concrete' }, tijolo: { name: 'Fachada de tijolo', facade: 'brick' },
  loja: { name: 'Fachada de loja', facade: 'shop' }, galpao: { name: 'Fachada de galpão', facade: 'ware' }, casa: { name: 'Fachada de casa', facade: 'house' }, brise: { name: 'Brise', facade: 'brise' }, pedra: { name: 'Pedra', facade: 'stone' },
  pbr_calcada: { name:'Calçada de placas PBR', pbr:'pavingstones100', metros:3 },
  pbr_paralelo_ocre: { name:'Paralelepípedo ocre PBR', pbr:'pavingstones116', metros:2 },
  pbr_paralelo_cinza: { name:'Paralelepípedo cinza PBR', pbr:'pavingstones070', metros:2 },
  pbr_pedra_arredondada: { name:'Pedras arredondadas PBR', pbr:'rocks001', metros:3 },
  pbr_pedra_terra: { name:'Pedra sobre terra PBR', pbr:'rocks017', metros:3 },
  pbr_pedra_escura: { name:'Pedra escura sobre areia PBR', pbr:'rocks019', metros:2.5 },
  pbr_areia_pedras: { name:'Areia com pedras PBR', pbr:'rocks021', metros:2.5 },
  pbr_brita: { name:'Brita clara PBR', pbr:'rocks002', metros:2 },
  pbr_solo_musgo: { name:'Solo com musgo PBR', pbr:'ground047', metros:2.5 }
};
const MAP_PBR_PACKS=new Map();
function mapPackTextures(id){
  if(MAP_PBR_PACKS.has(id))return MAP_PBR_PACKS.get(id);
  const loader=new THREE.TextureLoader(),pasta='assets/world/texturas-pbr/'+id+'-';
  const promise=Promise.all(['cor','normal','rugosidade'].map(canal=>loader.loadAsync(pasta+canal+'.jpg'))).then(([map,normalMap,roughnessMap])=>{
    for(const t of [map,normalMap,roughnessMap]){
      t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;   // calçada/pedra em ângulo rasante (era 4: borrava)
    }
    map.encoding=THREE.sRGBEncoding;
    return {map,normalMap,roughnessMap};
  }).catch(()=>null);
  MAP_PBR_PACKS.set(id,promise);
  return promise;
}
function mapMaterial(kind, color) {
  const S = MAP_SURFACES[kind] || MAP_SURFACES.cor, key = kind + '|' + (S.facade ? '' : color);
  let m = MAP_MAT_CACHE.get(key); if (m) return m;
  if (S.facade && typeof FACADE !== 'undefined' && FACADE[S.facade]) m = FACADE[S.facade];        // fachadas: cor vai nos vértices (acendem à noite com as da cidade)
  else { m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color || '#c8c8c4'), roughness: 0.86, metalness: 0.04 });
    if (S.tex && typeof PAVE !== 'undefined' && PAVE[S.tex]) { const t = PAVE[S.tex].clone(); t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping; m.map = t; } }
  if(S.pbr){
    materialMolhado(m,.78);
    const detMedia={value:new THREE.Vector3(.5,.5,.5)},detForca={value:0};   // camada de detalhe (TEXSCALE): liga com a média real da cor
    const estruturado = /calcada|paralelo/.test(kind);   // pavimento com padrão desenhado (ondas, pedras alinhadas): um detalhe a 1/6 viraria um padrão em miniatura, então só escala (sem camada de detalhe)
    if(!estruturado && typeof TEXSCALE !== 'undefined' && TEXSCALE.ativo) soloPBR.detalheObjeto(m, detMedia, detForca);
    m.userData.pacotesReady=mapPackTextures(S.pbr).then(texturas=>{
      if(!texturas)return false;
      Object.assign(m,texturas);m.roughness=1;m.normalScale.set(.68,.68);m.needsUpdate=true;
      if(!estruturado && typeof TEXSCALE !== 'undefined' && TEXSCALE.ativo){const me=soloPBR.mediaLinear(texturas.map.image);if(me){detMedia.value.set(...me);detForca.value=1;}}
      return true;
    });
  }
  MAP_MAT_CACHE.set(key, m); return m;
}
/* UVs em metros (rep metros por repetição) para qualquer geometria, pela normal de cada vértice */
function mapMeterUV(g, rep, repY) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv; repY = repY || rep;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    if (ay > 0.6) uv.setXY(i, x / rep, -z / rep); else uv.setXY(i, (ax > 0.5 ? z : x) / rep, y / repY); }
  uv.needsUpdate = true; return g;
}
function mapPrimitive(g, p) {
  const S = MAP_SURFACES[p.mat] || MAP_SURFACES.cor;
  if (S.facade) { mapMeterUV(g, 25.6); const c = new THREE.Color(p.color || '#ffffff'), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); }
  else if (S.tex || S.pbr) mapMeterUV(g, (S.metros || 8) * (S.pbr && typeof TEXSCALE !== 'undefined' ? TEXSCALE.mult(p.mat) : 1));   // PBR do editor: tile em metros x fator TEXSCALE (solo-pbr.js)
  const m = new THREE.Mesh(g, mapMaterial(p.mat, p.color)); m.castShadow = m.receiveShadow = true; return m;
}
/* rampa: cunha que sobe ao longo de +z, de 0 (z = -d/2) até h (z = +d/2) */
function rampGeometry(w, h, d) {
  const x = w / 2, z = d / 2, A = [-x, 0, -z], B = [x, 0, -z], C = [x, 0, z], D = [-x, 0, z], E = [-x, h, z], F = [x, h, z];
  // faces no sentido anti-horário vistas de fora: rampa, fundo, traseira (parede alta) e as duas laterais
  const faces = [[A, E, F, B], [A, B, C, D], [D, C, F, E], [A, D, E], [B, F, C]], pos = [];
  for (const f of faces) for (let k = 1; k < f.length - 1; k++) pos.push(...f[0], ...f[k], ...f[k + 1]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); return g;
}
/* objetos do mobiliário (props.js / sp.js) desenhados num Mesher na origem */
const meshProp = (fn) => p => { const m = new Mesher(); fn(m, p); const o = m.build(propMat); o.castShadow = true; return o; };
const col3 = (hex, def) => hexRGB(parseInt(String(hex || def).replace('#', ''), 16));
/* parâmetros editáveis: [padrão, mín, máx, passo] (números) ou lista de opções */
const MAP_PREFABS = {
  cubo:      { name: 'Cubo / bloco', cat: 'Primitivas', params: { w: [4, 0.1, 200, 0.1], h: [2, 0.05, 200, 0.05], d: [4, 0.1, 200, 0.1], mat: 'cor', color: '#c8c8c4' }, surface: 'box',
    make: p => { const g = new THREE.BoxGeometry(p.w, p.h, p.d); g.translate(0, p.h / 2, 0); return mapPrimitive(g, p); } },
  plataforma:{ name: 'Plataforma / piso', cat: 'Primitivas', params: { w: [10, 0.5, 300, 0.5], h: [0.3, 0.02, 3, 0.02], d: [10, 0.5, 300, 0.5], mat: 'concreto', color: '#d8d6d0' }, surface: 'box',
    make: p => MAP_PREFABS.cubo.make(p) },
  rampa:     { name: 'Rampa', cat: 'Primitivas', params: { w: [5, 0.5, 60, 0.1], h: [1.6, 0.1, 30, 0.05], d: [8, 0.5, 120, 0.1], mat: 'asfalto', color: '#bdbdbd' }, surface: 'ramp',
    make: p => mapPrimitive(rampGeometry(p.w, p.h, p.d), p) },
  cilindro:  { name: 'Cilindro / coluna', cat: 'Primitivas', params: { r: [0.6, 0.05, 60, 0.05], h: [4, 0.05, 200, 0.05], lados: [16, 3, 48, 1], mat: 'cor', color: '#d0d0cc' }, surface: 'box',
    make: p => { const g = new THREE.CylinderGeometry(p.r, p.r, p.h, p.lados | 0); g.translate(0, p.h / 2, 0); return mapPrimitive(g, p); } },
  muro:      { name: 'Muro', cat: 'Primitivas', params: { w: [8, 0.5, 200, 0.1], h: [2.2, 0.2, 12, 0.05], d: [0.25, 0.05, 3, 0.05], mat: 'concreto', color: '#d9d2c0' }, surface: 'box',
    make: p => MAP_PREFABS.cubo.make(p) },
  predio:    { name: 'Prédio', cat: 'Construção', params: { w: [20, 4, 120, 0.5], d: [18, 4, 120, 0.5], andares: [8, 1, 80, 1], mat: 'fconcreto', color: '#e9e4da', telhado: '#8a8a86' }, surface: 'box',
    make: p => { const H = p.andares * 3.2 + 1.2, G = new THREE.Group(), g = new THREE.BoxGeometry(p.w, H, p.d); g.translate(0, H / 2, 0); G.add(mapPrimitive(g, p));
      const r = new THREE.BoxGeometry(p.w + 0.3, 0.35, p.d + 0.3); r.translate(0, H + 0.15, 0); G.add(mapPrimitive(r, { mat: 'cor', color: p.telhado })); G.userData.h = H; return G; } },
  casa:      { name: 'Casa', cat: 'Construção', params: { w: [8.5, 4, 30, 0.5], d: [9, 4, 30, 0.5], andares: [2, 1, 3, 1], color: '#f3e3c6', telhado: '#a5523a' }, surface: 'box',
    make: p => { const H = p.andares * 3.2 + 0.2, G = new THREE.Group(), g = new THREE.BoxGeometry(p.w, H, p.d); g.translate(0, H / 2, 0); G.add(mapPrimitive(g, { mat: 'casa', color: p.color }));
      const m = new Mesher(); m.gable(0, H, 0, p.w + 0.8, p.d + 0.8, Math.min(p.w, p.d) * 0.28, col3(p.telhado), 0, p.w > p.d); const roof = m.build(propMat); roof.castShadow = true; G.add(roof); return G; } },
  galpao:    { name: 'Galpão', cat: 'Construção', params: { w: [24, 8, 80, 0.5], d: [16, 6, 60, 0.5], h: [9, 4, 20, 0.5], color: '#d0d6dc', telhado: '#7c838a' }, surface: 'box',
    make: p => { const G = new THREE.Group(), g = new THREE.BoxGeometry(p.w, p.h, p.d); g.translate(0, p.h / 2, 0); G.add(mapPrimitive(g, { mat: 'galpao', color: p.color }));
      const m = new Mesher(); m.gable(0, p.h, 0, p.w + 0.8, p.d + 0.8, 1.8, col3(p.telhado), 0, p.w < p.d); const roof = m.build(propMat); roof.castShadow = true; G.add(roof); return G; } },
  poste:     { name: 'Poste de luz', cat: 'Rua', params: { h: [7.5, 3, 14, 0.1] }, col: 0.2,
    make: meshProp((m, p) => { const g = [0.42, 0.43, 0.45]; m.cyl(0, 0, 0, 0.12, p.h, g, 8); m.box(0, p.h - 0.1, 0.8, 0.1, 0.1, 1.6, g); m.box(0, p.h - 0.22, 1.5, 0.35, 0.14, 0.6, [0.95, 0.92, 0.8]); }) },
  orelhao:   { name: 'Orelhão', cat: 'Rua', params: { color: '#e8762c' }, col: 0.3, make: meshProp((m, p) => PROP.orelhao(m, 0, 0, 0, 0, col3(p.color))) },
  banca:     { name: 'Banca de jornal', cat: 'Rua', params: {}, surface: 'box', make: meshProp(m => PROP.banca(m, 0, 0, 0, 0)) },
  ponto:     { name: 'Ponto de ônibus', cat: 'Rua', params: {}, make: meshProp(m => PROP.busStop(m, 0, 0, 0, 0)) },
  lixeira:   { name: 'Lixeira laranja', cat: 'Rua', params: {}, make: meshProp(m => PROP.lixeira(m, 0, 0, 0)) },
  lixo:      { name: 'Latão de lixo', cat: 'Rua', params: { color: '#3a6e48' }, make: meshProp((m, p) => PROP.bin(m, 0, 0, 0, col3(p.color))) },
  banco:     { name: 'Banco de praça', cat: 'Rua', params: {}, make: meshProp(m => PROP.bench(m, 0, 0, 0, 0)) },
  cone:      { name: 'Cone de trânsito', cat: 'Rua', params: {}, solid: false,
    make: meshProp(m => { m.box(0, 0, 0, 0.42, 0.04, 0.42, [0.12, 0.12, 0.12]); m.cone(0, 0.04, 0, 0.17, 0.66, hexRGB(0xff6a13), 12); m.cyl(0, 0.3, 0, 0.105, 0.09, [0.96, 0.96, 0.96], 12); }) },
  barreira:  { name: 'Barreira de concreto', cat: 'Rua', params: { w: [3, 1, 12, 0.5] }, surface: 'box',
    make: meshProp((m, p) => { const c = [0.8, 0.79, 0.76]; m.box(0, 0, 0, p.w, 0.3, 0.6, c); m.box(0, 0.3, 0, p.w, 0.55, 0.22, c); }) },
  arvore:    { name: 'Árvore de rua', cat: 'Natureza', params: { h: [7, 2, 20, 0.1], copa: '#3f7a35' }, col: 0.3,
    make: meshProp((m, p) => { const t = [0.38, 0.29, 0.21], c = col3(p.copa), h = p.h, k = h / 7; m.cyl(0, 0, 0, 0.17 * k, h * 0.62, t, 7);
      m.beam([0, h * 0.45, 0], [0.9 * k, h * 0.68, 0.3 * k], 0.16 * k, t); m.beam([0, h * 0.5, 0], [-0.8 * k, h * 0.7, -0.4 * k], 0.14 * k, t);
      for (const [x, y, z, r] of [[0, 0.62, 0, 2.3], [1.3, 0.6, 0.5, 1.6], [-1.2, 0.62, -0.6, 1.7], [0.3, 0.74, -1.1, 1.5], [-0.4, 0.72, 1.1, 1.5]])
        m.dome(x * k, h * y, z * k, r * k, r * k * 0.8, c.map(v => v * (0.82 + y * 0.3)), 10); }) },
  pinheiro:  { name: 'Pinheiro', cat: 'Natureza', params: { h: [9, 2, 24, 0.1], copa: '#2f5f33' }, col: 0.3,
    make: meshProp((m, p) => { const t = [0.38, 0.29, 0.21], c = col3(p.copa), h = p.h; m.cyl(0, 0, 0, 0.17 * h / 7, h * 0.5, t, 7);
      for (const [y, r] of [[0.32, 0.3], [0.5, 0.25], [0.66, 0.17]]) m.cone(0, h * y, 0, h * r, h * 0.36, c.map(v => v * (0.9 + y * 0.2)), 9); }) },
  palmeira:  { name: 'Palmeira', cat: 'Natureza', params: { h: [9, 3, 18, 0.1] }, col: 0.3,
    make: meshProp((m, p) => { const h = p.h, t = [0.55, 0.47, 0.36], g = [0.26, 0.5, 0.2]; m.cyl(0, 0, 0, 0.2, h, t, 7);
      for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2, s = Math.sin(a), c = Math.cos(a); m.beam([0, h, 0], [s * 3.2, h - 1.3, c * 3.2], 0.5, g); } }) },
  arbusto:   { name: 'Arbusto', cat: 'Natureza', params: { r: [1, 0.3, 4, 0.1], color: '#4c7f3a' }, solid: false,
    make: meshProp((m, p) => m.dome(0, 0, 0, p.r, p.r * 0.95, col3(p.color), 10)) },
  mesa:      { name: 'Mesa', cat: 'Lazer', params: {}, make: meshProp(m => PROP.table(m, 0, 0, 0, 1.2, 0.8, null, 0)) },
  cadeira:   { name: 'Cadeira', cat: 'Lazer', params: {}, solid: false, make: meshProp(m => PROP.chair(m, 0, 0, 0, 0)) },
  banquinho: { name: 'Banquinho', cat: 'Lazer', params: {}, solid: false, make: meshProp(m => PROP.stool(m, 0, 0, 0)) },
  guardasol: { name: 'Guarda-sol', cat: 'Lazer', params: { color: '#e0a800' }, solid: false, make: meshProp((m, p) => PROP.umbrella(m, 0, 0, 0, col3(p.color))) },
  isopor:    { name: 'Caixa térmica', cat: 'Lazer', params: {}, solid: false, make: meshProp(m => PROP.cooler(m, 0, 0, 0, 0)) },
  espreg:    { name: 'Espreguiçadeira', cat: 'Lazer', params: {}, solid: false, make: meshProp(m => PROP.lounger(m, 0, 0, 0, 0)) },
  som:       { name: 'Caixa de som', cat: 'Lazer', params: {}, make: meshProp(m => PROP.speaker(m, 0, 0, 0, 0)) },
  caixote:   { name: 'Caixote', cat: 'Lazer', params: {}, solid: false, make: meshProp(m => PROP.crate(m, 0, 0, 0, 0)) },
  barraca:   { name: 'Barraca de rua', cat: 'Lazer', params: { color: '#e0a800' }, make: meshProp((m, p) => PROP.stand(m, 0, 0, 0, 0, col3(p.color))) }
};
/* parâmetros completos de uma instância (padrões + o que foi salvo) */
function mapParams(def) {
  const P = (MAP_PREFABS[def.ref] || {}).params || {}, out = {};
  for (const [k, v] of Object.entries(P)) out[k] = Array.isArray(v) ? v[0] : v;
  return Object.assign(out, def.p || {});
}
/* monta UMA instância (grupo na posição/rotação/escala do arquivo). Modelos chegam depois (carregam em segundo plano). */
/* modelos 3D importados (FBX/OBJ/DAE/… convertidos para GLB pelo editor): assets/objects/<id>/model.glb */
const MAP_GLB = new Map();
const MAP_ROAD_PROFILES = {
  rua: { largura: 14, larguraMin: 14, calcada: 2, cor: '#44484b' },
  br: { largura: 16, larguraMin: 14, calcada: 0, cor: '#383d44' },
  terra: { largura: 6, larguraMin: 3, calcada: 0, cor: '#997654' }
};
const mapRoadMaterials = new Map();
function mapRoadAtlas() {
  return mapLoadGLB('mr_rua_reta_1x').then(rua=>{
    let textura;
    rua.traverse(o=>{if(!textura&&o.isMesh)textura=o.material.map;});
    return textura;
  });
}
function mapRoadMaterial(tipo, lateral) {
  const chave = tipo + (lateral ? ':calcada' : '');
  if (mapRoadMaterials.has(chave)) return mapRoadMaterials.get(chave);
  const mat = new THREE.MeshStandardMaterial({ color: lateral ? '#aeb0aa' : MAP_ROAD_PROFILES[tipo].cor, roughness: .88, side: THREE.DoubleSide });
  if(tipo==='terra'&&!lateral)soloPBR.estrada(mat);
  materialMolhado(mat,tipo==='terra'?.67:1,ROAD_RAIN_ON&&tipo!=='terra'&&!lateral,ROAD_RAIN_ON&&tipo!=='terra'&&!lateral);   // item 11: asfalto com lâmina na sarjeta, poça junto ao meio-fio e gotas
  if(tipo!=='terra'&&typeof TEXSCALE!=='undefined'&&TEXSCALE.ativo)soloPBR.detalheAsfalto(mat,lateral?.6:1);   // grão de alta frequência (o tile base e as marcações do atlas não mudam de tamanho)
  if(tipo==='terra'&&!lateral){
    mat.transparent=true;mat.depthWrite=false;
    mat.defaultAttributeValues={estradaBorda:[1],estradaUso:[.7]};
  }
  if (tipo !== 'terra') {
    mapRoadAtlas().then(textura => {
      if (!textura) return;
      const t = textura.clone();t.wrapS = THREE.RepeatWrapping;t.anisotropy = 8;t.needsUpdate = true;
      mat.map = t;mat.color.setHex(0xffffff);mat.needsUpdate = true;
    }).catch(() => {});
  }
  mapRoadMaterials.set(chave, mat);
  return mat;
}
function mapRoadSpline(p, perfil = roadGrade(p, roadBaseHeight), id) {
  const grupo = new THREE.Group();
  if(!perfil)return grupo;
  const {tipo,largura,calcada,comprimento,amostras}=perfil;
  const n=amostras.length-1;
  grupo.userData.roadGrade=perfil;
  const distanciaAoCorte=s=>Math.min(perfil.corteInicio?s-amostras[0].roadS:Infinity,
    perfil.corteFim?amostras[n].roadS-s:Infinity);
  const ajusteCorte=s=>(amostras[0].roadElevacaoEmenda||0)*(1-smooth(0,5,s-amostras[0].roadS))+
    (amostras[n].roadElevacaoEmenda||0)*(1-smooth(0,5,amostras[n].roadS-s));
  if(tipo==='terra'){
    const divisoes=Math.ceil(largura/.45/2)*2;
    const faixas=Array.from({length:divisoes+1},(_,i)=>i/divisoes*2-1),l=faixas.length;
    const pos=[],uv=[],opacidade=[],uso=[],indices=[];
    for(let i=0;i<=n;i++){
      const centro=amostras[i],s=centro.roadS??i/n*comprimento;
      const [nx,nz]=centro.roadNormal;
      const emenda=1-smooth(0,Math.min(4,largura*.5),distanciaAoCorte(s));
      const altura=centro.y+.065+ajusteCorte(s);
      for(let k=0;k<l;k++){
        const lateral=faixas[k],lado=lateral<0?0:1;
        const d=lateral*largura*.5*(centro.roadSides?.[lado]??1);
        const x=centro.x+nx*d,z=centro.z+nz*d;
        const beira=misturaBeiraTerra(Math.abs(lateral),s,perfil);
        const peso=lerp(beira,bordaEstradaTerra(Math.abs(lateral),largura),emenda);
        const solo=alturaTrianguloTerreno(x,z)+.012;
        // trecho livre (ponte/túnel/rampa de saída): o terreno não acompanha a via, então a pista de terra fica plana, como na física (roadSurfaceAt)
        const h=centro.roadLivre?altura:lerp(lerp(solo,altura+relevoEstradaTerra(x,z),peso),altura,emenda);
        pos.push(x,h,z);
        uv.push(x*.19,z*.19);
        opacidade.push(peso);
        uso.push(smooth(.08,1.15,(1-Math.abs(lateral))*largura*.5));
        if(i&&k<l-1){
          const a=(i-1)*l+k,b=a+l;
          indices.push(a,a+1,b,a+1,b+1,b);
        }
      }
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    g.setAttribute('estradaBorda',new THREE.Float32BufferAttribute(opacidade,1));
    g.setAttribute('estradaUso',new THREE.Float32BufferAttribute(uso,1));
    g.setIndex(indices);g.computeVertexNormals();
    const mesh=new THREE.Mesh(g,mapRoadMaterial(tipo,false));
    mesh.receiveShadow=true;mesh.userData.ownGeo=true;
    grupo.add(mesh);
    return grupo;
  }
  const metade=largura/2,borda=metade+calcada;
  const baseTipo='asfalto';
  if(!mapRoadMaterials.has(baseTipo+':base')){
    mapRoadMaterials.set(baseTipo+':base',new THREE.MeshStandardMaterial({
      color:'#696966',roughness:1
    }));
  }
  const materiais=[mapRoadMaterial(tipo,false),mapRoadMaterial(tipo,true),mapRoadMaterials.get(baseTipo+':base')];
  // Seção transversal fechada: cada aresta conserva sua própria normal e seu material.
  // Item 10 (G8): com ROADS_CUTFILL_MALHA a pista ganha caimento transversal (centro mais alto, borda e sarjeta mais baixas, perfil de Roads.meshSection);
  // a física (roadSurfaceAt) segue o plano de y+.065, e a malha casa com ele no meio de cada meia-pista (|desvio| máx. = perfilMalha.maxDevM).
  const perfilMalha=ROADS_CUTFILL_MALHA?Roads.meshSection({tipo,largura,calcada}):null;
  let secao,faces;
  if(perfilMalha){
    const meio=perfilMalha.pts,pista=[];
    for(let k=meio.length-1;k>=0;k--)pista.push([-meio[k].a,meio[k].z]);
    for(let k=1;k<meio.length;k++)pista.push([meio[k].a,meio[k].z]);
    const vv=d=>.14+(d+metade)/(2*metade)*.72,pp=pista.map(([d,z])=>[d,.065+z,vv(d)]),arestas=pp.length-1;
    secao=calcada>0?[[-borda,-.36,0],[-borda,.145,.002],[-metade,.145,.138],...pp,[metade,.145,.862],[borda,.145,.998],[borda,-.36,1]]
      :[[-borda,-.36,0],...pp,[borda,-.36,1]];
    faces=calcada>0?[2,1,2,...Array(arestas).fill(0),2,1,2,2]:[2,...Array(arestas).fill(0),2,2];
  }else{
    secao=calcada>0?[
      [-borda,-.36,0],[-borda,.145,.002],[-metade,.145,.138],[-metade,.065,.14],
      [metade,.065,.86],[metade,.145,.862],[borda,.145,.998],[borda,-.36,1]
    ]:[[-borda,-.36,0],[-borda,.065,.14],[borda,.065,.86],[borda,-.36,1]];
    faces=calcada>0?[2,1,2,0,2,1,2,2]:[2,0,2,2];
  }
  const quadros=amostras.map((centro,i)=>{
    const a=amostras[Math.max(0,i-1)],b=amostras[Math.min(n,i+1)];
    const dx=b.x-a.x,dz=b.z-a.z,tam=Math.hypot(dx,dz)||1;
    return secao.map(([d,y])=>{
      const [nx,nz]=centro.roadNormal||[-dz/tam,dx/tam];
      const rampa=smooth(0,Math.max(2,calcada*2),distanciaAoCorte(centro.roadS));
      const lateral=Math.sign(d)*lerp(Math.min(Math.abs(d),metade),Math.abs(d),rampa);
      const dist=lateral*(centro.roadSides?.[d<0?0:1]??1);
      const x=centro.x+nx*dist,z=centro.z+nz*dist;
      // ponte: o fundo é uma viga fina (terreno livre embaixo, sem parede até o chão); fora dela a saia desce até o terreno
      const fundo=y<-.2?(centro.roadEstrutura==='bridge'?centro.y+y-.7:Math.min(centro.y+y,Hq(x,z)-.08)):centro.y+ajusteCorte(centro.roadS)+lerp(.065,y,rampa);
      return [x,fundo,z];
    });
  });
  const g=new THREE.BufferGeometry(),pos=[],uv=[],porMaterial=[[],[],[]];
  secao.forEach((p,lado)=>{
    const proximo=(lado+1)%secao.length,v0=pos.length/3,indices=porMaterial[faces[lado]];
    for(let i=0;i<=n;i++){
      pos.push(...quadros[i][lado],...quadros[i][proximo]);
      const u=(amostras[i].roadS??i/n*comprimento)/23.1;
      uv.push(u,p[2],u,secao[proximo][2]);
      if(i){const j=v0+(i-1)*2;indices.push(j,j+1,j+2,j+1,j+3,j+2);}
    }
  });
  for(const i of perfil.fechada||perfil.anel?[]:[...(perfil.corteInicio?[]:[0]),...(perfil.corteFim?[]:[n])]){
    const pontos=quadros[i],v0=pos.length/3,indices=porMaterial[2];
    const poligono=secao.map(([d],j)=>new THREE.Vector2(d,pontos[j][1]));
    for(const p of pontos){pos.push(...p);uv.push(0,0);}
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(poligono,[])){
      if(i===0)indices.push(v0+a,v0+b,v0+c);
      else indices.push(v0+a,v0+c,v0+b);
    }
  }
  let inicio=0;
  porMaterial.forEach((indices,i)=>{
    if(indices.length)g.addGroup(inicio,indices.length,i);
    inicio+=indices.length;
  });
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(porMaterial.flat());g.computeVertexNormals();
  const mesh=new THREE.Mesh(g,materiais);
  mesh.receiveShadow=true;mesh.userData.ownGeo=true;grupo.add(mesh);
  // Malha de transição independente da grade de 6 m: toca a beirada e termina no solo.
  const taludePos=[],taludeUv=[],taludeCor=[],taludeIdx=[],faixas=5;
  for(const lado of [-1,1]){
    const inicio=taludePos.length/3;
    for(let i=0;i<=n;i++){
      const centro=amostras[i],j=lado<0?0:secao.length-1;
      const [x,,z]=quadros[i][j];
      const nx=centro.roadNormal?.[0]??0,nz=centro.roadNormal?.[1]??1;
      const alturaBorda=centro.y+ajusteCorte(centro.roadS)+.061+.08*(calcada>0?smooth(0,Math.max(2,calcada*2),distanciaAoCorte(centro.roadS)):0);
      const diferenca=alturaBorda-Hq(x,z);
      let alcance=Math.min(13,Math.max(1.5,Math.abs(diferenca)*1.6+2.5));
      // sob ponte/túnel não há talude (terreno livre); na rampa de saída ele cresce de 0 ao normal em 16 m
      const livreTalude=centro.roadDistEstr!==undefined&&centro.roadDistEstr<16?smooth(0,16,centro.roadDistEstr):1;
      if(livreTalude<1)alcance=Math.max(.05,alcance*livreTalude);
      if(id)for(let d=1;d<=alcance;d++){
        if(roadSurfaceAt(x+nx*lado*d,z+nz*lado*d,id,i)){alcance=Math.max(.12,d-.75);break;}
      }
      for(let k=0;k<=faixas;k++){
        const t=k/faixas,d=t*alcance,px=x+nx*lado*d,pz=z+nz*lado*d;
        const h=Hq(px,pz),peso=t*t*(3-2*t)*livreTalude;   // sob ponte/túnel a faixa fica rasa (sem parede até o chão)
        taludePos.push(px,lerp(alturaBorda,h,peso)+(k>0?.028*(1-t):0),pz);
        taludeUv.push(px*.1,pz*.1);
        taludeCor.push(.36,lerp(.31,.43,t),.23);
      }
      if(i)for(let k=0;k<faixas;k++){
        const a=inicio+(i-1)*(faixas+1)+k,b=a+faixas+1;
        if(lado>0)taludeIdx.push(a,a+1,b,a+1,b+1,b);
        else taludeIdx.push(a,b,a+1,a+1,b,b+1);
      }
    }
  }
  const margem=new THREE.BufferGeometry();
  margem.setAttribute('position',new THREE.Float32BufferAttribute(taludePos,3));
  margem.setAttribute('uv',new THREE.Float32BufferAttribute(taludeUv,2));
  margem.setAttribute('color',new THREE.Float32BufferAttribute(taludeCor,3));
  margem.setIndex(taludeIdx);margem.computeVertexNormals();
  const talude=new THREE.Mesh(margem,mapRoadSpline.talude ||= soloPBR.terreno());
  talude.receiveShadow=true;talude.userData.ownGeo=true;grupo.add(talude);
  return grupo;
}
/* A rede recorta a pista nas emendas. A malha e o preenchimento compartilham a mesma seção de corte. */
const ROADS2_ON = typeof Roads !== 'undefined' && !/[?&]noroads2=1/.test(location.search);
/* item 10: caimento transversal/sarjeta na malha da pista + ponte/túnel; ?nocutfill=1 ou ?noroads2=1 voltam à malha plana (e ao degradê antigo no terreno, ver terrain.js) */
const ROADS_CUTFILL_MALHA = ROADS2_ON && typeof Roads.meshSection === 'function' && !/[?&]nocutfill=1/.test(location.search);
/* item 11: chuva sobre ruas (escoamento do Rain pela malha da pista + visual do asfalto); ?noroadrain=1, ?nocutfill=1 e ?noroads2=1 voltam ao escoamento do G4 (e ao asfalto sem gotas/poça) */
const ROAD_RAIN_ON = ROADS_CUTFILL_MALHA && !/[?&]noroadrain=1/.test(location.search);
let ROADS_NET = null;
const ROADS_VCUT = new Map();
const ROADS_EMENDAS = new Map();
const ROADS_EMENDA_CELLS = new Map();
const ROADS_ACESSOS = new Map();
function roadsViasDoJogo(objetos = MAPDATA.objects || []) {
  const vias = [];
  for (const def of objetos) {
    if (def.ref !== 'via-spline') continue;
    const pf = ROAD_BEDS.get(def.id); if (!pf) continue;
    vias.push({ id: def.id, tipo: pf.tipo, largura: pf.largura, calcada: pf.calcada, fechada: pf.fechada, samples: pf.amostras.map(a => [a.x, a.y, a.z]) });
  }
  return vias;
}
function roadsConstruir(objetos) {
  try { return Roads.build(roadsViasDoJogo(objetos), { terrainHeight: roadBaseHeight, keepSamples: true, maxJunctionHeight: 1 }); }
  catch (e) { console.warn('Roads: falha ao construir a rede', e); return null; }
}
function roadsAmostraNoCorte(pf, s) {
  const am = pf.amostras;
  if(pf.fechada&&(s<0||s>pf.comprimento)) s = ((s % pf.comprimento) + pf.comprimento) % pf.comprimento;
  else s = clamp(s, 0, pf.comprimento);
  let i = 0, j = am.length - 1;
  while(j-i>1) {
    const k = (i+j)>>1;
    if(am[k].roadS<s) i=k; else j=k;
  }
  const a=am[i], b=am[j], t=clamp((s-a.roadS)/(b.roadS-a.roadS||1),0,1);
  const nx=lerp(a.roadNormal[0],b.roadNormal[0],t),nz=lerp(a.roadNormal[1],b.roadNormal[1],t),len=Math.hypot(nx,nz)||1;
  const m={
    x:lerp(a.x,b.x,t),y:lerp(a.y,b.y,t),z:lerp(a.z,b.z,t),roadS:s,
    roadNormal:[nx/len,nz/len],roadSides:[0,1].map(k=>lerp(a.roadSides?.[k]??1,b.roadSides?.[k]??1,t)),
    roadElevacaoEmenda:0
  };
  const faixa=Math.ceil(pf.largura);
  for(let k=0;k<=faixa;k++){
    const u=k/faixa*2-1,d=u*pf.largura*.5*m.roadSides[u<0?0:1];
    const solo=alturaTrianguloTerreno(m.x+m.roadNormal[0]*d,m.z+m.roadNormal[1]*d);
    m.roadElevacaoEmenda=Math.max(m.roadElevacaoEmenda,solo+.12-(m.y+.065));
  }
  return m;
}
function roadsLigar(objetos) {
  ROADS_NET = null; ROADS_VCUT.clear(); ROADS_EMENDAS.clear(); ROADS_EMENDA_CELLS.clear(); ROADS_ACESSOS.clear();
  if (!ROADS2_ON || typeof ROAD_BEDS === 'undefined' || !ROAD_BEDS.size) return;
  const net = ROADS_NET = roadsConstruir(objetos); if (!net) return;
  if (typeof Rain !== 'undefined' && Rain.refreshStreets) Rain.refreshStreets();   // item 11: blocos de chuva já criados releem as vias
  for (const J of net.junctions) {
    if (!J.polygonValid || !J.triangulationOk || J.arms.some(a=>!a.segId)) continue;
    const P = J.pavement.map(p=>p.slice()), portas = [];
    const indices = J.pavementCut.flatMap((c,i)=>c?[i]:[]);
    if(indices.length!==J.arms.length)continue;
    for (const [k,a] of J.arms.entries()) {
      const pf=ROAD_BEDS.get(a.roadId), m=roadsAmostraNoCorte(pf,a.sCut);
      const bordas=[-a.dir,a.dir].map(lado=>{
        const d=lado*pf.largura*.5*m.roadSides[lado<0?0:1];
        return [m.x+m.roadNormal[0]*d,m.z+m.roadNormal[1]*d];
      });
      P[indices[k]]=bordas[0];P[(indices[k]+1)%P.length]=bordas[1];
      portas.push({a,pf,m,bordas});
    }
    let poligono=P, cortes=J.pavementCut, triangulacao=Roads.geom.polySimple(P)&&Roads.geom.polyArea(P)>0?Roads.geom.earClip(P):null;
    if(!triangulacao?.ok){   // braço curvo (X/curva): as bordas reais do corte não fecham com o polígono de braços retos; refaz os flancos pela borda real da via
      const costura=roadsCosturarBordas(J,indices,portas);
      if(!costura)continue;
      ({P:poligono,cortes,triangulacao}=costura);
    }
    ROADS_EMENDAS.set(J.id,{P:poligono,triangulos:triangulacao.tris,portas,borda:poligono.flatMap((p,i)=>cortes[i]?[]:[[p,poligono[(i+1)%poligono.length]]])});
    const info=roadsInfoJ(J), xs=poligono.map(p=>p[0]), zs=poligono.map(p=>p[1]);
    for(let x=Math.floor(Math.min(...xs)/ROAD_CELL_SIZE);x<=Math.floor(Math.max(...xs)/ROAD_CELL_SIZE);x++)
      for(let z=Math.floor(Math.min(...zs)/ROAD_CELL_SIZE);z<=Math.floor(Math.max(...zs)/ROAD_CELL_SIZE);z++){
        const key=x+','+z;
        if(!ROADS_EMENDA_CELLS.has(key))ROADS_EMENDA_CELLS.set(key,[]);
        ROADS_EMENDA_CELLS.get(key).push(info);
      }
    for(const {a,pf,m} of portas){
      const cortes=ROADS_VCUT.get(a.roadId)||[];
      const ini=a.dir>0?(a.tail?0:a.sCenter):m.roadS;
      const fim=a.dir>0?m.roadS:(a.tail?pf.comprimento:a.sCenter);
      if(pf.fechada&&fim<ini)cortes.push([ini,pf.comprimento],[0,fim]);
      else cortes.push([ini,fim]);
      ROADS_VCUT.set(a.roadId,cortes);
      const acessos=ROADS_ACESSOS.get(a.roadId)||[];
      acessos.push({s:m.roadS,dir:a.dir,elevacao:m.roadElevacaoEmenda});
      ROADS_ACESSOS.set(a.roadId,acessos);
    }
  }
}
/* braço curvo: o polígono do cruzamento foi calculado com braços RETOS, mas o corte da via acontece na borda REAL (curva). Substitui os cantos de entrada/saída de cada porta pela
   borda real da via, com os pontos de amostra intermediários, para o remendo seguir o flanco da pista. Devolve {P,cortes,triangulacao} ou null (via fechada / polígono inválido). */
function roadsCosturarBordas(J,indices,portas) {
  if(portas.some(({pf})=>pf.fechada))return null;
  const n=J.pavement.length, borda=(pf,s,lado)=>{
    const m=roadsAmostraNoCorte(pf,s), d=lado*pf.largura*.5*m.roadSides[lado<0?0:1];
    return [m.x+m.roadNormal[0]*d,m.z+m.roadNormal[1]*d];
  };
  const trecho=(pf,s0,s1,lado)=>{   // borda real de s0 até s1 (inclusive nas duas pontas)
    const lo=Math.min(s0,s1), hi=Math.max(s0,s1), pts=[borda(pf,s0,lado)];
    for(const s of pf.amostras.map(a=>a.roadS).filter(s=>s>lo+.05&&s<hi-.05).sort((a,b)=>s1>=s0?a-b:b-a))pts.push(borda(pf,s,lado));
    pts.push(borda(pf,s1,lado));
    const manter=new Set([0,pts.length-1]);   // Douglas-Peucker (2 cm): as amostras da curva são densas, e na reta sobram só as pontas
    const dp=(i,j)=>{
      let pior=0,k=-1;
      for(let q=i+1;q<j;q++){
        const dx=pts[j][0]-pts[i][0],dz=pts[j][1]-pts[i][1],l=Math.hypot(dx,dz)||1,d=Math.abs((pts[q][0]-pts[i][0])*dz-(pts[q][1]-pts[i][1])*dx)/l;
        if(d>pior){pior=d;k=q;}
      }
      if(pior>.02){manter.add(k);dp(i,k);dp(k,j);}
    };
    dp(0,pts.length-1);
    return pts.filter((_,i)=>manter.has(i));
  };
  const gate=new Map(), antes=new Map(), depois=new Map();   // por índice de vértice: porta, cantos de entrada e de saída
  portas.forEach(({a,pf,m},k)=>{
    const ig=indices[k], sCorte=m.roadS, lim=[Math.min(a.sCenter,sCorte),Math.max(a.sCenter,sCorte)];
    const estacao=v=>{const dd=(v[0]-J.x)*a.dx+(v[1]-J.z)*a.dz; return dd>.05?clamp(a.sCenter+a.dir*dd,lim[0],lim[1]):null;};   // canto no centro (reta): mantém o vértice e só segue a borda dali
    gate.set(ig,{p:borda(pf,sCorte,-a.dir),cut:true}); gate.set((ig+1)%n,{p:borda(pf,sCorte,a.dir),cut:false});
    const ia=(ig+n-1)%n, id=(ig+2)%n, sa=estacao(J.pavement[ia]), sd=estacao(J.pavement[id]);
    const ta=trecho(pf,sa??a.sCenter,sCorte,-a.dir); ta.pop(); if(sa===null)ta.shift();
    const td=trecho(pf,sCorte,sd??a.sCenter,a.dir); td.shift(); if(sd===null)td.pop();
    antes.set(ia,{pts:ta,mantem:sa===null,...(antes.get(ia)?{extra:antes.get(ia)}:{})});
    depois.set(id,{pts:td,mantem:sd===null,...(depois.get(id)?{extra:depois.get(id)}:{})});
  });
  const P=[], cortes=[];
  const add=(p,c)=>{const q=P[P.length-1]; if(q&&Math.hypot(q[0]-p[0],q[1]-p[1])<1e-4){if(c)cortes[cortes.length-1]=true;return;} P.push(p);cortes.push(!!c);};
  const todos=(mapa,i)=>{const lista=[];for(let q=mapa.get(i);q;q=q.extra)lista.push(q);return lista;};
  for(let i=0;i<n;i++){
    if(gate.has(i)){add(gate.get(i).p,gate.get(i).cut);continue;}
    const d=todos(depois,i), a=todos(antes,i);
    if(!d.length&&!a.length){add(J.pavement[i].slice(),false);continue;}
    for(const q of d)for(const p of q.pts)add(p,false);
    if(d.some(q=>q.mantem)||a.some(q=>q.mantem))add(J.pavement[i].slice(),false);
    for(const q of a)for(const p of q.pts)add(p,false);
  }
  if(P.length>1&&Math.hypot(P[0][0]-P.at(-1)[0],P[0][1]-P.at(-1)[1])<1e-4){P.pop();cortes.pop();}
  if(P.length<3||!Roads.geom.polySimple(P)||Roads.geom.polyArea(P)<=0)return null;
  const triangulacao=Roads.geom.earClip(P);
  return triangulacao.ok?{P,cortes,triangulacao}:null;
}
function roadsPerfisVisuais(id) {
  const pf=ROAD_BEDS.get(id), cortes=ROADS_VCUT.get(id);
  if(!pf)return [];
  if(!cortes?.length)return [pf];
  const partes=[];
  const trecho=(ini,fim,corteInicio,corteFim)=>{
    if(fim-ini<.01)return;
    const am=pf.amostras;
    const amostras=[corteInicio?roadsAmostraNoCorte(pf,ini):am[0],
      ...am.filter(a=>a.roadS>ini+.001&&a.roadS<fim-.001),
      corteFim?roadsAmostraNoCorte(pf,fim):am.at(-1)];
    partes.push({...pf,amostras,corteInicio,corteFim,fechada:false,anel:pf.fechada});
  };
  let inicio=0, recortado=false;
  for(const [a,b] of cortes.slice().sort((x,y)=>x[0]-y[0])){
    trecho(inicio,a,recortado,true);
    inicio=Math.max(inicio,b);
    recortado=true;
  }
  trecho(inicio,pf.comprimento,recortado,false);
  return partes;
}
function roadsInfoJ(J) {
  const emenda=ROADS_EMENDAS.get(J.id);
  if(!emenda)return null;
  const dom=J.arms.slice().sort((a,b)=>b.rank-a.rank||b.half-a.half)[0];
  const pf=ROAD_BEDS.get(dom.roadId), half=pf.largura/2;
  const pavimentadas=emenda.portas.filter(p=>p.pf.tipo!=='terra');
  const rurais=emenda.portas.filter(p=>p.pf.tipo==='terra');
  const trilhos=pavimentadas.map(({m,pf})=>{
    const dx=J.x-m.x,dz=J.z-m.z,comprimento=Math.hypot(dx,dz)||1;
    return {m,nx:dx/comprimento,nz:dz/comprimento,comprimento,metade:pf.largura*.5};
  });
  function texturaPorta(portas,x,z,alcance) {
    let u=0,v=.5,peso=0;
    for(const {m,pf,a,bordas} of portas){
      const novo=1-smooth(0,alcance,roadsDistBorda(x,z,bordas));
      if(novo<=peso)continue;
      const dx=x-m.x,dz=z-m.z,lado=dx*m.roadNormal[0]+dz*m.roadNormal[1];
      const largura=pf.largura*.5*m.roadSides[lado<0?0:1];
      u=(m.roadS+dx*a.dx*a.dir+dz*a.dz*a.dir)/23.1;
      v=.5+clamp(lado/largura,-1,1)*.36;
      peso=novo;
    }
    return [u,v,peso];
  }
  /* segmentos do eixo ORIGINAL (inteiro, sem corte) das vias que chegam aqui: a superfície real da via continua por baixo do remendo, e ele não pode ficar abaixo dela */
  const segsVia=[];
  {
    const xs=emenda.P.map(p=>p[0]),zs=emenda.P.map(p=>p[1]);
    const x0=Math.min(...xs),x1=Math.max(...xs),z0=Math.min(...zs),z1=Math.max(...zs);
    for(const id of new Set(J.arms.map(a=>a.roadId))){
      const via=ROAD_BEDS.get(id),am=via.amostras,metade=via.largura*.5;
      const perto=a=>a.x>x0-metade&&a.x<x1+metade&&a.z>z0-metade&&a.z<z1+metade;
      for(let i=0;i<am.length-(via.fechada?0:1);i++){
        const a=am[i],b=am[(i+1)%am.length];
        if(!perto(a)&&!perto(b))continue;
        const dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz;
        if(l2>1e-9)segsVia.push({a,b,dx,dz,l2,metade});
      }
    }
  }
  function alturaVia(x,z,base) {
    let altura=base;
    for(const {a,b,dx,dz,l2,metade} of segsVia){
      const t=clamp(((x-a.x)*dx+(z-a.z)*dz)/l2,0,1),d=Math.hypot(x-a.x-dx*t,z-a.z-dz*t);
      if(d>=metade*1.3)continue;
      const yVia=lerp(a.y,b.y,t)+.065;
      if(yVia>base)altura=Math.max(altura,lerp(base,yVia,1-smooth(metade*.85,metade*1.3,d)));
    }
    return altura;
  }
  return { ...emenda, pf,
    texturaAsfalto(x,z) {return texturaPorta(pavimentadas,x,z,pavimentadas.length>1?7:13);},
    asfalto(x,z) {
      if(!rurais.length)return 1;
      let peso=0;
      for(const {m,nx,nz,comprimento,metade} of trilhos){
        const dx=x-m.x,dz=z-m.z,s=dx*nx+dz*nz,lateral=Math.abs(dx*nz-dz*nx);
        const fim=comprimento+(trilhos.length>1?2:0);
        const largura=metade*lerp(1,.77,smooth(0,comprimento,s));
        const beira=lerp(metade+.15,largura,smooth(0,3,s));
        const canto=1.35*(lateral/metade)**2;
        const desgaste=.22*Math.sin(x*3.8+z*2.1)+.13*Math.sin(z*5.1-x*3);
        const ponta=s+canto*smooth(0,comprimento,s)+desgaste;
        peso=Math.max(peso,(1-smooth(fim-2.0,fim+.9,ponta))*(1-smooth(beira-.55,beira+.48,lateral)));
      }
      for(const {bordas} of pavimentadas)peso=Math.max(peso,1-smooth(0,1.5,roadsDistBorda(x,z,bordas)));
      for(const {bordas} of rurais)peso*=smooth(0,1.5,roadsDistBorda(x,z,bordas));
      return peso;
    },
    distanciaBorda(x,z) {
      let distancia=Infinity;
      for(const aresta of emenda.borda)distancia=Math.min(distancia,roadsDistBorda(x,z,aresta));
      return distancia;
    },
    opacidade(x,z,asfalto,distancia) {
      let pista=smooth(0,lerp(.68,.18,asfalto),distancia);
      for(const {bordas} of pavimentadas)pista=Math.max(pista,1-smooth(0,.7,roadsDistBorda(x,z,bordas)));
      return pista;
    },
    y(x,z) {
      let w=0,v=0,d=Infinity;
      for(const {m,bordas} of emenda.portas){
        const distancia=roadsDistBorda(x,z,bordas);
        const peso=1/(distancia*distancia+1e-8);
        w+=peso;v+=peso*(m.y+.065+m.roadElevacaoEmenda);
        d=Math.min(d,distancia);
      }
      const altura=v/w;
      const solo=alturaTrianguloTerreno(x,z);
      return alturaVia(x,z,lerp(altura,Math.max(altura,solo+.14),smooth(0,1,d)));
    }
  };
}
function roadsDistBorda(x,z,[a,b]) {
  const dx=b[0]-a[0],dz=b[1]-a[1];
  const t=clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1),0,1);
  return Math.hypot(x-a[0]-dx*t,z-a[1]-dz*t);
}
function roadsAproximacao(id,s,pf) {
  const acessos=ROADS_ACESSOS.get(id);
  if(!acessos)return null;
  let distancia=Infinity,elevacao=0;
  for(const a of acessos){
    let d=(s-a.s)*a.dir;
    if(pf.fechada&&d<0)d+=pf.comprimento;
    if(d<0||d>Math.max(5,pf.calcada*2))continue;
    distancia=Math.min(distancia,d);
    elevacao+=a.elevacao*(1-smooth(0,5,d));
  }
  return distancia<Infinity?{distancia,elevacao}:null;
}
function roadsSuperficieEmenda(x,z) {
  const lista=ROADS_EMENDA_CELLS.get(Math.floor(x/ROAD_CELL_SIZE)+','+Math.floor(z/ROAD_CELL_SIZE));
  if(!lista)return null;
  let superficie=null;
  for(const info of lista){
    if(!Roads.geom.inPoly(x,z,info.P))continue;
    const height=info.y(x,z);
    if(!superficie||height>superficie.height)superficie={height,tipo:info.asfalto(x,z)<.5?'terra':info.pf.tipo};
  }
  return superficie;
}
function roadsMaterialEmenda() {
  let material=mapRoadMaterials.get('emenda');
  if(material)return material;
  const cor=new THREE.Color().setRGB(.23,.24,.25);
  const atlas={value:PAVE.asphalt},atlasAtivo={value:0},atlasSRGB={value:0};
  material=soloPBR.estrada(new THREE.MeshStandardMaterial({
    side:THREE.DoubleSide,transparent:true,depthWrite:true,alphaTest:.035
  }),{textura:PAVE.asphalt,cor,atlas,atlasAtivo,atlasSRGB});
  mapRoadMaterials.set('emenda',material);
  mapRoadAtlas().then(textura=>{
    if(!textura?.image)return;
    const mapa=textura.clone();mapa.wrapS=THREE.RepeatWrapping;mapa.anisotropy=8;mapa.needsUpdate=true;   // mesma filtragem da pista (sem anisotropia o asfalto do remendo ficava borrado em ângulo rasante)
    atlas.value=mapa;atlasAtivo.value=1;atlasSRGB.value=Number(textura.encoding===THREE.sRGBEncoding);
    const tela=mkCanvas(24,24),g=tela.getContext('2d');
    const img=textura.image;
    g.drawImage(img,0,img.height*.18,img.width,img.height*.64,0,0,24,24);
    const rgba=g.getImageData(0,0,24,24).data;
    const tons=[[],[],[]];
    for(let i=0;i<rgba.length;i+=4){
      if(rgba[i+3]<240||Math.max(rgba[i],rgba[i+1],rgba[i+2])-Math.min(rgba[i],rgba[i+1],rgba[i+2])>25)continue;
      for(let canal=0;canal<3;canal++)tons[canal].push(rgba[i+canal]);
    }
    if(tons[0].length<24)return;
    cor.setRGB(...tons.map(canal=>canal.sort((a,b)=>a-b)[Math.floor(canal.length/2)]/255));
    if(textura.encoding===THREE.sRGBEncoding)cor.convertSRGBToLinear();
  }).catch(()=>{});
  return material;
}
const ROADS_REMENDO_TRIS = 8000;
/* Refina a triangulação do polígono dividindo no ponto médio só as arestas maiores que L (marcação por aresta: vizinhos sempre concordam, sem rachaduras). Sobe L até caber no orçamento de triângulos. */
function roadsRefinarTriangulos(P,tris,orcamento) {
  /* o ear clipping pode deixar uma aresta passando por um vértice colinear do contorno (rachadura de largura zero): divide a aresta nesse vértice antes de refinar */
  let base=tris.map(t=>t.slice());
  for(let mudou=true,vez=0;mudou&&vez<8;vez++){
    mudou=false;const N=[];
    for(const t of base){
      let cortou=false;
      for(let e=0;e<3&&!cortou;e++){
        const i=t[e],j=t[(e+1)%3],c=t[(e+2)%3],dx=P[j][0]-P[i][0],dz=P[j][1]-P[i][1],l2=dx*dx+dz*dz;
        if(l2<1e-12)continue;
        for(let k=0;k<P.length;k++){
          if(k===i||k===j)continue;
          const u=((P[k][0]-P[i][0])*dx+(P[k][1]-P[i][1])*dz)/l2;
          if(u>1e-6&&u<1-1e-6&&Math.abs((P[k][0]-P[i][0])*dz-(P[k][1]-P[i][1])*dx)/Math.sqrt(l2)<1e-6){N.push([i,k,c],[k,j,c]);cortou=mudou=true;break;}
        }
      }
      if(!cortou)N.push(t);
    }
    base=N;
  }
  for(let L=.75;;L*=1.25){
    const V=P.map(p=>[p[0],p[1]]);
    let T=base.map(t=>t.slice());
    const chave=(i,j)=>i<j?i+'_'+j:j+'_'+i;
    for(let volta=0;volta<24;volta++){
      const marca=new Map();
      for(const [a,b,c] of T)for(const [i,j] of [[a,b],[b,c],[c,a]]){
        const k=chave(i,j);
        if(marca.has(k))continue;
        const comprimento=Math.hypot(V[i][0]-V[j][0],V[i][1]-V[j][1]);
        if(comprimento<=L)continue;
        /* a malha fica fina perto do contorno (borda nítida, atributos por vértice) e cresce até 4x no miolo */
        const mx=(V[i][0]+V[j][0])/2,mz=(V[i][1]+V[j][1])/2;
        let d=Infinity;
        for(let q=0;q<P.length;q++){const A=P[q],B=P[(q+1)%P.length],dx=B[0]-A[0],dz=B[1]-A[1],t=clamp(((mx-A[0])*dx+(mz-A[1])*dz)/(dx*dx+dz*dz||1),0,1);d=Math.min(d,Math.hypot(mx-A[0]-dx*t,mz-A[1]-dz*t));}
        if(comprimento>L*Math.min(4,1+d/1.5))marca.set(k,-1);
      }
      if(!marca.size)break;
      for(const k of marca.keys()){const [i,j]=k.split('_').map(Number);V.push([(V[i][0]+V[j][0])/2,(V[i][1]+V[j][1])/2]);marca.set(k,V.length-1);}
      const N=[];
      for(const t of T){
        const m=[0,1,2].map(e=>marca.get(chave(t[e],t[(e+1)%3]))??-1), n=m.filter(q=>q>=0).length;
        if(!n){N.push(t);continue;}
        if(n===3){N.push([t[0],m[0],m[2]],[m[0],t[1],m[1]],[m[2],m[1],t[2]],[m[0],m[1],m[2]]);continue;}
        const e=n===1?m.findIndex(q=>q>=0):m.findIndex(q=>q<0), v0=t[(e+(n===1?0:1))%3], v1=t[(e+(n===1?1:2))%3], v2=t[(e+(n===1?2:0))%3];
        if(n===1){N.push([v0,m[e],v2],[m[e],v1,v2]);continue;}
        /* 2 arestas marcadas: o canto comum vira um triângulo e o quadrilátero restante usa a diagonal mais curta */
        const m0=m[(e+1)%3], m1=m[(e+2)%3];   // arestas (v0,v1) e (v1,v2)
        N.push([m0,v1,m1]);
        const d=(i,j)=>Math.hypot(V[i][0]-V[j][0],V[i][1]-V[j][1]);
        if(d(v0,m1)<=d(m0,v2))N.push([v0,m0,m1],[v0,m1,v2]);else N.push([v0,m0,v2],[m0,m1,v2]);
      }
      T=N;
    }
    if(T.length<=orcamento)return T.map(t=>t.map(i=>V[i]));
  }
}
function roadsRemendos(parent = scene) {
  if (!ROADS2_ON || !ROADS_NET) return null;
  const grupo = new THREE.Group(); grupo.name = 'roads-remendos'; grupo.userData.remendos = [];
  for (const J of ROADS_NET.junctions) {
    const info = roadsInfoJ(J); if (!info) continue;
    const P=info.P,pos=[],uvs=[],bord=[],asfalto=[],textura=[],uso=[],idx=[],map=new Map();
    const vert=(x,z)=>{
      const key=Math.round(x*2000)+','+Math.round(z*2000);
      let k=map.get(key);if(k!==undefined)return k;
      const peso=info.asfalto(x,z);
      k=pos.length/3;map.set(key,k);
      const distancia=info.distanciaBorda(x,z);
      pos.push(x,info.y(x,z),z);uvs.push(x*.19,z*.19);
      bord.push(info.opacidade(x,z,peso,distancia));asfalto.push(peso);
      textura.push(...info.texturaAsfalto(x,z));uso.push(smooth(.08,1.15,distancia));
      return k;
    };
    const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
    const maxAresta=Math.max(...info.triangulos.map(([a,b,c])=>Math.max(dist(P[a],P[b]),dist(P[b],P[c]),dist(P[c],P[a]))));
    const subdivisoes=clamp(Math.ceil(Math.log2(maxAresta/.75)),0,6);
    const meio=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2];
    const tri=(a,b,c,n)=>{
      if(!n){idx.push(vert(...a),vert(...c),vert(...b));return;}
      const ab=meio(a,b),bc=meio(b,c),ca=meio(c,a);
      tri(a,ab,ca,n-1);tri(ab,b,bc,n-1);tri(ca,bc,c,n-1);tri(ab,bc,ca,n-1);
    };
    if(info.triangulos.length*4**subdivisoes<=ROADS_REMENDO_TRIS)   // T e rotatórias pequenas: malha de sempre
      for(const [a,b,c] of info.triangulos)tri(P[a],P[b],P[c],subdivisoes);
    else   // X e polígonos grandes: a divisão em 4 de triângulos longos e finos dava ~190 mil triângulos; aqui só as arestas longas são divididas
      for(const [a,b,c] of roadsRefinarTriangulos(P,info.triangulos,ROADS_REMENDO_TRIS))idx.push(vert(...a),vert(...c),vert(...b));
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
    g.setAttribute('estradaBorda',new THREE.Float32BufferAttribute(bord,1));
    g.setAttribute('asfaltoPeso',new THREE.Float32BufferAttribute(asfalto,1));
    g.setAttribute('asfaltoUV',new THREE.Float32BufferAttribute(textura,3));
    g.setAttribute('estradaUso',new THREE.Float32BufferAttribute(uso,1));
    g.setIndex(idx);g.computeVertexNormals();
    const mesh=new THREE.Mesh(g,roadsMaterialEmenda());
    mesh.receiveShadow=true;mesh.name='remendo '+J.id;mesh.userData.ownGeo=true;
    mesh.renderOrder=1;grupo.add(mesh);
    grupo.userData.remendos.push({ id: J.id, tris: idx.length / 3, verts: pos.length / 3 });
  }
  if (grupo.children.length) parent.add(grupo);
  return grupo;
}
/* diagnóstico (capturas e testes): por cruzamento, sobreposição entre as malhas das vias dentro do polígono (grade de 0,5 m), z-fighting (altura < 2 cm) e vazios. Mede o que está DESENHADO
   (com ROADS2_ON: vias recortadas + remendo por cima; sem: vias inteiras). */
function roadsMedir(passo) {
  const net = ROADS_NET || roadsConstruir(), step = passo || .5, out = [];
  if (!net) return out;
  for (const J of net.junctions) {
    const P = ROADS_EMENDAS.get(J.id)?.P || J.pavement, xs = P.map(p => p[0]), zs = P.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const cands = [];
    for (const [id, original] of ROAD_BEDS) for(const pf of ROADS2_ON?roadsPerfisVisuais(id):[original]){
      const am = pf.amostras, pts = [];
      for (let i = 0; i < am.length; i++) if (Math.hypot(am[i].x - J.x, am[i].z - J.z) < 70) pts.push(i);
      if (pts.length > 1) cands.push({ id, pf, pts });
    }
    const info = ROADS2_ON ? roadsInfoJ(J) : null;
    let area = 0, ov2 = 0, zf = 0, gap = 0, maxDy = 0, patchBelow = 0, patchMin = 1e9, n = 0;
    for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) {
      if (!Roads.geom.inPoly(x, z, P)) continue;
      area += step * step; n++;
      const ys = [];
      for (const c of cands) {
        const am = c.pf.amostras; let best = null;
        for (let k = 0; k < c.pts.length - 1; k++) {
          if (c.pts[k + 1] !== c.pts[k] + 1) continue;
          const a = am[c.pts[k]], b = am[c.pts[k + 1]], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz, t = l2 > 1e-9 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1) : 0, d = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
          if (!best || d < best.d) best = { d, y: lerp(a.y, b.y, t), t, k };
        }
        if (!best || best.d > c.pf.largura / 2) continue;
        ys.push(best.y + .065);
      }
      if (ys.length >= 2) { ov2 += step * step; const dy = Math.max(...ys) - Math.min(...ys); maxDy = Math.max(maxDy, dy); if (dy < .02) zf += step * step; }
      if (!ys.length) gap += step * step;
      if (info) { const yp = info.y(x, z); for (const y of ys) { patchMin = Math.min(patchMin, yp - y); if (yp < y - 1e-6) patchBelow++; } }
    }
    out.push({ id: J.id, kind: J.kind, areaM2: +area.toFixed(1), overlapM2: +ov2.toFixed(1), zfightM2: +zf.toFixed(1), gapM2: +gap.toFixed(1), maxDyM: +maxDy.toFixed(3), patchBelowRoad: patchBelow, patchMinDyM: patchMin < 1e8 ? +patchMin.toFixed(3) : null, patchOn: !!info, pontos: n });
  }
  return out;
}
function mapNeedGLTF() {
  if (THREE.GLTFLoader) return Promise.resolve();
  if (!mapNeedGLTF.p) mapNeedGLTF.p = new Promise((ok, fail) => { const s = document.createElement('script'); s.src = 'vendor/GLTFLoader.js'; s.onload = ok; s.onerror = () => fail(new Error('vendor/GLTFLoader.js')); document.head.appendChild(s); });
  return mapNeedGLTF.p;
}
function mapLoadGLB(id) {
  if (!MAP_GLB.has(id)) MAP_GLB.set(id, mapNeedGLTF().then(() => new Promise((ok, fail) => new THREE.GLTFLoader().load('assets/objects/' + id + '/model.glb', g => {
    g.scene.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) if (m.map) { m.map.anisotropy = 4; m.map.encoding = THREE.LinearEncoding; m.map.needsUpdate = true; } } });   // o jogo desenha em espaço linear (sem outputEncoding sRGB): textura de pack decodificada como sRGB saía escura demais (copas pretas)
    ok(g.scene); }, undefined, fail))));
  return MAP_GLB.get(id);
}
function mapBuildObject(def) {
  const root = new THREE.Group(); root.userData.def = def; mapApplyTransform(root, def);
  if (def.type === 'prefab' && def.ref === 'via-spline') {
    const visual = new THREE.Group();
    const partes=roadsPerfisVisuais(def.id);
    if(!ROAD_BEDS.has(def.id))visual.add(mapRoadSpline(def.p||{}));
    else for(const pf of partes)visual.add(mapRoadSpline(def.p||{},pf,def.id));
    visual.userData.roadGrade=ROAD_BEDS.get(def.id)||visual.children[0]?.userData.roadGrade;
    root.add(visual);root.userData.visual = visual;root.userData.ready = Promise.resolve(root);
    return root;
  }
  if (def.type === 'gltf') {
    root.userData.ready = mapLoadGLB(def.ref).then(src => { const v = src.clone(true); if(!def.veg)v.traverse(o=>{if(o.isMesh)for(const m of [].concat(o.material))materialMolhado(m,.72);}); root.add(v); root.userData.visual = v; return root; })
      .catch(e => { if (window.NEON_EDITOR) { console.warn('Mapa: modelo 3D', def.ref, e); const v = mapMissing(); root.add(v); root.userData.visual = v; } else mapNoteMissing(def.ref); return root; });   // no jogo, modelo que não existe (assets não commitados) é só ignorado; o editor mostra a caixa magenta
    return root;
  }
  if (def.type === 'model') {
    root.userData.ready = loadVehicleType(def.ref).then(type => {
      const lod = new THREE.LOD(), hi = new THREE.Mesh(type.geo.body, type.mats); hi.castShadow = hi.receiveShadow = true; lod.addLevel(hi, 0);
      if (type.geo.bodyLod && type.geo.bodyLod !== type.geo.body) { const lo = new THREE.Mesh(type.geo.bodyLod, type.mats); lo.castShadow = true; lod.addLevel(lo, 90); }
      root.add(lod); root.userData.visual = lod; return root;
    }).catch(e => { console.warn('Mapa: modelo', def.ref, e); root.add(mapMissing()); return root; });
  } else {
    const F = MAP_PREFABS[def.ref]; let v;
    try { v = F ? F.make(mapParams(def)) : mapMissing(); } catch (e) { console.warn('Mapa: objeto', def.ref, e); v = mapMissing(); }
    root.add(v); root.userData.visual = v; root.userData.ready = Promise.resolve(root);
  }
  return root;
}
function mapMissing() { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true })); return m; }
function mapApplyTransform(o, def) {
  const p = def.pos || [0, 0, 0], r = def.rot || [0, 0, 0], s = def.scale || [1, 1, 1];
  o.position.set(p[0], p[1], p[2]); o.rotation.set(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'YXZ'); o.scale.set(s[0], s[1], s[2]);
}
/* colide? pisável? — padrões por tipo de objeto; o editor pode forçar com def.solid / def.walk */
function mapFlags(def) {
  const F = def.type === 'prefab' ? MAP_PREFABS[def.ref] || {} : {}, p = mapParams(def), s = def.scale || [1, 1, 1];
  const surf = F.surface || null, low = surf === 'box' && (p.h !== undefined ? p.h * s[1] : 99) <= 1.0;
  return { solid: def.solid !== undefined ? !!def.solid : surf === 'ramp' ? false : low ? false : F.solid !== false,
    walk: def.walk !== undefined ? !!def.walk && !!surf : surf === 'ramp' || low, surf };
}

/* ---------------- no jogo: colisão e superfícies pisáveis ---------------- */
const MAP_SURF = new Map(), MAP_SC = 32;              // grade de superfícies (rampas e pisos baixos) para o chão do carro e do jogador
function mapAddSurface(root, def, flags) {
  root.updateMatrixWorld(true);
  const p = mapParams(def), s = def.scale || [1, 1, 1], yaw = (def.rot || [0, 0, 0])[1] * DEG, bb = new THREE.Box3().setFromObject(root);
  const S = { kind: flags.surf, x: root.position.x, y: root.position.y, z: root.position.z, c: Math.cos(yaw), s: Math.sin(yaw),
    hw: (p.w !== undefined ? p.w : (p.r || 1) * 2) * s[0] / 2, hd: (p.d !== undefined ? p.d : (p.r || 1) * 2) * s[2] / 2, h: (root.userData.visual.userData.h || p.h || 1) * s[1] };
  for (let gx = Math.floor(bb.min.x / MAP_SC); gx <= Math.floor(bb.max.x / MAP_SC); gx++) for (let gz = Math.floor(bb.min.z / MAP_SC); gz <= Math.floor(bb.max.z / MAP_SC); gz++) {
    const k = gx + ',' + gz; let l = MAP_SURF.get(k); if (!l) MAP_SURF.set(k, l = []); l.push(S); }
  capimRasteiro.invalidar(bb.min.x,bb.min.z,bb.max.x,bb.max.z);
}
/* altura da superfície colocada em (x,z), ou -Infinity — chamada por carGroundHeight */
function mapGroundAt(x, z) {
  const l = MAP_SURF.get(Math.floor(x / MAP_SC) + ',' + Math.floor(z / MAP_SC)); if (!l) return -Infinity;
  let best = -Infinity;
  for (const S of l) { const dx = x - S.x, dz = z - S.z, lx = dx * S.c - dz * S.s, lz = dx * S.s + dz * S.c;
    if (Math.abs(lx) > S.hw || Math.abs(lz) > S.hd) continue;
    const y = S.kind === 'ramp' ? S.y + S.h * (lz + S.hd) / (2 * S.hd) : S.y + S.h; if (y > best) best = y; }
  return best;
}
function mapAddCollider(root, def) {
  root.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(root); if (bb.isEmpty()) return;
  const F = def && def.type === 'prefab' ? MAP_PREFABS[def.ref] : null;
  if (F && F.col) {                                    // árvore/poste/orelhão: só o tronco (a copa não pode virar parede)
    const s = def.scale || [1, 1, 1], r = F.col * Math.max(s[0], s[2]), p = root.position;
    addCollider({ x0: p.x - r, x1: p.x + r, z0: p.z - r, z1: p.z + r, h: bb.max.y, y0: bb.min.y, map: true }); return;
  }
  if (bb.max.x - bb.min.x < 0.25 && bb.max.z - bb.min.z < 0.25) return;
  addCollider({ x0: bb.min.x, x1: bb.max.x, z0: bb.min.z, z1: bb.max.z, h: bb.max.y, y0: bb.min.y, map: true });
}
const mapObjects = [];
/* ---------------- objetos 3D repetidos em LOTE (instâncias) ----------------
   Qualquer objeto do mapa com "veg": 1 (vegetação, pincel do editor) ou "batch": 1 (props: lixeira, banco, rocha…) é desenhado assim:
   o mesmo modelo repetido vira InstancedMesh (um por submalha/material do GLB), agrupado por célula de MAP_INST_CELL m, com corte por distância
   (o alcance cresce com o tamanho do modelo) e por frustum (VEG_CHUNKS / updateVegetationCulling, foliage-lib.js). Nunca um Mesh clonado por objeto.
   O objeto continua uma def normal em maps/world.json: o editor move/gira/apaga/desfaz a def (cada uma vira um grupo próprio no editor) e o jogo reconstrói o lote ao abrir o mapa.
   Se o GLB não existir (outro PC, assets/ não vai para o git) o lote inteiro é ignorado em silêncio (só um aviso no console, uma vez por modelo). */
const MAP_INST_CELL = 200, MAP_MISSING = new Set();
function mapNoteMissing(ref) { if (!MAP_MISSING.has(ref)) { MAP_MISSING.add(ref); console.info('Mapa: modelo 3D "' + ref + '" não encontrado — objetos ignorados'); } }
/* material do lote: sem normal map (folhagem de pack vem com escala 1,5-4, forte demais sem envMap); um clone por material (cache). */
const MAP_INST_MATS = new Map(), MAP_FOLIAGE = [];
function mapInstMat(m) {
  if (Array.isArray(m)) return m.map(mapInstMat); if (!m.normalMap && !(m.alphaTest > 0)) return drawFadeClone(m);   // DRAW: todo material de lote ganha a dissolução por distância (clone: o original do GLB não é tocado)
  let c = MAP_INST_MATS.get(m); if (c) return c; c = m.clone(); c.normalMap = null;
  if (m.alphaTest > 0 && m.map) { c.emissiveMap = m.map; c.emissive.setScalar(1); c.emissiveIntensity = 0.25; MAP_FOLIAGE.push(c); }   // cartões de folha: o lado na sombra ficava quase preto (ambiente fraco); a cor da própria folha emite um pouco, só de dia
  drawFadeMat(c); c.needsUpdate = true; MAP_INST_MATS.set(m, c); return c;
}
if (!window.NEON_EDITOR) setInterval(() => { if (!MAP_FOLIAGE.length) return; const k = 0.02 + 0.28 * (typeof dayF === 'number' ? dayF : 1); for (const c of MAP_FOLIAGE) c.emissiveIntensity = k; }, 500);
/* ---------------- colisão dos modelos 3D em lote (packs) ----------------
   Cada modelo tem "colisor" em assets/objects/<id>/object.json (engine/tools/pack-collide.js): círculos [x,z,r] no plano do modelo, medidos da malha.
   O jogo usa o MESMO colisor de sempre (addRound = caixa quadrada de meio-lado r, collision.js): o círculo é movido/girado/escalado pela instância.
   • folhagem rasteira (grama, capim, flor, muda, arbusto <= 1,5 m): NÃO colide; arbusto > 1,5 m: círculo pequeno só no centro (0,12-0,3 m);
   • árvore (>= 5 m): círculo só no tronco (raio da casca a 1 m do chão, limite 0,15-0,8 m depois da escala), nunca a copa;
   • rocha, tronco caído e prop: círculos ao longo da pegada real da base (menor que a caixa do modelo);
   • sem o campo no object.json: folhagem = sem colisor; árvore alta = tronco fino (0,2 m); prop/rocha >= 0,8 m = um círculo central de 35% do menor lado (nunca a caixa). */
const MAP_META = new Map();
function mapLoadMeta(id) {
  if (!MAP_META.has(id)) MAP_META.set(id, new Promise(ok => new THREE.FileLoader().load('assets/objects/' + id + '/object.json', t => { try { ok(JSON.parse(t)); } catch (e) { ok(null); } }, undefined, () => ok(null))));
  return MAP_META.get(id);
}
function mapBatchColliders(defs, d0, bs, fp, meta) {
  const col = meta && meta.colisor, tree = !!d0.veg, tipo = col ? col.tipo : null;
  if (tipo === 'nenhum') return;
  for (const d of defs) {
    if (d.solid === false) continue; const s = d.scale || [1, 1, 1], p = d.pos, yaw = ((d.rot || [0, 0, 0])[1]) * DEG, sxz = Math.max(s[0], s[2]), H = bs.y * s[1];
    let circ = null, lo = 0, hi = 1e9;
    if (col) {
      if (tipo === 'tronco') { circ = col.c; lo = 0.15; hi = 0.8; }
      else if (tipo === 'arbusto') { if (H > 1.5) { circ = col.c; lo = 0.12; hi = 0.3; } }
      else circ = col.c;
    } else if (tree) { if (H >= 5) { circ = [[0, 0, 0.2 / sxz]]; lo = 0.15; hi = 0.4; } }
    else if (H >= 0.8 && fp >= 0.3) circ = [[0, 0, 0.35 * Math.min(bs.x, bs.z)]];
    if (!circ || !circ.length) continue;
    const cs = Math.cos(yaw), sn = Math.sin(yaw), hTop = p[1] + (col ? col.h : bs.y) * s[1];
    for (const c of circ) {
      const r = clamp(c[2] * sxz, lo, hi), lx = c[0] * s[0], lz = c[1] * s[2], x = p[0] + lx * cs + lz * sn, z = p[2] - lx * sn + lz * cs;
      addCollider({ x0: x - r, x1: x + r, z0: z - r, z1: z + r, h: hTop, y0: p[1], map: true });
    }
  }
}
function buildVegGroup(defs) {
  const d0 = defs[0], isG = d0.type === 'gltf';
  const tmplP = isG ? mapLoadGLB(d0.ref) : (() => { const t = mapBuildObject({ type: d0.type, ref: d0.ref, p: d0.p }); return t.userData.ready.then(() => t); })();
  const onMissing = e => { if (isG) mapNoteMissing(d0.ref); else console.warn('Mapa: lote', d0.ref, e); };
  tmplP.then(tmpl => {
    tmpl.updateMatrixWorld(true); const meshes = []; tmpl.traverse(o => { if (o.isMesh) meshes.push(o); });
    if (!meshes.length) return;
    const bb = new THREE.Box3().setFromObject(tmpl), bs = bb.getSize(new THREE.Vector3()), sY = defs.reduce((a, d) => a + (d.scale ? d.scale[1] : 1), 0) / defs.length;
    const H = bs.y * sY, fp = Math.max(bs.x, bs.z) * sY;                              // altura e maior lado típicos (m) já na escala do mapa
    const range = d0.range || clamp(50 + Math.max(H, fp * 0.6) * 28, 80, 240);        // modelo maior aparece de mais longe: capim e props ~80 m, arbusto ~95 m, árvore de 7 m+ ~240 m (teto: cada lote visível custa chamadas de desenho)
    const tree = isG && H >= 5;                                                        // árvore: alcance 3D x DRAW.treeMul + árvore-cartaz (IMP) além dele; resto: x DRAW.rangeMul
    const castBig = isG ? H >= 8 : true;                                              // só árvore grande projeta sombra (e só de perto: 80 m, foliage-lib.js); capim, flores, arbustos e props pequenos não
    const cells = new Map(); for (const d of defs) { const k = Math.floor(d.pos[0] / MAP_INST_CELL) + ',' + Math.floor(d.pos[2] / MAP_INST_CELL); let l = cells.get(k); if (!l) cells.set(k, l = []); l.push(d); }
    const R = new THREE.Object3D(), m = new THREE.Matrix4();
    for (const l of cells.values()) {
      let cx = 0, cz = 0; l.forEach(d => { cx += d.pos[0]; cz += d.pos[2]; }); cx /= l.length; cz /= l.length; let r = 0; l.forEach(d => { r = Math.max(r, Math.hypot(d.pos[0] - cx, d.pos[2] - cz)); });
      for (const ms of meshes) {
        dfAttr(ms.geometry, isG ? range : 520, tree);                                              // dissolução por distância (DRAW): alcance base no atributo da geometria
        const im = new THREE.InstancedMesh(ms.geometry, mapInstMat(ms.material), l.length);
        l.forEach((d, i) => { mapApplyTransform(R, d); R.updateMatrix(); im.setMatrixAt(i, m.multiplyMatrices(R.matrix, ms.matrixWorld)); });
        im.instanceMatrix.setUsage(THREE.StaticDrawUsage); im.matrixAutoUpdate = false;
        const cast = castBig; const leaf = (Array.isArray(ms.material) ? ms.material : [ms.material]).some(x => x.alphaTest > 0);   // folhagem com alpha não recebe sombra (evita acne em folha dupla face); trunco e props recebem
        im.castShadow = cast; im.receiveShadow = !leaf; im.frustumCulled = false; scene.add(im);   // folhagem com alpha: a sombra usa o mesmo corte (alphaTest) do material
        if (typeof VEG_CHUNKS !== 'undefined') VEG_CHUNKS.push({ ref: d0.ref, n: l.length, mesh: im, cx, cz, r: r + Math.max(6, fp * 0.5), range: isG ? range : 520, cast, tree });
      }
    }
    if (tree) IMP.adicionar(d0.ref, meshes, bb, defs, range);                          // árvores-cartaz: células de 400 m montadas aos poucos (foliage-lib.js)
    const F = d0.type === 'prefab' ? MAP_PREFABS[d0.ref] : null;
    if (F && F.col) for (const d of defs) { const s = d.scale ? Math.max(d.scale[0], d.scale[2]) : 1, rr_ = F.col * s; if (d.solid !== false) addCollider({ x0: d.pos[0] - rr_, x1: d.pos[0] + rr_, z0: d.pos[2] - rr_, z1: d.pos[2] + rr_, h: d.pos[1] + 8, y0: d.pos[1], map: true }); }
    else if (isG) mapLoadMeta(d0.ref).then(meta => mapBatchColliders(defs, d0, bs, fp, meta));   // colisão de modelo 3D em lote (ver mapBatchColliders)
  }, onMissing).catch(e => console.warn('Mapa: lote', d0.ref, e));
}
function buildMapObjects() {
  const list = Array.isArray(MAPDATA.objects) ? MAPDATA.objects : [], veg = new Map();
  roadsLigar();                                                                     // G8: rede de vias (lane graph) e recortes dos cruzamentos ANTES de desenhar as vias
  for (const def of list) {
    if ((def.veg || def.batch) && (def.type === 'gltf' || def.type === 'prefab')) { const k = def.type + '|' + def.ref + '|' + JSON.stringify(def.p || null); let l = veg.get(k); if (!l) veg.set(k, l = []); l.push(def); continue; }
    const root = mapBuildObject(def); scene.add(root); mapObjects.push(root);
    root.userData.ready.then(() => { const f = mapFlags(def); if (f.solid) mapAddCollider(root, def); if (f.walk) mapAddSurface(root, def, f); });
  }
  for (const defs of veg.values()) buildVegGroup(defs);
  roadsRemendos();                                                                  // G8: um remendo por cruzamento, por cima das vias
}
/* ---------------- capim, tufos e samambaias dos packs no lugar da procedural (vegetation.js: PACK_VEG, VEGREC_G) ----------------
   Cada tufo/mancha procedural vira UM modelo dos packs (dois, se a mancha tinha 5+ tufos) na mesma posição; sem arquivo no mapa (não é editável, como já não era).
   Grupos de plantas com paleta por célula de 200 m (poucas espécies por célula = poucas chamadas de desenho); modelos leves (< 2 mil triângulos). */
const PACK_GRASS = {   // [modelo, escala mín, máx, peso] — as texturas dos packs são escuras; os modelos mais verdes pesam mais
  ground: [['sp_grama_blades', 2.2, 3.4, 1.6], ['gp_green_tall_patch', 1.5, 2.4, 1], ['gp_green_alpha_tall_grama_6', 3.0, 5.0, 1], ['vp_tundra_grama_var_g', 1.5, 2.4, 0.7], ['sp_5_folha_ground_planta', 1.2, 2.0, 0.8], ['gp_mid_tall_patch', 1.5, 2.4, 0.3], ['gp_green_alpha_tall_grama_4', 3.0, 5.0, 0.3]],
  park: [['sp_grama_blades', 1.6, 2.6, 1.6], ['sp_5_folha_ground_planta', 1.0, 1.6, 1], ['gp_green_tall_patch', 1.0, 1.7, 1], ['vp_tundra_grama_var_g', 1.0, 1.7, 0.5]],
  dry: [['gp_yellow_tall_patch', 1.4, 2.2, 1.2], ['sp_grama_blades', 2.0, 3.0, 1], ['gp_mid_tall_patch', 1.4, 2.2, 0.8], ['vp_tundra_grama_var_e', 1.4, 2.2, 0.4]],
  fern: [['sp_5_folha_ground_planta', 1.4, 2.4, 1.4], ['vp_silvery_glade_samambaia_var_e', 2.0, 3.2, 0.6], ['vp_silvery_glade_samambaia_var_g', 2.0, 3.0, 0.6]],
  flower: [['sp_dandelion', 1.0, 1.8, 1.2], ['sp_dandelion_2', 1.0, 1.8, 1.2], ['vp_chamomile_var_d', 1.0, 1.6, 0.8], ['vp_chamomile_var_e', 1.0, 1.6, 0.8]]
};
const PACK_GRASS_KIND = { grass: 'ground', tall: 'ground', dark: 'ground', park: 'park', dry: 'dry', twigs: 'dry', agave: 'dry', fern: 'fern', weeds: 'flower', parkweed: 'flower' };   // categoria da procedural -> grupo
const PACK_GRASS_NPAL = { ground: 2, park: 2, dry: 1, fern: 1, flower: 1 };
function buildPackGrass() {
  const rec = typeof VEGREC_G !== 'undefined' ? VEGREC_G : []; if (!rec.length) return;
  const seedBase = 20261124, pal = new Map(), groups = new Map(), stat = {};
  const paletteOf = (grp, cx, cz) => {
    const key = grp + '|' + cx + ',' + cz; let p = pal.get(key); if (p) return p;
    const g = mulberry32(Math.floor(hash2(cx * 7 + grp.length * 131, cz * 13 + seedBase % 997) * 4294967296)), pool = PACK_GRASS[grp].slice(); p = [];
    for (let k = 0; k < Math.min(PACK_GRASS_NPAL[grp], pool.length); k++) { const tot = pool.reduce((a, q) => a + q[3], 0); let r = g() * tot, i = 0; for (; i < pool.length - 1; i++) { r -= pool[i][3]; if (r <= 0) break; } p.push(pool[i]); pool.splice(i, 1); }
    pal.set(key, p); return p;
  };
  for (let i = 0; i < rec.length; i++) {
    const [kind, x0, z0, h0, n, , rad] = rec[i], grp = PACK_GRASS_KIND[kind];
    if (!grp||(SceneRuntime.city&&CAPIM_PACK_ANTIGO.has(kind)))continue;
    const cx = Math.floor(x0 / MAP_INST_CELL), cz = Math.floor(z0 / MAP_INST_CELL), p = paletteOf(grp, cx, cz), gr = mulberry32(Math.floor(hash2(i, Math.floor(x0 * 3 + z0)) * 4294967296));
    const m = n >= 5 ? 2 : 1;
    for (let k = 0; k < m; k++) {
      const e = p[Math.floor(gr() * p.length)], a = gr() * Math.PI * 2, d = k ? 1.1 + gr() * 0.9 : 0, x = x0 + Math.cos(a) * d, z = z0 + Math.sin(a) * d;
      const s = (e[1] + (e[2] - e[1]) * gr()) * (grp === 'park' || grp === 'flower' ? 1 : (0.8 + 0.2 * Math.min(1.5, n / 4))), y = typeof carGroundHeight === 'function' && kind !== 'park' && kind !== 'parkweed' ? Math.min(h0, carGroundHeight(x, z)) : h0;
      if(typeof roadSurfaceAt==='function'&&roadSurfaceAt(x,z))continue;
      let l = groups.get(e[0]); if (!l) groups.set(e[0], l = []);
      l.push({ type: 'gltf', ref: e[0], veg: 1, pos: [x, y - 0.03, z], rot: [0, gr() * 360, 0], scale: [s, s * (0.85 + 0.3 * gr()), s] }); stat[grp] = (stat[grp] || 0) + 1;
    }
  }
  for (const defs of groups.values()) buildVegGroup(defs);
  window.PACK_GRASS_STAT = { registros: rec.length, modelos: groups.size, instancias: Object.values(stat).reduce((a, v) => a + v, 0), porGrupo: stat };
}
/* ---------------- geradores de carro ---------------- */
const mapGens = (Array.isArray(MAPDATA.vehicles) ? MAPDATA.vehicles : []).map(g => ({ def: g, car: null, cd: 0 }));
function mapSpawnGen(G) {
  const d = G.def; G.cd = 4;
  return loadVehicleType(d.model).then(type => {
    if (type.man.disabled) return null;                             // veículo desativado na definição não nasce no jogo
    if (G.car && cars.includes(G.car)) return G.car;
    const color = d.color ? parseInt(String(d.color).replace('#', ''), 16) : CAR_COLORS[Math.floor(Math.random() * CAR_COLORS.length)];
    const c = new Car(color, d.pos[0], d.pos[2], (d.h || 0) * DEG, false, () => makeVehicleMesh(type, color));
    applyVehDims(c, type.man); c.parked = true; c.speed = 0; c.mapGen = G; G.car = c; return c;
  }).catch(e => console.warn('Mapa: carro', d.model, e));
}
function updateMapGens(dt, force) {
  if (!mapGens.length) return;
  const px = player.car ? player.car.x : player.x, pz = player.car ? player.car.z : player.z;
  for (const G of mapGens) {
    G.cd -= dt; if (G.car && !cars.includes(G.car)) G.car = null;               // o trânsito removeu (longe) — pode nascer de novo
    if (G.car || G.cd > 0) continue;
    const d = Math.hypot(G.def.pos[0] - px, G.def.pos[2] - pz);
    if (d < 220 && (force || d > 70 || !inCamView(G.def.pos[0], G.def.pos[2]))) mapSpawnGen(G);
  }
}
/* ---------------- alterações na cidade original (entidades do mundo, collision.js: WENT) ----------------
   MAPDATA.world = { "<id da entidade>": { d: [dx, dy, dz], r: graus (em torno de Y), s: escala } | { del: 1 } }.
   Mexe só nos vértices da entidade dentro das malhas juntadas, nas colisões dela e nos objetos soltos que ela criou. */
const _ev = new THREE.Vector3(), _em = new THREE.Matrix4(), _en = new THREE.Matrix3();
function entInit(e) {
  if (e.orig) return e;
  e.parts = [];
  for (const s of e.segs) if (s.m.__mesh) e.parts.push({ mesh: s.m.__mesh, start: s.start, end: s.end });
  for (const s of e.gsegs) e.parts.push({ mesh: s.mesh, start: s.start, end: s.end });
  e.orig = e.parts.map(p => { const g = p.mesh.geometry, P = g.attributes.position, N = g.attributes.normal; return { p: P.array.slice(p.start * 3, p.end * 3), n: N ? N.array.slice(p.start * 3, p.end * 3) : null }; });
  e.objOrig = e.objs.map(o => ({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone(), v: o.visible }));
  e.colsNow = e.cols.slice(); e.colOrig = e.cols.map(b => Object.assign({}, b));
  e.instOrig = (e.inst || []).map(([I, i]) => I.m[i].clone());                                   // árvores: matrizes originais das instâncias
  const bb = new THREE.Box3();
  for (const o of e.orig) for (let i = 0; i < o.p.length; i += 3) bb.expandByPoint(_ev.set(o.p[i], o.p[i + 1], o.p[i + 2]));
  for (const o of e.objs) { o.updateMatrixWorld(true); bb.union(new THREE.Box3().setFromObject(o)); }
  (e.inst || []).forEach(([I], k) => { if (!I.geo.boundingBox) I.geo.computeBoundingBox(); bb.union(I.geo.boundingBox.clone().applyMatrix4(e.instOrig[k])); });
  if (bb.isEmpty()) bb.setFromCenterAndSize(new THREE.Vector3(e.x, 0, e.z), new THREE.Vector3(1, 1, 1));
  e.box = bb; e.pivot = bb.getCenter(new THREE.Vector3()); e.pivot.y = bb.min.y;
  if (e.inst && e.inst.length && !e.parts.length) { e.pivot.x = e.instOrig[0].elements[12]; e.pivot.z = e.instOrig[0].elements[14]; e.pivot.y = e.instOrig[0].elements[13]; }
  return e;
}
/* matriz da alteração (em volta do pé do centro da entidade) */
function entMatrix(e, ov) {
  entInit(e); const m = new THREE.Matrix4(), d = (ov && ov.d) || [0, 0, 0], s = ov && ov.del ? 1e-4 : (ov && ov.s) || 1;
  m.makeTranslation(e.pivot.x + d[0], e.pivot.y + d[1], e.pivot.z + d[2]).multiply(_em.makeRotationY(((ov && ov.r) || 0) * DEG)).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(-e.pivot.x, -e.pivot.y, -e.pivot.z));
  return m;
}
function entApply(e, ov) {
  entInit(e); const M = entMatrix(e, ov), touched = new Set(); _en.getNormalMatrix(M);
  e.parts.forEach((pt, k) => {
    const g = pt.mesh.geometry, P = g.attributes.position.array, N = g.attributes.normal && g.attributes.normal.array, o = e.orig[k], b = pt.start * 3;
    for (let i = 0; i < o.p.length; i += 3) { _ev.set(o.p[i], o.p[i + 1], o.p[i + 2]).applyMatrix4(M); P[b + i] = _ev.x; P[b + i + 1] = _ev.y; P[b + i + 2] = _ev.z; }
    if (N && o.n && !(ov && ov.del)) for (let i = 0; i < o.n.length; i += 3) { _ev.set(o.n[i], o.n[i + 1], o.n[i + 2]).applyMatrix3(_en).normalize(); N[b + i] = _ev.x; N[b + i + 1] = _ev.y; N[b + i + 2] = _ev.z; }
    g.attributes.position.needsUpdate = true; if (N) g.attributes.normal.needsUpdate = true; touched.add(g);
  });
  for (const g of touched) g.computeBoundingSphere();
  (e.inst || []).forEach(([I, i], k) => { const w = I.where && I.where[i]; if (!w) return; w[0].setMatrixAt(w[1], _em.multiplyMatrices(M, e.instOrig[k])); w[0].instanceMatrix.needsUpdate = true; });
  e.objs.forEach((o, k) => { const O = e.objOrig[k]; _em.compose(O.p, O.q, O.s).premultiply(M); _em.decompose(o.position, o.quaternion, o.scale); o.visible = O.v && !(ov && ov.del); });
  for (const b of e.colsNow) removeCollider(b);
  e.colsNow = [];
  if (!(ov && ov.del)) for (const c of e.colOrig) {
    const bb = new THREE.Box3(new THREE.Vector3(c.x0, c.y0 !== undefined ? c.y0 : 0, c.z0), new THREE.Vector3(c.x1, c.h !== undefined ? c.h : 10, c.z1)).applyMatrix4(M);
    const nb = Object.assign({}, c, { x0: bb.min.x, x1: bb.max.x, z0: bb.min.z, z1: bb.max.z }); if (c.h !== undefined) nb.h = bb.max.y; if (c.y0 !== undefined) nb.y0 = bb.min.y;
    addCollider(nb); e.colsNow.push(nb);
  }
  e.applied = ov ? JSON.stringify(ov) : null;
}
/* caixa atual da entidade (com a alteração) */
function entBox(e, ov) { entInit(e); return e.box.clone().applyMatrix4(entMatrix(e, ov)); }
function applyWorldEdits() {
  const W = MAPDATA.world && typeof MAPDATA.world === 'object' ? MAPDATA.world : {}; let miss = 0;
  for (const [id, ov] of Object.entries(W)) { const e = WENT.byId.get(id); if (e) entApply(e, ov); else if (!(typeof PACK_VEG !== 'undefined' && PACK_VEG && VEGREP_IDS.has(id))) miss++; }   // árvore/arbusto procedural trocado pelos packs: a alteração já foi aplicada pelo gerador (scatter-packs.js)
  if (miss) console.warn('Mapa: ' + miss + ' alteração(ões) da cidade original não acharam o prédio (a planta mudou?)');
}

if (typeof PACK_VEG !== 'undefined' && PACK_VEG) buildPackGrass();   // jogo e editor: o capim dos packs substitui o procedural
/* ---------------- partida no jogo ---------------- */
if (!window.NEON_EDITOR && SceneRuntime.city) {
  addEventListener('DOMContentLoaded', applyWorldEdits);              // depois de todos os scripts: vale também para o que é criado depois deste arquivo (vida de rua)
  buildMapObjects();
  if (MAPDATA.spawn && Array.isArray(MAPDATA.spawn.pos)) { player.x = MAPDATA.spawn.pos[0]; player.z = MAPDATA.spawn.pos[2]; player.y = carGroundHeight(player.x, player.z); player.h = (MAPDATA.spawn.h || 0) * DEG; }
  setInterval(() => { if (typeof started !== 'undefined' && started && !paused) updateMapGens(0.5); }, 500);
}
if (!window.NEON_EDITOR) {
  /* "Testar no jogo" do editor: index.html?test=x,y,z,graus[&car=modelo] começa direto naquele ponto */
  const q = new URLSearchParams(location.search), t = q.get('test') || (SceneRuntime.id === 'interior' ? '0,0,0,180' : '');
  if (t) {
    const [x, , z, h] = t.split(',').map(Number), carId = q.get('car');
    addEventListener('load', async () => {
      try {
        await economyReady;
        if (TestTrack.active) await TestTrack.go(TestTrack.requested, carId);
        else if (SceneRuntime.id === 'interior') buildInteriorScene();
        else {
          player.x = x; player.z = z; player.y = carGroundHeight(x, z); player.h = (h || 0) * DEG; cam.a = player.h;
          updateMapGens(0, true);
          if (carId) {
            const type = await loadVehicleType(carId);
            const car = new Car(0x2a6fdb, x + Math.sin(player.h) * 3, z + Math.cos(player.h) * 3, player.h, false, () => makeVehicleMesh(type, 0x2a6fdb));
            applyVehDims(car, type.man); car.parked = true;
          }
        }
        updateCamera(0);
        startGame();
      } catch (error) {
        console.error('Cena: falha no carregamento', error);
        showMenu('home');
        toast('Não foi possível carregar ' + SceneRuntime.name, 5000);
      } finally { SceneRuntime.finish(); }
    }, { once: true });
  } else addEventListener('load', SceneRuntime.finish, { once: true });
}
