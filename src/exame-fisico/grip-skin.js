import { clamp, RAD, smooth, v3 } from '../manobras-vestibulares/math.js';
import { FINGER, fingerChain, fingerTip } from './anatomy.js';
import { moveThumb, thumbMotion } from './extremities.js';

// A wrap touches both sides of the same limb. A height map seen from a
// single direction would project the fingers onto the front of the shin.
// Index the local skin in 3D, then measure the nearby triangles themselves.
const pitch=.019, width=24;
const cell=x=>Math.floor(x/pitch)+width/2;
const bucket=(x,y,z)=>x+width*(y+width*z);

function adjacency({positions,indices}) {
  const head=new Int32Array(positions.length/3).fill(-1), next=new Int32Array(indices.length);
  for(let i=0;i<indices.length;i++) {
    next[i]=head[indices[i]];
    head[indices[i]]=i;
  }
  return {head,next};
}

export class GripSkin {
  constructor(patient) {
    this.links=adjacency(patient);
    this.bins=new Int32Array(width**3);
    this.next=new Int32Array(patient.positions.length/3);
    this.near=[];
  }

  index(patient,center) {
    this.patient=patient;
    this.center=center;
    const {positions:p}=patient;
    const {bins,near,next}=this;
    bins.fill(-1);
    near.length=0;
    for(let i=0;i<p.length;i+=3) {
      const x=cell(p[i]-center[0]),y=cell(p[i+1]-center[1]),z=cell(p[i+2]-center[2]);
      if(x<0||x>=width||y<0||y>=width||z<0||z>=width) continue;
      const key=bucket(x,y,z);
      next[i/3]=bins[key];
      bins[key]=i;
      near.push(i);
    }
  }

  // Return a signed distance and leave the outward normal in the scratch
  // fields. Edges matter around the patella and below the heel.
  sample(x,y,z) {
    const {bins,center,next,patient:{positions:p,normals:n,indices},links}=this;
    const a=cell(x-center[0]),b=cell(y-center[1]),c=cell(z-center[2]);
    let best=pitch*pitch,nearest=-1;
    for(let k=c-1;k<=c+1;k++) for(let j=b-1;j<=b+1;j++) {
      const start=bucket(a-1,j,k);
      for(let key=start;key<=start+2;key++) for(let i=bins[key];i>=0;i=next[i/3]) {
        const d=(p[i]-x)**2+(p[i+1]-y)**2+(p[i+2]-z)**2;
        if(d<best) {best=d;nearest=i;}
      }
    }
    if(nearest<0) return Infinity;
    const i=nearest;
    const dx=x-p[i],dy=y-p[i+1],dz=z-p[i+2];
    let rx=dx,ry=dy,rz=dz;
    for(let f=links.head[i/3];f>=0;f=links.next[f]) {
      const t=f-f%3, j=3*indices[t+(f+1)%3], k=3*indices[t+(f+2)%3];
      const ux=p[j]-p[i],uy=p[j+1]-p[i+1],uz=p[j+2]-p[i+2];
      const vx=p[k]-p[i],vy=p[k+1]-p[i+1],vz=p[k+2]-p[i+2];
      const uu=ux*ux+uy*uy+uz*uz, vv=vx*vx+vy*vy+vz*vz, uv=ux*vx+uy*vy+uz*vz;
      const u=ux*dx+uy*dy+uz*dz,v=vx*dx+vy*dy+vz*dz;
      const det=uu*vv-uv*uv;
      if(det<1e-17)continue;
      let r=(u*vv-v*uv)/det,s=(v*uu-u*uv)/det;
      if(r<0) {r=0;s=clamp(v/vv,0,1);}
      else if(s<0) {s=0;r=clamp(u/uu,0,1);}
      else if(r+s>1) {s=clamp((v-u+uu-uv)/(uu+vv-2*uv),0,1);r=1-s;}
      const d=(dx-r*ux-s*vx)**2+(dy-r*uy-s*vy)**2+(dz-r*uz-s*vz)**2;
      if(d<best) {
        best=d;
        rx=dx-r*ux-s*vx;ry=dy-r*uy-s*vy;rz=dz-r*uz-s*vz;
      }
    }
    this.x=n[i];this.y=n[i+1];this.z=n[i+2];
    return (rx*this.x+ry*this.y+rz*this.z<0?-1:1)*Math.sqrt(best);
  }
}

