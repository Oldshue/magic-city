/** Period traffic with lane spacing, and right-of-way at First and 20th. */
import {createScatter} from '../engine/light-scatter.js';
import { applySedanRide, buildPeriodSedan, updateSedanWheels } from '../engine/period-sedan.js';
import { FORD_TUDOR, hitsMovingObstacle, LARGE_SEDAN, setCarBounds, stepSedanRide } from '../engine/vehicle-motion.mjs';
import { createDriverPerformer } from '../engine/driver-performer.js';
import { ROAD_HEIGHT } from '../engine/street-layout.js';
import { createVehicleShadowBatch } from '../engine/vehicle-shadows.js';
import { crossingVehicleScore } from '../engine/crossing-attention.mjs';
import { advanceTraffic, blockerGap, canEnterCrosswalk, HEAVIEST_CORNER_CROSSWALK, junctionGap, lanePosition, makeJunction, reserveJunction, speedBefore, wrapDistance } from '../engine/traffic-motion.mjs';

export function startTraffic(ctx) {
  const { THREE, scene, plan, getDayPhase, streetReflection } = ctx;
  const avenues = (plan.streets || []).filter((s) => s.class === 'avenue');
  const has20thStreet = avenues.some(street => street.name === '20th Street North');
  const beams=createScatter(scene,96,'Passing headlamps');
  const routes = [];
  for (const st of avenues) {
    const pts = st.path.map(([x, z]) => new THREE.Vector3(x, 0, z));
    if (pts.length < 2) continue;
    let total = 0;
    const segLens = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const l = pts[i].distanceTo(pts[i + 1]);
      segLens.push(l);
      total += l;
    }
    if (total <= 0) continue;
    routes.push({ name:st.name, pts, segLens, total, width:st.width || 18 });
  }

  const junction = makeJunction(routes.find(route=>route.name === '20th Street North'),
    routes.find(route=>route.name === '1st Avenue North'),HEAVIEST_CORNER_CROSSWALK);
  const CARS_PER_LANE_KM = 5;
  const instances = [];
  for (const route of routes) {
    const laneOffset = Math.max(2.2, route.width*.22);
    for (const dir of [1,-1]) {
      const count = Math.max(1,Math.round(route.total/1000 * CARS_PER_LANE_KM));
      const lane = [];
      // Start with an approach on each leg so the first block is active
      // as soon as the player leaves the introduction.
      const start = route.junction
        ? route.junction.at - dir*(dir > 0 ? 36 : 39)
        : Math.random()*20;
      for (let i=0;i<count;i++) {
        const cruise = 6.5 + Math.random()*2.5;
        const configuration = route.junction && (i+routes.indexOf(route)+(dir>0?1:0))%3===1
          ? FORD_TUDOR : LARGE_SEDAN;
        const car = {
          route,dir,laneOffset,cruise,speed:cruise,configuration,
          dist:wrapDistance(start + route.total/count*i,route.total),
          x:0,z:0,heading:0,bodyBox:{},
        };
        lane.push(car);
        instances.push(car);
      }
      for (let i=0;i<lane.length;i++) {
        lane[i].leader = count>1 ? lane[(i+dir+count)%count] : null;
      }
    }
  }

  const junctionTraffic = instances.filter(car => car.route.junction);
  const COUNT = Math.max(1, instances.length);

  // --- Parked rows: static sedans along the curbs of the two main
  // commercial spines (20th St on x=0, 1st Ave on z=0), with gaps and a
  // little angle jitter, clear of the crossing itself.
  const parkedSpots = [];
  {
    const rngP = (() => { let a = 0x1929; return () => { a = (a * 48271) % 0x7fffffff; return a / 0x7fffffff; }; })();
    for (const [axis, fixed, lanes] of [['z', 8.2, [[26, 44], [352, 430], [-210, -30]]], ['x', 8.2, [[24, 150], [-190, -26]]]]) {
      for (const [lo, hi] of lanes) {
        for (let d = lo; d < hi; d += 15) {
          if (rngP() < 0.42) continue; // gaps — no solid wall of cars
          const side = rngP() < 0.5 ? 1 : -1;
          const jitter = (rngP() - 0.5) * 0.12;
          const distance = d + rngP() * 6;
          if (axis === 'z') {
            if (!has20thStreet || d > 50 || d < 14) parkedSpots.push([fixed * side, distance, jitter]);
          } else {
            parkedSpots.push([distance, fixed * side, Math.PI / 2 + jitter]);
          }
        }
      }
    }
  }
  const PARKED = parkedSpots.length;
  const TOTAL = COUNT + PARKED;

  // --- geometry: a 1929 sedan from shared primitives, judged at 3 m ---
  const bodyGeo = new THREE.BoxGeometry(1.44, 0.52, 3.05);
  const hoodGeo = new THREE.BoxGeometry(1.02, 0.46, 1.32);
  const cowlGeo = new THREE.BoxGeometry(1.3, 0.34, 0.5);
  const cabinGeo = new THREE.BoxGeometry(1.46, 0.8, 1.72);
  const roofGeo = new THREE.BoxGeometry(1.54, 0.09, 1.9);
  const visorGeo = new THREE.BoxGeometry(1.5, 0.05, 0.3);
  const boardGeo = new THREE.BoxGeometry(0.28, 0.07, 1.5);
  const radiatorGeo = new THREE.BoxGeometry(0.9, 0.62, 0.16);
  const fenderGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.3, 10, 1, true, Math.PI, Math.PI);
  const wheelGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.22, 12);
  const hubGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.23, 8);
  const lampGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.16, 10);
  const barGeo = new THREE.BoxGeometry(1.12, 0.05, 0.05);
  const bumperGeo = new THREE.BoxGeometry(1.3, 0.07, 0.06);
  const spareGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.11, 12);
  const glowGeo = new THREE.PlaneGeometry(1.6, 2.4);

  // --- materials: three period lacquers + trim, palette-consistent ---
  const lacquer = [0x2e5c3e, 0x23252a, 0x6b2230];
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.35, vertexColors: true });
  const hoodMat = bodyMat;
  const cabinMat = bodyMat;
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.7, metalness: 0.1 });
  const boardMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.65, metalness: 0.25 });
  const fenderMat = new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.45, metalness: 0.3 });
  const radiatorMat = new THREE.MeshStandardMaterial({ color: 0xd7dadd, roughness: 0.18, metalness: 0.88 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.92, metalness: 0.02 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0xd8cfae, roughness: 0.3, metalness: 0.5 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, emissive: 0xfff2c8, emissiveIntensity: 0, roughness: 0.3, metalness: 0.7 });

  const glowTex = makeGlowTexture(THREE);
  const glowMat = new THREE.MeshBasicMaterial({
    map: glowTex, color: 0xffcf8a, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });

  const bodyMesh = new THREE.InstancedMesh(bodyGeo, bodyMat, TOTAL);
  const hoodMesh = new THREE.InstancedMesh(hoodGeo, hoodMat, TOTAL);
  const cowlMesh = new THREE.InstancedMesh(cowlGeo, bodyMat, TOTAL);
  const cabinMesh = new THREE.InstancedMesh(cabinGeo, cabinMat, TOTAL);
  const roofMesh = new THREE.InstancedMesh(roofGeo, roofMat, TOTAL);
  const visorMesh = new THREE.InstancedMesh(visorGeo, roofMat, TOTAL);
  const boardMesh = new THREE.InstancedMesh(boardGeo, boardMat, TOTAL * 2);
  const radiatorMesh = new THREE.InstancedMesh(radiatorGeo, radiatorMat, TOTAL);
  const fenderMesh = new THREE.InstancedMesh(fenderGeo, fenderMat, TOTAL * 4);
  const wheelMesh = new THREE.InstancedMesh(wheelGeo, tireMat, TOTAL * 4);
  const hubMesh = new THREE.InstancedMesh(hubGeo, hubMat, TOTAL * 4);
  const lampMesh = new THREE.InstancedMesh(lampGeo, lampMat, TOTAL * 2);
  const barMesh = new THREE.InstancedMesh(barGeo, boardMat, TOTAL);
  const bumperMesh = new THREE.InstancedMesh(bumperGeo, radiatorMat, TOTAL * 2);
  const spareMesh = new THREE.InstancedMesh(spareGeo, tireMat, TOTAL);
  const glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, TOTAL);
  glowMesh.frustumCulled = false;

  for (let i = 0; i < TOTAL; i++) {
    const c = new THREE.Color(lacquer[i % lacquer.length]);
    bodyMesh.setColorAt(i, c);
    hoodMesh.setColorAt(i, c);
    cowlMesh.setColorAt(i, c);
    cabinMesh.setColorAt(i, c);
  }
  for (const im of [bodyMesh, hoodMesh, cowlMesh, cabinMesh]) {
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
  }

  scene.add(bodyMesh, hoodMesh, cowlMesh, cabinMesh, roofMesh, visorMesh, boardMesh, radiatorMesh, fenderMesh, wheelMesh, hubMesh, lampMesh, barMesh, bumperMesh, spareMesh, glowMesh);

  const detailedTraffic = new THREE.Group();
  detailedTraffic.name = 'Detailed downtown traffic';
  streetReflection?.exclude(detailedTraffic);
  scene.add(detailedTraffic);
  const vehicleShadows=createVehicleShadowBatch(scene,TOTAL,{name:'Traffic sedan'});
  parkedSpots.forEach(([x,z,heading],k)=>vehicleShadows.update(COUNT+k,{
    x,z,heading,configuration:LARGE_SEDAN,
  }));
  vehicleShadows.commit(TOTAL);
  const detailedPools = new Map([LARGE_SEDAN,FORD_TUDOR].map(config=>[config,lacquer.map(()=>[])]));
  const colliders = [];
  const playerCrossingBox = {};
  ctx.controls?.addMovingColliders?.(colliders);
  const player = {};
  const approachingPedestrians = [];
  let playerPosition;

  function makeDetail(color,configuration) {
    const sedan = buildPeriodSedan(lacquer[color],ctx.environment,{powered:false,configuration});
    if (streetReflection) {
      for (const material of sedan.reflective) streetReflection.reflect(material);
    }
    sedan.group.name = 'Passing sedan';
    const motoristColor = [0xb6a185,0x8f8680,0x766353][color];
    createDriverPerformer(sedan.group,{motoristColor}).drive(sedan);
    sedan.group.visible = false;
    detailedTraffic.add(sedan.group);
    return sedan;
  }

  if (junction) {
    for (const [config,pools] of detailedPools) {
      pools.forEach((pool,i)=>pool.push(makeDetail(i,config)));
    }
  }

  function showDetail(car,i,night,dt) {
    const color = i%lacquer.length;
    const pool = detailedPools.get(car.configuration)[color];
    const camera = ctx.camera?.position;
    const nearby = camera && Math.abs(camera.y) < 10
      && (camera.x-car.x)**2 + (camera.z-car.z)**2 < 39**2;
    // Retain detailed moving cars on side streets and beyond the first block.
    const close = nearby && (camera.x-car.x)**2+(camera.z-car.z)**2 < (car.detail ? 24 : 20)**2;
    if (!nearby || (!close && (!car.route.junction || !isOnFirstBlock(car)))) {
      if (car.detail) {
        car.detail.group.visible = false;
        pool.push(car.detail);
        car.detail = null;
      }
      return false;
    }
    if (!car.detail) {
      car.detail = pool.pop() ?? makeDetail(color,car.configuration);
      const wheelAngle = (car.dist / car.configuration.tyreRadius) % (Math.PI * 2);
      for (const wheel of car.detail.wheels) wheel.roll.rotation.x = wheelAngle;
      car.detail.previousSpeed = car.speed;
      car.detail.ride.ready = false;
    }
    const detail = car.detail;
    detail.group.visible = true;
    detail.group.position.set(car.x,ROAD_HEIGHT,car.z);
    detail.group.rotation.y = car.heading;
    detail.group.userData.street = car.route.name;
    detail.group.userData.speed = car.speed;
    detail.group.userData.yielding = car.yielding;
    detail.stopLightMat.emissiveIntensity = car.braking ? 3.0 : night ? .64 : 0;
    detail.headlightMat.emissiveIntensity = night ? 1.75 : .15;
    for (const material of detail.reflective) material.envMapIntensity = material.transparent ? (night ? .54 : 1.22) : (night ? .23 : .69);
    updateSedanWheels(detail, car.travel);
    stepSedanRide(detail.ride, dt ? (car.speed - detail.previousSpeed) / dt : 0, 0, dt);
    detail.previousSpeed = car.speed;
    applySedanRide(detail);
    return true;
  }

  function isOnFirstBlock(car) {
    return Math.abs(car.x-junction.x) < 79 && car.z-junction.z > -45 && car.z-junction.z < 64;
  }

  function updateCollider(car) {
    if (car.route.junction && isOnFirstBlock(car)) {
      colliders.push(setCarBounds(car.bodyBox,car.x,car.z,car.heading,car));
    }
  }

  const legacyParts = [[bodyMesh,1],[hoodMesh,1],[cowlMesh,1],[cabinMesh,1],[roofMesh,1],
    [visorMesh,1],[boardMesh,2],[radiatorMesh,1],[fenderMesh,4],[wheelMesh,4],
    [hubMesh,4],[lampMesh,2],[barMesh,1],[bumperMesh,2],[spareMesh,1]];

  // --- One-time placement of the parked rows (indices COUNT..TOTAL-1). ---
  {
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const qW = new THREE.Quaternion(); const qS = new THREE.Quaternion();
    const one = new THREE.Vector3(1, 1, 1); const t = new THREE.Vector3(); const up = new THREE.Vector3(0, 1, 0);
    const tiltW = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
    const tiltS = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const W_OFF = [[-0.78, 1.35], [0.78, 1.35], [-0.78, -1.3], [0.78, -1.3]];
    parkedSpots.forEach(([ox, oz, heading], k) => {
      const i = COUNT + k;
      const fx = Math.sin(heading), fz = Math.cos(heading);
      const lx = Math.cos(heading), lz = -Math.sin(heading);
      q.setFromAxisAngle(up, heading);
      const put = (mesh, idx, px, py, pz, rot) => {
        t.set(px, py, pz); m.compose(t, rot || q, one); mesh.setMatrixAt(idx, m);
      };
      put(bodyMesh, i, ox, 0.62, oz);
      put(hoodMesh, i, ox + fx * 1.18, 0.85, oz + fz * 1.18);
      put(cowlMesh, i, ox + fx * 0.42, 0.98, oz + fz * 0.42);
      put(cabinMesh, i, ox + fx * -0.55, 1.06, oz + fz * -0.55);
      put(roofMesh, i, ox + fx * -0.55, 1.5, oz + fz * -0.55);
      put(visorMesh, i, ox + fx * 0.42, 1.36, oz + fz * 0.42);
      put(boardMesh, i * 2, ox + lx * -0.86, 0.4, oz + lz * -0.86);
      put(boardMesh, i * 2 + 1, ox + lx * 0.86, 0.4, oz + lz * 0.86);
      put(radiatorMesh, i, ox + fx * 1.86, 0.82, oz + fz * 1.86);
      qW.copy(q).multiply(tiltW);
      for (let w = 0; w < 4; w++) {
        const [wl, wf] = W_OFF[w];
        put(wheelMesh, i * 4 + w, ox + lx * wl + fx * wf, 0.37, oz + lz * wl + fz * wf, qW);
        put(hubMesh, i * 4 + w, ox + lx * wl + fx * wf, 0.37, oz + lz * wl + fz * wf, qW);
        put(fenderMesh, i * 4 + w, ox + lx * wl + fx * wf, 0.42, oz + lz * wl + fz * wf, qW);
      }
      qS.copy(q).multiply(tiltS);
      put(lampMesh, i * 2, ox + lx * -0.42 + fx * 1.98, 1.0, oz + lz * -0.42 + fz * 1.98, qS);
      put(lampMesh, i * 2 + 1, ox + lx * 0.42 + fx * 1.98, 1.0, oz + lz * 0.42 + fz * 1.98, qS);
      put(barMesh, i, ox + fx * 1.98, 1.0, oz + fz * 1.98);
      put(bumperMesh, i * 2, ox + fx * 2.02, 0.46, oz + fz * 2.02);
      put(bumperMesh, i * 2 + 1, ox + fx * -1.72, 0.46, oz + fz * -1.72);
      put(spareMesh, i, ox + fx * -1.68, 0.78, oz + fz * -1.68, qS);
      // glow stays unused for parked cars (index i left identity at origin scale 0)
      t.set(0, -10, 0); m.compose(t, q, one.set(0.001, 0.001, 0.001)); glowMesh.setMatrixAt(i, m); one.set(1, 1, 1);
    });
    for (const im of [bodyMesh, hoodMesh, cowlMesh, cabinMesh, roofMesh, visorMesh, boardMesh, radiatorMesh, fenderMesh, wheelMesh, hubMesh, lampMesh, barMesh, bumperMesh, spareMesh, glowMesh]) {
      im.instanceMatrix.needsUpdate = true;
    }
  }

  // --- scratch objects, allocated once (zero allocation inside update) ---
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qWheel = new THREE.Quaternion();
  const qGlow = new THREE.Quaternion();
  const wheelTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
  const spareTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const qSpare = new THREE.Quaternion();
  const glowTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  const s = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  const segDir = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  // wheel local offsets: [lateral, forward]
  const WHEEL_OFFSETS = [
    [-0.78, 1.35], [0.78, 1.35], [-0.78, -1.3], [0.78, -1.3],
  ];

  function sample(route, dist) {
    let d = dist;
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

  function locate(car) {
    sample(car.route,car.dist);
    car.heading = Math.atan2(segDir.x*car.dir,segDir.z*car.dir);
    [car.x,car.z] = lanePosition(pos.x,pos.z,car.heading,car.laneOffset);
  }

  for (const car of instances) locate(car);

  function stepTraffic(dt) {
    const blocker = ctx.driving?.getState(player) || ctx.camera?.position;
    playerPosition = blocker;
    approachingPedestrians.length=0;
    for (const person of ctx.crossingVisitors ?? []) {
      if (person.active) approachingPedestrians.push(person);
    }
    reserveJunction(junction,instances,blocker,approachingPedestrians);
    for (const car of instances) {
      const crossing = junctionGap(junction,car);
      const clearingJunction = junction?.blocked && junction.owner === car && crossing === Infinity;
      let playerRoom = blockerGap(car, blocker, clearingJunction);
      for (const person of approachingPedestrians) {
        playerRoom = Math.min(playerRoom, blockerGap(car, person, clearingJunction));
      }
      const leadRoom = car.leader
        ? wrapDistance((car.leader.dist-car.dist)*car.dir,car.route.total)-car.configuration.halfLength-car.leader.configuration.halfLength
        : Infinity;
      const room = Math.min(crossing,playerRoom,leadRoom-.75);
      const target = Math.min(car.cruise,speedBefore(crossing),speedBefore(playerRoom),
        speedBefore(leadRoom-1.05,car.leader?.speed));
      [car.nextSpeed,car.travel] = advanceTraffic(car.speed,target,room,dt);
      car.yielding = Math.min(crossing,playerRoom) < 14 && target < car.cruise-.3;
      car.braking = target < car.speed-.25 || (car.nextSpeed < .3 && target < .3);
    }
    colliders.length = 0;
    for (const car of instances) {
      car.speed = car.nextSpeed;
      car.dist = wrapDistance(car.dist+car.travel*car.dir,car.route.total);
      locate(car);
      updateCollider(car);
    }
  }

  function crossingVehicles() {
    const obstacles=ctx.controls?.getMovingColliderBoxes?.() ?? colliders;
    if (!playerPosition?.mounted) return obstacles;
    const player=setCarBounds(playerCrossingBox,playerPosition.x,playerPosition.z,playerPosition.heading,playerPosition);
    return [player,...obstacles];
  }

  return {
    emitTireWater(emit) {
      for (const car of junctionTraffic) {
        if (car.detail) emit(car,car.detail);
      }
    },
    canCross(person) {
      return canEnterCrosswalk(junction,person,crossingVehicles());
    },
    carToWatch(person) {
      if (!person.active) return null;
      const crossing = junction?.crossings.find(marking => marking.id === person.crosswalk);
      if (!crossing) return null;
      const driven = playerPosition?.driving ? playerPosition : null;
      let best = driven ? crossingVehicleScore(crossing, person, driven) : Infinity;
      let nearest = Number.isFinite(best) ? driven : null;
      for (const car of junctionTraffic) {
        if (car.route !== crossing.route) continue;
        const score = crossingVehicleScore(crossing, person, car);
        if (score < best) { best = score; nearest = car; }
      }
      return nearest;
    },
    canStepInCrossing(x,z) {
      return !crossingVehicles().some(box=>hitsMovingObstacle(box,x,z,.32));
    },
    update(dt,elapsed,rain=0) {
      const phase = getDayPhase();
      const night = phase < .29 || phase > .69 || rain>.28;
      stepTraffic(dt);
      for (let i = 0; i < instances.length; i++) {
        const car = instances[i];
        const {heading,x:ox,z:oz,configuration} = car;
        vehicleShadows.update(i,{x:ox,z:oz,heading,configuration});
        // Carry the shorter silhouette into the cheap distance meshes.
        const width = configuration.halfWidth / LARGE_SEDAN.halfWidth;
        const length = configuration.halfLength / LARGE_SEDAN.halfLength;
        s.set(width,1,length);
        const fwdX = Math.sin(heading)*length, fwdZ = Math.cos(heading)*length;
        const latX = Math.cos(heading)*width, latZ = -Math.sin(heading)*width;
        q.setFromAxisAngle(up,heading);
        tmpPos.set(ox + fwdX*4.4,.04,oz + fwdZ*4.4);
        qGlow.copy(q).multiply(glowTilt);
        m.compose(tmpPos,qGlow,s);
        glowMesh.setMatrixAt(i,m);

        const detailed=showDetail(car,i,night,dt);
        if(night && (ox-ctx.camera.position.x)**2+(oz-ctx.camera.position.z)**2<78**2){
          const reach=detailed?2.18:2.02, offset=detailed?.66:.42;
          for(let side=-1;side<=1;side+=2){
            const x=ox+fwdX*reach+latX*offset*side,z=oz+fwdZ*reach+latZ*offset*side;
            const y=detailed?.8:1;
            beams.glow(x,y,z,1.6,1.45,1,.8,.48,.82);
            const darkness=phase<.29 || phase>.69 ? 1 : .18;
            beams.beam(x,y,z,fwdX*11,-.78,fwdZ*11,.21,2.9,1,.77,.45,darkness*(.095+.17*rain));
          }
        }
        if (detailed) {
          m.makeScale(0,0,0);
          for (const [mesh,count] of legacyParts) {
            for (let part=0;part<count;part++) mesh.setMatrixAt(i*count+part,m);
          }
          continue;
        }

        tmpPos.set(ox, 0.62, oz);
        m.compose(tmpPos, q, s);
        bodyMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * 1.18, 0.85, oz + fwdZ * 1.18);
        m.compose(tmpPos, q, s);
        hoodMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * 0.42, 0.98, oz + fwdZ * 0.42);
        m.compose(tmpPos, q, s);
        cowlMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * -0.55, 1.06, oz + fwdZ * -0.55);
        m.compose(tmpPos, q, s);
        cabinMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * -0.55, 1.5, oz + fwdZ * -0.55);
        m.compose(tmpPos, q, s);
        roofMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * 0.42, 1.36, oz + fwdZ * 0.42);
        m.compose(tmpPos, q, s);
        visorMesh.setMatrixAt(i, m);

        tmpPos.set(ox + latX * -0.86, 0.4, oz + latZ * -0.86);
        m.compose(tmpPos, q, s);
        boardMesh.setMatrixAt(i * 2, m);
        tmpPos.set(ox + latX * 0.86, 0.4, oz + latZ * 0.86);
        m.compose(tmpPos, q, s);
        boardMesh.setMatrixAt(i * 2 + 1, m);

        tmpPos.set(ox + fwdX * 1.86, 0.82, oz + fwdZ * 1.86);
        m.compose(tmpPos, q, s);
        radiatorMesh.setMatrixAt(i, m);

        for (let w = 0; w < 4; w++) {
          const wl = WHEEL_OFFSETS[w][0], wf = WHEEL_OFFSETS[w][1];
          tmpPos.set(ox + latX * wl + fwdX * wf, 0.37, oz + latZ * wl + fwdZ * wf);
          qWheel.copy(q).multiply(wheelTilt);
          m.compose(tmpPos, qWheel, s);
          wheelMesh.setMatrixAt(i * 4 + w, m);
          hubMesh.setMatrixAt(i * 4 + w, m);
          tmpPos.set(ox + latX * wl + fwdX * wf, 0.42, oz + latZ * wl + fwdZ * wf);
          m.compose(tmpPos, qWheel, s);
          fenderMesh.setMatrixAt(i * 4 + w, m);
        }

        qSpare.copy(q).multiply(spareTilt);
        tmpPos.set(ox + latX * -0.42 + fwdX * 1.98, 1.0, oz + latZ * -0.42 + fwdZ * 1.98);
        m.compose(tmpPos, qSpare, s);
        lampMesh.setMatrixAt(i * 2, m);
        tmpPos.set(ox + latX * 0.42 + fwdX * 1.98, 1.0, oz + latZ * 0.42 + fwdZ * 1.98);
        m.compose(tmpPos, qSpare, s);
        lampMesh.setMatrixAt(i * 2 + 1, m);

        tmpPos.set(ox + fwdX * 1.98, 1.0, oz + fwdZ * 1.98);
        m.compose(tmpPos, q, s);
        barMesh.setMatrixAt(i, m);

        tmpPos.set(ox + fwdX * 2.02, 0.46, oz + fwdZ * 2.02);
        m.compose(tmpPos, q, s);
        bumperMesh.setMatrixAt(i * 2, m);
        tmpPos.set(ox + fwdX * -1.72, 0.46, oz + fwdZ * -1.72);
        m.compose(tmpPos, q, s);
        bumperMesh.setMatrixAt(i * 2 + 1, m);

        qSpare.copy(q).multiply(spareTilt);
        tmpPos.set(ox + fwdX * -1.68, 0.78, oz + fwdZ * -1.68);
        m.compose(tmpPos, qSpare, s);
        spareMesh.setMatrixAt(i, m);

      }

      // Render moving instances plus the static parked rows appended
      // after them (indices COUNT..TOTAL-1) — never clamp the parked cars away.
      const n = instances.length + PARKED;
      vehicleShadows.commit(n);
      bodyMesh.count = n; hoodMesh.count = n; cabinMesh.count = n; roofMesh.count = n;
      boardMesh.count = n * 2; radiatorMesh.count = n;
      wheelMesh.count = n * 4; hubMesh.count = n * 4;
      lampMesh.count = n * 2; glowMesh.count = n;
      bodyMesh.instanceMatrix.needsUpdate = true;
      hoodMesh.instanceMatrix.needsUpdate = true;
      cabinMesh.instanceMatrix.needsUpdate = true;
      roofMesh.instanceMatrix.needsUpdate = true;
      boardMesh.instanceMatrix.needsUpdate = true;
      radiatorMesh.instanceMatrix.needsUpdate = true;
      wheelMesh.instanceMatrix.needsUpdate = true;
      hubMesh.instanceMatrix.needsUpdate = true;
      lampMesh.instanceMatrix.needsUpdate = true;
      glowMesh.instanceMatrix.needsUpdate = true;
      cowlMesh.instanceMatrix.needsUpdate = true;
      visorMesh.instanceMatrix.needsUpdate = true;
      fenderMesh.instanceMatrix.needsUpdate = true;
      barMesh.instanceMatrix.needsUpdate = true;
      bumperMesh.instanceMatrix.needsUpdate = true;
      spareMesh.instanceMatrix.needsUpdate = true;

      beams.commit();
      lampMat.emissiveIntensity = night ? 2.6 : 0.0;
      glowMat.opacity = night ? 0.4 : 0.0;
    },
  };
}

/** Small radial gradient texture for the headlight ground-glow quad. */
function makeGlowTexture(THREE) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const c2d = canvas.getContext('2d');
  const grad = c2d.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,220,160,0.9)');
  grad.addColorStop(0.5, 'rgba(255,200,130,0.35)');
  grad.addColorStop(1, 'rgba(255,200,130,0)');
  c2d.fillStyle = grad;
  c2d.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
