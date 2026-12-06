/* Teste do núcleo da costa (js/world/shore.js) em node puro: vm sem THREE/DOM.  npm run test:shore
   Cobre: carga sem THREE/DOM; lago em repouso sobre fundo variável sem corrente espúria (parede e contorno forçado); h >= 0 e sem NaN/Infinity (entradas inválidas, Δt enorme);
   fechamento do balanço de volume com o fluxo de fronteira; frente seca/molhada estável numa praia inclinada; run-up cresce com a amplitude; praia mais íngreme = run-up horizontal
   menor; sem degrau oceano <-> tile (η do contorno = Ocean.sample); convergência (malha 2x mais fina e Δt menor); determinismo; ressaca (envelope suave, limite de área inundável,
   dissipação); custo por substep e por quadro; integração com Rain.wetCell. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..', 'js', 'world');
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
const srcOcean = read('ocean.js'), srcShore = read('shore.js'), srcRain = read('rain.js');
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const info = (...a) => console.log('  ', ...a);
/* cada mundo é um fechamento novo (sem THREE/DOM: só os globais do node). Roda no contexto principal em vez de vm.createContext porque o Math de um contexto vm custa ~10x
   em laços quentes e mascararia o custo real do solver (medimos o mesmo código que o V8 do jogo executa) */
const mundo = () => {
  const f = new Function(srcOcean + ";" + srcShore + ";return { Ocean, Shore };");
  const r = f();
  return { Ocean: r.Ocean, Shore: r.Shore };
};
/* sanidade: o mesmo código também carrega num contexto vm isolado, sem globais além dos básicos */
{
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Float32Array, Float64Array, Uint8Array, Uint16Array, Array, Map, Set, performance, console });
  vm.runInContext(srcOcean, ctx, { filename: 'ocean.js' });
  vm.runInContext(srcShore, ctx, { filename: 'shore.js' });
  total++; if (!(ctx.Shore && ctx.Shore.version === 2 && typeof ctx.Shore.createSolver === 'function')) { falhas++; console.error('FALHOU: shore.js não carrega em vm.createContext'); }
}
const finitos = (...arrs) => arrs.every(a => { for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false; return true; });
const minOf = a => { let m = Infinity; for (let i = 0; i < a.length; i++) if (a[i] < m) m = a[i]; return m; };
const G = 9.81;

/* fundo de teste: praia plana inclinada (mar a oeste em x<x_costa) com 2 m de profundidade na borda oeste; o solver é 1D-ish (nz pequeno, paredes em N/S) */
function praia({ s = .05, A = .2, T = 10, nx = 64, nz = 6, dx = 2, d0 = 2, cfl = .4, forced = true, wall = Infinity } = {}) {
  const { Shore } = mundo();
  const S = Shore.createSolver({ nx, nz, dx, cfl });
  S.wallLevel = wall;
  S.setBed(x => -d0 + s * x);
  S.fillRest(0);
  S.setEdges(forced ? 2 : 1, 0, 0, 0);
  S.forcing = (SS, t) => { SS.bcMean = 0; SS.bcEta[0].fill(A * Math.sin(2 * Math.PI * t / T)); };
  return { S, Shore, nx, nz, dx, s, d0 };
}
/* roda `seg` s e devolve métricas do avanço da frente molhada (máx. célula com h > 3 mm) e da lâmina */
function rodaPraia(P, seg, opt = {}) {
  const { S } = P, wetTh = .003, passo = opt.passo || .05;
  let xMax = -1e9, zMax = -1e9, hMin = Infinity, uMax = 0, flipsMax = 0;
  const serie = [], estado = new Uint8Array(S.nx * S.nz), flips = new Int32Array(S.nx * S.nz);
  const t0 = S.t, tAfter = opt.skip || 0;
  while (S.t - t0 < seg - 1e-9) {
    S.advance(passo);
    hMin = Math.min(hMin, minOf(S.h));
    let xf = -1;
    for (let j = 0; j < S.nz; j++) for (let i = S.nx - 1; i >= 0; i--) { const k = j * S.nx + i; const w = S.h[k] > wetTh ? 1 : 0; if (w !== estado[k]) { flips[k]++; estado[k] = w; } if (w && i > xf) xf = i; }
    for (let k = 0; k < S.h.length; k++) if (S.h[k] > S.hDry) uMax = Math.max(uMax, Math.hypot(S.hu[k], S.hv[k]) / S.h[k]);
    if (S.t - t0 >= tAfter) {
      serie.push(xf < 0 ? NaN : (xf + .5) * S.dx);
      if (xf >= 0) { const kf = (S.nz >> 1) * S.nx + xf; xMax = Math.max(xMax, (xf + .5) * S.dx); zMax = Math.max(zMax, S.b0[kf] + S.h[kf]); }
    }
  }
  for (let k = 0; k < flips.length; k++) flipsMax = Math.max(flipsMax, flips[k]);
  return { xMax, zMax, hMin, uMax, flipsMax, serie };
}

