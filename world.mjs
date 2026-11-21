import * as THREE from 'three';

const M = {
  brick: new THREE.MeshStandardMaterial({ color: 0x8a4a38, roughness: .9 }),
  cream: new THREE.MeshStandardMaterial({ color: 0xe8d9b0, roughness: .85 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xd4a437, metalness: .6, roughness: .35 }),
  teal: new THREE.MeshStandardMaterial({ color: 0x2f7f7a, roughness: .7 }),
  blue: new THREE.MeshStandardMaterial({ color: 0x274b73, roughness: .8 }),
  asphalt: new THREE.MeshStandardMaterial({ color: 0x3a3a40, roughness: 1 }),
  sidewalk: new THREE.MeshStandardMaterial({ color: 0xb9a98c, roughness: 1 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf2ead6, roughness: .8 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fd4d8, metalness: .4, roughness: .2 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2a2320, roughness: .9 }),
  gold2: new THREE.MeshStandardMaterial({ color: 0xc98f2e, metalness: .5, roughness: .4 }),
};
const box = (w, h, d, mat, x, y, z, parent, colliders, collide = true) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  if (collide && colliders) colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  return m;
};
const signTex = (text, bg, fg) => {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 128);
  g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(10, 10, 492, 108);
  g.fillStyle = fg; g.font = 'bold 52px Georgia'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
};

