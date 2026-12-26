import { RAD, chain, clamp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';
import { compressForefoot, handGrip } from './extremities.js';
import { fingerChain } from './anatomy.js';
import { fitFingers } from './finger-fit.js';
import { HEAD_BIND, headFrames } from './head.js';
import { BODY_COLORS, prepareMaterials } from './materials.js';
import { alignSleeves, armWeights, correctPose, tissueFrames, supportSurface } from './body-surface.js';
import { preserveVolume, smoothFolds, updateNormals } from './skinning.js';
import { fitFlexures, hingeRegions, holdElbowContact } from './flexures.js';
import { patientContact, foldCloth } from './limb-contact.js';
import { contactSolver } from './grasp.js';
import { wristChannels } from './grip-ik.js';

import { ADULT, shapeHead, wardrobe, eyeOffset } from './appearance.js';
import { garmentSolver } from './cloth.js';
const modelUrl = new URL('./manequim.glb', import.meta.url);

async function readAsset() {
  const response = await fetch(modelUrl);
  if (!response.ok) throw new Error(`Malha do manequim: HTTP ${response.status}`);
  return response.arrayBuffer();
}

export function loadSkin(buffer,{compact=false}={}) {
  const header = new DataView(buffer);
  if (header.getUint32(0, true) !== 0x46546c67) throw new Error('Malha glTF inválida.');
  const jsonLength = header.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)));
  const binaryOffset = 28 + jsonLength;
  const components = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 };
  const formats = { 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5126: Float32Array };
  const read = index => {
    const a = gltf.accessors[index], view = gltf.bufferViews[a.bufferView];
    const offset = binaryOffset + (view.byteOffset || 0) + (a.byteOffset || 0);
    return new formats[a.componentType](buffer, offset, a.count * components[a.type]);
  };
  const srgb = value => 255 * (value <= .0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - .055);
  const names = gltf.materials.map(material => material.name);
  const palette = gltf.materials.map(material => BODY_COLORS[material.name] ??
    material.pbrMetallicRoughness.baseColorFactor.slice(0, 3).map(srgb));
  const skin = gltf.skins[0], inverseBinds = read(skin.inverseBindMatrices);
  const bones = skin.joints.map((index, i) => {
    const node = gltf.nodes[index];
    return {
      name: node.name, inverse: inverseBinds.subarray(i * 16, i * 16 + 16),
      origin: node.translation ?? node.matrix?.slice(12, 15) ?? [0, 0, 0],
    };
  });
  const figures = gltf.meshes;
  return Object.fromEntries(figures.map(({ name, primitives }) => {
    const count = primitives.reduce((n, p) => n + gltf.accessors[p.attributes.POSITION].count, 0);
    const model = {
      bones, names, palette, positions: new Float32Array(count * 3), normals: new Float32Array(count * 3),
      tints: new Uint8Array(count * 4), weights: new Uint8Array(count * 4), joints: new Uint8Array(count * 4),
      materials: new Uint8Array(count), correctives: [], smoothing: [],
      indices: new Uint16Array(primitives.reduce((n, p) => n + gltf.accessors[p.indices].count, 0)),
    };
    let vertex = 0, index = 0;
    for (const { attributes, indices, material, extras } of primitives) {
      const size = gltf.accessors[attributes.POSITION].count;
      model.positions.set(read(attributes.POSITION), vertex * 3);
      model.normals.set(read(attributes.NORMAL), vertex * 3);
      model.tints.set(read(attributes.COLOR_0), vertex * 4);
      if (attributes._DENSITY != null) {
        model.hairline = { start: vertex, density: read(attributes._DENSITY) };
      }
      model.joints.set(read(attributes.JOINTS_0), vertex * 4);
      model.weights.set(read(attributes.WEIGHTS_0), vertex * 4);
      model.materials.fill(material, vertex, vertex + size);
      for (const [kind, side, f, a, p, ids, delta] of extras?.correctives ?? []) {
        model.correctives.push({ kind, side, f, a, p, start: vertex, vertices: read(ids), delta: read(delta) });
      }
      for (const pass of extras?.smoothing ?? []) {
        model.smoothing.push({ ...pass, start: vertex, rings: read(pass.rings) });
      }
      for (const local of read(indices)) model.indices[index++] = vertex + local;
      vertex += size;
    }
    if (compact) fitFingers(model);
    model.detail = prepareMaterials(model, names, true);
    shapeHead(model, names);
    model.armWeights = armWeights(model);
    return [name, model];
  }));
}

