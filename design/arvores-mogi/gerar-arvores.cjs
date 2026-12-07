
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
    if(style==='palm'){
      const ring=Math.max(0,Math.cos(2*Math.PI*(v*11+noise(u*8,v*8,8)*.20)))**19;
      shade-=ring*36; height-=ring*.27;
    }
    if(style==='leaf'){
      const vein=Math.exp(-Math.abs(u-.5)*50);
      const fibers=noise(u*64,v*8,64)-.5;
      shade+=vein*19+fibers*14; height+=vein*.10+fibers*.06;
    }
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



let group, state;
const tau=Math.PI*2;
const vec=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
function random(a=0,b=1){
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return mix(a,b,state/4294967296);
}
const bark=material('Casca de árvore',[106,87,69],.92,0,'wood',1.6,.54);
const palmBark=material('Estipe do jerivá · cicatrizes foliares',[130,120,101],.91,0,'palm',1.42,.53);
const twig=material('Ramos finos',[115,97,74],.86);
const stalk=material('Ráquis do jerivá',[94,113,65],.82);
const dead=material('Folíolos secos',[150,121,72],.94);
const crown=material('Bases foliares do jerivá',[106,98,60],.91);
const diffuse=mapSurface([228,228,228],'leaf',.81);
const palettes=new Map();
function leafMaterial(color,name){
  const key=color.join(',');
  if(!palettes.has(key)){
    const id=material(name,color,1);
    Object.assign(materials[id],{maps:diffuse.maps,pixels:diffuse.pixels,flat:false,
      tinted:true,doubleSided:true,normalScale:.35});
    palettes.set(key,id);
  }
  return palettes.get(key);
}
const fronds=[[65,90,48],[79,106,53],[95,120,60],[111,131,70]].map(c=>leafMaterial(c,'Jerivá · folíolos'));
materials[dead].doubleSided=true;

