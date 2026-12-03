/* Fase 4A: diagnóstico no Studio, numa CÓPIA do projeto (grava dados): node engine/tools/test-vehicle-registry.js.
   Colisão larga de propósito: listar, mostrar, ver o que muda, corrigir, desfazer e verificar o catálogo. */
(async () => {
  const car = ED.models.find(model => !model.variant && model.kind === 'car' && !VehicleDefs.get(model.id));
  if (!car) return { ok: true, pulado: 'sem carro sem definição' };
  const ID = car.id;
  const wait = async (find, message, tries = 300) => {
    for (let attempt = 0; attempt < tries; attempt++) {
      const result = await find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + (document.querySelector('.vs-log')?.textContent || 'console vazio'));
  };
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const $ = selector => document.querySelector('.vi-dialog ' + selector);
  const command = (name, args) => edApi('vehicle-command', { command: name, args });
  const definition = async () => (await edApi('vehicle?id=' + ID)).definition;
  const idle = () => $('[data-act="close"]:not([disabled])') && $('.vs-tree [data-key="diagnostics"]') && !$('.vi-status').textContent;
  await command('vehicle.update', { id: ID, patch: { colliders: { radius: 2.5 } } });
  try {
    await edLoadModels();
    openVehicleInspector(ID);
    await wait(idle, 'O Studio não ficou pronto');
    await wait(() => $('.vs-tree [data-key="diagnostics"]').textContent.includes('aviso'), 'A árvore não mostrou o aviso');
    $('.vs-tree [data-key="diagnostics"]').click();
    const issue = () => $('.vs-issue[data-code="collider-width"]');
    check(issue(), 'Colisão larga não listada');
    issue().querySelector('[data-act="diag-fix"]').click();
    await wait(() => $('.vs-plan'), 'Sem prévia da correção');
    check($('.vs-plan').textContent.includes('colliders.radius'), 'Prévia sem o que muda');
    check((await definition()).colliders.radius === 2.5, 'A prévia não pode gravar');
    $('[data-act="diag-cancel"]').click();
    check(!$('.vs-plan'), 'Cancelar');
    issue().querySelector('[data-act="diag-focus"]').click();
    check($('.vs-tree [data-key="collision"].on'), 'Não focou a colisão');
    $('.vs-tree [data-key="diagnostics"]').click();
    issue().querySelector('[data-act="diag-fix"]').click();
    await wait(() => $('[data-act="diag-apply"]:not([disabled])'), 'Sem botão de aplicar');
    $('[data-act="diag-apply"]').click();
    await wait(() => idle() && $('.vs-panel h3')?.textContent === 'Diagnóstico' && !issue() && !$('.vs-plan'), 'A correção não aplicou');
    check((await definition()).colliders.radius < 1.7, 'Raio não corrigido');
    await wait(() => $('[data-act="undo"]:not([disabled])'), 'Desfazer indisponível');
    $('[data-act="undo"]').click();
    await wait(() => idle() && issue(), 'Desfazer não voltou');
    check((await definition()).colliders.radius === 2.5, 'Desfazer não restaurou');
    $('[data-act="diag-all"]').click();
    await wait(() => $('[data-role="diag-batch"]')?.textContent.startsWith('Verificados') && !$('[data-act="diag-stop"]'), 'O lote não terminou', 1800);
    const text = $('[data-role="diag-batch"]').textContent, [, done, total] = text.match(/(\d+) de (\d+)/);
    check(done === total && Number(total) > 0, 'Lote incompleto: ' + text);
    $('[data-act="close"]').click();
    return { ok: true, lote: text };
  } finally {
    await command('vehicle.update', { id: ID, unset: ['colliders'] });
    await edLoadModels();
  }
})();
