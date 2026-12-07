/* Teste da persistência do mundo dinâmico no save (js/world/world-save.js) em node puro com os módulos REAIS (environment, rain, soil, roads, world-save,
   num fechamento só, sem THREE/DOM) e a lógica real de exportar/restaurar do clima extraída de sky.js.  npm run test:world-save
   Cobre: round-trip Env+clima+Rain+Soil com estado não trivial (hora/relógio/perfil/chuva, água por célula, sulcos), save->load->save idêntico bit a bit, mesmo estado -> mesmo JSON,
   passando pelo JSON.stringify/parse do career-v2; save antigo (sem o campo) e lixo/versão/formato/mapa desconhecidos ignorados sem tocar o estado; seção corrompida (base64, truncada,
   NaN, fora de faixa) ignorada sem tocar o módulo; rollback (?norain2/?nosoil2: módulo desligado não é lido nem apagado do save); Roads é derivado do mapa (não entra no save, e o
   próprio save/load dele é idêntico); codec dv1 (fuzz); tamanho (típico e pior caso razoável, com teto por orçamento) e tempo de snapshot/restore. */
'use strict';
const fs = require('fs'), path = require('path');
const W = path.join(__dirname, '..', 'js', 'world');
const read = f => fs.readFileSync(path.join(W, f), 'utf8');
const SRC = { env: read('environment.js'), rain: read('rain.js'), soil: read('soil.js'), roads: read('roads.js'), ws: read('world-save.js'), sky: read('sky.js') };
let falhas = 0, total = 0;
const ok = (c, msg) => { total++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };
const info = (...a) => console.log('  ', ...a);
const ms = () => Number(process.hrtime.bigint()) / 1e6;

/* ---------- clima: exportar/restaurar REAIS (extraídos de sky.js) sobre variáveis de fechamento equivalentes ---------- */
const modosTxt = (SRC.sky.match(/const modos=\[([\s\S]*?)\n  \];/) || [])[1];
const trecho = SRC.sky.slice(SRC.sky.indexOf('function exportar()'), SRC.sky.indexOf('/* NOTA (auditoria #6'));
ok(!!modosTxt && trecho.includes('function restaurar(o)'), 'sky.js: exportar/restaurar e modos encontrados para o teste');
const ALT = (x, z) => 10 + 2 * Math.sin(x / 37) + 1.5 * Math.cos(z / 29) + 0.6 * Math.sin((x + z) / 11);   // relevo ondulado: bacias que juntam poça
/* Um "mundo" completo e independente: Env + clima + Rain + Soil + Roads + WorldSave no MESMO fechamento (o Env lê `hour` e `climaMapa` como globais do jogo; o clima real compartilha `hour`).
   new Function em vez de vm.createContext: globais de um contexto vm são ~20x mais lentas e distorceriam os tempos medidos. */
const FAB = new Function('clamp', 'camera', 'ALT', 'let modo="auto",indice=0,duracao=0,hour=13.5,chuva=0,umidadeSolo=0,umidadeReg=0,distanciaFrente=4500,espera=2,flash=0;' +
  'const modos=[' + modosTxt + '];const origemFrente={x:0,y:0,set(x,z){this.x=x;this.y=z;}};' + trecho + ';' +
  'const climaMapa={exportar,restaurar,get modo(){return modo;},get estado(){return modos[indice].id;},get intensidade(){return chuva;},get umidadeSolo(){return umidadeSolo;},get frente(){return distanciaFrente;},' +
  'get hour(){return hour;},origemFrente,get umidadeRegional(){return umidadeReg;}};' +
  SRC.env + ';' + SRC.rain + ';' + SRC.soil + ';' + SRC.roads + ';' + SRC.ws + ';return {Env,Rain,SoilMod:Soil,Roads,WorldSave,climaMapa};');
