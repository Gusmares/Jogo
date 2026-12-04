/* NEON COAST — Character Dynamics V2, pacote P2: MOTOR DE CÁPSULA do personagem a pé (CharCollide).
   Plano: character_dynamics_v2_lab.html, seção 5 ("Rampas e degraus: grounded com histerese; sweep para step-up, deslocamento horizontal e step-down; verificar teto e slope limit"),
   seção 4 (Motor = sweep/contatos) e seção 13 (frame-rate invariance, input response).
   Núcleo PURO (sem THREE/DOM; `require` em Node: tools/test-char-collide.js, `npm run test:char-collide`) + adaptador do jogo (`CharCollide.gameWorld`).

   MODELO: cápsula vertical de raio RADIUS e altura HEIGHT. Em planta é um círculo varrido (sweep contínuo, sem tunelamento em qualquer dt) contra
   - caixas AABB do mapa (collision.js: {x0,x1,z0,z1,h?,y0?}; sem y0, `h` é altura relativa ao chão; com y0, y0/h são absolutos);
   - círculos (carros, personagens fixos): world.circles(x, z, R, out);
   e na vertical contra o relevo 2.5D (`world.ground(x,z)`, o mesmo chão dos carros/pedestres) + topos de caixas baixas (degrau sobre prop).
   Obstáculo = caixa cujo topo está acima de STEP_UP em relação aos pés E cuja base está abaixo de HEIGHT acima dos pés (teto baixo bloqueia; viga alta deixa passar).
   Degrau (relevo): sobe se a subida <= STEP_UP e a área de chegada não é uma rampa mais íngreme que SLOPE_TAN; rampa: sobe se a inclinação <= SLOPE_TAN; acima disso bloqueia
   e desliza pela normal do relevo (gradiente por 8 amostras). Água funda (world.solid) e paredes deslizam igual. Depois de subir, verifica o teto (cabeça) na nova altura.

   API:   move(world, b, dx, dz, res?)        horizontal: sweep + slide + step-up. b = {x, y, z, vy, grounded, r?}. Escreve b.x/b.z/b.y; devolve res
                                                { dx, dz (resolvidos), hit, kind, nx, nz, step (maior subida), contacts:[{kind,nx,nz}], iters }
          vertical(world, b, h, res?)          um passo de gravidade (1/2 g h^2 exato) + step-down com histerese; devolve { landed, landVy, wasGround, support }
          groundedNow(world, b)                grounded com histerese (entra a 4 cm, sai a STEP_DOWN)
          resolve(world, b)                    despenetra (caixas/círculos) por translação mínima
          support(world, x, z, y)              altura de apoio (relevo + topos de caixas baixas alcançáveis)
          sweepCircleBox / sweepCircleCircle   primitivas (testadas isoladamente)
   gameWorld: adaptador do jogo (carGroundHeight, nearby, carros, personagens fixos, água funda). Constantes em CFG. */
