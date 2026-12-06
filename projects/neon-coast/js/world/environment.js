/* NEON COAST — Dynamic World, Gate A: contrato de ambiente (Env)
   Relógio de mundo único, vento coerente e WeatherSample por posição, em unidades SI.
   - Sem dependência de THREE nem do laço do jogo: seguro de carregar no editor (window.NEON_EDITOR) e em node (vm).
   - Lê o clima de `climaMapa` (sky.js) em modo SOMENTE LEITURA, de forma preguiçosa (climaMapa é definido depois deste script).
   - Convenção de eixos: x = leste, z = sul (mesmos eixos do mundo do jogo); `dir` do vento = radianos, atan2(z,x),
     apontando PARA ONDE o vento sopra. Velocidades em m/s, extinção em 1/m, chuva em mm/h, temperatura em °C. */
'use strict';
var Env=(()=>{
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const fin=(v,d)=>Number.isFinite(v)?v:d;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};

  /* ---------- ruído de valor determinístico (hash inteiro com seed) ---------- */
  function hash2(ix,iz,seed){
    let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263)+Math.imul(seed|0,2147483647))|0;
    h=Math.imul(h^(h>>>13),1274126177);h=h^(h>>>16);
    return (h>>>0)/4294967296;
  }
  function noise2(x,z,seed){                       // 0..1, contínuo
    const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz;
    const u=fx*fx*(3-2*fx),v=fz*fz*(3-2*fz);
    const a=hash2(ix,iz,seed),b=hash2(ix+1,iz,seed),c=hash2(ix,iz+1,seed),d=hash2(ix+1,iz+1,seed);
    return a+(b-a)*u+(c-a)*v+(a-b-c+d)*u*v;
  }
  const noise1=(x,seed)=>noise2(x,0.5,seed);

  const state={t:0,seed:1337};
  /* Direção base: o vento empurra as nuvens para (-8,75; -3,75) m/s no visual original (sky.js, deriva fixa .028/.012 em q=p*.0032). */
  const BASE_DIR=Math.atan2(-3.75,-8.75);
  const config={
    windDirRad:BASE_DIR,         // direção base (para onde sopra)
    windBaseMps:4.5,             // vento médio em tempo bom
    windRainGainMps:5.5,         // acréscimo com chuva/tempestade intensidade 1
    gustScaleM:260,              // tamanho espacial das rajadas
    gustPeriodS:7,               // período temporal típico das rajadas
    windMaxMps:45,
    cloudVisualMps:Math.hypot(8.75,3.75), // velocidade visual atual das nuvens no clima padrão
    rainVisualGain:.65           // fração do vento horizontal que inclina/arrasta as gotas
  };
  const rawBaseSpeed=()=>config.windBaseMps;

  /* ---------- leitura (somente leitura) do clima existente ---------- */
  function clima(){return typeof climaMapa!=='undefined'?climaMapa:null;}
  function climaRain(c){return c?clamp(fin(c.intensidade,0),0,1):0;}
  function readHour(){return typeof hour!=='undefined'&&Number.isFinite(hour)?((hour%24)+24)%24:13.5;}

  /* ---------- vento médio (barato, em cache; atualizado por advance) ---------- */
  const mean={x:0,z:0,speed:0,dir:BASE_DIR};
  const cloudDrift={x:0,z:0};   // deslocamento acumulado (m) do padrão das nuvens, no vetor do vento (escala visual)
  const rainDrift={x:0,z:0};    // deslocamento horizontal acumulado (m) do campo de gotas
  function meanSpeedFor(rain){return clamp(config.windBaseMps+config.windRainGainMps*rain,0,config.windMaxMps);}
  function refreshMean(){
    const rain=climaRain(clima()),sp=meanSpeedFor(rain);
    mean.speed=sp;mean.dir=config.windDirRad;
    mean.x=Math.cos(mean.dir)*sp;mean.z=Math.sin(mean.dir)*sp;
    return mean;
  }

  function windAt(x,z,t){
    x=fin(x,0);z=fin(z,0);t=fin(t,state.t);
    const rain=climaRain(clima()),sp=meanSpeedFor(rain);
    // campo de rajadas advectado pelo vento BASE (função pura de x,z,t,seed e da chuva atual)
    const bx=Math.cos(config.windDirRad)*config.windBaseMps,bz=Math.sin(config.windDirRad)*config.windBaseMps;
    const L=config.gustScaleM,u=(x-bx*t)/L,v=(z-bz*t)/L,s=state.seed;
    const g1=noise2(u,v,s)*2-1;                                   // coerente no espaço
    const g2=noise1(t/config.gustPeriodS,s+17)*2-1;                // coerente no tempo
    const g3=noise2(u*2.3+11.7,v*2.3-5.1,s+29)*2-1;
    const gust=g1*.5+g2*.35+g3*.15;                                // -1..1
    const amp=.22+.32*rain;
    const speed=clamp(sp*(1+amp*gust),0,config.windMaxMps);
    const dir=config.windDirRad+(noise2(u+31.1,v+7.7,s+43)*2-1)*(.18+.22*rain);
    return {x:Math.cos(dir)*speed,z:Math.sin(dir)*speed,speed,dir};
  }

  /* ---------- chuva local: semiplano da frente (mesma geometria de bank() em sky.js, sem o ruído de borda) ---------- */
  const FRONT_DIR={x:.81,z:-.586};
  function rainLocal01(c,x,z){
    const global01=climaRain(c);
    if(!c)return {rain:global01,storm:0};
    const frente=fin(c.frente,4500),o=c.origemFrente||{x:0,z:0};
    const amp=1-smooth(3650,4450,frente);                          // a frente só existe com a tempestade a caminho/ativa
    const edge=(x-fin(o.x,0))*FRONT_DIR.x+(z-fin(o.z!==undefined?o.z:o.y,0))*FRONT_DIR.z;
    const front=smooth(-460,520,edge-frente)*amp;                  // = 1-smooth(-520,460,frente) na origem da frente
    const storming=c.estado==='tempestade';
    const rain=storming?front:Math.max(global01,front);
    return {rain:clamp(rain,0,1),storm:(storming||amp>0)?clamp(front,0,1):0};
  }

  function sampleWeather(x,z,t){
    x=fin(x,0);z=fin(z,0);t=fin(t,state.t);
    const c=clima(),loc=rainLocal01(c,x,z),r=loc.rain;
    const w=windAt(x,z,t);
    const mm=clamp(60*Math.pow(r,2.2),0,120);                       // garoa .22 -> ~2 mm/h; chuva .55 -> ~16; tempestade 1 -> 60
    const h=readHour();
    const diurnal=Math.sin((h-9)/24*Math.PI*2);                     // pico ~15h
    const wet=c?clamp(fin(c.umidadeSolo,0),0,1):0;
    const temperatureC=clamp(21+6*diurnal-5*r,-30,50);
    const humidity=clamp(.5+.3*r+.15*wet+.1*(1-Math.max(0,diurnal))*.5,0,1);
    const cloudCoverage=clamp(.22+.78*Math.max(r,loc.storm*.9),0,1);
    const mist=c&&c.neblina?clamp(fin(c.neblina.densidade,0),0,.05):0;
    const ext=clamp(mist+.0003*Math.pow(mm,.6),5e-5,.08);
    return {
      temperatureC,humidity,cloudCoverage,precipitationMmH:mm,
      windMps:[w.x,0,w.z],fogExtinctionPerM:ext,stormIntensity:loc.storm,
      visibilityM:clamp(3.912/ext,3.912/.08,3.912/5e-5),wetness01:wet
    };
  }

  /* ---------- relógio de mundo ---------- */
  function advance(dt){
    dt=fin(dt,0);if(dt<0)dt=0;
    state.t+=dt;
    refreshMean();
    const vs=config.cloudVisualMps/rawBaseSpeed();                   // no clima padrão (vento base) as nuvens andam na velocidade visual de antes
    cloudDrift.x+=mean.x*vs*dt;cloudDrift.z+=mean.z*vs*dt;
    rainDrift.x+=mean.x*config.rainVisualGain*dt;rainDrift.z+=mean.z*config.rainVisualGain*dt;
    return state.t;
  }

  /* ---------- estado serializável (API pronta; ainda não ligada ao jogo salvo) ---------- */
  function save(){
    const c=clima();
    return {version:1,t:state.t,hour:readHour(),mode:c?c.modo:'auto',profile:c?c.estado:'sol',seed:state.seed};
  }
  function load(o,opts){
    if(!o||typeof o!=='object'||o.version!==1)return false;
    state.t=Math.max(0,fin(o.t,0));
    state.seed=(fin(o.seed,1337)|0);
    refreshMean();
    const c=clima();
    if(opts&&opts.apply&&c&&typeof c.selecionar==='function'){
      c.selecionar(o.mode==='manual'?'manual':String(o.profile||'sol'),true,fin(o.hour,13.5));
    }
    return true;
  }

  refreshMean();
  const Env={
    version:1,config,
    get t(){return state.t;},
    get seed(){return state.seed;},set seed(v){state.seed=fin(v,1337)|0;},
    advance,
    wind:windAt,
    windMean:()=>mean,
    sample:sampleWeather,
    cloudDrift,rainDrift,
    save,load
  };
  return Env;
})();
