/* NEON COAST — Missões de entrega e interação (entrar/sair do carro) */
'use strict';
/* ============================ OBJETIVO ============================ */
function newObjective(){
  const cfg=window.NEON_GAME_CONFIG&&window.NEON_GAME_CONFIG.deliveries||{timeBuffer:35,travelSpeed:11};
  const px=player.car?player.car.x:player.x,pz=player.car?player.car.z:player.z;
  for(let t=0;t<40;t++){
    // entregas na cidade onde você está; às vezes no pântano (SP) ou do outro lado da Via Dutra
    const C=nearestCity(px,pz),r=Math.random(),far=r<0.18,sw=!far&&C===SP&&r<0.4,D=far?CITIES.find(c=>c!==C):C;
    const x=sw?0:roadC(D.i0+Math.floor(Math.random()*(D.ni+1))),z=sw?R2(HALF+70,HALF+SWD-60):roadC(D.j0+Math.floor(Math.random()*(D.nj+1))),d=Math.hypot(x-px,z-pz);
    if((far&&d>500)||(d>160&&d<460)||t===39){obj={x,z,time:d/cfg.travelSpeed+cfg.timeBuffer,total:d/cfg.travelSpeed+cfg.timeBuffer};return;}
  }
}
function updateObjective(dt){
  const cfg=window.NEON_GAME_CONFIG&&window.NEON_GAME_CONFIG.deliveries||{baseReward:250,rewardPerSecond:6};
  const px=player.car?player.car.x:player.x,pz=player.car?player.car.z:player.z;
  obj.time-=dt;const d=Math.hypot(obj.x-px,obj.z-pz);
  if(d<9&&!player.dead){const reward=cfg.baseReward+Math.floor(Math.max(0,obj.time)*cfg.rewardPerSecond);changeMoney(reward,true);toast('ENTREGA CONCLUÍDA  +'+cash(reward));newObjective();return;}
  if(obj.time<=0){toast('Tempo esgotado!');newObjective();return;}
  $('objInfo').textContent=Math.round(d)+' m · '+Math.floor(fmt(obj.time)/60)+':'+String(fmt(obj.time)%60).padStart(2,'0')+' · '+cash(cfg.baseReward+Math.floor(Math.max(0,obj.time)*cfg.rewardPerSecond));
}

/* ============================ INTERAÇÃO ============================ */
function nearestCar(){let best=null,bd=4.8;for(const c of cars){const d=Math.hypot(c.x-player.x,c.z-player.z);if(d<bd){bd=d;best=c;}}return best;}
function interact(){
  if(player.dead||player.stun>0)return;
  if(typeof Interactions!=='undefined'&&Interactions.game&&Interactions.game.use())return;   // porta, cadeira, caixa, parede (interactions.js): por distância/olhar; o carro vale se estiver mais perto
  if(player.trans){if(typeof cancelEnterCar==='function')cancelEnterCar();return;}     // F de novo desiste de entrar
  if(player.car){const c=player.car;if(typeof VehicleInteractions!=='undefined'&&VehicleInteractions.game&&VehicleInteractions.game.exitBlocked(c))return;if(c.physics&&!c.physics.grounded){toast('Espere o carro tocar o chão para sair',1500);return;}if(Math.abs(c.speed)>10){toast('Pare o carro para sair',1200);return;}if(typeof startExitCar==='function')startExitCar();else leaveCar();}
  else{
    const c=nearestCar();if(!c)return;
    if(typeof startEnterCar==='function'){startEnterCar(c);return;}
    const wasAI=c.ai;c.ai=false;c.chase=false;c.police=false;c.ems=null;c.torPatrol=false;if(c.rider)c.rider.group.visible=false;if(c.driver)c.driver.group.visible=false;c.driverGone=true;player.car=c;player.mesh.visible=false;cam.a=c.h;
    if(c.cop)crime(3,'roubo de viatura');else if(wasAI)crime(1,'roubo de carro',true);
  }
}

