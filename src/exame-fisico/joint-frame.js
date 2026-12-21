import { chain, m4, RAD, v3 } from '../manobras-vestibulares/math.js';

export const axis=(m,i,sign=1)=>v3.scale(m.slice(i*4,i*4+3),sign);
export const triad=(m,x=1,y=1,z=1)=>[axis(m,0,x),axis(m,1,y),axis(m,2,z)];

// Local Y follows a shaft. Project the transverse guide from the
// neighbouring segment onto its normal plane, even at a straight hinge.
export function shaftFrame(direction,guide,fallback) {
  const y=v3.normalize(direction);
  let z=v3.cross(guide,y);
  if(v3.length(z)<1e-7)z=v3.cross(fallback??(Math.abs(y[0])<.8?[1,0,0]:[0,0,1]),y);
  z=v3.normalize(z);
  return [...v3.cross(y,z),0,...y,0,...z,0,0,0,0,1];
}

// Apply a bend, deviation and axial twist in a joint's own basis.
// The basis can be in world space or in its parent's coordinates.
export function jointTurn(frame,[x,y,z],center) {
  const [a,b,c]=triad(frame);
  const inverse=[a[0],b[0],c[0],0,a[1],b[1],c[1],0,a[2],b[2],c[2],0,0,0,0,1];
  const turn=chain([...a,0,...b,0,...c,0,0,0,0,1],m4.rx(x*RAD),m4.rz(z*RAD),m4.ry(y*RAD),inverse);
  if(center)turn.splice(12,3,...v3.sub(center,m4.direction(turn,center)));
  return turn;
}
