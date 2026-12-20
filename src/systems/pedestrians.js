/**
 * pedestrians.js — instanced 1929 figures walking the sidewalks of
 * avenue-class streets. Each figure reads as a period pedestrian at a
 * distance: a tapered long coat, a shoulder slab, a head, a fedora or
 * cloche hat, swinging arms, and shoes peeking from the coat hem — nine
 * shared primitives, one InstancedMesh per part so draw calls stay
 * constant no matter how many people are on the sidewalk. Density,
 * routes, spawn counts, and the exported update(dt, elapsed) contract
 * are unchanged in shape from the previous system; this pass raises
 * density, adds standing conversation knots / newsboys / streetcar-stop
 * waiting knots (same instanced families, COUNT just grows), and keeps
 * walkers out of the railroad corridor except at its legal crossings.
 */
import {stepStartle,walkingClearance} from '../gameplay/street-reactions.mjs';
import { createStreetContact, inRoad, SIDEWALK_HEIGHT } from '../engine/street-layout.js';
import { createStreetCharacters, in20thStreetBlock, inHeaviestCorner } from '../engine/street-characters.js';
import { createWindowVisit } from './window-visit.mjs';
import { createCrossingAttention, updateCrossingAttention } from '../engine/crossing-attention.mjs';
import { createSidewalkWalker, sidewalkCircuit } from './sidewalk-circuit.mjs';
import { createRainShelter, SEEK_SHELTER_RAIN } from './rain-shelter.mjs';

