/* NEON COAST — Look At com limites por osso: o olhar (yaw + pitch relativos ao corpo) é distribuído entre coluna, coluna alta, pescoço e cabeça, cada osso com seu limite;
   o que um osso não alcança passa para os outros (o total só satura no limite somado). Mola criticamente amortecida (solução exata: independe de FPS) e peso que entra/sai.
     NeonLookIK.createLook / stepLook — lógica PURA (testada em Node, tools/test-ik.js).
     NeonLookIK.update(a, ctx)        — aplica nos ossos do ator (substitui headLook para o jogador). Desfaz a rotação do quadro anterior se o clipe não reescreveu o osso. */
'use strict';
(function (root) {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const expAlpha = (dt, tau) => 1 - Math.exp(-dt / Math.max(tau, 1e-6));
  const BONES = ['spine', 'spine1', 'neck', 'head'];
  const LOOK_DEFAULTS = {
    share: { yaw: [0.10, 0.15, 0.30, 0.45], pitch: [0.05, 0.10, 0.30, 0.55] },      // fração do olhar que cada osso tenta fazer (soma 1)
    limit: { yaw: [0.20, 0.25, 0.50, 0.70], pitch: [0.06, 0.10, 0.30, 0.40] },      // limite por osso (rad)
    omega: 11,                                                                       // mola: ~0,3 s para assentar, sem ultrapassar
    weightTau: 0.12, spineTau: 0.15,                                                 // peso geral e liberação da coluna (arma na mão trava a coluna)
    behindFade: 1.4                                                                  // entre o limite total e (limite * isto) o alvo some suavemente: volta ao neutro em vez de torcer para o lado errado
  };
  function createLook(cfg) { return { cfg: Object.assign({}, LOOK_DEFAULTS, cfg || {}), w: 0, gate: 1, yaw: 0, yawV: 0, pitch: 0, pitchV: 0, active: false, out: { w: 0, yaw: [0, 0, 0, 0], pitch: [0, 0, 0, 0], totalYaw: 0, totalPitch: 0 } }; }
  /* mola criticamente amortecida, solução fechada */
  function spring(x, v, target, w, dt) { const e = Math.exp(-w * dt), c1 = x - target, c2 = v + w * c1; return [target + (c1 + c2 * dt) * e, (c2 - w * (c1 + c2 * dt)) * e]; }
  /* reparte "total" entre ossos: cada um tenta share*total, satura em ±limit; o excesso vai para quem ainda tem folga. Soma = clamp(total, ±soma dos limites). */
  function distribute(total, shares, limits, out) {
    const n = shares.length, s = Math.sign(total) || 1, T = Math.abs(total); let used = 0;
    for (let i = 0; i < n; i++) { out[i] = Math.min(shares[i] * T, limits[i]); used += out[i]; }
    for (let it = 0; it < 4 && T - used > 1e-9; it++) {
      let cap = 0; for (let i = 0; i < n; i++) cap += limits[i] - out[i]; if (cap < 1e-9) break;
      const rem = T - used, k = Math.min(1, rem / cap);
      for (let i = 0; i < n; i++) { const add = (limits[i] - out[i]) * k; out[i] += add; used += add; }
    }
    for (let i = 0; i < n; i++) out[i] *= s;
    return out;
  }
  /* inp: { enabled, yaw, pitch (alvo relativo ao corpo, rad; pitch>0 = olhar para cima), spine (coluna liberada?) } -> out { w, yaw[4], pitch[4] } já multiplicado pelo peso */
  function stepLook(L, dt, inp) {
    const c = L.cfg, o = L.out; dt = clamp(dt, 1e-4, 0.1);
    L.w += ((inp.enabled ? 1 : 0) - L.w) * expAlpha(dt, c.weightTau);
    if (!inp.enabled && L.w < 0.003) { L.w = 0; L.yaw = L.pitch = L.yawV = L.pitchV = 0; L.active = false; o.w = 0; return o; }
    L.active = true;
    L.gate += ((inp.spine === false ? 0 : 1) - L.gate) * expAlpha(dt, c.spineTau);
    const lim = { yaw: c.limit.yaw.slice(), pitch: c.limit.pitch.slice() }; lim.yaw[0] *= L.gate; lim.yaw[1] *= L.gate; lim.pitch[0] *= L.gate; lim.pitch[1] *= L.gate;
    const maxY = lim.yaw[0] + lim.yaw[1] + lim.yaw[2] + lim.yaw[3], maxP = lim.pitch[0] + lim.pitch[1] + lim.pitch[2] + lim.pitch[3];
    let ty = inp.yaw || 0, tp = inp.pitch || 0;
    { const over = (Math.abs(ty) - maxY) / (maxY * (c.behindFade - 1) || 1), k = over <= 0 ? 1 : 1 - Math.min(1, over) * Math.min(1, over) * (3 - 2 * Math.min(1, over)); ty = clamp(ty, -maxY, maxY) * k; }
    tp = clamp(tp, -maxP, maxP);
    let r = spring(L.yaw, L.yawV, ty, c.omega, dt); L.yaw = r[0]; L.yawV = r[1];
    r = spring(L.pitch, L.pitchV, tp, c.omega, dt); L.pitch = r[0]; L.pitchV = r[1];
    distribute(clamp(L.yaw, -maxY, maxY), c.share.yaw, lim.yaw, o.yaw); distribute(clamp(L.pitch, -maxP, maxP), c.share.pitch, lim.pitch, o.pitch);
    let sy = 0, sp = 0; for (let i = 0; i < 4; i++) { o.yaw[i] *= L.w; o.pitch[i] *= L.w; sy += o.yaw[i]; sp += o.pitch[i]; }
    o.w = L.w; o.totalYaw = sy; o.totalPitch = sp; return o;
  }

  /* ---------------------------------------------------------------- cola com o ator THREE */
  let G = null;
  const tmp = () => G || (G = (() => { const T = root.THREE; return { qg: new T.Quaternion(), qp: new T.Quaternion(), qy: new T.Quaternion(), qx: new T.Quaternion(), qt: new T.Quaternion(), up: new T.Vector3(), right: new T.Vector3() }; })());
  /* ctx: { dt, enabled, yaw, pitch, spine }. -> true enquanto o Look IK é dono da cabeça (quem chama NÃO deve chamar headLook) */
  function updateLook(a, ctx) {
    if (!a || !a.bones || !a.group) return false;
    const st = a._lik || (a._lik = { look: createLook() }), L = st.look;
    const bones = BONES.map(n => a.bones[a.index[n]]);
    for (let i = 0; i < 4; i++) {                                                       // desfaz o quadro anterior (nosso e o do headLook antigo) se a animação não reescreveu o osso
      const b = bones[i]; if (!b) continue; const ud = b.userData;
      if (ud.lookIkSt && b.quaternion.equals(ud.lookIkSt.after)) b.quaternion.copy(ud.lookIkSt.before); ud.lookIkSt = null;
      if (i >= 2 && ud.lookSt) { if (b.quaternion.equals(ud.lookSt.after)) b.quaternion.copy(ud.lookSt.before); ud.lookSt = null; }
    }
    if (!ctx.enabled && !L.active) return false;
    const o = stepLook(L, ctx.dt, ctx); if (!L.active) return false;
    const g = tmp(); a.group.getWorldQuaternion(g.qg); g.up.set(0, 1, 0).applyQuaternion(g.qg); g.right.set(1, 0, 0).applyQuaternion(g.qg);
    for (let i = 0; i < 4; i++) {
      const b = bones[i]; if (!b || !b.parent) continue; if (Math.abs(o.yaw[i]) + Math.abs(o.pitch[i]) < 1e-4) continue;
      g.qy.setFromAxisAngle(g.up, o.yaw[i]); g.qx.setFromAxisAngle(g.right, -o.pitch[i]); g.qy.multiply(g.qx);
      b.parent.getWorldQuaternion(g.qp); const before = b.quaternion.clone(); b.quaternion.premultiply(g.qt.copy(g.qp).invert().multiply(g.qy).multiply(g.qp));
      b.userData.lookIkSt = { before, after: b.quaternion.clone() };
      if (b.userData.pitchSt && i < 2) b.userData.pitchSt.after = b.quaternion.clone();     // applyAimPitch desfaz (pitchSt) o osso inteiro no próximo quadro, inclusive a nossa parte
    }
    a.group.updateMatrixWorld(true);
    return true;
  }
  const NeonLookIK = { LOOK_DEFAULTS, BONES, createLook, stepLook, distribute, spring, update: updateLook };
  root.NeonLookIK = NeonLookIK;
  if (typeof module !== 'undefined' && module.exports) module.exports = { NeonLookIK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
