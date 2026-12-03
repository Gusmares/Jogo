/* NEON ENGINE — Vehicle Studio: som do veículo. Escolhe um perfil de assets/audio/manifest.json e ajusta motor, escape, pneus,
   portas e buzina; guarda só o que foi mudado, em "audio" na definição do modelo ou de uma variante. A prévia usa o próprio
   js/gameplay/sfx.js. O rádio não entra aqui. */
'use strict';

/* [campo da definição, rótulo, campo do perfil no sfx.js, mínimo, máximo, passo] — mesmos limites do vehicle-core.js */
const VS_AUDIO = [
  ['motor', 'Motor', [['pitch', 'Tom do motor', 'pitch', .4, 2, .05], ['volume', 'Volume do motor', 'volume', 0, 2, .05], ['rpmMax', 'Giro máximo do som (rpm)', 'rpmMax', 3000, 9000, 50]]],
  ['escape', 'Escape', [['filter', 'Abafamento (0 = aberto; menor = mais abafado)', 'filtro', 0, 12000, 100], ['pops', 'Chance de estouro', 'estouros', 0, 1, .05]]],
  ['pneus', 'Pneus', [['tirePitch', 'Tom dos pneus', 'pneuTom', .5, 1.6, .05], ['tireVolume', 'Volume dos pneus', 'pneuVolume', 0, 2, .05]]],
  ['porta', 'Portas', [['doorPitch', 'Tom das portas', 'portaTom', .5, 1.6, .05], ['doorVolume', 'Volume das portas', 'portaVolume', 0, 2, .05]]],
  ['buzina', 'Buzina', [['hornPitch', 'Tom da buzina', 'buzina', .3, 2, .05], ['hornVolume', 'Volume da buzina', 'buzinaVolume', 0, 2, .05]]]
];
let vsAudioManifest = null;                                 // promessa: o manifesto é lido uma vez por abertura do editor

/* perfil que o jogo montaria com o rascunho (herdado da base + o daqui) */
function vsAudioProfile(ctx, own) {
  const { tuned, type } = ctx;
  return sfxResolveProfile(type.sourceMan.assetId || ctx.modelId, type.man.kind || 'car', { ...tuned.inheritedAudio, ...own });
}

function vsRenderAudio(container, ctx, ui) {
  const { draft, tuned } = ctx, { title, select, button } = ui;
  title('Som', 'Vale para o carro do jogador e os do trânsito. Salve antes de testar. O rádio não muda.');
  if (tuned.targets.length > 1) container.append(select('Ajustando', tuned.targets, tuned.id, ctx.setTarget));
  if (!sfx.m) {
    const note = el('p', { class: 'vs-origin' }, 'Lendo os sons…');
    container.append(note);
    vsAudioManifest = vsAudioManifest || sfxLoadManifest();
    vsAudioManifest.then(ok => {
      if (ok) { if (note.isConnected) ctx.reload(); return; }
      vsAudioManifest = null;                                // a pasta pode aparecer depois
      note.textContent = 'Sem a pasta assets/audio: o jogo usa o som sintetizado e não há perfis para escolher. O que já foi salvo continua guardado.';
    });
    return;
  }
  const own = draft.state.audio, prof = vsAudioProfile(ctx, own), auto = vsAudioProfile(ctx, { profile: undefined }).nome;
  const set = (key, value) => ctx.change(() => { if (value === undefined) delete draft.state.audio[key]; else draft.state.audio[key] = value; });
  const inherited = tuned.inheritedAudio.profile;
  const names = Object.keys(sfx.m.perfis || {});
  container.append(select('Perfil de som', [['', inherited ? 'Herdado da base (' + inherited + ')' : 'Automático (' + auto + ')'],
    ...names.map(name => [name, name.replace(/_/g, ' ')])], own.profile || '', value => set('profile', value || undefined)),
  button('Apagar ajustes de som', () => ctx.change(() => { draft.state.audio = {}; }), !Object.keys(own).length));
  if (own.profile && !names.includes(own.profile)) container.append(el('p', { class: 'vs-origin' }, 'O perfil "' + own.profile + '" não existe nos sons deste computador: o jogo usa o automático.'));

  const play = async what => {
    try {
      if (!await sfxPreview(what, vsAudioProfile(ctx, draft.state.audio))) ctx.log('Não há gravação para esta prévia (veja npm run audio).');
    } catch (e) { ctx.error('A prévia falhou: ' + e.message); }
  };
  for (const [what, label, fields] of VS_AUDIO) {
    container.append(el('h4', {}, label), el('button', { type: 'button', 'data-preview': what, onclick: () => play(what) }, '▶ Ouvir ' + label.toLowerCase()));
    for (const [key, text, field, min, max, step] of fields) {
      const control = el('input', { type: 'number', min, max, step, 'aria-label': text, disabled: ctx.busy });
      control.value = vsFine(prof[field]);
      control.addEventListener('change', () => {
        const value = control.valueAsNumber;
        if (!Number.isFinite(value) || value < min || value > max) {
          control.value = vsFine(prof[field]);
          return ctx.error(text + ': use um número entre ' + vsNumber(min) + ' e ' + vsNumber(max) + '.');
        }
        set(key, vsFine(value));
      });
      container.append(el('div', { class: 'vs-param' + (own[key] !== undefined ? ' changed' : ''), 'data-param': key },
        el('span', {}, text), el('small', { class: 'vs-from' }, own[key] !== undefined ? 'definido aqui' : tuned.inheritedAudio[key] !== undefined ? 'herdado da base' : 'do perfil'),
        el('div', { class: 'vs-inputs' }, control, el('button', { type: 'button', class: 'vs-reset', 'aria-label': 'Restaurar ' + text,
          title: 'Apagar este ajuste', disabled: ctx.busy || own[key] === undefined, onclick: () => set(key, undefined) }, '↺')),
        el('small', {}, vsNumber(min) + ' a ' + vsNumber(max))));
    }
  }
  container.append(el('button', { type: 'button', 'data-preview': 'parar', onclick: () => sfxPreviewStop() }, '■ Parar'));
}
