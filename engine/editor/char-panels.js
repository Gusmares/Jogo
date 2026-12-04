/* NEON ENGINE — Character Studio: os 7 painéis do plano (Pose Debugger, Contact Debugger, Root / Motor, Physical Rig, Interactions, Replay / trace, Perf).
   Cada painel lê o snapshot do CharLab (sistemas reais do jogo) e opera o jogo/engine pela camada única de comandos: POST /__engine/character-command
   (engine/tools/character-core.js: rig.validate, rig.configureJoint, ik.*, interaction.*, scenario.run, telemetry.export, character.setFeatureFlag, history.*, config.diff). */
'use strict';

const csF = (x, d = 2) => Number.isFinite(x) ? x.toFixed(d).replace('.', ',') : '—';
const csDeg = r => Number.isFinite(r) ? (r * 180 / Math.PI).toFixed(1).replace('.', ',') + '°' : '—';
const csCm = m => Number.isFinite(m) ? (m * 100).toFixed(2).replace('.', ',') : '—';
const csV3 = v => v ? '(' + v.map(x => csF(x, 2)).join('; ') + ')' : '—';
function csTable(headers, opts) {
  const tbody = el('tbody'), table = el('table', { class: 'vs-compare cs-table', ...(opts || {}) }, el('thead', {}, el('tr', {}, headers.map(h => el('th', {}, h)))), tbody);
  return { el: table, set(rows) { tbody.replaceChildren(...rows.map(r => el('tr', r.cls ? { class: r.cls } : {}, (r.cells || r).map(c => el('td', c && c.cls ? { class: c.cls } : {}, c && c.v !== undefined ? String(c.v) : String(c)))))); } };
}
const csNote = (text, cls) => el('p', { class: 'vs-note cs-note ' + (cls || '') }, text);
const csKV = pairs => el('dl', { class: 'cs-kv' }, pairs.flatMap(([k, v, cls]) => [el('dt', {}, k), el('dd', cls ? { class: cls } : {}, v === undefined || v === null || v === '' ? '—' : String(v))]));
function csField(label, input) { return el('label', { class: 'cs-field' }, el('span', {}, label), input); }
const csNum = (value, attrs) => el('input', { type: 'number', step: 'any', value, ...attrs });

/* botão assíncrono: bloqueia durante a chamada e registra o erro no console do Studio */
function csAct(ctx, label, fn, attrs) {
  const b = el('button', { type: 'button', ...attrs }, label);
  b.addEventListener('click', async () => {
    if (b.disabled) return; b.disabled = true;
    try { await fn(b); } catch (e) { ctx.log(label + ': ' + (e.data?.error || e.message) + (e.data?.issues ? ' — ' + e.data.issues.join('; ') : ''), 'bad'); } finally { b.disabled = false; }
  });
  return b;
}

const CS_PANELS = [];

/* ---------------------------------------------------------------- 1. Pose Debugger */
CS_PANELS.push({ key: 'pose', label: 'Pose', build(ctx) {
  const table = csTable(['Osso', 'Escritor', 'Erro pos. (cm)', 'Erro ang.'], { 'data-role': 'pose-table' }), sum = el('div', { class: 'cs-sum' });
  const stage = el('select', { 'aria-label': 'Estágio exibido', 'data-role': 'stage' }, Object.entries(CS_STAGES).map(([k, v]) => el('option', { value: k }, v)));
  stage.value = ctx.S.stage; stage.addEventListener('change', () => { ctx.S.stage = stage.value; ctx.refresh(); });
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Sobrepõe a pose base (animação, azul), a pose final (saída do Balance/PhysRig, verde) e os corpos físicos (laranja). O escritor de cada osso vem do modo do rig e do estado do equilíbrio; o erro é a distância/ângulo entre base e final no tick.'),
    csField('Estágio no visor', stage),
    el('div', { class: 'vs-row' }, csAct(ctx, ctx.S.lab.paused ? 'Descongelar' : 'Congelar estágio', () => { ctx.togglePause(); }, { 'data-act': 'pose-freeze', title: 'Congela o tick atual (pausa) para inspecionar osso a osso' }),
      el('button', { type: 'button', onclick: () => ctx.step(1), 'data-act': 'pose-step' }, '+1 quadro')), sum, table.el);
  return { root, update(s) {
    const count = { anim: 0, physics: 0, ik: 0, blend: 0 }; for (const n in s.writers) count[s.writers[n]]++;
    sum.replaceChildren(csKV([['Modo', ctx.S.lab.opts.mode === s.mode ? CharLab.MODE_LABEL[s.mode] : CharLab.MODE_LABEL[s.mode] + ' (pedido: ' + CharLab.MODE_LABEL[s.wantedMode] + ', bloqueado por flag)'], ['Dono do root', s.owner], ['Ossos: animação / física / IK / mistura', [count.anim, count.physics, count.ik, count.blend].join(' / ')], ['Erro máx. base→final', csCm(Math.max(0, ...Object.values(s.errors).map(e => e.pos))) + ' cm']]));
    const rows = Object.keys(s.writers).map(n => ({ n, w: s.writers[n], e: s.errors[n] })).sort((a, b) => ((b.e && b.e.pos) || 0) - ((a.e && a.e.pos) || 0));
    table.set(rows.map(r => ({ cls: r.w === 'physics' ? 'is-phys' : '', cells: [r.n, { v: r.w, cls: 'w-' + r.w }, r.e ? csCm(r.e.pos) : '—', r.e ? csDeg(r.e.ang) : '—'] })));
  } };
} });

