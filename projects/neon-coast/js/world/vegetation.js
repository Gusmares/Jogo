/* NEON COAST — Palmeiras, ciprestes, carvalhos, grama, juncos, rochas, farol */
'use strict';
/* ============================ VEGETAÇÃO ============================ */
const trunkGeo=new THREE.LatheGeometry([[1.9,0],[1.35,0.015],[0.95,0.04],[0.7,0.1],[0.58,0.3],[0.52,0.6],[0.46,1]].map(p=>new THREE.Vector2(p[0],p[1])),8);
const branchGeo=new THREE.CylinderGeometry(0.05,0.17,1,5).translate(0,0.5,0);
const IN={
  trunk:new Inst(trunkGeo,M.bark),branch:new Inst(branchGeo,M.bark),
  needle:new Inst(cardsGeo(6.4,6.4,3,3.2),M.needle),leaf:new Inst(cardsGeo(7,7,3,3.5),M.leaf),
  moss:new Inst(cardsGeo(1.6,3.4,2,3.4),M.moss),knee:new Inst(new THREE.ConeGeometry(0.3,1,6).translate(0,0.5,0),M.knee),
  bush:new Inst(cardsGeo(2.6,2.1,3,0),M.leaf),grass:new Inst(cardsGeo(1.2,0.95,2,0),M.grass),fern:new Inst(cardsGeo(2.4,1.9,3,0),M.fern),
  reed:new Inst(cardsGeo(1.1,2.5,2,0),M.reed),
  palmTrunk:new Inst(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(0.5,3.5,0.1),new THREE.Vector3(1.1,6.5,0.3),new THREE.Vector3(1.6,9,0.5)]),8,0.3,5,false),M.palmBark),
  frond:new Inst(frondGeo(4.8,1.9,7),M.frond),
  pad:new Inst(new THREE.CircleGeometry(0.7,18,0.3,Math.PI*2-0.55).rotateX(-Math.PI/2),M.pad),
  flower:new Inst(new THREE.SphereGeometry(0.13,6,5),M.flower),
  log:new Inst(new THREE.CylinderGeometry(0.34,0.4,1,8).rotateZ(Math.PI/2),M.bark),
  // plantas do GTA IV (texturas fotográficas; sem os PNG, ficam com a textura desenhada)
  tallGrass:new Inst(cardsGeo(2.0,1.0,3,0),ivTexture('capim_alto',cardMat(T.grass,1.2))),darkGrass:new Inst(cardsGeo(1.9,0.95,3,0),ivTexture('capim_escuro',cardMat(T.grass,1.1))),
  weeds:new Inst(cardsGeo(1.4,1.4,3,0),ivTexture('mato_florido',cardMat(T.grass,1.0))),dryTuft:new Inst(cardsGeo(0.9,0.9,3,0),ivTexture('tufo_seco',cardMat(T.grass,0.8))),
  twigs:new Inst(cardsGeo(0.9,0.9,3,0),ivTexture('galhos_secos',cardMat(T.grass,0.4))),agave:new Inst(cardsGeo(0.9,0.9,3,0),ivTexture('agave',cardMat(T.grass,0.2)))
};
ivTexture('capim_verde',M.grass);                                      // a grama de sempre ganha a textura do IV
const AX=new THREE.Vector3(0,1,0);
const CAPIM_PROCEDURAL_ANTIGO=new Set(['grass','tallGrass','darkGrass','dryTuft','weeds']);
const CAPIM_PACK_ANTIGO=new Set([...CAPIM_PROCEDURAL_ANTIGO,'tall','dark','dry','park','parkweed']);
/* ============================ VEGETAÇÃO DOS PACKS NO LUGAR DA PROCEDURAL (PACK_VEG) ============================
   A procedural abaixo (árvores de rua, carvalhos, ciprestes, pinheiros, arbustos, tufos e capim) sempre é calculada, com a MESMA sequência de rnd/rr
   (o mundo de fundo não muda), e cada posição fica anotada em VEGREC (entidades editáveis) e VEGREC_G (tufos/capim). O gerador
   engine/tools/scatter-packs.js grava VEGREC como modelos dos packs em maps/world.json (campo "rep":1) e placements.js desenha VEGREC_G com modelos dos packs.
   PACK_VEG liga quando (a) o mapa tem objetos com "rep" e (b) os assets dos packs existem (HEAD síncrono em um modelo-sentinela). Ligado: as instâncias
   procedurais substituídas e os colisores delas não são criados (palmeiras, juncos, vitórias-régias, troncos e rochas procedurais continuam: os packs não têm).
   Desligar para comparar: abrir com &packveg=0 (ou mapa sem objetos "rep"); sem os assets o jogo cai sozinho na procedural. */
