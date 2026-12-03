/* Metadados de edição compartilhados pelo editor e API. */
(function (root) {
  'use strict';
  function timelineValidate(value, duration) {
    if (!value) return undefined;
    const fail = m => { throw new Error('Timeline: ' + m); }, finite = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    const out = { markers: [], tracks: {}, range: [0, duration] };
    if (!Array.isArray(value.markers) || value.markers.length > 256) fail('marcadores inválidos');
    out.markers = value.markers.map(m => { if (!m || !finite(m.t, 0, duration) || typeof m.name !== 'string' || !m.name.trim() || m.name.length > 80) fail('marcador inválido'); return { t: m.t, name: m.name }; });
    if (!value.tracks || typeof value.tracks !== 'object' || Array.isArray(value.tracks) || Object.keys(value.tracks).length > 300) fail('tracks inválidas');
    for (const [id, t] of Object.entries(value.tracks)) {
      if (!/^(\d{1,4})(:(rot|pos|scale))?$/.test(id) || !t || typeof t !== 'object') fail('track inválida');
      if (t.group !== undefined && (typeof t.group !== 'string' || t.group.length > 60)) fail('grupo inválido');
      out.tracks[id] = { lock: !!t.lock, mute: !!t.mute, solo: !!t.solo, group: t.group || '' };
    }
    if (Array.isArray(value.range) && value.range.length === 2 && value.range.every(v => finite(v, 0, duration)) && value.range[0] <= value.range[1]) out.range = value.range.slice();
    else fail('intervalo inválido');
    if (value.audio) {
      const a = value.audio;
      if (!/^[a-f0-9]{64}\.audio$/.test(a.file) || typeof a.name !== 'string' || a.name.length > 160 || !finite(a.offset, -120, 120) || !finite(a.volume, 0, 1)) fail('áudio inválido');
      out.audio = { file: a.file, name: a.name, offset: a.offset, volume: a.volume };
    }
    return out;
  }
  if (typeof module !== 'undefined') module.exports = { timelineValidate }; else root.timelineValidate = timelineValidate;
})(globalThis);
