/* NEON ENGINE — Character Studio: visor 3D do laboratório. Só desenha o que o CharLab mede (snapshot): poses base/final, colliders, contatos, CoM, base de apoio,
   vetores de força, juntas e limites, erros de pose, alvos de IK e dono do root. Nada é calculado aqui além da geometria de exibição. */
'use strict';

const CS_LAYERS = [
  { key: 'base', label: 'Pose base (animação)', color: 0x6fa8ff, on: true },
  { key: 'final', label: 'Pose final (saída do rig)', color: 0x5ee08a, on: true },
  { key: 'colliders', label: 'Colliders (corpos do PhysRig)', color: 0xffb94c, on: true },
  { key: 'joints', label: 'Juntas, eixos e limites', color: 0xc78bff, on: true },
  { key: 'contacts', label: 'Contatos e normais', color: 0xff6b6b, on: true },
  { key: 'com', label: 'CoM e velocidade', color: 0xffe14a, on: true },
  { key: 'support', label: 'Base de apoio e capture point', color: 0x4fe3ff, on: true },
  { key: 'forces', label: 'Vetores de força', color: 0xff9f43, on: true },
  { key: 'errors', label: 'Erros de pose (base → final)', color: 0xff5577, on: true },
  { key: 'targets', label: 'Alvos de contato / IK', color: 0xffa94d, on: true },
  { key: 'owner', label: 'Dono do root', color: 0x70dff2, on: true }
];
const CS_OWNER_COLOR = { balance: 0x4fe3ff, ragdoll: 0xffa94d, locomotion: 0x72e6a4, interaction: 0xc78bff, dead: 0x8a96a0 };
const CS_STAGES = { all: 'Todos os estágios', base: 'Só a pose base', final: 'Só a pose final', physics: 'Só a física (colliders)' };

