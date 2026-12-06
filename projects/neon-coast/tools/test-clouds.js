/* Teste do núcleo das nuvens (js/world/clouds.js) em node puro: vm com stubs mínimos (climaMapa, hour) e o Env real (environment.js).
   Cobre: sem NaN/Infinity, densidade >=0 e finita dentro e fora da camada, determinismo por semente, advecção coerente (e a MESMA de Env.cloudDrift),
   transmittance em [0,1] e monótona com a profundidade, cobertura 0 => sem nuvem / 1 => céu coberto, sombra em [0,1], transição de perfil contínua,
   tipos com perfis verticais distintos, contrato weatherAt consistente com Env.sample, textura periódica e GLSL gerado sem lixo. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..', 'js', 'world');
const srcEnv = fs.readFileSync(path.join(dir, 'environment.js'), 'utf8');
const srcClouds = fs.readFileSync(path.join(dir, 'clouds.js'), 'utf8');

let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const near = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

function mundo(clima) {
  const climaMapa = Object.assign({ modo: 'auto', estado: 'sol', intensidade: 0, umidadeSolo: 0, frente: 4500, origemFrente: { x: 0, y: 0 }, neblina: { densidade: 0 }, selecionar() { return true; } }, clima || {});
  const ctx = vm.createContext({ climaMapa, hour: 13.5, Math, Number, Object, String, JSON, console });
  vm.runInContext(srcEnv, ctx, { filename: 'environment.js' });
  vm.runInContext(srcClouds, ctx, { filename: 'clouds.js' });
  return { ctx, climaMapa, Env: ctx.Env, C: ctx.Clouds };
}
const CALMO = { fair: .3, ci: 0, rain: 0, frente: 4500, ox: 0, oz: 0, storming: 0, sun: [.3, .8, .2], drift: { x: 0, z: 0 }, driftT: 0, vel: { x: -8.75, z: -3.75 } };
const grade = (n, passo, x0, z0) => { const p = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) p.push([x0 + i * passo, z0 + j * passo]); return p; };

/* ---------- carga sem THREE/DOM e tempo de geração do ruído ---------- */
let t0 = Date.now();
const { C, Env, ctx } = mundo();
C.noise();
const msRuido = Date.now() - t0;
ok(C && C.version === 1, 'Clouds.version===1');
ok(msRuido < 2500, 'geração do ruído 64³ em tempo razoável: ' + msRuido + ' ms');

/* ---------- textura: periódica, estatística razoável, canais finitos ---------- */
{
  const n = C.noise(), d = n.data;
  ok(d.length === 64 * 64 * 64 * 4, 'textura 64³ RGBA8');
  let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; s /= d.length / 4 * 255;
  ok(s > .4 && s < .6, 'forma (R) equalizada, média ~.5: ' + s.toFixed(3));
  for (const ch of [0, 1, 2, 3]) for (const [u, v, w] of [[.13, .27, .71], [.5, .9, .05], [.99, .01, .5]]) {
    ok(near(C.tex(ch, u, v, w), C.tex(ch, u + 1, v - 1, w + 3), 1e-9), 'tex periódica canal ' + ch);
    const x = C.tex(ch, u, v, w); ok(x >= 0 && x <= 1, 'tex em [0,1]');
  }
}

/* ---------- determinismo por semente ---------- */
{
  const hash = a => { let h = 2166136261; for (let i = 0; i < a.length; i += 7) h = Math.imul(h ^ a[i], 16777619); return h >>> 0; };
  const A = C.buildNoise(7, 32), B = C.buildNoise(7, 32), D = C.buildNoise(8, 32);
  ok(hash(A.data) === hash(B.data), 'mesma semente => mesma textura');
  ok(hash(A.data) !== hash(D.data), 'semente diferente => textura diferente');
  const m1 = mundo(), m2 = mundo();
  m1.C.set(CALMO); m2.C.set(CALMO);
  let igual = true;
  for (const [x, z] of grade(8, 311, -900, 400)) for (const y of [600, 900, 1200]) if (m1.C.densityAt(x, y, z, 5) !== m2.C.densityAt(x, y, z, 5)) igual = false;
  ok(igual, 'mesma semente => mesma densidade em dois mundos');
}

