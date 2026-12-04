/* NEON COAST — Character Dynamics, fase 2A: RIG FÍSICO + MÚSCULOS VIRTUAIS (PhysRig).
   Núcleo PURO (arrays [x,y,z], quaternions [x,y,z,w], sem THREE, funciona com `require` em Node: tools/test-phys-rig.js). No fim do arquivo há a cola com ossos THREE
   (PhysRig.skeletonFromActor / readPose / applyPose), que só usa `THREE` quando chamada. Contrato completo: engine/docs/character-dynamics-fase2.md.

   CORPOS (14): pelve, abdômen, peito, cabeça, braço/antebraço (x2), coxa/canela/pé (x2). Massa pela tabela antropométrica de Winter/Dempster (% da massa total), forma
   (caixa nos três do tronco, cápsula nos membros e na cabeça), tensor de inércia por forma, orientação por quaternion. A orientação do corpo é a do OSSO no mundo (sem offset): a
   pose física volta para o esqueleto como rotação de osso. Sem colisão entre os corpos do mesmo rig (os limites das juntas cuidam disso); gravidade giroscópica ignorada.
   INTEGRAÇÃO: passo fixo H = 1/120 s (acumulador, no máx. maxSteps por quadro), `substeps` por passo, impulsos sequenciais (velocidade, 8 iterações, contatos primeiro e juntas por último) + projeção de posição (NGS) das âncoras e dos limites depois
   da integração (aquecimento por ponto de contato). Visual interpolado entre os dois últimos passos (writePose usa acc/H). Mesmos passos => mesmo resultado a 30/60/144 fps.
   JUNTAS: ponto (esfera) + limites. Esfera = cone elíptico por eixo (x: em torno do eixo lateral, y: em torno do frontal; limite por sinal) + twist; dobradiça (joelho/cotovelo):
   2 eixos travados + limites do ângulo (0 = membro esticado). A pose de referência dos limites é CANÔNICA (membro esticado, braço/perna para baixo), não a pose em que o rig foi criado.
   MÚSCULOS: um controlador PD por junta que segue a rotação RELATIVA (pai->filho) da pose alvo, como restrição macia (freq. em Hz, amortecimento, torque máximo por região;
   estável em qualquer rigidez) + amortecimento passivo da junta (sempre, "articulação frouxa"). Perfis em PhysRig.PROFILES. `support` = mola virtual da pelve na pose alvo (suspensão),
   usada pelo modo active para ficar em pé sem equilíbrio ativo (que é da fase 2B).

   MODOS E AUTORIDADE (quem manda na pose do osso):
     animated  a animação manda. Os corpos acompanham a pose alvo cinematicamente (nenhuma dinâmica) e guardam velocidade linear/angular por diferença das poses (setTargetPose(pose, dt)).
     partial   mistura por região (pelvis, legs, spine, head, arms): peso físico p. p<=0.001 => cinemático (anim manda); p>0 => dinâmico, músculo com força 1-0.65p (p=1 reage ao
               impacto mas volta para a pose). blend = número (todas as regiões) ou objeto {região: p}. Padrão: só tronco, cabeça e braços reagem.
     active    a física manda, os PD seguem a anim com força total (+ support se ligado).
     passive   ragdoll passivo: PD ~0 (só amortecimento da junta), gravidade, contatos. Adormece em repouso (sleep).
     recovery  de volta à animação: os PD e o support sobem (0 -> 1 em metade do tempo) e writePose mistura pose física -> anim com peso 1-smoothstep(t/dur). blend = duração (s,
               padrão 0.7). No fim o modo vira animated e state.done = true. Transições entre modos preservam a velocidade de cada corpo (nada é zerado).
   ROTAÇÃO <-> VELOCIDADE: ao sair de animated para qualquer modo físico cada corpo segue com v/w medidos nas poses anteriores; rig.inherit({v,w,about}) soma o movimento do
   veículo/corpo (momento) a todos os corpos.
   COLISÃO: chão por ground(x,z) (injetada; plano local por corpo com normal por diferenças finitas, atrito de Coulomb, restituição baixa) e cápsulas verticais/arbitrárias de
   carros (setColliders). Nada de colisor de cenário (paredes): o jogo usa pushOut no pélvis e chama rig.translate/rig.bounce (ragdoll.js). */