const VEGREC=[],VEGREC_G=[],VEGREP_IDS=new Set(),_vrN=new Map();
function vrec(kind,x,z,o){const b=kind+'@'+Math.round(x)+','+Math.round(z);let k=b,n=1;while(_vrN.has(k))k=b+'#'+(++n);_vrN.set(k,1);o.id=k;o.k=kind;o.x=x;o.z=z;VEGREC.push(o);VEGREP_IDS.add(k);}
const PACK_VEG=(()=>{
  try{
    if(/[?&]packveg=0/.test(location.search))return false;
    if(!Array.isArray(MAPDATA.objects)||!MAPDATA.objects.some(o=>o&&o.rep))return false;
    const x=new XMLHttpRequest();x.open('HEAD','assets/objects/vf_betula_1/model.glb',false);x.send();return x.status===200;
  }catch(e){return false;}
})();
if(PACK_VEG)for(const k of ['trunk','branch','needle','leaf','moss','knee','bush','grass','fern','tallGrass','darkGrass','weeds','dryTuft','twigs','agave'])IN[k].add=function(){return 0;};
/* palmeiras: cidade + praias */
{
  const spots=palmSpots.slice();
  pick(340,60000,ALL,(x,z,h)=>h>WL+0.35&&h<WL+1.5&&!(inCity(x,z,12)||spWestBusy(x,z)||onHighway(x,z,18))&&gridAt(SWG,x,z)<0.2&&slopeAt(x,z)<0.25&&fbm(x*0.03,z*0.03,3)>0.38)
    .forEach(p=>spots.push([p[0],p[1],rr(0.9,1.3),p[2]]));
  for(const [x,z,s,gy] of spots){
    entBegin('palmeira','Palmeira',x,z);
    const yaw=rr(0,6.283);IN.palmTrunk.add(x,gy,z,s,s,s,yaw);
    const top=new THREE.Vector3(1.6,9,0.5).multiplyScalar(s).applyAxisAngle(AX,yaw);
    for(let k=0;k<10;k++){const sh=rr(0.72,1.05);IN.frond.add(x+top.x,gy+top.y,z+top.z,s*rr(0.85,1.1),s,s*rr(0.85,1.1),k*Math.PI*2/10+rr(-0.2,0.2),-rr(0.25,0.75),col(sh*0.95,sh,sh*0.9));}
    if(gy<0.5||true)addRound(x,z,0.45);
    entEnd();
  }
}
/* árvores de rua de São Paulo (sibipirunas/tipuanas de copa larga; uns ipês amarelos) — posições vêm de city.js/sp.js */
for(const [x,z,s,gy,big] of spTrees){
  entBegin('arvore-rua','Árvore de rua',x,z);
  const H=(big?rr(6.5,9):rr(4.6,6.4))*s,ipe=rnd()<0.08,yaw=rr(0,6.283);vrec('arvore-rua',x,z,{y:gy,s,big:big?1:0,H});
  IN.trunk.add(x,gy,z,0.26*s,H,0.26*s,yaw);
  for(let k=0;k<3;k++)IN.branch.add(x,gy+H*rr(0.6,0.85),z,0.55*s,rr(1.6,2.6)*s,0.55*s,rr(0,6.283),0.85);
  const n=big?9:6,R=(big?2.6:1.8)*s;
  for(let k=0;k<n;k++){const a=k/n*6.283+rr(-0.3,0.3),rad=k?R*rr(0.5,1):0,sh=rr(0.75,1.08),c=ipe?col(sh*1.2,sh*1.0,sh*0.3):col(sh*0.68,sh*0.8,sh*0.6);
    IN.leaf.add(x+Math.cos(a)*rad,gy+H*rr(0.9,1.1)+rr(-0.4,0.6),z+Math.sin(a)*rad,rr(0.6,0.85)*s*(big?1.25:1),rr(0.55,0.75)*s*(big?1.2:1),rr(0.6,0.85)*s*(big?1.25:1),rr(0,6.283),0,c);}
  if(!PACK_VEG)addRound(x,z,0.3);
  entEnd();
}
/* ciprestes do pântano */
function cypress(x,z,gy,s,H){
  entBegin('cipreste','Cipreste',x,z);
  const yaw=rr(0,6.283);vrec('cipreste',x,z,{y:gy,s,H});
  IN.trunk.add(x,gy,z,s,H,s,yaw);
  for(let k=0;k<4;k++)IN.branch.add(x,gy+H*rr(0.55,0.8),z,1,rr(3,5.5),1,rr(0,6.283),1.0);
  const top=H*0.92;
  for(let k=0;k<7;k++){const a=rr(0,6.283),rad=k?rr(1.5,3.8):0,sh=rr(0.75,1.1),cx=x+Math.cos(a)*rad,cz=z+Math.sin(a)*rad,cy=gy+top*rr(0.82,1.04)+rr(-0.4,1);
    IN.needle.add(cx,cy,cz,rr(0.85,1.3),rr(0.8,1.2),rr(0.85,1.3),rr(0,6.283),0,col(sh*0.9,sh,sh*0.78));
    if(k<5)IN.moss.add(cx+rr(-1,1),cy-0.6,cz+rr(-1,1),rr(0.8,1.3),rr(0.8,1.5),rr(0.8,1.3),rr(0,6.283));}
  for(let k=0;k<6;k++){const a=rr(0,6.283),d=rr(1.8,5),kx=x+Math.cos(a)*d,kz=z+Math.sin(a)*d,kh=Hq(kx,kz);if(kh>WL-0.5)IN.knee.add(kx,kh-0.05,kz,rr(0.6,1.3),rr(0.4,1.7),rr(0.6,1.3),0);}
  if(!PACK_VEG)addRound(x,z,1.0);
  entEnd();
}
pick(340,70000,SWBOX,(x,z,h)=>gridAt(SWG,x,z)>0.55&&h>WL-0.45&&Math.abs(x)>12.5&&fbm(x*0.018+9,z*0.018,3)>0.38)
  .forEach(p=>cypress(p[0],p[1],p[2],rr(0.85,1.3),rr(7,13)));
/* carvalhos nas colinas */
pick(780,120000,ALL,(x,z,h)=>h>2.6&&h<38&&gridAt(HFG,x,z)>0.15&&slopeAt(x,z)<0.55&&fbm(x*0.012+4,z*0.012+1,3)>0.45)
  .forEach(([x,z,h])=>{
    entBegin('arvore','Árvore',x,z);
    const s=rr(0.55,0.8),H=rr(5,8.5);vrec('arvore',x,z,{y:h,s,H});
    IN.trunk.add(x,h,z,s,H,s,rr(0,6.283));
    for(let k=0;k<3;k++)IN.branch.add(x,h+H*rr(0.55,0.8),z,0.8,rr(2,3.5),0.8,rr(0,6.283),0.9);
    for(let k=0;k<7;k++){const a=rr(0,6.283),rad=k?rr(1,3):0,sh=rr(0.75,1.1);IN.leaf.add(x+Math.cos(a)*rad,h+H*rr(0.75,1.15)+rr(-0.3,1),z+Math.sin(a)*rad,rr(0.8,1.2),rr(0.8,1.15),rr(0.8,1.2),rr(0,6.283),0,col(sh*0.95,sh,sh*0.85));}
    if(!PACK_VEG)addRound(x,z,0.55);
    entEnd();
  });
/* pinheiros no alto */
pick(260,60000,ALL,(x,z,h)=>h>=30&&slopeAt(x,z)<0.7&&gridAt(HFG,x,z)>0.15&&fbm(x*0.015+2,z*0.015+8,3)>0.4)
  .forEach(([x,z,h])=>{
    entBegin('pinheiro','Pinheiro',x,z);
    const H=rr(10,17);vrec('pinheiro',x,z,{y:h,s:1,H});IN.trunk.add(x,h,z,0.5,H,0.5,rr(0,6.283));
    for(let k=0;k<10;k++){const t=k/9,y=h+H*(0.22+0.78*t),rad=(1-t)*3.3+0.2,a=rr(0,6.283),sh=rr(0.55,0.8);
      IN.needle.add(x+Math.cos(a)*rad*0.6,y,z+Math.sin(a)*rad*0.6,0.85+(1-t)*0.4,0.8,0.85+(1-t)*0.4,rr(0,6.283),0,col(sh*0.7,sh,sh*0.75));}
    if(!PACK_VEG)addRound(x,z,0.5);
    entEnd();
  });
