'use strict';
function criarClimaIlha(cena, ambiente, sol, agua, painel){
  const estados=[
    {nome:'Sol',tempo:65,ceu:'#448dcb',horizonte:'#b5dcea',luz:'#fff4d4',agua:'#336a84',direcao:[-.65,.82,-.35],forca:1.35,ambiente:1.8,fog:.000095,nuvens:.32,chuva:0},
    {nome:'Fim de tarde',tempo:55,ceu:'#58688d',horizonte:'#ffac78',luz:'#ffb06c',agua:'#5c6c82',direcao:[-.95,.15,-.2],forca:1.5,ambiente:1.28,fog:.00014,nuvens:.42,chuva:0},
    {nome:'Tempestade',tempo:48,ceu:'#202e46',horizonte:'#667889',luz:'#a1b4d3',agua:'#25495a',direcao:[-.45,.62,-.2],forca:.40,ambiente:.91,fog:.00046,nuvens:.91,chuva:1}
  ].map(e=>({...e,ceu:new THREE.Color(e.ceu),horizonte:new THREE.Color(e.horizonte),luz:new THREE.Color(e.luz),
    agua:new THREE.Color(e.agua),direcao:new THREE.Vector3(...e.direcao).normalize()}));
  const uniformes={
    uTempo:{value:0},uNuvens:{value:.32},uFlash:{value:0},uChuva:{value:0},
    uCeu:{value:estados[0].ceu.clone()},uHorizonte:{value:estados[0].horizonte.clone()},
    uSol:{value:estados[0].direcao.clone()},uLuz:{value:estados[0].luz.clone()}
  };
  const materialCeu=new THREE.ShaderMaterial({
    uniforms:uniformes,side:THREE.BackSide,depthWrite:false,
    vertexShader:`
      varying vec3 vDirecao;
      void main(){vDirecao=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
    `,
    fragmentShader:`
      varying vec3 vDirecao;
      uniform float uTempo,uNuvens,uFlash,uChuva;
      uniform vec3 uCeu,uHorizonte,uSol,uLuz;
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float noise2(vec2 p){
        vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
      }
      void main(){
        vec3 dir=normalize(vDirecao);
        float h=clamp(dir.y,0.,1.);
        vec3 cor=mix(uHorizonte,uCeu,pow(h,.55));
        vec2 uv=dir.xz/(.18+max(0.,dir.y))*2.5+vec2(uTempo*.021,uTempo*.007);
        float ruido=.57*noise2(uv)+.27*noise2(uv*2.1)+.11*noise2(uv*4.2)+.05*noise2(uv*8.3);
        float nuvem=smoothstep(.83-.57*uNuvens,1.02-.50*uNuvens,ruido)*smoothstep(-.02,.15,dir.y);
        vec3 corNuvem=mix(uHorizonte*.89+uLuz*.18,uCeu*.41,uChuva);
        cor=mix(cor,corNuvem,nuvem*.88);
        float frente=max(0.,dot(dir,uSol));
        float brilho=(pow(frente,22.)*.33+pow(frente,125.)*.43+smoothstep(.99935,.9997,frente)*1.15)*(1.-uChuva)*(1.-nuvem*.69);
        cor+=uLuz*brilho+vec3(.43,.52,.71)*uFlash;
        gl_FragColor=vec4(cor,1.);
        #include <tonemapping_fragment>
        #include <encodings_fragment>
      }
    `
  });
  const ceu=new THREE.Mesh(new THREE.SphereGeometry(11000,32,20),materialCeu);
  ceu.frustumCulled=false;ceu.renderOrder=-10;cena.add(ceu);

  const gotas=1100,largura=46,altura=29;
  const pontos=new Float32Array(gotas*6),fases=new Float32Array(gotas*3);
  let s=7249;
  const sorteio=()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};
  for(let i=0;i<fases.length;i++)fases[i]=sorteio();
  const geo=new THREE.BufferGeometry();
  const posicao=new THREE.BufferAttribute(pontos,3).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position',posicao);
  const matChuva=new THREE.LineBasicMaterial({color:'#c7dcf3',transparent:true,opacity:0,depthWrite:false});
  const chuva=new THREE.LineSegments(geo,matChuva);
  chuva.frustumCulled=false;chuva.renderOrder=2;cena.add(chuva);

  const neblina=cena.fog;
  const estado={forca:estados[0].forca,ambiente:estados[0].ambiente,fog:estados[0].fog,agua:estados[0].agua.clone()};
  let modo='auto',indice=0,tempo=0,ciclo=0,relampago=0,espera=1.8,chuvaAtual=0,rotulo='';
  painel.seletor.onchange=()=>{
    modo=painel.seletor.value;
    indice=modo==='auto'?0:Math.max(0,Math.min(2,Number(modo)||0));
    ciclo=0;espera=1.6;relampago=0;
  };

  function atualizar(dt,camera,visaoGeral){
    tempo+=dt;ciclo+=dt;
    if(modo==='auto'&&ciclo>=estados[indice].tempo){ciclo=0;indice=(indice+1)%estados.length;}
    const alvo=estados[indice],t=1-Math.exp(-dt*1.45);
    const aproximar=(a,b)=>THREE.MathUtils.lerp(a,b,t);
    chuvaAtual=aproximar(chuvaAtual,alvo.chuva);
    if(indice===2&&chuvaAtual>.38){
      espera-=dt;
      if(espera<=0){relampago=.43;espera=5+sorteio()*10;}
    }
    relampago=Math.max(0,relampago-dt);
    const pulso=relampago>.34?1:relampago>.23?.12:relampago>.13?.72:relampago*2;
    uniformes.uTempo.value=tempo;
    uniformes.uCeu.value.lerp(alvo.ceu,t);uniformes.uHorizonte.value.lerp(alvo.horizonte,t);
    uniformes.uLuz.value.lerp(alvo.luz,t);uniformes.uSol.value.lerp(alvo.direcao,t).normalize();
    uniformes.uNuvens.value=aproximar(uniformes.uNuvens.value,alvo.nuvens);
    uniformes.uChuva.value=chuvaAtual;uniformes.uFlash.value=pulso;
    estado.forca=aproximar(estado.forca,alvo.forca);
    estado.ambiente=aproximar(estado.ambiente,alvo.ambiente);
    estado.fog=aproximar(estado.fog,alvo.fog);
    estado.agua.lerp(alvo.agua,t);
    sol.color.copy(uniformes.uLuz.value);sol.position.copy(uniformes.uSol.value).multiplyScalar(1500);
    sol.intensity=estado.forca+pulso*2.15;
    ambiente.intensity=estado.ambiente+pulso*.63;
    agua.material.color.copy(estado.agua);
    neblina.color.copy(uniformes.uHorizonte.value);
    neblina.density=estado.fog*(visaoGeral?.09:1);
    ceu.position.copy(camera.position);
    chuva.visible=!visaoGeral&&chuvaAtual>.02;
    if(chuva.visible){
      chuva.position.copy(camera.position);
      matChuva.opacity=chuvaAtual*.68;
      for(let i=0;i<gotas;i++){
        const k=i*3,p=i*6;
        const y=((fases[k+1]-tempo*.88)%1+1)%1;
        const x=((fases[k]+tempo*.14)%1)*largura-largura/2;
        const z=((fases[k+2]+tempo*.05)%1)*largura-largura/2;
        pontos[p]=x;pontos[p+1]=y*altura-13;pontos[p+2]=z;
        pontos[p+3]=x+.27;pontos[p+4]=pontos[p+1]-1.55;pontos[p+5]=z+.1;
      }
      posicao.needsUpdate=true;
    }
    if(rotulo!==alvo.nome){rotulo=alvo.nome;painel.rotulo.textContent=rotulo;}
  }
  return {atualizar};
}
