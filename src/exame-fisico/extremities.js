import { RAD, m4, chain, clamp, lerp, smooth, v3 } from '../manobras-vestibulares/math.js';
import { ANATOMY, FINGER, fingerSocket, fingerTipLocal, saddleLocal, thumbSkinOrigin } from './anatomy.js';

// Model dimensions in metres. Keep the legacy mesh bind separate.
export const THUMB=Object.freeze({metacarpal:.046,proximal:.034,distal:.021});
export const THUMB_BIND=Object.freeze({proximal:.038,distal:.029});
// Elevation is measured from the palm. It includes the saddle joint's
// contribution, so it is not isolated clinical MCP flexion.
export const thumbLimits={lift:[0,85],fold:[-15,80]};
export function thumbAngles(opposition,grip=0){
 // A thumb tucked into the palm must clear the index before the other
 // fingers curl. In a regular fist it stays outside the closing fingers.
 const closed=smooth(clamp((grip-.35)/.65,0,1));
 const start=.55+.06*closed;
 const tucked=smooth(clamp((opposition-start)/(.7-start),0,1));
 const spread=39-54*opposition-22*tucked+15*closed*(1-tucked);
 const lift=20*opposition+34*tucked+12*closed*(1-tucked);
 return {spread,lift,fold:10*opposition-15*tucked};
}
// Offset between the skin guides of the compact bind.
const thenarOffset=s=>[s*.021,-.027,.004];
// Closed outline shared by the two inspectors. The thumb attaches at
// the lateral corner and the four MCP sockets lie along the distal edge.
export function palmOutline(wrist,side) {
 const local=[saddleLocal(side),...[0,1,2,3].map(i=>fingerSocket(side,i)),
   [-side*.019,-.013,.002],[0,0,0],saddleLocal(side)];
 return local.map(p=>m4.point(wrist,p));
}

// Free arms travel with the scapula. Use the transformed metacarpal
// origin so both studio views draw the same centre line as the posed skin.
export function thumbPath(thumb,metacarpal,source=thumb) {
 const shift=v3.sub(metacarpal.slice(12,15),source.metacarpal.slice(12,15));
 return [thumb.saddle,thumb.base,thumb.knuckle,thumb.tip].map(p=>v3.add(p,shift));
}

// Resolve the redundant rotation around the line from the saddle to the
// contact pad. The metacarpal rolls with opposition. The pad stays seated
// and all three segments retain their lengths. Manual edits happen after
// this solve, so an IP edit cannot reposition the proximal joints.
function rollAbout(direction,angle) {
 const [x,y,z]=v3.normalize(direction),c=Math.cos(angle),s=Math.sin(angle),d=1-c;
 return [c+x*x*d,y*x*d+z*s,z*x*d-y*s,0,
         x*y*d-z*s,c+y*y*d,z*y*d+x*s,0,
         x*z*d+y*s,y*z*d-x*s,c+z*z*d,0,0,0,0,1];
}

// Fit a hinge on the intersection of two spheres, on the side of the
// skin guide. This also handles a straight digit at full extension.
function hinge(start,end,guide,a,b) {
 const delta=v3.sub(end,start),distance=v3.length(delta);
 const axis=v3.scale(delta,1/distance),offset=v3.sub(guide,start);
 const reach=(a*a-b*b+distance*distance)/(2*distance);
 const normal=v3.normalize(v3.sub(offset,v3.scale(axis,v3.dot(offset,axis))));
 return v3.add(v3.add(start,v3.scale(axis,reach)),v3.scale(normal,Math.sqrt(Math.max(0,a*a-reach*reach))));
}

