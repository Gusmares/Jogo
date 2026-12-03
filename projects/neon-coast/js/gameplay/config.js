/* NEON COAST — ajustes de gameplay salvos pelo Inspector da NEON ENGINE. */
'use strict';
const GAME_CONFIG_DEFAULTS = {
  player: { walkSpeed: 4.8, sprintSpeed: 9, aimSpeed: 2.7, jumpSpeed: 7.5, defaultSkinId: 'player_emmet' },
  deliveries: { baseReward: 250, rewardPerSecond: 6, timeBuffer: 35, travelSpeed: 11 },
  police: { unitCountScale: 1, patrolInterval: 4, responseInterval: 2, pursuitSpeedScale: 1, searchRadiusScale: 1 },
  npcs: { walkerSpeedScale: 1, sceneSpeedScale: 1 }
};
const GAME_CONFIG = { player: { ...GAME_CONFIG_DEFAULTS.player }, deliveries: { ...GAME_CONFIG_DEFAULTS.deliveries }, police: { ...GAME_CONFIG_DEFAULTS.police }, npcs: { ...GAME_CONFIG_DEFAULTS.npcs }, loaded: false };
window.NEON_GAME_CONFIG = GAME_CONFIG;
GAME_CONFIG.ready = fetch('data/gameplay-settings.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(data => {
  if (!data || data.version !== 1) return false;
  const ranges = {
    player: { walkSpeed: [1, 12], sprintSpeed: [1, 18], aimSpeed: [.5, 8], jumpSpeed: [1, 16] },
    deliveries: { baseReward: [0, 50000], rewardPerSecond: [0, 1000], timeBuffer: [0, 600], travelSpeed: [1, 80] },
    police: { unitCountScale: [0, 3], patrolInterval: [.5, 60], responseInterval: [.5, 60], pursuitSpeedScale: [.25, 2.5], searchRadiusScale: [.25, 3] },
    npcs: { walkerSpeedScale: [.5, 2], sceneSpeedScale: [.5, 2] }
  };
  for (const section of Object.keys(ranges)) for (const [key, [min, max]] of Object.entries(ranges[section])) {
    const value = data[section] && data[section][key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) GAME_CONFIG[section][key] = value;
  }
  if (data.player && typeof data.player.defaultSkinId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(data.player.defaultSkinId)) GAME_CONFIG.player.defaultSkinId = data.player.defaultSkinId;
  GAME_CONFIG.loaded = true;
  return true;
}).catch(error => { console.warn('Configuração de gameplay: usando valores padrão.', error); return false; });
