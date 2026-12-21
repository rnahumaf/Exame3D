import { travel } from './inspection-limits.js';
import { clamp, m4, RAD, v3 } from './manobras-vestibulares/math.js';
import { articulations, motionRange, sides } from './exame-fisico/articulation.js';
import { ANATOMICAL_MODEL } from './exame-fisico/anatomy.js';
import { handGrip } from './exame-fisico/extremities.js';

// Keep the actual joint placement of each sampled pose, including seated
// examiners, patients on the table and the results of the arm solver.
export const bodyJoints = Object.values(articulations).filter(j=>!/\.(thumb|finger\d)$/.test(j.id));
const fields=bodyJoints.flatMap(j=>j.fields);
const coupled=new Set(ANATOMICAL_MODEL.coupledLimits.map(rule=>rule.channel));
const limitOrder=fields.slice().sort((a,b)=>Number(coupled.has(b.key))-Number(coupled.has(a.key)));
const pos=m=>m.slice(12,15);
const axis=(m,i,factor=1)=>v3.scale(m.slice(4*i,4*i+3),factor);
const dot=(a,b)=>(i,j)=>v3.dot(axis(a,i),axis(b,j));
const atan=(y,x)=>Math.atan2(y,x)/RAD;
const asin=x=>Math.asin(clamp(x,-1,1))/RAD;
const wrap=x=>x-360*Math.floor((x+180)/360);
const sideName=s=>sides[s<0?0:1];
const {rx,ry,rz,mul,point}=m4;
const spine=([f,t,a])=>mul(mul(rx(f*RAD),ry(t*RAD)),rz(a*RAD));
const ball=(s,f,a,t)=>mul(mul(rx(-f*RAD),rz(s*a*RAD)),ry(s*t*RAD));
const angles=(parent,child)=>{
  const r=dot(parent,child);
  return [atan(-r(1,2),r(2,2)),asin(r(0,2)),atan(-r(0,1),r(0,0))];
};

// Invert Rx(-flexion) Rz(side*abduction) Ry(side*rotation). At the
// vertical singularity only the combined flexion and twist are observable.
function ballAngles(parent,bone,s,group) {
  const r=dot(parent,bone), a=asin(-s*r(0,1));
  const codes=['F','A','R'].map(k=>sideName(s)+'.'+group+k);
  const within=values=>values.every((v,i)=>{
    const [lo,hi]=motionRange(codes[i],{[codes[1]]:values[1]});
    return v>=lo-1e-6 && v<=hi+1e-6;
  });
  if(Math.hypot(r(0,0),r(0,2))<1e-9) {
    const d=Math.sign(a), sum=atan(-s*d*r(2,0),s*d*r(1,0));
    const candidates=[sum,sum+360].map(total=>{
      const f=clamp(total,...motionRange(codes[0],{}));
      return [f,a,d*(total-f)];
    });
    return candidates.find(within)??candidates[0];
  }
  let f=atan(-r(2,1),r(1,1));
  if(Math.abs(f+180)<1e-6)f=180;
  const t=s*atan(r(0,2),r(0,0)), first=[f,a,t];
  const other=[wrap(f+180),180-a,wrap(t+180)];
  return group==='sh' && a>0 && !within(first) && within(other)?other:first;
}

function measure(k,pose,m,side,head) {
  const {root,pelvisFrame:pelvis=root,waistFrame:waist=root}=k;
  const examiner=k.kinematicRole==='examiner';
  const values={'pelvis.turn':!examiner && m.posture==='standing'?atan(-pelvis[2],pelvis[0]):0};
  const lower=angles(pelvis,waist),upper=angles(waist,root);
  const neck=angles(root,head.neck),skull=angles(head.neck,head.head);
  for(const [i,key] of ['flex','turn','tilt'].entries()) {
    values['lumbar.'+key]=lower[i];
    values['thoracic.'+key]=upper[i];
    values['neck.'+key]=neck[i]+skull[i];
  }
  for(const s of [-1,1]) {
    const l=k.limbs[s], {hip,knee,ankle,shoulder,elbow,wrist}=l;
    const arm=dot(shoulder,elbow),hand=dot(elbow,wrist),leg=dot(hip,knee),foot=dot(knee,ankle);
    const [shF,shA,twist]=ballAngles(l.plane??root,shoulder,s,'sh');
    const shR=!examiner && side===s && m.shoulderRotationOrigin ? wrap(twist-m.shoulderRotationOrigin) : twist;
    const [hF,hA,hR]=ballAngles(pelvis,hip,s,'h');
    const {toe,head:base}=l.footRays[0];
    // The examiner's forearm roll is part of the solved wrist transform.
    const roll=examiner?atan(hand(0,2),hand(2,2)):atan(arm(0,2),arm(0,0));
    const prefix=sideName(s)+'.';
    const body={
      shF,shA,shR,hF,hA,hR,
      elbow:atan(-arm(2,1),arm(1,1)),pron:wrap(90+s*roll),
      wFlex:examiner?asin(hand(1,2)):atan(hand(1,2),hand(2,2)),
      wDev:examiner?-s*atan(hand(1,0),hand(1,1)):s*atan(hand(0,1),hand(0,0)),
      grip:100*(handGrip(l,pose,m,side===s || m.bilateral || m.bothArms)??0),
      knee:atan(leg(2,1),leg(1,1)),tibR:s*atan(leg(0,2),leg(0,0)),
      aF:atan(foot(2,1),foot(1,1)),hallux:atan(toe[1]-base[1],toe[2]-base[2])-atan(.004,.04),
    };
    for(const [key,v] of Object.entries(body))values[prefix+key]=v;
  }
  for(const key in values)values[key]=Math.round(values[key]*1e9)/1e9;
  return values;
}

