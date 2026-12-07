/* NEON COAST — Dynamic World, Gate 07: solo deformável (Soil)
   Núcleo PURO (sem THREE, sem DOM, sem laço do jogo): seguro no editor (window.NEON_EDITOR) e em node (vm). Unidades SI: m, s, N, Pa, kg/m³, m³.
   Convenções iguais às do resto do jogo: x = leste, z = sul, guinada h com frente (sin h, cos h) e lateral (cos h, -sin h).

   A deformação NÃO mexe no terreno (HG/Hq/LOD): é uma camada ESPARSA de deltas em cima da altura-base. O sampler físico soma o delta e o visual (deslocamento de vértice +
   normal do shader) lê o MESMO estado; o mesh do terreno nunca é re-esculpido (simplificação: "relevo visual via normal/delta de shader + sampler físico acompanha o delta").

   1) GRADE ESPARSA: células de CELL = 0,125 m, tiles de 64×64 (8 m) num Map, só onde houve contato (ou deposição/relaxamento). Por célula:
        ex  escavação (m, ≥0): material REMOVIDO (sulco)           dp  depósito (m, ≥0): material ACUMULADO (berma, pilha)
        cm  compactação (m, ≥0): redução do volume aparente (densificação; NÃO move material e NÃO conta como volume perdido)
        mo  umidade guardada (0..1: a que o sulco expõe/mantém, independente da superfície)        mat  material da célula (255 = ainda sem dono)
      Altura do delta = dp − ex − cm. O volume "solto" é Σ(dp − ex)·CELL²; a compactação é um termo à parte (volumeStats().compactedM3).
   2) CONTATO — Soil.applyContact(ContactEvent): pressão p = F_n / A (A = contactAreaM2); o afundamento de equilíbrio sai de uma lei pressão-afundamento tipo Bekker
      simplificada p = k·z^n (k efetivo em Pa/m^n por material; n do material) com a área da roda crescendo com o afundamento (comprimento de contato 2·√(2Rz − z²)), resolvida por
      bisseção; k endurece com a compactação já feita (a 2ª passada afunda menos). Parte do afundamento vira compactação (1−bd), parte é DESLOCAMENTO (bd, "bulldozing"); mais a
      ESCAVAÇÃO por escorregamento (slipRatio / slipAngle · velocidade · dt). O volume deslocado é depositado nas células vizinhas (bermas laterais + pilha na direção do slip,
      ponderados pelo vetor de escorregamento), uma fração (eps, só com slip alto) vira partículas CONTABILIZADAS (poeira/grãos/respingo de lama) e o que cairia fora do mundo é
      "fronteira". Conservação: escavado = depositado + partículas + fronteira (a cada evento) e Σ(dp−ex)·CELL² = −(partículas + fronteira) + arredondamento da persistência.
      Bekker/Janosi–Hanamoto completos ficam como opção: aqui só p=k·z^n e τ = (c + σ·tanφ)·(1 − e^(−j/K)) NÃO é usado (o slip entra por ksl); coeficientes são de ORDEM DE GRANDEZA
      (areia seca k≈1,5e6 Pa/m^n, n≈1,1, da faixa publicada por Wong), calibrados "de jogo", não em campo.
   3) RELAXAMENTO (ângulo de repouso) e DECAIMENTO: passes limitados por quadro sobre tiles "ativos"; a troca de material entre duas células é simétrica (volume conservado),
      o material sai primeiro do depósito e depois da camada original (limitada pela espessura solta `layer`). Ângulo de repouso por material e umidade (areia úmida tem coesão
      aparente: ~40°; seca ~34°; lama ~12° mas VISCOSA: relaxa em segundos e endurece secando). Decaimento NÃO é fade universal: vento (só areia seca solta), chuva (salpico, difusão),
      swash/ondas (só onde `swash01` > 0, ou seja, dentro do alcance do Shore) e viscosidade da lama são difusões CONSERVATIVAS por material; seco não some só com o tempo.
   4) AMOSTRA — Soil.sample/sampleWith → SurfaceSample {heightM, normal, materialId, moisture01, saturation01, waterDepthM, compaction01, frictionModelId, sinkageM,
      rollingResistance, version} (+ gripFactor/rollFactor/deltaM). rollingResistance é o coeficiente ADICIONAL de rolamento (F/F_n); o jogo usa rolling = rr/0,04 porque o solver
      soma `rolling·0,04·carga`. gripFactor e rollFactor valem 1 em solo intocado: o adaptador do jogo só MULTIPLICA o que já usava (sem força nova).
   5) DETALHE de sola/pneu: anel de segmentos de "trilha" (posição, rumo, largura, comprimento, tipo, amplitude) que o visual rasteriza numa janela de alta resolução ao redor da
      câmera; Soil.treads* (os segmentos colineares são fundidos).
   6) PERSISTÊNCIA — save()/load(): tiles esparsos com deltas quantizados (Int16 a 0,1 mm; umidade Int8; material Uint8), RLE de zeros, base64, versão; load rejeita versão/forma
      inválida sem tocar o estado. Determinismo por semente (mulberry32). Tiles longe do foco viram "frios" (os mesmos Int16 em memória) e voltam sob demanda.
   Simplificações honestas: grade 2D de altura (sem cavidades), o terreno-base não muda, a inclinação-base é ignorada no relaxamento (o delta relaxa contra o plano), o ângulo de
   repouso usa 8 vizinhos com passes limitados (não converge em um quadro: `settle()` converge em testes), a coesão da areia úmida é um ângulo aparente, o vento/chuva só difundem
   (nunca apagam volume), o asfalto (e piso rígido) só devolve máscaras de borracha/sujeira. */
