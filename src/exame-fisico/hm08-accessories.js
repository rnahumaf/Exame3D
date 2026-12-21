import { bodyFrames } from './surface.js';
import { HEAD_BIND } from './head.js';
import { eyeOffset } from './appearance.js';
import { preserveVolume, updateNormals } from './skinning.js';
import { clamp, smooth, m4 } from '../manobras-vestibulares/math.js';

const ramp=(a,b,x)=>smooth(clamp((x-a)/(b-a),0,1));

// The original last was narrower and shorter than the complete hm08 foot.
// Fit the upper, laces and sole together in ankle coordinates.
function fitShoe(p,v) {
  const side=Math.sign(p[v]), x=side*p[v]-.093, y=p[v+1]+.767, z=p[v+2];
  const toe=ramp(.024,.142,z), upper=ramp(-.069,-.041,y);
  p[v]=side*(.097+.003*toe+x*(1.15+.018*toe));
  p[v+1]+=-.005-.008*toe*(1-upper)+.006*upper+.020*toe*upper+
    (.006-.015*ramp(.012,-.04,z))*ramp(-.024,.017,y);
  p[v+2]=z*(z>0?1.167:1.37)-.005*upper*ramp(-.012,-.039,z);
}

// Only the accessories use the old bind. Never skin a second body or
// carry over the demonstration clothes when dressing the inspection mesh.
export function accessories(source) {
  const parts={shoes:[],eyes:[]}, ids=new Map(), vertices=[];
  const {positions:p,indices,names,materials,bones}=source;
  for (let j=0;j<indices.length;j+=3) {
    const a=indices[j],name=names[materials[a]];
    const part=name.startsWith('shoe_')?'shoes':name;
    if (!Object.hasOwn(parts,part)) continue;
    for (let k=j;k<j+3;k++) {
      const i=indices[k];
      if (!ids.has(i)) {
        ids.set(i,vertices.length);
        vertices.push(i);
      }
      parts[part].push(ids.get(i));
    }
  }
  const bind=new Float32Array(vertices.length*3), joints=new Uint8Array(vertices.length*4), weights=joints.slice();
  for (const [i,index] of vertices.entries()) {
    const v=i*3, material=names[materials[index]];
    bind.set(p.subarray(index*3,index*3+3),v);
    joints.set(source.joints.subarray(index*4,index*4+4),i*4);
    weights.set(source.weights.subarray(index*4,index*4+4),i*4);
    if (material.startsWith('shoe_')) fitShoe(bind,v);
    if (material==='eyes') {
      const side=Math.sign(bind[v]), pivot=HEAD_BIND[side<0?'eye.R':'eye.L'];
      const offset=eyeOffset(pivot), center=[side*.030,.7232,.0704];
      for (let k=0;k<3;k++) bind[v+k]=center[k]+.83*(bind[v+k]-pivot[k]-offset[k]);
    }
  }
  const faces=Object.fromEntries(Object.entries(parts).map(([key,val])=>[key,Uint16Array.from(val)]));
  const geometry={positions:bind.slice(),normals:bind.slice(),indices:Uint16Array.from(Object.values(parts).flat())};
  function pose(...args) {
    const frames=bodyFrames(...args);
    const transforms=bones.map(b=>m4.mul(frames[b.name],b.inverse));
    preserveVolume({joints,weights},transforms,bind,geometry.positions);
    updateNormals(geometry);
    return geometry;
  }
  // Each shoe is rigid at the heel. Lift its whole shell by the same
  // amount used for the wearer's foot, including the laces and sole.
  const shoeVertices=[...new Set(faces.shoes)];
  function support({center,size}) {
    const p=geometry.positions,lift=[0,0],top=center[1]+size[1]/2+.0006;
    for(const i of shoeVertices) {
      const v=i*3,side=Number(bind[v]>0);
      const edge=Math.max(Math.abs(p[v]-center[0])-size[0]/2,
        Math.abs(p[v+2]-center[2])-size[2]/2);
      if(edge<.035 && p[v+1]>top-.13) {
        lift[side]=Math.max(lift[side],(top-p[v+1])*(1-ramp(0,.035,edge)));
      }
    }
    for(const i of shoeVertices) p[i*3+1]+=lift[Number(bind[i*3]>0)];
    return lift;
  }
  return {faces,pose,support,bind};
}