// The original HM08 transform origins are skinning guides inside the
// thenar pad and the finger, not extra joint centres. Fit one straight
// metacarpal and two phalanges between the fixed socket and the seated pad.
function thumbJoints(wrist,side,cmc,mcp,tip) {
 const saddle=m4.point(wrist,saddleLocal(side));
 const {metacarpal:a,proximal:b,distal:c}=THUMB;
 const along=(p,q,d)=>v3.add(p,v3.scale(v3.normalize(v3.sub(q,p)),d));
 const near=cmc.slice(12,15),far=mcp.slice(12,15);
 // Offset the guide towards the thenar pad, away from the dorsal skin.
 const aim=v3.add(along(near,far,.014),m4.direction(wrist,[0,0,.003]));
 let base=along(saddle,aim,a), knuckle=along(tip,far,c);
 // Share the residual between the two hinges before enforcing exact
 // lengths. Otherwise the MCP pokes through the skin in deep opposition.
 for(let i=0;i<4;i++) {
   const delta=v3.sub(knuckle,base);
   const correction=v3.scale(delta,.5*(1-b/v3.length(delta)));
   base=along(saddle,v3.add(base,correction),a);
   knuckle=along(tip,v3.sub(knuckle,correction),c);
 }
 // Keep the pad seated. When the MCP would overflex, use the spare
 // motion of the IP instead of pulling the tip away from the contact.
 // The bind guide can extend by 50° before the MCP reaches neutral.
 const minReach=Math.sqrt(a*a+b*b+2*a*b*Math.cos(50*RAD));
 const reach=v3.length(v3.sub(knuckle,saddle));
 const target=clamp(reach,Math.min(minReach,v3.length(v3.sub(tip,saddle))+c),a+b);
 if(reach!==target)knuckle=hinge(tip,saddle,knuckle,c,target);
 base=hinge(saddle,knuckle,base,a,b);
 return {saddle,base,knuckle,tip};
}

function pivot(point,axis,degrees) {
 return chain(m4.translation(...point),rollAbout(axis,degrees*RAD),m4.translation(...v3.scale(point,-1)));
}

// Excursions used for this model, in degrees. The web angle is measured
// between the index and thumb rays at the saddle, not from a skin matrix.
// Adapted from Barakat et al., https://pubmed.ncbi.nlm.nih.gov/24426915/
export const thumbTravel=Object.freeze({
 open:[8,70], opp:[8,72], mcp:[0,65], ip:thumbLimits.fold,
});

// MCP flexion starts at the straight ray. Other controls are deltas.
export function thumbRange(key,at) {
 const [lo,hi]=thumbTravel[key];
 return key==='mcp'?[lo,hi]:[Math.min(0,lo-at),Math.max(0,hi-at)];
}

export function thumbMotion(thumb,wrist,side) {
 const {saddle,base,knuckle,tip}=thumb;
 const ray=(a,b)=>v3.normalize(v3.sub(b,a));
 const index=ray(saddle,m4.point(wrist,fingerSocket(side,0)));
 const first=ray(saddle,base),second=ray(base,knuckle),last=ray(knuckle,tip);
 const polar=v3.scale(index,side), palmar=wrist.slice(8,11);
 const radial=v3.cross(palmar,polar);
 const angle=(a,b)=>Math.atan2(v3.length(v3.cross(a,b)),v3.dot(a,b))/RAD;
 const normal=(a,b,fallback)=>{
   const n=v3.cross(a,b);
   return v3.length(n)>1e-7?v3.normalize(n):fallback;
 };
 const open=normal(index,first,v3.scale(palmar,side));
 const mcp=normal(first,second,v3.scale(open,-1));
 const ip=normal(second,last,mcp);
 const angles={
   open:angle(index,first),
   opp:Math.atan2(v3.dot(first,palmar),v3.dot(first,radial))/RAD,
   mcp:angle(first,second),ip:angle(second,last),
 };
 return {angles,axes:{opp:polar,open,mcp,ip}};
}

// Carry each axis with the parent segment. Measure on the authored frame
// once so straightening a joint never reverses its direction of travel.
export function moveThumb(thumb,motion,{opp=0,open=0,mcp=0,ip=0}) {
 const limit=(key,change)=>clamp(change,...thumbRange(key,motion.angles[key]));
 return rotateThumb(thumb,motion,{
   opp:limit('opp',opp),open:limit('open',open),mcp:clamp(mcp,-motion.angles.mcp,thumbTravel.mcp[1]-motion.angles.mcp),ip:limit('ip',ip),
 });
}

