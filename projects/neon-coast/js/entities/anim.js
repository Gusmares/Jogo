/* NEON COAST — Animações reais do GTA San Andreas (arquivos .ifp, formato ANP3): leitor, amostragem e aplicação nos ossos */
'use strict';

/* ---------- leitura do ANP3 ----------
   Cabeçalho: 'ANP3', tamanho, nome do pacote[24], nº de animações.
   Animação: nome[24], nº de nós, bytes de quadros, desconhecido. Nó (osso): nome[24], tipo (3 = rotação, 4 = rotação + translação),
   nº de quadros, id do osso. Quadro: quaternion int16×4 (/4096), tempo int16 (/60 s) e, no tipo 4, translação int16×3 (/1024). */
function parseIfp(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  const str = (o, n) => { let s = ''; for (let i = 0; i < n && u8[o + i]; i++) s += String.fromCharCode(u8[o + i]); return s; };
  if (str(0, 4) !== 'ANP3') throw new Error('arquivo IFP não é ANP3');
  const pack = str(8, 24), count = dv.getInt32(32, true), anims = Object.create(null); let p = 36;
  for (let a = 0; a < count; a++) {
    const name = str(p, 24); p += 24;
    const numNodes = dv.getInt32(p, true), dataSize = dv.getInt32(p + 4, true); p += 12;
    const nodes = []; let duration = 0, bytes = 0;
    for (let k = 0; k < numNodes; k++) {
      p += 24;                                   // nome do osso (usamos o id)
      const type = dv.getInt32(p, true), fc = dv.getInt32(p + 4, true), bone = dv.getInt32(p + 8, true); p += 12;
      const times = new Float32Array(fc), quats = new Float32Array(fc * 4), trans = type === 4 ? new Float32Array(fc * 3) : null;
      for (let f = 0; f < fc; f++) {
        quats[f * 4] = dv.getInt16(p, true) / 4096; quats[f * 4 + 1] = dv.getInt16(p + 2, true) / 4096; quats[f * 4 + 2] = dv.getInt16(p + 4, true) / 4096; quats[f * 4 + 3] = dv.getInt16(p + 6, true) / 4096;
        times[f] = dv.getUint16(p + 8, true) / 60; p += 10; bytes += 10;
        if (trans) { trans[f * 3] = dv.getInt16(p, true) / 1024; trans[f * 3 + 1] = dv.getInt16(p + 2, true) / 1024; trans[f * 3 + 2] = dv.getInt16(p + 4, true) / 1024; p += 6; bytes += 6; }
      }
      if (fc) duration = Math.max(duration, times[fc - 1]);
      nodes.push({ bone, times, quats, trans, frames: fc });
    }
    anims[name.toLowerCase()] = { name, duration, nodes, ok: bytes === dataSize };
  }
  return { pack, anims };
}
const ifpPacks = {};
async function loadIfp(id, url) {
  if (!ifpPacks[id]) ifpPacks[id] = fetch(url).then(r => r.arrayBuffer()).then(parseIfp).catch(e => { console.warn('IFP', id, e); return { pack: id, anims: {} }; });
  return ifpPacks[id];
}
function findClip(name) {                    // procura o clipe pelo nome em todos os pacotes já carregados
  const key = name.toLowerCase();
  for (const id in ifpReady) { const c = ifpReady[id].anims[key]; if (c) return c; }
  return null;
}
const ifpReady = {};
/* velocidade natural de um clipe de locomoção: quanto a raiz anda por segundo na própria animação (o SA usa esse valor para casar
   passo e deslocamento). Tocar o clipe na razão velocidade real / natural tira o "pé deslizando". */
