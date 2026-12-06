/* Teste do núcleo do oceano (js/world/ocean.js) em node puro: vm sem THREE/DOM.  npm run test:ocean */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'ocean.js'), 'utf8');
let falhas = 0, verificacoes = 0;
const ok = (c, msg) => { verificacoes++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const near = (a, b, tol, msg) => ok(Math.abs(a - b) <= tol, msg + ' (' + a + ' vs ' + b + ', tol ' + tol + ')');
function mundo(env) {
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Float32Array, Float64Array, Array, Env: env });
  vm.runInContext(src, ctx, { filename: 'ocean.js' });
  return ctx.Ocean;
}
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const finito = v => Array.isArray(v) ? v.every(finito) : (typeof v === 'number' ? Number.isFinite(v) : v === undefined || v === null || typeof v === 'boolean' || typeof v === 'object');
const todosNumerosFinitos = o => { if (typeof o === 'number') return Number.isFinite(o); if (Array.isArray(o)) return o.every(todosNumerosFinitos); if (o && typeof o === 'object') return Object.values(o).every(todosNumerosFinitos); return true; };
const R = mulberry(7);
const G = 9.81;

/* carrega sem THREE/DOM/Env */
{
  const O = mundo(undefined);
  ok(O && O.version === 1 && O.N === 8, 'Ocean carrega em vm sem THREE (N=8)');
  ok(todosNumerosFinitos(O.sample(10, 20)), 'sample sem Env finito');
}

/* ---- 1. sem NaN/Infinity (vento 0..45 e entradas inválidas) ---- */
{
  const O = mundo(), ventos = [0, .1, 1, 2, 4.5, 7, 10, 15, 22, 30, 45, 1e3, NaN, -5, Infinity];
  let bad = 0;
  for (const U of ventos) for (const dir of [0, 1, -2.5, 3.14159]) {
    O.setWind(U, dir);
    for (let i = 0; i < 60; i++) {
      const s = O.sample((R() - .5) * 8000, (R() - .5) * 8000, R() * 5e4);
      if (!todosNumerosFinitos(s) || !(s.valid)) bad++;
      if (!Number.isFinite(O.foamAt(R() * 100, R() * 100, R() * 100))) bad++;
    }
    if (!todosNumerosFinitos(O.params()) || !O.uniformData(R() * 1e4).every(Number.isFinite)) bad++;
  }
  ok(bad === 0, 'nenhum NaN/Infinity em sample/foam/params/uniformData (' + bad + ')');
  const s = O.sample(NaN, Infinity, NaN);
  ok(todosNumerosFinitos(s), 'sample com NaN/Infinity de entrada devolve número finito');
}

/* ---- 2. Σ|Q k A| < 1 SEMPRE (qualquer vento/semente) ---- */
{
  let max = 0, pior = null;
  for (const seed of [1, 7, 20260605, 99999, -3]) {
    const O = mundo(); O.setSeed(seed);
    for (let U = 0; U <= 60; U += .25) for (const dir of [0, 2]) {
      O.setWind(U, dir);
      const s = O.steepnessSum();
      if (s > max) { max = s; pior = { seed, U }; }
    }
    for (const r of [{ qMax: 50 }, { heightGain: 30 }, { maxSteep: 5 }]) { O.reconfigure(Object.assign({ seed }, r)); O.setWind(25, 1); max = Math.max(max, O.steepnessSum()); }
  }
  ok(max < 1, 'Σ|QkA| < 1 em qualquer vento/semente/ganho (máx ' + max.toFixed(4) + ')');
  ok(max <= .9 + 1e-9, 'Σ|QkA| ≤ sumMax (0,9)');
  const O = mundo(); O.setWind(10, 0); const p = O.params();
  near(p.sumQkA, O.steepnessSum(), 1e-12, 'params().sumQkA == steepnessSum()');
  O.setWind(.4, 0); ok(O.qGlobal < .01, 'vento fraco reduz Q (ondas arredondadas): ' + O.qGlobal);
  O.setWind(12, 0); ok(O.qGlobal > 1, 'vento forte tem pontas (Q>1): ' + O.qGlobal);
}

