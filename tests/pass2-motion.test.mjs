import test from 'node:test';
import assert from 'node:assert/strict';
import {createChaseMotion,stepChase} from '../src/engine/camera-motion.mjs';
import {stepDrift,stepSedanControls,LARGE_SEDAN} from '../src/engine/vehicle-motion.mjs';

function chase(hz,slip,turn=.6){
  const s=createChaseMotion();
  for(let i=0;i<hz;i++) stepChase(s,.4,18,turn,1/hz,slip);
  return s;
}
function sedan(){return {configuration:LARGE_SEDAN,speed:11,steeringAngle:0,drift:0,slip:0};}
function slide(wet){
  const car=sedan();
  for(let i=0;i<24;i++)stepDrift(car,true,1,1/60,wet);
  return car;
}
test('chase lead and boom agree at 30 and 120 Hz',()=>{
  const slow=chase(30,-3),fast=chase(120,-3);
  for(const key of ['lead','boom','bank','yaw'])assert.ok(Math.abs(slow[key]-fast[key])<1e-6,key);
});
test('chase widens through a slide and settles after parking',()=>{
  const s=chase(60,-4);
  assert.ok(s.boom>chase(60,0).boom && s.boom<=1.53);
  assert.ok(s.lead>0 && Math.abs(s.lead+chase(60,4,-.6).lead)<1e-6);
  for(let i=0;i<120;i++)stepChase(s,.4,0,0,1/60);
  assert.ok(s.boom<.001 && Math.abs(s.lead)<.001);
});
test('wet macadam increases handbrake slip and saturates at full wetness',()=>{
  const wet=slide(1);
  assert.ok(wet.slip<slide(0).slip && wet.slip>=-5.5);
  assert.equal(slide(2).slip,wet.slip);
});
test('countersteering arrests the slide faster than coasting',()=>{
  const coast=slide(1),counter={...coast};
  stepDrift(coast,false,0,1/60,1);
  stepDrift(counter,false,-1,1/60,1);
  assert.ok(Math.abs(counter.slip)<Math.abs(coast.slip));
});
test('sedan controls pass road wetness through to the tires and suppress drift while parking',()=>{
  const wet=sedan(),dry=sedan(),park=sedan();
  for(let i=0;i<10;i++){
    stepSedanControls(wet,1,1,false,1/60,true,1);
    stepSedanControls(dry,1,1,false,1/60,true,0);
    stepSedanControls(park,0,1,true,1/60,true,1);
  }
  assert.ok(Math.abs(wet.slip)>Math.abs(dry.slip));
  assert.equal(Math.abs(park.slip),0);
});
