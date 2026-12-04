// Character Dynamics V2, pacote P7: combate por contato (char-combat.js) — lógica pura, sem jogo e sem assets:
//   node tools/test-char-combat.js     (npm run test:char-combat)
// Critérios do HTML (seções 3, 10 e 13): golpe acerta só dentro da janela do clipe; erra se o alvo sai do caminho / está longe / a geometria bloqueia;
// sweep contínuo entre poses (não atravessa a 30 fps); sem dano nem impulso duplicado (attackId + entidade); guarda bloqueia; interrupção cancela;
// o atacante nunca é alvo; mesma decisão a 30/60/144 fps; evento com attackId, entidade, região, ponto, normal e intensidade.
'use strict';
const assert = require('assert');
const CombatLib = require('../js/gameplay/char-combat.js');
const ok = m => console.log('ok: ' + m);
const { regionOf, sweepSphereCyl, CFG } = CombatLib;
const mkWorld = boxes => ({ ground: () => 0, boxes: () => boxes || [] });

/* mão que estica de t=0.10 a 0.30 s (suave) até Emax na direção `dir` a partir da origem do ombro e volta até 0.55 s */
const smooth = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
const ext = (t, Emax) => t < 0.1 ? 0 : t < 0.3 ? Emax * smooth((t - 0.1) / 0.2) : t < 0.55 ? Emax * (1 - smooth((t - 0.3) / 0.25)) : 0;
const SH = [0, 1.35, 0];
const handAt = (t, Emax, dir) => { dir = dir || [1, 0]; const e = ext(t, Emax); return [SH[0] + dir[0] * e, SH[1], SH[2] + dir[1] * e]; };

/* roda um ataque a `fps` quadros/s; target(t) -> {x,y,z,...}; devolve { events, hits, misses, tHit } */
function run(fps, o) {
  const cm = CombatLib.create(), def = Object.assign({ name: 't', dur: 0.8, windows: [[0.2, 0.5]], dmg: 14, intensity: 0.5, reach: 2.2, radius: CFG.HAND_R, maxHits: 1 }, o.def || {});
  const at = cm.start(o.attacker || 'A', def, { origin: [0, 1.3, 0] }), dt = 1 / fps, n = Math.round(def.dur * fps) + 2, all = [];
  for (let f = 0; f <= n && at.state === 'active'; f++) {
    const t = f * dt, pts = [handAt(t, o.Emax, o.dir)], tg = (o.targets || []).map(x => typeof x === 'function' ? x(t) : x);
    if (f === 0) { at.prev = null; }
    const evs = cm.step(at, f === 0 ? 0 : dt, pts, tg, o.world || mkWorld(), { origin: [0, 1.3, 0] }); all.push(...evs);
  }
  const hits = all.filter(e => e.type === 'hit'), misses = all.filter(e => e.type === 'miss');
  return { cm, at, events: all, hits, misses, tHit: hits.length ? hits[0].t : null, blocks: all.filter(e => e.type === 'block'), geo: all.filter(e => e.type === 'blocked-geo') };
}
const tgt = (x, z, extra) => Object.assign({ id: 'T', x, y: 0, z: z || 0, r: 0.34, h: 1.78, yaw: Math.PI / 2 }, extra || {});   // alvo olhando para -x? (yaw PI/2 = +x) ver testes de guarda

/* ---------- 1) regiões ---------- */
{
  const r = [[1.7, 'head'], [1.55, 'head'], [1.3, 'chest'], [1.0, 'abdomen'], [0.7, 'pelvis'], [0.3, 'legs'], [0, 'legs']];
  for (const [y, name] of r) assert.strictEqual(regionOf(y), name, 'região em ' + y);
  ok('regiões: cabeça >= 1,55 m, peito >= 1,15, abdômen >= 0,85, pelve >= 0,6, pernas abaixo');
}

