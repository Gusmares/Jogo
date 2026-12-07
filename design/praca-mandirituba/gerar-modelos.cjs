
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
const wall=material('Reboco pintado · amarelo ocre',[216,148,48],.87,0,'plaster',1.55,.34);
const trim=material('Reboco moldado · branco quente',[232,227,213],.82,0,'plaster',1.45,.26);
const stone=material('Degraus · granito cinza',[129,123,110],.89,0,'stone',.85,.56);
const pave=material('Praça · blocos de pedra',[139,122,108],.94,0,'paver',1.32,.63);
const lightPave=material('Passeio · pedra clara',[169,160,140],.94,0,'paver',1.55,.52);
const roof=material('Cobertura · telha cerâmica',[139,67,49],.86,0,'tile',1.38,.58);
const slate=material('Agulha · chapa zincada',[139,151,157],.54,.42,'metal',1.24,.45);
const windowGlass=material('Vidro verde escuro',[46,65,62],.27,.14);
const recess=material('Fundo dos vãos',[30,34,32],.92);
const irons=material('Caixilho e grades',[111,113,106],.51,.34);
const soil=material('Canteiro · terra exposta',[105,91,70],.98,0,'stone',1.35,.55);
const mosaic=material('Mosaico cerâmico da mureta',[110,102,85],.62,0,'mosaic',1.02,.42);
const floor=material('Base neutra da nave',[146,137,121],.89,0,'stone',1.35,.35);
let group='igreja';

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
function sphere(id,x,y,z,r){add(new THREE.SphereGeometry(r,12,8),id,matrix(x,y,z));}
function rod(id,a,b,w,depth=w){
  const p=new THREE.Vector3(...a), q=new THREE.Vector3(...b), delta=q.clone().sub(p);
  const rot=new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),delta.clone().normalize());
  add(new THREE.BoxGeometry(w,delta.length(),depth),id,
    new THREE.Matrix4().compose(p.lerp(q,.5),rot,new THREE.Vector3(1,1,1)));
}
function shape(points){
  const s=new THREE.Shape();
  points.forEach(([x,y],i)=>i?s.lineTo(x,y):s.moveTo(x,y));s.closePath();
  return s;
}
function extrusion(s,depth,id,x,y,z,ry=0){
  add(new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:false,curveSegments:22}),id,matrix(x,y,z,0,ry));
}
function archOutline(r,spring,base=0,steps=28){
  return [[-r,base],...Array.from({length:steps+1},(_,i)=>{
    const a=Math.PI*(1-i/steps);
    return [r*Math.cos(a),spring+r*Math.sin(a)];
  }),[r,base]];
}
function archBand(r,spring,width,base,depth,id,x,y,z,ry=0){
  const profile=[...archOutline(r+width,spring,base),...archOutline(r,spring,base).reverse()];
  extrusion(shape(profile),depth,id,x,y,z,ry);
}
function disk(id,x,y,z,r,d,ry=0){
  add(new THREE.CylinderGeometry(r,r,d,32),id,matrix(x,y,z,Math.PI/2,ry));
}
function ring(id,x,y,z,r,t){
  add(new THREE.TorusGeometry(r,t,8,32),id,matrix(x,y,z));
}
function cross(id,x,y,z,h,w,t){
  box(id,x,y,z,t,h,t);box(id,x,y+h*.16,z,w,t,t);
}
function grille(x,y,z,w,h,{arched=false,slats=false,ry=0}={}){
  const place=(dx,dy,dz)=>[x+dx*Math.cos(ry)+dz*Math.sin(ry),y+dy,z-dx*Math.sin(ry)+dz*Math.cos(ry)];
  const rect=(id,dx,dy,dz,bw,bh,bd)=>{
    const [px,py,pz]=place(dx,dy,dz);
    add(new THREE.BoxGeometry(bw,bh,bd),id,matrix(px,py,pz,0,ry));
  };
  const r=w/2,spring=h-r;
  if(arched){
    extrusion(shape(archOutline(r,spring)),.045,recess,x,y,z,ry);
    archBand(r,spring,.135,0,.16,trim,x,y,z,ry);
  }else{
    rect(trim,0,h/2,.04,w+.29,h+.28,.12);
    rect(recess,0,h/2,.112,w,h,.03);
  }
  const limit=arched?spring:h;
  if(!slats)rect(windowGlass,0,limit*.49,.144,w-.08,limit*.94,.021);
  const count=Math.max(3,Math.round(limit/.31));
  for(let j=1;j<count;j++)rect(irons,0,j/count*limit,.184,w-.04,slats?.105:.027,.039);
  if(!slats){
    for(const s of [-1,1])rect(irons,s*w*.31,limit/2,.182,.027,limit,.038);
  }
  if(arched||h>3){
    const start=arched?spring:h-.71;
    const rad=arched?r-.035:w*.48;
    for(let j=1;j<8;j++){
      const a=j*Math.PI/8;
      rod(irons,place(0,start,.193),place(Math.cos(a)*rad,start+Math.sin(a)*rad,.193),.025);
    }
  }
  rect(trim,0,-.015,.115,w+.43,.15,.34);
}
function cornice(y,w,d,z=0,dentils=false){
  box(trim,0,y-.17,z,w-.22,.10,d-.20);
  box(trim,0,y-.065,z,w,.12,d);
  box(trim,0,y+.055,z,w+.17,.11,d+.16);
  if(dentils)for(let x=-w/2+.29;x<w/2-.1;x+=.37)
    box(trim,x,y-.24,z+d/2-.05,.15,.24,.20);
}
function gableRoof(x,ze,zs,half,y,rise){
  for(const sign of [-1,1]){
    const slope=Math.atan2(rise,half), width=Math.hypot(half,rise);
    add(new THREE.BoxGeometry(width,.22,zs-ze),roof,matrix(x+sign*half/2,y+rise/2,(zs+ze)/2,0,0,-sign*slope),true);
  }
  rod(roof,[x,y+rise+.07,ze],[x,y+rise+.07,zs],.21,.21);
}

