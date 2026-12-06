/* NEON COAST — Dynamic World, Gate 3: núcleo das nuvens volumétricas (Clouds)
   Campo de densidade 3D, mapa de tempo por posição (cobertura, tipo, base/topo), advecção pelo vento, luz rumo ao sol e sombra no chão.
   Sem THREE, sem DOM, sem laço do jogo: seguro no editor (window.NEON_EDITOR) e em node (vm). O GLSL do ray marching (sky.js) é gerado AQUI
   (`Clouds.glsl()`), a partir das mesmas constantes e da mesma textura de ruído 3D, para que CPU e GPU descrevam o mesmo campo.

   UNIDADES (SI): posições e alturas em m (x = leste, y = cima, z = sul, como o mundo do jogo); extinção em 1/m; tempo em s (relógio `Env.t`).
   ESCALA: as altitudes são "de jogo" (base 300 m ... topo 2 km), comprimidas ~3-4x frente às reais, para que as nuvens apareçam no raio de visão do mapa (8 km).

   MODELO (o que é físico e o que é aproximação):
   - Ruído: textura 3D 64³ RGBA8 periódica gerada aqui com semente (R = Perlin-Worley de baixa frequência = forma; G,B,A = Worley invertido a 3 frequências = erosão).
     Perlin-Worley "aproximado": remap(perlin fbm, worley fbm, 1), esticado para usar a faixa 0..1. A mesma textura é lida pela GPU (trilinear, repeat).
   - Tipos (stratus, cumulus, cumulonimbus, cirrus): cada um com base/topo, perfil vertical, cobertura e erosão próprios. O campo mistura os três tipos baixos
     pelos pesos do tempo (continuos no espaço e no tempo) e soma a camada alta de cirrus. A forma (ruído R) é amostrada UMA vez por ponto e remapeada pela cobertura de cada tipo.
   - Tempo por posição: a frente de tempestade e a chuva local usam a MESMA geometria de `Env.sample` (semiplano com origem `origemFrente`); a cobertura "de bom tempo", o cirrus
     e o agrupamento (ruído de baixa frequência) são do campo de nuvens e são ADVECTADOS pelo vento. A frente em si é uma estrutura do mundo (não anda com `drift`).
   - Advecção: p_amostra = p_mundo - drift(t); `drift` é o deslocamento acumulado de `Env.cloudDrift` (a integral do vento visual, a mesma do `Env` do resto do mundo).
   - Luz: transmittance rumo ao sol por poucos passos (5, geométricos, até ~1,1 km), sem erosão (só a forma). O ray marching no shader usa o mesmo cálculo.
   APROXIMAÇÕES: (1) o tempo (pesos/cobertura) é avaliado UMA vez por ponto e reutilizado nos passos de luz; (2) a luz usa só a forma, não o detalhe; (3) multi-scattering = 3 oitavas
   de fase/atenuação (Wrenninge), não Monte Carlo; (4) a sombra no chão usa a forma sem erosão, 14 amostras ao longo do raio solar através da camada; (5) cirrus = camada fina com ruído
   esticado ao longo do vento, sem física de gelo. */