function createCharViewport(hooks) {
  const canvas = el('canvas', { 'aria-label': 'Prévia 3D do Character Studio', 'data-role': 'cs-canvas' });
  const element = el('div', { class: 'vi-viewport cs-viewport' }, canvas);
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true });
  gl.outputEncoding = renderer.outputEncoding; gl.setClearColor(0x131b24);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 1, 0.05, 200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6c7787, 1), new THREE.GridHelper(8, 32, 0x8192a8, 0x34465a), new THREE.AxesHelper(0.6));
  const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
  let disposed = false;

  /* piscina de segmentos: um LineSegments por camada, preenchido a cada quadro */
  function pool(max) {
    const pos = new Float32Array(max * 6), col = new Float32Array(max * 6), geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setDrawRange(0, 0);
    const mesh = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95 }));
    mesh.frustumCulled = false; mesh.renderOrder = 5; scene.add(mesh);
    const P = { n: 0, mesh, max, reset() { P.n = 0; }, seg(a, b, c) { if (P.n >= max) return; const i = P.n++ * 6, k = c || [1, 1, 1]; pos[i] = a[0]; pos[i + 1] = a[1]; pos[i + 2] = a[2]; pos[i + 3] = b[0]; pos[i + 4] = b[1]; pos[i + 5] = b[2]; col[i] = col[i + 3] = k[0]; col[i + 1] = col[i + 4] = k[1]; col[i + 2] = col[i + 5] = k[2]; },
      commit() { geo.setDrawRange(0, P.n * 2); geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true; } };
    return P;
  }
  const lines = pool(6000);
  const ball = (r, c) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), new THREE.MeshBasicMaterial({ color: c, depthTest: false })); m.renderOrder = 8; m.visible = false; scene.add(m); return m; };
  const comBall = ball(0.04, 0xffe14a), xiBall = ball(0.03, 0xff4fd8), groundBall = ball(0.025, 0xffe14a), targets = [ball(0.035, 0xffa94d), ball(0.035, 0xffa94d), ball(0.035, 0xffa94d), ball(0.035, 0xffa94d), ball(0.035, 0xffa94d), ball(0.035, 0xffa94d)];
  let bodies = [];

  const qrot = (q, v) => { const x = q[0], y = q[1], z = q[2], w = q[3], tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]); return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]; };
  const add = (a, b, k) => [a[0] + b[0] * (k === undefined ? 1 : k), a[1] + b[1] * (k === undefined ? 1 : k), a[2] + b[2] * (k === undefined ? 1 : k)];
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const rotAxis = (v, ax, ang) => { const c = Math.cos(ang), s = Math.sin(ang), d = ax[0] * v[0] + ax[1] * v[1] + ax[2] * v[2], x = cross(ax, v); return [v[0] * c + x[0] * s + ax[0] * d * (1 - c), v[1] * c + x[1] * s + ax[1] * d * (1 - c), v[2] * c + x[2] * s + ax[2] * d * (1 - c)]; };
  const perp = a => norm(cross(a, Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  function ring(P, c, ax, r, col, n) { const u = perp(ax), v = cross(ax, u); n = n || 12; let prev = null; for (let i = 0; i <= n; i++) { const a = i / n * Math.PI * 2, p = [c[0] + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * r, c[1] + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * r, c[2] + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * r]; if (prev) P.seg(prev, p, col); prev = p; } }
  function arrow(P, a, vec, col) { const b = add(a, vec), l = Math.hypot(vec[0], vec[1], vec[2]); P.seg(a, b, col); if (l < 1e-4) return; const d = [vec[0] / l, vec[1] / l, vec[2] / l], s = perp(d), h = Math.min(0.06, l * 0.3); P.seg(b, add(add(b, d, -h), s, h * 0.45), col); P.seg(b, add(add(b, d, -h), s, -h * 0.45), col); }
  function capsule(P, b, col) {
    const ax = qrot(b.q, b.segL), h = b.L / 2, s = add(b.p, ax, -h), e = add(b.p, ax, h); P.seg(s, e, col); ring(P, s, ax, b.r, col); ring(P, e, ax, b.r, col);
    const u = perp(ax), v = cross(ax, u); for (const d of [u, v, [-u[0], -u[1], -u[2]], [-v[0], -v[1], -v[2]]]) P.seg(add(s, d, b.r), add(e, d, b.r), col);
  }
  function box(P, b, col) {
    const S = qrot(b.q, b.dims.eS), U = qrot(b.q, b.dims.eU), F = qrot(b.q, b.dims.eF), { hw, hh, hd } = b.dims, c = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) c.push(add(add(add(b.p, S, sx * hw), U, sy * hh), F, sz * hd));
    for (const [i, j] of [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]) P.seg(c[i], c[j], col);
  }
  const usageColor = u => u < 0.6 ? hex(0x72e6a4) : u < 0.9 ? hex(0xffd166) : hex(0xff5c6c);

  /* ---------- câmera ---------- */
  let target = new THREE.Vector3(0, 0.9, 0), dist = 3.4, theta = 0.65, phi = 1.3, follow = false;
  const VIEWS = { Perspectiva: [0.65, 1.3], Frente: [0, 1.5], Lado: [Math.PI / 2, 1.5], Topo: [0, 0.05] };
  function place() {
    const w = element.clientWidth, h = element.clientHeight; if (!w || !h) return false;
    camera.aspect = w / h; camera.updateProjectionMatrix();
    camera.position.copy(target).add(new THREE.Vector3().setFromSphericalCoords(dist, phi, theta)); camera.lookAt(target); gl.setSize(w, h, false); return true;
  }
  let last = null, layers = {}, stage = 'all', live = null;
  function draw() {
    if (disposed || !place()) return;
    const s = last; for (const t of targets) t.visible = false; lines.reset(); bodies = s ? s.bodies : [];
    if (s) {
      if (follow) target.lerp(new THREE.Vector3(s.com.p[0], 0.9, s.com.p[2]), 0.15);
      const showBase = layers.base && (stage === 'all' || stage === 'base'), showFinal = layers.final && (stage === 'all' || stage === 'final'), showPhys = layers.colliders && (stage === 'all' || stage === 'physics');
      const skel = (pose, col) => { for (const [a, b] of CharLab.SKEL_LINES) if (pose[a] && pose[b]) lines.seg(pose[a].p, pose[b].p, col); };
      if (showBase) skel(s.base, hex(0x6fa8ff));
      if (showFinal) skel(s.final, hex(0x5ee08a));
      if (showPhys) for (const b of s.bodies) { const c = b.name === last.selected ? hex(0xffffff) : b.kin ? hex(0x9b8f6a) : hex(0xffb94c); if (b.shape === 'box') box(lines, b, c); else capsule(lines, b, c); }
      if (layers.errors) for (const n in s.errors) { const e = s.errors[n]; if (e.pos > 0.003 && s.base[n] && s.final[n]) lines.seg(s.base[n].p, s.final[n].p, hex(0xff5577)); }
      if (layers.joints) for (const j of s.joints) {
        const c = usageColor(j.usage), a = j.anchor, r = 0.022; lines.seg(add(a, [r, 0, 0], 1), add(a, [-r, 0, 0], 1), c); lines.seg(add(a, [0, r, 0], 1), add(a, [0, -r, 0], 1), c); lines.seg(add(a, [0, 0, r], 1), add(a, [0, 0, -r], 1), c);
        lines.seg(a, add(a, j.axis, 0.07), hex(0x4aa8ff)); lines.seg(a, add(a, j.axis2, 0.05), hex(0xc78bff));
        if (j.hinge) {                                       // arco dos limites da dobradiça: de lo a hi em torno do eixo, a partir do segmento do pai (esticado = 0)
          const rj = s.bodies.find(b => b.name === j.a), dA = qrot(rj.q, rj.segL), ax = norm(j.axis), sign = 1;      // flexão positiva = rotação positiva em torno do eixo da dobradiça (jointAngles do PhysRig)
          const R = 0.09; let prev = null; for (let i = 0; i <= 14; i++) { const ang = j.lim.lo + (j.lim.hi - j.lim.lo) * i / 14, d = rotAxis(dA, ax, sign * ang), p = add(a, d, R); if (prev) lines.seg(prev, p, hex(0x7a6aa8)); prev = p; }
          lines.seg(a, add(a, rotAxis(dA, ax, sign * (j.angle.flex || 0)), R * 1.15), c);
        }
      }
      if (layers.contacts) for (const k of s.contacts) { const p = k.point, c = hex(0xff6b6b); lines.seg(add(p, [0.03, 0, 0]), add(p, [-0.03, 0, 0]), c); lines.seg(add(p, [0, 0, 0.03]), add(p, [0, 0, -0.03]), c); arrow(lines, p, k.normal.map(x => x * Math.min(0.5, 0.05 + k.force / 1500)), hex(0xff8a8a)); }
      if (layers.support) {
        const poly = (pts, col) => { for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; lines.seg([a[0], 0.012, a[1]], [b[0], 0.012, b[1]], col); } };
        poly(s.full, hex(0x2c8aa0)); poly(s.support, hex(0x4fe3ff));
        for (const f of s.feet) if (f.planted) lines.seg([f.p[0], 0.012, f.p[2]], [f.p[0], 0.05, f.p[2]], hex(0x72e6a4));
        if (s.xi) { xiBall.visible = true; xiBall.position.set(s.xi[0], 0.02, s.xi[1]); xiBall.material.color.set(s.margin >= 0 ? 0xff4fd8 : 0xff3355); } else xiBall.visible = false;
      } else xiBall.visible = false;
      if (layers.com) {
        comBall.visible = groundBall.visible = true; comBall.position.set(...s.com.p); groundBall.position.set(s.com.p[0], 0.015, s.com.p[2]); lines.seg(s.com.p, [s.com.p[0], 0.015, s.com.p[2]], hex(0xffe14a));
        arrow(lines, s.com.p, s.com.v.map(v => v * 0.4), hex(0xffe14a));
      } else comBall.visible = groundBall.visible = false;
      if (layers.forces) for (const f of s.forces) arrow(lines, f.at, f.vec.map(x => x * 0.3 * Math.max(0.15, 1 - f.age / 1.2)), hex(0xff9f43));
      if (layers.targets) {
        let i = 0; for (const h of s.hands) if (i < targets.length) { const t = targets[i++]; t.visible = true; t.position.set(...h.target); }
        for (const k of Object.keys(live || {})) { const t = live[k]; if (!t || !t.world || i >= targets.length) continue; const tb = targets[i++]; tb.visible = true; tb.position.set(...t.world); tb.material.color.set(0xffd166); }
        for (const k of Object.keys(live || {})) { const t = live[k]; if (t && t.solve) { const sv = t.solve, cw = t.characterWorld || { pos: [0, 0, 0], yaw: 0 }, w = p => { const c = Math.cos(cw.yaw || 0), si = Math.sin(cw.yaw || 0); return [p[0] * c + p[2] * si + cw.pos[0], p[1] + cw.pos[1], -p[0] * si + p[2] * c + cw.pos[2]]; }; lines.seg(w(sv.root), w(sv.mid), hex(0xffd166)); lines.seg(w(sv.mid), w(sv.tip), hex(0xffd166)); ring(lines, w(sv.root), [0, 1, 0], sv.range[1], hex(0x5a4a22), 24); } }
      }
      if (layers.owner) { const p = s.root.pelvis, c = last.violation ? hex(0xff3355) : hex(CS_OWNER_COLOR[s.owner] || 0xffffff); ring(lines, [p[0], 0.02, p[2]], [0, 1, 0], 0.45, c, 28); }
    }
    lines.commit(); gl.render(scene, camera);
  }
  const obs = new ResizeObserver(draw); obs.observe(element);

  /* ---------- órbita, zoom e seleção de corpo ---------- */
  let orbit = null, dragged = false;
  canvas.addEventListener('pointerdown', e => { if (e.button !== 0) return; dragged = false; orbit = { id: e.pointerId, x: e.clientX, y: e.clientY, theta, phi }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (!orbit || e.pointerId !== orbit.id) return; const dx = e.clientX - orbit.x, dy = e.clientY - orbit.y; if (!dragged && Math.hypot(dx, dy) < 4) return; dragged = true;
    theta = orbit.theta - dx * 0.006; phi = Math.min(Math.PI - 0.05, Math.max(0.05, orbit.phi - dy * 0.006)); draw();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(ev, () => { orbit = null; });
  canvas.addEventListener('wheel', e => { e.preventDefault(); dist = Math.min(14, Math.max(0.8, dist * (e.deltaY > 0 ? 1.1 : 0.9))); draw(); }, { passive: false });
  canvas.addEventListener('click', e => {
    if (dragged) return; const r = canvas.getBoundingClientRect(), ndc = new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height * 2 - 1)), ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
    let best = null, bd = Infinity; const q = new THREE.Vector3();
    for (const b of bodies) { const ax = qrot(b.q, b.shape === 'box' ? b.dims.eU : b.segL), h = b.shape === 'box' ? b.dims.hh : b.L / 2, s = new THREE.Vector3(...add(b.p, ax, -h)), t = new THREE.Vector3(...add(b.p, ax, h)), d = Math.sqrt(ray.ray.distanceSqToSegment(s, t, undefined, q)), rad = b.shape === 'box' ? b.dims.hw * 0.8 : b.r + 0.04; if (d < rad && d < bd) { bd = d; best = b.name; } }
    hooks.onPick(best);
  });

  return {
    element, canvas, draw,
    update(snap, opt) { last = snap; if (snap) snap.selected = opt.selected; layers = opt.layers; stage = opt.stage || 'all'; live = opt.live || null; if (snap && opt.violation !== undefined) snap.violation = opt.violation; draw(); },
    setView(name) { const v = VIEWS[name]; if (!v) return; [theta, phi] = v; draw(); },
    setFollow(on) { follow = on; if (!on) target.set(0, 0.9, 0); draw(); },
    cameraDir() { const f = new THREE.Vector3(); camera.getWorldDirection(f); f.y = 0; return f.lengthSq() < 1e-6 ? [0, 0, 1] : f.normalize().toArray(); },
    shot() { draw(); return canvas.toDataURL('image/png'); },
    dispose() { disposed = true; obs.disconnect(); gl.dispose(); scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose?.(); }); }
  };
}
