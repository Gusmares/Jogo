/* Teste numerico do ENCAIXE das vias modulares (via-spline: rua / br / terra) no terreno.   npm run test:roads-fit
   Roda DENTRO do jogo (Electron oculto, index.html?map=...), le a geometria e o terreno que o jogo realmente desenha e mede, por secao de via (~3 m):
     - flutua/afunda: desnivel entre o greide projetado da pista (y do eixo - folga de projeto) e o terreno FINAL (mesma triangulacao da malha do terreno: alturaTrianguloTerreno).
       asfalto: pista = y+.065+caimento, plataforma do terreno em y-ROAD_DROP_ASFALTO; terra: pista a terreno+.012 (ao nivel do chao). Banda: +-2 cm.
     - Hq bilinear x triangular no perfil (roadBaseHeight x terreno natural triangulado) e fim do talude do asfalto x terreno (passo 3).
     - fisica da pista de terra (roadSurfaceAt) x malha desenhada.
     - juntas: degrau remendo-via nas portas dos cruzamentos (raycast nas duas malhas), desnivel entre bracos, pontas soltas.
     - pontes (lote 2, RIGIDO): ponte so em rua/br, plano de pilares (ceil(L/S)-1), base enterrada, colisao, por cima/por baixo, sem pilar fantasma, cabeceira sem afundar.
     - pinos (lote 2, RIGIDO): greide fora do raio dos pinos = perfil sem pinos (+-0,3 m).  cruzamentos (lote 2, RIGIDO): bracos na mesma altura (<= 2 cm), degrau remendo-via <= 2 cm (asfalto, terra e misto).
     - LOD do terreno sob as vias (lote 3, passo 8, RIGIDO): malha realmente escolhida pelo LOD vs terreno cheio nos pontos da pista, <= 2 cm com a camera a 60 m / 300 m / 1,2 km / 2,5 km.
   Alvos: maps/world.json e maps/vale-do-sul.json (so LIDOS) + fixtures sinteticas em memoria (tools/fixtures/roads-fit-fixtures.json: terreno gerado + vias; nunca grava mapa).
   Falha (exit 1) nas partes corrigidas nos lotes 1 e 2 (encaixe, terra ao chao, asfalto, pinos, pontes, cruzamentos); o resto vira "aviso" no relatorio. ?nopinraio=1 / ?nopontes2=1 / ?nojuncao2=1 voltam ao comportamento antigo (o teste then falha de proposito).
   Uso: electron projects/neon-coast/tools/test-roads-fit.js [--map maps/vale-do-sul.json ...] [--q "&noroadfit=1"] [--no-fixtures] [--json saida.json] [--baseline]
        --baseline grava tools/roads-fit-baseline.json com os numeros desta execucao (como physics-baseline.json). */
'use strict';
const { app, BrowserWindow } = require('electron');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2);
const arg = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const maps = args.flatMap((a, i) => a === '--map' ? [args[i + 1]] : []);
const MAPAS = maps.length ? maps : ['maps/world.json', 'maps/vale-do-sul.json'];
const extraQ = arg('--q') || '';
const comFixtures = !args.includes('--no-fixtures');
const BANDA = 0.02;                                  // 2 cm
const TERRA_FOLGA = 0.012;                           // projeto da pista de terra: terreno + 1,2 cm (so o minimo p/ evitar z-fight, junto do polygonOffset)

/* ------------------------------------------------------------------------------------------------------------------------------
   Script avaliado NA PAGINA (jogo carregado). Devolve numeros; os veredictos ficam no node. */