/* ---------- densidade finita e >=0 dentro e fora da camada; sem NaN/Infinity ---------- */
{
  const cenarios = [CALMO, Object.assign({}, CALMO, { rain: .6 }), Object.assign({}, CALMO, { frente: -1700, storming: 1 }), Object.assign({}, CALMO, { fair: 1, ci: 1 }), Object.assign({}, CALMO, { ci: 1, fair: .6 })];
  let ruim = 0, mx = 0, dentro = 0;
  for (const c of cenarios) {
    C.set(c);
    for (const [x, z] of grade(12, 700, -4000, -4000)) for (const y of [-1e4, -1, 0, 100, 299, 300, 450, 700, 1000, 1500, 2000, 2100, 2300, 2450, 2451, 3000, 1e5]) {
      const d = C.densityAt(x, y, z, 12.5);
      if (!Number.isFinite(d) || d < 0) ruim++;
      if (y < 300 || y > 2450) { if (d !== 0) ruim++; } else { mx = Math.max(mx, d); if (d > 0) dentro++; }
    }
  }
  ok(ruim === 0, 'densidade finita, >=0 e 0 fora da camada (' + ruim + ' violações)');
  ok(dentro > 50 && mx < .05, 'há nuvem dentro da camada e a extinção é razoável (max ' + mx.toFixed(4) + ' 1/m)');
  C.set(CALMO);
  ok([NaN, Infinity, -Infinity, undefined].every(v => Number.isFinite(C.densityAt(v, 900, v, v))), 'entradas inválidas não geram NaN');
  ok(Number.isFinite(C.shadowAt(NaN, NaN, NaN, NaN)) && Number.isFinite(C.transmittanceToSun(NaN, 900, NaN, NaN)), 'sombra/transmittance com entradas inválidas finitas');
}

/* ---------- advecção coerente: d(p+v·t, t) == d(p, 0) ---------- */
{
  const cenarios = [CALMO, Object.assign({}, CALMO, { rain: .5 }), Object.assign({}, CALMO, { ci: 1, fair: .5 })];
  let pior = 0;
  for (const c of cenarios) {
    C.set(c);
    for (const [x, z] of grade(9, 410, -1500, -800)) for (const y of [350, 600, 900, 1300, 2300]) for (const t of [7, 123.4, 3600]) {
      const vx = c.vel.x, vz = c.vel.z, a = C.densityAt(x, y, z, 0), b = C.densityAt(x + vx * t, y, z + vz * t, t);
      pior = Math.max(pior, Math.abs(a - b));
    }
  }
  ok(pior < 1e-7, 'advecção: densidade em (p+v·t,t) == (p,0) (diferença máx ' + pior.toExponential(2) + ')');
  // a deriva do jogo é a MESMA de Env: o padrão se desloca por Env.cloudDrift
  const m = mundo(); m.C.set(CALMO);
  const base = [];
  const pts = grade(7, 530, -1000, -1000).map(([x, z]) => [x, 800, z]);
  m.C.set({ drift: { x: 0, z: 0 }, driftT: 0, vel: { x: 0, z: 0 } });
  for (const [x, y, z] of pts) base.push(m.C.densityAt(x, y, z, m.Env.t));
  for (let i = 0; i < 600; i++) m.Env.advance(1 / 60);          // 10 s de relógio do mundo
  const dr = m.Env.cloudDrift, mean = m.Env.windMean(), vs = m.Env.config.cloudVisualMps / m.Env.config.windBaseMps;
  m.C.set({ drift: dr, driftT: m.Env.t, vel: { x: mean.x * vs, z: mean.z * vs } });
  let e = 0, k = 0;
  for (const [x, y, z] of pts) { e = Math.max(e, Math.abs(m.C.densityAt(x + dr.x, y, z + dr.z, m.Env.t) - base[k++])); }
  ok(Math.hypot(dr.x, dr.z) > 50, 'Env.cloudDrift andou (' + Math.hypot(dr.x, dr.z).toFixed(1) + ' m em 10 s)');
  ok(e < 1e-7, 'o campo se desloca exatamente por Env.cloudDrift (erro ' + e.toExponential(2) + ')');
  // extrapolação entre sincronizações: drift(t) = drift + vel·(t - driftT)
  const d1 = m.C.driftAt(m.Env.t + 2);
  ok(near(d1.x, dr.x + mean.x * vs * 2, 1e-9) && near(d1.z, dr.z + mean.z * vs * 2, 1e-9), 'driftAt extrapola com a velocidade do vento');
}

