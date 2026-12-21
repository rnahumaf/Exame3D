import { RAD, chain, clamp, m4, v3 } from '../manobras-vestibulares/math.js';

// Pivots of the GLB bind pose, in trunk coordinates (metres).
export const HEAD_BIND = {
  neck: [0, .541, -.044], head: [0, .695, -.022],
  'eye.L': [.032, .73425, .06551], 'eye.R': [-.032, .73425, .06551],
};

function sightAngles(frame, origin, target) {
  const sight = v3.sub(target, origin);
  const [x, y, z] = [0, 4, 8].map(i => v3.dot(sight, frame.slice(i, i + 3)));
  return [Math.atan2(x, z), Math.atan2(-y, Math.hypot(x, z))];
}

export function headFrames(skeleton, maneuver, side) {
  const bind = HEAD_BIND;
  const { root, contacts } = skeleton;
  const hands = contacts?.filter(contact => contact.part === 'hand');
  const target = hands?.length
    ? v3.scale(hands.reduce((sum, hand) => v3.add(sum, hand.position), [0, 0, 0]), 1 / hands.length)
    : null;
  let yaw = 0;
  let pitch = 0;
  if (target) {
    const eyes = v3.scale(v3.add(bind['eye.L'], bind['eye.R']), .5);
    const [horizontal, vertical] = sightAngles(root, m4.point(root, eyes), target);
    yaw = clamp(horizontal * .70, -32 * RAD, 32 * RAD);
    pitch = clamp(vertical * .45, -8 * RAD, 14 * RAD);
  } else if (!contacts) {
    if (maneuver.posture === 'prone') {
      yaw = side * 68 * RAD;
      pitch = -4 * RAD;
    } else if (maneuver.posture === 'supine') {
      yaw = side * 5 * RAD;
      pitch = 4 * RAD;
    } else if (maneuver.posture === 'lateral') {
      yaw = -side * 6 * RAD;
      pitch = 5 * RAD;
    } else if (maneuver.id === 'agachamento') {
      // Keep the gaze roughly level while the trunk inclines during the squat.
      pitch = -(skeleton.trunkLean || 0) * .72 * RAD;
    } else {
      yaw = (maneuver.bilateral || maneuver.bothArms || maneuver.decisionRule) ? 0 : side * 7 * RAD;
      pitch = 4 * RAD;
    }
  }
  const neck = chain(root, m4.translation(...bind.neck), m4.ry(yaw * .4), m4.rx(pitch * .32));
  const head = chain(neck, m4.translation(...v3.sub(bind.head, bind.neck)), m4.ry(yaw * .6), m4.rx(pitch * .68));
  const frames = { neck, head };
  for (const name of ['eye.L', 'eye.R']) {
    const eye = m4.mul(head, m4.translation(...v3.sub(bind[name], bind.head)));
    if (target) {
      // Aim from each globe after the nod, so a nearby hand can be followed
      // without tipping the entire neck through the remaining sight angle.
      const [horizontal, vertical] = sightAngles(eye, eye.slice(12, 15), target);
      frames[name] = chain(eye, m4.ry(clamp(horizontal, -15 * RAD, 15 * RAD)), m4.rx(clamp(vertical, -10 * RAD, 17 * RAD)));
    } else if (!contacts && maneuver.posture === 'standing' && yaw) {
      frames[name] = chain(eye, m4.ry(yaw * .22), m4.rx(pitch * .15));
    } else {
      frames[name] = eye;
    }
  }
  return frames;
}

// Upper cranium about the skull-base pivot, used to locate the occipital or
// temporal support after positioning the patient on the table.
export const CRANIUM = { center: [0, .068, .009], radii: [.092, .118, .095] };

function cushionGeometry() {
  const positions = [], normals = [], indices = [];
  const rows = 12, columns = 28;
  for (let row = 0; row <= rows; row++) {
    const latitude = Math.PI * row / rows;
    for (let column = 0; column <= columns; column++) {
      const longitude = 2 * Math.PI * column / columns;
      const sphere = [Math.sin(latitude) * Math.cos(longitude), Math.cos(latitude), Math.sin(latitude) * Math.sin(longitude)];
      // x⁴ + y⁴ + z⁴ = 1 gives the pad broad faces and rounded edges.
      const point = sphere.map(n => Math.sign(n) * Math.sqrt(Math.abs(n)));
      positions.push(...point);
      normals.push(...v3.normalize(point.map(n => n ** 3)));
      if (row < rows && column < columns) {
        const a = row * (columns + 1) + column, b = a + columns + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals), indices: new Uint16Array(indices) };
}
const cushion = cushionGeometry();

export function headrest(head, posture, table) {
  const { center, radii } = CRANIUM;
  const prone = posture === 'prone';
  const up = [head[1], head[5], head[9]];
  // In prone position the pad meets a higher cross-section of the temple,
  // leaving the cheek, nose and mouth beyond its edge.
  const towardsCrown = prone ? .042 : 0;
  const sectionCenter = v3.add(center, [0, towardsCrown, 0]);
  const sectionScale = Math.sqrt(1 - (towardsCrown / radii[1]) ** 2);
  const normal = prone ? [up[0], 0, up[2]] : up;
  const radius = Math.hypot(...normal.map((n, i) => n * radii[i]));
  const contact = m4.point(head, sectionCenter.map((c, i) => c - sectionScale * normal[i] * radii[i] ** 2 / radius));
  const top = table.center[1] + table.size[1] / 2, halfHeight = (contact[1] - top) / 2;
  if (halfHeight <= 0) return null;
  const matrix = chain(m4.translation(contact[0], top + halfHeight, contact[2]),
    m4.scale(prone ? .119 : .158, halfHeight, prone ? .080 : .126));
  return { geometry: cushion, matrix, color: '#becfcb', tag: 'room', alpha: 1, specular: .025 };
}
