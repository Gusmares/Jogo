/* Matemática de curvas independente do renderer. Tempos em segundos. */
(function(root){
 'use strict';
 const modes=['constant','linear','bezier','hermite','easeIn','easeOut','easeInOut'];
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
 function validate(data,duration){
  if(!data||!data.channels||typeof data.channels!=='object'||Array.isArray(data.channels)||Object.keys(data.channels).length>256)throw Error('Curvas inválidas');
  const out={rotation:data.rotation==='quaternion'?'quaternion':'euler',channels:{}};
  for(const [id,c]of Object.entries(data.channels)){
   if(!/^(b\d{1,4}:(pos|rot|scale):[xyz]|p[a-zA-Z][a-zA-Z0-9_]{0,47}|i(lhand|rhand|lfoot|rfoot))$/.test(id))throw Error('Canal de curva inválido');
   if(!c||!Array.isArray(c.keys)||!c.keys.length||c.keys.length>600)throw Error('Curva precisa de 1 a 600 chaves');
   const v={extrapolation:c.extrapolation||'constant',noise:c.noise||{amplitude:0,frequency:1,seed:0},keys:[]};
   if(!['constant','linear','cycle','cycleOffset'].includes(v.extrapolation))throw Error('Extrapolação inválida');
   for(const f of ['amplitude','frequency','seed'])if(!Number.isFinite(v.noise[f])||Math.abs(v.noise[f])>10000)throw Error('Ruído inválido');
   let last=-1;
   for(const k of c.keys){if(!Number.isFinite(k.t)||!Number.isFinite(k.v)||k.t<0||k.t>duration||k.t<=last||Math.abs(k.v)>1e6||!modes.includes(k.mode)||!['auto','free','aligned'].includes(k.tangent))throw Error('Chave de curva inválida');last=k.t;
    const n={t:k.t,v:k.v,mode:k.mode,tangent:k.tangent,weighted:!!k.weighted};
    for(const h of ['in','out']){if(!Array.isArray(k[h])||k[h].length!==2||!k[h].every(Number.isFinite)||k[h][0]<.000001||k[h][0]>120||Math.abs(k[h][1])>1e6)throw Error('Handle inválido');n[h]=k[h].slice();}v.keys.push(n);
   }out.channels[id]=v;
  }return out;
 }
 function slope(c,i){const a=c.keys[Math.max(0,i-1)],b=c.keys[Math.min(c.keys.length-1,i+1)];return b.t===a.t?0:(b.v-a.v)/(b.t-a.t);}
 function handle(c,i,side,span){const k=c.keys[i],h=k[side],dt=k.weighted?Math.min(h[0],span*.499999):span/3;return [dt,k.tangent==='auto'?slope(c,i)*dt:h[1]/h[0]*dt];}
 function ease(mode,u){return mode==='constant'?0:mode==='easeIn'?u*u:mode==='easeOut'?1-(1-u)*(1-u):mode==='easeInOut'?u*u*(3-2*u):u;}
 function cubic(a,b,c,d,u){const v=1-u;return v*v*v*a+3*v*v*u*b+3*v*u*u*c+u*u*u*d;}
 function evaluate(c,time,noNoise=false){
  const ks=c.keys,a=ks[0],z=ks[ks.length-1];let t=time,offset=0,value;
  if(ks.length===1)value=a.v;
  else{
   if((t<a.t||t>z.t)&&(c.extrapolation==='cycle'||c.extrapolation==='cycleOffset')){const span=z.t-a.t,n=Math.floor((t-a.t)/span);t=a.t+((t-a.t)%span+span)%span;if(c.extrapolation==='cycleOffset')offset=n*(z.v-a.v);}
   if(t<a.t||t>z.t){const i=t<a.t?0:ks.length-1,k=ks[i];value=k.v;if(c.extrapolation==='linear'){const side=i===0?'in':'out',m=k.tangent==='auto'?slope(c,i):k[side][1]/k[side][0];value+=(t-k.t)*m;}}
   else if(t===z.t)value=z.v;
   else{let i=0;while(i<ks.length-2&&ks[i+1].t<=t)i++;const k=ks[i],n=ks[i+1],h=n.t-k.t,u=(t-k.t)/h;
    if(k.mode==='bezier'){const o=handle(c,i,'out',h),p=handle(c,i+1,'in',h);let lo=0,hi=1;for(let j=0;j<35;j++){const m=(lo+hi)/2;if(cubic(k.t,k.t+o[0],n.t-p[0],n.t,m)<t)lo=m;else hi=m;}value=cubic(k.v,k.v+o[1],n.v-p[1],n.v,(lo+hi)/2);}
    else if(k.mode==='hermite'){const o=handle(c,i,'out',h),p=handle(c,i+1,'in',h),m0=o[1]/o[0],m1=p[1]/p[0];value=(2*u**3-3*u*u+1)*k.v+(u**3-2*u*u+u)*h*m0+(-2*u**3+3*u*u)*n.v+(u**3-u*u)*h*m1;}
    else value=k.v+(n.v-k.v)*ease(k.mode,u);
   }
  }
  const noise=c.noise||{},x=time*(noise.frequency||0),cell=Math.floor(x),u=x-cell,s=u*u*(3-2*u),hash=n=>{const v=Math.sin(n*127.1+(noise.seed||0)*311.7)*43758.5453;return (v-Math.floor(v))*2-1;};
  return value+offset+(!noNoise&&(noise.amplitude||0)?noise.amplitude*(hash(cell)*(1-s)+hash(cell+1)*s):0);
 }
 function derivative(c,t,order=1){const h=.0001;return order===1?(evaluate(c,t+h)-evaluate(c,t-h))/(2*h):(evaluate(c,t+h)-2*evaluate(c,t)+evaluate(c,t-h))/(h*h);}
 function key(t,v){return {t,v,mode:'linear',tangent:'auto',weighted:false,in:[.1,0],out:[.1,0]};}
 function unwrap(c){for(let i=1;i<c.keys.length;i++){const prev=c.keys[i-1].v,k=c.keys[i];k.v=prev+((k.v-prev+180)%360+360)%360-180;}}
 function reduce(c,tolerance){const reference=JSON.parse(JSON.stringify(c));for(let i=c.keys.length-2;i>0;i--){const removed=c.keys.splice(i,1)[0];let valid=true;for(let j=0;j<=512;j++){const t=reference.keys[0].t+(reference.keys.at(-1).t-reference.keys[0].t)*j/512;if(Math.abs(evaluate(c,t)-evaluate(reference,t))>tolerance){valid=false;break;}}if(!valid)c.keys.splice(i,0,removed);}}
 const api={validate,evaluate,derivative,key,handle,ease,unwrap,reduce,modes};if(typeof module!=='undefined')module.exports=api;else root.CurveModel=api;
})(globalThis);