/* arbustos */
pick(1000,60000,ALL,(x,z,h)=>h>WL+0.9&&h<40&&!(inCity(x,z,8)||spWestBusy(x,z)||onHighway(x,z,14))&&slopeAt(x,z)<0.6&&gridAt(SWG,x,z)<0.9&&fbm(x*0.02+5,z*0.02,3)>0.45)
  .forEach(([x,z,h])=>{const sh=rr(0.75,1.1);worldEntity('arbusto','Arbusto',x,z,()=>{const sx=rr(0.8,1.5),sy=rr(0.7,1.3),sz=rr(0.8,1.5),yw=rr(0,6.283);vrec('arbusto',x,z,{y:h,s:(sx+sz)/2,sy});IN.bush.add(x,h-0.1,z,sx,sy,sz,yw,0,col(sh*0.9,sh,sh*0.8));});});
/* grama em tufos (grupos) */
function clump(cx,cz,n,rad,inst,hmin,hmax,smin){
  let ax=0,az=0,ah=0,as=0,ac=0;
  for(let k=0;k<n;k++){
    const a=rr(0,6.283),d=Math.sqrt(rnd())*rad,x=cx+Math.cos(a)*d,z=cz+Math.sin(a)*d,h=Hq(x,z);
    if(h<hmin||h>hmax||(inCity(x,z,8)||spWestBusy(x,z)||onHighway(x,z,14))||(Math.abs(x)<7&&z>HALF-5&&z<HALF+SWD))continue;
    const sh=rr(0.7,1.15),sc=rr(0.7,1.5),sy=sc*rr(0.8,1.3),yaw=rr(0,6.283);
    if(roadSurfaceAt(x,z))continue;
    inst.add(x,h-0.03,z,sc,sy,sc,yaw,0,col(sh*0.95,sh,sh*0.7));ax+=x;az+=z;ah+=h;as+=sc;ac++;
  }
  if(ac)VEGREC_G.push([inst===IN.fern?'fern':'grass',ax/ac,az/ac,ah/ac,ac,as/ac,rad]);
}
pick(1600,50000,SWBOX,(x,z,h)=>h>WL+0.1&&gridAt(SWG,x,z)>0.3&&fbm(x*0.025+2,z*0.025,3)>0.36).forEach(p=>clump(p[0],p[1],8,3.2,IN.grass,WL+0.1,5,0));
pick(1300,60000,ALL,(x,z,h)=>h>WL+1&&h<45&&!(inCity(x,z,10)||spWestBusy(x,z)||onHighway(x,z,16))&&slopeAt(x,z)<0.8&&gridAt(SWG,x,z)<0.3&&fbm(x*0.025+2,z*0.025,3)>0.38).forEach(p=>clump(p[0],p[1],8,3.2,IN.grass,WL+0.8,45,0));
pick(650,60000,ALL,(x,z,h)=>h>WL+0.1&&(gridAt(SWG,x,z)>0.4||(gridAt(HFG,x,z)>0.2&&h<40))&&fbm(x*0.03+7,z*0.03,3)>0.42).forEach(p=>clump(p[0],p[1],4,3,IN.fern,WL+0.1,40,0));
/* plantas do GTA IV: capim alto e mato florido na beira das estradas e campos, tufos e galhos secos nas encostas, agave perto do mar, grama nos parques da cidade */

function tufts(n,box,pred,inst,cnt,rad,smin,smax,tint){
  const tk=Object.keys(IN).find(q=>IN[q]===inst);
  pick(n,n*40,box,pred).forEach(([cx,cz])=>{let ax=0,az=0,ah=0,as=0,ac=0;for(let k=0;k<cnt;k++){const a=rr(0,6.283),d=Math.sqrt(rnd())*rad,x=cx+Math.cos(a)*d,z=cz+Math.sin(a)*d,h=Hq(x,z);if(h<WL+0.15)continue;
    const sc=rr(smin,smax),sh=rr(0.8,1.1),sy=sc*rr(0.85,1.25),yaw=rr(0,6.283);
    if(roadSurfaceAt(x,z))continue;
    inst.add(x,h-0.04,z,sc,sy,sc,yaw,0,tint?col(sh*tint[0],sh*tint[1],sh*tint[2]):col(sh,sh,sh));ax+=x;az+=z;ah+=h;as+=sc;ac++;}
    if(ac)VEGREC_G.push([tk,ax/ac,az/ac,ah/ac,ac,as/ac,rad]);});
}
const outside=(x,z)=>!(inCity(x,z,6)||spWestBusy(x,z)||(Math.abs(x)<7&&z>HALF-5&&z<HALF+SWD));
/* Plantas FBX convertidas para malhas compactas. A vegetação-base continua disponível sem o pacote local. */
async function carregarPlantasTropicais(){
  if(!SceneRuntime.city)return;
  const raiz='assets/world/vegetacao-local/';
  try{
    const resposta=await fetch(raiz+'tropical.json');
    if(!resposta.ok)return;
    const dados=await resposta.json();
    if(dados.version!==1||!Array.isArray(dados.plants))return;
    const pontos=VEGREC_G.filter(([tipo,x,z])=>
      (tipo==='fern'||(!SceneRuntime.city&&tipo==='darkGrass'))&&outside(x,z)&&!onHighway(x,z,14)&&Math.abs(x)>9);
    await Promise.all(dados.plants.map(async planta=>{
      const textura=await new THREE.TextureLoader().loadAsync(raiz+'tropical-'+planta.id+'.png').catch(()=>null);
      if(!textura)return;
      textura.encoding=THREE.sRGBEncoding;textura.anisotropy=4;
      const geo=new THREE.BufferGeometry();
      geo.setAttribute('position',new THREE.Float32BufferAttribute(planta.position,3));
      geo.setAttribute('normal',new THREE.Float32BufferAttribute(planta.normal,3));
      geo.setAttribute('uv',new THREE.Float32BufferAttribute(planta.uv,2));
      const grupo=new Inst(geo,cardMat(textura,.32));
      for(let i=planta.id-1;i<pontos.length;i+=12){
        const [,x,z,y,,,r]=pontos[i];
        const a=i*2.399963,desloc=Math.min(1,r);
        const px=x+Math.cos(a)*desloc,pz=z+Math.sin(a)*desloc,py=Hq(px,pz);
        if(Math.abs(py-y)>.6||py<WL+.12)continue;
        const altura=.55+.78*(.5+.5*Math.sin(i*3.12));
        grupo.add(px,py-.025,pz,altura,altura,altura,a);
      }
      grupo.build(false,190);
    }));
  }catch(erro){console.warn('Plantas tropicais locais:',erro.message);}
}
tufts(900,ALL,(x,z,h)=>h>WL+0.6&&h<30&&outside(x,z)&&!onHighway(x,z,5)&&(onHighway(x,z,26)||fbm(x*0.02+11,z*0.02,3)>0.5)&&slopeAt(x,z)<0.5,IN.tallGrass,6,3.5,0.8,1.4);
tufts(500,ALL,(x,z,h)=>h>WL+0.6&&h<35&&outside(x,z)&&fbm(x*0.03+21,z*0.03,3)>0.52&&slopeAt(x,z)<0.6,IN.weeds,4,2.5,0.7,1.2);
tufts(700,ALL,(x,z,h)=>h>4&&outside(x,z)&&(slopeAt(x,z)>0.3||h>28)&&gridAt(SWG,x,z)<0.2,IN.dryTuft,5,3,0.8,1.5);
tufts(350,ALL,(x,z,h)=>h>6&&outside(x,z)&&slopeAt(x,z)>0.25&&gridAt(SWG,x,z)<0.2,IN.twigs,3,2.5,0.8,1.6);
tufts(260,ALL,(x,z,h)=>h>WL+0.5&&h<WL+4&&outside(x,z)&&gridAt(SWG,x,z)<0.2&&slopeAt(x,z)<0.4,IN.agave,3,3,0.9,1.6);
tufts(800,SWBOX,(x,z,h)=>h>WL+0.2&&gridAt(SWG,x,z)>0.3&&fbm(x*0.03+5,z*0.03,3)>0.45,IN.darkGrass,6,3,0.9,1.5,[0.95,1,0.85]);
const plantasTropicaisReady=carregarPlantasTropicais();
/* parques e praças da cidade: tufos esparsos de grama no gramado (a calçada fica limpa) */
for(const b of CITY_BLOCKS){if(b.type!=='P'&&b.type!=='R')continue;const half=b.type==='P'?(B-10)/2:(B-11.5)/2,n=b.type==='P'?60:22;
  for(let k=0;k<n;k++){const x=b.cx+rr(-half,half),z=b.cz+rr(-half,half),sc=rr(0.45,0.8),sh=rr(0.85,1.05);const gw=rnd()<0.85;(gw?IN.grass:IN.weeds).add(x,0.29,z,sc,sc*rr(0.8,1.1),sc,rr(0,6.283),0,col(sh,sh,sh*0.9));VEGREC_G.push([gw?'park':'parkweed',x,z,0.29,1,sc,0]);}}
