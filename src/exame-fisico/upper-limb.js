import { v3 } from '../manobras-vestibulares/math.js';
import { handAngles } from './mhr-hand.js';

// Native MHR angles differ from those of the simplified contact rig.
export function patientHandPose(id,pose,wrist,turns,directions) {
  if(id==='finkelstein'||id==='phalen-invertido') {
    // Align the distal thumb with the pinch, clear of the index finger.
    turns.thumb1=[0,-28,13];
    if(id==='phalen-invertido') {
      // MHR's straight fingers rest behind the palm plane.
      for(const finger of ['index','middle','ring','pinky'])turns[finger+'1'][2]=12;
    }
  }
  if(id!=='eichhoff' && id!=='cozen')return;
  // The contact rig limits closure to clear its thicker finger pads.
  // Drive the native fist from the original grip, including intermediate poses.
  const channels={grip:100*pose.grip,thumb:100*pose.thumb};
  Object.assign(turns,handAngles(key=>channels[key]??0,()=>0));
  if(id==='eichhoff' && directions) {
    // Bring the tucked thumb close to the palm before the fingers close.
    // Only change its projection on the palm normal, on either side.
    const normal=wrist.slice(8,11);
    for(const [joint,axis] of Object.entries(directions)) {
      directions[joint]=v3.sub(axis,v3.scale(normal,.82*v3.dot(axis,normal)));
    }
  }
}