// The authored wrap fixes the arm and wrist. Make room for the bones
// before compressing either skin, preserving the individual IP bends.
export function fitGrip(field,patient,limb,contact) {
  const {wrist,thumb,digits}=limb, {side}=contact;
  field.index(patient,wrist.slice(12,15));
  for (const [i,angles] of digits.entries()) {
    const [a,b]=FINGER.rays[i].lengths;
    for (let step=0;step<6;step++) {
      const [,pip,dip]=fingerChain(limb,side,limb.grip,i).joints;
      const depth=Math.max(.0045-field.sample(...pip.slice(12,15)),
        .0045-field.sample(...dip.slice(12,15)),.0025-field.sample(...fingerTip(dip,i)));
      if (depth<=.0001 || angles[0]<=0) break;
      angles[0]=Math.max(0,angles[0]-Math.min(9,depth/((a+b)*RAD)));
    }
  }
  // A prescribed thumb contact is already anchored by the protocol.
  if (contact.supportSurface==='thumb') return;
  const motion=thumbMotion(thumb,wrist,side);
  let opp=0,open=0,axes=motion.axes;
  for (let step=0;step<4;step++) {
    const depth=.005-field.sample(...limb.thumb.knuckle);
    if (depth<=.0001) break;
    // On opposite sides of a limb the same opposition can either lift
    // or bury the IP. Project both saddle rotations onto the skin normal.
    const normal=[field.x,field.y,field.z];
    const arm=v3.sub(limb.thumb.knuckle,thumb.saddle);
    const rate=axis=>v3.dot(normal,v3.cross(axis,arm));
    const a=rate(axes.opp), b=rate(axes.open);
    const gain=Math.min(depth/(.010**2+a*a+b*b),.17/Math.hypot(a,b))/RAD;
    opp+=gain*a;
    open+=gain*b;
    const moved=moveThumb(thumb,motion,{opp,open});
    limb.thumb=moved.thumb;
    axes=moved.axes;
  }
}

// Pressure is a visual tissue displacement, in metres. The thumb bears
// the local load in Noble. Traction loads the hooked digits; a posterior
// drawer loads the heels of the hands. Do not imply ligament laxity.
function loadAt(id,progress,contact,part,effort) {
  if(!contact.established) return 0;
  if(id==='noble' && contact.supportSurface==='thumb') return part===1?smooth(Math.min(1,progress)):.15;
  if(id==='gaveta-anterior') return part>=2?effort:.2;
  if(id==='gaveta-posterior') return part<2?effort:.2;
  return contact.role==='support'?.35:effort;
}

export function closeGrip(field,patient,world,{hand,contact,wrapped},skeleton,effort) {
  const {vertices,parts}=hand, {maneuverId:id,progress}=skeleton;
  const {positions:p,normals:n}=patient;
  const pads=Array.from({length:6},()=>({gap:Infinity}));
  field.index(patient,wrapped.wrist.slice(12,15));
  for(let j=0;j<vertices.length;j++) {
    const i=vertices[j], pad=pads[parts[j]];
    const gap=field.sample(world[i],world[i+1],world[i+2]);
    if(gap<pad.gap) {
      pad.gap=gap;
      pad.point=[world[i]-gap*field.x,world[i+1]-gap*field.y,world[i+2]-gap*field.z];
      pad.axis=[field.x,field.y,field.z];
    }
  }
  const active=[];
  pads.forEach((pad,part)=>{
    if(pad.gap>=.011)return;
    const load=loadAt(id,progress,contact,part,effort);
    const engagement=smooth(clamp((.011-pad.gap)/.005,0,1));
    pad.depth=engagement*clamp(.0006+.0025*load-.42*Math.min(0,pad.gap),0,.004);
    pad.travel=engagement*clamp(.00035-pad.depth-pad.gap,-.008,.006);
    pad.radius=part===0?.036:part===1?.021:.018;
    active.push(pad);
  });
  // Share load between the two skins. Take the largest local indentation
  // where pads overlap, never the sum of all finger displacements.
  for(const i of field.near) {
    let depth=0;
    for(const {point:q,radius,depth:d} of active) {
      const r2=((p[i]-q[0])**2+(p[i+1]-q[1])**2+(p[i+2]-q[2])**2)/(radius*radius);
      if(r2<1)depth=Math.max(depth,d*smooth(1-r2));
    }
    if(depth>0)for(let k=0;k<3;k++)p[i+k]-=depth*n[i+k];
  }
  for(let j=0;j<vertices.length;j++) {
    const i=vertices[j];
    // A web is shared by neighbouring fingers. Blend their displacements
    // continuously even where the dominant skin weight switches bones.
    let x=0,y=0,z=0,sum=0;
    for(const pad of active) {
      const q=pad.point,r=pad.radius+.012;
      const d2=((world[i]-q[0])**2+(world[i+1]-q[1])**2+(world[i+2]-q[2])**2)/(r*r);
      if(d2>=1)continue;
      // Transfer pressure on the bearing side of the pad. Translating
      // the whole finger toward the limb can expose the distal joint.
      const depth=(world[i]-q[0])*pad.axis[0]+(world[i+1]-q[1])*pad.axis[1]+
        (world[i+2]-q[2])*pad.axis[2]-pad.gap;
      const fade=pad.travel<0?1-smooth(clamp((depth-.002)/.011,0,1)):1;
      const w=smooth(1-d2),d=w*pad.travel*fade;
      sum+=w;
      x+=pad.axis[0]*d;y+=pad.axis[1]*d;z+=pad.axis[2]*d;
    }
    const div=Math.max(1,sum);
    world[i]+=x/div;world[i+1]+=y/div;world[i+2]+=z/div;
    // Coarser palm triangles span more of the curved ankle than fingertip triangles.
    const clearance=parts[j]===0?.00215:.0008;
    for(let pass=0;pass<2;pass++) {
      const gap=field.sample(world[i],world[i+1],world[i+2]);
      if(gap>=clearance)break;
      const push=Math.min(.009,clearance+.00005-gap);
      world[i]+=push*field.x;world[i+1]+=push*field.y;world[i+2]+=push*field.z;
    }
  }
}
