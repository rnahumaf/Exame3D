import { m4 } from './manobras-vestibulares/math.js';
import { sides } from './exame-fisico/articulation.js';
import { inspectActor, joints } from './inspection-rig.js';
import { inspectionMotion, bodyJoints } from './inspection-motion.js';

const digits=sides.flatMap((side,i)=>joints.map(j=>({
  id:side+'.'+j.id, label:j.name+' · '+(i?'E':'D'), fine:true, relative:j.id!=='mcp' && j.fields[0][2]<0,
  fields:j.fields.map(([key,label,min,max,axis])=>({code:side+'.'+key,label,min,max,axis,unit:'°'})),
})));
export const controls=Object.fromEntries([...bodyJoints,...digits].map(j=>[j.id,j]));

export function inspectPose(skeleton,pose,m,active,head,edits={},unbounded=false) {
  const free=unbounded?null:new Set();
  if(free && Array.isArray(edits.free))for(const id of edits.free) {
    if(!Object.hasOwn(controls,id))continue;
    for(const {code,unit} of controls[id].fields)if(unit==='°')free.add(code);
  }
  const motion=inspectionMotion(skeleton,pose,m,active,head,edits,free);
  const {cranial,values,ranges,axes,moved}=motion;
  const manual={};
  for(const joint of digits)for(const {code} of joint.fields) {
    if(!Number.isFinite(edits[code]))continue;
    const [side,name]=code.split('.');
    const fields=manual[side==='right'?-1:1]??={};
    fields[name]=edits[code];
  }
  const actor=inspectActor(motion.skeleton,pose,m,active,cranial,Object.keys(manual).length?manual:null,free);
  const {paths,hands}=actor.rig, nodes={},palms={};
  function put(id,p) {nodes[id]={p,axes:axes[id]};}
  ['pelvis','lumbar','thoracic','neck'].forEach((id,i)=>put(id,paths[0][i]));
  for(const [i,side] of sides.entries()) {
    const s=i?1:-1, hand=hands[s], limb=actor.skeleton.limbs[s];
    const arm=paths[1+2*i], leg=paths[2+2*i], prefix=side+'.';
    ['shoulder','elbow','wrist'].forEach((name,k)=>put(prefix+name,arm[k+1]));
    const palm=m4.direction(limb.wrist,[0,-.062,0]).map((v,j)=>v+arm[3][j]);
    put(prefix+'hand',palm);
    arm.push(palm);
    const toe=limb.footRays[0];
    leg.splice(4,1,toe.headWorld,toe.toeWorld);
    ['hip','knee','ankle','hallux'].forEach((name,k)=>put(prefix+name,leg[k+1]));
    for(const j of joints) {
      nodes[prefix+j.id]=hand.nodes[j.id];
      for(const [key,,low,high] of j.fields) {
        values[prefix+key]=hand.values[key];
        ranges[prefix+key]=hand.ranges[key]??[low,high];
      }
    }
    palms[side]={arm:1+2*i,first:paths.length,end:paths.length+hand.paths.length-1};
    paths.push(...hand.paths);
  }
  // Use the same frozen-frame inspection path as the wrist. An authored
  // grip would otherwise push just the skin back onto the old target.
  const thumbMoved=Object.values(hands).some(h=>h.thumbMoved);
  const fingerMoved=Object.keys(edits).some(k=>(unbounded || free.has(k)) && /\.f\d\d$/.test(k));
  return {skeleton:actor.skeleton,cranial,moved:moved||thumbMoved||fingerMoved,rig:{paths,palms,nodes,values,ranges,headMotion:motion.headMotion}};
}