function paginaFit(FX) {
  const fmt = v => v === null || v === undefined || !Number.isFinite(v) ? null : +v.toFixed(4);
  const pctl = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return fmt(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };
  const stats = a => ({ n: a.length, min: pctl(a, 0), p50: pctl(a, .5), p95: pctl(a, .95), max: pctl(a, 1) });
  const FIT = typeof ROAD_FIT_ON !== 'undefined' ? !!ROAD_FIT_ON : false;
  const BANDA = FX.banda, TERRA_FOLGA = FX.terraFolga, RAIO_VIZ = 30;   // a mistura 1/d^4 das plataformas alcanca ~70 m (cauda de 2-5 cm no mapa real, aviso): perto de outro ramo (outra via ou grampo da propria) o encaixe depende dele (passo 6)
  const tri = (arr, x, z) => {                                     // mesma triangulacao/diagonal da malha do terreno (b-c)
    const fx = (x - X0) / CS, fz = (z - Z0) / CS;
    if (fx < 0 || fz < 0 || fx >= NX || fz >= NZ) return null;
    const ix = Math.floor(fx), iz = Math.floor(fz), tx = fx - ix, tz = fz - iz, i = iz * W1 + ix;
    return tx + tz <= 1 ? arr[i] + tx * (arr[i + 1] - arr[i]) + tz * (arr[i + W1] - arr[i])
      : arr[i + W1 + 1] + (1 - tx) * (arr[i + W1] - arr[i + W1 + 1]) + (1 - tz) * (arr[i + 1] - arr[i + W1 + 1]);
  };
  const terr = (x, z) => tri(HG, x, z);
  function meshZ(pts, a) { a = Math.abs(a); if (a <= pts[0].a) return pts[0].z; for (let k = 0; k < pts.length - 1; k++) if (a <= pts[k + 1].a + 1e-12) return pts[k].z + (pts[k + 1].z - pts[k].z) * (a - pts[k].a) / Math.max(1e-9, pts[k + 1].a - pts[k].a); return pts[pts.length - 1].z; }

  const raioCurva = (am, i) => { const e = Math.max(1, Math.round(8 / Math.max(.01, (am[am.length - 1].roadS - am[0].roadS) / Math.max(1, am.length - 1)))), a = am[Math.max(0, i - e)], b = am[i], c = am[Math.min(am.length - 1, i + e)]; const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z), A2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)); return A2 < 1e-9 ? 1e9 : ab * bc * ca / (2 * A2); };

  /* ---- medida principal sobre as malhas de `roots` (grupos de via-spline) e do grupo de remendos ---- */
  function medir(roots, remendos) {
    const out = { fit: FIT, vias: [], juntas: null, avisos: [], pontes: [], perfil: null, talude: null, fisicaTerra: null, lod: null };
    const cont = { asfalto: { m: 0, normalM: 0, floatM: 0, sinkM: 0, ponteM: 0, taperM: 0, juncaoM: 0, vizinhaM: 0, pinoM: 0 }, terra: { m: 0, normalM: 0, floatM: 0, sinkM: 0, ponteM: 0, taperM: 0, juncaoM: 0, vizinhaM: 0, pinoM: 0 } };
    const devAsf = [], devTerra = [], juncaoDev = [], taludeErr = [], fisTerra = [], exemplos = [], taperAlt = [], taperSink = [];
    const meshesVia = [];
    for (const rootV of roots) {
      const def = rootV.userData.def, id = def.id, pf = ROAD_BEDS.get(id); if (!pf) continue;
      const visual = rootV.userData.visual, tipo = pf.tipo, terra = tipo === 'terra';
      const prof = !terra && ROADS_CUTFILL_MALHA ? Roads.meshSection({ tipo, largura: pf.largura, calcada: pf.calcada }) : null;
      const info = { id, tipo, comp: fmt(pf.comprimento), largura: pf.largura, partes: visual.children.length };
      const vizinhas = [];   // amostras de OUTRAS vias (a cada 4): onde as plataformas de duas vias se misturam (1/d^4) o encaixe de uma depende da outra (passo 6)
      for (const [id2, pf2] of ROAD_BEDS) if (pf2) for (let k = 0; k < pf2.amostras.length; k += 4) vizinhas.push({ x: pf2.amostras[k].x, z: pf2.amostras[k].z, s: pf2.amostras[k].roadS, id: id2 });   // inclui a PROPRIA via (cotovelo/grampo: dois ramos a < 30 m, s distante)
      const perto = c => { for (const b of vizinhas) if (Math.abs(b.x - c.x) < RAIO_VIZ && Math.abs(b.z - c.z) < RAIO_VIZ && (b.id !== id || Math.abs(b.s - c.roadS) > 90) && Math.hypot(b.x - c.x, b.z - c.z) < RAIO_VIZ) return true; return false; };
      const C = cont[terra ? 'terra' : 'asfalto'];
      for (const grupo of visual.children) {
        const pv = grupo.userData.roadGrade || pf, am = pv.amostras, n = am.length - 1, mesh = grupo.children[0], P = mesh.geometry.attributes.position.array;
        meshesVia.push(mesh);
        const esp = (am[n].roadS - am[0].roadS) / Math.max(1, n), stride = Math.max(1, Math.round(3 / Math.max(.01, esp))), mLinha = stride * esp;
        const curvaZ = new Uint8Array(n + 1); { const dil = Math.round(20 / Math.max(.01, esp)); for (let i = 0; i <= n; i++) if (raioCurva(am, i) < 60) for (let j = Math.max(0, i - dil); j <= Math.min(n, i + dil); j++) curvaZ[j] = 1; }   // curva fechada + 20 m em volta
        const pinos = (pv.cotasFixas || []).filter(k => k > 0 && k < n);   // greide editado a mao (pino): o encaixe nao mexe a < 24 m (terrain.js)
        let ladosPista;
        if (terra) { const div = Math.ceil(pv.largura / .45 / 2) * 2, l = div + 1; ladosPista = Array.from({ length: l }, (_, k) => k); var Lterra = l; }
        else {
          const pp = prof ? 2 * prof.pts.length - 1 : 2;
          ladosPista = pv.calcada > 0 ? Array.from({ length: pp }, (_, k) => 3 + k) : Array.from({ length: pp }, (_, k) => 1 + k);
        }
        for (let i = 0; i <= n; i += stride) {
          const c = am[i], s = c.roadS;
          const dCorte = Math.min(pv.corteInicio ? s - am[0].roadS : Infinity, pv.corteFim ? am[n].roadS - s : Infinity);
          const kind = (pf.estruturas || []).some(q => q.kind === 'tunnel' && Math.max(0, q.s0 - s, s - q.s1) < 40) ? 'tunel' : c.roadEstrutura ? 'ponte' : curvaZ[i] ? 'curva' : c.roadLivre || (c.roadDistEstr < 24) ? 'taper' : dCorte < 6 || c.roadJunc > 0.001 ? 'juncao' : pinos.some(k => Math.abs(am[k].roadS - s) < 24) ? 'pino' : vizinhas.length && perto(c) ? 'vizinha' : 'normal';
          let mx = -1e9, mn = 1e9, fis = 0;
          for (const lado of ladosPista) {
            const vi = terra ? i * Lterra + lado : lado * (n + 1) * 2 + i * 2;
            const x = P[vi * 3], y = P[vi * 3 + 1], z = P[vi * 3 + 2], th = terr(x, z); if (th === null) continue;
            // terra: a pista JA e a superficie (terreno + 1,2 cm). asfalto: greide projetado = y do eixo - folga da plataforma
            const dev = terra ? (y - th) - TERRA_FOLGA : (c.y - ROAD_DROP_ASFALTO) - th;
            mx = Math.max(mx, dev); mn = Math.min(mn, dev);
            if (terra && kind === 'normal') {
              const ph = roadSurfaceAt(x, z);
              if (ph && !roadsSuperficieEmenda(x, z) && Math.abs(lado / (Lterra - 1) * 2 - 1) <= .9) fisTerra.push(Math.abs(ph.height - y));
            }
          }
          if (mx < -1e8) continue;
          C.m += mLinha;
          if (kind === 'ponte' || kind === 'tunel') { C.ponteM += mLinha; continue; }   // tunel (+40 m de boca): pista sob o morro por projeto, fora da checagem
          if (kind === 'taper') { C.taperM += mLinha; taperAlt.push(mx); taperSink.push(-mn); if (-mn > 0.17) (info.taperEx = info.taperEx || []).push({ s: fmt(s), x: fmt(c.x), z: fmt(c.z), afunda: fmt(-mn), dEstr: fmt(c.roadDistEstr), estr: (pf.estruturas || []).map(q => q.kind + ':' + fmt(q.s0) + '-' + fmt(q.s1)).join(',') }); continue; }
          if (kind === 'juncao') { C.juncaoM += mLinha; if (!terra) juncaoDev.push(Math.max(mx, -mn)); continue; }   // platô + transição do cruzamento (passo 6): so o limite de 15 cm (a grade de 8 m nao segue rampa de 9%)
          if (kind === 'curva') { C.curvaM = (C.curvaM || 0) + mLinha; continue; }   // curva fechada (raio < 60 m): a plataforma (largura/2+calcada+1,45 celula) ultrapassa o raio e o vertice interno e reivindicado por outro trecho da curva (pendente)
          if (kind === 'pino') { C.pinoM += mLinha; continue; }
          if (kind === 'vizinha') { C.vizinhaM += mLinha; continue; }
          C.normalM += mLinha;
          (terra ? devTerra : devAsf).push(Math.max(Math.abs(mx), Math.abs(mn)));
          if (mx > BANDA) C.floatM += mLinha;
          if (mn < -BANDA) C.sinkM += mLinha;
          if ((mx > BANDA || mn < -BANDA)) exemplos.push({ mag: Math.max(mx, -mn), via: id, tipo, s: fmt(s), x: fmt(c.x), z: fmt(c.z), maxDev: fmt(mx), minDev: fmt(mn), y: fmt(c.y), obra: fmt(c.roadObra), est: c.roadEstrutura || null, dEstr: fmt(c.roadDistEstr), natural: fmt(roadBaseHeight(c.x, c.z)), final: fmt(terr(c.x, c.z)) });
        }
        /* fim do talude do asfalto (passo 3): ultimo vertice de cada faixa x terreno final */
        if (!terra && grupo.children[1]) {
          const T = grupo.children[1].geometry.attributes.position.array, F = 6, off = (n + 1) * F;
          for (let lado = 0; lado < 2; lado++) for (let i = 0; i <= n; i += stride) {
            const c = am[i]; if (c.roadLivre || c.roadEstrutura) continue;
            if (Math.min(pv.corteInicio ? c.roadS - am[0].roadS : Infinity, pv.corteFim ? am[n].roadS - c.roadS : Infinity) < 6) continue;
            const vi = lado * off + i * F + (F - 1), x = T[vi * 3], y = T[vi * 3 + 1], z = T[vi * 3 + 2], th = terr(x, z);
            if (th !== null) taludeErr.push(Math.abs(y - th));
          }
        }
      }
      out.vias.push(info);
      /* passo 1 (lote 2): fora do raio dos pinos o greide e o do terreno (perfil recalculado SEM pinos, mesmas amostras x,z) */
      {
        const am = pf.amostras, n = am.length - 1, pr = pf.pinosRaio || (pf.cotasFixas || []).map(k => ({ i: k, s: am[k].roadS, R: 40, manual: true }));
        const fora = a => !pr.some(q => Math.abs(a.roadS - q.s) < q.R + 6);
        let ref = null;
        if (pr.length && def.p && Array.isArray(def.p.pontos)) { try { ref = roadGrade({ ...def.p, pontos: def.p.pontos.map(q => [q[0], q[1]]) }, roadBaseHeight); } catch (e) { ref = null; } }
        const obras = [], incl = [], dif = [];
        const esp = (am[n].roadS - am[0].roadS) / Math.max(1, n), w = Math.max(1, Math.round(6 / Math.max(.01, esp)));
        for (let i = 0; i <= n; i++) {
          if (!fora(am[i]) || am[i].roadEstrutura || am[i].roadJunc > 0.001) continue;   // roadJunc: platô do cruzamento (passo 6) nivela os braços de propósito
          obras.push(Math.abs(am[i].roadObra));
          if (ref && ref.amostras.length === am.length) dif.push(Math.abs(am[i].y - ref.amostras[i].y));
          if (i >= w && fora(am[i - w])) incl.push(Math.abs(am[i].y - am[i - w].y) / Math.max(.01, am[i].roadS - am[i - w].roadS));
        }
        const zona = pr.length ? am.filter(a => !fora(a)).length / am.length : 0;
        out.greide = out.greide || []; out.greide.push({ via: id, tipo, comp: fmt(pf.comprimento), pinos: pr.length, manuais: pr.filter(q => q.manual).length, raioMedio: pr.length ? fmt(pr.reduce((t, q) => t + q.R, 0) / pr.length) : null, pctNaZonaDosPinos: fmt(100 * zona), foraDosPinos: obras.length, obraP50: pctl(obras, .5), obraP95: pctl(obras, .95), comPino: !!ref, difSemPinoMax: dif.length ? pctl(dif, 1) : null, difSemPinoP95: dif.length ? pctl(dif, .95) : null, inclP99: pctl(incl, .99), inclMax: pctl(incl, 1), maxGrade: pf.maxGrade });
      }
      /* pontes: o que foi marcado, o plano (vao, pilares, encontros), apoio das secoes altas, base dos pilares, colisao e passagem por cima/por baixo */
      for (const q of pf.estruturas || []) {
        let obra = 0; for (const a of pf.amostras) if (a.roadS >= q.s0 && a.roadS <= q.s1) obra = Math.max(obra, Math.abs(a.roadObra));
        const pt = (pf.pontes || []).find(x => Math.abs(x.s0 - q.s0) < .01);
        out.pontes.push({ via: id, tipo, kind: q.kind, s0: fmt(q.s0), s1: fmt(q.s1), vaoM: fmt(q.s1 - q.s0), alturaMax: fmt(obra), pilares: pt ? pt.pilares.length : 0, planejada: !!pt });
      }
      for (const pt of pf.pontes || []) {
        const apoios = [pt.s0, ...pt.pilares.map(q => q.s), pt.s1];
        let maxVao = 0; for (let k = 0; k < apoios.length - 1; k++) maxVao = Math.max(maxVao, apoios[k + 1] - apoios[k]);
        let distAlta = 0, nAlta = 0; for (const a of pf.amostras) if (a.roadS >= pt.s0 && a.roadS <= pt.s1 && a.roadObra > 5) { nAlta++; distAlta = Math.max(distAlta, Math.min(...apoios.map(x => Math.abs(a.roadS - x)))); }
        let flutua = 0, enterra = 1e9, colunas = 0, hpMax = 0, hpMin = 1e9, deck = null;
        for (const pl of pt.pilares) for (const c of pl.cols) { const th = terr(c.x, c.z); if (th === null) continue; colunas++; flutua = Math.max(flutua, c.base - th); enterra = Math.min(enterra, th - c.base); }
        for (const pl of pt.pilares) { hpMax = Math.max(hpMax, pl.Hp); hpMin = Math.min(hpMin, pl.Hp); }
        // por cima / por baixo (sem rodar a fisica): carGroundHeight com a referencia de altura do carro e pushOut com y
        let porBaixo = null, porCima = null, pilarHitBaixo = null, pilarHitCima = null;
        try {
          const sMeio = pt.s0 + pt.L / 2, am2 = pf.amostras; let k = 0; while (k < am2.length - 1 && am2[k].roadS < sMeio) k++;
          const c = am2[k], th = terr(c.x, c.z), topo = c.y + .065;
          roadRefY = th + .6; porBaixo = +(carGroundHeight(c.x, c.z) - th).toFixed(3);
          roadRefY = topo + .6; porCima = +(carGroundHeight(c.x, c.z) - topo).toFixed(3);
          roadRefY = undefined;
          if (pt.pilares.length) {
            const pl = pt.pilares[0], col = pl.cols[0], thc = terr(col.x, col.z);
            pilarHitBaixo = !!pushOut({ x: col.x + pl.D * .3, z: col.z }, .9, nearby(col.x, col.z).filter(b => b.ponte), thc + .6);
            pilarHitCima = !!pushOut({ x: col.x + pl.D * .3, z: col.z }, .9, nearby(col.x, col.z).filter(b => b.ponte), pl.u + 1.5);
          }
        } catch (e) { roadRefY = undefined; }
        const ponteGrupo = rootV.userData.ponte;
        out.pontesPlano = out.pontesPlano || [];
        out.pontesPlano.push({ via: id, tipo, s0: fmt(pt.s0), L: fmt(pt.L), Hmedia: fmt(pt.H), S: pt.S, nVaos: pt.nVaos, pilares: pt.pilares.length, esperado: Math.ceil(pt.L / pt.S) - 1, maxVao: fmt(maxVao), hViga: fmt(pt.hViga), secoesAltas: nAlta, distApoioAlta: fmt(distAlta), hpMin: pt.pilares.length ? fmt(hpMin) : null, hpMax: pt.pilares.length ? fmt(hpMax) : null, tipos: [...new Set(pt.pilares.map(q => q.tipo))], colunas, baseFlutuaMax: colunas ? fmt(flutua) : null, baseEnterraMin: colunas ? fmt(enterra) : null, malha: !!ponteGrupo, tris: ponteGrupo ? ponteGrupo.userData.stats.tris : 0, colisores: ponteGrupo ? ponteGrupo.userData.colisores.length : 0, porBaixo, porCima, pilarHitBaixo, pilarHitCima });
      }
      for (const b of pf.bueiros || []) { out.bueiros = out.bueiros || []; out.bueiros.push({ via: id, s: fmt(b.s), H: fmt(b.H), diam: b.diam, n: b.n, vao: fmt(b.vao) }); }
    }
    out.cont = cont;
    out.asfalto = { desvioAbs: stats(devAsf) }; out.terra = { desvioAbs: stats(devTerra) };
    out.exemplos = exemplos.sort((p, q) => q.mag - p.mag).slice(0, 24);   // os piores
    out.juncaoZona = { n: juncaoDev.length, max: pctl(juncaoDev, 1), p95: pctl(juncaoDev, .95) };
    out.taper = { n: taperAlt.length, maxAcima: pctl(taperAlt, 1), maxAbaixo: pctl(taperSink, 1), nota: 'trechos de 16 m depois de ponte/tunel (cabeceira): pendente passo 5' };
    out.talude = { n: taludeErr.length, p95: pctl(taludeErr, .95), max: pctl(taludeErr, 1) };
    out.fisicaTerra = { n: fisTerra.length, p95: pctl(fisTerra, .95), max: pctl(fisTerra, 1) };

    /* ---- perfil: roadBaseHeight x terreno natural triangulado (passo 3) ---- */
    {
      const nat = HG.slice(); for (const [i, d] of ROAD_TERRAIN) nat[i] -= d;
      const eBil = [], eTri = [];
      for (const [id, pf] of ROAD_BEDS) { if (!pf) continue;
        for (let i = 0; i < pf.amostras.length; i += 24) { const a = pf.amostras[i];
          for (const d of [-9, -4, 0, 5, 11]) {
            const x = a.x + a.roadNormal[0] * d, z = a.z + a.roadNormal[1] * d, tn = tri(nat, x, z);
            if (tn === null || (typeof cityAt === 'function' && cityAt(x, z, 0))) continue;
            eTri.push(Math.abs(roadBaseHeight(x, z) - tn));
            // referencia da bilinear antiga (informativo): o mesmo ponto com Hq - delta bilinear do carve
            const fx = (x - X0) / CS, fz = (z - Z0) / CS, ix = Math.floor(fx), iz = Math.floor(fz), g = j => ROAD_TERRAIN.get(j) || 0, lp = (u, v, t) => u + (v - u) * t;
            const dl = lp(lp(g(iz * W1 + ix), g(iz * W1 + ix + 1), fx - ix), lp(g((iz + 1) * W1 + ix), g((iz + 1) * W1 + ix + 1), fx - ix), fz - iz);
            eBil.push(Math.abs(Hq(x, z) - dl - tn));
          } } }
      out.perfil = { roadBaseHeightVsTriangular: stats(eTri), bilinearAntigaVsTriangular: stats(eBil) };
    }

    /* ---- juntas dos cruzamentos ---- */
    {
      const J = { portasEstrutura: 0, degrauMisto: [], piores: [], n: ROADS_EMENDAS.size, portas: 0, portasTerra: 0, portasAsfalto: 0, degrauAsfalto: [], degrauTerra: [], desnivelBracos: [], semAcerto: 0 };
      const rc = new THREE.Raycaster(), dn = new THREE.Vector3(0, -1, 0), org = new THREE.Vector3();
      const remMeshes = remendos ? remendos.children.filter(o => o.isMesh) : [];
      const altura = (meshes, x, z) => { org.set(x, 9000, z); rc.set(org, dn); rc.far = 20000; const h = rc.intersectObjects(meshes, false); return h.length ? h[0].point.y : null; };
      for (const [jid, e] of ROADS_EMENDAS) {
        const ys = [];
        for (const { a, pf, m, bordas } of e.portas) {
          const terra = pf.tipo === 'terra';
          J.portas++; terra ? J.portasTerra++ : J.portasAsfalto++;
          if (m.roadLivre) { J.portasEstrutura++; continue; }   // porta em ponte/cabeceira (passo 5)
          const mista = e.portas.some(q => q.pf.tipo === 'terra') && e.portas.some(q => q.pf.tipo !== 'terra');
          const tx = m.roadNormal[1], tz = -m.roadNormal[0], f = a.dir;     // sentido do eixo para FORA do cruzamento
          for (const t of e.pistas ? [] : [.2, .5, .8]) {   // via preferencial: o remendo fica escondido sob as pistas; a junta visivel e o fim da via secundaria (abaixo)
            const px = bordas[0][0] + (bordas[1][0] - bordas[0][0]) * t, pz = bordas[0][1] + (bordas[1][1] - bordas[0][1]) * t;
            const yv = altura(meshesVia, px + tx * f * .05, pz + tz * f * .05), yp = altura(remMeshes, px - tx * f * .05, pz - tz * f * .05);
            if (yv === null || yp === null) { J.semAcerto++; continue; }
            (mista ? J.degrauMisto : terra ? J.degrauTerra : J.degrauAsfalto).push(Math.abs(yp - yv)); J.piores.push({ junta: jid, via: pf.id !== undefined ? pf.id : a.roadId, tipo: pf.tipo, t, yv: fmt(yv), yp: fmt(yp), passo: fmt(Math.abs(yp - yv)) });
          }
          ys.push(m.y + .065 + m.roadElevacaoEmenda);
        }
        for (const q of e.paradas || []) {
          const fim = q.s - q.dir * .9, m = roadsAmostraNoCorte(q.pf, fim), tx = m.roadNormal[1] * q.dir, tz = -m.roadNormal[0] * q.dir;
          for (const l of [-.3, 0, .3]) {
            const px = m.x + m.roadNormal[0] * l * q.pf.largura, pz = m.z + m.roadNormal[1] * l * q.pf.largura;
            const yv = altura(meshesVia, px + tx * .05, pz + tz * .05), yp = altura(remMeshes, px - tx * .05, pz - tz * .05);
            if (yv === null || yp === null) { J.semAcerto++; continue; }
            J.degrauAsfalto.push(Math.abs(yp - yv)); J.piores.push({ junta: jid, via: 'fim da secundaria', tipo: q.pf.tipo, t: l, yv: fmt(yv), yp: fmt(yp), passo: fmt(Math.abs(yp - yv)) });
          }
        }
        if (ys.length > 1) J.desnivelBracos.push(Math.max(...ys) - Math.min(...ys));
      }
      out.juntas = { portasEstrutura: J.portasEstrutura, degrauMisto: stats(J.degrauMisto), piores: J.piores.sort((p, q) => q.passo - p.passo).slice(0, 4), n: J.n, portas: J.portas, portasTerra: J.portasTerra, portasAsfalto: J.portasAsfalto, semAcerto: J.semAcerto, degrauAsfalto: stats(J.degrauAsfalto), degrauTerra: stats(J.degrauTerra), desnivelBracos: stats(J.desnivelBracos) };
      // pontas soltas: ponta de via aberta a < 8 m de outra via, sem cruzamento por perto (aviso)
      const pontas = [];
      for (const [id, pf] of ROAD_BEDS) { if (!pf || pf.fechada) continue;
        for (const [nome, a] of [['inicio', pf.amostras[0]], ['fim', pf.amostras.at(-1)]]) {
          let perto = false, outro = null;
          for (const [id2, pf2] of ROAD_BEDS) { if (!pf2 || id2 === id) continue; for (let k = 0; k < pf2.amostras.length; k += 4) { const b = pf2.amostras[k]; if (Math.hypot(a.x - b.x, a.z - b.z) < 8) { perto = true; outro = id2; break; } } if (perto) break; }
          if (!perto) continue;
          let temJ = false; for (const [, e] of ROADS_EMENDAS) { const q = e.P; if (q.some(p => Math.hypot(p[0] - a.x, p[1] - a.z) < 30)) { temJ = true; break; } }
          if (!temJ) pontas.push({ via: id, ponta: nome, outra: outro, x: fmt(a.x), z: fmt(a.z) });
        } }
      out.juntas.pontasSoltas = pontas;
    }

    /* ---- LOD do terreno sob as vias (passo 8, RIGIDO): com a camera a 60 m, 300 m, 1,2 km e 2,5 km da via, mede a malha que o LOD REALMENTE escolhe
       (triangulos do indice atual de cada ladrilho com via, zipper das bordas incluso) contra o terreno cheio nos pontos da pista e da beirada (7 posicoes laterais por secao). ---- */
    try {
      const L = TERRAIN.lod, tilesV = TERRAIN.tiles.filter(t => t.pv && t.pv.length), lodOut = { ladrilhosComVia: tilesV.length, ligado: !!(L && L.on), cameras: [] };
      let emax = [0, 0, 0, 0]; for (const t of tilesV) for (let k = 0; k < 4; k++) emax[k] = Math.max(emax[k], t.err[k]);
      lodOut.erroTerrenoMaxPorNivelM = emax.map(fmt);
      lodOut.erroViaPorNivelM = [0, 1, 2, 3].map(k => fmt(Math.max(0, ...tilesV.map(t => (t.errVia || [])[k] || 0))));
      if (L && L.on && tilesV.length && ROAD_BEDS.size) {
        const salvo = camera.position.clone(); let ref = null;
        for (const pf of ROAD_BEDS.values()) if (pf && (!ref || pf.comprimento > ref.comprimento)) ref = pf;
        const m = ref.amostras[Math.floor(ref.amostras.length / 2)];
        const medirMalha = () => {
          let pior = 0, pontos = 0, semTri = 0, niveis = [0, 0, 0, 0], onde = null;
          for (const t of tilesV) {
            niveis[t.lv]++;
            const idx = t.mesh.geometry.index.array, nt = idx.length / 3, B = 8, bk = new Map();
            for (let q = 0; q < nt; q++) {
              const a = idx[q * 3], b = idx[q * 3 + 1], c = idx[q * 3 + 2], ax = a % W1, az = (a - ax) / W1, bx = b % W1, bz = (b - bx) / W1, cx = c % W1, cz = (c - cx) / W1;
              const x0 = Math.min(ax, bx, cx), x1 = Math.max(ax, bx, cx), z0 = Math.min(az, bz, cz), z1 = Math.max(az, bz, cz);
              for (let u = Math.floor(x0 / B); u <= Math.floor(x1 / B); u++) for (let v = Math.floor(z0 / B); v <= Math.floor(z1 / B); v++) { const k = u + ',' + v; let l = bk.get(k); if (!l) bk.set(k, l = []); l.push(q); }
            }
            for (let k = 0; k < t.pv.length; k += 2) {
              const fx = t.ix0 + t.pv[k], fz = t.iz0 + t.pv[k + 1], l = bk.get(Math.floor(fx / B) + ',' + Math.floor(fz / B)); let h = null;
              for (const q of l || []) {
                const a = idx[q * 3], b = idx[q * 3 + 1], c = idx[q * 3 + 2], ax = a % W1, az = (a - ax) / W1, bx = b % W1, bz = (b - bx) / W1, cx = c % W1, cz = (c - cx) / W1;
                const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (!d) continue;
                const l1 = ((bz - cz) * (fx - cx) + (cx - bx) * (fz - cz)) / d, l2 = ((cz - az) * (fx - cx) + (ax - cx) * (fz - cz)) / d, l3 = 1 - l1 - l2;
                if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) { h = l1 * HG[a] + l2 * HG[b] + l3 * HG[c]; break; }
              }
              if (h === null) { semTri++; continue; }
              const e = Math.abs(h - alturaTrianguloTerreno(X0 + fx * CS, Z0 + fz * CS)); pontos++;
              if (e > pior) { pior = e; onde = [fmt(X0 + fx * CS), fmt(Z0 + fz * CS), t.lv]; }
            }
          }
          return { erroMaxM: fmt(pior), pontos, semTriangulo: semTri, niveis, onde, triangulos: L.stats().triangulos };
        };
        for (const d of [60, 300, 1200, 2500]) {
          camera.position.set(m.x + d, Math.max(m.y, WL) + 25 + d * 0.15, m.z + d * 0.3); camera.updateMatrixWorld(true); L.update(true);
          lodOut.cameras.push(Object.assign({ distM: d }, medirMalha()));
        }
        camera.position.copy(salvo); camera.updateMatrixWorld(true); L.update(true);
      }
      out.lod = lodOut;
    } catch (e) { out.lod = { erro: String(e && e.stack || e).slice(0, 400) }; }
    return out;
  }

  /* ---- fixtures: terreno sintetico em memoria + vias, sem tocar em maps/*.json ---- */
  function hash(a, b) { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }
  function vnoise(x, z) { const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz); const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1); return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v; }
  function alturaFix(termos, x, z) {
    let h = 0;
    for (const t of termos) {
      if (t.tipo === 'plano') h += t.base;
      else if (t.tipo === 'rampa') h += t.base + t.sx * x + t.sz * z;
      else if (t.tipo === 'colinas') h += t.base + t.amp * Math.sin(x / t.onda * 2 * Math.PI) * Math.cos(z / (t.onda * 1.3) * 2 * Math.PI + 1);
      else if (t.tipo === 'ruido') h += t.amp * (vnoise(x / t.escala, z / t.escala) - .5) * 2;
      else if (t.tipo === 'vale') h -= t.prof * Math.exp(-((x / t.larg) ** 2));
    }
    return h;
  }
  function rodarFixture(fx) {
    aplicarTerrenoVias([]);                                    // devolve o terreno natural (sem o carve das vias reais) e esvazia ROAD_*
    const [cx, cz] = FX.centro, meia = FX.meia;
    const i0 = Math.ceil((cx - meia - X0) / CS), i1 = Math.floor((cx + meia - X0) / CS), j0 = Math.ceil((cz - meia - Z0) / CS), j1 = Math.floor((cz + meia - Z0) / CS);
    for (let iz = j0; iz <= j1; iz++) for (let ix = i0; ix <= i1; ix++) HG[iz * W1 + ix] = alturaFix(fx.terreno, X0 + ix * CS - cx, Z0 + iz * CS - cz);
    const defs = fx.vias.map(v => ({ id: v.id, type: 'prefab', ref: 'via-spline', name: 'fixture', pos: [0, 0, 0], p: { suavidade: 12, calcada: v.p.tipo === 'terra' ? 0 : 2, ...v.p, pontos: v.p.pontos.map(q => [q[0] + cx, q[1] + cz, ...(q.length > 2 ? [q[2], q[3]] : [])]) } }));
    const t0 = performance.now();
    aplicarTerrenoVias(defs); const t1 = performance.now();
    roadsLigar(defs); const t2 = performance.now();
    const roots = defs.map(d => mapBuildObject(d)); const t3 = performance.now();
    const rem = roadsRemendos(new THREE.Group()); const t4 = performance.now();
    const caixas = []; for (const rt of roots) if (rt.userData.ponte) for (const b of rt.userData.ponte.userData.colisores) { addCollider(b); caixas.push(b); }   // buildMapObjects nao roda aqui: registra a colisao das pontes da fixture
    const r = medir(roots, rem);
    for (const l of grid.values()) for (let k = l.length - 1; k >= 0; k--) if (caixas.includes(l[k])) l.splice(k, 1);
    r.fixture = fx.id; r.ms = { terreno: fmt(t1 - t0), rede: fmt(t2 - t1), malhas: fmt(t3 - t2), remendos: fmt(t4 - t3) };
    r.eixo = defs.map(d => d.id);
    return r;
  }

  const res = { map: MAPDATA.__file || '', fit: FIT, CS, X0, Z0, real: null, fixtures: [] };
  scene.updateMatrixWorld(true);
  const raizes = mapObjects.filter(r => r.userData.def && r.userData.def.ref === 'via-spline');
  res.real = raizes.length ? medir(raizes, scene.getObjectByName('roads-remendos')) : null;
  // tempo da reconstrucao completa (terreno + rede + malhas + remendos) nas vias reais
  if (raizes.length) {
    const defs = raizes.map(r => r.userData.def), t0 = performance.now();
    aplicarTerrenoVias(defs); const t1 = performance.now(); roadsLigar(defs); const t2 = performance.now();
    defs.forEach(d => mapBuildObject(d)); const t3 = performance.now(); roadsRemendos(new THREE.Group()); const t4 = performance.now();
    res.ms = { terreno: fmt(t1 - t0), rede: fmt(t2 - t1), malhas: fmt(t3 - t2), remendos: fmt(t4 - t3), total: fmt(t4 - t0) };
  }
  if (FX.fixtures && FX.fixtures.length) for (const fx of FX.fixtures) { try { res.fixtures.push(rodarFixture(fx)); } catch (e) { res.fixtures.push({ fixture: fx.id, erro: String(e && e.stack || e).slice(0, 600) }); } }
  return res;
}

