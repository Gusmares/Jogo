
const fs = require('node:fs');
const path = require('node:path');
const THREE = require('../../projects/neon-coast/vendor/three.min.js');
const { PNG } = require('pngjs');

const materials = [];
const batches = new Map();
const clamp = n => Math.max(0, Math.min(255, Math.round(n)));
const mix = (a, b, t) => a + (b - a) * t;
function hash(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function noise(x, y, period) {
  const a = Math.floor(x), b = Math.floor(y), wrap = n => (n + period) % period;
  const u = x - a, v = y - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
  return mix(mix(hash(wrap(a), wrap(b)), hash(wrap(a + 1), wrap(b)), s),
    mix(hash(wrap(a), wrap(b + 1)), hash(wrap(a + 1), wrap(b + 1)), s), t);
}
function mapSurface(base, style, roughness) {
  const size = 256, values = new Float32Array(size * size), pixels = new PNG({width:size,height:size});
  const relief = new PNG({width:size,height:size}), rough = new PNG({width:size,height:size});
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const i=y*size+x, u=x/size, v=y/size, fine=hash(x,y)-.5;
    const weather=noise(u*8,v*8,8)-.5, grains=noise(u*64,v*64,64)-.5;
    let shade=weather*13+grains*12+fine*8, height=grains*.12+fine*.025, wet=0;
    if(style==='wood'){
      const warp=.019*(noise(u*8,v*8,8)-.5);
      const grain=Math.sin(2*Math.PI*(v+warp)*34);
      shade+=grain*5.5+noise(u*8,v*48,48)*10-5;
      height+=grain*.047;
    }
    if (['paver','tile','metal','mosaic'].includes(style)) {
      const rows=style==='tile'?4:style==='metal'?3:style==='mosaic'?12:7;
      const cols=style==='tile'?8:style==='metal'?4:style==='mosaic'?13:5;
      const row=Math.floor(v*rows), uu=u*cols+(row%2)*.5, col=Math.floor(uu);
      const sx=uu-col, sy=v*rows-row;
      const edge=Math.min(sx,1-sx,sy,1-sy);
      const cell=hash((col+cols)%cols,row);
      const joint=Math.max(0,1-edge/(style==='mosaic'?.09:.066));
      const profile=style==='tile'?Math.sin(sx*Math.PI)**.72:0;
      shade+=(cell-.5)*(style==='paver'?38:25)-joint*(style==='metal'?23:54)+profile*17;
      height+=.18*(1-joint)+profile*.55;
      wet=(cell-.5)*.07;
      if(style==='mosaic'){
        const colors=[[143,47,32],[31,83,110],[224,218,185],[37,47,42],[190,129,45],[106,145,152]];
        const piece=colors[Math.min(colors.length-1,Math.floor(cell*colors.length))];
        for(let k=0;k<3;k++)pixels.data[i*4+k]=clamp(mix(piece[k],74,joint*.83)+fine*9);
      }
    }
    if(style!=='mosaic')for(let k=0;k<3;k++)pixels.data[i*4+k]=clamp(base[k]+shade);
    values[i]=height;
    pixels.data[i*4+3]=255;
    rough.data.set([255,clamp(255*(roughness+wet+grains*.05)),255,255],i*4);
  }
  const at=(x,y)=>values[((y+size)%size)*size+(x+size)%size];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const dx=(at(x-1,y)-at(x+1,y))*1.3, dy=(at(x,y-1)-at(x,y+1))*1.3;
    const length=Math.hypot(dx,dy,1);
    relief.data.set([clamp(127.5+127.5*dx/length),clamp(127.5+127.5*dy/length),clamp(127.5+127.5/length),255],(y*size+x)*4);
  }
  return { pixels, maps:[pixels,relief,rough].map(p=>PNG.sync.write(p)) };
}
function material(name, rgb, roughness, metalness=0, style, scale=1, normalScale=.46){
  const id=materials.length;
  const entry={name,rgb,roughness,metalness,scale,normalScale};
  if(style)Object.assign(entry,mapSurface(rgb,style,roughness));
  materials.push(entry);
  return id;
}

