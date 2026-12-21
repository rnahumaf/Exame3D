import { RAD, chain, m4, v3 } from '../manobras-vestibulares/math.js';
import { fingerTip } from './anatomy.js';
import { palmOutline, thumbPath, thumbMotion } from './extremities.js';
import { bodyFrames } from './surface.js';
import { kinematics, handGrip, thumbFrames } from './rig.js';
import { validatePose, validateSkeleton, PoseValidationError } from './pose.js';
import { HEAD_BIND } from './head.js';
import { segmentDistance } from './geometry.js';
import { limbInput, setChannel, sides, verifyAngles } from './articulation.js';

const { translation, rx, ry, rz, mul, point } = m4;
const pos = frame => frame.slice(12,15);
const axis = (frame,n,sign=1) => v3.scale(frame.slice(4*n,4*n+3),sign);
const maneuver = {id:'studio',joint:'Ombro',posture:'standing',bothArms:true};
const pivot = (frame,p,bend) => chain(frame,translation(...p),bend,translation(...v3.scale(p,-1)));
const spine = (v,id,share=[1,1,1]) => chain(
  rx(v[id+'.flex']*share[0]*RAD),ry(v[id+'.turn']*share[1]*RAD),rz(v[id+'.tilt']*share[2]*RAD));

// The shoulder plane is a pose setup in the rig, independent of the
// three controls acting in that plane. The default is the frontal plane.
export function articulate(values,posture='standing',planes={}) {
  verifyAngles(values);
  const input = sides.map(s=>validatePose({...limbInput(values,s),shP:planes[s] ?? 0}));
  const skeleton = kinematics(input[0],maneuver,-1,input[1]);
  const origin = pos(skeleton.root);
  const roll={standing:0,supine:0,lateral:90,prone:180};
  if (!Object.hasOwn(roll,posture)) throw Error('Postura desconhecida.');
  const base=posture==='standing'?skeleton.root:chain(skeleton.root,rx(-Math.PI/2),ry(roll[posture]*RAD));
  const pelvis = mul(base,ry(values['pelvis.turn']*RAD));
  const waist = pivot(pelvis,[0,.075,0],spine(values,'lumbar'));
  const root = pivot(waist,[0,.255,0],spine(values,'thoracic'));
  const upper = mul(root,translation(...v3.scale(origin,-1)));
  const lower = mul(pelvis,translation(...v3.scale(origin,-1)));
  Object.assign(skeleton,{root,waistFrame:waist,pelvisFrame:pelvis});
  for (const [n,side] of sides.entries()) {
    const sign = n ? 1 : -1, limb = skeleton.limbs[sign], angles=input[n];
    for (const name of ['plane','shoulder','elbow','wrist']) limb[name] = mul(upper,limb[name]);
    for (const name of ['hip','knee','ankle']) limb[name] = mul(lower,limb[name]);
    limb.thumb = thumbFrames(limb.wrist,sign,angles.thumb,angles.grip,{
      lift:values[side+'.thumbLift'], fold:values[side+'.thumbFold'],
    });
    limb.freeArm = true;
    limb.grip = handGrip(limb,angles,maneuver,true);
    limb.cup = angles.grip;
    limb.digits = Array.from({length:4},(_,i)=>[0,1,2].map(j=>values[side+'.f'+i+j]));
  }
  validateSkeleton(skeleton);
  const neck = chain(root,translation(...HEAD_BIND.neck),spine(values,'neck',[.32,.4,.4]));
  const head = chain(neck,translation(...v3.sub(HEAD_BIND.head,HEAD_BIND.neck)),spine(values,'neck',[.68,.6,.6]));
  const cranial = {neck,head};
  for (const key of ['eye.L','eye.R']) cranial[key] = mul(head,translation(...v3.sub(HEAD_BIND[key],HEAD_BIND.head)));
  return [skeleton,input[0],{...maneuver,posture,joint:''},-1,cranial];
}

