#!/usr/bin/env node
'use strict';

// Uso: node engine/tools/diagnose-vehicles.js [id ...]
const fs = require('node:fs');
const path = require('node:path');

const assets = path.resolve(__dirname, '../../projects/neon-coast/assets');
const wheelTolerance = 0.04;
const axes = ['X', 'Y', 'Z'];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function meshBounds(folder, mesh) {
  if (!mesh || typeof mesh.file !== 'string' || path.basename(mesh.file) !== mesh.file ||
      !Number.isSafeInteger(mesh.verts) || mesh.verts < 3 ||
      !Number.isSafeInteger(mesh.indices) || mesh.indices < 3 || mesh.indices % 3) {
    throw new Error('descritor de malha inválido');
  }

  // Mesmo layout de buildBinGeo: posição, normal e UV seguidos pelos índices.
  const data = fs.readFileSync(path.join(folder, mesh.file));
  const indexStart = mesh.verts * 32;
  if (data.length < indexStart + mesh.indices * 4) throw new Error('arquivo de geometria truncado');
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visited = new Uint8Array(mesh.verts);
  for (let i = 0; i < mesh.indices; i++) {
    const vertex = data.readUInt32LE(indexStart + i * 4);
    if (vertex >= mesh.verts) throw new Error('índice de vértice fora da malha');
    if (visited[vertex]) continue;
    visited[vertex] = 1;
    for (let axis = 0; axis < 3; axis++) {
      const position = data.readFloatLE(vertex * 12 + axis * 4);
      if (!Number.isFinite(position)) throw new Error('coordenada não finita');
      min[axis] = Math.min(min[axis], position);
      max[axis] = Math.max(max[axis], position);
    }
  }
  return { min, max };
}

function validPosition(value) {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

function isGlass(material) {
  // Reproduz a classificação do material na visualização do jogo.
  return material && (material.glass ||
    /^(vidro|vidros|glass|windscreen|windshield)/i.test(material.tex || '') ||
    (!material.tex && material.opacity > 0 && material.opacity < 0.82 &&
      Array.isArray(material.color) && material.color.every(value => value <= 60)));
}

function meters(value) {
  return (Math.abs(value) < 0.0005 ? 0 : value).toFixed(3) + ' m';
}

function diagnose(id) {
  const folder = path.join(assets, 'models', id);
  const model = readJson(path.join(folder, 'model.json'));
  const messages = [];
  let alerts = 0;
  const warn = message => { alerts++; messages.push('ALERTA  ' + message); };
  const meshes = model.meshes || {};
  const wheels = Array.isArray(model.wheels) ? model.wheels : [];
  const required = new Set(['body', 'bodyLod']);
  if (model.door) required.add('door');
  for (const wheel of wheels) {
    if (wheel && Number.isInteger(wheel.set) && wheel.set >= 0) {
      required.add('wheel' + wheel.set);
      required.add('wheel' + wheel.set + 'Lod');
    }
  }
  const bounds = new Map();
  for (const key of new Set([...required, ...Object.keys(meshes)])) {
    if (!meshes[key]) {
      warn('Malha ausente: ' + key);
      continue;
    }
    try {
      bounds.set(key, meshBounds(folder, meshes[key]));
    } catch (error) {
      warn('Malha ' + key + ': ' + (error.code === 'ENOENT' ? 'arquivo ausente (' + meshes[key].file + ')' : error.message));
    }
  }

  if (!wheels.length) warn('Manifesto sem rodas separadas.');
  wheels.forEach((wheel, index) => {
    const label = 'Roda ' + (index + 1);
    if (!wheel || !validPosition(wheel.pos) || !Number.isInteger(wheel.set) || wheel.set < 0 ||
        !Number.isFinite(wheel.r) || wheel.r <= 0) {
      warn(label + ': montagem inválida no manifesto.');
      return;
    }
    const mesh = bounds.get('wheel' + wheel.set);
    if (!mesh) return;
    const visual = wheel.pos[1] + mesh.min[1];
    const expected = wheel.pos[1] - wheel.r;
    const delta = visual - expected;
    const measurement = label + ': base visual ' + meters(visual) +
      ', base esperada ' + meters(expected) + ', diferença ' + meters(delta);
    if (Math.abs(delta) > wheelTolerance) warn(measurement);
    else messages.push('        ' + measurement);
  });

  if (model.door) {
    const pivot = model.door.pivot;
    const door = bounds.get('door');
    if (!validPosition(pivot)) warn('Pivô da porta inválido.');
    else if (door) {
      // A dobradiça pode ficar ligeiramente fora da geometria, sobretudo na largura.
      const outside = axes.filter((axis, i) => {
        const margin = Math.max(0.12, (door.max[i] - door.min[i]) * 0.15);
        return pivot[i] < door.min[i] - margin || pivot[i] > door.max[i] + margin;
      });
      if (outside.length) {
        const positions = outside.map(axis => {
          const i = axes.indexOf(axis);
          return axis + ' ' + meters(pivot[i]) + ' (malha de ' + meters(door.min[i]) + ' a ' + meters(door.max[i]) + ')';
        });
        warn('Pivô da porta fora dos limites plausíveis: ' + positions.join(', ') + '.');
      }
    }
  }

  const glass = ['body', 'door'].some(key => bounds.has(key) && Array.isArray(meshes[key].groups) &&
    meshes[key].groups.some(group => Array.isArray(group) && group[1] > 0 && isGlass(model.materials?.[group[2]])));
  if (!glass) messages.push('INFO    Sem vidro reconhecido nas malhas detalhadas disponíveis.');
  return { alerts, messages, name: model.name || id };
}

function main(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Uso: node engine/tools/diagnose-vehicles.js [id ...]');
    console.log('Sem IDs, analisa os carros registrados no catálogo local.');
    return;
  }
  if (args.some(id => !/^[a-z0-9_-]+$/i.test(id))) throw new Error('IDs aceitam apenas letras, números, hífen e sublinhado.');
  const ids = args.length ? [...new Set(args)] : [...new Set(readJson(path.join(assets, 'catalog.json'))
    .vehicles.filter(vehicle => vehicle.kind === 'car').map(vehicle => vehicle.id))];
  if (!ids.length) throw new Error('Nenhum carro encontrado no catálogo local.');
  let affected = 0;
  let alerts = 0;
  let failed = 0;
  for (const id of ids) {
    try {
      const result = diagnose(id);
      console.log(id + ' — ' + result.name + ' (' + result.alerts + ' alertas)');
      for (const message of result.messages) console.log(message);
      if (result.alerts) affected++;
      alerts += result.alerts;
    } catch (error) {
      console.error(id + ' — diagnóstico indisponível: ' + error.message);
      failed++;
    }
  }
  console.log(`\n${ids.length - failed} analisados, ${affected} com alertas (${alerts} no total), ${failed} indisponíveis.`);
  if (failed) process.exitCode = 1;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error('Falha no diagnóstico: ' + error.message);
  process.exitCode = 1;
}