/* ---------- 2) sweep contínuo: a mão rápida atravessa o alvo entre duas poses ---------- */
{
  const T = [2, 0, 0], p0 = [1.0, 1.3, 0], p1 = [3.0, 1.3, 0];           // as DUAS poses estão fora do corpo (raio 0,34 + 0,11): amostrar pontos não acharia
  assert(!(Math.hypot(p0[0] - 2, 0) < 0.45) && !(Math.hypot(p1[0] - 2, 0) < 0.45), 'premissa: pontas fora do alvo');
  const s = sweepSphereCyl(p0, p1, T, T, 0.11, 0.34, 1.78);
  assert(s && Math.abs(s.point[0] - 1.55) < 1e-9 && s.t > 0.2 && s.t < 0.3, 'sweep achou o ponto de entrada em x = 1,55: ' + JSON.stringify(s));
  assert(!sweepSphereCyl([1, 1.3, 0.6], [3, 1.3, 0.6], T, T, 0.11, 0.34, 1.78), 'passa ao lado (z = 0,6 > 0,45): erro');
  assert(!sweepSphereCyl([1, 2.0, 0], [3, 2.0, 0], T, T, 0.11, 0.34, 1.78), 'passa acima da cabeça (y = 2,0 > 1,78 + 0,11): erro');
  assert(!sweepSphereCyl([1, -0.5, 0], [3, -0.5, 0], T, T, 0.11, 0.34, 1.78), 'passa abaixo dos pés: erro');
  assert(sweepSphereCyl([1, 1.3, 0], [1, 1.3, 0], [1.2, 0, 0], [1.2, 0, 0], 0.11, 0.34, 1.78), 'mão parada dentro do alvo (t = 0) acerta');
  /* alvo que se move ao encontro da mão: movimento relativo */
  const m = sweepSphereCyl([1, 1.3, 0], [1.4, 1.3, 0], [2.3, 0, 0], [1.6, 0, 0], 0.11, 0.34, 1.78);
  assert(m, 'alvo que anda de encontro à mão também é varrido (movimento relativo)');
  ok('sweep contínuo: acha a entrada entre poses fora do corpo (x = 1,55), erra ao lado/acima/abaixo, alvo móvel por movimento relativo');
}

/* ---------- 3) janela: só acerta com a mão cruzando o alvo DENTRO da janela [0,2 ; 0,5] s ---------- */
{
  // janela deslocada para depois do cruzamento e antes do cruzamento (mesma trajetória), em vários fps
  for (const fps of [30, 60, 144]) {
    const early = run(fps, { Emax: 1.5, targets: [tgt(1.7, 0)], def: { windows: [[0.0, 0.12]] } });     // a mão só cruza o alvo depois de ~0,24 s
    const late = run(fps, { Emax: 1.5, targets: [tgt(1.7, 0)], def: { windows: [[0.58, 0.78]] } });    // a mão já voltou
    const mid = run(fps, { Emax: 1.5, targets: [tgt(1.7, 0)], def: { windows: [[0.2, 0.5]] } });
    assert.strictEqual(early.hits.length, 0, 'janela antes do cruzamento não acerta (fps ' + fps + ')'); assert.strictEqual(early.misses.length, 1, 'e vira erro');
    assert.strictEqual(late.hits.length, 0, 'janela depois do cruzamento não acerta (fps ' + fps + ')'); assert.strictEqual(late.misses.length, 1);
    assert.strictEqual(mid.hits.length, 1, 'janela que cobre o cruzamento acerta (fps ' + fps + ')'); assert.strictEqual(mid.misses.length, 0);
  }
  // quadro que cruza o INÍCIO da janela: o trecho da trajetória antes da janela não pode contar (fatiamento por fração do quadro)
  for (const fps of [30, 60, 144]) {
    // a mão atravessa o alvo (x 1,65..2,55) até t≈0,28 num golpe rápido: a janela só começa em 0,29 -> nada (a 30 fps o quadro 0,267-0,3 cruza o alvo E o início da janela)
    const fast = (t) => { const x = Math.max(0, (t - 0.1)) * 14; return [Math.min(x, 3.2), 1.35, 0]; };
    const cm = CombatLib.create(), at = cm.start('A', { dur: 0.8, windows: [[0.29, 0.5]], dmg: 10, radius: 0.11 }, { origin: [0, 1.3, 0] }); let hits = 0;
    const dt = 1 / fps; let prev = null;
    for (let t = 0; t <= 0.8; t += dt) { const evs = cm.step(at, prev === null ? 0 : dt, [fast(t)], [tgt(2.1, 0)], mkWorld(), { origin: [0, 1.3, 0] }); prev = t; hits += evs.filter(e => e.type === 'hit').length; if (at.state !== 'active') break; }
    // a mão fica parada em x = 3,2 depois (fora do alvo): sem acerto
    assert.strictEqual(hits, 0, 'cruzamento antes da janela (a ' + fps + ' fps) não acerta');
  }
  ok('janela: acerta só se a mão cruza o alvo dentro de [0,2;0,5] s (janela antes/depois = erro), a 30/60/144 fps; trecho fora da janela no mesmo quadro não conta');
}

