// Testes da locomoção do jogador a pé (lógica pura, sem jogo e sem assets): node tools/test-locomotion.js   (npm run test:locomotion)
//   A) física: resposta de direção no mesmo quadro, giro com taxa limitada sem overshoot, meia-volta desacelera, freada ao soltar;
//   B) FPS: mesma trajetória a 30/60/144 fps (deriva < 2%) e dt de 50 ms sem NaN;
//   C) pose: stride matching (sliding estimado <= 2 cm por passo), blend space contínuo, fases alinhadas entre clipes, histerese parado/andando;
//   D) trajetória prevista; E) AnimPlayer (blend de dois clipes na mesma fase) com clipes sintéticos; F) tabela de clipes x .ifp reais (se assets/ existe).
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const PROJ = path.join(__dirname, '..');
const L = require('../js/gameplay/locomotion.js');
const ok = m => console.log('ok: ' + m);
const DEG = Math.PI / 180;

/* ---------- simulador (sem colisão): mesma sequência de chamadas do update.js ---------- */
function mk(over) { const st = L.create(); st.x = 0; st.z = 0; st.h = 0; return Object.assign(st, over || {}); }
const ctxOf = o => Object.assign({ sp: 4.8, sprint: false, aiming: false, air: false, stunned: false, camA: 0 }, o || {});
function frame(st, I, dt, c, mx, mz, camA) { L.intent(I, mx, mz, camA === undefined ? c.camA : camA); L.step(st, I, dt, c); st.x += st.dX; st.z += st.dZ; return st; }
/* roteiro: cmds[k] vale em [k/6, (k+1)/6) s — as trocas caem na fronteira de quadro de 30, 60 e 144 fps */
function run(fps, secs, cmds, hooks) {
  const st = mk(), I = {}, c = ctxOf({ camA: 0.3 }), dt = 1 / fps, out = [];
  for (let f = 0; f < Math.round(secs * fps); f++) {
    const cmd = cmds[Math.min(cmds.length - 1, Math.floor(f / fps * 6 + 1e-9))];
    c.sp = cmd.sp; c.sprint = !!cmd.sprint; c.aiming = !!cmd.aim;
    frame(st, I, dt, c, cmd.mx, cmd.mz);
    if (hooks) hooks(st, I, c, dt, f);
    if ((f + 1) % (fps / 6) === 0) out.push([st.x, st.z, st.mv, st.h]);
  }
  return { st, out };
}
const rep = (a, n) => { const r = []; for (let i = 0; i < n; i++) r.push(a); return r; };
const W = (mx, mz, sprint) => ({ mx, mz, sp: sprint ? 9 : 4.8, sprint });
const SCRIPT = [].concat(rep(W(1, 0), 6), rep(W(1, 0, true), 6), rep(W(0, 1), 4), rep(W(0, 0), 5), rep(W(-1, -1, true), 6), rep(W(1, 1), 4), rep(W(-1, 0, true), 5));
const finite = st => { for (const k of ['x', 'z', 'h', 'vx', 'vz', 'mv', 'lean', 'pitchLean', 'dX', 'dZ']) assert(Number.isFinite(st[k]), k); };

