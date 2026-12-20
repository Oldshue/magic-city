import * as THREE from '../../vendor/three.module.min.js';
import { bar, batch, box, headlightBeam, loft, pane, panel, seatFabric, surface } from './vehicle-geometry.js';
import {addGrain} from './surface-grain.js';
import { buildFordTudorBody } from './ford-tudor.js';
import { buildWindshield } from './windshield.js';
import { createSedanRide, FORD_TUDOR, LARGE_SEDAN, FRONT_AXLE_Z, REAR_AXLE_Z, HALF_TRACK, TYRE_RADIUS, frontWheelAngle } from './vehicle-motion.mjs';

function fender(x, centerZ) {
  const positions = [];
  const indices = [];
  const section = [[-0.22, 0.465], [-0.20, 0.51], [-0.09, 0.54], [0.09, 0.54], [0.20, 0.51], [0.22, 0.465]];
  for (let i = 0; i <= 22; i++) {
    const angle = -0.19 + (Math.PI + 0.38) * i / 22;
    for (const [offset, radius] of section) {
      positions.push(x + offset, 0.39 + Math.sin(angle) * radius, centerZ + Math.cos(angle) * radius * 1.13);
    }
    if (i === 0) continue;
    for (let j = 0; j < section.length - 1; j++) {
      const a = (i - 1) * section.length + j;
      const b = a + section.length;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  return surface(positions, indices);
}

function buildWheel(side, z, materials, whitewall, configuration) {
  const holder = new THREE.Group();
  const x = side * configuration.halfTrack;
  const tudor = configuration === FORD_TUDOR;
  holder.name = (z > 0 ? 'Front' : 'Rear') + (side < 0 ? ' left wheel' : ' right wheel');
  holder.position.set(x, configuration.tyreRadius, z);
  const roll = new THREE.Group();
  holder.add(roll);
  const radiusScale = configuration.tyreRadius / TYRE_RADIUS;
  roll.scale.set(tudor ? .79 : 1,radiusScale,radiusScale);
  const tyreSection = [
    [0.268, -0.103], [0.322, -0.115], [0.363, -0.098], [0.382, -0.067],
    [TYRE_RADIUS, -0.046], [TYRE_RADIUS, -0.032], [0.381, -0.029], [0.381, -0.024],
    [TYRE_RADIUS, -0.021], [TYRE_RADIUS, 0.021], [0.381, 0.024], [0.381, 0.029],
    [TYRE_RADIUS, 0.032], [TYRE_RADIUS, 0.046], [0.382, 0.067], [0.363, 0.098],
    [0.322, 0.115], [0.268, 0.103], [0.268, -0.103],
  ];
  const tyre = new THREE.LatheGeometry(tyreSection.map(([r, y]) => new THREE.Vector2(r, y)), 40);
  tyre.rotateZ(-Math.PI / 2);
  batch(roll, [tyre], materials.rubber);
  const trim = [];
  const hub = [];
  for (const x of [0.107, -0.107]) {
    const ring = new THREE.TorusGeometry(0.268, 0.013, 7, 32);
    ring.rotateY(Math.PI / 2);
    trim.push(ring.translate(x, 0, 0));
  }
  if (whitewall) {
    const ring = new THREE.RingGeometry(0.281, 0.344, 32);
    ring.rotateY(side * Math.PI / 2);
    batch(roll, [ring.translate(side * 0.114, 0, 0)], materials.whitewall, false);
  }
  const spokes = tudor ? 24 : 14;
  for (let i = 0; i < spokes; i++) {
    const angle = i * Math.PI * 2 / spokes;
    const lip = [side * 0.098, Math.cos(angle) * 0.255, Math.sin(angle) * 0.255];
    const next = angle + (i % 2 ? 0.55 : -0.55);
    trim.push(bar([side * (i % 2 ? 0.138 : 0.106), Math.cos(next) * 0.06, Math.sin(next) * 0.06], lip, tudor ? .005 : .009, 5));
  }
  const center = new THREE.SphereGeometry(0.075, 14, 8);
  center.scale(0.44, 1, 1);
  hub.push(center.translate(side * 0.124, 0, 0));
  if (tudor) {
    batch(roll,trim,materials.wireWheel);
    batch(roll,hub,materials.metal);
  } else {
    batch(roll,trim.concat(hub),materials.metal);
  }
  return { holder, roll, x, z };
}


function buildAxle(z, material, configuration) {
  const axle = new THREE.Group();
  const rear = z < 0;
  axle.name = rear ? 'Rear axle and differential' : 'Front beam axle';
  axle.position.set(0, configuration.tyreRadius, z);
  axle.scale.x = configuration.halfTrack / HALF_TRACK;
  const ends = HALF_TRACK - 0.024;
  const parts = rear ? [
    bar([-ends, 0, 0], [ends, 0, 0], 0.032),
    new THREE.SphereGeometry(0.117, 16, 10).scale(1.15, 1, 1.12),
    bar([0, 0, 0], [0, 0.025, 0.22], 0.051),
  ] : [
    bar([-ends, 0, 0], [-0.62, -0.044, 0], 0.024),
    box(0, -0.044, 0, 1.24, 0.046, 0.06),
    bar([0.62, -0.044, 0], [ends, 0, 0], 0.024),
    bar([-0.76, 0.005, -0.12], [0.76, 0.005, -0.12], 0.012),
  ];

  if (configuration === FORD_TUDOR) {
    // The A chassis carries its spring across the beam.
    for (let leaf=0;leaf<5;leaf++) {
      const reach = .73 - leaf*.061;
      for (const side of [-1,1]) {
        parts.push(bar([0,.17-leaf*.012,.014],[side*reach*.53,.152-leaf*.012,.014],.013,6),
          bar([side*reach*.53,.152-leaf*.012,.014],[side*reach,.055-leaf*.012,.014],.013,6));
      }
    }
    parts.push(box(0,.125,.014,.115,.112,.078));
  } else {
    // The semi-elliptic packs sit under the frame rails on the beam.
    const length = rear ? 1.08 : 0.87;
    for (const x of [-0.53, 0.53]) {
      for (let leaf = 0; leaf < 4; leaf++) {
        const reach = length * (0.5 - 0.075 * leaf);
        for (const side of [-1, 1]) {
          parts.push(
            bar([x, -leaf * 0.012, 0], [x, 0.033 - leaf * 0.012, side * reach * 0.57], 0.014, 6),
            bar([x, 0.033 - leaf * 0.012, side * reach * 0.57], [x, 0.087 - leaf * 0.012, side * reach], 0.014, 6),
          );
        }
      }
      parts.push(box(x, 0.01, 0, 0.065, 0.09, 0.106));
    }
  }
  batch(axle, parts, material);
  return axle;
}

function upholsteredBenches() {
  const broadcloth = [], welt = [];
  for (const [z,width] of [[-.45,.62],[-1.70,.665]]) {
    broadcloth.push(
      loft([[z-.003,width*.9,.74,.92],[z+.043,width,.75,.933],
        [z+.49,width,.75,.932],[z+.57,width*.97,.773,.882]]),
      loft([[z-.098,width*.91,.79,1.17],[z-.048,width,.80,1.252],
        [z+.079,width,.805,1.255],[z+.126,width*.97,.804,1.213],
        [z+.158,width*.92,.82,1.139]]),
    );
    for (const x of [-.44,-.22,0,.22,.44]) {
      welt.push(bar([x,.938,z+.17],[x,.936,z+.501],.0035,5));
      welt.push(bar([x,.874,z+.162],[x,1.15,z+.135],.0045,6));
    }
    welt.push(bar([-width*.91,.891,z+.558],[width*.91,.891,z+.558],.008,8),
      bar([-width*.89,1.224,z+.118],[width*.89,1.224,z+.118],.006,8));
    for(let i=-3;i<=3;i++){
      const x=i*width*.249;
      welt.push(new THREE.SphereGeometry(.014,8,5).scale(1,1,.6).translate(x,1.075,z+.159));
    }
  }
  for (const geometry of broadcloth) {
    const {position,uv} = geometry.attributes;
    for (let i=0;i<position.count;i++) {
      uv.setXY(i,position.getX(i)*7,(position.getY(i)+position.getZ(i))*7);
    }
  }
  return {broadcloth,welt};
}

export function buildPeriodSedan(bodyColor, environment, {whitewall = false, powered = true, configuration = LARGE_SEDAN} = {}) {
  const group = new THREE.Group();
  group.name = 'Period sedan';
  const chassis = new THREE.Group();
  chassis.name = 'Sprung chassis';
  group.add(chassis);
  const paint = new THREE.MeshPhysicalMaterial({
    color: bodyColor, roughness: 0.32, metalness: 0.32, clearcoat: 0.55,
    clearcoatRoughness: 0.27, envMap: environment, envMapIntensity: 0.75,
  });
  const enamel = new THREE.MeshPhysicalMaterial({
    color: 0x171b1b, roughness: 0.32, metalness: 0.28, clearcoat: 0.52,
    clearcoatRoughness: 0.31, side: THREE.DoubleSide, envMap: environment, envMapIntensity: 0.65,
  });
  const metal = addGrain(new THREE.MeshStandardMaterial({color:0xd8d6ce, roughness:.215, metalness:.92, envMap:environment}),'chrome',.19);
  const rubber = new THREE.MeshStandardMaterial({color:0x292725, roughness:0.88});
  const whitewallMaterial = new THREE.MeshStandardMaterial({color:0xc7bda3, roughness:0.86});
  const roofMaterial = new THREE.MeshStandardMaterial({color:0x252525, roughness:0.93});
  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color:0x526863, opacity:.23, roughness:.095, metalness:.08, clearcoat:1, clearcoatRoughness:.075,
    transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true, envMap:environment, envMapIntensity:1.32,
  });
  glassMaterial.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float edge = pow(1.0-clamp(abs(dot(normal,normalize(vViewPosition))),0.0,1.0),3.0);
      diffuseColor.a = min(.78,diffuseColor.a + .54*edge);
      #include <opaque_fragment>`);
  };
  glassMaterial.customProgramCacheKey=()=> 'coach-glass-4';
  const headlightMat = new THREE.MeshStandardMaterial({color:0xe3d3b4, emissive:0xffdb9f, roughness:0.36, emissiveIntensity:0.22});
  const stopLightMat = new THREE.MeshStandardMaterial({color:0x681511, emissive:0xd83618, roughness:0.31, emissiveIntensity:0});
  const tudor = configuration === FORD_TUDOR;
  const wireWheel = tudor ? new THREE.MeshStandardMaterial({
    color:0xae9670, roughness:.39, metalness:.55, envMap:environment,
  }) : null;
  const wheelMaterials = {rubber, metal, whitewall:whitewallMaterial, wireWheel};
  const materials = {paint, enamel, metal, roofMaterial, glassMaterial, headlightMat, stopLightMat};
  const body = tudor ? buildFordTudorBody(chassis, materials, powered)
    : buildLargeSedanBody(chassis, materials, powered, environment);
  const axleMaterial = new THREE.MeshStandardMaterial({color:0x474540, metalness:0.52, roughness:0.69});
  const axlePositions = [configuration.frontAxleZ,configuration.rearAxleZ];
  const axles = axlePositions.map(z=>buildAxle(z,axleMaterial,configuration));
  group.add(...axles);
  const wheels = [];
  for (const side of [-1,1]) {
    for (const z of axlePositions) {
      const wheel = buildWheel(side,z,wheelMaterials,whitewall,configuration);
      wheels.push(wheel);
      group.add(wheel.holder);
    }
  }
  if (tudor) {
    const spare = buildWheel(1,0,wheelMaterials,false,configuration).roll;
    spare.name = 'Rear wire spare';
    spare.position.set(0,.875,-1.875);
    spare.rotation.y = Math.PI / 2;
    chassis.add(spare);
  }
  fitRegistration(chassis,tudor,metal);
  group.userData.model = tudor ? 'Ford Tudor' : 'Long sedan';
  return {
    ...body, group, chassis, axles, wheels, configuration,
    ride:createSedanRide(configuration), steeringAngle:0,
    headlightMat, stopLightMat, reflective:[paint,enamel,metal,glassMaterial],
  };
}

