/* Dados ajustáveis de gameplay. Compartilhado pelo editor e pela API para impedir campos sem efeito ou fora dos limites. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GameSettingsModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DEFAULTS = {
    version: 1,
    player: { walkSpeed: 4.8, sprintSpeed: 9, aimSpeed: 2.7, jumpSpeed: 7.5, defaultSkinId: 'player_emmet' },
    deliveries: { baseReward: 250, rewardPerSecond: 6, timeBuffer: 35, travelSpeed: 11 },
    police: { unitCountScale: 1, patrolInterval: 4, responseInterval: 2, pursuitSpeedScale: 1, searchRadiusScale: 1 },
    npcs: { walkerSpeedScale: 1, sceneSpeedScale: 1 }
  };
  const LIMITS = {
    player: { walkSpeed: [1, 12], sprintSpeed: [1, 18], aimSpeed: [0.5, 8], jumpSpeed: [1, 16] },
    deliveries: { baseReward: [0, 50000], rewardPerSecond: [0, 1000], timeBuffer: [0, 600], travelSpeed: [1, 80] },
    police: { unitCountScale: [0, 3], patrolInterval: [0.5, 60], responseInterval: [0.5, 60], pursuitSpeedScale: [0.25, 2.5], searchRadiusScale: [0.25, 3] },
    npcs: { walkerSpeedScale: [0.5, 2], sceneSpeedScale: [0.5, 2] }
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const freeze = value => { Object.values(value).forEach(item => { if (item && typeof item === 'object') freeze(item); }); return Object.freeze(value); };
  const EXPORTED_DEFAULTS = freeze(copy(DEFAULTS));
  function validate(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Configuração deve ser um objeto.' };
    if (value.version !== undefined && value.version !== 1) return { ok: false, error: 'Versão de configuração não suportada.' };
    const out = copy(DEFAULTS);
    for (const section of Object.keys(LIMITS)) {
      const src = value[section];
      if (src !== undefined && (!src || typeof src !== 'object' || Array.isArray(src))) return { ok: false, error: 'Seção inválida: ' + section + '.' };
      for (const [key, [min, max]] of Object.entries(LIMITS[section])) {
        if (!src || src[key] === undefined) continue;
        const n = src[key];
        if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) return { ok: false, error: section + '.' + key + ' deve ser um número entre ' + min + ' e ' + max + '.' };
        out[section][key] = n;
      }
    }
    if (value.player && value.player.defaultSkinId !== undefined) {
      const id = value.player.defaultSkinId;
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) return { ok: false, error: 'player.defaultSkinId deve ser um identificador de personagem válido.' };
      out.player.defaultSkinId = id;
    }
    return { ok: true, data: out };
  }
  return { DEFAULTS: EXPORTED_DEFAULTS, LIMITS, validate };
});
