import { controls, inputsFor, inspectPose } from '../src/inspection-pose.js';
import { presetAngles } from '../src/exame-fisico/articulation.js';
import { articulate } from '../src/exame-fisico/pose-editor.js';

export const poses = {
  crane: {
    label: 'Kung fu · Garça', yaw: 23,
    right: {shF: 34, shA: 77, shR: 47, elbow: 68, pron: -94, wFlex: 24, hF: 94, hA: 21, hR: 31, knee: 113, aF: 27},
    left: {shF: 47, shA: 20, shR: -34, elbow: 92, pron: -80, wFlex: -24, grip: .74, thumb: .52, hF: 6, hA: -10, knee: 11, aF: -5},
  },
  guard: {
    label: 'Guarda lateral', yaw: -20,
    right: {shF: 27, shA: 12, shR: -18, elbow: 112, pron: -82, grip: .97, thumb: .61, hF: 13, hA: 26, knee: 34, aF: -20},
    left: {shF: 82, shA: 12, shR: -56, elbow: 18, pron: -92, grip: .97, thumb: .61, hF: 39, hA: 23, knee: 53, aF: -14},
  },
  reach: {
    label: 'Elevação', yaw: 0,
    right: {shF: 169, shA: 15, elbow: 9, pron: -63},
    left: {shF: 84, shA: 15, elbow: 96, pron: -106},
  },
  flexion: {
    label: 'Flexão de cotovelo', yaw: 0,
    right: {shF: -7, shA: 9, shR: 9, elbow: 98, pron: -59, grip: .12, thumb: .13},
    left: {shF: 3, shA: 6, shR: 7, elbow: 73, pron: -60, grip: .16, thumb: .19},
  },
  rest: {label: 'Repouso', yaw: 0, right: {shF: 2, shA: 2, elbow: 15, pron: -76}, left: {shF: 2, shA: 2, elbow: 15, pron: -76}},
};

export function stance(id, angles = presetAngles(poses[id]), posture = poses[id]?.posture) {
  return articulate(angles,posture);
}

// Keep the original free-pose units and stored channel names for the
// thumb. Joint ids and the three angular fields match maneuver inspection.
const thumbKeys={opp:'thumb',mcp:'thumbLift',ip:'thumbFold'};
export const articulations=Object.fromEntries(Object.values(controls).map(j=>{
  const fields=inputsFor(j).map(f=>{
    const [side,key]=f.code.split('.');
    if(!Object.hasOwn(thumbKeys,key))return f;
    return {...f,code:side+'.'+thumbKeys[key],unit:key==='opp'?'%':'°'};
  });
  return [j.id,{...j,fields}];
}));
export function manualAngles(id) {
  const values=presetAngles(poses[id]);
  for(const joint of Object.values(articulations))for(const f of joint.fields)values[f.code]??=0;
  return values;
}

// Start from the validated preset and apply local rotations to its skeleton.
export function manualStance(id) {
  const initial=presetAngles(poses[id]);
  const [base,pose,m,side,head]=stance(id,initial);
  return (values,includeRig=false)=>{
    const frame=inspectPose(base,pose,m,side,head,values,true,initial);
    const args=[frame.skeleton,pose,m,side,frame.cranial];
    if(!includeRig)return args;
    const {paths,palms,nodes}=frame.rig;
    const points=Object.entries(nodes).map(([id,node])=>({id,...node,fine:articulations[id].fine}));
    return {args,rig:{paths,palms,nodes:points}};
  };
}
