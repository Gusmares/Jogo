/* Teste de Prof, NeonSys e NeonWasm (js/core/prof.js e neonsys.js) em Node puro (vm), mais os cabeçalhos de isolamento dos servidores estáticos. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http');
const root = path.join(__dirname, '..');
let falhas = 0, verificacoes = 0;
const ok = (c, msg) => { verificacoes++; if (!c) { falhas++; console.error('FALHOU: ' + msg); } };

function ctx(search) {
  const c = vm.createContext({ Math, Number, Object, String, JSON, Promise, Array, Error, RegExp, Date, setTimeout, clearTimeout, WebAssembly, Uint8Array, console: { warn() {}, log() {} },
    location: { search: search || '' }, performance });
  for (const f of ['prof.js', 'neonsys.js']) vm.runInContext(fs.readFileSync(path.join(root, 'js/core', f), 'utf8'), c, { filename: f });
  return c;
}

(async () => {
  /* ---- Prof ---- */
  {
    const c = ctx(''), Prof = vm.runInContext('Prof', c);
    ok(Prof.on === false, 'Prof começa desligado');
    Prof.begin('x'); Prof.end('x'); ok(Object.keys(Prof.resumo().zonas).length === 0, 'desligado não registra nada');
    ok(Prof.zona('y', () => 7) === 7, 'zona() devolve o valor mesmo desligada');
    Prof.ligar();
    for (let i = 0; i < 10; i++) { Prof.begin('a'); Prof.begin('b'); Prof.end('b'); Prof.end('a'); Prof.quadro(); }
    Prof.end('nunca-abriu');
    Prof.contar('tri', 5); Prof.contar('tri');
    const r = Prof.resumo();
    ok(r.zonas.a.n === 10 && r.zonas.b.n === 10, 'conta as zonas aninhadas');
    ok(r.zonas.a.total >= r.zonas.b.total, 'zona externa >= interna');
    ok(r.contadores.tri === 6, 'contador soma');
    ok(r.quadros.n === 9, 'quadros: n-1 intervalos');
    const tr = JSON.parse(Prof.exportarTrace());
    ok(Array.isArray(tr.traceEvents) && tr.traceEvents.length === 20 && tr.traceEvents[0].ph === 'X', 'trace no formato Chrome');
    let lancou = false; try { Prof.zona('z', () => { throw new Error('boom'); }); } catch (e) { lancou = true; }
    ok(lancou && Prof.resumo().zonas.z.n === 1, 'zona fecha mesmo com exceção');
    Prof.limpar(); ok(Object.keys(Prof.resumo().zonas).length === 0, 'limpar zera');
    ok(vm.runInContext('Prof', ctx('?prof=1')).on === true, '?prof=1 liga');
  }

  /* ---- NeonSys ---- */
  {
    const c = ctx(''), NS = vm.runInContext('NeonSys', c);
    const log = [];
    NS.registrar('fisica', { legado: { api: { nome: 'legado' } }, jolt: { init: async () => { log.push('init'); }, verificar: () => true, api: { nome: 'jolt' } } });
    ok(NS.api('fisica').nome === 'legado', 'antes de iniciar vale o legado');
    await NS.iniciar(); ok(NS.api('fisica').nome === 'legado' && NS.estado('fisica').ativo === 'legado', 'sem pedido: legado');
    await NS.iniciarSistema('fisica', 'jolt'); ok(NS.api('fisica').nome === 'jolt' && log.length === 1, 'pedido explícito ativa a implementação');
    ok(NS.estado('fisica').motivo === 'ok', 'motivo ok');
    await NS.iniciarSistema('fisica', 'inexistente'); ok(NS.api('fisica').nome === 'legado', 'implementação inexistente cai no legado');
    NS.registrar('nav', { legado: { api: { n: 'g' } }, recast: { init: async () => { throw new Error('wasm quebrado'); }, api: { n: 'r' } } });
    await NS.iniciarSistema('nav', 'recast'); ok(NS.api('nav').n === 'g' && /wasm quebrado/.test(NS.estado('nav').motivo), 'init que lança cai no legado e registra o motivo');
    NS.registrar('lod', { legado: { api: { n: 'a' } }, meshopt: { verificar: () => 'malha vazia', api: { n: 'm' } } });
    await NS.iniciarSistema('lod', 'meshopt'); ok(NS.api('lod').n === 'a' && /malha vazia/.test(NS.estado('lod').motivo), 'verificação reprovada cai no legado');
    let lancou = false; try { NS.registrar('x', { jolt: {} }); } catch (e) { lancou = true; } ok(lancou, 'registrar exige o legado');
    /* escolha por URL */
    const c2 = ctx('?fisica=jolt'), NS2 = vm.runInContext('NeonSys', c2);
    NS2.registrar('fisica', { legado: { api: { nome: 'legado' } }, jolt: { api: { nome: 'jolt' } } });
    await NS2.iniciar(); ok(NS2.api('fisica').nome === 'jolt', '?fisica=jolt escolhe jolt');
    ok(NS2.sistemas().join() === 'fisica', 'sistemas() lista');
  }

  /* ---- NeonWasm (módulo mínimo escrito à mão: add(i32,i32)) ---- */
  {
    const c = ctx(''), W = vm.runInContext('NeonWasm', c);
    ok(W.suportado() === true, 'WebAssembly suportado no Node');
    const add = new Uint8Array([0,97,115,109,1,0,0,0, 1,7,1,96,2,127,127,1,127, 3,2,1,0, 7,7,1,3,97,100,100,0,0, 10,9,1,7,0,32,0,32,1,106,11]);
    const r = await W.carregar(add);
    ok(r.instance.exports.add(2, 40) === 42, 'carrega bytes e executa add(2,40)');
    let erro = null; try { await W.carregar(new Uint8Array([1, 2, 3])); } catch (e) { erro = e; } ok(!!erro, 'bytes inválidos rejeitam');
    ok(W.info().wasm === true && W.info().isolado === false, 'info(): sem COOP/COEP no Node => isolado false');
  }

  /* ---- cabeçalhos de isolamento e MIME wasm nos dois servidores ---- */
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'neon-srv-'));
  fs.writeFileSync(path.join(dir, 'a.wasm'), 'x'); fs.writeFileSync(path.join(dir, 'a.html'), '<p>x</p>');
  for (const [nome, mod] of [['jogo', path.join(root, 'electron/static-server.js')], ['engine', path.join(root, '../../engine/tools/static-server.js')]]) {
    const srv = http.createServer(require(mod)(dir));
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const get = (p) => new Promise((res, rej) => http.get({ port: srv.address().port, path: p, host: '127.0.0.1' }, m => { m.resume(); res(m.headers); }).on('error', rej));
    const h = await get('/a.html'), w = await get('/a.wasm');
    ok(h['cross-origin-opener-policy'] === 'same-origin', nome + ': COOP');
    ok(h['cross-origin-embedder-policy'] === 'credentialless', nome + ': COEP');
    ok(w['content-type'] === 'application/wasm', nome + ': MIME .wasm');
    srv.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });

  console.log(falhas ? `test-neonsys: ${falhas} FALHA(S) em ${verificacoes} verificações` : `test-neonsys: ok (${verificacoes} verificações)`);
  process.exit(falhas ? 1 : 0);
})();
