import { constrainGrip, elbowLimit } from './grip-ik.js';
import { NEUTRAL } from './data.js';
import { pinchGrip } from './extremities.js';
import { tinelHand, tinelPulse } from './tinel.js';
import { ANATOMY, buildScene, torsoShapes, thumbFrames, footRays } from './rig.js';
import { ANATOMICAL_MODEL, FINGER, MCMURRAY_FINGER, fingerTipLocal } from './anatomy.js';
import { RAD, m4, v3, chain, place } from '../manobras-vestibulares/math.js';
import { adjustContactNormalForOccupancy, describeJointOccupancy, mcmurrayHandCollision, PoseValidationError, validateSkeleton } from './pose.js';
import { wrappedArm } from './wrap.js';
import { MCMURRAY_PATH } from './mcmurray-path.js';

const { add, sub, scale, dot, cross, normalize: unit, length } = v3;
const point = (frame, at = [0, 0, 0]) => m4.point(frame, at);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const HAWKINS_SUPPORT = Object.freeze({
  upperArmAlong: .2113,
  underAngle: 26.4,
  shoulderTilt: 42.7,
  shoulderAzimuth: 29.2,
  elbowOffset: Object.freeze([.0096, -.0429, -.0009]),
  wristArc: 231.7,
  wristTwist: 99.9,
  wristHalfWidth: .024,
  wristHalfDepth: .022,
  shoulderAngle: 19.6,
});
import { EXAMINER_CONTACTS, EXAMINER_STANCES } from './contact-protocols.js';
export { EXAMINER_CONTACTS, EXAMINER_STANCES } from './contact-protocols.js';

