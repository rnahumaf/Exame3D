import { ANATOMICAL_MODEL, JOINT_CHANNELS, POSE_NEUTRAL } from './exame-fisico/anatomy.js';
import { ADULT } from './exame-fisico/appearance.js';
import { PoseValidationError, validatePose } from './exame-fisico/pose.js';
import { buildScene, torsoShapes } from './exame-fisico/rig.js';
import { armClearance, limbCollision, torsoClearance } from './exame-fisico/geometry.js';
import { loadBodySurfaces } from './exame-fisico/surface.js';
import { catalog, frameAt } from './exame-fisico/runtime.js';

export { loadExamSurfaces } from './exame-fisico/exam-surfaces.js';
export { validatePose, PoseValidationError, loadBodySurfaces, catalog, frameAt };
export { interpolatePose, validateSkeleton } from './exame-fisico/pose.js';
export { exportGLB } from './glb.js';
export const specification = {
  profiles: [ADULT], roles: ['patient', 'examiner'], units: { length: 'm', angles: 'deg', elapsed: 's' },
  controls: { ...JOINT_CHANNELS, ...ANATOMICAL_MODEL.scalarControls }, neutral: POSE_NEUTRAL,
  coupled: ANATOMICAL_MODEL.coupledLimits, fit: ['regular', 'tight'], catalog,
};

function checkKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Objeto esperado');
  for (const key of Object.keys(value)) if (!keys.includes(key)) throw Error('Campo desconhecido: ' + key);
}

export function describe(request) {
  checkKeys(request, ['id','progress','side','examiner','pose','posture','colors','fit','profile']);
  const { id, side = 'D', progress = 0, posture = 'standing', pose, colors = {} } = request;
  checkKeys(colors, specification.roles);
  if (!['D','E'].includes(side)) throw Error('Use D ou E');
  const sign = side === 'D' ? -1 : 1;
  if (id !== undefined) {
    const item = catalog.find(m => m.id === id);
    if (!item || pose !== undefined || request.posture !== undefined) throw Error('Protocolo ou combinação inválida');
    if (!item.sides.length && request.side !== undefined) throw Error('O protocolo define os lados');
    if (request.examiner !== undefined && (typeof request.examiner !== 'boolean' || (request.examiner && !item.examiner))) {
      throw Error('Examinador inválido');
    }
    if (!Number.isFinite(progress) || progress < 0 || progress > item.steps.length - 1) throw Error('Progresso fora da sequência');
    return { id, progress, side: sign, examiner: request.examiner ?? item.examiner, guides: false, room: false };
  }
  if (request.examiner !== undefined || request.progress !== undefined ||
      !['standing','supine','lateral','prone'].includes(posture)) throw Error('Postura ou parâmetros de pose inválidos');
  return { pose: validatePose(pose), side: sign, posture };
}

export async function generate(request, bytes) {
  const frame = describe(request);
  const surfaces = await loadBodySurfaces({ bytes, colors: request.colors, fit: request.fit, profile: request.profile });
  if (frame.id) return frameAt(frame, surfaces);
  const { pose, side, posture } = frame;
  const m = { id: 'custom', joint: 'Cotovelo', posture, steps: [{}] };
  const showFoot = pose.hallux !== 0 || pose.squeeze !== 0;
  const surface = (skeleton, p, _, ...rest) => surfaces.patient(skeleton, p, { ...m, joint: showFoot ? 'Pé' : '' }, ...rest);
  const scene = buildScene(pose, m, side, { surface, guides: false, room: false });
  const tolerance = ANATOMICAL_MODEL.validationTolerances.torsoPenetrationM;
  const torso = torsoShapes(scene), { limbs } = scene;
  const gap = Math.min(armClearance(limbs[-1], limbs[1]), torsoClearance(limbs[side], torso));
  const collision = limbCollision(scene);
  if (!Number.isFinite(gap) || gap < -tolerance || collision) {
    throw new PoseValidationError('Interseção na pose livre', {gap, collision});
  }
  return scene;
}
