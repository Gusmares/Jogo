// Roda dentro do jogo (cópia do projeto com um registro de personagens que desativa/apaga parte deles). Ver test-character-library.js.
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([ifpLoaded, pedestriansReady, characterDefsReady, economyReady]);
  const retired = CharacterDefs.retiredIds(); check(retired.length > 10, 'registro não carregou no jogo: ' + retired.length);
  const R = new Set(retired);
  check(pedestrianTypes.length > 0 && pedestrianTypes.every(t => !R.has(t.id)), 'pedestre desativado no rodízio: ' + pedestrianTypes.filter(t => R.has(t.id)).map(t => t.id));
  for (let i = 0; i < 600; i++) { const s = drawPedSkin(); if (s) check(pedAllowed(s) && !R.has(s.id), 'sorteio devolveu desativado: ' + s.id); }
  check(pedCatalog.length > 5 && pedCatalog.every(s => !R.has(s.id)), 'catálogo de pedestres com desativado');
  paused = true; started = true; $('overlay').style.display = 'none';
  check(peds.length > 0, 'sem NPCs'); check(peds.every(n => !R.has(n.actor.type.id)), 'NPC desativado na rua: ' + peds.filter(n => R.has(n.actor.type.id)).map(n => n.actor.type.id));
  for (let i = 0; i < 40; i++) { const n = makeNpc({ x: player.x + 5, z: player.z + 5 }); check(!R.has(n.actor.type.id), 'makeNpc sorteou desativado'); removeNpc(n); }
  const base = PLAYER_SKINS.slice(0, 3);
  check(economy.skins.length > 0 && economy.skins.every(s => !R.has(s.id) || base.includes(s.id)), 'loja de roupas com desativado: ' + economy.skins.filter(s => R.has(s.id)).map(s => s.id));
  check(PLAYER_SKINS.slice(3).every(id => !R.has(id)), 'troca de roupa (O) com desativado');
  check(!R.has(economy.equipped) || base.includes(economy.equipped), 'jogador vestindo roupa desativada');
  for (const k of Object.keys(UNITS)) { const ids = unitSkins(k); check(ids.length >= 1 && (ids.every(id => !R.has(id)) || ids.length === 1), 'unidade ' + k + ' com fardamento desativado: ' + ids); }
  /* sem registro (offline): tudo volta */
  const saved = retired.slice(); CharacterDefs.set(null);
  check(CharacterDefs.retiredIds().length === 0 && saved.every(id => CharacterDefs.allows(id, 'pedestre')), 'fallback sem registro');
  return { ok: true, desativados: retired.length, pedestres: pedestrianTypes.length, npcs: peds.length, roupas: economy.skins.length };
})()
