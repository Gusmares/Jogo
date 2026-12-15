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
   Medida a cada 2 quadros. `?noae=1` desliga.

   ===================== DESENHO FINAL: O QUE É FÍSICO E O QUE É APROXIMAÇÃO =====================
   PIPELINE (POST.linear, padrão LIGADO; `?linear=0` volta ao pipeline antigo, `?linear=1` força — inclusive no editor, onde o padrão é desligado porque o visor de animação
   desenha direto no canvas sem este passe). Exige HDR (half float) e a atmosfera (sem `?nohdr=1`/`?noatm=1`); sem isso cai sozinho no modo antigo, idêntico ao de antes.
     cena -> RT RGBA16F em radiância LINEAR exposta (pode passar de 1) -> [auto-exposição] -> ACES completo -> sRGB -> acabamento de exibição (contraste/saturação/vinheta/ruído).
   FÍSICO / CORRETO NO MODO LINEAR
     - iluminação, mistura de fog, FXAA, bloom e névoa baixa acontecem em luz linear; o ACES + sRGB só no fim (rolloff de brilhos em vez de corte seco, crepúsculo e luzes noturnas
       com halo, disco solar HDR, auto-exposição medindo a luminância LINEAR média e multiplicando a radiância antes do tonemap, como uma câmera);
     - o céu (domo de sky.js) e o fog direcional vêm da MESMA LUT de espalhamento (atmosphere.js, marcha de raios de espalhamento com 16 passos) já em radiância exposta; o excesso que o
       ACES cortaria (brilho perto do sol) sobrevive em uma segunda tabela (uFdHdr) e alimenta o bloom;
     - o fog tem névoa de altura exponencial integrada no raio (fórmula fechada) e interpolação da cor do céu por azimute relativo ao sol em UNIFORMS (14 vec3, zero samplers).
   APROXIMAÇÃO (honesto)
     - NADA no conteúdo foi autorado em luz linear (cores, texturas, luzes e patches de shader do projeto são valores "de exibição"). A conversão é central: o albedo já montado
       (diffuseColor, com uniform/mapa/cor de vértice/patches) e a emissão passam por sRGB->linear UMA vez (polinômio, erro < 1%) logo antes da iluminação (ponto de ancoragem
       alphatest/emissivemap do three r128; postLinearizar). Texturas que já eram sRGBEncoding ficam "decodificadas duas vezes" de propósito: reproduz o brilho que o jogo sempre teve;
     - as LUZES legadas são traduzidas só durante o desenho da cena (postLightsLinear): céu/ambiente I^g; sol/lua (I+céu)^g - céu^g (casa o lado em sombra E o iluminado de uma superfície
       lambertiana com o resultado antigo); pontuais/spot I^g; cores de luz c^g (sol/lua g=1,21). g = 2,2, fator de calibração POST.lightDay/lightNight. Isso NÃO é fotometria: é um
       mapeamento para que a aparência diurna fique próxima da antiga (luminância média do quadro dentro de ~±7%) com o ganho de faixa dinâmica por cima;
     - nuvens, chuva, tornado, poeira, lua e estrelas são emissores "de exibição": a saída é reexpandida por fdUnDisp (inverso do ACES+sRGB), então ficam como antes, sem HDR próprio;
     - a água mistura cores de céu/espuma de exibição via FDC() (water.js); o brilho "pérola" de tinta de veículo (vehicle-look.js) e o brilho molhado do terreno ainda somam valores de
       exibição depois da iluminação (efeito pequeno, não convertidos);
     - o fog do modo antigo continua sendo a cor "de exibição"; no linear ele é convertido com fdUnDisp (+ o excesso HDR), não calculado em radiância pura;
     - o ACES é um ajuste analítico (Narkowicz), o bloom é um blur gaussiano em 1/4 de resolução com limiar suave (POST.bloomKnee), o FXAA detecta bordas em luma comprimida (c/(1+c)).
   O que NÃO muda com `?linear=0`: tudo abaixo do passe final é o código antigo (fog por pixel, HDR half float e auto-exposição híbrida descritos acima continuam valendo). */