const clipSpeedCache = Object.create(null), CLIP_SPEED_MAX = 15;      // teto (m/s) para clipes editáveis: um clipe com a raiz mal gravada não pode lançar NPCs (ped-ai/npcs usam clipSpeed como velocidade)
function clipSpeed(name) {
  const k = name.toLowerCase(); if (k in clipSpeedCache) return clipSpeedCache[k];
  const c = findClip(name); if (!c) return 0;
  let v = 0; const r = c.nodes.find(n => n.bone === 0 && n.trans && n.frames > 1);
  if (r) { const f = r.frames - 1, span = r.times[f] - r.times[0]; if (span > 0) v = Math.hypot(r.trans[f * 3] - r.trans[0], r.trans[f * 3 + 1] - r.trans[1]) / span; }
  if (c._eid && v > CLIP_SPEED_MAX) v = CLIP_SPEED_MAX;
  return clipSpeedCache[k] = v;
}
/* deslocamento da raiz do clipe no tempo t, nos eixos do GTA (x direita, y frente, z cima). Os clipes de carro (puxar, ser puxado, entrar)
   são gravados a partir do ponto da porta, então esse caminho leva o corpo do banco ao chão exatamente como no jogo original. */
function clipRootAt(name, t, out) {
  out = out || [0, 0, 0]; out[0] = out[1] = out[2] = 0;
  const c = findClip(name); if (!c) return out;
  const r = c.nodes.find(n => n.bone === 0 && n.trans); if (!r) return out;
  const ts = r.times, n = r.frames; t = clamp(t, 0, ts[n - 1]);
  let i = 0; while (i < n - 1 && ts[i + 1] <= t) i++;
  const j = Math.min(i + 1, n - 1), span = ts[j] - ts[i], k = span > 1e-6 ? clamp((t - ts[i]) / span, 0, 1) : 0;
  for (let q = 0; q < 3; q++) out[q] = lerp(r.trans[i * 3 + q], r.trans[j * 3 + q], k);
  return out;
}

/* ---------- amostragem ---------- */
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _aq1 = new THREE.Quaternion(), _aq2 = new THREE.Quaternion();
function sampleNode(node, t, out) {
  const n = node.frames, ts = node.times;
  let i = 0; while (i < n - 1 && ts[i + 1] <= t) i++;
  const j = Math.min(i + 1, n - 1), span = ts[j] - ts[i], k = span > 1e-6 ? clamp((t - ts[i]) / span, 0, 1) : 0;
  _qa.set(node.quats[i * 4], node.quats[i * 4 + 1], node.quats[i * 4 + 2], node.quats[i * 4 + 3]);
  _qb.set(node.quats[j * 4], node.quats[j * 4 + 1], node.quats[j * 4 + 2], node.quats[j * 4 + 3]);
  if (_qa.dot(_qb) < 0) { _qb.x = -_qb.x; _qb.y = -_qb.y; _qb.z = -_qb.z; _qb.w = -_qb.w; }
  out.q.copy(_qa).slerp(_qb, k);
  if (node.trans) { out.t = out.t || [0, 0, 0]; for (let c = 0; c < 3; c++) out.t[c] = lerp(node.trans[i * 3 + c], node.trans[j * 3 + c], k); } else out.t = null;
}

/* ---------- conversão do espaço do GTA para o do jogo ----------
   Eixos do GTA (x direita, y frente, z cima) -> (x esquerda, y cima, z frente): v' = (-x, z, y). Uma rotação em torno do eixo (x,y,z)
   passa a ser em torno de (-x, z, y), com o mesmo ângulo. */
const IFP_CONJ = false;    // convenção validada por tools/test-ifp-pose.js: sem conjugar, o corpo fica em pé
function ifpQuat(q, out) {
  const s = IFP_CONJ ? -1 : 1;
  return out.set(-q.x * s, q.z * s, q.y * s, q.w);
}

/* ---------- perfil de passada medido no PÉ do clipe (stride/distance matching) ----------
   A velocidade da raiz do clipe não é a do pé de apoio: o passo do clipe (quanto o pé de apoio anda para trás, no espaço do modelo, por ciclo) é que tem que bater com o deslocamento do corpo
   para o pé não deslizar. Faz FK do esqueleto do ator sobre o clipe (sem mexer nos ossos do ator): para cada fase do ciclo guarda P(fase) = m por ciclo com que o pé de apoio recua
   (pé com peso: altura próxima do mínimo do próprio pé; os dois no chão = média; no ar (corrida) = interpola). dFase = distância / P(fase) faz o pé de apoio ficar parado no chão.
   Devolve { n, PR, PH (Float32Array: recuo do pé em relação ao quadril e do quadril), mean, mR, mH, L:[Uint8], R:[Uint8] (contato por amostra), at(fase, k) = k PR + PH } ou null (sem esqueleto/ossos/clipe). Cache no clipe por skin e escala. */
