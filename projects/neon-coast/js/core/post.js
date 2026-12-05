/* NEON COAST — Pós-processamento leve (inspirado no Proper Shaders: SMAA/CAS, SimulateHDR, bloom) + resolução dinâmica.
   A cena é desenhada numa textura em escala variável (sobe e desce sozinha para manter ~60 fps) e um único passe final aplica:
   anti-aliasing (FXAA), nitidez, exposição/contraste/saturação, tom filmico suave, bloom barato (1/4 da resolução), vinheta e ruído anti-banding.
   Sem MSAA (que pesa muito em placas integradas).

   HDR REAL (POST.hdr): com WebGL2 + EXT_color_buffer_float/half_float (ou WebGL1 com half float + linear), o render target da cena e os do bloom são
   RGBA16F (HalfFloatType): valores > 1 (luz solar forte, emissivos, brilhos especulares) sobrevivem até o passe final. A cena continua "display-referred"
   (sem tonemap nos materiais): o passe final aplica antes de tudo o fator de auto-exposição e um ombro suave por canal (identidade até 0,85; acima disso
   comprime para < 1), de modo que o dia comum fica praticamente igual ao do render 8 bits e só os brilhos acima de 1 mudam (rolloff em vez de corte seco,
   e mais energia no bloom). Sem suporte (ou com `?nohdr=1`) cai sozinho para UnsignedByteType, como antes; nesse caso a auto-exposição também fica desligada.

   AUTO-EXPOSIÇÃO HÍBRIDA (POST.ae): a exposição principal continua SINTÉTICA, por elevação do sol (Atmos.autoExposure, já aplicada no domo/fog em sky.js).
   Aqui a luminância média logarítmica da cena (HDR) é medida na GPU, sem readPixels: 64x64 (log da luma) -> 16x16 -> 4x4 -> 1x1, e adaptada no tempo
   (ping-pong 1x1, "olho": a luminância percebida sobe rápido e desce devagar). Dela sai apenas uma CORREÇÃO suave e limitada (POST.aeMin..aeMax, força
   POST.aeStrength, com zona morta ao redor da luminância típica) para túneis, interiores e ambientes escuros/claros demais, sem exposição dupla.
   Medida a cada 2 quadros. `?noae=1` desliga. */
'use strict';
/* ---- fog direcional por pixel: hook global de onBeforeCompile ----
   sky.js (quando a atmosfera está ligada) preenche FOGDIR.uniforms e sobrescreve os chunks fog_* do THREE. Aqui só garantimos que TODO material com fog
   receba esses uniforms no onBeforeCompile, inclusive os que definem onBeforeCompile próprio (terreno, folhagem, água, veículos): a função deles roda
   primeiro, intacta, e depois injetamos os uniforms. Sem uniforms (FOGDIR.uniforms===null, `?noatm=1`) nada muda. A chave de cache do programa continua
   derivada da função do material (customProgramCacheKey). */
