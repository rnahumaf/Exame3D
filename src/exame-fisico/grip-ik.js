// A contact constrains the point on the hand, not the centre of the wrist.
// Solve the rigid arm with the remaining forearm roll and elbow swivel.
import { ANATOMY, fingerTipLocal } from './anatomy.js';
import { torsoClearance } from './geometry.js';
import { motionRange } from './articulation.js';
import { chain, clamp, lerp, m4, RAD, v3 } from '../manobras-vestibulares/math.js';

const { dot, add, sub, scale, length, normalize, cross } = v3;
const { upperArm, forearm } = ANATOMY;
const origin = m => m.slice(12,15);
const axis = (m,i) => m.slice(i,i+3);
const angle = (y,x) => Math.atan2(y,x)/RAD;
const limits = key => motionRange('right.'+key,{});
const [low,high] = limits('pron');
const [radial,ulnar] = limits('wDev');
const [extension,flexion] = limits('shF');
const [adduction,abduction] = limits('shA');
const [internal,external] = limits('shR');
export const elbowLimit = limits('elbow')[1];

export function wristChannels(elbow, wrist, side) {
  const z = axis(wrist,8), y = axis(elbow,4);
  // Keep a consistent branch across ±180° during transfers.
  const roll = side * angle(dot(z,axis(elbow,0)),dot(z,axis(elbow,8)));
  return {
    pron: 90+roll,
    flex: Math.asin(clamp(dot(y,z),-1,1))/RAD,
    dev: -side*angle(dot(y,axis(wrist,0)),dot(y,axis(wrist,4))),
  };
}

function handRotation(side, pron, flex, dev) {
  return chain(m4.ry(side*(pron-90)*RAD),m4.rx(-flex*RAD),m4.rz(-side*dev*RAD));
}

export function limitWrist(arm, side) {
  const { wrist, elbow } = arm;
  const { pron, flex, dev } = wristChannels(elbow,wrist,side);
  const rotation = clamp(pron,low,high), deviation = clamp(dev,radial,ulnar);
  if (Math.abs(deviation-dev) + Math.abs(rotation-pron) < 1e-8) return false;
  const corrected = m4.mul(elbow,handRotation(side,rotation,flex,deviation));
  wrist.splice(0,12,...corrected.slice(0,12));
  return true;
}

export function shoulderFits(root, shoulder, side) {
  const y = axis(shoulder,4), lateral = axis(root,0);
  const f = angle(-dot(y,axis(root,8)),dot(y,axis(root,4)));
  const a = Math.asin(clamp(-side*dot(y,lateral),-1,1))/RAD;
  const r = side*angle(dot(lateral,axis(shoulder,8)),dot(lateral,axis(shoulder,0)));
  return a>=adduction && a<=abduction && f>=extension && f<=flexion && r>=internal && r<=external;
}

function rotate(frame, normal, radians) {
  const c = Math.cos(radians), s = Math.sin(radians);
  const result = [...frame];
  for (const i of [0,4,8]) {
    const v = axis(frame,i);
    result.splice(i,3,...add(add(scale(v,c),scale(cross(normal,v),s)),scale(normal,dot(v,normal)*(1-c))));
  }
  return result;
}

// Choose the nearest reachable point on the elbow circle. Bisection
// prevents discrete jumps at a joint limit while the patient is moving.
export function swivel(initial, fits, candidate, side) {
  if (fits(initial)) return initial;
  const step = 5*RAD;
  for (let i=1; i<=36; i++) for (const sign of [side,-side]) {
    let far = i*step*sign;
    const option = candidate(far);
    if (!fits(option)) continue;
    let near = far-step*sign;
    for (let j=0; j<10; j++) {
      const mid = (near+far)/2;
      if (fits(candidate(mid))) far=mid;
      else near=mid;
    }
    return candidate(far);
  }
  return initial; // The validator diagnoses an infeasible grip.
}

