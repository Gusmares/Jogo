/* NEON COAST — Luz dos postes à noite: as 48 lâmpadas mais próximas, somadas direto no shader dos materiais iluminados.
   Por que não PointLight: no r128 cada uma entra no cálculo completo (BRDF) de todos os pixels, de dia também, e mudar a quantidade recompila os shaders.
   Por que não uma textura: o material do chão já usa as 16 texturas que a placa aceita; uma a mais e ele não compila. Por isso vai tudo em UNIFORMS.
   Custo: a área em volta da câmera é dividida em 8 x 8 células e cada uma guarda quais lâmpadas a alcançam, para o pixel calcular só as da sua célula.
   É uma aproximação: sem sombra dos postes, sem brilho especular e sem levar em conta para onde a superfície está virada.
   Fontes: StreetLights.add(x, y, z) (cidade, favela, rodovia, orla) e os "Poste de luz" colocados no editor (MAPDATA.objects).
   A injeção no shader é chamada pelo gancho global de post.js (existe só com a atmosfera: ?noatm=1 também desliga os postes). `?nopostes=1` desliga. */
'use strict';
const StreetLights = (() => {
  const N = 48, RAIO = 21, PASSO = 6, FRENTE = 30;           // lâmpadas ativas, alcance de cada uma (m), deslocamento que refaz a escolha, quanto à frente da câmera fica o centro
  const G = 8, CEL = 28, MEIO = G * CEL / 2, POR_CEL = 16;   // grade de G x G células de CEL m; cada célula lista até 16 lâmpadas (4 por número, 6 bits cada)
  const cfg = { linear: 0.7, legado: 0.75, cor: new THREE.Color(1.0, 0.72, 0.42) };   // força no pipeline linear (post.js) e no antigo/editor
  const on = !/[?&]nopostes=1/.test(location.search) && renderer.capabilities.isWebGL2;
  const fixas = [];
  const U = {
    uLuzRuaP: { value: Array.from({ length: N }, () => new THREE.Vector4(0, 0, 0, 0)) },        // x, y, z, intensidade
    uLuzRuaCel: { value: Array.from({ length: G * G }, () => new THREE.Vector4(0, 0, 0, 0)) },  // índices (+1) das lâmpadas de cada célula, empacotados
    uLuzRuaGrade: { value: new THREE.Vector2() },                                     // canto da grade (x, z)
    uLuzRuaCor: { value: new THREE.Color(0, 0, 0) }
  };
  const dir = new THREE.Vector3(), celula = [];
  let cx = 1e9, cz = 1e9, assinatura = '', conferirEm = 0, sujo = true, extras = [];

  /* postes colocados no editor: a lâmpada fica na ponta do braço (ver prefab 'poste' em placements.js) */
  function colocados() {
    const mapa = typeof ED !== 'undefined' && ED.map ? ED.map : typeof MAPDATA !== 'undefined' ? MAPDATA : null;   // no editor vale a cópia que está sendo editada
    const lista = mapa && Array.isArray(mapa.objects) ? mapa.objects : [], out = [];
    for (const o of lista) {
      if (o.ref !== 'poste' || !o.pos) continue;
      const s = o.scale || [1, 1, 1], a = ((o.rot && o.rot[1]) || 0) * Math.PI / 180, h = (o.p && o.p.h) || 7.5, braco = 1.5 * s[2];
      out.push([o.pos[0] + Math.sin(a) * braco, o.pos[1] + (h - 0.22) * s[1], o.pos[2] + Math.cos(a) * braco]);
    }
    return out;
  }
  /* escolhe as N mais próximas do centro (a intensidade cai a zero perto do limite, para nenhuma acender ou apagar de estalo) e monta as células */
  function escolher(x, z) {
    const alcance = MEIO - 8, perto = [];
    for (const lista of [fixas, extras]) for (const p of lista) { const d = Math.hypot(p[0] - x, p[2] - z); if (d < alcance) perto.push([d, p]); }
    perto.sort((a, b) => a[0] - b[0]);
    const limite = perto.length > N ? perto[N][0] : alcance, n = Math.min(N, perto.length);
    for (let i = 0; i < N; i++) {
      const p = i < n ? perto[i][1] : null;
      if (p) U.uLuzRuaP.value[i].set(p[0], p[1], p[2], Math.max(0, Math.min(1, (limite - perto[i][0]) / 16))); else U.uLuzRuaP.value[i].set(0, 0, 0, 0);
    }
    const x0 = x - MEIO, z0 = z - MEIO;
    U.uLuzRuaGrade.value.set(x0, z0);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const ax = x0 + i * CEL, az = z0 + j * CEL;
      celula.length = 0;
      for (let k = 0; k < n; k++) {
        const v = U.uLuzRuaP.value[k];
        const dx = Math.max(ax - v.x, 0, v.x - ax - CEL), dz = Math.max(az - v.z, 0, v.z - az - CEL), d2 = dx * dx + dz * dz;
        if (d2 < RAIO * RAIO && v.w > 0) celula.push([d2, k]);
      }
      if (celula.length > POR_CEL) celula.sort((a, b) => a[0] - b[0]);
      const pac = [0, 0, 0, 0];
      for (let k = Math.min(POR_CEL, celula.length) - 1; k >= 0; k--) pac[k >> 2] = pac[k >> 2] * 64 + celula[k][1] + 1;
      U.uLuzRuaCel.value[j * G + i].fromArray(pac);
    }
    cx = x; cz = z; sujo = false;
  }

  return {
    cfg, on, fixas, uniforms: U,
    add(x, y, z) { fixas.push([x, y, z]); sujo = true; },
    /* chamada por updateSky (jogo e editor): acende com a noite e refaz a escolha quando a câmera anda ou os postes mudam */
    update(cam, noite) {
      if (!on) return;
      const f = noite * (typeof POST !== 'undefined' && POST.linear ? cfg.linear : cfg.legado);
      U.uLuzRuaCor.value.copy(cfg.cor).multiplyScalar(f);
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
      sh.fragmentShader = `uniform vec4 uLuzRuaP[ ${N} ];\nuniform vec4 uLuzRuaCel[ ${G * G} ];\nuniform vec2 uLuzRuaGrade;\nuniform vec3 uLuzRuaCor;\nvarying vec3 vLuzRuaPos;\n` + f.replace(AO, AO + `
        if ( uLuzRuaCor.r > 0.0 ) {
          vec2 luzRuaG = ( vLuzRuaPos.xz - uLuzRuaGrade ) / ${CEL.toFixed(1)};
          if ( all( greaterThanEqual( luzRuaG, vec2( 0.0 ) ) ) && all( lessThan( luzRuaG, vec2( ${G.toFixed(1)} ) ) ) ) {
            vec4 lista = uLuzRuaCel[ int( luzRuaG.y ) * ${G} + int( luzRuaG.x ) ];
            float luzRuaSoma = 0.0;
            for ( int k = 0; k < 4; k ++ ) {
              int pac = int( lista[ k ] );
              for ( int m = 0; m < 4; m ++ ) {
                if ( pac == 0 ) break;
                vec4 lampada = uLuzRuaP[ ( pac & 63 ) - 1 ];
                pac >>= 6;
                vec2 d = vLuzRuaPos.xz - lampada.xz;
                float d2 = dot( d, d ), r = 1.0 - d2 / ${(RAIO * RAIO).toFixed(1)};
                if ( r > 0.0 ) {
                  float dy = lampada.y - vLuzRuaPos.y;
                  luzRuaSoma += lampada.w * r * r / ( 1.0 + d2 / 40.0 ) * smoothstep( -0.4, 1.2, dy ) * ( 1.0 - smoothstep( 10.0, 16.0, dy ) );
                }
              }
            }
            reflectedLight.indirectDiffuse += diffuseColor.rgb * uLuzRuaCor * min( luzRuaSoma, 1.4 );
          }
        }`);
    }
  };
})();
