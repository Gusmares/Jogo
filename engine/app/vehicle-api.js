// NEON ENGINE — rotas de veículos (/__engine/vehicle*). A conferência de origem e Content-Type é do engine-api.js.
//   GET  vehicles[?query=&vehicleType=&source=]   GET vehicle?id=   GET vehicle-history
//   POST vehicle-command { command: 'vehicle.update', args: { ... } }   (mesmos comandos da CLI e do core)
//   POST vehicle-texture { name, data: base64 }   (vehicle.texture-add)
//   Diagnóstico: vehicle.validate { id } (um por pedido, para o lote não travar) e vehicle.fix { id, fix, dryRun | confirm }.
//   Bancada (sem janela, só lê): vehicle.test { id, original?, handling?, drivetrain?, scenarios?, mode? } e vehicle.compare { a, b }.
//   vehicle.import-analyze / import / import-batch / reimport / import-discard rodam em processo à parte (tools/vehicle-import.js).
//   Edição ao vivo (nada vai para o disco): POST vehicle-command vehicle.live-apply { id, handling, drivetrain } e vehicle.live-status;
//   a janela de teste do jogo busca em GET vehicle-live?client=&after=&cars= (sem "after" = só dizer em que número está).
//   Pista de testes: vehicle.spawn { id, station? } manda o carro para a janela de teste aberta (ou abre uma, no app desktop);
//   o jogo envia telemetria em POST vehicle-telemetry { live } | { recording }; vehicle.telemetry { id? } | { recording } | { compare: [a, b] } consulta.
'use strict';
const path = require('path'), { spawn } = require('child_process');
const LIVE_ALIVE = 3000;                                  // janela de teste sem perguntar há mais que isso = fechada
const IMPORT = ['vehicle.import-batch', 'vehicle.import-analyze', 'vehicle.import', 'vehicle.reimport', 'vehicle.import-discard'];
const { createVehicleCore, VehicleError } = require(path.join(__dirname, '..', 'tools', 'vehicle-core.js'));
const telemetryStore = require(path.join(__dirname, '..', 'tools', 'vehicle-telemetry-store.js'));

