import { clamp, smooth } from '../manobras-vestibulares/math.js';
import { ANATOMY } from './anatomy.js';

// Colours in sRGB. The examiner wears teal, the patient blue, even in the
// software renderer. Materials not listed here keep the colours in the GLB.
export const BODY_COLORS = {
  skin: [235, 178, 147], shirt: [77, 124, 164], shorts: [68, 87, 109], hair: [123, 91, 73],
  scrub_top: [32, 137, 132], scrub_pants: [35, 113, 112],
};

const SKIN = 1, CLOTH = 2, HAIR = 3, EYE = 4;
const types = {
  skin: SKIN, shirt: CLOTH, shorts: CLOTH, scrub_top: CLOTH, scrub_pants: CLOTH,
  hair: HAIR, eyes: EYE,
};
const ramp = (lo, hi, x) => smooth(clamp((x - lo) / (hi - lo), 0, 1));

// A garment edge belongs to only one triangle. Measure the first few
// centimetres in the bind pose, so the trim follows collars, cuffs and hems.
function hemDistances({ positions, indices }, kinds) {
  const size = kinds.length, edges = new Set(), cloth = [];
  const distances = new Float32Array(size).fill(.035);
  for (let i = 0; i < indices.length; i += 3) {
    if (kinds[indices[i]] !== CLOTH) continue;
    for (let j = 0; j < 3; j++) {
      const a = indices[i + j], b = indices[i + (j + 1) % 3];
      const key = Math.min(a, b) * size + Math.max(a, b);
      if (edges.delete(key)) continue;
      edges.add(key);
      const x = a * 3, y = b * 3;
      cloth.push(a, b, Math.hypot(positions[x] - positions[y], positions[x + 1] - positions[y + 1], positions[x + 2] - positions[y + 2]));
    }
  }
  for (const edge of edges) distances[Math.floor(edge / size)] = distances[edge % size] = 0;
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < cloth.length; i += 3) {
      const a = cloth[i], b = cloth[i + 1], length = cloth[i + 2];
      distances[a] = Math.min(distances[a], distances[b] + length);
      distances[b] = Math.min(distances[b], distances[a] + length);
    }
  }
  return distances;
}

// The stock mesh narrows abruptly where the proximal forearm twists.
// Round the cross section locally without moving the elbow or wrist pivots.
function shapeElbow({ positions, normals }, v, x, y, z) {
  const height = ANATOMY.shoulderHeight - ANATOMY.upperArm;
  const influence = .82 * ramp(-.097, -.012, y - height) * (1 - ramp(.019, .097, y - height));
  const center = Math.sign(x) * ANATOMY.shoulderWidth / 2;
  const dx = x - center - Math.sign(x) * .0085 * Math.exp(-(((y - height + .005) / .05) ** 2));
  const dz = z - .004, radius = Math.hypot(dx, dz);
  if (!radius) return;
  const target = .0375 + .004 * (1 - ramp(0, .046, Math.abs(y - height + .037)));
  positions[v] += influence * (center + dx * target / radius - x);
  positions[v + 2] += influence * (dz * target / radius - z);
  normals[v] += influence * (dx / radius - normals[v]);
  normals[v + 1] *= 1 - influence;
  normals[v + 2] += influence * (dz / radius - normals[v + 2]);
}

export function prepareMaterials(model, names, sculpted = false) {
  const { materials, positions, normals, tints, hairline } = model;
  const kinds = materials.map(index => types[names[index]] ?? 0);
  const hem = hemDistances(model, kinds);
  const skin = names.indexOf('skin');
  // xyz are undeformed coordinates in metres. The integer part of w selects
  // the material in the shader. Its fraction stores hem distance or hair density.
  const detail = new Float32Array(materials.length * 4);
  for (let i = 0; i < materials.length; i++) {
    const v = i * 3, w = i * 4;
    const x = positions[v], y = positions[v + 1], z = positions[v + 2];
    let kind = kinds[i];
    if (kind === HAIR && Math.abs(x) > .074 && y < .745 && z < .002 && z > -.034) {
      // The upper rim of the ear is part of the hair primitive in hm08.
      materials[i] = skin;
      tints.set([247, 235, 230, 255], w);
      kind = SKIN;
    }
    detail[w] = x;
    detail[w + 1] = y;
    detail[w + 2] = z;
    detail[w + 3] = kind === CLOTH ? kind + hem[i] : kind;
    if (kind === HAIR && hairline) detail[w + 3] += .035 * hairline.density[i - hairline.start] / 255;
    // The studio already applied the stock mesh adjustments to both outfits.
    if (sculpted) continue;
    if (kind === SKIN && y > .110 && y < .304 && Math.abs(x) > .16) {
      shapeElbow(model, v, x, y, z);
    } else if (kind === HAIR) {
      const lift = ramp(.757, .865, y) * ramp(.003, .072, z);
      const wave = Math.sin(240 * (.9 * x + y * .42 + z * .24) + 1.15 * Math.sin(z * 52));
      const height = lift * (.012 + .00125 * wave);
      positions[v] += height * (normals[v] - .48);
      positions[v + 1] += height * normals[v + 1];
      positions[v + 2] += height * normals[v + 2] * .6;
    } else if (kind === CLOTH) {
      const trim = .00165 * (1 - ramp(.004, .026, hem[i]));
      for (let j = 0; j < 3; j++) positions[v + j] += normals[v + j] * trim;
    }
  }
  return detail;
}
