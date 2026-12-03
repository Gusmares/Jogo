/* Gera data/vehicle-damage-parts.json: faixas de vértices (body.bin) das peças que o dano destaca do carro
   (capô, porta-malas, para-choques dianteiro e traseiro). Reaproveita data/vehicle-access-parts.json (capô/tampa) e lê os
   nomes dos nós do DFF (engine/tools/vehicle-parts) para achar os para-choques.
   Uso: node projects/neon-coast/tools/build-vehicle-damage-parts.js */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { vehicleParts } = require('../../../engine/tools/vehicle-parts');
const root = path.resolve(__dirname, '..');
const access = JSON.parse(fs.readFileSync(path.join(root, 'data/vehicle-access-parts.json'), 'utf8'));
const records = {};
const norm = name => name.replace(/:\d+$/, '').toLowerCase();
for (const id of fs.readdirSync(path.join(root, 'assets/models')).sort()) {
  if (!/^[a-z0-9_]+$/.test(id)) continue;
  let parts;
  try { parts = vehicleParts(id).parts.filter(part => part.mesh === 'body'); } catch (error) { continue; }
  if (!parts.length) continue;
  const ranges = list => list.map(({ start, count }) => [start, count]);
  const withChildren = roots => {                       // peças presas ao para-choque (placa, faixa) acompanham
    const attached = new Set(roots), names = new Set(roots.map(part => part.name));
    for (let changed = true; changed;) {
      changed = false;
      for (const part of parts) if (!attached.has(part) && names.has(part.parent) && !/^_/.test(part.name)) { attached.add(part); names.add(part.name); changed = true; }
    }
    return [...attached];
  };
  const bump = re => withChildren(parts.filter(part => re.test(norm(part.name)) && !/dam/.test(norm(part.name))));
  const front = bump(/^(?:bump_front|front_?bump(?:er)?|bumper_?f(?:ront)?)(?:_ok)?$/);
  const rear = bump(/^(?:bump_rear|rear_?bump(?:er)?|bumper_?r(?:ear)?)(?:_ok)?$/);
  const a = access[id] || {};
  const rec = { verts: parts[0].verts };
  if (a.hood && a.verts === rec.verts) rec.hood = a.hood;
  if (a.trunk && !a.rearDoors && a.verts === rec.verts) rec.trunk = a.trunk;
  if (front.length) rec.bumperF = ranges(front);
  if (rear.length) rec.bumperR = ranges(rear);
  if (Object.keys(rec).length > 1) records[id] = rec;
}
const lines = Object.entries(records).map(([id, record]) => '  ' + JSON.stringify(id) + ': ' + JSON.stringify(record));
fs.writeFileSync(path.join(root, 'data/vehicle-damage-parts.json'), '{\n' + lines.join(',\n') + '\n}\n');
console.log(Object.keys(records).length + ' modelos com peças de dano.');