let group;
function add(geometry,id,transform=new THREE.Matrix4(),uvLocal=false){
  const g=geometry.index?geometry.toNonIndexed():geometry;
  const pos=g.getAttribute('position'), normals=g.getAttribute('normal');
  const normalMatrix=new THREE.Matrix3().getNormalMatrix(transform);
  const key=group+' '+id;
  if(!batches.has(key))batches.set(key,{group,id,p:[],n:[],uv:[]});
  const b=batches.get(key), scale=materials[id].scale;
  const p=new THREE.Vector3(), n=new THREE.Vector3(), norm=new THREE.Vector3();
  for(let i=0;i<pos.count;i+=3){
    norm.set(0,0,0);
    for(let j=0;j<3;j++)norm.add(n.fromBufferAttribute(normals,i+j));
    if(!uvLocal)norm.applyMatrix3(normalMatrix);
    const axes=[Math.abs(norm.x),Math.abs(norm.y),Math.abs(norm.z)];
    const axis=axes.indexOf(Math.max(...axes));
    for(let j=0;j<3;j++){
      p.fromBufferAttribute(pos,i+j);
      const local=p.clone();
      p.applyMatrix4(transform);
      n.fromBufferAttribute(normals,i+j).applyMatrix3(normalMatrix).normalize();
      b.p.push(p.x,p.y,p.z);b.n.push(n.x,n.y,n.z);
      const v=uvLocal?local:p;
      b.uv.push((axis===0?v.z:v.x)/scale,(axis===1?-v.z:v.y)/scale);
    }
  }
}
function matrix(x,y,z,rx=0,ry=0,rz=0){
  return new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx,ry,rz)),new THREE.Vector3(1,1,1));
}
function box(id,x,y,z,w,h,d){add(new THREE.BoxGeometry(w,h,d),id,matrix(x,y,z));}
function rod(id,a,b,w,depth=w){
  const p=new THREE.Vector3(...a), q=new THREE.Vector3(...b), delta=q.clone().sub(p);
  const rot=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.clone().normalize());
  add(new THREE.BoxGeometry(w,delta.length(),depth),id,
    new THREE.Matrix4().compose(p.lerp(q,.5),rot,new THREE.Vector3(1,1,1)));
}
// O mesmo reboco neutro recebe cores diferentes pelo fator de cor do glTF.
const neutralRender=mapSurface([239,239,239],'plaster',.89);
const paintMaps=neutralRender.maps;
function paintedWall(name,rgb){
  const id=material(name,rgb,1,0,undefined,1.70,.32);
  Object.assign(materials[id],{maps:paintMaps,pixels:neutralRender.pixels,tinted:true});
  return id;
}
const graphite=paintedWall('Fachada · reboco grafite',[69,76,81]);
const band=paintedWall('Fachada · faixa cinza quente',[123,124,112]);
const footing=material('Embasamento · concreto cinza',[96,102,102],.92,0,'stone',1.55,.38);
const metal=material('Caixilhos e calhas · aço escuro',[43,52,56],.61,.30);
const pane=material('Vidro fosco azulado',[77,101,111],.32,.1);
const curtain=material('Cortinas cinza-lilás',[110,107,118],.95);
const roof=material('Telhado · chapa ondulada',[105,111,105],.78,.18,'metal',1.35,.35);
const tile=material('Passeio · blocos de cimento',[119,113,98],.94,0,'paver',1.21,.48);
const concrete=material('Concreto · forro e marquise',[169,161,142],.88,0,'stone',1.4,.33);
const paint=material('Demarcação · amarelo gasto',[195,169,82],.86);
const pale=paintedWall('Interno · paredes cinza claro',[212,219,216]);
const blue=paintedWall('Interno · rodameio azul petróleo',[63,96,113]);
const floor=material('Interno · piso cerâmico',[174,174,160],.77,0,'paver',2.60,.30);
const wood=material('Mobiliário · laminado amadeirado',[140,102,71],.69,0,'wood',1.23,.25);
const upholstery=material('Assentos · tecido azul escuro',[45,70,88],.94);
const computer=material('Equipamentos · ABS preto',[45,50,51],.74);
const screen=material('Monitores · vidro azulado',[85,121,131],.34);
const paper=material('Papel e luminárias',[231,233,222],.77);
const green=material('Canteiro · terra e cobertura baixa',[91,96,73],.96,0,'stone',1.2,.28);
const blinds=material('Divisórias · vidro leitoso',[151,178,184],.45);
const signBacking=material('Placas · fundo grafite',[54,61,66],.78);