/* ---------- 4) o ataque pode errar ---------- */
{
  for (const fps of [30, 60, 144]) {
    const shortArm = run(fps, { Emax: 0.8, targets: [tgt(1.8, 0)] });                  // braço não chega (extensão 0,8 + raios < 1,8 - 0,45)
    assert.strictEqual(shortArm.hits.length, 0, 'braço curto: erra (fps ' + fps + ')'); assert.strictEqual(shortArm.misses.length, 1, 'um único evento de erro'); assert.strictEqual(shortArm.at.state, 'done');
    const side = run(fps, { Emax: 1.5, targets: [tgt(1.6, 0.9)] });                     // alvo ao lado do caminho da mão
    assert.strictEqual(side.hits.length, 0, 'alvo fora do caminho: erra'); assert.strictEqual(side.misses.length, 1);
    const far = run(fps, { Emax: 3.0, targets: [tgt(2.6, 0)], def: { reach: 1.7 } });  // a mão passa pelo alvo, mas ele está além do alcance do atacante
    assert.strictEqual(far.hits.length, 0, 'além do alcance do atacante: erra'); assert.strictEqual(far.misses.length, 1);
    // alvo que SAI do caminho: começa na mira e foge 4 m/s antes da mão chegar
    const dodge = run(fps, { Emax: 1.5, targets: [t => tgt(1.7 + Math.max(0, t - 0.05) * 4, 0)] });
    assert.strictEqual(dodge.hits.length, 0, 'alvo que sai do caminho: erra (fps ' + fps + ')'); assert.strictEqual(dodge.misses.length, 1);
    const stay = run(fps, { Emax: 1.5, targets: [tgt(1.7, 0)] });
    assert.strictEqual(stay.hits.length, 1, 'mesmo alvo parado: acerta (o erro vem da geometria, não de ajuste)');
  }
  ok('erra: braço curto, alvo ao lado, além do alcance, alvo que foge; o mesmo alvo parado acerta (nada de acerto garantido)');
}

/* ---------- 5) evento completo: attackId, entidade, região, ponto, normal e intensidade ---------- */
{
  const r = run(60, { Emax: 1.5, targets: [tgt(1.7, 0)], def: { intensity: 0.7 } }), e = r.hits[0];
  for (const k of ['attackId', 'attacker', 'entity', 'region', 'point', 'normal', 'intensity']) assert(e[k] !== undefined, 'campo ' + k);
  assert.strictEqual(e.entity, 'T'); assert.strictEqual(e.attacker, 'A'); assert.strictEqual(e.intensity, 0.7); assert.strictEqual(e.region, 'chest', 'mão a 1,35 m = peito: ' + e.region);
  assert(Math.abs(Math.hypot(e.normal[0], e.normal[2]) - 1) < 1e-9 && e.normal[0] < -0.5, 'normal horizontal unitária apontando para o atacante: ' + e.normal);
  assert(Math.abs(e.point[0] - 1.25) < 0.02, 'centro da mão tocando a superfície do alvo (1,7 - 0,34 - 0,11 = 1,25): ' + e.point[0]);
  // região pela altura da mão: cabeça e pernas
  SH[1] = 1.7; assert.strictEqual(run(60, { Emax: 1.5, targets: [tgt(1.7, 0)] }).hits[0].region, 'head'); SH[1] = 0.4; assert.strictEqual(run(60, { Emax: 1.5, targets: [tgt(1.7, 0)] }).hits[0].region, 'legs'); SH[1] = 1.35;
  ok('evento: attackId, atacante, entidade, região (peito/cabeça/pernas pela altura), ponto, normal unitária e intensidade');
}