/* ---------- A) física ---------- */
{ // sem filtro de entrada: no MESMO quadro em que a intenção muda, direção e velocidade já respondem
  const st = mk(), I = {}, c = ctxOf(), dt = 1 / 60;
  for (let i = 0; i < 60; i++) frame(st, I, dt, c, 1, 0);                        // anda reto (camA = 0: W = +z)
  assert(st.mv > 4 && Math.abs(st.h) < 1e-6);
  const h0 = st.h; frame(st, I, dt, c, 0, -1);                                   // vira para o lado (+x) agora
  assert(wrapd(st.h - h0) > 0.05, 'direção não respondeu no mesmo quadro: ' + (st.h - h0));
  assert(st.vx > 0.1, 'velocidade não girou junto no mesmo quadro');
  const r = mk(), t0 = r.mv; frame(r, I, dt, c, 1, 0); assert(r.mv > t0 && r.dZ > 0, 'arrancada sem resposta no primeiro quadro');
  ok('direção e arrancada respondem no mesmo quadro (latência 0 quadros de intenção)');
}
function wrapd(a) { return L.wrap(a); }
{ // giro: taxa limitada, sem overshoot, sem passo instantâneo > 15°/quadro a 60 fps
  for (const [v0, ang] of [[0, 90], [0, 180], [2, 120], [4.8, 90], [4.8, 60]]) {
    const st = mk({ mv: v0, vz: v0 }), I = {}, c = ctxOf(), dt = 1 / 60, target = ang * DEG; let prev = st.h, maxStep = 0, over = false, t = 0, lastRem = Math.abs(wrapd(target - st.h));
    for (; t < 3; t += dt) { frame(st, I, dt, c, Math.cos(target), -Math.sin(target)); const s = Math.abs(wrapd(st.h - prev)); maxStep = Math.max(maxStep, s); prev = st.h; const rem = Math.abs(wrapd(target - st.h)); if (rem > lastRem + 1e-9) over = true; lastRem = rem; }
    assert(maxStep <= 15.01 * DEG, 'passo de giro grande: ' + (maxStep / DEG) + '° (' + v0 + ', ' + ang + ')');
    assert(!over && Math.abs(wrapd(st.h - target)) < 0.02, 'giro com overshoot ou sem chegar: ' + st.h + ' alvo ' + target);
  }
  ok('giro com taxa angular limitada (<= 15°/quadro a 60 fps), exponencial, sem overshoot, chega ao alvo');
}
{ // pivô de 180° correndo: desacelera antes de virar (sem virar instantaneamente), depois reacelera
  for (const [v0, sprint] of [[9, true], [6, false]]) {
    const st = mk({ mv: v0, vz: v0 }), I = {}, c = ctxOf({ sp: sprint ? 9 : 4.8, sprint }), dt = 1 / 60;
    st.sph = 0; let minV = v0, maxV = 0, tTurn = -1, skid = 0, vAt90 = null;
    for (let f = 0; f < 240; f++) {
      frame(st, I, dt, c, -1, 0); skid = Math.max(skid, st.skidT); minV = Math.min(minV, st.mv); if (f > 6) maxV = Math.max(maxV, st.mv);
      if (vAt90 === null && Math.abs(wrapd(st.h - Math.PI)) < Math.PI / 2) vAt90 = st.mv;
      if (tTurn < 0 && Math.abs(wrapd(st.h - Math.PI)) < 0.05) tTurn = f * dt;
    }
    assert(st.mv > 0 && finiteN(st.mv)); assert(skid > 0, 'sem derrapada (skidT) na meia-volta'); assert(minV < v0 * 0.55, 'não desacelerou o bastante: ' + minV + ' de ' + v0);
    assert(vAt90 < v0 * 0.65, 'ainda rápido a meio caminho da virada: ' + vAt90); assert(tTurn >= 0.25 && tTurn < 1.6, 'tempo da meia-volta: ' + tTurn);
    assert(maxV <= (sprint ? 9 : 4.8) + 1e-6, 'passou da velocidade desejada');
  }
  ok('pivô 180°: freia (derrapada), gira em >= 0,25 s, passa a 90° bem mais lento e volta a acelerar');
}
function finiteN(x) { return Number.isFinite(x); }
{ // soltar a corrida: freada (stopT), desacelera até parar sem velocidade negativa; parado total parte do zero
  const st = mk({ mv: 9, vz: 9 }), I = {}, c = ctxOf({ sp: 9, sprint: true }), dt = 1 / 60; let stopSeen = 0, t = 0;
  for (; t < 3 && st.mv > 0; t += dt) { frame(st, I, dt, c, 0, 0); stopSeen = Math.max(stopSeen, st.stopT); assert(st.mv >= 0); }
  assert(stopSeen > 0.4, 'sem stopT'); assert(st.mv < 1e-6 && t > 0.5 && t < 1.4, 'tempo de parada ' + t);
  ok('soltar a corrida: freada em ' + t.toFixed(2) + ' s, stopT ativo');
}
{ // massa só na velocidade: arrancada de 0 a 4,8 m/s leva tempo (não instantânea) e a direção continua imediata
  const st = mk(), I = {}, c = ctxOf(), dt = 1 / 60; let t = 0; while (st.mv < 4.79 && t < 5) { frame(st, I, dt, c, 1, 0); t += dt; }
  assert(t > 0.45 && t < 1.2, 'arrancada em ' + t); ok('arrancada com massa: 0 -> 4,8 m/s em ' + t.toFixed(2) + ' s');
}
{ // estados: atordoado zera a velocidade; mirando e no ar seguem a entrada e o corpo gira para a câmera / velocidade
  const st = mk({ mv: 5, vz: 5 }), I = {}; frame(st, I, 1 / 60, ctxOf({ stunned: true }), 0, 0); assert(st.mv === 0 && st.vx === 0 && st.vz === 0);
  const a = mk(), c = ctxOf({ aiming: true, sp: 2.7, camA: 1 }); for (let i = 0; i < 90; i++) frame(a, I, 1 / 60, c, 1, 0, 1);
  assert(Math.abs(wrapd(a.h - 1)) < 0.02 && Math.abs(a.mv - 2.7) < 0.05, 'mira: ' + a.h + ' ' + a.mv);
  const b = mk({ vz: 3, mv: 3 }), cb = ctxOf({ air: true, sp: 4.8 }); for (let i = 0; i < 30; i++) frame(b, I, 1 / 60, cb, 0, -1, 0);
  assert(b.vx > 1 && b.vx < 4.8, 'no ar a velocidade segue devagar: ' + b.vx);
  ok('atordoado, mirando e no ar');
}

