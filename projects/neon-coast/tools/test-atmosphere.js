/* Teste do núcleo da atmosfera (js/world/atmosphere.js, Gate 2) em node puro: vm sem THREE nem DOM. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'js', 'world', 'atmosphere.js'), 'utf8');

let falhas = 0;
const ok = (c, msg) => { if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const fin = v => Number.isFinite(v);
const finArr = a => Array.from(a).every(fin);

const t0 = process.hrtime.bigint();
const ctx = vm.createContext({ Math, Number, Object, Float32Array, Array });
vm.runInContext(src, ctx, { filename: 'atmosphere.js' });
const A = ctx.Atmos;
const msCarga = Number(process.hrtime.bigint() - t0) / 1e6;
ok(A && A.version === 1, 'Atmos carrega em vm sem THREE/DOM');
console.log('carga + LUT de transmittance 256x64 (vm): ' + msCarga.toFixed(0) + ' ms');

const D = Math.PI / 180, lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const sunVec = el => [Math.cos(el * D), Math.sin(el * D), 0];
function sky(elSun, elView, azView, h, N) {
  const s = sunVec(elSun), e = elView * D, out = [0, 0, 0];
  A.skyRadiance(Math.cos(e) * Math.cos(azView * D), Math.sin(e), Math.cos(e) * Math.sin(azView * D), s[0], s[1], s[2], h || 0, out, N);
  return out;
}

/* ---------- LUT de transmittance: valores em (0,1], finitos, e coerente com a integração direta ---------- */
{
  let min = 1, max = 0, bad = 0;
  for (const v of A.TLUT) { if (!fin(v) || v < 0 || v > 1.0000001) bad++; min = Math.min(min, v); max = Math.max(max, v); }
  ok(bad === 0, 'TLUT toda finita em [0,1]: ' + bad + ' inválidos');
  ok(A.TLUT.length === A.TW * A.TH * 3, 'TLUT tem o tamanho esperado');
  // referência: integração fina (400 passos quadráticos) a partir do solo
  function ref(mu) {
    const r = A.RB, d = A.distToTop(r, mu), P = A.P; let od = [0, 0, 0];
    for (let i = 0; i < 400; i++) {
      const a = i / 400, b = (i + 1) / 400, t0 = d * a * a, t1 = d * b * b, tm = .5 * (t0 + t1), h = Math.sqrt(r * r + tm * tm + 2 * r * mu * tm) - A.RB;
      const dR = Math.exp(-h / P.rayleighH), dM = Math.exp(-h / P.mieH), o = Math.max(0, 1 - Math.abs(h - P.ozoneCenter) / P.ozoneHalf);
      for (let k = 0; k < 3; k++) od[k] += (P.rayleighBeta[k] * dR + (P.mieScat + P.mieAbs) * dM + P.ozoneBeta[k] * o) * (t1 - t0);
    }
    return od.map(x => Math.exp(-x));
  }
  const T = [0, 0, 0];
  for (const el of [90, 45, 20, 8, 3]) {
    const mu = Math.sin(el * D); A.trTop(A.RB, mu, T); const r = ref(mu);
    for (let k = 0; k < 3; k++) ok(Math.abs(T[k] - r[k]) <= 0.02 * Math.max(r[k], 0.05) + 0.003, 'LUT vs integração fina a ' + el + '° canal ' + k + ': ' + T[k].toFixed(4) + ' vs ' + r[k].toFixed(4));
  }
  A.trTop(A.RB, -0.3, T); ok(T[0] === 0 && T[2] === 0, 'sol atrás do planeta => transmittance 0');
}

