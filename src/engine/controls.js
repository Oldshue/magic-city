/**
 * controls.js — first-person walking controls (PointerLockControls based,
 * with drag-to-look and on-screen joystick fallbacks) with AABB collision
 * against ctx-provided boxes and a subtle walking head-bob.
 *
 * Pointer lock is attempted on click but is always optional: iPads, iframes,
 * and browsers that deny/lack the Pointer Lock API still get a fully playable
 * camera via two fallbacks wired up here (both allocation-free per frame):
 *   - Mouse/touch drag-to-look: pointerdown+move directly rotates the camera
 *     (Euler YXZ, pitch clamped) whenever pointer lock isn't held. Ignores
 *     gestures that start on narrative UI chrome (anything under
 *     #mc-narrative-root) so it never fights the title card, readable panel,
 *     map overlay, or the on-screen joystick/buttons.
 *   - setVirtualMove(x, z): a normalized [-1,1] movement vector the on-screen
 *     joystick (src/narrative/index.js) feeds in every pointermove; it's
 *     summed with WASD input each frame in update().
 *
 * addColliders(boxes) registers {minX,maxX,minZ,maxZ} footprints (buildings,
 * blocks, props). Movement is axis-separated so the player slides along walls
 * instead of sticking. All per-frame work is allocation-free.
 *
 * setEnabled(false)/setEnabled(true) additionally lets other systems (driving,
 * streetcar riding) take over the camera: while disabled, update() is a no-op
 * so this module never fights whoever else is writing camera.position/rotation.
 * getColliderBoxes() additively exposes the raw (unpadded) registered boxes so
 * other systems can do their own radius padding (e.g. a car body vs. a player).
 */
import * as THREE from '../../vendor/three.module.min.js';
import { PointerLockControls } from '../../vendor/PointerLockControls.js';
import { hitsMovingObstacle, slideAlongCar } from './vehicle-motion.mjs';

export const EYE_HEIGHT = 1.7;
const WALK = 6.5; // m/s — brisk city stride; Shift sprints
const SPRINT = 16.8; // m/s — a real dash for covering blocks
export const PLAYER_RADIUS = 0.45; // body radius for collision padding
import {stepWalk, applyLens} from './camera-motion.mjs';
const LOOK_SENSITIVITY = 0.0025; // radians/px — mouse drag-to-look fallback
const TOUCH_LOOK_SENSITIVITY = 0.0032; // radians/px — one-finger drag-to-look
const PITCH_LIMIT = Math.PI / 2 - 0.01; // mirrors PointerLockControls' own clamp

/**
 * @param {THREE.Camera} camera
 * @param {HTMLElement} domElement
 * @param {{minX:number,maxX:number,minZ:number,maxZ:number}} bounds plan bounds for clamping
 */
