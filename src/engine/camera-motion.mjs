// Distances in metres, time in seconds. All state belongs to one camera.
const damp = (a,b,k,dt) => a + (b-a) * -Math.expm1(-k*dt);
const unit = x => Math.max(0,Math.min(1,x));
export function easeAccess(t) {
  t=unit(t);
  return t*t*t*(10+t*(6*t-15));
}
export function stepWalk(state,speed,dt) {
  const stride=unit(speed/6.5), run=unit((speed-6.5)/10.3);
  state.phase=(state.phase+dt*stride*(1.72+run*.92)*Math.PI*2)%(Math.PI*4);
  state.amplitude=damp(state.amplitude,stride*(.032+.023*run),12,dt);
  state.height=state.amplitude*(Math.sin(state.phase)+.16*Math.sin(state.phase*2)+.12*Math.sin(state.phase*.5));
  state.fov=damp(state.fov,70+stride*1.6+run*5.4,6,dt);
  return state;
}
export function createChaseMotion() {
  return {yaw:0,velocity:0,bank:0,impulse:0,age:0,shake:0,fov:70,lead:0,boom:0};
}
export function kickCamera(state,amplitude) {
  state.impulse=Math.min(.16,Math.max(state.impulse,amplitude));
  state.age=0;
}
export function stepChase(state,heading,speed,turn,dt,slip=0) {
  const pace=unit(Math.abs(speed)/18);
  const lead=Math.max(-1.55,Math.min(1.55,turn*speed*.105+slip*.12));
  state.lead=damp(state.lead,lead,8,dt);
  state.boom=damp(state.boom,pace*(1.05+.48*unit(Math.abs(slip)/4)),5.2,dt);
  // Exact critically damped angular spring, taking the short arc across north.
  const delta=state.yaw-heading;
  const error=Math.atan2(Math.sin(delta),Math.cos(delta));
  const k=13-4*unit(Math.abs(speed)/22);
  const b=state.velocity+k*error, decay=Math.exp(-k*dt);
  state.yaw=heading+(error+b*dt)*decay;
  state.velocity=(state.velocity-k*b*dt)*decay;
  state.bank=damp(state.bank,Math.max(-.052,Math.min(.052,turn*speed*.006)),7,dt);
  state.age+=dt;
  state.impulse*=Math.exp(-9*dt);
  state.shake=state.impulse*(Math.sin(43*state.age)+.35*Math.sin(71*state.age));
  state.fov=damp(state.fov,70+8*unit(Math.abs(speed)/22),4.8,dt);
  return state;
}
export function applyLens(camera,fov) {
  if (!Number.isFinite(camera.fov) || Math.abs(camera.fov-fov)<.005) return;
  camera.fov=fov;
  camera.updateProjectionMatrix();
}