// Envoltória da nave. As paredes têm espessura e o volume central fica livre.
box(floor,0,.56,-13.75,17.4,1.12,33.5);
box(floor,0,.15,1.0,23.6,.30,5.5);
for(const s of [-1,1]){
  box(wall,s*8.35,6.20,-14.07,.53,10.21,29.75);
  box(wall,s*10.2,4.40,-14.1,.43,6.58,28.6);
  box(wall,s*9.19,4.30,-28.45,1.67,6.36,.45);
  box(trim,s*8.67,10.73,-14.1,.31,.29,29.8);
  box(trim,s*10.43,7.51,-14.1,.23,.22,28.85);
  box(trim,s*10.44,1.22,-14.1,.14,.42,28.75);
  add(new THREE.BoxGeometry(2.08,.19,28.95),roof,matrix(s*9.4,8.02,-14.1,0,0,-s*.29),true);
  for(let i=0;i<6;i++){
    const z=-1.7-i*4.48;
    grille(s*10.43,2.42,z,1.17,3.53,{arched:true,ry:s*Math.PI/2});
    grille(s*8.63,8.39,z,1.03,1.94,{arched:true,ry:s*Math.PI/2});
    box(trim,s*10.49,4.42,z-1.81,.18,6.3,.20);
  }
}
box(wall,0,6.2,-28.99,16.75,10.2,.53);
extrusion(shape([[-8.4,0],[8.4,0],[0,4.7]]),.45,wall,0,11.13,-29.14);
gableRoof(0,-29.62,.82,8.78,11.16,4.73);