'use strict';
/* ---- fog direcional por pixel: hook global de onBeforeCompile ----
   sky.js (quando a atmosfera está ligada) preenche FOGDIR.uniforms e sobrescreve os chunks fog_* do THREE. Aqui só garantimos que TODO material com fog
   receba esses uniforms no onBeforeCompile, inclusive os que definem onBeforeCompile próprio (terreno, folhagem, água, veículos): a função deles roda
   primeiro, intacta, e depois injetamos os uniforms. Sem uniforms (FOGDIR.uniforms===null, `?noatm=1`) nada muda. A chave de cache do programa continua
   derivada da função do material (customProgramCacheKey). */
/* Névoa de altura (sky.js preenche os uniforms vivos uFdHeightK / uFdHeightBase): K = heightK + densidade_da_neblina_do_clima * heightMist (1/m, na altura da base), queda exponencial heightFall (1/m). heightK = 0 desliga. */
const FOGDIR = { on: false, uniforms: null, heightK: 0.00022, heightMist: 0.12, heightFall: 0.016 };
if (!/[?&]noatm=1/.test(location.search)) (function () {
  const MP = THREE.Material.prototype, base = Object.getOwnPropertyDescriptor(MP, 'onBeforeCompile');
  if (!base || typeof base.value !== 'function' || !base.configurable) return;
  const injetar = (mat, shader, rend) => {
    if (!shader || !mat) return;
    if (POST.linear && rend === renderer) postLinearizar(mat, shader);
    if (typeof StreetLights !== 'undefined' && rend === renderer) StreetLights.shader(mat, shader);   // luz dos postes (js/world/street-lights.js)
    const f = FOGDIR.uniforms, u = shader.uniforms; if (!f || !u || !mat.fog) return;
    for (const k in f) u[k] = f[k];
  };
  const global = function (shader, rend) { injetar(this, shader, rend); };
  Object.defineProperty(MP, 'onBeforeCompile', {
    configurable: true,
    get() { return this._fdW || global; },
    set(f) {
      if (f && f._fdUser) f = f._fdUser;                       // atribuição de um wrapper (ex.: copiar de outro material): desembrulha
      if (typeof f !== 'function') { this._fdUser = null; this._fdW = null; return; }
      this._fdUser = f;
      const w = function (shader, rend) { f.call(this, shader, rend); injetar(this, shader, rend); }; w._fdUser = f; this._fdW = w;
    }
  });
  MP.customProgramCacheKey = function () { return this._fdUser ? this._fdUser.toString() + '|fd' : 'fd'; };
})();
/* ---- PIPELINE LINEAR (POST.linear): GLSL comum + linearização central dos materiais ----
   Em modo linear a cena é desenhada em radiância linear exposta (half float) e só o passe final faz ACES + sRGB. Como nada na cena foi autorado em luz linear, a conversão
   é feita de forma CENTRAL e só nos programas do renderer principal: (1) o albedo (diffuseColor, já montado em valores "de exibição" por uniform/mapa/cor de vértice/patches) e a emissão
   passam por sRGB->linear UMA vez, antes da iluminação; normal/roughness/data não são tocados; (2) ShaderMaterials "display-referred" (nuvens, poeira, chuva...) têm a saída reexpandida por fdUnDisp (inverso do ACES+sRGB do passe final: aparência igual à antiga). */
