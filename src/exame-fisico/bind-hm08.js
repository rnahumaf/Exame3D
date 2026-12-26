import { clamp, lerp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';
import { thumbFrames, THUMB, THUMB_BIND } from './extremities.js';
import { ANATOMY, FINGER, thumbSkinOrigin } from './anatomy.js';
import { fingerGuides, fitFingers } from './finger-fit.js';
import { handRelief } from './hand-relief.js';
import { shapeHead } from './appearance.js';
import { armWeights, wristFit } from './body-surface.js';
import { shoulderFit } from './shoulder-fit.js';
import { prepareMaterials } from './materials.js';
import { updateNormals } from './skinning.js';
import { subdivideCage } from './subdivision.js';

const { sub, add, dot, cross, normalize, scale, length } = v3;
const ramp = (a,b,t) => smooth(clamp((t-a)/(b-a),0,1));
const blend = (a,b,t) => a.map((v,k) => lerp(v,b[k],t));

// Interpolate the stature, depth and breadth without a tangent break at a landmark.
function profile(samples) {
  const slope = samples.map((_,i) => {
    const a = samples[Math.max(0,i-1)], b = samples[Math.min(samples.length-1,i+1)];
    return (b[1]-a[1])/(b[0]-a[0]);
  });
  return t => {
    let i = 0;
    while (i+2 < samples.length && t > samples[i+1][0]) i++;
    const [x,a] = samples[i], [y,b] = samples[i+1], u = clamp((t-x)/(y-x),0,1);
    return lerp(a,b,smooth(u)) + u*(1-u)*(y-x)*((1-u)*slope[i]-u*slope[i+1]);
  };
}
const height = profile([[-.83,-.851],[-.746,-.767],[-.311,-.412],[-.09,-.222],[.115,-.035],
  [.31,.18],[.45,.345],[.582,.499],[.683,.588],[.822,.734],[.94,.870]]);
const breadth = profile([[-.83,1.06],[-.75,1],[-.31,1],[-.08,.89],[.02,.872],[.115,.93],
  [.21,.948],[.38,1.026],[.49,1],[.63,.98],[.70,.995],[.82,1.07],[.94,1.10]]);
const depth = profile([[-.83,.019],[-.75,.019],[-.31,.03],[-.09,.037],[.05,.045],[.24,.036],
  [.51,.033],[.66,.036],[.73,.057],[.82,.064],[.94,.066]]);
const legAxis = profile([[-.83,.199],[-.746,.1964],[-.311,.1525],[.115,.1098]]);
function trunk([x,y,z]) {
  const width = breadth(y);
  const leg = ramp(.08,-.20,y);
  const ankle = ramp(-.65,-.76,y);
  const heel = ramp(-.74,-.82,y);
  const xx = x*width + leg*(.093 - legAxis(y)*width);
  const yy = height(y) - .025*ramp(.45,.638,y)*ramp(.70,.63,y)*ramp(.047,.166,x);
  const zz = (z-depth(y))*(1-.07*ramp(.672,.804,y)-.075*ankle);
  return [xx,yy+.008*heel,zz];
}

function frame(a,b,right) {
  const up = normalize(sub(a,b)), front = normalize(cross(right,up));
  const lateral = cross(up,front);
  return {up,front,lateral, local(p) {
    const d = sub(p,a);
    return [dot(d,lateral),dot(d,up),dot(d,front)];
  }};
}

// Keep the original HM08 nail and pulp rigid. The palm unroll is
// appropriate at the thenar pad but would shear the terminal phalanx.
// The IP landmark lies on the dorsal ridge, not on the centre line.
function nativeThumb(landmarks) {
  const joint=landmarks['l-finger-1-3'],end=landmarks['l-finger-1-4'];
  const radial=sub(landmarks['l-finger-2-1'],landmarks['l-finger-5-1']);
  const center=sub(joint,scale(frame(joint,end,radial).lateral,.006));
  const source=frame(center,end,radial);
  const rest=thumbFrames(m4.translation(ANATOMY.shoulderWidth/2,
    ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm,0),1,0);
  const nail=m4.mul(rest.mcp,m4.ry(.49));

  const start=landmarks['l-finger-1-2'];
  const shaft=frame(start,center,source.lateral);
  const near=m4.mul(rest.cmc,m4.ry(.55));
  const ratio=THUMB_BIND.proximal/length(sub(start,center));
  return (p,v,hand)=>{
    let w=0;
    for(const [f,,weight] of hand)if(!f)w+=weight;
    if (w<.001)return v;
    const [x,y,z]=source.local(p);
    const [u,d,h]=shaft.local(p);
    const base=m4.point(near,[(u+.003)*1.1,d*ratio,h*1.1]);
    const target=blend(base,m4.point(nail,[x,y-.003,z]),ramp(.015,-.003,y));
    return blend(v,target,ramp(.036,.014,y)*Math.min(1,w));
  };
}

function upperLimb(marks,guides) {
  const joint = name => marks['l-'+name];
  const shoulder = joint('shoulder'), elbow = joint('elbow'), wrist = joint('hand');
  const lateral = normalize(cross(sub(shoulder,elbow),sub(wrist,elbow)));
  const arm = frame(shoulder,elbow,lateral), fore = frame(elbow,wrist,lateral);
  const fingers = Array.from({length:5},(_,f) =>
    [1,2,3,4].map(k => joint('finger-'+(f+1)+'-'+k)));
  const radial = sub(fingers[1][0],fingers[4][0]);
  const palm = frame(wrist,blend(fingers[2][0],fingers[3][0],.5),radial);
  const end = frame(elbow,wrist,radial);
  const twist = Math.atan2(dot(end.lateral,fore.front),dot(end.lateral,fore.lateral));
  const hand = fingers.map((points,f) => {
    if (!f) return null;
    const bind = guides[f-1];
    return points.slice(0,3).map((p,k) => {
      const base = frame(p,points[k+1],radial);
      const target = frame(bind[k],bind[k+1],[1,0,0]);
      const factor = length(sub(bind[k+1],bind[k]))/length(sub(points[k+1],p));
      return v => {
        const [u,d,n] = base.local(v);
        const pad = lerp(.006, .001, ramp(.14,.20,-bind[k][1]-d*factor));
        return add(bind[k],add(scale(target.up,d*factor),add(
          scale(target.lateral,u*.83),scale(target.front,(n-pad)*.87))));
      };
    });
  });
  const armScale = .292/length(sub(elbow,shoulder)), foreScale = .245/length(sub(wrist,elbow));
  return (p, digitWeights) => {
    const [u,d,n] = arm.local(p), [r,t,h] = fore.local(p);
    const station = .5*(d*armScale + .292 + t*foreScale);
    const proximal = [.222+.91*u,.499+d*armScale,.95*n];
    const angle = twist*ramp(.008,.245,-t*foreScale);
    const lat = r*Math.cos(angle)+h*Math.sin(angle), front = h*Math.cos(angle)-r*Math.sin(angle);
    const distal = [.222+lat*.97,.207+t*foreScale,front*.965];
    const result = blend(proximal,distal,ramp(.056,-.056,station));
    // The A-pose already has a flexed elbow. Unload the flexor pad
    // before the live contact solver folds it again.
    result[2] -= .012*ramp(-.013,.041,result[2])*Math.exp(-((station/.055)**2));
    if (t > -.153) return result;
    const [a,b,c] = palm.local(p);
    // Unroll the thenar eminence and thumb together, around the wrist.
    // Moving the thumb on its own would double the skin back into the web.
    const u0 = a-.019, radius = Math.hypot(u0,c);
    const amount = ramp(-.131,-.081,b)*ramp(.006,.038,a)*ramp(.000,.043,radius);
    const roll = .71*amount;
    const thenar = u0*Math.cos(roll)+c*Math.sin(roll);
    const dorsal = c*Math.cos(roll)-u0*Math.sin(roll);
    let palmPoint = [.241+thenar*.96-.013*amount,-.038+b+.005*amount,
      dorsal-.004*ramp(-.025,-.088,b)+.011*amount];
    let weight = 0, target = [0,0,0];
    for (const [digit,k,w] of digitWeights) {
      if (!digit) continue;
      weight += w;
      target = add(target,scale(hand[digit][k](p),w));
    }
    if (weight) palmPoint = blend(palmPoint,scale(target,1/weight),Math.min(1,weight));
    return blend(result,palmPoint,ramp(-.188,-.275,t));
  };
}

function influences([x,y,z], arm, leg, fingers, toes) {
  const weights = {};
  const suffix = x < 0 ? '.R' : '.L';
  const put = (name,w) => {
    if (w > .00001) weights[name] = (weights[name] ?? 0) + w;
  };
  function chain(names, t, strength) {
    const u = clamp(t,0,1)*(names.length-1), k = Math.min(names.length-2,Math.floor(u));
    put(names[k]+suffix,strength*(1-(u-k)));
    put(names[k+1]+suffix,strength*(u-k));
  }
  if (arm) {
    const grip = fingers.reduce((a,entry) => a+entry[2],0);
    for (const [f,k,w] of fingers) {
      if (f) put('finger'+(f-1)+'_'+k+suffix,w);
      else if (k) put('thumb'+(k-1)+suffix,w);
      else {
        const radial = Math.abs(x)-ANATOMY.shoulderWidth/2;
        const start = ramp(.008,.03,radial);
        const end = ramp(.01,.045,radial);
        put('wrist'+suffix,w*(1-start)*(1-end));
        put('thumbMeta'+suffix,w*start*(1-end));
        put('thumb0'+suffix,w*end);
      }
    }
    const shaft = Math.max(0,arm-grip);
    const wrist = ramp(-.004,-.068,y);
    const elbow = ramp(.266,.148,y);
    const cap = ramp(.431,.53,y);
    put('wrist'+suffix,wrist*shaft);
    const hinge = (1-Math.abs(2*elbow-1))*.66;
    const forearm = elbow-.5*hinge;
    chain(['forearmProx','forearmMid','elbow'],ramp(.188,-.023,y),shaft*forearm*(1-wrist));
    put('elbowSurface'+suffix,hinge*shaft);
    put('shoulderCap'+suffix,shaft*cap);
    chain(['upperArmSwing','twist0','twist1','twist2','twist3','shoulder'],ramp(.402,.233,y),
      shaft*(1-cap)*(1-elbow-.5*hinge));
  }
  if (leg) {
    const foot = ramp(-.706,-.795,y);
    const knee = ramp(-.495,-.329,y);
    const hinge = .62*(1-Math.abs(2*knee-1));
    const toe = toes.reduce((a,t) => a+t[2],0);
    for (const [f,,w] of toes) put('toe'+f+suffix,w);
    const shaft = Math.max(0,leg-toe);
    put('ankle'+suffix,shaft*foot);
    put('knee'+suffix,shaft*(1-foot)*(1-knee-.5*hinge));
    put('kneeSurface'+suffix,shaft*hinge);
    chain(['hipSwing','hip'],ramp(-.084,-.28,y),shaft*(knee-.5*hinge));
  }
  const core = Math.max(0,1-arm-leg);
  // Keep lips and jaw rigid with the cranium. Only the neck below the
  // mandible takes up the split cervical rotation.
  const head = ramp(.55,.674,y + .078*ramp(.015,.080,z)), neck = ramp(.494,.594,y);
  const pelvis = ramp(.159,.012,y), back = ramp(.045,-.071,z);
  const shoulder = ramp(.035,.174,Math.abs(x))*ramp(.275,.473,y);
  put('head',core*head);
  put('neck',core*(1-head)*neck);
  put('pelvis',core*pelvis);
  const chest = core*(1-pelvis)*(1-head)*(1-neck);
  const collar = .68*shoulder*(1-back), scapula = .55*shoulder*back;
  put('clavicle'+suffix,chest*collar);
  put('scapula'+suffix,chest*scapula);
  const thoracic = ramp(.109,.342,y);
  put('waist',chest*(1-collar-scapula)*(1-thoracic));
  put('root',chest*(1-collar-scapula)*thoracic);
  return Object.entries(weights).sort((a,b) => b[1]-a[1]).slice(0,4);
}

// Alternate Jacobi buffers so the last pass always writes to the skin.
// Both buffers must contain identical values on the fixed patch boundary.
function relaxRings(world,scratch,links,end,strength,steps) {
  for(let pass=steps;pass>0;pass--) {
    const src=pass&1?scratch:world, dst=pass&1?world:scratch;
    for(let j=0,n=0;j<end;n++) {
      const i=links[j++],valence=links[j++];
      let x=0,y=0,z=0;
      // Regular quad rings dominate both the palm and the body.
      if(valence===4) {
        const a=links[j++],b=links[j++],c=links[j++],d=links[j++];
        x=src[a]+src[b]+src[c]+src[d];
        y=src[a+1]+src[b+1]+src[c+1]+src[d+1];
        z=src[a+2]+src[b+2]+src[c+2]+src[d+2];
      } else for(let k=0;k<valence;k++) {
        const v=links[j++];
        x+=src[v];y+=src[v+1];z+=src[v+2];
      }
      const w=strength[n];
      dst[i]=lerp(src[i],x/valence,w);
      dst[i+1]=lerp(src[i+1],y/valence,w);
      dst[i+2]=lerp(src[i+2],z/valence,w);
    }
  }
}

// Redistribute skin over moving joints along the original four-sided rings.
// Dampen the high-curvature creases without diffusing over lips or fingernails.
function buildRelaxation(positions, quads, weights) {
  const rings = Array.from(weights, () => []);
  for (let i=0; i<quads.length; i++) rings[quads[i]].push(3*quads[(i&~3) + ((i+1)&3)]);
  const links = [], strength = [];
  for (let i=0; i<weights.length; i++) {
    if (weights[i]<.001) continue;
    links.push(3*i, rings[i].length, ...rings[i]);
    strength.push(weights[i]);
  }
  const adjacency = Uint32Array.from(links), scratch = new Float32Array(positions.length);
  const coefficients=Float32Array.from(strength);
  return (world, steps) => {
    scratch.set(world);
    relaxRings(world,scratch,adjacency,adjacency.length,coefficients,steps);
  };
}

// Refit the HM08 rings to the three visible segments around the anatomical MCP.
// The compact guides start inside the palm and end beyond the IP crease.
function thumbBinding({positions,bones,joints,weights},s) {
  const suffix=s<0?'.R':'.L';
  const near=bones.findIndex(b=>b.name==='thumb0'+suffix);
  const far=bones.findIndex(b=>b.name==='thumb1'+suffix);
  // Keep the original nail and pulp at their distance from the tip.
  // The MCP ring lies 11 mm down the first HM08 guide after palm unroll.
  const offset=THUMB_BIND.distal-THUMB.distal;
  const skin=[];
  for(let i=0,j=0;i<positions.length;i+=3,j+=4) {
    let w=0;
    for(let k=j;k<j+4;k++)if(joints[k]===near || joints[k]===far)w+=weights[k];
    if(!w)continue;
    const p=positions.subarray(i,i+3);
    const [x,y,z]=m4.point(bones[near].inverse,p);
    const [u,v,h]=m4.point(bones[far].inverse,p);
    const t=-y-.011;
    const weight=ramp(45,220,w)*ramp(-.023,.009,t);
    if(!weight)continue;
    // Ring centres sit slightly off the compact shaft in the bind pose.
    skin.push({i,weight,shaft:weight*ramp(.006,.028,t),t,x:x-s*.002,z:z+.001,u,v:-v-offset,h,
      m:ramp(-.016,.016,t),d:ramp(THUMB.proximal-.014,THUMB.proximal+.013,t)});
  }
  function boneFrame(dir,guide) {
    const x=normalize(cross(guide.slice(8,11),dir));
    return {dir,x,z:cross(dir,x)};
  }
  return (world,thumb,start)=>{
    const first=normalize(sub(thumb.base,thumb.saddle));
    const second=normalize(sub(thumb.knuckle,thumb.base));
    const last=normalize(sub(thumb.tip,thumb.knuckle));
    const near=boneFrame(second,thumb.cmc),far=boneFrame(last,thumb.mcp);
    const ip=add(start,sub(thumb.knuckle,thumb.base));
    const side=thumb.flexionAxis ?? normalize(cross(first,second)),away=cross(side,second),rim=cross(side,first);
    // Undo just the MCP bend to carry the transverse axes back to
    // the metacarpal without rotating the skin around the thumb.
    const back=x=>add(scale(side,dot(x,side)),scale(rim,dot(x,away)));
    const meta={dir:first,x:back(near.x),z:back(near.z)};
    for(const {i,weight,shaft,t,x,z,u,v,h,m,d} of skin) {
      const gain=thumb.flexionAxis?weight:shaft;
      if(!gain)continue;
      for(let k=0;k<3;k++){
        const a=start[k]+meta.dir[k]*t+meta.x[k]*x+meta.z[k]*z;
        const b=start[k]+near.dir[k]*t+near.x[k]*x+near.z[k]*z;
        const c=ip[k]+far.dir[k]*v+far.x[k]*u+far.z[k]*h;
        world[i+k]=lerp(world[i+k],lerp(lerp(a,b,m),c,d),gain);
      }
    }
    return {first,rim};
  };
}

// Spread thumb opposition over the first metacarpal and thenar pad. The
// wrist-to-thumb blend alone can turn the proximal web back on itself.
// Restrict redistribution to the web. Preserve the distal pulp and nail.
function handFolds(model, arm, shaft) {
  const { positions:p, quads } = model;
  const rings = Array.from(arm, () => []);
  for (let i=0;i<quads.length;i++) rings[quads[i]].push(3*quads[(i&~3)+((i+1)&3)]);
  const bind={1:thumbBinding(model,1),'-1':thumbBinding(model,-1)};
  const guide=model.bones.find(b=>b.name==='thumb0.L').inverse;
  const hands = {1:[], '-1':[]}, palms = {1:[], '-1':[]};
  const webs=FINGER.rays.slice(1).map(({socket},j)=>(socket[0]+FINGER.rays[j].socket[0])/2);
  for (let j=0,i=0;j<arm.length;j++,i+=3) {
    if(!arm[j])continue;
    const x=Math.abs(p[i])-ANATOMY.shoulderWidth/2;
    const y=p[i+1]-(ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm);
    const z=p[i+2];
    const web=.68*arm[j]*ramp(.061,.089,-y)*ramp(.137,.111,-y)*ramp(-.010,.003,z)*ramp(.051,.036,x);
    if(web>.001)palms[Math.sign(p[i])].push({i,ring:rings[j],
      influence:webs.map(center=>web*ramp(.042,.018,Math.abs(center-x)))});
    const blend=arm[j]*ramp(0,.033,x)*ramp(.005,-.02,y)*ramp(-.105,-.069,y);
    if (blend<.001) continue;
    const pad=ramp(.005,.027,x)*ramp(.06,.032,x)*ramp(.006,-.027,y)*ramp(-.06,-.033,y)*ramp(-.014,.012,z);
    // Follow the web and the moving base of the thumb during opposition.
    // Smoothing the whole first ray collapses the MCP and the proximal pad.
    const crease = ramp(.026,.007,Math.hypot(x-.044,y+.064));
    const heel = .55*ramp(.033,.012,Math.hypot(x-.041,y+.034));
    const bridge=ramp(.044,.016,Math.hypot(x-.043,y+.035))*ramp(-.013,.009,z)*
      ramp(-.066,-.041,y)*ramp(.072,.048,x);
    const join=ramp(.034,.009,Math.hypot(x-.052,y+.044))*ramp(-.015,.004,z)*
      ramp(-.065,-.051,y)*ramp(.073,.058,x);
    const weight=.71*blend*(1-.52*ramp(.016,.042,x))*(1-.71*shaft[j]);
    const station=-.60*y+.17*x+.008;
    const slideWeight=ramp(.062,.046,-y)*ramp(.014,.031,station)*ramp(.063,.048,station)*
      ramp(-.006,.007,z)*ramp(.069,.058,x);
    // A folded phalanx may pass close to the web. Exclude it by bind
    // station so smoothing cannot pull it into the palm as the MCP closes.
    const webWeight=ramp(-.036,-.020,m4.point(guide,[Math.abs(p[i]),p[i+1],z])[1]);
    hands[Math.sign(p[i])].push({i,webWeight,pad,weight,crease,heel,bridge,join,station,slideWeight,
      fillWeight:ramp(.065,.048,-y),ring:rings[j]});
  }
  const folds=Object.fromEntries([-1,1].map(s=>[s,hands[s].filter(v=>v.crease>0 || v.heel>0)]));
  const cushion=Object.fromEntries([-1,1].map(s=>[s,hands[s].filter(v=>v.bridge>0 || v.join>0)]));
  const tmp=new Float32Array(p.length);
  // Jacobi passes use only neighbours on the original quad cage. Reuse
  // the same per-vertex coefficient throughout each pass sequence.
  const patches=[...Object.values(hands),...Object.values(palms)];
  const weights=new Float32Array(Math.max(...patches.map(patch=>patch.length)));
  const links=new Uint32Array(Math.max(...patches.map(patch=>
    patch.reduce((size,v)=>size+2+v.ring.length,0))));
  function smoothPatch(world,patch,count,coefficient) {
    let j=0,n=0;
    for(const v of patch) {
      const w=Math.fround(coefficient(v));
      if(!w)continue;
      weights[n++]=w;
      const {i,ring}=v;
      links[j++]=i;links[j++]=ring.length;
      tmp[i]=world[i];tmp[i+1]=world[i+1];tmp[i+2]=world[i+2];
      for(const k of ring) {
        links[j++]=k;
        tmp[k]=world[k];tmp[k+1]=world[k+1];tmp[k+2]=world[k+2];
      }
    }
    relaxRings(world,tmp,links,j,weights,count);
  }
  return (world,limbs,authored,frames)=>{
    for (const s of [-1,1]) {
      // Free the shared web when one finger bends away from its neighbour.
      // Use relative shaft directions so closing them together leaves
      // the knuckles and the other hand alone.
      if(frames) {
        const suffix=s<0?'.R':'.L';
        const axes=FINGER.rays.map((_,f)=>frames['finger'+f+'_0'+suffix].slice(4,7));
        const stretch=webs.map((_,f)=>ramp(.97,.04,dot(axes[f],axes[f+1])));
        if(stretch.some(Boolean))smoothPatch(world,palms[s],54,({influence:w})=>
          Math.max(w[0]*stretch[0],w[1]*stretch[1],w[2]*stretch[2]));
      }
      const limb=limbs[s];
      // Editing a single finger in the inspector also produces a digits array.
      // Keep the original palm treatment when that hand had no authored grip.
      const {wrist,thumb}=limb;
      // A tucked thumb rolls the web under the index even when the
      // protocol uses a single grip amount instead of per-digit angles.
      const across=s*dot(sub(thumb.tip,wrist.slice(12,15)),wrist.slice(0,3));
      const tucked=ramp(.034,.011,across);
      const strength=authored[s].digits || authored[s].curl ? 1 : tucked;
      if(!strength)continue;
      const reach=sub(thumb.mcp.slice(12,15),thumb.cmc.slice(12,15));
      const lift=ramp(.004,.032,dot(reach,wrist.slice(8,11)));
      const padShift=m4.direction(wrist,[s*.009,-.001,.009]);
      for (const {i,pad} of hands[s]) for(let k=0;k<3;k++)world[i+k]+=padShift[k]*pad*lift*strength;
      smoothPatch(world,hands[s],5,v=>v.weight*strength);
      smoothPatch(world,folds[s],Math.round(37+146*tucked),
        v=>v.weight*strength*Math.max(v.crease,v.heel*lift));
      // Replace volume lost to relaxation perpendicular to the proximal
      // phalanx. The radial falloff keeps the web continuous. Neither the
      // nail nor the distal contact pad is part of this correction.
      const axis=normalize(sub(thumb.knuckle,thumb.base));
      const guide=frames?.['thumbMeta'+(s<0?'.R':'.L')] ?? thumb.metacarpal;
      const start=add(thumb.base,sub(guide.slice(12,15),thumb.metacarpal.slice(12,15)));
      // Spread the thenar pad from the carpus along the mobile first
      // metacarpal. Use the local radial-palmar diagonal and a broad
      // shear towards the wrist to avoid a separate lump at the MCP.
      const origin=add(wrist.slice(12,15),sub(start,thumb.base));
      const radial=m4.direction(wrist,[s,0,0]);
      const proximal=wrist.slice(4,7),palmar=wrist.slice(8,11);
      const metacarpal=sub(start,origin);
      const span=ramp(.024,.045,dot(metacarpal,radial))*strength*ramp(.008,.019,dot(metacarpal,palmar));
      for(const {i} of hands[s]) {
        const x=world[i]-start[0], y=world[i+1]-start[1], z=world[i+2]-start[2];
        const along=x*axis[0]+y*axis[1]+z*axis[2];
        if(along<=-.005 || along>=.031)continue;
        const a=x-along*axis[0], b=y-along*axis[1], c=z-along*axis[2];
        const gain=.32*strength*ramp(-.005,.011,along)*ramp(.031,.014,along)*ramp(.023,.007,Math.hypot(a,b,c));
        world[i]+=a*gain;
        world[i+1]+=b*gain;
        world[i+2]+=c*gain;
      }
      // Even when no metacarpal correction is active, the IP and pulp
      // must follow the anatomical hinge instead of the old GLB guide.
      if(!thumb.flexionAxis)bind[s](world,thumb,start);
      if(!span)continue;
      smoothPatch(world,cushion[s],28,v=>.62*span*v.bridge);
      smoothPatch(world,cushion[s],16,v=>.7*span*v.join);
      // Coordinates along (t), across (q) and above (h) the thenar
      // cushion, tilted 26 degrees to the palm. All lengths in metres.
      for(const {i,station,slideWeight,fillWeight} of hands[s]) {
        const dx=world[i]-origin[0],dy=world[i+1]-origin[1],dz=world[i+2]-origin[2];
        const u=dx*radial[0]+dy*radial[1]+dz*radial[2];
        const v=-(dx*proximal[0]+dy*proximal[1]+dz*proximal[2]);
        const w=dx*palmar[0]+dy*palmar[1]+dz*palmar[2];
        const a=(u+w)*Math.SQRT1_2, q=(u-w)*Math.SQRT1_2;
        const t=v*.9+a*.436, h=a*.9-v*.436;
        // Keep the original edge loops ordered when the thumb folds back.
        const support=span*ramp(-.009,.015,h)*ramp(.034,.017,Math.abs(q-.012));
        const slide=.60*clamp(station-t,-.012,.008)*support*slideWeight;
        const along=t+slide;
        const height=.023+.12*along+4.3*along*along-18*(q-.012)**2;
        const fill=support*ramp(.003,.021,along)*ramp(.066,.047,along)*
          fillWeight*Math.max(0,height-h)*.83;
        const pad=span*ramp(.002,.021,u)*ramp(.047,.025,u)*ramp(.001,.025,w)*
          ramp(.005,.034,v)*ramp(.073,.044,v);
        for(let k=0;k<3;k++)world[i+k]+=(proximal[k]*.436+(radial[k]+palmar[k])*.6364)*fill+
          palmar[k]*.0064*pad+(-proximal[k]*.9+(radial[k]+palmar[k])*.3083)*slide;
      }
      smoothPatch(world,cushion[s],8,v=>.75*span*Math.max(v.join,v.bridge));
      if(thumb.flexionAxis) {
        const {first,rim}=bind[s](world,thumb,start);
        // Fill the palm and taper the outside contour from wrist to MCP
        // in the metacarpal frame, independent of the moving phalanges.
        const seam=[];
        for(const v of hands[s]) {
          const {i}=v;
          const d=sub(world.subarray(i,i+3),start);
          const t=dot(d,first),h=dot(d,rim),q=s*dot(d,thumb.flexionAxis);
          const along=v.webWeight*ramp(-.047,-.021,t)*ramp(.024,.002,t);
          const contour=along*ramp(-.010,.002,h)*ramp(.019,.007,q);
          const web=along*ramp(-.042,-.016,h)*ramp(.028,.014,q);
          const lift=contour*Math.max(0,.016-.19*t-12*q*q-h)*.72;
          const pad=web*ramp(.005,-.009,h)*ramp(.021,.009,Math.abs(q))*.006;
          const side=along*ramp(.005,-.003,q)*ramp(-.023,-.009,h)*ramp(.032,.019,h);
          const fill=side*Math.max(0,.014-.31*t+q-8*h*h);
          for(let k=0;k<3;k++)world[i+k]+=(lift-pad)*rim[k]-s*fill*thumb.flexionAxis[k];
          if(web>0)seam.push({...v,weight:web});
        }
        smoothPatch(world,seam,14,v=>v.weight*.69);
      }
    }
  };
}

function baseMesh(buffer) {
  const header = new DataView(buffer), bytes = header.getUint32(12,true);
  if (header.getUint32(0,true) !== 0x46546c67 || header.getUint32(8,true) !== buffer.byteLength) {
    throw Error('Base corporal incompleta.');
  }
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,bytes)));
  const {attributes,extras} = gltf.meshes[0].primitives[0];
  function read(index) {
    const a = gltf.accessors[index], view = gltf.bufferViews[a.bufferView];
    const ArrayType = a.componentType === 5123 ? Uint16Array : Float32Array;
    return new ArrayType(buffer,28+bytes+(view.byteOffset || 0),view.byteLength/ArrayType.BYTES_PER_ELEMENT);
  }
  const points = read(attributes.POSITION);
  const surface = subdivideCage(points.length/3,read(extras.quads));
  const regions = Object.fromEntries(Object.entries(extras.regions).map(([k,i]) => [k,surface.refine(read(i))]));
  return { ...surface, points:surface.refine(points,3), regions, landmarks:extras.landmarks };
}

