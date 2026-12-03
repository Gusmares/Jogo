// NEON ENGINE — registro de peças de veículo (data/vehicle-parts/<id>.json): schema, dependências, compatibilidade e
// interferência com a carroceria. Só lê; instalar/remover é comando do vehicle-core (part.install / part.remove).
//
// Peça: { schemaVersion: 1, id, name, slot, description?,
//   mass?: kg a mais (ou a menos) no veículo em relação à peça de fábrica,
//   modifiers?: { <parâmetro numérico de CarPhysics.PARAMS>: { mul?, add? } },          (add na unidade do parâmetro)
//   wheel?: { radius? m, width? m, from?: { model, set } },   só no slot "wheels"; "from" = desenho da roda de outro modelo
//   compatibility?: { kinds?: [car|bus|bike], vehicles?: [ids], except?: [ids], factoryRadius?: [mín, máx] m },
//   requires?: [peças que precisam estar instaladas], conflicts?: [peças que não podem estar juntas],
//   body?: { hide?: true, finish?: black|carbon, add?: splitter|diffuser|scoop|wing|ducktail, color?: paint|"#rrggbb" } }
//         só nos encaixes de carroceria: "hide" tira a peça de fábrica, "finish" repinta a parte pintada dela e "add" põe
//         uma peça desenhada por código (js/entities/vehicle-look.js). hide/finish pedem a peça separada no modelo.
// Precedência no veículo: base -> variante -> peças instaladas -> ajustes da definição.
'use strict';
const fs = require('fs'), path = require('path');

/* só encaixes com efeito real no jogo */
const SLOTS = Object.freeze({ wheels: 'Rodas', tires: 'Pneus', suspension: 'Suspensão', brakes: 'Freios', engine: 'Motor',
  frontBumper: 'Para-choque dianteiro', rearBumper: 'Para-choque traseiro', hood: 'Capô', spoiler: 'Aerofólio' });
/* encaixe de carroceria -> peças desenhadas aceitas; "factory" = a parte de fábrica pode ser tirada/repintada */
const BODY_SLOTS = Object.freeze({ frontBumper: { add: ['splitter'], factory: true }, rearBumper: { add: ['diffuser'], factory: true },
  hood: { add: ['scoop'], factory: true }, spoiler: { add: ['wing', 'ducktail'], factory: false } });
/* nome do nó do modelo de origem (DFF ou GLB) -> parte da carroceria; "trunk" só serve para apoiar o aerofólio */
const BODY_NODES = { frontBumper: /^bump(er)?_?front|front.?bump|para.?choque.?(diant|front)/i,
  rearBumper: /^bump(er)?_?(rear|back)|rear.?bump|para.?choque.?tras/i,
  hood: /^(bonnet|hood|capo|capô)(?![a-z])/i, trunk: /^(boot|trunk|porta.?malas)(?![a-z])/i };
/* faixas de vértices (vehicle-parts.js) separadas por parte da carroceria; o filho de uma peça (placa) vai junto */
function bodyRanges(list) {
  const out = {};
  for (const r of list || []) {
    if (r.mesh !== 'body' || /_dam(?![a-z])/i.test(r.name)) continue;
    const key = Object.keys(BODY_NODES).find(k => BODY_NODES[k].test(r.name) || BODY_NODES[k].test(r.parent || ''));
    if (key) (out[key] = out[key] || []).push({ mesh: r.mesh, start: r.start, count: r.count, verts: r.verts });
  }
  return out;
}
const KINDS = ['car', 'bus', 'bike'];
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const fmt = v => String(Math.round(v * 1000) / 1000).replace('.', ',');

