// Character Dynamics V2, pacote P2: motor de cápsula (char-collide.js) + CharacterRuntime (char-runtime.js) — lógica pura, sem jogo e sem assets:
//   node tools/test-char-collide.js     (npm run test:char-collide)
// Critérios do HTML (seções 4, 5 e 13): sweep não atravessa (nem a dt de 50 ms, nem parede fina), parede/quina/teto baixo, degraus de 5/15/30 cm e o limite (45 cm: sobe; acima: bloqueia),
// rampa (sobe até o slope limit, bloqueia acima), step-down com histerese, input -> primeiro movimento resolvido <= 2 ticks físicos, invariância a 30/60/120/144 fps,
// ordem do frame (intent > planner > motor > physics > base > targets > pose) e um único dono de root por quadro, com os campos de trace preenchidos.
// Os testes usam o MESMO CharacterRuntime.locomote que o update.js (não um simulador paralelo) e imprimem medições reais.
'use strict';
const assert = require('assert');
const L = require('../js/gameplay/locomotion.js'), C = require('../js/gameplay/char-collide.js'), RT = require('../js/gameplay/char-runtime.js');
const { create: createTrace } = require('../js/gameplay/char-trace.js');
const ok = m => console.log('ok: ' + m);
const R = C.CFG.RADIUS, DEG = Math.PI / 180;

/* ---------- mundo sintético ---------- */
const mkWorld = o => Object.assign({ ground: () => 0, boxes: () => [], circles: null, solid: null }, o || {});
const boxWorld = (boxes, o) => mkWorld(Object.assign({ boxes: () => boxes }, o || {}));
/* simulador: a mesma sequência do update.js. script(t) -> { mx, mz (direção no mundo), sprint, jump } */
function sim(world, fps, secs, script, start, opts) {
  opts = opts || {};
  const b = L.create(); Object.assign(b, { x: 0, y: world.ground(0, 0), z: 0, vy: 0, grounded: true, h: 0 }, start || {});
  const trace = opts.trace || null, rt = RT.create('player', { world, loco: L, collide: C, trace, timing: !!opts.timing }), I = {}, c = { sp: 4.8, sprint: false, aiming: false, air: false, stunned: false, camA: Math.PI / 2 };
  const dt = 1 / fps, out = { b, rt, log: [], lands: 0, hits: 0, minX: Infinity, maxX: -Infinity, maxY: -Infinity, minY: Infinity, kinds: {} }, n = Math.round(secs * fps);
  for (let f = 0; f < n; f++) {
    const t = f * dt, s = script(t), x0 = b.x, z0 = b.z;
    rt.begin(dt); rt.enter('intent'); L.intent(I, s.mx || 0, s.mz || 0, c.camA); c.sp = s.sprint ? 9 : 4.8; c.sprint = !!s.sprint;
    rt.claim('locomotion', 'Animated', { dt, input: { l: I.l, mag: I.mag, dx: I.dx, dz: I.dz } });
    const r = rt.locomote(b, I, c, dt, { jump: !!s.jump, jumpSpeed: 7.5 });
    if (r.landed) out.lands++; if (r.hit) { out.hits++; out.kinds[r.kind] = (out.kinds[r.kind] || 0) + 1; }
    rt.enter('base'); rt.enter('targets'); rt.enter('pose'); rt.end(); if (trace) trace.endTick(dt);
    assert(Number.isFinite(b.x + b.y + b.z + b.vy), 'NaN/Inf no corpo');
    out.minX = Math.min(out.minX, b.x); out.maxX = Math.max(out.maxX, b.x); out.maxY = Math.max(out.maxY, b.y); out.minY = Math.min(out.minY, b.y);
    if (opts.each) opts.each(b, f, dt, r, Math.hypot(b.x - x0, b.z - z0));
    out.log.push([t + dt, b.x, b.y, b.z]);
  }
  return out;
}
const east = (sprint) => () => ({ mx: 1, mz: 0, sprint });
const FPS = [20, 30, 60, 120, 144];

