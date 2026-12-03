/* NEON COAST — Modelo de dano por zonas dos veículos (lógica PURA: sem Three.js, sem DOM; roda no Node para os testes).
   O visual (amassado por vértice, peças soltas, fumaça, fogo, explosão) fica em damage.js; aqui só ficam as contas:

   • energia da batida: massa dos dois lados + velocidade relativa -> severidade (energia específica de ESTE veículo, ou seja,
     batida contra parede pesa como a velocidade ao quadrado; caminhão batendo em carro quase não sente; carro em caminhão sente tudo);
   • zonas com acúmulo (0..1.2): para-choque F/T, capô, porta-malas, porta do motorista, teto, laterais, vidros (frente/trás/lados),
     faróis e lanternas (4 cantos). Cada zona tem estágios: 0 íntegra, 1 amassado leve, 2 solta/aberta, 3 desprendida;
   • motor: HP derivado das batidas frontais fortes. < 50% fumaça e perda de potência; < 25% falha, morre e pode pegar fogo;
     o fogo consome o tanque e, passados alguns segundos, o carro explode (vira carcaça queimada);
   • limite de peças soltas simultâneas (lista com despejo da mais antiga).
   Nada aqui muda o regime normal da física: sem dano, enginePower() = 1 e o veículo anda exatamente como antes. */