export function createControls(camera, domElement, bounds) {
  const controls = new PointerLockControls(camera, domElement);

  const keys = Object.create(null);
  const onKeyDown = (e) => { if (!isInputBlocked()) keys[e.code] = true; };
  const onKeyUp = (e) => { keys[e.code] = false; };
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);

  // Click the scene to *attempt* pointer lock — always optional (see module docs).
  // Never throws out to the caller: some browsers (iframes without the
  // allow-pointer-lock permission, some tablets) reject/deny this outright.
  const onClick = (event) => {
    if (event.pointerType === 'touch' || isNarrativeUi(event.target)) return;
    if (event.target?.closest?.('button, a, input, select, textarea, [contenteditable], [role="button"], [role="slider"], [data-movement-control]')) return;
    requestPointerLock();
  };
  function requestPointerLock() {
    if (!enabled || isInputBlocked() || controls.isLocked) return;
    try {
      if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return;
      const request = domElement.requestPointerLock?.();
      request?.catch?.(() => {}); // Rejected optional capture keeps drag and touch controls usable.
    } catch (_) { /* denied/unavailable — fallbacks below take over */ }
  }
  domElement.addEventListener('click', onClick);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();

  let enabled = true;
  let walkVX=0, walkVZ=0;
  const inputBlockers = new Set();
  function isInputBlocked() { return inputBlockers.size > 0; }
  function setInputBlocked(owner, blocked) {
    if (blocked) { walkVX=walkVZ=0; inputBlockers.add(owner); for (const key in keys) keys[key] = false; virtualMove.x = 0; virtualMove.z = 0; }
    else if (inputBlockers.delete(owner) && !isInputBlocked()) {
      // Ease back from the lens used by a shop conversation.
      gait.fov=camera.fov ?? 70;
    }
    controls.enabled = enabled && !isInputBlocked();
  }

  // --- Fallback drag-to-look (mouse or touch) when pointer lock isn't held ---
  const lookEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  let dragging = false;
  let dragPointerId = null;
  let lastX = 0;
  let lastY = 0;

  /** True if `target` sits inside the narrative overlay chrome (title card,
   * HUD buttons, joystick, readable panel, map) — drag-to-look ignores any
   * gesture that starts there so it never fights that UI.
   * @param {EventTarget} target */
  function isNarrativeUi(target) {
    return !!(target && target.closest && target.closest('#mc-narrative-root'));
  }

  function onPointerDown(e) {
    if (!enabled || isInputBlocked() || controls.isLocked) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (isNarrativeUi(e.target)) return;
    dragging = true;
    dragPointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
  }
  function onPointerMove(e) {
    if (!dragging || e.pointerId !== dragPointerId) return;
    if (!enabled || isInputBlocked() || controls.isLocked) { dragging = false; return; }
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const sensitivity = e.pointerType === 'touch' ? TOUCH_LOOK_SENSITIVITY : LOOK_SENSITIVITY;
    lookEuler.setFromQuaternion(camera.quaternion);
    lookEuler.y -= dx * sensitivity;
    lookEuler.x -= dy * sensitivity;
    lookEuler.x = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, lookEuler.x));
    camera.quaternion.setFromEuler(lookEuler);
  }
  function onPointerUp(e) {
    if (e.pointerId === dragPointerId) { dragging = false; dragPointerId = null; }
  }
  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('pointermove', onPointerMove);
  domElement.addEventListener('pointerup', onPointerUp);
  domElement.addEventListener('pointercancel', onPointerUp);

  // --- On-screen joystick input (fed by the narrative layer's touch controls) ---
  // Normalized [-1,1] vector, summed with WASD every frame in update(); reset to
  // (0,0) on release. Same two numbers mutated in place — never reallocated.
  const virtualMove = { x: 0, z: 0 };
  /** @param {number} x strafe, -1 (left) .. 1 (right) @param {number} z -1 (forward) .. 1 (back) */
  function setVirtualMove(x, z) { if (isInputBlocked()) return; virtualMove.x = x; virtualMove.z = z; }
  function getVirtualMove() { return virtualMove; }

  /** Register collision boxes. Accepts {minX,maxX,minZ,maxZ} objects.
   * @param {Array<{minX:number,maxX:number,minZ:number,maxZ:number}>} boxes */
  function addColliders(boxes) {
    if (!boxes) return;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      rawBoxes.push(b);
      colliders.push(b.minX - PLAYER_RADIUS, b.maxX + PLAYER_RADIUS,
                     b.minZ - PLAYER_RADIUS, b.maxZ + PLAYER_RADIUS);
    }
  }
  // Flat array of [minX, maxX, minZ, maxZ] quads — cache-friendly, allocation-free scans.
  const colliders = [];
  // Unpadded {minX,maxX,minZ,maxZ} boxes, same registration order as `colliders` — exposed via
  // getColliderBoxes() so other systems (e.g. driving.js) can apply their own padding.
  const rawBoxes = [];
  const movingSources = new Set(), movingBoxes = [];
  function addMovingColliders(boxes) {
    movingSources.add(boxes);
    return () => movingSources.delete(boxes);
  }
  function getMovingColliderBoxes(exclude) {
    movingBoxes.length = 0;
    for (const source of movingSources) {
      for (const box of source) {
        if (!exclude || box.owner !== exclude) movingBoxes.push(box);
      }
    }
    return movingBoxes;
  }

  const gait = {phase:0, amplitude:0, height:0, fov:70};

  function movingObstacleAt(x, z) {
    for (const box of getMovingColliderBoxes()) {
      if (hitsMovingObstacle(box, x, z, PLAYER_RADIUS)) return box;
    }
    return null;
  }

  /** True if point (x,z), padded by the player radius, falls inside any collider box. */
  function hitsBox(x, z) {
    for (let i = 0; i < colliders.length; i += 4) {
      if (x > colliders[i] && x < colliders[i + 1] && z > colliders[i + 2] && z < colliders[i + 3]) return true;
    }
    return movingObstacleAt(x, z) !== null;
  }

  /** Per-frame movement update. No-op while disabled (see setEnabled).
   * Movement works identically whether pointer lock is held (keys steer,
   * PointerLockControls owns look) or not (keys + the on-screen joystick
   * steer via virtualMove, drag-to-look owns look above) — movement used to
   * be gated on `controls.isLocked`, which is exactly the bug that stranded
   * players who never got pointer lock.
   * @param {number} dt seconds */
  function update(dt) {
    if (!enabled || isInputBlocked()) return;
    const startX=camera.position.x, startZ=camera.position.z;
    let ix = 0, iz = 0;
    if (keys['KeyW'] || keys['ArrowUp']) iz -= 1;
    if (keys['KeyS'] || keys['ArrowDown']) iz += 1;
    if (keys['KeyA'] || keys['ArrowLeft']) ix -= 1;
    if (keys['KeyD'] || keys['ArrowRight']) ix += 1;
    // Blend in the on-screen joystick (touch/no-pointer-lock fallback); a
    // harmless no-op sum whenever it's centered at (0,0).
    ix += virtualMove.x;
    iz += virtualMove.z;
    if (ix > 1) ix = 1; else if (ix < -1) ix = -1;
    if (iz > 1) iz = 1; else if (iz < -1) iz = -1;

    const moving = (ix !== 0 || iz !== 0);

    if (moving || Math.abs(walkVX)+Math.abs(walkVZ)>.008) {
      const sprinting = keys['ShiftLeft'] || keys['ShiftRight'];
      const speed = sprinting ? SPRINT : WALK;
      camera.getWorldDirection(forward);
      right.crossVectors(forward, camera.up).normalize();

      let dx = forward.x * -iz + right.x * ix;
      let dz = forward.z * -iz + right.z * ix;
      const len = Math.hypot(dx, dz) || 1;
      const magnitude=Math.min(1,Math.hypot(ix,iz));
      const targetX=dx/len*speed*magnitude, targetZ=dz/len*speed*magnitude;
      const reversing=targetX*walkVX+targetZ*walkVZ<0;
      const response=-Math.expm1(-(moving?(reversing?34:26):32)*dt);
      walkVX+=(targetX-walkVX)*response;
      walkVZ+=(targetZ-walkVZ)*response;
      dx=walkVX*dt;dz=walkVZ*dt;

      // Keep a sprint from jumping completely across a thin obstacle on a slow frame.
      const steps = Math.max(1,Math.ceil(Math.hypot(dx,dz)/PLAYER_RADIUS));
      dx /= steps;
      dz /= steps;
      for (let step=0; step<steps; step++) {
        // Axis-separated AABB rejection: try X, then Z, so we slide along walls.
        const { x, z } = camera.position;
        const px = x + dx;
        if (!hitsBox(px, camera.position.z)) {
          camera.position.x = THREE.MathUtils.clamp(px, bounds.minX, bounds.maxX);
        }
        const pz = z + dz;
        if (!hitsBox(camera.position.x, pz)) {
          camera.position.z = THREE.MathUtils.clamp(pz, bounds.minZ, bounds.maxZ);
        }
        if (camera.position.x === x && camera.position.z === z) {
          // Axis separation can pin the player at a rounded bumper corner.
          const obstacle = movingObstacleAt(px, pz);
          const slide = obstacle?.heading !== undefined ? slideAlongCar(obstacle, x, z, dx, dz) : null;
          if (slide) {
            const nextX = THREE.MathUtils.clamp(x + slide[0], bounds.minX, bounds.maxX);
            const nextZ = THREE.MathUtils.clamp(z + slide[1], bounds.minZ, bounds.maxZ);
            if (!hitsBox(nextX, nextZ)) {
              camera.position.x = nextX;
              camera.position.z = nextZ;
            }
          }
        }
      }
    }

    // Actual travel keeps footsteps quiet when pushing against a wall.
    const speed=Math.hypot(camera.position.x-startX,camera.position.z-startZ)/Math.max(dt,.00001);
    stepWalk(gait,speed,dt);
    camera.position.y=EYE_HEIGHT+gait.height;
    applyLens(camera,gait.fov);
  }

  /** Set spawn position/yaw from the plan. @param {[number,number]} pos @param {number} yawDeg */
  function setSpawn(pos, yawDeg) {
    walkVX=walkVZ=0;
    camera.position.set(pos[0], EYE_HEIGHT, pos[1]);
    camera.rotation.set(0, THREE.MathUtils.degToRad(yawDeg), 0);
  }

  /** Enable/disable the WASD walking-movement update. Driving and streetcar-riding
   * systems call setEnabled(false) to take over the camera, and setEnabled(true) to
   * hand it back on exit.
   * @param {boolean} v */
  function setEnabled(v) {
    walkVX=walkVZ=0;
    enabled=v;
    controls.enabled=enabled && !isInputBlocked();
    gait.amplitude=0;
    gait.fov=camera.fov ?? 70;
  }

  /** Read-only reference to the raw, unpadded collider boxes registered via addColliders —
   * for systems that need their own collision padding (e.g. car-sized instead of player-sized).
   * @returns {Array<{minX:number,maxX:number,minZ:number,maxZ:number}>} */
  function getColliderBoxes() { return rawBoxes; }

  return { controls, requestPointerLock, update, setSpawn, addColliders, addMovingColliders, getMovingColliderBoxes, setEnabled, setInputBlocked, isInputBlocked, getColliderBoxes, setVirtualMove, getVirtualMove,
    dispose() {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      domElement.removeEventListener('click', onClick);
      domElement.removeEventListener('pointerdown', onPointerDown);
      domElement.removeEventListener('pointermove', onPointerMove);
      domElement.removeEventListener('pointerup', onPointerUp);
      domElement.removeEventListener('pointercancel', onPointerUp);
      controls.dispose();
    }
  };
}
