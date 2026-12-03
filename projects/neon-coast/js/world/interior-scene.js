/* Cenário independente para testar interiores e enquadramentos de cutscene. */
'use strict';
function buildInteriorScene() {
  const room = new THREE.Group();
  room.name = 'interior-de-teste';
  scene.add(room);
  const box = (x, y, z, w, h, d, color) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
    mesh.position.set(x, y, z);
    room.add(mesh);
  };
  box(0, -.15, 0, 24, .3, 22, 0x58646a);
  for (const side of [-1, 1]) {
    box(side * 12, 2, 0, .36, 4, 22, 0xc4b8a3);
    box(0, 2, side * 11, 24, 4, .36, 0x9ca9a8);
    addCollider({ x0: side * 12 - .22, x1: side * 12 + .22, z0: -11, z1: 11, h: 4 });
    addCollider({ x0: -12, x1: 12, z0: side * 11 - .22, z1: side * 11 + .22, h: 4 });
  }
  box(0, .38, -5, 3.6, .76, 1.35, 0x755741);
  addCollider({ x0: -1.8, x1: 1.8, z0: -5.675, z1: -4.325, h: .76 });
  const lamp = new THREE.PointLight(0xffdfb1, 1.05, 20);
  lamp.position.set(0, 3.4, -4.5); room.add(lamp);
  Object.assign(player, { x: 0, y: 0, z: 2, h: Math.PI });
  cam.a = Math.PI;
  zoneName = () => 'Interior de teste';
}
