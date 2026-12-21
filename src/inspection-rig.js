import { travel } from './inspection-limits.js';
import { clamp, m4, v3 } from './manobras-vestibulares/math.js';
import { FINGER, fingerTip, metacarpalAxes } from './exame-fisico/anatomy.js';
import { jointTurn, shaftFrame, triad } from './exame-fisico/joint-frame.js';
import { bodyFrames } from './exame-fisico/surface.js';
import { handGrip, rotateThumb, thumbMotion, thumbRange, palmOutline, thumbPath } from './exame-fisico/extremities.js';

const pos=m=>m.slice(12,15);
const fingers=['Indicador','Médio','Anular','Mínimo'];
const parts=['MCF','Proximal','Distal'];
const hinge=(id,name,min=-180,max=180)=>({id,name,fields:[
  [id,'Flexão',min,max,'X'],[id+'Y','Rotação',-180,180,'Y'],[id+'Z','Desvio',-180,180,'Z'],
]});

// The thumb in the source rig has two mobile phalanges. The metacarpal
// starts inside the thenar pad. Apply local corrections to the *solved*
// opposition, never convert the authored spread into a clinical angle.
export const joints=[
  {id:'base',name:'Polegar · Base (CMC)',fields:[
    ['baseX','Flexão',-180,180,'X'],['baseY','Rotação',-180,180,'Y'],['open','Abertura',-70,70,'Z']],
    extra:[['opp','Oposição',-90,90,'O']]},
  hinge('mcp','Polegar · MCF',...thumbRange('mcp',0)),
  hinge('ip','Polegar · IF',-95,95),
  ...fingers.flatMap((name,i)=>[hinge('c'+i,name+' · CMC'),
    ...parts.map((part,j)=>hinge('f'+i+j,name+' · '+part,0,FINGER.flexionDegrees[j]))]),
];
const limits=Object.fromEntries(joints.flatMap(j=>[...j.fields,...(j.extra??[])].map(([key,,min,max])=>[key,[min,max]])));

// The thumb's two GLB guides have oblique offsets. Use its three actual
// segments and transport both guides and all child axes on each edit.
function poseThumb(thumb,motion,s,read,edit,free) {
  const flexion=read('mcp',free?0:-motion.angles.mcp);
  const {thumb:opposed,axes}=rotateThumb(thumb,motion,{opp:read('opp'),open:0,mcp:0,ip:0});
  let posed=opposed;
  const frames=['metacarpal','cmc','mcp'], points=['saddle','base','knuckle','tip'];
  const turns=[
    [read('baseX'),s*read('baseY'),read('open')],
    [edit?.liftDelta??(Number.isFinite(edit?.mcp)?-motion.angles.mcp-flexion:0),s*read('mcpY'),s*read('mcpZ')],
    [read('ip'),s*read('ipY'),s*read('ipZ')],
  ];
  const bases=[];
  for(const [i,angles] of turns.entries()) {
    const pivot=posed[points[i]], along=v3.sub(pivot,posed[points[i+1]]);
    const guide=i===0?v3.cross(along,axes.open):i===1?axes.mcp:axes.ip;
    let frame=shaftFrame(along,guide);
    if(angles.some(Boolean)) {
      if(posed===thumb)posed={...thumb};
      const turn=jointTurn(frame,angles,pivot);
      for(let j=i;j<3;j++) {
        posed[frames[j]]=m4.mul(turn,posed[frames[j]]);
        posed[points[j+1]]=m4.point(turn,posed[points[j+1]]);
      }
      frame=m4.mul(turn,frame);
      if(!i)axes.mcp=m4.direction(turn,axes.mcp);
      if(i<2)axes.ip=m4.direction(turn,axes.ip);
    }
    bases.push(triad(frame,i===1 && edit?.liftDelta===undefined?-1:1,s,i===0?1:s));
  }
  if(posed!==thumb && (thumb.flexionAxis || (free && Number.isFinite(edit?.mcp))))posed.flexionAxis=axes.mcp;
  return {posed,bases};
}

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
  const {posed,bases}=poseThumb(thumb,motion,s,read,edit,free);
  const metacarpals=[],digitTurns=[];
  const digits=fingers.map((_,i)=>{
    const amount=limb.curl?.[i]??grip;
    const id='c'+i;
    const turn=[-read(id),s*read(id+'Y'),s*read(id+'Z')];
    if(turn.some(Boolean))metacarpals[i]=turn;
    digitTurns[i]=parts.map((_,j)=>[read('f'+i+j+'Y'),read('f'+i+j+'Z')]);
    const angles=FINGER.flexionDegrees.map((max,j)=>read('f'+i+j,
      limb.digits?.[i]?.[j]??(amount==null?FINGER.restingFlexionDegrees[i][j]:amount*max)));
    return angles;
  });
  const flexed=edit && (free || Object.keys(edit).some(k=>/^f\d\d$/.test(k)));
  const adjusted=edit?{...limb,digits:flexed?digits:limb.digits,thumb:posed,metacarpals,digitTurns}:limb;
  const ray=thumbPath(adjusted.thumb,get('thumbMeta'),thumb);
  for(const [i,key] of ['base','mcp','ip'].entries())nodes[key]={p:ray[i],axes:bases[i]};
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
      const meta=get('metacarpal'+i);
      nodes['c'+i]={p:pos(meta),axes:triad(m4.mul(meta,metacarpalAxes(s,i)),-1,s,s)};
      const joints=[0,1,2].map(j=>get('finger'+i+'_'+j));
      const centers=joints.map(pos);
      joints.forEach((frame,j)=>{nodes['f'+i+j]={p:centers[j],axes:triad(frame,-1,s,s)};});
      lines.push([...centers,fingerTip(joints[2],i)]);
    }
    lines.push(palmOutline(wrist,s,lines.slice(1,5).map(line=>line[0])));
  }
  // The surface solver seats an unwrapped palm as a unit after skinning.
  // Apply its exact translation once to the shared path and node points.
  function onHandSeat(s,delta) {
    const arm=paths[s<0?1:3];
    const points=new Set([...arm.slice(3),...hands[s].paths.flat(),...Object.values(hands[s].nodes).map(n=>n.p)]);
    for(const p of points)for(let i=0;i<3;i++)p[i]+=delta[i];
  }
  return {rig:{paths,hands},skeleton:{...result,onHandSeat}};
}
