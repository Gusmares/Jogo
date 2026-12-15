/* NEON COAST — Luz dos postes à noite: as 48 lâmpadas mais próximas, somadas direto no shader dos materiais iluminados.
   Por que não PointLight: no r128 cada uma entra no cálculo completo (BRDF) de todos os pixels, de dia também, e mudar a quantidade recompila os shaders.
   Por que não uma textura: o material do chão já usa as 16 texturas que a placa aceita; uma a mais e ele não compila. Por isso vai tudo em UNIFORMS.
   Custo: a área em volta da câmera é dividida em 8 x 8 células e cada uma guarda quais lâmpadas a alcançam, para o pixel calcular só as da sua célula.
   É uma aproximação: sem sombra dos postes, sem brilho especular e sem levar em conta para onde a superfície está virada.
   Fontes: StreetLights.add(x, y, z[, tipo]) (cidade, favela, rodovia, orla, ilha) e os "Poste de luz" colocados no editor (MAPDATA.objects).
   tipo 0 = âmbar (poste), 1 = branco frio (janela/vitrine). Calor coerente com ACES/linear.
   Fase 4: na ilha (Vale do Sul) semeia postes nas vias-spline asfalto + janelas perto da igreja; LOD/cluster inalterado.
   A injeção no shader é chamada pelo gancho global de post.js (existe só com a atmosfera: ?noatm=1 também desliga os postes). `?nopostes=1` desliga. */
