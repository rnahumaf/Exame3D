import { m4, v3, chain, place, segmentMatrix } from './math.js';
import { validatePose } from './poses.js';
import { ANATOMY } from '../exame-fisico/anatomy.js';
import { CRANIUM, HEAD_BIND } from '../exame-fisico/head.js';
import { COUCH, contactShadows, patientSkeleton, poseTransforms } from './patient.js';

export { poseTransforms };
export const PALETTE = Object.freeze({
  skin:'#ebb293', skinLight:'#f0c0a1', shirt:'#4d7ca4', pants:'#44576d',
  right:'#d96651', left:'#5685b0', dark:'#36434c', arrow:'#c19134'
});
const PATIENT = { id: 'vestibular', bothArms: true };
const ear = side => [side * .086, .026, .009];

export function metricsFor(p, { root, head } = poseTransforms(p)) {
  const nose = v3.normalize(m4.direction(head, [0, 0, 1]));
  const shoulder = side => m4.point(root, [side * ANATOMY.shoulderWidth / 2, ANATOMY.shoulderHeight, 0]);
  return {
    noseDirection: nose,
    noseElevation: Math.asin(Math.max(-1, Math.min(1, nose[1]))) * 180 / Math.PI,
    headCenter: m4.point(head, [0, .055, 0]),
    rightEar: m4.point(head, ear(-1)), leftEar: m4.point(head, ear(1)),
    noseTip: m4.point(head, [0, .002, .133]),
    shoulderRight: shoulder(-1), shoulderLeft: shoulder(1),
  };
}

// Used while the GLB loads and if the request fails. The axes, supports and
// reference points stay put when the detailed surface becomes available.
function addSchematicBody({ root, pelvisFrame, limbs, cranial }, ball, capsule) {
  const C = PALETTE, { head, neck } = cranial;
  ball(pelvisFrame, [0, .008, 0], [.172, .128, .116], C.pants);
  ball(root, [0, .155, 0], [.17, .17, .111], C.shirt);
  ball(root, [0, .345, 0], [.215, .237, .128], C.shirt);
  capsule(root, [-.171, .487, 0], [.171, .487, 0], .063, C.shirt);
  capsule(neck, [0, 0, 0], v3.sub(HEAD_BIND.head, HEAD_BIND.neck), .045, C.skin, 'neck');
  ball(head, CRANIUM.center, CRANIUM.radii, C.skin, 'head');
  ball(head, [0, -.008, .035], [.076, .071, .079], C.skin, 'head');
  ball(head, [0, .002, .112], [.018, .026, .023], C.skinLight, 'head');
  for (const side of [-1, 1]) {
    ball(head, [side * .032, .039, .103], [.008, .008, .007], C.dark, 'head');
    ball(head, ear(side), [.014, .03, .018], C.skin, 'head');
    const { shoulder, elbow, wrist, hip, knee, ankle } = limbs[side];
    capsule(shoulder, [0, 0, 0], [0, -.112, 0], .058, C.shirt);
    capsule(shoulder, [0, -.117, 0], [0, -ANATOMY.upperArm, 0], .042, C.skin);
    capsule(elbow, [0, 0, 0], [0, -ANATOMY.forearm, 0], .035, C.skin);
    ball(wrist, [0, -.073, 0], [.043, .083, .025], C.skinLight);
    capsule(hip, [0, 0, 0], [0, -.182, 0], .077, C.pants);
    capsule(hip, [0, -.182, 0], [0, -ANATOMY.thigh, 0], .06, C.skin);
    capsule(knee, [0, 0, 0], [0, -ANATOMY.shin, 0], .046, C.skin);
    ball(ankle, [0, -.034, .05], [.054, .04, .108], C.skin);
  }
}

export function buildHuman(p, { guides = true, selected = null, surface } = {}) {
  p = validatePose(p);
  const frames = poseTransforms(p), { root, head } = frames, C = PALETTE;
  const skeleton = patientSkeleton(p, frames);
  const meshes = [];
  const add = (geometry, matrix, color, tag = 'body', alpha = 1) => meshes.push({ geometry, matrix, color, tag, alpha });
  const ball = (parent, at, size, color, tag, alpha) => add('sphere', place(parent, at, size), color, tag, alpha);
  const capsule = (parent, a, b, r, color, tag) => {
    add('cylinder', segmentMatrix(parent, a, b, r), color, tag);
    ball(parent, a, [r, r, r], color, tag);
    ball(parent, b, [r, r, r], color, tag);
  };
  if (surface) {
    meshes.push(surface(skeleton, { pron: skeleton.pron }, PATIENT, -1, skeleton.cranial, COUCH));
  } else {
    addSchematicBody(skeleton, ball, capsule);
  }
  meshes.push(...contactShadows(skeleton, p.bodyRoll));
  for (const side of [-1, 1]) {
    ball(head, ear(side), [.006, .014, .011], side === -1 ? C.right : C.left, 'head');
  }
  if (guides) {
    const shaft = [0, .002, .147], base = [0, .002, .209], tip = [0, .002, .246];
    add('cylinder', segmentMatrix(head, shaft, base, .0045), C.arrow, 'guide');
    add('cone', segmentMatrix(head, base, tip, .013), C.arrow, 'guide');
  }
  if (selected === 'head') ball(head, CRANIUM.center, [.108, .136, .116], '#4baca5', 'selection', .15);
  if (selected === 'body') ball(root, [0, .34, 0], [.237, .265, .149], '#4baca5', 'selection', .15);
  return { meshes, root, landmarks: metricsFor(p, frames) };
}
export function buildRoom(transparent=false) {
  const meshes=[],I=m4.identity(),a=transparent?.13:1;
  const box=(pos,size,color,alpha=1,softwareGeometry)=>meshes.push({geometry:'cube',softwareGeometry,matrix:place(I,pos,size),color,alpha,tag:'room'});
  // A cut-away head end leaves room for the clinician-supported cervical extension.
  box(COUCH.center,COUCH.size,'#d9e2df',a,'tiledCube');
  box([0,.575,.6],[1.005,.045,1.65],'#adbdbb',a,'tiledCube');
  for(const x of [-.415,.415]) for(const z of [-.10,1.28]) {
    box([x,.286,z],[.05,.57,.055],'#9baeb0',a);
    box([x,.018,z],[.087,.032,.087],'#657e86',a);
  }
  for(const z of [-.10,1.28]) box([0,.20,z],[.83,.03,.031],'#b3c0bf',a);
  meshes.push({geometry:'shadow',matrix:place(I,[0,.003,.62],[1.00,1,1.48]),color:'#728b85',alpha:.20,tag:'room'});
  return meshes;
}