/* ---------- sem NaN/Infinity: todas as direções (inclusive horizonte e abaixo), sóis de -30° a 90°, altitudes 0–2 km ---------- */
{
  let n = 0, ruim = 0;
  for (const h of [0, 1, 50, 500, 1000, 2000]) for (const elS of [-30, -18, -6, -1, 0, 0.5, 3, 10, 30, 63, 90])
    for (const elV of [-90, -45, -10, -1, -0.01, 0, 0.001, 0.5, 2, 10, 45, 89.99, 90]) for (const az of [0, 37, 90, 180, 270]) {
      const L = sky(elS, elV, az, h, 12); n++;
      if (!finArr(L) || L.some(v => v < 0)) { ruim++; if (ruim < 4) console.error('  ruim', { h, elS, elV, az, L }); }
    }
  ok(ruim === 0, 'skyRadiance finita e >=0 em ' + n + ' combinações (' + ruim + ' ruins)');
  const E = [0, 0, 0]; let r2 = 0;
  for (const h of [0, 1000, 2000, -50, 9e9]) for (let el = -90; el <= 90; el += 0.25) { A.sunIrradiance(h, Math.sin(el * D), E); if (!finArr(E) || E.some(v => v < 0 || v > 500)) r2++; }
  ok(r2 === 0, 'sunIrradiance finita em [0,E0] (altitudes absurdas inclusive): ' + r2);
  // aerial incluindo distâncias 0 e enormes
  let r3 = 0; const L = [0, 0, 0], T = [0, 0, 0];
  for (const h of [0, 2000]) for (const sv of [-1, -0.2, 0, 0.1, 1]) for (const d of [0, 1, 100, 1500, 50000, 5e6]) { A.aerial(d, sv, 0.3, 0.5, h, L, T, 8); if (!finArr(L) || !finArr(T) || T.some(v => v < 0 || v > 1)) r3++; }
  ok(r3 === 0, 'aerial finita com T em [0,1]: ' + r3);
  // LUT do céu inteira e amostras (inclusive fora da faixa)
  const W = 32, H = 64, buf = new Float32Array(W * H * 4); let r4 = 0;
  for (const elS of [-20, -3, 0, 5, 63]) { A.skyLutRows(buf, W, H, 1000, Math.sin(elS * D), 16, 0, H); if (!finArr(buf)) r4++;
    const o = [0, 0, 0]; for (const [e, p] of [[-1, -1], [0, 0], [Math.PI / 2, Math.PI], [9, 9], [0.0087, 0.5]]) { A.skyLutSample(buf, W, H, e, p, o); if (!finArr(o)) r4++; }
    if (!finArr(A.skyIrradiance(buf, W, H, [0, 0, 0]))) r4++; }
  ok(r4 === 0, 'LUT do céu, amostragem e irradiância finitas: ' + r4);
}

/* ---------- transmittance da perspectiva aérea: monótona decrescente com a distância e <= 1 ---------- */
{
  let ruim = 0, ruimL = 0; const L = [0, 0, 0], T = [0, 0, 0];
  for (const h of [0, 500, 2000]) for (const sv of [0, 0.02, 0.2, 0.7]) {
    let prev = [1.0000001, 1.0000001, 1.0000001], prevL = [-1, -1, -1];
    for (const d of [0, 10, 100, 500, 2000, 10000, 50000, 200000]) {
      A.aerial(d, sv, 0.4, 0.3, h, L, T, 12);
      for (let k = 0; k < 3; k++) { if (T[k] > prev[k] * 1.005 + 1e-9 || T[k] > 1 + 1e-9) ruim++; if (L[k] < prevL[k] * 0.99 - 1e-9) ruimL++; }   // tolerância 0,5% / 1%: erro de quadratura (grades de passos diferentes por distância)
      prev = T.slice(); prevL = L.slice();
    }
  }
  ok(ruim === 0, 'T(distância) não cresce e é <=1: ' + ruim + ' violações');
  ok(ruimL === 0, 'luz espalhada acumulada não diminui com a distância: ' + ruimL);
  A.aerial(0, 0.1, 0.4, 0.3, 0, L, T, 8); ok(T[0] === 1 && L[0] === 0, 'distância 0: T=1, L=0');
  A.aerial(1e5, 0.0, 0.4, 0.3, 0, L, T, 12); ok(T[2] < T[0], 'azul se extingue mais que vermelho em trajeto longo');
}

