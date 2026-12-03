/* Solvers e contratos de Control Rig; Three r128, sem dependência do editor. */
(function(root){
 'use strict';
 let T=root.THREE; // O servidor usa só validate; os testes injetam Three sem dependência de runtime no pacote desktop.
 const types=['twoBone','fabrik','ccd','fullBody','lookAt','aim','parent','copyRotation','copyPosition','distance','stretch','limits'];
 const vec=a=>new T.Vector3().fromArray(a),quat=a=>new T.Quaternion().fromArray(a),wp=b=>b.getWorldPosition(new T.Vector3());
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 function order(nodes){const by=new Map(nodes.map(n=>[n.id,n])),done=new Set(),active=new Set(),out=[];function visit(n){if(active.has(n.id))throw Error('Ciclo no Control Rig');if(done.has(n.id))return;active.add(n.id);for(const id of n.after||[]){if(!by.has(id))throw Error('Conexão aponta para nó inexistente');visit(by.get(id));}active.delete(n.id);done.add(n.id);out.push(n);}nodes.forEach(visit);return out;}
 function validate(value,duration){
  const fail=m=>{throw Error('Control Rig: '+m);},num=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b,id=s=>typeof s==='string'&&/^[a-z][a-z0-9_]{0,47}$/.test(s)&&!['constructor','prototype','__proto__'].includes(s),bone=b=>Number.isInteger(b)&&b>=0&&b<=9999;
  const array=(v,n,max)=>Array.isArray(v)&&v.length===n&&v.every(x=>num(x,-max,max));
  if(!value||!Array.isArray(value.controls)||!Array.isArray(value.nodes)||value.controls.length>64||value.nodes.length>64)fail('até 64 controles e 64 nós');
  const out=JSON.parse(JSON.stringify(value)),seen=new Set(),controls=new Set();out.version=1;
  for(const c of out.controls){if(!id(c.id)||seen.has(c.id)||typeof c.name!=='string'||c.name.length>80||!array(c.pos,3,10000000)||!array(c.rot,4,1.001)||Math.hypot(...c.rot)<.5||!['world','actor','bone'].includes(c.space)||(c.space==='bone'&&!bone(c.bone))||!['sphere','box','ring'].includes(c.shape)||!num(c.size,.01,2))fail('controlador inválido');const norm=Math.hypot(...c.rot);c.rot=c.rot.map(v=>v/norm);seen.add(c.id);controls.add(c.id);if(c.ui&&!array(c.ui,2,10000))fail('posição de nó inválida');}
  for(const n of out.nodes){if(!id(n.id)||seen.has(n.id)||!types.includes(n.type)||typeof n.name!=='string'||n.name.length>80||!Array.isArray(n.after)||n.after.length>64||!n.after.every(id)||!Array.isArray(n.weight)||!n.weight.length||n.weight.length>600)fail('nó inválido');seen.add(n.id);let last=-1;for(const k of n.weight){if(!array(k,2,Math.max(duration,1))||k[0]<=last||!num(k[0],0,duration)||!num(k[1],0,1))fail('influência inválida');last=k[0];}
   if(n.ui&&!array(n.ui,2,10000))fail('posição de nó inválida');if(n.bone!==undefined&&!bone(n.bone))fail('osso inválido');if(n.source!==undefined&&!bone(n.source))fail('fonte inválida');if(n.target!==undefined&&!controls.has(n.target))fail('alvo inexistente');if(n.pole&&!controls.has(n.pole))fail('pole inexistente');
   const chain=c=>{if(!Array.isArray(c)||c.length<2||c.length>64||!c.every(bone)||new Set(c).size!==c.length)fail('cadeia inválida');};
   if(['twoBone','fabrik','ccd'].includes(n.type)){chain(n.chain);if(n.type==='twoBone'&&n.chain.length!==3)fail('Two Bone exige três articulações');if(!controls.has(n.target))fail('IK sem alvo');}
   if(n.type==='fullBody'){if(!bone(n.root)||!num(n.mobility,0,1)||!Array.isArray(n.effectors)||!n.effectors.length||n.effectors.length>16)fail('Full Body inválido');for(const e of n.effectors){chain(e.chain);if(!controls.has(e.target))fail('effector inválido');}}
   if(!['twoBone','fabrik','ccd','fullBody'].includes(n.type)&&!bone(n.bone))fail('constraint sem osso');
   if(['lookAt','aim','parent','copyRotation','copyPosition','distance','stretch'].includes(n.type)&&n.source===undefined&&!n.target)fail('constraint sem fonte');
   if(['lookAt','aim'].includes(n.type)&&(!array(n.axis,3,1)||Math.hypot(...n.axis)<.5))fail('eixo inválido');
   if(n.type==='distance'&&!num(n.distance,0,100))fail('distância inválida');if(n.type==='stretch'&&(!bone(n.child)||!num(n.maxStretch,1,10)))fail('stretch inválido');
   if(n.type==='limits'&&(!Array.isArray(n.limits)||n.limits.length!==3||!n.limits.every(x=>array(x,2,360)&&x[0]<=x[1])))fail('limites inválidos');
   if(n.offset&&(!array(n.offset.pos,3,10000)||!array(n.offset.rot,4,1.001)||Math.hypot(...n.offset.rot)<.5))fail('offset inválido');
   if(n.iterations!==undefined&&(!Number.isInteger(n.iterations)||!num(n.iterations,1,64)))fail('iterações inválidas');
  }order(out.nodes);return out;
 }
 function worldRotation(b,q){const parent=b.parent?b.parent.getWorldQuaternion(new T.Quaternion()):new T.Quaternion();b.quaternion.copy(parent.invert().multiply(q));b.updateWorldMatrix(false,true);}
 function worldPosition(b,p){b.position.copy(b.parent?b.parent.worldToLocal(p.clone()):p);b.updateWorldMatrix(false,true);}
 function turn(b,from,to){if(from.lengthSq()<1e-12||to.lengthSq()<1e-12)return;const delta=new T.Quaternion().setFromUnitVectors(from.normalize(),to.normalize());worldRotation(b,delta.multiply(b.getWorldQuaternion(new T.Quaternion())));}
 function limit(b,limits){if(!limits)return;const e=new T.Euler().setFromQuaternion(b.quaternion,'XYZ');['x','y','z'].forEach((a,i)=>e[a]=clamp(e[a],limits[i][0]*Math.PI/180,limits[i][1]*Math.PI/180));b.quaternion.setFromEuler(e);b.updateWorldMatrix(false,true);}
 function pole(chain,target){if(chain.length<3||!target)return;const r=wp(chain[0]),end=wp(chain.at(-1)),axis=end.clone().sub(r).normalize();if(axis.lengthSq()<.5)return;const current=wp(chain[1]).sub(r),desired=target.clone().sub(r);current.addScaledVector(axis,-current.dot(axis));desired.addScaledVector(axis,-desired.dot(axis));if(current.lengthSq()<1e-10||desired.lengthSq()<1e-10)return;current.normalize();desired.normalize();const angle=Math.atan2(axis.dot(current.clone().cross(desired)),clamp(current.dot(desired),-1,1)),q=new T.Quaternion().setFromAxisAngle(axis,angle);worldRotation(chain[0],q.multiply(chain[0].getWorldQuaternion(new T.Quaternion())));}
 function twoBone(chain,target,hint){const [a,b,c]=chain,r=wp(a),m=wp(b),end=wp(c),l1=r.distanceTo(m),l2=m.distanceTo(end);if(l1<1e-8||l2<1e-8)return;
  const direction=target.clone().sub(r),distance=direction.length();if(distance<1e-8)direction.copy(end).sub(r);if(direction.lengthSq()<1e-10)direction.set(1,0,0);direction.normalize();const d=clamp(distance,Math.abs(l1-l2)+1e-7,l1+l2-1e-7),x=(l1*l1-l2*l2+d*d)/(2*d),height=Math.sqrt(Math.max(0,l1*l1-x*x));
  let side=(hint||m).clone().sub(r);side.addScaledVector(direction,-side.dot(direction));if(side.lengthSq()<1e-10){side=new T.Vector3(0,1,0);if(Math.abs(side.dot(direction))>.95)side.set(0,0,1);side.addScaledVector(direction,-side.dot(direction));}side.normalize();const knee=r.clone().addScaledVector(direction,x).addScaledVector(side,height),tip=r.clone().addScaledVector(direction,d);
  turn(a,wp(b).sub(r),knee.clone().sub(r));turn(b,wp(c).sub(wp(b)),tip.sub(wp(b)));
 }
 function fabrik(chain,target,iterations=20){const points=chain.map(wp),lengths=points.slice(1).map((p,i)=>p.distanceTo(points[i])),root=points[0].clone(),total=lengths.reduce((a,b)=>a+b,0);if(total<1e-8)return;
  if(root.distanceTo(target)>=total){const dir=target.clone().sub(root).normalize();for(let i=1;i<points.length;i++)points[i].copy(points[i-1]).addScaledVector(dir,lengths[i-1]);}
  else for(let pass=0;pass<iterations;pass++){points.at(-1).copy(target);for(let i=points.length-2;i>=0;i--){const dir=points[i].clone().sub(points[i+1]).normalize();points[i].copy(points[i+1]).addScaledVector(dir,lengths[i]);}points[0].copy(root);for(let i=1;i<points.length;i++){const dir=points[i].clone().sub(points[i-1]).normalize();points[i].copy(points[i-1]).addScaledVector(dir,lengths[i-1]);}if(points.at(-1).distanceTo(target)<1e-5)break;}
  for(let i=0;i<chain.length-1;i++)turn(chain[i],wp(chain[i+1]).sub(wp(chain[i])),points[i+1].clone().sub(points[i]));
 }
 function ccd(chain,target,iterations=20,limits=new Map()){for(let pass=0;pass<iterations;pass++){for(let i=chain.length-2;i>=0;i--){const p=wp(chain[i]);turn(chain[i],wp(chain.at(-1)).sub(p),target.clone().sub(p));limit(chain[i],limits.get(chain[i]));}if(wp(chain.at(-1)).distanceTo(target)<1e-5)break;}}
 function weight(track,t){if(t<=track[0][0])return track[0][1];for(let i=1;i<track.length;i++)if(t<=track[i][0]){const a=track[i-1],b=track[i];return a[1]+(b[1]-a[1])*(t-a[0])/(b[0]-a[0]);}return track.at(-1)[1];}
 function frame(actor,c){actor.group.updateMatrixWorld(true);if(c.space==='actor')return actor.group.matrixWorld.clone();if(c.space==='bone'){const i=actor.info.findIndex(b=>b.id===c.bone);if(i<0)throw Error('Osso do espaço não encontrado');return actor.bones[i].matrixWorld.clone();}return new T.Matrix4();}
 function controlWorld(actor,c){const m=frame(actor,c).multiply(new T.Matrix4().compose(vec(c.pos),quat(c.rot),new T.Vector3(1,1,1))),p=new T.Vector3(),q=new T.Quaternion();m.decompose(p,q,new T.Vector3());return {pos:p,rot:q};}
 function switchSpace(actor,c,space,bone){const world=controlWorld(actor,c);c.space=space;if(space==='bone')c.bone=bone;else delete c.bone;const local=frame(actor,c).invert().multiply(new T.Matrix4().compose(world.pos,world.rot,new T.Vector3(1,1,1))),p=new T.Vector3(),q=new T.Quaternion();local.decompose(p,q,new T.Vector3());c.pos=p.toArray();c.rot=q.toArray();}
 function evaluate(actor,rig,t){
  if(!rig)return [];const bones=new Map(actor.info.map((b,i)=>[b.id,actor.bones[i]])),controls=new Map(rig.controls.map(c=>[c.id,c])),errors=[],limits=new Map();
  for(const n of rig.nodes)if(n.type==='limits'&&n.enabled!==false&&weight(n.weight,t)>0&&bones.has(n.bone))limits.set(bones.get(n.bone),n.limits);
  const chain=ids=>{const list=ids.map(id=>bones.get(id));if(list.some(b=>!b))throw Error('Osso de cadeia não encontrado');for(let i=1;i<list.length;i++)if(list[i].parent!==list[i-1])throw Error('Cadeia precisa de ossos consecutivos');return list;};
  for(const n of order(rig.nodes)){if(n.enabled===false)continue;const w=weight(n.weight,t);if(!w)continue;const snapshot=actor.bones.map(b=>({p:b.position.clone(),q:b.quaternion.clone(),s:b.scale.clone()}));try{
   actor.group.updateMatrixWorld(true);const target=n.target?controlWorld(actor,controls.get(n.target)):n.source!==undefined?{pos:wp(bones.get(n.source)),rot:bones.get(n.source).getWorldQuaternion(new T.Quaternion())}:null;
   if(['twoBone','fabrik','ccd'].includes(n.type)){const list=chain(n.chain),hint=n.pole?controlWorld(actor,controls.get(n.pole)).pos:null;if(n.type==='twoBone')twoBone(list,target.pos,hint);else if(n.type==='fabrik'){fabrik(list,target.pos,n.iterations||20);pole(list,hint);}else{ccd(list,target.pos,n.iterations||20,limits);pole(list,hint);}if(n.matchRotation)worldRotation(list.at(-1),target.rot);}
   else if(n.type==='fullBody'){const rootBone=bones.get(n.root);if(!rootBone)throw Error('Raiz não encontrada');const effects=n.effectors.map(e=>({list:chain(e.chain),goal:controlWorld(actor,controls.get(e.target))}));for(let pass=0;pass<(n.iterations||20);pass++){const delta=new T.Vector3();effects.forEach(e=>delta.add(e.goal.pos.clone().sub(wp(e.list.at(-1)))));delta.multiplyScalar(n.mobility/effects.length*.25);if(delta.length()>.1)delta.setLength(.1);worldPosition(rootBone,wp(rootBone).add(delta));for(const e of effects)ccd(e.list,e.goal.pos,2,limits);}for(const e of effects)worldRotation(e.list.at(-1),e.goal.rot);}
   else{const b=bones.get(n.bone);if(!b)throw Error('Osso não encontrado');if(n.type==='limits')limit(b,n.limits);
    else if(n.type==='lookAt'||n.type==='aim')turn(b,vec(n.axis).applyQuaternion(b.getWorldQuaternion(new T.Quaternion())),target.pos.clone().sub(wp(b)));
    else if(n.type==='distance'){let d=wp(b).sub(target.pos);if(d.lengthSq()<1e-10)d.set(1,0,0);worldPosition(b,target.pos.clone().add(d.setLength(n.distance)));}
    else if(n.type==='stretch'){const child=bones.get(n.child);if(!child||child.parent!==b)throw Error('Stretch exige filho direto');const len=wp(child).distanceTo(wp(b));if(len>1e-8)child.position.multiplyScalar(clamp(wp(b).distanceTo(target.pos)/len,1/n.maxStretch,n.maxStretch));}
    else{let p=target.pos.clone(),q=target.rot.clone();if(n.offset){p.add(vec(n.offset.pos).applyQuaternion(q));q.multiply(quat(n.offset.rot));}if(n.type==='parent'||n.type==='copyPosition')worldPosition(b,p);if(n.type==='parent'||n.type==='copyRotation')worldRotation(b,q);}
   }
   actor.bones.forEach((b,i)=>{const solved=b.quaternion.clone();b.position.lerpVectors(snapshot[i].p,b.position,w);b.quaternion.copy(snapshot[i].q).slerp(solved,w);b.scale.lerpVectors(snapshot[i].s,b.scale,w);});actor.group.updateMatrixWorld(true);
  }catch(e){actor.bones.forEach((b,i)=>{b.position.copy(snapshot[i].p);b.quaternion.copy(snapshot[i].q);b.scale.copy(snapshot[i].s);});actor.group.updateMatrixWorld(true);errors.push(n.name+': '+e.message);}}
  for(const [b,l]of limits)limit(b,l);return errors;
 }
 const api={validate,order,types,twoBone,fabrik,ccd,evaluate,controlWorld,switchSpace,worldPosition,worldRotation,weight,useThree:three=>T=three};if(typeof module!=='undefined')module.exports=api;else root.RigCore=api;
})(globalThis);
