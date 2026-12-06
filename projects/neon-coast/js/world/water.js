/* NEON COAST — Água do oceano e do pântano */
'use strict';
/* ============================ ÁGUA ============================ */
function texWaterNormal(){
  const n=256,cv=mkCanvas(n,n),g=cv.getContext('2d'),img=g.createImageData(n,n),r=mulberry32(51),waves=[];
  for(let k=0;k<7;k++)waves.push({kx:Math.floor(r()*6)+1,kz:Math.floor(r()*6)+1,sx:r()<0.5?1:-1,ph:r()*6.283,a:0.55/(1+k*0.55)});
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let nx=0,ny=0;
    for(const w of waves){const arg=6.283*(w.kx*w.sx*x/n+w.kz*y/n)+w.ph,c=Math.cos(arg)*w.a*0.4;nx-=c*w.kx*w.sx;ny-=c*w.kz;}
    const l=Math.hypot(nx,ny,1),i=(y*n+x)*4;
    img.data[i]=(nx/l*0.5+0.5)*255;img.data[i+1]=(ny/l*0.5+0.5)*255;img.data[i+2]=(1/l*0.5+0.5)*255;img.data[i+3]=255;
  }
  g.putImageData(img,0,0);return toTex(cv,true);
}
/* Texturas locais de Proper Shaders (Junior_Djjr), convertidas de DDS para PNG. */
function properTexture(name, uniform) {
  new THREE.TextureLoader().load('assets/world/proper-shaders/' + name + '.png', texture => {
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    uniform.value=texture;
  }, undefined, () => {});
}
const waterNormal=texWaterNormal();
const waterDepthData=new Uint8Array(SceneRuntime.city ? HG.length : 1);
const waterDepth=new THREE.DataTexture(waterDepthData,SceneRuntime.city?W1:1,SceneRuntime.city?NZ+1:1,THREE.LuminanceFormat);
waterDepth.minFilter=waterDepth.magFilter=THREE.LinearFilter;
/* ============ G5 — OCEANO (Gerstner, ocean.js) ============
   OCEAN2_ON=false (?noocean2=1, ou sem Ocean/cidade) deixa tudo como no G4: malha única, swell GLSL de 2 senoides, física com WL fixo.
   Mapas de corpo d'água: oceano = componente conexa grande de HG<WL (>2 km²); o resto é lago; pântano onde SWG>.5. O ganho de amplitude por corpo vai numa textura
   de 8 bits com a MESMA grade da profundidade; a CPU (Ocean.sample) lê os mesmos bytes com a mesma interpolação bilinear que a GPU. */
const OCEAN2_ON=typeof Ocean!=='undefined'&&SceneRuntime.city&&!/[?&]noocean2=1/.test(location.search);
const waterGainData=new Uint8Array(OCEAN2_ON?HG.length:1),waterBodyData=new Uint8Array(OCEAN2_ON?HG.length:1);
const waterGain=new THREE.DataTexture(waterGainData,OCEAN2_ON?W1:1,OCEAN2_ON?NZ+1:1,THREE.LuminanceFormat);
waterGain.minFilter=waterGain.magFilter=THREE.LinearFilter;
let oceanReady=false;
function oceanClassificar(){
  const n=HG.length,rotulo=new Int32Array(n),pilha=new Int32Array(n),areas=[0];
  for(let s=0;s<n;s++){
    if(HG[s]>=WL||rotulo[s])continue;
    const id=areas.length;let topo=0,cont=0;pilha[topo++]=s;rotulo[s]=id;
    while(topo){
      const i=pilha[--topo],x=i%W1,z=(i-x)/W1;cont++;
      if(x>0&&HG[i-1]<WL&&!rotulo[i-1]){rotulo[i-1]=id;pilha[topo++]=i-1;}
      if(x<NX&&HG[i+1]<WL&&!rotulo[i+1]){rotulo[i+1]=id;pilha[topo++]=i+1;}
      if(z>0&&HG[i-W1]<WL&&!rotulo[i-W1]){rotulo[i-W1]=id;pilha[topo++]=i-W1;}
      if(z<NZ&&HG[i+W1]<WL&&!rotulo[i+W1]){rotulo[i+W1]=id;pilha[topo++]=i+W1;}
    }
    areas.push(cont*CS*CS);
  }
  for(let i=0;i<n;i++){
    const r=rotulo[i];
    waterBodyData[i]=!r?0:(SWG[i]>.5?Ocean.BODY.SWAMP:areas[r]>2e6?Ocean.BODY.OCEAN:Ocean.BODY.LAKE);
  }
  oceanGanho(0,NX,0,NZ);
  oceanReady=true;
}
/* ganho (byte) por célula; a terra ao lado da água herda o ganho do vizinho molhado (a interpolação bilinear não "puxa" a amplitude para 0 na margem) */
function oceanGanho(x0,x1,z0,z1){
  for(let z=Math.max(0,z0);z<=Math.min(NZ,z1);z++)for(let x=Math.max(0,x0);x<=Math.min(NX,x1);x++){
    const i=z*W1+x,b=waterBodyData[i];
    let g=b?Ocean.BODIES[b].gain:0;
    if(!b)for(let dz=-1;dz<=1&&!g;dz++)for(let dx=-1;dx<=1;dx++){
      const xx=x+dx,zz=z+dz;if(xx<0||zz<0||xx>NX||zz>NZ)continue;
      const nb=waterBodyData[zz*W1+xx];if(nb&&Ocean.BODIES[nb].gain>g)g=Ocean.BODIES[nb].gain;
    }
    waterGainData[i]=Math.round(clamp(g,0,1)*255);
  }
  waterGain.needsUpdate=true;
}
/* editor/terreno editado: célula que virou água sem corpo vira lago; célula que secou perde o corpo */
function oceanAtualizarCelulas(x0,x1,z0,z1){
  for(let z=Math.max(0,z0);z<=Math.min(NZ,z1);z++)for(let x=Math.max(0,x0);x<=Math.min(NX,x1);x++){
    const i=z*W1+x;
    if(HG[i]<WL){if(!waterBodyData[i])waterBodyData[i]=Ocean.BODY.LAKE;}else waterBodyData[i]=0;
  }
  oceanGanho(x0-1,x1+1,z0-1,z1+1);
}
/* leitura bilinear de um mapa de bytes com a MESMA convenção do shader (texel i = ponto X0+i*CS); -1 fora da grade */
function oceanBilinear(arr,x,z){
  const fx=(x-X0)/CS,fz=(z-Z0)/CS;
  if(!(fx>=0&&fz>=0&&fx<=NX&&fz<=NZ))return -1;
  const ix=Math.min(NX-1,fx|0),iz=Math.min(NZ-1,fz|0),tx=fx-ix,tz=fz-iz,i=iz*W1+ix;
  return (arr[i]*(1-tx)+arr[i+1]*tx)*(1-tz)+(arr[i+W1]*(1-tx)+arr[i+W1+1]*tx)*tz;
}
if(OCEAN2_ON){
  oceanClassificar();
  Ocean.setSeaLevel(WL);
  Ocean.attach({
    depthTexAt:(x,z)=>{const v=oceanBilinear(waterDepthData,x,z);return v<0?20:v/255*24-4;},
    gainAt:(x,z)=>{const v=oceanBilinear(waterGainData,x,z);return v<0?1:v/255;},
    bodyAt:(x,z)=>{const ix=Math.round((x-X0)/CS),iz=Math.round((z-Z0)/CS);return ix<0||iz<0||ix>NX||iz>NZ?Ocean.BODY.OCEAN:waterBodyData[iz*W1+ix];},
    groundAt:(x,z)=>{const fx=(x-X0)/CS,fz=(z-Z0)/CS;return fx>=0&&fz>=0&&fx<=NX&&fz<=NZ?Hq(x,z):WL-30;}
  });
}
function refreshWaterDepth(x0=0,x1=NX,z0=0,z1=NZ){
  if(!SceneRuntime.city)return;
  for(let z=Math.max(0,z0);z<=Math.min(NZ,z1);z++)for(let x=Math.max(0,x0);x<=Math.min(NX,x1);x++){
    const i=z*W1+x;
    waterDepthData[i]=Math.round(clamp((WL-HG[i]+4)/24,0,1)*255);
  }
  waterDepth.needsUpdate=true;
  if(OCEAN2_ON&&oceanReady)oceanAtualizarCelulas(x0,x1,z0,z1);
}
refreshWaterDepth();
/* ============ G6 — COSTA (shore.js): lâmina de avanço/recuo (SWE local) sobre a malha do oceano ============
   SHORE_ON=false (?noshore=1, sem Shore/Ocean2 ou sem textura float) deixa tudo EXATAMENTE como no G5 (nenhum GLSL, uniforme ou textura novos é criado/injetado).
   Com SHORE_ON o Shore mantém um tile 64×64 @ 2 m na costa mais próxima (≤150 m da câmera). A MESMA malha do clipmap do G5 passa a seguir η da SWE dentro do tile (peso 0→1 numa rampa de
   12 m: sem degrau com o oceano), os fragmentos usam a profundidade REAL (superfície − fundo a 1 m), a lâmina some onde não há água (sem água flutuando sobre terra) e a espuma/aresta vêm
   do campo advectado da SWE. Texturas float NEAREST com bilinear manual de 4 leituras (sem OES_texture_float_linear). t0 = (η estendido, h, u, v); t1 = (espuma, swash01, dη/dx, dη/dz). */
