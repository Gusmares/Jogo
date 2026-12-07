/* NEON COAST — Texturas procedurais, materiais de folhagem (vento) e instanciamento */
'use strict';
/* ============================ TEXTURAS DE VEGETAÇÃO ============================ */
function texNeedle(){
  const cv=mkCanvas(256,256),g=cv.getContext('2d'),r=mulberry32(11),pal=[[88,124,46],[112,146,54],[74,106,42],[134,158,66]];
  g.lineCap='round';
  for(let b=0;b<54;b++){
    const a=r()*6.283,len=36+r()*44,cx=128+(r()-0.5)*48,cy=128+(r()-0.5)*48,dx=Math.cos(a),dy=Math.sin(a),n=Math.floor(len/3.2),c=pal[Math.floor(r()*pal.length)];
    g.strokeStyle='rgb(70,60,40)';g.lineWidth=1.2;g.beginPath();g.moveTo(cx,cy);g.lineTo(cx+dx*len,cy+dy*len+16);g.stroke();
    for(let k=0;k<n;k++){
      const t=k/n,x=cx+dx*len*t,y=cy+dy*len*t+t*t*16,nl=11*(1-t*0.55)+3,sh=0.8+0.35*r();
      g.strokeStyle=`rgb(${c[0]*sh|0},${c[1]*sh|0},${c[2]*sh|0})`;g.lineWidth=1.7;
      g.beginPath();g.moveTo(x,y);g.lineTo(x-dy*nl+dx*4,y+dx*nl+dy*4);g.stroke();
      g.beginPath();g.moveTo(x,y);g.lineTo(x+dy*nl+dx*4,y-dx*nl+dy*4);g.stroke();
    }
  }
  return toTex(cv);
}
function texLeaf(){
  const cv=mkCanvas(256,256),g=cv.getContext('2d'),r=mulberry32(21);
  for(let pass=0;pass<2;pass++)for(let i=0;i<110;i++){
    const a=r()*6.283,rad=Math.sqrt(r())*(pass?85:100),x=128+Math.cos(a)*rad,y=128+Math.sin(a)*rad*0.9,sz=12+r()*10,rot=r()*6.283,l=(pass?1:0.7)*(0.75+r()*0.4);
    g.save();g.translate(x,y);g.rotate(rot);
    g.fillStyle=`rgb(${(54+r()*40)*l|0},${(96+r()*50)*l|0},${(34+r()*24)*l|0})`;
    g.beginPath();g.ellipse(0,0,sz,sz*0.45,0,0,6.283);g.fill();
    g.strokeStyle='rgba(180,210,120,.45)';g.lineWidth=1;g.beginPath();g.moveTo(-sz,0);g.lineTo(sz,0);g.stroke();g.restore();
  }
  return toTex(cv);
}
function texGrass(){
  const cv=mkCanvas(128,256),g=cv.getContext('2d'),r=mulberry32(31);
  for(let i=0;i<26;i++){
    const bx=14+r()*100,h=110+r()*140,lean=(r()-0.5)*70,w=2.5+r()*4,tipx=bx+lean,tipy=256-h;
    const gr=g.createLinearGradient(0,256,0,tipy);gr.addColorStop(0,'rgb(34,58,22)');gr.addColorStop(1,`rgb(${110+r()*40|0},${150+r()*30|0},${50+r()*20|0})`);
    g.fillStyle=gr;g.beginPath();g.moveTo(bx-w,256);g.quadraticCurveTo(bx-w+lean*0.2,256-h*0.55,tipx,tipy);g.quadraticCurveTo(bx+w+lean*0.5,256-h*0.5,bx+w,256);g.closePath();g.fill();
  }
  return toTex(cv);
}
function texFern(){
  const cv=mkCanvas(256,256),g=cv.getContext('2d'),r=mulberry32(61);g.lineCap='round';
  for(let f=0;f<9;f++){
    const a=(f/8-0.5)*1.6+(r()-0.5)*0.15,L=110+r()*35,steps=22;let px=128,py=252;
    for(let k=1;k<=steps;k++){
      const t=k/steps,ang=a+t*t*0.7*(a>=0?1:-1),sp=L/steps*(1.1-t*0.3);
      const nx=px+Math.sin(ang)*sp,ny=py-Math.cos(ang)*sp+t*1.4;
      g.strokeStyle='rgb(70,100,40)';g.lineWidth=2.2*(1-t)+0.6;g.beginPath();g.moveTo(px,py);g.lineTo(nx,ny);g.stroke();
      const ll=26*Math.sin(Math.PI*Math.min(1,t*1.15))+4,c=Math.cos(ang),s=Math.sin(ang);
      g.strokeStyle=`rgb(${60+r()*40|0},${105+r()*45|0},${38+r()*20|0})`;g.lineWidth=2.4*(1-t*0.5);
      g.beginPath();g.moveTo(nx,ny);g.lineTo(nx+c*ll+s*ll*0.3,ny+s*ll-c*ll*0.3);g.stroke();
      g.beginPath();g.moveTo(nx,ny);g.lineTo(nx-c*ll+s*ll*0.3,ny-s*ll-c*ll*0.3);g.stroke();
      px=nx;py=ny;
    }
  }
  return toTex(cv);
}
function texReed(){
  const cv=mkCanvas(128,256),g=cv.getContext('2d'),r=mulberry32(71);
  for(let b=0;b<11;b++){
    const x=10+r()*108,h=150+r()*100,lean=(r()-0.5)*26,w=2+r()*2.2,gr=g.createLinearGradient(0,256,0,256-h);
    gr.addColorStop(0,'rgb(60,84,34)');gr.addColorStop(1,'rgb(140,160,70)');g.fillStyle=gr;
    g.beginPath();g.moveTo(x-w,256);g.quadraticCurveTo(x+lean*0.2,256-h*0.5,x+lean,256-h);g.quadraticCurveTo(x+w+lean*0.4,256-h*0.5,x+w,256);g.fill();
  }
  for(let k=0;k<3;k++){
    const x=30+r()*68,top=40+r()*30;
    g.strokeStyle='rgb(110,130,60)';g.lineWidth=2.2;g.beginPath();g.moveTo(x,256);g.lineTo(x+(r()-0.5)*8,top);g.stroke();
    g.fillStyle='#5a3a22';g.beginPath();g.ellipse(x+(r()-0.5)*8,top+16,5.5,19,0,0,6.283);g.fill();
  }
  return toTex(cv);
}
function texMoss(){
  const cv=mkCanvas(64,256),g=cv.getContext('2d'),r=mulberry32(81);
  for(let s=0;s<18;s++){const x0=4+r()*56,len=110+r()*140;
    for(let y=0;y<len;y+=3){const x=x0+Math.sin(y*0.05+s)*3+(r()-0.5)*2;
      g.fillStyle=`rgba(${150+r()*30|0},${160+r()*30|0},${140+r()*20|0},${0.95*(1-y/len)})`;g.fillRect(x,y,2.4,3.6);}}
  return toTex(cv);
}
function texFrond(){
  const cv=mkCanvas(256,128),g=cv.getContext('2d');g.lineCap='round';
  for(let k=0;k<=46;k++){
    const t=k/46,x=4+t*246,y=64+Math.sin(t*3)*2,len=Math.sin(Math.PI*Math.min(1,t*1.05+0.04))*54*(0.35+0.65*(1-t*0.5))+3;
    g.strokeStyle=`rgb(${48+t*50|0},${96+t*40|0},${30+t*18|0})`;g.lineWidth=3-1.4*t;
    g.beginPath();g.moveTo(x,y);g.lineTo(x+len*0.55,y-len);g.stroke();
    g.beginPath();g.moveTo(x,y);g.lineTo(x+len*0.55,y+len);g.stroke();
  }
  g.strokeStyle='rgb(92,110,48)';g.lineWidth=3.2;g.beginPath();g.moveTo(2,64);g.lineTo(252,67);g.stroke();
  return toTex(cv);
}
function texBark(){
  const cv=mkCanvas(128,256),g=cv.getContext('2d'),r=mulberry32(91);g.fillStyle='#6b5a49';g.fillRect(0,0,128,256);
  for(let i=0;i<260;i++){const x=r()*128,w=1+r()*4,l=30+r()*140,y=r()*256;
    g.fillStyle=r()<0.5?`rgba(30,22,14,${0.25+r()*0.3})`:`rgba(150,130,105,${0.15+r()*0.2})`;g.fillRect(x,y,w,l);}
  return toTex(cv,true);
}
function texPalmBark(){
  const cv=mkCanvas(128,64),g=cv.getContext('2d'),r=mulberry32(97);g.fillStyle='#8a7556';g.fillRect(0,0,128,64);
  for(let x=0;x<128;x+=8){g.fillStyle='rgba(50,38,24,.55)';g.fillRect(x,0,3,64);}
  for(let i=0;i<300;i++){g.fillStyle=`rgba(40,30,20,${r()*0.25})`;g.fillRect(r()*128,r()*64,2,2);}
  return toTex(cv,true);
}
function texScute(){
  const cv=mkCanvas(128,128),g=cv.getContext('2d'),r=mulberry32(41);g.fillStyle='#585858';g.fillRect(0,0,128,128);
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){const l=170+r()*70|0;g.fillStyle=`rgb(${l},${l},${l})`;g.beginPath();g.ellipse(x*16+(y%2)*8+8,y*16+8,7.2,6.8,0,0,6.283);g.fill();}
  return toTex(cv,true);
}
const T={needle:texNeedle(),leaf:texLeaf(),grass:texGrass(),fern:texFern(),reed:texReed(),moss:texMoss(),frond:texFrond(),bark:texBark(),palmBark:texPalmBark(),scute:texScute()};
T.bark.repeat.set(3,3);T.palmBark.repeat.set(14,2);

