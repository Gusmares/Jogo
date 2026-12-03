/* Rodar com npm run test:editor -- --script engine/tools/test-vehicle-inspector-renderer.js */
(async () => {
  const wait = async (find, message) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(message + ' — ' + (document.querySelector('.vi-status')?.textContent || 'sem mensagem'));
  };
  const change = (input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('change'));
  };
  const map = JSON.stringify(ED.map), dirty = ED.dirty, previousSelection = ED.sel;
  edSelect(ED.map.vehicles[0].id);
  let dialog;
  const open = async () => {
    openVehicleInspector('vw_gol');
    dialog = document.querySelector('.vi-dialog[open]');
    await wait(() => parts().length === 6, 'O Gol não exibiu quatro rodas e porta');
  };
  const close = async () => {
    if (dialog?.open) dialog.close();
    await wait(() => !dialog?.isConnected, 'O inspetor não fechou');
  };
  const parts = () => [...dialog.querySelectorAll('.vi-parts button')];
  const load = async (id, filter) => {
    change(dialog.querySelector('[aria-label="Modelo de veículo"]'), id);
    await wait(() => parts().length > 0, 'O modelo ' + id + ' não carregou');
    const result = filter(parts());
    if (!result) throw new Error('Peças inesperadas em ' + id + ': ' + parts().map(button => button.textContent).join(' | '));
    return result;
  };
  try {
    await open();
    const drive = dialog.querySelector('[aria-label="Eixo de tração"]');
    const steer = dialog.querySelector('[aria-label="Eixo de esterço"]');
    if (drive.disabled || steer.disabled) throw new Error('Os eixos do Gol não estão editáveis');
    change(drive, 'rear');
    change(steer, 'front');
    if (!dialog.textContent.includes('Recebem torque: rodas 3, 4 · Esterçam: rodas 1, 2')) throw new Error('As rodas ativas estão incorretas');
    change(drive, 'all');
    change(steer, 'all');
    if (!dialog.textContent.includes('Recebem torque: rodas 1, 2, 3, 4 · Esterçam: rodas 1, 2, 3, 4')) throw new Error('Os dois eixos não foram reconhecidos');
    await close();

    await open();
    parts().at(-1).click();
    parts().at(-1).dispatchEvent(new KeyboardEvent('keydown', { code: 'Delete', bubbles: true }));
    change(dialog.querySelector('[aria-label="Nível de detalhe"]'), '1');
    await load('br_dft30', buttons => buttons.length >= 5);
    const logo = dialog.querySelector('[aria-label="Logo do baú"]');
    if (logo.options.length !== 4 || logo.parentNode.hidden) throw new Error('O caminhão precisa oferecer as quatro opções de baú');
    change(logo, 'jm_logistica');
    const truck = await loadVehicleType('br_dft30');
    const cargoVehicle = makeVehicleMesh(truck, undefined, 'bahamas');
    const { cargo, tilt } = cargoVehicle.userData;
    if (cargoVehicle.userData.wheels.length !== 6 || truck.man.wheels[0].set === truck.man.wheels[2].set) {
      throw new Error('O caminhão perdeu o eixo intermediário ou ganhou rodas traseiras na dianteira');
    }
    const logos = new Set(truck.cargoLiveries.map(livery => livery.geometry));
    for (const livery of truck.cargoLiveries) {
      if (!setVehicleCargoLivery(cargoVehicle, livery.id) || cargo.mesh.geometry !== livery.geometry) throw new Error('Não trocou o logo do baú');
      for (const level of [0, 1, 2]) {
        setVehLod(cargoVehicle.userData, level);
        if (tilt.children.filter(child => child.visible && logos.has(child.geometry)).length !== 1) throw new Error('O baú tem logos sobrepostos no LOD ' + level);
      }
    }
    for (const points of Object.values(cargoVehicle.userData.lights)) points.geometry.dispose();
    cargoVehicle.userData.ownedMats.forEach(material => material.dispose());
    await load('honda_biz', buttons => buttons.length === 3);
    await load('bus_belem', buttons => buttons.length >= 5);
    const appearance = dialog.querySelector('[aria-label="Pintura da família"]');
    if (appearance.options.length !== 3) throw new Error('A família Comil Svelto não tem as três pinturas');
    change(appearance, 'bus_sinoscap');
    await wait(() => appearance.value === 'bus_sinoscap' && !appearance.parentNode.hidden, 'Pintura Sinoscap não abriu');
    const [belem, sinoscap] = await Promise.all(['bus_belem', 'bus_sinoscap'].map(loadVehicleType));
    if (belem.geo.body !== sinoscap.geo.body) throw new Error('As pinturas carregaram malhas de carroceria separadas');
    if (belem.mats.every((material, index) => material.map === sinoscap.mats[index].map)) throw new Error('As pinturas precisam usar materiais próprios');
    const common = belem.man.materials.findIndex(material => material.tex === 'pneu');
    if (common < 0 || !belem.mats[common].map || belem.mats[common].map !== sinoscap.mats[common].map) throw new Error('As pinturas não compartilharam a textura do pneu');
    // a malha da roda do Paradiso vinha 8 cm fora do centro de giro: o carregador agora centraliza
    const wheel = await load('br_coach', buttons => buttons.find(button => button.textContent.startsWith('Roda 1')
      && !button.textContent.includes('diferença no contato')));
    wheel.click();
    const category = dialog.querySelector('[aria-label="Categoria do veículo"]');
    await wait(() => !category.disabled, 'Mapeamento do Paradiso indisponível');
    if (category.value !== 'bus') throw new Error('O Paradiso precisa carregar como ônibus');
    const door = await load('pmerj_viatura_seda_3_pmerj', buttons => buttons.find(button => button.textContent.includes('Porta do motorista')));
    door.click();
    const slot = dialog.querySelector('[aria-label="Peça para marcar"]');
    await wait(() => !slot.disabled, 'Mapeamento da viatura indisponível');
    change(slot, 'engine');
    const canvas = dialog.querySelector('canvas'), bounds = canvas.getBoundingClientRect();
    const save = slot.closest('section').querySelector('.primary');
    const coordinate = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 };
    // A captura de ponteiro do navegador depende de um ponteiro físico ativo.
    const capture = canvas.setPointerCapture;
    canvas.setPointerCapture = () => {};
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...coordinate, button: 0, pointerId: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...coordinate, clientX: coordinate.clientX + 12, pointerId: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...coordinate, pointerId: 1 }));
    canvas.dispatchEvent(new MouseEvent('click', coordinate));
    canvas.setPointerCapture = capture;
    if (!save.disabled) throw new Error('Arrastar o visor criou uma marca indevida');
    for (const height of [.5, .58, .65]) {
      canvas.dispatchEvent(new MouseEvent('click', { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height * height }));
      if (!save.disabled) break;
    }
    if (save.disabled || !slot.selectedOptions[0].textContent.includes('marcada')) throw new Error('O clique não marcou o motor');
    const repair = dialog.querySelector('[aria-label="Peça para reparar"]');
    change(repair, 'door');
    const fields = dialog.querySelector('.vi-repair-fields');
    change(fields.querySelector('input'), '0.2');
    const repairPanel = fields.closest('section');
    const doorPreview = [...repairPanel.querySelectorAll('button')].find(button => button.textContent === 'Abrir porta');
    doorPreview.click();
    if (doorPreview.textContent !== 'Fechar porta' || repairPanel.querySelector('.primary').disabled) throw new Error('O ajuste da porta não chegou à prévia');
  } finally {
    await close();
    edSelect(previousSelection);
  }
  if (JSON.stringify(ED.map) !== map || ED.dirty !== dirty) throw new Error('A inspeção alterou o mapa');
  let pecasImportadas = null;
  if (ED.models.some(model => model.id === 'pmerj_seda_3_reparado')) {
    openVehicleInspector('pmerj_seda_3_reparado');
    dialog = document.querySelector('.vi-dialog[open]');
    try {
      const source = await wait(() => {
        const select = dialog.querySelector('[aria-label="Peça da importação"]');
        return select.options.length > 1 && select;
      }, 'As peças da variante não carregaram');
      const door = [...source.options].find(option => option.textContent === 'Door_FL_ok');
      if (!door) throw new Error('A porta dianteira esquerda não foi preservada');
      change(source, door.value);
      await wait(() => dialog.textContent.includes('nó pai: door_lf_dummy'), 'A malha isolada não carregou');
      change(source, '');
      pecasImportadas = source.options.length - 1;
    } finally { await close(); }
  }
  return { reparoDePorta: true, pinturaCompartilhada: true, eixos: true, mapaPreservado: true, pecasImportadas };
})()