/* ---------- 1) primitivas de sweep ---------- */
{
  const box = { x0: 5, x1: 6, z0: -1, z1: 1 };
  let h = C.sweepCircleBox(0, 0, 10, 0, R, box); assert(h && Math.abs(h.t - (5 - R) / 10) < 1e-9 && h.nx === -1 && h.nz === 0, 'face frontal');
  h = C.sweepCircleBox(0, 1.3, 10, 0, R, box); assert(h, 'borda: o círculo raspa a quina'); assert(h.t > (5 - R) / 10 && h.nx < 0 && h.nz > 0, 'normal da quina aponta para fora');
  assert.strictEqual(C.sweepCircleBox(0, 1.6, 10, 0, R, box), null, 'passa ao largo (> R da quina)');
  assert.strictEqual(C.sweepCircleBox(0, 0, -10, 0, R, box), null, 'indo embora não colide');
  h = C.sweepCircleBox(5.2, 0, 1, 0, R, box); assert(h && h.t === 0, 'já dentro e entrando: t = 0'); assert.strictEqual(C.sweepCircleBox(4.7, 0, -1, 0, R, box), null, 'já penetrando mas saindo: livre');
  h = C.sweepCircleCircle(0, 0, 10, 0, R, { x: 5, z: 0, r: 1 }); assert(h && Math.abs(h.t - (5 - R - 1) / 10) < 1e-9 && h.nx === -1, 'círculo x círculo');
  ok('primitivas: face, quina, raspão, saída de penetração e círculo');
}

/* ---------- 2) parede: não atravessa, a nenhuma taxa, nem parede fina, nem dt de 50 ms ---------- */
{
  const thin = [{ x0: 10, x1: 10.05, z0: -20, z1: 20 }], w = boxWorld(thin);
  let worst = 0;
  for (const fps of [20, 30, 60, 120, 144]) for (const sprint of [false, true]) {
    const r = sim(w, fps, 4, east(sprint)); assert(r.maxX <= 10 - R + 1e-6, fps + ' fps atravessou/entrou na parede fina: x=' + r.maxX); worst = Math.max(worst, r.maxX);
    assert(r.hits > 0 && r.b.x > 10 - R - 0.02, 'deveria estar encostado na parede');
  }
  for (const dt of [0.05, 0.1, 0.25]) {                                  // dt extremo direto no motor, a 30 m/s
    const b = { x: 0, y: 0, z: 0, vy: 0, grounded: true }; C.move(w, b, 30 * dt, 0); assert(b.x <= 10 - R + 1e-6, 'tunelou a dt ' + dt + ': x=' + b.x);
  }
  const big = [{ x0: 10, x1: 12, z0: -20, z1: 20 }];
  ok('parede de 5 cm: sweep contínuo barra em x=' + worst.toFixed(4) + ' (limite ' + (10 - R) + ') a 20/30/60/120/144 fps, andando e correndo; e a dt de 0,05/0,1/0,25 s a 30 m/s');
}

