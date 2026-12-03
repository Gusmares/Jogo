/* NEON COAST — Compras, patrimônio e entrega do veículo pessoal. Valores em dinheiro do jogo. */
'use strict';
const ECONOMY_KEY = 'neon-career-v1';
const DEFAULT_OUTFITS = [
  {id:'player_emmet', name:'Masculina', role:'civil'},
  {id:'gmz_pessoa_249_mulher', name:'Feminina', role:'civil'}
];
const economy = {skins:[], vehicles:[], ownedSkins:[], ownedVehicles:[], equipped:DEFAULT_OUTFITS[0].id, deliveries:0, earned:0, busy:false, personalCar:null, saveError:false};
let careerOutfitLoaded = false;
const cash = value => '$' + Math.floor(value).toLocaleString('pt-BR');
function ownsOutfit(id) { return DEFAULT_OUTFITS.some(s=>s.id===id) || economy.ownedSkins.includes(id); }
function careerSnapshot(changes) {
  return Object.assign({version:1, money, ownedSkins:economy.ownedSkins, ownedVehicles:economy.ownedVehicles, equipped:economy.equipped, deliveries:economy.deliveries, earned:economy.earned}, changes);
}
function saveCareer(changes) {
  try {
    const data=careerSnapshot(changes);
    if(window.neonDesktop?.saveCareer){if(!window.neonDesktop.saveCareer(data))throw Error('Gravação recusada');}
    else localStorage.setItem(ECONOMY_KEY, JSON.stringify(data));
    economy.saveError=false; return true;
  }
  catch(e) { economy.saveError=true; return false; }
}
function readCareer() {
  try {
    let data;
    if(window.neonDesktop?.loadCareer){const result=window.neonDesktop.loadCareer();if(!result?.ok)throw Error('Falha ao ler carreira');data=result.data;}
    else data=JSON.parse(localStorage.getItem(ECONOMY_KEY)||'null');
    if(!data || data.version!==1) return;
    const amount=n=>Number.isSafeInteger(n)&&n>=0?n:0;
    const ids=list=>Array.isArray(list)?[...new Set(list.filter(id=>typeof id==='string'&&id.length<150))]:[];
    money=amount(data.money); economy.ownedSkins=ids(data.ownedSkins); economy.ownedVehicles=ids(data.ownedVehicles);
    economy.deliveries=amount(data.deliveries); economy.earned=amount(data.earned);
    if(ownsOutfit(data.equipped)) { economy.equipped=data.equipped; careerOutfitLoaded = true; }
  } catch(e) { console.warn('Progresso local não pôde ser lido:',e); }
}
readCareer();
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
  outfitCatalogReady.catch(()=>[]), assetCatalogReady.catch(()=>({vehicles:[]}))
]).then(async ([skins,catalog])=>{
  if(window.NEON_GAME_CONFIG?.ready) await window.NEON_GAME_CONFIG.ready;
  economy.skins=skins.map(sk=>({...sk, price:ownsDefault(sk.id)?0:catalogPrice(sk.id,sk.role==='policia'?2200:400,100,13)}));
  const starterPrices={honda_biz:2500,vw_fusca:3500,vw_gol:4500,peugeot_206:6500};
  economy.vehicles=catalog.vehicles.filter(v=>!v.service&&v.weight>0&&['car','bike'].includes(v.kind)&&v.available!==false).map(v=>({...v,price:starterPrices[v.id]||catalogPrice(v.id,v.kind==='bike'?4000:7000,500,27)})).sort((a,b)=>a.price-b.price||a.name.localeCompare(b.name,'pt-BR'));
  const available=id=>economy.skins.some(s=>s.id===id&&s.available!==false);
  const projectDefault=window.NEON_GAME_CONFIG&&window.NEON_GAME_CONFIG.player.defaultSkinId;
  if(window.NEON_EDITOR&&available(projectDefault)) economy.equipped=projectDefault;
  else if(!careerOutfitLoaded&&available(projectDefault)&&ownsOutfit(projectDefault)) economy.equipped=projectDefault;
  if(!available(economy.equipped)) economy.equipped=DEFAULT_OUTFITS.find(s=>available(s.id))?.id||DEFAULT_OUTFITS[0].id;
  await loadPlayerOutfit(PLAYER_SKINS.indexOf(economy.equipped),false);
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
    car=new Car(0xa9c9d5,spot.x,spot.z,spot.h,false,()=>makeVehicleMesh(type,0xa9c9d5));
    applyVehDims(car,type.man); car.personal=true; car.parked=true; car.driverGone=true;
    ensureCarPhysics(car); renderCarPhysics(car);
    const previous=economy.personalCar;
    if(previous&&cars.includes(previous)) removeCar(previous);
    economy.personalCar=car;
    return {ok:true,message:type.man.name+' chegou a '+Math.round(spot.d)+' m. Procure o ponto azul no minimapa.'};
  } catch(e) {
    if(car) removeCar(car);
    console.warn('Entrega do veículo:',e); return {ok:false,message:'Não foi possível entregar o veículo. Tente novamente.'};
  } finally { economy.busy=false; }
}
addEventListener('pagehide',()=>saveCareer());
