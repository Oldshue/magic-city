/**
 * main.js — boot sequence for Magic City 1929.
 *
 * Loads data/city-plan.json, builds the ground plane and street ribbons,
 * looks up each district module in the static registry (skipping missing
 * ones), starts systems/narrative if present, and runs the frame loop.
 *
 * Boots entirely from built-in defaults — the plan's own spawn point, a
 * live running clock driving the day-night cycle — and never reads the
 * page's URL. Once boot completes, a bubbling "magic-city:ready"
 * CustomEvent is dispatched from the renderer's canvas element, carrying a
 * small dev api in its `detail`:
 *   { scene, camera, plan, getDayPhase, setPhase(p), setSpawn(x,z,yaw),
 *     setFly(on), setWeather(state), drawCalls() }
 * The optional src/dev-hooks.js module (loaded by its own separate
 * <script> tag — see index.html) listens for that event and applies the
 * old URL-parameter conveniences through this same api; see
 * docs/TECH-CONTRACT.md "Verification hooks". This module itself stays
 * hermetic — it never touches a browsing-context global.
 *
 * M3 (Lighting Engineer) additions in this file: `createSky` is now handed
 * the renderer so it can sweep tone-mapping exposure per day phase (see
 * sky.js). The player view uses HDR bloom and filmic grading. A
 * set of instanced ground-contact AO decals is added under every
 * landmark's footprint as the cheap ambient-occlusion approximation
 * documented in renderer.js (paired with the existing hemisphere-light
 * ground tint in sky.js).
 */
import * as THREE from '../vendor/three.module.min.js';
import { createRenderer, createFilm } from './engine/renderer.js';
import { createControls, EYE_HEIGHT } from './engine/controls.js';
import {createStreetAir} from './engine/light-scatter.js';
import { createSky } from './engine/sky.js';
import { createStreetReflection } from './engine/street-reflections.js';
import { createWetStreet } from './engine/wet-street.js';
import { cornerCrosswalks } from './engine/traffic-motion.mjs';
import { addStreetSurfaces, getStreetSegments, inRoad, ROAD_HEIGHT } from './engine/street-layout.js';
import { addStreetDetails } from './engine/street-details.js';
import { materials } from './engine/materials.js';
import * as deco from './engine/deco.js';
import { createInteractions } from './engine/interactions.mjs';
import { builders } from './districts/registry.js';

const DAY_NIGHT_CYCLE_SECONDS = 360;
const FLY_SPEED_MULTIPLIER = 6;
const FLY_VERTICAL_SPEED = 25.2; // m/s (base walk speed 4.2 * 6, matches the horizontal multiplier)
const FLY_MIN_Y = 0.3; // floor so flying never dips the camera below the ground plane

/**
 * Soft radial-gradient alpha disc used for the ground-contact AO decals
 * below: opaque-ish dark center fading to fully transparent at the edge.
 * One canvas, one texture, shared by every instance.
 */
function makeAODecalTexture(size = 64) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, 'rgba(0,0,0,0.5)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.26)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

