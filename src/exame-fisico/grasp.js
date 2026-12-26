import { RAD, chain, clamp, lerp, m4, v3, smooth } from '../manobras-vestibulares/math.js';
import { ANATOMY, ANATOMICAL_MODEL, FINGER, fingerChain } from './anatomy.js';
import { thumbFrames } from './extremities.js';
import { preserveVolume, updateNormals } from './skinning.js';
import { holdElbowContact } from './flexures.js';
import { supportContact } from './limb-contact.js';
import { limbCollision, torsoClearance } from './geometry.js';
import { limitWrist, shoulderFits, swivel } from './grip-ik.js';
import { validateFittedContact } from './pose.js';
import { closeGrip, fitGrip, GripSkin } from './grip-skin.js';
import { wrappedArm } from './wrap.js';
import { ContactField } from './contact-field.js';
import { bearingSkin, supportForearm } from './forearm-contact.js';

const { add, sub, scale, dot, normalize } = v3;
const origin = matrix => matrix.slice(12, 15);
const clearance = .0008;
const seatTravel = .029;

// A compact copy of the rig influences for contact iterations only. Keep
// the palm, thumb and four independently articulated fingers identifiable.
function handSkin(model, side) {
  const suffix = side < 0 ? '.R' : '.L';
  const groups = model.bones.map(({ name }) => {
    if (!name.endsWith(suffix)) return -1;
    if (/^(elbow|forearmMid|wrist|metacarpal\d)\./.test(name)) return 0;
    if (name.startsWith('thumb')) return 1;
    return name.startsWith('finger') ? 2+Number(name[6]) : -1;
  });
  const vertices = [], parts = [], positions = [], weights = [], joints = [], sleeve = [];
  const map = new Int32Array(model.materials.length).fill(-1);
  for (let i = 0, j = 0; j < model.joints.length; i += 3, j += 4) {
    const group = groups[model.joints[j]];
    if (group < 0 || model.detail[j+3] !== 1) continue;
    const y = model.detail[j+1];
    if (y < .104) sleeve.push(i, smooth(clamp((.104-y)/.112, 0, 1)));
    if (y > -.018) continue;
    map[j/4] = positions.length;
    vertices.push(i);
    parts.push(group);
    positions.push(...model.positions.subarray(i, i+3));
    joints.push(...model.joints.subarray(j, j+4));
    weights.push(...model.weights.subarray(j, j+4));
  }
  const edges = [], triangles = [];
  for (let i = 0; i < model.indices.length; i += 3) {
    const tri = [0, 1, 2].map(j => map[model.indices[i+j]]);
    if (tri.every(v => v >= 0)) triangles.push(tri[0]/3, tri[1]/3, tri[2]/3);
    for (let j = 0; j < 3; j++) {
      const a = tri[j], b = tri[(j+1)%3];
      if (a >= 0 && b > a) edges.push(a, b);
    }
  }
  const world = new Float32Array(positions.length);
  const local = new Float32Array(positions);
  const skin = { joints: new Uint8Array(joints), weights: new Uint8Array(weights) };
  const pose = (wrist, opposition, curl) => {
    const thumb = thumbFrames(wrist, side, opposition);
    const shaft = m4.mul(wrist, m4.translation(0, ANATOMY.forearm, 0));
    const frames = { thumbMeta:thumb.metacarpal, thumb0:thumb.cmc, thumb1: thumb.mcp, elbow: shaft, forearmProx: shaft, forearmMid: shaft };
    for (let i = 0; i < 4; i++) {
      const {meta,joints}=fingerChain({wrist,curl},side,0,i);
      frames['metacarpal'+i]=meta;
      joints.forEach((frame, j) => { frames['finger'+i+'_'+j] = frame; });
    }
    const transforms = model.bones.map(b => m4.mul(frames[b.name.split('.')[0]] ?? wrist, b.inverse));
    preserveVolume(skin, transforms, local, world);
  };
  return { vertices, parts, edges, world, pose, sleeve, triangles, reverse: new ContactField(world.length),
    bearing: bearingSkin(model, side) };
}

