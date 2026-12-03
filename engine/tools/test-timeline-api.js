'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-timeline-test-'));
  const api = require('../app/engine-api')({root:temp, engine:path.resolve(__dirname,'..')});
  const server = http.createServer((req,res) => { if (!api(req,res)) { res.writeHead(404); res.end(); } });
  await new Promise(r => server.listen(0,'127.0.0.1',r));
  const base = 'http://127.0.0.1:'+server.address().port+'/__engine/';
  const post = (route,body) => fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
  try {
    const bytes = Buffer.from('audio fixture'), audio = await post('timeline-audio',{data:bytes.toString('base64')});
    assert(audio.ok); assert(fs.readFileSync(path.join(temp,'data','timeline-audio',audio.file)).equals(bytes));
    assert.strictEqual((await post('timeline-audio',{data:bytes.toString('base64')})).file,audio.file);
    assert(!(await post('timeline-audio',{data:'../invalid'})).ok);
    const doc = {version:1,id:'timeline_test',name:'Teste',duration:2,fps:30,loop:true,base:null,bones:{24:{rot:[[0,0,0,0,1],[2,0,0,0,1]]}},ik:[],events:[],timeline:{markers:[{t:1,name:'Contato'}],tracks:{'24:rot':{lock:true,solo:true,group:'Mãos'}},range:[.5,1.5],audio:{file:audio.file,name:'Referência',offset:.1,volume:.7}}};
    doc.keyframes={properties:{intensidade:[[0,1],[2,3]]},visibility:[[0,1],[1,0]]};
    const CM=require('../editor/curve-model');doc.curves={rotation:'euler',channels:{'b24:rot:x':{keys:[CM.key(0,0),CM.key(2,90)],extrapolation:'cycle',noise:{amplitude:0,frequency:1,seed:0}}}};
    doc.controlRig={version:1,controls:[{id:'target',name:'Alvo',space:'world',pos:[0,0,0],rot:[0,0,0,1],shape:'sphere',size:.1}],nodes:[{id:'copy',name:'Copiar',type:'copyPosition',bone:24,target:'target',after:[],weight:[[0,1]],enabled:true}]};
    assert((await post('save-anim',{anim:doc})).ok);
    const loaded = (await fetch(base+'anim?id=timeline_test').then(r=>r.json())).anim;
    assert.deepStrictEqual(loaded.timeline,require('../editor/timeline-model').timelineValidate(doc.timeline,2));
    assert.deepStrictEqual(loaded.keyframes,doc.keyframes);
    assert.deepStrictEqual(loaded.curves,doc.curves);
    assert.deepStrictEqual(loaded.controlRig,doc.controlRig);
    doc.controlRig.nodes[0].after=['copy'];assert(!(await post('save-anim',{anim:doc})).ok);doc.controlRig.nodes[0].after=[];
    doc.keyframes.visibility[0][1]=2;assert(!(await post('save-anim',{anim:doc})).ok);doc.keyframes.visibility[0][1]=1;
    doc.timeline.markers[0].t=3; assert(!(await post('save-anim',{anim:doc})).ok);
    doc.timeline.markers[0].t=1; doc.timeline.audio.file='../outside'; assert(!(await post('save-anim',{anim:doc})).ok);
    console.log('Timeline API: áudio, deduplicação, salvar/reabrir e validação OK');
  } finally {
    await new Promise(r=>server.close(r));
    if (path.dirname(temp)!==path.resolve(os.tmpdir()) || !path.basename(temp).startsWith('neon-timeline-test-')) throw new Error('Invalid temporary path');
    fs.rmSync(temp,{recursive:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
