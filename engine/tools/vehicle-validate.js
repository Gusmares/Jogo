// NEON ENGINE — diagnóstico de veículos: estrutura, física, dados, arquivos e referências. Só lê; quem grava é o vehicle-core
// (vehicle.fix, pelos comandos de sempre). Uso direto: node engine/tools/vehicle-validate.js [id ...]  (sem IDs = catálogo inteiro)
// Problema: { severity: error|warning|info, category, code, path, message, target (item da árvore do Studio), fix?: { id, label } }
// "error" é crítico: impede publicar o veículo como "ready".
'use strict';
const fs = require('fs'), path = require('path');

const WHEEL_GAP = 0.04, AXLE_GAP = 0.02, WIDE = 1.6, NARROW = 0.7, TRACK_TO_WIDTH = 1.18;
const SEVERITY = { error: 0, warning: 1, info: 2 };
const isVec = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const round = v => Math.round(v * 1000) / 1000;
const m = v => (Math.abs(v) < .0005 ? 0 : v).toFixed(2).replace('.', ',') + ' m';
const cm = v => (v * 100).toFixed(1).replace('.', ',') + ' cm';

/* limites dos vértices usados por uma malha (posição, normal, UV e depois os índices, como em buildBinGeo) */
function meshBounds(folder, mesh) {
  if (!mesh || typeof mesh.file !== 'string' || path.basename(mesh.file) !== mesh.file || !Number.isSafeInteger(mesh.verts) || mesh.verts < 3
    || !Number.isSafeInteger(mesh.indices) || mesh.indices < 3 || mesh.indices % 3) throw Error('descritor de malha inválido');
  let data;
  try { data = fs.readFileSync(path.join(folder, mesh.file)); }
  catch (e) { throw Error(e.code === 'ENOENT' ? 'arquivo ausente (' + mesh.file + ')' : e.message); }
  const start = mesh.verts * 32;
  if (data.length < start + mesh.indices * 4) throw Error('arquivo de geometria truncado');
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], seen = new Uint8Array(mesh.verts);
  for (let i = 0; i < mesh.indices; i++) {
    const vertex = data.readUInt32LE(start + i * 4);
    if (vertex >= mesh.verts) throw Error('índice de vértice fora da malha');
    if (seen[vertex]) continue;
    seen[vertex] = 1;
    for (let axis = 0; axis < 3; axis++) {
      const value = data.readFloatLE(vertex * 12 + axis * 4);
      if (!Number.isFinite(value)) throw Error('coordenada não finita');
      if (value < min[axis]) min[axis] = value;
      if (value > max[axis]) max[axis] = value;
    }
  }
  return { min, max };
}

function isGlass(material) {                                            // mesma classificação do jogo
  return !!material && !!(material.glass || /^(vidro|vidros|glass|windscreen|windshield)/i.test(material.tex || '')
    || (!material.tex && material.opacity > 0 && material.opacity < .82 && Array.isArray(material.color) && material.color.every(v => v <= 60)));
}

/* entradas dos reparos que não casam mais com o modelo (o jogo as ignora e o Studio não consegue gravar por cima) */
function staleRepair(man, repair) {
  const clean = JSON.parse(JSON.stringify(repair)), stale = [], count = (man.materials || []).length;
  const drop = (table, key, what) => { delete clean[table][key]; stale.push(what + ' ' + key); };
  for (const i of Object.keys(clean.wheels || {})) if (!(man.wheels || [])[i]) drop('wheels', i, 'roda');
  for (const [k, part] of Object.entries(clean.parts || {})) if (man.meshes?.[part.mesh]?.verts !== part.verts) drop('parts', k, 'peça');
  for (const [k, label] of Object.entries(clean.labels || {})) if (man.meshes?.[k.split(':')[0]]?.verts !== label.verts) drop('labels', k, 'nome');
  for (const [i, x] of Object.entries(clean.materials || {})) if (+i >= count || (x.like !== undefined && x.like >= count)) drop('materials', i, 'material');
  if (clean.door && (!man.door || !man.meshes?.door)) { delete clean.door; stale.push('porta'); }
  if (clean.steering?.ranges?.some(r => man.meshes?.[r.mesh]?.verts !== r.verts)) { delete clean.steering; stale.push('volante'); }
  for (const k of ['parts', 'labels', 'materials']) if (clean[k] && !Object.keys(clean[k]).length) delete clean[k];
  clean.wheels = clean.wheels || {};
  return { stale, clean };
}

