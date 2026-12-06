/* NEON COAST — Dynamic World, Gate 05: oceano (Ocean)
   Núcleo PURO (sem THREE, sem DOM, sem laço do jogo): seguro no editor (window.NEON_EDITOR) e em node (vm). Unidades SI: m, s, kg, m/s, kg/m³.
   Modelo: soma de N=8 ondas de Gerstner (NÃO é FFT: ver docs/dynamic-world-auditoria.md, "G5 — Oceano", para o porquê) com
     θᵢ = kᵢ Dᵢ·x₀ − ωᵢ t + φᵢ,  P(x₀,t) = (x₀ + Σ Qᵢ Aᵢ Dᵢ cos θᵢ , Σ Aᵢ sin θᵢ),  ωᵢ² = g kᵢ tanh(kᵢ d),  Σ|Qᵢ kᵢ Aᵢ| < 1.
   Convenções iguais às de Env: x = leste, z = sul, direção do vento = atan2(z,x) apontando PARA ONDE o vento sopra; o relógio é `Env.t`.
   CPU e GPU usam EXATAMENTE os mesmos números: `Ocean.uniformData(t)` é o array que o shader lê (uniform vec4 oceanW[24]) e `Ocean.glsl()` gera a
   função de avaliação a partir das mesmas constantes. A consulta física `Ocean.sample(x,z,t)` inverte a posição horizontal deslocada (Newton, 2–4
   iterações) para casar com a malha desenhada.
   Fora de escopo (G6): quebra de onda, swash, batimetria dinâmica. Aqui só há atenuação suave por profundidade rasa. */