function mundo(flags) {
  flags = flags || {};
  const f = FAB((v, a, b) => v < a ? a : v > b ? b : v, { position: { x: 0, z: 0 } }, ALT);
  const { Env, Rain, Roads, WorldSave, climaMapa: clima } = f, Soil = f.SoilMod.create({ seed: 1 });
  const m0 = { mm: 24 };
  Rain.bind({ height: ALT, precip: () => m0.mm, perm: (x, z) => (Math.sin(x / 50) > 0 ? 0.8 : 0.3), waterLevel: -1e9 });
  const deps = { env: Env, clima, rain: flags.noRain ? null : Rain, soil: flags.noSoil ? null : Soil };
  const WS = WorldSave.create(deps);
  return { Env, clima, Rain, Soil, Roads, WS, wx: m0 };
}
/* estado não trivial: relógio, perfil de chuva em modo auto no meio do ciclo, chuva sobre o relevo e 3 carros na areia */
function jogar(m, { chuvaPassos = 40, secaPassos = 45, distCarro = 40, carros = 3 } = {}) {
  const { Env, clima, Rain, Soil } = m;
  Env.seed = 4242;
  for (let i = 0; i < 1234; i++) Env.advance(1);
  Env.advance(0.5);
  clima.restaurar({ modo: 'auto', estado: 'chuva', hora: 17.375, duracao: 23.4, chuva: 0.41, umidadeSolo: 0.37, umidadeReg: 0.33, frente: 3100.5, origem: [120.25, -80.5] });
  Rain.seed = 777; Rain.setFocus(200, 200); Rain.prime(200, 200, 150); Rain.regional(0.2, true);
  for (let i = 0; i < chuvaPassos; i++) Rain.advance(20 / Rain.config.timeScale, true);
  m.wx.mm = 0; Rain.setEnv({ sun01: 1, windMps: 6, humidity: .3, tempC: 30 });
  for (let i = 0; i < secaPassos; i++) Rain.advance(30 / Rain.config.timeScale, true);     // secando: poças e películas parciais (frações da capacidade)
  m.wx.mm = 24;
  const G = 9.81, dt = 1 / 120, v = 8;
  for (let k = 0; k < carros; k++) {
    const x = 195 + k * 4, n = Math.round(distCarro / (v * dt));
    for (let i = 0; i < n; i++) {
      const t = i * v * dt;
      [[-.8, 1.3], [.8, 1.3], [-.8, -1.3], [.8, -1.3]].forEach(([wx, wz], c) => {
        Soil.applyContact({ entityId: k, contactId: c, type: 'wheel', position: { x: x + wx, y: 0, z: 190 + t + wz }, normal: { x: 0, y: 1, z: 0 }, normalForceN: 1500 * G / 4, contactAreaM2: .028,
          relativeVelocityMps: v, slipRatio: .15, slipAngleRad: .03, patchShape: { widthM: .22, lengthM: .13, wheelRadiusM: .33 }, dtSeconds: dt, headingRad: 0, env: { material: 'areiaSeca', moisture: 0, saturation: 0 } });
      });
      if (i % 2 === 1) Soil.update(dt * 2, {});
    }
  }
  Soil.setFocus(200, 200); Soil.settle(30);
}
const CTX = { x: 200, z: 200, map: 'maps/teste.json' };
const estadoVisivel = m => {                                  // fotografia do que o jogador enxerga, para comparar estados de dois mundos
  const o = { env: m.Env.save(), clima: m.clima.exportar(), rain: [], soil: [] };
  for (let z = 150; z <= 250; z += 6) for (let x = 150; x <= 250; x += 6) { const c = m.Rain.cellAt(x, z); if (c) o.rain.push([c.W, c.S]); const p = m.Soil.peek(Math.floor(x / .125), Math.floor(z / .125)); if (p) o.soil.push([p.ex, p.dp, p.cm]); }
  return o;
};

