/* NEON COAST — registro de personagens no jogo (data/characters/index.json, mantido pela Biblioteca de personagens do NEON ENGINE).
   Lógica pura: roda no navegador e no Node. O registro guarda só as DECISÕES; quem não está nele continua ativo.
   Entrada: { status?: 'retired' | 'needs-fix', hidden?: true, uses?: ['pedestre'|'policial'|'jogador'|'ocupante'], weight?: 0..100 }
   Aposentado (status 'retired', "apagado" inclusive) nunca nasce: nem pedestre, nem motorista, nem roupa do jogador, nem policial.
   Sem o arquivo (offline, .exe sem data/, 404), vazio ou ilegível: nada muda — todos os personagens do catálogo ficam ativos. */
'use strict';
const CharacterDefs = (() => {
  const ID = /^[A-Za-z0-9_-]{1,100}$/;
  const USES = ['pedestre', 'policial', 'jogador', 'ocupante'];
  let entries = Object.create(null);
  const get = id => entries[id] || null;
  /* troca o registro; devolve os ids cuja decisão mudou (o jogo/editor descarta o que estiver em cache) */
  function set(index) {
    const next = Object.create(null);
    if (index && index.version === 1 && index.characters && typeof index.characters === 'object') {
      for (const [id, e] of Object.entries(index.characters)) if (ID.test(id) && e && typeof e === 'object' && !Array.isArray(e)) next[id] = e;
    }
    const changed = Object.keys(Object.assign({}, entries, next)).filter(id => JSON.stringify(entries[id]) !== JSON.stringify(next[id]));
    entries = next;
    return changed;
  }
  const retired = id => { const e = get(id); return !!e && (e.status === 'retired' || e.hidden === true); };
  const enabled = id => !retired(id);
  /* o personagem pode aparecer neste uso? Sem "uses" no registro vale o padrão do papel (quem chama já escolheu a lista certa) */
  const allows = (id, use) => { const e = get(id); return enabled(id) && !(e && Array.isArray(e.uses) && !e.uses.includes(use)); };
  const weight = id => { const e = get(id); return e && typeof e.weight === 'number' && e.weight >= 0 ? e.weight : 1; };
  /* filtra uma lista de ids ou de objetos ({ id }) para o uso: só entra quem está ativo e liberado nele */
  function usable(list, use) { return list.filter(item => allows(typeof item === 'string' ? item : item.id, use)); }
  /* sorteio ponderado pelo peso do registro; null = nenhum item com peso */
  function pick(list, random = Math.random) {
    const weights = list.map(item => weight(typeof item === 'string' ? item : item.id)), total = weights.reduce((s, w) => s + w, 0);
    if (!(total > 0)) return null;
    let n = random() * total;
    return list.find((item, i) => weights[i] > 0 && (n -= weights[i]) < 0) || list.find((item, i) => weights[i] > 0) || null;
  }
  /* ids ativos de uma unidade policial: se o registro aposentasse todos (edição à mão), mantém o primeiro, para a viatura não ficar sem policial */
  function unitSkins(ids) {
    const ok = ids.filter(id => allows(id, 'policial'));
    return ok.length ? ok : ids.slice(0, 1);
  }
  const retiredIds = () => Object.keys(entries).filter(retired);
  return { USES, set, get, retired, enabled, allows, weight, usable, pick, unitSkins, retiredIds };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CharacterDefs;

/* navegador: lê o registro uma vez (o editor relê com reloadCharacterDefs depois de uma decisão) */
const loadCharacterDefs = () => typeof fetch !== 'function' || typeof document === 'undefined' ? Promise.resolve([]) : fetch('data/characters/index.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : response.status === 404 ? { version: 1, characters: {} } : null)
  .then(data => data ? CharacterDefs.set(data) : [])
  .catch(error => { console.warn('Registro de personagens indisponível; todos ficam ativos.', error); return []; });
const characterDefsReady = loadCharacterDefs();
/* editor: relê o registro e tira do jogo (rodízio de pedestres) quem acabou de ser aposentado */
async function reloadCharacterDefs() {
  await characterDefsReady;
  const changed = await loadCharacterDefs();
  if (typeof pedestrianTypes !== 'undefined') for (let i = pedestrianTypes.length - 1; i >= 0; i--) if (!CharacterDefs.allows(pedestrianTypes[i].id, 'pedestre')) pedestrianTypes.splice(i, 1);
  if (typeof pedCatalog !== 'undefined') pedCatalog = pedCatalog.filter(s => CharacterDefs.allows(s.id, 'pedestre'));
  return changed;
}
