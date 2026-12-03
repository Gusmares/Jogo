/* NEON COAST — Painel de controles enquanto C está pressionado. */
'use strict';

const vehicleCabinPanel = { open: false, car: null, selected: 0, rows: [] };
const CABIN_ACTIONS = [
  ['engine', 'Motor'], ['parking', 'Freio de estacionamento'], ['headlights', 'Faróis'],
  ['left', 'Pisca esquerdo'], ['right', 'Pisca direito'], ['hazard', 'Pisca-alerta'],
  ['driver', 'Vidro do motorista'], ['passenger', 'Vidro do passageiro'], ['door', 'Portas']
];

function cabinControlCar() {
  if (window.NEON_EDITOR || !started || paused || player.dead || player.trans || window.vehicleAccess?.active) return null;
  if (typeof selectionWheel !== 'undefined' && selectionWheel.open) return null;
  return player.car;
}

function prepareVehicleCabinPanel() {
  const p = vehicleCabinPanel;
  if (p.element) return;
  const element = p.element = document.createElement('section');
  element.id = 'vehicleCabin';
  element.hidden = true;
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-labelledby', 'vehicleCabinTitle');
  element.innerHTML = '<div class="cabin-controls"><header><h2 id="vehicleCabinTitle">Cabine</h2><p></p></header><div class="cabin-actions"></div><footer><span><kbd>↑</kbd> <kbd>↓</kbd> Selecionar</span><span><kbd>Enter</kbd> Alterar</span><span>Solte <kbd>C</kbd> para fechar</span></footer></div>';
  p.name = element.querySelector('header p');
  for (const [index, [, name]] of CABIN_ACTIONS.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    const key = document.createElement('kbd');
    key.textContent = index + 1;
    const label = document.createElement('span');
    label.textContent = name;
    const status = document.createElement('strong');
    button.append(key, label, status);
    button.addEventListener('click', () => selectVehicleCabinAction(index, true));
    element.querySelector('.cabin-actions').append(button);
    p.rows.push({ button, status });
  }
  document.body.append(element);
}

function prepareVehicleCabinDashboard() {
  const p = vehicleCabinPanel;
  if (p.dashboard) return;
  const dashboard = p.dashboard = document.createElement('div');
  dashboard.className = 'cabin-dashboard';
  dashboard.hidden = true;
  dashboard.innerHTML = '<span title="Pisca esquerdo" aria-label="Pisca esquerdo">←</span><span title="Pisca direito" aria-label="Pisca direito">→</span><span title="Freio de estacionamento" aria-label="Freio de estacionamento">P</span>';
  document.getElementById('speedo')?.prepend(dashboard);
}

function renderVehicleCabinPanel() {
  const p = vehicleCabinPanel, c = p.car;
  if (!c) return;
  const state = ensureVehicleCabin(c);
  const door = c.mesh.userData.door;
  const labels = { auto: 'Automáticos', on: 'Ligados', off: 'Desligados' };
  const states = [
    [vehicleCabinEngineOn(c) ? 'Ligado' : 'Desligado', vehicleCabinEngineOn(c)],
    [state.parkingBrake ? 'Acionado' : 'Solto', state.parkingBrake],
    [labels[state.headlights], state.headlights === 'on'],
    [vehicleCabinSignal(c, 'left') ? 'Ligado' : 'Desligado', vehicleCabinSignal(c, 'left')],
    [vehicleCabinSignal(c, 'right') ? 'Ligado' : 'Desligado', vehicleCabinSignal(c, 'right')],
    [state.hazard ? 'Ligado' : 'Desligado', state.hazard]
  ];
  for (const side of ['driver', 'passenger']) {
    const available = vehicleCabinWindowAvailable(c, side);
    const opened = !!state.windowTargets[side];
    states.push([available ? opened ? 'Baixado' : 'Levantado' : 'Indisponível', opened, !available]);
  }
  const moving = Math.abs(c.speed) > 1;
  states.push([!door ? 'Indisponível' : door.target ? 'Abertas' : moving ? 'Pare para abrir' : 'Fechadas', !!door?.target, !door || (!door.target && moving)]);
  for (const [index, [value, active, disabled]] of states.entries()) {
    const { button, status } = p.rows[index];
    if (status.textContent !== value) status.textContent = value;
    button.classList.toggle('cabin-selected', index === p.selected);
    button.classList.toggle('cabin-active', !!active);
    button.disabled = !!disabled;
  }
}

