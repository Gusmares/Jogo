// Fase 3C: o canal da edição ao vivo (API do editor <-> janela de teste), num projeto sintético temporário.
//   node engine/tools/test-vehicle-live.js
'use strict';
const assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-live-'));
const at = rel => path.join(root, rel);
const write = (rel, data) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), typeof data === 'string' ? data : JSON.stringify(data)); };
write('neon.project.json', { name: 'teste' });
write('assets/models/gol/model.json', { name: 'Gol', kind: 'car', wheels: [] });
write('js/entities/car-physics-core.js', fs.readFileSync(path.resolve(__dirname, '../../projects/neon-coast/js/entities/car-physics-core.js'), 'utf8'));
write('js/entities/car-factory-specs.js', fs.readFileSync(path.resolve(__dirname, '../../projects/neon-coast/js/entities/car-factory-specs.js'), 'utf8'));
const snapshot = () => fs.readdirSync(root, { recursive: true }).sort()
  .map(f => fs.statSync(at(f)).isFile() ? f + ':' + fs.readFileSync(at(f), 'utf8') : f).join('|');

async function main() {
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..'), careerFiles: [] });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const url = 'http://127.0.0.1:' + server.address().port + '/__engine/';
  const get = route => fetch(url + route).then(r => r.json());
  const command = (name, args) => fetch(url + 'vehicle-command', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command: name, args }) }).then(async r => ({ status: r.status, ...await r.json() }));
  const before = snapshot();
  try {
    assert.deepStrictEqual((await command('vehicle.live-status')).windows, []);
    let out = await command('vehicle.live-apply', { id: 'gol', handling: { mass: 2000 } });
    assert.strictEqual(out.seq, 1); assert.deepStrictEqual(out.windows, []);
    /* janela nova: só fica sabendo o número atual, não recebe o que veio antes (o teste abre com o que está salvo) */
    out = await get('vehicle-live?client=jogo1');
    assert.deepStrictEqual([out.seq, out.entries], [1, {}]);
    await command('vehicle.live-apply', { id: 'gol', handling: { brakeDecel: 4 }, drivetrain: { drive: 'rear' } });
    out = await get('vehicle-live?client=jogo1&after=1&cars=0');
    assert.deepStrictEqual(out.entries, { gol: { seq: 2, handling: { brakeDecel: 4 }, drivetrain: { drive: 'rear' } } });
    assert.deepStrictEqual((await get('vehicle-live?client=jogo1&after=2&cars=1')).entries, {});
    assert.deepStrictEqual((await command('vehicle.live-status')).windows, [{ client: 'jogo1', applied: 2, cars: 1 }]);
    /* as mesmas regras do salvar */
    for (const bad of [{ handling: { mass: 1 } }, { handling: { naoExiste: 1 } }, { handling: { mass: 'x' } }, { handling: { drive: 'all' } }, { drivetrain: { drive: 'x' } }, { drivetrain: { mass: 2000 } }, { handling: 5 }]) {
      out = await command('vehicle.live-apply', { id: 'gol', ...bad });
      assert.strictEqual(out.status, 422, JSON.stringify(bad));
    }
    assert.strictEqual((await command('vehicle.live-apply', { id: 'nada' })).status, 404);
    assert.strictEqual((await command('vehicle.live-status')).seq, 2, 'recusado não entra no canal');
    const strange = await fetch(url + 'vehicle-live?client=jogo1', { headers: { Origin: 'http://outro.example' } });
    assert.strictEqual(strange.status, 403);
    assert.strictEqual(snapshot(), before, 'nada pode ir para o disco');
  } finally { server.close(); }
}

main().then(() => console.log('Edição ao vivo (canal): OK'), e => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
