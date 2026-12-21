import { clamp, smooth } from '../manobras-vestibulares/math.js';
import { ANATOMY, FINGER } from './anatomy.js';

const ramp = (a,b,v) => smooth(clamp((v-a)/(b-a),0,1));
const bell = (v,r) => Math.exp(-((v/r)**2));
const wristY = ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm;

// Trace the extensor from the carpus over the MCP. Three surface stations
// measure stretch around the bend, independent of wrist and camera motion.
function extensor({socket:[x,y,z]},index) {
  const length=-y;
  const stations=[.026,length-.009,length+.012].map(t=>({t,error:Infinity}));
  const route=t=>x*(.32+.68*clamp(t/length,0,1));
  function sample(i,u,t,h) {
    for (const s of stations) {
      const error=(t-s.t)**2+(u-route(s.t))**2+(h-z+.009)**2;
      if (error<s.error) {s.error=error;s.i=i;}
    }
  }
  function span(p) {
    const distance=(a,b)=>Math.hypot(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2]);
    const [a,b,c]=stations;
    return distance(a.i,b.i)+distance(b.i,c.i);
  }
  return {x,length,z,route,sample,span,index,gain:1};
}

// Millimetre relief on the rest surface. Each phalanx keeps its own
// crease and dorsal cap as it moves near the palm or another finger.
function profile(i,x,t,z,rays,owner) {
  let lift=0, tendon=0, driver;
  for (const ray of rays) {
    const {index,length}=ray, u=x-ray.x, d=t-length;
    const back=ramp(.003,-.005,z-ray.z);
    if (d<.023 && back>.5) ray.sample(i,x,t,z);
    const line=bell(x-ray.route(t),.0052-.0014*t/length);
    const strength=back*line*ramp(.004+index*.004,.049+index*.005,t)*ramp(.006,-.014,d);
    if (strength>tendon) {tendon=strength;driver=ray;}
    if (Math.abs(u)>.023) continue;
    const head=bell(u,index===3?.008:.0095)*bell(d-.002,.011);
    const rim=bell(Math.abs(u)-.010,.005)*bell(d+.002,.012);
    lift+=back*((2.35-.16*index)*head-.43*rim);
    if (owner!==index) continue;
    const [a,b]=FINGER.rays[index].lengths;
    const pip=d-a,dip=pip-b;
    const hood=bell(u,.007);
    lift+=back*hood*(1.38*bell(pip,.006)+.92*bell(dip+.001,.005)*ramp(.004,0,dip));
    const crease=bell(pip-.0005,.0025)+.75*bell(dip,.0023);
    lift-=.68*ramp(.002,.006,z-ray.z)*hood*crease;
  }
  // Cushion the two borders around a hollow centre and taper into the
  // distal transverse fold. Exclude the mobile thumb and the fingertips.
  const palm=ramp(.004,.016,z)*ramp(.004,.029,t)*ramp(.101,.079,t)*ramp(.045,.033,Math.abs(x));
  const thenar=bell(x-.029+.29*t,.016)*bell(t-.040,.029);
  const heel=bell(x+.025,.013)*bell(t-.050,.036);
  const hollow=bell(x,.020)*bell(t-.064,.026);
  const fold=bell(t-.078-.18*x,.004);
  lift+=palm*(2.6*thenar+1.9*heel-2.3*hollow-1.3*fold);
  if (Math.abs(lift)+tendon<.015) return;
  return {i,lift,tendon,driver,edges:[],dx:0,dy:0,dz:0};
}

export function handRelief({positions,indices,bones,joints}) {
  const hands=[FINGER.rays.map(extensor),FINGER.rays.map(extensor)];
  const part=bones.map(({name})=>/^(wrist|metacarpal\d)\./.test(name)?-1:
    name.startsWith('finger')?Number(name[6]):-2);
  const chart=new Map();
  for (let i=0,v=0;i<positions.length;i+=3,v++) {
    const owner=part[joints[4*v]];
    if (owner===-2) continue;
    const x=Math.abs(positions[i])-ANATOMY.shoulderWidth/2, t=wristY-positions[i+1];
    if (t<0 || t>.165) continue;
    const entry=profile(i,x,t,positions[i+2],hands[Number(positions[i]>0)],owner);
    if (entry) chart.set(v,entry);
  }
  // Keep just the oriented triangle fans of the affected vertices.
  for (let k=0;k<indices.length;k++) {
    const entry=chart.get(indices[k]);
    if (!entry) continue;
    const start=k-k%3;
    entry.edges.push(3*indices[start+(k+1)%3],3*indices[start+(k+2)%3]);
  }
  const samples=Array.from(chart.values()), rays=hands.flat();
  for (const ray of rays) ray.rest=ray.span(positions);
  return p=>{
    for (const ray of rays) {
      const strain=ray.span(p)/ray.rest-1;
      ray.gain=.62+.65*ramp(-.015,.07,strain);
    }
    // Use the posed normal and finish all samples before moving the skin.
    for (const s of samples) {
      const {i,edges,lift,tendon,driver}=s;
      let x=0,y=0,z=0;
      for (let j=0;j<edges.length;j+=2) {
        const a=edges[j],b=edges[j+1];
        const u=p[a]-p[i],v=p[a+1]-p[i+1],w=p[a+2]-p[i+2];
        const r=p[b]-p[i],t=p[b+1]-p[i+1],h=p[b+2]-p[i+2];
        x+=v*h-w*t; y+=w*r-u*h; z+=u*t-v*r;
      }
      const offset=.001*(lift+tendon*(driver?.gain??0))/(Math.sqrt(x*x+y*y+z*z)||1);
      s.dx=offset*x; s.dy=offset*y; s.dz=offset*z;
    }
    for (const {i,dx,dy,dz} of samples) {
      p[i]+=dx;p[i+1]+=dy;p[i+2]+=dz;
    }
  };
}
