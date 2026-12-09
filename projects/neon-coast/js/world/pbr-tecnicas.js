/* ---------------- TÉCNICAS PBR PARA OS MATERIAIS DA BIBLIOTECA (Three r128) ----------------
   Versão própria, em GLSL de scripts clássicos, das ideias de bibliotecas que só rodam em Three novo (three-hex-tiling, tsl-hex-tiling, three-layered-material):
   • anti-repetição: três amostras em grade hexagonal, cada uma com deslocamento e giro próprios, misturadas por peso e brilho (Mikkelsen, "Practical Real-Time Hex-Tiling");
   • mistura por altura: a camada pintada entra primeiro nas partes altas do próprio desenho (pedra aparece antes da fresta);
   • projeção triplanar: em barranco a textura é projetada de lado, sem esticar;
   • variação grande: manchas de claro/escuro em escala de metros;
   • profundidade 3D (parallax occlusion mapping): o raio da câmera anda dentro do mapa de altura, então pedra tampa fresta, e a fresta fica na sombra.
   Os ajustes são por material (material.json, campo "ajustes") e valem no chão pintado (terreno-materiais.js / solo-pbr.js) e nos objetos (placements.js). */
'use strict';
const PbrTecnicas = (() => {
  /* [mínimo, máximo] de cada ajuste; antiRepeticao e triplanar são liga/desliga (0 ou 1) */
  const FAIXAS = { antiRepeticao: [0, 1], giro: [0, 1], mistura: [0, 1], triplanar: [0, 1], variacao: [0, 1], relevo: [0, 2], rugosidade: [0.4, 1.6], profundidade: [0, 20], brilho: [0.5, 3] };   // profundidade em centímetros
  const FUNDO = /rock|rocha|stone|pedra|gravel|brita|cascalho|ground|terra|mud|lama|bark|root/i;
  /* desenho alinhado (tijolo, piso, tábua) vira remendo com giro e deslocamento: começa sem anti-repetição */
  const ALINHADO = /brick|tijolo|paving|paver|tiles?(?![a-z])|plank|wood|madeira|cal[cç]ad|paralelo|cobble|roof|siding|panel|facade|fabric|corrugated/i;

  function normalizar(ajustes, nome) {
    const texto = String(nome || '').replace(/_/g, ' '), alinhado = ALINHADO.test(texto);
    const padrao = { antiRepeticao: alinhado ? 0 : 1, giro: 0.15, mistura: 0.5, triplanar: 1, variacao: 0.35, relevo: 1, rugosidade: 1, profundidade: alinhado ? 3 : FUNDO.test(texto) ? 9 : 5, brilho: 1 };
    const out = {};
    for (const [k, [min, max]] of Object.entries(FAIXAS)) {
      const v = ajustes ? +ajustes[k] : NaN;
      out[k] = ajustes && ajustes[k] !== undefined && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : padrao[k];
    }
    return out;
  }

  /* funções GLSL comuns ao chão e aos objetos (prefixo pt para não colidir com o shader que recebe) */
  const GLSL = `
    vec2 ptHash(vec2 p){
      vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
      q+=dot(q,q.yzx+33.33);
      return fract((q.xx+q.yz)*q.zy);
    }
    float ptRuido(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.0-2.0*f);
      return mix(mix(ptHash(i).x,ptHash(i+vec2(1,0)).x,f.x),mix(ptHash(i+vec2(0,1)).x,ptHash(i+vec2(1,1)).x,f.x),f.y);
    }
    /* grade hexagonal (triângulos): três centros vizinhos e o peso de cada um; uv em repetições da textura */
    void ptCelulas(vec2 uv,out vec2 a,out vec2 b,out vec2 c,out vec3 peso){
      vec2 q=vec2(uv.x-uv.y*.57735,uv.y*1.15470)*1.8;
      vec2 i=floor(q),f=fract(q);
      b=i+vec2(1,0);c=i+vec2(0,1);
      if(f.x+f.y<1.0){a=i;peso=vec3(1.0-f.x-f.y,f.x,f.y);}
      else{a=i+1.0;peso=vec3(f.x+f.y-1.0,1.0-f.y,1.0-f.x);}
    }
    /* uv da variante daquele centro: giro sorteado (até giro*360 graus) e deslocamento */
    vec2 ptVariante(vec2 uv,vec2 id,float giro,out mat2 r){
      vec2 h=ptHash(id);
      float ang=(h.x-.5)*6.2831853*giro,co=cos(ang),se=sin(ang);
      r=mat2(co,se,-se,co);
      return r*uv+ptHash(id+19.19)*31.7;
    }
    /* o relevo da variante girada volta para o eixo da textura original */
    vec2 ptDesgirar(vec2 n,mat2 r){return vec2(dot(r[0],n),dot(r[1],n));}
    /* peso final: transição curta e puxada para a amostra mais clara (evita o "fantasma" de duas texturas sobrepostas) */
    vec3 ptPesos(vec3 peso,vec3 brilho){
      vec3 p2=peso*peso,w=p2*p2*p2*peso*(.35+brilho*brilho);
      return w/max(dot(w,vec3(1.0)),1e-6);
    }
    /* manchas grandes em coordenadas de mundo: 1 = sem mudança */
    float ptVariacao(vec2 metros,float forca){
      float m=ptRuido(metros*.11)*.65+ptRuido(metros*.027+31.7)*.35;
      return 1.0+(m-.5)*.9*forca;
    }
    /* cobertura da camada sobre o que está embaixo: forca 0 = o peso pintado; forca 1 = as partes altas aparecem primeiro */
    float ptCobertura(float peso,float altura,float forca){
      return mix(peso,clamp((peso*1.22+altura-1.0)/.22,0.0,1.0),forca);
    }`;

  /* ---- objetos (MeshStandardMaterial): anti-repetição, variação, relevo, rugosidade e profundidade 3D; a uv é a do próprio material ---- */
  let semAltura = null;
  function objeto(material, ajustes, altura) {
    if (!semAltura) { semAltura = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat); semAltura.needsUpdate = true; }
    const u = material.userData.pbrT || (material.userData.pbrT = { ptA: { value: new THREE.Vector4() }, ptB: { value: new THREE.Vector4() }, ptAlt: { value: semAltura } });
    u.ptA.value.set(ajustes.antiRepeticao, ajustes.giro, ajustes.variacao, ajustes.relevo);
    if (altura) u.ptAlt.value = altura;
    u.ptB.value.set(ajustes.rugosidade, ajustes.profundidade / 100, u.ptAlt.value === semAltura ? 0 : 1, ajustes.brilho);
    if (material.userData.pbrTecnicas) return material;
    material.userData.pbrTecnicas = true;
    const anterior = material.onBeforeCompile, chave = material.customProgramCacheKey();
    material.customProgramCacheKey = () => chave + ':pbrt3';
    material.extensions = Object.assign({ derivatives: true, shaderTextureLOD: true }, material.extensions);
    material.onBeforeCompile = function (sh, r) {
      anterior.call(this, sh, r);
      Object.assign(sh.uniforms, u);
      sh.fragmentShader = `uniform vec4 ptA,ptB; uniform sampler2D ptAlt;
        float ptSombra=1.0,ptOclusao=1.0;
        ${GLSL}
        #if __VERSION__ >= 300
          #define ptLer(m,p,dx,dy) textureGrad(m,p,dx,dy)
        #else
          #define ptLer(m,p,dx,dy) texture2D(m,p)
        #endif
        /* altura no ponto, com a mesma mistura de pedaços usada na cor (senão o relevo escorrega do desenho) */
        float ptAltura(vec2 uv,vec2 dx,vec2 dy){
          if(ptA.x<.5)return ptLer(ptAlt,uv,dx,dy).r;
          vec2 ia,ib,ic;vec3 bar;ptCelulas(uv,ia,ib,ic,bar);
          mat2 r1,r2,r3;
          vec2 u1=ptVariante(uv,ia,ptA.y,r1),u2=ptVariante(uv,ib,ptA.y,r2),u3=ptVariante(uv,ic,ptA.y,r3);
          vec3 h=vec3(ptLer(ptAlt,u1,r1*dx,r1*dy).r,ptLer(ptAlt,u2,r2*dx,r2*dy).r,ptLer(ptAlt,u3,r3*dx,r3*dy).r);
          return dot(h,ptPesos(bar,h));
        }
      ` + sh.fragmentShader
        .replace('#include <map_fragment>', `
          bool ptHex=false; vec2 ptU1,ptU2,ptU3,ptDx,ptDy,ptUv=vec2(0.0); mat2 ptR1,ptR2,ptR3; vec3 ptW=vec3(0.0);
          #ifdef USE_MAP
            ptHex=ptA.x>.5;
            ptUv=vUv; ptDx=dFdx(vUv); ptDy=dFdy(vUv);
            float ptPerto=ptB.z*(1.0-smoothstep(16.0,30.0,length(vViewPosition)));
            if(ptPerto>.01&&ptB.y>.001){
              // eixos da uv em metros (no espaço da câmera), tirados das derivadas da tela
              vec3 p1=dFdx(-vViewPosition),p2=dFdy(-vViewPosition),nr=normalize(vNormal)*(gl_FrontFacing?1.0:-1.0),olho=normalize(vViewPosition);
              float det=ptDx.x*ptDy.y-ptDy.x*ptDx.y;
              if(abs(det)>1e-12){
                vec3 du=(p1*ptDy.y-p2*ptDx.y)/det,dv=(p2*ptDx.x-p1*ptDy.x)/det;
                vec3 gu=cross(dv,nr),gv=cross(nr,du);
                gu/=dot(du,gu); gv/=dot(dv,gv);
                float ndv=max(dot(nr,olho),.0);
                vec3 fundo=-(olho-nr*ndv)/max(ndv,.3)*ptB.y*ptPerto;          // quanto anda de lado até o fundo
                vec2 passoUv=vec2(dot(fundo,gu),dot(fundo,gv));
                float n=floor(mix(22.0,9.0,ndv)),dt=1.0/n,t=0.0,d=1.0-ptAltura(vUv,ptDx,ptDy),tAnt=0.0,dAnt=d;
                for(int i=0;i<22;i++){
                  if(t>=d)break;
                  tAnt=t;dAnt=d;t+=dt;
                  d=1.0-ptAltura(vUv+passoUv*t,ptDx,ptDy);
                }
                float a=t-d,b=dAnt-tAnt;
                t=mix(t,tAnt,clamp(a/max(a+b,1e-4),0.0,1.0));
                ptUv=vUv+passoUv*t;
                ptOclusao=1.0-t*.4*ptPerto;
                #if NUM_DIR_LIGHTS > 0
                  vec3 sol=directionalLights[0].direction; float nds=dot(nr,sol);
                  if(nds>.05&&t>.02){
                    vec3 lado=(sol-nr*nds)/max(nds,.25)*ptB.y*ptPerto;
                    vec2 solUv=vec2(dot(lado,gu),dot(lado,gv));
                    float tampa=0.0;
                    for(int i=1;i<=6;i++){
                      float f=float(i)/6.0,ti=t*(1.0-f);
                      tampa=max(tampa,(ti-(1.0-ptAltura(ptUv+solUv*(t*f),ptDx,ptDy)))*(1.0-f*.6));
                    }
                    ptSombra=1.0-clamp(tampa*4.0,0.0,1.0)*.75*ptPerto;
                  }
                #endif
              }
            }
            if(ptHex){
              vec2 ia,ib,ic;vec3 bar;ptCelulas(ptUv,ia,ib,ic,bar);
              ptU1=ptVariante(ptUv,ia,ptA.y,ptR1);ptU2=ptVariante(ptUv,ib,ptA.y,ptR2);ptU3=ptVariante(ptUv,ic,ptA.y,ptR3);
              vec4 c1=ptLer(map,ptU1,ptR1*ptDx,ptR1*ptDy),c2=ptLer(map,ptU2,ptR2*ptDx,ptR2*ptDy),c3=ptLer(map,ptU3,ptR3*ptDx,ptR3*ptDy);
              vec3 brilho;
              if(ptB.z>.5)brilho=vec3(ptLer(ptAlt,ptU1,ptR1*ptDx,ptR1*ptDy).r,ptLer(ptAlt,ptU2,ptR2*ptDx,ptR2*ptDy).r,ptLer(ptAlt,ptU3,ptR3*ptDx,ptR3*ptDy).r);
              else{vec3 luma=vec3(.299,.587,.114);brilho=vec3(dot(c1.rgb,luma),dot(c2.rgb,luma),dot(c3.rgb,luma));}
              ptW=ptPesos(bar,brilho);
              diffuseColor*=mapTexelToLinear(c1*ptW.x+c2*ptW.y+c3*ptW.z);
            }else{
              diffuseColor*=mapTexelToLinear(ptLer(map,ptUv,ptDx,ptDy));
            }
          #endif
          diffuseColor.rgb*=ptVariacao(wetPosition.xz+wetPosition.y*.7,ptA.z)*ptB.w;`)
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          reflectedLight.directDiffuse*=ptSombra*mix(1.0,ptOclusao,.5); reflectedLight.directSpecular*=ptSombra*ptOclusao;
          reflectedLight.indirectDiffuse*=ptOclusao; reflectedLight.indirectSpecular*=ptOclusao;`)
        .replace('#include <roughnessmap_fragment>', `
          float roughnessFactor=roughness;
          #ifdef USE_ROUGHNESSMAP
            if(ptHex)roughnessFactor*=ptLer(roughnessMap,ptU1,ptR1*ptDx,ptR1*ptDy).g*ptW.x+ptLer(roughnessMap,ptU2,ptR2*ptDx,ptR2*ptDy).g*ptW.y+ptLer(roughnessMap,ptU3,ptR3*ptDx,ptR3*ptDy).g*ptW.z;
            else roughnessFactor*=ptLer(roughnessMap,ptUv,ptDx,ptDy).g;
          #endif
          roughnessFactor=clamp(roughnessFactor*ptB.x,.04,1.0);`)
        .replace('#include <normal_fragment_maps>', `
          #ifdef TANGENTSPACE_NORMALMAP
            vec3 mapN;
            if(ptHex){
              vec3 n1=ptLer(normalMap,ptU1,ptR1*ptDx,ptR1*ptDy).xyz*2.0-1.0,n2=ptLer(normalMap,ptU2,ptR2*ptDx,ptR2*ptDy).xyz*2.0-1.0,n3=ptLer(normalMap,ptU3,ptR3*ptDx,ptR3*ptDy).xyz*2.0-1.0;
              mapN=vec3(ptDesgirar(n1.xy,ptR1)*ptW.x+ptDesgirar(n2.xy,ptR2)*ptW.y+ptDesgirar(n3.xy,ptR3)*ptW.z,n1.z*ptW.x+n2.z*ptW.y+n3.z*ptW.z);
            }else mapN=ptLer(normalMap,ptUv,ptDx,ptDy).xyz*2.0-1.0;
            mapN.xy*=normalScale*ptA.w;
            normal=perturbNormal2Arb(-vViewPosition,normal,mapN,faceDirection);
          #endif`);
    };
    material.needsUpdate = true;
    return material;
  }

  return { FAIXAS, GLSL, normalizar, objeto };
})();
if (typeof module !== 'undefined') module.exports = PbrTecnicas;