/* ---------------------------------------------------------------- 2. Contact Debugger (contatos, pés, base de apoio, IK) */
CS_PANELS.push({ key: 'contact', label: 'Contatos', build(ctx) {
  const contacts = csTable(['Corpo', 'Tipo', 'Força (N)', 'Ponto', 'Normal'], { 'data-role': 'contact-table' }), feet = csTable(['Pé', 'Estado', 'Posição']), sum = el('div'), ikOut = el('div', { class: 'cs-out', 'data-role': 'ik-out' });
  const chain = el('select', { 'aria-label': 'Cadeia de IK', 'data-role': 'ik-chain' }, ['lleg', 'rleg', 'larm', 'rarm'].map(c => el('option', { value: c }, { lleg: 'Perna esquerda', rleg: 'Perna direita', larm: 'Braço esquerdo', rarm: 'Braço direito' }[c])));
  const space = el('select', { 'aria-label': 'Espaço do alvo' }, el('option', { value: 'world' }, 'Mundo'), el('option', { value: 'model' }, 'Modelo (boneTargetInModel)'));
  const pos = [csNum('0.09', { 'aria-label': 'Alvo X', 'data-role': 'ik-x' }), csNum('0.25', { 'aria-label': 'Alvo Y', 'data-role': 'ik-y' }), csNum('0.2', { 'aria-label': 'Alvo Z', 'data-role': 'ik-z' })];
  const cw = [csNum('0', { 'aria-label': 'Personagem X' }), csNum('0', { 'aria-label': 'Personagem Z' }), csNum('0', { 'aria-label': 'Guinada (graus)' })], weight = csNum('1', { min: 0, max: 1, step: 0.1, 'aria-label': 'Peso' });
  const args = () => ({ chain: chain.value, pos: pos.map(i => +i.value), space: space.value, characterWorld: { pos: [+cw[0].value, 0, +cw[1].value], yaw: +cw[2].value * Math.PI / 180 }, weight: +weight.value });
  const show = (r, label) => {
    const s = r.solve || r;
    ikOut.replaceChildren(csKV([['Operação', label], ['Alcançável', s.reachable ? 'sim' : 'NÃO (o IK limita; a interação deve liberar/abortar)', s.reachable ? 'ok' : 'bad'], ['Faixa [|L1−L2|+ε, L1+L2−ε]', csV3(s.range).replace(/[()]/g, '') + ' m'], ['Distância ao alvo', csF(s.distance, 3) + ' m'], ['Clamp / erro final', (s.clamped ? 'sim' : 'não') + ' · ' + csF(s.error * 100, 2) + ' cm'], ['Erro de comprimento dos ossos', csF(s.lengthError, 6) + ' m', s.lengthError < 1e-4 ? 'ok' : 'bad'], ['Joelho/cotovelo invertido', s.kneeFlip ? 'SIM' : 'não', s.kneeFlip ? 'bad' : 'ok'], ['Alvo (mundo / modelo)', r.target ? csV3(r.target.world) + ' / ' + csV3(r.target.model) : '—']]));
  };
  const apply = async (dryRun, clear) => {
    const a = args(), r = await ctx.command('ik.setTarget', clear ? { chain: a.chain, clear: true } : { ...a, dryRun });
    if (clear) { delete ctx.S.live[a.chain]; ikOut.replaceChildren(csKV([['Operação', 'alvo limpo'], ['Existia', r.cleared ? 'sim' : 'não']])); ctx.refresh(); return; }
    show(r, dryRun ? 'dry-run (só calcula)' : 'aplicado (alvo de teste ao vivo)'); if (!dryRun) ctx.S.live[a.chain] = { world: r.target.world, solve: r.solve, characterWorld: a.characterWorld }; ctx.log('IK ' + a.chain + ': ' + (r.ok ? 'alcançável' : 'fora do alcance/erro') + ' · erro ' + csF(r.solve.error * 100, 2) + ' cm', r.ok ? 'ok' : 'warn'); ctx.refresh();
  };
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Contatos do PhysRig (ponto, normal e força por corpo), pés do controlador (plantado/balançando) e a margem de estabilidade do capture point na base de apoio.'),
    sum, el('h4', {}, 'Contatos do rig com o chão'), contacts.el, el('h4', {}, 'Pés do controlador de equilíbrio'), feet.el,
    el('h4', {}, 'IK de dois ossos (ik.inspect / ik.setTarget)'),
    el('p', {}, 'boneTargetInModel = inverse(characterWorld) × worldTarget. O alvo é resolvido pelo NeonIK.twoBone real; o visor desenha o alvo, a cadeia resolvida e a faixa alcançável. Alvos definidos por CLI/agentes aparecem aqui via character-live.'),
    el('div', { class: 'vs-inputs' }, csField('Cadeia', chain), csField('Espaço', space), csField('Peso', weight)),
    el('div', { class: 'vs-inputs' }, csField('X', pos[0]), csField('Y', pos[1]), csField('Z', pos[2])),
    el('div', { class: 'vs-inputs' }, csField('Personagem X', cw[0]), csField('Personagem Z', cw[1]), csField('Guinada °', cw[2])),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Calcular (dry-run)', () => apply(true), { 'data-act': 'ik-dry' }), csAct(ctx, 'Aplicar alvo', () => apply(false), { 'data-act': 'ik-apply' }), csAct(ctx, 'Limpar alvo', () => apply(false, true), { 'data-act': 'ik-clear' }),
      csAct(ctx, 'Inspecionar cadeias', async () => { const r = await ctx.command('ik.inspect', {}); ikOut.replaceChildren(csKV(r.chains.map(c => [c.chain + (c.rest ? ' (repouso)' : ' (alvo ativo)'), 'alcance ' + csV3(c.range).replace(/[()]/g, '') + ' · ' + (c.reachable ? 'alcançável' : 'fora') + ' · erro ' + csF(c.error * 100, 2) + ' cm' + (c.kneeFlip ? ' · FLIP' : '')]))); }, { 'data-act': 'ik-inspect' })), ikOut);
  return { root, update(s) {
    const h = s.margin;
    sum.replaceChildren(csKV([['Estado do equilíbrio', s.state || 'sem controlador'], ['Margem do capture point', h === null ? '—' : csF(h * 100, 1) + ' cm (' + (h >= 0 ? 'dentro' : 'FORA') + ' da base de apoio)', h !== null && h < 0 ? 'bad' : 'ok'], ['Capture point ξ (x; z)', s.xi ? csV3([s.xi[0], s.xi[1]]).replace(/[()]/g, '') : '—'], ['Contatos no rig', s.contacts.length]]));
    contacts.set(s.contacts.map(c => [c.body, c.kind, csF(c.force, 1), csV3(c.point), csV3(c.normal)]));
    feet.set(s.feet.map(f => [f.foot, (f.planted ? 'plantado' : 'solto') + (f.swing ? ' · em passo' : ''), csV3(f.p)]));
  } };
} });

