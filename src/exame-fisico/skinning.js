// Blender's Preserve Volume mode. Convert each rigid bind-to-world matrix
// once, then blend dual quaternions instead of collapsing twisted sections.
function dualQuaternion(m) {
  const trace = m[0] + m[5] + m[10];
  let x, y, z, w;
  if (trace > 0) {
    const s = 2 * Math.sqrt(1 + trace);
    x = (m[6] - m[9]) / s; y = (m[8] - m[2]) / s; z = (m[1] - m[4]) / s; w = s / 4;
  } else if (m[0] > m[5] && m[0] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[5] - m[10]);
    x = s / 4; y = (m[4] + m[1]) / s; z = (m[8] + m[2]) / s; w = (m[6] - m[9]) / s;
  } else if (m[5] > m[10]) {
    const s = 2 * Math.sqrt(1 + m[5] - m[0] - m[10]);
    x = (m[4] + m[1]) / s; y = s / 4; z = (m[9] + m[6]) / s; w = (m[8] - m[2]) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m[10] - m[0] - m[5]);
    x = (m[8] + m[2]) / s; y = (m[9] + m[6]) / s; z = s / 4; w = (m[1] - m[4]) / s;
  }
  const a = m[12] / 2, b = m[13] / 2, c = m[14] / 2;
  return [x, y, z, w, a*w + b*z - c*y, b*w + c*x - a*z, c*w + a*y - b*x, -a*x - b*y - c*z];
}

export function preserveVolume({ joints, weights }, transforms, local, world) {
  const bones = transforms.map(dualQuaternion);
  for (let i = 0, v = 0; i < joints.length; i += 4, v += 3) {
    // The exporter orders influences by weight. Use the strongest one to
    // choose a common hemisphere for all four rotations.
    const ref = bones[joints[i]];
    let x = 0, y = 0, z = 0, w = 0, a = 0, b = 0, c = 0, d = 0;
    for (let j = i; j < i + 4 && weights[j]; j++) {
      const q = bones[joints[j]];
      const dot = q[0]*ref[0] + q[1]*ref[1] + q[2]*ref[2] + q[3]*ref[3];
      const f = dot < 0 ? -weights[j] : weights[j];
      x += f*q[0]; y += f*q[1]; z += f*q[2]; w += f*q[3];
      a += f*q[4]; b += f*q[5]; c += f*q[6]; d += f*q[7];
    }
    const px = local[v], py = local[v+1], pz = local[v+2];
    // Combine q * p * conjugate(q) and the translation 2 * dual * conjugate(q).
    const u = y*pz - z*py + a, t = z*px - x*pz + b, r = x*py - y*px + c;
    const k = 2 / (x*x + y*y + z*z + w*w);
    world[v] = px + k * (w*u + y*r - z*t - d*x);
    world[v+1] = py + k * (w*t + z*u - x*r - d*y);
    world[v+2] = pz + k * (w*r + x*t - y*u - d*z);
  }
}

// Apply the local Smooth modifiers to the deformed mesh. Each ring
// stores its centre, weight, neighbour count and the adjacent vertex IDs.
export function smoothFolds(passes, world, scratch, poses) {
  for (const { iterations, rings, factor, start, anterior, posterior } of passes) {
    const amount = anterior ? poses[anterior].frontFold : posterior ? poses[posterior].backFold : 1;
    if (!amount) continue;
    for (let step = 0; step < iterations; step++) {
      scratch.set(world);
      for (let i = 0; i < rings.length;) {
        const v = (start + rings[i++]) * 3;
        const weight = .5 * amount * factor * rings[i++] / 65535;
        const count = rings[i++];
        let x = 0, y = 0, z = 0;
        for (let n = 0; n < count; n++) {
          const j = (start + rings[i++]) * 3;
          x += scratch[j]; y += scratch[j+1]; z += scratch[j+2];
        }
        world[v] += weight * (x / count - scratch[v]);
        world[v+1] += weight * (y / count - scratch[v+1]);
        world[v+2] += weight * (z / count - scratch[v+2]);
      }
    }
  }
}

// Pose corrections alter the tangent planes, particularly at cuffs and folds.
export function updateNormals({ positions: p, indices, normals: n }) {
  n.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3*indices[i], b = 3*indices[i+1], c = 3*indices[i+2];
    const ux = p[b]-p[a], uy = p[b+1]-p[a+1], uz = p[b+2]-p[a+2];
    const vx = p[c]-p[a], vy = p[c+1]-p[a+1], vz = p[c+2]-p[a+2];
    const x = uy*vz - uz*vy, y = uz*vx - ux*vz, z = ux*vy - uy*vx;
    n[a] += x; n[a+1] += y; n[a+2] += z;
    n[b] += x; n[b+1] += y; n[b+2] += z;
    n[c] += x; n[c+1] += y; n[c+2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const k = 1 / (Math.sqrt(n[i]**2 + n[i+1]**2 + n[i+2]**2) || 1);
    n[i] *= k; n[i+1] *= k; n[i+2] *= k;
  }
}
