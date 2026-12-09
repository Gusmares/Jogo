/* NEON COAST — Terreno: altura, costa, serra, morros com favela, pântano, praia do Rio, malha e distância até a água */
'use strict';
/* ============================ TERRENO ============================ */
const HG=new Float32Array(W1*(NZ+1)),LDG=new Float32Array(HG.length),SWG=new Float32Array(HG.length),WCG=new Float32Array(HG.length),HFG=new Float32Array(HG.length);
let _ld=0,_sw=0,_wc=0,_hf=0;
const LAKES=[[-190,HALF+215,62,2.5],[170,HALF+300,50,2.0],[-60,HALF+120,28,1.2]];

/* ---------- morros com favela ----------
   Cada morro tem um referencial local: u = da cidade para a crista (atravessa o morro), v = ao longo da crista.
   Crista alongada e irregular, encosta íngreme voltada para a cidade e uma ladeira em zigue-zague que sobe até uma quadra. */
const FAVS=[
  {id:'esperanca',name:'Morro da Esperança',city:'sp',cx:430,cz:-92,ux:1,uz:0,a:100,b:125,R:100,H:40,seed:90210,label:'MORRO DA ESPERANÇA'},
  {id:'alemao',name:'Morro do Alemão',city:'rj',cx:RJ.cx-175,cz:RJ.z0-122,ux:0,uz:-1,a:96,b:122,R:100,H:46,seed:31337,phase:2.1,label:'COMPLEXO DO ALEMÃO'},
  {id:'rocinha',name:'Rocinha',city:'rj',cx:RJ.cx+200,cz:RJ.z0-140,ux:0,uz:-1,a:118,b:160,R:100,H:62,seed:77001,phase:4.4,label:'ROCINHA'}
];
for(const F of FAVS){F.vx=-F.uz;F.vz=F.ux;F.road=[];F.flats=[];}
const favLocal=(F,x,z)=>{const dx=x-F.cx,dz=z-F.cz;return[dx*F.ux+dz*F.uz,dx*F.vx+dz*F.vz];};
const favWorld=(F,u,v)=>[F.cx+u*F.ux+v*F.vx,F.cz+u*F.uz+v*F.vz];
const favRidgeU=(F,v)=>10*Math.sin(v/34+(F.phase||0));
const favDist=(F,x,z)=>{const[u,v]=favLocal(F,x,z);return Math.hypot(u/F.a,v/F.b)*F.R;};
function favMorroH(F,x,z){
  const[u0,v]=favLocal(F,x,z),e=Math.hypot(u0/F.a,v/F.b);if(e>1.2)return 0;
  const u=(u0-favRidgeU(F,v))/F.a,vv=v/(F.b*0.62),env=Math.exp(-vv*vv*0.8);
  let h=F.H*Math.exp(-u*u*1.1)*env+(fbm(x*0.045+4+(F.phase||0)*7,z*0.045-2,3)-0.5)*9*env;
  let cd=1e9;for(const c of CITIES)cd=Math.min(cd,cityDist(c,x,z));
  return Math.max(0,h*(1-smooth(0.95,1.2,e))*smooth(20,95,cd));
}
/* 1 dentro da comunidade, cai a 0 na borda */
const favMask1=(F,x,z)=>1-smooth(F.R*0.7,F.R*1.0,favDist(F,x,z));
const favelaMask=(x,z)=>{if(!LEGACY_CITY)return 0;let m=0;for(const F of FAVS){const k=favMask1(F,x,z);if(k>m)m=k;}return m;};
const favAt=(x,z)=>{let b=FAVS[0],bd=1e9;for(const F of FAVS){const d=favDist(F,x,z)/F.R;if(d<bd){bd=d;b=F;}}return b;};
const FAV=FAVS[0];                                                       // compatibilidade: o morro de São Paulo
const favD=(x,z)=>favDist(FAV,x,z);

/* ---------- Rio: morros atrás da cidade (Corcovado com o Cristo), praia curva ao sul, baía a leste e o Pão de Açúcar no mar ---------- */
const RIO={beachZ:x=>RJ.z1+62+22*Math.sin((x-RJ.cx)/190)+14*Math.cos((x-RJ.cx)/77),
  corcovado:{x:RJ.x0+40,z:RJ.z0-235,H:205,r:70},
  paoAcucar:{x:RJ.x1+95,z:RJ.z1+175,H:105,r:42},urca:{x:RJ.x1+30,z:RJ.z1+128,H:48,r:30}};
function rioPeaks(x,z){
  let h=0;const C=RIO.corcovado,d=Math.hypot(x-C.x,(z-C.z)*0.8)/C.r;
  if(d<3.2)h=Math.max(h,C.H*Math.exp(-Math.pow(d,1.6)*0.9)+(fbm(x*0.03,z*0.03+7,3)-0.5)*14*Math.exp(-d*0.6));
  // serra contínua atrás da zona norte (liga os morros e fecha o horizonte)
  const ridge=RJ.z0-300+30*Math.sin((x-RJ.cx)/160),dr=(z-ridge)/90;
  if(x>RJ.x0-260&&x<RJ.x1+120)h=Math.max(h,(70+40*fbm(x*0.006+3,1.7,3))*Math.exp(-dr*dr)*smooth(RJ.x0-260,RJ.x0-80,x)*(1-smooth(RJ.x1-40,RJ.x1+120,x)));
  return h;
}
function rockDome(R,x,z){const d=Math.hypot(x-R.x,z-R.z)/R.r;if(d>1.6)return -99;const s=Math.max(0,1-Math.pow(d,2.4));return R.H*Math.pow(s,0.55)-0.4+(fbm(x*0.08,z*0.08,2)-0.5)*3;}

/* ---------- Via Dutra: perfil da pista (terreno suavizado com rampa máxima de 5,5%) ---------- */
const HWY_PROF=[],HWY_STEP=6;
function hwyH(x){if(x<=HWY.x0)return 0;if(x>=HWY.x1)return 0;const f=(x-HWY.x0)/HWY_STEP,i=Math.floor(f);return lerp(HWY_PROF[i]||0,HWY_PROF[i+1]||0,f-i);}

function rawBase(x,z){
  // massa de terra: São Paulo + pântano, a serra entre as cidades e o Rio (cujo sul é a linha da praia)
  const Usp=smin(sdBox(x,z,0,0,HALF+230,HALF+230),sdBox(x,z,0,HALF+SWD/2-20,HALF+110,SWD/2+150),50);
  const Ucor=sdBox(x,z,(HALF+RJ.x0)/2,40,(RJ.x0-HALF)/2+120,430);
  const Urj=Math.max(sdBox(x,z,RJ.cx-40,-120,RJ.hx+330,560),z-RIO.beachZ(x),x-(RJ.x1+70+40*smooth(RJ.z0,RJ.z0-260,z)));
  const U=smin(smin(Usp,Ucor,90),Urj,70);
  const nearRio=1-smooth(60,420,cityDist(RJ,x,z)), corr=smooth(HALF+120,HALF+260,x)*(1-smooth(RJ.x0-200,RJ.x0-60,x));
  const coast=((fbm(x*0.0045+7,z*0.0045-3,4)-0.5)*260+(fbm(x*0.015,z*0.015+9,3)-0.5)*40)*(1-nearRio*0.9)*(1-corr*0.85);
  const ld=U-coast;_ld=ld;
  let dc=1e9;for(const c of CITIES)dc=Math.min(dc,cityDist(c,x,z));
  const t=clamp(-ld/45,0,1);
  let h;
  if(ld>=0){const q=Math.min(ld,300);h=WL-q*0.03-(q/300)*(q/300)*9;}
  else h=WL+t*t*(3-2*t)*1.9+(fbm(x*0.01+1,z*0.01+4,3)-0.5)*4.5*smooth(0.2,1,t);
  const sw=smooth(HALF-5,HALF+70,z)*(1-smooth(HALF+30,HALF+170,Math.abs(x)))*smooth(0,0.6,t);_sw=sw;
  const hf=smooth(70,220,dc)*clamp(-ld/90,0,1)*(1-sw);_hf=hf;
  if(hf>0)h+=hf*(Math.max(0,fbm(x*0.0032+3,z*0.0032+5,4)-0.32)*130+fbm(x*0.02,z*0.02,3)*6)*(1+corr*0.35);
  if(sw<0.5&&ld<-10){let mh=0;for(const F of FAVS){const k=favMorroH(F,x,z);if(k>mh)mh=k;}if(mh>0)h+=mh;}
  if(ld<-5&&x>RJ.x0-300){const rp=rioPeaks(x,z)*smooth(15,90,dc)*clamp(-ld/40,0,1);if(rp>0)h=Math.max(h,h*0.4+rp);}
  const wc=1-smooth(0,70,dc);_wc=wc;
  h=lerp(h,0,wc);
  for(const R of [RIO.paoAcucar,RIO.urca]){const r=rockDome(R,x,z);if(r>h)h=r;}
  const cw=(1-smooth(7,26,Math.abs(x)))*smooth(HALF+2,HALF+16,z)*(1-smooth(HALF+SWD-45,HALF+SWD-10,z));
  if(cw>0)h=lerp(h,0.10,cw);
  return h;
}
/* perfil da rodovia */
{
  const n=Math.ceil((HWY.x1-HWY.x0)/HWY_STEP)+1;let p=[];
  for(let i=0;i<n;i++){const x=HWY.x0+i*HWY_STEP;let s=0;for(const dz of [-14,-6,0,6,14])s+=rawBase(x,HWY.z+dz);p.push(Math.max(0.3,s/5));}
  for(let k=0;k<40;k++)p=p.map((h,i)=>(p[Math.max(0,i-1)]+h*2+p[Math.min(n-1,i+1)])/4);
  p[0]=0;p[n-1]=0;const g=0.055*HWY_STEP;
  for(let i=1;i<n;i++)p[i]=Math.min(p[i],p[i-1]+g);for(let i=n-2;i>=0;i--)p[i]=Math.min(p[i],p[i+1]+g);
  for(let i=1;i<n;i++)p[i]=Math.max(p[i],p[i-1]-g);for(let i=n-2;i>=0;i--)p[i]=Math.max(p[i],p[i+1]-g);
  p[0]=0;p[n-1]=0;HWY_PROF.push(...p);
}
/* ladeiras das favelas: zigue-zague de rampa constante (~8%) com curvas fechadas, gerado no referencial do morro */
for(const F of FAVS){
  const rb=(u,v)=>{const w=favWorld(F,u,v);return rawBase(w[0],w[1]);};
  const v0=0.144*F.b,pts0=[[-F.a-30,v0],[-F.a-6,v0],[-F.a+16,v0]];let u=-F.a+16,v=v0,dirV=-1,legs=0,safety=0;const top=F.H*0.75;
  const vMin=-F.b*0.77,vMax=F.b*0.94;
  while(safety++<1200){
    let best=null;
    for(let fe=-0.5;fe<=0.95;fe+=0.05){
      const du=fe,dv=dirV*Math.sqrt(1-fe*fe),nu=u+du*3,nv=v+dv*3,gain=rb(nu,nv)-rb(u,v),pu=-dv,pv=du,cross=Math.abs(rb(nu+pu*3,nv+pv*3)-rb(nu-pu*3,nv-pv*3));
      const cost=Math.abs(gain-0.26)*3+Math.max(0,cross-3.6)*1.2+Math.abs(fe-0.18)*0.15;
      if(nu<-F.a+10||nu>favRidgeU(F,nv)-6||!(rb(nu,nv)>WL+0.6))continue;
      if(!best||cost<best.cost)best={cost,nu,nv,gain};
    }
    const out=!best||(dirV<0?best.nv<vMin:best.nv>vMax)||best.cost>3.2;
    if(!best||out){
      if(legs>=4||(rb(u,v)>top))break;
      const bulge=dirV<0?1:-1,R=8.5;
      for(let k=1;k<=10;k++){const tt=k/10*Math.PI;pts0.push([u+bulge*R*Math.sin(tt)*0.9,v-dirV*R*(1-Math.cos(tt))]);}
      u=pts0[pts0.length-1][0];v=pts0[pts0.length-1][1];dirV=-dirV;legs++;continue;
    }
    u=best.nu;v=best.nv;pts0.push([u,v]);
    if(rb(u,v)>top&&legs>=2)break;
  }
  let pts=pts0.map(([pu,pv])=>favWorld(F,pu,pv));
  for(let it=0;it<2;it++){const o=[pts[0]];for(let i=0;i<pts.length-1;i++){const p=pts[i],q=pts[i+1];o.push([p[0]*0.75+q[0]*0.25,p[1]*0.75+q[1]*0.25],[p[0]*0.25+q[0]*0.75,p[1]*0.25+q[1]*0.75]);}o.push(pts[pts.length-1]);pts=o;}
  const res=[pts[0]];let acc=0;for(let i=1;i<pts.length;i++){let p=pts[i-1],q=pts[i],d=Math.hypot(q[0]-p[0],q[1]-p[1]);while(acc+d>=3){const tt=(3-acc)/d;p=[p[0]+(q[0]-p[0])*tt,p[1]+(q[1]-p[1])*tt];res.push(p);d=Math.hypot(q[0]-p[0],q[1]-p[1]);acc=0;}acc+=d;}
  let hs=res.map(p=>rawBase(p[0],p[1]));
  for(let k=0;k<26;k++)hs=hs.map((h,i)=>(hs[Math.max(0,i-1)]+h*2+hs[Math.min(hs.length-1,i+1)])/4);
  res.forEach((p,i)=>F.road.push([p[0],p[1],hs[i]]));
  const e=F.road[F.road.length-1],e2=favWorld(F,favLocal(F,e[0],e[1])[0]+6,favLocal(F,e[0],e[1])[1]-2);
  F.flats.push({x:e2[0],z:e2[1],rx:F.uz?11:17,rz:F.uz?17:11,h:e[2]});         // quadra/praça plana no fim da ladeira (alinhada ao morro)
}
const FAV_ROAD=FAV.road,FAV_FLATS=FAV.flats;
const FAV_ROAD_HW=3.4;
function favRoadNearF(F,x,z){            // ponto mais próximo da ladeira: {d, h, i, x, z}
  let bd=1e9,bh=0,bi=0,bx=0,bz=0;const R=F.road;
  for(let i=0;i<R.length-1;i++){const a=R[i],b=R[i+1],dx=b[0]-a[0],dz=b[1]-a[1],l2=dx*dx+dz*dz||1,t=clamp(((x-a[0])*dx+(z-a[1])*dz)/l2,0,1),px=a[0]+dx*t,pz=a[1]+dz*t,d=Math.hypot(x-px,z-pz);if(d<bd){bd=d;bh=lerp(a[2],b[2],t);bi=i+t;bx=px;bz=pz;}}
  return{d:bd,h:bh,i:bi,x:bx,z:bz};
}
const favRoadNear=(x,z)=>favRoadNearF(favAt(x,z),x,z);
/* ---------- SP oeste: Rio Pinheiros canalizado (paredes de concreto, água abaixo da rua), Ponte Estaiada sobre um aterro
   escondido pelo tabuleiro (carro e pedestre andam no terreno, sem física especial) e a esplanada do Morumbi ---------- */
