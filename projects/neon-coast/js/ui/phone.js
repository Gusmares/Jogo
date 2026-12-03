/* Celular Coast: lojas, garagem e entregas. A navegação pausa o mundo. */
'use strict';
const coastPhone={open:false,app:'home',item:null,kind:null,query:'',returnToMenu:false,preview:null,request:0,working:false};
const PHONE_ICONS={
  clothes:'M8 4 3 7l3 6 3-2v10h12V11l3 2 3-6-5-3c-2 4-12 4-14 0Z',
  dealer:'m4 12 3-7h16l3 7M3 12h24v10H3Zm4 10v3m16-3v3M7 16h3m10 0h3',
  garage:'M3 12 15 3l12 9M6 11v15h18V11M10 26V15h10v11m-10-7h10m-10 4h10',
  jobs:'M4 8h22v18H4Zm7 0V4h8v4M4 14h22M12 14v4h6v-4'
};
function phoneIcon(name){return '<svg viewBox="0 0 30 30" aria-hidden="true"><path d="'+PHONE_ICONS[name]+'"/></svg>';}
function phoneNode(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function phoneButton(label,cls,action){const el=phoneNode('button',cls,label);el.type='button';el.addEventListener('click',action);return el;}
function phoneMessage(message,error){$('phoneFeedback').textContent=message;$('phoneFeedback').classList.toggle('error',!!error);}
function openPhone(app='home'){
  if(!started||player.dead||player.trans||player.grabbedBy||player.stun>0||window.vehicleAccess?.active)return;
  if(!coastPhone.open)coastPhone.returnToMenu=paused;
  closeSelectionWheel(false);paused=true;coastPhone.open=true;
  Object.keys(keys).forEach(k=>keys[k]=false);dragging=false;weapons.trigger=false;weapons.fired=false;
  if(audio)audio.g.gain.setTargetAtTime(0,audio.ac.currentTime,.04);
  $('overlay').style.display='none';document.body.classList.remove('in-menu');document.body.classList.add('phone-open');
  $('phoneLayer').hidden=false;
  if(document.pointerLockElement)document.exitPointerLock();
  phoneNavigate(app);$('phoneClose').focus();
}
function closePhone(resume=!coastPhone.returnToMenu){
  coastPhone.open=false;coastPhone.request++;coastPhone.working=false;
  $('phoneLayer').hidden=true;document.body.classList.remove('phone-open');
  clearPhoneModel();
  if(resume)startGame();else showMenu('home');
}
function phoneNavigate(app){
  coastPhone.app=app;coastPhone.item=null;coastPhone.query='';coastPhone.request++;clearPhoneModel();
  phoneMessage('');renderPhone();$('phoneContent').scrollTop=0;
}
function phoneBack(){if(coastPhone.item)phoneNavigate(coastPhone.app);else if(coastPhone.app!=='home')phoneNavigate('home');else closePhone();}
function renderPhone(){
  const p=coastPhone,content=$('phoneContent');content.replaceChildren();
  const titles={home:['SEU DIA NA CIDADE','Coast.'],clothes:['VISTA SUA HISTÓRIA','Loja de roupas'],dealer:['SUA PRÓXIMA CONQUISTA','Concessionária'],garage:['SEUS VEÍCULOS','Garagem'],jobs:['CADA CORRIDA CONTA','Entregas']};
  $('phoneEyebrow').textContent=titles[p.app][0];$('phoneTitle').textContent=titles[p.app][1];
  $('phoneClock').textContent=clockStr();$('phoneBalance').textContent=cash(money);
  $('phoneSaveStatus').textContent=economy.saveError?'Não foi possível salvar':'Progresso salvo neste dispositivo';
  if(p.item){renderPhoneDetail(content);return;}
  if(p.app==='home'){
    const hero=phoneNode('div','phone-hero');hero.append(phoneNode('span','phone-tag','DO SEU JEITO'),phoneNode('h3','','Seu próximo passo começa aqui.'),phoneNode('p','','Troque as entregas por um novo estilo e pelo seu primeiro veículo.'));content.append(hero);
    const apps=phoneNode('div','phone-apps');
    for(const [app,name,hint] of [['clothes','Roupas','Encontre seu estilo'],['dealer','Concessionária','Escolha seu veículo'],['garage','Garagem',economy.ownedVehicles.length+(economy.ownedVehicles.length===1?' veículo seu':' veículos seus')],['jobs','Entregas','Trabalhe e ganhe']]){
      const button=phoneButton('','phone-app app-'+app,()=>phoneNavigate(app)),icon=phoneNode('span','phone-app-icon');icon.innerHTML=phoneIcon(app);button.append(icon,phoneNode('b','',name),phoneNode('small','',hint));apps.append(button);
    }
    content.append(apps,phoneNode('p','phone-note','Compras e saldo ficam salvos neste dispositivo.'));
  }else if(p.app==='jobs')renderPhoneJobs(content);
  else{
    const note=p.app==='clothes'?'Skins completas. As duas básicas são gratuitas.':p.app==='dealer'?'Compre uma vez. Chame pela garagem quando quiser.':'Entrega gratuita em uma rua próxima. Um veículo pessoal ativo por vez.';
    content.append(phoneNode('p','phone-note',note));
    const search=phoneNode('input','phone-search');search.type='search';search.placeholder=p.app==='clothes'?'Buscar skin…':'Buscar veículo…';search.setAttribute('aria-label',search.placeholder);search.value=p.query;
    search.addEventListener('input',()=>{p.query=search.value;renderPhoneItems();});content.append(search,phoneNode('div','phone-list'));
    renderPhoneItems();
  }
}
function renderPhoneItems(){
  const p=coastPhone,list=$('phoneContent').querySelector('.phone-list');list.replaceChildren();
  const skin=p.app==='clothes',normalize=s=>s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const all=skin?economy.skins:economy.vehicles.filter(v=>p.app!=='garage'||economy.ownedVehicles.includes(v.id));
  const entries=all.filter(v=>normalize(v.name).includes(normalize(p.query)));
  if(!entries.length){
    list.append(phoneNode('h3','',p.app==='garage'&&!all.length?'Sua garagem começa aqui.':'Nenhum resultado.'),phoneNode('p','phone-note',p.app==='garage'&&!all.length?'Faça entregas, junte dinheiro e escolha seu primeiro veículo.':'Tente outro nome ou confira os arquivos do catálogo.'));
    if(p.app==='garage')list.append(phoneButton('Visitar concessionária','phone-primary',()=>phoneNavigate('dealer')));
  }
  entries.forEach(item=>{
    const owned=skin?ownsOutfit(item.id):economy.ownedVehicles.includes(item.id);
    const row=phoneButton('','phone-product',()=>selectPhoneItem(skin?'skin':'vehicle',item));
    const icon=phoneNode('span','product-icon');icon.innerHTML=phoneIcon(skin?'clothes':'dealer');
    const info=phoneNode('span','product-info');info.append(phoneNode('b','',DEFAULT_OUTFITS.find(s=>s.id===item.id)?.name||item.name),phoneNode('small','',item.available===false?'Arquivo indisponível':skin?(ownsDefault(item.id)?'Padrão · gratuita':skinRoleName(item.role)):item.kind==='bike'?'Moto':'Veículo'));
    const cost=phoneNode('span','product-price',owned?'SEU':cash(item.price));cost.classList.toggle('owned',owned);
    row.append(icon,info,cost);row.disabled=item.available===false;list.append(row);
  });
}
function selectPhoneItem(kind,item){
  coastPhone.kind=kind;coastPhone.item=item;phoneMessage('');renderPhone();$('phoneContent').scrollTop=0;loadPhonePreview(kind,item);
}
function renderPhoneDetail(content){
  const p=coastPhone,item=p.item,skin=p.kind==='skin',owned=skin?ownsOutfit(item.id):economy.ownedVehicles.includes(item.id);
  const preview=phoneNode('div','phone-preview');preview.append(initPhonePreview().render.domElement);content.append(preview);
  content.append(phoneNode('span','phone-tag',skin?(ownsDefault(item.id)?'SKIN PADRÃO':skinRoleName(item.role)):(item.kind==='bike'?'DUAS RODAS':'NA SUA GARAGEM')),
    phoneNode('h3','phone-product-name',DEFAULT_OUTFITS.find(s=>s.id===item.id)?.name||item.name));
  if(!owned){
    const summary=phoneNode('div','phone-price-summary');summary.append(phoneNode('span','','Preço'),phoneNode('strong','',cash(item.price)),phoneNode('span','','Saldo após a compra'),phoneNode('b','',money>=item.price?cash(money-item.price):'Faltam '+cash(item.price-money)));content.append(summary);
  }else content.append(phoneNode('p','phone-note',skin?'Esta skin já é sua. Vista quando estiver a pé.':'Entrega gratuita. O veículo anterior será recolhido.'));
  const label=owned?(skin?(economy.equipped===item.id?'Em uso':'Vestir skin'):'Chamar veículo'):'Comprar por '+cash(item.price);
  const action=phoneButton(label,'phone-primary',()=>runPhoneAction(owned?(skin?'wear':'call'):'buy'));
  action.id='phoneItemAction';action.disabled=p.working||economy.busy||(!owned&&money<item.price)||(skin&&owned&&economy.equipped===item.id);content.append(action);
  if(!owned&&money<item.price)content.append(phoneButton('Ganhar dinheiro com entregas','phone-link',()=>phoneNavigate('jobs')));
}
async function runPhoneAction(action){
  const p=coastPhone,item=p.item,kind=p.kind,request=p.request;
  if(!item||p.working||economy.busy)return;
  p.working=true;$('phoneItemAction').disabled=true;phoneMessage(action==='call'?'Ligando para a garagem…':action==='buy'?'Conferindo seu pedido…':'Vestindo skin…');
  try{
    const result=await (action==='buy'?buyItem(kind,item.id):action==='wear'?wearOutfit(item.id):callPersonalVehicle(item.id));
    if(p.open&&p.request===request){p.working=false;renderPhone();phoneMessage(result.message,!result.ok);$('phoneItemAction')?.focus();}
    else if(result.ok)toast(result.message,3500);
  }catch(e){console.warn('Celular:',e);if(p.open&&p.request===request)phoneMessage('Não foi possível concluir. Tente novamente.',true);}
  finally{p.working=false;if(p.open&&p.request===request&&$('phoneItemAction'))$('phoneItemAction').disabled=economy.busy||(kind==='skin'&&economy.equipped===item.id);}
}
function renderPhoneJobs(content){
  const card=phoneNode('div','phone-job-card');card.innerHTML=phoneIcon('jobs');card.append(phoneNode('span','phone-tag','ENTREGA EM ANDAMENTO'),phoneNode('h3','','O marcador rosa é seu destino.'));
  const pos=player.car||player, distance=obj?Math.round(Math.hypot(obj.x-pos.x,obj.z-pos.z)):0;
  if(obj){card.append(phoneNode('p','',distance+' m · '+Math.floor(obj.time/60)+':'+String(Math.floor(obj.time%60)).padStart(2,'0')+' restantes'),phoneNode('b','job-reward',cash(250+Math.floor(Math.max(0,obj.time)*6))),phoneNode('small','','Recompensa atual · diminui com o tempo'));
    content.append(card,phoneNode('p','phone-note','Chegue ao marcador antes do prazo para receber $250 + bônus de rapidez. A próxima entrega aparece automaticamente. Você pode ir a pé ou de veículo.'));
    content.append(phoneButton('Voltar para a entrega','phone-primary',()=>closePhone(true)));
  }else content.append(phoneNode('p','phone-note','Preparando a próxima entrega…'));
  const stats=phoneNode('div','phone-stats');stats.append(phoneNode('span','',economy.deliveries+' entregas concluídas'),phoneNode('span','',cash(economy.earned)+' ganhos em entregas'));content.append(stats);
}
function initPhonePreview(){
  if(coastPhone.preview)return coastPhone.preview;
  const canvas=document.createElement('canvas');canvas.setAttribute('aria-label','Prévia 3D do item');
  const render=new THREE.WebGLRenderer({canvas,antialias:true,alpha:true});render.setPixelRatio(Math.min(devicePixelRatio,1.5));render.outputEncoding=THREE.sRGBEncoding;
  const world=new THREE.Scene(),view=new THREE.PerspectiveCamera(35,1,.05,150);
  world.add(new THREE.HemisphereLight(0xe8f3ff,0x45545e,1.1));
  const light=new THREE.DirectionalLight(0xffe7d4,1.2);light.position.set(4,6,5);world.add(light);
  coastPhone.preview={render,world,view,model:null,actor:null,width:0,height:0};return coastPhone.preview;
}
function clearPhoneModel(){
  const p=coastPhone.preview;if(!p||!p.model)return;p.world.remove(p.model);
  if(p.actor)p.actor.mesh.skeleton.dispose();
  // Geometrias e texturas dos modelos pertencem ao cache compartilhado do jogo.
  if(p.model.userData.ownedMats)p.model.userData.ownedMats.forEach(m=>m.dispose());
  if(p.model.userData.lights)Object.values(p.model.userData.lights).forEach(light=>light.geometry.dispose());
  p.model=null;p.actor=null;
}
async function loadPhonePreview(kind,item){
  const request=++coastPhone.request;clearPhoneModel();phoneMessage('Carregando prévia 3D…');
  try{
    const type=await (kind==='skin'?loadSkin(item.id):loadVehicleType(item.id));
    if(!coastPhone.open||request!==coastPhone.request)return;
    const p=initPhonePreview();
    if(kind==='skin'){
      p.actor=makeActor(type);p.model=p.actor.group;animateActor(p.actor,.01,'idle',0);
      const h=Math.max(1.3,type.man.maxY-type.man.minY);p.view.position.set(0,h*.55,h*2.7);p.view.lookAt(0,h*.5,0);
    }else{
      p.model=makeVehicleMesh(type,0xa9c9d5);
      const d=type.man.dims,size=Math.max(d.len,d.width,2);p.view.position.set(size*.95,size*.65,size*1.25);p.view.lookAt(0,.6,0);
      // Inclusive as placas são compartilhadas pelo cache do jogo; nunca descartar suas texturas.
    }
    p.model.rotation.y=.3;p.world.add(p.model);phoneMessage('');
  }catch(e){if(request===coastPhone.request&&coastPhone.open)phoneMessage('Prévia indisponível. Confira os arquivos deste modelo.',true);}
}
function updatePhonePreview(dt){
  const p=coastPhone.preview;if(!coastPhone.open||!coastPhone.item||!p)return;
  const rect=p.render.domElement.getBoundingClientRect();if(!rect.width||!rect.height)return;
  if(rect.width!==p.width||rect.height!==p.height){p.width=rect.width;p.height=rect.height;p.render.setSize(rect.width,rect.height,false);p.view.aspect=rect.width/rect.height;p.view.updateProjectionMatrix();}
  if(p.model){if(p.actor)animateActor(p.actor,Math.min(.05,dt),'idle',0);p.model.rotation.y+=Math.min(.05,dt)*.22;}
  p.render.render(p.world,p.view);
}
$('phoneShortcut').addEventListener('click',()=>openPhone());$('menuPhone').addEventListener('click',()=>openPhone());
$('phoneBack').addEventListener('click',phoneBack);$('phoneClose').addEventListener('click',()=>closePhone());
addEventListener('keydown',e=>{
  const typing=['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName);
  if(e.code==='KeyP'&&!typing&&started){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat){if(coastPhone.open)closePhone();else openPhone();}return;}
  if(!coastPhone.open)return;
  if(e.code==='Escape'){e.preventDefault();e.stopImmediatePropagation();closePhone();return;}
  if(e.code==='Tab'){
    const focusable=[...$('phoneLayer').querySelectorAll('button:not(:disabled),input')].filter(el=>el.getClientRects().length),first=focusable[0],last=focusable[focusable.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
  e.stopImmediatePropagation();
},true);
