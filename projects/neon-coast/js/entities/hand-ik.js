/* NEON COAST — Hand IK básico (mão em alvo no mundo + polo do cotovelo, com peso que entra/sai) e NeonCharIK, o ponto único de integração do IK procedural de personagem
   (foot-ik.js + look-ik.js + este). API para interações futuras (corrimão, parede, porta, volante):
     NeonHandIK.set(ator, 'lhand'|'rhand', { pos:[x,y,z] | ()=>[x,y,z]|null, hint:[x,y,z]?, weight:1?, fade:0.12?, prio:0? })   liga/atualiza o alvo (mundo)
     NeonHandIK.clear(ator, cadeia, fade?)                                                                                         solta (o peso sai suavemente)
   Prioridade: o que roda ANTES vence — clipe com ik (animIkFinal), alignWeaponArm/leftHandIK (arma) e applySeatIk (assento). Quem chama diz com ctx.busy.{lhand,rhand} quais braços já
   estão ocupados; para esses o peso do Hand IK vai a 0 (suavemente) e o alvo fica guardado. Com ctx.disabled todos os braços ficam livres do IK. Entre alvos da mesma mão, maior prio vence.
   Coluna assistida (spine assist): se o alvo passa do alcance do braço A PARTIR DO OMBRO REAL (o clipe pode deixar o ombro mais longe do que o modelo do núcleo supõe), a coluna (spine1 + spine)
   curva em direção ao alvo, por rotação em torno de cada junta, até o ombro chegar ao alcance (limite por osso; sem estado: depende só da geometria do quadro, logo independe de FPS).
   Opções por alvo em set(): spine:false desliga; spineMax:[rad spine, rad spine1]. Erro do quadro (m) em a._hik[cadeia].err; coluna usada em .spineBend (rad).
     NeonCharIK.player(ator, ctx) / NeonCharIK.npc(n, ator, dt, atualizou) — chamados por player-model.js e npcs.js (uma chamada cada). */