function measure(field, hand, detailed) {
  const { world: p, parts, edges } = hand;
  const pads = Array.from({ length: 6 }, () => ({ depth: -Infinity }));
  const test = (x, y, z, part) => {
    const depth = field.depth(x, y, z);
    if (depth > pads[part].depth) {
      pads[part].depth = depth;
      pads[part].point = [x, y, z];
    }
  };
  for (let i = 0; i < p.length; i += 3) test(p[i], p[i+1], p[i+2], parts[i/3]);
  if (detailed) for (let i = 0; i < edges.length; i += 2) {
    const a = edges[i], b = edges[i+1];
    test((p[a]+p[b])/2, (p[a+1]+p[b+1])/2, (p[a+2]+p[b+2])/2, parts[a/3]);
  }
  return pads;
}

// Approach relative to the protocol's wrist frame. Mirror the radial and
// axial angles. The direction of withdrawal may differ from the force arrow.
function approach(contact, { wrist }) {
  const { side, seat, transition } = contact;
  const setup = spec => {
    const { seat } = spec;
    const angle = Math.asin(clamp(dot(wrist.slice(4, 7), spec.normal), -1, 1));
    const n = seat?.axis;
    const normal = n ? normalize([-side*n[0], n[1], n[2]]) : spec.normal;
    const offset = seat?.lateral
      ? sub(add(origin(spec.surface.frame), scale(normal, spec.surface.radii[0])), spec.position)
      : [0, 0, 0];
    return { normal, offset, angles: seat?.angles ?? [0, 0, spec.fingertip ? 0 : clamp(angle, -.62, .62)] };
  };
  let { normal, offset, angles } = setup(contact);
  if (transition && (seat || transition.from.seat)) {
    const { from, blend } = transition;
    const prior = setup(from);
    const mix = (a, b) => a.map((v, i) => lerp(v, b[i], blend));
    angles = mix(prior.angles, angles);
    offset = mix(prior.offset, offset);
    const arc = 4*blend*(1-blend);
    // Clear the heel with the forearm on the way to the medial malleolus.
    if (seat?.heelClearance) offset[2] += seat.heelClearance*arc;
    if (from.seat?.lateral) {
      // Withdraw laterally and lift clear of the crossed leg before
      // turning the palm over. The support moves continuously to the knee.
      offset[0] += side*0.17*arc*(1-blend)**3;
      offset[1] += 0.125*arc;
      offset[2] += 0.19*arc;
      normal = normalize(add(mix(prior.normal, contact.referenceNormal), scale([0, .35, 2], arc)));
    } else if (from.seat?.axis || seat?.axis) {
      normal = normalize(mix(prior.normal, normal));
      if (seat?.aroundFoot) {
        offset[2] += .09*arc;
        normal = normalize(add(scale(normal, 1-arc), [0, 0, arc]));
      }
    }
  }
  const [z, y, x] = angles;
  const frame = chain(wrist, m4.rz(-side*z), m4.ry(-side*y), m4.rx(x));
  // Keep the wrist anchored when the same forearm is also supporting a limb.
  const pivot = seat?.fixedWrist ? [0, 0, 0] : [0, -(contact.reach || .065), contact.padding ?? .02];
  const position = add(contact.position, offset);
  const at = add(m4.point(wrist, pivot), offset);
  frame.splice(12, 3, ...sub(at, m4.direction(frame, pivot)));
  return { wrist: frame, normal, position };
}

function settleHand(field, hand, patient, limb, contact, opposition, seat = approach(contact, limb)) {
  const { wrist, normal, position } = seat;
  field.project(patient, position, normal, contact.seat?.maxHeight);
  const curl = Array(4).fill(limb.grip);
  // Close each digit until the pad meets the surface. Keep prescribed
  // fingertip poses and the open hand during approach.
  // Fade out the old hold as the hand lifts and seat the next one
  // gradually. Only an established contact applies pressure.
  const travel = contact.mcmurrayInterline ? ANATOMICAL_MODEL.examinerInteractions.mcmurray.transferLiftM : .08;
  const liftOff = contact.transition ? travel * Math.sin(Math.PI * contact.transition.blend) : 0;
  const seating = contact.seating ?? Math.max(0, 1 - liftOff/seatTravel) ** 2;
  if (!contact.fingertip && seating > 0) {
    const high = Array(4).fill(Math.min(.6, limb.grip+.19));
    curl.fill(Math.min(limb.grip, high[0]));
    const low = Array(4).fill(0);
    for (let step = 0; step < 6; step++) {
      hand.pose(wrist, opposition, curl);
      const pads = measure(field, hand, false);
      const palm = Math.max(-.01, pads[0].depth, pads[1].depth);
      for (let i = 0; i < 4; i++) {
        if (pads[i+2].depth > palm) high[i] = curl[i];
        else low[i] = curl[i];
        // End on the last admissible sample. A midpoint can put a fingertip
        // on the far side of a ridge and lift the whole hand for one frame.
        curl[i] = step === 5 ? low[i] : (low[i]+high[i])/2;
      }
    }
    // The webbing between neighbouring knuckles limits differential
    // flexion. Only open the more flexed digit so the other stays clear.
    const web = .14;
    for (let i = 1; i < 4; i++) curl[i] = Math.min(curl[i], curl[i-1]+web);
    for (let i = 2; i >= 0; i--) curl[i] = Math.min(curl[i], curl[i+1]+web);
    for (let i = 0; i < 4; i++) curl[i] = lerp(limb.grip, curl[i], seating);
  }
  hand.pose(wrist, opposition, curl);
  const depth = Math.max(...measure(field, hand, true).map(p => p.depth));
  const lift = contact.seat?.fixedWrist ? 0 : clamp(depth+clearance, -seatTravel*seating, .069);
  wrist.splice(12, 3, ...add(origin(wrist), scale(normal, lift)));
  return { wrist, curl, normal, position, hand, contact };
}

