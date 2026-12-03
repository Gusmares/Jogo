/* Cenários têm um ciclo de carregamento próprio. A troca libera o documento e seus recursos WebGL. */
'use strict';
const SceneRuntime = (() => {
  const params = new URLSearchParams(location.search);
  const profiles = {
    city: { name: 'Cidade', city: true },
    track: { name: 'Pista de testes', city: false },
    interior: { name: 'Interior de teste', city: false }
  };
  const id = window.NEON_EDITOR ? 'city' :
    (params.get('scene') === 'interior' || params.get('track') === 'interior') ? 'interior' :
      params.has('test') && params.has('track') && params.get('track') !== 'cidade' ? 'track' : 'city';
  const profile = profiles[id];
  const screen = () => document.getElementById('sceneLoading');
  let loading = !window.NEON_EDITOR;
  function show(name) {
    loading = true;
    const overlay = screen();
    overlay.querySelector('strong').textContent = name;
    overlay.hidden = false;
  }
  function finish() {
    loading = false;
    if (screen()) screen().hidden = true;
  }
  function go(sceneId, options = {}) {
    const target = profiles[sceneId];
    if (!target || window.NEON_EDITOR) return false;
    const url = new URL(location.href);
    url.searchParams.set('scene', sceneId);
    url.searchParams.set('test', options.spawn || '37,0.3,80,180');
    if (options.track || sceneId === 'track') url.searchParams.set('track', options.track || 'patio'); else url.searchParams.delete('track');
    if (options.car) url.searchParams.set('car', options.car); else url.searchParams.delete('car');
    show(target.name);
    requestAnimationFrame(() => requestAnimationFrame(() => location.assign(url.href)));
    return true;
  }
  if (loading) show(profile.name); else finish();
  return { id, city: profile.city, name: profile.name, show, finish, go, get loading() { return loading; } };
})();