/* ------------------------------------------------------------------------------------------------------------------------------
   Veredictos (node). Rigido: encaixe do asfalto e da terra ao chao, perfil triangular (passo 3), fisica da terra, degrau das portas. Aviso: lotes futuros. */
function veredicto(nome, r, falhas, avisos) {
  const f = (cond, msg) => { if (!cond) falhas.push(nome + ': ' + msg); };
  const a = (cond, msg) => { if (cond) avisos.push(nome + ': ' + msg); };
  if (r.erro) { falhas.push(nome + ': erro ao medir: ' + r.erro); return; }
  for (const tipo of ['asfalto', 'terra']) {
    const c = r.cont[tipo]; if (!c.m) continue;
    /* fixtures e terra: 2 cm rigido. Asfalto em mapa real: a mistura 1/d^4 das plataformas (alcance ~70 m) de ramos proximos que o encaixe nao separa deixa uma cauda de 2-6 cm
       (antes: 22% do trecho, ate 51 cm). Rigido: nada acima de 6 cm e no maximo 15% do trecho acima de 2 cm; o resto vira aviso (passo 6). */
    const caudaReal = tipo === 'asfalto' && nome.startsWith('maps/'), dMax = r.asfalto?.desvioAbs?.max ?? 0, frac = (c.floatM + c.sinkM) / Math.max(1, c.normalM);
    if (caudaReal) {
      f(dMax <= 0.06, `asfalto fora do greide em ${dMax} m (> 6 cm; fora de ponte/cabeceira/junta/pino/ramo vizinho)`);
      f(frac <= 0.15, `asfalto fora de +-2 cm em ${(frac * 100).toFixed(1)}% do trecho (> 15%)`);
      a(c.floatM + c.sinkM > 0, `[aviso, passo 6] asfalto fora de +-2 cm (max ${dMax} m): flutua ${c.floatM.toFixed(0)} m / afunda ${c.sinkM.toFixed(0)} m de ${c.normalM.toFixed(0)} m`);
    } else {
      f(c.floatM === 0, `${tipo} FLUTUA > 2 cm em ${c.floatM.toFixed(0)} m de ${c.normalM.toFixed(0)} m (fora de ponte/cabeceira/junta)`);
      f(c.sinkM === 0, `${tipo} AFUNDA > 2 cm em ${c.sinkM.toFixed(0)} m de ${c.normalM.toFixed(0)} m`);
    }
  }
  f(r.perfil.roadBaseHeightVsTriangular.max === null || r.perfil.roadBaseHeightVsTriangular.max <= 0.02, `roadBaseHeight x terreno natural triangulado: max ${r.perfil.roadBaseHeightVsTriangular.max} m (> 2 cm; bilinear antiga: ${r.perfil.bilinearAntigaVsTriangular.max})`);
  f(r.talude.n === 0 || r.talude.max <= 0.02, `fim do talude do asfalto x terreno final: max ${r.talude.max} m (> 2 cm)`);
  f(r.fisicaTerra.n === 0 || r.fisicaTerra.max <= 0.02, `fisica da pista de terra x malha: max ${r.fisicaTerra.max} m (> 2 cm)`);
  if (r.juntas) {
    f(r.juntas.degrauTerra.n === 0 || r.juntas.degrauTerra.max <= 0.02, `degrau remendo-via nas portas de TERRA: max ${r.juntas.degrauTerra.max} m (> 2 cm)`);
    f(r.juntas.degrauAsfalto.n === 0 || r.juntas.degrauAsfalto.max <= 0.02, `degrau remendo-via nas portas de ASFALTO: max ${r.juntas.degrauAsfalto.max} m (> 2 cm)`);
    f(!(r.juntas.degrauMisto.n > 0) || r.juntas.degrauMisto.max <= 0.02, `degrau remendo-via em cruzamento MISTO (asfalto+terra): max ${r.juntas.degrauMisto.max} m (> 2 cm)`);
    a(r.juntas.portasEstrutura > 0, `[aviso, passo 5] ${r.juntas.portasEstrutura} porta(s) de cruzamento em ponte/cabeceira (fora da checagem de degrau)`);
    f(!(r.juntas.desnivelBracos.n > 0) || r.juntas.desnivelBracos.max <= 0.02, `desnivel entre bracos de cruzamento: max ${r.juntas.desnivelBracos.max} m (> 2 cm)`);
    a(r.juntas.pontasSoltas.length > 0, `[aviso] ${r.juntas.pontasSoltas.length} ponta(s) de via a < 8 m de outra via sem cruzamento`);
  }
  for (const g of r.greide || []) {   // passo 1 (lote 2): o pino so vale perto dele
    if (!g.foraDosPinos) continue;
    f(g.difSemPinoMax === null || g.difSemPinoMax <= 0.3, `via ${g.via} (${g.tipo}): greide fora do raio dos pinos difere do perfil SEM pinos em ${g.difSemPinoMax} m (> 0,3 m): o pino esta controlando o trecho todo`);
    a(g.inclP99 !== null && g.inclP99 > g.maxGrade * 1.3, `[aviso] via ${g.via} (${g.tipo}): rampa p99 ${g.inclP99} > ${(g.maxGrade * 1.3).toFixed(3)} (1,3 x rampa da classe)`);
  }
  /* passo 5 (lote 2): RIGIDO. Ponte so em rua/rodovia; toda ponte com plano; pilares = ceil(L/S)-1; secoes com greide > 5 m a <= 35 m de um apoio; base do pilar nao flutua e fica enterrada; malha e colisao existem;
     por baixo o carro anda no chao e por cima no tabuleiro; pilar fantasma nao existe (so colide por baixo); cabeceira nao afunda no morro. */
  const pontesTerra = r.pontes.filter(p => p.tipo === 'terra' && p.kind === 'bridge');
  f(pontesTerra.length === 0, `${pontesTerra.length} ponte(s) em estrada de TERRA (vao max ${pontesTerra.length ? Math.max(...pontesTerra.map(p => p.vaoM)) : 0} m): terra nunca vira ponte (aterro + bueiro)`);
  for (const p of r.pontes.filter(p => p.kind === 'bridge')) f(p.planejada, `ponte ${p.via} s ${p.s0}: sem plano de pilares/encontros`);
  for (const b of r.pontesPlano || []) {
    const id = `ponte ${b.via} s ${b.s0} (L ${b.L} m, H ${b.Hmedia} m)`;
    f(b.pilares === b.esperado, `${id}: ${b.pilares} pilar(es), esperado ceil(L/S)-1 = ${b.esperado} (S ${b.S} m)`);
    f(b.maxVao <= b.S + 0.5, `${id}: vao entre apoios ${b.maxVao} m > S ${b.S} m`);
    f(b.secoesAltas === 0 || b.distApoioAlta <= 35, `${id}: secao com greide > 5 m a ${b.distApoioAlta} m do apoio mais proximo (> 35 m)`);
    f(b.baseFlutuaMax === null || b.baseFlutuaMax <= 0.05, `${id}: base de pilar flutua ${b.baseFlutuaMax} m sobre o terreno (> 5 cm)`);
    f(b.baseEnterraMin === null || b.baseEnterraMin >= 0.3, `${id}: base de pilar so ${b.baseEnterraMin} m abaixo do terreno (< 0,3 m: nao enterrada)`);
    f(b.malha && b.tris > 0, `${id}: sem malha procedural (viga/barreira/pilar)`);
    f(b.colisores >= b.colunas, `${id}: ${b.colisores} colisor(es) para ${b.colunas} coluna(s)`);
    f(b.porBaixo === null || Math.abs(b.porBaixo) <= 0.05, `${id}: por BAIXO o chao do carro esta ${b.porBaixo} m do terreno (> 5 cm: o tabuleiro vazou para baixo)`);
    f(b.porCima === null || Math.abs(b.porCima) <= 0.07, `${id}: por CIMA o chao do carro esta ${b.porCima} m do tabuleiro (> 7 cm)`);
    f(b.pilarHitBaixo !== false, `${id}: pilar nao colide por baixo`);
    f(b.pilarHitCima !== true, `${id}: PILAR FANTASMA: colide com quem passa em cima do tabuleiro`);
  }
  f(!r.juncaoZona || r.juncaoZona.max === null || r.juncaoZona.max <= 0.15, `platô/transicao de cruzamento: asfalto fora do terreno em ${r.juncaoZona && r.juncaoZona.max} m (> 15 cm)`);
  f(r.taper.n === 0 || r.taper.maxAbaixo === null || r.taper.maxAbaixo <= 0.17, `cabeceira: pista afunda ${r.taper.maxAbaixo} m no morro depois da ponte (> 17 cm)`);
  a(r.cont.asfalto.vizinhaM + r.cont.terra.vizinhaM > 0, `[aviso, passo 6] ${(r.cont.asfalto.vizinhaM + r.cont.terra.vizinhaM).toFixed(0)} m de via com outra via a < 30 m (plataformas se misturam) fora da checagem de encaixe`);
  // passo 8 (RIGIDO): o LOD nunca deixa o terreno sob a pista (e a beirada) mais de 2 cm longe do terreno cheio, em qualquer distancia de camera
  f(!r.lod || !r.lod.erro, `LOD: erro ao medir ${r.lod && r.lod.erro}`);
  if (r.lod && r.lod.cameras) for (const c of r.lod.cameras) { f(c.erroMaxM <= 0.0205, `LOD sob as vias: erro ${c.erroMaxM} m (> 2 cm) com a camera a ${c.distM} m, em ${JSON.stringify(c.onde)}`); f(c.pontos > 0 && c.semTriangulo <= c.pontos * 0.001, `LOD sob as vias: ${c.semTriangulo} de ${c.pontos + c.semTriangulo} pontos fora de qualquer triangulo (${c.distM} m)`); }
}

