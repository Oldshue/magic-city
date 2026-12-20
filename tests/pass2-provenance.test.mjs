import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';

// The Chrome test owns current captures and their manifest. This independent
// check reads only immutable references so parallel tests cannot race a render.
const reference='artifacts/pass2-reference';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function dimensions(bytes){
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  for(let i=2;i+9<bytes.length && bytes[i]===255;){
    if([192,193,194].includes(bytes[i+1]))return [bytes.readUInt16BE(i+7),bytes.readUInt16BE(i+5)];
    const length=bytes.readUInt16BE(i+2);assert.ok(length>=2);i+=2+length;
  }
  assert.fail('JPEG dimensions missing');
}
test('Preserved 1080p references include the original moving dusk route',{skip:!existsSync(reference+'/revision.json')},()=>{
  const baseline=JSON.parse(readFileSync(reference+'/revision.json','utf8'));
  assert.equal(baseline.images.length,4);
  for(const {name,sha256} of baseline.images){
    assert.match(name,/^0[1-4]-[a-z0-9-]+\.jpg$/);
    const bytes=readFileSync(reference+'/'+name);
    assert.equal(hash(bytes),sha256);
    assert.deepEqual(dimensions(bytes),[1920,1080]);
  }
  const dusk=readFileSync('artifacts/pass1-originals/04-moving-dusk-rain.png');
  assert.equal(hash(dusk),'4ac9c63aab85a3339ca7d433e9fd767222711ac66773aaef69b45ea51d7f5ecb');
  assert.deepEqual([dusk.readUInt32BE(16),dusk.readUInt32BE(20)],[1920,1080]);
});
