/* NEON ENGINE — painel de parâmetros de gameplay ligados ao runtime. */
'use strict';
(() => {
  const button = document.getElementById('edGameSettings');
  if (!button) return;
  const fields = [
    { section: 'player', key: 'walkSpeed', label: 'Velocidade de caminhada', unit: 'm/s', step: .1, help: 'Movimento normal a pé.' },
    { section: 'player', key: 'sprintSpeed', label: 'Velocidade de corrida', unit: 'm/s', step: .1, help: 'Velocidade máxima enquanto corre.' },
    { section: 'player', key: 'aimSpeed', label: 'Velocidade mirando', unit: 'm/s', step: .1, help: 'Movimento enquanto mira.' },
    { section: 'player', key: 'jumpSpeed', label: 'Impulso do salto', unit: 'm/s', step: .1, help: 'Força vertical inicial do salto.' },
    { section: 'player', key: 'defaultSkinId', label: 'Personagem padrão do projeto', kind: 'skin', help: 'Usado como aparência inicial quando não há uma roupa salva na carreira.' },
    { section: 'deliveries', key: 'baseReward', label: 'Recompensa base', unit: '$', step: 10, help: 'Valor mínimo pago por uma entrega concluída.' },
    { section: 'deliveries', key: 'rewardPerSecond', label: 'Bônus por segundo restante', unit: '$/s', step: 1, help: 'Bônus somado ao concluir a entrega antes do prazo.' },
    { section: 'deliveries', key: 'timeBuffer', label: 'Tempo extra da entrega', unit: 's', step: 1, help: 'Tempo acrescentado ao cálculo de distância do destino.' },
    { section: 'deliveries', key: 'travelSpeed', label: 'Velocidade usada no prazo', unit: 'm/s', step: .5, help: 'Referência para calcular o tempo de viagem da entrega.' },
    { section: 'police', key: 'unitCountScale', label: 'Quantidade de viaturas', unit: '×', step: .1, help: 'Multiplica o número de viaturas de patrulha e reforço.' },
    { section: 'police', key: 'patrolInterval', label: 'Intervalo de patrulha', unit: 's', step: .5, help: 'Espera entre novas viaturas quando não há perseguição.' },
    { section: 'police', key: 'responseInterval', label: 'Intervalo de reforço', unit: 's', step: .5, help: 'Espera entre novas viaturas durante uma perseguição.' },
    { section: 'police', key: 'pursuitSpeedScale', label: 'Velocidade de perseguição', unit: '×', step: .05, help: 'Multiplica a velocidade de perseguição de cada unidade.' },
    { section: 'police', key: 'searchRadiusScale', label: 'Área de busca', unit: '×', step: .05, help: 'Multiplica o raio usado quando a polícia perde o jogador de vista.' },
    { section: 'npcs', key: 'walkerSpeedScale', label: 'Caminhada dos pedestres de rua', unit: '×', step: .05, help: 'Multiplica a velocidade normal de caminhada dos pedestres que circulam pelas ruas.' },
    { section: 'npcs', key: 'sceneSpeedScale', label: 'Caminhada dos NPCs de cena', unit: '×', step: .05, help: 'Multiplica a velocidade normal de caminhada dos NPCs vinculados a cenas.' }
  ];
  const titles = { player: 'Personagem jogável', deliveries: 'Entregas', police: 'Polícia', npcs: 'NPCs civis' };
  let overlay = null, fieldsByPath = new Map(), invalidOnDisk = false, dirty = false, saving = false;
  let requestedNpcField = '';
  const clone = x => JSON.parse(JSON.stringify(x));
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  function close() {
    if (!overlay || saving) return;
    if (dirty && !confirm('Descartar as alterações que ainda não foram salvas?')) return;
    overlay.remove(); overlay = null; fieldsByPath.clear(); dirty = false; requestedNpcField = '';
  }
  function setStatus(text, error) { const status = overlay.querySelector('.gs-status'); status.textContent = text || ''; status.classList.toggle('error', !!error); }
  function focusNpcField() {
    const field = fieldsByPath.get(requestedNpcField);
    if (!field || field.disabled) return false;
    requestedNpcField = '';
    field.focus();
    return true;
  }
  function makeForm(data) {
    const form = el('div', 'gs-form'); fieldsByPath.clear();
    for (const section of Object.keys(titles)) {
      const group = el('section', 'gs-group'); group.append(el('h3', '', titles[section]));
      for (const f of fields.filter(x => x.section === section)) {
        const path = section + '.' + f.key;
        const row = el('label', 'gs-field'), copy = el('span', 'gs-field-copy');
        copy.append(el('b', '', f.label), el('small', '', f.help));
        let input;
        if (f.kind === 'skin') {
          input = el('select');
          const ids = typeof PLAYER_SKINS !== 'undefined' ? PLAYER_SKINS : ['player_emmet'];
          for (const id of ids) { const o = new Option(id.replace(/_/g, ' '), id); input.add(o); }
          if (![...input.options].some(o => o.value === data[section][f.key])) { const o = new Option(data[section][f.key] + ' (indisponível)', data[section][f.key]); input.add(o); }
          input.value = data[section][f.key];
        } else {
          const limits = GameSettingsModel.LIMITS[section][f.key]; input = el('input'); input.type = 'number'; input.min = limits[0]; input.max = limits[1]; input.step = f.step; input.value = data[section][f.key];
        }
        input.dataset.path = path;
        const markDirty = () => { dirty = true; }; input.addEventListener('input', markDirty); input.addEventListener('change', markDirty);
        const unit = el('small', 'gs-unit', f.unit || ''); row.append(copy, input, unit); group.append(row); fieldsByPath.set(path, input);
      }
      form.append(group);
    }
    return form;
  }
  async function save() {
    if (saving) return;
    const next = clone(GameSettingsModel.DEFAULTS);
    for (const f of fields) next[f.section][f.key] = f.kind === 'skin' ? fieldsByPath.get(f.section + '.' + f.key).value : Number(fieldsByPath.get(f.section + '.' + f.key).value);
    const valid = GameSettingsModel.validate(next);
    if (!valid.ok) { setStatus(valid.error, true); return; }
    if (invalidOnDisk && !confirm('O arquivo atual está inválido. Salvar vai substituí-lo; a versão anterior será guardada em data/.backup/gameplay-settings. Continuar?')) return;
    saving = true;
    const controls = [...overlay.querySelectorAll('button, input, select')].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    setStatus('Salvando…');
    try {
      const result = await edApi('save-game-settings', valid.data);
      if (window.NEON_GAME_CONFIG) {
        Object.assign(window.NEON_GAME_CONFIG.player, result.data.player);
        Object.assign(window.NEON_GAME_CONFIG.deliveries, result.data.deliveries);
        Object.assign(window.NEON_GAME_CONFIG.police, result.data.police);
        Object.assign(window.NEON_GAME_CONFIG.npcs, result.data.npcs);
        window.NEON_GAME_CONFIG.loaded = true;
      }
      if (window.NEON_EDITOR && typeof loadPlayerOutfit === 'function' && typeof PLAYER_SKINS !== 'undefined') loadPlayerOutfit(PLAYER_SKINS.indexOf(result.data.player.defaultSkinId), false);
      invalidOnDisk = false; dirty = false; setStatus('Salvo. O próximo teste do jogo já usa estes valores.'); edToast('Configurações de gameplay salvas');
    } catch (e) { setStatus('Não foi possível salvar: ' + e.message, true); }
    finally {
      saving = false;
      for (const control of controls) control.disabled = false;
      overlay.querySelector('[data-save]').focus();
    }
  }
  async function open() {
    if (overlay) return;
    overlay = el('div', 'gs-overlay'); overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'gsTitle');
    const panel = el('div', 'gs-panel'), head = el('header', 'gs-head');
    const titlesBlock = el('div'); titlesBlock.append(el('small', '', 'CONFIGURAÇÃO DO PROJETO')); const title = el('h2', '', 'Gameplay'); title.id = 'gsTitle'; titlesBlock.append(title);
    const closeButton = el('button', 'gs-close', '×'); closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar'); closeButton.addEventListener('click', close);
    head.append(titlesBlock, closeButton); panel.append(head);
    const intro = el('p', 'gs-intro', 'Ajuste valores que o jogo já usa. Salve e clique em Testar para conferir o resultado.'); panel.append(intro);
    const status = el('p', 'gs-status'); status.setAttribute('aria-live', 'polite'); panel.append(status);
    const body = el('div', 'gs-body'); body.append(el('p', 'gs-loading', 'Carregando configurações…')); panel.append(body);
    const actions = el('footer', 'gs-actions'), reset = el('button', '', 'Restaurar padrões'), cancel = el('button', '', 'Fechar'), saveButton = el('button', 'primary', 'Salvar configurações');
    reset.type = cancel.type = saveButton.type = 'button'; saveButton.dataset.save = '';
    reset.disabled = saveButton.disabled = true;
    reset.addEventListener('click', () => { if (!confirm('Restaurar os valores padrão? Você ainda precisará salvar.')) return; body.replaceChildren(makeForm(GameSettingsModel.DEFAULTS)); dirty = true; setStatus('Padrões carregados. Salve para aplicá-los ao projeto.'); });
    cancel.addEventListener('click', close); saveButton.addEventListener('click', save); actions.append(reset, cancel, saveButton); panel.append(actions); overlay.append(panel); document.body.append(overlay);
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    const dialog = overlay;
    try {
      const response = await edApi('game-settings');
      if (overlay !== dialog) return;
      invalidOnDisk = !!response.invalid;
      body.replaceChildren(makeForm(response.data));
      reset.disabled = saveButton.disabled = false;
      if (invalidOnDisk) setStatus('O arquivo salvo está inválido. Os valores padrão foram carregados; salve para corrigir o arquivo.', true);
      if (!focusNpcField()) closeButton.focus();
    } catch (e) {
      if (overlay === dialog) setStatus('Não foi possível ler as configurações: ' + e.message, true);
    }
  }
  button.addEventListener('click', open);
  window.openNpcGameplaySettings = profile => {
    requestedNpcField = profile === 'scene' ? 'npcs.sceneSpeedScale' : 'npcs.walkerSpeedScale';
    if (overlay) focusNpcField();
    else button.click();
  };
})();
