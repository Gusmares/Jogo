/* Perfis de velocidade das unidades policiais; valores consumidos ao criar novas viaturas. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PoliceProfileModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DEFAULTS = {
    version: 1,
    units: {
      rp: { cruiseMin: 11, cruiseMax: 14, chaseSpeed: 24 },
      rocam: { cruiseMin: 12, cruiseMax: 15, chaseSpeed: 27 },
      ft: { cruiseMin: 11, cruiseMax: 13, chaseSpeed: 25 },
      civil: { cruiseMin: 11, cruiseMax: 13, chaseSpeed: 24 },
      rota: { cruiseMin: 11, cruiseMax: 13, chaseSpeed: 26 },
      tor: { cruiseMin: 13, cruiseMax: 16, chaseSpeed: 26 },
      baep: { cruiseMin: 11, cruiseMax: 13, chaseSpeed: 25 },
      pmerj: { cruiseMin: 11, cruiseMax: 14, chaseSpeed: 24 },
      gtm: { cruiseMin: 12, cruiseMax: 15, chaseSpeed: 27 },
      bope: { cruiseMin: 10, cruiseMax: 12, chaseSpeed: 23 }
    }
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const SPEEDS = ['cruiseMin', 'cruiseMax', 'chaseSpeed'];
  function readSpeeds(src, defaults, label) {
    if (!src || typeof src !== 'object' || Array.isArray(src)) return { ok: false, error: 'Perfil inválido para ' + label + '.' };
    const data = {};
    for (const key of SPEEDS) {
      const n = src[key] === undefined ? defaults[key] : src[key];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 3 || n > 60) return { ok: false, error: label + '.' + key + ' deve ficar entre 3 e 60 m/s.' };
      data[key] = n;
    }
    if (data.cruiseMin > data.cruiseMax) return { ok: false, error: label + ': o mínimo de patrulha não pode superar o máximo.' };
    return { ok: true, data };
  }
  function validate(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return { ok: false, error: 'Perfil de polícia inválido ou versão não suportada.' };
    if (value.units !== undefined && (!value.units || typeof value.units !== 'object' || Array.isArray(value.units))) return { ok: false, error: 'A lista de unidades é inválida.' };
    const out = copy(DEFAULTS);
    for (const [id, src] of Object.entries(value.units || {})) {
      if (!Object.prototype.hasOwnProperty.call(DEFAULTS.units, id)) return { ok: false, error: 'Unidade desconhecida: ' + id + '.' };
      const base = readSpeeds(src, DEFAULTS.units[id], id);
      if (!base.ok) return base;
      if (src.useVariant !== undefined && typeof src.useVariant !== 'boolean') {
        return { ok: false, error: id + ': o estado de ativação da variante é inválido.' };
      }
      if (src.variant !== undefined) {
        const variant = readSpeeds(src.variant, {}, id + ' (variante)');
        if (!variant.ok) return variant;
        base.data.variant = variant.data;
      }
      if (src.useVariant === true) {
        if (!base.data.variant) return { ok: false, error: id + ': crie uma variante antes de ativá-la.' };
        base.data.useVariant = true;
      }
      out.units[id] = base.data;
    }
    return { ok: true, data: out };
  }
  return { DEFAULTS: Object.freeze(DEFAULTS), validate };
});
