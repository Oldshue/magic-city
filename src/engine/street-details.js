import * as THREE from '../../vendor/three.module.min.js';
import { ROAD_HEIGHT } from './street-layout.js';

export const STREETCAR_GAUGE = 1.435;

function mergeGeometries(geometries){
  let vertices=0,indices=0;
  for(const geometry of geometries){vertices+=geometry.attributes.position.count;indices+=geometry.index.count;}
  const positions=new Float32Array(vertices*3),normals=new Float32Array(vertices*3),uvs=new Float32Array(vertices*2);
  const IndexArray=indices>65535?Uint32Array:Uint16Array;
  const mergedIndices=new IndexArray(indices);
  let vertexOffset=0,indexOffset=0;
  for(const geometry of geometries){
    positions.set(geometry.attributes.position.array,vertexOffset*3);
    normals.set(geometry.attributes.normal.array,vertexOffset*3);
    uvs.set(geometry.attributes.uv.array,vertexOffset*2);
    const source=geometry.index.array;
    for(let i=0;i<source.length;i++)mergedIndices[indexOffset+i]=source[i]+vertexOffset;
    vertexOffset+=geometry.attributes.position.count;indexOffset+=source.length;
  }
  const result=new THREE.BufferGeometry();
  result.setAttribute('position',new THREE.BufferAttribute(positions,3));
  result.setAttribute('normal',new THREE.BufferAttribute(normals,3));
  result.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
  result.setIndex(new THREE.BufferAttribute(mergedIndices,1));
  return result;
}

/** Split ground-level trolley routes into short, deduplicated pieces. */
export function streetcarTrackChunks(lines,maxLength=6){
  const chunks=[];
  const centers=[];
  for(const line of lines ?? []){
    if(/elevated/i.test(line.name)) continue;
    for(let i=1;i<line.path.length;i++){
      const [x0,z0]=line.path[i-1],[x1,z1]=line.path[i];
      const length=Math.hypot(x1-x0,z1-z0);
      const count=Math.max(1,Math.ceil(length/maxLength));
      for(let part=0;part<count;part++){
        const a=part/count,b=(part+1)/count;
        const ax=x0+(x1-x0)*a,az=z0+(z1-z0)*a;
        const bx=x0+(x1-x0)*b,bz=z0+(z1-z0)*b;
        const mx=(ax+bx)/2,mz=(az+bz)/2;
        if(centers.some(([cx,cz])=>Math.hypot(mx-cx,mz-cz)<1.35)) continue;
        centers.push([mx,mz]);
        chunks.push({ax,az,bx,bz,mx,mz,length:Math.hypot(bx-ax,bz-az),heading:Math.atan2(bx-ax,bz-az)});
      }
    }
  }
  return chunks;
}

// Index the same short rail sections used by the renderer. Sample each tyre
// separately, with a rounded shoulder to approximate the contact patch.
export function createTrackContact(lines){
  const cells=new Map();
  for(const c of streetcarTrackChunks(lines)){
    c.sin=Math.sin(c.heading);c.cos=Math.cos(c.heading);
    const r=c.length*.5+1.3;
    for(let i=Math.floor((c.mx-r)/12);i<=Math.floor((c.mx+r)/12);i++){
      for(let j=Math.floor((c.mz-r)/12);j<=Math.floor((c.mz+r)/12);j++){
        const key=i*65536+j;
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(c);
      }
    }
  }
  return (x,z)=>{
    const pieces=cells.get(Math.floor(x/12)*65536+Math.floor(z/12));
    if(!pieces)return 0;
    let lift=0;
    for(const c of pieces){
      const dx=x-c.mx,dz=z-c.mz;
      if(Math.abs(dx*c.sin+dz*c.cos)>c.length*.5+.03)continue;
      const across=Math.abs(dx*c.cos-dz*c.sin);
      if(across>1.19)continue;
      const bed=.004*(1-THREE.MathUtils.smoothstep(across,1.02,1.19));
      const rail=.006*(1-THREE.MathUtils.smoothstep(Math.abs(across-STREETCAR_GAUGE*.5),.036,.16));
      lift=Math.max(lift,bed+rail);
    }
    return lift;
  };
}

function pavingTexture(size=128){
  const data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const row=Math.floor(y/16), u=(x+(row%2)*16)%128;
    const joint=Math.min(u%32,31-u%32,y%16,15-y%16);
    const stone=(Math.floor(u/32)*37+row*23+row*row*3)%25;
    const noise=((x*17+y*29+x*y*3)%19)-9;
    const base=joint===0?40:joint===1?67+noise:78+stone+noise;
    const o=(y*size+x)*4;
    data[o]=base+8;data[o+1]=base;data[o+2]=base-7;data[o+3]=255;
  }
  const texture=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.repeat.set(1,3);
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  return texture;
}