/* ---------- 0. carga sem THREE/DOM ---------- */
{
  const { Shore } = mundo();
  ok(Shore && Shore.version === 2 && typeof Shore.createSolver === 'function' && typeof Shore.sample === 'function' && typeof Shore.stats === 'function' && typeof Shore.storm === 'function', 'Shore carrega em vm sem THREE/DOM com a API (createSolver/sample/stats/storm)');
  const s = Shore.sample(10, 20);
  ok(s.valid === false && s.h === 0 && s.eta !== undefined && s.uMps === 0 && s.wetness01 === 0 && s.foam01 === 0 && s.swash01 === 0, 'sample sem tile = {h:0,...} inválido e finito');
  Shore.update(1, .016, 0, 0);
  ok(Shore.stats().active === false, 'sem ganchos (ground) não há costa: tile inativo');
}

/* ---------- 1. lago em repouso sobre fundo variável: sem corrente espúria ---------- */
{
  const { Shore } = mundo();
  const nx = 48, nz = 40, dx = 2;
  const fundo = (x, z) => -3 + .035 * x + .8 * Math.sin(x * .21) * Math.cos(z * .17) + 1.4 * Math.exp(-((x - 40) ** 2 + (z - 36) ** 2) / 90) - 1.2 * Math.exp(-((x - 70) ** 2 + (z - 20) ** 2) / 60) + .15 * Math.sin(x * 1.7 + z * 1.3);
  for (const modo of ['parede', 'aberto+forçado']) {
    const S = Shore.createSolver({ nx, nz, dx });
    S.setBed(fundo);
    // há ilhas (fundo acima do nível 0), poços e bordas secas: o caso difícil do molhado/seco
    S.fillRest(0);
    const v0 = S.volume();
    if (modo !== 'parede') { S.setEdges(2, 1, 0, 1); S.forcing = (SS) => { SS.bcMean = 0; SS.bcEta[0].fill(0); }; }
    S.advance(120, 4000);
    let uMax = 0, huMax = 0;
    for (let k = 0; k < S.h.length; k++) { if (S.h[k] > S.hDry) uMax = Math.max(uMax, Math.hypot(S.hu[k], S.hv[k]) / S.h[k]); huMax = Math.max(huMax, Math.abs(S.hu[k]), Math.abs(S.hv[k])); }
    let etaDev = 0;
    for (let k = 0; k < S.h.length; k++) if (S.h[k] > 0) etaDev = Math.max(etaDev, Math.abs(S.b[k] + S.h[k]));
    ok(uMax < 1e-6, 'lago em repouso (' + modo + '): |u| < 1e-6 m/s após 120 s (' + uMax.toExponential(2) + ')');
    ok(huMax < 1e-6, 'lago em repouso (' + modo + '): |hu| < 1e-6 (' + huMax.toExponential(2) + ')');
    ok(etaDev < 1e-9, 'lago em repouso (' + modo + '): η continua no nível (desvio ' + etaDev.toExponential(2) + ' m)');
    ok(Math.abs(S.volume() - v0) <= 1e-9 * v0, 'lago em repouso (' + modo + '): volume intacto');
    ok(S.subs > 100, 'lago em repouso: rodou muitos substeps (' + S.subs + ')');
  }
}

/* ---------- 2. h >= 0 e sem NaN/Infinity: perturbação forte, Δt enorme, entradas inválidas ---------- */
{
  const { Shore } = mundo();
  const S = Shore.createSolver({ nx: 40, nz: 40, dx: 2 });
  S.setBed((x, z) => (x < 30 ? -2 : NaN) + .04 * x);   // NaN no fundo vira 0 (fin)
  S.setBed((x, z) => -2 + .05 * x + .5 * Math.sin(x * .3));
  S.fillRest(0);
  S.setEdges(2, 1, 0, 0);
  S.forcing = (SS, t) => { SS.bcMean = NaN; SS.bcEta[0].fill(t < 3 ? Infinity : NaN); };
  // coluna d'água solta (dam break seco/molhado) + Δt gigante, NaN, negativo
  for (let j = 0; j < 40; j++) for (let i = 0; i < 6; i++) S.h[j * 40 + i] += 2.5;
  let hMin = Infinity, bad = 0;
  for (const dt of [1e9, NaN, -3, Infinity, 5, .0001, 30, 0]) {
    const r = S.advance(dt, 400);
    hMin = Math.min(hMin, minOf(S.h));
    if (!finitos(S.h, S.hu, S.hv, S.foam)) bad++;
    ok(Number.isFinite(r.subs) && r.subs <= 400, 'advance(' + dt + ') limitado por substeps (' + r.subs + ')');
  }
  ok(bad === 0, 'nenhum NaN/Infinity em h, hu, hv, espuma (inclusive com contorno NaN/Infinity e Δt inválido)');
  ok(hMin >= 0, 'h >= 0 sempre (mín ' + hMin + ')');
  const r2 = S.advance(2, 500);
  ok(r2.subs > 4 && r2.subs <= 500, 'Δt grande de 2 s é dividido em substeps CFL (' + r2.subs + ')');
  const dt = S.maxStableDt();
  ok(dt > 0 && Number.isFinite(dt), 'maxStableDt finito e positivo (' + dt.toFixed(4) + ' s)');
  S.advance(60, 4000);
  let uMax = 0; for (let k = 0; k < S.h.length; k++) if (S.h[k] > S.hDry) uMax = Math.max(uMax, Math.hypot(S.hu[k], S.hv[k]) / S.h[k]);
  ok(uMax <= S.uMax + 1e-9, 'velocidade limitada a uMax (' + uMax.toFixed(2) + ' m/s)');
  // API do gerente com entradas inválidas
  const M = mundo().Shore;
  M.attach({ ground: (x, z) => NaN, seaLevel: NaN });
  M.update(NaN, NaN, NaN, NaN); M.update(Infinity, -5, NaN, 1e300);
  ok(Number.isFinite(M.bathymetry(NaN, Infinity)), 'bathymetry com entrada inválida é finita');
  ok(finitos(Object.values(M.sample(NaN, NaN)).filter(v => typeof v === 'number')), 'sample com NaN devolve números finitos');
  ok(Number.isFinite(M.stormEta(NaN, NaN, NaN)) && Number.isFinite(M.stormEnvelope(NaN)), 'ressaca com NaN é finita');
}

