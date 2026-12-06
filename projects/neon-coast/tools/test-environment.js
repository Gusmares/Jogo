/* Teste do contrato Env (js/world/environment.js) em node puro: vm com stubs mínimos de climaMapa/hour. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'world', 'environment.js'), 'utf8');

let falhas = 0;
const ok = (c, msg) => { if (!c) { falhas++; console.error('FALHOU: ' + msg); } };

function criarMundo(estado) {
  const clima = Object.assign({
    modo: 'auto', estado: 'sol', intensidade: 0, umidadeSolo: 0, frente: 4500,
    origemFrente: { x: 0, z: 0 }, neblina: { densidade: 0 },
    selecionar(id) { this.estado = id; return true; }
  }, estado || {});
  const ctx = vm.createContext({ climaMapa: clima, hour: 13.5, Math, Number, Object, String, JSON });
  vm.runInContext(src, ctx, { filename: 'environment.js' });
  return { ctx, clima, Env: ctx.Env };
}
const todosFinitos = (o) => Object.values(o).every(v => Array.isArray(v) ? v.every(Number.isFinite) : Number.isFinite(v));

/* carrega sem THREE / sem laço / sem climaMapa */
{
  const ctx = vm.createContext({ Math, Number, Object, String, JSON });
  vm.runInContext(src, ctx);
  ok(ctx.Env && ctx.Env.version === 1, 'Env.version===1 sem climaMapa');
  ok(todosFinitos(ctx.Env.sample(10, 20)), 'sample sem climaMapa finito');
}

/* relógio monotônico */
{
  const { Env } = criarMundo();
  const t0 = Env.t; Env.advance(.016); Env.advance(0); Env.advance(-5); Env.advance(NaN); Env.advance(.05);
  ok(Math.abs(Env.t - (t0 + .066)) < 1e-9, 'Env.t soma só dt válido e nunca recua: ' + Env.t);
}

/* determinismo do vento */
{
  const a = criarMundo({ intensidade: .6 }).Env, b = criarMundo({ intensidade: .6 }).Env;
  for (const [x, z, t] of [[0, 0, 0], [123.4, -987.6, 12.5], [-4000, 3500, 600]]) {
    const wa = a.wind(x, z, t), wb = b.wind(x, z, t);
    ok(wa.x === wb.x && wa.z === wb.z && wa.speed === wb.speed, 'vento determinístico em ' + [x, z, t]);
  }
  b.seed = 99;
  ok(a.wind(500, 500, 30).x !== b.wind(500, 500, 30).x, 'seed diferente muda as rajadas');
  ok(a.wind(500, 500, 30).x === a.wind(500, 500, 30).x, 'mesma chamada = mesmo valor');
}

/* vento finito e limitado; rajadas coerentes (contínuas) */
{
  const { Env, clima } = criarMundo();
  const max = Env.config.windMaxMps;
  for (const chuva of [0, .22, .55, 1]) {
    clima.intensidade = chuva;
    for (let x = -6000; x <= 6000; x += 1500) for (let z = -6000; z <= 6000; z += 1500) for (let t = 0; t < 400; t += 37) {
      const w = Env.wind(x, z, t);
      ok(todosFinitos(w) && w.speed >= 0 && w.speed <= max + 1e-9 && Math.abs(Math.hypot(w.x, w.z) - w.speed) < 1e-6, `vento inválido ${JSON.stringify(w)}`);
    }
  }
  clima.intensidade = .5;
  const p = Env.wind(100, 100, 50), q = Env.wind(100.1, 100, 50.01);
  ok(Math.hypot(p.x - q.x, p.z - q.z) < .1, 'vento contínuo no espaço/tempo');
  clima.intensidade = 0; const calmo = Env.windMean().speed; Env.advance(.016);
  clima.intensidade = 1; Env.advance(.016);
  ok(Env.windMean().speed > calmo, 'vento médio cresce com a tempestade');
  const m = Env.windMean(); ok(todosFinitos(m), 'windMean finito');
}

