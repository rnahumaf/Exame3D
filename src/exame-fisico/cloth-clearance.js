// Bound the thickness between opposing patches of moving skin. Along an
// outward normal n, the sphere centred at p+r*n also touches another skin
// point q when r=|q-p|²/(2 n·(q-p)). Cache this clearance for each pose.
const cell=.04;
// Direct addressing for a 2.56 m tile. Coordinates outside it hash to
// additional candidates only. Distances below are always in world space.
const hash=(x,y,z)=>(x&63)|((y&63)<<6)|((z&63)<<12);

export function clothClearance(body,patterns) {
  const samples=new Set(patterns.flatMap(p=>p.samples.map(s=>s.skin)));
  const ids=Uint32Array.from(samples);
  const size=body.positions.length/3;
  const radii=new Float32Array(size),next=new Int32Array(size);
  const bins=new Int32Array(64**3), directions=contactNormals(body,ids);
  // Tight boxes around occupied cells skip whole rows of skin that
  // cannot intersect the current sphere. Keep the lists in original order.
  const bounds=new Float32Array(size*6), heads=new Int32Array(size);
  const inner=Uint8Array.from({length:size},(_,i)=>body.positions[3*i+1]>-.04 && Math.abs(body.positions[3*i])<.15);
  const torso=inner.map((v,i)=>v && Math.abs(body.positions[3*i])<.115);
  const trunk=new Uint8Array(size);
  return ({positions:p,normals:n},other)=>{
    bins.fill(-1);
    let count=0;
    for(let i=0;i<size;i++) {
      const v=i*3;
      const x=p[v],y=p[v+1],z=p[v+2];
      const key=hash(Math.floor(x/cell),Math.floor(y/cell),Math.floor(z/cell));
      let id=bins[key];
      if(id<0) {
        id=bins[key]=count++;
        const k=id*6;
        bounds[k]=bounds[k+3]=x;
        bounds[k+1]=bounds[k+4]=y;
        bounds[k+2]=bounds[k+5]=z;
        heads[id]=-1;
        trunk[id]=inner[i];
      } else {
        const k=id*6;
        trunk[id]&=inner[i];
        bounds[k]=Math.min(bounds[k],x);bounds[k+3]=Math.max(bounds[k+3],x);
        bounds[k+1]=Math.min(bounds[k+1],y);bounds[k+4]=Math.max(bounds[k+4],y);
        bounds[k+2]=Math.min(bounds[k+2],z);bounds[k+5]=Math.max(bounds[k+5],z);
      }
      next[i]=heads[id];
      heads[id]=i;
    }
    for(let q=0;q<ids.length;q++) {
      const i=ids[q];
      const a=3*i;
      let r=cell;
      const x=p[a], y=p[a+1],z=p[a+2],nx=n[a],ny=n[a+1],nz=n[a+2];
      const mx=x/cell+nx,my=y/cell+ny,mz=z/cell+nz;
      const cx=Math.floor(mx),cy=Math.floor(my),cz=Math.floor(mz);
      const lower=body.positions[a+1]<-.04, central=torso[i];
      for(let u=cx-1;u<=cx+1;u++)for(let v=cy-1;v<=cy+1;v++)for(let w=cz-1;w<=cz+1;w++) {
        const id=bins[hash(u,v,w)];
        if(id<0 || (central && trunk[id]))continue;
        const k=6*id;
        const sx=x+r*nx,sy=y+r*ny,sz=z+r*nz;
        const du=Math.max(0,bounds[k]-sx,sx-bounds[k+3]);
        const dv=Math.max(0,bounds[k+1]-sy,sy-bounds[k+4]);
        const dw=Math.max(0,bounds[k+2]-sz,sz-bounds[k+5]);
        if(du*du+dv*dv+dw*dw>r*r*1.0001)continue;
        for(let j=heads[id];j>=0;j=next[j]) {
          const b=j*3;
          const dx=p[b]-x,dy=p[b+1]-y,dz=p[b+2]-z;
          const h=dx*nx+dy*ny+dz*nz;
          const d=dx*dx+dy*dy+dz*dz;
          if (h*h<=.05*d || d>=2*r*h || h>=2*r) continue;
          // Span shallow grooves in the trunk. A nearby opposing limb
          // still limits the available room even on the waistband.
          if (!(central && inner[j]) && (lower || nx*n[b]+ny*n[b+1]+nz*n[b+2]<.32)) r=d/(2*h);
        }
      }
      radii[i]=r;
    }
    // The opposite actor can press against a sleeve, a shoulder or the
    // leg. Reserve the space between both bodies before fairing the cloth.
    if(other) {
      bins.fill(-1);
      let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
      for(let i=0;i<other.length;i+=3) {
        const x=other[i],y=other[i+1],z=other[i+2];
        x0=Math.min(x0,x);x1=Math.max(x1,x);
        y0=Math.min(y0,y);y1=Math.max(y1,y);
        z0=Math.min(z0,z);z1=Math.max(z1,z);
        const key=hash(Math.floor(x/cell),Math.floor(y/cell),Math.floor(z/cell));
        next[i/3]=bins[key];
        bins[key]=i;
      }
      for(let q=0;q<ids.length;q++) {
        const i=ids[q];
        const a=3*i,x=p[a],y=p[a+1],z=p[a+2];
        const r=radii[i];
        if(x+r<x0 || x-r>x1 || y+r<y0 || y-r>y1 || z+r<z0 || z-r>z1)continue;
        const cx=Math.floor(x/cell),cy=Math.floor(y/cell),cz=Math.floor(z/cell);
        let d=cell*cell;
        for(let u=cx-1;u<=cx+1;u++)for(let v=cy-1;v<=cy+1;v++)for(let w=cz-1;w<=cz+1;w++) {
          for(let b=bins[hash(u,v,w)];b>=0;b=next[b/3]){
            const dist=(other[b]-x)**2+(other[b+1]-y)**2+(other[b+2]-z)**2;
            if(dist<d)d=dist;
          }
        }
        radii[i]=Math.min(radii[i],Math.sqrt(d));
      }
    }
    return {radii,normals:directions({positions:p,normals:n},radii)};
  };
}