/* ---------- cores: céu mais azul no zênite ao meio-dia; sol baixo mais avermelhado; noite escura mas finita ---------- */
{
  const zen = sky(63, 90, 0), hor = sky(63, 1, 180), anti = sky(63, 40, 180);
  ok(zen[2] / zen[0] > 2.5, 'zênite ao meio-dia é azul (B/R=' + (zen[2] / zen[0]).toFixed(2) + ')');
  ok(zen[2] > zen[1] && zen[1] > zen[0], 'zênite: B > G > R');
  ok(zen[2] / zen[0] > hor[2] / hor[0], 'zênite mais azul que o horizonte (B/R ' + (zen[2] / zen[0]).toFixed(2) + ' > ' + (hor[2] / hor[0]).toFixed(2) + ')');
  ok(lum(hor) > lum(zen), 'horizonte mais claro que o zênite (haze)');
  ok(anti[2] > anti[0], 'céu a 40° opõe-se ao sol e é azulado');
  const hi = [0, 0, 0], lo = [0, 0, 0], mid = [0, 0, 0];
  A.sunIrradiance(0, Math.sin(60 * D), hi); A.sunIrradiance(0, Math.sin(5 * D), lo); A.sunIrradiance(0, Math.sin(20 * D), mid);
  const rb = c => c[0] / c[2];
  ok(rb(lo) > rb(mid) && rb(mid) > rb(hi), 'luz do sol fica mais vermelha quanto mais baixo: R/B ' + rb(hi).toFixed(2) + ' < ' + rb(mid).toFixed(2) + ' < ' + rb(lo).toFixed(2));
  ok(lum(hi) > lum(lo) * 1.5, 'sol baixo é menos intenso que sol alto');
  ok(hi[0] <= A.P.sunE0[0] && hi[0] > 0.75 * A.P.sunE0[0], 'irradiância do sol alto entre 75% e 100% do topo da atmosfera: ' + hi[0].toFixed(1));
  const z0 = [0, 0, 0]; A.sunIrradiance(0, 1, z0); const zz = [0, 0, 0]; A.sunIrradiance(2000, 1, zz);
  ok(zz[2] > z0[2], 'a 2 km há menos atmosfera (azul passa mais)');
  const noite = sky(-30, 90, 0), dia = sky(63, 90, 0);
  ok(lum(noite) > 0 && fin(lum(noite)), 'noite finita e > 0');
  ok(lum(noite) < lum(dia) * 0.1, 'noite escura: ' + lum(noite).toFixed(3) + ' vs dia ' + lum(dia).toFixed(2));
  // crepúsculo: sol a -4° ainda ilumina a atmosfera alta; a -30° não
  ok(lum(sky(-4, 90, 0)) > lum(sky(-30, 90, 0)) * 1.2 && lum(sky(-4, 90, 0)) < lum(sky(5, 90, 0)), 'crepúsculo: -4° entre noite e dia');
  // aureola de Mie: mais luz perto do sol que a 90° dele, na mesma elevação
  ok(lum(sky(30, 30, 0)) > lum(sky(30, 30, 90)) * 1.5, 'halo solar (Mie) perto do sol');
  // multi-scattering é uma correção: positiva e menor que o single scattering no zênite
  const saveK = A.P.kms.slice(); A.P.kms[0] = A.P.kms[1] = A.P.kms[2] = 0; const sem = sky(63, 90, 0); for (let k = 0; k < 3; k++) A.P.kms[k] = saveK[k];
  ok(zen[2] > sem[2] && zen[2] < sem[2] * 1.6, 'multi-scattering heurístico soma entre 0% e 60% no azul do zênite: ' + (zen[2] / sem[2]).toFixed(2));
}