export function contactSites(patient, side, maneuverId) {
  const f = patient.limbs[side], other = patient.limbs[-side], root = patient.root;
  const site = (frame, at, normal) => ({ position: point(frame, at), normal: unit(m4.direction(frame, normal)) });
  const world = (position, normal) => ({ position, normal });
  const grasp = (frame, at, radii, normal) => {
    const height = Math.hypot(...radii.map((r, i) => r * normal[i]));
    const surfacePoint = add(at, radii.map((r, i) => r * r * normal[i] / height));
    return { ...site(frame, surfacePoint, normal), surface: { frame: chain(frame, m4.translation(...at)), radii } };
  };
  const rotationNormal = unit(m4.direction(f.shoulder, [side, 0, 0]));
  // Seat the palm on the dorsoradial forearm so the examiner's wrist
  // clears the patient's thumb throughout the passive arc.
  const radialSupport = [side * Math.cos(35 * RAD), 0, -Math.sin(35 * RAD)];
  const patientAnterior = unit(m4.direction(root, [0, 0, 1]));
  // The anterior support sits on the patellar dome. Avoid the tibial shaft
  // as the flexed leg turns outwards.
  const kneeAnteriorLocal = [0, 4, 8].map(offset => dot(patientAnterior, f.knee.slice(offset, offset + 3)));
  if (maneuverId === 'faber') {
    const shin = unit(sub(point(f.ankle), point(f.knee)));
    const normal = unit(sub(patientAnterior, scale(shin, .4)));
    kneeAnteriorLocal.splice(0,3,...[0,4,8].map(i => dot(normal,f.knee.slice(i,i+3))));
  }
  const toeDirection = unit(sub(f.footRays[0].toe, f.footRays[0].head));
  const toeNormal = unit(m4.direction(f.ankle, [0, -toeDirection[2], toeDirection[1]]));
  const humerusAxis = unit(sub(point(f.elbow), point(f.shoulder)));
  const underBias = [0, -Math.cos(HAWKINS_SUPPORT.underAngle * RAD), -Math.sin(HAWKINS_SUPPORT.underAngle * RAD)];
  const underNormal = unit(sub(underBias, scale(humerusAxis, dot(underBias, humerusAxis))));
  const top = (frame, radii) => {
    const normal = [0, 1, 0], localNormal = [0, 4, 8].map(offset => dot(normal, frame.slice(offset, offset + 3)));
    const height = Math.hypot(...radii.map((radius, index) => radius * localNormal[index]));
    return { ...world(point(frame, radii.map((radius, index) => radius * radius * localNormal[index] / height)), normal), surface: { frame, radii } };
  };
  const cradleNormal = unit(add(scale(unit(sub(point(f.elbow), point(f.shoulder))), .98), [0, -.2, 0]));
  const sites = {
    oppositeShoulder: top(other.shoulder, [.071, .078, .068]),
    scapula: site(root, [side * .16, .46, -.14], [0, 0, -1]),
    upperArm: site(f.shoulder, [0, -.12, .048], [0, 0, 1]),
    elbow: grasp(f.elbow, [0, 0, 0], [.039, .039, .039], [-f.elbow[1], -f.elbow[5], -f.elbow[9]]),
    elbowCradle: world(add(point(f.elbow), scale(cradleNormal, .039)), cradleNormal),
    distalUpperArm: world(add(point(f.shoulder), add(scale(humerusAxis, HAWKINS_SUPPORT.upperArmAlong), scale(underNormal, .042))), underNormal),
    lateralEpicondyle: site(f.shoulder, [side * .039, -ANATOMY.upperArm, 0], [side, 0, 0]),
    // Keep the examiner's fingers clear of the upper arm before transferring
    // from the forearm to the dorsum of the hand in Cozen.
    forearm: grasp(f.elbow, [0, maneuverId === 'cozen' ? -.16 : -.13, 0], [.034, .07, .034], [0, 0, -1]),
    distalForearm: site(f.elbow, [0, -.205, .034], [0, 0, 1]),
    distalForearmTop: world(add(point(f.elbow, [0, -.205, 0]), [0, .034, 0]), [0, 1, 0]),
    rotationResistance: world(add(point(f.elbow, [0, -.205, 0]), scale(rotationNormal, .034)), rotationNormal),
    wrist: maneuverId === 'rotacao-externa-passiva'
      ? site(f.wrist, add([0, .04, 0], scale(radialSupport, .027)), radialSupport)
      : site(f.wrist, [0, 0, .027], [0, 0, 1]),
    wristTop: top(f.wrist, [.028, .025, .023]),
    wristLateral: grasp(f.wrist, [0, 0, 0], [.028, .025, .023], [side, 0, 0]),
    hand: site(f.wrist, [0, -.068, .023], [0, 0, 1]),
    handDorsum: site(f.wrist, [0, -.068, -.023], [0, 0, -1]),
    oppositeHand: site(other.wrist, [0, -.068, .023], [0, 0, 1]),
    median: site(f.elbow, [side * .008, -.253, .03], [0, 0, 1]),
    thumb: world(f.thumb.tip, unit(m4.direction(f.wrist, [side, 0, 0]))),
    pelvis: grasp(root, [0, .008, 0], [.172, .128, .116], [side, 0, .2]),
    oppositePelvis: grasp(root, [0, .008, 0], [.172, .128, .116], [-side * .4, 0, 1]),
    greaterTrochanterLateral: grasp(f.hip, [0, 0, 0], [.083, .087, .084], [side, 0, 0]),
    thigh: site(f.hip, [side * .055, -.2, -.035], [side, 0, -1]),
    distalThigh: grasp(f.hip, [0, -.3, 0], [.069, .07, .06], [0, 0, 1]),
    distalThighAnterior: grasp(f.hip, [0, -.33, 0], [.069, .07, .06], [0, 0, 1]),
    distalThighLateral: grasp(f.hip, [0, -.32, 0], [.069, .07, .06], [side, 0, 0]),
    femoralEpicondyleLateral: site(f.hip, [side * .056, -ANATOMY.thigh + .018, 0], [side, 0, 0]),
    knee: grasp(f.knee, [0, 0, 0], [.059, .059, .059], [-f.knee[1], -f.knee[5], -f.knee[9]]),
    kneeTop: grasp(f.knee, [0, 0, 0], [.059, .059, .059], [f.knee[1], f.knee[5], f.knee[9]]),
    kneeAnterior: grasp(f.knee, [0, 0, 0], [.059, .059, .059], kneeAnteriorLocal),
    kneeMedial: grasp(f.knee, [0, 0, 0], [.059, .059, .059], [-side, 0, 0]),
    kneeLateral: grasp(f.knee, [0, 0, 0], [.059, .059, .059], [side, 0, 0]),
    shin: grasp(f.knee, [0, -.07, 0], [.043, .035, .047], [0, 0, -1]),
    shinMedial: grasp(f.knee, [0, -.07, .025], [.043, .035, .043], [-side, 0, 0]),
    shinLateral: grasp(f.knee, [0, -.07, .025], [.043, .035, .043], [side, 0, 0]),
    distalShin: site(f.knee, [0, -.29, .044], [0, 0, 1]),
    ankle: grasp(f.ankle, [0, 0, 0], [.043, .038, .047], [0, 0, -1]),
    ankleMedial: grasp(f.ankle, [0, 0, 0], [.043, .038, .047], [-side, 0, 0]),
    ankleMedialTop: grasp(f.ankle, [0, 0, 0], [.043, .038, .047], [-side, 0, 1]),
    ankleLateral: grasp(f.ankle, [0, 0, 0], [.043, .038, .047], [side, 0, 0]),
    heel: grasp(f.ankle, [0, -.046, -.008], [.038, .035, .043], [0, -1, -1]),
    heelMedial: grasp(f.ankle, [0, -.046, -.008], [.038, .035, .043], [-side, 0, 0]),
    heelLateral: grasp(f.ankle, [0, -.046, -.008], [.038, .035, .043], [side, 0, 0]),
    sole: grasp(f.ankle, [0, -.035, .038], [.046, .033, .063], [0, -1, 0]),
    heelPosterior: grasp(f.ankle, [0, -.046, -.008], [.038, .035, .043], [0, 0, -1]),
    foot: site(f.ankle, [0, .023, .14], [0, 1, 0]),
    forefootGrip: site(f.ankle, [0, -.005, .12], [0, 1, 0]),
    forefootMedial: site(f.ankle, add(f.footRays[0].head, [-side * .013, 0, 0]), [-side, 0, 0]),
    forefootLateral: site(f.ankle, add(f.footRays[4].head, [side * .013, 0, 0]), [side, 0, 0]),
    interspace: world(patient.points.interspace, unit(m4.direction(f.ankle, [0, -1, 0]))),
    hallux: world(add(f.footRays[0].toeWorld, scale(toeNormal, .016)), toeNormal),
    calf: site(f.knee, [0, -.2, -.044], [0, 0, -1]),
    malleolusMedial: site(f.ankle, [-side * .021, .005, -.045], [-side, 0, -1]),
    malleolusLateral: site(f.ankle, [side * .043, .01, -.025], [side, 0, -1]),
    navicular: site(f.ankle, [-side * .042, -.027, .075], [-side, 0, 0]),
    fifthBase: site(f.ankle, [side * .045, -.03, .072], [side, 0, 0]),
  };
  const ellipsoidOffset = (frame, radii, normal) => {
    const localNormal = [0, 4, 8].map(offset => dot(normal, frame.slice(offset, offset + 3)));
    const height = Math.hypot(...radii.map((radius, index) => radius * localNormal[index]));
    return radii.map((radius, index) => radius * radius * localNormal[index] / height);
  };
  const shoulderTilt = HAWKINS_SUPPORT.shoulderTilt * RAD, shoulderAzimuth = HAWKINS_SUPPORT.shoulderAzimuth * RAD;
  const shoulderNormal = [side * Math.sin(shoulderTilt) * Math.cos(shoulderAzimuth), Math.cos(shoulderTilt), Math.sin(shoulderTilt) * Math.sin(shoulderAzimuth)];
  if (maneuverId === 'hawkins-kennedy') {
    sites.oppositeShoulder.normal = shoulderNormal;
    const { frame, radii } = sites.oppositeShoulder.surface;
    sites.oppositeShoulder.position = point(frame, ellipsoidOffset(frame, radii, shoulderNormal));
  }
  for (const [name, { joint, sideFactor }] of Object.entries(ANATOMICAL_MODEL.jointOccupancy.contactSites)) {
    const contact = sites[name], jointSide = side * sideFactor;
    if (!contact) throw new PoseValidationError(`Alvo articular sem ponto de contato: ${name}`, { target: name, joint });
    contact.jointOccupancy = describeJointOccupancy(patient, joint, jointSide);
    if (name === 'wristTop') {
      const { frame, radii } = contact.surface;
      let candidate;
      for (let tilt = .5; tilt <= 15 && !candidate; tilt += .5) for (let azimuth = 0; azimuth < 360 && !candidate; azimuth += 30) {
        const theta = tilt * RAD, phi = azimuth * RAD;
        const normal = [side * Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
        const offset = ellipsoidOffset(frame, radii, normal);
        if (maneuverId === 'hawkins-kennedy' && offset[1] > 0) {
          // On the proximal side the forearm continues past the wrist. Seat the
          // hand on its oval section even when the forearm is almost vertical.
          const radial = Math.hypot(offset[0] / HAWKINS_SUPPORT.wristHalfWidth, offset[2] / HAWKINS_SUPPORT.wristHalfDepth);
          if (radial < 1e-6) continue;
          offset[0] /= radial;
          offset[2] /= radial;
        }
        const position = point(frame, offset);
        const direction = unit(sub(position, contact.jointOccupancy.center));
        const threshold = Math.cos(contact.jointOccupancy.halfAngleDegrees * RAD);
        if (contact.jointOccupancy.vectors.every(vector => dot(direction, vector.direction) < threshold - 1e-5)) candidate = { normal, position, direction };
      }
      if (!candidate) throw new PoseValidationError('HK: não há apoio superior livre no punho dentro do cone de alcance', { side });
      contact.normal = candidate.normal;
      contact.position = candidate.position;
    }
    contact.occupancyDirection = unit(sub(contact.position, contact.jointOccupancy.center));
  }
  return sites;
}

// Unit axes only: rotations and translations cannot resize the shared anatomy.
function orientedFrame(origin, y, front) {
  y = unit(y);
  let z = sub(front, scale(y, dot(front, y)));
  if (length(z) < 1e-5) z = cross(y, Math.abs(y[0]) < .9 ? [1, 0, 0] : [0, 0, 1]);
  z = unit(z);
  const x = unit(cross(y, z));
  return [...x, 0, ...y, 0, ...unit(cross(x, y)), 0, ...origin, 1];
}

function elbowFrames(shoulder, elbow, wrist, front) {
  const upper = unit(sub(shoulder, elbow)), lower = unit(sub(elbow, wrist));
  const hinge = cross(lower, upper);
  if (length(hinge) < 1e-5) return [orientedFrame(shoulder, upper, front), orientedFrame(elbow, lower, front)];
  return [orientedFrame(shoulder, upper, cross(unit(hinge), upper)), orientedFrame(elbow, lower, cross(unit(hinge), lower))];
}

export function solveLimb(start, target, upper, lower, bend) {
  if (![start, target, bend].every(value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)) || ![upper, lower].every(Number.isFinite) || upper <= 0 || lower <= 0) {
    throw new PoseValidationError('IK: entrada anatômica inválida', { upper, lower });
  }
  const delta = sub(target, start), distance = length(delta);
  if (distance < Math.abs(upper - lower) - 1e-8 || distance > upper + lower + 1e-8) {
    throw new PoseValidationError('IK: alvo fora do alcance anatômico', { distance, upper, lower });
  }
  const axis = unit(delta), d = distance;
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  let normal = sub(bend, scale(axis, dot(bend, axis)));
  if (length(normal) < 1e-5) normal = cross(axis, Math.abs(axis[2]) < .9 ? [0, 0, 1] : [1, 0, 0]);
  const middle = add(add(start, scale(axis, along)), scale(unit(normal), Math.sqrt(Math.max(0, upper * upper - along * along))));
  return { middle, end: add(start, scale(axis, d)), error: Math.abs(distance - d) };
}