'use strict';
var Clouds=(()=>{
  const {sqrt,exp,abs,pow,floor,min,max,hypot,imul}=Math;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v,sat=v=>v<0?0:v>1?1:v;
  const smooth=(a,b,x)=>{const t=sat((x-a)/(b-a));return t*t*(3-2*t);};
  const fin=(v,d)=>Number.isFinite(v)?v:d;

  const CFG={
    size:64,seed:7,
    shapeTile:[3600,2000,3600],         // m por repetição da textura, na escala da forma (blobs de ~0,6-1,2 km)
    detailTile:[900,450,900],         // idem, escala do detalhe/erosão
    weatherTile:12480,                  // escala do agrupamento (ruído R esticado): manchas de ~3 km
    yMin:300,yMaxCalm:1550,yMaxStorm:2080,  // faixa de ray marching da camada baixa (a alta, de cirrus, é separada)
    ciBase:2200,ciTop:2450,
    far:14000,                           // alcance máximo do raio (m); acima disso o ar cobre as nuvens
    ramp:.24,edge:1.6,                            // largura da rampa de cobertura
    types:{
      st:{base:300,top:700, sigma:.0100,ero:.16},
      cu:{base:520,top:1400,sigma:.0140,ero:.62},
      cb:{base:400,top:2050,sigma:.0160,ero:.45},
      ci:{base:2200,top:2450,sigma:.0040,ero:.50}
    },
    front:{x:.81,z:-.586},              // normal do semiplano da frente (mesma de Env.rainLocal01)
    lightSteps:5,lightL0:35,            // passos geométricos: 35, 70, 140, 280, 560 m
    lightMinY:.12,
    windDir:Math.atan2(-3.75,-8.75),    // para onde o vento sopra (Env.config.windDirRad); o cirrus é esticado nessa direção
    shadowSteps:14,shadowRange:6000
  };
  const TY=CFG.types;

  /* ============================ ruído 3D com semente ============================ */
  const h3=(x,y,z,s)=>{let h=(imul(x|0,374761393)+imul(y|0,668265263)+imul(z|0,2147483629)+imul(s|0,1274126177))|0;
    h=imul(h^(h>>>13),1274126177);h=imul(h^(h>>>16),2246822519);h^=h>>>15;return h>>>0;};
  const GRAD=[[1,1,0],[-1,1,0],[1,-1,0],[-1,-1,0],[1,0,1],[-1,0,1],[1,0,-1],[-1,0,-1],[0,1,1],[0,-1,1],[0,1,-1],[0,-1,-1]];
  const fade=t=>t*t*t*(t*(t*6-15)+10);

  /* constrói a textura RGBA8 N³; devolve {size,data,seed}. Determinístico por semente. */
  function buildNoise(seed,N){
    N=N||CFG.size;seed=seed|0;
    const data=new Uint8Array(N*N*N*4),R=new Float32Array(N*N*N);
    // pontos de Worley por frequência (f³ células) e gradientes de Perlin por frequência
    const wf=[4,8,16],pf=[2,4,8];
    const wpts=wf.map((f,k)=>{const a=new Float32Array(f*f*f*3);for(let c=0;c<f*f*f;c++){const x=c%f,y=floor(c/f)%f,z=floor(c/(f*f));
      a[c*3]=h3(x,y,z,seed+101+k)/4294967296;a[c*3+1]=h3(x,y,z,seed+211+k)/4294967296;a[c*3+2]=h3(x,y,z,seed+307+k)/4294967296;}return a;});
    const pg=pf.map((f,k)=>{const a=new Uint8Array(f*f*f);for(let c=0;c<f*f*f;c++){const x=c%f,y=floor(c/f)%f,z=floor(c/(f*f));a[c]=h3(x,y,z,seed+401+k)%12;}return a;});
    function worley(k,u,v,w){          // distância ao ponto mais próximo (em células), periódica; 0..1 (f é potência de 2: wrap por máscara)
      const f=wf[k],m=f-1,pts=wpts[k],x=u*f,y=v*f,z=w*f,cx=floor(x),cy=floor(y),cz=floor(z),fx=x-cx,fy=y-cy,fz=z-cz;
      let best=9;
      for(let dz=-1;dz<=1;dz++){const zz=((cz+dz)&m)*f*f;
        for(let dy=-1;dy<=1;dy++){const yy=zz+((cy+dy)&m)*f;
          for(let dx=-1;dx<=1;dx++){const o=(yy+((cx+dx)&m))*3;
            const ex=pts[o]+dx-fx,ey=pts[o+1]+dy-fy,ez=pts[o+2]+dz-fz,d=ex*ex+ey*ey+ez*ez;if(d<best)best=d;}}}
      return best>=1?1:sqrt(best);
    }
    function perlin(k,u,v,w){
      const f=pf[k],m=f-1,g=pg[k],x=u*f,y=v*f,z=w*f,xi=floor(x),yi=floor(y),zi=floor(z),xf=x-xi,yf=y-yi,zf=z-zi,uu=fade(xf),vv=fade(yf),ww=fade(zf);
      const x0=xi&m,x1=(xi+1)&m,y0=yi&m,y1=(yi+1)&m,z0=zi&m,z1=(zi+1)&m;
      const dg=(ix,iy,iz,a,b,c)=>{const q=GRAD[g[(iz*f+iy)*f+ix]];return q[0]*a+q[1]*b+q[2]*c;};
      const n000=dg(x0,y0,z0,xf,yf,zf),n100=dg(x1,y0,z0,xf-1,yf,zf),n010=dg(x0,y1,z0,xf,yf-1,zf),n110=dg(x1,y1,z0,xf-1,yf-1,zf);
      const n001=dg(x0,y0,z1,xf,yf,zf-1),n101=dg(x1,y0,z1,xf-1,yf,zf-1),n011=dg(x0,y1,z1,xf,yf-1,zf-1),n111=dg(x1,y1,z1,xf-1,yf-1,zf-1);
      const a0=n000+(n100-n000)*uu,a1=n010+(n110-n010)*uu,a2=n001+(n101-n001)*uu,a3=n011+(n111-n011)*uu;
      return (a0+(a1-a0)*vv)*(1-ww)+(a2+(a3-a2)*vv)*ww;
    }
    const BINS=1024,hist=new Uint32Array(BINS);
    for(let z=0;z<N;z++)for(let y=0;y<N;y++)for(let x=0;x<N;x++){
      const u=(x+.5)/N,v=(y+.5)/N,w=(z+.5)/N,i=(z*N+y)*N+x;
      const w0=1-worley(0,u,v,w),w1=1-worley(1,u,v,w),w2=1-worley(2,u,v,w);
      const per=sat(.5+.55*(perlin(0,u,v,w)*.55+perlin(1,u,v,w)*.30+perlin(2,u,v,w)*.15)/.7);
      const wor=w0*.42+w1*.32+w2*.26;
      const pw=wor+per*(1-wor);              // remap(perlin, 0, 1, worley, 1)
      R[i]=pw;hist[min(BINS-1,floor(sat(pw)*BINS))]++;
      const o=i*4;data[o+1]=floor(sat(w0)*255+.5);data[o+2]=floor(sat(w1)*255+.5);data[o+3]=floor(sat(w2)*255+.5);
    }
    // equaliza a forma (CDF): a distribuição fica ~uniforme em 0..1, então "cobertura c" preenche ~c da camada
    const cdf=new Float32Array(BINS);let acc=0;for(let b=0;b<BINS;b++){acc+=hist[b];cdf[b]=acc/(N*N*N);}
    for(let i=0;i<N*N*N;i++){const b=min(BINS-1,floor(sat(R[i])*BINS));data[i*4]=floor(sat(cdf[b])*255+.5);}
    return {size:N,data,seed};
  }
  let NOISE=null;
  const noise=()=>NOISE||(NOISE=buildNoise(CFG.seed));
  function setSeed(s){s=fin(s,CFG.seed)|0;if(s!==CFG.seed||!NOISE){CFG.seed=s;NOISE=null;noise();}return NOISE;}

  /* amostra trilinear periódica de um canal (mesma convenção do GL: centros de texel em (i+.5)/N, REPEAT, LINEAR) */
  function tex(ch,u,v,w){
    const n=noise(),N=n.size,d=n.data,x=u*N-.5,y=v*N-.5,z=w*N-.5,x0=floor(x),y0=floor(y),z0=floor(z),fx=x-x0,fy=y-y0,fz=z-z0;
    const i0=((x0%N)+N)%N,j0=((y0%N)+N)%N,k0=((z0%N)+N)%N,i1=(i0+1)%N,j1=(j0+1)%N,k1=(k0+1)%N;
    const g=(i,j,k)=>d[((k*N+j)*N+i)*4+ch];
    const a=g(i0,j0,k0)+(g(i1,j0,k0)-g(i0,j0,k0))*fx,b=g(i0,j1,k0)+(g(i1,j1,k0)-g(i0,j1,k0))*fx,
          c=g(i0,j0,k1)+(g(i1,j0,k1)-g(i0,j0,k1))*fx,e=g(i0,j1,k1)+(g(i1,j1,k1)-g(i0,j1,k1))*fx;
    return ((a+(b-a)*fy)*(1-fz)+(c+(e-c)*fy)*fz)/255;
  }

  /* ============================ estado: tempo, vento, sol ============================ */
  const PROFILES={sol:{fair:.30,ci:.45},tarde:{fair:.42,ci:.60},garoa:{fair:.35,ci:.12},chuva:{fair:.35,ci:0},tempestade:{fair:.40,ci:0},amanhecer:{fair:.38,ci:.55},noite:{fair:.30,ci:.30}};
  const S={
    fair:.30,ci:.45,           // cobertura de bom tempo (cumulus) e quantidade de cirrus, suavizados no tempo
    rain:0,frente:4500,ox:0,oz:0,storming:0,   // do clima (climaMapa): chuva global, posição da frente, origem e se o perfil atual é a tempestade
    drift:{x:0,z:0},driftT:0,vel:{x:0,z:0},      // deslocamento acumulado (m) do campo de nuvens em driftT e velocidade (m/s) para extrapolar
    sun:[0,1,0],profile:'sol'
  };
  function set(o){   // define o estado direto (testes, carga, snap)
    if(!o)return S;
    for(const k of ['fair','ci','rain','frente','ox','oz','storming'])if(o[k]!==undefined)S[k]=fin(o[k],S[k]);
    if(o.drift){S.drift.x=fin(o.drift.x,0);S.drift.z=fin(o.drift.z,0);}
    if(o.driftT!==undefined)S.driftT=fin(o.driftT,0);
    if(o.vel){S.vel.x=fin(o.vel.x,0);S.vel.z=fin(o.vel.z,0);}
    if(o.sun){const n=hypot(o.sun[0],o.sun[1],o.sun[2])||1;S.sun[0]=o.sun[0]/n;S.sun[1]=o.sun[1]/n;S.sun[2]=o.sun[2]/n;}
    if(o.windDir!==undefined)CFG.windDir=fin(o.windDir,CFG.windDir);
    return S;
  }
  const driftAt=t=>{const dt=fin(t,S.driftT)-S.driftT;return {x:S.drift.x+S.vel.x*dt,z:S.drift.z+S.vel.z*dt};};
  /* lê o clima do jogo (climaMapa) de forma preguiçosa e somente leitura, como Env */
  function readClimate(){
    if(typeof climaMapa==='undefined'||!climaMapa)return null;
    const c=climaMapa,o=c.origemFrente||{x:0,y:0};
    return {profile:c.estado,rain:c.intensidade,frente:c.frente,ox:o.x,oz:o.z!==undefined?o.z:o.y,storming:c.estado==='tempestade'?1:0};
  }
  /* atualiza o estado a cada quadro. dt em s (0 em pausa); `snap` salta direto para o alvo (carga, corte). */
  function update(dt,clima,opts){
    clima=clima||readClimate();if(!clima)return S;
    const pr=PROFILES[clima.profile]||PROFILES.sol,k=opts&&opts.snap?1:1-exp(-max(0,fin(dt,0))/14);
    S.fair+=(pr.fair-S.fair)*k;S.ci+=(pr.ci-S.ci)*k;S.profile=clima.profile||S.profile;
    S.rain=clamp(fin(clima.rain,0),0,1);S.frente=fin(clima.frente,4500);S.ox=fin(clima.ox,0);S.oz=fin(clima.oz,0);S.storming=clima.storming?1:0;
    if(clima.drift){S.drift.x=fin(clima.drift.x,0);S.drift.z=fin(clima.drift.z,0);S.driftT=fin(clima.t,S.driftT);}
    if(clima.vel){S.vel.x=fin(clima.vel.x,0);S.vel.z=fin(clima.vel.z,0);}
    if(clima.sun)set({sun:clima.sun});
    return S;
  }

  /* ============================ mapa de tempo por posição ============================ */
  /* (x,z) = posição de mundo (frente/chuva); (xs,zs) = posição advectada (agrupamento, cirrus) */
  function weather(x,z,xs,zs,o){
    const amp=1-smooth(3650,4450,S.frente),edge=(x-S.ox)*CFG.front.x+(z-S.oz)*CFG.front.z;
    const front=smooth(-460,520,edge-S.frente)*amp;
    const rain=S.storming?front:max(S.rain,front),storm=(S.storming||amp>0)?front:0;
    const m=tex(0,xs/CFG.weatherTile,.31,zs/CFG.weatherTile)-.5;   // agrupamento: -.5..+.5
    const rs=smooth(.03,.30,rain),mod=(c)=>sat(c+m*3.2*c*(1-c));
    o.rain=rain;o.storm=storm;
    o.wCb=storm;o.wSt=(1-storm)*rs;o.wCu=(1-storm)*(1-rs);
    o.cCu=mod(S.fair);o.cSt=mod(sat(.55+.4*rain));o.cCb=mod(sat(.52+.32*storm));
    const ci=S.ci*(1-max(rain,storm));o.wCi=ci>.002?1:0;o.cCi=sat(ci*(1+1.2*m));
    return o;
  }
  const W0={};
  /* contrato público (G4/chuva e ferramentas): cobertura efetiva, tipo dominante, pesos, base/topo, chuva/tempestade locais. Tudo em SI. */
  function weatherAt(x,z,t){
    x=fin(x,0);z=fin(z,0);const d=driftAt(t),w=weather(x,z,x-d.x,z-d.z,{});
    const sum=Math.max(1e-6,w.wSt+w.wCu+w.wCb);
    const cov=(w.wSt*w.cSt+w.wCu*w.cCu+w.wCb*w.cCb)/sum;
    const weights={stratus:w.wSt,cumulus:w.wCu,cumulonimbus:w.wCb,cirrus:w.cCi};
    let type='cumulus',bw=w.wCu;if(w.wSt>bw){type='stratus';bw=w.wSt;}if(w.wCb>bw){type='cumulonimbus';bw=w.wCb;}
    if(cov<.04&&w.cCi>.04)type='cirrus';
    const baseM=(w.wSt*TY.st.base+w.wCu*TY.cu.base+w.wCb*TY.cb.base)/sum,topM=(w.wSt*TY.st.top+w.wCu*TY.cu.top+w.wCb*TY.cb.top)/sum;
    return {coverage:cov,cirrusCoverage:w.cCi,type,weights,baseM,topM,rain01:w.rain,storm01:w.storm};
  }

  /* ============================ densidade ============================ */
  const RAMP=CFG.ramp;
  const remap=(n,cov)=>sat((n-(1-(1+RAMP)*cov))/RAMP);   // thr = mix(1, -RAMP, cov): cobertura 0 => 0 em todo lugar; 1 => 1 em todo lugar
  const prSt=h=>smooth(0,.12,h)*(1-smooth(.35,1,h));
  const prCu=(h,nn)=>smooth(0,.07,h)*(1-smooth(.2,1,h/(.35+.65*nn)));
  const prCb=(h,nn)=>smooth(0,.05,h)*(1-smooth(.62,1,h/(.55+.45*nn)));
  const prCi=h=>smooth(0,.5,h)*(1-smooth(.5,1,h));
  const COSW=Math.cos(CFG.windDir),SINW=Math.sin(CFG.windDir);
  /* extinção (1/m) no ponto, com tempo `w` já avaliado e coordenadas advectadas (xs,zs); low = só a forma (luz/sombra), sem erosão */
  function density(w,xs,y,zs,low){
    if(y<CFG.yMin||y>CFG.ciTop)return 0;
    let s=0;
    if(y<=CFG.yMaxStorm&&(w.wSt+w.wCu+w.wCb)>.002){
      const n=tex(0,xs/CFG.shapeTile[0],y/CFG.shapeTile[1],zs/CFG.shapeTile[2]);
      let D=.5,dtl=false;
      const getD=()=>{if(!dtl){dtl=true;if(!low)D=tex(1,xs/CFG.detailTile[0],y/CFG.detailTile[1],zs/CFG.detailTile[2])*.55+tex(2,xs/CFG.detailTile[0]*1.7,y/CFG.detailTile[1]*1.7,zs/CFG.detailTile[2]*1.7)*.30+tex(3,xs/CFG.detailTile[0]*3.1,y/CFG.detailTile[1]*3.1,zs/CFG.detailTile[2]*3.1)*.15;}return D;};
      if(w.wSt>.002&&y<=TY.st.top){const h=(y-TY.st.base)/(TY.st.top-TY.st.base);
        if(h>0){const nn=remap(n,w.cSt),p=prSt(h);if(p>0&&nn>0){const e=TY.st.ero*(.3+.7*h);s+=w.wSt*p*sat((nn-(1-getD())*e)*CFG.edge)*TY.st.sigma;}}}
      if(w.wCu>.002&&y<=TY.cu.top){const h=(y-TY.cu.base)/(TY.cu.top-TY.cu.base);
        if(h>0){const nn=remap(n,w.cCu),p=prCu(h,nn);if(p>0&&nn>0){const e=TY.cu.ero*(.3+.7*h);s+=w.wCu*p*sat((nn-(1-getD())*e)*CFG.edge)*TY.cu.sigma;}}}
      if(w.wCb>.002&&y<=TY.cb.top){const h=(y-TY.cb.base)/(TY.cb.top-TY.cb.base);
        if(h>0){const nn=remap(n,w.cCb),p=prCb(h,nn);if(p>0&&nn>0){const e=TY.cb.ero*(.3+.7*h);s+=w.wCb*p*sat((nn-(1-getD())*e)*CFG.edge)*TY.cb.sigma;}}}
    }
    if(w.wCi>0&&y>=TY.ci.base&&y<=TY.ci.top&&w.cCi>.002){   // cirrus: ruído esticado ao longo do vento (u: a favor, v: através)
      const along=xs*COSW+zs*SINW,cross=-xs*SINW+zs*COSW,h=(y-TY.ci.base)/(TY.ci.top-TY.ci.base);
      const n=tex(0,along/15000+.17,.43,cross/3000+.61),nn=remap(n,w.cCi);
      const D=low?.5:tex(1,along/3600,.21,cross/600);
      s+=prCi(h)*sat((nn-(1-D)*TY.ci.ero)*CFG.edge)*TY.ci.sigma;
    }
    return s;
  }
  const WD={};
  function densityAt(x,y,z,t,low){
    x=fin(x,0);y=fin(y,0);z=fin(z,0);
    if(y<CFG.yMin||y>CFG.ciTop)return 0;
    const d=driftAt(t),xs=x-d.x,zs=z-d.z;
    return density(weather(x,z,xs,zs,WD),xs,y,zs,!!low);
  }

  /* ============================ luz rumo ao sol e sombra ============================ */
  function lightDir(out){const s=S.sun,y=max(s[1],CFG.lightMinY),n=hypot(s[0],y,s[2])||1;out[0]=s[0]/n;out[1]=y/n;out[2]=s[2]/n;return out;}
  const LD=[0,1,0];
  /* profundidade óptica (adimensional) de (x,y,z) até sair da camada, na direção da luz; tempo avaliado no ponto de partida */
  function opticalDepthToSun(x,y,z,t){
    x=fin(x,0);y=fin(y,0);z=fin(z,0);
    const d=driftAt(t),xs=x-d.x,zs=z-d.z,w=weather(x,z,xs,zs,WD);lightDir(LD);
    let tau=0,pos=0,L=CFG.lightL0;
    for(let i=0;i<CFG.lightSteps;i++){
      const c=pos+L*.5;
      tau+=density(w,xs+LD[0]*c,y+LD[1]*c,zs+LD[2]*c,true)*L;
      pos+=L;L*=2;
    }
    return tau;
  }
  const transmittanceToSun=(x,y,z,t)=>exp(-opticalDepthToSun(x,y,z,t));
  /* profundidade óptica integrada ao longo de um raio (dx,dy,dz unitário) por `len` m, com `steps` amostras no ponto médio: crescente com len */
  function opticalDepthAlong(x,y,z,dx,dy,dz,len,t,steps){
    const dt0=fin(len,0)/steps,dr=driftAt(t);let tau=0;
    for(let i=0;i<steps;i++){
      const c=(i+.5)*dt0,px=x+dx*c,py=y+dy*c,pz=z+dz*c,xs=px-dr.x,zs=pz-dr.z;
      tau+=density(weather(px,pz,xs,zs,WD),xs,py,zs,false)*dt0;
    }
    return tau;
  }
  /* SOMBRA no chão: transmittance da luz solar direta até a superfície (x,z,y=gy), ∈[0,1]. 1 com o sol baixo demais (a sombra projetada seria irrelevante e instável). */
  function shadowAt(x,z,t,gy){
    x=fin(x,0);z=fin(z,0);gy=fin(gy,0);const sy=S.sun[1];
    if(sy<.04)return 1;
    const sx=S.sun[0],sz=S.sun[2],d=driftAt(t);
    const top=S.storming||S.frente<4440?CFG.yMaxStorm:CFG.yMaxCalm;
    const s0=max(0,(CFG.yMin-gy)/sy),s1=min(CFG.shadowRange,(top-gy)/sy);
    if(s1<=s0)return 1;
    const N=CFG.shadowSteps,ds=(s1-s0)/N;let tau=0;
    for(let i=0;i<N;i++){
      const c=s0+(i+.5)*ds,px=x+sx*c,py=gy+sy*c,pz=z+sz*c,xs=px-d.x,zs=pz-d.z;
      tau+=density(weather(px,pz,xs,zs,WD),xs,py,zs,true)*ds;
    }
    // cirrus (fino, translúcido): contribui pouco, mas existe
    return exp(-tau);
  }

  /* ============================ GLSL (mesmo modelo, para o ray marching) ============================ */
  function glsl(opts){
    opts=opts||{};const f=v=>{const s=String(+v);return s.indexOf('.')<0&&s.indexOf('e')<0?s+'.0':s;};
    const t=TY;
    return `
#define NC_YMIN ${f(CFG.yMin)}
#define NC_CIB ${f(CFG.ciBase)}
#define NC_CIT ${f(CFG.ciTop)}
#define NC_FAR ${f(CFG.far)}
#define NC_RAMP ${f(CFG.ramp)}
#define NC_EDGE ${f(CFG.edge)}
uniform sampler3D tNoise;
uniform vec2 uDrift;           // deslocamento acumulado (m) do campo, em Env.cloudDrift
uniform vec4 uWa;              // x: chuva global, y: distância da frente, z/w: origem da frente (x,z)
uniform vec4 uWb;              // x: perfil atual é a tempestade (0/1), y: cobertura de bom tempo, z: cirrus, w: topo da camada baixa (m)
float ncSat(float x){return clamp(x,0.,1.);}
float ncSm(float a,float b,float x){float t=clamp((x-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
float ncTex(int ch,vec3 c){vec4 s=textureLod(tNoise,c,0.);return ch==0?s.r:(ch==1?s.g:(ch==2?s.b:s.a));}
struct NcW{float wSt,wCu,wCb,wCi,cSt,cCu,cCb,cCi,rain,storm;};
NcW ncWeather(vec2 xz,vec2 xzs){
  NcW o;
  float amp=1.-ncSm(3650.,4450.,uWa.y);
  float edge=dot(xz-uWa.zw,vec2(${f(CFG.front.x)},${f(CFG.front.z)}));
  float front=ncSm(-460.,520.,edge-uWa.y)*amp;
  float rain=uWb.x>.5?front:max(uWa.x,front);
  float storm=(uWb.x>.5||amp>0.)?front:0.;
  float m=textureLod(tNoise,vec3(xzs.x/${f(CFG.weatherTile)},.31,xzs.y/${f(CFG.weatherTile)}),0.).r-.5;
  float rs=ncSm(.03,.30,rain);
  float cu=uWb.y,st=ncSat(.55+.4*rain),cb=ncSat(.52+.32*storm);
  o.rain=rain;o.storm=storm;
  o.wCb=storm;o.wSt=(1.-storm)*rs;o.wCu=(1.-storm)*(1.-rs);
  o.cCu=ncSat(cu+m*3.2*cu*(1.-cu));o.cSt=ncSat(st+m*3.2*st*(1.-st));o.cCb=ncSat(cb+m*3.2*cb*(1.-cb));
  float ci=uWb.z*(1.-max(rain,storm));
  o.wCi=ci>.002?1.:0.;o.cCi=ncSat(ci*(1.+1.2*m));
  return o;
}
float ncRemap(float n,float cov){return ncSat((n-(1.-(1.+NC_RAMP)*cov))/NC_RAMP);}
float ncDensity(NcW w,vec3 q,bool low){   // q = ponto com xz já advectado (q.xz = p.xz - drift)
  float y=q.y;
  if(y<NC_YMIN||y>NC_CIT)return 0.;
  float s=0.;
  if(y<=${f(CFG.yMaxStorm)}&&(w.wSt+w.wCu+w.wCb)>.002){
    float n=ncTex(0,vec3(q.x/${f(CFG.shapeTile[0])},y/${f(CFG.shapeTile[1])},q.z/${f(CFG.shapeTile[2])}));
    float D=.5;
    if(!low)D=ncTex(1,vec3(q.x/${f(CFG.detailTile[0])},y/${f(CFG.detailTile[1])},q.z/${f(CFG.detailTile[2])}))*.55
             +ncTex(2,vec3(q.x/${f(CFG.detailTile[0])},y/${f(CFG.detailTile[1])},q.z/${f(CFG.detailTile[2])})*1.7)*.30
             +ncTex(3,vec3(q.x/${f(CFG.detailTile[0])},y/${f(CFG.detailTile[1])},q.z/${f(CFG.detailTile[2])})*3.1)*.15;
    if(w.wSt>.002&&y<=${f(t.st.top)}){float h=(y-${f(t.st.base)})/${f(t.st.top-t.st.base)};
      if(h>0.){float nn=ncRemap(n,w.cSt),p=ncSm(0.,.12,h)*(1.-ncSm(.35,1.,h));
        if(p>0.&&nn>0.)s+=w.wSt*p*ncSat((nn-(1.-D)*${f(t.st.ero)}*(.3+.7*h))*NC_EDGE)*${f(t.st.sigma)};}}
    if(w.wCu>.002&&y<=${f(t.cu.top)}){float h=(y-${f(t.cu.base)})/${f(t.cu.top-t.cu.base)};
      if(h>0.){float nn=ncRemap(n,w.cCu),p=ncSm(0.,.07,h)*(1.-ncSm(.2,1.,h/(.35+.65*nn)));
        if(p>0.&&nn>0.)s+=w.wCu*p*ncSat((nn-(1.-D)*${f(t.cu.ero)}*(.3+.7*h))*NC_EDGE)*${f(t.cu.sigma)};}}
    if(w.wCb>.002&&y<=${f(t.cb.top)}){float h=(y-${f(t.cb.base)})/${f(t.cb.top-t.cb.base)};
      if(h>0.){float nn=ncRemap(n,w.cCb),p=ncSm(0.,.05,h)*(1.-ncSm(.62,1.,h/(.55+.45*nn)));
        if(p>0.&&nn>0.)s+=w.wCb*p*ncSat((nn-(1.-D)*${f(t.cb.ero)}*(.3+.7*h))*NC_EDGE)*${f(t.cb.sigma)};}}
  }
  if(w.wCi>0.&&y>=NC_CIB&&y<=NC_CIT&&w.cCi>.002){
    float along=q.x*${f(Math.cos(CFG.windDir))}+q.z*${f(Math.sin(CFG.windDir))},cross=-q.x*${f(Math.sin(CFG.windDir))}+q.z*${f(Math.cos(CFG.windDir))};
    float h=(y-NC_CIB)/${f(t.ci.top-t.ci.base)};
    float n=ncTex(0,vec3(along/15000.+.17,.43,cross/3000.+.61)),nn=ncRemap(n,w.cCi);
    float D=low?.5:ncTex(1,vec3(along/3600.,.21,cross/600.));
    s+=ncSm(0.,.5,h)*(1.-ncSm(.5,1.,h))*ncSat((nn-(1.-D)*${f(t.ci.ero)})*NC_EDGE)*${f(t.ci.sigma)};
  }
  return s;
}
`;
  }

  return {version:1,CFG,PROFILES,state:S,buildNoise,noise,setSeed,tex,set,update,readClimate,driftAt,weather,weatherAt,density:densityAt,densityAt,
    opticalDepthToSun,transmittanceToSun,opticalDepthAlong,shadowAt,lightDir,glsl,smooth,sat,remap};
})();
