/* NEON ENGINE — Vehicle Studio: pista de testes (abrir o jogo numa estação, ver, comparar e exportar as gravações de telemetria).
   As estações vêm de js/world/test-track.js e os nomes das métricas de js/gameplay/vehicle-telemetry.js do projeto. */
'use strict';

/* env: { refresh(), log(texto, nível), drive(estação), vehicle() -> id } */
function createVehicleTestLab(env) {
  const state = { id: '', recordings: null, error: '', picked: [], compare: null, all: false, ticket: 0 };
  const command = args => edApi('vehicle-command', { command: 'vehicle.telemetry', args });

  async function load() {
    const ticket = ++state.ticket, id = env.vehicle();
    Object.assign(state, { id, error: '' });
    try {
      const result = await command(state.all ? {} : { id });
      if (ticket !== state.ticket) return;
      state.recordings = result.recordings;
      state.picked = state.picked.filter(name => result.recordings.some(r => r.name === name));
      if (state.picked.length < 2) state.compare = null;
    } catch (e) {
      if (ticket !== state.ticket) return;
      state.recordings = [];
      state.error = e.message;
    }
    env.refresh();
  }
  async function pick(name, on) {
    state.picked = on ? [...state.picked.filter(n => n !== name), name].slice(-2) : state.picked.filter(n => n !== name);
    state.compare = null;
    if (state.picked.length === 2) {
      try {
        const [a, b] = [...state.picked].sort((x, y) => state.recordings.findIndex(r => r.name === y) - state.recordings.findIndex(r => r.name === x));   // A = a mais antiga
        const result = await command({ compare: [a, b] });
        const full = await Promise.all([a, b].map(async n => (await command({ recording: n })).recording));
        if (state.picked.length === 2) state.compare = { ...result, full };
      } catch (e) { env.log('Comparação: ' + e.message, 'error'); }
    }
    env.refresh();
  }
  async function download(name, type) {
    try {
      const { recording } = await command({ recording: name });
      const blob = type === 'csv' ? new Blob([VehicleTelemetry.toCSV(recording)], { type: 'text/csv' }) : new Blob([JSON.stringify(recording)], { type: 'application/json' });
      const link = el('a', { href: URL.createObjectURL(blob), download: name + '.' + type });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
      env.log('Exportada: ' + name + '.' + type, 'ok');
    } catch (e) { env.log('Exportação: ' + e.message, 'error'); }
  }
  return {
    state, load, pick, download, env,
    open() { if (state.id !== env.vehicle()) { Object.assign(state, { recordings: null, picked: [], compare: null }); load(); } }
  };
}