// Match the contact vector in the two coordinate systems, then choose the
// elbow plane around it. A continuous arc avoids branch changes as the
// examiner rolls the hand from under the ankle onto the knee.
function aroundTarget(root, side, start, local, target, swivelAngle) {
  const y = normalize(local), Y = normalize(target);
  const x = normalize(cross(y,[0,-1,0])), z = cross(x,y);
  const outward = m4.direction(root,[side,0,0]);
  const across = normalize(cross(Y,outward));
  const X = add(scale(across,Math.cos(swivelAngle)),scale(cross(across,Y),-side*Math.sin(swivelAngle)));
  const Z = cross(X,Y);
  const column = i => add(scale(X,x[i]),add(scale(Y,y[i]),scale(Z,z[i])));
  return [...column(0),0,...column(1),0,...column(2),0,...start,1];
}

export function constrainGrip(root, arm, contact, volumes) {
  const {side} = contact;
  const old = wristChannels(arm.elbow,arm.wrist,side);
  if (contact.pinch) {
    // Bring the pads across the held digit while the hand is still clear.
    const approach = contact.transition?.blend ?? 1;
    for (const axis of ['pron', 'flex', 'dev']) {
      old[axis] = lerp(old[axis], contact.pinch[axis] ?? old[axis], approach);
    }
  }
  const transfer = contact.turnOver;
  const t = transfer ? contact.transition?.blend ?? (contact.target === 'ankle' ? 0 : 1) : 0;
  const pron = clamp(transfer ? 78-125*t**2.5 : contact.roll ?? old.pron,low,high);
  const dev = clamp(transfer ? -15*t : old.dev,radial,ulnar);
  const fits = a => shoulderFits(root,a.shoulder,side) &&
    (!(contact.orientationRequired || contact.transition?.from.orientationRequired) ||
      -dot(axis(a.wrist,8),contact.normal) > Math.cos((34.9+40*(contact.transition?.blend ?? 0))*RAD)) &&
    (!contact.palmRequired || -dot(axis(a.wrist,8),contact.normal) > Math.cos(74.9*RAD)) &&
    volumes.every(v => torsoClearance(a,[v]) > -.00195) &&
    (contact.elbowBelow === undefined || a.shoulder[13]-a.elbow[13]>=contact.elbowBelow) &&
    (contact.forearmForwardMinimumM === undefined ||
      dot(sub(origin(a.wrist),origin(a.elbow)),contact.forearmForwardAxis)>=contact.forearmForwardMinimumM);
  if (!contact.pincer && !transfer && pron===old.pron && dev===old.dev && fits(arm)) return arm;
  const pivot = contact.pincer?.pivot ?? (contact.fingertip ? fingerTipLocal(side,contact.grip)
    : [0,-(contact.reach || .065),contact.padding ?? .02]);
  const target = sub(contact.pincer ? contact.position : m4.point(arm.wrist,pivot),origin(arm.shoulder));
  const hand = handRotation(side,pron,old.flex,dev);
  const q = add([0,-forearm,0],m4.direction(hand,pivot));
  // Keep the true wrist/pulp offset, including the component off the hinge plane.
  const cos = (dot(target,target)-upperArm**2-dot(q,q))/(2*upperArm*Math.hypot(q[1],q[2]));
  if (Math.abs(cos)>1+1e-8) return arm;
  const flex = Math.acos(clamp(cos,-1,1))-Math.atan2(q[2],-q[1]);
  const hinge = chain(m4.translation(0,-upperArm,0),m4.rx(-flex));
  const lower = m4.mul(m4.translation(0,-forearm,0),hand);
  const local = m4.point(hinge,q);
  if (transfer) {
    const shoulder = aroundTarget(root,side,origin(arm.shoulder),local,target,(-90+70*t)*RAD);
    const elbow = m4.mul(shoulder,hinge);
    return { shoulder, elbow, wrist:m4.mul(elbow,lower) };
  }
  const initial = m4.direction(arm.shoulder,local);
  const normal = cross(initial,target);
  const aligned = length(normal)<1e-10 ? arm.shoulder :
    rotate(arm.shoulder,normalize(normal),Math.atan2(length(normal),dot(initial,target)));
  const towards = normalize(target);
  const at = radians => {
    const shoulder = rotate(aligned,towards,radians);
    const elbow = m4.mul(shoulder,hinge);
    return { shoulder, elbow, wrist:m4.mul(elbow,lower) };
  };
  const start = -side*(contact.pinch?.swivel ?? 0)*(contact.transition?.blend ?? 1)*RAD;
  return swivel(at(start),fits,delta => at(start+delta),side);
}
