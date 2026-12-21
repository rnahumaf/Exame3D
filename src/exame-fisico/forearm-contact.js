import { smooth } from '../manobras-vestibulares/math.js';
import { ANATOMY } from './anatomy.js';

// The bearing side of a forearm can touch the sleeve, chest and opposing
// arm at the same time. Resolve each patch in its own radial direction.
export function bearingSkin({ bones, joints, detail }, side) {
  const shaft = bones.map(b => /^(forearmProx|forearmMid|elbow|elbowSurface|wrist)\./.test(b.name));
  const offsets = [];
  for (let i = 0; i < detail.length; i += 4) {
    if (detail[i+3] === 1 && side*detail[i] > 0 && shaft[joints[i]]
        && detail[i+1] > -.066 && detail[i+1] < .224) offsets.push(i/4*3);
  }
  return new Uint32Array(offsets);
}

function displace(moves, i, distance, x, y, z) {
  if (distance <= 0 || distance <= (moves.get(i)?.distance ?? 0)) return;
  moves.set(i, { distance, x, y, z });
}

function apply(moves, p, sign) {
  for (const [i, { distance, x, y, z }] of moves) {
    // The patient's indentation is already capped in constrain(). Let
    // the supporting arm take the remaining travel, as at the wrist.
    const delta = sign*Math.min(distance, .010);
    p[i] += delta*x;
    p[i+1] += delta*y;
    p[i+2] += delta*z;
  }
}

export function supportForearm({ positions, indices }, world, vertices, { wrist, elbow }) {
  const ux = elbow[4], uy = elbow[5], uz = elbow[6];
  const ox = wrist[12], oy = wrist[13], oz = wrist[14];
  const skin = new Map(), arm = new Map();
  const near = new Uint8Array(positions.length/3);
  const shaft = [];
  for (const i of vertices) {
    const x = world[i]-ox, y = world[i+1]-oy, z = world[i+2]-oz;
    shaft.push(i, x, y, z, x*ux+y*uy+z*uz);
  }
  function constrain(x, y, z, a, b, c) {
    const t = x*ux+y*uy+z*uz;
    if (t < -.009 || t > ANATOMY.forearm) return;
    x -= t*ux; y -= t*uy; z -= t*uz;
    const r = Math.sqrt(x*x+y*y+z*z);
    if (r > .05 || r < .001) return;
    x /= r; y /= r; z /= r;
    let extent = 0;
    for (let i = 0; i < shaft.length; i += 5) {
      const d = Math.abs(shaft[i+4]-t);
      if (d > .02) continue;
      extent = Math.max(extent, shaft[i+1]*x+shaft[i+2]*y+shaft[i+3]*z - .035*d);
    }
    // Allow for the chords between sampled points on a curved surface.
    const gap = extent + .0036 - r;
    if (gap <= 0) return;
    // The forearm is seated twice, before and after the fingers press.
    // Limit the indentation on each pass and return excess to the support.
    const compression = Math.min(.006, gap*.5);
    displace(skin, a, compression, x, y, z);
    if (b !== undefined) {
      displace(skin, b, compression, x, y, z);
      if (c !== undefined) displace(skin, c, compression, x, y, z);
    }
    for (let i = 0; i < shaft.length; i += 5) {
      const d = Math.abs(shaft[i+4]-t);
      if (d > .04) continue;
      const depth = shaft[i+1]*x+shaft[i+2]*y+shaft[i+3]*z - (r+compression);
      displace(arm, shaft[i], depth*smooth(1-d/.04), x, y, z);
    }
  }
  function edge(i, j) {
    const dx = positions[j]-positions[i], dy = positions[j+1]-positions[i+1], dz = positions[j+2]-positions[i+2];
    // Long edges can cross the forearm while both tips and the triangle
    // centre stay clear. Visit shared edges only in their forward direction.
    if (i < j && dx*dx+dy*dy+dz*dz > .016**2) {
      constrain(positions[i]+dx*.5-ox, positions[i+1]+dy*.5-oy, positions[i+2]+dz*.5-oz, i, j);
    }
  }
  let active = false;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]-ox, y = positions[i+1]-oy, z = positions[i+2]-oz;
    const t = x*ux+y*uy+z*uz;
    if (t < -.035 || t > .28 || x*x+y*y+z*z-t*t > .068**2) continue;
    active = true;
    near[i/3] = 1;
    constrain(x, y, z, i);
  }
  if (!active) return;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]*3, b = indices[i+1]*3, c = indices[i+2]*3;
    if (!(near[a/3] || near[b/3] || near[c/3])) continue;
    edge(a, b);
    edge(b, c);
    edge(c, a);
    constrain((positions[a]+positions[b]+positions[c])/3-ox,
      (positions[a+1]+positions[b+1]+positions[c+1])/3-oy,
      (positions[a+2]+positions[b+2]+positions[c+2])/3-oz, a, b, c);
  }
  apply(arm, world, -1);
  apply(skin, positions, 1);
}
