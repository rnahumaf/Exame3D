import { travel } from './inspection-limits.js';
import { clamp, m4, RAD, v3 } from './manobras-vestibulares/math.js';
import { articulations, motionRange, sides } from './exame-fisico/articulation.js';
import { ANATOMICAL_MODEL } from './exame-fisico/anatomy.js';
import { handGrip } from './exame-fisico/extremities.js';
import { axis, jointTurn, shaftFrame, triad } from './exame-fisico/joint-frame.js';

// Keep the actual joint placement of each sampled pose, including seated
// examiners, patients on the table and the results of the arm solver.
// The 70 preset channels still validate the authored poses. Additional
// manual angles start at zero on the actual, possibly IK-solved frame.
const labels=['Flexão','Rotação','Desvio'];
export const bodyJoints = Object.values(articulations).filter(j=>!/\.(thumb|finger\d)$/.test(j.id)).map(j=>{
  const [prefix,name='']=j.id.split('.');
  const fields=['X','Y','Z'].map((axis,i)=>{
    const original=j.fields.find(f=>f.unit==='°' && f.axis===axis);
    if(original)return original;
    const key=name?name+axis:axis==='X'?'flex':'tilt';
    return {axis,code:prefix+'.'+key,key,label:labels[i],min:-180,max:180,unit:'°',local:true};
  });
  return {...j,fields,extra:j.fields.filter(f=>f.unit==='%').map(f=>({...f,axis:'F'}))};
});
const fields=bodyJoints.flatMap(j=>[...j.fields,...j.extra]);
const coupled=new Set(ANATOMICAL_MODEL.coupledLimits.map(rule=>rule.channel));
const limitOrder=fields.slice().sort((a,b)=>Number(coupled.has(b.key))-Number(coupled.has(a.key)));
const pos=m=>m.slice(12,15);
const dot=(a,b)=>(i,j)=>v3.dot(axis(a,i),axis(b,j));
const atan=(y,x)=>Math.atan2(y,x)/RAD;
const asin=x=>Math.asin(clamp(x,-1,1))/RAD;
const wrap=x=>x-360*Math.floor((x+180)/360);
const sideName=s=>sides[s<0?0:1];
const {rx,mul,point}=m4;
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

const registry=Object.fromEntries(bodyJoints.map(j=>[j.id,j]));
const normal=[1,1,1];
export const palmCenter=[0,-.026,0];