/* ---------- transmittance e profundidade óptica ---------- */
{
  C.set(Object.assign({}, CALMO, { fair: .55 }));
  let ruim = 0, algumaSombra = 0;
  for (const [x, z] of grade(10, 380, -1500, -1500)) for (const y of [350, 700, 1100, 1500]) {
    const T = C.transmittanceToSun(x, y, z, 3);
    if (!(T >= 0 && T <= 1) || !Number.isFinite(T)) ruim++;
    if (T < .9) algumaSombra++;
  }
  ok(ruim === 0, 'transmittanceToSun em [0,1]');
  ok(algumaSombra > 10, 'há pontos com sombra interna (T<0,9): ' + algumaSombra);
  // monotonia com a profundidade: T acumulada ao longo do raio (segmentos de 100 m, 4 amostras cada) nunca cresce, e bate com opticalDepthAlong direto
  let violou = 0, desvio = 0;
  for (const [x, z] of grade(6, 500, -1000, -1000)) {
    let tau = 0, ant = 1;
    for (let k = 0; k < 40; k++) {
      tau += C.opticalDepthAlong(x, 0 + k * 100, z, 0, 1, 0, 100, 0, 4);
      const T = Math.exp(-tau);
      if (!(T >= 0 && T <= ant + 1e-12)) violou++; ant = T;
    }
    const direto = C.opticalDepthAlong(x, 0, z, 0, 1, 0, 4000, 0, 160);
    desvio = Math.max(desvio, Math.abs(direto - tau) / Math.max(1, tau));
  }
  ok(violou === 0, 'T(profundidade) é monótona não crescente ao longo do raio (violações: ' + violou + ')');
  ok(desvio < .06, 'profundidade óptica por segmentos == direta (desvio relativo máx ' + desvio.toFixed(3) + ')');
  // sol a pino, cobertura total: de cima para baixo da camada a profundidade óptica até o sol só cresce (mesma quadratura ancorada)
  C.set({ fair: 1, ci: 0, rain: 0, frente: 4500, sun: [0, 1, 0] });
  let mono = true, ant = -1;
  for (let y = 1500; y >= 520; y -= 40) { const tau = C.opticalDepthToSun(120, y, -330, 0); if (tau < ant - 0.35) mono = false; ant = Math.max(ant, tau); }
  ok(mono, 'sol a pino, céu coberto: profundidade óptica até o sol aumenta ao descer na nuvem');
}

/* ---------- cobertura 0 => sem nuvem; cobertura 1 => céu coberto ---------- */
{
  C.set({ fair: 0, ci: 0, rain: 0, frente: 4500, storming: 0, sun: [.3, .8, .2] });
  let mx = 0, minT = 1;
  for (const [x, z] of grade(14, 600, -4000, -4000)) { for (let y = 300; y <= 2450; y += 90) mx = Math.max(mx, C.densityAt(x, y, z, 9)); minT = Math.min(minT, C.shadowAt(x, z, 9, 0)); }
  ok(mx === 0, 'cobertura 0: nenhuma nuvem em lugar nenhum (max ' + mx + ')');
  ok(minT === 1, 'cobertura 0: sombra 1 em todo lugar');
  C.set({ fair: 1, ci: 0, rain: 0, frente: 4500, storming: 0, sun: [.3, .8, .2] });
  let maxT = 0, maxTv = 0;
  for (const [x, z] of grade(14, 600, -4000, -4000)) { maxT = Math.max(maxT, C.shadowAt(x, z, 9, 0)); maxTv = Math.max(maxTv, Math.exp(-C.opticalDepthAlong(x, 0, z, 0, 1, 0, 2400, 9, 80))); }
  ok(maxT < .05, 'cobertura 1: sombra no chão ~0 em todo lugar (max ' + maxT.toFixed(4) + ')');
  ok(maxTv < .05, 'cobertura 1: transmittance vertical ~0 em todo lugar (max ' + maxTv.toFixed(4) + ')');
}

/* ---------- sombra no chão: [0,1], some com o sol baixo, mexe com as nuvens ---------- */
{
  C.set(Object.assign({}, CALMO, { fair: .45 }));
  let ruim = 0, mn = 1, mxS = 0;
  for (const [x, z] of grade(20, 250, -2500, -2500)) { const s = C.shadowAt(x, z, 20, 40); if (!(s >= 0 && s <= 1)) ruim++; mn = Math.min(mn, s); mxS = Math.max(mxS, s); }
  ok(ruim === 0, 'shadowAt em [0,1]');
  ok(mn < .3 && mxS > .95, 'a sombra tem manchas escuras e áreas ao sol (' + mn.toFixed(2) + '..' + mxS.toFixed(2) + ')');
  C.set({ sun: [1, .02, 0] });
  ok(C.shadowAt(100, 100, 0, 0) === 1, 'sol quase no horizonte: sem sombra projetada');
  // a sombra anda com as nuvens: shadow(p + v·t, t) == shadow(p, 0)
  C.set(Object.assign({}, CALMO, { fair: .45 }));
  let e = 0;
  for (const [x, z] of grade(6, 400, -1200, -900)) for (const t of [10, 100]) e = Math.max(e, Math.abs(C.shadowAt(x, z, 0, 0) - C.shadowAt(x - 8.75 * t, z - 3.75 * t, t, 0)));
  ok(e < 1e-7, 'a sombra é advectada pelo mesmo vento (erro ' + e.toExponential(2) + ')');
}