// Transport the transverse axis through a bend without inheriting the child's
// axial twist. The middle frame keeps tissue over the joint as the limb folds.
function elbowSurface(parent, child) {
  const x = parent.slice(0, 3), from = parent.slice(4, 7), to = child.slice(4, 7);
  const sum = v3.add(from, to);
  const middle = v3.length(sum) > 1e-6 ? v3.normalize(sum) : v3.scale(parent.slice(8, 11), -1);
  const frame = (up, bisector) => {
    const across = v3.sub(x, v3.scale(bisector, 2 * v3.dot(x, bisector)));
    return [...across, 0, ...up, 0, ...v3.cross(across, up), 0, ...child.slice(12, 15), 1];
  };
  return frame(middle, v3.normalize(v3.add(from, middle)));
}

export function bodyFrames(skeleton, pose, maneuver, activeSide, cranial, poses = {}) {
  const { root, limbs, pelvisFrame = root, waistFrame = root } = skeleton;
  const frames = { root, pelvis: pelvisFrame, waist: waistFrame, ...cranial };
  // Rotate each globe about its reshaped centre. The old pivot is baked into
  // the inverse bind, so compensate in both head and gaze coordinates.
  for (const key of ['eye.L', 'eye.R']) {
    const delta = eyeOffset(HEAD_BIND[key]);
    const offset = v3.sub(m4.direction(cranial.head, delta), m4.direction(cranial[key], delta));
    frames[key] = m4.mul(m4.translation(...offset), cranial[key]);
  }
  for (const side of [-1, 1]) {
    const limb = limbs[side], suffix = side === 1 ? '.L' : '.R';
    for (const joint of ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']) frames[joint + suffix] = limb[joint];
    frames['elbowSurface' + suffix] = elbowSurface(limb.shoulder, limb.elbow);
    // A joint-line ring follows half the knee bend, keeping the skin over the
    // condyles when the examiner palpates a deeply flexed knee.
    const bisector = v3.normalize(v3.add(limb.hip.slice(4, 7), limb.knee.slice(4, 7)));
    const across = v3.add(limb.hip.slice(0, 3), limb.knee.slice(0, 3));
    const front = v3.normalize(v3.cross(across, bisector));
    frames['kneeSurface' + suffix] = [
      ...v3.cross(bisector, front), 0, ...bisector, 0, ...front, 0, ...limb.knee.slice(12, 15), 1,
    ];
    // Pronation is distributed along the forearm. Keep the proximal ulna at the elbow
    // and bring the distal surface around with the wrist.
    const active = side === activeSide || maneuver.bilateral || maneuver.bothArms;
    let proximal, twist;
    if (skeleton.kinematicRole === 'examiner') {
      proximal = limb.elbow;
      // The radial axis also moves with deviation. Extract the Y twist
      // from the palm normal, just as in the contact solver (Y-X-Z).
      const {pron} = wristChannels(proximal,limb.wrist,side);
      twist = side * (pron-90) * RAD;
      frames['elbow' + suffix] = m4.mul(proximal, m4.ry(twist));
    } else {
      const pron = limb.pron ?? (active ? pose.pron : 0);
      twist = side * pron * RAD;
      proximal = m4.mul(limb.elbow, m4.ry(-twist));
    }
    frames['forearmProx' + suffix] = proximal;
    frames['forearmMid' + suffix] = m4.mul(proximal, m4.ry(twist * .5));
    frames['thumbMeta' + suffix] = limb.thumb.metacarpal;
    frames['thumb0' + suffix] = limb.thumb.cmc;
    frames['thumb1' + suffix] = limb.thumb.mcp;
    const grip = handGrip(limb, pose, maneuver, active);
    for (let finger = 0; finger < 4; finger++) {
      const {meta,joints}=fingerChain(limb,side,grip,finger);
      frames['metacarpal'+finger+suffix]=meta;
      joints.forEach((frame, part) => {
        frames[`finger${finger}_${part}${suffix}`] = frame;
      });
    }
    poses[side] = tissueFrames(frames, skeleton, limb, side, suffix, grip);
    poses[side].supination = .5 + .5*Math.cos(twist);
    for (const [i, ray] of limb.footRays.entries()) {
      const spread = Math.atan2(ray.head[0] - ray.base[0], ray.head[2] - ray.base[2]);
      const extension = Math.atan2(ray.toe[1] - ray.head[1], ray.toe[2] - ray.head[2]);
      frames['ray' + i + suffix] = chain(limb.ankle, m4.translation(...ray.base), m4.ry(spread));
      frames['toe' + i + suffix] = ray.toeFrame ? m4.mul(limb.ankle,ray.toeFrame)
        : chain(limb.ankle, m4.translation(...ray.head), m4.rx(-extension));
    }
  }
  return frames;
}

export function colorSurface(model, colors, examiner, maneuver, side, mask) {
  const joint = { Ombro: 'shoulder', Cotovelo: 'elbow', Punho: 'wrist', Joelho: 'knee', Tornozelo: 'ankle' }[maneuver.joint];
  const bilateral = maneuver.bilateral || maneuver.bothLegs || maneuver.bothArms;
  const sites = examiner || !joint ? [] : model.bones.filter(bone =>
    bone.name.startsWith(joint + '.') && (bilateral || bone.name.endsWith(side === 1 ? '.L' : '.R')));
  const radius = joint === 'knee' || joint === 'shoulder' ? .085 : .055;
  const strength = joint === 'shoulder' ? .45 : .72;
  const accent = [246, 117, 68];
  for (let i = 0; i < model.materials.length; i++) {
    const base = model.palette[model.materials[i]];
    const j = i * 3;
    let emphasis = 0;
    for (const { origin } of sites) {
      const d = Math.hypot(model.positions[j] - origin[0], model.positions[j + 1] - origin[1], model.positions[j + 2] - origin[2]);
      emphasis = Math.max(emphasis, strength * smooth(clamp((1.18 - d / radius) / .78, 0, 1)));
    }
    if (mask) mask[i] = emphasis;
    for (let channel = 0; channel < 3; channel++) {
      const color = base[channel] + (accent[channel] - base[channel]) * emphasis;
      colors[j + channel] = Math.round(color * model.tints[i * 4 + channel] / 255);
    }
  }
}

// The fixed view follows the skull alone. Close the base of the neck into a
// rounded cap, including when the view from the feet looks under the chin.
function headInset(model, body) {
  const { indices, detail } = model;
  const positions = model.positions.slice(), normals = model.normals.slice();
  const cut = HEAD_BIND.neck[1] + .067;
  const triangles = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (Math.max(positions[a * 3 + 1], positions[b * 3 + 1], positions[c * 3 + 1]) > cut) {
      triangles.push(a, b, c);
    }
  }
  for (let v = 0; v < positions.length; v += 3) {
    const y = positions[v + 1];
    if (y >= cut + .033) continue;
    const radius = Math.sqrt(smooth(clamp((y - cut) / .033, 0, 1)));
    positions[v] *= radius;
    positions[v + 1] = Math.max(y, cut);
    positions[v + 2] = (positions[v + 2] + .025) * radius - .025;
    normals[v] *= radius;
    normals[v + 1] = (normals[v + 1] + 1) * radius - 1;
    normals[v + 2] *= radius;
  }
  const geometry = { positions, normals, indices: new Uint16Array(triangles), detail, colors: body.geometry.colors };
  return { ...body, tag: 'head', geometry };
}

