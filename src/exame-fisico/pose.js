import { posedPinch, THUMB_BIND } from './extremities.js';
import { ANATOMY, ANATOMICAL_MODEL, JOINT_CHANNELS, POSE_NEUTRAL, FINGER, MCMURRAY_FINGER, fingerSocket, fingerTipLocal } from './anatomy.js';
import { chain, m4, v3 } from '../manobras-vestibulares/math.js';
import { limbCollision, armClearance, torsoClearance, examinerLegTableClearance } from './geometry.js';
import { EXAMINER_CONTACTS } from './contact-protocols.js';
import { MANEUVERS } from './data.js';

const SEGMENT_PAIRS = Object.freeze([
  ['shoulder', 'elbow', ANATOMY.upperArm], ['elbow', 'wrist', ANATOMY.forearm],
  ['hip', 'knee', ANATOMY.thigh], ['knee', 'ankle', ANATOMY.shin],
]);
const MATRIX_EPSILON = ANATOMICAL_MODEL.validationTolerances.matrixOrthonormal;

export class PoseValidationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'PoseValidationError';
    this.details = details;
  }
}

function fail(message, details) {
  throw new PoseValidationError(message, details);
}

export function validatePose(input, { source = 'pose' } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(`${source}: pose ausente ou inválida`);
  const pose = { ...POSE_NEUTRAL, ...input };
  for (const [key, value] of Object.entries(pose)) {
    if (!Object.hasOwn(POSE_NEUTRAL, key)) fail(`${source}: canal desconhecido: ${key}`, { key });
    if (!Number.isFinite(value)) fail(`${source}: valor não finito em ${key}`, { key, value });
    const range = JOINT_CHANNELS[key] || ANATOMICAL_MODEL.scalarControls[key];
    if (range && (value < range[0] - 1e-7 || value > range[1] + 1e-7)) {
      fail(`${source}: ${key} fora do envelope do modelo [${range[0]}, ${range[1]}]`, { key, value, range });
    }
  }
  for (const constraint of ANATOMICAL_MODEL.coupledLimits) {
    const dependency = pose[constraint.dependsOn];
    const applies = constraint.condition === 'absolute-below' ? Math.abs(dependency) < constraint.threshold
      : constraint.condition === 'absolute-above' ? Math.abs(dependency) > constraint.threshold
        : dependency > constraint.threshold;
    if (applies && (pose[constraint.channel] < constraint.range[0] - 1e-7 || pose[constraint.channel] > constraint.range[1] + 1e-7)) {
      fail(`${source}: ${constraint.channel} incompatível com ${constraint.dependsOn}`, {
        constraint: constraint.id, channel: pose[constraint.channel], dependency, range: constraint.range,
      });
    }
  }
  return pose;
}

export function applyPose(input, options = {}) {
  return Object.freeze(validatePose(input, options));
}

export function interpolatePose(from, to, amount, options = {}) {
  if (!Number.isFinite(amount)) fail('interpolation: progresso não finito', { amount });
  const t = Math.max(0, Math.min(1, amount));
  const start = validatePose(from, { source: 'interpolation start' });
  const end = validatePose(to, { source: 'interpolation end' });
  const eased = t * t * (3 - 2 * t);
  return applyPose(Object.fromEntries(Object.keys(POSE_NEUTRAL).map(key => [key, start[key] + (end[key] - start[key]) * eased])), options);
}

function occupancyLandmark(skeleton, side, landmark) {
  const limb = skeleton.limbs[side], point = matrix => m4.point(matrix, [0, 0, 0]);
  if (['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'].includes(landmark)) return point(limb[landmark]);
  if (landmark === 'trunk') return m4.point(skeleton.root, [0, ANATOMY.shoulderHeight - .05, 0]);
  if (landmark === 'pelvis') return m4.point(skeleton.root, [0, ANATOMY.hipHeight, 0]);
  if (landmark === 'hand') return m4.point(limb.wrist, [0, -.105, 0]);
  if (landmark === 'foot') return m4.point(limb.ankle, [0, -.03, .12]);
  fail(`Referência anatômica de ocupação desconhecida: ${landmark}`, { landmark });
}

function inRootFrame(root, worldPoint) {
  const delta = v3.sub(worldPoint, root.slice(12, 15));
  return [0, 4, 8].map(offset => v3.dot(delta, root.slice(offset, offset + 3)));
}

