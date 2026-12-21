// Model-specific mannequin reference; dimensions are metres and control angles degrees.
// This is a kinematic teaching model, not a patient-specific or diagnostic range of motion.
import { chain, clamp, m4, RAD, v3 } from '../manobras-vestibulares/math.js';
import { jointTurn, shaftFrame } from './joint-frame.js';

const limits = (min, max) => Object.freeze([min, max]);

export const ANATOMY = Object.freeze({
  upperArm: .292,
  forearm: .245,
  thigh: .377,
  shin: .355,
  shoulderWidth: .444,
  shoulderHeight: .499,
  hipWidth: .186,
  hipHeight: -.035,
});

export const LEG_SHAFTS = Object.freeze([
  Object.freeze({ joint: 'hip', startM: .045, endM: .29, radiusM: .073, material: 'pants' }),
  Object.freeze({ joint: 'hip', startM: .30, endM: .36, radiusM: .056, material: 'skin' }),
  Object.freeze({ joint: 'knee', startM: .05, endM: .32, radiusM: .043, material: 'skin' }),
]);
const EXAM_TABLE = Object.freeze({ center: Object.freeze([0, .66, 0]), size: Object.freeze([.7, .12, 2.05]) });
const THOMPSON_TABLE = Object.freeze({ center: Object.freeze([0, .66, -.1]), size: Object.freeze([.7, .12, 1.7]) });
export const examTable = maneuverId => maneuverId === 'thompson' ? THOMPSON_TABLE : EXAM_TABLE;

// Wrist-local MCP centres, phalangeal spans to the pad and inclination of
// each hinge plane. Keep the middle finger's 172 mm reach for the protocols.
// Humanoit palmCup progression (src/extremities/angles.js). Use grip
// as its driver, leaving each MCP angle independent of the CMC arc.
const ray = (socket, lengths, roll, cup) => Object.freeze({
  socket: Object.freeze(socket), lengths: Object.freeze(lengths), roll: roll * RAD, cup: cup * RAD,
});
export const FINGER = Object.freeze({
  rays: Object.freeze([
    ray([ .031, -.094, .0015], [.035, .023, .015], -2.5, 0),
    ray([ .011, -.096, 0],     [.037, .024, .015],  0,   1),
    ray([-.010, -.093, .0008], [.035, .023, .015],  2.8, 6),
    ray([-.029, -.085, .0035], [.030, .018, .013],  6,  11),
  ]),
  radii: Object.freeze([.0095, .0085, .0075]),
  flexionDegrees: Object.freeze([90, 95, 65]),
  // Illustrated resting posture, index to little finger (MCP, PIP, DIP).
  // Digital cascade: https://doi.org/10.7860/JCDR/2020/43340.13677
  restingFlexionDegrees: Object.freeze([
    [15, 22, 8], [18, 26, 10], [20, 31, 12], [23, 35, 14],
  ].map(Object.freeze)),
});

// Rest positions in wrist space. The CMC row is narrower than the MCP
// row. Rotate each ray around its own base, keeping its length constant.
export function metacarpalBase(side,index) {
  return [side*FINGER.rays[index].socket[0]*.56,-.026,0];
}
export function metacarpalAxes(side,index) {
  return shaftFrame(v3.sub(metacarpalBase(side,index),fingerSocket(side,index)),[1,0,0]);
}
export function metacarpalFrame(wrist,side,grip,index,rotation) {
  const angle=FINGER.rays[index].cup*clamp(grip??0,0,1);
  const frame=chain(wrist,m4.translation(...metacarpalBase(side,index)),m4.rx(-angle));
  return rotation ? m4.mul(frame,jointTurn(metacarpalAxes(side,index),rotation)) : frame;
}
export function fingerSocket(side,index) {
  const [x,y,z] = FINGER.rays[index].socket;
  return [side*x,y,z];
}
export const saddleLocal = side => [side*.014,-.018,-.003];
// Original HM08 thenar bind. Its skin weights start off the joint axis.
export const thumbSkinOrigin = side => [side*.019,-.013,.002];