/* materiais de folhagem com vento */
const windU={value:0};
function foliage(mat,amp,hang){
  mat.onBeforeCompile=sh=>{
    sh.uniforms.uTime=windU;
    sh.vertexShader=sh.vertexShader.replace('void main() {','uniform float uTime;\nvoid main() {').replace('#include <begin_vertex>',`#include <begin_vertex>
      float ph=0.0;
      #ifdef USE_INSTANCING
        ph=instanceMatrix[3].x*0.21+instanceMatrix[3].z*0.17;
      #endif
      float bd=${hang?'max(-transformed.y,0.0)':'max(transformed.y,0.0)'};
      transformed.x+=sin(uTime*1.7+ph)*${amp.toFixed(3)}*bd*bd*0.2;
      transformed.z+=cos(uTime*1.3+ph*1.3)*${amp.toFixed(3)}*bd*bd*0.14;`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\n normal=normalize((viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz);');
  };
  mat.customProgramCacheKey=()=>'fol'+amp+(hang?'h':'');
  return mat;
}
const cardMat=(tex,amp,hang)=>foliage(new THREE.MeshStandardMaterial({map:tex,alphaTest:0.5,side:THREE.DoubleSide,roughness:1,metalness:0}),amp,hang);
const M={
  needle:cardMat(T.needle,0.25),leaf:cardMat(T.leaf,0.25),grass:cardMat(T.grass,1.2),fern:cardMat(T.fern,0.5),
  reed:cardMat(T.reed,0.5),moss:cardMat(T.moss,0.4,true),frond:cardMat(T.frond,0.12),
  bark:new THREE.MeshStandardMaterial({map:T.bark,roughness:1}),palmBark:new THREE.MeshStandardMaterial({map:T.palmBark,roughness:1}),
  knee:new THREE.MeshStandardMaterial({color:0x6a4a34,roughness:1}),
  rock:new THREE.MeshStandardMaterial({color:0xffffff,roughness:1,flatShading:true}),
  pad:new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.7,side:THREE.DoubleSide}),
  flower:new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.6})
};
/* geometrias de cartões cruzados */
/* texturas de planta do GTA IV (assets/world/gta4/*.png, geradas por engine/tools/gta4-import.js --grama na cópia local do jogo): trocam a textura desenhada quando existem */
function ivTexture(name,mat){new THREE.TextureLoader().load('assets/world/gta4/'+name+'.png',t=>{t.anisotropy=4;mat.map=t;mat.needsUpdate=true;},undefined,()=>{});return mat;}
function cardsGeo(w,h,n,cy){
  const pos=[],uv=[],nor=[],idx=[];
  for(let i=0;i<n;i++){
    const a=i*Math.PI/n,c=Math.cos(a),s=Math.sin(a),base=pos.length/3,xs=[-w/2,w/2,w/2,-w/2],ys=[0,0,h,h],us=[0,1,1,0],vs=[0,0,1,1];
    for(let k=0;k<4;k++){pos.push(xs[k]*c,ys[k]-cy,xs[k]*s);uv.push(us[k],vs[k]);nor.push(0,1,0);}
    idx.push(base,base+1,base+2,base,base+2,base+3);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));g.setIndex(idx);return g;
}
function frondGeo(L,Wd,segs){
  const pos=[],uv=[],nor=[],idx=[];
  for(let k=0;k<=segs;k++){const t=k/segs,z=t*L,y=-0.2*t*t*L,w=Wd*0.5*Math.sin(Math.PI*Math.min(1,t*1.1+0.1));
    pos.push(-w,y,z,w,y,z);uv.push(t,0,t,1);nor.push(0,1,0,0,1,0);
    if(k<segs){const a=k*2;idx.push(a,a+1,a+2,a+1,a+3,a+2);}}
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3));g.setIndex(idx);return g;
}
/* acumulador de instâncias */
const VEG_CHUNKS=[],_vf=new THREE.Frustum(),_vm=new THREE.Matrix4(),_vs=new THREE.Sphere();
function updateVegetationCulling(){
  camera.updateMatrixWorld();_vm.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);_vf.setFromProjectionMatrix(_vm);const cp=camera.position,D=DRAW.cur;
  for(const c of VEG_CHUNKS){const d=Math.hypot(c.cx-cp.x,c.cz-cp.z)-c.r;let v=d<c.range*(c.tree?D.treeMul:D.rangeMul);if(v&&c.lodSide){const dc=Math.hypot(c.cx-cp.x,c.cz-cp.z);v=c.lodSide==='near'?dc<c.lodDist:dc>=c.lodDist;}if(v){_vs.center.set(c.cx,Hq(c.cx,c.cz)+6,c.cz);_vs.radius=c.r+22;v=_vf.intersectsSphere(_vs)||d<60;}c.mesh.visible=v;if(c.cast)c.mesh.castShadow=d<80;}
  if(IMP.cells.length||IMP.fila.length)IMP.atualizar(cp,D);   // árvores-cartaz além do alcance 3D (DRAW.impostor)
  if(typeof capimRasteiro!=='undefined')capimRasteiro.atualizar(cp);
  if(FAR_CULL)updateFarCull();
  if(FAR_CULL&&!window.NEON_EDITOR&&(_mcT=(_mcT+1)%6)===0)mapObjectsFarCull(cp);
  if(typeof TERRAIN!=='undefined'&&TERRAIN.lod)TERRAIN.lod.update();   // LOD do terreno (G1B): só reavalia se a câmera andou >2 m ou mudou fov/tamanho
}
/* Blocos estáticos (FARC) inteiramente além da névoa (profundidade de vista > fog.far) saem só como cor de névoa = cor do fundo: não desenhar não muda um pixel.
   Só vale quando fundo e névoa têm a mesma cor (no pântano o fundo é misturado e a névoa encurta: aí tudo volta a ser desenhado). */