/* ---- 3. dispersão ω² = g k tanh(k d) ---- */
{
  const O = mundo();
  let maxRel = 0;
  for (const w of O.waves) maxRel = Math.max(maxRel, Math.abs(w.omega * w.omega - G * w.k * Math.tanh(w.k * O.config.dRefM)) / (G * w.k));
  ok(maxRel < 1e-12, 'ω² = g k tanh(k d) em todas as ondas (erro rel ' + maxRel + ')');
  for (const k of [.05, .3, 1.5]) {
    near(O.dispersion(k, 1e4), Math.sqrt(G * k), 1e-9, 'água profunda ω=√(gk) k=' + k);
    near(O.dispersion(k, .01) / (k * Math.sqrt(G * .01)), 1, .01, 'água rasa ω=k√(gd) k=' + k);
    for (const d of [.5, 2, 10, 80]) near(O.dispersion(k, d) ** 2, G * k * Math.tanh(k * d), 1e-9, 'ω² tanh k=' + k + ' d=' + d);
  }
  const lam = O.waves.map(w => w.lambda);
  ok(lam.every((l, i) => i === 0 || l > lam[i - 1]), 'comprimentos crescentes (bandas não se sobrepõem)');
  ok(lam[0] >= 3.4 && lam[0] <= 4.8 && lam[7] >= 100 && lam[7] <= 140, 'faixa de comprimentos ~4–120 m: ' + lam.map(l => l.toFixed(1)).join(','));
  const r = lam.map((l, i) => i ? l / lam[i - 1] : 1).slice(1);
  ok(Math.min(...r) > 1.2, 'razão entre bandas > 1,2 (sem sobreposição)');
}

/* ---- 4. determinismo por semente e mesma entrada -> mesma saída ---- */
{
  const a = mundo(), b = mundo(), c = mundo();
  a.setSeed(555); b.setSeed(555); c.setSeed(556);
  a.setWind(8, .7); b.setWind(8, .7); c.setWind(8, .7);
  ok(JSON.stringify(a.params()) === JSON.stringify(b.params()), 'mesma semente -> params idênticos');
  ok(JSON.stringify(a.params()) !== JSON.stringify(c.params()), 'semente diferente -> params diferentes');
  let igual = true;
  for (let i = 0; i < 100; i++) { const x = (R() - .5) * 3000, z = (R() - .5) * 3000, t = R() * 900; igual = igual && JSON.stringify(a.sample(x, z, t)) === JSON.stringify(b.sample(x, z, t)) && JSON.stringify(a.sample(x, z, t)) === JSON.stringify(a.sample(x, z, t)); }
  ok(igual, 'mesma (x,z,t) -> mesma saída (duas instâncias e repetição)');
  const ua = a.uniformData(12.5), ub = b.uniformData(12.5);
  ok(ua.length === 96 && ua.every((v, i) => v === ub[v === v ? i : 0]), 'uniformData determinístico, 96 floats');
}

/* ---- 5. fase e velocidade de fase c = ω/k; ondas avançam para a direção do vento ---- */
{
  const O = mundo(); O.setWind(9, .6);
  const p = O.params();
  for (let i = 0; i < 8; i++) {
    O.reconfigure({ onlyWave: i }); O.setWind(9, .6);
    const w = O.waves[i], c = w.omega / w.k, d = [w.dirX, w.dirZ];
    for (let n = 0; n < 6; n++) {
      const x = (R() - .5) * 500, z = (R() - .5) * 500, t = R() * 100, dt = .3 + R() * 2;
      const e0 = O.etaAt(x, z, t), e1 = O.etaAt(x + d[0] * c * dt, z + d[1] * c * dt, t + dt);
      near(e0, e1, 1e-9, 'onda ' + i + ' avança com c=ω/k (cristas viajam c·dt na direção D)');
    }
    const c0 = O.etaAt(0, 0, 0), c1 = O.etaAt(0, 0, 1e-3);
    ok(Math.abs(c1 - c0) <= Math.abs(w.omega * 1e-3 * 5) + 1e-9, 'taxa temporal finita');
  }
  O.reconfigure({ onlyWave: -1 }); O.setWind(9, .6);
  // as ondas do mar de vento (as 6 primeiras) se espalham em torno do vento: média ponderada por A² aponta para o vento
  const ws = O.params().waves, wd = [Math.cos(.6), Math.sin(.6)];
  let sx = 0, sz = 0, sw = 0;
  ws.slice(0, 6).forEach(w => { sx += w.dir[0] * w.amp * w.amp; sz += w.dir[1] * w.amp * w.amp; sw += w.amp * w.amp; });
  ok((sx * wd[0] + sz * wd[1]) / sw > .8, 'energia do mar de vento avança para o vento (cos médio ' + ((sx * wd[0] + sz * wd[1]) / sw).toFixed(2) + ')');
  ok(ws.every(w => Math.abs(Math.hypot(w.dir[0], w.dir[1]) - 1) < 1e-12), 'direções unitárias');
  // o vento gira -> a direção média segue
  O.setWind(9, 2.4); const w2 = O.params().waves; let m = 0; w2.slice(0, 6).forEach(w => { m += (w.dir[0] * Math.cos(2.4) + w.dir[1] * Math.sin(2.4)) * w.amp * w.amp; });
  ok(m / sw > .8, 'direção das ondas segue o vento ao girá-lo');
}

