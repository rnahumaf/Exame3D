import { chain, clamp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';

const ramp = (a,b,x) => smooth(clamp((x-a)/(b-a),0,1));
const bell = t => Math.exp(-t*t);

// hm08 bind coordinates in metres. Keep the correction on the same patches
// of skin even when the hand passes close to the neck or the trunk bends.
function shoulderRegion({bones,positions},arm,side) {
  const id = name => bones.findIndex(b=>b.name===name+(side<0?'.R':'.L'));
  const swing = id('upperArmSwing'), cap = id('shoulderCap');
  const shaft = [0,1,2,3].map(i=>id('twist'+i)).concat(id('shoulder'));
  const vertices = [];
  for (let i=0; i<arm.length; i++) {
    const x = side*positions[3*i], y = positions[3*i+1];
    const weight = ramp(.231,.278,y)*ramp(.032,.068,x)*ramp(.631,.585,y);
    if (!weight) continue;

    // Slide the cap towards the neck, lift the trapezius and keep some
    // width in the axillary fold as the inside of the arm opens out.
    const crown = ramp(.045,.251,x)*ramp(.352,.53,y)*ramp(.615,.569,y);
    const trap = ramp(.056,.155,x)*ramp(.27,.157,x)*ramp(.43,.554,y)*ramp(.615,.569,y);
    const fold = ramp(.074,.17,x)*ramp(.23,.16,x)*ramp(.302,.421,y)*ramp(.517,.428,y);
    vertices.push({
      i, weight,
      anterior:ramp(.11,.248,x)*ramp(.30,.45,y)*ramp(.561,.504,y)*ramp(.01,.049,positions[3*i+2]),
      inward:.032*crown+.013*trap-.013*fold, up:.031*crown+.016*trap,
      roll:ramp(.546,.438,y)*ramp(.20,.91,arm[i]), pad:ramp(.15,.88,arm[i]),
    });
  }
  return {side,cap,swing,shaft,vertices};
}

// The axilla spans two moving centres. Blend their transported points here:
// a rigid blended rotation swings the lateral chest out in a large arc.
function transport(point,transforms,{positions,joints,weights},i) {
  const x = positions[3*i], y = positions[3*i+1], z = positions[3*i+2];
  point.fill(0);
  for (let j=4*i; j<4*i+4 && weights[j]; j++) {
    const m = transforms[joints[j]], w = weights[j]/255;
    for (let k=0;k<3;k++) point[k]+=w*(m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k]);
  }
}

// Roll about the posed humerus, keeping each cross section at its own
// station. Ease into the elbow frame and retain the existing elbow fold.
function rollArm(point,vertex,{socket,direction,armTwist}) {
  const delta = v3.sub(point,socket), t = v3.dot(delta,direction);
  if (t<=.008) return;
  const travel = clamp((t-.008)/.246,0,1);
  const roll = -armTwist*(.75*travel+.25*smooth(travel))*vertex.roll;
  const radial = v3.sub(delta,v3.scale(direction,t));
  const tangent = v3.cross(direction,radial);
  // Allow the muscles to change section without carrying the eccentric
  // bind profile around the arm as a spiral bulge.
  const pad = ramp(.008,.075,t)*ramp(.254,.173,t)*vertex.pad;
  const radius = .046-.006*ramp(.022,.115,t)+.002*ramp(.112,.16,t)-.005*ramp(.168,.246,t);
  const spread = 1+.84*pad*(radius/Math.max(.018,v3.length(radial))-1);
  const c = spread*Math.cos(roll)-1, s = spread*Math.sin(roll);
  for (let k=0;k<3;k++) point[k]+=c*radial[k]+s*tangent[k];
}

// Shallow relief on the posterior scapular ridge and anterior fold.
// Measure from the moving socket in thoracic axes, independent of the view.
function relief(out,up,depth) {
  const fold = bell((up+.006)/.085)*bell((out-.18*up-.008)/.024);
  if (depth<0) {
    const crest = up-.45*out;
    const reach = ramp(-.151,-.071,out)*ramp(.062,.001,out);
    const back = reach*(.010*bell((crest+.014)/.032)-.005*bell((crest+.056)/.032));
    return ramp(-.016,-.067,depth)*(.005*fold-back);
  }
  const hollow = bell((up+.001-.66*out)/.025)*bell((out+.043)/.066);
  return ramp(.013,.066,depth)*(.006*fold-.005*hollow);
}

export function shoulderFit(model,arm) {
  const base = model.bones.findIndex(b=>b.name==='root');
  const regions = [-1,1].map(side=>shoulderRegion(model,arm,side));
  return (transforms,poses,world) => {
    const root = transforms[base], point = [0,0,0];
    const lateral = root.slice(0,3), vertical = root.slice(4,7), front = root.slice(8,11);
    for (const {side,cap,swing,shaft,vertices} of regions) {
      const pose = poses[side], {socket,rise,forward} = pose;
      const lift = ramp(.48,1.75,rise), overhead = ramp(1.16,1.98,rise);
      if (!lift) continue;

      // Transport first, then apply axial rotation once along the shaft.
      // In cross-body forward elevation, the front of the deltoid glides
      // across the chest. Keep neighbouring rings apart at the fold.
      const slide=.028*pose.frontFold*ramp(.41,.92,rise)*ramp(1.8,1.22,rise);
      const local = transforms.slice(), bone = model.bones[cap];
      for (const joint of shaft) local[joint] = transforms[swing];
      const elevation = Math.acos(clamp(1-rise,-1,1));
      local[cap] = chain(transforms[cap],m4.translation(...bone.origin),
        m4.rx(.96*forward),m4.rz(side*.31*elevation),bone.inverse);
      for (const vertex of vertices) {
        const {i,weight,inward,up} = vertex;
        transport(point,local,model,i);
        for (let k=0;k<3;k++) point[k]+=overhead*(up*vertical[k]-side*inward*lateral[k]);
        if (vertex.roll || vertex.pad) rollArm(point,vertex,pose);
        if (slide && vertex.anterior) {
          for(let k=0;k<3;k++) world[3*i+k]+=front[k]*slide*vertex.anterior;
        }
        if (overhead) {
          const d = v3.sub(point,socket);
          const offset = overhead*relief(side*v3.dot(d,lateral),v3.dot(d,vertical),v3.dot(d,front));
          for (let k=0;k<3;k++) point[k]+=offset*front[k];
        }
        for (let k=0;k<3;k++) world[3*i+k]+=lift*weight*(point[k]-world[3*i+k]);
      }
    }
  };
}