/* ---------- codec dv1 ---------- */
{
  const m = mundo(), C = m.WS.codec;
  let s = 12345;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  let bom = true;
  for (let t = 0; t < 300 && bom; t++) {
    const n = 1 + Math.floor(rnd() * 1500), a = new Int32Array(n), modo = t % 4;
    let v = Math.floor(rnd() * 200);
    for (let i = 0; i < n; i++) { if (modo === 0) v = Math.floor(rnd() * 255); else if (modo === 1 && rnd() < .1) v += Math.floor(rnd() * 21) - 10; else if (modo === 2) v = rnd() < .9 ? 0 : Math.floor(rnd() * 32000) - 16000; else if (rnd() < .02) v = Math.floor(rnd() * 255); a[i] = v; }
    const b = C.unpackInts(C.packInts(a), n, -32767, 32767);
    if (!b || b.length !== n || a.some((q, i) => q !== b[i])) bom = false;
  }
  ok(bom, 'codec dv1: 300 vetores aleatórios (ruído, degraus, esparsos) fazem round-trip exato');
  const a = new Int32Array(4096).fill(255), e = C.packInts(a);
  ok(e.length < 8 && C.unpackInts(e, 4096, 0, 255).every(q => q === 255), 'codec dv1: 4096 valores constantes cabem em poucos bytes (' + e.length + ')');
  const ruim = [C.unpackInts('!!!!', 4, 0, 9), C.unpackInts(C.packInts([1, 2, 3, 4]).slice(0, -1), 4, 0, 9), C.unpackInts(C.packInts([1, 2, 3, 4]) + 'AA', 4, 0, 9), C.unpackInts(C.packInts([1, 2, 300]), 3, 0, 9), C.unpackInts(null, 3, 0, 9),
    C.unpackInts('AAAAAA==', 3, 0, 9), C.unpackInts('A', 1, 0, 9)];
  ok(ruim.every(q => q === null), 'codec dv1: base64 inválido, truncado, com sobra, fora de faixa, nulo, com "=" ou comprimento impossível -> null');
}

