(async()=>{
 const checks=[],check=(n,v)=>{if(!v)throw Error(n);checks.push(n);};aeSetOn(true);for(let i=0;i<150&&!AE.ready;i++)await new Promise(r=>setTimeout(r,200));check('ator pronto',AE.ready);
 const a=aeA(),index=a.index.rhand,id=a.info[index].id,q=a.ap.restQ[index].toArray();
 aeUseDoc({version:1,id:'nla_test',name:'NLA teste',duration:2,fps:10,loop:false,base:null,bones:{[id]:{rot:[[0,...q]],pos:[[0,0,0,0],[2,2,0,0]]}},ik:[],events:[]});AE.playing=false;AE.compose='none';AE.gameArm=false;
 try{check('painel carregado',!!NL.root);nlCreate();await nlAdd('@base');check('strip criado',nlLayer().strips.length===1);const source=JSON.stringify(nlData().sources);nlEdit(()=>nlLayer().mode='additive');aeSync();aePoseAt(1,true);avApplyScale(a,AE.doc,1);check('additive no viewport',Math.abs(a.bones[index].position.x-2)<.001);
 nlMask('selected');nlMask('all');nlEdit(()=>nlLayer().locked=true);nlRemove();check('lock protege exclusão',nlData().layers.length===1);nlEdit(()=>nlLayer().locked=false,true);
 NL.strip=nlLayer().strips[0].id;AE.t=0;await nlAdd('@base');nlCrossfade(.2);check('crossfade',nlLayer().strips[1].start===1.8);check('fontes preservadas',Object.values(JSON.parse(source))[0].duration===Object.values(nlData().sources)[0].duration);
 nlCreate();await nlAdd('@sequence');check('subsequência',!!nlData().sources[nlStrip().source].nla);nlMove(-1);check('reordenação',nlData().layers[0].id===NL.layer);nlRemove();
 nlToggle();nlDraw();check('canvas NLA',NL.cv.width>0);nlBake(true);check('mesclar',nlData().layers.length===1&&nlLayer().name==='Composição mesclada');nlBake(false);check('bake sem dupla aplicação',!AE.doc.nla&&animValidate(AE.doc).ok);aeUndo();check('undo recupera camadas',!!AE.doc.nla);
 }finally{AE.dirty=false;aeSetOn(false,true);}return{ok:true,checks};
})();