// The wrist blends two bones. Resolve the remaining error on the *posed*
// triangles, sharing a few millimetres of compliance between the two skins.
function compress(field, patient, world, { hand, normal, position, contact }, effort, rest) {
  field.project(patient, position, normal, contact.seat?.maxHeight);
  for (let i = 0; i < hand.vertices.length; i++) {
    const v = hand.vertices[i];
    for (let j = 0; j < 3; j++) hand.world[3*i+j] = world[v+j];
  }
  const pads = measure(field, hand, true);
  let depth = Math.max(...pads.map(p => p.depth));
  // These are visual compliance distances in metres, not force estimates.
  const load = contact.role === 'support' ? .5 : effort;
  const pressure = contact.established ? (contact.fingertip ? .002 : .003) * (.75+load) : 0;
  if (pressure && depth > -.008 && depth < .012) {
    const active = [];
    for (const p of pads) {
      const load = smooth(clamp(1-(depth-p.depth)/.009, 0, 1));
      if (!load) continue;
      active.push({ load, radius: p === pads[0] ? .039 : .023, point: add(p.point, scale(normal, p.depth)) });
    }
    field.press(patient, active, pressure, rest);
  }
  depth = field.separation(hand, patient.positions);
  const correction = clamp(depth+.00025, contact.established ? -.007 : 0, .009);
  for (let i = 0; i < hand.sleeve.length; i += 2) {
    const v = hand.sleeve[i], move = correction*hand.sleeve[i+1];
    for (let j = 0; j < 3; j++) world[v+j] += move*normal[j];
  }
  return scale(normal,correction);
}

// Rotate the elbow around the shoulder-to-wrist line, keeping both ends
// fixed. Resist large changes of the planned pose and allow skin compliance.
function supportArm(seatArm, skeleton, contact, wrist, { positions }) {
  const limb = skeleton.limbs[contact.side];
  const arm = seatArm(limb, wrist), at = origin(wrist);
  const near = [];
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]-at[0], y = positions[i+1]-at[1], z = positions[i+2]-at[2];
    if (x*x+y*y+z*z < .265**2) near.push(x, y, z);
  }
  // In transit there is no fixed load. Prefer the planned elbow arc
  // over jumping between two local minima near the patient's knuckles.
  const t = contact.transition?.blend ?? 0;
  const swivelCost = .0007 + .06*smooth(clamp(Math.min(t,1-t)/.04, 0, 1));
  const cost = ({ elbow }, angle) => {
    let error = 0;
    for (let i = 0; i < near.length; i += 3) {
      const x = near[i], y = near[i+1], z = near[i+2];
      const t = x*elbow[4]+y*elbow[5]+z*elbow[6];
      if (t < 0 || t > ANATOMY.forearm) continue;
      const r = .027 + .013*clamp(t/.16, 0, 1);
      const d2 = x*x+y*y+z*z-t*t;
      // The palm and wrist are already seated. A contact very close to
      // that pivot has almost no leverage to turn the elbow. Let the skin
      // solver handle that patch instead of flipping between elbow poles.
      if (d2 < r*r) {
        const leverage = smooth(clamp((t-.02)/.045, 0, 1));
        error += leverage * (r-Math.sqrt(Math.max(0, d2)))**2;
      }
    }
    return error + swivelCost*angle*angle;
  };
  let score = cost(arm, 0), angle = 0;
  if (score > 1e-7) for (const step of [.08, .012, .002]) {
    const start = angle;
    for (let i = -5; i <= 5; i++) {
      if (!i) continue;
      const a = start+i*step, candidate = seatArm(limb, wrist, a), test = cost(candidate, a);
      // An invalid shoulder rotation can win the clearance search on the
      // opposite side of the arm. Clamping it afterwards flips the elbow
      // even while the wrist barely moves. Stay on a feasible solution.
      if (test < score && shoulderFits(skeleton.root, candidate.shoulder, contact.side)) {
        score = test;
        angle = a;
      }
    }
  }
  return seatClearArm(seatArm, skeleton, contact, wrist, angle);
}

