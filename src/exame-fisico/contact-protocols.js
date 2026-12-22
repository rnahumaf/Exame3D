import { ANATOMICAL_MODEL, MCMURRAY_FINGER } from './anatomy.js';

// Palm clearance for crowded approaches. Angles are wrist-local Z/Y/X in
// radians, axes are mirrored world directions, independent of clinical force.
const seats = {
  sole: { angles: [-.5, .5, .4] },
  heelPosterior: { angles: [-.05, -.68, .48] },
  wristTop: { axis: [0, .8, 1], angles: [0, 0, 0] },
  oppositeShoulder: { fixedWrist: true, axis: [0, 1, 0], angles: [0, 0, -.14] },
  femoralEpicondyleLateral: { angles: [0, 0, .2] },
  distalForearmTop: { angles: [.32, 0, -.08] },
  knee: { angles: [-.45, -.06, -.15] },
  shin: { angles: [-.2, -.36, -.46] },
  distalShin: { angles: [.65, -.4, 0] },
  ankleLateral: { angles: [.2, 0, -.22] },
  ankleMedialTop: { axis: [.8, .2, -.5], angles: [.5, .4, -.58] },
  malleolusMedial: { angles: [0, -.4, -.65] },
  navicular: { axis: [.8, .4, .6], angles: [0, -.25, -.35], aroundFoot: true },
};
const forearmSupport = { grasp: true, seat: { axis: [1, -.3, -.3], angles: [-.35, .4, .65] } };
const hand = (target, role = 'working', options = {}) => {
  const seat = seats[target];
  const supportSurface = options.supportSurface ?? (role === 'support' ? options.palmRequired ? 'palm' : 'either' : undefined);
  return { target, role, part: 'hand', ...(seat && { seat }), ...options, ...(supportSurface ? { supportSurface } : {}), palmRequired: options.palmRequired ?? supportSurface === 'palm' };
};
const forefootHold = { grasp: true, adaptSurface: false, palmRequired: true, orientationRequired: true,
  elbowBelow: .11, forearmForwardMinimumM: .08 };
const pair = (support, working, options = {}) => [hand(support, 'support', options), hand(working, 'working', options)];
const repeat = (contacts, count) => Array.from({ length: count }, () => contacts);
export const EXAMINER_STANCES = {
  lachman: { x: .55, z: .3, yaw: 90, lean: 25 },
  lasegue: { x: .60, z: -.065, yaw: 90, lean: 18 },
  noble: { x: .56, z: .30, yaw: 75, lean: 25 },
  ober: { x: .48, z: -.09, yaw: 45, lean: 30 },
  cozen: { x: .57, z: .33, yaw: 120, lean: 0 },
  'compressao-antepe': { x: .28, z: 1.49, yaw: 164, lean: 32 },
  apley: { x: -.5, z: .55, yaw: -90, lean: 0 },
  mcmurray: { x: .54, z: -.01, yaw: 90, lean: 20, trackJoint: 'knee', travel: .2 },
  'estresse-valgo': { x: .52, z: .56, yaw: 115, lean: 20 },
  'estresse-varo': { x: .54, z: .5, yaw: 85, lean: 25 },
  faber: { x: .55, z: .2, yaw: 90, lean: 30 },
  fadir: { x: .54, z: .18, yaw: 90, lean: 5 },
  'rotacao-interna-quadril': { x: .63, z: .17, yaw: 90, lean: 5 },
  'rotacao-externa-passiva': { x: .66, z: .06, yaw: 100, lean: 5 },
  'ottawa-tornozelo-pe': { x: .50, z: .75, yaw: 90, lean: 20 },
};