let plateMaterial;
function fitRegistration(chassis,tudor,metal) {
  if(!plateMaterial){
    const canvas=document.createElement('canvas');canvas.width=384;canvas.height=156;
    const ink=canvas.getContext('2d');
    ink.fillStyle='#192d29';ink.fillRect(0,0,384,156);
    ink.strokeStyle=ink.fillStyle='#f4e2b0';ink.lineWidth=5;ink.strokeRect(7,7,370,142);
    ink.textAlign='center';ink.font='bold 39px Georgia';ink.fillText('ALA 1929',192,49);
    ink.font='bold 82px Georgia';ink.fillText('1–2847',192,129);
    for(const x of [33,351]){ink.beginPath();ink.arc(x,29,7,0,Math.PI*2);ink.fill();}
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=4;
    plateMaterial=new THREE.MeshStandardMaterial({map,roughness:.47,emissiveMap:map,emissive:0xffffff,emissiveIntensity:.12});
  }
  const x=tudor?-.519:0,y=tudor?.689:.482,z=tudor?-1.89:-2.413;
  batch(chassis,[box(x,y,z,.36,.151,.019),box(x,y,z+.087,.053,.048,.171)],metal);
  const plate=new THREE.Mesh(new THREE.PlaneGeometry(.349,.142),plateMaterial);
  plate.name='ALA 1929';plate.rotation.y=Math.PI;plate.position.set(x,y,z-.011);chassis.add(plate);
}