/* devolve a lista de problemas de UMA peça (vazia = válida); params = CarPhysics.PARAMS do projeto (ou null) */
function checkPart(part, params) {
  const out = [];
  if (!isObj(part)) return ['A peça precisa ser um objeto.'];
  const only = (v, at, keys) => { for (const k of Object.keys(v)) if (!keys.includes(k)) out.push('Campo desconhecido: ' + at + k + '.'); };
  const num = (v, at, min, max) => { if (!Number.isFinite(v) || v < min || v > max) out.push(at + ' precisa ser um número entre ' + min + ' e ' + max + '.'); };
  const ids = (v, at) => { if (!Array.isArray(v) || v.length > 200 || !v.every(x => typeof x === 'string' && ID.test(x))) out.push(at + ' precisa ser uma lista de IDs.'); };
  only(part, '', ['schemaVersion', 'id', 'name', 'slot', 'description', 'mass', 'modifiers', 'wheel', 'compatibility', 'requires', 'conflicts', 'body']);
  if (part.schemaVersion !== 1) out.push('schemaVersion precisa ser 1.');
  if (typeof part.id !== 'string' || !ID.test(part.id)) out.push('ID inválido.');
  if (typeof part.name !== 'string' || !part.name.trim() || part.name.length > 80) out.push('name: texto de 1 a 80 caracteres.');
  if (part.description !== undefined && (typeof part.description !== 'string' || part.description.length > 500)) out.push('description: texto de até 500 caracteres.');
  if (!has(SLOTS, part.slot)) out.push('slot precisa ser ' + Object.keys(SLOTS).join(', ') + '.');
  if (part.mass !== undefined) num(part.mass, 'mass', -2000, 5000);
  if (part.modifiers !== undefined) {
    if (!isObj(part.modifiers)) out.push('modifiers precisa ser um objeto.');
    else for (const [key, mod] of Object.entries(part.modifiers)) {
      const d = params && params.find(p => p.key === key);
      if (params && (!d || d.type !== 'number')) { out.push('Modificador sem efeito na física: ' + key + '.'); continue; }
      if (key === 'mass') { out.push('Use o campo "mass" para o peso.'); continue; }
      if (!isObj(mod) || (mod.add === undefined && mod.mul === undefined)) { out.push('modifiers.' + key + ' precisa de "mul" e/ou "add".'); continue; }
      only(mod, 'modifiers.' + key + '.', ['add', 'mul']);
      if (mod.add !== undefined) num(mod.add, 'modifiers.' + key + '.add', -1e7, 1e7);
      if (mod.mul !== undefined) num(mod.mul, 'modifiers.' + key + '.mul', .1, 10);
    }
  }
  if (part.wheel !== undefined) {
    if (part.slot !== 'wheels' || !isObj(part.wheel)) out.push('"wheel" só vale no slot wheels.');
    else {
      only(part.wheel, 'wheel.', ['radius', 'width', 'from']);
      if (part.wheel.radius !== undefined) num(part.wheel.radius, 'wheel.radius', .1, 3);
      if (part.wheel.width !== undefined) num(part.wheel.width, 'wheel.width', .05, 2);
      const from = part.wheel.from;
      if (from !== undefined && (!isObj(from) || typeof from.model !== 'string' || !ID.test(from.model) || !Number.isInteger(from.set) || from.set < 0)) out.push('wheel.from precisa de { model, set }.');
    }
  }
  const body = part.body, shape = has(BODY_SLOTS, part.slot) ? BODY_SLOTS[part.slot] : null;
  if (shape && body === undefined) out.push('Peça de carroceria precisa de "body".');
  if (body !== undefined) {
    if (!shape || !isObj(body)) out.push('"body" só vale nos encaixes ' + Object.keys(BODY_SLOTS).join(', ') + '.');
    else {
      only(body, 'body.', ['hide', 'finish', 'add', 'color']);
      if (body.hide !== undefined && body.hide !== true) out.push('body.hide precisa ser true.');
      if (body.finish !== undefined && !['black', 'carbon'].includes(body.finish)) out.push('body.finish precisa ser black ou carbon.');
      if ((body.hide || body.finish) && !shape.factory) out.push('Este encaixe não tem peça de fábrica para tirar ou repintar.');
      if (body.hide && body.finish) out.push('Use body.hide ou body.finish, não os dois.');
      if (body.add !== undefined && !shape.add.includes(body.add)) out.push('body.add neste encaixe aceita ' + shape.add.join(', ') + '.');
      if (body.color !== undefined && !(body.color === 'paint' || /^#[0-9a-f]{6}$/i.test(body.color))) out.push('body.color precisa ser "paint" ou #rrggbb.');
      if (!body.hide && !body.finish && !body.add) out.push('body precisa de hide, finish ou add.');
    }
  }
  const c = part.compatibility;
  if (c !== undefined) {
    if (!isObj(c)) out.push('compatibility precisa ser um objeto.');
    else {
      only(c, 'compatibility.', ['kinds', 'vehicles', 'except', 'factoryRadius']);
      if (c.kinds !== undefined && (!Array.isArray(c.kinds) || !c.kinds.every(k => KINDS.includes(k)))) out.push('compatibility.kinds aceita ' + KINDS.join(', ') + '.');
      if (c.vehicles !== undefined) ids(c.vehicles, 'compatibility.vehicles');
      if (c.except !== undefined) ids(c.except, 'compatibility.except');
      const r = c.factoryRadius;
      if (r !== undefined && (!Array.isArray(r) || r.length !== 2 || !r.every(Number.isFinite) || r[0] > r[1])) out.push('compatibility.factoryRadius precisa ser [mínimo, máximo].');
    }
  }
  for (const k of ['requires', 'conflicts']) if (part[k] !== undefined) { ids(part[k], k); if (Array.isArray(part[k]) && part[k].includes(part.id)) out.push(k + ' não pode citar a própria peça.'); }
  return out;
}

/* ciclos em "requires": devolve as peças que participam de algum */
function cycles(parts) {
  const state = new Map(), bad = new Map();
  (function run() {
    const visit = (id, trail) => {
      if (state.get(id) === 2) return;
      if (state.get(id) === 1) {
        const loop = trail.slice(trail.indexOf(id));
        for (const member of loop) bad.set(member, 'Ciclo de dependências: ' + [...loop, id].join(' -> ') + '.');
        return;
      }
      state.set(id, 1);
      for (const next of parts.get(id).requires || []) if (parts.has(next)) visit(next, [...trail, id]);
      state.set(id, 2);
    };
    for (const id of parts.keys()) visit(id, []);
  })();
  return bad;
}

/* lê data/vehicle-parts/*.json -> { parts: Map das válidas, problems: [{ id, message }] } */
function loadParts(dataDir, params) {
  const dir = path.join(dataDir, 'vehicle-parts'), parts = new Map(), problems = [];
  if (!fs.existsSync(dir)) return { parts, problems };
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const id = file.slice(0, -5);
    let part;
    try { part = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); }
    catch (e) { problems.push({ id, message: 'Arquivo ilegível: ' + e.message }); continue; }
    const bad = checkPart(part, params);
    if (!bad.length && part.id !== id) bad.push('O arquivo ' + file + ' não contém a peça "' + id + '".');
    if (bad.length) problems.push({ id, message: bad.join(' ') });
    else parts.set(id, part);
  }
  for (const [id, message] of cycles(parts)) { parts.delete(id); problems.push({ id, message }); }
  for (let changed = true; changed;) {                                   // dependência que não existe derruba quem depende dela
    changed = false;
    for (const [id, part] of parts) {
      const missing = (part.requires || []).find(r => !parts.has(r));
      if (missing) { parts.delete(id); problems.push({ id, message: 'Depende de uma peça inexistente ou inválida: ' + missing + '.' }); changed = true; }
    }
  }
  return { parts, problems };
}

