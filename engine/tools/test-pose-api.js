'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),assert=require('assert');
(async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'neon-pose-test-')),api=require('../app/engine-api')({root:temp,engine:path.resolve(__dirname,'..')}),server=http.createServer((req,res)=>{if(!api(req,res)){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port+'/__engine/';
 const post=p=>fetch(base+'save-pose',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)}).then(r=>r.json());
 try{
  const pose={version:1,id:'pose_test',name:'Empunhadura',rig:'test',bones:{rhand:{pos:[0,0,0],rot:[0,0,0,1],scale:[1,1,1]}},sets:{mao:['rhand']}};
  assert((await post(pose)).ok);assert.deepStrictEqual((await fetch(base+'poses').then(r=>r.json())).poses,[pose]);pose.name='Atualizada';assert((await post(pose)).ok);assert(fs.existsSync(path.join(temp,'data','.backup','poses','pose_test.json.bak')));
  assert(!(await post({...pose,id:'../outside'})).ok);pose.bones.rhand.rot=[0,0,0,0];assert(!(await post(pose)).ok);
  console.log('Pose API: salvar, listar, conjuntos, backup e validação OK');
 }finally{await new Promise(r=>server.close(r));if(path.dirname(temp)!==path.resolve(os.tmpdir())||!path.basename(temp).startsWith('neon-pose-test-'))throw Error('Invalid temp path');fs.rmSync(temp,{recursive:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
