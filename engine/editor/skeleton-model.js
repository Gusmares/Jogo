/* Contrato compartilhado do rig editável (Node e scripts clássicos). */
(function (root) {
  'use strict';
  function validateSkeleton(d) {
    try {
      const fail = m => { throw new Error(m); }, arr = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
      if (!d || d.version !== 1 || !/^[a-zA-Z0-9_-]{1,80}$/.test(d.skin)) fail('Skin ou versão inválida');
      if (!Array.isArray(d.bones) || !d.bones.length || d.bones.length > 64) fail('O rig deve ter entre 1 e 64 ossos');
      const ids = new Set(), names = new Set(); let roots = 0;
      for (const b of d.bones) {
        if (!Number.isInteger(b.id) || b.id < 0 || b.id > 9999 || ids.has(b.id)) fail('ID de osso duplicado ou inválido');
        if (typeof b.name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(b.name) || names.has(b.name)) fail('Nome de osso duplicado ou inválido');
        if (b.parent === null) roots++; else if (!ids.has(b.parent)) fail('Pai deve existir antes do filho (ciclo ou ordem inválida)');
        if (!arr(b.pos, 3) || b.pos.some(x => Math.abs(x) > 20) || !arr(b.rot, 4) || Math.abs(Math.hypot(...b.rot) - 1) > .01 || !arr(b.scale, 3) || b.scale.some(x => x < .01 || x > 10)) fail('Transformação inválida: ' + b.name);
        if (!arr(b.inverse, 16) || !Number.isFinite(b.length) || b.length < .001 || b.length > 20) fail('Bind pose ou comprimento inválido');
        if (typeof b.collection !== 'string' || b.collection.length > 60) fail('Coleção inválida');
        if (!Array.isArray(b.limits) || b.limits.length !== 3 || b.limits.some(v => !arr(v, 2) || v[0] < -180 || v[1] > 180 || v[0] > v[1])) fail('Limites angulares inválidos');
        ids.add(b.id); names.add(b.name);
      }
      if (roots !== 1) fail('O esqueleto precisa de uma única raiz');
      for (const b of d.bones) if (b.target != null && (!ids.has(b.target) || b.target === b.id)) fail('Alvo virtual inválido');
      // Dependências virtuais também não podem formar ciclos.
      const byId = new Map(d.bones.map(b => [b.id, b]));
      const visiting = new Set(), complete = new Set();
      const visit = id => { if (complete.has(id)) return; if (visiting.has(id)) fail('Ciclo entre parentesco e alvo virtual'); visiting.add(id); const b = byId.get(id); for (const dep of [b.parent, b.target]) if (dep != null) visit(dep); visiting.delete(id); complete.add(id); };
      d.bones.forEach(b => visit(b.id));
      for (const b of d.bones) { const seen = new Set([b.id]); let p = b.target; while (p != null) { if (seen.has(p)) fail('Ciclo de ossos virtuais'); seen.add(p); p = byId.get(p).target; } }
      if (!Array.isArray(d.weights) || d.weights.length > 500000) fail('Pesos ausentes ou grandes demais');
      for (const row of d.weights) {
        if (!Array.isArray(row) || row.length < 1 || row.length > 4) fail('Cada vértice deve ter de 1 a 4 influências');
        let sum = 0; const seen = new Set();
        for (const p of row) { if (!arr(p, 2) || !ids.has(p[0]) || seen.has(p[0]) || p[1] < 0 || p[1] > 1) fail('Influência inválida'); sum += p[1]; seen.add(p[0]); }
        if (Math.abs(sum - 1) > .001) fail('Pesos devem somar 1');
      }
      if (!Array.isArray(d.sockets) || d.sockets.length > 128) fail('Lista de sockets inválida');
      const sockets = new Set();
      for (const s of d.sockets) { if (typeof s.name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(s.name) || sockets.has(s.name) || !ids.has(s.bone) || !arr(s.pos, 3) || !arr(s.rot, 3)) fail('Socket inválido'); sockets.add(s.name); }
      return { ok: true, data: JSON.parse(JSON.stringify(d)) };
    } catch (e) { return { ok: false, error: e.message }; }
  }
  if (typeof module !== 'undefined') module.exports = { validateSkeleton }; else root.validateSkeleton = validateSkeleton;
})(typeof globalThis !== 'undefined' ? globalThis : this);
