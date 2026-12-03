/* NEON ENGINE — Vehicle Studio: dirigibilidade. Os parâmetros vêm de CarPhysics.PARAMS (só o que a física lê) e o valor mostrado é o
   que o jogo calcula (CarPhysics.describe). O arquivo guarda só o que foi mudado, na definição do modelo ou de uma variante dele. */
'use strict';

const VS_SYSTEMS = { chassis: 'Chassi', engine: 'Motor', transmission: 'Câmbio e tração', brakes: 'Freios', steering: 'Direção',
  tires: 'Pneus', suspension: 'Suspensão', aero: 'Ar e rolagem', assists: 'Ajudas' };
const VS_ORIGINS = { own: 'definido aqui', inherited: 'herdado da base', definition: 'definido aqui', parts: 'peça instalada', derived: 'calculado', gta4: 'modo GTA IV', profile: 'perfil do carro' };
const VS_OPTIONS = { front: 'Dianteiro', rear: 'Traseiro', all: 'Os dois' };
const VS_AXES = ['drive', 'steer'];
const vsFine = value => Math.round(value * 10000) / 10000;
const vsNumber = value => String(vsFine(value)).replace('.', ',');

/* perfis: partem sempre dos valores originais do carro (b), então aplicar duas vezes dá no mesmo */
const VS_PROFILES = {
  arcade: { label: 'Arcade', note: 'Gruda mais, freia forte e se corrige sozinho.', values: b => ({
    gripFront: b.gripFront * 1.2, gripRear: b.gripRear * 1.2, slideGrip: b.slideGrip + .1, maxForce: b.maxForce * 1.15,
    brakeDecel: b.brakeDecel * 1.25, stability: Math.max(b.stability, .85), counterSteer: .8, tractionControl: 1 }) },
  simcade: { label: 'Simcade (recomendado)', note: 'Meio-termo para a cidade: ajudas leves.', values: b => ({
    gripFront: b.gripFront * 1.05, gripRear: b.gripRear * 1.08, brakeDecel: b.brakeDecel * 1.05, stability: .45, counterSteer: .35, tractionControl: .5 }) },
  drift: { label: 'Drift', note: 'Tração traseira, traseira solta e muito esterço.', values: b => ({
    drive: 'rear', gripFront: b.gripFront * 1.05, gripRear: b.gripRear * .8, slideGrip: .92, handbrakeGrip: Math.min(b.handbrakeGrip, .4),
    steerLock: b.steerLock * 1.3, steerRate: b.steerRate * 1.3, stability: 0, counterSteer: .55, tractionControl: 0 }) },
  offroad: { label: 'Off-road', note: 'Tração integral, suspensão longa e macia.', values: b => ({
    drive: 'all', awdFront: .45, offroad: true, travel: b.travel * 1.4, springSag: b.springSag * 1.3, maxSpeed: b.maxSpeed * .85 }) },
  heavy: { label: 'Pesado', note: 'Mais massa, respostas lentas e freada longa.', values: b => ({
    mass: b.mass * 1.6, maxForce: b.maxForce * 1.25, maxSpeed: b.maxSpeed * .85, brakeDecel: b.brakeDecel * .8,
    steerRate: b.steerRate * .7, weightTransfer: b.weightTransfer * 1.2, rollDamping: b.rollDamping * .8 }) }
};

/* o que o jogo receberia deste rascunho se ele fosse salvo: eixos e ajustes */
function vsHandlingTuning(ctx) {
  const { draft, tuned } = ctx, own = draft.state.handling;
  const pick = source => Object.fromEntries(VS_AXES.filter(k => source?.[k]).map(k => [k, source[k]]));
  return { drivetrain: tuned.model ? draft.state.drivetrain : { ...draft.state.drivetrain, ...pick(tuned.inherited), ...pick(own) },
    handling: { ...tuned.inherited, ...own } };
}

/* o mesmo, no formato do comando vehicle.live-apply */
function vsLivePayload(ctx) {
  const { drivetrain, handling } = vsHandlingTuning(ctx), axes = {};
  for (const key of VS_AXES) { delete handling[key]; if (drivetrain?.[key]) axes[key] = drivetrain[key]; }
  return { id: ctx.tuned.id, handling, drivetrain: Object.keys(axes).length ? axes : null };
}