// The palm has moved away from its planned target. Keep it on the same
// patch of skin and use the remaining elbow swivel to clear both torsos.
function seatClearArm(seatArm, skeleton, contact, wrist, preferred = 0) {
  const limb = skeleton.limbs[contact.side];
  // With two points of support on one arm, elbow swivel would move
  // the forearm away from its bearing on the distal humerus.
  if (skeleton.contacts.some(c => c.side === contact.side && c.part === 'forearm')) preferred = 0;
  const at = pole => seatArm(limb, wrist, pole);
  const fits = arm => {
    if (!shoulderFits(skeleton.root, arm.shoulder, contact.side)) return false;
    if (contact.elbowBelow !== undefined && arm.shoulder[13]-arm.elbow[13] < contact.elbowBelow) return false;
    if (contact.forearmForwardMinimumM !== undefined &&
        dot(sub(origin(wrist), origin(arm.elbow)), contact.forearmForwardAxis) < contact.forearmForwardMinimumM) return false;
    if (contact.target === 'oppositeShoulder') {
      const posed = {...skeleton, limbs:{...skeleton.limbs, [contact.side]:arm}};
      if (limbCollision(posed, skeleton.patientSkeleton)) return false;
    }
    const tolerance = ANATOMICAL_MODEL.validationTolerances.torsoPenetrationM;
    return skeleton.collisionVolumes.every(volume => torsoClearance(arm, [volume]) >= -tolerance);
  };
  return swivel(at(preferred), fits, delta => at(preferred+delta), contact.side);
}

function alignWrist(arm, side) {
  const { wrist, elbow } = arm;
  const hand = wrist.slice(4,7), forearm = elbow.slice(4,7);
  const angle = Math.acos(clamp(dot(hand, forearm), -1, 1));
  const excess = angle - ANATOMICAL_MODEL.validationTolerances.examinerWristAxisDegrees * RAD;
  if (excess > 1e-8) {
    const axis = normalize(v3.cross(hand, forearm));
    const c = Math.cos(excess), s = Math.sin(excess);
    for (const i of [0,4,8]) {
      const basis = wrist.slice(i,i+3);
      const turned = add(scale(basis, c), scale(v3.cross(axis, basis), s));
      wrist.splice(i, 3, ...add(turned, scale(axis, dot(axis, basis)*(1-c))));
    }
  }
  return limitWrist(arm,side) || excess > 1e-8;
}

// During loading or when the GLB cannot be used, seat the simplified
// hands against the segment cores using the same reach and wrist limits.
export function schematicContact(skeleton, seatArm) {
  const limbs = { ...skeleton.limbs }, fitted = { ...skeleton, limbs };
  const seats = {};
  function settle(side) {
    const { wrist, contact } = seats[side];
    const arm = seatClearArm(seatArm, skeleton, contact, wrist);
    alignWrist(arm, side);
    limbs[side] = { ...arm, thumb: thumbFrames(wrist, side, skeleton.maneuverId === 'mcmurray' ? 0 : .35) };
  }
  for (const contact of skeleton.contacts) {
    if (contact.part !== 'hand' || contact.pincer || contact.tap) continue;
    const { side } = contact;
    const arm = wrappedArm(skeleton, limbs[side], contact);
    if (arm) { limbs[side] = arm; continue; }
    seats[side] = { ...approach(contact, limbs[side]), contact };
    settle(side);
  }
  for (let i = 0; i < 8; i++) {
    const hit = limbCollision(fitted, skeleton.patientSkeleton);
    if (!hit || !seats[hit.side]) break;
    const { wrist, normal } = seats[hit.side];
    wrist.splice(12, 3, ...add(origin(wrist), scale(normal, .002-hit.gap)));
    settle(hit.side);
  }
  return validateFittedContact(fitted);
}

