import { v3, clamp, smooth } from '../manobras-vestibulares/math.js';

// A local sweep perpendicular to the contact. Store triangles, not samples
// of their depth: a fingertip can be much narrower than a cell.
const pitch = .0048, cells = 90, offset = cells / 2;
const cell = x => clamp(Math.floor(x / pitch + offset), 0, cells-1);

// Clip an edge to the three barycentric half planes of a projected face.
// Separation is affine on the surviving interval, so an endpoint wins.
function clippedDepth(s, t, ds, dt, h, dh) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 3; i++) {
    const a = i === 0 ? s : i === 1 ? t : 1-s-t;
    const b = i === 0 ? ds : i === 1 ? dt : -ds-dt;
    if (a < 0) {
      if (a+b < 0) return -Infinity;
      lo = Math.max(lo, -a/b);
    } else if (a+b < 0) hi = Math.min(hi, -a/b);
  }
  return lo <= hi ? h + dh*(dh > 0 ? hi : lo) : -Infinity;
}

export class ContactField {
  constructor(size) {
    this.local = new Float32Array(size);
    this.faces = Array.from({ length: cells*cells }, () => []);
    this.near = [];
    this.filled = [];
  }

  project({ positions, indices }, center, normal, maxHeight = .14) {
    this.center = center;
    this.normal = normal;
    this.maxHeight = maxHeight;
    const axis = Math.abs(normal[0]) < .8 ? [1, 0, 0] : [0, 1, 0];
    const u = this.u = v3.normalize(v3.cross(axis, normal));
    const v = this.v = v3.cross(normal, u);
    const p = this.local;
    for (const bucket of this.filled) bucket.length = 0;
    this.filled.length = 0;
    this.near.length = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]-center[0], y = positions[i+1]-center[1], z = positions[i+2]-center[2];
      p[i] = x*u[0]+y*u[1]+z*u[2];
      p[i+1] = x*v[0]+y*v[1]+z*v[2];
      p[i+2] = x*normal[0]+y*normal[1]+z*normal[2];
      if (x*x+y*y+z*z < .24**2) this.near.push(i);
    }
    for (let i = 0; i < indices.length; i += 3) {
      const a = 3*indices[i], b = 3*indices[i+1], c = 3*indices[i+2];
      if (Math.abs(p[a]) > .24 || Math.abs(p[a+1]) > .24 || Math.abs(p[a+2]) > .16) continue;
      const x = p[a], y = p[a+1];
      const bx = p[b]-x, by = p[b+1]-y, cx = p[c]-x, cy = p[c+1]-y;
      const area = bx*cy-by*cx;
      if (area <= 1e-11) continue;
      const x0 = cell(Math.min(x, p[b], p[c])), x1 = cell(Math.max(x, p[b], p[c]));
      const y0 = cell(Math.min(y, p[b+1], p[c+1])), y1 = cell(Math.max(y, p[b+1], p[c+1]));
      for (let row = y0; row <= y1; row++) for (let col = x0; col <= x1; col++) {
        const bucket=this.faces[row*cells+col];
        if (!bucket.length) this.filled.push(bucket);
        bucket.push(a, b, c, cy/area, -cx/area, -by/area, bx/area);
      }
    }
  }

  // Positive means the hand must back out along the approach axis.
  depth(x, y, z) {
    const { u, v, normal, center, local: p } = this;
    x -= center[0]; y -= center[1]; z -= center[2];
    const px = x*u[0]+y*u[1]+z*u[2], py = x*v[0]+y*v[1]+z*v[2];
    const h = x*normal[0]+y*normal[1]+z*normal[2];
    const faces = this.faces[cell(py)*cells+cell(px)];
    let top = -Infinity;
    for (let i = 0; i < faces.length; i += 7) {
      const a = faces[i], dx = px-p[a], dy = py-p[a+1];
      const s = dx*faces[i+3] + dy*faces[i+4], t = dx*faces[i+5] + dy*faces[i+6];
      if (s < 0 || t < 0 || s+t > 1) continue;
      const height = p[a+2]*(1-s-t) + s*p[faces[i+1]+2] + t*p[faces[i+2]+2];
      if (height <= this.maxHeight && height > top) top = height;
    }
    return top - h;
  }

  // A point test alone misses a narrow ridge running across the middle of
  // a triangle. Test edges against faces in one direction, then test the
  // other mesh's vertices for faces wholly contained in the projection.
  separation({ world, edges, triangles, reverse }, patient) {
    const { u, v, normal: n, center, local: p } = this;
    reverse.project({ positions: world, indices: triangles }, center, v3.scale(n, -1));
    let depth = -Infinity;
    for (const i of this.near) {
      if (p[i+2] > this.maxHeight) continue;
      depth = Math.max(depth, reverse.depth(patient[i], patient[i+1], patient[i+2]));
    }
    for (let i = 0; i < edges.length; i += 2) {
      const a = edges[i], b = edges[i+1];
      const x = world[a]-center[0], y = world[a+1]-center[1], z = world[a+2]-center[2];
      const dx = world[b]-world[a], dy = world[b+1]-world[a+1], dz = world[b+2]-world[a+2];
      const px = x*u[0]+y*u[1]+z*u[2], py = x*v[0]+y*v[1]+z*v[2], h = x*n[0]+y*n[1]+z*n[2];
      const ex = dx*u[0]+dy*u[1]+dz*u[2], ey = dx*v[0]+dy*v[1]+dz*v[2], eh = dx*n[0]+dy*n[1]+dz*n[2];
      const x0 = cell(Math.min(px, px+ex)), x1 = cell(Math.max(px, px+ex));
      const y0 = cell(Math.min(py, py+ey)), y1 = cell(Math.max(py, py+ey));
      for (let row = y0; row <= y1; row++) for (let col = x0; col <= x1; col++) {
        const f = this.faces[row*cells+col];
        for (let j = 0; j < f.length; j += 7) {
          const id = f[j], z0 = p[id+2], z1 = p[f[j+1]+2], z2 = p[f[j+2]+2];
          if (z0 > this.maxHeight || Math.max(z0, z1, z2) - Math.min(h, h+eh) <= depth) continue;
          const rx = px-p[id], ry = py-p[id+1];
          const s = rx*f[j+3]+ry*f[j+4], t = rx*f[j+5]+ry*f[j+6];
          const ds = ex*f[j+3]+ey*f[j+4], dt = ex*f[j+5]+ey*f[j+6];
          depth = Math.max(depth, clippedDepth(s, t, ds, dt,
            z0-h+s*(z1-z0)+t*(z2-z0), ds*(z1-z0)+dt*(z2-z0)-eh));
        }
      }
    }
    return depth;
  }

  // Spread pressure over the pad. Use the maximum displacement at overlaps
  // so neighbouring fingers cannot drive the same vertex in twice.
  press({ positions }, pads, amount, rest) {
    const n = this.normal;
    for (const i of this.near) {
      let move = 0;
      for (const { point, radius, load } of pads) {
        const x = positions[i]-point[0], y = positions[i+1]-point[1], z = positions[i+2]-point[2];
        const d2 = (x*x+y*y+z*z)/(radius*radius);
        if (d2 < 1) move = Math.max(move, load*smooth(1-d2));
      }
      if (!move) continue;
      const prior = (rest[i]-positions[i])*n[0] + (rest[i+1]-positions[i+1])*n[1] + (rest[i+2]-positions[i+2])*n[2];
      const travel = Math.max(0, amount*move-Math.max(0, prior));
      for (let j = 0; j < 3; j++) positions[i+j] -= travel*n[j];
      this.local[i+2] -= travel;
    }
  }
}
