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
      let text = ''; res.setEncoding('utf8'); res.on('data', chunk => text += chunk); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(text) }); } catch (e) { reject(e); } });
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-script-editor-'));
  fs.mkdirSync(path.join(root, 'js', 'gameplay'), { recursive: true });
  fs.writeFileSync(path.join(root, 'js', 'gameplay', 'demo.js'), 'const answer = 42;\n');
  const handle = require('../app/engine-api.js')({ root, engine: path.resolve(__dirname, '..', '..', 'engine') });
  const server = http.createServer((req, res) => handle(req, res) || (res.writeHead(404).end()));
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    let response = await request(port, 'GET', 'scripts');
    assert.strictEqual(response.status, 200); assert.strictEqual(response.data.scripts.length, 1); assert.strictEqual(response.data.scripts[0].file, 'js/gameplay/demo.js');
    response = await request(port, 'GET', 'script?file=' + encodeURIComponent('js/gameplay/demo.js'));
    assert.strictEqual(response.status, 200); assert.strictEqual(response.data.text, 'const answer = 42;\n');
    response = await request(port, 'GET', 'script?file=' + encodeURIComponent('js/../secret.js'));
    assert.strictEqual(response.status, 400, 'bloqueia caminho fora de js/');
    response = await request(port, 'POST', 'save-script', { file: 'js/gameplay/demo.js', text: 'const answer = 84;\n' });
    assert.strictEqual(response.status, 200); assert.strictEqual(fs.readFileSync(path.join(root, 'js', 'gameplay', 'demo.js'), 'utf8'), 'const answer = 84;\n');
    const backups = path.join(root, 'data', '.backup', 'scripts', 'gameplay');
    assert.strictEqual(fs.readdirSync(backups).length, 1); assert.strictEqual(fs.readFileSync(path.join(backups, fs.readdirSync(backups)[0]), 'utf8'), 'const answer = 42;\n');
    response = await request(port, 'POST', 'save-script', { file: 'js/gameplay/demo.js', text: 'const answer = 84;\0' });
    assert.strictEqual(response.status, 400, 'bloqueia bytes nulos');
    response = await request(port, 'POST', 'create-script', { file: 'js/custom/porta.js', text: 'window.portaTeste = true;\n' });
    assert.strictEqual(response.status, 201, JSON.stringify(response.data)); assert.strictEqual(fs.readFileSync(path.join(root, 'js', 'custom', 'porta.js'), 'utf8'), 'window.portaTeste = true;\n');
    response = await request(port, 'POST', 'create-script', { file: 'js/custom/porta.js', text: '' });
    assert.strictEqual(response.status, 400, 'não sobrescreve script existente');
    response = await request(port, 'POST', 'create-script', { file: 'js/custom/ruim.js', text: 'if (' });
    assert.strictEqual(response.status, 400, 'valida sintaxe antes de criar');
    response = await request(port, 'POST', 'create-script', { file: 'js/../fora.js', text: '' });
    assert.strictEqual(response.status, 400, 'bloqueia criação fora de js/');
    console.log('script-editor API: criação, edição e backup OK');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