/* juncos e taboas nas margens */
pick(1700,120000,SWBOX,(x,z,h)=>gridAt(SWG,x,z)>0.25&&h>WL-0.3&&h<WL+0.45&&Math.abs(x)>8).forEach(p=>{
  for(let k=0;k<3;k++){const sh=rr(0.75,1.1),sc=rr(0.8,1.5);IN.reed.add(p[0]+rr(-0.8,0.8),p[2]-0.05,p[1]+rr(-0.8,0.8),sc,sc*rr(0.8,1.2),sc,rr(0,6.283),0,col(sh*0.95,sh,sh*0.8));}
});
/* vitórias-régias e flores */
pick(680,120000,SWBOX,(x,z,h)=>gridAt(SWG,x,z)>0.4&&h<WL-0.05&&h>WL-1.0&&fbm(x*0.05+3,z*0.05,3)>0.5).forEach(([x,z],i)=>{
  const sh=rr(0.75,1.1);IN.pad.add(x,WL+0.02,z,rr(0.6,1.5),1,rr(0.6,1.5),rr(0,6.283),0,col(0.22*sh,0.5*sh,0.2*sh));
  if(i%8===0)IN.flower.add(x,WL+0.1,z,1,0.7,1,0,0,rnd()<0.5?col(1,0.95,0.95):col(1,0.6,0.8));
});
/* troncos caídos */
pick(45,40000,SWBOX,(x,z,h)=>gridAt(SWG,x,z)>0.5&&h>WL-0.3&&h<WL+0.5&&Math.abs(x)>14).forEach(([x,z,h])=>{
  const L=rr(3.5,8);IN.log.add(x,Math.max(h,WL)+0.22,z,L,rr(0.8,1.3),rr(0.8,1.3),rr(0,6.283));
});
/* rochas */
{
  const rg=new THREE.IcosahedronGeometry(1,1),pa=rg.attributes.position,rv=mulberry32(123);
  for(let i=0;i<pa.count;i++){const k=0.78+0.4*rv();pa.setXYZ(i,pa.getX(i)*k,pa.getY(i)*k*0.8,pa.getZ(i)*k);}
  rg.computeVertexNormals();
  const rocks=new Inst(rg,SceneRuntime.city?soloPBR.pedra(M.rock):M.rock);
  pick(150,60000,ALL,(x,z,h)=>!(inCity(x,z,10)||spWestBusy(x,z)||onHighway(x,z,16))&&gridAt(SWG,x,z)<0.4&&((h>WL&&h<WL+1.2)||(slopeAt(x,z)>0.35&&gridAt(HFG,x,z)>0.1))).forEach(([x,z,h])=>{
    const s=rr(0.8,3.6),g=rr(0.45,0.62);rocks.add(x,h+s*0.15,z,s*rr(0.9,1.4),s*rr(0.6,1),s*rr(0.9,1.4),rr(0,6.283),rr(-0.2,0.2),col(g,g*0.97,g*0.92));addRound(x,z,s*0.8);
  });
  rocks.build(true);
}
/* faróis de vagalumes */
const fireflies=(()=>{
  const pts=pick(380,50000,SWBOX,(x,z,h)=>gridAt(SWG,x,z)>0.4&&Math.abs(x)>10),n=pts.length,pos=new Float32Array(n*3);
  pts.forEach((p,i)=>{pos[i*3]=p[0];pos[i*3+1]=Math.max(p[2],WL)+rr(0.7,3.5);pos[i*3+2]=p[1];});
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));
  const p=new THREE.Points(g,new THREE.PointsMaterial({color:0xd8ff6a,size:3.2,sizeAttenuation:false,transparent:true,opacity:0,depthWrite:false}));
  p.frustumCulled=false;scene.add(p);return p;
})();
/* construir todas as instâncias */
IN.trunk.build(true);IN.palmTrunk.build(true);IN.branch.build(true);IN.log.build(true);
['needle','leaf','moss','knee','frond'].forEach(k=>IN[k].build(false,520));
['bush','grass','fern','reed','pad','flower','tallGrass','darkGrass','weeds','dryTuft','twigs','agave'].forEach(k=>{if(!SceneRuntime.city||!CAPIM_PROCEDURAL_ANTIGO.has(k))IN[k].build(false,190);});
/* farol */
const lhMat=new THREE.MeshStandardMaterial({color:0xfff2b0,emissive:0xffe08a,emissiveIntensity:0}),lhBeam=new THREE.Mesh(
  new THREE.ConeGeometry(14,160,18,1,true).rotateX(-Math.PI/2).translate(0,0,80),
  new THREE.MeshBasicMaterial({color:0xfff0b0,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,fog:false}));