function imageMaterial(name,file,alpha=false){
  const id=material(name,[230,231,221],.86,0,'plaster',1,.12);
  const m=materials[id], png=fs.readFileSync(path.join(__dirname,file));
  m.maps=[png]; m.pixels=PNG.sync.read(png);
  m.flat=alpha;
  return id;
}
const facadeSign=imageMaterial('Letreiro · Central de Segurança','letreiro.png',true);
const panelSign=imageMaterial('Painel · emblemas ilustrativos','emblemas.png');
const receptionSign=imageMaterial('Sinalização da recepção','recepcao.png',true);

function plaque(id,x,y,z,w,h){
  const key=group+' '+id;
  const x0=x-w/2,x1=x+w/2,y0=y-h/2,y1=y+h/2;
  batches.set(key,{group,id,p:[x0,y0,z,x1,y0,z,x0,y1,z,x1,y0,z,x1,y1,z,x0,y1,z],
    n:Array.from({length:6},()=>[0,0,1]).flat(),uv:[0,1,1,1,0,0,1,1,1,0,0,0]});
}
function frame(tx,tz,angle){
  return (id,x,y,z,w,h,d)=>{
    const c=Math.cos(angle),s=Math.sin(angle);
    add(new THREE.BoxGeometry(w,h,d),id,matrix(tx+x*c+z*s,y,tz-x*s+z*c,0,angle));
  };
}
function facade(tx,tz,angle,left,right,h,holes,interior=true){
  const b=frame(tx,tz,angle);
  const levels=[0.18,1.14,3.24,3.92,h,...holes.flatMap(q=>[q.y,q.y+q.h])].filter(y=>y<=h);
  const breaks=[left,right,...holes.flatMap(q=>[q.x-q.w/2,q.x+q.w/2])];
  const sorted=a=>[...new Set(a)].sort((x,y)=>x-y);
  const xs=sorted(breaks),ys=sorted(levels);
  for(let j=1;j<ys.length;j++)for(let i=1;i<xs.length;i++){
    const w=xs[i]-xs[i-1],hh=ys[j]-ys[j-1],x=xs[i]-w/2,y=ys[j]-hh/2;
    if(holes.some(q=>Math.abs(q.x-x)<q.w/2&&y>q.y&&y<q.y+q.h))continue;
    const id=y<1.14?footing:y>3.24&&y<3.92?band:graphite;
    b(id,x,y,-.13,w,hh,.34);
    if(interior)b(y<1.14?blue:pale,x,y,-.308,w,hh,.032);
  }
  for(const q of holes){
    if(q.entry)continue;
    const {x,y,w,h,bar,open}=q;
    b(metal,x-w/2+.036,y+h/2,-.045,.078,h,.115);
    b(metal,x+w/2-.036,y+h/2,-.045,.078,h,.115);
    b(metal,x,y+.036,-.045,w,.078,.115);
    b(metal,x,y+h-.036,-.045,w,.078,.115);
    b(metal,x,y+h*.45,-.039,.049,h*.88,.10);
    b(metal,x,y+h*.78,-.044,w,.049,.10);
    b(footing,x,y-.03,.018,w+.14,.083,.19);
    b(pane,x-w*.24,y+h/2,-.113,w*.46,h-.116,.023);
    b(pane,x+w*.24,y+h*.89,-.113,w*.46,h*.17,.023);
    if(open){
      const rot=new THREE.Euler(-.25,angle,0,'YXZ'), c=Math.cos(angle),s=Math.sin(angle);
      const off=.09,px=x+w*.244;
      add(new THREE.BoxGeometry(w*.451,h*.70,.043),pane,
        new THREE.Matrix4().compose(new THREE.Vector3(tx+px*c+off*s,y+h*.39,tz-px*s+off*c),
          new THREE.Quaternion().setFromEuler(rot),new THREE.Vector3(1,1,1)));
      b(metal,x+w*.244,y+.08,.18,w*.46,.064,.058);
    }else b(pane,x+w*.245,y+h*.39,-.113,w*.46,h*.73,.024);
    if(bar){
      for(let k=1;k<=9;k++)b(metal,x+((k/10)-.5)*w,y+h/2,.031,.022,h-.07,.037);
      for(let k=1;k<=4;k++)b(metal,x,y+k*h/5,.038,w-.045,.022,.038);
    }else{
      for(let k=0;k<9;k++){
        const xx=x-w*.43+k*w*.048;
        b(curtain,xx,y+h*.45,-.23,w*.060,h*.70,.043+(k%3)*.035);
      }
    }
  }
}
const upper=(x,w,open=false)=>({x,y:4.63,w,h:1.55,open});
const lower=(x,w)=>({x,y:1.22,w,h:1.22,bar:true});
const doors=[{x:1.12,y:.25,w:3.12,h:2.73,entry:true}];
group='fachada';
facade(0,6.50,0,-11.4,5.15,6.89,[upper(-8.39,2.57),upper(-4.92,2.62,true),upper(-.98,3.05,true),
  lower(-8.36,2.52),lower(-4.93,2.66),lower(3.78,1.73),...doors]);
