import { v3 } from '../manobras-vestibulares/math.js';
import { bindHands } from './hand-surface.js';
import { handAngles } from './mhr-hand.js';
import { colorSurface } from './surface.js';
import { patientContact } from './limb-contact.js';
import { supportSurface, wristFit } from './body-surface.js';

// A Catmull-Clark parent has four consecutive children. Keep the native
// hands and the cut cells. Fan their neighbours to the shared midpoints
// so the low-detail body stays closed around both wrists during playback.
function motionCage({indices,shadow}) {
  const out=[],split=new Set(),complete=[];
  for(let j=0;j<shadow.length;) {
    const face=Math.floor(shadow[j]/24),start=j;
    while(j<shadow.length && Math.floor(shadow[j]/24)===face)j++;
    if(j-start===4)complete.push(6*start);
    else for(let k=6*start;k<6*j;k++) {
      out.push(indices[k]);
      split.add(indices[k]);
    }
  }
  for(let j=6*shadow.length;j<indices.length;j++) {
    out.push(indices[j]);
    split.add(indices[j]);
  }
  for(const j of complete) {
    const corners=[0,6,12,18].map(k=>indices[j+k]);
    const mids=[1,7,13,19].map(k=>indices[j+k]);
    if(!mids.some(v=>split.has(v))) {
      out.push(corners[0],corners[1],corners[2],corners[0],corners[2],corners[3]);
      continue;
    }
    const center=indices[j+2];
    for(let i=0;i<4;i++) {
      const a=corners[i],b=corners[(i+1)%4],mid=mids[i];
      if(split.has(mid))out.push(a,mid,center,mid,b,center);
      else out.push(a,b,center);
    }
  }
  return Uint16Array.from(out);
}

const zero=()=>0;
function control({skeleton,frames,poses},side) {
  const s=side==='left'?1:-1,limb=skeleton.limbs[s];
  const wrist=frames[s===1?'wrist.L':'wrist.R'];
  const {thumb,digits,curl}=limb,grip=poses[s].grip;
  // The source rig explicitly distinguishes a flat hand from resting
  // fingers. Bring the naturally abducted MHR thumb into the palm plane.
  const flat=grip===0 && thumb.opposition===0;
  const channels={open:flat?-20:0,baseX:flat?22:0,grip:100*(grip??0),thumb:100*(thumb.opposition??.35)};
  const turns=handAngles(key=>channels[key]??0,zero,{digits,curl,straight:grip===0});
  let directions;
  if(thumb.opposition>.61 || skeleton.contacts?.some(c=>c.side===s && (c.pincer || c.supportSurface==='thumb'))) {
    directions={thumb1:v3.sub(thumb.base,thumb.saddle),thumb2:v3.sub(thumb.knuckle,thumb.base),
      thumb3:v3.sub(thumb.tip,thumb.knuckle)};
  }
  return {wrist,turns,directions};
}

// Contact, garment and hair samples refer to the original body vertices.
// Replace only the visible surface, after both people have finished posing.
export function examHands(model,bytes) {
  const bind=bindHands(model,bytes);
  const {positions,ids}=bind,count=positions.length/3;
  const fitWrists=wristFit({positions},ids.length);
  const material={...model,positions,materials:new Uint8Array(count).fill(model.names.indexOf('skin')),
    tints:new Uint8Array(count*4).fill(255)};
  const detail=new Float32Array(count*4);
  for(let i=0;i<ids.length;i++) {
    const from=4*ids[i];
    material.tints.set(model.tints.subarray(from,from+4),4*i);
    detail.set(model.detail.subarray(from,from+4),4*i);
  }
  for(let i=ids.length;i<count;i++) {
    detail.set(positions.subarray(i*3,i*3+3),4*i);
    detail[i*4+3]=1;
  }
  const motionIndices=motionCage(bind);
  return role=>{
    const examiner=role==='examiner';
    const geometry={...bind.createGeometry(),motionIndices,detail,colors:new Uint8Array(positions.length),version:0};
    const hands={positions:geometry.positions.subarray(ids.length*3),detail:detail.subarray(ids.length*4)};
    let state;
    function handPose(skeleton,frames,poses) {
      state={skeleton,frames,poses};
    }
    function present(mesh,args) {
      const [,,m,side,,table]=args;
      if(geometry.colorVersion!==mesh.geometry.colorVersion) {
        colorSurface(material,geometry.colors,examiner,m,side);
        geometry.colorVersion=mesh.geometry.colorVersion;
      }
      bind.pose(geometry,mesh.geometry,name=>control(state,name),null,()=>{
        fitWrists(state.frames,geometry.positions);
        if(examiner)return;
        if(table)supportSurface(hands,table,m.posture==='lateral');
        if(m.id==='phalen'||m.id==='phalen-invertido')patientContact(hands,state.skeleton,m.id,side);
      });
      geometry.version++;
      return {...mesh,geometry};
    }
    return {handPose,present};
  };
}