export function fingerFrames(wrist,side,grip,index,articulation,meta=metacarpalFrame(wrist,side,grip,index),anglesYZ) {
  const {roll,lengths} = FINGER.rays[index];
  const angles = articulation ?? (grip==null ? FINGER.restingFlexionDegrees[index] : FINGER.flexionDegrees.map(a=>a*grip));
  const offset = v3.sub(fingerSocket(side,index),metacarpalBase(side,index));
  const bend=j=>{
    const flex=m4.rx(-angles[j]*RAD);
    const [turn,deviation]=anglesYZ?.[j]??[0,0];
    return turn||deviation ? chain(flex,m4.rz(side*deviation*RAD),m4.ry(side*turn*RAD)) : flex;
  };
  const base = chain(meta,m4.translation(...offset),m4.ry(side*roll),bend(0));
  const middle = chain(base,m4.translation(0,-lengths[0],0),bend(1));
  return [base,middle,chain(middle,m4.translation(0,-lengths[1],0),bend(2))];
}

// Use the same chain for the rendered skin, the schematic and contacts.
// A prescribed grasp can adjust individual MCP angles to clear an object
// without undoing the cupping of the palm.
export function fingerChain(limb,side,grip,index) {
  const curl=limb.curl?.[index]??grip;
  const meta=metacarpalFrame(limb.palm??limb.wrist,side,limb.cup??curl,index,limb.metacarpals?.[index]);
  return {meta,joints:fingerFrames(limb.wrist,side,curl,index,limb.digits?.[index],meta,limb.digitTurns?.[index])};
}

export function fingerTip(frame,index) {
  return m4.point(frame,[0,-FINGER.rays[index].lengths[2],0]);
}

export function fingerTipLocal(side, grip, index = 1) {
  return fingerTip(fingerFrames(m4.identity(),side,grip,index)[2],index);
}

export const MCMURRAY_FINGER = Object.freeze({
  grip: .3,
  // The middle pad seats on the joint line. Extend its neighbours
  // slightly so their converging tips sweep clear of the patella.
  curl: Object.freeze([.26,.3,.25,.28]),
  reach: Math.hypot(...fingerTipLocal(1, .3)),
});

