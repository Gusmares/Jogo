'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

function request(port, method, route, data) {
  return new Promise((resolve, reject) => {
    const body = data === undefined ? null : JSON.stringify(data);
    const req = http.request({ host: '127.0.0.1', port, path: '/__engine/' + route, method, headers: body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {} }, res => {
      let text = ''; res.setEncoding('utf8'); res.on('data', x => text += x); res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }));
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-runtime-inspector-'));
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..', '..', 'engine') });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    let response = await request(port, 'GET', 'runtime-state'); assert.strictEqual(response.data.state, null);
    const snapshot = { player: { x: 10, z: -20, inVehicle: false, wanted: 2 }, police: [{ unit: 'rp', x: 11, z: -19, speed: 24, chase: true, modelId: 'spin_rp' }], officers: [{ unit: 'rp', x: 12, z: -19, speed: 0, chase: true, modelId: 'rp_lapd', state: 'run' }] };
    response = await request(port, 'POST', 'runtime-state', snapshot); assert.strictEqual(response.status, 200);
    response = await request(port, 'GET', 'runtime-state'); assert.strictEqual(response.data.state.police[0].unit, 'rp'); assert.strictEqual(response.data.state.police[0].id, 'vehicle_0'); assert.strictEqual(response.data.state.officers[0].type, 'officer');
    assert.deepStrictEqual(response.data.state.npcs, [], 'snapshots antigos são aceitos');
    const npc = { id: 'npc_4', mode: 'walker', profile: 'scene', x: 13, z: -19, speed: 1.5, baseSpeed: 1.1, modelId: 'civil_1', state: 'normal' };
    snapshot.npcs = [npc];
    response = await request(port, 'POST', 'runtime-state', snapshot); assert.strictEqual(response.status, 200);
    response = await request(port, 'GET', 'runtime-state');
    assert.deepStrictEqual(response.data.state.npcs, [{ ...npc, type: 'npc' }]);
    response = await request(port, 'POST', 'runtime-state', { ...snapshot, npcs: [npc, npc] }); assert.strictEqual(response.status, 400);
    response = await request(port, 'POST', 'runtime-state', { ...snapshot, npcs: [{ ...npc, profile: 'outro' }] }); assert.strictEqual(response.status, 400);
    snapshot.police[0].x = Infinity;
    response = await request(port, 'POST', 'runtime-state', snapshot); assert.strictEqual(response.status, 400);
    console.log('runtime-inspector: snapshot efêmero e validação OK');
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
