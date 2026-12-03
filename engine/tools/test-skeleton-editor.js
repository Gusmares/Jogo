(async () => {
  const checks = [], check = (name, condition) => { if (!condition) throw new Error(name); checks.push(name); };
  aeSetOn(true); for (let i = 0; i < 150 && !AE.ready; i++) await new Promise(r => setTimeout(r, 200));
  check('ator disponível', AE.ready); await seOpen(); check('editor estrutural aberto', SE.on);
  const a = aeA(), baseline = JSON.stringify(SE.doc), vertices = a.mesh.geometry.attributes.position.count;
  check('rig capturado válido', validateSkeleton(SE.doc).ok);
  SE.selected = SE.doc.bones.find(b => b.name === 'rhand').id;
  const beforeName = seBone().name;
  seChange(() => { seBone().name = 'test_hand'; seBone().collection = 'Mãos'; });
  check('renomear e coleção', a.index.test_hand !== undefined && seBone().collection === 'Mãos');
  seHistory(false); check('desfazer', seBone().name === beforeName); seHistory(true); check('refazer', seBone().name === 'test_hand');
  const selected = SE.selected;
  seChange(d => { const source = seBone(); let id = 9000; while (d.bones.some(b => b.id === id)) id++; d.bones.push({ ...JSON.parse(JSON.stringify(source)), id, name: 'test_virtual', parent: source.id, target: source.id, locked: false }); });
  check('criar virtual', a.index.test_virtual !== undefined); sePose(); avRender();
  const confirmOrig = window.confirm, promptOrig = window.prompt;
  try {
    window.confirm = () => true; window.prompt = () => 'test_mirror';
    seDuplicate(true); check('espelhar osso', a.index.test_mirror !== undefined);
    seDelete(); check('excluir osso', a.index.test_mirror === undefined);
    SE.selected = selected; const parent = SE.doc.bones.find(b => b.name === 'spine1').id;
    seReparent(parent); check('alterar parentesco', seBone().parent === parent);
    seHistory(false);
  } finally { window.confirm = confirmOrig; window.prompt = promptOrig; }
  check('bind mantém número de vértices', a.mesh.geometry.attributes.position.count === vertices);
  seChange(() => seBone().locked = true); const oldX = seBone().pos[0]; seChange(() => seBone().pos[0] += .1); check('bloqueio', seBone().pos[0] === oldX);
  seChange(() => seBone().locked = false);
  SE.vertex = 0; seSetWeight(.4); check('pesos normalizados', Math.abs(SE.doc.weights[0].reduce((s, p) => s + p[1], 0) - 1) < .00001);
  check('peso aplicado', Math.abs(SE.doc.weights[0].find(p => p[0] === selected)[1] - .4) < .00001);
  SE.weightsView = true; sePose(); avRender(); check('mapa de pesos', a.mesh.material === SE.material);
  SE.bind = true; sePose(); avRender(); check('bind pose finita', a.bones.every(b => b.position.toArray().every(Number.isFinite)));
  SE.bind = false; seChange(d => { d.sockets.push({ name: 'test_socket', bone: selected, pos: [0, .1, 0], rot: [0, 0, 0] }); }); avRender(); check('socket válido', validateSkeleton(SE.doc).ok);
  SE.isolation = true; avRender(); avRender(); check('isolar ossos em quadros consecutivos', AE.skel.joints.filter(j => j.visible).length === 1); SE.isolation = false;
  const invalid = JSON.parse(JSON.stringify(SE.doc)); invalid.bones[0].parent = invalid.bones[1].id; check('rejeita ciclos', !validateSkeleton(invalid).ok);
  SE.doc = JSON.parse(baseline); SE.saved = baseline; seRefreshActor(); check('fechar sem alterações', seClose()); aeSetOn(false, true);
  return { ok: true, checks };
})();