/* ---------------------------------------------------------------- 3. Root / Motor */
CS_PANELS.push({ key: 'root', label: 'Root / Motor', build(ctx) {
  const sum = el('div'), viol = csTable(['Tick', 'Código', 'Detalhe'], { 'data-role': 'violations' }), motor = el('div', { class: 'cs-out', 'data-role': 'motor-out' }), game = el('div', { class: 'cs-out', 'data-role': 'game-out' });
  const refreshGame = async () => {
    const r = await ctx.command('character.inspect', { section: 'live' }), l = r.live;
    game.replaceChildren(l.available ? csKV([['Fonte', 'snapshot ao vivo (POST character-live)'], ['Dono do root', r.rootOwner], ['Último erro', r.lastError || 'nenhum'], ['Chaves', Object.keys(l.snapshot).slice(0, 12).join(', ')]]) : csNote('Nenhum snapshot recente: o Studio posta o do laboratório; uma janela do jogo só aparece aqui quando o jogo chamar character-live (ganchos de P7/P9). Hoje o jogador no jogo é lido pelo CharTrace dentro da janela Testar.'));
  };
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Dono do root por tick (CharTrace.claim): exatamente um por entidade. Velocidade desejada x resolvida, root delta e modo de autoridade vêm do TraceFrame do último tick.'),
    sum, el('div', { class: 'vs-row' }, el('button', { type: 'button', 'data-act': 'inject-owner', onclick: () => { ctx.S.lab.injectDoubleOwner(); ctx.step(1); ctx.log('Segundo escritor injetado: o verificador deve registrar multi-owner.', 'warn'); }, title: 'Teste do verificador P0: o laboratório declara um segundo dono do root no próximo tick' }, 'Injetar 2º escritor (testar verificador)'),
      el('button', { type: 'button', 'data-act': 'clear-trace', onclick: () => { ctx.S.lab.trace.clear(); ctx.log('Trace limpo.'); ctx.refresh(); } }, 'Limpar trace')),
    el('h4', {}, 'Violações'), viol.el,
    el('h4', {}, 'Resposta de input (scenario.run locomotion.input)'),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Medir input → movimento', async () => {
      const r = await ctx.command('scenario.run', { scenario: 'locomotion.input', hz: 120, seed: 1 }), m = r.metrics;
      motor.replaceChildren(csKV([['Primeiro movimento', m.firstMoveTick === null ? 'não se moveu' : m.firstMoveTick + ' tick(s) = ' + csF(m.firstMoveMs, 1) + ' ms'], ['Em ticks físicos (120 Hz)', csF(m.inputToMoveTicks120, 2), m.inputToMoveTicks120 !== null && m.inputToMoveTicks120 <= 2 ? 'ok' : 'warn'], ['Distância / lateral', csF(m.distance, 2) + ' m / ' + csF(m.lateral, 3) + ' m'], ['Meta do plano', '<= 2 ticks físicos (medido, não ajustado)']]));
      ctx.log('Input → movimento: ' + m.firstMoveTick + ' tick(s) a 120 Hz.', 'ok');
    }, { 'data-act': 'measure-input' })), motor,
    el('h4', {}, 'Janela do jogo'), el('div', { class: 'vs-row' }, csAct(ctx, 'Consultar character.inspect (live)', refreshGame, { 'data-act': 'inspect-live' })), game,
    csNote('Sweep, grounded e step height pertencem ao motor de locomoção do jogo (P2); o laboratório não o roda. Eles aparecem no TraceFrame quando o jogo os informar via CharTrace.note.'));
  return { root, update(s) {
    const f = s.frame, st = ctx.S.lab.trace.stats(), v = ctx.S.lab.trace.violations().slice(-8);
    sum.replaceChildren(csKV([['Dono do root', s.owner, st.rootOwnerOk ? 'ok' : 'bad'], ['Modo de controle', f ? f.controlMode : '—'], ['Estado', s.state || s.rigMode], ['Verificador P0 (1 dono por tick)', st.rootOwnerOk ? 'ok — ' + st.ticks + ' ticks' : 'VIOLADO', st.rootOwnerOk ? 'ok' : 'bad'],
      ['Ticks por dono', Object.entries(st.byOwner).map(([k, n]) => k + ' ' + n).join(' · ')], ['Velocidade desejada', f ? csF(Math.hypot(...f.desiredVelocity), 3) + ' m/s' : '—'], ['Velocidade resolvida (CoM)', f ? csF(Math.hypot(...f.resolvedVelocity), 3) + ' m/s' : '—'],
      ['Root delta (último tick)', f ? csV3(f.rootDelta.map(x => x * 100)).replace(/[()]/g, '') + ' cm' : '—'], ['Pelve', csV3(s.root.pelvis)], ['Entrada do tick', f && f.input ? JSON.stringify(f.input) : '—']]));
    viol.set(v.map(x => [x.tick, { v: x.code, cls: 'bad' }, x.detail || '']));
  } };
} });