'use strict';
const StreetLights = (() => {
  const N = 48, RAIO = 22, PASSO = 6, FRENTE = 30;           // lâmpadas ativas, alcance (m), deslocamento que refaz a escolha, centro à frente da câmera
  const G = 8, CEL = 28, MEIO = G * CEL / 2, POR_CEL = 16;   // grade G×G; até 16 lâmpadas/célula
  const cfg = {
    linear: 0.82, legado: 0.75,
    cor: new THREE.Color(1.0, 0.70, 0.38),       // âmbar de poste (ACES)
    corFria: new THREE.Color(0.70, 0.82, 1.0)    // branco frio de janela
  };
  const on = !/[?&]nopostes=1/.test(location.search) && renderer.capabilities.isWebGL2;
  const fixas = [];   // [x, y, z, tipo] tipo: 0 âmbar, 1 frio
  const U = {
    uLuzRuaP: { value: Array.from({ length: N }, () => new THREE.Vector4(0, 0, 0, 0)) },        // x,y,z, intensidade(+2 se frio)
    uLuzRuaCel: { value: Array.from({ length: G * G }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uLuzRuaGrade: { value: new THREE.Vector2() },
    uLuzRuaCor: { value: new THREE.Color(0, 0, 0) },
    uLuzRuaCorFria: { value: new THREE.Color(0, 0, 0) }
  };
  const dir = new THREE.Vector3(), celula = [];
  let cx = 1e9, cz = 1e9, assinatura = '', conferirEm = 0, sujo = true, extras = [];
  let malhaPoste = null, malhaCabeca = null;

  /* postes colocados no editor: a lâmpada fica na ponta do braço (ver prefab 'poste' em placements.js) */
  function colocados() {
    const mapa = typeof ED !== 'undefined' && ED.map ? ED.map : typeof MAPDATA !== 'undefined' ? MAPDATA : null;
    const lista = mapa && Array.isArray(mapa.objects) ? mapa.objects : [], out = [];
    for (const o of lista) {
      if (o.ref !== 'poste' || !o.pos) continue;
      const s = o.scale || [1, 1, 1], a = ((o.rot && o.rot[1]) || 0) * Math.PI / 180, h = (o.p && o.p.h) || 7.5, braco = 1.5 * s[2];
      out.push([o.pos[0] + Math.sin(a) * braco, o.pos[1] + (h - 0.22) * s[1], o.pos[2] + Math.cos(a) * braco, 0]);
    }
    return out;
  }

  /* escolhe as N mais próximas do centro (intensidade cai no limite) e monta as células */
  function escolher(x, z) {
    const alcance = MEIO - 8, perto = [];
    for (const lista of [fixas, extras]) for (const p of lista) {
      const d = Math.hypot(p[0] - x, p[2] - z);
      if (d < alcance) perto.push([d, p]);
    }
    perto.sort((a, b) => a[0] - b[0]);
    const limite = perto.length > N ? perto[N][0] : alcance, n = Math.min(N, perto.length);
    for (let i = 0; i < N; i++) {
      const p = i < n ? perto[i][1] : null;
      if (p) {
        const inten = Math.max(0, Math.min(1, (limite - perto[i][0]) / 16));
        const tipo = p[3] ? 1 : 0;
        U.uLuzRuaP.value[i].set(p[0], p[1], p[2], inten + tipo * 2);
      } else U.uLuzRuaP.value[i].set(0, 0, 0, 0);
    }
    const x0 = x - MEIO, z0 = z - MEIO;
    U.uLuzRuaGrade.value.set(x0, z0);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const ax = x0 + i * CEL, az = z0 + j * CEL;
      celula.length = 0;
      for (let k = 0; k < n; k++) {
        const v = U.uLuzRuaP.value[k];
        const dx = Math.max(ax - v.x, 0, v.x - ax - CEL), dz = Math.max(az - v.z, 0, v.z - az - CEL), d2 = dx * dx + dz * dz;
        const inten = v.w > 1.5 ? v.w - 2 : v.w;
        if (d2 < RAIO * RAIO && inten > 0) celula.push([d2, k]);
      }
      if (celula.length > POR_CEL) celula.sort((a, b) => a[0] - b[0]);
      const pac = [0, 0, 0, 0];
      for (let k = Math.min(POR_CEL, celula.length) - 1; k >= 0; k--) pac[k >> 2] = pac[k >> 2] * 64 + celula[k][1] + 1;
      U.uLuzRuaCel.value[j * G + i].fromArray(pac);
    }
    cx = x; cz = z; sujo = false;
  }

  function add(x, y, z, tipo) {
    fixas.push([x, y, z, tipo ? 1 : 0]);
    sujo = true;
  }

  /* malha visual dos postes da ilha (cidade legado já instancia em city.js) */
  function montarMalhas(spots) {
    if (!spots.length || typeof scene === 'undefined') return;
    const poleM = typeof poleMat !== 'undefined' ? poleMat : new THREE.MeshStandardMaterial({ color: 0x444a52, roughness: 0.6 });
    const lampM = typeof lampMat !== 'undefined' ? lampMat : new THREE.MeshStandardMaterial({ color: 0x888888, emissive: 0xffd9a0, emissiveIntensity: 0 });
    const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.11, 0.15, 7, 6).translate(0, 3.5, 0), poleM, spots.length);
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(1.35, 0.16, 0.48).translate(0, 7.05, 0), lampM, spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    spots.forEach((sp, i) => {
      p.set(sp.x, sp.yBase, sp.z);
      e.set(0, sp.yaw || 0, 0);
      q.setFromEuler(e);
      m.compose(p, q, s);
      poles.setMatrixAt(i, m);
      heads.setMatrixAt(i, m);
    });
    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    poles.frustumCulled = false;
    heads.frustumCulled = false;
    scene.add(poles, heads);
    malhaPoste = poles;
    malhaCabeca = heads;
  }

  /* Fase 4 — Vale do Sul: postes nas vias asfalto + janelas (igreja / beira de via) */
  function seedIlha() {
    if (!on || typeof LEGACY_CITY === 'undefined' || LEGACY_CITY) return;
    if (typeof WORLD_HEIGHTFIELD === 'undefined' || !WORLD_HEIGHTFIELD) return;
    if (typeof MAPDATA === 'undefined' || !MAPDATA) return;
    const objs = Array.isArray(MAPDATA.objects) ? MAPDATA.objects : [];
    const spots = [];
    const passoPoste = 32;
    const HqFn = typeof Hq === 'function' ? Hq : (x, z) => (typeof H === 'function' ? H(x, z) : 30);

    for (const o of objs) {
      if (!o || o.ref !== 'via-spline' || !o.p || !Array.isArray(o.p.pontos)) continue;
      const tipoVia = (o.p.tipo || 'rua').toLowerCase();
      if (tipoVia === 'terra') continue;   // estrada de chão: sem poste
      const pts = o.p.pontos;
      const half = ((o.p.largura || 14) / 2) + Math.max(0.6, (o.p.calcada || 2) * 0.55);
      let acc = 0, side = 1, next = 0;
      for (let s = 0; s < pts.length - 1; s++) {
        const a = pts[s], b = pts[s + 1];
        if (!a || !b) continue;
        const x0 = a[0], z0 = a[1], x1 = b[0], z1 = b[1];
        const len = Math.hypot(x1 - x0, z1 - z0) || 1;
        const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        const yaw = Math.atan2(x1 - x0, z1 - z0);
        while (next <= acc + len) {
          const t = (next - acc) / len;
          const cxp = x0 + (x1 - x0) * t, czp = z0 + (z1 - z0) * t;
          const px = cxp + nx * side * half, pz = czp + nz * side * half;
          const yBase = HqFn(px, pz);
          if (yBase > (typeof WL !== 'undefined' ? WL : 0) + 0.5) {
            spots.push({ x: px, z: pz, yBase, yaw: yaw + (side > 0 ? 0 : Math.PI) });
            add(px, yBase + 7.15, pz, 0);
          }
          side = -side;
          next += passoPoste;
        }
        acc += len;
      }
    }

    /* janelas: igreja Mandirituba + cluster cool/âmbar na fachada */
    const igreja = objs.find(o => o && o.ref === 'igreja_e_praca_mandirituba');
    if (igreja && igreja.pos) {
      const ix = igreja.pos[0], iz = igreja.pos[2], iy = igreja.pos[1] || HqFn(ix, iz);
      const rotY = ((igreja.rot && igreja.rot[1]) || 0) * Math.PI / 180;
      const fx = Math.sin(rotY), fz = Math.cos(rotY);
      const rx = Math.cos(rotY), rz = -Math.sin(rotY);
      for (let k = 0; k < 8; k++) {
        const lat = (k % 4 - 1.5) * 3.2;
        const h = iy + 3.2 + (k < 4 ? 0 : 3.4);
        const deep = 2.5 + (k % 2) * 1.2;
        add(ix + fx * deep + rx * lat, h, iz + fz * deep + rz * lat, k % 3 === 0 ? 0 : 1);
      }
      /* luz de praça (âmbar baixo) */
      add(ix + fx * 14, iy + 5.5, iz + fz * 14, 0);
      add(ix - fx * 10 + rx * 8, iy + 5.2, iz - fz * 10 + rz * 8, 0);
    }

    /* hubs: spawn fica ~350 m das vias-spline; igreja/lago também ganham rede local */
    const sp = (MAPDATA.spawn && MAPDATA.spawn.pos) || [-48, 32, 2064];
    const rnd = typeof mulberry32 === 'function' ? mulberry32(44041) : (() => { let s = 44041; return () => { s = s * 1664525 + 1013904223 | 0; return (s >>> 0) / 4294967296; }; })();
    const hubs = [[sp[0], sp[2], 72]];
    if (igreja && igreja.pos) hubs.push([igreja.pos[0], igreja.pos[2], 55]);
    if (typeof InlandWater !== 'undefined' && InlandWater.lakes) {
      for (const L of InlandWater.lakes) hubs.push([L.x, L.z, Math.min(55, Math.max(L.rx, L.rz) + 22)]);
    } else hubs.push([104, 2010, 48]);
    for (const [hx, hz, rad] of hubs) {
      for (let ring = 16; ring <= rad; ring += 22) {
        const n = Math.max(5, Math.round((Math.PI * 2 * ring) / 26));
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + ring * 0.05;
          const px = hx + Math.cos(a) * ring, pz = hz + Math.sin(a) * ring;
          const yBase = HqFn(px, pz);
          if (!(yBase > (typeof WL !== 'undefined' ? WL : 0) + 0.5)) continue;
          spots.push({ x: px, z: pz, yBase, yaw: a + Math.PI / 2 });
          add(px, yBase + 7.15, pz, 0);
        }
      }
    }
    /* janelas virtuais no hub do spawn (casario implícito) */
    for (let k = 0; k < 22; k++) {
      const a = rnd() * Math.PI * 2, d = 10 + rnd() * 58;
      const x = sp[0] + Math.cos(a) * d, z = sp[2] + Math.sin(a) * d;
      const y = HqFn(x, z) + 2.2 + rnd() * 4.2;
      if (y > (typeof WL !== 'undefined' ? WL : 0) + 3) add(x, y, z, rnd() < 0.58 ? 1 : 0);
    }

    montarMalhas(spots);
    window.STREET_LIGHTS_ILHA = { postes: spots.length, fontes: fixas.length };
  }

  if (on) {
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', seedIlha);
    else setTimeout(seedIlha, 0);
  }

  return {
    cfg, on, fixas, uniforms: U,
    add,
    /* chamada por updateSky (jogo e editor): acende com a noite e refaz a escolha quando a câmera anda ou os postes mudam */
    update(cam, noite) {
      if (!on) return;
      const f = noite * (typeof POST !== 'undefined' && POST.linear ? cfg.linear : cfg.legado);
      U.uLuzRuaCor.value.copy(cfg.cor).multiplyScalar(f);
      U.uLuzRuaCorFria.value.copy(cfg.corFria).multiplyScalar(f * 0.92);
      if (f <= 0) return;
      const agora = performance.now();
      if (agora > conferirEm) {
        conferirEm = agora + 1000; extras = colocados();
        const s = extras.length + ':' + extras.reduce((t, p) => t + p[0] * 0.37 + p[1] * 1.7 + p[2] * 0.71, 0).toFixed(1);
        if (s !== assinatura) { assinatura = s; sujo = true; }
      }
      cam.getWorldDirection(dir); dir.y = 0; dir.normalize();
      const x = cam.position.x + dir.x * FRENTE, z = cam.position.z + dir.z * FRENTE;
      if (sujo || Math.abs(x - cx) > PASSO || Math.abs(z - cz) > PASSO) escolher(x, z);
    },
    /* injeta a soma das lâmpadas nos materiais iluminados (Standard/Physical, Lambert, Phong) */
    shader(mat, sh) {
      if (!on || !(mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)) return;
      const PV = '#include <project_vertex>', AO = '#include <aomap_fragment>';
      const v = sh.vertexShader, f = sh.fragmentShader;
      if (typeof v !== 'string' || v.indexOf(PV) < 0 || f.indexOf(AO) < 0 || f.indexOf('vLuzRuaPos') >= 0) return;
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'varying vec3 vLuzRuaPos;\n' + v.replace(PV, PV + `
        {
          vec4 luzRuaP = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            luzRuaP = instanceMatrix * luzRuaP;
          #endif
          vLuzRuaPos = ( modelMatrix * luzRuaP ).xyz;
        }`);
      sh.fragmentShader = `uniform vec4 uLuzRuaP[ ${N} ];\nuniform vec4 uLuzRuaCel[ ${G * G} ];\nuniform vec2 uLuzRuaGrade;\nuniform vec3 uLuzRuaCor;\nuniform vec3 uLuzRuaCorFria;\nvarying vec3 vLuzRuaPos;\n` + f.replace(AO, AO + `
        if ( uLuzRuaCor.r + uLuzRuaCorFria.r > 0.0 ) {
          vec2 luzRuaG = ( vLuzRuaPos.xz - uLuzRuaGrade ) / ${CEL.toFixed(1)};
          if ( all( greaterThanEqual( luzRuaG, vec2( 0.0 ) ) ) && all( lessThan( luzRuaG, vec2( ${G.toFixed(1)} ) ) ) ) {
            vec4 lista = uLuzRuaCel[ int( luzRuaG.y ) * ${G} + int( luzRuaG.x ) ];
            float somaAmbar = 0.0;
            float somaFria = 0.0;
            for ( int k = 0; k < 4; k ++ ) {
              int pac = int( lista[ k ] );
              for ( int m = 0; m < 4; m ++ ) {
                if ( pac == 0 ) break;
                vec4 lampada = uLuzRuaP[ ( pac & 63 ) - 1 ];
                pac >>= 6;
                float frio = step( 1.5, lampada.w );
                float inten = lampada.w - frio * 2.0;
                vec2 d = vLuzRuaPos.xz - lampada.xz;
                float d2 = dot( d, d ), r = 1.0 - d2 / ${(RAIO * RAIO).toFixed(1)};
                if ( r > 0.0 && inten > 0.0 ) {
                  float dy = lampada.y - vLuzRuaPos.y;
                  float contrib = inten * r * r / ( 1.0 + d2 / 36.0 ) * smoothstep( -0.4, 1.2, dy ) * ( 1.0 - smoothstep( 11.0, 18.0, dy ) );
                  somaAmbar += contrib * ( 1.0 - frio );
                  somaFria += contrib * frio;
                }
              }
            }
            reflectedLight.indirectDiffuse += diffuseColor.rgb * (
              uLuzRuaCor * min( somaAmbar, 1.55 ) +
              uLuzRuaCorFria * min( somaFria, 1.15 )
            );
          }
        }`)
      ;
    }
  };
})();