'use strict';
(function (root) {
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const expAlpha = (dt, tau) => 1 - Math.exp(-dt / Math.max(tau, 1e-6));
  const HAND_CH = { lhand: ['lupperarm', 'lforearm', 'lhand'], rhand: ['rupperarm', 'rforearm', 'rhand'] };

  /* peso efetivo do alvo da mão: 0 se a mão está ocupada/desligada (função pura, testada) */
  function handTargetWeight(e, busy, disabled) { return (!e.active || disabled || busy) ? 0 : clamp(e.weight, 0, 1); }

  function setHand(a, chain, o) {
    if (!a || !HAND_CH[chain] || !o) return false;
    const st = a._hik || (a._hik = {}), e = st[chain];
    if (e && e.active && (e.prio || 0) > (o.prio || 0)) return false;                  // alvo de prioridade maior segue valendo
    const n = e || (st[chain] = { w: 0 });
    n.pos = o.pos || null; n.hint = o.hint || null; n.weight = o.weight === undefined ? 1 : o.weight; n.fade = o.fade || 0.12; n.prio = o.prio || 0; n.spine = o.spine; n.spineMax = o.spineMax; n.active = true;
    return true;
  }
  function clearHand(a, chain, fade) { const e = a && a._hik && a._hik[chain]; if (!e) return; e.active = false; if (fade) e.fade = fade; }
  /* ---- coluna assistida ---- */
  const SPINE = { bones: ['spine1', 'spine'], max: [0.5, 0.4], reach: 0.985, iters: 4 };
  let SG = null;
  const sg = () => SG || (SG = (() => { const T = root.THREE; return { S: new T.Vector3(), J: new T.Vector3(), r: new T.Vector3(), d: new T.Vector3(), ax: new T.Vector3(), q: new T.Quaternion(), qp: new T.Quaternion(), qw: new T.Quaternion(), T: new T.Vector3(), E: new T.Vector3(), W: new T.Vector3() }; })());
  /* desfaz a curva do quadro anterior se o clipe não reescreveu o osso (senão ela acumularia) */
  function undoSpine(a) {
    if (!a || !a.bones || !a._hikSp) return; const ids = a._hikSp;
    for (const n of Object.keys(ids)) { const b = a.bones[a.index[n]]; if (b && b.quaternion.equals(ids[n].after)) b.quaternion.copy(ids[n].before); }
    a._hikSp = null;
  }
  /* curva a coluna até o ombro de b1 alcançar tgt (THREE.Vector3). -> rad total usado (0 se já alcançava) */
  function spineAssist(a, b1, b2, b3, tgt, opt) {
    const g = sg(), T = root.THREE; if (!a.bones) return 0; const cfg = SPINE, mx = (opt && opt.spineMax) || cfg.max;
    const bones = []; for (let i = 0; i < cfg.bones.length; i++) { const b = a.bones[a.index[cfg.bones[i]]]; if (!b) continue; let p = b1.parent, anc = false; while (p) { if (p === b) { anc = true; break; } p = p.parent; } if (anc) bones.push({ b, name: cfg.bones[i], lim: mx[i] === undefined ? cfg.max[i] : mx[i], used: 0 }); }
    if (!bones.length) return 0;
    let total = 0;
    for (let it = 0; it < cfg.iters; it++) {
      b1.updateMatrixWorld(true); g.S.setFromMatrixPosition(b1.matrixWorld); g.E.setFromMatrixPosition(b2.matrixWorld); g.W.setFromMatrixPosition(b3.matrixWorld);
      const R = (g.S.distanceTo(g.E) + g.E.distanceTo(g.W)) * cfg.reach, dd = g.S.distanceTo(tgt), need = dd - R; if (need <= 0.0005) break;
      g.d.copy(tgt).sub(g.S).normalize(); let moved = 0;
      for (const o of bones) {
        if (o.used >= o.lim - 1e-6) continue;
        o.b.updateMatrixWorld(true); g.J.setFromMatrixPosition(o.b.matrixWorld); g.r.copy(g.S).sub(g.J); const rl = g.r.length(); if (rl < 0.05) continue;
        g.ax.copy(g.r).cross(g.d); const al = g.ax.length(); if (al < 1e-6) continue; g.ax.multiplyScalar(1 / al);
        const share = need / bones.length, ang = Math.min(share / rl * 1.0, o.lim - o.used, 0.35); if (ang <= 1e-6) continue;
        if (!a._hikSp) a._hikSp = {}; if (!a._hikSp[o.name]) a._hikSp[o.name] = { before: o.b.quaternion.clone(), after: null };
        g.q.setFromAxisAngle(g.ax, ang); o.b.parent.getWorldQuaternion(g.qp); g.qw.copy(g.qp).invert().multiply(g.q).multiply(g.qp); o.b.quaternion.premultiply(g.qw); o.b.updateMatrixWorld(true);
        o.used += ang; moved += ang; total += ang;
        g.S.setFromMatrixPosition(b1.matrixWorld);                                       // o ombro já mudou: o próximo osso mira no ombro novo
      }
      if (moved < 1e-6) break;
    }
    if (a._hikSp) for (const o of bones) { const r = a._hikSp[o.name]; if (r) r.after = o.b.quaternion.clone(); }
    return total;
  }
  /* ctx: { dt, busy:{lhand,rhand}, disabled }. -> cadeias aplicadas neste quadro */
  function updateHands(a, ctx) {
    undoSpine(a); const st = a && a._hik; if (!st) return [];
    const FI = root.NeonFootIK, T = root.THREE, done = []; if (!FI || !T) return done;
    const dt = clamp(ctx.dt || 0.016, 1e-4, 0.1), busy = ctx.busy || {};
    for (const chain of Object.keys(st)) {
      const e = st[chain], tw = handTargetWeight(e, !!busy[chain], !!ctx.disabled);
      e.w += (tw - e.w) * expAlpha(dt, e.fade);
      if (e.w < 0.002) { e.w = 0; if (!e.active) delete st[chain]; continue; }
      const p = typeof e.pos === 'function' ? e.pos() : e.pos; if (!p) continue;
      const nm = HAND_CH[chain], b1 = a.bones[a.index[nm[0]]], b2 = a.bones[a.index[nm[1]]], b3 = a.bones[a.index[nm[2]]]; if (!b1 || !b2 || !b3) continue;
      a.group.updateMatrixWorld(true);
      const cur = new T.Vector3().setFromMatrixPosition(b3.matrixWorld), k = e.w;
      const tgt = new T.Vector3(cur.x + (p[0] - cur.x) * k, cur.y + (p[1] - cur.y) * k, cur.z + (p[2] - cur.z) * k);
      e.spineBend = e.spine !== false && k > 0.05 ? spineAssist(a, b1, b2, b3, tgt, e) : 0;
      FI.applyChain(b1, b2, b3, [tgt.x, tgt.y, tgt.z], { hint: e.hint || null, hintK: e.hint ? 0.12 : 0 });
      a.group.updateMatrixWorld(true); e.err = cur.setFromMatrixPosition(b3.matrixWorld).distanceTo(new T.Vector3(p[0], p[1], p[2]));
      done.push(chain);
    }
    return done;
  }
  const handFlagOff = () => { const t = root.CharTrace; return !!(t && typeof t.flag === 'function' && t.flag('handIK') === false); };   // flag 'handIK' (CharTrace) desliga os contatos de mão
  const NeonHandIK = { set: setHand, clear: clearHand, update: updateHands, undoSpine, SPINE, targetWeight: handTargetWeight, CHAINS: HAND_CH };

  /* ---------------------------------------------------------------- integração */
  /* jogador. c: { dt, groundY, feet (pés ligados?), platform?, lookOn, lookYaw, lookPitch, spine, busy:{lhand,rhand}, handsOff }.
     -> { plant: true se assentou o ator (não chamar plantActor), look: true se cuida da cabeça (não chamar headLook) } */
  function player(a, c) {
    const res = { plant: false, look: false };
    if (!a || !a.group) return res;
    if (a._hikSp) undoSpine(a);                                                          // a curva de coluna do quadro anterior sai ANTES do Look IK (que também mexe na coluna)
    if (root.NeonFootIK) res.plant = root.NeonFootIK.update(a, { dt: c.dt, groundY: c.groundY, enabled: !!c.feet, platform: c.platform || null });
    if (root.NeonLookIK) res.look = root.NeonLookIK.update(a, { dt: c.dt, enabled: !!c.lookOn, yaw: c.lookYaw || 0, pitch: c.lookPitch || 0, spine: c.spine !== false });
    if (a._hik) updateHands(a, { dt: c.dt, busy: c.busy, disabled: !!c.handsOff || handFlagOff() });
    return res;
  }
  /* NPC (só perto/LOD 1, só pés): quando a animação não foi atualizada neste quadro, o corpo já está com o IK do quadro anterior — só repõe a altura da pelve */
  const budget = { t: 0, n: 0 };
  function npc(n, a, dt, updated) {
    if (!a || !a.group || !root.NeonFootIK) return;
    const st = a._fik;
    if (!updated) { if (st && st.pelvis) a.group.position.y += st.pelvis; return; }
    const on = a.lod === 1 && (n.ph === 'normal' || n.ph === 'panic') && !n.anchored && !n.air && n.fixedY === undefined;
    if (!on && !(st && st.rig.active)) return;
    if (on && typeof performance !== 'undefined') { const now = performance.now(); if (now - budget.t > 6) { budget.t = now; budget.n = 0; } if (++budget.n > 10) return; }
    root.NeonFootIK.update(a, { dt: Math.max(dt, 1 / 120), groundY: n.y, enabled: on, noPlant: true });
  }
  const NeonCharIK = { player, npc };

  root.NeonHandIK = NeonHandIK; root.NeonCharIK = NeonCharIK;
  if (typeof module !== 'undefined' && module.exports) module.exports = { NeonHandIK, NeonCharIK };
})(typeof globalThis !== 'undefined' ? globalThis : this);
