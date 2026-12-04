/* NEON COAST — Character Dynamics V2, pacote P6 (fecha a divergência do P8a): PONTE JOGO <-> CHARACTER STUDIO (CharLive).
   O Studio/API do engine (engine/app/character-api.js + engine/tools/character-core.js) grava flags e overrides de junta/PD em data/character-config.json e mantém uma caixa de correio
   ao vivo (/__engine/character-live). Este módulo é o lado do JOGO:
     (a) INÍCIO: carrega data/character-config.json e aplica  -> flags por CharTrace.setFlag (só as que o CharTrace conhece) e overrides de junta/perfil PD por PhysRig
         (PhysRig.applyConfig se existir; senão muta PhysRig.JOINT_DEFS / PhysRig.PROFILES, as mesmas APIs públicas que o engine usa em rig.validate). Reversível: restore() volta aos padrões.
     (b) AO VIVO (só se o jogo roda com o engine/servidor: o primeiro GET /__engine/character-live precisa responder { ok:true, seq }): consulta a caixa a cada ~1,5 s (baixa frequência;
         pausa com a aba escondida), aplica flags e config novas e guarda os ALVOS DE IK DE TESTE; a cada ~1 s posta o snapshot do jogador real (CharTrace.inspect + frames + stats + flags).
     Sem servidor (offline, .exe, file://, 404): nenhuma requisição repetida, nenhum timer — silencioso e sem custo. No editor (window.NEON_EDITOR) não faz nada.

   CONTRATO PÚBLICO (global `CharLive`; em Node: require -> { CharLive, create }):
     CharLive.status()          -> { mode:'off'|'config'|'live', config:{ loaded, flags, joints, profiles }, polls, posts, failures, seq, ik:n }
     CharLive.ikTarget(chain)   -> { world, model, weight, space, hint } | null     (chain: lleg|rleg|larm|rarm — alvo de teste vindo do Studio; P3/P4 consomem se quiserem; ninguém é obrigado)
     CharLive.ikTargets()       -> { chain: alvo }       |  window.NEON_CHAR_IK_TEST aponta para o mesmo objeto (leitura)
     CharLive.applyConfig(cfg)  -> aplica { flags, rig:{joints,profiles} } agora (usado pelos testes)  |  CharLive.restore() desfaz overrides de rig  |  CharLive.stop()
   create(env) (testes): env = { fetch, trace, phys, setTimeout, clearTimeout, now, isHttp, configUrl, liveUrl, hidden:()=>bool, pollMs, postMs, maxFailures }. */