/* ---- 6. inversão da posição horizontal converge (< 1 mm) ---- */
{
  const O = mundo();
  let pior = 0, ruim = 0, itMax = 0;
  for (const U of [0, 3, 5, 8, 12, 20, 30]) {
    O.setWind(U, 1.1);
    for (let i = 0; i < 400; i++) {
      const x = (R() - .5) * 4000, z = (R() - .5) * 4000, t = R() * 3000, s = O.sample(x, z, t);
      // checa: x0 + D(x0) == (x,z) usando a função de deslocamento independente
      const d = O.displacementAt(s.x0, s.z0, t), e = Math.hypot(s.x0 + d[0] - x, s.z0 + d[2] - z);
      pior = Math.max(pior, e); if (e > 1e-3) ruim++;
      near(s.heightM, d[1], 1e-12, 'altura == η(x₀)');
    }
  }
  ok(ruim === 0 && pior < 1e-3, 'inversão converge: erro máx ' + (pior * 1000).toFixed(4) + ' mm');
  // com 2 iterações o erro ainda é pequeno (ponto fixo/Newton 2–3 iterações)
  O.setWind(12, 1.1); let p2 = 0;
  for (let i = 0; i < 300; i++) { const x = (R() - .5) * 400, z = (R() - .5) * 400, t = R() * 100, s = O.sample(x, z, t, { maxIterations: 3, tolerance: 1e-12 }); p2 = Math.max(p2, s.invErrM); }
  ok(p2 < 2e-3, 'com 3 iterações o erro é < 2 mm (' + (p2 * 1000).toFixed(3) + ' mm)');
}

/* ---- 7. nível do mar preservado; amplitude cresce com o vento ---- */
{
  const O = mundo();
  const stats = U => {
    O.setWind(U, .3); let s = 0, s2 = 0, sm = 0, n = 6000, mx = 0;
    for (let i = 0; i < n; i++) { const e = O.etaAt((R() - .5) * 6000, (R() - .5) * 6000, R() * 600); s += e; s2 += e * e; mx = Math.max(mx, Math.abs(e)); sm += O.sample((R() - .5) * 6000, (R() - .5) * 6000, R() * 600).heightM; }
    return { mean: s / n, rms: Math.sqrt(s2 / n), meanSample: sm / n, max: mx, varTeor: O.heightVariance() };
  };
  const r = [0, 2, 4.5, 7, 10, 15, 25].map(U => ({ U, ...stats(U) }));
  r.forEach(x => { ok(Math.abs(x.mean) < .03 + .05 * x.rms, 'média de η ≈ 0 em U=' + x.U + ' (' + x.mean.toFixed(4) + ', rms ' + x.rms.toFixed(3) + ')'); ok(Math.abs(x.meanSample) < .06 + .1 * x.rms, 'nível médio de sample() ≈ 0 em U=' + x.U + ' (' + x.meanSample.toFixed(4) + ')'); near(x.rms, Math.sqrt(x.varTeor), .06 * Math.sqrt(x.varTeor) + .01, 'rms medido ≈ √ΣA²/2 em U=' + x.U); });
  ok(r.every((x, i) => i === 0 || x.rms > r[i - 1].rms), 'amplitude (rms) cresce com o vento: ' + r.map(x => x.U + 'm/s=' + x.rms.toFixed(2)).join(' '));
  const hs = U => { O.setWind(U, 0); return 4 * Math.sqrt(O.heightVariance()); };
  ok(hs(4.5) > .25 && hs(4.5) < 1.2 && hs(10) > .8 && hs(10) < 3.5, 'alturas significativas plausíveis: Hs(4,5)=' + hs(4.5).toFixed(2) + ' Hs(10)=' + hs(10).toFixed(2));
  const O2 = mundo(); O2.reconfigure({ flat: true });
  ok(O2.sample(5, 7, 3).heightM === 0 && O2.sample(5, 7, 3).normal[1] === 1, 'flat: água lisa exatamente no nível do mar');
  O2.setSeaLevel(-.5); near(O2.sample(1, 1, 1).heightM, -.5, 1e-12, 'nível do mar configurável');
}

