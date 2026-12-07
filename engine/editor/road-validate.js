/* NEON ENGINE — "Validar vias": roda Roads.validate() (núcleo puro do jogo, js/world/roads.js) sobre as vias do mapa aberto
   e lista os problemas no painel da direita. Clicar num item seleciona a via e leva a câmera até o ponto. */
'use strict';
(() => {
  const button = document.getElementById('edRoadCheckBtn'), panel = document.getElementById('edRoadCheck'); if (!button || !panel) return;
  const SEV = { error: ['Erro', 0], warning: ['Aviso', 1], info: ['Info', 2] };
  const fmt = v => (Math.round(v * 10) / 10).toLocaleString('pt-BR');
  const ready = () => typeof Roads !== 'undefined' && typeof Roads.build === 'function' && typeof roadsViasDoJogo === 'function' && typeof ED !== 'undefined' && ED.map;

  /* Calcula a lista a partir das vias ("via-spline") do mapa do editor. Não mexe na cena nem na rede do jogo (ROADS_NET). */
  function edRoadCheckCompute(objetos) {
    objetos = objetos || ED.map.objects;
    const defs = objetos.filter(d => d.ref === 'via-spline');
    if (!defs.length) return { vias: 0, items: [], erros: 0, avisos: 0 };
    const vias = roadsViasDoJogo(defs);
    if (!vias.length) return { vias: defs.length, items: [], erros: 0, avisos: 0, falha: 'As vias ainda não foram montadas na cena.' };
    const net = Roads.build(vias, { terrainHeight: typeof roadBaseHeight === 'function' ? roadBaseHeight : undefined, keepSamples: true, maxJunctionHeight: 1 });
    const rep = Roads.validate(net), items = [];
    for (const q of rep.list) {
      const road = q.road === null || q.road === undefined ? null : net.roads[q.road];
      const origem = road ? (road.parent || road.id) : q.road;                      // trecho entre cruzamentos -> id da via do mapa
      const def = defs.find(d => String(d.id) === String(origem)) || null;
      let pos = null;
      if (road && road.referenceSpline) { try { const p = Roads.at(road, +q.s || 0); if ([p.x, p.y, p.z].every(Number.isFinite)) pos = [p.x, p.y, p.z]; } catch (e) { /* sem posição */ } }
      items.push({ severity: SEV[q.severity] ? q.severity : 'info', road: origem === undefined ? null : origem, def, nome: def ? edLabel(def) : origem === null || origem === undefined ? 'Rede de vias' : String(origem), s: +q.s || 0, pos, msg: q.msg });
    }
    items.sort((a, b) => SEV[a.severity][1] - SEV[b.severity][1]);
    return { vias: vias.length, items, erros: rep.errors, avisos: rep.warnings };
  }

  function focusItem(it) {
    if (it.def && ED.roots.has(it.def.id)) edSelect(it.def.id);
    if (it.pos) edLookAtPoint(it.pos[0], it.pos[1], it.pos[2], 28);
    else if (it.def) edFocus();
  }

  function render(result) {
    const list = document.getElementById('edRoadCheckList'), summary = document.getElementById('edRoadCheckSummary'), kids = [];
    if (!result.vias) { summary.textContent = 'Nenhuma via no mapa'; list.replaceChildren(el('p', { class: 'ed-empty' }, 'Nenhuma via no mapa')); return; }
    if (result.falha) { summary.textContent = result.falha; list.replaceChildren(); return; }
    const n = result.items.length;
    summary.textContent = result.vias + (result.vias === 1 ? ' via' : ' vias') + ' · ' + result.erros + (result.erros === 1 ? ' erro' : ' erros') + ' · ' + result.avisos + (result.avisos === 1 ? ' aviso' : ' avisos') + (n - result.erros - result.avisos > 0 ? ' · ' + (n - result.erros - result.avisos) + ' info' : '');
    if (!n) kids.push(el('p', { class: 'ed-empty' }, 'Nenhum problema encontrado.'));
    for (const it of result.items) {
      const where = ['s ' + fmt(it.s) + ' m'].concat(it.pos ? ['x ' + fmt(it.pos[0]) + ' · z ' + fmt(it.pos[2])] : []).join(' · ');
      kids.push(el('button', { type: 'button', class: 'rc-item', 'data-sev': it.severity, title: it.pos ? 'Centralizar a câmera neste ponto' : 'Sem posição na via', onclick: () => focusItem(it) },
        el('span', { class: 'rc-sev' }, SEV[it.severity][0]), el('b', { class: 'rc-road' }, it.nome), el('small', { class: 'rc-where' }, where), el('span', { class: 'rc-msg' }, it.msg)));
    }
    list.replaceChildren(...kids);
  }

  function edRoadCheckRun() {
    if (!ready()) { edToast('Validar vias: o núcleo de vias (Roads) não carregou.', 3000); return null; }
    let result;
    try { result = edRoadCheckCompute(); }
    catch (e) { console.error('Validar vias', e); result = { vias: 1, items: [], erros: 0, avisos: 0, falha: 'Falha ao validar: ' + e.message }; }
    panel.hidden = false; render(result); return result;
  }
  const close = () => { panel.hidden = true; };
  button.disabled = !ready();
  button.addEventListener('click', () => { if (!panel.hidden) { close(); return; } edRoadCheckRun(); });
  document.getElementById('edRoadCheckRun').addEventListener('click', edRoadCheckRun);
  document.getElementById('edRoadCheckClose').addEventListener('click', close);
  panel.addEventListener('keydown', e => { if (e.code === 'Escape') close(); });
  window.edRoadCheckCompute = edRoadCheckCompute; window.edRoadCheckRun = edRoadCheckRun;

  /* selftest do editor (npm run test:editor): só LÊ — valida o mapa aberto, confere a lista e o foco da câmera, e o caso sem vias */
  window.edRoadCheckSelfTest = () => {
    try {
      if (!ready()) return { ok: false, erro: 'Roads/roadsViasDoJogo ausentes' };
      const vias = ED.map.objects.filter(d => d.ref === 'via-spline').length, r = edRoadCheckRun(); if (!r) return { ok: false, erro: 'validação não rodou' };
      const rows = document.querySelectorAll('#edRoadCheckList .rc-item').length;
      if (panel.hidden) return { ok: false, erro: 'painel não abriu' };
      if (vias && (r.vias !== vias || rows !== r.items.length)) return { ok: false, erro: 'lista inconsistente: ' + vias + ' vias, ' + r.vias + ' lidas, ' + rows + ' linhas de ' + r.items.length };
      let foco = null;
      const alvo = r.items.find(i => i.pos);
      if (alvo) {
        const antes = { x: fly.x, y: fly.y, z: fly.z }, row = [...document.querySelectorAll('#edRoadCheckList .rc-item')][r.items.indexOf(alvo)];
        row.click();
        const d = Math.hypot(fly.x - alvo.pos[0], fly.z - alvo.pos[2]);
        if (d > 40 || (antes.x === fly.x && antes.z === fly.z && Math.hypot(antes.x - alvo.pos[0], antes.z - alvo.pos[2]) > 1)) return { ok: false, erro: 'câmera não foi até o ponto (distância ' + d.toFixed(1) + ')' };
        foco = Math.round(d);
      }
      const vazio = edRoadCheckCompute([]); render(vazio);
      if (vazio.vias !== 0 || document.getElementById('edRoadCheckSummary').textContent !== 'Nenhuma via no mapa') return { ok: false, erro: 'mensagem sem vias errada' };
      const resumo = { vias: r.vias, itens: r.items.length, erros: r.erros, avisos: r.avisos, focoM: foco };
      edRoadCheckRun(); close();
      return Object.assign({ ok: true }, resumo);
    } catch (e) { return { ok: false, erro: e.message }; }
  };
})();