/* ---------- 3. balanço de volume com o fluxo de fronteira ---------- */
{
  const P = praia({ s: .04, A: .3, T: 9 });
  const { S } = P;
  const v0 = S.volume();
  const r = rodaPraia(P, 120);
  const V = S.volume(), res = V - (v0 + S.vIn) - S.vClip;
  ok(Math.abs(res) < 1e-8 * Math.max(1, V), 'volume fecha: V − (V0 + entrada pela fronteira + recorte) = ' + res.toExponential(2) + ' m³ (V=' + V.toFixed(1) + ')');
  ok(S.vClip < 1e-8 * V, 'recorte de h<0 desprezível (' + S.vClip.toExponential(2) + ' m³): o limitador de positividade conserva');
  ok(Math.abs(S.vIn) > 1, 'o fluxo de fronteira foi de fato diferente de zero (' + S.vIn.toFixed(2) + ' m³ líquidos, onda de ' + P.S.bcEta[0][0].toFixed(2) + ')');
  ok(r.hMin >= 0, 'h >= 0 na praia com ondas (mín ' + r.hMin + ')');
  // domínio fechado (parede) com água em movimento: deriva de volume = 0 (meta spec: <= 1%)
  const { Shore } = mundo();
  const C = Shore.createSolver({ nx: 40, nz: 40, dx: 2 });
  C.setBed((x, z) => -2 + .03 * x + .4 * Math.sin(x * .2) * Math.cos(z * .25));
  C.fillRest(0);
  for (let j = 10; j < 20; j++) for (let i = 4; i < 12; i++) C.h[j * 40 + i] += 1.2;   // sloshing
  const w0 = C.volume();
  let hm = Infinity; for (let n = 0; n < 30; n++) { C.advance(2, 4000); hm = Math.min(hm, minOf(C.h)); }
  ok(Math.abs(C.volume() - w0) / w0 < 1e-10, 'domínio fechado com sloshing: deriva de volume ' + (Math.abs(C.volume() - w0) / w0).toExponential(2) + ' (meta <= 1%)');
  ok(hm >= 0, 'sloshing: h >= 0');
}

/* ---------- 3b. infiltração da areia: a água empoçada acima do nível do mar some; o fundo submerso não perde nada; o volume segue contabilizado ---------- */
{
  const { Shore } = mundo();
  const C = Shore.createSolver({ nx: 24, nz: 24, dx: 2 });
  C.setBed((x, z) => (x < 24 ? -2 : .5));   // metade submersa (fundo -2 m), metade seca a +0,5 m
  C.fillRest(0); C.setEdges(0, 0, 0, 0);
  C.infil = 2e-3; C.infilLevel = .05;
  for (let j = 6; j < 18; j++) for (let i = 14; i < 20; i++) C.h[j * 24 + i] = .2;   // poça de 20 cm na parte alta
  const v0 = C.volume();
  C.advance(150, 100000);
  let alta = 0; for (let k = 0; k < C.h.length; k++) if (C.b[k] > 0) alta += C.h[k];
  ok(alta < 1e-6, 'infiltração: a poça de 20 cm sobre a areia (acima do nível+5 cm) some em 150 s (resto ' + alta.toExponential(2) + ' m)');
  ok(C.vInf > 1 && Math.abs(C.volume() - (v0 - C.vInf)) < 1e-8 * v0, 'infiltração: V = V0 − infiltrado, o balanço fecha (' + C.vInf.toFixed(2) + ' m³ infiltrados, erro ' + Math.abs(C.volume() - (v0 - C.vInf)).toExponential(2) + ' m³)');
  const L = Shore.createSolver({ nx: 24, nz: 24, dx: 2 });
  L.setBed(() => -2); L.fillRest(0); L.setEdges(0, 0, 0, 0); L.infil = 2e-3; L.infilLevel = .05;
  const vl = L.volume(); L.advance(120, 100000);
  ok(L.vInf === 0 && Math.abs(L.volume() - vl) < 1e-9 * vl, 'infiltração: lago submerso (fundo abaixo do nível) não perde nada');
}

