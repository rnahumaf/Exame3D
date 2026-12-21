import { m4, v3 } from '../manobras-vestibulares/math.js';
import { ANATOMICAL_MODEL, LEG_SHAFTS, examTable } from './anatomy.js';

const { sub, dot, length } = v3;

export function segmentBoxDistance(start, end, minimum, maximum) {
  if (![start, end, minimum, maximum].every(vector => vector?.length === 3 && vector.every(Number.isFinite))) return NaN;
  const direction = sub(end, start), breaks = [0, 1];
  for (let axis = 0; axis < 3; axis++) {
    if (minimum[axis] > maximum[axis]) return NaN;
    if (Math.abs(direction[axis]) < 1e-12) continue;
    for (const boundary of [minimum[axis], maximum[axis]]) {
      const t = (boundary - start[axis]) / direction[axis];
      if (t > 0 && t < 1) breaks.push(t);
    }
  }
  breaks.sort((a, b) => a - b);
  const squaredAt = t => start.reduce((sum, value, axis) => {
    const coordinate = value + direction[axis] * t;
    const delta = Math.max(minimum[axis] - coordinate, coordinate - maximum[axis], 0);
    return sum + delta * delta;
  }, 0);
  let squared = Infinity;
  // Between slab crossings the squared distance is a convex quadratic.
  for (let index = 0; index < breaks.length - 1; index++) {
    const lo = breaks[index], hi = breaks[index + 1], midpoint = (lo + hi) / 2;
    let quadratic = 0, linear = 0;
    for (let axis = 0; axis < 3; axis++) {
      const coordinate = start[axis] + direction[axis] * midpoint;
      const boundary = coordinate < minimum[axis] ? minimum[axis] : coordinate > maximum[axis] ? maximum[axis] : null;
      if (boundary === null) continue;
      quadratic += direction[axis] ** 2;
      linear += direction[axis] * (start[axis] - boundary);
    }
    const t = quadratic > 0 ? Math.max(lo, Math.min(hi, -linear / quadratic)) : lo;
    squared = Math.min(squared, squaredAt(lo), squaredAt(hi), squaredAt(t));
  }
  return Math.sqrt(squared);
}

export function examinerLegTableClearance(skeleton, { center, size } = examTable(skeleton.maneuverId)) {
  const minimum = center.map((value, axis) => value - size[axis] / 2);
  const maximum = center.map((value, axis) => value + size[axis] / 2);
  let clearance = Infinity;
  for (const side of [-1, 1]) {
    const limb = skeleton.limbs[side];
    for (const { joint, startM, endM, radiusM } of LEG_SHAFTS) {
      const a = m4.point(limb[joint], [0, -startM, 0]), b = m4.point(limb[joint], [0, -endM, 0]);
      clearance = Math.min(clearance, segmentBoxDistance(a, b, minimum, maximum) - radiusM);
    }
    const knee = m4.point(limb.knee, [0, 0, 0]);
    clearance = Math.min(clearance, segmentBoxDistance(knee, knee, minimum, maximum) - ANATOMICAL_MODEL.collisionGeometry.kneeRadiusM);
  }
  return clearance;
}

const origin = frame => frame.slice(12, 15);
function limbSegments({limbs}) {
  const segments = [];
  for (const side of [-1, 1]) {
    const limb = limbs[side];
    const shoulder = origin(limb.shoulder), elbow = origin(limb.elbow), wrist = origin(limb.wrist);
    const hip = origin(limb.hip), knee = origin(limb.knee), ankle = origin(limb.ankle);
    const hand = v3.sub(wrist, v3.scale(limb.wrist.slice(4, 7), .095));
    const sole = v3.sub(ankle, v3.scale(limb.ankle.slice(4, 7), .031));
    const foot = v3.add(sole, v3.scale(limb.ankle.slice(8, 11), .133));
    // Only the rigid core is excluded. The skin above it can compress.
    segments.push([shoulder, elbow, .024, side, 'braço'], [elbow, wrist, .017, side, 'antebraço'],
      [wrist, hand, .012, side, 'mão'], [hip, knee, .032, side, 'coxa'],
      [knee, ankle, .022, side, 'perna'], [sole, foot, .014, side, 'pé']);
  }
  return segments;
}

export function limbCollision(skeleton, other = null) {
  const a = limbSegments(skeleton), b = other ? limbSegments(other) : a;
  for (let i = 0; i < a.length; i++) {
    const [u, v, r, side, part] = a[i];
    for (let j = other ? 0 : i+1; j < b.length; j++) {
      const [x, y, radius, opposite, target] = b[j];
      // Consecutive segments of one limb share a joint, including the
      // ankle where the sole is offset below the tibia.
      if (!other && j === i+1 && j % 3 !== 0) continue;
      const gap = segmentDistance(u, v, x, y) - r - radius;
      if (gap < 0) return { side, part, opposite, target, gap };
    }
  }
  return null;
}

function matrixOf(volume) {
  return Array.isArray(volume) ? volume : volume?.matrix;
}