/* ---- 8. água rasa atenua (nada de quebra: só atenuação suave) ---- */
{
  const mk = depth => { const O = mundo(); O.attach({ depthTexAt: () => depth, groundAt: () => -depth }); O.setWind(10, 0); return O; };
  const rms = O => { let s = 0, n = 2000; for (let i = 0; i < n; i++) { const e = O.etaAt((R() - .5) * 2000, (R() - .5) * 2000, R() * 300); s += e * e; } return Math.sqrt(s / n); };
  const [deep, d2, d05, d0] = [mk(60), mk(2), mk(.5), mk(0)].map(rms);
  ok(d05 < deep * .6 && d2 < deep && d0 === 0 && d05 < d2, 'raso atenua: rms 60 m=' + deep.toFixed(3) + ' 2 m=' + d2.toFixed(3) + ' 0,5 m=' + d05.toFixed(3) + ' 0 m=' + d0);
  const O = mundo(); let prev = 1e9, mono = true;
  for (let d = 12; d >= 0; d -= .5) { O.attach({ depthTexAt: () => d, groundAt: () => -d }); let s = 0; for (let i = 0; i < 400; i++) { const e = O.etaAt(i * 3.7, i * 1.9, 5); s += e * e; } const v = Math.sqrt(s / 400); if (v > prev * 1.35 + .02) mono = false; prev = v; }
  ok(mono, 'amplitude varia continuamente com a profundidade (sem saltos)');
  // altura da onda em água rasa nunca excede ~0,6 d
  const Os = mundo(); Os.attach({ depthTexAt: () => .5, groundAt: () => -.5 }); Os.setWind(25, 0);
  let m = 0; for (let i = 0; i < 2000; i++) m = Math.max(m, Math.abs(Os.etaAt((R() - .5) * 900, (R() - .5) * 900, R() * 90))); ok(m < .5, 'em 0,5 m de profundidade a onda < 0,5 m (' + m.toFixed(3) + ')');
}

