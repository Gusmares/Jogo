/* NEON COAST — COLISÃO AUTOMÁTICA POR MALHA (MeshCollider).
   Qualquer modelo 3D colocado no mapa colide com a própria forma: os triângulos (já em coordenadas do mundo) viram colunas de CELL m com os trechos
   sólidos em y, e colunas iguais vizinhas viram uma caixa só {x0,x1,z0,z1,y0,h} (y0/h absolutos, o mesmo formato de collision.js/char-collide.js).
   Assim porta aberta fica aberta, interior é acessível, e piso/degrau/mezanino saem sozinhos (o motor do personagem anda no topo das caixas).
   Núcleo PURO (sem THREE/DOM; `require` em Node: tools/test-mesh-collider.js). */
'use strict';
(function (scope) {
  const CFG = {
    CELL: 0.25,        // lado da coluna (m); a passagem real fica até 1 célula mais estreita de cada lado
    YQ: 0.05,          // quantização da altura (m)
    GAP: 0.5,          // vão vertical menor que isto é fechado (ninguém cabe)
    INDEX: 4,          // lado da célula do índice espacial (m)
    MARGIN: 2          // folga do índice: cobre o raio de quem consulta (personagem 0,5; carro ~1,2; câmera 0,9)
  };

  /* recorta o polígono (lista [x,y,z,...]) pelo semiplano s*(p[a] - v) >= 0 */
  function clip(src, n, dst, a, v, s) {
    let m = 0;
    for (let i = 0; i < n; i++) {
      const p = i * 3, q = ((i + 1) % n) * 3, dp = s * (src[p + a] - v), dq = s * (src[q + a] - v);
      if (dp >= 0) { dst[m * 3] = src[p]; dst[m * 3 + 1] = src[p + 1]; dst[m * 3 + 2] = src[p + 2]; m++; }
      if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) { const t = dp / (dp - dq); for (let k = 0; k < 3; k++) dst[m * 3 + k] = src[p + k] + (src[q + k] - src[p + k]) * t; m++; }
    }
    return m;
  }

  /* tris: array plano [ax,ay,az, bx,by,bz, cx,cy,cz, ...] em metros do mundo. Devolve a lista de caixas. */
  function build(tris, opt) {
    const C = (opt && opt.cell) || CFG.CELL, YQ = CFG.YQ, cols = new Map(), A = new Float64Array(27), B = new Float64Array(27), T = new Float64Array(9), EPS = 1e-6;
    for (let t = 0; t + 8 < tris.length; t += 9) {
      for (let k = 0; k < 9; k++) T[k] = tris[t + k];
      const x0 = Math.min(T[0], T[3], T[6]), x1 = Math.max(T[0], T[3], T[6]), z0 = Math.min(T[2], T[5], T[8]), z1 = Math.max(T[2], T[5], T[8]);
      const i0 = Math.floor(x0 / C), i1 = Math.max(i0, Math.ceil(x1 / C) - 1), j0 = Math.floor(z0 / C), j1 = Math.max(j0, Math.ceil(z1 / C) - 1);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        let n = 3, lo = Infinity, hi = -Infinity;
        if (i0 === i1 && j0 === j1) { lo = Math.min(T[1], T[4], T[7]); hi = Math.max(T[1], T[4], T[7]); }
        else {
          n = clip(T, 3, A, 0, i * C - EPS, 1); n = clip(A, n, B, 0, (i + 1) * C + EPS, -1); n = clip(B, n, A, 2, j * C - EPS, 1); n = clip(A, n, B, 2, (j + 1) * C + EPS, -1);
          for (let q = 0; q < n; q++) { const y = B[q * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
          if (!n) continue;
        }
        const key = i + ',' + j; let l = cols.get(key); if (!l) cols.set(key, l = []);
        l.push([Math.floor(lo / YQ + 1e-6), Math.max(Math.ceil(hi / YQ - 1e-6), Math.floor(lo / YQ + 1e-6) + 1)]);
      }
    }
    /* por coluna: une trechos separados por menos de GAP; agrupa colunas por trecho idêntico */
    const gap = Math.round(CFG.GAP / YQ), layers = new Map();
    for (const [key, l] of cols) {
      l.sort((a, b) => a[0] - b[0]);
      const [i, j] = key.split(',').map(Number); let a = l[0][0], b = l[0][1];
      const put = () => { const k = a + ':' + b; let s = layers.get(k); if (!s) layers.set(k, s = new Set()); s.add(i + ',' + j); };
      for (let n = 1; n < l.length; n++) { if (l[n][0] - b < gap) { if (l[n][1] > b) b = l[n][1]; } else { put(); a = l[n][0]; b = l[n][1]; } }
      put();
    }
    /* retângulos gulosos em cada camada */
    const boxes = [];
    for (const [k, set] of layers) {
      const [a, b] = k.split(':').map(Number);
      const cells = [...set].map(s => s.split(',').map(Number)).sort((p, q) => p[1] - q[1] || p[0] - q[0]);
      for (const [i, j] of cells) {
        if (!set.has(i + ',' + j)) continue;
        let w = 1; while (set.has((i + w) + ',' + j)) w++;
        let d = 1; for (;;) { let ok = true; for (let q = 0; q < w; q++) if (!set.has((i + q) + ',' + (j + d))) { ok = false; break; } if (!ok) break; d++; }
        for (let r = 0; r < d; r++) for (let q = 0; q < w; q++) set.delete((i + q) + ',' + (j + r));
        boxes.push({ x0: i * C, x1: (i + w) * C, z0: j * C, z1: (j + d) * C, y0: a * YQ, h: b * YQ, map: true, malha: true });
      }
    }
    return boxes;
  }

  /* ---------- índice espacial próprio (a grade de 48 m do collision.js ficaria com milhares de caixas por célula) ---------- */
  function createIndex() {
    const grid = new Map(), S = CFG.INDEX, M = CFG.MARGIN;
    const range = (b, fn) => { for (let x = Math.floor((b.x0 - M) / S); x <= Math.floor((b.x1 + M) / S); x++) for (let z = Math.floor((b.z0 - M) / S); z <= Math.floor((b.z1 + M) / S); z++) fn(x + ',' + z); };
    return {
      size: 0,
      add(boxes) { for (const b of boxes) range(b, k => { let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(b); }); this.size += boxes.length; },
      at(x, z) { return grid.get(Math.floor(x / S) + ',' + Math.floor(z / S)); },
      /* maior topo sob (x,z) que não passa de maxY (piso/degrau alcançável), ou -Infinity */
      floorAt(x, z, maxY) { const l = this.at(x, z); let best = -Infinity; if (l) for (const b of l) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.h > best && b.h <= maxY) best = b.h; return best; },
      solidAt(x, y, z) { const l = this.at(x, z); if (l) for (const b of l) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && y >= b.y0 && y <= b.h) return true; return false; },
      /* fração livre (0..1] do segmento a -> b antes de entrar em algo sólido (câmera não atravessa parede) */
      clear(ax, ay, az, bx, by, bz) {
        if (!this.size) return 1;
        const len = Math.hypot(bx - ax, by - ay, bz - az), n = Math.max(1, Math.ceil(len / 0.2));
        for (let i = 1; i <= n; i++) { const t = i / n; if (this.solidAt(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t)) return (i - 1) / n; }
        return 1;
      }
    };
  }

  /* a caixa de malha atravessa o corpo de quem está com os pés em y? (piso, degrau baixo e teto alto não empurram) */
  const barra = (b, y) => b.h > y + 0.45 && b.y0 < y + 1.8;

  /* TERRENO SOB O MODELO: alturas da grade (passo G.cs, origem G.x0/G.z0, G.nx por G.nz quads, diagonal b–c como a malha do terreno) que encostam
     por baixo no modelo sem atravessá-lo. boxes = build(...) ; natural(v) = altura atual do vértice v = iz*(nx+1)+ix. Devolve Map v -> altura nova,
     já com a transição de `margem` m até o relevo natural em volta. */
  function fitTerrain(boxes, G, natural, opt) {
    const folga = (opt && opt.folga) || 0.08, margem = (opt && opt.margem) || 16, W1 = G.nx + 1, under = new Map();
    for (const b of boxes) for (let x = Math.floor(b.x0) + 0.5; x < b.x1; x++) for (let z = Math.floor(b.z0) + 0.5; z < b.z1; z++) { if (x < b.x0 || z < b.z0) continue; const k = x + ',' + z, u = under.get(k); if (u === undefined || b.y0 < u[2]) under.set(k, [x, z, b.y0]); }
    const S = [], h = new Map(), soma = new Map();
    for (const [x, z, y] of under.values()) {
      const fx = (x - G.x0) / G.cs, fz = (z - G.z0) / G.cs; if (fx < 0 || fz < 0 || fx >= G.nx || fz >= G.nz) continue;
      const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, a = iz * W1 + ix;
      const v = tx + tz <= 1 ? [a, a + 1, a + W1] : [a + W1 + 1, a + W1, a + 1], w = tx + tz <= 1 ? [1 - tx - tz, tx, tz] : [tx + tz - 1, 1 - tx, 1 - tz];
      S.push({ v, w, y: y - folga, q: w[0] * w[0] + w[1] * w[1] + w[2] * w[2] });
      for (let k = 0; k < 3; k++) { const s = soma.get(v[k]) || [0, 0]; s[0] += w[k] * (y - folga); s[1] += w[k]; soma.set(v[k], s); }
    }
    if (!S.length) return h;
    for (const [v, s] of soma) h.set(v, s[1] > 1e-9 ? s[0] / s[1] : natural(v));
    const passada = (sobe, desce) => { for (const s of S) { const e = s.w[0] * h.get(s.v[0]) + s.w[1] * h.get(s.v[1]) + s.w[2] * h.get(s.v[2]) - s.y, l = e > 0 ? desce : sobe; if (l) for (let k = 0; k < 3; k++) h.set(s.v[k], h.get(s.v[k]) - l * e * s.w[k] / s.q); } };
    for (let i = 0; i < 80; i++) passada(0.1, 0.4);
    for (let i = 0; i < 20; i++) passada(0, 0.6);                      // por último, só o que ainda atravessa o modelo
    /* transição para o relevo natural */
    const dentro = [...h.keys()].map(v => [v % W1, Math.floor(v / W1), h.get(v) - natural(v)]), r = Math.ceil(margem / G.cs);
    const perto = new Map();
    for (const [ix, iz, d] of dentro) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      const x = ix + a, z = iz + b, v = z * W1 + x; if (x < 1 || z < 1 || x >= G.nx || z >= G.nz || h.has(v)) continue;
      const dist = Math.hypot(a, b) * G.cs; if (dist >= margem) continue; const p = perto.get(v); if (!p || dist < p[0]) perto.set(v, [dist, d]);
    }
    for (const [v, [dist, d]] of perto) { const t = 1 - dist / margem; h.set(v, natural(v) + d * t * t * (3 - 2 * t)); }
    return h;
  }

  const api = { CFG, build, createIndex, barra, fitTerrain };
  if (typeof module === 'object' && module.exports) module.exports = api; else scope.MeshCollider = api;
})(typeof window !== 'undefined' ? window : globalThis);