const PINH={x0:-351,x1:-315,z0:-414,z1:324,bz:roadC(6),water:-1.6,deck:[137,159]};
const MORUMBI={x:-447,z:roadC(6),rx:44,rz:38};
const inPinh=(x,z,m=0)=>x>PINH.x0-m&&x<PINH.x1+m&&z>PINH.z0-m&&z<PINH.z1+m;
const onMorumbiRoad=(x,z,m=0)=>x<PINH.x1+12&&x>MORUMBI.x-MORUMBI.rx*0.5&&Math.abs(z-PINH.bz)<RW/2+m;
const nearMorumbi=(x,z,m=0)=>Math.hypot((x-MORUMBI.x)/(MORUMBI.rx+m),(z-MORUMBI.z)/(MORUMBI.rz+m))<1;
const spWestBusy=(x,z,m=0)=>LEGACY_CITY&&(inPinh(x,z,m+24)||onMorumbiRoad(x,z,m+4)||nearMorumbi(x,z,m+18));
function spWestH(x,z,h){
  if(x>-290||x<-540||z<PINH.z0-60||z>PINH.z1+60)return h;
  const e=Math.hypot((x-MORUMBI.x)/(MORUMBI.rx+18),(z-MORUMBI.z)/(MORUMBI.rz+18)),wp=1-smooth(1,1.45,e);
  const wr=(1-smooth(RW/2+1,RW/2+12,Math.abs(z-PINH.bz)))*smooth(MORUMBI.x-30,MORUMBI.x,x)*(1-smooth(-309,-305,x));   // avenida/ponte no nível da rua (0,06)
  const wb=smooth(-392,-372,x)*(1-smooth(-312,-306,x))*(1-smooth(PINH.z1,PINH.z1+40,z))*smooth(PINH.z0-40,PINH.z0,z);   // margens planas
  if(wb>0)h=lerp(h,0.3,wb);const w2=Math.max(wp,wr);if(w2>0)h=lerp(h,0.06,w2);
  if(x>=PINH.x0+1&&x<=PINH.x1-1&&z>=PINH.z0&&z<=PINH.z1&&Math.abs(z-PINH.bz)>10.5)h=-4;   // leito do rio (o aterro da ponte fica de fora)
  return h;
}
function rawH(x,z){
  let h=rawBase(x,z);
  // rodovia: pista no perfil suavizado, com taludes de ~25 m dos dois lados
  if(x>HWY.x0-30&&x<HWY.x1+30){const dz=Math.abs(z-HWY.z);if(dz<RW/2+40){const w=(1-smooth(RW/2+1.5,RW/2+38,dz))*smooth(HWY.x0-30,HWY.x0+4,x)*(1-smooth(HWY.x1-4,HWY.x1+30,x));if(w>0)h=lerp(h,hwyH(x)+0.02,w);}}
  for(const F of FAVS){
    if(favDist(F,x,z)>F.R*1.9)continue;
    const r=favRoadNearF(F,x,z),w=1-smooth(FAV_ROAD_HW+1.2,FAV_ROAD_HW+10,r.d);
    if(w>0){const hc=rawBase(r.x,r.z);h=lerp(h,r.h+(h-hc)*0.35,w);}      // mantém parte da inclinação lateral: banco suave em vez de corte seco
    for(const Fl of F.flats){const e=Math.hypot((x-Fl.x)/Fl.rx,(z-Fl.z)/Fl.rz),wf=1-smooth(1,1.9,e);if(wf>0)h=lerp(h,Fl.h,wf);}
  }
  return spWestH(x,z,h);
}
if(WORLD_HEIGHTFIELD){
  const { samples, min, max } = WORLD_HEIGHTFIELD;
  const verticalScale = (max - min) / 65535;
  for(let i=0;i<HG.length;i++) HG[i]=min+samples.getUint16(i*2)*verticalScale;
  formarFundoMarinho();
  ondularPraias();
}else if(SceneRuntime.city)for(let iz=0;iz<=NZ;iz++)for(let ix=0;ix<=NX;ix++){
  const i=iz*W1+ix;HG[i]=rawH(X0+ix*CS,Z0+iz*CS);LDG[i]=_ld;SWG[i]=_sw;WCG[i]=_wc;HFG[i]=_hf;
}
/* Aplica uma plataforma rasa só à água ligada ao oceano. Lagos mantêm o relevo importado. */
function formarFundoMarinho(){
  const oceano=new Uint8Array(HG.length),fila=new Int32Array(HG.length);
  let inicio=0,fim=0;
  function visitar(i){
    if(!oceano[i]&&HG[i]<WL){oceano[i]=1;fila[fim++]=i;}
  }
  for(let x=0;x<=NX;x++){visitar(x);visitar(NZ*W1+x);}
  for(let z=1;z<NZ;z++){visitar(z*W1);visitar(z*W1+NX);}
  while(inicio<fim){
    const i=fila[inicio++],x=i%W1;
    if(x>0)visitar(i-1);
    if(x<NX)visitar(i+1);
    if(i>=W1)visitar(i-W1);
    if(i+W1<HG.length)visitar(i+W1);
  }
  const distancia=new Float32Array(HG.length),margem=new Int32Array(HG.length);
  distancia.fill(Infinity);margem.fill(-1);
  for(let i=0;i<HG.length;i++)if(HG[i]>=WL){distancia[i]=0;margem[i]=i;}
  function propagar(i,j,custo){
    const d=distancia[j]+custo;
    if(d<distancia[i]){distancia[i]=d;margem[i]=margem[j];}
  }
  const diagonal=CS*Math.SQRT2;
  for(let z=0;z<=NZ;z++)for(let x=0;x<=NX;x++){
    const i=z*W1+x;if(!oceano[i])continue;
    if(x>0)propagar(i,i-1,CS);
    if(z>0){
      propagar(i,i-W1,CS);
      if(x>0)propagar(i,i-W1-1,diagonal);
      if(x<NX)propagar(i,i-W1+1,diagonal);
    }
  }
  for(let z=NZ;z>=0;z--)for(let x=NX;x>=0;x--){
    const i=z*W1+x;if(!oceano[i])continue;
    if(x<NX)propagar(i,i+1,CS);
    if(z<NZ){
      propagar(i,i+W1,CS);
      if(x<NX)propagar(i,i+W1+1,diagonal);
      if(x>0)propagar(i,i+W1-1,diagonal);
    }
  }
  for(let k=0;k<fim;k++){
    const i=fila[k],b=margem[i],d=distancia[i];
    if(b<0||d>360)continue;
    const x=i%W1,z=(i-x)/W1,bx=b%W1,bz=(b-bx)/W1;
    const passo=CS*2.5/Math.max(CS,d);
    const lx=clamp(bx+Math.round((bx-x)*passo),0,NX),lz=clamp(bz+Math.round((bz-z)*passo),0,NZ);
    const rocha=smooth(.15,.55,(Math.max(HG[b],HG[lz*W1+lx])-WL)/(CS*2.5));
    const praia=.035*d+.000105*d*d;
    const fundo=WL-praia;
    // A primeira fileira preserva a posição da costa; costões preservam mais do perfil original.
    const peso=smooth(CS,CS*2.5,d)*(1-smooth(125,360,d))*(1-rocha*.92);
    HG[i]=lerp(HG[i],fundo,peso);
  }
}
/* Ondas suaves de areia acima da linha d'água, antes dos ajustes manuais e das vias. */
function ondularPraias(){
  const base=HG.slice();
  for(let z=1;z<NZ;z++)for(let x=1;x<NX;x++){
    const i=z*W1+x,h=base[i]-WL;
    if(h<=.18||h>=3.45)continue;
    const inclinacao=Math.hypot(base[i+1]-base[i-1],base[i+W1]-base[i-W1])/(2*CS);
    const faixa=smooth(.18,.72,h)*(1-smooth(2.65,3.45,h))*(1-smooth(.18,.44,inclinacao));
    if(faixa<=0)continue;
    const wx=X0+x*CS,wz=Z0+z*CS;
    const textura=fbm(wx*.027+12,wz*.029-8,3)-.5;
    const vento=Math.sin(wx*.105+wz*.164+textura*3.7);
    HG[i]+=(vento*.11+textura*.21)*faixa;
  }
}
/* relevo esculpido no NEON ENGINE (maps/world.json -> terrain), somado antes de água, vegetação e estradas */
const TERRAIN_DELTA=mapTerrainDelta(HG.length,W1);if(TERRAIN_DELTA)for(let i=0;i<HG.length;i++)HG[i]+=TERRAIN_DELTA[i];
function Hq(x,z){
  const fx=(x-X0)/CS,fz=(z-Z0)/CS;
  if(fx<0||fz<0||fx>=NX||fz>=NZ)return -12;
  const ix=Math.floor(fx),iz=Math.floor(fz),tx=fx-ix,tz=fz-iz,i=iz*W1+ix;
  return lerp(lerp(HG[i],HG[i+1],tx),lerp(HG[i+W1],HG[i+W1+1],tx),tz)+(typeof TerrenoDetalhe!=='undefined'?TerrenoDetalhe.altura(x,z):0);
}
/* Camada de implantação das vias, separada do relevo manual salvo em terrain. */
const ROAD_BEDS=new Map(),ROAD_TERRAIN=new Map(),ROAD_CELLS=new Map(),ROAD_CELL_SIZE=32;
/* ENCAIXE DAS VIAS (pistas modulares, lote 1): três mudanças com rollback próprio. ?noroadfit=1 volta as três ao comportamento anterior.
   - passo 3 (?noroadtri=1): a altura do terreno que as vias comparam (perfil, saia, talude) usa os MESMOS triângulos da malha do terreno (diagonal b-c, alturaTrianguloTerreno),
     e não a interpolação bilinear Hq, que diverge da malha desenhada em até 0,35 a 0,8 m nas diagonais;
   - passo 2 (?noroadterra=1): a estrada de terra fica AO NÍVEL DO CHÃO (plataforma do terreno em y-0 e pista a terreno+1,2 cm), com abaulamento, trilhas de roda e bordas misturadas;
     antes era uma fita 27-42 cm acima do chão (plataforma em y-0,28 e pista a y+0,065);
   - passo 4 (?noroadasfalto=1): a plataforma do terreno sob o asfalto é ajustada por mínimos quadrados para a malha triangular do terreno casar com o greide a +-2 cm. */
const ROAD_FIT_ON=!(typeof location!=='undefined'&&/[?&]noroadfit=1/.test(location.search));
const roadFitFlag=nome=>ROAD_FIT_ON&&!(typeof location!=='undefined'&&new RegExp('[?&]'+nome+'=1').test(location.search));
const ROAD_FIT_TRI_ON=roadFitFlag('noroadtri'),ROAD_FIT_TERRA_ON=roadFitFlag('noroadterra'),ROAD_FIT_ASFALTO_ON=roadFitFlag('noroadasfalto'),ROAD_FIT_CURV_ON=ROAD_FIT_ASFALTO_ON&&roadFitFlag('noroadcurv'),ROAD_FIT_LSQ_ON=ROAD_FIT_ASFALTO_ON&&roadFitFlag('noroadlsq');   // ?noroadcurv=1: sem limite de curvatura vertical; ?noroadlsq=1: sem o ajuste por mínimos quadrados
/* folga da plataforma do terreno sob a pista de terra (m) e altura da pista sobre o terreno conformado (só o mínimo contra z-fight, junto do polygonOffset do material) */
const ROAD_DROP_TERRA=ROAD_FIT_TERRA_ON?0:.28,ROAD_TERRA_FOLGA=.012;
/* LOTE 2 (pistas modulares): três mudanças com rollback próprio, independentes do ?noroadfit=1 do lote 1.
   - passo 1 (?nopinraio=1): pino (cota manual / encaixe) tem raio de influência FINITO: o greide segue o terreno entre pinos e só é puxado perto de cada pino (antes: Hermite sobre todo o trecho entre o primeiro e o último pino);
   - passo 5 (?nopontes2=1): ponte só em rua/rodovia (terra = aterro + bueiro), com histerese, vão mínimo, pilares/encontros/barreiras procedurais e colisão;
   - passo 6 (?nojuncao2=1): cruzamentos com altura única (platô + transição), terra em cruzamento misto sobe até a cota do asfalto, pontas com tampa. */
const roadLote2Flag=nome=>!(typeof location!=='undefined'&&new RegExp('[?&]'+nome+'=1').test(location.search));
const ROAD_PINRAIO_ON=roadLote2Flag('nopinraio'),ROAD_PONTES2_ON=roadLote2Flag('nopontes2'),ROAD_JUNCAO2_ON=roadLote2Flag('nojuncao2');
/* LOTE 3 (pistas modulares, passo 7): a via REAGE ao terreno esculpido (roadsReconformar, mais abaixo). ?nopistareage=1 desliga (o terreno esculpido não mexe mais nas vias, como antes).
   ROAD_OBJETOS/ROAD_DEFS = as vias da última aplicarTerrenoVias (a reconformação reaproveita as definições); ROAD_ENCONTROS = encontros de nível da rede (só xz, não muda ao esculpir). */
const ROAD_REAGE_ON=!(typeof location!=='undefined'&&/[?&]nopistareage=1/.test(location.search));
let ROAD_OBJETOS=[],ROAD_DEFS=new Map(),ROAD_ENCONTROS=null;
let LOD_VIAS_HOOK=null;   // passo 8: o LOD do terreno (terrenoLodIniciar) se registra aqui para reler os pontos das vias quando elas são refeitas por inteiro
/* terreno que a via compara: com o passo 3, a malha triangular; sem ele, a bilinear de antes */
const roadTerrenoFinal=(x,z)=>ROAD_FIT_TRI_ON?alturaTrianguloTerreno(x,z):Hq(x,z);
function roadBaseHeight(x,z){
  const fx=(x-X0)/CS,fz=(z-Z0)/CS;
  if(ROAD_FIT_TRI_ON){
    // terreno NATURAL (sem o corte/aterro das vias) pelos triângulos da malha: HG - ROAD_TERRAIN nos 4 vértices e a mesma diagonal b-c
    if(fx<0||fz<0||fx>=NX||fz>=NZ)return -12;
    const ix=Math.floor(fx),iz=Math.floor(fz),tx=fx-ix,tz=fz-iz,i=iz*W1+ix,t=ROAD_TERRAIN.size>0;
    const n=j=>t?HG[j]-(ROAD_TERRAIN.get(j)||0):HG[j];
    const h=tx+tz<=1?n(i)+tx*(n(i+1)-n(i))+tz*(n(i+W1)-n(i)):n(i+W1+1)+(1-tx)*(n(i+W1)-n(i+W1+1))+(1-tz)*(n(i+1)-n(i+W1+1));
    return Math.max(h,cityAt(x,z) ? .31 : -Infinity);
  }
  const h=Hq(x,z);
  if(fx<0||fz<0||fx>=NX||fz>=NZ)return h;
  const ix=Math.floor(fx),iz=Math.floor(fz),i=iz*W1+ix;
  const d=j=>ROAD_TERRAIN.get(j)||0;
  const delta=lerp(lerp(d(i),d(i+1),fx-ix),lerp(d(i+W1),d(i+W1+1),fx-ix),fz-iz);
  return Math.max(h-delta,cityAt(x,z) ? .31 : -Infinity);
}
function roadRoundedPath(pontos,borda,suavidade=12){
  const partes=[],restricoes=[],estacoes=[0];
  const transicao=.22;
  // A curvatura cresce de zero, estabiliza e volta a zero antes da próxima reta.
  function rumo(t){
    if(t<transicao)return t*t/(2*transicao*(1-transicao));
    if(t>1-transicao)return 1-(1-t)*(1-t)/(2*transicao*(1-transicao));
    return (t-transicao/2)/(1-transicao);
  }
  let comprimento=0,anterior=pontos[0],retornoSobreposto=false;
  function reta(ate){
    const dx=ate.x-anterior.x,dz=ate.z-anterior.z,l=Math.hypot(dx,dz);
    if(l<1e-6)return;
    partes.push({de:comprimento,l,x:anterior.x,z:anterior.z,nx:-dz/l,nz:dx/l,dx:dx/l,dz:dz/l});
    comprimento+=l;anterior=ate;
  }
  for(let i=1;i<pontos.length-1;i++){
    const a=pontos[i-1],b=pontos[i],c=pontos[i+1];
    const entrada=b.clone().sub(a),saida=c.clone().sub(b),l1=entrada.length(),l2=saida.length();
    entrada.divideScalar(l1);saida.divideScalar(l2);
    const cruz=entrada.x*saida.z-entrada.z*saida.x;
    const angulo=Math.atan2(Math.abs(cruz),entrada.dot(saida));
    if(angulo<.015||angulo>Math.PI-.02){
      if(angulo>Math.PI-.02)retornoSobreposto=true;
      reta(b);estacoes.push(comprimento);continue;
    }
    const giro=Math.sign(cruz),tangente=Math.tan(angulo/2);
    const desejado=Math.max((borda+2)/(1-transicao),Math.min(l1,l2)*.44);
    const recuo=Math.min(desejado*tangente,l1*.49,l2*.49);
    const inicio=b.clone().addScaledVector(entrada,-recuo),fim=b.clone().addScaledVector(saida,recuo);
    reta(inicio);
    const fase=Math.atan2(entrada.z,entrada.x),virada=giro*angulo,divisoes=128;
    const trilha=[[0,0]];
    let x=0,z=0;
    for(let j=0;j<divisoes;j++){
      const a=fase+virada*rumo((j+.5)/divisoes);
      x+=Math.cos(a)/divisoes;z+=Math.sin(a)/divisoes;trilha.push([x,z]);
    }
    const l=inicio.distanceTo(fim)/Math.hypot(x,z);
    partes.push({de:comprimento,l,x:inicio.x,z:inicio.z,fase,virada,trilha});
    const raioMin=l*(1-transicao)/angulo;
    const fator=Math.min(1,raioMin*.88/borda);
    if(fator<1)restricoes.push({de:comprimento,ate:comprimento+l,giro,fator});
    estacoes.push(comprimento+l/2);
    comprimento+=l;anterior=fim;
  }
  reta(pontos.at(-1));
  estacoes.push(comprimento);
  const n=Math.min(14000,Math.max(2,Math.ceil(comprimento/.42))),amostras=[];
  let trecho=0;
  for(let i=0;i<=n;i++){
    const d=i/n*comprimento;
    while(trecho<partes.length-1&&d>partes[trecho].de+partes[trecho].l)trecho++;
    const p=partes[trecho],s=clamp(d-p.de,0,p.l);
    let v,nx,nz;
    if(p.trilha){
      const t=s/p.l,passos=p.trilha.length-1,k=Math.min(passos-1,Math.floor(t*passos)),w=t*passos-k;
      const [ax,az]=p.trilha[k],[bx,bz]=p.trilha[k+1];
      v=new THREE.Vector3(p.x+lerp(ax,bx,w)*p.l,0,p.z+lerp(az,bz,w)*p.l);
      const f=p.fase+p.virada*rumo(t);
      nx=-Math.sin(f);nz=Math.cos(f);
    }else{
      v=new THREE.Vector3(p.x+p.dx*s,0,p.z+p.dz*s);nx=p.nx;nz=p.nz;
    }
    v.roadNormal=[nx,nz];v.roadSides=[1,1];
    for(const r of restricoes){
      const distancia=Math.max(r.de-d,0,d-r.ate);
      if(distancia>=14)continue;
      const lado=r.giro>0?1:0;
      v.roadSides[lado]=Math.min(v.roadSides[lado],lerp(r.fator,1,smooth(0,14,distancia)));
    }
    amostras.push(v);
  }
  const referencias=estacoes.map(d=>Math.round(d/comprimento*n));
  const passo=comprimento/n;
  const janela=Math.min(85,Math.floor(suavidade/passo));
  if(janela>1&&!retornoSobreposto){
    const src=amostras.map(({x,z})=>({x,z}));
    for(let i=1;i<n;i++){
      const alcance=Math.min(i,n-i,janela);
      let x=0,z=0,peso=0;
      for(let j=-alcance;j<=alcance;j++){
        const w=(1-(j/(alcance+1))**2)**2,p=src[i+j];
        x+=p.x*w;z+=p.z*w;peso+=w;
      }
      amostras[i].x=x/peso;amostras[i].z=z/peso;
    }
  }
  let dist=0,curvaEstreita=restricoes.length>0;
  for(let i=0;i<=n;i++){
    const atual=amostras[i],antes=amostras[Math.max(0,i-1)],depois=amostras[Math.min(n,i+1)];
    if(i)dist+=atual.distanceTo(antes);
    atual.roadS=dist;
    if(janela<=1||retornoSobreposto)continue;
    const dx=depois.x-antes.x,dz=depois.z-antes.z,len=Math.hypot(dx,dz)||1;
    atual.roadNormal=[-dz/len,dx/len];
    if(!i||i===n)continue;
    const ax=atual.x-antes.x,az=atual.z-antes.z,bx=depois.x-atual.x,bz=depois.z-atual.z;
    const cruz=ax*bz-az*bx,produto=Math.hypot(ax,az)*Math.hypot(bx,bz)*len;
    if(produto<1e-9||Math.abs(cruz)<1e-8)continue;
    const raio=produto/(2*Math.abs(cruz)),lado=cruz>0?1:0;
    const escala=raio*.83/borda;
    if(escala<atual.roadSides[lado]){atual.roadSides[lado]=escala;curvaEstreita=true;}
  }
  return {amostras,comprimento:dist,referencias,curvaEstreita,retornoSobreposto};
}
/* Passo 1 (lote 2): cada pino fixa a cota só numa vizinhança. O greide natural (que segue o terreno, já em amostras[i].y) ganha uma CORREÇÃO c(s) = soma dos desvios dos pinos,
   cada um decaindo com smoothstep ao longo de um alcance R: R = max(Rmin do tipo, 1,5*|desvio|/(0,5*rampa da pesquisa)). O smoothstep tem inclinação máxima 1,5*desvio/R, então a correção
   sozinha nunca passa de metade da rampa máxima da classe (rodovia 5%, rua 12%, terra 10%). Entre dois pinos vizinhos (distância D) o alcance de cada um é limitado a D, o que dá a
   mistura suave da cota de um para a do outro (da*(1-S)+db*S, S=smoothstep) e exatidão nos dois pinos. Pino de encaixe de porta de junção continua exato na porta (y = pino).
   Os dados salvos não mudam de formato; ?nopinraio=1 volta ao Hermite global de antes. */