/* ---------- 4. frente seca/molhada estável ---------- */
{
  const P = praia({ s: .05, A: .25, T: 10 });
  const r = rodaPraia(P, 90, { skip: 20, passo: .05 });
  const sx = r.serie.filter(Number.isFinite);
  let maxJump = 0;
  const amostra = []; for (let i = 0; i < r.serie.length; i += 5) amostra.push(r.serie[i]);   // a cada 0,25 s
  for (let i = 1; i < amostra.length; i++) if (Number.isFinite(amostra[i]) && Number.isFinite(amostra[i - 1])) maxJump = Math.max(maxJump, Math.abs(amostra[i] - amostra[i - 1]));
  ok(sx.length > 100, 'a frente molhada existe e é medida (' + sx.length + ' amostras)');
  ok(maxJump <= 3 * P.dx + 1e-9, 'frente seca/molhada: salto máximo em 0,25 s = ' + maxJump.toFixed(1) + ' m (<= 3 células)');
  ok(r.flipsMax <= 24, 'sem "pixel piscando": no máx. ' + r.flipsMax + ' trocas molhado/seco por célula em 90 s (6+ ondas)');
  ok(r.uMax < 8, 'velocidade do avanço plausível (' + r.uMax.toFixed(2) + ' m/s)');
  ok(Math.min(...sx) < Math.max(...sx) - 2, 'a frente avança e recua (' + Math.min(...sx).toFixed(1) + '–' + Math.max(...sx).toFixed(1) + ' m)');
}

/* ---------- 5. run-up: cresce com a amplitude; praia mais íngreme avança menos ---------- */
{
  const ru = [], rz = [];
  for (const A of [.05, .1, .2, .4]) {
    const P = praia({ s: .05, A, T: 10 }), r = rodaPraia(P, 100, { skip: 40 });
    ru.push(r.zMax / P.s); rz.push(r.zMax);   // run-up vertical = elevação da lâmina na frente molhada; horizontal = vertical / inclinação (contínuo, sem a quantização de 2 m da malha)
  }
  info('run-up horizontal (m) A=.05/.1/.2/.4, s=0,05:', ru.map(v => v.toFixed(1)).join(' / '), ' vertical (m acima do nível):', rz.map(v => v.toFixed(2)).join(' / '));
  ok(ru[1] > ru[0] && ru[2] > ru[1] && ru[3] > ru[2], 'onda maior avança mais sob a mesma inclinação (' + ru.map(v => v.toFixed(1)).join(' < ') + ' m)');
  ok(rz[3] > rz[1] && rz[1] > rz[0], 'run-up vertical cresce com a amplitude');
  ok(rz[2] < 3 * .2 + .4, 'run-up vertical limitado (A=0,2: ' + rz[2].toFixed(2) + ' m)');
  const por = [];
  for (const s of [.025, .05, .1]) {
    const P = praia({ s, A: .2, T: 10 }), r = rodaPraia(P, 100, { skip: 40 });
    por.push({ s, h: r.zMax / s, v: r.zMax });
  }
  info('mesma amplitude (0,2 m): inclinação 0,025/0,05/0,1 → run-up horizontal', por.map(p => p.h.toFixed(1)).join(' / '), 'm; vertical', por.map(p => p.v.toFixed(2)).join(' / '), 'm');
  ok(por[0].h > por[1].h && por[1].h > por[2].h, 'praia mais íngreme → run-up HORIZONTAL menor para a mesma amplitude (modelo SWE: a altura vertical fica na mesma ordem, o alcance horizontal = altura/inclinação)');
  ok(por[2].v < 3 * .2 + .4 && por[0].v < 3 * .2 + .4, 'run-up vertical em qualquer inclinação limitado (< 3A+0,4 m)');
}

