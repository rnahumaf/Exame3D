import { inspectionMotion } from '../src/inspection-motion.js';
import { rotateThumb, thumbMotion } from '../src/exame-fisico/extremities.js';
import { FINGER } from '../src/exame-fisico/anatomy.js';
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

// Start from the validated preset and apply local rotations to its skeleton.
export function manualStance(id) {
  const initial=presetAngles(poses[id]);
  const [base,pose,m,side,head]=stance(id,initial);
  return values=>{
    const frame=inspectionMotion(base,pose,m,side,head,values,null,initial);
    const limbs={};
    for(const s of [-1,1]) {
      const prefix=s<0?'right.':'left.';
      const limb=frame.skeleton.limbs[s],delta=k=>values[prefix+k]-initial[prefix+k];
      const motion=thumbMotion(limb.thumb,limb.wrist,s);
      const {thumb,axes}=rotateThumb(limb.thumb,motion,{
        opp:delta('thumb'),open:0,mcp:delta('thumbLift'),ip:delta('thumbFold'),
      });
      const digits=Array.from({length:4},(_,i)=>FINGER.flexionDegrees.map((_,j)=>values[prefix+'f'+i+j]));
      limbs[s]={...limb,digits,thumb:{...thumb,axes}};
    }
    return [{...frame.skeleton,limbs},pose,m,side,frame.cranial];
  };
}
