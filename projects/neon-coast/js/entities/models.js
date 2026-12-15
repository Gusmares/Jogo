/* NEON COAST — Modelos procedurais: pessoas e carros genéricos */
'use strict';
/* ============================ MODELOS ============================ */
/* Fallback de blocos (só se o herói modular / skins SA não montarem). Proporções um pouco mais humanas + materiais Standard. */
const skinMats=[0xe2b48a,0xc48a62,0x8d5a3c,0x5a3a28].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:0.78,metalness:0.02}));
const shirtMats=[0xc94a4a,0x3a78c4,0x3fa86a,0xd6a83a,0x7a5ab8,0xe8e8e8,0x222222,0xd46a98].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:0.82,metalness:0.04}));
const pantsMats=[0x2a3850,0x2e2e2e,0x5c4c36,0x3f5a46].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:0.88,metalness:0.02}));
const hairMat=new THREE.MeshStandardMaterial({color:0x2a1c14,roughness:0.7,metalness:0.05});
/* r128 não tem CapsuleGeometry: cilindro + esferas nos tipós */
function neonLimbGeo(r, len, segs) {
  const g = new THREE.CylinderGeometry(r, r * 0.92, len, segs || 8);
  return g;
}
const pg={
  torso:new THREE.CylinderGeometry(0.2,0.22,0.55,10),
  head:new THREE.SphereGeometry(0.125,10,8),
  neck:new THREE.CylinderGeometry(0.05,0.06,0.08,8),
  hip:new THREE.CylinderGeometry(0.2,0.18,0.22,10),
  leg:neonLimbGeo(0.075,0.72,8).translate(0,-0.36,0),
  arm:neonLimbGeo(0.055,0.55,8).translate(0,-0.28,0),
  hair:new THREE.SphereGeometry(0.13,10,6,0,Math.PI*2,0,Math.PI*0.55)
};
function makePerson(shirt,pants,skin){
  const g=new THREE.Group(),u={};
  const hip=new THREE.Mesh(pg.hip,pants);hip.position.y=0.95;hip.castShadow=true;
  const t=new THREE.Mesh(pg.torso,shirt);t.position.y=1.28;t.castShadow=true;
  const neck=new THREE.Mesh(pg.neck,skin);neck.position.y=1.58;
  const h=new THREE.Mesh(pg.head,skin);h.position.y=1.7;h.castShadow=true;
  const hair=new THREE.Mesh(pg.hair,hairMat);hair.position.set(0,1.74,-0.01);hair.castShadow=true;
  g.add(hip,t,neck,h,hair);
  const mk=(geo,mat,x,y)=>{const p=new THREE.Group();p.position.set(x,y,0);const m=new THREE.Mesh(geo,mat);m.castShadow=true;p.add(m);g.add(p);return p;};
  u.legL=mk(pg.leg,pants,-0.1,0.88);u.legR=mk(pg.leg,pants,0.1,0.88);u.armL=mk(pg.arm,shirt,-0.28,1.45);u.armR=mk(pg.arm,shirt,0.28,1.45);
  g.userData=u;return g;
}
function animPerson(g,phase,amp){const u=g.userData,s=Math.sin(phase)*amp;u.legL.rotation.x=s;u.legR.rotation.x=-s;u.armL.rotation.x=-s*0.8;u.armR.rotation.x=s*0.8;}
const cg={body:new THREE.BoxGeometry(2.0,0.7,4.4),cabin:new THREE.BoxGeometry(1.7,0.6,2.3),roof:new THREE.BoxGeometry(1.62,0.08,2.1),wheel:new THREE.CylinderGeometry(0.38,0.38,0.3,14).rotateZ(Math.PI/2),lamp:new THREE.BoxGeometry(0.5,0.2,0.1)};
const glassMat=new THREE.MeshStandardMaterial({color:0x14202e,roughness:0.15,metalness:0.6,transparent:true,opacity:0.5,depthWrite:false}),tireMat=new THREE.MeshStandardMaterial({color:0x111111,roughness:1});
function makeCarMesh(color){
  const root=new THREE.Group(),tilt=new THREE.Group();root.add(tilt);
  const paint=new THREE.MeshStandardMaterial({color,roughness:0.35,metalness:0.5});
  const body=new THREE.Mesh(cg.body,paint);body.position.y=0.65;
  const cab=new THREE.Mesh(cg.cabin,glassMat);cab.position.set(0,1.3,-0.25);
  const roof=new THREE.Mesh(cg.roof,paint);roof.position.set(0,1.64,-0.25);
  body.castShadow=cab.castShadow=roof.castShadow=true;tilt.add(body,cab,roof);
  for(const sx of[-0.7,0.7]){const hl=new THREE.Mesh(cg.lamp,headMat);hl.position.set(sx,0.72,2.2);const tl=new THREE.Mesh(cg.lamp,tailMat);tl.position.set(sx,0.78,-2.2);tilt.add(hl,tl);}
  const wheels=[];
  for(const[x,z,front]of[[-1,1.4,true],[1,1.4,true],[-1,-1.4,false],[1,-1.4,false]]){
    const pivot=new THREE.Group();pivot.position.set(x,0.38,z);const w=new THREE.Mesh(cg.wheel,tireMat);pivot.add(w);root.add(pivot);wheels.push({pivot,w,front});
  }
  root.userData={tilt,wheels};return root;
}
const CAR_COLORS=[0xd62839,0x2a6fdb,0xf2c230,0xeeeeee,0x1d1d1d,0x2fa66a,0xff7a1a,0x8a3ffc,0x16c5c5,0xc0c0c8];

