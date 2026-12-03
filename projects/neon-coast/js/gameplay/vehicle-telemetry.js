/* NEON COAST — telemetria da pista de testes (rodapé, gravação, exportação). A tela só existe na janela de teste com ?track=
   (test-track.js); o cálculo (colunas, resumo, CSV) é puro e roda em Node e no editor.
   Os valores saem da própria física, a cada 6 passos de 1/120 s (20 amostras por segundo, em tempo de simulação).
   Teclas: F6 próxima pista · F8 gravar/parar · F9 recomeçar do ponto de partida · F10 exportar a última gravação (CSV).
   O solver não tem desgaste nem temperatura de pneu: não há o que medir. */
'use strict';
(function (scope) {
  const VERSION = 1, EVERY = 6, STEP = 1 / 120, MAX_ROWS = 3600, G = 9.81;      // 3600 amostras = 3 minutos
  const SURFACES = ['asfalto', 'terra', 'areia', 'lama'];
  const BASE = [['t', 's'], ['x', 'm'], ['z', 'm'], ['speed', 'km/h'], ['rpm', 'rpm'], ['gear', ''], ['throttle', '-1..1'], ['brake', '0..1'], ['handbrake', '0/1'],
    ['steerInput', '-1..1'], ['wheelAngle', '°'], ['accelLong', 'm/s²'], ['accelLat', 'm/s²'], ['pitch', '°'], ['roll', '°'], ['yawRate', '°/s'], ['bodySlip', '°'],
    ['surface', SURFACES.map((s, i) => i + '=' + s).join(' ')], ['contacts', 'rodas'], ['driveForce', 'N'], ['driveTorque', 'N·m'], ['brakeForce', 'N'], ['physicsMs', 'ms/passo']];
  const WHEEL = [['load', 'N'], ['compression', '%'], ['forceLong', 'N'], ['forceLat', 'N'], ['slip', 'm/s'], ['contact', '0/1']];
  const METRICS = [
    ['duration', 'Duração', 's', 1], ['distance', 'Distância', 'm', 0], ['maxSpeed', 'Velocidade máxima', 'km/h', 1], ['t0to60', '0–60 km/h', 's', 2], ['t0to100', '0–100 km/h', 's', 2],
    ['brakeFrom', 'Freada: velocidade inicial', 'km/h', 0], ['brakeDistance', 'Freada: distância', 'm', 1], ['brakeTime', 'Freada: tempo', 's', 2],
    ['maxLatG', 'Aceleração lateral máx.', 'g', 2], ['maxAccelG', 'Aceleração máx.', 'g', 2], ['maxBrakeG', 'Desaceleração máx.', 'g', 2],
    ['maxSlip', 'Escorregamento lateral máx.', 'm/s', 1], ['maxCompression', 'Compressão da suspensão máx.', '%', 0], ['maxLoad', 'Carga numa roda máx.', 'N', 0],
    ['airTime', 'Tempo no ar', 's', 2], ['maxPitch', 'Inclinação frontal máx.', '°', 1], ['maxRoll', 'Inclinação lateral máx.', '°', 1],
    ['physicsMsAvg', 'Física por passo (média)', 'ms', 3], ['physicsMsMax', 'Física por passo (pico)', 'ms', 2]
  ].map(([key, label, unit, digits]) => Object.freeze({ key, label, unit, digits }));
  const round = (v, d = 3) => Number.isFinite(v) ? Number(v.toFixed(d)) : 0;
  const DEG = 180 / Math.PI;

  function wheelNames(wheels) {
    const seen = {};
    return wheels.map(w => {
      const base = (w.front ? 'D' : 'T') + (w.x > .05 ? 'E' : w.x < -.05 ? 'D' : '');       // DE = dianteira esquerda, TD = traseira direita
      seen[base] = (seen[base] || 0) + 1;
      return seen[base] > 1 ? base + seen[base] : base;
    });
  }
  const columns = names => [...BASE.map(([key, unit]) => ({ key, unit })), ...names.flatMap(n => WHEEL.map(([key, unit]) => ({ key: n + '.' + key, unit })))];

  /* amostrador: chamar depois de cada passo da física do carro; devolve uma linha a cada EVERY passos */
  function createSampler(origin = { x: 0, z: 0 }) {
    let steps = 0, previous = null;
    return function push(car, input, dt, physicsMs) {
      const p = car.physics;
      if (!previous) previous = { vx: p.vx, vz: p.vz, count: 0 };
      previous.count++;
      if (steps++ % EVERY) return null;
      const span = previous.count * dt, ax = (p.vx - previous.vx) / span, az = (p.vz - previous.vz) / span, sh = Math.sin(car.h), ch = Math.cos(car.h);
      previous = { vx: p.vx, vz: p.vz, count: 0 };
      const driven = p.wheels.filter(w => p.cfg.drive === 'all' || (p.cfg.drive === 'front' ? w.front : !w.front));
      const radius = driven.reduce((s, w) => s + w.r, 0) / Math.max(1, driven.length);
      const row = [(steps - 1) * dt, car.x - origin.x, car.z - origin.z, car.speed * 3.6, p.rpm, p.gear, input.throttle || 0, input.brake || 0, input.handbrake ? 1 : 0,
        input.steer || 0, car.steer * DEG, ax * sh + az * ch, ax * ch - az * sh, p.pitch * DEG, p.roll * DEG, p.yawV * DEG, (p.beta || 0) * DEG,
        Math.max(0, SURFACES.indexOf(p.surface)), p.grounded, p.driveF || 0, (p.driveF || 0) * radius, p.wheels.reduce((s, w) => s + (w.fBrake || 0), 0), physicsMs || 0];
      for (const w of p.wheels) row.push(w.load || 0, (w.compression || 0) * 100, w.fLon || 0, w.fLat || 0, w.slipLat || 0, w.contact ? 1 : 0);
      return row.map(v => round(v));
    };
  }

  /* resumo de uma gravação { columns, rows } */
  function summarize(recording) {
    const { rows } = recording, at = Object.fromEntries(recording.columns.map((c, i) => [c.key, i])), out = {};
    if (!rows.length) return out;
    const value = (row, key) => row[at[key]], period = rows.length > 1 ? (value(rows[rows.length - 1], 't') - value(rows[0], 't')) / (rows.length - 1) : EVERY * STEP;
    const wheelKeys = suffix => recording.columns.map((c, i) => c.key.endsWith('.' + suffix) ? i : -1).filter(i => i >= 0);
    const maxOf = (indexes, row) => indexes.reduce((m, i) => Math.max(m, Math.abs(row[i])), 0);
    const compression = wheelKeys('compression'), load = wheelKeys('load'), slip = wheelKeys('slip');
    const top = fn => rows.reduce((m, row) => Math.max(m, fn(row)), 0);
    out.duration = value(rows[rows.length - 1], 't') - value(rows[0], 't');
    out.distance = rows.reduce((s, row, i) => i ? s + Math.hypot(value(row, 'x') - value(rows[i - 1], 'x'), value(row, 'z') - value(rows[i - 1], 'z')) : 0, 0);
    out.maxSpeed = top(row => Math.abs(value(row, 'speed')));
    const start = rows.findIndex(row => value(row, 'throttle') > .5 && Math.abs(value(row, 'speed')) < 3);
    if (start >= 0) for (const [key, target] of [['t0to60', 60], ['t0to100', 100]]) {
      for (let i = start + 1; i < rows.length && value(rows[i], 'throttle') > .5; i++) {
        const v = value(rows[i], 'speed'), before = value(rows[i - 1], 'speed');
        if (v < target) continue;
        const u = v > before ? (target - before) / (v - before) : 1;
        out[key] = value(rows[i - 1], 't') + u * (value(rows[i], 't') - value(rows[i - 1], 't')) - value(rows[start], 't');
        break;
      }
    }
    const STOPPED = 4;                                                       // km/h: abaixo disso o freio do teclado já vira marcha a ré
    for (let i = 0; i < rows.length; i++) {                                  // a primeira freada de verdade que chega a parar
      if (!(value(rows[i], 'brake') > .5 && value(rows[i], 'speed') > 30)) continue;
      let distance = 0, j = i + 1;
      for (; j < rows.length && value(rows[j], 'brake') > .5; j++) {
        distance += Math.hypot(value(rows[j], 'x') - value(rows[j - 1], 'x'), value(rows[j], 'z') - value(rows[j - 1], 'z'));
        if (value(rows[j], 'speed') < STOPPED) break;
      }
      if (j < rows.length && value(rows[j], 'speed') < STOPPED) { out.brakeFrom = value(rows[i], 'speed'); out.brakeDistance = distance; out.brakeTime = value(rows[j], 't') - value(rows[i], 't'); break; }
      i = j;
    }
    out.maxLatG = top(row => Math.abs(value(row, 'accelLat'))) / G;
    out.maxAccelG = top(row => value(row, 'accelLong')) / G;
    out.maxBrakeG = top(row => -value(row, 'accelLong')) / G;
    out.maxSlip = top(row => maxOf(slip, row));
    out.maxCompression = top(row => maxOf(compression, row));
    out.maxLoad = top(row => maxOf(load, row));
    out.airTime = rows.filter(row => value(row, 'contacts') === 0).length * period;
    out.maxPitch = top(row => Math.abs(value(row, 'pitch')));
    out.maxRoll = top(row => Math.abs(value(row, 'roll')));
    out.physicsMsAvg = rows.reduce((s, row) => s + value(row, 'physicsMs'), 0) / rows.length;
    out.physicsMsMax = top(row => value(row, 'physicsMs'));
    for (const key of Object.keys(out)) out[key] = round(out[key]);
    return out;
  }
  function toCSV(recording) {
    const head = recording.columns.map(c => c.key + (c.unit ? ' [' + c.unit + ']' : ''));
    return [head, ...recording.rows].map(row => row.map(v => /[";\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(';')).join('\n') + '\n';
  }

  const api = { VERSION, EVERY, STEP, MAX_ROWS, SURFACES, METRICS, wheelNames, columns, createSampler, summarize, toCSV };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  scope.VehicleTelemetry = api;
  if (scope.NEON_EDITOR || !scope.TestTrack?.active) return;

  /* ---------------- só na pista de testes ---------------- */
  const client = Math.random().toString(36).slice(2, 10), history = [];
  let car = null, sampler = null, row = null, names = [], recording = null, saved = '';
  let stepMs = 0, lastStepMs = 0, postAt = 0, simTime = 0;
  const trace = [];                                                          // últimos 8 s para o gráfico

  /* ms de física: o passo inteiro (todos os carros) */
  const baseSteps = stepCars, baseAdvance = advanceCarPhysics;
  let pending = null;
  stepCars = dt => {
    const t0 = performance.now();
    pending = null;
    baseSteps(dt);
    lastStepMs = performance.now() - t0;
    stepMs += (lastStepMs - stepMs) * .02;                                   // o relógio do navegador é grosso: média móvel
    if (pending) record(pending[0], pending[1], dt);
  };
  advanceCarPhysics = (c, dt, input) => {
    baseAdvance(c, dt, input);
    if (c === player.car && c.physics) pending = [c, input];
  };
  function watch(c) {
    if (car === c) return;
    if (recording) stop('Troca de veículo: gravação encerrada');
    car = c; sampler = createSampler(TestTrack.ORIGIN); row = null; trace.length = 0;
    names = wheelNames(c.physics.wheels);
  }
  function record(c, input, dt) {
    watch(c);
    simTime += dt;
    if (TestTrack.station_?.city && TestTrack.stepLap(TestTrack.lap, TestTrack.points, c.x, c.z, simTime)) TestTrack.showCircuit();
    const next = sampler(c, input, dt, stepMs);
    if (!next) return;
    row = next;
    const wheels = c.physics.wheels;
    trace.push([c.speed * 3.6, Math.max(...wheels.map(w => w.compression || 0))]);
    if (trace.length > 160) trace.shift();
    if (recording) {
      recording.rows.push(next);
      if (recording.rows.length >= MAX_ROWS) stop('Limite de 3 minutos: gravação encerrada');
    }
  }

  const csrf = body => fetch('__engine/vehicle-telemetry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  function configSnapshot(c) {
    return Object.fromEntries(CarPhysics.describe(c).map(item => [item.key, item.value]));
  }
  function start() {
    const c = player.car;
    if (!c || !c.physics) { toast('Entre no carro para gravar', 1600); return false; }
    watch(c);
    sampler = createSampler(TestTrack.ORIGIN);                                // o tempo da gravação começa do zero
    recording = {
      kind: 'neon-telemetry', version: VERSION, createdAt: new Date().toISOString(),
      vehicle: { id: c.modelId || 'carro', name: c.vehName || c.modelId || 'Carro' },
      station: TestTrack.station_.id, trackVersion: TestTrack.VERSION, physicsMode: CarPhysics.mode,
      initial: { x: round(c.x - TestTrack.ORIGIN.x), z: round(c.z - TestTrack.ORIGIN.z), heading: round(c.h * DEG), speed: round(c.speed * 3.6) },
      conditions: { traffic: !!TestTrack.station_.city, wheels: names, trackBase: TestTrack.BASE },
      config: configSnapshot(c), sampling: { hz: 1 / (STEP * EVERY), stepSeconds: STEP, clock: 'tempo de simulação' },
      columns: columns(names), rows: []
    };
    toast('Gravando telemetria — F8 para parar', 1600);
    return true;
  }
  function stop(message) {
    const done = recording;
    recording = null;
    if (!done) return null;
    if (done.rows.length < 2) { toast('Gravação curta demais: descartada', 1600); return null; }
    done.summary = summarize(done);
    history.push(done);
    if (history.length > 10) history.shift();
    saved = 'salvando…';
    csrf({ recording: done }).then(r => r.json()).then(r => { saved = r.ok ? 'salva: ' + r.name : 'não salvou: ' + r.error; if (r.ok) done.name = r.name; })
      .catch(() => { saved = 'só na memória (sem o NEON ENGINE): F10 exporta'; });
    toast(message || 'Gravação encerrada', 1800);
    return done;
  }
  function exportCSV() {
    const last = history[history.length - 1];
    if (!last) { toast('Nada gravado ainda (F8)', 1600); return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([toCSV(last)], { type: 'text/csv' }));
    link.download = (last.name || 'telemetria_' + last.vehicle.id + '_' + last.station) + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  }
  function nextStation() {
    if (recording) stop('Troca de pista: gravação encerrada');
    const list = TestTrack.STATIONS, i = list.findIndex(s => s.id === TestTrack.station_?.id);
    TestTrack.go(list[(i + 1) % list.length].id);
  }
  Object.assign(api, { start, stop, history });
  Object.defineProperties(api, { row: { get: () => row }, recording: { get: () => recording }, saved: { get: () => saved } });    // Object.assign copiaria só o valor
  TestTrack.onRestart = () => { sampler = createSampler(TestTrack.ORIGIN); simTime = 0; if (recording) stop('Recomeço: gravação encerrada'); trace.length = 0; };
  addEventListener('keydown', e => {
    if (!['F6', 'F8', 'F9', 'F10'].includes(e.code)) return;
    e.preventDefault();
    if (e.repeat || !started || paused) return;
    if (e.code === 'F6') nextStation();
    else if (e.code === 'F8') { if (recording) stop(); else start(); }
    else if (e.code === 'F9') { if (!TestTrack.restart()) TestTrack.go(TestTrack.station_?.id); else toast('De volta ao ponto de partida', 1200); }
    else exportCSV();
  });

  /* ---------- rodapé ---------- */
  const style = document.createElement('style');
  style.textContent = '#vtelemetry{position:fixed;left:240px;right:240px;bottom:10px;z-index:5;pointer-events:none;background:#08101b;border:1px solid #ffffff22;border-radius:6px;'
    + 'color:#e8eef0;font:12px/1.35 Consolas,monospace;padding:7px 10px;text-shadow:none;max-width:980px;margin:0 auto}'
    + '#vtelemetry .vt-row{display:flex;gap:14px;align-items:flex-start;justify-content:space-between}#vtelemetry b{color:#ffe066}#vtelemetry .vt-big{font-size:22px;line-height:1.1}'
    + '#vtelemetry table{border-collapse:collapse}#vtelemetry td,#vtelemetry th{white-space:nowrap;padding:0 4px;text-align:right;font-weight:normal}#vtelemetry th{color:#8ea3ad}'
    + '#vtelemetry canvas{width:150px;height:62px;background:#0004}#vtelemetry .vt-note{color:#9badb5;margin-top:3px}'
    + '#vtelemetry .vt-rec{color:#ff6b6b;font-weight:bold}.in-menu #vtelemetry,.phone-open #vtelemetry{display:none}'
    + 'body.vt-on #prompt{left:auto;right:28px;bottom:170px;transform:none}body.vt-on #radioHud{top:90px;bottom:auto}@media (max-width:1500px){#vtelemetry canvas{display:none}#vtelemetry{font-size:11px}#vtelemetry .vt-row{gap:8px}#vtelemetry .vt-big{font-size:18px}}';
  document.head.append(style);
  const panel = document.createElement('div'); panel.id = 'vtelemetry';
  panel.innerHTML = '<div class="vt-row"><div data-f="main"></div><div data-f="inputs"></div><div data-f="wheels"></div><div data-f="body"></div><canvas width="300" height="124"></canvas></div>'
    + '<div class="vt-note" data-f="station"></div><div class="vt-note" data-f="state"></div>';
  document.body.append(panel);
  document.body.classList.add('vt-on');
  const field = Object.fromEntries([...panel.querySelectorAll('[data-f]')].map(el => [el.dataset.f, el]));
  const canvas = panel.querySelector('canvas'), g = canvas.getContext('2d');
  const fmt = (v, d = 0) => Number(v || 0).toFixed(d);
  const percent = v => fmt(Math.abs(v) * 100) + '%';
  function draw() {
    g.clearRect(0, 0, 300, 124);
    const top = Math.max(60, ...trace.map(p => Math.abs(p[0])));
    for (const [index, color, scale] of [[0, '#ffe066', top], [1, '#65e5dc', 1]]) {
      g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
      trace.forEach((p, i) => { const x = i / 159 * 300, y = 120 - Math.min(1, Math.abs(p[index]) / scale) * 114; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
    }
    g.fillStyle = '#9badb5'; g.font = '18px Consolas'; g.fillText('km/h ' + fmt(top) + ' · susp. · 8 s', 4, 18);
  }
  function render() {
    const c = player.car, p = c?.physics, station = TestTrack.station_;
    panel.hidden = !station;
    if (!station) return;
    const lap = TestTrack.lap;
    field.station.textContent = station.name + ' — ' + station.hint + (station.city ? '  |  próximo arco ' + (lap.next + 1) + '/' + TestTrack.points.length
      + ' (amarelo) · voltas ' + lap.lap + (lap.last ? ' · última ' + fmt(lap.last, 1) + ' s · melhor ' + fmt(lap.best, 1) + ' s' : '') : '');
    const last = history[history.length - 1], before = history[history.length - 2];
    const brief = r => ['maxSpeed', 't0to100', 'brakeDistance', 'maxLatG', 'maxCompression'].map(key => {
      const m = METRICS.find(x => x.key === key);
      if (r.summary[key] === undefined) return '';
      const delta = before && r === last && before.vehicle && before.summary[key] !== undefined ? r.summary[key] - before.summary[key] : null;
      return m.label + ' ' + fmt(r.summary[key], m.digits) + ' ' + m.unit + (delta === null ? '' : ' (' + (delta >= 0 ? '+' : '') + fmt(delta, m.digits) + ')');
    }).filter(Boolean).join(' · ');
    field.state.innerHTML = '';
    if (recording) { const mark = document.createElement('span'); mark.className = 'vt-rec'; mark.textContent = '● GRAVANDO ' + fmt(recording.rows.length / 20, 1) + ' s  '; field.state.append(mark); }
    field.state.append('F6 próxima pista · F8 ' + (recording ? 'parar' : 'gravar') + ' · F9 recomeçar · F10 exportar CSV'
      + (!recording && last ? '  |  ' + brief(last) + (before ? ' (entre parênteses: contra a anterior)' : '') + ' · ' + saved : ''));
    if (!c || !p || !row) { field.main.textContent = 'Entre no carro'; field.inputs.textContent = field.wheels.textContent = field.body.textContent = ''; return; }
    const v = key => row[columns(names).findIndex(column => column.key === key)];
    field.main.innerHTML = '<div class="vt-big"><b>' + fmt(Math.abs(c.speed) * 3.6) + '</b> km/h</div>' + fmt(p.rpm) + ' rpm<br>marcha <b>' + (p.gear < 0 ? 'R' : p.gear) + '</b>';
    field.inputs.innerHTML = 'acel. ' + percent(v('throttle')) + '<br>freio ' + percent(v('brake')) + (v('handbrake') ? ' + mão' : '') + '<br>volante ' + fmt(v('wheelAngle'), 1) + '°'
      + '<br>tração ' + fmt(v('driveForce') / 1000, 1) + ' kN · ' + fmt(v('driveTorque')) + ' N·m';
    field.wheels.innerHTML = '<table><tr><th></th><th>carga kN</th><th>susp %</th><th>long kN</th><th>lat kN</th><th>desliza m/s</th></tr>' + p.wheels.slice(0, 4).map((w, i) =>
      '<tr><th>' + names[i] + (w.contact ? '' : ' ar') + '</th><td>' + fmt(w.load / 1000, 1) + '</td><td>' + fmt((w.compression || 0) * 100) + '</td><td>' + fmt((w.fLon || 0) / 1000, 1)
      + '</td><td>' + fmt((w.fLat || 0) / 1000, 1) + '</td><td>' + fmt(w.slipLat, 1) + '</td></tr>').join('') + '</table>';
    field.body.innerHTML = 'lat. ' + fmt(v('accelLat') / G, 2) + ' g · long. ' + fmt(v('accelLong') / G, 2) + ' g<br>incl. ' + fmt(v('pitch'), 1) + '° / ' + fmt(v('roll'), 1) + '°'
      + '<br>piso ' + p.surface + ' · ' + p.grounded + ' rodas no chão<br>física ' + fmt(stepMs, 2) + ' ms/passo';
    draw();
  }
  setInterval(render, 100);
  /* o editor (ou a IA, por vehicle.telemetry) vê o último estado enquanto a janela está aberta */
  setInterval(() => {
    const c = player.car;
    if (!c || !row || performance.now() < postAt) return;
    csrf({ live: { client, vehicle: c.modelId || '', station: TestTrack.station_.id, recording: !!recording, columns: columns(names), row } })
      .then(r => { if (r.status === 404) postAt = Infinity; }).catch(() => { postAt = performance.now() + 5000; });
  }, 500);
})(typeof window !== 'undefined' ? window : globalThis);