/* ---------------------------------------------------------------- 4. Physical Rig */
CS_PANELS.push({ key: 'rig', label: 'Rig físico', build(ctx) {
  const bodies = csTable(['Corpo', 'Região', 'Forma', 'Massa (kg)', 'Escritor', 'Vel. (m/s)'], { 'data-role': 'bodies' }), joints = csTable(['Junta', 'Ângulo', 'Limite', 'Uso', 'Torque (N·m)', 'Saturação'], { 'data-role': 'joints' });
  const sum = el('div'), val = el('div', { class: 'cs-out', 'data-role': 'rig-out' }), prev = el('div', { class: 'cs-out', 'data-role': 'cfg-out' }), hist = el('div', { class: 'cs-out' });
  const profile = el('select', { 'aria-label': 'Perfil do músculo', 'data-role': 'profile' }, ['default', 'strong', 'weak', 'stunned', 'limp'].map(p => el('option', { value: p }, p))); profile.value = ctx.S.lab.opts.profile; profile.addEventListener('change', () => { ctx.rebuild({ profile: profile.value }); ctx.log('Perfil do rig: ' + profile.value); });
  const jointSel = el('select', { 'aria-label': 'Junta', 'data-role': 'joint' }, ['abdomen', 'chest', 'neck', 'lshoulder', 'lelbow', 'lhip', 'lknee', 'lankle', 'rshoulder', 'relbow', 'rhip', 'rknee', 'rankle'].map(j => el('option', { value: j }, j)));
  const fStr = csNum('', { 'aria-label': 'Força relativa', min: 0.05, max: 3, 'data-role': 'cfg-str', placeholder: 'padrão' }), fLo = csNum('', { 'aria-label': 'Limite inferior (rad)', 'data-role': 'cfg-lo', placeholder: 'padrão' }), fHi = csNum('', { 'aria-label': 'Limite superior (rad)', 'data-role': 'cfg-hi', placeholder: 'padrão' });
  const fx = [csNum('', { 'aria-label': 'x mín', placeholder: 'x mín' }), csNum('', { 'aria-label': 'x máx', placeholder: 'x máx' })], fy = [csNum('', { 'aria-label': 'y mín', placeholder: 'y mín' }), csNum('', { 'aria-label': 'y máx', placeholder: 'y máx' })], ft = [csNum('', { 'aria-label': 'twist mín', placeholder: 'tw mín' }), csNum('', { 'aria-label': 'twist máx', placeholder: 'tw máx' })];
  let previewed = null;
  const hinge = () => /elbow|knee/.test(jointSel.value);
  const patch = () => {
    const p = {}; if (fStr.value !== '') p.str = +fStr.value;
    if (hinge()) { if (fLo.value !== '') p.lo = +fLo.value; if (fHi.value !== '') p.hi = +fHi.value; }
    else { const lim = {}; if (fx[0].value !== '' && fx[1].value !== '') lim.x = [+fx[0].value, +fx[1].value]; if (fy[0].value !== '' && fy[1].value !== '') lim.y = [+fy[0].value, +fy[1].value]; if (ft[0].value !== '' && ft[1].value !== '') lim.tw = [+ft[0].value, +ft[1].value]; if (Object.keys(lim).length) p.lim = lim; }
    return p;
  };
  const showDiff = r => prev.replaceChildren(csKV([['Operação', r.label], ['Aplicado', r.applied ? 'sim (histórico + ao vivo)' : r.dryRun ? 'não — preview (dry-run)' : 'não'], ['Alterações', r.diff.map(d => d.path + ': ' + JSON.stringify(d.before) + ' → ' + JSON.stringify(d.after)).join(' | ') || 'nenhuma'], ['Validação do rig com a alteração', r.preview ? (r.preview.validation.ok ? 'ok' : 'FALHOU: ' + r.preview.validation.failed.join(', ')) : '—', r.preview && r.preview.validation.ok ? 'ok' : 'bad'], ['Padrão da junta', r.preview ? JSON.stringify(r.preview.defaults) : '—'], ['Revisão', (r.revision || '') + (r.nextRevision ? ' → ' + r.nextRevision : '')]]));
  const refreshHist = async () => { const h = await ctx.command('history.list', { limit: 6 }); hist.replaceChildren(csKV([['Desfazer (mais recente primeiro)', h.undo.map(e => '#' + e.id + ' ' + e.label).join(' | ') || 'vazio'], ['Refazer', h.redo.map(e => '#' + e.id + ' ' + e.label).join(' | ') || 'vazio'], ['Revisão', h.revision]])); return h; };
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Corpos, massas, inércia e juntas do PhysRig que roda no laboratório (não há colisão entre corpos do mesmo rig: limitação documentada, P5). Torque e saturação são o impulso do músculo contra o teto da região.'),
    sum, csField('Perfil do músculo (PhysRig.PROFILES)', profile), el('h4', {}, 'Corpos / colliders'), bodies.el, el('h4', {}, 'Juntas, limites, torque'), joints.el,
    el('h4', {}, 'Validar (rig.validate)'), el('div', { class: 'vs-row' }, csAct(ctx, 'Validar rig', async () => { const r = await ctx.command('rig.validate', { profile: profile.value }); val.replaceChildren(el('ul', { class: 'cs-list' }, r.checks.map(c => el('li', { class: c.ok ? 'ok' : 'bad' }, (c.ok ? '✓ ' : '✗ ') + c.id + ' — ' + c.detail)))); ctx.log('rig.validate: ' + (r.ok ? 'ok' : 'problemas: ' + r.issues.map(i => i.id).join(', ')), r.ok ? 'ok' : 'bad'); }, { 'data-act': 'rig-validate' })), val,
    el('h4', {}, 'Configurar junta (rig.configureJoint — destrutivo: preview + confirmar)'),
    csField('Junta', jointSel), el('div', { class: 'vs-inputs' }, csField('Força', fStr)),
    el('div', { class: 'vs-inputs', 'data-role': 'cfg-hinge' }, csField('Limite inf. (rad)', fLo), csField('Limite sup. (rad)', fHi)),
    el('div', { class: 'vs-inputs', 'data-role': 'cfg-cone' }, csField('x mín', fx[0]), csField('x máx', fx[1]), csField('y mín', fy[0]), csField('y máx', fy[1]), csField('tw mín', ft[0]), csField('tw máx', ft[1])),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Pré-visualizar (dry-run)', async () => { const p = patch(); if (!Object.keys(p).length) throw new Error('preencha ao menos um campo'); const r = await ctx.command('rig.configureJoint', { joint: jointSel.value, patch: p, dryRun: true }); previewed = JSON.stringify({ j: jointSel.value, p, rev: r.revision }); showDiff(r); ctx.log('Preview de ' + jointSel.value + ': ' + (r.preview.validation.ok ? 'rig válido' : 'rig FALHA a validação'), r.preview.validation.ok ? 'ok' : 'warn'); }, { 'data-act': 'cfg-preview' }),
      (() => { const b = csAct(ctx, 'Confirmar e aplicar', async () => { const p = patch(), rev = (await ctx.command('history.list', { limit: 1 })).revision; if (previewed !== JSON.stringify({ j: jointSel.value, p, rev })) throw new Error('refaça o preview: o patch ou a configuração mudou'); const r = await ctx.command('rig.configureJoint', { joint: jointSel.value, patch: p, confirm: true, expectedRevision: rev, reason: 'Character Studio' }); showDiff(r); previewed = null; await ctx.syncLive(true); await refreshHist(); ctx.log('Junta ' + jointSel.value + ' alterada (desfazível).', 'ok'); }, { 'data-act': 'cfg-apply' }); return b; })(),
      csAct(ctx, 'Restaurar junta', async () => { const r = await ctx.command('rig.configureJoint', { joint: jointSel.value, reset: true, confirm: true, reason: 'Character Studio' }); showDiff(r); await ctx.syncLive(true); await refreshHist(); }, { 'data-act': 'cfg-reset' })), prev,
    el('div', { class: 'vs-row' }, csAct(ctx, 'Desfazer (history.undo)', async () => { const r = await ctx.command('history.undo', {}); ctx.log('Desfeito: ' + r.entry.label, 'ok'); await ctx.syncLive(true); await refreshHist(); }, { 'data-act': 'hist-undo' }), csAct(ctx, 'Refazer', async () => { const r = await ctx.command('history.redo', {}); ctx.log('Refeito: ' + r.entry.label, 'ok'); await ctx.syncLive(true); await refreshHist(); }, { 'data-act': 'hist-redo' }),
      csAct(ctx, 'Diferenças x padrão (config.diff)', async () => { const r = await ctx.command('config.diff', {}); hist.replaceChildren(csKV([['Overrides', r.overrides], ['Flags diferentes', r.flags.map(d => d.path + ' ' + d.before + '→' + d.after).join(' | ') || 'nenhuma'], ['Juntas', r.joints.map(j => j.joint + ': ' + j.diff.map(d => d.path).join(',')).join(' | ') || 'nenhuma']])); }, { 'data-act': 'config-diff' }), csAct(ctx, 'Histórico', refreshHist, { 'data-act': 'hist-list' })), hist);
  const toggleForm = () => { const h = hinge(); root.querySelector('[data-role=cfg-hinge]').hidden = !h; root.querySelector('[data-role=cfg-cone]').hidden = h; };
  jointSel.addEventListener('change', toggleForm); toggleForm();
  return { root, update(s) {
    const heavy = [...s.bodies].sort((a, b) => b.mass - a.mass)[0], total = s.bodies.reduce((m, b) => m + b.mass, 0);
    sum.replaceChildren(csKV([['Massa total', csF(total, 2) + ' kg (' + s.bodies.length + ' corpos)'], ['Mais pesado', heavy.name + ' ' + csF(heavy.mass, 2) + ' kg'], ['Juntas / com músculo', s.joints.length + ' / ' + s.joints.filter(j => j.muscle).length], ['Modo do rig', s.rigMode + (s.asleep ? ' (adormecido)' : '')], ['Penetração', csF(s.penetration * 100, 2) + ' cm'], ['Energia / momento angular', csF(s.energy, 1) + ' J / ' + csF(Math.hypot(...s.momentum.angular), 2)]]));
    bodies.set(s.bodies.map(b => [b.name, b.region, b.shape === 'box' ? 'caixa ' + csF(b.dims.hw * 200, 0) + '×' + csF(b.dims.hh * 200, 0) + '×' + csF(b.dims.hd * 200, 0) + ' cm' : 'cápsula r=' + csF(b.r * 100, 1) + ' L=' + csF(b.L * 100, 0) + ' cm', csF(b.mass, 2), { v: b.writer, cls: 'w-' + b.writer }, csF(b.speed, 2)]));
    joints.set(s.joints.map(j => ({ cls: j.sat >= 0.99 ? 'is-sat' : j.usage >= 0.9 ? 'is-lim' : '', cells: [j.name, j.hinge ? csDeg(j.angle.flex) : csDeg(j.angle.sx) + '/' + csDeg(j.angle.sy) + ' tw ' + csDeg(j.angle.twist), j.hinge ? csDeg(j.lim.lo) + '…' + csDeg(j.lim.hi) : 'x ' + csDeg(j.lim.x[0]) + '…' + csDeg(j.lim.x[1]) + ' y ' + csDeg(j.lim.y[0]) + '…' + csDeg(j.lim.y[1]), csF(j.usage * 100, 0) + '%', j.muscle ? csF(j.torque, 1) + ' / ' + csF(j.maxTorque, 0) : 'cinemático', j.muscle ? csF(j.sat * 100, 0) + '%' : '—'] })));
  } };
} });

