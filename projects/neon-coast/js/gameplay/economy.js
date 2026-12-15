/* NEON COAST — Compras, patrimônio e entrega do veículo pessoal. Valores em dinheiro do jogo. */
'use strict';
/* Carreira v2 (acrescenta a garagem). A v1 só é lida (migração) e nunca é regravada: fica como cópia de segurança. */
const ECONOMY_KEY = 'neon-career-v2';
const ECONOMY_LEGACY_KEY = 'neon-career-v1';
const DEFAULT_OUTFITS = [
  {id:'player_emmet', name:'Emmet', role:'civil'}
];
const economy = {skins:[], vehicles:[], ownedSkins:[], ownedVehicles:[], equipped:DEFAULT_OUTFITS[0].id, deliveries:0, earned:0, busy:false, personalCar:null, saveError:false,
  garage:{active:null, pos:null, cars:{}}, locked:false};
let careerOutfitLoaded = false;
const cash = value => '$' + Math.floor(value).toLocaleString('pt-BR');
function ownsOutfit(id) { return DEFAULT_OUTFITS.some(s=>s.id===id) || economy.ownedSkins.includes(id); }
/* ---------- carro pessoal salvo: posição, aparência, peças e dano ----------
   garage = { active: id do carro que está no mundo, pos: {x,z,h}, cars: { id: { color, cargo, parts, damage } } } */
const round2 = n => Math.round(n*100)/100;
const PERSONAL_COLOR = 0xa9c9d5;
function readGarage(data) {
  const garage={active:null, pos:null, cars:{}};
  const id=v=>typeof v==='string'&&v.length>0&&v.length<150&&v!=='__proto__';
  if(!data||typeof data!=='object') return garage;
  for(const [key,car] of Object.entries(data.cars||{})) if(id(key)&&car&&typeof car==='object') garage.cars[key]=car;
  if(id(data.active)) garage.active=data.active;
  if(data.pos&&['x','z','h'].every(k=>Number.isFinite(data.pos[k]))) garage.pos={x:data.pos.x,z:data.pos.z,h:data.pos.h};
  return garage;
}
/* copia para a garagem o estado atual do carro pessoal; fora do mundo, vale o último guardado */
function rememberPersonalCar() {
  const c=economy.personalCar;
  if(!c||!c.careerId||!cars.includes(c)||![c.x,c.z,c.h].every(Number.isFinite)) return;
  const u=c.mesh.userData;
  economy.garage.cars[c.careerId]={color:c.careerColor, cargo:u.cargo?u.cargo.id:null, parts:c.careerParts, damage:captureVehicleDamage(c)};
  economy.garage.active=c.careerId;
  economy.garage.pos={x:round2(c.x), z:round2(c.z), h:round2(c.h)};
}
/* ---------- mundo dinâmico no save: campo `world` do career-v2 (js/world/world-save.js: hora/clima/relógio, água do chão, deformação do solo) ----------
   Nos mesmos gatilhos do save da carreira (compra, carro pessoal, ao sair); a captura é limitada a 1 a cada 20 s e sempre forçada ao sair.
   Sem `world` o save antigo carrega normal. No editor e com ?test= não se restaura nem se grava: o bloco lido é só repassado como está
   (idem menu sem jogar, mapa diferente e `world` de versão mais nova: nunca é apagado por quem não o entende). */
