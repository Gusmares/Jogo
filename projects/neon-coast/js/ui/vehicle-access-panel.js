/* NEON COAST — inventário do porta-malas e ficha do veículo inspecionado. */
(function () {
  let panel;
  const numbers = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = value;
    return node;
  }

  function trunkContents(capacityKg) {
    const body = element('div', 'vehicle-access-storage');
    const empty = element('p', 'vehicle-access-empty', 'Nenhum item guardado');
    body.append(empty);
    if (Number.isFinite(capacityKg) && capacityKg > 0) {
      const load = element('div', 'vehicle-access-load');
      load.append(element('span', '', 'Carga'), element('strong', '', '0 / ' + numbers.format(capacityKg) + ' kg'));
      const meter = element('meter', 'vehicle-access-meter');
      meter.max = capacityKg;
      meter.value = 0;
      meter.setAttribute('aria-label', 'Carga do porta-malas em quilogramas');
      body.append(load, meter);
    }
    return body;
  }

  function technicalDetails(specs) {
    const list = element('dl', 'vehicle-access-specs');
    for (const [label, value] of specs || []) {
      if (!label || value == null || value === '') continue;
      list.append(element('dt', '', label), element('dd', '', value));
    }
    return list.childElementCount ? list : element('p', 'vehicle-access-empty', 'Ficha técnica indisponível');
  }

  function show(mode, data = {}) {
    const hud = document.getElementById('hud');
    if (!hud || window.NEON_EDITOR || (mode !== 'trunk' && mode !== 'hood')) return;
    if (!panel) {
      panel = element('section', 'vehicle-access-panel');
      panel.setAttribute('aria-labelledby', 'vehicleAccessTitle');
      hud.append(panel);
    }
    const title = element('h2', '', mode === 'trunk' ? 'Porta-malas' : 'Ficha técnica');
    title.id = 'vehicleAccessTitle';
    const header = element('header', 'vehicle-access-heading');
    header.append(title);
    if (data.name) header.append(element('span', 'vehicle-access-name', data.name));
    panel.replaceChildren(header, mode === 'trunk' ? trunkContents(data.capacityKg) : technicalDetails(data.specs));
    if (data.animated === false) panel.append(element('p', 'vehicle-access-footer', 'Abertura 3D indisponível neste modelo'));
    if (data.closeKey) {
      const footer = element('footer', 'vehicle-access-footer');
      footer.append(element('kbd', '', data.closeKey), element('span', '', mode === 'trunk' ? 'Fechar porta-malas' : 'Fechar capô'));
      panel.append(footer);
    }
    hud.dataset.vehicleAccess = mode;
    panel.hidden = false;
  }

  function hide() {
    if (!panel) return;
    panel.hidden = true;
    delete panel.parentElement.dataset.vehicleAccess;
  }

  window.vehicleAccessPanel = { show, hide };
})();