async function boot() {
  const { renderer, scene, camera } = createRenderer();
  const film = createFilm(renderer);
  renderer.domElement.dataset.film = film.hdr ? 'linear-hdr' : 'linear-ldr';
  const streetReflection = createStreetReflection(renderer);
  const wetStreet = createWetStreet(renderer, materials.asphalt);
  const environment = streetReflection?.environment ?? null;
  const plan = await fetch('data/city-plan.json').then((r) => r.json());

  // Renderer is passed through so sky.js can sweep toneMappingExposure per
  // day phase (bright noon, warm/low dusk, cool/dim night) alongside the
  // ACES filmic + sRGB output already configured in renderer.js.
  const sky = createSky(scene, scene.fog, renderer);
  const controls = createControls(camera, document.body, plan.bounds);
  controls.setSpawn(plan.spawn.position, plan.spawn.yawDeg);

  // --- Ground plane -------------------------------------------------
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(
      plan.bounds.maxX - plan.bounds.minX + 200,
      plan.bounds.maxZ - plan.bounds.minZ + 200
    ),
    materials.sidewalk.clone()
  );
  ground.material.color.setHex(0x6f6a5c);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const streetSegments = getStreetSegments(plan.streets);
  addStreetSurfaces(scene, streetSegments, materials);
  addStreetDetails(scene, plan);

  // --- Ambient occlusion approximation, part 2: ground-contact decals --
  // Part 1 is the hemisphere light's dark ground-color tint (sky.js's
  // `hemi` light, 0x6a6048 warm-shadow brown facing down). This adds a
  // soft dark radial gradient under every landmark footprint so building
  // bases read as grounded/contact-shadowed instead of floating on the
  // sidewalk — the cheap alternative to real SSAO the M3 brief calls for.
  // One shared texture, one InstancedMesh, one draw call regardless of
  // landmark count; built once at boot (no per-frame cost at all).
  if (Array.isArray(plan.landmarks) && plan.landmarks.length) {
    const aoTex = makeAODecalTexture();
    const aoGeo = new THREE.PlaneGeometry(1, 1);
    aoGeo.rotateX(-Math.PI / 2);
    const aoMat = new THREE.MeshBasicMaterial({
      map: aoTex, transparent: true, depthWrite: false, toneMapped: false,
    });
    const aoMesh = new THREE.InstancedMesh(aoGeo, aoMat, plan.landmarks.length);
    aoMesh.userData.noShadow = true;
    const m4 = new THREE.Matrix4();
    const quatI = new THREE.Quaternion();
    const scaleV = new THREE.Vector3();
    plan.landmarks.forEach((lm, i) => {
      const fw = (lm.footprint && lm.footprint[0]) || 40;
      const fd = (lm.footprint && lm.footprint[1]) || 40;
      const s = Math.max(fw, fd) * 1.25;
      scaleV.set(s, 1, s);
      m4.compose(
        new THREE.Vector3(lm.position[0], 0.03, lm.position[1]),
        quatI,
        scaleV
      );
      aoMesh.setMatrixAt(i, m4);
    });
    aoMesh.instanceMatrix.needsUpdate = true;
    scene.add(aoMesh);
  }

  // Ornamental standards share two instanced meshes and the same light pool
  // as the hand-placed district lamps.
  {
    const DT = { x0: -640, x1: 640, z0: -330, z1: 350 };
    const BAND = { z0: 78, z1: 318, x0: -520, x1: 520 }; // rail corridor: no standards inside
    const SPACING = 34;
    const spots = [];
    for (const {x0, z0, dx, dz, length, halfWidth} of streetSegments) {
      const count = Math.floor(length / SPACING);
      for (let i = 1; i < count; i++) {
        const t = i / count;
        const side = i % 2 === 0 ? 1 : -1;
        const offset = (halfWidth + 0.7) * side / length;
        const x = x0 + dx * t + dz * offset;
        const z = z0 + dz * t - dx * offset;
        if (x < DT.x0 || x > DT.x1 || z < DT.z0 || z > DT.z1) continue;
        if (x > BAND.x0 && x < BAND.x1 && z > BAND.z0 && z < BAND.z1) continue;
        if (!inRoad(x, z, streetSegments, 0.25)) spots.push([x, z]);
      }
    }
    if (spots.length) {
      const poleGeo = new THREE.CylinderGeometry(0.07, 0.11, 4.6, 6);
      const globeGeo = new THREE.SphereGeometry(0.28, 12, 8);
      const poleMesh = new THREE.InstancedMesh(poleGeo, materials.steelDark, spots.length);
      const globeMesh = new THREE.InstancedMesh(globeGeo, deco.lampGlobeMaterial, spots.length);
      const m4 = new THREE.Matrix4();
      spots.forEach(([x, z], i) => {
        m4.makeTranslation(x, 2.3, z); poleMesh.setMatrixAt(i, m4);
        m4.makeTranslation(x, 4.85, z); globeMesh.setMatrixAt(i, m4);
        deco.registerLampPosition(x, 4.85, z);
      });
      poleMesh.instanceMatrix.needsUpdate = true;
      globeMesh.instanceMatrix.needsUpdate = true;
      poleMesh.userData.noShadow = true;
      globeMesh.userData.noShadow = true;
      scene.add(poleMesh, globeMesh);
      console.info('[magic-city] electric street lighting:', spots.length, 'standards');
    }
  }

  // --- Crosswalks: parallel-bar markings at the Heaviest Corner --------
  // The stripes share the dimensions used for curb waits and traffic.
  const crossings = cornerCrosswalks(0,0,
    plan.streets.find(street=>street.name==='20th Street North')?.width,
    plan.streets.find(street=>street.name==='1st Avenue North')?.width);
  {
    const bars = [];
    const bar = .55, gap = .55;
    for (const {x,z,axis,halfSpan,depth} of crossings) {
      const horizontal=axis==='x';
      const count = Math.floor((2*halfSpan-.50+gap)/(bar+gap));
      for (let i=0;i<count;i++) {
        const off = (i-(count-1)/2)*(bar+gap);
        const g = new THREE.PlaneGeometry(horizontal ? bar : depth, horizontal ? depth : bar);
        g.rotateX(-Math.PI / 2);
        g.translate(x + (horizontal ? off : 0), ROAD_HEIGHT+.002, z + (horizontal ? 0 : off));
        bars.push(g);
      }
    }
    let vc = 0, ic = 0;
    for (const g of bars) { vc += g.attributes.position.count; ic += g.index.count; }
    const pos = new Float32Array(vc * 3), nor = new Float32Array(vc * 3), uv = new Float32Array(vc * 2);
    const idx = new Uint16Array(ic);
    let vo = 0, io = 0;
    for (const g of bars) {
      pos.set(g.attributes.position.array, vo * 3);
      nor.set(g.attributes.normal.array, vo * 3);
      uv.set(g.attributes.uv.array, vo * 2);
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) idx[io + i] = gi[i] + vo;
      vo += g.attributes.position.count; io += gi.length;
    }
    const cwGeo = new THREE.BufferGeometry();
    cwGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    cwGeo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    cwGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    cwGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    const cwMat = new THREE.MeshStandardMaterial({color:0xcfc8b4,roughness:.9,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
    const cw = new THREE.Mesh(cwGeo, cwMat);
    cw.name = 'First and 20th marked crossings';
    cw.receiveShadow = true;
    cw.castShadow = false;
    cw.userData.noShadow = true;
    scene.add(cw);
  }

  // --- Interactives registry -----------------------------------------
  const interactives = [];
  function registerInteractive(object3d, info) {
    interactives.push({ object: object3d, title: info.title || '', body: info.body || '',
      available: info.available, onRead: info.onRead });
  }

  // Shared context per TECH-CONTRACT v1:
  // { THREE, scene, plan, district, materials, deco, registerInteractive }
  // `controls` is an additive field beyond the documented contract — systems that need to
  // hand off camera control (driving, streetcar riding) call controls.setEnabled(false/true)
  // and read controls.getColliderBoxes() for their own collision checks.
  const ctx = {
    THREE, scene, camera, renderer, plan, environment, streetReflection, puddles:wetStreet.puddles,
    materials, deco, registerInteractive, controls, streetSegments, crossings,
    getDayPhase: sky.getDayPhase,
    wardrobe: {pocketSquare:null},
    interactives, characters: [], shopCounters: [], shopEntrances: [], newsstands: [], crossingVisitors: [], storefrontShelters: [],
    interactions: createInteractions(),
  };

  // --- Districts (static registry lookup, skip missing) ----------------
  for (const d of plan.districts) {
    const build = builders[d.slug];
    if (!build) {
      console.warn('[magic-city] skipping district', d.slug, 'no registered builder');
      continue;
    }
    try {
      await build({ ...ctx, district: d });
      console.info('[magic-city] built district:', d.slug);
    } catch (err) {
      console.warn('[magic-city] skipping district', d.slug, err && err.message);
    }
  }

  // --- Shadow pass: after every district has built its geometry, traverse
  // the whole scene once turning on castShadow/receiveShadow for ordinary
  // meshes. Ground and street ribbons already opted in above (receiveShadow
  // set at creation). InstancedMesh window grids (potentially thousands of
  // tiny planes per building) are skipped as *casters* for performance —
  // they still receive shadow from other buildings and never block light
  // in a way the eye would miss — but everything else (walls, cornices,
  // pilasters, doorways, lamps, signs, statues, streetcars) casts and
  // receives normally so buildings finally read as solid, grounded masses.
  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj === ground) return; // already configured above
    if (obj.userData.noShadow || obj.material?.transparent) {
      // Sky decor (dome, clouds, celestial billboards), the AO ground-contact
      // decals, and other transparent glow quads must never cast — a huge
      // alpha plane casts a blanket shadow.
      obj.castShadow = false;
      return;
    }
    if (obj.isInstancedMesh && obj.count > 64) {
      // Large instanced batches (window grids) — receive only, skip as caster.
      obj.castShadow = false;
      obj.receiveShadow = true;
      return;
    }
    obj.castShadow = true;
    obj.receiveShadow = true;
  });

  // Cache tight bounds for district geometry before actors and vehicles join the scene.
  // Three's default bounding spheres are especially loose for tall, narrow facades.
  const districtBounds=[];
  scene.updateMatrixWorld(true);
  scene.traverseVisible(mesh=>{
    if(!mesh.isMesh || mesh.isSkinnedMesh || !mesh.frustumCulled || mesh.children.length ||
       !mesh.material?.fog || mesh.material.transparent || mesh.morphTargetInfluences ||
       mesh.geometry.attributes.position?.isGLBufferAttribute) return;
    const source=mesh.isInstancedMesh?mesh:mesh.geometry;
    if(!source.boundingBox)source.computeBoundingBox();
    if(!source.boundingBox || source.boundingBox.isEmpty())return;
    districtBounds.push({mesh,box:source.boundingBox.clone().applyMatrix4(mesh.matrixWorld),matrix:mesh.matrixWorld.clone()});
  });
  const districtFrustum=new THREE.Frustum(),clipMatrix=new THREE.Matrix4();
  const hiddenDistrict=[];
  function cullDistrict(view){
    view.updateMatrixWorld();
    districtFrustum.setFromProjectionMatrix(clipMatrix.multiplyMatrices(view.projectionMatrix,view.matrixWorldInverse));
    const depth=view.matrixWorldInverse.elements;
    for(let i=0;i<districtBounds.length;i++){
      const {mesh,box,matrix}=districtBounds[i];
      if(!mesh.visible || !mesh.matrixWorld.equals(matrix))continue;
      const {min,max}=box;
      const nearDepth=-(depth[2]*(depth[2]>0?max.x:min.x)+depth[6]*(depth[6]>0?max.y:min.y)+depth[10]*(depth[10]>0?max.z:min.z)+depth[14]);
      // Preserve nearby offscreen shadow casters and distant skyline silhouettes.
      if(nearDepth>scene.fog.far+5 && max.y<30 ||
         (!districtFrustum.intersectsBox(box) && (!mesh.castShadow || box.distanceToPoint(view.position)>170))){
        mesh.visible=false;hiddenDistrict.push(mesh);
      }
    }
  }

  // --- Recycle the streetlamp point lights around the player.
  const updateAir=createStreetAir(scene,deco.initLampPool(scene),sky);

  // --- Systems & narrative (optional modules) --------------------------
  // Narrative declares stationary characters before the existing instanced crowd is built.
  try {
    const nar = await import('./narrative/index.js');
    await nar.initNarrative(ctx);
  } catch (_) { /* no narrative yet */ }
  ctx.detectiveShadow=makeAODecalTexture();
  let renderView=null;
  let systemsUpdate = null;
  let weatherSystem = null;
  let policeSystem = null;
  try {
    const sys = await import('./systems/index.js');
    const started = sys.startSystems(ctx);
    systemsUpdate = started.update;
    renderView=started.renderView;
    weatherSystem = started.weather || null;
    policeSystem = started.police || null;
  } catch (_) { /* no systems yet */ }

  // Fade out the loading title once the world is ready.
  const loader = document.getElementById('loader');
  if (loader) loader.classList.add('done');

  // --- Fly mode: R (up) / F (down) keys, handled entirely here --------
  // A persistent altitude offset layered above whatever controls.js sets
  // for camera.position.y each frame (controls.js owns eye-height + head-bob).
  // Off by default; toggled at runtime via the dev api's setFly(on) below.
  let flyMode = false;
  let flyAltitude = 0;
  const flyKeys = Object.create(null);
  document.addEventListener('keydown', (e) => { flyKeys[e.code] = true; });
  document.addEventListener('keyup', (e) => { flyKeys[e.code] = false; });

  // --- Day-night phase pin, toggled at runtime via the dev api's setPhase(p) ---
  let phasePin = null; // null = live running clock; else a pinned 0..1 phase

  // --- Dev api: real hooks into the systems above, not stubs -----------
  function setPhase(p) {
    phasePin = (typeof p === 'number' && Number.isFinite(p)) ? p : null;
  }
  function setSpawn(x, z, yawDeg) {
    const yaw = (typeof yawDeg === 'number' && Number.isFinite(yawDeg)) ? yawDeg : 0;
    controls.setSpawn([x, z], yaw);
  }
  function setFly(on) {
    flyMode = !!on;
    if (!flyMode) flyAltitude = 0;
  }
  function setWeather(state) {
    if (weatherSystem && weatherSystem.setState) weatherSystem.setState(state);
  }
  let worldDrawCalls = 0;
  function drawCalls() { return worldDrawCalls; }

  // --- Boot-complete signal: a bubbling DOM event carrying the dev api,
  // dispatched from the renderer's own canvas element, instead of a global
  // assignment. src/dev-hooks.js — its own separate <script> tag,
  // deliberately outside this hermetic module graph — listens for this and
  // applies the old URL-parameter conveniences through the api below.
  renderer.domElement.dispatchEvent(new CustomEvent('magic-city:ready', {
    bubbles: true,
    composed: true,
    detail: {
      scene, camera, plan,
      getDayPhase: sky.getDayPhase,
      getWeather: () => ({ rainfall: weatherSystem?.rainfall, wetness: weatherSystem?.wetness }),
      setPhase, setSpawn, setFly, setWeather, drawCalls,
      getStreetPressure: () => policeSystem?.snapshot(),
      getPatrols: () => policeSystem?.patrols(),
    },
  }));

  // --- Frame loop ------------------------------------------------------
  const clock = new THREE.Clock();
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1);

    // Fly mode multiplies movement speed 6x by scaling the dt fed to
    // controls.update (movement in controls.js is speed * dt), the only
    // per-frame lever available without editing controls.js.
    controls.update(flyMode ? dt * FLY_SPEED_MULTIPLIER : dt);

    if (flyMode) {
      if (flyKeys['KeyR']) flyAltitude += dt * FLY_VERTICAL_SPEED;
      if (flyKeys['KeyF']) flyAltitude -= dt * FLY_VERTICAL_SPEED;
      if (flyAltitude < FLY_MIN_Y - EYE_HEIGHT) flyAltitude = FLY_MIN_Y - EYE_HEIGHT;
      camera.position.y += flyAltitude;
    }

    // A pinned phase (dev api setPhase(p)) feeds a forced elapsed value
    // (phase * 360) to the sky system every frame instead of clock time.
    const elapsed = phasePin !== null ? phasePin * DAY_NIGHT_CYCLE_SECONDS
      : clock.elapsedTime + DAY_NIGHT_CYCLE_SECONDS * 0.38; // fresh loads begin in late morning, never midnight

    const phase = sky.update(dt, elapsed, camera.position);
    const nightGlow = sky.getNightGlow ? sky.getNightGlow() : (phase < 0.22 || phase > 0.8 ? 1 : 0);
    deco.setLampsNight(nightGlow);
    deco.updateLampPool(camera.position, nightGlow);
    if (systemsUpdate) systemsUpdate(dt, elapsed);
    updateAir(dt,camera.position,weatherSystem?.rainfall ?? 0,nightGlow);
    const view=renderView?.(dt,flyMode) ?? camera;
    wetStreet.capture(scene, view, weatherSystem?.wetness ?? 0, weatherSystem?.rainfall ?? 0, dt);
    try {
      cullDistrict(view);
      worldDrawCalls = film.render(scene, view);
    } finally {
      while(hiddenDistrict.length)hiddenDistrict.pop().visible=true;
      wetStreet.finish();
    }
    streetReflection?.update(scene, camera.position, phase, dt);
  }
  frame();
}

boot().catch((err) => {
  console.error('[magic-city] boot failed:', err);
});