// Replace only a joint's local rotation and carry the same rigid transform
// to all descendants. Offsets and residual rotations from IK stay intact.
function shift(parent,pivot,from,to) {
  const basis=mul(parent,from);
  const transpose=[basis[0],basis[4],basis[8],0,basis[1],basis[5],basis[9],0,basis[2],basis[6],basis[10],0,0,0,0,1];
  const rotation=mul(mul(parent,to),transpose);
  rotation.splice(12,3,...v3.sub(pivot,m4.direction(rotation,pivot)));
  return rotation;
}

export function inspectionMotion(k,pose,m,side,head,edits={},free=new Set(),initial) {
  const source=initial??measure(k,pose,m,side,head), values={...source};
  // A later wrist or knee adjustment can reopen an axis edited earlier.
  // Evaluate coupled limits against the whole request, in either edit order.
  for(const {code} of fields)if(Number.isFinite(edits[code]))values[code]=edits[code];
  // The interactive studio passes null and checks the actual surface along the path.
  if(free)for(const {code} of limitOrder)if(changed(code))values[code]=clamp(values[code],...travel(motionRange(code,values),free.has(code)));
  const ranges=Object.fromEntries(fields.map(f=>[f.code,motionRange(f.code,values)]));
  const {root,pelvisFrame:pelvis=root,waistFrame:waist=root}=k;
  const examiner=k.kinematicRole==='examiner';
  const axes={}, limbs={...k.limbs};
  function changed(key) {return source[key]!==values[key];}
  const adjust=(carry,parent,pivot,orient)=>{
    const a=orient(source),b=orient(values);
    if(a.every((v,i)=>v===b[i]))return carry;
    return mul(carry,shift(parent,pivot,a,b));
  };
  const move=(carry,frame)=>carry===identity?frame:mul(carry,frame);
  const identity=m4.identity();
  const sp=(v,id)=>['flex','turn','tilt'].map(key=>v[id+'.'+key]);
  const hipTurn=adjust(identity,pelvis,pos(pelvis),v=>ry(v['pelvis.turn']*RAD));
  const lower=adjust(hipTurn,pelvis,point(pelvis,[0,.075,0]),v=>spine(sp(v,'lumbar')));
  const upper=adjust(lower,waist,point(waist,[0,.255,0]),v=>spine(sp(v,'thoracic')));
  const result={...k,root:move(upper,root),pelvisFrame:move(hipTurn,pelvis),waistFrame:move(lower,waist),limbs};
  const neck=(parent,child,factor)=>{
    const base=angles(parent,child);
    return v=>spine(base.map((angle,i)=>angle+factor*(sp(v,'neck')[i]-sp(source,'neck')[i])));
  };
  const nod=adjust(upper,root,pos(head.neck),neck(root,head.neck,.32));
  const look=adjust(nod,head.neck,pos(head.head),neck(head.neck,head.head,.68));
  const cranial={...head,neck:move(nod,head.neck),head:move(look,head.head)};
  for(const eye of ['eye.L','eye.R'])cranial[eye]=move(look,head[eye]);
  axes.pelvis=[axis(result.pelvisFrame,1)];
  for(const [key,parent,bone] of [['lumbar',result.pelvisFrame,result.waistFrame],
    ['thoracic',result.waistFrame,result.root],['neck',result.root,cranial.neck]]) {
    axes[key]=[axis(parent,0),axis(mul(parent,rx(angles(parent,bone)[0]*RAD)),1),axis(bone,2)];
  }
  for(const s of [-1,1]) {
    const l=k.limbs[s], prefix=sideName(s)+'.', base=l.plane??root;
    const attach=(name,...dirs)=>{axes[prefix+name]=dirs;};
    const arm=adjust(upper,base,pos(l.shoulder),v=>ball(s,v[prefix+'shF'],v[prefix+'shA'],v[prefix+'shR']));
    const fore=adjust(arm,l.shoulder,pos(l.elbow),v=>rx(-v[prefix+'elbow']*RAD));
    const roll=adjust(fore,l.elbow,pos(l.elbow),v=>ry(s*v[prefix+'pron']*RAD));
    const wristBase=examiner?mul(l.elbow,ry(s*(source[prefix+'pron']-90)*RAD)):l.elbow;
    const hand=adjust(roll,wristBase,pos(l.wrist),v=>mul(rx(-v[prefix+'wFlex']*RAD),rz(-s*v[prefix+'wDev']*RAD)));
    const thigh=adjust(hipTurn,pelvis,pos(l.hip),v=>ball(s,v[prefix+'hF'],v[prefix+'hA'],v[prefix+'hR']));
    const shin=adjust(thigh,l.hip,pos(l.knee),v=>mul(rx(v[prefix+'knee']*RAD),ry(s*v[prefix+'tibR']*RAD)));
    const foot=adjust(shin,l.knee,pos(l.ankle),v=>rx(v[prefix+'aF']*RAD));
    const limb=limbs[s]={...l,
      shoulder:move(arm,l.shoulder),elbow:move(examiner?fore:roll,l.elbow),wrist:move(hand,l.wrist),
      hip:move(thigh,l.hip),knee:move(shin,l.knee),ankle:move(foot,l.ankle)};
    if(l.plane)limb.plane=move(upper,l.plane);
    if(!examiner && changed(prefix+'pron'))limb.pron=values[prefix+'pron']-90;
    if(l.angles) {
      limb.angles={...l.angles};
      for(const key in limb.angles)if(changed(prefix+key))limb.angles[key]=values[prefix+key];
      if(!examiner && side===s && m.shoulderRotationOrigin && changed(prefix+'shR'))limb.angles.shR+=m.shoulderRotationOrigin;
    }
    if(hand!==identity) {
      limb.thumb={...l.thumb};
      if(l.thumb.flexionAxis)limb.thumb.flexionAxis=m4.direction(hand,l.thumb.flexionAxis);
      for(const key of ['saddle','base','knuckle','tip'])limb.thumb[key]=point(hand,l.thumb[key]);
      for(const key of ['metacarpal','cmc','mcp'])limb.thumb[key]=mul(hand,l.thumb[key]);
    }
    if(changed(prefix+'grip')) {
      limb.grip=values[prefix+'grip']/100;
      limb.curl=limb.digits=undefined;
    }
    if(foot!==identity || changed(prefix+'hallux')) {
      limb.footRays=l.footRays.map((ray,i)=>{
        const a=(source[prefix+'hallux']-values[prefix+'hallux'])*RAD;
        const toe=i?ray.toe:v3.add(ray.head,m4.direction(rx(a),v3.sub(ray.toe,ray.head)));
        return {...ray,toe,baseWorld:point(limb.ankle,ray.base),headWorld:point(limb.ankle,ray.head),toeWorld:point(limb.ankle,toe)};
      });
    }
    const plane=move(upper,base);
    attach('shoulder',axis(plane,0,-1),axis(limb.shoulder,1,s),axis(mul(plane,rx(-values[prefix+'shF']*RAD)),2,s));
    attach('elbow',axis(limb.shoulder,0,-1),axis(limb.elbow,1,s));
    attach('wrist',axis(move(roll,wristBase),0,-1),axis(limb.wrist,2,-s));
    attach('hand',axis(limb.wrist,0,-1));
    attach('hip',axis(result.pelvisFrame,0,-1),axis(limb.hip,1,s),
      axis(mul(result.pelvisFrame,rx(-values[prefix+'hF']*RAD)),2,s));
    attach('knee',axis(limb.hip,0),axis(limb.knee,1,s));
    attach('ankle',axis(limb.knee,0));
    attach('hallux',axis(limb.ankle,0,-1));
  }
  const moved=fields.some(f=>changed(f.code));
  return {skeleton:moved?result:k,cranial:moved?cranial:head,values,ranges,axes,moved,headMotion:look};
}
