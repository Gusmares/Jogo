/* Roda dentro do editor, numa CÓPIA do projeto (grava dados): node engine/tools/test-vehicle-registry.js */
(async () => {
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
  const node = key => $('.vs-tree [data-key="' + key + '"]');
  const set = (label, value) => { const control = field(label); check(control && !control.disabled, 'Campo ausente: ' + label); control.value = value; control.dispatchEvent(new Event('change')); };
  const command = (name, args) => edApi('vehicle-command', { command: name, args });
  const gol = () => edApi('vehicle?id=vw_gol');
  const idle = () => wait(() => $('[data-act="close"]:not([disabled])') && node('0') && !$('.vi-status').textContent, 'O Studio não ficou pronto');
  /* o que o jogo usaria agora */
  const game = async () => {
    const type = await loadVehicleType('vw_gol');
    return { r: type.man.wheels[0].r, drive: VehicleDefs.drivetrain(vehicleDrivetrains.vw_gol, type.man)?.drive };
  };
  const stored = async (radius, message) => {
    await idle();
    await wait(async () => (await game()).r === radius, message + ' (raio no jogo)');
    await idle();
  };
  const act = async name => { (await wait(() => $('[data-act="' + name + '"]:not([disabled])'), 'Botão indisponível: ' + name)).click(); };
  const map = JSON.stringify(ED.map), original = (await loadVehicleType('vw_gol')).man.wheels[0];
  try {
    await command('vehicle.update', { id: 'vw_gol', patch: { wheels: { 0: { radius: .4 } }, handling: { drive: 'rear' } } });
    await edLoadModels();
    openVehicleInspector('vw_gol');
    await idle();
    node('0').click();
    check(field('Raio físico').value === '0.4' && node('0').textContent.includes('definição'), 'O Studio não mostrou a roda da definição');
    node('drivetrain').click();
    check(field('Eixo de tração').value === 'rear', 'O Studio não mostrou a tração da definição');
    check($('[data-act="save"]').disabled, 'Abrir não pode deixar nada a salvar');
    set('Eixo de tração', 'all');
    node('0').click();
    set('Raio físico', '0.35');
    await act('save');
    await stored(.35, 'Salvar');
    let info = await gol();
    check(!info.definition.wheels && !info.definition.handling, 'A definição continuou escondendo o ajuste: ' + JSON.stringify(info.definition));
    check(info.legacy.repairs.wheels[0].r === .35 && (await game()).drive === 'all', 'O jogo não usa o que o Studio salvou');
    check(field('Raio físico').value === '0.35', 'O Studio não recarregou o salvo');
    await act('undo');
    await stored(.4, 'Desfazer');
    check((await game()).drive === 'rear' && (await gol()).definition.wheels[0].radius === .4, 'O desfazer não voltou a definição');
    await act('redo');
    await stored(.35, 'Refazer');

    await command('vehicle.create', { definition: { id: 'gol_studio', base: 'vw_gol', wheels: { 0: { radius: .45 } } } });
    node('0').click();
    set('Raio físico', '0.37');
    $('[data-act="save"]').click();
    await stored(.37, 'Segundo salvar');
    const fix = await wait(() => [...document.querySelectorAll('.vs-log button')].find(button => button.textContent === 'Usar o do modelo'), 'Faltou o aviso da variante');
    check((await loadVehicleType('gol_studio')).man.wheels[0].r === .45, 'A variante deveria manter o ajuste próprio');
    fix.click();
    await wait(async () => (await loadVehicleType('gol_studio')).man.wheels[0].r === .37, 'A variante não passou a usar o modelo');
    await idle();
    check(JSON.stringify(ED.map) === map, 'O Studio alterou o mapa');
    $('[data-act="close"]').click();
    await wait(() => !document.querySelector('.vi-dialog'), 'O Studio não fechou');
    return { ok: true, original: original.r };
  } finally {
    document.querySelector('.vi-dialog')?.close();
  }
})()
