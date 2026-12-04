'use strict';
const $=id=>document.getElementById(id);
const mapa=$('mapa'),desenho=$('desenho');
const storage='vale-do-sul-blueprint-v1';
const cores={br:'#ffca69',rua:'#def2ff',terra:'#f69977',zonas:'#c0a8ff',montanhas:'#9dde8c',aguas:'#53dcf3'};
const lista={
  vias:{nome:'Via',max:120,ajuda:'Clique para acrescentar um ponto. Arraste um ponto para mover. Botão direito apaga o ponto. Shift + arrastar move a vista.'},
  zonas:{nome:'Zona de construção',max:36,ajuda:'Clique na planta para posicionar a zona ou arraste o centro. O tamanho depende do total de quadras e da largura de cada quadra.'},
  montanhas:{nome:'Relevo',max:64,ajuda:'Posicione o relevo e ajuste seus raios. Use altura positiva para montanha e negativa para vale.'},
  aguas:{nome:'Área de água',max:36,ajuda:'Clique na planta para posicionar ou arraste o centro. Defina os raios e a profundidade da área.'}
};
const campos={
  vias:[['tipo','Tipo de via',[['br','Rodovia asfaltada'],['rua','Rua asfaltada'],['terra','Estrada de chão']]]],
  zonas:[['perfil','Ocupação',[['casas','Casas'],['torres','Prédios'],['comercio','Comércio'],['industria','Indústria'],['misto','Misto']]],
    ['colunas','Quadras na largura',1,20,1],['linhas','Quadras na altura',1,20,1],['passo','Tamanho da quadra (m)',20,120,1],
    ['altura','Altura adicional (m)',0,200,1],['angulo','Rotação (graus)',-180,180,1]],
  montanhas:[['rx','Raio leste–oeste (m)',16,1280,8],['rz','Raio norte–sul (m)',16,1280,8],['altura','Elevação / corte (m)',-180,800,1]],
  aguas:[['rx','Raio leste–oeste (m)',16,1280,8],['rz','Raio norte–sul (m)',16,1280,8],['profundidade','Profundidade (m)',1,30,1]]
};
let projeto=validarBlueprint(blueprintBase),camada='vias',sel=0,drag=null,adicionando=false;
const caixaInicial=[15,22,1000,929];
let caixa=caixaInicial.slice();
const historico=[];
function status(msg,erro=false){$('status').textContent=msg;$('status').toggleAttribute('data-error',erro);}
try{
  const salvo=localStorage.getItem(storage);
  if(salvo)projeto=validarBlueprint(salvo);
}catch{status('O rascunho local não pôde ser lido. O blueprint base está aberto.',true);}
function memorizar(){
  historico.push({projeto:structuredClone(projeto),camada,sel});
  if(historico.length>32)historico.shift();
}
function guardar(){
  try{localStorage.setItem(storage,JSON.stringify(projeto));status('Rascunho salvo neste navegador.');}
  catch{status('Salvamento local indisponível. Exporte o blueprint para guardar suas alterações.',true);}
}
const item=()=>projeto[camada][sel];
function svg(tag,attrs,pai=desenho){
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
  pai.append(n);return n;
}
function desenhar(){
  desenho.replaceChildren();
  for(const nome of ['aguas','montanhas','zonas','vias'])projeto[nome].forEach((obj,i)=>{
    const atual=nome===camada, ativo=atual&&i===sel;
    const g=svg('g',{opacity:ativo?1:atual?.75:.33,'pointer-events':atual?'auto':'none'});
    const cor=nome==='montanhas'&&obj.altura<0?'#dac081':cores[obj.tipo]||cores[nome];
    const comum={stroke:cor,'stroke-width':ativo?3:1.6,'vector-effect':'non-scaling-stroke','data-index':i};
    if(nome==='vias'){
      if(obj.pontos.length>1)svg('polyline',{...comum,fill:'none',points:obj.pontos.map(p=>p.join(',')).join(' '),'stroke-dasharray':obj.tipo==='terra'?'5 3':''},g);
      obj.pontos.forEach(([cx,cy],p)=>{
        if(ativo||obj.pontos.length===1)svg('circle',{cx,cy,r:3.2*caixa[2]/1000+1,fill:cor,'data-index':i,'data-ponto':p},g);
      });
    }else if(nome==='zonas'){
      const rx=obj.colunas*obj.passo/projeto.escala/2, rz=obj.linhas*obj.passo/projeto.escala/2;
      svg('rect',{...comum,x:obj.x-rx,y:obj.z-rz,width:rx*2,height:rz*2,fill:cor,'fill-opacity':.23,transform:'rotate('+obj.angulo*180/Math.PI+' '+obj.x+' '+obj.z+')'},g);
    }else{
      svg('ellipse',{...comum,cx:obj.x,cy:obj.z,rx:obj.rx,ry:obj.rz,fill:cor,'fill-opacity':.22},g);
    }
    if(ativo&&nome!=='vias')svg('circle',{cx:obj.x,cy:obj.z,r:4*caixa[2]/1000+1,fill:cor,'data-index':i,'data-ponto':0},g);
  });
}
const emMetros=chave=>chave==='rx'||chave==='rz';
function atualizar(){
  const obj=item();
  for(const b of $('camadas').querySelectorAll('button'))b.setAttribute('aria-pressed',b.dataset.camada===camada);
  $('elementos').replaceChildren(...projeto[camada].map((v,i)=>new Option(v.nome,i)));
  $('elementos').value=sel;
  $('elementos').disabled=!obj;
  $('remover').disabled=!obj;$('desfazer').disabled=!historico.length;
  $('novo').disabled=projeto[camada].length>=lista[camada].max;
  $('ajuda').textContent=adicionando?'Clique na planta para posicionar o novo elemento.':lista[camada].ajuda;
  $('props').replaceChildren();
  if(obj)for(const [chave,rotulo,a,b,step] of [['nome','Nome'],...campos[camada]]){
    const label=document.createElement('label');label.textContent=rotulo;
    if(chave==='nome'||Array.isArray(a))label.className='full';
    const campo=document.createElement(Array.isArray(a)?'select':'input');
    if(Array.isArray(a))campo.append(...a.map(([v,n])=>new Option(n,v)));
    else if(chave==='nome')campo.maxLength=90;
    else {campo.type='number';campo.min=a;campo.max=b;campo.step=step;}
    campo.value=chave==='angulo'?Math.round(obj[chave]*180/Math.PI):emMetros(chave)?obj[chave]*projeto.escala:obj[chave];
    campo.onchange=()=>{
      const valor=chave==='nome'?campo.value.trim():campo.type==='number'?campo.valueAsNumber:campo.value;
      if((campo.type==='number'&&!campo.checkValidity())||valor===''||!Number.isFinite(valor)&&typeof valor==='number'){atualizar();return;}
      memorizar();
      obj[chave]=chave==='angulo'?valor*Math.PI/180:emMetros(chave)?valor/projeto.escala:valor;
      atualizar();guardar();
    };
    label.append(campo);$('props').append(label);
  }
  desenhar();
}
function coordenadas(e){
  const mat=mapa.getScreenCTM();
  return new DOMPoint(e.clientX,e.clientY).matrixTransform(mat.inverse());
}
function limitar(x,z){
  const {x0,x1,z0,z1}=limitesProjeto;
  return [Math.round(Math.max(x0,Math.min(x1,x))),Math.round(Math.max(z0,Math.min(z1,z)))];
}
function enquadrar(){mapa.setAttribute('viewBox',caixa.join(' '));desenhar();}
function encaixarVia(x,z,ignorar){
  let ponto=[x,z],menor=(8/Math.abs(mapa.getScreenCTM().a))**2;
  for(const via of projeto.vias){
    if(via===item())continue;
    for(const p of via.pontos){
      const d=(p[0]-x)**2+(p[1]-z)**2;
      if(d<menor){menor=d;ponto=p.slice();}
    }
  }
  return ignorar?[x,z]:ponto;
}
$('enquadrar').onclick=()=>{caixa=caixaInicial.slice();enquadrar();};
mapa.addEventListener('wheel',e=>{
  e.preventDefault();const p=coordenadas(e),w=Math.max(140,Math.min(1000,caixa[2]*Math.exp(e.deltaY*.0015)));
  const f=w/caixa[2];caixa=[p.x+(caixa[0]-p.x)*f,p.y+(caixa[1]-p.y)*f,w,caixa[3]*f];enquadrar();
},{passive:false});
function criar(x,z){
  memorizar();
  const nome=lista[camada].nome+' '+(projeto[camada].length+1);
  const valores={vias:{tipo:'rua',pontos:[]},zonas:{x,z,perfil:'casas',colunas:4,linhas:4,passo:45,altura:12,angulo:0},
    montanhas:{x,z,rx:20,rz:16,altura:80},aguas:{x,z,rx:11,rz:8,profundidade:3}};
  projeto[camada].push({nome,...valores[camada]});sel=projeto[camada].length-1;adicionando=false;
  atualizar();guardar();
}
$('novo').onclick=()=>{
  if(camada==='vias')criar();
  else {adicionando=true;status('Escolha a posição na planta.');atualizar();}
};
$('camadas').onclick=e=>{
  if(!e.target.dataset.camada)return;
  camada=e.target.dataset.camada;sel=0;adicionando=false;atualizar();
};
$('elementos').onchange=()=>{sel=Number($('elementos').value);adicionando=false;atualizar();};
$('remover').onclick=()=>{
  if(!item())return;
  memorizar();projeto[camada].splice(sel,1);sel=Math.max(0,sel-1);atualizar();guardar();
};
$('desfazer').onclick=()=>{
  if(!historico.length)return;
  ({projeto,camada,sel}=historico.pop());adicionando=false;atualizar();guardar();
};
mapa.onpointerdown=e=>{
  if(e.button!==0||drag)return;
  const p=coordenadas(e);
  if(e.shiftKey){
    drag={id:e.pointerId,pan:true,x:e.clientX,y:e.clientY,escala:mapa.getScreenCTM().a};mapa.setPointerCapture(e.pointerId);return;
  }
  const [x,z]=limitar(p.x,p.y);
  if(adicionando){criar(x,z);return;}
  if(e.target.dataset.index!==undefined){
    sel=Number(e.target.dataset.index);
    const ponto=e.target.dataset.ponto;
    if(ponto!==undefined){memorizar();drag={id:e.pointerId,ponto:Number(ponto)};mapa.setPointerCapture(e.pointerId);}
    atualizar();return;
  }
  if(!item())return;
  if(camada==='vias'){
    if(item().pontos.length===250)return;
    memorizar();item().pontos.push(encaixarVia(x,z,e.altKey));
  }else{memorizar();Object.assign(item(),{x,z});}
  atualizar();guardar();
};
mapa.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  if(drag.pan){
    caixa[0]-=(e.clientX-drag.x)/drag.escala;caixa[1]-=(e.clientY-drag.y)/drag.escala;
    drag.x=e.clientX;drag.y=e.clientY;enquadrar();return;
  }
  const p=coordenadas(e),[x,z]=limitar(p.x,p.y);
  if(camada==='vias')item().pontos[drag.ponto]=encaixarVia(x,z,e.altKey);
  else Object.assign(item(),{x,z});
  desenhar();
};
mapa.onlostpointercapture=e=>{
  if(drag?.id!==e.pointerId)return;
  const pan=drag.pan;drag=null;if(!pan){atualizar();guardar();}
};
mapa.oncontextmenu=e=>{
  if(camada!=='vias'||e.target.dataset.ponto===undefined)return;
  e.preventDefault();memorizar();projeto.vias[Number(e.target.dataset.index)].pontos.splice(Number(e.target.dataset.ponto),1);atualizar();guardar();
};
$('preview').onclick=()=>{
  const url=new URL('index.html',location.href);
  url.hash='blueprint='+encodeURIComponent(JSON.stringify(projeto));
  window.open(url,'_blank','noopener');
};
$('exportar').onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(projeto,null,2)+'\n'],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='vale-do-sul.blueprint.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
$('importar').onclick=()=>$('arquivo').click();
$('arquivo').onchange=async()=>{
  const file=$('arquivo').files[0];
  try{
    if(!file)return;
    if(file.size>2*1024*1024)throw Error('Blueprint com mais de 2 MB.');
    const proximo=validarBlueprint(await file.text());
    memorizar();projeto=proximo;sel=0;adicionando=false;atualizar();guardar();
  }catch(error){status(error.message,true);}
  finally{$('arquivo').value='';}
};
atualizar();