/* ---------- round-trip completo + bit-estável + determinismo ---------- */
const A = mundo(); jogar(A);
const snapA = A.WS.snapshot(CTX), jA = JSON.stringify(snapA);
{
  ok(snapA.format === 'neon-world' && snapA.v === 1 && snapA.map === 'maps/teste.json', 'cabeçalho: formato, versão e mapa');
  ok(snapA.env && snapA.clima && snapA.rain && snapA.soil, 'o snapshot tem env, clima, rain e soil');
  ok(!('roads' in snapA), 'Roads não entra no save (grafo derivado do mapa)');
  ok(snapA.rain.chunks.length > 10 && snapA.soil.tiles.length > 4, 'estado não trivial (' + snapA.rain.chunks.length + ' blocos de chuva, ' + snapA.soil.tiles.length + ' tiles de solo)');
  ok(JSON.stringify(A.WS.snapshot(CTX)) === jA, 'mesmo estado, mesmo JSON (snapshot repetido)');
  const A2 = mundo(); jogar(A2);
  ok(JSON.stringify(A2.WS.snapshot(CTX)) === jA, 'determinismo: dois mundos jogados igual geram o mesmo JSON');
  info('JSON do save do mundo: ' + jA.length + ' bytes (rain ' + JSON.stringify(snapA.rain).length + ', soil ' + JSON.stringify(snapA.soil).length + ', env+clima ' + (JSON.stringify(snapA.env).length + JSON.stringify(snapA.clima).length) + ')');
  ok(jA.length < 70000, 'tamanho típico < 70 KB (' + jA.length + ')');

  /* passa pelo career-v2: JSON.stringify/parse do objeto inteiro, como o arquivo do perfil */
  const career = JSON.parse(JSON.stringify({ version: 2, money: 100, ownedSkins: [], ownedVehicles: [], equipped: 'x', deliveries: 0, earned: 0, garage: { active: null, pos: null, cars: {} }, world: snapA }));
  const B = mundo();
  const antes = JSON.stringify(estadoVisivel(B));
  const r0 = ms(), res = B.WS.restore(career.world, { map: CTX.map }), restoreMs = ms() - r0;
  ok(res.ok && res.applied.env && res.applied.clima && res.applied.rain && res.applied.soil, 'restore aplicou as 4 seções: ' + JSON.stringify(res.applied) + ' ' + res.reason);
  ok(JSON.stringify(estadoVisivel(B)) !== antes, 'o restore mudou o estado do mundo novo');
  const jB = JSON.stringify(B.WS.snapshot(CTX));
  ok(jB === jA, 'save -> load -> save idêntico bit a bit (' + jA.length + ' = ' + jB.length + ')');
  ok(B.Env.t === A.Env.t && B.Env.seed === 4242, 'relógio de mundo e seed restaurados (t=' + B.Env.t + ')');
  ok(B.clima.modo === 'auto' && B.clima.estado === 'chuva' && B.clima.hour === 17.375, 'modo auto, perfil e hora exata restaurados (não vira perfil fixo nem perde a hora)');
  const ca = A.clima.exportar(), cb = B.clima.exportar();
  ok(JSON.stringify(ca) === JSON.stringify(cb), 'clima: duração, chuva, umidades e frente idênticas');
  /* valores visíveis dentro da quantização do módulo */
  let maxW = 0, maxS = 0, nw = 0, maxEx = 0, nsu = 0, parcial = 0;
  for (let z = 150; z <= 250; z += 2) for (let x = 150; x <= 250; x += 2) {
    const a = A.Rain.cellAt(x, z), b = B.Rain.cellAt(x, z);
    if (a && b) { nw++; const esperado = Math.min(a.W, a.cap); if (esperado < a.cap * .97 && esperado > 1e-6) parcial++; maxW = Math.max(maxW, Math.abs(esperado - b.W) / a.cap); maxS = Math.max(maxS, Math.abs(a.S - b.S)); } else ok(!a && !b || (a && a.W + a.S < 1e-3), 'bloco de chuva presente nos dois mundos');
  }
  ok(nw > 1000 && maxW <= 1 / 64 + 1e-9 && maxS <= 1 / 64 + 1e-9, 'água retida igual dentro de 1/64 da capacidade e S dentro de 1/64 mm (n=' + nw + ', células parciais ' + parcial + ', dW/cap=' + maxW.toExponential(2) + ', dS=' + maxS.toExponential(2) + ')');
  ok(parcial > 50, 'o estado inclui poças/películas parciais, não só célula cheia (' + parcial + ')');
  let rutA = 0, fora = 0;
  for (let z = 188; z <= 235; z += .125) for (let x = 190; x <= 210; x += .125) {
    const a = A.Soil.peek(Math.floor(x / .125), Math.floor(z / .125)), b = B.Soil.peek(Math.floor(x / .125), Math.floor(z / .125));
    if (a && !b) { fora++; continue; }          // tile fora do orçamento de bytes (os mais distantes não entram)
    if (a) { nsu++; if (a.ex > 1e-3) rutA++; maxEx = Math.max(maxEx, Math.abs(a.ex - b.ex), Math.abs(a.dp - b.dp), Math.abs(a.cm - b.cm), Math.abs(a.mo - b.mo) * 0, a.mat !== b.mat ? 1 : 0); }
  }
  ok(fora < nsu && rutA > 200 && maxEx <= 2.1e-4, 'sulcos do solo iguais dentro de 0,2 mm (células com sulco ' + rutA + ', fora do orçamento ' + fora + ', erro ' + maxEx.toExponential(2) + ')');
  A.Soil.update(.05, {}); B.Soil.update(.05, {});
  info('restore (mundo novo, sem THREE): ' + restoreMs.toFixed(1) + ' ms; snapshot: ' + A.WS.stats.snapshotMs.toFixed(1) + ' ms');
  ok(restoreMs < 400 && A.WS.stats.snapshotMs < 250, 'tempos de restore/snapshot dentro do limite folgado do teste');
}