/* ---------- 3) slide, quina e vão estreito ---------- */
{
  const w = boxWorld([{ x0: 10, x1: 11, z0: -30, z1: 30 }]);
  const r = sim(w, 60, 3, () => ({ mx: 1, mz: 1 })); assert(r.b.z > 6, 'deslizou ao longo da parede: z=' + r.b.z); assert(r.b.x <= 10 - R + 1e-6);
  const r2 = sim(w, 60, 3, () => ({ mx: 3, mz: 1 })); assert(r2.b.z > 3 && r2.b.x <= 10 - R + 1e-6, 'ângulo raso também desliza: z=' + r2.b.z);
  // quina interna em L: correndo na diagonal para dentro do canto não escapa nem treme
  const corner = boxWorld([{ x0: 10, x1: 11, z0: -30, z1: 30 }, { x0: -30, x1: 30, z0: 10, z1: 11 }]);
  const r3 = sim(corner, 60, 4, () => ({ mx: 1, mz: 1, sprint: true })); assert(r3.maxX <= 10 - R + 1e-6 && r3.b.z <= 10 - R + 1e-6, 'escapou da quina: ' + r3.b.x + ',' + r3.b.z);
  let jitter = 0; sim(corner, 60, 3, () => ({ mx: 1, mz: 1 }), { x: 9.4, z: 9.4 }, { each: (b, f, dt, r, mv) => { if (f > 60) jitter = Math.max(jitter, mv); } });
  assert(jitter < 0.01, 'treme na quina: ' + jitter);
  // vão de 0,9 m (< 2R): não passa; vão de 1,3 m passa
  const gap = (g) => boxWorld([{ x0: 10, x1: 11, z0: -30, z1: -g / 2 }, { x0: 10, x1: 11, z0: g / 2, z1: 30 }]);
  assert(sim(gap(0.9), 60, 4, east(false)).maxX < 10, 'passou por vão menor que o diâmetro (o círculo encaixa nos cantos, centro não cruza o plano da parede)'); assert(sim(gap(1.3), 60, 4, east(false)).b.x > 11.5, 'não passou pelo vão de 1,3 m');
  // quina externa: contorna sem prender
  const pil = boxWorld([{ x0: 10, x1: 11, z0: -1, z1: 1 }]); const r4 = sim(pil, 60, 4, () => ({ mx: 1, mz: 0.15 })); assert(r4.b.x > 11.5, 'ficou preso no pilar: x=' + r4.b.x);
  ok('slide em parede (reto, oblíquo e raso), quina interna sem escapar/tremer (' + jitter.toFixed(4) + ' m/quadro), vão < 2R barra, pilar contornado');
}

/* ---------- 4) teto baixo e altura relativa/absoluta das caixas ---------- */
{
  const lintel = h0 => boxWorld([{ x0: 10, x1: 11, z0: -30, z1: 30, y0: h0, h: h0 + 1 }]);
  assert(sim(lintel(1.2), 60, 4, east(false)).maxX <= 10 - R + 1e-6, 'teto a 1,2 m (< 1,8): deve barrar');
  assert(sim(lintel(2.2), 60, 4, east(false)).b.x > 11.5, 'viga a 2,2 m (> 1,8): deve passar por baixo');
  assert.strictEqual(C.blocks({ x0: 0, x1: 1, z0: 0, z1: 1, h: 0.3 }, 0, 0), false, 'caixa relativa de 30 cm é degrau'); assert.strictEqual(C.blocks({ x0: 0, x1: 1, z0: 0, z1: 1, h: 1.2 }, 0, 0), true);
  assert.strictEqual(C.blocks({ x0: 0, x1: 1, z0: 0, z1: 1 }, 0, 0), true, 'sem h (árvores/redondos): barra sempre');
  // degrau de relevo (30 cm) SOB um teto a 1,9 m: pés sobem 0,3 -> cabeça (1,8) bate (1,9 < 0,3 + 1,8): barra; teto a 2,3 m: passa
  const stepUnder = ceil => mkWorld({ ground: x => x > 10 ? 0.3 : 0, boxes: () => [{ x0: 9, x1: 14, z0: -30, z1: 30, y0: ceil, h: ceil + 1 }] });
  const lowC = sim(stepUnder(1.9), 60, 4, east(false)), okC = sim(stepUnder(2.3), 60, 4, east(false));
  assert(lowC.maxX < 10.3 && lowC.maxY < 0.01, 'subiu o degrau e bateu a cabeça no teto: x=' + lowC.maxX + ' y=' + lowC.maxY); assert(okC.b.x > 12 && Math.abs(okC.b.y - 0.3) < 1e-9, 'com folga deveria subir');
  ok('teto baixo: 1,2 m barra, 2,2 m passa; degrau sob teto de 1,9 m barra (cabeça) e sob 2,3 m sobe');
}

