/* NEON ENGINE — Vehicle Studio: peças (data/vehicle-parts), aparência e variante. Cada escolha grava na hora, por
   part.install / part.remove / vehicle.update / variant.create no veículo escolhido em "Ajustando" (um passo no histórico;
   "Desfazer" volta). O visor mostra o veículo como o jogo o monta. */
'use strict';

const VP_FINISH = [['', 'Original'], ['gloss', 'Brilhante'], ['metallic', 'Metálico'], ['matte', 'Fosco'], ['pearl', 'Perolizado']];
const VP_STYLE = [['', 'Nenhum'], ['stripes', 'Duas faixas no meio'], ['side', 'Faixa lateral'], ['roof', 'Teto de outra cor'],
  ['skirt', 'Parte de baixo de outra cor'], ['image', 'Imagem nas laterais'], ['none', 'Nenhum (tira o da base)']];
const VP_INTERIOR = /interior|seat|banco|dash|painel|steering/i;
const vpHas = (type, test) => type.sourceMan.materials.some(test);
const VP_SECTIONS = [
  { key: 'paint', label: 'Pintura', has: type => vpHas(type, m => m.paint),
    fields: [['color', 'Cor da pintura', 'color'], ['finish', 'Acabamento', VP_FINISH],
      ['pearl', 'Reflexo do perolizado', 'color', values => values.finish === 'pearl']] },
  { key: 'paint2', label: 'Cor secundária', has: type => vpHas(type, m => m.paint2),
    fields: [['color', 'Cor secundária', 'color'], ['finish', 'Acabamento secundário', VP_FINISH.slice(0, 4)]] },
  { key: 'livery', label: 'Adesivo', has: type => vpHas(type, m => m.paint),
    fields: [['style', 'Desenho do adesivo', VP_STYLE], ['color', 'Cor do adesivo', 'color', v => v.style && !['image', 'none'].includes(v.style)],
      ['image', 'Imagem do adesivo', 'file', v => v.style === 'image']] },
  { key: 'interior', label: 'Interior', has: type => vpHas(type, m => VP_INTERIOR.test(m.tex || m.missingTex || '')),
    fields: [['color', 'Cor do interior', 'color']] },
  { key: 'glass', label: 'Vidros', has: type => type.mats.some(m => m.userData.glass),
    fields: [['color', 'Cor do vidro', 'color'], ['opacity', 'Opacidade (0,05 a 0,95)', { range: [.05, .95, .22] }]] },
  { key: 'lights', label: 'Faróis e lanternas', has: type => vpHas(type, m => m.lamp),
    fields: [['head', 'Cor dos faróis', 'color'], ['tail', 'Cor das lanternas', 'color'], ['intensity', 'Intensidade (0 a 3)', { range: [0, 3, 1] }]] },
  { key: 'wheels', label: 'Rodas', has: type => !!type.man.wheels?.length, fields: [['color', 'Cor das rodas (aro)', 'color']] }
];
/* texturas próprias do modelo que dá para trocar (as compartilhadas e a camada de sujeira ficam de fora) */
const vpTextures = type => [...new Set(type.sourceMan.materials.map(m => m.tex).filter(Boolean))]
  .filter(name => !/[.\\/]|grunge/i.test(name) &&type.sourceMan.textures?.[name] && !type.sourceMan.textures[name].includes('_generic'));

const vpNumber = v => String(Math.round(v * 1000) / 1000).replace('.', ',');
const vpKg = v => String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, '.') + ' kg';

/* lista de peças, imagens e diferenças do veículo ajustado, relidas quando ele muda */
function createVehicleParts({ refresh }) {
  const state = { key: '', data: null, error: '', files: null, diffKey: '', diff: null, diffError: '' };
  const ask = (command, args) => edApi('vehicle-command', { command, args }).then(data => { if (data.ok === false) throw Error(data.error); return data; });
  return {
    state,
    reset() { Object.assign(state, { key: '', data: null, error: '', files: null, diffKey: '', diff: null, diffError: '' }); },
    need(id) {
      if (state.key === id) return;
      Object.assign(state, { key: id, data: null, error: '' });
      ask('part.list', { vehicle: id }).then(
        data => { if (state.key !== id) return; state.data = data; refresh(); },
        error => { if (state.key !== id) return; state.error = error.message; refresh(); });
    },
    needFiles() {
      if (state.files) return;
      state.files = [];
      ask('vehicle.textures', {}).then(data => { state.files = data.textures; refresh(); }, () => {});
    },
    needDiff(id) {
      if (state.diffKey === id) return;
      Object.assign(state, { diffKey: id, diff: null, diffError: '' });
      ask('variant.diff', { id }).then(
        data => { if (state.diffKey !== id) return; state.diff = data; refresh(); },
        error => { if (state.diffKey !== id) return; state.diffError = error.message; refresh(); });
    }
  };
}

