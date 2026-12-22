import { clamp, v3 } from './manobras-vestibulares/math.js';

// Same screen basis as the orthographic shader, in world units.
export function viewPlane({yaw,pitch}) {
  const x=[Math.cos(yaw),0,-Math.sin(yaw)];
  const y=[-Math.sin(yaw)*Math.sin(pitch),Math.cos(pitch),-Math.cos(yaw)*Math.sin(pitch)];
  return v=>[v3.dot(x,v),v3.dot(y,v)];
}

export function turnView(camera,dx,dy,center,pivot) {
  const offset=pivot && center && v3.sub(pivot,center);
  const before=offset && viewPlane(camera)(offset);
  camera.yaw+=dx;
  camera.pitch=clamp(camera.pitch+dy,-1.54,1.54);
  if(!offset)return;
  const after=viewPlane(camera)(offset);
  camera.x+=before[0]-after[0];
  camera.y+=before[1]-after[1];
}
