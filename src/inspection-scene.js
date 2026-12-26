import { sweep, cycle, roomSupports } from './contact-sweep.js';
import { skinSweep } from './skin-sweep.js';
import { editGrip } from './exame-fisico/articulation.js';
import { handGrip } from './exame-fisico/extremities.js';
import { inspectPose } from './inspection-pose.js';
import { frameAt } from './exame-fisico/runtime.js';

// Mattress contact can flatten the entire distal limb if a manual
// rotation sends a joint below the pad. Keep the mesh attached to its
// skeleton in that case. The original maneuver keeps all its contacts.
function support(table,rig) {
  if(!table)return table;
  const {center:c,size:s}=table;
  const below=({p})=>p[1]<c[1]+s[1]/2-.01 && Math.abs(p[0]-c[0])<s[0]/2 && Math.abs(p[2]-c[2])<s[2]/2;
  return Object.values(rig.nodes).some(below)?null:table;
}

// Always solve the original pair first. Manual articulation is a local
// inspection of a frozen frame. Feeding a moved knee into the reach solver
// would drag the other character along, or reject an unreachable grip.
export function inspectionScene({manual=false}={}) {
  let inputs,changes, channels, overrides, posing, baseline;
  function prepare(state) {
    changes=state.variant?JSON.parse(state.variant):{};
    inputs={};
    overrides={};
    baseline={};
    return channels={};
  }
  function inspect(role,edits) {
    const frame=inspectPose(...inputs[role],edits,manual);
    if(manual) {
      const inspection={rig:frame.rig,key:inputs[role][0]};
      if(frame.moved) {
        baseline[role]??=inspectPose(...inputs[role],{},true).rig.values;
        inspection.start=baseline[role];
        inspection.limbs=inputs[role][0].limbs;
        const [,pose,m,side]=inputs[role];
        inspection.grips={};
        for(const s of [-1,1])inspection.grips[s]=handGrip(inspection.limbs[s],pose,m,side===s || m.bilateral || m.bothArms);
      }
      frame.skeleton.handInspection=inspection;
    }
    return frame;
  }
  function poseTransform(role,skeleton,pose,m,side,head) {
    if(posing)return skeleton;
    inputs[role]=[skeleton,pose,m,side,head];
    const frame=inspect(role,changes[role]);
    channels[role]=frame.rig;
    if(!frame.moved)return frame.skeleton;
    overrides[role]=frame;
    return manual?{...skeleton,handInspection:{key:skeleton}}:skeleton;
  }
  function move(request,surfaces,args,scene) {
    const {role,code,value}=request;
    if(!inputs[role] || !Object.hasOwn(channels[role].values,code))return;
    const otherTag=role==='patient'?'examiner':'body';
    const fixed=scene.meshes.find(mesh=>mesh.material===1 && mesh.tag===otherTag);
    const other=fixed && (surfaces.inspectSkin?.(role==='patient'?'examiner':'patient')??fixed);
    const [,pose,m,side,,table]=args[role];
    const edits={...changes[role]};
    const start=channels[role].values[code];
    const previous=changes[role]??{};
    if(start===value) {channels.accepted=previous;return;}
    const grip=code.endsWith('.grip') && code.split('.')[0];
    const sign=grip==='left'?1:-1;
    const limb=inputs[role][0].limbs[sign];
    const relaxed=grip && !limb.digits && !limb.curl &&
      handGrip(limb,pose,m,side===sign || m.bilateral || m.bothArms)==null;
    function set(n) {
      edits[code]=n;
      if(grip)editGrip(edits,channels[role].values,grip,n,relaxed);
    }
    function apply(edited,pad) {
      const frame=inspect(role,edited);
      const mesh=surfaces[role](frame.skeleton,pose,m,side,frame.cranial,support(pad,frame.rig));
      return {frame,mesh:surfaces.inspectSkin?.(role)??mesh};
    }
    // Check the unconformed skin against the mattress. Seating it on the
    // support before the query would make a penetration invisible.
    const before=apply(changes[role],null);
    const blocked=skinSweep(before.mesh.geometry,other?.geometry,roomSupports(scene.meshes));
    const result=sweep(start,value,n=>{
      set(n);
      apply(edits,null);
      return blocked();
    },cycle(code));
    channels.contact=result.contact;
    if(result.value===start) {
      // The examiner solver displaces both skins. Recreate that exact
      // seating before restoring any existing manual overrides.
      // Re-enter poseTransform so the overlay also returns to the solved
      // contact, including the original MHR digit positions.
      posing=false;
      surfaces.patient(...args.patient);
      if(args.examiner)surfaces.examiner(...args.examiner);
      posing=true;
      repose(surfaces,args);
      channels.accepted=previous;
      return;
    }
    set(result.value);
    const {frame}=apply(edits,table);
    channels[role]=frame.rig;
    channels.accepted=edits;
  }
  function repose(surfaces,args) {
    // Freeze the fitted MHR contact against the current patient before
    // moving either actor. Each sweep then carries that fit with the wrist.
    if(manual && (changes.request || overrides.patient || overrides.examiner)) {
      surfaces.inspectSkin?.('patient');
      if(args.examiner)surfaces.inspectSkin?.('examiner');
    }
    for(const [role,{skeleton,cranial,rig}] of Object.entries(overrides)) {
      const [,pose,m,side,,table]=args[role];
      surfaces[role](skeleton,pose,m,side,cranial,support(table,rig));
    }
  }
  function render(state,surfaces) {
    const args={};
    const collect=role=>(...data)=>{
      args[role]=data;
      return surfaces[role](...data);
    };
    // The worker normally omits room geometry. Include it for the sweep
    // only. The stream transfers skinned actors, never room primitives.
    const sample=manual && changes.request?{...state,room:true}:state;
    return frameAt(sample,{
      advance:surfaces.advance, patient:collect('patient'),examiner:collect('examiner'),
      dress(scene) {
        posing=true;
        try {
          // Repose before dressing so the eyes, shoes, hair and garments
          // use the same transformed chain. Actor meshes are reused in place.
          repose(surfaces,args);
          if(manual && changes.request)move(changes.request,surfaces,args,scene);
          surfaces.dress(scene);
        } finally {posing=false;}
      },
    });
  }
  return {poseTransform,prepare,render};
}
