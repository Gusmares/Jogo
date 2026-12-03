/* NEON ENGINE — leitura efêmera de entidades na janela Testar. */
'use strict';
(() => {
  const button = document.getElementById('edRuntimeInspect'); if (!button) return;
  const labels = { rp: 'RP', rocam: 'ROCAM', ft: 'FT', civil: 'Civil', rota: 'ROTA', tor: 'TOR', baep: 'BAEP', pmerj: 'PMERJ', gtm: 'GTM', bope: 'BOPE' };
  const npcProfiles = { walker: 'Pedestre de rua', scene: 'NPC de cena' };
  let overlay = null, timer = 0, list = null, playerInfo = null, detail = null, status = null, selected = '';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  function close() { if (!overlay) return; clearInterval(timer); timer = 0; overlay.remove(); overlay = null; list = playerInfo = detail = status = null; selected = ''; }
  function render(state) {
    playerInfo.replaceChildren(); list.replaceChildren(); detail.replaceChildren();
    if (!state) {
      status.textContent = 'Sem dados recentes. Clique em Testar e inicie o jogo; esta tela acompanha a janela aberta pelo editor.';
      list.append(el('p', 'ri-empty', 'Nenhuma instância recebida.')); return;
    }
    const player = state.player;
    playerInfo.append(el('b', '', 'Jogador'), el('span', '', (player.inVehicle ? 'Em veículo' : 'A pé') + ' · procura ' + player.wanted + '★ · X ' + player.x.toFixed(1) + ' · Z ' + player.z.toFixed(1)));
    const police = state.police || [], officers = state.officers || [], npcs = state.npcs || [];
    const instances = police.concat(officers, npcs);
    status.textContent = 'Atualizado há ' + Math.max(0, Math.floor((Date.now() - state.sentAt) / 1000)) + ' s · Viaturas ' + police.length + ' · Policiais a pé ' + officers.length + ' · NPCs civis ' + npcs.length;
    if (!instances.length) list.append(el('p', 'ri-empty', 'Nenhuma entidade ativa neste instante.'));
    const instance = instances.find(item => item.id === selected) || instances[0];
    selected = instance ? instance.id : '';
    for (const item of instances) {
      const row = el('button', 'ri-row' + (selected === item.id ? ' active' : '')); row.type = 'button';
      if (item.type === 'npc') {
        row.append(el('b', '', npcProfiles[item.profile] + ' · ' + item.id), el('span', '', item.state || 'Sem estado'));
      } else {
        row.append(el('b', '', (item.type === 'officer' ? 'Policial · ' : 'Viatura · ') + (labels[item.unit] || item.unit.toUpperCase())), el('span', '', item.chase ? 'Perseguição' : item.state || 'Patrulha'));
      }
      row.append(el('small', '', 'X ' + item.x.toFixed(1) + ' · Z ' + item.z.toFixed(1)));
      row.addEventListener('click', () => { selected = item.id; render(state); }); list.append(row);
    }
    if (!instance) return;
    if (instance.type === 'npc') { renderNpc(instance); return; }
    const cop = instance;
    detail.append(el('h3', '', (cop.type === 'officer' ? 'Policial a pé · ' : 'Viatura · ') + (labels[cop.unit] || cop.unit.toUpperCase()) + ' · ' + (cop.chase ? 'em perseguição' : cop.state || 'em patrulha')));
    detail.append(el('p', '', 'Template: ' + cop.unit + ' · ' + (cop.type === 'officer' ? 'Personagem: ' : 'Viatura: ') + (cop.modelId || 'modelo indisponível')));
    if (cop.type === 'vehicle') detail.append(el('p', '', 'Velocidade atual: ' + cop.speed.toFixed(1) + ' m/s'));
    detail.append(el('p', '', 'Posição: X ' + cop.x.toFixed(1) + ', Z ' + cop.z.toFixed(1)));
    const edit = el('button', 'primary', 'Editar template ' + (labels[cop.unit] || cop.unit.toUpperCase())); edit.type = 'button';
    edit.addEventListener('click', () => { const unit = cop.unit; close(); if (typeof window.openPoliceProfileEditor === 'function') window.openPoliceProfileEditor(unit); }); detail.append(edit);
  }
  function renderNpc(npc) {
    detail.append(el('h3', '', npcProfiles[npc.profile] + ' · ' + npc.id));
    detail.append(el('p', '', 'Modo atual: ' + npcProfiles[npc.mode] + ' · Estado: ' + (npc.state || 'indisponível')));
    detail.append(el('p', '', 'Personagem: ' + (npc.modelId || 'modelo indisponível')));
    detail.append(el('p', '', 'Velocidade atual: ' + npc.speed.toFixed(1) + ' m/s · Velocidade de caminhada: ' + npc.baseSpeed.toFixed(1) + ' m/s'));
    detail.append(el('p', '', 'Posição: X ' + npc.x.toFixed(1) + ', Z ' + npc.z.toFixed(1)));
    const edit = el('button', 'primary', 'Ajustar caminhada no Gameplay'); edit.type = 'button';
    edit.addEventListener('click', () => {
      close();
      if (typeof window.openNpcGameplaySettings === 'function') window.openNpcGameplaySettings(npc.profile);
      else document.getElementById('edGameSettings')?.click();
    });
    detail.append(edit);
  }
  async function refresh() {
    try { const result = await edApi('runtime-state'); if (overlay) render(result.state); }
    catch (e) { if (status) status.textContent = 'Não foi possível consultar o runtime: ' + e.message; }
  }
  function open() {
    if (overlay) return;
    overlay = el('div', 'ri-overlay'); overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'riTitle');
    const panel = el('div', 'ri-panel'), head = el('header', 'ri-head'), heading = el('div');
    heading.append(el('small', '', 'JANELA TESTAR')); const title = el('h2', '', 'Instâncias em execução'); title.id = 'riTitle'; heading.append(title);
    const closeButton = el('button', 'ri-close', '×'); closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar'); closeButton.addEventListener('click', close); head.append(heading, closeButton); panel.append(head);
    panel.append(el('p', 'ri-intro', 'Acompanhe viaturas, policiais a pé e NPCs civis na janela Testar. Selecione uma instância para consultar os detalhes.'));
    status = el('p', 'ri-status', 'Conectando ao jogo…'); playerInfo = el('div', 'ri-player'); panel.append(status, playerInfo);
    const body = el('div', 'ri-body'); list = el('div', 'ri-list'); detail = el('section', 'ri-detail'); body.append(list, detail); panel.append(body);
    const footer = el('footer', 'ri-actions'), refreshButton = el('button', '', 'Atualizar agora'); refreshButton.type = 'button'; refreshButton.addEventListener('click', refresh); const done = el('button', 'primary', 'Fechar'); done.type = 'button'; done.addEventListener('click', close); footer.append(refreshButton, done); panel.append(footer);
    overlay.append(panel); document.body.append(overlay);
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', e => { if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    refresh(); timer = setInterval(refresh, 1000); closeButton.focus();
  }
  button.addEventListener('click', open);
})();
