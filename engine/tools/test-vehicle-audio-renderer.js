/* Fase 6B: som do veículo no Studio, numa CÓPIA do projeto (grava dados): node engine/tools/test-vehicle-registry.js.
   Escolher o perfil, ajustar, salvar, reabrir, ouvir a prévia e apagar, no modelo e numa variante. Vale com ou sem assets/audio. */
(async () => {
  const car = ED.models.find(model => !model.variant && model.kind === 'car' && !VehicleDefs.get(model.id));
  if (!car) return { ok: true, pulado: 'sem carro sem definição' };
  const ID = car.id, VAR = 'zz_audio';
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
  const field = label => $('.vs-panel [aria-label="' + label + '"]');
  const set = (label, value) => { const control = field(label); check(control && !control.disabled, 'Campo ausente: ' + label); control.value = value; control.dispatchEvent(new Event('change')); };
  const ready = () => wait(() => $('[data-act="close"]:not([disabled])') && $('.vs-tree [data-key="audio"]') && !$('.vi-status').textContent, 'O Studio não ficou pronto');
  const open = async () => { openVehicleInspector(ID); await ready(); $('.vs-tree [data-key="audio"]').click(); };
  const close = async () => { $('[data-act="close"]').click(); await wait(() => !document.querySelector('.vi-dialog'), 'O Studio não fechou'); };
  const definition = async id => (await edApi('vehicle?id=' + id)).definition;
  const save = async () => { $('[data-act="save"]').click(); await wait(() => $('[data-act="save"]').textContent === 'Salvar' && !$('[data-act="close"]').disabled, 'Não salvou'); await ready(); };
  const confirmBefore = window.confirm;
  window.confirm = () => true;
  try {
    const sounds = await sfxLoadManifest();
    await open();
    if (!sounds) {
      await wait(() => $('.vs-panel').textContent.includes('Sem a pasta assets/audio'), 'Aviso de pasta ausente');
      await close();
      return { ok: true, semSons: true };
    }
    await wait(() => field('Perfil de som'), 'Painel de som ausente');
    check($('[data-act="save"]').disabled, 'Abrir não altera nada');
    set('Perfil de som', 'pesado');
    check(Number(field('Tom do motor').value) === sfx.m.perfis.pesado.pitch, 'O perfil escolhido não apareceu');
    set('Tom da buzina', '99');
    check(Number(field('Tom da buzina').value) !== 99, 'Fora da faixa precisa ser recusado');
    set('Tom da buzina', '1.8');
    set('Volume das portas', '0.4');
    $('[data-act="undo"]').click();
    check(Number(field('Volume das portas').value) === 1, 'Desfazer');
    for (const what of ['motor', 'escape', 'pneus', 'porta', 'buzina']) {
      check(await sfxPreview(what, vsAudioProfile({ tuned: { inheritedAudio: {} }, type: { sourceMan: {}, man: { kind: 'car' } }, modelId: ID }, { profile: 'esportivo' })), 'Prévia muda: ' + what);
    }
    sfxPreviewStop();
    check(sfx.stats.loopsStarted.motor && sfx.stats.loopsStarted['carro.buzina'] && sfx.stats.played['carro.porta_abre'], 'A prévia não tocou ' + JSON.stringify(sfx.stats));
    $('[data-preview="buzina"]').click();
    await save();
    const saved = (await definition(ID)).audio;
    check(saved.profile === 'pesado' && saved.hornPitch === 1.8 && saved.doorVolume === undefined, 'Gravado ' + JSON.stringify(saved));
    await reloadVehicleData();
    check(VehicleDefs.get(ID).audio.hornPitch === 1.8, 'O índice do jogo não levou o som');
    await close();

    /* variante: herda o do modelo e guarda só o que muda */
    await edApi('vehicle-command', { command: 'vehicle.create', args: { definition: { id: VAR, base: ID, displayName: 'Teste de som' } } });
    await edLoadModels();
    await open();
    await wait(() => field('Ajustando'), 'Sem seletor de variante');
    set('Ajustando', VAR);
    await ready(); $('.vs-tree [data-key="audio"]').click();
    await wait(() => field('Perfil de som') && Number(field('Tom da buzina').value) === 1.8, 'A variante não herdou');
    set('Tom do motor', '1.3');
    await save();
    check(JSON.stringify((await definition(VAR)).audio) === '{"pitch":1.3}', 'Variante gravou demais');
    await reloadVehicleData();
    const mine = VehicleDefs.get(VAR).audio;
    check(mine.profile === 'pesado' && mine.pitch === 1.3, 'Índice da variante ' + JSON.stringify(mine));
    [...$('.vs-panel').querySelectorAll('button')].find(b => b.textContent === 'Apagar ajustes de som').click();
    await save();
    check(!(await definition(VAR)).audio?.pitch, 'A variante não voltou a herdar');
    set('Ajustando', ID);
    await ready(); $('.vs-tree [data-key="audio"]').click();
    await wait(() => field('Perfil de som'), 'Voltar ao modelo');
    [...$('.vs-panel').querySelectorAll('button')].find(b => b.textContent === 'Apagar ajustes de som').click();
    await save();
    check(!(await definition(ID)).audio, 'Não apagou o som do modelo');
    await close();
    await edApi('vehicle-command', { command: 'vehicle.remove', args: { id: VAR, confirm: true } });
    await edLoadModels();
    return { ok: true };
  } finally { window.confirm = confirmBefore; }
})()
