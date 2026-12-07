/* NEON COAST — Dynamic World, Gate 4: núcleo da chuva e da água na superfície (Rain)
   Balanço de água por célula, em unidades SI (mm de lâmina d'água, horas, m): ΔW = (P·exposição − infiltração − evaporação − drenagem)·Δt, W ≥ 0.
   - Sem THREE, sem DOM, sem laço do jogo: seguro no editor (window.NEON_EDITOR) e em node (vm). Quem liga o jogo é o bloco G4 de sky.js (hooks via Rain.bind).
   - Grade de ambiente em mundo, só ao redor do jogador: células de 2 m agrupadas em blocos de 32x32 (64 m) guardados num Map esparso (cache/persistência das células
     visitadas). Por célula: W (película + poça, mm), S (camada de solo, mm), exposição (0 = coberto por telhado/estrutura), depressão (m, da altura do terreno),
     declive, vizinho mais baixo (drenagem), permeabilidade e, para células sob telhado, o beiral onde a água escorre.
   - Separação: película superficial (min(W, filmMax)), poça = lâmina acima da película (limitada pela capacidade da depressão: o excesso escorre pelo declive para o vizinho
     mais baixo, e o fluxo cresce com a lâmina para a água não se acumular sem limite em terreno plano) e saturação do solo (S/soilMax).
   - Tempo: Rain.config.timeScale = segundos de simulação por segundo do relógio do jogo (1 = tempo real). A conversão segundos -> horas acontece UMA vez (em doStep);
     P, evaporação, infiltração e drenagem são mm/h. 1 mm/h durante 1 h = 1 mm.
   - Memória: continua molhado depois de a chuva parar e seca por evaporação (sol, vento, umidade do ar, temperatura), infiltração e percolação.
   - Determinismo: nenhuma aleatoriedade além de hash(seed, coordenada da célula); mesma seed + mesmas entradas = mesmo estado.
   - Orçamento: advance() processa no máximo cfg.budgetCells células por chamada (um bloco por vez, rodízio); blocos dormentes (secos e sem chuva) custam ~0.
   Fechamento do balanço (testado): seed + rain = armazenado + evap + lost + deep + drain (mm·célula). `lost` = água que sai da região modelada (mar, bordas, calhas); `drain` = bueiros.
   Ruas (item 11, G8): se o jogo liga `bind({road})` (consulta pura do Roads: tipo de célula, altura da superfície da pista, normal lateral, vazão de bueiro), as células de via deixam
   de seguir o terreno: o escoamento é D8 sobre a ALTURA DA PISTA (centro alto -> caimento transversal até a sarjeta -> declive longitudinal da sarjeta), com tipos 1 pista (sem retenção:
   só película), 2/3 borda (sarjeta com meio-fio / acostamento aberto), 4 meio-fio (barreira). Mínimos locais (pontos baixos) e bueiros retêm (poça); bueiro = sumidouro de vazão
   limitada (parte entupida), o que passa da vazão segue pela sarjeta. Sem `bind({road})` nada disto existe (escoamento do G4).
   Convenção de eixos igual à de Env: x = leste, z = sul. */
