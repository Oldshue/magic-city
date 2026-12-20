import test from 'node:test';
import assert from 'node:assert/strict';
import {advanceTraffic,speedBefore} from '../src/engine/traffic-motion.mjs';

test('Traffic eases into motion, tapers at cruise and respects stopping clearance',()=>{
  for(const fps of [30,60,120]){
    let v=0,peak=0,launch,nearCruise;
    for(let i=0;i<8*fps;i++){
      const [next,d]=advanceTraffic(v,8,Infinity,1/fps);
      const accel=(next-v)*fps;
      if(!i)launch=accel;
      if(v>7.9)nearCruise=accel;
      peak=Math.max(peak,accel);
      assert.ok(next>=v&&next<=8&&d>0);v=next;
    }
    assert.ok(launch<1.2&&peak>2&&nearCruise<.3&&v>7.99);
    let room=16;
    for(let i=0;i<5*fps;i++){
      const [next,d]=advanceTraffic(v,speedBefore(room),room,1/fps);
      assert.ok(d>=0&&d<=room);room-=d;v=next;
    }
    assert.equal(v,0);assert.ok(room<.01);
  }
});