export function ellipsoidDistance(point, source, fastClearance = Infinity) {
  const matrix = matrixOf(source);
  if (!matrix || matrix.length !== 16 || !matrix.every(Number.isFinite)) return NaN;
  const axes = [0, 4, 8].map(i => matrix.slice(i, i + 3)), radii = axes.map(length);
  if (radii.some(radius => radius < 1e-8)) return NaN;
  const delta = sub(point, matrix.slice(12, 15));
  const local = axes.map((axis, i) => dot(delta, axis) / radii[i]);
  const radial = local.map((value, index) => value / radii[index]);
  const radialDistance = Math.sqrt(radial.reduce((sum, value) => sum + value * value, 0));
  const inside = radialDistance < 1;
  if (!inside) {
    const guaranteedClearance = (radialDistance - 1) * Math.min(...radii);
    if (guaranteedClearance > fastClearance) return guaranteedClearance;
  }

  const squaredRadii = radii.map(radius => radius * radius);
  const closestPoint = lambda => local.map((value, index) => {
    const denominator = lambda + squaredRadii[index];
    if (Math.abs(denominator) < 1e-14 && Math.abs(value) < 1e-12) return 0;
    return squaredRadii[index] * value / denominator;
  });
  const surfaceEquation = lambda => local.reduce((sum, value, index) => {
    const denominator = lambda + squaredRadii[index];
    if (Math.abs(denominator) < 1e-14 && Math.abs(value) < 1e-12) return sum;
    return sum + (radii[index] * value / denominator) ** 2;
  }, -1);
  let low, high;
  if (inside) {
    const minRadiusSquared = Math.min(...squaredRadii);
    const pole = -minRadiusSquared;
    const hasPoleComponent = local.some((value, index) => squaredRadii[index] === minRadiusSquared && Math.abs(value) > 1e-12);
    const atPole = hasPoleComponent ? Infinity : surfaceEquation(pole);
    if (atPole < 0) {
      const boundary = closestPoint(pole);
      const normalizedBoundaryLength = boundary.reduce((sum, value, index) => sum + (value / radii[index]) ** 2, 0);
      const axisIndex = squaredRadii.indexOf(minRadiusSquared);
      const remaining = Math.sqrt(Math.max(0, 1 - normalizedBoundaryLength));
      boundary[axisIndex] = Math.sign(local[axisIndex] || 1) * radii[axisIndex] * remaining;
      return -length(local.map((value, index) => value - boundary[index]));
    }
    low = pole + Math.max(1e-15, minRadiusSquared * 1e-12);
    high = 0;
  } else {
    low = 0;
    high = 2 * Math.max(...radii) * length(local);
  }
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    const outsideRoot = surfaceEquation(middle) > 0;
    if (outsideRoot) low = middle;
    else high = middle;
  }
  const boundary = closestPoint(high);
  const distance = length(local.map((value, index) => value - boundary[index]));
  return inside ? -distance : distance;
}

export function armShafts(limb) {
  return ANATOMICAL_MODEL.collisionGeometry.armShafts.map(shape => ({
    frame: limb[shape.segment], start: shape.startM, end: shape.endM, radius: shape.radiusM,
  }));
}

export function torsoClearance(limb, volumes, step = ANATOMICAL_MODEL.validationTolerances.collisionSampleStepM) {
  let clearance = Infinity;
  const sources = volumes.length > 3 && volumes.every(volume => !Array.isArray(volume) && volume?.matrix) ? volumes.slice(0, 3) : volumes;
  for (const shaft of armShafts(limb)) for (let distance = shaft.start; distance <= shaft.end; distance += step) {
    const point = m4.point(shaft.frame, [0, -distance, 0]);
    const fastClearance = shaft.radius + ANATOMICAL_MODEL.validationTolerances.torsoPenetrationM;
    for (const volume of sources) clearance = Math.min(clearance, ellipsoidDistance(point, volume, fastClearance) - shaft.radius);
  }
  return clearance;
}

export function segmentDistance(startA, endA, startB, endB) {
  const first = v3.sub(endA, startA), second = v3.sub(endB, startB), offset = v3.sub(startA, startB);
  const a = v3.dot(first, first), e = v3.dot(second, second), f = v3.dot(second, offset);
  let s = 0, t = 0;
  if (a <= 1e-12 && e <= 1e-12) return v3.length(offset);
  if (a <= 1e-12) t = Math.max(0, Math.min(1, f / e));
  else {
    const c = v3.dot(first, offset);
    if (e <= 1e-12) s = Math.max(0, Math.min(1, -c / a));
    else {
      const b = v3.dot(first, second), denominator = a * e - b * b;
      s = denominator > 1e-12 ? Math.max(0, Math.min(1, (b * f - c * e) / denominator)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
      else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
    }
  }
  const closestA = v3.add(startA, v3.scale(first, s)), closestB = v3.add(startB, v3.scale(second, t));
  return v3.length(v3.sub(closestA, closestB));
}

export function armClearance(a, b) {
  let clearance = Infinity;
  for (const first of armShafts(a)) for (const second of armShafts(b)) {
    const startA = m4.point(first.frame, [0, -first.start, 0]), endA = m4.point(first.frame, [0, -first.end, 0]);
    const startB = m4.point(second.frame, [0, -second.start, 0]), endB = m4.point(second.frame, [0, -second.end, 0]);
    clearance = Math.min(clearance, segmentDistance(startA, endA, startB, endB) - first.radius - second.radius);
  }
  return clearance;
}