// Frontão largo e corpos laterais, com cornijas que acompanham a inclinação.
for(const s of [-1,1]){
  const points=[[3.04,1.1],[8.77,1.1],[8.77,11.03],[7.92,11.03],[3.04,14.37]].map(([x,y])=>[s*x,y]);
  extrusion(shape(points),.57,wall,0,0,1.07);
  for(const dy of [0,.31]){
    rod(trim,[s*3.00,14.38+dy,1.55],[s*7.93,10.99+dy,1.55],.17,.31);
    rod(trim,[s*7.91,11.02+dy,1.55],[s*8.88,11.02+dy,1.55],.17,.33);
  }
  box(trim,s*8.54,5.94,1.62,.34,9.66,.22);
  box(trim,s*8.46,11.32,1.61,.34,.17,.30);
  sphere(trim,s*8.47,11.59,1.61,.22);
  extrusion(shape(archOutline(.44,.79)),.046,trim,s*5.83,6.43,1.67);
  archBand(.45,.80,.145,0,.16,trim,s*5.83,6.43,1.66);
  box(trim,s*5.83,6.40,1.78,1.18,.16,.35);
  box(wall,s*10.04,4.69,1.04,2.93,7.22,1.64);
  box(trim,s*11.41,4.61,1.89,.25,7.0,.19);
  box(trim,s*8.85,4.61,1.85,.19,7.0,.16);
  for(const y of [1.32,6.88,8.21]){
    box(trim,s*10.04,y,1.09,3.17,.15,1.77);
    box(trim,s*10.04,y+.14,1.11,3.27,.13,1.85);
  }
  for(let j=-1;j<=1;j++){box(trim,s*10.04+j*.89,8.42,1.94,.15,.22,.15);sphere(trim,s*10.04+j*.89,8.58,1.94,.15);}
  grille(s*10.07,2.35,1.87,1.16,4.21,{});
  ring(trim,s*10.04,7.64,1.923,.245,.044);
  cross(trim,s*10.04,7.64,1.94,.39,.28,.037);
}

const portalFloor=1.12, spring=2.80, opening=1.91, lowerHalf=3.31;
const notch=archOutline(opening,spring).map(([x,y])=>[x,y+portalFloor]);
const lower=[[-lowerHalf,portalFloor],...notch,[lowerHalf,portalFloor],[lowerHalf,16.4],[-lowerHalf,16.4]];
extrusion(shape(lower),.79,wall,0,0,2.17);
box(wall,-3.10,8.77,.84,.42,15.26,2.65);
box(wall,3.10,8.77,.84,.42,15.26,2.65);
for(const s of [-1,1]){
  box(trim,s*3.16,9.59,2.99,.40,13.73,.26);
  box(trim,s*3.19,3.45,3.45,.36,4.62,.31);
}
for(const x of [-1.35,1.35]){
  grille(x,6.30,2.97,1.55,7.04);
  grille(x,14.02,2.97,1.54,1.18);
}
cornice(16.47,7.12,3.94,1.06);
const porchWidth=3.28;
const porch=[[-porchWidth,portalFloor],...archOutline(2.63,spring).map(([x,y])=>[x,y+portalFloor]),
  [porchWidth,portalFloor],[porchWidth,5.78],[0,7.50],[-porchWidth,5.78]];
extrusion(shape(porch),.42,wall,0,0,3.00);
for(let j=0;j<5;j++){
  const r=2.57-j*.16, z=3.38-j*.115;
  archBand(r-.105,spring,.105,0,.155,trim,0,portalFloor,z);
  if(j<4)archBand(r-.17,spring,.061,0,.13,wall,0,portalFloor,z-.077);
}
for(const y of [0,.13,.26])for(const s of [-1,1]){
  rod(trim,[0,7.39+y,3.53],[s*2.75,5.65+y,3.53],.13,.23);
  rod(trim,[s*2.72,5.66+y,3.53],[s*3.31,5.66+y,3.53],.13,.24);
}
disk(wall,0,6.44,3.43,.39,.12);ring(trim,0,6.44,3.51,.35,.060);
for(const x of [-.205,.01,.215])box(trim,x,6.44,3.553,.048,.35,.035);
box(trim,.01,6.43,3.554,.18,.045,.034);
cross(trim,0,7.91,3.47,.68,.46,.062);

