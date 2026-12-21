import { RAD, chain, clamp, m4, smooth, v3 } from './math.js';
import { ANATOMY } from '../exame-fisico/anatomy.js';
import { HEAD_BIND } from '../exame-fisico/head.js';
import { footRays, thumbFrames } from '../exame-fisico/extremities.js';

// +X is the patient's left at the start. +Z points to the foot of the couch.
export const COUCH = { center: [0, .653, .6], size: [1.04, .134, 1.70] };
const [cx, cy, cz] = COUCH.center, [width, height, length] = COUCH.size;
const top = cy + height / 2;
const bounds = [cx - width / 2, cz - length / 2, cx + width / 2, cz + length / 2];
const ramp = (lo, hi, value) => smooth(clamp((value - lo) / (hi - lo), 0, 1));
const offset = m4.translation;

// Preserve the protocol's two rotations, in order. Only the lower neck takes
// part of the yaw, while each eye follows the skull with no independent motion.
export function poseTransforms(p) {
  const recline = p.recline / 90, roll = p.bodyRoll / 90;
  const rise = (1 - recline) * roll;
  const lateral = Math.sin(p.bodyRoll * RAD), lying = Math.sin(p.recline * RAD);
  const load = lateral * lying;
  // Give the dependent shoulder room as the patient rolls over the mattress.
  const x = p.rootX + .044 * Math.sin(Math.PI * rise);
  const y = p.rootY + .049 * load * (1 - ramp(0, .36, rise))
    - .017 * lying * (1 - lateral) + .015 * Math.sin(Math.PI * roll);
  const root = chain(offset(x, y, p.rootZ), m4.rx(-p.recline * RAD), m4.ry(p.bodyRoll * RAD));
  const cervical = chain(root, offset(...HEAD_BIND.neck), m4.rx(-p.neckExtension * RAD));
  const neck = m4.mul(cervical, m4.ry(-.38 * p.headYaw * RAD));
  const head = chain(cervical, offset(...v3.sub(HEAD_BIND.head, HEAD_BIND.neck)), m4.ry(-p.headYaw * RAD));
  return { root, neck, head, recline, roll, rise, lateral, lying, load };
}