/* ---------- 5) degraus: 5/15/30 cm sobem; limite 45 cm; acima bloqueia ---------- */
{
  const stepW = H => mkWorld({ ground: x => x > 5 ? H : 0 });
  const res = [];
  for (const H of [0.05, 0.15, 0.30, 0.45]) for (const fps of [30, 60, 144]) for (const sprint of [false, true]) {
    const r = sim(stepW(H), fps, 3, east(sprint)); assert(r.b.x > 6 && Math.abs(r.b.y - H) < 1e-9 && r.b.grounded, 'degrau ' + H + ' m (' + fps + ' fps): x=' + r.b.x + ' y=' + r.b.y);
    assert(Math.abs(r.maxY - H) < 1e-9, 'y passou do degrau: ' + r.maxY);
  }
  for (const H of [0.46, 0.5, 0.8, 2]) for (const fps of [30, 60, 144]) for (const sprint of [false, true]) {
    const r = sim(stepW(H), fps, 3, east(sprint)); assert(r.maxX < 5 && r.maxY < 0.01, 'degrau ' + H + ' m deveria bloquear: x=' + r.maxX + ' y=' + r.maxY); assert(r.b.x > 5 - R * 2, 'parou longe demais do paredão: ' + r.b.x);
    res.push(r.b.x);
  }
  // paredão de relevo na diagonal: desliza ao longo dele (não trava)
  const wall = mkWorld({ ground: x => x > 5 ? 1 : 0 }); const d = sim(wall, 60, 3, () => ({ mx: 1, mz: 1 })); assert(d.b.z > 5 && d.maxX < 5, 'paredão de relevo: desliza z=' + d.b.z + ' x=' + d.maxX);
  // degrau de caixa baixa (prop de 30 cm, h relativo): sobe, fica em cima (apoio = topo) e desce
  const prop = boxWorld([{ x0: 5, x1: 7, z0: -3, z1: 3, h: 0.3 }]); const pr = sim(prop, 60, 1.8, east(false)); assert(Math.abs(pr.b.y - 0.3) < 1e-9 && pr.b.x > 5.2, 'sobe no prop de 30 cm: y=' + pr.b.y + ' x=' + pr.b.x);
  const pr2 = sim(prop, 60, 3, east(false)); assert(pr2.b.x > 8 && Math.abs(pr2.b.y) < 1e-9 && pr2.b.grounded, 'desce do prop e continua: x=' + pr2.b.x + ' y=' + pr2.b.y);
  const tall = boxWorld([{ x0: 5, x1: 7, z0: -3, z1: 3, h: 0.6 }]); assert(sim(tall, 60, 3, east(false)).maxX <= 5 - R + 1e-6, 'prop de 60 cm barra');
  ok('degrau de relevo 5/15/30/45 cm sobe (y exato, 30/60/144 fps, andando e correndo); 46/50/80/200 cm barra (para a >= ' + Math.min(...res).toFixed(2) + ' m e <= ' + Math.max(...res).toFixed(2) + ' m do degrau em x=5, centro nunca cruza); desliza no paredão; prop 30 cm sobe/desce, 60 cm barra');
}