/* carro de mentira parado no plano, montado como o jogo monta, com o rascunho aplicado */
function vsHandlingState(ctx) {
  const { view, tuned } = ctx, man = tuned.man || ctx.type.man, tuning = vsHandlingTuning(ctx);
  const car = { x: 0, z: 0, h: 0, speed: 0 };
  applyVehDims(car, man);
  car.drivetrain = tuning.drivetrain;
  car.handlingOverrides = tuning.handling;
  const wheels = view.vehicle().userData.wheels.map((wheel, index) => {
    const saved = (tuned.man || (ctx.type.man.partWheel && ctx.type.man))?.wheels?.[index], [x, y, z] = saved ? saved.pos : wheel.pivot.position.toArray();
    return { x, y, z, r: saved ? saved.r : wheel.radius, front: wheel.front };
  });
  CarPhysics.create(car, wheels, {}, () => ({ height: 0, name: 'asfalto' }));
  return { car, rows: CarPhysics.describe(car) };
}

/* o que o visor desenha: centro de massa, eixos, rodas e curso da suspensão */
function vsHandlingOverlay(ctx) {
  const { car, rows } = vsHandlingState(ctx), p = car.physics;
  if (!rows.length) return null;
  return { cg: [ctx.type.man.centerX || 0, p.cfg.cg, p.centerZ],
    wheels: p.wheels.map(w => ({ pos: [w.x, w.y, w.z], r: w.r, front: w.front, down: p.cfg.sag, up: p.cfg.travel })) };
}

/* muda (ou apaga, com undefined) um ajuste; os eixos do próprio modelo continuam nos dados de tração do modelo */
function vsHandlingSet(ctx, rows, key, value) {
  const { draft } = ctx;
  if (ctx.tuned.model && VS_AXES.includes(key)) {
    if (value === undefined) { draft.state.drivetrain = null; return; }
    const current = Object.fromEntries(VS_AXES.map(k => [k, rows.find(row => row.key === k).value]));
    draft.state.drivetrain = { ...current, [key]: value };
  } else if (value === undefined) delete draft.state.handling[key];
  else draft.state.handling[key] = value;
}

function vsApplyProfile(ctx, rows, name) {
  const base = Object.fromEntries(rows.map(row => [row.key, row.base]));
  const values = VS_PROFILES[name].values(base);
  ctx.draft.state.handling = Object.fromEntries(VS_AXES.filter(k => ctx.draft.state.handling[k]).map(k => [k, ctx.draft.state.handling[k]]));
  for (const row of rows) {
    let value = values[row.key];
    if (value === undefined) continue;
    if (row.type === 'number') value = vsFine(Math.min(row.max, Math.max(row.min, value)));
    vsHandlingSet(ctx, rows, row.key, value);
  }
}

/* comparação medida (vehicle.compare): o rascunho contra o original, o salvo ou uma variante, nos cenários de data/vehicle-tests.json */
const vsBench = { against: 'original', key: '', result: null, busy: false };