/* velocidade das duas gravações no tempo */
function vtChart(full) {
  const canvas = el('canvas', { class: 'vs-chart', width: 640, height: 220, role: 'img', 'aria-label': 'Velocidade das duas gravações' });
  const g = canvas.getContext('2d');
  const series = full.map(r => {
    const t = r.columns.findIndex(c => c.key === 't'), v = r.columns.findIndex(c => c.key === 'speed');
    return r.rows.map(row => [row[t], Math.abs(row[v])]);
  });
  const time = Math.max(...series.map(s => s[s.length - 1][0]), 1), speed = Math.max(...series.flatMap(s => s.map(p => p[1])), 10);
  series.forEach((points, i) => {
    g.strokeStyle = ['#65e5dc', '#ffca63'][i]; g.lineWidth = 2; g.beginPath();
    points.forEach(([t, v], n) => { const x = t / time * 636 + 2, y = 216 - v / speed * 190; if (n) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  });
  g.fillStyle = '#9badb5'; g.font = '18px sans-serif';
  g.fillText('km/h (máx. ' + Math.round(speed) + ') × tempo (' + Math.round(time) + ' s) · A ciano · B amarelo', 6, 20);
  return canvas;
}

/* só em projetos que têm a pista (js/world/test-track.js) e a telemetria */
function vtTreeItem(ctx, item) { return typeof TestTrack === 'undefined' || typeof VehicleTelemetry === 'undefined' ? null : item('testlab', 'Pista de testes', ''); }

function vtRender(container, ctx) {
  const lab = ctx.testlab, state = lab.state;
  lab.open();
  const station = id => TestTrack.station(id)?.name || id;
  const button = (label, onclick, attrs) => el('button', { type: 'button', onclick, ...attrs }, label);
  const fmt = (value, digits) => value === undefined ? '—' : Number(value).toFixed(digits).replace('.', ',');
  container.append(el('h3', {}, 'Pista de testes'),
    el('p', { class: 'vs-origin' }, 'Abre o jogo já dentro de ' + lab.env.vehicle() + ', com a telemetria no rodapé. Usa o que está salvo; marque "Ao vivo" para mandar a dirigibilidade em edição.'),
    el('p', { class: 'vs-origin' }, 'No jogo: F6 próxima pista · F8 gravar/parar · F9 recomeçar · F10 exportar CSV.'),
    el('ul', { class: 'vs-stations' }, TestTrack.STATIONS.map(s => el('li', {},
      button('Dirigir', () => lab.env.drive(s.id), { disabled: ctx.busy, 'data-act': 'track', 'data-station': s.id, 'aria-label': 'Dirigir: ' + s.name }),
      el('span', {}, el('b', {}, s.name), el('small', {}, s.hint))))));

  const all = el('input', { type: 'checkbox', 'aria-label': 'Mostrar de todos os veículos' });
  all.checked = state.all;
  all.addEventListener('change', () => { state.all = all.checked; lab.load(); });
  container.append(el('h4', {}, 'Gravações'), el('div', { class: 'vs-row' }, button('Atualizar', () => lab.load(), { 'data-act': 'telemetry-refresh' }),
    el('label', { class: 'vi-check' }, all, 'todos os veículos')));
  if (state.error) return void container.append(el('p', { class: 'vs-note' }, 'Gravações indisponíveis: ' + state.error));
  if (!state.recordings) return void container.append(el('p', { role: 'status' }, 'Carregando…'));
  if (!state.recordings.length) return void container.append(el('p', { 'data-role': 'telemetry-empty' }, 'Nada gravado ainda. Dirija numa pista e aperte F8 para gravar.'));
  container.append(el('p', { class: 'vs-origin' }, 'Marque duas para comparar.'),
    el('ul', { class: 'vs-recordings' }, state.recordings.map(r => {
      const box = el('input', { type: 'checkbox', 'aria-label': 'Comparar ' + r.name });
      box.checked = state.picked.includes(r.name);
      box.addEventListener('change', () => lab.pick(r.name, box.checked));
      const when = new Date(r.createdAt).toLocaleString('pt-BR');
      return el('li', { 'data-recording': r.name }, el('label', { class: 'vi-check' }, box, station(r.station) + ' · ' + when),
        el('small', {}, r.vehicle.id + ' · ' + fmt(r.summary.duration, 1) + ' s · máx. ' + fmt(r.summary.maxSpeed, 0) + ' km/h · modo ' + r.physicsMode),
        el('div', { class: 'vs-row' }, button('CSV', () => lab.download(r.name, 'csv'), { 'data-act': 'telemetry-csv' }), button('JSON', () => lab.download(r.name, 'json'))));
    })));
  const compare = state.compare;
  if (!compare) return;
  container.append(el('h4', {}, 'Comparação (A = mais antiga)'),
    compare.sameStation ? '' : el('p', { class: 'vs-note' }, 'São pistas diferentes: compare com cuidado.'),
    el('table', { class: 'vs-compare', 'data-role': 'telemetry-compare' },
      el('thead', {}, el('tr', {}, ['Medida', 'A', 'B', 'B − A'].map(t => el('th', {}, t)))),
      el('tbody', {}, VehicleTelemetry.METRICS.filter(m => compare.a.summary[m.key] !== undefined || compare.b.summary[m.key] !== undefined).map(m => el('tr', {},
        el('th', {}, m.label + ' (' + m.unit + ')'), el('td', {}, fmt(compare.a.summary[m.key], m.digits)), el('td', {}, fmt(compare.b.summary[m.key], m.digits)),
        el('td', {}, fmt(compare.diff[m.key], m.digits)))))),
    vtChart(compare.full));
}
