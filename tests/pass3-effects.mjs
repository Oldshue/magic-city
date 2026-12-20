import assert from 'node:assert/strict';
import {writeFile,mkdir} from 'node:fs/promises';

// Observe the existing gain outputs in parallel. Never feed the taps back into the mix.
function installMeters(){
  const meters=[],clips={};
  document.tapSound=(name,node,hz)=>{
    const ac=node.context,m=ac.createAnalyser();m.fftSize=4096;node.connect(m);
    const data=new Float32Array(m.fftSize),entry={name,time:ac.currentTime,peakRms:0,minHz:1e6,maxHz:0};
    meters.push(entry);
    const tick=()=>{
      m.getFloatTimeDomainData(data);let energy=0;for(const n of data)energy+=n*n;
      const rms=Math.sqrt(energy/data.length);
      if(rms>entry.peakRms){entry.peakRms=rms;entry.peakTime=ac.currentTime;}
      if(rms>.00001 && hz){entry.minHz=Math.min(entry.minHz,hz.value);entry.maxHz=Math.max(entry.maxHz,hz.value);}
      entry.lastRms=rms;entry.state=ac.state;
      if(ac.currentTime-entry.time<1.2 || ['motor','master','siren','squeal','hiss'].includes(name))requestAnimationFrame(tick);
    };requestAnimationFrame(tick);
    if(name==='master'){
      const rec=ac.createScriptProcessor(2048,1,1);node.connect(rec);rec.connect(ac.destination);
      rec.onaudioprocess=e=>{if(document.clipName){const part=clips[document.clipName]??=[];if(part.length<160)part.push(e.inputBuffer.getChannelData(0).slice());}};
      document.clipData=()=>({rate:ac.sampleRate,clips:Object.fromEntries(Object.entries(clips).map(([k,v])=>[k,v.flatMap(a=>Array.from(a))]))});
    }
  };
  document.meters=meters;
}