const FOOT_PROF_N = 192, PROF_LO = 0.5, PROF_HI = 1.5, _fpQ = new THREE.Quaternion();
function clipFootProfile(actor, name) {
  const clip = findClip(name); if (!clip || !(clip.duration > 0) || !actor || !actor.info || !actor.ap || !actor.index || !actor.group) return null;
  const sc = actor.group.scale ? actor.group.scale.x : 1, key = ((actor.type && actor.type.id) || '') + '|' + sc.toFixed(3), cache = clip._fp || (clip._fp = Object.create(null));
  if (key in cache) return cache[key];
  const li = actor.index.lfoot, ri = actor.index.rfoot; if (li === undefined || ri === undefined) return cache[key] = null;
  if (!clip._fmap) { clip._fmap = {}; for (const n of clip.nodes) clip._fmap[n.bone] = n; }
  const nb = actor.info.length, N = FOOT_PROF_N, Wq = [], Wp = [], rq = actor.ap.restQ, rp = actor.ap.restP, s = { q: new THREE.Quaternion(), t: null };
  for (let i = 0; i < nb; i++) { Wq.push(new THREE.Quaternion()); Wp.push(new THREE.Vector3()); }
  const z = [new Float32Array(N), new Float32Array(N)], zh = [new Float32Array(N), new Float32Array(N)], y = [new Float32Array(N), new Float32Array(N)];
  for (let k = 0; k < N; k++) {
    const t = clip.duration * k / N;
    for (let i = 0; i < nb; i++) {
      const info = actor.info[i], node = clip._fmap[info.id], par = info.parent;
      let lx, ly, lz;
      if (node) { sampleNode(node, t, s); ifpQuat(s.q, _fpQ); } else _fpQ.copy(rq[i]);
      if (node && s.t && info.id !== 0) { lx = -s.t[0]; ly = s.t[2]; lz = s.t[1]; } else { lx = rp[i].x; ly = rp[i].y; lz = rp[i].z; }
      if (par >= 0) { Wq[i].copy(Wq[par]).multiply(_fpQ); Wp[i].set(lx, ly, lz).applyQuaternion(Wq[par]).add(Wp[par]); } else { Wq[i].copy(_fpQ); Wp[i].set(lx, ly, lz); }
    }
    z[0][k] = Wp[li].z * sc; z[1][k] = Wp[ri].z * sc; y[0][k] = Wp[li].y * sc; y[1][k] = Wp[ri].y * sc; zh[0][k] = Wp[actor.index.lthigh].z * sc; zh[1][k] = Wp[actor.index.rthigh].z * sc;
  }
  /* contato por pé: amostras com o tornozelo a < CONTACT_H do mínimo do próprio pé (como a curva do foot-ik: entra < 4 cm, sai > 7 cm) formam intervalos (circulares); em cada um o recuo do pé é a
     inclinação (mínimos quadrados) de z contra a fase = m por ciclo com que ele recua enquanto pisa. Fora de qualquer contato (voo da corrida, pé no ar) interpola entre os intervalos vizinhos. */
  const PR = new Float32Array(N), PH = new Float32Array(N), cL = new Uint8Array(N), cR = new Uint8Array(N), ok = new Uint8Array(N), cnt = new Uint8Array(N), CONTACT_H = 0.055, WIDE_H = 0.09, spans = [[], []];
  for (let f = 0; f < 2; f++) {
    const hmin = Math.min(...y[f]), c = f ? cR : cL; for (let k = 0; k < N; k++) c[k] = y[f][k] - hmin < CONTACT_H ? 1 : 0;
    let s0 = 0; while (s0 < N && c[s0]) s0++; if (s0 >= N) return cache[key] = null;      // sempre no chão: sem ciclo de passo
    for (let j = 0; j < N;) {                                                  // intervalos contíguos (começando fora de um contato, para não cortar um no meio)
      const k0 = (s0 + j) % N; if (!c[k0]) { j++; continue; }
      let len = 0; while (j + len < N && c[(s0 + j + len) % N]) len++;
      let sx = 0, sz = 0, sxx = 0, sxz = 0; for (let m = 0; m < len; m++) { const x = m / N, zz = z[f][(k0 + m) % N]; sx += x; sz += zz; sxx += x * x; sxz += x * zz; }
      const den = len * sxx - sx * sx, slope = len >= 3 && den > 1e-12 ? (len * sxz - sx * sz) / den : 0;
      let a = 0, b = 0; while (a < N - len && y[f][(k0 - a - 1 + N) % N] - hmin < WIDE_H) a++; while (a + b + len < N && y[f][(k0 + len + b) % N] - hmin < WIDE_H) b++;        // janela larga: o foot-ik já considera apoio com o pé ainda um pouco acima do mínimo (rampa de chegada e de saída)
      spans[f].push({ k0: (k0 - a + N) % N, len: len + a + b, v: -slope }); j += len;
    }
  }
  /* o recuo do pé no modelo = recuo do pé em relação ao quadril (PR, escalado pelo warp k) + recuo do próprio quadril (PH, que o warp não escala): at(fase, k) = k PR + PH.
     Dentro de cada contato vale o recuo LOCAL (diferença central, suavizada) entre PROF_LO e PROF_HI vezes o do intervalo: o pé chega ao chão mais devagar do que recua depois (a fase corre mais nesse
     trecho), sem deixar a taxa do clipe disparar. */
  const back = a => { const v = new Float32Array(N); for (let k = 0; k < N; k++) v[k] = -(a[(k + 2) % N] - a[(k + N - 2) % N]) * N / 4; const c = Float32Array.from(v); for (let k = 0; k < N; k++) v[k] = (c[(k + N - 1) % N] + 2 * c[k] + c[(k + 1) % N]) / 4; return v; };
  for (let f = 0; f < 2; f++) {
    const v = back(z[f]), vh = back(zh[f]);
    for (const sp of spans[f]) if (sp.v > 0.2) for (let m = 0; m < sp.len; m++) { const k = (sp.k0 + m) % N, tot = Math.min(PROF_HI * sp.v, Math.max(PROF_LO * sp.v, v[k])); PH[k] += vh[k]; PR[k] += tot - vh[k]; cnt[k]++; ok[k] = 1; }
  }
  let nv = 0, sum = 0; for (let k = 0; k < N; k++) if (ok[k]) { PR[k] /= cnt[k]; PH[k] /= cnt[k]; nv++; sum += PR[k] + PH[k]; }
  if (nv < N * 0.15 || !(sum > 0)) return cache[key] = null;
  const m0 = sum / nv;
  { let aR = 0, aH = 0; for (let k = 0; k < N; k++) if (ok[k]) { aR += PR[k]; aH += PH[k]; } aR /= nv; aH /= nv;
    for (let k = 0; k < N; k++) if (!ok[k]) { PR[k] = aR; PH[k] = aH; } }          // fora de contato (balanço/voo) o pé não importa: passo médio do apoio, a taxa do clipe segue nominal (as bordas se suavizam abaixo)
  for (const A of [PR, PH]) for (let it = 0; it < 1; it++) { const c = Float32Array.from(A); for (let k = 0; k < N; k++) A[k] = (c[(k + N - 1) % N] + 2 * c[k] + c[(k + 1) % N]) / 4; }
  let mR = 0, mH = 0; for (let k = 0; k < N; k++) { const tot = Math.min(1.5 * m0, Math.max(0.6 * m0, PR[k] + PH[k])); PR[k] = tot - PH[k]; mR += PR[k]; mH += PH[k]; } mR /= N; mH /= N;
  const mean = mR + mH;
  { const rs = clipSpeed(name) * clip.duration; if (rs > 0.3 && (mean < 0.5 * rs || mean > 1.8 * rs) || !(mR > 0.2 * mean)) return cache[key] = null; }      // clipe que não é um ciclo de passo (ou medida absurda): volta ao passo da raiz
  const at = (A, ph) => { const u = (ph - Math.floor(ph)) * N, i = Math.floor(u), f = u - i; return A[i % N] * (1 - f) + A[(i + 1) % N] * f; };
  const prof = { n: N, PR, PH, mean, mR, mH, L: cL, R: cR, z, y, at(ph, k) { return (k === undefined ? 1 : k) * at(PR, ph) + at(PH, ph); } };
  return cache[key] = prof;
}