// Low-level forward kinematics. The local inspector can also rotate a
// frozen joint outside its normal envelope, without modifying that envelope.
export function rotateThumb(thumb,motion,{opp,open,mcp,ip}) {
 const axes={...motion.axes};
 if(!opp&&!open&&!mcp&&!ip)return {thumb,axes};
 const posed={...thumb};
 function rotate(center,axis,degrees,frames,points,children) {
   if(!degrees)return;
   const turn=pivot(posed[center],axes[axis],degrees);
   for(const key of frames)posed[key]=m4.mul(turn,posed[key]);
   for(const key of points)posed[key]=m4.point(turn,posed[key]);
   for(const key of children)axes[key]=m4.direction(turn,axes[key]);
 }
 const frames=['metacarpal','cmc','mcp'],points=['base','knuckle','tip'];
 rotate('saddle','opp',opp,frames,points,['open','mcp','ip']);
 rotate('saddle','open',open,frames,points,['mcp','ip']);
 rotate('base','mcp',mcp,['cmc','mcp'],['knuckle','tip'],['ip']);
 rotate('knuckle','ip',ip,['mcp'],['tip'],[]);
 if(thumb.flexionAxis)posed.flexionAxis=axes.mcp;
 return {thumb:posed,axes};
}

export function thumbChain(wrist,side,{spread,lift,fold},yaw,edit={}) {
 const anchor=m4.mul(wrist,m4.translation(...thumbSkinOrigin(side)));
 const proximal=angle=>chain(m4.translation(...thenarOffset(side)),m4.rz(side*spread*RAD),m4.rx(-angle*RAD));
 const distal=angle=>chain(m4.translation(0,-THUMB_BIND.proximal,0),m4.rz(-side*yaw*RAD),m4.rx(-angle*RAD));
 const a=proximal(lift), b=distal(fold);
 const goal=m4.point(m4.mul(a,b),[0,-THUMB_BIND.distal,0]);
 // In opposition, rotate the first ray out of the palm to leave room
 // for the natural thickness of the proximal phalanx.
 const opposed=smooth(clamp((8-spread)/14,0,1));
 const roll=side*((39-spread)*.14+20*opposed)*RAD;
 const metacarpal=m4.mul(anchor,rollAbout(goal,roll));
 // cmc and mcp are the historical names of the skin transforms.
 const cmc=m4.mul(metacarpal,a),mcp=m4.mul(cmc,b);
 const tip=m4.point(mcp,[0,-THUMB_BIND.distal,0]);
 const joints=thumbJoints(wrist,side,cmc,mcp,tip);
 const thumb={metacarpal,cmc,mcp,...joints};
 const flex=(edit.lift??lift)-lift,ip=(edit.fold??fold)-fold;
 if(!flex&&!ip)return thumb;
 const motion=thumbMotion(thumb,wrist,side);
 const posed=moveThumb(thumb,motion,{mcp:flex,ip});
 return {...posed.thumb,axes:posed.axes};
}

export function thumbFrames(wrist,side,opposition,grip=0,angles={}){
 return thumbChain(wrist,side,thumbAngles(opposition,grip),24+11*opposition,angles);
}
// Centre the hold between the two pads, accounting for their different
// radii. The aperture is the free space in metres, not a bone distance.
const thumbRadius = .01;
export function pinchPads(thumb, finger) {
  const delta = v3.sub(finger, thumb), length = v3.length(delta);
  const axis = v3.normalize(delta);
  const aperture = length - thumbRadius - FINGER.radii[2];
  const center = v3.add(thumb, v3.scale(axis, thumbRadius + aperture / 2));
  return { center, axis, aperture };
}

export function posedPinch(limb, side, finger) {
  const tip = m4.point(limb.wrist, fingerTipLocal(side, limb.curl?.[finger], finger));
  return pinchPads(limb.thumb.tip, tip);
}

