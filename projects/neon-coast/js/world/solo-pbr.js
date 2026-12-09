/* Texturas periódicas. A mesma altura gera o normal map e alimenta o paralaxe da pista de terra. */
'use strict';

// Água e terreno usam a mesma elevação de maré e crista, inclusive no teste de onda costeira.
const superficieMar={
  waterTime:{value:0},seaState:{value:.19},
  coastWave:{value:new THREE.Vector4()},coastDirection:{value:new THREE.Vector2(1,0)},coastStart:{value:-30}
};
const superficieMarGLSL=`
  uniform float waterTime,seaState,coastStart;
  uniform vec4 coastWave;
  uniform vec2 coastDirection;
  vec2 coastalHeightAt(vec2 point,float time){
    float t=time-coastStart;
    if(t<0.0||t>20.0||coastWave.w<=0.0)return vec2(0.0);
    vec2 rel=point-coastWave.xy;
    float along=dot(rel,coastDirection);
    float across=dot(rel,vec2(-coastDirection.y,coastDirection.x));
    float span=1.0-smoothstep(47.0,120.0,abs(across));
    float fade=1.0-smoothstep(15.0,20.0,t);
    float recuo=smoothstep(0.0,4.5,t)*(1.0-smoothstep(7.3,11.0,t));
    recuo*=smoothstep(-155.0,-65.0,along)*(1.0-smoothstep(10.0,58.0,along));
    float center=-132.0+max(0.0,t-3.5)*15.2;
    float face=(along-center)/mix(21.0,10.0,smoothstep(7.0,12.0,t));
    float crest=exp(-face*face*(face>0.0?1.65:.63))*smoothstep(4.5,10.3,t)*(1.0-smoothstep(19.0,61.0,center));
    float tail=(along-center+18.0)/29.0;
    float runup=exp(-tail*tail)*smoothstep(10.0,13.0,t)*.22;
    return vec2((coastWave.w*(crest+runup)-2.25*recuo)*span*fade,crest*span*fade);
  }
  float surfaceSeaHeight(vec2 point,float time){
    float swell=sin(dot(point,vec2(.43,.24))-time*2.1+sin(dot(point,vec2(-.035,.044)))*1.55);
    swell+=.46*sin(dot(point,vec2(-.57,.46))-time*2.8);
    float atten=1.0-smoothstep(125.0,320.0,distance(point,cameraPosition.xz));
    return swell*mix(.045,.48,seaState)*atten+coastalHeightAt(point,time).x;
  }
`;
/* TEXSCALE:INICIO
   Escala das texturas PBR do mundo (pedido do dono: "aumentar umas 3 vezes"). UM só lugar com os metros por tile de cada material e os pesos de ampliação.
   `?texscale=N` (1..4, padrão 3): N=1 = comportamento antigo (shader e tiles idênticos, sem camada de detalhe); N=3 = tiles ~3x maiores em metros.
   Material com peso 1 cresce N vezes; peso 0,5 cresce 1+(N-1)/2 (rocha de 6,7 m já era grande; calçada/paralelepípedo têm pedras de tamanho físico). As MARCAÇÕES
   da via (faixas, atlas do GLB), as gotas da chuva (tamanho físico do respingo), marcas de pneu/pegada (Soil, em mundo, 12,5 cm) e a fachada de escritório NÃO usam isto.
   Camada de detalhe: a mesma textura a 1/DETALHE.razao do tile (alta frequência, só albedo/normal, modulada de forma neutra: razão cor/média) com fade por distância. */
