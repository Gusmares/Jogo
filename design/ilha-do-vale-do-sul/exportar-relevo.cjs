'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const THREE = require('../../projects/neon-coast/vendor/three.min.js');
const pasta = __dirname;
const abrir = nome => fs.readFileSync(path.join(pasta, nome), 'utf8');
const input = process.argv[2] || path.join(pasta, 'vale-do-sul.blueprint.json');
const saida = process.argv[3] || pasta;
const projeto = JSON.parse(fs.readFileSync(input, 'utf8'));
const ctx = vm.createContext({ THREE, structuredClone, location: { hash: '' }, blueprintBase: projeto });
const terreno = abrir('prototipo.js').split('const cena=')[0];
vm.runInContext(['blueprint.js', 'elevacao-mandirituba.js', 'elevacao-rio.js'].map(abrir).join('\n') + '\n' + terreno, ctx);
const { alturaEm } = ctx;
const size = 1024, min = -64, max = 960, oceano = -.5;
const alturas = new Float32Array(size * size);
let menor = Infinity, maior = -Infinity;
for(let z=0;z<size;z++)for(let x=0;x<size;x++){
  const h=alturaEm((x-500)*projeto.escala,(z-525)*projeto.escala);
  alturas[z*size+x]=h;
  menor=Math.min(menor,h);
  maior=Math.max(maior,h);
}
if(menor<min||maior>max)throw Error('A altura do terreno ultrapassou a faixa do PNG de 16 bits.');
const codificar = h => Math.round((h-min)/(max-min)*65535);
const crcTable=Array.from({length:256},(_,i)=>{
  let c=i;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c;
});
function chunk(tipo,dados){
  const nome=Buffer.from(tipo),corpo=Buffer.concat([nome,dados]);
  let crc=0xffffffff;
  for(const byte of corpo)crc=crcTable[(crc^byte)&255]^(crc>>>8);
  const head=Buffer.alloc(4),tail=Buffer.alloc(4);
  head.writeUInt32BE(dados.length);tail.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([head,corpo,tail]);
}
function png(nome,depth,channels,linhas){
  const header=Buffer.alloc(13);
  header.writeUInt32BE(size);header.writeUInt32BE(size,4);
  header[8]=depth;header[9]=channels===1?0:2;
  fs.writeFileSync(path.join(saida,nome),Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),
    chunk('IDAT',zlib.deflateSync(linhas)),chunk('IEND',Buffer.alloc(0))
  ]));
}
const passoAlt=size*2+1,cinza=Buffer.alloc(passoAlt*size);
const passoCor=size*3+1,mapa=Buffer.alloc(passoCor*size);
const zonas=projeto.zonas.map(z=>({...z,rx:z.colunas*z.passo/projeto.escala/2,rz:z.linhas*z.passo/projeto.escala/2}));
const amostra=(x,z)=>alturas[Math.max(0,Math.min(size-1,z))*size+Math.max(0,Math.min(size-1,x))];
function pixel(x,z,cor){
  if(x<0||x>=size||z<0||z>=size)return;
  const pos=z*passoCor+1+x*3;
  for(let i=0;i<3;i++)mapa[pos+i]=Math.round(Math.max(0,Math.min(255,cor[i])));
}
for(let z=0;z<size;z++)for(let x=0;x<size;x++){
  const h=amostra(x,z);
  cinza.writeUInt16BE(codificar(h),z*passoAlt+1+x*2);
  let cor;
  if(h<oceano){
    const fundo=Math.min(1,(-h+.5)/26);
    cor=[22-9*fundo,112-58*fundo,133-63*fundo];
  }else{
    const sombra=Math.max(.64,Math.min(1.24,1+(amostra(x-2,z-2)-amostra(x+2,z+2))*.018));
    const urbano=zonas.some(o=>Math.abs(x-o.x)<=o.rx&&Math.abs(z-o.z)<=o.rz);
    const pantano=((x-244)/95)**2+((z-295)/56)**2<1;
    cor=urbano?[176,171,145]:h<2&&!pantano?[186,167,111]:pantano?[91,128,72]:
      h>240?[151,146,125]:h>110?[103,128,78]:[123,147,83];
    cor=cor.map(c=>c*sombra);
  }
  pixel(x,z,cor);
}
const tintas={br:[255,205,103],rua:[223,227,218],terra:[226,151,111]};
for(const via of projeto.vias)for(let i=1;i<via.pontos.length;i++){
  const [x,z]=via.pontos[i-1],[a,b]=via.pontos[i];
  const n=Math.max(1,Math.ceil(Math.hypot(a-x,b-z)*2));
  for(let j=0;j<=n;j++){
    const t=j/n,px=Math.round(x+(a-x)*t),pz=Math.round(z+(b-z)*t);
    if(via.tipo==='br')pixel(px+1,pz,tintas.br);
    pixel(px,pz,tintas[via.tipo]);
  }
}
png('vale-do-sul-heightmap-16bit.png',16,1,cinza);
png('vale-do-sul-mapa-relevo.png',8,3,mapa);
const meta={
  versao:1,formato:'PNG grayscale 16-bit linear, sem máscara ou sombreamento',
  largura:size,altura:size,escalaHorizontalMetrosPorPixel:projeto.escala,
  eixoColunas:'oeste → leste (+X)',eixoLinhas:'norte → sul (+Z)',
  origemPixelDoMundo:[500,525],faixaVerticalMetros:[min,max],
  formula:'altura_m = -64 + pixel_uint16 * 1024 / 65535',
  nivelDoMarMetros:oceano,nivelDoMarUint16:codificar(oceano),
  extremosObservadosMetros:[Number(menor.toFixed(2)),Number(maior.toFixed(2))],
  observacao:'O PNG colorido é uma referência. Importe o PNG de 16 bits como elevação e o blueprint JSON para vias e zonas.'
};
fs.writeFileSync(path.join(saida,'vale-do-sul-heightmap.json'),JSON.stringify(meta,null,2)+'\n');
console.log(meta);