export function bindBody(buffer,{bones,names,palette}) {
  const {indices,quads,size,points,regions,landmarks} = baseMesh(buffer);
  const armPoint = upperLimb(landmarks,fingerGuides(bones));
  const fitThumb = nativeThumb(landmarks);
  // The compact GLB has two thumb bones. Add the missing first ray
  // only to the full bind. Never mutate the source or its accessories.
  bones=bones.slice();
  for(const s of [-1,1]) {
    const suffix=s<0?'.R':'.L';
    const wrist=bones.find(b=>b.name==='wrist'+suffix);
    const inverse=m4.mul(m4.translation(...scale(thumbSkinOrigin(s),-1)),wrist.inverse);
    bones.push({name:'thumbMeta'+suffix,inverse});
  }
  const ids = new Map(bones.map((b,i) => [b.name,i]));
  const positions = new Float32Array(points.length), normals = new Float32Array(points.length);
  const joints = new Uint8Array(size*4), weights = new Uint8Array(size*4);
  const fingers = [], toes = [];
  // Preserve the shaft through all three relaxation passes. Blend back
  // into the web so the freed thumb still follows the thenar pad.
  const shaft=new Float32Array(size);
  const bindSmooth = new Float32Array(size), poseSmooth = new Float32Array(size);
  for (const [key,values] of Object.entries(regions)) {
    const part = /^(finger|toe)(\d)-(\d)$/.exec(key);
    if (!part) continue;
    (part[1] === 'finger' ? fingers : toes).push([Number(part[2])-1,Number(part[3])-1,values]);
  }
  const digits = (groups,i) => groups.filter(g => g[2][i] > .0001).map(([f,k,w]) => [f,k,w[i]]);
  for (let i = 0; i < size; i++) {
    const arm = Math.min(regions.arm[i],1), leg = Math.min(regions.leg[i],1);
    const hand = arm ? digits(fingers,i) : [], foot = leg ? digits(toes,i) : [];
    const p = [Math.abs(points[3*i]),points[3*i+1],points[3*i+2]];
    const core = trunk(p);
    const v = arm ? blend(core,fitThumb(p,armPoint(p,hand),hand),arm) : core;
    v[0] *= Math.sign(points[3*i]);
    positions.set(v,3*i);
    const x = Math.abs(v[0]), y = v[1];
    // Preserve the dense nail rim on the last phalanx in both passes.
    const fingersToSmooth = arm*(1-regions['finger1-3'][i]);
    const radius=x-ANATOMY.shoulderWidth/2;
    shaft[i]=ramp(.041,.060,radius)*ramp(-.069,-.082,y)*ramp(.078,.058,radius)*
      ramp(.05,.87,regions['finger1-2'][i]+regions['finger1-3'][i]+.57*regions['finger1-1'][i]);
    const web = fingersToSmooth*(1-.65*shaft[i])*ramp(-.163,-.136,y)*ramp(-.025,-.061,y);
    const shoulder = ramp(.067,.176,x)*ramp(.295,.437,y)*ramp(.591,.497,y);
    const groin = ramp(.17,.036,x)*ramp(-.23,-.132,y)*ramp(.016,-.064,y);
    const elbow = arm*ramp(.107,.035,Math.abs(.207-y));
    const handFold = fingersToSmooth*(1-.52*shaft[i])*ramp(-.058,-.127,y)*ramp(-.207,-.192,y);
    bindSmooth[i] = .59*web + .16*shoulder + .24*groin;
    const throat = ramp(.54,.59,y)*ramp(.644,.61,y)*ramp(.006,.038,v[2])*ramp(.086,.056,x);
    const popliteal = leg*ramp(.089,.027,Math.abs(.412+y))*ramp(.005,-.038,v[2]);
    const knuckle = ramp(.021,.004,Math.abs(y+.173));
    const collar = ramp(.025,.077,x)*ramp(.15,.091,x)*ramp(.439,.511,y)*ramp(.605,.539,y);
    poseSmooth[i] = .58*Math.max(shoulder,.63*collar) + .53*groin + .24*elbow + .61*throat + .48*popliteal + (.49+.22*knuckle)*handFold;
    const groups = influences(v,arm,leg,hand,foot);
    // Shape the distal forearm through the carpus without moving the axis.
    if (arm) {
      const radial=x-ANATOMY.shoulderWidth/2;
      const along=y-(ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm);
      const cuff=ramp(-.05,-.008,along)*ramp(.146,.026,along)*arm;
      const ulnar=ramp(-.01,-.024,radial)*ramp(.01,-.009,v[2]);
      const bump=ulnar*Math.exp(-(((along-.007)/.014)**2));
      const heel=ramp(.007,.032,radial)*ramp(.04,.018,along)*ramp(-.068,-.032,along)*arm;
      positions[3*i]+=Math.sign(v[0])*(cuff*(radial*.125-.002*bump)+heel*.001);
      positions[3*i+2]+=cuff*(v[2]*.055-.0017*bump)+heel*.0016;
    }
    let total = groups.reduce((sum,[,w]) => sum+w,0);
    if (!total) throw Error('Vértice sem articulação.');
    let sum = 0;
    for (const [j,[name,w]] of groups.entries()) {
      if (!ids.has(name)) throw Error('Articulação ausente ' + name);
      joints[4*i+j] = ids.get(name);
      sum += weights[4*i+j] = Math.round(255*w/total);
    }
    weights[4*i] += 255-sum;
  }
  const model = {bones,names,palette,positions,indices,quads,normals,joints,weights,
    materials:new Uint8Array(size).fill(names.indexOf('skin')), tints:new Uint8Array(4*size).fill(255),
    correctives:[], smoothing:[]};
  buildRelaxation(positions,quads,bindSmooth)(positions,14);
  fitFingers(model);
  const relax = buildRelaxation(positions,quads,poseSmooth);
  model.fitShoulders = shoulderFit(model,regions.arm);
  model.fitWrists = wristFit(model);
  const shapeHands = handFolds(model,regions.arm,shaft);
  const relief = handRelief(model);
  model.relax = (world,limbs,authored=limbs,frames) => {
    relax(world,11);
    shapeHands(world,limbs,authored,frames);
    relief(world);
  };
  model.detail = prepareMaterials(model,names,true);
  shapeHead(model,names);
  updateNormals(model);
  model.armWeights = armWeights(model);
  return model;
}