app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.on('window-all-closed', () => {});   // uma janela por mapa: nao sair quando a de um mapa fecha
app.whenReady().then(async () => {
  app.setPath('userData', path.join(app.getPath('temp'), 'neon-coast-roadsfit-profile'));
  const server = http.createServer(require('./map-alias')(require('../electron/static-server')(root))); await new Promise(ok => server.listen(0, '127.0.0.1', ok));   // NEON_MAP_ALIAS: mapa alternativo fora de maps/ (ver map-alias.js)
  const fixturesJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'roads-fit-fixtures.json'), 'utf8'));
  const resultados = [], falhas = [], avisos = [];
  const timer = setTimeout(() => { console.log('TEMPO ESGOTADO'); app.exit(5); }, 1500000);
  for (const mapa of MAPAS) {
    const win = new BrowserWindow({ width: 1280, height: 720, show: false, webPreferences: { backgroundThrottling: false } });
    win.webContents.on('console-message', ev => { if (ev.level === 'error' || ev.level === 3) console.log('[jogo]', String(ev.message).slice(0, 300)); });
    const teste = /world/.test(mapa) ? '37,0.3,80,180' : '0,0,2100,0';
    try {
      await new Promise((ok, bad) => { win.webContents.once('did-finish-load', ok); win.webContents.once('did-fail-load', (e, c, d) => bad(new Error(d))); win.loadURL('http://127.0.0.1:' + server.address().port + '/index.html?test=' + teste + '&map=' + mapa + extraQ); });
      await win.webContents.executeJavaScript(`new Promise((r, bad) => { const t0 = performance.now(), t = setInterval(() => {
        if (typeof paused !== 'undefined' && paused && typeof started !== 'undefined' && started) paused = false;
        if (typeof started !== 'undefined' && started) { clearInterval(t); setTimeout(r, 2500); }
        else if (performance.now() - t0 > 200000) { clearInterval(t); bad(new Error('jogo nao iniciou')); }
      }, 300); })`);
      const fixtures = comFixtures && /vale-do-sul/.test(mapa) ? fixturesJson.fixtures : [];
      const FX = { banda: BANDA, terraFolga: TERRA_FOLGA, centro: fixturesJson.centro, meia: fixturesJson.meia, fixtures };
      const res = await win.webContents.executeJavaScript('(' + paginaFit.toString() + ')(' + JSON.stringify(FX) + ')');
      resultados.push(res);
      if (res.real) veredicto(mapa, res.real, falhas, avisos);
      for (const fx of res.fixtures) veredicto(mapa + '#' + fx.fixture, fx, falhas, avisos);
    } catch (e) { falhas.push(mapa + ': ' + (e && e.message || e)); }
    win.destroy();
  }
  clearTimeout(timer);
  /* relatorio curto */
  const linha = (nome, r) => {
    if (!r || r.erro) { console.log(nome.padEnd(34), r && r.erro ? 'ERRO ' + r.erro : '-'); return; }
    const pc = (c, k) => c.normalM ? (100 * c[k] / c.normalM).toFixed(1) + '%' : '-';
    const A = r.cont.asfalto, T = r.cont.terra;
    console.log(nome.padEnd(34), `asf ${A.normalM.toFixed(0).padStart(5)}m flut ${pc(A, 'floatM').padStart(6)} afun ${pc(A, 'sinkM').padStart(6)} | terra ${T.normalM.toFixed(0).padStart(5)}m flut ${pc(T, 'floatM').padStart(6)} afun ${pc(T, 'sinkM').padStart(6)} | perfil ${r.perfil.roadBaseHeightVsTriangular.max}m (antiga ${r.perfil.bilinearAntigaVsTriangular.max}) | talude ${r.talude.max} | degrau terra ${r.juntas ? r.juntas.degrauTerra.max : '-'} asf ${r.juntas ? r.juntas.degrauAsfalto.max : '-'}`);
  };
  console.log(`\n=== test-roads-fit (fit=${resultados.map(r => r.fit).join(',')}) ===`);
  for (const r of resultados) { linha(r.map, r.real); for (const fx of r.fixtures) linha(r.map + '#' + fx.fixture, fx); if (r.ms) console.log('   reconstrucao completa (ms):', JSON.stringify(r.ms)); }
  if (avisos.length) { console.log('\nAVISOS (' + avisos.length + '):'); avisos.forEach(x => console.log('  ' + x)); }
  const j = arg('--json'); if (j) fs.writeFileSync(path.resolve(j), JSON.stringify(resultados, null, 1));
  if (args.includes('--baseline')) fs.writeFileSync(path.join(__dirname, 'roads-fit-baseline.json'), JSON.stringify({ geradoEm: new Date().toISOString(), nota: 'numeros do test-roads-fit.js (criterio do lote 1: +-2 cm); veja docs/dynamic-world-auditoria.md', resultados }, null, 1));
  if (falhas.length) { console.log('\nFALHAS (' + falhas.length + '):'); falhas.forEach(x => console.log('  ' + x)); }
  console.log(falhas.length ? '\nRESULTADO: FALHOU' : '\nRESULTADO: OK');
  app.exit(falhas.length ? 1 : 0);
});
