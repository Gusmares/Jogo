/* NEON COAST — lógica simples de eventos, condições e ações criada pela NEON ENGINE. */
'use strict';
const GAME_LOGIC = { version: 1, rules: [], variables: Object.create(null), ready: Promise.resolve(false), memory: new Map(), errors: new Set() };
window.NEON_GAME_LOGIC = GAME_LOGIC;
function gameLogicValid(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.rules) || data.rules.length > 100) return null;
  const ids = new Set(), rules = [];
  const validName = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(value);
  for (const r of data.rules) {
    if (!r || typeof r.id !== 'string' || !/^rule_[a-z0-9_-]{1,60}$/.test(r.id) || ids.has(r.id) || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 80 || (r.enabled !== undefined && typeof r.enabled !== 'boolean') || !r.trigger || r.trigger.type !== 'area_enter') return null;
    ids.add(r.id); const t = r.trigger;
    if (![t.x, t.z, t.radius].every(Number.isFinite) || Math.abs(t.x) > 100000 || Math.abs(t.z) > 100000 || t.radius < 1 || t.radius > 5000 || (t.once !== undefined && typeof t.once !== 'boolean') || !Array.isArray(r.conditions) || r.conditions.length > 8 || !Array.isArray(r.actions) || r.actions.length < 1 || r.actions.length > 8) return null;
    const conditionsOk = r.conditions.every(c => c && ((c.type === 'money_min' && Number.isFinite(c.value) && c.value >= 0 && c.value <= 1e9) || (c.type === 'wanted_min' && Number.isFinite(c.value) && c.value >= 1 && c.value <= 3) || (c.type === 'in_vehicle' && typeof c.value === 'boolean') || (c.type === 'variable_equals' && validName(c.name) && Number.isFinite(c.value) && Math.abs(c.value) <= 1e9)));
    const actionsOk = r.actions.every(a => a && ((a.type === 'message' && typeof a.text === 'string' && !!a.text.trim() && a.text.length <= 200) || (a.type === 'money_add' && Number.isFinite(a.amount) && Math.abs(a.amount) <= 1e8) || (a.type === 'variable_set' && validName(a.name) && Number.isFinite(a.value) && Math.abs(a.value) <= 1e9) || a.type === 'start_delivery' || (a.type === 'run_script' && typeof a.file === 'string' && /^js\/custom\/[A-Za-z0-9_.-]{1,80}\.js$/.test(a.file))));
    if (!conditionsOk || !actionsOk) return null;
    rules.push(r);
  }
  return rules;
}
GAME_LOGIC.ready = fetch('data/gameplay-logic.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(data => {
  const rules = gameLogicValid(data); if (!rules) { console.warn('Lógica de gameplay inválida; regras desativadas.'); return false; }
  GAME_LOGIC.rules = rules; GAME_LOGIC.memory = new Map(rules.map(r => [r.id, { inside: false, ran: false }])); return true;
}).catch(e => { console.warn('Lógica de gameplay indisponível.', e); return false; });
function gameLogicConditionsPass(rule) {
  for (const c of rule.conditions) {
    if (c.type === 'money_min' && money < c.value) return false;
    if (c.type === 'wanted_min' && wantedStars() < c.value) return false;
    if (c.type === 'in_vehicle' && !!player.car !== c.value) return false;
    if (c.type === 'variable_equals' && GAME_LOGIC.variables[c.name] !== c.value) return false;
  }
  return true;
}
function gameLogicRun(rule) {
  for (const a of rule.actions) {
    if (a.type === 'message') toast(a.text);
    else if (a.type === 'money_add') changeMoney(a.amount, false);
    else if (a.type === 'variable_set') GAME_LOGIC.variables[a.name] = a.value;
    else if (a.type === 'start_delivery') { newObjective(); toast('Nova entrega disponível.'); }
    else if (a.type === 'run_script') runGameScript(a.file, rule);
  }
}
const gameScriptCache = new Map();
function runGameScript(file, rule) {
  if (!gameScriptCache.has(file)) gameScriptCache.set(file, fetch(file, { cache: 'no-store' }).then(r => { if (!r.ok) throw Error('arquivo não encontrado'); return r.text(); }).then(source => {
    if (source.length > 1024 * 1024 || source.includes('\0')) throw Error('arquivo inválido ou acima de 1 MB');
    return new Function('api', '"use strict";\n' + source);
  }).catch(error => { gameScriptCache.delete(file); throw error; }));
  gameScriptCache.get(file).then(run => run({
    message: text => { if (typeof text === 'string') toast(text.slice(0, 200)); },
    moneyAdd: amount => { if (Number.isFinite(amount)) changeMoney(Math.max(-1e8, Math.min(1e8, Math.trunc(amount))), false); },
    setVariable: (name, value) => { if (/^[a-zA-Z0-9_-]{1,48}$/.test(name) && Number.isFinite(value)) GAME_LOGIC.variables[name] = value; },
    getVariable: name => GAME_LOGIC.variables[name],
    startDelivery: () => { newObjective(); toast('Nova entrega disponível.'); },
    player: () => ({ x: player.car ? player.car.x : player.x, z: player.car ? player.car.z : player.z, inVehicle: !!player.car, money, wanted: wantedStars() }),
    rule: rule.name
  })).catch(error => { if (!GAME_LOGIC.errors.has(rule.id)) { GAME_LOGIC.errors.add(rule.id); console.error('Script de gameplay "' + file + '":', error); toast('Falha no script: ' + file.split('/').pop()); } });
}
function updateGameLogic() {
  if (!GAME_LOGIC.rules.length) return;
  const x = player.car ? player.car.x : player.x, z = player.car ? player.car.z : player.z;
  for (const rule of GAME_LOGIC.rules) {
    if (!rule.enabled) continue;
    const state = GAME_LOGIC.memory.get(rule.id) || { inside: false, ran: false }, t = rule.trigger;
    const inside = Math.hypot(x - t.x, z - t.z) <= t.radius, entered = inside && !state.inside; state.inside = inside; GAME_LOGIC.memory.set(rule.id, state);
    if (!entered || (t.once !== false && state.ran)) continue;
    try { if (gameLogicConditionsPass(rule)) { gameLogicRun(rule); state.ran = true; } }
    catch (e) { if (!GAME_LOGIC.errors.has(rule.id)) { GAME_LOGIC.errors.add(rule.id); console.error('Regra de gameplay "' + rule.name + '":', e); toast('Erro na regra: ' + rule.name); } }
  }
}