/* ---------- B) independência de FPS ---------- */
{
  const ref = run(144, 6, SCRIPT).out; let path = 0; for (let i = 1; i < ref.length; i++) path += Math.hypot(ref[i][0] - ref[i - 1][0], ref[i][1] - ref[i - 1][1]);
  assert(path > 20, 'roteiro curto demais: ' + path);
  let worst = 0;
  for (const fps of [30, 60]) { const o = run(fps, 6, SCRIPT).out; assert.strictEqual(o.length, ref.length); for (let i = 0; i < o.length; i++) { worst = Math.max(worst, Math.hypot(o[i][0] - ref[i][0], o[i][1] - ref[i][1]) / path); assert(Math.abs(L.wrap(o[i][3] - ref[i][3])) < 0.05, 'heading difere a ' + fps + ' fps'); } }
  assert(worst < 0.02, 'deriva de trajetória ' + (worst * 100).toFixed(3) + '%'); ok('30/60/144 fps: deriva máxima ' + (worst * 100).toFixed(4) + '% do percurso (' + path.toFixed(0) + ' m)');
  const r = run(20, 6, SCRIPT, st => finite(st)); assert(Math.abs(r.st.x - run(144, 6, SCRIPT).st.x) / path < 0.06);
  const big = mk(), I = {}; for (let i = 0; i < 100; i++) { frame(big, I, 0.05, ctxOf({ sp: 9, sprint: true }), 1, i % 20 < 10 ? 0 : 1); finite(big); }
  ok('dt de 50 ms: sem NaN e trajetória próxima (< 6%)');
}

