/* Executado por electron engine/app --selftest --script engine/tools/test-anim-viewport.js.
   Não salva clipes nem altera o mapa do projeto. */
(async () => {
  const checks = [], assert = (name, ok) => { checks.push({ name, ok: !!ok }); if (!ok) throw new Error(name); };
  aeSetOn(true);
  for (let i = 0; i < 100 && !AE.ready; i++) await new Promise(r => setTimeout(r, 200));
  assert('ator pronto', AE.ready);
  const a = aeA(), bone = a.info.findIndex(b => b.name === 'rhand'), id = a.info[bone].id;
  aeUseDoc({ version: 1, id: 'viewport_test', name: 'Teste temporário', base: null, duration: 1, fps: 30, loop: true, bones: { [id]: { rot: [[0, ...a.ap.restQ[bone].toArray()]], scale: [[0, 1, 1, 1], [1, 2, 2, 2]] } }, ik: [], events: [] });
  AE.playing = false; AE.t = .5; aeSync(); aePoseAt(.5); avApplyScale(a, AE.doc, .5);
  assert('escala interpolada', Math.abs(a.bones[bone].scale.x - 1.5) < .001);
  assert('validação preserva escala', animValidate(AE.doc).data.bones[id].scale.length === 2);
  const snap = JSON.stringify(AE.doc);
  aeXformKeys(snap, [{ k: 'b', id: String(id), t: 1 }], () => .8, false);
  assert('mover quadro de escala', AE.doc.bones[id].scale[1][0] === .8);
  aeUseDoc(JSON.parse(snap)); AE.t = .5;
  aeSelectBone(bone); aeSelectBone(a.info.findIndex(b => b.name === 'lhand'), true);
  assert('seleção múltipla', AVP.selected.size === 2);
  for (const space of ['world', 'local', 'parent']) { AE.space = space; AE.gizmo = 'scale'; avAttach(); assert('gizmo ' + space, AE.tc.object === AVP.proxy && AE.tc.getMode() === 'scale'); }
  aeBegin(); avDragStart(); AVP.proxy.scale.setScalar(1.1); avTransform(); aeEnd();
  assert('gizmo grava escala em múltiplos ossos', [...AVP.selected].every(i => AE.doc.bones[a.info[i].id].scale.some(k => k[0] === .5)));
  aeUndo(); assert('desfazer escala', !AE.doc.bones[id].scale.some(k => k[0] === .5));
  AVP.snapshots = null;
  for (const projection of ['perspective', 'ortho']) for (const mode of ['wire', 'solid', 'textured', 'lit']) { AVP.projection = projection; AVP.mode = mode; avRender(); assert(projection + ' ' + mode, AE.tc.camera === avCamera()); }
  AVP.xray = true; avMaterials(); assert('xray', a.mesh.material.opacity < 1 || Array.isArray(a.mesh.material) && a.mesh.material[0].opacity < 1);
  AVP.isolated = true; avParts(); assert('isolamento', a.mesh.geometry.index.count > 0);
  AVP.isolated = false; avParts();
  for (const stage of ['room', 'stairs', 'obstacle', 'studio']) { AVP.stage = stage; avStage(); avRender(); }
  await avAddActor('IDLE_stance', AE.skin); assert('segundo personagem', AVP.actors.length === 1);
  await avAddActor('', AE.skin, -1); await avAddActor('', AE.skin, 1); AVP.onion = true; AVP.trajectory = true; AVP.limits = true; avRender();
  assert('onion skin', AVP.ghosts.length === 2 && AVP.ghosts.every(g => g.group.visible));
  assert('trajetória', AVP.path.geometry.attributes.position.count === 49);
  assert('limites visíveis', AVP.limitGroup.children.length > 0);
  assert('palco devolve ator à cena', a.group.parent === scene);
  aeSetOn(false, true); assert('limpeza ao sair', !AVP.actors.length && !AVP.ghosts.length && AE.tc.camera === camera);
  return { ok: true, checks };
})();