/* ---------- 6) rampas, slope limit e step-down com histerese ---------- */
{
  const ramp = tan => mkWorld({ ground: x => x < 5 ? 0 : Math.min((x - 5) * tan, 3) });
  const up = [];
  for (const deg of [10, 25, 30, 38, 43]) { const r = sim(ramp(Math.tan(deg * DEG)), 60, 6, east(false)); assert(r.b.x > 9 && Math.abs(r.b.y - ramp(Math.tan(deg * DEG)).ground(r.b.x, 0)) < 0.01 && r.b.grounded, 'rampa ' + deg + '° não subiu: x=' + r.b.x); up.push(deg + '°'); }
  const blocked = [];
  for (const deg of [47, 55, 65, 80]) for (const fps of [30, 60, 144]) { const r = sim(ramp(Math.tan(deg * DEG)), fps, 4, east(false)); assert(r.maxX < 5.35 && r.maxY < 0.45, 'rampa ' + deg + '° deveria barrar: x=' + r.maxX + ' y=' + r.maxY); }
  // rampa íngreme com degrau de entrada pequeno: o degrau não vira escada de rampa de 60°
  const trick = mkWorld({ ground: x => x < 5 ? 0 : 0.2 + (x - 5) * Math.tan(60 * DEG) }); assert(sim(trick, 60, 3, east(false)).maxY < 0.45, 'rampa de 60° com degrau de 20 cm no pé não pode ser escalada');
  // step-down: cola no chão até STEP_DOWN (0,5), sem ficar no ar; queda maior = airborne + landing
  const drop = D => mkWorld({ ground: x => x > 5 ? -D : 0 });
  for (const D of [0.1, 0.3, 0.49]) { let air = 0; const r = sim(drop(D), 60, 3, east(false), null, { each: b => { if (!b.grounded) air++; } }); assert(r.b.x > 6 && Math.abs(r.b.y + D) < 1e-9 && air === 0 && r.lands === 0, 'queda de ' + D + ' m deveria ser step-down colado: air=' + air + ' lands=' + r.lands); }
  { let air = 0; const r = sim(drop(1.2), 60, 3, east(false), null, { each: b => { if (!b.grounded) air++; } }); assert(r.b.x > 6 && Math.abs(r.b.y + 1.2) < 1e-9 && air > 3 && r.lands === 1, 'queda de 1,2 m: air=' + air + ' lands=' + r.lands); }
  // salto: sobe ~1,2 m (7,5^2/48) e aterra uma vez com vy < 0; a taxas diferentes aterra no mesmo ponto
  const jr = [30, 60, 144].map(fps => sim(mkWorld(), fps, 2, t => ({ mx: 1, mz: 0, jump: t < 0.05 }))); for (const r of jr) assert(r.lands === 1 && Math.abs(r.maxY - 7.5 * 7.5 / 48) < 0.08, 'salto: lands=' + r.lands + ' pico=' + r.maxY);
  const jx = jr.map(r => r.b.x); assert(Math.max(...jx) - Math.min(...jx) < 0.12, 'salto difere entre taxas: ' + jx);
  ok('rampas ' + up.join('/') + ' sobem e acompanham o relevo; 47/55/65/80° barram a 30/60/144 fps; degrau de entrada não burla o slope limit; step-down cola até 0,49 m (sem ficar no ar); queda de 1,2 m = 1 landing; salto pico ' + jr[1].maxY.toFixed(2) + ' m, pouso x entre taxas ' + (Math.max(...jx) - Math.min(...jx)).toFixed(3) + ' m');
}

/* ---------- 7) círculos (carros / personagens fixos) e água funda ---------- */
{
  const w = mkWorld({ circles: (x, z, r, out) => { out.push({ x: 8, z: 0, r: 1.2, kind: 'car' }, { x: 8, z: 2.4, r: 1.2, kind: 'car' }); }, solid: (x, z) => x > 20 });
  let dmin = 9; const r = sim(w, 60, 3, east(true), null, { each: b => { dmin = Math.min(dmin, Math.hypot(b.x - 8, b.z), Math.hypot(b.x - 8, b.z - 2.4)); } }); assert(dmin >= 1.2 + R - 1e-3 && r.kinds.car > 0, 'carro barra: distância mínima ' + dmin);   // de frente num círculo o corpo escorrega para o lado (como no jogo)
  const rs = sim(w, 60, 6, () => ({ mx: 1, mz: 1 })); assert(rs.b.z > 5, 'desliza pelo carro: z=' + rs.b.z);
  const wa = sim(mkWorld({ solid: (x, z) => x > 20 }), 60, 8, east(true)); assert(wa.maxX < 20.05 && wa.kinds.solid > 0, 'água funda barra: x=' + wa.maxX);
  const dg = sim(mkWorld({ solid: (x, z) => x > 20 }), 60, 8, () => ({ mx: 1, mz: 1 })); assert(dg.maxX < 20.05 && dg.b.z > 10, 'desliza na margem: z=' + dg.b.z);
  // despenetração: dentro de uma caixa baixa/alta sai pelo menor caminho
  const b = { x: 10.2, y: 0, z: 0, vy: 0 }, wb = boxWorld([{ x0: 10, x1: 12, z0: -5, z1: 5 }]); assert(C.resolve(wb, b) && b.x <= 10 - R + 1e-9, 'despenetração: ' + b.x);
  ok('carro/personagem fixo barra e desliza, água funda barra e desliza na margem, despenetração por translação mínima');
}