/* sample sem NaN, dentro dos limites, visibilidade coerente com a extinção */
{
  const { Env, clima } = criarMundo();
  const estados = [
    { estado: 'sol', intensidade: 0, frente: 4500 }, { estado: 'garoa', intensidade: .22, frente: 4500 },
    { estado: 'chuva', intensidade: .55, frente: 4500 }, { estado: 'tempestade', intensidade: 1, frente: -1700 },
    { estado: 'tempestade', intensidade: .3, frente: 300 }, { estado: 'noite', intensidade: 0, frente: 3450 }
  ];
  for (const e of estados) for (const h of [0, 6, 13.5, 23.9]) for (const dens of [0, .009]) {
    Object.assign(clima, e, { umidadeSolo: e.intensidade, neblina: { densidade: dens } }); Env.advance(.016);
    for (let x = -5000; x <= 5000; x += 2500) for (let z = -5000; z <= 5000; z += 2500) {
      const s = Env.sample(x, z, 5);
      ok(todosFinitos(s) && s.windMps.length === 3, `sample inválido ${JSON.stringify(s)}`);
      ok(s.humidity >= 0 && s.humidity <= 1 && s.cloudCoverage >= 0 && s.cloudCoverage <= 1 && s.stormIntensity >= 0 && s.stormIntensity <= 1 && s.wetness01 >= 0 && s.wetness01 <= 1, 'faixa 0..1 violada');
      ok(s.precipitationMmH >= 0 && s.precipitationMmH <= 120 && s.visibilityM > 0, 'faixa de chuva/visibilidade');
      ok(Math.abs(s.visibilityM - 3.912 / s.fogExtinctionPerM) / s.visibilityM < 1e-6, 'V=3,912/ext');
    }
  }
  // entradas inválidas
  ok(todosFinitos(Env.sample(NaN, Infinity, NaN)), 'sample com NaN/Infinity vira finito');
}

/* chuva local varia com a posição da frente (frente semiplana, direção (.81,-.586)) */
{
  const { Env, clima } = criarMundo({ estado: 'tempestade', intensidade: .5, frente: 0, origemFrente: { x: 0, z: 0 } });
  const dx = .81, dz = -.586;
  const atras = Env.sample(-dx * 3000, -dz * 3000).precipitationMmH;   // longe, antes da frente
  const meio = Env.sample(0, 0).precipitationMmH;
  const dentro = Env.sample(dx * 3000, dz * 3000).precipitationMmH;    // bem dentro da nuvem
  ok(atras < meio && meio < dentro, `chuva cresce atravessando a frente: ${atras} < ${meio} < ${dentro}`);
  ok(atras < 1 && dentro > 40, 'extremos: sem chuva antes / tempestade depois');
  const perp = Env.sample(-dz * 3000, dx * 3000).precipitationMmH;     // ao longo da frente (mesma "edge")
  ok(Math.abs(perp - meio) < 1e-6, 'chuva constante ao longo da frente');
  clima.frente = 4500; clima.estado = 'sol'; clima.intensidade = 0;
  ok(Env.sample(dx * 3000, dz * 3000).precipitationMmH === 0, 'sem frente = sem chuva local');
  clima.estado = 'chuva'; clima.intensidade = .55;
  ok(Env.sample(-5000, 5000).precipitationMmH === Env.sample(5000, -5000).precipitationMmH, 'chuva uniforme fora da tempestade');
}

/* save/load round-trip */
{
  const { Env, clima, ctx } = criarMundo({ modo: 'manual', estado: 'chuva' });
  Env.advance(123.5); Env.seed = 4242; ctx.hour = 17.25;
  const s = Env.save();
  ok(s.version === 1 && s.t === 123.5 && s.seed === 4242 && s.hour === 17.25 && s.mode === 'manual' && s.profile === 'chuva', 'save conteúdo: ' + JSON.stringify(s));
  const json = JSON.parse(JSON.stringify(s));
  const o = criarMundo().Env;
  ok(o.load(json) === true && o.t === 123.5 && o.seed === 4242, 'load restaura t e seed');
  ok(JSON.stringify(o.save()).includes('"t":123.5'), 'round-trip estável');
  ok(o.load({ version: 2 }) === false && o.load(null) === false, 'load rejeita versão/objeto inválido');
  const w1 = Env.wind(10, 20, 30), w2 = o.wind(10, 20, 30);
  ok(w1.x !== undefined && Number.isFinite(w2.x), 'vento após load finito');
}

if (falhas) { console.error(`\n${falhas} falha(s) em test-environment`); process.exit(1); }
console.log('test-environment: OK');
