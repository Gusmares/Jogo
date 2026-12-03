/* NEON COAST — definições de veículo no jogo (data/vehicles/index.json, mantido pelo NEON ENGINE).
   Lógica pura: roda no navegador e no Node. A herança (base -> variante) já vem resolvida no índice; aqui ela é aplicada
   sobre o modelo: model.json -> alinhamento -> reparos antigos do modelo -> definição. Veículo sem definição passa intacto.
   Precedência: modelo -> reparos -> peças instaladas -> o que a definição fixa (rodas, handling).
   Entrada do índice: { asset, name?, base?, status?, enabled?: false, traffic?: bool, weight?, wheels?, colliders?, anchors?, seats?, handling?,
     appearance?, parts?: [{ id, slot, mass?, modifiers?, wheel?: { radius?, width?, from? },
      body?: { hide?, finish?, add?, color? }, ranges?: [{ mesh, start, count, verts }] }] } */
'use strict';
const VehicleDefs = (() => {
  const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
  let entries = Object.create(null);
  const get = id => entries[id] || null;
  /* troca o índice; devolve os ids que mudaram (para descartar o que estiver em cache) */
  function set(index) {
    const next = Object.create(null);
    if (index && index.version === 1 && index.vehicles) {
      for (const [id, e] of Object.entries(index.vehicles)) if (ID.test(id) && e && ID.test(e.asset)) next[id] = e;
    }
    const changed = Object.keys(Object.assign({}, entries, next)).filter(id => JSON.stringify(entries[id]) !== JSON.stringify(next[id]));
    entries = next;
    return changed;
  }
  const asset = id => get(id) ? get(id).asset : id;                 // pasta em assets/models
  const enabled = id => !get(id) || get(id).enabled !== false;
  const marked = e => e.enabled !== false && e.traffic === true && e.status !== 'draft';

  /* peças -> [{ key, add?, mul? }] que a física aplica antes dos ajustes da definição (CarPhysics, c.partModifiers) */
  function partModifiers(parts) {
    const out = [];
    for (const p of parts || []) {
      if (p.mass) out.push({ key: 'mass', add: p.mass });
      for (const [key, mod] of Object.entries(p.modifiers || {})) out.push(Object.assign({ key }, mod));
    }
    return out;
  }
  /* roda trocada pela peça. "donor" = { set, radius, width, flipLeft } quando o desenho vem de outro modelo (só no jogo/editor) */
  function partWheel(wheel, part, wheelWidths, donor, centerX) {
    const next = Object.assign({}, wheel);
    if (donor) {
      const radius = part.radius !== undefined ? part.radius : wheel.r;
      Object.assign(next, { set: donor.set, baseR: donor.radius, r: radius, flip: wheel.pos[0] > centerX ? donor.flipLeft : !donor.flipLeft });
      next.width = part.width !== undefined && donor.width > 0 ? part.width / donor.width : 1;
      return next;
    }
    if (part.radius !== undefined) { next.baseR = wheel.baseR || wheel.r; next.r = part.radius; }
    const native = wheelWidths && wheelWidths[wheel.set];
    if (part.width !== undefined && native > 0) next.width = part.width / native;
    return next;
  }
  /* manifesto do veículo = cópia do manifesto do modelo + diferenças (nada do original é alterado).
     wheelWidths: { <conjunto de roda>: largura da malha em metros } (a definição guarda a largura em metros). */
  function apply(man, id, wheelWidths, donor) {
    const e = get(id);
    if (!e) return man;
    const out = Object.assign({}, man, { id, assetId: e.asset });
    if (e.name) out.name = e.name;
    if (e.enabled === false) out.disabled = true;
    if (e.weight !== undefined) out.trafficWeight = e.weight;
    else if (id !== e.asset) out.trafficWeight = 1;
    const parts = e.parts || [], rim = (parts.find(p => p.wheel) || {}).wheel;
    if (parts.length) out.parts = parts.map(p => p.id);
    const modifiers = partModifiers(parts);
    if (modifiers.length) out.partModifiers = modifiers;
    const bodyParts = parts.filter(p => p.body).map(p => ({ slot: p.slot, body: p.body, ranges: p.ranges || [] }));
    if (bodyParts.length) out.bodyParts = bodyParts;                // aplicadas na malha por vehicle-look.js
    if (rim && man.wheels) { out.partWheel = rim; out.wheels = man.wheels.map(wheel => partWheel(wheel, rim, wheelWidths, donor, man.centerX || 0)); }
    if (e.appearance) out.appearance = JSON.parse(JSON.stringify(e.appearance));
    if (e.wheels && man.wheels) out.wheels = (out.wheels || man.wheels).map((wheel, index) => {
      const d = e.wheels[index];
      if (!d) return wheel;
      const next = Object.assign({}, wheel), native = donor && wheel.set === donor.set ? donor.width : wheelWidths && wheelWidths[wheel.set];
      if (d.pos) next.pos = d.pos.slice();
      if (d.radius !== undefined) { next.baseR = wheel.baseR || wheel.r; next.r = d.radius; }
      if (d.rot) next.rot = d.rot.slice();
      if (d.width !== undefined && native > 0) next.width = d.width / native;
      return next;
    });
    if (e.colliders) out.colliders = Object.assign({}, e.colliders);
    const anchors = {};                                             // banco, entrada, mãos, pés, câmeras, luzes e escape
    for (const [name, a] of Object.entries(e.anchors || {})) if (a && a.pos) anchors[name] = a.pos.slice();
    if (anchors['seat-driver']) out.seatAnchor = anchors['seat-driver'];
    if (Object.keys(anchors).length) out.anchors = anchors;
    if (e.seats !== undefined) out.seatCount = e.seats;
    const { drive, steer, ...tuning } = e.handling || {};            // eixos: c.drivetrain; o resto: CarPhysics.PARAMS
    if (drive || steer) out.axes = Object.assign({}, drive && { drive }, steer && { steer });
    if (Object.keys(tuning).length) out.handlingOverrides = JSON.parse(JSON.stringify(tuning));
    return out;
  }
  /* eixos de tração/esterço: configuração antiga do modelo e, por cima, a definição */
  const drivetrain = (legacy, man) => man.axes ? Object.assign({}, legacy, man.axes) : legacy;
  /* catálogo sem os desativados e com os nomes das definições (loja) */
  const catalog = list => list.filter(v => enabled(v.id)).map(v => get(v.id) && get(v.id).name ? Object.assign({}, v, { name: get(v.id).name }) : v);
  /* o que circula no trânsito: o catálogo de sempre, menos o que foi desligado, mais o que foi MARCADO numa definição publicada */
  function traffic(list) {
    const out = [], listed = new Set();
    for (const v of list) {
      listed.add(v.id);
      const e = get(v.id), normal = v.weight > 0 && !v.service;
      if (!e) { if (normal) out.push(v); continue; }
      if (e.enabled === false || e.traffic === false || !(normal || marked(e))) continue;
      const weight = e.weight !== undefined ? e.weight : v.weight > 0 ? v.weight : 1;
      if (weight > 0) out.push(Object.assign({}, v, { weight }));
    }
    for (const id of Object.keys(entries)) {
      const e = entries[id], weight = e.weight !== undefined ? e.weight : 1;
      if (!listed.has(id) && marked(e) && weight > 0) out.push({ id, name: e.name || id, weight });
    }
    return out;
  }
  /* perfis de trânsito (data/vehicle-traffic.json): { <id>: { regions?: { sp?, rj?, rodovia?: vezes o peso (0 = não circula) }, hours?: [das, até] } }.
     Só mudam a frequência de quem JÁ circula (traffic() acima): perfil nunca põe um veículo no trânsito. */
  let profiles = {};
  const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
  const setProfiles = data => { profiles = data && data.version === 1 && data.vehicles || {}; };
  const inHours = (hour, [from, to]) => from < to ? hour >= from && hour < to : hour >= from || hour < to;   // das 22 às 5 vira a meia-noite
  function trafficFactor(id, region, hour) {
    if (!own(profiles, id) || !profiles[id]) return 1;
    const p = profiles[id];
    if (Array.isArray(p.hours) && !inHours(hour, p.hours)) return 0;
    const f = own(p.regions, region) ? p.regions[region] : 1;
    return f >= 0 ? f : 1;
  }
  /* sorteio ponderado; null = nenhum item com peso */
  function pickWeighted(list, weightOf, random = Math.random) {
    const weights = list.map(weightOf), total = weights.reduce((s, w) => s + w, 0);
    if (!(total > 0)) return null;
    let n = random() * total;
    return list.find((v, i) => weights[i] > 0 && (n -= weights[i]) < 0) || list.find((v, i) => weights[i] > 0);
  }
  return { set, get, asset, enabled, apply, partModifiers, drivetrain, catalog, traffic, setProfiles, trafficFactor, pickWeighted };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = VehicleDefs;