facade(-11.40,0,-Math.PI/2,-7.4,6.50,6.89,[
  ...[-5.55,-2.42,.81,4.28].map((x,i)=>upper(x,2.46,i%2===0)),
  lower(-5.59,1.12),lower(-1.87,1.50),lower(1.15,2.10),lower(4.24,2.04)]);
facade(0,-7.40,Math.PI,-11.8,11.4,7.31,[upper(-7.7,1.64),upper(-1.0,2.18),upper(6.04,2.08),lower(-2.08,1.6),lower(4.23,1.75)]);
facade(11.8,0,Math.PI/2,-7.05,7.40,7.31,[upper(-1.92,1.65),upper(2.85,1.61),lower(-.81,1.47)]);
facade(0,7.04,0,5.15,11.8,8.22,[],false);
facade(5.15,0,-Math.PI/2,6.48,7.042,8.22,[],false);
box(graphite,11.71,4.42,6.94,.19,7.59,.70);
box(graphite,8.48,7.62,2.91,6.45,1.19,8.27);
box(metal,8.48,8.25,2.92,6.71,.13,8.50);
box(graphite,-3.09,6.90,6.48,16.85,.71,1.02);
box(graphite,-11.3,6.9,-.37,1.42,.71,14.74);
box(metal,-3.06,6.58,6.92,17,.17,.19);
box(concrete,-3.12,7.10,-.39,17.1,.18,15.11);
for(let i=0;i<82;i++){
  const x=-11.60+i*.205;
  add(new THREE.CylinderGeometry(.092,.092,15.24,8),roof,matrix(x,7.223,-.39,Math.PI/2));
}
box(metal,5.22,6.05,6.17,.087,2.83,.12);
box(metal,-10.96,3.52,6.57,.10,6.33,.11);
box(metal,8.42,5.65,7.10,6.02,2.37,.13);
box(paper,8.42,5.65,7.18,5.88,2.24,.044);
plaque(panelSign,8.42,5.65,7.209,5.82,2.18);
plaque(facadeSign,-2.92,3.589,6.561,10.64,.49);
for(const s of [-1,1]){
  box(metal,1.12+s*1.53,1.59,6.48,.095,2.69,.22);
  rod(metal,[1.12+s*1.67,3.84,6.54],[1.12+s*1.69,2.92,7.96],.048);
}
box(metal,1.12,2.98,7.17,3.58,.156,1.61);
box(concrete,1.12,3.065,7.17,3.65,.069,1.67);
box(metal,1.12,2.951,7.988,3.65,.17,.075);
for(const x of [-11.1,10.94]){
  box(metal,x,7.45,x<0?6.39:7.37,.28,.14,.24);
  box(paper,x+.15,7.43,x<0?6.47:7.48,.21,.135,.18);
}