/* ---------- 6. oceano <-> tile: η do contorno == Ocean.sample ---------- */
{
  const { Ocean, Shore } = mundo();
  const costaX = 0, bed = (x, z) => { const d = costaX - x; return d > 0 ? -(.035 * d + .000105 * d * d) : .035 * (x - costaX); };
  Ocean.setSeaLevel(0);
  Ocean.attach({ depthTexAt: (x, z) => Math.max(0, -bed(x, z)), gainAt: () => 1, bodyAt: (x, z) => (bed(x, z) < 0 ? Ocean.BODY.OCEAN : 0), groundAt: bed });
  Ocean.setWind(6.5, 0);   // sopra para +x: as ondas vêm do mar (oeste) para a praia
  Shore.attach({ ground: bed, seaLevel: 0, ocean: Ocean });
  Shore.reconfigure({ activeRangeM: 150 });
  let t = 0;
  const dt = 1 / 60, S0 = () => Shore.solver;
  for (let i = 0; i < 60 * 8; i++, t += dt) Shore.update(t, dt, -30, 0);
  const st = Shore.stats();
  ok(st.active && st.tile && st.placements >= 1, 'o tile costeiro ativa perto da costa (centro ' + (st.tile ? (st.tile.x0 + st.tile.nx * st.tile.dx / 2) : '?') + ')');
  ok(st.oHat[0] < -.9 && Math.abs(st.oHat[1]) < .4, 'direção do mar estimada pela costa: (' + st.oHat.map(v => v.toFixed(2)).join(', ') + ')');
  const S = S0();
  ok(S.bc[0] === 2 && S.bc[1] === 1, 'lado do mar forçado (Flather), lados em terra abertos/parede');
  // a) η do contorno = Ocean.sample nos nós amostrados; interpolado entre eles
  let maxDif = 0, maxInterp = 0;
  const amp = [];
  for (let k = 0; k < 40; k++) {
    const tt = t + k * .37;
    Shore.fillBoundary(S, tt);
    for (let q = 0; q < S.nz; q++) {
      const x = S.x0, z = S.z0 + (q + .5) * S.dx, ref = Ocean.sample(x, z, tt).heightM;
      maxDif = Math.max(maxDif, Math.abs(S.bcEta[0][q] - ref)); amp.push(Math.abs(ref));
    }
  }
  ok(Shore.config.bcStride === 1 && maxDif < 1e-9, 'η do contorno do tile == Ocean.sample(x,z,t).heightM em TODAS as células da borda (erro ' + maxDif.toExponential(2) + ' m)');
  // com bcStride 2 (opção barata) o contorno interpola linearmente entre nós a cada 4 m: erro limitado a uma fração da onda
  Shore.reconfigure({ bcStride: 2 });
  for (let k = 0; k < 40; k++) {
    const tt = t + k * .37; Shore.fillBoundary(S, tt);
    for (let q = 1; q < S.nz - 1; q += 2) maxInterp = Math.max(maxInterp, Math.abs(S.bcEta[0][q] - Ocean.sample(S.x0, S.z0 + (q + .5) * S.dx, tt).heightM));
  }
  Shore.reconfigure({ bcStride: 1 });
  ok(maxInterp < .12, 'com bcStride 2 o erro de interpolação no contorno fica abaixo de 12 cm (' + maxInterp.toFixed(4) + ' m)');
  // b) a célula de dentro acompanha o contorno (sem degrau): erro RMS / RMS da onda
  const rec = []; const j = S.nz >> 1;
  for (let n = 0; n < 60 * 20; n++, t += dt) {
    Shore.update(t, dt, -30, 0);
    const S2 = Shore.solver, k = j * S2.nx;
    rec.push([S2.b0[k] + S2.h[k], Shore.oceanEta(S2.x0 + .5 * S2.dx, S2.z0 + (j + .5) * S2.dx, S2.t)]);
  }
  let s2 = 0, e2 = 0; for (const [a, b] of rec) { s2 += (a - b) * (a - b); e2 += b * b; }
  const rel = Math.sqrt(s2 / rec.length) / Math.sqrt(e2 / rec.length);
  info('η da célula adjacente ao contorno x Ocean.sample: RMS relativo ' + (100 * rel).toFixed(1) + '% (RMS da onda ' + Math.sqrt(e2 / rec.length).toFixed(3) + ' m)');
  ok(rel < .5, 'sem degrau no contorno: a primeira célula acompanha Ocean.sample (erro RMS relativo ' + rel.toFixed(2) + ' < 0,5)');
  ok(Shore.tileWeight(S.x0 - 1, S.z0 + 50) === 0 && Shore.tileWeight(S.x0 + 64, S.z0 + 64) === 1, 'peso do tile 0 fora/borda e 1 no centro (rampa de ' + Shore.config.blendM + ' m)');
  let cont = 0; for (let x = S.x0 - 2; x < S.x0 + 20; x += .25) cont = Math.max(cont, Math.abs(Shore.tileWeight(x, S.z0 + 64) - Shore.tileWeight(x + .25, S.z0 + 64)));
  ok(cont < .12, 'o peso do tile é contínuo na borda (salto máx. por 0,25 m = ' + cont.toFixed(3) + ')');
  const sm = Shore.sample(S.x0 + 40, S.z0 + 64);
  ok(sm.valid && Number.isFinite(sm.h) && Number.isFinite(sm.eta) && Number.isFinite(sm.uMps) && sm.wetness01 >= 0 && sm.foam01 >= 0 && sm.swash01 >= 0, 'Shore.sample devolve {h, eta, uMps, wetness01, foam01, swash01} finitos');
  const out = Shore.sample(S.x0 - 500, S.z0);
  ok(out.valid === false && out.h === 0, 'fora do tile: sample inválido com h=0');
  // texturas para o render
  const n = S.nx * S.nz, t0 = new Float32Array(n * 4), t1 = new Float32Array(n * 4);
  ok(Shore.fillTextures(t0, t1) && finitos(t0, t1), 'fillTextures preenche buffers finitos');
  let wetExt = 0, seco = 0; for (let k = 0; k < n; k++) { if (t0[k * 4] > -500) wetExt++; else seco++; }
  ok(wetExt > 100 && seco > 100, 'η estendido: ' + wetExt + ' células com água/borda e ' + seco + ' sem (' + (100 * wetExt / n).toFixed(0) + '% do tile)');
  const bed1 = new Float32Array(n * 4 * 4); ok(Shore.fillBed(bed1) && finitos(bed1), 'fillBed finito');
  // determinismo: mesma história, mesmo estado (bit a bit)
  const rodar = () => {
    const w = mundo(); w.Ocean.setSeaLevel(0);
    w.Ocean.attach({ depthTexAt: (x, z) => Math.max(0, -bed(x, z)), gainAt: () => 1, bodyAt: (x, z) => (bed(x, z) < 0 ? 1 : 0), groundAt: bed }); w.Ocean.setWind(6.5, 0);
    w.Shore.attach({ ground: bed, seaLevel: 0, ocean: w.Ocean });
    let tt = 0; for (let i = 0; i < 60 * 25; i++, tt += dt) w.Shore.update(tt, dt, -30, 0);
    return w.Shore.solver.h.slice();
  };
  const a = rodar(), b = rodar();
  let igual = true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { igual = false; break; }
  ok(igual, 'determinismo: duas execuções com a mesma história dão o mesmo h bit a bit');
  const st2 = Shore.stats();
  ok(Math.abs(st2.residualM3) < 1e-7 * Math.max(1, st2.volumeM3), 'Shore.stats(): resíduo de volume ' + st2.residualM3.toExponential(2) + ' m³ (volume ' + st2.volumeM3.toFixed(0) + ' m³, entrada ' + st2.boundaryInM3.toFixed(1) + ' m³)');
  ok(st2.maxH >= 0 && Number.isFinite(st2.maxSpeed) && st2.wetCells > 0, 'stats: maxH, maxSpeed, wetCells');
}

