// Gera uma variante local do catálogo com um preset de reparo do projeto.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = require('./project').root();
const { convertVehicle } = require('./convert-dff');

function main(id, replace) {
  if (!/^[a-z0-9_]+$/.test(id || '')) throw Error('Use: node engine/tools/convert-vehicle-variant.js <id> [--replace]');
  const preset = require(path.join(root, 'data', 'vehicle-import-variants.json')).find(entry => entry.id === id);
  if (!preset) throw Error('Preset de variante desconhecido: ' + id);
  const input = require(path.join(root, 'tools', 'auto-catalog.json')).vehicles.find(entry => entry.id === preset.base);
  if (!input) throw Error('Veículo de origem não está no catálogo de importação: ' + preset.base);
  const models = path.join(root, 'assets', 'models');
  const output = path.join(models, id);
  if (replace && (!preset.replaceOriginal || preset.base !== id)) throw Error('O preset não permite substituir o modelo.');
  if (fs.existsSync(output) && !replace) throw Error('O modelo já existe. Use outro identificador ou --replace para um preset de substituição.');
  const original = JSON.parse(fs.readFileSync(path.join(models, preset.base, 'model.json'), 'utf8'));
  const stage = fs.mkdtempSync(path.join(models, '_variant-'));
  try {
    convertVehicle({
      id, name: preset.name || original.name, kind: original.kind, dff: input.dff, txd: input.txd,
      outputDir: stage, handling: original.handling, driveClip: original.driveClip, lodTris: 6000,
      resetFrameTranslation: preset.resetFrameTranslation, workshopParts: preset.workshopParts, cargoLiveries: preset.cargoLiveries,
      trafficWeight: replace ? original.trafficWeight : 0,
      extra: { sourceModelId: replace ? original.sourceModelId : preset.base, source: original.source, service: original.service, unit: original.unit, physics: original.physics }
    });
    const variant = JSON.parse(fs.readFileSync(path.join(stage, 'model.json'), 'utf8'));
    if (!variant.wheels.length || (preset.workshopParts?.length && !variant.workshopParts?.length)
      || (preset.cargoLiveries?.length && variant.cargoLiveries?.length !== preset.cargoLiveries.length)
      || (original.door && !variant.door)) {
      throw Error('A variante perdeu componentes esperados.');
    }
    if (!replace) {
      if (fs.existsSync(output)) throw Error('Outra conversão já publicou a variante.');
      fs.renameSync(stage, output);
      return;
    }
    const backupRoot = path.join(root, 'assets', '.backup', 'vehicles');
    fs.mkdirSync(backupRoot, { recursive: true });
    const backup = path.join(fs.mkdtempSync(path.join(backupRoot, id + '-')), id);
    fs.renameSync(output, backup);
    try { fs.renameSync(stage, output); }
    catch (error) { fs.renameSync(backup, output); throw error; }
    console.log('Versão anterior preservada em ' + backup);
  } finally {
    if (path.dirname(stage) === models && path.basename(stage).startsWith('_variant-')) {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}

try { main(process.argv[2], process.argv.includes('--replace')); }
catch (error) { console.error(error.message); process.exitCode = 1; }
