import * as THREE from '../../vendor/three.module.min.js';
import {VIEW_EFFECTS_LAYER} from './renderer.js';

// A single depth-tested batch of soft billboards. Beam endpoints are in world
// space, so the ribbons stay aligned with the source when the camera banks.
export function createScatter(scene, capacity, name) {
  const quad=new THREE.PlaneGeometry(1,1);
  const geo=new THREE.InstancedBufferGeometry();
  geo.setIndex(quad.index);
  geo.setAttribute('position',quad.attributes.position);
  const attr=(key,n)=>{
    const a=new THREE.InstancedBufferAttribute(new Float32Array(capacity*n),n);
    a.setUsage(THREE.DynamicDrawUsage);geo.setAttribute(key,a);return a;
  };
  const start=attr('sourcePoint',4),end=attr('endPoint',4),color=attr('tint',4);
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    side:THREE.DoubleSide,forceSinglePass:true,toneMapped:false,
    vertexShader:`
      attribute vec4 sourcePoint,endPoint,tint;
      varying vec4 lightColor;
      varying vec2 mark;
      varying float beam;
      varying float ribbonWidth;
      void main(){
        vec3 a=(viewMatrix*vec4(sourcePoint.xyz,1.)).xyz;
        vec3 b=(viewMatrix*vec4(endPoint.xyz,1.)).xyz;
        mark=position.xy*2.;
        beam=step(.001,length(b-a));
        float t=position.y+.5;
        vec3 p=mix(a,b,t);
        // Interpolate physical offsets across both triangles of a tapered beam.
        // Normalizing at the vertices pulls the bright core toward one edge.
        ribbonWidth=beam>.5 ? mix(sourcePoint.w,endPoint.w,t) : 1.;
        mark.x*=ribbonWidth;
        if(beam>.5){
          // Find the beam axis after perspective division so a vertical lamp
          // stays centred over its pool even at the edge of a wide lens.
          vec2 axis=b.xy*max(.01,-a.z)-a.xy*max(.01,-b.z);
          vec2 across=length(axis)>.0001 ? normalize(vec2(axis.y,-axis.x)) : vec2(1.,0.);
          p.xy+=across*position.x*mix(sourcePoint.w,endPoint.w,t);
        }else p.xy+=position.xy*vec2(sourcePoint.w,endPoint.w);
        lightColor=tint;
        float nearFade=beam<.5 && sourcePoint.w>12. ? smoothstep(4.,17.,-p.z) : smoothstep(.3,2.,-p.z);
        lightColor.a*=nearFade*(1.-smoothstep(65.,115.,-p.z));
        gl_Position=projectionMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec4 lightColor;
      varying vec2 mark;
      varying float beam;
      varying float ribbonWidth;
      void main(){
        float t=mark.y*.5+.5;
        float halo=pow(max(0.,1.-length(mark)),2.6);
        float lateral=mark.x/max(.001,ribbonWidth);
        float radius=max(0.,1.-lateral*lateral);
        float cone=radius*radius*smoothstep(0.,.055,t)*pow(max(0.,1.-t),.82);
        cone+=.14*radius*smoothstep(.05,.38,t)*(1.-smoothstep(.72,1.,t));
        gl_FragColor=vec4(lightColor.rgb,lightColor.a*mix(halo,cone,beam));
      }`,
  });
  const mesh=new THREE.Mesh(geo,material);
  mesh.name=name;mesh.layers.set(VIEW_EFFECTS_LAYER);mesh.frustumCulled=false;
  mesh.visible=false;mesh.renderOrder=6;scene.add(mesh);
  let count=0;
  function beam(x,y,z,dx,dy,dz,w,h,r,g,b,alpha){
    if(count>=capacity || alpha<.001)return;
    start.setXYZW(count,x,y,z,w);end.setXYZW(count,x+dx,y+dy,z+dz,h);
    color.setXYZW(count++,r,g,b,alpha);
  }
  function glow(x,y,z,w,h,r,g,b,alpha){beam(x,y,z,0,0,0,w,h,r,g,b,alpha);}
  function commit(){
    geo.instanceCount=count;mesh.visible=count>0;
    if(count)start.needsUpdate=end.needsUpdate=color.needsUpdate=true;
    count=0;
  }
  return {beam,glow,commit,mesh};
}