/* ---------- continuidade temporal (hora a hora, 0,1 h e 0,01 h) ---------- */
{
  const s = [0, 0, 0], E = [0, 0, 0];
  function amostra(h) { A.sunDirection(h, s);
    const hl = Math.hypot(s[0], s[2]), L1 = [0, 0, 0], L2 = [0, 0, 0];
    A.skyRadiance(0, 1, 0, s[0], s[1], s[2], 100, L1, 12);                                   // zênite
    A.skyRadiance(-s[0] / hl, 0.02, -s[2] / hl, s[0], s[1], s[2], 100, L2, 12);              // horizonte oposto ao sol
    A.sunIrradiance(100, s[1], E); return [lum(L1), lum(L2), lum(E) / 450, A.autoExposure(s[1])]; }
  const nomes = ['zênite', 'horizonte', 'luz do sol', 'exposição'];
  const variacaoTotal = (col) => { let v = 0; for (let i = 1; i < col.length; i++) v += Math.abs(col[i] - col[i - 1]); return v; };
  const fino = []; for (let h = 0; h <= 24 + 1e-9; h += 0.01) fino.push(amostra(h));
  for (const [passo, lim] of [[0.01, 0.03], [0.1, 0.25], [1, 1e9]]) {
    const ser = []; for (let h = 0; h <= 24 + 1e-9; h += passo) ser.push(amostra(h));
    for (let k = 0; k < 4; k++) {
      const col = ser.map(a => a[k]), faixa = Math.max(...col) - Math.min(...col); let maxD = 0, onde = 0;
      for (let i = 1; i < col.length; i++) { const d = Math.abs(col[i] - col[i - 1]) / faixa; if (d > maxD) { maxD = d; onde = i * passo; } }
      if (passo === 1) {   // de hora em hora o sol anda 15°: o salto é físico; o que se exige é nada de oscilação escondida entre as amostras
        const tv = variacaoTotal(col), tvFino = variacaoTotal(fino.map(a => a[k]));
        ok(col.every(fin) && tvFino <= 1.5 * tv + 1e-9, 'hora a hora (' + nomes[k] + '): variação total fina ' + tvFino.toFixed(3) + ' <= 1,5 x horária ' + tv.toFixed(3));
        continue;
      }
      ok(maxD < lim, 'continuidade (' + nomes[k] + ') com passo de ' + passo + ' h: maior salto ' + (maxD * 100).toFixed(2) + '% da faixa do dia (h=' + onde.toFixed(2) + ') < ' + lim * 100 + '%');
    }
  }
  // LUT completa: fatiar em linhas == construir tudo de uma vez; irradiância do céu contínua a cada 0,05 h
  const W = 32, H = 64, b1 = new Float32Array(W * H * 4), b2 = new Float32Array(W * H * 4), Es = [0, 0, 0];
  A.sunDirection(15, s); A.skyLutRows(b1, W, H, 0, s[1], 16, 0, H);
  for (let r = 0; r < H; r += 16) A.skyLutRows(b2, W, H, 0, s[1], 16, r, r + 16);
  ok(b1.every((v, i) => v === b2[i]), 'LUT fatiada em 16 linhas == LUT inteira');
  const col = []; let ruim = 0;
  for (let h = 0; h <= 24.001; h += 0.05) { A.sunDirection(h, s); A.skyLutRows(b1, W, H, 0, s[1], 16, 0, H); A.skyIrradiance(b1, W, H, Es); if (!finArr(Es)) ruim++; col.push(lum(Es)); }
  const faixa = Math.max(...col) - Math.min(...col); let maxJ = 0; for (let i = 1; i < col.length; i++) maxJ = Math.max(maxJ, Math.abs(col[i] - col[i - 1]) / faixa);
  ok(ruim === 0, 'irradiância do céu finita em todas as horas');
  ok(maxJ < 0.08, 'irradiância do céu (LUT completa) a cada 0,05 h: maior salto ' + (maxJ * 100).toFixed(2) + '% da faixa do dia');
}

