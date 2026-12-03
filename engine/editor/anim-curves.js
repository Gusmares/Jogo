/* Graph Editor: curvas próprias, prévia compilada e bake para tracks do runtime. */
'use strict';
const CG={on:false,id:'',selected:0,normalized:false,derivative:0,x0:0,x1:2,y0:-1,y1:1,drag:null};
const cgValidateBase=globalThis.animValidate;
globalThis.animValidate=function(doc){const r=cgValidateBase(doc);if(!r.ok)return r;try{if(doc.curves)r.data.curves=CurveModel.validate(doc.curves,r.data.duration);return r;}catch(e){return {ok:false,erro:e.message};}};
function cgChannels(doc=AE.doc){const out=[];if(!doc)return out;for(const [id,b]of Object.entries(doc.bones))for(const f of ['pos','rot','scale'])if(b[f])for(const axis of ['x','y','z'])out.push('b'+id+':'+f+':'+axis);for(const tr of akTracks(doc))if(tr.field==='property'||tr.field==='weight')out.push(tr.rk);return [...new Set(out.concat(Object.keys(doc.curves?.channels||{})))];}
function cgSource(id,doc=AE.doc){
 const keys=[];if(id[0]==='b'){const [bid,f,axis]=id.slice(1).split(':'),b=doc.bones[bid],n='xyz'.indexOf(axis);if(!b||!b[f])return null;
  for(const k of b[f]){const value=f==='rot'?new THREE.Euler().setFromQuaternion(new THREE.Quaternion().fromArray(k,1),'XYZ').toArray()[n]*180/Math.PI:k[n+1];keys.push(CurveModel.key(k[0],value));}
 }else{const tr=akTracks(doc).find(x=>x.rk===id);if(!tr)return null;tr.tr.forEach(k=>keys.push(CurveModel.key(k[0],k[1])));}
 return keys.length?{keys,extrapolation:'constant',noise:{amplitude:0,frequency:1,seed:0}}:null;
}
function cgCurve(id=CG.id,doc=AE.doc){return doc?.curves?.channels[id]||cgSource(id,doc);}
function cgEnsure(){if(!AE.doc)return null;AE.doc.curves=AE.doc.curves||{rotation:'euler',channels:{}};return AE.doc.curves.channels[CG.id]||(AE.doc.curves.channels[CG.id]=cgSource(CG.id));}
function cgLocked(){if(CG.id[0]!=='b')return false;const [id,f]=CG.id.slice(1).split(':');return atLocked(id,f);}
function cgEdit(fn){if(cgLocked()){edToast('Track bloqueada.');return false;}const ok=akCommit(()=>{const c=cgEnsure();if(!c)throw Error('Selecione um canal com keyframes.');fn(c,c.keys[CG.selected]);});CG.selected=Math.min(CG.selected,(cgCurve()?.keys.length||1)-1);cgRefresh();return ok;}
function cgValue(id,t,doc){const c=cgCurve(id,doc);return c?CurveModel.evaluate(c,t):0;}
function cgApplyOverlay(actor,doc,t){if(!doc?.curves)return;for(const [id,c]of Object.entries(doc.curves.channels))if(id.includes(':pos:')){const [bid,,axis]=id.slice(1).split(':'),i=actor.info.findIndex(b=>String(b.id)===bid);if(i>=0&&bid!=='0')actor.bones[i].position[axis]=Math.max(-20,Math.min(20,CurveModel.evaluate(c,t)));}actor.group.updateMatrixWorld(true);}
function cgRotation(bid,t,doc){
 const channels=doc.curves.channels,ids=['x','y','z'].map(a=>'b'+bid+':rot:'+a),qAt=time=>new THREE.Quaternion().setFromEuler(new THREE.Euler(...ids.map(id=>cgValue(id,time,doc)*Math.PI/180),'XYZ'));
 if(doc.curves.rotation!=='quaternion')return qAt(t);
 const times=[...new Set(ids.flatMap(id=>(cgCurve(id,doc)?.keys||[]).map(k=>k.t)))].sort((a,b)=>a-b);
 if(t<=times[0]||t>=times.at(-1))return qAt(t);let i=0;while(times[i+1]<=t)i++;
 const c=ids.map(id=>channels[id]).find(Boolean),key=c.keys.filter(k=>k.t<=t).at(-1)||c.keys[0],u=(t-times[i])/(times[i+1]-times[i]);return qAt(times[i]).slerp(qAt(times[i+1]),CurveModel.ease(key.mode,u));
}
function cgCompile(doc){
 if(!doc.curves||!Object.keys(doc.curves.channels).length)return doc;
 const out=JSON.parse(JSON.stringify(doc)),count=Math.min(599,Math.max(1,Math.ceil(doc.duration*Math.max(60,doc.fps)))),times=Array.from({length:count+1},(_,i)=>doc.duration*i/count),groups=new Set();
 for(const id of Object.keys(doc.curves.channels))if(id[0]==='b')groups.add(id.split(':').slice(0,2).join(':'));
 for(const group of groups){const [bid0,f]=group.split(':'),bid=bid0.slice(1);if(!out.bones[bid])continue;
  out.bones[bid][f]=times.map(t=>[t,...(f==='rot'?cgRotation(bid,t,doc).toArray():['x','y','z'].map((axis,n)=>{const id=group+':'+axis,v=doc.curves.channels[id]?cgValue(id,t,doc):aeSampleTr(doc.bones[bid][f],t,3)[n];return f==='scale'?Math.max(.01,Math.min(10,v)):Math.max(-20,Math.min(20,v));}))]);
 }
 for(const id of Object.keys(doc.curves.channels)){if(id[0]==='i'){const e=out.ik.find(x=>'i'+x.chain===id);if(e)e.weight=times.map(t=>[t,Math.max(0,Math.min(1,cgValue(id,t,doc)))]);}else if(id[0]==='p'){if(!out.keyframes)out.keyframes={properties:{},visibility:[]};out.keyframes.properties[id.slice(1)]=times.map(t=>[t,cgValue(id,t,doc)]);}}
 delete out.curves;return out;
}
const cgSetBase=globalThis.animEditSet;globalThis.animEditSet=function(doc){return cgSetBase(cgCompile(doc));};
const cgScaleBase=avApplyScale;avApplyScale=function(actor,doc,t){cgScaleBase(actor,doc,t);if(SE.on||!doc?.curves)return;for(const [id,c]of Object.entries(doc.curves.channels)){if(id.includes(':scale:')){const [bid,,axis]=id.slice(1).split(':'),i=actor.info.findIndex(b=>String(b.id)===bid);if(i>=0)actor.bones[i].scale[axis]=Math.max(.01,Math.min(10,CurveModel.evaluate(c,t)));}else if(id[0]==='p')actor.group.userData.animationProperties[id.slice(1)]=CurveModel.evaluate(c,t);}actor.group.updateMatrixWorld(true);};
function cgBake(){if(!AE.doc)return;akCommit(()=>{for(const id of Object.keys(AE.doc.curves?.channels||{}))if(id[0]==='b'){const [bid,f]=id.slice(1).split(':');if(atLocked(bid,f))throw Error('Desbloqueie as tracks antes do bake de curvas.');}AE.doc=cgCompile(AE.doc);});cgRefresh();}
function cgFit(){const c=cgCurve();if(!c)return;CG.x0=0;CG.x1=Math.max(.1,aeDur());const values=Array.from({length:201},(_,i)=>cgPlotValue(c,aeDur()*i/200)),lo=Math.min(...values),hi=Math.max(...values),pad=Math.max(.1,(hi-lo)*.15);CG.y0=lo-pad;CG.y1=hi+pad;cgDraw();}
function cgPlotValue(c,t){let v=CG.derivative?CurveModel.derivative(c,t,CG.derivative):CurveModel.evaluate(c,t);if(CG.normalized&&!CG.derivative){const a=Math.min(...c.keys.map(k=>k.v)),b=Math.max(...c.keys.map(k=>k.v));v=(v-a)/(b-a||1);}return v;}
function cgXY(t,v){const w=CG.cv.clientWidth,h=CG.cv.clientHeight;return [50+(t-CG.x0)/(CG.x1-CG.x0)*(w-65),h-25-(v-CG.y0)/(CG.y1-CG.y0)*(h-40)];}
function cgTV(x,y){const w=CG.cv.clientWidth,h=CG.cv.clientHeight;return [CG.x0+(x-50)/(w-65)*(CG.x1-CG.x0),CG.y0+(h-25-y)/(h-40)*(CG.y1-CG.y0)];}
function cgDraw(){
 if(!CG.on||!CG.cv)return;const cv=CG.cv,w=cv.clientWidth,h=cv.clientHeight,dpr=devicePixelRatio||1;if(w<70||h<45)return;if(cv.width!==Math.round(w*dpr)||cv.height!==Math.round(h*dpr)){cv.width=Math.round(w*dpr);cv.height=Math.round(h*dpr);}const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle='#1c2026';ctx.fillRect(0,0,w,h);ctx.font='10px Segoe UI';
 for(let i=0;i<=5;i++){const t=CG.x0+(CG.x1-CG.x0)*i/5,v=CG.y0+(CG.y1-CG.y0)*i/5,[x,y]=cgXY(t,v);ctx.strokeStyle='#343b44';ctx.beginPath();ctx.moveTo(x,5);ctx.lineTo(x,h-25);ctx.moveTo(50,y);ctx.lineTo(w,y);ctx.stroke();ctx.fillStyle='#aeb7c1';ctx.fillText(t.toFixed(2)+'s',x,h-8);ctx.fillText(v.toFixed(2),2,y);}
 const c=cgCurve();CG.hits=[];if(!c)return;ctx.save();ctx.beginPath();ctx.rect(50,0,w-50,h-25);ctx.clip();ctx.strokeStyle='#9cb5cb';ctx.lineWidth=1.8;ctx.beginPath();for(let x=50;x<w;x++){const t=cgTV(x,0)[0],[,y]=cgXY(t,cgPlotValue(c,t));if(x===50)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.stroke();
 if(!CG.normalized&&!CG.derivative)c.keys.forEach((k,i)=>{const [x,y]=cgXY(k.t,k.v);ctx.fillStyle=i===CG.selected?'#d4bd91':'#b4c4d2';ctx.fillRect(x-4,y-4,8,8);CG.hits.push({x,y,i,type:'key'});
  if(i===CG.selected){for(const side of ['in','out']){const neighbor=c.keys[i+(side==='in'?-1:1)];if(!neighbor)continue;const span=Math.abs(neighbor.t-k.t),handle=CurveModel.handle(c,i,side,span),sign=side==='in'?-1:1,[hx,hy]=cgXY(k.t+sign*handle[0],k.v+sign*handle[1]);ctx.strokeStyle='#a7987f';ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(hx,hy);ctx.stroke();ctx.fillStyle='#bca887';ctx.beginPath();ctx.arc(hx,hy,4,0,Math.PI*2);ctx.fill();CG.hits.push({x:hx,y:hy,i,type:side});}}
 });const [px]=cgXY(AE.t,0);ctx.strokeStyle='#c2ccd5';ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,h);ctx.stroke();ctx.restore();
 if(CG.readout)CG.readout.textContent='v '+CurveModel.derivative(c,AE.t).toFixed(3)+' · a '+CurveModel.derivative(c,AE.t,2).toFixed(3);
}
function cgRefresh(){if(!CG.select)return;const ids=cgChannels(),old=CG.id;if(!ids.includes(CG.id))CG.id=ids[0]||'';const signature=ids.join('|');if(CG.signature!==signature){CG.signature=signature;CG.select.replaceChildren(...ids.map(id=>new Option(id.replace(':rot:',':rotação °:').replace(':pos:',':posição:'),id)));}CG.select.value=CG.id;if(old!==CG.id)CG.selected=0;const c=cgCurve(),k=c?.keys[CG.selected];for(const [name,input]of Object.entries(CG.inputs||{}))if(document.activeElement!==input&&k){if(name==='mode'||name==='tangent')input.value=k[name];else if(name==='weighted')input.checked=k.weighted;else if(name==='t'||name==='v')input.value=k[name];}cgDraw();}
function cgInit(){
 if(CG.root||!AT.root)return;const root=document.createElement('details'),summary=document.createElement('summary'),bar=document.createElement('div');summary.textContent='Graph Editor';bar.className='at-section';root.append(summary,bar);AT.root.append(root);CG.root=root;CG.inputs={};
 const button=(name,fn)=>{const e=document.createElement('button');e.textContent=name;e.onclick=fn;bar.append(e);return e;};
 const select=(name,options,fn)=>{const e=document.createElement('select');e.title=name;e.setAttribute('aria-label',name);options.forEach(([v,n])=>e.add(new Option(n,v)));e.onchange=()=>fn(e.value);bar.append(e);return e;};
 const number=(name,value,fn)=>{const l=document.createElement('label'),e=document.createElement('input');l.textContent=name;e.type='number';e.step='.01';e.value=value;e.onchange=()=>{if(Number.isFinite(+e.value))fn(+e.value);};l.append(e);bar.append(l);return e;};
 button('Curvas / Dope Sheet',()=>{CG.on=!CG.on;CG.cv.style.display=CG.on?'block':'none';AE.tl.cv.style.visibility=CG.on?'hidden':'';cgRefresh();cgFit();});
 CG.select=select('Canal',[],v=>{CG.id=v;CG.selected=0;cgRefresh();cgFit();});
 CG.inputs.mode=select('Interpolação / preset',CurveModel.modes.map(v=>[v,v]),v=>cgEdit((c,k)=>k.mode=v));CG.inputs.tangent=select('Tangentes',[['auto','Automáticas'],['free','Livres'],['aligned','Alinhadas']],v=>cgEdit((c,k)=>k.tangent=v));
 const wl=document.createElement('label'),wc=document.createElement('input');wc.type='checkbox';wc.onchange=()=>cgEdit((c,k)=>k.weighted=wc.checked);wl.append(wc,'Ponderadas');bar.append(wl);CG.inputs.weighted=wc;
 CG.inputs.t=number('Tempo (s)',0,v=>cgEdit((c,k)=>{if(v<0||v>aeDur()||c.keys.some(x=>x!==k&&Math.abs(x.t-v)<.000001))throw Error('Tempo fora do clipe ou ocupado');k.t=v;c.keys.sort((a,b)=>a.t-b.t);CG.selected=c.keys.indexOf(k);}));CG.inputs.v=number('Valor',0,v=>cgEdit((c,k)=>k.v=v));
 button('＋ Chave',()=>cgEdit(c=>{const t=AE_R6(AE.t);if(!c.keys.some(k=>k.t===t)){c.keys.push(CurveModel.key(t,CurveModel.evaluate(c,t)));c.keys.sort((a,b)=>a.t-b.t);}CG.selected=c.keys.findIndex(k=>k.t===t);}));button('Excluir',()=>cgEdit(c=>{if(c.keys.length>1)c.keys.splice(CG.selected,1);}));
 button('Enquadrar',cgFit);button('Normalizar vista',()=>{CG.normalized=!CG.normalized;cgFit();});select('Visualizar',[['0','Valores'],['1','Velocidade'],['2','Aceleração']],v=>{CG.derivative=+v;cgFit();});
 select('Extrapolação',[['constant','Extrap.: constante'],['linear','Extrap.: linear'],['cycle','Cíclica'],['cycleOffset','Cíclica com offset']],v=>cgEdit(c=>c.extrapolation=v));
 select('Rotação',[['euler','Euler XYZ'],['quaternion','Quaternion · SLERP']],v=>cgEdit(()=>AE.doc.curves.rotation=v));
 let velocity=0,acceleration=0;number('Velocidade',0,v=>velocity=v);number('Aceleração',0,v=>acceleration=v);button('Aplicar v/a',()=>cgEdit((c,k)=>{const n=c.keys[CG.selected+1];if(!n)throw Error('Selecione uma chave com segmento seguinte');const h=n.t-k.t,m1=3*(n.v-k.v)/h-2*velocity-acceleration*h/2;k.mode='hermite';k.tangent=n.tangent='free';k.out=[h/3,velocity*h/3];n.in=[h/3,m1*h/3];}));
 number('Ruído amplitude',0,v=>cgEdit(c=>c.noise.amplitude=v));number('Ruído frequência',1,v=>cgEdit(c=>c.noise.frequency=v));number('Seed',0,v=>cgEdit(c=>c.noise.seed=v));
 button('Suavizar',()=>cgEdit(c=>{const vs=c.keys.map(k=>k.v);for(let i=1;i<vs.length-1;i++)c.keys[i].v=(vs[i-1]+2*vs[i]+vs[i+1])/4;}));button('Filtro Euler',()=>{if(!CG.id.includes(':rot:')){edToast('Selecione uma curva de rotação.');return;}cgEdit(CurveModel.unwrap);});
 button('Reduzir…',()=>{const v=prompt('Erro máximo na unidade da curva (verificação em 513 amostras):','0.01');if(v!==null&&Number.isFinite(+v)&&+v>=0)cgEdit(c=>CurveModel.reduce(c,+v));});button('Bake das curvas',cgBake);button('Remover override',()=>{akCommit(()=>{if(AE.doc.curves)delete AE.doc.curves.channels[CG.id];});cgRefresh();cgFit();});
 CG.readout=document.createElement('output');bar.append(CG.readout);const cv=document.createElement('canvas');CG.cv=cv;cv.id='cgCanvas';cv.style.display='none';document.getElementById('aeTlWrap').append(cv);new ResizeObserver(cgDraw).observe(cv);
 const point=e=>{const r=cv.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top];};
 cv.oncontextmenu=e=>e.preventDefault();cv.onpointerdown=e=>{const [x,y]=point(e);cv.setPointerCapture(e.pointerId);if(e.button===1||e.button===2){CG.drag={pan:true,x,y,bounds:[CG.x0,CG.x1,CG.y0,CG.y1]};return;}const hit=(CG.hits||[]).slice().reverse().find(p=>Math.hypot(x-p.x,y-p.y)<9);if(!hit){aeSetTime(cgTV(x,y)[0]);return;}CG.selected=hit.i;if(cgLocked())return;aeBegin();cgEnsure();CG.drag=hit;cgRefresh();};
 cv.onpointermove=e=>{const d=CG.drag;if(!d)return;const [x,y]=point(e);if(d.pan){const dx=(x-d.x)/(cv.clientWidth-65)*(d.bounds[1]-d.bounds[0]),dy=(y-d.y)/(cv.clientHeight-40)*(d.bounds[3]-d.bounds[2]);[CG.x0,CG.x1,CG.y0,CG.y1]=[d.bounds[0]-dx,d.bounds[1]-dx,d.bounds[2]+dy,d.bounds[3]+dy];cgDraw();return;}const c=cgEnsure(),k=c.keys[d.i],[t,v]=cgTV(x,y);if(d.type==='key'){k.t=Math.max(c.keys[d.i-1]?.t+.00001||0,Math.min(c.keys[d.i+1]?.t-.00001??aeDur(),aeDur(),Math.max(0,t)));k.v=Math.max(-1e6,Math.min(1e6,v));}else{const sign=d.type==='in'?-1:1,dt=Math.max(.000001,Math.min(120,sign*(t-k.t))),dv=Math.max(-1e6,Math.min(1e6,sign*(v-k.v)));k[d.type]=[dt,dv];k.weighted=true;if(k.tangent==='auto')k.tangent='free';if(k.tangent==='aligned'){const other=d.type==='in'?'out':'in';k[other][1]=Math.max(-1e6,Math.min(1e6,dv/dt*k[other][0]));}}AE.syncDirty=true;AE.tl.dirty=true;cgDraw();};
 const end=()=>{if(CG.drag&&!CG.drag.pan)aeEnd();CG.drag=null;cgRefresh();};cv.onpointerup=end;cv.onpointercancel=()=>{if(CG.drag&&!CG.drag.pan&&AE.pend){AE.doc=JSON.parse(AE.pend);AE.pend=null;AE.syncDirty=true;}CG.drag=null;cgRefresh();};cv.addEventListener('wheel',e=>{e.preventDefault();const factor=e.deltaY>0?1.15:1/1.15,[t,v]=cgTV(...point(e));if(e.shiftKey){CG.y0=v+(CG.y0-v)*factor;CG.y1=v+(CG.y1-v)*factor;}else{CG.x0=t+(CG.x0-t)*factor;CG.x1=t+(CG.x1-t)*factor;}cgDraw();},{passive:false});cgRefresh();
}
const cgInitBase=atInit;atInit=function(){cgInitBase();cgInit();};
const cgRefreshBase=aeRefreshAll;aeRefreshAll=function(){cgRefreshBase();cgRefresh();};
const cgFrameBase=aeFrame;aeFrame=function(dt){cgFrameBase(dt);if(CG.on)cgDraw();};
const cgMapBase=akMapExtra;akMapExtra=function(fn,cut=false){cgMapBase(fn,cut);if(!AE.doc.curves)return;for(const c of Object.values(AE.doc.curves.channels)){const value=CurveModel.evaluate(c,aeDur());const result=[];for(const key of c.keys){const old=key.t,t=AE_R6(fn(old));if(cut&&t>aeDur())continue;for(const side of ['in','out']){const sign=side==='in'?-1:1;key[side][0]=Math.max(.000001,Math.min(120,Math.abs(fn(old+sign*key[side][0])-t)));}key.t=t;const index=result.findIndex(k=>Math.abs(k.t-t)<.000001);if(index>=0)result[index]=key;else result.push(key);}if(!result.length)result.push(CurveModel.key(aeDur(),value));c.keys=result.sort((a,b)=>a.t-b.t);}};