function handFrame(contact, shoulder) {
  const z = scale(contact.normal, -1);
  const y = sub(sub(shoulder, contact.position), scale(z, dot(sub(shoulder, contact.position), z)));
  const frame = orientedFrame([0, 0, 0], length(y) < 1e-5 ? [0, 1, 0] : y, z);
  const reach = contact.reach || .065;
  const palm = add(contact.position, scale(contact.normal, contact.padding ?? .02));
  const wrist = sub(palm, m4.direction(frame, [0, -reach, 0]));
  frame.splice(12, 3, ...wrist);
  return frame;
}

function fitGrasp(contact, shoulder) {
  if (contact.surface) {
    if (contact.adaptSurface === false) {
      contact.position = contact.referencePosition;
      contact.normal = contact.referenceNormal;
    } else {
      const { frame, radii } = contact.surface, towards = unit(sub(shoulder, point(frame)));
      const reference = contact.referenceNormal || contact.normal;
      contact.referenceNormal = reference;
      let normal = sub(reference, scale(towards, dot(reference, towards)));
      if (length(normal) < .05) normal = cross(towards, [0, 1, 0]);
      contact.normal = contact.jointOccupancy
        ? adjustContactNormalForOccupancy(contact, unit(normal), towards)
        : unit(normal);
      const local = [0, 4, 8].map(i => dot(contact.normal, frame.slice(i, i + 3)));
      const height = Math.hypot(...radii.map((r, i) => r * local[i]));
      contact.position = point(frame, radii.map((r, i) => r * r * local[i] / height));
    }
  }
  // Fitting the grasp replaces the original point on the surface.
  // Preserve the approach along the newly fitted surface normal.
  if (contact.surface && contact.engageAt && contact.seating < 1) {
    contact.position = add(contact.position, scale(contact.normal, .08 * (1 - contact.seating)));
  }
  if (contact.palmDirection) contact.normal = scale(unit(contact.palmDirection), -1);
  if (contact.transition) {
    const from = { ...contact.transition.from };
    if (from.grasp) fitGrasp(from, shoulder);
    blendContact(contact, from, contact.transition.blend);
  }
  if (contact.jointOccupancy) {
    contact.occupancyDirection = unit(sub(contact.position, contact.jointOccupancy.center));
  }
}

function kneeArcDirection(contact, from, blend) {
  if (!contact.target.startsWith('knee') || !from.target.startsWith('knee') || contact.jointOccupancy?.joint !== from.jointOccupancy?.joint || contact.jointOccupancy?.side !== from.jointOccupancy?.side) return null;
  const articulation = contact.jointOccupancy, { center, vectors, frame, halfAngleDegrees } = articulation;
  const start = unit(sub(from.position, center)), endpoint = contact.referencePosition || contact.position;
  const end = unit(sub(endpoint, center)), cosine = clamp(dot(start, end), -1, 1), angle = Math.acos(cosine);
  const projection = sub(end, scale(start, cosine));
  const anterior = m4.direction(frame, [0, 0, 1]);
  const tangents = length(projection) > 1e-5
    ? [unit(projection), scale(unit(projection), -1)]
    : [unit(sub(anterior, scale(start, dot(anterior, start))))];
  const threshold = Math.cos(halfAngleDegrees * Math.PI / 180) - (contact.mcmurrayInterline ? .06 : .015);
  const samples = Array.from({ length: 39 }, (_, index) => (index + 1) / 40);
  let best = null;
  for (const tangent of tangents) {
    const travel = dot(tangent, projection) < 0 ? Math.PI * 2 - angle : angle;
    const directions = samples.map(t => unit(add(scale(start, Math.cos(travel * t)), scale(tangent, Math.sin(travel * t)))));
    const alignments = directions.flatMap(direction => {
      return vectors.map(vector => dot(direction, vector.direction));
    });
    const worst = Math.max(...alignments);
    const rules = contact.mcmurrayInterline && ANATOMICAL_MODEL.examinerInteractions.mcmurray;
    const staysAnterior = !rules || directions.every(direction => dot(direction, anterior) >= rules.minimumAnteriorAlignment);
    if (worst < threshold && staysAnterior && (!best || worst < best.worst)) best = { travel, tangent, worst };
  }
  if (!best) throw new PoseValidationError('McMurray: não há trajetória livre ao redor do joelho entre os pontos de apoio', {
    from: from.target, to: contact.target, joint: articulation.joint,
  });
  const direction = unit(add(scale(start, Math.cos(best.travel * blend)), scale(best.tangent, Math.sin(best.travel * blend))));
  const startRadius = length(sub(from.position, center)), endRadius = length(sub(endpoint, center));
  const lift = contact.mcmurrayInterline
    ? ANATOMICAL_MODEL.examinerInteractions.mcmurray.transferLiftM * Math.sin(Math.PI * blend)
    : 0;
  return { direction, radius: startRadius * (1 - blend) + endRadius * blend + lift };
}