module.exports = function vehicleApi({ root, send, body, careerFiles, play }) {
  const core = createVehicleCore({ root, careerFiles });
  const reply = (res, command, args) => {
    try { send(res, 200, { ok: true, ...core.run(command, args) }); }
    catch (e) {
      if (!(e instanceof VehicleError)) throw e;
      send(res, e.http, { ok: false, error: e.message, code: e.code, issues: e.issues, references: e.references, revision: e.revision });
    }
  };
  try { core.run('vehicle.reindex'); }                                  // cura índice velho (arquivo editado à mão, merge do git)
  catch (e) { console.warn('veículos: não foi possível atualizar data/vehicles/index.json:', e.message); }
  /* converter demora e o conversor DFF usa o projeto do ambiente: um processo por vez, fora do editor */
  let converting = false;
  function importer(res, command, args) {
    if (converting) { send(res, 409, { ok: false, error: 'Já há uma importação em andamento.', code: 'busy' }); return; }
    converting = true;
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'tools', 'vehicle-import.js')],
      { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NEON_PROJECT: root }, windowsHide: true });
    let out = '', err = '', done = false;
    const finish = (status, value) => { if (done) return; done = true; converting = false; send(res, status, value); };
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-4000); });
    child.on('error', e => finish(500, { ok: false, error: e.message }));
    child.on('close', () => {
      const at = out.lastIndexOf('@@RESULT ');
      if (at < 0) return finish(500, { ok: false, error: 'A importação falhou: ' + (err.trim().split(/\r?\n/).pop() || 'sem resposta') });
      const result = JSON.parse(out.slice(at + 9));
      finish(result.ok ? 200 : result.http || 400, result);
    });
    child.stdin.end(JSON.stringify({ root, command, args, careerFiles }));
  }
  /* caixa de correio em memória entre o editor (ou a IA) e a janela de teste; some quando a engine fecha ou troca de projeto */
  const live = { seq: 0, entries: new Map(), windows: new Map(), spawn: null, telemetry: new Map() };
  function liveWindows() {
    for (const [client, w] of live.windows) if (Date.now() - w.seen > LIVE_ALIVE) live.windows.delete(client);
    return [...live.windows].map(([client, w]) => ({ client, applied: w.applied, cars: w.cars }));
  }
  const liveCommands = {
    'vehicle.live-apply': args => {
      const { id, handling, drivetrain } = core.run('vehicle.handling-check', args);
      live.entries.set(id, { seq: ++live.seq, handling, drivetrain });
      return { id, seq: live.seq, windows: liveWindows() };
    },
    'vehicle.live-status': () => ({ seq: live.seq, windows: liveWindows() }),
    async 'vehicle.spawn'({ id, station }) {
      core.run('vehicle.inspect', { id });                                     // recusa id inexistente
      if (station !== undefined && !telemetryStore.STATIONS.includes(station))
        throw new VehicleError('invalid', 'Estação desconhecida. Use: ' + telemetryStore.STATIONS.join(', ') + '.');
      const windows = liveWindows();
      if (windows.length) {
        live.spawn = { seq: ++live.seq, id, station: station || null };
        return { id, station: station || null, delivered: windows.length, opened: false, seq: live.seq };
      }
      const query = { x: 37, y: .3, z: 80, h: 180, car: id, ...(station ? { track: station } : {}) };
      if (play) { await play(query); return { id, station: station || null, delivered: 0, opened: true }; }
      return { id, station: station || null, delivered: 0, opened: false,
        url: 'index.html?test=37,0.3,80,180&car=' + encodeURIComponent(id) + (station ? '&track=' + station : '') };
    },
    'vehicle.telemetry'(args) {
      if (args.compare) return telemetryStore.compare(root, ...[].concat(args.compare));
      if (args.recording) return { recording: telemetryStore.read(root, args.recording) };
      for (const [client, item] of live.telemetry) if (Date.now() - item.seen > LIVE_ALIVE) live.telemetry.delete(client);
      return { live: [...live.telemetry.values()].map(({ seen, ...item }) => item), recordings: telemetryStore.list(root, args.id) };
    }
  };
  /* o que a janela de teste manda: o último estado (memória) ou uma gravação (data/.backup/vehicles/telemetry) */
  async function telemetryPost(req, res) {
    const b = await body(req, 4 * 1024 * 1024);
    try {
      if (b.recording) return send(res, 200, { ok: true, name: telemetryStore.save(root, b.recording) });
      const sample = telemetryStore.checkLive(b.live);
      live.telemetry.set(sample.client, { ...sample, seen: Date.now() });
      if (live.telemetry.size > 8) live.telemetry.delete(live.telemetry.keys().next().value);
      send(res, 200, { ok: true });
    } catch (e) {
      if (!(e instanceof VehicleError)) throw e;
      send(res, e.http, { ok: false, error: e.message, code: e.code });
    }
  }
  function livePoll(res, { client, after, cars }) {
    const from = after === undefined ? null : Number(after) || 0;
    if (/^[a-z0-9]{1,16}$/.test(client || '')) live.windows.set(client, { seen: Date.now(), applied: from || 0, cars: Number(cars) || 0 });
    const entries = from === null ? [] : [...live.entries].filter(([, e]) => e.seq > from);
    send(res, 200, { ok: true, seq: live.seq, entries: Object.fromEntries(entries), spawn: from !== null && live.spawn?.seq > from ? live.spawn : undefined });
  }
  async function liveRun(res, command, args) {
    try { send(res, 200, { ok: true, ...await liveCommands[command](args) }); }
    catch (e) {
      if (!(e instanceof VehicleError)) throw e;
      send(res, e.http, { ok: false, error: e.message, code: e.code, issues: e.issues });
    }
  }
  /* devolve false se a rota não é de veículos */
  async function handle(req, res, route) {
    const get = req.method === 'GET', query = () => Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    if (get && route === 'vehicles') reply(res, 'vehicle.list', query());
    else if (get && route === 'vehicle') reply(res, 'vehicle.inspect', { id: query().id });
    else if (get && route === 'vehicle-history') reply(res, 'history.list', {});
    else if (get && route === 'vehicle-live') livePoll(res, query());
    else if (req.method === 'POST' && route === 'vehicle-texture') {          // imagem em base64: pedido maior que os comandos
      reply(res, 'vehicle.texture-add', (await body(req, 6 * 1024 * 1024)) || {});
    }
    else if (req.method === 'POST' && route === 'vehicle-telemetry') await telemetryPost(req, res);
    else if (req.method === 'POST' && route === 'vehicle-command') {
      const b = await body(req, 256 * 1024);
      if (b && IMPORT.includes(b.command)) importer(res, b.command, b.args || {});
      else if (b && Object.hasOwn(liveCommands, b.command)) await liveRun(res, b.command, b.args || {});
      else reply(res, b && b.command, (b && b.args) || {});
    } else return false;
    return true;
  }
  handle.index = () => core.run('vehicle.index');
  handle.run = (command, args) => core.run(command, args);               // rotas antigas save-vehicle-*
  return handle;
};
