/* Física de veículos (carro, ônibus e moto), em unidades SI e passo fixo (1/120 s), sem dependência do renderizador.

   CARRO / ÔNIBUS — versão 3 (refeita do zero na parte de pneu, direção e assistências):
   • Cada carro tem o PRÓPRIO perfil, tirado do handling.cfg original do GTA SA que vem no pack (massa, inércia de giro, centro de massa,
     tração, perda de tração, distribuição de aderência, aceleração, velocidade máxima, freio, ângulo de direção, suspensão, tipo de tração).
     Carros sem handling (modelos avulsos) usam um tipo-base (compacto, sedã, SUV, van, caminhão, ônibus) + ajustes por modelo.
   • Pneu: força lateral cresce rápido até o pico (ângulo de deriva ~5-8°) e depois cai só até a "aderência deslizando" do carro
     (sem efeito sabão: mesmo de lado o pneu continua segurando 70-90%). Círculo de atrito: acelerar/frear forte rouba aderência lateral.
   • Motor de potência constante com força máxima limitada (arranque) e câmbio automático só para giro/som e pequenas pausas na troca.
   • Freio com ABS (não trava); freio de mão trava a traseira e solta o eixo — é ele que faz o carro rodar/derrapar de propósito.
   • Direção: esterço máximo cai com a velocidade só até o ponto de aderência máxima do pneu dianteiro (vira tudo o que o pneu deixa).
   • Assistências por carro: estabilidade (corta o giro excessivo e contra-esterça sozinho), controle de tração (tração traseira forte
     com pouco controle sai de traseira no acelerador), manobra em baixa velocidade (vira certinho no estacionamento).
   CAPOTAMENTO: ângulo grande ou giro alto liga o "regime livre" (ROLL, mais abaixo): corpo rígido com contatos de carroceria, sem trava de ângulo.
   Abaixo disso o código é o de sempre. Eventos de impacto em p.hits, estado em p.upDot/p.state/p.flags, impulso externo em kick().
   MOTO: modelo de bicicleta com inclinação + círculo de atrito (derrapa, lowside/highside), empinar/stoppie e queda do piloto (bikeFall). */