function blendContact(contact, from, blend) {
  const summed = add(from.normal, contact.normal), clearance = length(summed) > .2 ? unit(summed) : [0, 1, 0];
  const arc = Math.sin(Math.PI * blend);
  const kneeArc = kneeArcDirection(contact, from, blend);
  if (kneeArc) {
    contact.position = add(contact.jointOccupancy.center, scale(kneeArc.direction, kneeArc.radius));
    contact.normal = kneeArc.direction;
    contact.occupancyDirection = kneeArc.direction;
  } else {
    const lift = contact.orientationArc ? [0, .145 * arc, .085 * arc] : contact.arcNormal ? scale(clearance, .08 * arc) : [0, .08 * arc, 0];
    contact.position = add(add(scale(from.position, 1 - blend), scale(contact.position, blend)), lift);
  }
  let orientationClearance = clearance;
  if (contact.orientationArc === 'counterclockwise') {
    orientationClearance = [-contact.side,0,0];
  }
  if (!kneeArc) contact.normal = unit(add(add(scale(from.normal, 1 - blend), scale(contact.normal, blend)), scale(orientationClearance, arc)));
}

function interpolateQuaternion(a, b, fraction) {
  let second = b, cosine = a.reduce((sum, value, index) => sum + value * b[index], 0);
  if (cosine < 0) { second = b.map(value => -value); cosine = -cosine; }
  let weights;
  if (cosine > .9995) weights = [1 - fraction, fraction];
  else {
    const angle = Math.acos(clamp(cosine, -1, 1)), denominator = Math.sin(angle);
    weights = [Math.sin((1 - fraction) * angle) / denominator, Math.sin(fraction * angle) / denominator];
  }
  const q = a.map((value, index) => value * weights[0] + second[index] * weights[1]);
  const magnitude = Math.hypot(...q);
  return q.map(value => value / magnitude);
}

function quaternionFrame([x, y, z, w]) {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
    0, 0, 0, 1,
  ];
}

function solveMcmurrayArm(shoulder, contact, avoidance) {
  const last = Math.max(1, MCMURRAY_PATH.findIndex(row => row[0] >= contact.progress - 1e-9));
  const first = last - 1;
  const a = MCMURRAY_PATH[first], b = MCMURRAY_PATH[last];
  const blend = clamp((contact.progress - a[0]) / (b[0] - a[0]), 0, 1);
  const wrist = quaternionFrame(interpolateQuaternion(a.slice(1, 5), b.slice(1, 5), blend));
  const pole = unit(add(scale(a.slice(5, 8), 1 - blend), scale(b.slice(5, 8), blend)));
  if (contact.side === -1) {
    const signs = [-1, 1, 1];
    for (let column = 0; column < 3; column++) for (let row = 0; row < 3; row++) wrist[column * 4 + row] *= signs[column] * signs[row];
    pole[0] *= -1;
  }
  const fingertip = fingerTipLocal(contact.side, contact.grip);
  const wristPoint = sub(contact.position, m4.direction(wrist, fingertip));
  wrist.splice(12, 3, ...wristPoint);
  let arm;
  try { arm = solveLimb(shoulder, wristPoint, ANATOMY.upperArm, ANATOMY.forearm, pole); }
  catch { return null; }
  const forearmAxis = unit(sub(arm.middle, wristPoint));
  const upperAxis = unit(sub(shoulder, arm.middle));
  if (dot(upperAxis, forearmAxis) < Math.cos(155 * RAD)) return null;
  if (dot(forearmAxis, wrist.slice(4, 7)) < Math.cos(38 * RAD)) return null;
  if (mcmurrayHandCollision(contact, wrist, { curl: MCMURRAY_FINGER.curl, thumb: thumbFrames(wrist, contact.side, 0) })) return null;
  if ((avoidance?.({ ...arm, end: wristPoint }) || 0) > .000002) return null;
  return { ...arm, end: wristPoint, wrist };
}

function solveFreeHandArm(shoulder, contact, bend, avoidance) {
    if (contact.mcmurrayInterline) return solveMcmurrayArm(shoulder, contact, avoidance);
    const reach = ANATOMY.forearm + (contact.reach || .065), offset = contact.fingertip ? contact.side * .011 : 0, padding = contact.padding ?? .02;
    const axis = unit(sub(contact.position, shoulder)), across = cross(axis, bend);
    let arm, bestAngle = 0, bestScore = Infinity;
    for (const resolution of [10, .5]) {
      const from = contact.poleAngle ?? (resolution === 10 ? -90 : bestAngle - 10), to = contact.poleAngle ?? (resolution === 10 ? 90 : bestAngle + 10);
      for (let angle = from; angle <= to; angle += resolution) {
        const candidate = solveLimb(shoulder, contact.position, ANATOMY.upperArm, Math.hypot(reach, offset, padding), add(scale(bend, Math.cos(angle * RAD)), scale(across, Math.sin(angle * RAD))));
        const approach = dot(unit(sub(candidate.middle, contact.position)), contact.normal);
        if (contact.elbowBelow !== undefined && candidate.middle[1] > shoulder[1] - contact.elbowBelow + 1e-7) continue;
        if (contact.upperArmDownwardToForwardRatio !== undefined) {
          const downward = dot(sub(candidate.middle, shoulder), contact.armDownAxis);
          const forward = Math.abs(dot(sub(candidate.middle, shoulder), contact.forearmForwardAxis));
          if (downward < forward * contact.upperArmDownwardToForwardRatio - 1e-7) continue;
        }
        for (const roll of [0]) {
          const orientation = chain(orientedFrame([0, 0, 0], sub(candidate.middle, contact.position), scale(contact.normal, -1)), m4.ry(roll * RAD), contact.fingertip ? m4.rz(Math.atan2(-offset, reach)) : m4.rx(Math.atan2(padding, reach)));
          const end = sub(candidate.middle, m4.direction(orientation, [0, ANATOMY.forearm, 0]));
          if (contact.forearmForwardMinimumM !== undefined && dot(sub(end, candidate.middle), contact.forearmForwardAxis) < contact.forearmForwardMinimumM - 1e-7) continue;
          if (contact.forearmForwardToDownwardRatio !== undefined) {
            const forward = dot(sub(end, candidate.middle), contact.forearmForwardAxis);
            const downward = Math.abs(dot(sub(end, candidate.middle), contact.armDownAxis));
            if (forward < downward * contact.forearmForwardToDownwardRatio - 1e-7) continue;
          }
          orientation.splice(12, 3, ...end);
          const score = (avoidance?.({ ...candidate, end }) || 0) * 10000 + angle ** 2 * .000001 + roll ** 2 * .00000001 - approach * .000001;
          if (score < bestScore) { arm = { ...candidate, end, wrist: orientation }; bestAngle = angle; bestScore = score; }
        }
      }
    }
    if (!arm || arm.error > .001) return null;
    return arm;
}

