/* Sinalização vertical das vias (World Builder): placas em poste ao longo da via-spline. Dados em def.p.placas = [{ t: tipo, s: metros desde o início, lado: 'd'|'e' }].
   Desenho 100% procedural (canvas -> textura), sem assets. Só visual (sem colisão). Chamado por mapBuildViaVisual (placements.js). */
'use strict';
const SINAIS_TIPOS = {
  pare: 'Pare', preferencial: 'Dê a preferência', vel30: 'Limite 30 km/h', vel40: 'Limite 40 km/h', vel60: 'Limite 60 km/h', vel80: 'Limite 80 km/h',
  pedestre: 'Travessia de pedestres', curva: 'Curva perigosa', proibido: 'Proibido estacionar', mao: 'Mão única'
};
const SINAIS_MAX = 60;
const _sinaisCache = { tex: new Map(), geo: new Map(), poste: null, back: null };
function sinalPoligono(g, n, r, rot) { g.beginPath(); for (let i = 0; i < n; i++) { const a = rot + i / n * Math.PI * 2; i ? g.lineTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r) : g.moveTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r); } g.closePath(); }
function sinalTextura(tipo) {
  if (_sinaisCache.tex.has(tipo)) return _sinaisCache.tex.get(tipo);
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.textAlign = 'center'; g.textBaseline = 'middle';
  const txt = (s, y, px, cor) => { g.fillStyle = cor; g.font = '900 ' + px + 'px Arial, sans-serif'; g.fillText(s, 256, y); };
  if (tipo === 'pare') { sinalPoligono(g, 8, 250, Math.PI / 8); g.fillStyle = '#fff'; g.fill(); sinalPoligono(g, 8, 232, Math.PI / 8); g.fillStyle = '#c4161c'; g.fill(); txt('PARE', 262, 150, '#fff'); }
  else if (tipo === 'preferencial') { g.beginPath(); g.moveTo(30, 90); g.lineTo(482, 90); g.lineTo(256, 480); g.closePath(); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.moveTo(80, 120); g.lineTo(432, 120); g.lineTo(256, 424); g.closePath(); g.strokeStyle = '#c4161c'; g.lineWidth = 34; g.lineJoin = 'round'; g.stroke(); }
  else if (/^vel/.test(tipo)) { g.beginPath(); g.arc(256, 256, 250, 0, 7); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.arc(256, 256, 214, 0, 7); g.lineWidth = 46; g.strokeStyle = '#c4161c'; g.stroke(); txt(tipo.slice(3), 262, 190, '#111'); }
  else if (tipo === 'pedestre' || tipo === 'curva') { g.beginPath(); g.moveTo(256, 20); g.lineTo(492, 256); g.lineTo(256, 492); g.lineTo(20, 256); g.closePath(); g.fillStyle = '#f2c200'; g.fill(); g.lineWidth = 14; g.strokeStyle = '#111'; g.stroke();
    g.strokeStyle = '#111'; g.fillStyle = '#111'; g.lineWidth = 30; g.lineCap = 'round';
    if (tipo === 'pedestre') { g.beginPath(); g.arc(256, 170, 28, 0, 7); g.fill(); g.beginPath(); g.moveTo(256, 205); g.lineTo(256, 300); g.lineTo(222, 380); g.moveTo(256, 300); g.lineTo(296, 380); g.moveTo(256, 225); g.lineTo(205, 280); g.moveTo(256, 225); g.lineTo(305, 270); g.stroke(); }
    else { g.beginPath(); g.moveTo(215, 400); g.bezierCurveTo(215, 300, 310, 300, 300, 150); g.stroke(); g.beginPath(); g.moveTo(255, 125); g.lineTo(325, 160); g.lineTo(285, 220); g.closePath(); g.fill(); } }
  else if (tipo === 'proibido') { g.beginPath(); g.arc(256, 256, 250, 0, 7); g.fillStyle = '#fff'; g.fill(); g.beginPath(); g.arc(256, 256, 214, 0, 7); g.fillStyle = '#1a55c8'; g.fill(); g.beginPath(); g.arc(256, 256, 214, 0, 7); g.lineWidth = 36; g.strokeStyle = '#c4161c'; g.stroke(); g.beginPath(); g.moveTo(110, 402); g.lineTo(402, 110); g.stroke(); txt('E', 270, 230, '#fff'); }
  else { g.fillStyle = '#fff'; g.fillRect(10, 90, 492, 332); g.fillStyle = '#1a55c8'; g.fillRect(30, 110, 452, 292); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(120, 230); g.lineTo(300, 230); g.lineTo(300, 175); g.lineTo(400, 256); g.lineTo(300, 337); g.lineTo(300, 282); g.lineTo(120, 282); g.closePath(); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; if (THREE.sRGBEncoding) t.encoding = THREE.sRGBEncoding; _sinaisCache.tex.set(tipo, t); return t;
}
function sinalForma(tipo) {   // geometria da placa (1 m de largura); pare = octógono, preferencial = triângulo invertido, restante = quadrado de lados cortados pelo desenho
  if (_sinaisCache.geo.has(tipo)) return _sinaisCache.geo.get(tipo);
  const g = tipo === 'pare' ? new THREE.CircleGeometry(.5, 8).rotateZ(Math.PI / 8) : new THREE.PlaneGeometry(.9, .9);
  _sinaisCache.geo.set(tipo, g); return g;
}
function mapViaSinais(root, def) {
  const placas = def && def.p && Array.isArray(def.p.placas) ? def.p.placas.slice(0, SINAIS_MAX) : [], pf = typeof ROAD_BEDS !== 'undefined' ? ROAD_BEDS.get(def.id) : null;
  if (!placas.length || !pf || !pf.amostras || !pf.amostras.length) return null;
  const am = pf.amostras, n = am.length, grupo = new THREE.Group(); grupo.name = 'sinais';
  _sinaisCache.poste = _sinaisCache.poste || new THREE.CylinderGeometry(.045, .05, 2.6, 8).translate(0, 1.3, 0);
  _sinaisCache.pm = _sinaisCache.pm || new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: .55, metalness: .6 });
  for (const p of placas) {
    if (!SINAIS_TIPOS[p.t] || !Number.isFinite(p.s)) continue;
    let a = 0, b = n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (am[m].roadS < p.s) a = m; else b = m; }
    const t = Math.min(1, Math.max(0, (p.s - am[a].roadS) / Math.max(1e-6, am[b].roadS - am[a].roadS))), L = (u, v) => u + (v - u) * t;
    let nx = L(am[a].roadNormal[0], am[b].roadNormal[0]), nz = L(am[a].roadNormal[1], am[b].roadNormal[1]); const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    const lado = p.lado === 'e' ? -1 : 1, off = (pf.largura || 8) / 2 + (pf.calcada > 0 ? pf.calcada * 0.55 : 1.0), x = L(am[a].x, am[b].x) + nx * off * lado, z = L(am[a].z, am[b].z) + nz * off * lado;
    const y = L(am[a].y, am[b].y) + (pf.calcada > 0 ? .15 : 0), poste = new THREE.Mesh(_sinaisCache.poste, _sinaisCache.pm);
    const placa = new THREE.Mesh(sinalForma(p.t), new THREE.MeshStandardMaterial({ map: sinalTextura(p.t), roughness: .5, metalness: .1, side: THREE.DoubleSide, transparent: true, alphaTest: .35 }));
    const ang = Math.atan2(-nx * lado, -nz * lado);   // a face da placa olha para o eixo da via
    const g = new THREE.Group(); g.position.set(x, y, z); poste.castShadow = true; placa.position.set(0, 2.3, .06); g.add(poste, placa); g.rotation.y = ang; g.userData.placa = p; grupo.add(g);
  }
  root.add(grupo); root.userData.sinais = grupo; return grupo;
}
