// Seat the visible MHR hand against the final patient surface, after the
// HM08 solver has determined the reach and shared the load with the skin.
import { clamp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';
import { GripSkin } from './grip-skin.js';

const {add,sub,scale,dot,cross,length}=v3;
const limit=(v,max)=>scale(v,Math.min(1,max/Math.max(1e-9,length(v))));
const names=['thumb','index','middle','ring','pinky'];
const zero=[0,0,0];
// On a flat hold the nearest skin can be the far side of a metacarpal
// or metatarsal. Back out along the prescribed approach in that case.
const flatHolds=new Set(['hand','oppositeHand','forefootMedial','forefootLateral']);

// A small rotation about each ray's own base preserves phalanx lengths.
// The web shares the original MHR blend weights. Never swivel a whole
// finger around the point where its tip happened to touch the patient.
function rotate(p,i,q,r,w) {
  const x=p[i]-q[0],y=p[i+1]-q[1],z=p[i+2]-q[2];
  const a=r[0],b=r[1],c=r[2];
  const u=b*z-c*y,v=c*x-a*z,h=a*y-b*x;
  const k=w*2/(1+a*a+b*b+c*c);
  p[i]+=k*(u+b*h-c*v);
  p[i+1]+=k*(v+c*u-a*h);
  p[i+2]+=k*(h+a*v-b*u);
}

export function handContact({base,bones,groups},model,ids) {
  const parts=bones.map(({name})=>name.endsWith('0')?0:1+names.findIndex(n=>name.startsWith(n)));
  const weights=new Float32Array(5),samples=[],cells=new Set();
  const rays=names.map(()=>({indices:[],weights:[]}));
  // One witness per 5.6 mm rest-space cell for articulation. Check all
  // vertices again for residual tissue compression after seating.
  for(let i=0,j=0;i<base.length;i+=3,j+=4) {
    weights.fill(0);
    for(const group of groups)for(let k=j;k<j+4;k++) {
      const part=parts[group.joints[k]];
      if(part)weights[part-1]+=group.weights[k];
    }
    for(let k=0;k<5;k++)if(weights[k]) {
      rays[k].indices.push(i);
      rays[k].weights.push(weights[k]);
    }
    const key=Math.floor(180*base[i])+64*Math.floor(180*base[i+1])+4096*Math.floor(180*base[i+2]);
    if(cells.has(key))continue;
    cells.add(key);
    samples.push([i,parts[groups[0].joints[j]]]);
  }
  for(const ray of rays) {
    ray.indices=Uint32Array.from(ray.indices);
    ray.weights=Float32Array.from(ray.weights);
  }
  const arms=[[],[]];
  for(let i=0;i<ids.length;i++) {
    const j=4*ids[i],bone=model.bones[model.joints[j]].name;
    if(!/^(forearmProx|forearmMid|elbow|wrist)\./.test(bone))continue;
    const w=smooth(clamp((.128-model.detail[j+1])/.115,0,1));
    if(w)arms[Number(bone.endsWith('.R'))].push([3*i,w]);
  }
  const frozen=new WeakMap();
  let field;
  return (patient,p,{offset,joints,side},contact,key,seated)=>{
    // An inspection sweep belongs to a single solved pair. Preserve the
    // grip in the wrist frame while either actor moves, without chasing
    // the displaced patient or retaining an earlier frame's geometry.
    if(key && !frozen.has(key))frozen.set(key,{});
    const saved=frozen.get(key)?.[side];
    if(!saved && !seated)return;
    const flat=flatHolds.has(contact.target);
    const pivots=names.map(n=>joints[n+'1'].slice(12,15));
    const shift=[0,0,0],pads=Array.from({length:6},()=>({}));
    const hand=p.subarray(offset,offset+base.length);
    const arm=arms[Number(side==='right')];
    const bend=turns=>{
      // Move the inspection axes with their skin. Rotations use the
      // tangent of the half-angle, so each rigid frame stays orthogonal.
      for(const [j,name] of names.entries()) {
        if(turns[j]===zero)continue;
        // Shared web vertices still receive rotations in ray order.
        const {indices,weights}=rays[j];
        for(let k=0;k<indices.length;k++)rotate(hand,indices[k],pivots[j],turns[j],weights[k]);
        for(const suffix of ['1','2','3','_null']) {
          const joint=joints[name+suffix];
          for(const k of [0,4,8])rotate(joint,k,zero,turns[j],1);
          rotate(joint,12,pivots[j],turns[j],1);
        }
      }
    };
    const translate=()=>{
      for(const joint of Object.values(joints))for(let k=0;k<3;k++)joint[12+k]+=shift[k];
      for(const [i,w] of arm)for(let k=0;k<3;k++)p[i+k]+=w*shift[k];
      for(let i=0;i<hand.length;i+=3)for(let k=0;k<3;k++)hand[i+k]+=shift[k];
    };
    if(saved) {
      const carry=v=>seated || v===zero ? v :
        m4.direction(joints.wrist,[0,4,8].map(k=>dot(v,saved.wrist.slice(k,k+3))));
      for(const turns of saved.turns)bend(turns.map(carry));
      const delta=carry(seated?saved.shift:add(saved.shift,saved.seat));
      for(let k=0;k<3;k++)shift[k]=delta[k];
      translate();
      for(const [i,d] of saved.pressure) {
        const v=carry(d);
        for(let k=0;k<3;k++)p[i+k]+=v[k];
      }
      return;
    }
    const record=key && (frozen.get(key)[side]={
      wrist:joints.wrist.slice(),shift,turns:[],pressure:[],
      seat:sub(joints.wrist.slice(12,15),key.limbs[contact.side].wrist.slice(12,15)),
    });
    field??=new GripSkin(patient);
    field.index(patient,joints.wrist.slice(12,15));
    // The tapping wrist already follows the impact and rebound. Only
    // compress skin at the instant of contact, never pull a tap closer.
    const passes=contact.tap?0:flat?7:5;
    for(let pass=0;pass<passes;pass++) {
      for(const pad of pads)pad.gap=Infinity;
      for(const [i,part] of samples) {
        const x=hand[i]+shift[0],y=hand[i+1]+shift[1],z=hand[i+2]+shift[2];
        const gap=field.sample(x,y,z);
        const pad=pads[part];
        if(gap>=pad.gap)continue;
        pad.gap=gap;
        pad.normal=[field.x,field.y,field.z];
        pad.point=[hand[i],hand[i+1],hand[i+2]];
      }
      const worst=pads.reduce((a,b)=>a.gap<b.gap?a:b);
      if(!Number.isFinite(worst.gap))break;
      const pinch=contact.established && contact.pinch;
      if(!pinch && worst.gap>.0003 && (!contact.established || pass>0))break;
      const turns=pivots.map((pivot,j)=>{
        const pad=pads[j+1];
        // A neighbouring finger can touch first. Only the two prescribed
        // rays may close a residual gap once the held thumb is between them.
        const close=pinch && (j===0 || j===pinch.finger+1) && pad.gap<.006;
        if(pad.gap>=0 && !close)return zero;
        const axis=cross(sub(pad.point,pivot),flat?contact.normal:pad.normal);
        // Damped lever-arm solve. A hit close to the pivot should move
        // the wrist instead of producing an unbounded rotation.
        return limit(scale(axis,-.39*pad.gap/(.027**2+dot(axis,axis))),.085);
      });
      const pad=pads[0].gap<.6*worst.gap?pads[0]:worst;
      const d=pad===pads[0]||pad.gap>0?1:.33;
      const axis=flat && pad.gap<0?contact.normal:pad.normal;
      const delta=limit(add(shift,scale(axis,d*(.00025-pad.gap))),flat?.024:.015);
      for(let k=0;k<3;k++)shift[k]=delta[k];
      bend(turns);
      record?.turns.push(turns);
    }
    translate();
    // Continue across the wrist seam. The original forearm was seated
    // against HM08, before either of the visible hands was substituted.
    function press(i,clearance,limit) {
      const gap=field.sample(p[i],p[i+1],p[i+2]);
      if(gap>=clearance)return;
      const depth=Math.min(limit,clearance-gap);
      record?.pressure.push([i,[field.x*depth,field.y*depth,field.z*depth]]);
      p[i]+=field.x*depth;p[i+1]+=field.y*depth;p[i+2]+=field.z*depth;
    }
    for(let i=offset;i<offset+hand.length;i+=3)press(i,.0003,.004);
    for(const [i,w] of arm)press(i,.001,.010*w);
  };
}
