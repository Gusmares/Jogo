/* NEON COAST — Rios e lagos inland na ILHA (heightfield).
   O oceano já cobre o mar (WL). Aqui: bacias escavadas no relevo + lâmina local + margens/clutter.
   Roda depois de placements (vias modulares) para não furar asfalto. */
'use strict';
const InlandWater = (() => {
  if (!SceneRuntime.city || typeof WORLD_HEIGHTFIELD === 'undefined' || !WORLD_HEIGHTFIELD) {
    return { lakes: [], rivers: [], ready: false };
  }
  if (/[?&]noinland=1(?:&|$)/.test(location.search)) return { lakes: [], rivers: [], ready: false };

  /* sítios da Ilha do Vale do Sul — flat perto de Mandirituba / Curitiba (amostrado no heightfield) */
  const LAGOS = [
    { id: 'lago-mandirituba', x: 104, z: 2010, rx: 48, rz: 32, depth: 2.6, name: 'Lago Mandirituba' },
    { id: 'lago-curitiba', x: 344, z: 680, rx: 56, rz: 38, depth: 2.4, name: 'Lago Curitiba' }
  ];
  const RIOS = [
    {
      id: 'rio-mandiri',
      name: 'Córrego Mandiri',
      halfW: 7.5,
      depth: 1.9,
      path: [
        [40, 2088], [55, 2060], [72, 2036], [88, 2020], [104, 2010]
      ]
    }
  ];

  const lakes = [], rivers = [];
  const matLago = (() => {
    const m = (typeof waterMat !== 'undefined' ? waterMat.clone() : new THREE.MeshStandardMaterial({
      color: 0x2a6f84, roughness: 0.22, metalness: 0.06, transparent: true, opacity: 0.9, depthWrite: false
    }));
    m.color.setHex(0x2a7086);
    m.opacity = 0.9;
    m.transparent = true;
    m.depthWrite = false;
    if (m.normalScale) m.normalScale.set(0.42, 0.42);
    m.onBeforeCompile = () => {};
    m.customProgramCacheKey = () => 'inland-lago-v1';
    return m;
  })();
  const matRio = matLago.clone();
  matRio.color.setHex(0x356a5e);
  matRio.customProgramCacheKey = () => 'inland-rio-v1';

  function naVia(x, z) {
    try { return typeof roadSurfaceAt === 'function' && !!roadSurfaceAt(x, z); } catch (e) { return false; }
  }
  function elipse(dx, dz, rx, rz) {
    const u = dx / rx, v = dz / rz;
    return Math.hypot(u, v);
  }
  function carveCell(ix, iz, targetY, weight) {
    if (weight <= 0) return;
    const i = iz * W1 + ix;
    const y = HG[i];
    if (!(y > WL + 0.4)) return;
    const x = X0 + ix * CS, z = Z0 + iz * CS;
    if (naVia(x, z)) return;
    HG[i] = lerp(y, targetY, clamp(weight, 0, 1));
  }
  function bboxAtualizar(x0, z0, x1, z1, acc) {
    acc.x0 = Math.min(acc.x0, x0); acc.z0 = Math.min(acc.z0, z0);
    acc.x1 = Math.max(acc.x1, x1); acc.z1 = Math.max(acc.z1, z1);
  }

  function escavarLago(site) {
    const { x: cx, z: cz, rx, rz, depth } = site;
    const h0 = Hq(cx, cz);
    if (!(h0 > WL + 3)) return null;
    const waterY = h0 - depth * 0.55;
    const bedY = waterY - depth * 0.55;
    const acc = { x0: cx, z0: cz, x1: cx, z1: cz };
    const ix0 = Math.max(1, Math.floor((cx - rx * 1.35 - X0) / CS));
    const ix1 = Math.min(NX - 1, Math.ceil((cx + rx * 1.35 - X0) / CS));
    const iz0 = Math.max(1, Math.floor((cz - rz * 1.35 - Z0) / CS));
    const iz1 = Math.min(NZ - 1, Math.ceil((cz + rz * 1.35 - Z0) / CS));
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const x = X0 + ix * CS, z = Z0 + iz * CS;
      const e = elipse(x - cx, z - cz, rx, rz);
      if (e > 1.32) continue;
      const w = e < 1 ? 1 - e * e : 1 - smooth(1, 1.32, e);
      const target = e < 0.92 ? bedY : lerp(h0, waterY + 0.15, 1 - (e - 0.92) / 0.4);
      carveCell(ix, iz, target, w);
      bboxAtualizar(x, z, x, z, acc);
    }
    if (typeof terrenoAtualizarRegiao === 'function') {
      terrenoAtualizarRegiao(ix0, ix1, iz0, iz1);
    }
    const g = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(g, matLago);
    mesh.scale.set(rx * 0.96, 1, rz * 0.96);
    mesh.position.set(cx, waterY, cz);
    mesh.renderOrder = 1;
    mesh.name = site.id;
    scene.add(mesh);
    const rec = { ...site, waterY, bedY, mesh, h0 };
    lakes.push(rec);
    return rec;
  }

  function escavarRio(rio) {
    const pts = rio.path;
    if (!pts || pts.length < 2) return null;
    const acc = { x0: 1e9, z0: 1e9, x1: -1e9, z1: -1e9 };
    let waterY = 0, nY = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const [x0, z0] = pts[s], [x1, z1] = pts[s + 1];
      const len = Math.hypot(x1 - x0, z1 - z0) || 1;
      const steps = Math.max(4, Math.ceil(len / (CS * 0.55)));
      const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps, cx = lerp(x0, x1, t), cz = lerp(z0, z1, t);
        const h = Hq(cx, cz);
        if (!(h > WL + 2)) continue;
        const localWater = h - rio.depth * 0.5;
        waterY += localWater; nY++;
        const bed = localWater - rio.depth * 0.45;
        const half = rio.halfW;
        const ix0 = Math.max(1, Math.floor((cx - half * 1.5 - X0) / CS));
        const ix1 = Math.min(NX - 1, Math.ceil((cx + half * 1.5 - X0) / CS));
        const iz0 = Math.max(1, Math.floor((cz - half * 1.5 - Z0) / CS));
        const iz1 = Math.min(NZ - 1, Math.ceil((cz + half * 1.5 - Z0) / CS));
        for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
          const x = X0 + ix * CS, z = Z0 + iz * CS;
          const along = (x - cx) * ((x1 - x0) / len) + (z - cz) * ((z1 - z0) / len);
          if (Math.abs(along) > CS * 0.7) continue;
          const lat = (x - cx) * nx + (z - cz) * nz;
          const e = Math.abs(lat) / half;
          if (e > 1.35) continue;
          const w = e < 1 ? 1 - e * e : 1 - smooth(1, 1.35, e);
          carveCell(ix, iz, e < 0.85 ? bed : lerp(h, localWater + 0.1, 0.7), w);
          bboxAtualizar(x, z, x, z, acc);
        }
      }
    }
    if (acc.x0 > acc.x1) return null;
    const ix0 = Math.max(0, Math.floor((acc.x0 - X0) / CS) - 1);
    const ix1 = Math.min(NX, Math.ceil((acc.x1 - X0) / CS) + 1);
    const iz0 = Math.max(0, Math.floor((acc.z0 - Z0) / CS) - 1);
    const iz1 = Math.min(NZ, Math.ceil((acc.z1 - Z0) / CS) + 1);
    if (typeof terrenoAtualizarRegiao === 'function') terrenoAtualizarRegiao(ix0, ix1, iz0, iz1);
    waterY = nY ? waterY / nY : Hq(pts[0][0], pts[0][1]) - 1;
    /* malha em faixa: quads ao longo do path */
    const pos = [], idx = [], half = rio.halfW * 0.9;
    let vi = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const [x0, z0] = pts[s], [x1, z1] = pts[s + 1];
      const len = Math.hypot(x1 - x0, z1 - z0) || 1;
      const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
      const y0 = Math.min(Hq(x0, z0), waterY) + 0.02, y1 = Math.min(Hq(x1, z1), waterY) + 0.02;
      pos.push(x0 + nx * half, y0, z0 + nz * half, x0 - nx * half, y0, z0 - nz * half,
        x1 + nx * half, y1, z1 + nz * half, x1 - nx * half, y1, z1 - nz * half);
      idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
      vi += 4;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, matRio);
    mesh.renderOrder = 1;
    mesh.name = rio.id;
    scene.add(mesh);
    const rec = { ...rio, waterY, mesh };
    rivers.push(rec);
    return rec;
  }

  function clutterMargem(lake) {
    const r = mulberry32((Math.abs(Math.round(lake.x * 17 + lake.z * 31)) >>> 0) || 1);
    const rr = (a, b) => a + (b - a) * r();
    const reedMat = (typeof M !== 'undefined' && M.reed) ? M.reed : cardMat(T.reed, 0.55);
    const padMat = (typeof M !== 'undefined' && M.pad) ? M.pad : new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide });
    const rockMat = (typeof M !== 'undefined' && M.rock) ? M.rock.clone() : new THREE.MeshStandardMaterial({ color: 0x6a655c, roughness: 1, flatShading: true });
    const reeds = new Inst(cardsGeo(1.1, 2.5, 2, 0), reedMat);
    const pads = new Inst(new THREE.CircleGeometry(0.7, 16, 0.3, Math.PI * 2 - 0.55).rotateX(-Math.PI / 2), padMat);
    const rocks = new Inst(new THREE.IcosahedronGeometry(1, 0), rockMat);
    let nReed = 0, nRock = 0, nPad = 0;
    for (let k = 0; k < 240; k++) {
      const a = rr(0, 6.283), e = rr(0.88, 1.2);
      const x = lake.x + Math.cos(a) * lake.rx * e;
      const z = lake.z + Math.sin(a) * lake.rz * e;
      if (naVia(x, z)) continue;
      const h = Hq(x, z);
      if (h < lake.waterY - 0.25 || h > lake.waterY + 1.9) continue;
      if (e < 1.05 && r() < 0.62) {
        const sc = rr(0.85, 1.6), sh = rr(0.75, 1.08);
        reeds.add(x, Math.max(h, lake.waterY) - 0.04, z, sc, sc * rr(0.85, 1.3), sc, rr(0, 6.283), 0, col(sh * 0.95, sh, sh * 0.8));
        nReed++;
      } else if (e > 1.02 && r() < 0.25) {
        const s = rr(0.35, 1.15);
        rocks.add(x, h + s * 0.12, z, s * rr(0.9, 1.3), s * rr(0.55, 0.95), s * rr(0.9, 1.3), rr(0, 6.283), rr(-0.2, 0.2), col(0.45, 0.43, 0.4));
        nRock++;
      }
    }
    for (let k = 0; k < 48; k++) {
      const a = rr(0, 6.283), rad = Math.sqrt(rr(0.04, 0.55));
      const x = lake.x + Math.cos(a) * lake.rx * rad * 0.88;
      const z = lake.z + Math.sin(a) * lake.rz * rad * 0.88;
      const sh = rr(0.75, 1.1);
      pads.add(x, lake.waterY + 0.03, z, rr(0.5, 1.25), 1, rr(0.5, 1.25), rr(0, 6.283), 0, col(0.22 * sh, 0.5 * sh, 0.2 * sh));
      nPad++;
    }
    reeds.build(false, 160);
    pads.build(false, 120);
    rocks.build(true, 180);
    return { nReed, nRock, nPad };
  }

  function matoBeiraVia() {
    /* mato denso na beira das vias-spline do mapa + anel perto do spawn/lagos */
    if (typeof Inst === 'undefined' || typeof cardsGeo === 'undefined') return { n: 0 };
    const grassMat = cardMat(T.grass, 1.15);
    const weedMat = cardMat(T.fern || T.grass, 0.7);
    const bushMat = cardMat(T.leaf, 0.35);
    const grass = new Inst(cardsGeo(1.5, 1.25, 3, 0), grassMat);
    const weeds = new Inst(cardsGeo(1.7, 1.55, 3, 0), weedMat);
    const bushes = new Inst(cardsGeo(2.4, 2.0, 3, 0), bushMat);
    const r = mulberry32(90210);
    const rr = (a, b) => a + (b - a) * r();
    let n = 0;
    function plant(x, z, forceBush) {
      if (n >= 2600 || naVia(x, z)) return;
      const h = Hq(x, z);
      if (!(h > WL + 0.8) || h > 120) return;
      const sh = rr(0.82, 1.12);
      const roll = forceBush || r();
      if (roll < 0.18) {
        const sc = rr(0.9, 1.6);
        bushes.add(x, h - 0.08, z, sc, sc * rr(0.85, 1.25), sc, rr(0, 6.283), 0, col(sh * 0.9, sh, sh * 0.75));
      } else {
        const sc = rr(0.95, 1.9);
        (roll < 0.72 ? grass : weeds).add(x, h - 0.02, z, sc, sc * rr(1.15, 1.85), sc, rr(0, 6.283), 0, col(sh * 0.95, sh, sh * 0.72));
      }
      n++;
    }
    const objs = (MAPDATA && Array.isArray(MAPDATA.objects)) ? MAPDATA.objects : [];
    for (const o of objs) {
      if (!o || o.ref !== 'via-spline' || !o.p || !Array.isArray(o.p.pontos)) continue;
      const pts = o.p.pontos;
      const half = ((o.p.largura || 14) / 2) + (o.p.calcada || 2) + 1.2;
      for (let s = 0; s < pts.length - 1; s++) {
        const a = pts[s], b = pts[s + 1];
        if (!a || !b) continue;
        const x0 = a[0], z0 = a[1], x1 = b[0], z1 = b[1];
        const len = Math.hypot(x1 - x0, z1 - z0) || 1;
        const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        const steps = Math.max(2, Math.ceil(len / 4.5));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps, cx = lerp(x0, x1, t), cz = lerp(z0, z1, t);
          for (const side of [-1, 1]) {
            for (let j = 0; j < 3; j++) {
              const d = half + 0.4 + j * 1.35 + rr(0, 0.7);
              plant(cx + nx * side * d + rr(-0.6, 0.6), cz + nz * side * d + rr(-0.6, 0.6), false);
            }
          }
        }
      }
    }
    /* reforço near field: anéis no spawn e nos lagos (mesmo sem via perto) */
    const hubs = [[(MAPDATA.spawn && MAPDATA.spawn.pos[0]) || -48, (MAPDATA.spawn && MAPDATA.spawn.pos[2]) || 2064, 110]];
    for (const L of lakes) hubs.push([L.x, L.z, Math.max(L.rx, L.rz) + 36]);
    for (const [hx, hz, rad] of hubs) {
      for (let k = 0; k < 700 && n < 2600; k++) {
        const a = rr(0, 6.283), d = 6 + Math.sqrt(r()) * rad;
        plant(hx + Math.cos(a) * d, hz + Math.sin(a) * d, k % 7 === 0);
      }
    }
    grass.build(false, 160);
    weeds.build(false, 160);
    bushes.build(false, 180);
    return { n };
  }

  const stats = { lakes: 0, rivers: 0, clutter: [], roadside: null };
  for (const L of LAGOS) {
    const rec = escavarLago(L);
    if (rec) {
      stats.lakes++;
      stats.clutter.push({ id: L.id, ...clutterMargem(rec) });
    }
  }
  for (const R of RIOS) {
    if (escavarRio(R)) stats.rivers++;
  }
  stats.roadside = matoBeiraVia();

  window.INLAND_WATER_STAT = stats;
  return { lakes, rivers, ready: true, stats };
})();