'use strict';
(function (root) {
  const H = 1 / 120, G = 9.81, EPS = 1e-9;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  /* ---------------------------------------------------------------- matemática (arrays) */
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], vmul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vlen = a => Math.sqrt(vdot(a, a)), vnorm = (a, f) => { const l = vlen(a); return l > EPS ? [a[0] / l, a[1] / l, a[2] / l] : (f ? f.slice() : [0, 1, 0]); };
  const qmul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qconj = q => [-q[0], -q[1], -q[2], q[3]];
  const qnorm = q => { const l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
  function qrot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3], tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  }
  const qaxis = (ax, ang) => { const s = Math.sin(ang / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(ang / 2)]; };
  function qfromto(a, b) {                                   // menor rotação que leva a para b (unitários)
    const d = vdot(a, b);
    if (d < -0.999999) { let ax = vcross([1, 0, 0], a); if (vlen(ax) < 1e-3) ax = vcross([0, 1, 0], a); return qaxis(vnorm(ax), Math.PI); }
    const c = vcross(a, b); return qnorm([c[0], c[1], c[2], 1 + d]);
  }
  function qrotvec(q) {                                      // vetor de rotação (eixo*ângulo), caminho mais curto
    let x = q[0], y = q[1], z = q[2], w = q[3]; if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
    const s = Math.sqrt(x * x + y * y + z * z); if (s < 1e-9) return [2 * x, 2 * y, 2 * z];
    const k = 2 * Math.atan2(s, w) / s; return [x * k, y * k, z * k];
  }
  function qnlerp(a, b, t) { const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = d < 0 ? -1 : 1; return qnorm([a[0] + (s * b[0] - a[0]) * t, a[1] + (s * b[1] - a[1]) * t, a[2] + (s * b[2] - a[2]) * t, a[3] + (s * b[3] - a[3]) * t]); }
  function qslerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]; const s = d < 0 ? -1 : 1; d *= s;
    if (d > 0.9995) return qnlerp(a, b, t);
    const th = Math.acos(d), sn = Math.sin(th), k1 = Math.sin((1 - t) * th) / sn, k2 = Math.sin(t * th) / sn * s;
    return [a[0] * k1 + b[0] * k2, a[1] * k1 + b[1] * k2, a[2] * k1 + b[2] * k2, a[3] * k1 + b[3] * k2];
  }
  const m3q = q => {
    const x = q[0], y = q[1], z = q[2], w = q[3], xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    return [1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy), 2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx), 2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy)];
  };
  const m3mul = (a, b) => [a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8]];
  const m3t = a => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
  const m3v = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
  const m3skew = r => [0, -r[2], r[1], r[2], 0, -r[0], -r[1], r[0], 0];
  function m3inv(m) {
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C, k = Math.abs(det) > 1e-18 ? 1 / det : 0;
    return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k];
  }
  const m3add = (a, b) => a.map((x, i) => x + b[i]);
  const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const M3_0 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  /* sandwich R * D * R^T onde D é m3 qualquer */
  const m3sand = (R, D) => m3mul(m3mul(R, D), m3t(R));
  const sm = x => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  /* impulsos em escalares (caminho quente do solver). r = braço (centro -> ponto) no mundo. Corpo cinemático (invM = 0, invIw = 0) ignora. */
  function impLin(b, rx, ry, rz, px, py, pz) {
    if (b.kin) return; const v = b.v, w = b.w, m = b.invM, I = b.invIw;
    v[0] += px * m; v[1] += py * m; v[2] += pz * m;
    const lx = ry * pz - rz * py, ly = rz * px - rx * pz, lz = rx * py - ry * px;
    w[0] += I[0] * lx + I[1] * ly + I[2] * lz; w[1] += I[3] * lx + I[4] * ly + I[5] * lz; w[2] += I[6] * lx + I[7] * ly + I[8] * lz;
  }
  /* matriz de rotação do quaternion, e R*D*R^T, K += [r]x M [r]x^T, inversa 3x3: tudo no lugar (sem alocar) */
  function rotMat(q, R) {
    const x = q[0], y = q[1], z = q[2], w = q[3], xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
    R[0] = 1 - 2 * (yy + zz); R[1] = 2 * (xy - wz); R[2] = 2 * (xz + wy); R[3] = 2 * (xy + wz); R[4] = 1 - 2 * (xx + zz); R[5] = 2 * (yz - wx); R[6] = 2 * (xz - wy); R[7] = 2 * (yz + wx); R[8] = 1 - 2 * (xx + yy);
  }
  const _Tm = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  function sandRDRt(R, D, out) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) _Tm[i * 3 + j] = R[i * 3] * D[j] + R[i * 3 + 1] * D[3 + j] + R[i * 3 + 2] * D[6 + j];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] = _Tm[i * 3] * R[j * 3] + _Tm[i * 3 + 1] * R[j * 3 + 1] + _Tm[i * 3 + 2] * R[j * 3 + 2];
  }
  const _S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  function addSkewSand(K, r, M) {                           // K += S M S^T, S = [r]x
    const rx = r[0], ry = r[1], rz = r[2];
    _S[0] = -rz * M[3] + ry * M[6]; _S[1] = -rz * M[4] + ry * M[7]; _S[2] = -rz * M[5] + ry * M[8];
    _S[3] = rz * M[0] - rx * M[6]; _S[4] = rz * M[1] - rx * M[7]; _S[5] = rz * M[2] - rx * M[8];
    _S[6] = -ry * M[0] + rx * M[3]; _S[7] = -ry * M[1] + rx * M[4]; _S[8] = -ry * M[2] + rx * M[5];
    // (T S^T)[i][j] = sum_k T[i][k] S[j][k], S rows: [0,-rz,ry],[rz,0,-rx],[-ry,rx,0]
    for (let i = 0; i < 3; i++) {
      const t0 = _S[i * 3], t1 = _S[i * 3 + 1], t2 = _S[i * 3 + 2];
      K[i * 3] += -t1 * rz + t2 * ry; K[i * 3 + 1] += t0 * rz - t2 * rx; K[i * 3 + 2] += -t0 * ry + t1 * rx;
    }
  }
  function inv3(m, o) {
    const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
    const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C, k = Math.abs(det) > 1e-18 ? 1 / det : 0;
    o[0] = A * k; o[1] = (c * h - b * i) * k; o[2] = (b * f - c * e) * k; o[3] = B * k; o[4] = (a * i - c * g) * k; o[5] = (c * d - a * f) * k; o[6] = C * k; o[7] = (b * g - a * h) * k; o[8] = (a * e - b * d) * k;
  }
  const _Kb = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  function impAng(b, lx, ly, lz) { if (b.kin) return; const w = b.w, I = b.invIw; w[0] += I[0] * lx + I[1] * ly + I[2] * lz; w[1] += I[3] * lx + I[4] * ly + I[5] * lz; w[2] += I[6] * lx + I[7] * ly + I[8] * lz; }
  const quad = (I, x, y, z) => x * (I[0] * x + I[1] * y + I[2] * z) + y * (I[3] * x + I[4] * y + I[5] * z) + z * (I[6] * x + I[7] * y + I[8] * z);
  function posImp(b, r, px, py, pz) {                     // correção de posição (sem velocidade)
    if (b.kin) return; b.p[0] += px * b.invM; b.p[1] += py * b.invM; b.p[2] += pz * b.invM;
    const lx = r[1] * pz - r[2] * py, ly = r[2] * px - r[0] * pz, lz = r[0] * py - r[1] * px, I = b.invIw;
    const dx = (I[0] * lx + I[1] * ly + I[2] * lz) * 0.5, dy = (I[3] * lx + I[4] * ly + I[5] * lz) * 0.5, dz = (I[6] * lx + I[7] * ly + I[8] * lz) * 0.5, q = b.q;
    const nx = q[0] + dx * q[3] + dy * q[2] - dz * q[1], ny = q[1] - dx * q[2] + dy * q[3] + dz * q[0], nz = q[2] + dx * q[1] - dy * q[0] + dz * q[3], nw = q[3] - dx * q[0] - dy * q[1] - dz * q[2];
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw) || 1; q[0] = nx / l; q[1] = ny / l; q[2] = nz / l; q[3] = nw / l;
  }

  /* ---------------------------------------------------------------- tabelas */
  /* massa (% do corpo, Winter/Dempster: cabeça+pescoço 8.1, tronco 49.7 = pelve 14.2 + abdômen 13.9 + peito 21.6, braço 2.8, antebraço+mão 2.2, coxa 10, canela 4.65, pé 1.45; soma 100) */
  const MASS_PCT = { pelvis: 14.2, abdomen: 13.9, chest: 21.6, head: 8.1, upperarm: 2.8, forearm: 2.2, thigh: 10.0, calf: 4.65, foot: 1.45 };
  const REGIONS = ['pelvis', 'spine', 'head', 'arms', 'legs'];
  /* corpos: osso que o move, de onde a cápsula/caixa parte, para onde vai, direção canônica do segmento (para a pose de referência dos limites), pai */
  const BODY_DEFS = [
    { n: 'pelvis', bone: 'pelvis', kind: 'pelvis', m: 'pelvis', region: 'pelvis', canon: 'up', parent: null },
    { n: 'abdomen', bone: 'spine', kind: 'abdomen', m: 'abdomen', region: 'spine', canon: 'up', parent: 'pelvis' },
    { n: 'chest', bone: 'spine1', kind: 'chest', m: 'chest', region: 'spine', canon: 'up', parent: 'abdomen' },
    { n: 'head', bone: 'head', kind: 'head', m: 'head', region: 'head', canon: 'up', parent: 'chest' }
  ];
  for (const s of ['l', 'r']) {
    BODY_DEFS.push({ n: s + 'upperarm', bone: s + 'upperarm', kind: 'upperarm', m: 'upperarm', region: 'arms', canon: 'down', parent: 'chest', side: s });
    BODY_DEFS.push({ n: s + 'forearm', bone: s + 'forearm', kind: 'forearm', m: 'forearm', region: 'arms', canon: 'down', parent: s + 'upperarm', side: s });
    BODY_DEFS.push({ n: s + 'thigh', bone: s + 'thigh', kind: 'thigh', m: 'thigh', region: 'legs', canon: 'down', parent: 'pelvis', side: s });
    BODY_DEFS.push({ n: s + 'calf', bone: s + 'calf', kind: 'calf', m: 'calf', region: 'legs', canon: 'down', parent: s + 'thigh', side: s });
    BODY_DEFS.push({ n: s + 'foot', bone: s + 'foot', kind: 'foot', m: 'foot', region: 'legs', canon: 'fwd', parent: s + 'calf', side: s });
  }
  /* juntas. lim.x: rotação em torno do eixo lateral [min,max] rad; lim.y: em torno do frontal; tw: giro do membro. hinge: lo/hi do ângulo (0 = esticado) em torno do eixo lateral. str: força relativa do músculo */
  const JOINT_DEFS = [
    { n: 'abdomen', a: 'pelvis', b: 'abdomen', at: 'spine', region: 'spine', str: 1, lim: { x: [-0.35, 0.55], y: [-0.4, 0.4], tw: [-0.5, 0.5] } },
    { n: 'chest', a: 'abdomen', b: 'chest', at: 'spine1', region: 'spine', str: 1, lim: { x: [-0.35, 0.55], y: [-0.4, 0.4], tw: [-0.5, 0.5] } },
    { n: 'neck', a: 'chest', b: 'head', at: 'neck', region: 'head', str: 1, lim: { x: [-0.8, 0.9], y: [-0.7, 0.7], tw: [-1.2, 1.2] } }
  ];
  for (const s of ['l', 'r']) {
    const m = s === 'l' ? 1 : -1;       // esquerdo = +X do modelo: abduzir é girar +Z no esquerdo, -Z no direito
    JOINT_DEFS.push({ n: s + 'shoulder', a: 'chest', b: s + 'upperarm', at: s + 'upperarm', region: 'arms', str: 1, lim: { x: [-3.0, 1.2], y: m > 0 ? [-0.5, 3.0] : [-3.0, 0.5], tw: [-1.2, 1.2] } });
    JOINT_DEFS.push({ n: s + 'elbow', a: s + 'upperarm', b: s + 'forearm', at: s + 'forearm', region: 'arms', str: 0.55, hinge: true, lo: -2.6, hi: 0.03 });
    JOINT_DEFS.push({ n: s + 'hip', a: 'pelvis', b: s + 'thigh', at: s + 'thigh', region: 'legs', str: 1.1, lim: { x: [-2.0, 0.5], y: m > 0 ? [-0.5, 0.9] : [-0.9, 0.5], tw: [-0.7, 0.7] } });
    JOINT_DEFS.push({ n: s + 'knee', a: s + 'thigh', b: s + 'calf', at: s + 'calf', region: 'legs', str: 0.9, hinge: true, lo: -0.03, hi: 2.6 });
    JOINT_DEFS.push({ n: s + 'ankle', a: s + 'calf', b: s + 'foot', at: s + 'foot', region: 'legs', str: 0.35, lim: { x: [-0.6, 0.9], y: [-0.4, 0.4], tw: [-0.35, 0.35] } });
  }
  /* perfis dos músculos virtuais (por região: freq Hz, amortecimento, torque máximo N·m para 75 kg; escalado pela massa). support: suspensão da pelve. */
  const PROFILES = {
    default: { spine: { freq: 12, zeta: 1, max: 180 }, head: { freq: 12, zeta: 1, max: 30 }, arms: { freq: 12, zeta: 1, max: 70 }, legs: { freq: 12, zeta: 1, max: 300 }, support: { freq: 6, zeta: 1, maxForce: 2200, maxTorque: 500 }, passive: 1.0 },
    strong: { spine: { freq: 14, zeta: 1, max: 260 }, head: { freq: 14, zeta: 1, max: 45 }, arms: { freq: 14, zeta: 1, max: 110 }, legs: { freq: 14, zeta: 1, max: 420 }, support: { freq: 7, zeta: 1, maxForce: 3000, maxTorque: 700 }, passive: 1.0 },
    weak: { spine: { freq: 7, zeta: 1, max: 90 }, head: { freq: 7, zeta: 1, max: 14 }, arms: { freq: 7, zeta: 1, max: 35 }, legs: { freq: 7, zeta: 1, max: 150 }, support: { freq: 4, zeta: 1, maxForce: 1200, maxTorque: 250 }, passive: 1.2 },
    stunned: { spine: { freq: 5, zeta: 0.8, max: 60 }, head: { freq: 4, zeta: 0.8, max: 10 }, arms: { freq: 4, zeta: 0.8, max: 20 }, legs: { freq: 5, zeta: 0.8, max: 100 }, support: { freq: 3, zeta: 1, maxForce: 900, maxTorque: 150 }, passive: 1.5 },
    limp: { spine: { freq: 1, zeta: 1, max: 5 }, head: { freq: 1, zeta: 1, max: 2 }, arms: { freq: 1, zeta: 1, max: 5 }, legs: { freq: 1, zeta: 1, max: 5 }, support: { freq: 1, zeta: 1, maxForce: 100, maxTorque: 20 }, passive: 1.0 }
  };
  const MODES = ['animated', 'partial', 'active', 'passive', 'recovery'];
  const RADII = { upperarm: 0.045, forearm: 0.038, thigh: 0.085, calf: 0.058 };    // m para altura 1.75

  /* ---------------------------------------------------------------- construção */
  function need(skel, name) { const b = skel.bones[name]; if (!b) throw new Error('PhysRig: osso ausente no skeletonMap: ' + name); return b; }
  function buildBodies(skel, opts) {
    const bn = skel.bones, P = n => need(skel, n).p;
    const ax = skel.axes || {}, up = vnorm(ax.up || [0, 1, 0]), side0 = vnorm(ax.side || [1, 0, 0]), fwd = vnorm(ax.fwd || [0, 0, 1]);
    const headTop = P('head')[1] + 0.19, gnd = skel.groundY !== undefined ? skel.groundY : Math.min(P('lfoot')[1], P('rfoot')[1]) - 0.08;
    const scale = opts.scale || clamp((headTop - gnd) / 1.75, 0.5, 2), mass = opts.mass || 75, soleR = skel.soleR || clamp(0.04 * scale, 0.02, 0.07);
    const bodies = [], byName = {};
    for (const d of BODY_DEFS) {
      const q0 = qnorm(need(skel, d.bone).q), bonePos = P(d.bone);
      let s, e, shape, dims = null, r = 0;
      const dirOf = (a, b) => vnorm(vsub(b, a), up);
      switch (d.kind) {
        case 'pelvis': { const dir = dirOf(P('pelvis'), P('spine1')); s = P('pelvis'); e = vadd(s, vmul(dir, 0.1 * scale)); const hw = Math.max(vlen(vsub(P('lthigh'), P('rthigh'))) / 2 + 0.06 * scale, 0.15 * scale); dims = { hw, hh: 0.1 * scale, hd: 0.11 * scale }; shape = 'box'; s = vadd(s, vmul(dir, -0.02 * scale)); break; }
        case 'abdomen': { s = P('spine'); e = P('spine1'); dims = { hw: 0.16 * scale, hh: Math.max(vlen(vsub(e, s)) / 2, 0.07 * scale), hd: 0.105 * scale }; shape = 'box'; break; }
        case 'chest': { s = P('spine1'); e = P('neck'); dims = { hw: Math.max(vlen(vsub(P('lupperarm'), P('rupperarm'))) / 2 * 0.95, 0.17 * scale), hh: Math.max(vlen(vsub(e, s)) / 2, 0.08 * scale), hd: 0.12 * scale }; shape = 'box'; break; }
        case 'head': { s = P('neck'); e = vadd(P('head'), vmul(up, 0.19 * scale)); r = 0.095 * scale; shape = 'capsule'; break; }
        case 'upperarm': s = P(d.bone); e = P(d.side + 'forearm'); r = RADII.upperarm * scale; shape = 'capsule'; break;
        case 'forearm': { s = P(d.bone); const h = P(d.side + 'hand'), dir = dirOf(s, h); e = vadd(h, vmul(dir, 0.07 * scale)); r = RADII.forearm * scale; shape = 'capsule'; break; }
        case 'thigh': s = P(d.bone); e = P(d.side + 'calf'); r = RADII.thigh * scale; shape = 'capsule'; break;
        case 'calf': s = P(d.bone); e = P(d.side + 'foot'); r = RADII.calf * scale; shape = 'capsule'; break;
        default: { s = P(d.bone); e = P(d.side + 'toe'); r = soleR; shape = 'capsule'; }
      }
      const segDir = dirOf(s, e), center = vmul(vadd(s, e), 0.5), L = vlen(vsub(e, s)), m = mass * MASS_PCT[d.m] / 100;
      const toL = v => qrot(qconj(q0), v);                    // mundo -> eixos do corpo (= do osso)
      const eU = toL(segDir);
      let Il, pts = [];
      if (shape === 'box') {
        const sd = vnorm(vsub(side0, vmul(segDir, vdot(side0, segDir))), side0), fd = vnorm(vcross(sd, segDir), fwd);
        const eS = toL(sd), eF = toL(fd), cl = toL(vsub(center, center)), { hw, hh, hd } = dims;
        const IS = m / 3 * (hh * hh + hd * hd), IU = m / 3 * (hw * hw + hd * hd), IF = m / 3 * (hw * hw + hh * hh);
        const outer = (a, k) => [a[0] * a[0] * k, a[0] * a[1] * k, a[0] * a[2] * k, a[1] * a[0] * k, a[1] * a[1] * k, a[1] * a[2] * k, a[2] * a[0] * k, a[2] * a[1] * k, a[2] * a[2] * k];
        Il = m3add(m3add(outer(eS, IS), outer(eU, IU)), outer(eF, IF));
        // o centro da caixa é o ponto médio de s..e; hh já é meia altura (pelve: centro deslocado)
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) pts.push({ l: vadd(vadd(vmul(eS, sx * hw), vmul(eU, sy * hh)), vmul(eF, sz * hd)), r: 0.01 * scale });
        dims.eS = eS; dims.eU = eU; dims.eF = eF; r = 0;
      } else {
        const Lc = L + r, Ip = m * (3 * r * r + Lc * Lc) / 12, Ia = Math.max(0.5 * m * r * r, 0.12 * Ip);   // inércia axial com piso (12% da transversal): a real é ~50x menor e deixa o giro em torno do osso numericamente rígido demais
        const outer = (a, k) => [a[0] * a[0] * k, a[0] * a[1] * k, a[0] * a[2] * k, a[1] * a[0] * k, a[1] * a[1] * k, a[1] * a[2] * k, a[2] * a[0] * k, a[2] * a[1] * k, a[2] * a[2] * k];
        Il = m3add(m3add(M3_0, [Ip, 0, 0, 0, Ip, 0, 0, 0, Ip]), outer(eU, Ia - Ip));
        const inset = Math.min(r, L * 0.45); pts.push({ l: vmul(eU, -(L / 2 - inset)), r }); pts.push({ l: vmul(eU, L / 2 - inset), r });
      }
      let bound = 0; for (const p of pts) bound = Math.max(bound, vlen(p.l) + p.r);
      const b = {
        name: d.n, bone: d.bone, region: d.region, kind: d.kind, mass: m, invM0: 1 / m, invM: 1 / m, Il, invIl0: m3inv(Il), invIl: m3inv(Il), invIw: M3_0.slice(), R: IDENT.slice(),
        p: center.slice(), q: q0.slice(), v: [0, 0, 0], w: [0, 0, 0], pp: center.slice(), qp: q0.slice(), kin: false, pts, bound, shape, dims, r, L,
        boneOff: toL(vsub(bonePos, center)),                   // do centro do corpo até a origem do osso, nos eixos do corpo (pos osso = p + q*(-boneOff))... guardado como centro->osso
        tp: center.slice(), tq: q0.slice(), kv: [0, 0, 0], kw: [0, 0, 0], kRem: 0, plane: { ok: false, x: 0, z: 0, y: 0, gx: 0, gz: 0 }, segDir, segL: eU, canon: d.canon, index: bodies.length
      };
      for (const pt of b.pts) { pt.aN = 0; pt.aT1 = 0; pt.aT2 = 0; }
      bodies.push(b); byName[d.n] = b;
    }
    return { bodies, byName, up, side: side0, fwd, scale, mass, headTop };
  }

  function buildJoints(skel, B, axes, opts) {
    const canonDir = { up: axes.up, down: vmul(axes.up, -1), fwd: axes.fwd };
    const joints = [];
    for (const d of JOINT_DEFS) {
      const A = B.byName[d.a], C = B.byName[d.b], jp = need(skel, d.at).p;
      const qAc = qmul(qfromto(A.segDir, canonDir[A.canon]), A.q), qBc = qmul(qfromto(C.segDir, canonDir[C.canon]), C.q);
      const toA = v => qrot(qconj(qAc), v);
      const j = {
        name: d.n, a: A, b: C, region: d.region, str: d.str, hinge: !!d.hinge,
        rA: qrot(qconj(A.q), vsub(jp, A.p)), rB: qrot(qconj(C.q), vsub(jp, C.p)),
        relRef: qmul(qconj(qAc), qBc), tA: toA(canonDir[C.canon]), e1: toA(axes.side), e2: toA(C.canon === 'fwd' ? axes.up : axes.fwd),
        tC: qrot(qconj(C.q), C.segDir), hC: qrot(qconj(qBc), axes.side), hA: toA(axes.side), pu: toA(axes.up), pf: toA(axes.fwd), lim: d.lim || null, lo: d.lo, hi: d.hi,
        accP: [0, 0, 0], accM: [0, 0, 0], accTwLo: 0, accTwHi: 0, accSw: 0, accH1: 0, accH2: 0, accHLo: 0, accHHi: 0
      };
      joints.push(j);
    }
    // subárvore de corpos abaixo de cada junta (para a inércia efetiva do músculo)
    for (const j of joints) { const set = new Set([j.b]); let ch = true; while (ch) { ch = false; for (const o of joints) if (set.has(o.a) && !set.has(o.b)) { set.add(o.b); ch = true; } } j.sub = [...set]; j.trIl = j.sub.map(b => (b.Il[0] + b.Il[4] + b.Il[8]) / 3); }
    return joints;
  }

  /* ---------------------------------------------------------------- o rig */
  class Rig {
    constructor(skel, opts) {
      opts = opts || {}; this.opts = opts;
      const B = buildBodies(skel, opts); this.bodies = B.bodies; this.byName = B.byName; this.scale = B.scale; this.massTotal = this.bodies.reduce((s, b) => s + b.mass, 0);
      this.axes = { up: B.up, side: B.side, fwd: B.fwd };
      this.joints = buildJoints(skel, B, this.axes, opts);
      this.profile = typeof opts.profile === 'string' ? PROFILES[opts.profile] || PROFILES.default : (opts.profile || PROFILES.default);
      this.ground = opts.ground || null; this.colliders = []; this.iters = opts.iterations || 8; this.substeps = Math.max(1, opts.substeps || 1); this.maxSteps = opts.maxSteps || 6;
      this.mu = opts.friction !== undefined ? opts.friction : 0.85; this.restitution = opts.restitution !== undefined ? opts.restitution : 0.12;
      this.gravity = opts.gravity !== undefined ? opts.gravity : G; this.acc = 0; this.alpha = 0; this.target = null; this.poseDt = 1 / 60;
      this.str = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.strGoal = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.phys = { pelvis: 1, spine: 1, head: 1, arms: 1, legs: 1 };
      this.rampT = 0.1; this.support = 0; this.supportGoal = 0; this.contactList = []; this._cs = []; this.lastForce = 0;
      this.state = { mode: 'animated', asleep: false, sleepT: 0, simTime: 0, steps: 0, visual: 0, strength: 0, support: 0, recoveryT: 0, recoveryDur: 0, done: false, penetration: 0, contacts: 0, partial: null };
      this.profileName = typeof opts.profile === 'string' ? opts.profile : 'default';
      this._recompute(); this._flagKin();
    }
    /* ------------------------------ modos */
    setMode(mode, blend) {
      if (MODES.indexOf(mode) < 0) throw new Error('PhysRig: modo inválido ' + mode);
      const st = this.state, prev = st.mode; st.mode = mode; st.done = false; this.wake();
      let ramp = 0.1;
      if (mode === 'animated') { this.strGoal = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.phys = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.supportGoal = 0; st.visual = 0; if (typeof blend === 'number') ramp = blend; }
      else if (mode === 'partial') {
        const base = { pelvis: 0, legs: 0, spine: 1, head: 1, arms: 1 };
        if (typeof blend === 'number') for (const r of REGIONS) base[r] = clamp(blend, 0, 1); else if (blend) for (const r in blend) if (r in base) base[r] = clamp(blend[r], 0, 1);
        this.phys = base; st.partial = Object.assign({}, base); st.visual = 1; this.supportGoal = 0;
        for (const r of REGIONS) this.strGoal[r] = base[r] > 0.001 ? 1 - 0.65 * base[r] : 0;
      } else if (mode === 'active') { this.phys = { pelvis: 1, spine: 1, head: 1, arms: 1, legs: 1 }; for (const r of REGIONS) this.strGoal[r] = 1; st.visual = 1; if (typeof blend === 'number') ramp = blend; }
      else if (mode === 'passive') { this.phys = { pelvis: 1, spine: 1, head: 1, arms: 1, legs: 1 }; for (const r of REGIONS) this.strGoal[r] = 0; this.supportGoal = 0; st.visual = 1; if (typeof blend === 'number') ramp = blend; }
      else { // recovery
        this.phys = { pelvis: 1, spine: 1, head: 1, arms: 1, legs: 1 }; st.recoveryDur = typeof blend === 'number' && blend > 0 ? blend : 0.7; st.recoveryT = 0; st.visual = 1;
        for (const r of REGIONS) this.strGoal[r] = 1; this.supportGoal = 1; ramp = st.recoveryDur * 0.5;
      }
      this.rampT = Math.max(ramp, 1e-3); if (ramp <= 1e-3) { for (const r of REGIONS) this.str[r] = this.strGoal[r]; this.support = this.supportGoal; }
      this._flagKin(); this._recompute(); this._resetAcc();
      if (mode === 'recovery') { for (const r of REGIONS) this.str[r] = 0.15 * this.strGoal[r]; this.support = 0.1; }
      return this;
    }
    /* força-alvo do músculo de uma região (0..1,5): o equilíbrio (balance.js) enfraquece as pernas na queda e amolece o tronco ao absorver um empurrão */
    setStrength(region, s, ramp) { if (region in this.strGoal) this.strGoal[region] = clamp(s, 0, 1.5); if (ramp > 0) this.rampT = Math.max(ramp, 1e-3); this.wake(); }
    /* direção do segmento do corpo (osso -> ponta) no mundo para a orientação q (padrão: a atual) */
    segDir(name, q) { const b = this.byName[name]; return qrot(q || b.q, b.segL); }
    setSupport(w) { this.supportGoal = clamp(w, 0, 1); if (this.state.mode === 'animated') this.support = this.supportGoal; this.wake(); }
    setProfile(p) { this.profile = typeof p === 'string' ? PROFILES[p] || PROFILES.default : p; this.profileName = typeof p === 'string' ? p : 'custom'; this._recompute(); }
    _flagKin() {
      const animated = this.state.mode === 'animated';
      for (const b of this.bodies) {
        const kin = animated || (this.state.mode === 'partial' && this.phys[b.region] <= 0.001);
        if (kin !== b.kin) { b.kin = kin; b.kv = [0, 0, 0]; b.kw = [0, 0, 0]; b.kRem = 0; }
        b.invM = kin ? 0 : b.invM0; b.invIl = kin ? M3_0 : b.invIl0;
      }
    }
    _recompute() {                                              // ganhos por junta (mudam com o perfil e a massa)
      const ms = this.massTotal / 75;
      for (const j of this.joints) { const r = this.profile[j.region]; j.freq = r.freq; j.zeta = r.zeta; j.maxT = r.max * ms * j.str; }
    }
    wake() { this.state.asleep = false; this.state.sleepT = 0; }
    _resetAcc() { for (const j of this.joints) { j.accP = [0, 0, 0]; j.accM = [0, 0, 0]; } for (const b of this.bodies) for (const pt of b.pts) { pt.aN = pt.aT1 = pt.aT2 = 0; } }
    /* ------------------------------ pose alvo, velocidades herdadas */
    _bodyFromBone(b, bp) {                                      // centro e orientação do corpo a partir da pose do osso
      const q = qnorm(bp.q), c = vadd(bp.p, qrot(q, vmul(b.boneOff, -1)));
      return { p: c, q };
    }
    /* pose: { osso: {p:[x,y,z], q:[x,y,z,w]} } em coordenadas de MUNDO. dt = tempo desde a pose anterior (padrão 1/60). */
    setTargetPose(pose, dt) {
      dt = dt > 1e-5 ? dt : 1 / 60; this.poseDt = dt; const st = this.state; this.target = pose;
      for (const b of this.bodies) {
        const bp = pose[b.bone]; if (!bp) continue; const t = this._bodyFromBone(b, bp);
        if (st.mode === 'animated') {                           // anim manda: cola o corpo na pose e guarda v/w por diferença
          const inv = 1 / dt, ok = b.hasPose;
          if (ok) {
            b.v = [(t.p[0] - b.p[0]) * inv, (t.p[1] - b.p[1]) * inv, (t.p[2] - b.p[2]) * inv]; b.w = vmul(qrotvec(qmul(t.q, qconj(b.q))), inv);
            const sp = vlen(b.v); if (sp > 60) b.v = vmul(b.v, 60 / sp); const sw = vlen(b.w); if (sw > 40) b.w = vmul(b.w, 40 / sw);
          }
          b.p = t.p; b.q = t.q; b.pp = t.p.slice(); b.qp = t.q.slice(); b.hasPose = true; b.tp = t.p.slice(); b.tq = t.q.slice();
        } else {
          b.tp = t.p; b.tq = t.q;
          if (b.kin) { b.kv = vmul(vsub(t.p, b.p), 1 / dt); b.kw = vmul(qrotvec(qmul(t.q, qconj(b.q))), 1 / dt); b.kRem = dt; }
        }
      }
      this.alpha = 0;
    }
    /* soma o movimento de um corpo rígido (veículo/chão móvel) a todos os corpos: v + w x (p - about) */
    inherit(o) {
      const v = o.v || [0, 0, 0], w = o.w || [0, 0, 0], about = o.about || this.com().p;
      for (const b of this.bodies) { const r = vsub(b.p, about), vw = vcross(w, r); b.v = [b.v[0] + v[0] + vw[0], b.v[1] + v[1] + vw[1], b.v[2] + v[2] + vw[2]]; b.w = vadd(b.w, w); }
      this.wake(); return this;
    }
    applyImpulse(name, imp, point) {
      const b = this.byName[name]; if (!b) throw new Error('PhysRig: corpo ' + name); this.wake();
      const r = point ? vsub(point, b.p) : [0, 0, 0], iw = this._invIw(b);
      b.v = vadd(b.v, vmul(imp, b.kin ? 0 : b.invM0)); const L = vcross(r, imp); b.w = vadd(b.w, m3v(iw, L[0], L[1], L[2]));
    }
    _invIw(b) { const R = m3q(b.q); return m3sand(R, b.invIl0); }
    translate(d) { for (const b of this.bodies) { b.p = vadd(b.p, d); b.pp = vadd(b.pp, d); b.tp = vadd(b.tp, d); } for (const p of this.bodies) p.plane.ok = false; }
    bounce(n, e) { for (const b of this.bodies) { const vn = vdot(b.v, n); if (vn < 0) b.v = vsub(b.v, vmul(n, (1 + (e || 0)) * vn)); } this.wake(); }
    setColliders(list) {
      this.colliders = list || [];
      if (this.state.asleep && this.colliders.length) { const c = this.com().p; for (const k of this.colliders) { const m = this._segPt(k.a, k.b, c); if (vlen(vsub(c, m)) < k.r + 2.2 && (k.v && vlen(k.v) > 0.5)) { this.wake(); break; } } }
    }
    _segPt(a, b, p) { const ab = vsub(b, a), l2 = vdot(ab, ab), t = l2 > EPS ? clamp(vdot(vsub(p, a), ab) / l2, 0, 1) : 0; return vadd(a, vmul(ab, t)); }
    /* ------------------------------ consultas */
    com() {
      let m = 0, p = [0, 0, 0], v = [0, 0, 0];
      for (const b of this.bodies) { m += b.mass; p = vadd(p, vmul(b.p, b.mass)); v = vadd(v, vmul(b.v, b.mass)); }
      return { p: vmul(p, 1 / m), v: vmul(v, 1 / m), mass: m };
    }
    momentum() { // linear total e angular em torno do COM
      const c = this.com(); let L = [0, 0, 0], P = [0, 0, 0];
      for (const b of this.bodies) {
        P = vadd(P, vmul(b.v, b.mass)); const Iw = m3sand(m3q(b.q), b.Il), r = vsub(b.p, c.p), lw = m3v(Iw, b.w[0], b.w[1], b.w[2]);
        L = vadd(L, vadd(lw, vcross(r, vmul(b.v, b.mass))));
      }
      return { linear: P, angular: L };
    }
    energy() {
      let e = 0;
      for (const b of this.bodies) { const Iw = m3sand(m3q(b.q), b.Il), l = m3v(Iw, b.w[0], b.w[1], b.w[2]); e += 0.5 * b.mass * vdot(b.v, b.v) + 0.5 * vdot(b.w, l) + b.mass * this.gravity * b.p[1]; }
      return e;
    }
    contacts() { return this.contactList; }
    body(name) { return this.byName[name]; }
    /* ângulos atuais da junta (testes/depuração): swing x/y e twist (cone) ou flexão (dobradiça), em rad */
    jointAngles(j) {
      if (typeof j === 'string') j = this.joints.find(k => k.name === j);
      const qd = qmul(qmul(qconj(j.a.q), j.b.q), qconj(j.relRef)), tw = this._twist(qd, j.hinge ? j.hA : j.tA);
      if (j.hinge) return { flex: tw.angle };
      const sw = qrotvec(tw.swing); return { sx: vdot(sw, j.e1), sy: vdot(sw, j.e2), twist: tw.angle };
    }
    _twist(qd, axis) {                                          // decompõe qd = swing * twist (twist em torno de axis); ângulo em (-pi, pi]
      let x = qd[0], y = qd[1], z = qd[2], w = qd[3]; if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
      const pr = x * axis[0] + y * axis[1] + z * axis[2], l = Math.sqrt(pr * pr + w * w);
      const tq = l > 1e-9 ? [axis[0] * pr / l, axis[1] * pr / l, axis[2] * pr / l, w / l] : [0, 0, 0, 1];
      return { angle: 2 * Math.atan2(pr, w), swing: qmul([x, y, z, w], qconj(tq)) };
    }
    /* ------------------------------ escrita da pose */
    /* mistura a pose física (interpolada) em `pose` com peso weight*state.visual (1 = só física). Cria as entradas que faltarem. -> pose */
    writePose(pose, weight) {
      const w = (weight === undefined ? 1 : weight) * this.state.visual; if (w <= 1e-4) return pose;
      const a = this.alpha;
      for (const b of this.bodies) {
        const p = a < 1 ? [b.pp[0] + (b.p[0] - b.pp[0]) * a, b.pp[1] + (b.p[1] - b.pp[1]) * a, b.pp[2] + (b.p[2] - b.pp[2]) * a] : b.p, q = a < 1 ? qnlerp(b.qp, b.q, a) : b.q;
        const bp = vadd(p, qrot(q, vmul(b.boneOff, 1))), e = pose[b.bone];
        // boneOff = centro->osso: p_osso = p_centro + q*boneOff
        if (!e || w >= 0.9999) pose[b.bone] = { p: bp, q: q.slice() }; else { e.p = [e.p[0] + (bp[0] - e.p[0]) * w, e.p[1] + (bp[1] - e.p[1]) * w, e.p[2] + (bp[2] - e.p[2]) * w]; e.q = qslerp(qnorm(e.q), q, w); }
      }
      return pose;
    }
    /* ------------------------------ passo */
    step(dt) {
      const st = this.state; if (!(dt > 0)) return 0;
      if (st.mode === 'animated') { st.simTime += dt; this.acc = 0; return 0; }
      if (st.asleep) { st.simTime += dt; return 0; }
      this.acc += Math.min(dt, 0.1); let n = 0;
      while (this.acc >= H - 1e-7 && n < this.maxSteps) { this._fixed(H); this.acc -= H; n++; if (st.asleep || st.mode === 'animated') { this.acc = 0; break; } }
      if (n >= this.maxSteps) this.acc = Math.min(this.acc, H);
      this.alpha = clamp(this.acc / H, 0, 1); return n;
    }
    _fixed(H0) {
      const st = this.state, h = H0 / this.substeps;
      for (const b of this.bodies) { const p = b.p, q = b.q, pp = b.pp, qp = b.qp; pp[0] = p[0]; pp[1] = p[1]; pp[2] = p[2]; qp[0] = q[0]; qp[1] = q[1]; qp[2] = q[2]; qp[3] = q[3]; }
      // rampas de força
      const k = Math.min(1, H0 / this.rampT);
      for (const r of REGIONS) this.str[r] += (this.strGoal[r] - this.str[r]) * k;
      this.support += (this.supportGoal - this.support) * k;
      st.strength = (this.str.spine + this.str.arms + this.str.legs + this.str.head) / 4; st.support = this.support;
      if (st.mode === 'recovery') {
        st.recoveryT += H0; st.visual = 1 - sm(st.recoveryT / st.recoveryDur);
        if (st.recoveryT >= st.recoveryDur) { this._finishRecovery(); return; }
      }
      for (let s = 0; s < this.substeps; s++) this._sub(h);
      st.simTime += H0; st.steps++;
      // sono: só ragdoll passivo em repouso
      if (st.mode === 'passive') {
        let mv = 0, mw = 0; for (const b of this.bodies) { mv = Math.max(mv, vlen(b.v)); mw = Math.max(mw, vlen(b.w)); }
        if (mv < 0.09 && mw < 0.7 && st.contacts > 0) { st.sleepT += H0; if (st.sleepT > 0.6) { st.asleep = true; for (const b of this.bodies) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; } this.alpha = 1; } } else st.sleepT = 0;
      }
    }
    _finishRecovery() {
      const st = this.state;
      for (const b of this.bodies) { if (b.tq) { b.p = b.tp.slice(); b.q = b.tq.slice(); b.pp = b.p.slice(); b.qp = b.q.slice(); } b.v = [0, 0, 0]; b.w = [0, 0, 0]; b.hasPose = true; }
      st.mode = 'animated'; st.done = true; st.visual = 0; this.phys = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.strGoal = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 }; this.str = { pelvis: 0, spine: 0, head: 0, arms: 0, legs: 0 };
      this.supportGoal = 0; this.support = 0; this._flagKin(); this._recompute(); this.contactList = []; st.contacts = 0;
    }
    /* ------------------------------ um subpasso de dinâmica */
    _sub(h) {
      const B = this.bodies, J = this.joints, st = this.state, g = this.gravity, rig = this;
      for (const b of B) {                                       // matrizes, gravidade, cinemáticos
        if (b.R === IDENT) b.R = [1, 0, 0, 0, 1, 0, 0, 0, 1]; rotMat(b.q, b.R);
        if (b.kin) {
          b.invIw = M3_0; const t = Math.min(h, b.kRem);
          if (t > 0) { b.p = vadd(b.p, vmul(b.kv, t)); const wv = vlen(b.kw); if (wv > 1e-9) b.q = qnorm(qmul(qaxis(vmul(b.kw, 1 / wv), wv * t), b.q)); b.kRem -= t; if (b.kRem <= 1e-9 && b.tq) { b.p = b.tp.slice(); b.q = b.tq.slice(); b.kRem = 0; b.kv = [0, 0, 0]; b.kw = [0, 0, 0]; } }
          b.v = b.kv; b.w = b.kw; continue;
        }
        if (b.invIw === M3_0 || !b.invIw) b.invIw = [0, 0, 0, 0, 0, 0, 0, 0, 0]; sandRDRt(b.R, b.invIl0, b.invIw);
        b.v[1] -= g * h; const dv = 1 - 0.05 * h, dw = 1 - (b.touch ? 3.0 : 0.1) * h; b.v[0] *= dv; b.v[1] *= dv; b.v[2] *= dv; b.w[0] *= dw; b.w[1] *= dw; b.w[2] *= dw;
        const sp = vlen(b.v); if (sp > 70) { b.v = vmul(b.v, 70 / sp); } const sw = vlen(b.w); if (sw > 45) { b.w = vmul(b.w, 45 / sw); }
      }
      // pré-cálculo das juntas
      const prof = this.profile, passW = (prof.passive === undefined ? 1 : prof.passive);
      for (const j of J) {
        const A = j.a, C = j.b; if (A.kin && C.kin) { j.skip = true; continue; } j.skip = false;
        j.rAw = qrot(A.q, j.rA); j.rBw = qrot(C.q, j.rB);
        const iM = A.invM + C.invM, K = _Kb; K[0] = iM; K[1] = 0; K[2] = 0; K[3] = 0; K[4] = iM; K[5] = 0; K[6] = 0; K[7] = 0; K[8] = iM;
        if (!A.kin) addSkewSand(K, j.rAw, A.invIw); if (!C.kin) addSkewSand(K, j.rBw, C.invIw);
        inv3(K, j.Kp || (j.Kp = [0, 0, 0, 0, 0, 0, 0, 0, 0]));
        // amortecimento passivo da junta ("articulação frouxa"): tira uma fração da velocidade relativa por passo
        const trK = A.invIw[0] + A.invIw[4] + A.invIw[8] + C.invIw[0] + C.invIw[4] + C.invIw[8], mEff = trK > 1e-12 ? 3 / trK : 0, al = (1 - Math.exp(-h * 5 * passW)) * mEff;
        if (al > 0) impAng(j.b, -(C.w[0] - A.w[0]) * al, -(C.w[1] - A.w[1]) * al, -(C.w[2] - A.w[2]) * al), impAng(j.a, (C.w[0] - A.w[0]) * al, (C.w[1] - A.w[1]) * al, (C.w[2] - A.w[2]) * al);
        // músculo (restrição macia): força pelo filho; filho cinemático não tem torque ativo
        j.mOn = false; const s = C.kin ? 0 : this.str[j.region];
        if (s > 0.002 && this.target && this.target[A.bone] && this.target[C.bone]) {
          const KW = m3add(A.invIw, C.invIw), om = 2 * Math.PI * j.freq, jp = [A.p[0] + j.rAw[0], A.p[1] + j.rAw[1], A.p[2] + j.rAw[2]];
          let Isub = 0; for (let q = 0; q < j.sub.length; q++) { const o = j.sub[q], dx = o.p[0] - jp[0], dy = o.p[1] - jp[1], dz = o.p[2] - jp[2]; Isub += j.trIl[q] + o.mass * (dx * dx + dy * dy + dz * dz) * 0.667; }
          const m = Math.max(mEff, Isub);
          const kS = s * m * om * om, dS = s * 2 * m * j.zeta * om;
          j.gam = 1 / (h * (dS + h * kS) + 1e-12); j.bh = kS / (dS + h * kS + 1e-12); j.cap = Math.max(j.maxT * Math.max(s, 0.06), 6 * m) * h;
          j.Km = m3inv(m3add(KW, [j.gam, 0, 0, 0, j.gam, 0, 0, 0, j.gam]));
          const rel = qmul(qconj(A.tq), C.tq), goal = qmul(A.q, rel); j.E = qrotvec(qmul(goal, qconj(C.q))); j.mOn = true;
        }
        // acumuladores do músculo e dos limites reiniciam a cada passo; só a junta de ponto aquece
        if (!j.mOn) j.accM = [0, 0, 0]; else if (j.accM[0] || j.accM[1] || j.accM[2]) { const L = j.accM; if (vlen(L) > j.cap) { const k = j.cap / vlen(L); L[0] *= k; L[1] *= k; L[2] *= k; } this._impAng(j, L); }
        j.accTwLo = j.accTwHi = j.accSw = j.accHLo = j.accHHi = 0;
        // limites
        const qd = qmul(qmul(qconj(A.q), C.q), qconj(j.relRef)); j.qd = qd;
        const dec = this._twist(qd, j.hinge ? j.hA : j.tA); j.tw = dec.angle;
        if (j.hinge) { const sw = qrotvec(dec.swing); j.h1 = vdot(sw, j.pu); j.h2 = vdot(sw, j.pf); j.hw = qrot(A.q, j.hA); j.u1 = qrot(A.q, j.pu); j.u2 = qrot(A.q, j.pf); }
        else {
          const sw = qrotvec(dec.swing), sx = vdot(sw, j.e1), sy = vdot(sw, j.e2), L = j.lim, lx = sx >= 0 ? L.x[1] : -L.x[0], ly = sy >= 0 ? L.y[1] : -L.y[0];
          const r = Math.sqrt((sx / lx) * (sx / lx) + (sy / ly) * (sy / ly)); j.swOn = r > 0.0001;
          if (j.swOn) { const gx = sx / (lx * lx), gy = sy / (ly * ly), gl = Math.hypot(gx, gy) || 1, dl = vnorm(vadd(vmul(j.e1, gx / gl), vmul(j.e2, gy / gl))); j.swDir = qrot(A.q, dl); const sn = Math.hypot(sx, sy); j.swC = r >= 1 ? sn * (1 - 1 / r) : -sn * (1 / r - 1); }
          j.twAx = qrot(C.q, j.tC);      // eixo do FILHO no mundo: girar em torno dele muda o twist exatamente (pai ou filho)
        }
        // aquecimento (ponto + limites)
        j.accP = vmul(j.accP, 0.6); const P = j.accP; if (P[0] || P[1] || P[2]) this._impPt(j, P, 1);
      }
      // suporte da pelve
      const pel = this.bodies[0], supOn = this.support > 0.002 && !pel.kin && this.target && pel.tp;
      let sp = null;
      if (supOn) {
        const pr = prof.support, om = 2 * Math.PI * pr.freq, M = this.massTotal, ms = this.massTotal / 75;
        const Kt = pel.invM, kF = M * om * om * this.support, dF = 2 * M * pr.zeta * om * this.support;
        const KR = pel.invIw, tr = KR[0] + KR[4] + KR[8], mI = tr > 1e-12 ? 3 / tr : 0, kT = mI * om * om * this.support, dT = 2 * mI * pr.zeta * om * this.support;
        sp = { mF: 1 / (Kt + 1 / (h * (dF + h * kF) + 1e-12)), gF: 1 / (h * (dF + h * kF) + 1e-12), bF: kF / (dF + h * kF + 1e-12), capF: pr.maxForce * ms * this.support * h, accF: [0, 0, 0],
          gT: 1 / (h * (dT + h * kT) + 1e-12), bT: kT / (dT + h * kT + 1e-12), capT: pr.maxTorque * ms * this.support * h, accT: [0, 0, 0] };
        sp.KT = m3inv(m3add(KR, [sp.gT, 0, 0, 0, sp.gT, 0, 0, 0, sp.gT]));
        sp.Et = qrotvec(qmul(pel.tq, qconj(pel.q))); sp.Ep = vsub(pel.tp, pel.p);
      }
      // contatos
      this._gen(h);
      const cs = this._cs, nc = cs.length;
      for (let i = 0; i < nc; i++) {                              // aquecimento dos contatos
        const c = cs[i], pt = c.pt; if (c.kind === 0) { const aN = pt.aN * 0.9, a1 = pt.aT1 * 0.9, a2 = pt.aT2 * 0.9; c.aN = aN; c.a1 = a1; c.a2 = a2; this._impC(c, aN * c.nx + a1 * c.t1x + a2 * c.t2x, aN * c.ny + a1 * c.t1y + a2 * c.t2y, aN * c.nz + a1 * c.t1z + a2 * c.t2z); }
      }
      // iterações
      for (let it = 0; it < this.iters; it++) {
        for (let i = 0; i < nc; i++) this._solveC(cs[i], h, it);        // contatos primeiro, juntas por último (o limite de junta é mais importante que a folga do contato)
        if (sp) this._support(sp, pel, h);
        for (const j of J) {
          if (j.skip) continue;
          if (j.mOn) this._muscle(j, h);
          this._limits(j, h);
          this._ptJoint(j, h);
        }
      }
      // integração
      for (const b of B) {
        if (b.kin) continue;
        b.p[0] += b.v[0] * h; b.p[1] += b.v[1] * h; b.p[2] += b.v[2] * h;
        const wv = vlen(b.w); if (wv > 1e-9) b.q = qnorm(qmul(qaxis([b.w[0] / wv, b.w[1] / wv, b.w[2] / wv], wv * h), b.q));
      }
      this._project(0.9); this._projLimits();
      // guarda impulsos de contato para o próximo aquecimento + lista pública
      st.contacts = nc; const list = []; let pen = 0;
      for (let i = 0; i < nc; i++) {
        const c = cs[i]; if (c.kind === 0) { c.pt.aN = c.aN; c.pt.aT1 = c.a1; c.pt.aT2 = c.a2; }
        if (c.aN > 1e-9) list.push({ body: c.b.name, point: [c.px, c.py, c.pz], normal: [c.nx, c.ny, c.nz], force: c.aN / h, kind: c.kind ? 'collider' : 'ground' });
        if (c.dist < 0) pen = Math.max(pen, -c.dist);
      }
      for (const b of B) for (const pt of b.pts) if (!pt.hit) { pt.aN *= 0.5; pt.aT1 *= 0.5; pt.aT2 *= 0.5; } else pt.hit = false;
      this.contactList = list; st.penetration = pen;
    }
    /* correção de posição das âncoras das juntas (NGS): não mexe em velocidade, então não injeta energia */
    _project(k) {
      for (let it = 0; it < 2; it++) for (const j of this.joints) {
        if (j.skip) continue; const A = j.a, C = j.b, rA = qrot(A.q, j.rA), rB = qrot(C.q, j.rB);
        const ex = C.p[0] + rB[0] - A.p[0] - rA[0], ey = C.p[1] + rB[1] - A.p[1] - rA[1], ez = C.p[2] + rB[2] - A.p[2] - rA[2];
        if (ex * ex + ey * ey + ez * ez < 1e-10) continue;
        const K = j.Kp, px = -(K[0] * ex + K[1] * ey + K[2] * ez) * k, py = -(K[3] * ex + K[4] * ey + K[5] * ez) * k, pz = -(K[6] * ex + K[7] * ey + K[8] * ez) * k;
        posImp(A, rA, -px, -py, -pz); posImp(C, rB, px, py, pz);
      }
    }
    /* correção de posição dos limites: recalcula a rotação relativa qd = swing * twist, leva cada parte ao permitido (twist, cone elíptico, dobradiça) e muda o filho e o pai direto
       para a orientação-alvo (slerp, partilha pela inércia), sem compor rotações de swing (que gerariam twist). Funciona em qualquer ângulo. */
    _projLimits() {
      for (let pass = 0; pass < 3; pass++) {                       // várias passadas: corrigir uma junta mexe nas vizinhas (cadeia tronco -> ombro -> cotovelo)
        let moved = 0;
        for (let ji = this.joints.length - 1; ji >= 0; ji--) { const j = this.joints[ji]; if (j.skip) continue; moved += this._projLimit(j); }
        if (!moved) break;
      }
    }
    /* uma junta: devolve 1 se mexeu. Girar a orientação sem mexer na velocidade muda L = I(q)·w; o momento angular do par é restituído por um giro comum (Δw igual nos dois,
       repartido pela inércia), então o limite não injeta nem tira momento angular. */
    _projLimit(j) {
      const A = j.a, C = j.b, qd = qmul(qmul(qconj(A.q), C.q), qconj(j.relRef)), L = j.lim, axA = j.hinge ? j.hA : j.tA;
      const dec = this._twist(qd, axA), lo = j.hinge ? j.lo : L.tw[0], hi = j.hinge ? j.hi : L.tw[1], tws = clamp(dec.angle, lo, hi), sw = qrotvec(dec.swing);
      let sws = null;
      if (j.hinge) { if (vdot(sw, sw) > 4e-6) sws = [0, 0, 0]; }
      else { const sx = vdot(sw, j.e1), sy = vdot(sw, j.e2), lx = sx >= 0 ? L.x[1] : -L.x[0], ly = sy >= 0 ? L.y[1] : -L.y[0], r = Math.hypot(sx / lx, sy / ly); if (r > 1.002) sws = vmul(sw, 1 / r); }
      if (!sws && Math.abs(tws - dec.angle) <= 0.002) return 0;
      let qs = dec.swing; if (sws) { const sa = vlen(sws); qs = sa > 1e-9 ? qaxis(vmul(sws, 1 / sa), sa) : [0, 0, 0, 1]; }
      const qa = qmul(qs, qaxis(axA, tws)), rv = qrotvec(qmul(qa, qconj(qd))), ang = vlen(rv); if (ang < 0.002) return 0;
      const ax = qrot(A.q, vmul(rv, 1 / ang)), kc = A.kin ? 0 : quad(A.invIw, ax[0], ax[1], ax[2]), kd = C.kin ? 0 : quad(C.invIw, ax[0], ax[1], ax[2]), sum = kc + kd; if (sum < 1e-12) return 0;
      const Lb = this._pairL(A, C);
      const rr = qmul(qa, j.relRef), f = Math.min(1, 0.9 / ang);
      if (!C.kin) C.q = qslerp(C.q, qnorm(qmul(A.q, rr)), f * kd / sum);
      if (!A.kin) A.q = qslerp(A.q, qnorm(qmul(C.q.slice(), qconj(rr))), f * kc / sum);
      // momento angular do par: restitui
      const La = this._pairL(A, C), dL = [La[0] - Lb[0], La[1] - Lb[1], La[2] - Lb[2]];
      if (dL[0] * dL[0] + dL[1] * dL[1] + dL[2] * dL[2] > 1e-12) {
        const IA = A.kin ? M3_0 : m3sand(m3q(A.q), A.Il), IC = C.kin ? M3_0 : m3sand(m3q(C.q), C.Il), Is = m3inv(m3add(IA, IC)), u = m3v(Is, -dL[0], -dL[1], -dL[2]);
        if (!A.kin) { A.w[0] += u[0]; A.w[1] += u[1]; A.w[2] += u[2]; } if (!C.kin) { C.w[0] += u[0]; C.w[1] += u[1]; C.w[2] += u[2]; }
      }
      // a velocidade relativa que ainda empurra para fora (contra o sentido da correção) é removida
      const rel = (C.w[0] - A.w[0]) * ax[0] + (C.w[1] - A.w[1]) * ax[1] + (C.w[2] - A.w[2]) * ax[2];
      if (rel < 0) { const d = -rel / sum; impAng(C, ax[0] * d, ax[1] * d, ax[2] * d); impAng(A, -ax[0] * d, -ax[1] * d, -ax[2] * d); }
      return 1;
    }
    _pairL(A, C) {                                              // Σ I(q)·w dos dois corpos (as posições não mudam na correção angular)
      let x = 0, y = 0, z = 0;
      for (const b of [A, C]) { if (b.kin) continue; const I = m3sand(m3q(b.q), b.Il), l = m3v(I, b.w[0], b.w[1], b.w[2]); x += l[0]; y += l[1]; z += l[2]; }
      return [x, y, z];
    }
    /* ---- helpers de impulso */
    _impPt(j, P, sign) { impLin(j.a, j.rAw[0], j.rAw[1], j.rAw[2], -P[0] * sign, -P[1] * sign, -P[2] * sign); impLin(j.b, j.rBw[0], j.rBw[1], j.rBw[2], P[0] * sign, P[1] * sign, P[2] * sign); }
    _impAng(j, L) { impAng(j.a, -L[0], -L[1], -L[2]); impAng(j.b, L[0], L[1], L[2]); }
    _muscle(j, h) {
      const A = j.a, C = j.b, ac = j.accM, E = j.E, r0 = C.w[0] - A.w[0], r1 = C.w[1] - A.w[1], r2 = C.w[2] - A.w[2];
      const l = m3v(j.Km, j.bh * E[0] - r0 - j.gam * ac[0], j.bh * E[1] - r1 - j.gam * ac[1], j.bh * E[2] - r2 - j.gam * ac[2]); let n0 = [ac[0] + l[0], ac[1] + l[1], ac[2] + l[2]]; const nl = vlen(n0);
      if (nl > j.cap) { const k = j.cap / nl; n0 = [n0[0] * k, n0[1] * k, n0[2] * k]; }
      const d = [n0[0] - ac[0], n0[1] - ac[1], n0[2] - ac[2]]; j.accM = n0; this._impAng(j, d);
    }
    _ptJoint(j, h) {
      const A = j.a, C = j.b, rA = j.rAw, rB = j.rBw, Av = A.v, Aw = A.w, Cv = C.v, Cw = C.w;
      const cx = Cv[0] + Cw[1] * rB[2] - Cw[2] * rB[1] - Av[0] - Aw[1] * rA[2] + Aw[2] * rA[1], cy = Cv[1] + Cw[2] * rB[0] - Cw[0] * rB[2] - Av[1] - Aw[2] * rA[0] + Aw[0] * rA[2], cz = Cv[2] + Cw[0] * rB[1] - Cw[1] * rB[0] - Av[2] - Aw[0] * rA[1] + Aw[1] * rA[0];
      const K = j.Kp, px = -(K[0] * cx + K[1] * cy + K[2] * cz), py = -(K[3] * cx + K[4] * cy + K[5] * cz), pz = -(K[6] * cx + K[7] * cy + K[8] * cz), ac = j.accP;
      ac[0] += px; ac[1] += py; ac[2] += pz;
      impLin(A, rA[0], rA[1], rA[2], -px, -py, -pz); impLin(C, rB[0], rB[1], rB[2], px, py, pz);
    }
    /* limite 1D em torno do eixo ax: Cdot <= -g/h (g>0 violado, com Baumgarte 0.2). acc fica <= 0. Retorna o novo acc. */
    _angRow(j, ax, g, acc, lo, hi, h) {
      const A = j.a, C = j.b, a0 = ax[0], a1 = ax[1], a2 = ax[2], rel = (C.w[0] - A.w[0]) * a0 + (C.w[1] - A.w[1]) * a1 + (C.w[2] - A.w[2]) * a2;
      const K = quad(A.invIw, a0, a1, a2) + quad(C.invIw, a0, a1, a2); if (K < 1e-12) return acc;
      const tgt = g > 0 ? 0 : -g / h, nAcc = Math.min(0, acc + -(rel - tgt) / K), d = nAcc - acc;
      if (d !== 0) { impAng(A, -a0 * d, -a1 * d, -a2 * d); impAng(C, a0 * d, a1 * d, a2 * d); }
      return nAcc;
    }
    _limits(j, h) {
      const A = j.a, C = j.b;
      if (j.hinge) {
        for (let k = 0; k < 2; k++) {                            // trava dos dois eixos fora da dobradiça (equalidade)
          const ax = k ? j.u2 : j.u1, g = k ? j.h2 : j.h1, a0 = ax[0], a1 = ax[1], a2 = ax[2], rel = (C.w[0] - A.w[0]) * a0 + (C.w[1] - A.w[1]) * a1 + (C.w[2] - A.w[2]) * a2;
          const K = quad(A.invIw, a0, a1, a2) + quad(C.invIw, a0, a1, a2); if (K < 1e-12) continue;
          const d = -rel / K; impAng(A, -a0 * d, -a1 * d, -a2 * d); impAng(C, a0 * d, a1 * d, a2 * d);
        }
        const th = j.tw, hw = j.hw;
        j.accHHi = this._angRow(j, hw, th - j.hi, j.accHHi, 0, 0, h);
        j.nhw = j.nhw || [0, 0, 0]; j.nhw[0] = -hw[0]; j.nhw[1] = -hw[1]; j.nhw[2] = -hw[2];
        j.accHLo = this._angRow(j, j.nhw, j.lo - th, j.accHLo, 0, 0, h);
        return;
      }
      const L = j.lim, tw = j.tw, t = j.twAx;
      j.accTwHi = this._angRow(j, t, tw - L.tw[1], j.accTwHi, 0, 0, h);
      j.nta = j.nta || [0, 0, 0]; j.nta[0] = -t[0]; j.nta[1] = -t[1]; j.nta[2] = -t[2];
      j.accTwLo = this._angRow(j, j.nta, L.tw[0] - tw, j.accTwLo, 0, 0, h);
      if (j.swOn) j.accSw = this._angRow(j, j.swDir, j.swC, j.accSw, 0, 0, h);
    }
    _support(s, pel, h) {
      // posição (3D): mola macia do centro da pelve no alvo
      const v = pel.v, rhs = [s.bF * s.Ep[0] - v[0] - s.gF * s.accF[0], s.bF * s.Ep[1] - v[1] - s.gF * s.accF[1], s.bF * s.Ep[2] - v[2] - s.gF * s.accF[2]];
      let n0 = [s.accF[0] + rhs[0] * s.mF, s.accF[1] + rhs[1] * s.mF, s.accF[2] + rhs[2] * s.mF]; const nl = vlen(n0); if (nl > s.capF) { const k = s.capF / nl; n0 = [n0[0] * k, n0[1] * k, n0[2] * k]; }
      const d = [n0[0] - s.accF[0], n0[1] - s.accF[1], n0[2] - s.accF[2]]; s.accF = n0; pel.v[0] += d[0] * pel.invM; pel.v[1] += d[1] * pel.invM; pel.v[2] += d[2] * pel.invM;
      // orientação
      const w = pel.w, r2 = [s.bT * s.Et[0] - w[0] - s.gT * s.accT[0], s.bT * s.Et[1] - w[1] - s.gT * s.accT[1], s.bT * s.Et[2] - w[2] - s.gT * s.accT[2]];
      const l = m3v(s.KT, r2[0], r2[1], r2[2]); let t0 = [s.accT[0] + l[0], s.accT[1] + l[1], s.accT[2] + l[2]]; const tl = vlen(t0); if (tl > s.capT) { const k = s.capT / tl; t0 = [t0[0] * k, t0[1] * k, t0[2] * k]; }
      const dt = [t0[0] - s.accT[0], t0[1] - s.accT[1], t0[2] - s.accT[2]]; s.accT = t0; const dw = m3v(pel.invIw, dt[0], dt[1], dt[2]); pel.w[0] += dw[0]; pel.w[1] += dw[1]; pel.w[2] += dw[2];
    }
    /* ---- contatos */
    _plane(b) {
      const pl = b.plane, gf = this.ground;
      if (!gf) { pl.ok = true; pl.x = b.p[0]; pl.z = b.p[2]; pl.y = 0; pl.gx = 0; pl.gz = 0; return pl; }
      if (pl.ok && Math.abs(b.p[0] - pl.x) + Math.abs(b.p[2] - pl.z) < 0.1) return pl;
      const e = 0.2, x = b.p[0], z = b.p[2], y0 = gf(x, z), y1 = gf(x + e, z), y2 = gf(x, z + e);
      pl.ok = true; pl.x = x; pl.z = z; pl.y = y0; pl.gx = (y1 - y0) / e; pl.gz = (y2 - y0) / e; return pl;
    }
    _gen(h) {
      const cs = this._cs; let n = 0;
      for (const b of this.bodies) {
        if (b.kin) continue;
        const pl = this._plane(b), slope = Math.abs(pl.gx) + Math.abs(pl.gz), hgt = pl.y + pl.gx * (b.p[0] - pl.x) + pl.gz * (b.p[2] - pl.z);
        const ny = 1 / Math.sqrt(1 + pl.gx * pl.gx + pl.gz * pl.gz), nx = -pl.gx * ny, nz = -pl.gz * ny;
        let t1x, t1y, t1z; if (Math.abs(nx) < 0.9) { t1x = 0; t1y = nz; t1z = -ny; } else { t1x = -nz; t1y = 0; t1z = nx; } { const l = Math.hypot(t1x, t1y, t1z) || 1; t1x /= l; t1y /= l; t1z /= l; }
        const t2x = ny * t1z - nz * t1y, t2y = nz * t1x - nx * t1z, t2z = nx * t1y - ny * t1x;
        const R = b.R, margin = 0.02 + vlen(b.v) * h; b.touch = false;
        const near = b.p[1] - b.bound <= hgt + slope * b.bound + margin + 0.05;
        for (let k = 0; k < b.pts.length; k++) {
          const pt = b.pts[k], l = pt.l, rx = R[0] * l[0] + R[1] * l[1] + R[2] * l[2], ry = R[3] * l[0] + R[4] * l[1] + R[5] * l[2], rz = R[6] * l[0] + R[7] * l[1] + R[8] * l[2];
          const px = b.p[0] + rx, py = b.p[1] + ry, pz = b.p[2] + rz;
          if (near) {
            const gh = pl.y + pl.gx * (px - pl.x) + pl.gz * (pz - pl.z), dist = (py - gh) * ny - pt.r;
            if (dist < margin) { const c = cs[n] || (cs[n] = {}); n++; this._fillC(c, b, pt, 0, rx, ry, rz, px, py, pz, nx, ny, nz, dist, t1x, t1y, t1z, t2x, t2y, t2z, this.mu, 0, 0, 0, h); pt.hit = true; b.touch = true; }
          }
          for (let ci = 0; ci < this.colliders.length; ci++) {
            const co = this.colliders[ci], ab = vsub(co.b, co.a), l2 = vdot(ab, ab), tt = l2 > EPS ? clamp(((px - co.a[0]) * ab[0] + (py - co.a[1]) * ab[1] + (pz - co.a[2]) * ab[2]) / l2, 0, 1) : 0;
            const cx = co.a[0] + ab[0] * tt, cy = co.a[1] + ab[1] * tt, cz = co.a[2] + ab[2] * tt; let dx = px - cx, dy = py - cy, dz = pz - cz; const dl = Math.hypot(dx, dy, dz), vc = co.v || [0, 0, 0];
            const dist = dl - co.r - pt.r, mg = 0.02 + (vlen(b.v) + vlen(vc)) * h; if (dist >= mg) continue;
            if (dl > 1e-6) { dx /= dl; dy /= dl; dz /= dl; } else { dx = 0; dy = 1; dz = 0; }
            let u1x, u1y, u1z; if (Math.abs(dx) < 0.9) { u1x = 0; u1y = dz; u1z = -dy; } else { u1x = -dz; u1y = 0; u1z = dx; } { const q = Math.hypot(u1x, u1y, u1z) || 1; u1x /= q; u1y /= q; u1z /= q; }
            const u2x = dy * u1z - dz * u1y, u2y = dz * u1x - dx * u1z, u2z = dx * u1y - dy * u1x;
            const c = cs[n] || (cs[n] = {}); n++; this._fillC(c, b, pt, 1, rx, ry, rz, px, py, pz, dx, dy, dz, dist, u1x, u1y, u1z, u2x, u2y, u2z, 0.5, vc[0], vc[1], vc[2], h);
          }
        }
      }
      cs.length = n;
    }
    _fillC(c, b, pt, kind, rx, ry, rz, px, py, pz, nx, ny, nz, dist, t1x, t1y, t1z, t2x, t2y, t2z, mu, cvx, cvy, cvz, h) {
      c.b = b; c.pt = pt; c.kind = kind; c.rx = rx; c.ry = ry; c.rz = rz; c.px = px; c.py = py; c.pz = pz; c.nx = nx; c.ny = ny; c.nz = nz; c.dist = dist;
      c.t1x = t1x; c.t1y = t1y; c.t1z = t1z; c.t2x = t2x; c.t2y = t2y; c.t2z = t2z; c.mu = mu; c.cvx = cvx; c.cvy = cvy; c.cvz = cvz; c.aN = 0; c.a1 = 0; c.a2 = 0;
      const kfor = (ax, ay, az) => { const cx = ry * az - rz * ay, cy = rz * ax - rx * az, cz = rx * ay - ry * ax, d = m3v(b.invIw, cx, cy, cz); return b.invM + (d[1] * rz - d[2] * ry) * ax + (d[2] * rx - d[0] * rz) * ay + (d[0] * ry - d[1] * rx) * az; };
      c.kn = kfor(nx, ny, nz) || 1e-9; c.k1 = kfor(t1x, t1y, t1z) || 1e-9; c.k2 = kfor(t2x, t2y, t2z) || 1e-9;
      const vn = (b.v[0] + b.w[1] * rz - b.w[2] * ry - cvx) * nx + (b.v[1] + b.w[2] * rx - b.w[0] * rz - cvy) * ny + (b.v[2] + b.w[0] * ry - b.w[1] * rx - cvz) * nz;
      c.e = vn < -1.5 ? -this.restitution * vn : 0;
    }
    _impC(c, ix, iy, iz) { impLin(c.b, c.rx, c.ry, c.rz, ix, iy, iz); }
    _solveC(c, h, it) {
      const b = c.b, v = b.v, w = b.w;
      const vx = v[0] + w[1] * c.rz - w[2] * c.ry - c.cvx, vy = v[1] + w[2] * c.rx - w[0] * c.rz - c.cvy, vz = v[2] + w[0] * c.ry - w[1] * c.rx - c.cvz;
      // atrito (limitado pelo impulso normal acumulado)
      const l1 = -(vx * c.t1x + vy * c.t1y + vz * c.t1z) / c.k1, l2 = -(vx * c.t2x + vy * c.t2y + vz * c.t2z) / c.k2;
      let n1 = c.a1 + l1, n2 = c.a2 + l2; const mx = c.mu * c.aN, ml = Math.hypot(n1, n2); if (ml > mx) { const k = ml > 1e-12 ? mx / ml : 0; n1 *= k; n2 *= k; }
      const d1 = n1 - c.a1, d2 = n2 - c.a2; c.a1 = n1; c.a2 = n2;
      if (d1 !== 0 || d2 !== 0) this._impC(c, d1 * c.t1x + d2 * c.t2x, d1 * c.t1y + d2 * c.t2y, d1 * c.t1z + d2 * c.t2z);
      // normal
      const vx2 = v[0] + w[1] * c.rz - w[2] * c.ry - c.cvx, vy2 = v[1] + w[2] * c.rx - w[0] * c.rz - c.cvy, vz2 = v[2] + w[0] * c.ry - w[1] * c.rx - c.cvz, vn = vx2 * c.nx + vy2 * c.ny + vz2 * c.nz;
      let tgt = c.dist > 0 ? -c.dist / h : Math.min(3, 0.2 * (-c.dist - 0.003) / h); if (c.dist <= 0 && tgt < 0) tgt = 0; if (c.e > tgt) tgt = c.e;
      const lam = (tgt - vn) / c.kn, nn = Math.max(0, c.aN + lam), dn = nn - c.aN; c.aN = nn;
      if (dn !== 0) this._impC(c, dn * c.nx, dn * c.ny, dn * c.nz);
    }
  }

  /* ---------------------------------------------------------------- API pública */
  const PhysRig = {
    H, MODES, REGIONS, PROFILES, MASS_PCT, BODY_DEFS, JOINT_DEFS,
    BONES: ['pelvis', 'spine', 'spine1', 'neck', 'head', 'lupperarm', 'lforearm', 'lhand', 'rupperarm', 'rforearm', 'rhand', 'lthigh', 'lcalf', 'lfoot', 'ltoe', 'rthigh', 'rcalf', 'rfoot', 'rtoe'],
    /* skeletonMap: { bones: { nome: {p:[x,y,z], q:[x,y,z,w]} (mundo, pose de referência) }, axes?: {side, up, fwd}, groundY?, soleR? }.
       opts: { mass (kg, 75), scale, profile ('default'|'strong'|'weak'|'stunned'|'limp'|objeto), ground: (x,z)=>y, iterations, substeps, friction, restitution, gravity } */
    create(skeletonMap, opts) { return new Rig(skeletonMap, opts); },
    /* humanóide sintético em pé olhando para +Z (esquerdo = +X), ossos com rotação identidade: referência dos testes e do editor. */
    humanoid(height) {
      const k = (height || 1.75) / 1.75, V = (x, y, z) => ({ p: [x * k, y * k, z * k], q: [0, 0, 0, 1] });
      const bones = { pelvis: V(0, 0.95, 0), spine: V(0, 0.97, 0), spine1: V(0, 1.15, 0), neck: V(0, 1.45, 0), head: V(0, 1.52, 0) };
      for (const [s, m] of [['l', 1], ['r', -1]]) {
        bones[s + 'upperarm'] = V(0.2 * m, 1.4, 0); bones[s + 'forearm'] = V(0.2 * m, 1.12, 0); bones[s + 'hand'] = V(0.2 * m, 0.86, 0);
        bones[s + 'thigh'] = V(0.09 * m, 0.92, 0); bones[s + 'calf'] = V(0.09 * m, 0.5, 0); bones[s + 'foot'] = V(0.09 * m, 0.08, 0); bones[s + 'toe'] = V(0.09 * m, 0.04, 0.15);
      }
      return { bones, axes: { side: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1] }, groundY: 0, soleR: 0.04 * k };
    },
    clonePose(pose) { const o = {}; for (const n in pose) o[n] = { p: pose[n].p.slice(), q: pose[n].q.slice() }; return o; },
    math: { vadd, vsub, vmul, vdot, vcross, vlen, vnorm, qmul, qconj, qrot, qaxis, qnorm, qrotvec, qslerp, qnlerp, qfromto }
  };

  /* ---------------------------------------------------------------- cola com ossos THREE (só usada no jogo; precisa de THREE global) */
  /* snapshot de referência do ator: ossos no mundo, eixos do modelo (lado esquerdo = +X local do grupo), raio da sola. Inclui escala do grupo. */
  PhysRig.skeletonFromActor = function (a, o) {
    const T = root.THREE; a.group.updateMatrixWorld(true);
    const bones = {}, pos = new T.Vector3(), q = new T.Quaternion(), gq = new T.Quaternion(); a.group.getWorldQuaternion(gq);
    for (const n of PhysRig.BONES) { const b = a.bones[a.index[n]]; if (!b) continue; pos.setFromMatrixPosition(b.matrixWorld); b.getWorldQuaternion(q); bones[n] = { p: [pos.x, pos.y, pos.z], q: [q.x, q.y, q.z, q.w] }; }
    const gqa = [gq.x, gq.y, gq.z, gq.w], sc = a.group.scale.x || 1;
    return { bones, axes: { side: qrot(gqa, [1, 0, 0]), up: [0, 1, 0], fwd: qrot(gqa, [0, 0, 1]) }, soleR: clamp((a.sole || 0.03) * sc, 0.025, 0.06) };
  };
  /* lê a pose atual (matrixWorld) dos ossos mapeados para `out` ({nome:{p,q}}, reaproveita) */
  PhysRig.readPose = function (a, out) {
    const T = root.THREE; out = out || {}; a.group.updateMatrixWorld(true);
    const pos = new T.Vector3(), q = new T.Quaternion();
    for (const n of PhysRig.BONES) { const b = a.bones[a.index[n]]; if (!b) continue; pos.setFromMatrixPosition(b.matrixWorld); b.getWorldQuaternion(q); const e = out[n] || (out[n] = { p: [0, 0, 0], q: [0, 0, 0, 1] }); e.p[0] = pos.x; e.p[1] = pos.y; e.p[2] = pos.z; e.q[0] = q.x; e.q[1] = q.y; e.q[2] = q.z; e.q[3] = q.w; }
    return out;
  };
  /* escreve `pose` (mundo) nos ossos do ator: só os ossos de corpo (rig.bodies) mudam de rotação; o resto segue a animação local. A pelve também move o grupo (posição). */
  PhysRig.applyPose = function (a, pose, rig) {
    const T = root.THREE, bones = a.bones, info = a.info, n = bones.length, drive = rig ? rig.bodies.map(b => b.bone) : ['pelvis', 'spine', 'spine1', 'head', 'lupperarm', 'lforearm', 'rupperarm', 'rforearm', 'lthigh', 'lcalf', 'lfoot', 'rthigh', 'rcalf', 'rfoot'];
    const map = PhysRig._map || (PhysRig._map = { wq: [], t1: new T.Quaternion(), t2: new T.Quaternion(), gq: new T.Quaternion(), p: new T.Vector3() });
    const wq = map.wq, set = new Set(drive); a.group.updateMatrixWorld(true); a.group.getWorldQuaternion(map.gq);
    for (let i = 0; i < n; i++) {
      const b = bones[i], par = info[i].parent, pq = par >= 0 ? wq[par] : (map.gq); const name = info[i].name;
      if (!wq[i]) wq[i] = new T.Quaternion();
      const pe = set.has(name) ? pose[name] : null;
      if (pe) { map.t1.set(pe.q[0], pe.q[1], pe.q[2], pe.q[3]); map.t2.copy(pq).invert(); b.quaternion.copy(map.t2.multiply(map.t1)); }
      wq[i].copy(pq).multiply(b.quaternion);
    }
    const pel = pose.pelvis; if (pel) {
      a.group.updateMatrixWorld(true); const bone = bones[a.index.pelvis]; bone.updateWorldMatrix(true, false); map.p.setFromMatrixPosition(bone.matrixWorld);
      a.group.position.x += pel.p[0] - map.p.x; a.group.position.y += pel.p[1] - map.p.y; a.group.position.z += pel.p[2] - map.p.z; a.group.updateMatrixWorld(true);
    }
  };

  root.PhysRig = PhysRig;
  if (typeof module !== 'undefined' && module.exports) module.exports = { PhysRig };
})(typeof globalThis !== 'undefined' ? globalThis : this);