// A bandeira é fixa. O vão abaixo fica livre para a futura porta interativa.
const transom=shape(Array.from({length:25},(_,i)=>{
  const a=i*Math.PI/24;return [1.77*Math.cos(a),1.77*Math.sin(a)];
}));
extrusion(transom,.07,windowGlass,0,portalFloor+spring,2.39);
for(let i=0;i<=6;i++){
  const a=i*Math.PI/6;
  rod(irons,[0,portalFloor+spring,2.49],[1.75*Math.cos(a),portalFloor+spring+1.75*Math.sin(a),2.49],.035);
}

box(wall,0,17.52,.93,5.91,2.02,3.49);
for(const s of [-1,1])box(trim,s*2.81,17.54,2.73,.31,1.91,.22);
disk(recess,0,17.48,2.72,.52,.10);ring(trim,0,17.48,2.81,.59,.11);ring(trim,0,17.48,2.88,.46,.047);
cornice(18.58,6.25,3.77,.93,true);
box(wall,0,20.13,.87,5.02,3.05,3.44);
for(const s of [-1,1]){
  box(trim,s*2.45,20.13,2.62,.26,3.05,.18);
  grille(s*1.13,18.96,2.62,1.31,2.42,{arched:true,slats:true});
  grille(s*2.52,18.96,.87,1.45,2.42,{arched:true,slats:true,ry:s*Math.PI/2});
}
box(trim,0,20.12,2.64,.23,2.99,.23);
cornice(21.72,5.42,3.81,.87,true);
for(const x of [-2.39,0,2.39]){box(trim,x,21.88,2.49,.20,.27,.23);sphere(trim,x,22.00,2.49,.12);}
function spire(){
  const levels=[[21.81,2.39,1.64],[23.5,1.87,1.30],[27.1,.95,.76],[29.42,.47,.43],[31.18,.27,.27]];
  const corners=(y,w,d)=>[[-w,y,.87-d],[w,y,.87-d],[w,y,.87+d],[-w,y,.87+d]];
  for(let j=0;j<levels.length-1;j++){
    const lo=corners(...levels[j]),hi=corners(...levels[j+1]);
    const vertices=[];
    for(let k=0;k<4;k++){
      const n=(k+1)%4;
      vertices.push(...lo[k],...hi[k],...lo[n],...lo[n],...hi[k],...hi[n]);
      rod(slate,lo[k],hi[k],.045);
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.computeVertexNormals();
    add(g,slate);
  }
  sphere(slate,0,31.31,.87,.205);
  cross(slate,0,32.11,.87,1.50,1.13,.102);
}
spire();

// Interior independente, alinhado à mesma origem do portal e da nave.
group='interior';
const intWall=material('Nave · reboco bege alaranjado',[226,183,132],.91,0,'plaster',1.7,.22);
const intTrim=material('Nave · molduras marfim',[239,221,190],.83,0,'plaster',1.55,.21);
const intCeiling=material('Nave · abóbada em creme',[231,214,181],.92,0,'plaster',2.5,.18);
const intDark=material('Retábulo e bancos · madeira envernizada',[113,70,43],.54,0,'wood',1.30,.24);
const intWoodEdge=material('Bancos · quinas de madeira',[140,89,54],.57,0,'wood',.93,.22);
const intFloor=material('Nave · placas de pedra clara',[175,152,124],.78,0,'paver',2.35,.42);
const intBorder=material('Nave · faixa de ladrilho terracota',[134,85,62],.84,0,'paver',2.15,.37);
const altarStone=material('Presbitério · pedra creme',[206,185,151],.72,0,'stone',1.45,.37);
const brass=material('Latão envelhecido',[165,117,56],.47,.39);
const opal=material('Vidro opalino das luminárias',[249,218,156],.53);
const cloth=material('Toalha do altar',[241,229,202],.96);
const foot=1.126;
box(intFloor,0,foot-.010,-13.76,16.08,.02,33.38);
for(const s of [-1,1]){
  box(intWall,s*7.99,5.61,-13.77,.15,9.04,29.3);
  box(intTrim,s*7.89,1.48,-13.77,.11,.69,29.3);
  box(intTrim,s*7.87,7.01,-13.77,.18,.24,29.3);
  box(intBorder,s*1.29,foot+.012,-13.27,.24,.011,30.77);
  box(intBorder,s*7.58,foot+.012,-13.74,.44,.011,29.22);
  for(let i=0;i<6;i++){
    const z=-1.63-i*4.40;
    grille(s*7.905,3.65,z,1.18,3.45,{arched:true,ry:-s*Math.PI/2});
  }
}
box(intWall,0,5.56,-28.66,15.99,8.88,.13);
extrusion(shape(archOutline(5.17,0,-.03)),.105,intWall,0,6.92,-28.77);
box(intTrim,0,1.51,-28.58,15.89,.75,.14);
const insideFront=[[-8.02,foot],...archOutline(1.89,spring).map(([x,y])=>[x,y+foot]),
  [8.02,foot],[8.02,10.13],[-8.02,10.13]];
extrusion(shape(insideFront),.086,intWall,0,0,1.06);

function vault(radius,springY,zFront,zBack,id,segments=32){
  const positions=[];
  const cp=(a,z)=>[radius*Math.cos(a),springY+radius*Math.sin(a),z];
  for(let j=0;j<segments;j++){
    const a=cp(Math.PI*j/segments,zFront),b=cp(Math.PI*(j+1)/segments,zFront);
    const c=cp(Math.PI*j/segments,zBack),d=cp(Math.PI*(j+1)/segments,zBack);
    positions.push(...a,...b,...c,...b,...d,...c);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.computeVertexNormals();
  add(g,id);
}
vault(5.15,6.91,1.04,-28.61,intCeiling);
for(const s of [-1,1]){
  box(intCeiling,s*6.57,6.97,-13.77,2.90,.15,29.60);
  box(intTrim,s*5.14,6.85,-13.77,.23,.31,29.55);
}
for(let i=0;i<6;i++){
  const z=-2.98-i*4.12;
  for(const s of [-1,1]){
    const x=s*5.23;
    box(altarStone,x,foot+.12,z,1.03,.24,1.06);
    box(intTrim,x,foot+.36,z,.86,.26,.87);
    box(intWall,x,3.98,z,.64,5.50,.67);
    box(intTrim,x,6.64,z,.78,.21,.80);
    box(intTrim,x,6.82,z,.99,.17,.94);
    box(intTrim,x,6.96,z,1.15,.12,1.05);
  }
  // Os arcos transversais ligam os seis pares de pilares.
  const a=Array.from({length:33},(_,j)=>{
    const t=Math.PI*(1-j/32);return [5.23*Math.cos(t),6.98+5.23*Math.sin(t)];
  });
  const b=Array.from({length:33},(_,j)=>{
    const t=Math.PI*j/32;return [5.01*Math.cos(t),6.98+5.01*Math.sin(t)];
  });
  extrusion(shape([...a,...b]),.27,intTrim,0,0,z-.135);
}

// Bancos voltados para o altar, com corredor central e circulação lateral.
for(let row=0;row<12;row++){
  const z=-2.75-row*1.69;
  for(const s of [-1,1]){
    const x=s*3.28, end=1.73;
    box(intDark,x,foot+.46,z,3.48,.105,.49);
    box(intWoodEdge,x,foot+.47,z-.246,3.51,.075,.059);
    add(new THREE.BoxGeometry(3.46,.45,.072),intDark,matrix(x,foot+.72,z+.22,.13));
    box(intWoodEdge,x,foot+.97,z+.25,3.55,.082,.09);
    for(const offset of [-end,0,end]){
      box(intDark,x+offset,foot+.215,z,.12,.43,.42);
      if(offset!==0){
        extrusion(shape([[-.28,0],[.3,0],[.3,.52],[.22,.77],[.07,.79],[-.15,.61],[-.28,.50]]),
          .092,intWoodEdge,x+offset-.045,foot,z,Math.PI/2);
      }
    }
    box(intDark,x,foot+.105,z+.49,3.19,.067,.165);
  }
}

// Presbitério, mesa do altar, retábulo e ambão.
for(let i=0;i<3;i++){
  const top=foot+.15*(i+1), front=-23.72-i*.43;
  box(altarStone,0,(top+foot)/2,(front-28.58)/2,12.45-i*.46,top-foot,front+28.58);
  box(intTrim,0,top-.025,front-.03,12.48-i*.46,.056,.13);
}
const sanctuary=foot+.45;
box(intTrim,0,sanctuary+.12,-25.78,3.73,.24,1.57);
box(altarStone,0,sanctuary+.56,-25.78,2.88,.80,1.12);
box(intTrim,0,sanctuary+1.01,-25.78,3.82,.21,1.58);
box(cloth,0,sanctuary+1.133,-25.78,3.71,.035,1.50);
box(cloth,0,sanctuary+.98,-24.996,3.71,.26,.040);
box(intDark,0,sanctuary+2.57,-28.29,5.47,5.14,.29);
extrusion(shape([[-2.73,5.01],[2.73,5.01],[0,6.10]]),.29,intDark,0,sanctuary,-28.43);
box(intWoodEdge,0,sanctuary+.17,-28.06,5.83,.34,.46);
for(const s of [-1,1]){
  box(intWoodEdge,s*2.64,sanctuary+2.65,-28.04,.29,4.87,.28);
  box(brass,s*2.43,sanctuary+2.55,-27.86,.045,4.16,.049);
  rod(intWoodEdge,[0,sanctuary+6.12,-28.05],[s*2.90,sanctuary+5.01,-28.05],.21,.37);
  extrusion(shape(archOutline(.48,1.10)),.037,altarStone,s*4.82,sanctuary+1.94,-28.58);
  archBand(.49,1.11,.16,0,.13,intTrim,s*4.82,sanctuary+1.94,-28.57);
  box(intTrim,s*4.82,sanctuary+1.91,-28.42,1.31,.16,.42);
  box(brass,s*1.29,sanctuary+1.192,-25.87,.22,.075,.22);
  box(cloth,s*1.29,sanctuary+1.32,-25.87,.093,.20,.093);
}
archBand(1.72,2.73,.10,0,.105,brass,0,sanctuary+.55,-28.10);
cross(intWoodEdge,0,sanctuary+3.13,-27.90,2.62,1.74,.19);
cross(brass,0,sanctuary+3.13,-27.78,2.43,1.60,.038);
box(intDark,-4.40,sanctuary+.51,-24.92,.72,1.02,.59);
add(new THREE.BoxGeometry(.90,.12,.67),intWoodEdge,matrix(-4.40,sanctuary+1.075,-24.92,.22));
for(const z of [-5.7,-12.0,-18.2,-24.0]){
  rod(brass,[0,11.96,z],[0,7.75,z],.034);
  add(new THREE.ConeGeometry(.60,.38,20,1,true),brass,matrix(0,7.79,z));
  sphere(opal,0,7.59,z,.265);
}

// Praça. Vãos nos blocos de pavimento deixam os canteiros separados.
group='praca';
function rounded(x,z,w,l,r,n=9){
  const points=[];
  const cs=[[x+w/2-r,z+l/2-r,0],[x-w/2+r,z+l/2-r,1],[x-w/2+r,z-l/2+r,2],[x+w/2-r,z-l/2+r,3]];
  for(const [cx,cz,q] of cs)for(let j=0;j<=n;j++){
    const a=(q+j/n)*Math.PI/2;
    points.push([cx+r*Math.cos(a),cz+r*Math.sin(a)]);
  }
  return points;
}
function oval(x,z,w,l,n=64){return Array.from({length:n},(_,j)=>[x+w*.5*Math.cos(j/n*2*Math.PI),z+l*.5*Math.sin(j/n*2*Math.PI)]);}
function ground(outline,y,id,holes=[],depth=0){
  const convert=list=>list.map(([x,z])=>[x,-z]), s=shape(convert(outline));
  for(const hole of holes)s.holes.push(shape(convert(hole)));
  const g=depth?new THREE.ExtrudeGeometry(s,{depth,bevelEnabled:false}):new THREE.ShapeGeometry(s);
  add(g,id,matrix(0,y,0,-Math.PI/2));
}
function curb(outer,inner,top,height=.14){
  ground(outer,top-height,trim,[inner],height);
  ground(inner,top-.11,soil);
}
const beds=[];
function bed(x,z,w,l,r){
  beds.push([rounded(x,z,w,l,r),rounded(x,z,w-.42,l-.42,Math.max(.09,r-.21))]);
}
for(const s of [-1,1]){
  bed(s*13.1,15.9,10.4,11.9,1.35);
  bed(s*14.4,30.4,10.1,12.7,2.75);
  bed(s*14.9,47.0,9.8,11.7,2.8);
  bed(s*12.4,59.9,13.6,6.9,2.9);
}
bed(0,15.0,6.7,7.7,.47);
bed(0,25.1,6.7,8.3,.58);
bed(0,35.9,7.0,7.4,.92);
const central=oval(0,47.0,13.8,7.8);
const centralInside=oval(0,47.0,13.30,7.24);
const outside=rounded(0,34.1,43.5,68.4,3.45);
ground(outside,0,pave,[...beds.map(b=>b[0]),central],.10);
for(const b of beds)curb(b[0],b[1],.27);
curb(central,centralInside,.27);
ground(rounded(0,34.1,44.23,69.02,3.68),.018,lightPave,[outside],.09);
const apron=rounded(0,4.4,27.0,7.8,.69);
ground(apron,.105,stone,[],.145);
for(let j=0;j<6;j++){
  const y=.15+j*.161, depth=3.58-j*.48;
  box(stone,0,y/2,3.92+depth/2,24.7-j*.22,y+.02,depth);
}
box(lightPave,0,1.035,3.62,23.64,.17,1.24);

const balOuter=oval(0,5.05,7.25,2.80),balInner=oval(0,5.05,6.89,2.44);
ground(balOuter,.17,mosaic,[balInner],.53);
ground(oval(0,5.05,7.43,2.96),.67,trim,[oval(0,5.05,6.73,2.28)],.09);
for(let j=0;j<=29;j++){
  const a=j*Math.PI/29;
  const x=3.54*Math.cos(a),z=5.05+1.31*Math.sin(a);
  add(new THREE.LatheGeometry([[.11,0],[.11,.1],[.072,.15],[.065,.26],[.105,.36],[.101,.45],[.065,.57],[.085,.64]].map(([r,y])=>new THREE.Vector2(r,y)),9),trim,matrix(x,.73,z));
}
const arcOuter=Array.from({length:43},(_,i)=>[3.69*Math.cos(i*Math.PI/42),5.05+1.46*Math.sin(i*Math.PI/42)]);
const arcInner=Array.from({length:43},(_,i)=>[3.40*Math.cos((42-i)*Math.PI/42),5.05+1.16*Math.sin((42-i)*Math.PI/42)]);
ground([...arcOuter,...arcInner],1.37,trim,[],.115);

// Origem no patamar da igreja. O passeio começa a cair depois da escadaria.
const anguloPraca = Number(process.argv[2] ?? 5);
if (!Number.isFinite(anguloPraca) || anguloPraca < 0 || anguloPraca > 15) {
  throw new Error('Informe uma inclinação em graus entre 0 e 15.');
}
const inicioDescida = 8.5;
const declive = Math.tan(THREE.MathUtils.degToRad(anguloPraca));
for (const [key, batch] of batches) {
  if (batch.group !== 'praca' || declive === 0) continue;
  const tilted = {...batch, p:[], n:[], uv:[]};
  for (let i=0; i<batch.p.length/3; i+=3) {
    const vertices = [i,i+1,i+2].map(j=>[
      ...batch.p.slice(j*3,j*3+3), ...batch.n.slice(j*3,j*3+3),
      ...batch.uv.slice(j*2,j*2+2)
    ]);
    for (const descendo of [false,true]) {
      const inside = v=>descendo?v[2]>=inicioDescida:v[2]<inicioDescida;
      const polygon = [];
      for (let j=0; j<3; j++) {
        const a=vertices[j], b=vertices[(j+1)%3];
        if (inside(a)) polygon.push(a);
        if (inside(a)!==inside(b)) {
          const t=(inicioDescida-a[2])/(b[2]-a[2]);
          const boundary=a.map((v,k)=>mix(v,b[k],t));
          boundary[2]=inicioDescida;
          polygon.push(boundary);
        }
      }
      for (let j=1; j<polygon.length-1; j++) {
        const triangle=[polygon[0],polygon[j],polygon[j+1]];
        const a=new THREE.Vector3(...triangle[0].slice(0,3));
        const b=new THREE.Vector3(...triangle[1].slice(0,3)).sub(a);
        const c=new THREE.Vector3(...triangle[2].slice(0,3)).sub(a);
        if (b.cross(c).lengthSq()<1e-12) continue;
        for (const [x,y,z,nx,ny,nz,u,v] of triangle) {
          const normal=new THREE.Vector3(nx,ny,nz+(descendo?declive*ny:0)).normalize();
          tilted.p.push(x,y-(descendo?declive*(z-inicioDescida):0),z);
          tilted.n.push(...normal.toArray());
          tilted.uv.push(u,v);
        }
      }
    }
  }
  batches.set(key,tilted);
}

function encode(filename,groups){
  const d={asset:{version:'2.0',generator:'NEON COAST · Praça de Mandirituba'},scene:0,scenes:[{nodes:[]}],
    nodes:[],meshes:[],materials:[],textures:[],images:[],samplers:[{magFilter:9729,minFilter:9987,wrapS:10497,wrapT:10497}],buffers:[{byteLength:0}],bufferViews:[],accessors:[]};
  const pieces=[],matMap=new Map();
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
    const m=materials[id],pbr={metallicFactor:m.metalness,roughnessFactor:m.maps?1:m.roughness};
    const entry={name:m.name,pbrMetallicRoughness:pbr};
    if(id===opal)entry.emissiveFactor=[.37,.23,.10];
    function tex(b){
      const view=push(b);
      d.images.push({bufferView:view,mimeType:'image/png'});
      d.textures.push({sampler:0,source:d.images.length-1});
      return d.textures.length-1;
    }
    if(m.maps){
      pbr.baseColorTexture={index:tex(m.maps[0])};
      entry.normalTexture={index:tex(m.maps[1]),scale:m.normalScale};
      pbr.metallicRoughnessTexture={index:tex(m.maps[2])};
    }else{
      const s=x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;};
      pbr.baseColorFactor=[...m.rgb.map(s),1];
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
encode('igreja-mandirituba',['igreja','interior']);
encode('interior-mandirituba',['interior']);
encode('calcamento-mandirituba',['praca']);
encode('igreja-e-praca-mandirituba',['igreja','interior','praca']);
module.exports={batches,materials};


