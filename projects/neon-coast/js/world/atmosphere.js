/* NEON COAST — Dynamic World, Gate 2: núcleo físico da atmosfera (Atmos)
   Espalhamento Rayleigh + Mie + absorção de ozônio, LUT 2D de transmittance, radiância do céu por direção,
   perspectiva aérea e irradiância solar. Sem THREE, sem DOM, sem laço do jogo: seguro no editor (window.NEON_EDITOR) e em node (vm).

   UNIDADES (SI): distâncias e altitudes em m; coeficientes em 1/m; irradiância solar em W/m² por canal (R,G,B) medida
   num plano perpendicular aos raios; radiância em W/m²/sr por canal. Direções são vetores unitários no mundo do jogo
   (x = leste, y = cima, z = sul). Fases: Rayleigh 3/(16π)(1+cos²θ); Mie Henyey–Greenstein normalizada (g≈0,76).

   MODELO (o que é físico e o que é aproximação):
   - Físico: coeficientes de Hillaire (2020) para Rayleigh/Mie/ozônio, densidades exponenciais (escalas 8 km e 1,2 km, ozônio em tenda
     centrada em 25 km), transmittance exata por integração numérica, single scattering com sombra do planeta na luz solar
     (crepúsculo natural: pontos altos continuam iluminados com o sol abaixo do horizonte geométrico).
   - Aproximação: multi-scattering é UMA correção heurística isotrópica (kms) por canal, não a solução de Hillaire; a Terra é uma esfera
     lisa sem albedo do solo (sem luz refletida pelo chão no céu); sem refração atmosférica; ozônio por tenda; o "piso noturno" (NIGHT_L) é
     um valor constante que representa airglow + luz estelar/lunar (a Lua não é simulada fisicamente no céu); abaixo do horizonte a
     radiância é a do horizonte (não há solo no domo).
   - O HDR do céu vive até `display()`: exposição + tonemap (mesma curva ACES do post.js) + sRGB, tanto no domo quanto no fog por pixel (sky.js lê esta mesma LUT).
     O render target da cena (post.js) agora é half float quando a GPU deixa (POST.hdr), mas a cena em si segue "display-referred": só o céu/fog passa por esta cadeia.
   - Exposição: `autoExposure` abaixo é um modelo SINTÉTICO (só pela elevação do sol, sem olhar a imagem). A adaptação real da cena (luminância média medida na GPU,
     com adaptação temporal) fica em post.js e entra apenas como correção suave e limitada por cima desta (modo híbrido), para não aplicar exposição dupla. */
