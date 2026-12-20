import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Group,Bone,Vector3} from '../vendor/three.module.min.js';
import {createTrackContact,STREETCAR_GAUGE} from '../src/engine/street-details.js';

test('Tyres follow both rendered rails continuously across chunk boundaries and skip elevated lines',()=>{
  const at=createTrackContact([{name:'Red Line',path:[[0,-12],[0,12]]},{name:'Belt Loop (Elevated)',path:[[8,-12],[8,12]]}]);
  for(const s of [-1,1]){
    const x=s*STREETCAR_GAUGE/2;
    for(const z of [-6.01,-6,-5.99,0,6])assert.ok(Math.abs(at(x,z)-.01)<1e-6);
    assert.ok(at(x+.09,0)>.004 && at(x+.09,0)<.01);
    assert.equal(at(8+x,0),0);
  }
  assert.equal(at(0,0),.004);assert.equal(at(2,0),0);
});

import {createStreetPose} from '../src/engine/street-pose.js';
import {deflectSedan,stepSedanControls,LARGE_SEDAN,FORD_TUDOR} from '../src/engine/vehicle-motion.mjs';

test('A scrape preserves travel along either wall while a square hit stops the engine-driven advance',()=>{
  for(const sign of [-1,1])for(const nx of [0,1]){
    const nz=1-nx;
    const car={speed:sign*13,vx:sign*(5*nx+12*nz),vz:sign*(5*nz+12*nx),slip:1,drift:.8};
    assert.equal(deflectSedan(car,nx,nz),5);
    assert.equal(car.speed,sign*12);
    assert.equal(car.vx*nz+car.vz*nx,sign*12);
    assert.ok(sign*(car.vx*nx+car.vz*nz)<0);
    assert.ok(Math.hypot(car.vx,car.vz)<13);
    car.vx=nx*10;car.vz=nz*10;
    deflectSedan(car,nx,nz);assert.equal(Math.abs(car.speed),0);
  }
});

test('Both cars release wet handbrake slip progressively and self-center at different frame rates',()=>{
  for(const configuration of [LARGE_SEDAN,FORD_TUDOR])for(const fps of [30,60,120]){
    const car={configuration,speed:15,steeringAngle:0};
    for(let i=0;i<fps/2;i++)stepSedanControls(car,1,.85,false,1/fps,true,1);
    assert.ok(car.slip < -2 && car.drift>.9 && car.steeringAngle>0);
    for(let i=0;i<fps;i++){
      const before=car.slip;
      stepSedanControls(car,1,0,false,1/fps,false,1);
      assert.ok(car.slip>=before && car.slip<=0 && car.slip-before<1.2);
    }
    assert.ok(Math.abs(car.slip)<.01 && car.drift<.005 && car.steeringAngle<.001);
  }
});

test('Street rig narrows stance and relaxes arms without scale accumulation or damage to authored clips',()=>{
  const body=new Group();body.rotation.y=.75;body.scale.setScalar(.94);body.position.set(12,0,-9);
  function bone(base,name,x,y,z=0){const b=new Bone();b.name=name;b.position.set(x,y,z);base.add(b);return b;}
  const hip=bone(body,'pelvis',0,.95),head=bone(hip,'head',0,.66);
  for(const side of ['l','r']){
    const s=side==='l'?1:-1;
    const thigh=bone(hip,'thigh_'+side,s*.095,0);
    const knee=bone(thigh,'calf_'+side,s*.07,-.43);
    bone(knee,'foot_'+side,s*.05,-.43);
    const arm=bone(hip,'upperarm_'+side,s*.195,.47);
    const elbow=bone(arm,'lowerarm_'+side,s*.14,-.27);
    bone(elbow,'hand_'+side,s*.09,-.25);
  }
  const point=name=>body.worldToLocal(body.getObjectByName(name).getWorldPosition(new Vector3()));
  const pose=createStreetPose(body);
  for(let i=0;i<8;i++)pose.apply(null);
  assert.ok(Math.abs(point('foot_l').x-.096)<.002);
  assert.ok(Math.abs(point('hand_r').x+.227)<.002);
  assert.equal(head.scale.x,1.075);
  pose.apply(.25);const swing=point('hand_l').z;
  pose.apply(.75);assert.ok(swing-point('hand_l').z>.25);
  pose.restore();
  const gesture=point('hand_r');
  pose.apply(null,true);
  assert.ok(point('hand_r').distanceTo(gesture)<.001);
  assert.ok(Math.abs(point('foot_l').x-.096)<.002);
  pose.restore();assert.equal(head.scale.x,1);assert.equal(hip.position.x,0);
  assert.ok(Math.abs(point('foot_l').x-.215)<.001);
});

test('Shipped street and detective rigs contain the joints used by the shared pose',t=>{
  for(const name of ['detective','bank-clerk','shopkeeper','street-worker']){
    const glb=readFileSync(new URL('../data/art/'+name+'.glb',import.meta.url));
    const asset=JSON.parse(glb.toString('utf8',20,20+glb.readUInt32LE(12)));
    const names=new Set(asset.nodes.map(n=>n.name));
    for(const joint of ['pelvis','head','thigh_l','calf_r','foot_l','upperarm_r','lowerarm_l','hand_r'])assert.ok(names.has(joint),name+' '+joint);
    t.diagnostic(name+' '+asset.materials.map(m=>m.name).join(', '));
  }
});
