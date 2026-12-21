import { clamp, smooth, v3 } from '../manobras-vestibulares/math.js';
import { ANATOMY } from './anatomy.js';

const ramp = (a, b, x) => smooth(clamp((x-a)/(b-a), 0, 1));
const elbowY = ANATOMY.shoulderHeight - ANATOMY.upperArm;
const elbowRadius = .039;
const kneeY = ANATOMY.hipHeight - ANATOMY.thigh;

// Keep the two lips of each flexure identifiable even after a full axial turn.
// The signed longitudinal coordinate belongs to the bind pose, in metres.
export function hingeRegions({ detail, bones, joints }) {
  const segments = bones.map(({ name }) => {
    if (/^(hip|hipSwing|knee|kneeSurface)\./.test(name)) return 'leg';
    if (/^(shoulder|upperArmSwing|twist\d|elbow|elbowSurface|forearmProx|forearmMid)\./.test(name)) return 'arm';
    return null;
  });
  const regions = [];
  for (const side of [-1, 1]) {
    for (const leg of [false, true]) {
      const suffix = side < 0 ? '.R' : '.L';
      const radius = leg ? .055 : elbowRadius, span = leg ? .246 : .188;
      const vertices = [];
      for (let v = 0, j = 0; j < detail.length; v += 3, j += 4) {
        if (detail[j+3] !== 1 || side * detail[j] <= 0) continue;
        const d = detail[j+1] - (leg ? kneeY : elbowY);
        if (Math.abs(d) >= span || segments[joints[j]] !== (leg ? 'leg' : 'arm')) continue;
        const z = (leg ? -1 : 1)*detail[j+2];
        const u = side*detail[j] - ANATOMY.shoulderWidth/2;
        const tip = ramp(-.008, -.032, z)*Math.exp(-(((u+.003)/.019)**2 + ((d+.006)/.023)**2));
        const condyle = ramp(.020, .036, Math.abs(u))*ramp(.038, .003, Math.abs(d));
        vertices.push(v, d, ramp(span, .78*span, Math.abs(d)), ramp(.15*radius, radius, z), leg ? 0 : .008*tip + .0045*condyle);
      }
      regions.push({ side, leg, radius, contact: leg ? null : { samples: [] }, vertices: new Float32Array(vertices),
        proximal: (leg ? 'hip' : 'shoulder') + suffix,
        joint: (leg ? 'knee' : 'elbow') + suffix,
        distal: (leg ? 'ankle' : 'wrist') + suffix });
    }
  }
  return regions;
}

const origin = frame => frame.slice(12, 15);
const skinTolerance = .000001;

// In a sagittal slice the distance to the shaft is depth*cosine - across*sine.
// Fit the facing skin to an elliptical pad which widens towards the muscle
// belly. A smooth minimum keeps the silhouettes tangent at first contact.
function padCompression(u, depth, cosine, sine, remaining) {
  const belly = ramp(.028, .084, depth);
  const height = (.036 + .010*belly)*Math.sqrt(Math.max(0, 1 - (u/(.039 + .005*belly))**2));
  const a = (depth*cosine - height)/sine - skinTolerance;
  const boundary = skinTolerance + .5*(a + Math.sqrt(a*a + .000016));
  const excess = remaining - boundary;
  return Math.min(remaining - skinTolerance, .5*(excess + Math.sqrt(excess*excess + .000044)));
}