/* ---------- save antigo e entradas ruins: nada muda ---------- */
{
  const B = mundo(); jogar(B, { chuvaPassos: 10, distCarro: 10, carros: 1 });
  const base = JSON.stringify(B.WS.snapshot(CTX)), vis = JSON.stringify(estadoVisivel(B));
  const nada = (o, nome, c) => { const r = B.WS.restore(o, c || { map: CTX.map }); ok(!r.ok && JSON.stringify(B.WS.snapshot(CTX)) === base && JSON.stringify(estadoVisivel(B)) === vis, nome + ' ignorado sem tocar o estado (' + r.reason + ')'); return r; };
  nada(undefined, 'save antigo (sem o campo world)'); nada(null, 'null'); nada('lixo', 'string'); nada(42, 'número'); nada([], 'array'); nada({}, 'objeto vazio');
  const r1 = nada(Object.assign(JSON.parse(jA), { v: 2 }), 'versão desconhecida (2)'); ok(/mais nova/.test(r1.reason), 'versão mais nova identificada');
  nada(Object.assign(JSON.parse(jA), { v: 0 }), 'versão 0'); nada(Object.assign(JSON.parse(jA), { v: '1' }), 'versão como texto');
  nada(Object.assign(JSON.parse(jA), { format: 'neon-soil' }), 'formato errado');
  nada(JSON.parse(jA), 'mapa diferente', { map: 'maps/outro.json' });
  /* seção corrompida: só ela é ignorada */
  const corrompe = (fn, nome, secao) => {
    const o = JSON.parse(jA); fn(o);
    const before = JSON.stringify(secao === 'rain' ? B.Rain.save() : secao === 'soil' ? B.Soil.save() : { e: B.Env.save(), c: B.clima.exportar() });
    const r = B.WS.restore(o, { map: CTX.map });
    const after = JSON.stringify(secao === 'rain' ? B.Rain.save() : secao === 'soil' ? B.Soil.save() : { e: B.Env.save(), c: B.clima.exportar() });
    ok(!r.applied[secao] && before === after, nome + ': seção ' + secao + ' ignorada sem tocar o módulo');
    return r;
  };
  corrompe(o => { o.rain.chunks[2].W = '@@@@'; }, 'base64 inválido na chuva', 'rain');
  corrompe(o => { o.rain.chunks[1].S = o.rain.chunks[1].S.slice(0, -1); }, 'chuva truncada', 'rain');
  corrompe(o => { o.rain.t = null; }, 'NaN/null no relógio da chuva', 'rain');
  corrompe(o => { o.rain.q = 0; }, 'q=0 na chuva', 'rain');
  corrompe(o => { o.rain.codec = 'x'; }, 'codec desconhecido na chuva', 'rain');
  corrompe(o => { o.rain.chunks = 'x'; }, 'chunks não é lista', 'rain');
  corrompe(o => { o.rain.chunks[0] = null; }, 'bloco nulo', 'rain');
  corrompe(o => { o.soil.tiles[1].mat = 'AAAA'; }, 'tile truncado no solo', 'soil');
  corrompe(o => { o.soil.tiles[0].ex = '!!'; }, 'base64 inválido no solo', 'soil');
  corrompe(o => { o.soil.tiles[0].tx = 1e9; }, 'tile fora do mundo', 'soil');
  corrompe(o => { o.soil.version = 7; }, 'versão do solo', 'soil');
  corrompe(o => { o.soil.codec = undefined; }, 'sem codec no solo', 'soil');
  corrompe(o => { o.soil.treads = '@@'; }, 'trilhas corrompidas', 'soil');
  corrompe(o => { o.soil.tiles[0].mo = B.WS.codec.packInts(new Int32Array(4096).fill(900)); }, 'umidade fora de faixa', 'soil');
  const rn = corrompe(o => { o.env.t = NaN; }, 'NaN no relógio de mundo', 'env'); ok(!rn.applied.clima, 'sem env válido o clima também fica como está');
  corrompe(o => { o.env.hour = 99; }, 'hora fora de faixa', 'env');
  corrompe(o => { o.env.version = 2; }, 'versão do env', 'env');
  corrompe(o => { o.env = 'x'; }, 'env não é objeto', 'env');
  /* o resto continua aplicável quando uma seção é ruim */
  const o = JSON.parse(jA); o.rain.chunks[0].W = '@@@@';
  const C = mundo(), rc = C.WS.restore(o, { map: CTX.map });
  ok(rc.ok && rc.applied.env && rc.applied.clima && !rc.applied.rain && rc.applied.soil, 'seção de chuva ruim: env, clima e solo ainda aplicados ' + JSON.stringify(rc.applied));
  /* clima com campos extras ruins: restaurar recusa e não toca nada */
  const cl = mundo(); cl.clima.restaurar({ modo: 'manual', estado: 'noite', hora: 3 });
  const antesCl = JSON.stringify(cl.clima.exportar());
  for (const ruim of [{ modo: 'x', estado: 'chuva', hora: 1 }, { modo: 'auto', estado: 'nada', hora: 1 }, { modo: 'auto', estado: 'chuva', hora: NaN }, { modo: 'auto', estado: 'chuva', hora: 1, chuva: Infinity }, { modo: 'auto', estado: 'chuva', hora: 1, origem: [1] }, { modo: 'auto', estado: 'chuva', hora: 1, frente: '5' }, null, 'x'])
    ok(cl.clima.restaurar(ruim) === false && JSON.stringify(cl.clima.exportar()) === antesCl, 'clima.restaurar recusa ' + JSON.stringify(ruim) + ' sem tocar o estado');
  ok(cl.clima.restaurar({ modo: 'auto', estado: 'garoa', hora: 25.5 }) === true && cl.clima.hour === 1.5 && cl.clima.estado === 'garoa', 'clima.restaurar só com o essencial (hora 25,5 -> 1,5)');
}