/* ---- 9. normal unitária e WaterSample consistente ---- */
{
  const O = mundo();
  // mundo de teste: ilha circular em (0,0) raio 100 m; mar ao redor; lago a 300 m
  const ground = (x, z) => Math.hypot(x, z) < 100 ? 2 : Math.hypot(x - 300, z) < 40 ? -3 : -Math.min(20, Math.max(0, Math.hypot(x, z) - 100) * .1);
  O.attach({ groundAt: ground, depthTexAt: (x, z) => -ground(x, z), gainAt: (x, z) => Math.hypot(x - 300, z) < 40 ? .14 : 1, bodyAt: (x, z) => ground(x, z) >= 0 ? 0 : Math.hypot(x - 300, z) < 40 ? 2 : 1 });
  let bad = 0, n = 0, lagoRms = 0, marRms = 0, nl = 0, nm = 0;
  for (let i = 0; i < 4000; i++) {
    const x = (R() - .5) * 700, z = (R() - .5) * 700, t = R() * 1000, s = O.sample(x, z, t);
    n++;
    const need = ['valid', 'bodyId', 'heightM', 'depthM', 'normal', 'flowMps', 'waveVelocityMps', 'densityKgM3', 'timestamp', 'quality'];
    if (!need.every(k => k in s)) bad++;
    if (!(s.depthM >= 0) || ![0, 1, 2, 3, 4].includes(s.bodyId) || s.timestamp !== t || !(s.quality >= 0 && s.quality <= 1)) bad++;
    if (Math.abs(Math.hypot(...s.normal) - 1) > 1e-9 || !(s.normal[1] > 0)) bad++;
    if (s.valid !== (ground(x, z) < 0)) bad++;
    if (!s.valid && (s.depthM !== 0 || s.bodyId !== 0)) bad++;
    if (s.valid) { if (s.densityKgM3 < 990 || s.densityKgM3 > 1040) bad++; if (s.bodyId === 2) { lagoRms += (s.heightM) ** 2; nl++; } if (s.bodyId === 1 && Math.hypot(x, z) > 150) { marRms += s.heightM ** 2; nm++; } }
  }
  ok(bad === 0, 'WaterSample consistente em ' + n + ' amostras (' + bad + ' falhas)');
  ok(nl > 20 && nm > 500 && Math.sqrt(lagoRms / nl) < .35 * Math.sqrt(marRms / nm), 'lago só com ondulação baixa vs mar: rms lago ' + Math.sqrt(lagoRms / nl).toFixed(3) + ' mar ' + Math.sqrt(marRms / nm).toFixed(3));
  ok(O.sample(300, 0, 5).densityKgM3 === 1000 && O.sample(200, 200, 5).densityKgM3 === 1025, 'densidade por corpo (lago 1000, mar 1025)');
  ok(O.sample(0, 0, 3).valid === false && O.sample(0, 0, 3).heightM === 0, 'terra: valid=false, altura = nível do mar');
  const j = [0, 1].map(() => 0); // normal em onda plana
  const N2 = mundo(); N2.reconfigure({ flat: true }); ok(N2.sample(3, 4, 1).normal.join() === '0,1,0', 'normal da água lisa = (0,1,0)');
  // rio: fluxo
  const Ov = mundo(); Ov.attach({ groundAt: () => -2, depthTexAt: () => 2, gainAt: () => .08, bodyAt: () => 4 });
  ok(Math.hypot(...Ov.sample(0, 0, 1).flowMps) > .3, 'rio tem fluxo (flowMps)');
}

/* ---- 10. espuma por compressão ---- */
{
  const O = mundo(); O.setWind(14, 0);
  let fmax = 0, fmin = 1, n = 0, sum = 0, cristaMed = 0, valeMed = 0, nc = 0, nv = 0;
  for (let i = 0; i < 4000; i++) {
    const x = (R() - .5) * 600, z = (R() - .5) * 600, f = O.foamAt(x, z, 20), e = O.etaAt(x, z, 20);
    fmax = Math.max(fmax, f); fmin = Math.min(fmin, f); sum += f; n++;
    if (e > .6 * 4 * Math.sqrt(O.heightVariance()) / 2) { cristaMed += f; nc++; } else if (e < 0) { valeMed += f; nv++; }
  }
  ok(fmin >= 0 && fmax <= 1, 'espuma em [0,1]');
  ok(sum / n > .002 && sum / n < .6, 'espuma presente mas não cobre tudo no vento forte (média ' + (sum / n).toFixed(3) + ')');
  ok(nc > 20 && cristaMed / nc > 2 * valeMed / Math.max(nv, 1), 'espuma concentrada em cristas (' + (cristaMed / Math.max(nc, 1)).toFixed(3) + ') vs vales (' + (valeMed / Math.max(nv, 1)).toFixed(3) + ')');
  O.setWind(1, 0); let s1 = 0; for (let i = 0; i < 1500; i++) s1 += O.foamAt((R() - .5) * 600, (R() - .5) * 600, 20);
  ok(s1 / 1500 < sum / n, 'vento fraco: menos espuma');
  O.setWind(0, 0); let s0 = 0; for (let i = 0; i < 1500; i++) s0 += O.foamAt((R() - .5) * 600, (R() - .5) * 600, 20); ok(s0 / 1500 < .01, 'sem vento: praticamente sem espuma (' + (s0 / 1500).toFixed(4) + ')');
}