export const ANATOMICAL_MODEL = Object.freeze({
  id: 'exame-fisico-mannequin-v1',
  source: 'Existing examination-page mannequin at a8e7643; dimensions and channel conventions were extracted from rig.js and checked against its 31 movement protocols.',
  units: Object.freeze({ length: 'm', poseAngle: 'degree', ikAngle: 'radian' }),
  world: Object.freeze({ rightHanded: true, x: 'patient-left', y: 'cranial', z: 'anterior' }),
  rotations: Object.freeze({
    matrix: 'column-major, right-handed; each channel is converted from degrees to radians before matrix composition.',
    order: Object.freeze({
      shoulder: Object.freeze(['plane: local Y, -side × shP', 'flexion: local X, -shF', 'abduction: local Z, side × shA', 'axial rotation: local Y, side × shR']),
      elbow: Object.freeze(['flexion: local X, -elbow', 'forearm orientation: local Y, side × pron']),
      wrist: Object.freeze(['flexion: local X, -wFlex', 'deviation: local Z, -side × wDev']),
      hip: Object.freeze(['flexion: local X, -hF', 'abduction: local Z, side × hA', 'axial rotation: local Y, side × hR']),
      knee: Object.freeze(['flexion: local X, knee', 'tibial rotation: local Y, side × tibR']),
      ankle: Object.freeze(['plantar/dorsiflexion: local X, aF']),
    }),
  }),
  segments: Object.freeze({
    upperArm: Object.freeze({ length: ANATOMY.upperArm, parent: 'shoulder', child: 'elbow', localOffset: Object.freeze([0, -ANATOMY.upperArm, 0]) }),
    forearm: Object.freeze({ length: ANATOMY.forearm, parent: 'elbow', child: 'wrist', localOffset: Object.freeze([0, -ANATOMY.forearm, 0]) }),
    thigh: Object.freeze({ length: ANATOMY.thigh, parent: 'hip', child: 'knee', localOffset: Object.freeze([0, -ANATOMY.thigh, 0]) }),
    shin: Object.freeze({ length: ANATOMY.shin, parent: 'knee', child: 'ankle', localOffset: Object.freeze([0, -ANATOMY.shin, 0]) }),
  }),
  hand: Object.freeze({
    palmNormalLocal: Object.freeze([0, 0, 1]),
    maximumContactReachM: -fingerTipLocal(1,0)[1],
    supportSurfaces: Object.freeze(['palm', 'thumb', 'fingertips', 'either']),
  }),
  controls: Object.freeze({
    shP: Object.freeze({ segment: 'shoulder', axis: 'local Y', unit: 'degree', range: limits(-45, 45), meaning: 'legacy shoulder-plane channel' }),
    shF: Object.freeze({ segment: 'shoulder', axis: 'local X', unit: 'degree', range: limits(-20, 180), meaning: 'legacy shoulder-flexion channel' }),
    shA: Object.freeze({ segment: 'shoulder', axis: 'local Z', unit: 'degree', range: limits(-10, 120), meaning: 'legacy shoulder-abduction channel' }),
    shR: Object.freeze({ segment: 'shoulder', axis: 'local Y after elevation', unit: 'degree', range: limits(-180, 110), meaning: 'legacy shoulder-rotation channel' }),
    elbow: Object.freeze({ segment: 'elbow', axis: 'local X', unit: 'degree', range: limits(-5, 155) }),
    pron: Object.freeze({ segment: 'forearm', axis: 'local Y', unit: 'degree', range: limits(-180, 180), meaning: 'legacy forearm orientation channel; full-turn endpoints are equivalent' }),
    wFlex: Object.freeze({ segment: 'wrist', axis: 'local X', unit: 'degree', range: limits(-100, 100) }),
    wDev: Object.freeze({ segment: 'wrist', axis: 'local Z', unit: 'degree', range: limits(-30, 30) }),
    hF: Object.freeze({ segment: 'hip', axis: 'local X', unit: 'degree', range: limits(-20, 110) }),
    hA: Object.freeze({ segment: 'hip', axis: 'local Z', unit: 'degree', range: limits(-35, 35) }),
    hR: Object.freeze({ segment: 'hip', axis: 'local Y after flexion', unit: 'degree', range: limits(-45, 80) }),
    knee: Object.freeze({ segment: 'knee', axis: 'local X', unit: 'degree', range: limits(-5, 145) }),
    tibR: Object.freeze({ segment: 'knee', axis: 'local Y', unit: 'degree', range: limits(-25, 25) }),
    oHF: Object.freeze({ segment: 'opposite hip', axis: 'local X', unit: 'degree', range: limits(-20, 45) }),
    oKnee: Object.freeze({ segment: 'opposite knee', axis: 'local X', unit: 'degree', range: limits(-5, 90) }),
    aF: Object.freeze({ segment: 'ankle', axis: 'local X', unit: 'degree', range: limits(-45, 45) }),
    hallux: Object.freeze({ segment: 'hallux', axis: 'local X', unit: 'degree', range: limits(-5, 70) }),
    bodyTurn: Object.freeze({ segment: 'trunk', axis: 'world Y while standing', unit: 'degree', range: limits(-25, 25) }),
    pelvisDrop: Object.freeze({ segment: 'pelvis', axis: 'world Y', unit: 'm', range: limits(0, .15) }),
  }),
  scalarControls: Object.freeze({ grip: limits(0, 1), thumb: limits(0, 1), squeeze: limits(0, 1) }),
  coupledLimits: Object.freeze([
    Object.freeze({ id: 'tibialRotation', channel: 'tibR', dependsOn: 'knee', condition: 'absolute-below', threshold: 10, range: limits(-5, 5), description: 'Below 10 degrees of knee flexion, this mannequin permits at most 5 degrees of tibial rotation; otherwise at most 25 degrees.' }),
    Object.freeze({ id: 'wristDeviation', channel: 'wDev', dependsOn: 'wFlex', condition: 'absolute-above', threshold: 60, range: limits(-12, 12), description: 'Beyond 60 degrees of wrist flexion, deviation is limited to 12 degrees.' }),
    Object.freeze({ id: 'shoulderRotation', channel: 'shR', dependsOn: 'shA', condition: 'above', threshold: 80, range: limits(-120, 120), description: 'Beyond 80 degrees of abduction, axial rotation is limited to 120 degrees in either direction.' }),
  ]),
  jointOccupancy: Object.freeze({
    halfAngleDegrees: 30,
    maxSurfaceAdaptationDegrees: 15,
    contactRadiusM: .13,
    contactSites: Object.freeze({
      oppositeShoulder: Object.freeze({ joint: 'shoulder', sideFactor: -1 }),
      elbow: Object.freeze({ joint: 'elbow', sideFactor: 1 }),
      elbowCradle: Object.freeze({ joint: 'elbow', sideFactor: 1 }),
      wrist: Object.freeze({ joint: 'wrist', sideFactor: 1 }),
      wristTop: Object.freeze({ joint: 'wrist', sideFactor: 1 }),
      wristLateral: Object.freeze({ joint: 'wrist', sideFactor: 1 }),
      pelvis: Object.freeze({ joint: 'hip', sideFactor: 1 }),
      oppositePelvis: Object.freeze({ joint: 'hip', sideFactor: -1 }),
      greaterTrochanterLateral: Object.freeze({ joint: 'hip', sideFactor: 1 }),
      knee: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      kneeTop: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      kneeAnterior: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      kneeMedial: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      kneeLateral: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      femoralEpicondyleLateral: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      distalThighAnterior: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      distalThighLateral: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      shin: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      shinMedial: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      shinLateral: Object.freeze({ joint: 'knee', sideFactor: 1 }),
      ankle: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      ankleMedial: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      ankleMedialTop: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      ankleLateral: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      heel: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      heelMedial: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
      heelLateral: Object.freeze({ joint: 'ankle', sideFactor: 1 }),
    }),
    joints: Object.freeze({
      shoulder: Object.freeze([
        Object.freeze({ segment: 'torso', landmark: 'trunk' }),
        Object.freeze({ segment: 'upperArm', landmark: 'elbow' }),
      ]),
      elbow: Object.freeze([
        Object.freeze({ segment: 'upperArm', landmark: 'shoulder' }),
        Object.freeze({ segment: 'forearm', landmark: 'wrist' }),
      ]),
      wrist: Object.freeze([
        Object.freeze({ segment: 'forearm', landmark: 'elbow' }),
        Object.freeze({ segment: 'hand', landmark: 'hand' }),
      ]),
      hip: Object.freeze([
        Object.freeze({ segment: 'pelvis', landmark: 'pelvis' }),
        Object.freeze({ segment: 'thigh', landmark: 'knee' }),
      ]),
      knee: Object.freeze([
        Object.freeze({ segment: 'thigh', landmark: 'hip' }),
        Object.freeze({ segment: 'shin', landmark: 'ankle' }),
      ]),
      ankle: Object.freeze([
        Object.freeze({ segment: 'shin', landmark: 'knee' }),
        Object.freeze({ segment: 'foot', landmark: 'foot' }),
      ]),
    }),
  }),
  validationTolerances: Object.freeze({
    segmentLengthM: .00001,
    contactPositionM: .004,
    forearmContactPositionM: .003,
    contactNormalDegrees: 35,
    palmNormalDegrees: 35,
    palmFacingDegrees: 75,
    shoulderAttachmentM: .003,
    torsoPenetrationM: .002,
    matrixOrthonormal: .002,
    examinerWristAxisDegrees: 38,
    collisionSampleStepM: .01,
  }),
  collisionGeometry: Object.freeze({
    patientLegSegments: Object.freeze({
      thigh: Object.freeze({ radiusM: LEG_SHAFTS[0].radiusM, startFromJointM: .087, endFromJointM: .332 }),
      shin: Object.freeze({ radiusM: LEG_SHAFTS[2].radiusM, startFromJointM: LEG_SHAFTS[2].startM, endFromJointM: LEG_SHAFTS[2].endM }),
    }),
    kneeRadiusM: .059,
    armShafts: Object.freeze([
      Object.freeze({ segment: 'shoulder', startM: .21, endM: .268, radiusM: .042 }),
      Object.freeze({ segment: 'elbow', startM: .025, endM: .217, radiusM: .034 }),
    ]),
    torsoEllipsoids: Object.freeze([
      Object.freeze({ frame: 'pelvisFrame', offset: Object.freeze([0, .008, 0]), radii: Object.freeze([.172, .128, .116]) }),
      Object.freeze({ frame: 'waistFrame', offset: Object.freeze([0, .155, 0]), radii: Object.freeze([.17, .17, .111]) }),
      Object.freeze({ frame: 'root', offset: Object.freeze([0, .345, 0]), radii: Object.freeze([.215, .237, .128]) }),
    ]),
  }),
  posturePreferences: Object.freeze({
    examinerStandingKnee: '0 degrees preferred; knee flexion is permitted only when an explicit seated/kneeling support is defined.',
    examinerStandingKneeLimit: 25,
    examinerTrunkLeanLimit: 35,
    examinerTrunkLean: 'At most 35 degrees in the current contact planner.',
  }),
  examinerInteractions: Object.freeze({
    mcmurray: Object.freeze({
      interlineObliquityDegrees: 38,
      minimumInterlineSideAlignment: .67,
      minimumAnteriorAlignment: .3,
      transferLiftM: .1,
      interlineSurfaceRadiusM: .059,
      fingertipReachM: MCMURRAY_FINGER.reach,
    }),
    bilateralTibialGrip: Object.freeze({
      elbowLateralOffsetM: .04,
      elbowBelowShoulderM: .055,
      wristMidlineAllowanceM: .025,
      armClearanceM: -.002,
      handSideMinimumM: .01,
      forearmForwardMinimumM: .1,
    }),
    valgusSupport: Object.freeze({
      elbowBelowShoulderM: .075,
      forearmForwardMinimumM: .1,
      examinerSideFactor: -1,
      requiredTarget: 'kneeLateral',
    }),
    hipKneeSupport: Object.freeze({
      examinerSideFactor: -1,
      requiredTarget: 'distalThighAnterior',
      minimumProximalOffsetM: .03,
      minimumHorizontalSeparationM: .52,
    }),
    windlassApproach: Object.freeze({
      requiredTarget: 'hallux',
      elbowBelowShoulderM: .12,
      upperArmDownwardToForwardRatio: 1,
      forearmForwardMinimumM: .1,
      forearmForwardToDownwardRatio: 1,
    }),
    apleyKneelingFoot: Object.freeze({ minimumForwardAlignment: .75, minimumHangingDownAlignment: .9, minimumHangingForwardAlignment: 0, tableHalfWidthM: .35, footClearanceM: .005 }),
  }),
  simplifications: Object.freeze([
    'This is the page\'s existing schematic kinematic rig, not a patient-specific musculoskeletal or muscle-force model.',
    'Segment lengths and legacy local-axis composition are preserved. Coupled limits are explicit model safeguards checked on every sampled pose; they are not universal clinical ranges.',
    'The contact planner remains task-specific. Its output is accepted only after common segment, joint, contact and collision validation.',
  ]),
});

