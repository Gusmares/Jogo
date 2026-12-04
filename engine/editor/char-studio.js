/* NEON ENGINE — Character Studio (plano: character_dynamics_v2_lab.html, seções 11 e 12; pacote P8b).
   Janela de diagnóstico do Character Dynamics no mesmo padrão do Vehicle Studio: barra de transporte (pausa, quadro a quadro, câmera lenta, reset, replay),
   camadas de depuração, visor 3D, impulsos de teste e 7 painéis (char-panels.js). Roda o laboratório (char-lab.js) sobre os módulos REAIS do jogo carregados pelo
   editor (PhysRig, Balance, CharTrace) e opera tudo o que grava/mede pela camada única /__engine/character-command (engine/tools/character-core.js). */
'use strict';

const CS_LAYER_KEY = 'neon.charStudio.layers';

function openCharacterStudio(options) {
  const open = document.querySelector('.cs-dialog');
  if (open) return open.__studio;
  options = options || {};
  const isTest = !!options.test;
  if (typeof PhysRig === 'undefined' || typeof Balance === 'undefined' || typeof CharTrace === 'undefined' || typeof CharLab === 'undefined') { edToast('Character Studio: os módulos de personagem do jogo não carregaram.', 5000); return null; }
  const saved = (() => { try { return JSON.parse(localStorage.getItem(CS_LAYER_KEY) || '{}'); } catch (e) { return {}; } })();
  const S = { lab: null, layers: Object.fromEntries(CS_LAYERS.map(l => [l.key, saved[l.key] !== undefined ? !!saved[l.key] : l.on])), stage: 'all', selected: 'chest', live: {}, tab: 'pose', seq: 0, session: { events: [] }, lastExport: null, apiOk: true, dirty: true, follow: false };
  S.lab = CharLab.create({ PhysRig, Balance, CharTrace }, { hz: 120, seed: 1 });
  let restoreRig = null, raf = 0, last = 0, lastPanels = 0, liveTimer = 0, closed = false, view = null, busy = false;
  const logs = [];

  /* ---------- comandos (camada única) ---------- */
  async function command(name, args) { const r = await edApi('character-command', { command: name, args: args || {} }); return r; }
  function log(text, level) {
    logs.push({ text, level: level || '', at: new Date() }); if (logs.length > 60) logs.shift();
    consoleList.replaceChildren(...logs.slice(-14).map(l => el('li', { class: l.level }, l.at.toLocaleTimeString('pt-BR') + '  ' + l.text))); consoleList.scrollTop = consoleList.scrollHeight;
  }
  /* flags efetivas + overrides do rig + alvos de IK vindos da API (CLI, agentes, outros painéis) */
  async function syncLive(force) {
    try {
      const poll = await edApi('character-live?after=' + (force ? 0 : S.seq)); S.seq = poll.seq; S.apiOk = true;
      let reset = S.lab.setFlags(poll.flags, false);
      if (force || poll.entries.some(e => e.kind === 'config')) {
        const cfg = (await command('character.inspect', { section: 'config' })).config;
        if (restoreRig) restoreRig(); restoreRig = CharLab.applyRigOverrides(PhysRig, cfg.rig); reset = true;
      }
      for (const chain of ['lleg', 'rleg', 'larm', 'rarm']) {
        const t = poll.ik[chain], known = S.live[chain];
        if (!t) { if (known && known.foreign) delete S.live[chain]; continue; }
        if (known && !known.foreign && JSON.stringify(known.world) === JSON.stringify(t.world)) continue;
        if (known && known.foreign && JSON.stringify(known.world) === JSON.stringify(t.world)) continue;
        try { const r = await command('ik.setTarget', { chain, pos: t.model, space: 'model', dryRun: true, ...(t.hint && { hint: t.hint }) }); S.live[chain] = { world: t.world, solve: r.solve, characterWorld: { pos: [0, 0, 0], yaw: 0 }, foreign: true }; } catch (e) { /* alvo inválido: ignora */ }
      }
      if (reset) S.lab.reset(); S.dirty = true;
    } catch (e) { if (S.apiOk) log('Serviço da engine indisponível: ' + e.message + ' (o laboratório continua; painéis de API não funcionam).', 'warn'); S.apiOk = false; }
  }
  async function postSnapshot() {
    if (!S.apiOk) return; const s = S.lab.snapshot(), st = S.lab.trace.stats(), v = S.lab.trace.violations();
    try { await edApi('character-live', { snapshot: { source: 'character-studio', tick: s.tick, t: s.t, owner: s.owner, rootOwner: s.owner, controlMode: s.controlMode, state: s.state, margin: s.margin, lastError: v.length ? v[v.length - 1].code : null, stats: st, metrics: S.lab.metrics(), frames: S.lab.traceFrames(60) } }); } catch (e) { /* offline */ }
  }
  function save(name, text, mime) {
    S.lastExport = { name, text, mime };
    if (isTest) return;
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- transporte ---------- */
  const lab = () => S.lab;
  function refresh() { S.dirty = true; renderNow(); }
  function step(n) { S.lab.paused = true; S.lab.stepFrames(n); pauseButton.textContent = 'Continuar'; refresh(); }
  function togglePause() { S.lab.paused = !S.lab.paused; pauseButton.textContent = S.lab.paused ? 'Continuar' : 'Pausar'; refresh(); }
  function rebuild(patch) { S.lab.reset(patch); if (patch && patch.mode) modeSel.value = S.lab.opts.mode; refresh(); }
  const ctx = { S, command, log, save, refresh, step, togglePause, rebuild, syncLive, get lab() { return S.lab; } };

  /* ---------- interface ---------- */
  const button = (label, onclick, attrs) => el('button', { type: 'button', onclick, ...attrs }, label);
  const consoleList = el('ul', { class: 'vs-log cs-log', 'aria-label': 'Console do Studio' });
  const pauseButton = button('Pausar', () => togglePause(), { 'data-act': 'pause', title: 'Espaço' });
  const modeSel = el('select', { 'aria-label': 'Modo de autoridade', 'data-role': 'mode', title: 'Modo de autoridade do root (seção 4 do plano)' }, CharLab.MODES.map(m => el('option', { value: m }, CharLab.MODE_LABEL[m])));
  const hzSel = el('select', { 'aria-label': 'Taxa do tick', 'data-role': 'hz' }, [120, 60, 30].map(h => el('option', { value: h }, h + ' Hz')));
  const speedSel = el('select', { 'aria-label': 'Velocidade', 'data-role': 'speed' }, [[1, '1×'], [0.5, '0,5×'], [0.25, '0,25×'], [0.1, '0,1× (câmera lenta)']].map(([v, t]) => el('option', { value: v }, t)));
  const readout = el('output', { class: 'cs-readout', 'data-role': 'readout' });
  modeSel.addEventListener('change', () => { rebuild({ mode: modeSel.value }); log('Modo: ' + CharLab.MODE_LABEL[modeSel.value] + (S.lab.effectiveMode() !== modeSel.value ? ' — indisponível: ' + (modeSel.value === 'active' ? 'ligue a flag activeRagdoll' : 'ligue a flag ragdoll') + ' (Replay / trace)' : ''), S.lab.effectiveMode() !== modeSel.value ? 'warn' : ''); });
  hzSel.addEventListener('change', () => { S.lab.setHz(+hzSel.value); log('Tick a ' + hzSel.value + ' Hz: sessão reiniciada (o rig e o equilíbrio seguem a 120 Hz internamente).'); refresh(); });
  speedSel.addEventListener('change', () => { S.lab.speed = +speedSel.value; });
  const bodySel = el('select', { 'aria-label': 'Corpo do impulso', 'data-role': 'imp-body' }, CharLab.BODIES.map(b => el('option', { value: b }, b))); bodySel.value = S.selected;
  bodySel.addEventListener('change', () => { S.selected = bodySel.value; refresh(); });
  const dirSel = el('select', { 'aria-label': 'Direção do impulso', 'data-role': 'imp-dir' }, [['frente', 'Frente (+Z)'], ['tras', 'Trás (−Z)'], ['esquerda', 'Esquerda (+X)'], ['direita', 'Direita (−X)'], ['cima', 'Cima'], ['camera', 'Para onde a câmera olha']].map(([v, t]) => el('option', { value: v }, t)));
  const dvInput = el('input', { type: 'range', min: 0.2, max: 4, step: 0.1, value: 1.2, 'aria-label': 'Intensidade (m/s)', 'data-role': 'imp-dv' }), dvOut = el('output', {}, '1,2 m/s');
  dvInput.addEventListener('input', () => { dvOut.textContent = csF(+dvInput.value, 1) + ' m/s'; });
  function applyImpulse() {
    const dir = dirSel.value === 'camera' ? view.cameraDir() : dirSel.value, ev = S.lab.impulse({ body: bodySel.value, dir, dv: +dvInput.value });
    log('Impulso em ' + ev.body + ': ' + csF(ev.dv, 2) + ' m/s' + (ev.applied ? '' : ' — sem efeito (' + ev.reason + ')'), ev.applied ? 'ok' : 'warn'); refresh();
  }
  const layerBoxes = CS_LAYERS.map(l => { const cb = el('input', { type: 'checkbox', 'data-layer': l.key, 'aria-label': l.label }); cb.checked = S.layers[l.key]; cb.addEventListener('change', () => { S.layers[l.key] = cb.checked; localStorage.setItem(CS_LAYER_KEY, JSON.stringify(S.layers)); refresh(); }); return el('label', { class: 'vi-check cs-layer' }, cb, el('i', { style: 'background:#' + l.color.toString(16).padStart(6, '0') }), l.label); });
  const follow = el('input', { type: 'checkbox', 'aria-label': 'Seguir o CoM', 'data-role': 'follow' }); follow.addEventListener('change', () => { S.follow = follow.checked; view.setFollow(follow.checked); });
  const tree = el('nav', { class: 'vs-tree cs-tree', 'aria-label': 'Hierarquia do rig' });
  const tabs = el('div', { class: 'vs-tabs', role: 'tablist', 'aria-label': 'Painéis' }), body = el('aside', { class: 'vs-panel cs-body', 'aria-label': 'Painel' });
  const panels = CS_PANELS.map(p => ({ ...p, inst: null, button: null }));
  const dialog = el('dialog', { class: 'vi-dialog cs-dialog', 'aria-labelledby': 'csTitle' });
  view = createCharViewport({ onPick: name => { if (name) { S.selected = name; bodySel.value = name; refresh(); } } });
  function showTab(key) {
    S.tab = key;
    for (const p of panels) { p.button.setAttribute('aria-selected', String(p.key === key)); p.button.classList.toggle('on', p.key === key); if (p.key === key) { if (!p.inst) p.inst = p.build(ctx); body.replaceChildren(p.inst.root); body.dataset.panel = key; } }
    lastPanels = 0; renderNow();
  }
  for (const p of panels) { p.button = el('button', { type: 'button', role: 'tab', 'data-tab': p.key, onclick: () => showTab(p.key) }, p.label); tabs.append(p.button); }
  const bar = el('div', { class: 'vs-bar', role: 'toolbar', 'aria-label': 'Transporte' },
    modeSel, pauseButton,
    button('+1 quadro', () => step(1), { 'data-act': 'step', title: '.' }), button('+5', () => step(5), { 'data-act': 'step5' }), speedSel, hzSel,
    button('Reset', () => { rebuild(); S.session = { events: [] }; log('Laboratório reiniciado (seed ' + S.lab.opts.seed + ').'); }, { 'data-act': 'reset' }),
    button('Levantar', () => { const r = S.lab.recover(); log(r.ok ? 'Recovery iniciado (' + r.facing + ').' : r.reason, r.ok ? 'ok' : 'warn'); S.lab.paused = false; pauseButton.textContent = 'Pausar'; refresh(); }, { 'data-act': 'recover', title: 'Recovery do equilíbrio: só no estado ground' }),
    readout, button('Fechar', () => dialog.close(), { 'data-act': 'close' }));
  const impulseRow = el('div', { class: 'vs-row cs-impulse', role: 'group', 'aria-label': 'Impulso de teste' }, el('b', {}, 'Impulso de teste'), bodySel, dirSel, dvInput, dvOut, button('Aplicar impulso', applyImpulse, { class: 'primary', 'data-act': 'impulse' }));
  const viewRow = el('div', { class: 'vs-row' }, Object.keys({ Perspectiva: 1, Frente: 1, Lado: 1, Topo: 1 }).map(v => button(v, () => view.setView(v), { 'data-view': v })), el('label', { class: 'vi-check' }, follow, 'Seguir CoM'), button('Captura PNG', () => { const url = view.shot(); if (!isTest) { const a = el('a', { href: url, download: 'character-studio.png' }); a.click(); } log('Captura do visor (' + url.length + ' bytes de dados).'); }, { 'data-act': 'shot' }));
  dialog.append(
    el('header', {}, el('span'), el('h2', { id: 'csTitle' }, 'Character Studio'), button('×', () => dialog.close(), { 'aria-label': 'Fechar', class: 'cs-x' })),
    bar,
    el('div', { class: 'vi-content cs-content' },
      el('div', { class: 'vs-left cs-left' }, el('h4', {}, 'Camadas de depuração'), el('div', { class: 'cs-layers' }, layerBoxes), el('h4', {}, 'Hierarquia (corpos do PhysRig)'), tree),
      el('div', { class: 'cs-center' }, viewRow, view.element, impulseRow, consoleList),
      el('div', { class: 'cs-right' }, tabs, body)));
  document.body.append(dialog); dialog.showModal();

  /* ---------- render ---------- */
  function renderTree(s) {
    tree.replaceChildren(...s.bodies.map(b => el('button', { type: 'button', class: 'vs-node' + (b.name === S.selected ? ' on' : ''), 'data-body': b.name, onclick: () => { S.selected = b.name; bodySel.value = b.name; refresh(); } }, b.name, el('small', {}, b.writer + ' · ' + csF(b.mass, 1) + ' kg'))));
  }
  function renderNow() {
    if (closed) return; const s = S.lab.snapshot(), fr = s.frame;
    view.update(s, { layers: S.layers, stage: S.stage, live: S.live, selected: S.selected, violation: !!(fr && fr.violations.length) });
    readout.textContent = 'tick ' + s.tick + ' · t ' + csF(s.t, 2) + ' s · ' + (s.state ? s.state : s.rigMode) + (S.lab.paused ? ' · PAUSADO' : '') + (s.margin !== null ? ' · margem ' + csF(s.margin * 100, 1) + ' cm' : '');
    renderTree(s); const p = panels.find(x => x.key === S.tab); if (p && p.inst) p.inst.update(s);
  }
  function frame(ts) {
    if (closed) return;
    const dt = last ? Math.min(0.25, (ts - last) / 1000) : 0; last = ts;
    const n = S.lab.advance(dt);
    if (n || S.dirty) { S.dirty = false; if (!n || ts - lastPanels > 120) { lastPanels = ts; renderNow(); } else { const s = S.lab.snapshot(); view.update(s, { layers: S.layers, stage: S.stage, live: S.live, selected: S.selected, violation: !!(s.frame && s.frame.violations.length) }); readout.textContent = 'tick ' + s.tick + ' · t ' + csF(s.t, 2) + ' s'; } }
    raf = requestAnimationFrame(frame);
  }
  function close() {
    if (closed) return; closed = true; cancelAnimationFrame(raf); clearInterval(liveTimer);
    if (restoreRig) restoreRig(); view.dispose(); S.lab.dispose(); dialog.remove();
  }
  dialog.addEventListener('close', close);
  dialog.addEventListener('keydown', e => {
    if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if (e.code === 'Space') { e.preventDefault(); togglePause(); } else if (e.key === '.') { e.preventDefault(); step(1); }
  });

  showTab('pose'); renderNow();
  log('Laboratório pronto: humanoide de teste com PhysRig + Balance + CharTrace reais, passo fixo ' + S.lab.opts.hz + ' Hz, seed ' + S.lab.opts.seed + '.', 'ok');
  syncLive(true).then(() => { if (!closed && S.apiOk) log('Camada de comandos conectada (flags, overrides do rig e alvos de IK ao vivo).', 'ok'); });
  liveTimer = setInterval(() => { if (!closed) { syncLive(false); postSnapshot(); } }, 1500);
  raf = requestAnimationFrame(frame);
  const api = { dialog, S, ctx, view, showTab, applyImpulse, close, panels, command, save };
  dialog.__studio = api; return api;
}

document.getElementById('edCharStudio')?.addEventListener('click', () => openCharacterStudio());

/* ---------------- selftest do editor (npm run test:editor): abre o Studio de verdade e exercita cada área pelo DOM ---------------- */
async function edCharStudioSelfTest() {
  const out = { ok: false, steps: [] }, step = (name, info) => out.steps.push(name + (info !== undefined ? ' — ' + info : ''));
  const wait = async (fn, msg, ms = 15000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('tempo esgotado: ' + msg); await new Promise(r => setTimeout(r, 40)); } };
  const errors = [], onerr = e => errors.push(e.message); addEventListener('error', onerr);
  let studio = null;
  try {
    studio = openCharacterStudio({ test: true }); if (!studio) throw new Error('o Studio não abriu');
    const d = studio.dialog, q = s => d.querySelector(s), qa = s => [...d.querySelectorAll(s)], lab = studio.S.lab;
    const click = s => { const b = typeof s === 'string' ? q(s) : s; if (!b) throw new Error('controle ausente: ' + s); b.click(); };
    const setv = (s, v) => { const e = q(s); if (!e) throw new Error('campo ausente: ' + s); e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); };
    const tab = async key => { click('[data-tab="' + key + '"]'); await wait(() => q('.cs-body')?.dataset.panel === key, 'painel ' + key); };
    const act = (name, root) => (root || d).querySelector('[data-act="' + name + '"]');
    const out_ = s => q('[data-role="' + s + '"]');
    if (!d.open) throw new Error('janela não abriu'); step('janela aberta', 'role dialog, canvas ' + (q('canvas') ? 'ok' : 'FALTA'));
    if (!q('[data-role="cs-canvas"]') || !q('[data-role="cs-canvas"]').getContext) throw new Error('visor 3D ausente');
    const tabs = qa('[data-tab]').map(b => b.dataset.tab); if (tabs.join() !== 'pose,contact,root,rig,interactions,replay,perf') throw new Error('painéis inesperados: ' + tabs.join()); step('7 painéis', tabs.join(', '));
    const layers = qa('[data-layer]'); if (layers.length !== 11) throw new Error('camadas: ' + layers.length); step('camadas de depuração', layers.map(l => l.dataset.layer).join(', '));
    const px = (() => { const c = q('canvas'); return c.width * c.height; })(); if (!(px > 0)) throw new Error('canvas sem tamanho'); studio.view.draw();
    /* 1) pausar e avançar quadro */
    click(act('pause')); if (!lab.paused) throw new Error('pausa'); const t0 = lab.tick(), f0 = lab.traceFrames().length;
    click(act('step')); if (lab.tick() !== t0 + 1 || lab.traceFrames().length !== f0 + 1) throw new Error('+1 quadro avançou ' + (lab.tick() - t0)); step('pausar + quadro a quadro', 'tick ' + t0 + ' → ' + lab.tick() + ', 1 TraceFrame');
    click(act('step5')); if (lab.tick() !== t0 + 6) throw new Error('+5'); click(act('reset')); if (lab.tick() !== 0 || lab.events().length) throw new Error('reset');
    setv('[data-role="speed"]', '0.25'); if (lab.speed !== 0.25) throw new Error('câmera lenta'); setv('[data-role="speed"]', '1'); step('câmera lenta e reset', 'velocidade 0,25 → 1');
    /* 2) impulso real: a margem do capture point cai e o controlador reage */
    lab.stepFrames(60); const m0 = lab.snapshot().margin; setv('[data-role="imp-body"]', 'chest'); setv('[data-role="imp-dir"]', 'frente'); setv('[data-role="imp-dv"]', '1.2'); click(act('impulse'));
    const ev = lab.events(); if (ev.length !== 1 || !ev[0].applied) throw new Error('impulso não registrado'); lab.stepFrames(60); const m1 = lab.metrics();
    if (!(m1.minMargin < m0)) throw new Error('o impulso não alterou a margem de estabilidade (' + m0 + ' → ' + m1.minMargin + ')'); if (m1.nan) throw new Error('NaN'); if (!m1.rootOwnerOk) throw new Error('violação de root owner');
    step('impulso de teste', 'margem ' + (m0 * 100).toFixed(1) + ' → ' + (m1.minMargin * 100).toFixed(1) + ' cm, estado ' + lab.snapshot().state + ', saturação máx ' + m1.maxTorqueSaturation);
    lab.paused = false;
    /* 3) cada painel monta e atualiza sem erro; dados reais em cada um */
    await tab('pose'); studio.ctx.refresh(); if (qa('[data-role="pose-table"] tbody tr').length < 15) throw new Error('tabela de pose'); step('Pose', qa('[data-role="pose-table"] tbody tr').length + ' ossos com escritor e erro');
    await tab('contact'); studio.ctx.refresh(); setv('[data-role="ik-chain"]', 'lleg'); setv('[data-role="ik-x"]', '0.09'); setv('[data-role="ik-y"]', '0.3'); setv('[data-role="ik-z"]', '0.25');
    click(act('ik-dry')); await wait(() => /Alcançável/.test(out_('ik-out').textContent), 'resultado do IK'); if (!/sim/.test(out_('ik-out').textContent)) throw new Error('IK deveria alcançar: ' + out_('ik-out').textContent); step('Contatos / IK', 'dry-run de ik.setTarget resolvido pelo NeonIK');
    await tab('root'); studio.ctx.refresh(); click(act('inject-owner')); await wait(() => lab.trace.violations().some(v => v.code === 'multi-owner'), 'verificador de root owner'); step('Root / Motor', 'dono ' + lab.snapshot().owner + '; 2º escritor injetado detectado (multi-owner)');
    click(act('measure-input')); await wait(() => /Primeiro movimento/.test(out_('motor-out').textContent), 'medida de input'); step('Input → movimento', [...out_('motor-out').querySelectorAll('dd')].slice(0, 3).map(x => x.textContent).join(' · '));
    await tab('rig'); studio.ctx.refresh(); if (qa('[data-role="joints"] tbody tr').length !== 13 || qa('[data-role="bodies"] tbody tr').length !== 14) throw new Error('tabelas do rig');
    click(act('rig-validate')); await wait(() => out_('rig-out').querySelector('li'), 'rig.validate'); const bad = [...out_('rig-out').querySelectorAll('li.bad')]; if (bad.length) throw new Error('rig.validate falhou: ' + bad.map(b => b.textContent).join('; '));
    setv('[data-role="joint"]', 'lknee'); setv('[data-role="cfg-hi"]', '2.2'); click(act('cfg-preview')); await wait(() => /Validação do rig/.test(out_('cfg-out').textContent), 'preview de configureJoint');
    if (!/não — preview/.test(out_('cfg-out').textContent)) throw new Error('preview deveria ser dry-run'); const hist0 = (await studio.command('history.list', {})).undo.length; step('Rig físico', '13 juntas, 14 corpos; rig.validate ok; configureJoint só em preview (nada gravado, histórico ' + hist0 + ')');
    await tab('interactions'); click(act('inter-validate-all')); await wait(() => qa('[data-role="tpl"] option').length > 0, 'templates'); click(act('inter-run')); await wait(() => /Cleanup/.test(out_('inter-out').textContent), 'interaction.run');
    if (!/limpo/.test(out_('inter-out').textContent)) throw new Error('cleanup sujo: ' + out_('inter-out').textContent); setv('[data-role="cancel-at"]', 'contact'); click(act('inter-cancel')); await wait(() => /interaction\.cancel/.test(out_('inter-out').textContent), 'interaction.cancel');
    if (!/limpo/.test(out_('inter-out').textContent)) throw new Error('cancelamento deixou órfãos'); step('Interações', qa('[data-role="tpl"] option').length + ' template(s); run + cancelamento em contact com cleanup limpo');
    await tab('replay');
    lab.paused = true; lab.reset(); lab.stepFrames(30); lab.impulse({ body: 'chest', dir: 'esquerda', dv: 1.4 }); lab.stepFrames(60); lab.impulse({ body: 'head', dir: 'frente', dv: 0.8 }); lab.stepFrames(120);
    studio.ctx.refresh(); click(act('replay-run')); await wait(() => /Replay idêntico/.test(out_('replay-out').textContent), 'replay'); if (!studio.S.replayResult || !studio.S.replayResult.same) throw new Error('replay divergiu: ' + out_('replay-out').textContent);
    setv('[data-role="replay-hz"]', '60'); click(act('replay-run')); await wait(() => /Erro máx/.test(out_('replay-out').textContent), 'replay a 60 Hz'); step('Replay', 'mesma taxa idêntico; 60 Hz: erro máx. da pelve ' + [...out_('replay-out').querySelectorAll('dd')][1].textContent);
    { const orig = lab.traceFrames(), n = orig.length, evs = lab.events().length; click(act('replay-play')); await wait(() => !lab.scheduled() && lab.events().length === evs, 'replay no visor'); lab.paused = true; if (lab.tick() < n) lab.stepFrames(n - lab.tick());
      const dd = CharTrace.diff(orig, lab.traceFrames().slice(0, n), 1e-9); if (!dd.equal) throw new Error('replay no visor divergiu em ' + dd.field + ' (tick ' + dd.index + ')'); step('Replay no visor', 'impulsos reaplicados nos mesmos ticks, ' + n + ' TraceFrames idênticos'); }
    click(act('invariance')); await wait(() => studio.S.invariance, 'invariância'); step('Invariância 30/60/120', studio.S.invariance.results.map(r => r.hz + 'Hz ' + (r.maxErr * 100).toFixed(2) + ' cm').join(' · '));
    click(act('export-json')); const j = CharTrace.importJSON(studio.S.lastExport.text); if (!j.frames.length || !j.lab.events.length) throw new Error('JSON do trace'); click(act('export-csv')); if (!studio.S.lastExport.text.startsWith('tick,t,entity')) throw new Error('CSV do trace'); click(act('export-telemetry')); if (!/margin/.test(studio.S.lastExport.text.split('\n')[0])) throw new Error('CSV de telemetria');
    click(act('baseline-save')); click(act('baseline-compare')); step('Exportação', 'JSON ' + j.frames.length + ' frames, CSV do trace e telemetria, baseline');
    click(act('api-export')); await wait(() => studio.S.apiExport, 'telemetry.export'); if (!(studio.S.apiExport.bytes > 0)) throw new Error('telemetry.export vazio'); step('Cenário + telemetry.export (API)', studio.S.apiExport.format + ' ' + studio.S.apiExport.bytes + ' bytes');
    const dry = await studio.command('character.setFeatureFlag', { flag: 'footIK', value: false, dryRun: true }); if (!dry.dryRun || !dry.changed) throw new Error('flag dry-run'); step('Flags', 'setFeatureFlag em dry-run: ' + dry.label);
    await tab('perf'); studio.ctx.refresh(); if (qa('[data-role="perf-table"] tbody tr').length < 3) throw new Error('tabela de perf'); step('Perf', [...qa('[data-role="perf-table"] tbody tr')[0].querySelectorAll('td')].map(x => x.textContent).join(' | '));
    for (const l of layers) { l.checked = !l.checked; l.dispatchEvent(new Event('change')); } for (const l of layers) { l.checked = !l.checked; l.dispatchEvent(new Event('change')); } studio.view.draw(); step('camadas', 'todas alternadas e redesenhadas');
    click(act('recover')); studio.view.setView('Topo'); studio.view.setView('Perspectiva');
    d.close(); await wait(() => !document.querySelector('.cs-dialog'), 'fechar'); studio = null;
    if (errors.length) throw new Error('erros de script: ' + errors.join(' | '));
    out.ok = true;
  } catch (e) { out.erro = e.message; if (studio) { try { studio.dialog.close(); } catch (e2) { /* segue */ } } }
  removeEventListener('error', onerr); return out;
}
