// Regressão no jogo real (esqueleto do GTA): pose em pé parada ("cavalinho": pernas arqueadas, pelve baixa, pés no ar) e contato jogador x pedestre.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-char-pose-game.js
// Ajustes só na memória: nada do projeto é gravado.
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false)]);
  __run(1);
  const a = player.actor, T = THREE, V = n => new T.Vector3().setFromMatrixPosition(a.bones[a.index[n]].matrixWorld), out = {};
  const G = (x, z) => carGroundHeight(x, z);
  const release = () => { for (const k of Object.keys(keys)) keys[k] = false; };
  const metrics = () => {
    a.group.updateMatrixWorld(true);
    const lf = V('lfoot'), rf = V('rfoot'), lt = V('ltoe'), rt = V('rtoe'), fwd = new T.Vector3(0, 0, 1).applyQuaternion(a.group.quaternion), side = new T.Vector3(1, 0, 0).applyQuaternion(a.group.quaternion);
    const knee = (t, c, f, sg) => { const th = V(t), kn = V(c), fo = V(f), u = th.clone().sub(kn).normalize(), v = fo.clone().sub(kn).normalize(), kv = kn.clone().sub(th.clone().add(fo).multiplyScalar(0.5)); return { ang: Math.acos(u.dot(v)) * 180 / Math.PI, fwd: kv.dot(fwd), out: kv.dot(side) * sg }; };
    return { sole: Math.min(...[lf, rf, lt, rt].map(b => b.y - G(b.x, b.z))), pelvis: V('pelvis').y - player.y, kl: knee('lthigh', 'lcalf', 'lfoot', 1), kr: knee('rthigh', 'rcalf', 'rfoot', -1), lfoot: lf.y - G(lf.x, lf.z), rfoot: rf.y - G(rf.x, rf.z) };
  };
  const stand = (x, z, secs) => { release(); player.x = x; player.z = z; player.vx = player.vz = player.mv = 0; player.y = G(x, z); player.h = Math.PI; player.mesh.rotation.y = Math.PI; cam.a = Math.PI; __run(secs || 1.5); return metrics(); };
  const sv = NeonCharIK.player, noIK = () => ({ plant: false, look: false });

  /* 1) ankleHeight = altura real do pé na pose de repouso (antes: 0,25 = teto, pé 12 cm no ar) */
  check(Math.abs(NeonFootIK.ankleHeight(a) - 0.105) < 0.01, 'ankleHeight ' + NeonFootIK.ankleHeight(a));

  /* 2) parado em plano (asfalto), calçada (laje) e meio-fio: a pose do clipe fica intacta; sola no chão; joelho para frente */
  const spots = { asfalto: [37, 80], calcada: [37, 62] };
  for (const [name, [x, z]] of Object.entries(spots)) {
    NeonCharIK.player = noIK; const off = stand(x, z); NeonCharIK.player = sv; const on = stand(x, z);
    out['parado ' + name] = { ground: +G(x, z).toFixed(2), sole: +on.sole.toFixed(3), soleOff: +off.sole.toFixed(3), pelvis: +on.pelvis.toFixed(3), pelvisOff: +off.pelvis.toFixed(3), kneeL: +on.kl.ang.toFixed(1), kneeOff: +off.kl.ang.toFixed(1) };
    check(Math.abs(on.sole - off.sole) < 0.01 && on.sole > -0.012 && on.sole < 0.02, name + ': sola fora do chão (IK ' + on.sole + ' / clipe ' + off.sole + ')');
    check(Math.abs(on.pelvis - off.pelvis) < 0.02, name + ': pelve fora da pose do clipe (' + on.pelvis + ' vs ' + off.pelvis + ')');
    check(Math.abs(on.kl.ang - off.kl.ang) < 4 && Math.abs(on.kr.ang - off.kr.ang) < 4, name + ': joelho mudou do clipe (' + on.kl.ang + ' vs ' + off.kl.ang + ')');
    check(on.kl.fwd > 0 && on.kr.fwd > 0 && on.kl.out < 0.06 && on.kr.out < 0.06, name + ': joelho não aponta para frente / abre para o lado');
    check(on.lfoot < off.lfoot + 0.012 && on.rfoot < off.rfoot + 0.012, name + ': pé flutuando');
  }
  /* idempotência: parado por mais tempo não muda a pose (sem acumular quadro a quadro) */
  { const m1 = stand(37, 80, 1), m2 = (__run(3), metrics()); check(Math.abs(m1.pelvis - m2.pelvis) < 0.005 && Math.abs(m1.kl.ang - m2.kl.ang) < 3 && Math.abs(m1.sole - m2.sole) < 0.005, 'IK acumulou parado ' + JSON.stringify([m1.pelvis, m2.pelvis, m1.kl.ang, m2.kl.ang, m1.sole, m2.sole])); }
  /* meio-fio de 24 cm entre os pés (borda em z = 65): cada pé pisa no seu nível, sem pelve afundando mais que o limite */
  {
    let minPel = 9, maxFloat = 0;
    for (const dz of [-0.2, -0.05, -0.03, -0.015, 0, 0.015, 0.03, 0.2]) {
      stand(37, 64.99 + dz, 1.5); a.group.updateMatrixWorld(true);
      const lf = V('lfoot'), rf = V('rfoot'), la = lf.y - G(lf.x, lf.z) - 0.105, ra = rf.y - G(rf.x, rf.z) - 0.105;
      maxFloat = Math.max(maxFloat, la, ra); minPel = Math.min(minPel, a._fik.pelvis);
    }
    out['meio-fio'] = { maxFloat: +maxFloat.toFixed(3), pelvisMin: +minPel.toFixed(3) };
    check(minPel < -0.05, 'o caso do meio-fio não foi exercitado (pelve ' + minPel + ')'); check(maxFloat < 0.06, 'pé no ar no meio-fio: ' + maxFloat); check(minPel > -0.25, 'pelve afundou ' + minPel);
  }

  /* 3) andando e correndo: sola nunca atravessa o chão nem flutua */
  for (const [name, sprint] of [['andando', false], ['correndo', true]]) {
    release(); player.x = 37; player.z = 80; player.vx = player.vz = player.mv = 0; player.y = G(37, 80); player.h = Math.PI; cam.a = Math.PI; __run(0.5);
    keys.KeyW = true; if (sprint) keys.ShiftLeft = true; let lo = 9, hi = -9, pmin = 9;
    for (let i = 0; i < (sprint ? 90 : 120); i++) { __run(1 / 60); if (G(player.x, player.z) !== G(37, 80)) break; const m = metrics(); lo = Math.min(lo, m.sole); hi = Math.max(hi, m.sole); pmin = Math.min(pmin, m.pelvis); }
    release(); out[name] = { soleMin: +lo.toFixed(3), soleMax: +hi.toFixed(3), pelvisMin: +pmin.toFixed(3) };
    check(lo > -0.03 && hi < 0.15, name + ': sola fora de faixa [' + lo + ',' + hi + ']'); check(pmin > (sprint ? 0.8 : 0.9), name + ': pelve baixa demais ' + pmin);
  }

  /* 4) contato jogador x pedestre: andar encosta e separa (sem tropeço, sem entrar no corpo); correr contra ele empurra sem lançar */
  const contact = (sprint, anchored) => {
    for (const p of [...peds]) if (Math.hypot(p.x - 37, p.z - 78) < 25) removeNpc(p);
    release(); player.x = 37; player.z = 80; player.vx = player.vz = player.mv = 0; player.h = Math.PI; player.y = G(37, 80); cam.a = Math.PI; __run(1);
    const n = makeNpc({ x: 37, z: 76, mode: 'scene', anchored, speed: 0 }); n.wait = 999; n.ph = 'normal';
    keys.KeyW = true; if (sprint) keys.ShiftLeft = true; let dmin = 9, tripped = false, maxNpcStep = 0; const x0 = n.x, z0 = n.z;
    for (let i = 0; i < 150; i++) { const px = n.x, pz = n.z; __run(1 / 60); dmin = Math.min(dmin, Math.hypot(player.x - n.x, player.z - n.z)); if (n.ph === 'stumble' || n.bal || n.rag || n.ph === 'hit') tripped = true; maxNpcStep = Math.max(maxNpcStep, Math.hypot(n.x - px, n.z - pz)); }
    release(); const res = { dmin: +dmin.toFixed(2), tripped, nMoved: +Math.hypot(n.x - x0, n.z - z0).toFixed(2), maxNpcStep: +maxNpcStep.toFixed(2) }; removeNpc(n); return res;
  };
  out.andar_contra_parado = contact(false, false); out.correr_contra_parado = contact(true, false);
  check(!out.andar_contra_parado.tripped, 'andar esbarrando fez o pedestre tropeçar'); check(out.andar_contra_parado.dmin > 0.74, 'jogador entrou no pedestre: ' + out.andar_contra_parado.dmin);
  check(out.correr_contra_parado.tripped, 'correr contra o pedestre deveria empurrar/derrubar'); check(out.correr_contra_parado.dmin > 0.6, 'correndo entrou fundo no pedestre: ' + out.correr_contra_parado.dmin); check(out.correr_contra_parado.maxNpcStep < 2.5, 'pedestre lançado longe demais: ' + out.correr_contra_parado.maxNpcStep + ' m/quadro');
  NeonCharIK.player = sv;
  return out;
})()