/* ---------- transição de perfil contínua (cobertura/tipo interpolam no tempo, sem salto) ---------- */
{
  const m = mundo(), Cc = m.C;
  Cc.set(CALMO);
  const pts = grade(6, 600, -1500, -1500).map(([x, z]) => [x, 800, z]);
  const amostra = () => pts.map(([x, y, z]) => Cc.densityAt(x, y, z, 0));
  Cc.update(0, { profile: 'sol', rain: 0, frente: 4500, ox: 0, oz: 0, storming: 0 }, { snap: true });
  let ant = amostra(), saltoMax = 0, saltoCov = 0, antCov = Cc.weatherAt(0, 0, 0).coverage;
  const seq = ['sol', 'tarde', 'garoa', 'chuva', 'tempestade', 'amanhecer', 'noite', 'sol'];
  for (const prof of seq) {
    for (let i = 0; i < 400; i++) {     // 400 passos de 0,1 s por perfil; a chuva do jogo já é suave (rampa lenta)
      const alvoRain = { sol: 0, tarde: 0, garoa: .22, chuva: .55, tempestade: .9, amanhecer: 0, noite: 0 }[prof];
      const r = Cc.state.rain + (alvoRain - Cc.state.rain) * (1 - Math.exp(-.1 * .57));
      Cc.update(.1, { profile: prof, rain: r, frente: 4500, ox: 0, oz: 0, storming: 0 });
      const a = amostra();
      for (let k = 0; k < a.length; k++) saltoMax = Math.max(saltoMax, Math.abs(a[k] - ant[k]));
      ant = a;
      const c = Cc.weatherAt(0, 0, 0).coverage; saltoCov = Math.max(saltoCov, Math.abs(c - antCov)); antCov = c;
    }
  }
  ok(saltoMax < .0025, 'transição de perfis: densidade muda <= 0,0025 1/m por passo de 0,1 s (max ' + saltoMax.toFixed(5) + ')');
  ok(saltoCov < .05, 'transição de perfis: cobertura muda < 0,05 por passo de 0,1 s (max ' + saltoCov.toFixed(4) + ')');
  // snap salta direto para o alvo
  Cc.update(0, { profile: 'chuva', rain: .55, frente: 4500, ox: 0, oz: 0, storming: 0 }, { snap: true });
  ok(Math.abs(Cc.state.fair - Cc.PROFILES.chuva.fair) < 1e-9, 'snap vai direto ao alvo do perfil');
  // frente de tempestade avançando: a densidade é contínua em x através da frente (sem degrau)
  Cc.set(Object.assign({}, CALMO, { frente: 0, storming: 1, ox: 0, oz: 0 }));
  let degrau = 0, antD = null;
  for (let x = -3000; x <= 3000; x += 10) { let s = 0; for (let y = 500; y <= 1900; y += 100) s += Cc.densityAt(x, y, 300, 0); if (antD !== null) degrau = Math.max(degrau, Math.abs(s - antD)); antD = s; }
  ok(degrau < .05, 'frente de tempestade: densidade contínua em x (degrau máx ' + degrau.toFixed(4) + ')');
}