'use strict';
var Rain=(()=>{
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const fin=(v,d)=>Number.isFinite(v)?v:d;
  const lerp=(a,b,t)=>a+(b-a)*t;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  function hash2(ix,iz,seed){
    let h=(Math.imul(ix|0,374761393)+Math.imul(iz|0,668265263)+Math.imul(seed|0,2147483647))|0;
    h=Math.imul(h^(h>>>13),1274126177);h=h^(h>>>16);
    return (h>>>0)/4294967296;
  }

  const CELL=2,CN=32,CS=CELL*CN,WIN=128,NC=CN*CN;   // célula (m), células por bloco, lado do bloco (m), células da janela de texturas (256 m), células por bloco
  const DX=[1,1,0,-1,-1,-1,0,1],DZ=[0,1,1,1,0,-1,-1,-1];
  const config={
    timeScale:24,            // s de simulação por s de jogo (1 s de jogo = 24 s simulados)
    filmMaxMm:.6,            // película que o material retém antes de formar poça
    soilMaxMm:6,             // camada de solo que escurece/amolece (saturação = S/soilMaxMm)
    infilMmH:8,              // infiltração máxima (permeabilidade 1, solo seco)
    deepMmH:.5,              // percolação profunda com o solo saturado
    evapRadMmH:1.1,evapBaseMmH:.08,evapSoilFrac:.5,
    windEvapK:.10,windEvapMaxMps:12,
    depressionRadM:8,depThresholdM:.03,flatSlopeLo:.003,flatSlopeHi:.015,depCapMmPerM:150,capMaxMm:12,microReliefMm:.35,   // concavidade medida a 8 m (malha do terreno de 8 m): abaixo de 3 cm é só curvatura do relevo; acima, 1 cm de côncavo = 1,5 mm de poça
    runoffMinPerH:60,runoffSlopePerH:1500,runoffMaxPerH:600,
    puddleRefMm:3,           // lâmina que enche o canal "poça"
    dripSearch:3,            // alcance (células) da busca do beiral para a água que cai no telhado
    catchUpS:120,            // um bloco ausente por mais que isto (s simulados): o excedente só seca (a chuva de agora não vale para o passado)
    budgetCells:1024,maxCreatePerAdvance:3,maxChunks:480,activeRadiusM:160,
    flashMinGapS:4.5,flashMaxPerMin:6,soundMps:343,
    /* ruas (item 11): vazões em fração da lâmina por hora (a água vai ao vizinho D8 mais baixo da PISTA), retenções em mm */
    sheetRunoffPerH:700,gutterRunoffPerH:4000,roadMicroMm:.12,gutterHoldMm:.5,sagHoldMm:9,flatRoadHoldMm:2.5,
    inletCaptureFrac:.30,inletEff:.85,inletClogFrac:.25,inletClogK:.02,inletPondMm:4,inletClogPondMm:8,   // bueiro: só ~30% da vazão nominal chega a entrar (grelha, desnível); 1 em 4 está parcialmente entupido
    flowRefMmH:30,flowTauH:.004   // fluxo de referência (mm/h) que satura o canal de escorrimento da textura e constante de tempo (h) do fluxo suavizado
  };
  const S={seed:1337,t:0,chunks:new Map(),fx:0,fz:0,rr:0,reg:0,ep:0,lastCells:0,
    st:{rain:0,evap:0,lost:0,deep:0,seed:0,drain:0}};
  const hk={height:()=>0,waterLevel:-1e9,cover:null,perm:null,precip:()=>0,road:null};
  const env={sun01:.5,windMps:2,humidity:.6,tempC:24};
  const keyOf=(cx,cz)=>cx*131072+cz;

  /* ---------------- evaporação potencial (mm/h) ---------------- */
  function evapRate(e){
    e=e||env;
    const sun=clamp(fin(e.sun01,0),0,1),wind=clamp(fin(e.windMps,0),0,config.windEvapMaxMps),hum=clamp(fin(e.humidity,.6),0,1),T=fin(e.tempC,22);
    const base=(config.evapBaseMmH+config.evapRadMmH*sun)*(1+config.windEvapK*wind);
    const hf=lerp(.12,1,clamp((1-hum)/.55,0,1));            // ar saturado quase não seca
    const tf=clamp(.4+T/35,.3,1.4);
    return Math.max(0,base*hf*tf);
  }

  /* ---------------- grandezas derivadas (o que o render e o gameplay leem) ---------------- */
  /* poça = água RETIDA na depressão (até a capacidade cap, se dada); o que passa disso é lâmina escorrendo (só molha, não vira espelho) */
  function derive(W,Sx,out,cap){
    W=Math.max(0,fin(W,0));Sx=Math.max(0,fin(Sx,0));
    const F=config.filmMaxMm,film=1-Math.exp(-W/(F*.35)),sat=clamp(Sx/config.soilMaxMm,0,1);
    const d=Math.max(0,(cap>0&&cap<W?cap:W)-F);
    out.film01=film;out.sat01=sat;out.puddleMm=d;
    out.wet01=1-(1-film)*(1-.85*smooth(.04,.7,sat));
    out.puddle01=smooth(.1,1,d/config.puddleRefMm);
    return out;
  }

  /* ---------------- blocos ---------------- */
  function makeChunk(cx,cz,noSeed){
    const x0=cx*CS,z0=cz*CS,R=Math.round(config.depressionRadM/CELL),M=CN+2*R;
    const hs=new Float32Array(M*M);
    for(let j=0;j<M;j++)for(let i=0;i<M;i++)hs[j*M+i]=fin(hk.height(x0+(i-R+.5)*CELL,z0+(j-R+.5)*CELL),0);
    const ch={cx,cz,x0,z0,W:new Float64Array(NC),S:new Float64Array(NC),ex:new Uint8Array(NC).fill(255),top:new Float32Array(NC).fill(-1e9),
      cap:new Float32Array(NC),rate:new Float32Array(NC),dir:new Uint8Array(NC),drip:new Uint8Array(NC),kind:new Uint8Array(NC),perm:new Uint8Array(NC),
      tLast:S.t,mass:0,nb:null,covSig:0,stt:null,inl:null,sl:null,fl:null,dr:null,fo:null,fd:null};
    const F=config.filmMaxMm,seedW=noSeed?0:S.reg;
    for(let j=0;j<CN;j++)for(let i=0;i<CN;i++){
      const k=j*CN+i,hi=(j+R)*M+i+R,hc=hs[hi];
      const ring=(hs[hi+R]+hs[hi-R]+hs[hi+R*M]+hs[hi-R*M]+hs[hi+R*M+R]+hs[hi+R*M-R]+hs[hi-R*M+R]+hs[hi-R*M-R])*.125;
      const dep=Math.max(0,ring-hc-config.depThresholdM);
      const micro=hash2(cx*CN+i,cz*CN+j,S.seed)*config.microReliefMm;
      let best=8,hb=hc-1e-6;   // 8 = sem vizinho mais baixo (poço/terreno plano): o excesso acima da capacidade sai pelo ladrão sub-célula (perda)
      for(let d=0;d<8;d++){const h=hs[hi+DZ[d]*M+DX[d]];if(h<hb){hb=h;best=d;}}
      const slope=best===8?0:Math.max(0,(hc-hb)/(CELL*((best&1)?1.4142:1)));
      /* capacidade de poça: só onde a água não escorre. Em declive (vale/ravina) a depressão é caminho de água, não poça: a capacidade cai com a inclinação (0,3% = cheia, 1,5% = nada); poço sem vizinho mais baixo = cheia */
      const flat=best===8?1:1-smooth(config.flatSlopeLo,config.flatSlopeHi,slope);
      ch.cap[k]=F+Math.min(config.capMaxMm,dep*config.depCapMmPerM)*flat+micro;
      ch.dir[k]=best;ch.rate[k]=clamp(config.runoffMinPerH+config.runoffSlopePerH*slope,config.runoffMinPerH,config.runoffMaxPerH);
      ch.kind[k]=hc<hk.waterLevel?1:0;
      ch.perm[k]=hk.perm?Math.round(clamp(fin(hk.perm(x0+(i+.5)*CELL,z0+(j+.5)*CELL),.6),0,1)*255):153;
    }
    applyStreets(ch,hs,R,M);
    computeCover(ch);
    if(seedW>0){
      let add=0;
      for(let k=0;k<NC;k++){
        if(ch.kind[k]||ch.ex[k]<128)continue;
        const w=F*.9*seedW,s=config.soilMaxMm*.7*seedW*(ch.perm[k]/255);
        ch.W[k]=w;ch.S[k]=s;add+=w+s;ch.mass+=w+s;
      }
      S.st.seed+=add;
    }
    return ch;
  }
  /* ---- ruas (item 11): dados de via por célula a partir do hook `road` (Roads.streetCells no jogo). Sobrescreve dir/rate/cap/kind das células de via ---- */
  const rdBuf={n:0,type:null,y:null,nx:null,nz:null,inlet:null};
  function streetBuf(P){
    if(rdBuf.n!==P){rdBuf.n=P;rdBuf.type=new Uint8Array(P*P);rdBuf.y=new Float32Array(P*P);rdBuf.nx=new Float32Array(P*P);rdBuf.nz=new Float32Array(P*P);rdBuf.inlet=new Float32Array(P*P);}
    return rdBuf;
  }
  function applyStreets(ch,hs,R,M){
    ch.stt=ch.inl=ch.sl=ch.fl=ch.dr=ch.fo=ch.fd=null;
    if(typeof hk.road!=='function')return;
    const PD=2,P=CN+2*PD,rd=streetBuf(P),cfg=config,F=cfg.filmMaxMm;
    let cnt=0;
    try{cnt=hk.road(ch.x0-PD*CELL,ch.z0-PD*CELL,P,CELL,rd)|0;}catch(e){cnt=0;}
    if(cnt<=0)return;
    const stt=new Uint8Array(NC),list=[],inletK=cfg.inletCaptureFrac*3600/(CELL*CELL);
    let inl=null;
    for(let j=0;j<CN;j++)for(let i=0;i<CN;i++){
      const pk=(j+PD)*P+i+PD,t=rd.type[pk];if(t<1||t>3)continue;
      const k=j*CN+i,y=rd.y[pk],nxk=rd.nx[pk],nzk=rd.nz[pk];
      let best=8,bs=2e-4;   // declive mínimo (0,02%) para haver escoamento; senão é ponto baixo (poça)
      for(let d=0;d<8;d++){
        const ni=i+DX[d],nj=j+DZ[d],npk=(nj+PD)*P+ni+PD,nt=rd.type[npk],dist=CELL*((d&1)?1.4142:1);
        let hn;
        if(nt>=1&&nt<=3)hn=rd.y[npk];
        else if(nt===4)continue;                                                   // meio-fio/calçada: barreira
        else{                                                                      // fora de via: terreno
          if(t===2){const dn=(DX[d]*nxk+DZ[d]*nzk)/Math.hypot(DX[d],DZ[d]);if(Math.abs(dn)>.5)continue;}   // borda com meio-fio só vaza na direção da via (ponta/cruzamento), nunca pelo meio-fio
          hn=hs[(nj+R)*M+ni+R];
          if(t===3&&hn>y-.05)hn=y-.05;                                             // acostamento sem meio-fio: vala/talude, a água sai para fora
        }
        const sl=(y-hn)/dist;if(sl>bs){bs=sl;best=d;}
      }
      stt[k]=t;list.push(k);
      let capk=F+(t===1?cfg.roadMicroMm*hash2(ch.cx*CN+i,ch.cz*CN+j,S.seed):cfg.gutterHoldMm);
      if(best===8)capk+=t===1?cfg.flatRoadHoldMm:cfg.sagHoldMm;
      ch.dir[k]=best;ch.rate[k]=t===1?cfg.sheetRunoffPerH:cfg.gutterRunoffPerH;
      if(y>hk.waterLevel)ch.kind[k]=0;                                             // ponte sobre a água: a pista é chão
      const ir=rd.inlet[pk];
      if(ir>0){
        if(!inl)inl=new Float32Array(NC);
        const clog=hash2(ch.cx*CN+i,ch.cz*CN+j,S.seed+4099)<cfg.inletClogFrac;
        inl[k]=ir*inletK*(clog?cfg.inletClogK:1);capk+=clog?cfg.inletClogPondMm:cfg.inletPondMm;
      }
      ch.cap[k]=capk;
    }
    if(!list.length)return;
    ch.stt=stt;ch.sl=Int32Array.from(list);ch.inl=inl;ch.fl=new Float32Array(NC);ch.dr=new Float32Array(NC);ch.fo=new Float32Array(NC);ch.fd=new Float32Array(NC);
  }
  /* exposição (0 = coberto), topo da cobertura e beiral de cada célula, a partir do hook de cobertura; refeito por refreshCover quando objetos colocados mudam */
  function computeCover(ch){
    const frac=new Float32Array(NC);
    ch.top.fill(-1e9);
    if(hk.cover)hk.cover(ch.x0,ch.z0,CN,CELL,frac,ch.top);
    for(let k=0;k<NC;k++){ch.ex[k]=Math.round(255*(1-clamp(fin(frac[k],0),0,1)));if(ch.ex[k]===255)ch.top[k]=-1e9;}
    ch.drip.fill(0);
    /* beiral: célula coberta (exposição < 0,5) manda a água que cai no telhado para a célula aberta mais próxima do bloco (até dripSearch); sem beiral perto, a água se perde (calha) */
    const Rd=config.dripSearch;
    for(let j=0;j<CN;j++)for(let i=0;i<CN;i++){
      const k=j*CN+i;if(ch.ex[k]>=128)continue;
      let bd=1e9,code=0;
      for(let dj=-Rd;dj<=Rd;dj++)for(let di=-Rd;di<=Rd;di++){
        const ii=i+di,jj=j+dj;if(ii<0||jj<0||ii>=CN||jj>=CN||(di===0&&dj===0))continue;
        if(ch.ex[jj*CN+ii]<128)continue;
        const d2=di*di+dj*dj;if(d2<bd){bd=d2;code=(di+Rd)*(2*Rd+1)+(dj+Rd)+1;}
      }
      ch.drip[k]=code;
    }
  }
  function refreshCover(x0,z0,x1,z1){
    for(const ch of S.chunks.values()){
      if(x1!==undefined&&(ch.x0>x1||ch.x0+CS<x0||ch.z0>z1||ch.z0+CS<z0))continue;
      computeCover(ch);
    }
  }
  function getChunk(cx,cz,create){
    const key=keyOf(cx,cz);let ch=S.chunks.get(key);
    if(!ch&&create){
      if(S.chunks.size>=config.maxChunks)evict();
      ch=makeChunk(cx,cz,false);S.chunks.set(key,ch);
    }
    return ch||null;
  }
  function evict(){   // tira blocos secos longe do foco; molhados só passam do teto em 2x
    let worst=null,wd=-1;
    for(const ch of S.chunks.values()){
      if(ch.mass>1e-3&&S.chunks.size<config.maxChunks*2)continue;
      const d=Math.hypot(ch.x0+CS/2-S.fx,ch.z0+CS/2-S.fz);if(d>wd){wd=d;worst=ch;}
    }
    if(worst){S.st.lost+=worst.mass;S.chunks.delete(keyOf(worst.cx,worst.cz));}
  }

  /* ---------------- passo de simulação ---------------- */
  function doStep(ch,h,P,Ep){
    const W=ch.W,Sx=ch.S,ex=ch.ex,kind=ch.kind,perm=ch.perm,cap=ch.cap,rate=ch.rate,dir=ch.dir,drip=ch.drip,nb=ch.nb,inl=ch.inl,fo=ch.fo,fd=ch.fd,inletEff=config.inletEff;
    const SM=config.soilMaxMm,Rd=config.dripSearch,Rd2=2*Rd+1,infK=config.infilMmH*h/SM,deepK=config.deepMmH*h/SM,soilEv=config.evapSoilFrac,epH=Ep*h;
    const catchMm=P*h;                                   // mm que cai sobre cada célula neste passo (única conversão h -> lâmina)
    let mass=0,sRain=0,sEvap=0,sLost=0,sDeep=0,sDrain=0;
    for(let k=0;k<NC;k++){
      let w=W[k],s=Sx[k];
      if(kind[k]===1){if(catchMm>0){sRain+=catchMm;sLost+=catchMm;}W[k]=0;Sx[k]=0;continue;}   // mar/rio: a chuva some na água
      const e=ex[k]*(1/255);
      if(catchMm>0){
        sRain+=catchMm;
        const direct=catchMm*e,roof=catchMm-direct;
        w+=direct;
        if(roof>0){
          if(e>=.5)w+=roof;
          else if(drip[k]>0){
            const c=drip[k]-1,ti=((c%Rd2)-Rd+((k/CN)|0))*CN+((c/Rd2)|0)-Rd+(k%CN);   // (dz,dx) do beiral -> índice
            if(ti>=0&&ti<NC&&ti!==k)W[ti]+=roof;else sLost+=roof;
          }else sLost+=roof;
        }
      }
      if(w>0&&s<SM){
        let inf=infK*(perm[k]*(1/255))*(SM-s);        // = infilMmH*perm*(1-s/SM)*h
        if(inf>w)inf=w;if(inf>SM-s)inf=SM-s;
        w-=inf;s+=inf;
      }
      if(epH>0&&(w>0||s>0)){
        let pot=epH*(.45+.55*e);
        const ew=pot<w?pot:w;w-=ew;pot-=ew;
        let es=0;
        if(pot>0&&s>0){const f=s/SM*1.6;es=pot*soilEv*(f>1?1:f);if(es>s)es=s;s-=es;}
        sEvap+=ew+es;
      }
      if(s>0){let dp=deepK*s;if(dp>s)dp=s;s-=dp;sDeep+=dp;}
      if(inl!==null&&w>0){const ir=inl[k];if(ir>0){let rem=w*inletEff;const mx=ir*h;if(rem>mx)rem=mx;w-=rem;sDrain+=rem;fd[k]+=rem;}}   // bueiro: sumidouro de vazão limitada
      const ck=cap[k];
      if(w>ck){
        const exs=w-ck,fr=rate[k]*(1+exs*Math.sqrt(exs))*h,out=fr<.1?exs*fr*(1-.5*fr):exs*(1-Math.exp(-fr));
        w-=out;
        if(fo!==null)fo[k]+=out;
        const d=dir[k];
        if(d===8)sLost+=out;
        else{
          const ix=(k%CN)+DX[d],iz=((k/CN)|0)+DZ[d];
          if(ix>=0&&iz>=0&&ix<CN&&iz<CN){const ti=iz*CN+ix;if(kind[ti]===1)sLost+=out;else W[ti]+=out;}
          else{
            const sx=ix<0?-1:ix>=CN?1:0,sz=iz<0?-1:iz>=CN?1:0,n=nb[(sz+1)*3+sx+1];
            const ti=((iz+CN)%CN)*CN+((ix+CN)%CN);
            if(n&&n.kind[ti]!==1)n.W[ti]+=out;else sLost+=out;
          }
        }
      }
      if(w<1e-5){sEvap+=w;w=0;}
      if(s<1e-5){sEvap+=s;s=0;}
      W[k]=w;Sx[k]=s;mass+=w+s;
    }
    ch.mass=mass;
    if(ch.sl!==null){   // fluxo suavizado (mm/h) que sai de cada célula de via e captura dos bueiros: o que o visual e a física consultam
      const dec=Math.exp(-h/config.flowTauH),a=(1-dec)/h,sl=ch.sl,fl=ch.fl,dr=ch.dr;
      for(let q=0;q<sl.length;q++){const k=sl[q];fl[k]=fl[k]*dec+fo[k]*a;fo[k]=0;dr[k]=dr[k]*dec+fd[k]*a;fd[k]=0;}
    }
    const st=S.st;st.rain+=sRain;st.evap+=sEvap;st.lost+=sLost;st.deep+=sDeep;st.drain+=sDrain;
  }
  function stepChunk(ch){
    let el=S.t-ch.tLast;ch.tLast=S.t;
    if(!(el>0))return 0;
    const P=Math.max(0,fin(hk.precip(ch.x0+CS/2,ch.z0+CS/2),0));
    if(P<=0&&ch.mass<=1e-5)return 0;                       // dormente
    ch.nb=ch.nb||new Array(9);
    for(let sz=-1;sz<=1;sz++)for(let sx=-1;sx<=1;sx++)ch.nb[(sz+1)*3+sx+1]=(sx||sz)?S.chunks.get(keyOf(ch.cx+sx,ch.cz+sz))||null:null;
    let dry=0;
    if(el>config.catchUpS){dry=el-config.catchUpS;el=config.catchUpS;}
    const run=(sec,p)=>{const dtH=sec/3600,n=clamp(Math.ceil(dtH/.003),1,6),h=dtH/n;for(let q=0;q<n;q++)doStep(ch,h,p,S.ep);};
    if(dry>0)run(dry,0);
    run(el,P);
    return NC;
  }
  function activeKeys(){
    const r=config.activeRadiusM,a=Math.floor((S.fx-r)/CS),b=Math.floor((S.fx+r)/CS),c=Math.floor((S.fz-r)/CS),d=Math.floor((S.fz+r)/CS),list=[];
    for(let cz=c;cz<=d;cz++)for(let cx=a;cx<=b;cx++)list.push([cx,cz,Math.hypot(cx*CS+CS/2-S.fx,cz*CS+CS/2-S.fz)]);
    list.sort((p,q)=>p[2]-q[2]||p[1]-q[1]||p[0]-q[0]);
    return list;
  }
  /* avança o relógio do jogo em dt segundos (aplica timeScale); sync=true cria e processa TODOS os blocos ativos (testes/capturas); devolve as células processadas */
  function advance(dt,sync){
    dt=fin(dt,0);if(dt<0)dt=0;
    S.t+=dt*config.timeScale;
    S.ep=evapRate(env);
    const list=activeKeys();
    let created=0;
    for(const [cx,cz] of list){
      if(S.chunks.has(keyOf(cx,cz)))continue;
      if(!sync&&created>=config.maxCreatePerAdvance)break;
      getChunk(cx,cz,true);created++;
    }
    let spent=0;const n=list.length;
    for(let c=0;c<n;c++){
      const [cx,cz]=list[(S.rr+c)%n],ch=S.chunks.get(keyOf(cx,cz));
      if(!ch)continue;
      spent+=stepChunk(ch);
      if(!sync&&spent>=config.budgetCells){S.rr=(S.rr+c+1)%n;break;}
    }
    S.lastCells=spent;
    return spent;
  }
  function prime(x,z,radiusM){   // cria já (síncrono) os blocos ao redor de (x,z)
    S.fx=fin(x,0);S.fz=fin(z,0);
    const r=fin(radiusM,config.activeRadiusM);
    for(let cz=Math.floor((S.fz-r)/CS);cz<=Math.floor((S.fz+r)/CS);cz++)for(let cx=Math.floor((S.fx-r)/CS);cx<=Math.floor((S.fx+r)/CS);cx++)getChunk(cx,cz,true);
  }

  /* ---------------- consultas ---------------- */
  const tmpD={film01:0,sat01:0,puddleMm:0,wet01:0,puddle01:0};
  let lastKey=null,lastCh=null;
  function chunkAtCell(gi,gj){
    const cx=Math.floor(gi/CN),cz=Math.floor(gj/CN),key=keyOf(cx,cz);
    if(key===lastKey&&lastCh&&S.chunks.get(key)===lastCh)return lastCh;
    const ch=S.chunks.get(key)||null;lastKey=key;lastCh=ch;return ch;
  }
  const idxIn=(gi,gj)=>(gj-Math.floor(gj/CN)*CN)*CN+(gi-Math.floor(gi/CN)*CN);
  function cellDerived(gi,gj,out){   // por índice global de célula; bloco ausente = molhado regional
    const ch=chunkAtCell(gi,gj);
    if(!ch){derive(S.reg*config.filmMaxMm*.9,S.reg*config.soilMaxMm*.7,out);out.ex=1;return false;}
    const k=idxIn(gi,gj);
    derive(ch.W[k],ch.S[k],out,ch.cap[k]);out.ex=ch.ex[k]*(1/255);return true;
  }
  function bilinear(x,z,pick){
    const gx=fin(x,0)/CELL-.5,gz=fin(z,0)/CELL-.5,i=Math.floor(gx),j=Math.floor(gz),fx=gx-i,fz=gz-j;
    const o=tmpD;let a,b,c,d;
    cellDerived(i,j,o);a=pick(o);cellDerived(i+1,j,o);b=pick(o);cellDerived(i,j+1,o);c=pick(o);cellDerived(i+1,j+1,o);d=pick(o);
    return lerp(lerp(a,b,fx),lerp(c,d,fx),fz);
  }
  const wetnessAt=(x,z)=>bilinear(x,z,o=>o.wet01);
  const puddleAt=(x,z)=>bilinear(x,z,o=>o.puddle01);
  const saturationAt=(x,z)=>bilinear(x,z,o=>o.sat01);
  const puddleDepthMmAt=(x,z)=>bilinear(x,z,o=>o.puddleMm);
  /* item 12 (grip por roda): molhado, saturação, lâmina acima da película (mm) e poça num só passe bilinear (4 células, sem closures); out opcional e reutilizável.
     Fora dos blocos criados vale o molhado regional (mesmo critério de wetnessAt) */
  function wetStateAt(x,z,out){
    const gx=fin(x,0)/CELL-.5,gz=fin(z,0)/CELL-.5,i=Math.floor(gx),j=Math.floor(gz),fx=gx-i,fz=gz-j,o=tmpD,r=out||{wet01:0,sat01:0,puddleMm:0,puddle01:0};
    const w0=(1-fx)*(1-fz),w1=fx*(1-fz),w2=(1-fx)*fz,w3=fx*fz;
    let wet=0,sat=0,mm=0,pd=0;
    cellDerived(i,j,o);wet+=w0*o.wet01;sat+=w0*o.sat01;mm+=w0*o.puddleMm;pd+=w0*o.puddle01;
    cellDerived(i+1,j,o);wet+=w1*o.wet01;sat+=w1*o.sat01;mm+=w1*o.puddleMm;pd+=w1*o.puddle01;
    cellDerived(i,j+1,o);wet+=w2*o.wet01;sat+=w2*o.sat01;mm+=w2*o.puddleMm;pd+=w2*o.puddle01;
    cellDerived(i+1,j+1,o);wet+=w3*o.wet01;sat+=w3*o.sat01;mm+=w3*o.puddleMm;pd+=w3*o.puddle01;
    r.wet01=wet;r.sat01=sat;r.puddleMm=mm;r.puddle01=pd;return r;
  }
  function exposedAt(x,z){   // 1 = a céu aberto, 0 = coberto (telhado/estrutura); bloco ausente = aberto
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);
    return ch?ch.ex[idxIn(gi,gj)]*(1/255):1;
  }
  /* ruas: tipo de célula de via (0 fora, 1 pista, 2 borda com meio-fio, 3 borda aberta), fluxo que escorre (mm/h, suavizado) e captura do bueiro (mm/h) na célula de (x,z) */
  function streetCell(x,z){
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);
    if(!ch||!ch.stt)return null;const k=idxIn(gi,gj);return ch.stt[k]?{ch,k}:null;
  }
  const streetAt=(x,z)=>{const c=streetCell(x,z);return c?c.ch.stt[c.k]:0;};
  const runoffAt=(x,z)=>{const c=streetCell(x,z);return c?c.ch.fl[c.k]:0;};
  const drainAt=(x,z)=>{const c=streetCell(x,z);return c?c.ch.dr[c.k]:0;};
  function coverTopAt(x,z){   // altura absoluta (m) do topo da cobertura na célula; -1e9 se aberta
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);
    return ch&&ch.ex[idxIn(gi,gj)]<255?ch.top[idxIn(gi,gj)]:-1e9;
  }

  /* ---------------- texturas de janela (o jogo sobe estes bytes para o render) ----------------
     wet : R = molhado (0..1), G = poça (0..1), B = saturação do solo, A = exposição
     cov : R,G = topo da cobertura em 16 bits ((y+200)/1024), B = fração coberta, A = 255
     origem (ox,oz) em metros, múltiplo de CELL; n x n células. Devolve {any, mean}: máximo de molhado/poça e média do molhado nos blocos existentes. */
  function pack(ox,oz,n,wet,cov){
    const i0=Math.round(fin(ox,0)/CELL),j0=Math.round(fin(oz,0)/CELL),o=tmpD;
    let any=0,sum=0,cnt=0;
    for(let j=0;j<n;j++){
      for(let i=0;i<n;i++){
        const gi=i0+i,gj=j0+j,p=(j*n+i)*4,ch=chunkAtCell(gi,gj);
        if(ch){
          const k=idxIn(gi,gj);derive(ch.W[k],ch.S[k],o,ch.cap[k]);
          const r=o.wet01,g=o.puddle01;
          wet[p]=Math.round(r*255);wet[p+1]=Math.round(g*255);wet[p+2]=Math.round(o.sat01*255);wet[p+3]=ch.ex[k];
          if(r>any)any=r;if(g>any)any=g;sum+=r;cnt++;
          if(ch.ex[k]<255){
            const v=clamp(Math.round((ch.top[k]+200)/1024*65535),0,65535);
            cov[p]=v>>8;cov[p+1]=v&255;cov[p+2]=255-ch.ex[k];
          }else{cov[p]=0;cov[p+1]=0;cov[p+2]=0;}
          cov[p+3]=ch.fl!==null&&ch.stt[k]?255-Math.round(Math.min(1,ch.fl[k]/config.flowRefMmH)*254):255;   // A = 255 - escorrimento (só células de via)
          continue;
        }else{
          const r=S.reg;
          wet[p]=Math.round(r*255);wet[p+1]=0;wet[p+2]=Math.round(r*.7*255);wet[p+3]=255;
          cov[p]=0;cov[p+1]=0;cov[p+2]=0;if(r>any)any=r;
        }
        cov[p+3]=255;
      }
    }
    return {any,mean:cnt?sum/cnt:S.reg};
  }

  /* ---------------- entradas ---------------- */
  function bind(h){
    if(!h)return;
    if(typeof h.height==='function')hk.height=h.height;
    if(h.waterLevel!==undefined)hk.waterLevel=fin(h.waterLevel,-1e9);
    if(h.cover!==undefined)hk.cover=typeof h.cover==='function'?h.cover:null;
    if(h.perm!==undefined)hk.perm=typeof h.perm==='function'?h.perm:null;
    if(typeof h.precip==='function')hk.precip=h.precip;
    if(h.road!==undefined)hk.road=typeof h.road==='function'?h.road:null;
  }
  /* o conjunto de vias mudou (editor, rede reconstruída): refaz os dados de via de todos os blocos existentes sem perder a água */
  function refreshStreets(){
    for(const [key,ch] of [...S.chunks]){
      const n=makeChunk(ch.cx,ch.cz,true);
      n.W.set(ch.W);n.S.set(ch.S);n.mass=ch.mass;n.tLast=ch.tLast;
      S.chunks.set(key,n);
    }
    lastKey=null;lastCh=null;
  }
  function setEnv(e){
    if(!e)return;
    for(const k of ['sun01','windMps','humidity','tempC'])if(e[k]!==undefined)env[k]=fin(e[k],env[k]);
  }
  function setFocus(x,z){S.fx=fin(x,S.fx);S.fz=fin(z,S.fz);}
  /* umidade regional [0,1]: semeia blocos novos; com snap=true leva TODOS os blocos existentes a esse equilíbrio (carga de perfil, testes) */
  function regional(w,snap){
    w=clamp(fin(w,0),0,1);S.reg=w;
    if(!snap)return;
    const F=config.filmMaxMm,SM=config.soilMaxMm;
    for(const ch of S.chunks.values()){
      let m=0;
      for(let k=0;k<NC;k++){
        if(ch.kind[k]||ch.ex[k]<128){S.st.lost+=ch.W[k]+ch.S[k];ch.W[k]=ch.S[k]=0;continue;}
        const nw=F*.9*w,ns=SM*.7*w*(ch.perm[k]/255);
        S.st.seed+=nw+ns-ch.W[k]-ch.S[k];ch.W[k]=nw;ch.S[k]=ns;m+=nw+ns;
      }
      ch.mass=m;ch.tLast=S.t;
    }
  }
  function reset(){
    S.chunks.clear();S.t=0;S.rr=0;S.reg=0;lastKey=null;lastCh=null;
    S.st.rain=S.st.evap=S.st.lost=S.st.deep=S.st.seed=S.st.drain=0;th.queue.length=0;th.times.length=0;th.n=0;th.lastT=-1e9;
  }
  function stats(){
    let stored=0;for(const ch of S.chunks.values())for(let k=0;k<NC;k++)stored+=ch.W[k]+ch.S[k];
    return {rainMm:S.st.rain,evapMm:S.st.evap,lostMm:S.st.lost,deepMm:S.st.deep,drainMm:S.st.drain,seedMm:S.st.seed,storedMm:stored,chunks:S.chunks.size,cellsLast:S.lastCells,t:S.t};
  }
  /* soma por célula (mm) e acesso direto a uma célula, para testes */
  function cellAt(x,z){
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);if(!ch)return null;
    const k=idxIn(gi,gj);return {W:ch.W[k],S:ch.S[k],ex:ch.ex[k]/255,cap:ch.cap[k],kind:ch.kind[k],dir:ch.dir[k],rate:ch.rate[k],lag:S.t-ch.tLast,cx:ch.cx,cz:ch.cz,k,street:ch.stt?ch.stt[k]:0,flow:ch.fl?ch.fl[k]:0,drain:ch.dr?ch.dr[k]:0,inlet:ch.inl?ch.inl[k]:0};
  }
  function setCell(x,z,W,Sx){   // só testes/ferramentas
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);if(!ch)return false;
    const k=idxIn(gi,gj),dw=Math.max(0,fin(W,0))-ch.W[k],ds=Math.max(0,fin(Sx,0))-ch.S[k];
    S.st.seed+=dw+ds;ch.W[k]+=dw;ch.S[k]+=ds;ch.mass+=dw+ds;return true;
  }

  /* contato com água que o modelo de chuva não simula (swash da costa, G6): sobe a película W e a saturação S da célula até os mínimos (mm) sem tirar nada; o aporte entra em `seed`
     para o balanço continuar fechando. É o ÚNICO estado de molhado: a faixa molhada da praia seca pela evaporação/infiltração do próprio Rain. Mar/rio (kind 1) ficam de fora. */
  function wetCell(x,z,Wmin,Smin){
    const gi=Math.floor(fin(x,0)/CELL),gj=Math.floor(fin(z,0)/CELL),ch=chunkAtCell(gi,gj);if(!ch)return false;
    const k=idxIn(gi,gj);if(ch.kind[k]===1)return false;
    const dw=Math.max(0,fin(Wmin,0)-ch.W[k]),ds=Math.max(0,Math.min(Math.max(0,fin(Smin,0)),config.soilMaxMm)-ch.S[k]);
    if(!(dw>0||ds>0))return false;
    S.st.seed+=dw+ds;ch.W[k]+=dw;ch.S[k]+=ds;ch.mass+=dw+ds;return true;
  }

  /* ---------------- relâmpago e trovão ----------------
     lightning(t, intensidade) decide (com seed e contador, sem Math.random) se há um raio agora e a que distância; o jogo usa flash01 para limitar o brilho do clarão
     e enfileira o trovão para daqui a dist/343 s. Limites: intervalo mínimo entre raios e máximo por minuto (janela móvel). */
  const th={queue:[],times:[],n:0,lastT:-1e9};
  function lightning(t,intensity){
    t=fin(t,0);intensity=clamp(fin(intensity,0),0,1);
    if(intensity<.05||t-th.lastT<config.flashMinGapS)return null;
    th.times=th.times.filter(x=>t-x<60);
    if(th.times.length>=config.flashMaxPerMin)return null;
    const r1=hash2(th.n,17,S.seed),r2=hash2(th.n,29,S.seed);th.n++;
    const dist=lerp(250,6500,Math.pow(r1,1.4))*lerp(1.25,.75,intensity);
    const ev={strikeT:t,tHear:t+dist/config.soundMps,dist,flash01:clamp(1.15-dist/6000,.4,1),gain:clamp(1.15-dist/7500,.12,1),pan:r2*2-1};
    th.lastT=t;th.times.push(t);th.queue.push(ev);
    if(th.queue.length>16)th.queue.shift();             // sem áudio ligado (editor) a fila não cresce
    return ev;
  }
  function popThunder(t){
    t=fin(t,0);const due=[];
    for(let i=th.queue.length-1;i>=0;i--)if(th.queue[i].tHear<=t){due.unshift(th.queue[i]);th.queue.splice(i,1);}
    return due;
  }

  /* ---------------- persistência: estado da grade esparsa + seed (sem partículas) ---------------- */
  const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function enc(u16){
    const u8=new Uint8Array(u16.buffer,u16.byteOffset,u16.byteLength);let s='';
    for(let i=0;i<u8.length;i+=3){
      const a=u8[i],b=i+1<u8.length?u8[i+1]:0,c=i+2<u8.length?u8[i+2]:0;
      s+=B64[a>>2]+B64[((a&3)<<4)|(b>>4)]+(i+1<u8.length?B64[((b&15)<<2)|(c>>6)]:'=')+(i+2<u8.length?B64[c&63]:'=');
    }
    return s;
  }
  function dec(s,count){
    const u8=new Uint8Array(count*2);let p=0;
    for(let i=0;i<s.length&&p<u8.length;i+=4){
      const a=B64.indexOf(s[i]),b=B64.indexOf(s[i+1]),c=s[i+2]==='='?0:B64.indexOf(s[i+2]),d=s[i+3]==='='?0:B64.indexOf(s[i+3]);
      if(a<0||b<0||c<0||d<0)return null;
      u8[p++]=(a<<2)|(b>>4);if(p<u8.length)u8[p++]=((b&15)<<4)|(c>>2);if(p<u8.length)u8[p++]=((c&3)<<6)|d;
    }
    return new Uint16Array(u8.buffer);
  }
  const Q=100;   // 0,01 mm
  /* opts (todas opcionais; sem opts = save completo de antes): focus {x,z} + maxChunks = só os N blocos molhados mais PERTO do foco (custo limitado no save do jogo);
     q = passos por mm (quantização); rel = W guardado como fração da capacidade da célula, até 1,0 (só a água RETIDA; a lâmina que escorre acima da capacidade é transitória e não é salva; água cheia vira constante); encode(Uint16Array)->qualquer coisa = codificador próprio (load(o,{decode}) é o par: decode(valor,NC)->Uint16Array|null). */
  function save(opts){
    opts=opts||{};
    const q=opts.q>0&&opts.q<=1000?opts.q:Q,codec=typeof opts.encode==='function'?opts.encode:enc,rel=opts.rel===true;
    let list=[...S.chunks.values()].filter(ch=>ch.mass>=1e-3);                 // seco: não precisa ser salvo
    if(opts.focus&&Number.isFinite(opts.focus.x)&&Number.isFinite(opts.focus.z)&&opts.maxChunks>0){
      const d2=ch=>{const dx=ch.x0+CS/2-opts.focus.x,dz=ch.z0+CS/2-opts.focus.z;return dx*dx+dz*dz;};
      list.sort((a,b)=>d2(a)-d2(b)||a.cz-b.cz||a.cx-b.cx);list=list.slice(0,opts.maxChunks|0);
      list.sort((a,b)=>a.cz-b.cz||a.cx-b.cx);
    }
    const chunks=[];
    for(const ch of list){
      const w=new Uint16Array(NC),s=new Uint16Array(NC);
      for(let k=0;k<NC;k++){w[k]=clamp(Math.round(rel?Math.min(1,ch.W[k]/ch.cap[k])*q:ch.W[k]*q),0,65535);s[k]=clamp(Math.round(ch.S[k]*q),0,65535);}
      chunks.push({cx:ch.cx,cz:ch.cz,W:codec(w),S:codec(s)});
    }
    return rel?{version:1,seed:S.seed,t:S.t,regional:S.reg,q,rel:true,chunks}:{version:1,seed:S.seed,t:S.t,regional:S.reg,q,chunks};
  }
  function load(o,opts){
    if(!o||typeof o!=='object'||o.version!==1||!Array.isArray(o.chunks))return false;
    const decode=opts&&typeof opts.decode==='function'?opts.decode:dec,rel=o.rel===true;
    const seed=fin(o.seed,1337)|0,q=fin(o.q,Q)>0?fin(o.q,Q):Q,parsed=[];
    for(const c of o.chunks){
      if(!c||!Number.isFinite(c.cx)||!Number.isFinite(c.cz)||(decode===dec&&(typeof c.W!=='string'||typeof c.S!=='string')))return false;
      const w=decode(c.W,NC,'W'),s=decode(c.S,NC,'S');if(!w||!s)return false;
      parsed.push([c.cx|0,c.cz|0,w,s]);
    }
    S.chunks.clear();lastKey=null;lastCh=null;th.queue.length=0;
    S.seed=seed;S.t=Math.max(0,fin(o.t,0));S.reg=clamp(fin(o.regional,0),0,1);S.rr=0;
    S.st.rain=S.st.evap=S.st.lost=S.st.deep=S.st.seed=S.st.drain=0;
    for(const [cx,cz,w,s] of parsed){
      const ch=makeChunk(cx,cz,true);let m=0;
      for(let k=0;k<NC;k++){
        if(ch.kind[k]){continue;}
        ch.W[k]=rel?w[k]/q*ch.cap[k]:w[k]/q;ch.S[k]=Math.min(s[k]/q,config.soilMaxMm);m+=ch.W[k]+ch.S[k];
      }
      ch.mass=m;ch.tLast=S.t;S.st.seed+=m;S.chunks.set(keyOf(cx,cz),ch);
    }
    return true;
  }

  return {
    version:1,config,CELL,CHUNK:CN,WIN,
    get seed(){return S.seed;},set seed(v){S.seed=fin(v,1337)|0;},
    get t(){return S.t;},get regionalWet(){return S.reg;},
    bind,setEnv,setFocus,advance,prime,reset,regional,stats,
    evapRate,derive,
    wetnessAt,puddleAt,saturationAt,puddleDepthMmAt,wetStateAt,exposedAt,coverTopAt,cellAt,setCell,wetCell,pack,streetAt,runoffAt,drainAt,refreshStreets,
    lightning,popThunder,
    save,load,refreshCover
  };
})();