'use strict';
(function (root) {
  const clone = o => JSON.parse(JSON.stringify(o));
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);

  function create(env) {
    env = env || {};
    const trace = () => env.trace || root.CharTrace || null, phys = () => env.phys || root.PhysRig || null;
    const fetchFn = env.fetch || (typeof fetch === 'function' ? fetch.bind(root) : null);
    const setT = env.setTimeout || (typeof setTimeout === 'function' ? setTimeout.bind(root) : null), clearT = env.clearTimeout || (typeof clearTimeout === 'function' ? clearTimeout.bind(root) : null);
    const now = env.now || (() => Date.now());
    const hidden = env.hidden || (() => typeof document !== 'undefined' && document.hidden === true);
    const isHttp = env.isHttp !== undefined ? env.isHttp : (typeof location !== 'undefined' && /^https?:$/.test(location.protocol));
    const cfgUrl = env.configUrl || 'data/character-config.json', liveUrl = env.liveUrl || '__engine/character-live';
    const POLL = env.pollMs || 1500, POST = env.postMs || 1000, MAXF = env.maxFailures || 4;
    const S = { mode: 'off', cfg: { loaded: false, flags: 0, joints: 0, profiles: 0 }, polls: 0, posts: 0, failures: 0, seq: 0, stopped: false, ik: {}, restoreRig: null, timer: null, lastPost: 0, flagsApplied: {} };

    /* ---- aplicação de config ---- */
    function applyFlags(flags) {
      const tr = trace(); if (!tr || typeof tr.setFlag !== 'function' || !isObj(flags)) return 0;
      let cur; try { cur = tr.flags(); } catch (e) { return 0; } let n = 0;
      for (const k of Object.keys(flags)) { if (!(k in cur) || typeof flags[k] !== 'boolean' || cur[k] === flags[k]) continue; try { tr.setFlag(k, flags[k], { reason: 'char-live' }); n++; } catch (e) { /* flag desconhecida/recusada: ignora */ } }
      return n;
    }
    function applyRig(rig) {
      const P = phys(); if (!P || !isObj(rig)) return { joints: 0, profiles: 0 };
      if (S.restoreRig) { S.restoreRig(); S.restoreRig = null; }
      const joints = isObj(rig.joints) ? rig.joints : {}, profiles = isObj(rig.profiles) ? rig.profiles : {};
      if (!Object.keys(joints).length && !Object.keys(profiles).length) return { joints: 0, profiles: 0 };
      if (typeof P.applyConfig === 'function') { const r = P.applyConfig({ joints, profiles }); if (typeof r === 'function') S.restoreRig = r; return { joints: Object.keys(joints).length, profiles: Object.keys(profiles).length }; }
      const saved = []; let nj = 0, np = 0;
      for (const name of Object.keys(joints)) {
        const o = joints[name], j = (P.JOINT_DEFS || []).find(x => x.n === name); if (!j || !isObj(o)) continue; saved.push([j, clone(j)]); nj++;
        if (typeof o.str === 'number') j.str = o.str; if (typeof o.lo === 'number') j.lo = o.lo; if (typeof o.hi === 'number') j.hi = o.hi; if (isObj(o.lim)) j.lim = Object.assign({}, j.lim, clone(o.lim));
      }
      for (const pn of Object.keys(profiles)) {
        const p = P.PROFILES && P.PROFILES[pn], regs = profiles[pn]; if (!p || !isObj(regs)) continue; saved.push([p, clone(p)]); np++;
        for (const rg of Object.keys(regs)) if (isObj(p[rg]) && isObj(regs[rg])) Object.assign(p[rg], regs[rg]);
      }
      S.restoreRig = () => { for (const [obj, snap] of saved.reverse()) { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, snap); } };
      return { joints: nj, profiles: np };
    }
    function applyConfig(cfg) {
      if (!isObj(cfg) || !(isObj(cfg.flags) || isObj(cfg.rig))) return false;
      const f = applyFlags(cfg.flags), r = applyRig(cfg.rig);
      S.cfg = { loaded: true, flags: f || Object.keys(isObj(cfg.flags) ? cfg.flags : {}).length, joints: r.joints, profiles: r.profiles };
      return true;
    }
    function setIk(entry) {
      if (!entry || typeof entry.chain !== 'string') return;
      if (entry.clear) delete S.ik[entry.chain]; else S.ik[entry.chain] = { world: entry.world, model: entry.model, weight: entry.weight === undefined ? 1 : entry.weight, space: entry.space || 'world', hint: entry.hint || null };
    }

    /* ---- rede (silenciosa) ---- */
    const getJson = url => fetchFn(url, { cache: 'no-store' }).then(r => { if (!r || !r.ok) throw new Error('http'); return r.json(); });
    function loadConfig() {                                    // (a) início: arquivo de configuração (pode não existir: sem Studio nunca foi gravado)
      if (!fetchFn) return Promise.resolve(false);
      return getJson(cfgUrl).then(c => applyConfig(c), () => false).catch(() => false);
    }
    function snapshot() {
      const tr = trace(); if (!tr) return null; const s = { at: now(), entity: 'player', source: 'game' };
      try {
        const ins = tr.inspect('player'), last = ins && ins.last; s.inspect = ins; s.frames = tr.frames('player', 40); s.stats = tr.stats(); s.flags = tr.flags();
        s.rootOwner = last ? last.rootOwner : null; s.owner = s.rootOwner; s.controlMode = last ? last.controlMode : null; s.locomotionState = last ? last.locomotionState : null;
        const v = ins && ins.violations; s.lastError = v && v.length ? v[v.length - 1] : null;
        s.ik = Object.keys(S.ik); s.config = S.cfg;
      } catch (e) { return null; }
      return s;
    }
    function post() {
      const s = snapshot(); if (!s) return Promise.resolve();
      return fetchFn(liveUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ snapshot: s }) }).then(r => { if (r && r.ok) S.posts++; });
    }
    function applyPoll(j) {
      if (typeof j.seq === 'number') S.seq = Math.max(S.seq, j.seq);
      if (Array.isArray(j.entries)) for (const e of j.entries) { if (e.kind === 'config' && e.data) applyConfig({ flags: e.data.flags, rig: e.data.rig }); else if (e.kind === 'ik') setIk(e.data); }
      if (isObj(j.flags)) applyFlags(j.flags);
      if (isObj(j.ik)) { for (const k of Object.keys(S.ik)) if (!(k in j.ik)) delete S.ik[k]; for (const k of Object.keys(j.ik)) setIk(Object.assign({ chain: k }, j.ik[k])); }
    }
    function tick() {
      S.timer = null; if (S.stopped) return;
      if (hidden()) return schedule();
      S.polls++;
      getJson(liveUrl + '?after=' + S.seq).then(j => { if (!j || j.ok !== true || typeof j.seq !== 'number') throw new Error('bad'); S.failures = 0; S.mode = 'live'; applyPoll(j); if (now() - S.lastPost >= POST) { S.lastPost = now(); return post(); } })
        .catch(() => { S.failures++; }).then(() => { if (S.failures >= MAXF) { S.stopped = true; S.mode = S.cfg.loaded ? 'config' : 'off'; return; } schedule(); });
    }
    function schedule() { if (!S.stopped && setT && !S.timer) S.timer = setT(tick, POLL); }
    /* sonda inicial: UMA requisição; se não houver o engine por trás, nada mais acontece */
    function probe() {
      if (!fetchFn || !isHttp) return Promise.resolve(false);
      return getJson(liveUrl + '?after=0').then(j => { if (!j || j.ok !== true || typeof j.seq !== 'number') return false; S.mode = 'live'; applyPoll(j); S.lastPost = now(); post().catch(() => {}); schedule(); return true; }, () => false).catch(() => false);
    }
    function start() { return loadConfig().then(ok => { if (ok && S.mode === 'off') S.mode = 'config'; return probe(); }).catch(() => false); }
    function stop() { S.stopped = true; if (S.timer && clearT) clearT(S.timer); S.timer = null; }
    function restore() { if (S.restoreRig) { S.restoreRig(); S.restoreRig = null; } }
    const api = { start, stop, restore, applyConfig, snapshot, tick,
      status: () => ({ mode: S.mode, config: Object.assign({}, S.cfg), polls: S.polls, posts: S.posts, failures: S.failures, seq: S.seq, ik: Object.keys(S.ik).length }),
      ikTarget: c => S.ik[c] || null, ikTargets: () => S.ik };
    return api;
  }

  const CharLive = create();
  root.CharLive = CharLive;
  if (typeof module !== 'undefined' && module.exports) module.exports = { CharLive, create };
  if (typeof window !== 'undefined' && root === window) {
    window.NEON_CHAR_IK_TEST = CharLive.ikTargets();
    if (window.NEON_EDITOR !== true) setTimeout(() => { try { CharLive.start(); } catch (e) { /* silencioso */ } }, 0);
  }
})(typeof window !== 'undefined' ? window : globalThis);
