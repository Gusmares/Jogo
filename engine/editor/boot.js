/* NEON ENGINE — partida do editor.
   Lê o index.html do jogo, copia a marcação (escondida: alguns scripts procuram elementos do HUD) e carrega TODOS os scripts na mesma ordem,
   menos o laço do jogo (js/main.js). Assim o editor sempre mostra o mesmo mundo do jogo, mesmo quando entram scripts novos. Depois carrega o editor. */
'use strict';
window.NEON_EDITOR = true;
/* observeResize(el, fn): ResizeObserver cujo callback roda num requestAnimationFrame coalescido (evita "ResizeObserver loop completed with undelivered notifications").
   Retorna o observer (observe/unobserve/disconnect funcionam; disconnect também cancela o rAF pendente). */
window.observeResize = function (el, fn) {
  let raf = 0;
  const ro = new ResizeObserver(() => { if (raf) cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { raf = 0; fn(); }); });
  const dis = ro.disconnect.bind(ro);
  ro.disconnect = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; } dis(); };
  if (el) ro.observe(el);
  return ro;
};
(async () => {
  const msg = document.getElementById('edBootMsg'), bar = document.getElementById('edBootBar'), err = document.getElementById('edBootErr');
  const errors = [];
  addEventListener('error', e => { errors.push((e.filename || '').split('/').pop() + ': ' + e.message); err.textContent = errors.slice(-6).join('\n'); });
  try {
    let info = null; try { info = await (await fetch('__engine/project', { cache: 'no-store' })).json(); } catch (e) { /* sem servidor da engine */ }
    window.NEON_PROJECT_INFO = info && info.ok ? info : null;
    const entry = (info && info.manifest && info.manifest.entry) || 'index.html';
    msg.textContent = 'Abrindo o projeto ' + ((info && info.manifest && info.manifest.name) || '') + '…';
    const html = await (await fetch(entry, { cache: 'no-store' })).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const game = [...doc.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(s => !/(^|\/)js\/main\.js$/.test(s));
    doc.querySelectorAll('script').forEach(s => s.remove());
    const host = document.getElementById('gameDom'); host.innerHTML = doc.body.innerHTML;
    const cv = host.querySelector('#c'); document.getElementById('viewport').prepend(cv);
    const V = n => '/__ed/vendor/' + n + '.js';
    const own = [V('TransformControls'), V('fflate.min'), V('GLTFLoader'), V('FBXLoader'), V('OBJLoader'), V('MTLLoader'), V('ColladaLoader'), V('STLLoader'), V('PLYLoader'), V('TDSLoader'), V('TGALoader'), V('DDSLoader'), V('GLTFExporter'), V('OBJExporter'),
      '/__ed/engine.js', '/__ed/world-gen.js', '/__ed/terrain-tool.js', '/__ed/veg-brush.js', '/__ed/material-library.js', '/__ed/socket-tool.js', '/__ed/anim-editor.js', '/__ed/anim-viewport.js', '/__ed/skeleton-model.js', '/__ed/skeleton-editor.js', '/__ed/timeline-model.js', '/__ed/anim-timeline.js', '/__ed/keyframe-model.js', '/__ed/anim-keyframes.js', '/__ed/curve-model.js', '/__ed/anim-curves.js', '/__ed/pose-model.js', '/__ed/anim-poses.js', '/__ed/rig-core.js', '/__ed/anim-rig.js', '/__ed/clip-model.js', '/__ed/anim-clips.js', '/__ed/nla-core.js', '/__ed/anim-nla.js', '/__ed/retarget-core.js', '/__ed/anim-retarget.js', '/__ed/ui.js', '/__ed/water-body-tool.js', '/__ed/vehicle-inspector.js', '/__ed/vehicle-viewport.js', '/__ed/vehicle-panels.js', '/__ed/vehicle-workshop.js', '/__ed/vehicle-handling-panel.js', '/__ed/vehicle-audio-panel.js', '/__ed/vehicle-diagnostics.js', '/__ed/vehicle-testlab.js', '/__ed/vehicle-parts-panel.js', '/__ed/vehicle-studio.js', '/__ed/vehicle-registry.js', '/__ed/vehicle-registry-tools.js', '/__ed/vehicle-import-ui.js', '/__ed/char-lab.js', '/__ed/char-viewport.js', '/__ed/char-panels.js', '/__ed/char-studio.js', '/__ed/character-library.js', '/__ed/game-settings-model.js', '/__ed/gameplay-settings.js', '/__ed/game-logic-model.js', '/__ed/game-logic-editor.js', '/__ed/police-profile-model.js', '/__ed/police-profile-editor.js', '/__ed/runtime-inspector.js', '/__ed/road-validate.js','/__ed/script-editor.js', '/__ed/neon-panels.js', '/__ed/io3d.js'];
    const all = game.concat(own); let done = 0;
    await new Promise(resolve => {
      for (const src of all) {
        const s = document.createElement('script'); s.src = src; s.async = false;               // baixa em paralelo, executa em ordem
        s.onload = s.onerror = ev => { if (ev.type === 'error') errors.push('não carregou ' + src); done++; bar.style.width = (done / all.length * 100).toFixed(1) + '%';
          msg.textContent = done < game.length ? 'Montando o mundo… ' + src.split('/').pop() : 'Abrindo o editor…'; if (done === all.length) resolve(); };
        document.body.appendChild(s);
      }
    });
    if (typeof edStart !== 'function') throw new Error('editor não carregou');
    await edStart();
    const layoutScript = document.createElement('script'); layoutScript.src = '/__ed/anim-layout.js'; document.body.appendChild(layoutScript);
    document.getElementById('edBoot').remove();
  } catch (e) { msg.textContent = 'Falhou ao abrir o editor: ' + e.message; console.error(e); }
})();