function openVehicleCabinPanel(car) {
  prepareVehicleCabinPanel();
  const p = vehicleCabinPanel;
  p.open = true;
  p.car = car;
  p.selected = 0;
  p.name.textContent = car.vehName || '';
  p.name.hidden = !car.vehName;
  p.element.hidden = false;
  document.body.classList.add('vehicle-cabin-open');
  // Preserva as teclas de direção já pressionadas e deixa o próprio jogo receber os keyup.
  dragging = false;
  if (typeof weapons !== 'undefined') {
    weapons.trigger = false;
    weapons.fired = false;
    keys.MouseRight = false;
  }
  renderVehicleCabinPanel();
}

function closeVehicleCabinPanel() {
  const p = vehicleCabinPanel;
  if (!p.open) return;
  p.element.hidden = true;
  p.open = false;
  p.car = null;
  document.body.classList.remove('vehicle-cabin-open');
}

function selectVehicleCabinAction(index, activate = false) {
  const p = vehicleCabinPanel;
  if (!p.open || p.car !== cabinControlCar() || p.rows[index].button.disabled) return;
  p.selected = index;
  if (activate) operateVehicleCabin(p.car, CABIN_ACTIONS[index][0]);
  renderVehicleCabinPanel();
}

function stepVehicleCabinPanel(step) {
  const p = vehicleCabinPanel;
  const count = p.rows.length;
  let index = p.selected;
  do {
    index = (index + step + count) % count;
  } while (p.rows[index].button.disabled);
  selectVehicleCabinAction(index);
}

function updateVehicleCabinPanel() {
  const p = vehicleCabinPanel;
  const c = cabinControlCar();
  if (p.open) {
    if (c !== p.car) closeVehicleCabinPanel();
    else renderVehicleCabinPanel();
  }
  const left = vehicleCabinSignal(c, 'left'), right = vehicleCabinSignal(c, 'right'), parking = vehicleCabinParked(c);
  if (!left && !right && !parking) {
    if (p.dashboard) p.dashboard.hidden = true;
    return;
  }
  prepareVehicleCabinDashboard();
  p.dashboard.hidden = false;
  const blink = vehicleCabinBlinkVisible(c);
  for (const [i, on] of [left && blink, right && blink, parking].entries()) p.dashboard.children[i].classList.toggle('cabin-indicator-on', on);
}

if (!window.NEON_EDITOR) {
  addEventListener('keydown', e => {
    const p = vehicleCabinPanel, c = cabinControlCar();
    if (!c) return;
    if (!e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
      if (!e.repeat) operateVehicleCabin(c, e.code === 'BracketLeft' ? 'left' : 'right');
    } else if (e.code === 'KeyC') {
      if (!e.repeat && !p.open) openVehicleCabinPanel(c);
    } else if (p.open) {
      if (e.code === 'Escape') closeVehicleCabinPanel();
      else if (e.code === 'ArrowUp') stepVehicleCabinPanel(-1);
      else if (e.code === 'ArrowDown') stepVehicleCabinPanel(1);
      else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat) selectVehicleCabinAction(p.selected, true);
      else {
        const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
        if (digit && !e.repeat) selectVehicleCabinAction(Number(digit[1]) - 1, true);
      }
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  addEventListener('keyup', e => {
    if (e.code === 'KeyC' && vehicleCabinPanel.open) {
      closeVehicleCabinPanel();
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  addEventListener('blur', closeVehicleCabinPanel);
  for (const event of ['mousemove', 'mousedown', 'mouseup']) {
    addEventListener(event, e => {
      if (vehicleCabinPanel.open && (locked || !vehicleCabinPanel.element.contains(e.target))) e.stopImmediatePropagation();
    }, true);
  }
}
