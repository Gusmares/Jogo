/* Roda dentro do editor, numa cópia do projeto (fase 5C): node engine/tools/test-vehicle-registry.js */
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const $ = selector => document.querySelector('.vx-dialog ' + selector);
  const wait = async (find, message) => {
    for (let attempt = 0; attempt < 900; attempt++) {
      const result = await find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + ($('.vr-status')?.textContent || 'sem mensagem'));
  };
  const set = (label, value) => {
    const control = $('[aria-label="' + label + '"]');
    check(control, 'Campo ausente: ' + label);
    if (control.type === 'checkbox') control.checked = value; else control.value = value;
    control.dispatchEvent(new Event(control.tagName === 'SELECT' || control.type === 'checkbox' ? 'change' : 'input'));
  };
  const act = async name => { (await wait(() => $('[data-act="' + name + '"]:not([disabled])'), 'Botão indisponível: ' + name)).click(); };
  const library = async name => {
    (await wait(() => document.querySelector('.vr-dialog [data-act="' + name + '"]'), 'Sem botão ' + name)).click();
    await wait(() => document.querySelector('.vx-dialog'), 'A janela não abriu: ' + name);
  };
  const close = async () => { await act('close'); await wait(() => !document.querySelector('.vx-dialog'), 'A janela não fechou'); };
  const said = text => wait(() => $('.vr-status').textContent.includes(text), 'Mensagem esperada: ' + text);
  const info = id => edApi('vehicle?id=' + id);
  const realConfirm = confirm, map = JSON.stringify(ED.map), folder = ED.project.root.replace(/\\/g, '/') + '/fixture/';
  window.confirm = () => true;
  try {
    document.getElementById('edVehicleInspect').click();
    await wait(() => document.querySelector('.vr-card'), 'A biblioteca não abriu');

    /* lote: dois arquivos bons e um inexistente */
    await library('batch');
    set('Arquivos, um por linha', [folder + 'carro.glb', folder + 'nao_existe.glb', folder + 'carro2.glb'].join('\n'));
    await act('check');
    await said('3 conferido(s): 2 pronto(s), 1 com problema');
    const ids = [...document.querySelectorAll('.vx-dialog [aria-label^="ID de "]')].map(i => i.value);
    set('ID de ' + folder + 'carro.glb', 'zz_lote_a');
    set('Nome de ' + folder + 'carro.glb', 'ZZ Lote A');
    set('ID de ' + folder + 'carro2.glb', 'zz_lote_b');
    await act('apply');
    await said('2 importado(s), 0 com erro');
    check((await info('zz_lote_a')).definition.status === 'draft' && (await info('zz_lote_b')).imported, 'O lote não gravou: ' + ids);
    await close();
    await wait(() => document.querySelector('.vr-card[data-id="zz_lote_b"]'), 'A biblioteca não atualizou');

    /* comparar lado a lado, com medida */
    await library('compare');
    set('Primeiro veículo', 'vw_gol');
    set('Segundo veículo', 'zz_lote_a');
    await wait(() => $('tr[data-row="Nome"]')?.textContent.includes('ZZ Lote A'), 'Sem a comparação');
    check($('tr[data-row="Nome"]').classList.contains('changed'), 'Diferença não destacada');
    set('Só o que é diferente', true);
    check([...document.querySelectorAll('.vx-dialog tbody tr')].some(tr => tr.hidden), 'O filtro não escondeu nada');
    set('Só o que é diferente', false);
    await act('measure');
    await wait(() => $('tr[data-metric]'), 'Sem medidas da bancada');
    if (window.NEON_SHOT) await window.NEON_SHOT('comparar');
    await close();

    /* histórico: desfazer até a importação do primeiro tira os dois; refazer volta */
    await library('history');
    const item = (id, which) => $('.vx-item[data-id="' + id + '"][data-which="' + which + '"]');
    await wait(() => item('zz_lote_a', 'undo'), 'Histórico sem a importação');
    check(item('zz_lote_a', 'undo').textContent.includes('Importou zz_lote_a'), 'Texto do histórico errado');
    set('Mostrar veículo', 'zz_lote_a');
    check(!item('zz_lote_b', 'undo'), 'O filtro por veículo não funcionou');
    item('zz_lote_a', 'undo').querySelector('button').click();
    await said('2 passo(s) desfeito(s)');
    check(!(await edApi('vehicles')).vehicles.some(v => v.id.startsWith('zz_lote')), 'Desfazer até aqui não voltou');
    set('Mostrar veículo', '');
    (await wait(() => item('zz_lote_b', 'redo'), 'Sem refazer')).querySelector('button').click();
    await said('2 passo(s) refeito(s)');
    check((await info('zz_lote_b')).imported, 'Refazer não trouxe de volta');
    await close();

    /* sem uso: só lista */
    await library('unused');
    await wait(() => $('[data-group="vehicles"] .vx-item[data-id="zz_lote_a"]'), 'O rascunho solto não apareceu');
    check(!$('[data-group] [data-act="remove"]') && $('[data-group="trash"]') && !$('[data-act="copy"]').disabled, 'Janela incompleta');
    check((await info('zz_lote_a')).imported, 'Listar não pode apagar');
    await close();

    /* devolve a cópia como estava */
    for (const id of ['zz_lote_a', 'zz_lote_b']) {
      const data = await info(id);
      await edApi('vehicle-command', { command: 'vehicle.remove', args: { id, expectedRevision: data.revision, confirm: true } });
      forgetVehicleType(id);
    }
    check(JSON.stringify(ED.map) === map, 'O mapa mudou');
    document.querySelector('.vr-dialog').close();
    return { ok: true };
  } finally {
    window.confirm = realConfirm;
    document.querySelector('.vx-dialog')?.close();
    document.querySelector('.vr-dialog')?.close();
  }
})();