/* ---------- 7. convergência: malha 2x mais fina e Δt menor ---------- */
{
  const A = .15, T = 10, L = 128;
  const roda = (dx, cfl) => {
    const P = praia({ s: .04, A, T, nx: L / dx, nz: Math.max(3, 8 / dx), dx, cfl, d0: 2 }), { S } = P;
    S.advance(60, 100000);
    const perfil = new Float64Array(L / 2);   // η a cada 2 m, média dos nós da malha fina
    for (let i = 0; i < L / 2; i++) { let a = 0, n = 0; for (let k = 0; k < 2 / dx; k++) { const ii = i * (2 / dx) + k, id = (S.nz >> 1) * S.nx + ii; a += S.h[id] > 0 ? S.b[id] + S.h[id] : S.b[id]; n++; } perfil[i] = a / n; }
    return perfil;
  };
  const base = roda(2, .4), fino = roda(1, .4), peq = roda(2, .1);
  const rms = (p, q, ate) => { let s = 0, n = 0; for (let i = 0; i < ate; i++) { if (p[i] < -1.9 && q[i] < -1.9) continue; s += (p[i] - q[i]) ** 2; n++; } return Math.sqrt(s / Math.max(1, n)); };
  const dMalha = rms(base, fino, 40), dDt = rms(base, peq, 40);
  info('convergência (RMS de η na zona molhada, amplitude 0,15 m): malha 2→1 m ' + dMalha.toFixed(3) + ' m; Δt (CFL 0,4→0,1) ' + dDt.toFixed(3) + ' m');
  ok(dMalha < .5 * A, 'malha 2x mais fina: diferença de η (' + dMalha.toFixed(3) + ' m) < 0,5·A (1ª ordem: ainda difusivo, o resultado converge em tendência)');
  ok(dDt < .35 * A, 'Δt 4x menor: diferença de η (' + dDt.toFixed(3) + ' m) < 0,35·A');
  const ru = P => 0;
  // run-up com as duas malhas
  const rr = (dx) => { const P = praia({ s: .04, A, T, nx: L / dx, nz: Math.max(3, 8 / dx), dx, d0: 2 }); return rodaPraia(P, 80, { skip: 30 }).xMax; };
  const r2 = rr(2), r1 = rr(1);
  info('run-up horizontal (m): malha 2 m ' + r2.toFixed(1) + ' x malha 1 m ' + r1.toFixed(1));
  ok(Math.abs(r2 - r1) < .45 * Math.max(r1, 1) + 4, 'run-up com malha 2x mais fina é parecido (' + r2.toFixed(1) + ' vs ' + r1.toFixed(1) + ' m)');
}