// The outside of a bend follows the triceps and the border of the ulna.
// Fit a tapering ellipse in a section perpendicular to each shaft. Use the
// projected station t: a skin ring slides along the bone as the joint folds.
function elbowScale(d, t, distance, lateral, back, bone, folded, tension, supination) {
  const excess = distance - (.94*elbowRadius + bone);
  const rounding = .5*(excess + Math.sqrt(excess*excess + .000064));
  const roll = ramp(.152, .047, Math.abs(d));
  const scale = .89*folded*roll*rounding/Math.max(.012, distance);
  if (back <= -.021) return scale;
  const sagittal2 = Math.max(0, distance*distance - lateral*lateral);
  const width = .035 + .003*ramp(.014, .066, t) - (d < 0 ? .003*ramp(.055, .140, t) : 0);
  const height = d > 0 ? .033 + .003*ramp(.012, .077, t)
    : .0335 - (.001 + .0085*supination)*ramp(.018, .17, t);
  const length = Math.sqrt(sagittal2/(height + .56*bone)**2 + (lateral/(width + .52*bone))**2);
  const over = length*(1-scale) - 1;
  const cap = .5*(over + Math.sqrt(over*over + .0064));
  // Keep the sides free to rotate. On the back also fill a shallow dip
  // before the wrist so the shaft does not appear bowed in pronation.
  const smoothBack = ramp(.006, .026, back)*ramp(.014, .048, t);
  const pull = (cap + (Math.max(-.14, over) - cap)*smoothBack)/Math.max(.3, length);
  const reach = d > 0 ? ramp(.118, .045, t) : ramp(.170, .101, t);
  return scale + pull*tension*reach*ramp(-.021, .020, back);
}