// Each entry specifies who touches which anatomical site at every numbered step.
export const EXAMINER_CONTACTS = {
  'hawkins-kennedy': repeat([
    hand('oppositeShoulder', 'support', { padding: 0, grip: .387, supportSurface: 'fingertips', fingertip: true }), hand('wristTop', 'working', { padding: 0, grip: .25, reach: .11, poleAngle: -30, grasp: true, adaptSurface: false, orientationRequired: true }),
    { target: 'distalUpperArm', role: 'support', part: 'forearm' },
  ], 3),
  'rotacao-externa': repeat([hand('rotationResistance', 'working', { armSide: -1, wristBend: 25, orientationRequired: true })], 3),
  jobe: repeat([hand('distalForearmTop', 'working', { armSide: -1, engageAt: 2, orientationRequired: true })], 3),
  neer: [[], [], []],
  faber: [
    ...repeat([hand('kneeMedial', 'support', { grasp: true, palmRequired: true, poleAngle: 55 }), hand('ankle', 'working', { grasp: true, adaptSurface: false, turnOver: true, palmDirection: [0, 1, 0], orientationRequired: true, poleAngle: -20,
      // The other thigh occupies the space directly below the ankle.
      seat: { axis: [-1, 0, .3], angles: [.35, -.4, .65], lateral: true } })], 2),
    [hand('oppositePelvis', 'support', { grasp: true, adaptSurface: false, palmRequired: true, poleAngle: 55 }), hand('kneeAnterior', 'working', { grasp: true, adaptSurface: false, palmRequired: true, turnOver: true, orientationArc: 'counterclockwise', poleAngle: -20 })],
  ],
  fadir: repeat([hand('distalThighAnterior', 'support', { grasp: true, adaptSurface: false }), hand('ankle', 'working', { grasp: true })], 3),
  ober: repeat([hand('greaterTrochanterLateral', 'support', { grasp: true, adaptSurface: false, palmRequired: true }), hand('knee', 'working', { grasp: true })], 3),
  noble: repeat([
    hand('femoralEpicondyleLateral', 'support', {
      supportSurface: 'thumb',
      elbowBelow: .12, forearmForwardMinimumM: .1,
      upperArmDownwardToForwardRatio: 1, forearmForwardToDownwardRatio: 1,
    }),
    hand('ankle', 'working', { grasp: true }),
  ], 3),
  apley: repeat([
    hand('sole', 'support', {grasp: true, adaptSurface: false, fixedPalm: true, wristBend: -14, palmRequired: true, orientationRequired: true, elbowBelow: .05}),
    hand('heelPosterior', 'working', {grasp: true, adaptSurface: false, fixedPalm: true, palmRequired: true, orientationRequired: true, elbowBelow: .05}), { target: 'thigh', part: 'knee', role: 'support', armSide: 1 },
  ], 4),
  'gaveta-anterior': [[], ...repeat([
    ...pair('shinLateral', 'shinMedial', { grasp: true, adaptSurface: false, palmRequired: true, elbowBelow: .055, forearmForwardMinimumM: .1 }), { target: 'foot', part: 'pelvis', role: 'support' },
  ], 2)],
  'gaveta-posterior': [[], ...repeat([
    ...pair('shinLateral', 'shinMedial', { grasp: true, adaptSurface: false, palmRequired: true, elbowBelow: .055, forearmForwardMinimumM: .1 }), { target: 'foot', part: 'pelvis', role: 'support' },
  ], 2)],
  'estresse-varo': repeat([
    hand('kneeMedial', 'support', { grasp: true, fixedPalm: true, orientationRequired: true }),
    hand('ankleLateral', 'working', { grasp: true, fixedPalm: true, wristBend: 20, orientationRequired: true }),
  ], 3),
  'estresse-valgo': repeat([hand('kneeLateral', 'support', { grasp: true, adaptSurface: false, elbowBelow: .075, forearmForwardMinimumM: .1 }), hand('ankleMedialTop', 'working', { grasp: true, adaptSurface: false, orientationRequired: true })], 3),
  tinel: [...repeat([
    hand('forearm', 'support'),
    hand('median', 'working', { fingertip: true, supportSurface: 'fingertips', grip: 0, reach: .145 }),
  ], 2), []],
  phalen: [[], []],
  'phalen-invertido': [[], []],
  finkelstein: repeat([
    hand('forearm', 'support', forearmSupport),
    hand('thumb', 'working', { grasp: true, engageAt: 1,
      pinch: { finger: 1, aperture: .011, opening: .025, pron: 25, flex: 30, dev: -20, swivel: 15 } }),
  ], 3),
  eichhoff: [[], [], [
    hand('forearm', 'support', forearmSupport),
    hand('hand', 'working', { grasp: true }),
  ]],
  'compressao-antepe': repeat([
    hand('forefootMedial', 'support', { ...forefootHold, armSide: 1 }),
    hand('forefootLateral', 'working', { ...forefootHold, armSide: -1 }),
  ], 2),
  mulder: repeat([hand('forefootGrip', 'support', { grip: .65, grasp: true }), hand('interspace', 'working', { fingertip: true, reach: .172, padding: 0, grip: 0 })], 3),
  'rotacao-externa-passiva': [[], [], ...repeat([hand('elbow', 'support', { grasp: true }), hand('wrist', 'working', { grasp: true, elbowBelow: .08, poleAngle: -70, seat: { angles: [.5, -.3, 0] } })], 2)],
  'rotacao-interna-quadril': repeat([hand('distalThighAnterior', 'support', { grasp: true, adaptSurface: false }), hand('ankle', 'working', { grasp: true })], 3),
  lachman: repeat(pair('distalThigh', 'shin', { grasp: true, adaptSurface: false }), 3),
  mcmurray: ['kneeMedial', 'kneeLateral', 'kneeLateral', 'kneeMedial', 'kneeMedial'].map(target => [
    hand(target, 'support', {
      fingertip: true, supportSurface: 'fingertips', reach: MCMURRAY_FINGER.reach, padding: 0, grip: MCMURRAY_FINGER.grip,
      grasp: true, adaptSurface: false, mcmurrayInterline: true,
      elbowBelow: 0, forearmForwardMinimumM: 0,
    }),
    hand('heel', 'working', { grasp: true }),
  ]),
  thessaly: repeat(pair('hand', 'oppositeHand', {grasp: true, roll: -55}), 4),
  agachamento: [[], [], []],
  windlass: repeat([hand('forefootGrip', 'support', { supportSurface: 'fingertips', fingertip: true, reach: .172, padding: 0, grip: 0 }), hand('hallux', 'working', {
    fingertip: true, reach: .172, padding: 0, grip: 0,
    elbowBelow: ANATOMICAL_MODEL.examinerInteractions.windlassApproach.elbowBelowShoulderM,
    upperArmDownwardToForwardRatio: ANATOMICAL_MODEL.examinerInteractions.windlassApproach.upperArmDownwardToForwardRatio,
    forearmForwardMinimumM: ANATOMICAL_MODEL.examinerInteractions.windlassApproach.forearmForwardMinimumM,
    forearmForwardToDownwardRatio: ANATOMICAL_MODEL.examinerInteractions.windlassApproach.forearmForwardToDownwardRatio,
  })], 2),
  thompson: repeat([hand('calf', 'working', { grip: .65 })], 3),
  lasegue: repeat([
    hand('distalThighAnterior', 'support', { grasp: true, adaptSurface: false, palmRequired: true }),
    hand('heel', 'working', { grasp: true }),
  ], 3),
  'gaveta-tornozelo': repeat([hand('distalShin', 'support'), hand('heel', 'working', { grasp: true })], 3),
  'ottawa-tornozelo-pe': [[], ...['malleolusLateral', 'malleolusMedial', 'navicular', 'fifthBase'].map(target => [hand('distalShin', 'support'), hand(target, 'working', { fingertip: true, reach: .172, padding: 0, grip: 0, arcNormal: true, roll: -40 })]), []],
  cozen: [[], ...['forearm', 'handDorsum'].map(target => [
    hand('lateralEpicondyle', 'support', { fingertip: true, supportSurface: 'fingertips',
      grip: 0, padding: 0, reach: .172, poleAngle: 0, elbowBelow: .15, forearmForwardMinimumM: .105 }),
    hand(target, 'working', { orientationRequired: true, elbowBelow: .20, forearmForwardMinimumM: .105 }),
  ])],
};

const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
freeze(EXAMINER_CONTACTS);
freeze(EXAMINER_STANCES);