const _fcD=new THREE.Vector3(),_fcB=new THREE.Box3(),_fcV=new THREE.Vector3(),_fcM=new THREE.Matrix4();
function farSphere(m){            // esfera de mundo de uma malha (instanciada: cobre todas as instâncias; só para instâncias estáticas)
  const g=m.geometry;if(!g.boundingSphere)g.computeBoundingSphere();if(!m.isInstancedMesh)return g.boundingSphere;
  _fcB.makeEmpty();const gs=g.boundingSphere,a=m.instanceMatrix.array;
  for(let i=0;i<m.count;i++){_fcM.fromArray(a,i*16);const k=Math.max(_fcM.getMaxScaleOnAxis(),1e-6);_fcV.copy(gs.center).applyMatrix4(_fcM);_fcB.expandByPoint(_fcV.clone().addScalar(gs.radius*k));_fcB.expandByPoint(_fcV.clone().addScalar(-gs.radius*k));}
  const sp=new THREE.Sphere();_fcB.getBoundingSphere(sp);return sp;
}
function updateFarCull(){
  const f=scene.fog,bg=scene.background,on=!!(f&&bg&&bg.isColor&&Math.abs(bg.r-f.color.r)+Math.abs(bg.g-f.color.g)+Math.abs(bg.b-f.color.b)<0.004);
  camera.getWorldDirection(_fcD);const cp=camera.position,far=f?f.far+4:1e9;
  for(const m of FARC){
    let cull=false;
    if(on){const s=m.isInstancedMesh?(m.__fs||(m.__fs=farSphere(m))):farSphere(m);cull=(s.center.x-cp.x)*_fcD.x+(s.center.y-cp.y)*_fcD.y+(s.center.z-cp.z)*_fcD.z-s.radius>far;}
    if(cull!==!!m.__fc){m.__fc=cull;m.visible=!cull;}
  }
}
/* ============================ DRAW: FADE POR DISTÂNCIA E ÁRVORES-CARTAZ ============================
   1) Fade (dither): cada lote de vegetação (InstancedMesh) some por dissolução de ruído de tela (sem corte seco) nos últimos 28% do alcance:
      o alcance base vai num atributo por vértice da geometria (aDfR, m; negativo = árvore, multiplicado por DRAW.cur.treeMul; o shader ignora |valor| < 20) e a
      distância por pixel sai do vertex shader (vDfD). O alcance efetivo = base × DRAW.cur.rangeMul/treeMul (o culling por lote em updateVegetationCulling usa a mesma conta).
      Com ?draw=baixo o uniforme uDf.y vale 0: o 'discard' não roda (corte seco de antes).
   2) Árvores-cartaz (IMP): árvores de pack (>= 5 m, defs veg do mapa) ganham, além do alcance 3D, um cartaz cilíndrico (2 triângulos por árvore, silhueta procedural de copa
      redonda/cônica tingida pela cor média da folhagem do modelo, mesmo material standard das folhagens: luz, névoa e linearização iguais). Entre 72% e 100% do alcance 3D o
      modelo some e o cartaz aparece pelo MESMO ruído, complementar (cada pixel tem exatamente uma das duas versões: sem buraco e sem sobreposição). Cartazes ficam em células
      de 400 m (1 chamada por célula visível), criadas de forma incremental (orçamento DRAW.cur.streamMs por quadro) e só desenhadas até min(DRAW.impostor, fog.far). */