/* ---------- 6) sem dano ou impulso duplicado ---------- */
{
  /* mão que fica dentro do alvo por muitos quadros (golpe lento / alvo andando junto): exatamente um evento de hit */
  for (const fps of [30, 60, 144]) {
    const r = run(fps, { Emax: 1.5, targets: [tgt(1.3, 0)], def: { windows: [[0.1, 0.6]], maxHits: 3 } });
    assert.strictEqual(r.hits.length, 1, 'um (attackId, entidade) = um hit, mesmo com a mão dentro do alvo por ~0,4 s (fps ' + fps + ')');
    let dmg = 0, imp = 0; for (const e of r.events) r.cm.applyOnce(e, ev => { dmg += ev.dmg; imp++; }); for (const e of r.events) r.cm.applyOnce(e, ev => { dmg += ev.dmg; imp++; });   // aplica duas vezes: a segunda é barrada
    assert.strictEqual(imp, 1, 'impulso/dano aplicados uma vez: ' + imp); assert.strictEqual(dmg, 14);
  }
  /* dois golpes seguidos no mesmo alvo = dois attackIds = dois hits */
  { const cm = CombatLib.create(); let total = 0, ids = new Set();
    for (let k = 0; k < 3; k++) { const at = cm.start('A', { dur: 0.8, windows: [[0.2, 0.5]], dmg: 5, radius: 0.11 }, { origin: [0, 1.3, 0] }); for (let f = 0; f <= 48; f++) { const t = f / 60, evs = cm.step(at, f ? 1 / 60 : 0, [handAt(t, 1.5)], [tgt(1.7, 0)], mkWorld(), { origin: [0, 1.3, 0] }); for (const e of evs) if (e.type === 'hit') { total++; ids.add(e.attackId); } } }
    assert.strictEqual(total, 3); assert.strictEqual(ids.size, 3, 'três golpes, três attackIds distintos'); }
  /* dois alvos na linha da mão: maxHits 1 = só o primeiro (o mais próximo da mão no tempo); maxHits 2 = os dois (lâmina) */
  { const a = run(60, { Emax: 2.2, targets: [tgt(1.6, 0, { id: 'N1' }), tgt(1.7, 0.05, { id: 'N2' })] }); assert.strictEqual(a.hits.length, 1); assert.strictEqual(a.hits[0].entity, 'N1', 'acerta o primeiro cruzado');
    const b = run(60, { Emax: 2.2, targets: [tgt(1.6, 0, { id: 'N1' }), tgt(1.7, 0.05, { id: 'N2' })], def: { maxHits: 2 } }); assert.strictEqual(b.hits.length, 2); assert.deepStrictEqual(b.hits.map(h => h.entity).sort(), ['N1', 'N2']); }
  /* tiros: 8 balas, 5 na mesma pessoa e 2 em outra, UM disparo = um attackId: dano somado, reação uma vez por entidade */
  { const cm = CombatLib.create(), ref1 = { y: 0 }, ref2 = { y: 0 }; const aid = cm.beginShot('player', { weapon: 'shotgun' }); let reacts = 0, dmgSum = {};
    for (let p = 0; p < 5; p++) cm.shotHit(aid, 'npc:1', 12, { x: 3, y: 1.2 + p * 0.1, z: 0 }, ref1); for (let p = 0; p < 2; p++) cm.shotHit(aid, 'npc:2', 12, { x: 3, y: 0.5, z: 1 }, ref2); cm.shotHit(aid, 'npc:1', 200, { x: 3, y: 1.7, z: 0 }, ref1);
    const out = cm.endShot(aid, (ent, rec) => { reacts++; dmgSum[ent] = rec.dmg; });
    assert.strictEqual(reacts, 2, 'uma reação por entidade (não por bala)'); assert.strictEqual(dmgSum['npc:1'], 260); assert.strictEqual(dmgSum['npc:2'], 24);
    assert.strictEqual(out.find(o => o.entity === 'npc:1').region, 'head', 'região vem da bala mais forte'); assert.strictEqual(out.find(o => o.entity === 'npc:2').region, 'legs');
    assert.strictEqual(cm.endShot(aid, () => { reacts++; }).length, 0, 'endShot repetido não reaplica'); assert.strictEqual(reacts, 2);
    const aid2 = cm.beginShot('player'); cm.shotHit(aid2, 'npc:1', 30, { x: 1, y: 1, z: 0 }, ref1); assert.strictEqual(cm.endShot(aid2).length, 1, 'outro disparo = outro attackId = nova reação'); }
  ok('sem duplicação: um hit por (attackId, entidade) mesmo com a mão 0,4 s dentro do alvo a 30/60/144 fps; aplicar 2x roda 1x; 3 golpes = 3 attackIds; escopeta soma dano e reage uma vez');
}

