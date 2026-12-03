/* Operações de keyframes compartilhadas por todos os canais. */
'use strict';
const AK={clipboard:[],set:'rot,pos,scale',record:null};
const akValidateBase=globalThis.animValidate;
globalThis.animValidate=function(doc){const r=akValidateBase(doc);if(!r.ok)return r;try{if(doc.keyframes)r.data.keyframes=keyframeValidate(doc.keyframes,r.data.duration);return r;}catch(e){return {ok:false,erro:e.message};}};
function akExtra(d=AE.doc){return d.keyframes||(d.keyframes={properties:{},visibility:[]});}
function akMapExtra(fn,cut=false){if(!AE.doc.keyframes)return;for(const tr of akTracks().filter(x=>x.field==='property'||x.field==='visibility')){const out=[];for(const k of tr.tr){const t=AE_R6(fn(k[0]));if(!cut||t<=aeDur())aeInsert(out,[t,k[1]]);}tr.tr.splice(0,tr.tr.length,...out);}}
function akTracks(d=AE.doc){
  if(!d)return [];const out=[];
  for(const [id,b] of Object.entries(d.bones))for(const f of ['rot','pos','scale'])if(b[f])out.push({rk:'c'+id+':'+f,tr:b[f],id,field:f});
  for(const e of d.ik)out.push({rk:'i'+e.chain,tr:e.weight,field:'weight'});
  if(d.keyframes){for(const [name,tr]of Object.entries(d.keyframes.properties))out.push({rk:'p'+name,tr,field:'property'});out.push({rk:'v',tr:d.keyframes.visibility,field:'visibility'});}return out;
}
function akSelected(d=AE.doc){const out=[];for(const tr of akTracks(d))for(const k of tr.tr)if(AE.selKeys.has(tr.rk+'|'+aeTk(k[0]))||(tr.id&&AE.selKeys.has('b'+tr.id+'|'+aeTk(k[0]))))out.push({...tr,key:k});return out;}
function akCommit(fn){if(!AE.doc)return false;const before=JSON.stringify(AE.doc);try{fn();atGuard(before);const v=animValidate(AE.doc);if(!v.ok)throw new Error(v.erro);const after=AE.doc;AE.doc=JSON.parse(before);aeChange(()=>AE.doc=after);return true;}catch(e){AE.doc=JSON.parse(before);aeRefreshAll();edToast(e.message,4000);return false;}}
function akLocked(tr){return tr.id&&atLocked(tr.id,tr.field);}
function akSelectBone(){AE.selKeys.clear();if(AE.sel>=0)for(const tr of akTracks())if(tr.id===String(aeBid(AE.sel)))for(const k of tr.tr)AE.selKeys.add(tr.rk+'|'+aeTk(k[0]));AE.tl.dirty=true;}
function akCopy(cut=false){const items=akSelected();if(!items.length){edToast('Selecione keyframes na timeline.');return;}const start=Math.min(...items.map(x=>x.key[0]));AK.clipboard=items.map(x=>({rk:x.rk,field:x.field,key:[x.key[0]-start,...x.key.slice(1)],ik:x.field==='weight'?JSON.parse(JSON.stringify(AE.doc.ik.find(e=>'i'+e.chain===x.rk))):null}));if(cut)akDelete();}
function akDelete(){akCommit(()=>{for(const tr of akTracks()){if(akLocked(tr))continue;const keys=akSelected().filter(x=>x.rk===tr.rk).map(x=>x.key);for(let i=tr.tr.length-1;i>=0;i--)if(keys.includes(tr.tr[i]))tr.tr.splice(i,1);if(!tr.tr.length){if(tr.field==='rot'){const i=aeIdx(+tr.id);tr.tr.push([0,...aeA().ap.restQ[i].toArray()]);}else if(tr.field==='weight')tr.tr.push([0,0]);else if(tr.id)delete AE.doc.bones[tr.id][tr.field];}}});AE.selKeys.clear();}
function akDestination(item){let tr=akTracks().find(t=>t.rk===item.rk);if(tr)return tr;if(item.rk[0]==='c'){const [id,f]=item.rk.slice(1).split(':');if(aeIdx(+id)<0)return null;const b=aeEnsureBone(+id,0);if(!b)throw new Error('Limite de ossos');if(!b.rot.length)b.rot.push([0,...aeA().ap.restQ[aeIdx(+id)].toArray()]);b[f]=[];}else if(item.rk[0]==='p')akExtra().properties[item.rk.slice(1)]=[];else if(item.rk==='v')akExtra();else if(item.rk[0]==='i'&&item.ik)AE.doc.ik.push({...JSON.parse(JSON.stringify(item.ik)),weight:[]});return akTracks().find(t=>t.rk===item.rk);}
function akPaste(){if(!AK.clipboard.length)return;const sel=[];akCommit(()=>{for(const item of AK.clipboard){const tr=akDestination(item);if(!tr||akLocked(tr))continue;const t=AE_R6(AE.t+item.key[0]);if(t>aeDur())throw new Error('A colagem ultrapassa o fim do clipe.');aeInsert(tr.tr,[t,...item.key.slice(1)]);sel.push(tr.rk+'|'+aeTk(t));}});AE.selKeys=new Set(sel);}
function akTime(fn,duplicate=false){const items=akSelected().filter(x=>!akLocked(x));if(!items.length)return;const jobs=items.map(x=>({...x,time:AE_R6(fn(x.key[0]))}));if(jobs.some(x=>!Number.isFinite(x.time)||x.time<0||x.time>aeDur())){edToast('Os keyframes precisam ficar dentro do clipe.');return;}akCommit(()=>{if(!duplicate)for(const x of items){const i=x.tr.indexOf(x.key);if(i>=0)x.tr.splice(i,1);}for(const x of jobs)aeInsert(x.tr,[x.time,...x.key.slice(1)]);});AE.selKeys=new Set(jobs.map(x=>x.rk+'|'+aeTk(x.time)));AE.tl.dirty=true;}
function akReverse(){const items=akSelected();if(items.length){const ts=items.map(x=>x.key[0]),sum=Math.min(...ts)+Math.max(...ts);akTime(t=>sum-t);}}
function akNumeric(values){const items=akSelected().filter(x=>!akLocked(x));if(!items.length)return;akCommit(()=>{for(const x of items){if(values.length!==x.key.length-1)throw new Error('Selecione canais com o mesmo número de componentes.');let v=values.slice();if(x.field==='rot'){const q=new THREE.Quaternion().fromArray(v);if(q.lengthSq()<.001)throw new Error('Quaternio nulo');v=q.normalize().toArray();}x.key.splice(1,x.key.length-1,...v);}});}
function akInsert(){if(!AE.doc||AE.sel<0)return;return akCommit(()=>{const a=aeA(),i=AE.sel,id=aeBid(i),t=AE_R6(AE.t),b=aeEnsureBone(id,t);if(!b)throw new Error('Limite de ossos');if(!b.rot.length)b.rot.push([0,...a.ap.restQ[i].toArray()]);for(const f of AK.set.split(',')){if(atLocked(id,f))continue;if(f==='rot')aeSetRot(id,t,a.bones[i].quaternion);else if(f==='pos')aeSetPos(id,t,a.bones[i].position.toArray());else if(f==='scale'){b.scale=b.scale||[];aeInsert(b.scale,[t,...a.bones[i].scale.toArray()]);}}});}
function akProperty(name,value){akCommit(()=>{const tr=akExtra().properties[name]||(akExtra().properties[name]=[]);aeInsert(tr,[AE_R6(AE.t),value]);});}
function akVisibility(value){akCommit(()=>aeInsert(akExtra().visibility,[AE_R6(AE.t),value?1:0]));}
function akSample(tr,t,discrete=false){if(!tr.length)return undefined;if(discrete){let v=tr[0][1];for(const k of tr){if(k[0]>t)break;v=k[1];}return v;}return aeWeightAt(tr,t);}
function akApply(actor,doc,t){const extra=doc&&doc.keyframes;actor.group.visible=!extra||!extra.visibility.length||!!akSample(extra.visibility,t,true);actor.group.userData.animationProperties={};if(extra)for(const [name,tr]of Object.entries(extra.properties))actor.group.userData.animationProperties[name]=akSample(tr,t);}
function akReduce(tolerance=.0001){if(!Number.isFinite(tolerance)||tolerance<0)return;akCommit(()=>{for(const tr of akTracks()){if(akLocked(tr))continue;for(let i=tr.tr.length-2;i>0;i--){const a=tr.tr[i-1],b=tr.tr[i],c=tr.tr[i+1];let equal=false;if(tr.field==='visibility')equal=a[1]===b[1];else if(tr.field==='rot'){const q=new THREE.Quaternion().fromArray(a,1).slerp(new THREE.Quaternion().fromArray(c,1),(b[0]-a[0])/(c[0]-a[0]));equal=q.angleTo(new THREE.Quaternion().fromArray(b,1))<=tolerance;}else equal=b.slice(1).every((v,j)=>Math.abs(v-(a[j+1]+(c[j+1]-a[j+1])*(b[0]-a[0])/(c[0]-a[0])))<=tolerance);if(equal)tr.tr.splice(i,1);}}});}
function akMirror(){const items=akSelected().filter(x=>x.id),jobs=[];for(const x of items){const i=aeIdx(+x.id),j=AE.mirIdx[i];if(j===undefined)continue;let v=x.key.slice(1);if(x.field==='rot')v=aeMirrorPose(aeLocalPose(x.key[0]))[j].toArray();if(x.field==='pos')v[0]*=-1;jobs.push({rk:'c'+aeBid(j)+':'+x.field,field:x.field,key:[x.key[0],...v]});}akCommit(()=>{for(const x of jobs){const tr=akDestination(x);if(tr&&!akLocked(tr))aeInsert(tr.tr,x.key);}});}
function akBake(){
 if(!AE.doc)return;const count=Math.ceil(aeDur()*aeFps());
 if(count+1>600){edToast('Bake excede 600 chaves por canal; reduza FPS ou duração.');return;}
 const t=AE.t,a=aeA();const ok=akCommit(()=>{
  if(akTracks().some(akLocked))throw new Error('Desbloqueie as tracks antes do bake completo.');
  aeSync();const bones={};a.info.forEach(b=>bones[b.id]={rot:[],pos:[],scale:[]});
  for(let f=0;f<=count;f++){const time=AE_R6(Math.min(aeDur(),f/aeFps()));aePoseAt(time);avApplyScale(a,AE.doc,time);a.bones.forEach((b,i)=>{const tr=bones[a.info[i].id];tr.rot.push([time,...b.quaternion.toArray()]);tr.pos.push([time,...b.position.toArray()]);tr.scale.push([time,...b.scale.toArray()]);});}
  AE.doc.bones=bones;AE.doc.ik=[];AE.doc.base=null;delete AE.doc.curves;delete AE.doc.nla;
 });if(ok){AE.compose='none';AE.apKey='';}aeSync();aePoseAt(t);avApplyScale(a,AE.doc,t);
}
function akRecordToggle(){if(AK.record){const r=AK.record;AK.record=null;AE.playing=false;AE.pend=null;if(r.id===AE.doc?.id){AE.undo=r.undo;AE.undo.push(r.before);AE.redo=[];aeTrimHist();aeChanged();aeRefreshAll();}if(AK.recordButton)AK.recordButton.textContent='● Gravar';return;}if(!AE.doc||AE.sel<0)return;AK.record={id:AE.doc.id,before:JSON.stringify(AE.doc),undo:AE.undo.slice(),acc:0};AE.playing=false;if(AK.recordButton)AK.recordButton.textContent='■ Parar gravação';edToast('Gravando o osso selecionado. Ajuste a pose; clique em Gravar novamente para parar.');}
function akRecordTick(dt){if(!AK.record)return;if(!AE.on||!AE.doc||AK.record.id!==AE.doc.id){akRecordToggle();return;}AK.record.acc+=dt;const step=1/aeFps();while(AK.record&&AK.record.acc>=step){AK.record.acc-=step;AE.t=Math.min(aeDur(),AE_R6(AE.t+step));const ok=akInsert();if(!ok||AE.t>=aeDur())akRecordToggle();}}
const akRowsBase=aeTlBuildRows;aeTlBuildRows=function(){const rows=akRowsBase();if(AE.doc&&AE.doc.keyframes)for(const tr of akTracks().filter(x=>x.rk[0]==='p'||x.rk==='v'))rows.push({k:'extra',rk:tr.rk,label:tr.rk==='v'?'Visibilidade':tr.rk.slice(1)});return rows;};
const akTimesBase=aeRowTimes;aeRowTimes=function(row){return row.k==='extra'?(akTracks().find(t=>t.rk===row.rk)?.tr||[]).map(k=>k[0]):akTimesBase(row);};
const akXformBase=aeXformKeys;aeXformKeys=function(snap,list,fn,dup){
 akXformBase(snap,list,fn,dup);const sourceTracks=akTracks(JSON.parse(snap));
 for(const target of akTracks().filter(x=>x.field==='property'||x.field==='visibility')){
  const source=sourceTracks.find(x=>x.rk===target.rk),selected=list.filter(x=>x.k+x.id===target.rk);if(!source||!selected.length)continue;
  const keys=source.tr.filter(k=>selected.some(x=>Math.abs(k[0]-x.t)<AE_EPS));const out=source.tr.filter(k=>dup||!keys.includes(k)).map(k=>k.slice());
  for(const k of keys){const t=AE_R6(Math.max(0,Math.min(aeDur(),fn(k[0]))));aeInsert(out,[t,k[1]]);AE.selKeys.add(target.rk+'|'+aeTk(t));}target.tr.splice(0,target.tr.length,...out);
 }
};
const akRangeBase=atSelectRange;atSelectRange=function(){akRangeBase();const [lo,hi]=atMeta().range;for(const tr of akTracks().filter(x=>!x.id))for(const k of tr.tr)if(k[0]>=lo&&k[0]<=hi)AE.selKeys.add(tr.rk+'|'+aeTk(k[0]));};
const akSnapBase=atSnap;atSnap=function(t){if(!AE.snap||AT.snap!=='keys')return akSnapBase(t);let best=Infinity;for(const tr of akTracks())for(const k of tr.tr)if(Math.abs(k[0]-t)<Math.abs(best-t))best=k[0];return Number.isFinite(best)&&Math.abs(best-t)*AE.tl.pps<=12?best:t;};
const akOnBase=aeSetOn;aeSetOn=function(v,force){if(!v&&AK.record)akRecordToggle();return akOnBase(v,force);};
const akUseBase=aeUseDoc;aeUseDoc=function(data,notice){if(AK.record)akRecordToggle();return akUseBase(data,notice);};
const akDeleteBase=aeDeleteKeys;aeDeleteKeys=function(){if(akSelected().length)akDelete();else akDeleteBase();};
const akFrameBase=aeFrame;aeFrame=function(dt){akRecordTick(dt);akFrameBase(dt);};
const akApplyBase=avApplyScale;avApplyScale=function(actor,doc,t){akApplyBase(actor,doc,t);if(!SE.on)akApply(actor,doc,t);};
const akKeyBase=aeKey;aeKey=function(e){if(!SE.on&&!edTyping(e)&&(e.ctrlKey||e.metaKey)&&['KeyC','KeyX','KeyV'].includes(e.code)){e.preventDefault();e.stopImmediatePropagation();if(e.code==='KeyV')akPaste();else akCopy(e.code==='KeyX');return true;}if(!SE.on&&!edTyping(e)&&e.code==='KeyI'&&!e.shiftKey){e.preventDefault();akInsert();return true;}return akKeyBase(e);};
function akInit(){if(AK.root||!AT.root)return;const root=document.createElement('details'),sum=document.createElement('summary'),box=document.createElement('div');sum.textContent='Keyframes';box.className='at-section';root.append(sum,box);AT.root.append(root);AK.root=root;
 const button=(text,fn)=>{const b=document.createElement('button');b.textContent=text;b.onclick=fn;box.append(b);return b;};
 const ask=(text,initial,fn)=>{const v=prompt(text,initial);if(v!==null&&v.trim()&&Number.isFinite(+v))fn(+v);};
 const sets=document.createElement('select');sets.title='Keying Set';for(const [value,label]of [['rot,pos,scale','LocRotScale'],['rot','Rotação'],['pos','Posição'],['scale','Escala'],['rot,pos','LocRot']])sets.add(new Option(label,value));sets.onchange=()=>AK.set=sets.value;box.append(sets);
 button('＋ Chave',akInsert);button('Excluir',akDelete);button('Copiar',()=>akCopy());button('Recortar',()=>akCopy(true));button('Colar',akPaste);button('Duplicar',()=>akTime(t=>t+1/aeFps(),true));button('Todas do osso',akSelectBone);
 button('Valores…',()=>{const item=akSelected()[0];if(!item){edToast('Selecione keyframes.');return;}const v=prompt('Componentes separados por vírgula. Rotação: quaternion X,Y,Z,W.',item.key.slice(1).join(','));if(v!==null)akNumeric(v.split(',').map(Number));});
 button('Offset…',()=>ask('Offset temporal em segundos','0.1',v=>akTime(t=>t+v)));button('Escalar tempo…',()=>ask('Fator em torno do cursor (ex.: 0.5 ou 2)','2',v=>{if(v>0)akTime(t=>AE.t+(t-AE.t)*v);}));button('Inverter',akReverse);button('Espelhar',akMirror);
 button('Reduzir chaves…',()=>ask('Tolerância (rotação em radianos)','0.0001',akReduce));button('Bake Animation',akBake);AK.recordButton=button('● Gravar',akRecordToggle);
 button('Propriedade…',()=>{const name=prompt('Nome da propriedade numérica:','intensidade');if(name)ask('Valor','1',v=>akProperty(name,v));});button('Visível',()=>akVisibility(true));button('Oculto',()=>akVisibility(false));button('Influência IK…',()=>ask('Influência da cadeia IK selecionada (0–1)','1',v=>{if(!aeIkEntry(AE.ikSel))aeIkToggle(AE.ikSel,true);aeIkWeightHere(AE.ikSel,v);}));
}
const akInitBase=atInit;atInit=function(){akInitBase();akInit();};