// Contact in the moving plane between the two segments, as in
// scripts/manequim/contact.py. Never rotate the plane with pronation.
export function fitFlexures(regions, poses, frames, world) {
  for (const { side, leg, vertices, radius, contact, proximal, joint, distal } of regions) {
    if (contact) contact.samples.length = 0;
    const center = origin(frames[joint]);
    // Use the actual hinge axes. The soft shoulder socket can glide
    // independently of the humerus when an examiner supports the arm.
    const upper = leg ? v3.normalize(v3.sub(origin(frames[proximal]), center)) : frames[proximal].slice(4, 7);
    const lower = v3.normalize(v3.sub(origin(frames[distal]), center));
    const bend = v3.dot(upper, lower);
    if (bend <= (leg ? -.5 : -.91)) continue;
    const normal = v3.normalize(v3.sub(upper, lower));
    const inside = v3.normalize(v3.add(upper, lower));
    const transverse = v3.cross(normal, inside);
    const folded = ramp(-.5, .65, bend);
    if (contact) {
      contact.normal = v3.normalize(v3.add(normal, v3.scale(
        v3.sub(v3.scale(inside, .018), v3.scale(transverse, .050*side)), folded)));
    }
    const planeOrigin = contact ? v3.dot(contact.normal, center) : 0;
    const engage = leg ? 1 : ramp(-.80, -.24, bend);
    const pads = leg ? 0 : ramp(-.91, -.245, bend)*ramp(.54, -.055, bend);
    const tension = ramp(-.90, -.16, bend);
    const press = ramp(-.55, -.22, bend);
    const compressedSlope = .11 + .58*(1 - ramp(-.45, .24, bend));
    const cusp = ramp(-.5, .12, bend)*(.0065 - .004*ramp(0, .75, bend));
    const cosine = v3.dot(upper, normal), sine = v3.dot(upper, inside);
    for (let i = 0; i < vertices.length; i += 5) {
      const v = vertices[i], d = vertices[i+1], fade = vertices[i+2], inner = vertices[i+3];
      const x = world[v]-center[0], y = world[v+1]-center[1], z = world[v+2]-center[2];
      const sign = Math.sign(d);
      const axial = x*normal[0] + y*normal[1] + z*normal[2];
      const across = sign*axial;
      const depth = x*inside[0] + y*inside[1] + z*inside[2];
      // A blended rotation sweeps the outside of the elbow past the bone.
      // Project that excess onto the nearer segment, including its rounded end.
      const t = Math.max(0, cosine*across + sine*depth);
      const axis = d > 0 ? upper : lower;
      const dx = x - t*axis[0], dy = y - t*axis[1], dz = z - t*axis[2];
      const distance = Math.sqrt(dx*dx+dy*dy+dz*dz);
      const taper = ramp(2.15*radius, .55*radius, Math.abs(d));
      const back = sine*across - cosine*depth;
      const lateral = x*transverse[0] + y*transverse[1] + z*transverse[2];
      const scale = leg ? 0 : elbowScale(d, t, distance, lateral, back, vertices[i+4],
        folded, tension, poses[side].supination);
      // A cusp gives the central ring a V profile. Restore volume in the
      // contact frame so rotating the forearm cannot reverse adjacent rings.
      const cleft = leg ? 0 : cusp*ramp(.24, .90, inner)*Math.exp(-Math.abs(d)/.008);
      const projected = depth - scale*(depth-t*sine);
      const fill = leg ? folded*inner*taper*radius*.58 :
        .0085*pads*ramp(.008, .032, projected)*ramp(.105, .038, projected)*ramp(.015, -.019, back) - cleft;
      const gap = leg ? .0009*ramp(0, .012, Math.abs(d)) : skinTolerance;
      // Flatten the opposing pads from the crease outwards. The contact
      // patch grows with flexion and rolls off towards the two shafts.
      const contactSide = leg ? inner : inner*ramp(.019, -.005, back);
      const face = folded*contactSide*ramp(.1*radius, (leg ? .85 : .66)*radius, Math.abs(d))
        * ramp(2.7*radius, 1.22*radius, Math.abs(d));
      const squeeze = (leg ? .6 : .82)*folded*contactSide*taper;
      const facing = across - scale*(across - t*cosine);
      const offset = gap - facing;
      let shift = sign*fade*offset*(offset < 0 ? face+(1-face)*squeeze : engage);
      if (!leg) {
        // Straddle the crease continuously, even when the socket glides.
        // The extensor side stretches while the inner rings bunch up.
        const stretch = 1 + folded*.48*ramp(0, -.033, depth);
        const slope = stretch + (compressedSlope - stretch)*inner;
        const seam = d*slope - (axial - scale*(axial - sign*t*cosine));
        shift += engage*ramp(.016, 0, Math.abs(d))*(seam-shift);
        const u = side*(1-scale)*lateral;
        const r = projected + fill;
        if (pads && contactSide > 0) {
          const factor = pads*ramp(.015, .54, contactSide)*ramp(.114, .057, Math.abs(d));
          shift -= sign*factor*padCompression(u, r, cosine, sine, facing + sign*shift);
        }
        // As the crease closes, flatten both sides onto the same oblique
        // tangent plane. One micron per face only guards float32 rounding.
        const separation = facing + sign*shift - gap;
        const pressure = press*ramp(.018, .032, r)
          * ramp(.153, .115, r)*ramp(.034, .012, Math.abs(u));
        shift -= sign*pressure*separation*ramp(.009, .0022, separation);
        shift += folded*ramp(-.03, .013, r)*ramp(.195, .157, r)
          * (.050*u + .0014 - .018*(r - .045));
      }
      world[v] += shift*normal[0] + fill*inside[0] - scale*dx;
      world[v+1] += shift*normal[1] + fill*inside[1] - scale*dy;
      world[v+2] += shift*normal[2] + fill*inside[2] - scale*dz;
      if (contact && projected > 0) {
        const [nx, ny, nz] = contact.normal;
        const plane = world[v]*nx + world[v+1]*ny + world[v+2]*nz;
        const distance = Math.abs(plane - planeOrigin);
        if (distance < .012) contact.samples.push(v, plane, ramp(.012, .004, distance));
      }
    }
  }
}

// The mattress or an examiner's fingers can displace one lip after
// flexion. Allow sliding along the contact patch but preserve its depth.
export function holdElbowContact({ hinges, positions }) {
  for (const { contact } of hinges) {
    if (!contact?.samples.length) continue;
    const { samples, normal: [x, y, z] } = contact;
    for (let i = 0; i < samples.length; i += 3) {
      const v = samples[i];
      const current = positions[v]*x + positions[v+1]*y + positions[v+2]*z;
      const shift = (samples[i+1]-current)*samples[i+2];
      positions[v] += shift*x;
      positions[v+1] += shift*y;
      positions[v+2] += shift*z;
    }
  }
}
