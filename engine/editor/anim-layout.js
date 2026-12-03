/* Espaço de trabalho de animação. Mantém os painéis e seus eventos no DOM original. */
'use strict';
(() => {
  const app = document.getElementById('edApp');
  const key = 'neon.animation.layouts.v1';
  const defaults = () => ({ left: 270, right: 320, height: 240, swapped: false, floating: {} });
  let state = defaults(), saved = {}, active = false;
  try { const data = JSON.parse(localStorage.getItem(key) || '{}'); saved = data.layouts || {}; } catch (_) { /* perfil indisponível */ }
  const panels = [['edLeft', 'Hierarquia e clipes'], ['edRight', 'Propriedades'], ['aeTime', 'Linha do tempo']];
  const make = (tag, cls, label) => { const e = document.createElement(tag); e.className = cls; if (label) e.textContent = label; return e; };
  const button = (label, fn, title) => { const e = make('button', '', label); e.type = 'button'; e.title = title || label; e.onclick = fn; return e; };
  const bar = make('div', 'al-controls');
  const select = make('select', ''); select.setAttribute('aria-label', 'Layouts de animação');
  function options() { select.replaceChildren(new Option('Layouts salvos…', '')); Object.keys(saved).sort().forEach(n => select.add(new Option(n, n))); }
  options();
  select.onchange = () => { if (!saved[select.value]) return; state = sanitize(saved[select.value]); apply(); };
  function sanitize(value) {
    const s = defaults(); if (!value || typeof value !== 'object') return s;
    for (const [k, lo, hi] of [['left', 210, 600], ['right', 250, 600], ['height', 150, 600]]) s[k] = Math.max(lo, Math.min(hi, Number(value[k]) || s[k]));
    s.swapped = !!value.swapped;
    for (const [id] of panels) { const p = value.floating && value.floating[id]; if (p && ['x', 'y', 'w', 'h'].every(k => Number.isFinite(p[k]))) s.floating[id] = { x: p.x, y: p.y, w: p.w, h: p.h }; }
    return s;
  }
  bar.append(make('span', '', 'Espaço de trabalho'), select,
    button('Salvar layout', () => {
      const name = prompt('Nome do layout:', select.value || 'Meu layout'); if (!name || !name.trim()) return;
      const n = name.trim().slice(0, 60); if (Object.hasOwn(saved, n) && !confirm('Substituir o layout “' + n + '”?')) return;
      capture(); Object.defineProperty(saved, n, { value: JSON.parse(JSON.stringify(state)), enumerable: true, writable: true, configurable: true });
      try { localStorage.setItem(key, JSON.stringify({ layouts: saved })); options(); select.value = n; edToast('Layout salvo neste computador.'); } catch (_) { edToast('Não foi possível guardar o layout neste computador.'); }
    }),
    button('Trocar lados', () => { state.swapped = !state.swapped; apply(); }),
    button('Restaurar padrão', () => { state = defaults(); select.value = ''; apply(); }));
  document.getElementById('edTop').append(bar);
  function capture() {
    const height = parseFloat(app.style.getPropertyValue('--ae-h')); if (Number.isFinite(height)) state.height = height;
    for (const [id] of panels) if (state.floating[id]) { const r = document.getElementById(id).getBoundingClientRect(); state.floating[id] = { x: r.x, y: r.y, w: r.width, h: r.height }; }
  }
  function apply() {
    app.classList.toggle('al-swapped', active && state.swapped);
    const available = Math.max(460, innerWidth - 340), factor = Math.min(1, available / (state.left + state.right));
    app.style.setProperty('--al-left', Math.round(state.left * factor) + 'px'); app.style.setProperty('--al-right', Math.round(state.right * factor) + 'px');
    app.style.setProperty('--ae-h', Math.min(state.height, innerHeight * .5) + 'px');
    for (const [id] of panels) {
      const p = document.getElementById(id), f = active && state.floating[id]; p.classList.toggle('al-floating', !!f);
      p.querySelector('.al-float-toggle').textContent = f ? 'Encaixar' : 'Destacar';
      for (const k of ['left', 'top', 'width', 'height']) p.style.removeProperty(k);
      if (f) {
        const w = Math.max(250, Math.min(f.w, innerWidth - 24)), h = Math.max(160, Math.min(f.h, innerHeight - 150));
        p.style.width = w + 'px'; p.style.height = h + 'px';
        p.style.left = Math.max(8, Math.min(f.x, innerWidth - w - 8)) + 'px'; p.style.top = Math.max(120, Math.min(f.y, innerHeight - h - 8)) + 'px';
      }
    }
    app.classList.toggle('al-timeline-floating', active && !!state.floating.aeTime);
    if (typeof aeResizeTl === 'function') requestAnimationFrame(aeResizeTl);
    dispatchEvent(new Event('resize'));
  }
  function drag(handle, start, move, end) {
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const data = start(e); if (!data) return; e.preventDefault(); e.stopPropagation(); handle.setPointerCapture(e.pointerId);
      const mv = ev => { ev.stopPropagation(); move(ev, data); };
      const up = () => { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); if (end) end(); };
      handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
    });
  }
  for (const [id, title] of panels) {
    const p = document.getElementById(id), head = make('div', 'al-panel-head');
    const toggle = button('Destacar', () => {
      capture(); if (state.floating[id]) delete state.floating[id]; else { const r = p.getBoundingClientRect(); state.floating[id] = { x: r.x, y: r.y, w: id === 'aeTime' ? 700 : 330, h: id === 'aeTime' ? 280 : 480 }; }
      apply();
    }); toggle.className = 'al-float-toggle';
    head.append(make('span', '', title), toggle); p.prepend(head);
    drag(head, e => { if (!state.floating[id]) return null; const r = p.getBoundingClientRect(); return { x: e.clientX, y: e.clientY, px: r.x, py: r.y }; }, (e, d) => {
      const f = state.floating[id]; f.x = d.px + e.clientX - d.x; f.y = d.py + e.clientY - d.y; apply();
    });
    if (id !== 'aeTime') {
      const grip = make('div', 'al-side-grip'); grip.tabIndex = 0; grip.role = 'separator'; grip.setAttribute('aria-label', 'Largura de ' + title); grip.setAttribute('aria-orientation', 'vertical'); p.append(grip);
      const prop = id === 'edLeft' ? 'left' : 'right';
      drag(grip, e => state.floating[id] ? null : { x: e.clientX, width: state[prop] }, (e, d) => { const sign = (id === 'edLeft' ? 1 : -1) * (state.swapped ? -1 : 1); state[prop] = Math.max(220, Math.min(600, d.width + sign * (e.clientX - d.x))); apply(); });
      grip.onkeydown = e => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; e.preventDefault(); state[prop] = Math.max(220, Math.min(600, state[prop] + (e.key === 'ArrowRight' ? 10 : -10))); apply(); };
    }
  }
  new MutationObserver(() => {
    const next = document.body.classList.contains('ed-ae'); if (next === active) return;
    if (active) capture(); active = next; apply();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  active = document.body.classList.contains('ed-ae'); apply();
  // O resize real da janela apenas limita painéis flutuantes; não dispara outro resize.
  let lastWidth = innerWidth, lastHeight = innerHeight;
  addEventListener('resize', () => { if (lastWidth === innerWidth && lastHeight === innerHeight) return; lastWidth = innerWidth; lastHeight = innerHeight; apply(); });
})();
