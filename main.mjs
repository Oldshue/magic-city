// main.js — Magic City 1929 Everyday (first-person prototype)
import * as THREE from 'three';
import { buildWorld } from './world.mjs';
import { createCity, advance, setBeat, currentPeriod, clockText } from './simulation.mjs';

const $ = id => document.getElementById(id);
const viewport = $('viewport'), welcome = $('welcome'), startBtn = $('start'),
      placeEl = $('place'), clockEl = $('clock-time'), statusEl = $('status'),
      captionEl = $('caption'), observeBtn = $('observe');

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe4f5, 30, 120);
scene.background = new THREE.Color(0xcfe4f5);

const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.1, 300);
camera.position.set(0, 1.66, 30);

const renderer = new THREE.WebGLRenderer({ canvas: viewport, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);

const ambient = new THREE.AmbientLight(0xffffff, 1.0);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xfff2d8, 1.4);
sun.position.set(30, 60, 20);
scene.add(sun);

const world = buildWorld(scene);
const city = createCity();

// state
let yaw = 0, pitch = 0, started = false, locked = false;
const keys = {};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const boxes = (world.colliders || []);

function collide(p) {
  for (const b of boxes) {
    const nx = clamp(p.x, b.minX, b.maxX), nz = clamp(p.z, b.minZ, b.maxZ);
    const dx = p.x - nx, dz = p.z - nz;
    if (dx * dx + dz * dz < 0.35 * 0.35) {
      // push out along smallest penetration
      const pxl = p.x - b.minX + 0.35, pxr = b.maxX - p.x + 0.35;
      const pzl = p.z - b.minZ + 0.35, pzr = b.maxZ - p.z + 0.35;
      const m = Math.min(pxl, pxr, pzl, pzr);
      if (m === pxl) p.x = b.minX - 0.35;
      else if (m === pxr) p.x = b.maxX + 0.35;
      else if (m === pzl) p.z = b.minZ - 0.35;
      else p.z = b.maxZ + 0.35;
    }
  }
  p.x = clamp(p.x, -8.3, 8.3);
  p.z = clamp(p.z, -37, 37);
}

// input
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'Escape' && locked) document.exitPointerLock();
});
addEventListener('keyup', e => keys[e.code] = false);
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// pointer lock + drag fallback
viewport.addEventListener('click', () => {
  if (!started) return;
  if (!locked) viewport.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === viewport;
});
document.addEventListener('mousemove', e => {
  if (locked) { yaw -= e.movementX * 0.0025; pitch = clamp(pitch - e.movementY * 0.0025, -1.2, 1.2); }
});
let dragging = false, lx = 0, ly = 0;
viewport.addEventListener('touchstart', e => { dragging = true; lx = e.touches[0].clientX; ly = e.touches[0].clientY; }, { passive: true });
viewport.addEventListener('touchmove', e => {
  if (!dragging) return;
  const t = e.touches[0];
  yaw -= (t.clientX - lx) * 0.005; pitch = clamp(pitch - (t.clientY - ly) * 0.005, -1.2, 1.2);
  lx = t.clientX; ly = t.clientY;
}, { passive: true });
viewport.addEventListener('touchend', () => dragging = false);

// touch buttons
document.querySelectorAll('[data-key]').forEach(btn => {
  const code = btn.dataset.key;
  const on = e => { e.preventDefault(); keys[code] = true; };
  const off = e => { e.preventDefault(); keys[code] = false; };
  btn.addEventListener('touchstart', on, { passive: false });
  btn.addEventListener('touchend', off, { passive: false });
  btn.addEventListener('mousedown', on); btn.addEventListener('mouseup', off); btn.addEventListener('mouseleave', off);
});

// start
startBtn.addEventListener('click', () => {
  started = true;
  welcome.style.display = 'none';
  statusEl.textContent = 'Walking 20th Street';
  setTimeout(() => postBeat('auto'), 15000);
});

// observe
let lastBeat = -Infinity;
let beatPending = false;
async function postBeat(reason) {
  if (beatPending) return;
  const now = performance.now();
  if (reason === 'auto' && now - lastBeat < 100000) return;
  lastBeat = now;
  beatPending = true;
  try {
    const res = await fetch('/api/beat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ period: currentPeriod(city), nearby: '20th Street' })
    });
    if (!res.ok) throw new Error('beat request failed: ' + res.status);
    const data = await res.json();
    if (data && data.activity) {
      setBeat(city, data.activity, data.caption);
      showCaption(data.caption || '');
    }
  } catch (err) {
    statusEl.textContent = 'Beat unavailable — walking on';
    console.error('beat error', err);
  } finally {
    beatPending = false;
  }
}
observeBtn.addEventListener('click', () => postBeat('manual'));

let captionTimer = null;
function showCaption(text) {
  if (!text) { captionEl.style.display = 'none'; return; }
  captionEl.textContent = text;
  captionEl.style.display = 'block';
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => captionEl.style.display = 'none', 6000);
}

// resize
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// snapshot
window.magicCitySnapshot = () => ({
  x: camera.position.x, z: camera.position.z,
  minutes: city.minute, actorCount: city.actors.length, beat: city.beat
});

// loop
const clock = new THREE.Clock();
const dayTint = new THREE.Color(0xcfe4f5), duskTint = new THREE.Color(0xf7c98b), nightTint = new THREE.Color(0x2b3a5e);

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);

  if (started) {
    const speed = 4.2;
    let mx = 0, mz = 0;
    if (keys.KeyW || keys.ArrowUp) mz = -1;
    if (keys.KeyS || keys.ArrowDown) mz = 1;
    if (keys.KeyA || keys.ArrowLeft) mx = -1;
    if (keys.KeyD || keys.ArrowRight) mx = 1;
    if (mx || mz) {
      const len = Math.hypot(mx, mz); mx /= len; mz /= len;
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      camera.position.x += (mx * cos + mz * sin) * speed * dt;
      camera.position.z += (-mx * sin + mz * cos) * speed * dt;
      collide(camera.position);
    }
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    advance(city, dt);
    clockEl.textContent = clockText(city);
    placeEl.textContent = '20th Street North';
    world.update(city, dt);

    // day tint from city minute
    const t = (city.minute % 1440) / 1440;
    const c = t < 0.5 ? dayTint.clone().lerp(duskTint, t * 2) : duskTint.clone().lerp(nightTint, (t - 0.5) * 2);
    scene.background = c; scene.fog.color = c;
  }

  renderer.render(scene, camera);
}
tick();