'use strict';
var Soil=(()=>{
  const VERSION=1;
  const CELL=0.125,TILE=64,TILE_M=CELL*TILE,CA=CELL*CELL,N2=TILE*TILE,SW=TILE+2;
  const fin=(v,d)=>Number.isFinite(v)?v:d;
  const clamp=(v,a,b)=>v<a?a:v>b?b:v;
  const lerp=(a,b,t)=>a+(b-a)*t;
  const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
  /* ids 0..6 são os do G7 (saves antigos); 7 e 8 foram acrescentados depois (grama e terra solta fora de estrada) */
  const ID={asfalto:0,areiaSeca:1,areiaUmida:2,lama:3,neve:4,cascalho:5,terra:6,grama:7,terraSolta:8};
  const NAMES=['asfalto','areiaSeca','areiaUmida','lama','neve','cascalho','terra','grama','terraSolta'];
  const FRIC={rigido:0,granular:1,viscoso:2,neve:3,coesivo:4};
  /* parâmetros por material (SI). k Pa/m^n · n · cmMax m (compactação máxima) · tau s (tempo de compactação) · hard (endurecimento por compactação) · bd (fração do
     afundamento plástico que é DESLOCADA, o resto compacta) · ksl m por m de slip (escavação) · eps (fração do escavado que vira partícula com slip alto) · layer m (camada
     solta escavável) · rr coeficiente de rolamento adicional · mu aderência de pista · visc 1/s (relaxação viscosa; 0 = granular, avalanche imediata) · sub umidade do subsolo
     exposto · dry 1/s (secagem da umidade guardada) · treadK nitidez do desenho do pneu/sola. */
  const MAT=[
    {name:'asfalto',fric:0,rigid:true,rho:2400,tanPhi:9,coh:0,k:1e9,n:1,cmMax:0,tau:1,hard:0,bd:0,ksl:0,eps:0,layer:0,rr:0,mu:1,visc:0,sub:0,dry:1,treadK:0},
    {name:'areiaSeca',fric:1,rho:1600,tanPhi:.67,coh:0,k:1.5e6,n:1.1,cmMax:.05,tau:.02,hard:1.2,bd:.42,ksl:.012,eps:.28,layer:.30,rr:.0472,mu:.51,visc:0,sub:.42,dry:1/110,treadK:.62},
    {name:'areiaUmida',fric:1,rho:1900,tanPhi:.84,coh:1500,k:5.3e6,n:.79,cmMax:.028,tau:.02,hard:.6,bd:.22,ksl:.006,eps:.07,layer:.25,rr:.0252,mu:.66,visc:0,sub:.85,dry:1/420,treadK:1},
    {name:'lama',fric:2,rho:1750,tanPhi:.21,coh:3000,k:1.5e5,n:.6,cmMax:.03,tau:.03,hard:.35,bd:.6,ksl:.02,eps:.18,layer:.35,rr:.058,mu:.38,visc:.55,sub:1,dry:1/650,treadK:.55},
    {name:'neve',fric:3,rho:300,tanPhi:.84,coh:800,k:3.5e5,n:1.5,cmMax:.12,tau:.02,hard:2,bd:.08,ksl:.006,eps:.12,layer:.30,rr:.05,mu:.30,visc:0,sub:.2,dry:1/300,treadK:1},
    {name:'cascalho',fric:1,rho:1800,tanPhi:.78,coh:0,k:6e6,n:1,cmMax:.012,tau:.02,hard:.8,bd:.25,ksl:.004,eps:.05,layer:.12,rr:.035,mu:.60,visc:0,sub:.1,dry:1/200,treadK:.45},
    {name:'terra',fric:4,rho:1500,tanPhi:.70,coh:5000,k:1.5e7,n:1,cmMax:.008,tau:.03,hard:.8,bd:.3,ksl:.002,eps:.03,layer:.15,rr:.018,mu:.70,visc:0,sub:.5,dry:1/500,treadK:.5},
    /* grama: tapete de raízes (k alto, coesão alta): seca afunda ~1,5 cm no 1º pneu e satura; o que se vê é o capim achatado (compactação), não o sulco; a compactação do capim
       se recupera sozinha (GRASS_RECOVER) e o escorregamento (ksl) descobre a terra por baixo. Molhada amolece; encharcada vira lama (params). */
    {name:'grama',fric:4,rho:1300,tanPhi:.55,coh:6000,k:5e6,n:1,cmMax:.02,tau:.03,hard:1.4,bd:.12,ksl:.0015,eps:.02,layer:.10,rr:.02,mu:.66,visc:0,sub:.35,dry:1/500,treadK:.55},
    /* terra solta fora de estrada (campo, clareira): mais mole que a estrada de terra (afunda ~2,5 cm), levanta poeira seca e vira lama com chuva/saturação */
    {name:'terraSolta',fric:4,rho:1450,tanPhi:.62,coh:2500,k:2.5e6,n:1,cmMax:.035,tau:.025,hard:1,bd:.35,ksl:.006,eps:.10,layer:.25,rr:.03,mu:.60,visc:0,sub:.55,dry:1/400,treadK:.8}
  ];
  const NMAT=MAT.length;
  const GRASS_RECOVER=1/420;   // 1/s: o capim achatado (compactação da grama) se levanta com tempo de ~7 min; a escavação não volta
  const KEYS=['rho','tanPhi','coh','k','n','cmMax','tau','hard','bd','ksl','eps','layer','rr','mu','visc','sub','dry','treadK'];
  const PR={};for(const k of KEYS)PR[k]=0;PR.name='';PR.fric=1;PR.rigid=false;PR.id=1;
  function blendInto(a,b,t,o){for(const k of KEYS)o[k]=lerp(a[k],b[k],t);o.fric=t<.5?a.fric:b.fric;o.rigid=false;}
  /* Resolve (material base, umidade, saturação) nos parâmetros efetivos (objeto compartilhado PR) e no id discreto. A areia vai de seca a úmida com a umidade e, saturada,
     tende à lama; a terra comum vira lama encharcada (campo/estrada de terra); lama seca tende à terra. */
  function params(base,moist,sat){
    const m=clamp(fin(moist,0),0,1),s=clamp(fin(sat,0),0,1);
    let id=base;
    if(base===ID.areiaSeca||base===ID.areiaUmida){
      const w=smooth(.12,.55,m);blendInto(MAT[1],MAT[2],w,PR);id=w>.5?2:1;
      const mud=smooth(.85,1,s);if(mud>0){blendInto(PR,MAT[3],mud,PR);if(mud>.5)id=3;}
    }else if(base===ID.terra){
      const mud=smooth(.4,.85,Math.max(s,m*.82));blendInto(MAT[6],MAT[3],mud,PR);id=mud>.5?3:6;
    }else if(base===ID.lama){
      const t=smooth(.15,.8,Math.max(m,s));blendInto(MAT[6],MAT[3],t,PR);id=3;
    }else if(base===ID.grama){
      const wet=smooth(.15,.7,m),M=MAT[7];
      for(const k of KEYS)PR[k]=M[k];PR.fric=M.fric;PR.rigid=false;
      PR.k*=1-.45*wet;PR.mu*=1-.2*wet;PR.hard*=1-.3*wet;PR.rr*=1+.5*wet;   // capim molhado: tapete mais mole, mais escorregadio, rola pior
      const mud=smooth(.55,.95,Math.max(s,m*.7))*.9;if(mud>0){blendInto(PR,MAT[3],mud,PR);if(mud>.5)id=3;}
    }else if(base===ID.terraSolta){
      const mud=smooth(.35,.8,Math.max(s,m*.85));blendInto(MAT[8],MAT[3],mud,PR);id=mud>.5?3:8;
    }else if(base>0&&base<NMAT){const M=MAT[base];for(const k of KEYS)PR[k]=M[k];PR.fric=M.fric;PR.rigid=false;id=base;}
    else{const M=MAT[0];for(const k of KEYS)PR[k]=M[k];PR.fric=0;PR.rigid=true;id=0;}
    PR.id=id;PR.name=NAMES[id];if(id===0)PR.rigid=true;
    return PR;
  }
  /* tabela de repouso/viscosidade por (material da célula, nível de umidade guardada 0..15) para o relaxamento */
  const TP=new Float32Array(16*16),VS=new Float32Array(16*16),LAY=new Float32Array(16);
  for(let id=0;id<NMAT;id++){
    LAY[id]=MAT[id].layer;
    for(let l=0;l<16;l++){
      const m=l/15,p=params(id,m,id===3?m:0);
      TP[id*16+l]=p.tanPhi;VS[id*16+l]=p.visc*(id===3?(.2+.8*m):1);
    }
  }
  /* ---- grade ---- */
  const cfgDefault={maxHotTiles:420,maxTiles:6000,coldDistM:110,settleCellBudget:2600,settlePasses:2,envTilesPerFrame:1,treadCap:14000,activeIdleS:30,dirtyRadiusM:1e9,
    boundsX0:-1e9,boundsZ0:-1e9,boundsX1:1e9,boundsZ1:1e9};
  function create(opts){
    const o=opts||{};
    const cfg=Object.assign({},cfgDefault,o.config||{});
    let seed=(o.seed===undefined?1:o.seed)>>>0,rs=seed;
    const rnd=()=>{rs=(rs+0x6D2B79F5)|0;let t=Math.imul(rs^(rs>>>15),1|rs);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;};
    const tiles=new Map(),active=new Set(),list=[];
    let tileCache=null,listDirty=true,envCursor=0;
    let providers={};
    const led={dug:0,dep:0,part:0,bound:0,boundEv:0,quant:0,events:0,rigidEvents:0,rejected:0};
    const dirtyList=[];
    let focus={x:0,z:0},clock=0;
    const keyOf=(tx,tz)=>(tx+4096)*8192+(tz+4096);
    function newTile(tx,tz){
      return{tx,tz,ex:new Float64Array(N2),dp:new Float64Array(N2),cm:new Float32Array(N2),mo:new Float32Array(N2),mat:new Uint8Array(N2).fill(255),
        cold:null,quiet:0,last:clock,envT:0,settleT:0,inActive:false,bx0:999,bx1:-1,bz0:999,bz1:-1};
    }
    function thaw(t){
      const c=t.cold;if(!c)return;
      t.ex=new Float64Array(N2);t.dp=new Float64Array(N2);t.cm=new Float32Array(N2);t.mo=new Float32Array(N2);t.mat=c.mat;
      for(let i=0;i<N2;i++){t.ex[i]=c.ex[i]*1e-4;t.dp[i]=c.dp[i]*1e-4;t.cm[i]=c.cm[i]*1e-4;t.mo[i]=c.mo[i]/127;}
      t.cold=null;
      if(t.frozenAt!==undefined){const f=Math.exp(-GRASS_RECOVER*Math.min(1e5,Math.max(0,clock-t.frozenAt)));if(f<.99)for(let i=0;i<N2;i++)if(t.mat[i]===7)t.cm[i]*=f;t.frozenAt=undefined;}   // o capim de um tile frio também se levantou
    }
    function getTile(tx,tz,create){
      if(tileCache&&tileCache.tx===tx&&tileCache.tz===tz){if(tileCache.cold)thaw(tileCache);return tileCache;}
      const k=keyOf(tx,tz);let t=tiles.get(k);
      if(!t){
        if(!create)return null;
        if(tx<-4090||tx>4090||tz<-4090||tz>4090)return null;
        t=newTile(tx,tz);tiles.set(k,t);listDirty=true;
      }else if(t.cold)thaw(t);
      t.last=clock;tileCache=t;return t;
    }
    const peekTile=(tx,tz)=>{const t=tiles.get(keyOf(tx,tz));return t&&!t.cold?t:t?getTile(tx,tz,false):null;};
    /* retângulos sujos (índices de célula, inclusivos): funde com um vizinho a até 6 células; passando de 12, funde os dois últimos */
    function markDirty(ix0,iz0,ix1,iz1){
      if(cfg.dirtyRadiusM<1e8){   // contato longe do foco (carros em LOD): o visual recompõe a janela do Soil quando ela chegar lá; não funde retângulos distantes com os do foco
        const cx=(ix0+ix1+1)*.5*CELL-focus.x,cz=(iz0+iz1+1)*.5*CELL-focus.z;
        if(Math.abs(cx)>cfg.dirtyRadiusM||Math.abs(cz)>cfg.dirtyRadiusM)return;
      }
      for(let i=dirtyList.length-1;i>=0;i--){
        const r=dirtyList[i];
        if(ix0<=r.ix1+6&&ix1>=r.ix0-6&&iz0<=r.iz1+6&&iz1>=r.iz0-6){
          if(ix0<r.ix0)r.ix0=ix0;if(iz0<r.iz0)r.iz0=iz0;if(ix1>r.ix1)r.ix1=ix1;if(iz1>r.iz1)r.iz1=iz1;return;
        }
      }
      dirtyList.push({ix0,iz0,ix1,iz1});
      if(dirtyList.length>12){const b=dirtyList.pop(),a=dirtyList[dirtyList.length-1];a.ix0=Math.min(a.ix0,b.ix0);a.iz0=Math.min(a.iz0,b.iz0);a.ix1=Math.max(a.ix1,b.ix1);a.iz1=Math.max(a.iz1,b.iz1);}
    }
    function widen(t,i,j,r){const a=i+1-r,b=i+1+r,c=j+1-r,d=j+1+r;if(a<t.bx0)t.bx0=a<0?0:a;if(b>t.bx1)t.bx1=b>SW-1?SW-1:b;if(c<t.bz0)t.bz0=c<0?0:c;if(d>t.bz1)t.bz1=d>SW-1?SW-1:d;}
    function activate(t){t.quiet=0;t.last=clock;if(!t.inActive){t.inActive=true;active.add(t);}}
    const inBounds=(x,z)=>x>=cfg.boundsX0&&x<cfg.boundsX1&&z>=cfg.boundsZ0&&z<cfg.boundsZ1;
    const cellIn=(ix,iz)=>inBounds((ix+.5)*CELL,(iz+.5)*CELL);

    /* ---- operações de volume (todas conservativas) ---- */
    const layerOf=t=>LAY[7];
    function removeLoose(t,i,amt,layer){
      let a=amt;const fd=Math.min(t.dp[i],a);t.dp[i]-=fd;a-=fd;
      if(a>0){const room=Math.max(0,layer-t.ex[i]),fe=Math.min(room,a);t.ex[i]+=fe;a-=fe;}
      return amt-a;
    }
    function addLoose(t,i,amt){const fe=Math.min(t.ex[i],amt);t.ex[i]-=fe;t.dp[i]+=amt-fe;}
    /* deposita `vol` m³ em (x,z) com peso bilinear nas 4 células; devolve o volume efetivamente depositado (o resto = fronteira) */
    function depositAt(x,z,vol,matId,moist){
      if(!(vol>0))return 0;
      const gx=x/CELL-.5,gz=z/CELL-.5,i0=Math.floor(gx),j0=Math.floor(gz),fx=gx-i0,fz=gz-j0;
      let done=0;
      for(let q=0;q<4;q++){
        const ix=i0+(q&1),iz=j0+(q>>1),w=((q&1)?fx:1-fx)*((q>>1)?fz:1-fz);
        if(w<=1e-9)continue;
        const v=vol*w;
        if(!cellIn(ix,iz)){led.bound+=v;led.boundEv+=v;continue;}
        const t=getTile(ix>>6,iz>>6,true);if(!t){led.bound+=v;led.boundEv+=v;continue;}
        const i=(iz&63)*TILE+(ix&63);
        addLoose(t,i,v/CA);done+=v;widen(t,ix&63,iz&63,2);
        if(t.mat[i]===255){t.mat[i]=matId;if(t.mo[i]<moist)t.mo[i]=moist;}
        activate(t);
      }
      markDirty(i0-1,j0-1,i0+2,j0+2);
      return done;
    }

    /* equilíbrio pressão-afundamento: F = W·L(z)·k·z^n, L(z)=2√(2Rz−z²) (roda) ou placa de comprimento fixo (pé, R=Infinity) */
    function equilibrium(F,W,L0,R,k,n,zCap){
      if(!(F>0))return 0;
      const f=z=>{const L=isFinite(R)?2*Math.sqrt(Math.max(0,2*R*z-z*z)):L0;return W*Math.max(L,0)*k*Math.pow(z,n)-F;};
      if(f(zCap)<0)return zCap;
      let lo=0,hi=zCap;
      for(let it=0;it<16;it++){const mid=.5*(lo+hi);if(f(mid)>0)hi=mid;else lo=mid;}
      return .5*(lo+hi);
    }
    const contactState=new Map();
    const resScratch=()=>({deformed:false,materialId:0,pressurePa:0,sinkageM:0,dugM3:0,depositedM3:0,particlesM3:0,boundaryM3:0,compactedM3:0,slipSpeedMps:0,
      pushX:0,pushZ:0,tread:null,rubber01:0,dirt01:0,dust01:0,moisture01:0});
    /* ContactEvent: {entityId, contactId, type:'wheel'|'foot'|'lift', position:{x,y,z}, normal, normalForceN, contactAreaM2, relativeVelocityMps (escalar ou {x,z}),
       slipRatio, slipAngleRad, patchShape:{widthM,lengthM,wheelRadiusM}, dtSeconds, headingRad (extensão), env:{material,moisture,saturation} (extensão: o jogo já resolveu) } */
    function applyContact(ev,res){
      res=res||resScratch();
      res.deformed=false;res.tread=null;res.dugM3=res.depositedM3=res.particlesM3=res.boundaryM3=res.compactedM3=0;
      if(!ev||typeof ev!=='object'){led.rejected++;return res;}
      const key=(ev.entityId===undefined?'_':ev.entityId)+'#'+(ev.contactId===undefined?0:ev.contactId);
      if(ev.type==='lift'){contactState.delete(key);return res;}
      const pos=ev.position||{};
      const x=pos.x,z=pos.z;
      if(!Number.isFinite(x)||!Number.isFinite(z)||!inBounds(x,z)){led.rejected++;return res;}
      const dt=clamp(fin(ev.dtSeconds,0),0,.25);
      if(!(dt>0)){led.rejected++;return res;}
      const F=Math.max(0,fin(ev.normalForceN,0));
      const sh=ev.patchShape||{};
      const W=clamp(fin(sh.widthM,.2),.02,1.2),L0=clamp(fin(sh.lengthM,.15),.02,1.5),R=Number.isFinite(sh.wheelRadiusM)&&sh.wheelRadiusM>0?sh.wheelRadiusM:Infinity;
      const A=ev.contactAreaM2>0&&Number.isFinite(ev.contactAreaM2)?ev.contactAreaM2:W*L0;
      const Pa=F/Math.max(A,1e-6);
      res.pressurePa=Pa;
      const envv=ev.env||(providers.env?providers.env(x,z):null)||{material:ID.areiaSeca,moisture:0,saturation:0};
      const baseId=typeof envv.material==='string'?(ID[envv.material]===undefined?1:ID[envv.material]):fin(envv.material,1);
      if(baseId===0){   // rígido: sem deformação plástica; só máscaras separadas (borracha, sujeira)
        res.rubber01=clamp(Math.abs(fin(ev.slipRatio,0))*.8+Math.abs(Math.tan(clamp(fin(ev.slipAngleRad,0),-1.4,1.4)))*.5,0,1);
        res.dirt01=0;res.materialId=0;led.rigidEvents++;return res;
      }
      const moist=clamp(fin(envv.moisture,0),0,1),sat=clamp(fin(envv.saturation,0),0,1);
      const P=params(baseId,moist,sat),matId=P.id;
      res.materialId=matId;res.moisture01=moist;
      // movimento e rumo
      let vx=0,vz=0;const rv=ev.relativeVelocityMps;
      if(rv&&typeof rv==='object'){vx=fin(rv.x,0);vz=fin(rv.z,0);}
      const speed=rv&&typeof rv==='object'?Math.hypot(vx,vz):Math.abs(fin(rv,0));
      let hd=fin(ev.headingRad,NaN);
      if(!Number.isFinite(hd))hd=(vx||vz)?Math.atan2(vx,vz):0;
      const fx=Math.sin(hd),fz=Math.cos(hd),lx=Math.cos(hd),lz=-Math.sin(hd);
      const st=contactState.get(key);
      let s=0,x0=x,z0=z;
      if(st&&clock-st.t<.12){const d=Math.hypot(x-st.x,z-st.z);if(d<2.5){s=d;x0=st.x;z0=st.z;}}
      contactState.set(key,{x,z,t:clock,h:hd});
      // escorregamento (m/s)
      const sr=clamp(fin(ev.slipRatio,0),-1,1),sa=clamp(fin(ev.slipAngleRad,0),-1.45,1.45),vref=Math.max(speed,1);
      const pushLong=-sr*vref,pushLat=Math.tan(sa)*vref;
      const vs=Math.hypot(pushLong,pushLat);
      res.slipSpeedMps=vs;
      // afundamento de equilíbrio (cap pela camada solta)
      const zCap=Math.max(.004,P.layer*.85);
      const zEq=equilibrium(F,W,L0,R,P.k,P.n,zCap);
      const hl=(isFinite(R)?clamp(Math.sqrt(2*R*Math.max(zEq,.002)),.04,.45):L0*.5),hw=W*.5;
      const wt=s>0?hl*2/(hl*2+s):1;           // a exposição de cada célula por passo é L/(L+s): o total ao longo do trecho é L/v
      const rate=1-Math.exp(-dt*wt/Math.max(.005,P.tau));
      const digK=P.ksl*vs*dt*wt*clamp(Pa/60000,.3,1.6);
      // varredura do retângulo (L + s) em células, cobertura por 3x3 amostras
      const halfLen=hl+s*.5,cx=(x0+x)*.5,cz=(z0+z)*.5;
      const ext=Math.abs(fx)*halfLen+Math.abs(lx)*hw,ezz=Math.abs(fz)*halfLen+Math.abs(lz)*hw;
      const ci0=Math.floor((cx-ext)/CELL),ci1=Math.floor((cx+ext)/CELL),cj0=Math.floor((cz-ezz)/CELL),cj1=Math.floor((cz+ezz)/CELL);
      let removed=0,compacted=0,maxSink=0;
      const hardPow=-1/(P.n+.5);
      for(let iz=cj0;iz<=cj1;iz++)for(let ix=ci0;ix<=ci1;ix++){
        if(!cellIn(ix,iz))continue;
        let cov=0;
        for(let b=0;b<3;b++)for(let a=0;a<3;a++){
          const px=(ix+(a+.5)/3)*CELL-cx,pz=(iz+(b+.5)/3)*CELL-cz;
          if(Math.abs(px*fx+pz*fz)<=halfLen&&Math.abs(px*lx+pz*lz)<=hw)cov++;
        }
        if(!cov)continue;cov/=9;
        const t=getTile(ix>>6,iz>>6,true);if(!t)continue;
        const i=(iz&63)*TILE+(ix&63);
        if(t.mat[i]===255){t.mat[i]=matId;t.mo[i]=Math.max(t.mo[i],moist);}
        const cmx=P.cmMax;
        const zc=zEq*Math.pow(1+P.hard*(cmx>0?t.cm[i]/cmx:0),hardPow);
        const surf=t.dp[i]-t.ex[i]-t.cm[i];
        let dS=Math.max(0,surf+zc)*rate*cov;
        if(dS>0){
          let dc=Math.min((1-P.bd)*dS,Math.max(0,cmx-t.cm[i])),dd=dS-dc;
          t.cm[i]+=dc;compacted+=dc*CA;
          if(dd>0)removed+=removeLoose(t,i,dd,P.layer)*CA;
        }
        if(digK>0){
          const e=digK*cov*(1-clamp(t.ex[i]/Math.max(P.layer,1e-3),0,1));
          if(e>0)removed+=removeLoose(t,i,e,P.layer)*CA;
        }
        widen(t,ix&63,iz&63,2);
        const depth=t.ex[i]+t.cm[i]-t.dp[i];
        if(depth>maxSink)maxSink=depth;
        const subM=P.sub*smooth(.004,.04,t.ex[i]+t.cm[i]);
        if(subM>t.mo[i])t.mo[i]=subM;
        activate(t);
      }
      markDirty(ci0-1,cj0-1,ci1+1,cj1+1);
      led.dug+=removed;led.events++;
      // partículas e depósito do deslocado
      const eps=P.eps*smooth(1,6,vs)*(1-.6*smooth(.3,.9,moist));
      const part=removed*clamp(eps,0,.6);
      let dep=0,bnd0=led.bound;
      const disp=removed-part;
      if(disp>0){
        const npts=Math.max(1,Math.ceil(s/CELL)+1);
        const slipW=.4*smooth(.3,2.5,vs),sideW=1-slipW;
        const latBias=vs>.05?clamp(pushLat/vs,-1,1)*.6:0;
        const wl=sideW*.5*(1+latBias),wr=sideW*.5*(1-latBias);
        const dirx=vs>.05?(pushLong*fx+pushLat*lx)/vs:-fx,dirz=vs>.05?(pushLong*fz+pushLat*lz)/vs:-fz;
        const pile=Math.min(1.4,hl+CELL*1.5+.12*vs);
        const rough=1-clamp(P.coh/4000,0,.85);
        for(let q=0;q<npts;q++){
          const tt=npts>1?q/(npts-1):1,px=lerp(x0,x,tt),pz=lerp(z0,z,tt),v=disp/npts;
          const off=hw+CELL*(.85+.5*rough*(rnd()-.5)*2*.6);
          const off2=hw+CELL*(.85+.5*rough*(rnd()-.5)*2*.6);
          dep+=depositAt(px+lx*off,pz+lz*off,v*wl,matId,moist);
          dep+=depositAt(px-lx*off2,pz-lz*off2,v*wr,matId,moist);
          if(slipW>0)dep+=depositAt(px+dirx*pile,pz+dirz*pile,v*slipW,matId,moist);
        }
        res.pushX=dirx;res.pushZ=dirz;
      }
      led.dep+=dep;led.part+=part;
      res.dugM3=removed;res.depositedM3=dep;res.particlesM3=part;res.boundaryM3=led.bound-bnd0;res.compactedM3=compacted;res.sinkageM=Math.max(zEq,maxSink);
      res.dust01=clamp((part/Math.max(removed,1e-9))*smooth(.5,5,vs)*(1-moist*.8),0,1);
      res.deformed=true;
      // detalhe de sola/pneu
      const tk=P.treadK*smooth(.002,.018,Math.max(zEq,maxSink));
      if(tk>.02&&ev.type!=='nodetail'){
        const kind=ev.type==='foot'?1:0;
        res.tread=addTread(key,x0,z0,x,z,hd,hw,hl,kind,tk,s);
      }
      return res;
    }

    /* ---- trilhas (detalhe): anel de segmentos fundidos ---- */
    const TF=11;                                  // floats por segmento: x0,z0,x1,z1,hw,hl,heading,kind,amp,id,seq
    let treadBuf=new Float32Array(TF*512),treadN=0,treadHead=0,treadFull=false,treadSeq=0;const treadLast=new Map();
    const treadCapN=()=>Math.min(cfg.treadCap,treadBuf.length/TF);
    function addTread(key,x0,z0,x1,z1,h,hw,hl,kind,amp,s){
      const last=treadLast.get(key);
      if(last&&kind===0){
        let dh=Math.abs(h-last.h);dh=Math.min(dh,Math.abs(dh-6.283185307));
        const b=last.idx*TF;
        if(dh<.05&&treadBuf[b+10]===last.seqNo&&Math.hypot(x0-treadBuf[b+2],z0-treadBuf[b+3])<.01){
          treadBuf[b+2]=x1;treadBuf[b+3]=z1;treadBuf[b+8]=Math.max(treadBuf[b+8],amp);
          return{x0,z0,x1,z1,hw,hl,h,kind,amp,fresh:false};
        }
      }
      if(treadN>=treadBuf.length/TF&&treadBuf.length/TF<cfg.treadCap){const nb=new Float32Array(Math.min(cfg.treadCap,treadBuf.length/TF*2)*TF);nb.set(treadBuf);treadBuf=nb;}
      const cap=treadBuf.length/TF;
      let idx;
      if(treadN<cap){idx=treadN++;}else{idx=treadHead;treadHead=(treadHead+1)%cap;treadFull=true;}
      const b=idx*TF;
      treadBuf[b]=x0;treadBuf[b+1]=z0;treadBuf[b+2]=x1;treadBuf[b+3]=z1;treadBuf[b+4]=hw;treadBuf[b+5]=hl;treadBuf[b+6]=h;treadBuf[b+7]=kind;treadBuf[b+8]=amp;treadBuf[b+9]=0;
      const seqNo=++treadSeq;treadBuf[b+10]=seqNo;
      treadLast.set(key,{idx,h,seqNo});
      return{x0,z0,x1,z1,hw,hl,h,kind,amp,fresh:true};
    }
    function treadsInRect(xa,za,xb,zb,cb){
      const n=treadN;
      for(let i=0;i<n;i++){
        const b=i*TF,hl=treadBuf[b+5],hw=treadBuf[b+4],r=Math.max(hl,hw)+.05;
        const mnx=Math.min(treadBuf[b],treadBuf[b+2])-r,mxx=Math.max(treadBuf[b],treadBuf[b+2])+r,mnz=Math.min(treadBuf[b+1],treadBuf[b+3])-r,mxz=Math.max(treadBuf[b+1],treadBuf[b+3])+r;
        if(mxx<xa||mnx>xb||mxz<za||mnz>zb)continue;
        cb(treadBuf[b],treadBuf[b+1],treadBuf[b+2],treadBuf[b+3],hw,hl,treadBuf[b+6],treadBuf[b+7],treadBuf[b+8],treadBuf[b+10]);
      }
    }

    /* ---- relaxamento / difusão: passes sobre o tile + anel de 1 célula dos vizinhos (copiados para um scratch; escrita simétrica) ---- */
    const sEx=new Float64Array(SW*SW),sDp=new Float64Array(SW*SW),sCm=new Float32Array(SW*SW),sMo=new Float32Array(SW*SW),sMat=new Uint8Array(SW*SW),sLam=new Float32Array(SW*SW),sOrig=new Float64Array(SW*SW*2),sHas=new Uint8Array(SW*SW);
    const DIRS=[[1,0,1],[0,1,1],[1,1,Math.SQRT2],[-1,1,Math.SQRT2]];
    /* região do scratch (coordenadas = célula do tile + 1, 0..65): copia do tile e do anel dos vizinhos só o retângulo [x0..x1]x[z0..z1] */
    const nbr=new Array(9).fill(null);
    let rx0=0,rx1=-1,rz0=0,rz1=-1;
    function gather(t,x0,x1,z0,z1){
      rx0=Math.max(0,x0);rx1=Math.min(SW-1,x1);rz0=Math.max(0,z0);rz1=Math.min(SW-1,z1);
      for(let dj=-1;dj<=1;dj++)for(let di=-1;di<=1;di++)nbr[(dj+1)*3+di+1]=di===0&&dj===0?t:peekTile(t.tx+di,t.tz+dj);
      for(let sj=rz0;sj<=rz1;sj++){
        const tj=sj-1,dj=tj<0?-1:tj>TILE-1?1:0,cj=tj-dj*TILE;
        for(let si=rx0;si<=rx1;si++){
          const ti=si-1,di=ti<0?-1:ti>TILE-1?1:0,ci=ti-di*TILE,n=nbr[(dj+1)*3+di+1],idx=sj*SW+si;
          if(n){const k=cj*TILE+ci;sEx[idx]=n.ex[k];sDp[idx]=n.dp[k];sCm[idx]=n.cm[k];sMo[idx]=n.mo[k];sMat[idx]=n.mat[k];}
          else{sEx[idx]=0;sDp[idx]=0;sCm[idx]=0;sMo[idx]=0;sMat[idx]=255;}
          sOrig[idx*2]=sEx[idx];sOrig[idx*2+1]=sDp[idx];
        }
      }
    }
    function scatter(t){
      let changed=0;
      for(let sj=rz0;sj<=rz1;sj++){
        const tj=sj-1,dj=tj<0?-1:tj>TILE-1?1:0,cj=tj-dj*TILE;
        for(let si=rx0;si<=rx1;si++){
          const idx=sj*SW+si;
          if(sEx[idx]===sOrig[idx*2]&&sDp[idx]===sOrig[idx*2+1])continue;
          const ti=si-1,di=ti<0?-1:ti>TILE-1?1:0,ci=ti-di*TILE,q=(dj+1)*3+di+1;
          let n=nbr[q];
          if(!n){n=getTile(t.tx+di,t.tz+dj,true);if(!n)continue;nbr[q]=n;}
          const k=cj*TILE+ci;
          n.ex[k]=sEx[idx];n.dp[k]=sDp[idx];changed++;
          if(n.mat[k]===255)n.mat[k]=sMat[idx]===255?matFallback(idx):sMat[idx];
          if(n!==t){widen(n,ci,cj,2);if(!n.inActive)activate(n);}
        }
      }
      return changed;
    }
    function matFallback(si){for(const d of [1,-1,SW,-SW,SW+1,SW-1,-SW+1,-SW-1]){const m=sMat[si+d];if(m!==undefined&&m!==255)return m;}return 6;}
    /* mover x m de A para B (de A: depósito primeiro, depois camada solta; em B: preenche sulco primeiro) */
    function move(a,b,x,layerA){
      let r=x;const fd=Math.min(sDp[a],r);sDp[a]-=fd;r-=fd;
      if(r>0){const room=Math.max(0,layerA-sEx[a]),fe=Math.min(room,r);sEx[a]+=fe;r-=fe;}
      const got=x-r;if(got<=0)return 0;
      const fb=Math.min(sEx[b],got);sEx[b]-=fb;sDp[b]+=got-fb;
      return got;
    }
    /* passes de relaxamento (ângulo de repouso por material/umidade, viscosidade por tempo) só dentro do retângulo sujo do tile; dtv = tempo desde o último relaxamento */
    function settleTile(t,passes,dtv){
      if(t.bx1<t.bx0){t.bx0=0;t.bx1=SW-1;t.bz0=0;t.bz1=SW-1;}
      const M=passes+2;
      gather(t,t.bx0-M,t.bx1+M,t.bz0-M,t.bz1+M);
      let moved=0;
      const dtc=Math.min(dtv,5);
      let x0=Math.max(0,t.bx0-1),x1=Math.min(SW-1,t.bx1+1),z0=Math.max(0,t.bz0-1),z1=Math.min(SW-1,t.bz1+1);
      for(let p=0;p<passes;p++){
        let m=0;
        const jl=Math.max(rz0,z0),jh=Math.min(rz1,z1),il=Math.max(rx0,x0),ih=Math.min(rx1,x1);
        for(let j=jl;j<=jh;j++)for(let i=il;i<=ih;i++){
          const a=j*SW+i;
          for(let d=0;d<4;d++){
            const di=DIRS[d][0],dj=DIRS[d][1],ii=i+di,jj=j+dj;
            if(ii<rx0||ii>rx1||jj<rz0||jj>rz1)continue;
            const dist=DIRS[d][2]*CELL,b=jj*SW+ii;
            const sa=sDp[a]-sEx[a]-sCm[a],sb=sDp[b]-sEx[b]-sCm[b],diff=sa-sb;
            const ad=diff<0?-diff:diff;
            if(ad<1e-7)continue;
            const hi=diff>0?a:b,lo=diff>0?b:a;
            const mh=sMat[hi]===255?6:sMat[hi],lvl=clamp(Math.round(sMo[hi]*15),0,15);
            const exc=ad-TP[mh*16+lvl]*dist;
            if(exc<=1e-6)continue;
            const v=VS[mh*16+lvl],rate=v>0?1-Math.exp(-v*dtc):1,x=.5*exc*rate;
            if(x>1e-9)m+=move(hi,lo,Math.min(x,ad*.5),LAY[mh]||.15);
          }
        }
        moved+=m;
        if(m*CA<1e-9)break;
        x0=Math.max(0,x0-1);z0=Math.max(0,z0-1);x1=Math.min(SW-1,x1+1);z1=Math.min(SW-1,z1+1);
      }
      const changed=scatter(t);
      if(changed)markDirty(t.tx*TILE+x0-2,t.tz*TILE+z0-2,t.tx*TILE+x1,t.tz*TILE+z1);
      if(moved*CA<1e-9){t.bx0=999;t.bx1=-1;t.bz0=999;t.bz1=-1;}
      else{t.bx0=Math.max(0,x0);t.bx1=Math.min(SW-1,x1);t.bz0=Math.max(0,z0);t.bz1=Math.min(SW-1,z1);}
      return moved*CA;
    }
    /* decaimento por ambiente em UM tile: vento (areia seca), chuva (salpico), swash (alcance do Shore), secagem da umidade guardada; λ = D·dt/Δx² */
    function envDecay(t,dt,env){
      let any=false;const wind=fin(env.windMps,0),rain=clamp(fin(env.rain01,0),0,1),swashFn=providers.swash;
      // swash em retícula 3x3 (4 m)
      let sw=null;
      if(swashFn){sw=[];let mx=0;for(let j=0;j<3;j++)for(let i=0;i<3;i++){const v=clamp(fin(swashFn(t.tx*TILE_M+i*TILE_M*.5,t.tz*TILE_M+j*TILE_M*.5),0),0,1);sw.push(v);if(v>mx)mx=v;}if(mx<=0.01)sw=null;}
      let lamMax=0,grass=false;
      sLam.fill(0);
      const wk=Math.max(0,wind-5),dw=4e-7*Math.pow(wk,1.5),gDec=Math.exp(-GRASS_RECOVER*dt);   // gDec: o mesmo fator para todas as células de capim do tile (antes um Math.exp por célula)
      for(let j=0;j<TILE;j++){
        const fj=j/(TILE-1)*2,j0=Math.min(1,Math.floor(fj)),tj=fj-j0;
        for(let i=0;i<TILE;i++){
          const k=j*TILE+i;
          if(t.ex[k]===0&&t.dp[k]===0&&t.cm[k]===0)continue;
          const mat=t.mat[k]===255||t.mat[k]>=NMAT?6:t.mat[k],M=MAT[mat],mo=t.mo[k];
          let D=0;
          if(mat===7&&t.cm[k]>0){t.cm[k]*=gDec;grass=true;}   // o capim achatado se levanta (a escavação e o depósito ficam)
          if(mat===1||mat===2){D+=dw*(1-smooth(.1,.5,mo))*(mat===1?1:.2);D+=1.2e-5*rain*(1-clamp(M.coh/2500,0,.8));}
          else if(mat===3){D+=1e-4*rain+4e-6*mo;}
          else if(mat===4){D+=3e-6*rain+dw*.3;}
          else if(mat===5){D+=5e-6*rain;}
          else D+=6e-6*rain;
          if(sw){
            const fi=i/(TILE-1)*2,i0=Math.min(1,Math.floor(fi)),ti=fi-i0;
            const v=lerp(lerp(sw[j0*3+i0],sw[j0*3+i0+1],ti),lerp(sw[(j0+1)*3+i0],sw[(j0+1)*3+i0+1],ti),tj);
            if(v>0){D+=2.4e-3*v;t.mo[k]=Math.max(mo,v);t.cm[k]*=Math.exp(-.004*v*dt);}
          }
          const lam=Math.min(.22,D*dt/CA);
          sLam[(j+1)*SW+i+1]=lam;if(lam>lamMax)lamMax=lam;
          // secagem da umidade guardada (a superfície molhada vem do provedor; aqui só o que o sulco guardou)
          if(rain>0.05)t.mo[k]=Math.max(t.mo[k],rain*.55);
          else t.mo[k]=Math.max(0,t.mo[k]-M.dry*dt*(1+.5*clamp(wind/10,0,1)));
          any=true;
        }
      }
      if(grass){t.recT=(t.recT||0)+dt;if(t.recT>=6){t.recT=0;markDirty(t.tx*TILE-1,t.tz*TILE-1,t.tx*TILE+TILE,t.tz*TILE+TILE);}}   // o visual só recompõe o tile a cada ~6 s
      if(!any)return 0;
      if(lamMax>0)return settleLam(t,Math.min(3,Math.max(1,Math.ceil(lamMax/.12))),dt);
      return 0;
    }
    function settleLam(t,passes,dt){
      let moved=0;gather(t,0,SW-1,0,SW-1);
      for(let p=0;p<passes;p++){
        let m=0;
        for(let j=0;j<SW;j++)for(let i=0;i<SW;i++){
          const a=j*SW+i;
          for(let d=0;d<4;d++){
            const di=DIRS[d][0],dj=DIRS[d][1],ii=i+di,jj=j+dj;
            if(ii<0||ii>=SW||jj<0||jj>=SW)continue;
            const b=jj*SW+ii;
            const lam=.5*(sLam[a]+sLam[b])*(d>1?.5:1);
            if(!(lam>0))continue;
            const sa=sDp[a]-sEx[a]-sCm[a],sb=sDp[b]-sEx[b]-sCm[b],diff=sa-sb;
            const x=lam*(diff<0?-diff:diff)*.5;
            if(x<1e-9)continue;
            const hi=diff>0?a:b,lo=diff>0?b:a,mh=sMat[hi]===255?6:sMat[hi];
            m+=move(hi,lo,x,LAY[mh]||.15);
          }
        }
        moved+=m;if(m*CA<1e-10)break;
      }
      const changed=scatter(t);
      if(changed){markDirty(t.tx*TILE-1,t.tz*TILE-1,t.tx*TILE+TILE,t.tz*TILE+TILE);}
      return moved*CA;
    }
    function rebuildList(){list.length=0;for(const t of tiles.values())list.push(t);listDirty=false;}
    /* quadro: relaxa os tiles ativos (orçamento fixo) e aplica o ambiente em rodízio. env = {windMps, rain01} */
    function update(dt,env){
      dt=clamp(fin(dt,0),0,.25);clock+=dt;
      env=env||{};
      let budget=cfg.settleCellBudget,first=true;
      for(const t of active){
        t.settleT+=dt;
        const cost=(t.bx1<t.bx0?SW*SW:Math.min(SW,t.bx1-t.bx0+3)*Math.min(SW,t.bz1-t.bz0+3))*cfg.settlePasses;
        if(!first&&cost>budget)continue;
        first=false;budget-=cost;
        if(t.cold){active.delete(t);t.inActive=false;continue;}
        const mv=settleTile(t,cfg.settlePasses,t.settleT);t.settleT=0;
        if(mv<1e-8){t.quiet++;if(t.quiet>=3||(clock-t.last)>cfg.activeIdleS){active.delete(t);t.inActive=false;}}else t.quiet=0;
      }
      if(((clock*.5)|0)!==(((clock-dt)*.5)|0))for(const [k,v] of contactState)if(clock-v.t>2)contactState.delete(k);
      if(listDirty)rebuildList();
      let n=Math.min(cfg.envTilesPerFrame,list.length);
      for(let q=0;q<n;q++){
        envCursor=(envCursor+1)%list.length;const t=list[envCursor];
        t.envT+=dt*Math.ceil(list.length/Math.max(1,n));
        if(t.cold||t.envT<1)continue;
        const e=t.envT;t.envT=0;
        envDecay(t,Math.min(e,20),env);
      }
      if(((clock*4)|0)!==(((clock-dt)*4)|0))freezeFar();
    }
    /* tiles longe do foco viram frios (Int16 em memória); acima do teto de tiles, o mais antigo e frio sai (fronteira líquida) */
    function pack(t){
      const c={ex:new Int16Array(N2),dp:new Int16Array(N2),cm:new Int16Array(N2),mo:new Int8Array(N2),mat:t.mat};
      let sf=0,sq=0;
      for(let i=0;i<N2;i++){
        c.ex[i]=clamp(Math.round(t.ex[i]*1e4),-32767,32767);c.dp[i]=clamp(Math.round(t.dp[i]*1e4),-32767,32767);c.cm[i]=clamp(Math.round(t.cm[i]*1e4),-32767,32767);c.mo[i]=Math.round(clamp(t.mo[i],0,1)*127);
        sf+=t.dp[i]-t.ex[i];sq+=(c.dp[i]-c.ex[i])*1e-4;
      }
      return{c,dq:(sq-sf)*CA};
    }
    function freezeFar(){
      let hot=0;for(const t of tiles.values())if(!t.cold)hot++;
      for(const t of tiles.values()){
        if(t.cold||t.inActive)continue;
        const cx=(t.tx+.5)*TILE_M-focus.x,cz=(t.tz+.5)*TILE_M-focus.z;
        if(Math.hypot(cx,cz)<cfg.coldDistM&&hot<=cfg.maxHotTiles)continue;
        const r=pack(t);led.quant+=r.dq;t.cold=r.c;t.frozenAt=clock;t.ex=t.dp=t.cm=t.mo=null;
        if(tileCache===t)tileCache=null;
        hot--;
      }
      if(tiles.size>cfg.maxTiles){
        let oldest=null;for(const t of tiles.values())if(t.cold&&(!oldest||t.last<oldest.last))oldest=t;
        if(oldest){let v=0;const c=oldest.cold;for(let i=0;i<N2;i++)v+=(c.dp[i]-c.ex[i])*1e-4;led.bound+=v*CA;tiles.delete(keyOf(oldest.tx,oldest.tz));listDirty=true;}
      }
    }
    function setFocus(x,z){focus.x=fin(x,0);focus.z=fin(z,0);}
    /* convergência para testes: relaxa tudo até quedar (limite de passes) */
    function settle(maxPasses){
      let total=0;
      for(let p=0;p<(maxPasses||200);p++){
        let m=0;
        for(const t of [...tiles.values()]){if(t.cold)continue;m+=settleTile(t,1,1,false);}
        total+=m;if(m<1e-9)break;
      }
      return total;
    }

    /* ---- amostragem ---- */
    let sc0=null;
    function cellRead(ix,iz,o){
      const t=getTile(ix>>6,iz>>6,false);
      if(!t){o.ex=0;o.dp=0;o.cm=0;o.mo=0;return;}
      const i=(iz&63)*TILE+(ix&63);o.ex=t.ex[i];o.dp=t.dp[i];o.cm=t.cm[i];o.mo=t.mo[i];
    }
    const c4=[{ex:0,dp:0,cm:0,mo:0},{ex:0,dp:0,cm:0,mo:0},{ex:0,dp:0,cm:0,mo:0},{ex:0,dp:0,cm:0,mo:0}];
    /* delta de altura (m) em (x,z): bilinear nos centros de célula (rápido: sem provedores) */
    function heightDelta(x,z){
      if(!tiles.size||!Number.isFinite(x)||!Number.isFinite(z))return 0;
      const gx=x/CELL-.5,gz=z/CELL-.5,i0=Math.floor(gx),j0=Math.floor(gz),fx=gx-i0,fz=gz-j0;
      let v=0;
      for(let q=0;q<4;q++){
        const ix=i0+(q&1),iz=j0+(q>>1),t=getTile(ix>>6,iz>>6,false);if(!t)continue;
        const i=(iz&63)*TILE+(ix&63),w=((q&1)?fx:1-fx)*((q>>1)?fz:1-fz);
        v+=w*(t.dp[i]-t.ex[i]-t.cm[i]);
      }
      return v;
    }
    const tmpS=()=>({valid:false,heightM:0,deltaM:0,normal:[0,1,0],materialId:0,moisture01:0,saturation01:0,waterDepthM:0,compaction01:0,frictionModelId:0,sinkageM:0,rollingResistance:0,gripFactor:1,rollFactor:1,version:VERSION});
    /* amostra com ambiente explícito (o jogo já decidiu o material/umidade). out opcional (reutilizado). */
    function sampleWith(x,z,baseId,moist,sat,out,baseHeight,waterDepth,wantNormal){
      const o=out||tmpS();
      if(!o.normal)o.normal=[0,1,0];
      o.version=VERSION;
      if(!Number.isFinite(x)||!Number.isFinite(z)){o.valid=false;o.heightM=0;o.deltaM=0;o.sinkageM=0;o.rollingResistance=0;o.gripFactor=o.rollFactor=1;o.normal[0]=0;o.normal[1]=1;o.normal[2]=0;return o;}
      let delta=0,sink=0,cm=0,mo=0;
      if(tiles.size){
        const gx=x/CELL-.5,gz=z/CELL-.5,i0=Math.floor(gx),j0=Math.floor(gz),fx=gx-i0,fz=gz-j0;
        for(let q=0;q<4;q++){
          const ix=i0+(q&1),iz=j0+(q>>1),t=getTile(ix>>6,iz>>6,false);if(!t)continue;
          const i=(iz&63)*TILE+(ix&63),w=((q&1)?fx:1-fx)*((q>>1)?fz:1-fz);
          delta+=w*(t.dp[i]-t.ex[i]-t.cm[i]);sink+=w*Math.max(0,t.ex[i]+t.cm[i]-t.dp[i]);cm+=w*t.cm[i];mo+=w*t.mo[i];
        }
      }
      baseId=baseId===undefined?1:baseId;
      const m=Math.max(clamp(fin(moist,0),0,1),mo),s=clamp(fin(sat,0),0,1);
      const P=params(baseId,m,s);
      o.valid=true;o.deltaM=delta;o.heightM=fin(baseHeight,0)+delta;o.sinkageM=sink;o.materialId=P.id;o.frictionModelId=P.fric;
      o.moisture01=m;o.saturation01=s;o.waterDepthM=fin(waterDepth,0);
      o.compaction01=P.cmMax>0?clamp(cm/P.cmMax,0,1):0;
      // resistência de rolamento adicional (F/Fn) e fatores de aderência/rolamento (1 em solo intocado)
      const R=.33;
      if(P.rigid){o.rollingResistance=0;o.gripFactor=1;o.rollFactor=1;}
      else{
        const c01=o.compaction01,rr=P.rr*(1-.35*c01)+.09*Math.sqrt(Math.max(0,sink)/R)*(1-.5*smooth(.3,.9,m));
        o.rollingResistance=Math.min(.16,rr);
        o.rollFactor=P.rr>0?clamp(rr/P.rr,.55,3):1;
        const loose=P.fric===2?1:1-smooth(.2,.8,P.coh/3000);
        o.gripFactor=clamp((1+(P.fric===2?0:.14*c01*(.4+m)))*(1-.32*smooth(.015,.08,sink)*(.45+.55*loose)),.55,1.25);
      }
      if(wantNormal&&tiles.size){
        const e=CELL*.75,hx=(heightDelta(x+e,z)-heightDelta(x-e,z))/(2*e),hz=(heightDelta(x,z+e)-heightDelta(x,z-e))/(2*e),il=1/Math.hypot(hx,1,hz);
        o.normal[0]=-hx*il;o.normal[1]=il;o.normal[2]=-hz*il;
      }else{o.normal[0]=0;o.normal[1]=1;o.normal[2]=0;}
      return o;
    }
    function sample(x,z,out){
      const env=providers.env?providers.env(x,z):null;
      const bid=env&&env.material!==undefined?(typeof env.material==='string'?ID[env.material]:env.material):1;
      return sampleWith(x,z,bid,env?env.moisture:0,env?env.saturation:0,out,providers.baseHeight?providers.baseHeight(x,z):0,env?env.waterDepth:0,true);
    }
    /* copia uma região (índices de célula globais) para Float32: [dp,ex,cm,mo] por canal, para o visual */
    function copyRegion(ix0,iz0,nx,nz,outEx,outDp,outCm,outMo){
      outEx.fill(0,0,nx*nz);outDp.fill(0,0,nx*nz);if(outCm)outCm.fill(0,0,nx*nz);if(outMo)outMo.fill(0,0,nx*nz);
      let found=0;
      const tx0=ix0>>6,tx1=(ix0+nx-1)>>6,tz0=iz0>>6,tz1=(iz0+nz-1)>>6;
      for(let tz=tz0;tz<=tz1;tz++)for(let tx=tx0;tx<=tx1;tx++){
        const t=tiles.get(keyOf(tx,tz));if(!t)continue;if(t.cold)thaw(t);found++;
        const a0=Math.max(ix0,tx*TILE),a1=Math.min(ix0+nx-1,tx*TILE+TILE-1),b0=Math.max(iz0,tz*TILE),b1=Math.min(iz0+nz-1,tz*TILE+TILE-1);
        for(let iz=b0;iz<=b1;iz++)for(let ix=a0;ix<=a1;ix++){
          const k=(iz-tz*TILE)*TILE+(ix-tx*TILE),o=(iz-iz0)*nx+(ix-ix0);
          outEx[o]=t.ex[k];outDp[o]=t.dp[k];if(outCm)outCm[o]=t.cm[k];if(outMo)outMo[o]=t.mo[k];
        }
      }
      return found;
    }
    function takeDirty(){const r=dirtyList.slice();dirtyList.length=0;return r;}
    /* algum tile com dados dentro do retângulo (metros)? */
    function hasDataIn(x0,z0,x1,z1){
      if(!tiles.size)return false;
      for(let tz=Math.floor(z0/TILE_M);tz<=Math.floor(z1/TILE_M);tz++)for(let tx=Math.floor(x0/TILE_M);tx<=Math.floor(x1/TILE_M);tx++)if(tiles.has(keyOf(tx,tz)))return true;
      return false;
    }

    /* ---- estatísticas ---- */
    function volumeStats(){
      let stored=0,comp=0,hot=0,cold=0,cells=0,bytes=0;
      for(const t of tiles.values()){
        if(t.cold){cold++;const c=t.cold;for(let i=0;i<N2;i++){stored+=(c.dp[i]-c.ex[i])*1e-4;comp+=c.cm[i]*1e-4;}bytes+=N2*7;}
        else{hot++;for(let i=0;i<N2;i++){stored+=t.dp[i]-t.ex[i];comp+=t.cm[i];if(t.ex[i]||t.dp[i]||t.cm[i])cells++;}bytes+=N2*(8+8+4+4+1);}
      }
      stored*=CA;comp*=CA;
      const flow=Math.abs(led.dug-led.dep-led.part-led.boundEv),grid=Math.abs(stored+led.part+led.bound-led.quant);
      return{dugM3:led.dug,depositedM3:led.dep,particlesM3:led.part,boundaryM3:led.bound,quantM3:led.quant,storedNetM3:stored,compactedM3:comp,
        residualFlowM3:flow,residualGridM3:grid,residualM3:Math.max(flow,grid),events:led.events,rigidEvents:led.rigidEvents,rejected:led.rejected,
        hotTiles:hot,coldTiles:cold,touchedCells:cells,bytes,treads:treadN};
    }
    /* inclinação máxima acima do repouso: max sobre pares vizinhos (|Δ|/dist − tanφ) das células com material */
    function slopeExcess(){
      let worst=-1e9,maxSlope=0;
      for(const t of tiles.values()){
        if(t.cold)continue;
        for(let j=0;j<TILE;j++)for(let i=0;i<TILE;i++){
          const k=j*TILE+i;
          for(let d=0;d<4;d++){
            const di=DIRS[d][0],dj=DIRS[d][1],ix=t.tx*TILE+i+di,iz=t.tz*TILE+j+dj,t2=peekTile(ix>>6,iz>>6);
            const k2=(iz&63)*TILE+(ix&63),sb=t2?t2.dp[k2]-t2.ex[k2]-t2.cm[k2]:0;
            const sa=t.dp[k]-t.ex[k]-t.cm[k],diff=sa-sb,ad=Math.abs(diff),dist=DIRS[d][2]*CELL;
            const hiT=diff>0?t:t2,hiK=diff>0?k:k2;
            const mh=hiT&&hiT.mat[hiK]!==255?hiT.mat[hiK]:6,lvl=hiT?clamp(Math.round(hiT.mo[hiK]*15),0,15):0;
            const ex=ad/dist-TP[mh*16+lvl];if(ex>worst)worst=ex;if(ad/dist>maxSlope)maxSlope=ad/dist;
          }
        }
      }
      return{excess:worst,maxSlope};
    }

    /* ---- persistência ---- */
    const B64='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    function b64e(u8){let s='';for(let i=0;i<u8.length;i+=3){const a=u8[i],b=i+1<u8.length?u8[i+1]:0,c=i+2<u8.length?u8[i+2]:0,n=(a<<16)|(b<<8)|c;s+=B64[(n>>18)&63]+B64[(n>>12)&63]+(i+1<u8.length?B64[(n>>6)&63]:'=')+(i+2<u8.length?B64[n&63]:'=');}return s;}
    const B64R=(()=>{const m=new Int16Array(128).fill(-1);for(let i=0;i<64;i++)m[B64.charCodeAt(i)]=i;return m;})();
    function b64d(s){
      if(typeof s!=='string'||s.length%4!==0)return null;
      const pad=s.endsWith('==')?2:s.endsWith('=')?1:0,out=new Uint8Array(s.length/4*3-pad);let o=0;
      for(let i=0;i<s.length;i+=4){
        const v=[0,0,0,0];
        for(let q=0;q<4;q++){const ch=s.charCodeAt(i+q);if(s[i+q]==='='){v[q]=0;continue;}const r=ch<128?B64R[ch]:-1;if(r<0)return null;v[q]=r;}
        const n=(v[0]<<18)|(v[1]<<12)|(v[2]<<6)|v[3];
        if(o<out.length)out[o++]=(n>>16)&255;if(o<out.length)out[o++]=(n>>8)&255;if(o<out.length)out[o++]=n&255;
      }
      return out;
    }
    /* RLE de zeros sobre Int16: [0,run] zeros, [1,n,valores...] literais (tudo em Int16) */
    function rle(a){
      const out=[];let i=0;
      while(i<a.length){
        if(a[i]===0){let j=i;while(j<a.length&&a[j]===0&&j-i<32000)j++;out.push(0,j-i);i=j;}
        else{let j=i;while(j<a.length&&a[j]!==0&&j-i<32000)j++;out.push(1,j-i);for(let q=i;q<j;q++)out.push(a[q]);i=j;}
      }
      return new Int16Array(out);
    }
    function unrle(r,n){
      const a=new Int16Array(n);let i=0,o=0;
      while(i<r.length){
        const tag=r[i++],cnt=r[i++];
        if(!(cnt>=0)||o+cnt>n)return null;
        if(tag===0)o+=cnt;else{if(i+cnt>r.length)return null;for(let q=0;q<cnt;q++)a[o++]=r[i++];}
      }
      return o===n?a:null;
    }
    const i16b=a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength);
    function pack16(a){return b64e(i16b(rle(a)));}
    function unpack16(s,n){const u=b64d(s);if(!u||u.length%2)return null;const a=new Int16Array(u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength));return unrle(a,n);}
    /* opts (todas opcionais; sem opts = save completo de antes): focus {x,z} + maxTiles = só os N tiles com dados mais PERTO do foco (limita o custo do save do jogo);
       maxTreads = só as N trilhas mais recentes; pack(Int16Array, 'ex'|'dp'|'cm'|'mo'|'mat') = codificador próprio dos arrays do tile (o save do jogo usa um mais compacto; load(data,{unpack}) é o par). */
    function save(opts){
      opts=opts||{};
      const out=[];let dq=0;const enc=typeof opts.pack==='function'?opts.pack:pack16;
      const lim=opts.focus&&Number.isFinite(opts.focus.x)&&Number.isFinite(opts.focus.z)&&opts.maxTiles>0?opts.maxTiles|0:0;
      const ordered=[...tiles.values()];
      if(lim){const fx=opts.focus.x,fz=opts.focus.z,d2=t=>{const dx=(t.tx+.5)*TILE_M-fx,dz=(t.tz+.5)*TILE_M-fz;return dx*dx+dz*dz;};ordered.sort((a,b)=>d2(a)-d2(b)||a.tz-b.tz||a.tx-b.tx);}
      else ordered.sort((a,b)=>a.tz-b.tz||a.tx-b.tx);
      for(const t of ordered){
        if(lim&&out.length>=lim)break;
        let q;
        if(t.cold)q=t.cold;else{const r=pack(t);q=r.c;dq+=r.dq;}
        let any=false;for(let i=0;i<N2;i++)if(q.ex[i]||q.dp[i]||q.cm[i]){any=true;break;}
        if(!any)continue;
        const mo16=new Int16Array(N2);for(let i=0;i<N2;i++)mo16[i]=q.mo[i];
        const mat16=new Int16Array(N2);for(let i=0;i<N2;i++)mat16[i]=q.mat[i];
        out.push({tx:t.tx,tz:t.tz,ex:enc(q.ex,'ex'),dp:enc(q.dp,'dp'),cm:enc(q.cm,'cm'),mo:enc(mo16,'mo'),mat:enc(mat16,'mat')});
      }
      if(lim)out.sort((a,b)=>a.tz-b.tz||a.tx-b.tx);
      const cap=treadBuf.length/TF,order=[],n=opts.maxTreads>=0&&opts.maxTreads<treadN?opts.maxTreads|0:treadN;
      for(let i=treadN-n;i<treadN;i++)order.push((treadFull?(treadHead+i)%cap:i));
      const sg=new Int32Array(n*8);
      for(let i=0;i<n;i++){const b=order[i]*TF;sg[i*8]=Math.round(treadBuf[b]*1000);sg[i*8+1]=Math.round(treadBuf[b+1]*1000);sg[i*8+2]=Math.round(treadBuf[b+2]*1000);sg[i*8+3]=Math.round(treadBuf[b+3]*1000);
        sg[i*8+4]=Math.round(treadBuf[b+4]*1000);sg[i*8+5]=Math.round(treadBuf[b+5]*1000);sg[i*8+6]=Math.round(treadBuf[b+6]*10000);sg[i*8+7]=(Math.round(clamp(treadBuf[b+8],0,1)*255)<<8)|(treadBuf[b+7]&255);}
      return{format:'neon-soil',version:VERSION,seed,cell:CELL,tile:TILE,stats:{dug:led.dug,dep:led.dep,part:led.part,bound:led.bound,boundEv:led.boundEv,quant:Math.round((led.quant+dq)*1e12)/1e12,events:led.events},tiles:out,treads:b64e(new Uint8Array(sg.buffer)),treadN:n};
    }
    function load(data,opts){
      lastError='';const dec=opts&&typeof opts.unpack==='function'?opts.unpack:unpack16;
      try{
        if(!data||typeof data!=='object'){lastError='dados inválidos';return false;}
        if(data.format!=='neon-soil'){lastError='formato inválido';return false;}
        if(data.version!==VERSION){lastError='versão inválida: '+data.version;return false;}
        if(data.cell!==CELL||data.tile!==TILE){lastError='grade incompatível';return false;}
        if(!Array.isArray(data.tiles)){lastError='tiles ausentes';return false;}
        const nt=[];
        for(const e of data.tiles){
          if(!e||!Number.isInteger(e.tx)||!Number.isInteger(e.tz)||Math.abs(e.tx)>4090||Math.abs(e.tz)>4090){lastError='tile inválido';return false;}
          const ex=dec(e.ex,N2,'ex'),dp=dec(e.dp,N2,'dp'),cm=dec(e.cm,N2,'cm'),mo=dec(e.mo,N2,'mo'),mt=dec(e.mat,N2,'mat');
          if(!ex||!dp||!cm||!mo||!mt){lastError='tile corrompido '+e.tx+','+e.tz;return false;}
          nt.push({tx:e.tx,tz:e.tz,ex,dp,cm,mo,mt});
        }
        let sg=null;const nTr=Number.isInteger(data.treadN)?data.treadN:0;
        if(nTr>0){const u=b64d(data.treads);if(!u||u.length!==nTr*32){lastError='trilhas corrompidas';return false;}sg=new Int32Array(u.buffer.slice(u.byteOffset,u.byteOffset+u.byteLength));}
        // ok: troca o estado
        tiles.clear();active.clear();contactState.clear();tileCache=null;listDirty=true;treadLast.clear();
        for(const e of nt){
          const t=newTile(e.tx,e.tz);
          for(let i=0;i<N2;i++){t.ex[i]=e.ex[i]*1e-4;t.dp[i]=e.dp[i]*1e-4;t.cm[i]=e.cm[i]*1e-4;t.mo[i]=e.mo[i]/127;const mv=e.mt[i]&255;t.mat[i]=mv<NMAT||mv===255?mv:6;}   // id desconhecido (save de uma versão futura) vira terra
          tiles.set(keyOf(e.tx,e.tz),t);
          markDirty(e.tx*TILE,e.tz*TILE,e.tx*TILE+TILE,e.tz*TILE+TILE);
        }
        treadN=0;treadHead=0;treadFull=false;treadSeq=0;
        if(sg){
          const need=Math.max(512,nTr);if(treadBuf.length/TF<need)treadBuf=new Float32Array(Math.min(Math.max(need,512),cfg.treadCap)*TF);
          for(let i=0;i<Math.min(nTr,treadBuf.length/TF);i++){const b=i*TF;
            treadBuf[b]=sg[i*8]/1000;treadBuf[b+1]=sg[i*8+1]/1000;treadBuf[b+2]=sg[i*8+2]/1000;treadBuf[b+3]=sg[i*8+3]/1000;treadBuf[b+4]=sg[i*8+4]/1000;treadBuf[b+5]=sg[i*8+5]/1000;
            treadBuf[b+6]=sg[i*8+6]/10000;treadBuf[b+7]=sg[i*8+7]&255;treadBuf[b+8]=(sg[i*8+7]>>8)/255;treadBuf[b+9]=0;treadBuf[b+10]=++treadSeq;treadN++;}
        }
        const st=data.stats||{};
        led.dug=fin(st.dug,0);led.dep=fin(st.dep,0);led.part=fin(st.part,0);led.bound=fin(st.bound,0);led.boundEv=fin(st.boundEv,0);led.quant=fin(st.quant,0);led.events=fin(st.events,0);
        seed=data.seed>>>0;rs=seed;
        return true;
      }catch(err){lastError=String(err&&err.message||err);return false;}
    }
    let lastError='';
    function reset(newSeed){
      tiles.clear();active.clear();contactState.clear();tileCache=null;listDirty=true;treadLast.clear();treadN=0;treadHead=0;treadFull=false;treadSeq=0;
      led.dug=led.dep=led.part=led.bound=led.boundEv=led.quant=led.events=led.rigidEvents=led.rejected=0;
      dirtyList.length=0;clock=0;
      if(newSeed!==undefined){seed=newSeed>>>0;}rs=seed;
    }
    /* contagem de tiles com dados (para o teste "esparso") */
    const tileCount=()=>tiles.size;
    return{VERSION,CELL,TILE,TILE_M,ID,NAMES,MATERIALS:MAT,FRIC,GRASS_RECOVER,params,equilibrium,
      applyContact,update,settle,sample,sampleWith,heightDelta,copyRegion,takeDirty,hasDataIn,volumeStats,slopeExcess,save,load,reset,setFocus,tileCount,
      treadsInRect,get treadCount(){return treadN;},get lastError(){return lastError;},
      configure(p){if(p&&p.providers)providers=Object.assign(providers,p.providers);if(p&&p.config)Object.assign(cfg,p.config);},
      config:cfg,peek:(ix,iz)=>{const t=peekTile(ix>>6,iz>>6);if(!t)return null;const i=(iz&63)*TILE+(ix&63);return{ex:t.ex[i],dp:t.dp[i],cm:t.cm[i],mo:t.mo[i],mat:t.mat[i]};}};
  }
  const def=create({seed:1});
  return Object.assign(def,{create});
})();
