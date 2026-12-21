// Surface collision for a frozen exam frame. The inspection rig can already
// be touching another body. Test inward crossings, not whether the two skins
// intersect somewhere in the original frame.
import { supportContact } from './contact-sweep.js';

const pitch=.022;
const cell=x=>Math.floor(x/pitch);
const key=(x,y,z)=>x+512*(y+512*z);
const moving=(a,b,i)=>a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2];

function side(p,i,q,a,b,c) {
  const x=q[b]-q[a],y=q[b+1]-q[a+1],z=q[b+2]-q[a+2];
  const u=q[c]-q[a],v=q[c+1]-q[a+1],w=q[c+2]-q[a+2];
  return (p[i]-q[a])*(y*w-z*v)+(p[i+1]-q[a+1])*(z*u-x*w)+(p[i+2]-q[a+2])*(x*v-y*u);
}

// Intersect the vertex path with the face in relative motion. Check the
// barycentric coordinates at the crossing, including both moving endpoints.
function enters(p,i,q,a,b,c) {
  const start=side(p.from,i,q.from,a,b,c);
  if(start<0)return false;
  const finish=side(p.to,i,q.to,a,b,c);
  if(finish>=0)return false;
  const t=start/(start-finish),s=1-t;
  const dx=s*(p.from[i]-q.from[a])+t*(p.to[i]-q.to[a]);
  const dy=s*(p.from[i+1]-q.from[a+1])+t*(p.to[i+1]-q.to[a+1]);
  const dz=s*(p.from[i+2]-q.from[a+2])+t*(p.to[i+2]-q.to[a+2]);
  const ux=s*(q.from[b]-q.from[a])+t*(q.to[b]-q.to[a]);
  const uy=s*(q.from[b+1]-q.from[a+1])+t*(q.to[b+1]-q.to[a+1]);
  const uz=s*(q.from[b+2]-q.from[a+2])+t*(q.to[b+2]-q.to[a+2]);
  const vx=s*(q.from[c]-q.from[a])+t*(q.to[c]-q.to[a]);
  const vy=s*(q.from[c+1]-q.from[a+1])+t*(q.to[c+1]-q.to[a+1]);
  const vz=s*(q.from[c+2]-q.from[a+2])+t*(q.to[c+2]-q.to[a+2]);
  const uu=ux*ux+uy*uy+uz*uz,vv=vx*vx+vy*vy+vz*vz,uv=ux*vx+uy*vy+uz*vz;
  const du=dx*ux+dy*uy+dz*uz,dv=dx*vx+dy*vy+dz*vz;
  const det=uu*vv-uv*uv,u=du*vv-dv*uv,v=dv*uu-du*uv;
  return det>1e-22 && u>=0 && v>=0 && u+v<=det;
}

function surface(g,fixed) {
  // Use the same closed parent cage as the motion renderer. Its vertices
  // index the live, subdivided skin, including each phalanx.
  const faces=g.motionIndices??g.indices,to=g.positions;
  const points=Uint32Array.from(new Set(faces),i=>3*i);
  return {faces,points,to,from:fixed?to:to.slice(),normals:g.normals,fixed};
}

function indexPoints(body) {
  const {from:p,to:q}=body,bins=new Map();
  for(const i of body.points) {
    const ax=cell(Math.min(p[i],q[i])),bx=cell(Math.max(p[i],q[i]));
    const ay=cell(Math.min(p[i+1],q[i+1])),by=cell(Math.max(p[i+1],q[i+1]));
    const az=cell(Math.min(p[i+2],q[i+2])),bz=cell(Math.max(p[i+2],q[i+2]));
    for(let x=ax;x<=bx;x++)for(let y=ay;y<=by;y++)for(let z=az;z<=bz;z++){
      const id=key(x,y,z);
      const list=bins.get(id);
      if(list)list.push(i);else bins.set(id,[i]);
    }
  }
  body.bins=bins;
}

function touches(vertices,faces) {
  const {bins,normals:n}=vertices,{faces:idx,from:p,to:q,normals:m}=faces;
  const lo=(a,b,c)=>cell(Math.min(p[a],p[b],p[c],q[a],q[b],q[c]));
  const hi=(a,b,c)=>cell(Math.max(p[a],p[b],p[c],q[a],q[b],q[c]));
  for(let j=0;j<idx.length;j+=3) {
    const a=3*idx[j],b=3*idx[j+1],c=3*idx[j+2];
    const changed=!faces.fixed&&(moving(p,q,a)||moving(p,q,b)||moving(p,q,c));
    if(vertices.fixed&&!changed)continue;
    const ax=lo(a,b,c),bx=hi(a,b,c),ay=lo(a+1,b+1,c+1),by=hi(a+1,b+1,c+1);
    const az=lo(a+2,b+2,c+2),bz=hi(a+2,b+2,c+2);
    for(let x=ax;x<=bx;x++)for(let y=ay;y<=by;y++)for(let z=az;z<=bz;z++) {
      const list=bins.get(key(x,y,z));
      if(!list)continue;
      for(const i of list) {
        if(vertices===faces && (i===a||i===b||i===c))continue;
        if(!changed&&!moving(vertices.from,vertices.to,i))continue;
        if(n[i]*m[a]+n[i+1]*m[a+1]+n[i+2]*m[a+2]>=0)continue;
        if(enters(vertices,i,faces,a,b,c))return true;
      }
    }
  }
  return false;
}

export function skinSweep(body,other,supports) {
  const active=surface(body,false),fixed=other&&surface(other,true);
  if(fixed)indexPoints(fixed);
  return ()=>{
    if(supportContact(active.from,active.to,supports))return true;
    indexPoints(active);
    if(fixed && (touches(fixed,active)||touches(active,fixed)))return true;
    if(touches(active,active))return true;
    active.from.set(active.to);
    return false;
  };
}
