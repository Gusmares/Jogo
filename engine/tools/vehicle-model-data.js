// NEON ENGINE — validação dos dados por modelo que o Vehicle Studio grava: reparos, eixos de tração/esterço e pontos mapeados.
'use strict';

function normalizeVehicleRepair(repair) {
  const vec = (value, limit) => {
    if (!Array.isArray(value) || value.length !== 3 || value.some(n => !Number.isFinite(n) || Math.abs(n) > limit)) {
      throw Error('Coordenadas de reparo inválidas.');
    }
    return value.map(n => Math.round(n * 1000) / 1000);
  };
  if (!repair || !repair.wheels || typeof repair.wheels !== 'object' || Array.isArray(repair.wheels)) throw Error('Reparo inválido.');
  const wheels = {};
  for (const [index, wheel] of Object.entries(repair.wheels)) {
    if (!/^(0|[1-9]\d?)$/.test(index) || !Number.isFinite(wheel?.r) || wheel.r < .1 || wheel.r > 3) throw Error('Roda ou raio inválido.');
    const entry = wheels[index] = { pos: vec(wheel.pos, 30), r: wheel.r };
    if (wheel.rot !== undefined) entry.rot = vec(wheel.rot, 360);
    if (wheel.width !== undefined) {
      if (!Number.isFinite(wheel.width) || wheel.width < .05 || wheel.width > 10) throw Error('Largura de roda inválida.');
      entry.width = Math.round(wheel.width * 1000) / 1000;
    }
  }
  const data = { wheels };
  const table = (value, what) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 500) throw Error(what + ' inválidos.');
    return Object.entries(value);
  };
  const text = (value, key) => {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.length > 60) throw Error('Nome ou grupo inválido: ' + key);
    return value.trim() || undefined;
  };
  /* nome e grupo das peças na árvore do Studio (não mudam o jogo) */
  if (repair.labels !== undefined) {
    const labels = {};
    for (const [key, label] of table(repair.labels, 'Nomes de peça')) {
      if (!/^(body|door):\d{1,8}$/.test(key) || !Number.isInteger(label?.verts) || label.verts <= 0) throw Error('Peça inválida: ' + key);
      const name = text(label.name, key), group = text(label.group, key);
      if (name || group) labels[key] = { verts: label.verts, ...(name && { name }), ...(group && { group }) };
    }
    if (Object.keys(labels).length) data.labels = labels;
  }
  /* substituição de material: aparência copiada de outro, acabamento e cor */
  if (repair.materials !== undefined) {
    const materials = {};
    const index = value => Number.isInteger(value) && value >= 0 && value < 1000;
    for (const [key, m] of table(repair.materials, 'Materiais')) {
      if (!/^(0|[1-9]\d{0,2})$/.test(key) || typeof m?.tex !== 'string' || m.tex.length > 120 || (m.like !== undefined && !index(m.like))
        || (m.finish !== undefined && !['glass', 'paint', 'solid'].includes(m.finish))
        || (m.color !== undefined && !(Array.isArray(m.color) && m.color.length === 3 && m.color.every(n => Number.isInteger(n) && n >= 0 && n <= 255)))) {
        throw Error('Material inválido: ' + key);
      }
      const entry = { tex: m.tex };
      for (const k of ['like', 'finish', 'color']) if (m[k] !== undefined) entry[k] = m[k];
      if (Object.keys(entry).length > 1) materials[key] = entry;
    }
    if (Object.keys(materials).length) data.materials = materials;
  }
  if (repair.parts !== undefined) {
    if (!repair.parts || typeof repair.parts !== 'object' || Array.isArray(repair.parts) || Object.keys(repair.parts).length > 500) throw Error('Peças inválidas.');
    const parts = {};
    for (const [key, part] of Object.entries(repair.parts)) {
      const ints = [part?.start, part?.count, part?.verts];
      if (!/^(body|door):\d{1,8}$/.test(key) || part?.mesh !== key.split(':')[0] || part.start !== Number(key.split(':')[1])
        || !ints.every(n => Number.isInteger(n) && n >= 0) || !part.count || part.start + part.count > part.verts) throw Error('Peça inválida: ' + key);
      const scale = vec(part.scale, 10);
      if (scale.some(n => n < .05)) throw Error('Escala inválida: ' + key);
      parts[key] = { name: String(part.name || key).slice(0, 80), mesh: part.mesh, start: part.start, count: part.count, verts: part.verts,
        pivot: vec(part.pivot, 30), pos: vec(part.pos, 30), rot: vec(part.rot, 360), scale };
    }
    if (Object.keys(parts).length) data.parts = parts;
  }
  const between = (value, min, max, what) => {
    if (!Number.isFinite(value) || value < min || value > max) throw Error(what + ': use um número de ' + min + ' a ' + max + '.');
    return Math.round(value * 1000) / 1000;
  };
  if (repair.door) {
    data.door = { pivot: vec(repair.door.pivot, 30), offset: vec(repair.door.offset, 10) };
    if (repair.door.angle !== undefined) data.door.angle = between(repair.door.angle, 20, 110, 'Abertura da porta');
  }
  /* volante que gira no jogo: faixas de vértices das peças, centro, inclinação da coluna e quantas vezes o esterço das rodas */
  if (repair.steering) {
    const { ranges, pivot, tilt, ratio } = repair.steering;
    const valid = r => r?.mesh === 'body' && [r.start, r.count, r.verts].every(n => Number.isInteger(n) && n >= 0) && r.count > 0 && r.start + r.count <= r.verts;
    if (!Array.isArray(ranges) || !ranges.length || ranges.length > 16 || !ranges.every(valid)) throw Error('Peças do volante inválidas (só peças da carroceria).');
    data.steering = { ranges: ranges.map(({ mesh, start, count, verts }) => ({ mesh, start, count, verts })), pivot: vec(pivot, 30),
      tilt: between(tilt, 0, 90, 'Inclinação do volante'), ratio: between(ratio, 0, 15, 'Giro do volante') };
  }
  return data;
}

function normalizeVehicleMapping(data) {
  const categories = ['car', 'bike', 'bus', 'truck', 'van', 'other'];
  if (!data || data.version !== 1 || !categories.includes(data.category) || !data.parts || typeof data.parts !== 'object' || Array.isArray(data.parts)) {
    throw Error('Mapeamento de veículo inválido.');
  }
  const parts = {};
  for (const [key, position] of Object.entries(data.parts)) {
    if (!/^(driver-door|front-door|rear-door|engine|wheel-[1-9]\d?|windshield)$/.test(key)
      || !Array.isArray(position) || position.length !== 3 || !position.every(n => Number.isFinite(n) && Math.abs(n) <= 1000)) {
      throw Error('Marcação inválida: ' + key);
    }
    parts[key] = position.map(n => Math.round(n * 1000) / 1000);
  }
  return { version: 1, category: data.category, parts };
}

function normalizeVehicleDrivetrain(settings) {
  if (settings === null) return null;
  if (!settings || !['front', 'rear', 'all'].includes(settings.drive) || !['front', 'rear', 'all'].includes(settings.steer)) {
    throw Error('Configuração de tração ou esterço inválida.');
  }
  return { drive: settings.drive, steer: settings.steer };
}

module.exports = { normalizeVehicleRepair, normalizeVehicleMapping, normalizeVehicleDrivetrain };