function buildLargeSedanBody(chassis, materials, powered, environment) {
  const {paint,enamel,metal,roofMaterial,glassMaterial,headlightMat,stopLightMat} = materials;
  // Separate the rear quarter, footwell and cowl so the front doors open
  // into a real cabin. The rocker stays below the doorway.
  const body = [
    loft([[-2.24,0.63,0.57,0.99],[-2.19,0.72,0.52,1.04],[-1.93,0.83,0.49,1.06],[-0.67,0.84,0.49,1.08]]),
    loft([[-0.675,0.83,0.49,0.57],[0.353,0.775,0.50,0.58]]),
    loft([[0.354,0.776,0.50,1.10],[0.48,0.72,0.54,1.10]]),
    loft([[0.22,0.65,0.55,1.15],[0.38,0.66,0.53,1.14],[1.10,0.57,0.55,1.09],[1.98,0.47,0.58,1.055],[2.07,0.45,0.60,1.04]]),
  ];
  const vinylRoof = loft([[-1.984,.536,1.585,1.66],[-1.925,.631,1.615,1.751],[-1.813,.696,1.637,1.804],[-1.515,.733,1.652,1.836],[-1.04,.748,1.658,1.849],[-.63,.741,1.658,1.842],[-.22,.704,1.65,1.823],[.056,.653,1.632,1.779],[.135,.612,1.646,1.719]]);
  body.push(loft([[-1.943,.605,1.578,1.656],[-1.812,.679,1.604,1.682],[-.65,.725,1.638,1.715],[.092,.634,1.615,1.696]]));
  const dark = [box(0,0.45,-0.05,1.19,0.12,4.21), box(0,0.82,2.076,0.83,0.51,0.05)];
  const trim = [];
  const glass = [];
  const panelWood = new THREE.MeshPhysicalMaterial({
    color:0x4e2b20, roughness:.39, metalness:.04, clearcoat:.70,
    clearcoatRoughness:.27, envMap:environment, envMapIntensity:.42,
  });
  const felt = new THREE.MeshStandardMaterial({color:0x40372b,roughness:.97});
  const dialFace = new THREE.MeshStandardMaterial({color:0x242827,roughness:.48});
  const dialInk = new THREE.MeshStandardMaterial({
    color:0xd5bd82,roughness:.64,emissive:0x88714b,emissiveIntensity:.045,
  });
  const {broadcloth,welt} = upholsteredBenches();
  const instruments = [], bezels = [], markings = [];
  let speedNeedle=null;
  for (const [gx,radius] of [[.17,.029],[.35,.053],[.53,.029]]) {
    const y = 1.112, z = .192;
    instruments.push(new THREE.CylinderGeometry(radius,radius,.011,22).rotateX(Math.PI/2).translate(gx,y,z));
    bezels.push(new THREE.TorusGeometry(radius,.005,7,28).translate(gx,y,z-.008));
    for (let tick=0;tick<=8;tick++) {
      const angle = Math.PI*.16 + Math.PI*1.68*tick/8;
      markings.push(bar([gx+Math.cos(angle)*radius*.69,y+Math.sin(angle)*radius*.69,z-.010],
        [gx+Math.cos(angle)*radius*.87,y+Math.sin(angle)*radius*.87,z-.010],.0017,5));
    }
    if (powered && gx===.35) {
      speedNeedle=new THREE.Group();
      speedNeedle.name='Speedometer needle';
      speedNeedle.position.set(gx,y,z-.013);
      speedNeedle.rotation.z=Math.PI*.16;
      batch(speedNeedle,[bar([-.008,0,0],[radius*.73,0,0],.0018,6)],dialInk,false);
      chassis.add(speedNeedle);
    } else {
      markings.push(bar([gx,y,z-.012],[gx-radius*.57,y+radius*.42,z-.012],.0023,6));
    }
  }
  batch(chassis,broadcloth,seatFabric());
  batch(chassis,welt,new THREE.MeshStandardMaterial({color:0x6a5141,roughness:.94}));
  batch(chassis,[
    box(0,1.073,.247,1.39,.181,.104),
    box(0,1.174,.247,1.27,.024,.114),
  ],panelWood);
  batch(chassis,[box(0,.575,-.10,1.35,.036,.90),box(0,.583,-1.10,1.31,.049,.48)],felt);
  batch(chassis,instruments,dialFace);
  batch(chassis,bezels,metal);
  batch(chassis,markings,dialInk,false);
  const steeringColumn = new THREE.Group();
  steeringColumn.position.set(0.35,1.23,0.13);
  steeringColumn.rotation.x = -0.38;
  const rimRadius = .152;
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'Steering wheel';
  steeringWheel.userData.rimRadius = rimRadius;
  steeringColumn.add(steeringWheel);
  chassis.add(steeringColumn);
  const rim = new THREE.TorusGeometry(rimRadius,0.013,10,36);
  const spokes = [new THREE.CylinderGeometry(.031,.031,.037,12).rotateX(Math.PI/2)];
  for (const angle of [Math.PI/6, Math.PI*5/6, -Math.PI/2]) {
    spokes.push(bar([0,0,.011],[Math.cos(angle)*.144,Math.sin(angle)*.144,0],.010));
  }
  // Polished wood rim, nickel horn ring and a raised center button.
  spokes.push(new THREE.TorusGeometry(.104,.0038,6,36).translate(0,0,-.009),
    new THREE.TorusGeometry(.034,.004,6,24).translate(0,0,-.019));
  batch(steeringWheel,[rim,new THREE.SphereGeometry(.027,16,8).scale(1,1,.45).translate(0,0,-.02)],panelWood);
  batch(steeringWheel,spokes,metal);
  trim.push(bar([0.35,1.23,0.145], [0.35,1.04,0.46], 0.017));
  const accessDoors = {};

  for (const side of [-1, 1]) {
    const x = side;
    dark.push(fender(x * 0.90, FRONT_AXLE_Z), fender(x * 0.90, REAR_AXLE_Z));
    dark.push(box(x * 0.93, 0.425, -0.08, 0.35, 0.07, 2.33));
    const step = new THREE.Object3D();
    step.name = (side > 0 ? 'Driver' : 'Passenger') + ' running board';
    step.position.set(x * 0.99, 0.464, 0.02);
    chassis.add(step);
    for (let rib = 0; rib < 7; rib++) {
      dark.push(box(x * (0.80 + rib * 0.036), 0.461, -0.075, 0.012, 0.007, 2.21));
    }
    trim.push(bar([x * 1.103, .442, -1.23], [x * 1.103, .442, 1.07], .009, 8));
    pane(glass,body,[[x*.835,1.09,-.695],[x*.77,1.09,-1.90],
      [x*.64,1.67,-1.80],[x*.71,1.68,-.660]]);
    // Coachbuilt quarter panels, substantial door posts and a continuous drip rail.
    const quarter=[[x*.823,1.046,-1.634],[x*.771,1.046,-1.916],[x*.646,1.657,-1.826],[x*.681,1.659,-1.524]];
    body.push(panel(side>0?quarter:quarter.reverse()),
      bar([x*.831,1.045,-.674],[x*.71,1.671,-.645],.046,10),
      bar([x*.77,1.045,-1.903],[x*.643,1.63,-1.814],.059,10),
      bar([x*.75,1.073,.348],[x*.616,1.649,.077],.041,10));
    trim.push(bar([x*.841,1.057,-.689],[x*.81,1.057,-1.92],.011),
      bar([x*.843,1.105,-.713],[x*.724,1.638,-.686],.009),
      bar([x*.832,1.087,-1.634],[x*.686,1.641,-1.523],.009),
      bar([x*.69,1.66,-1.807],[x*.747,1.68,-.65],.012),
      bar([x*.747,1.68,-.65],[x*.648,1.658,.092],.012));
    for(const axle of [FRONT_AXLE_Z,REAR_AXLE_Z]) {
      // Line the upper wheel arch without extending a solid disc below the axle.
      dark.push(new THREE.CircleGeometry(.449,26,0,Math.PI).rotateY(x*Math.PI/2).translate(x*.707,.412,axle));
    }
    trim.push(bar([x*.81,.975,-1.53],[x*.81,.975,-1.38],.014));

    const door = new THREE.Group();
    door.name = side > 0 ? 'Driver door' : 'Passenger door';
    door.position.set(x*.752,1.077,.345);
    chassis.add(door);
    function doorAnchor(label, anchorX, y, z) {
      const anchor = new THREE.Object3D();
      anchor.name = (side > 0 ? 'Driver ' : 'Passenger ') + label;
      anchor.position.set(x * anchorX - door.position.x, y - door.position.y, z - door.position.z);
      door.add(anchor);
      return anchor;
    }
    const outside = doorAnchor('outside handle', 0.85, 0.976, -0.471);
    const innerPull = doorAnchor('inside pull', 0.748, 1.038, -0.142);
    const edge = doorAnchor('door edge', 0.831, 0.79, -0.654);
    accessDoors[side] = { door, outside, inside: innerPull, edge, step };
    const skin = [], frame = [], glazing = [], fittings = [];
    const outer = [[x*.773,.584,.342],[x*.831,.574,-.654],
      [x*.841,1.08,-.654],[x*.755,1.088,.342]];
    const inside = outer.map(([px,py,pz])=>[px-x*.055,py,pz]);
    skin.push(panel(side > 0 ? outer : [...outer].reverse()),
      panel(side > 0 ? [...inside].reverse() : inside));
    for (let i = 0; i < outer.length; i++) {
      const j = (i+1)%outer.length;
      const edge = [outer[i],inside[i],inside[j],outer[j]];
      skin.push(panel(side > 0 ? edge : edge.reverse()));
    }
    pane(glazing,frame,[[x*.751,1.10,.339],[x*.833,1.09,-.652],
      [x*.71,1.68,-.621],[x*.615,1.66,.075]]);
    fittings.push(bar([x*.841,1.061,-.656],[x*.755,1.061,.342],.011),
      bar([x*.85,.976,-.553],[x*.85,.976,-.389],.013, 10),
      bar([x*.81,.976,-.545],[x*.85,.976,-.545],.018, 9),
      bar([x*.80,.976,-.400],[x*.85,.976,-.400],.018, 9),
      bar([x*.759,.978,-.517],[x*.759,.978,-.402],.015, 9),
      bar([x*.799,.978,-.506],[x*.759,.978,-.506],.012, 8),
      bar([x*.790,.978,-.413],[x*.759,.978,-.413],.012, 8),
      bar([x*.795,1.038,-.226],[x*.748,1.038,-.200],.012, 8),
      bar([x*.748,1.038,-.200],[x*.748,1.038,-.084],.014, 10),
      bar([x*.748,1.038,-.084],[x*.788,1.038,-.061],.012, 8),
      bar([x*.769,.834,-.433],[x*.769,.821,-.161],.018));
    fittings.push(bar([x*.858,1.11,-.61],[x*.735,1.635,-.587],.008),
      bar([x*.735,1.635,-.587],[x*.645,1.625,.065],.008),
      bar([x*.645,1.625,.065],[x*.781,1.119,.315],.008));
    for(const y of [.692,.985]) fittings.push(bar([x*.79,y,.322],[x*.79,y+.064,.322],.016,9));
    if(side>0) fittings.push(bar([.771,1.108,.279],[.954,1.245,.27],.011,9),
      new THREE.SphereGeometry(.075,18,10).scale(1,1,.23).rotateY(-.31).translate(.961,1.253,.27),
      new THREE.TorusGeometry(.073,.006,6,24).rotateY(-.31).translate(.961,1.253,.27));
    const doorPosition = door.position;
    const relative = pieces => pieces.map(piece=>piece.translate(-doorPosition.x,-doorPosition.y,-doorPosition.z));
    batch(door,relative(skin.concat(frame)),paint);
    batch(door,relative(fittings),metal);
    batch(door,relative(glazing),glassMaterial,false);
    for (let slot = 0; slot < 9; slot++) {
      const z = 0.67 + slot * 0.092;
      const hoodWidth = 0.63 - Math.max(0, z - 0.36) * 0.092;
      dark.push(bar([x * hoodWidth,.784,z],[x * hoodWidth,.968,z + .035],.009,5));
    }
    trim.push(bar([x*.25,.635,1.95], [x*.63,.76,2.11], .025));
  }
  const windshieldCorners = [[-.75,1.106,.35],[.75,1.106,.35],[.615,1.664,.075],[-.615,1.664,.075]];
  pane(glass, body, windshieldCorners);
  const windshield = powered ? buildWindshield(chassis,windshieldCorners,{
    pivots:[.337,-.337], inner:.208, outer:.475, park:-.715, far:.715, strokeSeconds:.84,
  },materials) : null;
  // The rear light is inset into a painted coach back, above the luggage deck.
  body.push(loft([[-1.951,.665,1.004,1.215],[-1.902,.758,1.018,1.224],[-1.807,.752,1.026,1.197]]));
  for(const s of [-1,1]) {
    const flank=[[s*.514,1.18,-1.918],[s*.774,1.056,-1.909],[s*.651,1.656,-1.824],[s*.481,1.62,-1.838]];
    body.push(panel(s>0?flank.reverse():flank));
  }
  pane(glass,body,[[.52,1.213,-1.916],[-.52,1.213,-1.916],[-.481,1.606,-1.84],[.481,1.606,-1.84]],.034);
  trim.push(bar([-.519,1.209,-1.949],[.519,1.209,-1.949],.009),bar([-.483,1.606,-1.874],[.483,1.606,-1.874],.009));
  for(const s of [-1,1]) trim.push(bar([s*.519,1.209,-1.949],[s*.483,1.606,-1.874],.009));
  // Spare in a lacquered metal cover with a rolled nickel bead.
  dark.push(new THREE.TorusGeometry(.305,.075,10,36).translate(0,.884,-2.273));
  body.push(new THREE.SphereGeometry(.337,32,16).scale(1,1,.263).translate(0,.884,-2.286));
  trim.push(new THREE.TorusGeometry(.331,.015,8,40).translate(0,.884,-2.342),
    new THREE.TorusGeometry(.296,.005,6,36).translate(0,.884,-2.335),
    new THREE.SphereGeometry(.071,16,10).scale(1,1,.37).translate(0,.884,-2.374),
    new THREE.CylinderGeometry(.042,.045,.033,18).translate(0,1.124,2.066),
    bar([0,1.128,2.066],[0,1.208,2.082],.012,9));
  for(const s of [-1,1]) {
    trim.push(bar([0,1.197,2.084],[s*.067,1.231,2.019],.008,7),
      bar([s*.522,.41,-2.28],[s*.522,.644,-2.289],.031,10),
      new THREE.SphereGeometry(.079,16,10).scale(1,1,.73).translate(s*.66,.684,-2.207),
      new THREE.TorusGeometry(.065,.011,8,26).translate(s*.66,.684,-2.252));
  }
  trim.push(bar([0,1.105,.354],[0,1.664,.081],.019));
  const radiator = [[-.455,.59,2.112],[.455,.59,2.112],[.44,1.04,2.112],[.33,1.109,2.112],[-.33,1.109,2.112],[-.44,1.04,2.112]];
  for (let i = 0; i < radiator.length; i++) trim.push(bar(radiator[i], radiator[(i + 1) % radiator.length],.027));
  for (let i = -9; i <= 9; i++) trim.push(box(i * .041, .818, 2.123, .012, .436, .017));
  for (const end of [-1, 1]) {
    trim.push(bar([-.98,.485,end*2.24], [.98,.485,end*2.24], .024));
    trim.push(bar([-.89,.565,end*2.25], [.89,.565,end*2.25], .024));
  }

  const front = [];
  const rear = [];
  const spotLights = [];
  for (const side of [-1, 1]) {
    const x = side * 0.66;
    const shell = new THREE.SphereGeometry(.154,18,10).scale(1,1,.58).translate(x,.774,2.036);
    trim.push(shell);
    const ring = new THREE.TorusGeometry(.139,.016,8,28);
    trim.push(ring.translate(x,.774,2.121));
    front.push(new THREE.SphereGeometry(.132,18,10).scale(1,1,.24).translate(x,.774,2.124));
    rear.push(new THREE.SphereGeometry(.064,14,8).scale(1,1,.45).translate(x,.684,-2.24));
    if (powered) spotLights.push(headlightBeam(chassis,x,.774,2.19));
  }
  batch(chassis, body, paint);
  batch(chassis, [vinylRoof], roofMaterial);
  batch(chassis, dark, enamel);
  batch(chassis, trim, metal);
  batch(chassis, glass, glassMaterial, false);
  batch(chassis, front, headlightMat, false);
  batch(chassis, rear, stopLightMat, false);
  return { driverDoor:accessDoors[1].door, accessDoors, steeringWheel, speedNeedle, dialInk, spotLights, windshield };
}