const WORLD_SAVE_ON = !window.NEON_EDITOR && typeof WorldSave !== 'undefined' && !new URLSearchParams(location.search).has('test');
const WORLD_CAPTURE_MS = 20000;
let storedWorld = null, worldBlock = null, worldCapturedAt = -1e9;
const worldMapId = () => (typeof MAPDATA !== 'undefined' && MAPDATA && MAPDATA.__file) || null;
function captureWorld(force) {
  if(!WORLD_SAVE_ON||!started||economy.locked) return;
  if(storedWorld&&storedWorld.v>WorldSave.VERSION) return;                   // de um jogo mais novo: não tocar
  const t=performance.now();
  if(!force&&t-worldCapturedAt<WORLD_CAPTURE_MS) return;
  try {
    const f=player.car||player;
    worldBlock=WorldSave.snapshot({x:f.x, z:f.z, map:worldMapId(), carry:storedWorld});
    worldCapturedAt=t;
  } catch(e) { console.warn('Mundo dinâmico: não foi possível capturar o estado',e); }
}
/* ao abrir: antes do primeiro quadro (o mundo só avança com started). Rain refaz a cobertura quando os colisores dos objetos do mapa ficam prontos. */
function restoreWorld() {
  if(!WORLD_SAVE_ON||!storedWorld) return null;
  try {
    const result=WorldSave.restore(storedWorld,{map:worldMapId()});
    if(!result.ok) console.info('Mundo dinâmico do save ignorado:',result.reason);
    const sel=document.getElementById('settingWeather');
    if(result.applied.clima&&sel&&[...sel.options].some(o=>o.value===climaMapa.modo)) sel.value=climaMapa.modo;
    if(result.applied.rain&&typeof mapObjects!=='undefined') Promise.allSettled(mapObjects.map(o=>o.userData.ready)).then(()=>Rain.refreshCover());
    return result;
  } catch(e) { console.warn('Mundo dinâmico: falha ao restaurar',e); return null; }
}
function careerSnapshot(changes) {
  rememberPersonalCar();
  const world=worldBlock||storedWorld;
  return Object.assign({version:2, money, ownedSkins:economy.ownedSkins, ownedVehicles:economy.ownedVehicles, equipped:economy.equipped, deliveries:economy.deliveries, earned:economy.earned, garage:economy.garage}, world?{world}:null, changes);
}
let savedGarage='';
function saveCareer(changes) {
  try {
    if(economy.locked) throw Error('Carreira protegida: o save existente não pôde ser lido');
    captureWorld(false);
    const data=careerSnapshot(changes);
    if(window.neonDesktop?.saveCareer){if(!window.neonDesktop.saveCareer(data))throw Error('Gravação recusada');}
    else localStorage.setItem(ECONOMY_KEY, JSON.stringify(data));
    savedGarage=JSON.stringify(data.garage);
    economy.saveError=false; return true;
  }
  catch(e) { economy.saveError=true; return false; }
}
/* navegador: v2; se não existir (ou estiver ilegível, guardando uma cópia), a v1 */
function readStoredCareer() {
  const raw=localStorage.getItem(ECONOMY_KEY);
  if(raw!==null) {
    let data=null;
    try { data=JSON.parse(raw); } catch(e) { /* tratado abaixo */ }
    if(data&&data.version>2) throw Error('Carreira de uma versão mais nova do jogo');
    if(data&&data.version===2) return data;
    localStorage.setItem(ECONOMY_KEY+'-corrompido', raw);
  }
  return JSON.parse(localStorage.getItem(ECONOMY_LEGACY_KEY)||'null');
}
function readCareer() {
  try {
    let data;
    if(window.neonDesktop?.loadCareer){const result=window.neonDesktop.loadCareer();if(!result?.ok){economy.locked=true;throw Error('Falha ao ler carreira');}data=result.data;}
    else {
      try { data=readStoredCareer(); }
      catch(e) { if(!(e instanceof SyntaxError)) economy.locked=true; throw e; }   // v1 ilegível não trava: ela não é regravada
    }
    if(!data || (data.version!==1&&data.version!==2)) return;
    const amount=n=>Number.isSafeInteger(n)&&n>=0?n:0;
    const ids=list=>Array.isArray(list)?[...new Set(list.filter(id=>typeof id==='string'&&id.length<150))]:[];
    money=amount(data.money); economy.ownedSkins=ids(data.ownedSkins); economy.ownedVehicles=ids(data.ownedVehicles);
    economy.deliveries=amount(data.deliveries); economy.earned=amount(data.earned);
    economy.garage=readGarage(data.garage);                                     // v1 não tem garagem: começa vazia
    savedGarage=JSON.stringify(economy.garage);
    if(data.world&&typeof data.world==='object'&&!Array.isArray(data.world)) storedWorld=data.world;   // opcional: save antigo não tem
    if(ownsOutfit(data.equipped)) { economy.equipped=data.equipped; careerOutfitLoaded = true; }
  } catch(e) { console.warn('Progresso local não pôde ser lido:',e); }
}
readCareer();
restoreWorld();
function changeMoney(delta, delivery) {
  money=Math.max(0,money+Math.trunc(delta));
  if(delivery){ economy.deliveries++; economy.earned+=Math.max(0,Math.trunc(delta)); }
  if(!saveCareer()) toast('Não foi possível salvar o progresso neste dispositivo.',3500);
  $('money').textContent=cash(money);
}
function catalogPrice(id, base, step, count) {
  let hash=0; for(const char of id) hash=(Math.imul(hash,31)+char.charCodeAt(0))>>>0;
  return base+(hash%count)*step;
}
const economyReady = Promise.all([
  outfitCatalogReady.catch(()=>[]), assetCatalogReady.catch(()=>({vehicles:[]})), vehicleDefsReady
]).then(async ([skins,catalog])=>{
  if(window.NEON_GAME_CONFIG?.ready) await window.NEON_GAME_CONFIG.ready;
  economy.skins=skins.map(sk=>({...sk, price:ownsDefault(sk.id)?0:catalogPrice(sk.id,sk.role==='policia'?2200:400,100,13)}));
  const starterPrices={honda_biz:2500,vw_fusca:3500,vw_gol:4500,peugeot_206:6500};
  economy.vehicles=VehicleDefs.catalog(catalog.vehicles).filter(v=>!v.service&&v.weight>0&&['car','bike'].includes(v.kind)&&v.available!==false).map(v=>({...v,price:starterPrices[v.id]||catalogPrice(v.id,v.kind==='bike'?4000:7000,500,27)})).sort((a,b)=>a.price-b.price||a.name.localeCompare(b.name,'pt-BR'));
  const available=id=>economy.skins.some(s=>s.id===id&&s.available!==false);
  const projectDefault=window.NEON_GAME_CONFIG&&window.NEON_GAME_CONFIG.player.defaultSkinId;
  if(window.NEON_EDITOR&&available(projectDefault)) economy.equipped=projectDefault;
  else if(!careerOutfitLoaded&&available(projectDefault)&&ownsOutfit(projectDefault)) economy.equipped=projectDefault;
  if(!available(economy.equipped)) economy.equipped=DEFAULT_OUTFITS.find(s=>available(s.id))?.id||DEFAULT_OUTFITS[0].id;
  const outfitIdx = PLAYER_SKINS.indexOf(economy.equipped);
  let ok = false;
  if (outfitIdx >= 0) ok = await loadPlayerOutfit(outfitIdx, false);
  if (!ok && typeof loadHumanoOutfit === 'function') ok = await loadHumanoOutfit(false);
  if (!ok && typeof humanoBoot !== 'undefined') await humanoBoot;
  $('money').textContent=cash(money);
  return economy;
});
function ownsDefault(id) { return DEFAULT_OUTFITS.some(s=>s.id===id); }
async function buyItem(kind,id) {
  if(economy.busy) return {ok:false,message:'Aguarde a compra em andamento.'};
  const skin=kind==='skin', list=skin?economy.skins:kind==='vehicle'?economy.vehicles:[];
  const item=list.find(v=>v.id===id&&v.available!==false);
  if(!started||!item) return {ok:false,message:'Item indisponível.'};
  if(skin?ownsOutfit(id):economy.ownedVehicles.includes(id)) return {ok:false,message:'Você já tem este item.'};
  if(money<item.price) return {ok:false,message:'Faltam '+cash(item.price-money)+'. Faça entregas para ganhar dinheiro.'};
  economy.busy=true;
  try {
    // Só cobra depois de verificar que o modelo pode ser carregado.
    await (skin?loadSkin(id):loadVehicleType(id));
    if(money<item.price) return {ok:false,message:'Saldo insuficiente.'};
    const field=skin?'ownedSkins':'ownedVehicles', owned=[...economy[field],id], balance=money-item.price;
    if(!saveCareer({money:balance,[field]:owned})) return {ok:false,message:'Não foi possível salvar. A compra não foi cobrada.'};
    economy[field]=owned; money=balance; $('money').textContent=cash(money);
    return {ok:true,message:skin?'Compra concluída. A skin está no seu guarda-roupa.':'Compra concluída. Chame seu veículo na Garagem.'};
  } catch(e) { console.warn('Compra:',id,e); return {ok:false,message:'Modelo indisponível. Nenhum valor foi cobrado.'}; }
  finally { economy.busy=false; }
}
async function wearOutfit(id) {
  if(economy.busy||!ownsOutfit(id)||player.dead||player.trans||player.car) return {ok:false,message:'Saia do veículo e fique a pé para trocar de roupa.'};
  economy.busy=true;
  try {
    const ok=await loadPlayerOutfit(PLAYER_SKINS.indexOf(id),false);
    return {ok,message:ok?(economy.saveError?'Skin equipada, mas não foi possível salvar.':'Skin equipada.'):'Não foi possível vestir esta skin.'};
  } finally { economy.busy=false; }
}
function deliverySpot(man) {
  const [ci,cj]=nodeIJ(player.x,player.z), candidates=[];
  const cr=clamp(man.dims.width/2*.95,.4,1.6), hl=Math.max(0,man.dims.len/2-cr);
  // Procura trechos reais de rua, nos dois eixos, fora dos cruzamentos.
  for(let i=ci-2;i<=ci+2;i++) for(let j=cj-2;j<=cj+2;j++) {
    if(!nodeOK(i,j)) continue;
    for(const [di,dj] of [[1,0],[0,1]]) {
      if(!nodeOK(i+di,j+dj)) continue;
      for(const t of [.25,.5,.75]) for(const side of [-1,1]) {
        const x=roadC(i)+di*P*t-dj*6*side,z=roadC(j)+dj*P*t+di*6*side;
        const d=Math.hypot(x-player.x,z-player.z);
        if(d>130||d<10) continue;
        candidates.push({x,z,h:Math.atan2(di,dj)+(side<0?Math.PI:0),cr,hl,d});
      }
    }
  }
  return candidates.sort((a,b)=>a.d-b.d).find(c=>{
    const circles=carCircles(c), base=carGroundHeight(c.x,c.z);
    return circles.every(([x,z])=>{
      if(Math.hypot(x-player.x,z-player.z)<c.cr+2) return false;
      if(inWater(x,z)||Math.abs(carGroundHeight(x,z)-base)>.65||pushOut({x,z},c.cr+.4,nearby(x,z))) return false;
      if(cars.some(other=>carCircles(other).some(([ox,oz])=>Math.hypot(x-ox,z-oz)<c.cr+other.cr+1.5))) return false;
      return !peds.some(p=>Math.hypot(x-p.x,z-p.z)<c.cr+1.5);
    });
  });
}
/* monta o carro pessoal num ponto, com a aparência e o dano guardados */
function buildPersonalCar(id, type, spot) {
  const saved=economy.garage.cars[id]||{};
  const color=Number.isInteger(saved.color)&&saved.color>=0&&saved.color<=0xffffff?saved.color:PERSONAL_COLOR;
  const car=new Car(color,spot.x,spot.z,spot.h,false,()=>makeVehicleMesh(type,color,saved.cargo));
  try {
    applyVehDims(car,type.man); car.personal=true; car.parked=true; car.driverGone=true;
    car.careerId=id; car.careerColor=color; car.careerParts=type.man.parts||[];    // peças vêm da definição; ficam registradas no save
    ensureCarPhysics(car); renderCarPhysics(car);
    restoreVehicleDamage(car,saved.damage);
  } catch(e) { removeCar(car); throw e; }
  return car;
}
/* ao abrir o jogo: o carro pessoal volta para onde ficou (não no editor nem na janela de teste de veículo) */
async function restorePersonalCar() {
  if(window.NEON_EDITOR||new URLSearchParams(location.search).has('test')) return null;
  await economyReady;
  const {active:id,pos}=economy.garage;
  if(!id||!pos||!economy.ownedVehicles.includes(id)||!economy.vehicles.some(v=>v.id===id&&v.available!==false)) return null;
  if(typeof mapObjects!=='undefined') await Promise.allSettled(mapObjects.map(o=>o.userData.ready));   // rampas e pisos do mapa
  const type=await loadVehicleType(id);
  if(economy.personalCar) return economy.personalCar;                          // já foi chamado pela garagem
  // mapa mudou (água ou dentro de uma construção): o carro fica na garagem
  if(carGroundHeight(pos.x,pos.z)<-1.6||pushOut({x:pos.x,z:pos.z},.05,nearby(pos.x,pos.z))) return null;
  return economy.personalCar=buildPersonalCar(id,type,pos);
}
const personalCarReady = restorePersonalCar().catch(e=>{ console.warn('Carro pessoal:',e); return null; });
async function callPersonalVehicle(id) {
  if(economy.busy) return {ok:false,message:'Aguarde a solicitação em andamento.'};
  if(!started||player.dead||player.trans||player.car||player.stun>0||player.grabbedBy) return {ok:false,message:'Fique a pé e fora de perigo para receber seu veículo.'};
  if(!economy.ownedVehicles.includes(id)||!economy.vehicles.some(v=>v.id===id)) return {ok:false,message:'Compre este veículo na concessionária primeiro.'};
  economy.busy=true;
  let car=null;
  try {
    const type=await loadVehicleType(id);
    if(player.dead||player.trans||player.car||player.stun>0||player.grabbedBy) return {ok:false,message:'Fique a pé e fora de perigo para receber o veículo.'};
    const spot=deliverySpot(type.man);
    if(!spot) return {ok:false,message:'Não há espaço livre. Aproxime-se de uma rua e tente novamente.'};
    rememberPersonalCar();                                                     // guarda o estado do que vai ser recolhido
    car=buildPersonalCar(id,type,spot);
    const previous=economy.personalCar;
    if(previous&&cars.includes(previous)) removeCar(previous);
    economy.personalCar=car;
    saveCareer();
    return {ok:true,message:type.man.name+' chegou a '+Math.round(spot.d)+' m. Procure o ponto azul no minimapa.'+(car.dmg?' Ele continua amassado: pare e aperte Backspace para consertar.':'')};
  } catch(e) {
    if(car) removeCar(car);
    console.warn('Entrega do veículo:',e); return {ok:false,message:'Não foi possível entregar o veículo. Tente novamente.'};
  } finally { economy.busy=false; }
}
addEventListener('pagehide',()=>{ if(!window.NEON_EDITOR) { captureWorld(true); saveCareer(); } });
/* o carro pessoal é salvo quando muda: de tempos em tempos e ao sair dele */
function autosavePersonalCar() {
  if(window.NEON_EDITOR||!economy.personalCar) return;
  rememberPersonalCar();
  if(JSON.stringify(economy.garage)!==savedGarage) saveCareer();
}
setInterval(autosavePersonalCar,4000);
VehicleEvents.on('OnVehicleExited',autosavePersonalCar);
