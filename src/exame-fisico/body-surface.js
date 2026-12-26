import { RAD, chain, clamp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';
import { ANATOMY, FINGER } from './anatomy.js';

const ramp = (low, high, value) => smooth(clamp((value - low) / (high - low), 0, 1));
const hat = (value, sample, interval) => Math.max(0, 1 - Math.abs(value - sample) / interval);

const axis = (frame, at) => frame.slice(at, at+3);
const bend = (a, b) => Math.acos(clamp(v3.dot(axis(a, 4), axis(b, 4)), -1, 1)) / RAD;
const roll = (swing, child) => Math.atan2(-v3.dot(axis(swing, 8), axis(child, 0)),
  v3.dot(axis(swing, 0), axis(child, 0)));

// The contact solver returns world matrices. Recover the local X-Z-Y
// channels that drive the same sculpted poses as the prescribed angles.
function localAngles(parent, child, side, shoulder) {
  const up = axis(child, 4);
  const lateral = v3.dot(axis(parent, 0), up);
  const forward = -v3.dot(axis(parent, 8), up);
  const plane = shoulder ? Math.min(40 * RAD, Math.atan2(Math.max(0, side*lateral),
    Math.max(.18, forward))) * ramp(0, .42, forward) : 0;
  const base = m4.mul(parent, m4.ry(-side * plane));
  const flex = Math.atan2(-v3.dot(axis(base, 8), up), v3.dot(axis(base, 4), up));
  const abd = -Math.asin(clamp(v3.dot(axis(base, 0), up), -1, 1));
  const swing = chain(base, m4.rx(-flex), m4.rz(abd));
  const twist = roll(swing, child);
  return [flex / RAD, side * abd / RAD, side * twist / RAD, plane / RAD];
}

function solvedAngles({ root, pelvisFrame }, limb, side, forearm) {
  const [shF, shA, shR, shP] = localAngles(root, limb.shoulder, side, true);
  const [hF, hA, hR] = localAngles(pelvisFrame ?? root, limb.hip, side, false);
  const wFlex = Math.atan2(-v3.dot(axis(forearm, 8), axis(limb.wrist, 4)),
    v3.dot(axis(forearm, 4), axis(limb.wrist, 4))) / RAD;
  return { shF, shA, shR, shP, hF, hA, hR, wFlex,
    elbow: bend(limb.shoulder, limb.elbow), knee: bend(limb.hip, limb.knee) };
}

// Both skin and fabric must follow the same line from socket to elbow.
// Cache each vertex's fraction of the glide, independent of axial twist.
export function armWeights({ bones, joints, weights, positions, detail }) {
  const upper = bones.map(b => /^(shoulder(Cap)?|upperArmSwing|twist[0-3])\./.test(b.name));
  const list = [];
  for (let i = 0, v = 0; i < joints.length; i += 4, v += 3) {
    let influence = 0;
    for (let j = i; j < i+4; j++) if (upper[joints[j]]) influence += weights[j];
    const x = positions[v], y = positions[v+1];
    const sleeve = Math.floor(detail[i+3]) === 2 ?
      ramp(.106, .204, Math.abs(x)) * ramp(.323, .402, y) : 0;
    if (x === 0 || (!influence && !sleeve)) continue;
    const t = 1 - (ANATOMY.shoulderHeight - y) / ANATOMY.upperArm;
    list.push(v, Math.sign(x), clamp(t, 0, 1) * influence / 255, sleeve);
  }
  return new Float32Array(list);
}

export function alignSleeves(list, poses, world) {
  for (let i = 0; i < list.length; i += 4) {
    const { glide, socket, direction, ease } = poses[list[i+1]];
    const v = list[i], w = list[i+2];
    if (glide) for (let j = 0; j < 3; j++) world[v+j] += w * glide[j];
    const weight = list[i+3] * ease;
    if (!weight) continue;
    // Limit excess fabric around the lifted deltoid along the humerus.
    // Keep the chest panel, the underarm seam and the cuff unconstrained.
    const x = world[v]-socket[0], y = world[v+1]-socket[1], z = world[v+2]-socket[2];
    const t = Math.max(0, x*direction[0] + y*direction[1] + z*direction[2]);
    const dx = x-t*direction[0], dy = y-t*direction[1], dz = z-t*direction[2];
    const radius = Math.sqrt(dx*dx + dy*dy + dz*dz);
    const target = .059 - .006 * ramp(.025, .163, t);
    if (radius <= target) continue;
    const pull = weight * (1 - target/radius);
    world[v] -= pull * dx;
    world[v+1] -= pull * dy;
    world[v+2] -= pull * dz;
  }
}

// Same local axes as the Blender controls in scripts/manequim/correctives.py.
// A free arm moves as a unit with the scapula. For supported movements
// taper that glide along the upper arm to retain elbow and wrist contacts.
export function tissueFrames(frames, skeleton, limb, side, suffix, grip) {
  const { root } = skeleton;
  const angles = limb.angles ?? solvedAngles(skeleton, limb, side, frames['elbow' + suffix]);
  const { shF, shA, shR, shP, hR } = angles;
  const flex = -shF * RAD, abd = side * shA * RAD;
  const cosine = Math.cos(flex) * Math.cos(abd), rise = 1 - cosine;
  const forward = Math.sin(flex) * Math.cos(abd), hang = ramp(.6, 1, cosine);
  const clavicle = chain(root, m4.translation(side * .024, .524, .042),
    m4.rz(side * .106 * rise), m4.ry(side * .21 * forward));
  const scapula = chain(clavicle, m4.translation(side * .138, -.032, -.057),
    m4.rx(-.099 * rise), m4.rz(side * .39 * rise), m4.ry(side * .17 * forward));
  const socket = v3.add(m4.point(scapula, [side * .06, .007, .015]),
    m4.direction(root, [-side * (.016 * rise + .019 * hang), -.010 * rise, .019 * hang]));
  const plane = m4.mul(root, m4.ry(-side * shP * RAD));
  const anchor = limb.shoulder.slice(12, 15);
  plane.splice(12, 3, ...(limb.freeArm ? socket : anchor));
  if (limb.freeArm) {
    const glide = m4.translation(...v3.sub(socket, anchor));
    for (const name of ['shoulder', 'elbowSurface', 'elbow', 'forearmProx', 'forearmMid', 'wrist', 'thumbMeta', 'thumb0', 'thumb1']) {
      frames[name + suffix] = m4.mul(glide, frames[name + suffix]);
    }
    for (let i = 0; i < 4; i++) {
      const bone='metacarpal'+i+suffix;
      frames[bone]=m4.mul(glide,frames[bone]);
      for (let j = 0; j < 3; j++) {
        const name = 'finger' + i + '_' + j + suffix;
        frames[name] = m4.mul(glide, frames[name]);
      }
    }
  }
  const swing = chain(plane, m4.rx(flex), m4.rz(abd));
  frames['clavicle' + suffix] = clavicle;
  frames['scapula' + suffix] = scapula;
  frames['shoulderCap' + suffix] = chain(plane, m4.rx(.30 * forward), m4.rz(side * .32 * Math.acos(cosine)));
  frames['upperArmSwing' + suffix] = m4.mul(swing, m4.ry(side * flex));
  // Preserve the path of authored angles across a half-turn. Only the
  // contact solver supplies a final orientation without a winding.
  const delta = side * (shR * RAD - flex);
  const twist = limb.angles ? delta : Math.atan2(Math.sin(delta), Math.cos(delta));
  for (let i = 0; i < 4; i++) {
    const t = (i + 1) / 5;
    frames['twist' + i + suffix] = m4.mul(swing, m4.ry(side * flex + t * twist));
  }
  frames['hipSwing' + suffix] = m4.mul(limb.hip, m4.ry(-side * hR * RAD));
  // The palm arch travels with the hand. Pressure affects only the skin.
  const direction = v3.normalize(v3.sub(axis(frames['elbow' + suffix], 12), socket));
  const adduction = ramp(0, 8, -shA);
  const frontFold = Math.max(adduction, ramp(22, 36, shP) * ramp(20, 65, shF));
  const backFold = ramp(18, 54, -shF);
  const ease = .65 * ramp(.06, .8, rise) * (1 - ramp(1.3, 1.9, rise));
  return { ...angles, rise, forward, armTwist: twist, grip, socket, direction, ease, frontFold, backFold, adduction,
    glide: limb.freeArm ? null : v3.sub(socket, anchor) };
}

// Fit the skin across the wrist without moving the palm or the finger
// sockets. A rotating point blend makes the inner skin turn back on
// itself in deep extension. Sweep the bind sections around a fillet
// tangent to both shafts, preserving their width and depth.
export function wristFit({positions:p,bones,joints,weights},firstVertex=0) {
  const height=ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm;
  const patches=[];
  const shaft=bones?.map(b=>/^(elbow|forearmMid|wrist)\./.test(b.name));
  for(const s of [-1,1]) {
    const vertices=[];
    const suffix=s<0?'.R':'.L';
    for(let i=3*firstVertex,j=4*firstVertex;i<p.length;i+=3,j+=4) {
      const y=p[i+1]-height;
      if(Math.abs(y)>.06 || s*p[i]<.15)continue;
      // A detached hand patch starts at its own wrist ring and has no
      // forearm weights. The same falloff still protects its first ray.
      let w=shaft?0:255;
      if(shaft)for(let n=j;n<j+4;n++)if(shaft[joints[n]])w+=weights[n];
      const x=p[i]-s*ANATOMY.shoulderWidth/2;
      if(!w)continue;
      // Keep the radial wrist ring continuous in deep flexion. Release
      // it towards the first metacarpal only beyond the carpal crease.
      const weight=1-ramp(-.009,-.042,y)*(1-ramp(.12,.88,w/255)*(1-ramp(.020,.037,s*x)));
      if(weight)vertices.push({i,x,y,z:p[i+2],weight});
    }
    patches.push({suffix,vertices});
  }
  return (frames,world)=>{
    for(const {vertices,suffix} of patches) {
      const arm=frames['elbow'+suffix],hand=frames['wrist'+suffix];
      const cosine=clamp(v3.dot(axis(arm,4),axis(hand,4)),0,1);
      if(cosine>.999999)continue;
      // The span grows at the end of flexion to leave room for the
      // compressed side. Its limits are inside the original forearm
      // and the palm heel; it never reaches the MCP row.
      const h=.034+.024*(1-cosine);
      for(const {i,x,y,z,weight} of vertices) {
        if(Math.abs(y)>=h)continue;
        const t=.5-.5*y/h,u=1-t;
        const w=weight*ramp(1,.58,Math.abs(y)/h)*ramp(1,.997,cosine);
        // Tangent of the quadratic centreline. Re-orthogonalise the
        // radial direction so simultaneous deviation cannot shear a ring.
        let u0=u*arm[4]+t*hand[4],u1=u*arm[5]+t*hand[5],u2=u*arm[6]+t*hand[6];
        const norm=1/Math.sqrt(u0*u0+u1*u1+u2*u2);
        u0*=norm;u1*=norm;u2*=norm;
        let r0=u*arm[0]+t*hand[0],r1=u*arm[1]+t*hand[1],r2=u*arm[2]+t*hand[2];
        const dot=r0*u0+r1*u1+r2*u2;
        r0-=dot*u0;r1-=dot*u1;r2-=dot*u2;
        const scale=1/Math.sqrt(r0*r0+r1*r1+r2*r2);
        r0*=scale;r1*=scale;r2*=scale;
        const a=h*u*u,b=h*t*t;
        world[i]+=w*(hand[12]+a*arm[4]-b*hand[4]+x*r0+z*(r1*u2-r2*u1)-world[i]);
        world[i+1]+=w*(hand[13]+a*arm[5]-b*hand[5]+x*r1+z*(r2*u0-r0*u2)-world[i+1]);
        world[i+2]+=w*(hand[14]+a*arm[6]-b*hand[6]+x*r2+z*(r0*u1-r1*u0)-world[i+2]);
      }
    }
  };
}

// Compress the surface at the mattress. Taper the correction beyond its
// edges so a hanging head or foot can move below the top of the couch.
export function supportSurface({ positions, detail }, { center, size, heelLift, padding = 0 }, lateral) {
  const top = center[1] + size[1] / 2;
  for (let i = 0, j = 0; i < positions.length; i += 3, j += 4) {
    // Raise the foot with its shoe, blending into the shin below the knee.
    if (heelLift && detail[j+1] < -.42) {
      positions[i+1] += heelLift[Number(detail[j] > 0)] * ramp(-.42, -.68, detail[j+1]);
    }
    let gap = positions[i+1] - top - padding;
    if (gap > (lateral ? .22 : .03)) continue;
    const edge = Math.max(Math.abs(positions[i] - center[0]) - size[0] / 2,
      Math.abs(positions[i+2] - center[2]) - size[2] / 2);
    if (edge > .025) continue;
    const initial = gap;
    if (lateral) {
      // Let the dependent shoulder bear weight over a broad contact area.
      const y = detail[j+1];
      gap += .082 * ramp(.22, .435, y) * (1 - ramp(.51, .65, y)) * (1 - ramp(.01, .22, gap));
    }
    const skin = .5 * (gap + Math.sqrt(gap*gap + .000036));
    gap += (skin - gap) * (1 - ramp(.008, .03, gap));
    positions[i+1] += (gap - initial) * (1 - ramp(0, .025, edge));
  }
}

// Interpolate the sampled grid in fit.py. The last abduction interval
// spans 90–120°, mapped to the same width as the preceding intervals.
function influence({ kind, f, a, p }, pose) {
  switch (kind) {
    case 'shoulder': {
      const lateral = Math.abs(pose.shA);
      const u = Math.min(135, Math.max(lateral, lateral * 1.5 - 45));
      return hat(clamp(pose.shF, 0, 180), f, 45) * hat(u, a === 120 ? 135 : a, 45)
        * hat(clamp(pose.shP, -40, 40), p, 40);
    }
    case 'hip':
      return hat(Math.min(110, pose.hF), f, 55) * hat(clamp(pose.hA, 0, 25), a, 25)
        * hat(clamp(pose.hR, 0, 30), p, 30);
    case 'lift': return pose.rise / 2;
    case 'axilla': return Math.max(pose.adduction, pose.backFold);
    case 'hem': return ramp(.47, 1.94, pose.hF * RAD);
    case 'biceps': {
      const flex = (1 - Math.cos(clamp(1.6 * pose.elbow * RAD, 0, Math.PI))) / 2;
      return flex * (.47 + .53*pose.supination);
    }
    case 'elbow': return ramp(.32, 145 * RAD, pose.elbow * RAD);
    case 'knee': return ramp(.32, 140 * RAD, pose.knee * RAD);
    case 'wrist': return ramp(.32, 95 * RAD, f * pose.wFlex * RAD);
    case 'finger': {
      const [base, middle] = FINGER.flexionDegrees;
      return ramp(1.15, 2.85, (base + middle) * pose.grip * RAD);
    }
    default: throw new Error('Correção desconhecida na malha do manequim.');
  }
}

export function correctPose(model, poses, local) {
  local.set(model.positions);
  for (const key of model.correctives) {
    const weight = influence(key, poses[key.side]) * .00001;
    if (!weight) continue;
    const { vertices, delta, start } = key;
    for (let i = 0, d = 0; i < vertices.length; i++, d += 3) {
      const j = (start + vertices[i]) * 3;
      local[j] += delta[d] * weight;
      local[j+1] += delta[d+1] * weight;
      local[j+2] += delta[d+2] * weight;
    }
  }
}