function manholeTexture(size=128){
  const data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const dx=x+.5-size/2,dy=y+.5-size/2,r=Math.hypot(dx,dy)/(size/2);
    const ring=Math.abs((r*10)%2-1)<.16;
    const grid=(Math.abs(dx-dy)%18<2)||(Math.abs(dx+dy)%18<2);
    const edge=r>.86;
    const tone=edge?31:ring?77:grid?66:49+((x*11+y*7)%9);
    const o=(y*size+x)*4;
    data[o]=tone;data[o+1]=tone+2;data[o+2]=tone+1;data[o+3]=r<=1?255:0;
  }
  const texture=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);
  texture.colorSpace=THREE.SRGBColorSpace;texture.needsUpdate=true;
  return texture;
}

function placedBox(width,height,length,x,y,z,heading){
  const geometry=new THREE.BoxGeometry(width,height,length);
  geometry.rotateY(heading);geometry.translate(x,y,z);
  return geometry;
}

/** Add non-colliding, near-flush street infrastructure aligned to route data. */
export function addStreetDetails(scene,plan){
  const chunks=streetcarTrackChunks(plan.streetcarLines);
  const bed=[],grooves=[],rails=[];
  for(const chunk of chunks){
    bed.push(placedBox(2.18,.004,chunk.length+.04,chunk.mx,ROAD_HEIGHT+.002,chunk.mz,chunk.heading));
    for(const side of [-1,1]){
      const offset=side*STREETCAR_GAUGE/2;
      const x=chunk.mx+Math.cos(chunk.heading)*offset;
      const z=chunk.mz-Math.sin(chunk.heading)*offset;
      grooves.push(placedBox(.19,.003,chunk.length+.05,x,ROAD_HEIGHT+.004, z,chunk.heading));
      rails.push(placedBox(.072,.006,chunk.length+.06,x,ROAD_HEIGHT+.007,z,chunk.heading));
    }
  }
  const cobbles=pavingTexture();
  const bedMat=new THREE.MeshStandardMaterial({color:0xffffff,map:cobbles,bumpMap:cobbles,bumpScale:.017,roughness:.78,metalness:0});
  const grooveMat=new THREE.MeshStandardMaterial({color:0x171614,roughness:.96,metalness:.02});
  const railMat=new THREE.MeshStandardMaterial({color:0xb9b3a8,roughness:.3,metalness:.72});
  const meshes=[
    new THREE.Mesh(mergeGeometries(bed),bedMat),
    new THREE.Mesh(mergeGeometries(grooves),grooveMat),
    new THREE.Mesh(mergeGeometries(rails),railMat),
  ];
  meshes[0].name='Weathered streetcar paving beds';
  meshes[1].name='Streetcar rail grooves';meshes[2].name='Inset streetcar rails';

  const twentieth=(plan.streets??[]).find(street=>street.name==='20th Street North');
  if(twentieth){
    const gutters=[];
    for(let i=1;i<twentieth.path.length;i++){
      const [x0,z0]=twentieth.path[i-1],[x1,z1]=twentieth.path[i];
      const length=Math.hypot(x1-x0,z1-z0),heading=Math.atan2(x1-x0,z1-z0);
      const mx=(x0+x1)/2,mz=(z0+z1)/2;
      for(const side of [-1,1]){
        const offset=side*(twentieth.width/2-.25);
        gutters.push(placedBox(.46,.003,length,mx+Math.cos(heading)*offset,ROAD_HEIGHT+.003,mz-Math.sin(heading)*offset,heading));
      }
    }
    const gutter=new THREE.Mesh(mergeGeometries(gutters),new THREE.MeshStandardMaterial({color:0x302c26,roughness:.98}));
    gutter.name='20th Street weathered gutters';meshes.push(gutter);
  }

  const covers=[[-4.15,47],[4.3,24],[-4.4,-24],[4.05,78]];
  const manholeGeo=new THREE.CylinderGeometry(.57,.57,.018,32);
  const manholeMat=new THREE.MeshStandardMaterial({color:0x77736b,map:manholeTexture(),roughness:.74,metalness:.38});
  const manholes=new THREE.InstancedMesh(manholeGeo,manholeMat,covers.length);
  manholes.name='Cast iron street manholes';
  const matrix=new THREE.Matrix4();
  covers.forEach(([x,z],i)=>{matrix.makeTranslation(x,ROAD_HEIGHT+.009,z);manholes.setMatrixAt(i,matrix);});
  manholes.instanceMatrix.needsUpdate=true;meshes.push(manholes);

  for(const mesh of meshes){mesh.receiveShadow=true;mesh.castShadow=false;mesh.userData.noShadow=true;scene.add(mesh);}
  return {chunks,meshes};
}
