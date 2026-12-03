/* Atualiza o mapa de peças articuladas conferindo os modelos convertidos com a origem.
   Uso: node projects/neon-coast/tools/build-vehicle-access-parts.js */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { vehicleParts } = require('../../../engine/tools/vehicle-parts');
const root = path.resolve(__dirname, '..');
const records = {};
const unavailable = [];

for (const id of fs.readdirSync(path.join(root, 'assets/models')).sort()) {
  if (!/^[a-z0-9_]+$/.test(id)) continue;
  let parts;
  try { parts = vehicleParts(id).parts.filter(part => part.mesh === 'body'); }
  catch (error) { unavailable.push(id + ': ' + error.message); continue; }
  if (!parts.length) continue;
  const find = pattern => parts.filter(part => pattern.test(part.name));
  const ranges = list => list.map(({ start, count }) => [start, count]);
  const hood = find(/^(?:bonnet|hood)(?:_ok)?(?::\d+)?$/i);
  const modelDir = path.join(root, 'assets/models', id);
  const manifest = JSON.parse(fs.readFileSync(path.join(modelDir, 'model.json'), 'utf8'));
  const body = fs.readFileSync(path.join(modelDir, manifest.meshes.body.file));
  const extentZ = list => {
    let min = Infinity, max = -Infinity;
    for (const { start, count } of list) {
      for (let i = start; i < start + count; i++) {
        const z = body.readFloatLE(i * 12 + 8);
        min = Math.min(min, z);
        max = Math.max(max, z);
      }
    }
    return [min, max];
  };
  const cargo = find(/^door_t[12]$/i).filter(part => /^door_[lr]b_dummy/i.test(part.parent));
  const leaves = [/^door_rr_ok(?::\d+)?$/i, /^door_lr_ok(?::\d+)?$/i].map(find);
  // Vans costumam chamar as folhas traseiras de portas de passageiro. As portas
  // laterais se estendem em Z e ficam adiante do plano da tampa.
  const rearPair = leaves.every(list => {
    const [min, max] = extentZ(list);
    return list.length && max - min < 0.55 && max < -manifest.dims.len * 0.3;
  });
  const rearDoors = cargo.length === 2 ? cargo.map(part => [part]) : rearPair ? leaves : [];
  const lid = rearDoors.length ? [] : find(/^(?:boot|trunk)(?:_ok)?(?::\d+)?$/i);
  const withChildren = roots => {
    const attached = new Set(roots);
    const names = new Set(roots.map(part => part.name));
    for (let changed = true; changed;) {
      changed = false;
      for (const part of parts) {
        if (!attached.has(part) && names.has(part.parent)) {
          attached.add(part);
          if (!/^_/.test(part.name)) names.add(part.name);
          changed = true;
        }
      }
    }
    return [...attached];
  };
  const lidParts = withChildren(lid);
  if (lid.length) {
    const [min, max] = extentZ(lid);
    // Alguns mods prendem o aerofólio ao chassis na hierarquia. Só associe
    // peças identificadas como aerofólio que se sobrepõem à tampa em Z.
    const spoilers = parts.filter(part => {
      if (!/spoiler|aerof[oó]lio|aerofoil|rear[_ -]?wing/i.test(part.name + ' ' + part.parent)) return false;
      const [start, end] = extentZ([part]);
      return (start + end) / 2 >= min - .25 && (start + end) / 2 <= max + .1 && end - start < 1.2;
    });
    for (const part of withChildren(spoilers)) if (!lidParts.includes(part)) lidParts.push(part);
  }
  const attachedDoors = rearDoors.map(withChildren);
  const trunk = rearDoors.length ? attachedDoors.flat() : lidParts;
  // A Fiorino também traz uma tampa inferior alternativa no mesmo plano das
  // folhas duplas. Essa peça ficaria suspensa dentro do vão com as folhas abertas.
  const trunkOverlay = id === 'br_topfun' && rearDoors.length ? find(/^boot_ok$/i) : [];
  const doors = [/^door_rf_ok$/i, /^door_rr_ok$/i, /^door_lr_ok$/i]
    .map(pattern => ranges(find(pattern).filter(part => !trunk.includes(part)))).filter(list => list.length);
  if (!hood.length && !trunk.length && !doors.length) continue;
  records[id] = {
    verts: parts[0].verts,
    ...(hood.length && { hood: ranges(hood) }),
    ...(trunk.length && { trunk: ranges(trunk), rearZ: Number(extentZ(rearDoors.length ? rearDoors.flat() : lid)[0].toFixed(3)) }),
    ...(lidParts.length > lid.length && { trunkHinge: ranges(lid) }),
    ...(rearDoors.length && { rearDoors: attachedDoors.map(ranges) }),
    ...(trunkOverlay.length && { trunkOverlay: ranges(trunkOverlay) }),
    ...(doors.length && { doors })
  };
}
if (!Object.keys(records).length) throw Error('Nenhum modelo com peças verificadas.');
const lines = Object.entries(records).map(([id, record]) => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(record));
fs.writeFileSync(path.join(root, 'data/vehicle-access-parts.json'), '{\n' + lines.join(',\n') + '\n}\n');
for (const message of unavailable) console.warn(message);
console.log(Object.keys(records).length + ' modelos mapeados.');