export async function verifyEffects(page,start,enter){
  const dir='artifacts/pass3-play/effects';await mkdir(dir,{recursive:true});
  const key=page.keyboard,log={cameras:[],effects:{},audio:{},hud:[],clips:[]},chunks=[];
  let rate;
  const save=()=>writeFile(dir+'/effects.json',JSON.stringify(log,null,2));
  const clip=name=>page.evaluate(n=>{document.clipName=n;},name);
  async function collect(label){
    await clip(null);
    log.audio[label]=await page.evaluate(()=>document.meters);
    const result=await page.evaluate(()=>document.clipData());rate=result.rate;
    for(const [name,data] of Object.entries(result.clips)){
      log.clips.push({name,seconds:data.length/rate});const bytes=Buffer.alloc(data.length*2);
      data.forEach((x,i)=>bytes.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x))*32767),2*i));chunks.push(bytes,Buffer.alloc(Math.floor(rate*.25)*2));
    }await save();
  }
  async function pair(kind,name){
    const {image,...info}=await page.evaluate(k=>document.effectPair(k),kind);
    log.effects[name]=info;await writeFile(dir+'/'+name+'.png',Buffer.from(image,'base64'));await save();
    assert.ok(info.changed>20 && info.peak>4,name+' must visibly contribute to rendered pixels');
  }
  async function hud(name){
    const s=await page.evaluate(()=>{
      const b=document.querySelector('#mc-wanted-badges'),i=b.querySelector('.lit'),style=i&&getComputedStyle(i);
      return {phase:b.dataset.phase,lit:b.querySelectorAll('.lit').length,color:style?.color,opacity:style?.opacity,animation:style?.animationName,hidden:document.querySelector('#mc-police-hud').hidden,pressure:document.world.getStreetPressure()};
    });log.hud.push({name,...s});await save();
    if(!s.hidden)await page.locator('#mc-police-hud').screenshot({path:dir+'/'+name+'.png'});return s;
  }
  await page.addInitScript(installMeters);
  await start();await page.evaluate(()=>{const w=document.world;w.setPhase(.48);w.setWeather('clear');w.setSpawn(-10.92,42.18,0);});
  await page.locator('#mc-read-prompt').filter({hasText:'DRIVE · the oxblood Packard'}).waitFor();await key.press('e');
  await page.locator('#mc-read-prompt').filter({hasText:'LEAVE CAR'}).waitFor({timeout:30000});
  await page.waitForFunction(()=>document.world.getWeather().wetness<.05,null,{timeout:25000});
  for(const mode of ['chase','cabin','wheel','return']){
    if(mode!=='chase')await key.press('c');await page.waitForTimeout(500);
    const info=await page.evaluate(()=>({xyz:document.world.camera.position.toArray(),next:document.querySelector('#mc-driving-view').innerText}));
    log.cameras.push({mode,...info});await page.screenshot({path:dir+'/'+mode+'.jpg',quality:91});
  }
  const [a,b,c,d]=log.cameras.map(v=>v.xyz[1]);assert.ok(a>b+.3&&b>c+.3&&c>.3&&Math.abs(d-a)<.1);
  await pair('exhaust','idle1');await page.waitForTimeout(190);await pair('exhaust','idle2');
  assert.notEqual(log.effects.idle1.selected[0].y,log.effects.idle2.selected[0].y);
  await clip('horn');await key.press('h');await page.waitForTimeout(1050);await clip(null);
  await key.down('w');await page.waitForFunction(()=>document.world.getStreetPressure().speed>12);
  await clip('dry brake and drift');await key.down('d');await key.down('Space');
  await page.waitForFunction(()=>Math.abs(document.driveProbe.state().slip)>2);await page.waitForTimeout(140);
  await pair('smoke','drySmoke');await page.waitForTimeout(180);await key.up('Space');await key.up('d');await key.up('w');await collect('dry');
  assert.ok(log.effects.drySmoke.state.wetness<.05 && log.effects.drySmoke.state.braking);
  await start();await enter();await page.waitForFunction(()=>document.world.getWeather().wetness>.8,null,{timeout:25000});
  await key.down('w');await page.waitForFunction(()=>document.world.getStreetPressure().speed>12);await clip('wet brake and drift');
  await key.down('a');await key.down('Space');await page.waitForFunction(()=>Math.abs(document.driveProbe.state().slip)>2);
  await page.waitForTimeout(240);log.wet=await page.evaluate(()=>document.driveProbe.state());await page.waitForTimeout(220);
  await key.up('Space');await key.up('a');await key.up('w');await collect('wet');
  await start();await enter();await page.waitForFunction(()=>document.world.getWeather().wetness>.7,null,{timeout:25000});
  // A temporary solid obstacle on the Lincoln route exercises real collision physics.
  await page.evaluate(()=>{document.removeWall=document.driveProbe.wall();});await key.down('w');
  await page.waitForFunction(()=>document.driveProbe.state().speed>7);await clip('impact and pursuit');
  await page.waitForFunction(()=>document.driveProbe.state().impactSequence>0);await key.up('w');
  log.collision=await page.evaluate(()=>{document.removeWall();return {...document.driveProbe.state(),law:document.world.getStreetPressure()};});
  await page.waitForSelector('#mc-wanted-badges[data-phase=pursuit] i.lit');
  const first=await hud('chase1');await pair('beacon','beacon1');await page.waitForTimeout(350);await pair('beacon','beacon2');
  await page.waitForFunction(color=>getComputedStyle(document.querySelector('#mc-wanted-badges i.lit')).color!==color,first.color);
  const second=await hud('chase2');assert.ok(first.animation==='mcBadge' && first.color!==second.color);
  assert.notEqual(log.effects.beacon1.selected[0].alpha,log.effects.beacon2.selected[0].alpha);
  await page.waitForFunction(()=>document.meters.some(m=>m.name==='siren'&&m.peakRms>.0001&&m.maxHz-m.minHz>30));
  await page.evaluate(()=>{document.dropCar();document.world.setSpawn(-6,61,0);});
  await page.waitForSelector('#mc-wanted-badges[data-phase=searching] i.lit');await page.waitForTimeout(500);
  const search=await hud('search');await clip(null);assert.ok(Number(search.opacity)<1 && search.lit===2);
  await page.waitForFunction(()=>document.querySelectorAll('#mc-wanted-badges i.lit').length===1);await hud('cooling');
  await page.waitForFunction(()=>document.world.getStreetPressure().phase==='clear');await page.waitForTimeout(650);
  assert.ok((await hud('clear')).hidden);await collect('pursuit');
  const peak=(run,name)=>Math.max(0,...log.audio[run].filter(m=>m.name===name&&m.state==='running').map(m=>m.peakRms));
  for(const name of ['horn400','horn270','brake','thud','squeal','master'])assert.ok(peak('dry',name)>.00001,name);
  for(const name of ['latch','thud'])assert.ok(log.audio.pursuit.some(m=>m.name===name && m.peakRms>.00001 && m.time>=log.audio.pursuit.find(v=>v.name==='master').time+2 && Math.abs(m.time-log.audio.pursuit.filter(v=>v.name==='latch').at(-1).time)<.04),name);
  assert.ok(peak('wet','hiss')>peak('dry','hiss') && peak('wet','squeal')<peak('dry','squeal'));
  assert.ok(log.audio.pursuit.find(m=>m.name==='siren').lastRms<.0001);
  const pcm=Buffer.concat(chunks),header=Buffer.alloc(44);header.write('RIFF');header.writeUInt32LE(36+pcm.length,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40);
  await writeFile(dir+'/gameplay.wav',Buffer.concat([header,pcm]));await save();return log;
}
