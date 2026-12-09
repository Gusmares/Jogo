/* NEON COAST — Character Dynamics, fase 2B: EQUILÍBRIO DINÂMICO E REAÇÕES (Balance).
   Núcleo PURO (arrays, sem THREE; funciona com `require` em Node: tools/test-balance.js) + integração com o rig físico (phys-rig.js) + cola com o jogo (NPCs e jogador).

   MODELO. O equilíbrio é decidido pelo estado FÍSICO, não por ângulo: centro de massa (CoM) e sua velocidade, e a base de apoio = polígono convexo dos pés EM CONTATO.
   Pêndulo invertido linear (LIPM): c'' = ω0²·(c − p), ω0 = √(g/h) (h = altura do CoM). p = centro de pressão, limitado ao polígono de apoio (reduzido por `ankleK`: o tornozelo
   não usa o pé inteiro). Capture point / XCoM:  ξ = c + v/ω0.  Critério único: ξ dentro do polígono => o tornozelo/quadril segura (estratégia do tornozelo); ξ fora => precisa de
   passo (ou apoio com a mão, ou queda). ξ' = ω0·(ξ − p): fora da base, ξ foge exponencialmente.
   PASSO DE RECUPERAÇÃO: com o pé de apoio fixo, ξ(T) = p + (ξ0 − p)·e^{ω0·T}; o pé que balança é posto em ξ(T) (+ folga), limitado pelo alcance da perna e sem cruzar o outro pé.
   Os dois pés são candidatos; vence o de maior margem de ξ no polígono resultante. Planeja até `maxSteps` passos (2–3); se nenhuma sequência captura ξ => perda de equilíbrio.
   APOIO: parede/carro ao alcance do braço, na direção da queda: a mão aplica força horizontal limitada (handForce·peso) = o CoP pode passar da base em handForce·handZ metros
   (extensão do polígono, Sugihara) — vale como um terceiro ponto de apoio, com hand IK no alvo.

   MÁQUINA DE ESTADOS (prioridade explícita, só sobe; as saídas são settled/recovered):
     stand(0) < absorb(1) < step(2) < support(3) < fall(4) < impact(5) < ground(6) < recover(7)
     stand    parado, ξ no centro.            absorb   empurrão pequeno: tronco/braços cedem (Partial, rigidez reduzida) e voltam; tornozelo segura, sem passo.
     step     passo(s) de recuperação (pé escolhido pelo capture point, executado por IK; 1–3).       support  mão na parede/carro (hand IK).
     fall     perdeu o equilíbrio: rig em Active (sem suporte da pelve, pernas fracas), braços de proteção para a frente/lado da queda, cabeça encolhida.
     impact   primeiro contato do corpo (mãos, tronco, pelve, cabeça) com o chão => rig Passive.   ground  ragdoll passivo até o repouso.   recover  levantar (rig Recovery).
   Integração com o rig: Balance.attach(rig, skel, opts) -> bc; bc.hit(J, ponto, corpo); bc.frame(dt, poseDaAnimação) -> pose final; bc.beginRecovery(); bc.recoverFrame().
   Passo fixo de 1/120 s com acumulador: mesmo resultado a 30/60/144 fps. */
'use strict';
(function (root) {
  const G = 9.81, H = 1 / 120, EPS = 1e-9;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const lazyPR = () => root.PhysRig || (typeof require === 'function' ? require('./phys-rig.js').PhysRig : null);
  const lazyIK = () => root.NeonIK || (typeof require === 'function' ? require('./foot-ik.js').NeonIK : null);

  /* ---------------------------------------------------------------- geometria 2D ([x,z]) */
  const add2 = (a, b) => [a[0] + b[0], a[1] + b[1]], sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]], mul2 = (a, k) => [a[0] * k, a[1] * k];
  const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1], len2 = a => Math.hypot(a[0], a[1]), cross2 = (a, b) => a[0] * b[1] - a[1] * b[0];
  const norm2 = (a, f) => { const l = len2(a); return l > 1e-9 ? [a[0] / l, a[1] / l] : (f ? f.slice() : [0, 0]); };
  /* envoltória convexa (Andrew), anti-horária; recebe e devolve [x,z] */
  function hull2(pts) {
    const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (P.length < 3) return P;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 1e-12) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 1e-12) up.pop(); up.push(p); }
    lo.pop(); up.pop(); return lo.concat(up);
  }
  const centroid2 = poly => { let x = 0, z = 0; for (const p of poly) { x += p[0]; z += p[1]; } return [x / poly.length, z / poly.length]; };
  const scalePoly = (poly, k) => { const c = centroid2(poly); return poly.map(p => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]); };
  function segPt(a, b, p) { const e = sub2(b, a), l2 = dot2(e, e), t = l2 > EPS ? clamp(dot2(sub2(p, a), e) / l2, 0, 1) : 0; return [a[0] + e[0] * t, a[1] + e[1] * t]; }
  /* distância com sinal ao polígono: > 0 dentro (até a aresta mais próxima), < 0 fora (distância ao polígono) */
  function signedDist(poly, p) {
    const n = poly.length; if (!n) return -1e9;
    if (n === 1) return -len2(sub2(p, poly[0]));
    let inside = n > 2, md = 1e9, mo = 1e9;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n], e = sub2(b, a), l = len2(e) || 1e-9, d = cross2(e, sub2(p, a)) / l;
      if (d < 0) inside = false; if (d < md) md = d;
      const q = segPt(a, b, p), dd = len2(sub2(p, q)); if (dd < mo) mo = dd;
    }
    return inside ? md : -mo;
  }
  function closest2(poly, p) {
    if (signedDist(poly, p) >= 0) return p.slice();
    let best = null, bd = 1e9; const n = poly.length;
    for (let i = 0; i < (n === 2 ? 1 : n); i++) { const q = segPt(poly[i], poly[(i + 1) % n], p), d = len2(sub2(p, q)); if (d < bd) { bd = d; best = q; } }
    return best || poly[0].slice();
  }

  /* ---------------------------------------------------------------- parâmetros */
  const DEFAULTS = {
    comH: 0.95,                                   // altura do CoM (m, escala 1)
    footBack: 0.07, footFront: 0.19, footHalfW: 0.05, stanceHalf: 0.09,   // pé: retângulo em torno do tornozelo (atrás, à frente, meia largura); meia distância entre tornozelos
    ankleK: 0.85, kb: 4.0,                         // fração do polígono que o tornozelo usa; ganho do controlador do capture point (1/s)
    stepTime: 0.30, stepHeight: 0.10, maxReach: 0.72, maxFoot: 1.0, minGap: 0.13, stepMargin: 0.05, crossPenalty: 0.5,
    maxSteps: 3, settleV: 0.12, settleX: 0.035, settleT: 0.3,
    handForce: 0.35, handZ: 1.1, handReach: 0.62, handClear: 0.30,   // apoio com a mão: força máx (x peso), altura da mão, alcance, folga do corpo à superfície
    fallTimeMax: 1.8, ankleH: 0.08, desperate: 0.7, nomMax: 0.03,
    supportMinT: 0.3, braceMinH: 0.8, enterMargin: 0.02, exitMargin: 0.03     // histerese do apoio: entra com margem >= enterMargin, só sai com >= exitMargin E depois de supportMinT s; superfície mais baixa que braceMinH (m) não serve de apoio
  };
  const PRIORITY = { stand: 0, absorb: 1, step: 2, support: 3, fall: 4, impact: 5, ground: 6, recover: 7 };
  /* CONTRATO HTML <-> código (plano character_dynamics_v2_lab.html, seção 9 "Equilíbrio, tropeço e reação" e seção 4 "autoridade"). Fonte única dos nomes: o HTML descreve 6 estados + recovery,
   o código tem 8 (impact separa "perdeu o equilíbrio" de "primeiro contato"; recover = get-up). `mode` = modo do rig físico (phys-rig); `trace` = vocabulário de CharTrace (controlMode do HTML).
   Histerese/tempo mínimo por estado: ver cfg (supportMinT, enterMargin/exitMargin, settleT) e as medições em tools/test-balance.js (seção H). */