function vpTreeItems(ctx, item) {
  if (!ctx.tuned) return [];
  const def = ctx.tuned.info.resolved || {};
  const count = Object.values(def.parts || {}).filter(Boolean).length;
  return [item('parts', 'Peças', count ? count + ' instalada(s)' : ''), item('appearance', 'Aparência', def.appearance ? 'ajustada' : ''),
    item('variant', 'Variantes', ctx.tuned.info.definition?.base ? 'é variante' : ctx.tuned.targets.length > 1 ? String(ctx.tuned.targets.length - 1) : '')];
}

function vpHeader(container, ctx, { title, select }, name) {
  const { tuned } = ctx;
  title(name, 'Grava na hora; "Desfazer" volta. Abra um novo Testar para ver no jogo.');
  if (tuned.targets.length > 1) container.append(select('Ajustando', tuned.targets, tuned.id, ctx.setTarget));
}

function vpRenderParts(container, ctx, ui) {
  const { tuned, parts } = ctx, { button, select } = ui;
  vpHeader(container, ctx, ui, 'Peças');
  parts.need(tuned.id);
  const { data, error } = parts.state;
  if (error) return container.append(el('p', { class: 'vs-note' }, error));
  if (!data) return container.append(el('p', {}, 'Lendo as peças…'));
  const slots = Object.entries(data.slots).filter(([slot]) => data.parts.some(p => p.slot === slot) || data.installed[slot]);
  if (!slots.length) container.append(el('p', {}, 'Nenhuma peça cadastrada. Cada peça é um arquivo em data/vehicle-parts/.'));
  for (const [slot, label] of slots) {
    const list = data.parts.filter(p => p.slot === slot), current = data.installed[slot] || '';
    const options = [['', 'De fábrica'], ...list.map(p => [p.id, p.name + (p.compatible ? '' : ' (não serve)')])];
    if (current && !list.some(p => p.id === current)) options.push([current, current + ' (arquivo inválido)']);
    const control = select(label, options, current, value => ctx.writeTuned(...value
      ? ['part.install', { part: value }, 'Peça instalada: ' + (list.find(p => p.id === value)?.name || value) + '.']
      : ['part.remove', { slot }, label + ': voltou a peça de fábrica.']));
    for (const option of control.querySelectorAll('option')) {
      const part = list.find(p => p.id === option.value);
      if (part && !part.compatible) { option.disabled = option.value !== current; option.title = part.reasons.join(' '); }
    }
    container.append(control);
    const part = list.find(p => p.id === current);
    if (part) {
      const facts = [part.mass ? (part.mass > 0 ? '+' : '') + vpNumber(part.mass) + ' kg' : '',
        part.wheel?.radius ? 'raio ' + vpNumber(part.wheel.radius) + ' m' : '', part.wheel?.width ? 'largura ' + vpNumber(part.wheel.width) + ' m' : ''];
      container.append(el('p', { class: 'vs-origin' }, [part.description, facts.filter(Boolean).join(' · '),
        data.own[slot] === undefined ? 'herdada da base' : ''].filter(Boolean).join(' — ')));
    }
    const refused = list.filter(p => !p.compatible);
    for (const reason of new Set(refused.flatMap(p => p.reasons))) {
      const names = refused.filter(p => p.reasons.includes(reason)).map(p => p.name);
      container.append(el('p', { class: 'vs-origin' }, names.join(', ') + ': ' + reason));
    }
  }
  const effects = [data.mass !== null ? 'Massa no jogo: ' + vpKg(data.mass) : '', data.radius !== null ? 'raio da roda: ' + vpNumber(data.radius) + ' m' : ''];
  container.append(el('p', { class: 'vs-effects' }, effects.filter(Boolean).join(' · ')));
  for (const warning of data.warnings) container.append(el('p', { class: 'vs-note' }, 'Aviso: ' + warning.message));
  for (const problem of data.problems) container.append(el('p', { class: 'vs-note' }, 'Peça ignorada (' + problem.id + '): ' + problem.message));
  container.append(button('Reler peças', () => { parts.reset(); ctx.reload(); }));
}

