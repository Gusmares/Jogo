/* Fase 2C: oficina do modelo no editor (busca, exibição, medida, colisão, âncoras, materiais e peças), numa CÓPIA do projeto (grava
   dados): node engine/tools/test-vehicle-registry.js. Modelo com defeito: a largura do Sedã PMERJ 3 vem errada (4 m) e a colisão sai
   gigante. O que fica salvo aqui é conferido no jogo por test-vehicle-workshop-game.js. */
(async () => {
  const ID = 'pmerj_viatura_seda_3_pmerj';
  if (!ED.models.some(model => model.id === ID)) return { ok: true, pulado: 'sem o modelo ' + ID };
  const wait = async (find, message) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const result = await find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + (document.querySelector('.vs-log')?.textContent || 'console vazio'));
  };
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const $ = selector => document.querySelector('.vi-dialog ' + selector);
  const all = selector => [...document.querySelectorAll('.vi-dialog ' + selector)];
  const node = key => $('.vs-tree [data-key="' + key + '"]');
  const field = label => $('.vs-panel [aria-label="' + label + '"]');
  const set = (label, value) => { const control = field(label); check(control && !control.disabled, 'Campo ausente: ' + label); control.value = value; control.dispatchEvent(new Event('change')); };
  const press = text => { const button = all('.vs-panel button').find(item => item.textContent === text); check(button && !button.disabled, 'Botão ausente: ' + text); button.click(); };
  const tool = name => $('[data-tool="' + name + '"]');
  const ready = () => wait(() => $('[data-act="close"]:not([disabled])') && node('0') && node('collision') && $('.vs-tree [data-key^="body:"]') && !$('.vi-status').textContent, 'O Studio não ficou pronto');
  const open = async () => { openVehicleInspector(ID); await ready(); };
  const close = async () => { $('[data-act="close"]').click(); await wait(() => !document.querySelector('.vi-dialog'), 'O Studio não fechou'); };
  const find = text => { const search = $('[aria-label="Buscar na árvore"]'); search.value = text; search.dispatchEvent(new Event('input')); return all('.vs-tree .vs-node').filter(item => item.offsetParent); };
  const clickAt = (x, y) => { const canvas = $('canvas'), box = canvas.getBoundingClientRect(); canvas.dispatchEvent(new MouseEvent('click', { clientX: box.left + box.width * x, clientY: box.top + box.height * y })); };

  const map = JSON.stringify(ED.map), modeBefore = localStorage.getItem('neon.vehicleStudio.mode'), confirmBefore = window.confirm;
  localStorage.setItem('neon.vehicleStudio.mode', 'advanced');
  window.confirm = () => true;
  const before = await loadVehicleType(ID), auto = {};
  applyVehDims(auto, before.man);
  const glass = before.man.materials.findIndex(material => material.glass), wheelRadius = before.man.wheels[0].r;
  try {
    await open();
    /* busca */
    check(find('colisao').map(item => item.dataset.key).join() === 'collision', 'A busca (sem acento) não achou só a colisão');
    check(find('roda 1').some(item => item.dataset.key === '0') && !find('roda 1').some(item => item.dataset.key === 'door'), 'A busca não filtrou as rodas');
    check(find('zzzz').length === 0 && $('.vs-tree').textContent.includes('Nada encontrado'), 'Busca sem resultado');
    check(find('').length > 10, 'Limpar a busca não voltou a árvore');

    /* exibição: não mexe nos materiais do jogo */
    for (const name of ['wire', 'ghost', 'ortho', 'collision']) {
      tool(name).click();
      check(tool(name).getAttribute('aria-pressed') === 'true', 'Não ligou: ' + name);
    }
    check(before.mats.every(material => !material.wireframe), 'O wireframe vazou para os materiais do jogo');
    node('0').click();
    tool('solo').click();
    check(tool('solo').getAttribute('aria-pressed') === 'true' && !tool('show-all').disabled, 'Isolar a roda');
    tool('show-all').click();
    tool('hide').click();
    check(!tool('show-all').disabled, 'Ocultar a roda');
    tool('show-all').click();
    for (const name of ['wire', 'ghost', 'ortho', 'collision']) tool(name).click();

    /* medida */
    all('.vs-row button').find(button => button.textContent === 'Lado').click();
    tool('measure').click();
    clickAt(.5, .5);
    for (const x of [.48, .46, .52, .54]) if (!$('.vs-readout').textContent.startsWith('Distância')) clickAt(x, .5);
    check($('.vs-readout').textContent.startsWith('Distância'), 'A medida não saiu: ' + $('.vs-readout').textContent);
    tool('measure').click();
    check($('.vs-readout').hidden && $('[data-act="save"]').disabled, 'Medir não pode alterar nada');

    /* roda, pivô da porta e colisão */
    node('0').click();
    set('Raio físico', '0.4');
    node('door').click();
    set('Pivô Z', '0.8');
    node('collision').click();
    check(Number(field('Raio dos círculos').value) === Math.round(auto.cr * 1000) / 1000, 'Raio automático');
    set('Raio dos círculos', '1.05');
    check(Number(field('Meio comprimento').value) === Math.round((before.man.dims.len / 2 - 1.05) * 1000) / 1000, 'Meio comprimento acompanha o raio');
    set('Meio comprimento', '1.5');

    /* âncora: valor do modelo -> ajuste; as sem marcação ganham uma posição sugerida */
    node('anchor:exhaust').click();
    check($('.vs-panel').textContent.includes('Fumaça'), 'A âncora precisa dizer o que faz no jogo');
    press('Criar na posição sugerida');
    check(node('anchor:exhaust').textContent.includes('marcada') && Number(field('Posição Z').value) < 0, 'Sugestão do escapamento');
    node('anchor:seat-driver').click();
    check(!$('.vs-panel .vs-note') && field('Posição Y'), 'Banco sem os campos');
    set('Posição Y', '0.9');
    check(!$('[data-mode="translate"]').disabled, 'A âncora marcada precisa do gizmo');
    node('anchor:headlight-left').click();
    press('Marcar pelo clique');
    for (const x of [.5, .48, .52, .46, .54]) if (!node('anchor:headlight-left').textContent.includes('marcada')) clickAt(x, .5);
    check(node('anchor:headlight-left').textContent.includes('marcada'), 'O clique não marcou a âncora');
    press('Copiar para o outro lado');
    check(node('anchor:headlight-right').textContent.includes('marcada'), 'Simetria da âncora');

    /* material: o vidro vira opaco */
    if (glass >= 0) {
      node('material:' + glass).click();
      set('Acabamento', 'solid');
      check(node('material:' + glass).textContent.includes('substituído'), 'Material não substituído');
    }

    /* peça: nome, grupo, pivô, rotação */
    const key = $('.vs-tree [data-key^="body:"]').dataset.key;
    node(key).click();
    set('Nome na árvore', 'Peça corrigida');
    set('Grupo na árvore', 'Conserto');
    check(node(key).textContent.includes('Peça corrigida') && node(key).closest('details').dataset.group === 'Conserto', 'Renomear/agrupar');
    set('Pivô X', '0.25');
    set('Rotação Y', '5');
    check(field('Pivô X').value === '0.25', 'Pivô da peça');
    check(find('conserto').map(item => item.dataset.key).join() === key, 'Buscar pelo grupo');
    find('');

    /* desfazer do rascunho e salvar */
    $('[data-act="undo"]').click();
    node(key).click();
    check(field('Rotação Y').value === '0', 'Desfazer o último passo');
    $('[data-act="redo"]').click();

    /* volante e abertura da porta (fase 6A): marcar a peça, ajustar o giro e ver a prévia */
    node(key).click();
    press('Usar como volante');
    node('interaction').click();
    check(node('interaction').textContent.includes('volante marcado') && field('Inclinação da coluna'), 'Volante não marcado');
    set('Giro (vezes o esterço das rodas)', '4');
    const preview = field('Prévia do volante');
    preview.value = '0.4'; preview.dispatchEvent(new Event('input'));
    check(field('Prévia do volante') === preview, 'A prévia não pode redesenhar o controle');
    set('Abertura da porta', '80');
    $('[data-act="save"]').click();
    await wait(async () => (await edApi('vehicle?id=' + ID)).definition?.colliders?.radius === 1.05, 'Não salvou');
    await ready();
    await close();

    /* reabrir */
    await open();
    node('collision').click();
    check(field('Raio dos círculos').value === '1.05' && field('Meio comprimento').value === '1.5', 'Colisão não voltou ao reabrir');
    node('anchor:seat-driver').click();
    check(field('Posição Y').value === '0.9', 'Âncora não voltou');
    node(key).click();
    check(field('Nome na árvore').value === 'Peça corrigida' && field('Pivô X').value === '0.25' && field('Rotação Y').value === '5', 'Peça não voltou');
    check($('[data-act="save"]').disabled, 'Reabrir não pode deixar alterações');
    node('interaction').click();
    check(field('Giro (vezes o esterço das rodas)').value === '4' && field('Abertura da porta').value === '80', 'Volante ou porta não voltaram');

    /* o que o jogo usa */
    const type = await loadVehicleType(ID), car = {};
    applyVehDims(car, type.man);
    check(car.cr === 1.05 && car.hl === 1.5, 'Colisão no jogo: ' + car.cr + ' / ' + car.hl);
    check(type.man.wheels[0].r === .4 && wheelRadius !== .4 && type.man.door.pivot[2] === .8, 'Roda ou porta no jogo');
    check(vehicleSeat({ modelId: ID })[1] === .9, 'Banco no jogo');
    const built = makeVehicleMesh(type);
    check(type.man.anchors.exhaust && type.man.steering.ratio === 4 && built.userData.steering, 'Volante ou escape no jogo');
    check(Math.abs(built.userData.door.open - 80 * Math.PI / 180) < 1e-6, 'Abertura da porta no jogo');
    if (glass >= 0) check(!type.man.materials[glass].glass && !type.mats[glass].transparent, 'O vidro deveria ter ficado opaco');
    check(JSON.stringify(ED.map) === map, 'A oficina alterou o mapa');

    /* desfazer o passo gravado e refazer: cria/remove a definição do modelo */
    await ready();
    $('[data-act="undo"]').click();
    await wait(async () => !(await edApi('vehicle?id=' + ID)).definition, 'Desfazer não tirou a definição');
    await ready();
    $('[data-act="redo"]').click();
    await wait(async () => (await edApi('vehicle?id=' + ID)).definition?.colliders?.radius === 1.05, 'Refazer');
    await ready();
    await close();
    return { ok: true, antes: { cr: auto.cr, hl: auto.hl }, vidro: glass };
  } finally {
    document.querySelector('.vi-dialog')?.close();
    window.confirm = confirmBefore;
    if (modeBefore) localStorage.setItem('neon.vehicleStudio.mode', modeBefore);
  }
})()
