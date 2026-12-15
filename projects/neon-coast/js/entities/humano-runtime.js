/* NEON COAST — Runtime mínimo do herói modular (MakeHuman / MPFB2 CC0).
   Carrega assets/humanos/base + peças (cabelo/roupa/olhos…) e monta um ator jogável.
   Não depende de skins SA. Animação procedural no rig game_engine (sem IFP/IK profundo). */
'use strict';

const Humano = (() => {
  const BASE = 'assets/humanos/';
  const U = 0.1; // unidadeMetros do base.json (MH em decímetros → metros)
  const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4();
  const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
  const texLoader = new THREE.TextureLoader();
  let baseCache = null, pecaCache = Object.create(null);

  /* preset masculino casual — só peças CC0 do índice MakeHuman / comunidade */
  const PRESET_JOGADOR = {
    id: 'humano_casual_m',
    nome: 'Casual (modular CC0)',
    pele: 'pele/young_caucasian_male',
    cabelo: 'cabelo/short01',
    olhos: 'olhos/high-poly',
    olhosCor: 'olhos-cor/brown',
    sobrancelha: 'sobrancelha/eyebrow001',
    cilios: 'cilios/eyelashes01',
    roupas: ['roupa/elvs_crude_t-shirt_male', 'roupa/cortu_cargo_pants', 'roupa/shoes01']
  };

  function fetchJson(url) {
    return fetch(url, { cache: 'force-cache' }).then(r => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); });
  }
  function fetchBin(url) {
    return fetch(url, { cache: 'force-cache' }).then(r => { if (!r.ok) throw new Error(url + ' ' + r.status); return r.arrayBuffer(); });
  }
  function secMap(man) {
    const o = Object.create(null);
    for (const s of man.secoes) o[s.nome] = s;
    return o;
  }
  function typed(buf, s) {
    if (!s || !s.n) return null;
    const C = ({ Float32Array, Uint32Array, Uint16Array, Uint8Array })[s.tipo];
    return new C(buf, s.off, s.n);
  }
  function loadTex(url, opts) {
    return new Promise((ok, bad) => {
      texLoader.load(url, t => {
        t.anisotropy = 4; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
        /* MH exporta UV com origem top-left; no r128 o padrão flipY=true costuma inverter a face */
        t.flipY = !(opts && opts.flipY === false);
        if (typeof THREE.sRGBEncoding !== 'undefined') t.encoding = THREE.sRGBEncoding;
        ok(t);
      }, undefined, bad);
    });
  }
  function matFrom(peca, pasta, mapOverride) {
    const map = mapOverride || null;
    const tipo = peca.tipo || '';
    if (typeof HumanoMat !== 'undefined') {
      if (tipo === 'pele' || !tipo) return HumanoMat.pele(map);
      if (tipo === 'olhos') return HumanoMat.olho(map);
      if (tipo === 'cabelo' && typeof CabeloFios !== 'undefined') return CabeloFios.material(map, peca);
      if ((tipo === 'sobrancelha' || tipo === 'cilios') && typeof CabeloFios !== 'undefined') return CabeloFios.materialFino(map, peca);
      if (tipo === 'roupa') return HumanoMat.roupa(map, peca);
    }
    const m = peca.material || {};
    const hair = tipo === 'cabelo' || tipo === 'sobrancelha' || tipo === 'cilios';
    return new THREE.MeshStandardMaterial({
      map: map || undefined,
      color: m.cor ? new THREE.Color(m.cor[0], m.cor[1], m.cor[2]) : 0xffffff,
      roughness: hair ? 0.62 : tipo === 'pele' || !tipo ? 0.68 : 0.82,
      metalness: hair ? 0.08 : 0.02,
      transparent: !!m.transparente || hair,
      opacity: m.opacidade == null ? 1 : m.opacidade,
      side: (m.duasFaces || hair) ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: (m.transparente || hair) ? 0.28 : 0,
      depthWrite: !hair,
      skinning: true
    });
  }

  function jointPos(base, pos, j) {
    let ids;
    if (j.k === 'C') ids = base.juntas[j.g];
    else if (j.k === 'M') ids = j.v;
    else return _x.set(0, 0, 0);
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < ids.length; i++) { const v = ids[i] * 3; x += pos[v]; y += pos[v + 1]; z += pos[v + 2]; }
    const n = ids.length || 1;
    return new THREE.Vector3(x / n * U, y / n * U, z / n * U);
  }

  /* eixo local +Y do osso aponta para a ponta (tip); fallback = +Y mundo */
  function boneBasis(head, tip) {
    _y.copy(tip).sub(head);
    if (_y.lengthSq() < 1e-10) _y.set(0, 1, 0); else _y.normalize();
    _x.set(1, 0, 0); if (Math.abs(_y.dot(_x)) > 0.92) _x.set(0, 0, 1);
    _z.crossVectors(_x, _y).normalize();
    _x.crossVectors(_y, _z).normalize();
    _m.makeBasis(_x, _y, _z);
    return new THREE.Quaternion().setFromRotationMatrix(_m);
  }

  async function loadBase() {
    if (baseCache) return baseCache;
    const man = await fetchJson(BASE + 'base.json');
    const ab = await fetchBin(BASE + 'base.bin');
    const sec = secMap(man), pos = typed(ab, sec.pos), renderSrc = typed(ab, sec.renderSrc);
    const uv = typed(ab, sec.uv), idx = typed(ab, sec.idx), osIdx = typed(ab, sec.osIdx), osPeso = typed(ab, sec.osPeso);
    baseCache = { man, ab, sec, pos, renderSrc, uv, idx, osIdx, osPeso };
    return baseCache;
  }

  async function loadPeca(rel) {
    if (pecaCache[rel]) return pecaCache[rel];
    const pasta = BASE + 'pecas/' + rel + '/';
    const man = await fetchJson(pasta + 'peca.json');
    let bin = null;
    if (man.secoes && man.secoes.length) bin = await fetchBin(pasta + 'peca.bin');
    let map = null;
    if (man.material && man.material.difusa) {
      try {
        map = await loadTex(pasta + man.material.difusa, { flipY: true });
        if (man.tipo === 'cabelo' && typeof CabeloFios !== 'undefined') CabeloFios.prepMap(map);
      } catch (e) { console.warn('tex humano', rel, e); }
    }
    return (pecaCache[rel] = { rel, pasta, man, bin, map });
  }

  function buildSkeleton(base) {
    const { man, pos } = base, bones = [], index = {}, info = [];
    const worldP = [], worldQ = [];
    for (let i = 0; i < man.ossos.length; i++) {
      const o = man.ossos[i], head = jointPos(man, pos, o.h), tip = o.t ? jointPos(man, pos, o.t) : head.clone().add(new THREE.Vector3(0, 0.05, 0));
      worldP[i] = head; worldQ[i] = boneBasis(head, tip);
    }
    for (let i = 0; i < man.ossos.length; i++) {
      const o = man.ossos[i], bone = new THREE.Bone(); bone.name = o.n;
      const parent = o.p, pw = parent >= 0 ? worldP[parent] : null, pq = parent >= 0 ? worldQ[parent] : null;
      if (pw && pq) {
        const inv = pq.clone().invert();
        bone.position.copy(worldP[i]).sub(pw).applyQuaternion(inv);
        bone.quaternion.copy(inv).multiply(worldQ[i]);
      } else {
        bone.position.copy(worldP[i]); bone.quaternion.copy(worldQ[i]);
      }
      bones.push(bone); index[o.n] = i; info.push({ name: o.n, parent });
      if (parent >= 0) bones[parent].add(bone);
    }
    /* aliases estilo SA para reaproveitar pose procedural / armas */
    const alias = {
      lthigh: 'thigh_l', rthigh: 'thigh_r', lcalf: 'calf_l', rcalf: 'calf_r',
      lfoot: 'foot_l', rfoot: 'foot_r', lupperarm: 'upperarm_l', rupperarm: 'upperarm_r',
      lforearm: 'lowerarm_l', rforearm: 'lowerarm_r', lhand: 'hand_l', rhand: 'hand_r',
      spine: 'spine_01', spine1: 'spine_02', neck: 'neck_01', head: 'head'
    };
    for (const k in alias) if (index[alias[k]] != null) index[k] = index[alias[k]];
    return { bones, index, info, worldP };
  }

  function bodyGeometry(base, hideSet) {
    const { man, pos, renderSrc, uv, idx, osIdx, osPeso } = base;
    const nR = man.renderVerts, positions = new Float32Array(nR * 3);
    const skinIndex = new Uint16Array(nR * 4), skinWeight = new Float32Array(nR * 4);
    for (let i = 0; i < nR; i++) {
      const s = renderSrc[i], p = s * 3, d = i * 3;
      positions[d] = pos[p] * U; positions[d + 1] = pos[p + 1] * U; positions[d + 2] = pos[p + 2] * U;
      const o = s * 4;
      skinIndex[i * 4] = osIdx[o]; skinIndex[i * 4 + 1] = osIdx[o + 1]; skinIndex[i * 4 + 2] = osIdx[o + 2]; skinIndex[i * 4 + 3] = osIdx[o + 3];
      skinWeight[i * 4] = osPeso[o]; skinWeight[i * 4 + 1] = osPeso[o + 1]; skinWeight[i * 4 + 2] = osPeso[o + 2]; skinWeight[i * 4 + 3] = osPeso[o + 3];
    }
    const tris = [];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const sa = renderSrc[a], sb = renderSrc[b], sc = renderSrc[c];
      if (hideSet && (hideSet.has(sa) || hideSet.has(sb) || hideSet.has(sc))) continue;
      tris.push(a, b, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv.slice(0, nR * 2), 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    g.setIndex(tris);
    g.computeVertexNormals();
    return g;
  }

  function pieceGeometry(base, peca) {
    const man = peca.man, sec = secMap(man), buf = peca.bin;
    const renderSrc = typed(buf, sec.renderSrc), uv = typed(buf, sec.uv), idx = typed(buf, sec.idx);
    const refV = typed(buf, sec.refV), refW = typed(buf, sec.refW), refD = typed(buf, sec.refD);
    const pIdx = typed(buf, sec.pIdx), pPeso = typed(buf, sec.pPeso);
    const posRaw = base.pos, nV = man.verts, srcPos = new Float32Array(nV * 3);
    for (let i = 0; i < nV; i++) {
      const r = i * 3;
      const a = refV[r], b = refV[r + 1], c = refV[r + 2];
      const wa = refW[r], wb = refW[r + 1], wc = refW[r + 2];
      srcPos[r] = wa * posRaw[a * 3] + wb * posRaw[b * 3] + wc * posRaw[c * 3] + refD[r];
      srcPos[r + 1] = wa * posRaw[a * 3 + 1] + wb * posRaw[b * 3 + 1] + wc * posRaw[c * 3 + 1] + refD[r + 1];
      srcPos[r + 2] = wa * posRaw[a * 3 + 2] + wb * posRaw[b * 3 + 2] + wc * posRaw[c * 3 + 2] + refD[r + 2];
    }
    const nR = man.renderVerts, positions = new Float32Array(nR * 3);
    const skinIndex = new Uint16Array(nR * 4), skinWeight = new Float32Array(nR * 4);
    for (let i = 0; i < nR; i++) {
      const s = renderSrc[i], p = s * 3, d = i * 3;
      positions[d] = srcPos[p] * U; positions[d + 1] = srcPos[p + 1] * U; positions[d + 2] = srcPos[p + 2] * U;
      const o = s * 4;
      skinIndex[i * 4] = pIdx[o]; skinIndex[i * 4 + 1] = pIdx[o + 1]; skinIndex[i * 4 + 2] = pIdx[o + 2]; skinIndex[i * 4 + 3] = pIdx[o + 3];
      skinWeight[i * 4] = pPeso[o]; skinWeight[i * 4 + 1] = pPeso[o + 1]; skinWeight[i * 4 + 2] = pPeso[o + 2]; skinWeight[i * 4 + 3] = pPeso[o + 3];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
    g.computeVertexNormals();
    return g;
  }

  function collectHide(pecas) {
    const hide = new Set();
    for (const p of pecas) {
      if (!p.bin) continue;
      const sec = secMap(p.man).apagar, arr = typed(p.bin, sec);
      if (!arr) continue;
      for (let i = 0; i < arr.length; i++) hide.add(arr[i]);
    }
    return hide;
  }

  async function makeActor(preset) {
    const P = preset || PRESET_JOGADOR;
    const base = await loadBase();
    const pele = await loadPeca(P.pele);
    const extras = [];
    for (const key of ['cabelo', 'olhos', 'sobrancelha', 'cilios']) if (P[key]) extras.push(await loadPeca(P[key]));
    for (const r of (P.roupas || [])) extras.push(await loadPeca(r));
    let eyeMap = null;
    if (P.olhosCor) {
      try {
        const cor = await loadPeca(P.olhosCor);
        eyeMap = cor.map;
      } catch (e) { console.warn('olhos-cor', e); }
    }

    const skel = buildSkeleton(base);
    const group = new THREE.Group();
    const hide = collectHide(extras);
    const bodyGeo = bodyGeometry(base, hide);
    const bodyMat = matFrom({ tipo: 'pele', material: pele.man.material }, pele.pasta, pele.map);
    const body = new THREE.SkinnedMesh(bodyGeo, bodyMat);
    body.castShadow = true; body.receiveShadow = true; body.frustumCulled = false;
    body.add(skel.bones[0]); group.add(body);
    group.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(skel.bones);
    body.bind(skeleton);

    const meshes = [body];
    for (const peca of extras) {
      if (!peca.bin) continue;
      let map = peca.map;
      if (peca.man.tipo === 'olhos' && eyeMap) map = eyeMap;
      const geo = pieceGeometry(base, peca);
      const mat = matFrom(peca.man, peca.pasta, map);
      const mesh = new THREE.SkinnedMesh(geo, mat);
      mesh.castShadow = peca.man.tipo !== 'olhos' && peca.man.tipo !== 'cilios';
      mesh.frustumCulled = false;
      if (peca.man.tipo === 'cabelo' || peca.man.tipo === 'olhos') mesh.renderOrder = 2;
      /* cabelo por cima do couro (SSS) — reduz faixa quente na raiz */
      if (peca.man.tipo === 'cabelo' && mesh.material) {
        mesh.material.polygonOffset = true;
        mesh.material.polygonOffsetFactor = -1;
        mesh.material.polygonOffsetUnits = -1;
      }
      mesh.bind(skeleton);
      group.add(mesh); meshes.push(mesh);
      /* cascas: push na normal (bind pose); on por padrão, ?cabecasca=0 desliga */
      if (peca.man.tipo === 'cabelo' && typeof CabeloFios !== 'undefined' && CabeloFios.shellsEnabled()) {
        const shells = CabeloFios.addShells(group, mesh, map, peca.man, skeleton);
        for (const s of shells) meshes.push(s);
      }
    }

    /* sola / footOffset: mesmo contrato de skins.js — footOffset sobe o grupo; sole = osso mais baixo COM o grupo já plantado */
    group.position.set(0, 0, 0);
    group.updateMatrixWorld(true);
    let minY = 1e9;
    const v = new THREE.Vector3();
    for (const b of skel.bones) { v.setFromMatrixPosition(b.matrixWorld); if (v.y < minY) minY = v.y; }
    /* malha também: helpers de junta podem ficar acima da sola real dos pés */
    body.updateMatrixWorld(true);
    const posAttr = body.geometry.getAttribute('position');
    for (let i = 0; i < posAttr.count; i++) if (posAttr.getY(i) < minY) minY = posAttr.getY(i);
    const footOffset = -minY;
    group.position.y = footOffset;
    group.updateMatrixWorld(true);
    let sole = 1e9;
    for (const b of skel.bones) { v.setFromMatrixPosition(b.matrixWorld); if (v.y < sole) sole = v.y; }
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(body.matrixWorld);
      if (v.y < sole) sole = v.y;
    }
    const restW = skel.bones.map(b => b.quaternion.clone());

    const a = {
      humano: true, kind: 'humano', type: { id: P.id, man: { name: P.nome, minY: minY } },
      group, mesh: body, meshes, bones: skel.bones, index: skel.index, info: skel.info, restW,
      phase: Math.random() * 6, cur: {}, mode: 'idle', footOffset, sole, ap: null, clips: {},
      licencas: collectLicencas(pele, extras, P)
    };
    return a;
  }

  function collectLicencas(pele, extras, P) {
    const rows = [{ peca: 'base', licenca: 'CC0', autor: 'MakeHuman / MPFB2', fonte: 'assets/humanos/base.json' }];
    const add = p => rows.push({ peca: p.rel, licenca: p.man.licenca || 'CC0', autor: p.man.autor || '', fonte: p.man.fonte || '' });
    add(pele); for (const e of extras) add(e);
    if (P.olhosCor) rows.push({ peca: P.olhosCor, licenca: 'CC0', autor: 'makehuman_system' });
    return rows;
  }

  /* animação procedural no rig MH (sem IFP) */
  function animate(a, dt, mode, speed) {
    if (a.mode !== mode) a.mode = mode;
    const rate = mode === 'run' ? 10 : mode === 'walk' ? 7 : 2;
    a.phase += dt * rate * (mode === 'walk' || mode === 'run' ? Math.min(1.3, Math.max(0.4, speed / (mode === 'run' ? 5.5 : 2))) : 1);
    const ph = a.phase, s = Math.sin(ph), A = mode === 'run' ? 0.9 : mode === 'walk' ? 0.5 : 0, K = mode === 'run' ? 1.2 : 0.65, G = mode === 'run' ? 0.85 : 0.45;
    /* rest MH é A-pose: no idle fecha um pouco os braços; no walk/run balança no eixo local */
    const armIn = mode === 'idle' ? 0.35 : 0.12;
    const t = {
      thigh_l: [-A * s, 0, 0.04], thigh_r: [A * s, 0, -0.04],
      calf_l: [K * Math.max(0, Math.sin(ph + 1.3)) + 0.06, 0, 0], calf_r: [K * Math.max(0, -Math.sin(ph + 1.3)) + 0.06, 0, 0],
      upperarm_l: [G * s * 0.85, 0, armIn], upperarm_r: [-G * s * 0.85, 0, -armIn],
      lowerarm_l: [-(mode === 'run' ? 0.85 : mode === 'walk' ? 0.35 : 0.2), 0, 0],
      lowerarm_r: [-(mode === 'run' ? 0.85 : mode === 'walk' ? 0.35 : 0.2), 0, 0],
      spine_01: [mode === 'run' ? 0.12 : mode === 'walk' ? 0.04 : 0.012 * s, mode === 'idle' ? 0 : 0.08 * s, 0],
      spine_02: [mode === 'run' ? 0.06 : 0.01 * s, mode === 'idle' ? 0 : -0.08 * s, 0],
      head: [0, 0, 0]
    };
    const k = Math.min(1, dt * 12);
    for (const key of Object.keys(t)) {
      const cur = a.cur[key] || (a.cur[key] = [0, 0, 0]), tg = t[key];
      for (let i = 0; i < 3; i++) cur[i] += (tg[i] - cur[i]) * k;
    }
    /* aplica deltas em espaço do modelo sobre o rest local */
    for (let i = 0; i < a.bones.length; i++) {
      const name = a.info[i].name, d = a.cur[name];
      if (!d) { a.bones[i].quaternion.copy(a.restW[i]); continue; }
      _q.setFromEuler(_e.set(d[0], d[1], d[2], 'XYZ'));
      a.bones[i].quaternion.copy(a.restW[i]).multiply(_q);
    }
  }

  async function attachPlayer(preset) {
    if (typeof player === 'undefined' || typeof scene === 'undefined') return false;
    try {
      const a = await makeActor(preset || PRESET_JOGADOR);
      if (player.actor) {
        scene.remove(player.actor.group);
        if (player.actor.mesh && player.actor.mesh.skeleton) player.actor.mesh.skeleton.dispose();
      }
      player.actor = a;
      scene.add(a.group);
      if (player.mesh) player.mesh.traverse(o => { if (o.isMesh) o.visible = false; });
      if (typeof console !== 'undefined') console.info('[Humano] herói modular OK', a.type.id, a.licencas.length + ' peças/licenças');
      return true;
    } catch (e) {
      console.warn('[Humano] falha ao montar herói modular', e);
      return false;
    }
  }

  const ready = (typeof fetch === 'function')
    ? fetch(BASE + 'base.json', { method: 'HEAD', cache: 'no-store' }).then(r => r.ok).catch(() => false)
    : Promise.resolve(false);

  return { PRESET_JOGADOR, ready, makeActor, attachPlayer, animate, loadBase, loadPeca };
})();