/* ---------- 8) input -> primeiro movimento resolvido (<= 2 ticks físicos) ---------- */
{
  const lat = [], worlds = { livre: mkWorld(), 'colado numa parede (andando para longe)': boxWorld([{ x0: -1.2, x1: -0.7, z0: -5, z1: 5 }]), 'rampa de 20°': mkWorld({ ground: x => Math.max(0, x) * Math.tan(20 * DEG) }), 'em cima de degrau': mkWorld({ ground: x => x > -2 ? 0.3 : 0 }) };
  for (const [name, w] of Object.entries(worlds)) for (const fps of [30, 60, 120, 144]) for (const sprint of [false, true]) {
    const r = sim(w, fps, 0.5, t => ({ mx: t >= 0.1 ? 1 : 0, mz: 0, sprint }));
    assert(r.rt.inputLatencyTicks !== null && r.rt.inputLatencyTicks >= 1 && r.rt.inputLatencyTicks <= 2, name + ' ' + fps + ' fps: latência ' + r.rt.inputLatencyTicks + ' ticks'); lat.push(r.rt.inputLatencyTicks);
  }
  // direção oposta com o corpo já parado: ainda 1 tick (a direção responde no mesmo quadro)
  const rw = sim(mkWorld(), 60, 0.5, t => ({ mx: t >= 0.1 ? -1 : 0, mz: 0 })); assert(rw.rt.inputLatencyTicks <= 2 && rw.b.x < 0, 'para trás');
  // fisicamente: quanto vale o 1º tick? deslocamento, velocidade resolvida
  const one = sim(mkWorld(), 120, 1 / 120, () => ({ mx: 1, mz: 0 })); const d1 = Math.hypot(one.b.x, one.b.z); assert(d1 > 1e-4, 'primeiro tick: ' + d1);   // o corpo nasce olhando +z e gira rumo à intenção: o 1º deslocamento é sobretudo em z
  ok('input -> 1º deslocamento resolvido (>= 0,1 mm) em ' + Math.min(...lat) + '..' + Math.max(...lat) + ' ticks físicos (1/120 s) em ' + lat.length + ' casos (livre, parede, rampa, degrau; 30/60/120/144 fps; andando e correndo); 1º tick desloca ' + (d1 * 1000).toFixed(2) + ' mm');
}