const ROAD_PIN_RMIN={rua:25,br:40,terra:20},ROAD_PIN_RAMPA={rua:.12,br:.05,terra:.10};
function roadAlturasEditadasRaio(amostras,pinos,tipo){
  if(!pinos.length)return;
  const n=amostras.length-1,rmin=ROAD_PIN_RMIN[tipo]||25,cap=.5*(ROAD_PIN_RAMPA[tipo]||.1);
  const nat=amostras.map(a=>a.y);
  const P=pinos.map(p=>({i:p.i,s:amostras[p.i].roadS,d:p.y-nat[p.i],y:p.y})).sort((a,b)=>a.s-b.s);
  for(const q of P)q.R=Math.max(rmin,1.5*Math.abs(q.d)/cap);
  for(let i=0;i<=n;i++){
    const s=amostras[i].roadS;let c=0;
    for(let k=0;k<P.length;k++){
      const a=P[k],dist=s-a.s;
      if(dist>=0){const R=P[k+1]?Math.min(a.R,P[k+1].s-a.s):a.R;c+=a.d*(1-smooth(0,Math.max(R,1e-6),dist));}
      else{const R=P[k-1]?Math.min(a.R,a.s-P[k-1].s):a.R;c+=a.d*(1-smooth(0,Math.max(R,1e-6),-dist));}
    }
    amostras[i].y=nat[i]+c;
  }
  for(const q of P)amostras[q.i].y=q.y;
  return P;
}
function roadAlturasEditadas(amostras,pinos,limite){
  if(!pinos.length)return;
  const n=amostras.length-1;
  const primeiro=pinos[0],ultimo=pinos.at(-1);
  function transicao(extremo,dir){
    const delta=extremo.y-amostras[extremo.i].y;
    const alcance=Math.max(20,Math.abs(delta)*1.5/limite);
    for(let i=extremo.i+dir;i>=0&&i<=n;i+=dir){
      const d=Math.abs(amostras[i].roadS-amostras[extremo.i].roadS);
      if(d>=alcance)break;
      amostras[i].y+=delta*(1-smooth(0,alcance,d));
    }
  }
  transicao(primeiro,-1);transicao(ultimo,1);
  const rampas=pinos.slice(1).map((b,i)=>{
    const a=pinos[i];return (b.y-a.y)/(amostras[b.i].roadS-amostras[a.i].roadS||1);
  });
  const tangente=i=>{
    const a=rampas[i-1],b=rampas[i];
    if(a===undefined||b===undefined||a*b<=0)return 0;
    return 2*a*b/(a+b);
  };
  for(let j=0;j<pinos.length-1;j++){
    const a=pinos[j],b=pinos[j+1],dist=amostras[b.i].roadS-amostras[a.i].roadS;
    const m0=tangente(j)*dist,m1=tangente(j+1)*dist;
    for(let i=a.i;i<=b.i;i++){
      const t=(amostras[i].roadS-amostras[a.i].roadS)/(dist||1),t2=t*t,t3=t2*t;
      amostras[i].y=(2*t3-3*t2+1)*a.y+(t3-2*t2+t)*m0+(-2*t3+3*t2)*b.y+(t3-t2)*m1;
    }
  }
  for(const p of pinos)amostras[p.i].y=p.y;
}
/* Passo 4: a malha do terreno é triangular (células de CS m), então um greide com curvatura vertical maior que ~0,06/CS² não cabe nos triângulos a +-2 cm (erro de interpolação = curvatura·CS²/8,
   até 2x na diagonal): raio mínimo ~600 m com CS 6 m e ~1 km com CS 8 m, MENOS rígido que o K mínimo de 8-12 (rua) a 50/40 (rodovia) da pesquisa de engenharia (docs/pistas-modulares-pesquisa.md).
   Limita |y''| do asfalto (rua/br) em nós de ~3 m por relaxação (Gauss-Seidel), com as cotas travadas e as pontas fixas, e devolve a correção interpolada às amostras de 0,42 m. Cresta de colina
   estreita vira corte e baixada estreita vira aterro (o corte/aterro do terreno já faz isso). ?noroadasfalto=1 = sem limite. */
function roadLimitarCurvaturaVertical(am,fixos,kmax){
  const n=am.length-1;if(n<4)return;
  const esp=(am[n].roadS-am[0].roadS)/n,passo=Math.max(1,Math.round(3/Math.max(.01,esp)));
  const nos=[];for(let i=0;i<n;i+=passo)nos.push(i);nos.push(n);
  const m=nos.length;if(m<3)return;
  const s=nos.map(i=>am[i].roadS),y0=nos.map(i=>am[i].y),y=y0.slice(),trava=new Uint8Array(m);
  trava[0]=trava[m-1]=1;
  for(const i of fixos){let b=0,d=1e9;for(let j=0;j<m;j++){const e=Math.abs(nos[j]-i);if(e<d){d=e;b=j;}}trava[b]=1;}
  for(let it=0;it<900;it++){
    let max=0;
    for(let j=1;j<m-1;j++){
      if(trava[j])continue;
      const h1=s[j]-s[j-1],h2=s[j+1]-s[j],seg=2*((y[j+1]-y[j])/h2-(y[j]-y[j-1])/h1)/(h1+h2),ex=Math.abs(seg)-kmax;
      if(ex>0){max=Math.max(max,ex);y[j]+=.9*Math.sign(seg)*ex*h1*h2/2;}
    }
    if(max<kmax*.03)break;
  }
  for(let j=0;j<m-1;j++){
    const d0=y[j]-y0[j],d1=y[j+1]-y0[j+1];
    if(Math.abs(d0)<1e-6&&Math.abs(d1)<1e-6)continue;
    for(let i=nos[j];i<nos[j+1]||(j===m-2&&i===nos[j+1]);i++)am[i].y+=lerp(d0,d1,(i-nos[j])/(nos[j+1]-nos[j]));   // o nó compartilhado só recebe a correção uma vez
  }
}
function roadGrade(p,altura=Hq){
  const perfis={rua:[14,2,.10],br:[16,0,.08],terra:[6,0,.12]};
  const tipo=Object.hasOwn(perfis,p.tipo)?p.tipo:'rua';
  const [padrao,calPadrao,maxGrade]=perfis[tipo];
  const largura=Number.isFinite(p.largura)?clamp(p.largura,tipo==='terra'?3:14,32):padrao;
  const calcada=tipo==='terra'?0:Number.isFinite(p.calcada)?clamp(p.calcada,0,6):calPadrao;
  const pontos=[],alturas=[],ordem=[];
  for(const [indice,item] of (Array.isArray(p.pontos)?p.pontos.slice(0,128):[]).entries()){
    if(!Array.isArray(item)||item.length<2||!Number.isFinite(item[0])||!Number.isFinite(item[1]))continue;
    const [x,z]=item;
    if(Math.abs(x)>20000||Math.abs(z)>20000)continue;
    const v=new THREE.Vector3(x,0,z);
    if(!pontos.length||v.distanceToSquared(pontos.at(-1))>=.04){
      pontos.push(v);alturas.push(Number.isFinite(item[2])?clamp(item[2],-100,3000):null);ordem.push(indice);
    }
  }
  if(pontos.length<2)return null;
  const fechada=p.fechada===true&&pontos.length>=3&&pontos[0].distanceToSquared(pontos.at(-1))>=.04;
  if(fechada){
    // A emenda fica numa reta, deixando todos os vértices livres para arredondamento.
    const emenda=pontos[0].clone().lerp(pontos.at(-1),.5);
    pontos.unshift(emenda);pontos.push(emenda);
  }
  const caminho=roadRoundedPath(pontos,largura/2+calcada,Number.isFinite(p.suavidade)?clamp(p.suavidade,0,30):12);
  const {amostras,comprimento}=caminho,n=amostras.length-1,passo=comprimento/n;
  const terreno=amostras.map(({x,z})=>altura(x,z));
  const janela=Math.max(1,Math.round((tipo==='br'?24:14)/passo));
  const suavizado=terreno.map((_,i)=>{
    let soma=0,peso=0;
    for(let j=Math.max(0,i-janela);j<=Math.min(n,i+janela);j++){
      const w=janela+1-Math.abs(j-i);soma+=terreno[j]*w;peso+=w;
    }
    return soma/peso;
  });
  // Envoltórias de inclinação: o perfil fica entre um corte e um aterro de custo semelhante.
  const baixo=suavizado.slice(),alto=suavizado.slice();
  for(let i=1;i<=n;i++){const limite=(amostras[i].roadS-amostras[i-1].roadS)*maxGrade;baixo[i]=Math.min(baixo[i],baixo[i-1]+limite);alto[i]=Math.max(alto[i],alto[i-1]-limite);}
  for(let i=n-1;i>=0;i--){const limite=(amostras[i+1].roadS-amostras[i].roadS)*maxGrade;baixo[i]=Math.min(baixo[i],baixo[i+1]+limite);alto[i]=Math.max(alto[i],alto[i+1]-limite);}
  for(let i=0;i<=n;i++)amostras[i].y=(baixo[i]+alto[i])/2;
  const pinos=[],cotasManuais=[];
  alturas.forEach((y,i)=>{
    if(y===null)return;
    const ref=caminho.referencias[i+Number(fechada)];
    if(pinos.at(-1)?.i===ref)pinos.pop();
    pinos.push({i:ref,y});
    if(!p.pontos[ordem[i]][3])cotasManuais.push(ref);
  });
  const pinosRaio=ROAD_PINRAIO_ON?roadAlturasEditadasRaio(amostras,pinos,tipo):(roadAlturasEditadas(amostras,pinos,maxGrade),null);
  if(fechada){
    const media=(amostras[0].y+amostras[n].y)*.5;
    const inicio=amostras[caminho.referencias[1]].roadS;
    const fim=comprimento-amostras[caminho.referencias.at(-2)].roadS;
    for(const a of amostras){
      const peso=Math.max(1-smooth(0,Math.max(.01,inicio),a.roadS),
        1-smooth(0,Math.max(.01,fim),comprimento-a.roadS));
      a.y=lerp(a.y,media,peso);
    }
  }
  if(ROAD_FIT_CURV_ON&&tipo!=='terra')roadLimitarCurvaturaVertical(amostras,pinos.map(p=>p.i),.06/(CS*CS));
  const cotas=[];
  ordem.forEach((original,i)=>{cotas[original]=amostras[caminho.referencias[i+Number(fechada)]].y;});
  let inclinacao=0;
  for(let i=0;i<=n;i++){
    amostras[i].roadObra=amostras[i].y-terreno[i];
    if(i)inclinacao=Math.max(inclinacao,Math.abs(amostras[i].y-amostras[i-1].y)/Math.max(.001,amostras[i].roadS-amostras[i-1].roadS));
  }
  const rebaixo=tipo==='terra'?clamp(Number.isFinite(p.rebaixo)?p.rebaixo:.4,0,1.5):0;   // estrada de chão: quanto ela fica abaixo das beiradas (estrada-terra.js)
  return {...caminho,rebaixo,tipo,largura,calcada,maxGrade,cotas,inclinacao,fechada,
    cotasFixas:pinos.map(pino=>pino.i),cotasManuais,pinosRaio:pinosRaio?pinosRaio.map(q=>({i:q.i,s:q.s,R:q.R,d:q.d,manual:cotasManuais.includes(q.i)})):null,
    encaixeInicio:!!p.pontos[ordem[0]][3],encaixeFim:!!p.pontos[ordem.at(-1)][3],
    obra:Math.max(...terreno.map((h,i)=>Math.abs(h-amostras[i].y)))};
}
function pontoNaVia(perfil,fracao){
  const {amostras,comprimento}=perfil,s=clamp(fracao,0,1)*comprimento;
  let a=0,b=amostras.length-1;
  while(b-a>1){
    const meio=(a+b)>>1;
    if(amostras[meio].roadS<s)a=meio;else b=meio;
  }
  const inicio=amostras[a],fim=amostras[b];
  const t=(s-inicio.roadS)/Math.max(.001,fim.roadS-inicio.roadS);
  return [lerp(inicio.x,fim.x,t),lerp(inicio.z,fim.z,t),lerp(inicio.y,fim.y,t)];
}
function resolverPontosVia(p,obterPerfil){
  return (Array.isArray(p.pontos)?p.pontos:[]).map(ponto=>{
    const encaixe=ponto?.[3];
    const perfil=encaixe&&Number.isFinite(encaixe.fracao)&&obterPerfil(encaixe.id);
    // encaixe órfão (a via de destino não existe mais): sem o y velho como pino fantasma (lote 2, passo 1)
    if(ROAD_PINRAIO_ON&&encaixe&&Number.isFinite(encaixe.fracao)&&!perfil)return ponto.slice(0,2);
    return perfil?[...pontoNaVia(perfil,encaixe.fracao),encaixe]:ponto?.slice?.(0,3)??ponto;
  });
}
/* Passo 6 (lote 2): CRUZAMENTO NUMA ALTURA SÓ. Em cada encontro (Roads.encontrosDeNivel) todos os braços ganham o MESMO nível dentro de um platô de PL m (cobre o remendo: portas a ~22-36 m do nó) e voltam ao
   perfil próprio numa transição suave de T m (15-40 m; T cresce com o desnível para a rampa de saída não passar de ~0,75 x a inclinação máxima da classe). Nível = cota dos braços TRAVADOS A MÃO (pino manual
   perto do nó) ou, sem pino, o braço de maior classe (br > rua > terra; empate = média): a via principal quase não se mexe e a secundária se acomoda. Braço travado não é tocado. a.roadJunc (0-1) marca
   o platô para o encaixe do asfalto (roadEncaixarAsfalto) não desfazer o nível. ?nojuncao2=1 = nivelamento antigo (só > 65 cm e sem pinos). */