function validateExaminerInteraction(skeleton, role) {
  if (!skeleton.armInteraction) return;
  const constraints = ANATOMICAL_MODEL.examinerInteractions[skeleton.armInteraction];
  if (!constraints) fail(`${role}: protocolo de interação anatômica desconhecido`, { armInteraction: skeleton.armInteraction });
  if (skeleton.armInteraction === 'apleyKneelingFoot') {
    const forward = v3.normalize(m4.direction(skeleton.root, [0, 0, 1]));
    const kneeSupport = skeleton.contacts.find(contact => contact.part === 'knee');
    for (const side of [-1, 1]) {
      const limb = skeleton.limbs[side], rays = limb.footRays;
      const toe = v3.normalize(v3.sub(rays[0].toeWorld, rays[0].headWorld));
      const alignment = v3.dot(toe, forward);
      const hanging = kneeSupport?.side === side;
      const minimum = hanging ? constraints.minimumHangingForwardAlignment : constraints.minimumForwardAlignment;
      if (!Number.isFinite(alignment) || alignment < minimum || hanging && -toe[1] < constraints.minimumHangingDownAlignment) {
        fail(`${role}: pé do examinador voltado para trás durante Apley`, { side, alignment, minimum });
      }
      // Conservative local box includes the heel, dorsum and all toe tips.
      const corners = [];
      for (const x of [-.06, .06]) for (const y of [-.085, .038]) for (const z of [-.055, .215]) corners.push(m4.point(limb.ankle, [x, y, z]));
      const low = [0, 1, 2].map(axis => Math.min(...corners.map(corner => corner[axis])));
      const high = [0, 1, 2].map(axis => Math.max(...corners.map(corner => corner[axis])));
      const margin = constraints.footClearanceM;
      if (low[0] < constraints.tableHalfWidthM + margin && high[0] > -constraints.tableHalfWidthM - margin && low[1] < .72 + margin && high[1] > .6 - margin && low[2] < 1.025 + margin && high[2] > -1.025 - margin) {
        fail(`${role}: pé do examinador invade a maca durante Apley`, { side, low, high });
      }
    }
    return;
  }
  if (skeleton.armInteraction === 'valgusSupport') {
    const support = skeleton.contacts.find(contact => contact.role === 'support' && contact.part === 'hand');
    if (!support || support.target !== constraints.requiredTarget || support.side !== skeleton.patientSide * constraints.examinerSideFactor || !support.elbowBelow || !support.forearmForwardMinimumM) {
      fail(`${role}: o apoio do valgo não está configurado para a mão esquerda no joelho lateral`, {
        target: support?.target, side: support?.side, expectedSide: skeleton.patientSide * constraints.examinerSideFactor,
      });
    }
    return;
  }
  if (skeleton.armInteraction === 'hipKneeSupport') {
    const support = skeleton.contacts.find(contact => contact.role === 'support' && contact.part === 'hand');
    const thigh = support?.jointOccupancy?.vectors.find(vector => vector.segment === 'thigh');
    const proximalOffset = support && thigh ? v3.dot(v3.sub(support.position, support.jointOccupancy.center), thigh.direction) : -Infinity;
    const origin = skeleton.root.slice(12, 15), patientOrigin = skeleton.patientRoot?.slice(12, 15);
    const horizontalSeparation = patientOrigin ? Math.hypot(origin[0] - patientOrigin[0], origin[2] - patientOrigin[2]) : -Infinity;
    if (!support || support.target !== constraints.requiredTarget || support.side !== skeleton.patientSide * constraints.examinerSideFactor || !thigh || proximalOffset < constraints.minimumProximalOffsetM || horizontalSeparation < constraints.minimumHorizontalSeparationM) {
      fail(`${role}: apoio do quadril deve ficar acima do joelho, com o examinador lateralmente afastado`, {
        target: support?.target, side: support?.side, proximalOffset, horizontalSeparation,
      });
    }
    return;
  }
  if (skeleton.armInteraction === 'windlassApproach') {
    const working = skeleton.contacts.find(contact => contact.role === 'working' && contact.part === 'hand');
    if (!working || working.target !== constraints.requiredTarget || working.elbowBelow < constraints.elbowBelowShoulderM ||
        working.upperArmDownwardToForwardRatio < constraints.upperArmDownwardToForwardRatio ||
        working.forearmForwardMinimumM < constraints.forearmForwardMinimumM ||
        working.forearmForwardToDownwardRatio < constraints.forearmForwardToDownwardRatio) {
      fail(`${role}: Windlass exige o braço para baixo e o antebraço para a frente`, { target: working?.target, side: working?.side });
    }
    return;
  }
  if (skeleton.armInteraction !== 'bilateralTibialGrip') fail(`${role}: protocolo de interação anatômica sem validador`, { armInteraction: skeleton.armInteraction });
  const targets = { shinLateral: -skeleton.patientSide, shinMedial: skeleton.patientSide };
  const hands = skeleton.contacts.filter(contact => Object.hasOwn(targets, contact.target));
  if (hands.length !== 2 || new Set(hands.map(contact => contact.target)).size !== 2) {
    fail(`${role}: a pega da gaveta exige apoio bilateral na tíbia proximal`, { targets: hands.map(contact => contact.target) });
  }
  for (const contact of hands) {
    const expectedSide = targets[contact.target], limb = skeleton.limbs[contact.side];
    if (contact.side !== expectedSide || !limb || !contact.palmRequired) {
      fail(`${role}: mão da gaveta no lado anatômico incorreto`, { target: contact.target, expectedSide, actualSide: contact.side });
    }
    const shoulder = inRootFrame(skeleton.root, limb.shoulder.slice(12, 15));
    const elbow = inRootFrame(skeleton.root, limb.elbow.slice(12, 15));
    const wrist = inRootFrame(skeleton.root, limb.wrist.slice(12, 15));
    const handPosition = inRootFrame(skeleton.root, contact.position);
    if (contact.side * elbow[0] < constraints.elbowLateralOffsetM) {
      fail(`${role}: cotovelo cruza a linha do tronco durante a gaveta`, { side: contact.side, elbowLateralOffsetM: contact.side * elbow[0] });
    }
    if (shoulder[1] - elbow[1] < constraints.elbowBelowShoulderM || wrist[2] - elbow[2] < constraints.forearmForwardMinimumM) {
      fail(`${role}: braço não mantém a aproximação anterior e baixa da gaveta`, {
        side: contact.side, shoulderHeight: shoulder[1], elbowHeight: elbow[1], forearmForwardM: wrist[2] - elbow[2],
      });
    }
    if (contact.elbowBelow < constraints.elbowBelowShoulderM || contact.forearmForwardMinimumM < constraints.forearmForwardMinimumM) {
      fail(`${role}: orientação dos braços da gaveta não está declarada como restrição obrigatória`, { side: contact.side });
    }
    if (contact.side * wrist[0] < -constraints.wristMidlineAllowanceM || contact.side * handPosition[0] < constraints.handSideMinimumM) {
      fail(`${role}: mão ou punho atravessa a linha média na pega da gaveta`, {
        target: contact.target, side: contact.side, wristLateral: wrist[0], handLateral: handPosition[0],
      });
    }
  }
  const armsClearance = armClearance(skeleton.limbs[-1], skeleton.limbs[1]);
  if (!Number.isFinite(armsClearance) || armsClearance < constraints.armClearanceM) {
    fail(`${role}: os braços do examinador colidem durante a pega bilateral da gaveta`, {
      armsClearance, minimum: constraints.armClearanceM,
    });
  }
}

export function describeJointOccupancy(skeleton, joint, side) {
  const definition = ANATOMICAL_MODEL.jointOccupancy.joints[joint], limb = skeleton?.limbs?.[side], frame = limb?.[joint];
  if (!definition || !frame) fail(`Articulação sem vetores de ocupação: ${joint}`, { joint, side });
  const center = m4.point(frame, [0, 0, 0]);
  const vectors = definition.map(({ segment, landmark }) => {
    const end = occupancyLandmark(skeleton, side, landmark);
    const delta = v3.sub(end, center);
    if (v3.length(delta) < .01) fail(`Vetor de ocupação degenerado: ${joint}.${segment}`, { joint, side, segment });
    return { segment, direction: v3.normalize(delta), end, geometry: ANATOMICAL_MODEL.collisionGeometry.patientLegSegments?.[segment] };
  });
  return { joint, side, center, frame, halfAngleDegrees: ANATOMICAL_MODEL.jointOccupancy.halfAngleDegrees, vectors };
}

function blockedByJoint(articulation, direction) {
  const threshold = Math.cos(articulation.halfAngleDegrees * Math.PI / 180);
  return articulation.vectors.find(occupied => v3.dot(v3.normalize(direction), v3.normalize(occupied.direction)) >= threshold - 1e-6);
}

function sameVector(actual, expected, tolerance = MATRIX_EPSILON) {
  return actual?.length === expected?.length && actual.every((value, index) =>
    Number.isFinite(value) && Math.abs(value - expected[index]) <= tolerance);
}

