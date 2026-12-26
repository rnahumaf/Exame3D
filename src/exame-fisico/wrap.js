import { chain, lerp, m4, RAD, smooth } from '../manobras-vestibulares/math.js';
import { ANATOMY } from './anatomy.js';
import { thumbChain, thumbMotion } from './extremities.js';
import * as paths from './hold-paths.js';

// The IK plan establishes the approach and the clinical landmarks. At the
// skin, an opposed thumb and four digit chains need different orientations
// for two hands holding the same segment. Interpolate rotations, never
// vertices, so the lengths of the segments cannot change during a hold.
const drawer = [paths.drawerSupport, paths.drawerWorking];
const holds = {
  'gaveta-anterior': drawer,
  'gaveta-posterior': drawer,
  noble: [paths.nobleSupport, paths.nobleWorking],
  lachman: [paths.lachmanSupport, paths.lachmanWorking],
  apley: [paths.apleySupport, paths.apleyWorking],
  mcmurray: [paths.mcmurraySupport, paths.mcmurrayWorking],
  'estresse-varo': [paths.varusSupport, paths.varusWorking],
  'estresse-valgo': [paths.valgusSupport, paths.valgusWorking],
  'hawkins-kennedy': [null, paths.hawkinsWorking],
};

function sample(track, time) {
  const j=track.findIndex(row=>row[0]>=time);
  if (j<=0) return (j===0 ? track[0] : track.at(-1)).slice(1);
  const a=track[j-1], b=track[j];
  const f=(time-a[0])/(b[0]-a[0]);
  const prev=track[j-2], next=track[j+1];
  // Monotone tangents prevent an overshoot at anatomical end stops.
  const slope=(l,r)=>l*r>0 ? 2*l*r/(l+r) : 0;
  return a.slice(1).map((v,i)=>{
    const k=i+1, d=b[k]-v;
    const m=prev?slope(v-prev[k],d):0;
    const n=next?slope(d,next[k]-b[k]):0;
    return lerp(v,b[k],smooth(f))+f*(1-f)*((1-f)*m-f*n);
  });
}

export function wrappedArm({root,maneuverId,progress},limb,{side,role}) {
  const track=holds[maneuverId]?.[role==='support'?0:1];
  if (!track) return null;
  let time=progress;
  // These return phases retrace the same rotation. Apley starts halfway
  // between the two end rotations. The stresses begin in a static hold.
  if (maneuverId==='hawkins-kennedy' && time>1) time=2-time;
  if (maneuverId==='apley') {
    if (time<1) time=1.5-Math.sin(Math.asin(smooth(time))/3);
    if (time>2) time=1+Math.abs(3-time);
  }
  const arm=flexArm(root,limb,side,sample(track,time));
  // Use the same anatomical hinge for the seated grip and the editable
  // thumb, including playback without the studio's pose transform.
  if (maneuverId==='gaveta-anterior') {
    arm.thumb.flexionAxis=thumbMotion(arm.thumb,arm.wrist,side).axes.mcp;
  }
  return arm;
}

function flexArm(root,limb,s,q) {
  const [flex,abduction,rotation,bend,turn,tilt,deviation]=q.map(v=>v*RAD);
  const shoulder=chain(root,m4.translation(s*ANATOMY.shoulderWidth/2,ANATOMY.shoulderHeight,0),
    m4.rx(-flex),m4.rz(s*abduction),m4.ry(s*rotation));
  const elbow=chain(shoulder,m4.translation(0,-ANATOMY.upperArm,0),m4.rx(-bend));
  const wrist=chain(elbow,m4.translation(0,-ANATOMY.forearm,0),m4.ry(s*(turn-90*RAD)),m4.rx(-tilt),m4.rz(-s*deviation));
  const thumb=thumbChain(wrist,s,{spread:q[7],lift:q[8],fold:q[9]},29);
  const digits=Array.from({length:4},(_,i)=>q.slice(10+3*i,13+3*i));
  return {...limb,shoulder,elbow,wrist,thumb,digits};
}
