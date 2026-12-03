// Lista as peças (nós do DFF de origem) de um veículo já convertido, como faixas de vértices de body.bin / door.bin.
// Não grava nada. Uso: node engine/tools/vehicle-parts.js <id>   (saída em JSON)
'use strict';
const fs = require('fs'), path = require('path');
const root = require('./project').root();
const { convertVehicle } = require('./convert-dff');

const readJson = (file, fallback) => fs.existsSync(path.join(root, file)) ? JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) : fallback;

function vehicleParts(id) {
  if (!/^[a-z0-9_]+$/.test(id || '')) throw Error('Identificador de veículo inválido.');
  const dir = path.join(root, 'assets', 'models', id), man = readJson('assets/models/' + id + '/model.json');
  if (!man) throw Error('Modelo de veículo desconhecido.');
  const record = readJson('assets/models/' + id + '/import.json', null);          // veículo importado: as faixas foram gravadas na importação
  if (record && Array.isArray(record.ranges)) return { id, parts: record.ranges.filter(r => man.meshes[r.mesh]?.verts === r.verts).map(({ key, ...part }) => part) };
  const configs = ['tools/models.json', 'tools/assets.json', 'tools/auto-catalog.json']
    .flatMap(file => { const data = readJson(file, []); return Array.isArray(data) ? data : data.vehicles || []; });
  const preset = readJson('data/vehicle-import-variants.json', []).find(entry => entry.id === id);
  const input = configs.find(entry => entry.id === id) || configs.find(entry => entry.id === preset?.base);
  if (!input?.dff) throw Error('Sem o arquivo DFF de origem: só rodas e porta podem ser ajustadas.');
  const layout = convertVehicle({ ...input, id, kind: man.kind, partsOnly: true,
    resetFrameRotation: preset?.resetFrameRotation || input.resetFrameRotation,
    resetFrameTranslation: preset?.resetFrameTranslation || input.resetFrameTranslation,
    cargoLiveries: preset?.cargoLiveries || input.cargoLiveries });
  const result = [];
  for (const mesh of ['body', 'door']) {
    const info = man.meshes[mesh];
    if (!info) continue;
    const bin = fs.readFileSync(path.join(dir, info.file));
    let start = 0;
    for (const { name, parent, count, first } of layout[mesh]) {
      // confere com o binário publicado: X e Z do primeiro vértice de cada nó
      if (start + count > info.verts || Math.abs(bin.readFloatLE(start * 12) - first[0]) > .002 || Math.abs(bin.readFloatLE(start * 12 + 8) - first[1]) > .002) {
        throw Error('O DFF de origem não corresponde ao modelo convertido (' + name + ').');
      }
      result.push({ mesh, name, parent, start, count, verts: info.verts });
      start += count;
    }
    if (start !== info.verts) throw Error('O DFF de origem não corresponde ao modelo convertido (' + mesh + ').');
  }
  return { id, parts: result };
}

if (require.main === module) {
  try { console.log(JSON.stringify(vehicleParts(process.argv[2]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { vehicleParts };
