/* NEON COAST — Laço principal do jogo */
'use strict';
/* ============================ LOOP ============================ */
let last=performance.now(),trafficT=0,hudT=0,wasFav=false,lastZone='';
let inspectorPublishAt=0;const runtimeInspectorEnabled=new URLSearchParams(location.search).has('test');
if(runtimeInspectorEnabled)addEventListener('keydown',event=>{
  if(event.code!=='F7'||event.repeat||!started||paused||!SceneRuntime.city)return;
  event.preventDefault();
  const pos=player.car||player;
  toast(testarOndaCosteira(pos.x,pos.z)?'O mar está recuando.':'Aproxime-se da costa para testar a onda.',3000);
});
function publishRuntimeInspector(now) {
  if (!runtimeInspectorEnabled || !started || now - inspectorPublishAt < 500) return;
  inspectorPublishAt = now;
  const px=player.car?player.car.x:player.x,pz=player.car?player.car.z:player.z;
  const policeUnits=copCars().slice(0,200).map(c=>({unit:c.unit,x:c.x,z:c.z,speed:Number(c.speed)||0,chase:!!c.chase,modelId:c.modelId||''}));
  const footOfficers=officers.slice(0,20).map(o=>({unit:o.car&&o.car.unit||'rp',x:o.x,z:o.z,speed:0,chase:!!(o.car&&o.car.chase),modelId:o.a&&o.a.type&&o.a.type.id||'',state:o.state||''}));
  const civilians = peds.slice(0, 150).map(n => ({
    id: 'npc_' + n.inspectorId, mode: n.mode, profile: n.spawnProfile, x: n.x, z: n.z,
    speed: Math.hypot(n.vx, n.vz), baseSpeed: n.speed, modelId: n.actor?.type?.id || '', state: n.ph
  }));
  fetch('__engine/runtime-state',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({player:{x:px,z:pz,inVehicle:!!player.car,wanted:wantedStars()},police:policeUnits,officers:footOfficers,npcs:civilians})}).catch(()=>{});
}
function frame(now){
  requestAnimationFrame(frame);Prof.quadro();
  const elapsed=Math.max(0,(now-last)/1000);const dt=Math.min(0.05,elapsed)*(selectionWheel.open||vehicleCabinPanel.open?0.15:1);adaptResolution(now-last);last=now;
  if(paused)window.vehicleAccess.update(Math.min(.05,elapsed));
  updateVehicleCabinPanel();
  if(!paused&&started){
    Env.advance(dt);windU.value=Env.t;   /* relógio único do mundo (respeita pausa/câmera lenta) */
    updateSky(dt);applySwamp();
    if(player.car){player.mesh.visible=false;if(player.actor)player.actor.group.visible=false;}else if(player.trans)updateVehicleTransition(dt);else if(!window.vehicleAccess.active)updateFoot(dt);
    updateCarDoors(dt);
    if(player.dead){player.deadT-=dt;if(player.deadT<=0)respawn();}
    else{player.regenDelay=Math.max(0,player.regenDelay-dt);if(player.regenDelay<=0&&player.hp<100)player.hp=Math.min(100,player.hp+2.5*dt);}
    Prof.begin('carros');updateCars(dt);Prof.end('carros');
    atualizarMarcasAreia(player,cars);
    if(LEGACY_CITY){updatePeds(dt);updateGators(dt);updatePolice(dt);updateGameLogic(dt);}
    updatePlayerSeat(dt);updateVehicleInteractions(dt);updateVehicleCabin(dt);updateWeapons(dt);
    {const zn=zoneName(player.car?player.car.x:player.x,player.car?player.car.z:player.z);if(zn!==lastZone){if(lastZone)toast(zn==='Pântano'?'PÂNTANO — cuidado com os jacarés!':favelaMask(player.car?player.car.x:player.x,player.car?player.car.z:player.z)>0.25?zn.toUpperCase()+' — a viatura não sobe, a polícia vem a pé':zn.toUpperCase(),2600);lastZone=zn;}}
    if(obj)updateObjective(dt);
    if(!window.vehicleAccess.camera(dt))updateCamera(dt);
    climaMapa.enquadrar();
    Prof.begin('vegetacao');updateVegetationCulling();Prof.end('vegetacao');
    if(LEGACY_CITY){updateTrafficLights(dt);manageTraffic(dt);}
    window.vehicleAccess.update(Math.min(.05,elapsed));
    const fx=camTarget.x,fz=camTarget.z;
    sunLight.target.position.set(fx,0,fz);sunLight.position.set(fx+sunDir.x*160,Math.max(sunDir.y,0.15)*160,fz+sunDir.z*160);
    if(typeof updateNeonCSM==='function')updateNeonCSM();
    if(player.car){const c=player.car,sx=Math.sin(c.h),sz=Math.cos(c.h),gy=c.physics?c.physics.y-c.physics.cfg.cg:Hq(c.x,c.z);carSpot.intensity=vehicleCabinHeadlightIntensity(c,nightF)*2.6;carSpot.position.set(c.x+sx*2,gy+1,c.z+sz*2);carSpot.target.position.set(c.x+sx*22,gy,c.z+sz*22);}else carSpot.intensity=0;
    sunMesh.position.copy(camera.position).addScaledVector(sunDir,2000);moonMesh.position.copy(camera.position).addScaledVector(moonDir,2000);stars.position.copy(camera.position);
    updateWaterVisual(now,player,cars);
    lhBeam.rotation.y=now/1500;
    hudT+=dt;
    const px=player.car?player.car.x:player.x,pz=player.car?player.car.z:player.z,hd=player.car?player.car.h:player.h;
    drawMinimap(px,pz,cam.a,hd);
    hurtFlash=Math.max(0,hurtFlash-dt*1.8);
    const low=player.hp<30?(0.35+0.25*Math.sin(now/180))*(1-player.hp/30):0;
    $('vignette').style.opacity=Math.max(hurtFlash,low);
    if(hudT>0.08){hudT=0;
      $('money').textContent='$'+money.toLocaleString('pt-BR');$('clock').textContent=clockStr();
      $('zone').textContent=zoneName(px,pz);policeHud();
      $('speedo').style.display=player.car?'block':'none';if(player.car)$('spd').textContent=Math.round(Math.abs(player.car.speed)*3.6);
      $('hpBar').style.width=player.hp+'%';$('hpTxt').textContent=Math.ceil(player.hp);$('stBar').style.width=player.stam+'%';
      const pr=$('prompt'),access=window.vehicleAccess.find(),iaPrompt=!player.car&&!player.trans&&!player.dead&&typeof Interactions!=='undefined'&&Interactions.game?Interactions.game.promptFor(nearestCar()):null;
      if(player.grabbedBy){pr.style.display='block';pr.innerHTML='Aperte <kbd>ESPAÇO</kbd> repetidamente para se soltar!';}
      else if(player.dead)pr.style.display='none';
      else if(player.car){pr.style.display='block';pr.innerHTML='<kbd>F</kbd> Sair do carro';}
      else if(player.trans)pr.style.display='none';
      else if(window.vehicleAccess.active)pr.style.display='none';
      else if(access){pr.style.display='block';pr.innerHTML=access.kind==='trunk'?'<kbd>E</kbd> Abrir porta-malas':'<kbd>E</kbd> Abrir capô';}
      else if(iaPrompt){pr.style.display='block';pr.innerHTML=iaPrompt;}
      else if(nearestCar()){pr.style.display='block';pr.innerHTML='<kbd>F</kbd> Entrar no carro';}
      else pr.style.display='none';
    }
    updateAudio();
  }
  updateRadio(elapsed);
  updateSfx(elapsed);
  publishRuntimeInspector(now);
  if(selectionWheel.open&&(player.dead||player.trans||paused||player.car!==selectionWheel.car))closeSelectionWheel(false);
  updateMenuPreview(elapsed);
  updatePhonePreview(elapsed);
  if(!SceneRuntime.loading){Prof.begin('render');postRender(typeof weaponAim==='function'&&weaponAim());Prof.end('render');}
}
updateSky(0);if(LEGACY_CITY&&!TestTrack.active)newObjective();else $('objective').hidden=true;camera.position.set(0,6,0);
window.__game={setHour:h=>{climaMapa.fixarHora(h);},player,cars,peds,gators,cam,scene,renderer,THREE,Hq,hurt,inWater,nearestWater,keys,get obj(){return obj;},start:startGame,interact,
  step:dt=>{updateFoot(dt);if(player.dead){player.deadT-=dt;if(player.deadT<=0)respawn();}else{player.regenDelay=Math.max(0,player.regenDelay-dt);if(player.regenDelay<=0&&player.hp<100)player.hp=Math.min(100,player.hp+2.5*dt);}updateCars(dt);updateGators(dt);updatePolice(dt);},police,crime,copCars,UNITS,officers,EMS,emsCall,spawnUnit,prefetchUnit,vehReady,skinReady,loadSkin,makeActor,animateActor,loadVehicleType,ifpReady,findClip,AnimPlayer,EMOTES,cycleEmote,cycleOutfit,updateNpcDriver,vehicleSeat};
requestAnimationFrame(frame);
Object.assign(window.__game,{radio,radioReady,trafficReady,trafficModels,assetCatalogReady,weaponReady,weapons,equipWeapon,updateWeapons,fireWeapon,updatePlayerSeat,updateRadio,changeStation,toggleRadio,leaveCar,makeVehicleMesh,applyVehDims,Car,animateSeatedActor});