const CONTRACT = {
  states: {
    stand:   { html: 'Stable',          mode: 'partial',  trace: 'Partial',  root: 'balance', desc: 'locomoção habitual; monitora contatos e previsão do CoM/ξ' },
    absorb:  { html: 'Perturbed',       mode: 'partial',  trace: 'Partial',  root: 'balance', desc: 'reação localizada: tronco/braços cedem (ganho da região reduzido), tornozelo segura' },
    step:    { html: 'Recovery step',   mode: 'partial',  trace: 'Partial',  root: 'balance', desc: 'passo(s) de recuperação (1–3) no pé escolhido pelo capture point' },
    support: { html: 'Brace',           mode: 'partial',  trace: 'Partial',  root: 'balance', desc: 'apoio de mão em superfície alcançável, alta o bastante e livre; força limitada, não trava o corpo' },
    fall:    { html: 'Falling',         mode: 'active',   trace: 'Active',   root: 'balance', desc: 'sem recuperação viável: rig Active (braços de proteção, cabeça encolhida), velocidades preservadas' },
    impact:  { html: 'Falling',         mode: 'passive',  trace: 'Passive',  root: 'balance', desc: 'primeiro contato do corpo com o chão (transferência para o ragdoll passivo)' },
    ground:  { html: 'Grounded ragdoll', mode: 'passive', trace: 'Passive',  root: 'ragdoll', desc: 'ragdoll passivo até o repouso' },
    recover: { html: 'Recovery',        mode: 'recovery', trace: 'Recovery', root: 'ragdoll', desc: 'levantar (get-up de frente/costas) com checagem de espaço' }
  },
  // transições permitidas (de -> para); queda só volta a "stand" pelo caminho impact > ground > recover > stand (finishRecovery). Tudo fora disto é bug.
  transitions: {
    stand: ['absorb'], absorb: ['stand', 'step', 'support', 'fall'], step: ['absorb', 'fall'], support: ['absorb', 'step', 'fall'],
    fall: ['impact'], impact: ['ground'], ground: ['recover'], recover: ['stand']
  },
  events: ['push', 'state', 'step', 'land', 'lift', 'support', 'release', 'fall', 'impact', 'rest', 'recover', 'recovered', 'settled'],
  params: ['comH', 'ankleK', 'kb', 'stepTime', 'maxSteps', 'handForce', 'handReach', 'supportMinT', 'braceMinH', 'enterMargin', 'exitMargin', 'settleT', 'fallTimeMax'],
  flag: 'balance'                                  // CharTrace.flag('balance') = false desliga as reações do jogo (npcHit/npcReact/playerHit retornam false)
};
const IMPACT_BODIES = new Set(['lforearm', 'rforearm', 'lupperarm', 'rupperarm', 'chest', 'abdomen', 'pelvis', 'head', 'lthigh', 'rthigh']);

  /* ---------------------------------------------------------------- controlador (puro) */
  class Ctl {
    /* o: { c:[x,z] CoM, v:[vx,vz], yaw (rad, frente = [sin,cos]), feet:[[x,y,z] esquerdo, direito] (tornozelos), planted:[bool,bool], scale, mass, ground:(x,z)=>y, cfg } */
    constructor(o) {
      const sc = o.scale || 1, cfg = Object.assign({}, DEFAULTS, o.cfg || {});
      for (const k of ['comH', 'footBack', 'footFront', 'footHalfW', 'stanceHalf', 'stepHeight', 'maxReach', 'maxFoot', 'minGap', 'stepMargin', 'handZ', 'handReach', 'handClear', 'ankleH', 'nomMax']) cfg[k] *= sc;
      this.cfg = cfg; this.scale = sc; this.mass = o.mass || 75; this.ground = o.ground || (() => 0);
      this.yaw = o.yaw || 0; this.fwd = [Math.sin(this.yaw), Math.cos(this.yaw)]; this.side = [Math.cos(this.yaw), -Math.sin(this.yaw)];
      this.c = (o.c || [0, 0]).slice(); this.v = (o.v || [0, 0]).slice(); this.om = Math.sqrt(G / cfg.comH);
      const fp = o.feet || [add2(this.c, mul2(this.side, cfg.stanceHalf)), sub2(this.c, mul2(this.side, cfg.stanceHalf))];
      this.feet = fp.map((p, i) => { const q = p.length === 3 ? p.slice() : [p[0], this.ground(p[0], p[1]) + cfg.ankleH, p[1]]; return { p: q, planted: !o.planted || o.planted[i] !== false, swing: null, lift: 0 }; });
      this.state = 'stand'; this.stateT = 0; this.t = 0; this.steps = 0; this.lastSw = -1; this.episode = { steps: 0, falls: 0, transitions: 0 }; this.acc = 0; this.transitions = 0; this.settleT = 0; this.events = []; this.surfaces = []; this.hand = null; this.swing = null; this.fall = null;
      this.cop = this.c.slice(); this.xi = this.c.slice(); this.margin = 1; this.rest = false; this.restT = 0; this.impactT = 0; this.control = 1; this.pushT = 99; this.pushMag = 0; this.lastPlan = null;
      this.nomOff = [0, 0]; const base = this._base(false); this.nomOff = clamp2(sub2(this.c, centroid2(base.full)), cfg.nomMax);
      this.out = { state: 'stand', mode: 'partial', c: this.c, v: this.v, xi: this.xi, margin: 1, ref: this.c, poly: base.shr, steps: 0, feet: this.feet, lean: [0, 0], leanAng: 0, absorb: 0, brace: 0, tuck: 0, fallDir: this.fwd.slice(), hands: null, control: 1 };
    }
    emit(type, data) { this.events.push(Object.assign({ type, t: this.t }, data || {})); }
    /* ---- geometria dos pés */
    xz(p) { return p.length === 3 ? [p[0], p[2]] : p; }
    corners2(p2) { const cf = this.cfg, f = this.fwd, s = this.side, out = []; for (const [a, b] of [[cf.footFront, cf.footHalfW], [cf.footFront, -cf.footHalfW], [-cf.footBack, -cf.footHalfW], [-cf.footBack, cf.footHalfW]]) out.push([p2[0] + f[0] * a + s[0] * b, p2[1] + f[1] * a + s[1] * b]); return out; }
    /* polígono de apoio: pés plantados (e, no passo, só o pé de apoio) — `useHand` soma a extensão do apoio da mão. Devolve { full, shr, ref } (ref = onde o CoM quer ficar) */
    _base(useHand, xi) {
      const pts = []; for (const f of this.feet) if (f.planted && !f.swing) for (const q of this.corners2([f.p[0], f.p[2]])) pts.push(q);
      if (!pts.length) for (const f of this.feet) for (const q of this.corners2([f.p[0], f.p[2]])) pts.push(q);       // sem contato nenhum: usa os pés (cai pelo critério)
      const full = hull2(pts); let shr = scalePoly(full, this.cfg.ankleK); const ref = add2(centroid2(shr), this.nomOff);      // ref: onde o CoM quer ficar (centro dos pés; a extensão da mão não o desloca)
      if (useHand && this.hand) shr = this._extend(shr);
      return { full, shr, ref };
    }
    /* a força horizontal da mão (limitada) desloca o CoP máximo em handForce·handZ na direção da superfície: polígono varrido (soma de Minkowski com o segmento) */
    _extend(shr, toward) { const t = mul2(toward || this.hand.toward, this.cfg.handForce * this.cfg.handZ); return hull2(shr.concat(shr.map(q => add2(q, t)))); }
    /* ---- entradas */
    /* empurrão: delta de velocidade do CoM (m/s, [x,z]) */
    push(dv) {
      if (this.state === 'fall' || this.state === 'impact' || this.state === 'ground' || this.state === 'recover') return false;
      if (this.state === 'stand') this.episode = { steps: 0, falls: 0, transitions: 0 };
      this.v[0] += dv[0]; this.v[1] += dv[1]; this.pushT = 0; this.pushMag = Math.max(this.pushMag * 0.5, len2(dv)); this.rest = false;
      if (PRIORITY[this.state] < PRIORITY.absorb) this._enter('absorb');
      this.emit('push', { dv: dv.slice() }); return true;
    }
    impulse(J, mass) { return this.push([J[0] / (mass || this.mass), J[2] / (mass || this.mass)]); }     // J em N·s (x,y,z)
    setSurfaces(list) { this.surfaces = list || []; }
    setFootContact(i, planted) { const f = this.feet[i]; if (!f || f.swing) return; if (f.planted && !planted) this.emit('lift', { foot: i }); f.planted = !!planted; }
    xcom(extra) { const e = extra || [0, 0]; return [this.c[0] + e[0] + this.v[0] / this.om, this.c[1] + e[1] + this.v[1] / this.om]; }
    /* margem de estabilidade: distância de ξ ao polígono de apoio reduzido (> 0 dentro) */
    stability() { const b = this._base(this.state === 'support', null), xi = this.xcom(); return { xi, margin: signedDist(b.shr, xi), full: signedDist(b.full, xi), poly: b.shr, ref: b.ref }; }
    _enter(s) {
      if (s === this.state) return; if (PRIORITY[this.state] >= PRIORITY.fall && PRIORITY[s] < PRIORITY[this.state]) return;      // da queda para baixo só pelo caminho impact > ground > recover
      const was = this.state; this.state = s; this.stateT = 0; this.episode.transitions = (this.episode.transitions || 0) + 1; this.transitions = (this.transitions || 0) + 1;
      if (s === 'stand' || s === 'absorb') this.settleT = 0;
      this.emit('state', { from: was, to: s });
    }
    _can(s) { return PRIORITY[s] >= PRIORITY[this.state]; }

    /* ---- passo candidato / plano (funções puras sobre um estado virtual) */
    _cand(c, v, feet2, sw, T) {
      const cf = this.cfg, om = this.om, st = 1 - sw, xi = [c[0] + v[0] / om, c[1] + v[1] / om];
      const sp = scalePoly(hull2(this.corners2(feet2[st])), cf.ankleK), pS = closest2(sp, xi);
      const e = Math.exp(om * T), ch = (e + 1 / e) / 2, sh = (e - 1 / e) / 2, d = sub2(c, pS);
      const cT = [pS[0] + d[0] * ch + v[0] / om * sh, pS[1] + d[1] * ch + v[1] / om * sh], vT = [d[0] * om * sh + v[0] * ch, d[1] * om * sh + v[1] * ch];
      const xiT = [cT[0] + vT[0] / om, cT[1] + vT[1] / om], dir = norm2(sub2(xiT, pS), this.fwd);
      let tgt = [xiT[0] + dir[0] * cf.stepMargin, xiT[1] + dir[1] * cf.stepMargin], short = false, crossed = false;
      let dv = sub2(tgt, cT), dl = len2(dv); if (dl > cf.maxReach) { tgt = [cT[0] + dv[0] * cf.maxReach / dl, cT[1] + dv[1] * cf.maxReach / dl]; short = true; }
      dv = sub2(tgt, feet2[st]); dl = len2(dv); if (dl > cf.maxFoot) { tgt = [feet2[st][0] + dv[0] * cf.maxFoot / dl, feet2[st][1] + dv[1] * cf.maxFoot / dl]; short = true; }
      const sg = sw === 0 ? 1 : -1, rel = sub2(tgt, feet2[st]), lat = dot2(rel, this.side) * sg, lon = Math.abs(dot2(rel, this.fwd));
      if (lat < cf.minGap && lon < cf.footFront + cf.footBack + 0.04 * this.scale) { tgt = add2(tgt, mul2(this.side, (cf.minGap - lat) * sg)); crossed = true; }   // não pisa no outro pé: afasta para o lado do pé que balança
      const poly = scalePoly(hull2(this.corners2(feet2[st]).concat(this.corners2(tgt))), cf.ankleK), margin = signedDist(poly, xiT);
      const travel = len2(sub2(tgt, feet2[sw]));
      return { sw, st, tgt, cT, vT, xiT, margin, short, crossed, T, cost: -margin + (short ? 0.15 : 0) + (crossed ? cf.crossPenalty : 0) + 0.1 * travel };
    }
    /* sequência de até n passos a partir do estado (c, v, feet2). ok = algum pouso deixa ξ dentro do polígono reduzido dos dois pés */
    _plan(c, v, feet2, n, T, last) {
      const seq = [], ff = [feet2[0].slice(), feet2[1].slice()]; let cc = c.slice(), vv = v.slice(), lastSw = last === undefined ? -1 : last, margin = -1;
      for (let i = 0; i < n; i++) {
        let best = null;
        for (const sw of [0, 1]) { if (i === 0 && this._forcedSwing !== undefined && this._forcedSwing !== sw) continue; const k = this._cand(cc, vv, ff, sw, T); k.cost += sw === lastSw ? 0.12 : 0; if (!best || k.cost < best.cost) best = k; }
        if (!best) break; seq.push(best); ff[best.sw] = best.tgt; cc = best.cT; vv = best.vT; lastSw = best.sw;
        const poly = scalePoly(hull2(this.corners2(ff[0]).concat(this.corners2(ff[1]))), this.cfg.ankleK), xi = [cc[0] + vv[0] / this.om, cc[1] + vv[1] / this.om]; margin = signedDist(poly, xi);
        if (margin >= 0) return { ok: true, seq, margin };
      }
      return { ok: false, seq, margin };
    }
    _startStep(k, desperate) {
      const f = this.feet[k.sw]; f.swing = { from: [f.p[0], f.p[2]], to: k.tgt.slice(), t: 0, T: k.T }; f.planted = false; this.swing = { foot: k.sw, desperate: !!desperate };
      this.steps++; this.episode.steps++; this._enter('step'); this.emit('step', { foot: k.sw, to: k.tgt.slice(), n: this.steps, desperate: !!desperate });
    }
    _land(i) {
      const f = this.feet[i], sw = f.swing; f.p[0] = sw.to[0]; f.p[2] = sw.to[1]; f.p[1] = this.ground(f.p[0], f.p[2]) + this.cfg.ankleH; f.lift = 0; f.swing = null; f.planted = true; this.swing = null;
      this.emit('land', { foot: i, at: sw.to.slice(), n: this.steps });
    }
    /* ξ saiu do polígono: apoio na superfície > passo(s) > passo desesperado (depois cai) > queda */
    _decide(xi) {
      const cf = this.cfg, b = this._base(false);
      if (this.surfaces.length && !this.hand) {
        const dirF = norm2(sub2(xi, b.ref), this.fwd); let best = null;
        for (const s of this.surfaces) {
          if (s.clear === false || (s.h !== undefined && s.h < cf.braceMinH)) continue;       // ocupada/baixa demais (meio-fio): não serve de apoio
          const toward = mul2(s.n, -1), d = dot2(sub2(this.c, s.p), s.n); if (d > cf.handReach || d < -0.1) continue;
          if (dot2(dirF, toward) < 0.45) continue;
          const m = signedDist(this._extend(b.shr, toward), xi);
          if (m >= cf.enterMargin && (!best || m > best.m)) best = { s, toward, m };
        }
        if (best) { this.hand = { surf: best.s, toward: best.toward, t: 0 }; this._enter('support'); this.emit('support', { surface: best.s, margin: best.m }); return true; }
      }
      const feet2 = this.feet.map(f => [f.p[0], f.p[2]]), left = cf.maxSteps - this.steps;
      this._forcedSwing = !this.feet[0].planted ? 0 : !this.feet[1].planted ? 1 : undefined;      // um pé no ar já é o que dá o passo
      const plan = left > 0 ? this._plan(this.c, this.v, feet2, left, cf.stepTime, this.lastSw) : { ok: false, seq: [] };
      this._forcedSwing = undefined; this.lastPlan = plan;
      if (plan.ok) { this._startStep(plan.seq[0], false); return true; }
      if (plan.seq.length && this.steps < cf.maxSteps && this._distOut(xi, b) < cf.desperate && !this.feet.some(f => f.swing)) { this._startStep(plan.seq[0], true); return true; }   // tropeça: dá o que consegue e cai no pouso
      this._beginFall(xi, b); return false;
    }
    _distOut(xi, b) { return -signedDist(b.shr, xi); }
    _beginFall(xi, b) {
      if (!this._can('fall')) return; b = b || this._base(false);
      let dir = norm2(sub2(xi, b.ref), [0, 0]); if (len2(dir) < 0.2) dir = norm2(this.v, this.fwd);
      this.fall = { dir, t: 0, speed: len2(this.v), xi: xi.slice() }; this.hand = null; this._enter('fall'); this.emit('fall', { dir: dir.slice(), xi: xi.slice(), speed: this.fall.speed, margin: signedDist(b.shr, xi) });
    }
    /* ---- passo fixo */
    update(dt, sense) {
      this.events.length = 0; this.acc += Math.min(dt, 0.1); let n = 0;
      while (this.acc >= H - 1e-9 && n < 24) { this._fixed(H, sense || {}); this.acc -= H; n++; }
      this._out(); return this.out;
    }
    _fixed(h, sense) {
      const cf = this.cfg, om = this.om, st = this.state; this.t += h; this.stateT += h; this.pushT += h;
      if (st === 'fall' || st === 'impact' || st === 'ground' || st === 'recover') { this._post(h, sense); return; }
      // pé que balança
      if (this.swing) {
        const f = this.feet[this.swing.foot], sw = f.swing; sw.t += h;
        if (sw.t < 0.6 * sw.T) {                                       // refina o alvo com o tempo que falta (malha fechada)
          const feet2 = this.feet.map(q => [q.p[0], q.p[2]]); feet2[this.swing.foot] = sw.from;
          const k = this._cand(this.c, this.v, feet2, this.swing.foot, Math.max(sw.T - sw.t, 0.06)); sw.to[0] += (k.tgt[0] - sw.to[0]) * 0.15; sw.to[1] += (k.tgt[1] - sw.to[1]) * 0.15;
        }
        const u = sm(sw.t / sw.T); f.p[0] = sw.from[0] + (sw.to[0] - sw.from[0]) * u; f.p[2] = sw.from[1] + (sw.to[1] - sw.from[1]) * u;
        f.lift = Math.sin(Math.PI * clamp(sw.t / sw.T, 0, 1)) * cf.stepHeight; f.p[1] = this.ground(f.p[0], f.p[2]) + cf.ankleH + f.lift;
      }
      // dinâmica: CoP limitado ao polígono de apoio
      const xi = this.xcom(), b = this._base(st === 'support', xi); this.xi = xi;
      const K = 1 + cf.kb / om, pd = add2(b.ref, mul2(sub2(xi, b.ref), K)), p = closest2(b.shr, pd); this.cop = p;
      const ax = om * om * (this.c[0] - p[0]), az = om * om * (this.c[1] - p[1]);
      this.v[0] += ax * h; this.v[1] += az * h; this.c[0] += this.v[0] * h; this.c[1] += this.v[1] * h;
      if (this.hand) {                                                   // a superfície não deixa o corpo atravessar: tira a velocidade contra ela
        const s = this.hand.surf, d = dot2(sub2(this.c, s.p), s.n);
        if (d < cf.handClear) { this.c[0] += s.n[0] * (cf.handClear - d); this.c[1] += s.n[1] * (cf.handClear - d); const vn = dot2(this.v, s.n); if (vn < 0) { this.v[0] -= s.n[0] * vn; this.v[1] -= s.n[1] * vn; } }
        this.hand.t += h;
      }
      const xi2 = this.xcom(), margin = signedDist(b.shr, xi2); this.margin = margin; this.xi = xi2;
      // pouso
      if (this.swing && this.feet[this.swing.foot].swing.t >= this.feet[this.swing.foot].swing.T) {
        const i = this.swing.foot, desp = this.swing.desperate; this._land(i);
        if (desp) { this._beginFall(this.xcom(), null); return; }
        this._enter('absorb'); this.lastSw = i;
      }
      if (this.state === 'step') return;
      // estável ou não
      const bb = this._base(false), mFeet = signedDist(bb.shr, xi2);
      if (this.state === 'support') {
        if (mFeet >= cf.exitMargin && len2(this.v) < 0.5 && (!this.hand || this.hand.t >= cf.supportMinT)) { this.hand = null; this._enter('absorb'); this.emit('release', { margin: mFeet }); }
        else if (margin < 0) { const hs = this.hand; this.hand = null; this._enter('absorb'); this._decide(xi2); if (this.state === 'absorb' && hs) this.emit('release', {}); }
        else if (this.hand && this.hand.t > 4) { this.hand = null; this._enter('absorb'); }
        return;
      }
      if (mFeet < 0) { this._decide(xi2); return; }
      // dentro da base: segura. Assentou quando CoM parado perto do centro
      const off = len2(sub2(this.c, bb.ref)) + len2(this.v) * 0.2;
      if (len2(this.v) < cf.settleV && off < cf.settleX) { this.settleT += h; if (this.settleT >= cf.settleT && (this.state === 'absorb' || this.pushMag > 0)) { this.pushMag = 0; this.steps = 0; if (this.state !== 'stand') this._enter('stand'); this.emit('settled', { steps: this.steps }); } } else this.settleT = 0;
    }
    /* queda, impacto, chão: o rig manda; aqui só se detecta o fim de cada fase */
    _post(h, sense) {
      const st = this.state, cf = this.cfg;
      if (sense.com) { this.c[0] = sense.com.p[0]; this.c[1] = sense.com.p[2]; this.v[0] = sense.com.v[0]; this.v[1] = sense.com.v[2]; }
      if (st === 'fall') {
        this.fall.t += h; let hit = null;
        if (sense.contacts) for (const k of sense.contacts) if (IMPACT_BODIES.has(k.body) && k.kind !== 'foot') { hit = k; break; }
        if (hit || this.fall.t > cf.fallTimeMax) { this.impactT = 0; this._enter('impact'); this.emit('impact', { body: hit ? hit.body : null, speed: sense.speed || 0, t: this.fall.t }); }
      } else if (st === 'impact') {
        this.impactT += h; if (this.impactT >= 0.02) this._enter('ground');
      } else if (st === 'ground') {
        const slow = sense.speed !== undefined ? sense.speed < 0.2 : false;
        if (sense.asleep || (slow && this.stateT > 0.8)) this.restT += h; else this.restT = 0;
        if (!this.rest && (sense.asleep || this.restT > 0.45 || this.stateT > 9)) { this.rest = true; this.emit('rest', {}); }
      }
    }
    /* o chamador (rig no chão em repouso) pede para levantar: devolve 'front' (de bruços) ou 'back' (de costas) */
    beginRecovery(facing) { if (this.state !== 'ground') return false; this.facing = facing || 'back'; this._enter('recover'); this.emit('recover', { facing: this.facing }); return true; }
    finishRecovery(c, feet) {            // de pé de novo: volta a ser o controlador de um personagem parado
      if (c) { this.c[0] = c[0]; this.c[1] = c[1]; } this.v[0] = this.v[1] = 0; this.fall = null; this.hand = null; this.swing = null; this.steps = 0; this.rest = false; this.pushMag = 0; this.pushT = 99;
      if (feet) for (let i = 0; i < 2; i++) { this.feet[i].p = feet[i].slice(); this.feet[i].planted = true; this.feet[i].swing = null; this.feet[i].lift = 0; }
      this.state = 'stand'; this.stateT = 0; this.emit('recovered', {});
    }
    /* ---- saída para o chamador (reaproveita objetos) */
    _out() {
      const o = this.out, st = this.state, cf = this.cfg, b = this._base(st === 'support', this.xi), xi = this.xcom(), ref = b.ref;
      o.state = st; o.c = this.c; o.v = this.v; o.xi = xi; o.margin = signedDist(b.shr, xi); o.ref = ref; o.poly = b.shr; o.steps = this.steps; o.feet = this.feet; o.cop = this.cop;
      o.mode = st === 'fall' ? 'active' : (st === 'impact' || st === 'ground') ? 'passive' : st === 'recover' ? 'recovery' : 'partial';
      const dx = sub2(xi, ref), dl = len2(dx); o.leanAng = (st === 'fall' || o.mode === 'passive' || st === 'recover') ? 0 : clamp(Math.atan2(dl, cf.comH) * 0.8, 0, 0.35); o.lean = dl > 1e-5 ? [dx[0] / dl, dx[1] / dl] : [0, 0];
      o.absorb = (st === 'stand') ? 0 : clamp(dl / (0.18 * this.scale) + (this.pushT < 0.35 ? (1 - this.pushT / 0.35) * clamp(this.pushMag / 0.8, 0, 1) : 0), 0, 1);
      o.fallDir = this.fall ? this.fall.dir : this.fwd; o.brace = st === 'fall' ? sm(this.fall.t / 0.18) : (st === 'impact' || st === 'ground') ? 1 : 0; o.tuck = o.brace;
      o.hands = (this.hand && st === 'support') ? this._handTargets() : null;
      o.control = st === 'stand' ? 1 : st === 'absorb' ? 1 - 0.5 * o.absorb : st === 'step' ? 0.25 : st === 'support' ? 0.2 : 0;
      return o;
    }
    _handTargets() {
      const s = this.hand.surf, cf = this.cfg, gy = this.ground(s.p[0], s.p[1]), y = gy + cf.handZ, tan = [-s.n[1], s.n[0]], sd = dot2(sub2(s.p, this.c), this.side);
      const mk = (side, off) => ({ side, target: [s.p[0] + tan[0] * off + s.n[0] * 0.03, y, s.p[1] + tan[1] * off + s.n[1] * 0.03] });
      return Math.abs(sd) < 0.12 * this.scale ? [mk('l', 0.14 * this.scale), mk('r', -0.14 * this.scale)] : [mk(sd > 0 ? 'l' : 'r', 0)];
    }
  }
  function clamp2(a, m) { const l = len2(a); return l > m ? [a[0] * m / l, a[1] * m / l] : a; }

  /* ---------------------------------------------------------------- poses (puro: { osso: {p:[x,y,z], q:[x,y,z,w]} } em mundo) */
  const V3 = { sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], len: a => Math.hypot(a[0], a[1], a[2]) };
  const unit3 = a => { const l = V3.len(a); return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  /* IK de 2 ossos por pose: gira o osso do topo e o do meio, move a ponta ao alvo (peso w). keepTip: mantém a orientação da ponta (pé) */
  function ikChain(pose, names, target, pole, w, keepTip) {
    const PR = lazyPR(), M = PR.math, IK = lazyIK(), A = pose[names[0]], B = pose[names[1]], C = pose[names[2]]; if (!A || !B || !C || w <= 1e-4) return null;
    const tgt = [C.p[0] + (target[0] - C.p[0]) * w, C.p[1] + (target[1] - C.p[1]) * w, C.p[2] + (target[2] - C.p[2]) * w];
    const L1 = V3.len(V3.sub(B.p, A.p)), L2 = V3.len(V3.sub(C.p, B.p)), r = IK.twoBone(A.p, B.p, C.p, tgt, pole, { L1, L2, soft: 0.01 * (L1 + L2) });
    const q1 = M.qfromto(unit3(V3.sub(B.p, A.p)), unit3(V3.sub(r.mid, A.p)));
    const e0 = M.qrot(q1, unit3(V3.sub(C.p, B.p))), q2 = M.qfromto(e0, unit3(V3.sub(r.tip, r.mid))), q12 = M.qmul(q2, q1);
    A.q = M.qnorm(M.qmul(q1, A.q)); B.p = r.mid; B.q = M.qnorm(M.qmul(q12, B.q)); const old = C.p; C.p = r.tip; if (!keepTip) C.q = M.qnorm(M.qmul(q12, C.q));
    return { err: r.err, tip: r.tip, old };
  }
  const LEG = [['lthigh', 'lcalf', 'lfoot'], ['rthigh', 'rcalf', 'rfoot']], ARM = { l: ['lupperarm', 'lforearm', 'lhand'], r: ['rupperarm', 'rforearm', 'rhand'] };
  const LEG_ONLY = new Set(['lcalf', 'rcalf', 'lfoot', 'rfoot', 'ltoe', 'rtoe']);
  const UPPER = ['spine', 'spine1', 'neck', 'head', 'lupperarm', 'lforearm', 'lhand', 'rupperarm', 'rforearm', 'rhand'];
  /* referência de esqueleto (comprimentos de perna, altura do tornozelo, eixos) */
  function refFromSkeleton(skel, groundY) {
    const b = skel.bones, ax = skel.axes || {}, up = ax.up || [0, 1, 0], d = (a, c) => V3.len(V3.sub(b[a].p, b[c].p));
    const gy = groundY !== undefined ? groundY : (skel.groundY !== undefined ? skel.groundY : Math.min(b.lfoot.p[1], b.rfoot.p[1]) - 0.08);
    return { L1: d('lthigh', 'lcalf'), L2: d('lcalf', 'lfoot'), ankleH: Math.max(0.03, Math.min(b.lfoot.p[1], b.rfoot.p[1]) - gy), up, side: ax.side || [1, 0, 0], fwd: ax.fwd || [0, 0, 1], groundY: gy, hipH: b.pelvis.p[1] - gy };
  }
  /* pernas: pés nos alvos de ctl (tornozelos), pelve abaixa se a perna não alcança */
  function stancePose(pose, out, ref, w) {
    w = w === undefined ? 1 : w; if (w <= 1e-4 || !out.feet) return 0;
    const PR = lazyPR(), M = PR.math, fwd = ref.fwd, Lc = 0.985 * (ref.L1 + ref.L2); let drop = 0;
    const tg = out.feet.map(f => f.p);
    for (let i = 0; i < 2; i++) { const hip = pose[LEG[i][0]].p, dh = Math.hypot(hip[0] - tg[i][0], hip[2] - tg[i][2]); drop = Math.max(drop, (hip[1] - tg[i][1]) - Math.sqrt(Math.max(0, Lc * Lc - dh * dh))); }
    drop = clamp(drop, 0, 0.35) * w;
    if (drop > 1e-4) for (const n in pose) if (!LEG_ONLY.has(n)) pose[n].p = [pose[n].p[0], pose[n].p[1] - drop, pose[n].p[2]];
    for (let i = 0; i < 2; i++) { const r = ikChain(pose, LEG[i], tg[i], fwd, w, true); const toe = pose[i ? 'rtoe' : 'ltoe']; if (r && toe) toe.p = V3.add(toe.p, V3.sub(r.tip, r.old)); }
    return drop;
  }
  /* inclina do quadril para cima na direção lean2 ([x,z] unitário) em ang rad (o topo vai para lean2) */
  function leanPose(pose, lean2, ang, ref) {
    if (ang < 1e-4) return; const PR = lazyPR(), M = PR.math, up = ref.up, d = [lean2[0], 0, lean2[1]], ax = unit3([up[1] * d[2] - up[2] * d[1], up[2] * d[0] - up[0] * d[2], up[0] * d[1] - up[1] * d[0]]), q = M.qaxis(ax, ang), piv = pose.pelvis.p;
    for (const n of UPPER) { const e = pose[n]; if (!e) continue; e.p = V3.add(piv, M.qrot(q, V3.sub(e.p, piv))); e.q = M.qnorm(M.qmul(q, e.q)); }
  }
  /* braços de proteção (mãos à frente/lado da queda, cotovelo semiflexionado), cabeça encolhida (queixo no peito) e leve flexão do tronco. w 0..1 */
  function bracePose(pose, fallDir, ref, w, tuck) {
    if (w <= 1e-4) return; const PR = lazyPR(), M = PR.math, fd = [fallDir[0], 0, fallDir[1]], up = ref.up, side = ref.side;
    for (const s of ['l', 'r']) {
      const nm = ARM[s], A = pose[nm[0]], B = pose[nm[1]], C = pose[nm[2]]; if (!A || !B) continue;
      const sg = s === 'l' ? 1 : -1, lat = V3.mul(side, sg * 0.28), want = unit3(V3.add(V3.add(V3.mul(fd, 0.85), V3.mul(up, -0.30)), lat));
      const L1 = V3.len(V3.sub(B.p, A.p)), L2 = C ? V3.len(V3.sub(C.p, B.p)) : 0.25;
      const d0 = unit3(V3.sub(B.p, A.p)), u = unit3(V3.add(V3.mul(d0, 1 - w), V3.mul(want, w))), q1 = M.qfromto(d0, u);
      A.q = M.qnorm(M.qmul(q1, A.q)); B.p = V3.add(A.p, V3.mul(u, L1));
      const f0 = unit3(V3.sub(C ? C.p : V3.add(B.p, [0, -L2, 0]), B.p)), fw = unit3(V3.add(V3.mul(u, Math.cos(0.3)), V3.mul(up, -Math.sin(0.3)))), f1 = unit3(V3.add(V3.mul(f0, 1 - w), V3.mul(fw, w)));
      const q2 = M.qfromto(M.qrot(q1, f0), f1), q12 = M.qmul(q2, q1); B.q = M.qnorm(M.qmul(q12, B.q)); if (C) { C.p = V3.add(B.p, V3.mul(f1, L2)); C.q = M.qnorm(M.qmul(q12, C.q)); }
    }
    const hd = pose.head; if (hd) hd.q = M.qnorm(M.qmul(M.qaxis(side, 0.55 * (tuck === undefined ? w : tuck)), hd.q));
  }

  /* ---------------------------------------------------------------- integração com o rig físico */
  const FOOT_BODIES = new Set(['lfoot', 'rfoot']);
  function facingOf(rig, fwdLocal) { const PR = lazyPR(), pel = rig.body('pelvis'), f = PR.math.qrot(pel.q, fwdLocal); return f[1] > 0 ? 'back' : 'front'; }     // frente da pelve para cima = de costas
  class Bc {
    constructor(rig, skel, o) {
      o = o || {}; const PR = lazyPR(), M = PR.math; this.rig = rig; this.skel = skel; this.opts = o;
      const gfn = o.ground || rig.ground || (() => 0), com = rig.com(), fw = (skel.axes && skel.axes.fwd) || [0, 0, 1];
      this.ref = refFromSkeleton(skel, o.groundY); this.ref.fwd = unit3(fw); this.ref.side = unit3((skel.axes && skel.axes.side) || [1, 0, 0]);
      const lf = skel.bones.lfoot.p, rf = skel.bones.rfoot.p, yaw = Math.atan2(fw[0], fw[2]);
      const ankleH = o.ankleH !== undefined ? o.ankleH : this.ref.ankleH; this.ref.ankleH = ankleH;
      const gnd = Math.min(gfn(lf[0], lf[2]), gfn(rf[0], rf[2]));
      this.ctl = new Ctl({ c: o.c || [com.p[0], com.p[2]], v: o.v || [com.v[0], com.v[2]], yaw, feet: [[lf[0], gfn(lf[0], lf[2]) + ankleH, lf[2]], [rf[0], gfn(rf[0], rf[2]) + ankleH, rf[2]]], planted: o.planted, scale: rig.scale, mass: rig.massTotal, ground: gfn,
        cfg: Object.assign({ comH: Math.max(0.5, com.p[1] - gnd) / rig.scale, ankleH: ankleH / rig.scale }, o.cfg || {}) });
      this.pelvisFwdLocal = M.qrot(M.qconj(rig.body('pelvis').q), this.ref.fwd);
      this.buf = {}; this.buf2 = {}; this.relA = {}; this.relB = {}; this.hasRel = false; this.acc = 0; this.tickN = 0; this.outPose = {}; this.frozen = null; this.phase = 'partial'; this.profile0 = rig.profileName; this.events = []; this.tgt = {};
      this.rootOff = [0, 0];
      rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 }); this._absorbK = -1; this.setAbsorb(0, true);
    }
    /* amolece/endurece o tronco e os braços (0 = rigidez do partial normal, 1 = bem mole) */
    setAbsorb(a, force) {
      a = Math.round(a * 8) / 8; if (!force && a === this._absorbK) return; this._absorbK = a;
      const s = 0.35 - 0.2 * a;             // força relativa dos músculos virtuais: 0,35 (partial normal) até 0,15 (bem mole)
      this.rig.setStrength('spine', s + 0.08, 0.05); this.rig.setStrength('arms', s, 0.05); this.rig.setStrength('head', s, 0.05);
    }
    /* golpe: J (N·s, [x,y,z]) no corpo `body` (padrão peito) no ponto `pt`. O CoM do modelo recebe o delta de velocidade; o corpo do rig, uma fração (o resto vem pela pelve cinemática). */
    hit(J, pt, body, frac) {
      const rig = this.rig, M = lazyPR().math, f = frac === undefined ? 0.4 : frac, b = body || 'chest';
      if (this.ctl.state === 'fall' || this.ctl.state === 'impact' || this.ctl.state === 'ground') { rig.applyImpulse(b, J, pt || null); return false; }
      this.ctl.push([J[0] / this.ctl.mass, J[2] / this.ctl.mass]);
      const bd = rig.body(b), cap = 2.5 * bd.mass, jm = M.vlen(J) * f, k = jm > cap ? cap / jm : f;
      rig.applyImpulse(b, M.vmul(J, k), pt || null); return true;
    }
    /* sense para o controlador: só nos estados físicos o rig fala (COM, contatos, velocidade) */
    sense() {
      const rig = this.rig, st = this.ctl.state; if (st !== 'fall' && st !== 'impact' && st !== 'ground') return null;
      const com = rig.com(), cs = rig.contacts().map(k => ({ body: k.body, force: k.force, kind: FOOT_BODIES.has(k.body) ? 'foot' : 'body' }));
      return { com, contacts: cs, asleep: rig.state.asleep, speed: Math.hypot(com.v[0], com.v[1], com.v[2]) };
    }
    /* um quadro. pose = pose da animação no mundo (já posicionada no CoM do modelo); devolve a pose final a escrever nos ossos (ou null se não há nada a escrever).
       TICK FIXO (invariância de taxa): o controlador, o `sense`, a pose-alvo e o PhysRig andam juntos em passos de 1/120 s (acumulador próprio, no máx. 12 por quadro). A pose do
       quadro é guardada RELATIVA ao CoM do controlador e re-ancorada em cada tick (o CoM andou desde que a animação foi posicionada), interpolando da pose do quadro anterior
       para a nova ao longo dos ticks; assim 30/60/120 Hz veem a mesma sequência de alvos. `hook` (opcional) roda antes de cada tick: laboratório/testes agendam impulsos em ticks. */
    frame(dt, pose, hook) {
      const ctl = this.ctl, rig = this.rig; this.acc += Math.min(dt, 0.1);
      const n = Math.min(12, Math.floor((this.acc + 1e-9) / H));
      if (n > 0) {
        const cx = ctl.c[0], cz = ctl.c[1], A = this.relA, B = this.relB; this._rel(B, pose, cx, cz); if (!this.hasRel) { this._rel(A, pose, cx, cz); this.hasRel = true; }
        for (let k = 1; k <= n; k++) { if (hook) hook(this.tickN); this._tick(k / n); this.tickN++; }
        this.acc = Math.max(0, this.acc - n * H); this.relA = B; this.relB = A;
      }
      if (ctl.state === 'recover') return null;
      rig.alpha = clamp(this.acc / H, 0, 1); rig.writePose(this.outPose, 1); return this.outPose;      // visual: interpola o último tick pelo resto do quadro
    }
    _rel(dst, src, cx, cz) { for (const n in src) { const e = dst[n] || (dst[n] = { p: [0, 0, 0], q: [0, 0, 0, 1] }), s = src[n]; e.p[0] = s.p[0] - cx; e.p[1] = s.p[1]; e.p[2] = s.p[2] - cz; e.q[0] = s.q[0]; e.q[1] = s.q[1]; e.q[2] = s.q[2]; e.q[3] = s.q[3]; } }
    /* pose-alvo do tick: mistura (f) da pose relativa anterior com a nova, posta no CoM atual do controlador */
    _anim(f, cx, cz) {
      const A = this.relA, B = this.relB, dst = this.buf;
      for (const n in B) {
        const b = B[n], a = A[n] || b, e = dst[n] || (dst[n] = { p: [0, 0, 0], q: [0, 0, 0, 1] });
        e.p[0] = a.p[0] + (b.p[0] - a.p[0]) * f + cx; e.p[1] = a.p[1] + (b.p[1] - a.p[1]) * f; e.p[2] = a.p[2] + (b.p[2] - a.p[2]) * f + cz;
        if (f >= 1 || a === b) { e.q[0] = b.q[0]; e.q[1] = b.q[1]; e.q[2] = b.q[2]; e.q[3] = b.q[3]; continue; }
        const d = a.q[0] * b.q[0] + a.q[1] * b.q[1] + a.q[2] * b.q[2] + a.q[3] * b.q[3], sg = d < 0 ? -1 : 1, x = a.q[0] + (sg * b.q[0] - a.q[0]) * f, y = a.q[1] + (sg * b.q[1] - a.q[1]) * f, z = a.q[2] + (sg * b.q[2] - a.q[2]) * f, w = a.q[3] + (sg * b.q[3] - a.q[3]) * f, l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
        e.q[0] = x / l; e.q[1] = y / l; e.q[2] = z / l; e.q[3] = w / l;
      }
      return dst;
    }
    _tick(f) {
      const ctl = this.ctl, rig = this.rig, prev = ctl.state, out = ctl.update(H, this.sense());       // sense por tick; ctl.update(1/120) = exatamente um passo do controlador
      for (const e of ctl.events) this.events.push(e);
      const st = ctl.state;
      if (st !== prev) this._enterState(prev, st, out);
      if (st === 'stand' || st === 'absorb' || st === 'step' || st === 'support') {
        const p = this._anim(f, ctl.c[0], ctl.c[1]);                                                    // pose re-ancorada DEPOIS do passo do controlador
        if (out.hands) for (const h of out.hands) ikChain(p, ARM[h.side], h.target, [0, -1, 0], 1, false);
        stancePose(p, out, this.ref, 1); leanPose(p, out.lean, out.leanAng, this.ref);
        this.setAbsorb(out.absorb);
        rig.setTargetPose(p, H); rig.step(H); this.lastTarget = p;
      } else if (st === 'fall') {
        const p = this._copyInto(this.buf2, this.frozen || this._anim(f, ctl.c[0], ctl.c[1])); bracePose(p, out.fallDir, this.ref, out.brace, out.tuck);
        rig.setTargetPose(p, H); rig.step(H);
      } else if (st === 'impact' || st === 'ground') rig.step(H);
    }
    _enterState(prev, st, out) {
      const rig = this.rig;
      if (st === 'fall') {
        this.frozen = PhysRigClone(this.lastTarget || this.buf); rig.setSupport(0); rig.setMode('active', 0.04);
        rig.setStrength('legs', 0.45, 0.2); rig.setStrength('spine', 0.6, 0.15); rig.setStrength('arms', 0.9, 0.1); rig.setStrength('head', 0.5, 0.1);
      } else if (st === 'impact') { rig.setMode('passive', 0.03); }
    }
    _copyInto(dst, src) { for (const n in src) { const e = dst[n] || (dst[n] = { p: [0, 0, 0], q: [0, 0, 0, 1] }); e.p[0] = src[n].p[0]; e.p[1] = src[n].p[1]; e.p[2] = src[n].p[2]; e.q[0] = src[n].q[0]; e.q[1] = src[n].q[1]; e.q[2] = src[n].q[2]; e.q[3] = src[n].q[3]; } return dst; }
    facing() { return facingOf(this.rig, this.pelvisFwdLocal); }
    /* no repouso: levantar. dur = tempo do Recovery (s). Devolve 'front'|'back' */
    beginRecovery(dur) { const f = this.facing(); if (!this.ctl.beginRecovery(f)) return null; this.rig.setProfile(this.profile0 || 'default'); this.rig.setMode('recovery', dur || 0.5); return f; }
    recoverFrame(dt, pose) { const rig = this.rig; rig.setTargetPose(pose, dt); rig.step(dt); rig.writePose(this.outPose, 1); return rig.state.done ? this.outPose : null; }
    isDone() { return !!this.rig.state.done; }
    /* depois do Recovery: de pé e parado (feet = [[x,y,z],[x,y,z]]) */
    finish(feet, c) { this.ctl.finishRecovery(c, feet); this.rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 }); this.setAbsorb(0, true); this.frozen = null; this.hasRel = false; this.acc = 0; }
    state() { return this.ctl.state; }
  }
  function PhysRigClone(p) { return lazyPR().clonePose(p); }

  const Balance = {
    DEFAULTS, PRIORITY, Ctl, Bc, G,
    create(o) { return new Ctl(o); },
    attach(rig, skel, o) { return new Bc(rig, skel, o); },
    omega0: h => Math.sqrt(G / h),
    /* XCoM: ξ = c + v/ω0 (todos [x,z]) */
    xcom(c, v, h) { const om = Math.sqrt(G / h); return [c[0] + v[0] / om, c[1] + v[1] / om]; },
    /* polígono de apoio de pés em contato: feet [{p:[x,y,z]|[x,z], planted}], dimensões do pé (cfg) e yaw */
    supportPolygon(feet, yaw, cfg) {
      const c = Object.assign({}, DEFAULTS, cfg || {}), f = [Math.sin(yaw || 0), Math.cos(yaw || 0)], s = [Math.cos(yaw || 0), -Math.sin(yaw || 0)], pts = [];
      for (const ft of feet) { if (ft.planted === false) continue; const q = ft.p.length === 3 ? [ft.p[0], ft.p[2]] : ft.p; for (const [a, b] of [[c.footFront, c.footHalfW], [c.footFront, -c.footHalfW], [-c.footBack, -c.footHalfW], [-c.footBack, c.footHalfW]]) pts.push([q[0] + f[0] * a + s[0] * b, q[1] + f[1] * a + s[1] * b]); }
      return hull2(pts);
    },
    geom: { hull2, signedDist, closest2, scalePoly, centroid2 },
    poses: { ikChain, stancePose, leanPose, bracePose, refFromSkeleton },
    facingOf, CONTRACT,
    htmlState: s => (CONTRACT.states[s] || {}).html, codeStates: html => Object.keys(CONTRACT.states).filter(k => CONTRACT.states[k].html === html), traceMode: s => (CONTRACT.states[s] || {}).trace
  };

  /* ================================================================ cola com o jogo (NPCs e jogador)
     Gatilhos (cada um chama UMA função daqui; o dano continua sendo aplicado só onde já era — npcShot/knock/hurt — sem duplicar):
       carro/moto <= ~4 m/s em pedestre (npcs.js npcCarHits)  Balance.npcCar     |  jogador correndo contra pedestre (npcs.js moveNpc)  Balance.npcShove
       explosão (borda do raio, damage.js)                    Balance.npcBlast / playerBlast
       tiro não letal (npcs.js npcShot)                       Balance.npcShot  (reação PARTIAL localizada: o corpo todo segue a animação de ferido, só tronco/braços/cabeça reagem)
       aterrissagem forte / ladeira íngreme (update.js)       Balance.playerLand / playerTerrain  |  soco no jogador (ped-ai.js)  Balance.playerHit
     Quem anda: o controlador (ctl) manda no CoM e nos pés; o rig físico fica em Partial (pelve e pernas seguem a pose gerada, tronco/braços/cabeça reagem) até a queda (Active ->
     Passive no impacto; daí o Ragdoll de ragdoll.js cuida do chão e do levantar, escolhendo frente/costas pela pelve). Personagem em movimento rápido: empurrão moderado vira só
     reação do tronco + velocidade extra (a marcha já o mantém de pé); só empurrão forte (>= BIG) ou velocidade final <= SPEED_MAX entra no modelo de passos. */
  const SPEED_MAX = 2.4, BIG = 2.2, REACT_T = 1.3, hyp = Math.hypot, gfn = (x, z) => carGroundHeight(x, z);
  function flagOn() { const t = root.CharTrace; return !(t && typeof t.flag === 'function' && t.flag('balance') === false); }       // flag 'balance' (CharTrace/Character Studio/char-live)
  function surfacesAt(x, z, skipCar) {
    const out = [];
    if (typeof nearby === 'function') for (const b of nearby(x, z)) { if (b.malha && !MeshCollider.barra(b, gfn(x, z))) continue; const cx = clamp(x, b.x0, b.x1), cz = clamp(z, b.z0, b.z1), dx = x - cx, dz = z - cz, d = hyp(dx, dz); if (d > 1e-4 && d < 0.95) out.push({ p: [cx, cz], n: [dx / d, dz / d], d, h: b.y0 === undefined && b.h !== undefined ? b.h : undefined }); }
    if (typeof cars !== 'undefined' && typeof carCircles === 'function') for (const c of cars) {
      if (c === skipCar || Math.abs(c.speed || 0) > 2) continue; const dx0 = x - c.x, dz0 = z - c.z, reach = c.len * 0.5 + 2; if (dx0 * dx0 + dz0 * dz0 > reach * reach) continue;
      const cr = c.cr || 0.9;
      for (const [cx, cz] of carCircles(c)) { const dx = x - cx, dz = z - cz, dd = hyp(dx, dz), d = dd - cr; if (dd > 1e-4 && d > -0.2 && d < 0.95) out.push({ p: [cx + dx / dd * cr, cz + dz / dd * cr], n: [dx / dd, dz / dd], d }); }
    }
    out.sort((a, b) => a.d - b.d); return out.slice(0, 4);
  }
  /* rig do ator. o: { v:[vx,vz], root:[x,z], react } — react: só o tronco/braços/cabeça reagem por cima da animação (sem controlador de passos) */
  function makeHandle(a, o) {
    const Rg = typeof Ragdoll !== 'undefined' ? Ragdoll : null; if (!Rg || !Rg.ready() || !a || !a.ap || typeof carGroundHeight !== 'function') return null;
    const PR = root.PhysRig; a.group.updateMatrixWorld(true);
    const sk = PR.skeletonFromActor(a), rig = PR.create(sk, { ground: gfn, mass: o.mass || 72 });
    rig.setTargetPose(PR.clonePose(PR.readPose(a, {})), 1 / 60); a.ap.update(1 / 60); a.group.updateMatrixWorld(true); rig.setTargetPose(PR.readPose(a, {}), 1 / 60);
    const sc = a.group.scale.x || 1, FI = root.NeonFootIK, ankleH = (FI && FI.ankleHeight ? FI.ankleHeight(a) : 0.08) * sc;
    const pel = rig.body('pelvis'), fwdLocal = PR.math.qrot(PR.math.qconj(pel.q), sk.axes.fwd);
    const h = { rig, a, bc: null, t: 0, mode: 'partial', mode2: o.react ? 'react' : 'stumble', fwdLocal, rest: 0, still: false, frozen: false, air: false, cols: [], dead: false, buf: {}, idle: 0, age: 0, rootOff: [0, 0], car: null, src: null };
    if (o.react) { rig.setMode('partial', { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 }); rig.setStrength('spine', 0.3, 0.05); rig.setStrength('arms', 0.2, 0.05); rig.setStrength('head', 0.2, 0.05); }
    else {
      const lf = sk.bones.lfoot.p, rf = sk.bones.rfoot.p, planted = [lf, rf].map(f => f[1] - gfn(f[0], f[2]) - ankleH < 0.07);
      h.bc = Balance.attach(rig, sk, { ground: gfn, groundY: Math.min(gfn(lf[0], lf[2]), gfn(rf[0], rf[2])), ankleH, v: o.v, planted });
      if (o.root) h.rootOff = [h.bc.ctl.c[0] - o.root[0], h.bc.ctl.c[1] - o.root[1]];
    }
    Rg.live.push(h); Rg.stats.started++; return h;
  }
  const hitBody = (y, base) => { const k = y - base; return k > 1.55 ? 'head' : k > 1.15 ? 'chest' : k > 0.85 ? 'abdomen' : 'pelvis'; };

  /* ---------------- NPC ---------------- */
  const canTake = n => !(n.bal || n.rag || n.anchored || n.dead || n.air || n.busy || n.carSeq || n.jack || n.pelvisAt || n.fixedY !== undefined || n.ph === 'hit' || n.ph === 'down' || n.ph === 'getup' || n.ph === 'dead' || n.ph === 'flinch' || n.ph === 'stumble');
  /* dv: delta de velocidade [x,z] (m/s). o: { pt:[x,y,z], body, car, frac, src }. true se tratou (senão o chamador segue o caminho de antes) */
  function npcHit(n, dv, o) {
    o = o || {}; if (!flagOn() || !canTake(n) || typeof Ragdoll === 'undefined' || !Ragdoll.canStart(n.x, n.z)) return false;
    const big = hyp(dv[0], dv[1]) >= BIG;
    if (hyp(n.vx + dv[0], n.vz + dv[1]) > SPEED_MAX && !big) { n.vx += dv[0]; n.vz += dv[1]; npcReact(n, [dv[0] * 72, 0, dv[1] * 72], o.pt, o.body); return true; }
    const a = n.actor, sc = a.group.scale.x || 1; a.group.rotation.y = n.h; a.group.position.set(n.x, n.y + a.footOffset * sc, n.z);
    const h = makeHandle(a, { v: [n.vx, n.vz], root: [n.x, n.z] }); if (!h) return false;
    if (n.bal) npcRelease(n);
    n.bal = h; n.ph = 'stumble'; n.t = 0; n.nav = null; h.n = n; h.car = o.car || null; h.src = o.src || null;
    h.needIdle = true;
    h.bc.hit([dv[0] * 72, 0, dv[1] * 72], o.pt || null, o.body || 'chest', o.frac === undefined ? 0.4 : o.frac);
    return true;
  }
  function npcEnd(n) {
    const h = n.bal; if (!h) return; n.bal = null; if (typeof Ragdoll !== 'undefined') Ragdoll.release(h);
    if (n.ph === 'stumble') {
      const s = h.src || h.car; n.ph = 'panic'; n.panicT = R2(3, 6); n.cower = false; n.t = 0; n.clip = ''; n.plantD = undefined;
      n.fx = s && s.x !== undefined ? s.x : n.x - Math.sin(n.h) * 4; n.fz = s && s.z !== undefined ? s.z : n.z - Math.cos(n.h) * 4;
    }
  }
  /* o rig passivo passa para o Ragdoll (ragdoll.js): chão, repouso e levantar (getup/getup_front pela orientação da pelve) */
  function npcToRagdoll(n, h) {
    n.bal = null; h.mode = 'passive'; h.mode2 = 'ragdoll'; h.t = 0; h.air = true; h.bc = null; n.rag = h; n.ph = 'hit'; n.t = 0; n.clip = ''; n.clipRestart = false;
    const v = h.rig.com().v, pel = h.rig.body('pelvis').p; n.vx = v[0]; n.vz = v[2]; n.vy = 0; n.x = pel[0]; n.z = pel[2]; n.y = gfn(n.x, n.z); n.air = false; n.downT = R2(2.2, 4);
  }
  function npcUpdate(n, dt) {
    const h = n.bal; if (!h) return false;
    if (h.mode2 !== 'stumble' || !h.bc) { npcEnd(n); return true; }
    h.idle += dt; h.age += dt; if (h.idle > 0.6) { npcEnd(n); return true; }       // sem desenhar (longe/oculto): desiste
    const bc = h.bc, ctl = bc.ctl;
    if (h.needIdle) { h.needIdle = false; if (typeof npcPlay === 'function') { n.clipRestart = true; npcPlay(n, 'IDLE_stance', true, 1, 0.15); } }
    for (const e of bc.events.splice(0)) {
      if (e.type === 'fall') {
        if (typeof npcPanic === 'function') npcPanic(n.x, n.z, 24);
        const c = h.car; if (c && typeof player !== 'undefined' && c === player.car) { if (typeof crime === 'function') crime(1, 'atropelamento', true); if (typeof emsCall === 'function') emsCall(n.x, n.z, 9); if (typeof shake !== 'undefined') shake = Math.max(shake, 0.35); c.speed *= 0.985; }
      }
      if (e.type === 'impact') { npcToRagdoll(n, h); return true; }
      if (e.type === 'settled') { npcEnd(n); return true; }
    }
    if (ctl.state === 'fall') { const pel = h.rig.body('pelvis').p; n.x = pel[0]; n.z = pel[2]; n.y = gfn(n.x, n.z); n.vx = ctl.v[0]; n.vz = ctl.v[1]; return true; }
    n.x = ctl.c[0] - h.rootOff[0]; n.z = ctl.c[1] - h.rootOff[1];
    if (typeof pushOut === 'function' && typeof nearby === 'function') {                       // parede: o corpo não entra; a velocidade contra ela some
      const q = { x: n.x, z: n.z }, hit = pushOut(q, 0.34, nearby(n.x, n.z));
      if (hit) { ctl.c[0] += q.x - n.x; ctl.c[1] += q.z - n.z; const vn = ctl.v[0] * hit.nx + ctl.v[1] * hit.nz; if (vn < 0) { ctl.v[0] -= hit.nx * vn; ctl.v[1] -= hit.nz * vn; } n.x = q.x; n.z = q.z; }
    }
    if (typeof cars !== 'undefined' && typeof carCircles === 'function') for (const c of cars) {       // carro andando em cima de quem tropeça: empurra, e rápido demais atropela de vez
      const dx0 = n.x - c.x, dz0 = n.z - c.z, reach = c.len * 0.5 + 2.2; if (dx0 * dx0 + dz0 * dz0 > reach * reach) continue;
      const cvx = c.physics ? c.physics.vx : Math.sin(c.h) * c.speed, cvz = c.physics ? c.physics.vz : Math.cos(c.h) * c.speed, sp = hyp(cvx, cvz), rr = (c.cr || 0.9) + 0.3;
      for (const [cx, cz] of carCircles(c)) {
        const dx = n.x - cx, dz = n.z - cz, d = hyp(dx, dz); if (d >= rr || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d, rel = cvx * nx + cvz * nz - (ctl.v[0] * nx + ctl.v[1] * nz);
        if (sp > 4.5 && rel > 3.2) { npcEnd(n); knock(n, cvx, cvz, sp, c, Math.max(0, (sp - 3) * 8)); return true; }
        ctl.c[0] += nx * (rr - d); ctl.c[1] += nz * (rr - d); n.x += nx * (rr - d); n.z += nz * (rr - d);
        const vn = ctl.v[0] * nx + ctl.v[1] * nz; if (vn < rel * 0.5 && rel > 0) { ctl.v[0] += nx * (rel * 0.5 - vn); ctl.v[1] += nz * (rel * 0.5 - vn); }
      }
    }
    n.y += (gfn(n.x, n.z) - n.y) * Math.min(1, dt * 14); n.vx = ctl.v[0]; n.vz = ctl.v[1];
    ctl.setSurfaces(surfacesAt(n.x, n.z, h.car)); return true;
  }
  function npcDraw(n, dt) {
    const h = n.bal; if (!h || h.mode2 !== 'stumble' || !h.bc) return false;
    const a = n.actor, sc = a.group.scale.x || 1, bc = h.bc, PR = root.PhysRig, phys = bc.ctl.state === 'fall' || bc.ctl.state === 'impact'; h.idle = 0;
    if (phys && Ragdoll.pre) Ragdoll.pre(h);
    a.group.position.set(n.x, n.y + a.footOffset * sc, n.z); a.group.rotation.y = n.h; a.ap.update(dt);
    if (typeof plantActor === 'function') { plantActor(a, n.y); a.group.position.x = n.x; a.group.position.z = n.z; }
    a.group.updateMatrixWorld(true); PR.readPose(a, h.buf);
    const out = bc.frame(dt, h.buf); if (out) PR.applyPose(a, out, h.rig);
    if ((phys || bc.ctl.state === 'fall' || bc.ctl.state === 'impact') && Ragdoll.post) Ragdoll.post(h);
    return true;
  }
  /* reação PARTIAL (sem passos): impulso localizado no corpo atingido; o resto segue a animação. true se tratou */
  function npcReact(n, J, pt, body) {
    if (!flagOn()) return false;
    if (n.bal && n.bal.mode2 === 'stumble') { if (n.bal.bc) n.bal.bc.hit(J, pt, body); return true; }
    if (n.rag) return false;
    let h = n.bal;
    if (!h) { if (typeof Ragdoll === 'undefined' || n.anchored || n.air || n.ph === 'hit' || n.ph === 'down' || n.ph === 'dead' || n.ph === 'getup' || !Ragdoll.canStart(n.x, n.z)) return false; h = makeHandle(n.actor, { react: true }); if (!h) return false; h.n = n; n.bal = h; }
    const PR = root.PhysRig, M = PR.math, b = body || 'chest', bd = h.rig.body(b), jm = M.vlen(J), cap = 3.2 * bd.mass, k = jm > cap ? cap / jm : 1;
    h.rig.applyImpulse(b, M.vmul(J, k), pt || null); h.age = Math.min(h.age, REACT_T * 0.4); return true;
  }
  function npcPost(n, dt) {                                            // depois da animação normal do quadro: tronco/braços/cabeça reagem por cima
    const h = n.bal; if (!h || h.mode2 !== 'react' || !h.rig || n.actor.group.visible === false) return;
    const a = n.actor, PR = root.PhysRig; a.group.updateMatrixWorld(true); PR.readPose(a, h.buf); h.rig.setTargetPose(h.buf, Math.max(dt, 1 / 120)); h.rig.step(dt); h.rig.writePose(h.buf, 1); PR.applyPose(a, h.buf, h.rig);
  }
  function npcRelease(n) { const h = n.bal; if (!h) return; n.bal = null; if (typeof Ragdoll !== 'undefined') Ragdoll.release(h); if (n.ph === 'stumble') { n.ph = 'normal'; n.clip = ''; } }
  /* por quadro (updateNpcs): recarga do empurrão do jogador e fim da reação PARTIAL */
  function tick(dt) {
    for (const n of peds) { if (n.shoveCd > 0) n.shoveCd -= dt; const h = n.bal; if (h && h.mode2 === 'react') { h.age += dt; if (h.age > REACT_T || !h.rig) npcEnd(n); } }
  }

  /* --- gatilhos de NPC --- */
  function npcCar(n, c, cvx, cvz, nx, nz, rel, sp) {                  // carro/moto lento bate no pedestre: empurrão na direção do movimento (+ um pouco na normal)
    if (sp > 4.0 || rel < 0.9) return false; const d = sp > 1e-3 ? [cvx / sp, cvz / sp] : [-nx, -nz], k = 0.58 * sp, kn = 0.15 * rel;
    return npcHit(n, [d[0] * k + nx * kn, d[1] * k + nz * kn], { car: c, body: 'pelvis', frac: 0, pt: null });
  }
  /* velocidade mínima do jogador para empurrar/derrubar: acima do andar (walkSpeed 4,8 m/s) — antes era 4,2 e qualquer esbarrão andando fazia o pedestre tropeçar */
  function shoveMin() { const c = root.NEON_GAME_CONFIG && root.NEON_GAME_CONFIG.player, w = c && c.walkSpeed || 4.8; return Math.max(5.6, w * 1.2); }
  function npcShove(n, px, pz, vx, vz) {                              // jogador correndo contra ele
    if (n.shoveCd > 0 || n.bal || n.rag) return false; const sp = hyp(vx, vz); if (sp < shoveMin()) return false;       // só corrida: andar normal encosta e separa, sem tropeço
    const dx = n.x - px, dz = n.z - pz, d = hyp(dx, dz) || 1; if ((vx * dx + vz * dz) / (sp * d) < 0.55) return false;       // só se vem na direção dele
    n.shoveCd = 1.6; return npcHit(n, [vx * 0.2, vz * 0.2], { src: player, body: 'chest', frac: 0.5, pt: [n.x, (n.y || 0) + 1.3, n.z] });
  }
  function npcBlast(n, x, z, f) {                                     // borda da explosão: impulso radial
    const dx = n.x - x, dz = n.z - z, d = hyp(dx, dz) || 1, dv = 0.8 + 12 * f;
    return npcHit(n, [dx / d * dv, dz / d * dv], { src: { x, z }, body: 'chest', frac: 0.5, pt: null });
  }
  function npcShot(n, dmg, hit) {                                     // tiro não letal: impulso localizado (o dano já foi aplicado por quem chamou)
    if (!hit || n.hp <= 0 || n.dead) return false;
    const dx = n.x - player.x, dz = n.z - player.z, d = hyp(dx, dz) || 1, jm = clamp(dmg * 0.35, 8, 36), body = hitBody(hit.y !== undefined ? hit.y : (n.y || 0) + 1.3, n.y || 0);
    return npcReact(n, [dx / d * jm, 0.2 * jm, dz / d * jm], hit.x !== undefined ? [hit.x, hit.y, hit.z] : null, body);
  }

  /* ---------------- jogador ---------------- */
  /* o jogador em reação: player.trans = { kind:'balance', h } (a máquina de transições já bloqueia entrar em carro, atirar, etc.); input volta quando estabiliza */
  function playerHit(dv, o) {
    o = o || {}; const a = typeof player !== 'undefined' ? player.actor : null; if (!flagOn() || !a || player.dead || player.car || player.trans || typeof Ragdoll === 'undefined') return false;
    const vx = player.vx || 0, vz = player.vz || 0, big = hyp(dv[0], dv[1]) >= BIG;
    if (hyp(vx + dv[0], vz + dv[1]) > SPEED_MAX && !big) { player.vx += dv[0] * 0.5; player.vz += dv[1] * 0.5; if (typeof shake !== 'undefined') shake = Math.max(shake, Math.min(0.5, hyp(dv[0], dv[1]) * 0.2)); return true; }
    if (!Ragdoll.canStart(player.x, player.z)) return false;
    const sc = a.group.scale.x || 1; a.group.position.set(player.x, player.y + a.footOffset * sc, player.z); a.group.rotation.y = player.h;
    const h = makeHandle(a, { v: [vx, vz], root: [player.x, player.z] }); if (!h) return false;
    h.pl = true; player.trans = { kind: 'balance', h, c: null, t: 0 }; player.stun = 0;
    if (a.ap) a.ap.play('IDLE_stance', { loop: true, fade: 0.15, restart: true });
    h.bc.hit([dv[0] * 72, 0, dv[1] * 72], o.pt || null, o.body || 'chest', o.frac === undefined ? 0.5 : o.frac);
    if (typeof shake !== 'undefined') shake = Math.max(shake, Math.min(0.6, hyp(dv[0], dv[1]) * 0.2));
    return true;
  }
  function playerBlast(x, z, f) { const dx = player.x - x, dz = player.z - z, d = hyp(dx, dz) || 1, dv = 0.8 + 12 * f; return playerHit([dx / d * dv, dz / d * dv], { body: 'chest', frac: 0.5 }); }
  function playerLand(vy) {                                           // aterrissagem (gravidade do jogador = 24 m/s²): |vy| >= 10 (~2 m) tropeça; >= 15 (~4,7 m) cai com braços de proteção
    const s = -vy; if (s < 10 || typeof player === 'undefined' || player.dead || player.car || player.trans) return false;
    const vx = player.vx || 0, vz = player.vz || 0, sp = hyp(vx, vz), d = sp > 0.5 ? [vx / sp, vz / sp] : [Math.sin(player.h), Math.cos(player.h)], k = s >= 15 ? 3.0 : 0.6 + 0.35 * (s - 10);
    player.vx = player.vz = 0; return playerHit([d[0] * k, d[1] * k], { body: 'abdomen', frac: 0.5 });
  }
  const _t = { t: 0 };
  function playerTerrain(dt, speed) {                                 // correndo ladeira abaixo muito íngreme: tropeça
    if (typeof player === 'undefined' || player.dead || player.car || player.trans || speed < 6 || player.y > gfn(player.x, player.z) + 0.15) { _t.t = Math.max(0, _t.t - dt * 2); return false; }
    const d = [player.vx / speed, player.vz / speed], g0 = gfn(player.x, player.z), g1 = gfn(player.x + d[0] * 0.8, player.z + d[1] * 0.8), slope = (g1 - g0) / 0.8;
    if (slope > -0.62) { _t.t = Math.max(0, _t.t - dt * 2); return false; }
    _t.t += dt; if (_t.t < 0.7) return false; _t.t = 0;
    return playerHit([d[0] * 1.9, d[1] * 1.9], { body: 'pelvis', frac: 0.3 });
  }
  function playerEnd(tr) { const h = tr.h; if (h && typeof Ragdoll !== 'undefined') Ragdoll.release(h); player.trans = null; player.stun = 0; }
  /* por quadro (vehicle-anim.js, no lugar de updateFoot enquanto trans.kind === 'balance'). true se tratou */
  function playerUpdate(dt) {
    const tr = player.trans, a = player.actor; if (!tr || tr.kind !== 'balance') return false;
    const h = tr.h; if (!h || !h.bc || !a || player.dead) { if (h) Ragdoll.release(h); player.trans = null; player.stun = 0; return true; }
    const bc = h.bc, ctl = bc.ctl, sc = a.group.scale.x || 1, PR = root.PhysRig; tr.t += dt;
    if (root.CharTrace) root.CharTrace.claim('player', 'balance', { mode: (CONTRACT.states[ctl.state] || CONTRACT.states.stand).trace, dt, pos: [player.x, player.y, player.z], locomotionState: ctl.state });   // trace/dono do root (char-trace.js)
    for (const e of bc.events.splice(0)) {
      if (e.type === 'impact') {                                       // vira ragdoll passivo do jogador (bike-crash.js updatePlayerThrown + Ragdoll.playerUpdate)
        h.mode = 'passive'; h.mode2 = 'ragdoll'; h.t = 0; h.air = true; h.bc = null; const v = h.rig.com().v, fr = Ragdoll.facing ? Ragdoll.facing(h) : 'front';
        Object.assign(tr, { kind: 'thrown', phase: 'fly', t: 0, rag: h, clip: 'KO_skid_front', getup: fr === 'back' ? 'getup' : 'getup_front', downT: 1.0 + Math.min(1.5, hyp(v[0], v[2]) * 0.2) });
        player.vx = v[0]; player.vz = v[2]; player.stun = Math.max(player.stun, 0.3); return true;
      }
      if (e.type === 'settled') { player.vx = ctl.v[0]; player.vz = ctl.v[1]; player.mv = hyp(ctl.v[0], ctl.v[1]); playerEnd(tr); return true; }
    }
    const phys = ctl.state === 'fall' || ctl.state === 'impact';
    if (phys && Ragdoll.pre) Ragdoll.pre(h);
    if (ctl.state === 'fall') { const pel = h.rig.body('pelvis').p; player.x = pel[0]; player.z = pel[2]; }
    else {
      player.x = ctl.c[0] - h.rootOff[0]; player.z = ctl.c[1] - h.rootOff[1];
      if (typeof pushOut === 'function') {
        const q = { x: player.x, z: player.z }, hit = pushOut(q, 0.5, nearby(q.x, q.z));
        if (hit) { ctl.c[0] += q.x - player.x; ctl.c[1] += q.z - player.z; const vn = ctl.v[0] * hit.nx + ctl.v[1] * hit.nz; if (vn < 0) { ctl.v[0] -= hit.nx * vn; ctl.v[1] -= hit.nz * vn; } player.x = q.x; player.z = q.z; }
      }
      ctl.setSurfaces(surfacesAt(player.x, player.z, null));
    }
    const gy = gfn(player.x, player.z); player.y = gy; player.vx = ctl.v[0]; player.vz = ctl.v[1]; player.vy = 0;
    a.group.visible = true; a.group.position.set(player.x, gy + a.footOffset * sc, player.z); a.group.rotation.y = player.h; if (a.ap) a.ap.update(dt);
    if (typeof plantActor === 'function') { plantActor(a, gy); a.group.position.x = player.x; a.group.position.z = player.z; }
    a.group.updateMatrixWorld(true); PR.readPose(a, h.buf);
    const out = bc.frame(dt, h.buf); if (out) PR.applyPose(a, out, h.rig);
    if ((phys || ctl.state === 'fall' || ctl.state === 'impact') && Ragdoll.post) Ragdoll.post(h);
    player.mesh.position.set(player.x, player.y, player.z); player.mesh.rotation.y = player.h;
    return true;
  }
  function playerRelease() { const tr = typeof player !== 'undefined' ? player.trans : null; if (tr && tr.kind === 'balance') playerEnd(tr); }

  Balance.game = { npcHit, npcCar, npcShove, shoveMin, npcBlast, npcShot, npcReact, npcUpdate, npcDraw, npcPost, npcRelease, npcEnd, playerHit, playerBlast, playerLand, playerTerrain, playerUpdate, playerRelease, tick, surfacesAt, makeHandle, SPEED_MAX, BIG };
  for (const k of ['npcHit', 'npcCar', 'npcShove', 'npcBlast', 'npcShot', 'npcReact', 'npcUpdate', 'npcDraw', 'npcPost', 'npcRelease', 'playerHit', 'playerBlast', 'playerLand', 'playerTerrain', 'playerUpdate', 'playerRelease', 'tick']) Balance[k] = Balance.game[k];

  root.Balance = Balance;
  if (typeof module !== 'undefined' && module.exports) module.exports = { Balance };
})(typeof globalThis !== 'undefined' ? globalThis : this);
