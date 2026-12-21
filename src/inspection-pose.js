import { m4 } from './manobras-vestibulares/math.js';
import { sides } from './exame-fisico/articulation.js';
import { inspectActor, joints } from './inspection-rig.js';
import { inspectionMotion, bodyJoints, palmCenter } from './inspection-motion.js';

const field=side=>([key,label,min,max,axis])=>({code:side+'.'+key,label,min,max,axis,unit:'°'});
const digits=sides.flatMap((side,i)=>joints.map(j=>({
  id:side+'.'+j.id, label:j.name.replace(' · ',(i?' esquerdo':' direito')+' · '), fine:true,
  relative:j.id!=='mcp' && j.fields[0][2]<0,
  fields:j.fields.map(field(side)),extra:(j.extra??[]).map(field(side)),
})));
export const controls=Object.fromEntries([...bodyJoints,...digits].map(j=>[j.id,j]));
export const inputsFor=joint=>[...joint.fields,...joint.extra];

export function inspectPose(skeleton,pose,m,active,head,edits={},unbounded=false,initial) {
  const free=unbounded?null:new Set();
  if(free && Array.isArray(edits.free))for(const id of edits.free) {
    if(!Object.hasOwn(controls,id))continue;
    for(const {code,unit} of controls[id].fields)if(unit==='°')free.add(code);
  }
  const motion=inspectionMotion(skeleton,pose,m,active,head,edits,free,initial);
  const {cranial,values,ranges,axes,moved}=motion;
  const manual={};
  for(const joint of digits)for(const {code} of inputsFor(joint)) {
    if(!Number.isFinite(edits[code]))continue;
    const [side,name]=code.split('.');
    const fields=manual[side==='right'?-1:1]??={};
    fields[name]=edits[code];
  }
  // Free poses store the authored thumb controls. Interpret them as
  // differences from the preset so existing sessions keep their pose.
  if(initial)for(const [i,side] of sides.entries()) {
    const delta=key=>edits[side+'.'+key]-initial[side+'.'+key];
    Object.assign(manual[i?1:-1]??={}, {opp:delta('thumb'),liftDelta:delta('thumbLift'),ip:delta('thumbFold')});
  }
  const actor=inspectActor(motion.skeleton,pose,m,active,cranial,Object.keys(manual).length?manual:null,free);
  const {paths,hands}=actor.rig, nodes={},palms={};
  function put(id,p) {nodes[id]={p,axes:axes[id]};}
  ['pelvis','lumbar','thoracic','neck'].forEach((id,i)=>put(id,paths[0][i]));
  for(const [i,side] of sides.entries()) {
    const s=i?1:-1, hand=hands[s], limb=actor.skeleton.limbs[s];
    const arm=paths[1+2*i], leg=paths[2+2*i], prefix=side+'.';
    ['shoulder','elbow','wrist'].forEach((name,k)=>put(prefix+name,arm[k+1]));
    const palm=m4.direction(limb.wrist,palmCenter).map((v,j)=>v+arm[3][j]);
    put(prefix+'hand',palm);
    arm.push(palm);
    const toe=limb.footRays[0];
    leg.splice(4,1,toe.headWorld,toe.toeWorld);
    ['hip','knee','ankle','hallux'].forEach((name,k)=>put(prefix+name,leg[k+1]));
    for(const j of joints) {
      nodes[prefix+j.id]=hand.nodes[j.id];
      for(const [key,,low,high] of [...j.fields,...(j.extra??[])]) {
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
  const fingerMoved=Object.keys(edits).some(k=>(unbounded || free.has(k)) && /\.(f\d\d|c\d)[YZ]?$/.test(k));
  return {skeleton:actor.skeleton,cranial,moved:moved||thumbMoved||fingerMoved,rig:{paths,palms,nodes,values,ranges,headMotion:motion.headMotion}};
}
