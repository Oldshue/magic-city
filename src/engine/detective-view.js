import * as THREE from '../../vendor/three.module.min.js';
import {stepFootBoom,toggleFootView} from './foot-camera.mjs';
import {applyLens} from './camera-motion.mjs';

// Gameplay continues to use the eye transform for movement, prompts and patrol sight.
export function createDetectiveView(camera,controls,player,streetHeight,scene,texture) {
  const view=camera.clone(), angles=new THREE.Euler(0,0,0,'YXZ');
  const state={enabled:false,blend:0};
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(1.15,.92),new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,opacity:.94}));
  shadow.rotation.x=-Math.PI/2;
  shadow.name='Detective contact shadow';shadow.visible=false;scene.add(shadow);
  let yaw=0,pitch=0,heading=0,visible=false,previousX=0,previousZ=0;
  const arc=a=>Math.atan2(Math.sin(a),Math.cos(a));
  return {
    toggle(){toggleFootView(state,controls.isInputBlocked(),false,false);},
    release(access){
      if (access && state.blend>0) {
        access.from.copy(view.position);access.orientation.copy(view.quaternion);access.lens=view.fov;
      }
      if(visible)player.hide();
      visible=shadow.visible=false;state.blend=0;
    },
    render(dt,fly){
      const {x,y,z}=camera.position;
      const dx=x-previousX,dz=z-previousZ;
      previousX=x;previousZ=z;
      if(fly || controls.isInputBlocked()){this.release();return camera;}
      if(!state.enabled&&!state.blend)return camera;
      angles.setFromQuaternion(camera.quaternion,'YXZ');
      const snap=!state.blend||Math.hypot(dx,dz)>3;
      const follow=snap?1:-Math.expm1(-19*dt);
      yaw+=arc(angles.y-yaw)*follow;
      pitch+=(THREE.MathUtils.clamp(angles.x,-.97,.53)-pitch)*follow;
      stepFootBoom(state,dt,x,z,yaw,pitch,controls.getColliderBoxes(),controls.getMovingColliderBoxes());
      const blend=state.blend;
      const speed=snap?0:Math.hypot(dx,dz)/Math.max(.001,dt);
      if(snap)heading=yaw+Math.PI;
      if(speed>.05)heading+=arc(Math.atan2(dx,dz)-heading)*-Math.expm1(-15*dt);
      if(blend>.24){
        player.approach(x,z,heading,Math.min(2.85,speed*.35),dt,streetHeight);
        shadow.position.set(x,streetHeight(x,z)+.014,z);
        visible=shadow.visible=true;
      }else if(visible){player.hide();visible=shadow.visible=false;}
      if(!blend)return camera;
      view.aspect=camera.aspect;view.near=camera.near;view.far=camera.far;
      view.position.set(state.x,Math.max(.36,y+state.lift-(y-1.7)*blend*.62),state.z);
      view.rotation.set(angles.x+(pitch-angles.x-.175)*blend,angles.y+arc(yaw-angles.y)*blend,0,'YXZ');
      applyLens(view,camera.fov-6*blend);
      view.updateProjectionMatrix();view.layers.mask=camera.layers.mask;
      return view;
    }
  };
}