function roadNivelarEncontros(ids){
  if(typeof Roads==='undefined'||ROAD_BEDS.size<2){ROAD_ENCONTROS=[];return;}
  const RANK={br:3,rua:2,terra:1};
  let encontros;
  if(ids&&ROAD_ENCONTROS)encontros=ROAD_ENCONTROS.filter(e=>e.some(q=>ids.has(q.id)));   // lote 3: só os encontros das vias recalculadas (topologia xz guardada da carga completa)
  else{
    const perfis=[...ROAD_BEDS].filter(([,pf])=>pf);
    const rede=perfis.map(([id,pf])=>({id,tipo:pf.tipo,largura:pf.largura,calcada:pf.calcada,fechada:pf.fechada,samples:pf.amostras.map(a=>[a.x,a.y,a.z])}));
    encontros=ROAD_ENCONTROS=Roads.encontrosDeNivel(rede);
  }
  for(const encontro of encontros){
    const borda=Math.max(...encontro.map(({id})=>{const pf=ROAD_BEDS.get(id);return pf.largura/2+pf.calcada;}));
    const PL=clamp(3.6*borda+4,24,48);
    const pts=encontro.map(({id,s})=>{
      const pf=ROAD_BEDS.get(id),am=pf.amostras;
      let a=0,b=am.length-1;
      while(b-a>1){const i=(a+b)>>1;if(am[i].roadS<s)a=i;else b=i;}
      const i=s-am[a].roadS<=am[b].roadS-s?a:b;
      const travada=pf.cotasManuais.some(k=>Math.abs(am[k].roadS-s)<PL+15);
      return {id,pf,am,i,s:am[i].roadS,y:am[i].y,travada,rank:RANK[pf.tipo]||1};
    });
    let nivel;
    const travadas=pts.filter(p=>p.travada);
    if(travadas.length)nivel=travadas.reduce((u,p)=>u+p.y,0)/travadas.length;
    else{const top=Math.max(...pts.map(p=>p.rank)),ps=pts.filter(p=>p.rank===top);nivel=ps.reduce((u,p)=>u+p.y,0)/ps.length;}
    for(const p of pts){
      if(p.travada||p.pf.fechada)continue;
      let delta=0;
      for(const c of p.am)if(Math.abs(c.roadS-p.s)<=PL)delta=Math.max(delta,Math.abs(nivel-c.y));
      const T=clamp(2*delta/Math.max(.02,p.pf.maxGrade||.1),15,40);
      for(const c of p.am){
        const ds=Math.abs(c.roadS-p.s);
        if(ds>=PL+T)continue;
        const w=ds<=PL?1:1-smooth(PL,PL+T,ds),d=(nivel-c.y)*w;
        c.y+=d;c.roadObra+=d;c.roadJunc=Math.max(c.roadJunc||0,w);
      }
    }
  }
}
function roadAjustarEncontros(){
  if(ROAD_JUNCAO2_ON)return roadNivelarEncontros();
  if(typeof Roads==='undefined'||ROAD_BEDS.size<2)return;
  const perfis=[...ROAD_BEDS].filter(([,pf])=>pf);
  const rede=perfis.map(([id,pf])=>({id,tipo:pf.tipo,largura:pf.largura,calcada:pf.calcada,
    fechada:pf.fechada,samples:pf.amostras.map(a=>[a.x,a.y,a.z])}));
  const ajustes=new Map();
  for(const encontro of Roads.encontrosDeNivel(rede)){
    const pontos=encontro.map(({id,s})=>{
      const pf=ROAD_BEDS.get(id),am=pf.amostras;
      let a=0,b=am.length-1;
      while(b-a>1){const i=(a+b)>>1;if(am[i].roadS<s)a=i;else b=i;}
      const i=s-am[a].roadS<=am[b].roadS-s?a:b;
      const trechoManual=!ROAD_PINRAIO_ON&&pf.cotasManuais.some(k=>k<i)&&pf.cotasManuais.some(k=>k>i);   // lote 2: o pino só vale perto dele (raio), não em todo o trecho entre o primeiro e o último
      const fixa=trechoManual||pf.cotasFixas.some(k=>Math.abs(am[k].roadS-s)<24);
      return {id,pf,i,y:am[i].y,fixa};
    });
    const alturas=pontos.map(p=>p.y),dif=Math.max(...alturas)-Math.min(...alturas);
    // Cotas editadas perto do cruzamento indicam que o desnível pode ser intencional.
    const ajustar=dif>.65&&pontos.every(p=>!p.fixa);
    const nivel=alturas.reduce((a,b)=>a+b,0)/alturas.length;
    for(const p of pontos){
      if(!ajustes.has(p.id))ajustes.set(p.id,new Map());
      ajustes.get(p.id).set(p.i,ajustar?nivel-p.y:0);
    }
  }
  for(const [id,alvos] of ajustes){
    if(![...alvos.values()].some(d=>d!==0))continue;
    const pf=ROAD_BEDS.get(id),am=pf.amostras,n=am.length-1;
    for(const i of pf.cotasFixas)alvos.set(i,0);
    if(pf.fechada){alvos.set(0,0);alvos.set(n,0);}
    const distribuir=[...alvos].sort((a,b)=>a[0]-b[0]);
    const cortes=distribuir.map(([i,d])=>({s:am[i].roadS,d}));
    const perfil=[];
    for(let i=0;i<cortes.length;i++){
      const a=cortes[i],anterior=cortes[i-1],seguinte=cortes[i+1];
      const raio=Math.max(14,Math.abs(a.d)*1.5/pf.maxGrade);
      if(a.d&&a.s-raio>0&&(!anterior||a.s-raio>anterior.s+(anterior.d?Math.abs(anterior.d)*1.5/pf.maxGrade:0)))
        perfil.push({s:a.s-raio,d:0});
      perfil.push(a);
      if(a.d&&a.s+raio<pf.comprimento&&(!seguinte||a.s+raio<seguinte.s-(seguinte.d?Math.abs(seguinte.d)*1.5/pf.maxGrade:0)))
        perfil.push({s:a.s+raio,d:0});
    }
    let k=0;
    for(const ponto of am){
      while(k+1<perfil.length&&ponto.roadS>perfil[k+1].s)k++;
      const a=perfil[k],b=perfil[k+1];
      const d=b?lerp(a.d,b.d,smooth(a.s,b.s,ponto.roadS)):a.d;
      ponto.y+=d;ponto.roadObra+=d;
    }
  }
}
/* Item 10 (G8): cut/fill com talude de inclinação limitada (Roads.daylight: corte 1V:1,5H, aterro 1V:2H, cantos suaves) no lugar do degradê antigo,
   e ponte/túnel (Roads.structureRuns: via >4 m acima ou >6 m abaixo do terreno por >=20/30 m) SEM corte nem aterro: sob ponte o terreno fica livre, sobre túnel fica
   intacto. Tudo em tempo de carga sobre HG: Hq, a malha e o LOD do terreno leem o mesmo HG, e o heightfield salvo não é tocado. ?noroads2=1 ou ?nocutfill=1 = degradê antigo. */
const ROADS_CUTFILL_ON=typeof Roads!=='undefined'&&typeof Roads.daylight==='function'&&!(typeof location!=='undefined'&&/[?&](noroads2|nocutfill)=1/.test(location.search));
// folga da plataforma do terreno sob o asfalto (m): a malha do asfalto fica a y+.065 (borda abaulada ~y-.03), então .12 deixa >= 9 cm de folga e o degrau visível cai de ~34 para ~9 cm
const ROAD_DROP_ASFALTO=.12;
/* Passo 5 (lote 2): com encontros de verdade nas pontas da ponte, o terreno volta a ser moldado (corte/aterro) ROAD_ESTR_TAPER m depois dela (antes 16 m, e a pista entrava no morro) */
const ROAD_ESTR_TAPER=ROAD_PONTES2_ON?4:16;
function roadMarcarEstruturas(lista){
  const taper=ROAD_ESTR_TAPER;
  for(const pf of lista||ROAD_BEDS.values()){
    if(!pf)continue;
    const am=pf.amostras,S=am.map(a=>a.roadS),D=am.map(a=>a.roadObra);
    let runs;
    if(ROAD_PONTES2_ON){
      // túneis como antes; PONTE só em rua/rodovia (estrada de terra = aterro + bueiro), com histerese 6(8)/3 m, vão mínimo 30 m e união a < 40 m; vão molhado > 6,1 m também liga (Roads.bridgeRuns)
      runs=Roads.structureRuns(S,D,{bridgeH:1e12});
      if(pf.tipo!=='terra'){
        const molhado=am.map(a=>roadBaseHeight(a.x,a.z)<WL-.02);
        runs=runs.concat(Roads.bridgeRuns(S,D,{on:pf.tipo==='br'?Roads.BRIDGE.onBr:Roads.BRIDGE.on,wet:molhado})).sort((a,b)=>a.s0-b.s0);
      }
    }else runs=Roads.structureRuns(S,D);
    pf.estruturas=runs;
    for(const a of am){
      let est=null,dist=Infinity;
      for(const q of runs){const d=Math.max(0,q.s0-a.roadS,a.roadS-q.s1);if(d<dist){dist=d;if(d===0)est=q.kind;}}
      a.roadEstrutura=est;a.roadDistEstr=dist;
      a.roadLivre=!!est||dist<taper;   // terreno solto da via aqui (ponte/túnel ou rampa de saída): pistas de terra e taludes não se apoiam nele
    }
  }
}
/* Passo 5 (lote 2): PLANO das pontes (pilares e encontros) e dos bueiros da estrada de terra. Só dados (a malha e a colisão saem de placements.js: mapRoadPonte); sem custo por quadro.
   Ponte (cada trecho 'bridge' de pf.estruturas): vão-alvo S pela altura média do greide (Roads.bridgePlan), pilares = ceil(L/S)-1 igualmente espaçados; cada pilar leva pórtico (< 9 m) ou martelo (>= 9 m)
   (Roads.pierSpec); a base de cada coluna fica 0,5 m ABAIXO do menor terreno da sua pegada (alturaTrianguloTerreno = a malha desenhada), com sapata. Encontros nas duas pontas.
   Bueiro (só estrada de terra, onde há aterro > 2 m sobre um ponto baixo do terreno natural): 1 a 3 tubos de Ø 0,6-1,5 m na base do aterro (vão <= 6,1 m), visual. */
function roadPlanejarPontes(pf){
  pf.pontes=[];pf.bueiros=[];
  if(!ROAD_PONTES2_ON||!pf.amostras)return;
  const am=pf.amostras,W=pf.largura+2*pf.calcada,nAm=am.length;
  const noEstacao=sEst=>{
    let a=0,b=nAm-1;while(b-a>1){const m=(a+b)>>1;if(am[m].roadS<sEst)a=m;else b=m;}
    const t=clamp((sEst-am[a].roadS)/Math.max(1e-6,am[b].roadS-am[a].roadS),0,1);
    const nx=lerp(am[a].roadNormal[0],am[b].roadNormal[0],t),nz=lerp(am[a].roadNormal[1],am[b].roadNormal[1],t),l=Math.hypot(nx,nz)||1;
    return {s:sEst,x:lerp(am[a].x,am[b].x,t),z:lerp(am[a].z,am[b].z,t),y:lerp(am[a].y,am[b].y,t),nx:nx/l,nz:nz/l,tx:-nz/l,tz:nx/l};
  };
  const solo=(x,z,r)=>{let m=Infinity;for(const [dx,dz] of [[0,0],[r,0],[-r,0],[0,r],[0,-r],[r,r],[-r,-r],[r,-r],[-r,r]]){const h=alturaTrianguloTerreno(x+dx,z+dz);if(h>-5)m=Math.min(m,h);}return m;};
  for(const q of pf.estruturas||[]){
    if(q.kind!=='bridge')continue;
    const L=q.s1-q.s0;let soma=0,k=0;
    for(const a of am)if(a.roadS>=q.s0&&a.roadS<=q.s1){soma+=a.roadObra;k++;}
    const H=k?soma/k:0,plano=Roads.bridgePlan({L,H}),ponte={s0:q.s0,s1:q.s1,L,H,W,calcada:pf.calcada,largura:pf.largura,...plano,pilares:[],encontros:[]};
    const fundo=p=>p.y+.065-plano.espessura;
    for(const dist of plano.posicoes){
      const p=noEstacao(q.s0+dist),u=fundo(p),spec0=Roads.pierSpec(u-solo(p.x,p.z,.5),W);
      const spec=Roads.pierSpec(u-Math.min(...(spec0.nCol===1?[0]:Array.from({length:spec0.nCol},(_,i)=>-spec0.capW/2+i*spec0.espacamento)).map(o=>solo(p.x+p.nx*o,p.z+p.nz*o,spec0.D/2))),W);
      const offs=spec.nCol===1?[0]:Array.from({length:spec.nCol},(_,i)=>-spec.capW/2+i*spec.espacamento);
      const cols=offs.map(o=>{const x=p.x+p.nx*o,z=p.z+p.nz*o,g=solo(x,z,spec.D/2+.8);return {x,z,off:o,chao:g,base:g-.5};});
      const Hp=u-Math.min(...cols.map(c=>c.chao));
      ponte.pilares.push({s:p.s,x:p.x,z:p.z,tx:p.tx,tz:p.tz,nx:p.nx,nz:p.nz,u,Hp,...spec,cols});
    }
    for(const lado of [0,1]){
      const p=noEstacao(lado?q.s1:q.s0);let g=Infinity;
      for(let f=-1;f<=1;f+=.5)g=Math.min(g,solo(p.x+p.nx*f*W/2,p.z+p.nz*f*W/2,.8));
      ponte.encontros.push({s:p.s,dir:lado?-1:1,x:p.x,z:p.z,tx:p.tx,tz:p.tz,nx:p.nx,nz:p.nz,u:fundo(p),y:p.y,chao:g,base:g-.6});
    }
    pf.pontes.push(ponte);
  }
  if(pf.tipo==='terra'){
    let r=null;const runs=[];
    for(let i=0;i<nAm;i++){
      if(am[i].roadObra>1.5&&!am[i].roadEstrutura){if(!r)r={i0:i,i1:i,max:0};r.i1=i;r.max=Math.max(r.max,am[i].roadObra);}
      else if(r){runs.push(r);r=null;}
    }
    if(r)runs.push(r);
    for(const q of runs){
      if(q.max<2||am[q.i1].roadS-am[q.i0].roadS<8)continue;
      const pontos=[];let melhor=q.i0;
      for(let i=q.i0;i<=q.i1;i++)if(roadBaseHeight(am[i].x,am[i].z)<roadBaseHeight(am[melhor].x,am[melhor].z))melhor=i;
      pontos.push(melhor);
      const comp=am[q.i1].roadS-am[q.i0].roadS;
      if(comp>140)for(let sEst=am[q.i0].roadS+70;sEst<am[q.i1].roadS-40;sEst+=70){   // aterro longo: um bueiro a cada ~70 m, no ponto mais baixo da janela
        let b=-1,bh=Infinity;for(let i=q.i0;i<=q.i1;i++)if(Math.abs(am[i].roadS-sEst)<20){const h=roadBaseHeight(am[i].x,am[i].z);if(h<bh){bh=h;b=i;}}
        if(b>=0&&pontos.every(j=>Math.abs(am[j].roadS-am[b].roadS)>35))pontos.push(b);
      }
      for(const i of pontos){
        const c=am[i],p=noEstacao(c.roadS),chao=roadBaseHeight(p.x,p.z),Hs=c.y-chao,diam=Hs<3?.9:Hs<5?1.2:1.5,n=Hs<3?1:Hs<5?2:3;
        if(Hs<1.5)continue;
        pf.bueiros.push({s:p.s,x:p.x,z:p.z,nx:p.nx,nz:p.nz,tx:p.tx,tz:p.tz,y:c.y,chao,H:Hs,diam,n,vao:Math.min(6.1,n*diam*1.5),comp:pf.largura+4*Hs+2});
      }
    }
  }
}
/* Passo 4: a plataforma do terreno sob o asfalto é plana por vértice da grade (6-8 m) e a malha do terreno é triangular: entre os vértices a superfície é um plano, enquanto o greide é uma
   curva (curvatura vertical, curvas horizontais, pontas da via), então só o corte/aterro "por vértice" deixa a pista 2-9 cm fora do greide. Duas rodadas de:
   (1) mínimos quadrados nos vértices da plataforma de cada via (dentro de largura/2+calçada+1,45 célula; médias ponderadas pelos pesos baricêntricos, 40 passadas em arrays tipados) para
       os TRIÂNGULOS do terreno final passarem o mais perto possível do greide (y do eixo - folga) em pontos a cada ~1,7 m do eixo e em 6 posições da largura;
   (2) o greide é "encaixado" no que a malha consegue representar: y do eixo = terreno final no eixo + folga (deslocamento de poucos cm, só fora de ponte/cabeceira e longe de cotas travadas),
       então o plano da pista (y+0,065 + caimento) e o terreno concordam a +-2 cm. Só asfalto: a pista de terra segue o terreno por construção.
   Altera HG/ROAD_TERRAIN/alterados e as amostras (y e roadObra) depois do Roads.shapeTerrain. ?noroadasfalto=1 = sem encaixe. */