// A grasp can roll around a joint; a fixed pressure contact keeps its palm normal.
export function solveContactArm(shoulder, contact, bend, avoidance = null) {
  if (contact.tap) {
    const { wrist } = contact.tap;
    const pole = [-contact.side * .83, -.33, .45];
    return { ...solveLimb(shoulder, point(wrist), ANATOMY.upperArm, ANATOMY.forearm, pole), wrist };
  }
  if (contact.fingertip) return solveFreeHandArm(shoulder, contact, bend, avoidance);
  if (contact.grasp && !contact.fixedPalm) return solveFreeHandArm(shoulder, contact, bend, avoidance);
  if (avoidance && contact.wristBend === undefined) {
    let best;
    for (const resolution of [5, .5]) {
      const from = resolution === 5 ? -30 : Math.max(-30, (best?.angle || 0) - 5);
      const to = resolution === 5 ? 30 : Math.min(30, (best?.angle || 0) + 5);
      for (let angle = from; angle <= to; angle += resolution) {
        const candidate = solveContactArm(shoulder, { ...contact, wristBend: angle }, bend, avoidance);
        if (!candidate) continue;
        const upper = unit(sub(shoulder, candidate.middle)), lower = unit(sub(candidate.middle, candidate.end));
        const flexion = Math.acos(clamp(dot(upper, lower), -1, 1)) / RAD;
        const score = avoidance(candidate) * 10000 + Math.max(0, flexion - 150) ** 2 + (angle / 30) ** 2 * .01 - dot(sub(candidate.middle, shoulder), unit(bend)) * .01;
        if (!best || score < best.score) best = { ...candidate, score, angle };
      }
    }
    return best;
  }
  const reach = contact.reach || .065, wristBend = (contact.wristBend || 0) * RAD;
  const lower = ANATOMY.forearm * Math.cos(wristBend) + reach;
  const palm = add(contact.position, scale(contact.normal, .02));
  const center = add(palm, scale(contact.normal, ANATOMY.forearm * Math.sin(wristBend))), delta = sub(shoulder, center);
  const tangent = sub(delta, scale(contact.normal, dot(delta, contact.normal)));
  const along = (dot(delta, delta) + lower * lower - ANATOMY.upperArm ** 2) / (2 * lower);
  const cosine = along / length(tangent);
  if (Math.abs(cosine) > 1) return null;
  const axis = unit(tangent), across = unit(cross(axis, contact.normal));
  const perpendicular = Math.sqrt(Math.max(0, 1 - cosine * cosine));
  const candidates = [-1, 1].map(sign => {
    const direction = add(scale(axis, cosine), scale(across, sign * perpendicular));
    return { direction, middle: add(center, scale(direction, lower)) };
  });
  return candidates.filter(candidate => {
    if (contact.elbowBelow !== undefined && candidate.middle[1] > shoulder[1] - contact.elbowBelow + 1e-7) return false;
    const candidateWrist = add(palm, scale(candidate.direction, reach));
    if (contact.forearmForwardMinimumM !== undefined && dot(sub(candidateWrist, candidate.middle), contact.forearmForwardAxis) < contact.forearmForwardMinimumM - 1e-7) return false;
    return true;
  }).map(candidate => {
    const front = contact.mcmurrayInterline ? m4.direction(contact.jointOccupancy.frame, [0, 0, 1]) : scale(contact.normal, -1);
    const wrist = orientedFrame(add(palm, scale(candidate.direction, reach)), candidate.direction, front);
    return { middle: candidate.middle, end: point(wrist), wrist, handDirection: candidate.direction };
  }).sort((a, b) => {
    const score = arm => (avoidance?.(arm) || 0) * 10000 - dot(sub(arm.middle, shoulder), unit(bend));
    return score(a) - score(b);
  })[0];
}

function armAvoidance(shoulder, volumes) {
  const shapes = volumes.map(matrix => ({
    origin: point(matrix), radii: [0, 4, 8].map(i => length(matrix.slice(i, i + 3))),
    axes: [0, 4, 8].map(i => unit(matrix.slice(i, i + 3))),
  }));
  return arm => {
    let penalty = 0;
    for (const [start, end, radius, from] of [[shoulder, arm.middle, .042, .45], [arm.middle, arm.end, .034, .1]]) {
      for (let t = from; t <= .9; t += .1) {
        const at = add(start, scale(sub(end, start), t));
        for (const shape of shapes) {
          const delta = sub(at, shape.origin);
          const distance = shape.axes.reduce((sum, axis, i) => sum + (dot(delta, axis) / (shape.radii[i] + radius + .004)) ** 2, 0);
          penalty += Math.max(0, 1 - distance) ** 2;
        }
      }
    }
    return penalty;
  };
}

// At maximum flexion the wrist is still a finite distance from the
// shoulder. The skin adjustment may use only the remaining reach.
const minArmReach = Math.sqrt(ANATOMY.upperArm ** 2 + ANATOMY.forearm ** 2 +
  2 * ANATOMY.upperArm * ANATOMY.forearm * Math.cos(elbowLimit * RAD));

// Re-solve the two rigid links once the hand meets the triangulated surface.
// Keep the original bend plane and constrain the wrist to the reachable shell.
function seatArm(limb, wrist, pole = 0) {
  const shoulder = point(limb.shoulder), elbow = point(limb.elbow);
  const axis = unit(sub(point(limb.wrist), shoulder));
  const bend = sub(sub(elbow, shoulder), scale(axis, dot(sub(elbow, shoulder), axis)));
  const delta = sub(point(wrist), shoulder);
  const reach = clamp(length(delta), minArmReach,
    ANATOMY.upperArm + ANATOMY.forearm - .00001);
  const target = add(shoulder, scale(unit(delta), reach));
  const swing = cross(unit(delta), bend);
  const direction = add(scale(bend, Math.cos(pole)), scale(swing, Math.sin(pole)));
  const arm = solveLimb(shoulder, target, ANATOMY.upperArm, ANATOMY.forearm, direction);
  const frames = elbowFrames(shoulder, arm.middle, target, limb.shoulder.slice(8, 11));
  wrist.splice(12, 3, ...target);
  return { ...limb, shoulder: frames[0], elbow: frames[1], wrist };
}

