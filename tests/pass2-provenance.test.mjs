import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {hostname} from 'node:os';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const reference='artifacts/pass2-reference';
function dimensions(bytes){
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  for(let i=2;i+9<bytes.length && bytes[i]===255;){
    if([192,193,194].includes(bytes[i+1]))return [bytes.readUInt16BE(i+7),bytes.readUInt16BE(i+5)];
    const length=bytes.readUInt16BE(i+2);assert.ok(length>=2);i+=2+length;
  }
  assert.fail('JPEG dimensions missing');
}
test('Rendered 1080p comparisons retain the original captures and verify both image sizes',{skip:!existsSync(reference+'/revision.json')},()=>{
  const baseline=JSON.parse(readFileSync(reference+'/revision.json','utf8'));
  const out='artifacts/pass2-play';mkdirSync(out,{recursive:true});
  const report={host:hostname(),root:git('rev-parse','--show-toplevel'),branch:git('branch','--show-current'),head:git('rev-parse','HEAD'),main:git('rev-parse','origin/main'),base:baseline.head,ancestry:git('log','-2','--format=%H %P %s'),committed:git('diff','--name-only',baseline.head,'HEAD').split('\n').filter(Boolean),images:[]};
  assert.equal(baseline.images.length,4);
  for(const {name,sha256} of baseline.images){
    assert.match(name,/^0[1-4]-[a-z0-9-]+\.jpg$/);
    const before=readFileSync(reference+'/'+name),after=readFileSync('.shots/'+name);
    assert.equal(hash(before),sha256);
    assert.deepEqual(dimensions(before),[1920,1080]);
    assert.deepEqual(dimensions(after),[1920,1080]);
    assert.notEqual(hash(after),sha256);
    writeFileSync(out+'/'+name,after);
    assert.equal(hash(readFileSync(out+'/'+name)),hash(after));
    report.images.push({name,dimensions:dimensions(after),sha256,currentSHA256:hash(after)});
  }
  writeFileSync(out+'/revision.json',JSON.stringify(report,null,2));
});