/* ---------- C) pose: stride matching e blend space ---------- */
const UN = L.GAITS.unarmed, info = n => L.clipInfo(n);
const sumPhase = (a, b) => { let d = b - a; if (d < -0.5) d += 1; return d; };
{ // velocidade constante: o clipe implica o mesmo deslocamento que o corpo faz (sliding estimado por passo = meio ciclo)
  let worstMean = 0, worst = 0, cases = 0;
  for (const fps of [30, 60, 144]) for (let v = 0.7; v <= 12; v += 0.05) {
    const st = mk(), dt = 1 / fps; let err = 0, step = 0; const slides = [];
    for (let f = 0; f < fps * 3; f++) {
      const ph0 = st.sph, p = L.pose(st, UN, v, v * dt, dt, false); if (!p.move) continue;
      const implied = p.rate * dt / info(p.clip).dur * p.stride; err += v * dt - implied; step += sumPhase(ph0, p.phase);
      if (step >= 0.5) { slides.push(Math.abs(err)); err = 0; step -= 0.5; }
    }
    const mean = slides.reduce((a, b) => a + b, 0) / slides.length; worstMean = Math.max(worstMean, mean); worst = Math.max(worst, ...slides); cases++;
  }
  assert(worstMean <= 0.02 && worst <= 0.05, 'sliding médio ' + worstMean + ' máx ' + worst);
  ok('stride matching em velocidade constante (' + cases + ' casos): sliding médio/máx ' + (worstMean * 100).toFixed(2) + '/' + (worst * 100).toFixed(2) + ' cm por passo');
}
{ // antes x depois: o esquema antigo (limiares 0,5/2,8/6,5 e divisores fixos 1,8/4,8/7,5 com clamp) com as velocidades REAIS dos clipes
  const old = v => { const [c, d, k] = v > 6.5 ? ['sprint_civi', 7.5, [0.6, 1.5]] : v > 2.8 ? ['run_player', 4.8, [0.6, 1.5]] : ['WALK_player', 1.8, [0.6, 1.6]], i = info(c), rate = Math.min(k[1], Math.max(k[0], v / d)), implied = rate * i.speed; return Math.abs(v - implied) * i.dur / rate / 2; };
  let s = 0, n = 0, mx = 0; for (let v = 0.7; v <= 11; v += 0.05) { const e = old(v); s += e; n++; mx = Math.max(mx, e); }
  assert(s / n > 0.1, 'o esquema antigo deveria deslizar bem mais que 2 cm'); console.log('info: esquema ANTIGO (referência) deslizava em média ' + (s / n * 100).toFixed(1) + ' cm e até ' + (mx * 100).toFixed(1) + ' cm por passo');
}
{ // trajetória real do roteiro (arrancadas, curvas, paradas, 30/60/144 fps): sliding por passo com a velocidade variando
  for (const fps of [30, 60, 144]) {
    const slides = []; let err = 0, step = 0, mv = false;
    run(fps, 6, SCRIPT, (st, I, c, dt) => {
      const dist = Math.hypot(st.dX, st.dZ), ph0 = st.sph, p = L.pose(st, UN, st.mv, dist, dt, false);
      if (!p.move) { err = 0; step = 0; return; }
      err += dist - p.rate * dt / info(p.clip).dur * p.stride; step += sumPhase(ph0, p.phase); if (step >= 0.5) { slides.push(Math.abs(err)); err = 0; step -= 0.5; }
    });
    const mean = slides.reduce((a, b) => a + b, 0) / slides.length, mx = Math.max(...slides);
    assert(slides.length > 8 && mean <= 0.02 && mx <= 0.05, fps + ' fps: sliding médio ' + mean + ' máx ' + mx); ok(fps + ' fps no roteiro (' + slides.length + ' passos): sliding médio ' + (mean * 100).toFixed(2) + ' cm, máx ' + (mx * 100).toFixed(2) + ' cm');
  }
}
{ // blend space contínuo: peso e passada variam suavemente; trocar o clipe principal ocorre com peso 1 -> 0 e a mesma pose (mesma fase no mesmo clipe)
  const st = mk(), dt = 1 / 60; let prevW = null, prevS = null, prevClip = null, switches = 0;
  for (let v = 0.7; v <= 11; v += 0.005) {
    const s0 = st.sph, p = L.pose(st, UN, v, 0, dt, false); st.sph = s0;                                       // dist 0: só avalia o blend, sem avançar a fase
    const wEff = p.clip === UN[0] ? p.w : p.clip === UN[1] ? 1 + p.w : 2 + p.w;                                // peso efetivo ao longo da cadeia
    if (prevW !== null) { assert(Math.abs(wEff - prevW) < 0.02, 'peso salta em v=' + v + ': ' + prevW + ' -> ' + wEff); assert(Math.abs(p.stride - prevS) < 0.05, 'passada salta em v=' + v); }
    if (prevClip && prevClip !== p.clip) { switches++; const a = info(prevClip), b = info(p.clip); assert(Math.abs(wEff - prevW) < 0.02); assert(a && b); }
    prevW = wEff; prevS = p.stride; prevClip = p.clip;
  }
  assert.strictEqual(switches, 2, 'troca de clipe principal: ' + switches);
  // mesma pose no ponto de troca: tempo do clipe misturado (antes) = tempo do principal (depois), mesma fase da passada
  for (const [lo, hi, vNode] of [[UN[0], UN[1], info(UN[1]).speed], [UN[1], UN[2], info(UN[2]).speed]]) {
    for (const ph of [0, 0.13, 0.5, 0.77]) {
      const s1 = mk({ sph: ph, moving: true }), s2 = mk({ sph: ph, moving: true }), a = L.pose(s1, UN, vNode - 1e-6, 0, dt, false), tA = Object.assign({}, a), b = L.pose(s2, UN, vNode + 1e-6, 0, dt, false);
      assert.strictEqual(tA.clip, lo); assert.strictEqual(b.clip, hi); assert(tA.w > 0.999 && tA.mix === hi);
      const dHi = info(hi).dur, tm = ((((tA.t0 / info(lo).dur) + tA.mixOff) % 1 + 1) % 1) * dHi; assert(Math.abs(tm - b.t0) < 1e-3 || Math.abs(Math.abs(tm - b.t0) - dHi) < 1e-3, 'fase do mix difere do principal: ' + tm + ' x ' + b.t0);
    }
  }
  ok('blend space 1D contínuo (peso, passada) e troca de clipe com pose idêntica (fase alinhada, salto 0)');
}
{ // histerese parado <-> andando e início do ciclo
  const st = mk(), dt = 1 / 60; let flips = 0, last = false;
  for (let i = 0; i < 400; i++) { const v = 0.5 + 0.08 * Math.sin(i * 0.2), p = L.pose(st, UN, v, v * dt, dt, false); if (p.move !== last) flips++; last = p.move; }
  assert(flips <= 1, 'histerese: ' + flips + ' trocas'); assert(!L.pose(mk(), UN, 0.3, 0.005, dt, false).move && L.pose(mk(), UN, 0.8, 0.01, dt, false).move);
  ok('histerese 0,4/0,6 m/s evita piscar entre parado e andando');
}
{ // rate para taxas fora do normal: continua dentro dos limites e usa a velocidade real do clipe (não 1,8/4,8/7,5)
  const st = mk(), dt = 1 / 60, w = info(UN[0]).speed, r = info(UN[1]).speed, s = info(UN[2]).speed;
  assert(w > 1 && r > w && s > r);
  const p = L.pose(st, UN, r, r * dt, dt, false); assert(p.clip === UN[1] && Math.abs(p.rate - 1) < 1e-6, 'rate no nó de corrida: ' + p.rate);
  const q = L.pose(mk(), UN, 15, 15 * dt, dt, false); assert(q.clip === UN[2] && q.rate > 1.5 && q.rate <= 2.2, 'rate acima do sprint: ' + q.rate);
  ok('taxa = velocidade real / velocidade do clipe (nós: ' + [w, r, s].map(x => x.toFixed(2)).join(' / ') + ' m/s)');
}

