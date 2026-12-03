/* NEON ENGINE — ajuste dos templates de velocidade policial. */
'use strict';
(() => {
  const button = document.getElementById('edPoliceProfiles'); if (!button) return;
  const UNITS = [
    ['rp', 'Radiopatrulha (SP)'], ['rocam', 'ROCAM (SP)'], ['ft', 'Força Tática'], ['civil', 'Polícia Civil'], ['rota', 'ROTA'],
    ['tor', 'TOR'], ['baep', 'BAEP'], ['pmerj', 'PMERJ (RJ)'], ['gtm', 'PMERJ Moto'], ['bope', 'BOPE']
  ];
  const FIELDS = [
    ['cruiseMin', 'Patrulha mínima'], ['cruiseMax', 'Patrulha máxima'], ['chaseSpeed', 'Velocidade de perseguição']
  ];
  let overlay = null, data = null, dirty = false, saving = false, status = null, saveButton = null, requestedUnit = null;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const copy = x => JSON.parse(JSON.stringify(x));
  function setStatus(text, error) { status.textContent = text || ''; status.classList.toggle('error', !!error); }
  function close() {
    if (!overlay || saving) return;
    if (dirty && !confirm('Descartar as alterações dos perfis policiais?')) return;
    overlay.remove(); overlay = null; data = status = saveButton = requestedUnit = null; dirty = false;
  }
  function markDirty() { dirty = true; saveButton.disabled = false; setStatus('Alterações ainda não salvas.'); }
  function speedFields(title, values) {
    const fields = el('div');
    fields.setAttribute('role', 'group');
    fields.setAttribute('aria-label', title);
    const row = el('div', 'pp-row');
    for (const [key, caption] of FIELDS) {
      const field = el('label', 'pp-field'), input = el('input');
      input.type = 'number'; input.min = 3; input.max = 60; input.step = '.5'; input.value = values[key];
      input.addEventListener('input', () => { values[key] = Number(input.value); markDirty(); });
      field.append(el('span', '', caption), input, el('small', '', 'm/s')); row.append(field);
    }
    const heading = el('h4', '', title);
    heading.style.margin = '8px 0 4px';
    fields.append(heading, row);
    return fields;
  }
  function renderUnit(id, label) {
    const values = data.units[id], group = el('section', 'pp-group');
    group.dataset.unit = id;
    group.append(el('h3', '', label), speedFields('Perfil base', values));
    const actions = el('div');
    actions.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; margin-top:8px';
    const variantButton = el('button', '', values.variant ? 'Remover variante' : 'Criar variante a partir do perfil base');
    variantButton.type = 'button';
    variantButton.style.whiteSpace = 'normal';
    if (values.variant) {
      const activation = el('label'), toggle = el('input');
      toggle.type = 'checkbox'; toggle.checked = values.useVariant === true;
      toggle.addEventListener('change', () => {
        if (toggle.checked) values.useVariant = true;
        else delete values.useVariant;
        markDirty();
      });
      activation.append(toggle, document.createTextNode(' Usar variante em novas viaturas'));
      actions.append(activation);
      group.append(speedFields('Variante', values.variant));
    }
    variantButton.addEventListener('click', () => {
      if (values.variant) {
        delete values.variant;
        delete values.useVariant;
      } else {
        const { cruiseMin, cruiseMax, chaseSpeed } = values;
        values.variant = { cruiseMin, cruiseMax, chaseSpeed };
      }
      const replacement = renderUnit(id, label);
      group.replaceWith(replacement);
      replacement.querySelector(values.variant ? 'input[type="checkbox"]' : 'button').focus();
      markDirty();
    });
    actions.append(variantButton);
    group.append(actions);
    return group;
  }
  function scrollToRequestedUnit(form) {
    if (!requestedUnit) return;
    form.querySelector('[data-unit="' + requestedUnit + '"]')?.scrollIntoView({ block: 'center' });
    requestedUnit = null;
  }
  function render(form) {
    form.replaceChildren(...UNITS.map(([id, label]) => renderUnit(id, label)));
    scrollToRequestedUnit(form);
  }
  async function save(form, closeButton, cancel) {
    if (saving) return;
    const check = PoliceProfileModel.validate(data); if (!check.ok) { setStatus(check.error, true); return; }
    saving = true;
    const controls = form.querySelectorAll('button, input');
    for (const control of controls) control.disabled = true;
    closeButton.disabled = cancel.disabled = saveButton.disabled = true;
    setStatus('Salvando perfis…');
    try {
      const result = await edApi('save-police-profiles', check.data);
      if (window.NEON_POLICE_PROFILES) window.NEON_POLICE_PROFILES.apply(result.data);
      data = copy(result.data); dirty = false; render(form);
      setStatus('Salvo. As próximas viaturas criadas já usam estes valores.'); edToast('Perfis policiais salvos');
    } catch (e) { setStatus('Não foi possível salvar: ' + e.message, true); }
    finally {
      saving = false;
      for (const control of controls) control.disabled = false;
      closeButton.disabled = cancel.disabled = false;
      saveButton.disabled = !dirty;
      (dirty ? saveButton : cancel).focus();
    }
  }
  async function open() {
    if (overlay) return;
    overlay = el('div', 'pp-overlay'); overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'ppTitle');
    const panel = el('div', 'pp-panel'), head = el('header', 'pp-head'), heading = el('div');
    heading.append(el('small', '', 'TEMPLATES DE COMPORTAMENTO')); const title = el('h2', '', 'Unidades policiais'); title.id = 'ppTitle'; heading.append(title);
    const closeButton = el('button', 'pp-close', '×'); closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar'); closeButton.addEventListener('click', close); head.append(heading, closeButton); panel.append(head);
    panel.append(el('p', 'pp-intro', 'Ajuste velocidades em metros por segundo. Os valores afetam novas viaturas; unidades já criadas continuam com o perfil que receberam ao nascer.'));
    status = el('p', 'pp-status'); status.setAttribute('aria-live', 'polite'); panel.append(status);
    const form = el('div', 'pp-form'); form.append(el('p', '', 'Carregando…')); panel.append(form);
    const footer = el('footer', 'pp-actions'), cancel = el('button', '', 'Fechar'); saveButton = el('button', 'primary', 'Salvar unidades');
    cancel.type = saveButton.type = 'button'; saveButton.disabled = true; cancel.addEventListener('click', close); saveButton.addEventListener('click', () => save(form, closeButton, cancel)); footer.append(cancel, saveButton); panel.append(footer);
    overlay.append(panel); document.body.append(overlay);
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    const dialog = overlay;
    try {
      const response = await edApi('police-profiles');
      if (overlay !== dialog) return;
      data = copy(response.data); render(form);
      if (response.invalid) { dirty = true; saveButton.disabled = false; setStatus('Arquivo inválido: valores padrão carregados; salve para corrigir.', true); }
      else setStatus('10 unidades carregadas. Perfis salvos em data/police-profiles.json.');
      closeButton.focus();
    } catch (e) {
      if (overlay !== dialog) return;
      form.replaceChildren(el('p', 'pp-status error', 'Não foi possível carregar: ' + e.message)); setStatus('Confira a conexão com o projeto.', true);
    }
  }
  button.addEventListener('click', open);
  window.openPoliceProfileEditor = unit => {
    requestedUnit = UNITS.some(([id]) => id === unit) ? unit : null;
    if (overlay && data) scrollToRequestedUnit(overlay.querySelector('.pp-form'));
    else button.click();
  };
})();