'use strict';
var Atmos=(()=>{
  const PI=Math.PI,TAU=PI*2;
  const {sqrt,exp,abs,pow,sin,cos,hypot,max,min,floor}=Math;   // atalhos (rápido também em vm)
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};

  /* ---------- parâmetros físicos ---------- */
  const RB=6360e3,RT=6460e3,HTOP=RT-RB;                 // raio da Terra e do topo da atmosfera (m)
  const HH=sqrt(RT*RT-RB*RB);                      // distância ao horizonte a partir do topo (m)
  const P={
    rayleighBeta:[5.802e-6,13.558e-6,33.1e-6],          // 1/m ao nível do mar, ~(680,550,440) nm
    rayleighH:8000,
    mieScat:3.996e-6,mieAbs:0.444e-6,mieH:1200,mieG:0.76, // 1/m ao nível do mar
    ozone:true,ozoneBeta:[0.650e-6,1.881e-6,0.085e-6],ozoneCenter:25000,ozoneHalf:15000,
    sunE0:[480,458,423],                                // W/m² por canal no topo (≈1361 W/m² no total)
    sunAngRadius:0.00465,                               // rad (0,266°)
    kms:[0,0,0],                                        // multi-scattering heurístico (preenchido abaixo)
    nightL:[0.03,0.056,0.15]                            // W/m²/sr: piso noturno do céu (airglow+estrelas+lua; ainda ~100x o real, compensado pela auto-exposição)
  };
  /* kms ~ 1,4 × espessura óptica vertical Rayleigh por canal: a fração da luz espalhada que volta a ser espalhada cresce para o azul */
  for(let k=0;k<3;k++)P.kms[k]=min(0.9,1.4*P.rayleighBeta[k]*P.rayleighH);
  const EXPOSURE=0.04;                                  // exposição fixa de "câmera" (radiância W/m²/sr → entrada do tonemap)

  /* ---------- densidades ---------- */
  let dR=0,dM=0,dO=0;
  function dens(h){
    if(h<0)h=0;
    dR=exp(-h/P.rayleighH);dM=exp(-h/P.mieH);
    const o=1-abs(h-P.ozoneCenter)/P.ozoneHalf;dO=P.ozone&&o>0?o:0;
  }
  const extK=k=>P.rayleighBeta[k]*dR+(P.mieScat+P.mieAbs)*dM+P.ozoneBeta[k]*dO;

  const distToTop=(r,mu)=>-r*mu+sqrt(max(0,r*r*(mu*mu-1)+RT*RT));
  const horizonMu=r=>-sqrt(max(0,1-(RB*RB)/(r*r)));          // abaixo disso o raio bate no planeta

  /* ---------- LUT de transmittance (Hillaire): x_r = ρ/H (altitude, denso perto do chão), x_mu = (d-dmin)/(dmax-dmin) ---------- */
  const TW=256,TH=64,TSTEPS=24;
  const TLUT=new Float32Array(TW*TH*3);
  function lutToParams(xmu,xr,out){
    const rho=xr*HH,r=sqrt(rho*rho+RB*RB),dmin=RT-r,dmax=rho+HH,d=dmin+xmu*(dmax-dmin);
    out[0]=r;out[1]=d<=1e-9?1:clamp((HH*HH-rho*rho-d*d)/(2*r*d),-1,1);
  }
  function odTo(r,mu,N,od){                                            // ∫ extinção de (r,mu) até o topo, passos quadráticos
    const d=distToTop(r,mu);od[0]=od[1]=od[2]=0;
    for(let i=0;i<N;i++){
      const a=i/N,b=(i+1)/N,t0=d*a*a,t1=d*b*b,dt=t1-t0,tm=.5*(t0+t1);
      dens(sqrt(r*r+tm*tm+2*r*mu*tm)-RB);
      od[0]+=extK(0)*dt;od[1]+=extK(1)*dt;od[2]+=extK(2)*dt;
    }
  }
  (function buildTransmittance(){
    const pm=[0,0],od=[0,0,0];
    for(let y=0;y<TH;y++)for(let x=0;x<TW;x++){
      lutToParams((x+.5)/TW,(y+.5)/TH,pm);odTo(pm[0],pm[1],TSTEPS,od);
      const o=(y*TW+x)*3;TLUT[o]=exp(-od[0]);TLUT[o+1]=exp(-od[1]);TLUT[o+2]=exp(-od[2]);
    }
  })();
  /* T de (r,mu) até o topo; 0 se o planeta bloqueia. Interpola bilinear. */
  function trTop(r,mu,out){
    if(r<RB)r=RB;else if(r>RT)r=RT;
    if(mu<horizonMu(r)){out[0]=out[1]=out[2]=0;return out;}
    const rho=sqrt(max(0,r*r-RB*RB)),d=distToTop(r,mu),dmin=RT-r,dmax=rho+HH;
    const xm=clamp((d-dmin)/(dmax-dmin),0,1),xr=clamp(rho/HH,0,1);
    const fx=clamp(xm*TW-.5,0,TW-1),fy=clamp(xr*TH-.5,0,TH-1),x0=min(TW-2,floor(fx)),y0=min(TH-2,floor(fy)),tx=fx-x0,ty=fy-y0;
    for(let k=0;k<3;k++){
      const a=TLUT[(y0*TW+x0)*3+k],b=TLUT[(y0*TW+x0+1)*3+k],c=TLUT[((y0+1)*TW+x0)*3+k],e=TLUT[((y0+1)*TW+x0+1)*3+k];
      out[k]=(a+(b-a)*tx)*(1-ty)+(c+(e-c)*tx)*ty;
    }
    return out;
  }

  /* ---------- sol ---------- */
  /* Direção solar do jogo (a MESMA usada pela luz do mundo, pelo domo e pelo disco solar). */
  function sunDirection(hour,out){
    const ang=(hour-6)/24*TAU,sy=sin(ang),sx=cos(ang);
    let x=sx*0.85,y=sy,z=0.5;const n=hypot(x,y,z);
    out[0]=x/n;out[1]=y/n;out[2]=z/n;return out;
  }
  /* Irradiância solar direta (W/m², plano perpendicular ao sol) a altitude h (m) com seno de elevação sinEl.
     Disco de raio angular finito: o pôr do sol é suave (vis). */
  function sunIrradiance(h,sinEl,out){
    const r=RB+clamp(h,0,HTOP-1),muH=horizonMu(r),w=P.sunAngRadius;
    const vis=smooth(muH-w,muH+w,sinEl);
    if(vis<=0){out[0]=out[1]=out[2]=0;return out;}
    trTop(r,max(sinEl,muH),out);
    for(let k=0;k<3;k++)out[k]*=P.sunE0[k]*vis;
    return out;
  }
  const hg=(c,g)=>(1-g*g)/(4*PI*pow(max(1e-6,1+g*g-2*g*c),1.5));
  const phaseR=c=>3/(16*PI)*(1+c*c);

  /* ---------- raymarch de single scattering + multi-scattering heurístico ----------
     Câmera a r0 (raio desde o centro da Terra), direção com seno de elevação muV, sol com seno muS, cosVS = V·S, até tmax.
     Devolve radiância L (W/m²/sr) em L[0..2] e transmittance do trecho em T[0..2]. */
  const tmpT=[0,0,0];
  function march(r0,muV,muS,cosVS,tmax,N,L,T){
    const pr=phaseR(cosVS),pm=hg(cosVS,P.mieG),inv4pi=1/(4*PI);
    let o0=0,o1=0,o2=0,l0=0,l1=0,l2=0;
    for(let i=0;i<N;i++){
      const a=i/N,b=(i+1)/N,t0=tmax*a*a,t1=tmax*b*b,dt=t1-t0,tm=.5*(t0+t1);
      const r=sqrt(r0*r0+tm*tm+2*r0*muV*tm);
      dens(r-RB);
      const e0=extK(0)*dt,e1=extK(1)*dt,e2=extK(2)*dt;
      const v0=exp(-(o0+.5*e0)),v1=exp(-(o1+.5*e1)),v2=exp(-(o2+.5*e2));
      const muSp=(r0*muS+tm*cosVS)/r;
      trTop(r,muSp,tmpT);
      if(tmpT[0]>0||tmpT[1]>0||tmpT[2]>0){
        const mieS=P.mieScat*dM;
        for(let k=0;k<3;k++){
          const sR=P.rayleighBeta[k]*dR,sc=P.sunE0[k]*tmpT[k]*(k===0?v0:k===1?v1:v2)*dt;
          const s1=sc*(sR*pr+mieS*pm),s2=sc*(sR+mieS)*inv4pi*P.kms[k];
          if(k===0)l0+=s1+s2;else if(k===1)l1+=s1+s2;else l2+=s1+s2;
        }
      }
      o0+=e0;o1+=e1;o2+=e2;
    }
    L[0]=l0;L[1]=l1;L[2]=l2;
    if(T){T[0]=exp(-o0);T[1]=exp(-o1);T[2]=exp(-o2);}
  }
  const addNight=L=>{L[0]+=P.nightL[0];L[1]+=P.nightL[1];L[2]+=P.nightL[2];return L;};

  /* Radiância do céu (integração direta, sem LUT) na direção (dx,dy,dz) com o sol em (sx,sy,sz), câmera a altitude h (m). */
  function skyRadiance(dx,dy,dz,sx,sy,sz,h,out,N){
    const r0=RB+clamp(h,0,2e5);
    let cosVS,mv;
    if(dy>0){mv=min(1,dy);cosVS=dx*sx+dy*sy+dz*sz;}
    else{const hl=hypot(dx,dz);mv=0;cosVS=hl>1e-9?(dx*sx+dz*sz)/hl:0;}   // abaixo do horizonte: radiância do horizonte (sem solo)
    march(r0,mv,clamp(sy,-1,1),clamp(cosVS,-1,1),distToTop(r0,mv),N||24,out,null);
    return addNight(out);
  }
  /* Perspectiva aérea: transmittance T e luz espalhada L ao longo de `dist` m na direção com elevação sinV, a altitude h. */
  function aerial(dist,sinV,cosVS,sinSun,h,L,T,N){
    const r0=RB+clamp(h,0,2e5),mv=clamp(sinV,-1,1);
    march(r0,mv,clamp(sinSun,-1,1),clamp(cosVS,-1,1),clamp(dist,0,distToTop(r0,mv)),N||8,L,T);   // além do topo da atmosfera não há mais o que integrar
    return L;
  }

  /* ---------- LUT do céu: (azimute relativo ao sol φ∈[0,π], elevação e∈[0,π/2]); simétrica em torno do eixo do sol ----------
     Textura RGBA float W×H: x = sqrt(φ/π), y = sqrt(e/(π/2)) (denso perto do sol e do horizonte). */
  function skyLutRows(buf,W,H,h,sinSun,steps,row0,row1){
    const r0=RB+clamp(h,0,2e5),epsS=Math.asin(clamp(sinSun,-1,1)),cs=cos(epsS),L=[0,0,0],T=[0,0,0];
    for(let j=row0;j<row1;j++){
      const v=(j+.5)/H,e=PI/2*v*v,sinE=sin(e),cosE=cos(e),tmax=distToTop(r0,sinE);
      for(let i=0;i<W;i++){
        const u=(i+.5)/W,phi=PI*u*u,cosVS=clamp(cosE*cos(phi)*cs+sinE*sinSun,-1,1);
        march(r0,sinE,sinSun,cosVS,tmax,steps,L,T);addNight(L);
        const o=(j*W+i)*4;buf[o]=L[0];buf[o+1]=L[1];buf[o+2]=L[2];buf[o+3]=1;
      }
    }
  }
  /* amostra bilinear da LUT do céu (mesma convenção da textura/GLSL) */
  function skyLutSample(buf,W,H,e,phi,out){
    const u=sqrt(clamp(phi,0,PI)/PI),v=sqrt(clamp(e,0,PI/2)/(PI/2));
    const fx=clamp(u*W-.5,0,W-1),fy=clamp(v*H-.5,0,H-1),x0=min(W-2,floor(fx)),y0=min(H-2,floor(fy)),tx=fx-x0,ty=fy-y0;
    for(let k=0;k<3;k++){
      const a=buf[(y0*W+x0)*4+k],b=buf[(y0*W+x0+1)*4+k],c=buf[((y0+1)*W+x0)*4+k],d=buf[((y0+1)*W+x0+1)*4+k];
      out[k]=(a+(b-a)*tx)*(1-ty)+(c+(d-c)*tx)*ty;
    }
    return out;
  }
  /* irradiância do céu sobre um plano horizontal (W/m²) = ∫ L cosθ dΩ, a partir da LUT */
  function skyIrradiance(buf,W,H,out){
    let s0=0,s1=0,s2=0;
    for(let j=0;j<H;j++){
      const v=(j+.5)/H,e=PI/2*v*v,de=PI*v/H,w=sin(e)*cos(e)*de;
      for(let i=0;i<W;i++){
        const u=(i+.5)/W,dphi=2*PI*u/W,o=(j*W+i)*4;
        s0+=buf[o]*w*dphi;s1+=buf[o+1]*w*dphi;s2+=buf[o+2]*w*dphi;
      }
    }
    out[0]=2*s0;out[1]=2*s1;out[2]=2*s2;return out;                     // ×2: φ só cobre [0,π]
  }

  /* ---------- exibição: exposição + tonemap (ACES, mesma curva do post.js) + sRGB ---------- */
  const aces=x=>{x=x<0?0:x;return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0,1);};
  const srgb=x=>x<=0.0031308?12.92*x:1.055*pow(x,1/2.4)-0.055;
  function display(L,exposure,out){
    const k=exposure==null?EXPOSURE:exposure;
    out[0]=srgb(aces(L[0]*k));out[1]=srgb(aces(L[1]*k));out[2]=srgb(aces(L[2]*k));return out;
  }
  /* auto-exposição SINTÉTICA por elevação solar (função só do sol; não mede a imagem nem adapta no tempo): até 5x mais exposição com o sol abaixo de ~-17°, como o olho/câmera à noite.
     A medição/adaptação real da cena vive em post.js (POST.ae) e só aplica uma correção pequena por cima disto. */
  const autoExposure=sinSun=>EXPOSURE*(1+4*(1-smooth(-0.30,-0.02,sinSun)));
  const luminance=c=>0.2126*c[0]+0.7152*c[1]+0.0722*c[2];

  /* ---------- Lua ---------- */
  /* fase p∈[0,1): 0 nova, 0,5 cheia. Iluminação (0..1) e direção: cheia = oposta ao sol (como no jogo antigo);
     as outras fases giram a direção no plano vertical que contém a oposta do sol (aproximação simples, sem órbita real). */
  const moonIllum=p=>(1-cos(TAU*p))*0.5;
  function moonDirection(sun,p,out){
    const bx=-sun[0],by=-sun[1],bz=-sun[2],d=by;                         // t = (cima - b·cima b) normalizado
    let tx=-d*bx,ty=1-d*by,tz=-d*bz;const n=hypot(tx,ty,tz)||1;tx/=n;ty/=n;tz/=n;
    const del=TAU*p-PI,c=cos(del),s=sin(del);
    out[0]=bx*c+tx*s;out[1]=by*c+ty*s;out[2]=bz*c+tz*s;return out;
  }

  return {version:1,P,RB,RT,EXPOSURE,TW,TH,TLUT,trTop,sunDirection,sunIrradiance,skyRadiance,aerial,march,skyLutRows,skyLutSample,skyIrradiance,display,autoExposure,luminance,moonIllum,moonDirection,hg,phaseR,distToTop,horizonMu,clamp,smooth};
})();
