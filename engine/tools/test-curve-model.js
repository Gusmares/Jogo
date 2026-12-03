'use strict';
const assert=require('assert'),C=require('../editor/curve-model');
const c={keys:[C.key(0,0),C.key(2,10)],extrapolation:'constant',noise:{amplitude:0,frequency:1,seed:3}},near=(a,b)=>assert(Math.abs(a-b)<.0001,`${a} != ${b}`);
near(C.evaluate(c,1),5);c.keys[0].mode='constant';near(C.evaluate(c,1),0);near(C.evaluate(c,2),10);
for(const mode of ['bezier','hermite']){c.keys[0].mode=mode;near(C.evaluate(c,1),5);near(C.derivative(c,1),5);}
c.keys[0].mode='easeIn';near(C.evaluate(c,1),2.5);c.keys[0].mode='easeOut';near(C.evaluate(c,1),7.5);c.keys[0].mode='easeInOut';near(C.evaluate(c,1),5);
c.keys[0].mode='linear';c.extrapolation='linear';near(C.evaluate(c,3),15);c.extrapolation='cycle';near(C.evaluate(c,3),5);c.extrapolation='cycleOffset';near(C.evaluate(c,3),15);
c.keys[0].mode='bezier';c.keys.forEach(k=>{k.tangent='free';k.weighted=true;});c.keys[0].out=[.8,0];c.keys[1].in=[.2,0];assert(Math.abs(C.evaluate(c,1)-5)>.1);
c.noise.amplitude=2;assert.strictEqual(C.evaluate(c,.6),C.evaluate(c,.6));assert.notStrictEqual(C.evaluate(c,.6),C.evaluate(c,.6,true));
const e={keys:[C.key(0,179),C.key(1,-179)]};C.unwrap(e);near(e.keys[1].v,181);
const r={keys:[C.key(0,0),C.key(1,1),C.key(2,2)],extrapolation:'constant'};C.reduce(r,.0001);assert.strictEqual(r.keys.length,2);
assert(C.validate({channels:{'b24:pos:x':c}},2));assert.throws(()=>C.validate({channels:{'b24:pos:x':{...c,keys:[C.key(3,1)]}}},2));
console.log('Curvas: interpolações, derivadas, ponderação, extrapolação, ciclos, ruído, Euler e redução OK');
