/* NEON COAST — IK procedural de pés: Foot Placement (terreno), Foot Locking (apoio travado no mundo), adaptação da pelve e o solver de dois ossos (joelho/cotovelo com polo)
   usado também por look-ik.js/hand-ik.js. Duas camadas:
     NeonIK     — matemática PURA (arrays [x,y,z], sem THREE): twoBone, softReach, suavizações independentes de FPS, createFootRig/stepFootRig (estado dos pés e da pelve).
                  Testada em Node (tools/test-ik.js). Funciona com `require`.
     NeonFootIK — cola com o ator do jogo (ossos THREE): lê o pé animado, roda o rig, abaixa a pelve (grupo) e resolve perna e pé. Chamada por NeonCharIK (hand-ik.js).
   Convenções: o clipe ignora o root motion; o pé "animado" é a pose depois do AnimPlayer/alinhamento da arma. O contato (apoio) vem da altura do pé no clipe: abaixo de enterH = pisou,
   acima de exitH = soltou (histerese). Enquanto travado, o alvo do pé fica fixo no mundo (ou nas coordenadas locais da plataforma: veículo/objeto móvel). Terreno: carGroundHeight(x,z)
   (altura 2.5D; não há raycast de colisor no jogo — ctx.ground aceita qualquer função (x,z)->altura, inclusive uma que faça raycast).
   P3 (Character Dynamics V2, seção 6): sondagem do solo por CALCANHAR e PONTA (normal pela linha calcanhar-ponta + lateral; borda detectada -> sola plana sobre o ponto mais alto); fase de apoio por EVENTOS do clipe
   (footL/footR, _plant/_lift) ou por CURVA de contato do clipe (aprendida da altura do pé por fase, com histerese) e, sem nenhuma das duas, pela altura (como antes); subida de degrau do corpo suavizada
   na pelve/offset visual (rig.vis, com limite de velocidade); erros de pé (deriva, penetração, resíduo do solver) por quadro em a._fik.errors e no CharTrace (footErrors). */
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
    if (!(soft > 0)) return Math.min(d, Lmax - Math.min(1e-3, Lmax * 0.01));
    const t0 = Lmax - soft; if (d <= t0) return d;
    return t0 + soft * (1 - Math.exp(-(d - t0) / soft));
  }

  /* Two Bone IK analítico. root/mid/tip: posições atuais; target: onde o tip deve chegar; pole: vetor (qualquer, só a parte perpendicular ao eixo conta) que diz para que lado
     a junta do meio (joelho/cotovelo) dobra. opt: { soft (m, padrão 1% do comprimento), L1, L2 }. -> { mid, tip, reach, clamped, err } (comprimentos dos ossos preservados) */
  function twoBone(root_, mid, tip, target, pole, opt) {
    opt = opt || {};
    const L1 = opt.L1 || dist(mid, root_), L2 = opt.L2 || dist(tip, mid), Lmax = L1 + L2, EPSL = opt.eps !== undefined ? opt.eps : 0.001, Lmin = Math.abs(L1 - L2) + Math.max(0.02, EPSL);   // clamp do alcance: [|L1-L2|+eps, L1+L2-eps]
    let u = sub(target, root_), d = len(u);
    if (d < 1e-6) { u = [0, -1, 0]; d = 1e-6; } else u = [u[0] / d, u[1] / d, u[2] / d];
    const soft = opt.soft !== undefined ? opt.soft : 0.01 * Lmax, dd = Math.min(softReach(d, Lmax, Lmin, soft), Lmax - EPSL);
    let p = pole ? [pole[0] - u[0] * dot(pole, u), pole[1] - u[1] * dot(pole, u), pole[2] - u[2] * dot(pole, u)] : [0, 0, 0];
    if (len(p) < 1e-6) { const cur = sub(mid, root_); p = [cur[0] - u[0] * dot(cur, u), cur[1] - u[1] * dot(cur, u), cur[2] - u[2] * dot(cur, u)]; }
    if (len(p) < 2e-3 && opt.prevPole) { const q = opt.prevPole, k = dot(q, u); p = [q[0] - u[0] * k, q[1] - u[1] * k, q[2] - u[2] * k]; }   // perna quase esticada: o plano do joelho do quadro anterior (sem virar)
    p = len(p) < 1e-6 ? anyPerp(u) : norm(p);
    const ax = (L1 * L1 - L2 * L2 + dd * dd) / (2 * dd), hh = Math.sqrt(Math.max(0, L1 * L1 - ax * ax));
    const m = [root_[0] + u[0] * ax + p[0] * hh, root_[1] + u[1] * ax + p[1] * hh, root_[2] + u[2] * ax + p[2] * hh];
    const t = [root_[0] + u[0] * dd, root_[1] + u[1] * dd, root_[2] + u[2] * dd];
    return { mid: m, tip: t, reach: dd, clamped: dd < d - 1e-6, err: dist(t, target), pole: p };
  }

  /* normal do terreno por diferença finita de uma função de altura */
  function normalAt(ground, x, z, e) {
    e = e || 0.2; const gx = (ground(x + e, z) - ground(x - e, z)) / (2 * e), gz = (ground(x, z + e) - ground(x, z - e)) / (2 * e);
    return norm([-gx, 1, -gz]);
  }
  /* há um degrau (meio-fio) sob a sola? maior diferença de altura, numa janela de 15 cm em volta do ponto, acima de thr */
  function edgeStepAt(ground, x, z, thr) { const g0 = ground(x, z), e = 0.15; return Math.max(Math.abs(ground(x + e, z) - g0), Math.abs(ground(x - e, z) - g0), Math.abs(ground(x, z + e) - g0), Math.abs(ground(x, z - e) - g0)) > thr; }
  /* sondagem da sola por calcanhar e ponta. pr = { heel:[x,z], toe:[x,z] } (opcional; sem ele vale o ponto do tornozelo, como antes). -> { g (altura do chão sob a sola), n (normal), edge (há degrau sob o pé) }
     Em borda (diferença de altura entre calcanhar/ponta/tornozelo > edgeStep) a sola fica plana sobre o ponto MAIS ALTO (nenhum ponto da sola atravessa); em rampa o pé inclina pela
     normal (inclinação ao longo do pé vinda de calcanhar-ponta; lateral por duas amostras ao lado do tornozelo). */
  function soleGround(ground, P, pr, edgeThr) {
    const gA = ground(P[0], P[2]);
    if (!pr) { const edge = edgeStepAt(ground, P[0], P[2], edgeThr); return { g: gA, n: edge ? [0, 1, 0] : normalAt(ground, P[0], P[2]), edge }; }
    const gH = ground(pr.heel[0], pr.heel[1]), gT = ground(pr.toe[0], pr.toe[1]), hi = Math.max(gA, gH, gT), lo = Math.min(gA, gH, gT);
    const edge = hi - lo > edgeThr || edgeStepAt(ground, P[0], P[2], edgeThr);
    if (edge) return { g: hi, n: [0, 1, 0], edge: true };
    let dx = pr.toe[0] - pr.heel[0], dz = pr.toe[1] - pr.heel[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
    const sf = (gT - gH) / L, e = 0.08, sl = (ground(P[0] - dz * e, P[2] + dx * e) - ground(P[0] + dz * e, P[2] - dx * e)) / (2 * e);   // lateral = (-dz, dx)
    const gx = dx * sf + (-dz) * sl, gz = dz * sf + dx * sl;
    return { g: gA, n: norm([-gx, 1, -gz]), edge: false };
  }
  /* CURVA DE CONTATO do clipe (fase de apoio por clipe). Duas fontes, na ordem: eventos do clipe e curva aprendida da altura do pé por fase. */
  const EV_PLANT = ['', '_plant', '_down', '_strike'], EV_LIFT = ['_lift', '_up', '_off', '_toeoff'];
  /* eventos [{t,name}] de um clipe de duração dur; foot 'L'|'R'. footL/footL_plant = pé pisa; footL_lift/_up/_off = pé solta. -> true (apoio) | false (balanço) | null (sem eventos desse pé) */
  function stanceFromEvents(events, t, dur, foot) {
    if (!events || !events.length || !(dur > 0)) return null;
    const base = 'foot' + foot, list = [];
    for (const e of events) { if (!e || typeof e.name !== 'string' || e.name.indexOf(base) !== 0) continue; const suf = e.name.slice(base.length); const pl = EV_PLANT.indexOf(suf) >= 0, li = EV_LIFT.indexOf(suf) >= 0; if (pl || li) list.push({ t: e.t, plant: pl }); }
    if (!list.length) return null;
    list.sort((a, b) => a.t - b.t); const tt = ((t % dur) + dur) % dur; let cur = list[list.length - 1];   // antes do primeiro evento vale o último do ciclo anterior
    for (const e of list) if (e.t <= tt) cur = e;
    return cur.plant;
  }
  const CURVE_BINS = 32;
  function createCurve(bins) { bins = bins || CURVE_BINS; return { n: bins, h: new Array(bins).fill(Infinity), cnt: new Array(bins).fill(0), min: Infinity, prev: null }; }
  /* observa a altura h (m, acima do tornozelo plantado) do pé na fase ph [0,1) do clipe */
  function curveObserve(cv, ph, h) { const b = Math.min(cv.n - 1, Math.max(0, Math.floor((ph - Math.floor(ph)) * cv.n))); if (h < cv.h[b]) cv.h[b] = h; cv.cnt[b]++; if (h < cv.min) cv.min = h; }
  /* -> true | false | null (cobertura < 85% das fases: curva ainda não confiável). Histerese: entra abaixo de enterH acima do mínimo do ciclo, sai acima de exitH. */
  function curveStance(cv, ph, enterH, exitH) {
    let seen = 0; for (let i = 0; i < cv.n; i++) if (cv.cnt[i] > 0) seen++;
    if (seen < cv.n * 0.85) return null;
    const b = Math.min(cv.n - 1, Math.max(0, Math.floor((ph - Math.floor(ph)) * cv.n)));
    let h = cv.h[b]; if (!isFinite(h)) { for (let k = 1; k < cv.n && !isFinite(h); k++) { const a = cv.h[(b + k) % cv.n], d = cv.h[(b - k + cv.n) % cv.n]; if (isFinite(a)) h = a; else if (isFinite(d)) h = d; } }
    const rel = h - cv.min; cv.prev = cv.prev === true ? rel < exitH : rel < enterH; return cv.prev;
  }
  /* percentil (0..1) de uma lista de números (interpolação linear) */
  function percentile(list, q) { if (!list.length) return 0; const a = list.slice().sort((x, y) => x - y), k = (a.length - 1) * q, i = Math.floor(k), f = k - i; return a[i] + (a[Math.min(a.length - 1, i + 1)] - a[i]) * f; }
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
    maxHs: 0.8, maxHsK: 0.3,           // só trava se o pé animado já assentou: velocidade horizontal dele sobre a superfície <= max(maxHs, maxHsK * velocidade do corpo). Sem isto o lock pegava o fim do balanço (pé baixo mas ainda a 2x a velocidade do corpo), estourava maxDrift em 3 quadros e o cooldown comia o apoio inteiro
    maxDrift: 0.30,                    // se o pé animado se afasta do ponto travado além disso, solta (passo)
    reachRelease: 0.995,               // solta o travamento quando o quadril chega a esta fração do comprimento da perna (o pé não pode ser esticado)
    cooldown: 0.25,                    // depois de soltar por deriva, espera antes de travar de novo
    lockIn: 0.07, lockOut: 0.12,       // tempo (s) para o peso do travamento entrar/sair
    lockSlip: 0.01,                    // P9: deslocamento (m) tolerado do pé final durante a rampa de ENTRADA do lock. O pé animado ainda anda a hs m/s quando pisa; a rampa lockIn deixava o pé final acompanhar ~hs*lockIn/2 (4,5 cm a 1,3 m/s). A rampa efetiva = min(lockIn, 2*lockSlip/hs), no mínimo 1 quadro: pé lento = rampa suave de antes; pé rápido = trava logo
    weightIn: 0.15, weightOut: 0.25,   // tempo (s) de entrada/saída do IK inteiro (parado/andando/no ar/em veículo)
    maxTilt: 0.45,                     // inclinação máxima do pé em relação ao plano (rad)
    pelvisTau: 0.07, rootTau: 0.07,    // suavização da pelve e do degrau de altura do corpo
    pelvisMin: -0.45, pelvisMax: 0.30, // limites do deslocamento vertical da pelve (m)
    bendMax: 0.22, reachK: 0.985,      // desnível entre os pés: a perna mais alta pode se dobrar até bendMax (m) e a mais baixa estica até reachK*comprimento; além disso a pelve não vai (o pé pendura em vez de agachar demais)
    edgeStep: 0.12,                    // degrau de chão (m, numa janela de 15 cm) acima do qual a sola fica plana em vez de inclinar (meio-fio/borda)
    lockRef: 0,                        // 1 = o tornozelo travado só é fixado em x/z (e no chão do contato): a altura acima dele segue a do CLIPE; 0 = força ankleH (comportamento antigo)
    hRefRise: 0.01, hRefMax: 0.05,     // calibração: altura em que o clipe realmente planta o tornozelo
    visRise: 1.2                       // velocidade máxima de SUBIDA visual dos quadris (m/s): a raiz do motor sobe de uma vez no degrau; a suavização fica na pelve/offset visual, o motor não muda
  };
  function newFoot() { return { pLoc: null, lock: false, lw: 0, lx: 0, lg: 0, lz: 0, ln: [0, 1, 0], hPrev: null, hRef: 0, cool: 0 }; }
  function createFootRig(cfg) {
    const mk = () => ({ target: [0, 0, 0], n: [0, 1, 0], tiltW: 0, lockW: 0, locked: false, need: 0, anim: [0, 0, 0], lockPt: null, g: 0, edge: false, stance: 'height', planted: false });
    return { cfg: Object.assign({}, FOOT_DEFAULTS, cfg || {}), w: 0, wl: 0, active: false, pelvis: 0, vis: 0, absV: null, platId: null, plat: null, feet: [newFoot(), newFoot()], out: { active: false, w: 0, pelvis: 0, feet: [mk(), mk()] } };
  }
  function resetRig(rig, gy) { rig.pelvis = 0; rig.vis = gy; rig.absV = null; rig.platId = null; rig.plat = null; rig.feet = [newFoot(), newFoot()]; }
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
    let bodyV = 0;                                                                   // velocidade horizontal do corpo sobre a superfície (m/s), dos quadris
    if (inp.hips) { const hl = platToLocal(pf, [(inp.hips[0][0] + inp.hips[1][0]) / 2, 0, (inp.hips[0][2] + inp.hips[1][2]) / 2]); if (rig.bLoc && pid === rig.bPid) { bodyV = Math.hypot(hl[0] - rig.bLoc[0], hl[2] - rig.bLoc[2]) / dt; rig.hd = [(hl[0] - rig.bLoc[0]), (hl[2] - rig.bLoc[2])]; } else rig.hd = null; rig.bLoc = hl; rig.bPid = pid; } else rig.bLoc = null;
    let sumNeed = 0, minPlanted = Infinity, pw = 0;
    const sgs = [soleGround(ground, inp.feet[0], inp.probe && inp.probe[0], c.edgeStep), soleGround(ground, inp.feet[1], inp.probe && inp.probe[1], c.edgeStep)], gAs = [sgs[0].g, sgs[1].g], idealP = clamp(Math.min(gAs[0], gAs[1]) - gy, c.pelvisMin, c.pelvisMax);   // pelve que o corpo vai assumir (para testar o alcance da perna)
    for (let i = 0; i < 2; i++) {
      const f = rig.feet[i], P = inp.feet[i], o = out.feet[i], stA = inp.stance ? inp.stance[i] : null;   // fase de apoio do clipe (true apoio, false balanço, null sem dado)
      const h = P[1] - gy - ankleH, first = f.hPrev === null, hv = first ? 0 : (h - f.hPrev) / dt; f.hPrev = h;
      const pl = platToLocal(pf, P), hs = f.pLoc && f.pId === pid ? Math.hypot(pl[0] - f.pLoc[0], pl[2] - f.pLoc[2]) / dt : 0; f.pLoc = pl; f.pId = pid;      // velocidade horizontal do pé animado sobre a superfície
      f.hRef = first ? clamp(h, 0, c.hRefMax) : clamp(Math.min(h, f.hRef + c.hRefRise * dt), 0, c.hRefMax);   // calibra: sobe devagar, desce na hora
      const hRel = h - f.hRef; f.cool -= dt;
      const yOff = c.lockRef ? P[1] - gy : ankleH + Math.max(0, hRel);                  // altura do tornozelo travado acima do chão do ponto de contato: a do CLIPE (a pose do quadril é a do clipe; forçar ankleH deixava a perna, já esticada no apoio, fora de alcance e o lock soltava)
      if (f.lock) {
        const lw = platToWorld(pf, [f.lx, f.lg, f.lz]), drift = Math.hypot(P[0] - lw[0], P[2] - lw[2]);
        let far = false;
        if (inp.hips && inp.legMax) { const H = inp.hips[i], hd = rig.hd || [0, 0], dx = lw[0] - H[0] - hd[0] * 0.25, dy = lw[1] + yOff - (H[1] + idealP), dz = lw[2] - H[2] - hd[1] * 0.25; /* P9: quadril do PRÓXIMO quadro (anda hd por quadro): a 9 m/s o pé travado passava do alcance (2,4 cm de erro de solver) antes de o lock soltar */ far = Math.sqrt(dx * dx + dy * dy + dz * dz) > c.reachRelease * inp.legMax; }
        if (hRel > c.exitH || drift > c.maxDrift || far || stA === false) { f.lock = false; f.why = stA === false ? 'swing' : hRel > c.exitH ? 'height' : drift > c.maxDrift ? 'drift' : 'reach'; f.drift = drift; if (drift > c.maxDrift) f.cool = c.cooldown; else if (far) f.cool = 0.1; }
      } else if (f.cool <= 0 && stA !== false && (stA === true || hv <= c.maxHv) && hs <= Math.max(c.maxHs, c.maxHsK * bodyV) && hRel < (stA === true ? c.exitH * 0.8 : c.enterH)) {                   // pisou: trava no ponto onde o pé animado está agora
        f.lock = true; const l = platToLocal(pf, [P[0], gAs[i], P[2]]); f.lx = l[0]; f.lg = l[1]; f.lz = l[2];
        f.ln = pf || sgs[i].edge ? [0, 1, 0] : limitTilt(sgs[i].n, c.maxTilt);
      }
      f.lw = f.lock ? Math.min(1, f.lw + dt / clamp(2 * c.lockSlip / Math.max(hs, 1e-3), 1e-3, c.lockIn)) : Math.max(0, f.lw - dt / c.lockOut);
      const lockW = smoothstep(f.lw), gA = gAs[i];
      let tgt = [P[0], P[1] + (gA - gy), P[2]], gU = gA;                              // balanço: o pé segue o relevo
      if (f.lw > 0) {
        const lw = platToWorld(pf, [f.lx, f.lg, f.lz]);
        tgt = lerp3(tgt, [lw[0], lw[1] + yOff, lw[2]], lockW); gU = gA + (lw[1] - gA) * lockW;
      }
      const fin = lerp3(P, tgt, rig.w);
      o.target[0] = fin[0]; o.target[1] = fin[1]; o.target[2] = fin[2]; o.anim[0] = P[0]; o.anim[1] = P[1]; o.anim[2] = P[2];
      o.lockPt = f.lock ? platToWorld(pf, [f.lx, f.lg, f.lz]) : null; o.g = gA; o.edge = sgs[i].edge; o.stance = stA === null || stA === undefined ? 'height' : 'clip'; o.planted = (f.lock || hRel < (stA === true ? c.exitH : c.enterH)) && stA !== false && hs <= Math.max(c.maxHs, c.maxHsK * bodyV);   // apoio ideal: o clipe (ou a altura) diz que o pé está no chão E o pé animado não corre sobre ele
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
    if (Math.abs(gy - rig.vis) > 1) rig.vis = gy; rig.vis += (gy - rig.vis) * expAlpha(dt, c.rootTau);       // degrau de altura do corpo (STEP_UP: a raiz do motor sobe de uma vez) vira rampa suave
    const lag = clamp(rig.vis - gy, -0.4, 0.4);
    const raw = gy + rig.pelvis + lag;                                              // altura visual desejada dos quadris (mundo)
    if (rig.absV === null || Math.abs(raw - rig.absV) > 1) rig.absV = raw; else rig.absV += Math.min(raw - rig.absV, c.visRise * dt);   // subida limitada em m/s: o degrau do motor (raiz instantânea) e a pelve voltando não dão tranco; a descida segue livre (pé tem que alcançar o chão)
    out.active = true; out.w = rig.w; out.pelvis = (rig.absV - gy) * rig.w;
    return out;
  }

  const NeonIK = { soleGround, stanceFromEvents, createCurve, curveObserve, curveStance, percentile, edgeStepAt, clamp, expAlpha, smoothstep, softReach, twoBone, normalAt, limitTilt, platToWorld, platToLocal, FOOT_DEFAULTS, createFootRig, stepFootRig, vec: { sub, add, mul, dot, len, norm, dist, lerp3 } };

  /* ---------------------------------------------------------------- cola com o ator THREE */
  let G = null;
  const tmp = () => G || (G = (() => { const T = root.THREE; return { vS: new T.Vector3(), vE: new T.Vector3(), vW: new T.Vector3(), qa: new T.Quaternion(), qb: new T.Quaternion(), qc: new T.Quaternion(), qd: new T.Quaternion(), va: new T.Vector3(), vb: new T.Vector3(), m4: new T.Matrix4(), up: new T.Vector3(0, 1, 0) }; })());
  function rotBoneWorld(g, bone, q) { bone.parent.getWorldQuaternion(g.qc); bone.quaternion.premultiply(g.qd.copy(g.qc).invert().multiply(q).multiply(g.qc)); }
  /* Resolve uma cadeia ombro-cotovelo-mão / coxa-joelho-pé até tgt ([x,y,z] mundo). Assume matrizes do ator atualizadas; deixa as matrizes das juntas atualizadas.
     o: { hint:[x,y,z] direção mundo para onde o joelho/cotovelo aponta, hintK (m, peso do hint, padrão 0.04), soft, state? ({pole}: guarda o plano do joelho para o caso colinear) }. -> erro (m) entre o osso final e tgt (depois do alcance limitado) */
  function applyChain(b1, b2, b3, tgt, o) {
    const g = tmp(); o = o || {};
    g.vS.setFromMatrixPosition(b1.matrixWorld); g.vE.setFromMatrixPosition(b2.matrixWorld); g.vW.setFromMatrixPosition(b3.matrixWorld);
    const S = [g.vS.x, g.vS.y, g.vS.z], E = [g.vE.x, g.vE.y, g.vE.z], W = [g.vW.x, g.vW.y, g.vW.z];
    let pole = sub(E, S); if (o.hint) { const k = o.hintK === undefined ? 0.04 : o.hintK; pole = add(pole, mul(o.hint, k)); }
    const r = twoBone(S, E, W, tgt, pole, { soft: o.soft, prevPole: o.state && o.state.pole });
    if (o.state && r.pole) o.state.pole = r.pole;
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
  /* só alvos externos (foot IK desligado): resolve a(s) perna(s) com alvo, sem pelve/lock/relevo; devolve false (quem chama assenta o ator como antes) */
  function externalOnly(a, st, ctx, flagOff) {
    const T = root.THREE, g = tmp(); a.group.updateMatrixWorld(true);
    if (!st.pole) st.pole = [{}, {}]; if (!st.Q) st.Q = [new T.Quaternion(), new T.Quaternion()];
    for (let i = 0; i < 2; i++) {
      const t = a.bones[a.index[CH[i][0]]], c = a.bones[a.index[CH[i][1]]], f = a.bones[a.index[CH[i][2]]]; if (!t || !c || !f) continue;
      g.va.setFromMatrixPosition(t.matrixWorld); g.vb.setFromMatrixPosition(f.matrixWorld); const H = [g.va.x, g.va.y, g.va.z];
      g.vS.setFromMatrixPosition(c.matrixWorld); const legMax = g.va.distanceTo(g.vS) + g.vS.distanceTo(g.vb);
      const p = extStep(a, i, ctx.dt, H, legMax, flagOff), e = a._fext[i]; if (!p) continue;
      f.getWorldQuaternion(st.Q[i]); g.vb.setFromMatrixPosition(f.matrixWorld);
      const tg = lerp3([g.vb.x, g.vb.y, g.vb.z], p, e.w); g.va.set(0, 0, 1).applyQuaternion(a.group.getWorldQuaternion(g.qa));
      if (Math.abs(tg[0] - g.vb.x) + Math.abs(tg[1] - g.vb.y) + Math.abs(tg[2] - g.vb.z) > 5e-4) applyChain(t, c, f, tg, { hint: e.hint || [g.va.x, g.va.y, g.va.z], state: st.pole[i] });
      g.vb.setFromMatrixPosition(f.matrixWorld); e.err = Math.hypot(g.vb.x - p[0], g.vb.y - p[1], g.vb.z - p[2]);
      f.parent.getWorldQuaternion(g.qc); f.quaternion.copy(g.qc.invert().multiply(st.Q[i])); f.updateMatrixWorld(true);   // orientação animada do pé mantida no mundo
    }
    return false;
  }
  /* ctx: { dt, groundY (o mesmo que plantActor recebe), enabled (IK ligado), ground(x,z)?, platform?, noPlant? (quem chama já assentou o ator) }.
     Assenta o ator (plantActor) e aplica pelve + pés. -> true se assumiu o assentamento (quem chama NÃO deve chamar plantActor de novo) */
  function updateFeet(a, ctx) {
    if (!a || !a.group || !a.bones) return false;
    const st = a._fik || (a._fik = { rig: createFootRig(), pelvis: 0 });
    { const gp = a.group.position; if (st.px !== undefined && Math.hypot(gp.x - st.px, gp.z - st.pz) > 1.0) { st.rig = createFootRig(); st.errors = null; } st.px = gp.x; st.pz = gp.z; }   // teleporte (respawn, saída de veículo): lock/pelve do ponto anterior não valem mais
    const rig = st.rig;
    const flagOff = typeof CharTrace !== 'undefined' && CharTrace.flag && CharTrace.flag('footIK') === false, en = ctx.enabled && !flagOff;   // flag footIK (CharTrace) desliga com rollback
    if (!en && !rig.active) { st.pelvis = 0; return hasExt(a) ? externalOnly(a, st, ctx, flagOff) : false; }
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
    const ah = ankleHeight(a) * sc, probe = [], stance = [null, null];
    for (let i = 0; i < 2; i++) {                                                    // calcanhar e ponta (osso do dedo; sem ele, frente do ator)
      const tb = a.bones[a.index[i ? 'rtoe' : 'ltoe']]; let dx = 0, dz = 0;
      if (tb) { g.vb.setFromMatrixPosition(tb.matrixWorld); dx = g.vb.x - P[i][0]; dz = g.vb.z - P[i][2]; }
      let L = Math.hypot(dx, dz); if (L < 0.03 * sc) { g.va.set(0, 0, 1).applyQuaternion(a.group.getWorldQuaternion(g.qa)); dx = g.va.x; dz = g.va.z; L = Math.hypot(dx, dz) || 1; }
      dx /= L; dz /= L; probe.push({ heel: [P[i][0] - dx * HEEL_BACK * sc, P[i][2] - dz * HEEL_BACK * sc], toe: [P[i][0] + dx * Math.max(TOE_FWD * sc, 0.5 * L), P[i][2] + dz * Math.max(TOE_FWD * sc, 0.5 * L)] });
    }
    if (en) clipStance(a, st, [P[0][1] - gy - ah, P[1][1] - gy - ah], stance, rig.cfg);
    const xt = [null, null]; if (hasExt(a)) for (let i = 0; i < 2; i++) xt[i] = extStep(a, i, ctx.dt, H[i], legMax, flagOff);
    const r = stepFootRig(rig, ctx.dt, { enabled: en, gy, ankleH: ah, ground: gr, platform: ctx.platform || null, feet: P, hips: H, legMax, probe, stance });
    if (!r.active) { st.pelvis = 0; st.errors = null; return !ctx.noPlant; }
    st.pelvis = r.pelvis; a.group.position.y += r.pelvis; a.group.updateMatrixWorld(true);
    g.va.set(0, 0, 1).applyQuaternion(a.group.getWorldQuaternion(g.qa)); const fwd = [g.va.x, g.va.y, g.va.z];
    if (!st.pole) st.pole = [{}, {}];
    for (let i = 0; i < 2; i++) {
      const o = r.feet[i], f = bs[i][2]; g.vb.setFromMatrixPosition(f.matrixWorld);
      let tg = o.target, xw = 0; if (xt[i]) { xw = a._fext[i].w; tg = lerp3(o.target, xt[i], xw); }   // alvo externo (mantle...) mistura o alvo final do pé
      if (Math.abs(tg[0] - g.vb.x) + Math.abs(tg[1] - g.vb.y) + Math.abs(tg[2] - g.vb.z) > 5e-4) applyChain(bs[i][0], bs[i][1], f, tg, { hint: xw > 0.01 && a._fext[i].hint ? a._fext[i].hint : fwd, state: st.pole[i] });
      if (xt[i]) { g.vb.setFromMatrixPosition(f.matrixWorld); a._fext[i].err = Math.hypot(g.vb.x - xt[i][0], g.vb.y - xt[i][1], g.vb.z - xt[i][2]); }
      if (xw > 0.01) o.tiltW *= 1 - xw;
      if (o.tiltW > 0.01) {                                                           // pé acompanha a inclinação do terreno (sola paralela ao plano, limite maxTilt)
        g.qa.setFromUnitVectors(g.up, g.vb.set(o.n[0], o.n[1], o.n[2])); g.qb.identity().slerp(g.qa, o.tiltW); g.qb.multiply(Q[i]);
        f.parent.getWorldQuaternion(g.qc); f.quaternion.copy(g.qc.invert().multiply(g.qb)); f.updateMatrixWorld(true);
      } else if (o.lockW > 0.01 || r.w > 0.01) { f.parent.getWorldQuaternion(g.qc); f.quaternion.copy(g.qc.invert().multiply(Q[i])); f.updateMatrixWorld(true); }   // mantém a orientação animada do pé no mundo
    }
    if (ctx.measure || a.measureFeet || (typeof player !== 'undefined' && player && player.actor === a)) footErrors(a, st, bs, r, probe, P, gr, ah, rig.cfg, rig);
    return true;
  }
  /* erros de pé deste quadro (apoio, em metros): err = pior entre resíduo do solver, deriva horizontal do ponto travado e penetração da sola; drift só com contato firme (lockW > 0,99); clearance = altura da sola
     acima do chão sob o pé FINAL (negativo = penetra); slide = deslize do pé final na superfície desde o início da fase de apoio (travado ou não; a fase fechada vai para a._fik.phases { foot, slide, frames, locked }). Guarda em a._fik.errors e, para o jogador, entrega ao CharTrace (footErrors). */
  function footErrors(a, st, bs, r, probe, P, gr, ah, cfg, rig) {
    const g = tmp(), errs = st.errors || (st.errors = [{}, {}]), phases = st.phases || (st.phases = []);
    for (let i = 0; i < 2; i++) {
      const o = r.feet[i], e = errs[i]; g.vb.setFromMatrixPosition(bs[i][2].matrixWorld); const fx = g.vb.x, fy = g.vb.y, fz = g.vb.z, dx = fx - P[i][0], dz = fz - P[i][2];
      const solver = Math.hypot(fx - o.target[0], fy - o.target[1], fz - o.target[2]);
      const pr = { heel: [probe[i].heel[0] + dx, probe[i].heel[1] + dz], toe: [probe[i].toe[0] + dx, probe[i].toe[1] + dz] }, gs = soleGround(gr, [fx, fy, fz], pr, cfg.edgeStep).g;
      const firm = o.locked && o.lockW > 0.99 && !!o.lockPt, drift = firm ? Math.hypot(fx - o.lockPt[0], fz - o.lockPt[2]) : 0, clearance = fy - ah - gs;
      const lp = platToLocal(rig.plat, [fx, fy, fz]);                                // deslize da FASE de apoio: quanto o pé final andou (na superfície) desde que a fase começou, travado ou não
      if (o.planted) { if (!e.ph) { e.ph = lp; e.phMax = 0; e.phN = 0; e.phLock = 0; } e.phMax = Math.max(e.phMax, Math.hypot(lp[0] - e.ph[0], lp[2] - e.ph[2])); e.phN++; if (firm) e.phLock++; e.slide = e.phMax; }
      else if (e.ph) { phases.push({ foot: i ? 'R' : 'L', slide: e.phMax, frames: e.phN, locked: e.phLock / Math.max(1, e.phN) }); if (phases.length > 256) phases.shift(); e.ph = null; e.slide = 0; } else e.slide = 0;
      e.foot = i ? 'R' : 'L'; e.solver = solver; e.drift = drift; e.clearance = clearance; e.stance = firm; e.src = o.stance; e.err = Math.max(solver, drift, firm ? Math.max(0, -clearance) : 0);
    }
    if (typeof CharTrace !== 'undefined' && CharTrace.note && typeof player !== 'undefined' && player && player.actor === a) CharTrace.note('player', { footErrors: errs.map(e => ({ foot: e.foot, err: e.err, drift: e.drift, slide: e.slide, clearance: e.clearance, solver: e.solver, stance: e.stance })) });
  }
  /* fase de apoio do clipe: eventos footL/footR (se o clipe tem) ou curva aprendida da altura do pé por fase. Só vale com o clipe tocando sozinho (sem crossfade) e em ritmo normal. */
  function clipStance(a, st, hs, out, cfg) {
    const ap = a.ap, cl = ap && ap.cur; if (!cl || !(cl.duration > 0) || ap.loop === false || !(ap.fade >= 1) || !((ap.speed === undefined ? 1 : ap.speed) > 0.05)) return;
    const t = ap.time, ph = ((t % cl.duration) + cl.duration) % cl.duration / cl.duration;
    const eL = stanceFromEvents(cl.events, t, cl.duration, 'L'), eR = stanceFromEvents(cl.events, t, cl.duration, 'R');
    if (eL !== null || eR !== null) { out[0] = eL; out[1] = eR; return; }
    const key = cl.name || ap.name || '?', cs = st.curves || (st.curves = {}); let cv = cs[key]; if (!cv) { cv = cs[key] = [createCurve(), createCurve()]; st.nCurves = (st.nCurves || 0) + 1; if (st.nCurves > 24) { for (const k of Object.keys(cs)) if (k !== key) { delete cs[k]; st.nCurves--; break; } } }
    for (let i = 0; i < 2; i++) { curveObserve(cv[i], ph, hs[i]); out[i] = curveStance(cv[i], ph, 0.04, 0.07); }
  }
  const HEEL_BACK = 0.07, TOE_FWD = 0.15;
  /* ---- P9: ALVO EXTERNO por pé (mantle/vault, interações, scripts). NeonFootIK.setTarget(ator, 'L'|'R'|'lfoot'|'rfoot'|0|1, { pos:[x,y,z]|()=>[x,y,z]|null (tornozelo, mundo), weight:1?, fade:0.12?, prio:0?, hint?:[x,y,z] })
     e NeonFootIK.clear(ator, pé, fade?). Entre alvos do mesmo pé, maior prio vence (como NeonHandIK). O peso efetivo = weight * fade-in/out * alcance (cai a 0 quando o alvo passa de ~1,05x a perna; o pé nunca estica);
     ele mistura o alvo FINAL do pé (depois de lock/relevo) e tira a inclinação do terreno na mesma proporção; vale com o foot IK desligado (então só as pernas) e é descartado com a flag footIK (CharTrace). a._fext[i] = { active, w (efetivo), prio, err (m, osso final x alvo) }. */
  const FOOT_IDX = { L: 0, R: 1, l: 0, r: 1, lfoot: 0, rfoot: 1, 0: 0, 1: 1 };
  function setTarget(a, foot, o) {
    const i = FOOT_IDX[foot]; if (!a || i === undefined) return false; o = o || {};
    const ex = a._fext || (a._fext = [{ active: false, w: 0, wl: 0, prio: 0, pos: null, hint: null, weight: 1, fade: 0.12, err: 0 }, { active: false, w: 0, wl: 0, prio: 0, pos: null, hint: null, weight: 1, fade: 0.12, err: 0 }]), e = ex[i];
    if (e.active && (e.prio || 0) > (o.prio || 0)) return false;                    // alvo de prioridade maior segue valendo
    e.pos = o.pos || null; e.hint = o.hint || null; e.weight = o.weight === undefined ? 1 : o.weight; e.fade = o.fade || 0.12; e.prio = o.prio || 0; e.active = true; return true;
  }
  function clearTarget(a, foot, fade) { const i = FOOT_IDX[foot], e = a && a._fext && a._fext[i]; if (!e) return; e.active = false; e.prio = 0; if (fade) e.fade = fade; }
  const hasExt = a => { const x = a._fext; return !!x && (x[0].active || x[0].wl > 0 || x[1].active || x[1].wl > 0); };
  const extPos = e => { const p = typeof e.pos === 'function' ? e.pos() : e.pos; return p && isFinite(p[0] + p[1] + p[2]) ? p : null; };
  /* avança o fade de cada pé e devolve o alvo atual (ou null). hip: [x,y,z] do quadril, legMax: coxa+canela. */
  function extStep(a, i, dt, hip, legMax, blocked) {
    const e = a._fext && a._fext[i]; if (!e) return null;
    const pos = e.active && !blocked ? extPos(e) : null, on = !!pos;
    e.wl = clamp(e.wl + (on ? dt / Math.max(e.fade, 1e-3) : -dt / Math.max(e.fade, 1e-3)), 0, 1);
    if (e.wl <= 0) { e.w = 0; if (!e.active) e.pos = null; return null; }
    const p = pos || e.last; if (!p) { e.w = 0; return null; } e.last = p;
    const d = Math.hypot(p[0] - hip[0], p[1] - hip[1], p[2] - hip[2]), reach = 1 - smoothstep((d - 1.0 * legMax) / (0.05 * legMax));
    e.w = smoothstep(e.wl) * clamp(e.weight, 0, 1) * reach; return e.w > 1e-4 ? p : null;
  }
  const NeonFootIK = { update: updateFeet, applyChain, ankleHeight, defaultGround, setTarget, clear: clearTarget, hasTarget: hasExt };

  root.NeonIK = NeonIK; root.NeonFootIK = NeonFootIK;
  if (typeof module !== 'undefined' && module.exports) module.exports = { NeonIK, NeonFootIK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
