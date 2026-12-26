import { clamp, smooth } from '../manobras-vestibulares/math.js';
import { clothClearance } from './cloth-clearance.js';
import { fabric, STEP } from './fabric.js';
import { cutPattern } from './garment-pattern.js';
import { updateNormals } from './skinning.js';

function garment(body,name,lining,tight,pattern,outer) {
  const {nodes,samples,quads,neighbors,indices}=pattern;
  const target=new Float32Array(3*nodes.length), old=target.slice();
  const free=Float32Array.from(nodes,n=>n.free*(tight?.45:1));
  const positions=new Float32Array(samples.length*3), scratch=positions.slice();
  const geometry={positions,normals:positions.slice(),indices};
  const offsets=Float32Array.from(nodes,n=>tight?n.ease*.55:n.ease);
  const anchors=Uint32Array.from(nodes,n=>3*n.skin);
  const travel=Float64Array.from(free,w=>.002+.036*w);
  const follow=Float64Array.from(free,w=>1-(.12+.84*w));
  const standOff=Float64Array.from(offsets,d=>Math.min(d,.0045));
  const covered=outer && Uint8Array.from(samples,s=>Number(outer.fine.has(s.skin)));
  const hem=lining && Int32Array.from(samples,s=>lining.pattern.fine.get(s.skin)??-1);
  const skinIndex=Uint32Array.from(samples,s=>s.skin);
  const smoothing=Float64Array.from(samples,s=>s.rim?.6:.43);
  const rows=new Uint32Array(samples.length+1);
  for(let i=0;i<samples.length;i++)rows[i+1]=rows[i]+neighbors[i].length;
  const adjacent=Uint32Array.from(neighbors.flat());
  const margin=new Float64Array(samples.length),slide=margin.slice();
  // The waistband and front hip crease fold inward in a seated hip.
  // Keep tangential drift small there, even as the rest of the leg swings.
  const seat=Float32Array.from(samples,({skin})=>{
    const v=skin*3,y=body.positions[v+1];
    if(hem) return 0;
    const waist=smooth(clamp((y+.100)/.08,0,1));
    return Math.max(waist,smooth(clamp((body.positions[v+2]-.012)/.04,0,1))*
      smooth(clamp((.175-Math.abs(y))/.074,0,1)));
  });
  const bridges=[];
  for(let i=0;i<samples.length;i++) {
    const b=samples[i].skin*3,p=body.positions;
    if (Math.abs(p[b])<.12 && p[b+1]>.003 && p[b+1]<.42 && Math.abs(p[b+2])>.062) bridges.push(i);
  }
  let skin, initialized=false;
  const room=new Float32Array(samples.length).fill(.04), limits=room.slice();
  function support(surface) {
    skin=surface;
    const {positions:p,normals:n}=surface;
    for (let i=0;i<nodes.length;i++) {
      const b=anchors[i];
      for(let k=0;k<3;k++) target[3*i+k]=p[b+k]+n[b+k]*offsets[i];
      if (nodes[i].trim) {
        const up=hem ? surface.axes?.trunk : surface.axes?.[body.positions[b]<0?'right':'left'];
        for (let k=0;k<3;k++) target[3*i+k]+=nodes[i].trim*(up?up[k]:Number(k===1));
      }
    }
  }
  support(body);
  const sheet=fabric({positions:target,quads,mobility:free,
    stretch:name==='shirt'?.67:.84,shear:.38,bend:name==='shirt'?.13:.24});
  function contact(points,attach) {
    const {positions:p,normals:n}=skin;
    for (let i=0;i<nodes.length;i++) {
      const a=3*i,b=anchors[i];
      const dx=points[a]-target[a],dy=points[a+1]-target[a+1],dz=points[a+2]-target[a+2];
      const distance=Math.sqrt(dx*dx+dy*dy+dz*dz);
      const w=free[i]?Math.max(attach?follow[i]:0,1-travel[i]/Math.max(distance,1e-8)):1;
      if(w) {
        points[a]-=dx*w;points[a+1]-=dy*w;points[a+2]-=dz*w;
      }
      const gap=(points[a]-p[b])*n[b]+(points[a+1]-p[b+1])*n[b+1]+(points[a+2]-p[b+2])*n[b+2];
      const limit=standOff[i];
      if (gap<limit) for (let k=0;k<3;k++) points[a+k]+=(limit-gap)*n[b+k];
    }
  }
  function pose(surface,continuous,clearance) {
    for(let i=0;i<samples.length;i++) {
      const r=clearance[skinIndex[i]];
      room[i]=r*Math.max(.045,Math.min(.89,(r-.004)*31));
    }
    for(let i=0;i<samples.length;i++) {
      let r=room[i];
      for(let k=rows[i];k<rows[i+1];k++)r=Math.min(r,1.32*room[adjacent[k]]+.0004);
      const v=3*skinIndex[i];
      const inner=smooth(clamp((.079-Math.abs(body.positions[v]))/.055,0,1));
      const groin=inner*smooth(clamp((.125-Math.abs(body.positions[v+1]+.127))/.09,0,1));
      limits[i]=Math.min(r,.036-.03*groin);
      if (!hem) {
        const waist=smooth(clamp((body.positions[v+1]+.075)/.058,0,1));
        // Share the available gap between both layers at the waistband.
        limits[i]=Math.min(limits[i],.036-.030*waist,covered[i]?.46*r:r);
      }
    }
    old.set(target);
    support(surface);
    if (!continuous || !initialized) {
      sheet.reset(target);
      initialized=true;
      return;
    }
    // Advect each patch with its support, allowing the free cloth to lag.
    for (let i=0;i<nodes.length;i++) {
      const a=i*3;
      const d=Math.hypot(target[a]-old[a],target[a+1]-old[a+1],target[a+2]-old[a+2]);
      const carry=1-free[i]*Math.min(.74,.026/Math.max(1e-8,d));
      for (let k=a;k<a+3;k++) sheet.positions[k]+=(target[k]-old[k])*carry;
    }
  }
  function mesh() {
    const q=sheet.positions, {positions:p,normals:n}=skin;
    for (let i=0;i<samples.length;i++) {
      const [a,b,c,d]=samples[i].particles;
      for (let k=0;k<3;k++) positions[3*i+k]=(q[3*a+k]+q[3*b+k]+q[3*c+k]+q[3*d+k])*.25;
      // Skin, lining and permitted drift are fixed over all five passes.
      const v=3*skinIndex[i],limit=limits[i];
      slide[i]=Math.min(1,limit/.025)*(1-.66*seat[i]);
      margin[i]=Math.min(lining?.0035:.005,.48*limit);
      if (hem && hem[i]>=0) {
        const h=3*hem[i],inside=lining.geometry.positions;
        const thickness=(inside[h]-p[v])*n[v]+(inside[h+1]-p[v+1])*n[v+1]+(inside[h+2]-p[v+2])*n[v+2];
        margin[i]+=.0015+Math.max(0,thickness);
      } else if (hem && body.positions[v+1]<.125) {
        margin[i]+=.006*smooth(clamp((.125-body.positions[v+1])/.042,0,1));
      }
    }
    // Fair the control net, retaining open hems. Resolve contact again on
    // the fine panels so the skin cannot poke between control particles.
    for (let pass=0;pass<5;pass++) {
      scratch.set(positions);
      for (let i=0;i<samples.length;i++) {
        const a=3*i,b=3*skinIndex[i],start=rows[i],end=rows[i+1];
        let x=0,y=0,z=0;
        for (let j=start;j<end;j++) {
          const v=adjacent[j]*3;
          x+=scratch[v];y+=scratch[v+1];z+=scratch[v+2];
        }
        const k=smoothing[i],count=end-start;
        positions[a]+=k*(x/count-positions[a]);
        positions[a+1]+=k*(y/count-positions[a+1]);
        positions[a+2]+=k*(z/count-positions[a+2]);
        const dx=positions[a]-p[b],dy=positions[a+1]-p[b+1],dz=positions[a+2]-p[b+2];
        const gap=dx*n[b]+dy*n[b+1]+dz*n[b+2];
        const height=Math.min(limits[i],Math.max(margin[i],gap));
        const drift=slide[i],offset=height-drift*gap;
        for(let j=0;j<3;j++)positions[a+j]=p[b+j]+drift*(positions[a+j]-p[b+j])+offset*n[b+j];
      }
    }
    for (let pass=0;pass<10;pass++) {
      scratch.set(positions);
      for (const i of bridges) {
        if(limits[i]<=.024)continue;
        const a=3*i,b=3*skinIndex[i],start=rows[i],end=rows[i+1];
        let x=0,y=0,z=0;
        for(let j=start;j<end;j++) {
          const t=3*adjacent[j];
          x+=scratch[t];y+=scratch[t+1];z+=scratch[t+2];
        }
        const m=end-start;
        const d=(x/m-positions[a])*n[b]+(y/m-positions[a+1])*n[b+1]+(z/m-positions[a+2])*n[b+2];
        if (d>0) for(let j=0;j<3;j++)positions[a+j]+=.85*d*n[b+j];
      }
    }
    if (skin.table) {
      const {center,size}=skin.table;
      const top=center[1]+size[1]/2+.0007;
      // Smooth the compression at the edge of the mattress, leaving the
      // part of the garment that hangs over the edge free to fall.
      for(let i=0;i<positions.length;i+=3) {
        const gap=positions[i+1]-top;
        if(gap>.012) continue;
        const edge=Math.max(Math.abs(positions[i]-center[0])-size[0]/2,
          Math.abs(positions[i+2]-center[2])-size[2]/2);
        const raise=.5*(Math.sqrt(gap*gap+.000004)-gap);
        positions[i+1]+=raise*(1-smooth(clamp(edge/.024,0,1)));
      }
    }
    updateNormals(geometry);
    return geometry;
  }
  return {pattern,geometry,pose,mesh,step:gravity=>sheet.step(contact,gravity)};
}

