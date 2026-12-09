/* Adaptação do solver ao mundo, controles, colisores e modelos do NEON COAST. Motos usam a física anterior. */
'use strict';
// A física do jogo e da pista usa o mesmo perfil nativo.
CarPhysics.setMode('neon');
const usesCarPhysics = c => c.kind !== 'prop';      // carro, ônibus e moto usam o mesmo solver (a moto tem o modelo de inclinação)
function carGroundHeight(x,z){
  // Mesmos triângulos da malha visível: Hq é bilinear e diverge nas diagonais das colinas.
  if(x<X0||z<Z0||x>=X1||z>=Z1)return -12;
  let height=alturaTrianguloTerreno(x,z);
  if(cityAt(x,z)){
    const bi=Math.floor((x+HALF)/P),bj=Math.floor((z+HALF)/P);
    const slab=!!blockOK(bi,bj)&&Math.abs(x-blockC(bi))<=B/2&&Math.abs(z-blockC(bj))<=B/2;
    height=Math.max(height,slab?.3:.06);
  }
  if(LEGACY_CITY&&Math.abs(x)<6&&z>HALF&&z<HALF+SWD-30)height=Math.max(height,.12);
  const via=typeof roadSurfaceAt==='function'?roadSurfaceAt(x,z):null;
  if(via)height=via.height;
  else if(typeof marcasAreia!=='undefined')height+=marcasAreia.altura(x,z);
  if(typeof terraBarranco==='function'){const b=terraBarranco(x,z);if(b>0)height=Math.max(height,alturaTrianguloTerreno(x,z)+b);}   // barranco da estrada de chão
  if(typeof MAP_SURF!=='undefined'&&MAP_SURF.size)height=Math.max(height,mapGroundAt(x,z));   // rampas e pisos colocados no editor (placements.js)
  if(typeof MESH_COL!=='undefined'&&MESH_COL&&MESH_COL.size){
    // piso dos modelos 3D: só o alcançável a partir de quem consulta (o carro no passo da física; o jogador a pé em volta dele), senão o telhado viraria chão
    let ref=height;
    if(roadRefY!==undefined)ref=Math.max(ref,roadRefY);
    else if(typeof player!=='undefined'&&!player.car&&Math.abs(x-player.x)<3&&Math.abs(z-player.z)<3)ref=Math.max(ref,player.y);
    height=Math.max(height,MESH_COL.floorAt(x,z,ref+.45));
  }
  return height;
}
/* item 12 (G4): GRIP POR RODA SOB CHUVA. sampleCarGround é chamado pelo solver na posição de CADA roda (e recebe a velocidade do carro como 3º argumento), então o estado
   molhado LOCAL do Rain entra aqui como simples fator em grip/rolling (nenhuma força nova; o backend de pneus é o mesmo):
   • asfalto: CarPhysics.wetAsphalt(molhado, lâmina em mm, velocidade) com Rain.wetStateAt na roda: película (mu ~0,74), poça (-20%) e aquaplanagem acima de ~65-95 km/h;
     roda esquerda/direita em células diferentes = aderência diferente (o carro puxa); fora da janela de 256 m vale o molhado regional do Rain;
   • estrada de terra: a lama usa o molhado da célula (o MESMO valor que o shader da pista lê), não o escalar da câmera;
   • chão aberto (capim/terra solta/cascalho do Soil G7): razão mu(úmido, saturado)/mu(seco) e rr(úmido)/rr(seco) do próprio material do Soil (frictionModelId), sem repetir o gripFactor do Soil;
   • areia: já era por posição (shoreWetnessAt = Rain.wetnessAt), nada a somar.
   ?nowetgrip=1 desliga só isto; ?norain2=1, ?noroadrain=1 (e ?nocutfill/?noroads2) e ?nosoil2=1 voltam ao comportamento anterior. Seco: fatores exatamente 1. */
