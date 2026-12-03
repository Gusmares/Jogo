// NEON ENGINE — gravações de telemetria da pista de testes. Ficam em data/.backup/vehicles/telemetry/ do projeto
// (fora do git, do executável e do servidor de arquivos). Nunca sobrescreve nem apaga: uma gravação, um arquivo.
// Usado pela API do editor (vehicle.telemetry) e pela CLI (telemetry).
'use strict';
const fs = require('fs'), path = require('path');
const { VehicleError } = require('./vehicle-core');

/* as mesmas de js/world/test-track.js (test-vehicle-track.js confere) */
const STATIONS = Object.freeze(['aceleracao', 'frenagem', 'curva', 'suspensao', 'terra', 'cidade', 'patio']);
const NAME = /^[a-z0-9_-]{1,140}$/, ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_ROWS = 3600, MAX_COLUMNS = 120, LISTED = 50;
const fail = (code, message) => { throw new VehicleError(code, message); };
const folder = root => path.join(root, 'data', '.backup', 'vehicles', 'telemetry');
const text = (value, max = 120) => typeof value === 'string' && value.length > 0 && value.length <= max;
const rowOk = (row, length) => Array.isArray(row) && row.length === length && row.every(Number.isFinite);
const columnsOk = columns => Array.isArray(columns) && columns.length > 0 && columns.length <= MAX_COLUMNS
  && columns.every(c => c && text(c.key, 40) && typeof c.unit === 'string' && c.unit.length <= 80);

function check(recording) {
  const r = recording || {};
  const ok = r.kind === 'neon-telemetry' && r.version === 1 && r.vehicle && ID.test(r.vehicle.id) && STATIONS.includes(r.station) && text(r.createdAt, 40)
    && columnsOk(r.columns) && Array.isArray(r.rows) && r.rows.length > 1 && r.rows.length <= MAX_ROWS && r.rows.every(row => rowOk(row, r.columns.length))
    && r.summary && typeof r.summary === 'object' && Object.values(r.summary).every(Number.isFinite);
  if (!ok) fail('invalid', 'Gravação de telemetria inválida.');
  return r;
}
function checkLive(sample) {
  const s = sample || {};
  if (!(/^[a-z0-9]{1,16}$/.test(s.client || '') && columnsOk(s.columns) && rowOk(s.row, s.columns.length) && STATIONS.includes(s.station))) fail('invalid', 'Amostra de telemetria inválida.');
  return { client: s.client, vehicle: String(s.vehicle || '').slice(0, 64), station: s.station, recording: !!s.recording, columns: s.columns, row: s.row };
}
function save(root, recording) {
  const r = check(recording), dir = folder(root);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const base = [r.vehicle.id, r.station, stamp].join('_');
  for (let n = 1; n < 100; n++) {
    const name = n > 1 ? base + '-' + n : base;
    try { fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(r), { flag: 'wx' }); return name; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  fail('conflict', 'Muitas gravações no mesmo segundo.');
}
function read(root, name) {
  if (!NAME.test(name || '')) fail('invalid', 'Nome de gravação inválido.');
  const file = path.join(folder(root), name + '.json');
  if (!fs.existsSync(file)) fail('not_found', 'Gravação não encontrada: ' + name);
  return { name, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
}
const brief = r => ({ name: r.name, vehicle: r.vehicle, station: r.station, createdAt: r.createdAt, physicsMode: r.physicsMode, trackVersion: r.trackVersion, samples: r.rows.length, summary: r.summary });
/* as mais novas primeiro */
function list(root, id) {
  const dir = folder(root), out = [];
  if (!fs.existsSync(dir)) return out;
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json') && NAME.test(f.slice(0, -5)) && (!id || f.startsWith(id + '_')))
    .map(f => ({ name: f.slice(0, -5), time: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.time - a.time || b.name.localeCompare(a.name));
  for (const { name } of files) {
    let recording;
    try { recording = read(root, name); } catch (e) { continue; }
    if (!id || recording.vehicle.id === id) out.push(brief(recording));
    if (out.length >= LISTED) break;
  }
  return out;
}
function compare(root, first, second) {
  const a = brief(read(root, first)), b = brief(read(root, second));
  const diff = Object.fromEntries(Object.keys(a.summary).filter(k => k in b.summary).map(k => [k, Number((b.summary[k] - a.summary[k]).toFixed(3))]));
  return { a, b, diff, sameStation: a.station === b.station };
}

module.exports = { STATIONS, folder, checkLive, save, read, list, compare };
