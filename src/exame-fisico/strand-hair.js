import { m4, clamp } from '../manobras-vestibulares/math.js';
import { shortHair } from './hair-groom.js';

const STEP=1/90;

// The crown, occiput and temples have different curvature. For each link
// find a supporting tangent on the bind surface near its brushed position.
// Only the search is cached. The planes follow the actual posed skin.
function supports({positions:p},roots,weights,guide,stride) {
  const bins=new Map();
  const hash=(x,y,z)=>Math.floor(x*64)+32*Math.floor(y*64)+1024*Math.floor(z*64);
  for(let i=0;i<p.length;i+=3) {
    if (p[i+1]<.63 || Math.abs(p[i])>.078) continue;
    const key=hash(p[i],p[i+1],p[i+2]);
    if (!bins.has(key)) bins.set(key,[]);
    bins.get(key).push(i);
  }
  const offsets=[];
  for(let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) for(let z=-1;z<=1;z++) offsets.push(x+32*y+1024*z);
  const index=new Uint32Array(guide.length/3);
  for(let i=0,r=0;i<guide.length;i+=stride,r+=3) {
    const root=[0,1,2].map(k=>weights[r]*p[roots[r]+k]+weights[r+1]*p[roots[r+1]+k]+weights[r+2]*p[roots[r+2]+k]);
    for(let j=i+3;j<i+stride;j+=3) {
      const x=root[0]+guide[j],y=root[1]+guide[j+1],z=root[2]+guide[j+2];
      const key=hash(x,y,z);
      let nearest=roots[r],d=Infinity;
      for(const delta of offsets) {
        const bin=bins.get(key+delta);
        if(!bin) continue;
        for(let k=0;k<bin.length;k++) {
          const v=bin[k];
          const dd=(x-p[v])**2+(y-p[v+1])**2+(z-p[v+2])**2;
          if(dd<d) {d=dd;nearest=v;}
        }
      }
      index[j/3]=nearest;
    }
  }
  return index;
}

// One chain per strand. The brush describes the stress-free shape in the
// head frame. Positions and velocity history always live in world space.
export function strandHair(body,{gravity=[0,-9.81,0],groom}={}) {
  const segments=8, stride=3*(segments+1);
  const {roots,weights,guide,shades,shadow}=groom ?? shortHair(body,segments);
  const inverse=body.bones.find(b=>b.name==='head').inverse;
  const pos=guide.slice(),last=guide.slice(),goal=guide.slice();
  const contact=supports(body,roots,weights,guide,stride);
  let p,n;
  const links=new Float32Array(pos.length/3), stiffness=links.slice();
  const geometry={positions:pos,segments,shades};
  for(let i=0;i<pos.length;i+=stride) {
    let length=0;
    for(let j=i+3;j<i+stride;j+=3) {
      const span=Math.hypot(guide[j]-guide[j-3],guide[j+1]-guide[j-2],guide[j+2]-guide[j-1]);
      links[j/3]=span;
      length+=span;
    }
    const rigidity=.062+.24*clamp(1-length/.05,0,1);
    links[i/3]=length;
    for(let j=1;j<=segments;j++) stiffness[i/3+j]=rigidity+.51*(1-j/segments)**2;
  }
  let debt=0;
  const [gx,gy,gz]=gravity.map(g=>g*STEP*STEP);
  function step() {
    for(let i=0;i<pos.length;i+=stride) {
      for(let j=i+3;j<i+stride;j+=3) {
        const u=pos[j],v=pos[j+1],w=pos[j+2];
        const k=stiffness[j/3], l=links[j/3];
        const x=u+((u-last[j])*.775+gx)*(1-k)+(goal[j]-u)*k;
        const y=v+((v-last[j+1])*.775+gy)*(1-k)+(goal[j+1]-v)*k;
        const z=w+((w-last[j+2])*.775+gz)*(1-k)+(goal[j+2]-w)*k;
        last[j]=u;last[j+1]=v;last[j+2]=w;
        // Keep each link at its rest length while rotating it clear of
        // the skin. The first samples get less clearance at the hairline.
        const a=pos[j-3],b=pos[j-2],c=pos[j-1];
        // A local bending spring prevents a compressed link from flipping
        // backwards when the end of a lock rests against the scalp.
        const bend=.125;
        let dx=(1-bend)*(x-a)+bend*(goal[j]-goal[j-3]);
        let dy=(1-bend)*(y-b)+bend*(goal[j+1]-goal[j-2]);
        let dz=(1-bend)*(z-c)+bend*(goal[j+2]-goal[j-1]);
        const scale=l/Math.sqrt(Math.max(1e-20,dx*dx+dy*dy+dz*dz));
        dx*=scale;dy*=scale;dz*=scale;
        const q=contact[j/3],nx=n[q],ny=n[q+1],nz=n[q+2];
        const d=nx*dx+ny*dy+nz*dz;
        const min=Math.min(.94*l,Math.min(.0011,(j-i)*.00010)
          +nx*(p[q]-a)+ny*(p[q+1]-b)+nz*(p[q+2]-c));
        if (d<min) {
          const t=Math.sqrt(Math.max(0,l*l-min*min)/Math.max(1e-20,l*l-d*d));
          const radial=min-t*d;
          dx=t*dx+radial*nx;dy=t*dy+radial*ny;dz=t*dz+radial*nz;
        }
        pos[j]=a+dx;pos[j+1]=b+dy;pos[j+2]=c+dz;
      }
    }
  }
  function advance(seconds) {
    debt+=clamp(seconds,0,.1);
    while(debt>=STEP) {step();debt-=STEP;}
    return geometry;
  }
  function pose(skin,head,continuous=false,elapsed=2*STEP) {
    p=skin.positions;n=skin.normals;
    const moving=continuous && geometry.center;
    geometry.center=m4.point(m4.mul(head,inverse),[0,.744,.004]);
    for(let i=0,r=0;i<pos.length;i+=stride,r+=3) {
      const a=roots[r],b=roots[r+1],c=roots[r+2];
      const u=weights[r],v=weights[r+1],w=weights[r+2];
      const travel=Math.min(.032,.56*links[i/3]);
      for(let k=0;k<3;k++) {
        const root=u*p[a+k]+v*p[b+k]+w*p[c+k];
        pos[i+k]=last[i+k]=goal[i+k]=root;
        for(let j=i+3;j<i+stride;j+=3) {
          const target=root+head[k]*guide[j]+head[k+4]*guide[j+1]+head[k+8]*guide[j+2];
          if (moving) {
            // Carry most of a large edit immediately. The free end trails
            // the head, with a bound for discontinuous slider jumps.
            const delta=target-goal[j+k];
            const lag=clamp(delta,-travel,travel)*.32*(j-i)/(stride-3);
            pos[j+k]+=delta-lag;
            last[j+k]+=delta-lag;
          } else pos[j+k]=last[j+k]=target;
          goal[j+k]=target;
        }
      }
    }
    if (!moving) {
      debt=0;
      for(let i=0;i<12;i++) step();
    }
    return advance(continuous?Math.max(STEP,elapsed):2*STEP);
  }
  return {pose,advance,roots,weights,shadow};
}
