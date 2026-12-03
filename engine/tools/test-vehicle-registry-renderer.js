/* Roda dentro do editor, numa cópia do projeto: node engine/tools/test-vehicle-registry.js */
(async () => {
  const wait = async (find, message) => {
    for (let attempt = 0; attempt < 300; attempt++) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + (document.querySelector('.vr-status')?.textContent || 'sem mensagem'));
  };
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const $ = selector => document.querySelector('.vr-dialog ' + selector);
  const field = label => $('[aria-label="' + label + '"]');
  const set = (label, value) => {
    const control = field(label);
    check(control, 'Campo ausente: ' + label);
    if (control.type === 'checkbox') control.checked = value; else control.value = value;
    control.dispatchEvent(new Event(control.tagName === 'SELECT' || control.type === 'checkbox' ? 'change' : 'input'));
  };
  const idle = () => wait(() => !$('.busy') && !document.querySelector('.vr-dialog.busy'), 'A operação não terminou');
  const act = async name => { const b = await wait(() => $('[data-act="' + name + '"]:not([disabled])'), 'Botão indisponível: ' + name); b.click(); await idle(); };
  const card = id => $('.vr-card[data-id="' + id + '"]');
  const cards = () => document.querySelectorAll('.vr-dialog .vr-card').length;
  const message = text => wait(() => $('.vr-status').textContent.includes(text), 'Mensagem esperada: ' + text);
  const heading = text => wait(() => $('.vr-side h3')?.textContent === text, 'Painel esperado: ' + text);
  const open = async id => { card(id).querySelector('.vr-open').click(); await wait(() => $('.vr-side small')?.textContent.startsWith(id), 'Não abriu ' + id); };
  const info = id => edApi('vehicle?id=' + id);

  const map = JSON.stringify(ED.map), realPlay = edPlay, realConfirm = confirm;
  let tested = null;
  window.edPlay = async id => { tested = id; };
  window.confirm = () => true;
  try {
    document.getElementById('edVehicleInspect').click();
    await wait(() => card('vw_gol'), 'A biblioteca não listou os veículos');
    const total = cards();
    card('vw_gol').scrollIntoView();
    await wait(() => card('vw_gol').querySelector('.vr-th').style.backgroundImage.startsWith('url("data:image/png'), 'Sem miniatura');

    set('Filtrar por função', 'police');
    set('Filtrar por carroceria', 'pickup');
    check(card('hilux_rota')?.textContent.includes('Polícia · Picape') && !card('br_firela'), 'Polícia e carroceria não foram combinadas');
    await open('hilux_rota');
    await act('inspect');
    const back = await wait(() => document.querySelector('.vi-dialog [data-act="back-to-library"]'), 'Sem volta para a biblioteca');
    back.click();
    await wait(() => !document.querySelector('.vi-dialog') && card('hilux_rota')?.classList.contains('on'), 'Não retornou ao veículo selecionado');
    check(field('Filtrar por função').value === 'police' && field('Filtrar por carroceria').value === 'pickup', 'A volta perdeu os filtros');
    set('Filtrar por função', 'fire');
    set('Filtrar por carroceria', 'truck');
    check(card('br_firela')?.textContent.includes('Bombeiros · Caminhão') && !card('hilux_rota'), 'Os caminhões dos bombeiros não foram separados');
    set('Filtrar por função', '');
    set('Filtrar por carroceria', '');

    set('Buscar veículo', 'vw_gol');
    check(card('vw_gol') && cards() < total, 'A busca não filtrou');
    set('Buscar veículo', '');
    set('Filtrar por categoria', 'motorcycle');
    check(!card('vw_gol') && cards() > 0, 'O filtro de tipo não funcionou');
    set('Filtrar por categoria', '');

    card('vw_gol').querySelector('.vr-star').click(); await idle();
    await wait(() => card('vw_gol').querySelector('.vr-star.on'), 'Não favoritou');
    set('Filtrar por situação', 'favorite');
    check(cards() === 1, 'Filtro de favoritos errado');
    set('Filtrar por situação', 'all');
    await open('vw_gol');
    check(!$('[data-act="rename"]'), 'Modelo original não troca de ID');
    check($('[data-act="remove"]').textContent.startsWith('Remover ajustes'), 'Modelo original só remove os ajustes');

    /* criar -> duplicar -> renomear -> testar */
    await act('new');
    set('Nome do novo veículo', 'ZZ Teste Ágil');
    check(field('ID do novo veículo').value === 'zz_teste_agil', 'ID sugerido errado');
    set('Veículo base', 'vw_gol');
    set('Modelo de partida', 'rear');
    await act('submit');
    await heading('ZZ Teste Ágil');
    let data = await info('zz_teste_agil');
    check(data.definition.base === 'vw_gol' && data.definition.handling.drive === 'rear' && data.definition.status === 'draft', 'Criação errada');

    await act('duplicate');
    set('Nome do novo veículo', 'ZZ Cópia');
    set('ID do novo veículo', 'zz_copia');
    await act('submit');
    await heading('ZZ Cópia');

    set('Nome', 'ZZ Renomeado'); set('Fabricante', 'Neon'); set('Descrição', 'criado no teste');
    set('Publicação', 'ready'); set('Circula no trânsito', true); set('Peso no trânsito', '3');
    await act('save');
    await heading('ZZ Renomeado');
    data = await info('zz_copia');
    check(data.definition.manufacturer === 'Neon' && data.definition.gameplay.trafficWeight === 3 && data.definition.status === 'ready', 'Dados não salvos');
    check(VehicleDefs.get('zz_copia').traffic === true, 'Índice do jogo não atualizou');
    check(ED.models.some(m => m.id === 'zz_copia' && m.name === 'ZZ Renomeado'), 'Biblioteca do mapa não atualizou');

    set('Vezes no Rio', '0'); set('Circula das (hora)', '22'); set('Até (hora)', '5');
    await act('save');
    await wait(async () => (await info('zz_copia')).trafficProfile?.hours?.[0] === 22, 'Perfil de trânsito não salvo');
    check((await info('zz_copia')).trafficProfile.regions.rj === 0, 'Região do perfil não salva');
    await wait(() => field('Vezes no Rio')?.value === '0' && field('Até (hora)').value === '5', 'O painel não mostrou o perfil salvo');

    set('Novo ID', 'zz_final');
    await act('rename');
    await wait(() => card('zz_final') && !card('zz_copia'), 'O ID não mudou');

    await act('test');
    check(tested === 'zz_final', 'Testar não chamou o veículo');
    const type = await loadVehicleType('zz_final');
    check(type.man.assetId === 'vw_gol' && type.man.name === 'ZZ Renomeado', 'O veículo não carrega no jogo');

    /* remoção bloqueada, com a lista */
    await act('remove');
    await message('Remoção bloqueada');
    check($('.vr-refs').textContent.includes('trânsito'), 'Faltou a lista de quem usa');
    set('Circula no trânsito', false);
    await act('save');
    await wait(() => field('Circula no trânsito') && !field('Circula no trânsito').checked, 'Não desmarcou o trânsito');
    await act('variant');
    set('Nome do novo veículo', 'ZZ Filho');
    await act('submit');
    await heading('ZZ Filho');
    await open('zz_final');
    await act('remove');
    await message('Remoção bloqueada');
    check($('.vr-refs').textContent.includes('zz_filho'), 'A variante deveria aparecer na lista');

    ED.map.vehicles.push({ id: 'zz_gerador', model: 'zz_filho', pos: [0, 0, 0] });
    await open('zz_filho');
    await act('remove');
    await message('Em uso no mapa aberto');
    ED.map.vehicles.pop();

    /* desativar e remover */
    set('Ativo no jogo', false);
    await act('save');
    await wait(() => card('zz_filho').textContent.includes('desativado'), 'Não desativou');
    await act('remove');
    await wait(() => !card('zz_filho'), 'Não removeu');
    await act('undo');
    await wait(() => card('zz_filho'), 'Desfazer não trouxe de volta');
    await act('redo');
    await wait(() => !card('zz_filho'), 'Refazer não removeu');
    for (const id of ['zz_final', 'zz_teste_agil']) {
      await open(id);
      await act('remove');
      await wait(() => !card(id), 'Não removeu ' + id);
    }
    check(cards() === total, 'Sobraram veículos de teste');
    check(JSON.stringify(ED.map) === map, 'O mapa mudou');
    await act('close');
    await wait(() => !document.querySelector('.vr-dialog'), 'A janela não fechou');
    return { ok: true, veiculos: total };
  } finally {
    window.edPlay = realPlay; window.confirm = realConfirm;
    document.querySelector('.vr-dialog')?.close();
  }
})();
