'use strict';
const limitesProjeto={x0:15,x1:1015,z0:22,z1:951};
const camadasProjeto=['vias','zonas','montanhas','aguas'];
const tiposVia=['br','rua','terra'];
const perfisZona=['misto','casas','torres','comercio','industria'];
function validarBlueprint(entrada){
  const faixa=(valor,min,max)=>Number.isFinite(valor)&&valor>=min&&valor<=max;
  const ponto=(x,z)=>faixa(x,limitesProjeto.x0,limitesProjeto.x1)&&faixa(z,limitesProjeto.z0,limitesProjeto.z1);
  const nome=v=>typeof v==='string'&&v.trim().length>0&&v.length<=90;
  const integral=(v,a,b)=>Number.isInteger(v)&&faixa(v,a,b);
  const dados=typeof entrada==='string'?JSON.parse(entrada):entrada;
  if(dados?.versao!==1||dados.escala!==8||!camadasProjeto.every(c=>Array.isArray(dados[c])))throw Error('Formato de blueprint inválido.');
  const {vias,zonas,montanhas,aguas}=dados;
  if(vias.length>120||zonas.length>36||montanhas.length>64||aguas.length>36)throw Error('Limite de elementos por camada excedido.');
  if(!vias.every(v=>v&&nome(v.nome)&&tiposVia.includes(v.tipo)&&Array.isArray(v.pontos)&&v.pontos.length<=250&&
    v.pontos.every(p=>Array.isArray(p)&&p.length===2&&ponto(...p))))throw Error('Há uma via inválida.');
  if(!zonas.every(v=>v&&nome(v.nome)&&ponto(v.x,v.z)&&perfisZona.includes(v.perfil)&&
    integral(v.colunas,1,20)&&integral(v.linhas,1,20)&&faixa(v.passo,20,120)&&faixa(v.altura,0,200)&&
    faixa(v.angulo,-Math.PI,Math.PI)&&(v.limite===undefined||faixa(v.limite,0,800))&&
    (v.grupo===undefined||['sp','rio'].includes(v.grupo))))throw Error('Há uma zona de construção inválida.');
  const forma=v=>v&&nome(v.nome)&&ponto(v.x,v.z)&&faixa(v.rx,2,160)&&faixa(v.rz,2,160);
  if(!montanhas.every(v=>forma(v)&&faixa(v.altura,-180,800)))throw Error('Há um elemento de relevo inválido.');
  if(!aguas.every(v=>forma(v)&&faixa(v.profundidade,1,30)))throw Error('Há uma área de água inválida.');
  return structuredClone(dados);
}
function blueprintDoEndereco(){
  if(!location.hash.startsWith('#blueprint='))return validarBlueprint(blueprintBase);
  return validarBlueprint(decodeURIComponent(location.hash.slice(11)));
}
