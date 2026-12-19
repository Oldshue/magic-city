import * as THREE from '../../vendor/three.module.min.js';

// Derive tileable slope and roughness from a common embossed surface.
// Keep the brushed metal maps shared across the entire fleet.
const cache=new Map();
function texture(bytes,size){
  const t=new THREE.DataTexture(bytes,size,size);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.generateMipmaps=true;
  t.magFilter=THREE.LinearFilter;
  t.minFilter=THREE.LinearMipmapLinearFilter;
  t.anisotropy=4;
  t.needsUpdate=true;
  return t;
}
export function addGrain(material,kind,relief){
  let maps=cache.get(kind);
  if(!maps){
    const canvas=material.bumpMap?.image;
    const size=canvas?.width || 128;
    const source=canvas?.getContext?.('2d')?.getImageData(0,0,size,size).data;
    const heights=new Float32Array(size*size);
    const normals=new Uint8Array(size*size*4), finish=new Uint8Array(normals.length);
    let seed=1929;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    for(let y=0;y<size;y++){
      const brush=random()-.5;
      for(let x=0;x<size;x++){
        const i=y*size+x;
        heights[i]=source ? source[i*4]/255+(random()-.5)*.075 : .5+.14*brush+.035*(random()-.5);
      }
    }
    const at=(x,y)=>heights[((y+size)%size)*size+(x+size)%size];
    for(let y=0;y<size;y++)for(let x=0;x<size;x++){
      const i=(y*size+x)*4;
      const u=at(x-1,y)-at(x+1,y),v=at(x,y-1)-at(x,y+1);
      const k=127/Math.hypot(u,v,1);
      normals.set([128+u*k,128+v*k,128+k,255],i);
      finish.set([Math.min(255,255*at(x,y)),Math.min(255,246-57*at(x,y)+random()*19),0,255],i);
    }
    maps={normal:texture(normals,size),finish:texture(finish,size)};
    maps.normal.flipY=maps.finish.flipY=!!source;
    cache.set(kind,maps);
  }
  material.roughnessMap=maps.finish;
  material.normalMap=maps.normal;
  material.normalScale.setScalar(relief);
  if(!material.bumpMap){material.bumpMap=maps.finish;material.bumpScale=.006;}
  return material;
}
