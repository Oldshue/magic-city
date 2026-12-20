import test from 'node:test';
import assert from 'node:assert/strict';
import {hostname} from 'node:os';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium} from 'playwright';

// Exercise the actual static game in an isolated Chrome profile on the mini.
// Fulfill only game assets from this worktree. No server or external traffic.
test('Pass 1 Chrome walking, rainy driving, drift and pursuit at 1080p',{skip:!/mac[- ]?mini/i.test(hostname()),timeout:180000},async()=>{
  const out='artifacts/pass1-play';
  await mkdir(out,{recursive:true});
  const report={host:hostname(),started:new Date().toISOString(),errors:[],external:[],checks:[],bootMs:[]};
  await writeFile(out+'/report.json',JSON.stringify(report,null,2));
  const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--password-store=basic','--use-mock-keychain']});
  const page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
  page.setDefaultTimeout(12000);
  const origin='http://127.0.0.1:19290';
  const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.glb':'model/gltf-binary','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg','.wav':'audio/wav','.woff2':'font/woff2','.svg':'image/svg+xml'};
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin){report.external.push(url.origin);return route.abort();}
    const path=decodeURIComponent(url.pathname.slice(1))||'index.html';
    if(!/^(index\.html|(?:src|vendor|data|assets|styles)\/[^\\]+|[\w.-]+\.css)$/.test(path)||path.includes('..'))return route.fulfill({status:404,body:''});
    try{const body=await readFile(resolve(path));await route.fulfill({body,contentType:types[extname(path)]||'application/octet-stream'});}
    catch{report.errors.push('Resource '+path);await route.fulfill({status:404,body:''});}
  });
  page.on('pageerror',e=>report.errors.push(e.stack?.slice(0,500)||e.message));
  page.on('console',m=>{if(m.type()==='error'||m.text().includes('skipping district')||m.text().includes('failed to start'))report.errors.push(m.text().slice(0,400));});
  await page.addInitScript(()=>document.addEventListener('magic-city:ready',e=>{document.world=e.detail;document.gameCanvas=e.target;},true));
  const key=page.keyboard;
  const prompt=text=>page.locator('#mc-read-prompt').filter({hasText:text}).waitFor();
  const start=async()=>{
    const began=performance.now();
    await page.goto(origin+'/',{timeout:45000});
    await page.waitForFunction(()=>!!document.world,null,{timeout:45000});
    report.bootMs.push(Math.round(performance.now()-began));
    assert.ok(await page.evaluate(()=>document.world.getStreetPressure()),'Police and driving must initialize. '+report.errors.join(' '));
    await page.locator('#mc-title-click').click();
    await page.getByRole('button',{name:/^(Take|Continue) the case/}).click();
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
    await page.evaluate(()=>{const w=document.world;w.setPhase(.725);w.setWeather('rain');w.setSpawn(0,58,0);});
    await page.waitForTimeout(1800);
    await key.down('w');
    try {
      report.dusk=await sample(3000);
      assert.ok(report.dusk.metres>6,'Dusk walk must move through the street');
      await verifyWorld('moving-dusk-rain');
    } finally {await key.up('w');}
    report.checks.push('moving dusk rain on 20th Street');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.external,[]);
  }catch(e){report.failure=e.message;report.state=await page.evaluate(()=>({prompt:document.querySelector('#mc-read-prompt')?.textContent,pressure:document.world?.getStreetPressure(),pos:document.world?.camera.position.toArray()})).catch(()=>null);await page.screenshot({path:out+'/failure.png'}).catch(()=>{});throw e;}
  finally{
    report.finished=new Date().toISOString();
    await writeFile(out+'/report.json',JSON.stringify(report,null,2));
    console.log('Rendered acceptance',JSON.stringify(report));
    await browser.close();
  }
});
