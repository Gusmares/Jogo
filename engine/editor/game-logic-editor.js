/* NEON ENGINE — autor visual simples de gameplay: evento, condições e ações. */
'use strict';
(() => {
  const button = document.getElementById('edLogicEditor'); if (!button) return;
  let overlay = null, data = null, selected = null, dirty = false, corrupted = false, status = null, saveButton = null, listBox = null, formBox = null, ruleSequence = 0;
  const clone = x => JSON.parse(JSON.stringify(x));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const option = (value, text, selected) => { const o = new Option(text, value); o.selected = value === selected; return o; };
  function newRule() {
    return { id: 'rule_' + Date.now().toString(36) + '_' + (++ruleSequence).toString(36), name: 'Nova regra', enabled: true, trigger: { type: 'area_enter', x: 0, z: 0, radius: 10, once: true }, conditions: [], actions: [{ type: 'message', text: 'Evento ativado!' }] };
  }
  function close() {
    if (!overlay) return;
    if (dirty && !confirm('Descartar as alterações de lógica que ainda não foram salvas?')) return;
    overlay.remove(); overlay = null; data = null; selected = null; dirty = false; status = saveButton = listBox = formBox = null;
  }
  const current = () => data.rules.find(r => r.id === selected) || null;
  function setStatus(text, error) { status.textContent = text || ''; status.classList.toggle('error', !!error); }
  function touch() { dirty = true; saveButton.disabled = false; setStatus('Alterações não salvas.'); renderList(); }
  function makeInput(label, value, options = {}) {
    const row = el('label', 'le-field'), text = el('span', '', label), input = el('input'); input.type = options.type || 'number';
    if (options.type !== 'text') { input.min = options.min; input.max = options.max; input.step = options.step || 'any'; }
    input.value = value; input.addEventListener('input', () => { options.set(options.type === 'text' ? input.value : Number(input.value)); touch(); }); row.append(text, input); return row;
  }
  function makeCheck(label, value, set) {
    const row = el('label', 'le-check'), input = el('input'); input.type = 'checkbox'; input.checked = value; input.addEventListener('change', () => { set(input.checked); touch(); }); row.append(input, document.createTextNode(label)); return row;
  }
  function renderList() {
    listBox.replaceChildren();
    if (!data.rules.length) listBox.append(el('p', 'le-empty', 'Ainda não há regras. Clique em Nova regra para começar.'));
    for (const rule of data.rules) {
      const row = el('button', 'le-rule' + (rule.id === selected ? ' active' : '') + (!rule.enabled ? ' disabled' : ''));
      row.type = 'button'; row.append(el('b', '', rule.name || 'Regra sem nome'), el('small', '', rule.enabled ? 'Área · ' + rule.actions.length + ' ação(ões)' : 'Desativada'));
      row.addEventListener('click', () => { selected = rule.id; renderList(); renderForm(); }); listBox.append(row);
    }
  }
  function conditionRow(condition, index, rule) {
    const row = el('div', 'le-item'), select = el('select');
    const names = [['money_min', 'Dinheiro mínimo'], ['wanted_min', 'Nível de procura mínimo'], ['in_vehicle', 'Está em um veículo'], ['variable_equals', 'Variável igual a']];
    names.forEach(([v, label]) => select.add(option(v, label, condition.type)));
    select.addEventListener('change', () => {
      const t = select.value; rule.conditions[index] = t === 'wanted_min' ? { type: t, value: 1 } : t === 'in_vehicle' ? { type: t, value: true } : t === 'variable_equals' ? { type: t, name: 'chave', value: 1 } : { type: t, value: 100 };
      touch(); renderForm();
    }); row.append(select);
    if (condition.type === 'money_min' || condition.type === 'wanted_min') {
      const input = el('input'); input.type = 'number'; input.min = condition.type === 'wanted_min' ? 1 : 0; input.max = condition.type === 'wanted_min' ? 3 : 1000000000; input.step = 1; input.value = condition.value;
      input.addEventListener('input', () => { condition.value = Number(input.value); touch(); }); row.append(input);
    } else if (condition.type === 'in_vehicle') row.append(makeCheck('Sim', condition.value, v => condition.value = v));
    else if (condition.type === 'variable_equals') {
      const name = el('input'); name.type = 'text'; name.maxLength = 48; name.placeholder = 'nome_variavel'; name.value = condition.name; name.addEventListener('input', () => { condition.name = name.value; touch(); });
      const val = el('input'); val.type = 'number'; val.value = condition.value; val.addEventListener('input', () => { condition.value = Number(val.value); touch(); }); row.append(name, val);
    }
    const remove = el('button', 'le-remove', 'Remover'); remove.type = 'button'; remove.addEventListener('click', () => { rule.conditions.splice(index, 1); touch(); renderForm(); }); row.append(remove); return row;
  }
  function actionRow(action, index, rule) {
    const row = el('div', 'le-item'), select = el('select');
    const names = [['message', 'Mostrar mensagem'], ['money_add', 'Alterar dinheiro'], ['variable_set', 'Definir variável'], ['start_delivery', 'Criar nova entrega'], ['run_script', 'Executar script']];
    names.forEach(([v, label]) => select.add(option(v, label, action.type)));
    select.addEventListener('change', () => {
      const t = select.value; rule.actions[index] = t === 'money_add' ? { type: t, amount: 100 } : t === 'variable_set' ? { type: t, name: 'chave', value: 1 } : t === 'start_delivery' ? { type: t } : t === 'run_script' ? { type: t, file: 'js/custom/novo-script.js' } : { type: t, text: 'Evento ativado!' };
      touch(); renderForm();
    }); row.append(select);
    if (action.type === 'message') {
      const input = el('input'); input.type = 'text'; input.maxLength = 200; input.value = action.text; input.placeholder = 'Mensagem para o jogador'; input.addEventListener('input', () => { action.text = input.value; touch(); }); row.append(input);
    } else if (action.type === 'money_add') {
      const input = el('input'); input.type = 'number'; input.min = -100000000; input.max = 100000000; input.step = 1; input.value = action.amount; input.title = 'Valor negativo remove dinheiro'; input.addEventListener('input', () => { action.amount = Number(input.value); touch(); }); row.append(input);
    } else if (action.type === 'variable_set') {
      const name = el('input'); name.type = 'text'; name.maxLength = 48; name.placeholder = 'nome_variavel'; name.value = action.name; name.addEventListener('input', () => { action.name = name.value; touch(); });
      const val = el('input'); val.type = 'number'; val.value = action.value; val.addEventListener('input', () => { action.value = Number(val.value); touch(); }); row.append(name, val);
    } else if (action.type === 'start_delivery') row.append(el('small', 'le-hint', 'Substitui o destino atual por uma nova entrega.'));
    else if (action.type === 'run_script') {
      const input = el('input'); input.type = 'text'; input.value = action.file; input.placeholder = 'js/custom/meu-script.js'; input.title = 'Crie o arquivo pelo Editor de Scripts; scripts associados ficam em js/custom/';
      input.addEventListener('input', () => { action.file = input.value; touch(); }); row.append(input, el('small', 'le-hint', 'O script recebe api: message, moneyAdd, setVariable, startDelivery e player().'));
    }
    const remove = el('button', 'le-remove', 'Remover'); remove.type = 'button'; remove.addEventListener('click', () => { rule.actions.splice(index, 1); touch(); renderForm(); }); row.append(remove); return row;
  }
  function renderForm() {
    const rule = current(); formBox.replaceChildren(); if (!rule) { formBox.append(el('p', 'le-empty', 'Selecione uma regra.')); return; }
    const general = el('section', 'le-section'); general.append(el('h3', '', 'Regra'));
    general.append(makeInput('Nome da regra', rule.name, { type: 'text', set: v => rule.name = v }));
    general.append(makeCheck('Regra habilitada', rule.enabled, v => rule.enabled = v)); formBox.append(general);
    const event = el('section', 'le-section'); event.append(el('h3', '', 'Evento · jogador entra em uma área'));
    const camera = el('button', 'le-camera', 'Usar posição da câmera do editor'); camera.type = 'button'; camera.addEventListener('click', () => { rule.trigger.x = Math.round(fly.x * 10) / 10; rule.trigger.z = Math.round(fly.z * 10) / 10; touch(); renderForm(); });
    const coords = el('div', 'le-coords');
    coords.append(makeInput('X', rule.trigger.x, { min: -100000, max: 100000, step: .5, set: v => rule.trigger.x = v }), makeInput('Z', rule.trigger.z, { min: -100000, max: 100000, step: .5, set: v => rule.trigger.z = v }), makeInput('Raio (m)', rule.trigger.radius, { min: 1, max: 5000, step: 1, set: v => rule.trigger.radius = v }));
    event.append(camera, coords, makeCheck('Executar só uma vez', rule.trigger.once, v => rule.trigger.once = v)); formBox.append(event);
    const conditions = el('section', 'le-section'); conditions.append(el('h3', '', 'Condições · todas precisam ser verdadeiras'));
    rule.conditions.forEach((c, i) => conditions.append(conditionRow(c, i, rule)));
    const addCondition = el('button', 'le-add', '＋ Adicionar condição'); addCondition.type = 'button'; addCondition.disabled = rule.conditions.length >= 8; addCondition.addEventListener('click', () => { rule.conditions.push({ type: 'money_min', value: 100 }); touch(); renderForm(); }); conditions.append(addCondition); formBox.append(conditions);
    const actions = el('section', 'le-section'); actions.append(el('h3', '', 'Ações · executadas em sequência'));
    rule.actions.forEach((a, i) => actions.append(actionRow(a, i, rule)));
    const addAction = el('button', 'le-add', '＋ Adicionar ação'); addAction.type = 'button'; addAction.disabled = rule.actions.length >= 8; addAction.addEventListener('click', () => { rule.actions.push({ type: 'message', text: 'Evento ativado!' }); touch(); renderForm(); }); actions.append(addAction); formBox.append(actions);
  }
  async function save() {
    const v = GameLogicModel.validate(data); if (!v.ok) { setStatus(v.error, true); return; }
    if (corrupted && !confirm('O arquivo salvo está inválido. Substituí-lo fará uma cópia de segurança e gravará estas regras. Continuar?')) return;
    saveButton.disabled = true; setStatus('Salvando regras…');
    try { const r = await edApi('save-game-logic', v.data); data = r.data; dirty = false; corrupted = false; renderList(); renderForm(); setStatus('Salvo. As regras serão carregadas no próximo teste do jogo.'); edToast('Lógica de gameplay salva'); }
    catch (e) { setStatus('Não foi possível salvar: ' + e.message, true); saveButton.disabled = false; }
  }
  async function open() {
    if (overlay) return;
    overlay = el('div', 'le-overlay'); overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'leTitle');
    const panel = el('div', 'le-panel'), head = el('header', 'le-head'), titleBox = el('div'); titleBox.append(el('small', '', 'AUTOMAÇÃO LOCAL DO PROJETO')); const title = el('h2', '', 'Lógica de Gameplay'); title.id = 'leTitle'; titleBox.append(title);
    const closeButton = el('button', 'le-close', '×'); closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar'); closeButton.addEventListener('click', close); head.append(titleBox, closeButton); panel.append(head);
    panel.append(el('p', 'le-intro', 'Monte uma regra sem código: quando o jogador entrar numa área, confira condições e execute ações na ordem.'));
    const body = el('div', 'le-body'), sidebar = el('aside', 'le-sidebar'); listBox = el('div', 'le-list');
    const addRule = el('button', 'le-new', '＋ Nova regra'); addRule.type = 'button'; addRule.disabled = true; addRule.addEventListener('click', () => { if (!data) return; const r = newRule(); data.rules.push(r); selected = r.id; touch(); renderForm(); });
    sidebar.append(addRule, listBox); formBox = el('div', 'le-form'); body.append(sidebar, formBox); panel.append(body);
    status = el('p', 'le-status'); status.setAttribute('aria-live', 'polite'); panel.append(status);
    const footer = el('footer', 'le-footer'), hint = el('span', '', 'As regras rodam localmente e são aplicadas no próximo teste.'), remove = el('button', '', 'Excluir regra'), cancel = el('button', '', 'Fechar');
    saveButton = el('button', 'primary', 'Salvar regras'); saveButton.type = 'button'; saveButton.disabled = true; remove.type = cancel.type = 'button';
    remove.addEventListener('click', () => { const r = current(); if (!r || !confirm('Excluir a regra “' + r.name + '”?')) return; data.rules = data.rules.filter(x => x.id !== r.id); selected = data.rules[0]?.id || null; touch(); renderForm(); });
    cancel.addEventListener('click', close); saveButton.addEventListener('click', save); footer.append(hint, remove, cancel, saveButton); panel.append(footer); overlay.append(panel); document.body.append(overlay);
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); }); overlay.addEventListener('keydown', e => { e.stopPropagation(); if (e.code === 'Escape') { e.preventDefault(); close(); } });
    try { const r = await edApi('game-logic'); data = clone(r.data); corrupted = !!r.invalid; selected = data.rules[0]?.id || null; addRule.disabled = false; renderList(); renderForm(); if (corrupted) { dirty = true; saveButton.disabled = false; setStatus('Arquivo inválido; padrões carregados. Salvar grava uma cópia e substitui o arquivo.', true); } else setStatus(data.rules.length + ' regra(s) carregada(s).'); closeButton.focus(); }
    catch (e) { data = clone(GameLogicModel.DEFAULTS); listBox.append(el('p', 'le-empty error', 'Não foi possível ler as regras: ' + e.message)); saveButton.disabled = true; }
  }
  button.addEventListener('click', open);
})();