export function buildScenery(scene) {
  const colliders = [];
  // ground
  box(9, 0.2, 76, M.asphalt, 0, 0, 0, scene, null, false);
  box(4, 0.25, 76, M.sidewalk, -6.5, 0.1, 0, scene, null, false);
  box(4, 0.25, 76, M.sidewalk, 6.5, 0.1, 0, scene, null, false);
  // crosswalks (zebra-free: just bands)
  for (const z of [-15, 15]) for (let i = 0; i < 6; i++) box(1.1, 0.02, 0.5, M.white, -3.6 + i * 1.45, 0.12, z, scene, null, false);
  // storefronts
  const signs = [
    { text: 'Crown Lunch Counter', bg: '#274b73', fg: '#e8d9b0' },
    { text: 'Walker Tailoring', bg: '#8a4a38', fg: '#f2ead6' },
    { text: 'Heaviest Corner Drug Co', bg: '#2f7f7a', fg: '#f2ead6' },
    { text: 'Birmingham Ledger', bg: '#2a2320', fg: '#d4a437' },
  ];
  let si = 0;
  for (const side of [-1, 1]) {
    let z = -36;
    while (z < 36) {
      const w = 6 + Math.random() * 4;
      const h = 6 + Math.random() * 3;
      const cx = side * 12.5;
      box(8, h, w, M.brick, cx, h / 2, z + w / 2, scene, colliders);
      box(8.4, 0.6, w + 0.4, M.cream, cx, h + 0.3, z + w / 2, scene, null, false);
      // cornice band
      box(8.5, 0.35, w + 0.5, M.gold, cx, h + 0.7, z + w / 2, scene, null, false);
      // teal awning
      const awn = box(3.2, 0.25, w * 0.8, M.teal, side * 7.9, 3.6, z + w / 2, scene, null, false);
      awn.rotation.z = side * -0.18;
      // banded windows
      for (let k = 0; k < 3; k++) box(0.15, 1.6, w * 0.22, M.glass, side * 8.42, 2.2, z + w * (0.2 + k * 0.3), scene, null, false);
      // door
      box(0.2, 2.6, 1.4, M.dark, side * 8.42, 1.3, z + w * 0.5, scene, null, false);
      // sign
      const s = signs[si++ % signs.length];
      const tex = signTex(s.text, s.bg, s.fg);
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.1, w * 0.85), new THREE.MeshStandardMaterial({ map: tex, roughness: .6 }));
      sign.position.set(side * 8.32, 4.6, z + w / 2);
      scene.add(sign);
      // corner lamp
      box(0.25, 4.4, 0.25, M.dark, side * 5.2, 2.2, z + 0.4, scene, colliders);
      box(0.5, 0.5, 0.5, M.gold, side * 5.2, 4.6, z + 0.4, scene, null, false);
      z += w + 0.6;
    }
  }
  // parked period car
  const car = new THREE.Group();
  box(2.2, 0.9, 4.6, M.blue, 0, 0.75, 0, car, null, false);
  box(1.8, 0.7, 2.4, M.cream, 0, 1.45, -0.3, car, null, false);
  box(2.3, 0.25, 0.6, M.gold, 0, 0.45, 2.2, car, null, false);
  for (const [x, z] of [[-0.95, 1.5], [0.95, 1.5], [-0.95, -1.5], [0.95, -1.5]])
    box(0.35, 0.35, 0.35, M.dark, x, 0.35, z, car, null, false);
  car.position.set(3.2, 0, -8);
  scene.add(car);
  colliders.push({ minX: 2.1, maxX: 4.3, minZ: -10.3, maxZ: -5.7 });
  return colliders;
}
export function buildWorld(scene) {
  const colliders = buildScenery(scene);

  // shared geometry
  const headGeo = new THREE.SphereGeometry(0.16, 10, 8);
  const brimGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.04, 12);
  const topGeo = new THREE.CylinderGeometry(0.15, 0.17, 0.18, 12);
  const torsoGeo = new THREE.CylinderGeometry(0.16, 0.22, 0.55, 10);
  const limbGeo = new THREE.CylinderGeometry(0.06, 0.05, 0.42, 6);
  const armGeo = new THREE.CylinderGeometry(0.05, 0.045, 0.4, 6);
  const parcelGeo = new THREE.BoxGeometry(0.22, 0.16, 0.14);
  const broomGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.9, 6);
  const broomHeadGeo = new THREE.BoxGeometry(0.3, 0.08, 0.12);

  const mat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });

  function part(geo, material, x, y, z) {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    m.castShadow = true;
    return m;
  }

  function makeActor(a) {
    const g = new THREE.Group();
    const coat = mat(a.color);
    const skin = mat(0xe8c39a);
    const dark = mat(0x2b2b33);

    const torso = part(torsoGeo, coat, 0, 0.95, 0);
    const head = part(headGeo, skin, 0, 1.42, 0);
    const brim = part(brimGeo, dark, 0, 1.52, 0);
    const top = part(topGeo, dark, 0, 1.62, 0);
    g.add(torso, head, brim, top);

    const armL = part(armGeo, coat, -0.26, 1.12, 0);
    const armR = part(armGeo, coat, 0.26, 1.12, 0);
    armL.geometry = armGeo;
    armL.position.set(-0.26, 1.12, 0);
    armR.position.set(0.26, 1.12, 0);
    g.add(armL, armR);

    const legL = part(limbGeo, dark, -0.12, 0.45, 0);
    const legR = part(limbGeo, dark, 0.12, 0.45, 0);
    g.add(legL, legR);

    // props per pose
    const broom = new THREE.Group();
    const stick = part(broomGeo, mat(0x8a5a2b), 0, 0, 0);
    const headB = part(broomHeadGeo, mat(0xd9b06a), 0, -0.45, 0);
    broom.add(stick, headB);
    broom.position.set(0.35, 0.55, 0.15);
    broom.rotation.z = 0.5;
    broom.visible = a.pose === 'sweep';
    g.add(broom);
    const parcel = part(parcelGeo, mat(0xc9a06a), 0.3, 1.05, 0.25);
    parcel.visible = a.pose === 'deliver';
    g.add(parcel);

    g.position.set(a.x, 0, a.z);
    g.rotation.y = a.yaw;
    scene.add(g);
    return { group: g, armL, armR, legL, legR, broom, parcel, actor: a };
  }

  const figures = [];
  function syncActors(newActors) {
    for (const f of figures) scene.remove(f.group);
    figures.length = 0;
    for (const a of newActors) figures.push(makeActor(a));
  }

  function update(c) {
    if (c.actors.length !== figures.length || c.actors.some((a, i) => a.x !== figures[i].actor.x || a.z !== figures[i].actor.z || a.pose !== figures[i].actor.pose)) {
      syncActors(c.actors);
    }
    const t = performance.now() * 0.001;
    for (const f of figures) {
      const p = f.actor.phase;
      const moving = f.actor.pose === 'walk' || f.actor.pose === 'deliver';
      const swing = moving ? Math.sin(t * 6 + p) * 0.5 : 0;
      f.legL.rotation.x = swing;
      f.legR.rotation.x = -swing;
      f.armL.rotation.x = -swing * 0.8;
      f.broom.visible = f.actor.pose === 'sweep';
      f.parcel.visible = f.actor.pose === 'deliver';
      if (f.actor.pose === 'sweep') {
        f.armR.rotation.x = 0.6 + Math.sin(t * 4 + p) * 0.35;
        f.broom.rotation.y = Math.sin(t * 4 + p) * 0.4;
      } else if (f.actor.pose === 'deliver') {
        f.armR.rotation.x = -0.9 + Math.sin(t * 2 + p) * 0.15;
        f.parcel.position.y = 1.05 + Math.sin(t * 3 + p) * 0.03;
      } else {
        f.armR.rotation.x = Math.sin(t * 1.5 + p) * 0.1;
      }
      f.group.position.set(f.actor.x, 0, f.actor.z);
      f.group.rotation.y = f.actor.yaw;
    }
  }

  return { colliders, update };
}