function vsRenderBench(container, ctx, ui) {
  const { tuned } = ctx, { button, select } = ui;
  const others = tuned.targets.filter(([id]) => id !== tuned.id);
  const options = [['original', 'Original do carro'], ['saved', 'Salvo no jogo'], ...others.map(([id, name]) => ['id:' + id, name])];
  if (!options.some(([value]) => value === vsBench.against)) vsBench.against = 'original';
  const draft = vsLivePayload(ctx);
  const a = vsBench.against === 'original' ? { id: tuned.id, original: true } : { id: vsBench.against === 'saved' ? tuned.id : vsBench.against.slice(3) };
  const args = { a, b: draft, mode: CarPhysics.mode };
  const key = JSON.stringify(args), again = () => ctx.setTab('compare');
  const run = async () => {
    Object.assign(vsBench, { busy: true, result: null, key });
    again();
    try {
      vsBench.result = await edApi('vehicle-command', { command: 'vehicle.compare', args });
      ctx.log('Bancada: ' + vsBench.result.changed + ' medida(s) diferente(s).');
    } catch (e) { ctx.error('A bancada falhou: ' + e.message); }
    vsBench.busy = false;
    if (container.isConnected) again();
  };
  container.append(el('h4', {}, 'Medir na bancada'),
    el('p', { class: 'vs-origin' }, 'Anda o carro em pistas fixas, sem abrir o jogo, com os valores daqui (mesmo sem salvar) e as rodas já salvas.'),
    select('Comparar com', options, vsBench.against, value => { vsBench.against = value; again(); }),
    button(vsBench.busy ? 'Medindo…' : 'Medir e comparar', run, vsBench.busy || ctx.busy));
  const out = vsBench.result;
  if (!out) return;
  if (vsBench.key !== key) return container.append(el('p', { class: 'vs-origin' }, 'Os valores mudaram: meça de novo.'));
  const cell = value => value === null ? '—' : vsNumber(value), body = el('tbody', {});
  let scenario = '';
  for (const row of out.rows) {
    if (row.scenario !== scenario) {
      scenario = row.scenario;
      body.append(el('tr', { class: 'vs-scenario' }, el('th', { colSpan: 3 }, row.name)));
    }
    const delta = row.delta ? (row.delta > 0 ? '+' : '') + vsNumber(row.delta) : '';
    body.append(el('tr', { 'data-metric': row.scenario + '.' + row.key, class: row.a !== row.b ? 'changed' : '' },
      el('th', {}, row.label + ' (' + row.unit + ')'), el('td', {}, cell(row.a)), el('td', {}, cell(row.b), delta ? el('small', {}, ' ' + delta) : '')));
  }
  const failed = [...out.a.results, ...out.b.results].filter(r => r.error);
  const name = options.find(([value]) => value === vsBench.against)[1];
  container.append(el('table', { class: 'vs-compare vs-bench' },
    el('thead', {}, el('tr', {}, el('th', {}, 'Medida'), el('th', {}, name), el('th', {}, 'Agora'))), body),
    ...[...new Set([...out.b.notes, ...failed.map(r => r.name + ': ' + r.error)])].map(text => el('p', { class: 'vs-origin' }, text)),
    el('p', { class: 'vs-origin' }, '— = não chegou lá no tempo do teste. Modo ' + (out.b.mode === 'neon' ? 'NEON' : 'GTA IV') + '.'));
}

function vsHandlingText(row, value) {
  if (row.type === 'enum') return VS_OPTIONS[value] || value;
  if (row.type === 'boolean') return value ? 'Sim' : 'Não';
  const extra = row.unit === 'm/s' ? ' (' + Math.round(value * 3.6) + ' km/h)' : row.unit === 'W' ? ' (' + Math.round(value / 735.5) + ' cv)' : '';
  return vsNumber(value) + (row.unit ? ' ' + row.unit : '') + extra;
}

