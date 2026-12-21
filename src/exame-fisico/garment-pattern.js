import { clamp, smooth } from '../manobras-vestibulares/math.js';

const ramp=(a,b,v)=>smooth(clamp((v-a)/(b-a),0,1));

// Trace the quad loop through the suprasternal notch. A horizontal slice
// leaves stair steps where the collar climbs towards the back of the neck.
function neckline(p,quads) {
  const links=new Map();
  let start,nearest=Infinity;
  for(let q=0;q<quads.length;q+=16) for(let k=0;k<4;k++) {
    const a=quads[q+4*k],y=p[3*a+1];
    if(y<.49 || y>.66) continue;
    if(!links.has(a)) {
      links.set(a,new Map());
      const d=p[3*a]**2+(y-.547)**2+(p[3*a+2]-.045)**2;
      if(d<nearest){nearest=d;start=a;}
    }
    links.get(a).set(quads[q+4*((k+1)%4)],quads[q+4*((k+3)%4)]);
  }
  const ring=new Set([start]);
  let last=start,i=[...links.get(start).keys()].find(v=>p[3*v]>.002);
  while(i!==start) {
    const around=links.get(i);
    if(around?.size!==4 || ring.has(i)) throw Error('Contorno da gola incompatível com a malha.');
    ring.add(i);
    [last,i]=[i,around.get(around.get(last))];
  }
  const neck=new Set([...links.keys()].filter(v=>p[3*v+1]>.62));
  for(const a of neck) for(const v of links.get(a).keys()) {
    if(links.has(v) && !ring.has(v)) neck.add(v);
  }
  return v=>p[3*v+1]>.66 || neck.has(v);
}

// Cut independent garment panels in bind space. Each parent quad in the
// hm08 cage became four consecutive child quads during subdivision.
export function cutPattern({positions:p,bones,joints,quads},piece) {
  const shirt=piece==='shirt', shorts=piece==='shorts', nodes=[], patches=[], corners=[], surface=[], samples=[], edges=new Map();
  const ids=new Map(), fine=new Map();
  const isArm=bones.map(b=>/^(upperArm|shoulder|twist|elbow|forearm|wrist|metacarpal|finger|thumb)/.test(b.name));
  const aboveCollar=shirt && neckline(p,quads);
  const arm=i=>isArm[joints[4*i]];
  function corner(i) {
    if (ids.has(i)) return ids.get(i);
    const x=Math.abs(p[i*3]), y=p[i*3+1];
    let ease, free;
    if (shirt) {
      const sleeve=arm(i), shoulder=ramp(.34,.53,y);
      free=sleeve?.78*(1-shoulder):1-ramp(.23,.54,y);
      ease=sleeve ? .008+.007*free : .009+.014*free+.005*ramp(.17,.03,y);
      const back=ramp(-.036,-.085,p[i*3+2]);
      ease+=.009*back*ramp(.079,.003,x)*ramp(.15,.028,y);
      ease+=.005*ramp(.05,.003,x)*ramp(.05,.09,p[i*3+2])*ramp(.06,.01,Math.abs(y-.112));
    } else {
      const cuff=ramp(-.45,-.73,y), waist=ramp(-.04,.058,y);
      const inside=ramp(.071,.013,x)*ramp(-.45,-.19,y);
      free=(1-waist)*(.67+.33*cuff)*(1-.67*inside);
      ease=.005+.009*free+.007*cuff-.003*inside;
    }
    const id=nodes.length;
    nodes.push({skin:i,ease,free});
    ids.set(i,id);
    return id;
  }
  function sample(i,a,b=a,c=a,d=b) {
    if (!fine.has(i)) {
      fine.set(i,samples.length);
      samples.push({skin:i,particles:[a,b,c,d]});
    }
    return fine.get(i);
  }
  for (let q=0;q<quads.length;q+=16) {
    const face=[quads[q],quads[q+4],quads[q+8],quads[q+12]];
    const mean=k=>face.reduce((t,i)=>t+p[3*i+k],0)/4;
    const y=mean(1);
    const sleeve=face.filter(arm).length>=2;
    if (shirt) {
      if (y<(sleeve?.314:.024) || face.some(aboveCollar)) continue;
    } else if (sleeve || y>.083 || y<(shorts?-.209:-.714)) continue;
    const row=face.map(corner);
    corners.push(...row);
    const center=sample(quads[q+2],...row);
    const mid=row.map((a,j)=>sample(quads[q+4*j+1],a,row[(j+1)%4]));
    for (let j=0;j<4;j++) {
      const a=sample(face[j],row[j]), b=mid[j], d=mid[(j+3)%4];
      surface.push(a,b,center,a,center,d);
      patches.push(a,b,center,d);
      for (const [u,v] of [[a,b],[b,center],[center,d],[d,a]]) {
        if (!edges.delete(v*65536+u)) edges.set(u*65536+v,[u,v]);
      }
    }
  }
  const rims=Array.from(edges.values());
  const neighbors=Array.from(samples,()=>[]);
  for (let j=0;j<patches.length;j++) neighbors[patches[j]].push(patches[(j&~3)+(j+1)%4]);
  for (const [a,b] of rims) {
    neighbors[a]=[];
    samples[a].rim=true;
    for (const particle of samples[a].particles) {
      const node=nodes[particle], y=p[node.skin*3+1];
      if (shirt?y>.48:y>.04) node.free=0;
      if (shirt && y<.06) node.trim=.029-y;
      else if (shorts && y<-.14) node.trim=-.208-y;
      else if (!shirt && y<-.65) node.trim=-.711-y;
    }
  }
  for (const [a,b] of rims) {neighbors[a].push(b);neighbors[b].push(a);}
  return {nodes,quads:Uint16Array.from(corners),samples,neighbors,rims,indices:Uint16Array.from(surface),fine};
}