{ // stride/distance matching pelo PÉ do clipe (perfil injetado em st.profiles): a fase anda dFase = distância / P(fase), com janela curta de mistura entre gaits e warp só encurtando
  const mkP = (mean, ripple) => { const N = 96, PR = new Float32Array(N), PH = new Float32Array(N); for (let k = 0; k < N; k++) PR[k] = mean * (1 + ripple * Math.sin(2 * Math.PI * k / N)); const at = A => ph => { const u = (ph - Math.floor(ph)) * N, i = Math.floor(u), f = u - i; return A[i % N] * (1 - f) + A[(i + 1) % N] * f; }; const aR = at(PR); return { n: N, mean, mR: mean, mH: 0, at: (ph, k) => (k === undefined ? 1 : k) * aR(ph) }; };
  L.CFG.WARP_MAX = 0.18; const profiles = { [UN[0]]: mkP(1.9, 0.15), [UN[1]]: mkP(2.85, 0.15), [UN[2]]: mkP(4.66, 0.1) };
  let worst = 0, cases = 0, wMax = 0;
  for (const fps of [30, 60, 144]) for (let v = 0.8; v <= 11; v += 0.1) {
    const st = mk({ profiles }), dt = 1 / fps; let err = 0, tot = 0;
    for (let f = 0; f < fps * 2; f++) {                                                 // o pé do clipe (recuo = P(fase) * dFase/dt * warp) tem que andar com o corpo
      const was = st.moving, ph0 = st.sph, p = L.pose(st, UN, v, v * dt, dt, false); if (!p.move || !was) continue;      // 1o quadro: a fase é reiniciada (saindo do parado)
      assert(p.warp >= 1 - L.CFG.WARP_MAX - 1e-9 && p.warp <= 1 + L.CFG.WARP_UP + 1e-9, 'warp fora do limite ' + p.warp); wMax = Math.max(wMax, 1 - p.warp);
      let d = sumPhase(ph0, p.phase); const pr = profiles[p.clip]; const phm = ph0 + d / 2, a = p.mix ? profiles[p.mix] : null;
      const S1 = a ? (1 - p.w) * pr.at(phm + info(p.clip).pk, p.warp) + p.w * a.at(phm + info(p.mix).pk, p.warp) : pr.at(phm + info(p.clip).pk, p.warp);
      err += Math.abs(d * S1 - v * dt); tot += v * dt;
    }
    worst = Math.max(worst, err / tot); cases++;
  }
  assert(worst < 0.03, 'o pé do clipe não acompanha o corpo: erro relativo ' + worst);
  ok('distance matching pelo pé (' + cases + ' casos, 30/60/144 fps): erro relativo máx de deslocamento do pé ' + (worst * 100).toFixed(2) + '%, warp máx de encurtamento ' + (wMax * 100).toFixed(0) + '%');
  // janela de mistura (opcional, CFG.BLEND_WIN): contínua, uma troca de principal por par, e fora dela clipe puro
  L.CFG.BLEND_WIN = true;
  const st = mk({ profiles }), dt = 1 / 60; let prevW = null, sw = 0, prevClip = null, pure = 0, tot = 0;
  for (let v = 0.7; v <= 11; v += 0.005) { const s0 = st.sph; const p = L.pose(st, UN, v, 0, dt, false); st.sph = s0; const wEff = p.clip === UN[0] ? p.w : p.clip === UN[1] ? 1 + p.w : 2 + p.w; if (prevW !== null) assert(Math.abs(wEff - prevW) < 0.03, 'peso salta em v=' + v); if (prevClip && prevClip !== p.clip) sw++; prevW = wEff; prevClip = p.clip; tot++; if (!p.mix || p.w < 1e-6) pure++; }
  assert.strictEqual(sw, 2); assert(pure / tot > 0.85, 'a janela de mistura devia ser curta: clipe puro em ' + pure / tot);
  L.CFG.BLEND_WIN = false; L.CFG.WARP_MAX = 0; ok('mistura entre gaits só numa janela curta (clipe puro em ' + (pure / tot * 100).toFixed(0) + '% das velocidades), peso contínuo, 2 trocas de clipe principal');
}

