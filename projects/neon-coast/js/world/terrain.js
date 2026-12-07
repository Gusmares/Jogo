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
  return lerp(lerp(HG[i],HG[i+1],tx),lerp(HG[i+W1],HG[i+W1+1],tx),tz);
}
/* Camada de implantação das vias, separada do relevo manual salvo em terrain. */
const ROAD_BEDS=new Map(),ROAD_TERRAIN=new Map(),ROAD_CELLS=new Map(),ROAD_CELL_SIZE=32;
function roadBaseHeight(x,z){
  const h=Hq(x,z),fx=(x-X0)/CS,fz=(z-Z0)/CS;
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
  roadAlturasEditadas(amostras,pinos,maxGrade);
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
  const cotas=[];
  ordem.forEach((original,i)=>{cotas[original]=amostras[caminho.referencias[i+Number(fechada)]].y;});
  let inclinacao=0;
  for(let i=0;i<=n;i++){
    amostras[i].roadObra=amostras[i].y-terreno[i];
    if(i)inclinacao=Math.max(inclinacao,Math.abs(amostras[i].y-amostras[i-1].y)/Math.max(.001,amostras[i].roadS-amostras[i-1].roadS));
  }
  return {...caminho,tipo,largura,calcada,maxGrade,cotas,inclinacao,fechada,
    cotasFixas:pinos.map(pino=>pino.i),cotasManuais,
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
    return perfil?[...pontoNaVia(perfil,encaixe.fracao),encaixe]:ponto?.slice?.(0,3)??ponto;
  });
}
function roadAjustarEncontros(){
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
      const trechoManual=pf.cotasManuais.some(k=>k<i)&&pf.cotasManuais.some(k=>k>i);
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
function roadMarcarEstruturas(){
  const taper=Roads.CUTFILL.structTaper;
  for(const pf of ROAD_BEDS.values()){
    if(!pf)continue;
    const am=pf.amostras,runs=Roads.structureRuns(am.map(a=>a.roadS),am.map(a=>a.roadObra));
    pf.estruturas=runs;
    for(const a of am){
      let est=null,dist=Infinity;
      for(const q of runs){const d=Math.max(0,q.s0-a.roadS,a.roadS-q.s1);if(d<dist){dist=d;if(d===0)est=q.kind;}}
      a.roadEstrutura=est;a.roadDistEstr=dist;
      a.roadLivre=!!est||dist<taper;   // terreno solto da via aqui (ponte/túnel ou rampa de saída): pistas de terra e taludes não se apoiam nele
    }
  }
}
function aplicarTerrenoVias(objetos){
  for(const [i,delta] of ROAD_TERRAIN)HG[i]-=delta;
  const alterados=new Set(ROAD_TERRAIN.keys());
  ROAD_TERRAIN.clear();ROAD_BEDS.clear();ROAD_CELLS.clear();
  const alvos=new Map();
  const vias=new Map((objetos||[]).filter(def=>def?.ref==='via-spline').map(def=>[def.id,def]));
  const calculando=new Set();
  function obterPerfil(id){
    if(ROAD_BEDS.has(id))return ROAD_BEDS.get(id);
    if(!vias.has(id)||calculando.has(id))return null;
    calculando.add(id);
    const p=vias.get(id).p||{};
    const perfil=roadGrade({...p,pontos:resolverPontosVia(p,obterPerfil)},roadBaseHeight);
    calculando.delete(id);
    ROAD_BEDS.set(id,perfil);
    return perfil;
  }
  for(const id of vias.keys())obterPerfil(id);
  roadAjustarEncontros();
  if(ROADS_CUTFILL_ON)roadMarcarEstruturas();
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
    const deltas=Roads.shapeTerrain({HG,W1,NX,NZ,X0,Z0,CS,roads:[...vias.values()].map(def=>ROAD_BEDS.get(def.id)).filter(Boolean).map(p=>({amostras:p.amostras,largura:p.largura,calcada:p.calcada,drop:p.tipo==='terra'?.28:ROAD_DROP_ASFALTO}))});
    for(const [i,d] of deltas){HG[i]+=d;ROAD_TERRAIN.set(i,d);alterados.add(i);}
    return alterados;
  }
  for(const [i,{y,peso}] of alvos){
    const base=HG[i];HG[i]=lerp(base,y,peso);ROAD_TERRAIN.set(i,HG[i]-base);alterados.add(i);
  }
  return alterados;
}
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
    const estacao=lerp(a.roadS,b.roadS,t);
    const acesso=typeof roadsAproximacao==='function'?roadsAproximacao(id,estacao,perfil):null;
    const rampa=acesso?smooth(0,Math.max(2,perfil.calcada*2),acesso.distancia):1;
    if(d>lerp(pista,limite,rampa)*escala)continue;
    const y=lerp(a.y,b.y,t)+.065+(acesso?.elevacao??0)+(d>pista*escala?.08*rampa:0);
    let height=y;
    let prioridade=2-d/(limite*escala);
    if(tipo==='terra'&&!(a.roadLivre||b.roadLivre)){
      const lateral=d/(pista*escala);
      const emenda=acesso?1-smooth(0,Math.min(4,perfil.largura*.5),acesso.distancia):0;
      const peso=lerp(misturaBeiraTerra(lateral,estacao,perfil),bordaEstradaTerra(lateral,perfil.largura),emenda);
      height=lerp(lerp(alturaTrianguloTerreno(x,z)+.012,y+relevoEstradaTerra(x,z),peso),y,emenda);
      prioridade=peso-.01*d/limite-Math.abs((sx*dx+sz*dz)/l2-t)*.35;
    }
    if(prioridade>melhorPeso){melhorPeso=prioridade;resultado={height,tipo};}
  }
  return resultado;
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
  return tx+tz<=1?HG[i]+tx*(HG[i+1]-HG[i])+tz*(HG[i+W1]-HG[i])
    :HG[i+W1+1]+(1-tx)*(HG[i+W1]-HG[i+W1+1])+(1-tz)*(HG[i+1]-HG[i+W1+1]);
}
function bordaEstradaTerra(lateral,largura){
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
      t.alvo=l;
    }
    for(let mudou=true;mudou;){mudou=false;for(const t of ts)for(const n of t.nb)if(n&&n.alvo>t.alvo+1){n.alvo=t.alvo+1;mudou=true;}}   // vizinhos: no máximo 1 nível de diferença
    for(const t of ts){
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
  const lod={on,passos:LOD_PASSOS,limiarPx:1.5,erroMaxM:3,erroCostaM:.2,update,stats,refresh};
  for(const t of ts)calcular(t);
  DRAW.onChange.push(()=>update(true));   // trocar o preset reavalia os níveis na hora
  T.lod=lod;T.lodRefresh=refresh;
}
/* ?nolod=1 (ou ?nobatch=1) = todos os ladrilhos no nível 0 (malha cheia), para medir antes/depois */
const TERRAIN_LOD_ON=!NOBATCH&&!(typeof location!=='undefined'&&/[?&]nolod=1/.test(location.search));
const TERRAIN={geo:null,tiles:[],tw:0,th:0,color:null,mat:null,lod:null,lodRefresh:null};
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
  const tmat=soloPBR.terreno(),TT=8,tw=Math.ceil(NX/TT),th=Math.ceil(NZ/TT);
  /* DRAW.terrenoPo: com far de km, a resolução da profundidade (d²/(near·2²⁴): ~2 m a 4 km) faz vias/decalques (poucos cm acima do solo) brigarem com o terreno; empurrar o terreno N unidades de profundidade para trás resolve (offset em unidades = escala com a distância; perto é < 1 mm) */
  {const po=c=>{tmat.polygonOffset=c.terrenoPo>0;tmat.polygonOffsetFactor=0;tmat.polygonOffsetUnits=c.terrenoPo*2;};po(DRAW.cur);DRAW.onChange.push(po);}
  marcasAreia.configurar(g,tmat);
  TERRAIN.geo=g;TERRAIN.tw=tw;TERRAIN.th=th;
  for(let bz=0;bz<TT;bz++)for(let bx=0;bx<TT;bx++){
    const ids=[];for(let iz=bz*th;iz<Math.min(NZ,(bz+1)*th);iz++)for(let ix=bx*tw;ix<Math.min(NX,(bx+1)*tw);ix++){const a=iz*W1+ix,b=a+1,c=a+W1,d=c+1;ids.push(a,c,b,b,c,d);}
    if(!ids.length)continue;
    const tg=new THREE.BufferGeometry();['position','color','uv','normal'].forEach(k=>tg.setAttribute(k,g.getAttribute(k)));tg.setIndex(new THREE.BufferAttribute(new Uint32Array(ids),1));
    {const x0=X0+bx*tw*CS,x1=X0+Math.min(NX,(bx+1)*tw)*CS,z0=Z0+bz*th*CS,z1=Z0+Math.min(NZ,(bz+1)*th)*CS;let hmin=1e9,hmax=-1e9;for(let iz=bz*th;iz<=Math.min(NZ,(bz+1)*th);iz+=2)for(let ix=bx*tw;ix<=Math.min(NX,(bx+1)*tw);ix+=2){const h=HG[iz*W1+ix];if(h<hmin)hmin=h;if(h>hmax)hmax=h;}
     tg.boundingSphere=new THREE.Sphere(new THREE.Vector3((x0+x1)/2,(hmin+hmax)/2,(z0+z1)/2),Math.hypot((x1-x0)/2,(z1-z0)/2,(hmax-hmin)/2)+4);}
    const tm=new THREE.Mesh(tg,tmat);tm.receiveShadow=true;scene.add(tm);farCullAdd(tm);
    /* ix0/iz0/w/h = ladrilho em quads da grade; lv = nível atual (0..3); key/cache = buffers de índice do LOD (nível 0 = o buffer cheio original) */
    const tw1=Math.min(NX,(bx+1)*tw)-bx*tw,th1=Math.min(NZ,(bz+1)*th)-bz*th,k0='1|1|1|1|1';
    TERRAIN.tiles.push({mesh:tm,bx,bz,ix0:bx*tw,iz0:bz*th,w:tw1,h:th1,base:bz*th*W1+bx*tw,lv:0,alvo:0,key:k0,err:[0,0,0,0],hmin:0,hmax:0,cache:new Map([[k0,tg.index]])});
  }
  terrenoLodIniciar(TERRAIN);
}