export function createStreetAir(scene,lamps,sky){
  const fx=createScatter(scene,220,'Street haze, lamp cones and sun shafts');
  const covers=scene.getObjectByName('Cast iron street manholes');
  const matrix=new THREE.Matrix4(),vents=[];
  if(covers){
    covers.updateWorldMatrix(true,false);
    for(let i=0;i<covers.count;i++){
      covers.getMatrixAt(i,matrix);
      vents.push(new THREE.Vector3().setFromMatrixPosition(matrix).applyMatrix4(covers.matrixWorld));
    }
  }
  const sun=new THREE.Vector3();
  let time=0;
  return function updateAir(dt,eye,rain,night){
    time+=dt;
    sun.subVectors(sky.sun.position,sky.sun.target.position).normalize();
    const gold=THREE.MathUtils.smoothstep(sun.y,.06,.28)*(1-THREE.MathUtils.smoothstep(sun.y,.35,.74))*(1-rain);
    for(const lamp of lamps){
      const {x,y,z}=lamp.position;
      const power=Math.min(1,lamp.intensity/105);
      if(power<.015)continue;
      const street=y>4.1;
      fx.glow(x,y,z,street?4.8:5.4,street?4.8:2.7,1,.67,.32,power*(.36+.35*rain));
      if(street){
        const mist=power*(.045+.10*night+.19*rain);
        fx.beam(x,y,z,0,.12-y,0,.42,6.2,1,.54,.19,mist);
        fx.beam(x,y,z,0,.14-y,0,.22,3.1,1,.72,.34,mist*.42);
        fx.glow(x,.33,z,5.4,1.05,1,.52,.18,mist*.32);
      }
    }
    // Break up the low sun at the gaps between blocks. The world grid keeps
    // both the shafts and the suspended dust stable as the player moves.
    const cx=Math.round(eye.x/32),cz=Math.round(eye.z/32);
    for(let i=-2;i<=2;i++)for(let j=-2;j<=2;j++){
      const x=(cx+i)*32,z=(cz+j)*32;
      const fade=1-THREE.MathUtils.smoothstep(Math.hypot(x-eye.x,z-eye.z),36,63);
      if(fade<=0)continue;
      fx.glow(x+3*Math.sin(time*.16+z),2.1,z,48,9,.63,.72,.83,fade*(.028+.085*rain));
      if(gold>.01){
        const sx=x+sun.x*32,sy=1+sun.y*32,sz=z+sun.z*32;
        fx.beam(sx,sy,sz,-sun.x*32,-sun.y*32,-sun.z*32,3.2,9,1,.65,.33,fade*gold*.145);
        fx.beam(sx+2,sy,sz+3,-sun.x*32,-sun.y*32,-sun.z*32,.75,2.1,1,.77,.45,fade*gold*.11);
      }
    }
    for(let i=0;i<72 && rain<.85;i++){
      const x=((i*17.719-eye.x+12+time*.16)%24+24)%24-12;
      const z=((i*11.147-eye.z+12)%24+24)%24-12;
      const y=.44+(i*1.714)%5+Math.sin(time*.64+i)*.29;
      const fade=1-THREE.MathUtils.smoothstep(x*x+z*z,38,130);
      fx.glow(eye.x+x,y,eye.z+z,.036,.045,1,.81,.53,fade*(.13+.53*gold)*(1-rain));
    }
    for(const p of vents){
      if(p.distanceToSquared(eye)>40*40)continue;
      for(let i=0;i<6;i++){
        const a=(time*.33+i/6+Math.abs(p.z)*.13)%1;
        fx.glow(p.x+a*a*.85,p.y+.14+2.35*a,p.z+.14*Math.sin(i+time),.46+1.65*a,.65+2*a,.76,.79,.84,(.08+.09*rain+.05*night)*Math.sin(a*Math.PI));
      }
    }
    fx.commit();
  };
}
