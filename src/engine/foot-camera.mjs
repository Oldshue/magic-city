import {clearCameraFraction} from './vehicle-motion.mjs';

export function toggleFootView(state,blocked,mounted,repeat) {
  if (!blocked && !mounted && !repeat) state.enabled=!state.enabled;
  return state.enabled;
}

// Retract immediately when obstructed. Ease outward only into clear space.
export function stepFootBoom(state,dt,x,z,yaw,pitch,boxes,moving) {
  const s=Math.sin(yaw),c=Math.cos(yaw);
  const back=2.85*Math.cos(pitch);
  const dx=s*back+c*.71, dz=c*back-s*.71;
  const limit=Math.min(clearCameraFraction(boxes,x,z,x+dx,z+dz),clearCameraFraction(moving,x,z,x+dx,z+dz));
  const target=state.enabled?limit:0;
  state.blend=Math.min(limit,state.blend+(target-state.blend)*-Math.expm1(-10*dt));
  if (!state.enabled && state.blend<.001) state.blend=0;
  state.x=x+dx*state.blend;
  state.z=z+dz*state.blend;
  state.lift=(.37-2.85*Math.sin(pitch))*state.blend;
  return state;
}
