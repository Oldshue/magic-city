import test from 'node:test';
import assert from 'node:assert/strict';
import {hostname} from 'node:os';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
function jpegSize(bytes){
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  for(let i=2;i+9<bytes.length && bytes[i]===255;){
    if([192,193,194].includes(bytes[i+1]))return [bytes.readUInt16BE(i+7),bytes.readUInt16BE(i+5)];
    const length=bytes.readUInt16BE(i+2);assert.ok(length>=2);i+=2+length;
  }
  assert.fail('Missing JPEG dimensions');
}
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright';

// Exercise the actual static game in an isolated Chrome profile on the mini.
// Fulfill only game assets from this worktree. No server or external traffic.
test('Pass 1 Chrome walking, rainy driving, drift and pursuit at 1080p',{skip:!/mac[- ]?mini/i.test(hostname()),timeout:390000},async()=>{
  const out='artifacts/pass1-play';
  await mkdir(out,{recursive:true});
  const report={host:hostname(),started:new Date().toISOString(),errors:[],external:[],checks:[],bootMs:[]};
  await writeFile(out+'/report.json',JSON.stringify(report,null,2));
  const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--password-store=basic','--use-mock-keychain']});
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
  page.setDefaultTimeout(12000);
  const origin='http://127.0.0.1:19290';
  const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.glb':'model/gltf-binary','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg','.wav':'audio/wav','.woff2':'font/woff2','.svg':'image/svg+xml'};
  const pass2='e8241de4d918ee678d79762739ff476ab975745a';
  let replay=false;
  const compare=git('rev-parse','--is-shallow-repository')==='false' && git('rev-list','HEAD').split('\n').includes(pass2);
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin){report.external.push(url.origin);return route.abort();}
    const path=decodeURIComponent(url.pathname.slice(1))||'index.html';
    if(!/^(index\.html|(?:src|vendor|data|assets|styles)\/[^\\]+|[\w.-]+\.css)$/.test(path)||path.includes('..'))return route.fulfill({status:404,body:''});
    try{
      let body=replay && path.startsWith('src/') ? execFileSync('git',['show',pass2+':'+path],{maxBuffer:8388608}) : await readFile(resolve(path));
      if(!replay && path==='src/systems/audioBus.js')body=body.toString().replace('oscillator.connect(level).connect(destination);',`oscillator.connect(level).connect(destination);
        if(frequency===680 || frequency===810)document.tapSound?.(frequency===680?'siren':'squeal',level,oscillator.frequency);`);
      if(!replay && path==='src/systems/driving.js')body=body.toString()
        .replace('  function initAudio() {',`  document.dropCar=()=>finishExit(...(safeExitPoint(activeCar)??[activeCar.x,activeCar.z]));
  document.driveProbe={state:()=>({impactSequence,wetness:roadWetness,speed:activeCar?.speed,slip:activeCar?.slip,braking:activeCar?.braking}),wall:()=>{const boxes=controls.getColliderBoxes();const wall={minX:41,maxX:42,minZ:7,maxZ:16};boxes.push(wall);return ()=>{const i=boxes.indexOf(wall);if(i>=0)boxes.splice(i,1);};}};
  function initAudio() {`)
        .replace('    engine = { ac, bus, square, noiseFilter, rubber,hiss,',`    document.tapSound?.('hiss',rubber,hiss.frequency);document.tapSound?.('motor',bus);document.tapSound?.('master',master);
    engine = { ac, bus, square, noiseFilter, rubber,hiss,`)
        .replace('    o.start(t); o.stop',`    document.tapSound?.('horn'+freq,g,o.frequency);o.start(t); o.stop`)
        .replace('    source.start(now, 0, duration);',`    document.tapSound?.(kind,volume,filter.frequency);source.start(now, 0, duration);`)
        .replace('    pulse.start(start, 0, 0.14);',`    document.tapSound?.('thud',envelope,lowPass.frequency);pulse.start(start, 0, 0.14);`);
      // Expose the game's own render path only in the isolated Chrome test profile.
      if(!replay && path==='src/main.js')body=body.toString().replace('  const clock = new THREE.Clock();',`  document.effectPair=(kind)=>{
        const patrol=kind==='beacon';
        const mesh=scene.getObjectByName(patrol?'Patrol beacon sweep':'Driving beams, brake flare and tyre mist');
        const geo=mesh.geometry,{sourcePoint:p,tint:t,endPoint:e}=geo.attributes,eye=camera.clone();
        const selected=[];
        for(let i=0;i<geo.instanceCount;i++){
          if(patrol?p.getY(i)<.11:Math.abs(t.getZ(i)-(kind==='exhaust'?.8:.82))<.001){
            selected.push({i,x:p.getX(i),y:p.getY(i),z:p.getZ(i),alpha:t.getW(i),endX:e.getX(i),endZ:e.getZ(i)});
          }
        }
        if(!selected.length)throw Error('No active '+kind);
        if(patrol){const x=p.getX(0),z=p.getZ(0);eye.position.set(x-5,3.4,z-5);eye.lookAt(x,.5,z);}
        eye.updateMatrixWorld();
        const c=document.createElement('canvas');c.width=1920;c.height=540;const g=c.getContext('2d');
        function frame(side){film.render(scene,eye);g.drawImage(renderer.domElement,0,0,1920,1080,side*960,0,960,540);}
        try{
          wetStreet.capture(scene,eye,document.world.getWeather().wetness,document.world.getWeather().rainfall,0);
          for(const s of selected)t.setW(s.i,0);t.needsUpdate=true;frame(0);
          for(const s of selected)t.setW(s.i,s.alpha);t.needsUpdate=true;frame(1);
        }finally{for(const s of selected)t.setW(s.i,s.alpha);t.needsUpdate=true;wetStreet.finish();}
        const a=g.getImageData(0,0,960,540).data,b=g.getImageData(960,0,960,540).data;
        let changed=0,peak=0,red=0;
        for(let i=0;i<a.length;i+=4){const d=Math.max(b[i]-a[i],b[i+1]-a[i+1],b[i+2]-a[i+2]);if(d>3)changed++;peak=Math.max(peak,d);red+=b[i]-a[i];}
        return {selected,changed,peak,red,state:document.driveProbe.state(),image:c.toDataURL().split(',')[1]};
      };
      document.renderAtmosphereSample=(kind,dt,rain,glow)=>{
        const eye=camera.clone();
        if(kind==='road'){
          eye.position.set(-6.5,1.7,49.8);eye.lookAt(-6.5,.02,47.5);
        }else{
          const [x,z]=plan.landmarks.find(p=>p.id==='sloss-furnaces').position;
          eye.position.set(x,70,z+480);eye.lookAt(x,116,z);
        }
        eye.updateMatrixWorld();
        const material=sky.dome.material,original=material.fragmentShader;
        try{
          if(!glow){
            material.fragmentShader=original.replace('float coal=', 'sloss=0.; float coal=');
            if(material.fragmentShader===original)throw Error('Sloss control unavailable');
            material.needsUpdate=true;
          }
          wetStreet.capture(scene,eye,kind==='road'?1:0,rain,dt);
          film.render(scene,eye);
          const copy=document.createElement('canvas');copy.width=1920;copy.height=1080;
          copy.getContext('2d').drawImage(renderer.domElement,0,0);
          return copy;
        }finally{
          wetStreet.finish();
          if(!glow){material.fragmentShader=original;material.needsUpdate=true;}
        }
      };
      const clock = new THREE.Clock();`);
      await route.fulfill({body,contentType:types[extname(path)]||'application/octet-stream'});
    }
    catch{report.errors.push('Resource '+path);await route.fulfill({status:404,body:''});}
  });
  page.on('pageerror',e=>report.errors.push(e.stack?.slice(0,500)||e.message));
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('skipping district')||m.text().includes('failed to start'))report.errors.push(m.text().slice(0,400));});
  await page.addInitScript(()=>document.addEventListener('magic-city:ready',e=>{document.world=e.detail;document.gameCanvas=e.target;},true));
  const key=page.keyboard;
  const prompt=text=>page.locator('#mc-read-prompt').filter({hasText:text}).waitFor();
  const start=async(explore=false)=>{
    const began=performance.now();
    await page.goto(origin+'/',{timeout:45000});
    await page.waitForFunction(()=>!!document.world,null,{timeout:45000});
    report.bootMs.push(Math.round(performance.now()-began));
    assert.ok(await page.evaluate(()=>document.world.getStreetPressure()),'Police and driving must initialize. '+report.errors.join(' '));
    await page.locator('#mc-title-click').click();
    if(explore){
      await page.getByRole('button',{name:'Explore the city first'}).click();
      assert.equal(await page.locator('#mc-case-hud').isVisible(),false);
      assert.equal(await page.locator('#mc-journal-button').isVisible(),true);
      await key.press('j');
      await page.getByRole('button',{name:'Track the case'}).click();
      assert.equal(await page.locator('#mc-case-hud').isVisible(),true);
      await key.press('j');
      await page.getByRole('button',{name:'Explore without objectives'}).click();
      assert.equal(await page.locator('#mc-case-hud').isVisible(),false);
      await key.press('m');
      await page.locator('#mc-map-overlay').waitFor({state:'visible'});
      await key.press('m');
      await page.locator('#mc-map-overlay').waitFor({state:'hidden'});
    }else await page.getByRole('button',{name:/^(Take|Continue) the case/}).click();
  };
  const sample=ms=>page.evaluate(ms=>new Promise(done=>{
    const w=document.world,c=w.camera,p=c.position.clone();
    let first,frames=0,peakFov=0,lo=Infinity,hi=-Infinity,maxCalls=0;
    function tick(t){
      if(first===undefined)first=t;else frames++;
      peakFov=Math.max(peakFov,c.fov);lo=Math.min(lo,c.position.y);hi=Math.max(hi,c.position.y);maxCalls=Math.max(maxCalls,w.drawCalls());
      if(t-first<ms)return requestAnimationFrame(tick);
      done({frames,ms:t-first,fps:Math.round(frames*10000/(t-first))/10,metres:p.distanceTo(c.position),peakFov,bobRange:hi-lo,maxCalls,speed:w.getStreetPressure().speed});
    }requestAnimationFrame(tick);
  }),ms);
  const enter=async()=>{
    // Approach from the street on the driver's side, clear of the facade and
    // inside the interaction radius. Time the lighting transition separately.
    const transition=performance.now();
    await page.evaluate(()=>{document.world.setPhase(.91);document.world.setWeather('rain');});
    await page.waitForFunction(()=>Math.abs(document.world.getDayPhase()-.91)<.001,null,{timeout:35000});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
    (report.nightTransitionMs??=[]).push(Math.round(performance.now()-transition));
    await page.evaluate(()=>document.world.setSpawn(24.82,9.55,180));
    await prompt('DRIVE · the cream Lincoln');report.car=await page.locator('#mc-read-prompt').innerText();const began=performance.now();
    await key.press('e');
    await page.locator('#mc-read-prompt').filter({hasText:'LEAVE CAR'}).waitFor({timeout:30000});
    (report.entryMs??=[]).push(Math.round(performance.now()-began));
  };
  try{
    if(compare){
      assert.equal(git('diff','--name-only',pass2,'--','index.html','assets','data','styles','vendor'),'');
      report.comparison={pass2,chrome:browser.version(),routes:{}};
      for(const version of ['pass2','pass3']){
        replay=version==='pass2';
        const result=report.comparison.routes[version]={};
        await start();
        assert.deepEqual(await page.evaluate(()=>[document.gameCanvas.width,document.gameCanvas.height,document.gameCanvas.dataset.film]),[1920,1080,'linear-hdr']);
        await page.evaluate(()=>{const w=document.world;w.setPhase(.48);w.setWeather('clear');w.setSpawn(0,58,0);});
        await page.waitForTimeout(900);
        await key.down('w');result.walk=await sample(1900);await key.down('Shift');result.run=await sample(900);await key.up('Shift');await key.up('w');
        await start();await enter();await page.waitForTimeout(1100);
        await key.down('w');result.drive=await sample(2400);await key.up('w');
        await start();
        await page.evaluate(()=>{const w=document.world;w.setPhase(.725);w.setWeather('rain');w.setSpawn(-6.7,59,0);});
        // Pass 2 has setWeather but predates the weather inspection hook.
        // Use identical phase and rain settling time for both revisions.
        await page.waitForFunction(()=>Math.abs(document.world.getDayPhase()-.725)<.001,null,{timeout:25000});
        await page.waitForTimeout(3500);
        await key.down('w');result.dusk=await sample(3000);await key.up('w');
        for(const sample of Object.values(result))assert.ok(sample.metres>3 && sample.maxCalls>0);
        assert.ok(result.drive.speed>3);
        await page.evaluate(()=>localStorage.clear());
      }
      await mkdir('artifacts/pass3-play',{recursive:true});
      await writeFile('artifacts/pass3-play/comparison.json',JSON.stringify(report.comparison,null,2));
    }
    await start();
    report.canvas=await page.evaluate(()=>[document.gameCanvas.width,document.gameCanvas.height,!!document.gameCanvas.getContext('webgl2')]);
    assert.deepEqual(report.canvas,[1920,1080,true]);
    report.film=await page.evaluate(()=>document.gameCanvas.dataset.film);
    const verifyWorld=async name=>{
      const stats=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>{
        const canvas=document.gameCanvas, sample=document.createElement('canvas');
        sample.width=96;sample.height=54;
        const ctx=sample.getContext('2d');ctx.drawImage(canvas,0,0,96,54);
        const data=ctx.getImageData(0,0,96,54).data;
        let lit=0,peak=0,total=0;
        for(let i=0;i<data.length;i+=4){const value=Math.max(data[i],data[i+1],data[i+2]);if(value>30)lit++;peak=Math.max(peak,value);total+=value;}
        resolve({lit,peak,mean:total/(96*54)});
      })));
      (report.worldPixels??={})[name]=stats;
      await page.screenshot({path:out+'/'+name+'-film.png'});
      assert.ok(stats.lit>100 && stats.peak>80,'Blank WebGL scene '+name+' '+JSON.stringify(stats));
    };
    await page.evaluate(()=>{document.world.setPhase(.48);document.world.setWeather('clear');document.world.setSpawn(0,58,0);});
    await page.waitForTimeout(600);
    await verifyWorld('daylight');
    await key.down('ArrowUp');report.walk=await sample(1900);await key.up('ArrowUp');
    await key.down('Shift');await key.down('w');report.run=await sample(900);await key.up('w');await key.up('Shift');
    assert.ok(report.walk.metres>3&&report.walk.bobRange>.02&&report.run.peakFov>report.walk.peakFov);
    report.checks.push('day walk and sprint');
    await key.press('m');await page.locator('#mc-map-overlay').waitFor({state:'visible'});await key.press('m');
    await key.press('j');await page.locator('#mc-case-dialog').waitFor({state:'visible'});await key.press('Escape');
    report.checks.push('map and journal');
    const visit=async()=>{
      await page.evaluate(()=>{
        const w=document.world,store=w.plan.landmarks.find(o=>o.id==='american-trust-building');
        const [x,z]=store.position,[width,depth]=store.footprint,side=x<0?1:-1;
        w.setSpawn(x+side*(width/2-1.6),z+depth/4,side*90);
      });
      await prompt('TALK');await key.press('e');
      await page.getByRole('button',{name:'Leave the counter'}).waitFor();
    };
    await visit();
    await page.getByRole('button',{name:/Order coffee/i}).click();
    await page.getByRole('button',{name:/Take coffee/i}).click();
    await start();await visit();
    assert.match(await page.locator('body').innerText(),/85¢|0\.85/);
    await page.getByRole('button',{name:'Leave the counter'}).click();
    report.checks.push('Crown coffee purchase and balance after reload');await enter();
    await page.evaluate(()=>{
      document.hornNotes=[];
      const start=OscillatorNode.prototype.start;
      OscillatorNode.prototype.start=function(...args){
        if(this.type==='sawtooth')document.hornNotes.push(this.frequency.value);
        return start.apply(this,args);
      };
    });
    await key.press('h');
    report.hornNotes=await page.evaluate(()=>document.hornNotes);
    assert.ok(report.hornNotes.length>=2,'Both horn notes must start');
    await key.press('c');await page.waitForTimeout(250);
    report.cabinY=await page.evaluate(()=>document.world.camera.position.y);await key.press('c');await page.waitForTimeout(450);
    report.wheelY=await page.evaluate(()=>document.world.camera.position.y);
    assert.ok(report.wheelY>.3 && report.wheelY<report.cabinY-.3,'Low wheel camera must clear the street');
    await key.press('c');await page.waitForTimeout(450);
    report.chaseY=await page.evaluate(()=>document.world.camera.position.y);assert.ok(report.chaseY>report.cabinY+.3);
    await verifyWorld('rainy-chase');
    await key.down('w');report.drive=await sample(2400);
    assert.ok(report.drive.speed>3,'Moving chase capture requires actual driving');
    await page.screenshot({path:out+'/moving-night-rain.png'});
    await page.waitForFunction(()=>document.world.getStreetPressure().heat>0);
    await key.down('Space');await key.down('a');await page.waitForTimeout(280);
    report.slide=await page.evaluate(()=>{
      const {scene,camera,getStreetPressure}=document.world;let car,lights=0,brake=0;
      scene.traverse(o=>{if(Math.abs(o.userData.slip)>0)car=o;if(o.isSpotLight&&o.visible&&o.intensity>500)lights++;});
      car?.traverse(o=>{brake=Math.max(brake,o.material?.emissiveIntensity||0);});
      const spot=scene.getObjectByName('Patrol searchlight');
      return {lead:car?.userData.chaseLead,boom:car?.userData.chaseBoom,slip:car?.userData.slip,roll:car?.userData.roll,pitch:car?.userData.pitch,bank:Math.atan2(camera.matrixWorld.elements[1],camera.matrixWorld.elements[5]),lights,brake,heat:getStreetPressure().heat,spot:spot?.intensity,target:spot?.target.position.toArray(),sweep:scene.getObjectByName('Patrol beacon sweep')?.visible};
    });
    await key.up('a');await key.up('Space');await key.up('w');
    await page.waitForTimeout(120);
    await page.screenshot({path:out+'/pursuit.png'});
    report.targetAfter=await page.evaluate(()=>document.world.scene.getObjectByName('Patrol searchlight').target.position.toArray());
    assert.ok(report.drive.metres>3&&Math.abs(report.slide.slip)>.1&&report.slide.brake>=5&&report.slide.lights>=2&&report.slide.spot>0&&report.slide.sweep);
    assert.notDeepEqual(report.targetAfter,report.slide.target);
    assert.ok(report.slide.boom>.1 && Math.abs(report.slide.lead)>.001,'Active chase must respond to speed and turn');
    assert.ok(Math.abs(report.slide.bank)>.001 && Math.abs(report.slide.bank)<.1);
    assert.ok(Math.abs(report.slide.roll)>.001 && Math.abs(report.slide.pitch)>.001);
    report.checks.push('entry, cabin toggle, night acceleration, handbrake, brake lights, headlights, patrol sweep');
    await key.down('s');await page.waitForFunction(()=>Math.abs(document.world.getStreetPressure().speed)<1);await key.up('s');
    await page.locator('#mc-police-dialog').waitFor({state:'visible',timeout:20000});
    assert.equal(await page.evaluate(()=>document.world.getStreetPressure().phase),'detained');
    await page.locator('#mc-police-release').click();
    assert.equal(await page.evaluate(()=>document.world.getStreetPressure().heat),0);report.checks.push('surrender and release');
    await start();await enter();await key.press('e');await page.waitForFunction(()=>!document.world.getStreetPressure().driving&&Math.abs(document.world.camera.position.y-1.7)<.01);
    report.checks.push('park and walk');
    // Capture a complete, ordered set from this Chrome session. Each view is
    // rendered by the game before it is admitted to the comparison manifest.
    const captures=new Map();
    const still=async(name,phase,weather,x,z,yaw)=>{
      await page.evaluate(({phase,weather,x,z,yaw})=>{
        const w=document.world;w.setPhase(phase);w.setWeather(weather);w.setSpawn(x,z,yaw);
      },{phase,weather,x,z,yaw});
      await page.waitForFunction(({phase,weather})=>{
        const w=document.world;
        return Math.abs(w.getDayPhase()-phase)<.001 && !w.getStreetPressure().driving &&
          (weather==='rain'?w.getWeather().rainfall>.6:w.getWeather().rainfall<.08);
      },{phase,weather},{timeout:25000});
      await page.waitForFunction(()=>{
        const card=document.getElementById('mc-title-card');
        return !card || getComputedStyle(card).display==='none' || Number(getComputedStyle(card).opacity)===0;
      });
      await page.waitForTimeout(650);
      captures.set(name,await page.screenshot({type:'jpeg',quality:94}));
    };
    await start();
    await still('01-golden-hour-20th.jpg',.715,'clear',-5,62,0);
    await still('02-night-rain-street.jpg',.91,'rain',-7.4,42,10);
    await start();
    await still('03-daylight-heaviest-corner.jpg',.48,'clear',-9,22,-12);
    // Match the original northbound walk beside the Packard. Never press E on this route.
    await page.evaluate(()=>{const w=document.world;w.setPhase(.725);w.setWeather('rain');w.setSpawn(-6.7,59,0);});
    await page.waitForFunction(()=>{
      const w=document.world,weather=w.getWeather();
      return Math.abs(w.getDayPhase()-.725)<.001 && weather.rainfall>.4 && weather.wetness>.2 && !w.getStreetPressure().driving;
    },null,{timeout:20000});
    const snapshot=()=>page.evaluate(()=>{
      const w=document.world, p=w.camera.position;
      return {x:p.x,y:p.y,z:p.z,phase:w.getDayPhase(),...w.getWeather(),driving:w.getStreetPressure().driving,prompt:document.querySelector('#mc-read-prompt')?.innerText || ''};
    });
    const initial=await snapshot();
    await key.down('w');
    try {
      report.dusk=await sample(3000);
      const before=await snapshot();
      assert.ok(initial.z-before.z>10,'Dusk walk must advance north along 20th Street');
      const jpeg=await page.screenshot({type:'jpeg',quality:94});
      await page.waitForFunction(z=>document.world.camera.position.z<z-.25,before.z,{timeout:3000});
      const after=await snapshot();
      for(const state of [before,after]){
        assert.equal(state.driving,false);
        assert.doesNotMatch(state.prompt,/GETTING IN|GETTING OUT|LEAVE CAR/i);
        assert.ok(Math.abs(state.y-1.7)<.15 && Math.abs(state.phase-.725)<.001 && state.rainfall>.4 && state.wetness>.2);
      }
      await verifyWorld('moving-dusk-rain');
      assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
      const name='04-moving-dusk-rain.jpg';
      report.fourth={name,initial,before,after,sha256:createHash('sha256').update(jpeg).digest('hex')};
      captures.set(name,jpeg);
    } finally {await key.up('w');}
    report.checks.push('moving dusk rain on 20th Street');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    assert.equal(captures.size,4);
    const output='artifacts/pass3-play/legacy-routes';
    await mkdir('.shots',{recursive:true});await mkdir(output,{recursive:true});
    const reference='artifacts/pass2-reference/revision.json';
    const baseline=existsSync(reference)?JSON.parse(await readFile(reference,'utf8')):null;
    const audit={host:hostname(),root:git('rev-parse','--show-toplevel'),branch:git('branch','--show-current'),head:git('rev-parse','HEAD'),main:git('rev-parse','origin/main'),base:baseline?.head,ancestry:git('log','-3','--format=%H %P %s'),committed:baseline?git('diff','--name-only',baseline.head,'HEAD').split('\n').filter(Boolean):[],images:[],motion:report.fourth,errors:report.errors};
    for(const [name,bytes] of captures){
      const dimensions=jpegSize(bytes);assert.deepEqual(dimensions,[1920,1080]);
      const currentSHA256=hash(bytes);
      const moving=name===report.fourth.name;
      const original=moving?'artifacts/pass1-originals/04-moving-dusk-rain.png':'artifacts/pass2-reference/'+name;
      const sha256=moving?'4ac9c63aab85a3339ca7d433e9fd767222711ac66773aaef69b45ea51d7f5ecb':baseline?.images.find(image=>image.name===name)?.sha256;
      if(baseline){
        const before=await readFile(original);assert.equal(hash(before),sha256);
        assert.deepEqual(moving?[before.readUInt32BE(16),before.readUInt32BE(20)]:jpegSize(before),dimensions);
        assert.notEqual(currentSHA256,sha256);
      }
      if(moving)assert.equal(currentSHA256,report.fourth.sha256);
      audit.images.push({name,dimensions,original:baseline?original:undefined,sha256:baseline?sha256:undefined,currentSHA256});
    }
    for(const [name,bytes] of captures){
      for(const folder of [output]){
        const path=folder+'/'+name;
        await writeFile(path+'.tmp',bytes);await rename(path+'.tmp',path);
        assert.equal(hash(await readFile(path)),hash(bytes));
      }
    }
    // Keep the obsolete boarding view for inspection outside the standard set.
    const obsolete='.shots/04-driving-chase-rain.jpg';
    if(existsSync(obsolete)){
      const old=await readFile(obsolete);
      await rename(obsolete,output+'/boarding-'+hash(old).slice(0,16)+'.jpg');
    }
    const pass3=new Map();
    pass3.set('01-golden-hour-20th.jpg',captures.get('01-golden-hour-20th.jpg'));
    pass3.set('03-night-rain-street.jpg',captures.get('02-night-rain-street.jpg'));
    await start(true);
    await page.evaluate(()=>{const w=document.world;w.setWeather('clear');w.setPhase(.69);w.setSpawn(-5.1,61,0);});
    await page.waitForTimeout(650);
    // Wait for the actual animated performer before capturing the shoulder view.
    assert.equal(await page.evaluate(()=>document.world.scene.getObjectByName('Playable detective').visible),false);
    await key.press('v');await key.down('w');
    try{
      await page.waitForFunction(()=>{const actor=document.world.scene.getObjectByName('Playable detective');return actor.visible && actor.userData.motion==='Walk' && document.world.scene.getObjectByName('Detective contact shadow').visible;});
      report.shoulder=await sample(2250);assert.ok(report.shoulder.metres>9);
      assert.equal(await page.evaluate(()=>document.world.scene.getObjectByName('Playable detective').userData.motion),'Walk');
      pass3.set('02-third-person-walk.jpg',await page.screenshot({type:'jpeg',quality:94}));
    }finally{await key.up('w');}
    await page.waitForFunction(()=>document.world.scene.getObjectByName('Playable detective').userData.motion==='Idle');
    await key.press('v');await page.waitForFunction(()=>!document.world.scene.getObjectByName('Playable detective').visible);
    await page.evaluate(()=>{const w=document.world;w.setWeather('rain');w.setPhase(.725);w.setSpawn(-10.92,42.18,0);});
    await page.waitForFunction(()=>document.world.getWeather().rainfall>.65,null,{timeout:25000});
    await prompt('DRIVE · the oxblood Packard');await key.press('v');await page.waitForTimeout(550);await key.press('e');
    await page.locator('#mc-read-prompt').filter({hasText:'LEAVE CAR'}).waitFor({timeout:30000});
    await key.down('w');
    try{
      await page.waitForFunction(()=>document.world.getStreetPressure().speed>8);
      report.packard=await sample(650);
      await key.down('d');await key.down('Space');
      await page.waitForFunction(()=>{const car=document.world.scene.getObjectByName('the oxblood Packard');return Math.abs(car.userData.slip)>1 && car.userData.braking;});
      await page.waitForTimeout(180);
      report.packardDrift=await page.evaluate(()=>{const c=document.world.scene.getObjectByName('the oxblood Packard');return {speed:c.userData.speed,slip:c.userData.slip,braking:c.userData.braking,...document.world.getWeather()};});
      assert.ok(report.packardDrift.braking && Math.abs(report.packardDrift.slip)>.5 && report.packardDrift.speed>3);
      const driftFrame=await page.screenshot({type:'jpeg',quality:94});
      const afterDrift=await page.evaluate(()=>{
        const w=document.world,c=w.scene.getObjectByName('the oxblood Packard');
        return {driving:w.getStreetPressure().driving,speed:c.userData.speed,slip:c.userData.slip,braking:c.userData.braking,prompt:document.querySelector('#mc-read-prompt')?.innerText};
      });
      assert.ok(afterDrift.driving && afterDrift.braking && Math.abs(afterDrift.slip)>.5 && afterDrift.speed>3,JSON.stringify(afterDrift));
      assert.doesNotMatch(afterDrift.prompt||'',/GETTING IN|PARKING/);
      assert.equal(await page.locator('#mc-case-hud').isVisible(),false);
      assert.equal(await page.locator('#mc-case-dialog').isVisible(),false);
      assert.deepEqual(jpegSize(driftFrame),[1920,1080]);
      // Keep the independently captured drift in 04-driving-drift-rain.jpg.
      // Only the standalone shots command owns the four close-ups.
      report.afterDrift=afterDrift;
      pass3.set('04-driving-drift-rain.jpg',driftFrame);
    }finally{await key.up('Space');await key.up('d');await key.up('w');}
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    report.shots=[];
    const verified='artifacts/pass3-play/verified';
    await mkdir(verified,{recursive:true});
    report.verified=[];
    for(const [name,bytes] of pass3){
      await writeFile(verified+'/'+name,bytes);
      assert.equal(hash(await readFile(verified+'/'+name)),hash(bytes));
      report.verified.push({name,sha256:hash(bytes)});
      assert.deepEqual(jpegSize(bytes),[1920,1080]);
      const path='.shots/'+name;await writeFile(path+'.tmp',bytes);await rename(path+'.tmp',path);
      assert.equal(hash(await readFile(path)),hash(bytes));report.shots.push(path);
    }
    report.shots.sort();
    for(const oldName of ['02-night-rain-street.jpg','03-daylight-heaviest-corner.jpg','04-moving-dusk-rain.jpg']){
      const oldPath='.shots/'+oldName;
      if(existsSync(oldPath))await rename(oldPath,output+'/'+hash(await readFile(oldPath))+'-'+oldName);
    }
    report.checks.push('shoulder walk, idle, first-person return, Packard boarding and wet handbrake drift');
    // No animation frames elapse between controlled exposures. Only the wet-street
    // clock advances, so moving traffic and flying rain cannot explain a difference.
    await start();
    await page.evaluate(()=>{document.world.setPhase(.91);document.world.setWeather('rain');});
    await page.waitForFunction(()=>document.world.getWeather().rainfall>.65,null,{timeout:25000});
    const proof=await page.evaluate(()=>{
      const draw=document.renderAtmosphereSample;
      const dry=draw('road',0,0,true),dryLater=draw('road',.18,0,true);
      const a=draw('road',0,1,true),b=draw('road',.18,1,true);
      const off=draw('sky',0,0,false),on=draw('sky',0,0,true);
      function delta(first,second,x,y,w,h){
        const pixels=c=>c.getContext('2d').getImageData(x,y,w,h).data;
        const p=pixels(first),q=pixels(second);let changed=0,r=0,g=0,blue=0;
        for(let i=0;i<p.length;i+=4){
          const dr=q[i]-p[i],dg=q[i+1]-p[i+1],db=q[i+2]-p[i+2];
          if(Math.max(Math.abs(dr),Math.abs(dg),Math.abs(db))>6)changed++;
          r+=dr;g+=dg;blue+=db;
        }
        return {pixels:w*h,changed,meanRGBDelta:[r,g,blue].map(n=>Number((n/(w*h)).toFixed(3)))};
      }
      const road=[640,340,640,400],sky=[800,460,320,160];
      const metrics={phase:document.world.getDayPhase(),weather:document.world.getWeather(),seconds:.18,road,sky,wetWithoutRain:delta(dry,dryLater,...road),rings:delta(a,b,...road),sloss:delta(off,on,...sky),offAxis:delta(off,on,60,460,320,160)};
      const strip=(frames,rect)=>{
        const [x,y,w,h]=rect,c=document.createElement('canvas');c.width=w*frames.length;c.height=h;
        frames.forEach((frame,i)=>c.getContext('2d').drawImage(frame,x,y,w,h,w*i,0,w,h));
        return c.toDataURL('image/png').split(',')[1];
      };
      return {metrics,ripples:strip([dry,a,b],road),furnace:strip([off,on],[480,300,960,480])};
    });
    report.atmosphere=proof.metrics;
    for(const name of ['ripples','furnace'])await writeFile('artifacts/pass3-play/'+name+'.png',Buffer.from(proof[name],'base64'));
    await writeFile('artifacts/pass3-play/atmosphere.json',JSON.stringify(proof.metrics,null,2));
    const {rings,wetWithoutRain,sloss,offAxis}=proof.metrics;
    assert.ok(rings.changed>wetWithoutRain.changed+500,'Animated rain rings must exceed stationary wet-road noise');
    assert.ok(sloss.changed>1000 && sloss.meanRGBDelta[0]>offAxis.meanRGBDelta[0]+10 && sloss.meanRGBDelta[0]>sloss.meanRGBDelta[2]+10,'Warm gain must concentrate on the Sloss bearing');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    report.checks.push('Stationary wet road with rain off and on at 180 ms, Sloss glow disabled and enabled at night');
    const {verifyEffects}=await import('./pass3-effects.mjs');
    report.effects=await verifyEffects(page,start,enter);
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
    await writeFile(output+'/moving-dusk.json',JSON.stringify(report.fourth,null,2));
    await writeFile(output+'/revision.json',JSON.stringify(audit,null,2));
    console.log('Verified standard captures',JSON.stringify({shots:report.shots,errors:report.errors}));
    // Exercise the standalone CLI in a separate process and output directory.
    // Never replace the operator's four .shots files during regression tests.
    const action='.shots/04-driving-physics-action.jpg';
    const priorAction=existsSync(action)?hash(await readFile(action)):null;
    // Release the first WebGL context and animation loop before benchmarking the next drive.
    await browser.close();
    const beganCapture=Date.now();
    execFileSync('npm',['run','shots','--','artifacts/pass4-check'],{stdio:'inherit',timeout:150000});
    const evidence=JSON.parse(await readFile('artifacts/pass4-check/pass4.json','utf8'));
    assert.ok(Date.parse(evidence.verifiedAt)>=beganCapture && evidence.fps>=50,JSON.stringify({time:evidence.verifiedAt,fps:evidence.fps}));
    for(const frame of ['01-closeup-npcs','02-closeup-cars','03-closeup-windows','04-driving-physics-action','05-ford-tudor','05-ford-tudor-rear','06-traffic-sedan','06-traffic-sedan-rear','07-shopper']){
      const bytes=await readFile('artifacts/pass4-check/'+frame+'.jpg');
      assert.deepEqual(jpegSize(bytes),[1920,1080]);
      assert.equal(hash(bytes),evidence.shots[frame],frame);
    }
    for(const vehicle of ['05-ford-tudor','05-ford-tudor-rear','06-traffic-sedan','06-traffic-sedan-rear']){
      const v=evidence[vehicle];
      assert.ok(v.spare&&v.wheel&&v.plate&&v.panes>=3&&v.metal>0,vehicle);
    }
    assert.ok(evidence.pairCount>0&&evidence.shopper.resumed&&evidence.shopper.glance>.95&&evidence.shopper.speed===0);
    assert.ok(evidence.before.driving&&evidence.after.driving&&Math.abs(evidence.after.slip)>.5);
    if(priorAction)assert.equal(hash(await readFile(action)),priorAction);
  }catch(e){report.failure=e.message;report.state=await page.evaluate(()=>({prompt:document.querySelector('#mc-read-prompt')?.textContent,pressure:document.world?.getStreetPressure(),pos:document.world?.camera.position.toArray()})).catch(()=>null);await page.screenshot({path:out+'/failure.png'}).catch(()=>{});throw e;}
  finally{
    report.finished=new Date().toISOString();
    await writeFile(out+'/report.json',JSON.stringify(report,null,2));
    console.log('Rendered acceptance',JSON.stringify(report));
    if(browser.isConnected())await browser.close();
  }
});
