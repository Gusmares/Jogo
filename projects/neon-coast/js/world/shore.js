/* NEON COAST — Dynamic World, Gate 06: costa (Shore)
   Núcleo PURO (sem THREE, sem DOM, sem laço do jogo): seguro no editor (window.NEON_EDITOR) e em node (vm). Unidades SI: m, s, m/s, m³.
   Convenções iguais às de Env/Ocean: x = leste, z = sul; o relógio é o do mundo (Env.t), passado a update(t,dt,x,z).

   1) BATIMETRIA — `Shore.bathymetry(x,z)`: altura do fundo/terreno b (m, absoluta) vinda do heightfield (gancho `ground`; no jogo alturaTrianguloTerreno = os mesmos
      triângulos que o terreno desenha e o carro pisa). η = h + b.
   2) SOLVER SWE 2D (createSolver) em UM tile local (64×64 células de 2 m, só ao redor da costa mais próxima do jogador):
        ∂h/∂t + ∇·(hu) = 0,   ∂(hu)/∂t + ∇·(hu⊗u + ½gh²I) = −gh∇b − atrito
      Volume finito, fluxo de RUSANOV (Lax-Friedrichs local), reconstrução HIDROSTÁTICA de Audusse et al. (2004): lago em repouso sobre qualquer fundo fica em repouso
      (well-balanced, também na versão de 2ª ordem) e a fronteira molhado/seco não precisa de caso especial. 2ª ORDEM (MUSCL com limitador de van Leer) em η, u, v e b nas células
      fundas (h ≥ 0,1 m com os 4 vizinhos molhados); perto da frente seca/molhada e nas bordas cai para 1ª ordem (robusto). h ≥ 0 por um LIMITADOR de positividade conservativo
      (a saída de uma célula é escalada para nunca passar do volume que ela tem; o mesmo fluxo escalado entra no vizinho, então o volume fecha). Velocidade dessingularizada
      (u = 0 se h < hDry), atrito de Manning + linear SEMI-IMPLÍCITO (estável em lâmina fina), Euler explícito com substeps CFL (Δt ≤ cfl·Δx/max(|u|+√gh)).
      Fronteira: 'parede' (fundo acima do nível: nada entra/sai), 'aberta' (transmissiva) e 'forçada' no lado do mar: condição de RADIAÇÃO DE FLATHER
      u_in = (c/h)(η_e − η_médio) + (c/h)(η_e − η_célula), com η_e = Ocean.sample(x,z,t).heightM (+ ressaca): a onda do oceano ENTRA e a refletida SAI, sem degrau.
   3) ESPUMA: campo advectado (semi-Lagrangiano) com dissipação exponencial, gerado por declividade da superfície relativa à profundidade (quebra) e pela frente molhada.
   4) RESSACA: `Shore.storm({duration,heightGain,period})` = envelope suave (sobe, segura, dissipa) de uma onda longa de fase contínua + elevação temporária do nível médio;
      o fundo acima de nível-do-mar + floodCeilingM é PAREDE (limite de área inundável). NÃO é um tsunami: só mais energia/período nos contornos do tile.
   5) Tempo e orçamento: o solver anda UM substep CFL à frente do relógio do mundo e o estado do quadro é a INTERPOLAÇÃO entre o substep anterior e o atual (suave a 60+ fps,
      um substep a cada ~8 quadros); o custo é medido (média por quadro) e, se passa de `budgetMs`, o gerente degrada (1ª ordem, depois tile 48×48).
   Simplificações honestas: SWE é de profundidade média (sem dispersão nem crista que se curva: a quebra visual é complemento), incidência quase normal na velocidade de entrada do
   contorno, o tile não gira (eixos do mundo), sem transporte de sedimento, o fundo não muda. */