const WETGRIP_ON=typeof RAIN2_ON!=='undefined'&&RAIN2_ON&&typeof SOIL2_ON!=='undefined'&&SOIL2_ON&&typeof Rain!=='undefined'&&typeof Rain.wetStateAt==='function'&&!/[?&](nowetgrip|noroadrain|nocutfill|noroads2)=1/.test(location.search);
const wetGripS={wet01:0,sat01:0,puddleMm:0,puddle01:0},wetGripO={};
const wetGripStats={calls:0,wetCalls:0};
function wetGripAdapt(r,x,z,via,speed){
  if(r.name==='asfalto'){
    const s=Rain.wetStateAt(x,z,wetGripS);wetGripStats.calls++;
    if(s.wet01<.0005&&s.puddleMm<.0005)return;
    const f=CarPhysics.wetAsphalt(s.wet01,s.puddleMm,speed,wetGripO);wetGripStats.wetCalls++;
    r.grip*=f.grip;r.rolling+=f.rolling;r.wet01=s.wet01;r.waterMm=s.puddleMm;r.aquaplane01=f.aquaplane;
  }else if(r.name==='terra'&&!via&&r.sb!==undefined&&(r.sm>0||r.ss>0)){   // chão aberto classificado pelo Soil (grama, terra solta, cascalho): só a variação da umidade
    const wet=Soil.params(r.sb,r.sm,r.ss),mu=wet.mu,rr=wet.rr,dry=Soil.params(r.sb,0,0);
    if(dry.mu>0)r.grip*=mu/dry.mu;
    if(dry.rr>0)r.rolling*=rr/dry.rr;
  }
}
function sampleCarGround(x,z,speed){
  const height=carGroundHeight(x,z),e=.3;
  let name='terra',grip=.7,rolling=.45,lamaV=0,umidV=0;
  const via=typeof roadSurfaceAt==='function'?roadSurfaceAt(x,z):null;
  if(via?.tipo==='terra'){
    const lama=typeof lamaEstradaEm==='function'?(WETGRIP_ON?lamaEstradaEm(x,z,Rain.wetStateAt(x,z,wetGripS).wet01):lamaEstradaEm(x,z)):0;lamaV=lama;
    name=lama>.54?'lama':'terra';
    grip=lerp(.7,.43,lama);rolling=lerp(.45,1.45,lama);
  }else{
    if(via||(LEGACY_CITY&&(inCity(x,z)||onHighway(x,z)||onMorumbiRoad(x,z,2)||(Math.abs(x)<6&&z>HALF&&z<HALF+SWD-30)||onFavelaRoad(x,z)))){name='asfalto';grip=1;rolling=0;}
    else if(height<WL+.08||(height<WL+(typeof SHORE_GRIP_M==='number'?SHORE_GRIP_M:1)&&typeof waterLevelAt==='function'&&height<waterLevelAt(x,z)+.08)){name='lama';grip=.38;rolling=1.3;}   // G5: a crista real da onda molha o chão (waterLevelAt = WL com ?noocean2=1)
    else if(typeof areiaDoTerreno==='function'&&areiaDoTerreno(x,z,Hq(x,z))){
      const umidade=Math.max(umidadeAreia(height),typeof shoreWetnessAt==='function'?shoreWetnessAt(x,z):0);   // G6: faixa molhada da costa (estado único do Rain, alimentado pela lâmina da SWE)
      name='areia';grip=lerp(.51,.66,umidade);rolling=lerp(1.18,.63,umidade);umidV=umidade;
    }
  }
  const r={height,name,grip,rolling,gx:(carGroundHeight(x+e,z)-carGroundHeight(x-e,z))/(2*e),gz:(carGroundHeight(x,z+e)-carGroundHeight(x,z-e))/(2*e)};
  if(via?.tipo==='terra'&&typeof terraIrregular==='function'){   // estrada de chão esburacada: cada roda sente o seu pedaço (solo-pbr.js)
    r.height+=terraIrregular(x,z);
    r.gx+=(terraIrregular(x+e,z)-terraIrregular(x-e,z))/(2*e);r.gz+=(terraIrregular(x,z+e)-terraIrregular(x,z-e))/(2*e);
  }
  if(typeof soilAdaptGround==='function'&&soilAdaptGround)soilAdaptGround(r,x,z,via,lamaV,umidV);   // G7: o Soil só multiplica aderência/rolamento (sem força nova); nulo com ?nosoil2=1
  if(WETGRIP_ON)wetGripAdapt(r,x,z,via,speed);   // item 12: molhado local por roda (depois do Soil: ele não toca no asfalto e não tem o fator de umidade do chão aberto)
  return r;
}
function ensureCarPhysics(c){
  if(!usesCarPhysics(c))return null;
  const u=c.mesh.userData;
  if(!c.physics||c.physics.mesh!==c.mesh){
    const wheels=u.wheels.map(w=>({x:w.pivot.position.x,y:w.pivot.position.y,z:w.pivot.position.z,r:w.radius||c.wr,front:w.front}));
    CarPhysics.create(c,wheels,{},sampleCarGround);c.physics.mesh=c.mesh;
    u.wheels.forEach((w,i)=>{w.rest=c.physics.wheels[i];w.baseFlip=w.w.rotation.y;});
  }
  // Reposicionamentos de spawn/debug são reinicializados; impulsos comuns preservam a suspensão.
  if(Math.hypot(c.x-c.physics.lastX,c.z-c.physics.lastZ)>15){c.physics=null;return ensureCarPhysics(c);}
  return c.physics;
}
/* a física da moto deixa a queda em p.fallEv; aqui o jogo tira o piloto (bike-crash.js) */
function flushBikeFall(c){const p=c.physics;if(!p||!p.fallEv)return;const ev=p.fallEv;p.fallEv=null;if(typeof bikeApplyFall==='function')bikeApplyFall(c,ev);}
function physicsCrash(c,impact){
  if(c===player.car&&c.crashCd<=0&&impact>7){hurt((impact-7)*2,'Acidente de carro');c.crashCd=.7;shake=Math.max(shake,Math.min(1,impact/25));}
}
/* LOD DE SIMULAÇÃO: o que ninguém percebe não passa pelo solver. ?simlod=0 desliga (para comparar).
   • Repouso: carro sem acelerador, freado e totalmente assentado há REST_AFTER s fica parado até algo mexer nele
     (comando, batida, empurrão, roda solta, ajuste de física, o jogador assumir).
   • Longe: trânsito comum a mais de FAR m do jogador e da câmera anda por cinemática simples, a cada EVERY passos; volta ao
     solver abaixo de NEAR m (histerese), com posição, rumo, velocidade, suspensão e motor preservados.
   Motos continuam sempre no solver (inclinam). Quem acaba de encostar noutro carro fica no solver por mais uns segundos.
   FAR fica além de tudo o que depende da física de um carro da IA (som 55 m, marcas de pneu 65 m, fumaça 90 m, modelo detalhado 52 m, luzes 150 m). */