function roadEncaixarAsfalto(perfis,alterados,G){
  /* G (lote 3, reconformação incremental) = {ix0,ix1,iz0,iz1 (vértices que podem mudar), sx0,sx1,sz0,sz1 (metros: amostras que entram)}; sem G = mapa inteiro */
  const folgaEstr=ROAD_ESTR_TAPER,amDentro=G?c=>c.x>=G.sx0&&c.x<=G.sx1&&c.z>=G.sz0&&c.z<=G.sz1:()=>true;
  const vtxLivre=G?v=>{const ix=v%W1,iz=(v-ix)/W1;return ix>=G.ix0&&ix<=G.ix1&&iz>=G.iz0&&iz<=G.iz1;}:()=>true;
  for(let rodada=0;rodada<2;rodada++){
    const ids=new Map(),vert=[],P=[];
    const compacto=v=>{let k=ids.get(v);if(k===undefined){k=vert.length;ids.set(v,k);vert.push(v);}return k;};
    for(const pf of perfis){
      if(pf.tipo==='terra')continue;
      const am=pf.amostras,metade=pf.largura/2,borda=metade+pf.calcada,plataforma=borda+CS*1.45-1e-3;
      for(let k=0;k<am.length;k+=(k+4<am.length||k===am.length-1?4:am.length-1-k)){
        const c=am[k];
        if(c.roadEstrutura||(c.roadDistEstr!==undefined&&c.roadDistEstr<folgaEstr)||!amDentro(c))continue;
        const nx=c.roadNormal[0],nz=c.roadNormal[1];
        for(const f of [-1,-.6,-.2,.2,.6,1]){
          const x=c.x+nx*f*borda,z=c.z+nz*f*borda,fx=(x-X0)/CS,fz=(z-Z0)/CS;
          if(fx<0||fz<0||fx>=NX||fz>=NZ)continue;
          const ix=Math.floor(fx),iz=Math.floor(fz),tx=fx-ix,tz=fz-iz,i=iz*W1+ix;
          const sup=tx+tz<=1,va=sup?i:i+W1+1,vb=sup?i+1:i+W1,vc=sup?i+W1:i+1,wb=sup?tx:1-tx,wc=sup?tz:1-tz,wa=1-wb-wc;
          const ad=v=>Math.hypot(X0+(v%W1)*CS-c.x,Z0+Math.floor(v/W1)*CS-c.z)<=plataforma;
          P.push([compacto(va),compacto(vb),compacto(vc),wa,wb,wc,c.y-ROAD_DROP_ASFALTO,ad(va),ad(vb),ad(vc)]);
        }
      }
    }
    if(!P.length)return;
    const n=vert.length,base=new Float64Array(n),corr=new Float64Array(n),num=new Float64Array(n),den=new Float64Array(n),livre=new Uint8Array(n);
    for(let k=0;k<n;k++){base[k]=HG[vert[k]];livre[k]=vtxLivre(vert[k])?1:0;}
    for(let passada=0;passada<40;passada++){
      num.fill(0);den.fill(0);
      for(let q=0;q<P.length;q++){
        const p=P[q],a=p[0],b=p[1],c=p[2],wa=p[3],wb=p[4],wc=p[5];
        const r=p[6]-(wa*(base[a]+corr[a])+wb*(base[b]+corr[b])+wc*(base[c]+corr[c]));
        if(p[7]&&wa>1e-6){num[a]+=wa*r;den[a]+=wa;}
        if(p[8]&&wb>1e-6){num[b]+=wb*r;den[b]+=wb;}
        if(p[9]&&wc>1e-6){num[c]+=wc*r;den[c]+=wc;}
      }
      for(let k=0;k<n;k++)if(den[k]>0&&livre[k])corr[k]=Math.max(-1.5,Math.min(1.5,corr[k]+.85*num[k]/den[k]));
    }
    for(let k=0;k<n;k++)if(Math.abs(corr[k])>1e-5){const v=vert[k];HG[v]+=corr[k];ROAD_TERRAIN.set(v,(ROAD_TERRAIN.get(v)||0)+corr[k]);alterados.add(v);}
    // (2) o greide acompanha o que o terreno final consegue representar (poucos cm)
    for(const pf of perfis){
      if(pf.tipo==='terra')continue;
      const am=pf.amostras,travadas=pf.cotasFixas||[];
      for(let k=0;k<am.length;k++){
        const c=am[k];
        if(c.roadEstrutura||(c.roadDistEstr!==undefined&&c.roadDistEstr<folgaEstr)||!amDentro(c))continue;
        if(travadas.some(t=>Math.abs(t-k)<=8))continue;
        const th=alturaTrianguloTerreno(c.x,c.z);if(th<-5)continue;
        const y=th+ROAD_DROP_ASFALTO,dEst=c.roadDistEstr,wE=ROAD_PONTES2_ON&&dEst!==undefined&&isFinite(dEst)?smooth(folgaEstr,folgaEstr+16,dEst):1,dy=clamp(y-c.y,-.15,.15)*wE*(1-(c.roadJunc||0));   // lote 2: o ajuste nasce aos poucos depois da cabeceira (sem degrau no greide)
        c.y+=dy;c.roadObra+=dy;
      }
    }
    if(ROAD_PONTES2_ON&&rodada===1)roadAparaCabeceira(perfis,alterados,G);
  }
}
/* Lote 2: perto da cabeceira da ponte a grade de 8 m não resolve a subida do aterro e o terreno passa a poucos decímetros ACIMA do asfalto (a pista afunda no morro). Aqui, nos trechos
   até ROAD_ESTR_TAPER+16 m depois da estrutura, os vértices dentro da pegada da pista (largura/2 + calçada) nunca ficam acima do asfalto (c.y - queda). */
function roadAparaCabeceira(perfis,alterados,G){
  const lim=ROAD_ESTR_TAPER+16,amDentro=G?c=>c.x>=G.sx0&&c.x<=G.sx1&&c.z>=G.sz0&&c.z<=G.sz1:()=>true;
  for(const pf of perfis){
    if(pf.tipo==='terra')continue;
    const am=pf.amostras,borda=pf.largura/2+pf.calcada,melhor=new Map();   // vértice -> amostra mais próxima da MESMA via (só ela decide)
    for(let k=0;k<am.length;k++){
      const c=am[k];
      if(c.roadDistEstr===undefined||!(c.roadDistEstr<lim+borda+4)||!amDentro(c))continue;
      const dentro=!c.roadEstrutura&&c.roadDistEstr<lim,ix0=Math.floor((c.x-borda-X0)/CS),ix1=Math.ceil((c.x+borda-X0)/CS),iz0=Math.floor((c.z-borda-Z0)/CS),iz1=Math.ceil((c.z+borda-Z0)/CS);
      for(let iz=Math.max(0,iz0);iz<=Math.min(NZ,iz1);iz++)for(let ix=Math.max(0,ix0);ix<=Math.min(NX,ix1);ix++){
        const d=Math.hypot(X0+ix*CS-c.x,Z0+iz*CS-c.z);
        if(d>borda)continue;
        if(G&&(ix<G.ix0||ix>G.ix1||iz<G.iz0||iz>G.iz1))continue;
        const v=iz*W1+ix,m=melhor.get(v);
        if(!m||d<m.d)melhor.set(v,{d,alvo:c.y-ROAD_DROP_ASFALTO,dentro});
      }
    }
    for(const [v,m] of melhor){
      if(!m.dentro)continue;
      const d=HG[v]-m.alvo;
      if(d>.01){HG[v]-=d;ROAD_TERRAIN.set(v,(ROAD_TERRAIN.get(v)||0)-d);alterados.add(v);}
    }
  }
}
/* LOTE 3: guarda, por amostra, o greide ANTES do ajuste fino do asfalto (yPerfil/obraPerfil: o que Roads.shapeTerrain e a reconformação incremental usam) e a caixa da via */
function roadCapturarPerfil(pf){
  let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
  for(const a of pf.amostras){a.yPerfil=a.y;a.obraPerfil=a.roadObra;if(a.x<x0)x0=a.x;if(a.x>x1)x1=a.x;if(a.z<z0)z0=a.z;if(a.z>z1)z1=a.z;}
  pf.bbox={x0,x1,z0,z1};
}
function roadRegistrarCelulas(id,perfil){
  const {amostras,largura,calcada}=perfil;
  for(let k=1;k<amostras.length;k++){
    const a=amostras[k-1],b=amostras[k],dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz;
    if(l2<1e-8)continue;
    const pista=largura/2,limite=pista+calcada,segmento={a,b,dx,dz,l2,pista,limite,tipo:perfil.tipo,id,k,perfil};
    for(let x=Math.floor((Math.min(a.x,b.x)-limite)/ROAD_CELL_SIZE);x<=Math.floor((Math.max(a.x,b.x)+limite)/ROAD_CELL_SIZE);x++)
      for(let z=Math.floor((Math.min(a.z,b.z)-limite)/ROAD_CELL_SIZE);z<=Math.floor((Math.max(a.z,b.z)+limite)/ROAD_CELL_SIZE);z++){
        const key=x+','+z;
        if(!ROAD_CELLS.has(key))ROAD_CELLS.set(key,[]);
        ROAD_CELLS.get(key).push(segmento);
      }
  }
}
function aplicarTerrenoVias(objetos){
  const r=aplicarTerrenoViasBase(objetos);
  if(typeof TerrenoDetalhe!=='undefined')TerrenoDetalhe.viasMudaram();
  if(LOD_VIAS_HOOK)LOD_VIAS_HOOK();
  return r;
}
function aplicarTerrenoViasBase(objetos){
  for(const [i,delta] of ROAD_TERRAIN)HG[i]-=delta;
  const alterados=new Set(ROAD_TERRAIN.keys());
  ROAD_TERRAIN.clear();ROAD_BEDS.clear();ROAD_CELLS.clear();
  const alvos=new Map();
  const vias=new Map((objetos||[]).filter(def=>def?.ref==='via-spline').map(def=>[def.id,def]));
  ROAD_OBJETOS=objetos||[];ROAD_DEFS=vias;ROAD_ENCONTROS=null;
  const calculando=new Set();
  function obterPerfil(id){
    if(ROAD_BEDS.has(id))return ROAD_BEDS.get(id);
    if(!vias.has(id)||calculando.has(id))return null;
    calculando.add(id);
    const p=vias.get(id).p||{};
    const perfil=roadGrade({...p,pontos:resolverPontosVia(p,obterPerfil)},roadBaseHeight);
    calculando.delete(id);
    if(perfil)for(const a of perfil.amostras)a.yBruto=a.y;   // lote 3: greide bruto (um encaixe em outra via lê ESTE, não o já nivelado)
    ROAD_BEDS.set(id,perfil);
    return perfil;
  }
  for(const id of vias.keys())obterPerfil(id);
  roadAjustarEncontros();
  if(ROADS_CUTFILL_ON)roadMarcarEstruturas();
  for(const pf of ROAD_BEDS.values())if(pf)roadCapturarPerfil(pf);
  const CF=ROADS_CUTFILL_ON?Roads.CUTFILL:null;
  for(const def of vias.values()){
    const perfil=ROAD_BEDS.get(def.id);
    if(!perfil)continue;
    const {amostras,largura,calcada}=perfil;
    // A pista deve caber na face inteira do terreno, inclusive quando cruza a diagonal da grade.
    const centro=largura/2+calcada+CS*1.45;
    for(let k=1;k<amostras.length;k++){
      const a=amostras[k-1],b=amostras[k],dx=b.x-a.x,dz=b.z-a.z,l2=dx*dx+dz*dz;
      if(l2<1e-8)continue;
      const pista=largura/2,limite=pista+calcada;
      const segmento={a,b,dx,dz,l2,pista,limite,tipo:perfil.tipo,id:def.id,k,perfil};
      for(let x=Math.floor((Math.min(a.x,b.x)-limite)/ROAD_CELL_SIZE);x<=Math.floor((Math.max(a.x,b.x)+limite)/ROAD_CELL_SIZE);x++)
        for(let z=Math.floor((Math.min(a.z,b.z)-limite)/ROAD_CELL_SIZE);z<=Math.floor((Math.max(a.z,b.z)+limite)/ROAD_CELL_SIZE);z++){
          const key=x+','+z;
          if(!ROAD_CELLS.has(key))ROAD_CELLS.set(key,[]);
          ROAD_CELLS.get(key).push(segmento);
        }
      if(CF||(k%4&&k!==amostras.length-1))continue;   // com o item 10 o terreno é moldado por Roads.shapeTerrain (abaixo)
      const inicio=amostras[Math.max(0,k-(k%4||4))];
      const vx=b.x-inicio.x,vz=b.z-inicio.z,dist2=vx*vx+vz*vz;
      if(dist2<1e-8)continue;
      const abertura=clamp(12+2.4*Math.max(Math.abs(inicio.roadObra),Math.abs(b.roadObra)),14,72),faixa=centro+abertura;
      const x0=Math.max(0,Math.ceil((Math.min(inicio.x,b.x)-faixa-X0)/CS)),x1=Math.min(NX,Math.floor((Math.max(inicio.x,b.x)+faixa-X0)/CS));
      const z0=Math.max(0,Math.ceil((Math.min(inicio.z,b.z)-faixa-Z0)/CS)),z1=Math.min(NZ,Math.floor((Math.max(inicio.z,b.z)+faixa-Z0)/CS));
      for(let iz=z0;iz<=z1;iz++)for(let ix=x0;ix<=x1;ix++){
        const x=X0+ix*CS-inicio.x,z=Z0+iz*CS-inicio.z,t=clamp((x*vx+z*vz)/dist2,0,1);
        const d=Math.hypot(x-t*vx,z-t*vz);
        if(d>=faixa)continue;
        const i=iz*W1+ix,atual=alvos.get(i);
        const peso=1-smooth(centro,faixa,d);
        if(!atual||peso>atual.peso||(peso===atual.peso&&d<atual.d))
          alvos.set(i,{d,y:lerp(inicio.y,b.y,t)-.28,peso});
      }
    }
  }
  if(CF){
    const perfis=[...vias.values()].map(def=>ROAD_BEDS.get(def.id)).filter(Boolean);
    const deltas=Roads.shapeTerrain({HG,W1,NX,NZ,X0,Z0,CS,yKey:'yPerfil',platformExclusive:ROAD_JUNCAO2_ON,cutfill:ROAD_PONTES2_ON?{structTaper:ROAD_ESTR_TAPER}:undefined,roads:perfis.map(p=>({amostras:p.amostras,largura:p.largura,calcada:p.calcada,drop:p.tipo==='terra'?ROAD_DROP_TERRA:ROAD_DROP_ASFALTO}))});
    for(const [i,d] of deltas){HG[i]+=d;ROAD_TERRAIN.set(i,d);alterados.add(i);}
    if(ROAD_FIT_LSQ_ON)roadEncaixarAsfalto(perfis,alterados);   // passo 4
    if(ROAD_PONTES2_ON)for(const pf of perfis)roadPlanejarPontes(pf);   // passo 5: pilares/encontros/bueiros
    return alterados;
  }
  for(const [i,{y,peso}] of alvos){
    const base=HG[i];HG[i]=lerp(base,y,peso);ROAD_TERRAIN.set(i,HG[i]-base);alterados.add(i);
  }
  return alterados;
}
/* ---------------- LOTE 3 (passo 7): A VIA REAGE AO TERRENO ESCULPIDO ----------------
   roadsReconformar(caixa): o terreno NATURAL (heightfield + relevo esculpido, = HG - ROAD_TERRAIN) mudou dentro de caixa {x0,x1,z0,z1} (metros). Sempre re-carimba a partir do natural (a plataforma/talude das vias é função do natural):
     1. vias cujo greide depende do terreno alterado (amostra dentro da caixa) + as ligadas a elas (encontros de nível, encaixes) refazem o greide com roadGrade (pinos de raio finito, rampa máxima, nivelamento dos
        cruzamentos, pontes); o que mudou de verdade (> 0,2 mm) define a região suja (+ o alcance do talude, ~80 m) e a região é alargada em 3 células (escrita) + 3 (cálculo, ancora nas bordas);
     2. dentro dela: desfaz o carimbo (ROAD_TERRAIN), Roads.shapeTerrain com rect, ajuste fino do asfalto (roadEncaixarAsfalto com rect), pilares/encontros das pontes; as amostras de fora não são tocadas.
   O resultado tem de ser IGUAL ao de aplicarTerrenoVias na grade inteira (tools/test-roads-sculpt.js: <= 1 mm). Região grande (> 30% da grade) ou algum caso fora do previsto = reconstrução completa (res.completo).
   Devolve {completo, vias:[ids que precisam de nova malha], regiao:{ix0,ix1,iz0,iz1 (vértices alterados)}, ms, partes} ou null (sem vias / ?nopistareage=1). Quem chama atualiza a malha do terreno (regiao), as malhas das vias, os remendos e a colisão. */