/* ---------- 7) geometria bloqueia ---------- */
{
  const wall = { x0: 0.8, x1: 1.0, z0: -3, z1: 3, h: 3 }, low = { x0: 0.8, x1: 1.0, z0: -3, z1: 3, h: 0.5 }, overhead = { x0: 0.8, x1: 1.0, z0: -3, z1: 3, y0: 2.5, h: 4 };
  const r1 = run(60, { Emax: 1.5, targets: [tgt(1.7, 0)], world: mkWorld([wall]) });
  assert.strictEqual(r1.hits.length, 0, 'parede entre o atacante e o alvo: sem hit'); assert.strictEqual(r1.geo.length, 1, 'evento blocked-geo'); assert.strictEqual(r1.hits.length + r1.blocks.length, 0);
  assert.strictEqual(r1.misses.length, 1, 'o golpe termina como erro (não acertou nada)');
  assert.strictEqual(run(60, { Emax: 1.5, targets: [tgt(1.7, 0)], world: mkWorld([low]) }).hits.length, 1, 'mureta baixa (0,5 m) não bloqueia um soco a 1,35 m');
  assert.strictEqual(run(60, { Emax: 1.5, targets: [tgt(1.7, 0)], world: mkWorld([overhead]) }).hits.length, 1, 'viga alta (a partir de 2,5 m) não bloqueia');
  assert.strictEqual(run(60, { Emax: 1.5, targets: [tgt(1.7, 0)], world: mkWorld([{ x0: 3, x1: 4, z0: -3, z1: 3, h: 3 }]) }).hits.length, 1, 'parede ATRÁS do alvo não bloqueia');
  ok('geometria: parede entre atacante e alvo = blocked-geo (sem dano, golpe vira erro); mureta baixa, viga alta e parede atrás não bloqueiam');
}

/* ---------- 8) guarda ---------- */
{
  const facingA = tgt(1.7, 0, { blocking: true, yaw: -Math.PI / 2 }), facingAway = tgt(1.7, 0, { blocking: true, yaw: Math.PI / 2 }), noGuard = tgt(1.7, 0, { blocking: false, yaw: -Math.PI / 2 });
  const b = run(60, { Emax: 1.5, targets: [facingA] }); assert.strictEqual(b.hits.length, 0, 'guarda de frente bloqueia'); assert.strictEqual(b.blocks.length, 1); assert.strictEqual(b.misses.length, 1);
  assert.strictEqual(run(60, { Emax: 1.5, targets: [facingAway] }).hits.length, 1, 'guarda de costas não protege');
  assert.strictEqual(run(60, { Emax: 1.5, targets: [noGuard] }).hits.length, 1, 'sem guarda levantada: acerta');
  ok('guarda: de frente = bloqueio (sem dano), de costas ou sem guarda = acerta');
}

/* ---------- 9) interrupção e próprio ator ---------- */
{
  const cm = CombatLib.create(), at = cm.start('A', { dur: 0.8, windows: [[0.2, 0.5]], dmg: 14, radius: 0.11 }, { origin: [0, 1.3, 0] }); let hits = 0, ev;
  for (let f = 0; f <= 10; f++) cm.step(at, f ? 1 / 60 : 0, [handAt(f / 60, 1.5)], [tgt(1.7, 0)], mkWorld());
  ev = cm.cancel(at, 'hit'); assert(ev && ev.type === 'interrupt' && ev.reason === 'hit' && ev.attackId === at.attackId, 'evento de interrupção');
  for (let f = 11; f <= 48; f++) hits += cm.step(at, 1 / 60, [handAt(f / 60, 1.5)], [tgt(1.7, 0)], mkWorld()).filter(e => e.type === 'hit').length;
  assert.strictEqual(hits, 0, 'ataque interrompido antes da janela não acerta mais'); assert.strictEqual(cm.cancel(at, 'again'), null, 'cancelar de novo é idempotente');
  const self = run(60, { Emax: 1.5, attacker: 'T', targets: [tgt(0.4, 0)] }); assert.strictEqual(self.hits.length, 0, 'o próprio ator nunca é alvo');
  ok('interrupção: cancela (idempotente) e não acerta depois; o atacante é excluído dos alvos');
}

