/* NEON COAST — IK procedural de pés: Foot Placement (terreno), Foot Locking (apoio travado no mundo), adaptação da pelve e o solver de dois ossos (joelho/cotovelo com polo)
   usado também por look-ik.js/hand-ik.js. Duas camadas:
     NeonIK     — matemática PURA (arrays [x,y,z], sem THREE): twoBone, softReach, suavizações independentes de FPS, createFootRig/stepFootRig (estado dos pés e da pelve).
                  Testada em Node (tools/test-ik.js). Funciona com `require`.
     NeonFootIK — cola com o ator do jogo (ossos THREE): lê o pé animado, roda o rig, abaixa a pelve (grupo) e resolve perna e pé. Chamada por NeonCharIK (hand-ik.js).
   Convenções: o clipe ignora o root motion; o pé "animado" é a pose depois do AnimPlayer/alinhamento da arma. O contato (apoio) vem da altura do pé no clipe: abaixo de enterH = pisou,
   acima de exitH = soltou (histerese). Enquanto travado, o alvo do pé fica fixo no mundo (ou nas coordenadas locais da plataforma: veículo/objeto móvel). Terreno: carGroundHeight(x,z)
   (altura 2.5D; não há raycast de colisor no jogo — ctx.ground aceita qualquer função (x,z)->altura, inclusive uma que faça raycast). */