function roadsReconformar(caixa,opt){
  opt=opt||{};
  if(!ROAD_BEDS.size||!(ROAD_REAGE_ON||opt.forcar))return null;
  const t0=performance.now(),res={completo:false,motivo:'',vias:[],regiao:null,mundo:null,ms:0,partes:{},C:[]};
  const marca=nome=>{res.partes[nome]=+(performance.now()-t0).toFixed(2);};
  const completo=motivo=>{
    res.completo=true;res.motivo=motivo;
    const alt=aplicarTerrenoVias(ROAD_OBJETOS);
    res.vias=[...ROAD_BEDS.keys()];
    let a=NX,b=0,c=NZ,d=0;for(const i of alt){const x=i%W1,z=(i-x)/W1;if(x<a)a=x;if(x>b)b=x;if(z<c)c=z;if(z>d)d=z;}
    res.regiao=alt.size?{ix0:Math.max(0,a-1),ix1:Math.min(NX,b+1),iz0:Math.max(0,c-1),iz1:Math.min(NZ,d+1)}:null;
    res.ms=performance.now()-t0;return res;
  };
  if(opt.completo)return completo('pedido');
  if(!ROAD_JUNCAO2_ON||!ROADS_CUTFILL_ON||typeof Roads==='undefined'||!ROAD_ENCONTROS)return completo('modo antigo');
  const CF=Roads.CUTFILL,E=32,PAD_W=3,PAD_C=3;
  const dentro=(a,r,m)=>a.x>=r.x0-m&&a.x<=r.x1+m&&a.z>=r.z0-m&&a.z<=r.z1+m;
  const faixaDe=pf=>pf.largura/2+pf.calcada+CS*1.45+CF.reach+CF.taper+4;
  // 1) vias afetadas: greide depende do terreno natural nas amostras
  const C=new Set();
  for(const [id,pf] of ROAD_BEDS){if(!pf)continue;for(const a of pf.amostras)if(dentro(a,caixa,CS*1.5)){C.add(id);break;}}
  for(let mudou=true;mudou;){
    mudou=false;
    for(const e of ROAD_ENCONTROS)if(e.some(q=>C.has(q.id)))for(const q of e)if(!C.has(q.id)&&ROAD_BEDS.get(q.id)){C.add(q.id);mudou=true;}
    for(const [id,def] of ROAD_DEFS){
      if(C.has(id)||!ROAD_BEDS.get(id))continue;
      const pts=def.p&&def.p.pontos;
      if(Array.isArray(pts)&&pts.some(q=>q&&q[3]&&C.has(q[3].id))){C.add(id);mudou=true;}
    }
  }
  res.C=[...C];
  // sem via com greide afetado: ainda pode haver plataforma/talude (alcance ~80 m) sob a caixa
  if(!C.size){
    let perto=false;
    for(const pf of ROAD_BEDS.values()){if(!pf)continue;const f=faixaDe(pf);for(const a of pf.amostras)if(dentro(a,caixa,f)){perto=true;break;}if(perto)break;}
    if(!perto){res.ms=performance.now()-t0;return res;}
  }
  for(const id of C)if(!ROAD_DEFS.get(id))return completo('via sem definicao');
  // 2) greide novo das vias afetadas
  const velhos=new Map(),novos=new Map(),shims=new Map(),calculando=new Set();
  for(const id of C)velhos.set(id,ROAD_BEDS.get(id));
  const obter=id=>{
    if(novos.has(id))return novos.get(id);
    if(!C.has(id)){
      let sh=shims.get(id);const pf=ROAD_BEDS.get(id);if(!pf)return null;
      if(!sh)shims.set(id,sh={comprimento:pf.comprimento,amostras:pf.amostras.map(a=>({roadS:a.roadS,x:a.x,y:a.yBruto,z:a.z}))});   // o encaixe lê o greide BRUTO da via-pai (como na carga completa)
      return sh;
    }
    if(calculando.has(id))return null;
    calculando.add(id);
    const p=ROAD_DEFS.get(id).p||{},pf=roadGrade({...p,pontos:resolverPontosVia(p,obter)},roadBaseHeight);
    calculando.delete(id);
    if(pf)for(const a of pf.amostras)a.yBruto=a.y;
    novos.set(id,pf);return pf;
  };
  for(const id of C)obter(id);
  for(const id of C){const o=velhos.get(id),n=novos.get(id);if(!o||!n||o.amostras.length!==n.amostras.length)return completo('amostras mudaram');}
  for(const [id,pf] of novos)ROAD_BEDS.set(id,pf);
  roadNivelarEncontros(C);
  roadMarcarEstruturas([...novos.values()]);
  for(const pf of novos.values())roadCapturarPerfil(pf);
  marca('greide');
  // 3) região suja: caixa + amostras cujo greide/estrutura mudou, cada uma com o alcance do talude
  const R={x0:caixa.x0,x1:caixa.x1,z0:caixa.z0,z1:caixa.z1};
  let mudadas=0;
  for(const id of C){
    const o=velhos.get(id),n=novos.get(id),f=faixaDe(n);
    for(let i=0;i<n.amostras.length;i++){
      const a=o.amostras[i],b=n.amostras[i];
      const dy=Math.abs(a.yPerfil-b.yPerfil)>2e-4,es=a.roadEstrutura!==b.roadEstrutura||!!a.roadLivre!==!!b.roadLivre||(Math.min(a.roadDistEstr??1e9,b.roadDistEstr??1e9)<80&&Math.abs((a.roadDistEstr??1e9)-(b.roadDistEstr??1e9))>1e-3);
      if(!dy&&!es)continue;
      mudadas++;
      if(b.x-f<R.x0)R.x0=b.x-f;if(b.x+f>R.x1)R.x1=b.x+f;if(b.z-f<R.z0)R.z0=b.z-f;if(b.z+f>R.z1)R.z1=b.z+f;
    }
  }
  res.mudadas=mudadas;
  const vtx=(r,k)=>({ix0:clamp(Math.floor((r.x0-X0)/CS)-k,0,NX),ix1:clamp(Math.ceil((r.x1-X0)/CS)+k,0,NX),iz0:clamp(Math.floor((r.z0-Z0)/CS)-k,0,NZ),iz1:clamp(Math.ceil((r.z1-Z0)/CS)+k,0,NZ)});
  const Rw=vtx(R,PAD_W),Rc=vtx(R,PAD_W+PAD_C);
  const areaC=(Rc.ix1-Rc.ix0+1)*(Rc.iz1-Rc.iz0+1);
  if(areaC>.3*(NX+1)*(NZ+1))return completo('regiao grande ('+areaC+' vertices)');
  const mundo=r=>({x0:X0+r.ix0*CS,x1:X0+r.ix1*CS,z0:Z0+r.iz0*CS,z1:Z0+r.iz1*CS});
  const Wm=mundo(Rw),Cm=mundo(Rc),Rs={x0:Cm.x0-E,x1:Cm.x1+E,z0:Cm.z0-E,z1:Cm.z1+E};
  const G={ix0:Rc.ix0,ix1:Rc.ix1,iz0:Rc.iz0,iz1:Rc.iz1,sx0:Rs.x0,sx1:Rs.x1,sz0:Rs.z0,sz1:Rs.z1};
  // 4) fotografia da região de cálculo (para devolver o anel de ancoragem) e amostras de fora da região (guardam o valor final antigo)
  const nx=Rc.ix1-Rc.ix0+1,hgVelho=new Float32Array(nx*(Rc.iz1-Rc.iz0+1)),rtVelho=new Map();
  for(let iz=Rc.iz0;iz<=Rc.iz1;iz++)for(let ix=Rc.ix0;ix<=Rc.ix1;ix++){const v=iz*W1+ix;hgVelho[(iz-Rc.iz0)*nx+ix-Rc.ix0]=HG[v];const d=ROAD_TERRAIN.get(v);if(d!==undefined)rtVelho.set(v,d);}
  const anel=[];   // [amostra, y final antigo, obra antiga]: amostras dentro de Rs mas fora da região de escrita voltam ao valor antigo
  const emWm=a=>a.x>=Wm.x0&&a.x<=Wm.x1&&a.z>=Wm.z0&&a.z<=Wm.z1,emRs=a=>a.x>=Rs.x0&&a.x<=Rs.x1&&a.z>=Rs.z0&&a.z<=Rs.z1;
  const tocadas=new Set();
  for(const [id,pf] of ROAD_BEDS){
    if(!pf)continue;
    const o=velhos.get(id);
    for(let i=0;i<pf.amostras.length;i++){
      const a=pf.amostras[i],ant=o?o.amostras[i]:a;
      if(!emRs(a)){if(o){a.y=ant.y;a.roadObra=ant.roadObra;}continue;}   // fora da região: valor final antigo
      tocadas.add(id);
      if(!emWm(a))anel.push([a,ant.y,ant.roadObra]);
      a.y=a.yPerfil;a.roadObra=a.obraPerfil;
    }
  }
  // 5) desfaz o carimbo na região, reaplica a partir do natural
  for(let iz=Rc.iz0;iz<=Rc.iz1;iz++)for(let ix=Rc.ix0;ix<=Rc.ix1;ix++){const v=iz*W1+ix,d=ROAD_TERRAIN.get(v);if(d!==undefined){HG[v]-=d;ROAD_TERRAIN.delete(v);}}
  const perfis=[...ROAD_BEDS.values()].filter(Boolean),alterados=new Set();
  const deltas=Roads.shapeTerrain({HG,W1,NX,NZ,X0,Z0,CS,rect:Rc,yKey:'yPerfil',platformExclusive:ROAD_JUNCAO2_ON,cutfill:ROAD_PONTES2_ON?{structTaper:ROAD_ESTR_TAPER}:undefined,roads:perfis.map(p=>({amostras:p.amostras,largura:p.largura,calcada:p.calcada,drop:p.tipo==='terra'?ROAD_DROP_TERRA:ROAD_DROP_ASFALTO}))});
  for(const [i,d] of deltas){HG[i]+=d;ROAD_TERRAIN.set(i,d);}
  marca('carimbo');
  if(ROAD_FIT_LSQ_ON)roadEncaixarAsfalto(perfis,alterados,G);
  marca('encaixe');
  // 6) anel de ancoragem volta ao valor antigo (nada mudou ali); só a região de escrita fica com o resultado novo
  for(let iz=Rc.iz0;iz<=Rc.iz1;iz++)for(let ix=Rc.ix0;ix<=Rc.ix1;ix++){
    if(ix>=Rw.ix0&&ix<=Rw.ix1&&iz>=Rw.iz0&&iz<=Rw.iz1)continue;
    const v=iz*W1+ix;HG[v]=hgVelho[(iz-Rc.iz0)*nx+ix-Rc.ix0];
    const d=rtVelho.get(v);if(d!==undefined)ROAD_TERRAIN.set(v,d);else ROAD_TERRAIN.delete(v);
  }
  for(const [a,y,ob] of anel){a.y=y;a.roadObra=ob;}
  // 7) pilares e encontros das pontes, células de consulta da física
  if(ROAD_PONTES2_ON)for(const id of new Set([...C,...tocadas])){const pf=ROAD_BEDS.get(id);if(pf)roadPlanejarPontes(pf);}
  if(C.size){
    for(const l of ROAD_CELLS.values()){let k=0;for(let i=0;i<l.length;i++)if(!C.has(l[i].id))l[k++]=l[i];l.length=k;}
    for(const id of C)roadRegistrarCelulas(id,ROAD_BEDS.get(id));
  }
  marca('pontes');
  // 8) vias cuja malha precisa ser refeita: afetadas, ou com amostra na região (a pista de terra segue o terreno; o talude vai a ~13 m)
  const M=new Set(C),Wb={x0:Wm.x0-14,x1:Wm.x1+14,z0:Wm.z0-14,z1:Wm.z1+14};
  for(const [id,pf] of ROAD_BEDS){if(!pf||M.has(id))continue;for(const a of pf.amostras)if(a.x>=Wb.x0&&a.x<=Wb.x1&&a.z>=Wb.z0&&a.z<=Wb.z1){M.add(id);break;}}
  res.vias=[...M];res.regiao=Rw;res.mundo=Wm;res.ms=performance.now()-t0;
  return res;
}
/* altura de referência de quem consulta (m): quem passa por baixo de uma ponte não pode 'ver' o tabuleiro como chão (car-physics.js define durante o passo do solver; undefined = consulta sem altura, como antes) */
let roadRefY;
function roadSurfaceAt(x,z,ignorarId,ignorarTrecho){
  if(!ROAD_CELLS.size)return null;
  if(ignorarId===undefined&&typeof roadsSuperficieEmenda==='function'){
    const emenda=roadsSuperficieEmenda(x,z);
    if(emenda)return emenda;
  }
  const lista=ROAD_CELLS.get(Math.floor(x/ROAD_CELL_SIZE)+','+Math.floor(z/ROAD_CELL_SIZE));
  if(!lista)return null;
  let resultado=null,melhorPeso=-Infinity;
  for(const {a,b,dx,dz,l2,pista,limite,tipo,id,k,perfil} of lista){
    if(ignorarId!==undefined&&id===ignorarId&&Math.abs(k-ignorarTrecho)<65)continue;
    const sx=x-a.x,sz=z-a.z,t=clamp((sx*dx+sz*dz)/l2,0,1);
    const d=Math.hypot(sx-dx*t,sz-dz*t),lado=dx*sz-dz*sx>=0?1:0;
    const escala=lerp(a.roadSides[lado],b.roadSides[lado],t);
    if(d>limite*escala)continue;
    if(roadRefY!==undefined&&a.roadEstrutura==='bridge'&&b.roadEstrutura==='bridge'&&roadRefY<lerp(a.y,b.y,t)-1.5)continue;   // passo 5: carro BEM abaixo do tabuleiro anda no chão (por baixo da ponte), não no tabuleiro
    const estacao=lerp(a.roadS,b.roadS,t);
    const acesso=typeof roadsAproximacao==='function'?roadsAproximacao(id,estacao,perfil):null;
    const boca=tipo!=='terra'&&typeof roadsDistBoca==='function'?roadsDistBoca(id,estacao):Infinity;
    const rampa=smooth(0,Math.max(2,perfil.calcada*2),Math.min(acesso?acesso.distancia:Infinity,boca));
    if(d>lerp(pista,limite,rampa)*escala)continue;
    const terraChao=tipo==='terra'&&ROAD_FIT_TERRA_ON;   // passo 2: pista de terra ao nível do chão
    const y=lerp(a.y,b.y,t)+(terraChao?ROAD_TERRA_FOLGA:.065)+(acesso?.elevacao??0)+(d>pista*escala?.08*rampa:0);
    let height=y;
    let prioridade=2-d/(limite*escala);
    if(tipo==='terra'&&!(a.roadLivre||b.roadLivre)){
      const lateral=d/(pista*escala);
      const emenda=acesso?1-smooth(0,Math.min(4,perfil.largura*.5),acesso.distancia):0;
      const peso=lerp(misturaBeiraTerra(lateral,estacao,perfil),bordaEstradaTerra(lateral,perfil.largura),emenda);
      if(terraChao)height=alturaTrianguloTerreno(x,z)+ROAD_TERRA_FOLGA+terraPerfilChao(x,z,lateral,perfil.largura)*peso*(1-emenda);
      else height=lerp(lerp(alturaTrianguloTerreno(x,z)+.012,y+relevoEstradaTerra(x,z),peso),y,emenda);
      if(acesso&&acesso.portaH!==undefined)height=lerp(height,acesso.portaH,1-smooth(0,5,acesso.distancia));   // passo 6: rampa até a porta do asfalto (cruzamento misto)
      prioridade=peso-.01*d/limite-Math.abs((sx*dx+sz*dz)/l2-t)*.35;
    }
    if(prioridade>melhorPeso){melhorPeso=prioridade;resultado={height,tipo};}
  }
  return resultado;
}
/* Passo 2: perfil transversal da pista de terra AO NÍVEL DO CHÃO (m acima de terreno+1,2 cm). lateral = |d|/meia largura (0 no eixo, 1 na borda). Tudo dentro de +-2 cm do terreno:
   abaulamento em A com pico de 0,8 cm (o de 4% de verdade daria 12 cm numa pista de 6 m e a pista voltaria a flutuar; as trilhas de roda vêm dos carros, estrada-terra.js)
   e um micro-relevo (15% da ondulação antiga, sem buracos). A malha (placements.js) e a física (roadSurfaceAt) usam a MESMA função. */
