// Testes do dano dos veículos (lógica pura, sem navegador nem assets): node tools/test-damage.js
//  1) damage-model.js: estágios por energia, motor -> fogo -> explosão, limite de peças soltas, potência
//  2) fiação: applyVehicleDamage é chamada nos caminhos de colisão (parede, carro x carro, capotamento/queda) e damage.js carrega
//  3) damage.js carregado num sandbox com stubs: batidas frontal/lateral/traseira de jogador e trânsito mexem nas zonas
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.resolve(__dirname, '..');
const M = require('../js/entities/damage-model.js');
let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('FALHOU: ' + msg); } else console.log('ok: ' + msg); };
const seeded = seed => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const mid = () => 0.5;

/* ---------- 1. modelo ---------- */
{
  ok(M.severity(1500, Infinity, 20) > M.severity(1500, Infinity, 10) * 3.5, 'severidade cresce com o quadrado da velocidade');
  ok(M.severity(1500, 12000, 15) > M.severity(12000, 1500, 15) * 3, 'carro leve batendo em caminhão sente muito mais que o caminhão');
  ok(Math.abs(M.energy(1500, Infinity, 10) - 75000) < 1, 'energia: parede 1500 kg a 10 m/s = 75 kJ');
  const front = (v, om, R) => { const st = M.createState(); const r = M.applyHit(st, { side: 'front', s: M.severity(1500, om, v, 1), lat: 0.1, along: 0.9, high: 0.4 }, R || mid); return { st, r }; };
  const a = front(7), b = front(11), c = front(14), d = front(20), e = front(26);
  ok(M.stageOf('bumperF', a.st.z.bumperF) === 1 && a.st.eng === 1, 'batida fraca (7 m/s): só amassa o para-choque, motor intacto');
  ok(M.stageOf('bumperF', b.st.z.bumperF) === 2, 'batida média (11 m/s): para-choque solta/pende');
  ok(M.stageOf('bumperF', c.st.z.bumperF) >= 2 && M.stageOf('hood', c.st.z.hood) >= 1, 'batida 14 m/s: para-choque solto e capô amassado');
  ok(M.stageOf('bumperF', d.st.z.bumperF) === 3 && M.stageOf('hood', d.st.z.hood) >= 2, 'batida forte (20 m/s): para-choque desprende e capô abre');
  ok(M.stageOf('glassF', d.st.z.glassF) >= 1 && M.stageOf('lampFL', d.st.z.lampFL) >= 1, 'batida forte: para-brisa trinca e farol quebra');
  ok(M.stageOf('hood', e.st.z.hood) === 3, 'batida violenta (26 m/s): capô arrancado');
  ok(e.st.eng < d.st.eng && d.st.eng < b.st.eng && b.st.eng <= a.st.eng, 'HP do motor cai com a energia da batida');
  ok(d.st.eng < M.ENGINE_DEAD + 0.05 && e.st.eng < M.ENGINE_DEAD, 'frontal forte derruba o motor perto/abaixo de 25%');
  // acúmulo: duas batidas médias fazem o estrago de uma grande
  const st = M.createState(); for (let i = 0; i < 3; i++) M.applyHit(st, { side: 'front', s: M.severity(1500, Infinity, 9), lat: 0, along: 1, high: 0.4 }, mid);
  ok(M.stageOf('bumperF', st.z.bumperF) >= 2, 'danos pequenos se acumulam até soltar o para-choque');
  // traseira e lateral
  const rear = M.createState(); M.applyHit(rear, { side: 'rear', s: 1, lat: 0, along: -1, high: 0.4 }, mid);
  ok(M.stageOf('bumperR', rear.z.bumperR) === 3 && rear.eng === 1 && rear.z.bumperF === 0, 'batida traseira solta o para-choque traseiro e não machuca o motor');
  const side = M.createState(); M.applyHit(side, { side: 'left', s: 0.9, lat: 1, along: 0.1, high: 0.5, doorSide: 'left' }, mid);
  ok(side.z.sideL > 0.5 && M.stageOf('door', side.z.door) >= 2 && side.eng === 1, 'batida lateral amassa lataria e abre a porta do lado');
  const roof = M.createState(); M.applyHit(roof, { side: 'roof', s: 0.8 }, mid);
  ok(roof.z.roof >= 0.5 && roof.z.glassF > 0.3, 'teto no chão amassa o teto e trinca vidros');
  // motor: potência, falha, fogo, explosão
  const p0 = M.createState();
  ok(M.enginePower(p0) === 1 && M.enginePower(null) === 1, 'sem dano a potência é exatamente 1 (baseline da física não muda)');
  p0.eng = 0.4; ok(M.enginePower(p0) < 1 && M.enginePower(p0) > 0, 'motor < 50%: perde potência');
  const s1 = M.createState(); s1.eng = 0.4; const ev1 = []; for (let t = 0; t < 30; t += 0.05) ev1.push(...M.stepEngine(s1, 0.05, seeded(7)));
  ok(ev1.includes('smoke') && ev1.includes('stall') && !ev1.includes('dead'), 'motor 40%: fumaça e falhas intermitentes, ainda não morreu');
  const s2 = M.createState(); s2.eng = 0.2; const ev2 = []; let tFire = -1, tBoom = -1, T = 0;
  for (; T < 60; T += 0.05) { const e = M.stepEngine(s2, 0.05, mid); ev2.push(...e); if (e.includes('fire')) tFire = T; if (e.includes('explode')) { tBoom = T; break; } }
  ok(ev2.indexOf('smoke') >= 0 && ev2.indexOf('dead') > ev2.indexOf('smoke') && ev2.indexOf('fire') > ev2.indexOf('dead') && ev2.indexOf('explode') > ev2.indexOf('fire'), 'motor < 25%: fumaça -> morre -> pega fogo -> explode (nessa ordem)');
  ok(tBoom - tFire > 4 && tBoom - tFire < 20, 'explosão vem alguns segundos depois do fogo (' + (tBoom - tFire).toFixed(1) + ' s)');
  ok(M.enginePower(s2) === 0 && s2.exploded && s2.tank === 0, 'após explodir: sem potência, tanque vazio, carcaça');
  const s3 = M.createState(); s3.eng = 0.1; for (let t = 0; t < 5; t++) M.stepEngine(s3, 1, mid);
  ok(s3.burning && M.extinguish(s3) && !s3.burning && M.stepEngine(s3, 5, mid).every(x => x !== 'explode'), 'fogo apagado (água/extintor) não explode');
  const s4 = M.createState(); s4.eng = 0.1; s4.wet = true; const ev4 = []; for (let t = 0; t < 30; t += 0.25) ev4.push(...M.stepEngine(s4, 0.25, mid));
  ok(!ev4.includes('explode'), 'carro na água não explode');
  const x1 = M.createState(); M.igniteFrom(x1, 0.55, () => 0.1); ok(x1.eng < 1 && x1.igniteIn >= 0, 'explosão vizinha pode acender outro carro');
  ok(M.blastFalloff(0) === 1 && M.blastFalloff(M.BLAST_RADIUS) === 0 && M.blastFalloff(5) < 1 && M.blastFalloff(5) > M.blastFalloff(8), 'dano em área decai com a distância');
  // limite de peças soltas
  const lim = M.createPartLimit(); const ev = []; for (let i = 0; i < 40; i++) ev.push(...lim.add({ i }));
  ok(M.MAX_FLYING_PARTS === 24 && lim.size === 24 && ev.length === 16 && ev[0].i === 0 && lim.list[0].i === 16, 'no máximo 24 peças soltas; a mais antiga é reaproveitada');
}

