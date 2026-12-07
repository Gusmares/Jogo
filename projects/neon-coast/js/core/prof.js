/* NEON — perfilador leve (substitui o Tracy, que é nativo). Zonas nomeadas, contadores e exportação Chrome Trace/Perfetto.
   Desligado por padrão: com Prof.on === false, begin/end/zona custam só uma checagem. Liga com ?prof=1 ou Prof.ligar().
   Núcleo puro (sem DOM/Three): roda em Node por vm. Uso:
     Prof.begin('fisica'); ...; Prof.end('fisica');   ou   const r = Prof.zona('ia', () => fazer());
     Prof.quadro();            chamar uma vez por quadro (mede o intervalo entre quadros)
     Prof.resumo()             { zonas:{nome:{n,total,media,p95,max}}, quadros:{n,media,p95,max} }
     Prof.exportarTrace()      JSON para chrome://tracing ou ui.perfetto.dev */
var Prof = (function () {
  'use strict';
  const agora = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
  const MAX_EVENTOS = 20000, MAX_AMOSTRAS = 2000;
  const S = { on: false, eventos: [], pilha: [], zonas: Object.create(null), contadores: Object.create(null),
    quadros: [], ultimoQuadro: 0, descartados: 0 };

  /* buffer circular: lista._i é a próxima posição a sobrescrever (evita shift O(n)) */
  function amostra(lista, v) { if (lista.length < MAX_AMOSTRAS) lista.push(v); else { const i = lista._i || 0; lista[i] = v; lista._i = (i + 1) % MAX_AMOSTRAS; } }
  function zona(nome) { return S.zonas[nome] || (S.zonas[nome] = { n: 0, total: 0, max: 0, amostras: [] }); }
  function pct(lista, p) { if (!lista.length) return 0; const a = lista.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; }

  const P = {
    version: 1,
    get on() { return S.on; },
    ligar() { S.on = true; S.ultimoQuadro = 0; return P; },
    desligar() { S.on = false; S.pilha.length = 0; return P; },
    limpar() { S.eventos.length = 0; S.pilha.length = 0; S.zonas = Object.create(null); S.contadores = Object.create(null); S.quadros.length = 0; S.ultimoQuadro = 0; S.descartados = 0; return P; },
    begin(nome) { if (!S.on) return; S.pilha.push([nome, agora()]); },
    end(nome) {
      if (!S.on) return;
      /* tolera end sem begin e zonas mal aninhadas: procura a mais recente com o nome */
      let i = S.pilha.length - 1; while (i >= 0 && S.pilha[i][0] !== nome) i--;
      if (i < 0) return;
      const t0 = S.pilha[i][1]; S.pilha.length = i;
      const dur = agora() - t0, z = zona(nome); z.n++; z.total += dur; if (dur > z.max) z.max = dur; amostra(z.amostras, dur);
      if (S.eventos.length < MAX_EVENTOS) S.eventos.push({ name: nome, ph: 'X', ts: t0 * 1000, dur: dur * 1000, pid: 1, tid: 1 });
      else S.descartados++;
    },
    zona(nome, fn) { if (!S.on) return fn(); P.begin(nome); try { return fn(); } finally { P.end(nome); } },
    contar(nome, v) { if (!S.on) return; S.contadores[nome] = (S.contadores[nome] || 0) + (v === undefined ? 1 : v); },
    quadro() {
      if (!S.on) return;
      const t = agora(); if (S.ultimoQuadro) amostra(S.quadros, t - S.ultimoQuadro); S.ultimoQuadro = t;
    },
    resumo() {
      const zonas = {};
      for (const k of Object.keys(S.zonas)) { const z = S.zonas[k]; zonas[k] = { n: z.n, total: z.total, media: z.n ? z.total / z.n : 0, p95: pct(z.amostras, 0.95), max: z.max }; }
      const q = S.quadros, soma = q.reduce((a, b) => a + b, 0);
      return { zonas, contadores: Object.assign({}, S.contadores), quadros: { n: q.length, media: q.length ? soma / q.length : 0, p95: pct(q, 0.95), p99: pct(q, 0.99), max: q.length ? Math.max.apply(null, q) : 0 }, descartados: S.descartados };
    },
    exportarTrace() { return JSON.stringify({ traceEvents: S.eventos, displayTimeUnit: 'ms', metadata: { origem: 'NEON Prof v1' } }); }
  };
  try { if (typeof location !== 'undefined' && /[?&]prof=1\b/.test(location.search || '')) P.ligar(); } catch (e) { /* sem location */ }
  return P;
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Prof;