function terraPerfilChao(x,z,lateral,largura){
  const m=lateral*largura*.5;
  const micro=(Math.sin(x*1.35+Math.sin(z*.57))*Math.sin(z*1.7+x*.38)*.026+Math.sin(x*4.5-z*2.8)*Math.sin(z*4.1+x*.85)*.011)*.15;
  return .008*(1-lateral*lateral)+micro;
}
function relevoEstradaTerra(x,z){
  const coluna=Math.floor(x/3.8),linha=Math.floor(z/3.8);
  const s=Math.sin(coluna*127.1+linha*311.7)*43758.5453;
  const aleatorio=s-Math.floor(s);
  const dx=x/3.8-coluna-lerp(.32,.68,aleatorio);
  const dz=z/3.8-linha-lerp(.67,.33,aleatorio);
  const buraco=(1-smooth(.035,.31,Math.hypot(dx,dz*1.26)))*lerp(.055,.15,aleatorio);
  const ondulacao=Math.sin(x*1.35+Math.sin(z*.57))*Math.sin(z*1.7+x*.38)*.026;
  const pedras=Math.sin(x*4.5-z*2.8)*Math.sin(z*4.1+x*.85)*.011;
  return ondulacao+pedras-buraco;
}
if(SceneRuntime.city)aplicarTerrenoVias(MAPDATA.objects);
function alturaTrianguloTerreno(x,z){
  const fx=(x-X0)/CS,fz=(z-Z0)/CS;
  if(fx<0||fz<0||fx>=NX||fz>=NZ)return -12;
  const ix=Math.floor(fx),iz=Math.floor(fz),tx=fx-ix,tz=fz-iz,i=iz*W1+ix;
  return (tx+tz<=1?HG[i]+tx*(HG[i+1]-HG[i])+tz*(HG[i+W1]-HG[i])
    :HG[i+W1+1]+(1-tx)*(HG[i+W1]-HG[i+W1+1])+(1-tz)*(HG[i+1]-HG[i+W1+1]))
    +(typeof TerrenoDetalhe!=='undefined'?TerrenoDetalhe.altura(x,z):0);   // relevo fino (terreno-detalhe.js)
}
function bordaEstradaTerra(lateral,largura){
  if(ROAD_FIT_TERRA_ON){const ini=Math.max(.3,1-1.2/(largura*.5));return 1-smooth(ini,1,lateral);}   // passo 2: ~1,2 m de mistura com o solo (antes ~0,65 m)
  return 1-smooth(Math.max(.61,1-1.3/largura),1,lateral);
}
function misturaBeiraTerra(lateral,estacao,perfil){
  const borda=bordaEstradaTerra(lateral,perfil.largura);
  if(perfil.fechada||perfil.anel)return borda;
  const alcance=Math.min(4.5,perfil.largura*.65);
  const inicio=smooth(0,perfil.encaixeInicio ? .75 : alcance,estacao);
  const fim=smooth(0,perfil.encaixeFim ? .75 : alcance,perfil.comprimento-estacao);
  return borda*Math.min(inicio,fim);
}
const gridIdx=(x,z)=>clamp(Math.round((z-Z0)/CS),0,NZ)*W1+clamp(Math.round((x-X0)/CS),0,NX);
const gridAt=(arr,x,z)=>arr[gridIdx(x,z)];
const inWater=(x,z)=>Hq(x,z)<WL;
const slopeAt=(x,z)=>{const e=1.5;return Math.hypot(Hq(x+e,z)-Hq(x-e,z),Hq(x,z+e)-Hq(x,z-e))/(2*e);};
const inCity=(x,z,m=0)=>!!cityAt(x,z,m);
/* distância até a água (chanfro) */
const WD=new Float32Array(HG.length);
if(SceneRuntime.city) {
for(let i=0;i<WD.length;i++)WD[i]=HG[i]<WL?0:1e5;
for(let iz=0;iz<=NZ;iz++)for(let ix=0;ix<=NX;ix++){const i=iz*W1+ix;let v=WD[i];
  if(ix>0)v=Math.min(v,WD[i-1]+1);
  if(iz>0){v=Math.min(v,WD[i-W1]+1);if(ix>0)v=Math.min(v,WD[i-W1-1]+1.414);if(ix<NX)v=Math.min(v,WD[i-W1+1]+1.414);}
  WD[i]=v;}
for(let iz=NZ;iz>=0;iz--)for(let ix=NX;ix>=0;ix--){const i=iz*W1+ix;let v=WD[i];
  if(ix<NX)v=Math.min(v,WD[i+1]+1);
  if(iz<NZ){v=Math.min(v,WD[i+W1]+1);if(ix<NX)v=Math.min(v,WD[i+W1+1]+1.414);if(ix>0)v=Math.min(v,WD[i+W1-1]+1.414);}
  WD[i]=v;}
}
const gridWD=(x,z)=>WD[gridIdx(x,z)]*CS;
function nearestWater(x,z){
  let ix=clamp(Math.round((x-X0)/CS),1,NX-1),iz=clamp(Math.round((z-Z0)/CS),1,NZ-1);
  for(let k=0;k<90;k++){
    const v=WD[iz*W1+ix];if(v===0)break;
    let best=v,bx=ix,bz=iz;
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const nx=ix+dx,nz=iz+dz;if(nx<1||nz<1||nx>=NX||nz>=NZ)continue;const nv=WD[nz*W1+nx];if(nv<best){best=nv;bx=nx;bz=nz;}}
    if(bx===ix&&bz===iz)break;ix=bx;iz=bz;
  }
  return[X0+ix*CS,Z0+iz*CS];
}
/* malha do terreno com cores por bioma (TERRAIN: referências usadas pelo editor para esculpir ao vivo) */
/* ---- LOD do terreno por ladrilho (Gate 1B) ----
   Núcleo PURO (sem dependência do jogo; tools/test-terrain-lod.js extrai e testa o trecho entre LOD-CORE-BEGIN/END).
   Todos os níveis usam os MESMOS vértices (posição/normal/cor/uv da malha única): o LOD só troca o buffer de índices de cada ladrilho
   (passo 1×,2×,4×,8× da grade). Nenhum vértice é movido, então a altura física (HG/Hq) e os atributos lidos pelo shader do solo não mudam.
   Sem fendas: as 4 bordas do ladrilho usam o passo do vizinho mais grosso (costura por "zíper" entre a borda e o anel interno). */
/* LOD-CORE-BEGIN */
/* linhas da grade de um eixo de n quads com passo p: 0,p,2p,...,n (a última célula pode ser mais curta) */
function terrenoLinhas(n,p){const a=[];for(let v=0;v<n;v+=p)a.push(v);a.push(n);return a;}
/* Índices LOCAIS (lz*W1+lx) de um ladrilho de w×h quads. p = passo do miolo; bN/bS/bW/bE = passo das bordas z=0, z=h, x=0, x=w
   (>= p, potência de 2). Mesma diagonal da malha original/física (b–c) e triângulos anti-horários vistos de cima (+y). */
function terrenoIndicesLOD(w,h,W1,p,bN,bS,bW,bE){
  const xs=terrenoLinhas(w,p),zs=terrenoLinhas(h,p),cx=xs.length-1,cz=zs.length-1,out=[];
  const tri=(ax,az,bx,bz,qx,qz)=>{
    const area=(bz-az)*(qx-ax)-(bx-ax)*(qz-az);if(!area)return;
    if(area>0)out.push(az*W1+ax,bz*W1+bx,qz*W1+qx);else out.push(az*W1+ax,qz*W1+qx,bz*W1+bx);
  };
  const celula=(i,j)=>{const x0=xs[i],x1=xs[i+1],z0=zs[j],z1=zs[j+1];tri(x0,z0,x0,z1,x1,z0);tri(x1,z0,x0,z1,x1,z1);};
  const costura=bN>p||bS>p||bW>p||bE>p;
  if(!costura||cx<3||cz<3){for(let j=0;j<cz;j++)for(let i=0;i<cx;i++)celula(i,j);return Int32Array.from(out);}
  for(let j=1;j<cz-1;j++)for(let i=1;i<cx-1;i++)celula(i,j);
  /* anel: entre a borda (vértices no passo da borda) e o retângulo interno (passo p), um "zíper" por lado; cantos em diagonal */
  const zip=(O,I,eixo)=>{
    let i=0,j=0;
    while(i<O.length-1||j<I.length-1){
      if(j>=I.length-1||(i<O.length-1&&O[i+1][eixo]<=I[j+1][eixo])){tri(O[i][0],O[i][1],O[i+1][0],O[i+1][1],I[j][0],I[j][1]);i++;}
      else{tri(O[i][0],O[i][1],I[j+1][0],I[j+1][1],I[j][0],I[j][1]);j++;}
    }
  };
  const ix=xs.slice(1,cx),iz=zs.slice(1,cz);
  zip(terrenoLinhas(w,bN).map(x=>[x,0]),ix.map(x=>[x,zs[1]]),0);
  zip(terrenoLinhas(w,bS).map(x=>[x,h]),ix.map(x=>[x,zs[cz-1]]),0);
  zip(terrenoLinhas(h,bW).map(z=>[0,z]),iz.map(z=>[xs[1],z]),1);
  zip(terrenoLinhas(h,bE).map(z=>[w,z]),iz.map(z=>[xs[cx-1],z]),1);
  return Int32Array.from(out);
}
/* erro geométrico (m): maior desvio entre a altura cheia e a malha de passo p do ladrilho (mesma interpolação triangular da física) */
function terrenoErroLOD(HG,W1,base,w,h,p){
  const xs=terrenoLinhas(w,p),zs=terrenoLinhas(h,p);let erro=0;
  for(let j=0;j<zs.length-1;j++)for(let i=0;i<xs.length-1;i++){
    const x0=xs[i],x1=xs[i+1],z0=zs[j],z1=zs[j+1],dx=x1-x0,dz=z1-z0;
    const A=HG[base+z0*W1+x0],B=HG[base+z0*W1+x1],C=HG[base+z1*W1+x0],D=HG[base+z1*W1+x1];
    for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
      const tx=(x-x0)/dx,tz=(z-z0)/dz;
      const e=Math.abs(HG[base+z*W1+x]-(tx+tz<=1?A+tx*(B-A)+tz*(C-A):D+(1-tx)*(C-D)+(1-tz)*(B-D)));
      if(e>erro)erro=e;
    }
  }
  return erro;
}
/* lote 3, passo 8: erro (m) do nível de passo p só nos PONTOS dados (pares lx,lz em quads do ladrilho: a pista e a beirada dela): desvio entre a altura da malha cheia
   (triângulos com a diagonal b–c) e a da malha de passo p no mesmo ponto. É o que importa sob a via: o greide foi calculado sobre a malha cheia. */
function terrenoErroPontosLOD(HG,W1,base,w,h,p,pts){
  const xs=terrenoLinhas(w,p),zs=terrenoLinhas(h,p);
  const alt=(lx,lz,x0,x1,z0,z1)=>{
    const dx=x1-x0,dz=z1-z0,A=HG[base+z0*W1+x0],B=HG[base+z0*W1+x1],C=HG[base+z1*W1+x0],D=HG[base+z1*W1+x1],tx=(lx-x0)/dx,tz=(lz-z0)/dz;
    return tx+tz<=1?A+tx*(B-A)+tz*(C-A):D+(1-tx)*(C-D)+(1-tz)*(B-D);
  };
  let erro=0;
  for(let k=0;k<pts.length;k+=2){
    const lx=pts[k],lz=pts[k+1];
    const fx=Math.min(w-1,Math.max(0,Math.floor(lx))),fz=Math.min(h-1,Math.max(0,Math.floor(lz)));
    const ci=Math.min(xs.length-2,Math.floor(lx/p)),cj=Math.min(zs.length-2,Math.floor(lz/p));
    const e=Math.abs(alt(lx,lz,fx,fx+1,fz,fz+1)-alt(lx,lz,xs[ci],xs[ci+1],zs[cj],zs[cj+1]));
    if(e>erro)erro=e;
  }
  return erro;
}
/* LOD-CORE-END */
/* ---- LOD do terreno: runtime (escolha do nível por ladrilho, vizinhança, cache de índices) ----
   Passo do ladrilho = o mais grosso cujo erro projetado em pixels (erro_m*K/distância, K=altura_px/(2*tan(fov/2))) fica <= limiarPx.
   Histerese: só refina acima de 1,25×limiar e só engrossa abaixo de 0,8×limiar. Vizinhos diferem no máximo 1 nível; a borda compartilhada
   usa o passo do mais grosso dos dois (costura por zíper, sem fendas). erroMaxM = teto absoluto (m) do erro permitido em qualquer nível;
   erroCostaM = teto mais baixo para ladrilhos que cruzam a linha d'água (a espuma/profundidade da água lê a altura do terreno). */