function sameGeometry(actual, expected) {
  if (!actual || !expected) return actual === expected;
  const keys = Object.keys(expected);
  return keys.length === Object.keys(actual).length && keys.every(key =>
    Number.isFinite(actual[key]) && Math.abs(actual[key] - expected[key]) <= MATRIX_EPSILON);
}

function verifyJointOccupancyMetadata(contact, patientSkeleton, patientSide, role) {
  const definition = ANATOMICAL_MODEL.jointOccupancy.contactSites[contact.target];
  const articulation = contact.jointOccupancy;
  if (!definition || !articulation) fail(`${role}: contato articular sem associação anatômica`, { target: contact.target });
  const expectedSide = patientSide * definition.sideFactor;
  const expected = describeJointOccupancy(patientSkeleton, definition.joint, expectedSide);
  const vectorsMatch = Array.isArray(articulation.vectors) && articulation.vectors.length === expected.vectors.length &&
    articulation.vectors.every((vector, index) => {
      const source = expected.vectors[index];
      return vector.segment === source.segment && sameVector(vector.direction, source.direction) &&
        sameVector(vector.end, source.end) && sameGeometry(vector.geometry, source.geometry);
    });
  if (articulation.joint !== expected.joint || articulation.side !== expected.side ||
      articulation.halfAngleDegrees !== expected.halfAngleDegrees || !sameVector(articulation.center, expected.center) ||
      !sameVector(articulation.frame, expected.frame) || !vectorsMatch) {
    fail(`${role}: metadados da ocupação articular divergem do paciente`, { target: contact.target, joint: definition.joint, side: expectedSide });
  }
}