'use strict';
(function (scope) {
  const CFG = {
    RADIUS: 0.5, HEIGHT: 1.8,
    STEP_UP: 0.45,            // maior degrau/meio-fio que sobe andando (mesmo valor do update.js anterior)
    STEP_DOWN: 0.5,           // desce colado ao chão até esta queda (histerese: entra grounded a GROUND_ENTER)
    GROUND_ENTER: 0.04,
    SLOPE_TAN: 0.95,          // inclinação máxima caminhável (tan 43,5°; era o limite do update.js antigo)
    SKIN: 0.004,              // folga mantida das paredes (m)
    PIECE: 0.1,               // passo máximo de teste do relevo ao longo do sweep (m)
    FRONT: 0.8,               // sonda à frente (fração do raio) para barrar paredões do relevo
    LAND_AHEAD: 0.3,          // distância olhada depois de um degrau para distinguir degrau de rampa íngreme
    GRAD_R: 0.2,              // raio das amostras de gradiente (normal do relevo)
    MAX_ITER: 5,              // quinas: rebatidas por chamada
    GRAVITY: 24
  };
  const EMPTY = [], clampv = (v, a, b) => v < a ? a : v > b ? b : v, TOL = 1e-4;
  const DIRS8 = []; for (let i = 0; i < 8; i++) DIRS8.push([Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);

  /* ---------- faixa vertical de uma caixa ---------- */
  function boxTop(b, g) { return b.h === undefined ? Infinity : b.y0 !== undefined ? b.h : g + b.h; }
  function boxBot(b) { return b.y0 !== undefined ? b.y0 : -Infinity; }
  /* a caixa barra a cápsula com os pés em y? (g = chão sob o personagem) */
  function blocks(b, y, g) { return boxTop(b, g) > y + CFG.STEP_UP + TOL && boxBot(b) < y + CFG.HEIGHT - TOL; }

  /* ---------- primitivas de sweep: círculo de raio R de (px,pz) por (dx,dz), t em [0,1] ---------- */
  const _h = { t: 0, nx: 0, nz: 0 };
  function rayRect(px, pz, dx, dz, x0, x1, z0, z1, out) {          // entrada do raio no retângulo (ponto inicial fora)
    let tmin = 0, tmax = 1, nx = 0, nz = 0;
    if (Math.abs(dx) < 1e-12) { if (px < x0 || px > x1) return false; }
    else { let t1 = (x0 - px) / dx, t2 = (x1 - px) / dx, s = -1; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; s = 1; } if (t1 > tmin) { tmin = t1; nx = s; nz = 0; } if (t2 < tmax) tmax = t2; if (tmin > tmax) return false; }
    if (Math.abs(dz) < 1e-12) { if (pz < z0 || pz > z1) return false; }
    else { let t1 = (z0 - pz) / dz, t2 = (z1 - pz) / dz, s = -1; if (t1 > t2) { const q = t1; t1 = t2; t2 = q; s = 1; } if (t1 > tmin) { tmin = t1; nx = 0; nz = s; } if (t2 < tmax) tmax = t2; if (tmin > tmax) return false; }
    if (nx === 0 && nz === 0) return false;
    out.t = tmin; out.nx = nx; out.nz = nz; return true;
  }
  function rayCircle(px, pz, dx, dz, cx, cz, r, out) {             // primeira entrada do raio no círculo (ponto inicial fora)
    const fx = px - cx, fz = pz - cz, a = dx * dx + dz * dz; if (a < 1e-18) return false;
    const b = 2 * (fx * dx + fz * dz), c = fx * fx + fz * fz - r * r, disc = b * b - 4 * a * c; if (disc < 0) return false;
    const t = (-b - Math.sqrt(disc)) / (2 * a); if (t < 0 || t > 1) return false;
    const qx = fx + dx * t, qz = fz + dz * t, l = Math.hypot(qx, qz) || 1; out.t = t; out.nx = qx / l; out.nz = qz / l; return true;
  }
  /* devolve {t,nx,nz} (objeto reutilizado) ou null. Já penetrando: t = 0 só se o movimento entra no obstáculo (sair é livre) */
  function sweepCircleBox(px, pz, dx, dz, R, b) {
    const cx = clampv(px, b.x0, b.x1), cz = clampv(pz, b.z0, b.z1), ex = px - cx, ez = pz - cz, d2 = ex * ex + ez * ez;
    if (d2 < R * R - 1e-9) {
      let nx, nz;
      if (d2 > 1e-12) { const d = Math.sqrt(d2); nx = ex / d; nz = ez / d; }
      else { const l = px - b.x0, r = b.x1 - px, t = pz - b.z0, bt = b.z1 - pz, m = Math.min(l, r, t, bt); if (m === l) { nx = -1; nz = 0; } else if (m === r) { nx = 1; nz = 0; } else if (m === t) { nx = 0; nz = -1; } else { nx = 0; nz = 1; } }
      if (dx * nx + dz * nz < 0) { _h.t = 0; _h.nx = nx; _h.nz = nz; return _h; } return null;
    }
    let best = 2, bn = 0, bz = 0; const o = { t: 0, nx: 0, nz: 0 };
    if (rayRect(px, pz, dx, dz, b.x0 - R, b.x1 + R, b.z0, b.z1, o) && o.t < best) { best = o.t; bn = o.nx; bz = o.nz; }
    if (rayRect(px, pz, dx, dz, b.x0, b.x1, b.z0 - R, b.z1 + R, o) && o.t < best) { best = o.t; bn = o.nx; bz = o.nz; }
    for (let i = 0; i < 4; i++) if (rayCircle(px, pz, dx, dz, i & 1 ? b.x1 : b.x0, i & 2 ? b.z1 : b.z0, R, o) && o.t < best) { best = o.t; bn = o.nx; bz = o.nz; }
    if (best > 1) return null; _h.t = best; _h.nx = bn; _h.nz = bz; return _h;
  }
  function sweepCircleCircle(px, pz, dx, dz, R, c) {
    const rr = R + c.r, ex = px - c.x, ez = pz - c.z, d2 = ex * ex + ez * ez;
    if (d2 < rr * rr - 1e-9) { const d = Math.sqrt(d2) || 1e-6, nx = d2 > 1e-12 ? ex / d : 1, nz = d2 > 1e-12 ? ez / d : 0; if (dx * nx + dz * nz < 0) { _h.t = 0; _h.nx = nx; _h.nz = nz; return _h; } return null; }
    const o = { t: 0, nx: 0, nz: 0 }; if (!rayCircle(px, pz, dx, dz, c.x, c.z, rr, o)) return null;
    _h.t = o.t; _h.nx = o.nx; _h.nz = o.nz; return _h;
  }

  /* ---------- relevo ---------- */
  function support(world, x, z, y) {
    const g = world.ground(x, z); let s = g; const bx = world.boxes ? world.boxes(x, z) : EMPTY;
    for (const b of bx) { if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue; const top = boxTop(b, g); if (top !== Infinity && top > s && top <= y + CFG.STEP_UP + TOL) s = top; }
    return s;
  }
  function terrainNormal(world, px, pz, dirx, dirz, solid) {       // normal horizontal apontando para longe do lado alto (ou da água funda)
    let gx = 0, gz = 0; const g0 = solid ? 0 : world.ground(px, pz);
    for (const u of DIRS8) { const qx = px + CFG.GRAD_R * u[0], qz = pz + CFG.GRAD_R * u[1], d = solid ? (world.solid(qx, qz) ? 1 : 0) : world.ground(qx, qz) - g0; gx += d * u[0]; gz += d * u[1]; }
    const l = Math.hypot(gx, gz); if (l < 1e-4) return [-dirx, -dirz]; return [-gx / l, -gz / l];
  }
  const _t = { ok: true, y: 0, nx: 0, nz: 0, kind: '' };
  /* uma peça do caminho (x0,z0)->(x1,z1) com os pés em y: caminhável? (degrau / rampa / paredão / água funda) */
  function stepTerrain(world, R, x0, z0, x1, z1, y) {
    const len = Math.hypot(x1 - x0, z1 - z0); _t.ok = true; _t.y = y; if (len < 1e-9) return _t;
    const dx = (x1 - x0) / len, dz = (z1 - z0) / len;
    if (world.solid && world.solid(x1, z1)) { const n = terrainNormal(world, x1, z1, dx, dz, true); _t.ok = false; _t.nx = n[0]; _t.nz = n[1]; _t.kind = 'solid'; return _t; }
    const s1 = support(world, x1, z1, y), rise = s1 - y, fx = x1 + dx * R * CFG.FRONT, fz = z1 + dz * R * CFG.FRONT, gf = world.ground(fx, fz);
    if (gf - y > CFG.STEP_UP + TOL) { const n = terrainNormal(world, fx, fz, dx, dz, false); _t.ok = false; _t.nx = n[0]; _t.nz = n[1]; _t.kind = 'terrain'; return _t; }   // paredão à frente
    if (rise > 1e-3) {
      let ok = rise <= CFG.STEP_UP + TOL;
      if (ok && rise > len * CFG.SLOPE_TAN + 1e-3) { const ahead = world.ground(x1 + dx * CFG.LAND_AHEAD, z1 + dz * CFG.LAND_AHEAD); ok = ahead - s1 <= CFG.LAND_AHEAD * CFG.SLOPE_TAN + 1e-3; }   // degrau: a chegada tem que ser plana
      if (!ok) { const n = terrainNormal(world, x1, z1, dx, dz, false); _t.ok = false; _t.nx = n[0]; _t.nz = n[1]; _t.kind = 'terrain'; return _t; }
      _t.y = s1;
    }
    return _t;
  }

  /* ---------- obstáculos analíticos ---------- */
  const _circ = [];
  function worldCircles(world, x, z, R) { _circ.length = 0; if (world.circles) world.circles(x, z, R, _circ); return _circ; }
  function firstHit(world, b, rx, rz, R) {
    const g = world.ground(b.x, b.z); let best = 2, bn = 0, bz = 0, kind = '';
    const bx = world.boxes ? world.boxes(b.x, b.z) : EMPTY;
    for (const k of bx) { if (!blocks(k, b.y, g)) continue; const h = sweepCircleBox(b.x, b.z, rx, rz, R, k); if (h && h.t < best) { best = h.t; bn = h.nx; bz = h.nz; kind = 'box'; if (best === 0) break; } }
    if (best > 0) for (const c of worldCircles(world, b.x, b.z, R + Math.hypot(rx, rz))) { const h = sweepCircleCircle(b.x, b.z, rx, rz, R, c); if (h && h.t < best) { best = h.t; bn = h.nx; bz = h.nz; kind = c.kind || 'car'; } }
    if (best > 1) return null; _h.t = best; _h.nx = bn; _h.nz = bz; _h.kind = kind; return _h;
  }
  /* sobrepõe algo que barra (na altura b.y)? devolve a normal de saída ou null */
  function overlapAt(world, b, R) {
    const g = world.ground(b.x, b.z), bx = world.boxes ? world.boxes(b.x, b.z) : EMPTY, rr = R - TOL;
    for (const k of bx) { if (!blocks(k, b.y, g)) continue; const cx = clampv(b.x, k.x0, k.x1), cz = clampv(b.z, k.z0, k.z1), ex = b.x - cx, ez = b.z - cz; if (ex * ex + ez * ez < rr * rr) { const d = Math.hypot(ex, ez); return d > 1e-6 ? [ex / d, ez / d] : [0, 1]; } }
    return null;
  }
  /* despenetra por translação mínima (equivale ao pushOut antigo, só que respeitando a faixa vertical) */
  function resolve(world, b) {
    const R = b.r || CFG.RADIUS; let moved = false;
    for (let pass = 0; pass < 3; pass++) {
      let any = false; const g = world.ground(b.x, b.z), bx = world.boxes ? world.boxes(b.x, b.z) : EMPTY;
      for (const k of bx) {
        if (!blocks(k, b.y, g)) continue; const cx = clampv(b.x, k.x0, k.x1), cz = clampv(b.z, k.z0, k.z1), ex = b.x - cx, ez = b.z - cz, d2 = ex * ex + ez * ez;
        if (d2 >= R * R) continue; any = true;
        if (d2 > 1e-6) { const d = Math.sqrt(d2), pen = R - d; b.x += ex / d * pen; b.z += ez / d * pen; }
        else { const l = b.x - k.x0, r = k.x1 - b.x, t = b.z - k.z0, bt = k.z1 - b.z, m = Math.min(l, r, t, bt); if (m === l) b.x = k.x0 - R; else if (m === r) b.x = k.x1 + R; else if (m === t) b.z = k.z0 - R; else b.z = k.z1 + R; }
      }
      for (const c of worldCircles(world, b.x, b.z, R)) { const ex = b.x - c.x, ez = b.z - c.z, d = Math.hypot(ex, ez), rr = R + c.r; if (d < rr && d > 1e-4) { b.x += ex / d * (rr - d); b.z += ez / d * (rr - d); any = true; } }
      if (!any) break; moved = true;
    }
    return moved;
  }

  /* ---------- movimento horizontal: sweep + slide + step-up ---------- */
  function move(world, b, dx, dz, res) {
    res = res || {}; res.dx = 0; res.dz = 0; res.hit = false; res.kind = ''; res.nx = 0; res.nz = 0; res.step = 0; res.iters = 0; (res.contacts || (res.contacts = [])).length = 0;
    const R = b.r || CFG.RADIUS, x00 = b.x, z00 = b.z; let rx = dx, rz = dz, n1x = 0, n1z = 0, haveN = false;
    for (let it = 0; it < CFG.MAX_ITER && rx * rx + rz * rz > 1e-14; it++) {
      res.iters = it + 1; const len = Math.hypot(rx, rz), h = firstHit(world, b, rx, rz, R);
      let tEnd = 1, hk = '', hnx = 0, hnz = 0; if (h) { tEnd = Math.max(0, h.t - CFG.SKIN / len); hk = h.kind; hnx = h.nx; hnz = h.nz; }
      const seg = len * tEnd, np = seg < 1e-9 ? 0 : Math.ceil(seg / CFG.PIECE - 1e-9), sx = b.x, sz = b.z;
      let adv = np ? 0 : tEnd, blockedKind = '', nx = 0, nz = 0, y0 = b.y;
      for (let i = 1; i <= np; i++) {
        const tx = sx + rx * tEnd * i / np, tz = sz + rz * tEnd * i / np, px = b.x, pz = b.z, py = b.y, T = stepTerrain(world, R, px, pz, tx, tz, py);
        if (!T.ok) { blockedKind = T.kind; nx = T.nx; nz = T.nz; break; }
        b.x = tx; b.z = tz; if (T.y > b.y) {
          b.y = T.y; const ov = overlapAt(world, b, R);               // teto: a cabeça cabe na nova altura?
          if (ov) { b.x = px; b.z = pz; b.y = py; blockedKind = 'ceiling'; nx = ov[0]; nz = ov[1]; break; }
          if (T.y - py > res.step) res.step = T.y - py;
        }
        adv = tEnd * i / np;
      }
      let kind = '';
      if (blockedKind) { kind = blockedKind; } else if (h) { kind = hk; nx = hnx; nz = hnz; } else break;
      res.hit = true; res.kind = kind; res.nx = nx; res.nz = nz; res.contacts.push({ kind, nx, nz });
      let ax = rx * (1 - adv), az = rz * (1 - adv); const d = ax * nx + az * nz; if (d < 0) { ax -= d * nx; az -= d * nz; }
      if (haveN && ax * n1x + az * n1z < -1e-9) { ax = 0; az = 0; }  // quina: não volta para a primeira parede
      rx = ax; rz = az; n1x = nx; n1z = nz; haveN = true;
    }
    res.dx = b.x - x00; res.dz = b.z - z00; return res;
  }

  /* ---------- vertical: gravidade exata, step-down, histerese de grounded ---------- */
  function groundedNow(world, b) { const gap = b.y - support(world, b.x, b.z, b.y); return (b.vy || 0) <= 0 && gap <= (b.grounded ? CFG.STEP_DOWN : CFG.GROUND_ENTER); }
  function vertical(world, b, h, res) {
    res = res || {}; const prevG = !!b.grounded, g = support(world, b.x, b.z, b.y), wasG = (b.vy || 0) <= 0 && b.y - g <= (b.grounded ? CFG.STEP_DOWN : CFG.GROUND_ENTER);
    b.y += b.vy * h - 0.5 * CFG.GRAVITY * h * h; b.vy -= CFG.GRAVITY * h;
    let landed = false, landVy = 0;
    if (b.y < g || (wasG && b.vy <= 0 && b.y - g < CFG.STEP_DOWN)) { landVy = b.vy; b.y = g; b.vy = 0; landed = !prevG; }   // landing = tocou o chão vindo do ar (não depende de a que altura a histerese pegou)
    b.grounded = b.y - g <= 1e-6;                                  // grounded só em contato real; a histerese (GROUND_ENTER/STEP_DOWN) fica em groundedNow/wasG
    res.landed = landed; res.landVy = landVy; res.wasGround = wasG; res.support = g; return res;
  }

  /* ---------- adaptador do jogo (collision.js, vehicles.js, npcs.js, car-physics.js). Só roda no navegador/Electron ---------- */
  const gameWorld = {
    ground: (x, z) => carGroundHeight(x, z),
    boxes: (x, z) => nearby(x, z),
    solid: (x, z) => Hq(x, z) < -1.6,                               // água funda: não entra (era Hq(nx,nz) < -1.6)
    circles(x, z, R, out) {
      const reach = R + 6;
      if (typeof cars !== 'undefined') for (const c of cars) { if (Math.abs(c.x - x) > reach + (c.hl || 3) || Math.abs(c.z - z) > reach + (c.hl || 3)) continue; for (const q of carCircles(c)) out.push({ x: q[0], z: q[1], r: c.cr, kind: 'car' }); }
      if (typeof forNear === 'function') forNear(x, z, Math.min(R, 3) + 1, o => { if (!(o.fixed || o.anchored) || o.ph === 'hit' || o.ph === 'dead' || o.ph === 'down') return; out.push({ x: o.x, z: o.z, r: o.r || 0.34, kind: 'char' }); });
    }
  };

  const api = { CFG, move, vertical, groundedNow, resolve, support, sweepCircleBox, sweepCircleCircle, stepTerrain, blocks, gameWorld };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.CharCollide = api;
})(typeof window !== 'undefined' ? window : globalThis);