export function pinchGrip(side, aperture, finger = 1, blend = 1) {
  if (![1, -1].includes(side) || ![0, 1].includes(finger) ||
      !Number.isFinite(aperture) || aperture < 0 || aperture > .05 ||
      !Number.isFinite(blend) || blend < 0 || blend > 1) throw new RangeError('Pinça fora do alcance da mão');
  // Open the first ray with the hand. The bisection below then solves
  // the remaining travel of the selected pad for the requested gap.
  const opening = smooth(clamp((aperture-.011)/.014,0,1));
  const opposed = (finger === 1 ? .62 : .63) + .013*opening;
  const thumb = thumbFrames(m4.identity(), side, opposed).tip;
  // Stay on the closing branch, before the finger can cross the thumb.
  let low = 0, high = .69;
  for (let i = 0; i < 19; i++) {
    const flex = (low + high) / 2;
    const tip = fingerTipLocal(side, flex, finger);
    if (pinchPads(thumb, tip).aperture > aperture) low = flex;
    else high = flex;
  }
  const opposition = lerp(.35, opposed, blend);
  // Adjacent fingers follow the closing arc, with a small stagger.
  const curl = Array.from({length:4}, (_, i) =>
    lerp(.25, Math.max(.08, low - Math.abs(i-finger) * .055), blend));
  const tip = fingerTipLocal(side, curl[finger], finger);
  const { center } = pinchPads(thumbFrames(m4.identity(), side, opposition).tip, tip);
  const pivot = center.map((v, i) => lerp([0, -.065, .02][i], v, blend));
  return { pivot, opposition, curl };
}

const metatarsalX=(side,index)=>-side*(.042-index*.021);
const metatarsalHeadX=(side,index,squeeze)=>metatarsalX(side,index)*(1-.2*squeeze);
export function footRays(ankle,side,squeeze,hallux=0){
 return Array.from({length:5},(_,index)=>{
  const neutralX=metatarsalX(side,index),headX=metatarsalHeadX(side,index,squeeze),base=[neutralX*.68,-.031,.066];
  const length=Math.hypot(neutralX-base[0],.125-base[2]),headZ=base[2]+Math.sqrt(length*length-(headX-base[0])**2);
  const head=[headX,-.031,headZ],toeLength=.040-index*.004,angle=index===0?hallux*RAD:0;
  const toe=[headX,-.031+.004*Math.cos(angle)+toeLength*Math.sin(angle),headZ+toeLength*Math.cos(angle)-.004*Math.sin(angle)];
  return{base,head,toe,baseWorld:m4.point(ankle,base),headWorld:m4.point(ankle,head),toeWorld:m4.point(ankle,toe)};
 });
}

// Compress the web and the toe pads together with their metatarsals.
// Moving only the joint centres would push adjacent pads into one another.
export function compressForefoot({ detail }, limbs, world) {
  for (const side of [-1, 1]) {
    const { ankle, footRays } = limbs[side];
    const ratio = footRays[0].head[0]/metatarsalX(side, 0);
    if (ratio >= 1) continue;
    for (let j = 0, v = 0; j < detail.length; j += 4, v += 3) {
      if (detail[j+3] !== 1 || side*detail[j] <= 0 || detail[j+1] > -.72 || detail[j+2] < .068) continue;
      const ramp = smooth(clamp((detail[j+2]-.068)/.055, 0, 1));
      const rest = detail[j] - side*ANATOMY.hipWidth/2;
      const x = world[v]-ankle[12], y = world[v+1]-ankle[13], z = world[v+2]-ankle[14];
      const along = x*ankle[0] + y*ankle[1] + z*ankle[2];
      const offset = (rest*ratio - along)*ramp;
      world[v] += offset*ankle[0];
      world[v+1] += offset*ankle[1];
      world[v+2] += offset*ankle[2];
    }
  }
}

export function handGrip(limb,pose,maneuver,active){
 if(limb.grip!==undefined)return limb.grip;
 if(!active)return null;
 if(pose.grip>0){
  const tucked=smooth(clamp(((pose.thumb??0)-.61)/.09,0,1));
  return pose.grip*(1-(.2+.12*tucked)*smooth(clamp((pose.grip-.35)/.65,0,1)));
 }
 return maneuver.id==='phalen'||maneuver.id==='phalen-invertido'?0:null;
}
export function fingerFrames(wrist,side,grip,index,articulation){
 const angles=articulation ?? (grip==null?FINGER.restingFlexionDegrees[index]:FINGER.flexionDegrees.map(angle=>angle*grip));
 const flex=angles.map(angle=>m4.rx(-angle*RAD));
 const base=chain(wrist,m4.translation(...fingerSocket(side,index)),flex[0]);
 const middle=chain(base,m4.translation(0,-FINGER.proximal[index],0),flex[1]);
 return [base,middle,chain(middle,m4.translation(0,-FINGER.middle,0),flex[2])];
}
