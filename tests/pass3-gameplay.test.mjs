import test,{afterEach,after} from 'node:test';
import {mkdirSync,writeFileSync} from 'node:fs';

const results=[];
afterEach(t=>results.push({name:t.name,passed:t.passed,error:t.error?.message}));
after(()=>{
  mkdirSync('artifacts/pass3-play',{recursive:true});
  writeFileSync('artifacts/pass3-play/unit-results.json',JSON.stringify({finished:new Date().toISOString(),results},null,2));
});
import assert from 'node:assert/strict';
import {stepFootBoom,toggleFootView} from '../src/engine/foot-camera.mjs';
import {stepStartle,wantedBadges,walkingClearance} from '../src/gameplay/street-reactions.mjs';
import {createStreetPressure} from '../src/gameplay/street-pressure.mjs';
import {engineNote,LARGE_SEDAN,FORD_TUDOR} from '../src/engine/vehicle-motion.mjs';

test('Foot view preserves default and ignores repeat, modal and mounted input',()=>{
  const state={enabled:false,blend:0};
  for(const args of [[true,false,false],[false,true,false],[false,false,true]])assert.equal(toggleFootView(state,...args),false);
  assert.equal(toggleFootView(state,false,false,false),true);
  stepFootBoom(state,.05,0,0,0,0,[],[]);
  assert.ok(state.x>0 && state.z>0 && state.blend<1);
  toggleFootView(state,false,false,false);
  for(let i=0;i<80;i++)stepFootBoom(state,1/60,0,0,0,0,[],[]);
  assert.equal(state.blend,0);
});

test('Shoulder boom retracts before walls and vehicles then recovers gradually',()=>{
  const state={enabled:true,blend:1},wall=[{minX:-2,maxX:2,minZ:1.4,maxZ:2}];
  for(const [fixed,moving] of [[wall,[]],[[],wall]]){
    state.blend=1;stepFootBoom(state,.016,0,0,0,0,fixed,moving);
    assert.ok(state.z>0 && state.z<1.12);
    const z=state.z;stepFootBoom(state,.016,0,0,0,0,[],[]);
    assert.ok(state.z>z && state.z<2.85);
  }
});

test('A passing pedestrian stays clear of the detective through a head-on crossing',()=>{
  const p={},eye={x:0,z:0};
  for(let i=-20;i<=20;i++){
    walkingClearance(p,eye,0,i/10,0,1/60);
    assert.ok(Math.hypot(p.clearX,p.clearZ)>=.879);
  }
});

test('A walker already outside the passing radius does not jump across the detective',()=>{
  const p={passSide:1,passOffset:0};
  walkingClearance(p,{x:0,z:0},-1.4,0,0,1/60);
  assert.equal(p.clearX,-1.4);
});

test('Horn and fast traffic make nearby walkers recoil away and recover',()=>{
  const p={},car={driving:true,x:0,z:0,speed:3,horn:false};
  assert.equal(stepStartle(p,car,3,4,.1),0);
  car.horn=true;assert.equal(stepStartle(p,car,15,0,.1),0);
  assert.ok(stepStartle(p,car,3,4,.1)>.5);
  assert.ok(Math.abs(p.awayX-.6)<1e-6 && Math.abs(p.awayZ-.8)<1e-6);
  car.horn=false;car.speed=-14;assert.ok(stepStartle({},car,5,0,.1)>.5);
  car.driving=false;for(let i=0;i<35;i++)stepStartle(p,car,3,4,.1);
  assert.ok(p.recoil<.001);
});

test('Wanted badges reflect sight, capture pressure, pause and twelve-second escape',()=>{
  const law=createStreetPressure(),input={visible:true,driving:true,speed:15,nearestDistance:20};
  const count=()=>wantedBadges(law.snapshot());
  assert.equal(count(),0);law.update(1.5,input);assert.equal(count(),1);
  law.update(2.5,input);assert.equal(count(),2);
  law.update(.5,{...input,speed:0,nearestDistance:2});assert.equal(count(),3);
  assert.equal(law.snapshot().heat,2);
  law.update(9,{visible:false});assert.equal(count(),1);
  law.update(8,{blocked:true});assert.equal(law.snapshot().escapeRemaining,3);
  law.update(3,{visible:false});assert.equal(count(),0);
  law.update(.1,{...input,crashed:true});assert.equal(count(),2);
  assert.ok(law.surrender());assert.equal(count(),0);
});

test('Packard and Tudor rev under load, shift down in pitch and avoid hunting',()=>{
  for(const configuration of [LARGE_SEDAN,FORD_TUDOR]){
    const car={configuration,speed:0};assert.equal(engineNote(car,0),configuration.idleNote);
    assert.ok(engineNote(car,1)>configuration.idleNote);
    car.speed=configuration.maxSpeed*.31;const before=engineNote(car,1);
    car.speed=configuration.maxSpeed*.33;assert.ok(engineNote(car,1)<before);assert.equal(car.gear,2);
    car.speed=configuration.maxSpeed*.30;engineNote(car,1);assert.equal(car.gear,2);
    car.speed=configuration.maxSpeed*.7;engineNote(car,1);assert.equal(car.gear,3);
  }
});