export function buildExaminer(patient, m, side, stepIndex, {
  progress = stepIndex, pulse = m.id === 'tinel' ? tinelPulse(progress) : 0,
  surface, showBody = true, streamed = false, guides = true,
} = {}) {
  validateSkeleton(patient, { role: `${m.id}: paciente` });
  const specs = EXAMINER_CONTACTS[m.id]?.[stepIndex];
  if (!specs) throw new PoseValidationError(`Contatos não definidos: ${m.id}, etapa ${stepIndex + 1}`);
  if (!specs.length) return { meshes: [], contacts: [], skeleton: null };
  const readyBody = streamed && showBody && surface?.();
  const prepared = streamed && { meshes: readyBody ? [readyBody] : [], contacts: [], skeleton: null };
  if (prepared && !guides) return prepared;
  const sites = contactSites(patient, side, m.id);
  if (m.id === 'mcmurray') {
    const rules = ANATOMICAL_MODEL.examinerInteractions.mcmurray;
    const anterior = unit(m4.direction(patient.root, [0, 0, 1]));
    const obliquity = rules.interlineObliquityDegrees * RAD;
    for (const target of ['kneeMedial', 'kneeLateral']) {
      const site = sites[target], sideSign = target === 'kneeMedial' ? -side : side;
      const sideAxis = unit(m4.direction(site.jointOccupancy.frame, [sideSign, 0, 0]));
      const tangent = unit(sub(sideAxis, scale(anterior, dot(sideAxis, anterior))));
      const direction = unit(add(scale(tangent, Math.cos(obliquity)), scale(anterior, Math.sin(obliquity))));
      site.position = add(site.jointOccupancy.center, scale(direction, rules.interlineSurfaceRadiusM));
      site.normal = direction;
      site.occupancyDirection = direction;
    }
  }
  const fraction = clamp(progress - stepIndex + 1, 0, 1), blend = fraction * fraction * (3 - 2 * fraction);
  const previous = EXAMINER_CONTACTS[m.id][Math.max(0, stepIndex - 1)];
  const contacts = specs.map(spec => {
    if (!sites[spec.target]) throw new PoseValidationError(`Ponto anatômico não definido: ${spec.target}`);
    const c = { ...spec, ...sites[spec.target], side: spec.armSide ? side * spec.armSide : spec.role === 'support' ? -side : side, established: true };
    if (c.mcmurrayInterline) c.progress = progress;
    if (spec.poleAngle !== undefined) c.poleAngle = -side * spec.poleAngle;
    c.referenceNormal = c.normal;
    c.referencePosition = c.position;
    if (spec.engageAt) {
      const approach = clamp(progress - spec.engageAt + 1, 0, 1), engaged = approach * approach * (3 - 2 * approach);
      const thumb = patient.limbs[side].thumb;
      const approachAxis = c.pinch && c.target === 'thumb' ? unit(sub(thumb.tip, thumb.knuckle)) : c.normal;
      c.position = add(c.position, scale(approachAxis, .08 * (1 - engaged)));
      c.established = progress >= spec.engageAt;
      c.seating = engaged;
    }
    const prior = previous.find(p => p.role === spec.role && p.part === spec.part);
    if (prior && prior.reach !== spec.reach && blend < 1) c.reach = (prior.reach || .065) * (1 - blend) + (spec.reach || .065) * blend;
    if (prior && prior.target !== spec.target && blend < 1) {
      const from = { ...prior, ...sites[prior.target], referencePosition: sites[prior.target].position, referenceNormal: sites[prior.target].normal };
      c.transition = { from, blend };
      blendContact(c, from, blend);
      c.established = false;
    }
    if (c.pinch) {
      // Leave room to admit the digit and close only near the target.
      const { aperture, opening = aperture, finger } = c.pinch;
      const width = aperture + (opening-aperture)*(1-(c.seating ?? 1)**4);
      c.pincer = pinchGrip(c.side, width, finger, c.transition?.blend);
    }
    if (m.id === 'tinel' && c.target === 'median') {
      c.tap = tinelHand(patient.limbs[side].elbow, side, c.position, pulse);
      c.established = stepIndex === 1 && pulse > .9;
    }
    return c;
  });
  const hands = contacts.filter(c => c.part === 'hand');
  const middle = scale(hands.reduce((sum, c) => add(sum, c.position), [0, 0, 0]), 1 / hands.length);
  const seated = contacts.find(c => c.part === 'pelvis');
  const kneeling = contacts.find(c => c.part === 'knee');
  const outward = seated ? unit([side * .8, 0, .6]) : m.id === 'thessaly' ? [0, 0, 1] : m.posture === 'standing' ? unit([side * .6, 0, 1]) : [m.posture === 'prone' ? -side : side, 0, 0];
  const shoulderProtocol = ['hawkins-kennedy', 'rotacao-externa', 'jobe'].includes(m.id);
  const stance = EXAMINER_STANCES[m.id];
  const facing = stance
    ? [-side * Math.sin(stance.yaw * RAD), 0, Math.cos(stance.yaw * RAD)] : scale(outward, -1);
  const yaw = stance ? -side * stance.yaw * RAD : seated ? side * 163.8 * RAD : m.id === 'hawkins-kennedy' ? -side * 166 * RAD : m.id === 'rotacao-externa' ? -side * 165 * RAD : shoulderProtocol ? Math.PI : Math.atan2(facing[0], facing[2]);
  const lean = (stance?.lean ?? (seated ? 0 : shoulderProtocol || kneeling || m.posture === 'standing' ? 0 : 20)) * RAD;
  let rotation = chain(m4.ry(yaw), m4.rx(lean));
  let across = m4.direction(rotation, [1, 0, 0]);
  const spacing = m.id === 'faber' ? .44 : ['compressao-antepe', 'ottawa-tornozelo-pe', 'mcmurray'].includes(m.id) ? .29 : .34;
  let center = add(middle, add(scale(outward, spacing), [0, .18, 0]));
  const standingHeight = .083 + ANATOMY.thigh + ANATOMY.shin + (ANATOMY.shoulderHeight - ANATOMY.hipHeight) * Math.cos(lean);
  const inclination = m4.direction(rotation, [0, ANATOMY.shoulderHeight, 0]);
  center[0] += inclination[0]; center[2] += inclination[2];
  center[1] = standingHeight;
  if (stance) center = add([side * stance.x, .815 - ANATOMY.hipHeight * Math.cos(lean), stance.z], inclination);
  if (m.id === 'mcmurray') {
    const enter = clamp(progress / .75, 0, 1), leave = clamp((3 - progress) / .5, 0, 1);
    const smooth = value => value * value * (3 - 2 * value);
    center[2] = point(patient.limbs[side][stance.trackJoint])[2] + stance.z + inclination[2]
      + stance.travel * Math.min(smooth(enter), smooth(leave));
  }
  let supportingArm, pelvisFrame, waistFrame;
  if (m.id === 'hawkins-kennedy') {
    const support = hands.find(c => c.role === 'support');
    const cradle = contacts.find(c => c.part === 'forearm');
    const elbow = add(cradle.position, [side * HAWKINS_SUPPORT.elbowOffset[0], HAWKINS_SUPPORT.elbowOffset[1], HAWKINS_SUPPORT.elbowOffset[2]]);
    const palm = add(support.position, scale(support.normal, FINGER.radii[2])), toElbow = sub(elbow, palm), distance = length(toElbow), axis = unit(toElbow);
    const lateral = unit(cross(axis, [0, 1, 0])), around = unit(cross(axis, lateral));
    const fingertip = fingerTipLocal(support.side, support.grip);
    const fingertipDistance = length(fingertip);
    const along = (fingertipDistance ** 2 - ANATOMY.forearm ** 2 + distance ** 2) / (2 * distance);
    const radius = Math.sqrt(fingertipDistance ** 2 - along ** 2), arc = HAWKINS_SUPPORT.wristArc * RAD;
    const wristPoint = add(add(palm, scale(axis, along)), scale(add(scale(lateral, -side * Math.cos(arc)), scale(around, Math.sin(arc))), radius));
    const fingertipOffset = fingertip[0];
    support.reach = Math.hypot(fingertip[1], fingertip[2]);
    const fingerAxis = unit(sub(wristPoint, palm)), forearmAxis = unit(sub(elbow, wristPoint));
    const wrist = chain(orientedFrame(wristPoint, fingerAxis, scale(cross(fingerAxis, forearmAxis), side)), m4.ry(-side * HAWKINS_SUPPORT.wristTwist * RAD), m4.rz(Math.atan2(-fingertipOffset, support.reach)), m4.rx(Math.atan2(fingertip[2], -fingertip[1])));
    const rise = patient.points.shoulder[1] - elbow[1], horizontal = Math.sqrt(ANATOMY.upperArm ** 2 - rise ** 2);
    const shoulderAngle = HAWKINS_SUPPORT.shoulderAngle * RAD;
    const shoulder = add(elbow, [side * horizontal * Math.sin(shoulderAngle), rise, horizontal * Math.cos(shoulderAngle)]);
    center = sub(shoulder, scale(across, support.side * ANATOMY.shoulderWidth / 2));
    supportingArm = { side: support.side, wrist, elbow, shoulder };
  } else if (shoulderProtocol) {
    const origin = m.id === 'jobe' ? [side * .25, .85, .55] : [side * .12, .85, .54];
    center = add(origin, m4.direction(rotation, [0, ANATOMY.shoulderHeight, 0]));
  }
  // A point on the shared pelvic ellipsoid, with the body lateral to the tested foot.
  const seatOffset = [side * .152, .008 - .128 * Math.sqrt(1 - (.152 / .172) ** 2 - (.02 / .116) ** 2), .02];
  if (seated) {
    const seatOrigin = sub(seated.position, m4.direction(rotation, seatOffset));
    pelvisFrame = chain(m4.translation(...seatOrigin), rotation);
    const towards = sub(middle, seatOrigin), trunkYaw = Math.atan2(towards[0], towards[2]);
    const twist = Math.atan2(Math.sin(trunkYaw - yaw), Math.cos(trunkYaw - yaw));
    waistFrame = chain(m4.translation(...seatOrigin), m4.ry(yaw + twist * .208), m4.rx(lean));
    rotation = chain(m4.ry(trunkYaw), m4.rx(lean));
    across = m4.direction(rotation, [1, 0, 0]);
    center = add(seatOrigin, m4.direction(rotation, [0, ANATOMY.shoulderHeight, 0]));
  }
  for (let iteration = 0; !supportingArm && !seated && !shoulderProtocol && !stance && iteration < 36; iteration++) {
    let correction = [0, 0, 0];
    for (const c of hands) {
      const shoulder = add(center, scale(across, c.side * ANATOMY.shoulderWidth / 2));
      if (c.grasp) fitGrasp(c, shoulder);
      const wrist = point(handFrame(c, shoulder)), delta = sub(wrist, shoulder), d = length(delta);
      if (d > ANATOMY.upperArm + ANATOMY.forearm - .012) correction = add(correction, scale(unit(delta), (d - .525) / hands.length));
    }
    if (length(correction) < 1e-5) break;
    center = add(center, correction);
    center[1] = standingHeight;
  }
  if (kneeling) {
    const knee = add(kneeling.position, scale(kneeling.normal, .059));
    const hipOffset = m4.direction(rotation, [kneeling.side * ANATOMY.hipWidth / 2, ANATOMY.hipHeight - ANATOMY.shoulderHeight, 0]);
    const hip = add(center, hipOffset);
    const horizontal = unit([hip[0] - knee[0], 0, hip[2] - knee[2]]);
    const reach = Math.sqrt(ANATOMY.thigh ** 2 - (hip[1] - knee[1]) ** 2);
    center = sub(add(knee, add(scale(horizontal, reach), [0, hip[1] - knee[1], 0])), hipOffset);
  }
  const origin = sub(center, m4.direction(rotation, [0, ANATOMY.shoulderHeight, 0]));
  const root = chain(m4.translation(...origin), rotation), limbs = {};
  for (const contact of hands) {
    if (contact.forearmForwardMinimumM !== undefined || contact.upperArmDownwardToForwardRatio !== undefined || contact.forearmForwardToDownwardRatio !== undefined) {
      contact.forearmForwardAxis = m4.direction(root, [0, 0, 1]);
      contact.armDownAxis = [0, -1, 0];
    }
  }
  const volumes = !prepared && [...torsoShapes({ root, pelvisFrame, waistFrame }), ...torsoShapes(patient)];
  for (const s of [-1, 1]) {
    const contact = hands.find(c => c.side === s);
    const shoulder = point(root, [s * ANATOMY.shoulderWidth / 2, ANATOMY.shoulderHeight, 0]);
    if (contact?.grasp) fitGrasp(contact, shoulder);
    // Both paths use the same grasp on the current patient, even between
    // samples. The worker has already solved the limbs for the visible mesh.
    if (prepared) continue;
    const supported = supportingArm?.side === s;
    const restingShoulder = chain(root, m4.translation(s * ANATOMY.shoulderWidth / 2, ANATOMY.shoulderHeight, 0), m4.rx(-8 * RAD), m4.rz(s * 16 * RAD));
    const restingElbow = chain(restingShoulder, m4.translation(0, -ANATOMY.upperArm, 0), m4.rx(-12 * RAD));
    const restingWrist = chain(restingElbow, m4.translation(0, -ANATOMY.forearm, 0), m4.ry(-s * 76 * RAD));
    const bend = m4.direction(rotation, [s * (shoulderProtocol ? .3 : .4), -1, shoulderProtocol ? .4 : -.3]);
    let wrist = supported ? supportingArm.wrist : contact ? handFrame(contact, shoulder) : restingWrist;
    const avoidance = m.id === 'hawkins-kennedy' ? armAvoidance(shoulder, volumes) : shoulderProtocol ? null : armAvoidance(shoulder, volumes);
    const thumbHold = contact?.supportSurface === 'thumb' &&
      wrappedArm({root, maneuverId:m.id, progress}, {}, contact);
    let arm;
    if (thumbHold) arm = { middle:point(thumbHold.elbow), end:point(thumbHold.wrist), wrist:thumbHold.wrist };
    else if (!contact) arm = { middle: point(restingElbow), end: point(restingWrist) };
    else if (supported) arm = { middle: supportingArm.elbow, end: point(wrist) };
    else arm = solveContactArm(shoulder, contact, bend, avoidance);
    if (!arm) throw new PoseValidationError(`Contato fora do alcance anatômico: ${m.id}, ${contact.target}`, { bestApproach: contact.debugBestApproach, shoulder, target: contact.position, normal: contact.normal });
    if (arm.wrist) wrist = arm.wrist;
    if (contact && arm.handDirection) contact.handDirection = arm.handDirection;
    wrist.splice(12, 3, ...arm.end);
    let [shoulderFrame, elbowFrame] = elbowFrames(shoulder, arm.middle, arm.end, outward);
    if (contact && !supported && !thumbHold && !contact.mcmurrayInterline) {
      const solved = constrainGrip(root, {shoulder:shoulderFrame, elbow:elbowFrame, wrist}, contact, volumes);
      shoulderFrame=solved.shoulder;
      elbowFrame=solved.elbow;
      wrist=solved.wrist;
    }
    const hip = point(pelvisFrame || root, [s * ANATOMY.hipWidth / 2, ANATOMY.hipHeight, 0]);
    const ankle = [hip[0], .083, hip[2]];
    let leg = seated || kneeling?.side === s ? null : solveLimb(hip, ankle, ANATOMY.thigh, ANATOMY.shin, facing), footYaw = yaw;
    if (seated) {
      const knee = add(hip, scale(unit([side * .720, -.05, -.695]), ANATOMY.thigh));
      leg = { middle: knee, end: add(knee, [0, -ANATOMY.shin, 0]) };
      footYaw = side * 110 * RAD;
    } else if (kneeling?.side === s) {
      const knee = add(kneeling.position, scale(kneeling.normal, .059));
      const lower = unit([outward[0] * .635, -.770, .059]);
      leg = { middle: knee, end: add(knee, scale(lower, ANATOMY.shin)) };
      footYaw = yaw;
      kneeling.actual = sub(knee, scale(kneeling.normal, .059));
      kneeling.error = length(sub(kneeling.actual, kneeling.position));
    }
    const ankleFrame = chain(m4.translation(...leg.end), m4.ry(footYaw), m4.rx(kneeling?.side === s ? 86 * RAD : 0));
    const thighAxis = sub(hip, leg.middle), shinAxis = sub(leg.middle, leg.end);
    const bentLeg = seated || kneeling?.side === s;
    limbs[s] = {
      shoulder: contact ? shoulderFrame : restingShoulder,
      elbow: contact ? elbowFrame : restingElbow, wrist,
      hip: orientedFrame(hip, thighAxis, bentLeg ? shinAxis : facing),
      knee: orientedFrame(leg.middle, shinAxis, bentLeg ? scale(thighAxis, -1) : facing), ankle: ankleFrame,
      thumb: thumbFrames(wrist, s, contact?.tap ? .1 : contact?.pincer?.opposition ?? (m.id === 'mcmurray' ? 0 : .35)), footRays: footRays(ankleFrame, s, 0),
      curl: contact?.mcmurrayInterline ? MCMURRAY_FINGER.curl : contact?.tap?.curl ?? contact?.pincer?.curl,
      grip: contact ? contact.grip ?? (contact.reach ? 0 : .25) : null,
    };
    if (contact) {
      if (thumbHold) Object.assign(limbs[s], thumbHold);
      contact.position = contactPosition(contact);
      contact.actual = thumbHold ? thumbHold.thumb.tip : point(wrist, contact.pincer?.pivot ?? (contact.fingertip ? fingerTipLocal(contact.side, contact.tap?.curl[1] ?? contact.grip) : [0, -(contact.reach || .065), contact.padding ?? .02]));
      if (m.id === 'hawkins-kennedy' && contact.target === 'oppositeShoulder') contact.actual = sub(contact.actual, scale(contact.normal, FINGER.radii[2]));
      contact.error = length(sub(contact.actual, contact.position));
      if (contact.orientationRequired || contact.palmRequired) {
        contact.orientationNormal = scale(contact.normal, -1);
        contact.actualNormal = m4.direction(wrist, ANATOMICAL_MODEL.hand.palmNormalLocal);
        contact.actualPalmNormal = contact.actualNormal;
      }
    }
  }
  if (prepared) return { ...prepared, contacts };
  if (seated) {
    seated.actual = point(pelvisFrame, seatOffset);
    seated.error = length(sub(seated.actual, seated.position));
  }
  for (const c of contacts.filter(c => c.part === 'forearm')) {
    const limb = limbs[c.side], a = point(limb.elbow), b = point(limb.wrist), segment = sub(b, a);
    const onArm = add(a, scale(segment, clamp(dot(sub(c.position, a), segment) / dot(segment, segment), 0, 1)));
    c.actual = add(onArm, scale(unit(sub(c.position, onArm)), .034));
    c.error = length(sub(c.actual, c.position));
  }
  const patientSkeleton = {
    root: [...patient.root],
    limbs: Object.fromEntries([-1, 1].map(patientSide => [patientSide, Object.fromEntries(
      ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].map(joint => [joint, [...patient.limbs[patientSide][joint]]]),
    )])),
  };
  const skeleton = {
    maneuverId: m.id, stepIndex, progress, pulse,
    root, pelvisFrame, waistFrame, limbs, points: {}, patientRoot: patient.root, patientSkeleton, kinematicRole: 'examiner', patientSide: side,
    armInteraction: ['gaveta-anterior', 'gaveta-posterior'].includes(m.id) ? 'bilateralTibialGrip'
      : m.id === 'estresse-valgo' ? 'valgusSupport'
        : ['fadir', 'rotacao-interna-quadril'].includes(m.id) ? 'hipKneeSupport'
          : m.id === 'windlass' ? 'windlassApproach'
          : m.id === 'apley' ? 'apleyKneelingFoot' : undefined,
    posture: seated ? 'seated' : kneeling ? 'kneeling' : 'standing',
    contacts,
    collisionVolumes: [...torsoShapes({ root, pelvisFrame, waistFrame }), ...torsoShapes(patient)],
  };
  if (!showBody) {
    validateSkeleton(skeleton, { role: `${m.id}: esqueleto` });
    return { skeleton, contacts, meshes: [] };
  }
  const target = patient.meshes?.find(mesh => mesh.tag === 'body')?.geometry;
  const effort = (m.steps[stepIndex-1]?.force ? 1-blend : 0) + (m.steps[stepIndex]?.force ? blend : 0);
  // Streamed positions are lazy. Only the contact solver needs the actual
  // vertices. The viewer already has the two samples in WebGL buffers.
  const render = surface && target && typeof target === 'object' && 'positions' in target
    ? (...args) => surface(...args, { target, seatArm, effort })
    : surface;
  const meshes = buildScene({ ...NEUTRAL, thumb: .35 }, { ...m, joint: '', bilateral: true }, side, { skeleton, bodyOnly: true, guides: false, room: false, surface: render, seatArm }).meshes;
  return { skeleton, contacts, meshes: surface ? meshes : meshes.map(mesh => ({ ...mesh, tag: 'examiner', color: '#d0d0d0', alpha: 1 })) };
}

function contactPosition(contact) {
  return contact.tap?.position ?? contact.position;
}

export function contactGuides(examiner) {
  // The striking fingertip already marks the contact when visible.
  return examiner.contacts.filter(c => c.established && !(c.tap && examiner.meshes.length)).map(contact => {
    const fineContact = contact.fingertip || ['hallux', 'forefootGrip', 'interspace', 'thumb', 'median'].includes(contact.target);
    const radius = fineContact ? .0085 : .016;
    return {
      geometry: 'sphere', matrix: place(m4.identity(), contactPosition(contact), [radius, radius, radius]),
      color: '#387ca8', tag: 'guide', alpha: .85,
    };
  });
}
