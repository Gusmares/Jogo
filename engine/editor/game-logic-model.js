/* Formato simples de eventos, condições e ações executado pelo runtime local. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GameLogicModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DEFAULTS = { version: 1, rules: [] }, NAME = /^[a-zA-Z0-9_-]{1,48}$/;
  const finite = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  function validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'A lógica deve ser um objeto.' };
    if (input.version !== 1) return { ok: false, error: 'Versão de lógica não suportada.' };
    if (!Array.isArray(input.rules) || input.rules.length > 100) return { ok: false, error: 'Use uma lista com até 100 regras.' };
    const ids = new Set(), rules = [];
    for (let i = 0; i < input.rules.length; i++) {
      const src = input.rules[i], at = 'Regra ' + (i + 1) + ': ';
      if (!src || typeof src !== 'object' || Array.isArray(src)) return { ok: false, error: at + 'objeto inválido.' };
      if (typeof src.id !== 'string' || !/^rule_[a-z0-9_-]{1,60}$/.test(src.id) || ids.has(src.id)) return { ok: false, error: at + 'identificador inválido ou repetido.' };
      ids.add(src.id);
      if (typeof src.name !== 'string' || !src.name.trim() || src.name.trim().length > 80) return { ok: false, error: at + 'dê um nome de até 80 caracteres.' };
      if (src.enabled !== undefined && typeof src.enabled !== 'boolean') return { ok: false, error: at + 'estado habilitado inválido.' };
      const trigger = src.trigger;
      if (!trigger || trigger.type !== 'area_enter' || !finite(trigger.x, -100000, 100000) || !finite(trigger.z, -100000, 100000) || !finite(trigger.radius, 1, 5000)) return { ok: false, error: at + 'evento de entrada na área inválido.' };
      if (trigger.once !== undefined && typeof trigger.once !== 'boolean') return { ok: false, error: at + 'a opção executar uma vez deve ser booleana.' };
      if (!Array.isArray(src.conditions) || src.conditions.length > 8) return { ok: false, error: at + 'use até 8 condições.' };
      const conditions = [];
      for (const c of src.conditions) {
        if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, error: at + 'condição inválida.' };
        if (c.type === 'money_min' && finite(c.value, 0, 1000000000)) conditions.push({ type: c.type, value: c.value });
        else if (c.type === 'wanted_min' && finite(c.value, 1, 3)) conditions.push({ type: c.type, value: Math.round(c.value) });
        else if (c.type === 'in_vehicle' && typeof c.value === 'boolean') conditions.push({ type: c.type, value: c.value });
        else if (c.type === 'variable_equals' && typeof c.name === 'string' && NAME.test(c.name) && finite(c.value, -1000000000, 1000000000)) conditions.push({ type: c.type, name: c.name, value: c.value });
        else return { ok: false, error: at + 'condição desconhecida ou valor fora dos limites.' };
      }
      if (!Array.isArray(src.actions) || src.actions.length < 1 || src.actions.length > 8) return { ok: false, error: at + 'adicione de 1 a 8 ações.' };
      const actions = [];
      for (const a of src.actions) {
        if (!a || typeof a !== 'object' || Array.isArray(a)) return { ok: false, error: at + 'ação inválida.' };
        if (a.type === 'message' && typeof a.text === 'string' && a.text.trim() && a.text.length <= 200) actions.push({ type: a.type, text: a.text.trim() });
        else if (a.type === 'money_add' && finite(a.amount, -100000000, 100000000)) actions.push({ type: a.type, amount: Math.trunc(a.amount) });
        else if (a.type === 'variable_set' && typeof a.name === 'string' && NAME.test(a.name) && finite(a.value, -1000000000, 1000000000)) actions.push({ type: a.type, name: a.name, value: a.value });
        else if (a.type === 'start_delivery') actions.push({ type: a.type });
        else if (a.type === 'run_script' && typeof a.file === 'string' && /^js\/custom\/[A-Za-z0-9_.-]{1,80}\.js$/.test(a.file)) actions.push({ type: a.type, file: a.file });
        else return { ok: false, error: at + 'ação desconhecida ou valor fora dos limites.' };
      }
      rules.push({ id: src.id, name: src.name.trim(), enabled: src.enabled !== false, trigger: { type: 'area_enter', x: trigger.x, z: trigger.z, radius: trigger.radius, once: trigger.once !== false }, conditions, actions });
    }
    return { ok: true, data: { version: 1, rules } };
  }
  return { DEFAULTS: Object.freeze(DEFAULTS), validate };
});