/* ---------- rollback: módulo desligado é ignorado e o save dele é preservado ---------- */
{
  const M = mundo({ noRain: true });
  const r = M.WS.restore(JSON.parse(jA), { map: CTX.map });
  ok(r.applied.env && r.applied.soil && !r.applied.rain && M.Rain.save().chunks.length === 0, '?norain2=1: a chuva do save é ignorada, o resto aplicado');
  const s2 = M.WS.snapshot(Object.assign({ carry: JSON.parse(jA) }, CTX));
  ok(JSON.stringify(s2.rain) === JSON.stringify(JSON.parse(jA).rain) && s2.soil.tiles.length === snapA.soil.tiles.length, 'rollback: o snapshot repassa a seção rain do save anterior (não apaga)');
  const sSem = M.WS.snapshot(CTX); ok(!('rain' in sSem), 'sem carry e sem módulo: não inventa seção');
  const N = mundo({ noSoil: true });
  const r2 = N.WS.restore(JSON.parse(jA), { map: CTX.map });
  ok(r2.applied.rain && !r2.applied.soil && N.Soil.tileCount() === 0, '?nosoil2=1: o solo do save é ignorado (nenhum tile criado), o resto aplicado');
  const s3 = N.WS.snapshot(Object.assign({ carry: JSON.parse(jA) }, CTX));
  ok(JSON.stringify(s3.soil) === JSON.stringify(JSON.parse(jA).soil), 'rollback: o snapshot repassa a seção soil do save anterior');
  const s4 = N.WS.snapshot(Object.assign({ carry: Object.assign(JSON.parse(jA), { v: 9 }) }, CTX));
  ok(!('soil' in s4), 'carry de versão desconhecida não é repassado');
  const s5 = N.WS.snapshot(Object.assign({}, CTX, { carry: JSON.parse(jA), map: 'maps/outro.json' }));
  ok(!('soil' in s5), 'carry de outro mapa não é repassado');
}