group='entorno';
box(footing,.09,.117,-.06,23.33,.235,14.54);
// A plataforma termina na divisa do lote. A rua modular fornece passeio e meio-fio.
const inicioAcesso=6.355, fimAcesso=16.65;
box(tile,.04,.041,(inicioAcesso+fimAcesso)/2,23.98,.082,fimAcesso-inicioAcesso);
box(tile,-12.09,.039,.86,1.47,.078,14.75);
box(footing,-12.25,.142,5.25,1.64,.27,2.65);
box(green,-12.25,.285,5.25,1.47,.025,2.46);
for(let i=0;i<3;i++){
  const x=-12.4+i*.26,z=4.64+i*.49;
  box(concrete,x,.36,z,.15,.16,.15);
  add(new THREE.CylinderGeometry(.021,.035,5.94,8),metal,matrix(x,3.43,z));
}
for(let j=0;j<5;j++)box(paint,-10.47+j*3.83,.085,12.43,.052,.006,6.85);
box(concrete,1.12,.161,7.18,3.41,.155,1.53);
box(concrete,1.12,.101,7.98,3.58,.104,.62);
box(footing,11.98,.18,8.10,.23,.36,2.30);

group='interior';
box(floor,0,.254,-.15,22.68,.032,13.13);
function partition(x,z,w,d,y=1.88){
  box(pale,x,y,z,w,3.20,d);
  box(blue,x,y-1.12,z,w+.014,.93,d+.014);
}
function chair(x,z,rot=0){
  const b=frame(x,z,rot);
  b(upholstery,0,.73,0,.48,.095,.49);
  b(upholstery,0,1.03,.22,.47,.51,.092);
  for(const a of [-1,1])for(const k of [-1,1])b(metal,a*.177,.485,k*.167,.040,.44,.04);
}
function desk(x,z,rot=0,up=0){
  const b=frame(x,z,rot);
  b(wood,0,1.04+up,0,1.63,.066,.79);
  b(metal,-.725,.648+up,0,.065,.713,.69);
  b(wood,.54,.665+up,0,.43,.71,.67);
  for(let j=0;j<3;j++)b(metal,.53,.48+j*.188,.349,.13,.024,.036);
  b(computer,.31,1.103+up,-.14,.29,.025,.22);
  b(computer,.31,1.221+up,-.14,.049,.21,.056);
  b(computer,.31,1.374+up,-.14,.47,.31,.076);
  b(screen,.31,1.376+up,-.096,.421,.264,.015);
  b(computer,.25,1.087+up,.13,.37,.024,.117);
  b(paper,-.35,1.088+up,.15,.27,.018,.23);
}
function luminaire(x,y,z,len=2.12){
  box(metal,x,y+.055,z,len+.12,.12,.27);
  box(paper,x,y-.022,z,len,.047,.213);
}
box(pale,-3.04,3.48,-.54,16.03,.14,13.03);
box(pale,8.32,3.48,4.84,6.8,.14,1.78);
box(pale,8.32,3.48,-5.34,6.8,.14,3.42);
box(pale,5.89,3.48,-.11,1.90,.14,8.49);
box(pale,11.24,3.48,-.11,1.06,.14,8.49);
box(floor,-3.04,3.575,-.54,16.03,.056,13.03);
box(floor,8.32,3.575,4.84,6.8,.056,1.78);
box(floor,8.32,3.575,-5.34,6.8,.056,3.42);
box(floor,5.89,3.575,-.11,1.90,.056,8.49);
box(floor,11.24,3.575,-.11,1.06,.056,8.49);
box(pale,0,6.75,-.17,22.72,.16,13.15);
for (const z of [-4.7,-1.35,2.39,4.98])for(const x of [-7.72,-3.12,1.69,7.84]){
  if(x<5||Math.abs(z)>4)luminaire(x,3.36,z);
  luminaire(x,6.625,z);
}
// Recepção, espera e atendimento público.
box(blue,-.78,.697,-.85,5.20,.86,.82);
box(wood,-.78,1.158,-.85,5.43,.10,.94);
box(wood,-3.32,.83,-1.59,.42,1.05,1.73);
box(metal,-.78,.31,-.40,5.20,.093,.06);
box(computer,-.61,1.24,-.81,.21,.10,.20);
box(computer,-.61,1.42,-.90,.51,.32,.07);
box(screen,-.61,1.42,-.857,.46,.27,.018);
box(paper,-1.68,1.223,-.58,.37,.022,.27);
for(let i=0;i<4;i++)chair(-7.55+i*.62,3.82,Math.PI);
for(let i=0;i<3;i++)chair(-8.53,1.82-i*.65,Math.PI/2);
box(wood,-6.42,.58,2.67,1.22,.064,.68);
for(const x of [-6.94,-5.90])box(metal,x,.42,2.67,.042,.31,.59);
partition(-5.78,-.92,.18,4.18);
partition(-7.45,-3.17,7.36,.17);
partition(-1.04,-3.17,1.56,.17);
partition(2.86,-3.17,3.09,.17);
box(signBacking,-.13,2.64,-3.05,2.68,.53,.075);
plaque(receptionSign,-.13,2.64,-2.998,2.56,.43);
desk(-7.84,-4.62,.07);chair(-7.64,-5.27);chair(-7.3,-3.88,Math.PI);
desk(-4.42,-5.42,Math.PI/2);chair(-5.06,-5.42,Math.PI/2);
desk(1.21,-5.34,.04);chair(1.23,-6.08);chair(1.16,-4.48,Math.PI);
// Arquivo, sala de reunião e pavimento administrativo.
for(let j=0;j<3;j++){
  const x=-9.54+j*.78;
  box(blue,x,1.19,-6.71,.70,1.83,.49);
  for(let k=0;k<4;k++){
    box(pale,x,.56+k*.38,-6.447,.61,.35,.033);
    box(metal,x,.64+k*.38,-6.416,.15,.026,.034);
  }
}
box(wood,5.75,1.033,-4.55,2.94,.09,1.19);
for(const s of [-1,1])box(metal,5.75+s*1.16,.66,-4.55,.079,.69,1.02);
for(const s of [-1,1])for(const dx of [-.82,0,.82])chair(5.75+dx,-4.55+s*.91,s===1?Math.PI:0);
for(const x of [-8.51,-5.42,-2.31,.82,3.28])for(const z of [-4.8,2.62]){
  desk(x,z,z>0?Math.PI:0,3.34);
  const b=frame(x,z+(z>0?.71:-.71),0);
  b(upholstery,0,4.06,0,.50,.11,.51);
  b(upholstery,0,4.34,z>0?-.22:.22,.48,.45,.09);
  b(metal,0,3.79,0,.08,.43,.08);
}
box(blue,-4.10,3.93,-.85,13.28,.69,.13);
box(blinds,-4.10,4.61,-.85,13.28,.68,.058);
for(let j=0;j<8;j++)box(metal,-10.7+j*1.88,4.31,-.85,.037,1.30,.10);
box(blue,-2.66,3.93,-2.11,9.02,.69,.13);
box(blinds,-2.66,4.61,-2.11,9.02,.68,.058);
// Escada lateral fictícia, com patamar de desembarque no segundo piso.
for(let j=0;j<19;j++){
  const h=(j+1)*.1753,z=3.68-j*.395;
  box(concrete,8.25,.27+h/2,z,2.51,h,.402);
  box(footing,8.25,.27+h-.029,z+.188,2.54,.065,.063);
}
for(const s of [-1,1]){
  const x=8.25+s*1.24;
  rod(metal,[x,1.40,3.77],[x,4.63,-3.49],.059);
  for(let j=0;j<=6;j++){
    const z=3.77-j*1.21,y=1.40+j*.537;
    rod(metal,[x,y-.94,z],[x,y,z],.038);
  }
}

