/* NEON COAST — margem e mato dos corpos d'água.
   A lâmina, o recorte e o nível ficam no Water Body System (water-bodies.js).
   Roda depois das vias para o mato não nascer no asfalto. */
'use strict';
const InlandWater = (() => {
  if (!SceneRuntime.city || typeof WORLD_HEIGHTFIELD === 'undefined' || !WORLD_HEIGHTFIELD) {
    return { lakes: [], rivers: [], ready: false };
  }
  if (/[?&]noinland=1(?:&|$)/.test(location.search)) return { lakes: [], rivers: [], ready: false };

  const built = (typeof WaterBodies !== 'undefined' && WaterBodies.mount) ? WaterBodies.mount() : { lakes: [], rivers: [], ready: false, stats: {} };
  const lakes = built.lakes || [], rivers = built.rivers || [];

  function naVia(x, z) {
    try { return typeof roadSurfaceAt === 'function' && !!roadSurfaceAt(x, z); } catch (e) { return false; }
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

  const stats = {
    lakes: lakes.length,
    rivers: rivers.length,
    clutter: [],
    roadside: null,
    water: built.stats || null,
    connectivity: built.connectivity || []
  };
  for (const L of lakes) {
    if (!(L.rx > 4)) continue;
    stats.clutter.push({ id: L.id, ...clutterMargem(L) });
  }
  stats.roadside = matoBeiraVia();

  window.INLAND_WATER_STAT = stats;
  return { lakes, rivers, ready: !!built.ready, stats, connectivity: built.connectivity || [] };
})();