'use strict';
var Ocean=(()=>{
  const TAU=Math.PI*2,G=9.81,N=8;
  const fin=(v,d)=>Number.isFinite(v)?v:d;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

  /* ---------- tipos de corpo d'água ---------- */
  const BODY={NONE:0,OCEAN:1,LAKE:2,SWAMP:3,RIVER:4};
  const BODIES={
    0:{name:'nenhum',gain:0,rho:1000,flow:[0,0],wind:0},
    1:{name:'oceano',gain:1,rho:1025,flow:[0,0],wind:.03},      // wind: fração do vento que vira deriva superficial (m/s por m/s)
    2:{name:'lago',gain:.14,rho:1000,flow:[0,0],wind:.02},       // só ondulação baixa: amplitude 14% da do mar
    3:{name:'pântano',gain:.05,rho:1003,flow:[0,0],wind:.01},    // água rasa/turva quase parada
    4:{name:'rio',gain:.08,rho:1000,flow:[.6,0],wind:0}          // ondulação baixa + fluxo (o jogo ainda não tem rios: contrato pronto)
  };

  const config={
    seed:20260605,
    lambdaMin:4,lambdaMax:120,        // m: bandas log-espaçadas, sem sobreposição
    dRefM:30,                          // m: profundidade de referência da dispersão (todas as ondas partilham ω; lagos usam o mesmo ω)
    heightGain:.7,                     // fator de jogo sobre a altura espectral física (JONSWAP), para o mar não ficar maior que o do jogo antigo
    swellAmpM:[.10,.075],              // m: amplitudes dos 2 componentes de maré longa (independentes do vento local)
    swellOffsetRad:[.55,-.42],         // direções da maré longa relativas ao vento
    qMax:2.4,                          // multiplicador de pontas (1 = órbitas circulares) quando o vento é forte
    sumMax:.9,                         // limite conservador: Σ|Qᵢ kᵢ Aᵢ| ≤ sumMax < 1
    maxSteep:.18,                      // k·A máximo por onda
    windMaxMps:30,
    flat:false,                        // água lisa (testes de flutuação em água plana)
    swellScale:1,
    onlyWave:-1                        // testes: isola uma onda (índice) e zera as demais
  };

  const state={seaLevel:0,U:4.5,dir:Math.atan2(-3.75,-8.75),dirty:true};
  const hooks={depthTexAt:null,gainAt:null,bodyAt:null,groundAt:null};

  /* ---------- tabela de ondas (determinística pela semente; k, ω, φ, dir. relativa NÃO dependem do vento) ---------- */
  const waves=[];
  const ampBase=new Float64Array(N);   // m: amplitude por onda (depende do vento), sem ganho de corpo/rasos/LOD
  let qGlobal=0;
  const phaseBuf=new Float64Array(N);
  function dispersion(k,d){return Math.sqrt(G*k*Math.tanh(k*Math.max(d,1e-3)));}
  function buildTable(){
    waves.length=0;
    const r=mulberry32(config.seed|0);
    const ratio=Math.pow(config.lambdaMax/config.lambdaMin,1/(N-1));
    for(let i=0;i<N;i++){
      const lc=config.lambdaMin*Math.pow(ratio,i);
      const jit=(r()*2-1)*.14;                         // ±14% em log dentro da banda (bandas [λ/√ratio, λ·√ratio] não se sobrepõem)
      const lambda=lc*Math.pow(ratio,jit);
      const k=TAU/lambda,om=dispersion(k,config.dRefM);
      const maxOff=(70-34*i/(N-1))*Math.PI/180;        // ondas curtas se espalham mais em torno do vento
      let off=(r()*2-1)*maxOff;
      if(i>=N-2)off=config.swellOffsetRad[N-1-i];     // as 2 mais longas são maré longa em direção própria
      waves.push({lambda,k,omega:om,phi:r()*TAU,off,maxOff,dc:clamp(.1*lambda,1,12),swell:i>=N-2,dirw:.35+.65*Math.pow(Math.cos(clamp(Math.abs(off)/maxOff,0,1)*Math.PI/2),2),
        bandRatio:Math.sqrt(ratio),dirX:1,dirZ:0});
    }
    state.dirty=true;
  }
  /* JONSWAP simplificado (Pierson–Moskowitz com realce de pico): S(ω) = α g² ω⁻⁵ exp(−1,25 (ωp/ω)⁴) γ^r */
  function jonswap(om,wp){
    const alpha=.0081,gamma=3.3,sig=om<=wp?.07:.09;
    const rr=Math.exp(-Math.pow(om-wp,2)/(2*sig*sig*wp*wp));
    return alpha*G*G/Math.pow(om,5)*Math.exp(-1.25*Math.pow(wp/om,4))*Math.pow(gamma,rr);
  }
  function retune(){
    state.dirty=false;
    const U=clamp(fin(state.U,0),0,config.windMaxMps),Ue=Math.max(U,.5);
    const wp=.877*G/Ue;                                  // pico de Pierson–Moskowitz
    let sumKA=0;
    for(let i=0;i<N;i++){
      const w=waves[i],th=state.dir+w.off;
      w.dirX=Math.cos(th);w.dirZ=Math.sin(th);
      const dOm=w.omega*(Math.sqrt(w.bandRatio)-1/Math.sqrt(w.bandRatio));
      let A=Math.sqrt(2*jonswap(w.omega,wp)*dOm)*w.dirw*config.heightGain;
      if(w.swell){
        const sa=config.swellAmpM[N-1-i]*config.swellScale*(.55+.45*clamp(U/10,0,1));
        A=Math.hypot(A,sa);
      }
      A=Math.min(A,config.maxSteep/w.k);
      if(config.flat||!(A>0)||(config.onlyWave>=0&&i!==config.onlyWave))A=0;
      ampBase[i]=A;sumKA+=w.k*A;
    }
    const wf=smooth(1.2,6,U);                            // vento fraco: ondas arredondadas (Q baixo)
    qGlobal=config.qMax*wf;
    if(qGlobal*sumKA>config.sumMax)qGlobal=config.sumMax/sumKA;
    if(!(sumKA>0))qGlobal=0;
  }
  buildTable();retune();

  /* ---------- API de configuração ---------- */
  function setWind(speed,dirRad){
    const u=clamp(fin(speed,0),0,config.windMaxMps),d=fin(dirRad,state.dir);
    if(u!==state.U||d!==state.dir){state.U=u;state.dir=d;state.dirty=true;}
  }
  function setSeed(s){config.seed=fin(s,1)|0;buildTable();retune();}
  function setSeaLevel(y){state.seaLevel=fin(y,0);}
  function attach(h){Object.assign(hooks,h||{});}
  function reconfigure(o){if(o)Object.assign(config,o);buildTable();retune();}
  function ensure(){if(state.dirty)retune();}

  const shoal=(depth,dc)=>smooth(0,dc,depth);          // atenuação por profundidade rasa (0 em terra, 1 além de dc)
  function phaseOf(i,t){const w=waves[i];const p=(-w.omega*t+w.phi)%TAU;return p<0?p+TAU:p;}
  function defaultT(){return typeof Env!=='undefined'&&Env&&Number.isFinite(Env.t)?Env.t:0;}

  /* ---------- campo de ondas em x₀ (posição ORIGINAL, antes do deslocamento) ---------- */
  function field(x0,z0,t,o,tau){
    ensure();
    const depth=hooks.depthTexAt?hooks.depthTexAt(x0,z0):1e3,gain=hooks.gainAt?hooks.gainAt(x0,z0):1;
    const dt=tau||0;
    let dx=0,dz=0,y=0,sxx=0,sxz=0,szz=0,cx=0,cz=0,vx=0,vy=0,vz=0;
    for(let i=0;i<N;i++){
      const w=waves[i],A=ampBase[i]*gain*shoal(depth,w.dc);
      if(!(A>0))continue;
      const th=w.k*(w.dirX*x0+w.dirZ*z0)+phaseOf(i,t-dt),s=Math.sin(th),c=Math.cos(th);
      const QA=qGlobal*A,kA=w.k*A,QAk=QA*w.k;
      dx+=QA*w.dirX*c;dz+=QA*w.dirZ*c;y+=A*s;
      sxx+=QAk*w.dirX*w.dirX*s;sxz+=QAk*w.dirX*w.dirZ*s;szz+=QAk*w.dirZ*w.dirZ*s;
      cx+=kA*w.dirX*c;cz+=kA*w.dirZ*c;
      vx+=QA*w.dirX*w.omega*s;vz+=QA*w.dirZ*w.omega*s;vy-=A*w.omega*c;
    }
    o.dx=dx;o.dz=dz;o.y=y;o.sxx=sxx;o.sxz=sxz;o.szz=szz;o.cx=cx;o.cz=cz;o.vx=vx;o.vy=vy;o.vz=vz;o.depth=depth;o.gain=gain;
    return o;
  }
  const scratch={};
  function normalOf(o,out){
    const xuX=1-o.sxx,xuY=o.cx,xuZ=-o.sxz,xvX=-o.sxz,xvY=o.cz,xvZ=1-o.szz;
    let nx=xvY*xuZ-xvZ*xuY,ny=xvZ*xuX-xvX*xuZ,nz=xvX*xuY-xvY*xuX;
    const l=Math.hypot(nx,ny,nz)||1;out[0]=nx/l;out[1]=ny/l;out[2]=nz/l;return out;
  }
  const jacobian=o=>(1-o.sxx)*(1-o.szz)-o.sxz*o.sxz;

  /* ---------- WaterSample ---------- */
  function sample(x,z,t,opts){
    x=fin(x,0);z=fin(z,0);t=fin(t,defaultT());
    const o={};
    const bodyId=hooks.bodyAt?(hooks.bodyAt(x,z)|0):BODY.OCEAN;
    const ground=hooks.groundAt?hooks.groundAt(x,z):-1e3;
    const wet=bodyId>0&&state.seaLevel-ground>0;
    const spec=BODIES[wet?bodyId:0]||BODIES[0];
    if(!wet){
      return {valid:false,bodyId:0,heightM:state.seaLevel,depthM:0,normal:[0,1,0],flowMps:[0,0],waveVelocityMps:[0,0,0],densityKgM3:spec.rho,timestamp:t,quality:0};
    }
    /* inversão: acha x₀ tal que x₀ + D(x₀) = (x,z). Newton com a Jacobiana horizontal (converge em 2–4 iterações) */
    let x0=x,z0=z,it=0,err=0;
    const maxIt=(opts&&opts.maxIterations)||6,tol=(opts&&opts.tolerance)||1e-4;
    for(;it<maxIt;it++){
      field(x0,z0,t,o);
      const rx=x0+o.dx-x,rz=z0+o.dz-z;err=Math.hypot(rx,rz);
      if(err<tol)break;
      const J=Math.max(jacobian(o),.05);
      x0-=((1-o.szz)*rx+o.sxz*rz)/J;z0-=(o.sxz*rx+(1-o.sxx)*rz)/J;
    }
    field(x0,z0,t,o);
    err=Math.hypot(x0+o.dx-x,z0+o.dz-z);
    const normal=normalOf(o,[0,1,0]);
    const heightM=state.seaLevel+o.y;
    const U=state.U;
    const drift=spec.wind*U,flow=[spec.flow[0]+Math.cos(state.dir)*drift,spec.flow[1]+Math.sin(state.dir)*drift];
    return {valid:true,bodyId,heightM,depthM:Math.max(0,heightM-ground),normal,flowMps:flow,waveVelocityMps:[o.vx,o.vy,o.vz],
      densityKgM3:spec.rho,timestamp:t,quality:err<1e-3?1:err<1e-2?.6:.3,x0,z0,invErrM:err};
  }
  /* altura absoluta da superfície em (x,z) (m), ou o nível do mar se não há água ali */
  function surfaceY(x,z,t){return sample(x,z,t).heightM;}
  /* altura relativa ao nível do mar da onda em x₀ (sem inversão): útil para testes de média e fase */
  function etaAt(x0,z0,t){return field(x0,z0,fin(t,defaultT()),{}).y;}
  function displacementAt(x0,z0,t){const o=field(x0,z0,fin(t,defaultT()),{});return [o.dx,o.y,o.dz];}

  /* ---------- espuma por compressão (Jacobiano) com memória: o rastro das cristas que passaram pelo mesmo ponto decai ---------- */
  const FOAM={tau:[0,.9,2.0],decay:1.7,jHi:.80,jLo:.50};
  function foamAt(x0,z0,t){
    let f=0;
    for(let j=0;j<FOAM.tau.length;j++){
      const o=field(x0,z0,fin(t,defaultT()),{},FOAM.tau[j]);
      const J=jacobian(o),a=1-smooth(FOAM.jLo,FOAM.jHi,J);   // J pequeno = compressão = crista
      f=Math.max(f,a*Math.exp(-FOAM.tau[j]/FOAM.decay));
    }
    return f;
  }

  /* ---------- flutuação e arrasto ---------------------------------------------------------------
     body = { cg:[x,y,z], points:[{x,y,z, vx,vy,vz, volume, height, area, cd}], t }
     Cada ponto é uma "amostra de casco": posição e velocidade em MUNDO (o chamador soma ω×r), volume (m³, a soma dos volumes ≤ volume do corpo), altura
     da fatia (m, para a fração submersa) e área de referência do arrasto (m²). F_b = ρ g V_sub·up, F_d = −½ ρ C_d A |v_rel| v_rel, v_rel = v_corpo − v_água.
     NÃO aplica gravidade nem força direto na rotação: devolve força total e torque em torno de cg (r × F) para o integrador do chamador. */
  function buoyancy(body,t,out){
    t=fin(t,fin(body&&body.t,defaultT()));
    const cg=(body&&body.cg)||[0,0,0],pts=(body&&body.points)||[];
    const r=out||{};
    let fx=0,fy=0,fz=0,tx=0,ty=0,tz=0,vsub=0,pwr=0;
    const per=r.points=[];
    for(const p of pts){
      const s=sample(p.x,p.z,t);
      if(!s.valid){per.push({frac:0,fx:0,fy:0,fz:0});continue;}
      const h=Math.max(p.height||.1,1e-3);
      const frac=clamp((s.heightM-(p.y-h/2))/h,0,1);
      if(frac<=0){per.push({frac:0,fx:0,fy:0,fz:0});continue;}
      const V=Math.max(0,p.volume||0)*frac,rho=s.densityKgM3;
      const wx=s.flowMps[0]+s.waveVelocityMps[0],wy=s.waveVelocityMps[1],wz=s.flowMps[1]+s.waveVelocityMps[2];
      const rx=(p.vx||0)-wx,ry=(p.vy||0)-wy,rz=(p.vz||0)-wz,sp=Math.hypot(rx,ry,rz);
      const k=-.5*rho*(p.cd??1)*(p.area||0)*frac*sp;
      const pfx=k*rx,pfy=rho*G*V+k*ry,pfz=k*rz;
      fx+=pfx;fy+=pfy;fz+=pfz;vsub+=V;pwr+=k*sp*sp;
      const ax=p.x-cg[0],ay=p.y-cg[1],az=p.z-cg[2];
      tx+=ay*pfz-az*pfy;ty+=az*pfx-ax*pfz;tz+=ax*pfy-ay*pfx;
      per.push({frac,fx:pfx,fy:pfy,fz:pfz});
    }
    r.force=[fx,fy,fz];r.torque=[tx,ty,tz];r.submergedVolume=vsub;r.dragPowerW=pwr;   // dragPowerW = Σ F_d·v_rel ≤ 0
    return r;
  }

  /* ---------- parâmetros: o MESMO conjunto de números que o shader lê ---------- */
  const U_FLOATS=N*3*4;
  function uniformData(t,out){
    ensure();
    t=fin(t,defaultT());
    const a=out||new Float32Array(U_FLOATS);
    for(let i=0;i<N;i++){
      const w=waves[i],o=i*12;
      a[o]=w.dirX;a[o+1]=w.dirZ;a[o+2]=w.k;a[o+3]=ampBase[i];
      a[o+4]=qGlobal;a[o+5]=phaseOf(i,t);a[o+6]=w.lambda;a[o+7]=w.dc;
      a[o+8]=w.omega;a[o+9]=0;a[o+10]=0;a[o+11]=0;
    }
    return a;
  }
  function params(){
    ensure();
    return {version:1,seed:config.seed,seaLevel:state.seaLevel,windMps:state.U,windDirRad:state.dir,dRefM:config.dRefM,qGlobal,sumQkA:waves.reduce((s,w,i)=>s+qGlobal*w.k*ampBase[i],0),
      waves:waves.map((w,i)=>({lambda:w.lambda,k:w.k,omega:w.omega,phase0:w.phi,dir:[w.dirX,w.dirZ],amp:ampBase[i],q:qGlobal,shoalDepth:w.dc})),
      foam:{tau:FOAM.tau.slice(),decay:FOAM.decay,jHi:FOAM.jHi,jLo:FOAM.jLo},bodies:BODIES};
  }
  /* soma Σ|Q k A| exata do estado atual (limite superior: ganho/rasos/LOD só reduzem) */
  function steepnessSum(){ensure();let s=0;for(let i=0;i<N;i++)s+=Math.abs(qGlobal*waves[i].k*ampBase[i]);return s;}
  /* variância espectral das alturas (σ², m²) para testes: ΣA²/2 */
  function heightVariance(){ensure();let s=0;for(let i=0;i<N;i++)s+=ampBase[i]*ampBase[i]/2;return s;}

  /* ---------- GLSL (mesmas constantes e a mesma matemática da CPU). `dist`: distância à câmera; fade geométrico/de normal por comprimento de onda ---------- */
  function glsl(){
    return `
  #define OCEAN_N ${N}
  uniform vec4 oceanW[${N*3}];
  uniform sampler2D oceanBed, oceanGainMap;
  uniform vec4 oceanMap;   // xy = origem (m) do mapa de profundidade, zw = 1/(tamanho em texels)
  uniform vec4 oceanGrid;  // x = passo (m) da grade, y = largura em texels, z = altura em texels
  float oceanDepthAt(vec2 p){
    vec2 uv=((p-oceanMap.xy)/oceanGrid.x+.5)*oceanMap.zw;
    if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0)return 20.0;
    return texture2D(oceanBed,uv).r*24.0-4.0;
  }
  float oceanGainAt(vec2 p){
    vec2 uv=((p-oceanMap.xy)/oceanGrid.x+.5)*oceanMap.zw;
    if(uv.x<0.0||uv.y<0.0||uv.x>1.0||uv.y>1.0)return 1.0;
    return texture2D(oceanGainMap,uv).r;
  }
  struct OceanS{vec3 d;float sxx;float sxz;float szz;float cx;float cz;float depth;};
  // x0: posição original; dist: distância da câmera (m); fadeLo/Hi: o comprimento λ some entre λ*lo e λ*hi; tau: atraso (espuma)
  OceanS oceanEval(vec2 x0,float dist,float fadeLo,float fadeHi,float tau){
    OceanS s;s.d=vec3(0.0);s.sxx=0.0;s.sxz=0.0;s.szz=0.0;s.cx=0.0;s.cz=0.0;
    s.depth=oceanDepthAt(x0);
    float gain=oceanGainAt(x0);
    for(int i=0;i<OCEAN_N;i++){
      vec4 a=oceanW[i*3],b=oceanW[i*3+1],c=oceanW[i*3+2];
      float A=a.w*gain*smoothstep(0.0,b.w,s.depth)*(1.0-smoothstep(b.z*fadeLo,b.z*fadeHi,dist));
      if(A<=0.0)continue;
      float th=a.z*dot(a.xy,x0)+b.y+c.x*tau;
      float sn=sin(th),cs=cos(th);
      float QA=b.x*A,QAk=QA*a.z,kA=a.z*A;
      s.d.x+=QA*a.x*cs;s.d.z+=QA*a.y*cs;s.d.y+=A*sn;
      s.sxx+=QAk*a.x*a.x*sn;s.sxz+=QAk*a.x*a.y*sn;s.szz+=QAk*a.y*a.y*sn;
      s.cx+=kA*a.x*cs;s.cz+=kA*a.y*cs;
    }
    return s;
  }
  vec3 oceanNormal(OceanS s){
    vec3 xu=vec3(1.0-s.sxx,s.cx,-s.sxz),xv=vec3(-s.sxz,s.cz,1.0-s.szz);
    return normalize(cross(xv,xu));
  }
  float oceanJac(OceanS s){return (1.0-s.sxx)*(1.0-s.szz)-s.sxz*s.sxz;}
  // espuma por compressão com memória (3 atrasos); o resultado ainda é modulado por textura no fragment
  float oceanFoam(vec2 x0,float dist){
    float f=0.0;
    float tau[3];tau[0]=${FOAM.tau[0].toFixed(2)};tau[1]=${FOAM.tau[1].toFixed(2)};tau[2]=${FOAM.tau[2].toFixed(2)};
    for(int j=0;j<3;j++){
      OceanS s=oceanEval(x0,dist,6.0,14.0,tau[j]);
      f=max(f,(1.0-smoothstep(${FOAM.jLo.toFixed(2)},${FOAM.jHi.toFixed(2)},oceanJac(s)))*exp(-tau[j]/${FOAM.decay.toFixed(2)}));
    }
    return f;
  }`;
  }

  return {version:1,N,BODY,BODIES,config,hooks,
    attach,setWind,setSeed,setSeaLevel,reconfigure,
    sample,surfaceY,etaAt,displacementAt,foamAt,buoyancy,
    params,uniformData,steepnessSum,heightVariance,glsl,
    dispersion,shoal,phaseOf,get waves(){ensure();return waves;},get windMps(){return state.U;},get windDirRad(){return state.dir;},get seaLevel(){return state.seaLevel;},get qGlobal(){ensure();return qGlobal;},
    gravity:G,UNIFORM_FLOATS:U_FLOATS};
})();