'use strict';
var Shore=(()=>{
  const G=9.81;
  const fin=(v,d)=>Number.isFinite(v)?v:d;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const lerp=(a,b,t)=>a+(b-a)*t;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  const WALL=1e4;                                      // fundo "infinito": célula que a água nunca alcança (acima do teto de inundação)
  const config={
    enabled:true,
    dx:2,nx:64,nz:64,                                  // tile: 128×128 m, células de 2 m (alinhadas à grade de 2 m do Rain: 1 célula = 1 célula de molhado)
    order:2,hSecond:.1,                                // 2ª ordem (MUSCL com limitador de van Leer); só células com h >= hSecond e vizinhas molhadas
    cfl:.35,maxDt:.2,hDry:1e-3,                        // hDry (m): abaixo disto a célula é "seca" para velocidade (o volume continua contado)
    manning:.025,linDrag:.02,uMax:12,                  // Manning n (areia ~0,025), arrasto linear (1/s), velocidade máxima de segurança
    foamTau:2.6,foamGain:1.5,foamFront:.8,
    blendM:12,                                         // rampa (m) do peso do tile nas bordas: a superfície volta ao Ocean sem degrau
    bcStride:1,                                        // o contorno forçado chama Ocean.sample a cada célula (2 = a cada 2 e interpola: ~0,08 ms/chamada a menos, até ~5 cm de erro)
    budgetMs:.8,maxStepsPerFrame:2,maxLagS:.6,         // orçamento médio por quadro (CPU), substeps por quadro e atraso máximo tolerado antes de pular tempo
    activeRangeM:150,probeEveryS:.5,probeStepM:8,      // só ativa com a costa a menos de 150 m do jogador
    idleFreeS:8,                                       // s sem costa por perto até liberar o tile
    infilMps:2e-3,infilAboveM:.05,                     // infiltração da areia (m/s) acima de nível do mar + 5 cm: a água da ressaca não fica empoçada para sempre (jogo acelera o tempo: Rain usa 24x)
    floodCeilingM:2.4,                                 // área inundável: fundo acima de nível+2,4 m é parede
    wetFilm:.003,sinkEveryS:.12,wetMemTauS:45,         // lâmina (m) que conta como contato; passo de alimentação do molhado; memória interna (sem Rain)
    stormWindBoostMps:7,                               // quanto a ressaca soma ao vento que o oceano usa (mais energia, período maior)
    stormFromWeather:true
  };
  const hooks={ground:null,seaLevel:0,ocean:null,wetSink:null,wetnessAt:null,now:null};
  const nowMs=()=>hooks.now?hooks.now():(typeof performance!=='undefined'?performance.now():Date.now());
  const seaLevel=()=>fin(typeof hooks.seaLevel==='function'?hooks.seaLevel():hooks.seaLevel,0);
  const mm=(a,b)=>a*b<=0?0:(a>0?(a<b?a:b):(a>b?a:b));  // minmod de 2
  const vl=(a,c)=>a*c>0?2*a*c/(a+c):0;                 // limitador de van Leer (média harmônica): TVD, uma divisão
  const CB=new Float64Array(402);for(let i=0;i<402;i++)CB[i]=Math.cbrt(.01+i*.01);   // ∛h tabelado (atrito de Manning), h em [0,01 m; 4 m]
  const cbrtH=h=>{if(h>=4)return Math.cbrt(h);const f=(h-.01)*100,i=f|0;return CB[i]+(CB[i+1]-CB[i])*(f-i);};

  /* ====================== 1. batimetria ====================== */
  function bathymetry(x,z){
    x=fin(x,0);z=fin(z,0);
    const b=hooks.ground?hooks.ground(x,z):seaLevel()-8;
    return Number.isFinite(b)?clamp(b,-400,4000):seaLevel()-8;
  }
  function bathymetryGrid(x0,z0,nx,nz,dx,out){
    out=out||new Float64Array(nx*nz);
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++)out[j*nx+i]=bathymetry(x0+(i+.5)*dx,z0+(j+.5)*dx);
    return out;
  }

  /* ====================== 2. solver SWE ======================
     Lados: 0 = W (x=x0), 1 = E, 2 = N (z=z0), 3 = S. Tipos: 0 parede, 1 aberta (transmissiva), 2 forçada (Flather: preenche bcEta[lado][k] e bcMean). */
  const FF=new Float64Array(5);                        // saída de rus(): Fm, Fq (momento normal), Fr (tangencial), corrL, corrR
  function createSolver(o){
    o=o||{};
    const nx=Math.max(3,(+o.nx)|0||64),nz=Math.max(3,(+o.nz)|0||64),dx=fin(o.dx,2)>0?o.dx:2,n=nx*nz,nfx=(nx+1)*nz,nfz=nx*(nz+1);
    const F=()=>new Float64Array(n),FX=()=>new Float64Array(nfx),FZ=()=>new Float64Array(nfz);
    const S={nx,nz,dx,x0:fin(o.x0,0),z0:fin(o.z0,0),t:0,tPrev:0,
      cfl:fin(o.cfl,config.cfl),hDry:fin(o.hDry,config.hDry),manning:fin(o.manning,config.manning),linDrag:fin(o.linDrag,config.linDrag),uMax:fin(o.uMax,config.uMax),
      order:o.order===undefined?config.order:o.order|0,hSecond:fin(o.hSecond,config.hSecond),
      foamTau:fin(o.foamTau,config.foamTau),foamGain:fin(o.foamGain,config.foamGain),foamFront:fin(o.foamFront,config.foamFront),
      b0:F(),b:F(),h:F(),hu:F(),hv:F(),ua:F(),va:F(),cc:F(),foam:F(),foam2:F(),out:F(),sc:F(),
      dBx:F(),dBz:F(),sEx:F(),sEz:F(),sUx:F(),sUz:F(),sVx:F(),sVz:F(),sBx:F(),sBz:F(),so:new Uint8Array(n),
      xM:FX(),xQ:FX(),xR:FX(),xCL:FX(),xCR:FX(),zM:FZ(),zQ:FZ(),zR:FZ(),zCL:FZ(),zCR:FZ(),
      bc:[0,0,0,0],bcEta:[new Float64Array(nz),new Float64Array(nz),new Float64Array(nx),new Float64Array(nx)],bcU:[new Float64Array(nz),new Float64Array(nz),new Float64Array(nx),new Float64Array(nx)],
      bcMean:0,forcing:null,wallLevel:Infinity,
      vIn:0,vClip:0,vInf:0,infil:0,infilLevel:0,subs:0,resets:0,maxSpeed:0,dtLast:0,limitedCells:0,secondCells:0,ready:false};
    S.setEdges=(w,e,nn,s)=>{S.bc[0]=w|0;S.bc[1]=e|0;S.bc[2]=nn|0;S.bc[3]=s|0;};
    /* inclinação do fundo por célula (limitada, estática): reconstrução linear do fundo da 2ª ordem */
    function bedSlopes(){
      const {b,dBx,dBz}=S;
      for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
        const k=j*nx+i;dBx[k]=0;dBz[k]=0;
        if(b[k]>=WALL)continue;
        if(i>0&&i<nx-1&&b[k-1]<WALL&&b[k+1]<WALL)dBx[k]=mm(b[k]-b[k-1],b[k+1]-b[k]);
        if(j>0&&j<nz-1&&b[k-nx]<WALL&&b[k+nx]<WALL)dBz[k]=mm(b[k]-b[k-nx],b[k+nx]-b[k]);
      }
    }
    /* fundo: fn(x,z) nos centros das células; acima de wallLevel vira parede */
    S.setBed=fn=>{
      for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
        const k=j*nx+i,b=fin(fn(S.x0+(i+.5)*dx,S.z0+(j+.5)*dx),0);
        S.b0[k]=b;S.b[k]=b>S.wallLevel?WALL:b;
      }
      bedSlopes();
    };
    S.setBedArray=arr=>{for(let k=0;k<n;k++){const b=fin(arr[k],0);S.b0[k]=b;S.b[k]=b>S.wallLevel?WALL:b;}bedSlopes();};
    S.fillRest=level=>{
      level=fin(level,0);
      for(let k=0;k<n;k++){S.h[k]=S.b[k]<level?level-S.b[k]:0;S.hu[k]=0;S.hv[k]=0;S.foam[k]=0;}
      S.ready=true;
    };
    S.volume=()=>{let v=0;for(let k=0;k<n;k++)v+=S.h[k];return v*dx*dx;};
    /* Rusanov com reconstrução hidrostática: estados (h, u normal, u tangencial, b) à esquerda e à direita da face; cMax = velocidade do som com margem */
    function rus(hL,unL,utL,bL,hR,unR,utR,bR,cMax){
      const bs=bL>bR?bL:bR;
      let hLs=hL+bL-bs,hRs=hR+bR-bs;if(hLs<0)hLs=0;if(hRs<0)hRs=0;
      const a1=Math.abs(unL),a2=Math.abs(unR),a=(a1>a2?a1:a2)+cMax;
      const qL=hLs*unL,qR=hRs*unR,pL=.5*G*hLs*hLs,pR=.5*G*hRs*hRs;
      FF[0]=.5*(qL+qR)-.5*a*(hRs-hLs);
      FF[1]=.5*(qL*unL+pL+qR*unR+pR)-.5*a*(qR-qL);
      FF[2]=.5*(qL*utL+qR*utR)-.5*a*(hRs*utR-hLs*utL);
      FF[3]=.5*G*(hL*hL-hLs*hLs);FF[4]=.5*G*(hR*hR-hRs*hRs);
    }
    /* fluxo físico no contorno: (hf, un com sinal do eixo, ut) → Fm, Fq, Fr (a pressão ½g·hf² já está em Fq, igual à de uma célula em repouso) */
    function bflux(hf,un,ut){FF[0]=hf*un;FF[1]=hf*un*un+.5*G*hf*hf;FF[2]=hf*un*ut;FF[3]=0;FF[4]=0;}
    /* velocidades, inclinações limitadas (2ª ordem) e o maior |u|+c (CFL) */
    function prepare(t){
      if(S.forcing)S.forcing(S,t);
      const {h,hu,hv,b,ua,va,cc,sEx,sEz,sUx,sUz,sVx,sVz,sBx,sBz,so,dBx,dBz}=S,sc=S.hDry,uMax=S.uMax;
      let ms=1e-6;
      for(let k=0;k<n;k++){
        const hh=h[k];
        if(hh<sc){ua[k]=0;va[k]=0;cc[k]=0;continue;}
        let u=hu[k]/hh,v=hv[k]/hh;
        if(u>uMax)u=uMax;else if(u<-uMax)u=-uMax;if(v>uMax)v=uMax;else if(v<-uMax)v=-uMax;
        const c=Math.sqrt(G*hh);ua[k]=u;va[k]=v;cc[k]=c;
        const m=(Math.abs(u)>Math.abs(v)?Math.abs(u):Math.abs(v))+c;if(m>ms)ms=m;
      }
      let second=0;
      if(S.order>=2){
        const hs=S.hSecond;
        for(let j=0;j<nz;j++){
          for(let i=0;i<nx;i++){
            const k=j*nx+i;
            let ok=0;
            if(i>0&&i<nx-1&&j>0&&j<nz-1&&h[k]>=hs&&h[k-1]>=hs&&h[k+1]>=hs&&h[k-nx]>=hs&&h[k+nx]>=hs){
              /* η = b + h; inclinação limitada de van Leer: s = 2ac/(a+c) se a·c > 0, senão 0 */
              const aE=(b[k]+h[k])-(b[k-1]+h[k-1]),cE=(b[k+1]+h[k+1])-(b[k]+h[k]);
              const aU=ua[k]-ua[k-1],cU=ua[k+1]-ua[k],aV=va[k]-va[k-1],cV=va[k+1]-va[k];
              const aEz=(b[k]+h[k])-(b[k-nx]+h[k-nx]),cEz=(b[k+nx]+h[k+nx])-(b[k]+h[k]);
              const aUz=ua[k]-ua[k-nx],cUz=ua[k+nx]-ua[k],aVz=va[k]-va[k-nx],cVz=va[k+nx]-va[k];
              const ex=vl(aE,cE),eu=vl(aU,cU),ev=vl(aV,cV),ez=vl(aEz,cEz),zu=vl(aUz,cUz),zv=vl(aVz,cVz);
              const bx=dBx[k],bz=dBz[k],hx=.5*(ex-bx),hz=.5*(ez-bz),hk=h[k];
              if(hk-Math.abs(hx)>=.02&&hk-Math.abs(hz)>=.02){
                sEx[k]=ex;sUx[k]=eu;sVx[k]=ev;sEz[k]=ez;sUz[k]=zu;sVz[k]=zv;sBx[k]=bx;sBz[k]=bz;ok=1;second++;
              }
            }
            if(!ok){sEx[k]=0;sUx[k]=0;sVx[k]=0;sEz[k]=0;sUz[k]=0;sVz[k]=0;sBx[k]=0;sBz[k]=0;}
            so[k]=ok;
          }
        }
      }else{sEx.fill(0);sUx.fill(0);sVx.fill(0);sEz.fill(0);sUz.fill(0);sVz.fill(0);sBx.fill(0);sBz.fill(0);so.fill(0);}
      S.secondCells=second;
      /* contorno forçado: velocidade que ele pede (para dentro, m/s) em cada célula da borda */
      for(let side=0;side<4;side++){
        const cnt=side<2?nz:nx,ty=S.bc[side],eta=S.bcEta[side],U=S.bcU[side];
        for(let q=0;q<cnt;q++){
          const k=side===0?q*nx:side===1?q*nx+nx-1:side===2?q:(nz-1)*nx+q;
          let un=0;
          if(ty===2){
            const bc=b[k],hc=h[k],ee=fin(eta[q],S.bcMean),hf=Math.max(hc,ee-bc,0);
            if(hf>=sc&&bc<WALL){
              const c=Math.sqrt(G*hf),lim=Math.min(uMax,2.5*c),cu=c/hf;
              un=cu*(ee-S.bcMean)+cu*(ee-(bc+hc));
              un=clamp(un,-lim,lim);
              if(c+Math.abs(un)>ms)ms=c+Math.abs(un);
            }
          }
          U[q]=un;
        }
      }
      S.maxSpeed=ms;return ms;
    }
    S.maxStableDt=t=>S.cfl*dx/prepare(fin(t,S.t));
    /* um substep de dt (≤ maxStableDt, garantido pelo chamador/advance); prepare() já rodou */
    function stepOnce(dt){
      const dtdx=dt/dx,{h,hu,hv,b,ua,va,cc,out,sc,xM,xQ,xR,xCL,xCR,zM,zQ,zR,zCL,zCR,sEx,sEz,sUx,sUz,sVx,sVz,sBx,sBz,so}=S,hDry=S.hDry;
      out.fill(0);
      /* faces em x */
      for(let j=0;j<nz;j++){
        for(let i=0;i<=nx;i++){
          const fi=j*(nx+1)+i;
          if(i>0&&i<nx){
            const iL=j*nx+i-1,iR=iL+1,hL0=h[iL],hR0=h[iR];
            if(hL0<1e-9&&hR0<1e-9){xM[fi]=0;xQ[fi]=0;xR[fi]=0;xCL[fi]=0;xCR[fi]=0;continue;}
            const cM=(cc[iL]>cc[iR]?cc[iL]:cc[iR])*1.1;
            rus(hL0+.5*(sEx[iL]-sBx[iL]),ua[iL]+.5*sUx[iL],va[iL]+.5*sVx[iL],b[iL]+.5*sBx[iL],
                hR0-.5*(sEx[iR]-sBx[iR]),ua[iR]-.5*sUx[iR],va[iR]-.5*sVx[iR],b[iR]-.5*sBx[iR],cM);
            const fm=FF[0];xM[fi]=fm;xQ[fi]=FF[1];xR[fi]=FF[2];xCL[fi]=FF[3];xCR[fi]=FF[4];
            if(fm>0)out[iL]+=fm;else out[iR]-=fm;
          }else{
            const side=i===0?0:1,k=side===0?j*nx:j*nx+nx-1,ty=S.bc[side],hc=h[k];
            let fm=0,fr=0,fq=.5*G*hc*hc;   // parede: só a pressão da coluna d'água
            if(b[k]<WALL){
              if(ty===1){if(hc>=hDry){bflux(hc,ua[k],va[k]);fm=FF[0];fq=FF[1];fr=FF[2];}}
              else if(ty===2){
                const un=S.bcU[side][j],ee=fin(S.bcEta[side][j],S.bcMean),hf=Math.max(hc,ee-b[k],0);
                if(hf>=hDry){bflux(hf,side===0?un:-un,va[k]);fm=FF[0];fq=FF[1];fr=FF[2];}
              }
            }
            xM[fi]=fm;xQ[fi]=fq;xR[fi]=fr;xCL[fi]=0;xCR[fi]=0;
            if(side===0){if(fm<0)out[k]-=fm;}else if(fm>0)out[k]+=fm;
          }
        }
      }
      /* faces em z (normal = z: o papel de u é de v) */
      for(let j=0;j<=nz;j++){
        for(let i=0;i<nx;i++){
          const gi=j*nx+i;
          if(j>0&&j<nz){
            const iL=(j-1)*nx+i,iR=iL+nx,hL0=h[iL],hR0=h[iR];
            if(hL0<1e-9&&hR0<1e-9){zM[gi]=0;zQ[gi]=0;zR[gi]=0;zCL[gi]=0;zCR[gi]=0;continue;}
            const cM=(cc[iL]>cc[iR]?cc[iL]:cc[iR])*1.1;
            rus(hL0+.5*(sEz[iL]-sBz[iL]),va[iL]+.5*sVz[iL],ua[iL]+.5*sUz[iL],b[iL]+.5*sBz[iL],
                hR0-.5*(sEz[iR]-sBz[iR]),va[iR]-.5*sVz[iR],ua[iR]-.5*sUz[iR],b[iR]-.5*sBz[iR],cM);
            const fm=FF[0];zM[gi]=fm;zQ[gi]=FF[1];zR[gi]=FF[2];zCL[gi]=FF[3];zCR[gi]=FF[4];
            if(fm>0)out[iL]+=fm;else out[iR]-=fm;
          }else{
            const side=j===0?2:3,k=side===2?i:(nz-1)*nx+i,ty=S.bc[side],hc=h[k];
            let fm=0,fr=0,fq=.5*G*hc*hc;
            if(b[k]<WALL){
              if(ty===1){if(hc>=hDry){bflux(hc,va[k],ua[k]);fm=FF[0];fq=FF[1];fr=FF[2];}}
              else if(ty===2){
                const un=S.bcU[side][i],ee=fin(S.bcEta[side][i],S.bcMean),hf=Math.max(hc,ee-b[k],0);
                if(hf>=hDry){bflux(hf,side===2?un:-un,ua[k]);fm=FF[0];fq=FF[1];fr=FF[2];}
              }
            }
            zM[gi]=fm;zQ[gi]=fq;zR[gi]=fr;zCL[gi]=0;zCR[gi]=0;
            if(side===2){if(fm<0)out[k]-=fm;}else if(fm>0)out[k]+=fm;
          }
        }
      }
      /* limitador de positividade: o que sai de uma célula nunca passa do que ela tem */
      let limited=0;
      for(let k=0;k<n;k++){
        const r=out[k]*dtdx;
        if(r>h[k]){sc[k]=h[k]/r;limited++;}else sc[k]=1;
      }
      S.limitedCells=limited;
      if(limited){
        for(let j=0;j<nz;j++)for(let i=0;i<=nx;i++){
          const fi=j*(nx+1)+i,fm=xM[fi];if(fm===0)continue;
          let s=1;
          if(i>0&&i<nx)s=fm>0?sc[j*nx+i-1]:sc[j*nx+i];
          else if(i===0){if(fm<0)s=sc[j*nx];}else if(fm>0)s=sc[j*nx+nx-1];
          if(s<1){xM[fi]=fm*s;xQ[fi]*=s;xR[fi]*=s;}
        }
        for(let j=0;j<=nz;j++)for(let i=0;i<nx;i++){
          const gi=j*nx+i,fm=zM[gi];if(fm===0)continue;
          let s=1;
          if(j>0&&j<nz)s=fm>0?sc[(j-1)*nx+i]:sc[j*nx+i];
          else if(j===0){if(fm<0)s=sc[i];}else if(fm>0)s=sc[(nz-1)*nx+i];
          if(s<1){zM[gi]=fm*s;zQ[gi]*=s;zR[gi]*=s;}
        }
      }
      /* contabilidade do contorno (volume líquido que entra, m³) */
      let vin=0;
      for(let j=0;j<nz;j++){vin+=xM[j*(nx+1)]-xM[j*(nx+1)+nx];}
      for(let i=0;i<nx;i++){vin+=zM[i]-zM[nz*nx+i];}
      S.vIn+=vin*dt*dx;
      /* atualização das células (a fonte −g·h·∇b da 2ª ordem é local: h·inclinação do fundo da célula) */
      let clip=0,infl=0;
      const inf=S.infil*dt,infLv=S.infilLevel;
      const mann=S.manning*S.manning*G,uMax=S.uMax,gdt=G*dt/dx;
      for(let j=0;j<nz;j++){
        for(let i=0;i<nx;i++){
          const k=j*nx+i,fl=j*(nx+1)+i,fr=fl+1,gn=k,gs=k+nx;
          let hn=h[k]-dtdx*(xM[fr]-xM[fl]+zM[gs]-zM[gn]);
          if(hn<0){clip-=hn;hn=0;}
          if(inf>0&&hn>0&&b[k]>infLv){const d=hn<inf?hn:inf;hn-=d;infl+=d;}   // infiltração na areia acima do nível do mar (perde volume, contabilizado em vInf)
          let qn=hu[k]-dtdx*((xQ[fr]+xCL[fr])-(xQ[fl]+xCR[fl])+zR[gs]-zR[gn]);
          let rn=hv[k]-dtdx*(xR[fr]-xR[fl]+(zQ[gs]+zCL[gs])-(zQ[gn]+zCR[gn]));
          if(so[k]){qn-=gdt*h[k]*sBx[k];rn-=gdt*h[k]*sBz[k];}
          if(hn<hDry){qn=0;rn=0;}
          else if(qn!==0||rn!==0){
            const sp=Math.sqrt(qn*qn+rn*rn)/hn;
            if(sp>1e-9){
              const hf=hn>.01?hn:.01,fric=mann*sp/(hf*cbrtH(hf))+S.linDrag;
              const f=1/(1+dt*fric);qn*=f;rn*=f;
              const sp2=sp*f;if(sp2>uMax){const s=uMax/sp2;qn*=s;rn*=s;}
            }
          }
          h[k]=hn;hu[k]=qn;hv[k]=rn;
        }
      }
      S.vClip+=clip*dx*dx;S.vInf+=infl*dx*dx;
      S.t+=dt;S.dtLast=dt;S.subs++;
      foamStep(dt);
    }
    /* espuma: advecção semi-Lagrangiana + produção (quebra e frente molhada) + decaimento */
    function foamStep(dt){
      const {h,hu,hv,b,foam,foam2}=S,hDry=S.hDry,tau=S.foamTau,nxm=nx-1,nzm=nz-1;
      for(let j=0;j<nz;j++){
        for(let i=0;i<nx;i++){
          const k=j*nx+i,hh=h[k];
          if(hh<hDry){foam2[k]=0;continue;}
          if(hh>1.6&&foam[k]<1e-3){foam2[k]=0;continue;}   // fundo: sem quebra e sem espuma para advectar
          const u=hu[k]/hh,v=hv[k]/hh;
          let px=i-u*dt/dx,pz=j-v*dt/dx;
          px=px<0?0:px>nxm?nxm:px;pz=pz<0?0:pz>nzm?nzm:pz;
          const i0=px|0,j0=pz|0,i1=i0<nxm?i0+1:i0,j1=j0<nzm?j0+1:j0,tx=px-i0,tz=pz-j0;
          const f=(foam[j0*nx+i0]*(1-tx)+foam[j0*nx+i1]*tx)*(1-tz)+(foam[j1*nx+i0]*(1-tx)+foam[j1*nx+i1]*tx)*tz;
          const eC=b[k]+hh,eE=i<nxm&&h[k+1]>=hDry?b[k+1]+h[k+1]:eC,eW=i>0&&h[k-1]>=hDry?b[k-1]+h[k-1]:eC,eS=j<nzm&&h[k+nx]>=hDry?b[k+nx]+h[k+nx]:eC,eN=j>0&&h[k-nx]>=hDry?b[k-nx]+h[k-nx]:eC;
          const gx=eE-eW,gz=eS-eN,slope=Math.sqrt(gx*gx+gz*gz)/(2*dx),sp=Math.sqrt(u*u+v*v);
          const brk=smooth(.25,.7,slope*dx/(hh>.08?hh:.08))*smooth(.015,.12,hh);
          let front=0;
          if(hh<.07){
            const dry=(i>0&&h[k-1]<hDry)||(i<nxm&&h[k+1]<hDry)||(j>0&&h[k-nx]<hDry)||(j<nzm&&h[k+nx]<hDry);
            if(dry)front=smooth(.25,.9,sp)*(1-smooth(.02,.07,hh));
          }
          const prod=S.foamGain*brk+S.foamFront*front;
          const fn=f+dt*(prod*(1-f)-f/tau);
          foam2[k]=fn<0?0:fn>1?1:fn;
        }
      }
      S.foam=foam2;S.foam2=foam;
    }
    /* avança dtTotal com substeps CFL; maxSub limita o trabalho (o resto é descartado e contado em `dropped`); dtCap limita cada substep */
    S.advance=(dtTotal,maxSub,dtCap)=>{
      let rem=fin(dtTotal,0);if(rem<0)rem=0;
      rem=Math.min(rem,60);
      maxSub=maxSub>0?maxSub|0:200;
      const cap=dtCap>0?dtCap:Infinity;
      let subs=0,dropped=0,consumed=0;
      while(rem>1e-9){
        if(subs>=maxSub){dropped=rem;break;}
        const ms=prepare(S.t),dt=Math.min(rem,cap,S.cfl*dx/ms);
        stepOnce(dt);rem-=dt;consumed+=dt;subs++;
      }
      /* sanidade numérica: se algo saiu de controle, volta ao repouso (nunca NaN) */
      const v=S.h[(nz>>1)*nx+(nx>>1)]+S.hu[0]+S.hv[n-1];
      if(!Number.isFinite(v)){
        let bad=false;for(let k=0;k<n;k++)if(!Number.isFinite(S.h[k]+S.hu[k]+S.hv[k])){bad=true;break;}
        if(bad){S.fillRest(S.bcMean);S.resets++;}
      }
      return {subs,dropped,consumed};
    };
    return S;
  }

  /* ====================== 4. ressaca ====================== */
  const storms=[];
  let stormSeq=0;
  const stormDefaults=()=>({duration:180,heightGain:.8,period:11,setup:.35,rise:.3,hold:.2,dirX:1,dirZ:0});
  function envelope(ev,t){
    const x=(t-ev.t0)/ev.duration;if(!(x>0)||x>=1)return 0;
    const r=ev.rise,h=ev.hold;
    if(x<r){const u=x/r;return u*u*(3-2*u);}
    if(x<r+h)return 1;
    const u=(x-r-h)/(1-r-h);return 1-u*u*(3-2*u);
  }
  /* storm({duration, heightGain, period}) começa agora (último t visto por update). heightGain = amplitude (m) da onda longa; period (s); setup = elevação do nível médio (m) */
  function storm(opts){
    const ev=Object.assign(stormDefaults(),opts||{});
    ev.duration=clamp(fin(ev.duration,180),5,3600);ev.heightGain=clamp(fin(ev.heightGain,.8),0,2.5);ev.period=clamp(fin(ev.period,11),4,30);ev.setup=clamp(fin(ev.setup,.35),0,1.2);
    ev.rise=clamp(fin(ev.rise,.3),.05,.6);ev.hold=clamp(fin(ev.hold,.2),0,.6);if(ev.rise+ev.hold>.9)ev.hold=.9-ev.rise;
    ev.t0=fin(opts&&opts.t0,state.t);ev.id=++stormSeq;
    ev.dirX=-state.oHat[0];ev.dirZ=-state.oHat[1];   // a onda longa anda DO mar PARA a costa
    while(storms.length>=4)storms.shift();
    storms.push(ev);return ev.id;
  }
  function stormEnvelope(t){t=fin(t,state.t);let m=0;for(const ev of storms){const e=envelope(ev,t);if(e>m)m=e;}return m;}
  function stormSetup(t){t=fin(t,state.t);let s=0;for(const ev of storms)s=Math.max(s,envelope(ev,t)*ev.setup);return s;}
  /* desvio de nível (m) da ressaca em (x,z), t: onda plana na direção de entrada de fase contínua + elevação média; limitado pelo teto de inundação */
  function stormEta(x,z,t){
    x=fin(x,0);z=fin(z,0);t=fin(t,state.t);
    let e=0;
    for(const ev of storms){
      const env=envelope(ev,t);if(env<=0)continue;
      const w=2*Math.PI/ev.period,c=Math.sqrt(G*2),k=w/c,ph=w*(t-ev.t0)-k*(ev.dirX*(x-state.cx)+ev.dirZ*(z-state.cz));
      e+=env*(ev.heightGain*Math.sin(ph)+ev.setup);
    }
    return clamp(e,-config.floodCeilingM,config.floodCeilingM);
  }
  function stormsClear(){storms.length=0;}

  /* ====================== 3. gerente do tile costeiro ====================== */
  const state={t:0,active:false,tile:null,solver:null,oHat:[1,0],cx:0,cz:0,probeT:-1e9,shoreDist:Infinity,idleS:0,
    costEma:0,costMax:0,costLast:0,over:0,degraded:0,dropped:0,steps:0,subsLast:0,sinkT:0,wetMem:null,ext:null,extDirty:true,
    placements:0,v0:0,tilesFreed:0,focusX:0,focusZ:0,alpha:1,
    pH:null,pHu:null,pHv:null,pFoam:null,iH:null,iU:null,iV:null,iFoam:null,slx:null,slz:null};
  function oceanEta(x,z,t){
    const o=hooks.ocean;
    if(!o)return seaLevel();
    const s=o.sample(x,z,t);
    return s&&Number.isFinite(s.heightM)?s.heightM:seaLevel();
  }
  /* contorno forçado: η_e = Ocean.sample(x,z,t).heightM (mesmo relógio, mesma seed) + ressaca; amostrado a cada bcStride células e interpolado */
  function fillBoundary(S,t){
    const stride=Math.max(1,config.bcStride|0),sl=seaLevel();
    S.bcMean=sl+stormSetup(t);
    for(let side=0;side<4;side++){
      if(S.bc[side]!==2)continue;
      const cnt=side<2?S.nz:S.nx,arr=S.bcEta[side];
      let last=-1,lastV=0;
      for(let q=0;;q=Math.min(q+stride,cnt-1)){
        const pos=(q+.5)*S.dx;
        const x=side===0?S.x0:side===1?S.x0+S.nx*S.dx:S.x0+pos,z=side===2?S.z0:side===3?S.z0+S.nz*S.dx:S.z0+pos;
        const v=oceanEta(x,z,t)+stormEta(x,z,t);
        if(last>=0){for(let r=last+1;r<=q;r++)arr[r]=lerp(lastV,v,(r-last)/(q-last));}
        arr[q]=v;last=q;lastV=v;
        if(q>=cnt-1)break;
      }
    }
  }
  /* sondagem da costa mais próxima: devolve {x,z,d,ox,oz} (ponto da linha d'água, distância e direção unitária PARA O MAR) ou null */
  function probeCoast(fx,fz){
    const R=config.activeRangeM,st=config.probeStepM,sl=seaLevel();let best=null,bd=Infinity;
    const isSea=(x,z)=>bathymetry(x,z)<sl;
    for(let dz=-R;dz<=R;dz+=st){
      for(let dx=-R;dx<=R;dx+=st){
        const d2=dx*dx+dz*dz;if(d2>R*R||d2>=bd*bd)continue;
        const x=fx+dx,z=fz+dz,a=isSea(x,z);
        if(a!==isSea(x+st,z)||a!==isSea(x,z+st)){
          const b0=bathymetry(x,z),bx=bathymetry(x+st,z),bz=bathymetry(x,z+st);
          let px=x,pz=z;
          if(a!==(bx<sl)){const t=(sl-b0)/((bx-b0)||1e-6);px=x+clamp(t,0,1)*st;}
          else{const t=(sl-b0)/((bz-b0)||1e-6);pz=z+clamp(t,0,1)*st;}
          const d=Math.hypot(px-fx,pz-fz);
          if(d<bd){bd=d;best={x:px,z:pz,d};}
        }
      }
    }
    if(!best)return null;
    let sx=0,sz=0;
    for(let a=0;a<16;a++){
      const ang=a*Math.PI/8,cx=Math.cos(ang),cz=Math.sin(ang);
      for(const r of [8,16,28]){const sea=isSea(best.x+cx*r,best.z+cz*r);sx+=cx*(sea?1:-1);sz+=cz*(sea?1:-1);}
    }
    let l=Math.hypot(sx,sz);
    if(l<1e-3){   // costa simétrica: usa o gradiente do fundo (desce em direção ao mar)
      sx=-(bathymetry(best.x+8,best.z)-bathymetry(best.x-8,best.z));sz=-(bathymetry(best.x,best.z+8)-bathymetry(best.x,best.z-8));l=Math.hypot(sx,sz)||1;
    }
    best.ox=sx/l;best.oz=sz/l;
    return best;
  }
  function allocTile(){
    const n=config.nx*config.nz;
    state.ext=new Float32Array(n);state.wetMem=new Float32Array(n);
    state.pH=new Float32Array(n);state.pHu=new Float32Array(n);state.pHv=new Float32Array(n);state.pFoam=new Float32Array(n);
    state.iH=new Float32Array(n);state.iU=new Float32Array(n);state.iV=new Float32Array(n);state.iFoam=new Float32Array(n);
    state.slx=new Float32Array(n);state.slz=new Float32Array(n);
  }
  /* (re)posiciona o tile: alinhado à grade de 2 m; preserva o estado das células que se sobrepõem ao tile anterior */
  function placeTile(cx,cz,coast){
    const dx=config.dx,nx=config.nx,nz=config.nz,sl=seaLevel();
    const x0=Math.round((cx-nx*dx/2)/dx)*dx,z0=Math.round((cz-nz*dx/2)/dx)*dx;
    let S=state.solver;
    const reuse=S&&S.ready&&state.active&&S.nx===nx&&S.nz===nz;
    const old=reuse?{x0:S.x0,z0:S.z0,h:S.h.slice(),hu:S.hu.slice(),hv:S.hv.slice(),foam:S.foam.slice(),wm:state.wetMem.slice(),t:S.t,tPrev:S.tPrev}:null;
    if(!S||S.nx!==nx||S.nz!==nz||S.dx!==dx||S.order!==config.order){S=createSolver({nx,nz,dx});state.solver=S;allocTile();}
    S.x0=x0;S.z0=z0;S.wallLevel=sl+config.floodCeilingM;
    S.setBed((x,z)=>bathymetry(x,z));
    S.fillRest(sl);
    state.wetMem.fill(0);
    if(old){
      const si=Math.round((x0-old.x0)/dx),sj=Math.round((z0-old.z0)/dx);
      for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
        const oi=i+si,oj=j+sj;if(oi<0||oj<0||oi>=nx||oj>=nz)continue;
        const k=j*nx+i,ok=oj*nx+oi;
        if(S.b[k]>=WALL)continue;
        S.h[k]=old.h[ok];S.hu[k]=old.hu[ok];S.hv[k]=old.hv[ok];S.foam[k]=old.foam[ok];state.wetMem[k]=old.wm[ok];
      }
      S.t=old.t;S.tPrev=old.tPrev;
    }else{S.t=state.t;S.tPrev=state.t;}
    S.vIn=0;S.vClip=0;S.vInf=0;S.infil=config.infilMps;S.infilLevel=sl+config.infilAboveM;S.subs=0;
    state.v0=S.volume();
    if(coast){state.oHat=[coast.ox,coast.oz];state.cx=coast.x;state.cz=coast.z;}
    /* lados do mar: normal de saída · direção do mar > 0,35 → forçado; os outros, abertos (transmissivos) */
    const nO=[[-1,0],[1,0],[0,-1],[0,1]],ty=nO.map(v=>v[0]*state.oHat[0]+v[1]*state.oHat[1]>.35?2:1);
    S.setEdges(ty[0],ty[1],ty[2],ty[3]);S.forcing=fillBoundary;
    for(const ev of storms){ev.dirX=-state.oHat[0];ev.dirZ=-state.oHat[1];}
    state.tile={x0,z0,nx,nz,dx,x1:x0+nx*dx,z1:z0+nz*dx};
    snapshotPrev();
    state.extDirty=true;state.placements++;state.active=true;
  }
  /* guarda o estado atual como "anterior" (para interpolar até o próximo substep) */
  function snapshotPrev(){
    const S=state.solver;
    state.pH.set(S.h);state.pHu.set(S.hu);state.pHv.set(S.hv);state.pFoam.set(S.foam);S.tPrev=S.t;
  }
  /* estado do QUADRO = interpolação entre o substep anterior e o atual no instante t do mundo */
  function interpolate(t){
    const S=state.solver,n=S.nx*S.nz,span=S.t-S.tPrev,a=span>1e-9?clamp((t-S.tPrev)/span,0,1):1;
    state.alpha=a;
    const {iH,iU,iV,iFoam,pH,pHu,pHv,pFoam}=state,{h,hu,hv,foam,hDry}=S;
    for(let k=0;k<n;k++){
      const h0=pH[k],h1=h[k],hh=h0+(h1-h0)*a;
      iH[k]=hh;
      if(hh<hDry){iU[k]=0;iV[k]=0;iFoam[k]=0;continue;}
      const q=pHu[k]+(hu[k]-pHu[k])*a,r=pHv[k]+(hv[k]-pHv[k])*a;
      iU[k]=q/hh;iV[k]=r/hh;iFoam[k]=pFoam[k]+(foam[k]-pFoam[k])*a;
    }
    state.extDirty=true;
  }
  /* campo "η estendido" para render/gameplay: célula molhada = b+h; seca com vizinha molhada (8) = maior η vizinho; senão −999 */
  function buildExt(){
    const S=state.solver,{nx,nz}=S,ext=state.ext,h=state.iH,b=S.b0,hv=config.wetFilm*.2;
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
      const k=j*nx+i;
      if(h[k]>hv){ext[k]=b[k]+h[k];continue;}
      let e=-999;
      for(let dj=-1;dj<=1;dj++){const jj=j+dj;if(jj<0||jj>=nz)continue;for(let di=-1;di<=1;di++){const ii=i+di;if(ii<0||ii>=nx)continue;const kk=jj*nx+ii;if(h[kk]>hv){const v=b[kk]+h[kk];if(v>e)e=v;}}}
      ext[k]=e;
    }
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
      const k=j*nx+i,e0=ext[k];
      if(e0<-500){state.slx[k]=0;state.slz[k]=0;continue;}
      const eE=i<nx-1&&ext[k+1]>-500?ext[k+1]:e0,eW=i>0&&ext[k-1]>-500?ext[k-1]:e0,eS=j<nz-1&&ext[k+nx]>-500?ext[k+nx]:e0,eN=j>0&&ext[k-nx]>-500?ext[k-nx]:e0;
      state.slx[k]=(eE-eW)/(2*S.dx);state.slz[k]=(eS-eN)/(2*S.dx);
    }
    state.extDirty=false;
  }
  function tileWeight(x,z){
    const T=state.tile;if(!T||!state.active)return 0;
    const m=Math.min(x-T.x0,T.x1-x,z-T.z0,T.z1-z);
    return smooth(0,config.blendM,m);
  }
  /* ====================== API de consulta ====================== */
  const NONE=Object.freeze({valid:false,h:0,eta:0,uMps:0,u:0,v:0,wetness01:0,foam01:0,swash01:0,weight:0,bed:0});
  function wetnessOf(x,z,k){
    if(hooks.wetnessAt){const w=hooks.wetnessAt(x,z);if(Number.isFinite(w))return clamp(w,0,1);}   // NaN = sem Rain: memória interna
    return state.wetMem&&k>=0?clamp(state.wetMem[k],0,1):0;
  }
  function sample(x,z,out){
    x=fin(x,0);z=fin(z,0);
    const T=state.tile,S=state.solver;
    if(!state.active||!T||!S||!S.ready)return out?Object.assign(out,NONE):NONE;
    const gx=(x-T.x0)/T.dx-.5,gz=(z-T.z0)/T.dx-.5;
    if(gx<-1||gz<-1||gx>T.nx||gz>T.nz)return out?Object.assign(out,NONE):NONE;
    if(state.extDirty)buildExt();
    const i0=Math.floor(gx),j0=Math.floor(gz),tx=gx-i0,tz=gz-j0,ext=state.ext,nx=T.nx,nz=T.nz;
    let ws=0,es=0,us=0,vs=0,fs=0;
    for(let c=0;c<4;c++){
      const ii=i0+(c&1),jj=j0+(c>>1);if(ii<0||jj<0||ii>=nx||jj>=nz)continue;
      const k=jj*nx+ii,e=ext[k];if(e<-500)continue;
      const w=((c&1)?tx:1-tx)*((c>>1)?tz:1-tz);
      ws+=w;es+=w*e;us+=w*state.iU[k];vs+=w*state.iV[k];fs+=w*state.iFoam[k];
    }
    const r=out||{},sl=seaLevel();
    r.weight=tileWeight(x,z);
    const ci=clamp(Math.round(gx),0,nx-1),cj=clamp(Math.round(gz),0,nz-1);
    if(ws<1e-3){r.valid=true;r.h=0;r.bed=bathymetry(x,z);r.eta=r.bed;r.u=0;r.v=0;r.uMps=0;r.foam01=0;r.swash01=0;r.wetness01=wetnessOf(x,z,cj*nx+ci);return r;}
    const bed=bathymetry(x,z),eta=es/ws,h=Math.max(0,eta-bed);
    r.valid=true;r.h=h;r.eta=h>0?eta:bed;r.bed=bed;r.u=us/ws;r.v=vs/ws;r.uMps=Math.sqrt(r.u*r.u+r.v*r.v);r.foam01=clamp(fs/ws,0,1)*smooth(.002,.04,h);
    r.swash01=clamp(h/.25,0,1)*smooth(sl-.1,sl+.05,bed);
    r.wetness01=wetnessOf(x,z,cj*nx+ci);
    return r;
  }

  /* ====================== quadro ====================== */
  function update(t,dt,fx,fz){
    const c0=nowMs();
    t=fin(t,state.t);dt=clamp(fin(dt,0),0,.25);
    state.t=t;state.focusX=fin(fx,state.focusX);state.focusZ=fin(fz,state.focusZ);
    if(!config.enabled){state.active=false;return;}
    if(t-state.probeT>=config.probeEveryS||t<state.probeT){
      state.probeT=t;
      const c=probeCoast(state.focusX,state.focusZ);
      if(c){
        state.shoreDist=c.d;state.idleS=0;
        const T=state.tile,S=state.solver;
        const inside=T&&S&&S.ready&&state.active&&Math.abs(c.x-(T.x0+T.nx*T.dx/2))<T.nx*T.dx*.3&&Math.abs(c.z-(T.z0+T.nz*T.dx/2))<T.nz*T.dx*.3;
        if(!inside){
          const was=state.active;
          placeTile(c.x+c.ox*10,c.z+c.oz*10,c);
          if(!was){state.sinkT=t;}
        }
      }else{
        state.shoreDist=Infinity;state.idleS+=config.probeEveryS;
        if(state.active&&state.idleS>=config.idleFreeS){state.active=false;state.tilesFreed++;}
      }
    }
    if(!state.active||!state.solver||!state.solver.ready)return;
    const S=state.solver;
    /* o solver anda UM substep à frente do mundo: quando o relógio passa do tempo do solver, guarda o estado e avança (no máx. maxStepsPerFrame substeps) */
    if(t<S.tPrev-1e-6){S.t=t;S.tPrev=t;snapshotPrev();}                          // relógio voltou (reinício): ressincroniza
    let subs=0;
    while(S.t<t-1e-9&&subs<config.maxStepsPerFrame){
      snapshotPrev();
      S.advance(config.maxDt,1,config.maxDt);subs++;
    }
    if(S.t<t-config.maxLagS){state.dropped+=t-S.t;snapshotPrev();S.t=t;}          // atrasado demais: pula o tempo (a fronteira é função de t, contínua)
    state.subsLast=subs;state.steps+=subs;
    interpolate(t);
    /* molhado persistente: a lâmina que tocou terra alimenta o sink (Rain) — único estado; sem Rain, memória interna */
    if(t-state.sinkT>=config.sinkEveryS||t<state.sinkT){
      const el=Math.max(0,Math.min(t-state.sinkT,2));state.sinkT=t;
      feedWetness(el);
    }
    const c=nowMs()-c0;
    /* custo por quadro NORMALIZADO para 60 fps (c·(1/60)/dt): o orçamento é fração da CPU, não ms por quadro; picos isolados (colocação do tile, preempção do SO) são limitados a 3x o orçamento */
    const cn=Math.min(c*(1/60)/Math.max(dt,1/240),config.budgetMs*3);
    state.costLast=c;if(dt>1/240)state.costEma=state.costEma?lerp(state.costEma,cn,.05):cn;if(c>state.costMax)state.costMax=c;
    if(state.costEma>config.budgetMs)state.over=Math.min(state.over+1,300);else if(state.over>0)state.over-=1;
    if(state.over>=240)degrade();
  }
  /* custo médio acima do orçamento por muito tempo: 1º passo = 1ª ordem; 2º = tile 48×48 (documentado) */
  function degrade(){
    state.over=0;state.degraded++;
    if(config.order>1)config.order=1;
    else if(config.nx>48){config.nx=config.nz=48;state.active=false;state.solver=null;state.tile=null;state.probeT=-1e9;}
  }
  function feedWetness(el){
    const S=state.solver,T=state.tile,{nx,nz}=S,sl=seaLevel(),sink=hooks.wetSink,film=config.wetFilm,mem=state.wetMem,decay=Math.exp(-el/config.wetMemTauS),h=state.iH;
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
      const k=j*nx+i,hh=h[k];
      const dado=hh>film&&S.b0[k]>sl-.2&&sink&&sink(T.x0+(i+.5)*T.dx,T.z0+(j+.5)*T.dx,hh)!==false;   // sink devolve false quando não há Rain
      if(!dado)mem[k]=hh>film?1:mem[k]*decay;
    }
  }

  /* ====================== buffers para o render (o jogo sobe estes bytes) ======================
     t0: R = η estendido (m, −999 sem água), G = h, B = u, A = v   ·   t1: R = espuma, G = swash01, B = dη/dx, A = dη/dz   (n = nx·nz, RGBA float, linha a linha)
     bed: fundo a 2×2 amostras por célula (RGBA float, só R usado), (2·nx)×(2·nz) */
  function fillTextures(t0,t1){
    const S=state.solver;if(!state.active||!S||!S.ready)return false;
    if(state.extDirty)buildExt();
    const n=S.nx*S.nz,sl=seaLevel(),{iH,iU,iV,iFoam,ext,slx,slz}=state;
    for(let k=0;k<n;k++){
      const h=iH[k],o=k*4;
      t0[o]=ext[k];t0[o+1]=h;t0[o+2]=iU[k];t0[o+3]=iV[k];
      t1[o]=iFoam[k];t1[o+1]=clamp(h/.25,0,1)*smooth(sl-.1,sl+.05,S.b0[k]);t1[o+2]=slx[k];t1[o+3]=slz[k];
    }
    return true;
  }
  function fillBed(out){
    const T=state.tile;if(!T)return false;
    const w=T.nx*2,hh=T.nz*2,st=T.dx/2;
    for(let j=0;j<hh;j++)for(let i=0;i<w;i++)out[(j*w+i)*4]=bathymetry(T.x0+(i+.5)*st,T.z0+(j+.5)*st);
    return true;
  }
  function stats(){
    const S=state.solver,r={active:state.active,placements:state.placements,steps:state.steps,subsLast:state.subsLast,costMsLast:state.costLast,costMsEma:state.costEma,costMsMax:state.costMax,dropped:state.dropped,
      over:state.over,degraded:state.degraded,order:config.order,storm01:stormEnvelope(state.t),shoreDistM:state.shoreDist,tile:state.tile,oHat:state.oHat.slice(),simT:S?S.t:0,alpha:state.alpha};
    if(S&&S.ready){
      let maxH=0,wet=0,maxU=0,etaMax=-1e9;const n=S.nx*S.nz;
      for(let k=0;k<n;k++){const h=S.h[k];if(h>1e-9){wet++;if(h>maxH)maxH=h;}if(h>S.hDry){const u=Math.hypot(S.hu[k],S.hv[k])/h;if(u>maxU)maxU=u;if(S.b0[k]+h>etaMax)etaMax=S.b0[k]+h;}}
      const V=S.volume();
      r.volumeM3=V;r.volume0M3=state.v0;r.boundaryInM3=S.vIn;r.clippedM3=S.vClip;r.infiltratedM3=S.vInf;r.residualM3=V-(state.v0+S.vIn)+S.vInf-S.vClip;r.maxH=maxH;r.wetCells=wet;r.maxSpeed=maxU;r.etaMax=etaMax;r.resets=S.resets;r.limitedCells=S.limitedCells;r.secondOrderCells=S.secondCells;
    }
    return r;
  }
  function attach(h){Object.assign(hooks,h||{});}
  function reset(){
    state.active=false;state.tile=null;state.solver=null;state.probeT=-1e9;state.idleS=0;state.costEma=0;state.costMax=0;state.over=0;state.dropped=0;state.steps=0;state.placements=0;state.sinkT=0;
    stormsClear();
  }
  function reconfigure(o){if(o)Object.assign(config,o);}
  function setEnabled(b){config.enabled=!!b;if(!b)state.active=false;}

  return {version:2,config,hooks,WALL,
    attach,reconfigure,setEnabled,reset,
    bathymetry,bathymetryGrid,createSolver,
    update,sample,stats,fillTextures,fillBed,
    storm,stormEnvelope,stormSetup,stormEta,stormsClear,
    probeCoast,tileWeight,
    oceanEta,fillBoundary,
    get tile(){return state.tile;},get active(){return state.active;},get solver(){return state.solver;},get oHat(){return state.oHat;},get t(){return state.t;},
    get placements(){return state.placements;},get alpha(){return state.alpha;},
    gravity:G};
})();