const SIM_LOD={enabled:typeof location==='undefined'||!/[?&]simlod=0\b/.test(location.search),FAR:170,NEAR:140,EVERY:2,REST_AFTER:.75};
const lostWheels=p=>{let n=0;for(const w of p.wheels)if(w.lost)n++;return n;};
function carStillResting(c,p,input){
  const r=p.rest;
  return !(p.raiseT>0)&&c.x===r.x&&c.z===r.z&&c.h===r.h&&p.y===r.y&&p.cfg===r.cfg&&!p.vx&&!p.vy&&!p.vz&&!p.yawV&&!p.pitchV&&!p.rollV&&Math.abs((input.steer||0)-r.steer)<.02&&lostWheels(p)===r.lost;
}
function settleCarRest(c,p,input,dt){
  const still=!(p.raiseT>0)&&p.grounded>=2&&Math.hypot(p.vx,p.vz)<.02&&Math.abs(p.vy)<.02&&Math.abs(p.yawV)<.005&&Math.abs(p.pitchV)<.01&&Math.abs(p.rollV)<.01;
  p.restT=still?(p.restT||0)+dt:0;
  if(p.restT<SIM_LOD.REST_AFTER)return;
  p.vx=p.vy=p.vz=p.yawV=p.pitchV=p.rollV=0;if(p.W)p.W=[0,0,0];c.speed=p.lastSpeed=p.accel=p.slip=p.wheelspin=0;
  for(const w of p.wheels){w.slipSpin=0;w.skidEffect=0;}
  p.rest={x:c.x,z:c.z,h:c.h,y:p.y,cfg:p.cfg,steer:input.steer||0,lost:lostWheels(p)};
}
/* uma vez por quadro: garante a física de cada carro e decide quem está longe */
function updateSimLod(dt){
  const px=player.car?player.car.x:player.x,pz=player.car?player.car.z:player.z;
  for(const c of cars){
    const p=ensureCarPhysics(c);
    if(c.simHold>0)c.simHold-=dt||0;
    let far=false;
    if(p&&SIM_LOD.enabled&&c.ai&&!p.bike&&c!==player.car&&!c.control&&!c.cop&&!c.police&&!c.chase&&!c.ems&&!c.torPatrol&&!c.personal&&!(c.fleeT>0)&&!(c.simHold>0)&&!(player.trans&&player.trans.c===c)){
      const limit=c.simFar?SIM_LOD.NEAR:SIM_LOD.FAR;
      far=Math.hypot(c.x-px,c.z-pz)>limit&&Math.hypot(c.x-camera.position.x,c.z-camera.position.z)>limit;
      // só sai do solver um carro assentado: no ar, derrapando, tombado, recém-batido ou sem roda continua na física
      if(far&&!c.simFar)far=c.crashCd<=0&&p.grounded>=2&&Math.abs(p.roll)<.2&&Math.abs(p.pitch)<.35&&Math.abs(p.beta||0)<.15&&!(c.dmg&&c.dmg.lost);
    }
    c.simFar=far;
  }
}
/* trânsito distante: segue a rota sem pneus nem suspensão e deixa o estado do solver pronto para a volta.
   O motorista é o mesmo (driveCarAI): acelerador, freio e volante respondem como no solver, para a velocidade, os semáforos e as
   curvas não mudarem quando o carro troca de nível. */