/* env: { modelDir, own (definição ou null), resolved (herança resolvida ou null), man, hash, repair, kind, mapUses: [arquivos] }
   man = model.json do modelo; devolve { issues, fixes: { <id>: { label, write: 'model'|'definition', args } } } */
function inspectModel(env) {
  const { man, own, resolved = {}, modelDir } = env, issues = [], fixes = {};
  const add = (severity, category, code, message, target = 'root', fix, where = '') => {
    const issue = { severity, category, code, path: where, message, target };
    if (fix) { fixes[fix.id] = fix; issue.fix = { id: fix.id, label: fix.label }; }
    issues.push(issue);
  };
  const asset = resolved.model?.asset, folder = path.join(modelDir, asset);
  const kind = man.kind || 'car', meshes = man.meshes || {}, wheels = Array.isArray(man.wheels) ? man.wheels : [];
  const dims = man.dims || {}, bad = ['len', 'width', 'height'].filter(k => dims[k] !== undefined && !(Number.isFinite(dims[k]) && dims[k] > 0));
  if (bad.length) add('error', 'structure', 'dims', 'Medidas do modelo inválidas: ' + bad.join(', ') + '.');

  /* ---------- malhas e texturas ---------- */
  const required = new Set(['body', 'bodyLod']);
  if (man.door) required.add('door');
  for (const w of wheels) if (w && Number.isInteger(w.set) && w.set >= 0) { required.add('wheel' + w.set); required.add('wheel' + w.set + 'Lod'); }
  const bounds = new Map();
  for (const key of new Set([...required, ...Object.keys(meshes)])) {
    const severity = /(Lod|Mid)$/.test(key) ? 'warning' : 'error';
    if (!meshes[key]) { add(severity, 'structure', 'mesh-missing', 'Malha ausente: ' + key + '.'); continue; }
    try { bounds.set(key, meshBounds(folder, meshes[key])); }
    catch (e) { add(severity, 'assets', 'mesh-broken', 'Malha ' + key + ': ' + e.message + '.'); }
  }
  const gone = Object.values(man.textures || {}).filter(f => typeof f === 'string' && !fs.existsSync(path.join(folder, f)));
  if (gone.length) add('warning', 'assets', 'texture-missing', gone.length + ' textura(s) ausente(s): ' + gone.slice(0, 3).join(', ') + (gone.length > 3 ? '…' : '') + '.');

  /* ---------- rodas: como o jogo monta (modelo -> reparo -> definição) ---------- */
  const repair = env.repair || null;
  const mounted = [];
  if (!wheels.length) add(kind === 'car' || kind === 'bike' || kind === 'bus' ? 'warning' : 'info', 'structure', 'no-wheels', 'Modelo sem rodas separadas.');
  wheels.forEach((wheel, i) => {
    const label = 'Roda ' + (i + 1);
    if (!wheel || !isVec(wheel.pos) || !Number.isInteger(wheel.set) || wheel.set < 0 || !(Number.isFinite(wheel.r) && wheel.r > 0)) {
      add('error', 'structure', 'wheel-invalid', label + ': montagem inválida no modelo.', String(i));
      return;
    }
    const fixed = repair?.wheels?.[i], def = resolved.wheels?.[i];
    const r = def?.radius ?? (fixed && fixed.r > 0 ? fixed.r : wheel.r);
    mounted[i] = { r, front: wheel.front, pos: def?.pos || (isVec(fixed?.pos) ? fixed.pos : wheel.pos) };
    const mesh = bounds.get('wheel' + wheel.set);
    if (!mesh) return;
    const off = Math.max(...[1, 2].map(a => Math.abs(mesh.max[a] + mesh.min[a]) / 2));   // o jogo centra a malha no eixo ao carregar
    if (off > WHEEL_GAP) add('info', 'structure', 'wheel-offcenter', label + ': no arquivo, o desenho está ' + cm(off) + ' fora do eixo. O jogo centra sozinho.', String(i));
    const gap = r * (1 - (mesh.max[1] - mesh.min[1]) / 2 / wheel.r);     // o visual é escalado junto com o raio
    if (Math.abs(gap) > WHEEL_GAP) {
      add('warning', 'structure', 'wheel-contact', label + (gap > 0 ? ': o pneu desenhado fica ' + cm(gap) + ' acima' : ': o pneu desenhado afunda ' + cm(-gap) + ' abaixo')
        + ' do apoio da física (raio ' + m(r) + '). Sem correção automática: mudar o raio escala o desenho junto; ajuste a posição no Studio ou o arquivo de origem.', String(i));
    }
  });
  for (const front of [true, false]) {
    const radii = mounted.filter(w => w && w.front === front).map(w => w.r);
    if (kind !== 'bike' && radii.length > 1 && Math.max(...radii) - Math.min(...radii) > AXLE_GAP) {
      add('warning', 'physics', 'axle-radius', 'Rodas ' + (front ? 'dianteiras' : 'traseiras') + ' com raios diferentes (' + m(Math.min(...radii)) + ' e ' + m(Math.max(...radii)) + ').',
        String(mounted.findIndex(w => w && w.front === front)));
    }
  }

  /* ---------- porta, bancos, vidro ---------- */
  const stale = repair ? staleRepair(man, repair) : null;
  if (man.door) {
    const pivot = repair?.door?.pivot || man.door.pivot, offset = repair?.door?.offset || man.door.offset || [0, 0, 0], door = bounds.get('door');
    if (!isVec(pivot)) add('error', 'structure', 'door-pivot', 'Pivô da porta inválido.', 'door');
    else if (door) {
      const range = [0, 1, 2].map(i => {                              // a dobradiça pode ficar um pouco fora da geometria
        const lo = door.min[i] + offset[i], hi = door.max[i] + offset[i], margin = Math.max(.12, (hi - lo) * .15);
        return { lo: lo - margin, hi: hi + margin };
      });
      const outside = [0, 1, 2].filter(i => pivot[i] < range[i].lo || pivot[i] > range[i].hi);
      if (outside.length) {
        const far = Math.max(...outside.map(i => Math.max(range[i].lo - pivot[i], pivot[i] - range[i].hi)));
        const next = pivot.map((v, i) => round(Math.min(Math.max(v, range[i].lo), range[i].hi)));
        const fix = far <= .5 && !stale?.stale.length ? {
          id: 'door-pivot', label: 'Trazer o pivô para a porta', write: 'model',
          args: { repair: { ...(repair || { wheels: {} }), door: { pivot: next, offset: [...offset] } } }
        } : null;
        add('warning', 'structure', 'door-pivot', 'Pivô da porta longe da porta: ' + outside.map(i => 'XYZ'[i] + ' ' + m(pivot[i]) + ' (porta de ' + m(door.min[i] + offset[i]) + ' a ' + m(door.max[i] + offset[i]) + ')').join(', ')
          + (fix ? '.' : '. Confira a geometria da porta antes de mover o pivô.'), 'door', fix);
      }
    }
  }
  if ((kind === 'car' || kind === 'bus') && !isVec(man.seats?.driver) && !resolved.anchors?.['seat-driver']) {
    add('warning', 'structure', 'no-driver-seat', 'Sem posição do banco do motorista.', 'anchor:seat-driver');
  }
  const glass = ['body', 'door'].some(k => bounds.has(k) && (meshes[k].groups || []).some(g => Array.isArray(g) && g[1] > 0
    && (repair?.materials?.[g[2]]?.finish === 'glass' || (!repair?.materials?.[g[2]]?.finish && isGlass(man.materials?.[g[2]])))));
  if (kind !== 'bike' && bounds.has('body') && !glass) add('info', 'structure', 'no-glass', 'Nenhum material reconhecido como vidro (veja Materiais).', 'material:0');

  /* ---------- colisão: círculos no plano, comparados com a bitola ---------- */
  const xs = mounted.filter(Boolean).map(w => w.pos[0]), track = xs.length >= 4 ? Math.max(...xs) - Math.min(...xs) : 0;
  if (kind !== 'bike' && track > .5 && dims.width > 0 && dims.len > 0) {
    const col = resolved.colliders || {}, cr = col.radius ?? Math.min(Math.max(dims.width / 2 * .95, .4), 1.6), ratio = 2 * cr / track;
    if (ratio > WIDE || ratio < NARROW) {
      const radius = round(Math.min(Math.max(track * TRACK_TO_WIDTH / 2, .4), 1.6)), halfLength = round(Math.max(0, dims.len / 2 - radius));
      const mine = own?.colliders, label = 'Usar raio de colisão ' + m(radius);
      const fix = Math.abs(radius - cr) > .01 ? { id: 'collider', label, write: mine && own.id !== asset ? 'definition' : 'model', args: { colliders: { radius, halfLength } } } : null;
      add('warning', 'physics', 'collider-width', 'Colisão ' + (ratio > WIDE ? 'larga' : 'estreita') + ' demais: ' + m(2 * cr) + ' de largura para rodas a ' + m(track) + ' uma da outra.', 'collision', fix, 'colliders.radius');
    }
    const half = (col.halfLength ?? Math.max(0, dims.len / 2 - cr)) + cr;
    if (half > dims.len * .65 || half < dims.len * .35) {
      add('warning', 'physics', 'collider-length', 'Colisão com ' + m(2 * half) + ' de comprimento num veículo de ' + m(dims.len) + '.', 'collision', null, 'colliders.halfLength');
    }
  }

  /* ---------- dados gravados ---------- */
  if (stale?.stale.length) {
    add('warning', 'data', 'stale-repair', 'Ajustes gravados que não casam mais com o modelo (o jogo ignora): ' + stale.stale.slice(0, 5).join(', ') + (stale.stale.length > 5 ? '…' : '') + '.', 'root',
      { id: 'stale-repair', label: 'Apagar esses ajustes', write: 'model', args: { repair: stale.clean } });
  }
  if (own?.model?.hash && env.hash && own.model.hash !== env.hash) {
    add('warning', 'assets', 'model-changed', 'O modelo mudou desde que o veículo foi registrado: confira rodas, peças e colisão.', 'root',
      { id: 'model-hash', label: 'Registrar o modelo atual como conferido', write: 'definition', args: { patch: { model: { hash: env.hash } } } }, 'model.hash');
  }
  return { issues, fixes };
}