const FOGDIR = { on: false, uniforms: null };
if (!/[?&]noatm=1/.test(location.search)) (function () {
  const MP = THREE.Material.prototype, base = Object.getOwnPropertyDescriptor(MP, 'onBeforeCompile');
  if (!base || typeof base.value !== 'function' || !base.configurable) return;
  const injetar = (mat, shader) => {
    const f = FOGDIR.uniforms, u = shader && shader.uniforms; if (!f || !u || !mat || !mat.fog) return;
    for (const k in f) u[k] = f[k];
  };
  const global = function (shader) { injetar(this, shader); };
  Object.defineProperty(MP, 'onBeforeCompile', {
    configurable: true,
    get() { return this._fdW || global; },
    set(f) {
      if (f && f._fdUser) f = f._fdUser;                       // atribuição de um wrapper (ex.: copiar de outro material): desembrulha
      if (typeof f !== 'function') { this._fdUser = null; this._fdW = null; return; }
      this._fdUser = f;
      const w = function (shader, renderer) { f.call(this, shader, renderer); injetar(this, shader); }; w._fdUser = f; this._fdW = w;
    }
  });
  MP.customProgramCacheKey = function () { return this._fdUser ? this._fdUser.toString() + '|fd' : 'fd'; };
})();
const POST = {
  enabled: true, scale: 1, minScale: 0.5, maxScale: 1, bloom: true, shadows: true,
  rt: null, bloomA: null, bloomB: null, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene: new THREE.Scene(),
  ft: 16.7, acc: 0, n: 0, cool: 0, warmup: 2.5,
  hdr: false,                                   // render targets em half float (valores > 1 chegam ao passe final)
  ae: false, aeStrength: 0.6, aeMin: 0.75, aeMax: 1.4,   // correção de auto-exposição (só com hdr): força e limites do fator
  aeKey: 0.20, aeBand: 1.3,                     // centro (média geométrica) e meia-largura (em ln) da zona morta: L entre ~0,054 e ~0,73 (noite aberta..céu de dia) não corrige nada; só túnel/interior (abaixo) ou claro demais (acima)
  aeUp: 0.45, aeDown: 1.8                       // constantes de tempo (s): luminância percebida subindo (rápido) / descendo (devagar)
};
const POST_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
POST.mFinal = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, tBloom: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uNight: { value: 0 }, uBloom: { value: 0.2 }, uTime: { value: 0 }, uAim: { value: 0 }, tAE: { value: null }, uHdr: { value: 0 }, uAEOn: { value: 0 } },
  vertexShader: POST_VERT,
  fragmentShader: `
    precision highp float; varying vec2 vUv; uniform sampler2D tScene, tBloom, tAE; uniform vec2 uTexel; uniform float uNight, uBloom, uTime, uAim, uHdr, uAEOn;
    float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
    // HDR: ombro suave por canal (identidade até K, assíntota em 1); toda amostra da cena já entra com a correção de auto-exposição aplicada
    float gExp = 1.0;
    vec3 shoulder(vec3 x){ const float K = 0.85; return min(x, vec3(K)) + (1.0 - K) * (1.0 - exp(-max(x - K, 0.0) / (1.0 - K))); }
    vec4 fetchS(vec2 p){ vec4 s = texture2D(tScene, p); s.rgb *= gExp; if (uHdr > 0.5) s.rgb = shoulder(s.rgb); return s; }
    void main(){
      gExp = mix(1.0, texture2D(tAE, vec2(0.5)).g, uAEOn);
      vec2 uv = vUv, t = uTexel;
      vec3 rgbM = fetchS(uv).rgb, rgbNW = fetchS(uv + vec2(-1.0, -1.0) * t).rgb, rgbNE = fetchS(uv + vec2(1.0, -1.0) * t).rgb,
           rgbSW = fetchS(uv + vec2(-1.0, 1.0) * t).rgb, rgbSE = fetchS(uv + vec2(1.0, 1.0) * t).rgb;
      float lM = luma(rgbM), lNW = luma(rgbNW), lNE = luma(rgbNE), lSW = luma(rgbSW), lSE = luma(rgbSE);
      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
      float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0), rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
      dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * t;
      vec3 a = 0.5 * (fetchS(uv + dir * (1.0 / 3.0 - 0.5)).rgb + fetchS(uv + dir * (2.0 / 3.0 - 0.5)).rgb);
      vec3 b = a * 0.5 + 0.25 * (fetchS(uv + dir * -0.5).rgb + fetchS(uv + dir * 0.5).rgb);
      float lB = luma(b); vec3 c = (lB < lMin || lB > lMax) ? a : b;
      // nitidez leve (CAS simplificado) com as amostras que já temos
      vec3 blur = (rgbNW + rgbNE + rgbSW + rgbSE) * 0.25; c += (c - blur) * 0.22;
      // bloom
      c += texture2D(tBloom, uv).rgb * uBloom * gExp;
      // exposição / contraste / saturação (dia e noite) e tom filmico suave
      c *= mix(1.04, 1.0, uNight); c = (c - 0.5) * mix(1.06, 1.12, uNight) + 0.5; float l = luma(c); c = mix(vec3(l), c, 1.16);
      c = mix(c, aces(max(c, 0.0) * 1.05), 0.4);
      // vinheta (mais forte ao mirar) e dithering
      vec2 q = uv - 0.5; float v = 1.0 - dot(q, q) * (0.55 + uAim * 0.5); c *= clamp(v, 0.0, 1.0);
      float n = fract(sin(dot(uv * 1000.0 + uTime, vec2(12.9898, 78.233))) * 43758.5453); c += (n - 0.5) / 255.0;
      gl_FragColor = vec4(c, 1.0);
    }`,
  depthTest: false, depthWrite: false
});
Object.assign(POST.mFinal.uniforms, {
  tDepth: { value: null }, uWorldFromClip: { value: new THREE.Matrix4() },
  uEye: { value: new THREE.Vector3() }, uMist: { value: 0 }, uMistBase: { value: 0 },
  uMistColor: { value: new THREE.Color() }
});
POST.mFinal.fragmentShader = POST.mFinal.fragmentShader
  .replace('    float luma', `    uniform sampler2D tDepth;
    uniform mat4 uWorldFromClip;
    uniform vec3 uEye, uMistColor;
    uniform float uMist, uMistBase;
    float lowMist(vec2 uv){
      float z=texture2D(tDepth,uv).r;
      vec4 world=uWorldFromClip*vec4(uv*2.0-1.0,z*2.0-1.0,1.0);
      vec3 ray=world.xyz/world.w-uEye;
      float distance=min(length(ray),620.0);
      vec3 direction=normalize(ray);
      float density=0.0;
      for(int i=0;i<5;i++){
        vec3 point=uEye+direction*distance*(float(i)+.5)/5.0;
        float height=max(0.0,point.y-uMistBase);
        float drift=sin(dot(point.xz,vec2(.014,.011)))*sin(dot(point.xz,vec2(-.009,.019)));
        density+=exp(-height/10.0)*(1.0+drift*.19);
      }
      return 1.0-exp(-uMist*distance*density*.20);
    }
    float luma`)
  .replace('      // exposição', '      if(uMist>0.0)c=mix(c,uMistColor,lowMist(uv));\n      // exposição');
