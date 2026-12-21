import { posedPinch } from './extremities.js';
import { clamp, smooth, v3 } from '../manobras-vestibulares/math.js';

// Positive signed distance leaves the pad free. Round only the last few
// millimetres of tissue, keeping a small numerical margin on either side.
function indentation(distance) {
  const edge = .004;
  if (distance > edge) return 0;
  return .00002 + (distance < -edge ? -distance : (edge-distance)**2 / (4*edge));
}

function handsTogether({ positions:p, detail }) {
  for (let i=0, j=0; i<p.length; i+=3, j+=4) {
    if (detail[j+3] !== 1 || Math.abs(detail[j]) < .16 || detail[j+1] > .035 || detail[j+1] < -.23) continue;
    const side = Math.sign(detail[j]);
    p[i] += side*indentation(side*p[i]);
  }
}

// Long sleeves and trouser legs also cross the moving hinge. Compress
// the two cuffs on opposite sides of its bisector before hand contact.
export function foldCloth(geometry, limbs) {
  for (const side of [-1,1]) {
    const { shoulder, elbow, hip, knee } = limbs[side];
    for (const [parent,joint,arm] of [[shoulder,elbow,true],[hip,knee,false]]) {
      const upper = parent.slice(4,7), lower = joint.slice(4,7);
      const closeness = -v3.dot(upper,lower);
      if (closeness < .36) continue;
      const normal = v3.normalize(v3.add(upper,lower));
      const center = joint.slice(12,15);
      const r = arm ? .165 : .21;
      const margin = v3.scale(normal,.004);
      const above = arm
        ? (x,y,m) => side*x>.147 && y>.27 && m>=2 && m<3
        : (x,y,m) => side*x>0 && y<-.11 && y>-.41 && m>=2 && m<3;
      pad(geometry,above,v3.add(center,margin),normal,1,r,.065);
      if (!arm) pad(geometry,(x,y,m)=>side*x>0 && y<-.414 && m>=2 && m<3,
        v3.sub(center,margin),normal,-1,r,.065);
    }
  }
}

// Clip two approaching patches against a shared tangent plane. The mask
// follows the joint in world space, the vertex selection stays in bind space.
function pad({ positions:p, detail }, select, center, normal, sign, radius, spread, limitDepth = Infinity) {
  const [cx,cy,cz] = center, [nx,ny,nz] = normal;
  const limit = (radius+spread)**2;
  for (let i=0, j=0; i<p.length; i+=3, j+=4) {
    if (!select(detail[j],detail[j+1],detail[j+3])) continue;
    const x = p[i]-cx, y = p[i+1]-cy, z = p[i+2]-cz;
    const r2 = x*x+y*y+z*z;
    if (r2 > limit) continue;
    const depth = Math.min(limitDepth, indentation(sign*(x*nx+y*ny+z*nz)));
    if (!depth) continue;
    const shift = sign*depth*smooth(clamp((radius+spread-Math.sqrt(r2))/spread,0,1));
    p[i] += nx*shift;
    p[i+1] += ny*shift;
    p[i+2] += nz*shift;
  }
}

export function patientContact(geometry, skeleton, id, side) {
  if (id === 'phalen' || id === 'phalen-invertido') handsTogether(geometry);
  if (id !== 'faber') return;
  const ankle = skeleton.limbs[side].ankle.slice(12,15);
  const knee = skeleton.limbs[-side].knee.slice(12,15);
  const center = [knee[0], knee[1]+.043, ankle[2]];
  const up = [0,1,0];
  const approach = clamp((.18-Math.abs(ankle[0]-knee[0]))/.12,0,1);
  if (!approach) return;
  center[1] += (1-approach)*.04;
  pad(geometry,(x,y)=>side*x<0 && y<-.18,center,up,-1,.10,.08);
  center[1] -= (1-approach)*.08;
  pad(geometry,(x,y)=>side*x>0 && y<-.5,center,up,1,.10,.08);
}

function seatPads({positions:p, detail}, side, {center,axis,aperture}, held) {
  const [x,y,z] = center, [nx,ny,nz] = axis;
  // A pair of opposing tangent planes. Compress both skins and fade
  // the correction radially to avoid an edge at the base of the pulp.
  const limit = aperture/2 + (held ? -.0001 : .0001);
  for (let i=0,j=0; i<p.length; i+=3,j+=4) {
    if (detail[j+3] !== 1 || side*detail[j]<.16 || detail[j+1]>0) continue;
    const a = p[i]-x, b = p[i+1]-y, c = p[i+2]-z;
    const h = a*nx + b*ny + c*nz;
    const r2 = a*a+b*b+c*c-h*h;
    if (r2 > .02**2 || Math.abs(h) > .019) continue;
    const correction = limit - Math.abs(h);
    const depth = held ? Math.max(-.005, Math.min(0,correction)) : clamp(correction,0,.005);
    const fade = smooth(clamp((.02-Math.sqrt(Math.max(0,r2)))/.008,0,1));
    const move = Math.sign(h)*depth*fade;
    p[i] += move*nx;
    p[i+1] += move*ny;
    p[i+2] += move*nz;
  }
}

export function supportContact(geometry, patient, skeleton) {
  const side = skeleton.patientSide;
  // The two pads push towards each other. Limit tissue displacement to
  // a few millimetres around each contact, away from the rest of the hand.
  for (const c of skeleton.contacts) {
    if (!c.pinch || (c.seating ?? Number(c.established)) < .85) continue;
    const pads = posedPinch(skeleton.limbs[c.side], c.side, c.pinch.finger);
    // The native, round HM08 pulp has 2 mm less reach along the
    // contact normal on each side than the compact rig's spherical pads.
    if (geometry.quads) pads.aperture+=.004;
    seatPads(patient, side, pads, true);
    seatPads(geometry, c.side, pads, false);
  }
  if (skeleton.maneuverId === 'apley') {
    const {position,normal} = skeleton.contacts.find(c => c.part === 'knee');
    // The resting fingers lie beside the distal thigh in the prone pose.
    pad(patient,(x,y)=>side*x>0 && Math.abs(x)<.184 && y<-.10,position,normal,-1,.10,.065);
    pad(geometry,(x,y)=>side*x>0 && y<-.18,position,normal,1,.10,.065);
  }
  if (skeleton.maneuverId === 'hawkins-kennedy') {
    const p = skeleton.patientSkeleton.limbs[side], e = skeleton.limbs[-side];
    const arm = v3.add(e.elbow.slice(12,15),v3.scale(e.shoulder.slice(4,7),.061));
    const forearm = v3.add(p.elbow.slice(12,15),v3.scale(p.elbow.slice(4,7),-.047));
    const gap = v3.length(v3.sub(forearm, arm));
    if (gap >= .103) return;
    // The examiner's upper arm approaches the patient's forearm only
    // near the end of internal rotation. Share the indentation without
    // pushing the patient's elbow out of the original cradle.
    const normal = v3.normalize([-side, .4, .16]);
    const center = v3.sub(v3.scale(v3.add(forearm,arm),.5),v3.scale(normal,.005));
    const radius = .044*smooth(clamp((.103-gap)/.016, 0, 1));
    pad(geometry,(x,y)=>side*x<-.16 && y>.21 && y<.35,center,normal,-1,radius,.034);
    pad(patient,(x,y)=>side*x>.16 && y>.09 && y<.28,center,normal,1,radius,.034,.007);
  }
}
