/* NEON — registro de subsistemas substituíveis (NeonSys) e carregador de WebAssembly (NeonWasm).
   Objetivo: cada sistema grande (física, navegação, LOD...) vira um adaptador com contrato fixo e um "legado" sempre disponível.
   Se o adaptador novo falhar (WASM não carrega, verificação reprova, exceção no init), o legado assume sozinho e o motivo fica registrado.
   Escolha por URL: ?<sistema>=<implementação> (ex.: ?fisica=jolt). Sem parâmetro vale o padrão registrado (hoje, sempre o legado).
   Núcleo puro (sem DOM/Three): roda em Node por vm. Contrato de uma implementação:
     { nome, init?: async () => void, verificar?: () => boolean|string, api: {...} }
   Uso:
     NeonSys.registrar('fisica', { legado: { api: {...} }, jolt: { init, verificar, api } }, { padrao: 'legado' });
     await NeonSys.iniciar();            // antes de startGame; nunca lança
     NeonSys.api('fisica')               // a API da implementação ativa
     NeonSys.estado('fisica')            // { pedido, ativo, motivo, ms } */
var NeonSys = (function () {
  'use strict';
  const agora = (typeof performance !== 'undefined' && performance.now) ? () => performance.now() : () => Date.now();
  const R = Object.create(null);   // nome -> { impls, padrao, estado }
  const log = [];
  const aviso = (m) => { log.push(m); try { if (typeof console !== 'undefined') console.warn('[NeonSys] ' + m); } catch (e) { /* sem console */ } };

  function pedidoUrl(sistema) {
    try { if (typeof location !== 'undefined') { const m = new RegExp('[?&]' + sistema + '=([\\w-]+)').exec(location.search || ''); if (m) return m[1]; } } catch (e) { /* sem location */ }
    return null;
  }

  const S = {
    version: 1,
    registrar(sistema, impls, opc) {
      opc = opc || {};
      if (!impls || !impls[opc.padrao || 'legado']) throw new Error('NeonSys.registrar(' + sistema + '): falta a implementação padrão "' + (opc.padrao || 'legado') + '"');
      R[sistema] = { impls, padrao: opc.padrao || 'legado', estado: { pedido: null, ativo: opc.padrao || 'legado', motivo: 'padrão (ainda não iniciado)', ms: 0 }, iniciado: false };
    },
    sistemas() { return Object.keys(R); },
    estado(sistema) { return R[sistema] ? Object.assign({}, R[sistema].estado) : null; },
    api(sistema) { const r = R[sistema]; if (!r) throw new Error('NeonSys: sistema desconhecido "' + sistema + '"'); return r.impls[r.estado.ativo].api; },
    log() { return log.slice(); },
    /* escolhe a implementação pedida; se ela falhar em qualquer etapa, cai no padrão. Nunca lança. */
    async iniciarSistema(sistema, pedido) {
      const r = R[sistema]; if (!r) return null;
      const t0 = agora(); const quer = pedido || pedidoUrl(sistema) || r.padrao;
      r.estado = { pedido: quer, ativo: r.padrao, motivo: 'padrão', ms: 0 };
      if (quer !== r.padrao) {
        const impl = r.impls[quer];
        if (!impl) aviso(sistema + ': implementação "' + quer + '" não existe; usando ' + r.padrao);
        else {
          try {
            if (typeof impl.init === 'function') await impl.init();
            const v = typeof impl.verificar === 'function' ? impl.verificar() : true;
            if (v === true || v === undefined) { r.estado.ativo = quer; r.estado.motivo = 'ok'; }
            else { r.estado.motivo = 'verificação reprovou: ' + v; aviso(sistema + ': ' + quer + ' reprovou na verificação (' + v + '); usando ' + r.padrao); }
          } catch (e) { r.estado.motivo = 'falhou: ' + (e && e.message || e); aviso(sistema + ': ' + quer + ' falhou (' + r.estado.motivo + '); usando ' + r.padrao); }
        }
      }
      r.estado.ms = agora() - t0; r.iniciado = true;
      return S.estado(sistema);
    },
    async iniciar() { const o = {}; for (const s of Object.keys(R)) o[s] = await S.iniciarSistema(s); return o; }
  };
  return S;
})();

var NeonWasm = (function () {
  'use strict';
  const W = {
    version: 1,
    suportado() { return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function'; },
    /* true só com COOP/COEP ativos (servidor do projeto e do editor já enviam): necessário para SharedArrayBuffer e Workers com memória compartilhada */
    isolado() { return (typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated === true) && typeof SharedArrayBuffer !== 'undefined'; },
    info() { return { wasm: W.suportado(), isolado: W.isolado(), threads: W.isolado() && typeof Atomics !== 'undefined' }; },
    /* fonte: URL (string) ou bytes (ArrayBuffer/Uint8Array). Rejeita com mensagem clara; o chamador (NeonSys.init) trata e cai no legado. */
    async carregar(fonte, importacoes) {
      if (!W.suportado()) throw new Error('WebAssembly indisponível');
      let bytes = fonte;
      if (typeof fonte === 'string') {
        const r = await fetch(fonte);
        if (!r.ok) throw new Error('falha ao baixar ' + fonte + ' (' + r.status + ')');
        if (typeof WebAssembly.instantiateStreaming === 'function' && /wasm/.test(r.headers.get('Content-Type') || '')) {
          try { return await WebAssembly.instantiateStreaming(r.clone(), importacoes || {}); } catch (e) { /* tipo MIME ou streaming falhou: cai no caminho por bytes */ }
        }
        bytes = await r.arrayBuffer();
      }
      return WebAssembly.instantiate(bytes, importacoes || {});
    },
    /* import() dinâmico funciona em script clássico (sem bundler); com prazo para não travar a inicialização */
    async importar(url, prazoMs) {
      const p = import(url);
      if (!prazoMs) return p;
      let t; const prazo = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('prazo estourado importando ' + url)), prazoMs); });
      try { return await Promise.race([p, prazo]); } finally { clearTimeout(t); }
    }
  };
  return W;
})();
if (typeof module !== 'undefined' && module.exports) module.exports = { NeonSys, NeonWasm };
