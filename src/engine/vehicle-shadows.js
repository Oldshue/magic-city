import * as THREE from '../../vendor/three.module.min.js';
import { ROAD_HEIGHT } from './street-layout.js';

function radialTexture(size, strength, exponent = 1.55) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + .5) / size * 2 - 1;
      const dy = (y + .5) / size * 2 - 1;
      const distance = Math.min(1, Math.hypot(dx,dy));
      const alpha = Math.round(255 * strength * Math.pow(1-distance,exponent));
      const offset = (y*size+x)*4;
      data[offset]=data[offset+1]=data[offset+2]=0;
      data[offset+3]=alpha;
    }
  }
  const texture = new THREE.DataTexture(data,size,size,THREE.RGBAFormat);
  texture.needsUpdate=true;
  return texture;
}

function shadowMaterial(map, opacity) {
  return new THREE.MeshBasicMaterial({
    map,transparent:true,opacity,depthWrite:false,toneMapped:false,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,
  });
}

/**
 * Two draw calls ground an arbitrary sedan fleet: one broad underbody pool
 * and four smaller tire-contact pools per vehicle. Supports are road-height
 * deltas in wheel order, so a car climbing a curb keeps each tire shadow on
 * the surface actually carrying it.
 */
export function createVehicleShadowBatch(scene,capacity,{name='Vehicle'}={}) {
  const underGeo=new THREE.PlaneGeometry(1,1);underGeo.rotateX(-Math.PI/2);
  const tireGeo=new THREE.PlaneGeometry(1,1);tireGeo.rotateX(-Math.PI/2);
  const underbody=new THREE.InstancedMesh(underGeo,shadowMaterial(radialTexture(96,.86,1.08),.89),capacity);
  const tires=new THREE.InstancedMesh(tireGeo,shadowMaterial(radialTexture(64,.98,1.19),.97),capacity*4);
  underbody.name=name+' underbody shadows';tires.name=name+' tire contact shadows';
  underbody.userData.noShadow=tires.userData.noShadow=true;
  underbody.frustumCulled=tires.frustumCulled=false;
  scene.add(underbody,tires);

  const matrix=new THREE.Matrix4();
  const position=new THREE.Vector3();
  const scale=new THREE.Vector3();
  const rotation=new THREE.Quaternion();
  const up=new THREE.Vector3(0,1,0);

  function update(index,{x,z,heading,configuration,wheels,supports}) {
    const supportList=supports ?? [0,0,0,0];
    const lowest=Math.min(...supportList);
    rotation.setFromAxisAngle(up,heading);
    position.set(x,ROAD_HEIGHT+lowest+.007,z);
    scale.set(configuration.halfWidth*2.28,1,configuration.halfLength*2.19);
    matrix.compose(position,rotation,scale);
    underbody.setMatrixAt(index,matrix);

    const sine=Math.sin(heading),cosine=Math.cos(heading);
    const wheelList=wheels ?? [
      {x:-configuration.halfTrack,z:configuration.frontAxleZ},
      {x: configuration.halfTrack,z:configuration.frontAxleZ},
      {x:-configuration.halfTrack,z:configuration.rearAxleZ},
      {x: configuration.halfTrack,z:configuration.rearAxleZ},
    ];
    for(let i=0;i<4;i++){
      const wheel=wheelList[i];
      const wx=x+wheel.x*cosine+wheel.z*sine;
      const wz=z-wheel.x*sine+wheel.z*cosine;
      position.set(wx,ROAD_HEIGHT+(supportList[i]??0)+.009,wz);
      rotation.setFromAxisAngle(up,heading+(wheel.holder?.rotation.y ?? 0));
      scale.set(.49,1,.71);
      matrix.compose(position,rotation,scale);
      tires.setMatrixAt(index*4+i,matrix);
    }
  }

  function commit(count=capacity){
    underbody.count=count;tires.count=count*4;
    underbody.instanceMatrix.needsUpdate=true;
    tires.instanceMatrix.needsUpdate=true;
  }
  return {underbody,tires,update,commit};
}