/* ---------- stride warping: escala o passo (avanço dos pés à frente/atrás do quadril) por k, só pelas pernas ----------
   Depois do clipe amostrado, cada perna vira um IK de dois ossos no espaço do modelo: o alvo do tornozelo é o do clipe com a componente à frente (z) relativa ao quadril multiplicada por k
   (altura e lado intactos); o joelho fica no plano da própria pose do clipe (sem flip); o alcance é limitado a SW_REACH do comprimento da perna (k efetivo menor perto da extensão total);
   a orientação do pé no mundo é preservada. Mexe só em coxa/canela/pé (rotações locais). k vem de Locomotion.pose (limitado a ±WARP_MAX). Sem custo quando k = 1. */
const SW_REACH = 0.985, _swk = { S: new THREE.Vector3(), E: new THREE.Vector3(), W: new THREE.Vector3(), T: new THREE.Vector3(), u: new THREE.Vector3(), e: new THREE.Vector3(), pe: new THREE.Vector3(), v: new THREE.Vector3(), tip: new THREE.Vector3(), mid: new THREE.Vector3(),
  qa: new THREE.Quaternion(), qb: new THREE.Quaternion(), q1: new THREE.Quaternion(), q2: new THREE.Quaternion(), qP: new THREE.Quaternion(), qT: new THREE.Quaternion(), qC: new THREE.Quaternion(), qF: new THREE.Quaternion(), pP: new THREE.Vector3(), tmp: new THREE.Vector3() };