/* ctx além do do inspetor: tuned { id, model (é o próprio modelo?), man, inherited, targets: [[id, nome]] }, tab, setTab(v), setTarget(id), log(texto) */
function vsRenderHandling(container, ctx, ui) {
  const { draft, tuned } = ctx, { title, button, select } = ui;
  const { rows } = vsHandlingState(ctx), own = draft.state.handling;
  title('Dirigibilidade', 'Vale igual nos modos GTA IV e NEON (F7). Salve antes de testar, ou ligue "Ao vivo" para mudar o carro no teste aberto.');
  if (tuned.targets.length > 1) container.append(select('Ajustando', tuned.targets, tuned.id, ctx.setTarget));
  if (!rows.length) {
    container.append(el('p', {}, 'Motos ainda não aceitam estes ajustes.'));
    return vsRenderBench(container, ctx, ui);
  }
  const ownAxis = key => tuned.model ? !!draft.state.drivetrain && rows.find(row => row.key === key).origin === 'definition' : own[key] !== undefined;
  const isOwn = key => VS_AXES.includes(key) ? ownAxis(key) : own[key] !== undefined;
  const origin = row => isOwn(row.key) ? 'own' : tuned.inherited[row.key] !== undefined ? 'inherited' : row.origin;
  const differs = row => row.type === 'number' ? vsFine(row.value) !== vsFine(row.base) : row.value !== row.base;
  const changed = rows.filter(differs);

  const profile = el('select', { 'aria-label': 'Perfil de dirigibilidade', disabled: ctx.busy },
    el('option', { value: '' }, 'Escolha um perfil…'), Object.entries(VS_PROFILES).map(([id, p]) => el('option', { value: id, title: p.note }, p.label)));
  profile.addEventListener('change', () => {
    const name = profile.value;
    if (!name) return;
    ctx.change(() => vsApplyProfile(ctx, rows, name));
    ctx.log('Perfil ' + VS_PROFILES[name].label + ': ' + VS_PROFILES[name].note + ' Desfazer volta; salve para valer no jogo.');
  });
  container.append(el('label', {}, 'Perfil (substitui os ajustes daqui)', profile),
    button('Apagar ajustes daqui', () => ctx.change(() => {
      for (const row of rows) if (isOwn(row.key)) vsHandlingSet(ctx, rows, row.key, undefined);
    }), !rows.some(row => isOwn(row.key))));

  const tabs = { ...VS_SYSTEMS, compare: 'Comparar (' + changed.length + ')' };
  const tab = tabs[ctx.tab] ? ctx.tab : 'chassis';
  container.append(el('div', { class: 'vs-tabs', role: 'tablist' }, Object.entries(tabs).map(([id, label]) =>
    el('button', { type: 'button', role: 'tab', 'data-tab': id, 'aria-selected': String(id === tab), onclick: () => ctx.setTab(id) }, label))));

  if (tab === 'compare') {
    container.append(!changed.length ? el('p', {}, 'Igual ao original: nada muda a dirigibilidade deste veículo.')
      : el('table', { class: 'vs-compare' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Item'), el('th', {}, 'Original'), el('th', {}, 'Agora'))),
        el('tbody', {}, changed.map(row => el('tr', { 'data-param': row.key },
          el('th', {}, row.label), el('td', {}, vsHandlingText(row, row.base)), el('td', {}, vsHandlingText(row, row.value)))))));
    return vsRenderBench(container, ctx, ui);
  }
  const drive = rows.find(row => row.key === 'drive').value;
  for (const row of rows.filter(item => item.group === tab)) {
    const off = ctx.busy || (row.key === 'awdFront' && drive !== 'all');
    const set = value => ctx.change(() => vsHandlingSet(ctx, rows, row.key, value));
    let control;
    if (row.type === 'number') {
      control = el('input', { type: 'number', min: row.min, max: row.max, step: 'any', 'aria-label': row.label, disabled: off });
      control.value = vsFine(row.value);
      control.addEventListener('change', () => {
        const value = control.valueAsNumber;
        if (!Number.isFinite(value) || value < row.min || value > row.max || (row.integer && !Number.isInteger(value))) {
          control.value = vsFine(row.value);
          return ctx.error(row.label + ': use um número ' + (row.integer ? 'inteiro ' : '') + 'entre ' + vsNumber(row.min) + ' e ' + vsNumber(row.max) + ' ' + row.unit + '.');
        }
        set(vsFine(value));
      });
    } else {
      const options = row.type === 'boolean' ? [['true', 'Sim'], ['false', 'Não']] : row.options.map(v => [v, VS_OPTIONS[v]]);
      control = el('select', { 'aria-label': row.label, disabled: off }, options.map(([v, text]) => el('option', { value: v }, text)));
      control.value = String(row.value);
      control.addEventListener('change', () => set(row.type === 'boolean' ? control.value === 'true' : control.value));
    }
    const range = row.type === 'number' ? (row.unit ? row.unit + ' · ' : '') + vsNumber(row.min) + ' a ' + vsNumber(row.max) : '';
    container.append(el('div', { class: 'vs-param' + (differs(row) ? ' changed' : ''), 'data-param': row.key },
      el('span', {}, row.label), el('small', { class: 'vs-from' }, VS_ORIGINS[origin(row)]),
      el('div', { class: 'vs-inputs' }, control, el('button', { type: 'button', class: 'vs-reset', 'aria-label': 'Restaurar ' + row.label,
        title: 'Apagar este ajuste', disabled: ctx.busy || !isOwn(row.key), onclick: () => set(undefined) }, '↺')),
      el('small', {}, [range, 'original: ' + vsHandlingText(row, row.base),
        row.key === 'awdFront' && drive !== 'all' ? 'precisa de tração nos dois eixos' : ''].filter(Boolean).join(' · '))));
  }
  const rolling = { chassis: 1, suspension: 1, tires: 1 }[tab];
  if (rolling) container.append(el('p', { class: 'vs-origin' }, 'No visor: amarelo = centro de massa, azul = eixos, verde = rodas, laranja = curso da suspensão. O raio da roda é editado em Rodas.'));
}
