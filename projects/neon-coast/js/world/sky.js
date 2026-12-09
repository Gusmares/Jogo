/* NEON COAST — Céu, sol, lua, estrelas e ciclo dia/noite */
'use strict';
/* ============================ CÉU ============================ */
const sunMesh=new THREE.Mesh(new THREE.SphereGeometry(55,16,16),new THREE.MeshBasicMaterial({color:0xfff0b8,fog:false}));
const moonMesh=new THREE.Mesh(new THREE.SphereGeometry(38,16,16),new THREE.MeshBasicMaterial({color:0xdfe8ff,fog:false}));
scene.add(sunMesh,moonMesh);
const stars=(()=>{const n=1400,pos=new Float32Array(n*3);
  for(let i=0;i<n;i++){const u=Math.random()*Math.PI*2,v=Math.acos(Math.random()*0.98),r=2200;pos[i*3]=r*Math.sin(v)*Math.cos(u);pos[i*3+1]=r*Math.cos(v);pos[i*3+2]=r*Math.sin(v)*Math.sin(u);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));
  const p=new THREE.Points(g,new THREE.PointsMaterial({color:0xffffff,size:1.8,sizeAttenuation:false,transparent:true,opacity:0,fog:false,depthWrite:false}));p.frustumCulled=false;p.renderOrder=-60;scene.add(p);return p;})();   // renderOrder<nuvens(-50): as nuvens cobrem as estrelas
/* ============================ G4 — CHUVA E SUPERFÍCIES MOLHADAS (rain.js) ============================
   `?norain2=1` (ou sem Rain/textura de vértice) => RAIN2_ON=false: nada abaixo é criado nem ligado e o comportamento é o do G3, exatamente.
   Com RAIN2_ON: Rain mantém, só ao redor do jogador, a água da superfície por célula de 2 m (película, solo, poça, exposição a telhados). Aqui ficam os hooks do jogo
   (altura do terreno, permeabilidade da superfície, cobertura vinda dos colisores colocados, precipitação local de Env.sample) e as duas texturas de janela 128x128 (256 m)
   que o render lê: rainMapU.wet (R molhado, G poça, B saturação, A exposição; bilinear) e rainMapU.cover (topo da cobertura em 16 bits, fração coberta; nearest).
   Quem lê: solo-pbr.js (materialMolhado e a pista de terra: película, poça com ondulação e reflexo, escurecimento) e o shader das gotas (gotas não atravessam telhados). */
