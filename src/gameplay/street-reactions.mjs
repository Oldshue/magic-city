import {STREET_LAW} from './street-pressure.mjs';

// Visual escalation leaves the two statutory pressure levels intact.
export function wantedBadges(state) {
  if (!state.heat || state.phase==='detained') return 0;
  const level=state.heat===1 ? 1 : state.captureProgress>0 ? 3 : 2;
  return state.phase==='searching' ? Math.min(level,Math.ceil(3*state.escapeRemaining/STREET_LAW.evadeSeconds)) : level;
}

// Keep ambient walkers clear of the detective even on a head-on approach.
// Use the walking eye, never the offset render camera, as the exclusion centre.
export function walkingClearance(p,eye,x,z,heading,dt) {
  const dx=x-eye.x,dz=z-eye.z;
  const distance=Math.hypot(dx,dz);
  const sideX=Math.cos(heading),sideZ=-Math.sin(heading);
  const lateral=dx*sideX+dz*sideZ;
  if(distance>1.85 || !p.passSide || lateral*p.passSide<-.88)p.passSide=lateral<0?-1:1;
  const along=dx*Math.sin(heading)+dz*Math.cos(heading);
  const desired=Math.max(0,1-Math.abs(along)/1.85)*Math.max(0,.98-Math.abs(lateral));
  p.passOffset=(p.passOffset||0)+(desired-(p.passOffset||0))*-Math.expm1(-12*dt);
  const clearance=Math.sqrt(Math.max(0,.88*.88-along*along));
  const offset=Math.max(p.passOffset,clearance>0 && Math.abs(lateral)<clearance ? clearance-lateral*p.passSide : 0)*p.passSide;
  p.clearX=x+sideX*offset;p.clearZ=z+sideZ*offset;
}

export function stepStartle(p,car,x,z,dt) {
  const dx=x-car.x,dz=z-car.z,d2=dx*dx+dz*dz;
  const danger=car.driving && (car.horn ? d2<196 : Math.abs(car.speed)>10 && d2<81);
  if(danger && d2>.01){
    const inverse=1/Math.sqrt(d2);
    p.awayX=dx*inverse;p.awayZ=dz*inverse;
    p.alarm=.65;
  }else p.alarm=Math.max(0,(p.alarm||0)-dt);
  const amount=p.recoil||0;
  p.recoil=amount+((p.alarm>0?1:0)-amount)*-Math.expm1(-(p.alarm>0?12:3.5)*dt);
  return p.recoil;
}
