/* Fase 3B: dirigibilidade no Studio, numa CÓPIA do projeto (grava dados): node engine/tools/test-vehicle-registry.js.
   Ajustar, salvar, reabrir, comparar com o original e testar, no modelo e numa variante. */
(async () => {
  const car = ED.models.find(model => !model.variant && model.kind === 'car' && !VehicleDefs.get(model.id));
  if (!car) return { ok: true, pulado: 'sem carro sem definição' };
  const ID = car.id, VAR = 'zz_handling';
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
  const field = label => $('.vs-panel [aria-label="' + label + '"]');
  const set = (label, value) => { const control = field(label); check(control && !control.disabled, 'Campo ausente: ' + label); control.value = value; control.dispatchEvent(new Event('change')); };
  const tab = name => $('.vs-tabs [data-tab="' + name + '"]').click();
  const from = key => $('.vs-param[data-param="' + key + '"] .vs-from').textContent;
  const ready = () => wait(() => $('[data-act="close"]:not([disabled])') && $('.vs-tree [data-key="handling"]') && !$('.vi-status').textContent, 'O Studio não ficou pronto');
  const open = async id => { openVehicleInspector(id); await ready(); $('.vs-tree [data-key="handling"]').click(); };
  const close = async () => { $('[data-act="close"]').click(); await wait(() => !document.querySelector('.vi-dialog'), 'O Studio não fechou'); };
  const definition = async id => (await edApi('vehicle?id=' + id)).definition;
  const save = async () => { $('[data-act="save"]').click(); await wait(() => $('[data-act="save"]').textContent === 'Salvar' && !$('[data-act="close"]').disabled, 'Não salvou'); await ready(); };
  const gameCfg = async id => {
    await reloadVehicleData();
    const c = { x: 0, z: 0, h: 0 };
    applyVehDims(c, (await loadVehicleType(id)).man);
    return CarPhysics.configFor(c);
  };
  const confirmBefore = window.confirm, play = window.edPlay;
  window.confirm = () => true;
  try {
    await open(ID);
    check($('.vi-content.vs-wide') && field('Massa'), 'Painel de dirigibilidade ausente');
    check(from('mass') !== 'definido aqui' && $('[data-act="save"]').disabled, 'Abrir não altera nada');
    for (const name of Object.keys(VS_SYSTEMS)) { tab(name); check(all('.vs-param').length, 'Aba vazia: ' + name); }
    check(all('.vs-param').length && CarPhysics.PARAMS.every(p => VS_SYSTEMS[p.group]), 'Grupo sem aba');

    tab('chassis');
    const original = Number(field('Massa').value);
    set('Massa', '99999999');
    check(Number(field('Massa').value) === original && $('[data-act="save"]').disabled, 'Fora da faixa precisa ser recusado');
    set('Massa', '2222');
    check(from('mass') === 'definido aqui' && Number(field('Massa').value) === 2222, 'Massa não ficou');
    field('Restaurar Massa').click();
    check(Number(field('Massa').value) === original && $('[data-act="save"]').disabled, 'Restaurar volta ao original');
    $('[data-act="undo"]').click();
    check(Number(field('Massa').value) === 2222, 'Desfazer');
    tab('transmission');
    set('Tração', 'all');
    check(field('Tração').value === 'all' && !field('Força na frente (só tração integral)').disabled, 'Tração integral');
    tab('compare');
    check($('.vs-compare tr[data-param="mass"]') && $('.vs-compare tr[data-param="drive"]') || original === 2222, 'Comparação');
    /* bancada (4B): mede o rascunho ainda não salvo contra o original */
    const measure = async () => {
      [...all('.vs-panel button')].find(button => button.textContent === 'Medir e comparar').click();
      return wait(() => $('.vs-bench'), 'A bancada não respondeu', 600);
    };
    tab('compare');
    let table = await measure();
    const metric = key => [...table.querySelectorAll('tr[data-metric="' + key + '"] td')].map(td => td.textContent);
    check(table.querySelectorAll('tr[data-metric]').length > 20 && table.querySelector('tr.changed'), 'Comparação medida vazia ou sem diferença');
    check(metric('aceleracao.top').length === 2 && !(await definition(ID))?.handling, 'Medir não pode salvar');
    set('Comparar com', 'saved');
    check($('.vs-panel').textContent.includes('Os valores mudaram'), 'Resultado velho precisa ser marcado');
    table = await measure();
    check(table.querySelector('tr.changed'), 'Rascunho x salvo deveria diferir');
    await save();
    check((await definition(ID)).handling.mass === 2222, 'Definição sem a massa');
    let cfg = await gameCfg(ID);
    check(cfg.mass === 2222 && cfg.drive === 'all', 'O jogo não usa o que foi salvo: ' + cfg.mass + ' ' + cfg.drive);
    await close();

    await open(ID);
    tab('chassis');
    check(Number(field('Massa').value) === 2222 && from('mass') === 'definido aqui', 'Não voltou ao reabrir');
    $('[data-act="undo"]').click();                                   // desfaz o passo gravado
    await wait(async () => !(await definition(ID))?.handling, 'Desfazer gravado');
    await ready();
    $('[data-act="redo"]').click();
    await wait(async () => (await definition(ID))?.handling?.mass === 2222, 'Refazer gravado');
    await ready();
    await close();

    /* ao vivo: o rascunho vai para o canal (aqui o próprio teste faz o papel do jogo), sem salvar; descartar manda o salvo de volta */
    await open(ID);
    tab('chassis');
    let seen = (await edApi('vehicle-live?client=falso')).seq;
    const arrived = async mass => wait(async () => {
      const out = await edApi('vehicle-live?client=falso&after=' + seen + '&cars=1');
      seen = out.seq;
      return out.entries[ID]?.handling.mass === mass;
    }, 'Ao vivo: não chegou massa ' + mass);
    $('[aria-label="Ao vivo"]').click();
    await arrived(2222);
    set('Massa', '3333');
    await arrived(3333);
    await wait(async () => {                                          // o "jogo" continua perguntando enquanto o Studio confere
      seen = (await edApi('vehicle-live?client=falso&after=' + seen + '&cars=1')).seq;
      return /aplicado em 1 carro/.test($('.vs-log').textContent);
    }, 'Ao vivo sem aviso');
    check((await definition(ID)).handling.mass === 2222, 'Ao vivo não pode salvar');
    await close();                                                    // confirm = true: descarta
    await arrived(2222);
    check((await definition(ID)).handling.mass === 2222, 'Fechar sem salvar não altera a definição');

    /* variante: herda do modelo, ganha perfil próprio e o teste abre ela */
    await edApi('vehicle-command', { command: 'vehicle.create', args: { definition: { id: VAR, base: ID, displayName: 'Variante de ajuste' } } });
    await edLoadModels();
    await open(VAR);
    tab('chassis');
    check(field('Ajustando').value === VAR && from('mass') === 'herdado da base' && Number(field('Massa').value) === 2222, 'Herança na variante');
    set('Perfil de dirigibilidade', 'drift');
    tab('transmission');
    check(field('Tração').value === 'rear', 'Perfil drift deveria usar tração traseira');
    await save();
    const own = await definition(VAR);
    check(own.handling.drive === 'rear' && own.handling.stability === 0 && own.handling.mass === undefined, 'Variante: ' + JSON.stringify(own.handling));
    check((await definition(ID)).handling.stability === undefined, 'O modelo não pode mudar junto');
    cfg = await gameCfg(VAR);
    check(cfg.mass === 2222 && cfg.drive === 'rear' && cfg.stab === 0, 'Jogo na variante: ' + cfg.drive + ' ' + cfg.stab);
    let tested = '';
    window.edPlay = id => { tested = id; };
    $('[data-act="test"]').click();
    check(tested === VAR, 'Testar deveria abrir a variante: ' + tested);
    [...all('.vs-panel button')].find(button => button.textContent === 'Apagar ajustes daqui').click();
    await save();
    check(!(await definition(VAR)).handling, 'Apagar os ajustes da variante');
    set('Ajustando', ID);
    await ready();
    check(field('Ajustando').value === ID, 'Trocar para o modelo');
    await close();
    return { ok: true, modelo: ID };
  } finally {
    window.confirm = confirmBefore;
    window.edPlay = play;
  }
})()