export function bodySurface(source, role, options, withInset = false) {
  const examiner = role === 'examiner';
  const colors = wardrobe(role, options.colors?.[role]);
  const palette = source.names.map((name, index) => colors[name] ?? source.palette[index]);
  // Contact samples are mutable. Share the bind mesh, never a hinge cache.
  const model = { ...source, palette, hinges: hingeRegions(source) };
  const drape = garmentSolver(model, options.fit);
  const geometry = {
    positions: new Float32Array(model.positions.length), normals: new Float32Array(model.normals.length),
    colors: new Uint8Array(model.positions.length), detail: model.detail, indices: model.indices,
    hinges: model.hinges, version: 0, colorVersion: 0,
  };
  const mesh = { geometry, matrix: m4.identity(), color: '#ffffff', specular: .042, tag: examiner ? 'examiner' : 'body', alpha: 1 };
  mesh.skin = BODY_COLORS.skin.map(channel => channel / 255);
  if (withInset) mesh.inset = headInset(model, mesh);
  const poses = {};
  const local = new Float32Array(model.positions.length);
  let appearance, solve;
  return (skeleton, pose, maneuver, side, cranial = headFrames(skeleton, maneuver, side), table, interaction, dt) => {
    let contact;
    if (examiner && interaction) {
      solve ??= contactSolver(model, !!options.handPose);
      contact = solve(skeleton, interaction);
      skeleton = contact.skeleton;
    }
    const key = examiner ? 'examiner' : maneuver.id + side;
    if (key !== appearance) {
      colorSurface(model, geometry.colors, examiner, maneuver, side, options.emphasis);
      geometry.colorVersion++;
      appearance = key;
    }
    // A local articulation override must see exactly the wrist and fingers
    // used for skinning, after the reach and contact solvers have run.
    const authored = skeleton.limbs;
    if (options.poseTransform) skeleton = options.poseTransform(role, skeleton, pose, maneuver, side, cranial);
    const frames = bodyFrames(skeleton, pose, maneuver, side, cranial, poses);
    const transforms = model.bones.map(bone => m4.mul(frames[bone.name], bone.inverse));
    correctPose(model, poses, local);
    preserveVolume(model, transforms, local, geometry.positions);
    model.fitShoulders?.(transforms, poses, geometry.positions);
    model.fitWrists?.(frames,geometry.positions);
    if (pose.squeeze && !examiner) compressForefoot(model, skeleton.limbs, geometry.positions);
    alignSleeves(model.armWeights, poses, geometry.positions);
    smoothFolds(model.smoothing, geometry.positions, local, poses);
    drape(geometry.positions, dt);
    fitFlexures(model.hinges, poses, frames, geometry.positions);
    model.relax?.(geometry.positions, skeleton.limbs, authored, frames);
    foldCloth(geometry, skeleton.limbs);
    contact?.resolve(geometry.positions, (s,delta)=>{
      skeleton.onHandSeat?.(s,delta);
      if(options.handPose) {
        const key=s===1?'wrist.L':'wrist.R';
        frames[key]=m4.mul(m4.translation(...delta),frames[key]);
      }
    });
    options.handPose?.(skeleton,frames,poses);
    if (table && !examiner) supportSurface(geometry, table, maneuver.posture === 'lateral');
    if (!examiner) patientContact(geometry, skeleton, maneuver.id, side);
    if (table || contact) holdElbowContact(geometry);
    updateNormals(geometry);
    geometry.version++;
    if (mesh.inset) mesh.inset.matrix = transforms[model.bones.findIndex(bone => bone.name === 'head')];
    return mesh;
  };
}