const LOD_PASSOS=[1,2,4,8];
function terrenoLodIniciar(T){
  const ts=T.tiles,mapa=new Map(),on=TERRAIN_LOD_ON;
  for(const t of ts)mapa.set(t.bx*64+t.bz,t);
  for(const t of ts){t.nb=[mapa.get(t.bx*64+t.bz-1)||null,mapa.get(t.bx*64+t.bz+1)||null,mapa.get((t.bx-1)*64+t.bz)||null,mapa.get((t.bx+1)*64+t.bz)||null];   // N(-z) S(+z) W(-x) E(+x)
    t.rx0=X0+t.ix0*CS;t.rx1=t.rx0+t.w*CS;t.rz0=Z0+t.iz0*CS;t.rz1=t.rz0+t.h*CS;}
  /* tabela de erro (m) por ladrilho e nível; monotônica (um nível mais grosso nunca "melhora") */
  function calcular(t){
    let lo=1e9,hi=-1e9;for(let iz=t.iz0;iz<=t.iz0+t.h;iz+=2)for(let ix=t.ix0;ix<=t.ix0+t.w;ix+=2){const v=HG[iz*W1+ix];if(v<lo)lo=v;if(v>hi)hi=v;}
    t.hmin=lo;t.hmax=hi;t.costeiro=lo<WL+2.5&&hi>WL-2.5;let m=0;t.err[0]=0;
    if(on)for(let k=1;k<4;k++){m=Math.max(m,terrenoErroLOD(HG,W1,t.base,t.w,t.h,LOD_PASSOS[k]));t.err[k]=m;}
    // passo 8: sob as vias o erro tem de ser <= lod.erroViaM (2 cm) em relação ao greide: nivVia = nível mais grosso que cumpre (grade regular daquele passo)
    t.nivVia=3;t.errVia=[0,0,0,0];
    if(on&&t.pv&&t.pv.length){
      let m2=0;
      for(let k=1;k<4;k++){
        m2=Math.max(m2,terrenoErroPontosLOD(HG,W1,t.base,t.w,t.h,LOD_PASSOS[k],t.pv));t.errVia[k]=m2;
        if(m2>lod.erroViaM&&t.nivVia>=k)t.nivVia=k-1;
      }
    }
  }
  /* pontos da pista e da beirada (amostras do eixo x 7 posições laterais, fora de ponte/túnel) agrupados por ladrilho, em quads locais; viaB = há ponto a <= 9 quads de alguma borda.
     Se algum vizinho é mais grosso o ladrilho ganha o anel de zíper nas QUATRO bordas (diagonais diferentes da grade regular, erro de decímetros em encosta): perto da borda os vizinhos
     de um ladrilho com via nunca são mais grossos que ele (update); o miolo e as bordas sem vizinho mais grosso são a grade regular do passo (nivVia). */
  function viasPontos(){
    const antes=new Set();for(const t of ts)if(t.pv&&t.pv.length)antes.add(t);
    const acc=new Map(),BAND=9,laterais=[-1.25,-1,-.5,0,.5,1,1.25];
    for(const pf of ROAD_BEDS.values()){
      if(!pf)continue;const meio=pf.largura/2+(pf.calcada||0);
      for(const a of pf.amostras){
        if(a.roadEstrutura||a.roadLivre)continue;
        const nx=a.roadNormal?a.roadNormal[0]:0,nz=a.roadNormal?a.roadNormal[1]:1;
        for(const f of laterais){
          const fx=(a.x+nx*f*meio-X0)/CS,fz=(a.z+nz*f*meio-Z0)/CS;if(fx<0||fz<0||fx>NX||fz>NZ)continue;
          const t=mapa.get(Math.min(Math.floor(fx/T.tw),Math.floor(NX/T.tw))*64+Math.min(Math.floor(fz/T.th),Math.floor(NZ/T.th)));if(!t)continue;
          let e=acc.get(t);if(!e){e={p:[],b:[[],[],[],[]]};acc.set(t,e);}
          const lx=fx-t.ix0,lz=fz-t.iz0;e.p.push(lx,lz);
          if(lz<=BAND)e.b[0].push(lx,lz);if(lz>=t.h-BAND)e.b[1].push(lx,lz);if(lx<=BAND)e.b[2].push(lx,lz);if(lx>=t.w-BAND)e.b[3].push(lx,lz);
        }
      }
    }
    for(const t of ts){t.pv=null;t.viaB=null;}
    for(const [t,e] of acc){t.pv=Float32Array.from(e.p);t.viaB=e.b.some(v=>v.length>0);}
    for(const t of ts)if(t.pv||antes.has(t))calcular(t);
    sujo=true;
  }
  const v2=new THREE.Vector2();let ult=null,sujo=true,trocas=0,atualizacoes=0,msUlt=0;
  function indices(t,key,p,bN,bS,bW,bE){
    let a=t.cache.get(key);
    if(!a){const loc=terrenoIndicesLOD(t.w,t.h,W1,p,bN,bS,bW,bE),arr=new Uint32Array(loc.length);for(let i=0;i<loc.length;i++)arr[i]=loc[i]+t.base;a=new THREE.BufferAttribute(arr,1);t.cache.set(key,a);}
    return a;
  }
  function update(forcar){
    if(!on||typeof camera==='undefined'||typeof renderer==='undefined'||!camera||!renderer)return;
    renderer.getDrawingBufferSize(v2);const cp=camera.position,fov=camera.fov,H=Math.max(1,v2.y);
    if(!sujo&&!forcar&&ult&&ult.fov===fov&&ult.h===H&&Math.hypot(cp.x-ult.x,cp.y-ult.y,cp.z-ult.z)<2)return;
    const t0=performance.now();ult={x:cp.x,y:cp.y,z:cp.z,fov,h:H};sujo=false;atualizacoes++;
    const K=H/(2*Math.tan(fov*Math.PI/360)),LIM=lod.limiarPx,DC=DRAW.cur;
    for(const t of ts){
      const dx=cp.x<t.rx0?t.rx0-cp.x:cp.x>t.rx1?cp.x-t.rx1:0,dz=cp.z<t.rz0?t.rz0-cp.z:cp.z>t.rz1?cp.z-t.rz1:0,dy=cp.y>t.hmax?cp.y-t.hmax:cp.y<t.hmin?t.hmin-cp.y:0;
      const d=Math.hypot(dx,dz,dy),k=K/Math.max(1,d),e=t.err;
      // O relevo distante ganha margem em metros, sempre limitado pelo erro na tela.
      const margem=HorizonteVale.relevo?DC.terrenoMargem*smooth(DC.terrenoDist[0],DC.terrenoDist[1],d):0;   // DRAW: baixo = 5 m entre 950–2100 m (antes); padrão 14 m até 4,2 km (o erro em pixels continua o limite)
      const TETO=t.costeiro?lod.erroCostaM:lod.erroMaxM+margem;
      let l=t.lv;
      if(e[l]*k>LIM*1.25||e[l]>TETO){while(l>0&&(e[l]*k>LIM||e[l]>TETO))l--;}
      else{while(l<3&&e[l+1]*k<=LIM*.8&&e[l+1]<=TETO)l++;}
      t.alvo=Math.min(l,t.nivVia===undefined?3:t.nivVia);   // passo 8: sob as vias nunca mais grosso que o erro de 2 cm permite
    }
    for(const t of ts)if(t.det){t.alvo=0;for(const n of t.nb)if(n)n.alvo=0;}
    // vizinhos: no máximo 1 nível de diferença; e (passo 8) onde há via junto de uma borda o vizinho daquele lado não é mais grosso (a borda usa o passo do mais grosso, e o zíper erra mais que a grade)
    for(let mudou=true;mudou;){mudou=false;for(const t of ts)for(let s=0;s<4;s++){const n=t.nb[s];if(!n)continue;if(n.alvo>t.alvo+1){n.alvo=t.alvo+1;mudou=true;}if(t.viaB&&n.alvo>t.alvo){n.alvo=t.alvo;mudou=true;}}}
    for(const t of ts){
      if(t.det){t.lv=0;continue;}
      const p=LOD_PASSOS[t.alvo],bN=t.nb[0]?Math.max(p,LOD_PASSOS[t.nb[0].alvo]):p,bS=t.nb[1]?Math.max(p,LOD_PASSOS[t.nb[1].alvo]):p,bW=t.nb[2]?Math.max(p,LOD_PASSOS[t.nb[2].alvo]):p,bE=t.nb[3]?Math.max(p,LOD_PASSOS[t.nb[3].alvo]):p;
      const key=p+'|'+bN+'|'+bS+'|'+bW+'|'+bE;t.lv=t.alvo;
      if(key!==t.key){t.mesh.geometry.setIndex(indices(t,key,p,bN,bS,bW,bE));t.key=key;trocas++;}
    }
    msUlt=performance.now()-t0;
  }
  function stats(){
    const niveis=[0,0,0,0],emax=[0,0,0,0];let tri=0,cheio=0,usado=0,buffers=0;
    for(const t of ts){niveis[t.lv]++;const ix=t.mesh.geometry.index;tri+=ix.count/3;cheio+=t.w*t.h*2;usado=Math.max(usado,t.err[t.lv]);buffers+=t.cache.size;for(let k=0;k<4;k++)emax[k]=Math.max(emax[k],t.err[k]);}
    return {on,tiles:ts.length,niveis,triangulos:Math.round(tri),triangulosCheios:cheio,trocas,atualizacoes,msUltimaAtualizacao:+msUlt.toFixed(3),buffersIndice:buffers,erroMaxPorNivelM:emax.map(v=>+v.toFixed(3)),erroUsadoMaxM:+usado.toFixed(3)};
  }
  /* recalcula erros dos ladrilhos tocados pela região (em índices da grade) e força nova escolha de níveis; sem argumentos = todos */
  function refresh(ix0,ix1,iz0,iz1){
    const todos=ix0===undefined;
    for(const t of ts){if(todos||!(ix1<t.ix0||ix0>t.ix0+t.w||iz1<t.iz0||iz0>t.iz0+t.h))calcular(t);}
    sujo=true;update(true);
  }
  const lod={on,passos:LOD_PASSOS,limiarPx:1.5,erroMaxM:3,erroCostaM:.2,erroViaM:.02,update,stats,refresh,vias:viasPontos};
  LOD_VIAS_HOOK=viasPontos;
  for(const t of ts)calcular(t);
  viasPontos();
  DRAW.onChange.push(()=>update(true));   // trocar o preset reavalia os níveis na hora
  T.lod=lod;T.lodRefresh=refresh;
}
/* ?nolod=1 (ou ?nobatch=1) = todos os ladrilhos no nível 0 (malha cheia), para medir antes/depois */
const TERRAIN_LOD_ON=!NOBATCH&&!(typeof location!=='undefined'&&/[?&]nolod=1/.test(location.search));
const TERRAIN={geo:null,tiles:[],tw:0,th:0,color:null,mat:null,lod:null,lodRefresh:null,paint:null};
/* pintura de material (World Builder): TERRAIN_PAINT = Uint8 [vértice*4 + canal]; o atributo aPaint da malha lê o mesmo vetor (normalizado) */
const TERRAIN_PAINT=mapTerrainPaint(HG.length,W1)||new Uint8Array(HG.length*4);
function terrenoPintarAtualizar(iz0,iz1){if(!TERRAIN.geo||!TERRAIN.paint)return;const a=TERRAIN.paint;if(iz0!==undefined){iz0=Math.max(0,iz0);iz1=Math.min(NZ,iz1);a.updateRange={offset:iz0*W1*4,count:(iz1-iz0+1)*W1*4};}a.needsUpdate=true;const l=TERRAIN.lib;if(l){if(iz0!==undefined)l.updateRange={offset:iz0*W1*8,count:(iz1-iz0+1)*W1*8};l.needsUpdate=true;}}
/* LOTE 3: atualiza a malha do terreno (altura, normal, cor), a água, o capim e o LOD numa região de vértices depois de HG mudar em tempo de execução (pincel do editor, vias que reagem ao relevo, API do jogo).
   É o ttRefresh do editor, agora também disponível no jogo sem editor (engine/editor/terrain-tool.js delega para cá). */
function terrenoAtualizarRegiao(ix0,ix1,iz0,iz1){
  if(!TERRAIN.geo)return;
  ix0=Math.max(0,ix0);iz0=Math.max(0,iz0);ix1=Math.min(NX,ix1);iz1=Math.min(NZ,iz1);
  const g=TERRAIN.geo,P=g.attributes.position,N=g.attributes.normal,C=g.attributes.color,h=(ix,iz)=>HG[Math.min(NZ,Math.max(0,iz))*W1+Math.min(NX,Math.max(0,ix))];
  for(let iz=iz0;iz<=iz1;iz++)for(let ix=ix0;ix<=ix1;ix++){
    const i=iz*W1+ix;P.array[i*3+1]=HG[i];
    const nx=-(h(ix+1,iz)-h(ix-1,iz))/(2*CS),nz=-(h(ix,iz+1)-h(ix,iz-1))/(2*CS),l=Math.hypot(nx,1,nz);
    N.array[i*3]=nx/l;N.array[i*3+1]=1/l;N.array[i*3+2]=nz/l;
    if(TERRAIN.color)TERRAIN.color(i,C.array);
  }
  const range={offset:iz0*W1*3,count:(iz1-iz0+1)*W1*3};
  if(typeof capimRasteiro!=='undefined')capimRasteiro.invalidar(X0+ix0*CS,Z0+iz0*CS,X0+ix1*CS,Z0+iz1*CS);
  if(typeof refreshWaterDepth==='function')refreshWaterDepth(ix0,ix1,iz0,iz1);
  for(const a of [P,N,C]){a.updateRange=Object.assign({},range);a.needsUpdate=true;}
  for(const t of TERRAIN.tiles){
    const tx0=t.bx*TERRAIN.tw,tx1=Math.min(NX,(t.bx+1)*TERRAIN.tw),tz0=t.bz*TERRAIN.th,tz1=Math.min(NZ,(t.bz+1)*TERRAIN.th);
    if(tx1<ix0||tx0>ix1||tz1<iz0||tz0>iz1)continue;
    let lo=1e9,hi=-1e9;for(let iz=tz0;iz<=tz1;iz+=2)for(let ix=tx0;ix<=tx1;ix+=2){const v=HG[iz*W1+ix];if(v<lo)lo=v;if(v>hi)hi=v;}
    const x0=X0+tx0*CS,x1=X0+tx1*CS,z0=Z0+tz0*CS,z1=Z0+tz1*CS,sp=t.mesh.geometry.boundingSphere;
    sp.center.set((x0+x1)/2,(lo+hi)/2,(z0+z1)/2);sp.radius=Math.hypot((x1-x0)/2,(z1-z0)/2,(hi-lo)/2)+4;
  }
  if(TERRAIN.lodRefresh)TERRAIN.lodRefresh(ix0,ix1,iz0,iz1);   // LOD (G1B): recalcula o erro dos ladrilhos alterados
  if(typeof TerrenoDetalhe!=='undefined'){TerrenoDetalhe.sujarGrade(ix0,ix1,iz0,iz1);TerrenoDetalhe.aplicar();}
}
const mkCanvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
const toTex=(c,rep)=>{const t=new THREE.CanvasTexture(c);t.anisotropy=8;if(rep)t.wrapS=t.wrapT=THREE.RepeatWrapping;return t;};
if(SceneRuntime.city) {
  const NV=W1*(NZ+1),pos=new Float32Array(NV*3),uv=new Float32Array(NV*2),col=new Float32Array(NV*3);
  for(let iz=0;iz<=NZ;iz++)for(let ix=0;ix<=NX;ix++){
    const i=iz*W1+ix,x=X0+ix*CS,z=Z0+iz*CS;
    pos[i*3]=x;pos[i*3+1]=HG[i];pos[i*3+2]=z;uv[i*2]=x*0.1;uv[i*2+1]=z*0.1;terrainColor(i,col);
  }
  function terrainColor(i,col){
    const NV=HG.length,ix=i%W1,iz=(i-ix)/W1,x=X0+ix*CS,z=Z0+iz*CS,h=HG[i];
    const sxn=(HG[Math.min(i+1,NV-1)]-HG[Math.max(i-1,0)])/(2*CS),szn=(HG[Math.min(i+W1,NV-1)]-HG[Math.max(i-W1,0)])/(2*CS);
    const slope=Math.hypot(sxn,szn),sw=SWG[i],hf=HFG[i];
    const n1=fbm(x*0.02,z*0.02,3),n2=vnoise(x*0.2,z*0.2);
    let c=[lerp(0.30,0.44,n1),lerp(0.46,0.57,n1),lerp(0.20,0.25,n1)];
    const mix=(t,a)=>{c=[lerp(c[0],a[0],t),lerp(c[1],a[1],t),lerp(c[2],a[2],t)];};
    mix(hf*0.7,[0.19,0.33,0.14]);
    mix(clamp(1-(h-WL)/1.5,0,1)*(1-sw),[0.84,0.77,0.6]);
    mix(sw*0.92,[lerp(0.17,0.24,n1),lerp(0.23,0.30,n1),0.12]);
    if(h<WL+0.35)mix(sw*0.6*smooth(WL+0.35,WL-0.1,h),[0.16,0.28,0.1]);
    mix(smooth(WL+0.1,WL-0.5,h)*0.9,[0.32,0.29,0.2]);
    mix(smooth(-1.5,-5,h),[0.22,0.25,0.26]);
    mix(Math.max(smooth(0.5,0.95,slope),smooth(48,72,h)),[0.5,0.47,0.42]);
    mix(favelaMask(x,z)*0.8,[0.5,0.34,0.24]);
    const k=0.88+0.24*n2;col[i*3]=c[0]*k;col[i*3+1]=c[1]*k;col[i*3+2]=c[2]*k;
  }
  TERRAIN.color=terrainColor;
  const idx=new Uint32Array(NX*NZ*6);let p=0;
  for(let iz=0;iz<NZ;iz++)for(let ix=0;ix<NX;ix++){const a=iz*W1+ix,b=a+1,c=a+W1,d=c+1;idx[p++]=a;idx[p++]=c;idx[p++]=b;idx[p++]=b;idx[p++]=c;idx[p++]=d;}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('color',new THREE.BufferAttribute(col,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  g.setIndex(new THREE.BufferAttribute(idx,1));g.computeVertexNormals();
  TERRAIN.paint=new THREE.BufferAttribute(TERRAIN_PAINT,4,true);g.setAttribute('aPaint',TERRAIN.paint);
  TERRAIN.lib=new THREE.InterleavedBuffer(TERRAIN_LIB,8);   // vec3+vec3+vec2: em malha sem esses atributos o shader lê zero
  [3,3,2].forEach((n,i)=>g.setAttribute('aLib'+i,new THREE.InterleavedBufferAttribute(TERRAIN.lib,n,i*3,true)));
  const tmat=soloPBR.terreno(),TT=8,tw=Math.ceil(NX/TT),th=Math.ceil(NZ/TT);
  /* DRAW.terrenoPo: com far de km, a resolução da profundidade (d²/(near·2²⁴): ~2 m a 4 km) faz vias/decalques (poucos cm acima do solo) brigarem com o terreno; empurrar o terreno N unidades de profundidade para trás resolve (offset em unidades = escala com a distância; perto é < 1 mm) */
  {const po=c=>{tmat.polygonOffset=c.terrenoPo>0;tmat.polygonOffsetFactor=0;tmat.polygonOffsetUnits=c.terrenoPo*2;};po(DRAW.cur);DRAW.onChange.push(po);}
  marcasAreia.configurar(g,tmat);
  TERRAIN.geo=g;TERRAIN.tw=tw;TERRAIN.th=th;
  for(let bz=0;bz<TT;bz++)for(let bx=0;bx<TT;bx++){
    const ids=[];for(let iz=bz*th;iz<Math.min(NZ,(bz+1)*th);iz++)for(let ix=bx*tw;ix<Math.min(NX,(bx+1)*tw);ix++){const a=iz*W1+ix,b=a+1,c=a+W1,d=c+1;ids.push(a,c,b,b,c,d);}
    if(!ids.length)continue;
    const tg=new THREE.BufferGeometry();['position','color','uv','normal','aPaint','aLib0','aLib1','aLib2'].forEach(k=>tg.setAttribute(k,g.getAttribute(k)));tg.setIndex(new THREE.BufferAttribute(new Uint32Array(ids),1));
    {const x0=X0+bx*tw*CS,x1=X0+Math.min(NX,(bx+1)*tw)*CS,z0=Z0+bz*th*CS,z1=Z0+Math.min(NZ,(bz+1)*th)*CS;let hmin=1e9,hmax=-1e9;for(let iz=bz*th;iz<=Math.min(NZ,(bz+1)*th);iz+=2)for(let ix=bx*tw;ix<=Math.min(NX,(bx+1)*tw);ix+=2){const h=HG[iz*W1+ix];if(h<hmin)hmin=h;if(h>hmax)hmax=h;}
     tg.boundingSphere=new THREE.Sphere(new THREE.Vector3((x0+x1)/2,(hmin+hmax)/2,(z0+z1)/2),Math.hypot((x1-x0)/2,(z1-z0)/2,(hmax-hmin)/2)+4);}
    const tm=new THREE.Mesh(tg,tmat);tm.receiveShadow=true;scene.add(tm);farCullAdd(tm);
    /* ix0/iz0/w/h = ladrilho em quads da grade; lv = nível atual (0..3); key/cache = buffers de índice do LOD (nível 0 = o buffer cheio original) */
    const tw1=Math.min(NX,(bx+1)*tw)-bx*tw,th1=Math.min(NZ,(bz+1)*th)-bz*th,k0='1|1|1|1|1';
    TERRAIN.tiles.push({mesh:tm,bx,bz,ix0:bx*tw,iz0:bz*th,w:tw1,h:th1,base:bz*th*W1+bx*tw,lv:0,alvo:0,key:k0,err:[0,0,0,0],hmin:0,hmax:0,cache:new Map([[k0,tg.index]])});
  }
  terrenoLodIniciar(TERRAIN);
  if(typeof TerrenoDetalhe!=='undefined')TerrenoDetalhe.iniciar();
}

