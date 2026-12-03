/* NEON ENGINE — editor direto dos scripts do projeto (somente js/, com cópia de segurança). */
'use strict';
(() => {
  const button = document.getElementById('edScriptEditor');
  if (!button) return;
  let overlay = null, current = '', savedText = '', textarea = null, gutter = null, status = null, saveButton = null, pathLabel = null, fileList = [], filter = '';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const changed = () => !!textarea && textarea.value !== savedText;
  function setStatus(text, error) { if (!status) return; status.textContent = text || ''; status.classList.toggle('error', !!error); }
  function paintLines() { if (!gutter || !textarea) return; const n = textarea.value.split('\n').length; gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); gutter.scrollTop = textarea.scrollTop; }
  function refreshSave() { if (saveButton) saveButton.disabled = !current || !changed(); }
  function close() {
    if (!overlay) return;
    if (changed() && !confirm('Descartar as alterações não salvas neste script?')) return;
    overlay.remove(); overlay = null; current = ''; savedText = ''; textarea = gutter = status = saveButton = pathLabel = null;
  }
  function renderFiles() {
    const list = overlay.querySelector('.se-files'); list.replaceChildren();
    const q = filter.trim().toLocaleLowerCase('pt-BR');
    const items = fileList.filter(x => !q || x.file.toLocaleLowerCase('pt-BR').includes(q));
    if (!items.length) list.append(el('p', 'se-empty', 'Nenhum script encontrado.'));
    for (const item of items) {
      const b = el('button', 'se-file' + (item.file === current ? ' active' : ''), item.file); b.type = 'button';
      b.title = Math.ceil(item.bytes / 1024) + ' KB'; b.addEventListener('click', () => loadFile(item.file)); list.append(b);
    }
  }
  async function loadFile(file) {
    if (changed() && !confirm('Descartar as alterações não salvas e abrir outro script?')) return;
    try {
      const result = await edApi('script?file=' + encodeURIComponent(file)); current = result.file; savedText = result.text;
      textarea.value = result.text; textarea.readOnly = false; pathLabel.textContent = current; paintLines(); refreshSave(); setStatus('Arquivo aberto · ' + Math.ceil(result.bytes / 1024) + ' KB'); renderFiles(); textarea.focus();
    } catch (e) { setStatus('Não foi possível abrir: ' + e.message, true); }
  }
  async function saveFile() {
    if (!current || !changed()) return;
    try { new Function(textarea.value); }
    catch (e) { setStatus('Erro de sintaxe: ' + e.message + ' · o arquivo não foi salvo.', true); return; }
    saveButton.disabled = true; setStatus('Salvando cópia do projeto…');
    try {
      const result = await edApi('save-script', { file: current, text: textarea.value }); savedText = textarea.value; refreshSave();
      setStatus('Salvo · cópia anterior em data/.backup/scripts/ · teste o jogo para carregar a mudança.'); edToast('Script salvo: ' + result.file, 2600);
    } catch (e) { setStatus('Não foi possível salvar: ' + e.message, true); refreshSave(); }
  }
  async function createFile() {
    if (changed() && !confirm('Descartar as alterações não salvas e criar outro script?')) return;
    if (changed()) savedText = textarea.value;
    const answer = prompt('Nome do novo script dentro de js/custom/ (ex.: js/custom/porta.js):', 'js/custom/novo-script.js');
    if (answer === null) return;
    const file = answer.trim();
    if (!file) return;
    const text = '/* Script do projeto NEON COAST.\n   Associe este arquivo à ação “Executar script” no Editor de Lógica.\n   API disponível: api.message(), api.moneyAdd(), api.setVariable(), api.getVariable(), api.startDelivery(), api.player(). */\n\n';
    try {
      const result = await edApi('create-script', { file, text });
      fileList = (await edApi('scripts')).scripts; renderFiles(); await loadFile(result.file);
      setStatus('Script criado. Use o caminho mostrado em “Executar script” no Editor de Lógica para associá-lo a uma regra.');
    } catch (e) { setStatus('Não foi possível criar: ' + e.message, true); }
  }
  async function open() {
    if (overlay) return;
    filter = ''; fileList = [];
    overlay = el('div', 'se-overlay'); overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'seTitle');
    const panel = el('div', 'se-panel'), head = el('header', 'se-head'), heading = el('div');
    heading.append(el('small', '', 'ARQUIVOS DO JOGO')); const title = el('h2', '', 'Editor de Scripts'); title.id = 'seTitle'; heading.append(title);
    const closeButton = el('button', 'se-close', '×'); closeButton.type = 'button'; closeButton.setAttribute('aria-label', 'Fechar'); closeButton.addEventListener('click', close); head.append(heading, closeButton); panel.append(head);
    const note = el('p', 'se-note', 'Edite scripts do projeto em js/. Cada salvamento cria uma cópia anterior; alterações entram no próximo teste do jogo.'); panel.append(note);
    const main = el('div', 'se-main'), aside = el('aside', 'se-aside'), search = el('input', 'se-search'); search.type = 'search'; search.placeholder = 'Buscar arquivo…'; search.setAttribute('aria-label', 'Buscar script');
    const files = el('div', 'se-files'); aside.append(search, files);
    const editor = el('section', 'se-editor'), toolbar = el('div', 'se-toolbar');
    pathLabel = el('b', 'se-path', 'Selecione um arquivo'); const find = el('input', 'se-find'); find.type = 'search'; find.placeholder = 'Localizar no arquivo'; find.setAttribute('aria-label', 'Localizar no script');
    const findButton = el('button', '', 'Localizar'); findButton.type = 'button'; findButton.addEventListener('click', () => {
      const q = find.value; if (!q) return; const start = textarea.selectionEnd, at = textarea.value.indexOf(q, start);
      const index = at >= 0 ? at : textarea.value.indexOf(q); if (index < 0) { setStatus('Texto não encontrado neste arquivo.'); return; }
      textarea.focus(); textarea.setSelectionRange(index, index + q.length); const line = textarea.value.slice(0, index).split('\n').length; textarea.scrollTop = Math.max(0, (line - 3) * 20); setStatus('Encontrado na linha ' + line + '.');
    });
    const createButton = el('button', '', '+ Novo script'); createButton.type = 'button'; createButton.addEventListener('click', createFile);
    saveButton = el('button', 'primary', 'Salvar'); saveButton.type = 'button'; saveButton.disabled = true; saveButton.addEventListener('click', saveFile); toolbar.append(pathLabel, find, findButton, createButton, saveButton);
    const code = el('div', 'se-code'); gutter = el('pre', 'se-gutter'); textarea = el('textarea', 'se-text'); textarea.spellcheck = false; textarea.wrap = 'off'; textarea.setAttribute('aria-label', 'Conteúdo do script'); textarea.placeholder = 'Escolha um arquivo na lista.'; textarea.readOnly = true;
    textarea.addEventListener('input', () => { paintLines(); refreshSave(); setStatus(changed() ? 'Alterações não salvas.' : 'Tudo salvo.'); });
    textarea.addEventListener('scroll', paintLines);
    textarea.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); saveFile(); return; }
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); const start = textarea.selectionStart, end = textarea.selectionEnd, value = textarea.value; textarea.value = value.slice(0, start) + '  ' + value.slice(end); textarea.setSelectionRange(start + 2, start + 2); textarea.dispatchEvent(new Event('input', { bubbles: true })); }
    });
    code.append(gutter, textarea); editor.append(toolbar, code);
    main.append(aside, editor); panel.append(main);
    status = el('p', 'se-status'); status.setAttribute('aria-live', 'polite'); panel.append(status);
    const footer = el('footer', 'se-footer'); footer.append(el('span', '', 'Scripts associados em js/custom/ · até 1 MB por arquivo · associe pela ação Executar script'), el('button', '', 'Fechar')); footer.lastChild.type = 'button'; footer.lastChild.addEventListener('click', close); panel.append(footer);
    overlay.append(panel); document.body.append(overlay);
    search.addEventListener('input', () => { filter = search.value; renderFiles(); });
    overlay.addEventListener('pointerdown', e => { if (e.target === overlay) close(); });
    overlay.addEventListener('keydown', e => { e.stopPropagation(); if (e.code === 'Escape') { e.preventDefault(); close(); } });
    try { fileList = (await edApi('scripts')).scripts; renderFiles(); setStatus(fileList.length + ' scripts do projeto disponíveis.'); search.focus(); }
    catch (e) { files.append(el('p', 'se-empty error', 'Não foi possível listar scripts: ' + e.message)); setStatus('Confira se a engine está conectada ao projeto.', true); }
  }
  button.addEventListener('click', open);
})();