function moveCarFar(c,target,diff,dt){
  const p=c.physics,k=p.cfg,error=target-c.speed,v=Math.abs(c.speed),dir=Math.sign(c.speed)||1,braking=c.speed*error<0&&v>.4;
  const throttle=braking?0:clamp(error/4,-1,1),brake=braking?clamp(Math.abs(error)/5,0,1):0;
  let push=throttle>0?throttle*Math.min(k.fmax,k.power/Math.max(v,.5))/k.mass:throttle<0&&c.speed<1?throttle*.6*k.fmax/k.mass:v>.4?-dir*(.55+.012*v):0;
  push-=dir*Math.min(brake*k.brakeA+(v>0?k.crr*9.81+.6*k.cdA*v*v/k.mass:0),v/dt);
  c.speed+=push*dt;if(Math.abs(target)<.1&&Math.abs(c.speed)<.2)c.speed=0;
  const L=p.wheelbase,steerMax=Math.min(k.steerLock,L*Math.min(k.muF,k.muR)*9.81*.95/Math.max(v*v,1)+k.peak*1.35),want=clamp(diff*1.6,-1,1)*steerMax;
  c.steer+=clamp(want-c.steer,-k.steerRate*dt,k.steerRate*dt);
  c.h+=c.speed*Math.tan(c.steer)/L*dt;
  driveCar(c,dt);
  const sh=Math.sin(c.h),ch=Math.cos(c.h),front=carGroundHeight(c.x+sh*p.a,c.z+ch*p.a),rear=carGroundHeight(c.x-sh*p.b,c.z-ch*p.b);
  p.pitch=-Math.atan2(front-rear,p.wheelbase);p.roll=0;p.y=(front+rear)/2+k.cg*Math.cos(p.pitch);c.y=p.y-k.cg;
  p.vx=sh*c.speed;p.vz=ch*c.speed;p.vy=p.yawV=p.pitchV=p.rollV=0;p.rolling=p.freeActive=false;p.dig=0;p.lastX=c.x;p.lastZ=c.z;p.lastSpeed=c.speed;
  p.accel=p.slip=p.beta=p.impact=p.airTime=p.wheelspin=0;p.grounded=p.wheels.length;p.rest=null;p.restT=0;
  for(const w of p.wheels){w.contact=true;w.offset=0;w.slipSpin=0;w.skidEffect=0;w.lastLength=undefined;w.alpha=undefined;w.spin+=c.speed/w.r*dt;}
  if(typeof soilCarFar==='function'&&soilCarFar)soilCarFar(c,p,dt);   // G7-b: um contato por eixo, simplificado, também no LOD de simulação (solo-pbr.js; null com ?nosoil2=1)
}
function advanceCarPhysics(c,dt,input){
  const p=ensureCarPhysics(c),ox=c.x,oz=c.z;
  c.crashCd=Math.max(0,c.crashCd-dt);
  const idle=SIM_LOD.enabled&&c!==player.car&&!c.control&&!input.handbrake&&Math.abs(input.throttle||0)<.01&&(input.park||input.brake>.1);
  if(p.rest){if(idle&&carStillResting(c,p,input))return;p.rest=null;p.restT=0;}
  const drive=typeof damageDriveInput==='function'?damageDriveInput(c,input):input;      // motor machucado entrega menos (damage.js); sem dano é a mesma entrada
  roadRefY=c.y;   // lote 2 (pontes): quem passa por baixo de uma ponte anda no chão, quem passa em cima no tabuleiro (roadSurfaceAt, terrain.js)
  try{CarPhysics.step(c,c===player.car?drive:{...drive,maxSpeed:(c.handling||{}).maxSpeed||46,slipScale:.4},dt,sampleCarGround);}finally{roadRefY=undefined;}   // o jogador anda no limite do próprio carro (perfil em car-physics-core.js)
  if(typeof soilCarStep==='function'&&soilCarStep)soilCarStep(c,p,dt);   // G7: um ContactEvent por roda no passo fixo, com a carga real do solver (null com ?nosoil2=1)
  if(typeof waterVehicleForces==='function')waterVehicleForces(c,p,dt);   // G5: arrasto/empuxo de casco com a onda real (water.js; no-op com ?noocean2=1 ou fora d'água)
  if(carGroundHeight(c.x,c.z)<-1.6){c.x=ox;c.z=oz;p.vx*=.5;p.vz*=.5;CarPhysics.syncSpeed(c);}
  for(let pass=0;pass<2;pass++)for(const [cx,cz] of carCircles(c)){
    const q={x:cx,z:cz},hit=pushOut(q,c.cr,nearby(cx,cz),c.y);
    if(!hit)continue;
    const correction=Math.hypot(q.x-cx,q.z-cz);
    const impact=CarPhysics.collide(c,null,hit.nx,hit.nz,correction,cx-hit.nx*c.cr,cz-hit.nz*c.cr);
    if(p.bike)CarPhysics.bikeHit(c,impact,null,hit.nx,hit.nz);else physicsCrash(c,impact);        // moto: cai (e o piloto sai) em vez de só machucar; ver bike-crash.js
    if(impact>3)CarPhysics.crashKick(c,hit.nx,hit.nz,impact);              // batida lateral forte em carro alto pode capotar
    if(typeof applyVehicleDamage==='function'){const bx=hit.box,thin=bx&&Math.max(bx.x1-bx.x0,bx.z1-bx.z0)<1.3;applyVehicleDamage(c,impact,null,cx-hit.nx*c.cr,cz-hit.nz*c.cr,hit.nx,hit.nz,{kind:thin?'pole':'wall'});}
  }
  /* capotamento: p.hits = um evento por quique de carroceria (teto/lateral/assoalho; dv em m/s); a raspagem não gera evento. Mesmo caminho de dano da queda ('land' já amassa o teto de carro capotado) */
  if(p.hits&&p.hits.length){let hi=p.impact,peak=null;for(const h of p.hits)if(h.dv>=hi){hi=h.dv;peak=h;}p.hits.length=0;if(hi>0){physicsCrash(c,hi);if(typeof applyVehicleDamage==='function'&&hi>4)applyVehicleDamage(c,hi,null,c.x,c.z,undefined,undefined,{kind:'land',ev:peak});}p.impact=0;}
  else if(p.impact){physicsCrash(c,p.impact);if(typeof applyVehicleDamage==='function'&&p.impact>9)applyVehicleDamage(c,p.impact,null,c.x,c.z,undefined,undefined,{kind:'land'});p.impact=0;}
  p.lastX=c.x;p.lastZ=c.z;
  if(p.bike)flushBikeFall(c);
  if(idle)settleCarRest(c,p,input,dt);else p.restT=0;
}
/* COMANDOS DE DIREÇÃO — o mesmo formato para jogador, motoristas (NPC) e testes:
   { throttle: -1..1 (negativo = ré), brake: 0..1, steer: -1..1 (positivo = esquerda), handbrake, park }.
   setCarControl(c, comandos | (c,dt)=>comandos) assume o volante de qualquer carro; setCarControl(c, null) devolve. */
