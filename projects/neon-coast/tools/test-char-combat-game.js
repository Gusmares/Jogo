// Character Dynamics V2, pacote P7, NO JOGO REAL (Electron, como no .exe): soco/golpe por contato, tiro com attackId/região, vault, mantle, cobertura, abortos e invariância 30/60/144 fps.
//   npx electron projects/neon-coast/tools/run-game-script.js projects/neon-coast/tools/test-char-combat-game.js      (npm run test:char-combat-game)
// Ajustes só na memória (caixas de teste são removidas ao final): nada do projeto é gravado. Mede e imprime; só reprova violações de verdade (NaN, dano/impulso duplicado,
// mais de um dono de root, penetração, IK fora da superfície, erro de script).
(async () => {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  await Promise.all([trafficReady, ifpLoaded, pedestriansReady, loadPlayerOutfit(0, false), weaponReady]);
  const errs = []; window.addEventListener('error', e => errs.push(String(e.message)));
  __run(1);
  const out = {}, G = (x, z) => carGroundHeight(x, z), T = CharTraversal, CVR = CharCover, world = CharCollide.gameWorld;
  const release = () => { for (const k of Object.keys(keys)) keys[k] = false; weapons.trigger = false; weapons.fired = false; };
  let pin = null;   // alvo fixado no lugar (a IA de pânico do NPC fugiria no meio do golpe e o teste mediria a IA, não o combate)
  const runFps = (secs, fps) => { let t = last; const n = Math.round(secs * fps); for (let i = 0; i < n; i++) { if (pin) { pin.n.x = pin.x; pin.n.z = pin.z; pin.n.vx = pin.n.vz = 0; } t += 1000 / fps; frame(t); CharTrace.endTick(); } };   // __run é síncrono: sem fechar o tick a cada quadro, donos diferentes em quadros seguidos se fundiriam (no jogo cada quadro é uma tarefa)
  const clearNpcs = (x, z, r) => { for (const p of [...peds]) if (Math.hypot(p.x - x, p.z - z) < (r || 30)) removeNpc(p); for (const c of [...cars]) if (c !== player.car && Math.hypot(c.x - x, c.z - z) < (r || 30)) removeCar(c); };   // carros de trânsito também são círculos de colisão: um passando empurraria o jogador no meio do teste
  const place = (x, z, h) => { release(); CharCover.game.exit('test'); T.game.abort('test'); clearNpcs(x, z); player.stun = 0; player.dead = false; player.hp = 100; player.x = x; player.z = z; player.vx = player.vz = player.mv = 0; player.vy = 0; player.y = G(x, z); player.h = h === undefined ? Math.PI / 2 : h; cam.a = player.h; player.mesh.rotation.y = player.h; runFps(0.3, 60); player.x = x; player.z = z; player.y = G(x, z); };
  const cnt = { bal: 0, npc: 0, ev: [], dmg: 0, hits: [] };
  const oB = Balance.npcShot, oN = window.npcShot, oA = CharCombat.game.apply;
  Balance.npcShot = function () { cnt.bal++; return oB.apply(this, arguments); };
  window.npcShot = function (n, d, h) { cnt.npc++; cnt.dmg += d; cnt.hits.push({ y: h && h.y !== undefined ? +(h.y - n.y).toFixed(2) : null, dmg: d }); return oN.apply(this, arguments); };
  CharCombat.game.apply = function (ev, att) { cnt.ev.push([ev.type, ev.attackId, ev.entity, ev.region]); return oA.apply(this, arguments); };
  const resetCnt = () => { cnt.bal = cnt.npc = 0; cnt.ev.length = 0; cnt.dmg = 0; cnt.hits.length = 0; };
  const standNpc = (x, z, h) => { const n = makeNpc({ x, z, mode: 'scene', anchored: false, speed: 0 }); n.wait = 999; n.ph = 'normal'; n.h = h === undefined ? -Math.PI / 2 : h; return n; };
  const finite = a => { const g = a.group; g.updateMatrixWorld(true); for (const b of a.bones) { const e = b.matrixWorld.elements; for (let i = 0; i < 16; i++) if (!Number.isFinite(e[i])) return false; } return true; };
  const colliders = [];
  const addBox = (x0, x1, z0, z1, top, y0) => { const g = G((x0 + x1) / 2, (z0 + z1) / 2), b = { x0, x1, z0, z1, h: g + top, y0: y0 === undefined ? g : y0, map: true }; addCollider(b); colliders.push(b); return b; };
  const dropBoxes = () => { while (colliders.length) removeCollider(colliders.pop()); };
  const FP = [30, 60, 144], BX = 37, BZ = 80;

  /* ================= 1) SOCO por contato (desarmado) ================= */
  equipWeapon(-1); runFps(0.5, 60);
  const punch = (dist, fps, o) => {
    o = o || {}; place(BX, BZ); equipWeapon(-1); weapons.cooldown = 0; weapons.swap = 0; resetCnt(); CharCombat.game.comboT = 0; CharCombat.game.combo = 0;
    const n = standNpc(BX + dist, BZ + (o.lateral || 0)); n.hp = 100; runFps(0.1, fps); const hp0 = n.hp, s0 = Object.assign({}, CharCombat.stats);
    pin = o.moveAt ? null : { n, x: n.x, z: n.z };
    weapons.trigger = true; weapons.fired = false; runFps(1 / fps, fps); weapons.trigger = false; weapons.fired = false;
    const at = CharCombat.game.list[0] && CharCombat.game.list[0].attack, aid = at && at.attackId, a = player.actor, ext = [];
    let t = 0; const t0 = last;
    for (let i = 0; i < Math.round(1.1 * fps); i++) { runFps(1 / fps, fps); t += 1 / fps; a.group.updateMatrixWorld(true); const hb = a.bones[a.index.rhand], l = a.bones[a.index.lhand], q = new THREE.Vector3(); let best = 0; for (const b of [hb, l]) { q.setFromMatrixPosition(b.matrixWorld); best = Math.max(best, (q.x - player.x) * Math.sin(player.h) + (q.z - player.z) * Math.cos(player.h)); } ext.push([t, best]); if (o.moveAt && t >= o.moveAt && !o.moved) { o.moved = true; n.x += 5; n.vx = 3; } }
    const hits = cnt.ev.filter(e => e[0] === 'hit'), s1 = CharCombat.stats;
    const r = { dist, fps, hits: hits.length, miss: s1.misses - s0.misses, balCalls: cnt.bal, npcShots: cnt.npc, dmg: +(hp0 - n.hp).toFixed(1), region: hits[0] ? hits[0][3] : null, attackId: aid, nx: +(n.x - player.x).toFixed(2), nph: n.ph, evTypes: cnt.ev.map(e => e[0]).join(','), peak: ext.reduce((m, e) => e[1] > m[1] ? e : m, [0, -9]) };
    pin = null; removeNpc(n); return r;
  };
  { const rows = []; for (const d of [0.7, 1.0, 1.3, 1.6, 2.0, 3.0]) rows.push(punch(d, 60)); out.soco_por_distancia = rows.map(r => [r.dist, r.hits, r.miss, r.region, r.dmg, r.balCalls, r.peak[0].toFixed(2) + 's/' + r.peak[1].toFixed(2) + 'm']);
    for (const r of rows) { check(r.hits <= 1 && r.npcShots === r.hits && r.balCalls <= r.hits, 'soco ' + r.dist + ': dano/impulso duplicado ' + JSON.stringify(r)); check(r.hits + r.miss === 1, 'soco ' + r.dist + ': deveria terminar em hit OU erro, nunca nos dois nem em nenhum: ' + JSON.stringify(r)); }
    check(rows[0].hits === 1, 'soco a 0,7 m deveria acertar: ' + JSON.stringify(out.soco_por_distancia)); check(rows[5].hits === 0 && rows[5].miss === 1, 'soco a 3 m deveria errar');
    const reach = Math.max(...rows.filter(r => r.hits).map(r => r.dist)); out.alcance_soco_m = reach; check(reach < 2.0, 'alcance do soco absurdo: ' + reach);
    const win = CharCombat.ATTACKS.punch1; out.janela_punch1_fracao = win.win; out.pico_extensao_punch1 = rows[0].peak;
    out.dano_unico = rows.filter(r => r.hits).map(r => [r.dist, r.dmg, r.balCalls, r.npcShots]); }
  /* alvo que sai do caminho no meio do golpe: erra */
  { const r = punch(1.0, 60, { moveAt: 0.05 }); out.soco_alvo_sai = [r.hits, r.miss]; check(r.hits === 0, 'alvo que saiu do caminho levou o soco: ' + JSON.stringify(r)); }
  /* invariância 30/60/144 */
  { const tab = {}; for (const d of [0.7, 3.0]) tab[d] = FP.map(f => { const r = punch(d, f); return [r.hits, r.miss, r.region, r.dmg, r.balCalls, r.evTypes, r.nx, r.nph]; }); out.soco_fps = tab;
    const RG = ['head', 'chest', 'abdomen', 'pelvis', 'legs'];   // a mão passa por posições diferentes a cada amostra de clipe: acerto/erro e dano têm que bater; a região pode variar 1 faixa
    for (const d of Object.keys(tab)) { const a = tab[d]; const same = k => a.every(r => JSON.stringify(r[k]) === JSON.stringify(a[0][k])); const reg = a.filter(r => r[2]).map(r => RG.indexOf(r[2]));
      check(same(0) && same(1) && same(3) && same(4) && (!reg.length || Math.max(...reg) - Math.min(...reg) <= 1), 'soco a ' + d + ' m difere entre 30/60/144 fps: ' + JSON.stringify(a)); } }
  /* parede entre o jogador e o alvo: o golpe é bloqueado pela geometria (sem dano) */
  { place(BX, BZ); equipWeapon(-1); weapons.cooldown = 0; resetCnt(); const wall = addBox(BX + 0.55, BX + 0.8, BZ - 2, BZ + 2, 3.0); const n = standNpc(BX + 1.2, BZ); runFps(0.1, 60);
    const s0 = CharCombat.stats.blockedGeo; weapons.trigger = true; weapons.fired = false; runFps(1 / 60, 60); weapons.trigger = false; runFps(1.2, 60);
    out.soco_parede = { blockedGeo: CharCombat.stats.blockedGeo - s0, hits: cnt.ev.filter(e => e[0] === 'hit').length, npcShots: cnt.npc }; removeNpc(n); dropBoxes(); check(cnt.npc === 0, 'golpe atravessou a parede'); }

  /* ================= 2) TIRO: attackId, região, reação única (pistola e escopeta) ================= */
  const fireAt = (idx, dist, o) => {
    o = o || {}; place(BX, BZ); equipWeapon(idx); weapons.swap = 0; weapons.cooldown = 0; weapons.reloading = 0; const w = weapons.items[idx]; w.ammo = w.capacity; resetCnt(); const n = standNpc(BX + dist, BZ + (o.lateral || 0)); n.hp = 100; runFps(0.1, 60);
    camera.position.set(player.x - Math.sin(player.h) * 0.6, player.y + 1.6, player.z - Math.cos(player.h) * 0.6); camera.lookAt(n.x, n.y + (o.aimY || 1.3), n.z); camera.updateMatrixWorld(true);
    const id0 = CharCombat.nextId, sh0 = CharCombat.stats.shots, hp0 = n.hp; weapons.spread = 0; const A = wAnim(w); fireWeapon();
    const r = { weapon: w.name, style: w.style, pellets: A.pellets || 1, shotsAdded: CharCombat.stats.shots - sh0, attackIdsUsed: CharCombat.nextId - id0, npcShots: cnt.npc, balCalls: cnt.bal, dmg: +(hp0 - n.hp).toFixed(1), applied: cnt.dmg, regions: cnt.hits.map(h => h.y), hp: n.hp };
    removeNpc(n); return r;
  };
  { const pi = weapons.items.findIndex(w => w.style === 'pistol' || w.id === 'taurus_247'), si = weapons.items.findIndex(w => ['shotgun', 'spas', 'sawnoff'].includes(w.style)); out.armas = { pistola: pi, escopeta: si, total: weapons.items.length };
    check(pi >= 0, 'sem pistola no catálogo (assets)');
    const p = fireAt(pi, 6, { aimY: 1.1 }); out.tiro_pistola = p; check(p.shotsAdded === 1 && p.attackIdsUsed === 1, 'um disparo = um attackId: ' + JSON.stringify(p)); check(p.npcShots === 1 && p.balCalls <= 1, 'pistola: dano/impulso duplicado ' + JSON.stringify(p));
    const miss = fireAt(pi, 6, { lateral: 4 }); check(miss.npcShots <= 1, 'tiro lateral'); const m2 = (() => { place(BX, BZ); equipWeapon(pi); weapons.swap = 0; weapons.cooldown = 0; resetCnt(); const n = standNpc(BX + 6, BZ + 3); runFps(0.1, 60); camera.position.set(player.x, player.y + 1.6, player.z); camera.lookAt(player.x + 10, player.y + 1.3, player.z - 6); camera.updateMatrixWorld(true); fireWeapon(); const r = cnt.npc; removeNpc(n); return r; })();
    out.tiro_errado_npc_atingido = m2; check(m2 === 0, 'tiro fora do alvo atingiu o NPC');
    const head = fireAt(pi, 6, { aimY: 1.7 }); out.tiro_cabeca = { regions: head.regions, hp: head.hp };
    if (si >= 0) { const s = fireAt(si, 3, { aimY: 1.2 }); out.tiro_escopeta = s; check(s.shotsAdded === 1 && s.attackIdsUsed === 1, 'escopeta: um disparo, um attackId ' + JSON.stringify(s)); check(s.npcShots <= 1 && s.balCalls <= 1, 'escopeta: várias balas, uma reação por pessoa ' + JSON.stringify(s)); }
    equipWeapon(-1); }

  /* ================= 3) VAULT / MANTLE ================= */
  const tr = () => CharTrace.stats();
  const vault = (fps, top, thick, o) => {
    o = o || {}; dropBoxes(); place(37.4, 80); CharTrace.clear && CharTrace.clear(); const x0 = 38.2, box = addBox(x0, x0 + thick, 78, 82, top); if (o.ceiling) addBox(x0, x0 + thick + 2, 78, 82, 10, G(38, 80) + o.ceiling);
    const a = player.actor, g0 = T.game.started, log = [], hand = []; T.game.want = 0.2; let maxV = 0, ph = {}, minFeetOverBox = 9, pen = 0;
    for (let i = 0; i < Math.round(0.08 * fps); i++) runFps(1 / fps, fps);
    let steps = 0, px = player.x, py = player.y, pz = player.z;
    while ((T.game.run || steps === 0) && steps < 6 * fps) {
      runFps(1 / fps, fps); steps++; const r = T.game.run; if (r) ph[r.phase] = (ph[r.phase] || 0) + 1;
      const v = Math.hypot(player.x - px, player.y - py, player.z - pz) * fps; maxV = Math.max(maxV, v); px = player.x; py = player.y; pz = player.z;
      for (const ch of ['lhand', 'rhand']) { const e = a._hik && a._hik[ch]; if (e && e.active && e.prio === 6 && e.w >= 0.95) hand.push(e.err || 0); }
      if (o.stunAt && steps === Math.round(o.stunAt * fps)) player.stun = 0.4;
      if (o.hurtAt && steps === Math.round(o.hurtAt * fps)) player.stun = 0.2;
      if (!(world && T.freeAt(world, player.x, player.y, player.z, TV_R))) pen++;
    }
    runFps(0.6, fps); const R = { started: T.game.started - g0, state: T.game.run ? 'run' : 'idle', last: T.game.lastReason, x: +player.x.toFixed(3), y: +player.y.toFixed(3), z: +player.z.toFixed(3), ground: +G(player.x, player.z).toFixed(3), phases: ph, maxV: +maxV.toFixed(2), handP95: hand.length ? +hand.sort((p, q) => p - q)[Math.floor(hand.length * 0.95)].toFixed(4) : null, handN: hand.length, pen, violations: tr().violations, owners: tr().byOwner, ownerOk: tr().rootOwnerOk, aborted: T.game.aborted, finite: finite(a), x1: x0 + thick, rtViol: (player.rt.violations || []).length };
    return R;
  };
  const TV_R = T.CFG.BODY_R;
  { const base = vault(60, 1.0, 0.4); out.vault_1m = base; check(base.started === 1 && base.x > base.x1 + 0.4 && Math.abs(base.y - base.ground) < 0.05, 'vault não completou/pousou: ' + JSON.stringify(base)); check(base.maxV < 8, 'velocidade da raiz no vault ' + base.maxV + ' (teleporte?)'); check(base.violations === 0 && base.ownerOk && base.rtViol === 0 && base.owners.traversal > 20, 'owners no vault: ' + JSON.stringify([base.owners, base.violations, base.rtViol])); check(base.finite, 'pose com NaN depois do vault');
    check(base.pen === 0, 'cápsula penetrou geometria durante o vault (' + base.pen + ' quadros)'); if (base.handN) check(base.handP95 <= 0.05, 'mão do jogo com erro p95 ' + base.handP95 + ' m no contato');
    const fp = FP.map(f => { const r = vault(f, 1.0, 0.4); return [f, r.x, r.z, r.y, r.started, r.maxV]; }); out.vault_fps = fp; for (const r of fp) { check(r[4] === 1, 'vault não iniciou a ' + r[0] + ' fps'); check(Math.abs(r[1] - fp[1][1]) < 0.05 && Math.abs(r[2] - fp[1][2]) < 0.05, 'posição final do vault difere a ' + r[0] + ' fps: ' + JSON.stringify(fp)); } }
  { const m = vault(60, 1.9, 1.6); out.mantle_1_9m = m; check(m.started === 1 && m.y > m.ground + 1.7 && m.x > 38.2 && m.x < m.x1 + 0.05, 'mantle: ' + JSON.stringify(m)); check(m.violations === 0 && m.ownerOk && m.pen === 0 && m.finite, 'mantle owner/penetração: ' + JSON.stringify(m)); }
  { const hi = vault(60, 3.2, 0.5); out.parede_3m = { started: hi.started, reason: hi.last }; check(hi.started === 0, 'parede de 3 m não pode ser escalada'); }
  { const lowCeil = vault(60, 1.0, 0.4, { ceiling: 1.6 }); out.vault_teto_baixo = { started: lowCeil.started, reason: lowCeil.last }; check(lowCeil.started === 0 && /blocked/.test(String(lowCeil.last)), 'vault com teto baixo deveria ser recusado: ' + JSON.stringify(lowCeil)); }
  { const ab = vault(60, 1.0, 0.4, { stunAt: 0.6 }); out.vault_abortado = { aborted: ab.aborted, last: ab.last, pen: ab.pen, x: ab.x, y: ab.y, ground: ab.ground, violations: ab.violations }; check(ab.aborted >= 1, 'vault não abortou com atordoamento'); check(ab.y <= ab.ground + 1.1 && ab.rtViol === 0 && ab.finite, 'estado após abortar: ' + JSON.stringify(ab));
    dropBoxes(); const inside = CharCollide.gameWorld.boxes(player.x, player.z).some(b => false); }
  /* sem obstáculo: o pulo continua normal (Espaço não vira vault) */
  { dropBoxes(); place(BX, BZ); const g0 = T.game.started; keys.Space = true; let top = 0; for (let i = 0; i < 40; i++) { runFps(1 / 60, 60); top = Math.max(top, player.y - G(player.x, player.z)); } keys.Space = false; T.game.want = 0; out.pulo_normal_altura = +top.toFixed(2); check(T.game.started === g0 && top > 0.6, 'pulo normal quebrado: ' + top); }

  /* ================= 4) COBERTURA ================= */
  { dropBoxes(); place(40.2, 80); CharTrace.clear && CharTrace.clear(); const box = addBox(41, 41.4, 77, 83, 1.0), a = player.actor, g0 = CVR.game.entered; equipWeapon(-1);
    CVR.game.want = 1; runFps(0.1, 60); const cs = CVR.game.cs; check(!!cs && cs.kind === 'low', 'não entrou em cobertura baixa: ' + JSON.stringify(CVR.game.last && [CVR.game.last.ok, CVR.game.last.reason])); runFps(1.2, 60);
    out.cobertura = { kind: cs.kind, stance: cs.stance, edgeL: +cs.edgeL.toFixed(2), edgeR: +cs.edgeR.toFixed(2), offFace: +(41 - player.x).toFixed(3), headY: player.coverState && +player.coverState.headY.toFixed(2) };
    check(Math.abs((41 - player.x) - (CVR.CFG.BODY_R + CVR.CFG.SKIN)) < 0.02, 'distância à face da cobertura ' + (41 - player.x));
    const hl = a._hik && a._hik.lhand, hr = a._hik && a._hik.rhand; out.cobertura_ik_desarmado = { l: hl && [hl.active, hl.prio, +(hl.err || 0).toFixed(3)], r: hr && [hr.active, hr.prio, +(hr.err || 0).toFixed(3)] }; check(hl && hl.active && hl.prio === 6 && hr && hr.active && hr.prio === 6, 'IK de cobertura não ligou nas duas mãos desarmado');
    // desliza: mede o sentido de A e D, depois até a margem (nunca penetra)
    const z0 = player.z; keys.KeyA = true; runFps(0.5, 60); keys.KeyA = false; const dA = player.z - z0; const z1 = player.z; keys.KeyD = true; runFps(0.5, 60); keys.KeyD = false; const dD = player.z - z1; out.cobertura_deslize = { dA: +dA.toFixed(2), dD: +dD.toFixed(2) };
    check(Math.abs(dA) > 0.6 && Math.abs(dD) > 0.6 && Math.sign(dA) !== Math.sign(dD), 'A/D não deslizam em sentidos opostos: ' + JSON.stringify(out.cobertura_deslize));
    const dir = Math.sign(dA); const key = 'KeyA'; /* A produziu dA: esse e o sentido dir */ keys[key] = true; runFps(4, 60); keys[key] = false; const zEnd = player.z, lim = dir > 0 ? 83 - CVR.CFG.MARGIN : 77 + CVR.CFG.MARGIN; out.cobertura_limite = { z: +zEnd.toFixed(3), margem: lim, x: +player.x.toFixed(3) }; check(Math.abs(zEnd - lim) < 0.03, 'não parou na margem da cobertura: ' + zEnd + ' vs ' + lim + ' ' + JSON.stringify([out.cobertura, cs.edgeL, cs.edgeR, CVR.game.active(), CVR.game.lastReason, player.x, CharCollide.gameWorld.boxes(player.x, 78).length])); check(Math.abs((41 - player.x) - 0.33) < 0.02, 'saiu do plano da face');
    // mirando com pistola: espia além da margem; mãos: a arma vence
    const pi = weapons.items.findIndex(w => w.style === 'pistol' || w.id === 'taurus_247'); equipWeapon(pi); weapons.swap = 0; keys.MouseRight = true; keys[key] = true; runFps(2, 60); keys[key] = false; const peek = { z: +player.z.toFixed(3), peeking: !!(player.coverState && player.coverState.peeking) };
    const rh = a._hik && a._hik.rhand; out.cobertura_mira = { peek, rhandCover: rh ? [rh.active, rh.prio] : null }; check(peek.z !== undefined && Math.abs(player.z - lim) > 0.2 && peek.peeking, 'não espiou ao mirar: ' + JSON.stringify(peek)); check(!(rh && rh.active && rh.prio === 6), 'IK de cobertura na mão da arma ao mirar');
    keys.MouseRight = false; weapons.trigger = false; runFps(0.3, 60); equipWeapon(-1);
    const ownersBefore = tr().byOwner; CVR.game.want = 1; runFps(0.5, 60); out.cobertura_saida = { active: CVR.game.active(), reason: CVR.game.lastReason, ia: !!player.ia, owners: tr().byOwner, violations: tr().violations, rtViol: player.rt.violations.length };
    check(!CVR.game.active() && CVR.game.lastReason === 'toggle' && !player.ia, 'não saiu da cobertura com a tecla'); check(tr().violations === 0 && tr().rootOwnerOk && player.rt.violations.length === 0, 'owners na cobertura: ' + JSON.stringify([tr().byOwner, tr().violations, player.rt.violations.slice(0, 3)]));
    for (const ch of ['lhand', 'rhand']) { const e = a._hik && a._hik[ch]; check(!(e && e.active && e.prio === 6), 'IK de cobertura órfão em ' + ch); }
    check(finite(a), 'pose com NaN depois da cobertura');
    // sair afastando-se e por tiro
    place(40.2, 80); runFps(0.4, 60); CVR.game.want = 1; runFps(0.3, 60); check(CVR.game.active(), 'não entrou de novo: ' + JSON.stringify(CVR.game.last && [CVR.game.last.ok, CVR.game.last.reason]) + ' reason=' + CVR.game.lastReason + ' ent=' + CVR.game.entered + ' ex=' + CVR.game.exited + ' cd=' + CVR.game.cd + ' want=' + CVR.game.want + ' pos=' + [player.x, player.z, player.y, G(player.x, player.z)].join(',') + ' boxes=' + colliders.length); player.stun = 0.3; runFps(0.3, 60); check(!CVR.game.active(), 'não saiu da cobertura com a causa dura (stun)'); out.cobertura_causa_dura = CVR.game.lastReason;
    // vault por cima da cobertura: Espaço dentro da cobertura
    place(40.2, 80); CVR.game.want = 1; runFps(0.3, 60); check(CVR.game.active(), 'sem cobertura para o teste de vault'); T.game.want = 0.2; runFps(3, 60); out.cobertura_vault = { coverActive: CVR.game.active(), started: T.game.started, x: +player.x.toFixed(2), y: +player.y.toFixed(2), reason: CVR.game.lastReason, tAborted: T.game.aborted, tReason: T.game.lastReason, tLast: T.game.last && T.game.last.reason, tCross: T.game.last && T.game.last.kind }; check(T.game.lastReason !== 'blocked' && player.x > 41.5, 'vault saindo da cobertura não completou: ' + JSON.stringify(out.cobertura_vault)); check(!CVR.game.active(), 'Espaço não saiu da cobertura: ' + JSON.stringify([out.cobertura_vault, T.game.last && [T.game.last.ok, T.game.last.reason], T.game.want, CVR.game.entered, CVR.game.exited, CVR.game.lastReason])); }
  dropBoxes(); release(); equipWeapon(-1);
  Balance.npcShot = oB; window.npcShot = oN; CharCombat.game.apply = oA;
  out.stats_combate = Object.assign({}, CharCombat.stats); out.erros_de_script = errs.slice(0, 5); check(errs.length === 0, 'erros de script: ' + errs.join(' | '));
  const tstat = CharTrace.stats(); out.trace_final = { rootOwnerOk: tstat.rootOwnerOk, byOwner: tstat.byOwner, violations: tstat.violations };
  return out;
})()
