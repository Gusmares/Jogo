/* NEON COAST — Water Body System (corpos d'água da ilha).
   Malha local, recorte de margem, exclusão, splines, nível independente, LOD e descarte de tiles.
   Óptica: transmissão, absorção fraca (âmbar/verde), refração, Fresnel do céu da cena, cáustica e glitter. Sem albedo azul.
   A cena é desenhada sem a água; um blit copia cor+profundidade e só a malha da água entra de novo.
   O solo só ganha o termo de umidade na borda. ?nowaterbodies=1 desliga.
   O córrego desce estação a estação: a cota de cada ponto da spline é a daquele trecho, a foz cola no lago e o fluxo aponta para a descida.
   Próxima leva: espuma de fluxo, reflexo da cena (espelho), sombra projetada na água. */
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
  const declive = new Map();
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
    attribute vec4 aOpt;
    attribute vec2 aSlope;
    uniform float uWbTime;
    uniform vec2 uWind;
    uniform vec4 uRipple;
    varying float vDepth;
    varying vec2 vFlow;
    varying vec3 vTint;
    varying vec3 vWorld;
    varying vec2 vSlope;
    varying vec2 vXZ;
    varying float vEta;
    varying vec4 vOpt;
    void main() {
      vDepth = aDepth;
      vFlow = aFlow;
      vTint = aTint;
      vOpt = aOpt;
      vSlope = aSlope;
      vXZ = position.xz;
      vec3 p = position;
      float river = clamp(length(aFlow) * 3.0, 0.0, 1.0);
      float wsp = length(uWind);
      vec2 wind = wsp > 0.15 ? uWind / wsp : vec2(0.86, -0.37);
      vec2 flow = length(aFlow) > 0.04 ? normalize(aFlow) : wind;
      vec2 travel = normalize(mix(wind, flow, river * 0.22));
      vec2 side = vec2(-travel.y, travel.x);
      vec2 d1 = normalize(mix(normalize(travel * 0.86 + side * 0.5), travel, river * 0.15));
      vec2 d2 = normalize(mix(normalize(travel * 0.78 - side * 0.42), travel, river * 0.15));
      float gust = clamp(wsp / 5.5, 0.4, 1.25);
      float pace = mix(0.9, 1.35, clamp(wsp / 9.0, 0.0, 1.0));
      float wave = max(aOpt.x, 0.05);
      float kS = max(aOpt.y, 0.4);
      float ampK = mix(1.0, 0.38, river) * gust * wave;
      float steep = mix(0.48, 0.18, river);
      float k0 = 1.12 * kS;
      float k1 = 2.05 * kS;
      float k2 = 3.35 * kS;
      float A0 = 0.09 * ampK;
      float A1 = 0.048 * ampK;
      float A2 = 0.022 * ampK;
      float w0 = sqrt(9.81 * k0) * pace;
      float w1 = sqrt(9.81 * k1) * pace;
      float w2 = sqrt(9.81 * k2) * pace;
      float ph0 = k0 * dot(travel, p.xz) - w0 * uWbTime;
      float ph1 = k1 * dot(d1, p.xz) - w1 * uWbTime;
      float ph2 = k2 * dot(d2, p.xz) - w2 * uWbTime;
      float s0 = sin(ph0), c0 = cos(ph0);
      float s1 = sin(ph1), c1 = cos(ph1);
      float s2 = sin(ph2), c2 = cos(ph2);
      vec3 disp = vec3(steep * A0 * travel.x * c0, A0 * s0, steep * A0 * travel.y * c0);
      disp += vec3(steep * A1 * d1.x * c1, A1 * s1, steep * A1 * d1.y * c1);
      disp += vec3(steep * A2 * d2.x * c2, A2 * s2, steep * A2 * d2.y * c2);
      float damp = smoothstep(0.02, 0.38, aDepth);
      float sheet = smoothstep(0.72, 0.9, river);
      p += disp * damp * (1.0 - sheet);
      float rd = length(p.xz - uRipple.xy);
      float aten = smoothstep(0.45, 1.05, rd) * (1.0 - smoothstep(2.6, max(uRipple.w, 1.2), rd));
      float onda = sin(rd * 2.1 - uWbTime * 2.2) * uRipple.z * aten;
      p.y += onda;
      vEta = s0;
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
    varying vec2 vSlope;
    varying vec2 vXZ;
    varying float vEta;
    varying vec4 vOpt;
    uniform vec3 uSunDir;
    uniform vec3 uLampCor;
    uniform vec4 uLamp0;
    uniform vec4 uLamp1;
    uniform vec4 uLamp2;
    uniform vec4 uLamp3;
    uniform vec3 uSunColor;
    uniform vec3 uFogColor;
    uniform vec3 uCameraPos;
    uniform float uWbTime;
    uniform vec2 uWind;
    uniform sampler2D uScene;
    uniform sampler2D uDepth;
    uniform vec4 uRipple;
    uniform vec2 uResolution;
    uniform float uNear;
    uniform float uFar;
    uniform float uGrab;
    uniform float uDepthOk;
    uniform float uLinear;
    float wbViewZ(float z) {
      return (uNear * uFar) / ((uFar - uNear) * z - uFar);
    }
    vec3 wbLin(vec3 c) {
      return uLinear > 0.5 ? pow(max(c, vec3(0.0)), vec3(2.2)) : c;
    }
    float wbCaustic(vec2 p) {
      vec2 q = p + vec2(sin(p.y * 1.35 + uWbTime * 0.33), cos(p.x * 1.1 - uWbTime * 0.27)) * 0.48;
      float a = sin(q.x * 1.85 + q.y * 0.7 + uWbTime * 0.4);
      float b = sin(-q.x * 0.85 + q.y * 1.7 - uWbTime * 0.31);
      float ra = pow(max(0.0, 1.0 - abs(a)), 1.85);
      float rb = pow(max(0.0, 1.0 - abs(b)), 1.85);
      return clamp(ra * 0.62 + rb * 0.62, 0.0, 1.0);
    }
    vec3 wbPoste(vec4 lamp, vec3 nrm, vec3 vd) {
      vec3 toL = lamp.xyz - vWorld;
      float d2 = dot(toL, toL);
      float alcance = (1.0 - smoothstep(12.0, 160.0, d2)) * step(0.04, lamp.w);
      vec3 Ld = normalize(toL);
      float ndl = max(dot(nrm, Ld), 0.0);
      float spec = pow(max(dot(reflect(-Ld, nrm), vd), 0.0), 56.0);
      float lado = 1.0 - clamp(vd.y, 0.0, 1.0);
      return uLampCor * alcance * lamp.w * (ndl * 0.05 * (1.0 - lado) + spec * (0.45 + lado * 1.7));
    }
    vec2 wbGrad() {
      float river = clamp(length(vFlow) * 3.0, 0.0, 1.0);
      float wsp = length(uWind);
      vec2 wind = wsp > 0.15 ? uWind / wsp : vec2(0.86, -0.37);
      vec2 flow = length(vFlow) > 0.04 ? normalize(vFlow) : wind;
      vec2 travel = normalize(mix(wind, flow, river * 0.22));
      vec2 side = vec2(-travel.y, travel.x);
      vec2 d1 = normalize(mix(normalize(travel * 0.86 + side * 0.5), travel, river * 0.15));
      float gust = clamp(wsp / 5.5, 0.4, 1.25);
      float pace = mix(0.9, 1.35, clamp(wsp / 9.0, 0.0, 1.0));
      float wave = max(vOpt.x, 0.05);
      float kS = max(vOpt.y, 0.4);
      float ampK = mix(1.0, 0.38, river) * gust * wave;
      float k0 = 1.12 * kS;
      float k1 = 2.05 * kS;
      float A0 = 0.09 * ampK;
      float A1 = 0.048 * ampK;
      float w0 = sqrt(9.81 * k0) * pace;
      float w1 = sqrt(9.81 * k1) * pace;
      float ph0 = k0 * dot(travel, vXZ) - w0 * uWbTime;
      float ph1 = k1 * dot(d1, vXZ) - w1 * uWbTime;
      vec2 g = vSlope + (A0 * k0 * cos(ph0) * travel + A1 * k1 * cos(ph1) * d1 * 0.32) * 0.72;
      float rd = length(vXZ - uRipple.xy);
      if (rd > 0.4 && uRipple.z > 0.001) {
        float aten = smoothstep(0.45, 1.05, rd) * (1.0 - smoothstep(2.6, max(uRipple.w, 1.2), rd));
        float cs = cos(rd * 2.1 - uWbTime * 2.2) * 2.1 * uRipple.z * aten;
        vec2 gR = vec2(cs * (vXZ.x - uRipple.x), cs * (vXZ.y - uRipple.y)) / rd;
        float gL = length(gR);
        if (gL > 0.2) gR *= 0.2 / gL;
        g += gR;
      }
      return g;
    }
    void main() {
      vec2 grad = wbGrad();
      vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
      if (vDepth < 0.012) discard;
      vec3 viewDir = normalize(uCameraPos - vWorld);
      float ndv = clamp(dot(n, viewDir), 0.0, 1.0);
      vec3 L = normalize(uSunDir);
      float sunUp = smoothstep(0.0, 0.16, L.y);
      float river = clamp(length(vFlow) * 3.0, 0.0, 1.0);
      float geoThick = max(vDepth, 0.02) / max(ndv, 0.35);
      float thick = geoThick;
      vec2 uv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
      vec3 viewN = normalize(mat3(viewMatrix) * n);
      float fres = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 2.4) * 0.58;
      vec2 offset = viewN.xy * (0.5 + 0.22 * clamp(thick, 0.0, 2.0)) * (1.0 - fres * 0.35);
      offset = clamp(offset, vec2(-0.08), vec2(0.08));
      float rdR = length(vWorld.xz - uRipple.xy);
      float atenR = smoothstep(0.45, 1.05, rdR) * (1.0 - smoothstep(2.6, max(uRipple.w, 1.2), rdR));
      float perfil = smoothstep(0.18, 0.5, viewDir.y);
      if (rdR > 0.35 && uRipple.z > 0.001 && perfil > 0.001) {
        vec2 dirR = (vWorld.xz - uRipple.xy) / rdR;
        offset += dirR * cos(rdR * 2.1 - uWbTime * 2.2) * atenR * 0.07 * perfil;
      }
      vec3 bottom = vec3(0.15, 0.16, 0.09);
      if (uGrab > 0.5) {
        vec2 uvr = clamp(uv + offset, vec2(0.002), vec2(0.998));
        if (uDepthOk > 0.5) {
          float sz = texture2D(uDepth, uvr).r;
          if (sz > 0.998) { uvr = clamp(uv, vec2(0.002), vec2(0.998)); sz = texture2D(uDepth, uvr).r; }
          if (sz > 0.0015 && sz < 0.998) {
            float sceneView = wbViewZ(sz);
            float waterView = (viewMatrix * vec4(vWorld, 1.0)).z;
            float optical = max(waterView - sceneView, 0.0);
            if (optical > 0.04) thick = min(optical, geoThick * 1.35 + 0.2);
          }
        }
        bottom = texture2D(uScene, uvr).rgb;
        if (river > 0.72) {
          vec2 px = vec2(9.0) / max(uResolution, vec2(1.0));
          vec3 acc = bottom;
          acc += texture2D(uScene, clamp(uvr + vec2(px.x, 0.0), vec2(0.002), vec2(0.998))).rgb;
          acc += texture2D(uScene, clamp(uvr - vec2(px.x, 0.0), vec2(0.002), vec2(0.998))).rgb;
          acc += texture2D(uScene, clamp(uvr + vec2(0.0, px.y), vec2(0.002), vec2(0.998))).rgb;
          acc += texture2D(uScene, clamp(uvr - vec2(0.0, px.y), vec2(0.002), vec2(0.998))).rgb;
          bottom = acc * 0.2;
        }
      }
      thick = clamp(thick, 0.0, 4.0);
      float slant = thick;
      float ndvC = clamp(ndv, 0.0, 1.0);
      float realV = max(slant * ndvC, 0.04);
      float gazeT = 1.0 - smoothstep(0.16, 0.48, ndvC);
      float fundoGaze = smoothstep(1.05, 1.45, vDepth) * gazeT;
      thick = clamp(mix(realV, slant, fundoGaze), 0.02, 4.0);
      float turb = clamp(vOpt.z, 0.0, 1.4);
      vec3 sigmaA = vec3(0.48, 0.26, 1.05) * mix(0.78, 1.5, smoothstep(0.2, 1.0, turb));
      vec3 T = exp(-sigmaA * thick);
      vec3 diaLeito = bottom * 1.05 + vec3(0.015, 0.022, 0.006);
      float rasa = exp(-thick * 0.85);
      float gaze = pow(1.0 - clamp(viewDir.y, 0.0, 1.0), 2.4);
      vec3 noiteLeito = bottom * mix(0.58, 0.16, gaze);
      vec3 leito = mix(noiteLeito, diaLeito, sunUp);
      float claro = clamp(vTint.r, 0.0, 1.0) * rasa;
      vec3 col = mix(leito * T, leito, claro);
      vec3 milk = uLinear > 0.5 ? vec3(0.78, 0.82, 0.74) : vec3(0.86, 0.84, 0.78);
      col += milk * (1.0 - exp(-2.2 * thick)) * vOpt.w * (1.0 - fres * 0.45);
      vec2 cp = vWorld.xz * 2.35;
      float cau = wbCaustic(cp);
      float cauMask = sunUp * (1.0 - fres) * exp(-thick * 1.7) * mix(1.0, 0.4, river);
      vec3 cauLight = uLinear > 0.5 ? vec3(1.12, 0.9, 0.48) : vec3(0.95, 0.78, 0.5);
      col += cauLight * cau * cauMask * 0.2;
      float mirrored = clamp(1.0 - uv.y, 0.02, 0.98);
      vec2 skyUv = clamp(vec2(uv.x + grad.x * 0.12, mirrored), vec2(0.02), vec2(0.98));
      vec3 reflected = uGrab > 0.5 ? texture2D(uScene, skyUv).rgb : vec3(0.42, 0.4, 0.36);
      float peak = max(reflected.r, max(reflected.g, reflected.b));
      float comp = 1.0 / (1.0 + peak);
      reflected *= mix(comp, 1.0, 1.0 - sunUp);
      reflected *= mix(1.0, mix(5.5, 1.0, smoothstep(0.45, 1.6, peak)), 1.0 - sunUp);
      float grade = river > 0.72 ? 0.0 : 1.0;
      float rx = sin(vWorld.x * 2.6 + uWbTime * 0.9) * 0.32 * grade;
      float rz = sin(vWorld.z * 2.2 - uWbTime * 0.75 + vWorld.x * 0.2) * 0.32 * grade;
      vec3 nWet = normalize(vec3(-grad.x - rx, 1.0, -grad.y - rz));
      float ndh = max(dot(reflect(-L, nWet), viewDir), 0.0);
      vec3 sunC = uLinear > 0.5 ? vec3(0.7, 0.56, 0.34) : vec3(0.85, 0.7, 0.45);
      float espelho = smoothstep(0.28, 0.7, gaze) * (1.0 - sunUp);
      col = mix(col, reflected, espelho * 0.88);
      vec3 outc = mix(col, reflected, fres);
      outc += sunC * pow(ndh, 48.0) * sunUp * 0.14;
      vec2 gv = vWorld.xz * 18.0 + uWbTime * vec2(0.06, -0.04);
      vec2 f = fract(gv) - 0.5;
      float hsh = fract(sin(dot(floor(gv), vec2(127.1, 311.7))) * 43758.5453);
      float spark = smoothstep(0.07, 0.0, length(f)) * step(0.993, hsh) * smoothstep(0.975, 0.998, ndh);
      outc += sunC * spark * sunUp * 0.85;
      float noite = 1.0 - sunUp;
      outc += noite * (wbPoste(uLamp0, nWet, viewDir) + wbPoste(uLamp1, nWet, viewDir) + wbPoste(uLamp2, nWet, viewDir) + wbPoste(uLamp3, nWet, viewDir));
      float shore = smoothstep(1.15, 0.08, vDepth);
      shore *= smoothstep(1.15, 0.4, vDepth);
      float arrive = smoothstep(0.0, 0.85, vEta);
      float foam = shore * mix(0.28, 1.0, arrive) * (1.0 - fres * 0.2);
      if (river > 0.72) foam *= 0.12;
      outc = mix(outc, vec3(0.84, 0.84, 0.84), clamp(foam * 0.82, 0.0, 0.78));
      float alpha = uGrab > 0.5 ? 1.0 : mix(0.28, 0.62, smoothstep(0.05, 1.6, vDepth));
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
      uWind: { value: new THREE.Vector2(3.9, -1.7) },
      uRipple: { value: new THREE.Vector4(0, 0, 0, 4.2) },
      uSunDir: { value: new THREE.Vector3(0.35, 0.85, 0.25) },
      uLampCor: { value: new THREE.Vector3(1.55, 0.74, 0.3) },
      uLamp0: { value: new THREE.Vector4() },
      uLamp1: { value: new THREE.Vector4() },
      uLamp2: { value: new THREE.Vector4() },
      uLamp3: { value: new THREE.Vector4() },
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
      uLinear: { value: 0 }
    },
    vertexShader: vert,
    fragmentShader: frag,
    transparent: false,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    fog: false,
    lights: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8
  });

  function numOpt(v, d) {
    return typeof v === 'number' && isFinite(v) ? v : d;
  }
  function optDe(body) {
    const p = body.preset && typeof body.preset === 'object' ? body.preset : {};
    const rio = body.kind === 'river';
    const o = {
      wave: numOpt(p.wave, rio ? 0.28 : 0.7),
      length: numOpt(p.length, rio ? 1.05 : 1.8),
      turbidity: numOpt(p.turbidity, rio ? 0.95 : 0.28),
      milk: numOpt(p.milk, rio ? 1 : 0),
      clarity: numOpt(p.clarity, rio ? 0.34 : 0.9),
      flow: numOpt(p.flow, rio ? 1 : 0.16)
    };
    body.opt = o;
    return o;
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
  function distSpline(x, z, pts, ys) {
    let best = 1e9, fx = 1, fz = 0, y = null, seg = 0, u = 0;
    if (!pts || pts.length < 2) return { d: best, flow: [fx, fz], y, seg, t: u };
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
      if (d < best) {
        best = d;
        const len = Math.hypot(dx, dz) || 1;
        const y0 = ys && ys.length > i ? ys[i] : null;
        const y1 = ys && ys.length > i + 1 ? ys[i + 1] : null;
        const dir = y0 != null && y1 != null && y1 > y0 + 0.02 ? -1 : 1;
        fx = dx / len * dir; fz = dz / len * dir;
        y = y0 != null && y1 != null ? y0 + (y1 - y0) * t : null;
        seg = i; u = t;
      }
    }
    return { d: best, flow: [fx, fz], y, seg, t: u };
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
    if (body.kind === 'river' && body.spline && body.spline.length > 1) {
      const p = declive.get(body.id);
      return distSpline(x, z, body.spline, p && p.ys).flow;
    }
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
    if (body.kind === 'river' && body.spline && body.spline.length > 1) return body.level;
    if (typeof body.level === 'number' && isFinite(body.level)) return body.level;
    const off = typeof body.levelOffset === 'number' ? body.levelOffset : (body.kind === 'river' ? -0.35 : -0.8);
    const a = ancora(body);
    const y = Hq(a[0], a[1]) + off;
    body.level = Math.round(y * 100) / 100;
    body.h0 = Hq(a[0], a[1]);
    return body.level;
  }
  function lagoNaFoz(body) {
    const p = body.spline[body.spline.length - 1];
    let melhor = null;
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      if (!b || b === body || b.kind === 'river' || typeof b.level !== 'number') continue;
      let perto = dentro(p[0], p[1], b);
      if (!perto && b.center) {
        const e = Math.hypot((p[0] - b.center[0]) / (b.rx || 20), (p[1] - b.center[1]) / (b.rz || b.rx || 20));
        perto = e < 1.12;
      }
      if (perto && (!melhor || b.level < melhor.level)) melhor = b;
    }
    return melhor;
  }
  function margemTerra(x, z, tx, tz, lago, body) {
    const nx = -tz, nz = tx;
    const half = body.halfW || 6;
    const dists = [half + 2.2, half + 6];
    let melhor = null;
    for (let d = 0; d < dists.length; d++) for (const s of [1, -1]) {
      const px = x + nx * dists[d] * s, pz = z + nz * dists[d] * s;
      if (lago && dentro(px, pz, lago)) continue;
      if (lago && lago.center) {
        const e = Math.hypot((px - lago.center[0]) / (lago.rx || 20), (pz - lago.center[1]) / (lago.rz || lago.rx || 20));
        if (e < 1.05) continue;
      }
      const h = Hq(px, pz);
      if (!isFinite(h)) continue;
      if (melhor == null || h < melhor) melhor = h;
    }
    return melhor == null ? Hq(x, z) : melhor;
  }
  function montarDeclive(body) {
    const pts = body.spline;
    const n = pts.length;
    const lago = lagoNaFoz(body);
    const terra = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(n - 1, i + 1)];
      let tx = next[0] - prev[0], tz = next[1] - prev[1];
      const len = Math.hypot(tx, tz) || 1;
      tx /= len; tz /= len;
      terra[i] = margemTerra(pts[i][0], pts[i][1], tx, tz, lago, body);
    }
    let boca;
    if (lago) boca = lago.level;
    else if (typeof body.level === 'number' && isFinite(body.level) && body.levelOffset == null) boca = body.level;
    else boca = Math.round((terra[n - 1] + (typeof body.levelOffset === 'number' ? body.levelOffset : -0.35)) * 100) / 100;
    const ys = new Array(n);
    ys[n - 1] = boca;
    for (let i = n - 2; i >= 0; i--) {
      const seg = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      const piso = ys[i + 1] + Math.max(0.04, seg * 0.002);
      ys[i] = Math.round(Math.max(terra[i] - 0.4, piso) * 100) / 100;
    }
    const encaixe = 36;
    const dist = new Array(n);
    dist[n - 1] = 0;
    for (let i = n - 2; i >= 0; i--) dist[i] = dist[i + 1] + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    for (let i = 0; i < n - 1; i++) {
      if (dist[i] >= encaixe) continue;
      const t = dist[i] / encaixe, s = t * t * (3 - 2 * t);
      ys[i] = Math.round((boca + (ys[i] - boca) * s) * 100) / 100;
    }
    const s = new Array(n);
    s[0] = 0;
    for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    const m = tangentesMonotonas(s, ys);
    declive.set(body.id, { ys, boca, lagoId: lago ? lago.id : null, s, m });
    body.level = Math.round(boca * 100) / 100;
    body.h0 = terra[n - 1];
    return body.level;
  }
  function tangentesMonotonas(s, y) {
    const n = y.length;
    const d = [];
    for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / ((s[i + 1] - s[i]) || 1));
    const m = new Array(n);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) * 0.5;
    for (let i = 0; i < n - 1; i++) {
      if (Math.abs(d[i]) < 1e-6) { m[i] = 0; m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
      if (h > 9) {
        const t = 3 / Math.sqrt(h);
        m[i] = t * a * d[i];
        m[i + 1] = t * b * d[i];
      }
    }
    return m;
  }
  function hermiteCota(y0, y1, m0, m1, dt, t) {
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * dt * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * dt * m1;
  }
  function cota(x, z, body) {
    if (!body) return 0;
    const p = declive.get(body.id);
    if (!p) return body.level;
    if (p.lagoId) {
      let lago = null;
      for (let i = 0; i < state.bodies.length; i++) if (state.bodies[i].id === p.lagoId) lago = state.bodies[i];
      if (lago) {
        if (dentro(x, z, lago)) return lago.level;
        if (lago.center && body.spline && body.spline.length > 1 && p.m && p.s) {
          const e = Math.hypot((x - lago.center[0]) / (lago.rx || 20), (z - lago.center[1]) / (lago.rz || lago.rx || 20));
          const hit = distSpline(x, z, body.spline, p.ys);
          if (e < 1.15 && hit.seg >= body.spline.length - 2) {
            const y = hermiteCota(p.ys[hit.seg], p.ys[hit.seg + 1], p.m[hit.seg], p.m[hit.seg + 1], (p.s[hit.seg + 1] - p.s[hit.seg]) || 1, hit.t);
            const u = Math.max(0, Math.min(1, (e - 1) / 0.15));
            const k = u * u * (3 - 2 * u);
            return lago.level + (y - lago.level) * k;
          }
        }
      }
    }
    const hit = distSpline(x, z, body.spline, p.ys);
    if (hit.y == null || !p.m || !p.s) return hit.y == null ? p.boca : hit.y;
    return hermiteCota(p.ys[hit.seg], p.ys[hit.seg + 1], p.m[hit.seg], p.m[hit.seg + 1], (p.s[hit.seg + 1] - p.s[hit.seg]) || 1, hit.t);
  }
  function cavar(body) {
    const perfil = declive.get(body.id);
    let lago = null;
    if (perfil && perfil.lagoId) {
      for (let i = 0; i < state.bodies.length; i++) if (state.bodies[i].id === perfil.lagoId) lago = state.bodies[i];
    }
    const depth = body.depth || (body.kind === 'river' ? 1.45 : 2.25);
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
      const yAgua = cota(x, z, body);
      const garganta = lago && dentro(x, z, lago);
      if (garganta && y0 <= lago.level - 0.12) continue;
      let alvo = garganta ? lago.level - 0.4 : yAgua - depth;
      let wUse = w;
      if (body.kind === 'river' && perfil && body.spline) {
        const hit = distSpline(x, z, body.spline, perfil.ys);
        const eLat = hit.d / (body.halfW || 6);
        const ds = (perfil.s[hit.seg + 1] - perfil.s[hit.seg]) || 1;
        const sHere = perfil.s[hit.seg] + hit.t * ds;
        const falta = perfil.s[perfil.s.length - 1] - sHere;
        const naBoca = falta < 18 && falta > -8 && eLat < 0.88 && y0 < yAgua + 1.5;
        const noLeito = eLat < 0.62 || naBoca || (garganta && eLat < 0.5 && y0 > yAgua - 0.3);
        if (noLeito) {
          alvo = yAgua - 0.5;
          if (!naBoca && eLat > 0.5) {
            const u = Math.min(1, (eLat - 0.5) / 0.22);
            const k = u * u * (3 - 2 * u);
            wUse *= 1 - k;
          }
        } else wUse = 0;
      }
      const abaixoMar = yAgua < WL - 0.02;
      if (y0 > yAgua + 3.6) continue;
      if (!abaixoMar && !(y0 > WL + 0.35)) continue;
      const carved = lerp(y0, Math.min(y0, alvo), wUse);
      if (carved < HG[i]) HG[i] = carved;
      if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
      if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
      n++;
    }
    if (body.kind === 'river' && perfil && body.spline) {
      const pts = body.spline;
      for (let s = 0; s < pts.length - 1; s++) {
        const len = Math.hypot(pts[s + 1][0] - pts[s][0], pts[s + 1][1] - pts[s][1]) || 1;
        const steps = Math.max(1, Math.ceil(len / 2));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const x = pts[s][0] + (pts[s + 1][0] - pts[s][0]) * t;
          const z = pts[s][1] + (pts[s + 1][1] - pts[s][1]) * t;
          const yAgua = cota(x, z, body);
          const ixC = Math.round((x - X0) / CS), izC = Math.round((z - Z0) / CS);
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
            const jx = ixC + dx, jz = izC + dz;
            if (jx < 1 || jz < 1 || jx >= NX || jz >= NZ) continue;
            const px = X0 + jx * CS, pz = Z0 + jz * CS;
            const dist = Math.hypot(px - x, pz - z);
            if (lago && dentro(px, pz, lago)) continue;
            const noLeito = dentro(px, pz, body);
            if (!noLeito && (dist > (body.halfW || 6) + 4)) continue;
            if (noLeito && dist > (body.halfW || 6) + 0.5) continue;
            const ii = jz * W1 + jx;
            const yv = baseHG.has(ii) ? baseHG.get(ii) : HG[ii];
            if (!noLeito && (yv > yAgua + 0.9 || yv < yAgua - 0.4)) continue;
            if (!baseHG.has(ii)) baseHG.set(ii, HG[ii]);
            const alvoC = yAgua - 0.5;
            if (HG[ii] > alvoC) HG[ii] = alvoC;
            if (jx < ix0) ix0 = jx; if (jx > ix1) ix1 = jx;
            if (jz < iz0) iz0 = jz; if (jz > iz1) iz1 = jz;
            n++;
          }
        }
      }
    }
    if (body.kind === 'river' && body.spline && body.spline.length > 1) {
      const boca = body.spline[body.spline.length - 1];
      const meia = (body.halfW || 6) + 24;
      for (let volta = 0; volta < 4; volta++) {
        for (let iz = izA; iz <= izB; iz++) for (let ix = ixA; ix <= ixB; ix++) {
          const x = X0 + ix * CS, z = Z0 + iz * CS;
          if (Math.hypot(x - boca[0], z - boca[1]) < 22) continue;
          const hit = distSpline(x, z, body.spline);
          if (!hit || hit.d > meia) continue;
          const i = iz * W1 + ix;
          const h = HG[i];
          const yAgua = cota(x, z, body);
          if (!(h > yAgua + 0.35)) continue;
          let baixo = h;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            const jx = ix + dx, jz = iz + dz;
            if (jx < 1 || jz < 1 || jx >= NX || jz >= NZ) continue;
            const hv = HG[jz * W1 + jx];
            if (hv < baixo) baixo = hv;
          }
          if (h - baixo < 1.35) continue;
          const alvo = Math.max(baixo + 0.42, yAgua - 0.2);
          if (alvo < h) {
            if (!baseHG.has(i)) baseHG.set(i, h);
            HG[i] = alvo;
            if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
            if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
            n++;
          }
        }
      }
    }
    return n ? { ix0, ix1, iz0, iz1 } : null;
  }
  function restaurar() {
    for (const [i, y] of baseHG) HG[i] = y;
  }
  function passoMalha(body, banda) {
    const rio = body.kind === 'river';
    const mul = banda <= 0 ? 1 : banda === 1 ? 2.4 : 4.6;
    let s = (rio ? 0.32 : 0.36) * mul;
    if (rio) s = Math.min(s, Math.max(0.42, (body.halfW || 6) * 0.2));
    return s;
  }
  function lagoDoRio(body) {
    if (!body || body.kind !== 'river') return null;
    const p = declive.get(body.id);
    if (!p || !p.lagoId) return null;
    for (let i = 0; i < state.bodies.length; i++) if (state.bodies[i].id === p.lagoId) return state.bodies[i];
    return null;
  }
  function parBoca() {
    let rio = null, lago = null;
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      if (b.kind === 'river' && b.spline && b.spline.length > 1) rio = b;
      else if (b.center && b.kind !== 'river') lago = b;
    }
    if (!rio || !lago) return null;
    return { rio, lago, boca: rio.spline[rio.spline.length - 1], yA: lago.level };
  }
  // Quina de 6 m na margem da boca, do lado da câmera da junção. A lâmina cobre; o leito não sobe.
  function cunhaBoca(x, z) {
    const p = parBoca();
    if (!p) return null;
    const vx = 86.43 - p.boca[0], vz = 2039.36 - p.boca[1];
    const vlen = Math.hypot(vx, vz) || 1;
    const dx = x - p.boca[0], dz = z - p.boca[1];
    const along = (dx * vx + dz * vz) / vlen;
    const lateral = Math.abs(dx * vz - dz * vx) / vlen;
    if (along < 0.4 || along > 20 || lateral > 9) return null;
    return p;
  }
  // Resto de quina à esquerda da câmera da junção. Só a célula que ainda toca a água.
  function beiraEsq(x, z) {
    const lx = -0.412, lz = 0.911;
    const dx = x - 86.43, dz = z - 2039.36;
    const along = dx * lx + dz * lz;
    const side = Math.abs(dx * lz - dz * lx);
    return along > 0.2 && along < 14 && side < 9;
  }
  function noCorpo(x, z, body) {
    if (excluido(x, z, body)) return false;
    const lago = lagoDoRio(body);
    if (dentro(x, z, body) && !(lago && dentro(x, z, lago))) return true;
    if (body.kind === 'river' && lago && body.spline && dentro(x, z, lago)) {
      const boca = body.spline[body.spline.length - 1];
      if (Math.hypot(x - boca[0], z - boca[1]) < 12 && Hq(x, z) < lago.level - 0.04) return true;
    }
    if (body.center && body.kind !== 'river') {
      const c = cunhaBoca(x, z) || (beiraEsq(x, z) ? parBoca() : null);
      if (c && Hq(x, z) < c.yA - 0.045) return true;
    }
    return false;
  }
  function canto(x, z, body) {
    const h = Hq(x, z);
    const yAgua = cota(x, z, body);
    const inn = noCorpo(x, z, body);
    const wet = inn && h < yAgua - 0.045;
    const g = [0, 0];
    return { x, z, h, wet, flow: fluxo(x, z, body), depth: Math.max(0, yAgua - h), yAgua, sx: g[0], sz: g[1] };
  }
  function cheio(c, body) {
    let depth = Math.max(0.035, c.depth);
    if (body && body.kind === 'river' && c.depth > 0.28) depth = Math.max(depth, Math.min(body.depth || 1.2, 1.15));
    return { x: c.x, y: c.yAgua, z: c.z, depth, fx: c.flow[0], fz: c.flow[1], sx: c.sx || 0, sz: c.sz || 0 };
  }
  function cruza(a, b, body) {
    let x0 = a.wet ? a.x : b.x, z0 = a.wet ? a.z : b.z;
    let x1 = a.wet ? b.x : a.x, z1 = a.wet ? b.z : a.z;
    for (let k = 0; k < 7; k++) {
      const mx = (x0 + x1) * 0.5, mz = (z0 + z1) * 0.5;
      const yAgua = cota(mx, mz, body);
      const wet = noCorpo(mx, mz, body) && Hq(mx, mz) < yAgua - 0.045;
      if (wet) { x0 = mx; z0 = mz; } else { x1 = mx; z1 = mz; }
    }
    const f = fluxo(x0, z0, body);
    const g = [0, 0];
    return { x: x0, y: cota(x0, z0, body), z: z0, depth: 0.04, fx: f[0], fz: f[1], sx: g[0], sz: g[1] };
  }
  function fan(out, pts) {
    for (let i = 1; i < pts.length - 1; i++) out.push(pts[0], pts[i], pts[i + 1]);
  }
  function celula(c0, c1, c2, c3, body, out) {
    const m = (c0.wet ? 1 : 0) | (c1.wet ? 2 : 0) | (c2.wet ? 4 : 0) | (c3.wet ? 8 : 0);
    if (!m) return;
    const P = c => cheio(c, body);
    const E = (a, b) => cruza(a, b, body);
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
  function eixoRio(body, step) {
    const pts = body.spline;
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const n = Math.max(1, Math.round(len / step));
      const tx = (bx - ax) / len, tz = (bz - az) / len;
      for (let k = 0; k < n; k++) {
        const t = k / n;
        out.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, nx: -tz, nz: tx });
      }
    }
    const ult = pts[pts.length - 1], prev = out[out.length - 1];
    out.push({ x: ult[0], z: ult[1], nx: prev.nx, nz: prev.nz });
    return out;
  }
  function malharRio(body, banda, bucket) {
    const mul = banda <= 0 ? 1 : banda === 1 ? 2.4 : 4.6;
    const step = (banda <= 0 ? 0.18 : 0.36) * mul;
    const half = body.halfW || 6;
    const eixo = eixoRio(body, step);
    const cols = Math.max(2, Math.round((half * 2) / step));
    const gw = cols + 1;
    const grid = new Array(eixo.length * gw);
    for (let j = 0; j < eixo.length; j++) {
      const e = eixo[j];
      for (let i = 0; i <= cols; i++) {
        const off = (i / cols * 2 - 1) * half;
        grid[j * gw + i] = canto(e.x + e.nx * off, e.z + e.nz * off, body);
      }
    }
    const out = [];
    const longo = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const partir = (c0, c1, c2, c3) => {
      if (Math.max(longo(c0, c1), longo(c1, c2), longo(c2, c3), longo(c3, c0)) <= 0.55) {
        celula(c0, c1, c2, c3, body, out);
        return;
      }
      const mid = (a, b) => canto((a.x + b.x) * 0.5, (a.z + b.z) * 0.5, body);
      const m01 = mid(c0, c1), m12 = mid(c1, c2), m23 = mid(c2, c3), m30 = mid(c3, c0), mm = mid(m01, m23);
      celula(c0, m01, mm, m30, body, out);
      celula(m01, c1, m12, mm, body, out);
      celula(mm, m12, c2, m23, body, out);
      celula(m30, mm, m23, c3, body, out);
    };
    for (let j = 0; j < eixo.length - 1; j++) for (let i = 0; i < cols; i++) {
      const a = j * gw + i;
      partir(grid[a], grid[a + 1], grid[a + 1 + gw], grid[a + gw]);
    }
    const opt = optDe(body);
    const dePe = (a, b, c) => {
      const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
      const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
      const ny = uz * vx - ux * vz;
      const nl = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
      return nl > 0.004 && Math.abs(ny) / nl > 0.96;
    };
    const bocaRio = body.spline[body.spline.length - 1];
    const lagoRio = lagoDoRio(body);
    for (let t = 0; t < out.length; t += 3) {
      if (!dePe(out[t], out[t + 1], out[t + 2])) continue;
      const A = out[t], B = out[t + 1], C = out[t + 2];
      const cx = (A.x + B.x + C.x) / 3, cz = (A.z + B.z + C.z) / 3;
      const distB = Math.hypot(cx - bocaRio[0], cz - bocaRio[1]);
      const perto = distB < 70 || (lagoRio && dentro(cx, cz, lagoRio));
      const optUso = perto && lagoRio ? optDe(lagoRio) : opt;
      const key = perto ? body.id + ':boca' : body.id;
      let slot = bucket.get(key);
      if (!slot) bucket.set(key, slot = { id: perto && lagoRio ? lagoRio.id : body.id, opt: optUso, verts: [], rio: !perto });
      if (perto && lagoRio) {
        const solda = (v) => {
          const d = Math.hypot(v.x - bocaRio[0], v.z - bocaRio[1]);
          const u = Math.max(0, Math.min(1, (d - 4) / 18));
          const k = u * u * (3 - 2 * u);
          v.y = lagoRio.level * (1 - k) + v.y * k;
          v.fx *= 0.05 + 0.95 * k;
          v.fz *= 0.05 + 0.95 * k;
        };
        solda(A); solda(B); solda(C);
      }
      slot.verts.push(A, B, C);
    }
    body.tris = out.length / 3;
    body.step = step;
    body.band = banda;
  }
  function malharCorpo(body, banda, bucket) {
    if (body.kind === 'river' && body.spline && body.spline.length > 1 && declive.has(body.id)) {
      malharRio(body, banda, bucket);
      return;
    }
    let step = passoMalha(body, banda);
    const box = limites(body, step);
    let cols = Math.max(1, Math.ceil((box.x1 - box.x0) / step));
    let rows = Math.max(1, Math.ceil((box.z1 - box.z0) / step));
    while (cols * rows > (body.kind === 'river' ? 110000 : 42000) && step < 6) {
      step *= 1.35;
      cols = Math.max(1, Math.ceil((box.x1 - box.x0) / step));
      rows = Math.max(1, Math.ceil((box.z1 - box.z0) / step));
    }
    const x0 = box.x0, z0 = box.z0, gw = cols + 1;
    const grid = new Array(gw * (rows + 1));
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      grid[j * gw + i] = canto(x0 + i * step, z0 + j * step, body);
    }
    const out = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const a = j * gw + i;
      celula(grid[a], grid[a + 1], grid[a + 1 + gw], grid[a + gw], body, out);
    }
    const opt = optDe(body);
    for (let t = 0; t < out.length; t += 3) {
      const key = body.id;
      let slot = bucket.get(key);
      if (!slot) bucket.set(key, slot = { id: body.id, opt, verts: [], rio: false });
      slot.verts.push(out[t], out[t + 1], out[t + 2]);
    }
    body.tris = out.length / 3;
    body.step = step;
    body.band = banda;
  }
  function geoDe(verts, opt) {
    const n = verts.length;
    const pos = new Float32Array(n * 3), depth = new Float32Array(n), flow = new Float32Array(n * 2), col = new Float32Array(n * 3), o = new Float32Array(n * 4), slope = new Float32Array(n * 2);
    const fw = opt.flow;
    for (let i = 0; i < n; i++) {
      const v = verts[i];
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      depth[i] = v.depth; flow[i * 2] = v.fx * fw; flow[i * 2 + 1] = v.fz * fw;
      col[i * 3] = opt.clarity; col[i * 3 + 1] = 0; col[i * 3 + 2] = 0;
      o[i * 4] = opt.wave; o[i * 4 + 1] = opt.length; o[i * 4 + 2] = opt.turbidity; o[i * 4 + 3] = opt.milk;
      slope[i * 2] = v.sx || 0; slope[i * 2 + 1] = v.sz || 0;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
    g.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
    g.setAttribute('aTint', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aOpt', new THREE.BufferAttribute(o, 4));
    g.setAttribute('aSlope', new THREE.BufferAttribute(slope, 2));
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
  let matRio = null;
  function materialRio() {
    if (!matRio) {
      matRio = mat.clone();
      matRio.uniforms = mat.uniforms;
      matRio.depthWrite = true;
    }
    return matRio;
  }
  function publicarMalhas(bucket) {
    limparMalhas();
    for (const slot of bucket.values()) {
      if (!slot.verts.length) continue;
      const mesh = new THREE.Mesh(geoDe(slot.verts, slot.opt), slot.rio ? materialRio() : mat);
      mesh.name = 'wb:' + slot.id;
      mesh.userData.bodyId = slot.id;
      mesh.renderOrder = 4;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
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
      if (Hq(x, z) < cota(x, z, body) - 0.05) cells.push([x, z]);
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
  let ignorarSync = false;
  function sincronizarLimites(ix0, ix1, iz0, iz1) {
    if (!state.ready || !state.bodies.length) return false;
    const x0 = X0 + ix0 * CS, x1 = X0 + ix1 * CS, z0 = Z0 + iz0 * CS, z1 = Z0 + iz1 * CS;
    let mexe = false;
    for (let i = 0; i < state.bodies.length; i++) {
      const box = limites(state.bodies[i], CS);
      if (box.x1 < x0 || box.x0 > x1 || box.z1 < z0 || box.z0 > z1) continue;
      mexe = true;
      break;
    }
    if (!mexe) return false;
    malhar();
    return true;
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
    ignorarSync = true;
    try { terrenoAtualizarRegiao(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1); }
    finally { ignorarSync = false; }
  }
  function garantirNiveisDistintos() {
    const rios = state.bodies.filter(b => b.kind === 'river' && typeof b.levelOffset === 'number');
    const lagos = state.bodies.filter(b => b.kind !== 'river');
    for (let i = 0; i < rios.length; i++) for (let j = 0; j < lagos.length; j++) {
      if (declive.has(rios[i].id)) continue;
      if (Math.abs(rios[i].level - lagos[j].level) < 0.18) rios[i].level = Math.round((lagos[j].level + 0.42) * 100) / 100;
    }
  }
  function umidadeMargem() {
    const bodies = state.bodies;
    if (!bodies.length) return;
    if (!optica.margemEl) {
      optica.margemEl = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
      optica.margemEx = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
      optica.margemSp = [];
      for (let i = 0; i < 6; i++) optica.margemSp.push(new THREE.Vector2());
      optica.margemHalf = { value: 0 };
      optica.margemSpN = { value: 0 };
    }
    for (let i = 0; i < 3; i++) {
      optica.margemEl[i].set(0, 0, 0, 0);
      optica.margemEx[i].set(0, 0, 0, 0);
    }
    let ei = 0;
    optica.margemHalf.value = 0;
    optica.margemSpN.value = 0;
    for (let b = 0; b < bodies.length; b++) {
      const body = bodies[b];
      if (body.kind === 'river' && body.spline && body.spline.length > 1) {
        const n = Math.min(6, body.spline.length);
        for (let i = 0; i < n; i++) optica.margemSp[i].set(body.spline[i][0], body.spline[i][1]);
        optica.margemSpN.value = n;
        optica.margemHalf.value = body.halfW || 6;
      } else if (body.center && ei < 3) {
        optica.margemEl[ei].set(body.center[0], body.center[1], body.rx || 20, body.rz || body.rx || 20);
        const ex = (body.exclusions || [])[0];
        if (ex && ex.shape !== 'box') {
          const cx = ex.x != null ? ex.x : (ex.center ? ex.center[0] : 0);
          const cz = ex.z != null ? ex.z : (ex.center ? ex.center[1] : 0);
          optica.margemEx[ei].set(cx, cz, ex.rx || 4, ex.rz || ex.rx || 4);
        }
        ei++;
      }
    }
    ligarUmidade();
    ligarCapim();
  }
  function ligarCapim() {
    if (optica.capimOk || typeof scene === 'undefined' || !optica.margemEl) return;
    let material = null;
    scene.traverse(obj => {
      if (material || obj.name !== 'capim rasteiro' || !obj.material) return;
      material = obj.material;
    });
    if (!material || material.userData.margemCapim) return;
    const anterior = material.onBeforeCompile;
    const chave = material.customProgramCacheKey ? material.customProgramCacheKey() : 'capim';
    material.customProgramCacheKey = () => chave + ':margem-capim';
    material.onBeforeCompile = function (shader, renderizador) {
      if (anterior) anterior.call(this, shader, renderizador);
      const marca = 'diffuseColor.a*=1.0-smoothstep(faixaCapim.x,faixaCapim.y,distanciaCapim);';
      let gancho = marca;
      if (shader.fragmentShader.indexOf(marca) < 0) {
        gancho = '#include <alphatest_fragment>';
        if (shader.fragmentShader.indexOf(gancho) < 0) return;
      }
      shader.uniforms.uMargaEl = { value: optica.margemEl };
      shader.uniforms.uMargaEx = { value: optica.margemEx };
      shader.uniforms.uMargaSp = { value: optica.margemSp };
      shader.uniforms.uMargaHalf = optica.margemHalf;
      shader.uniforms.uMargaSpN = optica.margemSpN;
      shader.vertexShader = 'varying vec2 wbCapimXZ;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        #ifdef USE_INSTANCING
          wbCapimXZ = instanceMatrix[3].xz;
        #else
          wbCapimXZ = vec2(0.0);
        #endif
        #include <project_vertex>`);
      shader.fragmentShader = `
        varying vec2 wbCapimXZ;
        uniform vec4 uMargaEl[3];
        uniform vec4 uMargaEx[3];
        uniform vec2 uMargaSp[6];
        uniform float uMargaHalf;
        uniform float uMargaSpN;
        float wbSeg(vec2 p, vec2 a, vec2 b) {
          vec2 pa = p - a, ba = b - a;
          float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
          return length(pa - ba * h);
        }
        float wbMargem(vec2 p) {
          float d = 80.0;
          for (int i = 0; i < 3; i++) {
            if (uMargaEl[i].z > 0.5) {
              vec2 q = (p - uMargaEl[i].xy) / uMargaEl[i].zw;
              float ed = (length(q) - 1.0) * min(uMargaEl[i].z, uMargaEl[i].w);
              if (uMargaEx[i].z > 0.5) {
                vec2 qx = (p - uMargaEx[i].xy) / max(uMargaEx[i].zw, vec2(0.5));
                if (dot(qx, qx) < 1.0) ed = (1.0 - length(qx)) * min(uMargaEx[i].z, uMargaEx[i].w);
              }
              d = min(d, ed);
            }
          }
          if (uMargaHalf > 0.5 && uMargaSpN > 1.0) {
            float rd = 80.0;
            rd = min(rd, wbSeg(p, uMargaSp[0], uMargaSp[1]));
            if (uMargaSpN > 2.0) rd = min(rd, wbSeg(p, uMargaSp[1], uMargaSp[2]));
            if (uMargaSpN > 3.0) rd = min(rd, wbSeg(p, uMargaSp[2], uMargaSp[3]));
            if (uMargaSpN > 4.0) rd = min(rd, wbSeg(p, uMargaSp[3], uMargaSp[4]));
            if (uMargaSpN > 5.0) rd = min(rd, wbSeg(p, uMargaSp[4], uMargaSp[5]));
            d = min(d, rd - uMargaHalf);
          }
          return d;
        }
      ` + shader.fragmentShader.replace(gancho, gancho + `
        float md = wbMargem(wbCapimXZ);
        float um = step(0.0, md) * (1.0 - smoothstep(0.05, 2.0, md));
        if (um > 0.12) diffuseColor.a = 0.0;
        diffuseColor.rgb *= mix(1.0, 0.4, um);`);
    };
    material.userData.margemCapim = true;
    material.needsUpdate = true;
    optica.capimOk = true;
  }
  function ligarUmidade() {
    if (typeof TERRAIN === 'undefined' || !TERRAIN.tiles || !TERRAIN.tiles.length) return;
    const material = TERRAIN.tiles[0].mesh && TERRAIN.tiles[0].mesh.material;
    if (!material || material.userData.margemBorda) return;
    const anterior = material.onBeforeCompile;
    const chave = material.customProgramCacheKey ? material.customProgramCacheKey() : '';
    material.customProgramCacheKey = () => chave + ':margem-borda2';
    material.onBeforeCompile = function (shader, renderizador) {
      if (anterior) anterior.call(this, shader, renderizador);
      shader.uniforms.uMargaEl = { value: optica.margemEl };
      shader.uniforms.uMargaEx = { value: optica.margemEx };
      shader.uniforms.uMargaSp = { value: optica.margemSp };
      shader.uniforms.uMargaHalf = optica.margemHalf;
      shader.uniforms.uMargaSpN = optica.margemSpN;
      shader.fragmentShader = `
        uniform vec4 uMargaEl[3];
        uniform vec4 uMargaEx[3];
        uniform vec2 uMargaSp[6];
        uniform float uMargaHalf;
        uniform float uMargaSpN;
        float wbSeg(vec2 p, vec2 a, vec2 b) {
          vec2 pa = p - a, ba = b - a;
          float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
          return length(pa - ba * h);
        }
        float wbMargem(vec2 p) {
          float d = 80.0;
          for (int i = 0; i < 3; i++) {
            if (uMargaEl[i].z > 0.5) {
              vec2 q = (p - uMargaEl[i].xy) / uMargaEl[i].zw;
              float ed = (length(q) - 1.0) * min(uMargaEl[i].z, uMargaEl[i].w);
              if (uMargaEx[i].z > 0.5) {
                vec2 qx = (p - uMargaEx[i].xy) / max(uMargaEx[i].zw, vec2(0.5));
                if (dot(qx, qx) < 1.0) ed = (1.0 - length(qx)) * min(uMargaEx[i].z, uMargaEx[i].w);
              }
              d = min(d, ed);
            }
          }
          if (uMargaHalf > 0.5 && uMargaSpN > 1.0) {
            float rd = 80.0;
            rd = min(rd, wbSeg(p, uMargaSp[0], uMargaSp[1]));
            if (uMargaSpN > 2.0) rd = min(rd, wbSeg(p, uMargaSp[1], uMargaSp[2]));
            if (uMargaSpN > 3.0) rd = min(rd, wbSeg(p, uMargaSp[2], uMargaSp[3]));
            if (uMargaSpN > 4.0) rd = min(rd, wbSeg(p, uMargaSp[3], uMargaSp[4]));
            if (uMargaSpN > 5.0) rd = min(rd, wbSeg(p, uMargaSp[4], uMargaSp[5]));
            d = min(d, rd - uMargaHalf);
          }
          return d;
        }
      ` + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', `
        float md = wbMargem(sandWorld.xz);
        float um = step(0.0, md) * (1.0 - smoothstep(0.05, 2.0, md));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.22, 0.26, 0.16), um);
        roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.16), um);
        #include <lights_physical_fragment>`);
    };
    material.userData.margemBorda = true;
    material.needsUpdate = true;
  }
  function cobrirLabio() {
    const p = parBoca();
    if (!p) return null;
    const boca = p.boca, yA = p.yA, rio = p.rio;
    const alcance = 22;
    const ix0b = Math.round((boca[0] - alcance - X0) / CS), ix1b = Math.round((boca[0] + alcance - X0) / CS);
    const iz0b = Math.round((boca[1] - alcance - Z0) / CS), iz1b = Math.round((boca[1] + alcance - Z0) / CS);
    let ix0 = 1e9, ix1 = -1e9, iz0 = 1e9, iz1 = -1e9, n = 0;
    for (let iz = iz0b; iz <= iz1b; iz++) for (let ix = ix0b; ix <= ix1b; ix++) {
      if (ix < 2 || iz < 2 || ix >= NX - 1 || iz >= NZ - 1) continue;
      const x = X0 + ix * CS, z = Z0 + iz * CS;
      if (!cunhaBoca(x, z)) continue;
      const i = iz * W1 + ix;
      const h = HG[i];
      if (h <= yA - 0.06 || h > yA + 1.8) continue;
      if (distSpline(x, z, rio.spline).d < (rio.halfW || 6) * 0.35) continue;
      if (!baseHG.has(i)) baseHG.set(i, h);
      const fundo = yA - 1.35;
      if (h > fundo) HG[i] = fundo;
      if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
      if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
      n++;
    }
    const camx = 86.43, camz = 2039.36;
    const ixL0 = Math.round((camx - 14 - X0) / CS), ixL1 = Math.round((camx + 6 - X0) / CS);
    const izL0 = Math.round((camz - 6 - Z0) / CS), izL1 = Math.round((camz + 14 - Z0) / CS);
    for (let pass = 0; pass < 2; pass++) {
      for (let iz = izL0; iz <= izL1; iz++) for (let ix = ixL0; ix <= ixL1; ix++) {
        if (ix < 2 || iz < 2 || ix >= NX - 1 || iz >= NZ - 1) continue;
        const x = X0 + ix * CS, z = Z0 + iz * CS;
        if (!beiraEsq(x, z)) continue;
        const i = iz * W1 + ix;
        const h = HG[i];
        if (h <= yA - 0.06 || h > yA + 2.0) continue;
        if (distSpline(x, z, rio.spline).d < (rio.halfW || 6) * 0.35) continue;
        let toca = false;
        for (let nz = -1; nz <= 1 && !toca; nz++) for (let nx = -1; nx <= 1; nx++) {
          if (!nx && !nz) continue;
          if (HG[i + nz * W1 + nx] < yA - 0.08) toca = true;
        }
        if (!toca) continue;
        if (!baseHG.has(i)) baseHG.set(i, h);
        const fundoE = yA - 1.35;
        if (h > fundoE) HG[i] = fundoE;
        if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
        if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
        n++;
      }
    }
    const raio = 36;
    const ixR0 = Math.round((boca[0] - raio - X0) / CS), ixR1 = Math.round((boca[0] + raio - X0) / CS);
    const izR0 = Math.round((boca[1] - raio - Z0) / CS), izR1 = Math.round((boca[1] + raio - Z0) / CS);
    for (let iz = izR0; iz <= izR1; iz++) for (let ix = ixR0; ix <= ixR1; ix++) {
      if (ix < 2 || iz < 2 || ix >= NX - 1 || iz >= NZ - 1) continue;
      const x = X0 + ix * CS, z = Z0 + iz * CS;
      const dx = x - boca[0], dz = z - boca[1];
      const dist = Math.hypot(dx, dz);
      if (dist > raio) continue;
      if (!dentro(x, z, p.lago) && !dentro(x, z, p.rio)) continue;
      const i = iz * W1 + ix;
      const h = HG[i];
      if (h <= yA - 1.2 || h > yA - 0.02) continue;
      const u = Math.max(0, Math.min(1, (dist - 22) / 14));
      const k = u * u * (3 - 2 * u);
      const piso = (yA - 1.35) * (1 - k) + h * k;
      if (h <= piso) continue;
      if (!baseHG.has(i)) baseHG.set(i, h);
      HG[i] = piso;
      if (ix < ix0) ix0 = ix; if (ix > ix1) ix1 = ix;
      if (iz < iz0) iz0 = iz; if (iz > iz1) iz1 = iz;
      n++;
    }
    return n ? { ix0, ix1, iz0, iz1 } : null;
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
      optDe(body);
      if (!(body.kind === 'river' && body.spline && body.spline.length > 1)) resolverNivel(body);
      if (body.band == null) body.band = 0;
      body.anchor = ancora(body);
      state.bodies.push(body);
    }
    for (let i = 0; i < state.bodies.length; i++) {
      const body = state.bodies[i];
      if (body.kind === 'river' && body.spline && body.spline.length > 1) montarDeclive(body);
    }
    if (recavar) garantirNiveisDistintos();
    if (recavar) {
      for (let i = 0; i < state.bodies.length; i++) {
        const reg = cavar(state.bodies[i]);
        if (reg) regs.push(reg);
      }
      const labio = cobrirLabio();
      if (labio) regs.push(labio);
    }
    if (recavar) atualizarTerreno(regs);
    malhar();
    umidadeMargem();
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
      wetCells: body.wetCells || 0,
      perfil: declive.has(body.id) ? declive.get(body.id).ys.slice() : null,
      step: body.step || 0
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
      optica: { modo: optica.modo || 'off', grab: mat.uniforms.uGrab.value, depth: mat.uniforms.uDepthOk.value, erro: optica.erro, sub: optica.sub || 0 }
    };
  }
  function levelAt(x, z) {
    const b = corpoEm(x, z);
    return b ? cota(x, z, b) : null;
  }
  function corpoEm(x, z) {
    let best = null, bestY = -1e9;
    for (let i = 0; i < state.bodies.length; i++) {
      const b = state.bodies[i];
      if (excluido(x, z, b)) continue;
      const yAgua = cota(x, z, b);
      if (Hq(x, z) >= yAgua - 0.05) continue;
      const cobre = dentro(x, z, b) || (b.center && b.kind !== 'river' && (cunhaBoca(x, z) || beiraEsq(x, z)));
      if (!cobre) continue;
      if (!best || yAgua > bestY) { best = b; bestY = yAgua; }
    }
    return best;
  }
  function degrau(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1e-4)));
    return t * t * (3 - 2 * t);
  }
  const ripple = { x: 0, z: 0, amp: 0, raio: 4.2 };
  function atualizarRipple() {
    ripple.amp = 0;
    if (typeof player === 'undefined' || !player || player.car) return;
    if (!corpoEm(player.x, player.z)) return;
    ripple.x = player.x;
    ripple.z = player.z;
    const v = Math.hypot(player.vx || 0, player.vz || 0);
    ripple.amp = Math.min(0.08, 0.06 + v * 0.003);
  }
  function rippleY(x, z) {
    if (ripple.amp < 0.001) return 0;
    const dx = x - ripple.x, dz = z - ripple.z, rd = Math.hypot(dx, dz);
    const aten = degrau(0.45, 1.05, rd) * (1 - degrau(2.6, Math.max(ripple.raio, 1.2), rd));
    const t = mat.uniforms.uWbTime.value;
    return Math.sin(rd * 2.1 - t * 2.2) * ripple.amp * aten;
  }
  function superficie(x, z) {
    const body = corpoEm(x, z);
    if (!body) return null;
    const flow = fluxo(x, z, body);
    const fw = body.opt ? body.opt.flow : (body.kind === 'river' ? 1 : 0.16);
    flow[0] *= fw; flow[1] *= fw;
    const fl = Math.hypot(flow[0], flow[1]);
    const river = Math.max(0, Math.min(1, fl * 3));
    const wind = mat.uniforms.uWind.value;
    const wsp = Math.hypot(wind.x, wind.y);
    let wx = 0.86, wz = -0.37;
    if (wsp > 0.15) { wx = wind.x / wsp; wz = wind.y / wsp; }
    const fx = fl > 0.04 ? flow[0] / fl : wx;
    const fz = fl > 0.04 ? flow[1] / fl : wz;
    let tx = wx * (1 - river) + fx * river;
    let tz = wz * (1 - river) + fz * river;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const sx = -tz, sz = tx;
    const n1x = tx * 0.86 + sx * 0.5, n1z = tz * 0.86 + sz * 0.5;
    const l1 = Math.hypot(n1x, n1z) || 1;
    const d1x = (n1x / l1) * (1 - river * 0.72) + tx * river * 0.72;
    const d1z = (n1z / l1) * (1 - river * 0.72) + tz * river * 0.72;
    const ld1 = Math.hypot(d1x, d1z) || 1;
    const n2x = tx * 0.78 - sx * 0.42, n2z = tz * 0.78 - sz * 0.42;
    const l2 = Math.hypot(n2x, n2z) || 1;
    const d2x = (n2x / l2) * (1 - river * 0.72) + tx * river * 0.72;
    const d2z = (n2z / l2) * (1 - river * 0.72) + tz * river * 0.72;
    const ld2 = Math.hypot(d2x, d2z) || 1;
    const gust = Math.max(0.4, Math.min(1.25, wsp / 5.5));
    const pace = 0.9 + (1.35 - 0.9) * Math.max(0, Math.min(1, wsp / 9));
    const wave = body.opt ? body.opt.wave : 1;
    const kS = body.opt ? body.opt.length : 1;
    const ampK = (1 + (0.38 - 1) * river) * gust * wave;
    const k0 = 1.12 * kS, k1 = 2.05 * kS, k2 = 3.35 * kS;
    const A0 = 0.09 * ampK, A1 = 0.048 * ampK, A2 = 0.022 * ampK;
    const t = mat.uniforms.uWbTime.value;
    const w0 = Math.sqrt(9.81 * k0) * pace;
    const w1 = Math.sqrt(9.81 * k1) * pace;
    const w2 = Math.sqrt(9.81 * k2) * pace;
    const ph0 = k0 * (tx * x + tz * z) - w0 * t;
    const ph1 = k1 * (d1x / ld1 * x + d1z / ld1 * z) - w1 * t;
    const ph2 = k2 * (d2x / ld2 * x + d2z / ld2 * z) - w2 * t;
    const base = cota(x, z, body);
    const depth = Math.max(0, base - Hq(x, z));
    const damp = degrau(0.02, 0.38, depth);
    const y = base + (A0 * Math.sin(ph0) + A1 * Math.sin(ph1) + A2 * Math.sin(ph2)) * damp + rippleY(x, z);
    return { y: y, level: base, depth: depth, id: body.id };
  }
  function flutua(quem, dt, chao) {
    if (!quem || quem.car) return false;
    atualizarRipple();
    const s = superficie(quem.x, quem.z);
    if (!s) return false;
    const alvo = Math.max(chao, s.y - 1.18);
    if (quem.y > alvo + 0.4 && (quem.vy || 0) > 0.4) return true;
    const k = 1 - Math.exp(-Math.max(0.016, dt || 0.016) / 0.2);
    quem.y += (alvo - quem.y) * k;
    if (Math.abs(quem.y - alvo) < 0.08) quem.vy = 0;
    else if ((quem.vy || 0) < 0) quem.vy *= 0.25;
    return true;
  }
  function atualizarPostes(cam) {
    const u = mat.uniforms;
    const slots = [u.uLamp0.value, u.uLamp1.value, u.uLamp2.value, u.uLamp3.value];
    for (let i = 0; i < slots.length; i++) slots[i].set(0, 0, 0, 0);
    if (!cam || typeof StreetLights === 'undefined' || !StreetLights.fixas || typeof sunDir === 'undefined' || sunDir.y > 0.08) return;
    const best = [];
    const lista = StreetLights.fixas;
    for (let i = 0; i < lista.length; i++) {
      const p = lista[i];
      if (!p || p[3]) continue;
      const d = Math.hypot(p[0] - cam.position.x, p[2] - cam.position.z);
      if (d < 64) best.push([d, p]);
    }
    best.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < slots.length && i < best.length; i++) {
      const p = best[i][1];
      slots[i].set(p[0], p[1], p[2], Math.max(0, 1 - best[i][0] / 64));
    }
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
    atualizarRipple();
    u.uRipple.value.set(ripple.x, ripple.z, ripple.amp, ripple.raio);
    if (mergulho() > 0.02 && typeof setCameraNear === 'function') setCameraNear(0.08);
    if (!optica.capimOk) ligarCapim();
    if (typeof Env !== 'undefined' && Env.windMean) {
      const w = Env.windMean();
      u.uWind.value.set(w.x || 0, w.z || 0);
    }
    u.uCameraPos.value.copy(cam.position);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    if (typeof POST !== 'undefined') u.uLinear.value = POST.linear ? 1 : 0;
    if (typeof sunDir !== 'undefined') u.uSunDir.value.copy(sunDir);
    atualizarPostes(cam);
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
  function objetosDoCorpo() {
    const lista = [];
    if (typeof player === 'undefined' || !player) return lista;
    if (player.mesh) lista.push(player.mesh);
    if (player.actor && player.actor.group) lista.push(player.actor.group);
    return lista;
  }
  function esconderCorpo() {
    const objs = objetosDoCorpo();
    const vis = [];
    for (let i = 0; i < objs.length; i++) { vis.push(objs[i].visible); objs[i].visible = false; }
    return { objs: objs, vis: vis };
  }
  function mostrarCorpo(corpo) {
    if (!corpo) return;
    for (let i = 0; i < corpo.objs.length; i++) corpo.objs[i].visible = corpo.vis[i];
  }
  function desenharCorpo(render, corpo) {
    if (!corpo) return;
    mostrarCorpo(corpo);
    const prevClear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(POST.rt);
    render(scene, camera);
    renderer.autoClear = prevClear;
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, ps.__webglFramebuffer);
    renderer.setRenderTarget(null);
    renderer.setRenderTarget(src);
    return err === gl.NO_ERROR;
  }
  function comporAgua(render, corpo) {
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
    desenharCorpo(render, corpo);
    root.visible = true;
    for (let i = 0; i < state.tiles.length; i++) state.tiles[i].mesh.visible = true;
    root.updateMatrixWorld(true);
    const prevClear = renderer.autoClear;
    renderer.autoClear = false;
    render(root, camera);
    renderer.autoClear = prevClear;
    root.visible = false;
    try { submergir(render, src, dst, depthOk); }
    catch (e) { optica.erro = String(e && e.message || e); }
  }
  function suave01(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  }
  function mergulho() {
    const w = levelAt(camera.position.x, camera.position.z);
    if (w == null) return 0;
    return suave01(0.02, 0.22, w - camera.position.y);
  }
  function naLamina() {
    const w = levelAt(camera.position.x, camera.position.z);
    if (w == null) return false;
    return camera.position.y < w + 0.12;
  }
  function garantirComposta(src) {
    const g = optica.composta;
    if (g && g.width === src.width && g.height === src.height) return g;
    if (g) g.dispose();
    const n = new THREE.WebGLRenderTarget(src.width, src.height, { depthBuffer: false, stencilBuffer: false });
    n.texture.minFilter = n.texture.magFilter = THREE.NearestFilter;
    n.texture.generateMipmaps = false;
    optica.composta = n;
    return n;
  }
  function blitCor(src, dst) {
    const gl = renderer.getContext();
    if (!gl || !gl.blitFramebuffer) return false;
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
    gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    const err = gl.getError();
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, ps.__webglFramebuffer);
    renderer.setRenderTarget(null);
    renderer.setRenderTarget(src);
    return err === gl.NO_ERROR;
  }
  function garantirSub() {
    if (optica.subScene) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    optica.subMat = new THREE.ShaderMaterial({
      name: 'water-body-sub',
      uniforms: {
        uComp: { value: null },
        uBed: { value: null },
        uDepth: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uNear: { value: 0.5 },
        uFar: { value: 7000 },
        uDive: { value: 0 },
        uWaterY: { value: 0 },
        uCamPos: { value: new THREE.Vector3() },
        uWbTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.4) },
        uLinear: { value: 1 },
        uResolution: { value: new THREE.Vector2(1, 1) }
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        precision highp float;
        varying vec2 vUv;
        uniform sampler2D uComp;
        uniform sampler2D uBed;
        uniform sampler2D uDepth;
        uniform mat4 uInvProj;
        uniform mat4 uCamWorld;
        uniform float uNear;
        uniform float uFar;
        uniform float uDive;
        uniform float uWaterY;
        uniform vec3 uCamPos;
        uniform float uWbTime;
        uniform vec3 uSunDir;
        uniform float uLinear;
        uniform vec2 uResolution;
        float wbCaustic(vec2 p) {
          vec2 q = p + vec2(sin(p.y * 1.35 + uWbTime * 0.33), cos(p.x * 1.1 - uWbTime * 0.27)) * 0.48;
          float a = sin(q.x * 1.85 + q.y * 0.7 + uWbTime * 0.4);
          float b = sin(-q.x * 0.85 + q.y * 1.7 - uWbTime * 0.31);
          float ra = pow(max(0.0, 1.0 - abs(a)), 1.85);
          float rb = pow(max(0.0, 1.0 - abs(b)), 1.85);
          return clamp(ra * 0.62 + rb * 0.62, 0.0, 1.0);
        }
        void main() {
          vec2 uv = vUv;
          float z = texture2D(uDepth, uv).r;
          vec3 plain = texture2D(uComp, uv).rgb;
          vec3 world;
          float rayLen;
          if (z > 0.998) {
            vec4 clip = vec4(uv * 2.0 - 1.0, 1.0, 1.0);
            vec4 view = uInvProj * clip;
            view /= max(abs(view.w), 1e-4);
            world = (uCamWorld * view).xyz;
            rayLen = 40.0;
          } else {
            vec4 clip = vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
            vec4 view = uInvProj * clip;
            view /= max(abs(view.w), 1e-4);
            world = (uCamWorld * view).xyz;
            rayLen = length(world - uCamPos);
          }
          vec3 ray = world - uCamPos;
          float rdY = ray.y / max(length(ray), 1e-3);
          float path = rayLen;
          if (rdY > 0.001) {
            float tExit = (uWaterY - uCamPos.y) / rdY;
            path = clamp(tExit, 0.0, rayLen);
          }
          path = clamp(path, 0.0, 12.0);
          float wet;
          float absorb;
          vec4 nClip = uInvProj * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
          vec4 fClip = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
          nClip /= max(abs(nClip.w), 1e-4);
          fClip /= max(abs(fClip.w), 1e-4);
          float pitch = normalize((uCamWorld * vec4(fClip.xyz - nClip.xyz, 0.0)).xyz).y;
          bool fundo = uCamPos.y < uWaterY - 0.2;
          if (fundo) {
            wet = uDive * smoothstep(0.05, 1.35, path);
            absorb = path;
          } else {
            float underLen = 0.0;
            if (rdY > 0.0008) {
              if (uCamPos.y < uWaterY) underLen = clamp((uWaterY - uCamPos.y) / rdY, 0.0, rayLen);
            } else if (rdY < -0.0008) {
              float tIn = (uWaterY - uCamPos.y) / rdY;
              if (tIn < rayLen) underLen = rayLen - max(tIn, 0.0);
            } else if (uCamPos.y < uWaterY) {
              underLen = rayLen;
            }
            float parte = clamp(underLen / max(rayLen, 0.4), 0.0, 1.0);
            wet = smoothstep(0.06, -0.18, pitch) * smoothstep(0.0, 0.22, parte);
            absorb = min(clamp(underLen, 0.0, 6.0), mix(0.3, 4.2, smoothstep(0.05, -0.2, pitch)));
          }
          if (wet < 0.001) { gl_FragColor = vec4(plain, 1.0); return; }
          float sobe = (!fundo && pitch < 0.0) ? clamp((-pitch) / 1.05 + 0.045, 0.0, 0.55) : 0.0;
          vec3 acima = texture2D(uComp, clamp(uv + vec2(0.0, sobe), vec2(0.002), vec2(0.998))).rgb;
          vec2 wob = vec2(sin(uv.y * 46.0 + uWbTime * 1.3), cos(uv.x * 40.0 - uWbTime * 1.1)) * 0.006 * wet;
          vec3 base = fundo ? texture2D(uComp, clamp(uv + wob, vec2(0.002), vec2(0.998))).rgb : texture2D(uBed, clamp(uv + wob, vec2(0.002), vec2(0.998))).rgb;
          vec3 T = exp(-(fundo ? vec3(0.055, 0.038, 0.16) : vec3(0.035, 0.025, 0.07)) * absorb);
          vec3 fogC = fundo ? vec3(0.025, 0.04, 0.02) : vec3(0.06, 0.13, 0.045);
          vec3 leito = max(base * 1.2 + vec3(0.06, 0.09, 0.025), vec3(0.18, 0.26, 0.09));
          vec3 veiled = leito * T + fogC * (1.0 - T);
          vec3 col = mix(leito, veiled, fundo ? wet : 0.32);
          if (z < 0.998 && world.y < uWaterY + 0.05) {
            float sunUp = smoothstep(0.0, 0.16, uSunDir.y);
            float cau = wbCaustic(world.xz * 2.35);
            vec3 cauLight = uLinear > 0.5 ? vec3(1.12, 0.9, 0.48) : vec3(0.95, 0.78, 0.5);
            float ganhoCau = fundo ? 0.85 : 0.08;
            col += cauLight * cau * sunUp * exp(-(fundo ? path : absorb) * 0.1) * (fundo ? wet : 1.0) * ganhoCau;
          }
          if (!fundo) col = mix(acima, col, wet);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, optica.subMat);
    mesh.frustumCulled = false;
    optica.subScene = new THREE.Scene();
    optica.subScene.add(mesh);
    optica.subCam = new THREE.Camera();
  }
  function submergir(render, src, grab, depthOk) {
    const dive = mergulho();
    optica.sub = dive;
    if ((dive < 0.001 && !naLamina()) || !depthOk || !grab.depthTexture) return;
    const dst = garantirComposta(src);
    if (!blitCor(src, dst)) return;
    garantirSub();
    const u = optica.subMat.uniforms;
    camera.updateMatrixWorld();
    u.uComp.value = dst.texture;
    u.uBed.value = grab.texture;
    u.uDepth.value = grab.depthTexture;
    u.uInvProj.value.copy(camera.projectionMatrix).invert();
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uDive.value = dive;
    u.uWaterY.value = levelAt(camera.position.x, camera.position.z) || 0;
    u.uCamPos.value.copy(camera.position);
    u.uWbTime.value = mat.uniforms.uWbTime.value;
    u.uSunDir.value.copy(mat.uniforms.uSunDir.value);
    u.uLinear.value = mat.uniforms.uLinear.value;
    u.uResolution.value.set(src.width, src.height);
    const prevClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(src);
    render(optica.subScene, optica.subCam);
    renderer.autoClear = prevClear;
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
        const esconder = !feito && s === scene && alvo === POST.rt;
        const corpo = esconder ? esconderCorpo() : null;
        let out;
        try {
          out = render(s, c);
          if (esconder) {
            feito = true;
            dentro = true;
            try { comporAgua(render, corpo); }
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
        } finally {
          mostrarCorpo(corpo);
        }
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
      if (typeof OCEAN2_ON !== 'undefined' && OCEAN2_ON && typeof oceanBilinear === 'function' && typeof waterBodyData !== 'undefined') {
        const b = oceanBilinear(waterBodyData, x, z);
        if (b >= 0 && b < 0.35) return Hq(x, z) - 8;
      }
      return prevLvl(x, z);
    };
  }
  if (typeof terrenoAtualizarRegiao === 'function') {
    const prevTerreno = terrenoAtualizarRegiao;
    terrenoAtualizarRegiao = function (ix0, ix1, iz0, iz1) {
      const r = prevTerreno.apply(this, arguments);
      if (!ignorarSync) {
        try { sincronizarLimites(ix0, ix1, iz0, iz1); }
        catch (e) { console.warn('WaterBodies limites', e); }
      }
      return r;
    };
  }

  return {
    mount, aplicar, tick, levelAt, superficie, flutua, estado, malhas,
    get ready() { return state.ready; },
    get lakes() { return estado().lakes; },
    get rivers() { return estado().rivers; },
    get connectivity() { return state.connectivity; },
    get root() { return root; }
  };
})(); } catch (e) { console.error('WaterBodies init', e && e.stack || e); }