/* ---------- 2. fiação (texto dos arquivos) ---------- */
{
  const rd = f => fs.readFileSync(path.join(root, f), 'utf8');
  const cp = rd('js/entities/car-physics.js'), dm = rd('js/entities/damage.js'), html = rd('index.html');
  const calls = (cp.match(/applyVehicleDamage\(/g) || []).length;
  ok(/function advanceCarPhysics[\s\S]*pushOut[\s\S]*applyVehicleDamage\(c,impact,null,[^)]*\{kind:thin\?'pole':'wall'\}/.test(cp), 'car-physics.js: batida em parede/poste chama applyVehicleDamage');
  ok(/function resolvePhysicsCars[\s\S]*applyVehicleDamage\(a,impact,b,[\s\S]*applyVehicleDamage\(b,impact,a,/.test(cp), 'car-physics.js: carro x carro chama applyVehicleDamage nos dois');
  ok(/p\.hits&&p\.hits\.length[\s\S]*applyVehicleDamage\(c,hi,null,[^)]*kind:'land'/.test(cp), 'car-physics.js: p.hits (capotamento/quique) chama applyVehicleDamage');
  ok(/else if\(p\.impact\)[\s\S]*applyVehicleDamage\(c,p\.impact,null,[^)]*kind:'land'/.test(cp), 'car-physics.js: queda (p.impact) chama applyVehicleDamage');
  ok(calls >= 5, 'car-physics.js: ' + calls + ' chamadas de applyVehicleDamage');
  ok(/damageDriveInput\(c,input\)/.test(cp) && /function damageDriveInput/.test(dm), 'a potência do motor machucado entra pelo damageDriveInput');
  for (const fn of ['applyVehicleDamage', 'repairVehicle', 'captureVehicleDamage', 'restoreVehicleDamage', 'disposeDeform', 'updateDamageEffects', 'damageDriveInput', 'detachWheel'])
    ok(new RegExp('function ' + fn + '\\b').test(dm), 'damage.js define ' + fn);
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]), i = f => scripts.indexOf(f);
  ok(i('js/entities/damage-model.js') >= 0 && i('js/entities/damage-model.js') < i('js/entities/damage.js'), 'index.html: damage-model.js carrega antes de damage.js');
  ok(i('js/entities/damage.js') < i('js/gameplay/update.js') && i('js/entities/car-physics-core.js') < i('js/entities/damage.js'), 'index.html: damage.js carrega depois do core e antes de update.js');
}

/* ---------- 3. damage.js num sandbox: carrega sem erro e as batidas mexem nas zonas ---------- */
{
  const dummy = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : dummy(), apply: () => dummy(), construct: () => dummy(), set: () => true });
  const rnd = Math.random, sandbox = { console, Math, Float32Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, Object, Array, Number, Infinity, THREE: dummy(), VehDamageModel: M, document: dummy(), scene: dummy(),
    camera: { position: { x: 0, y: 0, z: 0 } }, player: { car: null, dead: false }, cars: [], peds: [], vehReady: {}, WL: -0.05, shake: 0,
    R2: (a, b) => a + (b - a) * rnd(), Hq: () => 0, toast: () => {}, paintHex: undefined };
  vm.createContext(sandbox);
  let loadErr = null;
  try { vm.runInContext(fs.readFileSync(path.join(root, 'js/entities/damage.js'), 'utf8') + '\n;this.__api = { applyVehicleDamage, dmgState, damageDriveInput, repairVehicle, updateDestruction, engineActive, captureVehicleDamage };', sandbox, { filename: 'damage.js' }); }
  catch (e) { loadErr = e; }
  ok(!loadErr, 'damage.js carrega sem ReferenceError' + (loadErr ? ' (' + loadErr.message + ')' : ''));
  if (!loadErr) {
    const api = sandbox.__api;
    const mk = (id, ai) => ({ x: 1000, z: 1000, h: 0, speed: 0, len: 4.4, dims: { width: 1.9, height: 1.5, len: 4.4 }, ai, mesh: { userData: {} }, modelId: 'teste_' + id,
      physics: { cfg: { mass: 1500, cg: 0.55, deform: 0.8 }, vx: 0, vz: 0, vy: 0, y: 0.6, roll: 0, pitch: 0, centerZ: 0, wheels: [] } });
    const hit = (c, v, side) => {                   // ponto de contato e normal (empurra o carro para fora), no mundo; h = 0: frente = +z, esquerda = +x
      const P = { front: [0, 2.2, 0, -1], rear: [0, -2.2, 0, 1], left: [0.95, 0, -1, 0], right: [-0.95, 0, 1, 0] }[side];
      api.applyVehicleDamage(c, v, null, c.x + P[0], c.z + P[1], P[2], P[3], { kind: 'wall' });
    };
    for (const [label, ai] of [['jogador', false], ['trânsito', true]]) {
      for (const [side, zone] of [['front', 'bumperF'], ['rear', 'bumperR'], ['left', 'sideL'], ['right', 'sideR']]) {
        let any = true;
        for (const v of [10, 17, 25]) { const c = mk(label + side + v, ai); if (!ai) sandbox.player.car = c; hit(c, v, side); sandbox.player.car = null; const z = c.dmg && c.dmg.zn && c.dmg.zn.z[zone]; any = any && z > 0; if (v === 25) ok(z > 0.4, label + ' ' + side + ' 25 m/s: zona ' + zone + ' = ' + (z || 0).toFixed(2)); }
        ok(any, label + ' ' + side + ': 10, 17 e 25 m/s aplicam dano em ' + zone);
      }
      const c1 = mk('f25' + label, ai); hit(c1, 25, 'front');
      const zn = c1.dmg.zn;
      ok(M.stageOf('bumperF', zn.z.bumperF) === 3 && M.stageOf('hood', zn.z.hood) >= 2 && zn.eng < 0.3 && c1.dmg.front > 0.3, label + ': frontal a 25 m/s desprende para-choque, abre o capô e ferra o motor');
      const c2 = mk('f10' + label, ai); hit(c2, 10, 'front');
      ok(c2.dmg.zn.z.bumperF > 0 && c2.dmg.zn.eng > 0.8 && api.damageDriveInput(c2, { throttle: 1 }).throttle === 1, label + ': frontal a 10 m/s só machuca a lataria (potência intacta)');
      const inp = { throttle: 1, brake: 0 }; ok(api.damageDriveInput(mk('x', ai), inp) === inp, label + ': carro sem dano passa a MESMA entrada à física');
      ok(api.damageDriveInput(c1, { throttle: 1, brake: 0 }).throttle < 1, label + ': motor ferrado reduz a aceleração');
      // 'land' (capotamento): teto
      const c3 = mk('land' + label, ai); c3.physics.roll = Math.PI; api.applyVehicleDamage(c3, 14, null, c3.x, c3.z, undefined, undefined, { kind: 'land' });
      ok(c3.dmg && c3.dmg.zn.z.roof > 0.2, label + ': queda de capotado amassa o teto');
      // motor -> fogo -> explosão pelo laço do jogo (cars precisa conter o carro)
      sandbox.cars.length = 0; sandbox.cars.push(c1); c1.dmg.zn.eng = 0.1; Math.random = () => 0.4;
      let boom = false; for (let t = 0; t < 40 && !boom; t += 0.1) { try { api.updateDestruction(0.1); } catch (e) { ok(false, 'updateDestruction lançou: ' + e.message); break; } boom = c1.dmg.zn.exploded; }
      Math.random = rnd; ok(boom && c1.wreck, label + ': motor morto -> fogo -> explosão -> carcaça (wreck)');
      ok(api.damageDriveInput(c1, { throttle: 1, brake: 0 }).throttle === 0, label + ': carcaça não acelera');
      api.repairVehicle(c1); ok(!c1.dmg && !c1.wreck, label + ': conserto zera o dano');
      sandbox.cars.length = 0;
    }
  }
}
console.log(fails ? '\n' + fails + ' FALHA(S)' : '\nTudo certo.');
process.exit(fails ? 1 : 0);