if(SceneRuntime.city) {
  let best=null,bd=0;
  for(let x=-X1+100;x<-300;x+=20)for(let z=Z0+60;z<-300;z+=20){const h=Hq(x,z);if(h>1&&h<8&&slopeAt(x,z)<0.2){const d=Math.hypot(x,z);if(d>bd){bd=d;best=[x,z,h];}}}
  if(best){
    const [x,z,h]=best,g=new THREE.Group();g.position.set(x,h,z);
    for(let i=0;i<4;i++){const c=new THREE.Mesh(new THREE.CylinderGeometry(3.3-i*0.55,3.8-i*0.55,6,14),new THREE.MeshStandardMaterial({color:i%2?0xcc2222:0xf2f2f2,roughness:0.7}));c.position.y=3+i*6;c.castShadow=true;g.add(c);}
    const gal=new THREE.Mesh(new THREE.CylinderGeometry(3.8,3.8,0.5,14),poleMat);gal.position.y=24.2;g.add(gal);
    const lamp=new THREE.Mesh(new THREE.SphereGeometry(1.6,12,10),lhMat);lamp.position.y=26;g.add(lamp);
    const roof=new THREE.Mesh(new THREE.ConeGeometry(2.6,3,12),new THREE.MeshStandardMaterial({color:0x333333}));roof.position.y=28.4;g.add(roof);
    lhBeam.position.set(0,26,0);g.add(lhBeam);scene.add(g);addRound(x,z,4.5);
  }
}


/* Capim: amostra as mesmas manchas de terra, pedra e areia do material do terreno. */
function capimCobertura(x,z,h,inclinacao) {
  const frac=n=>n-Math.floor(n);
  const hash=(a,b)=>{
    let q=frac(a*.1031),r=frac(b*.1030),s=frac(a*.0973);
    const d=q*(r+33.33)+r*(s+33.33)+s*(q+33.33);
    q+=d;r+=d;s+=d;
    return frac((q+r)*s);
  };
  const ruido=(a,b)=>{
    const i=Math.floor(a),j=Math.floor(b),u=smooth(0,1,frac(a)),v=smooth(0,1,frac(b));
    return lerp(lerp(hash(i,j),hash(i+1,j),u),lerp(hash(i,j+1),hash(i+1,j+1),u),v);
  };
  const cobertura=(a,b)=>.58*ruido(a,b)+.28*ruido(a*2.13+16.4,b*2.13+16.4)+.14*ruido(a*4.67+51.7,b*4.67+51.7);
  const macro=cobertura(x*.047,z*.047),local=cobertura(x*.1598+29.1,z*.1598+17.7);
  const pedra=smooth(.105,.34,inclinacao+(local-.5)*.16);
  const solo=smooth(.49,.76,macro*.74+local*.26);
  const areia=(1-smooth(WL+1.5,WL+3.4,h+(local-.55)*.76))*(1-smooth(.08,.21,inclinacao));
  return (1-pedra)*(1-solo)*(1-areia);
}

