import test from 'node:test';
import assert from 'node:assert/strict';
import { STREETCAR_GAUGE, streetcarTrackChunks } from '../src/engine/street-details.js';

test('ground-level trolley routes produce deduplicated standard-gauge track through Explore spawn',()=>{
  const lines=[
    {name:'Red Line',path:[[0,-100],[0,200]]},
    {name:'Bessemer Limited',path:[[0,140],[0,420]]},
    {name:'Belt Loop (Elevated)',path:[[-260,-340],[260,-340]]},
  ];
  const chunks=streetcarTrackChunks(lines,6);
  assert.equal(STREETCAR_GAUGE,1.435);
  assert.ok(chunks.some(chunk=>Math.abs(chunk.mx)<.01&&chunk.mz>45&&chunk.mz<60));
  assert.ok(chunks.every(chunk=>Math.abs(chunk.mz+340)>1),'elevated guideway is not paved as street track');
  for(let i=0;i<chunks.length;i++)for(let j=i+1;j<chunks.length;j++){
    assert.ok(Math.hypot(chunks[i].mx-chunks[j].mx,chunks[i].mz-chunks[j].mz)>=1.35);
  }
});
