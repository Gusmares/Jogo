/* Canais adicionais do editor; propriedades numéricas e visibilidade discreta. */
(function(root) {
  'use strict';
  function keyframeValidate(value, duration) {
    if (!value || typeof value !== 'object') throw new Error('Keyframes inválidos');
    const out = {properties:{},visibility:[]};
    function track(a, discrete) {
      if (!Array.isArray(a) || a.length>600) throw new Error('Máximo de 600 chaves por canal');
      let last=-1;
      return a.map(k=>{if(!Array.isArray(k)||k.length!==2||!k.every(Number.isFinite)||k[0]<=last||k[0]<0||k[0]>duration||Math.abs(k[1])>1000000||(discrete&&k[1]!==0&&k[1]!==1))throw new Error('Canal de keyframes inválido');last=k[0];return k.slice();});
    }
    const props=value.properties||{}; if(Object.keys(props).length>64)throw new Error('Máximo de 64 propriedades');
    for(const [name,tr] of Object.entries(props)){if(!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name)||['constructor','prototype','__proto__'].includes(name))throw new Error('Nome de propriedade inválido');out.properties[name]=track(tr,false);}
    out.visibility=track(value.visibility||[],true);return out;
  }
  if(typeof module!=='undefined')module.exports={keyframeValidate};else root.keyframeValidate=keyframeValidate;
})(globalThis);