(function (scope) {
  const FACTORY = typeof module === 'object' && module.exports ? require('./car-factory-specs.js') : CAR_FACTORY_SPECS;
  const factorySpec = c => Object.hasOwn(FACTORY, c.modelId) ? FACTORY[c.modelId] :
    Object.hasOwn(FACTORY, c.assetId) ? FACTORY[c.assetId] : null;
  'use strict';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), G = 9.81, lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  /* ---------- tipos-base (em unidades do handling do SA) para veículos sem handling próprio ---------- */
  const TYPES = {
    compact: { mass: 1050, turnMass: 2200, drag: 2.2, com: [0, 0.1, -0.1], traction: 0.78, tractionLoss: 0.86, tractionBias: 0.52, gears: 5, vmax: 165, accel: 19, drive: 'F', engine: 'P', brake: 8.5, brakeBias: 0.55, steer: 35, susForce: 1.3, susDamp: 0.12, susUpper: 0.26, susLower: -0.16 },
    sedan: { mass: 1400, turnMass: 3200, drag: 2.2, com: [0, 0, -0.1], traction: 0.78, tractionLoss: 0.84, tractionBias: 0.5, gears: 5, vmax: 175, accel: 21, drive: 'R', engine: 'P', brake: 8.5, brakeBias: 0.53, steer: 32, susForce: 1.2, susDamp: 0.12, susUpper: 0.27, susLower: -0.17 },
    suv: { mass: 1900, turnMass: 4600, drag: 2.6, com: [0, 0, 0], traction: 0.76, tractionLoss: 0.86, tractionBias: 0.5, gears: 5, vmax: 170, accel: 21, drive: '4', engine: 'D', brake: 8, brakeBias: 0.55, steer: 33, susForce: 1.1, susDamp: 0.13, susUpper: 0.32, susLower: -0.22, hflags: '100000' },
    van: { mass: 2600, turnMass: 6800, drag: 3.0, com: [0, 0, 0.1], traction: 0.72, tractionLoss: 0.86, tractionBias: 0.5, gears: 5, vmax: 145, accel: 14, drive: 'R', engine: 'D', brake: 7, brakeBias: 0.55, steer: 32, susForce: 1.1, susDamp: 0.13, susUpper: 0.3, susLower: -0.2 },
    truck: { mass: 7000, turnMass: 26000, drag: 5.0, com: [0, 0, 0.2], traction: 0.68, tractionLoss: 0.86, tractionBias: 0.45, gears: 6, vmax: 120, accel: 9, drive: 'R', engine: 'D', brake: 5.5, brakeBias: 0.5, steer: 36, susForce: 1.2, susDamp: 0.14, susUpper: 0.3, susLower: -0.2 },
    bus: { mass: 9000, turnMass: 40000, drag: 5.5, com: [0, 0, 0.2], traction: 0.68, tractionLoss: 0.86, tractionBias: 0.45, gears: 6, vmax: 115, accel: 8, drive: 'R', engine: 'D', brake: 5.5, brakeBias: 0.5, steer: 40, susForce: 1.2, susDamp: 0.14, susUpper: 0.3, susLower: -0.2 }
  };
  /* modelos avulsos (fora dos packs com handling): tipo + o que muda */
  const MODEL = {
    vw_gol: { type: 'compact', mass: 980, accel: 19, vmax: 172, traction: 0.8 },
    vw_fusca: { type: 'compact', mass: 820, turnMass: 1700, accel: 12, vmax: 130, drive: 'R', com: [0, -0.35, -0.05], traction: 0.74, tractionLoss: 0.8, gears: 4 },
    peugeot_206: { type: 'compact', mass: 1080, accel: 22, vmax: 185, traction: 0.84, tractionLoss: 0.88 },
    palio_rp: { type: 'compact', mass: 960, accel: 22, vmax: 178, traction: 0.84, service: 'policia' },
    spin_rp: { type: 'compact', mass: 1180, accel: 20, vmax: 170, traction: 0.82, com: [0, 0, 0], service: 'policia' },
    sw4_ft: { type: 'suv', mass: 2100, accel: 22, vmax: 180, service: 'policia' },
    hilux_tor: { type: 'suv', mass: 2000, accel: 22, vmax: 175, service: 'policia' },
    hilux_rota: { type: 'suv', mass: 2000, accel: 23, vmax: 180, service: 'policia' },
    trailblazer_pc: { type: 'suv', mass: 2050, accel: 23, vmax: 185, service: 'policia' },
    trailblazer_rota: { type: 'suv', mass: 2050, accel: 24, vmax: 190, service: 'policia' },
    bus_belem: { type: 'bus' }, bus_sinoscap: { type: 'bus' }, bus_sao_jose: { type: 'bus' },
    honda_biz: { cat: 'scooter', bikeType: 'scooter' }, moto_rocam: { cat: 'bike', bikeType: 'police' }
  };
  /* motos: modelo próprio (inalterado) */
  const BIKES = {
    scooter: { bike: true, mass: 185, hp: 24, redline: 8200, idle: 1500, gears: [3.5, 2.1, 1.45, 1.05], rev: 0, final: 4.4, cdA: 0.55, crr: 0.016, cg: 0.55, fb: 0.46, drive: 'rear', travel: 0.10, sag: 0.05, grip: 1.2, brake: 1.0, steer0: 0.6, steerV: 8, lean: 0.7, leanK: 150, leanD: 17 },
    bike: { bike: true, mass: 330, hp: 135, redline: 9000, idle: 1300, gears: [2.8, 1.95, 1.5, 1.2, 1.0, 0.86], rev: 0, final: 3.0, cdA: 0.62, crr: 0.014, cg: 0.6, fb: 0.5, drive: 'rear', travel: 0.16, sag: 0.07, grip: 1.35, brake: 1.2, steer0: 0.55, steerV: 8, lean: 0.8, leanK: 170, leanD: 19 }
  };
  /* tipos de moto (o modelo tem nome/ID de moto de rua, esportiva, trilha...); o handling do SA, quando existe, ajusta potência, máxima e aderência */
  const BIKE_TYPES = {
    scooter: { base: 'scooter', mass: 125, hp: 10, vmax: 95, grip: 1.15, lean: 0.62 },
    street: { base: 'bike', mass: 165, hp: 26, vmax: 135, grip: 1.2, lean: 0.7, final: 3.7 },
    sport: { base: 'bike', mass: 200, hp: 125, vmax: 250, grip: 1.35, lean: 0.85 },
    dirt: { base: 'bike', mass: 130, hp: 45, vmax: 150, grip: 1.15, lean: 0.75, offroad: 1, travel: 0.24, final: 3.6 },
    custom: { base: 'bike', mass: 290, hp: 75, vmax: 180, grip: 1.2, lean: 0.6, steer0: 0.48, leanK: 140 },
    police: { base: 'bike', mass: 230, hp: 95, vmax: 210, grip: 1.3, lean: 0.8 }
  };
  const bikeType = (id, svc) => /faggio|pizzaboy|scooter|biz/.test(id) ? 'scooter' : /cop|pm_sp|pmerj|rocam/.test(id) || svc === 'policia' ? 'police' : /sanchez|trilha|xre|xt6|cross|dirt/.test(id) ? 'dirt' : /freeway|custom|wayfarer|chopper/.test(id) ? 'custom' : /bf400|cg1|fan|street|titan/.test(id) ? 'street' : 'sport';
  function deriveBike(id, pc, man) {
    const t = BIKE_TYPES[(man && man.bikeType) || bikeType(id, pc.service)], H = pc.sa, cfg = Object.assign({}, BIKES[t.base], t);
    if (H) { cfg.hp = t.hp * clamp((H.accel || 50) / 50, 0.75, 1.3); cfg.vmax = clamp((H.vmax || 200) * 0.95, t.vmax * 0.7, t.vmax * 1.15); cfg.grip = t.grip * clamp(1 + ((H.traction || 1.6) - 1.6) * 0.25, 0.9, 1.1); }
    cfg.vmax = cfg.vmax / 3.6; cfg.category = t === BIKE_TYPES.scooter ? 'scooter' : 'bike'; cfg.bikeType = Object.keys(BIKE_TYPES).find(k => BIKE_TYPES[k] === t);
    cfg.torque = cfg.hp * 745.7 / (0.707 * cfg.redline * 0.85 * 2 * Math.PI / 60); cfg.eff = 0.88; return cfg;
  }
  const CATEGORY = Object.assign({}, TYPES, BIKES), PRESETS = CATEGORY;

  /* tipo pelo tamanho, quando não há nada melhor */
  function guessType(c, d) {
    const len = c.len || 4.4, h = d && d.height || 1.5;
    if (c.kind === 'bus' || len > 10) return 'bus';
    if (len > 7.2) return 'truck';
    if (len > 5.9 || h > 2.25) return 'van';
    if (h > 1.75) return 'suv';
    return len < 4.25 ? 'compact' : 'sedan';
  }
  /* handling do SA (+ informações do modelo) -> parâmetros da física */
  function deriveCar(H, info) {
    const mass = clamp(H.mass || 1400, 400, 30000), heavy = smooth(2000, 7000, mass), flags = parseInt(H.hflags || '0', 16) || 0;
    const com = H.com || [0, 0, 0], height = Math.min(info.height || 1.5, ({ compact: 1.6, sedan: 1.5, suv: 1.95, van: 2.6 })[info.type] || (mass < 2500 ? 1.75 : 3.4)),   // altura do modelo inclui giroflex/rack: corta
      drive = H.drive === 'F' ? 'front' : H.drive === '4' ? 'all' : 'rear';
    const svc = info.service, police = svc === 'policia' || svc === 'caveirao' || svc === 'pf' || svc === 'choque';
    const k = {};
    k.mass = mass;
    k.iy = clamp((H.turnMass || mass * 2.3) * 0.72, mass * 0.9, mass * 4.2);              // inércia de giro (turnMass do SA ≈ momento de inércia)
    k.cg = clamp(0.3 * height + 0.1 + com[2] * 0.45, 0.3, 1.45);                          // altura do centro de massa
    k.fb = clamp(0.5 + com[1] * 0.22 + (drive === 'front' ? 0.08 : drive === 'all' ? 0.03 : -0.01), 0.38, 0.64);
    let mu = clamp(0.98 + ((H.traction || 0.75) - 0.6) * 1.45, 0.9, 1.5);                 // aderência: 0,65→1,05  0,75→1,2  0,85→1,34
    if (police) mu += 0.05;
    mu *= lerp(1, 0.8, heavy);                                                              // pesados seguram menos
    const bias = clamp(H.tractionBias || 0.5, 0.38, 0.62);
    k.muF = mu * (1 + (bias - 0.5) * 0.9); k.muR = mu * (1 - (bias - 0.5) * 0.9) * 1.03;   // pouca folga atrás: estável, mas solta no freio de mão
    k.slide = clamp(0.3 + (H.tractionLoss || 0.85) * 0.65, 0.66, 0.93);                    // quanto o pneu segura já deslizando (alto = sem sabão)
    k.peak = 0.09 + heavy * 0.035;                                                          // ângulo de deriva do pico (rad)
    if (flags & 0x300000) k.offroad = 1;                                                    // OFFROAD_ABILITY: perde menos na terra
    if (flags & 0x4000 || flags & 0x8000) k.muR *= 1.05;                                    // rodas traseiras largas
    k.drive = drive; k.awdF = 0.42;
    k.vmax = clamp((H.vmax || 160) * 0.8 / 3.6, 18, 62) * (police ? 1.06 : 1);            // m/s (o SA "exagera": 200 → ~160 km/h)
    k.fmax = mass * clamp(H.accel || 18, 4, 40) * 0.37 * (police ? 1.12 : 1);             // força máxima na roda (arranque)
    k.cdA = clamp((H.drag || 2.2) * 0.32, 0.5, 9);
    k.crr = 0.012 + heavy * 0.004;
    const resist = v => 0.6 * k.cdA * v * v + k.crr * mass * G;
    k.power = Math.max(resist(k.vmax) * k.vmax * 1.06, k.fmax * 7);                       // potência (W): chega na máxima, nem mais nem menos
    k.brakeA = clamp((H.brake || 8) * 1.12, 4.2, 12.5);                                     // desaceleração do freio (m/s²)
    k.brakeF = clamp(H.brakeBias || 0.55, 0.4, 0.7);
    k.steerLock = clamp(H.steer || 32, 22, 45) * Math.PI / 180;
    k.steerRate = lerp(3.4, 1.9, heavy);                                                    // rad/s do volante (teclado)
    k.stab = clamp(0.6 + ((H.tractionLoss || 0.85) - 0.84) * 1.6 + heavy * 0.25 + (police ? 0.08 : 0) - (drive === 'rear' && k.fmax / mass > 8 ? 0.12 : 0), 0.22, 0.96);
    k.tc = drive === 'front' ? 0.85 : drive === 'all' ? 0.75 : clamp(0.95 - (k.fmax / (mass * G * k.muR * (1 - k.fb))) * 0.5, 0.35, 0.9);
    k.hbGrip = flags & 0x10 ? 0.85 : 0.4;                                                   // NO_HANDBRAKE: freio de mão fraco
    k.sag = clamp(0.12 / (H.susForce || 1.2), 0.05, 0.16);
    k.travel = clamp(((H.susUpper || 0.28) - (H.susLower || -0.18)) * 0.5, 0.12, 0.3);
    k.zeta = clamp((H.susDamp || 0.12) * 5.5, 0.4, 1.0);
    k.maxRoll = lerp(0.13, 0.07, heavy); k.maxPitch = lerp(0.09, 0.05, heavy);
    k.gearN = clamp(H.gears || 5, 3, 7); k.redline = H.engine === 'D' ? (heavy > 0.5 ? 2600 : 4300) : 6600; k.idle = heavy > 0.5 ? 600 : 850;
    k.revMax = lerp(10, 6, heavy);                                                          // ré (m/s)
    return k;
  }
  /* ---------- MODO GTA IV ----------
     O comportamento dos carros do GTA IV vem do handling.dat (lido da cópia local do jogo por engine/tools/gta4-handling.js).
     Cada carro NOSSO continua com a própria identidade (massa, potência, máxima, aderência do handling dele) e pega do carro
     equivalente do GTA IV o "jeito": curva do pneu (pico em 12-20° de deriva e quanto segura deslizando), mola de tração
     (o pneu deforma antes de escorregar), suspensão mole e pouco amortecida (rolagem e mergulho grandes), divisão de freio,
     força do freio de mão, multiplicadores de dano — e sem as assistências de estabilidade do modo NEON. */
  let IV = null, MODE = 'neon';
  const IV_CLASS = {                                     // classe -> carros de referência do GTA IV (o primeiro que existir na tabela)
    super: ['infernus', 'turismo', 'supergt', 'coquette'], sport: ['banshee', 'comet', 'feltzer', 'sultanrs'], sport4: ['sultan', 'sultanrs', 'comet'],
    muscle: ['dukes', 'sabregt', 'vigero', 'stallion'], compactF: ['blista', 'dilett', 'chavos'], compactR: ['futo', 'blista'],
    sedan: ['admiral', 'primo', 'pmp600', 'merit', 'oracle'], police: ['police', 'police2'], taxi: ['taxi', 'cabby'], suv: ['cavcade', 'habanero', 'huntley', 'patriot'],
    pickup: ['bobcat', 'rancher', 'yankee'], van: ['burrito', 'speedo', 'pony', 'minivan'], truck: ['benson', 'mule', 'flatbed'], bus: ['bus'], heavy: ['patriot', 'stockade']
  };
  /* valores típicos por classe (próprios, para quando a tabela do jogo não estiver no PC) */
  const IV_GENERIC = {
    super: { tracMax: 1.45, tracMin: 1.15, tracLat: 14, tracSpring: 0.12, tracBias: 0.47, susForce: 2.0, susComp: 1.4, susRebound: 1.6, susUpper: 0.1, susLower: -0.12, susBias: 0.5, brakeBias: 0.68, handbrake: 0.7, dmgDeform: 0.8, dmgCollision: 1 },
    sport: { tracMax: 1.45, tracMin: 1.15, tracLat: 13, tracSpring: 0.13, tracBias: 0.47, susForce: 2.0, susComp: 1.4, susRebound: 1.5, susUpper: 0.11, susLower: -0.13, susBias: 0.5, brakeBias: 0.66, handbrake: 0.8, dmgDeform: 0.7, dmgCollision: 1 },
    muscle: { tracMax: 1.2, tracMin: 0.95, tracLat: 18, tracSpring: 0.15, tracBias: 0.47, susForce: 1.15, susComp: 0.8, susRebound: 0.8, susUpper: 0.14, susLower: -0.22, susBias: 0.52, brakeBias: 0.65, handbrake: 0.7, dmgDeform: 0.8, dmgCollision: 1 },
    sedan: { tracMax: 1.2, tracMin: 0.95, tracLat: 14, tracSpring: 0.14, tracBias: 0.47, susForce: 1.5, susComp: 0.9, susRebound: 0.9, susUpper: 0.15, susLower: -0.17, susBias: 0.5, brakeBias: 0.65, handbrake: 0.7, dmgDeform: 0.8, dmgCollision: 1 },
    suv: { tracMax: 1.15, tracMin: 0.9, tracLat: 15, tracSpring: 0.16, tracBias: 0.48, susForce: 1.3, susComp: 0.9, susRebound: 0.9, susUpper: 0.2, susLower: -0.2, susBias: 0.5, brakeBias: 0.65, handbrake: 0.6, dmgDeform: 0.8, dmgCollision: 1 },
    van: { tracMax: 1.1, tracMin: 0.88, tracLat: 13.5, tracSpring: 0.15, tracBias: 0.49, susForce: 1.2, susComp: 1.0, susRebound: 0.8, susUpper: 0.1, susLower: -0.21, susBias: 0.5, brakeBias: 0.64, handbrake: 0.4, dmgDeform: 0.8, dmgCollision: 1 },
    truck: { tracMax: 0.88, tracMin: 0.72, tracLat: 14.5, tracSpring: 0.15, tracBias: 0.47, susForce: 1.0, susComp: 1.2, susRebound: 0.9, susUpper: 0.12, susLower: -0.25, susBias: 0.5, brakeBias: 0.58, handbrake: 0.2, dmgDeform: 0.8, dmgCollision: 1 }
  };
  const IV_GEN_OF = { super: 'super', sport: 'sport', sport4: 'sport', muscle: 'muscle', compactF: 'sedan', compactR: 'sedan', sedan: 'sedan', police: 'sedan', taxi: 'sedan', suv: 'suv', pickup: 'suv', van: 'van', truck: 'truck', bus: 'truck', heavy: 'suv' };
  function setGTA4(table) { IV = table && (table.vehicles || table); }
  function setMode(m) { MODE = m === 'neon' ? 'neon' : 'gta4'; }
  /* classe de GTA IV de um carro nosso (pelo tipo, peso, potência e tração) */
  function ivClass(k, info) {
    const t = info.type, h = info.height || 1.5, len = info.len || 4.4, kmh = k.vmax * 3.6, acc = k.fmax / k.mass;
    if (t === 'bus' || len > 10) return 'bus'; if (t === 'truck' || len > 7.2 || k.mass > 3500) return 'truck';
    if (info.police) return k.mass > 1700 || t === 'suv' ? 'suv' : 'police';           // viaturas: a altura do modelo inclui giroflex/rack, não serve
    if (t === 'van' || (h > 2.25 && len > 4.8 && k.mass > 1800)) return 'van';
    if (t === 'suv' || (h > 1.72 && k.mass > 1600)) return k.mass > 2600 ? 'heavy' : 'suv';
    if (kmh >= 192 && acc > 8) return 'super'; if (kmh >= 165 && acc > 8.5) return k.drive === 'all' ? 'sport4' : 'sport';
    if (k.drive !== 'front' && k.mass > 1450 && acc > 4.5) return 'muscle';
    if (t === 'compact' || k.mass < 1150) return k.drive === 'rear' ? 'compactR' : 'compactF';
    return 'sedan';
  }
  function ivRef(cls) {
    if (IV) for (const n of IV_CLASS[cls] || []) if (IV[n] && !IV[n].bike) return Object.assign({ name: n.toUpperCase() }, IV[n]);
    return Object.assign({ name: 'padrão ' + cls, generic: true }, IV_GENERIC[IV_GEN_OF[cls] || 'sedan']);
  }
  function applyIV(k, info) {
    const cls = ivClass(k, info), R = ivRef(cls), DEG = Math.PI / 180;
    k.iv = R.name; k.ivClass = cls;
    k.peak = clamp(R.tracLat, 8, 22) * DEG * 0.8;                                     // pico da curva lateral (o IV usa ângulos grandes: o carro "deita" e escorrega aos poucos)
    k.slide = clamp(R.tracMin / R.tracMax, 0.62, 0.92);                              // quanto segura deslizando
    const mu = (k.muF + k.muR) / 2 * clamp(R.tracMax / 1.25, 0.85, 1.15), b = clamp(R.tracBias, 0.4, 0.6);
    k.muF = mu * (1 + (b - 0.5) * 1.6); k.muR = mu * (1 - (b - 0.5) * 1.6);         // tracBias < 0,5: mais aderência atrás (estável)
    k.relax = clamp(R.tracSpring * 4, 0.3, 0.8);                                     // mola de tração: o pneu deforma ~0,4-0,7 m de rolagem antes da força chegar
    const f = 0.85 + 0.32 * clamp(R.susForce, 0.6, 3);                               // suspensão: força -> frequência (Hz) -> afundamento estático
    k.sag = clamp(G / Math.pow(2 * Math.PI * f, 2), 0.06, 0.2);
    k.travel = clamp((R.susUpper - R.susLower) * 0.5 + 0.05, 0.1, 0.3);
    k.zetaC = clamp(0.16 + 0.16 * R.susComp, 0.22, 0.6); k.zetaR = clamp(0.16 + 0.17 * R.susRebound, 0.22, 0.65); k.zeta = (k.zetaC + k.zetaR) / 2;
    k.susBias = clamp(R.susBias, 0.35, 0.65);
    k.cg = clamp(k.cg + clamp(R.comZ || -0.15, -0.3, 0.1) * 0.6, 0.28, 1.4);           // o IV abaixa o centro de massa (comZ negativo): rola muito, mas quase não capota
    k.rollDamp = 1.5; k.pitchDamp = 1.1; k.transfer = 0.9; k.rollStop = 0.15;         // carroceria solta (rola e mergulha), com batente de suspensão
    k.brakeF = clamp(R.brakeBias, 0.45, 0.75);
    k.hbGrip = clamp(0.62 - 0.32 * R.handbrake, 0.25, 0.6); k.hbForce = clamp(R.handbrake, 0.15, 1);
    k.stab *= 0.6; k.counter = 0.3;                                                   // o IV não tem controle de estabilidade (fica uma ajuda leve, para teclado)
    k.deform = R.dmgDeform; k.crash = R.dmgCollision;
    return k;
  }
  /* ---------- handling por definição (carro e ônibus; motos ficam de fora) ----------
     Só entra aqui o que o solver realmente lê. c.handlingOverrides = { <key>: valor }, vindo da definição do veículo, é aplicado
     DEPOIS do perfil e do modo (GTA IV ou NEON): o valor é absoluto e igual nos dois. Sem overrides nada muda.
     key: nome em "handling" na definição (SI; ângulos em graus). cfg: campo interno (scale converte). origem "gta4": o modo calcula.
     apply: hot = lido a cada passo | rebuild = muda molas, inércia ou eixos (recriar a física) | respawn = recriar o veículo
     (nenhum parâmetro daqui; o raio de roda fica em "wheels", que muda visual e física juntos). */
  const DEG = Math.PI / 180;
  const PARAMS = [];
  const param = (group, key, label, unit, min, max, cfg, extra) => PARAMS.push(Object.freeze(Object.assign({ key, group, label, unit, min, max, cfg, type: 'number', apply: 'hot' }, extra)));
  const REBUILD = { apply: 'rebuild' }, IVR = { iv: true, apply: 'rebuild' };
  param('chassis', 'mass', 'Massa', 'kg', 100, 40000, 'mass', REBUILD);
  param('chassis', 'yawInertia', 'Inércia de giro', 'kg·m²', 100, 200000, 'iy', REBUILD);
  param('chassis', 'cgHeight', 'Altura do centro de massa', 'm', 0.2, 2, 'cg', IVR);
  param('chassis', 'frontWeight', 'Peso no eixo dianteiro', 'fração', 0.3, 0.7, 'fb', REBUILD);
  param('engine', 'power', 'Potência máxima', 'W', 5000, 3000000, 'power');
  param('engine', 'maxForce', 'Força máxima nas rodas', 'N', 500, 600000, 'fmax');
  param('engine', 'maxSpeed', 'Velocidade máxima', 'm/s', 5, 120, 'vmax');
  param('engine', 'reverseSpeed', 'Velocidade máxima de ré', 'm/s', 1, 30, 'revMax');
  param('transmission', 'drive', 'Tração', '', null, null, 'drive', { type: 'enum', options: ['front', 'rear', 'all'], apply: 'rebuild' });
  param('transmission', 'awdFront', 'Força na frente (só tração integral)', 'fração', 0, 1, 'awdF');
  param('transmission', 'gears', 'Marchas', '', 1, 10, 'gearN', { integer: true });
  param('transmission', 'redline', 'Giro máximo (som)', 'rpm', 1000, 20000, 'redline');
  param('transmission', 'idle', 'Marcha lenta (som)', 'rpm', 300, 4000, 'idle');
  param('brakes', 'brakeDecel', 'Força do freio', 'm/s²', 1, 20, 'brakeA');
  param('brakes', 'brakeFront', 'Freio no eixo dianteiro', 'fração', 0.2, 0.9, 'brakeF', { iv: true });
  param('brakes', 'handbrakeGrip', 'Aderência traseira no freio de mão', 'fração', 0, 1, 'hbGrip', { iv: true });
  param('brakes', 'handbrakeForce', 'Força do freio de mão', 'fração', 0, 1, 'hbForce', { iv: true, unset: 1 });
  param('steering', 'steer', 'Eixos que esterçam', '', null, null, 'steerAxles', { type: 'enum', options: ['front', 'rear', 'all'], apply: 'rebuild' });
  param('steering', 'steerLock', 'Esterço máximo', '°', 10, 60, 'steerLock', { scale: DEG });
  param('steering', 'steerRate', 'Velocidade do volante', '°/s', 20, 720, 'steerRate', { scale: DEG });
  param('tires', 'gripFront', 'Aderência dianteira', 'μ', 0.2, 3, 'muF', { iv: true });
  param('tires', 'gripRear', 'Aderência traseira', 'μ', 0.2, 3, 'muR', { iv: true });
  param('tires', 'slideGrip', 'Aderência deslizando', 'fração', 0.3, 1, 'slide', { iv: true });
  param('tires', 'peakSlip', 'Ângulo de deriva no pico', '°', 2, 25, 'peak', { iv: true, scale: DEG });
  param('tires', 'relaxLength', 'Atraso do pneu (0 = sem)', 'm', 0, 2, 'relax', { iv: true, unset: 0 });
  param('tires', 'offroad', 'Perde menos fora do asfalto', '', null, null, 'offroad', { type: 'boolean', unset: 0 });
  param('suspension', 'springSag', 'Afundamento parado (menor = mola dura)', 'm', 0.02, 0.35, 'sag', IVR);
  param('suspension', 'springFront', 'Rigidez no eixo dianteiro', 'fração', 0.2, 0.8, 'susBias', Object.assign({ unset: 0.5 }, IVR));
  param('suspension', 'travel', 'Curso da suspensão', 'm', 0.05, 0.5, 'travel', { iv: true });
  param('suspension', 'dampingCompression', 'Amortecimento na compressão', 'razão', 0.05, 2, 'zetaC', { iv: true, unset: 'zeta' });
  param('suspension', 'dampingRebound', 'Amortecimento no retorno', 'razão', 0.05, 2, 'zetaR', { iv: true, unset: 'zeta' });
  param('suspension', 'rollDamping', 'Amortecimento da rolagem', '1/s', 0.1, 10, 'rollDamp', { iv: true, unset: 2.6 });
  param('suspension', 'pitchDamping', 'Amortecimento do mergulho', '1/s', 0.1, 10, 'pitchDamp', { iv: true, unset: 1.8 });
  param('suspension', 'weightTransfer', 'Transferência de peso', 'fator', 0.05, 2, 'transfer', { iv: true, unset: 0.8 });
  param('suspension', 'rollStop', 'Batente de rolagem (0 = sem)', '°', 0, 45, 'rollStop', { iv: true, scale: DEG, unset: 0 });
  param('aero', 'drag', 'Arrasto (Cd·A)', 'm²', 0.1, 15, 'cdA');
  param('aero', 'rollingResistance', 'Resistência de rolagem', 'coef.', 0, 0.1, 'crr');
  param('assists', 'stability', 'Controle de estabilidade', 'fração', 0, 1, 'stab', { iv: true });
  param('assists', 'counterSteer', 'Contra-esterço automático', 'fração', 0, 1, 'counter', { iv: true, unset: 1 / 3 });
  param('assists', 'tractionControl', 'Controle de tração', 'fração', 0, 1, 'tc');
  const own = (o, key) => Object.prototype.hasOwnProperty.call(o, key);
  /* valores que passam no tipo, limitados à faixa (arquivo editado à mão não desestabiliza o solver); eixos entram por c.drivetrain */
  function cleanOverrides(source) {
    const out = {};
    for (const d of PARAMS) {
      if (d.type === 'enum' || !source || !own(source, d.key)) continue;
      const v = source[d.key];
      if (d.type === 'boolean') { if (typeof v === 'boolean') out[d.key] = v; }
      else if (Number.isFinite(v)) out[d.key] = clamp(d.integer ? Math.round(v) : v, d.min, d.max);
    }
    return out;
  }
  /* valor de um parâmetro numa configuração (unidade do parâmetro) */
  function readParam(k, d) {
    let v = k[d.cfg];
    if (v === undefined) v = d.unset === 'zeta' ? k.zeta : d.unset;
    return d.type === 'enum' ? v : d.type === 'boolean' ? !!v : v / (d.scale || 1);
  }
  /* peças instaladas (c.partModifiers = [{ key, add?, mul? }], vindas da definição): mudam o perfil ANTES dos ajustes
     da definição, que continuam vencendo. Sem peças nada muda. */
  function applyParts(k, modifiers) {
    if (!modifiers || !modifiers.length) return;
    const set = {};
    for (const mod of modifiers) {
      const d = PARAMS.find(x => x.key === mod.key);
      if (!d || d.type !== 'number') continue;
      let v = own(set, d.key) ? set[d.key] : readParam(k, d);
      if (!Number.isFinite(v)) continue;
      if (Number.isFinite(mod.mul)) v *= mod.mul;
      if (Number.isFinite(mod.add)) v += mod.add;
      set[d.key] = v;
    }
    applyValues(k, set);
  }
  function applyOverrides(k, source) {
    const set = applyValues(k, source);
    if (set) k.overrides = set;
  }
  function applyValues(k, source) {
    const set = cleanOverrides(source), keys = Object.keys(set);
    if (!keys.length) return null;
    const mass = k.mass;
    for (const d of PARAMS) if (own(set, d.key)) k[d.cfg] = d.type === 'boolean' ? +set[d.key] : set[d.key] * (d.scale || 1);
    // derivados, só quando o valor próprio não foi definido
    if (own(set, 'mass') && !own(set, 'yawInertia')) k.iy *= k.mass / mass;                                   // inércia acompanha a massa
    if (own(set, 'maxSpeed') && !own(set, 'power')) k.power = Math.max(k.power, (0.6 * k.cdA * k.vmax * k.vmax + k.crr * k.mass * G) * k.vmax * 1.06);   // potência suficiente para chegar lá
    if (own(set, 'dampingCompression') || own(set, 'dampingRebound')) {
      if (k.zetaC === undefined) k.zetaC = k.zeta;
      if (k.zetaR === undefined) k.zetaR = k.zeta;
      k.zeta = (k.zetaC + k.zetaR) / 2;
    }
    return set;
  }
  /* alto e estreito: aderência limitada pelo tombamento. Aderência definida no veículo vale como está. */
  function capGrip(k, track) {
    const cap = (track / (2 * k.cg)) * 0.92, top = Math.max(k.muF, k.muR);
    if (top > cap) { k.muF *= cap / top; k.muR *= cap / top; }
    const set = k.overrides;
    if (set && (own(set, 'gripFront') || own(set, 'gripRear'))) {
      if (own(set, 'gripFront')) k.muF = set.gripFront;
      if (own(set, 'gripRear')) k.muR = set.gripRear;
      k.grip = (k.muF + k.muR) / 2;
    }
  }
  /* valor efetivo, valor sem a definição e origem de cada parâmetro (editor e diagnóstico) */
  function describe(c) {
    const effective = c.physics ? c.physics.cfg : configFor(c);
    if (effective.bike) return [];
    const base = configFor(Object.assign({}, c, { handlingOverrides: null, drivetrain: null }));
    if (c.physics) capGrip(base, c.physics.track);
    const read = readParam;
    const factory = c.partModifiers && c.partModifiers.length ? configFor(Object.assign({}, c, { handlingOverrides: null, drivetrain: null, partModifiers: null })) : null;
    if (factory && c.physics) capGrip(factory, c.physics.track);
    const defined = d => d.type === 'enum' ? !!(c.drivetrain && c.drivetrain[d.key]) && read(effective, d) !== read(base, d) : !!(effective.overrides && own(effective.overrides, d.key));
    return PARAMS.map(d => {
      const value = read(effective, d), original = read(base, d);
      const origin = defined(d) ? 'definition' : factory && value === original && read(factory, d) !== original ? 'parts' : value !== original ? 'derived' : d.iv && effective.mode === 'gta4' ? 'gta4' : 'profile';
      return Object.assign({}, d, { value, base: original, origin });
    });
  }
  /* troca o modo de um carro que já existe (mantém posição e velocidade) */
  function reconfig(c) { const p = c.physics; if (!p || p.bike) return; const fresh = configFor(c); p.cfg = fresh; const n = p.wheels.filter(w => w.front).length || 1, r = Math.max(1, p.wheels.length - n), bF = fresh.susBias ? 2 * fresh.susBias : 1, bR = fresh.susBias ? 2 * (1 - fresh.susBias) : 1;
    fresh.spring = [fresh.mass * G * fresh.fb / (n * fresh.sag) * bF, fresh.mass * G * (1 - fresh.fb) / (r * fresh.sag) * bR];
    if (p.body) p.body = bodyShape(fresh, p.track, p.wheelbase, (p.a - p.b) / 2); }      // carroceria acompanha a altura do centro de massa do modo
  function configFor(c, options) {
    const pc = c.physicsCfg || {}, id = c.assetId || c.modelId || '', man = MODEL[id];      // variante herda o perfil do modelo
    const factory = factorySpec(c);
    const bikeCat = (man && man.cat) || (pc.cat === 'bike' || pc.cat === 'scooter' ? pc.cat : null) || (c.kind === 'bike' ? 'bike' : null);
    if (bikeCat) {
      const cfg = deriveBike(id, pc, man);
      if (factory) {
        cfg.factory = factory;
        cfg.mass = factory.mass ? factory.mass + 75 : factory.dryMass + 79; // inclui piloto e, para massa seca, fluidos
        cfg.hp = factory.power / 745.7;
        cfg.torque = factory.torque;
        cfg.gears = factory.ratios;
        cfg.final = factory.finalDrive;
        if (factory.powerRpm) cfg.redline = Math.max(cfg.redline, Math.ceil(factory.powerRpm / .94));
      }
      return Object.assign(cfg, options || {});
    }
    const d = c.dims || {}, type = (man && man.type) || (pc.sa ? null : (pc.cat && TYPES[pc.cat] && pc.cat !== 'compact' ? pc.cat : guessType(c, d)));
    const H = Object.assign({}, TYPES[type] || TYPES.sedan, pc.sa || {}, man || {});
    const driveCode = { front: 'F', rear: 'R', all: '4' };
    const axes = c.drivetrain;
    if (factory?.mass) H.mass = factory.mass;
    if (factory?.drive) H.drive = driveCode[factory.drive];
    if (axes && Object.prototype.hasOwnProperty.call(driveCode, axes.drive)) H.drive = driveCode[axes.drive];
    if (!pc.sa && !man && pc.mass && type !== 'bus' && type !== 'truck') H.mass = Math.max(pc.mass, TYPES[type].mass * 0.8);
    const cfg = Object.assign(deriveCar(H, { height: d.height || (c.len > 9 ? 3 : 1.5), service: (man && man.service) || pc.service || c.service, type }), options || {});
    cfg.category = type || 'sa'; cfg.cat = cfg.category;
    if (MODE === 'gta4') { const svc = (man && man.service) || pc.service || c.service; applyIV(cfg, { type, len: c.len, height: d.height, police: svc === 'policia' || svc === 'pf' || svc === 'caveirao' || svc === 'choque' }); }
    cfg.mode = MODE;
    if (factory) {
      cfg.factory = factory;
      cfg.power = factory.power;
      cfg.gearN = factory.gears || cfg.gearN;
      cfg.redline = factory.redline || cfg.redline;
      cfg.fb = factory.frontWeight || cfg.fb;
      cfg.wheelRadius = d.wheelRadius || c.wr || .33;
      if (factory.maxKmh) {
        cfg.vmax = factory.maxKmh / 3.6;
        // O arrasto do mod é estimado. Limite-o quando impedir a máxima publicada.
        const rollingPower = cfg.crr * cfg.mass * G * cfg.vmax;
        cfg.cdA = Math.min(cfg.cdA, Math.max(.2, (cfg.power * .70 - rollingPower) / (.6 * cfg.vmax ** 3)));
      }
      if (factory.launchForce) cfg.fmax = factory.launchForce;
    }
    cfg.steerAxles = axes?.steer === 'rear' || axes?.steer === 'all' ? axes.steer : 'front';
    applyParts(cfg, c.partModifiers);                                   // peças instaladas
    applyOverrides(cfg, c.handlingOverrides);                           // definição do veículo: por último
    // compatibilidade com quem lê cfg.grip/brake/travel/sag (dano, câmera, colisões)
    cfg.grip = (cfg.muF + cfg.muR) / 2; cfg.brake = cfg.brakeA / G;
    return cfg;
  }
  function wheelSteer(cfg, front, angle) {
    if (front) return cfg.steerAxles === 'rear' ? 0 : angle;
    if (cfg.steerAxles === 'rear') return -angle;
    return cfg.steerAxles === 'all' ? -angle * 0.5 : 0;
  }
  const drivenWheel = (cfg, front) => cfg.drive === 'all' || (cfg.drive === 'front' ? front : !front);
  const torqueCurve = x => -0.8 * x * x + 1.1 * x + 0.35;          // (moto) fração do torque nominal em função de rpm/redline

  function rotate(p, h, pitch, roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), ch = Math.cos(h), sh = Math.sin(h);
    const x = cr * p.x - sr * p.y, y = sr * p.x + cr * p.y, z = sp * y + cp * p.z;
    return { x: ch * x + sh * z, y: cp * y - sp * p.z, z: -sh * x + ch * z };
  }
  function point(c, w) { const p = c.physics, r = rotate({ x: w.x, y: w.y - p.cfg.cg, z: w.z - p.centerZ }, c.h, p.pitch, p.roll); return { x: c.x + r.x, y: p.y + r.y, z: c.z + r.z }; }

  /* o que depende da configuração e das rodas: aderência limitada, molas, eixos em relação ao centro de massa e inércias */
  function derive(cfg, wheels, bike) {
    const front = wheels.filter(w => w.front), rear = wheels.filter(w => !w.front), mean = (a, k) => a.reduce((s, w) => s + w[k], 0) / Math.max(1, a.length);
    const fz = mean(front, 'z'), rz = mean(rear, 'z'), wb = Math.max(1, fz - rz), track = bike ? 0.4 : Math.max(1, ...wheels.map(w => Math.abs(w.x) * 2));
    const centerZ = rz + wb * cfg.fb;                               // o centro de massa fica onde o peso por eixo bate com "fb"
    const m = cfg.mass;
    if (!bike) capGrip(cfg, track);
    const bF = cfg.susBias ? 2 * cfg.susBias : 1, bR = cfg.susBias ? 2 * (1 - cfg.susBias) : 1;
    cfg.spring = [m * G * cfg.fb / (Math.max(1, front.length) * cfg.sag) * bF, m * G * (1 - cfg.fb) / (Math.max(1, rear.length) * cfg.sag) * bR];   // [dianteira, traseira] por roda
    const body = bike ? null : bodyShape(cfg, track, wb, (fz + rz) / 2 - centerZ);
    return { centerZ, wheelbase: wb, track, a: fz - centerZ, b: centerZ - rz,
      ix: m * (wb * wb + 1) / 12, iz: m * (track * track + 1) / 12, iy: bike ? m * (wb * wb + track * track) / 12 : cfg.iy,
      I: body ? freeInertia(cfg, body, wb) : null,
      body };
  }
  /* momentos de inércia principais do regime livre [arfagem (x), guinada (y), rolagem (z)], em kg·m²: caixa da carroceria (comprimento, largura e altura
     reais, com o teorema dos eixos paralelos até o centro de massa) e a inércia de giro do carro na guinada. Valem por carro (massa, bitola, altura do cg). */
  function freeInertia(cfg, body, wb) {
    const m = cfg.mass, W = body.halfW * 2, H = body.top, L = (wb + 1) * 0.9, d = H / 2 - cfg.cg;
    return [m * (H * H + L * L) / 12 + m * d * d, cfg.iy, m * (W * W + H * H) / 12 + m * d * d];
  }

  /* ---------- CAPOTAMENTO / IMPACTO DE CARROCERIA (regime livre) ----------
     Baseado no "vehicle rollover lab": corpo rígido com contatos de carroceria (teto, quinas, laterais, assoalho), impulso normal
     com restituição só acima de um limiar, atrito de Coulomb, sem ajuste de ângulo nem endireitar sozinho.
     Só roda no REGIME LIVRE (ângulo de rolagem/arfagem grande ou giro alto, com trava); abaixo disso o carro usa o código normal
     inalterado (baseline idêntico). Rodas continuam pela suspensão (sem contato fantasma quando o carro está de cabeça para baixo). */
  const ROLL = {
    free: 0.85, pitchFree: 0.9, spinFree: 2.5,       // entra no regime livre: |roll| > free, |pitch| > pitchFree ou giro > spinFree (rad/s)
    maxSpin: 40,                                     // só trava numérica da velocidade angular (rad/s), não é limite físico
    restitution: 0.06, hardImpact: 1.3,              // restituição só com velocidade normal acima de hardImpact (m/s)
    mu: 0.55, muSoft: 0.35, damp: 0, cDamp: 6, wheelDamp: 0.7, airDamp: 0.7, crumpleDv: 1, valve: 0.25, cBase: 0.25, cAng0: 3.5, cAng1: 8, crashK: 1.4,                 // atrito de carroceria (asfalto / terra); damp: 0 = sem amortecimento angular livre (no ar o momento angular se conserva); cDamp..cAng1 = dissipação depois da 1ª pancada (ver stepCar); crashK = ganho do impulso de batida lateral; valve = alívio do amortecedor
    slop: 0.002, iter: 24, lift: 0.001,               // tolerância de contato (m), iterações do solver, folga da correção de penetração (m)
    restSpeed: 0.25, restSpin: 0.25, restTime: 0.6,  // repouso: m/s, rad/s e tempo (s) para congelar
    hitJ: 0.35                                       // impacto conta quando impulso normal > hitJ·massa (N·s)
  };
  /* TROPEÇO DO PNEU: um pneu que escorrega de lado em alta velocidade (freio de mão, rodada) afunda na pista (parede lateral/aro) e a
     força lateral passa do atrito normal. É ela, aplicada na altura do chão contra o centro de massa, que derruba o carro alto.
     Só "engata" (p.dig sobe rápido, rise 1/s, e cai devagar, fall 1/s; acima de enter vira regime livre) com o carro acima de speed0..speed1 (m/s) e de lado (beta0..beta1 rad), e só em carro estreito/alto (bitola/(2·altura do cg) = ssf: pleno abaixo de ssf1, nenhum acima de ssf0: carro baixo desliza sem cavar); então age
     nas rodas já bem além do pico (slip0..slip1 = deriva/pico) com velocidade lateral da roda em lat0..lat1 (m/s); em terra/areia (aderência baixa) o pneu cava mais. mu = coeficiente extra (x carga da roda). Em condução normal vale zero. */
  const TRIP = { mu: 1.8, soft: 1.2, ssf0: 1.62, ssf1: 1.45, speed0: 16.8, speed1: 20, beta0: 0.25, beta1: 0.5, lat0: 5, lat1: 12, slip0: 1.6, slip1: 3.2, rise: 14, fall: 0.8, enter: 0.25 };
  /* pontos de contato da carroceria (relativos ao centro de massa; x direita, y cima, z frente), em 2 estações (frente/trás) */
  function bodyShape(cfg, track, wb, zc) {
    const cg = cfg.cg, halfW = track / 2 + 0.12, top = cg * 1.9 + 0.45, zs = (wb + 1) * 0.45;
    const prof = [[0.44, 1, 'roof'], [0.59, 0.73, 'roof'], [0.93, 0.61, 'side'], [1, 0.27, 'side'], [0.8, 0, 'body']];   // [fração da meia-largura, altura relativa ao teto, tipo]
    const pts = [];
    for (const sz of [1, -1]) for (const sx of [1, -1]) for (const [fx, fy, kind] of prof) {
      const yg = fy ? fy * top : 0.16;                                   // altura sobre o chão (assoalho com vão de 16 cm)
      pts.push({ l: { x: sx * fx * halfW, y: yg - cg, z: zc + sz * zs }, kind, region: (sz > 0 ? 'front' : 'rear') + (sx > 0 ? 'Right' : 'Left') });
    }
    return { pts, halfW, top };
  }
  function create(c, wheels, options, sample) {
    const cfg = configFor(c, options), bike = !!cfg.bike, geometry = derive(cfg, wheels, bike);
    const { centerZ, wheelbase: wb, track } = geometry, mean = (a, k) => a.reduce((s, w) => s + w[k], 0) / Math.max(1, a.length);
    const p = c.physics = {
      cfg, bike, ...geometry,
      wheels: wheels.map(w => ({ ...w, contact: false, compression: 0, offset: 0, spin: 0, load: 0, slipSpin: 0 })),
      y: sample(c.x, c.z).height + cfg.cg, vy: 0, vx: Math.sin(c.h) * c.speed, vz: Math.cos(c.h) * c.speed,
      pitch: 0, roll: 0, pitchV: 0, rollV: 0, yawV: 0, grounded: 0, gear: 1, rpm: cfg.idle || 800, surface: 'asfalto', slip: 0, impact: 0, beta: 0,
      lastX: c.x, lastZ: c.z, lastSpeed: c.speed, airTime: 0, shiftT: 0, cutT: 0, accel: 0, throttle: 0, lean: 0, hbT: 0, wheelspin: 0,
      dig: 0, rolling: false, flipRest: false, flipT: 0, hitActive: false, hitEv: null, hits: [], upDot: 1, state: 'grounded', scrape: 0, bodyContact: false,
      bikeState: 'riding', fallT: 0, fallCd: 0, fallSide: 1, fallEv: null, slipR: 0, slipHigh: false, riderOff: false, pw: 0, pwV: 0, wheelieT: 0, lift: 0, stPrev: 0, csT: 0, csDir: 0, backT: 0, raiseT: 0, landFall: false   // moto: estado de queda, derrapagem, empinar (pw), contra-esterço
    };
    const ground = wheels.map(w => { const r = rotate({ x: w.x, y: 0, z: w.z - centerZ }, c.h, 0, 0); return { ...w, g: sample(c.x + r.x, c.z + r.z).height }; });
    p.pitch = -Math.atan2(mean(ground.filter(w => w.front), 'g') - mean(ground.filter(w => !w.front), 'g'), wb);
    p.roll = bike ? 0 : Math.atan2(mean(ground.filter(w => w.x > 0), 'g') - mean(ground.filter(w => w.x < 0), 'g'), track);
    p.y = mean(ground, 'g') + cfg.cg * Math.cos(p.pitch) * Math.cos(p.roll);
    c.y = p.y - cfg.cg;
    return p;
  }
  function syncSpeed(c) { const p = c.physics; c.speed = p.vx * Math.sin(c.h) + p.vz * Math.cos(c.h); p.lastSpeed = c.speed; }

  /* ---------- motor do carro: potência constante + câmbio automático (giro/som e pausa curta na troca) ---------- */
  function engineCar(p, k, input, forward, dt) {
    const thr = clamp(input.throttle || 0, -1, 1), v = Math.abs(forward), N = k.gearN;
    if (thr < 0 && forward < 1.0) p.gear = -1; else if (p.gear < 0 && (thr > 0 || (thr === 0 && v < 0.5))) p.gear = 1;
    p.shiftT = Math.max(0, p.shiftT - dt); p.cutT = Math.max(0, p.cutT - dt);
    const factory = k.factory, ratios = factory?.ratios?.length === N ? factory.ratios : null;
    const vTop = i => ratios ? (k.redline / 60) * 2 * Math.PI * k.wheelRadius / (ratios[i - 1] * factory.finalDrive)
      : k.vmax * 1.04 * Math.pow(i / N, 0.78);
    if (p.gear > 0 && p.shiftT <= 0) {
      const up = Math.abs(thr) > 0.5 ? 0.97 : 0.72;
      if (p.gear < N && v > vTop(p.gear) * up) { p.gear++; p.shiftT = 0.3; p.cutT = 0.12; }
      else if (p.gear > 1 && v < vTop(p.gear - 1) * 0.55) { p.gear--; p.shiftT = 0.3; }
    }
    const span = p.gear > 0 ? vTop(p.gear) : k.revMax, rpmT = Math.max(k.idle * (thr ? 1.3 : 1), (v / span) * k.redline, (p.gear === 1 && thr > 0) ? k.redline * 0.45 * thr : 0);
    p.rpm += (Math.min(rpmT, k.redline * 1.02) - p.rpm) * (1 - Math.exp(-dt * 12));
    let F = 0;
    if (thr > 0 && p.gear > 0) {
      const wheelPower = k.power * (factory ? .9 : 1);
      const gearForce = ratios ? factory.torque * ratios[p.gear - 1] * factory.finalDrive * .9 / k.wheelRadius : Infinity;
      F = thr * Math.min(k.fmax, gearForce, wheelPower / Math.max(v, 0.5));
      if (v > k.vmax) F *= Math.max(0, 1 - (v - k.vmax) / (factory?.maxKmh ? .35 : 2));
      if (input.maxSpeed && v > input.maxSpeed) F *= Math.max(0, 1 - (v - input.maxSpeed) / 2);
      if (p.cutT > 0) F *= 0.25;
    } else if (thr < 0 && p.gear < 0) {
      F = thr * k.fmax * 0.6 * (v > k.revMax ? Math.max(0, 1 - (v - k.revMax) / 2) : 1);
    } else if (v > 0.4) F = -Math.sign(forward) * k.mass * (0.55 + 0.012 * v);   // freio-motor ao soltar
    p.throttle = Math.abs(thr);
    return F;
  }
  /* ---------- moto: motor com curva de torque e caixa (modelo antigo) ---------- */
  function drivetrain(p, k, input, forward, dt, wheelR) {
    const thr = clamp(input.throttle || 0, -1, 1), v = Math.abs(forward);
    const wantReverse = thr < 0 && k.rev > 0;
    if (wantReverse && forward < 1.2) p.gear = -1;
    else if (p.gear < 0 && thr > 0) p.gear = 1;
    else if (p.gear < 0 && !wantReverse && v < 0.5) p.gear = 1;
    const wheelRpm = v / wheelR * 60 / (2 * Math.PI), N = k.gears.length;
    p.shiftT = Math.max(0, p.shiftT - dt); p.cutT = Math.max(0, p.cutT - dt);
    if (p.gear > 0 && p.shiftT <= 0) {
      const rpmNow = wheelRpm * k.gears[p.gear - 1] * k.final, hold = Math.abs(thr) > 0.75 ? 0.93 : 0.8;
      if (rpmNow > k.redline * hold && p.gear < N) { p.gear++; p.shiftT = 0.35; p.cutT = 0.16; }
      else if (p.gear > 1 && wheelRpm * k.gears[p.gear - 2] * k.final < k.redline * 0.78 && rpmNow < k.redline * 0.36) { p.gear--; p.shiftT = 0.35; }
    }
    const ratio = (p.gear < 0 ? k.rev : k.gears[p.gear - 1]) * k.final, rpmWheel = wheelRpm * ratio;
    const launch = (p.gear === 1 || p.gear < 0) ? k.redline * 0.4 * Math.min(1, Math.abs(thr) * 1.2) : 0;
    const rpm = Math.max(k.idle * 1.15, rpmWheel, launch);
    p.rpm += (Math.min(rpm, k.redline * 1.02) - p.rpm) * (1 - Math.exp(-dt * 14));
    let Tn = torqueCurve(clamp(rpm / k.redline, 0.1, 1.15));
    if (rpm > k.redline) Tn *= Math.max(0, 1 - (rpm - k.redline) / 350);
    const sgn = p.gear < 0 ? -1 : 1, active = (thr > 0 && p.gear > 0) || (thr < 0 && p.gear < 0);
    let F = 0;
    if (active && !(p.cutT > 0)) {
      F = sgn * Math.abs(thr) * k.torque * Tn * ratio * k.eff / wheelR;
      if (k.factory) F = Math.min(F, Math.abs(thr) * k.factory.power * k.eff / Math.max(v, 0.5));
      const maxV = Math.min(input.maxSpeed || 99, k.vmax || 99);
      if (v > maxV) F *= Math.max(0, 1 - (v - maxV) / 2.5);
    }
    if (!active && Math.abs(thr) < 0.05 && p.gear > 0 && v > 0.5) F -= Math.sign(forward) * 0.045 * k.mass * G * smooth(0.5, 6, v) * (ratio / 12);
    p.throttle = Math.abs(thr);
    return F;
  }

  /* curva do pneu: sobe até 1 no pico (x = |deriva|/pico = 1) e cai suavemente até "slide" */
  const tire = (x, slide) => x <= 1 ? x * (2 - x) : 1 - (1 - slide) * smooth(1, 3.2, x);

  /* ---------- carro / ônibus ---------- */
  /* edição ao vivo: o carro já existe e c.handlingOverrides/c.drivetrain mudaram. Chamar entre dois passos.
     Fica com a configuração e os derivados de um carro recém-criado, sem mover o modelo nem perder velocidade.
     Devolve null (nada mudou, moto ou sem física), 'hot' (só configuração) ou 'rebuild' (molas, inércia ou eixos refeitos). */
  function retune(c) {
    const p = c.physics;
    if (!p || p.bike) return null;
    const old = p.cfg, cfg = configFor(c), geometry = derive(cfg, p.wheels, false);
    const changed = PARAMS.filter(d => old[d.cfg] !== cfg[d.cfg]);
    if (!changed.length) return null;
    // a origem do modelo fica onde está, mesmo que o centro de massa mude de lugar
    const before = rotate({ x: 0, y: old.cg, z: p.centerZ }, c.h, p.pitch, p.roll), after = rotate({ x: 0, y: cfg.cg, z: geometry.centerZ }, c.h, p.pitch, p.roll);
    c.x += after.x - before.x; p.y += after.y - before.y; c.z += after.z - before.z;
    Object.assign(p, geometry, { cfg });
    for (const w of p.wheels) { w.lastLength = undefined; w.alpha = undefined; }      // memória da suspensão e do pneu recomeça
    p.gear = Math.min(p.gear, cfg.gearN);
    c.y = p.y - cfg.cg; p.lastX = c.x; p.lastZ = c.z;
    return changed.some(d => d.apply !== 'hot') ? 'rebuild' : 'hot';
  }
  /* álgebra 3D mínima (vetores [x,y,z]) para o solver de contatos */
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  /* ORIENTAÇÃO: o estado público continua sendo Euler (c.h guinada, p.pitch, p.roll; ordem Y·X·Z, a mesma do renderizador), mas no regime livre a
     integração é feita com matriz de rotação e velocidade angular no mundo (p.W). Cada passo o Euler é refeito da matriz (arfagem em ±90°, rolagem
     em ±180°, guinada contínua), então não há trava de ângulo nem gimbal: o carro dá a volta que o momento angular mandar. */
  function rotMat(h, pitch, roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), ch = Math.cos(h), sh = Math.sin(h);
    return [ch * cr + sh * sp * sr, -ch * sr + sh * sp * cr, sh * cp, cp * sr, cp * cr, -sp, -sh * cr + ch * sp * sr, sh * sr + ch * sp * cr, ch * cp];   // linhas; colunas = eixos do carro (x direita, y cima, z frente)
  }
  const mul3 = (A, B) => [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
    A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
    A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  /* R' = Exp([w]x · dt) · R (Rodrigues, giro no mundo) */
  function spinR(R, w, dt) {
    const th = Math.hypot(w[0], w[1], w[2]) * dt; if (th < 1e-12) return R;
    const kx = w[0] * dt / th, ky = w[1] * dt / th, kz = w[2] * dt / th, s = Math.sin(th), c1 = 1 - Math.cos(th);
    return mul3([1 + c1 * (kx * kx - 1), -s * kz + c1 * kx * ky, s * ky + c1 * kx * kz, s * kz + c1 * kx * ky, 1 + c1 * (ky * ky - 1), -s * kx + c1 * ky * kz,
      -s * ky + c1 * kx * kz, s * kx + c1 * ky * kz, 1 + c1 * (kz * kz - 1)], R);
  }
  const wrapPi = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  /* Euler (h, pitch, roll) de uma matriz; h0/roll0 = valores anteriores (continuidade da guinada e saída do gimbal) */
  function eulerOf(R, h0, roll0) {
    const pitch = Math.asin(clamp(-R[5], -1, 1));
    let h, roll;
    if (Math.hypot(R[2], R[8]) > 1e-4) { h = Math.atan2(R[2], R[8]); roll = Math.atan2(R[3], R[4]); }
    else { const hh = wrapPi(h0), a = Math.atan2(-R[6], R[0]); h = hh; roll = R[5] < 0 ? hh - a : a - hh; }                 // arfagem de ±90°: só (h ∓ roll) é definido, fica a guinada anterior
    return { h: h0 + wrapPi(h - h0), pitch, roll: wrapPi(roll) };
  }
  /* velocidade angular no mundo a partir das taxas de Euler (yawV, pitchV, rollV) e o caminho de volta (singular em arfagem ±90°: aí mantém as taxas) */
  function eulerOmega(c, p) {
    const ch = Math.cos(c.h), sh = Math.sin(c.h), cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    return [p.pitchV * ch + p.rollV * sh * cp, p.yawV - p.rollV * sp, -p.pitchV * sh + p.rollV * ch * cp];
  }
  function eulerRates(c, p, w) {
    const ch = Math.cos(c.h), sh = Math.sin(c.h), cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
    if (Math.abs(cp) < 0.05) return;
    const pv = w[0] * ch - w[2] * sh, rv = (w[0] * sh + w[2] * ch) / cp;                                                    // componentes em eb e ec
    p.pitchV = pv; p.rollV = rv; p.yawV = w[1] + rv * sp;
  }
  /* referencial do corpo rígido: I⁻¹ no mundo (tensor principal p.I) e a velocidade angular no mundo (p.W no regime livre; taxas de Euler fora dele) */
  function rigidFrame(c, p) {
    const R = rotMat(c.h, p.pitch, p.roll), I = p.I || [p.ix, p.iy, p.iz], ex = [R[0], R[3], R[6]], ey = [R[1], R[4], R[7]], ez = [R[2], R[5], R[8]];
    return {
      iw: u => { const a = dot3(u, ex) / I[0], b = dot3(u, ey) / I[1], d = dot3(u, ez) / I[2];
        return [ex[0] * a + ey[0] * b + ez[0] * d, ex[1] * a + ey[1] * b + ez[1] * d, ex[2] * a + ey[2] * b + ez[2] * d]; },
      omega: () => p.freeActive ? p.W.slice() : eulerOmega(c, p),
      setRates: w => { if (p.freeActive) p.W = w.slice(); eulerRates(c, p, w); }
    };
  }
  /* impulso J (N·s, mundo) aplicado num ponto a r (m, mundo, relativo ao centro de massa): mexe em velocidade linear e nas três taxas de giro.
     Para batidas/tropeços de carroceria vindos de fora do solver (meio-fio, outro carro). Carro dormindo (capotado em repouso) acorda. */
  function kick(c, jx, jy, jz, rx, ry, rz) {
    const p = c.physics, F = rigidFrame(c, p), m = p.cfg.mass, w = F.omega(), iv = F.iw(cross3([rx, ry, rz], [jx, jy, jz]));
    p.vx += jx / m; p.vy += jy / m; p.vz += jz / m; F.setRates([w[0] + iv[0], w[1] + iv[1], w[2] + iv[2]]);
    p.flipRest = false; p.flipT = 0; syncSpeed(c);
  }
  /* Contatos de carroceria contra o terreno (só no regime livre). Chamado depois da integração, com a pose já atualizada:
     resolve impulsos normais (restituição só com velocidade normal alta) e atrito de Coulomb em 3D com o tensor de inércia
     do carro (ix, iy, iz), converte de volta para as taxas de Euler (yawV, pitchV, rollV) e corrige a penetração subindo p.y.
     Impulsos acumulados são limitados em >= 0 (só empurra), então o solver não injeta energia. Devolve true se algum ponto tocou. */
  function bodyContacts(c, p, k, sample) {
    const m = k.mass, F = rigidFrame(c, p), iw = F.iw, w = F.omega(), v = [p.vx, p.vy, p.vz], act = [];
    for (const pt of p.body.pts) {
      const rr = rotate(pt.l, c.h, p.pitch, p.roll), r = [rr.x, rr.y, rr.z], qx = c.x + rr.x, qy = p.y + rr.y, qz = c.z + rr.z, g = sample(qx, qz), depth = g.height - qy;
      if (depth < -ROLL.slop) continue;
      const gx = g.gx || 0, gz = g.gz || 0, inv = 1 / Math.sqrt(1 + gx * gx + gz * gz), nn = [-gx * inv, inv, -gz * inv], rn = cross3(r, nn);
      const grip = g.grip === undefined ? 1 : g.grip, mu = lerp(ROLL.muSoft, ROLL.mu, clamp((grip - 0.5) / 0.5, 0, 1));
      act.push({ pt, r, n: nn, rn, depth, mu, kn: 1 / m + dot3(cross3(iw(rn), r), nn), accN: 0, acc: [0, 0, 0], target: null, vn0: 0, vt0: 0, x: qx, y: qy, z: qz });
    }
    if (!act.length) return false;
    for (const e of act) {                                                                                          // velocidade pré-impacto de TODOS os pontos antes de resolver (senão o 1º impulso contamina o alvo do 2º)
      const wr = cross3(w, e.r), vp = [v[0] + wr[0], v[1] + wr[1], v[2] + wr[2]], vn = dot3(vp, e.n);
      e.vn0 = vn; e.target = vn < -ROLL.hardImpact ? -ROLL.restitution * vn : 0; e.vt0 = Math.hypot(vp[0] - e.n[0] * vn, vp[1] - e.n[1] * vn, vp[2] - e.n[2] * vn);
    }
    for (let it = 0; it < ROLL.iter; it++) for (let q = 0; q < act.length; q++) {                       // varre ida e volta (Gauss-Seidel simétrico: sem viés de ordem entre os cantos)
      const e = act[it & 1 ? act.length - 1 - q : q];
      const r = e.r, n = e.n, wr = cross3(w, r);
      let vp = [v[0] + wr[0], v[1] + wr[1], v[2] + wr[2]], vn = dot3(vp, n);
      const jn = Math.max(e.accN + (e.target - vn) / e.kn, 0) - e.accN;
      if (jn) {
        e.accN += jn; const iv = iw(e.rn);
        v[0] += n[0] * jn / m; v[1] += n[1] * jn / m; v[2] += n[2] * jn / m; w[0] += iv[0] * jn; w[1] += iv[1] * jn; w[2] += iv[2] * jn;
        const wr2 = cross3(w, r); vp = [v[0] + wr2[0], v[1] + wr2[1], v[2] + wr2[2]]; vn = dot3(vp, n);
      }
      // atrito de Coulomb: impulso tangencial acumulado dentro do cone mu·N
      const vt = [vp[0] - n[0] * vn, vp[1] - n[1] * vn, vp[2] - n[2] * vn], s = Math.hypot(vt[0], vt[1], vt[2]);
      if (s < 1e-9 || e.accN <= 0) continue;
      const t = [vt[0] / s, vt[1] / s, vt[2] / s], kt = 1 / m + dot3(cross3(iw(cross3(r, t)), r), t), jt = -s / kt;
      let nx = e.acc[0] + t[0] * jt, ny = e.acc[1] + t[1] * jt, nz = e.acc[2] + t[2] * jt;
      const lim = e.mu * e.accN, mag = Math.hypot(nx, ny, nz);
      if (mag > lim) { const f = lim / mag; nx *= f; ny *= f; nz *= f; }
      const d = [nx - e.acc[0], ny - e.acc[1], nz - e.acc[2]], iv = iw(cross3(r, d));
      e.acc = [nx, ny, nz];
      v[0] += d[0] / m; v[1] += d[1] / m; v[2] += d[2] / m; w[0] += iv[0]; w[1] += iv[1]; w[2] += iv[2];
    }
    p.vx = v[0]; p.vy = v[1]; p.vz = v[2];
    F.setRates(w);
    let deep = 0, jMax = 0, best = null, slide = 0, touch = false;
    for (const e of act) {
      deep = Math.max(deep, e.depth);
      if (e.accN > 0) { touch = true; if (e.accN > jMax) { jMax = e.accN; best = e; } if (e.vn0 > -1) slide = Math.max(slide, e.vt0); }
    }
    if (deep > ROLL.lift) p.y += Math.min(deep - ROLL.lift, 0.4);
    p.scrape = slide > 2 ? slide : 0;
    if (jMax > ROLL.hitJ * m) {                                                                                     // impacto de verdade: um evento por quique (histerese até soltar o contato)
      const dv = jMax / m;
      if (!p.hitActive) {
        p.hitActive = true;
        if (p.hits.length >= 16) p.hits.shift();
        p.hitEv = { kind: best.pt.kind, region: best.pt.region, j: jMax, dv, vn: best.vn0, x: best.x, y: best.y, z: best.z, scrape: false };
        p.hits.push(p.hitEv); p.impact = Math.max(p.impact, dv);
      } else if (p.hitEv && dv > p.hitEv.dv && p.hits.indexOf(p.hitEv) >= 0) {                                   // o pico pode vir 1-2 passos depois (outro canto)
        Object.assign(p.hitEv, { kind: best.pt.kind, region: best.pt.region, j: jMax, dv, vn: best.vn0, x: best.x, y: best.y, z: best.z }); p.impact = Math.max(p.impact, dv);
      }
    }
    if (!touch) p.hitActive = false;
    return touch;
  }

  /* passo angular do regime livre. L = I·w (mundo) só muda pelo torque T (conservação do momento angular, sem amortecimento); a orientação gira
     pelo w do ponto médio (ponto médio do passo, segunda ordem: a energia de giro quase não deriva). Refaz Euler (c.h, p.pitch, p.roll) e as taxas de telemetria. */
  function spinBody(c, p, T, dt) {
    const I = p.I, R0 = rotMat(c.h, p.pitch, p.roll), w0 = p.W;
    const axes = R => [[R[0], R[3], R[6]], [R[1], R[4], R[7]], [R[2], R[5], R[8]]];
    const toL = (R, w) => { const E = axes(R), L = [0, 0, 0]; for (let i = 0; i < 3; i++) { const a = I[i] * dot3(w, E[i]); L[0] += E[i][0] * a; L[1] += E[i][1] * a; L[2] += E[i][2] * a; } return L; };
    const toW = (R, L) => { const E = axes(R), w = [0, 0, 0]; for (let i = 0; i < 3; i++) { const a = dot3(L, E[i]) / I[i]; w[0] += E[i][0] * a; w[1] += E[i][1] * a; w[2] += E[i][2] * a; } return w; };
    const L0 = toL(R0, w0), L = [L0[0] + T[0] * dt, L0[1] + T[1] * dt, L0[2] + T[2] * dt];
    const w1 = toW(R0, L), w2 = toW(spinR(R0, w1, dt / 2), L), Rn = spinR(R0, w2, dt);
    let w = toW(Rn, L); const mag = Math.hypot(w[0], w[1], w[2]);
    if (mag > ROLL.maxSpin) { const f = ROLL.maxSpin / mag; w = [w[0] * f, w[1] * f, w[2] * f]; }
    p.W = w;
    const e = eulerOf(Rn, c.h, p.roll); c.h = e.h; p.pitch = e.pitch; p.roll = e.roll; eulerRates(c, p, w);
  }
  function stepCar(c, input, dt, sample) {
    const p = c.physics, k = p.cfg, m = k.mass, n = p.wheels.length, dmg = c.dmg;
    /* capotamento: regime livre (entra com ângulo grande ou giro alto, sai só assentado sobre as rodas) */
    const rollOn = !!p.body && k.rollover !== false, upY = Math.cos(p.pitch) * Math.cos(p.roll);
    if (rollOn && p.flipRest) {                                                         // capotado e parado: congela; qualquer empurrão acorda
      if (Math.hypot(p.vx, p.vy, p.vz) < 2 * ROLL.restSpeed && (p.freeActive && p.W ? Math.hypot(p.W[0], p.W[1], p.W[2]) : Math.hypot(p.yawV, p.pitchV, p.rollV)) < 2 * ROLL.restSpin) {
        p.vx = p.vy = p.vz = p.yawV = p.pitchV = p.rollV = 0; if (p.W) p.W = [0, 0, 0]; p.accel = 0; p.scrape = 0; p.hitActive = false;
        syncSpeed(c); c.y = p.y - k.cg; p.lastX = c.x; p.lastZ = c.z; return;
      }
      p.flipRest = false; p.flipT = 0;
    }
    const rollFree = k.rollFree || ROLL.free, pitchFree = k.pitchFree || ROLL.pitchFree;
    const free = rollOn && (p.rolling || Math.abs(p.roll) > rollFree || Math.abs(p.pitch) > pitchFree || Math.abs(p.rollV) > ROLL.spinFree || Math.abs(p.pitchV) > ROLL.spinFree || p.dig > TRIP.enter);   // (dig: derrapando de lado em alta velocidade, o tropeço do pneu manda: torque do chão em 3D)
    if (free && !p.freeActive) { p.W = eulerOmega(c, p); p.freeActive = true; } else if (!free) p.freeActive = false;   // regime livre: a velocidade angular passa a ser vetor no mundo (p.W)
    const tireK = free ? smooth(0.25, 0.65, upY) : 1;                                    // de cabeça para baixo/de lado, pneu não segura nada
    const sh = Math.sin(c.h), ch = Math.cos(c.h), forward = p.vx * sh + p.vz * ch, side = p.vx * ch - p.vz * sh, v = Math.abs(forward), speed = Math.hypot(p.vx, p.vz);
    const hand = !!input.handbrake; p.hbT = hand ? 0.7 : Math.max(0, p.hbT - dt);
    const beta = speed > 2 ? Math.atan2(side, Math.max(Math.abs(forward), 2)) * Math.sign(forward || 1) : 0; p.beta = beta;
    const surfMu = (g) => (g.grip === undefined ? 1 : k.offroad ? 1 - (1 - g.grip) * 0.45 : g.grip);

    /* direção: esterço máximo = o que leva o pneu dianteiro ao pico de aderência nesta velocidade (vira tudo o que dá, sem arrastar) */
    const aMax = Math.min(k.muF, k.muR) * G * 0.95, L = p.wheelbase;
    const roadSpeed = smooth(3.5, 11, v);
    const slipAllowance = p.hbT > 0 ? 1.35 : lerp(1.35, .36, roadSpeed);
    const cornerBudget = p.hbT > 0 ? 1 : lerp(1, .79, roadSpeed);
    let steerMax = Math.min(k.steerLock, L * aMax * cornerBudget / Math.max(v * v, 1) + k.peak * slipAllowance);
    if (dmg) steerMax *= 1 - 0.3 * dmg.total;
    const pull = dmg ? clamp((dmg.right - dmg.left) * 0.05, -0.06, 0.06) * smooth(2, 10, v) : 0;
    // contra-esterço automático (estabilidade): as rodas apontam para onde o carro está indo quando ele escorrega
    const counter = p.hbT > 0 ? 0 : clamp(beta * k.stab * 0.85 * (k.counter === undefined ? 1 : k.counter * 3), -0.35, 0.35) * smooth(3, 8, v) * (forward >= 0 ? 1 : 0);
    const target = clamp((input.steer || 0) * steerMax + counter + pull, -k.steerLock, k.steerLock);
    const addingSteer = Math.abs(target) > Math.abs(c.steer) && Math.sign(target) === Math.sign(c.steer || target);
    const rate = k.steerRate * (addingSteer ? (p.hbT > 0 ? 1 : lerp(1, .48, roadSpeed)) : 1.7) * (1 - 0.35 * smooth(10, 40, v));
    c.steer += clamp(target - c.steer, -rate * dt, rate * dt);
    // Conforme o pneu pede força para virar, reserve parte da aderência
    // antes de mandar torque às rodas. Em reta, preserve o arranque calibrado.
    const lateralDemand = v * v * Math.abs(Math.tan(c.steer)) / (L * Math.max(1, aMax));
    const turnDemand = Math.max(lateralDemand, .76 * Math.abs(input.steer || 0));
    const driveReserve = p.hbT > 0 ? 1 : 1 - .5 * smooth(3, 9, v) * smooth(.2, .85, turnDemand);

    const drivenSet = w => drivenWheel(k, w.front);
    const frontN = p.wheels.filter(w => w.front).length || 1, rearN = Math.max(1, n - frontN);
    let Fdrive = engineCar(p, k, input, forward, dt);
    if (dmg) Fdrive *= 1 - 0.6 * Math.min(1, dmg.front + 0.3 * dmg.total);
    p.driveF = Fdrive;                                      // driveF e w.fLon/fLat/fBrake/slipLat: só leitura (telemetria)
    const brakeIn = clamp(input.brake || 0, 0, 1);

    /* 1) suspensão: carga em cada roda */
    let fy = -m * G, torqueP = 0, torqueR = 0, fx = 0, fz = 0, ty = 0, contacts = 0, totalLoad = 0, maxImpact = 0, slipMax = 0, spinMax = 0;
    for (const w of p.wheels) {
      const mount = point(c, { x: w.x, y: w.y + k.travel, z: w.z }), ground = sample(mount.x, mount.z, speed);
      w.g = ground; w.mx = mount.x; w.mz = mount.z;
      const wr = w.lost ? 0.14 : w.r, length = mount.y - ground.height - wr, compression = k.travel + k.sag - length;
      const rate2 = w.lastLength === undefined ? 0 : (length - w.lastLength) / dt; w.lastLength = length;
      const kSpring = k.spring[w.front ? 0 : 1], mCorner = m * (w.front ? k.fb / frontN : (1 - k.fb) / rearN), damper = 2 * Math.sqrt(kSpring * mCorner) * (k.zetaC ? (rate2 < 0 ? k.zetaC : k.zetaR) : k.zeta);
      w.contact = compression > 0 && length > -1.2 && !(free && upY < 0.25); w.load = 0;   // invertido: sem contato fantasma
      w.mCorner = mCorner;
      w.compression = clamp(compression / (2 * k.travel + k.sag), 0, 1);
      w.offset = w.contact ? clamp(compression - k.sag, -k.sag, k.travel) : -k.sag;
      if (!w.contact) continue;
      contacts++; p.surface = ground.name || 'terra';
      // regime livre: amortecedor com válvula de alívio (acima de 1,5 m/s a força cresce só 25%): em capotamento/pouso a roda se move a vários m/s e um amortecedor linear absorveria toda a energia de giro
      const damp = free ? Math.sign(rate2) * (Math.min(Math.abs(rate2), 1.5) + Math.max(0, Math.min(Math.abs(rate2), 8) - 1.5) * ROLL.valve) : clamp(rate2, -8, 8);
      const load = tireK < 1 ? clamp(kSpring * compression - damper * damp, 0, m * G * 1.5) * tireK : clamp(kSpring * compression - damper * damp, 0, m * G * 1.5);
      w.load = load; totalLoad += load; fy += load; maxImpact = Math.max(maxImpact, -rate2);
      const local = rotate({ x: w.x, y: w.y - k.cg, z: w.z - p.centerZ }, 0, p.pitch, p.roll);
      torqueP -= local.z * load; torqueR += local.x * load;
      const gx = ground.gx || 0, gz = ground.gz || 0, slopeDen = 1 + gx * gx + gz * gz;     // o peso puxa ladeira abaixo
      fx -= load * gx / slopeDen; fz -= load * gz / slopeDen;
    }
    /* divisão da força do motor entre as rodas motrizes (pela carga, como um diferencial autoblocante simples) */
    const driven = p.wheels.filter(w => w.contact && !w.lost && drivenSet(w));
    let dLoad = 0; for (const w of driven) dLoad += k.drive === 'all' ? (w.front ? k.awdF : 1 - k.awdF) * w.load : w.load;

    /* 2) pneus */
    let wheelspin = 0, tripMax = 0;
    p.dig += ((smooth(TRIP.speed0, TRIP.speed1, speed) * smooth(TRIP.beta0, TRIP.beta1, Math.abs(beta)) * smooth(TRIP.ssf0, TRIP.ssf1, p.track / (2 * k.cg))) - p.dig) * (1 - Math.exp(-dt * (speed > TRIP.speed0 && Math.abs(beta) > TRIP.beta0 ? TRIP.rise : TRIP.fall)));
    const Tw = [0, 0, 0];                                                               // regime livre: torque no mundo (r x F) de todas as forças do chão sobre o centro de massa
    const xfer = free ? 1 : (k.transfer || 0.8);                                      // no regime livre a força do pneu age com o braço inteiro do centro de massa
    for (const w of p.wheels) {
      if (!w.contact) { w.fLon = w.fLat = w.fBrake = w.slipLat = 0; w.skidEffect = 0; w.slipSpin *= Math.exp(-dt * 3); w.spin += (forward / w.r + w.slipSpin) * dt; continue; }
      const load = w.load, ground = w.g;
      const steer = wheelSteer(k, w.front, c.steer), ang = c.h + steer, s = Math.sin(ang), co = Math.cos(ang);
      const rx = w.mx - c.x, rz = w.mz - c.z, wvx = p.vx + p.yawV * rz, wvz = p.vz - p.yawV * rx;
      const lon = wvx * s + wvz * co, lat = wvx * co - wvz * s, alon = Math.abs(lon);
      const mu = (w.front ? k.muF : k.muR) * surfMu(ground) * (w.lost ? 0.5 : 1), limit = Math.max(1, load * mu);
      const rearLocked = hand && !w.front;

      /* longitudinal: motor, freio (ABS), freio de mão, rolamento */
      let lonF = 0, spinning = false;
      const driveLimit = limit * (1 + ((k.factory?.launchGrip || 1) - 1) * (1 - smooth(21, 39, speed)));
      if (drivenSet(w) && !w.lost && dLoad > 0) {
        const share = (k.drive === 'all' ? (w.front ? k.awdF : 1 - k.awdF) : 1) * load / dLoad;
        let want = Fdrive * share;
        if (Fdrive > 0 && driveReserve < 1) {
          want = Math.min(want, driveLimit * driveReserve);
        }
        if (Fdrive > 0 && want > driveLimit) {                                         // patinou
          const allow = driveLimit * (1 + (1 - k.tc) * 0.5);                          // controle de tração corta o excesso
          spinning = want > allow * 0.98 || k.tc < 0.5; want = Math.min(want, allow);
        }
        if (!rearLocked) lonF += want;
      }
      const brakeShare = w.front ? k.brakeF / frontN : (1 - k.brakeF) / rearN;
      let brakeF = brakeIn * k.brakeA * m * brakeShare;
      if (input.park) brakeF += 12 * m / n;
      brakeF = Math.min(brakeF, limit * 0.97);                                         // ABS: freia no limite sem travar
      const stopF = alon * w.mCorner / dt;                                             // nunca inverte o sentido só freando
      lonF -= Math.sign(lon) * Math.min(brakeF, stopF);
      lonF -= Math.sign(lon) * Math.min((k.crr + (ground.rolling || 0) * 0.04) * load, stopF);
      if (w.lost) lonF -= Math.sign(lon) * Math.min(0.5 * load, stopF);
      if (rearLocked) lonF = -Math.sign(lon) * Math.min(limit * 0.75 * k.slide * (k.hbForce === undefined ? 1 : 0.55 + 0.45 * k.hbForce), stopF + 1);
      lonF = clamp(lonF, -limit * 1.02, driveLimit * 1.02);

      /* lateral: deriva -> curva do pneu; círculo de atrito com o longitudinal; em baixa velocidade amortece o escorregão */
      const u = Math.min(1, Math.abs(lonF) / limit);
      let latMax = limit * Math.sqrt(Math.max(0, 1 - u * u * 0.6));         // círculo de atrito "de jogo": acelerando/freando no limite ainda dá para virar
      if (spinning) latMax *= lerp(0.7, 0.9, k.tc);                                    // roda patinando: a traseira sai
      if (rearLocked) latMax *= k.hbGrip;
      let alpha = Math.atan2(lat, Math.max(alon, 1.5));
      if (k.relax) { w.alpha = w.alpha === undefined ? alpha : w.alpha + (alpha - w.alpha) * Math.min(1, Math.max(speed, 1) * dt / k.relax); alpha = w.alpha; }   // mola de tração do IV: a deriva "chega" ao pneu depois de rolar alguns decímetros
      const x = Math.abs(alpha) / (k.peak * (rearLocked ? 0.6 : 1));
      let latF = -Math.sign(alpha) * latMax * tire(x, k.slide);
      const visc = clamp(-lat * w.mCorner * 14, -latMax, latMax), blend = smooth(0.8, 3.5, speed);
      latF = lerp(visc, latF, blend);
      let trip = 0;                                                                    // tropeço do pneu (ver TRIP): força lateral extra que derruba o carro alto
      if (!w.lost && p.dig > 1e-4) trip = p.dig * smooth(TRIP.lat0, TRIP.lat1, Math.abs(lat)) * smooth(TRIP.slip0, TRIP.slip1, x);
      if (trip > 0) {
        latF -= Math.sign(lat) * load * TRIP.mu * (1 + TRIP.soft * (1 - clamp(ground.grip === undefined ? 1 : ground.grip, 0, 1))) * trip;
        tripMax = Math.max(tripMax, trip);
      }

      w.fLon = lonF; w.fLat = latF; w.fBrake = Math.min(brakeF, stopF); w.slipLat = lat;
      const wx = s * lonF + co * latF, wz = co * lonF - s * latF;
      fx += wx; fz += wz; ty += rz * wx - rx * wz;
      torqueP += lonF * k.cg * xfer; torqueR -= latF * k.cg * xfer;                       // mergulho/rolagem (transferência de carga)
      if (free) {                                                                      // torque real: (ponto de contato - centro de massa) x força do chão (pneu + carga normal + componente da ladeira)
        const gx = ground.gx || 0, gz = ground.gz || 0, den = 1 + gx * gx + gz * gz, Fx = wx - load * gx / den, Fz = wz - load * gz / den, ry = ground.height - p.y;
        const hub = rotate({ x: w.x, y: w.y - k.cg, z: w.z - p.centerZ }, c.h, p.pitch, p.roll), hx = hub.x, hz = hub.z;   // ponto de contato: embaixo do cubo da roda (posição nominal, como a carga de mola)
        Tw[0] += ry * Fz - hz * load; Tw[1] += hz * Fx - hx * Fz; Tw[2] += hx * load - ry * Fx;
      }
      slipMax = Math.max(slipMax, Math.abs(lat)); if (spinning) wheelspin = 1;
      const spinV = spinning ? Math.min(14, 3 + Fdrive / m) : rearLocked ? -alon : 0;
      // A deriva normal do pneu gera força lateral. Os efeitos entram após
      // o pico de aderência ou quando a roda efetivamente começa a patinar.
      const lateralSkid = smooth(1.32, 2.05, x) * smooth(2.7, 6.4, Math.abs(lat)) * smooth(3.5, 7, speed);
      w.skidEffect = w.lost ? 0 : Math.max(
        lateralSkid,
        smooth(1.8, 8, Math.abs(w.slipSpin * w.r))
      ) * smooth(0, w.mCorner * G * .45, load);
      w.slipSpin += (spinV / w.r - w.slipSpin) * (1 - Math.exp(-dt * 10)); spinMax = Math.max(spinMax, Math.abs(spinV));
      w.spin += (lon / w.r + w.slipSpin) * dt;
    }
    p.wheelspin = wheelspin; p.trip = tripMax;                                         // trip: telemetria do tropeço do pneu (0..1)
    const drag = 0.6 * k.cdA * speed; fx -= p.vx * drag; fz -= p.vz * drag;
    if (!free && contacts >= 2 && speed < 0.12 && Math.abs(input.throttle || 0) < 0.01 && (input.park || hand || brakeIn > 0.5) && Math.hypot(fx, fz) < totalLoad * k.muR) {
      fx = fz = 0; p.vx = p.vz = 0; p.yawV *= Math.exp(-dt * 15);                      // parado no freio: segura a ladeira
    }
    if (free) {                                                                         // corpo livre: sem assistência, sem batente e sem amortecimento artificial (só os amortecedores das rodas e o atrito do pneu); o torque é Tw
      if (!contacts) p.airTime += dt;
    } else if (contacts) {
      /* manobra em baixa velocidade: o giro segue o volante (geometria), sem depender de escorregar o pneu */
      const curvature = (Math.tan(wheelSteer(k, true, c.steer)) - Math.tan(wheelSteer(k, false, c.steer))) / L;
      const yawKin = forward * curvature, low = 1 - smooth(2.5, 6.5, speed);
      if (low > 0) ty += (yawKin - p.yawV) * p.iy * 14 * low;
      /* estabilidade: se o carro gira mais do que o volante pede (traseira saindo), corta o excesso — mais forte nos carros "estáveis" */
      if (p.hbT <= 0 && speed > 4) {
        const want = clamp(yawKin, -aMax / speed * 1.1, aMax / speed * 1.1), over = p.yawV - want;
        if (Math.sign(over) === Math.sign(p.yawV) && Math.abs(p.yawV) > Math.abs(want)) ty -= over * p.iy * (2 + 10 * k.stab) * smooth(0.04, 0.2, Math.abs(beta) + Math.abs(over) * 0.15);
      }
      ty -= p.yawV * p.iy * 0.12;                                                       // amortecimento leve (reta firme)
      torqueP -= p.pitchV * p.ix * (k.pitchDamp || 1.8); torqueR -= p.rollV * p.iz * (k.rollDamp || 2.6);
      if (k.rollStop && Math.abs(p.roll) > k.rollStop) torqueR -= (p.roll - Math.sign(p.roll) * k.rollStop) * p.iz * 90 + p.rollV * p.iz * 4;   // batente: a carroceria encosta e para de rolar
    } else { p.airTime += dt; torqueP = torqueR = 0; }                                  // no ar o momento angular se conserva (sem amortecedor que auto-nivele)
    const ax = fx / m, az = fz / m; p.accel = ax * sh + az * ch;
    p.vx += ax * dt; p.vz += az * dt; p.vy += fy / m * dt;
    if (free) {                                                                         // sem trava de ângulo: momento angular no mundo, orientação por matriz, Euler refeito a cada passo
      spinBody(c, p, Tw, dt); p.torque = Tw;                                            // telemetria: torque do chão (mundo, N·m)
    } else {
      p.pitchV += torqueP / p.ix * dt; p.rollV += torqueR / p.iz * dt; p.yawV += ty / p.iy * dt;
      p.pitchV = clamp(p.pitchV, -3, 3); p.rollV = clamp(p.rollV, -3, 3); p.yawV = clamp(p.yawV, -4, 4);
      p.pitch = clamp(p.pitch + p.pitchV * dt, -1.25, 1.25); p.roll = clamp(p.roll + p.rollV * dt, -1.25, 1.25);
      c.h += p.yawV * dt;
    }
    c.x += p.vx * dt; c.z += p.vz * dt; p.y += p.vy * dt;
    const bodyHit = free ? bodyContacts(c, p, k, sample) : false;                       // teto, quinas, laterais e assoalho contra o terreno
    /* dissipação do capotamento: a partir da 1ª pancada (carroceria ou pneu de carro já tombado) o giro perde energia (pneu/lataria amassando, arrasto no chão e do ar). Cresce com a rotação acumulada desde então (a 1ª meia volta é livre, o que sustenta o capotamento; depois de 2-3 voltas o carro assenta). Antes da pancada (voo de rampa) o momento angular se conserva. */
    if (!free || !p.W) { p.freeAng = 0; p.crumple = false; }
    else {
      if (bodyHit && p.hitActive && p.hitEv && p.hitEv.dv > ROLL.crumpleDv) p.crumple = true;
      p.freeAir = bodyHit || contacts > 0 ? 0 : (p.freeAir || 0) + dt;
      if (p.crumple && p.freeAir > 0.15 && p.freeAng < ROLL.cAng0) p.crumple = false;                // só raspou a saída da rampa e voou: nada foi amassado, o momento angular volta a se conservar
      if (p.crumple) {
        p.freeAng = (p.freeAng || 0) + Math.hypot(p.W[0], p.W[1], p.W[2]) * dt;
        const f = Math.exp(-ROLL.cDamp * (bodyHit ? 1 : contacts > 0 ? ROLL.wheelDamp : ROLL.airDamp) * (ROLL.cBase + (1 - ROLL.cBase) * smooth(ROLL.cAng0, ROLL.cAng1, p.freeAng)) * dt);
        p.W = [p.W[0] * f, p.W[1] * f, p.W[2] * f]; eulerRates(c, p, p.W);
      }
    }
    const groundCenter = sample(c.x, c.z).height, groundCenter0 = groundCenter + (free ? 0 : 0.15);
    let correction = 0;                                                                 // batentes: só corrigem penetração dos pneus
    if (tireK >= 1) for (const w of p.wheels) { const q = point(c, w), g = sample(q.x, q.z); correction = Math.max(correction, g.height + w.r - k.travel - q.y); }   // (tombado: o contato é da carroceria, com atrito)
    if (correction > 0) { p.y += correction; if (p.vy < 0) { p.impact = Math.max(p.impact, -p.vy); p.vy = 0; } }
    const held = correction > 0 || p.y <= groundCenter0 + 1e-9;                         // apoiado por pneu rígido (batente) ou pelo piso de segurança
    const floorY = groundCenter0;                                                       // livre: o chão é dado pelos contatos de carroceria
    if (p.y < floorY) { p.y = floorY; p.vy = Math.max(0, p.vy); }
    if (contacts && p.grounded === 0 && p.airTime > 0.1) p.impact = Math.max(p.impact, maxImpact);
    if (contacts) p.airTime = 0;
    p.grounded = contacts; p.slip = Math.max(slipMax, spinMax); p.totalLoad = totalLoad;
    if (rollOn) rolloverMonitor(c, p, free, bodyHit, contacts, held, dt);
    syncSpeed(c); c.y = p.y - k.cg;
    p.lastX = c.x; p.lastZ = c.z;
  }

  /* Monitor do capotamento (só observa, mais a trava de repouso): upDot = up do carro · up do mundo (+1 em pé, 0 de lado, -1 invertido);
     flags físicas independentes e o estado de apresentação derivado delas. Sai do regime livre só assentado sobre as rodas. */
  function rolloverMonitor(c, p, free, bodyHit, contacts, held, dt) {
    const k = p.cfg, n = p.wheels.length, upDot = Math.cos(p.pitch) * Math.cos(p.roll), spin = p.freeActive && p.W ? Math.hypot(p.W[0], p.W[1], p.W[2]) : Math.hypot(p.yawV, p.pitchV, p.rollV);
    p.upDot = upDot; p.bodyContact = bodyHit;
    const f = p.flags || (p.flags = {});
    f.airborne = contacts === 0 && !bodyHit && !held; f.wheelLift = contacts > 0 && contacts < n; f.bodyContact = bodyHit; f.rolling = (p.freeActive && p.W ? Math.hypot(p.W[0], p.W[2]) : Math.max(Math.abs(p.rollV), Math.abs(p.pitchV))) > 0.6; f.sliding = p.scrape > 0 || p.slip > 4;
    if (free) {
      const still = (bodyHit || contacts > 0 || held) && Math.hypot(p.vx, p.vy, p.vz) < ROLL.restSpeed && spin < ROLL.restSpin;
      p.flipT = still ? p.flipT + dt : 0;
      if (p.flipT >= ROLL.restTime && (upDot < -0.65 || Math.abs(upDot) < 0.65)) {
        p.flipRest = true; p.vx = p.vy = p.vz = p.yawV = p.pitchV = p.rollV = 0; p.W = [0, 0, 0]; p.hitActive = false; p.scrape = 0; syncSpeed(c);
        for (const w of p.wheels) { w.contact = false; w.load = 0; w.fLon = w.fLat = w.fBrake = 0; }
      }
      // volta ao regime normal só em pé, assentado sobre as rodas
      p.rolling = !(Math.abs(p.roll) < (k.rollFree || ROLL.free) * 0.6 && Math.abs(p.pitch) < (k.pitchFree || ROLL.pitchFree) * 0.6 && contacts >= Math.min(3, n) && Math.abs(p.rollV) < 1.5 && Math.abs(p.pitchV) < 1.5);
    } else p.rolling = Math.abs(p.roll) > (k.rollFree || ROLL.free) || Math.abs(p.pitch) > (k.pitchFree || ROLL.pitchFree);
    p.state = p.flipRest ? (upDot < -0.65 ? 'inverted' : 'side') : free && spin > 0.6 && (bodyHit || contacts === 0) ? 'tumbling' : f.airborne ? 'airborne' : bodyHit && upDot < 0.3 ? 'body' : 'grounded';
  }

  /* ---------- moto: bicicleta com inclinação, círculo de atrito, empinar/stoppie e queda ----------
     Em pé (bikeState 'riding') o modelo é o de sempre (lean por mola + contra-esterço transitório); em cima dele:
     • círculo de atrito: freio forte em curva (lowside) ou acelerar forte inclinado em marcha baixa (highside) acumulam p.slipR; passou do
       limite a moto cai. Antes disso o pneu já escorrega de lado (aviso: dá tempo de soltar o freio/acelerador);
     • transferência de carga: arrancada forte levanta a roda dianteira (empinar), freada forte levanta a traseira (stoppie);
       empinar demais por mais de 0,4 s derruba para trás;
     • bikeFall(): ponto único de queda. Muda o estado para 'slide' (tombada, escorregando) e depois 'down' (parada, deitada), e deixa o
       evento em p.fallEv (causa, velocidade de ejeção do piloto, energia, dano) para a camada do jogo (bike-crash.js) tirar o piloto. */
  const BIKE_FALL = {
    fallDv: 5, ejectDv: 8, ejectSpeed: 14,           // batida: acima de fallDv (m/s) a moto cai; acima de ejectDv (ou a mais de ejectSpeed) o piloto é ejetado a sério
    slideMu: 0.55, lyingRoll: 1.45, lyingLift: 0.28, // moto deitada: atrito de deslizamento, ângulo de rolagem e quanto sobe para o lado não afundar no chão
    slipLimit: 0.35, highK: 1.6, fallRoll: 1.0,      // derrapagem acumulada que derruba (highside precisa de highK x) e rolagem que tomba
    csT: 0.2, csGain: 1.5,                           // contra-esterço: duração (s) e quanto o alvo do lean afunda para fora no pico (x lean, x fator de velocidade)
    wheelieMax: 1.25, wheelieFall: 1.05, stoppieMax: 0.3,   // empinar/stoppie: arfagem máxima e a que derruba (rad)
    cooldown: 3, raiseTime: 1.2                      // antispam entre quedas e tempo para levantar a moto
  };
  const BIKE_FALL_SCOOTER = Object.assign({}, BIKE_FALL, { fallDv: 4, ejectDv: 6 });
  const bikeLimits = k => k.category === 'scooter' ? BIKE_FALL_SCOOTER : BIKE_FALL;
  /* dano do piloto pela energia relativa da queda (dv em m/s): até 6 m/s nada; ~10 m/s ≈ 13 pontos; ~17 m/s ≈ 100 */
  const bikeInjury = dv => clamp(Math.pow(Math.max(0, dv - 6), 1.7) * 1.2, 0, 100);
  const sgn = v => v < 0 ? -1 : 1;

  function stepBike(c, input, dt, sample) {
    const p = c.physics, k = p.cfg, m = k.mass, L = p.wheelbase;
    if (p.bikeState && p.bikeState !== 'riding') return stepBikeDown(c, dt, sample);
    const K = bikeLimits(k), sk = input.slipScale === undefined ? 1 : input.slipScale;
    const sh = Math.sin(c.h), ch = Math.cos(c.h);
    let forward = p.vx * sh + p.vz * ch, lat = p.vx * ch - p.vz * sh; const v = Math.abs(forward);
    const fW = p.wheels.find(w => w.front) || p.wheels[0], rW = p.wheels.find(w => !w.front) || p.wheels[1];
    const gF = sample(c.x + sh * (fW.z - p.centerZ), c.z + ch * (fW.z - p.centerZ)), gR = sample(c.x + sh * (rW.z - p.centerZ), c.z + ch * (rW.z - p.centerZ)), gC = sample(c.x, c.z, Math.abs(c.speed));
    const mu = k.grip * (gC.grip === undefined ? 1 : k.offroad ? 1 - (1 - gC.grip) * 0.4 : gC.grip), contact = p.y - k.cg <= gC.height + 0.12;
    const delta = (input.steer || 0) * k.steer0 / (1 + Math.pow(v / k.steerV, 1.5));
    const leanMax = Math.min(k.lean, Math.atan(mu * 1.1));
    let leanTarget = -clamp(input.steer || 0, -1, 1) * leanMax * smooth(1.0, 5.5, v) / (1 + Math.pow(v / 60, 2));
    // contra-esterço: para entrar na curva a moto primeiro "afunda" para o lado oposto (só transitório, acima de 8 m/s)
    const stIn = clamp(input.steer || 0, -1, 1), dSt = stIn - p.stPrev; p.stPrev = stIn;
    if (Math.abs(dSt) > 0.3 && v > 8 && !(p.csT > 0)) { p.csT = K.csT; p.csDir = Math.sign(dSt); }
    if (p.csT > 0) { p.csT -= dt; leanTarget *= 1 - K.csGain * smooth(8, 25, v) * Math.sin(Math.PI * clamp(1 - p.csT / K.csT, 0, 1)); }   // alvo atrasa e afunda para fora no começo (a ~25 m/s passa de zero: dip visível)
    p.rollV += ((leanTarget - p.roll) * k.leanK - p.rollV * k.leanD) * dt; p.roll += p.rollV * dt;
    c.steer = delta;
    const b = smooth(2, 5.5, v), yawLean = clamp(1.55 * G * Math.tan(-p.roll), -1.5 * G * Math.min(mu, 1.3), 1.5 * G * Math.min(mu, 1.3)) / Math.max(v, 2) * Math.sign(forward || 1), yawKin = forward * Math.tan(delta) / L;
    const yawTarget = b * yawLean + (1 - b) * yawKin;
    p.yawV += (yawTarget - p.yawV) * (1 - Math.exp(-dt * 16));
    const Fdrive = drivetrain(p, k, input, forward, dt, rW.r);
    const brakeIn = clamp(input.brake || 0, 0, 1);
    const Nrear = Math.max(m * G * 0.25, m * G * (1 - k.fb) + m * Math.max(0, p.accel) * k.cg / L), limitDrive = Nrear * mu;
    let F = clamp(Fdrive, -limitDrive, limitDrive);
    const rearLock = !!input.handbrake;
    let brakeF = brakeIn * k.brake * m * G * 0.95 + (rearLock ? 0.35 * m * G : 0) + (input.park ? 12 * m : 0);
    brakeF = Math.min(brakeF, mu * m * G * 1.05);
    F -= Math.tanh(forward * 4) * Math.min(brakeF, Math.abs(forward) * m / dt);
    F -= Math.tanh(forward * 4) * (k.crr + (gC.rolling || 0) * 0.04) * m * G;
    F -= 0.6 * k.cdA * v * forward;
    F -= m * G * ((gC.gx || 0) * sh + (gC.gz || 0) * ch) / (1 + (gC.gx || 0) ** 2 + (gC.gz || 0) ** 2);
    const a = F / m; p.accel = a; forward += a * dt;
    if (Math.abs(input.throttle || 0) < 0.01 && brakeIn < 0.01 && !input.park && Math.abs(forward) < 0.15 && contact) forward = 0;
    // círculo de atrito: a aderência do pneu é uma só para curva e freio/aceleração. Freio forte inclinado => lowside; acelerar forte inclinado
    // (a traseira já carrega metade da curva) => highside. Antes de cair o pneu escorrega (p.slipR sobe) e a moto abre a trajetória.
    const rollA = Math.abs(p.roll), aLat = G * Math.tan(Math.min(rollA, 1.2)), wl = smooth(0.12, 0.35, rollA);
    const use = Math.hypot(aLat, (a < 0 ? -a * (1 + 0.3 * wl) : 0) + (rearLock ? wl * 0.35 * G : 0)) / (mu * G * 1.12);   // só o freio entra aqui: a aceleração carrega a traseira (useR)
    const dR = (input.throttle || 0) > 0.6 && Fdrive > 0 ? Math.min(Fdrive / (mu * Nrear), 1.8) : 0, useR = Math.hypot(0.6 * aLat / (mu * G), dR);   // a traseira tem folga lateral (carrega metade da curva)
    p.use = use; p.useR = useR;                                              // telemetria: uso do atrito (dianteira/freio e traseira)
    const rateF = (use - 1) * 2.2, rateR = rollA > 0.35 && useR > 1.3 ? useR - 1.3 : 0, rate = Math.max(rateF, rateR) * sk;
    if (rate > 0) { p.slipR += rate * dt; p.slipHigh = rateR > rateF; } else { p.slipR *= Math.exp(-4 * dt); if (p.slipR < 0.002) p.slipR = 0; }
    const slipK = p.slipR > 0 ? 1 - 0.75 * clamp(p.slipR / K.slipLimit, 0, 1) : 1;
    lat *= Math.exp(-dt * (rearLock ? 2.2 : 11) * clamp(mu, 0.3, 1.2) * slipK);
    p.vx = sh * forward + ch * lat; p.vz = ch * forward - sh * lat;
    c.h += p.yawV * dt; c.x += p.vx * dt; c.z += p.vz * dt;
    const target = (gF.height + gR.height) / 2 + k.cg, pitchGround = -Math.atan2(gF.height - gR.height, L);
    if (p.y > target + 0.03 || !contact && p.vy > 0.5) {
      p.vy -= G * dt; p.y += p.vy * dt; p.airTime += dt;
      if (p.y <= target) { p.impact = Math.max(p.impact, -p.vy); if (p.airTime > 0.6 && (Math.abs(p.roll) > 0.5 || Math.abs(p.pw) > 0.6 || -p.vy > 14)) p.landFall = true; p.y = target; p.vy = 0; }
    }
    else { const ny = p.y + (target - p.y) * (1 - Math.exp(-dt * 30)); p.vy = clamp((ny - p.y) / dt, -3, 12); p.y = ny; p.airTime = 0; }
    p.grounded = p.y - k.cg <= gC.height + 0.2 ? 2 : 0;
    // transferência de carga: arrancada forte descarrega a dianteira (empina), freada forte descarrega a traseira (stoppie). Só no jogador/testes (trânsito não empina)
    const aW = G * k.fb * L / k.cg, aS = G * (1 - k.fb) * L / k.cg, thrIn = input.throttle || 0;
    let pwT = 0;
    if (sk >= 1 && contact) {
      if (thrIn > 0.9 && p.gear >= 1 && p.gear <= 2 && p.accel > 0) pwT = -clamp(2.2 * (p.accel / aW - 0.9), 0, K.wheelieMax);
      else if (brakeIn > 0.9 && v > 10 && p.accel < 0) pwT = clamp(-p.accel / aS - 0.92, 0, K.stoppieMax);
    }
    p.pwV += ((pwT - p.pw) * 40 - p.pwV * 9) * dt; p.pw += p.pwV * dt;
    p.wheelieT = p.pw < -K.wheelieFall ? p.wheelieT + dt : Math.max(0, p.wheelieT - dt * 2);
    p.lift = Math.max(0, rW.z * Math.sin(p.pw), fW.z * Math.sin(p.pw));       // o eixo que fica no chão não afunda
    const squat = clamp(p.accel * 0.012, -0.12, 0.1);
    p.pitchV = (pitchGround + squat + p.pw - p.pitch) * 12; p.pitch += p.pitchV * dt;
    p.slip = Math.abs(lat); p.surface = gC.name || 'terra'; p.totalLoad = m * G;
    for (const w of p.wheels) { w.contact = true; w.offset = 0; w.compression = 0.5; w.spin += (forward / w.r) * dt; }
    if (p.pw < -0.15) for (const w of p.wheels) if (w.front) { w.contact = false; w.offset = -k.sag; }
    if (p.pw > 0.15) for (const w of p.wheels) if (!w.front) { w.contact = false; w.offset = -k.sag; }
    if (p.grounded === 0) p.wheels.forEach(w => { w.contact = false; w.offset = -k.sag; });
    syncSpeed(c); c.y = p.y - k.cg; p.lastX = c.x; p.lastZ = c.z;
    p.vPx = p.vx; p.vPz = p.vz;                                               // velocidade logo antes de colisões (o piloto é ejetado com ela)
    if (p.fallCd > 0) p.fallCd -= dt;
    // gatilhos de queda (um evento só: bikeFall ignora o resto)
    p.backT = forward < -2.5 ? p.backT + dt : 0;
    if (p.slipR > (p.slipHigh ? K.slipLimit * K.highK : K.slipLimit)) bikeFall(c, p.slipHigh ? 'high' : 'low', { side: p.slipHigh ? -sgn(p.roll) : sgn(p.roll) });
    else if (p.wheelieT > 0.4) bikeFall(c, 'wheelie', { side: sgn(p.roll) });
    else if (p.landFall) { p.landFall = false; bikeFall(c, 'land', { dv: Math.max(5, -p.impact) }); }
    else if (p.backT > 0.5) bikeFall(c, 'back', { side: sgn(p.roll) });
    else if (rollA > K.fallRoll || (v < 2 && rollA > 0.9)) bikeFall(c, 'tip', { side: sgn(p.roll), dv: 3 });
  }
  /* moto caída: escorrega deitada até parar (atrito de deslizamento), fica no chão; pode ser levantada (bikeRaise) */
  function stepBikeDown(c, dt, sample) {
    const p = c.physics, k = p.cfg, L = p.wheelbase, K = bikeLimits(k), sh = Math.sin(c.h), ch = Math.cos(c.h);
    const fW = p.wheels.find(w => w.front) || p.wheels[0], rW = p.wheels.find(w => !w.front) || p.wheels[1];
    const gF = sample(c.x + sh * (fW.z - p.centerZ), c.z + ch * (fW.z - p.centerZ)), gR = sample(c.x + sh * (rW.z - p.centerZ), c.z + ch * (rW.z - p.centerZ)), gC = sample(c.x, c.z, Math.abs(c.speed));
    p.fallT += dt; if (p.fallCd > 0) p.fallCd -= dt;
    let sp = Math.hypot(p.vx, p.vz);
    if (p.raiseT > 0) {                                                       // sendo levantada: roll volta a 0 suavemente
      p.raiseT -= dt; p.vx = p.vz = 0; sp = 0; p.yawV = 0; p.rollV = 0;
      const u = clamp(1 - p.raiseT / K.raiseTime, 0, 1);
      p.roll = p.raise0 * (1 - u * u * (3 - 2 * u));
      if (p.raiseT <= 0) { p.raiseT = 0; p.bikeState = 'riding'; p.roll = 0; p.slipR = 0; p.pw = p.pwV = 0; p.wheelieT = 0; p.csT = 0; p.raised = true; }
    } else {
      if (sp > 0) { const s2 = Math.max(0, sp - K.slideMu * (gC.grip === undefined ? 1 : gC.grip) * G * dt), f = s2 / sp; p.vx *= f; p.vz *= f; sp = s2; }
      p.yawV *= Math.exp(-dt * 1.5);
      const rt = p.fallSide * K.lyingRoll;
      p.rollV += ((rt - p.roll) * 60 - p.rollV * 11) * dt; p.roll += p.rollV * dt;
      if (sp < 0.12) { p.vx = p.vz = 0; sp = 0; if (p.bikeState === 'slide') p.bikeState = 'down'; }
      else if (p.bikeState === 'down' && sp > 0.5) p.bikeState = 'slide';
    }
    c.h += p.yawV * dt; c.x += p.vx * dt; c.z += p.vz * dt;
    const target = (gF.height + gR.height) / 2 + k.cg, pitchGround = -Math.atan2(gF.height - gR.height, L);
    if (p.y > target + 0.03) { p.vy -= G * dt; p.y += p.vy * dt; p.airTime += dt; if (p.y <= target) { p.y = target; p.vy = 0; } }
    else { const ny = p.y + (target - p.y) * (1 - Math.exp(-dt * 30)); p.vy = clamp((ny - p.y) / dt, -3, 12); p.y = ny; p.airTime = 0; }
    p.grounded = 2; p.pw *= Math.exp(-dt * 6); p.pwV = 0;
    p.pitchV = (pitchGround - p.pitch) * 12; p.pitch += p.pitchV * dt;
    p.lift = K.lyingLift * smooth(0.9, 1.4, Math.abs(p.roll));
    p.accel = 0; p.throttle = 0; p.slip = sp; p.surface = gC.name || 'terra'; p.totalLoad = k.mass * G;
    for (const w of p.wheels) { w.contact = true; w.offset = 0; w.compression = 0.5; w.spin += (sp / w.r) * dt * 0.4; }
    syncSpeed(c); c.y = p.y - k.cg; p.lastX = c.x; p.lastZ = c.z; p.vPx = p.vx; p.vPz = p.vz;
  }
  /* ponto único de queda: estado, lado em que deita e o evento (p.fallEv) com a velocidade de ejeção e a energia do piloto.
     cause: 'wall' | 'car' (batidas, com dv) | 'low' | 'high' | 'wheelie' | 'back' | 'land' | 'tip'. o: { dv, side, other }. Devolve o evento (ou null: já caída / antispam). */
  function bikeFall(c, cause, o) {
    const p = c.physics; if (!p || !p.bike || (p.bikeState && p.bikeState !== 'riding') || p.fallCd > 0) return null;
    o = o || {};
    const K = bikeLimits(p.cfg), vx = p.vPx === undefined ? p.vx : p.vPx, vz = p.vPz === undefined ? p.vz : p.vPz, speed = Math.hypot(vx, vz);
    const sh = Math.sin(c.h), ch = Math.cos(c.h), side = o.side || (p.roll >= 0 ? 1 : -1);
    const dv = o.dv !== undefined ? o.dv : cause === 'low' ? speed * 0.55 : cause === 'high' ? speed * 0.8 : cause === 'wheelie' ? 4 + speed * 0.2 : speed * 0.5;
    const crash = cause === 'wall' || cause === 'car' || cause === 'land' || cause === 'tip', soft = crash && dv < K.ejectDv && speed <= K.ejectSpeed;
    let ex, ez, ey;
    if (cause === 'low') { ex = vx * 0.5; ez = vz * 0.5; ey = 0.3; }
    else if (cause === 'high') { const out = sgn(p.roll) * 2; ex = vx + ch * out; ez = vz - sh * out; ey = 3.5 + 0.2 * speed; }
    else if (cause === 'wheelie' || cause === 'back') { ex = vx * 0.2 - sh * 2.5; ez = vz * 0.2 - ch * 2.5; ey = 1.5; }
    else if (soft) { ex = vx * 0.5; ez = vz * 0.5; ey = 0.8; }
    else {
      const ov = o.other && o.other.physics ? o.other.physics : null;
      ex = cause === 'car' && ov ? vx * 0.5 + ov.vx * 0.7 : vx * 0.95; ez = cause === 'car' && ov ? vz * 0.5 + ov.vz * 0.7 : vz * 0.95; ey = 1.5 + 0.12 * speed;
    }
    const es = Math.hypot(ex, ez); if (es > 26) { ex *= 26 / es; ez *= 26 / es; }
    const ev = { cause, vx: ex, vz: ez, vy: ey, speed, dv, soft, side, hp: bikeInjury(dv), rider: !p.riderOff, other: o.other || null, x: c.x, z: c.z };
    p.bikeState = 'slide'; p.fallT = 0; p.fallSide = side; p.fallCd = K.cooldown; p.slipR = 0; p.pw = p.pwV = 0; p.wheelieT = 0; p.csT = 0; p.raiseT = 0;
    if (cause === 'high') p.yawV += side * 1.2;
    p.riderOff = true; p.fallEv = ev;
    return ev;
  }
  /* batida da moto (parede ou outro veículo): impact = velocidade relativa na normal (m/s); nx,nz = normal apontando PARA a moto.
     Devolve o evento de queda se passou do limite da moto. */
  function bikeHit(c, impact, other, nx, nz) {
    const p = c.physics; if (!p || !p.bike || (p.bikeState && p.bikeState !== 'riding') || p.fallCd > 0) return null;
    if (impact < bikeLimits(p.cfg).fallDv) return null;
    const lat = nx * Math.cos(c.h) - nz * Math.sin(c.h);              // componente da normal para a esquerda da moto
    return bikeFall(c, other ? 'car' : 'wall', { dv: impact, other, side: Math.abs(lat) > 0.15 ? (lat > 0 ? 1 : -1) : (p.roll >= 0 ? 1 : -1) });   // cai para o lado de onde veio a pancada
  }
  /* levanta a moto caída (parada): ao fim ela volta ao estado 'riding' (vazia). true se começou. */
  function bikeRaise(c) {
    const p = c.physics; if (!p || !p.bike || !p.bikeState || p.bikeState === 'riding') return false;
    if (p.raiseT > 0) return true;
    if (Math.hypot(p.vx, p.vz) > 0.6) return false;
    p.raiseT = bikeLimits(p.cfg).raiseTime; p.raise0 = p.roll; p.rest = null; return true;
  }

  function step(c, input, dt, sample) { return c.physics.bike ? stepBike(c, input, dt, sample) : stepCar(c, input, dt, sample); }

  /* batida lateral que pode capotar: depois de collide(), os pneus seguram a base enquanto a carroceria é empurrada, então o impulso lateral
     (só a parte do impacto na direção lateral do carro; dv em m/s já ponderado pela massa do outro) gira em torno do cg com braço = cg - altura de contato (hc, padrão 0 = pneus).
     Cg baixo (braço ~0) e batida leve (<3 m/s) não capotam. O impulso ao nível dos pneus também freia o corpo (como o tropeço no meio-fio), somado ao de collide(). */
  function crashKick(c, nx, nz, dv, hc) {
    const p = c.physics; if (!p || p.bike || !p.body || p.cfg.rollover === false) return false;
    const sh = Math.sin(c.h), ch = Math.cos(c.h), lat = nx * ch - nz * sh, dvl = dv * Math.abs(lat), cg = p.cfg.cg, ry = Math.min(0, (hc === undefined ? 0 : hc) - cg);
    if (dvl < 3 || ry > -0.05) return false;
    const m = p.cfg.mass, J = m * (dvl - 1) * ROLL.crashK / (1 + m * ry * ry / (p.I ? p.I[2] : p.iz)) * Math.sign(lat);   // 1 m/s de folga: absorvido pela suspensão
    kick(c, ch * J, 0, -sh * J, 0, ry, 0);
    return true;
  }
  function impulse(c, ix, iz, rx, rz) { const p = c.physics; p.vx += ix / p.cfg.mass; p.vz += iz / p.cfg.mass; p.yawV += (rz * ix - rx * iz) / p.iy; syncSpeed(c); }
  function collide(a, b, nx, nz, penetration, px, pz) {
    const pa = a.physics, pb = b && b.physics, ma = pa.cfg.mass, mb = pb ? pb.cfg.mass : Infinity;
    const ax = px - a.x, az = pz - a.z, bx = b ? px - b.x : 0, bz = b ? pz - b.z : 0;
    const va = { x: pa.vx + pa.yawV * az, z: pa.vz - pa.yawV * ax }, vb = pb ? { x: pb.vx + pb.yawV * bz, z: pb.vz - pb.yawV * bx } : { x: 0, z: 0 };
    const approach = (va.x - vb.x) * nx + (va.z - vb.z) * nz;
    const inv = 1 / ma + 1 / mb, move = Math.max(0, penetration - 0.002) * 0.85 / inv;
    a.x += nx * move / ma; a.z += nz * move / ma; if (pb) { b.x -= nx * move / mb; b.z -= nz * move / mb; }
    if (approach >= 0) return 0;
    const ca = az * nx - ax * nz, cb = bz * nx - bx * nz;
    const j = -(1.08) * approach / (inv + ca * ca / pa.iy + (pb ? cb * cb / pb.iy : 0));
    impulse(a, nx * j, nz * j, ax, az); if (pb) impulse(b, -nx * j, -nz * j, bx, bz);
    const tx = -nz, tz = nx, slide = (va.x - vb.x) * tx + (va.z - vb.z) * tz;
    const jt = clamp(-slide / (inv + (az * tx - ax * tz) ** 2 / pa.iy + (pb ? (bz * tx - bx * tz) ** 2 / pb.iy : 0)), -j * 0.45, j * 0.45);
    impulse(a, tx * jt, tz * jt, ax, az); if (pb) impulse(b, -tx * jt, -tz * jt, bx, bz);
    return -approach;
  }
  /* ASFALTO MOLHADO (item 12 do G4): estado local do chão sob a roda -> fatores do adaptador de chão (sampleCarGround). Só devolve um multiplicador de aderência e um
     acréscimo de rolamento; o solver de pneus continua o mesmo (nenhuma força nova). Seco (wet01 < 0,15 e sem lâmina): grip 1 e rolling 0, idêntico a antes.
       película: smooth(0,15..0,85) de wet01 -> mu 1,0 -> 0,74 (asfalto molhado de verdade); lâmina parada (>0,8 mm acima da película) tira até 20% a mais;
       aquaplanagem: a lâmina d (mm) dá gravidade sev = smooth(1,5..7) e uma velocidade de início v0 = 95 -> 65 km/h (lâmina funda começa antes); acima de v0 o grip cai de
       forma gradual até 1 - 0,85*sev em v0 + 45 km/h e volta sozinho ao sair da poça. Resistência de rolamento: película 0,06 + lâmina 0,12/mm (máx 1,2) com a velocidade
       (o solver usa rolling*0,04*carga). depthMm = lâmina acima da película (Rain.wetStateAt().puddleMm). */
  const WET_ASPHALT = { filmMu: 0.43, standing: 0.20, sev0: 1.5, sev1: 7, v0Dry: 95 / 3.6, v0Deep: 65 / 3.6, ramp: 45 / 3.6, loss: 0.85, rollFilm: 0.06, rollMm: 0.12, rollMax: 1.2 };
  function wetAsphalt(wet01, depthMm, speedMps, out) {
    const W = WET_ASPHALT, o = out || {}, wet = Number.isFinite(wet01) ? clamp(wet01, 0, 1) : 0, d = Number.isFinite(depthMm) ? Math.max(0, depthMm) : 0, v = Number.isFinite(speedMps) ? Math.abs(speedMps) : 0;
    const film = smooth(0.15, 0.85, wet), sev = smooth(W.sev0, W.sev1, d), v0 = lerp(W.v0Dry, W.v0Deep, smooth(W.sev0, 8, d));
    const aqua = sev * smooth(v0, v0 + W.ramp, v);
    o.film = film; o.aquaplane = aqua;
    o.grip = (1 - W.filmMu * film) * (1 - W.standing * smooth(0.8, 5, d)) * (1 - W.loss * aqua);
    o.rolling = W.rollFilm * film + Math.min(W.rollMax, W.rollMm * d) * (0.5 + 0.5 * smooth(5, 25, v));
    return o;
  }
  const api = { create, step, TRIP, rotMat, eulerOf, point, rotate, collide, impulse, kick, crashKick, bikeFall, bikeHit, bikeRaise, bikeInjury, BIKE_FALL, ROLLOVER: ROLL, syncSpeed, PRESETS, CATEGORY, TYPES, MODEL, wetAsphalt, WET_ASPHALT, configFor, factorySpec, deriveCar, PARAMS, describe, wheelSteer, drivenWheel, setGTA4, setMode, reconfig, retune, ivClass, get mode() { return MODE; }, get gta4() { return IV; }, STEP: 1 / 120 };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.CarPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
