import * as THREE from '../../vendor/three.module.min.js';
import { GLTFLoader } from '../../vendor/addons/loaders/GLTFLoader.js';
import { prepareCharacter } from './street-characters.js';
import { clone } from '../../vendor/addons/utils/SkeletonUtils.js';
import { createStreetPose } from './street-pose.js';
import { createDriverContacts } from './driver-contact.js';
import { addDetectiveCuffs } from './detective-cuffs.js';
import { DRIVER_MARK } from './vehicle-motion.mjs';
import { pocketSquare } from '../gameplay/shop-state.mjs';

const SCALE = .94;
const WALK_SPEED = 1.10;
let driverSource;

function loadDriver() {
  driverSource ??= new GLTFLoader().loadAsync('./data/art/detective.glb?v=tailoring').then(source=>{
    prepareCharacter(source.scene);
    // Give the cocked crown clearance over the hair at the temples and nape.
    source.scene.traverse(mesh=>{
      if(!mesh.isMesh || !/fedora/i.test(mesh.material.name))return;
      const g=mesh.geometry.clone();
      g.computeBoundingBox();
      const center=g.boundingBox.getCenter(new THREE.Vector3());
      g.translate(-center.x,-center.y,-center.z).scale(1.15,1.09,1.15).translate(center.x,center.y,center.z);
      mesh.geometry=g;
    });
    return source;
  });
  return driverSource;
}

/** The same detective steps into the cabin, grips the wheel and steps out. */
export function createDriverPerformer(scene,{motoristColor,wardrobe}={}) {
  const group = new THREE.Group();
  group.name = motoristColor === undefined ? 'Playable detective' : 'Traffic motorist';
  group.scale.setScalar(SCALE);
  group.visible = false;
  scene.add(group);
  const actions = new Map();
  let mixer, active, waiting, contacts, silk, worn, streetPose;
  let gripWeight = 0, gripFitted = false;
  const arrival = new THREE.Vector3();
  loadDriver().then(({scene:source,animations})=>{
    const asset = clone(source);
    if (motoristColor === undefined) addDetectiveCuffs(asset);
    asset.traverse(object=>{
      if (!object.isMesh || object.material.name!=='Pocket square silk') return;
      object.visible=false;
      if (wardrobe) {
        silk=object;
        silk.material=silk.material.clone();
      }
    });
    if (motoristColor !== undefined) {
      const tint = new THREE.Color(motoristColor);
      asset.traverse(object=>{
        if (!object.isMesh) return;
        object.castShadow = false;
        if (/suit_tie|fedora/i.test(object.material.name)) {
          object.material = object.material.clone();
          object.material.color.lerp(tint,.37);
        }
      });
    }
    group.add(asset);
    mixer = new THREE.AnimationMixer(asset);
    for (const name of ['Idle','Walk','Board','Disembark','DisembarkPassenger','Steer']) {
      const clip = animations.find(item=>item.name === name);
      if (!clip) throw new Error('Missing ' + name + ' animation');
      actions.set(name,mixer.clipAction(clip));
    }
    if (motoristColor === undefined) {
      const idle = actions.get('Idle');
      idle.play();
      mixer.update(0);
      contacts = createDriverContacts(asset, group);
      streetPose = createStreetPose(asset);
      idle.stop();
    }
    if (waiting) play(waiting.name,waiting.pose,0);
    waiting = null;
  }).catch(error=>console.warn('[magic-city] The detective mesh is unavailable:', error.message));

  function play(name, pose, dt) {
    contacts?.restore();
    streetPose?.restore();
    const next = actions.get(name);
    if (!next) {
      waiting = {name,pose};
      return false;
    }
    if (active !== next) {
      active?.stop();
      next.reset().play();
      active = next;
    }
    next.paused = pose !== null;
    if (pose !== null) next.time = next.getClip().duration * Math.min(0.999999,pose);
    mixer.update(dt);
    if (silk && worn!==wardrobe.pocketSquare) {
      worn=wardrobe.pocketSquare;
      const variant=pocketSquare(worn);
      silk.visible=Boolean(variant);
      if (variant) silk.material.color.setHex(variant.color);
    }
    group.userData.motion = name;
    return true;
  }

  function mount(car) {
    if (group.parent !== car.chassis) car.chassis.add(group);
    group.position.set(0,0,0);
    group.rotation.y = 0;
    group.visible = true;
  }

  return {
    approach(x, z, heading, speed, dt, heightAt) {
      gripWeight = 0;
      if (group.parent !== scene) scene.add(group);
      group.position.set(x, heightAt(x, z), z);
      group.rotation.y = heading;
      group.visible = true;
      const walk = actions.get('Walk');
      if (walk) walk.timeScale = speed / (SCALE * WALK_SPEED);
      if (play(speed > 0.02 ? 'Walk' : 'Idle', null, dt)) {
        streetPose?.apply(speed>.02 ? walk.time/walk.getClip().duration : null);
        contacts?.groundWalk(heightAt);
      }
    },
    access(car, motion, phase, heightAt) {
      gripWeight = 0;
      const align = contacts && motion.clip === 'Board' && group.visible && group.parent !== car.chassis;
      if (align) contacts.hipPosition(arrival);
      mount(car);
      if (!play(motion.clip, phase, 0)) return;
      const frame = phase * motion.frames - motion.slide;
      // Fit the authored seated pose and street mark before grounding
      // the feet and reaching the handles.
      const {driverMark,seatOffset:[x,y,z]} = car.configuration;
      const seated = motion.clip === 'Board' ? THREE.MathUtils.smoothstep(frame,26,49)
        : 1-THREE.MathUtils.smoothstep(frame,-motion.slide,36);
      group.position.set(
        THREE.MathUtils.lerp(motion.side*(driverMark.x-DRIVER_MARK.x),x,seated),
        y*seated,
        THREE.MathUtils.lerp(driverMark.z-DRIVER_MARK.z,z,seated),
      );
      if (align) contacts.alignFrom(arrival);
      group.userData.accessFrame = frame;
      contacts?.access(car, motion, frame, heightAt);
    },
    drive(car, dt = 0) {
      mount(car);
      const grip = THREE.MathUtils.clamp(.5 + car.steeringWheel.rotation.z/(2*.693),0,1);
      group.position.set(...car.configuration.seatOffset);
      if (contacts && !gripFitted && play('Steer',.5,0)) {
        contacts.fitWheelGrip(car.steeringWheel);
        gripFitted = true;
      }
      const posed = play('Steer',grip,0);
      if (posed && contacts) {
        gripWeight = Math.min(1,gripWeight + dt * 6);
        contacts.gripWheel(car.steeringWheel,gripWeight);
      }
    },
    hide() {
      group.visible = false;
      gripWeight = 0;
      contacts?.restore();
      streetPose?.restore();
      waiting = null;
      active?.stop();
      active = null;
    },
  };
}