/* ---------------------------------------------------------------- 5. Interactions */
CS_PANELS.push({ key: 'interactions', label: 'Interações', build(ctx) {
  const tplSel = el('select', { 'aria-label': 'Template', 'data-role': 'tpl' }), slotSel = el('select', { 'aria-label': 'Slot', 'data-role': 'slot' }), cancelAt = el('select', { 'aria-label': 'Cancelar na fase', 'data-role': 'cancel-at' }, ['approach', 'align', 'contact', 'action', 'hold', 'release'].map(p => el('option', { value: p }, p)));
  const hard = el('input', { type: 'checkbox', 'aria-label': 'Cancelamento forçado' }), holdFor = csNum('0.5', { min: 0, max: 30, step: 0.1, 'aria-label': 'Tempo em hold (s)' });
  const slots = csTable(['Slot', 'OK', 'Motivo', 'Erro de alcance (m)', 'Alcance do braço (m)', 'Andar', 'Dist. (m)'], { 'data-role': 'slots' }), issues = el('div'), out = el('div', { class: 'cs-out', 'data-role': 'inter-out' }), timeline = csTable(['t (s)', 'De', 'Para'], { 'data-role': 'timeline' });
  let catalog = [];
  const fillSlots = () => { const t = catalog.find(x => x.template === tplSel.value); slotSel.replaceChildren(...(t ? t.slots : []).map(s => el('option', { value: s.slot }, s.slot))); };
  const showValidate = r => {
    catalog = r.results; tplSel.replaceChildren(...catalog.map(t => el('option', { value: t.template }, t.template))); fillSlots(); fillTable();
  };
  const fillTable = () => { const t = catalog.find(x => x.template === tplSel.value); if (!t) return; slots.set(t.slots.map(s => ({ cls: s.ok ? '' : 'is-sat', cells: [s.slot, { v: s.ok ? 'sim' : 'não', cls: s.ok ? 'ok' : 'bad' }, s.reason || '', csF(s.worstReach, 3), csF(s.armReach, 3), s.walk, csF(s.dist, 2)] }))); issues.replaceChildren(t.issues.length ? el('ul', { class: 'cs-list' }, t.issues.map(i => el('li', { class: i.severity === 'error' ? 'bad' : 'warn' }, i.severity + ' · ' + i.id + ' — ' + i.detail))) : csNote('Perfil sem problemas de quadro, contato ou warp.', 'ok')); };
  tplSel.addEventListener('change', () => { fillSlots(); fillTable(); });
  const common = () => ({ template: tplSel.value, slot: slotSel.value || undefined, holdFor: +holdFor.value });
  const showRun = (r, label) => {
    const c = r.cleanup || {};
    out.replaceChildren(csKV([['Operação', label], ['Iniciou', r.started ? 'sim' : 'não (' + r.reason + ')'], ['Resultado', r.result ? r.result + (r.reason ? ' · ' + r.reason : '') : '—'], ['Cancelamento', r.cancelAt ? r.cancelAt + (r.hard ? ' (forçado)' : ' (suave)') + (r.cancelApplied ? ' — aplicado' : ' — ' + (r.skipped || 'não aplicado')) : 'nenhum'],
      ['Duração', csF(r.duration, 2) + ' s · ' + r.ticks + ' ticks'], ['Contatos ligados / desligados', r.contacts ? r.contacts.on + ' / ' + r.contacts.off : '—'], ['Cleanup', c.clean ? 'limpo: 0 sessões, slots, travas e contatos órfãos' : 'ÓRFÃOS: ' + JSON.stringify(c), c.clean ? 'ok' : 'bad']]));
    timeline.set((r.timeline || []).map(e => [csF(e.t, 3), e.from, e.to]));
  };
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Perfis de data/interactions.json validados e executados pelo Interactions real do jogo (sessão em passo fixo): slots, alcance, warp limitado, fases, contatos e limpeza após cancelamento em qualquer fase.'),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Carregar / validar todos', async () => { const r = await ctx.command('interaction.validate', {}); showValidate(r); ctx.log('Interações: ' + r.results.length + ' template(s), ' + (r.ok ? 'todos válidos' : 'há problemas'), r.ok ? 'ok' : 'warn'); }, { 'data-act': 'inter-validate-all' })),
    el('div', { class: 'vs-inputs' }, csField('Template', tplSel), csField('Slot', slotSel)), slots.el, issues,
    el('h4', {}, 'Executar e cancelar'),
    el('div', { class: 'vs-inputs' }, csField('Hold (s)', holdFor), csField('Cancelar na fase', cancelAt), el('label', { class: 'vi-check' }, hard, ' forçado')),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Validar template', async () => { const r = await ctx.command('interaction.validate', { template: tplSel.value, ...(slotSel.value && { slot: slotSel.value }) }); const keep = tplSel.value; const cur = catalog.findIndex(t => t.template === keep); if (cur >= 0) catalog[cur] = r.results[0]; fillTable(); ctx.log('interaction.validate ' + keep + ': ' + (r.ok ? 'ok' : 'falhou'), r.ok ? 'ok' : 'warn'); }, { 'data-act': 'inter-validate' }),
      csAct(ctx, 'Executar', async () => { const r = await ctx.command('interaction.run', common()); showRun(r, 'interaction.run'); ctx.log('Interação ' + r.template + ': ' + r.result + ' · cleanup ' + (r.cleanup.clean ? 'limpo' : 'ÓRFÃOS'), r.cleanup.clean ? 'ok' : 'bad'); }, { 'data-act': 'inter-run' }),
      csAct(ctx, 'Cancelar na fase', async () => { const r = await ctx.command('interaction.cancel', { ...common(), cancelAt: cancelAt.value, hard: hard.checked }); showRun(r, 'interaction.cancel'); ctx.log('Cancelamento em ' + cancelAt.value + ': cleanup ' + (r.cleanup.clean ? 'limpo' : 'ÓRFÃOS'), r.cleanup.clean ? 'ok' : 'bad'); }, { 'data-act': 'inter-cancel' }),
      csAct(ctx, 'Cancelar em todas as fases', async () => { const r = await ctx.command('scenario.run', { scenario: 'interaction.cancel-all' }), m = r.metrics; out.replaceChildren(csKV([['Operação', 'scenario.run interaction.cancel-all'], ['Casos (slot × fase × suave/forçado)', m.cases], ['Cancelamentos aplicados / pulados', m.applied + ' / ' + m.skipped], ['Casos com órfãos', m.orphaned, m.orphaned ? 'bad' : 'ok']])); ctx.log('Cancel-all: ' + m.cases + ' casos, ' + m.orphaned + ' com órfãos.', m.orphaned ? 'bad' : 'ok'); }, { 'data-act': 'inter-cancel-all' })),
    out, el('h4', {}, 'Linha do tempo das fases'), timeline.el);
  return { root, update() { /* estático: roda pela API */ } };
} });