/* ---------- D) trajetória prevista ---------- */
{
  const st = mk({ x: 3, z: 4 }), I = {}, c = ctxOf({ sp: 4.8, camA: 0 }); L.intent(I, 1, 0, 0);
  const snap = JSON.stringify(st), pr = L.predict(st, I, c, null, st.x, st.z); assert.strictEqual(JSON.stringify(st), snap, 'predict alterou o estado');
  assert.strictEqual(pr.length, L.CFG.PREDICT.length); for (let i = 1; i < pr.length; i++) assert(pr[i].z > pr[i - 1].z && pr[i].t > pr[i - 1].t);
  const sim = mk({ x: 3, z: 4 }); for (let i = 0; i < 60; i++) frame(sim, I, 1 / 60, c, 1, 0, 0);
  const at1 = pr[pr.length - 1]; assert(Math.abs(at1.z - sim.z) < 0.01 * (sim.z - 4) && Math.abs(at1.x - sim.x) < 1e-6, 'predição: ' + at1.z + ' x ' + sim.z);
  assert(pr === L.predict(st, I, c, pr, st.x, st.z), 'reutiliza o array de saída');
  ok('trajetória prevista (' + pr.length + ' pontos até ' + at1.t + ' s) bate com a simulação e não altera o estado');
}