function strideWarp(actor, k) {
  let c = actor._swk; if (c === undefined) {
    c = null; const ix = actor.index || {}, L = [];
    for (const side of ['l', 'r']) {
      const t = ix[side + 'thigh'], cf = ix[side + 'calf'], f = ix[side + 'foot']; if (t === undefined || cf === undefined || f === undefined) { L.length = 0; break; }
      const anc = []; for (let p = actor.info[t].parent; p >= 0; p = actor.info[p].parent) anc.unshift(p);
      L.push({ t, c: cf, f, anc });
    }
    if (L.length === 2) c = L; actor._swk = c;
  }
  if (!c) return;
  const g = _swk, bs = actor.bones;
  for (const leg of c) {
    g.qP.identity(); g.pP.set(0, 0, 0);                                         // FK do modelo até o pai da coxa
    for (const i of leg.anc) { const b = bs[i]; g.tmp.copy(b.position).applyQuaternion(g.qP); g.pP.add(g.tmp); g.qP.multiply(b.quaternion); }
    const bt = bs[leg.t], bc = bs[leg.c], bf = bs[leg.f];
    g.S.copy(bt.position).applyQuaternion(g.qP).add(g.pP); g.qT.copy(g.qP).multiply(bt.quaternion);
    g.E.copy(bc.position).applyQuaternion(g.qT).add(g.S); g.qC.copy(g.qT).multiply(bc.quaternion);
    g.W.copy(bf.position).applyQuaternion(g.qC).add(g.E); g.qF.copy(g.qC).multiply(bf.quaternion);
    const L1 = g.tmp.copy(g.E).sub(g.S).length(), L2 = g.v.copy(g.W).sub(g.E).length(), lim = SW_REACH * (L1 + L2);
    const dx = g.W.x - g.S.x, dy = g.W.y - g.S.y, dz = g.W.z - g.S.z; let nz = dz * k;
    const zmax = Math.sqrt(Math.max(0, lim * lim - dx * dx - dy * dy)); if (Math.abs(nz) > zmax) nz = Math.sign(nz) * Math.max(zmax, Math.abs(dz));          // alcance: não passa de zmax (se o clipe já passa, não mexe)
    if (Math.abs(nz - dz) < 1e-5) continue;
    g.T.set(g.W.x, g.W.y, g.S.z + nz);
    g.u.copy(g.T).sub(g.S); let d = g.u.length(); if (d < 1e-6) continue; g.u.multiplyScalar(1 / d); d = Math.min(Math.max(d, Math.abs(L1 - L2) + 1e-3), L1 + L2 - 1e-3);
    g.e.copy(g.E).sub(g.S); g.pe.copy(g.e).addScaledVector(g.u, -g.e.dot(g.u));       // joelho no plano da pose do clipe
    if (g.pe.lengthSq() < 1e-8) g.pe.set(0, 0, 1).addScaledVector(g.u, -g.u.z);
    g.pe.normalize(); const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    g.mid.copy(g.S).addScaledVector(g.u, a).addScaledVector(g.pe, h); g.tip.copy(g.S).addScaledVector(g.u, d);
    g.q1.setFromUnitVectors(g.e.normalize(), g.tmp.copy(g.mid).sub(g.S).normalize());
    g.v.copy(g.W).sub(g.E).normalize().applyQuaternion(g.q1); g.q2.setFromUnitVectors(g.v, g.tmp.copy(g.tip).sub(g.mid).normalize());
    g.qa.copy(g.q1).multiply(g.qT);                                              // coxa nova (mundo do modelo)
    bt.quaternion.copy(g.qP).invert().multiply(g.qa);
    g.qb.copy(g.q2).multiply(g.q1).multiply(g.qC);                               // canela nova
    bc.quaternion.copy(g.qa).invert().multiply(g.qb);
    bf.quaternion.copy(g.qb).invert().multiply(g.qF);                            // pé: mantém a orientação do clipe
  }
}