const SHORE_ON=OCEAN2_ON&&typeof Shore!=='undefined'&&!/[?&]noshore=1/.test(location.search)&&typeof renderer!=='undefined'&&!!renderer.capabilities&&(!!renderer.capabilities.isWebGL2||renderer.extensions.has('OES_texture_float'));
const SHORE_REACH=SHORE_ON?Shore.config.floodCeilingM+.3:1.2;   // alcance vertical (m acima de WL) em que a água da costa é consultada (G5: 1,2 m)
const shoreD={n:0,m:0,t0:null,t1:null,bed:null};
const shoreTex=(w,h,data)=>{const t=new THREE.DataTexture(data,w,h,THREE.RGBAFormat,THREE.FloatType);t.minFilter=t.magFilter=THREE.NearestFilter;t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;return t;};
const shoreU=SHORE_ON?{
  shoreT0:{value:shoreTex(1,1,new Float32Array([-999,0,0,0]))},shoreT1:{value:shoreTex(1,1,new Float32Array(4))},shoreBed:{value:shoreTex(1,1,new Float32Array(4))},
  shoreRect:{value:new THREE.Vector4(0,0,2,64)},shoreInfo:{value:new THREE.Vector4(0,12,64,WL)}
}:{};
/* ganchos: fundo = a MESMA malha do terreno visível/física (triângulos), nível do mar = WL, molhado = estado único do Rain (rain.js/sky.js carregam depois: leitura preguiçosa) */
if(SHORE_ON){
  const rainOn=()=>typeof RAIN2_ON!=='undefined'&&RAIN2_ON&&typeof Rain!=='undefined';
  Shore.attach({ground:(x,z)=>alturaTrianguloTerreno(x,z),seaLevel:WL,ocean:Ocean,
    wetSink:(x,z,h)=>{if(!rainOn())return false;Rain.wetCell(x,z,Math.min(.12,.03+h*8),Math.min(2.4,1.2+h*30));return true;},
    wetnessAt:(x,z)=>rainOn()?Rain.wetnessAt(x,z):NaN});
}
/* peso do tile (rampa nas bordas) e leitura bilinear mascarada: células sem água/borda (η < −500) não entram na média */
const shoreWeightGLSL=`
  uniform vec4 shoreRect,shoreInfo;
  float shoreWeight(vec2 p){
    if(shoreInfo.x<.5)return 0.0;
    vec2 q=p-shoreRect.xy,e=min(q,shoreRect.z*vec2(shoreRect.w,shoreInfo.z)-q);
    return smoothstep(0.0,shoreInfo.y,min(e.x,e.y));
  }
`;
const shoreGLSL=`
  precision highp sampler2D;
  uniform sampler2D shoreT0,shoreT1,shoreBed;
  ${shoreWeightGLSL}
  vec2 shoreUV(vec2 ij){return (ij+.5)/vec2(shoreRect.w,shoreInfo.z);}
  // devolve o peso válido; eta = η médio mascarado; t1v = (espuma, swash01, dη/dx, dη/dz)
  float shoreField(vec2 p,out float eta,out vec4 t1v){
    vec2 g=(p-shoreRect.xy)/shoreRect.z-.5,i0=floor(g),f=g-i0;
    float ws=0.0,es=0.0;t1v=vec4(0.0);
    for(int c=0;c<4;c++){
      vec2 o=vec2(float(c-(c/2)*2),float(c/2));
      vec2 ij=i0+o;
      if(ij.x<0.0||ij.y<0.0||ij.x>=shoreRect.w||ij.y>=shoreInfo.z)continue;
      vec2 uv=shoreUV(ij);
      float e=texture2D(shoreT0,uv).x;
      if(e<-500.0)continue;
      float w=(o.x>.5?f.x:1.0-f.x)*(o.y>.5?f.y:1.0-f.y);
      ws+=w;es+=w*e;t1v+=w*texture2D(shoreT1,uv);
    }
    float iw=1.0/max(ws,1e-4);
    eta=es*iw;t1v*=iw;
    return ws;
  }
  float shoreEtaOnly(vec2 p,out float eta){
    vec2 g=(p-shoreRect.xy)/shoreRect.z-.5,i0=floor(g),f=g-i0;
    float ws=0.0,es=0.0;
    for(int c=0;c<4;c++){
      vec2 o=vec2(float(c-(c/2)*2),float(c/2));
      vec2 ij=i0+o;
      if(ij.x<0.0||ij.y<0.0||ij.x>=shoreRect.w||ij.y>=shoreInfo.z)continue;
      float e=texture2D(shoreT0,shoreUV(ij)).x;
      if(e<-500.0)continue;
      float w=(o.x>.5?f.x:1.0-f.x)*(o.y>.5?f.y:1.0-f.y);
      ws+=w;es+=w*e;
    }
    eta=es/max(ws,1e-4);
    return ws;
  }
  // fundo a 1 m (2×2 amostras por célula do tile), bilinear
  float shoreBedAt(vec2 p){
    vec2 n2=vec2(shoreRect.w,shoreInfo.z)*2.0;
    vec2 g=clamp((p-shoreRect.xy)/(shoreRect.z*.5)-.5,vec2(0.0),n2-1.0),i0=floor(g),f=g-i0,i1=min(i0+1.0,n2-1.0);
    float a=texture2D(shoreBed,(i0+.5)/n2).x,b=texture2D(shoreBed,(vec2(i1.x,i0.y)+.5)/n2).x,c=texture2D(shoreBed,(vec2(i0.x,i1.y)+.5)/n2).x,d=texture2D(shoreBed,(i1+.5)/n2).x;
    return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
  }
`;
const waterFx={
  waveA:{value:waterNormal},waveB:{value:waterNormal},foamMap:{value:waterNormal},
  bedMap:{value:waterDepth},...superficieMar,waterRain:{value:0},waterSky:{value:new THREE.Color()},
  waterWake:{value:Array.from({length:10},()=>new THREE.Vector4(0,0,-30,0))},
  hullHits:{value:Array.from({length:4},()=>new THREE.Vector4(0,0,-30,0))},
  waterBodies:{value:Array.from({length:4},()=>new THREE.Vector4())},
  waterBodyMotion:{value:Array.from({length:4},()=>new THREE.Vector4())},
  /* G5: o mesmo array (Ocean.uniformData) que a CPU usa em Ocean.sample */
  oceanW:{value:new Float32Array(OCEAN2_ON?Ocean.UNIFORM_FLOATS:4)},oceanBed:{value:waterDepth},oceanGainMap:{value:waterGain},
  oceanMap:{value:new THREE.Vector4(X0,Z0,1/W1,1/(NZ+1))},oceanGrid:{value:new THREE.Vector4(CS,W1,NZ+1,0)},
  oceanBelow:{value:0},oceanMicro:{value:.7},oceanDrift:{value:new THREE.Vector2(.3,.1)},oceanUnder:{value:new THREE.Color(.04,.2,.28)},
  ...shoreU
};
const waterModes={auto:null,calmo:.12,agitado:.92};
let waterMode='auto';
function setWaterMode(mode){
  if(!Object.hasOwn(waterModes,mode))return;
  waterMode=mode;
  if(mode!=='auto')waterFx.seaState.value=waterModes[mode];
}
const waterTestParams=new URLSearchParams(location.search);
if(waterTestParams.has('test'))setWaterMode(waterTestParams.get('sea'));
properTexture('Normal1',waterFx.waveA);
properTexture('Normal2',waterFx.waveB);
properTexture('foam',waterFx.foamMap);
const waterMat=new THREE.MeshStandardMaterial({color:0x1b6ea0,roughness:.18,metalness:.08,transparent:true,opacity:.88,depthWrite:false,normalMap:waterNormal});
const waterDisplacementGLSL=`
  ${superficieMarGLSL}
  uniform vec4 hullHits[4],waterBodies[4],waterBodyMotion[4];
  vec2 bodyCoords(vec2 point,vec4 body,vec4 motion){
    vec2 offset=point-body.xy;
    return vec2(dot(offset,vec2(motion.y,-motion.x)),dot(offset,motion.xy));
  }
  float hullEdge(vec2 coords, vec2 size){
    return (length(coords/size)-1.0)*min(size.x,size.y);
  }
  float contactHeight(vec2 point){
    float height=0.0;
    for(int i=0;i<4;i++){
      vec4 motion=waterBodyMotion[i];
      if(motion.z<=0.0)continue;
      vec4 body=waterBodies[i];
      vec2 local=bodyCoords(point,body,motion);
      float side=hullEdge(local,body.zw)-.19;
      float collar=exp(-side*side*7.0);
      float bow=.52+.48*smoothstep(-body.w,body.w,local.y);
      height+=collar*motion.z*(.08+motion.w*.09)*bow;
    }
    return height;
  }
  float hullHeight(vec2 point){
    float height=0.0;
    for(int i=0;i<4;i++){
      vec4 hit=hullHits[i];
      float t=waterTime-hit.z;
      if(t<0.0||t>5.0||hit.w<=0.0)continue;
      float r=distance(point,hit.xy), envelope=1.0-smoothstep(3.0,5.0,t);
      float cavity=exp(-r*r*.36)*exp(-t*1.8);
      float rebound=exp(-r*r*.50)*sin(max(0.0,t-.55)*5.0)*smoothstep(.55,.95,t)*exp(-t*1.15);
      float wave=r-(.65+t*3.5);
      float rim=exp(-wave*wave/(.85+t*.29))*exp(-t*.73);
      height+=hit.w*envelope*(rim*.58-cavity*.89+rebound*.62);
    }
    return height;
  }
`;
const waterShaderLegacy=shader=>{
  Object.assign(shader.uniforms,waterFx);
  shader.vertexShader=shader.vertexShader
    .replace('#include <common>',`#include <common>
      varying vec3 waterWorld;
      ${waterDisplacementGLSL}
    `)
    .replace('#include <begin_vertex>',`#include <begin_vertex>
      waterWorld=(modelMatrix*vec4(position,1.0)).xyz;
      vec2 wp=waterWorld.xz;
      float waveHeight=surfaceSeaHeight(wp,waterTime)+contactHeight(wp)+hullHeight(wp);
      transformed.y+=waveHeight;
      waterWorld.y+=waveHeight;
    `);
  shader.fragmentShader=shader.fragmentShader
    .replace('#include <common>',`#include <common>
      varying vec3 waterWorld;
      uniform sampler2D waveA,waveB,foamMap,bedMap;
      uniform float waterRain;
      uniform vec3 waterSky;
      #ifdef FD_LINEAR
        #define FDC(x) fdLin(x)
      #else
        #define FDC(x) (x)
      #endif
      uniform vec4 waterWake[10];
      ${waterDisplacementGLSL}
      float rainRings(vec2 p,float spacing,float rate){
        vec2 tile=p/spacing,cell=floor(tile);
        float seed=fract(sin(dot(cell,vec2(127.1,311.7)))*43758.5453);
        float age=fract(waterTime*rate+seed);
        vec2 center=vec2(.5)+vec2(seed-.5,fract(seed*21.37)-.5)*.55;
        float radius=length(fract(tile)-center);
        float ring=(radius-age*.48);
        return sin(ring*119.0)*exp(-ring*ring*1936.0)*(1.0-age);
      }
      float bedDepth(vec2 uv){
        return texture2D(bedMap,uv).r*24.0-4.0;
      }`)
    .replace('#include <color_fragment>',`#include <color_fragment>
      vec2 wp=waterWorld.xz;
      vec2 buv=(wp-vec2(${X0.toFixed(1)},${Z0.toFixed(1)}))/vec2(${CS.toFixed(1)})+0.5;
      buv/=vec2(${W1.toFixed(1)},${(NZ+1).toFixed(1)});
      float depth=20.0, rock=0.0;
      if(all(greaterThanEqual(buv,vec2(0.0)))&&all(lessThanEqual(buv,vec2(1.0)))){
        depth=bedDepth(buv);
        const vec2 texel=1.0/vec2(${W1.toFixed(1)},${(NZ+1).toFixed(1)});
        vec2 incline=vec2(bedDepth(buv+vec2(texel.x,0.0))-bedDepth(buv-vec2(texel.x,0.0)),
                          bedDepth(buv+vec2(0.0,texel.y))-bedDepth(buv-vec2(0.0,texel.y)));
        rock=smoothstep(.25,.9,length(incline)/${(CS*2).toFixed(1)});
      }
      vec2 w1=texture2D(waveA,wp*.033+waterTime*vec2(.014,-.009)).rg*2.0-1.0;
      vec2 w2=texture2D(waveB,vec2(wp.y,-wp.x)*.087+waterTime*vec2(-.018,.013)).rg*2.0-1.0;
      vec2 ripples=(w1*.55+vec2(-w2.y,w2.x)*.37)*(.68+seaState*.86+waterRain*.24);
      float rainMarks=0.0;
      if(waterRain>.025){
        float closeRain=1.0-smoothstep(8.0,29.0,distance(cameraPosition,waterWorld));
        float rings=rainRings(wp,.51,1.7)+.59*rainRings(wp+vec2(.113,.281),.87,1.21);
        rainMarks=rings*closeRain*waterRain;
        ripples+=vec2(.72,-.53)*rainMarks*.50;
      }
      float nearSwell=1.0-smoothstep(80.0,290.0,distance(cameraPosition,waterWorld));
      float swellPhase=dot(wp,vec2(.43,.24))-waterTime*2.1+sin(dot(wp,vec2(-.035,.044)))*1.55;
      ripples+=(vec2(.43,.24)*cos(swellPhase)+vec2(-.57,.46)*cos(dot(wp,vec2(-.57,.46))-waterTime*2.8)*.35)*seaState*.25*nearSwell;
      float shallows=1.0-smoothstep(.25,9.0,depth);
      float foamNoise=texture2D(foamMap,wp*.19+ripples*.58+vec2(waterTime*.022)).r;
      float beat=sin(depth*mix(2.0,.85,rock)+waterTime*mix(1.1,2.7,seaState)+sin(dot(wp,vec2(.035,.053)))*1.2);
      float surfWidth=mix(1.2,3.4,seaState)+rock*mix(.75,3.6,seaState);
      float wash=(1.0-smoothstep(.15,surfWidth,max(0.0,depth)))*smoothstep(.70,.98,beat);
      float impact=rock*(1.0-smoothstep(.15,surfWidth*.55,depth))*(.25+seaState*.60);
      float foam=smoothstep(.35,.76,foamNoise)*(wash*(.26+seaState*.57)+impact);
      float crest=smoothstep(.89,.998,sin(swellPhase));
      float patches=smoothstep(.52,.78,texture2D(foamMap,wp*.046+vec2(waterTime*.009,-waterTime*.012)).r);
      float caps=crest*patches*mix(.20,.88,smoothstep(.14,.68,seaState))*(1.0-smoothstep(125.0,380.0,distance(cameraPosition,waterWorld)));
      foam=max(foam,caps*.87);
      for(int i=0;i<4;i++){
        vec4 motion=waterBodyMotion[i];
        if(motion.z<=0.0)continue;
        vec4 body=waterBodies[i];
        vec2 local=bodyCoords(wp,body,motion);
        float edge=hullEdge(local,body.zw);
        float collar=smoothstep(-.24,.05,edge)*(1.0-smoothstep(.22,.69+motion.w*.22,edge));
        float crestBand=edge*11.0-waterTime*(2.2+motion.w*4.4);
        float contact=collar*mix(.38,.86,motion.w)*mix(.35,1.0,smoothstep(.22,.66,foamNoise));
        float behind=max(0.0,-local.y-body.w);
        float wing=abs(abs(local.x)-(body.z+behind*.36));
        float track=exp(-wing*wing*5.0)*smoothstep(0.0,.36,behind)*(1.0-smoothstep(1.0,7.0,behind));
        float wake=track*motion.w*smoothstep(.18,.67,foamNoise)*.68;
        foam=max(foam,(contact+wake)*motion.z);
        vec2 normalDir=(wp-body.xy)/max(length(wp-body.xy),.05);
        ripples+=normalDir*sin(crestBand)*smoothstep(.04,.45,edge)*(1.0-smoothstep(.7,2.6,edge))*motion.z*(.13+motion.w*.3);
      }
      for(int i=0;i<10;i++){
        vec4 wake=waterWake[i];
        float age=waterTime-wake.z;
        if(age<0.0||age>2.4||wake.w<=0.0)continue;
        vec2 delta=wp-wake.xy;
        float distanceToWake=length(delta);
        float ring=distanceToWake-(.22+age*1.43);
        float strength=wake.w*(1.0-age/2.4);
        float envelope=exp(-ring*ring*3.4);
        ripples+=delta/max(distanceToWake,.08)*sin(ring*14.0)*envelope*strength*.52;
        foam+=smoothstep(.24,.60,foamNoise)*(1.0-smoothstep(.03,.36,abs(ring)))*strength*.72;
      }
      foam=clamp(foam*smoothstep(-.55,.02,depth),0.0,1.0);
      vec2 coastal=coastalHeightAt(wp,waterTime);
      if(coastal.y>.01)foam=max(foam,smoothstep(.22,.70,coastal.y)*(.45+.55*foamNoise));
      vec3 surfaceNormal=normalize(cross(dFdx(waterWorld),dFdy(waterWorld)));
      ripples-=surfaceNormal.xz*sign(surfaceNormal.y)*.82;
      diffuseColor.rgb=mix(diffuseColor.rgb*.52,vec3(.056,.185,.166)*(1.0-waterRain*.48),shallows*.92);
      diffuseColor.rgb*=1.0+clamp(dot(ripples,vec2(.40,.32)),-.16,.16)+rainMarks*.095;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.91,.91),foam*.7);
      diffuseColor.a=min(.98,mix(.96,.73,shallows)+foam*.25);
      ${LEGACY_CITY ? `if(waterWorld.x>${PINH.x0.toFixed(1)}&&waterWorld.x<${PINH.x1.toFixed(1)}&&waterWorld.z>${PINH.z0.toFixed(1)}&&waterWorld.z<${PINH.z1.toFixed(1)})discard;` : ''}`)
    .replace('#include <normal_fragment_maps>',`
      normal=normalize(normal+(viewMatrix*vec4(ripples.x,0.0,ripples.y,0.0)).xyz);
    `)
    .replace('#include <output_fragment>',`
      float fresnel=pow(1.0-clamp(dot(normal,normalize(vViewPosition)),0.0,1.0),4.0);
      outgoingLight=mix(outgoingLight,FDC(waterSky*vec3(.67,.81,.87)),fresnel*(.57-waterRain*.19)*(1.0-foam*.79));
      outgoingLight=mix(outgoingLight,FDC(vec3(.84,.89,.91)*(.54+.46*clamp(length(waterSky),0.0,1.0))),clamp(foam*1.04,0.0,.96));
      diffuseColor.a=mix(diffuseColor.a,1.0,fresnel*.76);
      #include <output_fragment>`);
};
/* ---------- G5: shader do oceano (Gerstner) ----------
   Vértice: x₀ (lattice do clipmap, preso à câmera em passos de 2·célula) + deslocamento Gerstner (horizontal+vertical), espuma por Jacobiano com memória.
   Fragmento: normal FÍSICA analítica (Ocean.glsl: mesma matemática da CPU) + micro-normal VISUAL separada (textura, some com a distância), Fresnel de Schlick (F0=.02),
   absorção de Beer–Lambert por comprimento óptico com a profundidade do heightfield, reflexo do céu lido da LUT do domo (G2), espuma só onde há compressão. */