POST.mBright = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uHdr: { value: 0 } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel; uniform float uHdr;
    // com HDR cada amostra é limitada (um pixel de sol não vira vaga-lume no blur) e a média também; sem HDR os valores já são <= 1 e nada muda
    vec3 S(vec2 p){ vec3 c = texture2D(tScene, p).rgb; return uHdr > 0.5 ? min(c, vec3(8.0)) : c; }
    void main(){ vec3 c = S(vUv + vec2(-1.0, -1.0) * uTexel) + S(vUv + vec2(1.0, -1.0) * uTexel) + S(vUv + vec2(-1.0, 1.0) * uTexel) + S(vUv + vec2(1.0, 1.0) * uTexel); c *= 0.25;
      if (uHdr > 0.5) c = min(c, vec3(2.0));
      float l = dot(c, vec3(0.299, 0.587, 0.114)); gl_FragColor = vec4(c * smoothstep(0.62, 0.95, l), 1.0); }`, depthTest: false, depthWrite: false
});
/* auto-exposição: 1) log da luma em 64x64 (9 amostras bilineares por texel, espalhadas), 2) caixa 4x4 (64->16->4), 3) média final + adaptação temporal.
   O canal R guarda ln(luminância) (half float aceita negativos); o passe de adaptação escreve (ln L adaptada, fator de correção, L adaptada). */
POST.mLum = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, uStep: { value: new THREE.Vector2(1 / 192, 1 / 192) } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uStep;
    float lg(vec2 p){ vec3 c = texture2D(tScene, p).rgb; return log(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.002, 16.0)); }
    void main(){ float s = 0.0; for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += lg(vUv + vec2(float(i), float(j)) * uStep);
      gl_FragColor = vec4(s / 9.0, 0.0, 0.0, 1.0); }`, depthTest: false, depthWrite: false
});
POST.mDown = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, uTexel: { value: new THREE.Vector2(1 / 64, 1 / 64) } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel;
    void main(){ float v = texture2D(tScene, vUv + vec2(-1.0, -1.0) * uTexel).r + texture2D(tScene, vUv + vec2(1.0, -1.0) * uTexel).r + texture2D(tScene, vUv + vec2(-1.0, 1.0) * uTexel).r + texture2D(tScene, vUv + vec2(1.0, 1.0) * uTexel).r;
      gl_FragColor = vec4(v * 0.25, 0.0, 0.0, 1.0); }`, depthTest: false, depthWrite: false
});
POST.mAdapt = new THREE.ShaderMaterial({
  uniforms: { tLum: { value: null }, tPrev: { value: null }, uTexel: { value: new THREE.Vector2(1 / 4, 1 / 4) }, uDt: { value: 0.03 }, uInit: { value: 1 },
    uKey: { value: 0.2 }, uBand: { value: 1.3 }, uStr: { value: 0.6 }, uMin: { value: 0.75 }, uMax: { value: 1.4 }, uUp: { value: 0.45 }, uDown: { value: 1.8 } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tLum, tPrev; uniform vec2 uTexel;
    uniform float uDt, uInit, uKey, uBand, uStr, uMin, uMax, uUp, uDown;
    void main(){
      float m = (texture2D(tLum, vec2(0.5) + vec2(-1.0, -1.0) * uTexel).r + texture2D(tLum, vec2(0.5) + vec2(1.0, -1.0) * uTexel).r + texture2D(tLum, vec2(0.5) + vec2(-1.0, 1.0) * uTexel).r + texture2D(tLum, vec2(0.5) + vec2(1.0, 1.0) * uTexel).r) * 0.25;
      float cur = uInit > 0.5 ? m : texture2D(tPrev, vec2(0.5)).r;
      float d = m - cur;
      cur += d * (1.0 - exp(-uDt / (d > 0.0 ? uUp : uDown)));
      float dev = cur - log(uKey), s = sign(dev) * max(abs(dev) - uBand, 0.0);   // zona morta: luminância normal não corrige nada
      gl_FragColor = vec4(cur, clamp(exp(-s * uStr), uMin, uMax), exp(cur), 1.0);
    }`, depthTest: false, depthWrite: false
});
POST.mBlur = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uDir;
    void main(){ vec3 c = texture2D(tScene, vUv).rgb * 0.2270270270 + (texture2D(tScene, vUv + uDir * 1.3846153846).rgb + texture2D(tScene, vUv - uDir * 1.3846153846).rgb) * 0.3162162162 + (texture2D(tScene, vUv + uDir * 3.2307692308).rgb + texture2D(tScene, vUv - uDir * 3.2307692308).rgb) * 0.0702702703; gl_FragColor = vec4(c, 1.0); }`, depthTest: false, depthWrite: false
});
renderer.shadowMap.autoUpdate = false; POST.st = 0;
POST.tri = new THREE.Mesh(new THREE.BufferGeometry(), POST.mFinal); POST.tri.frustumCulled = false;
POST.tri.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); POST.tri.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
POST.scene.add(POST.tri);

/* HDR: tenta criar um RT half float com depth e confere o framebuffer; qualquer falha => 8 bits (comportamento antigo) */
function postDetectHDR() {
  POST.hdr = false;
  if (/[?&]nohdr=1/.test(location.search)) return;
  try {
    const gl = renderer.getContext(); let ok;
    if (renderer.capabilities.isWebGL2) ok = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    else ok = !!(gl.getExtension('OES_texture_half_float') && gl.getExtension('OES_texture_half_float_linear') && gl.getExtension('EXT_color_buffer_half_float'));
    if (!ok) return;
    const t = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: false });
    if (renderer.capabilities.isWebGL2 || renderer.extensions.has('WEBGL_depth_texture')) t.depthTexture = new THREE.DepthTexture(16, 16, THREE.UnsignedIntType);
    renderer.setRenderTarget(t);
    const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    renderer.setRenderTarget(null); t.dispose();
    POST.hdr = st === gl.FRAMEBUFFER_COMPLETE;
  } catch (e) { POST.hdr = false; try { renderer.setRenderTarget(null); } catch (e2) {} }
}
/* cadeia de medição da auto-exposição (RTs pequenos, half float; criados uma vez) */
function postAEInit() {
  if (POST._ae) return true;
  try {
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
    POST._ae = { r64: new THREE.WebGLRenderTarget(64, 64, o), r16: new THREE.WebGLRenderTarget(16, 16, o), r4: new THREE.WebGLRenderTarget(4, 4, o),
      p: [new THREE.WebGLRenderTarget(1, 1, o), new THREE.WebGLRenderTarget(1, 1, o)], i: 0, init: true, skip: 0, dt: 0, t: 0 };
    return true;
  } catch (e) { POST._ae = null; return false; }
}
function postResize() {
  const w = renderer.domElement.width, h = renderer.domElement.height; if (!w || !h) return;
  if (!POST._hdrTested) { POST._hdrTested = true; postDetectHDR(); POST.ae = POST.hdr && !/[?&]noae=1/.test(location.search) && postAEInit(); }
  const sw = Math.max(64, Math.round(w * POST.scale)), sh = Math.max(64, Math.round(h * POST.scale)), opt = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: true, stencilBuffer: false, type: POST.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType };
  if (POST.rt) POST.rt.dispose();
  POST.rt = new THREE.WebGLRenderTarget(sw, sh, opt);
  if (renderer.capabilities.isWebGL2 || renderer.extensions.has('WEBGL_depth_texture')) {
    POST.rt.depthTexture = new THREE.DepthTexture(sw, sh, THREE.UnsignedIntType);
  }
  const bw = Math.max(32, sw >> 2), bh = Math.max(32, sh >> 2), bo = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, format: THREE.RGBAFormat, depthBuffer: false, type: POST.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType };
  if (POST.bloomA) { POST.bloomA.dispose(); POST.bloomB.dispose(); }
  POST.bloomA = new THREE.WebGLRenderTarget(bw, bh, bo); POST.bloomB = new THREE.WebGLRenderTarget(bw, bh, bo);
  POST.mFinal.uniforms.uTexel.value.set(1 / sw, 1 / sh);
}
function postPass(mat, target) { POST.tri.material = mat; renderer.setRenderTarget(target); renderer.render(POST.scene, POST.cam); }
/* auto-exposição: mede a luminância média (log) da cena HDR a cada 2 quadros, sem readPixels, e adapta no tempo; o passe final lê o fator (canal G) */
function postMeasure() {
  const u = POST.mFinal.uniforms, A = POST._ae, now = performance.now();
  if (!POST.ae || !A || !POST.hdr) { u.uAEOn.value = 0; return; }
  A.dt = Math.min(0.25, A.dt + Math.max(0, (now - (A.t || now)) / 1000)); A.t = now;
  if ((A.skip = (A.skip + 1) % 2) !== 0 && !A.init) { u.uAEOn.value = 1; return; }
  const m = POST.mDown.uniforms, a = POST.mAdapt.uniforms;
  POST.mLum.uniforms.tScene.value = POST.rt.texture; postPass(POST.mLum, A.r64);
  m.tScene.value = A.r64.texture; m.uTexel.value.set(1 / 64, 1 / 64); postPass(POST.mDown, A.r16);
  m.tScene.value = A.r16.texture; m.uTexel.value.set(1 / 16, 1 / 16); postPass(POST.mDown, A.r4);
  a.tLum.value = A.r4.texture; a.tPrev.value = A.p[A.i].texture; a.uDt.value = Math.max(0.001, A.dt); a.uInit.value = A.init ? 1 : 0;
  a.uKey.value = POST.aeKey; a.uBand.value = POST.aeBand; a.uStr.value = POST.aeStrength; a.uMin.value = POST.aeMin; a.uMax.value = POST.aeMax; a.uUp.value = POST.aeUp; a.uDown.value = POST.aeDown;
  A.i ^= 1; postPass(POST.mAdapt, A.p[A.i]); A.init = false; A.dt = 0;
  u.tAE.value = A.p[A.i].texture; u.uAEOn.value = 1;
}
/* substitui renderer.render(scene, camera) */
function postRender(aim) {
  const mist=typeof climaMapa==='undefined' ? null : climaMapa.neblina;
  if (!POST.enabled || !POST.rt) {
    if (!mist?.densidade) { renderer.render(scene, camera); return; }
    const fog=scene.fog, previousFar=fog.far, previousNear=fog.near, previousColor=fog.color.clone();
    const density=mist.densidade*Math.exp(-Math.max(0,camera.position.y-mist.altura)/12);
    fog.far=Math.min(previousFar,4/Math.max(density,.0001));
    fog.near=Math.min(previousNear,fog.far*.13);
    fog.color.lerp(mist.cor,Math.min(1,density*100));
    renderer.render(scene,camera);
    fog.far=previousFar;fog.near=previousNear;fog.color.copy(previousColor);
    return;
  }
  const u = POST.mFinal.uniforms;
  // o mapa de sombras é refeito a cada 2 quadros (metade do custo; ninguém percebe) e a cada 3 se o jogo estiver apertado
  POST.st = (POST.st + 1) % (POST.ft > 22 ? 3 : 2); renderer.shadowMap.needsUpdate = POST.st === 0;
  renderer.setRenderTarget(POST.rt); renderer.render(scene, camera);
  postMeasure();
  u.uHdr.value = POST.hdr ? 1 : 0; POST.mBright.uniforms.uHdr.value = u.uHdr.value;
  u.uMist.value=POST.rt.depthTexture ? (mist?.densidade || 0) : 0;
  if(u.uMist.value>0){
    u.tDepth.value=POST.rt.depthTexture;
    u.uWorldFromClip.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
    u.uEye.value.copy(camera.position);
    u.uMistBase.value=mist.altura;
    u.uMistColor.value.copy(mist.cor);
  }
  const doBloom = POST.bloom && POST.scale > 0.62;
  if (doBloom) {
    const bw = POST.bloomA.width, bh = POST.bloomA.height;
    POST.mBright.uniforms.tScene.value = POST.rt.texture; POST.mBright.uniforms.uTexel.value.set(1 / POST.rt.width, 1 / POST.rt.height); postPass(POST.mBright, POST.bloomA);
    POST.mBlur.uniforms.tScene.value = POST.bloomA.texture; POST.mBlur.uniforms.uDir.value.set(1 / bw, 0); postPass(POST.mBlur, POST.bloomB);
    POST.mBlur.uniforms.tScene.value = POST.bloomB.texture; POST.mBlur.uniforms.uDir.value.set(0, 1 / bh); postPass(POST.mBlur, POST.bloomA);
    u.tBloom.value = POST.bloomA.texture;
  } else u.tBloom.value = POST.rt.texture;
  u.tScene.value = POST.rt.texture; u.uBloom.value = doBloom ? lerp(0.22, 0.75, typeof nightF === 'number' ? nightF : 0) : 0; u.uNight.value = typeof nightF === 'number' ? nightF : 0;
  u.uTime.value = (performance.now() % 1000) / 1000; u.uAim.value = aim ? 1 : 0;
  postPass(POST.mFinal, null);
}
/* resolução dinâmica: mantém ~60 fps sem o jogador mexer em nada */
function adaptResolution(rawMs) {
  if (rawMs > 250 || rawMs <= 0) return;
  POST.warmup -= rawMs / 1000; if (POST.warmup > 0) return;                       // ignora o início (compilação de shaders, carregamento)
  POST.acc += rawMs; POST.n++;
  if (POST.acc < 900 || POST.n < 12) return;
  const avg = POST.acc / POST.n; POST.acc = 0; POST.n = 0; POST.ft = avg; POST.cool -= 1;
  let s = POST.scale;
  if (avg > 19.5 && s > POST.minScale) s = Math.max(POST.minScale, s - (avg > 30 ? 0.14 : 0.07));
  else if (avg < 14.2 && s < POST.maxScale && POST.cool <= 0) s = Math.min(POST.maxScale, s + 0.04);
  if (avg > 26 && s <= POST.minScale + 0.01 && POST.shadows) { POST.shadows = false; sunLight.castShadow = false; }
  if (Math.abs(s - POST.scale) > 0.001) { POST.scale = s; POST.cool = 4; postResize(); }
}
postResize();
