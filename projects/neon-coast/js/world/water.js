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
function refreshWaterDepth(x0=0,x1=NX,z0=0,z1=NZ){
  if(!SceneRuntime.city)return;
  for(let z=Math.max(0,z0);z<=Math.min(NZ,z1);z++)for(let x=Math.max(0,x0);x<=Math.min(NX,x1);x++){
    const i=z*W1+x;
    waterDepthData[i]=Math.round(clamp((WL-HG[i]+4)/24,0,1)*255);
  }
  waterDepth.needsUpdate=true;
}
refreshWaterDepth();
const waterFx={
  waveA:{value:waterNormal},waveB:{value:waterNormal},foamMap:{value:waterNormal},
  bedMap:{value:waterDepth},...superficieMar,waterRain:{value:0},waterSky:{value:new THREE.Color()},
  waterWake:{value:Array.from({length:10},()=>new THREE.Vector4(0,0,-30,0))},
  hullHits:{value:Array.from({length:4},()=>new THREE.Vector4(0,0,-30,0))},
  waterBodies:{value:Array.from({length:4},()=>new THREE.Vector4())},
  waterBodyMotion:{value:Array.from({length:4},()=>new THREE.Vector4())}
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
waterMat.onBeforeCompile=shader=>{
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
waterMat.customProgramCacheKey=()=>LEGACY_CITY?'proper-water-shore-legacy':'proper-water-shore';
const waterGeo=new THREE.PlaneGeometry(2,2,192,192).rotateX(-Math.PI/2);
const waterVertices=waterGeo.attributes.position;
for(let i=0;i<waterVertices.count;i++){
  const x=waterVertices.getX(i),z=waterVertices.getZ(i);
  waterVertices.setXYZ(i,3000*x*Math.abs(x)**1.5,0,3000*z*Math.abs(z)**1.5);
}
const water=new THREE.Mesh(waterGeo,waterMat);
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
function emitSpray(x,z,amount,power,driftX=0,driftZ=0){
  for(let i=0;i<amount&&spray.length<72;i++){
    const angle=Math.random()*Math.PI*2,speed=(.3+Math.random()*1.45)*power;
    spray.push({x:x+R2(-.23,.23),y:WL+.09,z:z+R2(-.23,.23),vx:Math.cos(angle)*speed+driftX,vz:Math.sin(angle)*speed+driftZ,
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
      const crest=Math.sin((WL-h)*.85+time*(1.1+sea*1.6)+Math.sin(x*.035+z*.053)*1.2);
      if(crest>.82)emitSpray(x,z,3+Math.floor(sea*7),.48+sea*.92);
    }
  }
  let count=0;
  for(let i=spray.length-1;i>=0;i--){
    const p=spray[i];
    p.life-=dt;p.x+=p.vx*dt;p.z+=p.vz*dt;p.y+=p.vy*dt;p.vy-=6.4*dt;
    if(p.life<=0||p.y<WL){spray[i]=spray[spray.length-1];spray.pop();continue;}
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
    const rodaNaAgua=p?.wheels?.some(w=>w.contact&&!w.lost&&w.g?.height<WL-.025);
    if((fundo>=WL-.025&&!rodaNaAgua)||!Number.isFinite(base)||base>WL+.28)continue;
    const altura=carro.dims?.height ?? 1.45;
    const imersao=clamp((WL-base+.28)/.43,.25,1);
    const profundidade=1-smooth(altura*.88,altura+1.8,WL-base);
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
    const submerso=fundo<WL-.10&&base<WL+.075;
    if(submerso&&!estado?.submerso){
      const massa=clamp((p.cfg?.mass??1300)/1500,.42,2.8);
      const queda=Math.max(0,-(p.vy||0),-(estado?.vy||0));
      const impacto=clamp(Math.sqrt(massa)*(.29+queda*.14+velocidade*.04),.22,2.8);
      const piscina=clamp((WL-fundo)/.75,.20,1);
      const registro=waterFx.hullHits.value;
      registro[impactoIndice].set(carro.x,carro.z,time,impacto*piscina);
      impactoIndice=(impactoIndice+1)%registro.length;
      emitSpray(carro.x,carro.z,Math.ceil(8+10*impacto*piscina),impacto*.76);
    }
    if(estado){estado.submerso=submerso;estado.vy=p.vy;}
    else cascosMolhados.set(carro,{submerso,vy:p.vy});
    for(const roda of p.wheels){
      const profundidade=WL-(roda.g?.height ?? WL);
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
function updateWaterVisual(now, actor, veiculos=[]){
  water.position.x=camera.position.x;
  water.position.z=camera.position.z;
  waterFx.waterTime.value=now*.001;
  waterFx.waterRain.value=climaMapa.intensidade;
  const target=waterModes[waterMode] ?? (.19+climaMapa.intensidade*.73);
  const time=waterFx.waterTime.value;
  waterFx.seaState.value=lerp(waterFx.seaState.value,target,1-Math.exp(-4*clamp(time-seaLastTime,0,.10)));
  const inWater=!!(SceneRuntime.city&&actor&&!actor.car&&actor.y<WL+.22&&Hq(actor.x,actor.z)<WL-.06);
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
  waterFx.waterSky.value.copy(scene.background);
  waterNormal.offset.set(now*.00012,-now*.00009);
}
