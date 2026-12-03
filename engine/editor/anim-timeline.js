/* Dope Sheet: canais, edição temporal e áudio de referência. */
'use strict';
const AT = { direction: 1, units: 'frames', snap: 'frames', selected: '', expanded: new Set(), ripple: false, audio: null, reverse: null, source: null, context: null, sourceTime: 0, sourceAt: 0, audioKey: '', loadToken: 0, waveform: [], rangeDrag: null };
const atBaseValidate = globalThis.animValidate;
globalThis.animValidate = function (doc) { const r = atBaseValidate(doc); if (!r.ok) return r; try { if (doc.timeline) r.data.timeline = timelineValidate(doc.timeline, r.data.duration); return r; } catch (e) { return { ok: false, erro: e.message }; } };
function atMeta(create = false) {
  if (!AE.doc) return { markers: [], tracks: {}, range: [0, aeDur()] };
  if (!AE.doc.timeline && create) AE.doc.timeline = { markers: [], tracks: {}, range: [0, AE.doc.duration] };
  return AE.doc.timeline || { markers: [], tracks: {}, range: [0, AE.doc.duration] };
}
function atTrack(id) { return atMeta().tracks[id] || {}; }
function atLocked(id, field) { return !!(atTrack(String(id)).lock || atTrack(id + ':' + field).lock); }
function atTrackState(id, field) {
  const m = atMeta(), parent = m.tracks[id] || {}, child = m.tracks[id + ':' + field] || {};
  const solo = Object.values(m.tracks).some(t => t.solo);
  return !parent.mute && !child.mute && (!solo || parent.solo || child.solo);
}
function atMask(actor) {
  if (!AE.doc || actor !== aeA() || SE.on) return;
  actor.bones.forEach((b, i) => { const id = actor.info[i].id;
    if (!atTrackState(id, 'rot')) b.quaternion.copy(actor.ap.restQ[i]);
    if (!atTrackState(id, 'pos')) b.position.copy(actor.ap.restP[i]);
    if (!atTrackState(id, 'scale')) b.scale.set(1, 1, 1);
  }); actor.group.updateMatrixWorld(true);
}
function atGuard(before) {
  if (!before || !AE.doc) return; const src = JSON.parse(before), tracks = src.timeline && src.timeline.tracks || {};
  for (const [id, bone] of Object.entries(src.bones)) for (const field of ['rot', 'pos', 'scale']) {
    if (!(tracks[id] && tracks[id].lock || tracks[id + ':' + field] && tracks[id + ':' + field].lock)) continue;
    if (!AE.doc.bones[id]) AE.doc.bones[id] = JSON.parse(JSON.stringify(bone));
    if (bone[field]) AE.doc.bones[id][field] = bone[field].map(k => k.slice()); else delete AE.doc.bones[id][field];
  }
  for (const bone of Object.values(AE.doc.bones)) for (const field of ['rot','pos','scale']) if (bone[field]) for (const key of bone[field]) AE.doc.duration = Math.max(AE.doc.duration, key[0]);
}
function atFormat(t) {
  if (AT.units === 'seconds') return (Math.round(t * 1000) / 1000) + 's';
  const fps = Math.round(aeFps()), frames = Math.round(Math.max(0, t) * fps);
  if (AT.units === 'frames') return String(frames);
  const pad = n => String(n).padStart(2, '0');
  return [Math.floor(frames / fps / 3600), Math.floor(frames / fps / 60) % 60, Math.floor(frames / fps) % 60, frames % fps].map(pad).join(':');
}
function atSnap(t) {
  if (!AE.snap || AT.snap === 'none') return t;
  if (AT.snap === 'frames') return Math.round(t * aeFps()) / aeFps();
  let times = AT.snap === 'markers' ? atMeta().markers.map(m => m.t) : [];
  if (AT.snap === 'keys' && AE.doc) for (const b of Object.values(AE.doc.bones)) for (const f of ['rot', 'pos', 'scale']) if (b[f]) times.push(...b[f].map(k => k[0]));
  const near = times.reduce((best, n) => Math.abs(n - t) < Math.abs(best - t) ? n : best, Infinity);
  return Number.isFinite(near) && Math.abs(near - t) * AE.tl.pps <= 12 ? near : t;
}
function atAdvance(dt) {
  const duration = aeDur(); if (!AE.playing || duration <= 0 || AE.drag) { atAudioSync(); return; }
  const range = atMeta().range, lo = range && range[1] > range[0] ? range[0] : 0, hi = range && range[1] > range[0] ? range[1] : duration;
  AE.t += dt * AE.speed * AT.direction;
  if (AE.t > hi || AE.t < lo) { if (AE.loopPlay) AE.t = lo + ((AE.t - lo) % (hi - lo) + (hi - lo)) % (hi - lo); else { AE.t = AT.direction > 0 ? hi : lo; AE.playing = false; aeRefreshTransport(); } }
  AE.tl.dirty = true; atAudioSync();
}
function atPlay(direction) { AT.direction = direction; if (AT.context) AT.context.resume(); AE.playing = true; const r = atMeta().range; if (direction < 0 && AE.t <= r[0]) AE.t = r[1]; if (direction > 0 && AE.t >= r[1]) AE.t = r[0]; aeRefreshTransport(); }
function atStop() { AE.playing = false; aeSetTime(atMeta().range[0]); atAudioStop(); }
function atSetRange(a, b) { if (!AE.doc) return; aeChange(() => { atMeta(true).range = [Math.max(0, Math.min(a, b, aeDur())), Math.min(aeDur(), Math.max(0, a, b))]; }); atRefresh(); }
function atRetime(start, end, span, ripple) {
  if (!AE.doc || !(end > start) || !Number.isFinite(span) || span <= 0) return false;
  const delta = span - (end - start), newEnd = start + span, duration = ripple ? AE.doc.duration + delta : Math.max(AE.doc.duration, newEnd);
  if (duration > 120 || duration <= 0 || newEnd > 120) { edToast('Duração máxima: 120 segundos.'); return false; }
  aeChange(() => {
    const d = AE.doc, map = t => t < start ? t : t <= end ? start + (t - start) * span / (end - start) : ripple ? t + delta : t;
    if (typeof akMapExtra === 'function') akMapExtra(map);
    for (const [id, b] of Object.entries(d.bones)) for (const field of ['rot', 'pos', 'scale']) if (b[field] && !atLocked(id, field)) { const result = []; for (const k of b[field]) aeInsert(result, [AE_R6(map(k[0])), ...k.slice(1)]); b[field] = result; }
    d.ik.forEach(i => { const out = []; i.weight.forEach(k => aeInsert(out, [AE_R6(map(k[0])), k[1]])); i.weight = out; }); d.events.forEach(e => e.t = AE_R6(map(e.t))); d.events.sort((a,b) => a.t-b.t);
    const meta = atMeta(true); meta.markers.forEach(m => m.t = AE_R6(map(m.t))); meta.range = [start, newEnd];
    let max = duration; Object.values(d.bones).forEach(b => ['rot','pos','scale'].forEach(f => { if (b[f]) b[f].forEach(k => max = Math.max(max, k[0])); })); d.duration = AE_R6(max);
  }); aeFitTl(); atRefresh(); return true;
}
function atRippleInsert(amount) {
  if (!AE.doc || !Number.isFinite(amount) || !amount || aeDur() + amount <= 0 || aeDur() + amount > 120) return false;
  const pivot = AE.t;
  aeChange(() => {
    const d = AE.doc, map = t => t < pivot ? t : Math.max(pivot, t + amount);
    if (typeof akMapExtra === 'function') akMapExtra(map);
    for (const [id, b] of Object.entries(d.bones)) for (const f of ['rot','pos','scale']) if (b[f] && !atLocked(id, f)) { const out = []; b[f].forEach(k => aeInsert(out, [AE_R6(map(k[0])), ...k.slice(1)])); b[f] = out; }
    d.ik.forEach(i => { const out = []; i.weight.forEach(k => aeInsert(out, [AE_R6(map(k[0])), k[1]])); i.weight = out; });
    d.events.forEach(e => e.t = AE_R6(map(e.t))); const m = atMeta(true); m.markers.forEach(e => e.t = AE_R6(map(e.t)));
    let max = Math.max(pivot, d.duration + amount); Object.values(d.bones).forEach(b => ['rot','pos','scale'].forEach(f => { if (b[f]) max = Math.max(max, b[f][b[f].length - 1][0]); })); d.duration = AE_R6(max); m.range = [0, d.duration];
  }); atRefresh(); return true;
}
function atSelectRange() {
  if (!AE.doc) return; const [lo, hi] = atMeta().range; AE.selKeys.clear();
  Object.entries(AE.doc.bones).forEach(([id, b]) => ['rot','pos','scale'].forEach(f => { if (b[f] && !atLocked(id, f)) b[f].forEach(k => { if (k[0] >= lo && k[0] <= hi) AE.selKeys.add('c' + id + ':' + f + '|' + aeTk(k[0])); }); })); AE.tl.dirty = true;
}
const atBaseXform = aeXformKeys;
aeXformKeys = function (snap, list, fn, dup) {
  const channels = list.filter(k => k.k === 'c'), others = list.filter(k => k.k !== 'c'); atBaseXform(snap, others, fn, dup);
  const source = JSON.parse(snap), jobs = new Map();
  for (const k of channels) { const [id, field] = k.id.split(':'); if (!['rot','pos','scale'].includes(field) || atLocked(id, field)) continue; const b = source.bones[id]; if (!b || !b[field]) continue; const index = aeKeyIdx(b[field], k.t); if (index < 0) continue; const key = id + ':' + field; if (!jobs.has(key)) jobs.set(key, []); jobs.get(key).push(b[field][index]); }
  for (const [key, keys] of jobs) { const [id, field] = key.split(':'), out = source.bones[id][field].filter(k => dup || !keys.includes(k)).map(k => k.slice()); for (const k of keys) { const time = AE_R6(Math.max(0, Math.min(AE.doc.duration, fn(k[0])))); aeInsert(out, [time, ...k.slice(1)]); AE.selKeys.add('c' + key + '|' + aeTk(time)); } AE.doc.bones[id][field] = out; }
  atGuard(snap);
};
function atDeleteChannels() {
  if (!AE.doc) return; for (const item of aeSelList().filter(k => k.k === 'c')) { const [id, f] = item.id.split(':'); if (atLocked(id, f)) continue; const b = AE.doc.bones[id]; if (!b || !b[f]) continue; b[f] = b[f].filter(k => Math.abs(k[0] - item.t) > AE_EPS); if (!b[f].length) { if (f === 'rot') b.rot = [[0,0,0,0,1]]; else delete b[f]; } }
}
function atAudioStop() { if (AT.source) { try { AT.source.stop(); } catch (_) {} AT.source.disconnect(); AT.source = null; } }
async function atAudioLoad() {
  const meta = atMeta().audio, file = meta && meta.file || '';
  if (AT.audioKey === file) return; AT.audioKey = file; const token = ++AT.loadToken; atAudioStop(); AT.audio = AT.reverse = null; AT.waveform = [];
  if (!file) return;
  try {
    AT.context = AT.context || new AudioContext();
    const response = await fetch('data/timeline-audio/' + file); if (!response.ok) throw new Error('arquivo não encontrado');
    const buffer = await AT.context.decodeAudioData(await response.arrayBuffer()); if (token !== AT.loadToken) return;
    AT.audio = buffer; AT.reverse = AT.context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) AT.reverse.getChannelData(ch).set(buffer.getChannelData(ch).slice().reverse());
    const samples = buffer.getChannelData(0), step = Math.max(1, Math.ceil(samples.length / 2048));
    for (let i = 0; i < samples.length; i += step) { let peak = 0; for (let j = i; j < Math.min(i + step, samples.length); j++) peak = Math.max(peak, Math.abs(samples[j])); AT.waveform.push(peak); } AE.tl.dirty = true;
  } catch (e) { if (token === AT.loadToken) edToast('Áudio: ' + e.message, 5000); }
}
function atAudioSync() {
  const meta = atMeta().audio;
  if (!AE.on || !AE.playing || !meta || !AT.audio || !AT.context || SE.on) { atAudioStop(); return; }
  const t = AE.t - meta.offset, position = AT.direction > 0 ? t : AT.audio.duration - t;
  if (position < 0 || position >= AT.audio.duration) { atAudioStop(); return; }
  const expected = AT.sourceTime + (AT.context.currentTime - AT.sourceAt) * AE.speed;
  if (AT.source && AT.sourceRate === AE.speed && AT.sourceDirection === AT.direction && Math.abs(position - expected) < .09 && AT.sourceVolume === meta.volume) return;
  atAudioStop(); const source = AT.context.createBufferSource(), gain = AT.context.createGain(); source.buffer = AT.direction > 0 ? AT.audio : AT.reverse; source.playbackRate.value = AE.speed; gain.gain.value = meta.volume; source.connect(gain); gain.connect(AT.context.destination);
  AT.sourceTime = position; AT.sourceAt = AT.context.currentTime; AT.sourceRate = AE.speed; AT.sourceDirection = AT.direction; AT.sourceVolume = meta.volume; AT.source = source;
  source.onended = () => { gain.disconnect(); if (AT.source === source) AT.source = null; }; source.start(0, position);
}
async function atAudioImport(file) {
  if (!AE.doc || !file) return; if (file.size > 20 * 1024 * 1024) { edToast('Áudio: limite de 20 MB.'); return; }
  const id = AE.doc.id;
  try {
    const bytes = await file.arrayBuffer(); AT.context = AT.context || new AudioContext(); await AT.context.resume(); await AT.context.decodeAudioData(bytes.slice(0));
    const encoded = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.onerror = reject; reader.readAsDataURL(file); });
    const result = await edApi('timeline-audio', { data: encoded }); if (!AE.doc || AE.doc.id !== id) { edToast('Áudio importado; o clipe aberto mudou.'); return; }
    aeChange(() => atMeta(true).audio = { file: result.file, name: file.name.slice(0,160), offset: 0, volume: .7 }); await atAudioLoad(); atRefresh();
  } catch (e) { edToast('Não importou o áudio: ' + e.message, 5000); }
}
function atDraw() {
  const T = AE.tl, c = T.ctx; if (!c) return;
  const meta = atMeta(), [lo, hi] = meta.range; c.save(); c.beginPath(); c.rect(T.lw, 0, T.w - T.lw, T.h); c.clip();
  c.fillStyle = '#9dafbf18'; c.fillRect(aeTX(lo), 0, aeTX(hi) - aeTX(lo), T.h);
  meta.markers.forEach(m => { const x = aeTX(m.t); c.strokeStyle = '#b8a781'; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, T.h); c.stroke(); c.fillStyle = '#c9b993'; c.fillText(m.name, x + 3, 32); });
  c.fillStyle = '#20262d'; c.fillRect(T.lw, 39, T.w - T.lw, 30);
  if (AT.audio && meta.audio) { const count = AT.waveform.length; c.strokeStyle = '#8fa4b5'; c.beginPath(); AT.waveform.forEach((p, i) => { const x = aeTX(meta.audio.offset + i / count * AT.audio.duration); if (x >= T.lw && x <= T.w) { c.moveTo(x, 54 - p * 13); c.lineTo(x, 54 + p * 13); } }); c.stroke(); }
  c.restore(); c.fillStyle = '#a9b2bd'; c.fillText(meta.audio ? meta.audio.name.slice(0,22) : 'Áudio de referência', 8, 54, T.lw - 12);
  const px = aeTX(AE.t); if (px >= T.lw && px <= T.w) { c.strokeStyle = '#9eb9cf'; c.beginPath(); c.moveTo(px,39); c.lineTo(px,69); c.stroke(); }
  if (AT.readout) AT.readout.textContent = atFormat(AE.t);
}
function atRefresh() {
  if (!AT.trackSelect) return; const value = AT.selected; AT.trackSelect.replaceChildren(new Option('Escolha uma track…', ''));
  if (AE.doc) Object.keys(AE.doc.bones).forEach(id => { const i = aeIdx(+id), name = i >= 0 ? aeLabel(aeA().info[i].name) : id; AT.trackSelect.add(new Option(name, id)); for (const f of ['rot','pos','scale']) if (AE.doc.bones[id][f]) AT.trackSelect.add(new Option(name + ' / ' + f, id + ':' + f)); });
  AT.trackSelect.value = value; for (const k of ['lock','mute','solo']) if (AT[k]) AT[k].checked = !!atTrack(value)[k];
  if (AT.start && document.activeElement !== AT.start) AT.start.value = atMeta().range[0]; if (AT.end && document.activeElement !== AT.end) AT.end.value = atMeta().range[1];
  if (AT.offset && document.activeElement !== AT.offset) AT.offset.value = atMeta().audio ? atMeta().audio.offset : 0;
  if (AT.volume && document.activeElement !== AT.volume) AT.volume.value = atMeta().audio ? atMeta().audio.volume : .7;
  atAudioLoad();
}
function atInit() {
  const T = AE.tl; if (!T.cv || AT.root) return;
  const root = document.createElement('div'); root.id = 'atControls'; AT.root = root; document.getElementById('aeTlHead').after(root);
  let panel = root;
  const section = name => { const details = document.createElement('details'), title = document.createElement('summary'); title.textContent = name; panel = document.createElement('div'); panel.className = 'at-section'; details.append(title,panel); root.append(details); };
  const b = (label, fn) => { const e = document.createElement('button'); e.textContent = label; e.onclick = fn; panel.append(e); return e; };
  const sel = (name, values, value, fn) => { const e = document.createElement('select'); e.title = name; e.setAttribute('aria-label', name); values.forEach(([v,t]) => e.add(new Option(t,v))); e.value = value; e.onchange = () => fn(e.value); panel.append(e); return e; };
  const number = (name, value, fn) => { const label = document.createElement('label'); label.textContent = name; const e = document.createElement('input'); e.type = 'number'; e.value = value; e.step = .01; e.title = name; e.setAttribute('aria-label',name); e.onchange = () => { if (Number.isFinite(+e.value)) fn(+e.value); }; label.append(e); panel.append(label); return e; };
  b('■ Stop', atStop); b('◀ Reverso', () => atPlay(-1)); b('▶ Play', () => atPlay(1)); b('Ⅱ Pause', () => { AE.playing = false; atAudioStop(); aeRefreshTransport(); }); b('│◀ Key', () => aeJumpKey(-1)); b('Key ▶│', () => aeJumpKey(1));
  sel('Unidade de tempo', [['frames','Frames'],['seconds','Segundos'],['timecode','Timecode']], AT.units, v => { AT.units = v; T.dirty = true; });
  AT.readout = document.createElement('output'); root.append(AT.readout);
  sel('Snap', [['frames','Snap: frames'],['keys','Snap: keyframes'],['markers','Snap: marcadores'],['none','Sem snap']], AT.snap, v => AT.snap = v);
  number('Altura das tracks', AE_RH, v => { AE_RH = Math.max(16, Math.min(48, v)); T.dirty = true; });
  section('Intervalo e marcadores');
  AT.start = number('Início do intervalo (s)', 0, v => atSetRange(v, +AT.end.value)); AT.end = number('Fim do intervalo (s)', aeDur(), v => atSetRange(+AT.start.value, v));
  b('Selecionar intervalo', atSelectRange);
  b('Retime…', () => { const r = atMeta().range; const v = prompt('Nova duração do intervalo em segundos:', String(r[1] - r[0])); if (v !== null) atRetime(r[0], r[1], +v, AT.ripple); });
  b('Ripple ±…', () => { const v = prompt('Inserir segundos no cursor (negativo remove tempo):', '.2'); if (v !== null) atRippleInsert(+v); });
  const ripple = document.createElement('label'), ri = document.createElement('input'); ri.type = 'checkbox'; ri.onchange = () => AT.ripple = ri.checked; ripple.append(ri, document.createTextNode('Ripple no retime')); panel.append(ripple);
  b('+ Marcador', () => { if (!AE.doc) return; const name = prompt('Nome do marcador:','Marcador'); if (name) aeChange(() => atMeta(true).markers.push({t: AE.t, name: name.slice(0,80)})); });
  b('Editar marcador…', () => { if (!AE.doc || !atMeta().markers.length) return; const m = atMeta().markers.reduce((a,b) => Math.abs(a.t - AE.t) < Math.abs(b.t - AE.t) ? a : b); const name = prompt('Nome do marcador mais próximo (vazio exclui):', m.name); if (name !== null) aeChange(() => { if (name.trim()) m.name = name.slice(0,80); else atMeta(true).markers = atMeta().markers.filter(x => x !== m); }); });
  section('Tracks');
  AT.trackSelect = sel('Track', [], '', v => { AT.selected = v; atRefresh(); });
  for (const [k, name] of [['lock','Bloquear'],['mute','Silenciar'],['solo','Isolar']]) { const l = document.createElement('label'), e = document.createElement('input'); e.type = 'checkbox'; AT[k] = e; e.onchange = () => { if (!AE.doc || !AT.selected) return; aeChange(() => { const tracks = atMeta(true).tracks; tracks[AT.selected] = {...tracks[AT.selected], [k]: e.checked}; }); }; l.append(e, document.createTextNode(name)); panel.append(l); }
  b('Agrupar track…', () => { if (!AE.doc || !AT.selected) return; const id = AT.selected.split(':')[0], group = prompt('Nome do grupo (vazio restaura região corporal):', atTrack(id).group || ''); if (group !== null) aeChange(() => { const m = atMeta(true); m.tracks[id] = {...m.tracks[id], group: group.slice(0,60)}; }); });
  section('Áudio');
  const file = document.createElement('input'); file.type = 'file'; file.accept = 'audio/*'; file.title = 'Importar áudio de referência'; file.onchange = () => atAudioImport(file.files[0]); panel.append(file);
  AT.offset = number('Offset do áudio (s)',0,v => { if (atMeta().audio) aeChange(() => atMeta(true).audio.offset = Math.max(-120,Math.min(120,v))); });
  AT.volume = number('Volume do áudio (0–1)',.7,v => { if (atMeta().audio) aeChange(() => atMeta(true).audio.volume = Math.max(0,Math.min(1,v))); });
  b('Remover áudio', () => { if (AE.doc) aeChange(() => delete atMeta(true).audio); atAudioLoad(); });
  T.cv.addEventListener('pointerdown', e => { const r = T.cv.getBoundingClientRect(), x = e.clientX-r.left, y = e.clientY-r.top; if (e.altKey && y < AE_RULER && x > T.lw) { e.stopImmediatePropagation(); T.cv.setPointerCapture(e.pointerId); AT.rangeDrag = atSnap(aeXT(x)); } else if (y >= 39 && y < 69 && x > T.lw) { e.stopImmediatePropagation(); aeSetTime(Math.max(0,Math.min(aeDur(),aeXT(x)))); } }, true);
  T.cv.addEventListener('pointerup', e => { if (AT.rangeDrag !== null) { e.stopImmediatePropagation(); const r=T.cv.getBoundingClientRect(); atSetRange(AT.rangeDrag,atSnap(aeXT(e.clientX-r.left))); AT.rangeDrag=null; } }, true);
  T.cv.addEventListener('pointercancel', () => AT.rangeDrag=null);
  atRefresh();
}