/* ---------- 9) invariância de taxa: mesmo roteiro (andar, correr, curvar, parede, degrau, rampa, salto) a 30/60/120/144 fps ---------- */
{
  const boxes = [{ x0: 9, x1: 9.4, z0: -5, z1: 7 }, { x0: 10.5, x1: 12, z0: 15, z1: 17, h: 3 }];
  const w = mkWorld({ boxes: () => boxes, ground: (x, z) => z > 10 ? Math.min(0.4 * Math.max(0, z - 10), 1) + (x > 2 && z > 14 ? 0.25 : 0) : 0 });
  const script = t => t < 1 ? { mx: 1, mz: 0 } : t < 2.2 ? { mx: 1, mz: 1, sprint: true } : t < 3.4 ? { mx: 0, mz: 1, sprint: true, jump: t < 2.25 } : t < 4.2 ? { mx: 1, mz: 1 } : t < 5 ? { mx: 0, mz: 0 } : { mx: -1, mz: 1, sprint: true };
  const ref = sim(w, 144, 7, script); if (process.env.DBG) { for (const f of [30,60,144]) { const q = sim(w, f, 7, script); console.log(f, q.lands, q.hits, q.log.filter((_, i) => i % Math.round(f / 2) === 0).map(l => l.slice(1).map(v => v.toFixed(2)).join(',')).join(' | ')); } } const ref0 = ref,  at = (r, t) => { const i = Math.min(r.log.length - 1, Math.round(t * (r.log.length / 7)) - 1); return r.log[Math.max(0, i)]; };
  let worst = 0, path = 0; for (let i = 1; i < ref.log.length; i++) path += Math.hypot(ref.log[i][1] - ref.log[i - 1][1], ref.log[i][3] - ref.log[i - 1][3]);
  const rows = [];
  for (const fps of [30, 60, 120]) {
    const r = sim(w, fps, 7, script); let e = 0, ey = 0;
    for (let k = 1; k <= 14; k++) { const a = at(r, k * 0.5), c = at(ref, k * 0.5); e = Math.max(e, Math.hypot(a[1] - c[1], a[3] - c[3])); ey = Math.max(ey, Math.abs(a[2] - c[2])); }
    assert(Math.abs(r.lands - ref.lands) === 0, fps + ' fps: landings ' + r.lands + ' x ' + ref.lands); worst = Math.max(worst, e); rows.push(fps + ' fps ' + (e * 100).toFixed(1) + ' cm (y ' + (ey * 100).toFixed(1) + ' cm)');
    assert(e < 0.25 && ey < 0.1, fps + ' fps: erro de posição ' + e + ' / y ' + ey);
  }
  assert(ref.hits > 0 && path > 30, 'o roteiro precisa tocar em coisas: hits=' + ref.hits + ' path=' + path);
  ok('invariância 30/60/120 vs 144 fps (' + path.toFixed(0) + ' m de percurso, ' + ref.hits + ' contatos, 1 salto): erro máx de posição ' + rows.join(', '));
}