export function mcmurrayHandCollision(contact, wrist, limb) {
  const samples = [];
  const addSphere = (frame, origin, radii, rings = 5, sectors = 12, part = 'wrist') => {
    for (let ring = 0; ring <= rings; ring++) {
      const phi = Math.PI * ring / rings;
      for (let sector = 0; sector < sectors; sector++) {
        const theta = 2 * Math.PI * sector / sectors;
        samples.push({ point: m4.point(frame, [
          origin[0] + radii[0] * Math.sin(phi) * Math.cos(theta),
          origin[1] + radii[1] * Math.cos(phi),
          origin[2] + radii[2] * Math.sin(phi) * Math.sin(theta),
        ]), part });
      }
    }
  };
  addSphere(wrist, [0, 0, 0], [.028, .025, .023], 4, 10, 'wrist');
  addSphere(wrist, [0, -.057, 0], [.043, .061, .02], 6, 12, 'palm');
  const grip = limb.grip ?? 0;
  for (let index = 0; index < 4; index++) {
    let frame = chain(wrist, m4.translation(...fingerSocket(contact.side,index)), m4.rx(-grip * FINGER.flexionDegrees[0] * Math.PI / 180));
    const lengths = [FINGER.proximal[index], FINGER.middle, FINGER.distal], radii = FINGER.radii;
    for (let segment = 0; segment < lengths.length; segment++) {
      const length = lengths[segment], radius = radii[segment];
      const part = index === 1 && segment === 2 ? 'index-tip' : 'finger';
      for (let sample = 0; sample <= 4; sample++) for (const [x, z] of [[radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
        samples.push({ point: m4.point(frame, [x, -length * sample / 4, z]), part });
      }
      if (segment < lengths.length - 1) frame = chain(frame, m4.translation(0, -length, 0), m4.rx(-grip * FINGER.flexionDegrees[segment + 1] * Math.PI / 180));
    }
  }
  for (const [frame, length, radius] of [[limb.thumb.cmc, THUMB_BIND.proximal, .012], [limb.thumb.mcp, THUMB_BIND.distal, .01]]) {
    for (let sample = 0; sample <= 4; sample++) for (const [x, z] of [[radius, 0], [-radius, 0], [0, radius], [0, -radius]]) {
      samples.push({ point: m4.point(frame, [x, -length * sample / 4, z]), part: 'thumb' });
    }
  }
  const articulation = contact.jointOccupancy, center = articulation.center;
  const kneeRadius = ANATOMICAL_MODEL.collisionGeometry.kneeRadiusM, rules = ANATOMICAL_MODEL.examinerInteractions.mcmurray;
  for (const { point, part } of samples) {
    const delta = v3.sub(point, center), distance = v3.length(delta);
    if (part === 'index-tip' && v3.length(v3.sub(point, contact.position)) <= .012) continue;
    if (distance < kneeRadius) return { segment: 'patella', part, clearance: distance - kneeRadius, point };
    for (const segment of articulation.vectors) {
      if (!segment.geometry || !segment.end) continue;
      const axis = v3.sub(segment.end, center), length = v3.length(axis), direction = v3.scale(axis, 1 / length);
      const start = v3.add(center, v3.scale(direction, segment.geometry.startFromJointM));
      const end = v3.add(center, v3.scale(direction, segment.geometry.endFromJointM));
      const shaft = v3.sub(end, start), fraction = Math.max(0, Math.min(1, v3.dot(v3.sub(point, start), shaft) / v3.dot(shaft, shaft)));
      const nearest = v3.add(start, v3.scale(shaft, fraction)), clearance = v3.length(v3.sub(point, nearest)) - segment.geometry.radiusM;
      if (clearance < 0) return { segment: segment.segment, part, clearance, point };
    }
  }
  return null;
}

function validateMcMurrayHand(contact, skeleton, role) {
  if (!contact.mcmurrayInterline) return;
  const rules = ANATOMICAL_MODEL.examinerInteractions.mcmurray;
  const limb = skeleton.limbs[contact.side], wrist = limb?.wrist, articulation = contact.jointOccupancy;
  if (!wrist || !articulation || contact.supportSurface !== 'fingertips' || !contact.fingertip ||
      contact.reach !== rules.fingertipReachM || contact.grip !== MCMURRAY_FINGER.grip || contact.padding !== 0) {
    fail(`${role}: contrato de palpação digital do McMurray foi alterado`, { target: contact.target });
  }
  const center = articulation.center;
  const radial = v3.sub(contact.position, center), radius = v3.length(radial);
  const direction = v3.normalize(radial);
  const anterior = v3.normalize(m4.direction(skeleton.patientRoot, [0, 0, 1]));
  const lateralAxis = v3.normalize(m4.direction(skeleton.patientRoot, [1, 0, 0]));
  const sideSign = contact.target === 'kneeMedial' ? -skeleton.patientSide : skeleton.patientSide;
  if (contact.target !== 'kneeMedial' && contact.target !== 'kneeLateral') {
    fail(`${role}: alvo fora da interlinha no protocolo McMurray`, { target: contact.target });
  }
  const sideAlignment = sideSign * v3.dot(direction, lateralAxis);
  const anteriorAlignment = v3.dot(direction, anterior);
  const prior = EXAMINER_CONTACTS.mcmurray[Math.max(0, skeleton.stepIndex - 1)]
    ?.find(item => item.role === contact.role && item.part === contact.part);
  const fraction = Math.max(0, Math.min(1, skeleton.progress - skeleton.stepIndex + 1));
  const progressBlend = fraction * fraction * (3 - 2 * fraction);
  const changingSide = prior && prior.target !== contact.target && progressBlend < 1;
  const expectedRadius = rules.interlineSurfaceRadiusM + (changingSide ? rules.transferLiftM * Math.sin(Math.PI * progressBlend) : 0);
  if (contact.established && (sideAlignment < rules.minimumInterlineSideAlignment ||
      anteriorAlignment < rules.minimumAnteriorAlignment || Math.abs(radius - rules.interlineSurfaceRadiusM) > 1e-4)) {
    fail(`${role}: contato estabelecido do McMurray não está na interlinha anterolateral`, {
      target: contact.target, sideAlignment, anteriorAlignment, radius,
    });
  }
  if (!contact.established && (anteriorAlignment < rules.minimumAnteriorAlignment || Math.abs(radius - expectedRadius) > 1e-4)) {
    fail(`${role}: transferência do McMurray não mantém afastamento anterior`, { target: contact.target, anteriorAlignment, radius, expectedRadius });
  }

  const collision = mcmurrayHandCollision(contact, wrist, limb);
  if (collision) fail(`${role}: mão ou punho do McMurray colide com ${collision.segment}`, {
    target: contact.target, segment: collision.segment, part: collision.part,
    clearance: collision.clearance, point: collision.point,
  });
}

export function adjustContactNormalForOccupancy(contact, preferred, axis) {
  const articulation = contact.jointOccupancy;
  const targetDirection = contact.occupancyDirection;
  const blockedTarget = targetDirection && blockedByJoint(articulation, targetDirection);
  if (blockedTarget) fail(`${contact.target}: vetor de contato já ocupado por ${blockedTarget.segment}`, {
    target: contact.target, joint: articulation.joint, segment: blockedTarget.segment,
  });
  if (!blockedByJoint(articulation, preferred)) return preferred;

  const normalAxis = v3.normalize(axis);
  const projected = v3.sub(preferred, v3.scale(normalAxis, v3.dot(preferred, normalAxis)));
  if (v3.length(projected) < 1e-5) fail(`${contact.target}: orientação de pegada degenerada`, { joint: articulation.joint });
  const base = v3.normalize(projected);
  const tangent = v3.normalize(v3.cross(normalAxis, base));
  const maxDegrees = ANATOMICAL_MODEL.jointOccupancy.maxSurfaceAdaptationDegrees;
  for (let degrees = .5; degrees <= maxDegrees; degrees += .5) for (const sign of [1, -1]) {
    const angle = degrees * Math.PI / 180;
    const candidate = v3.normalize(v3.add(v3.scale(base, Math.cos(angle)), v3.scale(tangent, sign * Math.sin(angle))));
    if (!blockedByJoint(articulation, candidate)) return candidate;
  }
  const blocker = blockedByJoint(articulation, preferred);
  fail(`${contact.target}: não há orientação de pegada livre dentro de ${maxDegrees} graus`, {
    target: contact.target, joint: articulation.joint, segment: blocker?.segment, maxDegrees,
  });
}

function validateContactOccupancy(contacts, role, patientSide, patientSkeleton) {
  const contactSites = ANATOMICAL_MODEL.jointOccupancy.contactSites;
  const jointContacts = [];
  for (const contact of contacts) {
    if (!(contact.jointOccupancy || Object.hasOwn(contactSites, contact.target))) continue;
    const articulation = contact.jointOccupancy;
    if (!articulation) fail(`${role}: contato articular sem associação anatômica`, { target: contact.target });
    if (!contact.position?.every(Number.isFinite) || !articulation.center?.every(Number.isFinite)) {
      fail(`${role}: posição articular inválida`, { target: contact.target });
    }
    verifyJointOccupancyMetadata(contact, patientSkeleton, patientSide, role);
    if (v3.length(v3.sub(contact.position, articulation.center)) <= ANATOMICAL_MODEL.jointOccupancy.contactRadiusM) jointContacts.push(contact);
  }
  const minimumAlignment = Math.cos(ANATOMICAL_MODEL.jointOccupancy.halfAngleDegrees * Math.PI / 180);
  const directionsOf = contact => {
    const definition = contactSites[contact.target], articulation = contact.jointOccupancy;
    if (!definition || !articulation) {
      fail(`${role}: contato articular sem associação anatômica`, { target: contact.target });
    }
    if (articulation.joint !== definition.joint || articulation.side !== patientSide * definition.sideFactor) {
      fail(`${role}: articulação ou lado anatômico incompatível com o contato`, {
        target: contact.target, expectedJoint: definition.joint, actualJoint: articulation.joint,
        expectedSide: patientSide * definition.sideFactor, actualSide: articulation.side,
      });
    }
    const direction = contact.occupancyDirection;
    if (!direction || direction.length !== 3 || !direction.every(Number.isFinite) || v3.length(direction) < 1e-6) {
      fail(`${role}: direção ocupada ausente no contato articular`, { target: contact.target, joint: articulation.joint });
    }
    const actualDirection = v3.normalize(v3.sub(contact.position, articulation.center));
    if (v3.length(v3.sub(v3.normalize(direction), actualDirection)) > MATRIX_EPSILON) {
      fail(`${role}: vetor de apoio ocupado ou incompatível com a posição do contato`, { target: contact.target });
    }
    return [{ source: 'vetor do ponto de apoio', direction: actualDirection }];
  };
  for (const contact of jointContacts) {
    const articulation = contact.jointOccupancy;
    for (const { source, direction } of directionsOf(contact)) for (const occupied of articulation.vectors) {
      const alignment = v3.dot(direction, v3.normalize(occupied.direction));
      if (alignment >= minimumAlignment - 1e-6) {
        fail(`${role}: vetor de apoio ocupado em ${articulation.joint} pelo segmento ${occupied.segment}`, {
          target: contact.target, joint: articulation.joint, side: articulation.side, segment: occupied.segment,
          alignment, angleDegrees: Math.acos(Math.max(-1, Math.min(1, alignment))) * 180 / Math.PI,
          coneDegrees: articulation.halfAngleDegrees, source,
        });
      }
    }
  }
  for (let i = 0; i < jointContacts.length; i++) for (let j = i + 1; j < jointContacts.length; j++) {
    const a = jointContacts[i], b = jointContacts[j], articulation = a.jointOccupancy;
    if (articulation.joint !== b.jointOccupancy.joint || articulation.side !== b.jointOccupancy.side) continue;
    for (const directionA of directionsOf(a)) for (const directionB of directionsOf(b)) {
      const alignment = v3.dot(directionA.direction, directionB.direction);
      if (alignment >= minimumAlignment - 1e-6) {
        fail(`${role}: pontos de apoio ocupam o mesmo vetor em ${articulation.joint}`, {
          targets: [a.target, b.target], joint: articulation.joint, side: articulation.side,
          alignment, coneDegrees: articulation.halfAngleDegrees,
          sources: [directionA.source, directionB.source],
        });
      }
    }
  }
}

// Contact metadata belongs to the planned grip. The fitted wrist and
// elbow need fresh world-space checks after the hand settles on the skin.
// The hinge is local X. Axial twist around the distal Y does not change
// the bend. An unsigned angle alone accepts an equally large reverse bend.
function validateHinge(role, side, proximal, distal, key, name, sign) {
  const axis = distal.slice(4, 7);
  const lateral = v3.dot(proximal.slice(0, 3), axis);
  const degrees = Math.atan2(sign * v3.dot(proximal.slice(8, 11), axis),
    v3.dot(proximal.slice(4, 7), axis)) * 180 / Math.PI;
  const range = JOINT_CHANNELS[key];
  if (Math.abs(lateral) > MATRIX_EPSILON) {
    fail(`${role}: dobra do ${name} fora do eixo`, { side, key, lateral });
  }
  if (degrees < range[0] - 1e-6 || degrees > range[1] + 1e-6) {
    fail(`${role}: flexão do ${name} excede o modelo`, { side, key, degrees, range });
  }
}

function validateChains(skeleton, role) {
  const frames = [skeleton.root, skeleton.pelvisFrame, skeleton.waistFrame].filter(Boolean);
  for (const side of [-1, 1]) {
    const limb = skeleton.limbs[side];
    if (!limb) fail(`${role}: membro do lado ${side} ausente`);
    for (const key of ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']) {
      if (!limb[key]) fail(`${role}: articulação ${key} ausente no lado ${side}`);
      frames.push(limb[key]);
    }
    if (limb.plane) {
      if (skeleton.kinematicRole === 'examiner') fail(`${role}: apoio sem plano escapular prescrito`);
      frames.push(limb.plane);
      const relative = i => v3.dot(skeleton.root.slice(0,3),limb.plane.slice(i,i+3));
      const plane = -side * Math.atan2(relative(8),relative(0)) * 180 / Math.PI;
      if (plane < JOINT_CHANNELS.shP[0]-1e-6 || plane > JOINT_CHANNELS.shP[1]+1e-6 ||
          v3.length(v3.sub(limb.plane.slice(4,7), skeleton.root.slice(4,7))) > 1e-6 ||
          v3.length(v3.sub(limb.plane.slice(12,15),limb.shoulder.slice(12,15))) > 1e-6) {
        fail(`${role}: plano escapular inválido`, {side,plane});
      }
    }
    const expectedShoulder = m4.point(skeleton.root, [side * ANATOMY.shoulderWidth / 2, ANATOMY.shoulderHeight, 0]);
    const shoulderError = v3.length(v3.sub(limb.shoulder.slice(12, 15), expectedShoulder));
    if (shoulderError > ANATOMICAL_MODEL.validationTolerances.shoulderAttachmentM) {
      fail(`${role}: ombro fora da origem anatômica no tronco`, { side, shoulderError });
    }
  }
  for (const [index, matrix] of frames.entries()) {
    if (matrix.length !== 16 || !matrix.every(Number.isFinite)) fail(`${role}: transformação não finita`, { index });
    if (Math.abs(matrix[3]) > MATRIX_EPSILON || Math.abs(matrix[7]) > MATRIX_EPSILON || Math.abs(matrix[11]) > MATRIX_EPSILON || Math.abs(matrix[15] - 1) > MATRIX_EPSILON) {
      fail(`${role}: matriz afim inválida`, { index });
    }
    const axes = [[matrix[0], matrix[1], matrix[2]], [matrix[4], matrix[5], matrix[6]], [matrix[8], matrix[9], matrix[10]]];
    for (const axis of axes) if (Math.abs(v3.length(axis) - 1) > MATRIX_EPSILON) fail(`${role}: segmento escalado`, { index, length: v3.length(axis) });
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (Math.abs(v3.dot(axes[i], axes[j])) > MATRIX_EPSILON) fail(`${role}: eixos não ortogonais`, { index });
    if (Math.abs(v3.dot(v3.cross(axes[0], axes[1]), axes[2]) - 1) > MATRIX_EPSILON) {
      fail(`${role}: reflexão não permitida no quadro anatômico`, { index });
    }
  }
  const point = matrix => matrix.slice(12, 15);
  for (const side of [-1, 1]) for (const [start, end, expected] of SEGMENT_PAIRS) {
    const actual = v3.length(v3.sub(point(skeleton.limbs[side][start]), point(skeleton.limbs[side][end])));
    if (Math.abs(actual - expected) > ANATOMICAL_MODEL.validationTolerances.segmentLengthM) fail(`${role}: comprimento inválido em ${start}-${end}`, { side, expected, actual });
    const endpoint = m4.point(skeleton.limbs[side][start], [0, -expected, 0]);
    const axisError = v3.length(v3.sub(endpoint, point(skeleton.limbs[side][end])));
    if (axisError > ANATOMICAL_MODEL.validationTolerances.segmentLengthM) {
      fail(`${role}: eixo local desconectado em ${start}-${end}`, { side, axisError });
    }
  }
  for (const side of [-1, 1]) {
    const limb = skeleton.limbs[side];
    const hip = m4.point(skeleton.pelvisFrame || skeleton.root, [side * ANATOMY.hipWidth / 2, ANATOMY.hipHeight, 0]);
    const hipError = v3.length(v3.sub(hip, point(limb.hip)));
    if (hipError > ANATOMICAL_MODEL.validationTolerances.segmentLengthM) {
      fail(`${role}: quadril desconectado da pelve`, { side, hipError });
    }
    validateHinge(role, side, limb.shoulder, limb.elbow, 'elbow', 'cotovelo', -1);
    validateHinge(role, side, limb.hip, limb.knee, 'knee', 'joelho', 1);
    if (skeleton.kinematicRole === 'examiner') {
      const wristAlignment = v3.dot(limb.elbow.slice(4, 7), limb.wrist.slice(4, 7));
      const wristLimit = ANATOMICAL_MODEL.validationTolerances.examinerWristAxisDegrees;
      if (wristAlignment < Math.cos(wristLimit * Math.PI / 180) - 1e-6) fail(`${role}: orientação do punho excede o envelope do modelo`, { side, alignment: wristAlignment, maxDegrees: wristLimit });
    }
  }
  const crossing = limbCollision(skeleton);
  if (crossing) fail(`${role}: membros se atravessam`, crossing);
}

function validateTorso(skeleton, role) {
  for (const side of [-1, 1]) {
    const limb = skeleton.limbs[side];
    const clearance = Math.min(...skeleton.collisionVolumes.map(volume => torsoClearance(limb, [volume])));
    const tolerance = ANATOMICAL_MODEL.validationTolerances.torsoPenetrationM;
    if (!Number.isFinite(clearance) || clearance < -tolerance) fail(`${role}: braço atravessa um tronco`, { side, clearance, tolerance: -tolerance });
  }
}

function validatePinch(contact, limb, role) {
  const { finger, aperture } = contact.pinch;
  const pads = posedPinch(limb, contact.side, finger);
  const error = v3.length(v3.sub(pads.center, contact.position));
  if (!Number.isFinite(pads.aperture + aperture + error) || Math.abs(pads.aperture-aperture) > .00001 ||
      error > ANATOMICAL_MODEL.validationTolerances.contactPositionM) {
    fail(`${role}: pinça fora do alvo ou com abertura incorreta`, { finger, aperture, measured: pads.aperture, error });
  }
  return pads.center;
}

function validateApproach(contact, skeleton, role) {
  if (contact.pinch && contact.established) validatePinch(contact, skeleton.limbs[contact.side], role);
  if (contact.part === 'hand' && (contact.elbowBelow !== undefined || contact.forearmForwardMinimumM !== undefined || contact.upperArmDownwardToForwardRatio !== undefined || contact.forearmForwardToDownwardRatio !== undefined)) {
    const limb = skeleton.limbs[contact.side];
    if (contact.elbowBelow !== undefined) {
      const drop = limb.shoulder[13] - limb.elbow[13];
      if (!Number.isFinite(drop) || drop < contact.elbowBelow - 1e-6) {
        fail(`${role}: cotovelo acima do limite inferior declarado`, { target: contact.target, drop, minimum: contact.elbowBelow });
      }
    }
    if (contact.forearmForwardMinimumM !== undefined) {
      const axis = m4.direction(skeleton.root, [0, 0, 1]);
      if (!contact.forearmForwardAxis?.every(Number.isFinite) || v3.length(v3.sub(contact.forearmForwardAxis, axis)) > MATRIX_EPSILON) {
        fail(`${role}: eixo anterior do antebraço incompatível com o tronco`, { target: contact.target });
      }
      const wrist = inRootFrame(skeleton.root, limb.wrist.slice(12, 15));
      const elbow = inRootFrame(skeleton.root, limb.elbow.slice(12, 15));
      const axisLocal = [0, 4, 8].map(offset => v3.dot(axis, skeleton.root.slice(offset, offset + 3)));
      const forward = v3.dot(v3.sub(wrist, elbow), axisLocal);
      if (!Number.isFinite(forward) || forward < contact.forearmForwardMinimumM - 1e-6) {
        fail(`${role}: antebraço não projeta para a frente`, { target: contact.target, forward, minimum: contact.forearmForwardMinimumM });
      }
    }
    if (contact.upperArmDownwardToForwardRatio !== undefined || contact.forearmForwardToDownwardRatio !== undefined) {
      const downAxis = [0, -1, 0], forwardAxis = m4.direction(skeleton.root, [0, 0, 1]);
      if (!contact.armDownAxis?.every(Number.isFinite) || !contact.forearmForwardAxis?.every(Number.isFinite) ||
          v3.length(v3.sub(contact.armDownAxis, downAxis)) > MATRIX_EPSILON ||
          v3.length(v3.sub(contact.forearmForwardAxis, forwardAxis)) > MATRIX_EPSILON) {
        fail(`${role}: eixos de aproximação do braço incompatíveis com o corpo e a gravidade`, { target: contact.target });
      }
      const shoulder = limb.shoulder.slice(12, 15), elbow = limb.elbow.slice(12, 15), wrist = limb.wrist.slice(12, 15);
      const upperDown = v3.dot(v3.sub(elbow, shoulder), downAxis);
      const upperForward = Math.abs(v3.dot(v3.sub(elbow, shoulder), forwardAxis));
      const forearmForward = v3.dot(v3.sub(wrist, elbow), forwardAxis);
      const forearmDown = Math.abs(v3.dot(v3.sub(wrist, elbow), downAxis));
      if (contact.upperArmDownwardToForwardRatio !== undefined && upperDown < upperForward * contact.upperArmDownwardToForwardRatio - 1e-6) {
        fail(`${role}: braço superior projeta-se para a frente em vez de para baixo`, { target: contact.target, upperDown, upperForward });
      }
      if (contact.forearmForwardToDownwardRatio !== undefined && forearmForward < forearmDown * contact.forearmForwardToDownwardRatio - 1e-6) {
        fail(`${role}: antebraço aponta para baixo em vez de para a frente`, { target: contact.target, forearmForward, forearmDown });
      }
    }
  }
}

export function wristDeviation({ elbow, wrist }, side) {
  const axis = elbow.slice(4, 7);
  return -side * Math.atan2(v3.dot(axis, wrist.slice(0, 3)), v3.dot(axis, wrist.slice(4, 7))) * 180 / Math.PI;
}

export function validateFittedContact(skeleton) {
  const role = `${skeleton.maneuverId}: examinador após apoio`;
  validateChains(skeleton, role);
  validateTorso(skeleton, role);
  validateExaminerInteraction(skeleton, role);
  for (const contact of skeleton.contacts) validateApproach(contact, skeleton, role);
  for (const side of [-1, 1]) {
    const value = wristDeviation(skeleton.limbs[side], side);
    const range = JOINT_CHANNELS.wDev;
    if (!Number.isFinite(value) || value < range[0] - 1e-6 || value > range[1] + 1e-6) {
      fail(`${role}: desvio lateral do punho fora do limite`, { side, key: 'wDev', value, range });
    }
  }
  const crossing = limbCollision(skeleton, skeleton.patientSkeleton);
  if (crossing) fail(`${role}: membros se atravessam após o apoio das mãos`, crossing);
  return skeleton;
}

export function validateSkeleton(skeleton, { role = 'manequim' } = {}) {
  if (!skeleton?.root || !skeleton?.limbs) fail(`${role}: cadeia anatômica ausente`);
  const contacts = skeleton.contacts || [];
  let occupancyPatient = skeleton;
  if (skeleton.kinematicRole === 'examiner') {
    const patient = skeleton.patientSkeleton;
    const patientJoints = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'];
    if (!patient || Object.keys(patient).sort().join(',') !== 'limbs,root' || patient.kinematicRole ||
        !patient.limbs || Object.keys(patient.limbs).sort().join(',') !== '-1,1' ||
        [-1, 1].some(side => !patient.limbs[side] || Object.keys(patient.limbs[side]).sort().join(',') !== patientJoints.slice().sort().join(','))) {
      fail(`${role}: esqueleto do paciente associado ausente ou inválido`);
    }
    validateSkeleton(patient, { role: `${role}: paciente associado` });
    if (!sameVector(skeleton.patientRoot, patient.root)) fail(`${role}: root do paciente diverge do snapshot anatômico`);
    occupancyPatient = patient;
    const { maneuverId, stepIndex, patientSide, progress, pulse } = skeleton;
    const steps = EXAMINER_CONTACTS[maneuverId];
    if (patientSide !== -1 && patientSide !== 1) fail(`${role}: lado do paciente inválido`, { patientSide });
    if (!steps || !Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= steps.length) {
      fail(`${role}: etapa do protocolo inválida`, { maneuverId, stepIndex });
    }
    const epsilon = 1e-8;
    const expectedStep = Number.isFinite(progress) ? Math.ceil(progress) : NaN;
    const epsilonStep = Number.isFinite(progress) ? Math.ceil(progress - epsilon) : NaN;
    if (!Number.isFinite(progress) || progress < -epsilon || progress > steps.length - 1 + epsilon ||
        stepIndex !== expectedStep && stepIndex !== epsilonStep) {
      fail(`${role}: progresso incompatível com a etapa`, { maneuverId, stepIndex, progress });
    }
    if (!Number.isFinite(pulse) || pulse < -1 - 1e-7 || pulse > 1 + 1e-7) fail(`${role}: pulso inválido`, { pulse });
    const contract = EXAMINER_CONTACTS[skeleton.maneuverId]?.[skeleton.stepIndex];
    if (!contract || contacts.length !== contract.length) {
      fail(`${role}: contatos essenciais ausentes ou contrato desconhecido`, { maneuverId: skeleton.maneuverId, stepIndex: skeleton.stepIndex });
    }
    const previous = steps[Math.max(0, stepIndex - 1)];
    const blendFraction = Math.max(0, Math.min(1, progress - stepIndex + 1));
    const blend = blendFraction * blendFraction * (3 - 2 * blendFraction);
    for (const spec of contract) {
      const matches = contacts.filter(contact => contact.target === spec.target && contact.part === spec.part && contact.role === spec.role);
      const expectedSide = skeleton.patientSide * (spec.armSide || (spec.role === 'support' ? -1 : 1));
      if (matches.length !== 1 || matches[0].side !== expectedSide) {
        fail(`${role}: contato incompatível com a mão ou apoio definido no protocolo`, { target: spec.target, expectedSide });
      }
      for (const key of ['palmRequired', 'orientationRequired', 'supportSurface', 'fingertip', 'padding', 'grip', 'mcmurrayInterline', 'elbowBelow', 'forearmForwardMinimumM', 'upperArmDownwardToForwardRatio', 'forearmForwardToDownwardRatio']) {
        if (spec[key] !== undefined && matches[0][key] !== spec[key]) {
          fail(`${role}: restrição obrigatória do contato foi alterada`, { target: spec.target, key });
        }
      }
      if (spec.pinch && Object.keys(spec.pinch).some(key => spec.pinch[key] !== matches[0].pinch?.[key])) {
        fail(`${role}: pinça do protocolo alterada`, { target: spec.target });
      }
      const prior = previous.find(item => item.role === spec.role && item.part === spec.part);
      let established = spec.engageAt === undefined || progress >= spec.engageAt;
      if (prior && prior.target !== spec.target && blend < 1) established = false;
      const expectedReach = prior && prior.reach !== spec.reach && blend < 1
        ? (prior.reach || .065) * (1 - blend) + (spec.reach || .065) * blend
        : spec.reach;
      if (expectedReach !== undefined && matches[0].reach !== expectedReach) {
        fail(`${role}: alcance do contato incompatível com a transição`, { target: spec.target, reach: matches[0].reach, expectedReach });
      }
      if (maneuverId === 'tinel' && spec.target === 'median') established = pulse > .9;
      if (matches[0].established !== established) {
        fail(`${role}: estado de contato incompatível com o progresso`, { target: spec.target, established: matches[0].established, expected: established, progress, pulse });
      }
    }
  }
  validateChains(skeleton, role);
  validateContactOccupancy(contacts, role, skeleton.patientSide, occupancyPatient);
  if (skeleton.kinematicRole === 'examiner') validateExaminerInteraction(skeleton, role);
  for (const contact of contacts) {
    if (skeleton.maneuverId === 'mcmurray') validateMcMurrayHand(contact, skeleton, role);
    if (contact.part === 'hand') {
      const wrist = skeleton.limbs[contact.side]?.wrist;
      if (!wrist) fail(`${role}: mão de contato ausente`, { target: contact.target, side: contact.side });
      const palmNormal = m4.direction(wrist, ANATOMICAL_MODEL.hand.palmNormalLocal);
      for (const normal of [contact.actualNormal, contact.actualPalmNormal].filter(Boolean)) {
        if (v3.length(v3.sub(normal, palmNormal)) > MATRIX_EPSILON) {
          fail(`${role}: orientação do contato essencial inválida: metadados não correspondem à palma`, { target: contact.target });
        }
      }
    }
    validateApproach(contact, skeleton, role);
    if (contact.part === 'hand' && contact.role === 'support') {
      if (!ANATOMICAL_MODEL.hand.supportSurfaces.includes(contact.supportSurface)) {
        fail(`${role}: superfície do apoio não definida`, { target: contact.target, supportSurface: contact.supportSurface });
      }
      if (contact.supportSurface === 'fingertips' && !contact.fingertip) {
        fail(`${role}: apoio indicado pelas pontas dos dedos sem contato digital`, { target: contact.target });
      }
    }
    if (contact.part === 'hand') {
      const reach = contact.reach ?? .065;
      if (!Number.isFinite(reach) || reach <= 0 || reach > ANATOMICAL_MODEL.hand.maximumContactReachM + 1e-7) {
        fail(`${role}: contato além do alcance físico da mão`, { target: contact.target, reach });
      }
    }
    const palmarSupport = contact.part === 'hand' && (contact.palmRequired || contact.supportSurface === 'palm');
    if (palmarSupport) {
      const wrist = skeleton.limbs[contact.side]?.wrist;
      const actualPalm = wrist && m4.direction(wrist, ANATOMICAL_MODEL.hand.palmNormalLocal);
      if (!contact.normal || !actualPalm) {
        fail(`${role}: contato palmar sem orientação anatômica`, { target: contact.target });
      }
      const alignment = v3.dot(v3.normalize(v3.scale(contact.normal, -1)), v3.normalize(actualPalm));
      const tolerance = ANATOMICAL_MODEL.validationTolerances.palmFacingDegrees;
      if (!Number.isFinite(alignment) || alignment < Math.cos(tolerance * Math.PI / 180)) {
        fail(`${role}: a mão de apoio não usa a palma em ${contact.target}`, {
          target: contact.target, alignment, toleranceDegrees: tolerance,
        });
      }
    }
    if (contact.part === 'hand' && contact.fingertip && (!Number.isFinite(skeleton.limbs[contact.side]?.grip) || skeleton.limbs[contact.side].grip !== contact.grip)) {
      fail(`${role}: flexão digital incompatível com a mão renderizada`, { target: contact.target });
    }
    if (contact.established === false) continue;
    if (!contact.actual || !contact.position || !contact.actual.every(Number.isFinite) || !contact.position.every(Number.isFinite)) {
      fail(`${role}: contato essencial sem posição válida`, { target: contact.target });
    }
    let actual = contact.supportSurface === 'thumb' ? skeleton.limbs[contact.side].thumb.tip
      : contact.pinch ? validatePinch(contact, skeleton.limbs[contact.side], role) : contact.part === 'hand'
      ? m4.point(skeleton.limbs[contact.side].wrist, contact.fingertip ? fingerTipLocal(contact.side, contact.grip) : [0, -(contact.reach || .065), contact.padding ?? .02])
      : contact.actual;
    if (skeleton.maneuverId === 'hawkins-kennedy' && contact.target === 'oppositeShoulder') actual = v3.sub(actual, v3.scale(contact.normal, FINGER.radii[2]));
    if (contact.part === 'forearm') {
      const limb = skeleton.limbs[contact.side], elbow = limb.elbow.slice(12, 15), wrist = limb.wrist.slice(12, 15);
      const segment = v3.sub(wrist, elbow);
      const fraction = Math.max(0, Math.min(1, v3.dot(v3.sub(contact.position, elbow), segment) / v3.dot(segment, segment)));
      const axisPoint = v3.add(elbow, v3.scale(segment, fraction));
      const radius = ANATOMICAL_MODEL.collisionGeometry.armShafts.find(shape => shape.segment === 'elbow').radiusM;
      actual = v3.add(axisPoint, v3.scale(v3.normalize(v3.sub(contact.position, axisPoint)), radius));
    }
    const error = v3.length(v3.sub(actual, contact.position));
    const tolerance = contact.part === 'forearm'
      ? ANATOMICAL_MODEL.validationTolerances.forearmContactPositionM
      : ANATOMICAL_MODEL.validationTolerances.contactPositionM;
    if (!Number.isFinite(error) || error > tolerance) {
      fail(`${role}: contato essencial não fechado`, { target: contact.target, error, tolerance });
    }
    if (contact.orientationRequired) {
      if (!contact.orientationNormal || !contact.actualNormal) {
        fail(`${role}: orientação exigida sem quadro de contato`, { target: contact.target });
      }
      const actualNormal = contact.part === 'hand'
        ? m4.direction(skeleton.limbs[contact.side].wrist, ANATOMICAL_MODEL.hand.palmNormalLocal)
        : contact.actualNormal;
      const expectedNormal = contact.part === 'hand' ? v3.scale(contact.normal, -1) : contact.orientationNormal;
      const alignment = v3.dot(v3.normalize(expectedNormal), v3.normalize(actualNormal));
      const orientationLimit = ANATOMICAL_MODEL.validationTolerances.contactNormalDegrees;
      const minimumAlignment = Math.cos(orientationLimit * Math.PI / 180);
      if (!Number.isFinite(alignment) || alignment < minimumAlignment) {
        fail(`${role}: orientação do contato essencial inválida`, { target: contact.target, alignment, toleranceDegrees: orientationLimit });
      }
    }
  }
  if (skeleton.kinematicRole === 'examiner') {
    if (!Array.isArray(skeleton.collisionVolumes) || skeleton.collisionVolumes.length !== 6) fail(`${role}: volumes de colisão ausentes`);
    // Read the clinical contract at runtime: the solver cannot declare the couch absent.
    const maneuver = MANEUVERS.find(item => item.id === skeleton.maneuverId);
    const step = maneuver?.steps[skeleton.stepIndex];
    if (!step) fail(`${role}: postura clínica sem contrato`, { maneuverId: skeleton.maneuverId });
    const patientPosture = step.posture || maneuver.posture;
    const supportContract = EXAMINER_CONTACTS[skeleton.maneuverId][skeleton.stepIndex];
    const examinerPosture = supportContract.some(contact => contact.part === 'pelvis') ? 'seated'
      : supportContract.some(contact => contact.part === 'knee') ? 'kneeling' : 'standing';
    if (skeleton.posture !== examinerPosture) fail(`${role}: postura do examinador difere dos apoios contratados`);
    if (patientPosture !== 'standing' && examinerPosture === 'standing') {
      const clearance = examinerLegTableClearance(skeleton);
      if (!Number.isFinite(clearance) || clearance < 0) fail(`${role}: perna do examinador atravessa o tampo da maca`, { clearance });
    }
    validateTorso(skeleton, role);
    const axes = skeleton.root.slice(4, 7);
    const trunkLean = Math.acos(Math.max(-1, Math.min(1, axes[1]))) * 180 / Math.PI;
    if (trunkLean > ANATOMICAL_MODEL.posturePreferences.examinerTrunkLeanLimit + 1e-6) {
      fail(`${role}: inclinação do tronco excede a preferência postural`, { trunkLean });
    }
    for (const side of [-1, 1]) {
      const limb = skeleton.limbs[side], hip = limb.hip.slice(12, 15), knee = limb.knee.slice(12, 15), ankle = limb.ankle.slice(12, 15);
      const thigh = v3.normalize(v3.sub(hip, knee)), shin = v3.normalize(v3.sub(ankle, knee));
      const flexion = Math.PI - Math.acos(Math.max(-1, Math.min(1, v3.dot(thigh, shin))));
      const limitDegrees = skeleton.posture === 'standing' ? ANATOMICAL_MODEL.posturePreferences.examinerStandingKneeLimit : ANATOMICAL_MODEL.controls.knee.range[1];
      if (flexion > limitDegrees * Math.PI / 180 + 1e-6) {
        fail(`${role}: flexão do joelho excede a postura e o modelo`, { side, flexion: flexion * 180 / Math.PI, limit: limitDegrees });
      }
    }
  }
  return skeleton;
}