export async function loadBodySurfaces(options = {}) {
  if (options.colors !== undefined && (!options.colors || typeof options.colors !== 'object' ||
    Array.isArray(options.colors) || Object.keys(options.colors).some(k => !['patient', 'examiner'].includes(k)))) {
    throw Error('Cores devem ser informadas por papel');
  }
  if (options.profile !== undefined && options.profile !== ADULT.id) throw Error('Perfil não disponível');
  const bytes = options.bytes ?? await readAsset();
  const buffer = ArrayBuffer.isView(bytes)
    ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes;
  // The long garment contains the same body bind data in the authoring GLB.
  // Reveal the lower leg only when the leg is being examined.
  const { patient: exposed, examiner: clothed } = loadSkin(buffer,{compact:true});
  const patient = bodySurface(clothed, 'patient', options, options.inset);
  const examiner = bodySurface(clothed, 'examiner', options);
  let barefoot, dt = 0;
  return {
    advance(seconds) { dt = seconds; },
    patient(skeleton, pose, m, side, cranial, table) {
      const bare = m.id === 'lasegue' || ['Pé', 'Tornozelo', 'Joelho', 'Quadril'].includes(m.joint);
      if (bare) barefoot ??= bodySurface(exposed, 'patient', options);
      return (bare ? barefoot : patient)(skeleton, pose, m, side, cranial, table, null, dt);
    },
    examiner(skeleton, pose, m, side, cranial, table, interaction) {
      return examiner(skeleton, pose, m, side, cranial, table, interaction, dt);
    },
  };
}

// Optional diagnostic view for the internal inspection lab.
export async function loadVestibularSurface() {
  return (await loadBodySurfaces({ inset: true })).patient;
}