const capimRasteiro=(()=>{
  const lado=12,tiles=new Map(),parques=new Map();
  /* Ilha (heightfield): near field mais denso — silhueta de mato perto da câmera; mid continua leve. */
  const densilha=typeof WORLD_HEIGHTFIELD!=='undefined'&&!!WORLD_HEIGHTFIELD;
  const camadasBase=[
    {amostras:26,fade:48,alcance:67,planos:1},
    {amostras:densilha?68:52,fade:19,alcance:densilha?36:32,planos:4}
  ];
  /* a camada distante (1 plano) estica com DRAW.cur.capimMul; a de perto (X de 4 planos) não muda */
  const camadasDe=m=>[{...camadasBase[0],fade:camadasBase[0].fade*m,alcance:camadasBase[0].alcance*m},camadasBase[1]];
  let camadas=camadasDe(DRAW.cur.capimMul);
  const chave=(i,j)=>i+','+j;
  let material=null,variantes=[],biomas=[],palitos=[],filas=null,origemFila=null;
  const tr=new THREE.Object3D();
  const cor=new THREE.Color();
  function amostraTerreno(x,z,dados,canal) {
    const gx=(x-X0)/CS,gz=(z-Z0)/CS,ix=Math.floor(gx),iz=Math.floor(gz);
    const tx=gx-ix,tz=gz-iz,i=(iz*W1+ix)*3+canal,linha=W1*3;
    return tx+tz<=1?dados[i]*(1-tx-tz)+dados[i+3]*tx+dados[i+linha]*tz:
      dados[i+linha+3]*(tx+tz-1)+dados[i+3]*(1-tz)+dados[i+linha]*(1-tx);
  }
  function incluirParques() {
    for(const b of CITY_BLOCKS){
      if(b.type!=='P'&&b.type!=='R')continue;
      const raio=(B-(b.type==='P'?10:11.5))/2;
      for(let i=Math.floor((b.cx-raio)/lado);i<=Math.floor((b.cx+raio)/lado);i++)
        for(let j=Math.floor((b.cz-raio)/lado);j<=Math.floor((b.cz+raio)/lado);j++){
          const id=chave(i,j);
          if(!parques.has(id))parques.set(id,[]);
          parques.get(id).push({x:b.cx,z:b.cz,raio});
        }
    }
  }
  function desenharPalitos(ctx,bloco,tam) {
    const tamanho=224;
    return Array.from({length:3},(_,bioma)=>Array.from({length:4},(_,variante)=>{
      const x=bloco+12+variante*240,y=bloco+16+bioma*256;
      const rng=mulberry32(8179+bioma*34+variante*699);
      const quantidade=7+variante%3;
      ctx.save();ctx.translate(x,y);
      for(let i=0;i<quantidade;i++){
        const raiz=15+(i+.5)*(tamanho-30)/quantidade+(rng()-.5)*12;
        const base=tamanho-3-rng()*8,altura=38+Math.pow(rng(),.7)*156;
        const largura=2.8+rng()*5,curva=(rng()-.5)*(22+altura*.24);
        const ponta=clamp(raiz+curva,6,tamanho-6),ombro=lerp(raiz,ponta,.26),topo=base-altura;
        const luz=.88+rng()*.12;
        const grad=ctx.createLinearGradient(0,base,0,topo);
        const cinza=v=>'rgb('+Array(3).fill(Math.round(v*luz)).join(',')+')';
        grad.addColorStop(0,cinza(170));grad.addColorStop(.42,cinza(226));grad.addColorStop(1,cinza(245));
        ctx.fillStyle=grad;ctx.beginPath();
        ctx.moveTo(raiz-largura*.34,base);
        ctx.bezierCurveTo(raiz-largura*.65,base-altura*.26,ombro-largura*.54,topo+altura*.19,ponta,topo);
        ctx.bezierCurveTo(ombro+largura*.35,topo+altura*.31,raiz+largura*.55,base-altura*.36,raiz+largura*.34,base);
        ctx.closePath();ctx.fill();
      }
      ctx.restore();
      return new THREE.Vector4(x/tam,1-(y+tamanho)/tam,tamanho/tam,tamanho/tam);
    }));
  }
  async function iniciar() {
    const raiz='data/vegetacao-rasteira/';
    const resposta=await fetch(raiz+'capim.json');
    if(!resposta.ok)throw Error('configuração indisponível');
    const cfg=await resposta.json(),loader=new THREE.ImageLoader();
    const nomes=['campoSeco','mataUmida','brejo'];
    const imagens=await Promise.all(nomes.map(nome=>loader.loadAsync(raiz+cfg.biomas[nome].textura)
      .catch(()=>loader.loadAsync(raiz+cfg.textura))));
    const bloco=1024,tam=bloco*2,tela=mkCanvas(tam,tam),ctx=tela.getContext('2d');
    const [w,h]=cfg.tamanhoPx;
    biomas=imagens.map((img,i)=>{
      const ox=i%2*bloco,oy=Math.floor(i/2)*bloco;
      ctx.drawImage(img,ox,oy,bloco,bloco);
      return cfg.variantes.map(({recortePx:[x,y,largura,altura]})=>new THREE.Vector4(
        (ox+x/w*bloco+1)/tam,1-(oy+(y+altura)/h*bloco-1)/tam,
        (largura/w*bloco-2)/tam,(altura/h*bloco-2)/tam));
    });
    variantes=cfg.variantes.map(({alturaM,recortePx})=>({alturaM,aspecto:recortePx[2]/recortePx[3]}));
    palitos=desenharPalitos(ctx,bloco,tam);
    const tex=new THREE.CanvasTexture(tela);
    tex.premultiplyAlpha=true;
    tex.anisotropy=4;
    material=cardMat(tex,.78);
    material.alphaTest=cfg.material.corteAlfaInicial*.58;
    const compilar=material.onBeforeCompile;
    const soilCapim=typeof SOIL2_ON!=='undefined'&&SOIL2_ON;   // G7-b: o capim achata onde o Soil pisou (macro do solo-pbr.js: janela de 48 m em toro, o mesmo estado da física)
    material.onBeforeCompile=sh=>{
      compilar(sh);
      sh.uniforms.uTime=windU;
      if(soilCapim){sh.uniforms.soilTracksC={value:marcasSolo.textura};sh.uniforms.soilFocusC={value:marcasSolo.foco};sh.uniforms.soilDbgC=(window.__soilDbg||(window.__soilDbg={value:new THREE.Vector4()}));}
      sh.vertexShader=(soilCapim?'uniform sampler2D soilTracksC;uniform vec2 soilFocusC;uniform vec4 soilDbgC;\n':'')+'uniform float uTime;\nattribute vec4 recorteCapim;\nattribute vec2 alcanceCapim;\nvarying float distanciaCapim;\nvarying vec2 faixaCapim;\n'+sh.vertexShader
        .replace('#include <begin_vertex>',`#include <begin_vertex>
          #ifdef USE_INSTANCING
            float phCap=instanceMatrix[3].x*0.21+instanceMatrix[3].z*0.17;
            float bdCap=max(transformed.y,0.0);
            transformed.x+=sin(uTime*1.7+phCap)*0.85*bdCap*bdCap*0.2;
            transformed.z+=cos(uTime*1.3+phCap*1.3)*0.85*bdCap*bdCap*0.14;
          #endif
          `+(soilCapim?`#ifdef USE_INSTANCING
            vec2 sxz=instanceMatrix[3].xz;
            float sf=1.0-smoothstep(14.0,19.4,distance(sxz,soilFocusC));
            if(sf>.001&&soilDbgC.x<.5){
              vec4 st=texture2D(soilTracksC,fract(sxz/${marcasSolo.lado.toFixed(1)}));
              float pisado=clamp(st.r*7.0+st.b*3.5+st.g*5.0,0.0,1.0)*sf;
              transformed.y*=1.0-.93*pisado;transformed.xz*=1.0+.35*pisado;
            }
          #endif`:''))
        .replace('#include <uv_vertex>','#include <uv_vertex>\nvUv=recorteCapim.xy+uv*recorteCapim.zw;')
        .replace('#include <project_vertex>','#include <project_vertex>\ndistanciaCapim=length(mvPosition.xyz); faixaCapim=alcanceCapim;');
      sh.fragmentShader='varying float distanciaCapim;\nvarying vec2 faixaCapim;\n'+sh.fragmentShader
        .replace('#include <map_fragment>',`
          // Recompõe a cor depois do filtro: os texels transparentes não escurecem as folhas.
          vec4 folhaCapim=texture2D(map,vUv);
          folhaCapim.rgb=clamp(folhaCapim.rgb/max(folhaCapim.a,.001),0.0,1.0);
          diffuseColor*=folhaCapim;
        `)
        .replace('#include <alphatest_fragment>',
          'diffuseColor.a*=1.0-smoothstep(faixaCapim.x,faixaCapim.y,distanciaCapim);\n#include <alphatest_fragment>');
    };
    material.customProgramCacheKey=()=> 'capim-rasteiro-palitos-bioma-wind'+(soilCapim?'-s2':'');
    incluirParques();
  }
  function pesoNoPonto(x,z,parquesLocais) {
    if(x<X0||x>=X1||z<Z0||z>=Z1||roadSurfaceAt(x,z))return null;
    const parque=parquesLocais.find(p=>Math.max(Math.abs(x-p.x),Math.abs(z-p.z))<p.raio);
    if(!parque&&(inCity(x,z,3)||spWestBusy(x,z)||onHighway(x,z,6)))return null;
    let y=parque ? .302 : alturaTrianguloTerreno(x,z),face=1;
    if(!parque&&typeof terraBarranco==='function'){const b=terraBarranco(x,z);if(b>0){y+=b;face=smooth(.55,1.15,terraBarranco.u);}}   // capim em cima do barranco, nunca na face de terra
    if(y<=WL+.12||mapGroundAt(x,z)>y-.02)return null;
    for(const b of nearby(x,z)){
      if(b.h===undefined||x<b.x0||x>b.x1||z<b.z0||z>b.z1)continue;
      const base=b.y0??y;
      if(base<=y+.45&&base+b.h>y-.05)return null;
    }
    let cobertura=parque?smooth(0,1.3,parque.raio-Math.max(Math.abs(x-parque.x),Math.abs(z-parque.z))):
      capimCobertura(x,z,y,1-amostraTerreno(x,z,TERRAIN.geo.attributes.normal.array,1));
    if(!parque){
      cobertura*=smooth(WL+.12,WL+.4,y);
      const margem=.65;
      if(roadSurfaceAt(x+margem,z)||roadSurfaceAt(x-margem,z)||roadSurfaceAt(x,z+margem)||roadSurfaceAt(x,z-margem))cobertura*=.25;
    }
    if(!parque&&typeof TerrenoDetalhe!=='undefined')face*=1-TerrenoDetalhe.coberto(x,z);
    return {y,cobertura:cobertura*face,parque:!!parque};
  }
  /* Criação INCREMENTAL: cada ladrilho é um gerador que cede o controle a cada ~128 amostras e a cada 96 instâncias montadas (fatias de ~0,25 ms; um ladrilho de perto custa ~5 ms, o de longe ~1,3 ms);
     atualizar() gasta no máximo DRAW.cur.streamMs por quadro (1,5 ms no padrão; ?draw=baixo = 4 ms como antes) e nunca fica sem andar (pelo menos 1 fatia por quadro).
     Se o ladrilho mais urgente da fila já cairia dentro do alcance visível (buraco no capim), o orçamento sobe até DRAW.cur.streamMax (3,5 ms) até a fila esvaziar: acima de ~80 km/h 1,5 ms não dá conta (medido: 2,3 ms/quadro a 100 km/h). */
  function* criar(i,j,camada) {
    const {amostras,fade,alcance,planos}=camadas[camada],passo=lado/amostras;
    const x0=i*lado,z0=j*lado,recortes=[],faixas=[],posicoes=[],parquesLocais=parques.get(chave(i,j))||[];
    const rndLocal=mulberry32((Math.imul(i,73856093)^Math.imul(j,19349663)^Math.imul(camada,83492791))>>>0);
    let nAm=0;
    for(let z=0;z<amostras;z++){
      for(let x=0;x<amostras;x++){
        if((++nAm&127)===0)yield;   // fatia de ~128 amostras (~0,25 ms)
        const px=x0+(x+rndLocal())*passo,pz=z0+(z+rndLocal())*passo;
        const densidade=rndLocal(),tipo=rndLocal(),bioma=rndLocal(),escala=rndLocal(),giro=rndLocal(),tom=rndLocal();
        const solo=pesoNoPonto(px,pz,parquesLocais);
        if(!solo)continue;
        const cobertura=smooth(.2,.67,solo.cobertura);
        const manchas=lerp(.72,1,smooth(.25,.72,fbm(px*.31+31,pz*.31+13,3)));
        /* na ilha o near field (camada 1) aceita um pouco mais de tufos — limiar mais baixo = mais mato */
        const limiar=densilha&&camada===1?.84:1;
        if(densidade>=cobertura*manchas*limiar)continue;
        const umidade=gridAt(SWG,px,pz);
        const brejo=smooth(.21,.67,umidade)*(1-smooth(WL+.3,WL+1.4,solo.y));
        const mata=smooth(.12,.54,gridAt(HFG,px,pz))*(1-brejo);
        const atlas=bioma<brejo?2:bioma<brejo+mata?1:0;
        const alto=camada===0&&cobertura>.85&&tipo>.994;
        const moita=alto||(camada===0&&tipo>.974);
        const k=alto?2:1,v=variantes[k];
        const altura=moita?lerp(v.alturaM[0],v.alturaM[1]*.87,escala):
          lerp(.135,.32,escala)*lerp(.56,1,cobertura)*lerp(.91,1.13,brejo+mata*.5);
        const largura=moita?altura*v.aspecto:lerp(.21,.4,cobertura)*lerp(.8,1.17,tipo);
        const recorte=moita?biomas[atlas][k]:palitos[atlas][Math.floor(tipo*4)];
        recortes.push(recorte.x,recorte.y,recorte.z,recorte.w);
        faixas.push(fade,alcance);
        posicoes.push({x:px,y:solo.y,z:pz,altura,largura,giro:giro*6.283,tom,brejo,mata,moita,parque:solo.parque});
      }
    }
    if(!posicoes.length)return null;
    yield;
    const g=cardsGeo(1,1,planos,0);
    if(planos===4){
      // O X usa os planos a 0° e 90°. As diagonais completam o asterisco no primeiro plano.
      const indices=g.index.array;
      const plano45=indices.slice(6,12);
      indices.copyWithin(6,12,18);indices.set(plano45,12);
    }
    g.setAttribute('recorteCapim',new THREE.InstancedBufferAttribute(new Float32Array(recortes),4));
    g.setAttribute('alcanceCapim',new THREE.InstancedBufferAttribute(new Float32Array(faixas),2));
    const mesh=new THREE.InstancedMesh(g,material,posicoes.length);
    mesh.name='capim rasteiro';mesh.frustumCulled=false;
    const dados=TERRAIN.geo.attributes.color.array;
    for(let k=0;k<posicoes.length;k++){
      if(k%96===95)yield;
      const p=posicoes[k];
      tr.position.set(p.x,p.y-.012,p.z);
      tr.rotation.y=p.giro;
      tr.scale.set(p.largura,p.altura,p.largura);
      tr.updateMatrix();mesh.setMatrixAt(k,tr.matrix);
      const terraR=p.parque ? .34 : amostraTerreno(p.x,p.z,dados,0);
      const terraG=p.parque ? .5 : amostraTerreno(p.x,p.z,dados,1);
      const terraB=p.parque ? .24 : amostraTerreno(p.x,p.z,dados,2);
      const campo=1-p.brejo-p.mata,variacao=lerp(.89,1.14,p.tom);
      const r=lerp(Math.min(terraR,terraG*.99),campo*.39+p.mata*.23+p.brejo*.27,.3);
      const g=lerp(terraG,campo*.48+p.mata*.39+p.brejo*.4,.3);
      const b=lerp(Math.min(terraB,terraG*.82),campo*.2+p.mata*.16+p.brejo*.24,.3);
      const compensacao=p.moita?1.35:1;
      mesh.setColorAt(k,cor.setRGB(r*variacao*compensacao,g*variacao*compensacao,b*variacao*compensacao));
    }
    mesh.visible=false;   // o primeiro atualizar() decide (evita um quadro com o ladrilho recém-criado fora do corte)
    scene.add(mesh);
    return mesh;
  }
  function descartar(tile,id) {
    if(tile.mesh){
      scene.remove(tile.mesh);tile.mesh.geometry.dispose();tile.mesh.dispose();
    }
    tiles.delete(id);
  }
  /* velocidade da câmera (m/s, suavizada) para antecipar: ladrilhos à frente entram na fila antes e por último saem */
  let vx=0,vz=0,tAnt=0,xAnt=0,zAnt=0,job=null;
  const est={criados:0,fatias:0,msMax:0,msTotal:0,fatiaMax:0,porCamada:[{n:0,ms:0},{n:0,ms:0}],get faltam(){return(filas?filas[0].length+filas[1].length:0)+(job?1:0);}};
  function atualizar(cp) {
    if(!material||!TERRAIN.geo)return;
    const agora=performance.now(),D=DRAW.cur;
    if(tAnt){const dt=(agora-tAnt)/1000;if(dt>0.001&&dt<0.5){const ax=(cp.x-xAnt)/dt,az=(cp.z-zAnt)/dt,k=Math.min(1,dt*3);vx+=(ax-vx)*k;vz+=(az-vz)*k;}else{vx=vz=0;}}
    tAnt=agora;xAnt=cp.x;zAnt=cp.z;
    const vel=Math.hypot(vx,vz),adiante=D.aheadS>0?Math.min(90,vel*D.aheadS):0,ux=vel>1?vx/vel:0,uz=vel>1?vz/vel:0;
    const frente=(x,z)=>adiante>0&&((x-cp.x)*ux+(z-cp.z)*uz)>0?adiante:0;   // margem extra só no lado para onde a câmera anda
    if(!origemFila||Math.hypot(cp.x-origemFila.x,cp.z-origemFila.z)>lado*.5||(adiante>0&&Math.abs(adiante-origemFila.adiante)>lado)){
      origemFila={x:cp.x,z:cp.z,adiante};
      const ic=Math.floor(cp.x/lado),jc=Math.floor(cp.z/lado);
      filas=camadas.map(({alcance},camada)=>{
        const raio=Math.ceil((alcance+lado+adiante)/lado),fila=[];
        for(let j=jc-raio;j<=jc+raio;j++)for(let i=ic-raio;i<=ic+raio;i++){
          const cx=(i+.5)*lado,cz=(j+.5)*lado,d=Math.hypot(cx-cp.x,cz-cp.z),id=camada+'|'+chave(i,j);
          if(d<alcance+lado+frente(cx,cz)&&!tiles.has(id)&&!(job&&job.id===id)){
            // prioridade: distância ao ponto onde a câmera estará em aheadS s (mais perto = antes); a fila é consumida do fim
            const dp=adiante>0?Math.hypot(cx-(cp.x+ux*adiante),cz-(cp.z+uz*adiante)):d;
            fila.push({i,j,d:Math.min(d,dp),dc:d,id});
          }
        }
        return fila.sort((a,b)=>b.d-a.d);
      });
    }
    let budget=D.streamMs>0?D.streamMs:4;
    {const fl=filas[1].length?filas[1]:filas[0],h=fl[fl.length-1];if(h&&D.streamMax>budget&&h.dc<camadas[filas[1].length?1:0].alcance+lado*.2)budget=D.streamMax;}   // urgente: o próximo ladrilho já seria visível
    for(;;){
      if(!job){
        const fl=filas[1].length?filas[1]:filas[0],camada=filas[1].length?1:0;
        if(!fl.length)break;
        const {i,j,id}=fl.pop();job={i,j,id,camada,alcance:camadas[camada].alcance,planos:camadas[camada].planos,gen:criar(i,j,camada),t0:0};
      }
      const t0=performance.now(),r=job.gen.next(),dt=performance.now()-t0;
      job.t0+=dt;est.fatias++;est.msTotal+=dt;if(dt>est.fatiaMax)est.fatiaMax=dt;
      if(r.done){tiles.set(job.id,{i:job.i,j:job.j,alcance:job.alcance,planos:job.planos,mesh:r.value||null});est.criados++;est.porCamada[job.camada].n++;est.porCamada[job.camada].ms+=job.t0;if(job.t0>est.msMax)est.msMax=job.t0;job=null;}
      if(performance.now()-agora>=budget)break;
    }
    for(const [id,t] of tiles){
      const x=(t.i+.5)*lado,z=(t.j+.5)*lado,d=Math.hypot(x-cp.x,z-cp.z);
      if(d>t.alcance+lado*2+frente(x,z)+(adiante>0?lado:0)){descartar(t,id);continue;}
      if(t.mesh){
        _vs.center.set(x,Hq(x,z),z);
        _vs.radius=lado*1.5;
        t.mesh.visible=d<t.alcance+lado&&(_vf.intersectsSphere(_vs)||d<lado*1.5);
        if(t.planos===4)t.mesh.geometry.setDrawRange(0,d<12?24:d<24?12:6);
      }
    }
  }
  function invalidar(x0,z0,x1,z1) {
    origemFila=null;
    if(job&&(job.i+1)*lado>=x0-1&&job.i*lado<=x1+1&&(job.j+1)*lado>=z0-1&&job.j*lado<=z1+1)job=null;
    for(const [id,t] of tiles)if((t.i+1)*lado>=x0-1&&t.i*lado<=x1+1&&(t.j+1)*lado>=z0-1&&t.j*lado<=z1+1)descartar(t,id);
  }
  if(SceneRuntime.city)iniciar().catch(e=>console.warn('Capim rasteiro:',e.message));
  DRAW.onChange.push(c=>{camadas=camadasDe(c.capimMul);invalidar(-1e9,-1e9,1e9,1e9);});   // trocar o preset refaz os ladrilhos (alcance/fade vão nos atributos de instância)
  return {atualizar,invalidar,est};
})();