/* ---------- tamanho: pior caso razoável, com teto por orçamento, e CPU limitada ---------- */
{
  const H = mundo(); jogar(H, { chuvaPassos: 12, distCarro: 160, carros: 3 });
  H.Rain.prime(200, 200, 400);                                  // 17x17 blocos molhados em volta (mais que o teto de 64)
  H.Rain.regional(0.6, true);
  const n0 = H.Soil.tileCount();
  const t0 = ms(), s = H.WS.snapshot(CTX), snapMs = ms() - t0, j = JSON.stringify(s), L = H.WS.LIMITS;
  info('pior caso razoável: ' + n0 + ' tiles de solo no mundo, ' + H.Rain.stats().chunks + ' blocos de chuva -> salvos ' + s.soil.tiles.length + ' tiles / ' + s.rain.chunks.length + ' blocos, ' + (j.length / 1024).toFixed(1) + ' KB, snapshot ' + snapMs.toFixed(1) + ' ms');
  ok(s.rain.chunks.length <= L.rainChunks && s.soil.tiles.length <= L.soilTiles, 'tetos de blocos e tiles respeitados');
  ok(JSON.stringify(s.rain).length <= L.rainBytes + 2000 && JSON.stringify(s.soil.tiles).length <= L.soilBytes + 4000, 'orçamentos de bytes respeitados (rain ' + JSON.stringify(s.rain).length + ', soil tiles ' + JSON.stringify(s.soil.tiles).length + ')');
  ok(j.length < 160000, 'pior caso razoável < 160 KB (' + j.length + ')');
  ok(snapMs < 250, 'snapshot do pior caso em tempo limitado (' + snapMs.toFixed(1) + ' ms)');
  /* mantém os mais perto do foco */
  const xs = s.soil.tiles.map(t => Math.hypot((t.tx + .5) * 8 - 200, (t.tz + .5) * 8 - 200));
  ok(Math.max(...xs) <= Math.max(...H.Soil.save().tiles.map(t => Math.hypot((t.tx + .5) * 8 - 200, (t.tz + .5) * 8 - 200))) + 1e-9, 'os tiles guardados são os mais próximos do jogador');
  /* orçamento apertado: tira os mais distantes primeiro */
  const T = mundo(); jogar(T);
  T.WS.LIMITS.soilBytes = 6000; T.WS.LIMITS.rainBytes = 6000;
  const sm = T.WS.snapshot(CTX);
  ok(sm.soil.tiles.length < snapA.soil.tiles.length && sm.rain.chunks.length < snapA.rain.chunks.length && sm.soil.tiles.length > 0 && sm.rain.chunks.length > 0, 'orçamento apertado reduz tiles e blocos sem zerá-los (' + sm.soil.tiles.length + ' tiles, ' + sm.rain.chunks.length + ' blocos)');
  const R2 = mundo(); ok(R2.WS.restore(JSON.parse(JSON.stringify(sm)), { map: CTX.map }).ok, 'save reduzido pelo orçamento ainda restaura');
  const sm2 = JSON.stringify(R2.WS.snapshot(CTX));
  ok(sm2 === JSON.stringify(sm), 'save reduzido pelo orçamento: save -> load -> save idêntico');
}

/* ---------- soil/rain nativos continuam idênticos sem opts (compatibilidade) ---------- */
{
  const M = mundo(); jogar(M, { chuvaPassos: 8, distCarro: 12, carros: 1 });
  const a = JSON.stringify(M.Soil.save()), b = JSON.stringify(M.Soil.save({})), c = JSON.stringify(M.Rain.save()), d = JSON.stringify(M.Rain.save({}));
  ok(a === b && c === d, 'Soil.save()/Rain.save() sem opts não mudaram de formato');
  const N = mundo(); ok(N.Soil.load(JSON.parse(a)) && JSON.stringify(N.Soil.save()) === a, 'Soil.load nativo ainda faz round-trip idêntico');
  ok(N.Rain.load(JSON.parse(c)) && JSON.stringify(N.Rain.save()) === c, 'Rain.load nativo ainda faz round-trip idêntico');
}