/* ---------- tipos com perfis verticais distintos ---------- */
{
  const perfil = (cfg) => {
    C.set(Object.assign({ fair: .3, ci: 0, rain: 0, frente: 4500, storming: 0, ox: 0, oz: 0 }, cfg));
    const ys = [], med = [];
    for (let y = 300; y <= 2450; y += 50) {
      let s = 0, n = 0;
      for (const [x, z] of grade(14, 330, -2000, -2000)) { s += C.densityAt(x, y, z, 0); n++; }
      ys.push(y); med.push(s / n);
    }
    const mx = Math.max(...med), idx = med.indexOf(mx);
    let topo = 300, base = 2450;
    for (let i = 0; i < ys.length; i++) if (med[i] > mx * .04) { topo = Math.max(topo, ys[i]); base = Math.min(base, ys[i]); }
    return { mx, pico: ys[idx], base, topo };
  };
  const st = perfil({ fair: .1, rain: .6 }), cu = perfil({ fair: .5 }), cb = perfil({ fair: .5, frente: -1700, storming: 1 }), ci = perfil({ fair: 0, ci: 1 });
  console.log('perfis verticais (base/pico/topo m):', JSON.stringify({ stratus: [st.base, st.pico, st.topo], cumulus: [cu.base, cu.pico, cu.topo], cumulonimbus: [cb.base, cb.pico, cb.topo], cirrus: [ci.base, ci.pico, ci.topo] }));
  ok(st.mx > 0 && cu.mx > 0 && cb.mx > 0 && ci.mx > 0, 'os 4 tipos produzem nuvem');
  ok(st.topo <= 720 && st.topo < cu.topo, 'stratus é baixo e achatado (topo ' + st.topo + ' m)');
  ok(cu.base >= 500 && cu.topo <= 1420 && cu.topo > st.topo + 300, 'cumulus: base >= 500 m, topo <= 1,4 km');
  ok(cb.topo >= 1750 && cb.topo > cu.topo + 300 && cb.base < cu.base, 'cumulonimbus: crescimento vertical (base ' + cb.base + ', topo ' + cb.topo + ')');
  ok(ci.base >= 2190 && ci.topo <= 2455 && ci.mx < cu.mx / 2, 'cirrus: camada alta e fina (' + ci.base + '-' + ci.topo + ' m, extinção ' + ci.mx.toFixed(4) + ')');
  ok(new Set([st.pico, cu.pico, cb.pico, ci.pico]).size >= 3, 'picos verticais distintos entre os tipos');
}

/* ---------- contrato weatherAt (para a chuva do G4) e coerência com Env.sample ---------- */
{
  const m = mundo({ estado: 'tempestade', intensidade: .8, frente: 200, origemFrente: { x: 300, y: -250 } }), Cc = m.C;
  Cc.update(0, Cc.readClimate(), { snap: true });
  ok(Cc.state.oz === -250 && Cc.state.ox === 300, 'readClimate lê origemFrente (x, y do Vector2 = z do mundo)');
  let maxErro = 0, ruim = 0;
  const tipos = new Set();
  for (const [x, z] of grade(12, 400, -2400, -2400)) {
    const w = Cc.weatherAt(x, z, 0), s = m.Env.sample(x, z, 0);
    if (!['cumulus', 'stratus', 'cumulonimbus', 'cirrus'].includes(w.type)) ruim++;
    tipos.add(w.type);
    for (const v of [w.coverage, w.cirrusCoverage, w.rain01, w.storm01, w.baseM, w.topM, w.weights.stratus, w.weights.cumulus, w.weights.cumulonimbus, w.weights.cirrus]) if (!Number.isFinite(v)) ruim++;
    if (w.coverage < 0 || w.coverage > 1 || w.storm01 < 0 || w.storm01 > 1 || w.rain01 < 0 || w.rain01 > 1 || w.topM <= w.baseM) ruim++;
    maxErro = Math.max(maxErro, Math.abs(w.storm01 - s.stormIntensity));
  }
  ok(ruim === 0, 'weatherAt: campos finitos, tipo válido, coberturas em [0,1], topo > base');
  ok(maxErro < 1e-9, 'storm01 de Clouds == stormIntensity de Env.sample (erro ' + maxErro.toExponential(2) + ')');
  ok(tipos.has('cumulonimbus') && tipos.size >= 2, 'a frente separa tipos no espaço: ' + [...tipos].join(','));
}

/* ---------- GLSL gerado ---------- */
{
  const g = C.glsl();
  ok(typeof g === 'string' && g.length > 2000, 'glsl() devolve o código');
  ok(!/undefined|NaN|Infinity|\[object/.test(g), 'glsl() sem lixo (undefined/NaN)');
  ok((g.match(/\(/g) || []).length === (g.match(/\)/g) || []).length && (g.match(/\{/g) || []).length === (g.match(/\}/g) || []).length, 'glsl() parênteses e chaves balanceados');
  for (const nome of ['ncWeather', 'ncDensity', 'NC_YMIN', 'NC_FAR', 'tNoise', 'uDrift', 'uWa', 'uWb']) ok(g.includes(nome), 'glsl() contém ' + nome);
  ok(g.includes(String(C.CFG.shapeTile[0]) + '.0') && g.includes('.0140') || g.includes('0.014'), 'glsl() usa as mesmas constantes do núcleo');
}

console.log('test-clouds: ' + (total - falhas) + '/' + total + ' verificações OK; ruído em ' + msRuido + ' ms');
if (falhas) { console.error('test-clouds: ' + falhas + ' falha(s)'); process.exit(1); }
console.log('test-clouds: OK');