'use strict';
(function (root) {
  const EPS = 1e-9;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.sqrt(dot(a, a));
  const norm = a => { const l = len(a); return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
  const dist = (a, b) => len(sub(a, b)), lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const smoothstep = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  /* suavização exponencial independente de FPS: fração do caminho percorrida em dt com constante de tempo tau */
  const expAlpha = (dt, tau) => 1 - Math.exp(-dt / Math.max(tau, 1e-6));
  const anyPerp = u => { const r = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], d = dot(r, u); return norm([r[0] - u[0] * d, r[1] - u[1] * d, r[2] - u[2] * d]); };

  /* alcance com "joelho macio": até Lmax-soft o alcance é exato; depois tende assintoticamente a Lmax (nunca estica além do comprimento dos ossos) */
  function softReach(d, Lmax, Lmin, soft) {
    if (d < Lmin) return Lmin;
    if (!(soft > 0)) return Math.min(d, Lmax * 0.99999);
    const t0 = Lmax - soft; if (d <= t0) return d;
    return t0 + soft * (1 - Math.exp(-(d - t0) / soft));
  }

  /* Two Bone IK analítico. root/mid/tip: posições atuais; target: onde o tip deve chegar; pole: vetor (qualquer, só a parte perpendicular ao eixo conta) que diz para que lado
     a junta do meio (joelho/cotovelo) dobra. opt: { soft (m, padrão 1% do comprimento), L1, L2 }. -> { mid, tip, reach, clamped, err } (comprimentos dos ossos preservados) */
  function twoBone(root_, mid, tip, target, pole, opt) {
    opt = opt || {};
    const L1 = opt.L1 || dist(mid, root_), L2 = opt.L2 || dist(tip, mid), Lmax = L1 + L2, Lmin = Math.abs(L1 - L2) + 0.02;
    let u = sub(target, root_), d = len(u);
    if (d < 1e-6) { u = [0, -1, 0]; d = 1e-6; } else u = [u[0] / d, u[1] / d, u[2] / d];
    const soft = opt.soft !== undefined ? opt.soft : 0.01 * Lmax, dd = softReach(d, Lmax, Lmin, soft);
    let p = pole ? [pole[0] - u[0] * dot(pole, u), pole[1] - u[1] * dot(pole, u), pole[2] - u[2] * dot(pole, u)] : [0, 0, 0];
    if (len(p) < 1e-6) { const cur = sub(mid, root_); p = [cur[0] - u[0] * dot(cur, u), cur[1] - u[1] * dot(cur, u), cur[2] - u[2] * dot(cur, u)]; }
    p = len(p) < 1e-6 ? anyPerp(u) : norm(p);
    const ax = (L1 * L1 - L2 * L2 + dd * dd) / (2 * dd), hh = Math.sqrt(Math.max(0, L1 * L1 - ax * ax));
    const m = [root_[0] + u[0] * ax + p[0] * hh, root_[1] + u[1] * ax + p[1] * hh, root_[2] + u[2] * ax + p[2] * hh];
    const t = [root_[0] + u[0] * dd, root_[1] + u[1] * dd, root_[2] + u[2] * dd];
    return { mid: m, tip: t, reach: dd, clamped: dd < d - 1e-6, err: dist(t, target) };
  }

  /* normal do terreno por diferença finita de uma função de altura */
  function normalAt(ground, x, z, e) {
    e = e || 0.2; const gx = (ground(x + e, z) - ground(x - e, z)) / (2 * e), gz = (ground(x, z + e) - ground(x, z - e)) / (2 * e);
    return norm([-gx, 1, -gz]);
  }
  /* há um degrau (meio-fio) sob a sola? maior diferença de altura, numa janela de 15 cm em volta do ponto, acima de thr */
  function edgeStepAt(ground, x, z, thr) { const g0 = ground(x, z), e = 0.15; return Math.max(Math.abs(ground(x + e, z) - g0), Math.abs(ground(x - e, z) - g0), Math.abs(ground(x, z + e) - g0), Math.abs(ground(x, z - e) - g0)) > thr; }
  /* inclina o vetor n (unitário) no máximo maxAng rad em relação a "cima" */
  function limitTilt(n, maxAng) {
    const ang = Math.acos(clamp(n[1], -1, 1)); if (ang <= maxAng || ang < 1e-6) return n;
    const t = maxAng / ang, s = Math.sin(ang), a = Math.sin((1 - t) * ang) / s, b = Math.sin(t * ang) / s;
    return norm([n[0] * b, a + n[1] * b, n[2] * b]);
  }
  /* plataforma móvel: { id, pos:[x,y,z], yaw } (rotação em torno de Y; x' = x cos + z sin) */
  function platToWorld(pf, l) { if (!pf) return [l[0], l[1], l[2]]; const c = Math.cos(pf.yaw || 0), s = Math.sin(pf.yaw || 0); return [pf.pos[0] + c * l[0] + s * l[2], pf.pos[1] + l[1], pf.pos[2] - s * l[0] + c * l[2]]; }
  function platToLocal(pf, w) { if (!pf) return [w[0], w[1], w[2]]; const c = Math.cos(pf.yaw || 0), s = Math.sin(pf.yaw || 0), dx = w[0] - pf.pos[0], dz = w[2] - pf.pos[2]; return [c * dx - s * dz, w[1] - pf.pos[1], s * dx + c * dz]; }

  /* ---------------------------------------------------------------- rig dos pés (puro) */
  const FOOT_DEFAULTS = {
    enterH: 0.035, exitH: 0.07,        // altura do pé animado (acima da altura do tornozelo plantado) para pisar / soltar
    maxHv: 0.6,                        // só trava se o pé não estiver subindo mais rápido que isso (m/s)
    maxDrift: 0.22,                    // se o pé animado se afasta do ponto travado além disso, solta (passo)
    reachRelease: 0.95,                // solta o travamento quando o quadril chega a esta fração do comprimento da perna (o pé não pode ser esticado)
    cooldown: 0.25,                    // depois de soltar por deriva, espera antes de travar de novo
    lockIn: 0.07, lockOut: 0.12,       // tempo (s) para o peso do travamento entrar/sair
    weightIn: 0.15, weightOut: 0.25,   // tempo (s) de entrada/saída do IK inteiro (parado/andando/no ar/em veículo)
    maxTilt: 0.45,                     // inclinação máxima do pé em relação ao plano (rad)
    pelvisTau: 0.07, rootTau: 0.07,    // suavização da pelve e do degrau de altura do corpo
    pelvisMin: -0.45, pelvisMax: 0.30, // limites do deslocamento vertical da pelve (m)
    bendMax: 0.22, reachK: 0.985,      // desnível entre os pés: a perna mais alta pode se dobrar até bendMax (m) e a mais baixa estica até reachK*comprimento; além disso a pelve não vai (o pé pendura em vez de agachar demais)
    edgeStep: 0.12,                    // degrau de chão (m, numa janela de 15 cm) acima do qual a sola fica plana em vez de inclinar (meio-fio/borda)
    hRefRise: 0.01, hRefMax: 0.05      // calibração: altura em que o clipe realmente planta o tornozelo
  };
  function newFoot() { return { lock: false, lw: 0, lx: 0, lg: 0, lz: 0, ln: [0, 1, 0], hPrev: null, hRef: 0, cool: 0 }; }
  function createFootRig(cfg) {
    const mk = () => ({ target: [0, 0, 0], n: [0, 1, 0], tiltW: 0, lockW: 0, locked: false, need: 0, anim: [0, 0, 0] });
    return { cfg: Object.assign({}, FOOT_DEFAULTS, cfg || {}), w: 0, wl: 0, active: false, pelvis: 0, vis: 0, platId: null, plat: null, feet: [newFoot(), newFoot()], out: { active: false, w: 0, pelvis: 0, feet: [mk(), mk()] } };
  }
  function resetRig(rig, gy) { rig.pelvis = 0; rig.vis = gy; rig.platId = null; rig.plat = null; rig.feet = [newFoot(), newFoot()]; }
  const flat0 = () => 0;
  /* um passo do rig. inp: { enabled, gy (altura do chão sob o ator), ankleH (m: altura do tornozelo com o pé plano no chão), ground(x,z), platform|null,
        feet:[[x,y,z] pé esquerdo animado em mundo, idem direito], hips?:[[x,y,z],[x,y,z]] quadris em mundo + legMax? (coxa+canela): libera o travamento antes de a perna esticar }.
     -> out { active, w (peso geral), pelvis (deslocamento vertical, m), feet:[{ target (mundo), n (normal limitada), tiltW, lockW, locked, need }] } (o objeto é reaproveitado) */
  function stepFootRig(rig, dt, inp) {
    const c = rig.cfg, out = rig.out; dt = clamp(dt, 1e-4, 0.1);
    const gy = inp.gy, ankleH = inp.ankleH, ground = inp.ground || flat0, pf = inp.platform || null;
    if (!rig.active) { if (!inp.enabled) { out.active = false; return out; } resetRig(rig, gy); rig.active = true; rig.wl = 0; }
    rig.wl = clamp(rig.wl + (inp.enabled ? dt / c.weightIn : -dt / c.weightOut), 0, 1); rig.w = smoothstep(rig.wl);
    if (!inp.enabled && rig.wl <= 0) { rig.active = false; rig.w = 0; out.active = false; return out; }
    const pid = pf ? pf.id : null;
    if (pid !== rig.platId) { for (const f of rig.feet) if (f.lw > 0) { const l = platToLocal(pf, platToWorld(rig.plat, [f.lx, f.lg, f.lz])); f.lx = l[0]; f.lg = l[1]; f.lz = l[2]; } rig.platId = pid; }
    rig.plat = pf;
    let sumNeed = 0, minPlanted = Infinity, pw = 0;
    const gAs = [ground(inp.feet[0][0], inp.feet[0][2]), ground(inp.feet[1][0], inp.feet[1][2])], idealP = clamp(Math.min(gAs[0], gAs[1]) - gy, c.pelvisMin, c.pelvisMax);   // pelve que o corpo vai assumir (para testar o alcance da perna)
    for (let i = 0; i < 2; i++) {
      const f = rig.feet[i], P = inp.feet[i], o = out.feet[i];
      const h = P[1] - gy - ankleH, first = f.hPrev === null, hv = first ? 0 : (h - f.hPrev) / dt; f.hPrev = h;
      f.hRef = first ? clamp(h, 0, c.hRefMax) : clamp(Math.min(h, f.hRef + c.hRefRise * dt), 0, c.hRefMax);   // calibra: sobe devagar, desce na hora
      const hRel = h - f.hRef; f.cool -= dt;
      if (f.lock) {
        const lw = platToWorld(pf, [f.lx, f.lg, f.lz]), drift = Math.hypot(P[0] - lw[0], P[2] - lw[2]);
        let far = false;
        if (inp.hips && inp.legMax) { const H = inp.hips[i], dx = lw[0] - H[0], dy = lw[1] + ankleH - (H[1] + idealP), dz = lw[2] - H[2]; far = Math.sqrt(dx * dx + dy * dy + dz * dz) > c.reachRelease * inp.legMax; }
        if (hRel > c.exitH || drift > c.maxDrift || far) { f.lock = false; if (drift > c.maxDrift) f.cool = c.cooldown; else if (far) f.cool = 0.1; }
      } else if (f.cool <= 0 && hRel < c.enterH && hv <= c.maxHv) {                   // pisou: trava no ponto onde o pé animado está agora
        f.lock = true; const l = platToLocal(pf, [P[0], gAs[i], P[2]]); f.lx = l[0]; f.lg = l[1]; f.lz = l[2];
        f.ln = pf || edgeStepAt(ground, P[0], P[2], c.edgeStep) ? [0, 1, 0] : limitTilt(normalAt(ground, P[0], P[2]), c.maxTilt);
      }
      f.lw = f.lock ? Math.min(1, f.lw + dt / c.lockIn) : Math.max(0, f.lw - dt / c.lockOut);
      const lockW = smoothstep(f.lw), gA = gAs[i];
      let tgt = [P[0], P[1] + (gA - gy), P[2]], gU = gA;                              // balanço: o pé segue o relevo
      if (f.lw > 0) {
        const lw = platToWorld(pf, [f.lx, f.lg, f.lz]);
        tgt = lerp3(tgt, [lw[0], lw[1] + ankleH + Math.max(0, hRel), lw[2]], lockW); gU = gA + (lw[1] - gA) * lockW;
      }
      const fin = lerp3(P, tgt, rig.w);
      o.target[0] = fin[0]; o.target[1] = fin[1]; o.target[2] = fin[2]; o.anim[0] = P[0]; o.anim[1] = P[1]; o.anim[2] = P[2];
      o.n = f.lw > 0 ? f.ln : [0, 1, 0]; o.tiltW = lockW * rig.w; o.lockW = lockW; o.locked = f.lock; o.need = gU - gy;
      sumNeed += o.need; if (f.lw > 0.05) { minPlanted = Math.min(minPlanted, o.need); pw = Math.max(pw, lockW); }
    }
    const mean = sumNeed / 2; let tp = minPlanted < Infinity ? mean + (minPlanted - mean) * pw : mean;
    if (inp.hips && inp.legMax) {                                                  // alcance (desnível entre os pés): a pelve só sobe até a perna do pé mais baixo esticar e só desce até a do pé mais alto dobrar bendMax
      const n0 = out.feet[0].need, n1 = out.feet[1].need, lo = Math.max(n0, n1) - c.bendMax; let hi = Infinity;
      for (let i = 0; i < 2; i++) {
        const H = inp.hips[i], P = inp.feet[i], dx = P[0] - H[0], dz = P[2] - H[2], R = c.reachK * inp.legMax, vert = Math.sqrt(Math.max(0, R * R - dx * dx - dz * dz));
        hi = Math.min(hi, out.feet[i].need + vert - (H[1] - (gy + ankleH + rig.feet[i].hRef)));      // folga vertical da perna i = alcance - altura atual do quadril acima do tornozelo plantado
      }
      const cl = Math.min(Math.max(tp, lo), Math.max(hi, lo)), sw = smoothstep((Math.abs(n0 - n1) - 0.02) / 0.05);        // só com desnível entre os pés (meio-fio/escada); em plano vale o cálculo de antes (a marcha já usa a perna quase esticada)
      tp += (cl - tp) * sw;
    }
    tp = clamp(tp, c.pelvisMin, c.pelvisMax);     // pelve acompanha o pé de apoio mais baixo (mistura contínua com o peso do travamento)
    rig.pelvis += (tp - rig.pelvis) * expAlpha(dt, c.pelvisTau);
    if (Math.abs(gy - rig.vis) > 1) rig.vis = gy; else rig.vis += (gy - rig.vis) * expAlpha(dt, c.rootTau);       // degrau de altura do corpo (STEP_UP) vira rampa suave
    const lag = clamp(rig.vis - gy, -0.4, 0.4);
    out.active = true; out.w = rig.w; out.pelvis = (rig.pelvis + lag) * rig.w;
    return out;
  }

  const NeonIK = { edgeStepAt, clamp, expAlpha, smoothstep, softReach, twoBone, normalAt, limitTilt, platToWorld, platToLocal, FOOT_DEFAULTS, createFootRig, stepFootRig, vec: { sub, add, mul, dot, len, norm, dist, lerp3 } };

  /* ---------------------------------------------------------------- cola com o ator THREE */
  let G = null;
  const tmp = () => G || (G = (() => { const T = root.THREE; return { vS: new T.Vector3(), vE: new T.Vector3(), vW: new T.Vector3(), qa: new T.Quaternion(), qb: new T.Quaternion(), qc: new T.Quaternion(), qd: new T.Quaternion(), va: new T.Vector3(), vb: new T.Vector3(), m4: new T.Matrix4(), up: new T.Vector3(0, 1, 0) }; })());
  function rotBoneWorld(g, bone, q) { bone.parent.getWorldQuaternion(g.qc); bone.quaternion.premultiply(g.qd.copy(g.qc).invert().multiply(q).multiply(g.qc)); }
  /* Resolve uma cadeia ombro-cotovelo-mão / coxa-joelho-pé até tgt ([x,y,z] mundo). Assume matrizes do ator atualizadas; deixa as matrizes das juntas atualizadas.
     o: { hint:[x,y,z] direção mundo para onde o joelho/cotovelo aponta, hintK (m, peso do hint, padrão 0.04), soft }. -> erro (m) entre o osso final e tgt (depois do alcance limitado) */
  function applyChain(b1, b2, b3, tgt, o) {
    const g = tmp(); o = o || {};
    g.vS.setFromMatrixPosition(b1.matrixWorld); g.vE.setFromMatrixPosition(b2.matrixWorld); g.vW.setFromMatrixPosition(b3.matrixWorld);
    const S = [g.vS.x, g.vS.y, g.vS.z], E = [g.vE.x, g.vE.y, g.vE.z], W = [g.vW.x, g.vW.y, g.vW.z];
    let pole = sub(E, S); if (o.hint) { const k = o.hintK === undefined ? 0.04 : o.hintK; pole = add(pole, mul(o.hint, k)); }
    const r = twoBone(S, E, W, tgt, pole, { soft: o.soft });
    g.va.set(E[0] - S[0], E[1] - S[1], E[2] - S[2]).normalize(); g.vb.set(r.mid[0] - S[0], r.mid[1] - S[1], r.mid[2] - S[2]).normalize();
    rotBoneWorld(g, b1, g.qa.setFromUnitVectors(g.va, g.vb)); b1.updateMatrixWorld(true);
    g.vE.setFromMatrixPosition(b2.matrixWorld); g.vW.setFromMatrixPosition(b3.matrixWorld);
    g.va.copy(g.vW).sub(g.vE).normalize(); g.vb.set(r.tip[0] - g.vE.x, r.tip[1] - g.vE.y, r.tip[2] - g.vE.z).normalize();
    rotBoneWorld(g, b2, g.qa.setFromUnitVectors(g.va, g.vb)); b2.updateMatrixWorld(true);
    return r.err;
  }
  /* altura (m, escala 1) do osso do pé acima do chão na pose de repouso (o menor Y da malha = chão).
     Compõe as matrizes LOCAIS do manifesto pela hierarquia (info[i].local/parent): a matriz inversa de bind do GTA fica num espaço de esqueleto girado (o "Y" dela é o eixo lateral:
     +0,17 no pé esquerdo e -0,17 no direito), então usá-la dava média 0 -> ankleH preso no teto 0,25 m, o alvo do pé subia ~15 cm do chão e a perna dobrava ("cavalinho").
     Sem info[].local (esqueletos sintéticos de teste) usa o inverso da bind, que ali é a posição de mundo. */
  function ankleHeight(a) {
    if (a._fikH !== undefined) return a._fikH;
    let h = 0.1;
    try {
      const T = root.THREE, g = tmp(), man = a.type && a.type.man; let s = 0, n = 0;
      const world = i => { const inf = a.info[i], m = new T.Matrix4().fromArray(inf.local); return inf.parent >= 0 ? world(inf.parent).multiply(m) : m; };
      for (const nm of ['lfoot', 'rfoot']) {
        const i = a.index[nm], inf = a.info[i]; if (!inf) continue;
        if (inf.local) { s += world(i).elements[13]; n++; }
        else if (inf.inverse) { g.m4.fromArray(inf.inverse).invert(); s += g.m4.elements[13]; n++; }
      }
      if (n && man && typeof man.minY === 'number') h = s / n - man.minY;
    } catch (e) { /* mantém o padrão */ }
    return a._fikH = clamp(h, 0.03, 0.25);
  }
  const CH = [['lthigh', 'lcalf', 'lfoot'], ['rthigh', 'rcalf', 'rfoot']];
  const defaultGround = () => typeof root.carGroundHeight === 'function' ? root.carGroundHeight : null;
  /* ctx: { dt, groundY (o mesmo que plantActor recebe), enabled (IK ligado), ground(x,z)?, platform?, noPlant? (quem chama já assentou o ator) }.
     Assenta o ator (plantActor) e aplica pelve + pés. -> true se assumiu o assentamento (quem chama NÃO deve chamar plantActor de novo) */
  function updateFeet(a, ctx) {
    if (!a || !a.group || !a.bones) return false;
    const st = a._fik || (a._fik = { rig: createFootRig(), pelvis: 0 }), rig = st.rig;
    if (!ctx.enabled && !rig.active) { st.pelvis = 0; return false; }
    const bs = [], hs = [];
    for (let i = 0; i < 2; i++) { const t = a.bones[a.index[CH[i][0]]], c = a.bones[a.index[CH[i][1]]], f = a.bones[a.index[CH[i][2]]]; if (!t || !c || !f) return false; bs.push([t, c, f]); }
    const T = root.THREE, g = tmp(), gy = ctx.groundY;
    if (!ctx.noPlant && typeof root.plantActor === 'function') root.plantActor(a, gy);
    a.group.updateMatrixWorld(true);
    const sc = a.group.scale.x || 1, P = [], Q = [];
    if (!st.Q) st.Q = [new T.Quaternion(), new T.Quaternion()];
    for (let i = 0; i < 2; i++) { g.va.setFromMatrixPosition(bs[i][2].matrixWorld); P.push([g.va.x, g.va.y, g.va.z]); Q.push(bs[i][2].getWorldQuaternion(st.Q[i])); }
    const gr = ctx.ground || defaultGround() || (() => gy), H = [];
    for (let i = 0; i < 2; i++) { g.va.setFromMatrixPosition(bs[i][0].matrixWorld); H.push([g.va.x, g.va.y, g.va.z]); }
    g.va.setFromMatrixPosition(bs[0][1].matrixWorld); g.vb.setFromMatrixPosition(bs[0][0].matrixWorld); g.vS.setFromMatrixPosition(bs[0][2].matrixWorld);
    const legMax = g.va.distanceTo(g.vb) + g.va.distanceTo(g.vS);
    const r = stepFootRig(rig, ctx.dt, { enabled: ctx.enabled, gy, ankleH: ankleHeight(a) * sc, ground: gr, platform: ctx.platform || null, feet: P, hips: H, legMax });
    if (!r.active) { st.pelvis = 0; return !ctx.noPlant; }
    st.pelvis = r.pelvis; a.group.position.y += r.pelvis; a.group.updateMatrixWorld(true);
    g.va.set(0, 0, 1).applyQuaternion(a.group.getWorldQuaternion(g.qa)); const fwd = [g.va.x, g.va.y, g.va.z];
    for (let i = 0; i < 2; i++) {
      const o = r.feet[i], f = bs[i][2]; g.vb.setFromMatrixPosition(f.matrixWorld);
      if (Math.abs(o.target[0] - g.vb.x) + Math.abs(o.target[1] - g.vb.y) + Math.abs(o.target[2] - g.vb.z) > 5e-4) applyChain(bs[i][0], bs[i][1], f, o.target, { hint: fwd });
      if (o.tiltW > 0.01) {                                                           // pé acompanha a inclinação do terreno (sola paralela ao plano, limite maxTilt)
        g.qa.setFromUnitVectors(g.up, g.vb.set(o.n[0], o.n[1], o.n[2])); g.qb.identity().slerp(g.qa, o.tiltW); g.qb.multiply(Q[i]);
        f.parent.getWorldQuaternion(g.qc); f.quaternion.copy(g.qc.invert().multiply(g.qb)); f.updateMatrixWorld(true);
      } else if (o.lockW > 0.01 || r.w > 0.01) { f.parent.getWorldQuaternion(g.qc); f.quaternion.copy(g.qc.invert().multiply(Q[i])); f.updateMatrixWorld(true); }   // mantém a orientação animada do pé no mundo
    }
    return true;
  }
  const NeonFootIK = { update: updateFeet, applyChain, ankleHeight, defaultGround };

  root.NeonIK = NeonIK; root.NeonFootIK = NeonFootIK;
  if (typeof module !== 'undefined' && module.exports) module.exports = { NeonIK, NeonFootIK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
