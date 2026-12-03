/* NEON COAST — edição ao vivo da dirigibilidade e vehicle.spawn. Só na janela de teste (?test): pergunta ao NEON ENGINE se há
   ajustes ou carros novos e troca a física dos carros daquele veículo. Um temporizador nunca roda no meio de um passo, então a troca é sempre entre dois
   passos (inclusive com o jogo pausado). Nada é gravado: ao reabrir o teste vale o que está salvo. */
'use strict';
if (!window.NEON_EDITOR && new URLSearchParams(location.search).has('test')) (() => {
  const client = Math.random().toString(36).slice(2, 10), tuning = new Map();   // id -> { seq, handling, drivetrain }
  let after, latest = '';
  const targets = () => cars.filter(c => c.kind !== 'bike' && tuning.has(c.modelId));
  function apply() {                                     // também pega carros criados depois (trânsito, geradores)
    for (const c of targets()) {
      const t = tuning.get(c.modelId);
      if (c.handlingOverrides === t.handling) continue;
      c.handlingOverrides = t.handling;
      c.drivetrain = t.drivetrain;
      CarPhysics.retune(c);
    }
  }
  /* vehicle.spawn do NEON ENGINE: o carro nasce nesta janela (na estação da pista, se pedida) */
  async function spawn({ id, station }) {
    if (station) {
      if (TestTrack.active) return TestTrack.go(station, id);
      const url = new URL(location.href);                // a pista só é montada na abertura: reabre a janela nela
      url.searchParams.set('car', id); url.searchParams.set('track', station);
      location.href = url.href;
      return;
    }
    try {
      const type = await loadVehicleType(id), x = player.car ? player.car.x : player.x, z = player.car ? player.car.z : player.z, h = player.car ? player.car.h : player.h;
      const c = new Car(0x2a6fdb, x + Math.sin(h) * 6, z + Math.cos(h) * 6, h, false, () => makeVehicleMesh(type, 0x2a6fdb));
      applyVehDims(c, type.man); c.parked = true;
    } catch (error) { console.warn('vehicle.spawn', id, error); }
  }
  async function poll() {
    try {
      const query = after === undefined ? '' : '&after=' + after + '&cars=' + targets().filter(c => c.modelId === latest).length;
      const response = await fetch('__engine/vehicle-live?client=' + client + query, { cache: 'no-store' });
      if (response.status === 404) return;               // servido sem o NEON ENGINE
      const data = await response.json(), fresh = Object.entries(data.entries || {}).sort((a, b) => a[1].seq - b[1].seq);
      for (const [id, entry] of fresh) { tuning.set(id, entry); latest = id; }
      after = data.seq;
      apply();
      if (data.spawn) await spawn(data.spawn);
      if (fresh.length && typeof toast === 'function') toast('Ajuste ao vivo aplicado (não salvo)', 1600);
    } catch (e) { /* engine ocupada ou fechada: tenta de novo */ }
    setTimeout(poll, 400);
  }
  addEventListener('load', poll);
})();
