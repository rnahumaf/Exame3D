// Strict, non-coplanar penetration. Neighbouring triangles share a vertex
// by construction. Touching a surface at the end of an edge is permitted.
function pierces(p,a,b,c,d,e) {
  const ux=p[b]-p[a], uy=p[b+1]-p[a+1], uz=p[b+2]-p[a+2];
  const vx=p[c]-p[a], vy=p[c+1]-p[a+1], vz=p[c+2]-p[a+2];
  const nx=uy*vz-uz*vy, ny=uz*vx-ux*vz, nz=ux*vy-uy*vx;
  const x=p[d]-p[a], y=p[d+1]-p[a+1], z=p[d+2]-p[a+2];
  const dx=p[e]-p[d], dy=p[e+1]-p[d+1], dz=p[e+2]-p[d+2];
  const t=x*nx+y*ny+z*nz, det=-(dx*nx+dy*ny+dz*nz);
  if (det>0 ? t<=0 || t>=det : t>=0 || t<=det) return false;
  const qx=y*dz-z*dy, qy=z*dx-x*dz, qz=x*dy-y*dx;
  const s=(vx*qx+vy*qy+vz*qz)/det;
  if (s<0 || s>1) return false;
  const r=-(ux*qx+uy*qy+uz*qz)/det;
  return r>=0 && r+s<=1;
}

function cross(p,ids,i,j) {
  const a=ids[i],b=ids[i+1],c=ids[i+2],d=ids[j],e=ids[j+1],f=ids[j+2];
  if (a===d || a===e || a===f || b===d || b===e || b===f || c===d || c===e || c===f) return false;
  return pierces(p,a,b,c,d,e) || pierces(p,a,b,c,e,f) || pierces(p,a,b,c,f,d)
    || pierces(p,d,e,f,a,b) || pierces(p,d,e,f,b,c) || pierces(p,d,e,f,c,a);
}

// Build a spatial hierarchy once in bind space. Refit bounds bottom-up after
// skinning, reusing the same arrays. Leaves are the original ordered panels.
export function penetrationCheck({positions,indices,quads}) {
  const count=quads.length/4;
  const ids=Uint32Array.from(indices,i=>3*i);
  const panels=Uint32Array.from({length:count},(_,i)=>i);
  const centers=new Float32Array(count*3);
  for (let i=0;i<quads.length;i++) {
    for (let j=0;j<3;j++) centers[3*(i>>2)+j]+=.25*positions[3*quads[i]+j];
  }
  const right=new Int32Array(2*count-1), bounds=new Float32Array(right.length*6);
  const moved=new Uint8Array(right.length), previous=new Float32Array(positions.length);
  let cursor=0;
  function changed(p,i) {
    return previous[i]!==p[i] || previous[i+1]!==p[i+1] || previous[i+2]!==p[i+2];
  }
  function branch(start,end) {
    const n=cursor++;
    if (end-start===1) {right[n]=~panels[start];return n;}
    let dimension=0,extent=-1;
    for (let k=0;k<3;k++) {
      let min=Infinity,max=-Infinity;
      for (let j=start;j<end;j++) {
        const c=centers[3*panels[j]+k];
        min=Math.min(min,c);max=Math.max(max,c);
      }
      if (max-min>extent) {extent=max-min;dimension=k;}
    }
    const mid=(start+end)>>1;
    panels.subarray(start,end).sort((a,b)=>centers[3*a+dimension]-centers[3*b+dimension]);
    branch(start,mid);
    right[n]=branch(mid,end);
    return n;
  }
  branch(0,count);
  function refit(p) {
    for (let n=right.length-1;n>=0;n--) {
      const i=6*n, r=right[n];
      if (r<0) {
        const v=6*(~r), a=ids[v],b=ids[v+1],c=ids[v+2],d=ids[v+5];
        moved[n]=changed(p,a)||changed(p,b)||changed(p,c)||changed(p,d);
        for (let k=0;k<3;k++) {
          bounds[i+k]=Math.min(p[a+k],p[b+k],p[c+k],p[d+k]);
          bounds[i+3+k]=Math.max(p[a+k],p[b+k],p[c+k],p[d+k]);
        }
      } else {
        moved[n]=moved[n+1] | moved[r];
        for (let k=0;k<3;k++) {
          bounds[i+k]=Math.min(bounds[i+6+k],bounds[6*r+k]);
          bounds[i+3+k]=Math.max(bounds[i+9+k],bounds[6*r+3+k]);
        }
      }
    }
  }
  function overlap(p,i,j) {
    if (!(moved[i] | moved[j])) return false;
    const a=i*6,b=j*6;
    if (bounds[a]>bounds[b+3] || bounds[b]>bounds[a+3]
      || bounds[a+1]>bounds[b+4] || bounds[b+1]>bounds[a+4]
      || bounds[a+2]>bounds[b+5] || bounds[b+2]>bounds[a+5]) return false;
    const l=right[i],r=right[j];
    if (l<0 && r<0) {
      const u=(~l)*6,v=(~r)*6;
      return cross(p,ids,u,v)||cross(p,ids,u+3,v)||cross(p,ids,u,v+3)||cross(p,ids,u+3,v+3);
    }
    if (l>=0 && (r<0 || l-i>r-j)) return overlap(p,i+1,j)||overlap(p,l,j);
    return overlap(p,i,j+1)||overlap(p,i,r);
  }
  return p=>{
    refit(p);
    for (let i=0;i<right.length;i++) if (moved[i] && right[i]>0 && overlap(p,i+1,right[i])) return true;
    previous.set(p);
    return false;
  };
}
