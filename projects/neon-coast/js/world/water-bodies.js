/* NEON COAST — Water Body System (corpos d'água da ilha).
   Malha local, recorte de margem, exclusão, splines, nível independente, LOD e descarte de tiles.
   Óptica: transmissão da cena, absorção (Beer-Lambert), cáustica, refração, Fresnel, turbidez e glitter.
   A cena é desenhada sem a água; um blit copia cor+profundidade e só a malha da água entra de novo.
   Não altera o shader/material do solo. ?nowaterbodies=1 desliga.
   Próxima leva: nível em declive, espuma de fluxo, reflexo da cena (espelho), sombra projetada na água. */
'use strict';
var WaterBodies = { lakes: [], rivers: [], ready: false, mount() { return this; }, estado() { return { ready: false, lakes: [], rivers: [], connectivity: [], triangles: 0, tiles: 0, tilesVisible: 0, levels: [] }; }, malhas() { return []; } };
try { WaterBodies = (() => {
  const OFF = typeof location !== 'undefined' && /[?&]nowaterbodies=1(?:&|$)/.test(location.search);
  const vazio = () => ({ lakes: [], rivers: [], ready: false, bodies: [], connectivity: [], stats: { bodies: 0 } });
  if (OFF || typeof THREE === 'undefined' || typeof scene === 'undefined' || typeof Hq !== 'function') return vazio();

  const baseHG = new Map();
  const root = new THREE.Group();
  root.name = 'water-bodies';
  scene.add(root);

  const state = { bodies: [], tiles: [], connectivity: [], components: {}, band: {}, ready: false };
  const optica = { modo: '', erro: '', grab: null, copyScene: null, copyMat: null, copyCam: null };
  const _fr = new THREE.Frustum();
  const _pm = new THREE.Matrix4();
  const TILE = 32;
  const CULL = 1050;

  const vert = `
    #include <common>
    attribute float aDepth;
    attribute vec2 aFlow;
    attribute vec3 aTint;
    uniform float uWbTime;
    varying float vDepth;
    varying vec2 vFlow;
    varying vec3 vTint;
    varying vec3 vWorld;
    void main() {
      vDepth = aDepth;
      vFlow = aFlow;
      vTint = aTint;
      vec3 p = position;
      float amp = mix(0.012, 0.05, clamp(aDepth / 1.35, 0.0, 1.0));
      float spd = length(aFlow);
      vec2 dir = spd > 0.05 ? aFlow : vec2(0.72, 0.28);
      vec2 side = vec2(-dir.y, dir.x);
      float along = dot(p.xz, dir);
      float crossw = dot(p.xz, side);
      p.y += sin(along * 0.62 + uWbTime * (0.85 + spd * 1.8)) * amp;
      p.y += sin(crossw * 0.91 - uWbTime * 0.62 + along * 0.17) * amp * 0.48;
      vec4 world = modelMatrix * vec4(p, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `;
  const frag = `
    #include <common>
    varying float vDepth;
    varying vec2 vFlow;
    varying vec3 vTint;
    varying vec3 vWorld;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uFogColor;
    uniform vec3 uCameraPos;
    uniform float uWbTime;
    uniform sampler2D uScene;
    uniform sampler2D uDepth;
    uniform vec2 uResolution;
    uniform float uNear;
    uniform float uFar;
    uniform float uGrab;
    uniform float uDepthOk;
    uniform float uLinear;
    uniform float uDebug;
    float wbViewZ(float z) {
      return (uNear * uFar) / ((uFar - uNear) * z - uFar);
    }
    vec3 wbLin(vec3 c) {
      return uLinear > 0.5 ? pow(max(c, vec3(0.0)), vec3(2.2)) : c;
    }
    float wbCaustic(vec2 p) {
      vec2 q = p;
      q.x += sin(q.y * 2.7 + uWbTime * 0.55) * 0.32;
      q.y += cos(q.x * 2.2 - uWbTime * 0.42) * 0.32;
      float v = sin(q.x * 5.1) * sin(q.y * 4.7);
      return pow(1.0 - abs(v), 7.0);
    }
    void main() {
      vec3 nGeo = cross(dFdx(vWorld), dFdy(vWorld));
      float nLen = length(nGeo);
      vec3 n = nLen > 1e-5 ? nGeo / nLen : vec3(0.0, 1.0, 0.0);
      if (n.y < 0.0) n = -n;
      float hx = sin(vWorld.x * 5.6 + uWbTime * 1.7) * cos(vWorld.z * 4.3 - uWbTime * 0.85);
      float hz = cos(vWorld.x * 4.2 - uWbTime * 1.25) * sin(vWorld.z * 5.7 + uWbTime * 0.55);
      n = normalize(n + vec3(hx, 0.0, hz) * 0.38);
      if (vDepth < 0.012) discard;
      vec3 viewDir = normalize(uCameraPos - vWorld);
      float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
      float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
      vec3 L = normalize(uSunDir);
      float sunUp = smoothstep(0.0, 0.16, L.y);
      float river = clamp(length(vFlow) * 3.0, 0.0, 1.0);
      float geoThick = max(vDepth, 0.02) / max(ndv, 0.32);
      float thick = geoThick;
      vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
      vec3 viewN = normalize(mat3(viewMatrix) * n);
      vec2 offset = clamp(viewN.xy * 0.018 * clamp(thick, 0.0, 1.3) * (0.3 + 0.7 * (1.0 - F)), vec2(-0.02), vec2(0.02));
      vec3 shallowCol = vTint * vec3(1.35, 1.55, 1.22);
      vec3 deepCol = vTint * vec3(0.16, 0.30, 0.36);
      vec3 bottom = mix(shallowCol, deepCol, smoothstep(0.15, 2.5, vDepth));
      if (uGrab > 0.5) {
        vec2 uvr = clamp(uv + offset, vec2(0.002), vec2(0.998));
        if (uDepthOk > 0.5) {
          float sz = texture2D(uDepth, uvr).r;
          if (sz > 0.998) { uvr = clamp(uv, vec2(0.002), vec2(0.998)); sz = texture2D(uDepth, uvr).r; }
          if (sz > 0.0015 && sz < 0.998) {
            float sceneView = wbViewZ(sz);
            float waterView = wbViewZ(gl_FragCoord.z);
            float optical = max(waterView - sceneView, 0.0);
            if (optical > 0.05) thick = min(optical, geoThick * 1.35 + 0.3);
          }
        }
        bottom = texture2D(uScene, uvr).rgb;
      }
      thick = clamp(thick, 0.0, 8.0);
      vec3 sigmaA = mix(vec3(0.85, 0.26, 0.11), vec3(1.2, 0.62, 0.32), river);
      vec3 T = exp(-sigmaA * thick);
      float scatK = mix(0.08, 0.28, river);
      float scatAmt = 1.0 - exp(-scatK * thick);
      vec3 deepAbs = wbLin(mix(vec3(0.10, 0.40, 0.62), vec3(0.42, 0.34, 0.16), river));
      vec3 scatCol = wbLin(mix(vec3(0.22, 0.58, 0.55), vec3(0.58, 0.44, 0.24), river));
      float phase = 0.55 + 0.45 * max(dot(viewDir, L), 0.0);
      float cover = clamp(1.0 - (T.r * 0.2 + T.g * 0.55 + T.b * 0.25), 0.0, 1.0);
      vec3 col = mix(bottom * T, deepAbs, smoothstep(0.22, 0.78, cover));
      col += scatCol * scatAmt * 0.28 * phase * (0.35 + 0.65 * sunUp);
      vec3 film = wbLin(mix(vec3(0.18, 0.50, 0.72), vec3(0.48, 0.40, 0.20), river));
      col = mix(col, col * vec3(0.55, 0.78, 0.92) + film * 0.7, 0.72 * (1.0 - F));
      vec2 cp = vWorld.xz * 0.28 + offset * 10.0;
      float cau = clamp(wbCaustic(cp) * 0.65 + wbCaustic(cp * 1.7 + 3.0) * 0.55, 0.0, 1.0);
      float cauMask = sunUp * (1.0 - F) * exp(-thick * 0.1);
      col *= mix(1.0, mix(0.32, 2.7, cau), cauMask);
      float mote = fract(sin(dot(floor(vWorld.xz * 5.5 + vec2(uWbTime * 0.15, -uWbTime * 0.22)), vec2(127.1, 311.7))) * 43758.5453);
      mote = smoothstep(0.88, 0.99, mote);
      col += scatCol * mote * (0.08 + 0.42 * river) * (1.0 - exp(-thick * 0.9)) * (1.0 - F);
      float shore = 1.0 - smoothstep(0.03, 0.55, vDepth);
      float rip = 0.55 + 0.45 * sin(vWorld.x * 1.7 + vWorld.z * 1.25 + uWbTime * 1.35);
      col = mix(col, wbLin(vec3(0.86, 0.92, 0.88)), shore * rip * 0.72 * (uGrab > 0.5 ? (1.0 - smoothstep(0.15, 0.7, thick)) : 1.0));
      vec3 sky = wbLin(uFogColor * vec3(0.72, 0.84, 1.02) + vec3(0.12, 0.18, 0.28));
      float ndh = max(dot(reflect(-L, n), viewDir), 0.0);
      float spec = pow(ndh, 32.0);
      float cell = fract(sin(dot(floor(vWorld.xz * 7.0 + uWbTime * vec2(0.35, -0.2)), vec2(12.9898, 78.233))) * 43758.5453);
      float glint = smoothstep(0.72, 0.96, cell) * pow(ndh, 48.0);
      float glitter = (spec * 0.9 + glint * 2.4) * sunUp;
      vec3 sunC = wbLin(clamp(uSunColor, vec3(0.0), vec3(1.25)));
      vec3 outc = mix(col, sky * (0.42 + 0.58 * F), F);
      outc += sunC * glitter * (uLinear > 0.5 ? 3.4 : 1.35);
      float dist = length(uCameraPos - vWorld);
      float fogF = clamp((dist - 50.0) / 640.0, 0.0, 1.0);
      outc = mix(outc, wbLin(uFogColor), fogF * (uGrab > 0.5 ? 0.42 : 1.0));
      float alpha = uGrab > 0.5 ? 1.0 : mix(0.42, 0.9, smoothstep(0.05, 1.2, vDepth));
      if (uDebug > 0.5) { gl_FragColor = vec4(0.05, 0.42, 0.92, 1.0); return; }
      gl_FragColor = vec4(outc, alpha);
    }
  `;
  const dummyPx = new Uint8Array([8, 24, 28, 255]);
  const dummyScene = new THREE.DataTexture(dummyPx, 1, 1, THREE.RGBAFormat);
  dummyScene.needsUpdate = true;
  const dummyDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  dummyDepth.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    name: 'water-body-optica',
    uniforms: {
      uWbTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.35, 0.85, 0.25) },
      uSunColor: { value: new THREE.Color(1, 0.96, 0.88) },
      uFogColor: { value: new THREE.Color(0.55, 0.72, 0.82) },
      uCameraPos: { value: new THREE.Vector3() },
      uScene: { value: dummyScene },
      uDepth: { value: dummyDepth },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uNear: { value: 0.5 },
      uFar: { value: 7000 },
      uGrab: { value: 0 },
      uDepthOk: { value: 0 },
      uLinear: { value: 0 },
      uDebug: { value: 0 }
    },
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
    lights: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8
  });

  function tintDe(body) {
    if (Array.isArray(body.tint) && body.tint.length >= 3) return body.tint;
    return body.kind === 'river' ? [0.07, 0.38, 0.34] : [0.09, 0.40, 0.50];
  }
  function excluido(x, z, body) {
    const lista = body.exclusions || [];
    for (let i = 0; i < lista.length; i++) {
      const ex = lista[i];
      if (!ex) continue;
      if (ex.shape === 'box' && ex.min && ex.max) {
        if (x >= ex.min[0] && x <= ex.max[0] && z >= ex.min[1] && z <= ex.max[1]) return true;
      } else {
        const rx = ex.rx || 4, rz = ex.rz || rx;
        const cx = ex.x != null ? ex.x : (ex.center ? ex.center[0] : 0);
        const cz = ex.z != null ? ex.z : (ex.center ? ex.center[1] : 0);
        const u = (x - cx) / rx, v = (z - cz) / rz;
        if (u * u + v * v <= 1) return true;
      }
    }
    if (body.avoidRoads !== false) {
      try { if (typeof roadSurfaceAt === 'function' && roadSurfaceAt(x, z)) return true; } catch (e) { /* via ainda não montada */ }
    }
    return false;
  }
  function distSpline(x, z, pts) {
    let best = 1e9, fx = 1, fz = 0;
    if (!pts || pts.length < 2) return { d: best, flow: [fx, fz] };
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
      if (d < best) {
        best = d;
        const len = Math.hypot(dx, dz) || 1;
        fx = dx / len; fz = dz / len;
      }
    }
    return { d: best, flow: [fx, fz] };
  }
  function noPoligono(x, z, pts) {
    let n = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const yi = pts[i][1], yj = pts[j][1];
      if ((yi > z) === (yj > z)) continue;
      const xInt = (pts[j][0] - pts[i][0]) * (z - yi) / ((yj - yi) || 1e-6) + pts[i][0];
      if (x < xInt) n++;
    }
    return (n & 1) === 1;
  }
  function dentro(x, z, body) {
    if (body.shape === 'ellipse' || (body.center && body.kind !== 'river' && !(body.spline && body.spline.length > 2 && body.shape === 'spline'))) {
      const c = body.center || [0, 0], rx = body.rx || 20, rz = body.rz || rx;
      const u = (x - c[0]) / rx, v = (z - c[1]) / rz;
      return u * u + v * v <= 1;
    }
    const pts = body.spline || [];
    if (pts.length < 2) return false;
    if (body.kind === 'lake' || body.closed) return noPoligono(x, z, pts);
    return distSpline(x, z, pts).d <= (body.halfW || 6) + 0.05;
  }
  function fluxo(x, z, body) {
    if (body.kind === 'river' && body.spline && body.spline.length > 1) return distSpline(x, z, body.spline).flow;
    if (body.center) {
      const dx = x - body.center[0], dz = z - body.center[1], l = Math.hypot(dx, dz) || 1;
      return [-dz / l * 0.28, dx / l * 0.28];
    }
    return [0, 0];
  }
  function peso(x, z, body) {
    if (body.shape === 'ellipse' || (body.center && body.kind !== 'river')) {
      const c = body.center, rx = body.rx || 20, rz = body.rz || rx;
      const e = Math.hypot((x - c[0]) / rx, (z - c[1]) / rz);
      if (e >= 1) return 0;
      return e < 0.7 ? 1 : (1 - e) / 0.3;
    }
    const d = distSpline(x, z, body.spline || []).d;
    const half = body.halfW || 6, e = d / half;
    if (e >= 1) return 0;
    return e < 0.62 ? 1 : (1 - e) / 0.38;
  }
  function limites(body, margem) {
    const m = margem || 0;
    if (body.center && body.kind !== 'river') {
      const rx = (body.rx || 20) + m, rz = (body.rz || body.rx || 20) + m;
      return { x0: body.center[0] - rx, x1: body.center[0] + rx, z0: body.center[1] - rz, z1: body.center[1] + rz };
    }
    const pts = body.spline || [];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    const h = (body.halfW || 8) + m;
    for (let i = 0; i < pts.length; i++) {
      x0 = Math.min(x0, pts[i][0] - h); x1 = Math.max(x1, pts[i][0] + h);
      z0 = Math.min(z0, pts[i][1] - h); z1 = Math.max(z1, pts[i][1] + h);
    }
    if (!(x1 > x0)) { x0 = x1 = 0; z0 = z1 = 0; }
    return { x0, x1, z0, z1 };
  }
  function ancora(body) {
    if (body.center && body.kind !== 'river') return [body.center[0], body.center[1]];
    const pts = body.spline || [[0, 0]];
    const i = Math.min(pts.length - 1, Math.floor(pts.length / 2));
    return [pts[i][0], pts[i][1]];
  }
  function resolverNivel(body) {
    if (typeof body.level === 'number' && isFinite(body.level)) return body.level;
    const off = typeof body.levelOffset === 'number' ? body.levelOffset : (body.kind === 'river' ? -0.35 : -0.8);
    let x, z;
    if (body.kind === 'river' && body.spline && body.spline.length) {
      const p = body.spline[body.spline.length - 1];
      x = p[0]; z = p[1];
    } else {
      const a = ancora(body); x = a[0]; z = a[1];
    }
    const y = Hq(x, z) + off;
    body.level = Math.round(y * 100) / 100;
    body.h0 = Hq(x, z);
    return body.level;
  }
  function cavar(body) {
    const level = body.level;
    const depth = body.depth || (body.kind === 'river' ? 1.45 : 2.25);
    const alvo = level - depth;
    const box = limites(body, CS);
    const ixA = Math.max(1, Math.floor((box.x0 - X0) / CS));
    const ixB = Math.min(NX - 1, Math.ceil((box.x1 - X0) / CS));
    const izA = Math.max(1, Math.floor((box.z0 - Z0) / CS));
    const izB = Math.min(NZ - 1, Math.ceil((box.z1 - Z0) / CS));
    let ix0 = 1e9, ix1 = -1e9, iz0 = 1e9, iz1 = -1e9, n = 0;
    for (let iz = izA; iz <= izB; iz++) for (let ix = ixA; ix <= ixB; ix++) {
      const x = X0 + ix * CS, z = Z0 + iz * CS;
      const w = peso(x, z, body);
      if (w <= 0 || excluido(x, z, body)) continue;
      const i = iz * W1 + ix;
      if (!baseHG.has(i)) baseHG.set(i, HG[i]);
      const y0 = baseHG.get(i);
      if (!(y0 > WL + 0.35) || y0 > level + 3.6) continue;
      HG[i] = lerp(y0, Math.min(y0, alvo), w);
      if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
      if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
      n++;
    }
    return n ? { ix0, ix1, iz0, iz1 } : null;
  }
  function restaurar() {
    for (const [i, y] of baseHG) HG[i] = y;
  }
  function passoMalha(body, banda) {
    const rio = body.kind === 'river';
    let s = (rio ? 1.65 : 2.05) * (banda <= 0 ? 1 : banda === 1 ? 2 : 3.15);
    if (rio) s = Math.min(s, Math.max(1.4, (body.halfW || 6) * 0.52));
    return s;
  }
  function canto(x, z, body, level) {
    const ex = excluido(x, z, body);
    const h = Hq(x, z);
    const inn = !ex && dentro(x, z, body);
    const wet = inn && h < level - 0.045;
    return { x, z, h, wet, flow: fluxo(x, z, body), depth: Math.max(0, level - h) };
  }
  function cheio(c, level) {
    return { x: c.x, y: level, z: c.z, depth: Math.max(0.035, c.depth), fx: c.flow[0], fz: c.flow[1] };
  }
  function cruza(a, b, body, level) {
    let x0 = a.wet ? a.x : b.x, z0 = a.wet ? a.z : b.z;
    let x1 = a.wet ? b.x : a.x, z1 = a.wet ? b.z : a.z;
    for (let k = 0; k < 7; k++) {
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      const wet = !excluido(mx, mz, body) && dentro(mx, mz, body) && Hq(mx, mz) < level - 0.045;
      if (wet) { x0 = mx; z0 = mz; } else { x1 = mx; z1 = mz; }
    }
    const f = fluxo(x0, z0, body);
    return { x: x0, y: level, z: z0, depth: 0.04, fx: f[0], fz: f[1] };
  }
  function fan(out, pts) {
    for (let i = 1; i < pts.length - 1; i++) out.push(pts[0], pts[i], pts[i + 1]);
  }
  function celula(c0, c1, c2, c3, body, level, out) {
    const m = (c0.wet ? 1 : 0) | (c1.wet ? 2 : 0) | (c2.wet ? 4 : 0) | (c3.wet ? 8 : 0);
    if (!m) return;
    const P = c => cheio(c, level);
    const E = (a, b) => cruza(a, b, body, level);
    if (m === 15) { out.push(P(c0), P(c3), P(c1), P(c1), P(c3), P(c2)); return; }
    if (m === 1) { fan(out, [P(c0), E(c0, c3), E(c0, c1)]); return; }
    if (m === 2) { fan(out, [P(c1), E(c1, c2), E(c1, c0)]); return; }
    if (m === 4) { fan(out, [P(c2), E(c2, c3), E(c2, c1)]); return; }
    if (m === 8) { fan(out, [P(c3), E(c3, c0), E(c3, c2)]); return; }
    if (m === 3) { fan(out, [P(c0), P(c1), E(c1, c2), E(c0, c3)]); return; }
    if (m === 6) { fan(out, [P(c1), P(c2), E(c2, c3), E(c1, c0)]); return; }
    if (m === 12) { fan(out, [P(c2), P(c3), E(c3, c0), E(c2, c1)]); return; }
    if (m === 9) { fan(out, [P(c3), P(c0), E(c0, c1), E(c3, c2)]); return; }
    if (m === 5) { fan(out, [P(c0), E(c0, c3), E(c0, c1)]); fan(out, [P(c2), E(c2, c1), E(c2, c3)]); return; }
    if (m === 10) { fan(out, [P(c1), E(c1, c2), E(c1, c0)]); fan(out, [P(c3), E(c3, c0), E(c3, c2)]); return; }
    if (m === 7) { fan(out, [P(c0), P(c1), P(c2), E(c2, c3), E(c0, c3)]); return; }
    if (m === 11) { fan(out, [P(c0), P(c1), E(c1, c2), E(c3, c2), P(c3)]); return; }
    if (m === 13) { fan(out, [P(c3), P(c0), E(c0, c1), E(c2, c1), P(c2)]); return; }
    if (m === 14) { fan(out, [E(c0, c1), P(c1), P(c2), P(c3), E(c3, c0)]); return; }
  }
  function malharCorpo(body, banda, bucket) {
    let step = passoMalha(body, banda);
    const box = limites(body, step);
    let cols = Math.max(1, Math.ceil((box.x1 - box.x0) / step));
    let rows = Math.max(1, Math.ceil((box.z1 - box.z0) / step));
    while (cols * rows > 11000 && step < 8) {
      step *= 1.35;
      cols = Math.max(1, Math.ceil((box.x1 - box.x0) / step));
      rows = Math.max(1, Math.ceil((box.z1 - box.z0) / step));
    }
    const x0 = box.x0, z0 = box.z0, gw = cols + 1;
    const grid = new Array(gw * (rows + 1));
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      grid[j * gw + i] = canto(x0 + i * step, z0 + j * step, body, body.level);
    }
    const out = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = j * gw + i;
      celula(grid[a], grid[a + 1], grid[a + 1 + gw], grid[a + gw], body, body.level, out);
    }
    const tint = tintDe(body);
    for (let t = 0; t < out.length; t += 3) {
      const A = out[t], B = out[t + 1], C = out[t + 2];
      const cx = (A.x + B.x + C.x) / 3, cz = (A.z + B.z + C.z) / 3;
      const key = body.id + ':' + Math.floor(cx / TILE) + ':' + Math.floor(cz / TILE);
      let slot = bucket.get(key);
      if (!slot) bucket.set(key, slot = { id: body.id, tint, verts: [] });
      slot.verts.push(A, B, C);
    }
    body.tris = out.length / 3;
    body.step = step;
    body.band = banda;
  }
  function geoDe(verts, tint) {
    const n = verts.length;
    const pos = new Float32Array(n * 3), depth = new Float32Array(n), flow = new Float32Array(n * 2), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = verts[i];
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      depth[i] = v.depth; flow[i * 2] = v.fx; flow[i * 2 + 1] = v.fz;
      col[i * 3] = tint[0]; col[i * 3 + 1] = tint[1]; col[i * 3 + 2] = tint[2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
    g.setAttribute('aTint', new THREE.BufferAttribute(col, 3));
    g.computeBoundingSphere();
    return g;
  }
  function limparMalhas() {
    for (let i = 0; i < state.tiles.length; i++) {
      const mesh = state.tiles[i].mesh;
      root.remove(mesh);
      mesh.geometry.dispose();
    }
    state.tiles = [];
  }
  function publicarMalhas(bucket) {
    limparMalhas();
    for (const slot of bucket.values()) {
      if (!slot.verts.length) continue;
      const mesh = new THREE.Mesh(geoDe(slot.verts, slot.tint), mat);
      mesh.name = 'wb:' + slot.id;
      mesh.userData.bodyId = slot.id;
      mesh.renderOrder = 2;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      root.add(mesh);
      const sphere = mesh.geometry.boundingSphere;
      state.tiles.push({
        id: slot.id,
        mesh,
        sphere,
        tris: slot.verts.length / 3
      });
    }
  }
  function gradeMolhada(body) {
    const box = limites(body, 2);
    const step = 4;
    const cells = [];
    for (let z = box.z0; z <= box.z1; z += step) for (let x = box.x0; x <= box.x1; x += step) {
      if (excluido(x, z, body) || !dentro(x, z, body)) continue;
      if (Hq(x, z) < body.level - 0.05) cells.push([x, z]);
    }
    return cells;
  }
  function componentes(cells) {
    const step = 4;
    const key = (x, z) => Math.round(x / step) + ':' + Math.round(z / step);
    const set = new Map();
    for (let i = 0; i < cells.length; i++) set.set(key(cells[i][0], cells[i][1]), cells[i]);
    const seen = new Set();
    let n = 0;
    for (const k of set.keys()) {
      if (seen.has(k)) continue;
      n++;
      const q = [k];
      seen.add(k);
      while (q.length) {
        const cur = q.pop().split(':');
        const ix = +cur[0], iz = +cur[1];
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nk = (ix + dx) + ':' + (iz + dz);
          if (set.has(nk) && !seen.has(nk)) { seen.add(nk); q.push(nk); }
        }
      }
    }
    return n;
  }
  function ligacoes(mapas) {
    const links = [];
    const ids = [...mapas.keys()];
    const perto = (a, b) => {
      const ca = mapas.get(a), cb = mapas.get(b);
      const lim = 6.2;
      for (let i = 0; i < ca.length; i++) {
        for (let j = 0; j < cb.length; j++) {
          if (Math.hypot(ca[i][0] - cb[j][0], ca[i][1] - cb[j][1]) <= lim) return true;
        }
      }
      return false;
    };
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const A = state.bodies.find(b => b.id === ids[i]);
      const B = state.bodies.find(b => b.id === ids[j]);
      let via = null;
      if (perto(ids[i], ids[j])) via = 'grade';
      const rio = A && A.kind === 'river' ? A : B && B.kind === 'river' ? B : null;
      const lago = A && A.kind !== 'river' ? A : B && B.kind !== 'river' ? B : null;
      if (rio && lago && rio.spline && rio.spline.length) {
        const p = rio.spline[rio.spline.length - 1];
        if (dentro(p[0], p[1], lago) || distSpline(p[0], p[1], lago.spline || []).d < (rio.halfW || 8)) via = via ? via + '+foz' : 'foz';
        else if (lago.center) {
          const e = Math.hypot((p[0] - lago.center[0]) / (lago.rx || 20), (p[1] - lago.center[1]) / (lago.rz || lago.rx || 20));
          if (e < 1.08) via = via ? via + '+foz' : 'foz';
        }
      }
      if (via) links.push({ a: ids[i], b: ids[j], via });
    }
    return links;
  }
  function conectar() {
    const mapas = new Map();
    state.components = {};
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      const cells = gradeMolhada(b);
      mapas.set(b.id, cells);
      state.components[b.id] = componentes(cells);
      b.wetCells = cells.length;
    }
    state.connectivity = ligacoes(mapas);
  }
  function malhar() {
    const bucket = new Map();
    for (let i = 0; i < state.bodies.length; i++) malharCorpo(state.bodies[i], state.bodies[i].band || 0, bucket);
    publicarMalhas(bucket);
    conectar();
  }
  function atualizarTerreno(regs) {
    if (typeof terrenoAtualizarRegiao !== 'function' || !regs.length) return;
    let ix0 = 1e9, ix1 = -1e9, iz0 = 1e9, iz1 = -1e9;
    for (let i = 0; i < regs.length; i++) {
      const r = regs[i];
      if (!r) continue;
      ix0 = Math.min(ix0, r.ix0); ix1 = Math.max(ix1, r.ix1);
      iz0 = Math.min(iz0, r.iz0); iz1 = Math.max(iz1, r.iz1);
    }
    if (ix1 < ix0) return;
    terrenoAtualizarRegiao(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1);
  }
  function garantirNiveisDistintos() {
    const rios = state.bodies.filter(b => b.kind === 'river' && typeof b.levelOffset === 'number');
    const lagos = state.bodies.filter(b => b.kind !== 'river');
    for (let i = 0; i < rios.length; i++) for (let j = 0; j < lagos.length; j++) {
      if (Math.abs(rios[i].level - lagos[j].level) < 0.18) rios[i].level = Math.round((lagos[j].level + 0.42) * 100) / 100;
    }
  }
  function aplicar(lista, opts) {
    const recavar = !opts || opts.recavar !== false;
    const defs = Array.isArray(lista) ? lista : [];
    if (recavar) restaurar();
    const regs = [];
    state.bodies = [];
    for (let i = 0; i < defs.length; i++) {
      const body = defs[i];
      if (!body || !body.id) continue;
      if (!body.kind) body.kind = body.spline && !body.center ? 'river' : 'lake';
      resolverNivel(body);
      if (body.band == null) body.band = 0;
      body.anchor = ancora(body);
      state.bodies.push(body);
    }
    if (recavar) garantirNiveisDistintos();
    if (recavar) {
      for (let i = 0; i < state.bodies.length; i++) {
        const reg = cavar(state.bodies[i]);
        if (reg) regs.push(reg);
      }
    }
    if (recavar) atualizarTerreno(regs);
    malhar();
    state.ready = state.bodies.length > 0;
    return estado();
  }
  function lerMapa() {
    if (typeof MAPDATA === 'undefined' || !MAPDATA || !Array.isArray(MAPDATA.waterBodies)) return [];
    return MAPDATA.waterBodies;
  }
  function vista(body) {
    const a = body.anchor || ancora(body);
    return {
      id: body.id,
      name: body.name || body.id,
      kind: body.kind,
      x: body.center ? body.center[0] : a[0],
      z: body.center ? body.center[1] : a[1],
      rx: body.rx || body.halfW || 8,
      rz: body.rz || body.rx || body.halfW || 8,
      waterY: body.level,
      level: body.level,
      h0: body.h0,
      band: body.band || 0,
      tris: body.tris || 0,
      wetCells: body.wetCells || 0
    };
  }
  function estado() {
    let tris = 0, vis = 0;
    for (let i = 0; i < state.tiles.length; i++) {
      tris += state.tiles[i].tris;
      if (state.tiles[i].mesh.visible) vis++;
    }
    const lakes = [], rivers = [];
    for (let i = 0; i < state.bodies.length; i++) {
      const v = vista(state.bodies[i]);
      if (state.bodies[i].kind === 'river') rivers.push(v); else lakes.push(v);
    }
    return {
      ready: state.ready,
      lakes, rivers,
      bodies: state.bodies.map(vista),
      connectivity: state.connectivity.slice(),
      components: Object.assign({}, state.components),
      tiles: state.tiles.length,
      tilesVisible: vis,
      triangles: tris,
      levels: state.bodies.map(b => ({ id: b.id, level: b.level })),
      optica: { modo: optica.modo || 'off', grab: mat.uniforms.uGrab.value, depth: mat.uniforms.uDepthOk.value, erro: optica.erro }
    };
  }
  function levelAt(x, z) {
    let best = null;
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      if (excluido(x, z, b) || !dentro(x, z, b)) continue;
      if (Hq(x, z) >= b.level - 0.05) continue;
      if (best == null || b.level > best) best = b.level;
    }
    return best;
  }
  function tick(cam) {
    if (!cam || !state.tiles.length) return;
    _pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _fr.setFromProjectionMatrix(_pm);
    let lod = false;
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      const a = b.anchor || ancora(b);
      const d = Math.hypot(cam.position.x - a[0], cam.position.z - a[1]);
      const band = d < 85 ? 0 : d < 220 ? 1 : 2;
      if (band !== (b.band || 0)) { b.band = band; lod = true; }
    }
    if (lod) malhar();
    let vis = 0;
    for (let i = 0; i < state.tiles.length; i++) {
      const t = state.tiles[i];
      const s = t.sphere;
      if (!s) { t.mesh.visible = false; continue; }
      const dist = Math.hypot(cam.position.x - s.center.x, cam.position.y - s.center.y, cam.position.z - s.center.z);
      const on = dist < CULL + s.radius && _fr.intersectsSphere(s);
      t.mesh.visible = on;
      if (on) vis++;
    }
    state.tilesVisible = vis;
    const u = mat.uniforms;
    u.uWbTime.value = typeof Env !== 'undefined' ? Env.t : performance.now() * 0.001;
    u.uCameraPos.value.copy(cam.position);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    if (typeof POST !== 'undefined') u.uLinear.value = POST.linear ? 1 : 0;
    u.uDebug.value = typeof window !== 'undefined' && window.WB_DEBUG ? 1 : 0;
    if (typeof sunDir !== 'undefined') u.uSunDir.value.copy(sunDir);
    if (typeof sunLight !== 'undefined') {
      u.uSunColor.value.copy(sunLight.color);
      const inten = Math.max(0.35, Math.min(1.6, sunLight.intensity || 1));
      u.uSunColor.value.multiplyScalar(inten);
    }
    if (scene.fog && scene.fog.color) u.uFogColor.value.copy(scene.fog.color);
  }
  function mount(lista) {
    try {
      aplicar(Array.isArray(lista) ? lista : lerMapa(), { recavar: true });
    } catch (e) {
      console.warn('WaterBodies', e);
      return vazio();
    }
    const est = estado();
    return {
      lakes: est.lakes,
      rivers: est.rivers,
      ready: est.ready,
      bodies: est.bodies,
      connectivity: est.connectivity,
      stats: est
    };
  }
  function malhas() {
    return state.tiles.map(t => t.mesh);
  }

  function garantirGrab() {
    const src = POST.rt;
    const type = src.texture.type;
    const g0 = optica.grab;
    if (g0 && g0.width === src.width && g0.height === src.height && g0.texture.type === type) return g0;
    if (g0) g0.dispose();
    const g = new THREE.WebGLRenderTarget(src.width, src.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: type,
      depthBuffer: true,
      stencilBuffer: false
    });
    g.texture.generateMipmaps = false;
    if (src.depthTexture) g.depthTexture = new THREE.DepthTexture(src.width, src.height, THREE.UnsignedIntType);
    optica.grab = g;
    optica.modo = '';
    return g;
  }
  function copiaCor() {
    if (!optica.copyScene) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
      optica.copyMat = new THREE.ShaderMaterial({
        uniforms: { tScene: { value: null } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'precision highp float; varying vec2 vUv; uniform sampler2D tScene; void main(){ gl_FragColor = texture2D(tScene, vUv); }',
        depthTest: false,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(geo, optica.copyMat);
      mesh.frustumCulled = false;
      optica.copyScene = new THREE.Scene();
      optica.copyScene.add(mesh);
      optica.copyCam = new THREE.Camera();
    }
    optica.copyMat.uniforms.tScene.value = POST.rt.texture;
  }
  function blitCena(src, dst) {
    const gl = renderer.getContext();
    if (!gl || !gl.blitFramebuffer || !src.depthTexture || !dst.depthTexture) return false;
    renderer.setRenderTarget(dst);
    renderer.setRenderTarget(src);
    const ps = renderer.properties.get(src);
    const pd = renderer.properties.get(dst);
    if (!ps || !pd || !ps.__webglFramebuffer || !pd.__webglFramebuffer) return false;
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    if (scissor) gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ps.__webglFramebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pd.__webglFramebuffer);
    for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++) {}
    gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    const err = gl.getError();
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    renderer.setRenderTarget(src);
    return err === gl.NO_ERROR;
  }
  function comporAgua(render) {
    const src = POST.rt;
    const dst = garantirGrab();
    const u = mat.uniforms;
    u.uResolution.value.set(src.width, src.height);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uLinear.value = POST.linear ? 1 : 0;
    let depthOk = false;
    if (optica.modo !== 'cor' && src.depthTexture && renderer.capabilities.isWebGL2) depthOk = blitCena(src, dst);
    if (!depthOk) {
      copiaCor();
      const prevClear = renderer.autoClear;
      renderer.autoClear = true;
      renderer.setRenderTarget(dst);
      render(optica.copyScene, optica.copyCam);
      renderer.autoClear = prevClear;
      renderer.setRenderTarget(src);
      if (optica.modo !== 'cor') optica.erro = optica.erro || 'blit';
      optica.modo = 'cor';
    } else optica.modo = 'blit';
    u.uScene.value = dst.texture;
    u.uDepth.value = depthOk && dst.depthTexture ? dst.depthTexture : dummyDepth;
    u.uGrab.value = 1;
    u.uDepthOk.value = depthOk ? 1 : 0;
    root.visible = true;
    root.updateMatrixWorld(true);
    const prevClear = renderer.autoClear;
    renderer.autoClear = false;
    render(root, camera);
    renderer.autoClear = prevClear;
    root.visible = false;
  }
  if (typeof postRender === 'function' && typeof renderer !== 'undefined' && typeof POST !== 'undefined') {
    const prevPost = postRender;
    postRender = function (aim) {
      const usar = optica.modo !== 'falhou' && state.tilesVisible > 0 && POST.enabled && POST.rt && POST.rt.texture;
      if (!usar) {
        mat.uniforms.uGrab.value = 0;
        mat.uniforms.uDepthOk.value = 0;
        return prevPost.apply(this, arguments);
      }
      const visivel = root.visible;
      root.visible = false;
      const render = renderer.render.bind(renderer);
      let dentro = false;
      let feito = false;
      renderer.render = function (s, c) {
        if (dentro) return render(s, c);
        const alvo = renderer.getRenderTarget();
        const out = render(s, c);
        if (!feito && s === scene && alvo === POST.rt) {
          feito = true;
          dentro = true;
          try { comporAgua(render); }
          catch (e) {
            optica.modo = 'falhou';
            optica.erro = String(e && e.message || e);
            mat.uniforms.uGrab.value = 0;
            root.visible = false;
            console.warn('WaterBodies optica', e);
          }
          finally { dentro = false; }
        }
        return out;
      };
      try { return prevPost.apply(this, arguments); }
      finally {
        renderer.render = render;
        root.visible = visivel;
      }
    };
  }

  if (typeof updateWaterVisual === 'function') {
    const prev = updateWaterVisual;
    updateWaterVisual = function (now, actor, veiculos) {
      const r = prev.apply(this, arguments);
      try { tick(typeof camera !== 'undefined' ? camera : null); } catch (e) { /* câmera ainda não existe */ }
      return r;
    };
  }
  if (typeof waterLevelAt === 'function') {
    const prevLvl = waterLevelAt;
    waterLevelAt = function (x, z) {
      const w = levelAt(x, z);
      if (w != null) return w;
      return prevLvl(x, z);
    };
  }

  return {
    mount, aplicar, tick, levelAt, estado, malhas,
    get ready() { return state.ready; },
    get lakes() { return estado().lakes; },
    get rivers() { return estado().rivers; },
    get connectivity() { return state.connectivity; },
    get root() { return root; }
  };
})(); } catch (e) { console.error('WaterBodies init', e && e.stack || e); }