/* ---------- E) AnimPlayer: blend de dois clipes na mesma fase (anim.js com clipes sintéticos) ---------- */
{
  const ctx = vm.createContext({ console }); ctx.globalThis = ctx; ctx.self = ctx;
  vm.runInContext(fs.readFileSync(path.join(PROJ, 'vendor', 'three.min.js'), 'utf8'), ctx, { filename: 'three.min.js' });
  vm.runInContext('const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;', ctx);
  vm.runInContext(fs.readFileSync(path.join(PROJ, 'js', 'entities', 'anim.js'), 'utf8'), ctx, { filename: 'anim.js' });
  vm.runInContext(`
    const mkClip = (dur, ax) => { const n = 9, times = [], quats = []; for (let i = 0; i < n; i++) { const t = dur * i / (n - 1), a = ax * Math.sin(2 * Math.PI * t / dur) * 0.5; times.push(t); quats.push(Math.sin(a), 0, 0, Math.cos(a)); } return { duration: dur, nodes: [{ bone: 41, frames: n, times, quats, trans: null }] }; };
    ifpReady.t = { anims: { ca: mkClip(1, 1), cb: mkClip(0.5, 2) } };
    const bone = new THREE.Bone(), actor = { bones: [bone], info: [{ id: 41 }] }, ap = new AnimPlayer(actor);
    globalThis.__t = { ap, bone, sample: (name, t) => { const c = findClip(name), q = new THREE.Quaternion(), s = { q: new THREE.Quaternion(), t: null }; sampleNode(c.nodes[0], t, s); return ifpQuat(s.q, q).clone(); } };`, ctx);
  const T = ctx.__t, ap = T.ap, near = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w))) < 0.01;
  ap.play('ca', { loop: true, fade: 0, start: 0.3 }); ap.speed = 0; ap.setMix('cb', 0.35, 0.2); ap.update(0);
  const qa = T.sample('ca', 0.3), qb = T.sample('cb', (((0.3 / 1 + 0.2) % 1)) * 0.5), want = qa.clone().slerp(qb, 0.35);
  assert(near(T.bone.quaternion, want), 'blend na mesma fase difere do esperado');
  ap.setMix('cb', 0, 0); ap.update(0); assert(near(T.bone.quaternion, qa), 'sem mix volta ao clipe principal');
  ap.setMix('cb', 1, 0); ap.update(0); assert(near(T.bone.quaternion, T.sample('cb', 0.3 * 0.5)), 'mix 1 = segundo clipe');
  ap.speed = 1; ap.play('cb', { loop: true, fade: 0.3 }); assert.strictEqual(ap.mix, null, 'play limpa o mix');
  ok('AnimPlayer: mistura de dois clipes na mesma fase (slerp por peso) e limpeza do mix ao trocar de clipe');
}

/* ---------- F) tabela x clipes reais (só se assets/ existe) ---------- */
{
  const ifp = path.join(PROJ, 'assets', 'anims', 'ped.ifp');
  if (!fs.existsSync(ifp)) console.log('pulado: assets/anims/ped.ifp ausente (a tabela de clipes não foi conferida)');
  else {
    const ctx = vm.createContext({ console }); ctx.globalThis = ctx; ctx.self = ctx;
    vm.runInContext(fs.readFileSync(path.join(PROJ, 'vendor', 'three.min.js'), 'utf8'), ctx, { filename: 'three.min.js' });
    vm.runInContext('const clamp = (v, a, b) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;', ctx);
    vm.runInContext(fs.readFileSync(path.join(PROJ, 'js', 'entities', 'anim.js'), 'utf8'), ctx, { filename: 'anim.js' });
    const b = fs.readFileSync(ifp); ctx.__b = b.buffer.slice(b.byteOffset, b.byteOffset + b.length); vm.runInContext('ifpReady.ped = parseIfp(__b)', ctx);
    vm.runInContext(fs.readFileSync(path.join(PROJ, 'js', 'gameplay', 'locomotion.js'), 'utf8'), ctx, { filename: 'locomotion.js' });
    for (const name of Object.keys(L.TABLE)) {
      const real = vm.runInContext(`Locomotion.clipInfo(${JSON.stringify(name)})`, ctx), t = L.TABLE[name]; assert(real, 'clipe ausente: ' + name);
      assert(Math.abs(real.dur - t.dur) < 0.005 && Math.abs(real.speed - t.speed) / t.speed < 0.01 && Math.abs(real.pk - t.pk) < 0.01, name + ': tabela ' + JSON.stringify(t) + ' x real ' + JSON.stringify(real));
    }
    const sp = n => vm.runInContext(`Locomotion.clipInfo(${JSON.stringify(n)}).speed`, ctx);
    assert(sp('run_player') > 4 && sp('sprint_civi') > sp('run_player'));
    ok('tabela de clipes = clipes reais do ped.ifp (duração, velocidade da raiz e fase da coxa)');
  }
}
console.log('locomoção: todos os testes passaram');
