import {Vector3,Quaternion} from '../../vendor/three.module.min.js';
import {constrainLimb} from './limb-constraint.js';

// Work in the figure's own metre frame so the same fit survives turns and scaling.
export function createStreetPose(body) {
  const pelvis=body.getObjectByName('pelvis');
  const head=body.getObjectByName('head');
  const limbs=[];
  for(const side of ['l','r']) {
    for(const arm of [false,true]) {
      const bones=(arm?['upperarm','lowerarm','hand']:['thigh','calf','foot']).map(n=>body.getObjectByName(n+'_'+side));
      if(bones.some(b=>!b))return null;
      limbs.push({arm,bones,saved:bones.map(()=>new Quaternion())});
    }
  }
  if(!pelvis || !head)return null;
  const base=new Vector3(),scale=new Vector3(),hip=new Vector3(),joint=new Vector3(),end=new Vector3(),start=new Vector3(),pole=new Vector3();
  let applied=false;
  function restore(){
    if(!applied)return;
    pelvis.position.copy(base);head.scale.copy(scale);
    for(const limb of limbs)for(let j=0;j<3;j++)limb.bones[j].quaternion.copy(limb.saved[j]);
    applied=false;
  }
  function apply(cycle,keepArms=false){
    restore();applied=true;
    base.copy(pelvis.position);scale.copy(head.scale);head.scale.multiplyScalar(1.075);
    const wave=cycle==null?0:Math.sin(cycle*Math.PI*2);
    const shift=wave*.014;
    body.worldToLocal(pelvis.getWorldPosition(hip));
    hip.x+=shift;
    // Preserve the body-local hip reference. Both coordinate conversions mutate their argument.
    pelvis.position.copy(pelvis.parent.worldToLocal(body.localToWorld(start.copy(hip))));
    for(const limb of limbs){
      const [a,b,c]=limb.bones;
      for(let j=0;j<3;j++)limb.saved[j].copy(limb.bones[j].quaternion);
      if(keepArms && limb.arm)continue;
      body.worldToLocal(a.getWorldPosition(start));
      body.worldToLocal(b.getWorldPosition(joint));
      body.worldToLocal(c.getWorldPosition(end));
      const sign=Math.sign(start.x-hip.x)||1;
      if(limb.arm){
        const reach=start.distanceTo(joint)+joint.distanceTo(end);
        end.x=hip.x+sign*Math.max(.227,Math.abs(start.x-hip.x)+.017);
        end.z=start.z+.039+sign*wave*.145;
        end.y=start.y-Math.sqrt(Math.max(0,(reach*.985)**2-(end.x-start.x)**2-(end.z-start.z)**2));
        pole.set(sign*.16,0,-1);
      }else{
        end.x=hip.x-shift+sign*(cycle==null?.096:.078);
        pole.set(sign*.045,0,1);
      }
      body.localToWorld(end);pole.transformDirection(body.matrixWorld);
      constrainLimb(a,b,c,end,null,pole);
    }
  }
  return {restore,apply};
}