/* referências de gameplay que valem para qualquer veículo, com ou sem modelo */
function inspectUse({ own, resolved, mapUses }) {
  const issues = [], fixes = {};
  if (own?.gameplay?.trafficEnabled && (resolved.status === 'draft' || !resolved.enabled)) {
    fixes['traffic-off'] = { id: 'traffic-off', label: 'Desmarcar o trânsito', write: 'definition', args: { patch: { gameplay: { trafficEnabled: false } } } };
    issues.push({ severity: 'warning', category: 'references', code: 'traffic-ignored', path: 'gameplay.trafficEnabled', target: 'root',
      message: 'Marcado para o trânsito, mas não circula (' + (resolved.enabled ? 'é rascunho' : 'está desativado') + ').', fix: { id: 'traffic-off', label: fixes['traffic-off'].label } });
  }
  if (mapUses.length && resolved && !resolved.enabled) {
    issues.push({ severity: 'warning', category: 'references', code: 'map-disabled', path: 'enabled', target: 'root', message: 'Está desativado, mas é usado no mapa (' + mapUses.join(', ') + '): não vai aparecer.' });
  }
  return { issues, fixes };
}

const sortIssues = issues => issues.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
const countIssues = issues => ({ error: 0, warning: 0, info: 0, ...issues.reduce((acc, i) => ({ ...acc, [i.severity]: (acc[i.severity] || 0) + 1 }), {}) });