/* ---------- mesma direção solar para o céu e para a luz ---------- */
{
  const s = [0, 0, 0];
  let maxErr = 0;
  for (let h = 0; h <= 24; h += 0.05) {
    A.sunDirection(h, s);
    const ang = (h - 6) / 24 * Math.PI * 2, sy = Math.sin(ang), sx = Math.cos(ang), x = sx * 0.85, z = 0.5, n = Math.hypot(x, sy, z);     // fórmula do jogo (sky.js updateSky)
    maxErr = Math.max(maxErr, Math.abs(s[0] - x / n), Math.abs(s[1] - sy / n), Math.abs(s[2] - z / n));
    ok(Math.abs(Math.hypot(s[0], s[1], s[2]) - 1) < 1e-12, 'sunDirection unitária em h=' + h);
  }
  ok(maxErr < 1e-12, 'Atmos.sunDirection == fórmula do jogo: erro ' + maxErr);
  // o brilho máximo da LUT (halo) está na elevação do sol, no azimute relativo ~0
  const W = 32, H = 64, buf = new Float32Array(W * H * 4);
  for (const hora of [9, 12, 15, 17]) {
    A.sunDirection(hora, s); A.skyLutRows(buf, W, H, 0, s[1], 16, 0, H);
    const elS = Math.asin(s[1]) / D, vj = Math.round(Math.sqrt(elS * D / (Math.PI / 2)) * H - .5);   // linha da LUT na elevação do sol
    let best = -1, bi = 0;
    for (let i = 0; i < W; i++) { const v = lum(buf.subarray((vj * W + i) * 4, (vj * W + i) * 4 + 3)); if (v > best) { best = v; bi = i; } }
    const phi = Math.PI * ((bi + .5) / W) ** 2 / D;
    ok(phi < 12, 'h=' + hora + ': na elevação do sol (' + elS.toFixed(1) + '°) o céu é mais claro perto do azimute do sol: φ=' + phi.toFixed(1) + '°');
  }
  // fonte: o jogo usa a MESMA sunDir para domo, luz direta e transmittance
  const sky = fs.readFileSync(path.join(root, 'js', 'world', 'sky.js'), 'utf8');
  ok(/U\.uSun\.value\.copy\(sunDir\)/.test(sky) && /Atmos\.sunIrradiance\(alt,sunDir\.y,E\)/.test(sky) && /sunLight\.intensity=1\.15\*/.test(sky), 'sky.js: domo e luz direta usam sunDir');
  ok(/addScaledVector\(moonDir,2000\)/.test(fs.readFileSync(path.join(root, 'js', 'main.js'), 'utf8')), 'main.js posiciona a lua com moonDir');
}

/* ---------- Lua: fase ---------- */
{
  const s = [0.3, 0.5, Math.hypot(1, 0) * 0]; const n = Math.hypot(...s); s[0] /= n; s[1] /= n; s[2] /= n;
  const m = [0, 0, 0];
  A.moonDirection(s, 0.5, m); ok(Math.abs(m[0] + s[0]) < 1e-9 && Math.abs(m[1] + s[1]) < 1e-9, 'lua cheia: oposta ao sol');
  A.moonDirection(s, 0, m); ok(Math.abs(m[0] - s[0]) < 1e-9 && Math.abs(m[1] - s[1]) < 1e-9, 'lua nova: na direção do sol');
  for (const p of [0, 0.1, 0.25, 0.5, 0.75, 0.99]) { A.moonDirection(s, p, m); ok(Math.abs(Math.hypot(m[0], m[1], m[2]) - 1) < 1e-9, 'direção da lua unitária p=' + p); }
  ok(A.moonIllum(0) < 1e-12 && Math.abs(A.moonIllum(0.5) - 1) < 1e-12 && Math.abs(A.moonIllum(0.25) - 0.5) < 1e-12, 'iluminação da lua: 0, 0,5 e 1');
}

/* ---------- custo ---------- */
{
  const W = 32, H = 64, b = new Float32Array(W * H * 4); A.skyLutRows(b, W, H, 0, .5, 16, 0, H);
  const t = process.hrtime.bigint(); for (let i = 0; i < 5; i++) A.skyLutRows(b, W, H, 0, .5, 16, 0, H);
  console.log('LUT do céu 32x64, 16 passos (vm): ' + (Number(process.hrtime.bigint() - t) / 5e6).toFixed(1) + ' ms por reconstrução completa');
}

if (falhas) { console.error('\n' + falhas + ' falha(s)'); process.exit(1); }
console.log('test-atmosphere OK');