/* ---- 11. flutuação em água plana, arrasto, energia ---- */
{
  const O = mundo(); O.reconfigure({ flat: true });
  const rho = 1025, boxA = 4, boxH = 1, V = boxA * boxH;                     // caixa 2x2 m x 1 m
  const corpo = (y, vy, vol, h) => ({ cg: [0, y, 0], t: 0, points: [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => ({ x, y, z, vx: 0, vy, vz: 0, volume: vol / 4, height: h, area: boxA / 4, cd: 1.1 })) });
  const sim = (densidade, y0, vy0, T = 40) => {
    const m = densidade * V, dt = 1 / 240; let y = y0, vy = vy0;
    for (let t = 0; t < T; t += dt) {
      const b = corpo(y, vy, V, boxH), r = O.buoyancy(b, 0);
      const a = r.force[1] / m - G - 2 * .3 * 4.5 * vy;                      // a gravidade entra UMA vez (aqui, no integrador); amortecimento extra de integrador (ζ≈0,3)
      vy += a * dt; y += vy * dt; if (y < -50) break;
    }
    const r = O.buoyancy(corpo(y, vy, V, boxH), 0);
    return { y, vy, vsub: r.submergedVolume };
  };
  // equilíbrio: V_sub = m/ρ
  const dens = 600, esp = sim(dens, .8, 0);
  near(esp.vsub, dens * V / rho, 0.02, 'equilíbrio: V_sub = m/ρ (' + esp.vsub.toFixed(4) + ' vs ' + (dens * V / rho).toFixed(4) + ')');
  near(esp.y, 0 + boxH / 2 - dens / rho * boxH, .02, 'altura de equilíbrio = calado correto');
  ok(Math.abs(esp.vy) < .01, 'repouso (v≈0)');
  // estabilidade: perturbações de ± voltam
  for (const dy of [-.35, .35]) { const e2 = sim(dens, esp.y + dy, 0, 60); near(e2.y, esp.y, .02, 'equilíbrio ESTÁVEL após perturbação ' + dy); }
  // sem arrasto não há amortecimento artificial (só do arrasto físico): com Cd=0 oscila em torno do equilíbrio sem ganhar energia
  const E = (y, vy) => .5 * dens * V * vy * vy + dens * V * G * y - rho * G * Math.min(dens * V / rho, 0) * 0;
  // mais denso que a água afunda
  const af = sim(1300, .5, 0, 12); ok(af.y < -5 && af.vy < -.5 && af.vsub < 1300 * V / rho, 'densidade > ρ afunda (y=' + af.y.toFixed(1) + ')');
  // submersão total nunca passa do volume
  const tot = O.buoyancy(corpo(-5, 0, V, boxH), 0); near(tot.submergedVolume, V, 1e-9, 'totalmente submerso: V_sub = V'); near(tot.force[1], rho * G * V, 1e-6, 'F_b = ρ g V');
  const none = O.buoyancy(corpo(5, 0, V, boxH), 0); ok(none.submergedVolume === 0 && none.force[1] === 0, 'fora d\'água: sem empuxo');
  // soma de volumes ≤ volume do corpo
  for (let i = 0; i < 100; i++) { const vol = .5 + R() * 5, y = (R() - .6) * 3, r = O.buoyancy(corpo(y, 0, vol, 1 + R()), 0); ok(r.submergedVolume <= vol + 1e-12, 'Σ V_sub ≤ volume'); }
  // arrasto: opõe-se à velocidade relativa e não gera energia (água parada)
  let opõe = true, energia = true;
  for (let i = 0; i < 200; i++) {
    const v = [(R() - .5) * 20, (R() - .5) * 8, (R() - .5) * 20];
    const b = { cg: [0, -3, 0], points: [{ x: 1, y: -3, z: 2, vx: v[0], vy: v[1], vz: v[2], volume: 0, height: 1, area: 1.5, cd: .9 }] };
    const r = O.buoyancy(b, 0), f = r.force, fl = O.sample(1, 2, 0).flowMps, vr = [v[0] - fl[0], v[1], v[2] - fl[1]];
    const d = f[0] * vr[0] + f[1] * vr[1] + f[2] * vr[2];
    if (!(d <= 1e-9) || !(r.dragPowerW <= 1e-9)) opõe = false; if (!(r.dragPowerW <= 1e-9)) energia = false;
    const sp = Math.hypot(...vr), esperado = .5 * 1025 * .9 * 1.5 * sp;
    if (sp > .1 && Math.abs(Math.hypot(...f) - esperado * sp) > 1e-6 * esperado * sp) opõe = false;
    const cosv = d / (Math.hypot(...f) * sp + 1e-30); if (sp > .1 && cosv > -.999999) opõe = false;
  }
  ok(opõe, 'F_d = −½ρ C_d A |v| v: oposta à velocidade e com o módulo correto');
  ok(energia, 'arrasto nunca gera energia (F·v_rel ≤ 0)');
  // velocidade relativa: corpo na corrente tem arrasto zero quando acompanha a água
  const Orio = mundo(); Orio.reconfigure({ flat: true }); Orio.attach({ groundAt: () => -4, depthTexAt: () => 4, gainAt: () => 0, bodyAt: () => 4 });
  const fl = Orio.sample(0, 0, 0).flowMps;
  const rb = Orio.buoyancy({ cg: [0, -1, 0], points: [{ x: 0, y: -1, z: 0, vx: fl[0], vy: 0, vz: fl[1], volume: 0, height: 1, area: 2, cd: 1 }] }, 0);
  ok(Math.hypot(...rb.force) < 1e-9, 'v_rel = v_corpo − v_água: acompanhando a corrente não há arrasto');
  // torque: empuxo deslocado do cg gera torque r×F
  const tq = O.buoyancy({ cg: [0, 0, 0], points: [{ x: 2, y: -1, z: 0, vx: 0, vy: 0, vz: 0, volume: 1, height: 1, area: 0, cd: 0 }] }, 0);
  ok(tq.torque[2] > 0 && Math.abs(tq.torque[2] - 2 * rho * G) < 1e-6 && tq.torque[0] === 0, 'torque = r × F em torno do cg');
  // com ondas: a força de empuxo acompanha a superfície (corpo preso na altura de repouso sente força maior sob a crista)
  const Ow = mundo(); Ow.setWind(12, 0); let acima = 0, abaixo = 0;
  for (let i = 0; i < 300; i++) { const x = (R() - .5) * 400, z = (R() - .5) * 400, t = R() * 50, s = Ow.sample(x, z, t); const r = Ow.buoyancy({ cg: [x, 0, z], points: [{ x, y: 0, z, vx: 0, vy: 0, vz: 0, volume: 1, height: 2, area: 0, cd: 0 }] }, t); if (s.heightM > .3) acima += r.force[1]; if (s.heightM < -.3) abaixo += r.force[1]; }
  ok(acima > abaixo, 'com ondas: mais empuxo sob a crista que no cavado');
}