// Area-weighted render normals can point into the opposite face of a
// sharply folded joint. Find an outward direction shared by its incident
// triangles, without changing the skin or its shading normals.
function contactNormals(body,ids) {
  const around=Array.from({length:body.positions.length/3},()=>null);
  const normals=new Float32Array(body.normals.length);
  for (const i of ids) around[i]=[];
  for(let j=0;j<body.indices.length;j+=3) for(let k=0;k<3;k++) {
    const i=body.indices[j+k];
    if(around[i])around[i].push(3*body.indices[j+(k+1)%3],3*body.indices[j+(k+2)%3]);
  }
  const buffer=normals.slice();
  // Extra passes only in dense patches where several rings are closer
  // than the clearance between the garment and the body.
  const dense=ids.filter(i=>{
    const v=3*i,p=body.positions;
    return Math.abs(p[v])<.069 && p[v+1]>-.018 && p[v+1]<.172 && Math.abs(p[v+2])>.05;
  });
  return ({positions:p,normals:n},space)=>{
    // A cloth panel spans small relief (navel, tendons) without tracing
    // each surface normal. Keep the two walls of a tight fold separate.
    normals.set(n);
    for(let step=0;step<28;step++) {
      const patch=step<6?ids:dense;
      if(step<6) buffer.set(normals);
      else for(let j=0;j<patch.length;j++) {
        const a=3*patch[j];
        buffer[a]=normals[a];buffer[a+1]=normals[a+1];buffer[a+2]=normals[a+2];
      }
      for(let j=0;j<patch.length;j++) {
        const i=patch[j];
        if (space[i]<.013)continue;
        const ring=around[i],a=3*i;
        let x=0,y=0,z=0;
        for (let k=0;k<ring.length;k+=2) {
          const b=ring[k];
          x+=buffer[b];y+=buffer[b+1];z+=buffer[b+2];
        }
        const weight=ring.length*.22;
        x+=weight*buffer[a];y+=weight*buffer[a+1];z+=weight*buffer[a+2];
        const d=Math.sqrt(x*x+y*y+z*z);
        if (d>1e-5) {normals[a]=x/d;normals[a+1]=y/d;normals[a+2]=z/d;}
      }
    }
    for(let j=0;j<ids.length;j++) {
      const i=ids[j];
      if (space[i]>.012) continue;
      const a=3*i;
      const ring=around[i],x=p[a],y=p[a+1],z=p[a+2];
      let nx=n[a],ny=n[a+1],nz=n[a+2];
      for(let pass=0;pass<9;pass++) {
        let touched=false;
        for(let k=0;k<ring.length;k+=2) {
          const b=ring[k],c=ring[k+1];
          const u=p[b]-x,v=p[b+1]-y,w=p[b+2]-z,l=p[c]-x,m=p[c+1]-y,o=p[c+2]-z;
          const dx=v*o-w*m,dy=w*l-u*o,dz=u*m-v*l;
          const len=Math.sqrt(dx*dx+dy*dy+dz*dz);
          if (len<1e-10) continue;
          const push=.055-(nx*dx+ny*dy+nz*dz)/len;
          if(push<=0)continue;
          nx+=dx*push/len;ny+=dy*push/len;nz+=dz*push/len;
          touched=true;
        }
        if (!touched)break;
      }
      const r=Math.max(.1,Math.sqrt(nx*nx+ny*ny+nz*nz));
      normals[a]=nx/r;normals[a+1]=ny/r;normals[a+2]=nz/r;
    }
    return normals;
  };
}
