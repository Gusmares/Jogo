/* Roda dentro do editor, numa cópia do projeto: node engine/tools/test-character-library.js (parte 5). A cópia tem o registro de personagens zerado. */
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const wait = async (find, message, ms = 30000) => {
    for (let t = 0; t < ms / 50; t++) { const result = find(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 50)); }
    throw new Error(message + ' — ' + (document.querySelector('.cl-dialog .vr-status')?.textContent || 'sem mensagem'));
  };
  const $ = selector => document.querySelector('.cl-dialog ' + selector);
  const field = label => $('[aria-label="' + label + '"]');
  const set = (label, value) => { const c = field(label); check(c, 'Campo ausente: ' + label); c.value = value; c.dispatchEvent(new Event(c.tagName === 'SELECT' ? 'change' : 'input')); };
  const idle = () => wait(() => !document.querySelector('.cl-dialog.busy'), 'A operação não terminou');
  const act = async (name, scope) => { const b = await wait(() => (scope || $('.cl-side')).querySelector('[data-act="' + name + '"]:not([disabled])'), 'Botão indisponível: ' + name); b.click(); await idle(); };
  const bar = () => $('[role="toolbar"]');
  const card = id => $('.cl-card[data-id="' + id + '"]');
  const cards = () => document.querySelectorAll('.cl-dialog .cl-card').length;
  const message = text => wait(() => $('.vr-status').textContent.includes(text), 'Mensagem esperada: ' + text);
  const open = async id => { const c = await wait(() => card(id), 'Cartão ausente: ' + id); c.querySelector('.vr-open').click(); await wait(() => $('.cl-side small')?.textContent.startsWith(id), 'Não abriu ' + id); };
  const api = () => edApi('character-library');
  const status = async id => (await api()).characters.find(c => c.id === id);
  const realConfirm = confirm; window.confirm = () => true;
  try {
    document.getElementById('edCharLibrary').click();
    await wait(() => cards() > 0, 'A biblioteca não listou personagens');
    const all = (await api()).characters, total = all.length;
    check(Number(/de (\d+)/.exec($('.cl-count').textContent)[1]) === total, 'contagem da tela difere da API');
    const withAsset = all.filter(c => c.asset && !c.protected && c.role !== 'policia' && !c.flagged);
    const [A, B, C, D, E] = withAsset.map(c => c.id);
    check(A && E, 'poucos personagens convertidos para testar (assets/ ausente?)');

    /* miniatura 3D e prévia */
    card(A).scrollIntoView();
    await wait(() => card(A).querySelector('.cl-th').style.backgroundImage.startsWith('url("data:image/png'), 'Sem miniatura');
    await open(A);
    await wait(() => $('.cl-preview-msg')?.textContent === '', 'Prévia 3D não carregou');
    check($('[data-role="cl-canvas"]') && $('[data-role="issues"]'), 'painel sem prévia ou checagem');

    /* busca, papel, uso */
    set('Buscar personagem', A); check(card(A) && cards() < total, 'A busca não filtrou'); set('Buscar personagem', '');
    set('Filtrar por papel', 'policia'); const police = all.filter(c => c.role === 'policia' && !c.hidden).length; check(cards() === police && !card(A), 'Filtro de papel: ' + cards() + ' ≠ ' + police);
    set('Filtrar por uso', 'policial'); check(cards() === police, 'Filtro de uso'); set('Filtrar por papel', ''); set('Filtrar por uso', '');

    /* desativar -> o mundo do editor já respeita; desfazer */
    await open(A); await act('disable'); await message('Desativado');
    let s = await status(A); check(s.retired && !s.hidden && s.status === 'retired', 'A não ficou desativado');
    check(CharacterDefs.retired(A) && !pedestrianTypes.some(t => t.id === A), 'o mundo do editor não respeitou a decisão');
    check(card(A).classList.contains('off') && card(A).textContent.includes('desativado'), 'cartão sem a marca de desativado');
    set('Filtrar por situação', 'retired'); check(card(A) && cards() === 1, 'Filtro Desativados'); set('Filtrar por situação', 'active'); check(!card(A), 'Ativos ainda lista o desativado'); set('Filtrar por situação', 'shown');
    await act('undo', bar()); await message('Desfeito'); s = await status(A); check(!s.retired && CharacterDefs.enabled(A), 'Desfazer não devolveu A');

    /* apagar = aposentar e esconder, sem tocar nos arquivos; restaurar pelo filtro Apagados */
    await open(B); await act('delete'); await message('Apagado');
    s = await status(B); check(s.hidden && s.retired, 'B não foi apagado'); check(!card(B), 'Apagado ainda aparece na lista principal');
    check((await fetch('assets/models/skins/' + B + '/skin.json')).ok, 'Apagar removeu arquivo de assets (nunca pode)');
    set('Filtrar por situação', 'deleted'); await open(B); await act('keep'); await message('Mantido'); s = await status(B); check(!s.retired && !s.hidden, 'Restaurar falhou');
    set('Filtrar por situação', 'shown'); check(card(B), 'Restaurado não voltou à lista');

    /* lote: selecionar um intervalo (Shift), desativar e desfazer */
    set('Buscar personagem', ''); card(C).scrollIntoView();
    card(C).querySelector('.cl-check').click(); card(E).querySelector('.cl-check').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    check($('.cl-selinfo').textContent.includes('selecionado'), 'Sem contagem de selecionados');
    const range = [...document.querySelectorAll('.cl-dialog .cl-card.picked')].map(c => c.dataset.id); check(range.includes(C) && range.includes(E) && range.length >= 3, 'Seleção em intervalo: ' + range.length);
    $('[data-act="clear-selection"]').click(); check(!$('.cl-card.picked'), 'Limpar seleção');
    for (const id of [C, D, E]) card(id).querySelector('.cl-check').click();
    const marked = [...document.querySelectorAll('.cl-dialog .cl-card.picked')].map(c => c.dataset.id); check(marked.length === 3, 'Seleção individual: ' + marked.length);
    await act('batch-disable', bar()); await message('Desativar');
    for (const id of marked) check((await status(id)).retired, 'Lote não desativou ' + id);
    check(!$('.cl-card.picked'), 'Seleção não limpou depois do lote');
    await act('undo', bar()); for (const id of marked) check(!(await status(id)).retired, 'Desfazer do lote não devolveu ' + id);

    /* proteções */
    const prot = all.find(c => c.protected);
    if (prot) { await open(prot.id); await act('disable'); check($('.vr-status').classList.contains('bad') && /padrão/.test($('.vr-status').textContent), 'Roupa padrão aposentada: ' + $('.vr-status').textContent); check(!(await status(prot.id)).retired, 'Protegido foi gravado'); }
    const solo = Object.entries((await api()).units).find(([, ids]) => ids.length === 1);
    if (solo) { const id = solo[1][0]; set('Filtrar por papel', 'policia'); await open(id); await act('disable'); check($('.vr-status').classList.contains('bad') && /unidade/i.test($('.vr-status').textContent) && $('.cl-refs'), 'Último fardamento da unidade foi aposentado'); set('Filtrar por papel', ''); }

    /* sinalizar bugados (o projeto real tem modelos catalogados sem conversão) e filtros de problema */
    const flagged = all.filter(c => c.flagged && c.registryStatus === 'enabled').length;
    set('Filtrar por situação', 'flagged'); check(cards() === all.filter(c => c.flagged && !c.hidden).length, 'Filtro Com problema');
    if (flagged) {
      set('Filtrar por situação', 'shown'); await act('flag-broken', bar()); await message('marcado');
      set('Filtrar por situação', 'fix'); check(cards() === flagged, 'Marcados para correção: ' + cards() + ' ≠ ' + flagged);
      await act('undo', bar()); check(cards() === 0, 'Desfazer a sinalização');
    }
    set('Filtrar por situação', 'shown');

    /* modo lista e fechar */
    $('[data-act="view"]').click(); check($('.cl-grid.cl-list') && card(A), 'Modo lista'); $('[data-act="view"]').click();
    $('[data-act="close"]').click(); await wait(() => !document.querySelector('.cl-dialog'), 'Não fechou');
    return { ok: true, total, flagged };
  } finally { window.confirm = realConfirm; }
})()