/* ---------------------------------------------------------------- 6. Replay / trace / telemetria / flags */
CS_PANELS.push({ key: 'replay', label: 'Replay / trace', build(ctx) {
  const sum = el('div'), evTable = csTable(['Tick', 't (s)', 'Corpo', 'dv (m/s)', 'Direção', 'Aplicado'], { 'data-role': 'events' }), repOut = el('div', { class: 'cs-out', 'data-role': 'replay-out' }), exOut = el('div', { class: 'cs-out', 'data-role': 'export-out' }), flagsBox = el('div', { 'data-role': 'flags' }), baseOut = el('div', { class: 'cs-out' });
  const hzSel = el('select', { 'aria-label': 'Taxa do replay', 'data-role': 'replay-hz' }, [120, 60, 30].map(h => el('option', { value: h }, h + ' Hz'))), seed = csNum('1', { min: 0, step: 1, 'aria-label': 'Seed' });
  const scen = el('select', { 'aria-label': 'Cenário da API' }, ['rig.perturb', 'rig.drop', 'balance.push', 'locomotion.input'].map(s => el('option', { value: s }, s))), fmt = el('select', { 'aria-label': 'Formato' }, el('option', { value: 'json' }, 'JSON'), el('option', { value: 'csv' }, 'CSV'));
  const sessionNow = () => ({ events: ctx.S.lab.events(), duration: ctx.S.lab.time(), opts: Object.assign({}, ctx.S.lab.opts), signature: ctx.S.lab.signature(), hz: ctx.S.lab.opts.hz, frames: ctx.S.lab.traceFrames() });
  const env = () => ({ PhysRig, Balance, CharTrace });
  const refreshFlags = async () => {
    const r = await ctx.command('character.inspect', { section: 'flags' }), box = [];
    for (const [name, f] of Object.entries(r.flags)) {
      const cb = el('input', { type: 'checkbox', 'aria-label': 'Flag ' + name, 'data-flag': name }); cb.checked = f.value;
      cb.addEventListener('change', async () => {
        try {
          const dry = await ctx.command('character.setFeatureFlag', { flag: name, value: cb.checked, dryRun: true });
          if (f.safety && !cb.checked && !confirm('Desligar "' + name + '" ' + (dry.preview.warning || '') + ' Continuar?')) { cb.checked = true; return; }
          await ctx.command('character.setFeatureFlag', { flag: name, value: cb.checked, reason: 'Character Studio', expectedRevision: dry.revision }); ctx.log('Flag ' + name + ' = ' + cb.checked + ' (histórico; desfaça em "Desfazer flag").', 'ok'); await ctx.syncLive(true);
        } catch (e) { cb.checked = !cb.checked; ctx.log('Flag ' + name + ': ' + (e.data?.error || e.message), 'bad'); }
      });
      box.push(el('label', { class: 'vi-check', title: f.desc + ' · módulo ' + f.module }, cb, name + (f.overridden ? ' *' : ''), el('small', {}, ' ' + f.desc)));
    }
    flagsBox.replaceChildren(...box, el('div', { class: 'vs-row' }, csAct(ctx, 'Desfazer flag (history.undo)', async () => { const u = await ctx.command('history.undo', {}); ctx.log('Desfeito: ' + u.entry.label, 'ok'); await ctx.syncLive(true); await refreshFlags(); }, { 'data-act': 'flag-undo' })));
  };
  const download = (name, text, mime) => ctx.save(name, text, mime);
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Cada impulso de teste fica registrado (tick, tempo, corpo, vetor); o replay refaz a sessão do zero com o mesmo seed em qualquer taxa e compara o TraceFrame. Exporta o trace real do CharTrace.'),
    sum, el('div', { class: 'vs-row' },
      el('button', { type: 'button', 'data-act': 'trace-freeze', onclick: ev => { const t = ctx.S.lab.trace, f = t.state().frozen; f ? t.unfreeze() : t.freeze(); ev.currentTarget.textContent = f ? 'Congelar trace' : 'Descongelar trace'; ctx.log('Trace ' + (f ? 'retomado' : 'congelado (use "Gravar 1 tick")') + '.'); } }, 'Congelar trace'),
      el('button', { type: 'button', 'data-act': 'trace-once', onclick: () => { ctx.S.lab.trace.stepOnce(); ctx.step(1); } }, 'Gravar 1 tick'),
      el('button', { type: 'button', 'data-act': 'trace-record', onclick: ev => { const t = ctx.S.lab.trace, on = !t.state().recording; t.setRecording(on); ev.currentTarget.textContent = on ? 'Parar gravação' : 'Gravar trace'; } }, 'Parar gravação')),
    el('h4', {}, 'Entradas registradas (seed ' + ctx.S.lab.opts.seed + ')'), evTable.el,
    el('h4', {}, 'Replay'),
    el('div', { class: 'vs-inputs' }, csField('Taxa', hzSel), csField('Seed (impulso aleatório)', seed)),
    el('div', { class: 'vs-row' },
      csAct(ctx, 'Impulso aleatório (seed)', () => { const ev = ctx.S.lab.randomImpulse(+seed.value, 2.5); seed.value = +seed.value + 1; ctx.log('Impulso aleatório: ' + ev.body + ' dv ' + csF(ev.dv, 2) + ' m/s', 'ok'); ctx.refresh(); }, { 'data-act': 'impulse-random' }),
      csAct(ctx, 'Reproduzir (comparar)', async () => {
        const ses = sessionNow(); if (!ses.events.length) throw new Error('aplique ao menos um impulso antes');
        const hz = +hzSel.value, run = CharLab.runReplay(env(), ses.opts, ses.events, ses.duration, hz);
        if (hz === ses.hz) { const d = CharTrace.diff(ses.frames, run.frames, 1e-9); repOut.replaceChildren(csKV([['Taxa', hz + ' Hz (mesma da sessão)'], ['Replay idêntico', d.equal && run.signature === ses.signature ? 'sim — assinatura e TraceFrames iguais' : 'NÃO — divergiu em ' + d.field + ' (tick ' + d.index + ')', d.equal ? 'ok' : 'bad'], ['Ticks', run.frames.length + ' / ' + ses.frames.length], ['Impulsos', ses.events.length]])); ctx.S.replayResult = { same: d.equal, hz }; ctx.log('Replay a ' + hz + ' Hz: ' + (d.equal ? 'idêntico' : 'divergiu'), d.equal ? 'ok' : 'bad'); }
        else { const tr = CharTrace.create({}), c = tr.compareTrajectories(tr.trajectory(run.frames), tr.trajectory(ses.frames), 0.03); repOut.replaceChildren(csKV([['Taxa do replay', hz + ' Hz (sessão a ' + ses.hz + ' Hz)'], ['Erro máx. da pelve', csF(c.maxErr * 100, 2) + ' cm em t=' + csF(c.at, 2) + ' s', c.ok ? 'ok' : 'warn'], ['Tolerância do plano', '3 cm (medida, não ajustada)'], ['Estado final', run.metrics.finalState + ' (sessão: ' + (ses.frames.length ? ctx.S.lab.metrics().finalState : '—') + ')']])); ctx.S.replayResult = { same: c.ok, hz, maxErr: c.maxErr }; ctx.log('Replay a ' + hz + ' Hz: erro máx ' + csF(c.maxErr * 100, 2) + ' cm', c.ok ? 'ok' : 'warn'); }
      }, { 'data-act': 'replay-run' }),
      csAct(ctx, 'Reproduzir no visor', () => { const ses = sessionNow(); if (!ses.events.length) throw new Error('aplique ao menos um impulso antes'); ctx.rebuild({}); ctx.S.lab.schedule(ses.events, ses.hz); ctx.S.lab.paused = false; ctx.log('Reproduzindo ' + ses.events.length + ' impulso(s) no visor.'); }, { 'data-act': 'replay-play' }),
      csAct(ctx, 'Invariância 30/60/120', async () => {
        const ses = sessionNow(), evs = ses.events.length ? ses.events : [{ tick: 30, t: 0.25, body: 'chest', dir: [0, 0, 1], dv: 0.5 }], dur = Math.max(1.5, ses.duration || 0), inv = CharLab.invariance(env(), ses.opts, evs, dur, 0.03);
        repOut.replaceChildren(csKV(inv.results.map(r => [r.hz + ' Hz', 'erro máx da pelve ' + csF(r.maxErr * 100, 2) + ' cm · final ' + r.finalState + ' · quedas ' + r.falls + (r.ok ? '' : ' · FORA de 3 cm'), r.ok ? 'ok' : 'warn']).concat([['Sessão', evs.length + ' impulso(s), ' + csF(dur, 2) + ' s' + (ses.events.length ? '' : ' (padrão: empurrão leve, nenhum gravado)')]]))); ctx.S.invariance = inv; ctx.log('Invariância medida: ' + inv.results.map(r => r.hz + 'Hz ' + csF(r.maxErr * 100, 1) + ' cm').join(' · '), 'ok');
      }, { 'data-act': 'invariance' })), repOut,
    el('h4', {}, 'Baseline'),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Salvar baseline', () => { const b = { at: new Date().toISOString(), metrics: ctx.S.lab.metrics(), signature: ctx.S.lab.signature().length + ':' + ctx.S.lab.signature().slice(0, 64) }; localStorage.setItem('neon.charStudio.baseline', JSON.stringify(b)); baseOut.replaceChildren(csNote('Baseline salvo (' + b.metrics.ticks + ' ticks).', 'ok')); ctx.log('Baseline salvo.', 'ok'); }, { 'data-act': 'baseline-save' }),
      csAct(ctx, 'Comparar com baseline', () => { const raw = localStorage.getItem('neon.charStudio.baseline'); if (!raw) throw new Error('nenhum baseline salvo'); const b = JSON.parse(raw), d = CharLab.baselineDiff(b.metrics, ctx.S.lab.metrics()); baseOut.replaceChildren(el('p', {}, 'Baseline de ' + b.at), d.length ? csKV(d.map(x => [x.key, JSON.stringify(x.baseline) + ' → ' + JSON.stringify(x.now) + (x.delta !== null ? ' (Δ ' + x.delta + ')' : ''), 'warn'])) : csNote('Sem diferenças nas métricas.', 'ok')); }, { 'data-act': 'baseline-compare' })), baseOut,
    el('h4', {}, 'Exportar telemetria'),
    el('div', { class: 'vs-row' },
      csAct(ctx, 'JSON do trace', () => { const text = ctx.S.lab.exportJSON(), o = CharTrace.importJSON(text); download('character-trace.json', text, 'application/json'); exOut.replaceChildren(csKV([['Arquivo', 'character-trace.json'], ['Formato', o.format + ' v' + o.version], ['Frames / violações', o.frames.length + ' / ' + o.violations.length], ['Bytes', text.length]])); ctx.log('JSON exportado: ' + o.frames.length + ' frames.', 'ok'); }, { 'data-act': 'export-json' }),
      csAct(ctx, 'CSV do trace', () => { const text = ctx.S.lab.exportCSV(); download('character-trace.csv', text, 'text/csv'); exOut.replaceChildren(csKV([['Arquivo', 'character-trace.csv'], ['Linhas', text.split('\n').length - 1], ['Colunas', text.split('\n')[0]]])); ctx.log('CSV do trace exportado.', 'ok'); }, { 'data-act': 'export-csv' }),
      csAct(ctx, 'CSV de telemetria', () => { const text = ctx.S.lab.exportTelemetryCSV(); download('character-telemetria.csv', text, 'text/csv'); exOut.replaceChildren(csKV([['Arquivo', 'character-telemetria.csv'], ['Linhas', text.split('\n').length - 2], ['Colunas', text.split('\n')[0]]])); ctx.log('CSV de telemetria exportado.', 'ok'); }, { 'data-act': 'export-telemetry' })),
    el('h4', {}, 'Cenário e exportação pela API (scenario.run / telemetry.export)'),
    el('div', { class: 'vs-inputs' }, csField('Cenário', scen), csField('Formato', fmt)),
    el('div', { class: 'vs-row' }, csAct(ctx, 'Rodar e exportar', async () => {
      const sc = await ctx.command('scenario.run', { scenario: scen.value, seed: +seed.value, hz: +hzSel.value, invariance: scen.value !== 'locomotion.input' });
      const ex = await ctx.command('telemetry.export', { source: 'run', run: sc.id, format: fmt.value });
      ctx.S.apiExport = ex; exOut.replaceChildren(csKV([['Cenário', sc.scenario + ' · seed ' + sc.seed + ' · ' + sc.hz + ' Hz · ' + csF(sc.cpuMs, 1) + ' ms'], ['Métricas', JSON.stringify(sc.metrics)], ['Invariância (spread)', sc.invariance ? JSON.stringify(sc.invariance.spread) : '—'], ['Exportado', ex.format + ' · ' + ex.bytes + ' bytes (data/.backup/character/telemetry com nome em "file")']]));
      download('character-' + sc.scenario + '.' + fmt.value, ex.data, fmt.value === 'csv' ? 'text/csv' : 'application/json'); ctx.log('API: ' + sc.scenario + ' exportado (' + ex.bytes + ' bytes).', 'ok');
    }, { 'data-act': 'api-export' })), exOut,
    el('h4', {}, 'Flags por módulo (character.setFeatureFlag)'), el('div', { class: 'vs-row' }, csAct(ctx, 'Carregar flags', refreshFlags, { 'data-act': 'flags-load' })), flagsBox);
  return { root, update(s) {
    const st = ctx.S.lab.trace.stats(), ts = ctx.S.lab.trace.state();
    sum.replaceChildren(csKV([['Ticks / frames no trace', st.ticks + ' / ' + st.frames + (st.dropped ? ' (' + st.dropped + ' descartados)' : '')], ['Gravando / congelado', (ts.recording ? 'sim' : 'não') + ' / ' + (ts.frozen ? 'sim' : 'não')], ['Taxa', s.hz + ' Hz'], ['Impulsos registrados', ctx.S.lab.events().length]]));
    evTable.set(ctx.S.lab.events().slice(-12).map(e => [e.tick, csF(e.t, 3), e.body, csF(e.dv, 2), csV3(e.dir).replace(/[()]/g, ''), e.applied ? { v: 'sim', cls: 'ok' } : { v: 'não: ' + e.reason, cls: 'warn' }]));
  } };
} });

