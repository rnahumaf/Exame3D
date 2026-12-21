import { clamp, smooth } from '../manobras-vestibulares/math.js';

// Strain, bending and inertia relative to the dressed, skinned body. Only
// garment vertices participate. Distances are in metres and time in seconds.
export function garmentSolver({ detail, indices, positions }, fit = 'regular') {
  if (fit !== 'regular' && fit !== 'tight') throw Error('Ajuste de tecido desconhecido');
  const tight = fit === 'tight', size = detail.length / 4;
  const ids = [], triangles = [], edges = [], opposite = new Map();
  const mobility = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const material = detail[4 * i + 3];
    if (Math.floor(material) !== 2) continue;
    ids.push(i);
    const x = Math.abs(detail[4 * i]), y = detail[4 * i + 1];
    // Fix the waistband, collar and shoulder yoke. Ease increases near hems.
    // Preserve the sleeve fits used by the grip solver. Blend at the axilla.
    const sleeve = smooth(clamp((x - .116) / .044, 0, 1));
    const free = y > .08 ? (1 - sleeve) * clamp((.38 - y) / .16, 0, 1)
      : clamp((.055 - y) / .18, 0, 1);
    mobility[i] = smooth(free) * (.82 + .18 * (1 - (material - 2) / .035)) * (tight ? .24 : 1);
  }
  const link = (i, j, strength) => {
    const a = 3 * i, b = 3 * j;
    const rest = Math.hypot(positions[a] - positions[b], positions[a+1] - positions[b+1], positions[a+2] - positions[b+2]);
    if (rest > 1e-6) edges.push(i, j, rest, strength);
  };
  for (let t = 0; t < indices.length; t += 3) {
    if (Math.floor(detail[4 * indices[t] + 3]) !== 2) continue;
    for (let k = 0; k < 3; k++) {
      const i = indices[t+k], j = indices[t+(k+1)%3], back = indices[t+(k+2)%3];
      triangles.push(i * 3);
      const key = Math.min(i, j) * size + Math.max(i, j);
      if (opposite.has(key)) {
        link(back, opposite.get(key), .11);
      } else {
        link(i, j, tight ? .35 : .64);
        opposite.set(key, back);
      }
    }
  }
  const constraints = Float32Array.from(edges);
  const buffer = () => new Float32Array(positions.length);
  const normal = buffer(), next = buffer(), previous = buffer(), velocity = buffer();
  let initialized = false;
  return (base, elapsed) => {
    // A seek or a camera-only redraw uses a deterministic resting solution.
    // No state is transferred between maneuvers or discontinuous time steps.
    const advance = initialized && elapsed > 0 && elapsed <= .1;
    const dt = advance ? clamp(elapsed, 1/120, 1/30) : 1/30;
    const damping = Math.exp(-19 * dt);
    for (const i of ids) {
      const v = 3*i;
      for (let k = v; k < v+3; k++) {
        normal[k] = 0;
        const drift = advance ? previous[k] - base[k] + velocity[k] * damping * dt : 0;
        const gravity = k === v+1 ? -9.81 * dt * dt : 0;
        next[k] = base[k] + mobility[i] * clamp(.45 * drift + gravity, -.012, .012);
      }
    }
    // The existing fit is the inner envelope. Project along its deformed
    // normals before resolving hand, flexure and table contacts.
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t], b = triangles[t+1], c = triangles[t+2];
      const x = base[b]-base[a], y = base[b+1]-base[a+1], z = base[b+2]-base[a+2];
      const u = base[c]-base[a], v = base[c+1]-base[a+1], w = base[c+2]-base[a+2];
      for (let k = t; k < t+3; k++) {
        const i = triangles[k];
        normal[i] += y*w-z*v;
        normal[i+1] += z*u-x*w;
        normal[i+2] += x*v-y*u;
      }
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < constraints.length; j += 4) {
        const i = constraints[j], k = constraints[j+1], a = i*3, b = k*3;
        const x = next[a]-next[b], y = next[a+1]-next[b+1], z = next[a+2]-next[b+2];
        const d = Math.sqrt(x*x+y*y+z*z);
        if (d < 1e-6) continue;
        const force = .5 * constraints[j+3] * (1 - constraints[j+2] / d);
        const f = force * mobility[i], g = force * mobility[k];
        next[a] -= f*x; next[a+1] -= f*y; next[a+2] -= f*z;
        next[b] += g*x; next[b+1] += g*y; next[b+2] += g*z;
      }
    }
    for (const i of ids) {
      const v = i * 3;
      const nx = normal[v], ny = normal[v+1], nz = normal[v+2];
      const x = next[v]-base[v], y = next[v+1]-base[v+1], z = next[v+2]-base[v+2];
      const inward = Math.min(0, nx*x+ny*y+nz*z) / Math.max(1e-18, nx*nx+ny*ny+nz*nz);
      const scale = Math.min(1, .009 * mobility[i] / Math.sqrt(x*x+y*y+z*z+1e-16));
      for (let k = v; k < v+3; k++) {
        const p = base[k] + scale * (next[k] - base[k] - normal[k] * inward);
        velocity[k] = advance ? clamp((p - previous[k]) / dt, -.6, .6) : 0;
        base[k] = previous[k] = p;
      }
    }
    initialized = true;
  };
}
