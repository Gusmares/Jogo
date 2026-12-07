/* NEON ENGINE — geração procedural de relevo (World Builder). Código puro (sem Three.js/DOM), testável em Node.
   WorldGen.mountain(dx, dz, R, opts) -> altura (m) a somar ao relevo no ponto a (dx,dz) metros do centro, num carimbo de raio R.
   opts: { height 10..600, rough 0..1 (quanto o ruído quebra a forma), seed, kind: 'pico'|'cordilheira'|'colina'|'planalto', angle (graus, cordilheira) }
   O ruído é determinístico por (seed, x, z em coordenadas de mundo): o mesmo carimbo no mesmo lugar sempre dá a mesma montanha. */
'use strict';
const WorldGen = (() => {
  const hash = (ix, iz, seed) => { let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  function noise(x, z, seed) { const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed); return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v; }
  function fbm(x, z, seed, oct) { let s = 0, a = 0.5, f = 1, n = 0; for (let i = 0; i < oct; i++) { s += a * noise(x * f, z * f, seed + i * 17); n += a; f *= 2.03; a *= 0.5; } return s / n; }
  function ridged(x, z, seed, oct) { let s = 0, a = 0.5, f = 1, n = 0, w = 1; for (let i = 0; i < oct; i++) { let r = 1 - Math.abs(noise(x * f, z * f, seed + i * 31) * 2 - 1); r *= r; r *= w; w = Math.min(1, Math.max(0, r * 2)); s += a * r; n += a; f *= 2.1; a *= 0.5; } return s / n; }
  const KINDS = ['pico', 'cordilheira', 'colina', 'planalto'];
  function mountain(dx, dz, R, o) {
    o = o || {}; const d = Math.hypot(dx, dz); if (d >= R) return 0;
    const H = o.height == null ? 80 : o.height, rough = Math.min(1, Math.max(0, o.rough == null ? 0.5 : o.rough)), seed = o.seed | 0, kind = o.kind || 'pico';
    let t = d / R, env;                                        // envelope 1 no centro -> 0 na borda (borda tangente a zero: emenda sem degrau)
    if (kind === 'cordilheira') { const ang = (o.angle || 0) * Math.PI / 180, ca = Math.cos(ang), sa = Math.sin(ang), along = dx * ca + dz * sa, across = -dx * sa + dz * ca;
      const e1 = 1 - Math.min(1, Math.abs(across) / (R * 0.32)), e2 = 1 - Math.min(1, Math.abs(along) / R); env = Math.pow(Math.max(0, e1), 1.4) * (0.55 + 0.45 * Math.max(0, e2)) * Math.max(0, e2) ** 0.35; }
    else if (kind === 'colina') env = 0.5 + 0.5 * Math.cos(Math.PI * t);
    else if (kind === 'planalto') env = Math.min(1, (1 - t) * 3.2) ** 1.2;
    else env = Math.pow(1 - t * t, 1.6) * (1 - t * 0.15);
    const s4 = Math.min(1, (1 - t) * 4), edge = s4 * s4 * (3 - 2 * s4); env *= edge;        // zera suave na borda do carimbo
    const sc = 1 / Math.max(8, R * 0.22), wx = dx, wz = dz;
    const big = ridged(wx * sc, wz * sc, seed, 5), fine = fbm(wx * sc * 4, wz * sc * 4, seed + 99, 3);
    let shape = kind === 'colina' ? 0.75 + 0.5 * fbm(wx * sc, wz * sc, seed, 3) : kind === 'planalto' ? 0.9 + 0.2 * fine : (1 - rough) + rough * (0.35 + 1.1 * big);
    return Math.max(0, H * env * shape + (kind === 'planalto' ? 0 : H * 0.04 * rough * (fine - 0.5) * 2 * env));
  }
  return { mountain, noise, fbm, ridged, KINDS };
})();
if (typeof module !== 'undefined') module.exports = WorldGen;