/* ---------- 10) invariância 30/60/144 fps: mesma decisão acerta/erra ---------- */
{
  const ref = {}, mism = { 30: 0, 60: 0, 144: 0 }; let borderline = 0, tmax = { 30: 0, 60: 0, 144: 0 }, pmax = { 30: 0, 60: 0, 144: 0 };
  const cases = []; for (let d = 0.8; d <= 2.2; d += 0.05) for (const walk of [0, 1.5, -1.0]) for (const lat of [0, 0.3]) cases.push({ d, walk, lat });
  const mk = c => t => tgt(c.d + c.walk * Math.max(0, t - 0.05), c.lat);
  for (const c of cases) {
    const rf = run(1000, { Emax: 1.5, targets: [mk(c)] }); ref[JSON.stringify(c)] = rf;
    for (const fps of [30, 60, 144]) {
      const r = run(fps, { Emax: 1.5, targets: [mk(c)] });
      if (!!r.hits.length !== !!rf.hits.length) { mism[fps]++; /* só vale como falha se não está a < 3 cm da fronteira acerta/erra */ const probe = (dd) => run(1000, { Emax: 1.5, targets: [mk({ d: dd, walk: c.walk, lat: c.lat })] }).hits.length; if (probe(c.d + 0.03) === probe(c.d - 0.03)) borderline += 1000; continue; }
      if (r.hits.length) { tmax[fps] = Math.max(tmax[fps], Math.abs(r.tHit - rf.tHit)); pmax[fps] = Math.max(pmax[fps], Math.hypot(r.hits[0].point[0] - rf.hits[0].point[0], r.hits[0].point[2] - rf.hits[0].point[2])); assert.strictEqual(r.hits[0].entity, rf.hits[0].entity); assert.strictEqual(r.hits[0].region, rf.hits[0].region); }
      assert(r.hits.length <= 1, 'no máximo um hit');
    }
  }
  assert(borderline < 1000, 'divergência de acerto/erro longe da fronteira (> 3 cm): ' + JSON.stringify(mism));
  for (const fps of [30, 60, 144]) { assert(tmax[fps] < 1.5 / fps + 0.01, 'tempo do contato a ' + fps + ' fps difere ' + tmax[fps] + ' s do de 1000 Hz'); }
  ok('invariância: ' + cases.length + ' cenários (distância 0,8–2,2 m x alvo parado/avançando/recuando x lateral): decisões acerta/erra iguais a 1000 Hz exceto ' + JSON.stringify(mism) + ' (todas a < 3 cm da fronteira); erro máx do instante do contato ' + ['30', '60', '144'].map(k => k + 'fps ' + (tmax[k] * 1000).toFixed(1) + ' ms').join(', ') + '; do ponto ' + ['30', '60', '144'].map(k => k + 'fps ' + (pmax[k] * 100).toFixed(1) + ' cm').join(', '));
}

/* ---------- 11) custo ---------- */
{
  const cm = CombatLib.create(), ts = []; for (let i = 0; i < 20; i++) ts.push(tgt(1 + i * 0.1, (i % 5) * 0.2 - 0.4, { id: 'n' + i }));
  const t0 = process.hrtime.bigint(); let N = 0;
  for (let k = 0; k < 2000; k++) { const at = cm.start('A', { dur: 0.8, windows: [[0.2, 0.5]], dmg: 5, radius: 0.11, maxHits: 99 }, { origin: [0, 1.3, 0] }); for (let f = 0; f <= 6; f++) { cm.step(at, 1 / 60, [handAt(0.2 + f / 60, 1.5)], ts, mkWorld(), { origin: [0, 1.3, 0] }); N++; } }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  ok('custo: ' + N + ' passos com 20 alvos = ' + (ms / N * 1000).toFixed(1) + ' µs/passo (só durante a janela do ataque)');
}
console.log('TUDO OK');