/* ---------- 8. ressaca: envelope suave, teto de inundação, dissipação ---------- */
{
  const { Ocean, Shore } = mundo();
  const bed = (x, z) => { const d = -x; return d > 0 ? -(.035 * d + .000105 * d * d) : .035 * x; };
  Ocean.setSeaLevel(0); Ocean.setWind(4, 0);
  Ocean.attach({ depthTexAt: (x, z) => Math.max(0, -bed(x, z)), gainAt: () => 1, bodyAt: (x, z) => (bed(x, z) < 0 ? 1 : 0), groundAt: bed });
  Shore.attach({ ground: bed, seaLevel: 0, ocean: Ocean });
  Shore.reconfigure({ floodCeilingM: 1.0 });
  const dt = 1 / 60; let t = 0;
  for (let i = 0; i < 60 * 12; i++, t += dt) Shore.update(t, dt, -30, 0);
  ok(Shore.stormEnvelope(t) === 0 && Math.abs(Shore.stormEta(0, 0, t)) < 1e-12, 'sem ressaca: envelope 0 e desvio 0');
  const tIni = t;
  Shore.storm({ duration: 120, heightGain: .8, period: 11, setup: .4 });
  const env = [], eta = [];
  let maxEta = -1e9, maxX = -1e9, wallWet = 0, uLate = 0, vMid = 0, vol0 = null, vAfter = 0;
  const ceiling = Shore.config.floodCeilingM;
  const S0 = Shore.solver; const base = S0.volume();
  let envMax = 0, jumpEnv = 0, prev = 0, jumpEta = 0, prevEta = 0, maxStepEta = 0;
  for (let i = 0; i < 60 * 330; i++, t += dt) {
    Shore.update(t, dt, -30, 0);
    const e = Shore.stormEnvelope(t); env.push(e); envMax = Math.max(envMax, e); jumpEnv = Math.max(jumpEnv, Math.abs(e - prev)); prev = e;
    const se = Shore.stormEta(-60, 0, t); maxStepEta = Math.max(maxStepEta, Math.abs(se - prevEta)); prevEta = se;
    if (i % 6 === 0) {
      const S = Shore.solver;
      for (let k = 0; k < S.h.length; k++) {
        if (S.h[k] > 1e-3) { maxEta = Math.max(maxEta, S.b0[k] + S.h[k]); const x = S.x0 + ((k % S.nx) + .5) * S.dx; if (S.b0[k] > -.9) maxX = Math.max(maxX, x); }
        if (S.b[k] >= Shore.WALL && S.h[k] > 0) wallWet++;
      }
      const tt = t - tIni;
      if (tt > 60 && tt < 100) vMid = Math.max(vMid, S.volume());
      if (tt > 300) { vAfter = S.volume(); for (let k = 0; k < S.h.length; k++) if (S.h[k] > S.hDry) uLate = Math.max(uLate, Math.hypot(S.hu[k], S.hv[k]) / S.h[k]); }
    }
  }
  ok(envMax > .99 && envMax <= 1 + 1e-12, 'envelope da ressaca chega a 1 e não passa (' + envMax.toFixed(3) + ')');
  ok(jumpEnv < .012, 'envelope sobe/desce suave: salto máx. por quadro ' + jumpEnv.toFixed(4) + ' (< 0,012)');
  ok(maxStepEta < 1.0 * (.8 * 2 * Math.PI / 11 + 1.2 * .4 / (.3 * 120)) * dt * 1.6, 'desvio de nível da ressaca tem fase contínua (passo máx. ' + maxStepEta.toFixed(4) + ' m por quadro)');
  ok(Math.abs(Shore.stormEta(-60, 0, tIni + 60)) <= ceiling + 1e-9, 'desvio de nível limitado pelo teto de inundação');
  ok(wallWet === 0, 'fundo acima do teto de inundação (+' + ceiling + ' m) nunca recebe água');
  ok(maxX < 0.9 / .035 + 4, 'a inundação para no limite da área (x máx. ' + maxX.toFixed(1) + ' m, teto em ' + (ceiling / .035).toFixed(0) + ' m)');
  ok(Shore.stormEnvelope(t) === 0, 'depois da duração o envelope zera (' + Shore.stormEnvelope(t) + ')');
  const sf = Shore.stats();
  info('ressaca: η máx ' + maxEta.toFixed(2) + ' m, inundação até x=' + maxX.toFixed(1) + ' m, volume no pico ' + vMid.toFixed(0) + ' m³, 3 min depois ' + vAfter.toFixed(0) + ' m³ (repouso ' + base.toFixed(0) + ' m³), |u| tardio ' + uLate.toFixed(2) + ' m/s');
  ok(vMid > base * 1.0005, 'a ressaca eleva o volume no pico (' + (100 * (vMid / base - 1)).toFixed(2) + '% acima do repouso)');
  ok(Math.abs(vAfter - base) / base < .03, 'a ressaca dissipa: o volume volta a menos de 3% do repouso');
  ok(uLate < .6, 'a ressaca dissipa: |u| < 0,6 m/s 3 min depois (' + uLate.toFixed(2) + ')');
  ok(Math.abs(sf.residualM3) < 1e-6 * Math.max(1, sf.volumeM3), 'balanço de volume segue fechado durante a ressaca (resíduo ' + sf.residualM3.toExponential(2) + ')');
  ok(sf.maxH >= 0 && finitos([sf.maxSpeed, sf.volumeM3]), 'ressaca sem NaN');
}

/* ---------- 9. custo (CPU) ---------- */
{
  const { Ocean, Shore } = mundo();
  const bed = (x, z) => { const d = -x; return d > 0 ? -(.035 * d + .000105 * d * d) : .035 * x; };
  Ocean.setSeaLevel(0); Ocean.setWind(7, 0);
  Ocean.attach({ depthTexAt: (x, z) => Math.max(0, -bed(x, z)), gainAt: () => 1, bodyAt: (x, z) => (bed(x, z) < 0 ? 1 : 0), groundAt: bed });
  Shore.attach({ ground: bed, seaLevel: 0, ocean: Ocean });
  const dt = 1 / 60; let t = 0;
  for (let i = 0; i < 60 * 20; i++, t += dt) Shore.update(t, dt, -30, 0);    // aquece (JIT) e enche
  const ms = [];
  for (let i = 0; i < 60 * 20; i++, t += dt) { const a = performance.now(); Shore.update(t, dt, -30, 0); ms.push(performance.now() - a); }
  ms.sort((a, b) => a - b);
  const med = ms[ms.length >> 1], p95 = ms[Math.floor(ms.length * .95)], mean = ms.reduce((a, b) => a + b, 0) / ms.length, mx = ms[ms.length - 1];
  const st = Shore.stats();
  info('Shore.update por quadro (60 fps, tile ' + st.tile.nx + 'x' + st.tile.nz + ' @' + st.tile.dx + ' m): mediana ' + med.toFixed(3) + ' ms, média ' + mean.toFixed(3) + ', p95 ' + p95.toFixed(3) + ', máx ' + mx.toFixed(2) + ' ms; substeps/quadro ' + st.subsLast);
  ok(mean < 1.0, 'CPU média do solver por quadro dentro do orçamento (' + mean.toFixed(3) + ' ms < 1,0 ms; meta 0,8)');
  ok(p95 < 3.0, 'p95 por quadro < 3 ms (' + p95.toFixed(3) + '; em máquina ociosa ~0,9 ms)');
  // um substep isolado
  const S = Shore.solver; const lotes = [];
  for (let r = 0; r < 7; r++) { const t0 = performance.now(); let nsub = 0; for (let i = 0; i < 150; i++) nsub += S.advance(1 / 30, 1, 1 / 30).subs; lotes.push((performance.now() - t0) / nsub); }
  lotes.sort((x, y) => x - y); const per = lotes[3];   // mediana de 7 lotes (cada substep = prepare + passo + espuma)
  info('um substep CFL do solver 64x64: ' + per.toFixed(3) + ' ms');
  ok(per < 2.5, 'substep isolado < 2,5 ms (mediana de 7 lotes: ' + per.toFixed(3) + '; ~0,35-0,8 ms em máquina ociosa; ~1 substep a cada 12 quadros)');
  // orçamento: com budgetMs ínfimo o solver descarta dívida em vez de travar
  Shore.reconfigure({ budgetMs: .0001, maxStepsPerFrame: 1 });
  const a2 = performance.now(); for (let i = 0; i < 120; i++, t += dt) Shore.update(t, .05, -30, 0); const dur = (performance.now() - a2) / 120;
  ok(dur < 2.5 && Shore.stats().dropped >= 0, 'com orçamento estourado o custo por quadro continua limitado (' + dur.toFixed(2) + ' ms; descartado ' + Shore.stats().dropped.toFixed(2) + ' s)');
  // degradação documentada: estourar o orçamento por ~4 s seguidos derruba a 1ª ordem; mais 4 s, o tile cai para 48x48 (e nunca trava)
  for (let i = 0; i < 600; i++, t += 1 / 60) Shore.update(t, 1 / 60, -30, 0);
  const sd = Shore.stats();
  ok(sd.degraded >= 1 && sd.order === 1, 'orçamento estourado de forma sustentada: o gerente degrada para a 1ª ordem (degradações ' + sd.degraded + ')');
  for (let i = 0; i < 700; i++, t += 1 / 60) Shore.update(t, 1 / 60, -30, 0);
  const s48 = Shore.stats();
  ok(s48.degraded >= 2 && s48.tile && s48.tile.nx === 48 && finitos([s48.volumeM3]), 'e depois reduz o tile para 48x48 (' + (s48.tile ? s48.tile.nx : '?') + ') sem NaN');
}