'use strict';
(function (scope) {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  const ZONES = ['bumperF', 'bumperR', 'hood', 'trunk', 'door', 'roof', 'sideL', 'sideR', 'glassF', 'glassR', 'glassS', 'lampFL', 'lampFR', 'lampRL', 'lampRR'];
  /* limiares de estágio [amassado, solta/aberta, desprendida] por zona (acúmulo da zona) */
  const STAGE_AT = {
    bumperF: [0.08, 0.34, 0.72], bumperR: [0.08, 0.34, 0.72],
    hood: [0.15, 0.46, 0.92], trunk: [0.15, 0.46, 0.92],
    door: [0.2, 0.6, 0.98],
    roof: [0.2, 0.6, 9], sideL: [0.2, 0.6, 9], sideR: [0.2, 0.6, 9],                     // lataria: só amassa (sem estágio de peça)
    glassF: [0.12, 0.5, 9], glassR: [0.12, 0.5, 9], glassS: [0.12, 0.5, 9],               // 1 trincado, 2 estourado
    lampFL: [0.2, 0.35, 9], lampFR: [0.2, 0.35, 9], lampRL: [0.2, 0.35, 9], lampRR: [0.2, 0.35, 9]    // 2 = quebrado (apagado)
  };
  const ZONE_MAX = 1.2;
  const REF_SPEED = 18;                         // m/s: 65 km/h contra parede = severidade 1 (para-choque some, capô abre, motor morre)
  const REF_SPEC = 0.5 * REF_SPEED * REF_SPEED; // energia específica (J/kg) de referência
  const ENGINE_SMOKE = 0.5, ENGINE_DEAD = 0.25; // fração de HP
  const FIRE_RAMP = 6;                          // s para o fogo chegar ao máximo
  const MAX_FLYING_PARTS = 24;

  /* ---------- energia e severidade ---------- */
  /* massa reduzida (kg) e energia dissipada na batida (J); om = massa do outro lado (Infinity/undefined = parede) */
  function reducedMass(mass, om) { const o = om > 0 && om < 1e8 ? om : 1e9; return mass * o / (mass + o); }
  function energy(mass, om, speed) { return 0.5 * reducedMass(mass, om) * speed * speed; }
  /* severidade normalizada: energia que ESTE veículo absorve por kg, relativa à de uma batida a 65 km/h contra parede.
     tough = robustez do modelo (1 padrão; caminhão/ônibus > 1) */
  function severity(mass, om, speed, tough) {
    if (!(speed > 0) || !(mass > 0)) return 0;
    const o = om > 0 && om < 1e8 ? om : 1e9;
    return 0.5 * speed * speed * (o / (mass + o)) / REF_SPEC / (tough > 0 ? tough : 1);
  }

  /* ---------- estado ---------- */
  function createState() {
    const z = {}; for (const k of ZONES) z[k] = 0;
    return { z, eng: 1, tank: 1, fire: 0, burning: false, fireT: 0, igniteIn: -1, boomAt: 0.3, stall: 0, stallNext: 3, dead: false, exploded: false, smolder: 0, burnt: 0, wet: false, smoking: false };
  }
  function stageOf(zone, v) {
    const t = STAGE_AT[zone]; if (!t) return 0;
    return v >= t[2] ? 3 : v >= t[1] ? 2 : v >= t[0] ? 1 : 0;
  }

  /* ---------- distribuição da batida pelas zonas ----------
     hit = { side: 'front'|'rear'|'left'|'right'|'roof'|'under', s (severidade), lat (-1..1, + = esquerda), along (-1..1, + = frente),
             high (0..1 altura do ponto de contato), scrape (raspão), doorSide ('left'|'right'|null) }
     Devolve { events: [{ zone, from, to }], eng (HP de motor perdido) }; os eventos são só as zonas que mudaram de estágio. */
  function applyHit(st, hit, rand) {
    const R = rand || Math.random, s = Math.max(0, hit.s || 0), out = { events: [], eng: 0 };
    if (s <= 0 || st.exploded) return out;
    const lat = clamp(hit.lat || 0, -1, 1), along = clamp(hit.along || 0, -1, 1), high = clamp(hit.high === undefined ? 0.4 : hit.high, 0, 1);
    const ctr = 1 - 0.35 * Math.abs(lat);                                    // batida no meio pesa mais no para-choque que na quina
    const w = {};                                                            // zona -> peso
    const add = (zone, weight) => { if (weight > 0) w[zone] = (w[zone] || 0) + weight; };
    const side = hit.side;
    if (hit.scrape) { add(lat >= 0 || side === 'left' ? 'sideL' : 'sideR', 0.35); if (side === 'right') add('sideR', 0.35); }
    else if (side === 'front') {
      add('bumperF', 1.0 * ctr * (high < 0.65 ? 1 : 0.7)); add('hood', 0.7 * (0.45 + 0.55 * high) * ctr); add('glassF', s > 0.3 ? 0.5 * (0.3 + 0.7 * high) : 0);
      add(lat >= 0 ? 'lampFL' : 'lampFR', 0.95); add(lat >= 0 ? 'lampFR' : 'lampFL', 0.45 * (1 - Math.abs(lat)));
      add(lat >= 0 ? 'sideL' : 'sideR', 0.25);
    } else if (side === 'rear') {
      add('bumperR', 1.0 * ctr * (high < 0.65 ? 1 : 0.7)); add('trunk', 0.7 * (0.45 + 0.55 * high) * ctr); add('glassR', s > 0.3 ? 0.5 * (0.3 + 0.7 * high) : 0);
      add(lat >= 0 ? 'lampRL' : 'lampRR', 0.95); add(lat >= 0 ? 'lampRR' : 'lampRL', 0.45 * (1 - Math.abs(lat)));
      add(lat >= 0 ? 'sideL' : 'sideR', 0.25);
    } else if (side === 'left' || side === 'right') {
      const sd = side === 'left' ? 'sideL' : 'sideR';
      add(sd, 1.0); add('roof', 0.2); add('glassS', 0.5 * (0.4 + 0.6 * high));
      if (hit.doorSide === side) add('door', 0.9 * clamp(1 - Math.abs(along - 0.1), 0.2, 1));
      if (along > 0.55) { add('bumperF', 0.45 * (along - 0.4)); add(side === 'left' ? 'lampFL' : 'lampFR', 0.5 * along); add('hood', 0.15); }
      if (along < -0.55) { add('bumperR', 0.45 * (-along - 0.4)); add(side === 'left' ? 'lampRL' : 'lampRR', 0.5 * -along); add('trunk', 0.15); }
    } else if (side === 'roof') {
      add('roof', 1.0); add('glassF', 0.6); add('glassR', 0.6); add('glassS', 0.7); add('hood', 0.1); add('trunk', 0.1);
      add('sideL', 0.2); add('sideR', 0.2);
    } else if (side === 'under') {                                           // caiu de pé de altura
      add('bumperF', 0.25); add('bumperR', 0.25); add('sideL', 0.1); add('sideR', 0.1);
    }
    for (const k in w) {
      const before = stageOf(k, st.z[k]), r = 0.8 + 0.4 * R();
      st.z[k] = Math.min(ZONE_MAX, st.z[k] + s * w[k] * r);
      const after = stageOf(k, st.z[k]);
      if (after !== before) out.events.push({ zone: k, from: before, to: after });
    }
    // motor: só batida de frente (ou quina da frente) forte machuca; queda forte de pé também, pouco
    let ed = 0;
    if (!hit.scrape) {
      if (side === 'front') ed = 0.9 * Math.max(0, s * (0.55 + 0.45 * ctr) - 0.18) * (high < 0.3 ? 0.7 : 1);
      else if (side === 'left' || side === 'right') ed = along > 0.5 ? 0.35 * Math.max(0, s - 0.45) : 0;
      else if (side === 'under') ed = 0.3 * Math.max(0, s - 0.55);
      else if (side === 'roof') ed = 0.1 * Math.max(0, s - 0.4);
      ed *= 0.85 + 0.3 * R();
    }
    if (ed > 0) damageEngine(st, ed, R);
    out.eng = ed;
    return out;
  }
  /* tira HP do motor; se ele já está morto e ainda há o que pegar fogo, uma pancada nova pode acender */
  function damageEngine(st, amount, rand) {
    const R = rand || Math.random;
    if (st.exploded || !(amount > 0)) return;
    st.eng = clamp(st.eng - amount, 0, 1);
    if (st.dead && !st.burning && st.igniteIn < 0 && amount > 0.06 && R() < 0.5) st.igniteIn = lerp(1, 3, R());
  }

  /* ---------- motor, fogo, explosão (um passo; devolve a lista de eventos do quadro) ----------
     eventos: 'smoke' (começou a fumegar), 'stall' (engasgou), 'dead' (morreu), 'fire' (pegou fogo), 'out' (apagou), 'explode' */
  function stepEngine(st, dt, rand) {
    const R = rand || Math.random, ev = [];
    if (st.exploded) {                                                       // carcaça: brasa por um tempo
      st.smolder = Math.max(0, st.smolder - dt); st.fire = st.smolder > 0 ? Math.min(st.fire, 0.35 * Math.min(1, st.smolder / 6)) : 0;
      st.burnt = Math.min(1, st.burnt + dt * 0.5); st.burning = st.smolder > 0;
      return ev;
    }
    if (st.eng < ENGINE_SMOKE && !st.smoking) { st.smoking = true; ev.push('smoke'); }
    if (st.eng >= ENGINE_SMOKE && st.smoking && !st.burning) st.smoking = false;
    if (!st.dead && st.eng < ENGINE_DEAD) {                                  // morreu: não pega mais (só com conserto)
      st.dead = true; st.stall = 0; ev.push('dead');
      const p = 0.55 + 0.45 * clamp((ENGINE_DEAD - st.eng) / ENGINE_DEAD, 0, 1);
      if (!st.burning && st.igniteIn < 0 && R() < p) st.igniteIn = lerp(1.5, 5, R());
    } else if (!st.dead && st.eng < 0.45) {                                  // engasgando: falha em intervalos
      if (st.stall > 0) st.stall = Math.max(0, st.stall - dt);
      else { st.stallNext -= dt; if (st.stallNext <= 0) { st.stall = lerp(0.35, 1.2, R()); st.stallNext = lerp(2.5, 6, R()) * (0.5 + st.eng * 2); ev.push('stall'); } }
    } else st.stall = 0;
    if (st.igniteIn >= 0 && !st.burning) { st.igniteIn -= dt; if (st.igniteIn <= 0) { st.igniteIn = -1; st.burning = true; st.fire = 0.15; st.fireT = 0; st.boomAt = lerp(0.2, 0.4, R()); ev.push('fire'); } }
    if (st.burning) {
      if (st.wet) { st.burning = false; st.fire = 0; ev.push('out'); return ev; }
      st.fireT += dt; st.fire = Math.min(1, st.fire + dt / FIRE_RAMP);
      st.tank = Math.max(0, st.tank - dt * (0.035 + 0.06 * st.fire));
      st.burnt = Math.min(0.6, st.burnt + dt * 0.04);
      if (st.tank <= st.boomAt) explode(st, ev);
    }
    return ev;
  }
  function explode(st, ev) { st.exploded = true; st.dead = true; st.eng = 0; st.tank = 0; st.fire = 0.35; st.smolder = 28; st.burning = true; st.burnt = Math.max(st.burnt, 0.7); if (ev) ev.push('explode'); }
  function extinguish(st) { if (!st.burning || st.exploded) return false; st.burning = false; st.fire = 0; st.igniteIn = -1; return true; }
  /* explosão de outro carro / granada: acende ou piora este */
  function igniteFrom(st, amount, rand) {
    const R = rand || Math.random; if (st.exploded) return;
    damageEngine(st, amount, R);
    if (!st.burning && st.igniteIn < 0 && amount > 0.25 && R() < clamp(amount, 0, 0.9)) { st.dead = st.dead || st.eng < ENGINE_DEAD; st.igniteIn = lerp(0.8, 3, R()); }
  }

  /* potência que o motor entrega (1 = normal). Sem dano é exatamente 1. */
  function enginePower(st) {
    if (!st) return 1;
    if (st.exploded || st.dead || st.tank <= 0) return 0;
    if (st.stall > 0) return 0;
    if (st.eng >= ENGINE_SMOKE) return 1;
    return lerp(0.3, 1, clamp((st.eng - ENGINE_DEAD) / (ENGINE_SMOKE - ENGINE_DEAD), 0, 1));
  }
  /* intensidade da fumaça do motor: 0 sem fumaça .. 1 densa e escura */
  function smokeLevel(st) {
    if (!st) return 0;
    if (st.burning) return 1;
    return st.eng >= ENGINE_SMOKE ? 0 : clamp((ENGINE_SMOKE - st.eng) / ENGINE_SMOKE, 0.15, 1);
  }

  /* ---------- área da explosão ---------- */
  const BLAST_RADIUS = 11;
  function blastFalloff(d, radius) { const r = radius || BLAST_RADIUS; return d >= r ? 0 : Math.pow(1 - d / r, 1.3); }

  /* ---------- limite de peças soltas ao mesmo tempo (reaproveita a mais antiga) ---------- */
  function createPartLimit(max) {
    const list = [], cap = max || MAX_FLYING_PARTS;
    return {
      list, max: cap,
      add(item) { list.push(item); const evicted = []; while (list.length > cap) evicted.push(list.shift()); return evicted; },
      remove(item) { const i = list.indexOf(item); if (i >= 0) list.splice(i, 1); return i >= 0; },
      get size() { return list.length; }
    };
  }

  const api = { ZONES, STAGE_AT, ZONE_MAX, REF_SPEED, ENGINE_SMOKE, ENGINE_DEAD, MAX_FLYING_PARTS, BLAST_RADIUS,
    reducedMass, energy, severity, createState, stageOf, applyHit, damageEngine, stepEngine, explode, extinguish, igniteFrom, enginePower, smokeLevel, blastFalloff, createPartLimit };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.VehDamageModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
