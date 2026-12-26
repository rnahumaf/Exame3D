import { chain, m4, RAD, v3 } from '../manobras-vestibulares/math.js';
import { fingerTipLocal } from './anatomy.js';

export const TINEL_BEATS = 6;
const strikeCurl = .38;

// Six equal beats in the 2.4 s step. Prepare on the first beat, then
// alternate impact and rebound. The last step marker shows the contact.
export function tinelPulse(progress, reduced = false) {
  // Release the last contact once. Keep the hand lifted while the
  // examiner asks about symptoms, including in reduced motion.
  if (progress > 1) return 1 - 2 * Math.min(1, (progress - 1) * (reduced ? 3 : 2 * TINEL_BEATS));
  if (reduced) return 2 * Math.min(1, progress * 3) - 1;
  const beat = Math.max(1.5, progress * TINEL_BEATS);
  return 1 - 4 * Math.abs(beat - Math.round(beat));
}

// Fix the wrist pivot from the striking pose, in the patient's forearm
// frame. Only the examiner's wrist and middle finger move between taps.
export function tinelHand(forearm, side, target, pulse) {
  const lift = (1 - pulse) / 2;
  const curl = [.09, strikeCurl - .085 * lift, .115, .16];
  const strike = chain(forearm, m4.rz(-side * 46.5 * RAD), m4.rx(189 * RAD), m4.ry(side * 9.65 * RAD));
  const pivot = v3.sub(target, m4.direction(strike, fingerTipLocal(side, strikeCurl)));
  strike.splice(12, 3, ...pivot);
  const wrist = m4.mul(strike, m4.rx(lift * 11 * RAD));
  return { wrist, curl, position: m4.point(wrist, fingerTipLocal(side, curl[1])) };
}
