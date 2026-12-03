(async()=>{
 const checks=[],check=(n,v)=>{if(!v)throw Error(n);checks.push(n);};aeSetOn(true);for(let i=0;i<150&&!AE.ready;i++)await new Promise(r=>setTimeout(r,200));check('ator pronto',AE.ready);
 const a=aeA(),i=a.info.findIndex(b=>b.name==='rhand'),id=a.info[i].id,q=a.ap.restQ[i].toArray();aeUseDoc({version:1,id:'curve_test',name:'Curvas',duration:2,fps:30,loop:true,base:null,bones:{[id]:{rot:[[0,...q],[2,...q]],pos:[[0,0,0,0],[2,2,0,0]],scale:[[0,1,1,1],[2,2,2,2]]}},ik:[],events:[]});AE.playing=false;
 check('interface carregada',!!CG.root&&!!CG.cv);CG.id='b'+id+':pos:x';CG.selected=0;cgEdit((c,k)=>k.mode='easeIn');check('curva editada',AE.doc.curves.channels[CG.id].keys[0].mode==='easeIn');check('prévia compilada',Math.abs(cgCompile(AE.doc).bones[id].pos[60][1]-.5)<.001);aeSync();aePoseAt(1);check('pose no viewport: '+a.bones[i].position.x+' '+AE.err,Math.abs(a.bones[i].position.x-.5)<.001);
 const v=animValidate(AE.doc);check('curvas preservadas',v.ok&&v.data.curves.channels[CG.id]);aeUndo();check('undo curva',!AE.doc.curves);aeRedo();check('redo curva',!!AE.doc.curves);
 CG.on=true;CG.cv.style.display='block';cgFit();cgDraw();check('gráfico desenhado',CG.hits.length>=2);
 CG.id='b'+id+':rot:z';cgEdit((c,k)=>{k.v=179;c.keys[1].v=-179;CurveModel.unwrap(c);});check('Euler contínuo',AE.doc.curves.channels[CG.id].keys[1].v===181);cgEdit(()=>AE.doc.curves.rotation='quaternion');check('quaternion unitário',Math.abs(cgRotation(id,1,AE.doc).length()-1)<1e-8);
 CG.id='b'+id+':pos:x';cgBake();check('bake de curvas',!AE.doc.curves&&AE.doc.bones[id].pos.length===121);aeUndo();check('undo bake',!!AE.doc.curves);check('validação final',animValidate(AE.doc).ok);
 AE.dirty=false;aeSetOn(false,true);return{ok:true,checks};
})();