const DF_NOISE='float dfNoise(vec2 p){return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715))));}\n';
const DF_DISCARD='if(uDf.y>0.5&&abs(vDfR)>=20.0){float dfR=abs(vDfR)*(vDfR<0.0?uDf.w:uDf.z);float dfK=1.0-smoothstep(dfR*uDf.x,dfR,vDfD);if(dfK<dfNoise(gl_FragCoord.xy))discard;}\n';
function dfAttr(geo,range,tree){
  const n=geo.attributes.position.count,v=tree?-range:range,a=geo.getAttribute('aDfR');
  if(a&&a.count===n&&a.array[0]===v)return;
  geo.setAttribute('aDfR',new THREE.BufferAttribute(new Float32Array(n).fill(v),1));
}
const DF_MAIN=/void main\(\s*\)\s*\{/;
function drawFadeMat(mat){
  if(!mat||mat.isShaderMaterial||(mat.userData&&mat.userData.dfOn))return mat;
  const k0=typeof mat.customProgramCacheKey==='function'?mat.customProgramCacheKey():'';
  const prev=mat._fdUser!==undefined?mat._fdUser:(Object.prototype.hasOwnProperty.call(mat,'onBeforeCompile')?mat.onBeforeCompile:null);
  mat.onBeforeCompile=function(sh,rend){
    if(prev)prev.call(this,sh,rend);
    sh.uniforms.uDf=DRAW.uDf;
    sh.vertexShader='attribute float aDfR;\nvarying float vDfR;\nvarying float vDfD;\n'+sh.vertexShader.replace(DF_MAIN,'void main() {\n vDfR=aDfR;').replace('#include <project_vertex>','#include <project_vertex>\n vDfD=length(mvPosition.xyz);');
    sh.fragmentShader='uniform vec4 uDf;\nvarying float vDfR;\nvarying float vDfD;\n'+DF_NOISE+sh.fragmentShader.replace(DF_MAIN,'void main() {\n'+DF_DISCARD);
  };
  mat.customProgramCacheKey=()=>k0+'|df';
  mat.userData=mat.userData||{};mat.userData.dfOn=true;mat.needsUpdate=true;
  return mat;
}
/* clone (sem tocar no material original do GLB, que outros objetos podem usar) já com o fade */
const _dfClones=new Map();
function drawFadeClone(mat){
  if(Array.isArray(mat))return mat.map(drawFadeClone);
  if(!mat||mat.isShaderMaterial)return mat;
  let c=_dfClones.get(mat);if(c)return c;
  c=mat.clone();if(mat._fdUser)c.onBeforeCompile=mat._fdUser;
  if(Object.prototype.hasOwnProperty.call(mat,'customProgramCacheKey'))c.customProgramCacheKey=mat.customProgramCacheKey;
  drawFadeMat(c);_dfClones.set(mat,c);return c;
}
const IMP=(()=>{
  const CELL=400,cells=[],fila=[],mapa=new Map(),cfg={gain:0.44,minHeight:5,fillW:0.66,fillH:0.92,azul:0.8}   /* gain/fill calibrados contra a árvore 3D (cor média e área de pixels a 0,5–1,5 km) */;
  let mat=null,quad=null,tex=null,aquecido=false;
  function textura(){
    if(tex)return tex;
    const cv=document.createElement('canvas');cv.width=cv.height=256;const g=cv.getContext('2d'),r=mulberry32(4711);
    g.fillStyle='rgba(255,255,255,0.004)';g.fillRect(0,0,256,256);   // fundo quase transparente com cor branca: o mipmap não escurece a borda
    const lum=l=>{const v=Math.max(0,Math.min(255,Math.round(255*l)));return 'rgb('+v+','+v+','+v+')';};
    for(let c=0;c<4;c++){
      const ox=(c%2)*128,oy=Math.floor(c/2)*128;g.save();g.beginPath();g.rect(ox,oy,128,128);g.clip();
      if(c<2){   // copa redonda: tronco curto + união de blobs sombreados (luz no alto à esquerda)
        g.fillStyle=lum(.34);g.fillRect(ox+60,oy+84,8,44);
        for(let k=0;k<34;k++){
          const a=r()*6.283,d=Math.sqrt(r()),cx=ox+64+Math.cos(a)*d*(c?44:50),cy=oy+54+Math.sin(a)*d*(c?34:40)*(c?1.15:1),rad=13+r()*(c?15:20);
          const lit=.5-(Math.cos(a)*.35+Math.sin(a)*.65)*d*.5;   // 0 = escuro (baixo/direita) .. 1 = claro
          g.fillStyle=lum(.52+.48*Math.max(0,Math.min(1,lit+(r()-.5)*.35)));g.beginPath();g.arc(cx,cy,rad,0,6.283);g.fill();
        }
      }else{   // conífera: tronco + camadas de saias irregulares, cada uma mais larga que a de cima
        g.fillStyle=lum(.32);g.fillRect(ox+61,oy+108,6,20);
        const tiers=c===2?5:6;
        for(let t=tiers-1;t>=0;t--){
          const y0=oy+4+t*(104/tiers)*.82,y1=y0+(104/tiers)*1.55,w=(c===2?18:14)+t*(52/tiers)*(c===2?1:1.05);
          g.fillStyle=lum(.5+.28*(1-t/tiers)+(r()-.5)*.12);g.beginPath();g.moveTo(ox+64,y0);
          for(let k=0;k<=8;k++){const f=k/8;g.lineTo(ox+64+w*(f*2-1)*(1+(r()-.5)*.14),y1-(Math.abs(f*2-1)<.99?r()*6:0));}
          g.closePath();g.fill();
          g.fillStyle=lum(.78+.2*(1-t/tiers));g.beginPath();g.moveTo(ox+64,y0);g.lineTo(ox+64-w*.7,y1-4);g.lineTo(ox+64-w*.15,y1-6);g.closePath();g.fill();
        }
      }
      g.restore();
    }
    tex=new THREE.CanvasTexture(cv);tex.anisotropy=4;tex.generateMipmaps=true;tex.minFilter=THREE.LinearMipmapLinearFilter;return tex;
  }
  function material(){
    if(mat)return mat;
    mat=new THREE.MeshStandardMaterial({map:textura(),alphaTest:.5,side:THREE.DoubleSide,roughness:1,metalness:0});
    mat.onBeforeCompile=sh=>{
      sh.uniforms.uDf=DRAW.uDf;
      sh.vertexShader='attribute float aDfR;\nattribute float aCell;\nvarying float vDfR;\nvarying float vDfD;\n'+sh.vertexShader
        .replace(DF_MAIN,'void main() {\n vDfR=aDfR;')
        .replace('#include <uv_vertex>','#include <uv_vertex>\n vUv=vec2((uv.x+mod(aCell,2.0))*0.5,(uv.y+floor(aCell*0.5))*0.5);')
        .replace('#include <project_vertex>',`
          vec3 ic=(modelMatrix*vec4(instanceMatrix[3].xyz,1.0)).xyz;
          float isx=length(instanceMatrix[0].xyz),isy=length(instanceMatrix[1].xyz);
          vec3 ito=cameraPosition-ic;vec3 ir=normalize(vec3(ito.z,0.0,-ito.x)+vec3(1e-5,0.0,0.0));
          vec4 mvPosition=viewMatrix*vec4(ic+ir*transformed.x*isx+vec3(0.0,1.0,0.0)*transformed.y*isy,1.0);
          gl_Position=projectionMatrix*mvPosition;
          vDfD=length(mvPosition.xyz);`);
      sh.fragmentShader='uniform vec4 uDf;\nvarying float vDfR;\nvarying float vDfD;\n'+DF_NOISE+sh.fragmentShader
        .replace(DF_MAIN,'void main() {\n if(uDf.y>0.5){float dfR=abs(vDfR)*uDf.w;float dfK=1.0-smoothstep(dfR*uDf.x,dfR,vDfD);if(dfK>=dfNoise(gl_FragCoord.xy))discard;}\n')
        .replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\n normal=normalize((viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz);');
    };
    mat.customProgramCacheKey=()=>'arvore-cartaz-v1';
    return mat;
  }
  function geoBase(){
    if(quad)return quad;
    quad=new THREE.BufferGeometry();
    quad.setAttribute('position',new THREE.Float32BufferAttribute([-.5,0,0,.5,0,0,.5,1,0,-.5,1,0],3));
    quad.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1],2));
    quad.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1,0,0,1],3));
    quad.setIndex([0,1,2,0,2,3]);return quad;
  }
  /* cor média da folhagem de um modelo (textura × cor do material), preferindo as malhas com alphaTest (cartões de folha) */
  function corMedia(meshes){
    const leaf=meshes.filter(m=>(Array.isArray(m.material)?m.material:[m.material]).some(x=>x&&x.alphaTest>0)),use=leaf.length?leaf:meshes;
    let R=0,G=0,B=0,W=0;
    const cv=document.createElement('canvas');cv.width=cv.height=8;const g=cv.getContext('2d');
    for(const m of use){
      const mm=(Array.isArray(m.material)?m.material:[m.material])[0];if(!mm)continue;const w=m.geometry.attributes.position.count;
      let r=1,gg=1,b=1;
      const img=mm.map&&mm.map.image;
      if(img&&(img.width||img.naturalWidth)){
        try{g.clearRect(0,0,8,8);g.drawImage(img,0,0,8,8);const d=g.getImageData(0,0,8,8).data;let ar=0,ag=0,ab=0,aw=0;
          for(let i=0;i<d.length;i+=4){const a=d[i+3]/255;if(a<.3)continue;ar+=d[i]*a;ag+=d[i+1]*a;ab+=d[i+2]*a;aw+=a;}
          if(aw>0){r=ar/aw/255;gg=ag/aw/255;b=ab/aw/255;}else{r=.3;gg=.42;b=.2;}
        }catch(e){r=.3;gg=.42;b=.2;}
        if(mm.color){r*=mm.color.r;gg*=mm.color.g;b*=mm.color.b;}
      }else if(mm.color){r=mm.color.r;gg=mm.color.g;b=mm.color.b;}
      R+=r*w;G+=gg*w;B+=b*w;W+=w;
    }
    return W?[R/W,G/W,B/W]:[.28,.4,.2];
  }
  /* registra as árvores de um grupo (defs veg do mapa): tamanho do modelo (bb) e alcance 3D base (range, m). */
  function adicionar(ref,meshes,bb,defs,range){
    if(window.NEON_EDITOR||!defs.length)return;
    const sz=bb.getSize(new THREE.Vector3()),H0=sz.y,W0=Math.max(sz.x,sz.z);
    if(H0*(defs.reduce((a,d)=>a+(d.scale?d.scale[1]:1),0)/defs.length)<cfg.minHeight)return;
    const cor=corMedia(meshes),conifera=H0/Math.max(W0,.1)>1.55,base=conifera?2:0;
    for(let i=0;i<defs.length;i++){
      const d=defs[i],s=d.scale||[1,1,1],hs=hash2(Math.round(d.pos[0]*7),Math.round(d.pos[2]*7)),k=.88+.24*hs;
      const key=Math.floor(d.pos[0]/CELL)+','+Math.floor(d.pos[2]/CELL);let c=mapa.get(key);
      if(!c){c={key,x:[],cx:0,cz:0,cy:0,r:0,mesh:null,suja:true,t:0,n:0,fila:false};mapa.set(key,c);}
      const w=W0*Math.max(s[0],s[2])*cfg.fillW,h=H0*s[1]*cfg.fillH,y=d.pos[1]+bb.min.y*s[1];
      c.x.push(d.pos[0],y,d.pos[2],w,h,cor[0]*k*cfg.gain,cor[1]*k*cfg.gain,cor[2]*k*cfg.gain*cfg.azul,base+(hs>.5?1:0),range);
      c.suja=true;c.t=performance.now();if(!c.fila){c.fila=true;fila.push(c);}
    }
  }
  const _m=new THREE.Matrix4(),_c=new THREE.Color(),_p=new THREE.Vector3(),_s=new THREE.Vector3(),_one=new THREE.Quaternion();
  function construir(c){
    const n=c.x.length/10;if(c.mesh){scene.remove(c.mesh);c.mesh.geometry.dispose();c.mesh.dispose();c.mesh=null;}
    const gb=geoBase(),g=new THREE.InstancedBufferGeometry();g.index=gb.index;g.setAttribute('position',gb.attributes.position);g.setAttribute('uv',gb.attributes.uv);g.setAttribute('normal',gb.attributes.normal);
    const cell=new Float32Array(n),rng=new Float32Array(n);let sx=0,sz=0,sy=0;
    const im=new THREE.InstancedMesh(g,material(),n);
    for(let i=0;i<n;i++){
      const o=i*10;_p.set(c.x[o],c.x[o+1],c.x[o+2]);_s.set(c.x[o+3],c.x[o+4],1);_m.compose(_p,_one,_s);im.setMatrixAt(i,_m);
      im.setColorAt(i,_c.setRGB(Math.min(1.6,c.x[o+5]),Math.min(1.6,c.x[o+6]),Math.min(1.6,c.x[o+7])));
      cell[i]=c.x[o+8];rng[i]=-c.x[o+9];sx+=c.x[o];sz+=c.x[o+2];sy+=c.x[o+1];
    }
    g.setAttribute('aCell',new THREE.InstancedBufferAttribute(cell,1));g.setAttribute('aDfR',new THREE.InstancedBufferAttribute(rng,1));
    c.cx=sx/n;c.cz=sz/n;c.cy=sy/n;let r=0;for(let i=0;i<n;i++)r=Math.max(r,Math.hypot(c.x[i*10]-c.cx,c.x[i*10+2]-c.cz)+c.x[i*10+4]*.5);c.r=r;
    im.instanceMatrix.setUsage(THREE.StaticDrawUsage);im.matrixAutoUpdate=false;im.frustumCulled=false;im.castShadow=false;im.receiveShadow=false;im.visible=false;im.name='arvores-cartaz';
    scene.add(im);c.mesh=im;c.suja=false;c.n=n;if(!cells.includes(c))cells.push(c);
  }
  function pump(ms){
    const t0=performance.now();
    for(let i=0;i<fila.length&&performance.now()-t0<ms;){
      const c=fila[i];if(performance.now()-c.t<350){i++;continue;}   // espera o resto do grupo chegar (vários modelos na mesma célula) antes de montar
      fila.splice(i,1);c.fila=false;construir(c);
    }
  }
  const _sp=new THREE.Sphere();
  function atualizar(cp,D){
    if(fila.length)pump(D.streamMs>0?D.streamMs:4);
    const forcar=!aquecido&&cells.length>0;if(forcar)aquecido=true;   // o primeiro cartaz é desenhado uma vez (compila o programa agora, não quando a primeira árvore distante aparecer)
    const on=D.impostor>0&&D.dither>0,limite=Math.min(D.impostor,(scene.fog?scene.fog.far:1e9)+120);
    for(const c of cells){
      let v=false;
      if(on){const d=Math.hypot(c.cx-cp.x,c.cz-cp.z)-c.r;v=d<limite;if(v){_sp.center.set(c.cx,c.cy+8,c.cz);_sp.radius=c.r+10;v=_vf.intersectsSphere(_sp)||d<30;}}
      if(forcar&&c===cells[0])v=true;
      if(c.mesh&&c.mesh.visible!==v)c.mesh.visible=v;
    }
  }
  function tudo(){while(fila.length){const c=fila.shift();c.fila=false;construir(c);}}
  return {cells,fila,cfg,adicionar,atualizar,tudo,get material(){return mat;},get nInst(){let n=0;for(const c of cells)n+=c.n;return n;}};
})();
/* objetos 3D individuais do mapa (prédios, galpões: placements.js mapObjects, 1 Group por objeto): inteiros além da névoa (fog.far) não são desenhados, como os blocos de FARC.
   Esfera de mundo calculada uma vez, quando o modelo já carregou; a cada 6 quadros; só mexe no 'visible' que ele mesmo escondeu (__fc). Fora do editor. */