/* ---------- 10. Rain.wetCell: o molhado é UM estado (o do Rain) ---------- */
{
  const ctx = vm.createContext({ Math, Number, Object, String, JSON, Array, Float32Array, Uint8Array, Uint16Array, Map, Set, console });
  vm.runInContext(srcRain, ctx, { filename: 'rain.js' });
  const R = ctx.Rain;
  R.bind({ height: () => 10, precip: () => 0 }); R.setFocus(32, 32); R.prime(32, 32, 40);
  ok(typeof R.wetCell === 'function', 'Rain.wetCell existe');
  const w0 = R.wetnessAt(33, 33);
  const r1 = R.wetCell(33, 33, .6, 4);
  const c = R.cellAt(33, 33);
  ok(r1 === true && Math.abs(c.W - .6) < 1e-9 && Math.abs(c.S - 4) < 1e-9, 'wetCell sobe a película e a saturação até os mínimos');
  ok(R.wetnessAt(33, 33) > w0 + .5, 'o molhado lido pelo render/gameplay sobe (' + R.wetnessAt(33, 33).toFixed(2) + ')');
  ok(R.wetCell(33, 33, .3, 1) === false, 'wetCell nunca tira água (mínimo menor não muda)');
  R.wetCell(35, 35, 1e9, 1e9);
  ok(R.cellAt(35, 35).S <= R.config.soilMaxMm + 1e-9, 'saturação limitada ao máximo do solo');
  R.config.timeScale = 1;
  for (let i = 0; i < 400; i++) R.advance(10, true);
  const s = R.stats(), fech = Math.abs(s.seedMm + s.rainMm - (s.storedMm + s.evapMm + s.lostMm + s.deepMm));
  ok(fech < 1e-6, 'o aporte do swash entra no balanço do Rain e ele fecha (' + fech.toExponential(2) + ' mm)');
  ok(R.cellAt(33, 33).W < .6 && R.wetnessAt(33, 33) < w0 + .95, 'a faixa molhada seca sozinha pelo Rain (W=' + R.cellAt(33, 33).W.toFixed(3) + ' mm)');
  // Shore alimenta o sink: sem estado duplicado
  const { Ocean, Shore } = mundo();
  const bed = (x, z) => { const d = -x; return d > 0 ? -(.035 * d + .000105 * d * d) : .035 * x; };
  Ocean.setSeaLevel(0); Ocean.setWind(7, 0);
  Ocean.attach({ depthTexAt: (x, z) => Math.max(0, -bed(x, z)), gainAt: () => 1, bodyAt: (x, z) => (bed(x, z) < 0 ? 1 : 0), groundAt: bed });
  let chamadas = 0;
  Shore.attach({ ground: bed, seaLevel: 0, ocean: Ocean, wetSink: () => { chamadas++; } });
  let t = 0; for (let i = 0; i < 60 * 60; i++, t += 1 / 60) Shore.update(t, 1 / 60, -30, 0);
  ok(chamadas > 0, 'com ondas, a lâmina que toca a areia chama o sink do molhado (' + chamadas + ' chamadas)');
}

console.log(falhas ? falhas + ' falha(s) de ' + total + ' verificações' : 'test-shore: ' + total + ' verificações ok');
process.exit(falhas ? 1 : 0);