const FD_GLSL = `
vec3 fdLin( vec3 x ){ return x * ( x * ( x * 0.305306011 + 0.682171111 ) + 0.012522878 ); }          // sRGB -> linear (polinômio, erro < 1%)
vec3 fdAcesInv( vec3 y ){ y = clamp( y, 0.0, 0.985 ); vec3 a = 2.43 * y - 2.51, b = 0.59 * y - 0.03, c = 0.14 * y; return ( - b - sqrt( max( b * b - 4.0 * a * c, 0.0 ) ) ) / ( 2.0 * a ); }   // inverso do ACES (Narkowicz)
vec3 fdUnDisp( vec3 d ){ return fdAcesInv( fdLin( clamp( d, 0.0, 1.0 ) ) ); }                       // valor de EXIBIÇÃO (sRGB pós-ACES) -> radiância linear que o passe final converte de volta nele
`;
function postLinearizar(mat, shader) {
  if (mat.userData && mat.userData.fdSkip) return;   // materiais dos próprios passes de pós-processamento
  let f = shader.fragmentShader; if (typeof f !== 'string' || f.indexOf('#define FD_LINEAR') >= 0) return;
  const NL = String.fromCharCode(10), AT = '#include <alphatest_fragment>', EM = '#include <emissivemap_fragment>';
  let achou = false;
  /* Tudo que monta diffuseColor (uniform, 'map' sRGB ou não, cor de vértice, patches de terreno/pavimento/folhagem...) segue EXATAMENTE como antes, em valores "de exibição";
     a conversão para linear acontece UMA vez, depois de montado (ponto comum a todos os materiais lit/unlit do three r128). Idem para a emissão. */
  if (f.indexOf(AT) >= 0) { f = f.replace(AT, 'diffuseColor.rgb = fdLin( diffuseColor.rgb );' + NL + AT); achou = true; }
  if (f.indexOf(EM) >= 0) f = f.replace(EM, EM + NL + 'totalEmissiveRadiance = fdLin( totalEmissiveRadiance );');
  if (mat.isShaderMaterial && !(mat.userData && mat.userData.fdLinear) && !/diffuseColor|encodings_fragment/.test(f)) {   // emissor display-referred (nuvens, chuva, poeira...): reexpande a saída
    const i = f.lastIndexOf('}'); if (i > 0) f = f.slice(0, i) + '  gl_FragColor.rgb = fdUnDisp( gl_FragColor.rgb );' + NL + f.slice(i); achou = true;
  }
  if (!achou && !mat.isShaderMaterial) (POST.linearMiss = POST.linearMiss || []).push(mat.type + ':' + (mat.name || ''));   // diagnóstico: material sem ponto de ancoragem ficaria escuro
  shader.fragmentShader = '#define FD_LINEAR' + NL + FD_GLSL + f;
}
const POST = {
  enabled: true, scale: 1, minScale: 0.5, maxScale: 1, bloom: true, shadows: true,
  rt: null, bloomA: null, bloomB: null, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene: new THREE.Scene(),
  ft: 16.7, acc: 0, n: 0, cool: 0, warmup: 2.5,
  hdr: false,                                   // render targets em half float (valores > 1 chegam ao passe final)
  ae: false, aeStrength: 0.6, aeMin: 0.75, aeMax: 1.4,   // correção de auto-exposição (só com hdr): força e limites do fator
  aeKey: 0.20, aeBand: 1.3,                     // centro (média geométrica) e meia-largura (em ln) da zona morta: L entre ~0,054 e ~0,73 (noite aberta..céu de dia) não corrige nada; só túnel/interior (abaixo) ou claro demais (acima)
  aeUp: 0.45, aeDown: 1.8,                      // constantes de tempo (s): luminância percebida subindo (rápido) / descendo (devagar)
  linear: false, linearDefault: true,           // pipeline linear (ver cabeçalho): ?linear=1 força, ?linear=0 desliga; exige HDR + atmosfera
  sunDisc: 3.0,                                 // linear: multiplicador (em valor de cor, antes de sRGB->linear) do disco solar, para ser HDR
  gain: 1.0, lightGamma: 2.2, spotBoost: 1.0, lightDay: 0.7, lightNight: 1.0, sunTintGamma: 1.21,   // linear: ganho de exposição da cena antes do ACES; expoente que traduz as luzes legadas (display) para linear; reforço de luzes pontuais/spot
  ambDay: 2.5, ambNight: 6, pretos: 1,            // linear: reforço da luz do céu (sombra) de dia/noite; pretos: 1 = o contraste final preserva os tons escuros
  bloomKnee: [1.1, 3.6],                        // linear: limiar (luma linear exposta) do bloom: começa em [0] e vai a 100% em [1]
  aeKeyLin: 0.09, aeBandLin: 1.4,               // linear: centro e meia-largura (ln) da zona morta da auto-exposição, em luminância LINEAR exposta média: equivale à zona de exibição 0,054..0,73 do modo antigo
  /* Fase 5 — SAO barato + contato de tela (depth→mundo via uWorldFromClip; `?nossao=1` desliga).
     Raio/bias/fall em METROS (far=7000 mata Δz cru no buffer). 8+4 amostras, sem RT/noise asset. */
  ssao: !/[?&]nossao=1/.test(location.search),
  ssaoIntensity: 0.85, ssaoRadius: 0.65, ssaoBias: 0.04, ssaoFall: 0.85, ssaoFloor: 0.32,
  contact: true, contactRadius: 0.22, contactIntensity: 0.95, contactBias: 0.02, contactFall: 0.35
};
const POST_VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
POST.mFinal = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, tBloom: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uNight: { value: 0 }, uBloom: { value: 0.2 }, uTime: { value: 0 }, uAim: { value: 0 }, tAE: { value: null }, uHdr: { value: 0 }, uAEOn: { value: 0 }, uLinear: { value: 0 }, uGain: { value: 1 }, uPretos: { value: 1 } },
  vertexShader: POST_VERT,
  fragmentShader: `
    precision highp float; varying vec2 vUv; uniform sampler2D tScene, tBloom, tAE; uniform vec2 uTexel; uniform float uNight, uBloom, uTime, uAim, uHdr, uAEOn, uLinear, uGain, uPretos;
    float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    float lumaA(vec3 c){ if (uLinear > 0.5) c = c / (1.0 + c); return luma(c); }   // detecção de borda do FXAA em valores comprimidos (HDR linear estoura o contraste)
    vec3 srgbOut(vec3 x){ x = max(x, vec3(0.0)); return mix(x * 12.92, 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, x)); }
    vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
    // HDR: ombro suave por canal (identidade até K, assíntota em 1); toda amostra da cena já entra com a correção de auto-exposição aplicada
    float gExp = 1.0;
    vec3 shoulder(vec3 x){ const float K = 0.85; return min(x, vec3(K)) + (1.0 - K) * (1.0 - exp(-max(x - K, 0.0) / (1.0 - K))); }
    vec4 fetchS(vec2 p){ vec4 s = texture2D(tScene, p); s.rgb *= gExp; if (uLinear < 0.5 && uHdr > 0.5) s.rgb = shoulder(s.rgb); return s; }
    void main(){
      gExp = mix(1.0, texture2D(tAE, vec2(0.5)).g, uAEOn);
      vec2 uv = vUv, t = uTexel;
      vec3 rgbM = fetchS(uv).rgb, rgbNW = fetchS(uv + vec2(-1.0, -1.0) * t).rgb, rgbNE = fetchS(uv + vec2(1.0, -1.0) * t).rgb,
           rgbSW = fetchS(uv + vec2(-1.0, 1.0) * t).rgb, rgbSE = fetchS(uv + vec2(1.0, 1.0) * t).rgb;
      float lM = lumaA(rgbM), lNW = lumaA(rgbNW), lNE = lumaA(rgbNE), lSW = lumaA(rgbSW), lSE = lumaA(rgbSE);
      float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
      float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0), rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
      dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * t;
      vec3 a = 0.5 * (fetchS(uv + dir * (1.0 / 3.0 - 0.5)).rgb + fetchS(uv + dir * (2.0 / 3.0 - 0.5)).rgb);
      vec3 b = a * 0.5 + 0.25 * (fetchS(uv + dir * -0.5).rgb + fetchS(uv + dir * 0.5).rgb);
      float lB = lumaA(b); vec3 c = (lB < lMin || lB > lMax) ? a : b;
      // nitidez leve (CAS simplificado) com as amostras que já temos
      vec3 blur = (rgbNW + rgbNE + rgbSW + rgbSE) * 0.25; c = max(c + (c - blur) * 0.22, 0.0);
      // bloom
      c += texture2D(tBloom, uv).rgb * uBloom * gExp;
      // exposição / contraste / saturação (dia e noite) e tom filmico suave
      if (uLinear > 0.5) {                       // linear: ganho -> ACES completo -> sRGB; depois só um toque de contraste/saturação em valores de exibição
        c = srgbOut(aces(max(c, 0.0) * uGain));
        c *= mix(1.04, 1.0, uNight);
        vec3 contraste = (c - 0.5) * (mix(1.06, 1.12, uNight) - 1.0); c += contraste * mix(vec3(1.0), smoothstep(vec3(0.0), vec3(0.35), c), uPretos);   // uPretos: o contraste não age nos tons escuros (a fórmula direta zerava tudo abaixo de ~0,05)
        float l = luma(c); c = max(mix(vec3(l), c, 1.14), 0.0);
      } else {
        c *= mix(1.04, 1.0, uNight); c = (c - 0.5) * mix(1.06, 1.12, uNight) + 0.5; float l = luma(c); c = mix(vec3(l), c, 1.16);
        c = mix(c, aces(max(c, 0.0) * 1.05), 0.4);
      }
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
  uMistColor: { value: new THREE.Color() },
  uSSAO: { value: 0 }, uSaoIntensity: { value: 0.85 }, uSaoRadius: { value: 0.65 },
  uSaoBias: { value: 0.04 }, uSaoFall: { value: 0.85 }, uSaoFloor: { value: 0.32 },
  uContact: { value: 0 }, uContactRadius: { value: 0.22 }, uContactIntensity: { value: 0.95 },
  uContactBias: { value: 0.02 }, uContactFall: { value: 0.35 }
});
POST.mFinal.fragmentShader = POST.mFinal.fragmentShader
  .replace('    float luma', `    ${FD_GLSL}
    uniform sampler2D tDepth;
    uniform mat4 uWorldFromClip;
    uniform vec3 uEye, uMistColor;
    uniform float uMist, uMistBase;
    uniform float uSSAO, uSaoIntensity, uSaoRadius, uSaoBias, uSaoFall, uSaoFloor;
    uniform float uContact, uContactRadius, uContactIntensity, uContactBias, uContactFall;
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
    /* SAO em metros: reconstrói mundo do depth (far alto mata Δz cru). Sem textura de noise — hash procedural. */
    vec3 worldFromDepth(vec2 uv, float z){
      vec4 w=uWorldFromClip*vec4(uv*2.0-1.0,z*2.0-1.0,1.0);
      return w.xyz/max(w.w,1e-5);
    }
    float hash21(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float worldAO(vec2 uv, vec3 pos, float eyeDist, float radiusM, float biasM, float fallM, float nInv, int nMax){
      float sum=0.0;
      float px=max(60.0, 180.0/max(eyeDist,1.0));
      float dither=hash21(uv*vec2(1024.0,768.0)+uTime)*6.2831853;
      for(int i=0;i<12;i++){
        if(i>=nMax) break;
        float a=(float(i)+0.5)*2.39996322972+dither;
        float r=sqrt((float(i)+0.5)*nInv);
        vec2 o=vec2(cos(a),sin(a))*r*radiusM*px*uTexel;
        vec2 suv=clamp(uv+o, vec2(0.002), vec2(0.998));
        float zs=texture2D(tDepth,suv).r;
        if(zs>=0.9995) continue;
        vec3 sp=worldFromDepth(suv,zs);
        float dist=distance(pos,sp);
        float closer=dot(pos-uEye,pos-uEye)-dot(sp-uEye,sp-uEye);
        float hit=smoothstep(biasM, biasM+fallM*0.45, closer);
        hit*=1.0-smoothstep(radiusM*0.35, max(fallM,radiusM), dist);
        sum+=hit;
      }
      return sum*nInv;
    }
    float screenAO(vec2 uv){
      float z=texture2D(tDepth,uv).r;
      if(z>=0.9995) return 1.0;
      vec3 pos=worldFromDepth(uv,z);
      float eyeDist=length(pos-uEye);
      if(eyeDist>48.0) return 1.0;
      float nearBoost=1.0-smoothstep(2.5, 18.0, eyeDist);
      float ao=worldAO(uv,pos,eyeDist,uSaoRadius,uSaoBias,uSaoFall,0.125,8);
      float contact=0.0;
      if(uContact>0.5) contact=worldAO(uv,pos,eyeDist,uContactRadius*(0.75+0.6*nearBoost),uContactBias,uContactFall,0.25,4);
      float dark=ao*uSaoIntensity + contact*uContactIntensity*mix(0.7, 1.35, nearBoost);
      return clamp(1.0-dark, uSaoFloor, 1.0);
    }
    float luma`)
  .replace('      // exposição', `      if(uSSAO>0.5){ float ao=screenAO(uv); c*=ao; }
      if(uMist>0.0)c=mix(c,uLinear>0.5?fdUnDisp(uMistColor):uMistColor,lowMist(uv));
      // exposição`);
POST.mBright = new THREE.ShaderMaterial({
  uniforms: { tScene: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) }, uHdr: { value: 0 }, uLinear: { value: 0 }, uKnee: { value: new THREE.Vector2(1.1, 3.6) } }, vertexShader: POST_VERT,
  fragmentShader: `precision highp float; varying vec2 vUv; uniform sampler2D tScene; uniform vec2 uTexel; uniform float uHdr, uLinear; uniform vec2 uKnee;
    // linear: amostras limitadas a 32 e média a 12 (luz linear exposta; o sol não vira vaga-lume), limiar suave em luma linear. Com HDR (não linear) cada amostra é limitada (um pixel de sol não vira vaga-lume no blur) e a média também; sem HDR os valores já são <= 1 e nada muda
    vec3 S(vec2 p){ vec3 c = texture2D(tScene, p).rgb; return uHdr > 0.5 ? min(c, vec3(uLinear > 0.5 ? 32.0 : 8.0)) : c; }
    void main(){ vec3 c = S(vUv + vec2(-1.0, -1.0) * uTexel) + S(vUv + vec2(1.0, -1.0) * uTexel) + S(vUv + vec2(-1.0, 1.0) * uTexel) + S(vUv + vec2(1.0, 1.0) * uTexel); c *= 0.25;
      if (uHdr > 0.5) c = min(c, vec3(uLinear > 0.5 ? 12.0 : 2.0));
      float l = dot(c, vec3(0.299, 0.587, 0.114)); gl_FragColor = vec4(c * (uLinear > 0.5 ? smoothstep(uKnee.x, uKnee.y, l) : smoothstep(0.62, 0.95, l)), 1.0); }`, depthTest: false, depthWrite: false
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
for (const m of [POST.mFinal, POST.mBright, POST.mLum, POST.mDown, POST.mAdapt, POST.mBlur]) m.userData.fdSkip = true;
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
  if (!POST._hdrTested) { POST._hdrTested = true; postDetectHDR(); postDetectLinear(); POST.ae = POST.hdr && !/[?&]noae=1/.test(location.search) && postAEInit(); }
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
  a.uKey.value = POST.linear ? POST.aeKeyLin : POST.aeKey; a.uBand.value = POST.linear ? POST.aeBandLin : POST.aeBand; a.uStr.value = POST.aeStrength; a.uMin.value = POST.aeMin; a.uMax.value = POST.aeMax; a.uUp.value = POST.aeUp; a.uDown.value = POST.aeDown;
  A.i ^= 1; postPass(POST.mAdapt, A.p[A.i]); A.init = false; A.dt = 0;
  u.tAE.value = A.p[A.i].texture; u.uAEOn.value = 1;
}
/* LINEAR: traduz as luzes LEGADAS (autoradas para exibição) para luz linear, só durante o desenho da cena (restaura logo depois; o resto do jogo continua mexendo nos valores antigos).
   Superfície lambertiana de albedo a: antes saía a*(sol*n + ceu) em valores de exibição; agora (a^g * (sol_lin*n + ceu_lin))^(1/g). Casando o lado em sombra (n=0) e o lado iluminado (n=1):
   ceu_lin = ceu^g, sol_lin = (sol + ceu)^g - ceu^g (g = POST.lightGamma). Essa conta ignora o "pé" do ACES, que esmaga os tons escuros: sem compensar, a sombra sai quase preta.
   Por isso a luz do céu é multiplicada por POST.ambDay/ambNight e o ganho é descontado do sol (o chão iluminado fica como antes). Luzes pontuais/spot: I^g * spotBoost. Cores de luz: c^g (a tinta antiga estava em espaço de exibição). */