export function updateSedanWheels(car, distance, sideDistance = 0, yawTravel = 0) {
  const {tyreRadius,wheelbase} = car.configuration;
  car.steeringWheel.rotation.z = THREE.MathUtils.clamp(-car.steeringAngle * 1.45, -0.693, 0.693);
  for (const wheel of car.wheels) {
    const steer = wheel.z > 0 ? frontWheelAngle(car.steeringAngle,wheel.x,wheelbase) : 0;
    wheel.holder.rotation.y = steer;
    const forward = distance - wheel.x * yawTravel;
    const lateral = sideDistance + wheel.z * yawTravel;
    const travel = forward * Math.cos(steer) + lateral * Math.sin(steer);
    wheel.roll.rotation.x = (wheel.roll.rotation.x + travel / tyreRadius) % (Math.PI * 2);
  }
}

const rollCenter = new THREE.Vector3();
const ROLL_CENTER_HEIGHT = 0.49;

export function applySedanRide(car) {
  const { chassis, axles, wheels, ride, configuration } = car;
  chassis.rotation.set(ride.pitch.value, 0, ride.roll.value, 'ZXY');
  rollCenter.set(0, ROLL_CENTER_HEIGHT, 0).applyEuler(chassis.rotation);
  chassis.position.set(-rollCenter.x, ROLL_CENTER_HEIGHT + ride.heave.value - rollCenter.y, -rollCenter.z);
  for (let i = 0; i < wheels.length; i++) wheels[i].holder.position.y = configuration.tyreRadius + ride.support[i];

  for (let i = 0; i < axles.length; i++) {
    const left = wheels[i].holder.position.y;
    const right = wheels[i + 2].holder.position.y;
    axles[i].position.y = (left + right) * 0.5;
    axles[i].rotation.z = Math.atan2(right - left, configuration.halfTrack * 2);
  }
}