export function startPedestrians(ctx) {
  const { THREE, scene, plan, getDayPhase } = ctx;
  const walkStreets = plan.streets || [];
  const highDetail = ctx.camera && walkStreets.some(street => street.name === '20th Street North')
    ? createStreetCharacters(ctx) : null;
  const streetHeight = highDetail && ctx.crossings?.length ? createStreetContact(scene,0) : null;

  // --- Railroad corridor guard: walkers must never cross the corridor band
  // z 78..318 (between x -520..520) except through 20th St, 18th St, or the
  // two viaduct decks. The plan already keeps most avenues out of the band;
  // this splits any route segment that would still cross it illegally.
  const CORRIDOR_Z0 = 78, CORRIDOR_Z1 = 318;
  const CORRIDOR_X0 = -520, CORRIDOR_X1 = 520;
  const CORRIDOR_GAPS = [[-8, 8], [232, 248], [-127, -113], [-247, -233]];
  function segCrossesCorridorIllegally(a, b) {
    const zMin = Math.min(a[1], b[1]), zMax = Math.max(a[1], b[1]);
    if (zMax <= CORRIDOR_Z0 || zMin >= CORRIDOR_Z1) return false;
    const xMin = Math.min(a[0], b[0]), xMax = Math.max(a[0], b[0]);
    if (xMax <= CORRIDOR_X0 || xMin >= CORRIDOR_X1) return false;
    for (const [gx0, gx1] of CORRIDOR_GAPS) {
      if (xMin >= gx0 && xMax <= gx1) return false;
    }
    return true;
  }

  const routes = [];
  for (const st of walkStreets) {
    const rawPts = st.path;
    if (!rawPts || rawPts.length < 2) continue;
    // Split into runs, breaking wherever a segment would cross the corridor
    // outside the legal gaps.
    let run = [rawPts[0]];
    const runs = [];
    for (let i = 0; i < rawPts.length - 1; i++) {
      const a = rawPts[i], b = rawPts[i + 1];
      if (segCrossesCorridorIllegally(a, b)) {
        if (run.length >= 2) runs.push(run);
        run = [b];
      } else {
        run.push(b);
      }
    }
    if (run.length >= 2) runs.push(run);

    for (const r of runs) {
      const pts = r.map(([x, z]) => new THREE.Vector3(x, 0, z));
      let total = 0;
      const segLens = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const l = pts[i].distanceTo(pts[i + 1]);
        segLens.push(l);
        total += l;
      }
      if (total <= 0) continue;
      // True geometric midpoint (by distance along the run), so density
      // reads correctly against the Heaviest Corner at the origin.
      let dHalf = total / 2, mi = 0;
      while (mi < segLens.length - 1 && dHalf > segLens[mi]) { dHalf -= segLens[mi]; mi++; }
      const midSegLen = segLens[mi] || 1;
      const midT = midSegLen > 0 ? dHalf / midSegLen : 0;
      const midX = pts[mi].x + (pts[mi + 1].x - pts[mi].x) * midT;
      const midZ = pts[mi].z + (pts[mi + 1].z - pts[mi].z) * midT;
      const centerDist = Math.hypot(midX, midZ);
      const density = centerDist < 350 ? 40 : centerDist < 700 ? 16 : 5; // per km per side
      routes.push({ pts, segLens, total, width: st.width || 18, density });
    }
  }

  // --- Tier 1: density with a hard walker cap -----------------------------
  const WALK_CAP = 900;
  const routeSideCounts = routes.map((route) =>
    Math.max(1, Math.round((route.total / 1000) * route.density))
  );
  const routeSum = routeSideCounts.reduce((a, b) => a + b, 0) * 2; // two sides per route
  const capScale = routeSum > WALK_CAP ? WALK_CAP / routeSum : 1;

  // Small seeded LCG so per-walker variety (speed, scale, palette) is
  // deterministic across runs without extra stored state.
  let seed = 20200;
  function rand() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  }

  const people = [];
  routes.forEach((route, ri) => {
    const perSide = Math.max(1, Math.round(routeSideCounts[ri] * capScale));
    for (const side of [1, -1]) {
      for (let i = 0; i < perSide; i++) {
        const roll = rand();
        // Geometry is authored at true size (1.75 m man); scale is just
        // natural variation around 1.
        let scale = 0.97 + rand() * 0.08;
        if (roll < 0.02) scale = 0.6; // child, paired near the previous walker below
        else if (roll < 0.12) scale = 0.9 + rand() * 0.05; // shorter silhouette (~12% overall)
        const baseDist = (route.total / perSide) * i + rand() * 8;
        const prev = people[people.length - 1];
        const dist = scale === 0.6 && prev && prev.route === route && prev.side === side
          ? prev.dist + (rand() < 0.5 ? 1 : -1) * 1.1
          : baseDist;
        const paired = prev?.route===route && prev.side===side && !prev.paired && (scale===.6 || i%9===4);
        const baseSpeed = 1.02 + rand() * 0.55;
        const speedVar = 0.75 + rand() * 0.5; // +/-25% seeded variation, stored alongside speed
        people.push({
          route, side,
          paired, dist:paired ? prev.dist+.21 : dist,
          speed: paired ? prev.speed : baseSpeed * speedVar,
          speedVar,
          dir: paired ? prev.dir : (rand() < 0.5 ? 1 : -1),
          bob: rand() * Math.PI * 2,
          paletteIdx: Math.floor(rand() * 8),
          hatStyle: rand() < 0.5 ? 0 : 1, // 0 fedora (brim+crown), 1 cloche (round cap)
          hatDark: rand() < 0.6,
          scale,
          standing: false,
          prop: false,
          x: 0, z: 0,
          facing: 0,
        });
      }
    }
  });

  // --- Tier 2: purposeful standing clusters -------------------------------
  function distToRoute(x, z, route) {
    let best = Infinity;
    for (let i = 0; i < route.pts.length - 1; i++) {
      const a = route.pts[i], b = route.pts[i + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const len2 = abx * abx + abz * abz || 1;
      let t = ((x - a.x) * abx + (z - a.z) * abz) / len2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
      if (d < best) best = d;
    }
    return best;
  }
  function nearAnyRoute(x, z, maxDist) {
    for (const route of routes) {
      if (distToRoute(x, z, route) <= maxDist) return true;
    }
    return false;
  }
  function addStandingFigure(x, z, facing, scale, appearance = {}) {
    people.push({
      route: null, side: 1, dist: 0, speed: 0, speedVar: 1, dir: 1,
      bob: rand() * Math.PI * 2,
      paletteIdx: Number.isInteger(appearance.paletteIdx) && appearance.paletteIdx >= 0 && appearance.paletteIdx < 8 ? appearance.paletteIdx : Math.floor(rand() * 8),
      hatStyle: appearance.hatStyle === 0 || appearance.hatStyle === 1 ? appearance.hatStyle : rand() < 0.5 ? 0 : 1,
      hatDark: appearance.hatDark ?? rand() < 0.6,
      scale, standing: true, prop: false,
      trimColor: Number.isInteger(appearance.trimColor) && appearance.trimColor >= 0 && appearance.trimColor <= 0xffffff ? appearance.trimColor : null,
      x, z, facing, actor: Array.isArray(appearance.position) ? appearance : null,
      crossingRequest: appearance.crossingRequest,
      crossingAttention: appearance.crossingAttention,
      streetHeight: appearance.crossingRequest ? streetHeight : null,
    });
  }
  function addStandingCluster(cx, cz, count, radius) {
    for (let i = 0; i < count; i++) {
      const theta = (i / count) * Math.PI * 2 + rand() * 0.5;
      const x = cx + Math.cos(theta) * radius;
      const z = cz + Math.sin(theta) * radius;
      const facing = Math.atan2(cx - x, cz - z); // face inward, toward the knot's center
      const scale = rand() < 0.25 ? 0.82 : 1.0;
      addStandingFigure(x, z, facing, scale);
    }
  }

  // Corner conversation knots — loose circles of 3-5 standing figures.
  const CORNER_CLUSTERS = [[0, 0], [-120, 0], [120, 0], [0, -140], [-120, -140], [240, 0]];
  for (const [cx, cz] of CORNER_CLUSTERS) {
    if (!nearAnyRoute(cx, cz, 60)) continue; // skip corners outside routes' reach
    const n = 3 + Math.floor(rand() * 3); // 3-5
    addStandingCluster(cx, cz, n, 0.9 + rand() * 0.4);
  }

  // Newsboys with a tiny paper stack beside them. The stack reuses the
  // shoulder-box instanced part at a small scale (one small box, merged into
  // the existing family) — every other part of that instance slot is scaled
  // to zero and stowed below grade, matching the file's existing hide idiom.
  function addNewsboy(nx, nz) {
    addStandingFigure(nx, nz, rand() * Math.PI * 2, 0.55);
    people.push({
      route: null, side: 1, dist: 0, speed: 0, speedVar: 1, dir: 1,
      bob: 0, paletteIdx: 5, hatStyle: 0, hatDark: true,
      scale: 0.55, standing: true, prop: true,
      x: nx + 0.5, z: nz + 0.35, facing: 0,
    });
  }
  addNewsboy(-108, 6);

  // Waiting knots at the 4 nearest downtown streetcar stops (coordinates
  // read from streetcars.js's own line paths: the Red Line's downtown leg
  // and the shared Avondale Local / Bessemer Limited terminus point).
  const DOWNTOWN_STOPS = [[0, -100], [0, 140], [-60, -140], [0, 200]];
  for (const [sx, sz] of DOWNTOWN_STOPS) {
    const n = 2 + Math.floor(rand() * 3); // 2-4
    addStandingCluster(sx + 2.5, sz + 2.5, n, 0.7 + rand() * 0.3);
  }

  // Declarative stationary characters share every existing instanced part.
  // Capacity is sized from all declarations, without a separate actor renderer.
  for (const actor of ctx.characters || []) {
    if (!Array.isArray(actor.position) || actor.position.length !== 2 || !actor.position.every(Number.isFinite)) continue;
    const yaw = Number.isFinite(actor.yawDeg) ? actor.yawDeg * Math.PI / 180 : 0;
    const scale = Number.isFinite(actor.scale) && actor.scale > 0 ? actor.scale : 1;
    addStandingFigure(actor.position[0], actor.position[1], yaw, scale, actor);
  }
  const blockWalkers = [];
  if (streetHeight) {
    const circuits=new Map([-1,1].map(side=>[side,sidewalkCircuit(ctx.crossings,side)]));
    for (const [id,side,start,scale,speed,model,paletteIdx,shop,linger,umbrella] of [
      ['west-street-worker',-1,{z:24.85},1.04,1.24,'street-worker',1,null,null,0x353846],
      ['crown-window-shopper',-1,{z:42},.99,1.01,'bank-clerk',5,'lunch',2.76],
      ['drugstore-window-shopper',1,{z:42.8},.98,1.08,'shopkeeper',2,'chemist',2.94],
      ['walker-window-shopper',1,{z:30},.95,1.08,'shopkeeper',4,'tailor',3.42],
      ['east-street-clerk',1,{before:'south'},1.01,1.18,'bank-clerk',6,null,null,0x29444b],
      ['office-messenger',1,{z:48.2},1.02,1.14,'bank-clerk',3,null,null,0x613530],
    ]) {
      const circuit=circuits.get(side);
      if (!circuit) continue;
      const journey=createSidewalkWalker(circuit,speed,start);
      const {x,z}=journey.pose.point;
      const displayWindow=ctx.shopCounters?.find(counter=>counter.kind===shop)?.displayWindow;
      const shelter=ctx.storefrontShelters?.find(awning=>awning.kind===shop);
      const person={
        id,journey,scale,speed,walkingBlock:true,model,paletteIdx,streetHeight,
        crossingRequest:journey.request, crossingAttention:createCrossingAttention(),
        visit:displayWindow && createWindowVisit(displayWindow,circuit.laneX,speed,linger),
        shelter:shelter && createRainShelter(shelter,circuit.laneX,speed),
        umbrella:umbrella && {color:umbrella,amount:0,threshold:.36+.04*(paletteIdx%3)},
        sidestep:0,bob:rand()*Math.PI*2,hatStyle:model==='shopkeeper' ? 1 : 0,
        hatDark:true,standing:false,prop:false,x,z,floor:streetHeight(x,z),
      };
      person.blocked=(x,z,radius)=>{
        const eye=ctx.camera.position;
        return (eye.y<2.38 && Math.hypot(eye.x-x,eye.z-z)<radius)
          || blockWalkers.some(other=>other!==person && Math.hypot(other.x-x,other.z-z)<radius);
      };
      person.following=(x,z,heading)=>blockWalkers.some(other=>other!==person
        && Math.hypot(other.x-x,other.z-z)<.73
        && Math.cos((other.facing ?? other.journey.pose.heading)-heading)>.25);
      ctx.crossingVisitors.push(journey.request);
      blockWalkers.push(person);
      people.push(person);
    }
  }
  const COUNT = Math.max(1, people.length);

  // --- geometry: a handful of shared primitives, ~9 per figure -----------
  // Anatomy v3: an articulated figure built at true size (1.75 m man).
  // Torso+coat over a flared skirt, sloped shoulders, hip-pivoting thighs
  // with knee flexion, counter-swinging elbow-bent arms — a walking
  // person, not a bell on a stick. All parts remain instanced families.
  const coatGeo = new THREE.CylinderGeometry(0.15, 0.19, 0.52, 8);      // chest to hip
  const skirtGeo = new THREE.CylinderGeometry(.19,.223,.34,12).scale(1,1,.72);    // coat flare to the knee
  const shoulderGeo = new THREE.BoxGeometry(0.42, 0.13, 0.22);
  const headGeo = new THREE.SphereGeometry(.116, 10, 8).scale(.79,1,.91);
  const brimGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.028, 10);
  const crownGeo = new THREE.CylinderGeometry(0.088, 0.106, 0.16, 8);
  const armUGeo = new THREE.CylinderGeometry(0.041, 0.045, 0.3, 6);     // shoulder to elbow
  const armLGeo = new THREE.CylinderGeometry(0.034, 0.039, 0.28, 6);    // elbow to hand
  const thighGeo = new THREE.CylinderGeometry(0.062, 0.055, 0.42, 6);
  const calfGeo = new THREE.CylinderGeometry(0.048, 0.042, 0.4, 6);
  const shoeGeo = new THREE.BoxGeometry(0.09, 0.07, 0.25);

  // --- materials: muted period coat tones + trim, palette-consistent -----
  // + charcoal (0x2e2e2e) and dust brown (0x7a6248) for Tier 1 variety.
  const coatPalette = [0x3a3a3a, 0x232c3d, 0x4a1f22, 0x4b4a34, 0x6e6a5f, 0x40301f, 0x2e2e2e, 0x7a6248];
  const hatPalette = [0x141414, 0x2c2018];
  const coatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.02, vertexColors: true });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xd9b48f, roughness: 0.8, metalness: 0.0 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.02, vertexColors: true });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0x171310, roughness: 0.7, metalness: 0.05 });
  const trouserMat = new THREE.MeshStandardMaterial({ color: 0x35322c, roughness: 0.85, metalness: 0.02 });

  const coatMesh = new THREE.InstancedMesh(coatGeo, coatMat, COUNT);
  const skirtMesh = new THREE.InstancedMesh(skirtGeo, coatMat, COUNT);
  const shoulderMesh = new THREE.InstancedMesh(shoulderGeo, coatMat, COUNT);
  const headMesh = new THREE.InstancedMesh(headGeo, headMat, COUNT);
  const brimMesh = new THREE.InstancedMesh(brimGeo, hatMat, COUNT);
  const crownMesh = new THREE.InstancedMesh(crownGeo, hatMat, COUNT);
  const armMesh = new THREE.InstancedMesh(armUGeo, coatMat, COUNT * 2);
  const armLMesh = new THREE.InstancedMesh(armLGeo, coatMat, COUNT * 2);
  const thighMesh = new THREE.InstancedMesh(thighGeo, trouserMat, COUNT * 2);
  const calfMesh = new THREE.InstancedMesh(calfGeo, trouserMat, COUNT * 2);
  const shoeMesh = new THREE.InstancedMesh(shoeGeo, shoeMat, COUNT * 2);

  for (let i = 0; i < COUNT; i++) {
    const p = people[i];
    const cc = new THREE.Color(coatPalette[p ? p.paletteIdx : 0]);
    coatMesh.setColorAt(i, cc);
    skirtMesh.setColorAt(i, cc);
    shoulderMesh.setColorAt(i, p?.trimColor != null ? new THREE.Color(p.trimColor) : cc);
    armMesh.setColorAt(i * 2, cc);
    armMesh.setColorAt(i * 2 + 1, cc);
    armLMesh.setColorAt(i * 2, cc);
    armLMesh.setColorAt(i * 2 + 1, cc);
    const hc = new THREE.Color(hatPalette[p && p.hatDark ? 0 : 1]);
    brimMesh.setColorAt(i, hc);
    crownMesh.setColorAt(i, hc);
  }
  if (coatMesh.instanceColor) coatMesh.instanceColor.needsUpdate = true;
  if (shoulderMesh.instanceColor) shoulderMesh.instanceColor.needsUpdate = true;
  if (armMesh.instanceColor) armMesh.instanceColor.needsUpdate = true;
  if (skirtMesh.instanceColor) skirtMesh.instanceColor.needsUpdate = true;
  if (armLMesh.instanceColor) armLMesh.instanceColor.needsUpdate = true;
  if (brimMesh.instanceColor) brimMesh.instanceColor.needsUpdate = true;
  if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;

  const singleParts = [coatMesh, skirtMesh, shoulderMesh, headMesh, brimMesh, crownMesh];
  const pairedParts = [armMesh, armLMesh, thighMesh, calfMesh, shoeMesh];
  scene.add(...singleParts, ...pairedParts);

  // Hundreds of instanced body pieces deliberately skip the sun shadow map
  // to protect frame time. One instanced soft decal restores the essential
  // shoe-to-ground contact cue for the whole crowd in a single draw call.
  const shadowSize = 64;
  const shadowPixels = new Uint8Array(shadowSize * shadowSize * 4);
  for (let y = 0; y < shadowSize; y++) {
    for (let x = 0; x < shadowSize; x++) {
      const dx = (x + .5) / shadowSize * 2 - 1;
      const dy = (y + .5) / shadowSize * 2 - 1;
      const radius = Math.min(1, Math.hypot(dx,dy));
      const alpha = Math.round(255 * .58 * Math.pow(1 - radius, 1.65));
      const offset = (y * shadowSize + x) * 4;
      shadowPixels[offset] = shadowPixels[offset + 1] = shadowPixels[offset + 2] = 0;
      shadowPixels[offset + 3] = alpha;
    }
  }
  const shadowTexture = new THREE.DataTexture(shadowPixels, shadowSize, shadowSize, THREE.RGBAFormat);
  shadowTexture.needsUpdate = true;
  const shadowMaterial = new THREE.MeshBasicMaterial({
    map: shadowTexture, transparent: true, opacity: .91,
    depthWrite: false, toneMapped: false, polygonOffset: true,
    polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const shadowGeometry = new THREE.PlaneGeometry(1, .52);
  shadowGeometry.rotateX(-Math.PI / 2);
  const shadowMesh = new THREE.InstancedMesh(shadowGeometry, shadowMaterial, COUNT);
  shadowMesh.name = 'Pedestrian contact shadows';
  shadowMesh.userData.noShadow = true;
  scene.add(shadowMesh);
  const shadowScale = new THREE.Vector3();

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qP = new THREE.Quaternion();
  const qJ = new THREE.Quaternion();
  const X_AXIS = new THREE.Vector3(1, 0, 0);
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const sHidden = new THREE.Vector3(0, 0, 0);
  const sCloche = new THREE.Vector3(1.15, 1.3, 1.15);
  const sBody = new THREE.Vector3(1, 1, 1);
  const sHat = new THREE.Vector3(1, 1, 1);
  const sProp = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const segDir = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function sample(route, dist, loop) {
    let d = loop ? ((dist % route.total) + route.total) % route.total
      : THREE.MathUtils.clamp(dist, 0, route.total);
    let i = 0;
    while (i < route.segLens.length && d > route.segLens[i]) {
      d -= route.segLens[i];
      i++;
    }
    i = Math.min(i, route.segLens.length - 1);
    const a = route.pts[i];
    const b = route.pts[i + 1];
    const segLen = route.segLens[i] || 1;
    const t = segLen > 0 ? d / segLen : 0;
    pos.lerpVectors(a, b, t);
    segDir.subVectors(b, a).normalize();
  }

  let walkingTime=0;
  // getDayPhase reserved for future day/night pedestrian density tuning.
  void getDayPhase;
  const vehicle={driving:false,x:0,z:0};
  function react(p,x,z,heading,dt){
    if(p.prop || p.actor || p.crossingRequest?.active || p.shelter?.pose.phase || p.visit?.pose.phase){
      p.recoil=p.alarm=0;return heading;
    }
    if(!vehicle.driving && !p.recoil)return heading;
    const amount=stepStartle(p,vehicle,x,z,dt);
    if(amount<.001){p.recoil=0;return heading;}
    const delta=Math.atan2(-p.awayX,-p.awayZ)-heading;
    return heading+Math.atan2(Math.sin(delta),Math.cos(delta))*amount;
  }
  function retreat(p,x,z){
    if(!p.recoil)return 0;
    const step=p.recoil*.68;
    const nx=x+step*p.awayX,nz=z+step*p.awayZ;
    if(p.blocked?.(nx,nz,.5) || (p.streetHeight && p.streetHeight(nx,nz)<.12))return 0;
    if(!inRoad(x,z,ctx.streetSegments??[]) && inRoad(nx,nz,ctx.streetSegments??[]))return 0;
    for(const box of ctx.controls?.getColliderBoxes?.()??[]){
      if(nx>box.minX-.2 && nx<box.maxX+.2 && nz>box.minZ-.2 && nz<box.maxZ+.2)return 0;
    }
    return step;
  }

  return {
    update(dt, elapsed, rain=0) {
      walkingTime+=dt;
      ctx.driving?.getState(vehicle);
      highDetail?.beginFrame();
      for (let i = 0; i < people.length; i++) {
        const p = people[i];
        let ox, oz, heading;
        if (p.standing) {
          const declared = p.actor;
          const valid = declared && declared.position?.length === 2 && declared.position.every(Number.isFinite);
          ox = valid ? declared.position[0] : p.x;
          oz = valid ? declared.position[1] : p.z;
          heading = valid && Number.isFinite(declared.yawDeg) ? declared.yawDeg * Math.PI / 180 : p.facing;
          if (p.streetHeight) {
            const height = p.streetHeight(ox,oz);
            p.floor = THREE.MathUtils.damp(p.floor ?? height,height,15,dt);
          }
        } else if (p.journey) {
          const journey=p.journey;
          if (p.umbrella) {
            const open=rain>p.umbrella.threshold ? 1 : 0;
            p.umbrella.amount=THREE.MathUtils.damp(p.umbrella.amount,open,open ? 2.7 : 2.0,dt);
          }
          const seekingShelter=rain>SEEK_SHELTER_RAIN && journey.onShopfront && !journey.request.active;
          if (seekingShelter && p.shelter?.enter(p.x,p.z,p.facing ?? journey.pose.heading,
            p.strideSpeed ?? p.speed,p.blocked)) {
            p.visit?.cancel();
            p.sidestep=0;
          }
          if (!p.visit?.pose.phase && !p.shelter?.pose.phase) {
            const previousZ=journey.pose.point.z;
            journey.step(dt,ctx.traffic,p.following);
            if (journey.onShopfront && Math.abs(p.sidestep)<.13 && !(seekingShelter && p.shelter)) {
              p.visit?.enter(previousZ,journey.pose.point.z,p.blocked);
            }
          }
          const shelter=p.shelter?.pose.phase && p.shelter.step(dt,rain,p.blocked);
          const visit=p.visit?.pose.phase && p.visit.step(dt,p.blocked);
          const detour=shelter || visit;
          const step=detour || journey.pose;
          ox=step.point.x;oz=step.point.z;heading=step.heading;
          if (detour && !detour.phase) journey.resumeShopfront(oz);
          if (!detour) {
            const eye=ctx.camera.position;
            const sx=Math.sin(heading), cz=Math.cos(heading);
            const dx=eye.x-ox, dz=eye.z-oz;
            const along=dx*sx+dz*cz, beside=dx*cz-dz*sx;
            const passing=!journey.request.active && eye.y<2.3
              && along>-.95 && along<2.9 && Math.abs(beside)<1.17;
            const offset=passing ? (beside>=0 ? -.89 : .89) : 0;
            const awayFromRoad=offset===0 || p.streetHeight(ox+cz*offset,oz-sx*offset)>.13;
            p.sidestep=THREE.MathUtils.damp(p.sidestep,awayFromRoad?offset:0,passing?7:5,dt);
            ox+=cz*p.sidestep;
            oz-=sx*p.sidestep;
          }
          p.facing ??= heading;
          const turn = THREE.MathUtils.euclideanModulo(heading - p.facing + Math.PI, Math.PI*2) - Math.PI;
          p.facing += turn * (1 - Math.exp(-dt * 9));
          heading = react(p,ox,oz,p.facing,dt);
          if(p.recoil){const step=retreat(p,ox,oz);ox+=p.awayX*step;oz+=p.awayZ*step;}
          const vx=dt>0 ? (ox-p.x)/dt : 0, vz=dt>0 ? (oz-p.z)/dt : 0;
          const request=journey.request;
          request.x=ox;request.z=oz;request.vx=vx;request.vz=vz;
          p.strideSpeed=dt>0 ? Math.hypot(vx,vz) : p.speed;
          p.floor=THREE.MathUtils.damp(p.floor,p.streetHeight(ox,oz),15,dt);
          p.x=ox;p.z=oz;
        } else {
          p.dist += p.speed*p.dir*dt;
          sample(p.route,p.dist,true);
          heading=Math.atan2(segDir.x*p.dir,segDir.z*p.dir);
          const edge=(p.route.width/2+(p.paired?1.26:2))*p.side*p.dir;
          ox=pos.x+segDir.z*edge;
          oz=pos.z-segDir.x*edge;
          // Route walkers pass storefront shoppers on the curb side. Keep
          // crossing reservations and the shoppers' authored paths intact.
          if(in20thStreetBlock(ox,oz) && Math.abs(ox)>11){
            const side=Math.sign(ox);
            let offset=0;
            for(const other of blockWalkers){
              const gap=Math.abs(oz-other.z);
              if(gap>2.6 || Math.abs(ox-other.x)>.85)continue;
              const clearance=side*(ox-other.x)+.79;
              offset=Math.max(offset,clearance*(1-THREE.MathUtils.smoothstep(gap,.75,2.6)));
            }
            p.shopOffset=THREE.MathUtils.damp(p.shopOffset??offset,offset,10,dt);
            ox-=side*Math.min(p.shopOffset,Math.max(0,Math.abs(ox)-11.36));
          }else p.shopOffset=undefined;
        }
        if(!p.journey){
          if(vehicle.onFoot && vehicle.y<2.4 && !p.actor && !p.prop &&
             (p.passOffset>.001 || (Math.abs(ox-vehicle.x)<2 && Math.abs(oz-vehicle.z)<2))){
            walkingClearance(p,vehicle,ox,oz,heading,dt);
            ox=p.clearX;oz=p.clearZ;
          }else p.passOffset=p.passSide=0;
          heading=react(p,ox,oz,heading,dt);
          if(p.recoil){const step=retreat(p,ox,oz);ox+=p.awayX*step;oz+=p.awayZ*step;}
        }
        if (p.crossingAttention) {
          const request = p.crossingRequest;
          updateCrossingAttention(p.crossingAttention,request,heading,ctx.traffic?.carToWatch?.(request),dt);
        }
        const nx = Math.cos(heading);
        const nz = -Math.sin(heading);
        const fwdX = Math.sin(heading), fwdZ = Math.cos(heading);
        const moving = ((!p.standing && (p.strideSpeed ?? p.speed)>.045) || p.actor?.moving===true) ? 1 : 0;
        const stride = moving ? 5.2 : 1.2;
        const walkPhase = walkingTime * stride + p.bob;
        const bobY = 0.02 * Math.sin(walkPhase * 2) * moving + (!moving ? 0.008 * Math.sin(walkPhase) : 0);

        q.setFromAxisAngle(up, heading);
        sBody.set(p.scale, p.scale, p.scale);
        const S = p.scale;
        const onPavement = (in20thStreetBlock(ox,oz) && Math.abs(ox)>11)
          || (inHeaviestCorner(ox,oz) && !inRoad(ox,oz,ctx.streetSegments ?? []));
        const floor = p.floor ?? p.actor?.groundY ?? (onPavement ? SIDEWALK_HEIGHT : 0);
        const groundY = floor + bobY;

        shadowScale.set(.84 * S, 1, 1.58 * S);
        tmpPos.set(ox, floor + .012, oz);
        m.compose(tmpPos, q, shadowScale);
        shadowMesh.setMatrixAt(i, m);

        if (highDetail?.show(i, p, ox, oz, heading, floor, moving, dt)) {
          m.makeScale(0, 0, 0);
          for (const mesh of singleParts) mesh.setMatrixAt(i, m);
          for (const mesh of pairedParts) {
            mesh.setMatrixAt(i*2, m);
            mesh.setMatrixAt(i*2+1, m);
          }
          continue;
        }

        // Joint helper: place a limb segment hanging from a joint with a
        // local-X pitch (radians, + swings the far end forward).
        const placeLimb = (mesh, idx, jx, jy, pitch, len) => {
          qP.setFromAxisAngle(X_AXIS, pitch);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -len / 2, 0).applyQuaternion(qJ);
          tmpPos.set(ox + nx * jx * S + tmpV.x * S, groundY + jy * S + tmpV.y * S, oz + nz * jx * S + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          mesh.setMatrixAt(idx, m);
          return qJ;
        };
        // End of a segment from its joint (for chaining knee/elbow).
        const jointEnd = (jx, jy, pitch, len, out) => {
          qP.setFromAxisAngle(X_AXIS, pitch);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -len, 0).applyQuaternion(qJ);
          out.x = ox + nx * jx * S + tmpV.x * S;
          out.y = groundY + jy * S + tmpV.y * S;
          out.z = oz + nz * jx * S + tmpV.z * S;
        };

        if (p.prop) {
          // Paper stack: only the shoulder-box part draws; every other part
          // for this slot is stowed below grade.
          tmpPos.set(ox, 0.14, oz);
          sProp.set(0.5, 0.35, 0.6);
          m.compose(tmpPos, q, sProp);
          shoulderMesh.setMatrixAt(i, m);
          tmpPos.set(ox, -5, oz);
          m.compose(tmpPos, q, sHidden);
          coatMesh.setMatrixAt(i, m);
          skirtMesh.setMatrixAt(i, m);
          headMesh.setMatrixAt(i, m);
          brimMesh.setMatrixAt(i, m);
          crownMesh.setMatrixAt(i, m);
          for (const k of [i * 2, i * 2 + 1]) {
            armMesh.setMatrixAt(k, m);
            armLMesh.setMatrixAt(k, m);
            thighMesh.setMatrixAt(k, m);
            calfMesh.setMatrixAt(k, m);
            shoeMesh.setMatrixAt(k, m);
          }
          continue;
        }

        // Torso: coat over flared skirt, sloped shoulders, head, hat.
        tmpPos.set(ox, groundY + 1.19 * S, oz);
        m.compose(tmpPos, q, sBody);
        coatMesh.setMatrixAt(i, m);
        const dress=p.hatStyle===1;
        tmpPos.set(ox, groundY + (dress?.722:.833) * S, oz);
        m.compose(tmpPos, q, sProp.set(S,S*(dress?1.38:.73),S));
        skirtMesh.setMatrixAt(i, m);
        tmpPos.set(ox, groundY + 1.42 * S, oz);
        m.compose(tmpPos, q, sBody);
        shoulderMesh.setMatrixAt(i, m);
        tmpPos.set(ox, groundY + 1.6 * S, oz);
        m.compose(tmpPos, q, sBody);
        headMesh.setMatrixAt(i, m);

        const hatY = groundY + 1.69 * S;
        if (p.hatStyle === 0) {
          tmpPos.set(ox, hatY, oz);
          m.compose(tmpPos, q, sBody);
          brimMesh.setMatrixAt(i, m);
          tmpPos.set(ox, hatY + 0.08 * S, oz);
          m.compose(tmpPos, q, sBody);
          crownMesh.setMatrixAt(i, m);
        } else {
          tmpPos.set(ox, hatY, oz);
          m.compose(tmpPos, q, sHidden);
          brimMesh.setMatrixAt(i, m);
          sHat.set(sCloche.x * p.scale, sCloche.y * p.scale, sCloche.z * p.scale);
          tmpPos.set(ox, hatY + 0.04 * S, oz);
          m.compose(tmpPos, q, sHat);
          crownMesh.setMatrixAt(i, m);
        }

        // Gait: legs swing about the hip with knee flexion in the swing
        // phase; arms counter-swing with a standing elbow bend.
        const swingR = moving * 0.5 * Math.sin(walkPhase);
        const swingL = moving * 0.5 * Math.sin(walkPhase + Math.PI);
        const kneeR = moving * 0.6 * Math.max(0, Math.sin(walkPhase - 0.5));
        const kneeL = moving * 0.6 * Math.max(0, Math.sin(walkPhase + Math.PI - 0.5));
        const armR = -swingR * 0.75;
        const armL2 = -swingL * 0.75;
        const elbow = -.21;

        // Right side (lateral +0.1 hip / +0.24 shoulder), then left.
        placeLimb(thighMesh, i * 2, 0.081, 0.875, swingR, 0.42);
        jointEnd(0.081, 0.875, swingR, 0.42, tmpV2);
        {
          qP.setFromAxisAngle(X_AXIS, swingR - kneeR);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -0.2, 0).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, tmpV2.y + tmpV.y * S, tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          calfMesh.setMatrixAt(i * 2, m);
          tmpV.set(0, -0.4, 0.035).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, Math.max(floor+.035*S,tmpV2.y + tmpV.y * S - .02*S), tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          shoeMesh.setMatrixAt(i * 2, m);
        }
        placeLimb(thighMesh, i * 2 + 1, -0.081, 0.875, swingL, 0.42);
        jointEnd(-0.081, 0.875, swingL, 0.42, tmpV2);
        {
          qP.setFromAxisAngle(X_AXIS, swingL - kneeL);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -0.2, 0).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, tmpV2.y + tmpV.y * S, tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          calfMesh.setMatrixAt(i * 2 + 1, m);
          tmpV.set(0, -0.4, 0.035).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, Math.max(floor+.035*S,tmpV2.y + tmpV.y * S - .02*S), tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          shoeMesh.setMatrixAt(i * 2 + 1, m);
        }

        placeLimb(armMesh, i * 2, 0.213, 1.42, armR, 0.3);
        jointEnd(0.213, 1.42, armR, 0.3, tmpV2);
        {
          qP.setFromAxisAngle(X_AXIS, armR + elbow);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -0.14, 0).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, tmpV2.y + tmpV.y * S, tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          armLMesh.setMatrixAt(i * 2, m);
        }
        placeLimb(armMesh, i * 2 + 1, -0.213, 1.42, armL2, 0.3);
        jointEnd(-0.213, 1.42, armL2, 0.3, tmpV2);
        {
          qP.setFromAxisAngle(X_AXIS, armL2 + elbow);
          qJ.copy(q).multiply(qP);
          tmpV.set(0, -0.14, 0).applyQuaternion(qJ);
          tmpPos.set(tmpV2.x + tmpV.x * S, tmpV2.y + tmpV.y * S, tmpV2.z + tmpV.z * S);
          m.compose(tmpPos, qJ, sBody);
          armLMesh.setMatrixAt(i * 2 + 1, m);
        }
      }
      highDetail?.endFrame();
      const n = people.length;
      coatMesh.count = n; skirtMesh.count = n; shoulderMesh.count = n; headMesh.count = n;
      brimMesh.count = n; crownMesh.count = n;
      shadowMesh.count = n;
      armMesh.count = n * 2; armLMesh.count = n * 2;
      thighMesh.count = n * 2; calfMesh.count = n * 2; shoeMesh.count = n * 2;
      for (const mm of [coatMesh, skirtMesh, shoulderMesh, headMesh, brimMesh, crownMesh, armMesh, armLMesh, thighMesh, calfMesh, shoeMesh]) {
        mm.instanceMatrix.needsUpdate = true;
      }
      shadowMesh.instanceMatrix.needsUpdate = true;
    },
  };
}