export function sewnClothing(body,{fit='regular',shorts=false,gravity=[0,-9.81,0]}={}) {
  const tight=fit==='tight';
  const pants=cutPattern(body,shorts?'shorts':'trousers'),top=cutPattern(body,'shirt');
  const clearance=clothClearance(body,[pants,top]);
  const bind={positions:body.positions,normals:clearance(body).normals};
  const trousers=garment(bind,'trousers',null,tight,pants,top);
  const shirt=garment(bind,'shirt',trousers,tight,top);
  let debt=0;
  function advance(seconds) {
    debt+=Math.min(.1,Math.max(0,seconds));
    while(debt>=STEP) {
      trousers.step(gravity);
      shirt.step(gravity);
      debt-=STEP;
    }
    return {trousers:trousers.mesh(),shirt:shirt.mesh()};
  }
  function pose(skin,continuous=false,skeleton,elapsed=2*STEP,other,table) {
    const {radii:space,normals}=clearance(skin,other);
    const axes=skeleton && {trunk:skeleton.root.slice(4,7),right:skeleton.limbs[-1].knee.slice(4,7),left:skeleton.limbs[1].knee.slice(4,7)};
    skin={positions:skin.positions,normals,axes,table};
    trousers.pose(skin,continuous,space);
    shirt.pose(skin,continuous,space);
    if (!continuous) {
      debt=0;
      for (let i=0;i<14;i++) {trousers.step(gravity);shirt.step(gravity);}
    }
    return advance(continuous?Math.max(STEP,elapsed):2*STEP);
  }
  return {pose,advance,shirt,trousers};
}
