'use strict';
let blueprint, erroBlueprint='';
try{blueprint=blueprintDoEndereco();}catch(error){blueprint=validarBlueprint(blueprintBase);erroBlueprint=error.message;}
const {escala, vias:rotas}=blueprint;
const mundo=(x,z)=>new THREE.Vector3((x-500)*escala,0,(z-525)*escala);
const contorno=[[174,218],[276,234],[335,282],[389,265],[478,141],[561,125],[639,111],[735,143],[832,119],[922,166],[969,237],[942,310],[870,316],[822,338],[890,371],[930,442],[876,493],[776,526],[754,600],[718,656],[681,741],[613,789],[551,860],[475,919],[436,943],[369,927],[340,905],[272,894],[193,861],[126,818],[86,751],[86,688],[72,635],[73,562],[83,497],[101,444],[99,396],[133,366],[137,303],[148,258]];
const costa=contorno.flatMap(([x,z],i)=>{
  const [a,b]=contorno[(i+1)%contorno.length];
  return [[x*.87+a*.13,z*.87+b*.13],[x*.13+a*.87,z*.13+b*.87]];
});
const ilhas=[
  [142,115,58,38],[231,112,26,20],[192,53,29,17],
  [322,111,66,46],[395,146,25,17],[300,50,22,14],[411,75,30,20],
  [970,343,20,16],[997,359,14,11],[954,369,10,8],
  [787,562,15,24],[812,581,11,16],[797,614,10,12],[765,625,12,8],
  [585,873,20,16],[609,898,17,10],[564,911,10,8],
  [112,864,21,14],[80,845,13,10],[55,824,11,8],
  [46,537,18,12],[29,564,11,8],[47,587,10,8]
];
const praias=[[908,431,23],[905,467,28],[752,615,23],[739,644,25],[635,778,44],[495,911,43],[165,837,33]];
const costoes=[[927,445,18],[860,490,27],[766,571,34],[723,666,22]];
const recorteRio={oeste:725,leste:995,norte:95,sul:330};
const marcosRio=[
  ['Maciço da Tijuca',-43.286,-22.951],['Corcovado',-43.211,-22.952],
  ['Pão de Açúcar',-43.157,-22.949],['Copacabana',-43.181,-22.978],
  ['Ipanema',-43.205,-22.987],['Lagoa Rodrigo de Freitas',-43.212,-22.972],
  ['Baía de Guanabara',-43.147,-22.898]
];
const instalacoes={
  aeroporto:{x:658,z:564,rx:19,rz:64,altura:40},
  base:{x:273,z:787,rx:17,rz:16,altura:75}
};
const terrenosTecnicos=Object.values(instalacoes);
const regioes=[
  ['#638e7c',243,298,70,50],['#426c4b',282,407,92,70],
  ['#a39763',370,560,60,40],['#bc956e',251,540,53,35],
  ['#a5a369',525,444,86,65],['#68765d',194,699,60,105],['#6a795e',590,210,140,68],
  ['#a49d8c',493,784,22,30],['#a49d8c',565,592,56,58],
  ['#a49d8c',720,395,69,43],['#a49d8c',870,181,43,20],
  ['#a49d8c',881,449,25,22],['#a49d8c',728,610,22,22]
].map(([cor,cx,cz,rx,rz])=>({cor:new THREE.Color(cor),cx,cz,rx,rz}));
const serras=blueprint.montanhas.map(({x,z,rx,rz,altura})=>[x,z,rx,rz,altura]);
const clamp=THREE.MathUtils.clamp;
const suave=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
function distanciaCosta(x,z){
  let dentro=false,distancia=Infinity;
  for(let i=0,j=costa.length-1;i<costa.length;j=i++){
    const [a,b]=costa[i],[c,d]=costa[j],dx=c-a,dz=d-b;
    if((b>z)!==(d>z)&&x<dx*(z-b)/dz+a)dentro=!dentro;
    const t=clamp(((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz),0,1);
    distancia=Math.min(distancia,(x-a-t*dx)**2+(z-b-t*dz)**2);
  }
  let margem=Math.sqrt(distancia)*(dentro?1:-1);
  for(const [cx,cz,rx,rz] of ilhas){
    const margemBatimetrica=1.22+14/Math.min(rx,rz);
    if(Math.abs(x-cx)>rx*margemBatimetrica||Math.abs(z-cz)>rz*margemBatimetrica)continue;
    const dx=(x-cx)/rx,dz=(z-cz)/rz;
    const borda=1+.13*Math.sin(Math.atan2(dz,dx)*3)+.08*Math.sin(Math.atan2(dz,dx)*5);
    margem=Math.max(margem,(borda-Math.hypot(dx,dz))*Math.min(rx,rz));
  }
  return margem;
}
function alcancePraia(x,z){
  let alcance=0;
  for(const [cx,cz,r] of praias)alcance=Math.max(alcance,1-suave(r*.4,r,Math.hypot(x-cx,z-cz)));
  for(const [cx,cz] of praiasRio)alcance=Math.max(alcance,1-suave(9,23,Math.hypot(x-cx,z-cz)));
  for(const [cx,cz,rx,rz] of ilhas){
    if(Math.abs(x-cx)<rx*1.4&&Math.abs(z-cz)<rz*1.4)return Math.max(alcance,.65);
  }
  return alcance;
}
function amostraElevacao({tamanho,altitudes},u,v){
  const dx=clamp(u,0,1)*(tamanho-1);
  const dz=clamp(v,0,1)*(tamanho-1);
  const i=Math.min(tamanho-2,Math.floor(dx)),j=Math.min(tamanho-2,Math.floor(dz));
  const k=j*tamanho+i;
  const norte=THREE.MathUtils.lerp(altitudes[k],altitudes[k+1],dx-i);
  const sul=THREE.MathUtils.lerp(altitudes[k+tamanho],altitudes[k+tamanho+1],dx-i);
  return THREE.MathUtils.lerp(norte,sul,dz-j);
}
function projetarRio(lon,lat){
  const {oeste,leste,norte,sul}=recorteRio;
  const {lon:centroLon,lat:centroLat,passo,tamanho}=elevacaoRio;
  const span=(tamanho-1)*passo/111195;
  const u=.5+(lon-centroLon)*Math.cos(centroLat*Math.PI/180)/span;
  const v=.5+(centroLat-lat)/span;
  return [THREE.MathUtils.lerp(oeste,leste,u),THREE.MathUtils.lerp(norte,sul,v)];
}
function mesclarRio(x,z,altura){
  const {oeste,leste,norte,sul}=recorteRio;
  if(x<oeste||x>leste||z<norte||z>sul)return altura;
  const peso=suave(oeste,oeste+38,x)*(1-suave(leste-8,leste,x))*
    suave(norte,norte+17,z)*(1-suave(sul-25,sul,z));
  const u=(x-oeste)/(leste-oeste),v=(z-norte)/(sul-norte);
  const medida=amostraElevacao(elevacaoRio,u,v);
  // A escala vertical acompanha a compressão do litoral na ilha.
  let recorte=Math.max(.55,medida*.42);
  if(medida<=.25){
    const costa=[[-.025,0],[.025,0],[0,-.027],[0,.027]].some(([dx,dz])=>amostraElevacao(elevacaoRio,u+dx,v+dz)>.25);
    recorte=costa?Math.max(-28,Math.min(-2,medida*.4)):-28;
  }
  return THREE.MathUtils.lerp(altura,recorte,peso);
}
const praiasRio=marcosRio.filter(([nome])=>nome==='Copacabana'||nome==='Ipanema').map(([,lon,lat])=>projetarRio(lon,lat));
const cortesUrbanos=[
  {prefixos:['Avenida da Guanabara','Avenida da orla','Acesso de Copacabana'],x0:870,x1:945,z0:173,z1:274,
    abertura:8,nivel:(x,z)=>5+.9*Math.sin((z-179)*.075)+.65*Math.cos((x-880)*.085)},
  {prefixos:['São Paulo ·'],x0:596,x1:835,z0:327,z1:485,
    abertura:12,nivel:(x,z)=>55+6*Math.sin((z-393)*.05)+3*Math.cos((x-708)*.07)},
  {prefixos:['Anel rodoviário · arco oeste e norte'],x0:169,x1:331,z0:247,z1:326,
    abertura:6,nivel:(x,z)=>4+.8*Math.sin((x-174)*.07)}
].map(corte=>({...corte,trechos:rotas.filter(rota=>corte.prefixos.some(prefixo=>rota.nome.startsWith(prefixo)))
  .flatMap(({pontos})=>pontos.slice(1).map(([bx,bz],i)=>{
    const [ax,az]=pontos[i];return [ax,az,bx-ax,bz-az];
  })).filter(([, ,dx,dz])=>dx||dz)}));
function greideUrbano(x,z,altura){
  for(const {x0,x1,z0,z1,trechos,abertura,nivel} of cortesUrbanos){
    if(x<x0||x>x1||z<z0||z>z1)continue;
    let menor=abertura*abertura;
    for(const [ax,az,dx,dz] of trechos){
      const t=clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz),0,1);
      menor=Math.min(menor,(x-ax-dx*t)**2+(z-az-dz*t)**2);
    }
    const corte=1-suave(3,abertura,Math.sqrt(menor));
    altura=THREE.MathUtils.lerp(altura,nivel(x,z),corte);
  }
  return altura;
}
const emTerra=(x,z)=>alturaEm((x-500)*escala,(z-525)*escala)>-.45;
function alturaEm(wx,wz){
  const x=wx/escala+500,z=wz/escala+525;
  let h=alturaNatural(wx,wz);
  for(const agua of blueprint.aguas){
    const d=Math.hypot((x-agua.x)/agua.rx,(z-agua.z)/agua.rz);
    if(d<1.4)h=Math.min(h,THREE.MathUtils.lerp(-agua.profundidade-.5,h,suave(.78,1.4,d)));
  }
  return greideUrbano(x,z,h);
}
function alturaNatural(wx,wz){
  const x=wx/escala+500,z=wz/escala+525, beira=distanciaCosta(x,z);
  if(beira<0)return mesclarRio(x,z,Math.max(-28,beira*2));
  const praia=alcancePraia(x,z);
  const costaMix=suave(0,12+praia*18,beira);
  const varzea=Math.exp(-(((x-246)/93)**2+((z-295)/55)**2));
  const colinas=32+15*Math.sin(x*.035+z*.018)+9*Math.sin(z*.065-x*.041)+4*Math.sin(x*.091+z*.107);
  let topo=THREE.MathUtils.lerp(colinas,2.4+1.7*Math.sin(x*.19+z*.11),suave(.25,.78,varzea));
  for(const [cx,cz,rx,rz,h] of serras){
    const d=((x-cx)/rx)**2+((z-cz)/rz)**2;
    topo+=h*Math.exp(-d*1.8)*(1+.10*Math.sin(x*.14+z*.13));
  }
  const pesoReal=1-suave(65,134,Math.hypot(x-493,z-784));
  // Mantém o desnível medido e troca o datum para encaixar a cidade no planalto da ilha.
  const tamanhoLocal=elevacaoMandirituba.passo*(elevacaoMandirituba.tamanho-1);
  const real=amostraElevacao(elevacaoMandirituba,.5+(x-493)*escala/tamanhoLocal,.5+(z-784)*escala/tamanhoLocal)-875;
  const pisoVale=2.2+1.6*Math.sin(x*.17+z*.13);
  const relevo=topo>pisoVale+24?topo:pisoVale+4*Math.log1p(Math.exp((topo-pisoVale)/4));
  let altitude=THREE.MathUtils.lerp(relevo,real,pesoReal)*costaMix;
  const faixaAreia=1-suave(2,11,beira);
  altitude=THREE.MathUtils.lerp(altitude,beira*.23,praia*faixaAreia);
  const planaltoSP=1-suave(25,69,Math.hypot((x-721)*.81,z-393));
  altitude=THREE.MathUtils.lerp(altitude,(55+7*Math.sin(z*.16)+4*Math.cos(x*.12))*costaMix,planaltoSP*.85);
  for(const [cx,cz,r] of costoes){
    const peso=(1-suave(3,r,Math.hypot(x-cx,z-cz)))*suave(0,6,beira);
    altitude+=peso*34;
  }
  for(const {x:cx,z:cz,rx,rz,altura} of terrenosTecnicos){
    const d=Math.max(Math.abs(x-cx)/rx,Math.abs(z-cz)/rz);
    altitude=THREE.MathUtils.lerp(altitude,altura,1-suave(.77,1.65,d));
  }
  return mesclarRio(x,z,altitude);
}
const cena=new THREE.Scene();
cena.background=new THREE.Color('#b1d5e2');
cena.fog=new THREE.FogExp2('#b1d5e2',.00016);
const camera=new THREE.PerspectiveCamera(55,1,1,18000);
const status=document.getElementById('status');
if(erroBlueprint)document.getElementById('erro').textContent='Prévia abriu o modelo original. '+erroBlueprint;
function renderizador(){
  try{return new THREE.WebGLRenderer({antialias:true});}
  catch{status.textContent='WebGL indisponível neste navegador.';return null;}
}
const renderer=renderizador();
if(renderer) iniciar();
function iniciar(){
  renderer.setPixelRatio(Math.min(2,devicePixelRatio));
  document.body.append(renderer.domElement);
  const ambiente=new THREE.HemisphereLight('#f0ffe4','#546360',2);cena.add(ambiente);
  const sol=new THREE.DirectionalLight('#fff7df',.75);sol.position.set(-350,500,-250);cena.add(sol);
  function malha(geometry,cor){
    const mesh=new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({color:cor}));
    cena.add(mesh);return mesh;
  }
  const geometria=new THREE.PlaneGeometry(8440,8480,422,424);
  geometria.rotateX(-Math.PI/2);
  geometria.translate(100,0,-300);
  const vertices=geometria.attributes.position;
  const coresSolo=new Float32Array(vertices.count*3);
  const cor=new THREE.Color(),verde=new THREE.Color('#648b43');
  const areia=new THREE.Color('#e2c994'),rocha=new THREE.Color('#7b8170'),grama=new THREE.Color('#4d783c'),costao=new THREE.Color('#77756c');
  for(let i=0;i<vertices.count;i++){
    const wx=vertices.getX(i),wz=vertices.getZ(i),h=alturaEm(wx,wz);
    const x=wx/escala+500,z=wz/escala+525;
    vertices.setY(i,h);
    cor.copy(verde);
    for(const {cor:tom,cx,cz,rx,rz} of regioes){
      const mistura=1-suave(.7,1.16,Math.hypot((x-cx)/rx,(z-cz)/rz));
      cor.lerp(tom,mistura);
    }
    const vegetacao=.5+.5*Math.sin(x*.11+Math.sin(z*.09))*Math.cos(z*.071);
    cor.lerp(grama,vegetacao*.42);
    if(h>=0)cor.lerp(areia,alcancePraia(x,z)*(1-suave(1,9,h)));
    for(const [cx,cz,r] of costoes)cor.lerp(costao,1-suave(3,r,Math.hypot(x-cx,z-cz)));
    cor.lerp(rocha,suave(190,420,h)).toArray(coresSolo,i*3);
  }
  geometria.setAttribute('color',new THREE.BufferAttribute(coresSolo,3));
  geometria.computeVertexNormals();
  malha(geometria,'#ffffff').material.vertexColors=true;
  const agua=malha(new THREE.PlaneGeometry(18000,18000),'#336a84');agua.rotation.x=-Math.PI/2;agua.position.y=-.5;
  const clima=criarClimaIlha(cena,ambiente,sol,agua,{
    seletor:document.getElementById('clima'),rotulo:document.getElementById('climaAtual')
  });
  const cores={br:'#343a46',rua:'#565f65',terra:'#ad7961'};
  const larguras={br:12,rua:8,terra:6};
  const ruas={vertices:[],indices:[]};
  function faixa(pontos,largura,altura,cor,lote={vertices:[],indices:[]}){
    const {vertices,indices}=lote;
    const inicio=vertices.length/3;
    const detalhe=[pontos[0]];
    for(let i=1;i<pontos.length;i++){
      const a=pontos[i-1],b=pontos[i],partes=Math.ceil(a.distanceTo(b)/8);
      for(let j=1;j<=partes;j++)detalhe.push(a.clone().lerp(b,j/partes));
    }
    detalhe.forEach((p,i)=>{
      const direcao=detalhe[Math.min(i+1,detalhe.length-1)].clone().sub(detalhe[Math.max(0,i-1)]).normalize();
      const dx=-direcao.z*largura/2,dz=direcao.x*largura/2;
      vertices.push(p.x+dx,alturaEm(p.x+dx,p.z+dz)+altura,p.z+dz,p.x-dx,alturaEm(p.x-dx,p.z-dz)+altura,p.z-dz);
      if(i){const a=inicio+(i-1)*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);}
    });
    if(cor)materializarFaixas(lote,cor);
  }
  function materializarFaixas({vertices,indices},cor){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geo.setIndex(indices);geo.computeVertexNormals();
    malha(geo,cor).material.side=THREE.DoubleSide;
  }
  const corredores=rotas.flatMap(rota=>{
    const pontos=rota.pontos.filter(([x,z],i)=>!i||x!==rota.pontos[i-1][0]||z!==rota.pontos[i-1][1])
      .map(([x,z])=>mundo(x,z));
    if(pontos.length<2)return [];
    const altura=rota.tipo==='br'?.55:.45;
    faixa(pontos,larguras[rota.tipo],altura,cores[rota.tipo]);
    if(rota.tipo==='br')faixa(pontos,.35,altura+.015,'#ffcc69');
    return [{tipo:rota.tipo,pontos}];
  });
  function placa(nome,x,z,altura=65){
    const cv=document.createElement('canvas');cv.width=512;cv.height=80;
    const g=cv.getContext('2d');g.fillStyle='#112a37';g.fillRect(0,0,512,80);
    g.font='bold 42px system-ui';g.textAlign='center';g.textBaseline='middle';g.fillStyle='#fffbe9';g.fillText(nome,256,40);
    const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv)}));
    sprite.position.copy(mundo(x,z));sprite.position.y=alturaEm(sprite.position.x,sprite.position.z)+altura;sprite.scale.set(230,36,1);cena.add(sprite);
  }
  const cidades=blueprint.zonas;
  const bairrosSP=cidades.filter(z=>z.grupo==='sp');
  const bairrosRio=cidades.filter(z=>z.grupo==='rio');
  function distanciaAoTrecho(x,z,a,b){
    const dx=b.x-a.x,dz=b.z-a.z;
    const t=THREE.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz),0,1);
    return Math.hypot(x-a.x-dx*t,z-a.z-dz*t);
  }
  const regionais=corredores.slice();
  const lotes=[];
  const celulas=new Map(),tamanhoCelula=72;
  const chave=(x,z)=>x+':'+z;
  function indexarVia(a,b,meiaFaixa){
    for(let x=Math.floor(Math.min(a.x,b.x)/tamanhoCelula);x<=Math.floor(Math.max(a.x,b.x)/tamanhoCelula);x++)
      for(let z=Math.floor(Math.min(a.z,b.z)/tamanhoCelula);z<=Math.floor(Math.max(a.z,b.z)/tamanhoCelula);z++){
        const k=chave(x,z);
        if(!celulas.has(k))celulas.set(k,[]);
        celulas.get(k).push([a,b,meiaFaixa]);
      }
  }
  function pertoDaVia({x,z,raio,w,d,angulo,telhado}){
    const distancia=raio*1.1+7;
    const cos=Math.cos(angulo),sen=Math.sin(angulo);
    const beiral=telhado?1.10:1;
    for(let i=Math.floor((x-distancia)/tamanhoCelula);i<=Math.floor((x+distancia)/tamanhoCelula);i++)
      for(let j=Math.floor((z-distancia)/tamanhoCelula);j<=Math.floor((z+distancia)/tamanhoCelula);j++)
        if(celulas.get(chave(i,j))?.some(([a,b,meiaFaixa])=>{
          const dx=b.x-a.x,dz=b.z-a.z,comprimento=Math.hypot(dx,dz);
          const nx=-dz/comprimento,nz=dx/comprimento;
          const projecao=(Math.abs(nx*cos+nz*sen)*w+Math.abs(-nx*sen+nz*cos)*d)*beiral/2;
          return distanciaAoTrecho(x,z,a,b)<meiaFaixa+1+projecao;
        }))return true;
    return false;
  }
  for(const {pontos,tipo} of regionais)for(let i=1;i<pontos.length;i++)indexarVia(pontos[i-1],pontos[i],larguras[tipo]/2);
  const formas=[[-1,-1],[1,-1],[-1,1],[1,1]];
  cidades.forEach((bairro,cidade)=>{
    const {nome,x,z,colunas,linhas,passo,altura,limite=Infinity,angulo=0,perfil='misto'}=bairro;
    const centro=mundo(x,z);
    const emSolo=(wx,wz)=>{const h=alturaEm(wx,wz);return h>.3&&h<limite;};
    const vizinhos=bairrosSP.includes(bairro)?bairrosSP:bairrosRio.includes(bairro)?bairrosRio:[];
    const pertence=(wx,wz)=>vizinhos.every(outro=>outro===bairro||
      (wx-centro.x)**2+(wz-centro.z)**2<=(wx-(outro.x-500)*escala)**2+(wz-(outro.z-525)*escala)**2);
    const cos=Math.cos(angulo),sen=Math.sin(angulo);
    function esquina(i,j){
      const dx=(i-colunas/2)*passo,dz=(j-linhas/2)*passo;
      return new THREE.Vector3(centro.x+dx*cos-dz*sen,0,centro.z+dx*sen+dz*cos);
    }
    function rua(a,b){
      if(!emSolo(a.x,a.z)||!emSolo(b.x,b.z))return;
      if(!emSolo((a.x+b.x)/2,(a.z+b.z)/2)||!pertence((a.x+b.x)/2,(a.z+b.z)/2))return;
      faixa([a,b],9,.34,null,ruas);
      corredores.push({tipo:'rua',pontos:[a,b]});
      indexarVia(a,b,4.5);
    }
    for(let i=0;i<=colunas;i++)for(let j=0;j<=linhas;j++){
      const a=esquina(i,j);
      if(i<colunas)rua(a,esquina(i+1,j));
      if(j<linhas)rua(a,esquina(i,j+1));
      if(i===colunas||j===linhas)continue;
      for(const [ladoX,ladoZ] of perfil==='industria'?[[0,0]]:formas){
        const {x:wx,z:wz}=esquina(i+.5+ladoX*.23,j+.5+ladoZ*.23);
        if(!pertence(wx,wz))continue;
        const variacao=.5+.5*Math.sin(i*15.8+j*27.1+ladoX*10.9+ladoZ*3.7);
        const centroUrbano=Math.max(0,1-Math.hypot((i+.5)/colunas-.5,(j+.5)/linhas-.5)*1.4);
        const h=perfil==='casas'?3.5+Math.floor(variacao*3)*2.75:
          perfil==='industria'?5+variacao*altura*.58:
          (perfil==='comercio'&&variacao<.38?4+variacao*10:4+variacao*centroUrbano*altura);
        const w=passo*(perfil==='industria'?.51:.17+variacao*.10);
        const d=w*(perfil==='industria'?1.12:.86);
        const raio=Math.hypot(w,d)/2;
        if(![[-1,-1],[1,-1],[-1,1],[1,1]].every(([dx,dz])=>emSolo(wx+dx*raio,wz+dz*raio)))continue;
        lotes.push({x:wx,z:wz,h,w,d,raio,angulo,telhado:perfil==='casas',cor:['#d7c0a1','#c9cdc2','#a2b3bb','#d6d0c5'][(i+j+cidade+Number(ladoX>0))%4]});
      }
    }
    if(nome)placa(nome,x,z,Math.max(65,altura+20));
  });
  materializarFaixas(ruas,cores.rua);
  const construcoes=lotes.filter(lote=>!pertoDaVia(lote));
  const casas=construcoes.filter(lote=>lote.telhado);
  const edificios=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshLambertMaterial(),construcoes.length);
  const telhados=new THREE.InstancedMesh(new THREE.ConeGeometry(.707,1,4,1).rotateY(Math.PI/4),new THREE.MeshLambertMaterial({color:'#896451'}),casas.length);
  const posicao=new THREE.Object3D();
  construcoes.forEach(({x,z,h,w,d,angulo,cor},i)=>{
    posicao.position.set(x,alturaEm(x,z)+h/2-2,z);posicao.scale.set(w,h+4,d);posicao.rotation.y=-angulo;posicao.updateMatrix();
    edificios.setMatrixAt(i,posicao.matrix);edificios.setColorAt(i,new THREE.Color(cor));
  });
  casas.forEach(({x,z,h,w,d,angulo},i)=>{
    posicao.position.set(x,alturaEm(x,z)+h+1.25,z);posicao.scale.set(w*1.10,2.5,d*1.10);posicao.rotation.y=-angulo;posicao.updateMatrix();
    telhados.setMatrixAt(i,posicao.matrix);
  });
  edificios.frustumCulled=false;
  telhados.frustumCulled=false;cena.add(edificios,telhados);
  [['Pantanal',247,297],['Serra Grande',201,692],['Cerrado',370,560],['Caatinga',256,540],['Campos e Fazendas',537,444]].forEach(args=>placa(...args));
  function bloco(l,h,d,x,y,z,cor,pai){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(l,h,d),new THREE.MeshLambertMaterial({color:cor}));mesh.position.set(x,y,z);pai.add(mesh);return mesh;
  }
  const aeroporto=mundo(instalacoes.aeroporto.x,instalacoes.aeroporto.z);
  const nivelPista=instalacoes.aeroporto.altura;
  bloco(38,.5,760,aeroporto.x,nivelPista+.26,aeroporto.z,'#252e32',cena);
  bloco(99,.5,100,aeroporto.x+70,nivelPista+.26,aeroporto.z+76,'#6a7273',cena);
  bloco(65,10,27,aeroporto.x+78,nivelPista+5,aeroporto.z+123,'#c8ccc8',cena);
  bloco(9,22,9,aeroporto.x+94,nivelPista+11,aeroporto.z+92,'#d2d1bd',cena);
  for(let z=-325;z<=325;z+=50)bloco(.9,.03,21,aeroporto.x,nivelPista+.53,aeroporto.z+z,'#fff4d5',cena);
  for(const z of [-364,364])bloco(30,.03,4,aeroporto.x,nivelPista+.53,aeroporto.z+z,'#fff4d5',cena);
  placa('Aeroporto · Curitiba',658,564);

  const base=mundo(instalacoes.base.x,instalacoes.base.z);
  const nivelBase=instalacoes.base.altura;
  bloco(172,.5,155,base.x,nivelBase+.26,base.z,'#777765',cena);
  for(const x of [-47,0,47])bloco(34,9,43,base.x+x,nivelBase+4.5,base.z+30,'#66715a',cena);
  bloco(50,7,22,base.x-29,nivelBase+3.5,base.z-42,'#a29b80',cena);
  for(const x of [-84,84])bloco(1.2,2.4,153,base.x+x,nivelBase+1.2,base.z,'#404b42',cena);
  for(const z of [-76,76])for(const x of [-50,50])bloco(68,2.4,1.2,base.x+x,nivelBase+1.2,base.z+z,'#404b42',cena);
  placa('Base militar',273,787);
  function apoioRio(lon,lat){
    const [cx,cz]=projetarRio(lon,lat);
    const p=mundo(cx,cz);
    p.y=alturaEm(p.x,p.z);
    return p;
  }
  const cristo=apoioRio(-43.211,-22.952);
  bloco(15,6,15,cristo.x,cristo.y+3,cristo.z,'#8b8b82',cena);
  const manto=malha(new THREE.CylinderGeometry(2.8,5,21,10),'#e9e7d9');
  manto.position.set(cristo.x,cristo.y+16.5,cristo.z);
  bloco(27,3,3.8,cristo.x,cristo.y+24.5,cristo.z,'#e9e7d9',cena);
  const cabeca=malha(new THREE.SphereGeometry(2.1,10,8),'#e9e7d9');
  cabeca.position.set(cristo.x,cristo.y+29.1,cristo.z);
  const pao=apoioRio(-43.157,-22.949),urca=apoioRio(-43.165,-22.951);
  for(const p of [pao,urca])bloco(10,4,8,p.x,p.y+2,p.z,'#b9c2b8',cena);
  const cabo=new THREE.BufferGeometry().setFromPoints([pao,urca].map(p=>p.clone().add(new THREE.Vector3(0,6,0))));
  cena.add(new THREE.Line(cabo,new THREE.LineBasicMaterial({color:'#374046'})));
  for(const [nome,lon,lat] of marcosRio)placa(nome,...projetarRio(lon,lat));
  placa('Arquipélago do Pantanal',142,115);
  placa('Ilhas do Norte',322,111);
  placa('Praia da Baixada',904,465);
  placa('Costão paulista',860,489);
  placa('Praia do Paraná',745,619);
  placa('Costão paranaense',756,577);
  for(const [x,z] of [[893,459],[735,617]]){
    const passeio=[[x-5,z-7],[x-1,z-3],[x,z+1],[x-1,z+5]].map(([a,b])=>mundo(a,b));
    faixa(passeio,4,.64,'#d6c29d');
    for(const p of passeio)bloco(.3,3.5,.3,p.x,alturaEm(p.x,p.z)+1.75,p.z,'#4e5d5c',cena);
  }
  const carro=new THREE.Group();cena.add(carro);
  bloco(2.2,1,4.4,0,.85,0,'#d34f3c',carro);
  bloco(1.7,.58,2.05,0,1.54,.14,'#294653',carro);
  for(const x of [-1.02,1.02])for(const z of [-1.3,1.3])bloco(.45,.62,.66,x,.39,z,'#172128',carro);
  const keys=new Set();
  const comando=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','KeyR']);
  let modo='mapa',vel=0,giro=0;
  const inicio=mundo(493,784);
  function reiniciar(){carro.position.copy(inicio);giro=Math.atan2(30,-33);vel=0;}
  reiniciar();
  const tela=renderer.domElement;
  const navegacao=document.getElementById('navegacao');
  const destino=document.getElementById('destino');
  const foco=new THREE.Vector3(0,0,100);
  const focos={sp:[718,395],santos:[884,444],curitiba:[565,592],parana:[732,615],rio:[896,225],
    guanabara:[936,177],copacabana:[924,253],ipanema:[894,266],mandirituba:[493,784],ilhas:[242,117]};
  let distancia=1,arraste=null;
  function mostrarMapa(ativo){
    modo=ativo?'mapa':'carro';
    tela.toggleAttribute('data-mapa',ativo);
    navegacao.hidden=!ativo;
  }
  function ajustarZoom(fator){distancia=clamp(distancia*fator,.018,1.18);}
  document.getElementById('mais').onclick=()=>ajustarZoom(.69);
  document.getElementById('menos').onclick=()=>ajustarZoom(1/.69);
  destino.onchange=()=>{
    if(!focos[destino.value])return;
    foco.copy(mundo(...focos[destino.value]));
    distancia=.11;
    destino.value='';
    mostrarMapa(true);
  };
  document.getElementById('dirigir').onclick=()=>{reiniciar();mostrarMapa(false);};
  document.getElementById('mapa').onclick=()=>{foco.set(0,0,100);distancia=1;mostrarMapa(true);};
  tela.addEventListener('wheel',event=>{
    if(modo!=='mapa')return;
    event.preventDefault();
    ajustarZoom(Math.exp(clamp(event.deltaY*(event.deltaMode===1?16:1),-300,300)*.002));
  },{passive:false});
  tela.addEventListener('pointerdown',event=>{
    if(modo!=='mapa'||event.button!==0||arraste)return;
    tela.setPointerCapture(event.pointerId);
    tela.toggleAttribute('data-arraste',true);
    arraste={id:event.pointerId,x:event.clientX,y:event.clientY};
  });
  tela.addEventListener('pointermove',event=>{
    if(arraste?.id!==event.pointerId)return;
    const metroPorPixel=2*vista.length()*distancia*Math.tan(camera.fov*Math.PI/360)/innerHeight;
    foco.x=clamp(foco.x-(event.clientX-arraste.x)*metroPorPixel,-4600,4600);
    foco.z=clamp(foco.z-(event.clientY-arraste.y)*metroPorPixel,-4700,4300);
    arraste.x=event.clientX;arraste.y=event.clientY;
  });
  tela.addEventListener('lostpointercapture',event=>{
    if(arraste?.id!==event.pointerId)return;
    arraste=null;tela.toggleAttribute('data-arraste',false);
  });
  mostrarMapa(true);
  window.addEventListener('keydown',e=>{if(comando.has(e.code)){e.preventDefault();keys.add(e.code);}});
  window.addEventListener('keyup',e=>keys.delete(e.code));
  window.addEventListener('blur',()=>keys.clear());
  const pressionado=(a,b)=>Number(keys.has(a)||keys.has(b));
  function pista(){
    let tipo='',menor=Infinity;
    for(const corredor of corredores)for(let i=1;i<corredor.pontos.length;i++){
      const distancia=distanciaAoTrecho(carro.position.x,carro.position.z,corredor.pontos[i-1],corredor.pontos[i]);
      if(distancia<menor && distancia<=larguras[corredor.tipo]/2){menor=distancia;tipo=corredor.tipo;}
    }
    return tipo;
  }
  const lateral=new THREE.Vector3();
  const vista=new THREE.Vector3(0,9200,2050);
  const nomes={br:'Rodovia asfaltada',rua:'Rua asfaltada',terra:'Estrada de chão','':'Fora da pista'};
  let ultima=performance.now();
  function quadro(agora){
    requestAnimationFrame(quadro);
    const dt=Math.min(.04,(agora-ultima)/1000);ultima=agora;
    if(modo==='mapa'){
      foco.y=Math.max(0,alturaEm(foco.x,foco.z))*suave(.7,.2,distancia);
      camera.position.copy(vista).multiplyScalar(distancia*Math.min(1.6,Math.max(1,1.15/camera.aspect))).add(foco);
      camera.lookAt(foco);
      status.textContent='Role para aproximar · arraste para mover';
    }else{
      if(keys.has('KeyR'))reiniciar();
      const tipo=pista(), max=tipo==='terra'?19:tipo?34:10;
      const gas=pressionado('KeyW','ArrowUp')-pressionado('KeyS','ArrowDown');
      const lado=pressionado('KeyD','ArrowRight')-pressionado('KeyA','ArrowLeft');
      vel=THREE.MathUtils.clamp(vel+(gas*13-vel*(gas?.27:1.5))*dt,-5,max);
      giro-=lado*Math.min(1,Math.abs(vel)/4)*Math.sign(vel)*1.4*dt;
      lateral.set(Math.sin(giro),0,Math.cos(giro));
      carro.position.addScaledVector(lateral,vel*dt);
      if(!emTerra(carro.position.x/escala+500,carro.position.z/escala+525)&&!pista())reiniciar();
      const {x,z}=carro.position;
      const base=alturaEm(x,z);
      const declive=(alturaEm(x+lateral.x*6,z+lateral.z*6)-alturaEm(x-lateral.x*6,z-lateral.z*6))/12;
      carro.position.y=base+(tipo?.52:.12);
      carro.rotation.set(-Math.atan(declive),giro,0,'YXZ');
      camera.position.copy(carro.position).addScaledVector(lateral,-14);
      camera.position.y=Math.max(base,alturaEm(camera.position.x,camera.position.z))+8;
      camera.lookAt(x+lateral.x*8,base+1.5+declive*8,z+lateral.z*8);
      const inclinacao=(declive*100).toLocaleString('pt-BR',{maximumFractionDigits:1,signDisplay:'always'});
      status.textContent=Math.round(Math.abs(vel)*3.6)+' km/h · '+nomes[tipo]+' · Inclinação '+inclinacao+'% · WASD ou setas · R reinicia';
    }
    clima.atualizar(dt,camera,modo==='mapa');
    renderer.render(cena,camera);
  }
  function ajustar(){camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);}
  window.addEventListener('resize',ajustar);ajustar();requestAnimationFrame(quadro);
}
