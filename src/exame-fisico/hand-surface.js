import { updateNormals } from './skinning.js';
import { handAsset } from './mhr-hand.js';

// All four-sided patches have a single open loop at the wrist. Traverse
// the unmatched half-edges in winding order, even at a stepped cut.
function border(quads) {
  const edges=new Map();
  for(let i=0;i<quads.length;i++) {
    const a=quads[i],b=quads[(i&~3)+((i+1)&3)];
    if(!edges.delete(b*65536+a))edges.set(a*65536+b,[a,b]);
  }
  const next=new Map(edges.values()),ring=[];
  let v=next.keys().next().value;
  for(let i=0;i<edges.size;i++) {
    ring.push(v);
    v=next.get(v);
  }
  if(v!==ring[0] || new Set(ring).size!==edges.size)throw Error('Contorno inválido no punho.');
  return ring;
}

function stitch(quads,points,arm,hand) {
  const distance=(i,j)=>{
    const a=3*arm[i%arm.length],b=3*hand[j%hand.length];
    return (points[a]-points[b])**2+(points[a+1]-points[b+1])**2+(points[a+2]-points[b+2])**2;
  };
  let first=0;
  for(let j=1;j<hand.length;j++)if(distance(0,j)<distance(0,first))first=j;
  const h=j=>hand[(j+first)%hand.length];
  // Each surplus pair on the denser hand shares one forearm vertex.
  for(let i=0,j=0;i<arm.length;) {
    const a=arm[i],b=arm[(i+1)%arm.length];
    const more=hand.length-j>arm.length-i;
    if(more && (i===arm.length-1 || distance(i,j+2+first)<distance(i+1,j+1+first))) {
      quads.push(a,h(j+2),h(j+1),h(j));
      j+=2;
    } else {
      quads.push(a,b,h(j+1),h(j));
      i++;
      j++;
    }
  }
}

function collar(quads,rims) {
  const neighbors=new Map();
  for(let k=0;k<quads.length;k++) {
    const i=quads[k],j=quads[(k&~3)+((k+1)&3)];
    if(!neighbors.has(i))neighbors.set(i,[]);
    neighbors.get(i).push(j);
  }
  const patch=new Map();
  for(const weight of [.78,.60,.32,.12]) {
    const next=new Set();
    for(const i of rims) {
      if(patch.has(i))continue;
      const ring=neighbors.get(i);
      patch.set(i,{i:3*i,ring:ring.map(j=>3*j),weight});
      for(const j of ring)next.add(j);
    }
    rims=next;
  }
  return [...patch.values()];
}

export function bindHands(model,bytes) {
  const asset=handAsset(bytes),base=model.positions;
  const wrist=model.bones.find(b=>b.name==='wrist.L').origin;
  const part=model.bones.map(b=>/^(wrist|thumb|metacarpal|finger)/.test(b.name));
  const retained=[],dropped={left:[],right:[]},shadow=[];
  for(let i=0;i<model.quads.length;i+=4) {
    const q=model.quads.subarray(i,i+4);
    if(q.some(v=>base[v*3+1]<wrist[1] && part[model.joints[4*v]])) {
      dropped[base[q[0]*3]>0?'left':'right'].push(...q);
    } else {
      retained.push(...q);
      shadow.push(i/4*6);
    }
  }
  const ids=[...new Set(retained)],map=new Map(ids.map((v,i)=>[v,i]));
  const quads=retained.map(i=>map.get(i)),rims=[];
  const rest=new Float32Array(ids.length*3+asset.bind.length*2);
  function copyBody(target,source) {
    for(let i=0,j=0;i<ids.length;i++,j+=3) {
      const v=3*ids[i];
      target[j]=source[v];target[j+1]=source[v+1];target[j+2]=source[v+2];
    }
  }
  copyBody(rest,base);
  const hands=['left','right'].map((side,n)=>{
    const offset=ids.length+n*asset.bind.length/3,sign=n?-1:1;
    for(let i=0;i<asset.bind.length;i+=3) {
      rest[offset*3+i]=sign*(wrist[0]+asset.bind[i]);
      rest[offset*3+i+1]=wrist[1]+asset.bind[i+1];
      rest[offset*3+i+2]=asset.bind[i+2];
    }
    const arm=border(dropped[side]).map(i=>map.get(i));
    const patch=[];
    for(let i=0;i<asset.quads.length;i+=4) {
      for(const k of n?[0,3,2,1]:[0,1,2,3])patch.push(offset+asset.quads[i+k]);
    }
    const hand=border(patch);
    rims.push(...hand,...arm);
    for(const v of patch)quads.push(v);
    stitch(quads,rest,arm,hand);
    return {side,offset:offset*3};
  });
  const patch=collar(quads,rims);
  const indices=new Uint16Array(quads.length/4*6);
  if(rest.length/3>65535)throw Error('A superfície excede o limite de índices do WebGL.');
  for(let i=0,j=0;i<quads.length;i+=4,j+=6) {
    indices.set([quads[i],quads[i+1],quads[i+2],quads[i],quads[i+2],quads[i+3]],j);
  }
  function createGeometry() {
    return {indices,positions:new Float32Array(rest.length),normals:new Float32Array(rest.length)};
  }
  function pose(geometry,source,control,rig,constrain) {
    const {positions:p,normals:tmp}=geometry;
    copyBody(p,source.positions);
    for(const hand of hands) {
      hand.joints=asset.pose(p,hand.offset,hand.side,control(hand.side));
    }
    constrain?.(ids.length);
    if(rig)for(const hand of hands)asset.placeRig(hand.joints,hand.side,rig);
    for(let pass=0;pass<8;pass++) {
      for(const {i,ring,weight} of patch) {
        let x=0,y=0,z=0;
        for(const j of ring){x+=p[j];y+=p[j+1];z+=p[j+2];}
        tmp[i]=p[i]+weight*(x/ring.length-p[i]);
        tmp[i+1]=p[i+1]+weight*(y/ring.length-p[i+1]);
        tmp[i+2]=p[i+2]+weight*(z/ring.length-p[i+2]);
      }
      for(const {i} of patch) {
        p[i]=tmp[i];p[i+1]=tmp[i+1];p[i+2]=tmp[i+2];
      }
    }
    updateNormals(geometry);
    return geometry;
  }
  function scalp(input) {
    const result=new Uint8Array(indices.length);
    for(let i=0;i<shadow.length;i++)result.set(input.subarray(shadow[i],shadow[i]+6),6*i);
    return result;
  }
  return {positions:rest,indices,quads,pose,scalp,createGeometry,ids,shadow,hands,asset};
}