/* ---- 12. contrato com Env (relógio) e GLSL ---- */
{
  const env = { t: 0 }, O = mundo(env);
  O.setWind(8, .2);
  env.t = 12.5; const a = O.sample(10, 20), b = O.sample(10, 20, 12.5);
  ok(JSON.stringify(a) === JSON.stringify(b), 'sem t explícito usa Env.t');
  env.t = 13; ok(O.sample(10, 20).heightM !== a.heightM, 'avançar Env.t move a onda; pausar (Env.t fixo) a congela');
  const u = O.uniformData(12.5), p = O.params();
  ok(u.length === 96 && u.every(Number.isFinite), 'uniformData: 96 floats finitos');
  let igual = true;
  for (let i = 0; i < 8; i++) {
    const w = p.waves[i], o = i * 12;
    igual = igual && Math.abs(u[o] - w.dir[0]) < 1e-6 && Math.abs(u[o + 2] - w.k) < 1e-6 * w.k + 1e-7 && Math.abs(u[o + 3] - w.amp) < 1e-6 && Math.abs(u[o + 4] - w.q) < 1e-6 && Math.abs(u[o + 6] - w.lambda) < 1e-4 && Math.abs(u[o + 8] - w.omega) < 1e-6 && Math.abs(u[o + 5] - O.phaseOf(i, 12.5)) < 1e-5;
  }
  ok(igual, 'uniformData == params() (os mesmos números vão ao shader)');
  const g = O.glsl();
  ok(/oceanEval/.test(g) && /oceanFoam/.test(g) && /oceanNormal/.test(g) && /OCEAN_N 8/.test(g) && !/NaN|undefined|Infinity/.test(g), 'GLSL gerado sem lixo');
  // fase em precisão dupla: t enorme (horas) ainda dá fase em [0, 2π)
  ok(O.uniformData(1e6).filter((v, i) => i % 12 === 5).every(v => v >= 0 && v < 2 * Math.PI + 1e-6), 'fase reduzida a [0,2π) mesmo com t = 1e6 s');
}

console.log(falhas ? 'TEST-OCEAN FALHOU (' + falhas + ' de ' + verificacoes + ')' : 'TEST-OCEAN OK (' + verificacoes + ' verificações)');
process.exit(falhas ? 1 : 0);