/* ---------- player de animação para um ator (esqueleto) ---------- */
class AnimPlayer {
  constructor(actor) {
    this.a = actor; this.cur = null; this.prev = null; this.time = 0; this.prevTime = 0; this.fade = 1; this.fadeT = 0.2; this.loop = true; this.name = '';
    this.idToIdx = {}; actor.info.forEach((b, i) => { this.idToIdx[b.id] = i; });
    this.restQ = actor.bones.map(b => b.quaternion.clone()); this.restP = actor.bones.map(b => b.position.clone());
    this._s = { q: new THREE.Quaternion(), t: null }; this._p = { q: new THREE.Quaternion(), t: null };
  }
  play(name, opts) {
    opts = opts || {};
    if (name === this.name && !opts.restart) return true;
    const clip = findClip(name); if (!clip) return false;
    let start = opts.start || 0;
    // sincronia de passo (como o "move group" do SA): andar -> correr -> disparar começa na mesma fase do ciclo, o pé não troca no meio
    if (opts.sync && this.cur && this.loop && this.cur.duration > 0 && clip.duration > 0) start = (this.time % this.cur.duration) / this.cur.duration * clip.duration;
    this.prev = this.cur; this.prevTime = this.time; this.prevSpeed = this.speed || 1; this.cur = clip; this.time = start; this.fade = 0; this.fadeT = opts.fade === undefined ? 0.2 : opts.fade;
    this.loop = opts.loop !== false; this.name = name; this.speed = opts.speed || 1; this.mix = null; this.warp = 1; return true;
  }
  wrapT(clip, t) { return clip.duration > 0 ? (this.loop ? t % clip.duration : Math.min(t, clip.duration)) : 0; }
  update(dt) {
    if (!this.cur) return;
    this.time += dt * (this.speed || 1); this.prevTime += dt * (this.prevSpeed || 1);       // o clipe anterior segue no próprio ritmo durante o crossfade (antes herdava a taxa do novo)
    this.fade = this.fadeT > 0 ? Math.min(1, this.fade + dt / this.fadeT) : 1;
    const a = this.a, cur = this.cur, prev = this.prev, tc = this.wrapT(cur, this.time), blend = prev && this.fade < 1, tp = blend ? this.wrapT(prev, this.prevTime) : 0, s = this._s, p = this._p;
    if (blend && !prev._map) { prev._map = {}; for (const n of prev.nodes) prev._map[n.bone] = n; }       // índice osso -> nó (evita busca linear por osso a cada quadro)
    /* blend space 1D de locomoção: segundo clipe (this.mix = {name, w, off}) amostrado na MESMA fase do principal (off = diferença de fase entre os ciclos) e misturado com peso w */
    const mx = this.mix && this.mix.w > 0.001 ? findClip(this.mix.name) : null, mw = mx ? this.mix.w : 0, m = this._m || (this._m = { q: new THREE.Quaternion(), t: null });
    let tm = 0; if (mx && cur.duration > 0 && mx.duration > 0) { if (!mx._map) { mx._map = {}; for (const n of mx.nodes) mx._map[n.bone] = n; } const ph = (tc / cur.duration + (this.mix.off || 0)) % 1; tm = (ph < 0 ? ph + 1 : ph) * mx.duration; }
    for (const node of cur.nodes) {
      const i = this.idToIdx[node.bone]; if (i === undefined) continue;
      sampleNode(node, tc, s); ifpQuat(s.q, _aq1);
      let hasT = !!s.t, tx = 0, ty = 0, tz = 0; if (hasT) { tx = -s.t[0]; ty = s.t[2]; tz = s.t[1]; }
      if (mx && tm >= 0) {
        const mn = mx._map[node.bone];
        if (mn) { sampleNode(mn, tm, m); ifpQuat(m.q, _aq2); _aq1.slerp(_aq2, mw); if (hasT && m.t) { tx = lerp(tx, -m.t[0], mw); ty = lerp(ty, m.t[2], mw); tz = lerp(tz, m.t[1], mw); } }
      }
      if (blend) {                                                       // mistura com o clipe anterior
        const pn = prev._map[node.bone];
        if (pn) {
          sampleNode(pn, tp, p); ifpQuat(p.q, _aq2); _aq2.slerp(_aq1, this.fade); _aq1.copy(_aq2);
          if (hasT && p.t) { const f = this.fade; tx = lerp(-p.t[0], tx, f); ty = lerp(p.t[2], ty, f); tz = lerp(p.t[1], tz, f); }
        }
      }
      const bone = a.bones[i]; bone.quaternion.copy(_aq1);
      if (hasT && node.bone !== 0) bone.position.set(tx, ty, tz);       // o osso raiz (id 0) carrega deslocamento do movimento: ignorado
    }
    if (this.warp && Math.abs(this.warp - 1) > 0.002) strideWarp(a, this.warp);        // stride warping (pernas): Locomotion.pose.warp
    // camada extra (ex.: braços no volante por cima da pose sentada): só os ossos escolhidos, sem mistura
    if (this.overlay) {
      const ov = this.overlay, clip = findClip(ov.name); if (!clip) return;
      const t0 = ov.time === undefined ? (clip.duration > 0 ? (this.time % clip.duration) : 0) : ov.time;
      for (const node of clip.nodes) {
        if (!ov.ids.has(node.bone)) continue;
        const i = this.idToIdx[node.bone]; if (i === undefined) continue;
        sampleNode(node, t0, s); ifpQuat(s.q, _aq1); a.bones[i].quaternion.copy(_aq1);
      }
    }
  }
  setMix(name, w, off) { this.mix = name && w > 0.001 ? { name, w, off: off || 0 } : null; }
  setOverlay(name, ids) { this.overlay = name ? { name, ids: new Set(ids) } : null; }
}
const ARM_BONE_IDS = [21, 22, 23, 24, 25, 26, 31, 32, 33, 34, 35, 36];
/* tronco inteiro (coluna, pescoço, cabeça e braços): usado para segurar a arma com a mesma pose da mira enquanto as pernas andam */
const UPPER_BONE_IDS = [2, 3, 4, 5, 201, 301, 302].concat(ARM_BONE_IDS);