const TEXSCALE=(()=>{
  const PADRAO=3,MIN=1,MAX=4;
  const busca=typeof location!=='undefined'&&location&&typeof location.search==='string'?location.search:'';
  const m=/[?&]texscale=([^&#]*)/.exec(busca);
  let n=PADRAO;
  if(m){const v=parseFloat(m[1]);if(Number.isFinite(v))n=Math.min(MAX,Math.max(MIN,v));}
  const ativo=n>1.0001;
  /* metros por tile ANTES da ampliação (derivados dos multiplicadores de uv antigos: terreno uv = x*0,1, estrada/areia/pacote em metros) */
  const BASE={grama:10/4.2,terra:10/3.8,rocha:10/1.5,celulas:10/1.45,pacote:1/.48,falesia:1/.26,areia:1/.5,estrada:1/.19,estradaBarro:1/(.19*.82),asfaltoEmenda:4,
    pbr_calcada:3,pbr_paralelo_ocre:2,pbr_paralelo_cinza:2,pbr_pedra_arredondada:3,pbr_pedra_terra:3,pbr_pedra_escura:2.5,pbr_areia_pedras:2.5,pbr_brita:2,pbr_solo_musgo:2.5};
  const PESO={grama:1,terra:1,rocha:.5,celulas:.67,pacote:1,falesia:.5,areia:1,estrada:.8,estradaBarro:.8,asfaltoEmenda:0,   // asfaltoEmenda 0: o remendo de cruzamento tem de casar com o asfalto das vias (atlas do GLB, que tem as marcações): fica em 1x
    pbr_calcada:.5,pbr_paralelo_ocre:.5,pbr_paralelo_cinza:.5,pbr_pedra_arredondada:1,pbr_pedra_terra:1,pbr_pedra_escura:1,pbr_areia_pedras:1,pbr_brita:1,pbr_solo_musgo:1};
  const mult=nome=>1+(n-1)*(Object.prototype.hasOwnProperty.call(PESO,nome)?PESO[nome]:1);
  const DETALHE={razao:6,albedo:.5,normal:.55,perto:[10,34]};   // tile de detalhe = tile/razao; força do albedo (razão cor/média) e do normal; fade (m) a partir da câmera
  return {n,ativo,PADRAO,MIN,MAX,BASE,PESO,DETALHE,
    mult,                                                     // fator de ampliação do material (1 = antigo)
    metros:nome=>BASE[nome]*mult(nome),                       // metros por tile depois da ampliação
    sobre:(nome,antigo)=>antigo/mult(nome),                   // multiplicador de uv antigo -> novo (uv de mundo menor = tile maior)
    glsl:(nome,antigo)=>(antigo/mult(nome)).toFixed(5)};
})();
/* TEXSCALE:FIM */
const soloPBR=(()=>{
  const cache=new Map(),N=256,mascara=N-1;
  const l=(a,b,t)=>a+(b-a)*t,clamp01=v=>Math.min(1,Math.max(0,v));
  const s=(a,b,v)=>{const t=clamp01((v-a)/(b-a));return t*t*(3-2*t);};
  const hash=(x,y,seed)=>{
    let n=Math.imul(x+113,374761393)^Math.imul(y+17,668265263)^Math.imul(seed,1442695041);
    n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295;
  };
  const wrap=(n,p)=>(n%p+p)%p;
  function ruido(x,y,p,q,seed){
    const gx=x*p,gy=y*q,i=Math.floor(gx),j=Math.floor(gy),tx=s(0,1,gx-i),ty=s(0,1,gy-j);
    const h=(a,b)=>hash(wrap(a,p),wrap(b,q),seed);
    return l(l(h(i,j),h(i+1,j),tx),l(h(i,j+1),h(i+1,j+1),tx),ty);
  }
  function celula(x,y,p,q,seed){
    const gx=x*p,gy=y*q,ix=Math.floor(gx),iy=Math.floor(gy);
    let a=10,b=10,tom=0;
    for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){
      const cx=ix+i,cy=iy+j,w=wrap(cx,p),v=wrap(cy,q);
      const dx=cx+.15+hash(w,v,seed)*.7-gx,dy=cy+.15+hash(w,v,seed+1)*.7-gy;
      const d=dx*dx+dy*dy;
      if(d<a){b=a;a=d;tom=hash(w,v,seed+5);}else if(d<b)b=d;
    }
    return [Math.sqrt(a),Math.sqrt(b)-Math.sqrt(a),tom];
  }
  function textura(data){
    const t=new THREE.DataTexture(data,N,N,THREE.RGBAFormat);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=THREE.LinearMipmapLinearFilter;
    t.magFilter=THREE.LinearFilter;t.generateMipmaps=true;t.anisotropy=4;t.needsUpdate=true;
    return t;
  }
  function gerar(tipo){
    if(cache.has(tipo))return cache.get(tipo);
    const alt=new Float32Array(N*N),albedo=new Uint8Array(N*N*4),normal=new Uint8Array(N*N*4),altura=new Uint8Array(N*N*4);
    for(let j=0;j<N;j++)for(let i=0;i<N;i++){
      const x=i/N,y=j/N,k=j*N+i,macro=ruido(x,y,5,5,124),grão=ruido(x,y,103,107,68);
      let c,h,r;
      if(tipo==='areia'){
        const vento=ruido(x,y,7,5,36);
        const ondula=.5+.5*Math.sin(2*Math.PI*(y*8+x*2+vento*.47));
        const tom=.82+.24*macro+.14*grão;
        h=.36+.10*ondula+.13*grão+.08*vento;
        c=[198*tom,172*tom,131*tom];r=.86+.10*grão;
      }else if(tipo==='rocha'){
        const deform=ruido(x,y,9,7,41);
        const [,fenda,tom]=celula(x+(deform-.5)*.09,y,7,8,76);
        const fissura=s(.009,.095,fenda);
        const veio=Math.sin((y*11+x*3+deform*.7)*Math.PI*2)*.5+.5;
        h=.30+.28*fissura+(tom-.5)*.12+.12*veio+.065*grão;
        const v=(.78+.25*tom+.13*veio)*l(.63,1,fissura);
        c=[146*v,137*v,123*v];r=.81+.15*fissura;
      }else{
        const [dist,,pedra]=celula(x,y,tipo==='grama'?34:39,35,89);
        const cascalho=(1-s(.15,.36,dist))*s(.48,.68,pedra);
        const terra=ruido(x,y,21,18,57);
        if(tipo==='grama'){
          const folhas=ruido(x+ruido(x,y,8,8,8)*.027,y,105,34,78);
          const gramado=s(.30,.70,macro);
          h=.28+.38*folhas*gramado+.15*terra+cascalho*.20;
          c=[l(125,81,gramado),l(108,116,gramado),l(72,44,gramado)].map(n=>n*(.77+.45*folhas));
          r=.80+.16*gramado;
        }else{
          h=.37+.14*terra+.09*grão+.24*cascalho;
          const v=.74+.32*macro+.23*terra+.09*grão;
          c=[l(138*v,169,cascalho),l(105*v,151,cascalho),l(75*v,124,cascalho)];
          r=.91-.10*cascalho;
        }
      }
      const a=k*4;
      albedo.set([Math.round(c[0]),Math.round(c[1]),Math.round(c[2]),255],a);
      alt[k]=h;normal[a+3]=Math.round(r*255);
      const d=Math.round(clamp01(h)*255);
      altura.set([d,d,d,255],a);
    }
    for(let j=0;j<N;j++)for(let i=0;i<N;i++){
      const k=j*N+i;
      const dx=(alt[j*N+((i-1)&mascara)]-alt[j*N+((i+1)&mascara)])*2.1;
      const dy=(alt[((j-1)&mascara)*N+i]-alt[((j+1)&mascara)*N+i])*2.1;
      const len=Math.hypot(dx,dy,1),a=k*4;
      normal[a]=(dx/len*.5+.5)*255;normal[a+1]=(dy/len*.5+.5)*255;normal[a+2]=(1/len*.5+.5)*255;
    }
    const pacote={albedo:textura(albedo),normalR:textura(normal),altura:textura(altura)};
    pacote.albedo.encoding=THREE.sRGBEncoding;
    cache.set(tipo,pacote);return pacote;
  }
  /* cor média (linear) de uma imagem: reduções sucessivas pela metade (caixa exata) até 32x32 e média no espaço linear. Alimenta a camada de detalhe (razão cor/média). */
  function mediaLinear(imagem,srgb=true){
    try{
      let w=imagem.width||imagem.naturalWidth,h=imagem.height||imagem.naturalHeight;
      if(!w||!h||typeof document==='undefined')return null;
      let fonte=imagem;
      while(w>32||h>32){
        w=Math.max(32,w>>1);h=Math.max(32,h>>1);
        const c=document.createElement('canvas');c.width=w;c.height=h;
        c.getContext('2d').drawImage(fonte,0,0,w,h);fonte=c;
      }
      const d=fonte.getContext?fonte.getContext('2d').getImageData(0,0,w,h).data:null;
      if(!d)return null;
      const soma=[0,0,0],lin=v=>{v/=255;return srgb?(v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4)):v;};
      for(let i=0;i<d.length;i+=4){soma[0]+=lin(d[i]);soma[1]+=lin(d[i+1]);soma[2]+=lin(d[i+2]);}
      const n=d.length/4;
      return soma.map(v=>Math.max(.02,v/n));
    }catch(e){return null;}
  }
  /* camada de detalhe (só com TEXSCALE.ativo): GLSL injetado no terreno/areia. A razão cor/média (detMedia*) torna a modulação neutra; as UVs giram 37 graus e são deformadas por
     ruído de baixa frequência (macro/local), então o detalhe não forma grade nem alinha com o tile macro. Sem sampler novo (as unidades de textura do terreno já estão no limite). */
  const D=TEXSCALE.DETALHE,f5=v=>v.toFixed(5);
  const DET_SOLO_GLSL=TEXSCALE.ativo?`
        perDet=(1.0-smoothstep(${D.perto[0].toFixed(1)},${D.perto[1].toFixed(1)},length(vViewPosition)))*detForca;
        if(perDet>.01){   // o material dominante (grama/terra/rocha) a 1/razão do tile
          float wG=(1.0-solo)*(1.0-pedra),wT=solo*(1.0-pedra),wR=pedra;
          float mxD=max(wG,max(wT,wR)),mnD=min(wG,min(wT,wR)),mdD=wG+wT+wR-mxD-mnD;
          float confD=smoothstep(.0,.35,mxD-mdD)*perDet*mix(.65,1.0,local);
          vec2 baseD=mat2(.8,.6,-.6,.8)*sandWorld.xz+vec2(macro,local)*2.0+vec2(7.3,3.1);
          vec3 corD;vec2 nD;
          if(wG>=wT&&wG>=wR){
            vec2 uD=baseD*${f5(D.razao*.42/TEXSCALE.mult('grama'))};
            corD=mapTexelToLinear(texture2D(map,uD)).rgb/detMediaG;nD=texture2D(normalMap,uD).xy-.5;
          }else if(wT>=wR){
            vec2 uD=baseD*${f5(D.razao*.38/TEXSCALE.mult('terra'))};
            corD=mapTexelToLinear(texture2D(pbrTerra,uD)).rgb/detMediaT;nD=texture2D(pbrNTerra,uD).xy-.5;
          }else{
            vec2 uD=baseD*${f5(D.razao*.15/TEXSCALE.mult('rocha'))};
            corD=mapTexelToLinear(texture2D(pbrRocha,uD)).rgb/detMediaR;nD=texture2D(pbrNRocha,uD).xy-.5;
          }
          nD=vec2(.8*nD.x+.6*nD.y,-.6*nD.x+.8*nD.y);
          diffuseColor.rgb*=mix(vec3(1.0),clamp(corD,vec3(.45),vec3(2.2)),confD*${f5(D.albedo)});
          pbrNormal.xy+=nD*confD*${f5(D.normal)};
        }`:'';
  const DET_AREIA_GLSL=TEXSCALE.ativo?`
          if(perDet>.01){   // grão da areia a 1/razão do tile
            vec2 uA=(mat2(.8,.6,-.6,.8)*sandWorld.xz+vec2(macro,local)*2.0+vec2(11.7,5.3))*${f5(D.razao*.5/TEXSCALE.mult('areia'))};
            vec3 corA=mapTexelToLinear(texture2D(sandColor,uA)).rgb/detMediaA;
            vec2 nA=texture2D(sandNormal,uA).xy-.5;nA=vec2(.8*nA.x+.6*nA.y,-.6*nA.x+.8*nA.y);
            float confA=perDet*mix(.65,1.0,local);
            tomAreia*=mix(vec3(1.0),clamp(corA,vec3(.45),vec3(2.2)),confA*${f5(D.albedo)});
            normalAreia.xy+=nA*confA*${f5(D.normal)};
          }`:'';
  const DET_ESTRADA_GLSL=TEXSCALE.ativo?`
        {   // cascalho da pista: grão a 1/razão do tile (a lama/poça apaga o detalhe)
          float perE=(1.0-smoothstep(${D.perto[0].toFixed(1)},${D.perto[1].toFixed(1)},length(vViewPosition)))*detForcaE*(1.0-smoothstep(.45,.9,lama));
          if(perE>.01){
            vec2 uE=(mat2(.8,.6,-.6,.8)*xz+vec2(manchas)*2.0+vec2(5.1,9.7))*${f5(D.razao*.19/TEXSCALE.mult('estrada'))};
            vec3 corE=mapTexelToLinear(texture2D(map,uE)).rgb/detMediaE;
            vec2 nE=texture2D(normalMap,uE).xy-.5;nE=vec2(.8*nE.x+.6*nE.y,-.6*nE.x+.8*nE.y);
            corEstrada.rgb*=mix(vec3(1.0),clamp(corE,vec3(.45),vec3(2.2)),perE*${f5(D.albedo)});
            relevoEstrada.xy+=nE*perE*${f5(D.normal)};
          }
        }`:'';
  const digitalizados=new Map();
  function digitalizado(tipo){
    if(digitalizados.has(tipo))return digitalizados.get(tipo);
    const loader=new THREE.TextureLoader();
    const pbrEstrada=['ground079s','ground105','ground050'].includes(tipo);
    const pasta=pbrEstrada?'assets/world/texturas-pbr/'+tipo+'-':'assets/world/solo-escaneado/'+tipo+'-';
    const canais=pbrEstrada?['cor','normal','rugosidade','altura']:['diffuse','nor_gl','rough'];
    const carregamento=Promise.all(canais.map(s=>loader.loadAsync(pasta+s+'.jpg')))
      .then(([albedo,normais,rugoso,relevo])=>{
        albedo.encoding=THREE.sRGBEncoding;
        albedo.wrapS=albedo.wrapT=THREE.RepeatWrapping;albedo.anisotropy=8;albedo.needsUpdate=true;
        const cv=document.createElement('canvas');cv.width=cv.height=1024;
        const g=cv.getContext('2d',{willReadFrequently:true});
        g.drawImage(normais.image,0,0,1024,1024);
        const mapa=g.getImageData(0,0,1024,1024);
        g.drawImage(rugoso.image,0,0,1024,1024);
        const rough=g.getImageData(0,0,1024,1024).data;
        for(let i=0;i<rough.length;i+=4)mapa.data[i+3]=rough[i+1];
        g.putImageData(mapa,0,0);normais.dispose();rugoso.dispose();
        const normalR=new THREE.CanvasTexture(cv);
        normalR.wrapS=normalR.wrapT=THREE.RepeatWrapping;normalR.anisotropy=8;
        if(relevo){relevo.wrapS=relevo.wrapT=THREE.RepeatWrapping;relevo.anisotropy=8;relevo.needsUpdate=true;}
        return {albedo,normalR,relevo};
      }).catch(()=>null);
    digitalizados.set(tipo,carregamento);return carregamento;
  }
  function terreno(){
    const grama=gerar('grama'),terra=gerar('terra'),rocha=gerar('rocha'),areia=gerar('areia');
    const material=new THREE.MeshStandardMaterial({vertexColors:true,map:grama.albedo,normalMap:grama.normalR,roughness:1});
    const amostras={pbrTerra:{value:terra.albedo},pbrRocha:{value:rocha.albedo},pbrNTerra:{value:terra.normalR},pbrNRocha:{value:rocha.normalR},
      sandColor:{value:areia.albedo},sandNormal:{value:areia.normalR},sandHeight:{value:areia.altura},
      sandTracks:{value:marcasAreia.textura},sandOrigin:{value:marcasAreia.origem},sandFocus:{value:marcasAreia.foco},
      sandPatchActive:marcasAreia.ativa,sandWet:umidadeVisual.valor,campoDistante:HorizonteVale.campo,
      ...(SOIL2_ON?{soilDet:{value:marcasAreia.texturaD},soilSnow:marcasAreia.zonaNeve,soilDbg:(window.__soilDbg||(window.__soilDbg={value:new THREE.Vector4()}))}:{}),   // SOILDBG-TEMP
      packColor:{value:terra.albedo},packNormal:{value:terra.normalR},packReady:{value:0},
      ...(TEXSCALE.ativo?{detForca:{value:0},detMediaG:{value:new THREE.Vector3(.5,.5,.5)},detMediaT:{value:new THREE.Vector3(.5,.5,.5)},detMediaR:{value:new THREE.Vector3(.5,.5,.5)},detMediaA:{value:new THREE.Vector3(.5,.5,.5)}}:{})};
    const loader=new THREE.TextureLoader();
    material.userData.pacotesReady=Promise.all(['solo-base.jpg','solo-normal-rugosidade.png'].map(nome=>loader.loadAsync('assets/world/texturas-pbr/'+nome))).then(([base,normal])=>{
      for(const mapa of [base,normal]){mapa.minFilter=THREE.LinearFilter;mapa.generateMipmaps=false;mapa.needsUpdate=true;}
      base.encoding=THREE.sRGBEncoding;
      amostras.packColor.value=base;amostras.packNormal.value=normal;amostras.packReady.value=1;
      return TerrenoMateriais.ligar(amostras,base,normal).then(()=>true);   // materiais da biblioteca pintados no chão entram no mesmo atlas
    }).catch(()=>false);
    material.normalScale.set(.72,.72);
    material.extensions={shaderTextureLOD:true};
    const relevoAreia=new THREE.TextureLoader().loadAsync('assets/world/solo-escaneado/areia-disp.jpg').catch(()=>null);
    material.userData.ready=Promise.all([...['grama','terra','rocha','areia'].map(digitalizado),relevoAreia]).then(([gr,te,ro,ar,relevo])=>{
      if(gr){material.map=gr.albedo;material.normalMap=gr.normalR;material.needsUpdate=true;}
      if(te){amostras.pbrTerra.value=te.albedo;amostras.pbrNTerra.value=te.normalR;}
      if(ro){amostras.pbrRocha.value=ro.albedo;amostras.pbrNRocha.value=ro.normalR;}
      if(ar){amostras.sandColor.value=ar.albedo;amostras.sandNormal.value=ar.normalR;}
      if(relevo){relevo.wrapS=relevo.wrapT=THREE.RepeatWrapping;relevo.anisotropy=8;relevo.needsUpdate=true;amostras.sandHeight.value=relevo;}
      if(TEXSCALE.ativo&&gr&&te&&ro&&ar){   // camada de detalhe: só liga com as 4 médias reais (antes disso a razão cor/média mudaria o brilho do chão)
        const ms=[mediaLinear(gr.albedo.image),mediaLinear(te.albedo.image),mediaLinear(ro.albedo.image),mediaLinear(ar.albedo.image)];
        if(ms.every(Boolean)){amostras.detMediaG.value.set(...ms[0]);amostras.detMediaT.value.set(...ms[1]);amostras.detMediaR.value.set(...ms[2]);amostras.detMediaA.value.set(...ms[3]);amostras.detForca.value=1;}
      }
      return Boolean(gr&&te&&ro);
    });
    material.onBeforeCompile=sh=>{
      Object.assign(sh.uniforms,amostras,superficieMar,TerrenoMateriais.uniformes);
      /* G6: com a costa (water.js SHORE_ON) e a chuva G4 ligadas, a faixa molhada da areia vem do estado ÚNICO do Rain (alimentado pela lâmina da SWE) dentro do tile */
      const costaMolhada=typeof SHORE_ON!=='undefined'&&SHORE_ON&&rainR2();
      if(costaMolhada){sh.uniforms.shoreRect=shoreU.shoreRect;sh.uniforms.shoreInfo=shoreU.shoreInfo;}
      sh.vertexShader=`varying float pbrInclinacao; varying vec3 sandWorld; varying vec3 pbrNormalMundo;
        attribute vec4 aPaint; varying vec4 vPaint;   // World Builder: pesos pintados (terra, rocha, grama, reserva)
        attribute vec3 aLib0,aLib1; attribute vec2 aLib2; varying vec3 vLib0,vLib1; varying vec2 vLib2;
        uniform sampler2D sandTracks;
        uniform vec2 sandOrigin,sandFocus;
      `+sh.vertexShader.replace('#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\npbrInclinacao = 1.0 - normal.y; pbrNormalMundo = normal;').replace('#include <begin_vertex>',`
        #include <begin_vertex>
        sandWorld=position; vPaint=aPaint; vLib0=aLib0; vLib1=aLib1; vLib2=aLib2;
        #ifdef NEON_SAND_PATCH
${SOIL2_ON?`          vec2 uvMarca=fract(position.xz/${marcasAreia.lado.toFixed(1)});
          vec4 marca=texture2D(sandTracks,uvMarca);
          float fade=1.0-smoothstep(14.0,19.4,distance(position.xz,sandFocus));
          transformed.y+=(marca.g*.10-marca.r*.16)*fade;`:`          vec2 uvMarca=(position.xz-sandOrigin)/${marcasAreia.lado.toFixed(1)};
          vec2 marca=texture2D(sandTracks,uvMarca).rg;
          float fade=1.0-smoothstep(14.0,19.4,distance(position.xz,sandFocus));
          transformed.y+=(marca.g*.048*(1.0-marca.r*.7)-marca.r*.064)*fade;`}
        #endif
      `);
      sh.fragmentShader=`varying float pbrInclinacao;
        varying vec4 vPaint;
        varying vec3 vLib0,vLib1; varying vec2 vLib2;
        float libSombra=1.0,libOclusao=1.0;   // sombra e fresta da profundidade 3D
        uniform vec2 packV; uniform float libOn; uniform float libEsc[8],gramaLib; uniform vec3 libMedia[8]; uniform vec4 libA[8],libB[8]; uniform float libBri[8];
        varying vec3 sandWorld; varying vec3 pbrNormalMundo;
        uniform sampler2D pbrTerra,pbrRocha,pbrNTerra,pbrNRocha,packColor,packNormal;
        uniform sampler2D sandColor,sandNormal,sandHeight,sandTracks;
        uniform vec2 sandOrigin,sandFocus;
        uniform float sandWet,sandPatchActive,packReady,campoDistante;${TEXSCALE.ativo?`
        uniform float detForca;uniform vec3 detMediaG,detMediaT,detMediaR,detMediaA;`:''}${SOIL2_ON?`
        uniform sampler2D soilDet;uniform vec4 soilSnow,soilDbg;
        ${SOIL_GLSL_FN}`:''}
        ${superficieMarGLSL}
        ${costaMolhada?shoreWeightGLSL:''}
        float alcanceAgua(vec2 point,float altura,float margem){
          float t=waterTime;
          float molhou=0.0;
          // A crista molha imediatamente e deixa um rastro gradualmente mais fraco ao recuar.
          for(int i=0;i<5;i++){
            float atraso=float(i)*1.35;
            float nivel=surfaceSeaHeight(point,t-atraso);
            molhou=max(molhou,smoothstep(-.13,.02,nivel-altura+margem)*exp(-atraso*.17));
          }
          return molhou;
        }
        vec2 soloHash(vec2 p){
          vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
          q+=dot(q,q.yzx+33.33);
          return fract((q.xx+q.yz)*q.zy);
        }
        float soloRuido(vec2 p){
          vec2 i=floor(p),f=fract(p);
          f=f*f*(3.0-2.0*f);
          return mix(mix(soloHash(i).x,soloHash(i+vec2(1,0)).x,f.x),
            mix(soloHash(i+vec2(0,1)).x,soloHash(i+vec2(1,1)).x,f.x),f.y);
        }
        float coberturaSolo(vec2 p){
          return soloRuido(p)*.58+soloRuido(p*2.13+16.4)*.28+soloRuido(p*4.67+51.7)*.14;
        }
        vec2 uvPacote(float tile,vec2 uv){
          vec2 celula=vec2(mod(tile,4.0),3.0-floor(tile/4.0));
          vec2 a=(celula+(fract(uv)*506.0+3.0)/512.0)*.25;
          return vec2(a.x,packV.x+a.y*packV.y);   // com materiais da biblioteca o pacote ocupa os 2/3 de cima do atlas
        }
        // materiais da biblioteca (blocos 512 do atlas): anti-repetição, altura no alfa da cor, rugosidade no alfa do relevo (PbrTecnicas)
        ${PbrTecnicas.GLSL}
        // atlas: 2 colunas x 4 fileiras de 1024 px (borda de 8). dx/dy = derivadas da uv contínua, para filtrar sem emenda no fract
        vec4 libLer(sampler2D mapa,vec2 uv,float vaga,vec2 dx,vec2 dy){
          vec2 f=(fract(uv)*1008.0+8.0)/1024.0;
          vec2 a=vec2((mod(vaga,2.0)+f.x)*.5,(3.0-floor(vaga/2.0)+f.y)/6.0);
          #if __VERSION__ >= 300
            return textureGrad(mapa,a,dx*vec2(.5,1.0/6.0),dy*vec2(.5,1.0/6.0));
          #else
            return texture2D(mapa,a);
          #endif
        }
        float libH(vec4 c){return clamp((c.a-.502)*2.008,0.0,1.0);}
        // altura com a mesma mistura de pedaços da cor (senão o relevo escorrega do desenho)
        float libAltura(vec2 uv,float vaga,vec4 A,vec2 dx,vec2 dy){
          if(A.x<.5)return libH(libLer(packColor,uv,vaga,dx,dy));
          vec2 ia,ib,ic;vec3 bar;ptCelulas(uv,ia,ib,ic,bar);
          mat2 r1,r2,r3;
          vec2 u1=ptVariante(uv,ia,A.y,r1),u2=ptVariante(uv,ib,A.y,r2),u3=ptVariante(uv,ic,A.y,r3);
          vec3 h=vec3(libH(libLer(packColor,u1,vaga,r1*dx,r1*dy)),libH(libLer(packColor,u2,vaga,r2*dx,r2*dy)),libH(libLer(packColor,u3,vaga,r3*dx,r3*dy)));
          return dot(h,ptPesos(bar,h));
        }
        // PROFUNDIDADE 3D: anda no mapa de altura ao longo do olhar. olho/sol = quanto a uv desliza até o fundo
        vec2 libFundo(vec2 uv,float vaga,vec4 A,vec2 dx,vec2 dy,vec2 olho,vec2 sol,float n,out float fundo,out float sombra){
          float dt=1.0/n,t=0.0,d=1.0-libAltura(uv,vaga,A,dx,dy),tAnt=0.0,dAnt=d;
          for(int i=0;i<22;i++){
            if(t>=d)break;
            tAnt=t;dAnt=d;t+=dt;
            d=1.0-libAltura(uv+olho*t,vaga,A,dx,dy);
          }
          float a=t-d,b=dAnt-tAnt;
          t=mix(t,tAnt,clamp(a/max(a+b,1e-4),0.0,1.0));
          vec2 achou=uv+olho*t;
          float tampa=0.0;
          if(t>.02)for(int i=1;i<=6;i++){
            float f=float(i)/6.0;
            tampa=max(tampa,(t*(1.0-f)-(1.0-libAltura(achou+sol*(t*f),vaga,A,dx,dy)))*(1.0-f*.6));
          }
          fundo=t;sombra=clamp(tampa*4.0,0.0,1.0);
          return achou;
        }
        // uma projeção plana: c = cor + altura; n = relevo no plano (xy de -1 a 1), z e rugosidade
        void libPlano(vec2 uv,float vaga,vec4 A,vec2 dx,vec2 dy,out vec4 c,out vec4 n){
          if(A.x>.5){
            vec2 ia,ib,ic;vec3 bar;ptCelulas(uv,ia,ib,ic,bar);
            mat2 r1,r2,r3;
            vec2 u1=ptVariante(uv,ia,A.y,r1),u2=ptVariante(uv,ib,A.y,r2),u3=ptVariante(uv,ic,A.y,r3);
            vec4 c1=libLer(packColor,u1,vaga,r1*dx,r1*dy),c2=libLer(packColor,u2,vaga,r2*dx,r2*dy),c3=libLer(packColor,u3,vaga,r3*dx,r3*dy);
            vec3 w=ptPesos(bar,vec3(libH(c1),libH(c2),libH(c3)));
            c=c1*w.x+c2*w.y+c3*w.z;
            vec4 n1=libLer(packNormal,u1,vaga,r1*dx,r1*dy),n2=libLer(packNormal,u2,vaga,r2*dx,r2*dy),n3=libLer(packNormal,u3,vaga,r3*dx,r3*dy);
            n=n1*w.x+n2*w.y+n3*w.z;
            n.xy=ptDesgirar(n1.xy*2.0-1.0,r1)*w.x+ptDesgirar(n2.xy*2.0-1.0,r2)*w.y+ptDesgirar(n3.xy*2.0-1.0,r3)*w.z;
          }else{
            c=libLer(packColor,uv,vaga,dx,dy);
            n=libLer(packNormal,uv,vaga,dx,dy);
            n.xy=n.xy*2.0-1.0;
          }
        }
        // uma face da projeção (p = posição no plano em metros; olho/sol = [lado no plano, quanto aponta para fora])
        void libFace(vec2 p,vec2 pdx,vec2 pdy,vec3 olho,vec3 sol,float esc,float vaga,vec4 A,float prof,out vec4 c,out vec4 n,out float fundo,out float sombra){
          vec2 uv=p*esc,dx=pdx*esc,dy=pdy*esc;
          // limita a derivada a 8 texels: os mipmaps do atlas só valem até aí
          float g=max(length(dx),length(dy))*128.0;
          if(g>1.0){dx/=g;dy/=g;}
          fundo=0.0;sombra=0.0;
          if(prof>.001){
            vec2 vo=-olho.xy/max(olho.z,.3)*prof*esc,vs=sol.xy/max(sol.z,.25)*prof*esc;
            uv=libFundo(uv,vaga,A,dx,dy,vo,vs,floor(mix(22.0,9.0,clamp(olho.z,0.0,1.0))),fundo,sombra);
            if(sol.z<=.05)sombra=0.0;
          }
          libPlano(uv,vaga,A,dx,dy,c,n);
        }
        void camadaLib(float peso,float vaga,float esc,vec3 media,float brilho,vec4 A,vec4 B,float longe,float perto,vec3 W,vec3 S,vec3 Px,vec3 Py,inout vec3 cor,inout vec4 nor,inout float soma,inout float somaPeso,inout float altura,inout float mistura,inout float sombraT,inout float fundoT){
          vec3 N=normalize(pbrNormalMundo);
          vec3 tri=pow(abs(N),vec3(6.0));tri/=tri.x+tri.y+tri.z;
          if(longe>=.999){A.x=0.0;B.x=0.0;}               // longe vira a cor média: uma amostra só
          if(B.x<.5||tri.y>.97)tri=vec3(0.0,1.0,0.0);
          float prof=B.w*perto*step(.12,peso);
          vec3 lado=sign(N);
          vec4 c=vec4(0.0),n=vec4(0.0),ci,ni;
          vec3 desvio=vec3(0.0);                          // relevo em eixos do mundo
          float total=0.0,fi,si,fundo=0.0,sombra=0.0;
          if(tri.y>.03){libFace(sandWorld.xz,Px.xz,Py.xz,vec3(W.x,W.z,W.y),vec3(S.x,S.z,S.y),esc,vaga,A,prof,ci,ni,fi,si);c+=ci*tri.y;n+=ni*tri.y;desvio+=vec3(ni.x,0.0,ni.y)*tri.y;total+=tri.y;fundo+=fi*tri.y;sombra+=si*tri.y;}
          if(tri.x>.03){libFace(sandWorld.zy,Px.zy,Py.zy,vec3(W.z,W.y,W.x*lado.x),vec3(S.z,S.y,S.x*lado.x),esc,vaga,A,prof,ci,ni,fi,si);c+=ci*tri.x;n+=ni*tri.x;desvio+=vec3(0.0,ni.y,ni.x)*tri.x;total+=tri.x;fundo+=fi*tri.x;sombra+=si*tri.x;}
          if(tri.z>.03){libFace(sandWorld.xy,Px.xy,Py.xy,vec3(W.x,W.y,W.z*lado.z),vec3(S.x,S.y,S.z*lado.z),esc,vaga,A,prof,ci,ni,fi,si);c+=ci*tri.z;n+=ni*tri.z;desvio+=vec3(ni.x,ni.y,0.0)*tri.z;total+=tri.z;fundo+=fi*tri.z;sombra+=si*tri.z;}
          c/=total;n/=total;desvio*=B.y*1.35/total;fundo/=total;sombra/=total;
          vec3 tg=normalize(vec3(1.0,0.0,0.0)-N*N.x),bt=normalize(vec3(0.0,0.0,1.0)-N*N.z);   // mesmos eixos do relevo do chão (uv = xz)
          vec4 relevo=vec4(vec2(dot(desvio,tg),dot(desvio,bt))*.5+.5,n.z,clamp(n.a*B.z,.04,1.0));
          float h=libH(c);
          float forte=A.z*(1.0-longe);
          float w=peso*exp((h-.5)*6.0*forte);             // entre camadas pintadas, a parte mais alta ganha
          cor+=mix(mapTexelToLinear(vec4(c.rgb,1.0)).rgb,media,longe)*ptVariacao(sandWorld.xz,A.w)*brilho*w;
          nor+=mix(relevo,vec4(.5,.5,1.0,relevo.a),longe)*w;
          soma+=w;somaPeso+=peso;altura+=h*peso;mistura+=forte*peso;
          sombraT+=sombra*perto*w;fundoT+=fundo*perto*w;
        }
        void misturarPacote(float tile,vec2 uv,float peso,inout vec3 cor,inout vec4 normalMix){
          if(peso<=.002)return;
          vec2 amostra=uvPacote(tile,uv);
          #if __VERSION__ >= 300
            // nível 0 fixo: com os materiais da biblioteca o atlas ganha mipmaps, que borrariam um bloco do pacote no outro
            cor+=mapTexelToLinear(textureLod(packColor,amostra,0.0)).rgb*peso;
            normalMix+=textureLod(packNormal,amostra,0.0)*peso;
          #else
            cor+=mapTexelToLinear(texture2D(packColor,amostra)).rgb*peso;
            normalMix+=texture2D(packNormal,amostra)*peso;
          #endif
        }
        void celulasSolo(vec2 p,out vec2 a,out vec2 b,out vec2 c,out vec3 peso){
          vec2 q=vec2(p.x-p.y*.57735,p.y*1.15470)*.8;
          vec2 i=floor(q),f=fract(q);
          b=i+vec2(1,0);c=i+vec2(0,1);
          if(f.x+f.y<1.0){
            a=i;peso=vec3(1.0-f.x-f.y,f.x,f.y);
          }else{
            a=i+1.0;peso=vec3(f.x+f.y-1.0,1.0-f.y,1.0-f.x);
          }
          peso=peso*peso;
          peso/=dot(peso,vec3(1.0));
        }
        vec4 varianteSolo(sampler2D mapa,vec2 uv,vec2 dx,vec2 dy,vec2 id,bool normal){
          vec2 h=soloHash(id);
          float a=h.x*6.2831853,c=cos(a),s=sin(a);
          mat2 r=mat2(c,s,-s,c);
          vec2 p=r*uv+h*31.7;
          #if __VERSION__ >= 300
            vec4 cor=textureGrad(mapa,p,r*dx,r*dy);
          #elif defined(GL_EXT_shader_texture_lod)
            vec4 cor=texture2DGradEXT(mapa,p,r*dx,r*dy);
          #else
            vec4 cor=texture2D(mapa,p);
          #endif
          if(normal){vec2 n=cor.xy*2.0-1.0;cor.xy=vec2(dot(r[0],n),dot(r[1],n))*.5+.5;}
          else{cor.rgb=mapTexelToLinear(cor).rgb;}
          return cor;
        }
        vec4 amostraSolo(sampler2D mapa,vec2 uv,vec2 a,vec2 b,vec2 c,vec3 peso,bool normal){
          vec2 dx=dFdx(uv),dy=dFdy(uv);
          return varianteSolo(mapa,uv,dx,dy,a,normal)*peso.x+
            varianteSolo(mapa,uv,dx,dy,b,normal)*peso.y+
            varianteSolo(mapa,uv,dx,dy,c,normal)*peso.z;
        }
        vec4 amostraTerrenoDistante(sampler2D mapa,vec2 uv,vec2 a,vec2 b,vec2 c,vec3 peso,bool normal,float longe){
          vec2 dx=dFdx(uv),dy=dFdy(uv);
          vec4 simples=vec4(0.0);
          if(longe>.001){
            #if __VERSION__ >= 300
              simples=textureGrad(mapa,uv,dx,dy);
            #elif defined(GL_EXT_shader_texture_lod)
              simples=texture2DGradEXT(mapa,uv,dx,dy);
            #else
              simples=texture2D(mapa,uv);
            #endif
            if(!normal)simples=mapTexelToLinear(simples);
          }
          if(longe>=.999)return simples;
          vec4 detalhe=varianteSolo(mapa,uv,dx,dy,a,normal)*peso.x+
            varianteSolo(mapa,uv,dx,dy,b,normal)*peso.y+varianteSolo(mapa,uv,dx,dy,c,normal)*peso.z;
          return mix(detalhe,simples,longe);
        }
      `+sh.fragmentShader.replace('#include <map_fragment>','').replace('#include <color_fragment>',`
        #include <color_fragment>
        #ifndef NEON_SAND_PATCH
          vec2 uvLocal=(sandWorld.xz-sandOrigin)/${marcasAreia.lado.toFixed(1)};
          if(sandPatchActive>.5&&all(greaterThanEqual(uvLocal,vec2(0)))&&all(lessThan(uvLocal,vec2(1))))discard;
        #endif
        vec2 aSolo,bSolo,cSolo;vec3 pesosSolo;
        celulasSolo(vUv*${TEXSCALE.glsl('celulas',1.45)},aSolo,bSolo,cSolo,pesosSolo);
        vec2 uvGrama=vUv*${TEXSCALE.glsl('grama',4.2)}, uvTerra=vUv*${TEXSCALE.glsl('terra',3.8)}, uvRocha=vUv*${TEXSCALE.glsl('rocha',1.5)};
        float distancia=smoothstep(24.0,130.0,length(vViewPosition));
        float terrenoDistante=smoothstep(88.0,128.0,length(vViewPosition));
        vec2 coordenadas=vUv*.47;
        float macro=coberturaSolo(coordenadas);
        float local=coberturaSolo(coordenadas*3.4+vec2(29.1,17.7));
        float pedra=smoothstep(.105,.34,pbrInclinacao+(local-.5)*.16);
        float solo=smoothstep(.49,.76,macro*.74+local*.26);
        // pintura manual (editor): terra força solo e tira a rocha; rocha força pedra; grama zera os dois (sem pintura = vPaint 0 = nada muda)
        pedra=mix(pedra,1.0,vPaint.y); solo=mix(solo,1.0,vPaint.x); pedra*=1.0-vPaint.x; solo*=1.0-vPaint.y; solo*=1.0-vPaint.z; pedra*=1.0-vPaint.z;
        vec3 gr=amostraTerrenoDistante(map,uvGrama,aSolo,bSolo,cSolo,pesosSolo,false,terrenoDistante).rgb;
        vec3 te=amostraTerrenoDistante(pbrTerra,uvTerra,aSolo,bSolo,cSolo,pesosSolo,false,terrenoDistante).rgb;
        vec3 ro=amostraTerrenoDistante(pbrRocha,uvRocha,aSolo,bSolo,cSolo,pesosSolo,false,terrenoDistante).rgb;
        vec3 detalhe=mix(mix(gr,te,solo),ro,pedra);
        // A cor de bioma continua distinguindo várzea, areia, encostas e vegetação.
        diffuseColor.rgb=mix(diffuseColor.rgb*mix(.82,.96,macro),detalhe*1.49,mix(.77,.08,distancia));
        vec4 ng=amostraTerrenoDistante(normalMap,uvGrama,aSolo,bSolo,cSolo,pesosSolo,true,terrenoDistante);
        vec4 nt=amostraTerrenoDistante(pbrNTerra,uvTerra,aSolo,bSolo,cSolo,pesosSolo,true,terrenoDistante);
        vec4 nr=amostraTerrenoDistante(pbrNRocha,uvRocha,aSolo,bSolo,cSolo,pesosSolo,true,terrenoDistante);
        vec4 pbrNormal=mix(mix(ng,nt,solo),nr,pedra);
        const float nivelAreia=${WL.toFixed(3)};
        float faixa=1.0-smoothstep(nivelAreia+1.5,nivelAreia+3.4,sandWorld.y+(local-.55)*.76);
        faixa*=(1.0-smoothstep(.08,.21,pbrInclinacao))*smoothstep(nivelAreia-.8,nivelAreia+.10,sandWorld.y);
        float pertoPacote=1.0-smoothstep(38.0,106.0,length(vViewPosition));
        if(packReady>.5&&pertoPacote>.002){
          float variacao=coberturaSolo(sandWorld.xz*.058+vec2(47.3,73.2));
          float grao=coberturaSolo(sandWorld.xz*.53+vec2(9.7,21.2))-.5;
          float cascalho=smoothstep(.14,.59,pedra+grao*.24);
          float terraExposta=smoothstep(.17,.76,solo+grao*.33);
          float pesoPedra=cascalho*.57;
          float pesoTerra=terraExposta*.53*(1.0-cascalho);
          float pesoGrama=mix(.44,.8,gramaLib)*(1.0-terraExposta)*(1.0-cascalho);   // com as gramas baixadas, a foto aparece mais
          float gramaVariada=smoothstep(.36,.68,variacao+grao*.18);
          float terraVariada=smoothstep(.27,.59,variacao+grao*.19);
          float pedraVariada=smoothstep(.32,.66,variacao+grao*.19);
          vec2 uvLocalPack=sandWorld.xz*${TEXSCALE.glsl('pacote',.48)};
          vec3 basePack=vec3(0.0);
          vec4 normalPack=vec4(0.0);
          float serapilheira=smoothstep(.44,.77,coberturaSolo(sandWorld.xz*.029+vec2(32.4,19.1)))*mix(.58,.85,gramaLib);
          misturarPacote(0.0,uvLocalPack,pesoGrama*(1.0-gramaVariada)*(1.0-serapilheira),basePack,normalPack);
          misturarPacote(9.0,uvLocalPack,pesoGrama*(1.0-gramaVariada)*serapilheira,basePack,normalPack);
          misturarPacote(1.0,uvLocalPack,pesoGrama*gramaVariada,basePack,normalPack);
          float leito=smoothstep(.36,.66,variacao-grao*.18);
          misturarPacote(2.0,uvLocalPack,pesoTerra*(1.0-terraVariada)*(1.0-leito),basePack,normalPack);
          misturarPacote(10.0,uvLocalPack,pesoTerra*(1.0-terraVariada)*leito,basePack,normalPack);
          float paredao=smoothstep(.25,.62,pbrInclinacao);
          float cascalhoMisto=pesoPedra*(1.0-paredao);
          misturarPacote(3.0,uvLocalPack,cascalhoMisto*(1.0-pedraVariada),basePack,normalPack);
          misturarPacote(11.0,uvLocalPack,cascalhoMisto*pedraVariada*(1.0-leito),basePack,normalPack);
          misturarPacote(13.0,uvLocalPack,cascalhoMisto*pedraVariada*leito,basePack,normalPack);
          misturarPacote(14.0,sandWorld.xz*${TEXSCALE.glsl('falesia',.26)},pesoPedra*paredao*(1.0-pedraVariada),basePack,normalPack);
          misturarPacote(15.0,sandWorld.xz*${TEXSCALE.glsl('falesia',.26)},pesoPedra*paredao*pedraVariada,basePack,normalPack);
          misturarPacote(4.0,uvLocalPack,pesoTerra*terraVariada,basePack,normalPack);
          float soma=pesoGrama+pesoTerra+pesoPedra;
          diffuseColor.rgb=diffuseColor.rgb*(1.0-soma*pertoPacote)+basePack*pertoPacote;
          pbrNormal=pbrNormal*(1.0-soma*pertoPacote)+normalPack*pertoPacote;
        }
        float perDet=0.0;${DET_SOLO_GLSL}
        // terra pintada no editor: terra vermelha clara, como a estrada de chão (a mancha natural continua escura)
        diffuseColor.rgb*=mix(vec3(1.0),vec3(2.4,1.65,1.2),vPaint.x);
        // materiais da biblioteca pintados: cobrem o que estava embaixo conforme o peso
        if(libOn>.5&&dot(vLib0+vLib1,vec3(1.0))+vLib2.x+vLib2.y>.004){
          float somaL=0.0,somaP=0.0,altL=0.0,mistL=0.0;vec3 corL=vec3(0.0);vec4 norL=vec4(0.0);
          float longeL=smoothstep(22.0,80.0,length(vViewPosition));
          float pertoL=1.0-smoothstep(14.0,26.0,length(vViewPosition));
          vec3 olharL=(vec4(normalize(vViewPosition),0.0)*viewMatrix).xyz,solL=vec3(0.0,1.0,0.0);
          #if NUM_DIR_LIGHTS > 0
            solL=(vec4(directionalLights[0].direction,0.0)*viewMatrix).xyz;
          #endif
          vec3 posDx=(vec4(dFdx(-vViewPosition),0.0)*viewMatrix).xyz,posDy=(vec4(dFdy(-vViewPosition),0.0)*viewMatrix).xyz;
          float sombraL=0.0,fundoL=0.0;
          float pesosL[8];
          pesosL[0]=vLib0.x;pesosL[1]=vLib0.y;pesosL[2]=vLib0.z;pesosL[3]=vLib1.x;pesosL[4]=vLib1.y;pesosL[5]=vLib1.z;pesosL[6]=vLib2.x;pesosL[7]=vLib2.y;
          for(int i=0;i<8;i++){
            if(pesosL[i]>.004)camadaLib(pesosL[i],float(i),libEsc[i],libMedia[i],libBri[i],libA[i],libB[i],longeL,pertoL,olharL,solL,posDx,posDy,corL,norL,somaL,somaP,altL,mistL,sombraL,fundoL);
          }
          if(somaL>0.0){
            float fL=ptCobertura(min(1.0,somaP),altL/somaP,mistL/somaP);
            diffuseColor.rgb=mix(diffuseColor.rgb,corL/somaL*mix(.94,1.06,macro),fL);
            pbrNormal=mix(pbrNormal,norL/somaL,fL);
            solo=max(solo,fL);pedra*=1.0-fL;faixa*=1.0-fL;
            libSombra=1.0-sombraL/somaL*fL*.75;libOclusao=1.0-fundoL/somaL*fL*.4;
          }
        }
        vec2 marcaNormal=vec2(0.0);
${SOIL2_ON?`        float alcS=1.0-smoothstep(14.0,19.4,distance(sandWorld.xz,sandFocus));   // G7: o relevo do Soil vale para areia E para grama/terra fora da faixa de areia
        vec4 mtS=vec4(0.0);vec2 soilSlS=vec2(0.0);vec3 soilDdS=vec3(0.0);
        if(alcS>.001&&soilDbg.y<.5){mtS=soilMacroAt(sandWorld.xz,soilSlS);soilDdS=soilDetalhe(sandWorld.xz,1.0-smoothstep(4.0,13.0,length(vViewPosition)));}`:''}
        if(faixa>.025){
          vec2 texAreia=sandWorld.xz*${TEXSCALE.glsl('areia',.5)};
          float hCosta=sandWorld.y-nivelAreia;
          float molhadaCosta=0.0;
          bool ondaGrande=coastWave.w>0.0&&waterTime>=coastStart&&waterTime<coastStart+26.0;
          if(hCosta<.92||ondaGrande){
            float margem=(coberturaSolo(sandWorld.xz*.59)-.5)*.075;
            molhadaCosta=alcanceAgua(sandWorld.xz,hCosta,margem);
          }
          ${costaMolhada?`{
            float costaW=shoreWeight(sandWorld.xz);
            if(costaW>0.0){
              vec4 costaR=rainMapAt (sandWorld,0.0);   // espaço antes do parêntese de propósito: materialMolhado detecta a chuva própria da pista pelo texto da chamada
              molhadaCosta=max(molhadaCosta*(1.0-costaW),smoothstep(.05,.36,costaR.z)*costaW);
            }
          }`:''}
          vec2 marcaUV=(sandWorld.xz-sandOrigin)/${marcasAreia.lado.toFixed(1)};
          vec2 marca=vec2(0);
          vec3 olhar=(vec4(normalize(vViewPosition),0.0)*viewMatrix).xyz;
          vec2 desvio=clamp(olhar.xz/max(.32,abs(olhar.y)),vec2(-1.35),vec2(1.35));
          float alcanceMarca=1.0-smoothstep(14.0,19.4,distance(sandWorld.xz,sandFocus));
${SOIL2_ON?`          float soilM=0.0,soilC=0.0;
          if(alcanceMarca>.001){   // G7: relevo físico do Soil (macro) + piso do pneu/sola (detalhe procedural)
            vec2 soilSl=soilSlS;vec4 mt=mtS;
            marca=vec2(clamp(mt.r*4.0,0.0,1.0),clamp(mt.g*3.0,0.0,1.0))*alcanceMarca;
            soilM=mt.a*alcanceMarca;soilC=mt.b*alcanceMarca;
            vec3 soilDd=soilDdS;
            marcaNormal=-(soilSl*2.4+soilDd.xy)*faixa*alcanceMarca;
            soilC=max(soilC,soilDd.z*.5);
          }`:`          if(alcanceMarca>.001){
            marca=texture2D(sandTracks,marcaUV).rg*alcanceMarca;
            #ifndef NEON_SAND_PATCH
              marcaUV+=desvio*(marca.r*.064-marca.g*.048)/${marcasAreia.lado.toFixed(1)};
            #endif
            marca=texture2D(sandTracks,marcaUV).rg*alcanceMarca;
            const vec2 texel=vec2(1.0/${marcasAreia.tamanho.toFixed(1)},0.0);
            vec2 dx=texture2D(sandTracks,marcaUV+texel.xy).rg-texture2D(sandTracks,marcaUV-texel.xy).rg;
            vec2 dz=texture2D(sandTracks,marcaUV+texel.yx).rg-texture2D(sandTracks,marcaUV-texel.yx).rg;
            marcaNormal=vec2(dot(dx,vec2(.40,-.39)),dot(dz,vec2(.40,-.39)))*faixa*alcanceMarca;
          }`}
          float pertoAreia=1.0-smoothstep(4.0,17.0,length(vViewPosition));
          if(pertoAreia>.01){
            vec2 passo=desvio*pertoAreia*.0037;
            for(int i=0;i<5;i++)if(float(i)*.20<1.0-${SOIL2_ON?'dot(texture2D(sandColor,texAreia).rgb,vec3(.3333))*1.12':'texture2D(sandHeight,texAreia).r'})texAreia-=passo;
          }
          vec3 tomAreia=amostraSolo(sandColor,texAreia,aSolo,bSolo,cSolo,pesosSolo,false).rgb;
          vec4 normalAreia=amostraSolo(sandNormal,texAreia,aSolo,bSolo,cSolo,pesosSolo,true);
          if(packReady>.5&&pertoPacote>.002){
            float tipoAreia=coberturaSolo(sandWorld.xz*.073+vec2(43.1,52.4));
            tipoAreia+=(coberturaSolo(sandWorld.xz*.67)-.5)*.13;
            float tipoSeco=smoothstep(.32,.67,tipoAreia);
            vec3 areiaPack=vec3(0.0);
            vec4 areiaNormalPack=vec4(0.0);
            float areiaFina=smoothstep(.31,.64,macro);
            misturarPacote(6.0,texAreia,(1.0-tipoSeco)*(1.0-molhadaCosta)*(1.0-areiaFina),areiaPack,areiaNormalPack);
            misturarPacote(12.0,texAreia,(1.0-tipoSeco)*(1.0-molhadaCosta)*areiaFina,areiaPack,areiaNormalPack);
            misturarPacote(7.0,texAreia,molhadaCosta,areiaPack,areiaNormalPack);
            misturarPacote(8.0,texAreia,tipoSeco*(1.0-molhadaCosta),areiaPack,areiaNormalPack);
            tomAreia=mix(tomAreia,areiaPack,.69*pertoPacote);
            normalAreia=mix(normalAreia,areiaNormalPack,.64*pertoPacote);
          }
          ${DET_AREIA_GLSL}
          float molhada=${SOIL2_ON?'max(max(sandWet*.45,molhadaCosta),soilM)':'max(sandWet*.45,molhadaCosta)'};
          vec3 areiaClara=mix(tomAreia,vec3(.54,.43,.30),.56)*mix(.94,1.13,macro);
          tomAreia=mix(areiaClara,areiaClara*vec3(.73,.71,.66),molhada)*(1.0-marca.r*.40+marca.g*(1.0-marca.r)*.40);${SOIL2_ON?`
          if(soilSnow.w>.5){float sn=1.0-smoothstep(soilSnow.z-4.0,soilSnow.z,distance(sandWorld.xz,soilSnow.xy));
            tomAreia=mix(tomAreia,vec3(.60,.64,.70)*(1.0-marca.r*.30-soilC*.14)*(1.0+marca.g*.08),sn);normalAreia.a=mix(normalAreia.a,.55,sn);}`:''}
          diffuseColor.rgb=mix(diffuseColor.rgb,tomAreia,faixa);
          vec2 ondaDir=normalize(vec2(.55,.83)+vec2(local-.50,macro-.50)*.47);
          float frente=(dot(sandWorld.xz,vec2(.55,.83))+coberturaSolo(sandWorld.xz*.11)*1.66)*10.4;
          float ondulacao=cos(frente)+.27*cos(frente*2.0+.8);
          float vento=smoothstep(.18,.78,coberturaSolo(sandWorld.xz*.19));
          vec2 relevoVento=ondaDir*ondulacao*vento*(.22+pertoAreia*.17)*(1.0-molhada*.44)*(1.0-marca.r*.89);
          normalAreia.xy+=relevoVento*.5*(1.0-smoothstep(15.0,53.0,length(vViewPosition)));
          normalAreia.a=mix(normalAreia.a,.33,molhada*.78);${SOIL2_ON?'normalAreia.a=max(.12,normalAreia.a-soilC*.12);':''}
          pbrNormal=mix(pbrNormal,normalAreia,faixa);
        }
        // Depois do alcance dos cartões, a cobertura continua na própria malha do terreno.
        float longeCapim=smoothstep(30.0,84.0,length(vViewPosition));
        float coberturaCapim=(1.0-pedra)*(1.0-solo)*(1.0-faixa)*
          smoothstep(nivelAreia+.12,nivelAreia+.4,sandWorld.y);
        float manchaCapim=smoothstep(.2,.67,coberturaCapim);
        vec3 tomCapim=mix(vec3(.27,.39,.17),vec3(.43,.51,.25),macro);
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          vec3 biomaCapim=vec3(min(vColor.r,vColor.g*.99),vColor.g,min(vColor.b,vColor.g*.82));
          tomCapim=mix(tomCapim,biomaCapim,.73);
        #endif
        tomCapim=mix(tomCapim,gr,.22*(1.0-distancia))*mix(.92,1.07,local);
        // A escala das manchas vem do material local e da cor de bioma já interpolada.
        float campoHorizon=campoDistante*smoothstep(50.0,170.0,length(vViewPosition));
        float vigor=smoothstep(.24,.73,macro*.58+local*.42);
        vec3 dossel=tomCapim*mix(.83,1.16,vigor);
        dossel.g+=.035*coberturaCapim;
        float tapete=manchaCapim*longeCapim*mix(.66,.87,campoHorizon);
        diffuseColor.rgb=mix(diffuseColor.rgb,mix(tomCapim,dossel,campoHorizon),tapete);
${SOIL2_ON?`        // G7 (grama / terra solta): o capim pisado escurece e achata; com pressão a terra aparece; molhado/encharcado vira barro escuro e liso (a trilha do pneu vem do detalhe procedural)
        if(alcS>.001&&soilDbg.z<.5){
          float wS=(1.0-faixa)*alcS;
          float profS=clamp(mtS.r*5.0,0.0,1.0),compS=clamp(mtS.b*2.6,0.0,1.0),detS=clamp(soilDdS.z*1.2,0.0,1.0);
          float pisada=max(max(profS,compS),detS)*wS;
          if(pisada>.008){
            float barro=smoothstep(.32,.8,mtS.a);
            float expoe=smoothstep(.2,.78,profS*1.1+compS*.5+detS*.45)*wS;
            float capimS=(1.0-solo)*(1.0-pedra);   // sobre capim a terra que aparece é a do subsolo; sobre terra nua o pneu só amassa e escurece o que já está lá
            vec3 chaoS=mix(diffuseColor.rgb*mix(vec3(.86,.78,.7),vec3(.5,.42,.36),barro),te*1.62*mix(vec3(1.0,.88,.72),vec3(.62,.48,.36),barro),capimS);
            diffuseColor.rgb=mix(diffuseColor.rgb*(1.0-.1*compS*wS),chaoS,expoe);
            pbrNormal.a=mix(pbrNormal.a,mix(.66,.24,barro),expoe);
            marcaNormal+=-(soilSlS*2.4+soilDdS.xy)*wS;
          }
        }`:''}
      `).replace('#include <roughnessmap_fragment>','float roughnessFactor = pbrNormal.a;')
        .replace('#include <normal_fragment_maps>',`
          vec3 mapN=pbrNormal.xyz*2.0-1.0;
          mapN.xy+=marcaNormal;
          mapN.xy*=normalScale*(1.0-distancia*.83);
          normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);
        `).replace('#include <aomap_fragment>',`#include <aomap_fragment>
          reflectedLight.directDiffuse*=libSombra*mix(1.0,libOclusao,.5); reflectedLight.directSpecular*=libSombra*libOclusao;
          reflectedLight.indirectDiffuse*=libOclusao; reflectedLight.indirectSpecular*=libOclusao;`);
    };
    material.customProgramCacheKey=()=> 'neon-solo-pbr-costa-v19'+(TEXSCALE.ativo?'-ts'+TEXSCALE.n:'')+(SOIL2_ON?'-s2b':'');
    return materialMolhado(material,.55,true);
  }
  function pedra(material){
    const t=gerar('rocha');
    material.map=t.albedo;material.normalMap=t.normalR;material.roughness=.90;material.needsUpdate=true;
    digitalizado('rocha').then(foto=>{if(foto){material.map=foto.albedo;material.normalMap=foto.normalR;material.needsUpdate=true;}});
    return material;
  }
  /* ESTRADA DE CHÃO com textura da biblioteca. MAPDATA.estradaTextura: id 'lib_...', 'vermelha' (a terra antiga, tingida) ou nada = terra clara padrão.
     Se a textura não estiver na pasta, fica a vermelha. */
  const ESTRADA_PADRAO='lib_ground079s';
  const estradas=[],libEstrada=new Map();
  const estradaEscolhida=()=>(typeof MAPDATA!=='undefined'&&MAPDATA.estradaTextura)||ESTRADA_PADRAO;
  function texturaDaBiblioteca(id){
    if(!/^lib_[a-z0-9_]+$/.test(id))return Promise.resolve(null);
    if(libEstrada.has(id))return libEstrada.get(id);
    const pasta='assets/materiais/'+id+'/',loader=new THREE.TextureLoader();
    const carga=fetch(pasta+'material.json',{cache:'no-store'}).then(r=>r.json()).then(async info=>{
      const [albedo,normais,rugoso,relevo]=await Promise.all(['cor','normal','rugosidade','altura'].map(c=>info.mapas[c]?loader.loadAsync(pasta+info.mapas[c]):null));
      const w=1024,cv=document.createElement('canvas');cv.width=cv.height=w;
      const g=cv.getContext('2d',{willReadFrequently:true});
      g.fillStyle='#8080ff';g.fillRect(0,0,w,w);if(normais)g.drawImage(normais.image,0,0,w,w);
      const mapa=g.getImageData(0,0,w,w);
      if(rugoso)g.drawImage(rugoso.image,0,0,w,w);
      const rough=rugoso?g.getImageData(0,0,w,w).data:null;
      for(let i=0;i<mapa.data.length;i+=4)mapa.data[i+3]=rough?Math.max(150,rough[i+1]):230;
      g.putImageData(mapa,0,0);
      const normalR=new THREE.CanvasTexture(cv);
      albedo.encoding=THREE.sRGBEncoding;
      for(const t of [albedo,normalR,relevo])if(t){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;t.needsUpdate=true;}
      return {albedo,normalR,relevo,metros:info.metros||2};
    }).catch(()=>null);
    libEstrada.set(id,carga);return carga;
  }
  async function vestirEstrada(e,id){
    const pedido=++e.pedido,lib=id==='vermelha'?null:await texturaDaBiblioteca(id);
    const base=lib||await e.antiga;
    if(pedido!==e.pedido||!base)return false;
    e.material.map=base.albedo;e.material.normalMap=base.normalR;e.material.needsUpdate=true;
    if(base.relevo)e.mapaAltura.value=base.relevo;
    e.variantes.estradaPropria.value=lib?1:0;
    const pedra=lib&&ESTRADA_PEDRAS.test(id)?1:0;
    e.variantes.estradaPedra.value=pedra;e.material.normalScale.setScalar(pedra?1.35:.55);   // textura de pedra: pedras bem marcadas; terra: suave
    e.variantes.escalaEstrada.value=lib?1/(lib.metros*TEXSCALE.sobre('estrada',.19)):1;
    if(TEXSCALE.ativo){const me=mediaLinear(base.albedo.image);if(me){e.variantes.detMediaE.value.set(...me);e.variantes.detForcaE.value=1;}}   // detalhe só com a média real
    e.aoVestir?.();
    return true;
  }
  /* o editor trocou a textura: vale na hora para a pista, o remendo e o barranco */
  function estradaTextura(){estradaAjustes();return Promise.all(estradas.map(e=>vestirEstrada(e,estradaEscolhida())));}
  function estradaAjustes(){
    const forca=typeof MAPDATA!=='undefined'&&MAPDATA.estradaBuracos!==undefined?+MAPDATA.estradaBuracos:1;
    for(const e of estradas){e.variantes.estradaBuracos.value=forca;}
  }
  function estrada(material, asfaltoEmenda){
    // As emendas usam dois samplers de asfalto. Reserve unidades para chuva e sombras.
    const deformarSolo=SOIL2_ON&&!asfaltoEmenda;
    const t=gerar('terra');
    const mapaAltura={value:t.altura};
    material.color.setHex(0xffffff);material.map=t.albedo;material.normalMap=t.normalR;material.roughness=1;
    material.normalScale.set(.55,.55);
    const variantes={
      estradaBarro:{value:t.albedo},estradaNBarro:{value:t.normalR},
      estradaLama:{value:t.albedo},estradaNLama:{value:t.normalR},
      alturaLama:{value:t.altura},varianteEstrada:{value:0},umidadeEstrada:umidadeVisual.valor,
      estradaPropria:{value:0},escalaEstrada:{value:1},estradaPedra:{value:0},estradaBuracos:{value:1},
      ...(TEXSCALE.ativo?{detForcaE:{value:0},detMediaE:{value:new THREE.Vector3(.5,.5,.5)}}:{})
    };
    const registro={material,mapaAltura,variantes,pedido:0,antiga:digitalizado('ground079s').then(async c=>c||await digitalizado('terra')),aoVestir:null};
    estradas.push(registro);estradaAjustes();
    material.userData.estradaRegistro=registro;
    const baseReady=vestirEstrada(registro,estradaEscolhida());
    const lamaReady=Promise.all(['ground105','ground050'].map(digitalizado)).then(([barro,lama])=>{
      if(!barro||!lama)return false;
      variantes.estradaBarro.value=barro.albedo;variantes.estradaNBarro.value=barro.normalR;
      variantes.estradaLama.value=lama.albedo;variantes.estradaNLama.value=lama.normalR;
      variantes.alturaLama.value=lama.relevo;
      variantes.varianteEstrada.value=1;
      return true;
    });
    material.userData.pacotesReady=Promise.all([baseReady,lamaReady]).then(resultados=>resultados.every(Boolean));
    material.onBeforeCompile=sh=>{
      sh.uniforms.alturaEstrada=mapaAltura;
      if(asfaltoEmenda){
        sh.uniforms.asfaltoEmenda={value:asfaltoEmenda.textura};
        sh.uniforms.tomAsfaltoEmenda={value:asfaltoEmenda.cor};
        sh.uniforms.atlasAsfaltoEmenda=asfaltoEmenda.atlas;
        sh.uniforms.atlasAtivoEmenda=asfaltoEmenda.atlasAtivo;
        sh.uniforms.atlasSRGBEmenda=asfaltoEmenda.atlasSRGB;
      }
      Object.assign(sh.uniforms,variantes);
      if(!asfaltoEmenda)Object.assign(sh.uniforms,terraTrilhas.uniformes);
      if(deformarSolo)Object.assign(sh.uniforms,{sandTracks:{value:marcasAreia.textura},soilDet:{value:marcasAreia.texturaD},sandFocus:{value:marcasAreia.foco}});
      if(rainR2())rainUniforms(sh);
      sh.vertexShader='attribute float estradaBorda,estradaUso;\nvarying float coberturaEstrada,usoEstrada;\nvarying vec3 estradaMundo;\n'+sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nestradaMundo=(modelMatrix*vec4(position,1.0)).xyz; coberturaEstrada=estradaBorda; usoEstrada=estradaUso;');
      if(!asfaltoEmenda){   // lote 1 (passo 2): desvio lateral com sinal + normal xz + liga (placements.js, malha da pista de terra); o remendo de asfalto nao tem este atributo
        sh.vertexShader='attribute vec4 estradaPista;\nvarying vec4 pistaE;\n'+sh.vertexShader.replace('coberturaEstrada=estradaBorda;','coberturaEstrada=estradaBorda; pistaE=estradaPista;');
      }
      if(asfaltoEmenda){
        sh.vertexShader='attribute float asfaltoPeso;\nattribute vec3 asfaltoUV;\nvarying float misturaAsfalto;\nvarying vec3 pinturaAsfalto;\n'+sh.vertexShader.replace(
          'coberturaEstrada=estradaBorda;', 'coberturaEstrada=estradaBorda; misturaAsfalto=asfaltoPeso; pinturaAsfalto=asfaltoUV;');
      }
      sh.fragmentShader=`${asfaltoEmenda?`uniform sampler2D asfaltoEmenda,atlasAsfaltoEmenda; uniform vec3 tomAsfaltoEmenda; uniform float atlasAtivoEmenda,atlasSRGBEmenda; varying float misturaAsfalto; varying vec3 pinturaAsfalto,sulcosEmenda;
        float hashAsf(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
        float ruidoAsf(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hashAsf(i),hashAsf(i+vec2(1.,0.)),f.x),mix(hashAsf(i+vec2(0.,1.)),hashAsf(i+vec2(1.,1.)),f.x),f.y);}`:''}
        varying vec3 estradaMundo;
        varying float coberturaEstrada,usoEstrada;${asfaltoEmenda?'':`
        varying vec4 pistaE;
        uniform sampler2D trilhaMapa;uniform vec2 trilhaFoco;`}
        uniform sampler2D alturaEstrada,alturaLama,estradaBarro,estradaNBarro,estradaLama,estradaNLama;
        uniform float varianteEstrada,umidadeEstrada,estradaPropria,escalaEstrada,estradaPedra,estradaBuracos;${TEXSCALE.ativo?`
        uniform float detForcaE;uniform vec3 detMediaE;`:''}${deformarSolo?`
        uniform sampler2D sandTracks,soilDet;uniform vec2 sandFocus;
        ${SOIL_GLSL_FN}`:''}
        ${lamaEstradaGLSL}
      `+sh.fragmentShader.replace('#include <map_fragment>',`
        vec2 uvSolo=estradaMundo.xz*${TEXSCALE.glsl('estrada',.19)}*escalaEstrada;
        vec3 nSolo=normalize(vNormal);
        vec3 p0=dFdx(-vViewPosition),p1=dFdy(-vViewPosition);
        vec2 s0=dFdx(uvSolo),s1=dFdy(uvSolo);
        vec3 tSolo=cross(p1,nSolo)*s0.x+cross(nSolo,p0)*s1.x;
        vec3 bSolo=cross(p1,nSolo)*s0.y+cross(nSolo,p0)*s1.y;
        float tamanho=max(max(dot(tSolo,tSolo),dot(bSolo,bSolo)),.00000001);
        vec3 olhar=normalize(vViewPosition);
        vec2 direcao=vec2(dot(tSolo,olhar),dot(bSolo,olhar))*inversesqrt(tamanho);
        float perto=1.0-smoothstep(13.,38.,length(vViewPosition));
        float lama=lamaEstradaEm(estradaMundo.xz,umidadeEstrada);${deformarSolo?`
        float soilDark=1.0;vec2 soilS=vec2(0.0);
        {   // G7: sulcos/bermas do Soil na estrada de terra (só shader: a altura da via não muda)
          float sf=1.0-smoothstep(14.0,19.4,distance(estradaMundo.xz,sandFocus));
          if(sf>.001){
            vec2 sl;vec4 mt=soilMacroAt(estradaMundo.xz,sl);
            vec3 dd=soilDetalhe(estradaMundo.xz,1.0-smoothstep(4.0,13.0,length(vViewPosition)));
            soilS=(sl*2.4+dd.xy)*sf;
            lama=clamp(lama+mt.a*sf*.7,0.0,1.0);
            soilDark=1.0-sf*(mt.r*.18+mt.b*.12+dd.z*.12)+sf*mt.g*.05;
          }
        }`:''}
        ${asfaltoEmenda?'':`if(perto>.01){
          vec2 passo=clamp(direcao/max(.27,abs(dot(nSolo,olhar))),vec2(-1.4),vec2(1.4))*${(.003/TEXSCALE.mult('estrada')).toFixed(5)}*perto*mix(mix(1.0,2.2,estradaPropria),5.0,estradaPedra);   // textura de pedra: bem mais funda
          float camada=0.;
          for(int i=0;i<6;i++){   // passo de 1/6 da profundidade
            float alt=texture2D(alturaEstrada,uvSolo).r;
            if(varianteEstrada>.5&&lama>.25)alt=mix(alt,texture2D(alturaLama,uvSolo).r,lama);
            if(camada<1.-alt){uvSolo-=passo;camada+=1./6.;}
          }
        }`}
        // Cascalho contínuo em coordenadas de mundo. O uso compacta uma faixa larga e irregular.
        vec2 xz=estradaMundo.xz;
        float manchas=.5+.25*sin(xz.x*.53+xz.y*.81)+.25*sin(xz.x*1.31-xz.y*.89+.4*sin(xz.y*.37));
        float compactacao=usoEstrada*mix(.18,.40,smoothstep(.22,.79,manchas));
        vec4 corEstrada=mapTexelToLinear(texture2D(map,uvSolo));
        vec4 relevoEstrada=texture2D(normalMap,uvSolo);
        if(estradaPedra>.5){   // pedra clara em cima, fresta escura: cada pedra se destaca
          float h=texture2D(alturaEstrada,uvSolo).r;
          corEstrada.rgb*=mix(1.0,mix(.45,1.35,smoothstep(.18,.72,h)),perto*.85+.15);
        }
        if(varianteEstrada>.5){
          float barro=max(compactacao*(1.0-estradaPropria),smoothstep(.13,.55,lama)*.82);   // textura escolhida: o leito seco mantém a cor dela
          float poca=smoothstep(.43,.94,lama+compactacao*.12);
          corEstrada=mix(corEstrada,mapTexelToLinear(texture2D(estradaBarro,uvSolo*.82)),barro);
          relevoEstrada=mix(relevoEstrada,texture2D(estradaNBarro,uvSolo*.82),barro);
          corEstrada=mix(corEstrada,mapTexelToLinear(texture2D(estradaLama,uvSolo*.82))*.81,poca*.82);
          relevoEstrada=mix(relevoEstrada,texture2D(estradaNLama,uvSolo*.82),poca*.92);
          relevoEstrada.a=mix(relevoEstrada.a,min(.34,relevoEstrada.a),poca*.92);
        }
        // terra vermelha/alaranjada (referências de estrada de chão), com manchas mais claras onde o leito está seco e batido
        if(estradaPropria>.5)corEstrada.rgb*=1.18;   // textura da biblioteca: cor dela (um pouco mais clara, o jogo escurece)
        else{
          float tLum=mix(dot(corEstrada.rgb,vec3(.30,.59,.11)),.19,.55);   // menos contraste de pedra: leito batido
          float tClaro=smoothstep(.38,.72,lamaRuidoV(xz*.19+3.7)*.7+lamaRuidoV(xz*1.1-9.1)*.3);
          vec3 tCor=mix(vec3(1.62,.90,.54),vec3(1.85,1.24,.82),tClaro)*tLum*1.42;
          corEstrada.rgb=mix(corEstrada.rgb,tCor,.94);
        }
        float trilha=0.0;vec2 trilhaG=vec2(0.0);
        ${asfaltoEmenda?'':`{   // marcas feitas pelos pneus dos carros (estrada-terra.js)
          float tAlc=1.0-smoothstep(70.0,94.0,distance(xz,trilhaFoco));
          if(tAlc>.001){
            const float te=.25/256.0;
            vec2 tu=xz/256.0;
            trilha=texture2D(trilhaMapa,tu).r*tAlc;
            trilhaG=vec2(texture2D(trilhaMapa,tu+vec2(te,0.0)).r-texture2D(trilhaMapa,tu-vec2(te,0.0)).r,texture2D(trilhaMapa,tu+vec2(0.0,te)).r-texture2D(trilhaMapa,tu-vec2(0.0,te)).r)*tAlc;
            float tGrao=lamaRuidoV(xz*7.0);
            float tSulco=smoothstep(.04,.55,trilha);
            corEstrada.rgb*=1.0-tSulco*mix(.20,.34,tGrao);
            relevoEstrada.a=mix(relevoEstrada.a,.62,trilha*.6);
          }
        }
        if(pistaE.w>.5){   // faixa central com mato só em estrada estreita; cascalho solto e capim junto às bordas (pistaE.w = meia largura)
          float pAd=abs(pistaE.x),pBeira=pistaE.w-pAd;
          float pRuido=lamaRuidoV(xz*.9+11.3)*.55+lamaRuidoV(xz*3.7-4.1)*.3+lamaRuidoV(xz*13.0+2.2)*.15;
          float pCentro=(1.0-smoothstep(.14,.52,pAd))*(1.0-smoothstep(2.8,4.0,pistaE.w))*(1.0-trilha);
          float pMato=smoothstep(.42,.78,lamaRuidoV(xz*1.4+5.7)*.6+lamaRuidoV(xz*5.1-1.3)*.4);
          float pSeca=1.0-smoothstep(.25,.72,lama);
          vec3 pLum=vec3(dot(corEstrada.rgb,vec3(.30,.59,.11)));
          vec3 pMatoCor=mix(vec3(.30,.33,.13),vec3(.20,.27,.10),pRuido)*(.55+pLum*1.3);
          corEstrada.rgb=mix(corEstrada.rgb,mix(corEstrada.rgb*1.14,pMatoCor,pMato*pSeca*.78),pCentro*.85);
          float pSolto=(1.0-smoothstep(1.4,2.6,pBeira))*smoothstep(.5,1.1,pBeira)*(1.0-trilha);
          corEstrada.rgb*=1.0+pSolto*(step(.72,lamaRuidoV(xz*11.0))*.45-.04);
          float pBorda=smoothstep(.55,1.0,coberturaEstrada)*(1.0-smoothstep(.0,.14,usoEstrada));
          corEstrada.rgb=mix(corEstrada.rgb,pMatoCor*.9,pBorda*.28*pMato);
        }`}
        // buracos: rasos e secos no tempo bom; com chuva enchem de água barrenta e vão sumindo enquanto o chão seca
        float buracoN=lamaRuidoV(xz*.27+31.7)*.66+lamaRuidoV(xz*.93-8.3)*.34;
        float buraco=smoothstep(.69,.77,buracoN)*smoothstep(.45,.9,coberturaEstrada);
        float agua=smoothstep(.22,.7,${rainR2()?'rmR.x':'umidadeEstrada'});
        float lamina=agua*max(smoothstep(0.0,.025,buracoN-mix(.84,.705,agua))*smoothstep(.45,.9,coberturaEstrada),smoothstep(.34,.62,trilha)*smoothstep(.42,.62,lamaRuidoV(xz*.5+14.9)));
        // buraco visível: a borda de um lado clareia e a do outro escurece, no mesmo lugar que a suspensão sente
        {
          const vec2 bL=vec2(.24,.18);   // metade do buraco no sol, metade na sombra: parece fundo, não mancha
          float bG=(lamaRuidoV(xz*4.3+2.9)-.5)*.045;   // beirada quebrada
          float bA=smoothstep(.68,.78,bG+lamaRuidoV((xz+bL)*.27+31.7)*.66+lamaRuidoV((xz+bL)*.93-8.3)*.34);
          float bB=smoothstep(.68,.78,bG+lamaRuidoV((xz-bL)*.27+31.7)*.66+lamaRuidoV((xz-bL)*.93-8.3)*.34);
          float bBorda=smoothstep(.645,.685,buracoN+bG)*(1.0-smoothstep(.685,.72,buracoN+bG));   // terra solta na beirada
          float bK=min(estradaBuracos,1.4)*smoothstep(.45,.9,coberturaEstrada);
          corEstrada.rgb*=1.0+bK*((bA-bB)*.38+bBorda*.12-buraco*.15);
        }
        ${DET_ESTRADA_GLSL}
        float variacao=mix(.92,1.06,manchas)-compactacao*.08;
        float areiaNaBorda=sin(estradaMundo.x*6.1+sin(estradaMundo.z*2.7))*sin(estradaMundo.z*5.6);
        float borda=clamp(coberturaEstrada+areiaNaBorda*min(coberturaEstrada,1.0-coberturaEstrada)*.67,0.0,1.0);
        // Retoque G7 (lama espessa): onde a pista está encharcada o albedo vira marrom saturado, mais escuro nos charcos e com grumos e respingos; o brilho vem da rugosidade (mais abaixo) e é irregular
        float mudK=smoothstep(.30,.85,lama);
        float mudGrumo=lamaRuidoV(xz*3.1+7.7)*.55+lamaRuidoV(xz*9.3-3.1)*.30+lamaRuidoV(xz*27.0+1.9)*.15;
        float mudPoca=mudK*smoothstep(.43,.60,lamaRuidoV(xz*.9+2.3)*.6+lamaRuidoV(xz*2.4-5.1)*.4);
        {
          float mudLum=dot(corEstrada.rgb,vec3(.30,.59,.11));
          vec3 mudCor=vec3(1.0,.58,.30)*mudLum*mix(.8,1.4,mudGrumo)*1.55;
          vec2 mudCel=floor(xz*17.0);float mudH=lamaHash(mudCel);vec2 mudD=fract(xz*17.0)-vec2(.5);
          float mudRespingo=step(.9,mudH)*(1.0-smoothstep(.10,.34,length(mudD)))*mudK;
          corEstrada.rgb=mix(corEstrada.rgb,mudCor,mudK*.9);
          corEstrada.rgb*=1.0-.33*mudPoca;
          corEstrada.rgb=mix(corEstrada.rgb,mudCor*1.25,mudRespingo*.5);
        }
        ${deformarSolo?'corEstrada.rgb*=mix(1.0,soilDark,.42);':''}diffuseColor*=vec4(corEstrada.rgb*variacao,1.0);
        ${asfaltoEmenda?`vec3 asfalto=tomAsfaltoEmenda+(texture2D(asfaltoEmenda,estradaMundo.xz*${TEXSCALE.glsl('asfaltoEmenda',.25)}).rgb-vec3(.27))*.52;
        vec4 atlas=texture2D(atlasAsfaltoEmenda,pinturaAsfalto.xy);
        asfalto=mix(asfalto,mix(atlas.rgb,sRGBToLinear(atlas).rgb,atlasSRGBEmenda),pinturaAsfalto.z*atlasAtivoEmenda);
        // Fim do asfalto: a rampa suave por vértice (misturaAsfalto) vira borda irregular e nítida (limiar com ruído em coordenadas de mundo), com asfalto gasto e cascalho espalhado.
        float ruidoBorda=ruidoAsf(xz*1.7)*.5+ruidoAsf(xz*6.3+7.1)*.3+ruidoAsf(xz*21.+3.7)*.2;
        float limiarBorda=mix(.16,.84,ruidoBorda);
        float asfM=smoothstep(limiarBorda-.035,limiarBorda+.035,misturaAsfalto);
        float zonaBorda=smoothstep(.04,.45,misturaAsfalto)*(1.-smoothstep(.62,.97,misturaAsfalto));
        float seixo=step(.6,ruidoAsf(xz*9.5+1.3))*zonaBorda*(1.-asfM);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.2,.185,.165)*(.7+.6*ruidoAsf(xz*33.)),seixo*.8);
        asfalto=mix(asfalto,diffuseColor.rgb*1.05,zonaBorda*asfM*step(.52,ruidoAsf(xz*14.+9.1))*.55);
        asfalto*=1.+.1*zonaBorda*asfM;
        diffuseColor.rgb=mix(diffuseColor.rgb,asfalto,asfM);
        relevoEstrada=mix(relevoEstrada,vec4(.5,.5,1.,.88),asfM);`:''}
        diffuseColor.a*=smoothstep(.015,.95,borda);
      `).replace('#include <roughnessmap_fragment>',`
          float terraSeca=1.0-smoothstep(.25,.72,lama);
          float roughnessFactor=max(relevoEstrada.a,terraSeca*.88);
        `)
        .replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          float brilhoTerra=1.0-.62*terraSeca${asfaltoEmenda?'*(1.0-asfM)':''};
          reflectedLight.directSpecular*=brilhoTerra;
          reflectedLight.indirectSpecular*=brilhoTerra;
        `)
        .replace('#include <normal_fragment_maps>',`
          vec3 mapN=relevoEstrada.xyz*2.0-1.0;
          mapN.xy*=normalScale;
          normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);${asfaltoEmenda?'':`
          normal=normalize(normal+(viewMatrix*vec4(trilhaG.x,0.0,trilhaG.y,0.0)).xyz*1.8);   // sulco das marcas de pneu`}
          if(estradaBuracos>.01){   // inclinação do buraco e da ondulação (mesmo campo de terraIrregular)
            const float be=.18;vec2 bp=estradaMundo.xz;
            vec3 h3;
            for(int i=0;i<3;i++){
              vec2 q=bp+(i==1?vec2(be,0.0):i==2?vec2(0.0,be):vec2(0.0));
              float bn=lamaRuidoV(q*.27+31.7)*.66+lamaRuidoV(q*.93-8.3)*.34;
              float v=(lamaRuidoV(q*.55+vec2(5.2,-3.4))-.5)*.075-smoothstep(.64,.80,bn)*.095;
              if(i==0)h3.x=v;else if(i==1)h3.y=v;else h3.z=v;
            }
            vec2 grad=(h3.yz-h3.xx)/be*estradaBuracos;
            normal=normalize(normal+(viewMatrix*vec4(-grad.x,0.0,-grad.y,0.0)).xyz*1.6);
          }${deformarSolo?`
          normal=normalize(normal+(viewMatrix*vec4(-soilS.x,0.0,-soilS.y,0.0)).xyz*(1.0+mudK*1.6));`:''}
          if(mudK>.01){   // grumos arredondados (altura de ruído suave, gradiente por diferenças finitas), menos na poça lisa
            vec2 gp=estradaMundo.xz;const float ge=.045;
            float g0=lamaRuidoV(gp*1.7)*.6+lamaRuidoV(gp*6.1+3.3)*.4;
            vec2 gg=vec2(lamaRuidoV((gp+vec2(ge,0.0))*1.7)*.6+lamaRuidoV((gp+vec2(ge,0.0))*6.1+3.3)*.4-g0,lamaRuidoV((gp+vec2(0.0,ge))*1.7)*.6+lamaRuidoV((gp+vec2(0.0,ge))*6.1+3.3)*.4-g0)/ge;
            normal=normalize(normal+(viewMatrix*vec4(-gg.x,0.0,-gg.y,0.0)).xyz*mudK*(1.0-mudPoca*.8)*.2);
          }
        `);
      if(rainR2()){   /* G4: a lama vem da água local (R da janela) e a pista ganha película e poças com reflexo */
        sh.fragmentShader=rainParsGLSL+sh.fragmentShader
          .replace('float lama=lamaEstradaEm(estradaMundo.xz,umidadeEstrada);','vec4 rmR=rainMapAt(estradaMundo,umidadeEstrada);float lama=lamaEstradaEm(estradaMundo.xz,rmR.x);')
          .replace('#include <lights_physical_fragment>',rainBodyGLSL('estradaMundo','umidadeEstrada',1,true,false)+'\n#include <lights_physical_fragment>');
      }
      // lama espessa (depois da película da chuva, que baixa a rugosidade de tudo): fosca-úmida, com poças lisas irregulares que refletem o céu
      sh.fragmentShader=sh.fragmentShader.replace('#include <lights_physical_fragment>',`
        if(mudK>.01){
          roughnessFactor=mix(roughnessFactor,mix(mix(.74,.9,mudGrumo),.06,mudPoca),mudK);
          vec3 mudSky=${rainR2()?'rainSky':'vec3(.35,.42,.52)'};
          #ifdef FD_LINEAR
            mudSky=fdUnDisp(mudSky);
          #endif
          float mudNv=clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
          totalEmissiveRadiance+=mudSky*(.02+.98*pow(1.0-mudNv,5.0))*mudPoca*.55;
        }
        ${asfaltoEmenda?'lamina*=1.0-asfM;':''}
        if(lamina>.001){   // água barrenta parada: lisa, nivelada e espelhando o céu
          vec3 pocaCor=mix(vec3(.24,.11,.04),vec3(.34,.20,.09),lamaRuidoV(xz*.8+1.7));
          diffuseColor.rgb=mix(diffuseColor.rgb,pocaCor,lamina);
          roughnessFactor=mix(roughnessFactor,.04,lamina);
          normal=normalize(mix(normal,normalize((viewMatrix*vec4(0.0,1.0,0.0,0.0)).xyz),lamina));
          vec3 pocaCeu=${rainR2()?'rainSky':'vec3(.35,.42,.52)'};
          #ifdef FD_LINEAR
            pocaCeu=fdUnDisp(pocaCeu);
          #endif
          float pocaNv=clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
          totalEmissiveRadiance+=pocaCeu*(.04+.96*pow(1.0-pocaNv,4.0))*lamina*.8;
        }
        #include <lights_physical_fragment>`);
    };
    material.customProgramCacheKey=()=> 'neon-estrada-terreno-v13'+(TEXSCALE.ativo?'-ts'+TEXSCALE.n:'')+(asfaltoEmenda?'-emenda':'')+(rainR2()?'-r2':'')+(deformarSolo?'-s2':'');
    material.needsUpdate=true;
    return material;
  }
  /* camada de detalhe para os materiais PBR dos objetos do editor (calçada, paralelepípedo, pedras: placements.js mapMaterial). O mesmo mapa a 1/razao do tile, uv em repetições (vUv);
     o fade vai por distância e a posição de mundo (wetPosition, do materialMolhado) deforma a uv e modula a força (sem grade legível). media/forca: uniformes {value} do material. */
  function detalheObjeto(material,media,forca,repeticoesPorTile=1){
    if(!TEXSCALE.ativo||!material||material.userData.detalhePBR)return material;
    material.userData.detalhePBR=true;
    const anterior=material.onBeforeCompile,chave=material.customProgramCacheKey();
    material.customProgramCacheKey=()=>chave+':det'+TEXSCALE.n;
    material.onBeforeCompile=function(sh,r){
      anterior.call(this,sh,r);
      sh.uniforms.detMediaO=media;sh.uniforms.detForcaO=forca;
      sh.fragmentShader='uniform vec3 detMediaO;uniform float detForcaO;\n'+sh.fragmentShader
        .replace('#include <map_fragment>',`#include <map_fragment>
          float detPO=0.0;vec2 detUO=vec2(0.0);
          #if defined(USE_MAP) && defined(USE_NORMALMAP)
          {
            vec2 wxz=wetPosition.xz;
            detPO=(1.0-smoothstep(${D.perto[0].toFixed(1)},${D.perto[1].toFixed(1)},length(vViewPosition)))*detForcaO*mix(.6,1.0,.5+.5*sin(wxz.x*.23+sin(wxz.y*.19)*1.7));
            detUO=(mat2(.8,.6,-.6,.8)*vUv+vec2(sin(wxz.x*.21+wxz.y*.13),cos(wxz.y*.17-wxz.x*.11))*.6)*${f5(D.razao/repeticoesPorTile)};
            if(detPO>.01){
              vec3 corDO=mapTexelToLinear(texture2D(map,detUO)).rgb/detMediaO;
              diffuseColor.rgb*=mix(vec3(1.0),clamp(corDO,vec3(.45),vec3(2.2)),detPO*${f5(D.albedo)});
            }
          }
          #endif`)
        .replace('vec3 mapN = texture2D( normalMap, vUv ).xyz * 2.0 - 1.0;',`vec3 mapN = texture2D( normalMap, vUv ).xyz * 2.0 - 1.0;
          if(detPO>.01){vec2 nDO=texture2D(normalMap,detUO).xy-.5;mapN.xy+=vec2(.8*nDO.x+.6*nDO.y,-.6*nDO.x+.8*nDO.y)*detPO*${f5(D.normal*2.0)};}`);
    };
    return material;
  }
  /* grão de asfalto/concreto (procedural, 128x128 periódico, uma vez): razão de albedo em R (média 0,5 = neutro; shader multiplica por 2). As vias usam um atlas de GLB com as marcações:
     o tile base NÃO pode crescer sem esticar as faixas, então o asfalto ganha só esta camada de alta frequência, em coordenadas de mundo (0,67 m por tile). */
  let graoAsfalto=null;
  function graoAsfaltoTextura(){
    if(graoAsfalto)return graoAsfalto;
    const M=128,dados=new Uint8Array(M*M*4),v=new Float32Array(M*M);
    let soma=0;
    for(let j=0;j<M;j++)for(let i=0;i<M;i++){
      const x=i/M,y=j/M,[d,,tom]=celula(x,y,22,22,203);
      const seixo=(1-s(.12,.34,d))*(tom-.5);
      const g=ruido(x,y,64,64,205)*.55+ruido(x,y,32,32,207)*.30+ruido(x,y,9,9,209)*.15;
      v[j*M+i]=1+.30*(g-.5)+.55*seixo;soma+=v[j*M+i];
    }
    const m=soma/(M*M);
    for(let k=0;k<M*M;k++){const a=k*4,c=Math.round(clamp01(v[k]/m*.5)*255);dados[a]=c;dados[a+1]=c;dados[a+2]=c;dados[a+3]=255;}
    const t=new THREE.DataTexture(dados,M,M,THREE.RGBAFormat);
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.generateMipmaps=true;t.anisotropy=8;t.needsUpdate=true;
    return graoAsfalto=t;
  }
  function detalheAsfalto(material,forca=1){   // material com `map` (atlas da via) + materialMolhado (wetPosition): só albedo
    if(!TEXSCALE.ativo||!material||material.userData.detalheAsfalto)return material;
    material.userData.detalheAsfalto=true;
    const un={value:graoAsfaltoTextura()},fo={value:forca};
    const anterior=material.onBeforeCompile,chave=material.customProgramCacheKey();
    material.customProgramCacheKey=()=>chave+':asf'+TEXSCALE.n;
    material.onBeforeCompile=function(sh,r){
      anterior.call(this,sh,r);
      sh.uniforms.asfGrao=un;sh.uniforms.asfForca=fo;
      sh.fragmentShader='uniform sampler2D asfGrao;uniform float asfForca;\n'+sh.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
        {
          float pAsf=(1.0-smoothstep(${D.perto[0].toFixed(1)},${D.perto[1].toFixed(1)},length(vViewPosition)))*asfForca;
          if(pAsf>.01){
            vec2 wA=wetPosition.xz;
            float g=texture2D(asfGrao,mat2(.8,.6,-.6,.8)*wA*1.5+vec2(sin(wA.x*.17+wA.y*.11),cos(wA.y*.13-wA.x*.09))*.5).r*2.0;
            diffuseColor.rgb*=mix(1.0,clamp(g,.55,1.8),pAsf*${f5(D.albedo*.8)});
          }
        }`);
    };
    return material;
  }
  return {terreno,pedra,estrada,estradaTextura,mediaLinear,detalheObjeto,detalheAsfalto};
})();

const umidadeVisual={valor:{value:0},chuva:{value:0},tempo:{value:0}};
/* LAMA-RUIDO:INICIO
   Mapa de depressões/lama da estrada de terra: value noise de 3 escalas (~97/41/17 m, eixos girados 37 e 61 graus)
   com domain warp (~143 m, 46 m de amplitude). Sem períodos: o hash não repete e cada oitava tem eixo e escala próprios.
   O JS (CPU: car-physics.js sampleCarGround) e o GLSL (pista de terra, estrada() abaixo) são o MESMO algoritmo:
   mesmas constantes (LAMA_RUIDO) e o mesmo hash fract (Hoskins hash12) emulado em float32 com Math.fround.
   Diferença esperada CPU x GPU: < 1e-3 (arredondamento fp32 da GPU). tools/test-materials.js extrai este bloco. */
const LAMA_RUIDO={warpEsc:1/143,warpAmp:46,esc:[1/97,1/41,1/17],pesos:[.52,.29,.19],ganho:2.35};
const lamaF=Math.fround,lamaFr=v=>v-Math.floor(v);
function lamaHash(x,z){
  const k=lamaF(.1031),c=lamaF(33.33),qx0=lamaFr(lamaF(x*k)),qz0=lamaFr(lamaF(z*k));
  const d=lamaF(lamaF(lamaF(qx0*lamaF(qz0+c))+lamaF(qz0*lamaF(qx0+c)))+lamaF(qx0*lamaF(qx0+c)));
  const qx=lamaF(qx0+d),qz=lamaF(qz0+d);
  return lamaFr(lamaF(lamaF(qx+qz)*qx));
}
function lamaRuidoV(x,z){
  const ix=Math.floor(x),iz=Math.floor(z),fx=x-ix,fz=z-iz,ux=fx*fx*(3-2*fx),uz=fz*fz*(3-2*fz);
  const a=lamaHash(ix,iz),b=lamaHash(ix+1,iz),c=lamaHash(ix,iz+1),d=lamaHash(ix+1,iz+1);
  return (a+(b-a)*ux)*(1-uz)+(c+(d-c)*ux)*uz;
}
/* ESTRADA DE CHÃO ESBURACADA (só a suspensão sente: car-physics.js soma isto no ponto de cada roda). Os buracos são os MESMOS que o shader da pista desenha.
   MAPDATA.estradaBuracos: 0 = lisa, 1 = normal, 2 = muito ruim. Textura pedregosa dá mais trepidação. */
const ESTRADA_PEDRAS=/gravel|rock|stone|pebble|cobble|brita|pedra|ground0(78|81|85)/i;
const estradaPedregosa=()=>ESTRADA_PEDRAS.test((typeof MAPDATA!=='undefined'&&MAPDATA.estradaTextura)||'');
function terraIrregular(x,z){
  const forca=typeof MAPDATA!=='undefined'&&MAPDATA.estradaBuracos!==undefined?+MAPDATA.estradaBuracos:1;
  if(!(forca>0))return 0;
  const n=lamaRuidoV(x*.27+31.7,z*.27+31.7)*.66+lamaRuidoV(x*.93-8.3,z*.93-8.3)*.34;
  const t=Math.max(0,Math.min(1,(n-.64)/.16)),buraco=t*t*(3-2*t)*.095;              // até ~9 cm
  const onda=(lamaRuidoV(x*.55+5.2,z*.55-3.4)-.5)*.075;                             // ondulação de ~2 m: o carro balança
  const pedra=(lamaRuidoV(x*1.7-1.3,z*1.7+7.9)-.5)*(estradaPedregosa()?.05:.024);   // trepidação miúda
  return forca*1.25*(onda+pedra-buraco);
}
function lamaCampo(x,z){
  const E=LAMA_RUIDO;
  const px=x+(lamaRuidoV(x*E.warpEsc+17.3,z*E.warpEsc+4.1)-.5)*E.warpAmp;
  const pz=z+(lamaRuidoV(x*E.warpEsc-9.7,z*E.warpEsc+31.9)-.5)*E.warpAmp;
  const a=lamaRuidoV((px*.79864+pz*.60182)*E.esc[0]+3.1,(pz*.79864-px*.60182)*E.esc[0]-8.2);
  const b=lamaRuidoV((px*.48481+pz*.87462)*E.esc[1]-5.3,(pz*.48481-px*.87462)*E.esc[1]+12.7);
  const c=lamaRuidoV(px*E.esc[2]+21.9,pz*E.esc[2]-14.3);
  const f=a*E.pesos[0]+b*E.pesos[1]+c*E.pesos[2];
  return Math.min(1,Math.max(0,.5+(f-.5)*E.ganho));
}
function lamaEstradaEm(x,z,umidade=umidadeVisual.valor.value){
  return smooth(.24,.79,umidade)*lerp(.42,1,smooth(.14,.85,lamaCampo(x,z)));
}
const lamaEstradaGLSL=`
  float lamaHash(vec2 p){
    vec3 q=fract(vec3(p.xyx)*.1031);
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float lamaRuidoV(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(lamaHash(i),lamaHash(i+vec2(1.0,0.0)),f.x),mix(lamaHash(i+vec2(0.0,1.0)),lamaHash(i+vec2(1.0,1.0)),f.x),f.y);
  }
  float lamaCampo(vec2 p){
    vec2 q=p+vec2(lamaRuidoV(p*${LAMA_RUIDO.warpEsc.toFixed(8)}+vec2(17.3,4.1)),lamaRuidoV(p*${LAMA_RUIDO.warpEsc.toFixed(8)}+vec2(-9.7,31.9)))*${LAMA_RUIDO.warpAmp.toFixed(1)}-vec2(${(LAMA_RUIDO.warpAmp/2).toFixed(1)});
    float a=lamaRuidoV(vec2(dot(q,vec2(.79864,.60182)),dot(q,vec2(-.60182,.79864)))*${LAMA_RUIDO.esc[0].toFixed(8)}+vec2(3.1,-8.2));
    float b=lamaRuidoV(vec2(dot(q,vec2(.48481,.87462)),dot(q,vec2(-.87462,.48481)))*${LAMA_RUIDO.esc[1].toFixed(8)}+vec2(-5.3,12.7));
    float c=lamaRuidoV(q*${LAMA_RUIDO.esc[2].toFixed(8)}+vec2(21.9,-14.3));
    float f=a*${LAMA_RUIDO.pesos[0].toFixed(2)}+b*${LAMA_RUIDO.pesos[1].toFixed(2)}+c*${LAMA_RUIDO.pesos[2].toFixed(2)};
    return clamp(.5+(f-.5)*${LAMA_RUIDO.ganho.toFixed(2)},0.0,1.0);
  }
  float lamaEstradaEm(vec2 p,float umidade){
    return smoothstep(.24,.79,umidade)*mix(.42,1.0,smoothstep(.14,.85,lamaCampo(p)));
  }
`;
/* LAMA-RUIDO:FIM */
/* ============================ G4 — superfícies molhadas por posição (rain.js + sky.js) ============================
   Com `RAIN2_ON` (sky.js; `?norain2=1` desliga e tudo abaixo vira o shader antigo, byte a byte) materialMolhado e a pista de terra leem a textura de janela rainMapU.wet
   (R molhado, G poça, B saturação do solo, A exposição, em mundo, 256 m ao redor da câmera, células de 2 m, bilinear) e rainMapU.cover (topo da cobertura): o escurecimento dos poros
   e a película acompanham a água que a simulação realmente depositou (e que continua lá depois da chuva, secando); a poça (só em terreno/pista) é uma lâmina d'água plana com
   ondulação de gotas, rugosidade ~0,04 e reflexo de Fresnel (F0 = 0,02) da cor do céu (sem SSR: reflexo do horizonte/zênite por uniforme, mais o brilho do sol pelo GGX do material).
   Fora da janela vale a média dela (rainMapU.far); coberturas (telhados): quem está abaixo do topo fica seco, quem está no topo/acima recebe a chuva normal. */
const rainR2=()=>typeof RAIN2_ON!=='undefined'&&RAIN2_ON;
const rainParsGLSL=`
  precision highp sampler2D;
  uniform sampler2D rainMap,rainCover;
  uniform vec3 rainOrg,rainSky;
  uniform float rainAny,rainFar,rainOn,rainTime,rainRainy;
  float rnH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
  float rnN(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(rnH(i),rnH(i+vec2(1.0,0.0)),f.x),mix(rnH(i+vec2(0.0,1.0)),rnH(i+vec2(1.0,1.0)),f.x),f.y);}
  // x = molhado, y = poça, z = saturação, w = exposição. Fora da janela: molhado = fallback (média da janela), sem poça, exposto.
  vec4 rainMapAt(vec3 p,float fallback){
    if(rainOn<.5||rainAny<.004)return vec4(fallback,0.0,0.0,1.0);
    vec2 ruv=(p.xz-rainOrg.xy)*rainOrg.z,ed=min(ruv,1.0-ruv);
    float inWin=smoothstep(0.0,.1,min(ed.x,ed.y));
    vec2 cuv=clamp(ruv,vec2(.002),vec2(.998));
    vec4 rm=texture2D(rainMap,cuv);
    float expo=rm.a,wet=rm.r;
    if(expo<.9){   // célula (parcialmente) coberta: quem está no topo da cobertura ou acima (telhado, parte de cima) recebe a chuva normal
      vec4 cv=texture2D(rainCover,cuv);
      float top=((cv.r*255.0*256.0+cv.g*255.0)/65535.0)*1024.0-200.0;
      float roof=smoothstep(top-.8,top-.2,p.y);
      wet=mix(wet,max(fallback,rainFar),roof*cv.b);expo=mix(expo,1.0,roof);
    }
    return vec4(mix(fallback,wet,inWin),rm.g*inWin,rm.b*inWin,mix(1.0,expo,inWin));
  }
  // ondulações de gota: duas grades de células com anel que cresce e some; devolve o gradiente (x,z) da altura da lâmina
  vec2 rainRipple(vec2 p,float t,float amt){
    vec2 g=vec2(0.0);
    for(int k=0;k<2;k++){
      vec2 q=p*(1.7+float(k)*1.3)+float(k)*17.31,id=floor(q),f=fract(q)-.5;
      float h=rnH(id+float(k)*5.7);
      vec2 c=(vec2(rnH(id+3.1),rnH(id+8.9))-.5)*.5;
      float age=fract(t*(.9+h*.5)+h*7.0),act=step(h,amt);
      vec2 d=f-c;float r=length(d),ring=r-age*.45;
      g+=d/(r+1e-3)*cos(ring*42.0)*exp(-ring*ring*150.0)*(1.0-age)*(1.0-age)*.42*act;
    }
    return g;
  }
`;
/* corpo injetado antes de lights_physical_fragment. pos: expressão vec3 da posição em mundo; base: molhado escalar fora da janela; ret: retenção do material;
   poca: o material pode ter poça; fluxo: escorrimento em faces verticais (só materialMolhado, que declara wetRain/wetTime/wetDrops);
   asfalto (item 11, ruas): a pista desenhada pela malha de Roads (uv.y = posição transversal) ganha lâmina fina na sarjeta (escorrimento de Rain.runoffAt, canal A da cobertura), poça só junto ao meio-fio
   (cresce com a profundidade), gotas/respingos sobre a pista só durante a chuva (gotas-mascara.png, o mesmo `wetDrops` do molhado) e anéis nas poças */
function rainBodyGLSL(pos,base,ret,poca,fluxo,asfalto){
  return `
    vec4 rmA=rainMapAt(${pos},${base});
    float rwet=rmA.x,rpud=rmA.y,rexp=rmA.w;
    if(rwet>.003||rpud>.003){
      vec3 wetNormal=normalize((vec4(normal,0.0)*viewMatrix).xyz);
      float vertical=1.0-smoothstep(.24,.84,abs(wetNormal.y));
      float top=smoothstep(.1,.83,wetNormal.y);
      float nearWet=1.0-smoothstep(8.0,34.0,length(vViewPosition));
      float film=rwet*${ret.toFixed(2)}*mix(.78,1.0,top);
      float puddle=0.0;
      ${poca?`if(rpud>.003&&top>.35){
        float nz=rnN(${pos}.xz*.85)*.6+rnN(${pos}.xz*2.6+7.3)*.4;
        puddle=smoothstep(.42,.60,rpud+(nz-.5)*.6)*smoothstep(.5,.86,wetNormal.y);
      }`:''}
      ${asfalto?`float latN=0.0,kerbD=99.0;
      #ifdef USE_MAP
        latN=clamp(abs(vUv.y-.5)/.36,0.0,1.0);kerbD=(1.0-latN)*7.0;   // v = .14..86 na pista: distância aproximada (m) ao meio-fio (pistas de 14-16 m)
      #endif
      vec2 ruvA=(${pos}.xz-rainOrg.xy)*rainOrg.z,edA=min(ruvA,1.0-ruvA);
      float flowA=(1.0-texture2D(rainCover,clamp(ruvA,vec2(.002),vec2(.998))).a)*smoothstep(0.0,.1,min(edA.x,edA.y));
      float flowS=smoothstep(.02,.45,flowA),lam=flowS*(1.0-smoothstep(.12,mix(.4,1.0,flowS),kerbD))*smoothstep(.5,.86,wetNormal.y);
      puddle=puddle*(1.0-smoothstep(mix(.25,1.2,smoothstep(.3,.95,rpud)),mix(.55,2.4,smoothstep(.3,.95,rpud)),kerbD));
      puddle=max(puddle,lam*.85);`:''}
      float flow=0.0;
      ${fluxo?`{
        float streak=pow(.5+.5*sin(dot(wetPosition.xz,vec2(17.1,19.7))+sin(wetPosition.x*5.4)*2.0),12.0);
        flow=streak*vertical*nearWet*wetRain*rexp*(.5+.5*sin(wetPosition.y*15.0+wetTime*9.0));
        if(wetDropsReady>.5&&wetRain>.025&&nearWet>.01){
          vec2 uvGota=vec2(wetPosition.x*.72+wetPosition.z*.56,wetPosition.y*.78-wetTime*.24);
          flow=mix(flow,texture2D(wetDrops,uvGota).r*vertical*nearWet*wetRain*rexp,.57);
        }
      }`:''}
      diffuseColor.rgb*=1.0-film*.20;
      roughnessFactor=mix(roughnessFactor,min(roughnessFactor,.30+vertical*.12),film*.75*(1.0-puddle));
      vec3 skyR=rainSky;
      #ifdef FD_LINEAR
        skyR=fdUnDisp(skyR);
      #endif
      if(puddle>.002){
        diffuseColor.rgb*=1.0-puddle*.45;
        roughnessFactor=mix(roughnessFactor,.04,puddle);
        vec2 rp=rainRipple(${pos}.xz,rainTime,rainRainy*rexp);
        vec3 nw=normalize(vec3(rp.x,1.0,rp.y));
        normal=normalize(mix(normal,normalize((viewMatrix*vec4(nw,0.0)).xyz),puddle*.9));
      }
      ${asfalto?`float beads=0.0;
      if(rainRainy>.03&&wetDropsReady>.5&&rexp>.5&&top>.5){   // gotas e respingos sobre o asfalto: só com chuva (seco ou pós-chuva = sem gotas), perto da câmera
        float nearA=1.0-smoothstep(5.0,26.0,length(vViewPosition));
        if(nearA>.01){
          // gotas de ~1-3 cm: a máscara estática (3,4 repetições/m) vezes uma cópia que deriva devagar; onde as duas coincidem há gota, e a coincidência muda com o tempo (nascem, estouram e voltam)
          float m1=texture2D(wetDrops,${pos}.xz*3.4).r,m2=texture2D(wetDrops,${pos}.xz*2.1+vec2(17.3,5.1)+vec2(rainTime*.071,rainTime*.043)*(.5+rainRainy)).r;
          beads=m1*m2*nearA*smoothstep(.04,.4,rwet)*(1.0-puddle)*smoothstep(.03,.5,rainRainy);
        }
      }`:''}
      float nv=clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
      float fres=.02+.98*pow(1.0-nv,5.0);
      // película (molhado sem lâmina): com o tempo bom/pós-chuva o reflexo é FOSCO e tingido pelo próprio material (cor do albedo na luminância do céu), não o azul do céu
      // somado direto: o céu azul somado em areia laranja dava violeta/rosa em ângulo rasante (G6). Durante a chuva o reflexo vai para o tom frio (azul-cinza dessaturado) da
      // luz difusa de céu coberto, que é o que dá a cor fria do chão em tempestade (G4). A poça (lâmina d'água) sempre reflete a cor do céu.
      float skyLum=dot(skyR,vec3(.30,.59,.11));
      vec3 filmAlb=diffuseColor.rgb;float filmLum=dot(filmAlb,vec3(.30,.59,.11));
      vec3 filmWarm=mix(vec3(1.0),min(filmAlb/max(filmLum,.004),vec3(1.8)),.78);
      vec3 filmCool=mix(vec3(1.0),skyR/max(skyLum,.004),.85);
      vec3 filmC=skyLum*mix(filmWarm,filmCool,clamp(rainRainy*1.3,0.0,1.0));
      ${asfalto?`roughnessFactor=mix(roughnessFactor,.05,beads*.85);diffuseColor.rgb*=1.0-beads*.2;
      totalEmissiveRadiance+=skyR*(.3+1.0*fres)*beads;   // a gota é uma lente: reflete o céu mesmo de frente (o asfalto molhado em si é escuro)`:''}
      totalEmissiveRadiance+=skyR*fres*puddle*.9+filmC*min(fres,.55)*film*(1.0-puddle)*.40*mix(.3,1.0,top)+vec3(.04,.057,.078)*flow;
    }
  `;
}
function rainUniforms(sh){
  const U=rainMapU;
  sh.uniforms.rainMap=U.wet;sh.uniforms.rainCover=U.cover;sh.uniforms.rainOrg=U.org;sh.uniforms.rainSky=U.sky;
  sh.uniforms.rainAny=U.any;sh.uniforms.rainFar=U.far;sh.uniforms.rainOn=U.on;sh.uniforms.rainTime=U.time;sh.uniforms.rainRainy=U.rainy;
}
const materiaisMolhados=new WeakSet();
const mascaraGotas={value:null},gotasImportadas={value:0};
let gotasReady;
/* máscara de gotas (gotas-mascara.png, 512²): carregada uma vez; materialMolhado e os veículos (vehicle-look.js, item 12 parte B) usam o mesmo uniforme */
function gotasCarregar(){
  if(!gotasReady){
    gotasReady=new THREE.TextureLoader().loadAsync('assets/world/texturas-pbr/gotas-mascara.png').then(mapa=>{
      mapa.wrapS=mapa.wrapT=THREE.RepeatWrapping;
      mapa.anisotropy=4;
      mascaraGotas.value=mapa;gotasImportadas.value=1;
      return true;
    }).catch(()=>false);
  }
  return gotasReady;
}
/* a malha deformável cobre o terreno perto do jogador: leva junto a pintura do chão (só quando há pintura na janela) */
function pinturaNaJanela(g){
  const P=g.attributes.position,n=P.count;let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
  for(const i of [0,n-1]){x0=Math.min(x0,P.getX(i));x1=Math.max(x1,P.getX(i));z0=Math.min(z0,P.getZ(i));z1=Math.max(z1,P.getZ(i));}
  let tem=false;
  for(let z=z0;!tem&&z<=z1+1;z+=CS/2)for(let x=x0;!tem&&x<=x1+1;x+=CS/2)for(let k=0;k<TerrenoDetalhe.CANAIS;k++)if(TerrenoDetalhe.pintura(x,z,k)>0){tem=true;break;}
  if(!tem&&!g.userData.pintada)return;
  if(!g.attributes.aPaint){g.setAttribute('aPaint',new THREE.BufferAttribute(new Uint8Array(n*4),4,true));[3,3,2].forEach((t,i)=>g.setAttribute('aLib'+i,new THREE.BufferAttribute(new Uint8Array(n*t),t,true)));}
  const alvos=[g.attributes.aPaint,g.attributes.aLib0,g.attributes.aLib1,g.attributes.aLib2],passo=.5;
  const cache=new Map(),ler=(x,z)=>{const chave=Math.round(x/passo)*100000+Math.round(z/passo);let v=cache.get(chave);if(!v){v=[];for(let k=0;k<TerrenoDetalhe.CANAIS;k++)v.push(tem?TerrenoDetalhe.pintura(x,z,k):0);cache.set(chave,v);}return v;};
  for(let i=0;i<n;i++){
    const v=ler(P.getX(i),P.getZ(i));
    for(let k=0;k<TerrenoDetalhe.CANAIS;k++){const a=k<4?0:1+((k-4)/3|0),c=k<4?k:(k-4)%3;alvos[a].array[i*alvos[a].itemSize+c]=v[k];}
  }
  for(const a of alvos)a.needsUpdate=true;
  g.userData.pintada=tem;
}
function materialMolhado(material, retencao=1, poca=false, asfalto=false){
  if(!material?.isMeshStandardMaterial||material.transparent||materiaisMolhados.has(material))return material;
  gotasCarregar();
  materiaisMolhados.add(material);
  const compilar=material.onBeforeCompile;
  const chave=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>chave+':chuva:'+retencao+(rainR2()?':r2'+(poca?'p':'')+(asfalto?'a':''):'');
  material.onBeforeCompile=function(shader,renderizador){
    compilar.call(this,shader,renderizador);
    shader.uniforms.wetness=umidadeVisual.valor;
    shader.uniforms.wetRain=umidadeVisual.chuva;
    shader.uniforms.wetTime=umidadeVisual.tempo;
    shader.uniforms.wetDrops=mascaraGotas;
    shader.uniforms.wetDropsReady=gotasImportadas;
    shader.vertexShader='varying vec3 wetPosition;\n'+shader.vertexShader.replace('#include <worldpos_vertex>',`
      #include <worldpos_vertex>
      vec4 wetWorld=vec4(transformed,1.0);
      #ifdef USE_INSTANCING
        wetWorld=instanceMatrix*wetWorld;
      #endif
      wetPosition=(modelMatrix*wetWorld).xyz;
    `);
    if(rainR2()){   /* G4: molhado/poça por posição (ver rainParsGLSL); o ramo antigo abaixo fica intacto para ?norain2=1 */
      rainUniforms(shader);
      if(shader.fragmentShader.includes('rainMapAt('))return;   // a pista (estrada()) já injetou a chuva própria: não duplicar
      shader.fragmentShader=`
        varying vec3 wetPosition;
        uniform float wetness,wetRain,wetTime,wetDropsReady;
        uniform sampler2D wetDrops;
        `+rainParsGLSL+shader.fragmentShader.replace('#include <lights_physical_fragment>',rainBodyGLSL('wetPosition','wetness',retencao,poca,true,asfalto)+'\n#include <lights_physical_fragment>');
      return;
    }
    shader.fragmentShader=`
      varying vec3 wetPosition;
      uniform float wetness,wetRain,wetTime,wetDropsReady;
      uniform sampler2D wetDrops;
      `+shader.fragmentShader.replace('#include <lights_physical_fragment>',`
        if(wetness>.003){
          vec3 wetNormal=normalize((vec4(normal,0.0)*viewMatrix).xyz);
          float vertical=1.0-smoothstep(.24,.84,abs(wetNormal.y));
          float top=smoothstep(.1,.83,wetNormal.y);
          float pool=.55+.45*sin(wetPosition.x*.43+sin(wetPosition.z*.29))*sin(wetPosition.z*.57+wetPosition.x*.27);
          float film=wetness*${retencao.toFixed(2)}*mix(.62,.88,top*pool);
          float nearWet=1.0-smoothstep(8.0,34.0,length(vViewPosition));
          float streak=pow(.5+.5*sin(dot(wetPosition.xz,vec2(17.1,19.7))+sin(wetPosition.x*5.4)*2.0),12.0);
          float flow=streak*vertical*nearWet*wetRain*(.5+.5*sin(wetPosition.y*15.0+wetTime*9.0));
          vec2 dropCell=wetPosition.xz*2.9;
          float seed=fract(sin(dot(floor(dropCell),vec2(21.27,84.61)))*14731.21);
          float dropAge=fract(wetTime*2.7+seed);
          vec2 dropOffset=fract(dropCell)-vec2(.3+seed*.39,.31+fract(seed*8.31)*.38);
          float splash=exp(-dot(dropOffset,dropOffset)*180.0)*(1.0-smoothstep(.0,.19,dropAge));
          splash*=top*nearWet*wetRain;
          if(wetDropsReady>.5&&wetRain>.025&&nearWet>.01){
            vec2 uvGota=vec2(wetPosition.x*.72+wetPosition.z*.56,wetPosition.y*.78-wetTime*.24);
            float gota=texture2D(wetDrops,uvGota).r;
            flow=mix(flow,gota*vertical*nearWet*wetRain,.57);
            splash*=.55+.85*texture2D(wetDrops,wetPosition.xz*.79+vec2(wetTime*.081)).r;
          }
          diffuseColor.rgb*=1.0-film*.32;
          roughnessFactor=mix(roughnessFactor,min(roughnessFactor,.14+vertical*.14),film);
          float sheen=pow(1.0-max(0.0,dot(normal,normalize(vViewPosition))),4.0);
          totalEmissiveRadiance+=vec3(.15,.22,.30)*(film*sheen*(.35+pool*.65)+flow*.26+splash*.16);
        }
        #include <lights_physical_fragment>
      `);
  };
  material.needsUpdate=true;
  return material;
}


/* Atlas móvel de compactação. R guarda o sulco e G a areia empurrada para a borda. (G6; o G7 — solo deformável, mais abaixo — o substitui, e ?nosoil2=1 volta a usar exatamente este.) */
const marcasAreiaG6=(()=>{
  const n=768,lado=48,passo=lado/n,origem=new THREE.Vector2(1e6,1e6),foco=new THREE.Vector2();
  const blocos=new Map(),resBloco=32,vida=120,pausa=38;
  const ativa={value:0};
  const mapa=new Uint8Array(n*n*4);
  const textura=new THREE.DataTexture(mapa,n,n,THREE.RGBAFormat);
  textura.minFilter=textura.magFilter=THREE.LinearFilter;
  textura.needsUpdate=true;
  let alterado=false,temMarcas=false,remontar=false,fonte=null,materialFonte=null,malha=null;
  let tempo=0,ultimaReconstrucao=-Infinity,ultimoEnvio=-Infinity;
  function configurar(geometria,material){
    if(!renderer.capabilities.vertexTextures)return;
    fonte=geometria;materialFonte=material;
  }
  function prepararMalha(){
    if(!temMarcas||!fonte||origem.x<X0||origem.y<Z0||origem.x+lado>X1||origem.y+lado>Z1){
      ativa.value=0;
      if(malha)malha.visible=false;
      return;
    }
    if(!malha){
      const segmentos=400;
      const g=new THREE.PlaneGeometry(lado,lado,segmentos,segmentos).rotateX(-Math.PI/2);
      g.setAttribute('color',new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*3),3));
      const material=materialFonte.clone();
      material.defines={...material.defines,NEON_SAND_PATCH:1};
      material.onBeforeCompile=materialFonte.onBeforeCompile;
      material.customProgramCacheKey=materialFonte.customProgramCacheKey;
      material.extensions={...materialFonte.extensions};
      materialFonte.userData.ready.then(()=>{
        material.map=materialFonte.map;
        material.normalMap=materialFonte.normalMap;
        material.needsUpdate=true;
      });
      malha=new THREE.Mesh(g,material);
      malha.name='areia deformável';
      malha.receiveShadow=true;
      scene.add(malha);
      remontar=true;
    }
    if(remontar){
      const {position,normal,color,uv}=malha.geometry.attributes;
      const baseNormal=fonte.attributes.normal.array,baseColor=fonte.attributes.color.array;
      const grade=Math.round(Math.sqrt(position.count)),passoMalha=lado/(grade-1);
      for(let i=0;i<position.count;i++){
        const x=origem.x+(i%grade)*passoMalha,z=origem.y+Math.floor(i/grade)*passoMalha;
        const fx=(x-X0)/CS,fz=(z-Z0)/CS;
        const ix=Math.min(NX-1,Math.floor(fx)),iz=Math.min(NZ-1,Math.floor(fz));
        const tx=fx-ix,tz=fz-iz,a=iz*W1+ix;
        const superior=tx+tz<=1;
        const i0=superior?a:a+W1+1, i1=a+1,i2=a+W1;
        const u=superior?tx:1-tz,v=superior?tz:1-tx,w=1-u-v;
        const h=HG[i0]*w+HG[i1]*u+HG[i2]*v+TerrenoDetalhe.altura(x,z);
        position.setXYZ(i,x,h,z);
        uv.setXY(i,x*.10,z*.10);
        for(let k=0;k<3;k++){
          const j=i*3+k;
          normal.array[j]=baseNormal[i0*3+k]*w+baseNormal[i1*3+k]*u+baseNormal[i2*3+k]*v;
          color.array[j]=baseColor[i0*3+k]*w+baseColor[i1*3+k]*u+baseColor[i2*3+k]*v;
        }
      }
      for(const atributo of [position,normal,color,uv])atributo.needsUpdate=true;
      pinturaNaJanela(malha.geometry);
      malha.geometry.computeBoundingSphere();
      malha.geometry.boundingSphere.radius+=.12;
      remontar=false;
    }
    malha.visible=true;
    ativa.value=1;
  }
  function reconstruir(){
    const estavaMarcado=temMarcas;
    mapa.fill(0);
    temMarcas=false;
    const ox=Math.round(origem.x/passo),oz=Math.round(origem.y/passo);
    for(const [chave,bloco] of blocos){
      if(tempo-bloco.ultimo>=vida){blocos.delete(chave);continue;}
      const x=bloco.x*resBloco-ox,z=bloco.z*resBloco-oz;
      if(x<=-resBloco||z<=-resBloco||x>=n||z>=n)continue;
      for(let j=Math.max(0,-z);j<Math.min(resBloco,n-z);j++)for(let i=Math.max(0,-x);i<Math.min(resBloco,n-x);i++){
        const k=j*resBloco+i,valor=bloco.valores[k];
        if(!valor)continue;
        const peso=1-smooth(pausa,vida,tempo-bloco.tempos[k]);
        const p=((z+j)*n+x+i)*4;
        mapa[p]=Math.round((valor&255)*peso);
        mapa[p+1]=Math.round((valor>>>8)*peso);
        temMarcas||=mapa[p]>0||mapa[p+1]>0;
      }
    }
    alterado||=estavaMarcado||temMarcas;
    ultimaReconstrucao=tempo;
  }
  function centralizar(x,z,agora=performance.now()*.001){
    foco.set(x,z);
    tempo=agora;
    const deslocou=Math.abs(x-origem.x-lado/2)>=4||Math.abs(z-origem.y-lado/2)>=4;
    if(!deslocou){
      if(blocos.size&&tempo-ultimaReconstrucao>.55)reconstruir();
      return;
    }
    const nx=Math.floor((x-lado/2)/passo)*passo,nz=Math.floor((z-lado/2)/passo)*passo;
    origem.set(nx,nz);
    remontar=true;
    if(blocos.size||temMarcas)reconstruir();
  }
  function gravar(i,j,sulco,borda){
    const x=Math.round(origem.x/passo)+i,z=Math.round(origem.y/passo)+j;
    const bx=Math.floor(x/resBloco),bz=Math.floor(z/resBloco),chave=bx+','+bz;
    let bloco=blocos.get(chave);
    if(!bloco){
      if(blocos.size>=1800)blocos.delete(blocos.keys().next().value);
      bloco={x:bx,z:bz,valores:new Uint16Array(resBloco**2),tempos:new Float32Array(resBloco**2),ultimo:tempo};
      blocos.set(chave,bloco);
    }
    const k=(z-bz*resBloco)*resBloco+(x-bx*resBloco);
    bloco.valores[k]=sulco|(borda<<8);
    bloco.tempos[k]=bloco.ultimo=tempo;
  }
  function marcar(x,z,angulo,largura,comprimento,pressao){
    const s=Math.sin(angulo),c=Math.cos(angulo),raio=Math.max(largura,comprimento)*1.58;
    const i0=Math.max(0,Math.floor((x-raio-origem.x)/passo)),i1=Math.min(n-1,Math.floor((x+raio-origem.x)/passo));
    const j0=Math.max(0,Math.floor((z-raio-origem.y)/passo)),j1=Math.min(n-1,Math.floor((z+raio-origem.y)/passo));
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
      const dx=origem.x+(i+.5)*passo-x,dz=origem.y+(j+.5)*passo-z;
      const u=(dx*c-dz*s)/largura,v=(dx*s+dz*c)/comprimento;
      const r=Math.hypot(u,v),k=(j*n+i)*4;
      const sulco=pressao*(1-smooth(.48,1.05,r))*(.88+.12*Math.cos(v*12+Math.abs(u)*4));
      const lateral=smooth(.42,.78,Math.abs(u));
      const borda=pressao*lateral*(1-smooth(.07,.44,Math.abs(r-1.13)));
      const profundidade=Math.round(sulco*255),crista=Math.round(borda*255);
      if(!profundidade&&!crista)continue;
      mapa[k]=Math.max(mapa[k],profundidade);
      mapa[k+1]=Math.max(mapa[k+1],crista);
      gravar(i,j,mapa[k],mapa[k+1]);
      alterado=true;
      temMarcas=true;
    }
  }
  function altura(x,z){
    if(!temMarcas)return 0;
    const u=(x-origem.x)/passo-.5,v=(z-origem.y)/passo-.5,i=Math.floor(u),j=Math.floor(v);
    if(i<0||j<0||i>=n-1||j>=n-1)return 0;
    const k=(j*n+i)*4;
    const lerCanal=canal=>{
      const p=k+canal,a=lerp(mapa[p],mapa[p+4],u-i),b=lerp(mapa[p+n*4],mapa[p+n*4+4],u-i);
      return lerp(a,b,v-j)/255;
    };
    const sulco=lerCanal(0),borda=lerCanal(1);
    const fade=1-smooth(14,19.4,Math.hypot(x-foco.x,z-foco.y));
    return (borda*.048*(1-sulco*.7)-sulco*.064)*fade;
  }
  function enviar(){
    if(alterado&&(ativoMudou()||remontar||tempo-ultimoEnvio>=.04)){
      textura.needsUpdate=true;prepararMalha();alterado=false;ultimoEnvio=tempo;
    }
  }
  const ativoMudou=()=>Boolean(ativa.value)!==temMarcas;
  return {lado,tamanho:n,origem,foco,textura,ativa,configurar,centralizar,marcar,altura,enviar};
})();
/* ============================ G7 — solo deformável (soil.js) ============================
   `?nosoil2=1` (ou sem Soil/WebGL2) => SOIL2_ON=false: a marcasAreia do G6 (marcasAreiaG6, acima) segue intacta, shaders idênticos e física idêntica (nada abaixo é criado).
   O estado vive no núcleo puro Soil (tiles esparsos de 8 m, células de 12,5 cm: escavação, depósito, compactação, umidade). Aqui:
   • marcasSolo mantém a API da marcasAreia (lado, tamanho, origem, foco, textura, ativa, configurar, centralizar, altura, enviar) lendo o Soil:
       - atlas MACRO 768² (RGBA8, 6,25 cm/texel) numa janela de 48 m, ENDEREÇADO EM TORO (uv = xz/48 com RepeatWrapping: a janela anda e só as faixas novas são recompostas, em
         fatias com orçamento): R = depressão (escavação+compactação, 0..16 cm), G = berma (depósito, 0..10 cm), B = compactação, A = umidade guardada. Cada texel é uma convolução
         3x3 fixa (B-spline quadrática) das células: relevo macro suave, mesmo estado que o sampler físico lê (Soil.heightDelta, bilinear nas células);
       - atlas de DETALHE 1024² (2,3 cm/texel) numa janela de 24 m em toro: R = amplitude do contato (pneu/sola), G/B = rumo, A = amplitude×tipo; o shader desenha o piso do pneu
         e da sola de forma procedural (período de 5 cm / 8 cm, abaixo do Nyquist do atlas) na orientação gravada. Os segmentos vêm do anel de trilhas do Soil (refeitos nas faixas novas);
       - subida à GPU só das linhas sujas (copyTextureToTexture).
   • soilCarStep (chamada por advanceCarPhysics logo depois de CarPhysics.step, no passo FIXO de 1/120 s): um ContactEvent por roda com a carga NORMAL real do solver (w.load),
     slip ratio de w.slipSpin·r/|v|, slip angle atan2(w.slipLat, |v|), área = largura·comprimento de contato (comprimento = F/(largura·180 kPa)), rumo da roda (guinada + esterço).
   • sampleCarGround usa Soil.sampleWith só para multiplicar aderência/rolamento que já usava (gripFactor/rollFactor); a altura é a mesma carGroundHeight + delta. Sem força nova. */
const SOIL2_ON=typeof Soil!=='undefined'&&typeof renderer!=='undefined'&&!!renderer.capabilities&&!!renderer.capabilities.isWebGL2&&renderer.capabilities.vertexTextures&&!/[?&]nosoil2=1/.test(location.search);
const marcasSolo=SOIL2_ON?(()=>{
  const n=768,lado=48,nd=1024,ladoD=24,passoD=ladoD/nd,passo=lado/n,CELL=Soil.CELL,NC=512,NW=Math.round(lado/CELL);
  const origem=new THREE.Vector2(1e6,1e6),foco=new THREE.Vector2(),ativa={value:0};
  const macro=new Uint8Array(n*n*4),det=new Uint8Array(nd*nd*4),det32=new Uint32Array(det.buffer);
  const mk=(data,w)=>{const t=new THREE.DataTexture(data,w,w,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;return t;};
  const textura=mk(macro,n),texturaD=mk(det,nd);
  const stR=new Float32Array(NC*NC),stB=new Float32Array(NC*NC),stC=new Float32Array(NC*NC),stM=new Float32Array(NC*NC);
  const CH=16,CW=NW+8,cE=new Float32Array(CW*(CH+4)),cD=new Float32Array(CW*(CH+4)),cC=new Float32Array(CW*(CH+4)),cM=new Float32Array(CW*(CH+4));
  const jobs=[];
  const malhaCoord=(()=>{const c=[];for(let m=0;m<=lado+1e-6;){c.push(m);m+=(m>=12-1e-6&&m<lado-12-1e-6)?CELL:CELL*2;}return c;})(),malhaIx=new Int32Array(malhaCoord.length),malhaTx=new Float64Array(malhaCoord.length);
  let wx0=1e9,wz0=1e9,remontar=false,fonte=null,materialFonte=null,malha=null,temMarcas=false,ultimoEnvio=-1,tempo=0,dados=false,ultimaChecagem=-1;
  let dox=null,doz=null;
  /* retângulos SUJOS por atlas (texels, em toro): só eles sobem à GPU. Antes eram faixas de linhas inteiras: cada deslocamento da janela de detalhe (a cada 1,5 m de percurso)
     fazia uma faixa vertical suja em TODAS as linhas e subia 4 MB; agora sobe a faixa (64 colunas). Passa de 6 retângulos => um retângulo envolvente. */
  const sujoM={n,list:[]},sujoD={n:nd,list:[]};
  function sujoAdd(S,x0,z0,x1,z1){
    const N=S.n;
    if(x1-x0+1>=N){x0=0;x1=N-1;}
    if(z1-z0+1>=N){z0=0;z1=N-1;}
    const ax=((x0%N)+N)%N,az=((z0%N)+N)%N,w=x1-x0+1,h=z1-z0+1;
    const xs=ax+w<=N?[[ax,ax+w-1]]:[[ax,N-1],[0,ax+w-1-N]],zs=az+h<=N?[[az,az+h-1]]:[[az,N-1],[0,az+h-1-N]];
    for(const X of xs)for(const Z of zs)sujoRect(S,X[0],Z[0],X[1],Z[1]);
  }
  function sujoRect(S,x0,z0,x1,z1){
    const L=S.list;
    for(let i=0;i<L.length;i++){
      const r=L[i];
      if(x0>r.x1+1||x1<r.x0-1||z0>r.z1+1||z1<r.z0-1)continue;   // disjuntos e não adjacentes
      const u0=Math.min(x0,r.x0),v0=Math.min(z0,r.z0),u1=Math.max(x1,r.x1),v1=Math.max(z1,r.z1);
      if((u1-u0+1)*(v1-v0+1)<=((x1-x0+1)*(z1-z0+1)+(r.x1-r.x0+1)*(r.z1-r.z0+1))*1.25){r.x0=u0;r.z0=v0;r.x1=u1;r.z1=v1;return;}
    }
    L.push({x0,z0,x1,z1});
    if(L.length>6){
      let u0=1e9,v0=1e9,u1=-1,v1=-1;
      for(const r of L){if(r.x0<u0)u0=r.x0;if(r.z0<v0)v0=r.z0;if(r.x1>u1)u1=r.x1;if(r.z1>v1)v1=r.z1;}
      L.length=0;L.push({x0:u0,z0:v0,x1:u1,z1:v1});
    }
  }
  const stats={uploadsMacro:0,uploadsDet:0,texelsComposed:0,stamps:0,jobsMax:0,msTrabalho:0,msUpload:0,msMalha:0,quadros:0};
  const mod=(a,m)=>((a%m)+m)%m,cl=(v,a,b)=>v<a?a:v>b?b:v;
  function configurar(geometria,material){
    if(!renderer.capabilities.vertexTextures)return;
    fonte=geometria;materialFonte=material;
  }
  function prepararMalha(){
    if(!temMarcas||!fonte||origem.x<X0||origem.y<Z0||origem.x+lado>X1||origem.y+lado>Z1){
      ativa.value=0;
      if(malha)malha.visible=false;
      return;
    }
    if(!malha){
      /* malha NÃO uniforme (menos vértices = remontagem e desenho mais baratos): passo de 1 célula (12,5 cm, alinhado às células do Soil) a até 12 m do centro da janela
         (foco a <= 4 m do centro + 8 m de alcance do rastro nítido) e de 2 células (25 cm) nas faixas de 12 m das bordas, onde o relevo já está esmaecendo (fade 14-19,4 m). */
      const G=malhaCoord.length,N=G*G;
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(N*3),3));
      g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(N*3),3));
      g.setAttribute('color',new THREE.BufferAttribute(new Float32Array(N*3),3));
      g.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(N*2),2));
      const ind=new Uint32Array((G-1)*(G-1)*6);let k=0;
      for(let j=0;j<G-1;j++)for(let i=0;i<G-1;i++){   // i = x, j = z: a=(i,j) b=(i,j+1) c=(i+1,j) d=(i+1,j+1), anti-horário visto de cima (+y)
        const a0=j*G+i,b0=a0+G,c0=a0+1,d0=b0+1;
        ind[k++]=a0;ind[k++]=b0;ind[k++]=c0;ind[k++]=c0;ind[k++]=b0;ind[k++]=d0;
      }
      g.setIndex(new THREE.BufferAttribute(ind,1));
      const material=materialFonte.clone();
      material.defines={...material.defines,NEON_SAND_PATCH:1};
      material.onBeforeCompile=materialFonte.onBeforeCompile;
      material.customProgramCacheKey=materialFonte.customProgramCacheKey;
      material.extensions={...materialFonte.extensions};
      materialFonte.userData.ready.then(()=>{
        material.map=materialFonte.map;
        material.normalMap=materialFonte.normalMap;
        material.needsUpdate=true;
      });
      malha=new THREE.Mesh(g,material);
      malha.name='areia deformável';
      malha.receiveShadow=true;
      scene.add(malha);
      remontar=true;
    }
    if(remontar){
      const {position,normal,color,uv}=malha.geometry.attributes;
      const pa=position.array,na=normal.array,ca=color.array,ua=uv.array;
      const baseNormal=fonte.attributes.normal.array,baseColor=fonte.attributes.color.array;
      const G=malhaCoord.length,ox=origem.x,oz=origem.y,inv=1/CS;
      for(let i=0;i<G;i++){   // colunas: célula do terreno e fração em x (iguais para todas as linhas)
        const fx=(ox+malhaCoord[i]-X0)*inv,ix=Math.min(NX-1,Math.floor(fx));
        malhaIx[i]=ix;malhaTx[i]=fx-ix;
      }
      let o3=0,o2=0,ymin=1e9,ymax=-1e9;
      for(let j=0;j<G;j++){
        const z=oz+malhaCoord[j],fz=(z-Z0)*inv,iz=Math.min(NZ-1,Math.floor(fz)),tz=fz-iz,linha=iz*W1;
        for(let i=0;i<G;i++,o3+=3,o2+=2){
          const tx=malhaTx[i],a=linha+malhaIx[i],superior=tx+tz<=1;
          const i0=superior?a:a+W1+1,i1=a+1,i2=a+W1,u=superior?tx:1-tz,v=superior?tz:1-tx,w=1-u-v;
          const x=ox+malhaCoord[i];
          const h=HG[i0]*w+HG[i1]*u+HG[i2]*v+TerrenoDetalhe.altura(x,z);if(h<ymin)ymin=h;if(h>ymax)ymax=h;
          pa[o3]=x;pa[o3+1]=h;pa[o3+2]=z;
          ua[o2]=x*.10;ua[o2+1]=z*.10;
          const n0=i0*3,n1=i1*3,n2=i2*3;
          na[o3]=baseNormal[n0]*w+baseNormal[n1]*u+baseNormal[n2]*v;na[o3+1]=baseNormal[n0+1]*w+baseNormal[n1+1]*u+baseNormal[n2+1]*v;na[o3+2]=baseNormal[n0+2]*w+baseNormal[n1+2]*u+baseNormal[n2+2]*v;
          ca[o3]=baseColor[n0]*w+baseColor[n1]*u+baseColor[n2]*v;ca[o3+1]=baseColor[n0+1]*w+baseColor[n1+1]*u+baseColor[n2+1]*v;ca[o3+2]=baseColor[n0+2]*w+baseColor[n1+2]*u+baseColor[n2+2]*v;
        }
      }
      for(const atributo of [position,normal,color,uv])atributo.needsUpdate=true;
      pinturaNaJanela(malha.geometry);
      const bs=malha.geometry.boundingSphere||(malha.geometry.boundingSphere=new THREE.Sphere());   // esfera envolvente calculada junto com o laço (sem varrer 83 mil vértices de novo)
      bs.center.set(ox+lado/2,(ymin+ymax)/2,oz+lado/2);bs.radius=Math.hypot(lado/2,lado/2,(ymax-ymin)/2)+.2;
      remontar=false;
    }
    malha.visible=true;
    ativa.value=1;
  }
  /* ---------- macro: staging em toro de células + composição por texel ---------- */
  const WB0=[.28125,.6875,.03125],WB1=[.03125,.6875,.28125];
  const HB=new Float32Array((CH+2)*CW*8);   // passe horizontal da convolução separável: [linha][coluna*2+a][canal]
  function composicao(ix0,iz0,ix1,iz1){
    const w=ix1-ix0+1,h=iz1-iz0+1;
    for(let r=0;r<h+2;r++){
      const row=((iz0-1+r)&511)*NC;
      for(let c=0;c<w;c++){
        const i=ix0+c,k0=row+((i-1)&511),k1=row+(i&511),k2=row+((i+1)&511);
        for(let a=0;a<2;a++){
          const wx=a?WB1:WB0,o=((r*w+c)*2+a)*4,w0=wx[0],w1=wx[1],w2=wx[2];
          HB[o]=w0*stR[k0]+w1*stR[k1]+w2*stR[k2];HB[o+1]=w0*stB[k0]+w1*stB[k1]+w2*stB[k2];HB[o+2]=w0*stC[k0]+w1*stC[k1]+w2*stC[k2];HB[o+3]=w0*stM[k0]+w1*stM[k1]+w2*stM[k2];
        }
      }
    }
    for(let j=0;j<h;j++)for(let b=0;b<2;b++){
      const wz=b?WB1:WB0,tz=mod(2*(iz0+j)+b,n),z0=wz[0],z1=wz[1],z2=wz[2],o0=j*w*8,o1=(j+1)*w*8,o2=(j+2)*w*8;
      for(let c=0;c<w;c++)for(let a=0;a<2;a++){
        const q=(c*2+a)*4,p=(tz*n+mod(2*(ix0+c)+a,n))*4;
        const r=z0*HB[o0+q]+z1*HB[o1+q]+z2*HB[o2+q],bm=z0*HB[o0+q+1]+z1*HB[o1+q+1]+z2*HB[o2+q+1],cm=z0*HB[o0+q+2]+z1*HB[o1+q+2]+z2*HB[o2+q+2],mo=z0*HB[o0+q+3]+z1*HB[o1+q+3]+z2*HB[o2+q+3];
        macro[p]=Math.round(cl(r*(1/.16),0,1)*255);macro[p+1]=Math.round(cl(bm*10,0,1)*255);macro[p+2]=Math.round(cl(cm*(1/.06),0,1)*255);macro[p+3]=Math.round(cl(mo,0,1)*255);
      }
    }
    stats.texelsComposed+=(ix1-ix0+1)*(iz1-iz0+1)*4;
    sujoAdd(sujoM,2*ix0,2*iz0,2*ix1+1,2*iz1+1);
  }
  function fatia(ix0,iz0,ix1,iz1){   // copia do Soil (margem de 2 células) para o staging em toro e compõe os texels
    const mx0=ix0-2,mz0=iz0-2,w=ix1-ix0+5,h=iz1-iz0+5;
    const found=w<=CW&&h<=CH+4?Soil.copyRegion(mx0,mz0,w,h,cE,cD,cC,cM):-1;
    if(found<0)return 1;
    for(let j=0;j<h;j++){const row=((mz0+j)&511)*NC;for(let i=0;i<w;i++){const k=row+((mx0+i)&511),o=j*w+i;stR[k]=cE[o]+cC[o];stB[k]=cD[o];stC[k]=cC[o];stM[k]=cM[o];}}
    if(found===0){   // sem nenhum tile na região (com a margem): todas as entradas são 0, então os texels são 0 (exato) e a convolução é pulada
      for(let j=iz0;j<=iz1;j++)for(let b=0;b<2;b++){const tz=mod(2*j+b,n);for(let i=ix0;i<=ix1;i++)for(let a=0;a<2;a++){const p=(tz*n+mod(2*i+a,n))*4;macro[p]=macro[p+1]=macro[p+2]=macro[p+3]=0;}}
      sujoAdd(sujoM,2*ix0,2*iz0,2*ix1+1,2*iz1+1);
      return .06;
    }
    composicao(ix0,iz0,ix1,iz1);
    return 1;
  }
  function enfileirar(ix0,iz0,ix1,iz1,frente){
    if(ix1<ix0||iz1<iz0)return;
    const job={ix0,iz0,ix1,iz1};
    if(frente)jobs.unshift(job);else jobs.push(job);
    if(jobs.length>stats.jobsMax)stats.jobsMax=jobs.length;
  }
  function trabalhar(orcamento){
    while(jobs.length&&orcamento>0){
      const j=jobs[0],larg=j.ix1-j.ix0+1,linhas=Math.max(1,Math.min(j.iz1-j.iz0+1,CH,Math.floor(orcamento/Math.max(1,larg))));
      if(larg>CW-8){const meio=j.ix0+(CW-9);jobs.unshift({ix0:j.ix0,iz0:j.iz0,ix1:meio,iz1:j.iz1});j.ix0=meio+1;continue;}
      orcamento-=larg*linhas*fatia(j.ix0,j.iz0,j.ix1,j.iz0+linhas-1);
      j.iz0+=linhas;if(j.iz0>j.iz1)jobs.shift();
    }
  }
  /* ---------- detalhe ---------- */
  const SOLO_PI2=Math.PI*2;
  function limparDet(tx0,tz0,tx1,tz1){
    const w=tx1-tx0+1,ax=mod(tx0,nd),r1=Math.min(w,nd-ax);   // um fill de 32 bits por trecho contíguo da linha (o toro divide em até 2)
    for(let tz=tz0;tz<=tz1;tz++){const row=mod(tz,nd)*nd;det32.fill(0,row+ax,row+ax+r1);if(w>r1)det32.fill(0,row,row+Math.min(w-r1,nd));}
    sujoAdd(sujoD,tx0,tz0,tx1,tz1);
  }
  function rasterizar(x0,z0,x1,z1,hw,hl,h,kind,amp,cx0,cz0,cx1,cz1){
    if(dox===null)return;
    const fx=Math.sin(h),fz=Math.cos(h),lx=Math.cos(h),lz=-Math.sin(h),mx=(x0+x1)*.5,mz=(z0+z1)*.5,len=Math.hypot(x1-x0,z1-z0),halfL=hl+(kind===0?len*.5:0);
    const ex=Math.abs(fx)*halfL+Math.abs(lx)*hw+passoD,ez=Math.abs(fz)*halfL+Math.abs(lz)*hw+passoD;
    const tx0=Math.max(Math.floor((mx-ex)/passoD),dox,cx0),tx1=Math.min(Math.floor((mx+ex)/passoD),dox+nd-1,cx1),tz0=Math.max(Math.floor((mz-ez)/passoD),doz,cz0),tz1=Math.min(Math.floor((mz+ez)/passoD),doz+nd-1,cz1);
    if(tx1<tx0||tz1<tz0)return;
    const gx=Math.round((fx*.5+.5)*255),gz=Math.round((fz*.5+.5)*255),kf=kind===0?.5:1;
    for(let tz=tz0;tz<=tz1;tz++){
      const pz=(tz+.5)*passoD-mz;
      for(let tx=tx0;tx<=tx1;tx++){
        const px=(tx+.5)*passoD-mx,along=px*fx+pz*fz,across=px*lx+pz*lz;
        let al;
        if(kind===0){al=cl(Math.min(halfL-Math.abs(along),hw-Math.abs(across))/passoD+.5,0,1);}
        else{   // sola: calcanhar e antepé (união de duas elipses), sdf aproximado
          const a1=(along/hl+.62)/.38,b1=across/(hw*.62),a2=(along/hl-.28)/.72,b2=across/hw;
          const e=Math.max(1-(a1*a1+b1*b1),1-(a2*a2+b2*b2));
          al=cl(e*hw/passoD*.9+.5,0,1);
        }
        if(al<=0)continue;
        const v=al*amp,vb=Math.round(v*255),p=(mod(tz,nd)*nd+mod(tx,nd))*4;
        if(vb>=det[p]-1){det[p]=vb;det[p+1]=gx;det[p+2]=gz;det[p+3]=Math.round(v*kf*255);}
      }
    }
    sujoAdd(sujoD,tx0,tz0,tx1,tz1);
  }
  function estampar(t){
    if(!t)return;
    stats.stamps++;
    rasterizar(t.x0,t.z0,t.x1,t.z1,t.hw,t.hl,t.h,t.kind,t.amp,-1e9,-1e9,1e9,1e9);
  }
  function faixaDet(tx0,tz0,tx1,tz1){
    limparDet(tx0,tz0,tx1,tz1);
    Soil.treadsInRect(tx0*passoD,tz0*passoD,(tx1+1)*passoD,(tz1+1)*passoD,(x0,z0,x1,z1,hw,hl,h,kind,amp)=>rasterizar(x0,z0,x1,z1,hw,hl,h,kind,amp,tx0,tz0,tx1,tz1));
  }
  function centralizarDet(x,z){
    const cx=Math.floor(x/passoD),cz=Math.floor(z/passoD),nx=Math.round((cx-nd/2)/64)*64,nz=Math.round((cz-nd/2)/64)*64;
    if(dox===null){dox=nx;doz=nz;faixaDet(dox,doz,dox+nd-1,doz+nd-1);return;}
    if(nx===dox&&nz===doz)return;
    if(Math.abs(nx-dox)>=nd||Math.abs(nz-doz)>=nd){dox=nx;doz=nz;faixaDet(dox,doz,dox+nd-1,doz+nd-1);return;}
    const ox0=dox,oz0=doz;dox=nx;doz=nz;
    if(nx>ox0)faixaDet(ox0+nd,doz,nx+nd-1,doz+nd-1);else if(nx<ox0)faixaDet(nx,doz,ox0-1,doz+nd-1);
    const xa=Math.max(nx,ox0),xb=Math.min(nx+nd,ox0+nd)-1;
    if(nz>oz0)faixaDet(xa,oz0+nd,xb,nz+nd-1);else if(nz<oz0)faixaDet(xa,nz,xb,oz0-1);
  }
  /* ---------- janela macro ---------- */
  function centralizar(x,z){
    foco.set(x,z);Soil.setFocus(x,z);
    centralizarDet(x,z);
    const deslocou=Math.abs(x-origem.x-lado/2)>=4||Math.abs(z-origem.y-lado/2)>=4;
    if(!deslocou)return;
    const nx=Math.floor((x-lado/2)/CELL/2)*2,nz=Math.floor((z-lado/2)/CELL/2)*2;   // origem em células PARES: os vértices de 25 cm da malha caem sempre nas mesmas posições do mundo
    const ox=wx0,oz=wz0;
    origem.set(nx*CELL,nz*CELL);remontar=true;
    wx0=nx;wz0=nz;
    if(ox>1e8||Math.abs(nx-ox)>=NW||Math.abs(nz-oz)>=NW){enfileirar(nx,nz,nx+NW-1,nz+NW-1,false);return;}
    if(nx>ox)enfileirar(ox+NW,nz,nx+NW-1,nz+NW-1,false);else if(nx<ox)enfileirar(nx,nz,ox-1,nz+NW-1,false);
    const xa=Math.max(nx,ox),xb=Math.min(nx+NW,ox+NW)-1;
    if(nz>oz)enfileirar(xa,oz+NW,xb,nz+NW-1,false);else if(nz<oz)enfileirar(xa,nz,xb,oz-1,false);
  }
  function altura(x,z){
    if(!dados)return 0;
    const f=1-smooth(14,19.4,Math.hypot(x-foco.x,z-foco.y));
    return f>0?Soil.heightDelta(x,z)*f:0;
  }
  const fonteSrc=new THREE.DataTexture(new Uint8Array(4),1,1,THREE.RGBAFormat),posSub=new THREE.Vector2();
  const staging=new Uint8Array(1024*1024*4);
  function subir(tex,data,w,S){
    const L=S.list;
    if(!L.length)return;
    if(!renderer.copyTextureToTexture){tex.needsUpdate=true;L.length=0;return;}
    for(const r of L){
      const cw=r.x1-r.x0+1,rows=r.z1-r.z0+1;
      let fonte;
      if(cw===w)fonte=data.subarray(r.z0*w*4,(r.z1+1)*w*4);   // largura inteira: as linhas já são contíguas
      else{
        fonte=staging.subarray(0,cw*rows*4);
        for(let j=0;j<rows;j++){const o=((r.z0+j)*w+r.x0)*4;fonte.set(data.subarray(o,o+cw*4),j*cw*4);}
      }
      fonteSrc.image={data:fonte,width:cw,height:rows};
      posSub.set(r.x0,r.z0);
      renderer.copyTextureToTexture(posSub,fonteSrc,tex);
    }
    L.length=0;
  }
  function enviar(){
    tempo=performance.now()*.001;
    const rects=Soil.takeDirty();
    for(const r of rects){
      const ix0=Math.max(r.ix0-1,wx0-1),iz0=Math.max(r.iz0-1,wz0-1),ix1=Math.min(r.ix1+1,wx0+NW),iz1=Math.min(r.iz1+1,wz0+NW);
      if(ix1>=ix0&&iz1>=iz0)enfileirar(ix0,iz0,ix1,iz1,true);
    }
    const tA=performance.now();trabalhar(1100);const tB=performance.now();stats.msTrabalho+=tB-tA;stats.quadros++;
    if(tempo-ultimaChecagem>.25){
      ultimaChecagem=tempo;
      const d=Soil.hasDataIn(origem.x-2,origem.y-2,origem.x+lado+2,origem.y+lado+2);
      if(d!==dados){dados=d;}
      if(d!==temMarcas||remontar){temMarcas=d;prepararMalha();}
    }else if(remontar&&temMarcas)prepararMalha();
    stats.msMalha+=performance.now()-tB;
    const tC=performance.now();
    if(tempo-ultimoEnvio>=.033){
      if(sujoM.list.length){subir(textura,macro,n,sujoM);stats.uploadsMacro++;}
      if(sujoD.list.length){subir(texturaD,det,nd,sujoD);stats.uploadsDet++;}
      ultimoEnvio=tempo;
    }
    stats.msUpload+=performance.now()-tC;
  }
  function limpar(){   // descarta tudo e reconstrói a janela (load/reset)
    macro.fill(0);det.fill(0);stR.fill(0);stB.fill(0);stC.fill(0);stM.fill(0);jobs.length=0;
    sujoM.list.length=0;sujoD.list.length=0;sujoAdd(sujoM,0,0,n-1,n-1);sujoAdd(sujoD,0,0,nd-1,nd-1);
    if(wx0<1e8)enfileirar(wx0,wz0,wx0+NW-1,wz0+NW-1,false);
    if(dox!==null){const a=dox,b=doz;dox=null;centralizarDet((a+nd/2)*passoD,(b+nd/2)*passoD);}
  }
  const zonaNeve={value:new THREE.Vector4(0,0,0,0)};
  return {lado,tamanho:n,origem,foco,textura,texturaD,ativa,configurar,centralizar,marcar(){},avisar(){ultimaChecagem=-1;dados=true;},altura,enviar,estampar,limpar,stats,zonaNeve,
    get dados(){return dados;},get fila(){return jobs.length;},janelaCelulas:NW};
})():null;
const marcasAreia=SOIL2_ON?marcasSolo:marcasAreiaG6;
/* G7 — GLSL compartilhado pelo terreno e pela estrada de terra: relevo macro (atlas em toro, uv = xz/48) e piso do pneu/sola (atlas de detalhe, uv = xz/24).
   Convenção: inclinação (dh/dx, dh/dz) do piso; o chamador usa normal += -inclinação. */
const SOIL_GLSL_FN=SOIL2_ON?`
  float soilH(vec4 t){return t.g*.10-t.r*.16;}
  vec4 soilMacroAt(vec2 xz,out vec2 slope){
    vec2 uv=fract(xz/${marcasSolo.lado.toFixed(1)});
    const float e=${(1/marcasSolo.tamanho).toFixed(8)};
    vec4 t=texture2D(sandTracks,uv);
    float hx=soilH(texture2D(sandTracks,uv+vec2(e,0.0)))-soilH(texture2D(sandTracks,uv-vec2(e,0.0)));
    float hz=soilH(texture2D(sandTracks,uv+vec2(0.0,e)))-soilH(texture2D(sandTracks,uv-vec2(0.0,e)));
    slope=vec2(hx,hz)/${(2*marcasSolo.lado/marcasSolo.tamanho).toFixed(5)};
    return t;
  }
  vec3 soilDetalhe(vec2 xz,float vis){
    float f=(1.0-smoothstep(6.5,10.5,distance(xz,sandFocus)))*vis;
    if(f<=.002)return vec3(0.0);
    vec4 d=texture2D(soilDet,fract(xz/24.0));
    float amp=d.r*f;
    if(amp<.004)return vec3(0.0);
    vec2 hd=d.gb*2.0-1.0;float hl=length(hd);
    hd=hl>.2?hd/hl:vec2(0.0,1.0);
    vec2 ld=vec2(hd.y,-hd.x);
    float foot=step(.75,d.a/max(d.r,.004));
    float per=mix(.05,.036,foot);
    float chev=mix(.9,.35,foot);
    float a=dot(xz,hd),c=dot(xz,ld);
    float ph=(a+abs(c)*chev)/per*6.2831853;
    float k=mix(.0065,.0060,foot)*amp;
    float da=-k*.5*cos(ph)*6.2831853/per;
    float dc=da*chev*(c<0.0?-1.0:1.0);
    return vec3(hd*da+ld*dc,amp);
  }
`:'';
/* G7 — adaptador do Soil para o contrato único do backend de pneus (sampleCarGround em car-physics.js): só MULTIPLICA a aderência e o rolamento que o G6 já usava;
   devolve também sinkageM / rollingResistance / compaction01 (informativos) e o material-base (sb, sm, ss) que o evento de contato reutiliza. Sem força nova. */
const soilScratch=SOIL2_ON?Soil.sampleWith(0,0,1,0,0,null,0,0,false):null;
/* G7-b — chão aberto (fora de estrada, areia e água): grama, terra solta ou cascalho, pela MESMA partição do shader do terreno (`solo` = manchas de terra nua, `pedra` = inclinação;
   as mesmas contas de capimCobertura em vegetation.js e do GLSL: coberturaSolo(x·0,047) e coberturaSolo(x·0,1598+…)). Umidade/saturação: Rain (G4, por posição) ou, com ?norain2=1, a umidade
   global do solo + o mapa de lama das estradas. Só vale perto do foco (soilAlcance.v m): longe daqui ninguém vê nem sente, e as contas ficam fora do caminho quente. */
const SOIL_ABERTO=SOIL2_ON&&!/[?&]nosoilgrama=1/.test(location.search);   // ?nosoilgrama=1: só areia e estrada de terra, como antes
const soilAlcance={v:64},soilAberto={base:7,m:0,s:0};
const soilFr=v=>v-Math.floor(v);
function soilHashC(a,b){let q=soilFr(a*.1031),r=soilFr(b*.1030),s=soilFr(a*.0973);const d=q*(r+33.33)+r*(s+33.33)+s*(q+33.33);q+=d;r+=d;s+=d;return soilFr((q+r)*s);}
function soilRuidoC(a,b){const i=Math.floor(a),j=Math.floor(b),u=smooth(0,1,soilFr(a)),v=smooth(0,1,soilFr(b));return lerp(lerp(soilHashC(i,j),soilHashC(i+1,j),u),lerp(soilHashC(i,j+1),soilHashC(i+1,j+1),u),v);}
const soilCobC=(a,b)=>.58*soilRuidoC(a,b)+.28*soilRuidoC(a*2.13+16.4,b*2.13+16.4)+.14*soilRuidoC(a*4.67+51.7,b*4.67+51.7);
function soilSoloAberto(x,z,r){
  if(r.height-alturaTrianguloTerreno(x,z)>.22)return false;   // laje, rampa ou piso colocado no editor: rígido
  if(typeof mapGroundAt==='function'&&typeof MAP_SURF!=='undefined'&&MAP_SURF.size&&mapGroundAt(x,z)>-1e8)return false;
  if(typeof cityAt==='function'&&cityAt(x,z))return false;
  const mac=soilCobC(x*.047,z*.047),loc=soilCobC(x*.1598+29.1,z*.1598+17.7);
  const inc=1-1/Math.sqrt(1+r.gx*r.gx+r.gz*r.gz);
  const pedra=smooth(.105,.34,inc+(loc-.5)*.16),solo=smooth(.49,.76,mac*.74+loc*.26);
  const A=soilAberto;
  A.base=pedra>.55?Soil.ID.cascalho:solo>.5?Soil.ID.terraSolta:Soil.ID.grama;
  const umid=umidadeVisual.valor.value;
  if(typeof RAIN2_ON!=='undefined'&&RAIN2_ON&&typeof Rain!=='undefined'){A.m=Math.max(umid*.8,Rain.wetnessAt(x,z));A.s=Rain.saturationAt(x,z);}
  else{A.m=umid*.8;A.s=lamaEstradaEm(x,z,umid);}
  if(A.base===Soil.ID.cascalho){A.m*=.5;A.s=0;}
  return true;
}
const soilAdaptGround=SOIL2_ON?((r,x,z,via,lama,umid)=>{
  const n=r.name;let base,moist=0,sat=0;
  if(n==='areia'){base=Soil.ID.areiaSeca;moist=umid;}
  else if(n==='lama'&&!via){base=Soil.ID.areiaUmida;moist=1;}
  else if(via&&via.tipo==='terra'){if(n==='lama'){base=Soil.ID.lama;sat=1;moist=lama;}else{base=Soil.ID.terra;sat=lama;moist=lama*.7;}}
  else if(n==='terra'&&!via){   // chão aberto fora de estrada (G7-b)
    const fo=marcasSolo.foco,al=soilAlcance.v;
    if(!SOIL_ABERTO||window.__soilGramaOff||Math.abs(x-fo.x)>al||Math.abs(z-fo.y)>al||!soilSoloAberto(x,z,r))return;
    base=soilAberto.base;moist=soilAberto.m;sat=soilAberto.s;
  }
  else return;
  const nv=marcasSolo.zonaNeve.value;   // zona de neve de teste (?soilsnow=x,z,r ou soilZonaNeve): só sobre areia
  if(nv.w>.5&&!via){const dx=x-nv.x,dz=z-nv.y;if(dx*dx+dz*dz<nv.z*nv.z){base=Soil.ID.neve;moist=.1;sat=0;}}
  r.sb=base;r.sm=moist;r.ss=sat;
  if(!Soil.tileCount())return;   // nada deformado ainda: fatores = 1
  const o=Soil.sampleWith(x,z,base,moist,sat,soilScratch,r.height,0,false);
  r.grip*=o.gripFactor;r.rolling*=o.rollFactor;r.sinkageM=o.sinkageM;r.rollingResistance=o.rollingResistance;r.compaction01=o.compaction01;
}):null;
function soilZonaNeve(x,z,r){marcasSolo.zonaNeve.value.set(x,z,r,r>0?1:0);}
if(SOIL2_ON){
  const m=/[?&]soilsnow=(-?[\d.]+),(-?[\d.]+),([\d.]+)/.exec(location.search);
  if(m)soilZonaNeve(+m[1],+m[2],+m[3]);
  Soil.configure({config:{dirtyRadiusM:44},providers:{
    env:(x,z)=>{const g=sampleCarGround(x,z);return {material:g.sb!==undefined?g.sb:(g.name==='asfalto'?0:Soil.ID.terra),moisture:g.sm||0,saturation:g.ss||0,waterDepth:0};},
    swash:(x,z)=>typeof shoreWetnessAt==='function'?shoreWetnessAt(x,z):0,
    baseHeight:(x,z)=>alturaTrianguloTerreno(x,z)
  }});
}
/* G7 — contato por roda no passo FIXO da física (advanceCarPhysics chama logo depois de CarPhysics.step). Um ContactEvent por roda, com a carga NORMAL real do solver. */
const soilEv=SOIL2_ON?{entityId:0,contactId:0,type:'wheel',position:{x:0,y:0,z:0},normal:[0,1,0],normalForceN:0,contactAreaM2:0,relativeVelocityMps:{x:0,z:0},slipRatio:0,slipAngleRad:0,
  patchShape:{widthM:.2,lengthM:.15,wheelRadiusM:.33},dtSeconds:0,headingRad:0,env:{material:1,moisture:0,saturation:0}}:null;
const soilRes=SOIL2_ON?{}:null,soilIds=new WeakMap(),soilVfx={puffs:0,emitidos:0,orcamento:6};
let soilIdN=1;
const SOIL_PUFF_COR=[0x888888,0xd9c28f,0x8e7d5e,0x4e3b29,0xeef2f6,0x9a9486,0x7a6244,0x6f7a4a,0x8a6c48];
function soilPoeira(w,res,p,x,z,y){
  const acc=(w.soilAcc||0)+res.particlesM3*(res.materialId===3?1.6:1);
  const limiar=2.2e-5,n=Math.min(2,Math.floor(acc/limiar));
  w.soilAcc=n?acc-n*limiar:Math.min(acc,limiar*3);
  for(let k=0;k<n&&soilVfx.puffs<soilVfx.orcamento;k++){
    soilVfx.puffs++;soilVfx.emitidos++;
    const f=.35+.65*Math.min(1,res.slipSpeedMps/6);
    emitVehicleSmoke(x,y+.1,z,SOIL_PUFF_COR[res.materialId]||0xb49a77,Math.min(.8,.22+res.dust01*.5+f*.2),
      p.vx*.2-(res.pushX||0)*res.slipSpeedMps*.12+R2(-.4,.4),R2(.35,1.1)*f+.2,p.vz*.2-(res.pushZ||0)*res.slipSpeedMps*.12+R2(-.4,.4),
      R2(.8,1.5),R2(.28,.46),R2(1,1.9),res.materialId===1||res.materialId===4);
  }
}
/* G7-b — ALCANCE: carros fora dos 26 m do foco (até SOIL_LOD.mid m) e carros em LOD de simulação (moveCarFar, sem pneus nem suspensão) também deformam, de forma simplificada:
   UM contato por eixo (as rodas de um lado, depois as do outro: cada roda é amostrada a cada 2 disparos, com o dt acumulado) a 1/SOIL_LOD.perMid s (perto) ou 1/SOIL_LOD.perFar s (LOD),
   sem detalhe de pneu nem poeira (tipo 'nodetail': o anel de trilhas é só dos carros do foco). Perto: a carga e o escorregamento reais de cada roda; LOD: carga estática por eixo
   (m·g·b/L, m·g·a/L), sem escorregamento. O LOD só consulta o chão (sampleCarGround) quando o carro não estava sobre piso rígido na checagem anterior (a cada 0,5 s), então o trânsito
   de asfalto quase não paga nada. ?nosoillod=1 desliga (volta aos 26 m). */
const SOIL_LOD=SOIL2_ON?{on:!/[?&]nosoillod=1/.test(location.search),mid:60,perMid:1/30,perFar:1/20,rigido:.5,medir:false,stats:{disparos:0,eventos:0,ms:0}}:null;   // medir: acumula em stats.ms o tempo gasto aqui (capturas); desligado = zero custo
function soilLodEvento(c,id,i,w,x,z,y,F,vx,vz,sr,sa,ang,dtw,g){
  const ev=soilEv,width=clamp(w.r*.62,.12,.34),len=clamp(F/(width*180000),.05,.30);
  ev.entityId=id;ev.contactId=i;ev.type='nodetail';
  ev.position.x=x;ev.position.y=y;ev.position.z=z;
  ev.normalForceN=F;ev.contactAreaM2=width*len;
  ev.relativeVelocityMps.x=vx;ev.relativeVelocityMps.z=vz;
  ev.slipRatio=sr;ev.slipAngleRad=sa;
  ev.patchShape.widthM=width;ev.patchShape.lengthM=len;ev.patchShape.wheelRadiusM=w.r;
  ev.dtSeconds=dtw;ev.headingRad=ang;
  ev.env.material=g.sb;ev.env.moisture=g.sm;ev.env.saturation=g.ss;
  Soil.applyContact(ev,soilRes);ev.type='wheel';
  SOIL_LOD.stats.eventos++;
}
function soilLod(c,p,dt,longe){
  if(!SOIL_LOD.medir)return soilLodAlcance(c,p,dt,longe);
  const t0=performance.now();soilLodAlcance(c,p,dt,longe);SOIL_LOD.stats.ms+=performance.now()-t0;
}
function soilLodAlcance(c,p,dt,longe){
  const L=SOIL_LOD;
  if(longe&&c.soilLodRig>0){c.soilLodRig-=dt;return;}
  const per=longe?L.perFar:L.perMid,a=(c.soilLodA||0)+dt;
  if(a<per){c.soilLodA=a;return;}
  c.soilLodA=0;const dtw=a+(c.soilLodPrev||a);c.soilLodPrev=a;
  const lado=c.soilLodLado=-(c.soilLodLado||1);
  let id=soilIds.get(c);if(!id){id=soilIdN++;soilIds.set(c,id);}
  L.stats.disparos++;
  const ws=p.wheels,sh=Math.sin(c.h),ch=Math.cos(c.h);
  if(!longe){
    for(let i=0;i<ws.length;i++){
      const w=ws[i],g=w.g;
      if(!w.contact||w.lost||!g||g.sb===undefined||!(w.load>20))continue;
      if((Math.abs(w.x)<.05?lado:w.x>0?1:-1)!==lado)continue;
      const rx=w.mx-c.x,rz=w.mz-c.z,wvx=p.vx+p.yawV*rz,wvz=p.vz-p.yawV*rx;
      const ang=c.h+(w.front?c.steer:0),s=Math.sin(ang),co=Math.cos(ang);
      const lon=wvx*s+wvz*co,lat=wvx*co-wvz*s,sp=Math.hypot(wvx,wvz);
      soilLodEvento(c,id,i,w,w.mx,w.mz,g.height,w.load,wvx,wvz,clamp(w.slipSpin*w.r/Math.max(sp,1.5),-1,1),Math.atan2(lat,Math.max(Math.abs(lon),1)),ang,dtw,g);
    }
    return;
  }
  // LOD: nada de w.g/w.load (a física não roda); o chão vem de sampleCarGround com o alcance aberto
  const cz=p.centerZ||0;
  if(Math.abs(c.speed)<.3)return;
  soilAlcance.v=1e9;
  const g0=sampleCarGround(c.x,c.z);
  if(g0.sb===undefined){soilAlcance.v=64;c.soilLodRig=L.rigido;return;}
  let nF=0,nR=0;for(const w of ws)w.front?nF++:nR++;
  const mg=(p.cfg&&p.cfg.mass||1300)*9.81,wb=Math.max(.5,p.wheelbase||2.6);
  for(let i=0;i<ws.length;i++){
    const w=ws[i];
    if((Math.abs(w.x)<.05?lado:w.x>0?1:-1)!==lado)continue;
    const lz=w.z-cz,x=c.x+w.x*ch+lz*sh,z=c.z-w.x*sh+lz*ch;
    const g=sampleCarGround(x,z);
    if(g.sb===undefined)continue;
    const F=mg*(w.front?p.b/wb/Math.max(1,nF):p.a/wb/Math.max(1,nR));
    soilLodEvento(c,id,i,w,x,z,g.height,F,sh*c.speed,ch*c.speed,0,0,c.h+(w.front?c.steer:0),dtw,g);
  }
  soilAlcance.v=64;
}
const soilCarFar=SOIL2_ON?((c,p,dt)=>{if(SOIL_LOD.on)soilLod(c,p,dt,true);}):null;
const soilCarStep=SOIL2_ON?((c,p,dt)=>{
  const fo=marcasSolo.foco,dx=Math.abs(c.x-fo.x),dz=Math.abs(c.z-fo.y);
  if(dx>26||dz>26){if(SOIL_LOD.on&&dx<=SOIL_LOD.mid&&dz<=SOIL_LOD.mid)soilLod(c,p,dt,false);return;}
  let id=soilIds.get(c);if(!id){id=soilIdN++;soilIds.set(c,id);}
  const ev=soilEv;
  for(let i=0;i<p.wheels.length;i++){
    const w=p.wheels[i],g=w.g;
    if(!w.contact||w.lost||!g||g.sb===undefined||!(w.load>20)){
      if(w.soilOn){ev.entityId=id;ev.contactId=i;ev.type='lift';Soil.applyContact(ev,soilRes);ev.type='wheel';w.soilOn=false;}
      continue;
    }
    const rx=w.mx-c.x,rz=w.mz-c.z,wvx=p.vx+p.yawV*rz,wvz=p.vz-p.yawV*rx;
    const ang=c.h+(w.front?c.steer:0),s=Math.sin(ang),co=Math.cos(ang);
    const lon=wvx*s+wvz*co,lat=wvx*co-wvz*s,sp=Math.hypot(wvx,wvz);
    const width=clamp(w.r*.62,.12,.34),len=clamp(w.load/(width*180000),.05,.30);
    ev.entityId=id;ev.contactId=i;ev.type='wheel';
    ev.position.x=w.mx;ev.position.y=g.height;ev.position.z=w.mz;
    ev.normalForceN=w.load;ev.contactAreaM2=width*len;
    ev.relativeVelocityMps.x=wvx;ev.relativeVelocityMps.z=wvz;
    ev.slipRatio=clamp(w.slipSpin*w.r/Math.max(sp,1.5),-1,1);
    ev.slipAngleRad=Math.atan2(lat,Math.max(Math.abs(lon),1));
    ev.patchShape.widthM=width;ev.patchShape.lengthM=len;ev.patchShape.wheelRadiusM=w.r;
    ev.dtSeconds=dt;ev.headingRad=ang;
    ev.env.material=g.sb;ev.env.moisture=g.sm;ev.env.saturation=g.ss;
    const res=Soil.applyContact(ev,soilRes);
    w.soilOn=true;
    if(res.deformed){
      marcasSolo.avisar();
      if(res.tread)marcasSolo.estampar(res.tread);
      if(res.particlesM3>0)soilPoeira(w,res,p,w.mx,w.mz,g.height);
    }
  }
}):null;
/* G7 — pés: um evento por passada (distância percorrida = estágio da passada), com a carga de um pé e a pegada de sola. Sem carimbo por quadro de render. */
let soilPeUltimo=null,soilPeLado=1,soilUltimoT=0;
function soilPe(ator){
  if(ator.car||ator.dead||ator.trans||Math.hypot(ator.vx,ator.vz)<.40||Math.abs(ator.y-carGroundHeight(ator.x,ator.z))>.17){soilPeUltimo=null;return;}
  const g=sampleCarGround(ator.x,ator.z);
  if(g.sb===undefined){soilPeUltimo=null;return;}
  if(g.sb===Soil.ID.grama&&(g.sm||0)<.5&&(g.ss||0)<.35){soilPeUltimo=null;return;}   // capim seco: o pé não deixa marca (e não cria tile à toa por todo o mapa)
  const v=Math.hypot(ator.vx,ator.vz),passada=clamp(.5+.12*v,.5,1.3);
  if(soilPeUltimo&&Math.hypot(ator.x-soilPeUltimo.x,ator.z-soilPeUltimo.z)<passada)return;
  soilPeLado=-soilPeLado;
  const ev=soilEv;
  ev.entityId=-1;ev.contactId=soilPeLado>0?0:1;ev.type='foot';
  ev.position.x=ator.x+Math.cos(ator.h)*soilPeLado*.105;ev.position.z=ator.z-Math.sin(ator.h)*soilPeLado*.105;ev.position.y=g.height;
  ev.normalForceN=800*(1+.12*Math.min(v,8));ev.contactAreaM2=.095*.27;
  ev.relativeVelocityMps.x=0;ev.relativeVelocityMps.z=0;ev.slipRatio=0;ev.slipAngleRad=0;
  ev.patchShape.widthM=.095;ev.patchShape.lengthM=.27;ev.patchShape.wheelRadiusM=Infinity;
  ev.dtSeconds=.18;ev.headingRad=ator.h;
  ev.env.material=g.sb;ev.env.moisture=g.sm;ev.env.saturation=g.ss;
  const res=Soil.applyContact(ev,soilRes);
  ev.type='wheel';
  if(res.deformed){marcasSolo.avisar();if(res.tread)marcasSolo.estampar(res.tread);}
  soilPeUltimo={x:ator.x,z:ator.z};
}
function soilFrame(ator,veiculos,dt){
  if(!SceneRuntime.city)return;
  const agora=performance.now()*.001;
  if(dt===undefined)dt=soilUltimoT?Math.min(.05,agora-soilUltimoT):.016;
  soilUltimoT=agora;soilVfx.puffs=0;
  const foco=ator.car||ator;
  marcasSolo.centralizar(foco.x,foco.z);
  soilPe(ator);
  const vento=typeof Env!=='undefined'&&Env.windMean?Env.windMean().speed:0;
  Soil.update(dt,{windMps:vento,rain01:umidadeVisual.chuva.value});
  marcasSolo.enviar();
}
/* save do jogo (world-save.js): opts de Soil.save/load (focus, maxTiles, maxTreads, pack/unpack); null/false sem Soil (?nosoil2=1) */
function soilSalvar(opts){return SOIL2_ON?Soil.save(opts):null;}
function soilCarregar(d,opts){if(!SOIL2_ON||!Soil.load(d,opts))return false;marcasSolo.limpar();marcasSolo.avisar();return true;}
function areiaDoTerreno(x,z,h=Hq(x,z)){
  return h>=WL+.03&&h<WL+3.35&&slopeAt(x,z)<.49&&gridAt(SWG,x,z)<.35;
}
function umidadeAreia(y){
  return Math.max(umidadeVisual.valor.value*.72,1-smooth(WL+.08,WL+.95,y));
}
const ultimosSulcos=new WeakMap();
let ultimoPassoAreia=null,ladoPasso=1;
function atualizarMarcasAreia(ator,veiculos,dt){
  if(SOIL2_ON){soilFrame(ator,veiculos,dt);return;}   // G7: solo deformável (Soil); ?nosoil2=1 segue o caminho do G6 abaixo
  if(!SceneRuntime.city)return;
  const foco=ator.car||ator;
  marcasAreia.centralizar(foco.x,foco.z);
  for(const carro of veiculos){
    const p=carro.physics;
    if(!p||Math.abs(carro.x-foco.x)>18||Math.abs(carro.z-foco.z)>18)continue;
    for(const roda of p.wheels){
      if(!roda.contact||roda.lost||roda.g?.name!=='areia'||!Number.isFinite(roda.mx+roda.mz)){
        ultimosSulcos.delete(roda);
        continue;
      }
      const x=roda.mx,z=roda.mz,anterior=ultimosSulcos.get(roda);
      const distancia=anterior?Math.hypot(x-anterior.x,z-anterior.z):0;
      if(anterior&&distancia<.095)continue;
      const angulo=distancia>.001?Math.atan2(x-anterior.x,z-anterior.z):carro.h;
      const carga=clamp((p.cfg?.mass??1250)/1700,.38,1.05);
      const forca=clamp(carga*(1-umidadeAreia(roda.g.height)*.42)+(roda.skidEffect||0)*.33,.22,1);
      const quantidade=distancia>.85?1:Math.max(1,Math.ceil(distancia/.11));
      for(let i=1;i<=quantidade;i++){
        const t=i/quantidade;
        const px=anterior&&quantidade>1?lerp(anterior.x,x,t):x;
        const pz=anterior&&quantidade>1?lerp(anterior.z,z,t):z;
        marcasAreia.marcar(px,pz,angulo,clamp(roda.r*.41,.10,.22),.18,forca);
      }
      ultimosSulcos.set(roda,{x,z});
    }
  }
  if(ator.car||ator.dead||ator.trans||Math.hypot(ator.vx,ator.vz)<.40||
      Math.abs(ator.y-carGroundHeight(ator.x,ator.z))>.17||sampleCarGround(ator.x,ator.z).name!=='areia'){
    ultimoPassoAreia=null;
  }else if(!ultimoPassoAreia||Math.hypot(ator.x-ultimoPassoAreia.x,ator.z-ultimoPassoAreia.z)>.61){
    ladoPasso=-ladoPasso;
    const x=ator.x+Math.cos(ator.h)*ladoPasso*.105,z=ator.z-Math.sin(ator.h)*ladoPasso*.105;
    marcasAreia.marcar(x,z,ator.h,.075,.155,lerp(.33,.18,umidadeAreia(ator.y)));
    ultimoPassoAreia={x:ator.x,z:ator.z};
  }
  marcasAreia.enviar();
}
