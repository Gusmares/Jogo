/* NEON COAST — Skins civis para a multidão (a lógica dos NPCs fica em npcs.js).
   O catálogo tem ~140 roupas (packs de skins). A rua usa um RODÍZIO: ~14 skins sorteadas ao iniciar e uma troca a cada ~25 s,
   para variar sem carregar tudo (cada skin tem malha + atlas). Policiais ficam fora (são das unidades). */
'use strict';
const PEDESTRIAN_SKINS = ['player_argentina', 'player_bbthin', 'player_emmet'];
const PED_POOL = 14;
let pedestrianTypes = [], pedCatalog = [];
/* registro de personagens (character-defs.js): aposentado nunca entra no rodízio; sem registro, todos valem. O sorteio respeita o peso do registro. */
const pedAllowed = s => typeof CharacterDefs === 'undefined' || CharacterDefs.allows(s.id, 'pedestre') && CharacterDefs.weight(s.id) > 0;
const pedPick = list => (typeof CharacterDefs !== 'undefined' ? CharacterDefs.pick(list) : list[Math.floor(Math.random() * list.length)]) || null;
function drawPedSkin() { const free = pedCatalog.filter(s => !pedestrianTypes.some(t => t.id === s.id)); return free.length ? pedPick(free) : null; }
const pedestriansReady = (async () => {
  if (!SceneRuntime.city) return pedestrianTypes;
  let cat = null; try { cat = await (await fetch('assets/catalog.json')).json(); } catch (e) { cat = null; }
  if (typeof characterDefsReady !== 'undefined') await characterDefsReady;           // registro de personagens: antes de sortear qualquer roupa
  pedCatalog = (cat && cat.skins ? cat.skins.filter(s => s.role !== 'policia') : []).concat(PEDESTRIAN_SKINS.map(id => ({ id, role: 'civil' }))).filter(pedAllowed);
  const first = []; while (first.length < 10 && first.length < pedCatalog.length) { const s = pedPick(pedCatalog.filter(x => !first.includes(x))); if (!s) break; first.push(s); }
  for (let k = 0; k < first.length; k += 4) {
    const res = await Promise.allSettled(first.slice(k, k + 4).map(s => loadSkin(s.id)));
    res.forEach((r, i) => { if (r.status === 'fulfilled') { r.value.role = first[k + i].role; pedestrianTypes.push(r.value); } else console.warn('Skin de pedestre:', r.reason); });
  }
  await ifpLoaded;
  if (!pedestrianTypes.length) console.warn('Nenhuma skin civil disponível para os pedestres.');
  setInterval(async () => {
    const s = drawPedSkin(); if (!s || !pedAllowed(s)) return;
    try { const t = await loadSkin(s.id); t.role = s.role; pedestrianTypes.push(t); if (pedestrianTypes.length > PED_POOL) pedestrianTypes.splice(Math.floor(Math.random() * (pedestrianTypes.length - 1)), 1); } catch (e) { pedCatalog = pedCatalog.filter(x => x !== s); }
  }, 25000);
  return pedestrianTypes;
})();
