'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const { validateSkeleton } = require('../editor/skeleton-model');
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-skeleton-test-'));
  const api = require('../app/engine-api')({ root: temp, engine: path.resolve(__dirname, '..') });
  const server = http.createServer((req, res) => { if (!api(req, res)) { res.writeHead(404); res.end(); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/__engine/';
  const doc = { version: 1, skin: 'test_skin', bones: [{ id: 0, name: 'root', parent: null, pos: [0,0,0], rot: [0,0,0,1], scale: [1,1,1], inverse: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], length: .1, collection: 'body', limits: [[-180,180],[-180,180],[-180,180]], target: null }], weights: [[[0,1]]], sockets: [] };
  try {
    assert(validateSkeleton(doc).ok);
    const post = () => fetch(base + 'save-skeleton', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(doc) }).then(r => r.json());
    assert((await post()).ok); assert.deepStrictEqual((await fetch(base + 'skeleton?skin=test_skin').then(r => r.json())).data, doc);
    doc.bones[0].length = .2; assert((await post()).ok); assert(fs.readdirSync(path.join(temp, 'data', '.backup', 'skeletons')).length === 1);
    doc.weights[0][0][1] = .2; assert(!(await post()).ok);
    assert((await fetch(base + 'skeleton?skin=..%2Foutside').then(r => r.json())).ok === false);
    console.log('Skeleton API: save/load, backup, invalid weights and path validation OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (path.dirname(temp) !== path.resolve(os.tmpdir()) || !path.basename(temp).startsWith('neon-skeleton-test-')) throw new Error('Invalid temporary path');
    fs.rmSync(temp, { recursive: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
