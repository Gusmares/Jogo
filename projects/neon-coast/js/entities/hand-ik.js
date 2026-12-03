/* NEON COAST — Hand IK básico (mão em alvo no mundo + polo do cotovelo, com peso que entra/sai) e NeonCharIK, o ponto único de integração do IK procedural de personagem
   (foot-ik.js + look-ik.js + este). API para interações futuras (corrimão, parede, porta, volante):
     NeonHandIK.set(ator, 'lhand'|'rhand', { pos:[x,y,z] | ()=>[x,y,z]|null, hint:[x,y,z]?, weight:1?, fade:0.12?, prio:0? })   liga/atualiza o alvo (mundo)
     NeonHandIK.clear(ator, cadeia, fade?)                                                                                         solta (o peso sai suavemente)
   Prioridade: o que roda ANTES vence — clipe com ik (animIkFinal), alignWeaponArm/leftHandIK (arma) e applySeatIk (assento). Quem chama diz com ctx.busy.{lhand,rhand} quais braços já
   estão ocupados; para esses o peso do Hand IK vai a 0 (suavemente) e o alvo fica guardado. Com ctx.disabled todos os braços ficam livres do IK. Entre alvos da mesma mão, maior prio vence.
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
    n.pos = o.pos || null; n.hint = o.hint || null; n.weight = o.weight === undefined ? 1 : o.weight; n.fade = o.fade || 0.12; n.prio = o.prio || 0; n.active = true;
    return true;
  }
  function clearHand(a, chain, fade) { const e = a && a._hik && a._hik[chain]; if (!e) return; e.active = false; if (fade) e.fade = fade; }
  /* ctx: { dt, busy:{lhand,rhand}, disabled }. -> cadeias aplicadas neste quadro */
  function updateHands(a, ctx) {
    const st = a && a._hik; if (!st) return [];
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
      FI.applyChain(b1, b2, b3, [cur.x + (p[0] - cur.x) * k, cur.y + (p[1] - cur.y) * k, cur.z + (p[2] - cur.z) * k], { hint: e.hint || null, hintK: e.hint ? 0.12 : 0 });
      done.push(chain);
    }
    return done;
  }
  const NeonHandIK = { set: setHand, clear: clearHand, update: updateHands, targetWeight: handTargetWeight, CHAINS: HAND_CH };

  /* ---------------------------------------------------------------- integração */
  /* jogador. c: { dt, groundY, feet (pés ligados?), platform?, lookOn, lookYaw, lookPitch, spine, busy:{lhand,rhand}, handsOff }.
     -> { plant: true se assentou o ator (não chamar plantActor), look: true se cuida da cabeça (não chamar headLook) } */
  function player(a, c) {
    const res = { plant: false, look: false };
    if (!a || !a.group) return res;
    if (root.NeonFootIK) res.plant = root.NeonFootIK.update(a, { dt: c.dt, groundY: c.groundY, enabled: !!c.feet, platform: c.platform || null });
    if (root.NeonLookIK) res.look = root.NeonLookIK.update(a, { dt: c.dt, enabled: !!c.lookOn, yaw: c.lookYaw || 0, pitch: c.lookPitch || 0, spine: c.spine !== false });
    if (a._hik) updateHands(a, { dt: c.dt, busy: c.busy, disabled: !!c.handsOff });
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