function driveCommand(cmd){
  const axis=(v,min)=>Number.isFinite(+v)?clamp(+v,min,1):0;
  return{throttle:axis(cmd.throttle,-1),brake:axis(cmd.brake,0),steer:axis(cmd.steer,-1),handbrake:!!cmd.handbrake,park:!!cmd.park};
}
function setCarControl(c,control){c.control=control||null;if(c.control)c.sleep=false;}
function driveVehicle(c,dt,cmd){
  const other=c.control;
  advanceCarPhysics(c,dt,driveCommand((typeof other==='function'?other(c,dt):other)||cmd));
}
function driveCarAI(c,dt,target,diff){
  const p=ensureCarPhysics(c),error=target-c.speed;
  let throttle=clamp(error/4,-1,1),brake=0;
  if(c.speed*error<0&&Math.abs(c.speed)>.4){brake=clamp(Math.abs(error)/5,0,1);throttle=0;}
  driveVehicle(c,dt,{throttle,brake,steer:clamp(diff*1.6,-1,1)*(target<0?-1:1),park:Math.abs(target)<.1&&Math.abs(c.speed)<.2});
}
function drivePlayerPhysics(c,dt){
  ensureCarPhysics(c);
  const forward=!!keys.KeyW,back=!!keys.KeyS;
  let throttle=0,brake=0;
  if(forward&&back)brake=1;
  else if(forward){if(c.speed<-.6)brake=1;else throttle=1;}
  else if(back){if(c.speed>.6)brake=1;else throttle=-.65;}
  const handbrake=!!keys.Space||vehicleCabinParked(c);
  if(!vehicleCabinEngineOn(c)||vehicleCabinParked(c))throttle=0;
  driveVehicle(c,dt,{throttle,brake,handbrake,steer:(keys.KeyA?1:0)-(keys.KeyD?1:0),park:handbrake&&Math.abs(c.speed)<.2});
}
function resolvePhysicsCars(a,b){
  if(!usesCarPhysics(a)||!usesCarPhysics(b))return false;
  const pa=ensureCarPhysics(a),pb=ensureCarPhysics(b);
  if(Math.abs(pa.y-pb.y)>Math.max(1.4,(pa.cfg.cg+pb.cfg.cg)*1.4))return true;
  if(Math.hypot(a.x-b.x,a.z-b.z)>(a.len+b.len)/2+1)return true;
  let depth=0,nx=0,nz=0,px=0,pz=0;
  for(const [ax,az]of carCircles(a))for(const [bx,bz]of carCircles(b)){
    const dx=ax-bx,dz=az-bz,d=Math.hypot(dx,dz),pen=a.cr+b.cr-d;
    if(pen>depth){depth=pen;nx=d>.0001?dx/d:Math.cos(a.h);nz=d>.0001?dz/d:-Math.sin(a.h);px=(ax+bx)/2;pz=(az+bz)/2;}
  }
  if(depth>0){
    a.simHold=b.simHold=3;a.simFar=b.simFar=false;                  // batida precisa do solver nos dois
    const impact=CarPhysics.collide(a,b,nx,nz,depth,px,pz);
    if(!pa.bike)physicsCrash(a,impact);if(!pb.bike)physicsCrash(b,impact);
    if(impact>3){const ma=pa.cfg.mass,mb=pb.cfg.mass;CarPhysics.crashKick(a,nx,nz,impact*mb/(ma+mb));CarPhysics.crashKick(b,-nx,-nz,impact*ma/(ma+mb));}   // o mais leve/alto leva a pior
    if(typeof applyVehicleDamage==='function'){applyVehicleDamage(a,impact,b,px,pz,nx,nz);applyVehicleDamage(b,impact,a,px,pz,-nx,-nz);}
    if(impact>2){const pc=a===player.car?a:b===player.car?b:null;if(pc)carHitCrime(pc,pc===a?b:a);}
    if(pa.bike||pb.bike){if(pa.bike)CarPhysics.bikeHit(a,impact,b,nx,nz);if(pb.bike)CarPhysics.bikeHit(b,impact,a,-nx,-nz);flushBikeFall(a);flushBikeFall(b);}   // depois do crime: a viatura ainda conta como em serviço
  }
  return true;
}
function renderCarPhysics(c){
  const p=ensureCarPhysics(c),u=c.mesh.userData,k=p.cfg;
  if(p.bike){
    // moto: inclina em torno da linha de contato com o chão (como na vida real), não em torno do centro de massa
    c.mesh.position.set(c.x,p.y-k.cg+(p.lift||0),c.z);        // lift: empinar/deitada, o eixo/lado que fica no chão não afunda
  }else{
    const offset=CarPhysics.rotate({x:0,y:k.cg,z:p.centerZ},c.h,p.pitch,p.roll);
    c.mesh.position.set(c.x-offset.x,p.y-offset.y,c.z-offset.z);
  }
  c.mesh.rotation.set(p.pitch,c.h,p.roll,'YXZ');u.tilt.rotation.set(0,0,0);
  for(let i=0;i<u.wheels.length;i++){
    const w=u.wheels[i],r=p.wheels[i];
    // altura da roda vem direto do curso da suspensão calculado na física (sempre dentro do limite): a roda nunca sai do chassi
    w.pivot.position.y=r.y+clamp(r.offset,-k.sag,k.travel);
    if(p.bike)w.pivot.rotation.y=w.front?clamp(c.steer,-.45,.45)*.6:0;
    else{
      const turn=CarPhysics.wheelSteer(k,w.front,c.steer),sign=Math.sign(turn);
      const radius=p.wheelbase/Math.max(.001,Math.abs(Math.tan(turn)));
      w.pivot.rotation.y=sign*Math.atan(p.wheelbase/Math.max(.5,radius-sign*r.x*(w.front?1:-1)));
    }
    // giro = ângulo real da física (proporcional à velocidade). O passo por quadro é limitado para a roda não "piscar" em alta velocidade.
    // O sinal é o mesmo nos dois lados: a roda do lado esquerdo só está virada 180° em torno do eixo vertical.
    const d=r.spin-(w.lastSpin===undefined?r.spin:w.lastSpin);w.lastSpin=r.spin;
    w.vis=(w.vis||0)+clamp(d,-1.45,1.45);
    w.w.rotation.x=w.vis;
  }
}
function recoverPlayerCar(){
  const c=player.car;if(!c||!usesCarPhysics(c))return;
  if(Math.abs(c.speed)>1){toast('Pare o carro para reposicionar',1400);return;}
  c.speed=0;if(typeof repairVehicle==='function')repairVehicle(c);c.physics=null;ensureCarPhysics(c);renderCarPhysics(c);toast('Carro reposicionado e consertado',1400);
}
addEventListener('keydown',e=>{if(e.code==='Backspace'&&started&&!paused&&player.car){e.preventDefault();if(!e.repeat)recoverPlayerCar();}});
