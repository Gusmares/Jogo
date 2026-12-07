/* SPIKE Fase 3 — Jolt Physics (WASM) em Node, SEM tocar no jogo. Responde 3 perguntas com números:
     1. quanto custa carregar o WASM?            2. quanto custa um veículo por passo (1, 20, 100 carros)?
     3. um carro com a carroceria 3D capota ao raspar numa guia (tombamento por contato), o que o núcleo atual só aproxima?
   Uso: node engine/spikes/jolt-vehicles.mjs [--json]   Imprime uma linha "BENCH {json}" no fim (todas as métricas "menor é melhor", exceto as que terminam em _ok). */
import { createRequire } from 'module';
const t0 = performance.now();
const mod = await import('jolt-physics'); const Jolt = await mod.default();
const tCarga = performance.now() - t0;
const L_STATIC = 0, L_MOVING = 1;
function criarMundo() {
  const of = new Jolt.ObjectLayerPairFilterTable(2); of.EnableCollision(L_STATIC, L_MOVING); of.EnableCollision(L_MOVING, L_MOVING);
  const bp = new Jolt.BroadPhaseLayerInterfaceTable(2, 2); bp.MapObjectToBroadPhaseLayer(L_STATIC, new Jolt.BroadPhaseLayer(0)); bp.MapObjectToBroadPhaseLayer(L_MOVING, new Jolt.BroadPhaseLayer(1));
  const s = new Jolt.JoltSettings(); s.mObjectLayerPairFilter = of; s.mBroadPhaseLayerInterface = bp; s.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(bp, 2, of, 2);
  const jolt = new Jolt.JoltInterface(s), sys = jolt.GetPhysicsSystem(), bi = sys.GetBodyInterface();
  return { jolt, sys, bi };
}
function caixaEstatica(W, hx, hy, hz, x, y, z) {
  const sh = new Jolt.BoxShape(new Jolt.Vec3(hx, hy, hz), 0.05, null);
  const b = W.bi.CreateBody(new Jolt.BodyCreationSettings(sh, new Jolt.RVec3(x, y, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Static, L_STATIC)); W.bi.AddBody(b.GetID(), Jolt.EActivation_DontActivate); return b;
}
/* carro sintético igual ao do bench do núcleo atual: 4,4 x 1,8 m, rodas r=0,33 em (±0,8; z ±1,35), ~1.400 kg, tração traseira */
function criarCarro(W, x, z, velInicial) {
  const caixa = new Jolt.BoxShapeSettings(new Jolt.Vec3(0.9, 0.35, 2.2), 0.05, null);
  const sh = new Jolt.OffsetCenterOfMassShapeSettings(new Jolt.Vec3(0, -0.35, 0), caixa).Create().Get();
  const bcs = new Jolt.BodyCreationSettings(sh, new Jolt.RVec3(x, 0.9, z), new Jolt.Quat(0, 0, 0, 1), Jolt.EMotionType_Dynamic, L_MOVING);
  bcs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia; bcs.mMassPropertiesOverride.mMass = 1400;
  const corpo = W.bi.CreateBody(bcs); W.bi.AddBody(corpo.GetID(), Jolt.EActivation_Activate);
  const vs = new Jolt.VehicleConstraintSettings(); vs.mMaxPitchRollAngle = 70 * Math.PI / 180;   // além disso as rodas perdem contato (capotou): a carroceria segue livre
  const pos = [[0.8, -0.2, 1.35], [-0.8, -0.2, 1.35], [0.8, -0.2, -1.35], [-0.8, -0.2, -1.35]];
  pos.forEach((p, i) => { const w = new Jolt.WheelSettingsWV(); w.mPosition = new Jolt.Vec3(p[0], p[1], p[2]); w.mSuspensionMinLength = 0.25; w.mSuspensionMaxLength = 0.5; w.mRadius = 0.33; w.mWidth = 0.22;
    w.mSuspensionSpring.mFrequency = 1.6; w.mSuspensionSpring.mDamping = 0.6; w.mMaxSteerAngle = i < 2 ? 0.5 : 0; w.mMaxBrakeTorque = 2200; w.mMaxHandBrakeTorque = i < 2 ? 0 : 4000; vs.mWheels.push_back(w); });
  const cs = new Jolt.WheeledVehicleControllerSettings(); cs.mEngine.mMaxTorque = 450; cs.mEngine.mMaxRPM = 6500;
  const d = new Jolt.VehicleDifferentialSettings(); d.mLeftWheel = 2; d.mRightWheel = 3; d.mDifferentialRatio = 3.6; d.mEngineTorqueRatio = 1; cs.mDifferentials.clear(); cs.mDifferentials.push_back(d);
  vs.mController = cs;
  const vc = new Jolt.VehicleConstraint(corpo, vs); vc.SetVehicleCollisionTester(new Jolt.VehicleCollisionTesterRay(L_MOVING));
  W.sys.AddConstraint(vc); W.sys.AddStepListener(new Jolt.VehicleConstraintStepListener(vc));
  if (velInicial) W.bi.SetLinearVelocity(corpo.GetID(), new Jolt.Vec3(0, 0, velInicial));
  return { corpo, vc, ctl: Jolt.castObject(vc.GetController(), Jolt.WheeledVehicleController) };
}
const dirigir = (W, c, f, r, b, h) => { c.ctl.SetDriverInput(f, r, b, h); if (f || r || b || h) W.bi.ActivateBody(c.corpo.GetID()); };   // Jolt deixa o corpo dormir: com comando, precisa acordar
const velZ = (W, c) => W.bi.GetLinearVelocity(c.corpo.GetID()).GetZ();
const subindo = (W, c) => { const r = c.corpo.GetRotation(); const q = [r.GetX(), r.GetY(), r.GetZ(), r.GetW()]; return 1 - 2 * (q[0] * q[0] + q[2] * q[2]); };   // componente Y do eixo "para cima" do carro (1 = de pé, <0 = de cabeça para baixo)
const out = { 'jolt.carga_wasm_ms': tCarga };

/* 1) aceleração em reta + custo de 1 carro */
{ const W = criarMundo(); caixaEstatica(W, 800, 1, 800, 0, -1, 0); const c = criarCarro(W, 0, 0);
  const dt = 1 / 60; let t = 0, t100 = null; for (let i = 0; i < 60 * 3; i++) { c.ctl.SetDriverInput(0, 0, 0, 0); W.jolt.Step(dt, 1); }   // assenta
  const ini = performance.now();
  for (let i = 0; i < 60 * 40; i++) { dirigir(W, c, 1, 0, 0, 0); W.jolt.Step(dt, 1); t += dt; if (t100 === null && velZ(W, c) * 3.6 >= 100) t100 = t; }
  out['jolt.passo_1carro_us'] = (performance.now() - ini) * 1000 / (60 * 40); out['ref.t0_100_s'] = t100 === null ? -1 : Number(t100.toFixed(2)); out['ref.vmax_kmh'] = Number((velZ(W, c) * 3.6).toFixed(0)); }

/* 2) escala: 20 e 100 carros andando (passo de 1/60 s) */
for (const N of [20, 100]) {
  const W = criarMundo(); caixaEstatica(W, 2000, 1, 2000, 0, -1, 0); const cs = []; for (let i = 0; i < N; i++) cs.push(criarCarro(W, (i % 10) * 12 - 60, Math.floor(i / 10) * 14 - 60));
  const dt = 1 / 60; for (let i = 0; i < 120; i++) W.jolt.Step(dt, 1);
  const ini = performance.now(), passos = 300; for (let i = 0; i < passos; i++) { for (const c of cs) dirigir(W, c, 0.7, (i % 120 < 60 ? 0.2 : -0.2), 0, 0); W.jolt.Step(dt, 1); }
  out['jolt.passo_' + N + 'carros_ms'] = (performance.now() - ini) / passos;
}

/* 3) tombamento por contato: a 90 km/h uma roda sobe numa rampa lateral de 35 graus. Resultado (07/12/2026): o carro inclina a ~70 graus (limite mMaxPitchRollAngle) e fica apoiado de lado; capotamento completo NÃO foi demonstrado (precisaria afinar atrito/centro de massa). */
{ const W = criarMundo(); caixaEstatica(W, 800, 1, 800, 0, -1, 0); { const sh = new Jolt.BoxShape(new Jolt.Vec3(2, 0.1, 300), 0.05, null), q = Jolt.Quat.prototype.sRotation(new Jolt.Vec3(0, 0, 1), 0.6); const b = W.bi.CreateBody(new Jolt.BodyCreationSettings(sh, new Jolt.RVec3(3.2, 0.3, 150), q, Jolt.EMotionType_Static, L_STATIC)); W.bi.AddBody(b.GetID(), Jolt.EActivation_DontActivate); }   // rampa lateral inclinada (35 graus)   // guia comprida a 9 m do eixo
  const c = criarCarro(W, 0, 0, 25); const dt = 1 / 60; let rolou = false, tRolou = null, nan = false;
  for (let i = 0; i < 60 * 6; i++) { const t = i * dt; dirigir(W, c, t < 0.3 ? 0.4 : 0.05, t > 0.5 && t < 2.5 ? -1 : 0, 0, t > 0.5 && t < 1.6 ? 1 : 0); W.bi.ActivateBody(c.corpo.GetID()); W.jolt.Step(dt, 1);
    const up = subindo(W, c); if (!Number.isFinite(up)) { nan = true; break; } if (!rolou && up < 0.5) { rolou = true; tRolou = t; } }
  out['rollover_inclinou70_ok'] = rolou ? 1 : 0; out['rollover_sem_nan_ok'] = nan ? 0 : 1; if (tRolou !== null) out['rollover_inclinou_t_s'] = Number(tRolou.toFixed(2)); }

for (const k of Object.keys(out)) if (typeof out[k] === 'number') out[k] = Number(out[k].toFixed(3));
for (const k of Object.keys(out)) console.log('  ' + k.padEnd(28) + out[k]);
console.log('BENCH ' + JSON.stringify(out));
process.exit(out['rollover_sem_nan_ok'] === 1 && out['rollover_inclinou70_ok'] === 1 && out['ref.vmax_kmh'] > 60 ? 0 : 1);