module.exports = { inspectModel, inspectUse, sortIssues, countIssues, meshBounds, staleRepair };

if (require.main === module) {
  try {
    const core = require('./vehicle-core').createVehicleCore({ root: require('./project').projectRoot() });
    const ids = process.argv.slice(2);
    const results = ids.length ? ids.map(id => core.run('vehicle.validate', { id })) : core.run('vehicle.validate', { all: true }).results;
    for (const r of results) {
      if (!ids.length && !r.counts.error && !r.counts.warning) continue;
      console.log(r.id + ' — ' + r.counts.error + ' erro(s), ' + r.counts.warning + ' aviso(s)');
      for (const i of r.issues) console.log('  ' + { error: 'ERRO ', warning: 'AVISO', info: 'INFO ' }[i.severity] + '  ' + i.message + (i.fix ? '  [correção: ' + i.fix.id + ']' : ''));
    }
    const total = results.reduce((s, r) => ({ error: s.error + r.counts.error, warning: s.warning + r.counts.warning }), { error: 0, warning: 0 });
    console.log('\n' + results.length + ' analisados: ' + total.error + ' erro(s), ' + total.warning + ' aviso(s).');
    if (total.error) process.exitCode = 1;
  } catch (e) { console.error('Falha no diagnóstico: ' + e.message); process.exitCode = 1; }
}