const POSTLUZ = { list: [], saved: [], t: 0 };
function postLightsLinear(on) {
  const S = POSTLUZ.saved;
  if (!on) { for (let k = S.length - 1; k >= 0; k--) { const e = S[k], l = e.l; l.intensity = e.i; l.color.copy(e.c); if (e.g) l.groundColor.copy(e.g); } S.length = 0; return; }
  if (POSTLUZ.t-- <= 0) { POSTLUZ.t = 120; POSTLUZ.list.length = 0; scene.traverse(o => { if (o.isLight && !o.isRectAreaLight) POSTLUZ.list.push(o); }); }
  const g = POST.lightGamma, nf = typeof nightF === 'number' ? nightF : 0, kg = lerp(POST.lightDay, POST.lightNight, nf), H = typeof hemi !== 'undefined' ? Math.max(hemi.intensity, 0) : 0;
  const amb = lerp(POST.ambDay, POST.ambNight, nf), Hl = Math.pow(H, g), extra = Hl * (amb - 1);   // extra = o que a sombra ganha; sai do sol para o chão iluminado não clarear
  for (const l of POSTLUZ.list) {
    S.push({ l, i: l.intensity, c: l.color.clone(), g: l.groundColor ? l.groundColor.clone() : null });
    const I = Math.max(l.intensity, 0);
    let v;
    if (l.isHemisphereLight || l.isAmbientLight) v = Math.pow(I, g) * amb;
    else if (l.isDirectionalLight) {
      const direta = Math.max(Math.pow(I + H, g) - Hl, 0);
      const dx = l.position.x - l.target.position.x, dy = l.position.y - l.target.position.y, dz = l.position.z - l.target.position.z;
      const altura = Math.max(0.6, dy / (Math.hypot(dx, dy, dz) || 1));   // chão plano recebe direta * altura: o desconto é dividido por ela
      v = Math.max(direta - extra / altura, direta * 0.6);                // com sol baixo o desconto é limitado, para o entardecer não perder a luz dourada
    } else v = Math.pow(I, g) * POST.spotBoost;
    l.intensity = kg * v;
    const gc = l.isDirectionalLight ? POST.sunTintGamma : g;   // sol/lua: a tinta já veio com gama 0,55 (sky.js GAMA_LUZ); 2,2*0,55 = 1,21 devolve ~a razão física da transmitância
    l.color.r = Math.pow(l.color.r, gc); l.color.g = Math.pow(l.color.g, gc); l.color.b = Math.pow(l.color.b, gc);
    if (l.groundColor) { l.groundColor.r = Math.pow(l.groundColor.r, g); l.groundColor.g = Math.pow(l.groundColor.g, g); l.groundColor.b = Math.pow(l.groundColor.b, g); }
  }
}
/* decide o modo linear (uma vez, antes de qualquer material compilar): exige HDR (half float) e a atmosfera (domo/fog lineares); no editor só com ?linear=1 */
function postDetectLinear() {
  POST.linear = false; const q = location.search;
  if (/[?&]linear=0/.test(q) || !POST.hdr || /[?&]noatm=1/.test(q)) return;
  const force = /[?&]linear=1/.test(q);
  if (!force && (!POST.linearDefault || window.NEON_EDITOR)) return;
  try { if (!renderer.getContext().getExtension('OES_texture_float_linear')) return; } catch (e) { return; }
  POST.linear = true;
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
  renderer.setRenderTarget(POST.rt);
  if (POST.linear) postLightsLinear(true);
  renderer.render(scene, camera);
  if (POST.linear) postLightsLinear(false);
  postMeasure();
  u.uHdr.value = POST.hdr ? 1 : 0; POST.mBright.uniforms.uHdr.value = u.uHdr.value;
  u.uLinear.value = POST.mBright.uniforms.uLinear.value = POST.linear ? 1 : 0; u.uGain.value = POST.gain; u.uPretos.value = POST.pretos; POST.mBright.uniforms.uKnee.value.set(POST.bloomKnee[0], POST.bloomKnee[1]);
  const wantDepth = !!(POST.rt.depthTexture && (POST.ssao || (mist && mist.densidade)));
  u.uMist.value = POST.rt.depthTexture ? (mist?.densidade || 0) : 0;
  u.uSSAO.value = (POST.ssao && POST.rt.depthTexture) ? 1 : 0;
  u.uContact.value = (POST.ssao && POST.contact && POST.rt.depthTexture) ? 1 : 0;
  if (wantDepth) {
    u.tDepth.value = POST.rt.depthTexture;
    u.uWorldFromClip.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    u.uEye.value.copy(camera.position);
    if (u.uMist.value > 0) {
      u.uMistBase.value = mist.altura;
      u.uMistColor.value.copy(mist.cor);
    }
  }
  if (u.uSSAO.value > 0) {
    u.uSaoIntensity.value = POST.ssaoIntensity; u.uSaoRadius.value = POST.ssaoRadius;
    u.uSaoBias.value = POST.ssaoBias; u.uSaoFall.value = POST.ssaoFall; u.uSaoFloor.value = POST.ssaoFloor;
    u.uContactRadius.value = POST.contactRadius; u.uContactIntensity.value = POST.contactIntensity;
    u.uContactBias.value = POST.contactBias; u.uContactFall.value = POST.contactFall;
  }
  const doBloom = POST.bloom && POST.scale > 0.62;
  if (doBloom) {
    const bw = POST.bloomA.width, bh = POST.bloomA.height;
    POST.mBright.uniforms.tScene.value = POST.rt.texture; POST.mBright.uniforms.uTexel.value.set(1 / POST.rt.width, 1 / POST.rt.height); postPass(POST.mBright, POST.bloomA);
    POST.mBlur.uniforms.tScene.value = POST.bloomA.texture; POST.mBlur.uniforms.uDir.value.set(1 / bw, 0); postPass(POST.mBlur, POST.bloomB);
    POST.mBlur.uniforms.tScene.value = POST.bloomB.texture; POST.mBlur.uniforms.uDir.value.set(0, 1 / bh); postPass(POST.mBlur, POST.bloomA);
    u.tBloom.value = POST.bloomA.texture;
  } else u.tBloom.value = POST.rt.texture;
  u.tScene.value = POST.rt.texture; u.uBloom.value = doBloom ? (POST.linear ? lerp(0.30, 0.85, typeof nightF === 'number' ? nightF : 0) : lerp(0.22, 0.75, typeof nightF === 'number' ? nightF : 0)) : 0; u.uNight.value = typeof nightF === 'number' ? nightF : 0;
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