/* ---------- G7-b: materiais novos (grama 7, terra solta 8) passam pelo dv1; o save antigo (só areia, ids 1..6) segue carregando ---------- */
{
  const M = mundo(), G = 9.81, dt = 1 / 120, v = 6;
  for (const [k, mat, x] of [[0, 'grama', 195], [1, 'terraSolta', 199], [2, 'areiaSeca', 203]]) {
    const n = Math.round(14 / (v * dt));
    for (let i = 0; i < n; i++) {
      const t = i * v * dt;
      [[-.8, 1.3], [.8, 1.3], [-.8, -1.3], [.8, -1.3]].forEach(([wx, wz], c) => M.Soil.applyContact({ entityId: k, contactId: c, type: 'wheel', position: { x: x + wx, y: 0, z: 190 + t + wz }, normal: { x: 0, y: 1, z: 0 }, normalForceN: 1500 * G / 4, contactAreaM2: .028,
        relativeVelocityMps: v, slipRatio: .2, slipAngleRad: .03, patchShape: { widthM: .22, lengthM: .13, wheelRadiusM: .33 }, dtSeconds: dt, headingRad: 0, env: { material: mat, moisture: .1, saturation: 0 } }));
      if (i % 2 === 1) M.Soil.update(dt * 2, {});
    }
  }
  M.Soil.setFocus(200, 200); M.Soil.settle(30);
  const s1 = JSON.stringify(M.WS.snapshot(CTX)), N = mundo(), r = N.WS.restore(JSON.parse(s1), { map: CTX.map });
  ok(r.ok && r.applied.soil, 'save do mundo com grama/terra solta restaura o solo: ' + r.reason);
  ok(JSON.stringify(N.WS.snapshot(CTX)) === s1, 'grama/terra solta: save -> load -> save idêntico no dv1');
  const cel = (S, x, z) => S.peek(Math.floor(x / .125), Math.floor(z / .125));
  const [a, b, c] = [cel(N.Soil, 195.8, 200), cel(N.Soil, 199.8, 200), cel(N.Soil, 203.8, 200)];
  ok(a && b && c && a.mat === 7 && b.mat === 8 && c.mat === 1, 'ids 7, 8 e 1 voltam do save do mundo (' + [a, b, c].map(q => q && q.mat).join(',') + ')');
  const rs = N.Soil.volumeStats().residualM3; ok(Number.isFinite(rs) && rs < 2e-3, 'o balanço do solo restaurado só difere pela quantização de 0,2 mm do dv1 (' + rs.toExponential(1) + ' m³)');
}

/* ---------- Roads: derivado do mapa; o próprio save/load dele é idêntico (mas não entra no save do jogo) ---------- */
{
  const { Roads } = mundo(), via = (id, pts) => ({ id, tipo: 'rua', pontos: pts });
  const net = Roads.build([via('a', [[0, 0], [100, 0], [180, 40]]), via('b', [[100, -80], [100, 80]])]);
  const s1 = Roads.save(net), r = Roads.load(s1);
  ok(r.ok && Roads.save() === s1, 'Roads.save -> load -> save idêntico (' + s1.length + ' bytes, derivável do mapa: fora do save do jogo)');
  const net2 = Roads.build([via('b', [[100, -80], [100, 80]]), via('a', [[0, 0], [100, 0], [180, 40]])]);
  ok(Roads.save(net2) === s1, 'Roads: mesma rede com as vias em outra ordem gera o mesmo save (derivado, determinístico)');
}

console.log(falhas ? 'test-world-save: ' + falhas + ' FALHA(S) de ' + total + ' verificações' : 'test-world-save: ' + total + ' verificações ok');
process.exit(falhas ? 1 : 0);