const RAIN2_ON=(()=>{
  if(typeof Rain==='undefined'||/[?&]norain2=1/.test(location.search))return false;
  try{return renderer.capabilities.vertexTextures>0;}catch(e){return false;}
})();
const rainMapU=RAIN2_ON?(()=>{
  const n=Rain.WIN,mk=filtro=>{const t=new THREE.DataTexture(new Uint8Array(n*n*4),n,n,THREE.RGBAFormat);t.minFilter=t.magFilter=filtro;t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;t.generateMipmaps=false;t.needsUpdate=true;return t;};
  return {wet:{value:mk(THREE.LinearFilter)},cover:{value:mk(THREE.NearestFilter)},org:{value:new THREE.Vector3(0,0,1/(n*Rain.CELL))},
    sky:{value:new THREE.Color(.5,.55,.62)},any:{value:0},far:{value:0},on:{value:0},time:{value:0},rainy:{value:0}};
})():null;
if(RAIN2_ON){
  const COL=CELL;   /* CELL = grade de colisão (collision.js, 48 m); o Rain tem a própria célula de 2 m */
  const candidatos=[],vistos=new Set();
  /* telhados = caixas de colisão com área >= 6 m², lados >= 1,8 m e altura >= 2,4 m (prédios/galpões colocados no editor; postes, árvores e cercas não cobrem nada) */
  function rainTelhados(x0,z0,x1,z1,out){
    out.length=0;vistos.clear();
    for(let bx=Math.floor((x0-4)/COL);bx<=Math.floor((x1+4)/COL);bx++)for(let bz=Math.floor((z0-4)/COL);bz<=Math.floor((z1+4)/COL);bz++){
      const l=grid.get(bx+','+bz);if(!l)continue;
      for(const b of l){
        if(vistos.has(b))continue;vistos.add(b);
        const w=b.x1-b.x0,d=b.z1-b.z0;
        if(!(b.h>0)||w<1.8||d<1.8||w*d<6)continue;
        const base=b.y0!==undefined?b.y0:Hq((b.x0+b.x1)/2,(b.z0+b.z1)/2),top=b.y0!==undefined?b.h:base+b.h;
        if(top-base<2.4)continue;
        out.push({x0:b.x0,x1:b.x1,z0:b.z0,z1:b.z1,top});
      }
    }
    return out;
  }
  Rain.bind({
    height:(x,z)=>Hq(x,z),waterLevel:WL-.02,
    perm:(x,z)=>{const v=typeof roadSurfaceAt==='function'?roadSurfaceAt(x,z):null;return v?(v.tipo==='terra'?.35:.04):Hq(x,z)<WL+3.4?1:.75;},   // pista de terra compactada 0,35; asfalto 0,04; areia 1; resto (grama/solo) 0,75
    cover:(x0,z0,n,cell,frac,top)=>{
      const lista=rainTelhados(x0,z0,x0+n*cell,z0+n*cell,candidatos);
      for(const b of lista){
        const i0=Math.max(0,Math.floor((b.x0-x0)/cell)),i1=Math.min(n-1,Math.floor((b.x1-x0)/cell)),j0=Math.max(0,Math.floor((b.z0-z0)/cell)),j1=Math.min(n-1,Math.floor((b.z1-z0)/cell));
        for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
          const cx0=x0+i*cell,cz0=z0+j*cell,ox=Math.min(b.x1,cx0+cell)-Math.max(b.x0,cx0),oz=Math.min(b.z1,cz0+cell)-Math.max(b.z0,cz0);
          if(ox<=0||oz<=0)continue;
          const k=j*n+i;frac[k]=Math.min(1,frac[k]+ox*oz/(cell*cell));if(b.top>top[k])top[k]=b.top;
        }
      }
    },
    precip:(x,z)=>Env.sample(x,z,Env.t).precipitationMmH,
    /* item 11: ruas. Raster puro do Roads (tipo de célula, altura da malha da pista, normal lateral, bueiros); sem rede/flag = escoamento do G4 */
    road:(x0,z0,n,cell,out)=>{
      let net=null;try{net=typeof ROAD_RAIN_ON!=='undefined'&&ROAD_RAIN_ON&&typeof ROADS_NET!=='undefined'?ROADS_NET:null;}catch(e){net=null;}
      return net&&typeof Roads!=='undefined'&&Roads.streetCells?Roads.streetCells(x0,z0,n,cell,out,net):0;
    }
  });
  Rain.seed=Env.seed;
  /* assinatura dos telhados ao redor do foco: quando objetos são colocados/movidos/apagados, refaz a exposição dos blocos (a cada ~2 s de jogo) */
  Rain.coverSignature=(x,z)=>{
    const l=rainTelhados(x-160,z-160,x+160,z+160,candidatos);let s=l.length;
    for(const b of l)s+=b.x0*.37+b.x1*.71+b.z0*1.13+b.z1*.53+b.top*1.7;
    return Math.round(s*100);
  };
}
let hour=13.5,nightF=0,dayF=1;
const climaMapa=(()=>{
  const modos=[
    {id:'sol',hora:13.5,chuva:0,duracao:125},
    {id:'tempestade',hora:15.5,chuva:1,duracao:75},
    {id:'chuva',hora:16.1,chuva:.55,duracao:55},
    {id:'garoa',hora:16.8,chuva:.22,duracao:45},
    {id:'tarde',hora:17.7,chuva:0,duracao:105},
    {id:'noite',hora:23.5,chuva:0,duracao:100},
    {id:'amanhecer',hora:6.15,chuva:0,duracao:85}
  ];
  const seletor=document.getElementById('settingWeather');
  let modo=window.NEON_EDITOR?'manual':'auto',indice=0,duracao=0,tempo=0,chuva=0,umidadeSolo=0,flash=0,espera=2,distanciaFrente=4500;
  let umidadeReg=0,flashK=1,r2Ambiente=0;   // G4: umidade regional (integrador legado, semeia blocos novos), escala do clarão pela distância do raio, cadência do ambiente de secagem
  const origemFrente=new THREE.Vector2();
  function selecionar(id, imediato=false, horaManual=hour){
    const perfil=modos.findIndex(m=>m.id===id);
    if(perfil<0&&id!=='auto'&&id!=='manual')return false;
    modo=id;indice=Math.max(0,perfil);duracao=0;espera=1.6;flash=0;
    const alvo=modos[indice];
    if(imediato||id!=='tempestade')distanciaFrente=alvo.id==='tempestade'?-1700:4500;
    else {distanciaFrente=3200;origemFrente.set(camera.position.x,camera.position.z);}
    if(id==='manual')hour=clamp(horaManual,0,24)%24;
    else if(imediato)hour=alvo.hora;
    if(imediato||id==='manual'){
      chuva=umidadeSolo=alvo.chuva;
      if(RAIN2_ON){   /* G4: a grade de água vai ao equilíbrio do perfil; tempestade imediata cobre a câmera (origem da frente = câmera) */
        umidadeReg=alvo.chuva;Rain.regional(alvo.chuva,true);
        if(alvo.id==='tempestade'&&imediato)origemFrente.set(camera.position.x,camera.position.z);
      }
    }
    return true;
  }
  if(seletor)seletor.addEventListener('change',()=>selecionar(seletor.value));
  if(!window.NEON_EDITOR){
    const teste=new URLSearchParams(location.search);
    const clima=teste.get('weather');
    if(teste.has('test')&&clima&&selecionar(clima,true,Number(teste.get('weatherHour'))||0)&&seletor&&clima!=='manual')seletor.value=clima;
  }
  const cinza=new THREE.Color(0x536983),aguaDia=new THREE.Color(0x1b6ea0),aguaChuva=new THREE.Color(0x244458);
  const cloudNoiseCanvas=mkCanvas(256,256), cloudContext=cloudNoiseCanvas.getContext('2d');
  const cloudPixels=cloudContext.createImageData(256,256), random=mulberry32(891);
  for(let i=0;i<cloudPixels.data.length;i+=4){
    const value=Math.floor(random()*256);
    cloudPixels.data.set([value,value,value,255],i);
  }
  cloudContext.putImageData(cloudPixels,0,0);
  const cloudNoise={value:toTex(cloudNoiseCanvas,true)};
  properTexture('noise1',cloudNoise);
  const ruidoNuvemGLSL=`      float cloudNoise3(vec3 p){
        vec3 cell=floor(p), f=fract(p);
        f=f*f*(3.0-2.0*f);
        vec2 uv=(cell.xz+vec2(37.0,61.0)*cell.y+f.xz+0.5)/256.0;
        return mix(texture2D(cloudNoise,uv).r,texture2D(cloudNoise,uv+vec2(37.0,61.0)/256.0).r,f.y);
      }
`;
  const uniforme={cloudNoise,frente:{value:4500},origemFrente:{value:origemFrente},luz:{value:new THREE.Vector3()},corLuz:{value:new THREE.Color()},tempo:{value:0},derivaNuvem:{value:new THREE.Vector2()},chuva:{value:0},claridade:{value:1},flash:{value:0},cor:{value:cinza}};
  const nuvens=new THREE.Mesh(new THREE.SphereGeometry(2450,24,16),new THREE.ShaderMaterial({
    uniforms:uniforme,side:THREE.BackSide,transparent:true,depthWrite:false,
    vertexShader:'varying vec3 dir; void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`
      varying vec3 dir;
      uniform float tempo,chuva,claridade,flash,frente;
      uniform vec2 origemFrente,derivaNuvem;   // derivaNuvem: deslocamento (m) do padrão, acumulado por Env a partir do vento
      uniform vec3 cor,luz,corLuz;
      uniform sampler2D cloudNoise;

      // Densidade tridimensional em duas camadas, integrada ao longo do raio de visão.
      ${ruidoNuvemGLSL}
      float bank(vec2 xz){
        float shape=cloudNoise3(vec3(xz.x*.00082,9.2,xz.y*.00082));
        float edge=dot(xz-origemFrente,vec2(.81,-.586))+shape*520.0;
        return smoothstep(frente-420.0,frente+320.0,edge)*(1.0-smoothstep(3650.0,4450.0,frente));
      }
      float cloudDensity(vec3 p,float base,float thickness,float coverage){
        float storm=max(bank(p.xz),chuva*chuva*.7);
        float h=(p.y-base)/thickness;
        float profile=smoothstep(0.0,0.20,h)*(1.0-smoothstep(0.52,1.0,h));
        vec3 q=p*vec3(.0032,.0052,.0032)-vec3(derivaNuvem.x*.0032,0.0,derivaNuvem.y*.0032);
        float shape=cloudNoise3(q)*.66+cloudNoise3(q*2.7+vec3(7.2,4.3,13.0))*.25;
        shape+=cloudNoise3(q*6.4)*.09;
        return smoothstep(coverage-storm*.09,coverage+.23-storm*.09,shape)*profile*(1.0+storm*.42);
      }
      void marchClouds(vec3 ray,float base,float thickness,float coverage,int steps,inout vec4 volume){
        float entry=(base-cameraPosition.y)/ray.y;
        float exit=(base+thickness-cameraPosition.y)/ray.y;
        float begin=max(0.0,min(entry,exit)), end=min(3500.0,max(entry,exit));
        if(end<=begin)return;
        float stride=(end-begin)/float(steps);
        float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        for(int i=0;i<20;i++){
          if(i>=steps||volume.a>.985)break;
          float t=begin+(float(i)+mix(.2,.8,jitter))*stride;
          vec3 point=cameraPosition+ray*t;
          float density=cloudDensity(point,base,thickness,coverage);
          if(density<.012)continue;
          float shadow=cloudDensity(point+normalize(vec3(luz.x,max(.16,luz.y),luz.z))*90.0,base,thickness,coverage);
          float light=exp(-3.0*shadow)*claridade;
          float heavy=max(chuva,bank(point.xz)*.95);
          vec3 ambient=mix(vec3(.20,.26,.36),cor*(.38+exp(-shadow*1.7)*.23),heavy)*claridade;
          vec3 lit=ambient+corLuz*light*(.93-heavy*.77)+flash*vec3(.36,.40,.49);
          lit=mix(lit,cor*claridade,smoothstep(1050.0,3500.0,t)*heavy*.68);
          float a=(1.0-exp(-density*stride*.011))*(1.0-smoothstep(1800.0,3500.0,t));
          volume.rgb+=(1.0-volume.a)*a*lit;
          volume.a+=(1.0-volume.a)*a;
        }
      }
      void main(){
        vec3 ray=normalize(dir);
        if(abs(ray.y)<.025)discard;
        vec4 volume=vec4(0.0);
        if(ray.y>0.0){
          marchClouds(ray,340.0,530.0,mix(.49,.35,chuva),20,volume);
          marchClouds(ray,875.0,375.0,mix(.53,.40,chuva),9,volume);
        }else{
          marchClouds(ray,875.0,375.0,mix(.53,.40,chuva),9,volume);
          marchClouds(ray,340.0,530.0,mix(.49,.35,chuva),20,volume);
        }
        if(volume.a<.008)discard;
        gl_FragColor=vec4(volume.rgb/max(.001,volume.a),volume.a);
      }`
  }));
  nuvens.renderOrder=-50;nuvens.frustumCulled=false;nuvens.visible=false;scene.add(nuvens);
  /* ============================ G3 — NUVENS VOLUMÉTRICAS 3D (clouds.js) ============================
     `?noclouds3d=1` (ou Clouds/WebGL2 indisponíveis) => NUVENS3D=false e nada abaixo é criado: as nuvens do G2 acima seguem EXATAMENTE como eram.
     Passe próprio de ray marching numa textura de resolução parcial (`?cloudscale=`, padrão ESC_NUVENS), com jitter + reprojeção temporal, desenhado ANTES da cena
     (a partir de enquadrar(), que roda depois de updateCamera: a câmera do quadro já é a final). A esfera BackSide `comp` só compõe a textura por cima da cena
     (premultiplicada, com depth test: o terreno e as colinas cobrem as nuvens como antes). A luz vem do Atmos (G2): transmittance solar na altitude das nuvens e
     irradiância do céu, e o ar distante mistura com `scene.fog.color` (cor do horizonte). Sem contar a névoa duas vezes: o fog linear só toca o terreno. */
  const ESC_NUVENS=.35;
  const NUVENS3D=(()=>{
    if(typeof Clouds==='undefined'||/[?&]noclouds3d=1/.test(location.search))return false;
    try{return !!(renderer&&renderer.capabilities.isWebGL2);}catch(e){return false;}
  })();
  const nuv3=NUVENS3D?(()=>{
    const escala=(()=>{const m=/[?&]cloudscale=([\d.]+)/.exec(location.search);return m?clamp(+m[1],.25,1):ESC_NUVENS;})();
    const gl=renderer.getContext(),nz=Clouds.noise();
    const t3=new THREE.DataTexture3D(nz.data,nz.size,nz.size,nz.size);
    t3.format=THREE.RGBAFormat;t3.type=THREE.UnsignedByteType;t3.minFilter=t3.magFilter=THREE.LinearFilter;
    t3.wrapS=t3.wrapT=t3.wrapR=THREE.RepeatWrapping;t3.unpackAlignment=1;t3.generateMipmaps=false;t3.needsUpdate=true;
    const meia=!!(gl.getExtension('EXT_color_buffer_float')||gl.getExtension('EXT_color_buffer_half_float'));
    const tipoRT=meia?THREE.HalfFloatType:THREE.UnsignedByteType;
    let rts=[null,null],idx=0,larg=0,alt=0,quadro=0,temHist=false;
    const U={
      tNoise:{value:t3},tHist:{value:null},uDrift:{value:new THREE.Vector2()},uWa:{value:new THREE.Vector4()},uWb:{value:new THREE.Vector4()},
      uCamPos:{value:new THREE.Vector3()},uSun:{value:new THREE.Vector3(0,1,0)},uSunE:{value:new THREE.Vector3()},uAmb:{value:new THREE.Vector3()},uFog:{value:new THREE.Color()},
      uCamRot:{value:new THREE.Matrix3()},uPrevRotT:{value:new THREE.Matrix3()},uTan:{value:new THREE.Vector2(1,1)},uPrevTan:{value:new THREE.Vector2(1,1)},uRes:{value:new THREE.Vector2(1,1)},
      uFrame:{value:0},uHistW:{value:0},uNight:{value:0},uExp:{value:.04},uGainSun:{value:.40},uGainAmb:{value:.22},uCover:{value:0},uFlash:{value:0},uYmax:{value:1550},uSteps:{value:48}
    };
    const passe=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      uniforms:U,depthTest:false,depthWrite:false,
      vertexShader:'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:`precision highp float;precision highp int;precision highp sampler3D;
      varying vec2 vUv;
      uniform sampler2D tHist;
      uniform vec3 uCamPos,uSun,uSunE,uAmb,uFog;
      uniform mat3 uCamRot,uPrevRotT;
      uniform vec2 uTan,uPrevTan,uRes;
      uniform float uFrame,uHistW,uNight,uExp,uGainSun,uGainAmb,uCover,uFlash,uYmax,uSteps;
      ${Clouds.glsl()}
      float halton(float i,float b){float f=1.,r=0.;for(int k=0;k<6;k++){f/=b;r+=f*mod(i,b);i=floor(i/b);}return r;}
      float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
      float hgp(float c,float g){float k=1.+g*g-2.*g*c;return (1.-g*g)/(12.566371*pow(max(k,1e-4),1.5));}
      float phase(float c,float k){return mix(hgp(c,-.25*k),hgp(c,.72*k),.62);}   // fase dupla Henyey-Greenstein (retro + frente); k reduz a anisotropia nas oitavas
      vec3 aces(vec3 x){x=max(x,vec3(0.));return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);}
      vec3 srgb(vec3 x){return mix(x*12.92,1.055*pow(x,vec3(1./2.4))-.055,step(.0031308,x));}
      /* marcha uma faixa de altura: intersecção de intervalo, passo adaptativo, pulo de espaço vazio, saída antecipada por transmittance */
      void march(vec3 ro,vec3 rd,float yA,float yB,float maxSteps,float minStride,float jit,bool cirrus,vec3 ls,inout vec3 col,inout float T,inout float tw){
        float ta=(yA-ro.y)/rd.y,tb=(yB-ro.y)/rd.y;
        if(abs(rd.y)<1e-4){if(ro.y<yA||ro.y>yB)return;ta=0.;tb=NC_FAR;}
        float begin=max(min(ta,tb),0.),end=min(max(ta,tb),NC_FAR);
        if(end<=begin)return;
        float big=clamp((end-begin)/maxSteps,minStride,340.);   // passo grosso no espaço vazio; fino (~1,2% da distância) dentro da nuvem: bordas nítidas sem custar passos no céu limpo
        float t=begin+big*jit,cosT=dot(rd,uSun),hitT=0.,miss=0.;
        bool fine=false;
        for(int i=0;i<96;i++){
          if(t>end||T<.025)break;
          float sm=cirrus?big*.5:clamp(t*.012,14.,48.);
          vec3 p=ro+rd*t;vec2 xzs=p.xz-uDrift;vec3 q=vec3(xzs.x,p.y,xzs.y);
          NcW w=ncWeather(p.xz,xzs);
          float sig=ncDensity(w,q,false);
          if(sig<1e-5){
            if(fine){if(t>hitT)miss+=1.;if(miss>3.)fine=false;t+=sm;}else t+=big*1.4;
            continue;
          }
          if(!fine){fine=true;miss=0.;hitT=t;t=max(begin,t-big*1.4*.9);continue;}   // 1º contato depois de um passo grosso: volta e refina
          miss=0.;
          float tau=0.;
          if(!cirrus){float L=${Clouds.CFG.lightL0.toFixed(1)},pos=0.;
            for(int j=0;j<${Clouds.CFG.lightSteps};j++){tau+=ncDensity(w,q+ls*(pos+L*.5),true)*L;pos+=L;L*=2.;}}
          float scat=0.,a=1.,b=1.;
          for(int o=0;o<3;o++){scat+=b*phase(cosT,a)*exp(-tau*a);a*=.5;b*=.5;}   // multi-scattering por oitavas (Wrenninge): atenuação, contribuição e anisotropia reduzidas
          float powder=1.-exp(-sig*sm*2.);
          scat*=mix(1.,powder*1.6,.35*(1.-.5*(cosT+1.)));                      // powder: bordas finas mais escuras, mais forte longe do sol
          float hr=ncSat((p.y-NC_YMIN)/(uYmax-NC_YMIN));
          vec3 S=uSunE*uGainSun*scat+uAmb*uGainAmb*mix(mix(.35,.95,uNight),1.,hr)*(1.+uCover*1.1);   // céu fechado: mais luz difusa dentro da nuvem (a base não vira um buraco negro)
          float al=(1.-exp(-sig*sm))*(1.-ncSm(NC_FAR*.6,NC_FAR,t));
          col+=T*al*S;tw+=T*al*t;T*=1.-al;
          t+=sm;
        }
      }
      void main(){
        vec2 ndc=vUv*2.-1.;
        vec3 rd0=normalize(uCamRot*vec3(ndc.x*uTan.x,ndc.y*uTan.y,-1.));                 // sem jitter: usado na reprojeção
        vec2 jp=vec2(halton(uFrame+1.,2.),halton(uFrame+1.,3.))-.5;                       // jitter de sub-pixel (Halton 2,3): o histórico vira supersampling
        vec2 ndcJ=(vUv+jp/uRes)*2.-1.;
        vec3 rd=normalize(uCamRot*vec3(ndcJ.x*uTan.x,ndcJ.y*uTan.y,-1.));
        float jit=ign(gl_FragCoord.xy+vec2(5.588238,3.7)*uFrame);
        vec3 ls=normalize(vec3(uSun.x,max(uSun.y,${Clouds.CFG.lightMinY}),uSun.z));
        vec3 col=vec3(0.);float T=1.,tw=0.;
        march(uCamPos,rd,NC_YMIN,uYmax,uSteps,24.,jit,false,ls,col,T,tw);
        if(T>.025)march(uCamPos,rd,NC_CIB,NC_CIT,14.,70.,jit,true,ls,col,T,tw);
        float A=1.-T;
        vec4 cur=vec4(0.);
        if(A>.003){
          vec3 d=srgb(aces(col/A*uExp));
          d=mix(d,vec3(dot(d,vec3(.30,.59,.11)))*.85,uCover*.55);                  // céu fechado: dessatura ANTES da névoa (senão a nuvem distante fica mais cinza que o horizonte e a borda aparece)
          float tm=tw/A;
          d=mix(d,uFog,.88*(1.-exp(-pow(tm/3600.,1.4))));                          // perspectiva aérea: as nuvens distantes tendem à cor do horizonte (a mesma do fog/domo)
          d+=uFlash*vec3(.36,.40,.49);
          float vis=exp(-pow(tm/9000.,2.2))*(1.-ncSm(NC_FAR*.84,NC_FAR,tm));      // extinção atmosférica: a cobertura some devagar com a distância (a camada acaba no alcance de NC_FAR sem borda reta)
          A*=vis;
          cur=vec4(d*A,A);
        }
        /* reconstrução temporal: reprojeta a direção do raio para o quadro anterior (nuvens a >300 m: o paralaxe de um quadro é desprezível) */
        vec3 pd=uPrevRotT*rd0;
        vec2 pu=vec2(-1.);
        if(pd.z<-1e-3)pu=vec2(pd.x/(-pd.z)/uPrevTan.x,pd.y/(-pd.z)/uPrevTan.y)*.5+.5;
        float w=uHistW;
        if(pu.x<.002||pu.y<.002||pu.x>.998||pu.y>.998)w=0.;
        if(w>0.){
          vec4 h=texture2D(tHist,pu);
          float diff=max(max(abs(h.r-cur.r),abs(h.g-cur.g)),max(abs(h.b-cur.b),abs(h.a-cur.a)));
          w*=1.-smoothstep(.30,.80,diff);                                  // rejeição: o histórico destoa muito (desoclusão, mudança de luz/clima)
          w*=1.-smoothstep(.6,2.5,length((pu-vUv)*uRes));                  // movimento rápido de câmera: menos histórico (menos borrão)
          cur=mix(cur,h,w);
        }
        gl_FragColor=cur;
      }`
    }));
    passe.frustumCulled=false;
    const cena=new THREE.Scene(),cam=new THREE.OrthographicCamera(-1,1,1,-1,0,1);cena.add(passe);
    const comp=new THREE.Mesh(new THREE.SphereGeometry(2750,24,16),new THREE.ShaderMaterial({
      uniforms:{tClouds:{value:null}},side:THREE.BackSide,transparent:true,depthWrite:false,premultipliedAlpha:true,
      vertexShader:'varying vec4 vClip; void main(){vec4 c=projectionMatrix*modelViewMatrix*vec4(position,1.);vClip=c;gl_Position=c;}',
      fragmentShader:'varying vec4 vClip; uniform sampler2D tClouds; void main(){vec4 t=texture2D(tClouds,vClip.xy/vClip.w*.5+.5);\n#ifdef FD_LINEAR\nt.rgb=t.a>1e-4?fdUnDisp(t.rgb/t.a)*t.a:vec3(0.);\n#endif\ngl_FragColor=t;}'
    }));
    comp.material.userData.fdLinear=true;passe.material.userData.fdLinear=true;   /* saída em valores de exibição guardada no RT: a composição converte (comp), o passe não */
    comp.renderOrder=-50;comp.frustumCulled=false;comp.visible=false;scene.add(comp);
    function dimensionar(){
      const w=Math.max(64,Math.round(renderer.domElement.width*escala)),h=Math.max(64,Math.round(renderer.domElement.height*escala));
      if(w===larg&&h===alt&&rts[0])return false;
      for(const r of rts)if(r)r.dispose();
      rts=[0,1].map(()=>new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,type:tipoRT,depthBuffer:false,stencilBuffer:false}));
      larg=w;alt=h;U.uRes.value.set(w,h);return true;
    }
    const rot=new THREE.Matrix3(),pPos=new THREE.Vector3(1e9,0,0),pSol=new THREE.Vector3(0,1,0),pFwd=new THREE.Vector3(0,0,-1),fwd=new THREE.Vector3();
    let pTempo=-1,pChuva=0,pTanY=0,ultimoReset='inicial';
    const estat={passes:0,resets:0};
    return {
      comp,uniforms:U,escala,estat,get larg(){return larg;},get alt(){return alt;},get ultimoReset(){return ultimoReset;},
      resetar(motivo){temHist=false;ultimoReset=motivo||'manual';},
      /* um passe de ray marching + reprojeção; em reset, 4 passes seguidos no mesmo quadro (converge na hora, sem histórico) */
      renderizar(tempoEnv,reset){
        camera.updateMatrixWorld();
        const novoTam=dimensionar();let r=!!reset||!temHist||novoTam;
        const pos=camera.position,P=camera.projectionMatrix.elements;
        fwd.set(0,0,-1).transformDirection(camera.matrixWorld);
        if(pos.distanceTo(pPos)>40){r=true;ultimoReset='teleporte';}
        else if(fwd.dot(pFwd)<.35){r=true;ultimoReset='corte de câmera';}
        else if(Math.abs(1/P[5]-pTanY)>.02*pTanY){r=true;ultimoReset='fov';}
        else if(pTempo>=0&&(tempoEnv<pTempo||tempoEnv-pTempo>.5)){r=true;ultimoReset='salto de tempo';}
        else if(sunDir.angleTo(pSol)>.04){r=true;ultimoReset='salto de hora';}
        else if(Math.abs(chuva-pChuva)>.3){r=true;ultimoReset='salto de perfil';}
        if(r)estat.resets++;
        rot.setFromMatrix4(camera.matrixWorld);
        U.uCamPos.value.copy(pos);U.uCamRot.value.copy(rot);U.uTan.value.set(1/P[0],1/P[5]);
        U.uSun.value.copy(sunDir);
        if(r){U.uPrevRotT.value.copy(rot).transpose();U.uPrevTan.value.copy(U.uTan.value);}
        const n=r?4:1,anterior=renderer.getRenderTarget();
        for(let k=0;k<n;k++){
          U.uFrame.value=(quadro++)%64;
          U.uHistW.value=r?(k===0?0:.5):.88;
          U.tHist.value=rts[1-idx].texture;
          renderer.setRenderTarget(rts[idx]);renderer.render(cena,cam);
          idx=1-idx;estat.passes++;
          if(k<n-1){U.uPrevRotT.value.copy(rot).transpose();U.uPrevTan.value.copy(U.uTan.value);}
        }
        renderer.setRenderTarget(anterior);
        comp.material.uniforms.tClouds.value=rts[1-idx].texture;
        comp.position.copy(pos);
        comp.scale.setScalar((camera.far>2900?camera.far*.985:2750)/2750);   /* o composto das nuvens tem teste de profundidade: precisa ficar além do terreno visível (DRAW.far), senão cobre as serras distantes */
        U.uPrevRotT.value.copy(rot).transpose();U.uPrevTan.value.copy(U.uTan.value);   // guarda o quadro para a próxima reprojeção
        pPos.copy(pos);pFwd.copy(fwd);pSol.copy(sunDir);pTempo=tempoEnv;pChuva=chuva;pTanY=1/P[5];temHist=true;
        return r;
      }
    };
  })():null;
  /* sombra de nuvem no chão: transmittance solar média (5 amostras, raio 140 m) na posição da câmera, suavizada no tempo; modula só a luz solar direta */
  let sombraSuave=1,tSombra=-1;
  function sombraNuvens(t,encoberto){
    const x=camera.position.x,z=camera.position.z,gy=Math.max(0,Hq(x,z)),R=140;
    const alvo=(Clouds.shadowAt(x,z,t,gy)*.4+(Clouds.shadowAt(x+R,z,t,gy)+Clouds.shadowAt(x-R,z,t,gy)+Clouds.shadowAt(x,z+R,t,gy)+Clouds.shadowAt(x,z-R,t,gy))*.15);
    const dt=t-tSombra;
    if(tSombra<0||dt<0||dt>.5)sombraSuave=alvo;else sombraSuave+=(alvo-sombraSuave)*(1-Math.exp(-dt/1.2));
    tSombra=t;
    sunLight.intensity*=1-(1-sombraSuave)*(1-encoberto)*smooth(.04,.2,sunDir.y)*.6;   // (1-encoberto): o escurecimento do céu fechado já está em enquadrar
  }
  const luzNuvem={E:[0,0,0],tmp:[0,0,0]},corFriaCeu=new THREE.Color();
  function atualizarNuvens3D(raio,encoberto){
    const T=Env.t,m=Env.windMean(),vs=Env.config.cloudVisualMps/Env.config.windBaseMps;
    const primeiro=tNuvAnt<0,dt=nuvDt(T);
    Clouds.update(dt,Clouds.readClimate(),{snap:primeiro});   // clima atual (perfil, chuva, frente); cobertura/tipo suavizados no tempo (snap só na 1ª vez)
    Clouds.set({drift:Env.cloudDrift,driftT:T,vel:{x:m.x*vs,z:m.z*vs},sun:[sunDir.x,sunDir.y,sunDir.z],windDir:Env.config.windDirRad});
    const U=nuv3.uniforms,S=Clouds.state;
    U.uDrift.value.set(Env.cloudDrift.x,Env.cloudDrift.z);
    U.uWa.value.set(S.rain,S.frente,S.ox,S.oz);
    const yMax=(S.storming||S.frente<4450)?Clouds.CFG.yMaxStorm:Clouds.CFG.yMaxCalm;
    U.uWb.value.set(S.storming,S.fair,S.ci,yMax);U.uYmax.value=yMax;
    /* luz: a mesma do mundo (G2). Com Atmos: transmittance solar na altitude da camada + irradiância do céu; sem (?noatm=1): luz legada. */
    const E=luzNuvem.E;
    if(atm){
      Atmos.sunIrradiance(900,sunDir.y,E);
      const Es=atm.irradianciaCeu;U.uAmb.value.set(Es[0]/Math.PI,Es[1]/Math.PI,Es[2]/Math.PI);
      U.uExp.value=Atmos.autoExposure(sunDir.y);
    }else{
      const d=dayF*900;E[0]=sunLight.color.r*d;E[1]=sunLight.color.g*d;E[2]=sunLight.color.b*d;
      const a=18+60*dayF;U.uAmb.value.set(a*.75,a*.85,a);U.uExp.value=.04;
    }
    U.uSunE.value.set(E[0],E[1],E[2]);
    U.uFog.value.copy(scene.fog.color);
    U.uCover.value=encoberto;U.uFlash.value=raio;
    U.uGainAmb.value=.22+.55*nightF;U.uNight.value=nightF;   /* à noite o brilho do céu (airglow/lua) é a única luz: sem isto as nuvens ficam pretas contra o céu */
    nuv3.renderizar(T,false);
    sombraNuvens(T,encoberto);
  }
  let tNuvAnt=-1;
  function nuvDt(T){const d=tNuvAnt<0?0:T-tNuvAnt;tNuvAnt=T;return d>0&&d<1?d:0;}
  const vorticeFX={
    cloudNoise,centro:{value:new THREE.Vector3()},fase:{value:0},
    forca:{value:0},sobreAgua:{value:0},luz:{value:new THREE.Vector3()},corLuz:{value:new THREE.Color()},corAr:{value:new THREE.Color()}
  };
  const vortice=new THREE.Mesh(new THREE.BoxGeometry(320,620,320),new THREE.ShaderMaterial({
    uniforms:vorticeFX,transparent:true,depthWrite:false,
    vertexShader:`varying vec3 caixa;
      void main(){caixa=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`
      varying vec3 caixa;
      uniform vec3 centro,luz,corLuz,corAr;
      uniform float fase,forca,sobreAgua;
      uniform sampler2D cloudNoise;
      ${ruidoNuvemGLSL}
      vec2 density(vec3 p){
        float h=clamp((p.y+310.0)/620.0,0.0,1.0);
        vec2 bend=vec2(sin(h*5.1+fase*.28)*36.0*h,-22.0*h+sin(h*4.0-fase*.31)*25.0*h);
        vec2 axis=p.xz-bend;
        float turn=fase*(2.55-h*.72);
        mat2 spin=mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
        vec2 swirled=spin*axis;
        float radius=mix(16.0,112.0,pow(h,1.50));
        float coarse=cloudNoise3(vec3(swirled.x*.054,h*19.0,swirled.y*.054));
        float detail=cloudNoise3(vec3(swirled.x*.15+17.0,h*47.0-fase*.45,swirled.y*.15));
        float radial=length(axis)/radius;
        float angle=atan(axis.y,axis.x+.001)-turn;
        float pitch=angle+h*17.0;
        float arm=smoothstep(.14,.86,cos(pitch*2.0+coarse*.54));
        float filament=smoothstep(.69,.99,cos(pitch*4.0+.7+detail*.5));
        float wall=smoothstep(.33,.81,radial)*(1.0-smoothstep(.92,1.23,radial));
        float column=1.0-smoothstep(.57,1.04,radial);
        float mottled=smoothstep(.25,.70,coarse*.73+detail*.27);
        float profile=smoothstep(0.0,.026,h)*(1.0-smoothstep(.85,1.0,h));
        float skirt=smoothstep(5.0,18.0,length(axis))*(1.0-smoothstep(23.0,66.0,length(axis)))*(1.0-smoothstep(.015,.104,h));
        float spiral=smoothstep(.0,.91,cos(angle*3.0+radial*2.6+h*21.0));
        float band=wall*(arm*.86+filament*.14)*profile;
        float swirl=skirt*spiral;
        return vec2((column*mottled*profile*.29+band*(.47+.53*mottled)+swirl*.69)*forca,max(band,swirl));
      }
      void main(){
        vec3 eye=cameraPosition-centro;
        vec3 ray=normalize(caixa-eye);
        vec3 inv=1.0/(sign(ray+vec3(.0000001))*max(abs(ray),vec3(.00001)));
        vec3 ext=vec3(160.0,310.0,160.0);
        vec3 a=(-ext-eye)*inv,b=(ext-eye)*inv;
        vec3 lo=min(a,b),hi=max(a,b);
        float begin=max(0.0,max(lo.x,max(lo.y,lo.z)));
        float end=min(hi.x,min(hi.y,hi.z));
        if(end<=begin)discard;
        float stepSize=(end-begin)/40.0;
        float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        vec4 volume=vec4(0.0);
        for(int i=0;i<40;i++){
          vec3 p=eye+ray*(begin+(float(i)+mix(.28,.72,jitter))*stepSize);
          vec2 field=density(p);
          if(field.x<.012)continue;
          float shadow=density(p+luz*22.0).x;
          vec3 base=mix(vec3(.23,.18,.13),vec3(.34,.40,.44),sobreAgua);
          vec3 core=mix(base,vec3(.21,.25,.31),smoothstep(-305.0,-211.0,p.y));
          vec3 lit=core+corLuz*(.07+.20*exp(-shadow*3.0))+vec3(.18,.21,.24)*field.y;
          lit=mix(lit,corAr,smoothstep(380.0,2400.0,begin)*.56);
          float a=1.0-exp(-field.x*stepSize*.063);
          volume.rgb+=(1.0-volume.a)*a*lit;
          volume.a+=(1.0-volume.a)*a;
          if(volume.a>.99)break;
        }
        if(volume.a<.012)discard;
        gl_FragColor=vec4(volume.rgb/volume.a,volume.a);
      }`
  }));
  vortice.visible=false;
  vortice.renderOrder=-42;
  scene.add(vortice);
  const particulasVortice=128,poeiraGeo=new THREE.BufferGeometry();
  const poeiraPos=new THREE.BufferAttribute(new Float32Array(particulasVortice*3),3).setUsage(THREE.DynamicDrawUsage);
  const poeiraAlpha=new THREE.BufferAttribute(new Float32Array(particulasVortice),1).setUsage(THREE.DynamicDrawUsage);
  poeiraGeo.setAttribute('position',poeiraPos);
  poeiraGeo.setAttribute('densidade',poeiraAlpha);
  const poeiraVortice=new THREE.Points(poeiraGeo,new THREE.ShaderMaterial({
    uniforms:{cor:{value:new THREE.Color()}},transparent:true,depthWrite:false,
    vertexShader:`
      attribute float densidade;
      varying float alpha;
      void main(){
        vec4 view=modelViewMatrix*vec4(position,1.0);
        gl_Position=projectionMatrix*view;
        gl_PointSize=clamp((1900.0+densidade*5400.0)/max(12.0,-view.z),2.0,30.0);
        alpha=densidade;
      }`,
    fragmentShader:`
      uniform vec3 cor;
      varying float alpha;
      void main(){
        vec2 offset=gl_PointCoord*2.0-1.0;
        float puff=exp(-dot(offset,offset)*4.7)*(1.0-smoothstep(.63,1.0,length(offset)));
        gl_FragColor=vec4(cor,alpha*puff);
      }`
  }));
  poeiraVortice.visible=false;
  poeiraVortice.frustumCulled=false;
  poeiraVortice.renderOrder=-41;
  scene.add(poeiraVortice);
  const poeiraTerra=new THREE.Color(0xb19b80),poeiraAgua=new THREE.Color(0xbac8d0);
  const inicioVortice=new THREE.Vector2(),trajetoVortice=new THREE.Vector2();
  let tempoVortice=-Infinity;
  function iniciarTornado(){
    if(!SceneRuntime.city)return false;
    const olhar=camera.getWorldDirection(new THREE.Vector3());
    const d=Math.hypot(olhar.x,olhar.z);
    if(d<.01)olhar.set(0,0,-1);else{olhar.x/=d;olhar.z/=d;}
    inicioVortice.set(camera.position.x+olhar.x*350,camera.position.z+olhar.z*350);
    trajetoVortice.set(-olhar.z,olhar.x);
    tempoVortice=tempo;
    return true;
  }
  function pararTornado(){
    tempoVortice=-Infinity;
    vortice.visible=false;
    poeiraVortice.visible=false;
  }
  function atualizarTornado(raio){
    const idade=tempo-tempoVortice;
    vortice.visible=idade>=0&&idade<55;
    poeiraVortice.visible=vortice.visible;
    if(!vortice.visible)return;
    const x=inicioVortice.x+trajetoVortice.x*idade*2.45;
    const z=inicioVortice.y+trajetoVortice.y*idade*2.45;
    const solo=Hq(x,z),y=Math.max(WL,solo);
    vortice.position.set(x,y+310,z);
    vorticeFX.sobreAgua.value=1-smooth(WL-.5,WL+.5,solo);
    vorticeFX.centro.value.copy(vortice.position);
    vorticeFX.fase.value=idade;
    vorticeFX.forca.value=smooth(0,3.3,idade)*(1-smooth(45,55,idade));
    vorticeFX.luz.value.copy(sunDir);
    vorticeFX.luz.value.y=Math.max(.3,vorticeFX.luz.value.y);
    vorticeFX.luz.value.normalize();
    vorticeFX.corLuz.value.copy(sunLight.color).multiplyScalar(.35+.35*dayF+raio);
    vorticeFX.corAr.value.copy(scene.fog.color);
    poeiraVortice.position.set(x,y,z);
    poeiraVortice.material.uniforms.cor.value.copy(poeiraTerra).lerp(poeiraAgua,vorticeFX.sobreAgua.value);
    for(let i=0;i<particulasVortice;i++){
      const trilha=i%4,semente=((i*97)%131)/131;
      const progresso=(semente+idade*(.10+trilha*.011))%1;
      const altura=progresso*(trilha===3?222:88)+2;
      const h=altura/620;
      const giro=idade*(2.55-h*.72)-h*17+trilha*Math.PI*.5+Math.sin(semente*73)*.32;
      const raio=lerp(24+trilha*7,13+trilha*4,progresso)+(semente-.5)*13;
      poeiraPos.setXYZ(i,Math.cos(giro)*raio,altura,Math.sin(giro)*raio);
      const envelope=smooth(0,.20,progresso)*(1-smooth(.64,1,progresso));
      poeiraAlpha.setX(i,envelope*(.19+semente*.23)*vorticeFX.forca.value);
    }
    poeiraPos.needsUpdate=true;
    poeiraAlpha.needsUpdate=true;
  }
  const total=1250,sementes=new Float32Array(total*4);
  const sorteio=mulberry32(7163);
  for(let i=0;i<sementes.length;i++)sementes[i]=sorteio();
  const geo=new THREE.InstancedBufferGeometry();
  const quad=new THREE.PlaneGeometry(2,2);
  geo.index=quad.index;
  geo.setAttribute('position',quad.attributes.position);
  geo.setAttribute('seed',new THREE.InstancedBufferAttribute(sementes,4));
  geo.instanceCount=0;
  const chuvaFX={tempo:{value:0},intensidade:{value:0},vento:{value:new THREE.Vector2()},deriva:{value:new THREE.Vector2()},cor:{value:new THREE.Color()}};
  if(RAIN2_ON){chuvaFX.rainCover=rainMapU.cover;chuvaFX.rainOrg=rainMapU.org;}
  const vertexGotas=`
      uniform float tempo,intensidade;
      uniform vec2 vento,deriva;   // vento: m/s horizontal das gotas; deriva: deslocamento acumulado (Env)
      attribute vec4 seed;
      varying vec2 dropUV;
      varying float dropAlpha;
      void main(){
        vec3 velocity=vec3(vento.x,-mix(5.0,13.0,seed.w)*mix(.65,1.1,intensidade),vento.y);
        float gust=tempo*.8+seed.w*6.28;
        vec3 size=vec3(36.0,23.0,36.0);
        vec3 drift=vec3(deriva.x,velocity.y*tempo,deriva.y)+vec3(sin(gust)*intensidade*1.6,0.0,0.0);
        velocity.x+=cos(gust)*intensidade*1.28;
        vec3 local=mod(seed.xyz*size+drift-cameraPosition+size*.5,size)-size*.5;
        vec3 eye=(viewMatrix*vec4(cameraPosition+local,1.0)).xyz;
        vec3 streak=(viewMatrix*vec4(velocity,0.0)).xyz*(.019+.018*seed.w);
        vec2 axis=streak.xy/max(length(streak.xy),.0001);
        vec2 crossAxis=vec2(-axis.y,axis.x);
        eye+=streak*position.y*.5;
        eye.xy+=crossAxis*position.x*(.004+.009*seed.w)*mix(.72,1.15,intensidade);
        float edge=max(max(abs(local.x)/18.0,abs(local.y)/11.5),abs(local.z)/18.0);
        float range=length(local);
        dropAlpha=(1.0-smoothstep(.65,1.0,edge))*smoothstep(.9,4.0,range)*(1.0-smoothstep(10.0,28.0,range));
        dropAlpha*=mix(.22,.69,intensidade)*mix(.45,1.0,seed.w);
        dropUV=position.xy;
        gl_Position=projectionMatrix*vec4(eye,1.0);
      }`;
  /* G4: gota que cai dentro da pegada de um telhado e abaixo do topo dele não aparece (máscara de cobertura da janela; nearest, ~2 m) */
  const vertexGotas2=vertexGotas.replace('uniform vec2 vento,deriva;','precision highp sampler2D; uniform sampler2D rainCover; uniform vec3 rainOrg; uniform vec2 vento,deriva;')
    .replace('dropUV=position.xy;',`vec3 wdrop=cameraPosition+local;
        vec2 ruv=(wdrop.xz-rainOrg.xy)*rainOrg.z;
        float inWin=step(0.0,min(ruv.x,ruv.y))*step(max(ruv.x,ruv.y),1.0);
        vec4 cv=texture2D(rainCover,clamp(ruv,vec2(.002),vec2(.998)));
        float coverTop=((cv.r*255.0*256.0+cv.g*255.0)/65535.0)*1024.0-200.0;
        dropAlpha*=1.0-cv.b*inWin*(1.0-smoothstep(coverTop-.7,coverTop+.1,wdrop.y));
        dropUV=position.xy;`);
  const gotas=new THREE.Mesh(geo,new THREE.ShaderMaterial({
    uniforms:chuvaFX,transparent:true,depthWrite:false,side:THREE.DoubleSide,
    vertexShader:RAIN2_ON?vertexGotas2:vertexGotas,
    fragmentShader:`
      uniform vec3 cor;
      varying vec2 dropUV;
      varying float dropAlpha;
      void main(){
        float core=exp(-dropUV.x*dropUV.x*4.8);
        float tip=smoothstep(-1.0,-.70,dropUV.y)*(1.0-smoothstep(.1,1.0,dropUV.y));
        gl_FragColor=vec4(cor,dropAlpha*core*tip);
      }`
  }));
  gotas.visible=false;gotas.frustumCulled=false;gotas.renderOrder=9;scene.add(gotas);
  /* ---------- G4: ligação do jogo com Rain (sem efeito com ?norain2=1) ---------- */
  const rainE=[0,0,0];
  const rain2=RAIN2_ON?(()=>{
    const n=Rain.WIN,metade=n*Rain.CELL/2,wetTex=rainMapU.wet.value,covTex=rainMapU.cover.value,wetBuf=wetTex.image.data,covBuf=covTex.image.data;
    const est={ox:1e9,oz:1e9,t:-1,assin:null,assinT:-9,sujo:false,tS:0,acc:0,slot:0,pack:0,spawns:0};
    const rnd=mulberry32(4419),zen=new THREE.Color(.40,.58,.92),branco=new THREE.Color(1,1,1);
    /* respingos por contato: piscina de N instâncias (posição, instante de nascimento; tamanho e opacidade) desenhada em 2 malhas que dividem os dados: anel no chão e coroa de gotículas */
    const N=224,VIDA=.55,sp=new Float32Array(N*4),sz=new Float32Array(N*2);
    for(let i=0;i<N;i++)sp[i*4+3]=-1e9;
    const g=new THREE.InstancedBufferGeometry(),q=new THREE.PlaneGeometry(2,2);
    g.index=q.index;g.setAttribute('position',q.attributes.position);
    const aSp=new THREE.InstancedBufferAttribute(sp,4).setUsage(THREE.DynamicDrawUsage),aSz=new THREE.InstancedBufferAttribute(sz,2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('sp',aSp);g.setAttribute('sz',aSz);g.instanceCount=N;
    const U={tempo:{value:0},cor:{value:new THREE.Color()}};
    const cab='attribute vec4 sp; attribute vec2 sz; uniform float tempo; varying vec2 vUv; varying float vA;\n';
    const mat=(vs,fs)=>new THREE.ShaderMaterial({uniforms:U,vertexShader:cab+vs,fragmentShader:'uniform vec3 cor; varying vec2 vUv; varying float vA;\n'+fs,transparent:true,depthWrite:false});
    const anel=new THREE.Mesh(g,mat(`void main(){
        float age=(tempo-sp.w)/${VIDA.toFixed(2)};
        if(age<0.0||age>1.0){gl_Position=vec4(2.0,2.0,2.0,1.0);vUv=vec2(0.0);vA=0.0;return;}
        float R=sz.x*(.30+age*1.1);
        gl_Position=projectionMatrix*viewMatrix*vec4(sp.x+position.x*R,sp.y+.012,sp.z+position.y*R,1.0);
        vUv=position.xy;vA=(1.0-age)*(1.0-age)*sz.y;
      }`,`void main(){float r=length(vUv);gl_FragColor=vec4(cor,vA*smoothstep(.55,.8,r)*(1.0-smoothstep(.8,1.0,r))*.75);}`));
    const coroa=new THREE.Mesh(g,mat(`void main(){
        float age=(tempo-sp.w)/${VIDA.toFixed(2)};
        if(age<0.0||age>1.0){gl_Position=vec4(2.0,2.0,2.0,1.0);vUv=vec2(0.0);vA=0.0;return;}
        vec3 toC=normalize(vec3(cameraPosition.x-sp.x,0.0,cameraPosition.z-sp.z)+vec3(1e-4,0.0,0.0));
        vec3 rt=vec3(-toC.z,0.0,toC.x);
        float up=position.y*.5+.5,hgt=sz.x*(.9+.9*sin(age*3.1416));
        gl_Position=projectionMatrix*viewMatrix*vec4(sp.xyz+rt*position.x*sz.x*.55+vec3(0.0,up*hgt+.012,0.0),1.0);
        vUv=vec2(position.x,up);vA=(1.0-age)*(1.0-smoothstep(.45,1.0,age))*sz.y;
      }`,`void main(){float f=exp(-vUv.x*vUv.x*7.0)*(1.0-vUv.y)*smoothstep(.0,.12,vUv.y);gl_FragColor=vec4(cor,vA*f*.85);}`));
    for(const m of [anel,coroa]){m.frustumCulled=false;m.renderOrder=10;m.visible=false;scene.add(m);}
    return {est,U,anel,coroa,N,VIDA,aSp,aSz,sp,sz,rnd,zen,branco,n,metade,wetTex,covTex,wetBuf,covBuf};
  })():null;
  function rain2Ambiente(){
    const p=camera.position,smp=Env.sample(p.x,p.z,Env.t),m=Env.windMean();
    let sun;
    if(atm&&typeof Atmos!=='undefined'){Atmos.sunIrradiance(Math.min(2000,Math.max(0,p.y-WL)),sunDir.y,rainE);sun=clamp(Math.max(rainE[0],rainE[1],rainE[2])/atm.ref.sunMax,0,1);}
    else sun=smooth(0,.6,sunDir.y);
    const cob=Math.max(chuva,(1-smooth(-900,1700,distanciaFrente))*.43);
    Rain.setEnv({sun01:sun*(1-.8*cob),windMps:m.speed,humidity:smp.humidity,tempC:smp.temperatureC});   // secagem: irradiância solar (Atmos) x nuvens, vento (Env), umidade e temperatura (Env.sample)
  }
  function rain2Avanca(dt){
    Rain.setFocus(camera.position.x,camera.position.z);
    r2Ambiente-=dt;
    if(r2Ambiente<=0){r2Ambiente=.5;rain2Ambiente();}
    Rain.advance(dt);
  }
  /* depois da câmera final do quadro: janela de texturas, uniformes e respingos */
  function rain2Quadro(raio){
    const R=rain2,est=R.est,p=camera.position,n=R.n;
    const ox=Math.floor((p.x-R.metade)/16)*16,oz=Math.floor((p.z-R.metade)/16)*16,moveu=ox!==est.ox||oz!==est.oz;
    if(est.assinT<0||tempo-est.assinT>=2||tempo<est.assinT){   // objetos colocados/movidos/apagados: refaz a exposição
      est.assinT=tempo;const sg=Rain.coverSignature(p.x,p.z);
      if(est.assin!==null&&sg!==est.assin){Rain.refreshCover();est.sujo=true;}
      est.assin=sg;
    }
    if(moveu||est.sujo||tempo-est.t>=.3||tempo<est.t){
      const info=Rain.pack(ox,oz,n,R.wetBuf,R.covBuf);
      R.wetTex.needsUpdate=true;R.covTex.needsUpdate=true;est.pack++;
      est.ox=ox;est.oz=oz;est.t=tempo;est.sujo=false;
      Rain.regional(Math.max(umidadeReg,info.mean),false);   // blocos novos nascem tão molhados quanto a vizinhança (e não menos que o integrador legado)
      rainMapU.org.value.set(ox,oz,1/(n*Rain.CELL));rainMapU.any.value=info.any;rainMapU.far.value=info.mean;rainMapU.on.value=1;
    }
    rainMapU.time.value=tempo;rainMapU.rainy.value=chuva;
    if(typeof vehicleWetFrame==='function')vehicleWetFrame(tempo,chuva);   // item 12 (parte B): molhado dos veículos (vehicle-look.js)
    rainMapU.sky.value.copy(scene.fog.color).lerp(R.zen,.32*dayF*(1-chuva)).addScalar(raio*.25);
    /* respingos: só ao redor da câmera, só em célula exposta, no chão (ou no nível d'água), maiores em poça */
    const vis=chuva>.04;R.anel.visible=R.coroa.visible=vis;R.U.tempo.value=tempo;
    if(!vis)return;
    R.U.cor.value.copy(rainMapU.sky.value).lerp(R.branco,.5);
    const dts=Math.min(.1,Math.max(0,tempo-est.tS));est.tS=tempo;
    if(dts>0){
      const quer=380*Math.pow(chuva,1.3)*dts+est.acc,k=Math.floor(quer);est.acc=quer-k;
      const sp=R.sp,sz=R.sz,rnd=R.rnd;
      for(let i=0;i<k;i++){
        const ang=rnd()*6.2832,rad=1.4+11*Math.pow(rnd(),.7),x=p.x+Math.cos(ang)*rad,z=p.z+Math.sin(ang)*rad;
        if(Rain.exposedAt(x,z)<.6)continue;
        const h=Hq(x,z),agua=h<WL-.04;
        const y=agua?WL:(typeof carGroundHeight==='function'?carGroundHeight(x,z):h),pud=agua?1:Rain.puddleAt(x,z);
        const e=est.slot=(est.slot+1)%R.N;
        sp[e*4]=x;sp[e*4+1]=y;sp[e*4+2]=z;sp[e*4+3]=tempo;
        sz[e*2]=(.10+.10*rnd())*(1+.7*pud+.35*(agua?1:0));sz[e*2+1]=(.45+.55*rnd())*(.55+.45*Math.min(1,chuva*1.4));est.spawns++;
      }
      if(k){R.aSp.needsUpdate=true;R.aSz.needsUpdate=true;}
    }
  }
  function avanca(dt){
    if(!SceneRuntime.city)return;
    tempo+=dt;duracao+=dt;
    const proximo=modos[(indice+1)%modos.length];
    if(modo==='auto'&&proximo.id==='tempestade'&&duracao>=modos[indice].duracao-20&&distanciaFrente>=4499){
      distanciaFrente=3450;
      origemFrente.set(camera.position.x,camera.position.z);
    }
    if(modo==='auto'&&duracao>=modos[indice].duracao){duracao=0;indice=(indice+1)%modos.length;espera=2;}
    const alvo=modos[indice];
    if(modo!=='manual'){
      const distanciaHora=(alvo.hora-hour+36)%24-12;
      hour=(hour+distanciaHora*(1-Math.exp(-dt*.32))+24)%24;
    }
    if(alvo.id==='tempestade'||(modo==='auto'&&proximo.id==='tempestade'&&distanciaFrente<4499))
      distanciaFrente=Math.max(-1700,distanciaFrente-dt*146);
    else distanciaFrente=lerp(distanciaFrente,4500,1-Math.exp(-dt*.11));
    /* G4 (auditoria #6): a chuva da tempestade passa a seguir a POSIÇÃO da câmera em relação à frente (a mesma geometria de Env.sample e do bank() das nuvens), não só a distância à origem fixada no disparo */
    const chuvaAlvo=alvo.id==='tempestade' ? 1-smooth(-520,460,distanciaFrente-(RAIN2_ON?(camera.position.x-origemFrente.x)*.81-(camera.position.z-origemFrente.y)*.586:0)) : alvo.chuva;
    chuva=lerp(chuva,chuvaAlvo,1-Math.exp(-dt*.57));
    if(RAIN2_ON){
      /* umidadeSolo vira o escalar de compatibilidade do modelo novo: molhado local na posição da câmera (Rain), suavizado; o integrador legado continua em umidadeReg e semeia blocos novos */
      umidadeReg=lerp(umidadeReg,chuva,1-Math.exp(-dt*(chuva>umidadeReg?.35:1/22)));
      let wLocal=Rain.wetnessAt(camera.position.x,camera.position.z);
      /* G6: a faixa molhada da costa (alimentada pela lâmina da SWE) é LOCAL: com a câmera sobre ela o escalar global não pode molhar o mundo todo; limita ao molhado médio da janela / regional */
      if(typeof SHORE_ON!=='undefined'&&SHORE_ON&&Shore.active)wLocal=Math.min(wLocal,Math.max(rainMapU.far.value,umidadeReg));
      umidadeSolo=lerp(umidadeSolo,wLocal,1-Math.exp(-dt*4));
    }else umidadeSolo=lerp(umidadeSolo,chuva,1-Math.exp(-dt*(chuva>umidadeSolo?.35:1/22)));
    if(alvo.id==='tempestade'&&chuva>.58&&(espera-=dt)<=0){
      espera=7+sementes[Math.floor(tempo)%sementes.length]*11;
      if(RAIN2_ON){const ev=Rain.lightning(Env.t,chuva);if(ev){flash=.42;flashK=ev.flash01;}}   /* raio com distância: clarão escalado e trovão atrasado em dist/343 s (Rain.popThunder -> sfx.js); limite de raios por minuto */
      else flash=.42;
    }
    flash=Math.max(0,flash-dt);
    if(RAIN2_ON)rain2Avanca(dt);
  }
  function atualizarNuvens(segundos, raio=0, encoberto=0){
    if(!SceneRuntime.city)return;
    if(nuv3){   /* G3: ray marching 3D em textura própria; as nuvens do G2 (abaixo) ficam escondidas, intactas, atrás do flag */
      nuvens.visible=false;nuv3.comp.visible=true;atualizarNuvens3D(raio,encoberto);return;
    }
    nuvens.visible=true;
    nuvens.position.copy(camera.position);
    uniforme.tempo.value=segundos;uniforme.derivaNuvem.value.set(Env.cloudDrift.x,Env.cloudDrift.z);
    uniforme.chuva.value=chuva;
    uniforme.frente.value=distanciaFrente;
    uniforme.claridade.value=.13+.87*dayF;
    uniforme.flash.value=raio;
    uniforme.luz.value.copy(sunDir);
    uniforme.corLuz.value.copy(sunLight.color);
  }
  const neblina={densidade:0,altura:0,cor:new THREE.Color()};
  const tomManha=new THREE.Color(0xbac8c9),tomNoite=new THREE.Color(0x526780);
  function atualizarNeblina() {
    const manha=smooth(4.2,5.7,hour)*(1-smooth(7,9.5,hour));
    const noite=Math.max(smooth(19.2,22.8,hour),1-smooth(2.5,5.4,hour));
    const {x,y,z}=camera.position;
    const solo=Hq(x,z);
    const vizinhanca=(Hq(x-65,z)+Hq(x+65,z)+Hq(x,z-65)+Hq(x,z+65))*.25;
    const vale=smooth(-8,14,vizinhanca-solo);
    const margem=1-smooth(1,22,solo-WL);
    const umidade=Math.max(umidadeSolo*.8,margem*.65,vale*.6);
    neblina.densidade=SceneRuntime.city ? Math.max(manha*.009,noite*.0058)*(.72+umidade*.55)*(1-chuva*.65) : 0;
    neblina.altura=Math.min(y+3,Math.max(WL,solo)+3+vale*6);
    neblina.cor.copy(tomManha).lerp(tomNoite,nightF*.86).lerp(scene.fog.color,chuva*.28);
    /* névoa de altura do fog por material (post.js FOGDIR): base fraca sempre ligada + a densidade da neblina do clima; some com ?noatm=1 (FOGDIR.uniforms===null) */
    if(typeof FOGDIR!=='undefined'&&FOGDIR.uniforms){
      const f=FOGDIR.uniforms;
      f.uFdHeightK.value=SceneRuntime.city?(FOGDIR.heightK+neblina.densidade*FOGDIR.heightMist)*(1-chuva*.3):0;
      f.uFdHeightBase.value=neblina.altura;f.uFdHeightFall.value=FOGDIR.heightFall;
    }
  }
  function enquadrar(){
    if(!SceneRuntime.city)return;
    if(atm)atm.deslocamento();   /* G2: tinta extra aplicada por fora (pântano) antes do clima */
    const raio=(flash>.33?1:flash>.23?.16:flash>.13?.68:flash*2)*(RAIN2_ON?flashK:1);
    const sombraFrente=(1-smooth(-900,1700,distanciaFrente))*.43;
    const encoberto=Math.max(chuva,sombraFrente);
    scene.fog.near*=1-.51*chuva;scene.fog.far*=1-.57*chuva;
    const visibilidade=HorizonteVale.relevo?(1-smooth(.06,.58,chuva))*smooth(.25,.78,dayF):0;
    scene.fog.near+=DRAW.cur.fogNear*visibilidade;   /* DRAW (util.js): baixo = 190/1000 (antes); padrão/alto = serras e árvores a 3–6 km em bom tempo, a névoa do G2 faz a fusão */
    scene.fog.far+=DRAW.cur.fogFar*visibilidade;
    if(typeof FOGDIR!=='undefined'&&FOGDIR.uniforms)FOGDIR.uniforms.uFdHorizonte.value=visibilidade;
    scene.background.lerp(cinza,encoberto*.86).addScalar(raio*.12);
    scene.fog.color.lerp(cinza,encoberto*.86).addScalar(raio*.12);
    if(atm)atm.cobertura(encoberto*.86,raio*.12);   /* o domo recebe a mesma mistura de clima que o fog/background */
    sunLight.intensity=sunLight.intensity*(1-.81*encoberto)+raio*1.9;
    hemi.intensity=hemi.intensity*(1-.38*encoberto)+raio*.45;
    if(RAIN2_ON&&encoberto>.01){   /* retoque G4: luz de céu coberto: o que sobra do sol direto e o hemisférico ganham o tom azul-cinza do horizonte (o chão em tempestade não fica neutro/marrom) */
      const m=Math.max(scene.fog.color.r,scene.fog.color.g,scene.fog.color.b,1e-3);
      corFriaCeu.setRGB(Math.pow(scene.fog.color.r/m,1.2),Math.pow(scene.fog.color.g/m,1.1),scene.fog.color.b/m);
      sunLight.color.lerp(corFriaCeu,Math.min(1,encoberto*1.1)*.85);
      if(atm)hemi.color.lerp(corFriaCeu,encoberto*.7);   // (sem Atmos o hemi.color não é recalculado por quadro: não acumular)
    }
    waterMat.color.copy(aguaDia).lerp(aguaChuva,chuva);
    sunMesh.visible=sunMesh.visible&&chuva<.55;moonMesh.visible=moonMesh.visible&&chuva<.55;
    atualizarNuvens(tempo,raio,encoberto);
    atualizarTornado(raio);
    atualizarNeblina();
    umidadeVisual.valor.value=umidadeSolo;
    umidadeVisual.chuva.value=chuva;
    umidadeVisual.tempo.value=tempo;
    if(RAIN2_ON)rain2Quadro(raio);
    gotas.visible=chuva>.025;
    geo.instanceCount=Math.round(total*chuva**.8);
    chuvaFX.tempo.value=tempo;
    {const vm=Env.windMean(),k=Env.config.rainVisualGain;chuvaFX.vento.value.set(vm.x*k,vm.z*k);chuvaFX.deriva.value.set(Env.rainDrift.x,Env.rainDrift.z);}
    chuvaFX.intensidade.value=chuva;
    chuvaFX.cor.value.copy(scene.fog.color).lerp(cinza,.25).lerp(sunLight.color,.26+raio*.45);
  }
  /* fixarHora: congela o relógio em `h` sem mexer em perfil/frente/chuva (o modo 'auto' não desfaz depois). */
  function fixarHora(h){modo='manual';hour=clamp(Number(h)||0,0,24)%24;}
  /* Persistência (save do jogo, world-save.js). selecionar() não serve para restaurar: no 'auto' ele perderia a hora e viraria perfil fixo, e semearia a água do chão (Rain.regional).
     exportar: estado completo do clima; restaurar: valida tudo antes de tocar o estado (false = nada mudou). Campos além de modo/estado/hora são opcionais. */
  function exportar(){return {modo,estado:modos[indice].id,hora:hour,duracao,chuva,umidadeSolo,umidadeReg,frente:distanciaFrente,origem:[origemFrente.x,origemFrente.y]};}
  function restaurar(o){
    if(!o||typeof o!=='object')return false;
    const perfil=modos.findIndex(m=>m.id===o.estado),fin=Number.isFinite,opc=(v,d)=>v===undefined?d:v;
    if(perfil<0||!(o.modo==='auto'||o.modo==='manual'||modos.some(m=>m.id===o.modo)))return false;
    const alvo=modos[perfil],og=o.origem===undefined?[undefined,undefined]:Array.isArray(o.origem)&&o.origem.length===2?o.origem:[NaN,NaN],ox=og[0],oz=og[1];
    const dur=opc(o.duracao,0),ch=opc(o.chuva,alvo.chuva),us=opc(o.umidadeSolo,alvo.chuva),ur=opc(o.umidadeReg,alvo.chuva),fr=opc(o.frente,alvo.id==='tempestade'?-1700:4500),px=opc(ox,camera.position.x),pz=opc(oz,camera.position.z);
    if(![o.hora,dur,ch,us,ur,fr,px,pz].every(v=>typeof v==='number'&&fin(v)))return false;
    modo=o.modo;indice=perfil;duracao=clamp(dur,0,1e5);hour=((o.hora%24)+24)%24;
    chuva=clamp(ch,0,1);umidadeSolo=clamp(us,0,1);umidadeReg=clamp(ur,0,1);distanciaFrente=clamp(fr,-1700,4500);origemFrente.set(px,pz);espera=2;flash=0;
    return true;
  }
  /* NOTA (auditoria #6, NÃO corrigido): chuvaAlvo da tempestade usa só `distanciaFrente` (relativo à origemFrente fixada no disparo),
     não a posição atual da câmera: depois de disparar a frente, a chuva no jogador e a nuvem (bank) podem divergir. Env.sample usa a posição real. */
  return {avanca,enquadrar,selecionar,fixarHora,exportar,restaurar,get cinza(){return cinza;},get origemFrente(){return origemFrente;},iniciarTornado,pararTornado,neblina,get modo(){return modo;},get estado(){return modos[indice].id;},get frente(){return distanciaFrente;},get intensidade(){return chuva;},get umidadeSolo(){return umidadeSolo;},get nuvens3d(){return nuv3;},get sombraSolo(){return sombraSuave;},get rain2(){return rain2;},get umidadeRegional(){return umidadeReg;},
    /* dispara um raio agora (testes/capturas); com Rain devolve o evento {dist,tHear,flash01...} ou null se o limite de raios por minuto negar */
    relampago(){if(RAIN2_ON){const ev=Rain.lightning(Env.t,1);if(ev){flash=.42;flashK=ev.flash01;}return ev;}flash=.42;return null;}};
})();
const sunDir=new THREE.Vector3(),skyCol=new THREE.Color(),cDay=new THREE.Color(0x7cc4ff),cDusk=new THREE.Color(0xff8a5c),cNight=new THREE.Color(0x060a1c);
const headMat=new THREE.MeshStandardMaterial({color:0xffffff,emissive:0xfff2c0,emissiveIntensity:0.2});
const tailMat=new THREE.MeshStandardMaterial({color:0x550000,emissive:0xff1010,emissiveIntensity:0.4});
/* ============================ G2 — ATMOSFERA FÍSICA (atmosphere.js) ============================
   Liga o núcleo `Atmos` ao jogo. `?noatm=1` (ou Atmos/float-linear indisponíveis) => ATM_ON=false e tudo abaixo vira no-op: o céu antigo
   (cor plana por lerp, mais o código legado dentro de updateSky) continua EXATAMENTE como era.
   - Um domo (esfera BackSide em volta da câmera, renderOrder -100, sem depth) lê uma LUT 2D de radiância do céu (azimute relativo ao sol × elevação),
     calculada na CPU por `Atmos.skyLutRows` em fatias (16 linhas/quadro) só quando o sol/altitude mudam, e a converte para exibição (ACES+sRGB, como post.js).
   - scene.background e fog.color continuam sendo UMA Color igual (foliage-lib updateFarCull exige isso): a radiância do horizonte (elevação 0,5°) na direção
     para onde a câmera olha, então terreno distante e domo casam no horizonte. Luz do mundo = mesma direção solar (`sunDir`) do domo.
   - Luz direta: transmittance do sol (cor e intensidade); hemisférica: irradiância do céu (LUT). Calibradas para casar com a intensidade legada ao meio-dia.
   - O clima (cinza/chuva/relâmpago) continua multiplicando por cima, via atm.cobertura (enquadrar) — a densidade não é contada duas vezes. */
const moonDir=new THREE.Vector3(0,-1,0);   /* direção da lua (main.js/editor posicionam moonMesh com ela); sem atmosfera = oposta ao sol, como antes */
let skyDome=null;
const ATM_ON=(()=>{
  if(typeof Atmos==='undefined'||/[?&]noatm=1/.test(location.search))return false;
  try{return !!(renderer&&renderer.getContext().getExtension('OES_texture_float_linear'));}catch(e){return false;}
})();
const atm=ATM_ON?(()=>{
  const W=32,H=64,STEPS=16,LINHAS=16,GAMA_LUZ=.55,ELEV_FOG=[.0087,.0524,.1396],PESO_ELEV=[.25,.4,.35],PESO_FOG=[.15,.2,.3,.2,.15];
  const trabalho=new Float32Array(W*H*4),dados=new Float32Array(W*H*4);
  const tex=new THREE.DataTexture(dados,W,H,THREE.RGBAFormat,THREE.FloatType);
  tex.minFilter=tex.magFilter=THREE.LinearFilter;tex.wrapS=tex.wrapT=THREE.ClampToEdgeWrapping;tex.generateMipmaps=false;tex.needsUpdate=true;
  const E=[0,0,0],Es=[0,0,0],Lh=[0,0,0],tmp=[0,0,0],sunA=[0,0,0],lunaA=[0,0,0];
  const job={linha:H,sinSol:0,alt:0},viva={sinSol:9,alt:-1e9};
  const ref={sunMax:1,skyLum:1};
  const U={uSky:{value:tex},uSun:{value:new THREE.Vector3(0,1,0)},uExp:{value:Atmos.EXPOSURE},uCinza:{value:new THREE.Color()},uCover:{value:0},uRaio:{value:0},uShift:{value:new THREE.Color(0,0,0)}};
  skyDome=new THREE.Mesh(new THREE.SphereGeometry(2600,32,16),new THREE.ShaderMaterial({
    uniforms:U,side:THREE.BackSide,depthTest:false,depthWrite:false,fog:false,
    vertexShader:'varying vec3 vDir; void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`
      varying vec3 vDir;
      uniform sampler2D uSky;
      uniform vec3 uSun,uCinza,uShift;
      uniform float uExp,uCover,uRaio;
      vec3 aces(vec3 x){x=max(x,vec3(0.));return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);}
      vec3 srgb(vec3 x){return mix(x*12.92,1.055*pow(x,vec3(1./2.4))-.055,step(.0031308,x));}
      void main(){
        vec3 d=normalize(vDir);
        float e=asin(clamp(d.y,0.,1.));                         // abaixo do horizonte: radiância do horizonte
        vec2 hv=d.xz,hs=normalize(uSun.xz);
        float lh=length(hv),cphi=lh>1e-4?clamp(dot(hv/lh,hs),-1.,1.):1.;
        vec2 uv=vec2(sqrt(acos(cphi)/3.14159265),sqrt(e/1.5707963));
        vec3 cL=texture2D(uSky,uv).rgb*uExp,d0=srgb(aces(cL)),c=d0+uShift;
        #ifdef FD_LINEAR
        /* modo linear: o domo emite radiância linear exposta (o passe final faz ACES+sRGB). Dentro da faixa do ACES é a conversão inversa da exibição de sempre;
           o que o ACES cortaria (brilho do sol, HDR) sobrevive como excesso — é ele que alimenta o bloom e o rolloff do passe final. */
        gl_FragColor=vec4(fdUnDisp(mix(c,uCinza,uCover)+uRaio)+min(max(cL-fdUnDisp(d0)*1.03,0.),vec3(60.))*(1.-uCover),1.);
        #else
        gl_FragColor=vec4(mix(c,uCinza,uCover)+uRaio,1.);
        #endif
      }`
  }));
  /* FOG DIRECIONAL POR PIXEL: a cor da névoa deixa de ser UMA cor por quadro e passa a ser, por pixel, a radiância do céu NA DIREÇÃO DE VISÃO
     (elevação do raio limitada a 0,5°–6°, azimute relativo ao sol), lida da MESMA LUT do domo e convertida igual (exposição + ACES + sRGB + uShift + clima),
     então colinas enevoadas com o sol baixo ganham o brilho/tom do céu atrás delas em vez de silhuetas lisas. Implementação: chunks fog_* do THREE r128
     sobrescritos (varying fogDir = direção de visão em mundo; fog_fragment mistura a cor direcional) + uniforms COMPARTILHADOS com o domo (mesmos objetos {value}),
     injetados em todo material com fog pelo hook de onBeforeCompile de post.js (FOGDIR). Quem não recebe os uniforms (uFdAmt=0) cai no fogColor normal.
     A cor direcional entra como DELTA sobre a cor média do quadro (uFdRef = scene.fog.color no fim de atm.cobertura/atualizar): fogColor + (dir - ref)*amt.
     Assim tintas aplicadas depois (nado em camera.js, neblina baixa do postRender com POST desligado) continuam funcionando, e sem delta (dir==ref) é a cor antiga.
     Com ?noatm=1 / sem a LUT este bloco nem roda. Ajustes: FOGDIR.uniforms.uFdAmt.value (0..1; 0 = névoa de uma cor só). */
  const FD_N=14,FD_ELEV=.0349;   /* tabela do fog: FD_N azimutes relativos ao sol, phi_i = PI*(i/(FD_N-1))^2 (denso perto do sol), elevação fixa de 2° */
  const tabFd=Array.from({length:FD_N},()=>new THREE.Vector3()),lumFd=[0,0,0],dispFd=[0,0,0];
  const tabHdr=Array.from({length:FD_N},()=>new THREE.Vector3());
  const FD={uFdTab:{value:tabFd},uFdHdr:{value:tabHdr},uFdSun:U.uSun,uFdCinza:U.uCinza,uFdCover:U.uCover,uFdRaio:U.uRaio,uFdShift:U.uShift,uFdRef:{value:new THREE.Color()},uFdAmt:{value:1},
    uFdHeightK:{value:0},uFdHeightBase:{value:0},uFdHeightFall:{value:FOGDIR.heightFall},uFdHorizonte:{value:0}};
  if(typeof FOGDIR!=='undefined'&&THREE.ShaderChunk&&THREE.ShaderChunk.fog_fragment&&/fogDepth/.test(THREE.ShaderChunk.fog_fragment)){
    const SC=THREE.ShaderChunk;
    SC.fog_pars_vertex='#ifdef USE_FOG\n\tvarying float fogDepth;\n\tvarying vec3 fogDir;\n#endif';
    SC.fog_vertex='#ifdef USE_FOG\n\tfogDepth = - mvPosition.z;\n\tfogDir = mvPosition.xyz * mat3( viewMatrix );\n#endif';   /* v * M == transpose(M) * v: vista -> mundo (sem transpose(), que não existe em WebGL1) */
    SC.fog_pars_fragment=`#ifdef USE_FOG
	uniform vec3 fogColor;
	varying float fogDepth;
	varying vec3 fogDir;
	#ifdef FOG_EXP2
		uniform float fogDensity;
	#else
		uniform float fogNear;
		uniform float fogFar;
	#endif
	#define FD_N ${FD_N}
	uniform vec3 uFdTab[ FD_N ];
	#ifdef FD_LINEAR
		uniform vec3 uFdHdr[ FD_N ];
	#endif
	uniform vec3 uFdSun, uFdCinza, uFdShift, uFdRef;
	uniform float uFdCover, uFdRaio, uFdAmt, uFdHeightK, uFdHeightBase, uFdHeightFall, uFdHorizonte;
	vec3 fdColor( vec3 d, out vec3 exc ){   // cor do céu na direção de visão: interpolação linear na tabela de azimutes (u = sqrt(azimute rel. ao sol / PI), mesma convenção da LUT/domo); sem textura
		vec2 hv = d.xz, hs = normalize( uFdSun.xz );
		float lh = length( hv ), cphi = lh > 1e-4 ? clamp( dot( hv / lh, hs ), -1.0, 1.0 ) : 1.0;
		float u = sqrt( acos( cphi ) / 3.14159265 ) * float( FD_N - 1 );
		vec3 c = vec3( 0.0 ); exc = vec3( 0.0 );
		for ( int i = 0; i < FD_N; i ++ ) {
			float w = max( 1.0 - abs( u - float( i ) ), 0.0 );
			c += uFdTab[ i ] * w;
			#ifdef FD_LINEAR
				exc += uFdHdr[ i ] * w;
			#endif
		}
		c += uFdShift;
		return mix( c, uFdCinza, uFdCover ) + uFdRaio;
	}
#endif`;
    SC.fog_fragment=`#ifdef USE_FOG
	#ifdef FOG_EXP2
		float fogFactor = 1.0 - exp( - fogDensity * fogDensity * fogDepth * fogDepth );
	#else
		float fogFactor = smoothstep( fogNear, fogFar, fogDepth );
		// Preserva o contraste das serras até perto do limite de corte.
		float fundo = fogNear + ( fogFar - fogNear ) * 0.77;
		float fogHorizonte = fogFactor * 0.42 + smoothstep( fundo, fogFar, fogDepth ) * 0.58;
		fogFactor = mix( fogFactor, fogHorizonte, uFdHorizonte * smoothstep( 1200.0, 1850.0, fogFar ) );
	#endif
	if ( uFdHeightK > 0.0 ) {   // névoa de altura exponencial: densidade K*exp(-fall*(h-base)) integrada no raio câmera->fragmento (fogDir = vetor em mundo)
		float fdL = length( fogDir ), fdH0 = max( cameraPosition.y - uFdHeightBase, -40.0 ), fdX = clamp( uFdHeightFall * fogDir.y, -20.0, 20.0 );
		float fdF = abs( fdX ) < 0.001 ? 1.0 : ( 1.0 - exp( - fdX ) ) / fdX;
		fogFactor = 1.0 - ( 1.0 - fogFactor ) * exp( - uFdHeightK * fdL * exp( - uFdHeightFall * fdH0 ) * fdF );
	}
	vec3 fdFogColor = fogColor, fdExc = vec3( 0.0 );
	if ( uFdAmt > 0.0 ) fdFogColor = max( fogColor + ( fdColor( normalize( fogDir ), fdExc ) - uFdRef ) * uFdAmt, vec3( 0.0 ) );
	#ifdef FD_LINEAR
		fdFogColor = fdUnDisp( fdFogColor ) + fdExc * ( 1.0 - uFdCover ) * uFdAmt;   // névoa em radiância linear exposta; o excesso HDR (perto do sol) casa com o domo
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fdFogColor, fogFactor );
#endif`;
    FOGDIR.uniforms=FD;FOGDIR.on=true;
  }
  skyDome.material.userData.fdLinear=true;   /* o domo trata o modo linear sozinho (FD_LINEAR no próprio shader) */
  skyDome.renderOrder=-100;   /* primeiro dos opacos, sem depth (testado: desenhá-lo por último com depth test saiu ~0,3 ms mais lento); raio 2600 < far 2800 */
  skyDome.frustumCulled=false;scene.add(skyDome);
  /* lua com fase: esfera sombreada pelo sol (terminador), entre as estrelas (-60) e as nuvens (-50) */
  moonMesh.material=new THREE.ShaderMaterial({
    uniforms:{uSun:{value:new THREE.Vector3(0,1,0)},uTint:{value:new THREE.Color(.875,.91,1)},uOpacity:{value:1}},transparent:true,depthWrite:false,fog:false,
    vertexShader:'varying vec3 vN; void main(){vN=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec3 vN; uniform vec3 uSun,uTint; uniform float uOpacity;
      void main(){float lit=smoothstep(-.03,.10,dot(normalize(vN),uSun));gl_FragColor=vec4(uTint*(.07+.93*lit),uOpacity);}`
  });
  moonMesh.renderOrder=-55;
  /* referência: ao meio-dia (hora 12) a luz direta vale 1,15 e a hemisférica 0,18+0,5 (valores legados) */
  Atmos.sunDirection(12,sunA);Atmos.sunIrradiance(0,sunA[1],E);ref.sunMax=Math.max(E[0],E[1],E[2]);
  Atmos.skyLutRows(trabalho,W,H,0,sunA[1],STEPS,0,H);Atmos.skyIrradiance(trabalho,W,H,Es);ref.skyLum=Atmos.luminance(Es);
  const fogBase=new THREE.Color(),vdir=new THREE.Vector3();
  let diasLua=0,horaAnt=-1,fase=.5,alt=0,quente=false;
  const norm=(c,out)=>{const m=Math.max(c[0],c[1],c[2],1e-9);out[0]=Math.pow(c[0]/m,GAMA_LUZ);out[1]=Math.pow(c[1]/m,GAMA_LUZ);out[2]=Math.pow(c[2]/m,GAMA_LUZ);return out;};
  /* tabela do fog (uniforms, sem sampler): radiância do céu a 2° de elevação nos FD_N azimutes relativos ao sol, lida da MESMA LUT (dados) já convertida para exibição
     (exposição + ACES + sRGB, como o domo). Refeita todo quadro (FD_N amostras bilineares na CPU: desprezível) porque a exposição segue o sol e a LUT é atualizada em fatias. */
  const desexibir=d=>{const y=Math.min(.985,Math.max(0,d<=.04045?d/12.92:Math.pow((d+.055)/1.055,2.4))),a=2.43*y-2.51,b=.59*y-.03,c=.14*y;return (-b-Math.sqrt(Math.max(b*b-4*a*c,0)))/(2*a);};   /* exibição (sRGB pós-ACES) -> radiância exposta: inverso exato de Atmos.display */
  function atualizarTabelaFog(expo){
    for(let i=0;i<FD_N;i++){
      const f=i/(FD_N-1);Atmos.skyLutSample(dados,W,H,FD_ELEV,Math.PI*f*f,lumFd);
      Atmos.display(lumFd,expo,dispFd);tabFd[i].set(dispFd[0],dispFd[1],dispFd[2]);
      if(POST.linear){   /* excesso HDR = radiância exposta que o ACES cortaria (acima da inversa do display); zero fora da vizinhança do sol */
        const x0=desexibir(dispFd[0]),x1=desexibir(dispFd[1]),x2=desexibir(dispFd[2]);
        tabHdr[i].set(Math.max(lumFd[0]*expo-x0*1.03,0),Math.max(lumFd[1]*expo-x1*1.03,0),Math.max(lumFd[2]*expo-x2*1.03,0));
      }
    }
  }
  /* fatia a LUT: reinicia quando o sol/altitude mudam; com dt===0 (carga, captura) completa na hora */
  function sincronizar(dt){
    if(job.linha>=H&&(Math.abs(sunDir.y-viva.sinSol)>.0012||Math.abs(alt-viva.alt)>60)){job.linha=0;job.sinSol=sunDir.y;job.alt=alt;}
    if(job.linha<H){
      const n=dt>0?LINHAS:H,fim=Math.min(H,job.linha+n);
      Atmos.skyLutRows(trabalho,W,H,job.alt,job.sinSol,STEPS,job.linha,fim);job.linha=fim;
      if(fim>=H){dados.set(trabalho);tex.needsUpdate=true;viva.sinSol=job.sinSol;viva.alt=job.alt;Atmos.skyIrradiance(dados,W,H,Es);}
    }
  }
  return {
    ref,textura:tex,dados,get irradianciaCeu(){return Es;},
    atualizar(dt,day){
      alt=Math.min(2000,Math.max(0,camera.position.y-WL));
      sincronizar(dt);
      U.uSun.value.copy(sunDir);
      const expo=Atmos.autoExposure(sunDir.y);U.uExp.value=expo;
      atualizarTabelaFog(expo);
      /* luz direta: transmittance do sol por cima da atmosfera até a câmera */
      Atmos.sunIrradiance(alt,sunDir.y,E);
      const mx=Math.max(E[0],E[1],E[2]);
      sunLight.intensity=1.15*Math.min(1.25,mx/ref.sunMax);
      norm(E,tmp);sunLight.color.setRGB(tmp[0],tmp[1],tmp[2]);
      {const k=POST.linear?POST.sunDisc:1;sunMesh.material.color.setRGB((.65+.35*tmp[0])*k,(.65+.35*tmp[1])*k,(.65+.35*tmp[2])*k);}   /* linear: o disco é HDR (alimenta o bloom/glare); fdLin é ~cúbico acima de 1 */
      /* luz hemisférica: irradiância do céu (LUT) -> cor do ambiente e intensidade */
      const rs=Atmos.luminance(Es)/ref.skyLum;
      hemi.intensity=.18+.5*Math.min(1.25,rs);
      tmp[0]=Es[0]/Math.PI;tmp[1]=Es[1]/Math.PI;tmp[2]=Es[2]/Math.PI;Atmos.display(tmp,expo,tmp);
      const mh=Math.max(tmp[0],tmp[1],tmp[2],1e-6);
      hemi.color.setRGB(.75*.35+.65*tmp[0]/mh,.85*.35+.65*tmp[1]/mh,1*.35+.65*tmp[2]/mh);
      /* horizonte/fog/background: radiância do horizonte (0,5°, 3° e 8° de elevação), para onde a câmera olha */
      /* UMA cor para a tela toda: média ponderada do horizonte em ±90° em torno do azimute da câmera (perto do sol o horizonte varia muito por azimute) */
      camera.getWorldDirection(vdir);
      let psi=Math.atan2(vdir.z,vdir.x)-Math.atan2(sunDir.z,sunDir.x),la=0,lb=0,lc=0;
      if(Math.hypot(vdir.x,vdir.z)<1e-4)psi=0;
      for(let i=0;i<5;i++){
        let a=psi+(i-2)*.7854;a=Math.abs(Math.atan2(Math.sin(a),Math.cos(a)));
        for(let j=0;j<3;j++){Atmos.skyLutSample(dados,W,H,ELEV_FOG[j],a,Lh);const w=PESO_FOG[i]*PESO_ELEV[j];la+=Lh[0]*w;lb+=Lh[1]*w;lc+=Lh[2]*w;}
      }
      Lh[0]=la;Lh[1]=lb;Lh[2]=lc;Atmos.display(Lh,expo,tmp);
      fogBase.setRGB(tmp[0],tmp[1],tmp[2]);
      scene.fog.color.copy(fogBase);scene.background.copy(fogBase);FD.uFdRef.value.copy(fogBase);
      /* lua: fase por "dia" de jogo (8 dias por lunação, para a fase ser perceptível), direção, luz noturna */
      if(horaAnt>=0){if(horaAnt>=18&&hour<6)diasLua++;else if(horaAnt<6&&hour>=18)diasLua--;}
      horaAnt=hour;fase=(((.5+diasLua/8)%1)+1)%1;
      sunA[0]=sunDir.x;sunA[1]=sunDir.y;sunA[2]=sunDir.z;
      Atmos.moonDirection(sunA,fase,lunaA);moonDir.set(lunaA[0],lunaA[1],lunaA[2]);
      const ilum=Atmos.moonIllum(fase);
      moonLight.intensity=.32*(.35+.65*ilum)*(1-day);   /* piso de jogabilidade: a luz da lua não some com a lua abaixo do horizonte */
      moonLight.position.set(lunaA[0],Math.max(.25,lunaA[1]),lunaA[2]).normalize();
      /* tinta da lua pela transmittance na sua elevação (avermelha perto do horizonte) */
      Atmos.sunIrradiance(alt,Math.max(0,lunaA[1]),E);norm(E,tmp);
      const mm=moonMesh.material.uniforms;mm.uSun.value.copy(sunDir);
      mm.uTint.value.setRGB(.875*tmp[0],.91*tmp[1],1*tmp[2]);mm.uOpacity.value=1-.75*day;
      /* estrelas: somem com a claridade do crepúsculo (sol de -4,6° a -17,5°), com a lua cheia alta, com chuva e com a frente de nuvens */
      stars.material.opacity=(1-smooth(-.30,-.08,sunDir.y))*(1-.4*ilum*smooth(0,.3,lunaA[1]))*(1-Math.max(climaMapa.intensidade,(1-smooth(-900,1700,climaMapa.frente))*.6));
      sunMesh.visible=sunDir.y>-.012;moonMesh.visible=lunaA[1]>-.1;
      skyDome.position.copy(camera.position);
    },
    deslocamento(){U.uShift.value.setRGB(scene.fog.color.r-fogBase.r,scene.fog.color.g-fogBase.g,scene.fog.color.b-fogBase.b);},
    cobertura(c,raio){U.uCinza.value.copy(climaMapa.cinza);U.uCover.value=c;U.uRaio.value=raio;skyDome.position.copy(camera.position);FD.uFdRef.value.copy(scene.fog.color);}
  };
})():null;
function updateSky(dt){
  climaMapa.avanca(dt);
  const ang=(hour-6)/24*Math.PI*2,sy=Math.sin(ang),sx=Math.cos(ang);
  sunDir.set(sx*0.85,sy,0.5).normalize();
  const day=smooth(-0.1,0.25,sy),tw=Math.max(0,1-Math.abs(sy)/0.28);
  if(atm)atm.atualizar(dt,day);
  else{   /* céu antigo (?noatm=1): cor plana por lerp */
    skyCol.copy(cNight).lerp(cDay,day).lerp(cDusk,tw*0.65*(sy>-0.25?1:0));
    scene.background.copy(skyCol);scene.fog.color.copy(skyCol);
    hemi.intensity=0.18+0.5*day;
    sunLight.intensity=1.15*day;sunLight.color.setRGB(1,lerp(0.62,0.97,smooth(0,0.4,sy)),lerp(0.4,0.95,smooth(0,0.4,sy)));
    moonLight.intensity=0.32*(1-day);moonLight.position.copy(sunDir).multiplyScalar(-1);moonDir.copy(sunDir).negate();
  }
  nightF=1-smooth(-0.12,0.18,sy);dayF=day;
  bMats.forEach(m=>{m.emissiveIntensity=nightF*0.95;if(m.userData.vidro)m.envMapIntensity=1-nightF*0.9;});   // vidro refletivo: o céu refletido apaga à noite
  lampMat.emissiveIntensity=nightF*2.2;StreetLights.update(camera,nightF);lhMat.emissiveIntensity=nightF*3;lhBeam.material.opacity=nightF*0.13;
  headMat.emissiveIntensity=0.25+nightF*2.5;tailMat.emissiveIntensity=0.4+nightF*0.8;
  if(!atm){
    stars.material.opacity=smooth(0.3,1,nightF)*(1-Math.max(climaMapa.intensidade,(1-smooth(-900,1700,climaMapa.frente))*.6));   /* somem com chuva e com a frente de nuvens */
    sunMesh.visible=sy>-0.15;moonMesh.visible=sy<0.15;
  }
}

