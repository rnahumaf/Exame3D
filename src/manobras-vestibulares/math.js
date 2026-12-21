// Column-major matrices, right-handed world. Distances in metres, angles in degrees at the API.
export const RAD = Math.PI / 180;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = t => t * t * (3 - 2 * t);
export const v3 = {
  add: (a,b) => a.map((v,i) => v+b[i]),
  sub: (a,b) => a.map((v,i) => v-b[i]),
  scale: (a,s) => a.map(v => v*s),
  dot: (a,b) => a.reduce((s,v,i) => s+v*b[i],0),
  cross: (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  length: a => Math.hypot(...a),
  normalize: a => { const l=Math.hypot(...a); return l > 1e-10 ? a.map(v=>v/l) : [0,0,0]; }
};
export const m4 = {
  identity: () => [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1],
  mul: (a,b) => {
    const o = new Array(16).fill(0);
    for(let c=0;c<4;c++) for(let r=0;r<4;r++) for(let k=0;k<4;k++) o[c*4+r]+=a[k*4+r]*b[c*4+k];
    return o;
  },
  translation: (x,y,z) => [1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1],
  scale: (x,y,z) => [x,0,0,0,0,y,0,0,0,0,z,0,0,0,0,1],
  rx: a => { const c=Math.cos(a),s=Math.sin(a); return [1,0,0,0,0,c,s,0,0,-s,c,0,0,0,0,1]; },
  ry: a => { const c=Math.cos(a),s=Math.sin(a); return [c,0,-s,0,0,1,0,0,s,0,c,0,0,0,0,1]; },
  rz: a => { const c=Math.cos(a),s=Math.sin(a); return [c,s,0,0,-s,c,0,0,0,0,1,0,0,0,0,1]; },
  point: (m,p) => {
    const w=m[3]*p[0]+m[7]*p[1]+m[11]*p[2]+m[15];
    return [0,1,2].map(i => (m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]+m[i+12])/w);
  },
  direction: (m,p) => [0,1,2].map(i => m[i]*p[0]+m[i+4]*p[1]+m[i+8]*p[2]),
  lookAt: (eye,target,up=[0,1,0]) => {
    const z=v3.normalize(v3.sub(eye,target));
    const x=v3.normalize(v3.cross(up,z)); const y=v3.cross(z,x);
    return [x[0],y[0],z[0],0, x[1],y[1],z[1],0, x[2],y[2],z[2],0, -v3.dot(x,eye),-v3.dot(y,eye),-v3.dot(z,eye),1];
  },
  perspective: (fov,aspect,near,far) => {
    const f=1/Math.tan(fov/2),d=1/(near-far);
    return [f/aspect,0,0,0,0,f,0,0,0,0,(far+near)*d,-1,0,0,2*far*near*d,0];
  },
  normal: m => {
    const a=[m[0],m[1],m[2]],b=[m[4],m[5],m[6]],c=[m[8],m[9],m[10]];
    const bc=v3.cross(b,c),ca=v3.cross(c,a),ab=v3.cross(a,b),d=v3.dot(a,bc);
    return [...bc,...ca,...ab].map(v=>v/d);
  }
};
export const chain = (...ms) => ms.reduce((a,b) => m4.mul(a,b),m4.identity());
export const place = (parent,position,scale=[1,1,1]) => chain(parent,m4.translation(...position),m4.scale(...scale));
export function segmentMatrix(parent,a,b,radius) {
  const y=v3.normalize(v3.sub(b,a));
  const ref=Math.abs(y[2])<.9 ? [0,0,1] : [1,0,0];
  const x=v3.normalize(v3.cross(y,ref)),z=v3.cross(x,y),c=v3.scale(v3.add(a,b),.5),len=v3.length(v3.sub(b,a));
  return m4.mul(parent,[x[0]*radius,x[1]*radius,x[2]*radius,0,y[0]*len,y[1]*len,y[2]*len,0,z[0]*radius,z[1]*radius,z[2]*radius,0,...c,1]);
}
