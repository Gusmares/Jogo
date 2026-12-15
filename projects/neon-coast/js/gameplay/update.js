/* NEON COAST — Atualização: jogador a pé, carros, pedestres */
'use strict';
/* ============================ ATUALIZAÇÃO ============================ */
/* chão do jogador: terreno + calçadas (lajes das quadras), ponte etc. — o mesmo chão dos pedestres e dos carros */
const footGround=(x,z)=>carGroundHeight(x,z);
/* degraus, slope limit e colisão com paredes: char-collide.js (CharCollide.CFG.STEP_UP = 0,45 m) */
/* fração da penetração jogador x pedestre que o JOGADOR resolve (o pedestre resolve o resto em moveNpc): parado (esperando/conversando/em tropeço) = parede (1, sem atravessar nem empurrar devagar);
   andando = divide 50/50 (ele sai do caminho). Correndo contra ele (>= Balance.shoveMin) o empurrão/tropeço dispara aqui, no contato (o pedestre parado não chama moveNpc). Antes era sempre 0,5 e correndo contra um parado o corpo entrava 30 cm no outro. */
function charPushW(o){const v=Math.hypot(o.vx||0,o.vz||0);return 1-0.5*Math.min(1,Math.max(0,(v-0.2)/0.6));}
/* ORDEM DO FRAME (char-runtime.js, plano V2 seção 4): intent > [planner > motor > physics por tick físico] > base > targets > pose. Um dono de root por quadro (CharTrace). */
function updateFoot(dt){
  const rt=player.rt||(player.rt=CharacterRuntime.create('player',{world:CharCollide.gameWorld}));
  rt.begin(dt);
  try{updateFootBody(dt,rt);}finally{rt.end();}
}
function updateFootBody(dt,rt){
  const gy0=footGround(player.x,player.z),wasGround=CharCollide.groundedNow(CharCollide.gameWorld,player);
  if(player.dead){rt.claim('dead','Animated',{dt,pos:[player.x,player.y,player.z]});player.vx=player.vz=0;player.mesh.rotation.x=-1.45;player.mesh.position.set(player.x,player.y+0.25,player.z);if(typeof updatePlayerActor==='function')updatePlayerActor(dt,0,true,gy0);return;}
  const stunned=player.stun>0;
  /* 1) INTENT: teclas + câmera -> direção desejada (sem filtro de entrada) */
  rt.enter('intent');
  const I=Locomotion.intent(player.intent||(player.intent={}),stunned?0:(keys.KeyW?1:0)-(keys.KeyS?1:0),stunned?0:(keys.KeyD?1:0)-(keys.KeyA?1:0),cam.a);
  /* interações contextuais (interactions.js): andando até o objeto a intenção é trocada; usando o objeto ela cuida do quadro inteiro; carregando peso, escala a velocidade */
  const IA=typeof Interactions!=='undefined'&&Interactions.game?Interactions.game.frame(dt,I):null;
  if(IA&&IA.own)return;
  /* P7: travessia (vault/mantle, Espaço perto de obstáculo) e cobertura (C) assumem o quadro inteiro: um dono de root por quadro (char-traversal.js / char-cover.js) */
  if((typeof CharTraversal!=='undefined'&&CharTraversal.game.frame(dt,I,rt))||(typeof CharCover!=='undefined'&&CharCover.game.frame(dt,I,rt)))return;
  const l=I.l;
  const aimingNow=typeof weaponAim==='function'&&weaponAim();
  const wantSprint=!aimingNow&&!(IA&&(IA.walking||(IA.scale&&!IA.scale.sprint)))&&(keys.ShiftLeft||keys.ShiftRight)&&!player.exhausted&&l>0;
  if(wantSprint){player.stam-=22*dt;if(player.stam<=0){player.stam=0;player.exhausted=true;toast('Sem fôlego!',900);}}
  else{player.stam=Math.min(100,player.stam+(l>0?10:16)*dt);if(player.exhausted&&player.stam>25)player.exhausted=false;}
  const cfg=window.NEON_GAME_CONFIG&&window.NEON_GAME_CONFIG.player||{walkSpeed:4.8,sprintSpeed:9,aimSpeed:2.7,jumpSpeed:7.5};
  const wlP=typeof waterLevelAt==='function'?waterLevelAt(player.x,player.z):WL,wade=Hq(player.x,player.z)<wlP;   // G5: nível real da onda (WL fixo com ?noocean2=1)
  /* 2) velocidade desejada */
  const areia=!wade&&typeof sampleCarGround==='function'&&areiaDoTerreno(player.x,player.z)&&sampleCarGround(player.x,player.z).name==='areia';
  const piso=wade?.6:areia?lerp(wantSprint?.84:.90,.98,umidadeAreia(gy0)):1;
  const sp=IA&&IA.walking?IA.speed:(wantSprint?cfg.sprintSpeed:aimingNow?cfg.aimSpeed:cfg.walkSpeed)*piso*(IA&&IA.scale?IA.scale.speed:1);
  const lc=player.locoCtx||(player.locoCtx={});lc.sp=sp;lc.sprint=wantSprint;lc.aiming=!!aimingNow;lc.air=!wasGround;lc.stunned=stunned;lc.camA=cam.a;
  rt.claim('locomotion','Animated',{dt,input:{l:I.l,mag:I.mag,dx:I.dx,dz:I.dz,sprint:wantSprint,aim:!!aimingNow,jump:!!keys.Space}});   // dono do root (char-trace.js)
  if(player.mv===undefined)Locomotion.init(player);
  const ox=player.x,oz=player.z;
  /* 3) PLANNER + MOTOR + PHYSICS por tick físico (<= 1/120 s, char-runtime.js): locomotion.js (inércia estilo GTA IV: acelera aos poucos, curva com raio, freia escorregando,
     meia-volta brusca freia antes de virar; mirando/no ar a velocidade segue a entrada) -> char-collide.js (sweep de cápsula contra prédios/props/carros/personagens fixos com slide,
     step-up/step-down, slope limit e teto; água funda barra) -> gravidade. Mesma trajetória em qualquer FPS. */
  const R=rt.locomote(player,I,lc,dt,{jump:!!keys.Space&&!stunned,jumpSpeed:cfg.jumpSpeed,onLand:v=>v.landVy<=-10&&typeof Balance!=='undefined'&&Balance.playerLand(v.landVy)});   // queda forte: tropeça/cai (balance.js)
  if(R.interrupted)return;
  const p={x:player.x,z:player.z};
  if(typeof forNear==='function')forNear(p.x,p.z,1.2,o=>{if(o.ph==='hit'||o.ph==='dead'||o.ph==='down')return;const dx=p.x-o.x,dz=p.z-o.z,d=Math.hypot(dx,dz),min=0.5+(o.r||0.34);if(d<min&&d>1e-4){if(!(o.fixed||o.anchored)&&typeof Balance!=='undefined'&&Balance.npcShove(o,p.x,p.z,player.vx,player.vz))return;const w=(o.fixed||o.anchored)?1:charPushW(o);p.x+=dx/d*(min-d)*w;p.z+=dz/d*(min-d)*w;}});
  player.x=p.x;player.z=p.z;CharCollide.resolve(CharCollide.gameWorld,player);   // empurrão de NPC não pode enfiar o corpo na parede
  if(!aimingNow&&dt>0)Locomotion.collided(player,Math.hypot(player.x-ox,player.z-oz)/dt);   // bateu na parede: perde a velocidade
  rt.adjustResolved(player.x-ox,player.z-oz);
  const moved=Math.hypot(player.x-ox,player.z-oz);                      // deslocamento real: a fase da passada anda por ele (stride matching)
  player.traj=Locomotion.predict(player,I,lc,player.traj,player.x,player.z);   // trajetória prevista (posições futuras, sem colisão) para motion matching
  const gy=footGround(player.x,player.z);
  const spd=Math.hypot(player.vx,player.vz);
  if(typeof Balance!=='undefined'&&Balance.playerTerrain(dt,spd))return;      // ladeira muito íngreme em velocidade: tropeça (balance.js)
  if(stunned&&player.grabbedBy)player.h=Locomotion.turnTo(player.h,Math.atan2(player.grabbedBy.x-player.x,player.grabbedBy.z-player.z),8,dt);
  player.phase+=spd*dt*2.4;animPerson(player.mesh,player.phase,Math.min(spd/6,1)*0.9);
  const naAgua=typeof WaterBodies!=='undefined'&&WaterBodies.flutua&&WaterBodies.flutua(player,dt,gy);
  const wy=naAgua?0:((player.y<gy+0.3&&gy<wlP)?Math.min(0.55,0.15+(wlP-gy)*0.8):0);
  const jit=stunned?(Math.random()-0.5)*0.18:0;
  player.mesh.rotation.x=0;player.mesh.position.set(player.x+jit,player.y-wy,player.z+jit);player.mesh.rotation.y=player.h;
  if(IA&&!IA.walking&&Interactions.game.session)Interactions.game.post(dt);          // objeto carregado acompanha a posição nova (interactions.js)
  /* 4) base > targets > pose (player-model.js: clipe de locomoção, IK de pés/mãos/olhar, render) */
  if(typeof updatePlayerActor==='function')updatePlayerActor(dt,spd,wasGround,gy,moved);
}
function driveCar(c,dt){
  const ox=c.x,oz=c.z;
  c.x+=Math.sin(c.h)*c.speed*dt;c.z+=Math.cos(c.h)*c.speed*dt;
  for(let pass=0;pass<2;pass++)for(const [cx,cz] of carCircles(c)){
    const q={x:cx,z:cz},qx=q.x,qz=q.z,hit=pushOut(q,c.cr,nearby(q.x,q.z),c.y);
    if(hit){c.x+=q.x-qx;c.z+=q.z-qz;const dot=Math.sin(c.h)*hit.nx+Math.cos(c.h)*hit.nz;
      if(c.speed*dot<0){
        if(c===player.car&&c.crashCd<=0){const imp=Math.abs(c.speed*dot);if(imp>12){hurt((imp-12)*2.2,'Acidente de carro');c.crashCd=0.5;}}
        c.speed*=1-0.55*Math.abs(dot);}}
  }
  const step=Math.hypot(c.x-ox,c.z-oz),hN=Hq(c.x,c.z);
  if(hN<-0.7||(step>1e-4&&(hN-Hq(ox,oz))/step>0.85)){c.x=ox;c.z=oz;c.speed*=0.25;}
}
function updatePlayerCar(c,dt){
  if(usesCarPhysics(c)){drivePlayerPhysics(c,dt);return;}
  c.crashCd=Math.max(0,c.crashCd-dt);
  const h=c.handling||{},park=vehicleCabinParked(c),power=vehicleCabinEngineOn(c)&&!park;
  const W=keys.KeyW&&(power||c.speed<0),Sb=keys.KeyS&&(power||c.speed>0.5),hand=keys.Space||park,MAXV=h.maxSpeed||46;let acc=0;
  if(W)acc=c.speed<0?(h.brake||30):(h.acceleration||17)*(1-Math.max(0,c.speed)/MAXV);
  if(Sb)acc=c.speed>0.5?-(h.brake||30):-9;
  if(!W&&!Sb)acc=-Math.sign(c.speed)*Math.min(Math.abs(c.speed)/Math.max(dt,1e-3),4.5);
  if(hand)c.speed-=Math.sign(c.speed)*Math.min(Math.abs(c.speed),38*dt);
  const hf=Hq(c.x+Math.sin(c.h)*1.4,c.z+Math.cos(c.h)*1.4),hb=Hq(c.x-Math.sin(c.h)*1.4,c.z-Math.cos(c.h)*1.4);
  acc-=Math.sin(Math.atan2(hf-hb,2.8))*7;
  c.speed=clamp(c.speed+acc*dt,-11,MAXV);
  if(park&&Math.abs(c.speed)<0.2)c.speed=0;
  const sin=(keys.KeyA?1:0)-(keys.KeyD?1:0),maxSteer=0.62/(1+Math.abs(c.speed)*0.07);
  c.steer+=(sin*maxSteer-c.steer)*Math.min(1,dt*8);c.h+=c.speed/(h.wheelbase||2.8)*Math.tan(c.steer)*dt;
  if(hand&&Math.abs(c.speed)>8)c.h+=sin*1.1*dt*Math.sign(c.speed);
  driveCar(c,dt);
}
function updateAICar(c,dt){
  if(Math.hypot(c.tx-c.x,c.tz-c.z)<8)chooseNext(c);
  const diff=wrap(Math.atan2(c.tx-c.x,c.tz-c.z)-c.h),fx=Math.sin(c.h),fz=Math.cos(c.h);
  let blocked=false;const look=c.len/2+7+Math.max(0,c.speed)*0.7;
  const test=(ox,oz)=>{const along=ox*fx+oz*fz,lat=-ox*fz+oz*fx;return along>0&&along<look&&Math.abs(lat)<2.7;};
  if((c.pedAhead||99)<look*0.9)blocked=true;
  if(c.ghost<=0){for(const o of cars){if(o!==c&&test(o.x-c.x,o.z-c.z)){blocked=true;break;}}if(!blocked&&!player.car&&!player.dead&&test(player.x-c.x,player.z-c.z))blocked=true;}
  if(blocked&&c.speed<0.5){c.stuck+=dt;if(c.stuck>5){c.ghost=3;c.stuck=0;}}else c.stuck=0;
  c.ghost=Math.max(0,c.ghost-dt);
  let lightStop=99;                                                   // semáforo à frente (só no eixo em que o carro anda): para na faixa de retenção
  { const dxn=c.to[0]-c.from[0],dzn=c.to[1]-c.from[1],nx=roadC(c.to[0]),nz=roadC(c.to[1]),ahead=(nx-c.x)*dxn+(nz-c.z)*dzn;
    if(ahead>0&&ahead<70&&c.speed>=0){const st=lightState(c.to[0],c.to[1],dxn?'x':'z'),toLine=ahead-14.2,brake=c.speed*c.speed/10;
      if(st!==0&&toLine>-1.2&&(st===2||toLine>brake+1.5))lightStop=Math.max(0,toLine);}}
  let target=blocked?0:c.cruise*(1-Math.min(0.55,Math.abs(diff)*0.6));
  if(lightStop<99)target=Math.min(target,lightStop<0.6?0:Math.sqrt(2*4.2*Math.max(0,lightStop-0.4)));
  {const mood=typeof aiDriverMood==='function'?aiDriverMood(c,dt,target):null;if(mood)target=blocked?0:mood[0];}   // motorista com medo/irritado (ped-ai.js): foge acelerando, para para largar o carro ou descer
  if(usesCarPhysics(c)){if(c.simFar)moveCarFar(c,target,diff,dt);else driveCarAI(c,dt,target,diff);return;}
  c.speed+=clamp(target-c.speed,-24*dt,6*dt);if(c.speed>0.3)c.h+=clamp(diff*3,-1.7,1.7)*dt;c.steer=clamp(diff,-0.5,0.5);driveCar(c,dt);
}
let carPhysicsAccumulator=0,carSimTick=0;
const MAX_CAR_STEPS=4;
function updateCars(dt){
  updateSimLod(dt);                                                   // quem está longe (car-physics.js)
  /* Teto de sub-passos por quadro (evita a espiral da morte: quadro lento -> mais passos -> quadro mais lento; medido em stress-density: 2 -> ~6 passos a 12 fps).
     Com MAX_CAR_STEPS=4 a simulação segue em tempo real até ~30 fps; abaixo disso fica em câmera lenta em vez de travar. O excedente é descartado. */
  carPhysicsAccumulator=Math.min(.15,carPhysicsAccumulator+dt);
  let carSteps=0;
  while(carPhysicsAccumulator+1e-9>=CarPhysics.STEP&&carSteps<MAX_CAR_STEPS){stepCars(CarPhysics.STEP);carPhysicsAccumulator-=CarPhysics.STEP;carSteps++;}
  if(carPhysicsAccumulator>CarPhysics.STEP)carPhysicsAccumulator=CarPhysics.STEP;
  for(const c of cars)if(usesCarPhysics(c)&&!c.sleep)renderCarPhysics(c);
  if(typeof updateDamageEffects==='function')updateDamageEffects(dt);
  if(typeof updateBikeCrashes==='function')updateBikeCrashes(dt);       // motos caídas: sumir/levantar (bike-crash.js)
}
function stepCars(dt){
  carSimTick++;
  let turn=0;
  for(const c of cars){
    turn++;
    if(c===player.car)updatePlayerCar(c,dt);
    else if(c.ai&&c.simFar){if((carSimTick+turn)%SIM_LOD.EVERY===0)updateAICar(c,dt*SIM_LOD.EVERY);}      // longe: menos vezes, com o passo somado
    else if(c.ai)(c.ems?updateEmsCar:c.chase?updatePoliceChase:c.torPatrol?updateTorPatrol:updateAICar)(c,dt);
    else if(usesCarPhysics(c)){if(c.sleep)continue;driveVehicle(c,dt,{brake:.4,park:Math.abs(c.speed)<.15});}
    else if(c.speed!==0){c.speed-=Math.sign(c.speed)*Math.min(Math.abs(c.speed),14*dt);c.steer*=0.9;driveCar(c,dt);}
  }
  for(let i=0;i<cars.length;i++)for(let j=i+1;j<cars.length;j++){
    const a=cars[i],b=cars[j],dx=b.x-a.x,dz=b.z-a.z,reach=(a.len+b.len)/2+1;
    if(dx*dx+dz*dz>reach*reach)continue;                              // longe demais para se tocar (a maioria dos pares)
    if(a.simFar&&(b.simFar||b.sleep)||b.simFar&&a.sleep)continue;     // distantes não batem entre si
    if(resolvePhysicsCars(a,b))continue;
    const d=Math.hypot(dx,dz),lim=(a.len+b.len)*0.48;
    if(d<lim&&d>1e-4){
      let pen=0,nx=0,nz=0;const rr=a.cr+b.cr;
      for(const [ax,az] of carCircles(a))for(const [bx,bz] of carCircles(b)){const dd=Math.hypot(bx-ax,bz-az),pp=rr-dd;if(pp>pen){pen=pp;nx=dd>0.0001?(bx-ax)/dd:dx/d;nz=dd>0.0001?(bz-az)/dd:dz/d;}}
      if(pen<=0)continue;
      const aS=!a.ai&&a!==player.car,bS=!b.ai&&b!==player.car;if(aS&&bS)continue;
      const pc=a===player.car?a:(b===player.car?b:null);
      if(pc&&pc.crashCd<=0&&Math.abs(pc.speed)>13){hurt((Math.abs(pc.speed)-13)*1.8,'Acidente de carro');pc.crashCd=0.7;}
      if(pc)carHitCrime(pc,pc===a?b:a);
      if(aS){b.x+=nx*pen;b.z+=nz*pen;}else if(bS){a.x-=nx*pen;a.z-=nz*pen;}else{a.x-=nx*pen/2;a.z-=nz*pen/2;b.x+=nx*pen/2;b.z+=nz*pen/2;}
      if(Math.abs(a.speed)>2)a.speed*=0.93;if(Math.abs(b.speed)>2)b.speed*=0.93;
    }
  }
  for(const c of cars){
    if(usesCarPhysics(c))continue;
    if(c.z>HALF&&inWater(c.x,c.z))c.speed*=Math.max(0,1-1.4*dt);
    const m=c.mesh,u=m.userData,gy=Hq(c.x,c.z);
    const hf=Hq(c.x+Math.sin(c.h)*1.4,c.z+Math.cos(c.h)*1.4),hb=Hq(c.x-Math.sin(c.h)*1.4,c.z-Math.cos(c.h)*1.4);
    m.position.set(c.x,gy+0.06,c.z);m.rotation.y=c.h;
    u.tilt.rotation.x=lerp(u.tilt.rotation.x,-Math.atan2(hf-hb,2.8),Math.min(1,dt*8));
    u.tilt.rotation.z=lerp(u.tilt.rotation.z,-c.steer*clamp(c.speed,-30,30)*(c.kind==='bike'?0.03:0.012),Math.min(1,dt*6));
    for(const w of u.wheels){w.w.rotation.x+=c.speed*dt/c.wr;if(w.front)w.pivot.rotation.y=c.steer;}
  }
}
function perimPoint(s,h){const L=2*h;s=((s%(4*L))+4*L)%(4*L);const side=Math.floor(s/L),t=s-side*L;return side===0?[-h+t,-h]:side===1?[h,-h+t]:side===2?[h-t,h]:[-h,h-t];}
function updatePeds(dt){if(typeof updateNpcs==='function')updateNpcs(dt);if(typeof updatePigeons==='function')updatePigeons(dt);}