let _mcT=0;const _mcB=new THREE.Box3();
function mapObjectsFarCull(cp){
  if(typeof mapObjects==='undefined'||!mapObjects.length||!scene.fog)return;
  const far=scene.fog.far+80;
  for(const o of mapObjects){
    let s=o.userData.__fs;
    if(s===undefined){if(!o.children.length)continue;_mcB.makeEmpty().setFromObject(o);if(_mcB.isEmpty())continue;s=o.userData.__fs=_mcB.getBoundingSphere(new THREE.Sphere());}
    const cull=Math.hypot(s.center.x-cp.x,s.center.y-cp.y,s.center.z-cp.z)-s.radius>far;
    if(cull!==!!o.userData.__fc){if(cull){if(!o.visible)continue;o.visible=false;}else o.visible=true;o.userData.__fc=cull;}
  }
}
const WHITE=new THREE.Color(1,1,1),dum=new THREE.Object3D();dum.rotation.order='YXZ';
class Inst{
  constructor(geo,mat){this.geo=geo;this.mat=mat;this.m=[];this.c=[];}
  add(x,y,z,sx,sy,sz,ry,rx,color){dum.position.set(x,y,z);dum.rotation.set(rx||0,ry||0,0);dum.scale.set(sx,sy,sz);dum.updateMatrix();this.m.push(dum.matrix.clone());this.c.push(color||null);return this.m.length-1;}
  build(cast,range){
    if(!this.m.length)return null;
    dfAttr(this.geo,range||650,false);drawFadeMat(this.mat);   // dissolve por ruído nos últimos 28% do alcance (DRAW); ?draw=baixo = corte seco de antes
    const CELL=280,cells=new Map(),useC=this.c.some(Boolean);this.where=[];   // where[i] = [malha, índice na malha] (o editor move/apaga árvores)
    this.m.forEach((m,i)=>{const k=Math.floor(m.elements[12]/CELL)+','+Math.floor(m.elements[14]/CELL);let l=cells.get(k);if(!l){l=[];cells.set(k,l);}l.push(i);});
    for(const [k,ids] of cells){
      const mesh=new THREE.InstancedMesh(this.geo,this.mat,ids.length);let sx=0,sz=0;
      ids.forEach((id,j)=>{this.where[id]=[mesh,j];mesh.setMatrixAt(j,this.m[id]);sx+=this.m[id].elements[12];sz+=this.m[id].elements[14];if(useC)mesh.setColorAt(j,this.c[id]||WHITE);});
      mesh.frustumCulled=false;mesh.castShadow=!!cast;scene.add(mesh);
      let r=0;const cx=sx/ids.length,cz=sz/ids.length;ids.forEach(id=>{r=Math.max(r,Math.hypot(this.m[id].elements[12]-cx,this.m[id].elements[14]-cz));});
      VEG_CHUNKS.push({mesh,cx,cz,r:r+14,range:range||650,cast:!!cast});
    }
    return null;
  }
}
const col=(r,g,b)=>new THREE.Color(r,g,b);
/* amostragem de pontos */
function pick(n,tries,box,pred){
  if(!SceneRuntime.city)return [];
  const out=[];
  for(let t=0;t<tries&&out.length<n;t++){const x=rr(box[0],box[1]),z=rr(box[2],box[3]),h=Hq(x,z);if(favelaMask(x,z)<0.02&&pred(x,z,h))out.push([x,z,h]);}
  return out;
}
const ALL=[X0+40,X1-40,Z0+40,Z1-40],SWBOX=[-520,520,HALF+5,HALF+SWD+130];