const oceanGLSL=OCEAN2_ON?Ocean.glsl():'';
const oceanShader=shader=>{
  Object.assign(shader.uniforms,waterFx);
  const su=typeof skyDome!=='undefined'&&skyDome?skyDome.material.uniforms:null;
  if(su)for(const k of ['uSky','uSun','uExp','uCinza','uCover','uRaio','uShift'])shader.uniforms[k]=su[k];
  const skyDef=su?'#define OCEAN_SKY\n':'';
  const CSf=CS.toFixed(2);
  shader.vertexShader=shader.vertexShader
    .replace('#include <common>',`#include <common>
      attribute float aCell;
      varying vec3 waterWorld;
      varying vec2 oceanX0;
      varying float oceanFoamV;
      varying float oceanCellV;
      ${waterDisplacementGLSL}
      ${oceanGLSL}
      ${SHORE_ON?shoreGLSL:''}
    `)
    .replace('#include <begin_vertex>',`
      float oceanCs=aCell;
      vec2 oceanSnap=floor(cameraPosition.xz/(2.0*oceanCs))*(2.0*oceanCs);
      vec2 oceanLat=position.xz+oceanSnap;
      vec2 oceanP0=oceanLat;
      float oceanDist=distance(oceanP0,cameraPosition.xz);
      vec3 oceanD=oceanEval(oceanP0,oceanDist,6.0,14.0,0.0).d;
      // geomorph por VALOR (sem mover o vértice no plano, então sem triângulos invertidos): perto da borda externa do nível, o deslocamento dos vértices ímpares
      // tende à média dos vizinhos pares (== a malha do nível mais grosso, diagonal c–b): sem frestas entre níveis
      float oceanMorph=smoothstep(.72,.98,max(abs(position.x),abs(position.z))/(32.0*oceanCs));
      vec2 oceanOdd=step(.5,fract(position.xz/(2.0*oceanCs))*2.0);
      if(oceanMorph>0.0&&(oceanOdd.x+oceanOdd.y)>.5){
        vec2 ma=oceanP0+oceanCs*(oceanOdd.x*vec2(-1.0,oceanOdd.y)+(1.0-oceanOdd.x)*vec2(0.0,-1.0));
        vec2 mb=oceanP0+oceanCs*(oceanOdd.x*vec2(1.0,-oceanOdd.y)+(1.0-oceanOdd.x)*vec2(0.0,1.0));
        vec3 da=oceanEval(ma,distance(ma,cameraPosition.xz),6.0,14.0,0.0).d,db=oceanEval(mb,distance(mb,cameraPosition.xz),6.0,14.0,0.0).d;
        oceanD=mix(oceanD,.5*(da+db),oceanMorph);
      }
      float shoreW=0.0,shoreY=0.0;
      ${SHORE_ON?`
      if(shoreInfo.x>.5){
        shoreW=shoreWeight(oceanP0);
        if(shoreW>0.0){
          float se;float sv=smoothstep(0.0,.3,shoreEtaOnly(oceanP0,se));
          // sem água na célula (SWE seca): a superfície desce para baixo do chão (o ocean do G5 nunca aparece sobre terra seca)
          shoreY=mix(shoreBedAt(oceanP0)-.2,se,sv)-shoreInfo.w;
        }
      }`:''}
      vec2 oceanWp=oceanP0+oceanD.xz*(1.0-shoreW);
      float oceanExtra=contactHeight(oceanWp)+hullHeight(oceanWp)+coastalHeightAt(oceanWp,waterTime).x;
      vec3 transformed=vec3(oceanWp.x,mix(oceanD.y,shoreY,shoreW)+oceanExtra,oceanWp.y);
      waterWorld=(modelMatrix*vec4(transformed,1.0)).xyz;
      oceanX0=oceanLat;oceanCellV=oceanCs;
      oceanFoamV=oceanFoam(oceanP0,oceanDist);
    `);
  shader.fragmentShader=skyDef+shader.fragmentShader
    .replace('#include <common>',`#include <common>
      varying vec3 waterWorld;
      varying vec2 oceanX0;
      varying float oceanFoamV;
      varying float oceanCellV;
      uniform sampler2D waveA,waveB,foamMap;
      uniform float waterRain,oceanMicro,oceanBelow;
      uniform vec3 waterSky,oceanUnder;
      uniform vec2 oceanDrift;
      #ifdef FD_LINEAR
        #define FDC(x) fdLin(x)
      #else
        #define FDC(x) (x)
      #endif
      uniform vec4 waterWake[10];
      ${waterDisplacementGLSL}
      ${oceanGLSL}
      ${SHORE_ON?shoreGLSL:''}
      #ifdef OCEAN_SKY
        uniform sampler2D uSky;
        uniform vec3 uSun,uCinza,uShift;
        uniform float uExp,uCover,uRaio;
        vec3 oAces(vec3 x){x=max(x,vec3(0.));return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);}
        vec3 oSrgb(vec3 x){return mix(x*12.92,1.055*pow(x,vec3(1./2.4))-.055,step(.0031308,x));}
        // cor DE EXIBIÇÃO do céu na direção d (mesma conversão do domo, sem o excesso HDR)
        vec3 oceanSkyColor(vec3 d){
          float e=asin(clamp(d.y,0.,1.));
          vec2 hv=d.xz,hs=normalize(uSun.xz);
          float lh=length(hv),cphi=lh>1e-4?clamp(dot(hv/lh,hs),-1.,1.):1.;
          vec2 uv=vec2(sqrt(acos(cphi)/3.14159265),sqrt(e/1.5707963));
          vec3 c=oSrgb(oAces(texture2D(uSky,uv).rgb*uExp))+uShift;
          return mix(c,uCinza,uCover)+uRaio;
        }
      #else
        vec3 oceanSkyColor(vec3 d){return waterSky*vec3(.67,.81,.87);}
      #endif
      float oceanHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float oceanNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
        return mix(mix(oceanHash(i),oceanHash(i+vec2(1,0)),f.x),mix(oceanHash(i+vec2(0,1)),oceanHash(i+vec2(1,1)),f.x),f.y);}
      float rainRings(vec2 p,float spacing,float rate){
        vec2 tile=p/spacing,cell=floor(tile);
        float seed=fract(sin(dot(cell,vec2(127.1,311.7)))*43758.5453);
        float age=fract(waterTime*rate+seed);
        vec2 center=vec2(.5)+vec2(seed-.5,fract(seed*21.37)-.5)*.55;
        float radius=length(fract(tile)-center);
        float ring=(radius-age*.48);
        return sin(ring*119.0)*exp(-ring*ring*1936.0)*(1.0-age);
      }`)
    .replace('#include <color_fragment>',`#include <color_fragment>
      // câmera acima da água: faces de trás (lado de sotavento das ondas, vistas de raspão) são descartadas como num cull normal; só submerso elas viram o "teto" da água
      if(!gl_FrontFacing&&oceanBelow<.5)discard;
      // sobreposição entre níveis do clipmap: o nível mais fino já cobre este pedaço
      if(oceanCellV>.6){
        float fc=oceanCellV*.5;
        vec2 fcen=floor(cameraPosition.xz/(2.0*fc))*(2.0*fc);
        if(all(lessThan(abs(oceanX0-fcen),vec2(32.0*fc-.002))))discard;
      }
      vec2 wp=waterWorld.xz;
      vec2 ox0=oceanX0;
      float camDist=distance(cameraPosition,waterWorld);
      vec3 viewW=normalize(cameraPosition-waterWorld);
      float depth=oceanDepthAt(ox0);
      float shoreW=0.0,shoreSv=0.0,shoreDepth=1.0;vec4 shoreF=vec4(0.0);
      ${SHORE_ON?`
      if(shoreInfo.x>.5){
        shoreW=shoreWeight(ox0);
        if(shoreW>0.0){
          float se;float sw=shoreField(ox0,se,shoreF);
          shoreSv=shoreW*smoothstep(0.0,.3,sw);
          shoreDepth=waterWorld.y-shoreBedAt(ox0);
          // dentro do tile: sem lâmina onde a superfície não passa do chão (a malha do G5 cobria terra baixa; a SWE decide onde há água)
          if(shoreW>.35&&shoreDepth<.004)discard;
          depth=mix(depth,max(shoreDepth,0.0),shoreW);
        }
      }`:''}
      float rock=0.0;
      {
        vec2 incline=vec2(oceanDepthAt(ox0+vec2(${CSf},0.0))-oceanDepthAt(ox0-vec2(${CSf},0.0)),oceanDepthAt(ox0+vec2(0.0,${CSf}))-oceanDepthAt(ox0-vec2(0.0,${CSf})));
        rock=smoothstep(.25,.9,length(incline)/${(CS*2).toFixed(1)});
      }
      // normal FÍSICA (Gerstner analítico, mesmos parâmetros da CPU); o LOD de normal some os comprimentos curtos longe (anti-aliasing)
      OceanS oceanF=oceanEval(ox0,camDist,35.0,90.0,0.0);
      vec3 physN=oceanNormal(oceanF);
      ${SHORE_ON?`if(shoreSv>0.0)physN=normalize(mix(physN,normalize(vec3(-shoreF.z+physN.x*.25,1.0,-shoreF.w+physN.z*.25)),shoreSv));`:''}
      // micro-normal VISUAL (separada da física): textura que anda com o vento e SOME com a distância; além disso, ruído de baixa frequência (sem repetição)
      vec2 w1=texture2D(waveA,wp*.033+waterTime*oceanDrift*.033).rg*2.0-1.0;
      vec2 w2=texture2D(waveB,vec2(wp.y,-wp.x)*.087+waterTime*vec2(-oceanDrift.y,oceanDrift.x)*.044).rg*2.0-1.0;
      float microFade=1.0-smoothstep(60.0,320.0,camDist);
      vec2 ripples=(w1*.55+vec2(-w2.y,w2.x)*.37)*(oceanMicro+waterRain*.24)*microFade;
      ripples+=(vec2(oceanNoise(wp*.013+3.1),oceanNoise(wp*.013-7.7))-.5)*.16*smoothstep(80.0,420.0,camDist)*(.4+oceanMicro);
      float rainMarks=0.0;
      if(waterRain>.025){
        float closeRain=1.0-smoothstep(8.0,29.0,camDist);
        float rings=rainRings(wp,.51,1.7)+.59*rainRings(wp+vec2(.113,.281),.87,1.21);
        rainMarks=rings*closeRain*waterRain;
        ripples+=vec2(.72,-.53)*rainMarks*.50;
      }
      float shallows=1.0-smoothstep(.25,9.0,depth);
      float foamNoise=texture2D(foamMap,wp*.19+ripples*.58+vec2(waterTime*.022)).r;
      float foamBig=texture2D(foamMap,wp*.047+vec2(-waterTime*.011,waterTime*.015)).r;
      // espuma da arrebentação (inalterada, G6 a substitui): faixa que depende só da profundidade
      float beat=sin(depth*mix(2.0,.85,rock)+waterTime*mix(1.1,2.7,seaState)+sin(dot(wp,vec2(.035,.053)))*1.2);
      float surfWidth=mix(1.2,3.4,seaState)+rock*mix(.75,3.6,seaState);
      float wash=(1.0-smoothstep(.15,surfWidth,max(0.0,depth)))*smoothstep(.70,.98,beat);
      float impact=rock*(1.0-smoothstep(.15,surfWidth*.55,depth))*(.25+seaState*.60);
      float foam=smoothstep(.35,.76,foamNoise)*(wash*(.26+seaState*.57)+impact)*(1.0-shoreW);
      // espuma por compressão (Jacobiano com memória, só em cristas): textura rendada perto, manchas lisas longe (sem tile visível)
      float lacy=mix(smoothstep(.30,.72,mix(foamNoise,foamBig,.45)),.62,smoothstep(120.0,520.0,camDist));
      foam=max(foam,oceanFoamV*lacy*(1.0-smoothstep(900.0,2200.0,camDist))*(1.0-shoreW*(1.0-smoothstep(1.2,3.0,depth))));
      for(int i=0;i<4;i++){
        vec4 motion=waterBodyMotion[i];
        if(motion.z<=0.0)continue;
        vec4 body=waterBodies[i];
        vec2 local=bodyCoords(wp,body,motion);
        float edge=hullEdge(local,body.zw);
        float collar=smoothstep(-.24,.05,edge)*(1.0-smoothstep(.22,.69+motion.w*.22,edge));
        float crestBand=edge*11.0-waterTime*(2.2+motion.w*4.4);
        float contact=collar*mix(.38,.86,motion.w)*mix(.35,1.0,smoothstep(.22,.66,foamNoise));
        float behind=max(0.0,-local.y-body.w);
        float wing=abs(abs(local.x)-(body.z+behind*.36));
        float track=exp(-wing*wing*5.0)*smoothstep(0.0,.36,behind)*(1.0-smoothstep(1.0,7.0,behind));
        float wake=track*motion.w*smoothstep(.18,.67,foamNoise)*.68;
        foam=max(foam,(contact+wake)*motion.z);
        vec2 normalDir=(wp-body.xy)/max(length(wp-body.xy),.05);
        ripples+=normalDir*sin(crestBand)*smoothstep(.04,.45,edge)*(1.0-smoothstep(.7,2.6,edge))*motion.z*(.13+motion.w*.3);
      }
      for(int i=0;i<10;i++){
        vec4 wake=waterWake[i];
        float age=waterTime-wake.z;
        if(age<0.0||age>2.4||wake.w<=0.0)continue;
        vec2 delta=wp-wake.xy;
        float distanceToWake=length(delta);
        float ring=distanceToWake-(.22+age*1.43);
        float strength=wake.w*(1.0-age/2.4);
        float envelope=exp(-ring*ring*3.4);
        ripples+=delta/max(distanceToWake,.08)*sin(ring*14.0)*envelope*strength*.52;
        foam+=smoothstep(.24,.60,foamNoise)*(1.0-smoothstep(.03,.36,abs(ring)))*strength*.72;
      }
      foam=clamp(foam*smoothstep(-.55,.02,depth),0.0,1.0);
      float shoreFoamA=0.0;
      ${SHORE_ON?`
      if(shoreSv>0.0){
        // espuma advectada da SWE (quebra + frente) com a textura rendada; aresta fina da lâmina onde ela encontra a areia
        float lacyS=mix(.35,1.0,smoothstep(.30,.70,foamNoise));
        float fsw=smoothstep(.12,.55,shoreF.x*(.45+.9*foamNoise))*lacyS*smoothstep(.004,.04,shoreDepth);
        float rim=(1.0-smoothstep(.008,.085,shoreDepth))*(.30+.45*smoothstep(.25,.65,foamNoise));
        float sf=clamp(max(fsw,rim),0.0,1.0)*shoreSv;
        foam=max(foam,sf);shoreFoamA=sf;
      }`:''}
      vec2 coastal=coastalHeightAt(wp,waterTime);
      if(coastal.y>.01)foam=max(foam,smoothstep(.22,.70,coastal.y)*(.45+.55*foamNoise));
      // normal final = física + micro visual; a física sozinha vai para a malha/CPU
      vec3 visN=normalize(physN+vec3(ripples.x,0.0,ripples.y)*1.0);
      float nv=clamp(dot(visN,viewW),0.0,1.0);
      // Beer–Lambert: T_rgb = exp(-K_rgb · L), L = profundidade / cos do ângulo de visada (comprimento óptico); lago/pântano (ganho baixo) são mais turvos
      float turb=1.0-smoothstep(.04,.45,oceanGainAt(ox0));
      vec3 absorb=vec3(.50,.10,.065)*mix(1.0,2.6,turb);
      float path=max(depth,0.0)/max(.22,dot(physN,viewW));
      vec3 Trgb=exp(-absorb*path);
      float scatterT=exp(-.28*path);
      float Tm=dot(Trgb,vec3(.25,.5,.25))*scatterT;
      vec3 deepCol=diffuseColor.rgb*.52;
      vec3 shallowCol=vec3(.056,.185,.166)*(1.0-waterRain*.48);
      float alphaW=clamp(1.0-Tm,0.0,.985);
      ${SHORE_ON?'alphaW*=mix(1.0,smoothstep(.002,.04,shoreDepth),shoreSv);':''}
      vec3 scat=deepCol*(1.0-Trgb)*scatterT+mix(deepCol,shallowCol,.8)*(1.0-scatterT)*(.35+.65*dot(Trgb,vec3(.3,.4,.3)));
      float lowFreq=oceanNoise(wp*.0031+vec2(waterTime*.004,0.0))*.6+oceanNoise(wp*.0097-vec2(0.0,waterTime*.006))*.4;
      scat*=1.0+(lowFreq-.5)*.10*smoothstep(150.0,700.0,camDist);
      diffuseColor.rgb=scat/max(alphaW,.12);
      diffuseColor.rgb*=1.0+clamp(dot(ripples,vec2(.40,.32)),-.12,.12)+rainMarks*.095;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.91,.91),foam*.7);
      diffuseColor.a=min(.99,alphaW+foam*.30+shoreFoamA*.55);
      ${LEGACY_CITY ? `if(waterWorld.x>${PINH.x0.toFixed(1)}&&waterWorld.x<${PINH.x1.toFixed(1)}&&waterWorld.z>${PINH.z0.toFixed(1)}&&waterWorld.z<${PINH.z1.toFixed(1)})discard;` : ''}`)
    .replace('#include <normal_fragment_maps>',`
      normal=normalize((viewMatrix*vec4(visN,0.0)).xyz);
    `)
    .replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );',`
      float oceanF0=.02+.98*pow(1.0-nv,5.0);
      vec3 reflDir=reflect(-viewW,visN);reflDir.y=max(reflDir.y,.02);
      vec3 skyRefl=FDC(oceanSkyColor(reflDir)*vec3(.96,.99,1.0));
      outgoingLight=mix(outgoingLight,skyRefl,oceanF0*(1.0-foam*.85)*(1.0-waterRain*.2));
      outgoingLight=mix(outgoingLight,FDC(vec3(.84,.89,.91)*(.54+.46*clamp(length(waterSky),0.0,1.0))),clamp(foam*1.04,0.0,.96));
      diffuseColor.a=mix(diffuseColor.a,1.0,oceanF0*.9*mix(1.0,smoothstep(.01,.15,shoreDepth),shoreSv));   // lâmina fina: o Fresnel não pinta a cor do corpo d'água sobre a areia
      if(!gl_FrontFacing){outgoingLight=FDC(oceanUnder);diffuseColor.a=.9;}
      outgoingLight=clamp(outgoingLight,vec3(0.0),vec3(14.0));   // brilho do sol no mar estourava o half float (Inf -> pixels pretos no bloom/FXAA)
      gl_FragColor = vec4( outgoingLight, diffuseColor.a );`);
};
waterMat.onBeforeCompile=OCEAN2_ON?oceanShader:waterShaderLegacy;
if(OCEAN2_ON)waterMat.side=THREE.DoubleSide;
waterMat.customProgramCacheKey=()=>(OCEAN2_ON?'ocean2-':'')+(LEGACY_CITY?'proper-water-shore-legacy':'proper-water-shore');
const waterGeo=new THREE.PlaneGeometry(2,2,192,192).rotateX(-Math.PI/2);
const waterVertices=waterGeo.attributes.position;
for(let i=0;i<waterVertices.count;i++){
  const x=waterVertices.getX(i),z=waterVertices.getZ(i);
  waterVertices.setXYZ(i,3000*x*Math.abs(x)**1.5,0,3000*z*Math.abs(z)**1.5);
}
/* clipmap do oceano: 9 níveis (célula 0,5 m · 2^n) de 64×64 células; os níveis ≥1 têm um buraco de 15 células de meia-largura (o nível mais fino cobre 16).
   A malha fica na origem; o shader prende cada nível à câmera em passos de 2 células (sem "nadar"). 'position' = coordenada local em metros, 'aCell' = tamanho da célula. */
const OCEAN_CLIP={niveis:9,celula0:.5,m:64,buraco:15};
function oceanClipmapGeometry(){
  const {niveis,celula0,m,buraco}=OCEAN_CLIP,h=m/2,pos=[],cel=[],idx=[];
  for(let l=0;l<niveis;l++){
    const s=celula0*Math.pow(2,l),mapa=new Map();
    const vert=(i,j)=>{const k=j*(m+1)+i;let v=mapa.get(k);if(v===undefined){v=pos.length/3;mapa.set(k,v);pos.push((i-h)*s,0,(j-h)*s);cel.push(s);}return v;};
    for(let j=0;j<m;j++)for(let i=0;i<m;i++){
      if(l>0&&i>=h-buraco&&i<h+buraco&&j>=h-buraco&&j<h+buraco)continue;
      const a=vert(i,j),b=vert(i+1,j),c=vert(i,j+1),d=vert(i+1,j+1);
      idx.push(a,c,b,b,c,d);   // CCW visto de cima (+y); diagonal c–b (usada também por waterError)
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('aCell',new THREE.Float32BufferAttribute(cel,1));
  const n=pos.length/3,nrm=new Float32Array(n*3);for(let i=0;i<n;i++)nrm[i*3+1]=1;
  g.setAttribute('normal',new THREE.BufferAttribute(nrm,3));
  g.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(n*2),2));
  g.setIndex(n<65535?new THREE.Uint16BufferAttribute(idx,1):new THREE.Uint32BufferAttribute(idx,1));
  return g;
}
const water=new THREE.Mesh(OCEAN2_ON?oceanClipmapGeometry():waterGeo,waterMat);
if(OCEAN2_ON)water.frustumCulled=false;
water.position.y=WL;if(SceneRuntime.city)scene.add(water);
const sprayGeometry=new THREE.BufferGeometry(),sprayBuffer=new Float32Array(72*3);
const sprayPosition=new THREE.BufferAttribute(sprayBuffer,3).setUsage(THREE.DynamicDrawUsage);
sprayGeometry.setAttribute('position',sprayPosition);
sprayGeometry.setDrawRange(0,0);
const sprayCanvas=mkCanvas(32,32),sprayContext=sprayCanvas.getContext('2d');
const sprayGradient=sprayContext.createRadialGradient(16,16,0,16,16,16);
sprayGradient.addColorStop(0,'rgba(255,255,255,1)');
sprayGradient.addColorStop(1,'rgba(255,255,255,0)');
sprayContext.fillStyle=sprayGradient;sprayContext.fillRect(0,0,32,32);
const seaSpray=new THREE.Points(sprayGeometry,new THREE.PointsMaterial({
  map:toTex(sprayCanvas),color:0xc7dce0,size:.18,transparent:true,opacity:.55,depthWrite:false
}));
seaSpray.frustumCulled=false;
if(SceneRuntime.city)scene.add(seaSpray);
const spray=[];
function emitSpray(x,z,amount,power,driftX=0,driftZ=0,y0=WL){
  for(let i=0;i<amount&&spray.length<72;i++){
    const angle=Math.random()*Math.PI*2,speed=(.3+Math.random()*1.45)*power;
    spray.push({x:x+R2(-.23,.23),y:y0+.09,floor:y0,z:z+R2(-.23,.23),vx:Math.cos(angle)*speed+driftX,vz:Math.sin(angle)*speed+driftZ,
      vy:R2(.55,2.4)*power,life:R2(.27,.7)});
  }
}
let seaLastTime=0,coastNext=0;
function updateSeaSpray(time,sea){
  const dt=clamp(time-seaLastTime,0,.05);
  seaLastTime=time;
  if(sea>.23&&time>=coastNext){
    coastNext=time+.10;
    for(let i=0;i<12;i++){
      const x=camera.position.x+R2(-48,48),z=camera.position.z+R2(-48,48),h=Hq(x,z);
      if(h>WL+.12||h<WL-1.7||slopeAt(x,z)<.42)continue;
      const crest=OCEAN2_ON?Ocean.foamAt(x,z,time)*1.25:Math.sin((WL-h)*.85+time*(1.1+sea*1.6)+Math.sin(x*.035+z*.053)*1.2);
      if(crest>.82)emitSpray(x,z,3+Math.floor(sea*7),.48+sea*.92);
    }
  }
  let count=0;
  for(let i=spray.length-1;i>=0;i--){
    const p=spray[i];
    p.life-=dt;p.x+=p.vx*dt;p.z+=p.vz*dt;p.y+=p.vy*dt;p.vy-=6.4*dt;
    if(p.life<=0||p.y<p.floor){spray[i]=spray[spray.length-1];spray.pop();continue;}
    sprayPosition.setXYZ(count++,p.x,p.y,p.z);
  }
  sprayGeometry.setDrawRange(0,count);
  sprayPosition.needsUpdate=count>0;
}
let wakeIndex=0,wakeLastTime=-1,wakeLastX=0,wakeLastZ=0,wasInWater=false;
const rodasMolhadas=new WeakMap();
const cascosMolhados=new WeakMap();
let impactoIndice=0;
function testarOndaCosteira(x,z){
  if(!SceneRuntime.city)return false;
  let melhor=null;
  for(let dz=-200;dz<=200;dz+=8)for(let dx=-200;dx<=200;dx+=8){
    const px=x+dx,pz=z+dz,h=Hq(px,pz);
    if(h<WL-1.25||h>WL+1.35)continue;
    const gx=Hq(px+16,pz)-Hq(px-16,pz),gz=Hq(px,pz+16)-Hq(px,pz-16),g=Math.hypot(gx,gz);
    if(g<.5)continue;
    const nx=gx/g,nz=gz/g;
    if(Hq(px-nx*62,pz-nz*62)>WL-1.1||Hq(px+nx*24,pz+nz*24)<WL+.1)continue;
    const custo=Math.hypot(dx,dz)+Math.abs(h-WL)*8+g*2;
    if(!melhor||custo<melhor.custo)melhor={px,pz,nx,nz,custo};
  }
  if(!melhor)return false;
  waterFx.coastWave.value.set(melhor.px,melhor.pz,0,7.4);
  waterFx.coastDirection.value.set(melhor.nx,melhor.nz);
  waterFx.coastStart.value=waterFx.waterTime.value;
  return true;
}
function encerrarOndaCosteira(){
  waterFx.coastWave.value.w=0;
}
function emitirOnda(x,z,time,strength){
  const ondas=waterFx.waterWake.value;
  ondas[wakeIndex].set(x,z,time,strength);
  wakeIndex=(wakeIndex+1)%ondas.length;
}
function atualizarContatoAgua(actor,veiculos,atorNaAgua){
  const contatos=[];
  if(atorNaAgua)contatos.push({
    x:actor.x,z:actor.z,h:actor.h||0,w:.32,l:.38,forca:.63,
    velocidade:Math.hypot(actor.vx||0,actor.vz||0),distancia:0
  });
  for(const carro of veiculos){
    const distancia=Math.hypot(carro.x-camera.position.x,carro.z-camera.position.z);
    if(distancia>105&&carro!==actor?.car)continue;
    const p=carro.physics;
    const base=Number.isFinite(p?.y)?p.y-(p.cfg?.cg ?? .55):carro.mesh?.position.y ?? carro.y;
    const fundo=Hq(carro.x,carro.z);
    const WLq=waterLevelAt(carro.x,carro.z);   // G5: nível REAL da onda sob o carro (WL fixo com ?noocean2=1)
    const rodaNaAgua=p?.wheels?.some(w=>w.contact&&!w.lost&&w.g?.height<WLq-.025);
    if((fundo>=WLq-.025&&!rodaNaAgua)||!Number.isFinite(base)||base>WLq+.28)continue;
    const altura=carro.dims?.height ?? 1.45;
    const imersao=clamp((WLq-base+.28)/.43,.25,1);
    const profundidade=1-smooth(altura*.88,altura+1.8,WLq-base);
    const velocidade=p?Math.hypot(p.vx||0,p.vz||0):Math.abs(carro.speed||0);
    contatos.push({x:carro.x,z:carro.z,h:carro.h||0,w:(carro.dims?.width??(carro.cr||1)*1.7)*.53,
      l:(carro.dims?.length??carro.len??4.3)*.53,forca:imersao*profundidade,
      velocidade,distancia:carro===actor?.car?0:distancia});
  }
  contatos.sort((a,b)=>a.distancia-b.distancia);
  for(let i=0;i<waterFx.waterBodies.value.length;i++){
    const contato=contatos[i],movimento=waterFx.waterBodyMotion.value[i];
    if(!contato){movimento.z=0;continue;}
    waterFx.waterBodies.value[i].set(contato.x,contato.z,contato.w,contato.l);
    movimento.set(Math.sin(contato.h),Math.cos(contato.h),contato.forca,clamp(contato.velocidade/8,0,1));
  }
}
function atualizarAguaVeiculos(time,veiculos){
  for(const carro of veiculos){
    const p=carro.physics;
    if(!p||!p.wheels||carro.sleep||Math.hypot(carro.x-camera.position.x,carro.z-camera.position.z)>42)continue;
    const velocidade=Math.hypot(p.vx,p.vz);
    if(!Number.isFinite(velocidade))continue;
    const fundo=Hq(carro.x,carro.z);
    const base=p.y-(p.cfg?.cg??.55);
    const estado=cascosMolhados.get(carro);
    const WLq=waterLevelAt(carro.x,carro.z);
    const submerso=fundo<WLq-.10&&base<WLq+.075;
    if(submerso&&!estado?.submerso){
      const massa=clamp((p.cfg?.mass??1300)/1500,.42,2.8);
      const queda=Math.max(0,-(p.vy||0),-(estado?.vy||0));
      const impacto=clamp(Math.sqrt(massa)*(.29+queda*.14+velocidade*.04),.22,2.8);
      const piscina=clamp((WLq-fundo)/.75,.20,1);
      const registro=waterFx.hullHits.value;
      registro[impactoIndice].set(carro.x,carro.z,time,impacto*piscina);
      impactoIndice=(impactoIndice+1)%registro.length;
      emitSpray(carro.x,carro.z,Math.ceil(8+10*impacto*piscina),impacto*.76);
    }
    if(estado){estado.submerso=submerso;estado.vy=p.vy;}
    else cascosMolhados.set(carro,{submerso,vy:p.vy});
    for(const roda of p.wheels){
      const profundidade=waterLevelAt(roda.mx,roda.mz)-(roda.g?.height ?? WL);
      const molhada=roda.contact&&!roda.lost&&Number.isFinite(roda.mx+roda.mz)&&profundidade>.025&&profundidade<Math.max(.85,roda.r*2.4);
      if(!molhada){rodasMolhadas.delete(roda);continue;}
      const anterior=rodasMolhadas.get(roda);
      if(anterior!==undefined&&(velocidade<.45||time<anterior))continue;
      const forca=clamp(.21+velocidade*.09+profundidade*.45,.25,1.22);
      rodasMolhadas.set(roda,time+lerp(.49,.20,clamp(velocidade/12,0,1)));
      emitirOnda(roda.mx,roda.mz,time,forca);
      const lado=Math.sign(roda.x)||1;
      const dx=-p.vx*.16+Math.cos(carro.h)*lado*forca*.68;
      const dz=-p.vz*.16-Math.sin(carro.h)*lado*forca*.68;
      emitSpray(roda.mx,roda.mz,Math.ceil(forca*5),forca,dx,dz);
    }
  }
}
/* ============ G5: consulta física da água (CPU = shader) ============ */
/* WaterSample no ponto (x,z): o do oceano (Gerstner) ou, com ?noocean2=1, uma água plana em WL (mesmo contrato) */
function waterSampleAt(x,z){
  if(OCEAN2_ON)return Ocean.sample(x,z,Env.t);
  const wet=Hq(x,z)<WL;
  return {valid:wet,bodyId:wet?1:0,heightM:WL,depthM:wet?Math.max(0,WL-Hq(x,z)):0,normal:[0,1,0],flowMps:[0,0],waveVelocityMps:[0,0,0],densityKgM3:1025,timestamp:Env.t,quality:1};
}
/* altura ABSOLUTA da superfície em (x,z) (m): onda real do Gerstner em água; WL em terra ou com ?noocean2=1 */
function waterLevelAt(x,z){
  if(!OCEAN2_ON)return WL;
  if(Hq(x,z)>WL+SHORE_REACH)return WL;
  const o=Ocean.sample(x,z,Env.t).heightM;
  return SHORE_ON?shoreLevel(x,z,o):o;
}
/* G6: dentro do tile costeiro o nível é o da SWE (peso = rampa de borda). Lâmina fina (h <= 12 cm) conta como "sem água" para gameplay (vadear, aderência: o molhado entra por Rain);
   o chão sai por baixo (fundo − 20 cm) para que Hq < nível e height < nível+.08 sejam falsos em terra seca */
const shoreTmp={};
const SHORE_GRIP_M=SHORE_ON?Shore.config.floodCeilingM+.1:1;   // até onde (m acima de WL) a água da costa vira "lama" no solo do carro (G5: 1 m)
/* molhado persistente da areia (0..1) para aderência/rolamento: o estado do Rain lido via Shore.sample; 0 fora do tile ou sem SHORE_ON */
function shoreWetnessAt(x,z){
  if(!SHORE_ON||!Shore.active)return 0;
  const sm=Shore.sample(x,z,shoreTmp);
  return sm.valid?sm.wetness01*sm.weight:0;
}
function shoreLevel(x,z,base){
  if(!Shore.active)return base;
  const sm=Shore.sample(x,z,shoreTmp);
  if(!sm.valid||!(sm.weight>0))return base;
  const v=sm.h>.12?sm.eta:Math.min(base,sm.bed-.2);
  return base+(v-base)*sm.weight;
}
/* Arrasto e empuxo de casco do carro (Ocean.buoyancy): 4 amostras de casco, volume efetivo = 0,38·m/ρ (o carro alaga: NUNCA flutua, só alivia o peso até 38%),
   F_d = −½ρC_dA|v_rel|v_rel com v_rel = v_carro − v_água(ondas+corrente). Só atua com água sob o carro; a gravidade e a rotação ficam com o solver (sem torque direto). */
const waterHull={out:{},pts:[0,1,2,3].map(()=>({x:0,y:0,z:0,vx:0,vy:0,vz:0,volume:0,height:.6,area:0,cd:1.05})),body:{cg:[0,0,0],points:null}};
waterHull.body.points=waterHull.pts;
function waterVehicleForces(c,p,dt){
  if(!OCEAN2_ON||!p||!p.cfg||!(dt>0)||Hq(c.x,c.z)>WL+1.0)return;
  const k=p.cfg,m=k.mass,base=p.y-(k.cg??.55),dims=c.dims||{},W=dims.width||1.8,Lc=dims.length||c.len||4.3;
  const sh=Math.sin(c.h),ch=Math.cos(c.h),vol=.38*m/1025/4,area=(W+Lc)*.5*.6/4;
  let n=0;
  for(const [lx,lz] of [[-1,-1],[1,-1],[-1,1],[1,1]]){
    const q=waterHull.pts[n++],a=lx*W*.4,b=lz*Lc*.4;
    q.x=c.x+ch*a+sh*b;q.z=c.z-sh*a+ch*b;q.y=base+.3;q.vx=p.vx;q.vy=p.vy;q.vz=p.vz;q.volume=vol;q.area=area;
  }
  waterHull.body.cg[0]=c.x;waterHull.body.cg[1]=p.y;waterHull.body.cg[2]=c.z;
  const r=Ocean.buoyancy(waterHull.body,Env.t,waterHull.out);
  if(!(r.submergedVolume>0))return;
  const f=r.force;
  let ax=f[0]/m*dt,az=f[2]/m*dt;
  const sp=Math.hypot(p.vx,p.vz),da=Math.hypot(ax,az);
  if(da>sp+.5){const s=(sp+.5)/da;ax*=s;az*=s;}   // o arrasto nunca inverte a velocidade num passo
  p.vx+=ax;p.vz+=az;p.vy+=f[1]/m*dt;
  p.water=r.submergedVolume;
  if(typeof CarPhysics!=='undefined'&&CarPhysics.syncSpeed)CarPhysics.syncSpeed(c);
}
/* ---- erro físico × visual: a CPU (Ocean.sample) contra a superfície que a GPU DESENHA ----
   Uma passada float avalia o MESMO GLSL do vértice (oceanEval + fade) nos vértices do clipmap em volta de cada ponto; a CPU interpola esses vértices
   deslocados (as mesmas 2 triângulos por célula da malha) e compara com heightM da amostra física. */
const oceanProbe={rt:null,mat:null,scene:null,cam:null,K:32};
function oceanProbeInit(){
  if(oceanProbe.rt!==null)return !!oceanProbe.rt;
  if(!renderer.extensions.has('EXT_color_buffer_float')){oceanProbe.rt=false;return false;}
  oceanProbe.rt=new THREE.WebGLRenderTarget(8*oceanProbe.K,8,{type:THREE.FloatType,format:THREE.RGBAFormat,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter,depthBuffer:false});
  const u={...waterFx,oceanPts:{value:Array.from({length:oceanProbe.K},()=>new THREE.Vector3())},oceanCam:{value:new THREE.Vector3()}};
  oceanProbe.mat=new THREE.ShaderMaterial({uniforms:u,depthTest:false,depthWrite:false,fog:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.0,1.0);}',
    fragmentShader:`${oceanGLSL}
      uniform vec3 oceanPts[${oceanProbe.K}];uniform vec3 oceanCam;
      void main(){
        int idx=int(floor(gl_FragCoord.x/8.0));
        vec2 ij=vec2(mod(gl_FragCoord.x,8.0)-.5,gl_FragCoord.y-.5);
        vec3 pt=vec3(0.0);for(int k=0;k<${oceanProbe.K};k++)if(k==idx)pt=oceanPts[k];
        vec2 x0=pt.xy+ij*pt.z;
        OceanS s=oceanEval(x0,distance(x0,oceanCam.xz),6.0,14.0,0.0);
        gl_FragColor=vec4(x0.x+s.d.x,s.d.y,x0.y+s.d.z,1.0);
      }`});
  oceanProbe.mat.userData.fdSkip=true;   // post.js: sem reexpansão display->linear (a saída são metros, não cor)
  oceanProbe.scene=new THREE.Scene();oceanProbe.cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const q=new THREE.Mesh(new THREE.PlaneGeometry(2,2),oceanProbe.mat);q.frustumCulled=false;oceanProbe.scene.add(q);
  return true;
}
/* waterError({n, bands}) -> {t, vento, bands:[{nome,raioM,n,rmsM,maxM,porCorpo}]}. Faixas (m da câmera, dentro da zona sem geomorph de cada nível): perto 3–11 (nível 0), medio 17–22 (nível 1), longe 34–44 (nível 2).
   Os pontos são sorteados em volta da câmera; só entram os que têm água. Meta inicial: perto <= 0,10 m. */
function waterError(opts={}){
  if(!OCEAN2_ON)return {erro:'ocean2 desligado'};
  if(!oceanProbeInit())return {erro:'sem EXT_color_buffer_float'};
  const faixas=opts.bands||[{nome:'perto',r0:3,r1:11,l:0},{nome:'medio',r0:17,r1:22,l:1},{nome:'longe',r0:34,r1:44,l:2}];
  const n=Math.min(opts.n||24,oceanProbe.K),t=Env.t,cx=camera.position.x,cz=camera.position.z;
  Ocean.uniformData(t,waterFx.oceanW.value);
  const res={t,vento:+Ocean.windMps.toFixed(2),bands:[]};
  for(const f of faixas){
    const pts=[],buf=new Float32Array(8*oceanProbe.K*8*4);
    let tent=0;
    while(pts.length<n&&tent++<n*60){
      const a=Math.random()*Math.PI*2,r=f.r0+Math.random()*(f.r1-f.r0),x=cx+Math.cos(a)*r,z=cz+Math.sin(a)*r;
      const s=Ocean.sample(x,z,t);
      if(!s.valid)continue;
      const cell=.5*Math.pow(2,f.l);
      pts.push({x,z,s,cell,ox:Math.floor(s.x0/cell)*cell-3*cell,oz:Math.floor(s.z0/cell)*cell-3*cell});
    }
    for(let i=0;i<oceanProbe.K;i++){const q=pts[i]||{ox:0,oz:0,cell:.5};oceanProbe.mat.uniforms.oceanPts.value[i].set(q.ox,q.oz,q.cell);}
    oceanProbe.mat.uniforms.oceanCam.value.copy(camera.position);
    const prev=renderer.getRenderTarget();
    renderer.setRenderTarget(oceanProbe.rt);renderer.render(oceanProbe.scene,oceanProbe.cam);
    renderer.readRenderTargetPixels(oceanProbe.rt,0,0,8*oceanProbe.K,8,buf);
    renderer.setRenderTarget(prev);
    const W8=8*oceanProbe.K,porCorpo={};let s2=0,mx=0,cnt=0,semVis=0;
    pts.forEach((q,pi)=>{
      const V=(i,j)=>{const o=(j*W8+pi*8+i)*4;return [buf[o],buf[o+1],buf[o+2]];};
      let vis=null;
      for(let j=0;j<7&&vis===null;j++)for(let i=0;i<7&&vis===null;i++){
        const a=V(i,j),b=V(i+1,j),c=V(i,j+1),d=V(i+1,j+1);
        for(const tri of [[a,c,b],[b,c,d]]){
          const [p0,p1,p2]=tri,den=(p1[2]-p2[2])*(p0[0]-p2[0])+(p2[0]-p1[0])*(p0[2]-p2[2]);
          const l0=((p1[2]-p2[2])*(q.x-p2[0])+(p2[0]-p1[0])*(q.z-p2[2]))/den,l1=((p2[2]-p0[2])*(q.x-p2[0])+(p0[0]-p2[0])*(q.z-p2[2]))/den,l2=1-l0-l1;
          if(l0>=-1e-6&&l1>=-1e-6&&l2>=-1e-6){vis=l0*p0[1]+l1*p1[1]+l2*p2[1];break;}
        }
      }
      if(vis===null){semVis++;return;}
      const err=(q.s.heightM-WL)-vis,pc=porCorpo[q.s.bodyId]||(porCorpo[q.s.bodyId]={n:0,s2:0,max:0});
      pc.n++;pc.s2+=err*err;pc.max=Math.max(pc.max,Math.abs(err));s2+=err*err;mx=Math.max(mx,Math.abs(err));cnt++;
    });
    for(const k in porCorpo){const pc=porCorpo[k];porCorpo[k]={n:pc.n,rmsM:+Math.sqrt(pc.s2/pc.n).toFixed(4),maxM:+pc.max.toFixed(4)};}
    res.bands.push({nome:f.nome,raioM:[f.r0,f.r1],pontos:pts.length,semVis,n:cnt,rmsM:cnt?+Math.sqrt(s2/cnt).toFixed(4):null,maxM:+mx.toFixed(4),porCorpo});
  }
  return res;
}
if(typeof window!=='undefined')window.__waterError=waterError;
/* G5: relógio, vento e câmera submersa (chamado todo quadro por updateWaterVisual) */
let oceanLastT=-1,oceanWind=-1,oceanUw=0,oceanTouchedFog=false;
const oceanUnderTmp=new THREE.Color();
function oceanFrame(){
  const t=Env.t,dt=oceanLastT<0?0:clamp(t-oceanLastT,0,.25);oceanLastT=t;
  const mean=Env.windMean();
  const modo=waterModes[waterMode];
  const alvo=(modo==null?mean.speed:(modo<.3?3:12.5))+(SHORE_ON?Shore.stormEnvelope(t)*Shore.config.stormWindBoostMps:0);   // ?sea=calmo|agitado força o espectro (testes/capturas); a ressaca (G6) soma vento
  oceanWind=oceanWind<0?alvo:lerp(oceanWind,alvo,1-Math.exp(-dt/6));
  Ocean.setWind(oceanWind,mean.dir);
  Ocean.uniformData(t,waterFx.oceanW.value);
  const w01=clamp((oceanWind-1.5)/9,0,1);
  waterFx.oceanMicro.value=.45+.6*w01;
  waterFx.oceanDrift.value.set(Math.cos(mean.dir)*(.15+.5*w01),Math.sin(mean.dir)*(.15+.5*w01));
  /* câmera submersa: abaixo da superfície real, fog/tinta (sem caustics); o fog normal é refeito por enquadrar() a cada quadro */
  const sm=Ocean.sample(camera.position.x,camera.position.z,t);
  const sub=sm.valid&&camera.position.y<sm.heightM-.02;
  oceanUw=lerp(oceanUw,sub?1:0,1-Math.exp(-dt/.12));
  if(oceanUw<.003)oceanUw=0;
  const luz=.1+.9*clamp(typeof dayF!=='undefined'?dayF:1,0,1);
  oceanUnderTmp.copy(waterMat.color).multiplyScalar(.32*luz);
  waterFx.oceanUnder.value.copy(oceanUnderTmp);
  waterFx.oceanBelow.value=oceanUw;
  const fdu=typeof FOGDIR!=='undefined'&&FOGDIR.uniforms?FOGDIR.uniforms.uFdAmt:null;
  if(oceanUw>0){
    scene.fog.color.lerp(oceanUnderTmp,oceanUw);if(scene.background&&scene.background.isColor)scene.background.lerp(oceanUnderTmp,oceanUw);
    scene.fog.near=lerp(scene.fog.near,.3,oceanUw);scene.fog.far=lerp(scene.fog.far,34+26*luz,oceanUw);
    if(fdu)fdu.value=1-oceanUw;
    if(typeof skyDome!=='undefined'&&skyDome)skyDome.visible=oceanUw<.5;
    oceanTouchedFog=true;
  }else if(oceanTouchedFog){
    if(fdu)fdu.value=1;if(typeof skyDome!=='undefined'&&skyDome)skyDome.visible=true;oceanTouchedFog=false;
  }
}
/* G6: relógio do Shore (mesmo Env.t do oceano), texturas do tile, ressaca a partir do clima e respingo da arrebentação/avanço (reserva limitada de 72 partículas) */
let shoreLastT=-1,shoreBedStamp=-1,shoreStormed=false,shoreSprayT=0;
function shoreEnsure(nx,nz){
  if(shoreD.n===nx&&shoreD.m===nz)return;
  shoreD.n=nx;shoreD.m=nz;
  shoreD.t0=new Float32Array(nx*nz*4);shoreD.t1=new Float32Array(nx*nz*4);shoreD.bed=new Float32Array(nx*nz*16);
  for(const [k,d,w,h] of [['shoreT0',shoreD.t0,nx,nz],['shoreT1',shoreD.t1,nx,nz],['shoreBed',shoreD.bed,nx*2,nz*2]]){shoreU[k].value.dispose();shoreU[k].value=shoreTex(w,h,d);}
  shoreBedStamp=-1;
}
function shoreFrame(){
  const t=Env.t,dt=shoreLastT<0?0:clamp(t-shoreLastT,0,.25);shoreLastT=t;
  if(Shore.config.stormFromWeather&&typeof climaMapa!=='undefined'&&climaMapa){
    const st=climaMapa.estado==='tempestade';
    if(st&&!shoreStormed)Shore.storm({duration:240,heightGain:.7,period:12,setup:.3});
    shoreStormed=st;
  }
  Shore.update(t,dt,camera.position.x,camera.position.z);
  const T=Shore.tile;
  if(Shore.active&&T){
    shoreEnsure(T.nx,T.nz);
    if(Shore.fillTextures(shoreD.t0,shoreD.t1)){shoreU.shoreT0.value.needsUpdate=true;shoreU.shoreT1.value.needsUpdate=true;}
    if(Shore.placements!==shoreBedStamp){shoreBedStamp=Shore.placements;Shore.fillBed(shoreD.bed);shoreU.shoreBed.value.needsUpdate=true;}
    shoreU.shoreRect.value.set(T.x0,T.z0,T.dx,T.nx);shoreU.shoreInfo.value.set(1,Shore.config.blendM,T.nz,water.position.y);
    if(t-shoreSprayT>=.1||t<shoreSprayT){   // respingo: cristas quebrando / lâmina rápida perto da câmera (complemento visual; a SWE não resolve gotas)
      shoreSprayT=t;
      for(let i=0;i<10;i++){
        const x=camera.position.x+R2(-40,40),z=camera.position.z+R2(-40,40),sm=Shore.sample(x,z,shoreTmp);
        if(sm.valid&&sm.h>.03&&sm.h<1.0&&sm.foam01>.5&&sm.uMps>1.1)emitSpray(x,z,1+Math.floor(sm.foam01*3),.3+Math.min(.7,sm.uMps*.12),sm.u*.25,sm.v*.25,sm.eta-.04);
      }
    }
  }else shoreU.shoreInfo.value.x=0;
}
function updateWaterVisual(now, actor, veiculos=[]){
  if(OCEAN2_ON){
    water.position.set(0,WL,0);
    waterFx.waterTime.value=Env.t;                       // relógio único: pausa e câmera lenta valem para a água
    if(window.__game&&!window.__game.waterError)window.__game.waterError=waterError;
  }else{
    water.position.x=camera.position.x;
    water.position.z=camera.position.z;
    waterFx.waterTime.value=now*.001;
  }
  waterFx.waterRain.value=climaMapa.intensidade;
  const target=waterModes[waterMode] ?? (.19+climaMapa.intensidade*.73);
  const time=waterFx.waterTime.value;
  waterFx.seaState.value=lerp(waterFx.seaState.value,target,1-Math.exp(-4*clamp(time-seaLastTime,0,.10)));
  const WLa=actor&&!actor.car?waterLevelAt(actor.x,actor.z):WL;
  const inWater=!!(SceneRuntime.city&&actor&&!actor.car&&actor.y<WLa+.22&&Hq(actor.x,actor.z)<WLa-.06);
  if(inWater){
    const distance=Math.hypot(actor.x-wakeLastX,actor.z-wakeLastZ);
    const elapsed=time-wakeLastTime;
    if(!wasInWater||(distance>.24&&elapsed>.15)){
      const strength=wasInWater?clamp(distance/Math.max(.15,elapsed)*.21,.28,.78):1;
      emitirOnda(actor.x,actor.z,time,strength);
      emitSpray(actor.x,actor.z,wasInWater?4:15,strength);
      wakeLastX=actor.x;wakeLastZ=actor.z;wakeLastTime=time;
    }
  }
  wasInWater=inWater;
  if(SceneRuntime.city){
    atualizarContatoAgua(actor,veiculos,inWater);
    atualizarAguaVeiculos(time,veiculos);
    updateSeaSpray(time,waterFx.seaState.value);
  }
  if(scene.background&&scene.background.isColor)waterFx.waterSky.value.copy(scene.background);
  waterNormal.offset.set(now*.00012,-now*.00009);
  if(OCEAN2_ON)oceanFrame();
  if(SHORE_ON)shoreFrame();
}