/* botão que escolhe uma imagem do computador, guarda em data/vehicle-textures e devolve o nome do arquivo */
function vpUpload(ctx, label, use) {
  const input = el('input', { type: 'file', accept: 'image/png,image/jpeg', 'aria-label': label, disabled: ctx.busy });
  input.addEventListener('change', () => {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => edApi('vehicle-texture', { name: file.name, data: reader.result }).then(
      result => { if (result.ok === false) return ctx.error(result.error); ctx.parts.state.files = null; use(result.file); },
      error => ctx.error(error.message));
    reader.readAsDataURL(file);
  });
  return el('label', {}, label, input);
}

function vpRenderLook(container, ctx, ui) {
  const { tuned, parts } = ctx, { button, select } = ui;
  vpHeader(container, ctx, ui, 'Aparência');
  parts.needFiles();
  const type = tuned.type, effective = tuned.info.resolved?.appearance || {}, own = tuned.info.definition?.appearance || {};
  const fileOptions = current => [['', 'Nenhuma'], ...[...new Set([...(parts.state.files || []), current].filter(Boolean))].map(f => [f, f])];
  const restore = (path, label, has) => button('Restaurar ' + label, () => ctx.writeTuned('vehicle.update', { unset: [path] }, label + ': original.'), !has);
  for (const section of VP_SECTIONS.filter(s => s.has(type))) {
    const values = effective[section.key] || {};
    container.append(el('h4', {}, section.label));
    const write = (field, value) => ctx.writeTuned('vehicle.update', { patch: { appearance: { [section.key]: { [field]: value } } } }, section.label + ' alterado(a).');
    const clear = field => ctx.writeTuned('vehicle.update', { unset: ['appearance.' + section.key + '.' + field] }, section.label + ': original.');
    for (const [field, label, kind, visible] of section.fields) {
      if (visible && !visible(values)) continue;
      const set = values[field] !== undefined;
      if (Array.isArray(kind)) {
        const options = section.key === 'livery' && !tuned.info.definition?.base ? kind.filter(([v]) => v !== 'none') : kind;
        container.append(select(label, options, values[field] || '', value => value ? write(field, value) : clear(field)));
        continue;
      }
      if (kind === 'file') {
        container.append(select(label, fileOptions(values[field]), values[field] || '', value => value ? write(field, value) : clear(field)),
          vpUpload(ctx, 'Enviar imagem (PNG ou JPG)', file => write(field, file)));
        continue;
      }
      const color = kind === 'color', range = kind.range;
      const input = el('input', color ? { type: 'color', 'aria-label': label, disabled: ctx.busy }
        : { type: 'number', min: range[0], max: range[1], step: .05, 'aria-label': label, disabled: ctx.busy });
      input.value = set ? values[field] : color ? '#808080' : range[2];
      input.addEventListener('change', () => {
        if (color) return write(field, input.value);
        if (!Number.isFinite(input.valueAsNumber) || input.valueAsNumber < range[0] || input.valueAsNumber > range[1]) {
          input.value = set ? values[field] : range[2];
          return ctx.error(label + ': fora da faixa.');
        }
        write(field, input.valueAsNumber);
      });
      container.append(el('label', {}, label + (set ? '' : ' · original'), input));
    }
    if (section.key === 'livery' && values.style === 'image')
      container.append(el('p', { class: 'vs-origin' }, 'A imagem cobre os dois lados do carro, do para-choque da frente ao de trás; partes transparentes mostram a pintura.'));
    container.append(restore('appearance.' + section.key, section.label.toLowerCase(), !!own[section.key]));
    if (effective[section.key] && !own[section.key]) container.append(el('p', { class: 'vs-origin' }, 'Herdado da base.'));
  }
  const textures = vpTextures(type);
  if (!textures.length) return;
  container.append(el('h4', {}, 'Texturas do modelo'),
    el('p', { class: 'vs-origin' }, 'Troca uma imagem do modelo por outra. Use o mesmo desenho (recorte) da original.'));
  for (const name of textures) {
    const current = effective.textures?.[name] || '';
    const write = file => ctx.writeTuned('vehicle.update', { patch: { appearance: { textures: { [name]: file } } } }, 'Textura ' + name + ' trocada.');
    const clear = () => ctx.writeTuned('vehicle.update', { unset: ['appearance.textures.' + name] }, 'Textura ' + name + ': original.');
    container.append(select('Textura ' + name, [['', 'Original'], ...fileOptions(current).slice(1)], current, value => value ? write(value) : clear()),
      vpUpload(ctx, 'Nova imagem para ' + name, write));
  }
  container.append(restore('appearance.textures', 'texturas', !!own.textures));
}