export function contactSolver(model, mhrHands = false) {
  const hands = { '-1': handSkin(model, -1), 1: handSkin(model, 1) };
  let field, patch, rest, lastPatient, lastVersion;
  return (skeleton, { target: patient, seatArm, effort }) => {
    field ??= new ContactField(patient.positions.length);
    // The timeline can ask for the examiner twice on the same patient pose.
    // Start each solve from the unloaded surface even in that case.
    if (patient === lastPatient && patient.version === lastVersion) {
      patient.positions.set(rest);
      updateNormals(patient);
    } else {
      if (rest?.length !== patient.positions.length) rest = new Float32Array(patient.positions.length);
      rest.set(patient.positions);
    }
    const limbs = { ...skeleton.limbs }, grips = [];
    const opposition = skeleton.maneuverId === 'mcmurray' ? 0 : .35;
    for (const c of skeleton.contacts) {
      // A pinch straddles its target. A single outward sweep would lift
      // both pads onto the same side of the held digit.
      if (c.part !== 'hand' || c.pincer) continue;
      const s = c.side, limb = limbs[s];
      if (c.tap) {
        // Seat the striking pose once along the normal. Keep the same
        // offset on the upswing so the solver never pulls the finger back.
        const { referencePosition: target, normal } = c;
        field.project(patient, target, normal);
        const wrist = [...limb.wrist];
        const depth = field.depth(...target);
        // Effective pulp beyond the terminal joint on each hand mesh.
        // At the wrist crease the MHR pulp projects beyond the analytic
        // fingertip radius when the distal phalanx strikes obliquely.
        const pad = mhrHands ? FINGER.radii[2] + .0021 : .002;
        const shift = clamp(depth + pad, -seatTravel, seatTravel);
        wrist.splice(12, 3, ...add(origin(wrist), scale(normal, shift)));
        const arm = seatArm(limb, wrist);
        limbs[s] = { ...arm, thumb: thumbFrames(arm.wrist, s, limb.thumb.opposition) };
        continue;
      }
      // These paths are fitted to HM08. The legacy clothed triangle
      // mesh has a different palm and needs its own adaptive seat.
      const wrapped = (model.quads || c.supportSurface==='thumb') && wrappedArm(skeleton, limb, c);
      if (wrapped) {
        fitGrip(patch ??= new GripSkin(patient),patient,wrapped,c);
        limbs[s] = wrapped;
        grips.push({ hand:hands[s], contact:c, wrapped });
        continue;
      }
      const seat = !model.quads && c.seat?.compact
        ? { ...c, seat: { ...c.seat, ...c.seat.compact } } : c;
      let grip = settleHand(field, hands[s], patient, limb, seat, opposition);
      let arm = supportArm(seatArm, skeleton, c, grip.wrist, patient);
      for (let i = 0; i < 2 && alignWrist(arm, s); i++) {
        grip = settleHand(field, hands[s], patient, limb, seat, opposition, grip);
        arm = supportArm(seatArm, skeleton, c, grip.wrist, patient);
      }
      alignWrist(arm, s);
      grips.push(grip);
      limbs[s] = { ...arm, curl: grip.curl, thumb: thumbFrames(arm.wrist, s, opposition) };
    }
    const fitted = validateFittedContact({ ...skeleton, limbs });
    return {
      skeleton: fitted,
      resolve(world, onHandSeat) {
        const support = () => {
          for (const { contact: { side }, hand } of grips) supportForearm(patient, world, hand.bearing, limbs[side]);
        };
        support();
        for (const grip of grips) {
          if (grip.wrapped) closeGrip(patch ??= new GripSkin(patient), patient, world, grip, fitted, effort);
          else {
            const delta=compress(field, patient, world, grip, effort, rest);
            onHandSeat?.(grip.contact.side,delta);
          }
        }
        // The wrist belongs to both regions. Re-check the forearms after
        // the palm has settled and the terminal rings have moved.
        support();
        supportContact({ positions:world, detail:model.detail, quads:model.quads }, patient, fitted);
        holdElbowContact(patient);
        updateNormals(patient);
        patient.version++;
        lastPatient = patient;
        lastVersion = patient.version;
      },
    };
  };
}