function encode(filename,groups){
  const d={asset:{version:'2.0',generator:'NEON COAST · Central de Segurança'},scene:0,scenes:[{nodes:[]}],
    nodes:[],meshes:[],materials:[],textures:[],images:[],samplers:[{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497},{magFilter:9729,minFilter:9729,wrapS:33071,wrapT:33071}],buffers:[{byteLength:0}],bufferViews:[],accessors:[]};
  const pieces=[],matMap=new Map(),texMap=new Map();
  let offset=0;
  function push(raw,target){
    const b=Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength), pad=(4-b.length%4)%4;
    const view={buffer:0,byteOffset:offset,byteLength:b.length};
    if(target)view.target=target;
    d.bufferViews.push(view);pieces.push(b);if(pad)pieces.push(Buffer.alloc(pad));
    offset+=b.length+pad;
    return d.bufferViews.length-1;
  }
  function mat(id){
    if(matMap.has(id))return matMap.get(id);
    const m=materials[id],pbr={metallicFactor:m.metalness,roughnessFactor:m.maps?.length===3?1:m.roughness};
    const entry={name:m.name,pbrMetallicRoughness:pbr};
    if(m.flat){entry.alphaMode="MASK";entry.alphaCutoff=.45;}
    if(m.tinted||!m.maps){
      const s=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;};
      pbr.baseColorFactor=[...m.rgb.map(s),1];
    }
    function tex(b){
      if(texMap.has(b))return texMap.get(b);
      const view=push(b);
      d.images.push({bufferView:view,mimeType:'image/png'});
      d.textures.push({sampler:m.maps.length===1?1:0,source:d.images.length-1});
      const index=d.textures.length-1;
      texMap.set(b,index);return index;
    }
    if(m.maps){
      pbr.baseColorTexture={index:tex(m.maps[0])};
      if(m.maps.length===3){ entry.normalTexture={index:tex(m.maps[1]),scale:m.normalScale};
        pbr.metallicRoughnessTexture={index:tex(m.maps[2])}; }
    }
    const index=d.materials.push(entry)-1;
    matMap.set(id,index);return index;
  }
  for(const name of groups){
    const primitives=[];
    for(const b of batches.values())if(b.group===name){
      const attrs={};
      for(const [key,value,size] of [['POSITION',b.p,3],['NORMAL',b.n,3],['TEXCOORD_0',b.uv,2]]){
        const array=new Float32Array(value),a={bufferView:push(array,34962),componentType:5126,count:array.length/size,type:'VEC'+size};
        if(key==='POSITION'){
          a.min=[Infinity,Infinity,Infinity];a.max=[-Infinity,-Infinity,-Infinity];
          for(let j=0;j<array.length;j++){const k=j%3;a.min[k]=Math.min(a.min[k],array[j]);a.max[k]=Math.max(a.max[k],array[j]);}
        }
        attrs[key]=d.accessors.push(a)-1;
      }
      primitives.push({attributes:attrs,material:mat(b.id)});
    }
    const mesh=d.meshes.push({name,primitives})-1;
    d.scenes[0].nodes.push(d.nodes.push({name,mesh})-1);
  }
  d.buffers[0].byteLength=offset;
  const raw=Buffer.from(JSON.stringify(d)),json=Buffer.concat([raw,Buffer.alloc((4-raw.length%4)%4,32)]);
  const header=Buffer.alloc(20),body=Buffer.alloc(8);
  header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(28+json.length+offset,8);
  header.writeUInt32LE(json.length,12);header.write('JSON',16);body.writeUInt32LE(offset);body.write('BIN\0',4);
  fs.writeFileSync(path.join(__dirname,filename+'.glb'),Buffer.concat([header,json,body,...pieces]));
}
encode('base-seguranca-mandirituba',['fachada','interior','entorno']);
const materialDir=path.join(__dirname,'../materiais/reboco-pintado');
fs.mkdirSync(materialDir,{recursive:true});
fs.writeFileSync(path.join(materialDir,'cor-neutra.png'),paintMaps[0]);
fs.writeFileSync(path.join(materialDir,'normal.png'),paintMaps[1]);
const grayRoughness=PNG.sync.read(paintMaps[2]);
for(let i=0;i<grayRoughness.data.length;i+=4){
  grayRoughness.data[i]=grayRoughness.data[i+2]=grayRoughness.data[i+1];
}
fs.writeFileSync(path.join(materialDir,'rugosidade.png'),PNG.sync.write(grayRoughness));
module.exports={batches,materials,inicioAcesso,fimAcesso};