// The pelvis stays on its side while the legs swing past the edge. It follows
// the trunk upright only after the feet clear the mattress. All offsets are
// local to this mesh and couch, not changes to the clinical reference angles.
export function patientSkeleton(p, frames) {
  const { root, neck, head, recline, roll, rise, lateral, lying, load } = frames;
  const tilt = (1 - ramp(.19, .94, rise)) * roll + (1 - roll) * recline;
  const angle = tilt * Math.PI / 2;
  // The fitted shirt no longer props up the lumbar region mid-roll.
  // Settle the pelvis onto the shorts, keeping both end poses unchanged.
  const sideSupport = (.029 + .0095 * lateral ** 2) * lateral * Math.sin(angle)
    - .004 * lying * Math.sin(Math.PI * roll);
  const pelvisY = top + .145 + sideSupport + (.015 - .009 * lateral) * Math.sin(2 * angle)
    + .012 * lying * (1 - lateral * lateral);
  const torso = (y, bend) => chain(offset(root[12], y, p.rootZ), m4.rx(-bend), m4.ry(p.bodyRoll * RAD));
  const pelvisFrame = torso(pelvisY, angle);
  const waistFrame = torso((pelvisY + root[13]) / 2, (angle + p.recline * RAD) / 2);
  const cranial = { neck, head };
  for (const eye of ['eye.L', 'eye.R']) {
    cranial[eye] = m4.mul(head, offset(...v3.sub(HEAD_BIND[eye], HEAD_BIND.head)));
  }

  const hipFlex = p.hipFlex + 72 * (ramp(0, .54, rise) - rise) - (4.2 + 3.5 * lying) * (1 - roll);
  const kneeFlex = p.kneeFlex + 54 * (ramp(.34, .96, rise) - rise);
  const pron = -(77 + 18 * (1 - recline));
  const turning = recline * roll;
  const limbs = {};
  for (const side of [-1, 1]) {
    // In left lateral decubitus the right forearm settles on the torso
    // and the upper knee rests on the lower one. Release both on sitting.
    const rest = side === -1 ? smooth(turning) : 0;
    // Carry the free hand over the thigh while the legs swing past
    // the edge. The supported arm, head and end poses stay fixed.
    const reach = side === -1 ? ramp(.25, .54, rise) * (1 - ramp(.66, .94, rise)) : 0;
    const forward = 10 - 21 * recline + turning * (side === 1 ? 60 : 25) + 13 * rest + 15 * reach;
    const flex = 21 - 15 * recline + turning * (side === 1 ? 49 : 65) + 4 * rest;
    const shA = 4 - 13.1 * turning + 6 * reach, hA = side * (1.9 * load + 4.8 * rest);
    const shoulder = chain(root, offset(side * ANATOMY.shoulderWidth / 2, ANATOMY.shoulderHeight, 0),
      m4.rx(-forward * RAD), m4.rz(side * shA * RAD), m4.ry(68 * rest * RAD));
    const elbow = chain(shoulder, offset(0, -ANATOMY.upperArm, 0), m4.rx(-flex * RAD), m4.ry(side * pron * RAD));
    const wrist = chain(elbow, offset(0, -ANATOMY.forearm, 0), m4.rx(-24 * rest * RAD));
    const hip = chain(pelvisFrame, offset(side * ANATOMY.hipWidth / 2, ANATOMY.hipHeight, 0),
      m4.rz(side * hA * RAD), m4.rx(-hipFlex * RAD));
    const knee = chain(hip, offset(0, -ANATOMY.thigh, 0), m4.rx(kneeFlex * RAD));
    const ankle = chain(knee, offset(0, -ANATOMY.shin, 0), m4.rx(8 * (1 - rise) * RAD), m4.ry(side * 9 * (1 - lateral) * RAD));
    limbs[side] = {
      angles: { shP: 0, shF: forward, shA, shR: side * 68 * rest, elbow: flex, wFlex: 24 * rest,
        hF: hipFlex, hA, hR: 0, knee: kneeFlex },
      shoulder, elbow, wrist, thumb: thumbFrames(wrist, side, .3), grip: null,
      hip, knee, ankle, footRays: footRays(ankle, side, 0),
    };
  }
  return { root, pelvisFrame, waistFrame, limbs, cranial, pron };
}

// Soft contact patches fade out as the segment rises and stop at the edge.
export function contactShadows({ root, pelvisFrame, limbs }, roll) {
  const shadows = [];
  const add = (frame, local, rx, rz, depth, strength) => {
    const [x, y, z] = m4.point(frame, local);
    const gap = y - top - depth;
    if (gap >= .22) return;
    shadows.push({
      geometry: 'shadow', matrix: chain(offset(x, top + .001, z), m4.ry(roll * RAD), m4.scale(rx, 1, rz)),
      color: '#364243', alpha: strength * (1 - ramp(0, .22, gap)), tag: 'room', shadowBounds: bounds,
    });
  };
  add(pelvisFrame, [0, 0, 0], .34, .34, .15, .32);
  add(root, [0, .35, 0], .4, .42, .15, .25);
  for (const limb of Object.values(limbs)) {
    add(limb.hip, [0, -.21, 0], .19, .32, .08, .23);
    add(limb.knee, [0, -.143, 0], .14, .27, .065, .20);
    add(limb.ankle, [0, 0, -.031], .096, .13, .027, .34);
    add(limb.elbow, [0, 0, 0], .14, .16, .06, .17);
    add(limb.wrist, [0, -.1, 0], .105, .134, .05, .23);
  }
  return shadows;
}
