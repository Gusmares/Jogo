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
        if(relevo){relevo.wrapS=relevo.wrapT=THREE.RepeatWrapping;relevo.anisotropy=4;relevo.needsUpdate=true;}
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
      ...(SOIL2_ON?{soilDet:{value:marcasAreia.texturaD},soilSnow:marcasAreia.zonaNeve}:{}),
      packColor:{value:terra.albedo},packNormal:{value:terra.normalR},packReady:{value:0}};
    const loader=new THREE.TextureLoader();
    material.userData.pacotesReady=Promise.all(['solo-base.jpg','solo-normal-rugosidade.png'].map(nome=>loader.loadAsync('assets/world/texturas-pbr/'+nome))).then(([base,normal])=>{
      for(const mapa of [base,normal]){mapa.minFilter=THREE.LinearFilter;mapa.generateMipmaps=false;mapa.needsUpdate=true;}
      base.encoding=THREE.sRGBEncoding;
      amostras.packColor.value=base;amostras.packNormal.value=normal;amostras.packReady.value=1;
      return true;
    }).catch(()=>false);
    material.normalScale.set(.72,.72);
    material.extensions={shaderTextureLOD:true};
    const relevoAreia=new THREE.TextureLoader().loadAsync('assets/world/solo-escaneado/areia-disp.jpg').catch(()=>null);
    material.userData.ready=Promise.all([...['grama','terra','rocha','areia'].map(digitalizado),relevoAreia]).then(([gr,te,ro,ar,relevo])=>{
      if(gr){material.map=gr.albedo;material.normalMap=gr.normalR;material.needsUpdate=true;}
      if(te){amostras.pbrTerra.value=te.albedo;amostras.pbrNTerra.value=te.normalR;}
      if(ro){amostras.pbrRocha.value=ro.albedo;amostras.pbrNRocha.value=ro.normalR;}
      if(ar){amostras.sandColor.value=ar.albedo;amostras.sandNormal.value=ar.normalR;}
      if(relevo){relevo.wrapS=relevo.wrapT=THREE.RepeatWrapping;relevo.anisotropy=4;relevo.needsUpdate=true;amostras.sandHeight.value=relevo;}
      return Boolean(gr&&te&&ro);
    });
    material.onBeforeCompile=sh=>{
      Object.assign(sh.uniforms,amostras,superficieMar);
      /* G6: com a costa (water.js SHORE_ON) e a chuva G4 ligadas, a faixa molhada da areia vem do estado ÚNICO do Rain (alimentado pela lâmina da SWE) dentro do tile */
      const costaMolhada=typeof SHORE_ON!=='undefined'&&SHORE_ON&&rainR2();
      if(costaMolhada){sh.uniforms.shoreRect=shoreU.shoreRect;sh.uniforms.shoreInfo=shoreU.shoreInfo;}
      sh.vertexShader=`varying float pbrInclinacao; varying vec3 sandWorld;
        uniform sampler2D sandTracks;
        uniform vec2 sandOrigin,sandFocus;
      `+sh.vertexShader.replace('#include <beginnormal_vertex>',
        '#include <beginnormal_vertex>\npbrInclinacao = 1.0 - normal.y;').replace('#include <begin_vertex>',`
        #include <begin_vertex>
        sandWorld=position;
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
        varying vec3 sandWorld;
        uniform sampler2D pbrTerra,pbrRocha,pbrNTerra,pbrNRocha,packColor,packNormal;
        uniform sampler2D sandColor,sandNormal,sandHeight,sandTracks;
        uniform vec2 sandOrigin,sandFocus;
        uniform float sandWet,sandPatchActive,packReady,campoDistante;${SOIL2_ON?`
        uniform sampler2D soilDet;uniform vec4 soilSnow;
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
          return (celula+(fract(uv)*506.0+3.0)/512.0)*.25;
        }
        void misturarPacote(float tile,vec2 uv,float peso,inout vec3 cor,inout vec4 normalMix){
          if(peso<=.002)return;
          vec2 amostra=uvPacote(tile,uv);
          cor+=mapTexelToLinear(texture2D(packColor,amostra)).rgb*peso;
          normalMix+=texture2D(packNormal,amostra)*peso;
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
        celulasSolo(vUv*1.45,aSolo,bSolo,cSolo,pesosSolo);
        vec2 uvGrama=vUv*4.2, uvTerra=vUv*3.8, uvRocha=vUv*1.5;
        float distancia=smoothstep(24.0,130.0,length(vViewPosition));
        float terrenoDistante=smoothstep(88.0,128.0,length(vViewPosition));
        vec2 coordenadas=vUv*.47;
        float macro=coberturaSolo(coordenadas);
        float local=coberturaSolo(coordenadas*3.4+vec2(29.1,17.7));
        float pedra=smoothstep(.105,.34,pbrInclinacao+(local-.5)*.16);
        float solo=smoothstep(.49,.76,macro*.74+local*.26);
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
          float pesoGrama=.44*(1.0-terraExposta)*(1.0-cascalho);
          float gramaVariada=smoothstep(.36,.68,variacao+grao*.18);
          float terraVariada=smoothstep(.27,.59,variacao+grao*.19);
          float pedraVariada=smoothstep(.32,.66,variacao+grao*.19);
          vec2 uvLocalPack=sandWorld.xz*.48;
          vec3 basePack=vec3(0.0);
          vec4 normalPack=vec4(0.0);
          float serapilheira=smoothstep(.44,.77,coberturaSolo(sandWorld.xz*.029+vec2(32.4,19.1)))*.58;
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
          misturarPacote(14.0,sandWorld.xz*.26,pesoPedra*paredao*(1.0-pedraVariada),basePack,normalPack);
          misturarPacote(15.0,sandWorld.xz*.26,pesoPedra*paredao*pedraVariada,basePack,normalPack);
          misturarPacote(4.0,uvLocalPack,pesoTerra*terraVariada,basePack,normalPack);
          float soma=pesoGrama+pesoTerra+pesoPedra;
          diffuseColor.rgb=diffuseColor.rgb*(1.0-soma*pertoPacote)+basePack*pertoPacote;
          pbrNormal=pbrNormal*(1.0-soma*pertoPacote)+normalPack*pertoPacote;
        }
        vec2 marcaNormal=vec2(0.0);
        if(faixa>.025){
          vec2 texAreia=sandWorld.xz*.50;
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
            vec2 soilSl;vec4 mt=soilMacroAt(sandWorld.xz,soilSl);
            marca=vec2(clamp(mt.r*4.0,0.0,1.0),clamp(mt.g*3.0,0.0,1.0))*alcanceMarca;
            soilM=mt.a*alcanceMarca;soilC=mt.b*alcanceMarca;
            vec3 soilDd=soilDetalhe(sandWorld.xz,1.0-smoothstep(4.0,13.0,length(vViewPosition)));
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
      `).replace('#include <roughnessmap_fragment>','float roughnessFactor = pbrNormal.a;')
        .replace('#include <normal_fragment_maps>',`
          vec3 mapN=pbrNormal.xyz*2.0-1.0;
          mapN.xy+=marcaNormal;
          mapN.xy*=normalScale*(1.0-distancia*.83);
          normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);
        `);
    };
    material.customProgramCacheKey=()=> 'neon-solo-pbr-costa-v12'+(SOIL2_ON?'-s2':'');
    return materialMolhado(material,.55,true);
  }
  function pedra(material){
    const t=gerar('rocha');
    material.map=t.albedo;material.normalMap=t.normalR;material.roughness=.90;material.needsUpdate=true;
    digitalizado('rocha').then(foto=>{if(foto){material.map=foto.albedo;material.normalMap=foto.normalR;material.needsUpdate=true;}});
    return material;
  }
  function estrada(material, asfaltoEmenda){
    // As emendas usam dois samplers de asfalto. Reserve unidades para chuva e sombras.
    const deformarSolo=SOIL2_ON&&!asfaltoEmenda;
    const t=gerar('terra');
    const mapaAltura={value:t.altura};
    material.color.setHex(0xffffff);material.map=t.albedo;material.normalMap=t.normalR;material.roughness=1;
    material.normalScale.set(.78,.78);
    const variantes={
      estradaBarro:{value:t.albedo},estradaNBarro:{value:t.normalR},
      estradaLama:{value:t.albedo},estradaNLama:{value:t.normalR},
      alturaLama:{value:t.altura},varianteEstrada:{value:0},umidadeEstrada:umidadeVisual.valor
    };
    const baseReady=digitalizado('ground079s').then(async cascalho=>{
      const foto=cascalho||await digitalizado('terra');
      if(foto){material.map=foto.albedo;material.normalMap=foto.normalR;material.needsUpdate=true;}
      if(cascalho?.relevo)mapaAltura.value=cascalho.relevo;
      return !!foto;
    });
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
      if(deformarSolo)Object.assign(sh.uniforms,{sandTracks:{value:marcasAreia.textura},soilDet:{value:marcasAreia.texturaD},sandFocus:{value:marcasAreia.foco}});
      if(rainR2())rainUniforms(sh);
      sh.vertexShader='attribute float estradaBorda,estradaUso;\nvarying float coberturaEstrada,usoEstrada;\nvarying vec3 estradaMundo;\n'+sh.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nestradaMundo=(modelMatrix*vec4(position,1.0)).xyz; coberturaEstrada=estradaBorda; usoEstrada=estradaUso;');
      if(asfaltoEmenda){
        sh.vertexShader='attribute float asfaltoPeso;\nattribute vec3 asfaltoUV;\nvarying float misturaAsfalto;\nvarying vec3 pinturaAsfalto;\n'+sh.vertexShader.replace(
          'coberturaEstrada=estradaBorda;', 'coberturaEstrada=estradaBorda; misturaAsfalto=asfaltoPeso; pinturaAsfalto=asfaltoUV;');
      }
      sh.fragmentShader=`${asfaltoEmenda?`uniform sampler2D asfaltoEmenda,atlasAsfaltoEmenda; uniform vec3 tomAsfaltoEmenda; uniform float atlasAtivoEmenda,atlasSRGBEmenda; varying float misturaAsfalto; varying vec3 pinturaAsfalto,sulcosEmenda;
        float hashAsf(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
        float ruidoAsf(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hashAsf(i),hashAsf(i+vec2(1.,0.)),f.x),mix(hashAsf(i+vec2(0.,1.)),hashAsf(i+vec2(1.,1.)),f.x),f.y);}`:''}
        varying vec3 estradaMundo;
        varying float coberturaEstrada,usoEstrada;
        uniform sampler2D alturaEstrada,alturaLama,estradaBarro,estradaNBarro,estradaLama,estradaNLama;
        uniform float varianteEstrada,umidadeEstrada;${deformarSolo?`
        uniform sampler2D sandTracks,soilDet;uniform vec2 sandFocus;
        ${SOIL_GLSL_FN}`:''}
        ${lamaEstradaGLSL}
      `+sh.fragmentShader.replace('#include <map_fragment>',`
        vec2 uvSolo=estradaMundo.xz*.19;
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
          vec2 passo=clamp(direcao/max(.27,abs(dot(nSolo,olhar))),vec2(-1.4),vec2(1.4))*.003*perto;
          float camada=0.;
          for(int i=0;i<6;i++){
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
        if(varianteEstrada>.5){
          float barro=max(compactacao,smoothstep(.13,.55,lama)*.82);
          float poca=smoothstep(.43,.94,lama+compactacao*.12);
          corEstrada=mix(corEstrada,mapTexelToLinear(texture2D(estradaBarro,uvSolo*.82)),barro);
          relevoEstrada=mix(relevoEstrada,texture2D(estradaNBarro,uvSolo*.82),barro);
          corEstrada=mix(corEstrada,mapTexelToLinear(texture2D(estradaLama,uvSolo*.82))*.81,poca*.82);
          relevoEstrada=mix(relevoEstrada,texture2D(estradaNLama,uvSolo*.82),poca*.92);
          relevoEstrada.a=mix(relevoEstrada.a,min(.34,relevoEstrada.a),poca*.92);
        }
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
        ${asfaltoEmenda?`vec3 asfalto=tomAsfaltoEmenda+(texture2D(asfaltoEmenda,estradaMundo.xz*.25).rgb-vec3(.27))*.52;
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
          normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);${deformarSolo?`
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
        #include <lights_physical_fragment>`);
    };
    material.customProgramCacheKey=()=> 'neon-estrada-terreno-v8'+(asfaltoEmenda?'-emenda':'')+(rainR2()?'-r2':'')+(deformarSolo?'-s2':'');
    material.needsUpdate=true;
    return material;
  }
  return {terreno,pedra,estrada};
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
   poca: o material pode ter poça; fluxo: escorrimento em faces verticais (só materialMolhado, que declara wetRain/wetTime/wetDrops) */
function rainBodyGLSL(pos,base,ret,poca,fluxo){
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
function materialMolhado(material, retencao=1, poca=false){
  if(!material?.isMeshStandardMaterial||material.transparent||materiaisMolhados.has(material))return material;
  if(!gotasReady){
    gotasReady=new THREE.TextureLoader().loadAsync('assets/world/texturas-pbr/gotas-mascara.png').then(mapa=>{
      mapa.wrapS=mapa.wrapT=THREE.RepeatWrapping;
      mapa.anisotropy=4;
      mascaraGotas.value=mapa;gotasImportadas.value=1;
      return true;
    }).catch(()=>false);
  }
  materiaisMolhados.add(material);
  const compilar=material.onBeforeCompile;
  const chave=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>chave+':chuva:'+retencao+(rainR2()?':r2'+(poca?'p':''):'');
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
        `+rainParsGLSL+shader.fragmentShader.replace('#include <lights_physical_fragment>',rainBodyGLSL('wetPosition','wetness',retencao,poca,true)+'\n#include <lights_physical_fragment>');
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
        const h=HG[i0]*w+HG[i1]*u+HG[i2]*v;
        position.setXYZ(i,x,h,z);
        uv.setXY(i,x*.10,z*.10);
        for(let k=0;k<3;k++){
          const j=i*3+k;
          normal.array[j]=baseNormal[i0*3+k]*w+baseNormal[i1*3+k]*u+baseNormal[i2*3+k]*v;
          color.array[j]=baseColor[i0*3+k]*w+baseColor[i1*3+k]*u+baseColor[i2*3+k]*v;
        }
      }
      for(const atributo of [position,normal,color,uv])atributo.needsUpdate=true;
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
  const macro=new Uint8Array(n*n*4),det=new Uint8Array(nd*nd*4);
  const mk=(data,w)=>{const t=new THREE.DataTexture(data,w,w,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.minFilter=t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;t.flipY=false;t.needsUpdate=true;return t;};
  const textura=mk(macro,n),texturaD=mk(det,nd);
  const stR=new Float32Array(NC*NC),stB=new Float32Array(NC*NC),stC=new Float32Array(NC*NC),stM=new Float32Array(NC*NC);
  const CH=16,CW=NW+8,cE=new Float32Array(CW*(CH+4)),cD=new Float32Array(CW*(CH+4)),cC=new Float32Array(CW*(CH+4)),cM=new Float32Array(CW*(CH+4));
  const jobs=[];
  let wx0=1e9,wz0=1e9,remontar=false,fonte=null,materialFonte=null,malha=null,temMarcas=false,ultimoEnvio=-1,tempo=0,dados=false,ultimaChecagem=-1;
  let rowLo=1e9,rowHi=-1,dRowLo=1e9,dRowHi=-1,dox=null,doz=null;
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
        const h=HG[i0]*w+HG[i1]*u+HG[i2]*v;
        position.setXYZ(i,x,h,z);
        uv.setXY(i,x*.10,z*.10);
        for(let k=0;k<3;k++){
          const j=i*3+k;
          normal.array[j]=baseNormal[i0*3+k]*w+baseNormal[i1*3+k]*u+baseNormal[i2*3+k]*v;
          color.array[j]=baseColor[i0*3+k]*w+baseColor[i1*3+k]*u+baseColor[i2*3+k]*v;
        }
      }
      for(const atributo of [position,normal,color,uv])atributo.needsUpdate=true;
      malha.geometry.computeBoundingSphere();
      malha.geometry.boundingSphere.radius+=.12;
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
    const lo=mod(2*iz0,n),hi=mod(2*iz1+1,n);
    if(lo<=hi&&hi-lo<n-1){if(lo<rowLo)rowLo=lo;if(hi>rowHi)rowHi=hi;}else{rowLo=0;rowHi=n-1;}
  }
  function fatia(ix0,iz0,ix1,iz1){   // copia do Soil (margem de 2 células) para o staging em toro e compõe os texels
    const mx0=ix0-2,mz0=iz0-2,w=ix1-ix0+5,h=iz1-iz0+5;
    const found=w<=CW&&h<=CH+4?Soil.copyRegion(mx0,mz0,w,h,cE,cD,cC,cM):-1;
    if(found<0)return 1;
    for(let j=0;j<h;j++){const row=((mz0+j)&511)*NC;for(let i=0;i<w;i++){const k=row+((mx0+i)&511),o=j*w+i;stR[k]=cE[o]+cC[o];stB[k]=cD[o];stC[k]=cC[o];stM[k]=cM[o];}}
    if(found===0){   // sem nenhum tile na região (com a margem): todas as entradas são 0, então os texels são 0 (exato) e a convolução é pulada
      for(let j=iz0;j<=iz1;j++)for(let b=0;b<2;b++){const tz=mod(2*j+b,n);for(let i=ix0;i<=ix1;i++)for(let a=0;a<2;a++){const p=(tz*n+mod(2*i+a,n))*4;macro[p]=macro[p+1]=macro[p+2]=macro[p+3]=0;}}
      const lo=mod(2*iz0,n),hi=mod(2*iz1+1,n);
      if(lo<=hi&&hi-lo<n-1){if(lo<rowLo)rowLo=lo;if(hi>rowHi)rowHi=hi;}else{rowLo=0;rowHi=n-1;}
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
    for(let tz=tz0;tz<=tz1;tz++){const row=mod(tz,nd)*nd;for(let tx=tx0;tx<=tx1;tx++){const p=(row+mod(tx,nd))*4;det[p]=det[p+1]=det[p+2]=det[p+3]=0;}}
    const lo=mod(tz0,nd),hi=mod(tz1,nd);
    if(lo<=hi&&hi-lo<nd-1){if(lo<dRowLo)dRowLo=lo;if(hi>dRowHi)dRowHi=hi;}else{dRowLo=0;dRowHi=nd-1;}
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
    const lo=mod(tz0,nd),hi=mod(tz1,nd);
    if(lo<=hi&&hi-lo<nd-1){if(lo<dRowLo)dRowLo=lo;if(hi>dRowHi)dRowHi=hi;}else{dRowLo=0;dRowHi=nd-1;}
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
    const nx=Math.floor((x-lado/2)/CELL),nz=Math.floor((z-lado/2)/CELL);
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
  function subir(tex,data,w,lo,hi){
    if(!renderer.copyTextureToTexture){tex.needsUpdate=true;return;}
    const rows=hi-lo+1;
    fonteSrc.image={data:data.subarray(lo*w*4,(hi+1)*w*4),width:w,height:rows};
    posSub.set(0,lo);
    renderer.copyTextureToTexture(posSub,fonteSrc,tex);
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
      if(rowHi>=rowLo){subir(textura,macro,n,rowLo,rowHi);rowLo=1e9;rowHi=-1;stats.uploadsMacro++;}
      if(dRowHi>=dRowLo){subir(texturaD,det,nd,dRowLo,dRowHi);dRowLo=1e9;dRowHi=-1;stats.uploadsDet++;}
      ultimoEnvio=tempo;
    }
    stats.msUpload+=performance.now()-tC;
  }
  function limpar(){   // descarta tudo e reconstrói a janela (load/reset)
    macro.fill(0);det.fill(0);stR.fill(0);stB.fill(0);stC.fill(0);stM.fill(0);jobs.length=0;
    rowLo=0;rowHi=n-1;dRowLo=0;dRowHi=nd-1;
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
const soilAdaptGround=SOIL2_ON?((r,x,z,via,lama,umid)=>{
  const n=r.name;let base,moist=0,sat=0;
  if(n==='areia'){base=Soil.ID.areiaSeca;moist=umid;}
  else if(n==='lama'&&!via){base=Soil.ID.areiaUmida;moist=1;}
  else if(via&&via.tipo==='terra'){if(n==='lama'){base=Soil.ID.lama;sat=1;moist=lama;}else{base=Soil.ID.terra;sat=lama;moist=lama*.7;}}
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
  Soil.configure({providers:{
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
const SOIL_PUFF_COR=[0x888888,0xd9c28f,0x8e7d5e,0x4e3b29,0xeef2f6,0x9a9486,0x7a6244];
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
const soilCarStep=SOIL2_ON?((c,p,dt)=>{
  const fo=marcasSolo.foco;
  if(Math.abs(c.x-fo.x)>26||Math.abs(c.z-fo.y)>26)return;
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