export function inspectionMotion(k,pose,m,side,head,edits={},free=new Set(),initial) {
  const source={...(initial??measure(k,pose,m,side,head))};
  for(const f of fields)if(f.local)source[f.code]=0;
  const values={...source};
  function changed(key) {return source[key]!==values[key];}
  const range=f=>f.local?[f.min,f.max]:motionRange(f.code,values);
  for(const {code} of fields)if(Number.isFinite(edits[code]))values[code]=edits[code];
  if(free)for(const f of limitOrder)if(changed(f.code))values[f.code]=clamp(values[f.code],...travel(range(f),free.has(f.code)));
  const ranges=Object.fromEntries(fields.map(f=>[f.code,range(f)]));
  const {root,pelvisFrame:pelvis=root,waistFrame:waist=root}=k;
  const examiner=k.kinematicRole==='examiner';
  const axes={}, limbs={...k.limbs};
  const identity=m4.identity();
  const move=(carry,frame)=>carry===identity?frame:mul(carry,frame);
  // Resolve signed increments on the actual outgoing segment. Transport
  // its origin, its triad and all descendants with the same rotation.
  function joint(id,carry,frame,pivot,signs=normal,share=normal) {
    const angles=registry[id].fields.map(({code},i)=>(values[code]-source[code])*signs[i]*share[i]);
    const turn=angles.some(Boolean)?mul(carry,jointTurn(frame,angles,pivot)):carry;
    axes[id]=triad(move(turn,frame),...signs);
    return turn;
  }
  const hipTurn=joint('pelvis',identity,pelvis,pos(pelvis));
  const lumbar=point(pelvis,[0,.075,0]),thoracic=point(waist,[0,.255,0]);
  const lower=joint('lumbar',hipTurn,shaftFrame(v3.sub(thoracic,lumbar),axis(pelvis,0)),lumbar);
  const chest=shaftFrame(v3.sub(pos(head.neck),thoracic),axis(waist,0));
  const upper=joint('thoracic',lower,chest,thoracic);
  const result={...k,root:move(upper,root),pelvisFrame:move(hipTurn,pelvis),waistFrame:move(lower,waist),limbs};
  const neck=shaftFrame(v3.sub(pos(head.head),pos(head.neck)),axis(root,0));
  const nod=joint('neck',upper,neck,pos(head.neck),normal,[.32,.4,.4]);
  const neckAxes=axes.neck;
  const look=joint('neck',nod,head.head,pos(head.head),normal,[.68,.6,.6]);
  axes.neck=neckAxes;
  const cranial={...head,neck:move(nod,head.neck),head:move(look,head.head)};
  for(const eye of ['eye.L','eye.R'])cranial[eye]=move(look,head[eye]);
  for(const s of [-1,1]) {
    const l=k.limbs[s], prefix=sideName(s)+'.';
    // The axial rotation of a raised arm must not turn shoulder flexion
    // into abduction. Derive the hinge from its proximal reference plane.
    const shoulder=shaftFrame(axis(l.shoulder,1),axis(l.plane??root,0),axis(l.shoulder,0));
    const arm=joint(prefix+'shoulder',upper,shoulder,pos(l.shoulder),[-1,s,s]);
    const elbow=shaftFrame(v3.sub(pos(l.elbow),pos(l.wrist)),axis(l.shoulder,0));
    const fore=joint(prefix+'elbow',arm,elbow,pos(l.elbow),[-1,s,s],examiner?[1,0,1]:normal);
    // In the examiner rig forearm twist is extracted from the wrist.
    const pron=values[prefix+'pron']-source[prefix+'pron'];
    const roll=examiner && pron?mul(fore,jointTurn(elbow,[0,s*pron,0],pos(l.elbow))):fore;
    const hand=joint(prefix+'wrist',roll,l.wrist,pos(l.wrist),[-1,s,-s]);
    const arch=joint(prefix+'hand',hand,l.wrist,point(l.wrist,palmCenter),[-1,s,s]);
    const hip=shaftFrame(axis(l.hip,1),axis(pelvis,0),axis(l.hip,0));
    const thigh=joint(prefix+'hip',hipTurn,hip,pos(l.hip),[-1,s,s]);
    const knee=shaftFrame(v3.sub(pos(l.knee),pos(l.ankle)),axis(l.hip,0));
    const shin=joint(prefix+'knee',thigh,knee,pos(l.knee),[1,s,s]);
    const ankle=shaftFrame(v3.scale(l.footRays[0].head,-1),[1,0,0]);
    const foot=joint(prefix+'ankle',shin,mul(l.ankle,ankle),pos(l.ankle),[1,s,s]);
    const limb=limbs[s]={...l,
      shoulder:move(arm,l.shoulder),elbow:move(examiner?fore:roll,l.elbow),wrist:move(hand,l.wrist),
      hip:move(thigh,l.hip),knee:move(shin,l.knee),ankle:move(foot,l.ankle)};
    if(arch!==hand)limb.palm=move(arch,l.wrist);
    if(l.plane)limb.plane=move(upper,l.plane);
    if(!examiner && pron)limb.pron=values[prefix+'pron']-90;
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
      limb.cup=limb.grip;
      limb.curl=limb.digits=undefined;
    }
    const ray=l.footRays[0], toeAxis=shaftFrame(v3.sub(ray.head,ray.toe),[1,0,0]);
    const toeTurn=joint(prefix+'hallux',identity,toeAxis,ray.head,[-1,s,s]);
    axes[prefix+'hallux']=triad(mul(limb.ankle,move(toeTurn,toeAxis)),-1,s,s);
    if(foot!==identity || toeTurn!==identity) {
      limb.footRays=l.footRays.map((ray,i)=>{
        const toe=i || toeTurn===identity?ray.toe:point(toeTurn,ray.toe);
        const out={...ray,toe,baseWorld:point(limb.ankle,ray.base),headWorld:point(limb.ankle,ray.head),toeWorld:point(limb.ankle,toe)};
        if(!i && toeTurn!==identity) {
          const extension=Math.atan2(ray.toe[1]-ray.head[1],ray.toe[2]-ray.head[2]);
          out.toeFrame=mul(toeTurn,mul(m4.translation(...ray.head),rx(-extension)));
        }
        return out;
      });
    }
  }
  const moved=fields.some(f=>changed(f.code));
  return {skeleton:moved?result:k,cranial:moved?cranial:head,values,ranges,axes,moved,headMotion:look};
}