function submit(id,p,n,uv){
  const key=group+' '+id;
  if(!batches.has(key))batches.set(key,{group,id,p:[],n:[],uv:[]});
  const b=batches.get(key);
  for(const v of p)b.p.push(v.x,v.y,v.z);
  for(const v of n)b.n.push(v.x,v.y,v.z);
  b.uv.push(...uv);
}
function tube(id,points,radii,sides=8){
  const rings=points.map((p,j)=>{
    const direction=points[Math.min(j+1,points.length-1)].clone().sub(points[Math.max(0,j-1)]).normalize();
    const guide=Math.abs(direction.y)>.93?vec(1,0,0):vec(0,1,0);
    const right=vec().crossVectors(direction,guide).normalize(), up=vec().crossVectors(direction,right);
    return Array.from({length:sides+1},(_,k)=>{
      const a=tau*k/sides;
      const n=right.clone().multiplyScalar(Math.cos(a)).addScaledVector(up,Math.sin(a));
      const wobble=1+.05*Math.sin(a*3)+.027*Math.cos(a*5+j*.7);
      return {n,p:p.clone().addScaledVector(n,radii[j]*wobble)};
    });
  });
  let length=0;
  for(let j=1;j<points.length;j++){
    const end=length+points[j].distanceTo(points[j-1]);
    for(let k=0;k<sides;k++){
      const a=rings[j-1][k],b=rings[j-1][k+1],c=rings[j][k],d=rings[j][k+1],u=k/sides,v=(k+1)/sides;
      submit(id,[a.p,b.p,c.p,b.p,d.p,c.p],[a.n,b.n,c.n,b.n,d.n,c.n],
        [u,length/1.4,v,length/1.4,u,end/1.4,v,length/1.4,v,end/1.4,u,end/1.4]);
    }
    length=end;
  }
}
function ribbon(id,base,direction,side,length,width,bend,segments=4){
  const normal=vec().crossVectors(direction,side).normalize();
  const widths=[.08,.64,1,.72,0], rows=[];
  for(let j=0;j<=segments;j++){
    const t=j/segments, at=t*4,k=Math.min(3,Math.floor(at)),w=width*.5*mix(widths[k],widths[k+1],at-k);
    const p=base.clone().addScaledVector(direction,length*t).addScaledVector(normal,bend*t*t);
    rows.push([p.clone().addScaledVector(side,-w),p.clone().addScaledVector(normal,w*.22),p.clone().addScaledVector(side,w)]);
  }
  const tri=(a,b,c,ua,ub,uc)=>{
    const n=vec().crossVectors(b.clone().sub(a),c.clone().sub(a));
    if(n.lengthSq()<1e-13)return;
    n.normalize();submit(id,[a,b,c],[n,n,n],[...ua,...ub,...uc]);
  };
  for(let j=0;j<segments;j++)for(let k=0;k<2;k++){
    const a=rows[j][k],b=rows[j][k+1],c=rows[j+1][k],d=rows[j+1][k+1];
    const u=k*.5,v=(k+1)*.5,t=j/segments,s=(j+1)/segments;
    tri(a,c,b,[u,t],[u,s],[v,t]);
    tri(b,c,d,[v,t],[u,s],[v,s]);
  }
}
function palm(height,frondLength,trunkRadius,num,lean){
  const trunk=t=>vec(lean*t*t,height*t,.16*t*t);
  const points=Array.from({length:28},(_,i)=>trunk(i/27));
  tube(palmBark,points,points.map((_,i)=>trunkRadius*(.92+.37*Math.exp(-i*.52)+.052*Math.sin(i*.61))),14);
  const p=trunk(1);
  tube(crown,[p.clone().add(vec(0,-.34,0)),p.clone(),p.clone().add(vec(0,.55,0))],
    [trunkRadius*1.01,trunkRadius*1.30,trunkRadius*.60],11);
  for(let j=0;j<num;j++){
    const a=j*2.39996+random(-.13,.13), dir=vec(Math.cos(a),0,Math.sin(a)),side=vec(-dir.z,0,dir.x);
    const high=j%4===0, old=j%6===1;
    const L=frondLength*random(.78,1.12)*(high?.87:1);
    const rise=high?random(1.45,2.35):old?random(.35,.67):random(.78,1.35);
    const fall=high?random(.72,1.2):old?random(1.22,1.72):random(.76,1.40);
    const base=p.clone().add(vec(dir.x*.10,random(-.13,.22),dir.z*.10));
    const rachis=t=>base.clone().addScaledVector(dir,L*t).addScaledVector(side,.15*Math.sin(t*2.4+j)*t)
      .add(vec(0,rise*Math.sin(t*1.84)-fall*t*t,0));
    const shaft=Array.from({length:14},(_,i)=>rachis(i/13));
    tube(stalk,shaft,shaft.map((_,i)=>mix(.038,.003,i/13)),5);
    for(let k=0;k<30;k++)for(const sign of [-1,1]){
      const t=.09+k*.029+random(-.008,.009), pt=rachis(t);
      const fan=vec().addScaledVector(dir,mix(.35,.83,t))
        .addScaledVector(side,sign*random(.67,1.16)).add(vec(0,random(-.48,.17)-t*.22,0)).normalize();
      const across=vec().crossVectors(fan,vec(0,1,0)).normalize();
      const max=Math.sin(Math.PI*Math.min(.99,t+.115))**.72;
      const length=L*.31*max*random(.78,1.23), width=length*random(.100,.166);
      const color=old&&k>16&&random()>.61?dead:fronds[Math.floor(random(0,fronds.length))];
      ribbon(color,pt,fan,across,length,width,random(-.17,-.033)*length,4);
    }
  }
}
function unit(){
  const a=random(0,tau),y=random(-1,1),r=Math.sqrt(1-y*y);
  return vec(Math.cos(a)*r,y,Math.sin(a)*r);
}
function flower(id,center,r,normal){
  const a=vec().crossVectors(normal,Math.abs(normal.y)>.92?vec(1,0,0):vec(0,1,0)).normalize();
  const b=vec().crossVectors(normal,a);
  const phase=random(0,tau);
  for(let j=0;j<5;j++){
    const angle=phase+j*tau/5, x=a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b,Math.sin(angle));
    const y=vec().crossVectors(normal,x);
    const root=center, mid=center.clone().addScaledVector(x,r*.59).addScaledVector(normal,r*.15);
    const tip=center.clone().addScaledVector(x,r).addScaledVector(normal,r*.27);
    const l=mid.clone().addScaledVector(y,r*.31),q=mid.clone().addScaledVector(y,-r*.31);
    submit(id,[root,mid,l,mid,tip,l,root,q,mid,mid,q,tip],Array(12).fill(normal),
      [.5,0,.5,.5,0,.68,.5,.5,.5,1,0,.68,.5,0,1,.68,.5,.5,.5,.5,1,.68,.5,1]);
  }
}
function canopy(opts){
  const {h,radius,trunkRadius,green,blooms,flowerCover}=opts;
  const leaves=green.map(c=>leafMaterial(c,'Copa · folhas'));
  const flowers=blooms.map(c=>leafMaterial(c,'Copa · flores'));
  const trunk=t=>vec(.23*Math.sin(t*2.4)*t,h*t,-.13*t*t);
  const knots=[0,.09,.22,.34,.47,.57,.70,.83].map(trunk);
  tube(bark,knots,[1.44,1.08,1,.94,.85,.74,.54,.29].map(k=>k*trunkRadius),13);
  const lobes=[];
  for(let j=0;j<9;j++){
    const a=j*2.39996+random(-.22,.22),rad=vec(Math.cos(a),0,Math.sin(a)),side=vec(-rad.z,0,rad.x);
    const tier=j<6;
    const start=trunk(tier?random(.26,.45):random(.49,.66));
    const end=rad.clone().multiplyScalar(radius*(tier?random(.61,.90):random(.25,.54)))
      .add(vec(0,h*(tier?random(.67,.86):random(.85,.99)),0));
    const middle=start.clone().lerp(end,.53).add(vec(0,.21,0));
    const bend=middle.clone().addScaledVector(side,random(-.25,.28));
    const width=trunkRadius*random(.27,.49);
    tube(bark,[start,bend,end],[width,width*.74,width*.18],7);
    for(let f=0;f<3;f++){
      const d=end.clone().addScaledVector(side,(f-1)*radius*.25+random(-.12,.12))
        .addScaledVector(rad,random(-.11,.29)*radius).add(vec(0,random(-.37,.47),0));
      const root=bend.clone().lerp(end,.48+f*.12);
      tube(twig,[root,root.clone().lerp(d,.62).add(vec(0,random(.06,.29),0)),d],
        [width*.41,width*.22,.012],5);
      lobes.push({p:d,rad:radius*random(.26,.42),vertical:random(.82,1.19),j});
    }
  }
  for(const {p,rad,vertical} of lobes){
    const n=opts.count??41;
    for(let j=0;j<n;j++){
      const d=unit();
      const dist=rad*random(.24,1)**.58;
      const pt=p.clone().add(vec(d.x*dist,d.y*dist*vertical,d.z*dist));
      const isFlower=flowers.length&&random()<flowerCover*(d.y<-.25?.68:1);
      if(isFlower){
        flower(flowers[Math.floor(random(0,flowers.length))],pt,random(.093,.19)*opts.leafScale,
          unit().add(vec(0,.72,0)).normalize());
      }else{
        const dir=vec(d.x,random(-.68,.46),d.z).normalize();
        const side=vec().crossVectors(dir,vec(0,1,0)).normalize().applyAxisAngle(dir,random(-.6,.6));
        const length=random(.28,.53)*opts.leafScale;
        const id=leaves[Math.floor(random(0,leaves.length))];
        ribbon(id,pt,dir,side,length,length*opts.leafWidth,random(-.064,-.009),3);
        if(opts.compound){
          ribbon(id,pt.clone().addScaledVector(dir,length*.32),dir.clone().addScaledVector(side,-.7).normalize(),
            side,length*.67,length*.32,-.016,3);
        }
      }
    }
  }
}
const species=[
 ['jeriva-alto','Jerivá alto',3022,()=>palm(9.65,3.82,.23,20,.37)],
 ['jeriva-jovem','Jerivá jovem',9517,()=>palm(4.79,2.68,.172,15,-.33)],
 ['ipe-amarelo','Ipê-amarelo em flor',1189,()=>canopy({h:7.38,radius:2.83,trunkRadius:.185,
  green:[[100,119,56],[125,134,72]],blooms:[[235,178,42],[255,197,58],[247,210,93]],flowerCover:.85,leafScale:1.22,leafWidth:.36,count:43})],
 ['quaresmeira','Quaresmeira em flor',2150,()=>canopy({h:8.98,radius:3.13,trunkRadius:.22,
  green:[[57,87,46],[78,108,57],[100,123,67]],blooms:[[139,82,155],[168,103,183],[189,127,198]],flowerCover:.47,leafScale:1.21,leafWidth:.62,count:52})],
 ['manaca-da-serra','Manacá-da-serra em flor',7734,()=>canopy({h:5.50,radius:2.13,trunkRadius:.148,
  green:[[66,96,49],[88,110,60],[106,128,72]],blooms:[[226,218,207],[223,161,194],[176,112,172]],flowerCover:.53,leafScale:1.19,leafWidth:.62,count:47})],
 ['sibipiruna','Sibipiruna com copa verde',6301,()=>canopy({h:9.52,radius:3.98,trunkRadius:.269,
  green:[[64,99,53],[80,114,61],[101,132,73],[117,140,84]],blooms:[],flowerCover:0,leafScale:1.13,leafWidth:.53,compound:true,count:55})]
];

function encode(filename,groups){
  const d={asset:{version:'2.0',generator:'NEON COAST · Árvores de Mogi'},scene:0,scenes:[{nodes:[]}],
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
    if(m.doubleSided)entry.doubleSided=true; if(m.flat){entry.alphaMode="MASK";entry.alphaCutoff=.45;}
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
const models=[];
for(const [file,label,seed,make] of species){
  group=file;
  state=seed;
  make();
  const parts=[...batches.values()].filter(b=>b.group===group);
  const bounds=new THREE.Box3();
  for(const b of parts)for(let j=0;j<b.p.length;j+=3)
    bounds.expandByPoint(vec(b.p[j],b.p[j+1],b.p[j+2]));
  for(const b of parts)for(let j=1;j<b.p.length;j+=3)b.p[j]-=bounds.min.y;
  models.push({file,label,height:bounds.max.y-bounds.min.y,triangles:parts.reduce((sum,b)=>sum+b.p.length/9,0)});
  encode(file,[group]);
}
module.exports={batches,materials,models};
console.table(models);