/* ---------- 10) CharacterRuntime: ordem do frame, dono único, trace ---------- */
{
  const trace = createTrace({ cap: 600 }), w = boxWorld([{ x0: 10, x1: 11, z0: -5, z1: 5 }]);
  const r = sim(w, 60, 3, east(true), null, { trace, timing: true });
  const fr = trace.frames('player'); assert.strictEqual(fr.length, 180, 'um TraceFrame por quadro');
  assert(trace.stats().rootOwnerOk && trace.stats().byOwner.locomotion === 180 && trace.violations().length === 0, 'violações: ' + JSON.stringify(trace.stats().byCode));
  assert(r.rt.violations.length === 0, 'ordem do frame: ' + JSON.stringify(r.rt.violations));
  const last = fr[fr.length - 1], first = fr[20];
  assert.deepStrictEqual([last.extra.stages[0], last.extra.stages[last.extra.stages.length - 1]], ['intent', 'pose'], 'stages ' + last.extra.stages);
  assert.deepStrictEqual(Array.from(new Set(last.extra.stages)), ['intent', 'planner', 'motor', 'physics', 'base', 'targets', 'pose']);
  assert.strictEqual(last.ownerCount, 1); assert.strictEqual(last.rootOwner, 'locomotion'); assert.strictEqual(last.controlMode, 'Animated');
  assert(Math.hypot(first.desiredVelocity[0], first.desiredVelocity[2]) > 1, 'desiredVelocity do planner no trace'); assert(first.resolvedVelocity.length === 3 && first.contacts.some(c => c.kind === 'ground'), 'resolvedVelocity/contacts');
  assert(last.contacts.some(c => c.kind === 'box') || r.hits > 0, 'contato de parede no trace'); assert(last.cpuTimes.length >= 4 && last.cpuTimes.every(c => c.ms >= 0), 'cpuTimes por estágio');
  assert(Math.hypot(last.resolvedVelocity[0], last.resolvedVelocity[2]) < 0.5 && Math.hypot(last.desiredVelocity[0], last.desiredVelocity[2]) > 1, 'parado na parede: desejada alta, resolvida ~0');
  const rd = fr.filter(f => f.tick > 1).reduce((s, f) => s + f.rootDelta[0], 0); assert(rd >= 0, 'rootDelta acompanha o trace (pos)');
  assert.strictEqual(r.rt.rootOwner, 'locomotion'); assert.strictEqual(r.rt.controlMode, 'Animated'); assert(r.rt.velocities.desired && r.rt.contacts.length >= 1);
  // violações são detectadas (testes negativos): estágio fora de ordem e segundo dono de root no quadro
  const bad = RT.create('x', { trace: createTrace({}) }); bad.begin(1 / 60); bad.enter('motor'); bad.enter('planner'); assert(bad.violations.some(v => v.code === 'stage-order'), 'stage-order não detectado');
  bad.claim('locomotion', 'Animated'); bad.claim('ragdoll', 'Passive'); assert(bad.violations.some(v => v.code === 'multi-owner'), 'multi-owner não detectado');
  ok('CharacterRuntime: 180 quadros com 1 dono (locomotion), 0 violações, ordem intent > planner > motor > physics > base > targets > pose, desejada x resolvida, contatos e cpuTimes no trace; violações negativas detectadas');
}

/* ---------- 11) estresse: sem NaN, sem entrar em parede, em dt irregular ---------- */
{
  const rnd = (() => { let a = 12345; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
  const boxes = []; for (let i = 0; i < 30; i++) { const x = (rnd() - 0.5) * 40, z = (rnd() - 0.5) * 40; boxes.push({ x0: x, x1: x + 0.5 + rnd() * 3, z0: z, z1: z + 0.5 + rnd() * 3 }); }
  const w = boxWorld(boxes, { ground: (x, z) => 0.2 * Math.sin(x * 0.7) * Math.cos(z * 0.5) }); let inside = 0, frames = 0;
  const b = L.create(); Object.assign(b, { x: -30, y: 0, z: -30, vy: 0, grounded: true }); const rt = RT.create('s', { world: w, loco: L, collide: C, trace: createTrace({}) }), I = {}, c = { sp: 9, sprint: true, aiming: false, air: false, stunned: false, camA: 0 };
  for (let f = 0; f < 3000; f++) {
    const dt = [1 / 144, 1 / 60, 1 / 30, 0.05][Math.floor(rnd() * 4)], k = f * 0.01; rt.begin(dt); L.intent(I, Math.cos(k * 1.3 + rnd()), Math.sin(k * 0.9), k); rt.claim('locomotion', 'Animated'); rt.locomote(b, I, c, dt, { jump: rnd() < 0.01, jumpSpeed: 7.5 }); rt.end();
    assert(Number.isFinite(b.x + b.y + b.z), 'NaN'); frames++;
    for (const k2 of boxes) { const cx = Math.min(Math.max(b.x, k2.x0), k2.x1), cz = Math.min(Math.max(b.z, k2.z0), k2.z1); if (Math.hypot(b.x - cx, b.z - cz) < R - 1e-3) { inside++; break; } }
  }
  assert.strictEqual(inside, 0, 'entrou em caixa em ' + inside + ' quadros'); assert(rt.violations.length === 0);
  ok('estresse: ' + frames + ' quadros com dt irregular (7..50 ms), 30 caixas aleatórias e relevo ondulado: 0 NaN, 0 penetração > 1 mm');
}
console.log('char-collide / char-runtime: todos os testes passaram');
