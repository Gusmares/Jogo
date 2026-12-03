'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const Model = require('../editor/police-profile-model.js');

assert(Model.validate(Model.DEFAULTS).ok);
assert.strictEqual(Model.validate({ version: 1, units: { rp: { cruiseMin: 18, cruiseMax: 12, chaseSpeed: 24 } } }).ok, false, 'mínimo não pode superar máximo');
assert.strictEqual(Model.validate({ version: 1, units: { unknown: { cruiseMin: 1, cruiseMax: 2, chaseSpeed: 3 } } }).ok, false, 'unidade fora do catálogo é bloqueada');
const variant = { cruiseMin: 15, cruiseMax: 19, chaseSpeed: 38 };
const withRP = rp => ({ version: 1, units: { rp } });
assert.strictEqual(Model.validate(withRP({ useVariant: true })).ok, false);
assert.strictEqual(Model.validate(withRP({ useVariant: 'true', variant })).ok, false);
assert.strictEqual(Model.validate(withRP({ variant: { chaseSpeed: 38 } })).ok, false);
assert.strictEqual(Model.validate(withRP({ variant: { ...variant, cruiseMin: 20 } })).ok, false);

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'projects', 'neon-coast', 'js', 'entities', 'police.js'), 'utf8');
const from = source.indexOf('function applyPoliceProfiles('), to = source.indexOf('window.NEON_POLICE_PROFILES', from);
const context = { UNITS: { rp: { cruise: [11, 14], chase: 24 }, tor: { cruise: [13, 16], chase: 26 } }, policeProfileReady: false };
vm.runInNewContext(source.slice(from, to), context);
const base = { cruiseMin: 10, cruiseMax: 16, chaseSpeed: 31 };
context.applyPoliceProfiles(withRP(base));
assert.strictEqual(context.policeProfileReady, true);
assert.strictEqual(context.UNITS.rp.chase, 31);
context.applyPoliceProfiles(withRP({ ...base, variant }));
assert.strictEqual(context.UNITS.rp.chase, 31);
context.applyPoliceProfiles(withRP({ ...base, variant, useVariant: true }));
assert.deepStrictEqual(Array.from(context.UNITS.rp.cruise), [15, 19]);
assert.strictEqual(context.UNITS.rp.chase, 38);
assert.strictEqual(context.UNITS.tor.chase, 26);
context.applyPoliceProfiles(withRP({ ...base, variant, useVariant: false }));
assert.deepStrictEqual(Array.from(context.UNITS.rp.cruise), [10, 16]);
assert.strictEqual(context.UNITS.rp.chase, 31);
context.applyPoliceProfiles(withRP({ ...base, variant: { ...variant, cruiseMax: 4 }, useVariant: true }));
assert.strictEqual(context.UNITS.rp.chase, 31);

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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-police-profiles-'));
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..', '..', 'engine') });
  const server = http.createServer((req, res) => handle(req, res) || res.writeHead(404).end());
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    let response = await request(port, 'GET', 'police-profiles'); assert.strictEqual(response.data.exists, false); assert(response.data.data.units.rp);
    const edited = JSON.parse(JSON.stringify(Model.DEFAULTS)); edited.units.rp.chaseSpeed = 31;
    response = await request(port, 'POST', 'save-police-profiles', edited); assert.strictEqual(response.status, 200);
    edited.units.rp.chaseSpeed = 32;
    edited.units.rp.variant = variant;
    edited.units.rp.useVariant = true;
    response = await request(port, 'POST', 'save-police-profiles', edited); assert.strictEqual(response.status, 200);
    response = await request(port, 'GET', 'police-profiles'); assert.strictEqual(response.data.data.units.rp.chaseSpeed, 32);
    assert.deepStrictEqual(response.data.data.units.rp.variant, variant);
    assert.strictEqual(response.data.data.units.rp.useVariant, true);
    assert.strictEqual(fs.readdirSync(path.join(root, 'data', '.backup', 'police-profiles')).length, 1);
    edited.units.rp.cruiseMin = 59; edited.units.rp.cruiseMax = 10;
    response = await request(port, 'POST', 'save-police-profiles', edited); assert.strictEqual(response.status, 400);

    console.log('police-profiles: API, validação, backup e runtime OK');
  } finally { await new Promise(resolve => server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