/* nome em português de um caminho da definição, para a lista de diferenças */
const VP_WORDS = { displayName: 'Nome', manufacturer: 'Fabricante', description: 'Descrição', vehicleType: 'Tipo', parts: 'Peça', appearance: 'Aparência',
  handling: 'Dirigibilidade', wheels: 'Roda', colliders: 'Colisão', anchors: 'Âncora', gameplay: 'Jogo', slots: 'Encaixe', paint: 'pintura', paint2: 'cor secundária',
  livery: 'adesivo', interior: 'interior', glass: 'vidros', lights: 'faróis', textures: 'textura', color: 'cor', finish: 'acabamento', style: 'desenho',
  image: 'imagem', pearl: 'reflexo', opacity: 'opacidade', intensity: 'intensidade', head: 'farol', tail: 'lanterna', frontBumper: 'para-choque dianteiro',
  rearBumper: 'para-choque traseiro', hood: 'capô', spoiler: 'aerofólio', engine: 'motor', brakes: 'freios', tires: 'pneus', suspension: 'suspensão',
  drive: 'tração', steer: 'direção', mass: 'massa', radius: 'raio', width: 'largura', pos: 'posição', rot: 'rotação', halfLength: 'meio comprimento' };
const vpPath = path => path.split('.').map((k, i, all) => all[0] === 'wheels' && i === 1 ? String(Number(k) + 1) : VP_WORDS[k] || k).join(' · ');
const vpValue = v => v === null ? '—' : typeof v === 'number' ? vpNumber(v) : Array.isArray(v) ? v.map(vpValue).join('; ') : String(v);

function vpRenderVariant(container, ctx, ui) {
  const { tuned, parts } = ctx, { button } = ui;
  vpHeader(container, ctx, ui, 'Variantes');
  if (tuned.info.definition?.base) {
    parts.needDiff(tuned.id);
    const { diff, diffError } = parts.state;
    if (diffError) container.append(el('p', { class: 'vs-note' }, diffError));
    else if (!diff) container.append(el('p', {}, 'Comparando com a base…'));
    else {
      container.append(el('p', { class: 'vs-origin' }, 'Variante de ' + diff.baseName + ' (' + diff.base + '). O que não está nesta lista vem da base e muda junto com ela.'),
        el('h4', {}, 'Diferente da base (' + diff.rows.length + ')'));
      if (!diff.rows.length) container.append(el('p', {}, 'Nada: é igual à base.'));
      for (const row of diff.rows) {
        container.append(el('div', { class: 'vs-diff', 'data-path': row.path },
          el('b', {}, vpPath(row.path)), el('span', {}, 'base: ' + vpValue(row.base) + ' → aqui: ' + vpValue(row.own)),
          button('Herdar da base', () => ctx.writeTuned('vehicle.update', { unset: [row.path] }, vpPath(row.path) + ': voltou a vir da base.'))));
      }
      if (diff.inherited.length) {
        container.append(el('h4', {}, 'Herdado (' + diff.inherited.length + ')'));
        for (const row of diff.inherited) container.append(el('p', { class: 'vs-origin' }, vpPath(row.path) + ': ' + vpValue(row.value)));
      }
    }
  }
  container.append(el('h4', {}, 'Nova variante deste'));
  const input = el('input', { type: 'text', maxlength: 60, placeholder: 'Ex.: Jetta esportivo', 'aria-label': 'Nome da nova variante', disabled: ctx.busy });
  container.append(el('label', {}, 'Nome', input), button('Criar variante', () => {
    if (!input.value.trim()) return ctx.error('Escreva o nome da variante.');
    ctx.createVariant(input.value.trim());
  }));
}