/* ---------------------------------------------------------------- 7. Perf */
CS_PANELS.push({ key: 'perf', label: 'Perf', build(ctx) {
  const stages = csTable(['Etapa', 'Amostras', 'p50 (ms)', 'p95 (ms)', 'p99 (ms)', 'Último (ms)'], { 'data-role': 'perf-table' }), sum = el('div'), budget = csNum('0.5', { min: 0.01, step: 0.05, 'aria-label': 'Orçamento por personagem (ms)', 'data-role': 'budget' }), out = el('div', { class: 'cs-out', 'data-role': 'budget-out' }), npcs = csNum('30', { min: 0, max: 500, step: 1, 'aria-label': 'NPCs com rig' });
  const root = el('div', { class: 'cs-panel' },
    el('p', {}, 'Tempo real medido por etapa do tick do laboratório (performance.now em torno de rig.step, Balance, trace e telemetria). p50/p95/p99 sobre as últimas amostras; contagens do rig atual.'),
    sum, stages.el, el('h4', {}, 'Orçamento por relevância (estimativa)'),
    el('div', { class: 'vs-inputs' }, csField('Orçamento por personagem (ms)', budget), csField('NPCs com rig', npcs)), out,
    csNote('Estimativa linear: custo do tick p95 do laboratório × quantidade de personagens. O custo com NPCs reais, LOD de Foot IK e ragdoll em campo depende da medição do P9 (stress de NPCs no jogo); aqui o orçamento serve para comparar etapas.'));
  return { root, update(s) {
    const p = ctx.S.lab.perf(), order = ['total', 'rig.step', 'balance', 'trace+telemetria'];
    stages.set(order.filter(k => p.stages[k]).map(k => { const v = p.stages[k]; return [k, v.n, csF(v.p50, 3), csF(v.p95, 3), csF(v.p99, 3), csF(v.last, 3)]; }));
    const R = typeof Ragdoll !== 'undefined' ? Ragdoll : null, tot = p.stages.total ? p.stages.total.p95 : 0, B = +budget.value || 0.5, n = +npcs.value || 0, rel = [['Jogador', 1], ['NPCs no raio do ragdoll', Math.min(n, R && R.MAX ? R.MAX : n)], ['NPCs com rig no total', n]];
    sum.replaceChildren(csKV([['Corpos / juntas', p.counts.bodies + ' / ' + p.counts.joints], ['Contatos / cadeias de IK', p.counts.contacts + ' / ' + p.counts.ikChains], ['Passos do rig', p.counts.steps], ['Frames no trace / impulsos', p.counts.trace + ' / ' + p.counts.events], ['LOD do ragdoll no jogo', R ? 'até ' + R.LOD + ' m, no máx. ' + R.MAX + ' ao mesmo tempo' : 'indisponível']]));
    out.replaceChildren(csKV(rel.map(([name, k]) => [name + ' (' + k + ')', csF(tot * k, 3) + ' ms/tick' + ' · ' + (tot <= B ? 'dentro de ' + csF(B, 2) + ' ms por personagem' : 'ACIMA de ' + csF(B, 2) + ' ms por personagem'), tot <= B ? 'ok' : 'warn'])));
  } };
} });
