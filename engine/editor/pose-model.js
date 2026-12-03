(function(root){
 'use strict';
 function validate(p){
  if(!p||!/^pose_[a-z0-9_-]{1,60}$/.test(p.id)||typeof p.name!=='string'||!p.name.trim()||p.name.length>80||typeof p.rig!=='string'||p.rig.length>32000)throw Error('Pose inválida');
  const out={version:1,id:p.id,name:p.name,rig:p.rig,bones:{},sets:{}};
  if(!p.bones||!Object.keys(p.bones).length||Object.keys(p.bones).length>64)throw Error('Pose precisa de 1 a 64 ossos');
  const safe=n=>typeof n==='string'&&n.length>0&&n.length<=80&&!['__proto__','constructor','prototype'].includes(n);
  for(const [name,b]of Object.entries(p.bones)){
   if(!safe(name))throw Error('Nome de osso inválido');const v={};
   for(const [f,n,max]of [['pos',3,20],['rot',4,1],['scale',3,10]]){const a=b[f];if(!Array.isArray(a)||a.length!==n||!a.every(x=>Number.isFinite(x)&&Math.abs(x)<=max)||(f==='scale'&&a.some(x=>x<.01)))throw Error('Transformação inválida: '+name);v[f]=a.slice();}
   const norm=Math.hypot(...v.rot);if(norm<.5)throw Error('Rotação nula');v.rot=v.rot.map(x=>x/norm);out.bones[name]=v;
  }
  if(Object.keys(p.sets||{}).length>64)throw Error('Muitos selection sets');
  for(const [name,bones]of Object.entries(p.sets||{})){if(!safe(name)||!Array.isArray(bones)||bones.length>64||!bones.every(n=>Object.hasOwn(out.bones,n)))throw Error('Selection set inválido');out.sets[name]=[...new Set(bones)];}
  return out;
 }
 if(typeof module!=='undefined')module.exports={validate};else root.PoseModel={validate};
})(globalThis);