/* vehicle: { ids: [o veículo, as bases e o modelo], kind?, factoryRadius?, body?: bodyRanges() }
   (sem kind/raio/body = sem assets: não confere esses) */
function compatibility(part, vehicle) {
  const c = part.compatibility || {}, out = [];
  if (c.vehicles && !c.vehicles.some(id => vehicle.ids.includes(id))) out.push('Feita só para: ' + c.vehicles.join(', ') + '.');
  if (c.except && c.except.some(id => vehicle.ids.includes(id))) out.push('Não serve neste veículo.');
  if (c.kinds && vehicle.kind && !c.kinds.includes(vehicle.kind)) out.push('Serve em ' + c.kinds.map(k => ({ car: 'carros', bus: 'ônibus', bike: 'motos' })[k]).join(', ') + '.');
  if (part.body) {
    if (vehicle.kind && vehicle.kind !== 'car') out.push('Peça de carroceria serve só em carros.');
    else if ((part.body.hide || part.body.finish) && vehicle.body && !vehicle.body[part.slot])
      out.push('Este modelo não tem essa parte separada da carroceria.');
  }
  const r = c.factoryRadius;
  if (r && vehicle.factoryRadius && (vehicle.factoryRadius < r[0] - .001 || vehicle.factoryRadius > r[1] + .001))
    out.push('Serve em rodas de fábrica de ' + fmt(r[0]) + ' a ' + fmt(r[1]) + ' m de raio (este tem ' + fmt(vehicle.factoryRadius) + ' m).');
  return out;
}

/* installed = { <slot>: <peça> | null } já resolvido (base + variante) -> [{ slot, message }] */
function checkInstalled(installed, registry, vehicle) {
  const out = [], list = Object.entries(installed || {}).filter(([, id]) => id !== null), ids = list.map(([, id]) => id);
  for (const [slot, id] of list) {
    const add = message => out.push({ slot, message });
    if (!has(SLOTS, slot)) { add('Encaixe desconhecido: ' + slot + '.'); continue; }
    const part = registry.parts.get(id);
    if (!part) { add((registry.problems.find(p => p.id === id)?.message) || 'Peça inexistente: ' + id + '.'); continue; }
    if (part.slot !== slot) add('"' + part.name + '" é do encaixe ' + SLOTS[part.slot] + ', não de ' + SLOTS[slot] + '.');
    for (const reason of compatibility(part, vehicle)) add('"' + part.name + '" é incompatível. ' + reason);
    for (const need of part.requires || []) if (!ids.includes(need)) add('"' + part.name + '" exige a peça "' + (registry.parts.get(need)?.name || need) + '" instalada.');
    for (const other of ids) {
      if (other !== id && ((part.conflicts || []).includes(other) || (registry.parts.get(other)?.conflicts || []).includes(id)) && id < other)
        add('"' + part.name + '" não pode ser usada junto com "' + (registry.parts.get(other)?.name || other) + '".');
    }
  }
  return out;
}

