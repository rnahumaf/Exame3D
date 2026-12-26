import { poseSolver } from './exame-fisico/pose-solver.js';
import { inspectionScene } from './inspection-scene.js';

const {poseTransform,prepare,render}=inspectionScene({manual:true});
self.onmessage=poseSolver({poseTransform,inspectHands:true},prepare,render);
