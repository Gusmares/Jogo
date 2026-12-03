/* Roda dentro do editor, numa cópia do projeto: node engine/tools/test-vehicle-registry.js */
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const $ = selector => document.querySelector('.vim-dialog ' + selector);
  const vr = selector => document.querySelector('.vr-dialog ' + selector);
  const wait = async (find, message) => {
    for (let attempt = 0; attempt < 600; attempt++) {
      const result = await find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + (document.querySelector('.vim-dialog .vr-status')?.textContent || document.querySelector('.vr-dialog .vr-status')?.textContent || 'sem mensagem'));
  };
  const set = (label, value) => {
    const control = $('[aria-label="' + label + '"]');
    check(control, 'Campo ausente: ' + label);
    control.value = value;
    control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input'));
  };
  const act = async (name, root = $) => { (await wait(() => root('[data-act="' + name + '"]:not([disabled])'), 'Botão indisponível: ' + name)).click(); };
  const analyze = async () => { await act('analyze'); await wait(() => !$('[data-act="analyze"]').disabled && $('.vim-part'), 'A análise não terminou'); };
  const painted = () => {
    const probe = document.createElement('canvas'); probe.width = 56; probe.height = 38;
    const g = probe.getContext('2d');
    $('[data-act="view"]').click();
    g.drawImage($('.vim-canvas'), 0, 0, 56, 38);
    return g.getImageData(0, 0, 56, 38).data.filter((v, i) => i % 4 === 3 && v > 0).length;
  };
  const info = id => edApi('vehicle?id=' + id);
  const realConfirm = confirm, map = JSON.stringify(ED.map), folder = ED.project.root.replace(/\\/g, '/') + '/fixture/';
  try {
    window.confirm = () => true;
    openVehicleRegistry();
    await act('import', vr);
    check($('[data-act="apply"]').disabled, 'Importar precisa esperar a análise');
    set('Arquivo do modelo', folder + 'carro.glb');
    check($('[aria-label="ID do veículo"]').value === 'carro', 'ID sugerido pelo nome do arquivo');
    set('ID do veículo', 'glb_ui');
    await analyze();
    check($('.vim-part[data-key="Wheel_FL"] select').value === 'wheel-lf' && $('.vim-part[data-key="Door_FL"] select').value === 'door', 'Papéis sugeridos');
    check($('.vim-content').textContent.includes('confiança alta'), 'Confiança das sugestões');
    check(painted() > 100, 'A prévia ficou vazia');
    set('Papel de Wheel_RR', 'body');
    check($('[data-act="apply"]').disabled, 'Ajuste manual exige nova prévia');
    await analyze();
    check($('[data-act="apply"]').disabled && $('.vr-status').textContent.includes('rb'), 'Faltando roda, não importa');
    set('Papel de Wheel_RR', 'wheel-rb');
    await analyze();
    await act('apply');
    await wait(() => !document.querySelector('.vim-dialog') && vr('.vr-card[data-id="glb_ui"]') && vr('.vr-side small')?.textContent.startsWith('glb_ui'), 'O importado não apareceu na biblioteca');
    check(vr('.vr-card[data-id="glb_ui"]').textContent.includes('importado') && vr('.vr-card[data-id="glb_ui"]').textContent.includes('rascunho'), 'Selos de importado/rascunho');
    let type = await loadVehicleType('glb_ui');
    const mesh = makeVehicleMesh(type, 0x2266dd);
    check(mesh.userData.wheels.length === 4 && mesh.userData.door && type.man.dims.len === 4.2, 'O jogo não monta o importado');
    check(ED.models.some(m => m.id === 'glb_ui' && m.kind === 'car'), 'Fora da lista de modelos do editor');
    const verts = type.man.meshes.body.verts;

    await act('reimport', vr);
    await wait(() => $('.vim-part') && !$('[data-act="analyze"]').disabled, 'A reimportação não analisou o arquivo guardado');
    set('Arquivo do modelo', folder + 'carro2.glb');
    await analyze();
    const notes = $('.vim-notes').textContent;
    check(notes.includes('Wheel_RR → pneu_x') && notes.includes('Body → Casco'), 'Relatório de renomeadas: ' + notes);
    check($('.vim-part[data-key="pneu_x"] select').value === 'wheel-rb', 'Papel preservado na peça renomeada');
    await act('apply');
    await wait(() => !document.querySelector('.vim-dialog') && vr('.vr-side small')?.textContent.startsWith('glb_ui'), 'A reimportação não gravou');
    check((await info('glb_ui')).importRecord.nodes.some(n => n.key === 'pneu_x'), 'Mapa de peças não atualizado');

    /* o Studio abre o importado com as peças da importação */
    (await wait(() => vr('[data-act="inspect"]'), 'Sem botão do Studio')).click();
    await wait(() => document.querySelector('.vi-dialog [data-act="close"]:not([disabled])') && document.querySelector('.vi-dialog .vs-tree [data-key="0"]') && !document.querySelector('.vi-dialog .vs-status, .vi-dialog .vi-status').textContent, 'O Studio não abriu o importado');
    await wait(() => document.querySelector('.vi-dialog .vs-tree').textContent.includes('Cabin'), 'Peças da importação ausentes no Studio');
    document.querySelector('.vi-dialog [data-act="close"]').click();

    openVehicleRegistry('glb_ui');
    await act('remove', vr);
    await wait(() => !vr('.vr-card[data-id="glb_ui"]') && vr('.vr-status').textContent.includes('lixeira'), 'Não removeu o importado');
    await act('undo', vr);
    await wait(() => vr('.vr-card[data-id="glb_ui"]') && !document.querySelector('.vr-dialog.busy'), 'Desfazer não trouxe o importado de volta');
    type = await loadVehicleType('glb_ui');
    check(type.man.wheels.length === 4 && verts > 0, 'Modelo restaurado não carrega');
    vr('[data-act="close"]').click();
    check(JSON.stringify(ED.map) === map, 'O mapa não pode mudar');
    return { ok: true };
  } finally { window.confirm = realConfirm; }
})();
