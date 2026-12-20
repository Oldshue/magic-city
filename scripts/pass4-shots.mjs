import {chromium} from 'playwright';
import {hostname} from 'node:os';
import {execFileSync} from 'node:child_process';
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

export async function capture(out){
  assert.match(hostname(),/mac[- ]?mini/i);
  await mkdir(out,{recursive:true});
  const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true,ignoreDefaultArgs:['--password-store=basic','--use-mock-keychain']});
  const report={host:hostname(),errors:[],shots:{}};
  let page;
  try{
    page=await browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
    const origin='http://127.0.0.1:19290';
    let baseline=false;
    const types={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.css':'text/css','.glb':'model/gltf-binary','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.mp3':'audio/mpeg','.wav':'audio/wav','.woff2':'font/woff2','.svg':'image/svg+xml'};
    await page.route('**/*',async route=>{
      const u=new URL(route.request().url());
      const path=decodeURIComponent(u.pathname.slice(1))||'index.html';
      if(u.origin!==origin || path.includes('..') || !/^(index\.html|(?:src|vendor|data|assets|styles)\/[^\\]+|[\w.-]+\.css)$/.test(path)){report.errors.push(path);return route.abort();}
      try{
        let body=baseline && path.startsWith('src/') ? execFileSync('git',['show','0f4ae89:'+path],{maxBuffer:8388608}) : await readFile(path);
        if(path==='src/main.js')body=body.toString().replace('  const clock = new THREE.Clock();',`  document.exposeView=(from,to,fov)=>{
          const eye=camera.clone();eye.position.set(...from);eye.lookAt(...to);eye.fov=fov;eye.updateProjectionMatrix();eye.updateMatrixWorld();
          wetStreet.capture(scene,eye,document.world.getWeather().wetness,document.world.getWeather().rainfall,0);
          try{film.render(scene,eye);return renderer.domElement.toDataURL('image/jpeg',.95).split(',')[1];}finally{wetStreet.finish();}
        };
        const clock = new THREE.Clock();`);
        if(path==='src/systems/pedestrians.js')body=body.toString().replace('  const COUNT = Math.max(1, people.length);','  document.walkers=people; const COUNT = Math.max(1, people.length);');
        if(path==='src/systems/index.js')body=body.toString().replace('  const steelLife =','  document.trolleys=streetcars; const steelLife =');
        await route.fulfill({body,contentType:types[extname(path)]||'application/octet-stream'});
      }catch(e){report.errors.push(path);await route.fulfill({status:404,body:''});}
    });
    page.on('pageerror',e=>report.errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'||/failed to start|skipping district/.test(m.text()))report.errors.push(m.text().slice(0,300));});
    await page.addInitScript(()=>document.addEventListener('magic-city:ready',e=>{document.world=e.detail;document.canvas=e.target;},true));
    const start=async()=>{
      await page.goto(origin+'/');await page.waitForFunction(()=>!!document.world);
      await page.locator('#mc-title-click').click();await page.getByRole('button',{name:'Explore the city first'}).click();
      assert.deepEqual(await page.evaluate(()=>[document.canvas.width,document.canvas.height]),[1920,1080]);
    };
    const save=async(name,data)=>{
      const bytes=Buffer.isBuffer(data)?data:Buffer.from(data,'base64');
      assert.ok(bytes.length>20000);assert.equal(bytes.readUInt16BE(0),0xffd8);
      const path=out+'/'+name+'.jpg';await writeFile(path+'.tmp',bytes);await rename(path+'.tmp',path);
      assert.deepEqual(await readFile(path),bytes);report.shots[name]=createHash('sha256').update(bytes).digest('hex');
    };
    const still=async(name,from,to,fov)=>save(name,await page.evaluate(args=>document.exposeView(...args),[from,to,fov]));
    await start();
    await page.evaluate(()=>{const w=document.world;w.setWeather('clear');w.setPhase(.5);w.setSpawn(-1,1,0);});
    await page.waitForFunction(()=>document.world.scene.getObjectByName('Detailed downtown traffic')?.children.some(c=>c.visible&&c.userData.model==='Long sedan'&&c.userData.speed>1),null,{timeout:45000});
    const carView=async(ford,rear)=>{
      const result=await page.evaluate(({ford,rear})=>{
        const scene=document.world.scene;
        const c=ford?scene.getObjectByName('the green Ford Tudor'):scene.getObjectByName('Detailed downtown traffic').children.find(o=>o.visible&&o.userData.model==='Long sedan'&&o.userData.speed>1);
        if(!c)throw Error('Missing running sedan');
        const point=(x,y,z)=>c.localToWorld(c.position.clone().set(x,y,z)).toArray();
        let panes=0,metal=0,triangles=0;
        c.traverseVisible(o=>{if(!o.isMesh)return;const m=o.material;if(m.transparent&&m.isMeshPhysicalMaterial&&m.clearcoat>.8&&m.roughness<.15)panes++;if(m.metalness>.6)metal++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;});
        // The long sedan's rolled spare band is merged into the chrome batch.
        // Check the actual vertices around its circumference in chassis space.
        const sectors=new Set();
        for(const mesh of c.getObjectByName('Sprung chassis').children){
          if(!mesh.isMesh||!(mesh.material.metalness>.6))continue;
          const p=mesh.geometry.attributes.position;
          for(let i=0;i<p.count;i++){
            const x=p.getX(i),y=p.getY(i)-.884,z=p.getZ(i);
            if(Math.abs(z+2.342)<.018&&Math.abs(Math.hypot(x,y)-.331)<.017)sectors.add(Math.floor((Math.atan2(y,x)+Math.PI)*8/Math.PI)%16);
          }
        }
        const image=document.exposeView(point(3.95,1.54,rear?-4.35:4.35),point(0,.93,-.1),32);
        return {image,info:{model:c.userData.model,name:c.name,speed:c.userData.speed,street:c.userData.street,panes,metal,triangles,plate:!!c.getObjectByName('ALA 1929'),spare:ford?!!c.getObjectByName('Rear wire spare'):sectors.size===16,wheel:!!c.getObjectByName('Steering wheel')}};
      },{ford,rear});
      const {info}=result;report[ford?'fordInspection':'trafficInspection']=info;console.log('Vehicle',info);assert.ok(info.plate&&info.panes&&info.metal&&info.triangles>1000,JSON.stringify(info));
      if(ford)assert.ok(info.spare&&info.wheel&&info.model==='Ford Tudor');else assert.ok(info.street&&info.speed>1&&info.model==='Long sedan'&&info.spare&&info.wheel,JSON.stringify(info));
      const name=(ford?'05-ford-tudor':'06-traffic-sedan')+(rear?'-rear':'');report[name]=info;await save(name,result.image);
    };
    await carView(false,false);
    await carView(false,true);
    report.trolley=await page.evaluate(()=>{
      const system=document.trolleys;
      const car=system.getCars().find(c=>c.stops.some(s=>s.x===0&&s.z===-100));
      const stop=car.stops.find(s=>s.x===0&&s.z===-100);
      let at=0,found=false;
      for(let i=0;i<car.segLens.length;i++){
        const a=car.pts[i],b=car.pts[i+1],len=car.segLens[i];
        if(Math.abs(a.distanceTo(stop)+b.distanceTo(stop)-len)<.001&&a.distanceTo(stop)>32){at+=a.distanceTo(stop);found=true;break;}
        at+=len;
      }
      if(!found)throw Error('No approach to Red Line stop');
      car.dist=at-32;car.speed=9;car.dwellUntil=0;car.dwellStopIdx=-1;
      let held=0,departure=0,slowest=9,peakGain=0,brakingFrames=0;
      for(let i=0;i<22*60;i++){
        const prior=car.speed;system.update(1/60,180);
        if(car.speed===0){held++;continue;}
        if(!held){slowest=Math.min(slowest,car.speed);if(car.speed<prior)brakingFrames++;}
        else {peakGain=Math.max(peakGain,car.speed-prior);departure=car.speed;}
      }
      return {slowest,brakingFrames,dwellSeconds:held/60,departure,peakGain};
    });
    const trolley=report.trolley;
    assert.ok(trolley.brakingFrames>60&&trolley.slowest<1&&Math.abs(trolley.dwellSeconds-9)<.04&&trolley.departure>2&&trolley.peakGain<.021,JSON.stringify(trolley));
    await page.evaluate(()=>document.world.setSpawn(6,42,0));await page.waitForTimeout(500);
    await carView(true,false);await carView(true,true);
    await page.evaluate(()=>document.world.setSpawn(-11,42,0));
    await page.waitForFunction(()=>document.world.scene.getObjectByName('20th Street characters').children.some(c=>c.visible&&c.position.x< -11&&c.position.z>15));
    const npcView=await page.evaluate(()=>{
      const c=document.world.scene.getObjectByName('20th Street characters').children.filter(c=>c.visible&&c.position.x< -11&&c.position.z>15).sort((a,b)=>Math.abs(a.position.z-40)-Math.abs(b.position.z-40))[0];
      const {x,z}=c.position;return [[x+2.3,1.42,z-2.7],[x,1.06,z],38];
    });
    await still('01-closeup-npcs',...npcView);
    await page.evaluate(()=>document.world.setPhase(.69));await page.waitForTimeout(650);
    await still('02-closeup-cars',[-5.35,1.43,37.5],[-9.3,1.04,42],34);
    await page.evaluate(()=>{document.world.setPhase(.74);document.world.setSpawn(-6,40,0);});await page.waitForTimeout(750);
    await still('03-closeup-windows',[-6,1.65,40],[-18,4.1,29],52);
    report.pairs=await page.evaluate(()=>{
      const people=document.walkers;const mesh=document.world.scene.getObjectByName('Pedestrian contact shadows');
      function points(){const data=mesh.instanceMatrix.array;return people.flatMap((p,i)=>p.paired?[[data[i*16-4],data[i*16-2],data[i*16+12],data[i*16+14]]]:[]);}
      const before=points();return new Promise(resolve=>setTimeout(()=>{const after=points();const pairs=after.map(([x,z,u,v],i)=>({gap:Math.hypot(u-x,v-z),a:Math.hypot(x-before[i][0],z-before[i][1]),b:Math.hypot(u-before[i][2],v-before[i][3])}));resolve(pairs.filter(p=>p.gap>.7&&p.gap<.85&&p.a>.25&&Math.abs(p.a-p.b)<.01));},800));
    });assert.ok(report.pairs.length);
    report.pairCount=report.pairs.length;report.pairs=report.pairs.slice(0,3);
    await start();await page.evaluate(()=>{const w=document.world;w.setWeather('clear');w.setPhase(.55);w.setSpawn(-10,36,0);});
    await page.waitForFunction(()=>document.walkers.some(p=>p.visit?.pose.glance>.95&&p.visit.pose.phase==='browsing'&&document.world.scene.getObjectByName('20th Street characters').children.some(c=>c.visible&&c.userData.person===p.id&&c.userData.motion==='Browse')));
    const shopper=await page.evaluate(()=>{
      const actors=document.world.scene.getObjectByName('20th Street characters').children;
      const p=document.walkers.find(p=>p.visit?.pose.phase==='browsing'&&actors.some(c=>c.visible&&c.userData.person===p.id&&c.userData.motion==='Browse'));
      const c=actors.find(c=>c.visible&&c.userData.person===p.id);const {x,z}=c.position;
      return {id:p.id,glance:p.visit.pose.glance,speed:p.visit.pose.speed,clip:c.userData.motion,image:document.exposeView([x-Math.sign(x)*2.4,1.65,z+2.8],[x,1.23,z],43)};
    });await save('07-shopper',shopper.image);delete shopper.image;report.shopper=shopper;
    await page.waitForFunction(id=>{const p=document.walkers.find(p=>p.id===id);return !p.visit.pose.phase&&p.visit.pose.glance===0&&p.strideSpeed>.1;},shopper.id);
    report.shopper.resumed=true;
    await start();await page.evaluate(()=>{const w=document.world;w.setWeather('rain');w.setPhase(.725);w.setSpawn(-10.92,42.18,0);});
    await page.waitForFunction(()=>document.world.getWeather().rainfall>.65);
    const key=page.keyboard,prompt=text=>page.locator('#mc-read-prompt').filter({hasText:text}).waitFor();
    await prompt('DRIVE · the oxblood Packard');await key.press('v');await page.waitForTimeout(550);await key.press('e');await prompt('LEAVE CAR');
    await key.down('w');
    try{
      report.fps=await page.evaluate(()=>new Promise(resolve=>{let t0,n=0;function tick(t){if(t0==null)t0=t;else n++;if(t-t0>=1350)resolve(1000*n/(t-t0));else requestAnimationFrame(tick);}requestAnimationFrame(tick);}));
      await page.waitForFunction(()=>document.world.getStreetPressure().speed>9);
      await key.down('d');await key.down('Space');
      await page.waitForFunction(()=>{const c=document.world.scene.getObjectByName('the oxblood Packard');return c.userData.braking&&Math.abs(c.userData.slip)>1;});
      const state=()=>page.evaluate(()=>{const w=document.world,c=w.scene.getObjectByName('the oxblood Packard');return {driving:w.getStreetPressure().driving,speed:c.userData.speed,slip:c.userData.slip,braking:c.userData.braking,x:c.position.x,z:c.position.z,rain:w.getWeather().rainfall,prompt:document.querySelector('#mc-read-prompt').innerText};});
      report.before=await state();await page.waitForTimeout(130);const frame=await page.screenshot({type:'jpeg',quality:94});report.after=await state();
      for(const s of [report.before,report.after]){assert.ok(s.driving&&s.speed>3&&s.braking&&Math.abs(s.slip)>.5&&s.rain>.6,JSON.stringify(s));assert.match(s.prompt,/LEAVE CAR/i);assert.doesNotMatch(s.prompt,/GETTING IN|PARKING/i);}
      assert.ok(Math.hypot(report.after.x-report.before.x,report.after.z-report.before.z)>.2);
      assert.equal(await page.locator('#mc-case-hud').isVisible(),false);assert.deepEqual(report.errors,[]);
      await save('04-driving-physics-action',frame);
    }finally{for(const k of ['Space','d','w'])await key.up(k);}
    assert.ok(report.fps>=50,`Rain drive ${report.fps} FPS`);
    // Replay the previous revision in a fresh page load with the same lenses and weather.
    // Keep these comparison images outside the operator's capture directory.
    if(out==='artifacts/pass4-check' && execFileSync('git',['rev-list','HEAD'],{encoding:'utf8'}).split('\n').some(s=>s.startsWith('0f4ae89'))){
      baseline=true;
      await start();
      await page.evaluate(()=>{const w=document.world;w.setWeather('clear');w.setPhase(.5);w.setSpawn(-11,42,0);});
      await page.waitForFunction(()=>document.world.scene.getObjectByName('20th Street characters').children.some(c=>c.visible&&c.position.x< -11&&c.position.z>15));
      const oldView=await page.evaluate(()=>{
        const c=document.world.scene.getObjectByName('20th Street characters').children.filter(c=>c.visible&&c.position.x< -11&&c.position.z>15).sort((a,b)=>Math.abs(a.position.z-40)-Math.abs(b.position.z-40))[0];
        const {x,z}=c.position;return [[x+2.3,1.42,z-2.7],[x,1.06,z],38];
      });
      await still('baseline-01',...oldView);
      await page.evaluate(()=>document.world.setPhase(.69));await page.waitForTimeout(650);
      await still('baseline-02',[-5.35,1.43,37.5],[-9.3,1.04,42],34);
      await page.evaluate(()=>{document.world.setPhase(.74);document.world.setSpawn(-6,40,0);});await page.waitForTimeout(750);
      await still('baseline-03',[-6,1.65,40],[-18,4.1,29],52);
      await page.evaluate(()=>{const w=document.world;w.setWeather('rain');w.setPhase(.725);w.setSpawn(-10.92,42.18,0);});
      await page.waitForFunction(()=>document.world.getWeather().rainfall>.65);
      await prompt('DRIVE · the oxblood Packard');await key.press('v');await page.waitForTimeout(550);await key.press('e');await prompt('LEAVE CAR');
      await key.down('w');await page.waitForFunction(()=>document.world.getStreetPressure().speed>9);
      await key.down('d');await key.down('Space');
      await page.waitForFunction(()=>{const c=document.world.scene.getObjectByName('the oxblood Packard');return c.userData.braking&&Math.abs(c.userData.slip)>1;});
      await page.waitForTimeout(130);await save('baseline-04',await page.screenshot({type:'jpeg',quality:94}));
      for(const k of ['Space','d','w'])await key.up(k);
      report.baseline='0f4ae89';assert.deepEqual(report.errors,[]);
    }
    report.verifiedAt=new Date().toISOString();
    await writeFile(out+'/pass4.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }catch(error){
    report.failure=error.stack;
    report.scene=await page?.evaluate(()=>({ready:!!document.world,view:typeof document.exposeView,walkers:document.walkers?.length,traffic:document.world?.scene.getObjectByName('Detailed downtown traffic')?.children.map(c=>({name:c.name,model:c.userData.model,visible:c.visible,speed:c.userData.speed,position:c.position.toArray()})),prompt:document.querySelector('#mc-read-prompt')?.innerText})).catch(()=>null);
    await writeFile(out+'/failure.json',JSON.stringify(report,null,2));
    await page?.screenshot({path:out+'/failure.jpg'}).catch(()=>{});
    throw error;
  }finally{await browser.close();}
}
if(import.meta.url===new URL(process.argv[1],'file:').href)await capture(process.argv[2]==='artifacts/pass4-check'?'artifacts/pass4-check':'.shots');
