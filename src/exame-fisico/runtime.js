import { MANEUVERS, sample } from './data.js';
import { PROTOCOLS, poseAt } from '../manobras-vestibulares/poses.js';
import { buildHuman, buildRoom } from '../manobras-vestibulares/rig.js';
import { buildScene } from './rig.js';
import { buildExaminer, contactGuides, EXAMINER_CONTACTS } from './examiner.js';
import { PoseValidationError } from './pose.js';
import { tinelPulse } from './tinel.js';

const vestibular = Object.freeze({ epley: PROTOCOLS.epleyRight, 'dix-hallpike': PROTOCOLS.dixHallpike });
const byId = new Map(MANEUVERS.map(m => [m.id, m]));
for (const [id, protocol] of Object.entries(vestibular)) byId.set(id, { id, protocol, steps: protocol.steps });
export const catalog = [...byId.values()].map(m => ({
  id: m.id, title: m.protocol?.title ?? m.title, steps: m.steps.map(s => s.title),
  examiner: !!EXAMINER_CONTACTS[m.id]?.some(contacts => contacts.length), sides: m.protocol || m.bilateral ? [] : ['D', 'E'],
}));

// A separate clinical task (e.g. weight bearing after Ottawa palpation)
// begins a new shot. Never blend vertices or carry inertia across it.
export function postureCut(id, fromTime, toTime) {
  const m = byId.get(id);
  if (!m || m.protocol) return false;
  const at = t => m.steps[Math.ceil(t - 1e-8)]?.posture ?? m.posture;
  return at(fromTime) !== at(toTime);
}

export function frameAt({ id, progress = 0, side = -1, guides = true, room = true, streamed = false,
  examiner = true, pulse = id === 'tinel' ? tinelPulse(progress) : 0, elapsed = 0 }, surfaces) {
  const source = byId.get(id);
  if (!source || ![-1, 1].includes(side) || !Number.isFinite(progress) || progress < 0 || progress > source.steps.length - 1) {
    throw new PoseValidationError('Manobra, lado ou progresso inválido', { id, side, progress });
  }
  if (![guides, room, examiner, streamed].every(value => typeof value === 'boolean') ||
      !Number.isFinite(elapsed) || elapsed < 0 || !Number.isFinite(pulse) || Math.abs(pulse) > 1) {
    throw new PoseValidationError('Parâmetros de animação inválidos');
  }
  surfaces?.advance(elapsed);
  const stepIndex = Math.ceil(progress - 1e-8);
  if (source.protocol) {
    const pose = poseAt(progress, source.protocol.defaultPoses);
    const scene = buildHuman(pose, { guides, surface: surfaces?.patient });
    if (room) scene.meshes.unshift(...buildRoom());
    else scene.meshes = scene.meshes.filter(mesh => mesh.tag !== 'room');
    surfaces?.dress?.(scene);
    return scene;
  }
  const posture = source.steps[stepIndex].posture;
  const m = posture ? { ...source, posture } : source;
  const time = postureCut(id, Math.floor(progress), progress) ? stepIndex : progress;
  const scene = buildScene(sample(m, time), m, side, {
    guides, guideSupport: false, room, stepIndex, pulse, surface: surfaces?.patient,
  });
  if (examiner || guides) {
    // Only the player opts in. Synchronous surfaces and the editor still
    // require the fully solved, validated examiner skeleton.
    const ready = streamed && surfaces?.time === progress &&
      scene.meshes.some(mesh => mesh.tag === 'body' && mesh.geometry.samples);
    const other = buildExaminer(scene, m, side, stepIndex, {
      progress, pulse, surface: surfaces?.examiner, showBody: examiner, streamed: ready, guides,
    });
    if (examiner) scene.meshes.push(...other.meshes);
    if (guides) scene.meshes.push(...contactGuides(other));
  }
  surfaces?.dress?.(scene);
  return scene;
}
