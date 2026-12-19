import test from 'node:test';
import assert from 'node:assert/strict';
import {stepWalk,stepChase,createChaseMotion,easeAccess,kickCamera} from '../src/engine/camera-motion.mjs';
import {stepSedanControls, FORD_TUDOR,LARGE_SEDAN} from '../src/engine/vehicle-motion.mjs';

const car=(speed,configuration=LARGE_SEDAN)=>({speed,configuration,steeringAngle:0});
test('walking lens opens with travel and settles after a blocked step',()=>{
  const gait={phase:0,amplitude:0,fov:70};
  for(let i=0;i<60;i++) stepWalk(gait,6.5,1/60);
  const walk=gait.fov;
  for(let i=0;i<60;i++) stepWalk(gait,16.8,1/60);
  assert.ok(walk>70 && gait.fov>walk && gait.fov<=77 && Math.abs(gait.height)<.075);
  for(let i=0;i<120;i++) stepWalk(gait,0,1/60);
  assert.ok(Math.abs(gait.height)<.0001 && gait.fov<70.001);
});
test('access easing is monotone and comes to rest at both endpoints',()=>{
  assert.equal(easeAccess(-1),0);assert.equal(easeAccess(2),1);
  for(let i=1;i<=100;i++) assert.ok(easeAccess(i/100)>=easeAccess((i-1)/100));
  assert.ok(easeAccess(.01)<.00002 && easeAccess(.99)>.99998);
});
test('chase spring follows the short arc and is independent of frame subdivision',()=>{
  const a=createChaseMotion(), b=createChaseMotion();
  a.yaw=b.yaw=Math.PI-.02;
  stepChase(a,-Math.PI+.02,18,.4,.1);
  for(let i=0;i<6;i++) stepChase(b,-Math.PI+.02,18,.4,1/60);
  assert.ok(Math.abs(a.yaw-b.yaw)<1e-9 && Math.abs(a.yaw+Math.PI)<.03);
  assert.ok(a.bank>0 && a.bank<.052 && a.fov>70);
});
test('impact shake is bounded and decays',()=>{
  const state=createChaseMotion();kickCamera(state,4);
  stepChase(state,0,0,0,.02);assert.ok(Math.abs(state.shake)>.01 && state.impulse<=.16);
  for(let i=0;i<60;i++) stepChase(state,0,0,0,1/60);
  assert.ok(Math.abs(state.shake)<.0001);
});
test('both sedans reduce steering lock at road speed',()=>{
  for(const config of [FORD_TUDOR,LARGE_SEDAN]){
    const slow=car(2,config),fast=car(17,config);
    stepSedanControls(slow,1,1,false,.025);stepSedanControls(fast,1,1,false,.025);
    assert.ok(slow.steeringAngle>fast.steeringAngle*3);
  }
});
test('handbrake sheds speed and creates recoverable opposing lateral slip',()=>{
  const a=car(16),b=car(16);
  for(let i=0;i<20;i++){
    stepSedanControls(a,1,1,false,.025,true);stepSedanControls(b,1,-1,false,.025,true);
  }
  assert.ok(a.braking && a.speed<16 && a.slip < -2 && a.slip===-b.slip);
  for(let i=0;i<40;i++) stepSedanControls(a,1,0,false,.025);
  assert.ok(Math.abs(a.slip)<.01 && a.drift<.01 && !a.braking);
});
test('parking and stationary handbrakes cannot initiate drift or reverse motion',()=>{
  const a=car(5);
  for(let i=0;i<50;i++) stepSedanControls(a,1,1,true,.025,true);
  assert.ok(a.speed===0 && a.slip===0 && a.drift===0);
  stepSedanControls(a,-1,1,false,.025,true);assert.ok(a.speed===0 && a.slip===0);
});
