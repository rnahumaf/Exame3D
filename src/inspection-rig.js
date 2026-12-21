import { travel } from './inspection-limits.js';
import { clamp, m4, v3 } from './manobras-vestibulares/math.js';
import { FINGER } from './exame-fisico/anatomy.js';
import { bodyFrames } from './exame-fisico/surface.js';
import { handGrip, rotateThumb, thumbMotion, thumbRange, palmOutline, thumbPath } from './exame-fisico/extremities.js';

const pos=m=>m.slice(12,15);
const axis=(m,n,sign=1)=>v3.scale(m.slice(4*n,4*n+3),sign);
const fingers=['Indicador','Médio','Anular','Mínimo'];
const parts=['Base (MCF)','Interfalângica proximal','Interfalângica distal'];

// The thumb in the source rig has two mobile phalanges. The metacarpal
// starts inside the thenar pad. Apply local corrections to the *solved*
// opposition, never convert the authored spread into a clinical angle.
export const joints=[
  {id:'base',name:'Polegar · Base (CMC)',fields:[
    ['opp','Oposição',-90,90,'Y'],['open','Abertura',-70,70,'Z']]},
  {id:'mcp',name:'Polegar · Metacarpofalângica',fields:[['mcp','Flexão',...thumbRange('mcp',0),'X']]},
  {id:'ip',name:'Polegar · Interfalângica',fields:[['ip','Flexão',-95,95,'X']]},
  ...fingers.flatMap((name,i)=>parts.map((part,j)=>({
    id:'f'+i+j, name:name+' · '+part, fields:[['f'+i+j,'Flexão',0,FINGER.flexionDegrees[j],'X']],
  }))),
];
const limits=Object.fromEntries(joints.flatMap(j=>j.fields.map(([key,,min,max])=>[key,[min,max]])));

function hand(limb,s,grip,edit,frames,free) {
  const get=id=>frames[id+(s<0?'.R':'.L')];
  const {wrist,thumb}=limb;
  const values={}, nodes={}, paths=[];
  const motion=thumbMotion(thumb,wrist,s);
  // The MCP closes towards the fingers from the straight metacarpal ray.
  const ranges={};
  for(const [key,value] of Object.entries(motion.angles)){
    ranges[key]=thumbRange(key,value);
  }
  function read(key,base=0) {
    const v=edit?.[key];
    if(!Number.isFinite(v))return values[key]=base;
    if(!free)return values[key]=v;
    return values[key]=clamp(v,...travel(ranges[key]??limits[key],free.has((s<0?'right.':'left.')+key)));
  }
  // Straight is zero. Show the signed starting bend in the manual editor
  // so the first small drag does not first straighten the authored thumb.
  const flexion=read('mcp',free?0:-motion.angles.mcp);
  const {thumb:posed,axes}=rotateThumb(thumb,motion,{
    opp:read('opp'),open:read('open'),
    mcp:Number.isFinite(edit?.mcp) ? -motion.angles.mcp-flexion : 0,
    ip:read('ip'),
  });
  // Keep the original palm shaping in manual mode. rotateThumb carries
  // an existing grip axis with it; adding one can reshape a resting palm.
  if(free && posed!==thumb && Number.isFinite(edit?.mcp))posed.flexionAxis=axes.mcp;
  const digits=fingers.map((_,i)=>{
    const amount=limb.curl?.[i]??grip;
    const angles=FINGER.flexionDegrees.map((max,j)=>read('f'+i+j,
      limb.digits?.[i]?.[j]??(amount==null?FINGER.restingFlexionDegrees[i][j]:amount*max)));
    return angles;
  });
  const flexed=edit && (free || Object.keys(edit).some(k=>/^f\d\d$/.test(k)));
  const adjusted=edit?{...limb,digits:flexed?digits:limb.digits,thumb:posed}:limb;
  const ray=thumbPath(adjusted.thumb,get('thumbMeta'),thumb);
  nodes.base={p:ray[0],axes:[axes.opp,axes.open]};
  nodes.mcp={p:ray[1],axes:[axes.mcp]};
  nodes.ip={p:ray[2],axes:[axes.ip]};
  paths.push(ray);
  return {adjusted,rig:{values,ranges,nodes,paths,thumbMoved:posed!==thumb}};
}

export function inspectActor(skeleton,pose,maneuver,activeSide,cranial,edits,free=new Set()) {
  const {root,waistFrame=root,pelvisFrame=root}=skeleton;
  const limbs={...skeleton.limbs},hands={};
  const pelvis=pos(pelvisFrame),neck=pos(cranial.neck);
  const paths=[[pelvis,m4.point(pelvisFrame,[0,.075,0]),m4.point(waistFrame,[0,.255,0]),neck,
    m4.point(cranial.head,[0,.049,0])]];
  const source=bodyFrames(skeleton,pose,maneuver,activeSide,cranial);
  for(const s of [-1,1]) {
    const limb=limbs[s];
    const active=s===activeSide || maneuver.bilateral || maneuver.bothArms;
    const {rig,adjusted}=hand(limb,s,handGrip(limb,pose,maneuver,active),edits?.[s],source,free);
    limbs[s]=adjusted;
    hands[s]=rig;
  }
  const result=edits?{...skeleton,limbs}:skeleton;
  const frames=edits?bodyFrames(result,pose,maneuver,activeSide,cranial):source;
  for(const s of [-1,1]) {
    const get=id=>frames[id+(s<0?'.R':'.L')], wrist=get('wrist'), palm=pos(wrist);
    paths.push([neck,pos(get('shoulder')),pos(get('elbow')),palm],
      [pelvis,pos(get('hip')),pos(get('knee')),pos(get('ankle')),m4.point(get('ankle'),[0,-.035,.13])]);
    const {nodes,paths:lines}=hands[s];
    for(let i=0;i<4;i++) {
      const joints=[0,1,2].map(j=>get('finger'+i+'_'+j));
      const centers=joints.map(pos);
      joints.forEach((frame,j)=>{nodes['f'+i+j]={p:centers[j],axes:[axis(frame,0,-1)]};});
      lines.push([...centers,m4.point(joints[2],[0,-FINGER.distal,0])]);
    }
    lines.push(palmOutline(wrist,s));
  }
  // The surface solver seats an unwrapped palm as a unit after skinning.
  // Apply its exact translation once to the shared path and node points.
  function onHandSeat(s,delta) {
    const arm=paths[s<0?1:3];
    const points=new Set([...arm.slice(3),...hands[s].paths.flat()]);
    for(const p of points)for(let i=0;i<3;i++)p[i]+=delta[i];
  }
  return {rig:{paths,hands},skeleton:{...result,onHandSeat}};
}
