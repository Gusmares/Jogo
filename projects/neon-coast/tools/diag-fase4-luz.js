/* Diagnóstico rápido Fase 4 — conta postes/janelas na ilha.
   npx --no-install electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/diag-fase4-luz.js */
'use strict';
(async () => {
  if (typeof paused !== 'undefined' && paused) paused = false;
  if (typeof Env !== 'undefined' && Env && typeof Env.setHour === 'function') Env.setHour(22.2);
  if (typeof updateSky === 'function') for (let i = 0; i < 6; i++) updateSky(0.05);
  if (typeof StreetLights !== 'undefined' && camera) StreetLights.update(camera, 1);
  const S = typeof StreetLights !== 'undefined' ? StreetLights : null;
  let ativos = 0, ambar = 0, fria = 0;
  if (S && S.uniforms && S.uniforms.uLuzRuaP) {
    for (const v of S.uniforms.uLuzRuaP.value) {
      if (v.w > 1.5) { fria++; ativos++; }
      else if (v.w > 0.02) { ambar++; ativos++; }
    }
  }
  const out = {
    ok: !LEGACY_CITY && !!(S && S.on) && (S.fixas || []).length > 0,
    legacy: !!LEGACY_CITY,
    on: !!(S && S.on),
    fixas: S ? S.fixas.length : 0,
    tipos: S ? { ambar: S.fixas.filter(p => !p[3]).length, fria: S.fixas.filter(p => p[3]).length } : null,
    ilha: typeof STREET_LIGHTS_ILHA !== 'undefined' ? STREET_LIGHTS_ILHA : null,
    ativos, ambar, fria,
    nightF: typeof nightF !== 'undefined' ? nightF : null
  };
  console.log(JSON.stringify(out, null, 2));
  return out;
})();