export const POSE_NEUTRAL = Object.freeze({
  shF: 8, shA: 8, shR: 0, shP: 0, elbow: 8, pron: 0, wFlex: 0, wDev: 0,
  grip: 0, thumb: 0, hF: 0, hA: 0, hR: 0, knee: 0, tibR: 0, oHF: 0,
  oKnee: 0, aF: 0, squeeze: 0, hallux: 0, bodyTurn: 0, pelvisDrop: 0,
});

// Posture-aware resting defaults for limbs not driven by the active clinical maneuver.
export const PATIENT_REST = Object.freeze({
  arm: Object.freeze({
    standing: Object.freeze({ shF: 2, shA: 0, shR: -12, shP: 0, elbow: 19, pron: -76, wFlex: -5, wDev: 0, thumb: .35 }),
    supine: Object.freeze({ shF: -10.5, shA: 9, shR: -25, shP: 0, elbow: 25, pron: -108, wFlex: -6, wDev: 0, thumb: .35 }),
    prone: Object.freeze({ shF: -3, shA: 11.5, shR: -54, shP: 0, elbow: 22, pron: -115, wFlex: -6, wDev: 0, thumb: .35 }),
    lateralTop: Object.freeze({ shF: 28, shA: -10, shR: -48, shP: 0, elbow: 72, pron: -108, wFlex: -10, wDev: 0, thumb: .35 }),
    lateralBottom: Object.freeze({ shF: 116, shA: -10, shR: -4, shP: 0, elbow: 88, pron: -90, wFlex: -5, wDev: 0, thumb: .35 }),
  }),
  leg: Object.freeze({
    standing: Object.freeze({ hA: 2.2, hR: 9 }),
    supine: Object.freeze({ hF: -5.4, knee: 2.5, hA: 2.8, hR: 11, aF: 15 }),
    supineFaber: Object.freeze({ hF: -2, knee: 3, hA: -6, hR: 10, aF: 14 }),
    prone: Object.freeze({ hA: 2.5, aF: 38 }),
    proneHanging: Object.freeze({ hA: 2.5, aF: 10 }),
    squatFootTurnout: 8,
  }),
  activeOpenThumb: .25,
  squatMaxLean: 18,
  couchOriginY: Object.freeze({ supine: .85, prone: .842, lateral: .902 }),
});

export const JOINT_CHANNELS = Object.freeze(Object.fromEntries(
  Object.entries(ANATOMICAL_MODEL.controls).map(([key, control]) => [key, control.range]),
));
