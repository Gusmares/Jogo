// NEON ENGINE — página para ouvir os sons do jogo e trocar o mapeamento (assets/audio/manifest.json).
// Uso: npm run audio            (abra o endereço impresso no navegador; Ctrl+C encerra)
// Só atende este computador (127.0.0.1) e só grava o manifest.json (a versão anterior fica em manifest.json.bak).
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const serve = require('./static-server');

const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '../../projects/neon-coast/assets/audio'));
const MANIFEST = path.join(ROOT, 'manifest.json'), PORT = Number(process.env.PORT) || 8095;
if (!fs.existsSync(MANIFEST)) { console.error('Não achei ' + MANIFEST + '. Rode antes: node engine/tools/audio-import.js "<pasta do mod>"'); process.exit(1); }

const listFiles = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? listFiles(path.join(dir, e.name), base + e.name + '/') : /\.(wav|ogg|mp3)$/i.test(e.name) ? [base + e.name] : []);

const PAGE = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>NEON COAST — sons</title>
<style>body{font:14px system-ui,sans-serif;background:#14161a;color:#e8e8e8;margin:24px;max-width:980px}h2{margin:28px 0 8px;text-transform:capitalize}
.ev{background:#1d2026;border-radius:8px;padding:10px 14px;margin:8px 0}.ev b{font-family:monospace}.ev small{color:#9aa3ad;margin-left:8px}
.row{display:flex;gap:8px;align-items:center;margin:6px 0;flex-wrap:wrap}select,input,button{background:#2a2f37;color:#eee;border:1px solid #444;border-radius:5px;padding:4px 8px}
select{min-width:360px}input[type=number]{width:80px}button{cursor:pointer}header{position:sticky;top:0;background:#14161a;padding:8px 0;display:flex;gap:12px;align-items:center}.vazio{color:#d6a253}</style>
<header><button id="save">Salvar manifest.json</button><button id="stop">Parar sons</button><span id="msg">carregando…</span></header><main id="main"></main>
<script>
let M, FILES, ac, playing = [];
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props || {}); e.append(...kids); return e; };
const say = t => document.getElementById('msg').textContent = t;
const stop = () => { playing.forEach(s => { try { s.stop(); } catch (e) {} }); playing = []; };
async function play(file, volume, loop) {
  stop(); if (!file) return; ac = ac || new AudioContext(); await ac.resume();
  const buf = await ac.decodeAudioData(await (await fetch(file.split('/').map(encodeURIComponent).join('/'))).arrayBuffer());
  const src = ac.createBufferSource(), g = ac.createGain();
  src.buffer = buf; src.loop = loop; g.gain.value = ((M.arquivos[file] || {}).ganho || 1) * volume * 0.5; src.connect(g); g.connect(ac.destination); src.start(); playing.push(src);
  say(file + ' — ' + buf.duration.toFixed(2) + ' s, origem: ' + ((M.arquivos[file] || {}).origem || 'arquivo seu'));
}
function picker(value, onChange) {
  const s = el('select', {}, el('option', { value: '', textContent: '(nenhum)' }), ...FILES.map(f => el('option', { value: f, textContent: f })));
  s.value = value || ''; s.onchange = () => onChange(s.value); return s;
}
function fileRow(value, volume, set, remove, extra) {
  let current = value;
  return el('div', { className: 'row' }, picker(value, v => { current = v; set(v); }),
    el('button', { textContent: '▶ ouvir', onclick: () => play(current, volume(), false) }),
    el('button', { textContent: '⟳ em loop', onclick: () => play(current, volume(), true) }),
    ...(extra ? [extra] : []), el('button', { textContent: 'remover', onclick: remove }));
}
function render() {
  const main = document.getElementById('main'); main.textContent = '';
  for (const [name, title] of [['acelerando', 'Motor acelerando'], ['solto', 'Motor desacelerando']]) {
    const list = M.motor[name] || (M.motor[name] = []), box = el('div', { className: 'ev' }, el('b', { textContent: 'motor.' + name }), el('small', { textContent: title + ' (camadas em ordem de giro: arquivo e rpm gravado)' }));
    list.forEach((l, i) => {
      const rpm = el('input', { type: 'number', value: l.rpm, min: 300, max: 12000, title: 'rpm', onchange: e => { l.rpm = Number(e.target.value) || l.rpm; } });
      box.append(fileRow(l.arquivo, () => 1, v => { l.arquivo = v; }, () => { list.splice(i, 1); render(); }, rpm));
    });
    box.append(el('button', { textContent: '+ camada', onclick: () => { list.push({ arquivo: '', rpm: 3000 }); render(); } }));
    main.append(box);
  }
  let group = '';
  for (const [id, ev] of Object.entries(M.sons)) {
    if (ev.grupo !== group) { group = ev.grupo; main.append(el('h2', { textContent: group })); }
    const vol = el('input', { type: 'range', min: 0, max: 2, step: 0.05, value: ev.volume, oninput: e => { ev.volume = Number(e.target.value); label.textContent = ev.volume.toFixed(2); } });
    const label = el('span', { textContent: Number(ev.volume).toFixed(2) });
    const box = el('div', { className: 'ev' }, el('b', { textContent: id }), el('small', { textContent: ev.descricao || '' }), el('div', { className: 'row' }, 'volume', vol, label));
    if (!ev.arquivos.length) box.append(el('div', { className: 'vazio', textContent: 'sem arquivo (o jogo usa o som antigo ou fica mudo)' }));
    ev.arquivos.forEach((f, i) => box.append(fileRow(f, () => ev.volume, v => { ev.arquivos[i] = v; }, () => { ev.arquivos.splice(i, 1); render(); })));
    box.append(el('button', { textContent: '+ arquivo', onclick: () => { ev.arquivos.push(''); render(); } }));
    main.append(box);
  }
}
document.getElementById('stop').onclick = stop;
document.getElementById('save').onclick = async () => {
  const out = JSON.parse(JSON.stringify(M));
  for (const name in out.motor) out.motor[name] = out.motor[name].filter(l => l.arquivo).sort((a, b) => a.rpm - b.rpm);
  for (const ev of Object.values(out.sons)) ev.arquivos = ev.arquivos.filter(Boolean);
  const r = await fetch('salvar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(out) });
  say(r.ok ? 'Salvo. Reabra o jogo para ouvir.' : 'Erro ao salvar: ' + await r.text());
};
fetch('lista').then(r => r.json()).then(d => { M = d.manifest; FILES = d.files; render(); say(FILES.length + ' arquivos. Para usar um som seu, copie o .wav/.ogg/.mp3 para a pasta de áudio e recarregue a página.'); });
</script></html>`;

const statics = serve(ROOT);
http.createServer((req, res) => {
  const send = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (req.headers.host !== '127.0.0.1:' + PORT && req.headers.host !== 'localhost:' + PORT) return send(403, 'text/plain', 'proibido');
  if (req.method === 'GET' && req.url === '/') return send(200, 'text/html; charset=utf-8', PAGE);
  if (req.method === 'GET' && req.url === '/lista') return send(200, 'application/json', JSON.stringify({ manifest: JSON.parse(fs.readFileSync(MANIFEST, 'utf8')), files: listFiles(ROOT).sort() }));
  if (req.method === 'POST' && req.url === '/salvar' && req.headers['content-type'] === 'application/json') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try {
        const m = JSON.parse(body);
        if (!m.motor || !m.sons || !m.perfis) throw new Error('manifesto incompleto');
        fs.copyFileSync(MANIFEST, MANIFEST + '.bak');
        fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 1));
        send(200, 'text/plain', 'ok');
      } catch (e) { send(400, 'text/plain; charset=utf-8', e.message); }
    });
    return;
  }
  statics(req, res);
}).listen(PORT, '127.0.0.1', () => console.log('Sons do jogo: http://127.0.0.1:' + PORT + '/  (Ctrl+C encerra)'));