// Use the post-glide frames from the actual skin, including scapular motion.
// Rotation axes are measured before applying the corresponding Euler channel.
export function landmarks(args) {
  const [{root,waistFrame,pelvisFrame,limbs}] = args;
  const frames = bodyFrames(...args);
  const nodes = [], paths = [], detailPaths = [], byId = {};
  function mark(id,p,axes,extra={}) {
    byId[id]=p;
    nodes.push({id,p,axes,...extra});
    return id;
  }
  const triad = frame => [axis(frame,0),axis(frame,1),axis(frame,2)];
  mark('pelvis',pos(pelvisFrame),[axis(pelvisFrame,1)]);
  mark('lumbar',point(pelvisFrame,[0,.075,0]),triad(pelvisFrame));
  mark('thoracic',point(waistFrame,[0,.255,0]),triad(waistFrame));
  mark('neck',pos(frames.neck),triad(root));
  paths.push(['pelvis','lumbar','thoracic','neck']);
  paths.push(['neck',point(frames.head,[0,.049,0])]);
  for (const [i,name] of sides.entries()) {
    const s = i ? 1 : -1, suffix = i ? '.L' : '.R', limb=limbs[s];
    const get=key=>frames[key+suffix];
    const add=(id,p,axes,extra)=>mark(name+'.'+id,p,axes,extra);
    const shoulder=get('shoulder'), elbow=get('elbow'), wrist=get('wrist');
    const hip=get('hip'), knee=get('knee'), ankle=get('ankle');
    const {shF,hF} = limb.angles;
    const arm = add('shoulder',pos(shoulder),[axis(limb.plane,0,-1),axis(shoulder,1,s),axis(mul(limb.plane,rx(-shF*RAD)),2,s)]);
    const bend = add('elbow',pos(elbow),[axis(shoulder,0,-1),axis(elbow,1,s)]);
    const carpus = add('wrist',pos(wrist),[axis(elbow,0,-1),axis(wrist,2,-s)]);
    const palm = add('hand',point(wrist,[0,-.075,0]),[axis(wrist,0,-1)]);
    const axes=limb.thumb.axes??thumbMotion(limb.thumb,limb.wrist,s).axes;
    const [thumbBase,base,knuckle,tip]=thumbPath(limb.thumb,get('thumbMeta'));
    const thumb = add('thumb',thumbBase,[axis(wrist,1,s),axes.mcp,axes.ip],
      {fine:true,pivots:[thumbBase,base,knuckle]});
    paths.push(['neck',arm,bend,carpus,palm]);
    for (let f=0; f<4; f++) {
      const joints = [0,1,2].map(j=>get('finger'+f+'_'+j));
      const digit = add('finger'+f,pos(joints[0]),joints.map(m=>axis(m,0,-1)),{fine:true,
        pivots:joints.map(pos)});
      detailPaths.push(paths.length);
      paths.push([digit,pos(joints[1]),pos(joints[2]),fingerTip(joints[2],f)]);
    }
    detailPaths.push(paths.length);
    paths.push([thumb,base,knuckle,tip]);
    detailPaths.push(paths.length);
    paths.push(palmOutline(wrist,s,[0,1,2,3].map(i=>byId[name+'.finger'+i])));
    const thigh = add('hip',pos(hip),[axis(pelvisFrame,0,-1),axis(hip,1,s),axis(mul(pelvisFrame,rx(-hF*RAD)),2,s)]);
    const shin = add('knee',pos(knee),[axis(hip,0),axis(knee,1,s)]);
    const foot = add('ankle',pos(ankle),[axis(knee,0)]);
    const toe = add('hallux',pos(get('toe0')),[axis(ankle,0,-1)]);
    paths.push(['pelvis',thigh,shin,foot,toe,point(get('toe0'),[0,0,.035])]);
  }
  return {nodes,detailPaths,paths:paths.map(path=>path.map(v=>typeof v==='string'?byId[v]:v))};
}

function collides(args) {
  const frames = bodyFrames(...args);
  const capsules = [];
  const at = (key,...p) => point(frames[key],p);
  const torso = [
    [at('pelvis',0,.03,0),at('waist',0,.20,0),.102],
    [at('root',0,.23,0),at('root',0,.426,0),.114],
    [at('head',0,-.01,.02),at('head',0,.075,.02),.083],
  ];
  for (const suffix of ['.L','.R']) {
    const end = name=>pos(frames[name+suffix]);
    const upper = end('shoulder'), elbow = end('elbow'), wrist = end('wrist');
    const palm = at('wrist'+suffix,0,-.105,.004);
    const hip = end('hip'), knee = end('knee'), ankle = end('ankle');
    const toe = at('ankle'+suffix,0,-.035,.158);
    const arm = [[upper,elbow,.037],[elbow,wrist,.03],[wrist,palm,.031]];
    const leg = [[hip,knee,.055],[knee,ankle,.041],[ankle,toe,.035]];
    for (const [a,b,r] of arm) for (const [u,v,w] of torso) {
      if (segmentDistance(a,b,u,v)<r+w) return true;
    }
    for (const [a,b,r] of leg) for (const [u,v,w] of torso.slice(1)) {
      if (segmentDistance(a,b,u,v)<r+w) return true;
    }
    capsules.push(arm,leg);
  }
  for (const [i,part] of capsules.entries()) for (let j=0; j<i; j++) {
    for (const [a,b,r] of part) for (const [u,v,w] of capsules[j]) {
      if (segmentDistance(a,b,u,v)<r+w) return true;
    }
  }
  return false;
}

function blockedPosition(values) {
  try { return collides(articulate(values)); }
  catch (error) {
    if (error instanceof PoseValidationError && error.details?.gap < 0) return true;
    throw error;
  }
}

// Sweep the complete path, including jumps from a keyboard or numeric edit.
// Stop at first contact instead of allowing a limb to tunnel past a barrier.
export function editMotion(current,code,requested,overrides={}) {
  verifyAngles(current,overrides);
  const goal = setChannel(current,code,requested,overrides)[code];
  const delta = goal-current[code], count = Math.max(1,Math.ceil(Math.abs(delta)/4));
  let values = current;
  for (let i=1; i<=count; i++) {
    const next = setChannel(current,code,i===count?goal:current[code]+delta*i/count,overrides);
    if (blockedPosition(next)) {
      let safe = values[code], blocked = next[code];
      for (let n=0; n<5; n++) {
        const middle = (safe+blocked)/2;
        const attempt = setChannel(current,code,middle,overrides);
        if (blockedPosition(attempt)) blocked=middle;
        else { safe=middle; values=attempt; }
      }
      return {values,reason:'Contato entre segmentos'};
    }
    values = next;
  }
  return {values,reason:goal===requested?'':'Limite da articulação'};
}