/* o que o jogo precisa de cada peça instalada (vai para data/vehicles/index.json) */
function gameParts(installed, registry) {
  const out = [];
  for (const [slot, id] of Object.entries(installed || {}).sort()) {
    const part = id !== null && registry.parts.get(id);
    if (!part || part.slot !== slot) continue;
    const entry = { id, slot };
    for (const k of ['mass', 'modifiers', 'wheel', 'body']) if (part[k] !== undefined) entry[k] = JSON.parse(JSON.stringify(part[k]));
    out.push(entry);
  }
  return out;
}

function positions(folder, mesh) {
  try {
    const data = fs.readFileSync(path.join(folder, path.basename(mesh.file)));
    const out = new Float32Array(mesh.verts * 3);
    for (let i = 0; i < out.length; i++) out[i] = data.readFloatLE(i * 4);
    return out;
  } catch (e) { return null; }
}
/* largura da malha de um conjunto de roda, em metros (null sem o arquivo) */
function wheelMeshWidth(folder, man, set) {
  const mesh = man.meshes?.['wheel' + set], p = mesh && positions(folder, mesh);
  if (!p) return null;
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < p.length; i += 3) { min = Math.min(min, p[i]); max = Math.max(max, p[i]); }
  return max - min;
}

/* roda nova x carroceria. env: { folder, man, wheels: [{ pos, r, width m }] de fábrica, radius?, width?, travel m }
   Compara com a roda de fábrica: só avisa o que a peça PIORA (o cubo fica onde está no chassi; o carro sobe o que o raio cresce). */
function wheelInterference({ folder, man, wheels, radius, width, travel }) {
  const body = man.meshes?.body && positions(folder, man.meshes.body), out = [];
  if (!body) return out;
  let touching = 0, tight = Infinity, outside = 0;
  for (const wheel of wheels) {
    const [px, py, pz] = wheel.pos, r0 = wheel.r, r1 = radius ?? r0, w0 = wheel.width || .22, w1 = width ?? w0;
    const half = Math.max(w0, w1) / 2, near = [];
    let before = 0, after = 0;
    for (let i = 0; i < body.length; i += 3) {
      const dy = body[i + 1] - py;
      if (dy < 0 || Math.abs(body[i] - px) > half) continue;           // só o para-lama: acima do cubo, na faixa do pneu
      const d = Math.hypot(dy, body[i + 2] - pz);
      if (d < r0 - .005) before++;
      if (d < r1 - .005) after++;
      if (d < Math.max(r0, r1) + .6) near.push(d);
    }
    if (after - before > 6) touching++;
    if (near.length > 10 && r1 > r0 + .001) { near.sort((a, b) => a - b); tight = Math.min(tight, near[10] - r1); }
    const reach = Math.abs(px - (man.centerX || 0)), edge = (man.dims?.width || 0) / 2 + .02;
    if (edge > .02 && reach + w1 / 2 > edge && w1 > w0 + .005) outside = Math.max(outside, reach + w1 / 2 - edge);
  }
  if (touching) out.push({ severity: 'warning', code: 'part-fit-body', message: 'A roda encosta na carroceria em ' + touching + ' das ' + wheels.length + ' posições.' });
  else if (tight < Math.min(.05, travel / 3)) out.push({ severity: 'warning', code: 'part-fit-travel', message: 'Pouca folga no para-lama (' + fmt(Math.max(0, tight) * 100) + ' cm para ' + fmt(travel * 100) + ' cm de curso): a roda pode atravessar quando a suspensão comprime.' });
  if (outside > .01) out.push({ severity: 'warning', code: 'part-fit-width', message: 'A roda passa ' + fmt(outside * 100) + ' cm para fora da largura do veículo.' });
  return out;
}

module.exports = { SLOTS, BODY_SLOTS, bodyRanges, checkPart, loadParts, compatibility, checkInstalled, gameParts, wheelInterference, wheelMeshWidth };
