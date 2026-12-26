import test from 'node:test';
import assert from 'node:assert/strict';
import { frameAt } from '../src/index.js';
import { MANEUVERS } from '../src/exame-fisico/data.js';
import { buildExaminer } from '../src/exame-fisico/examiner.js';
import { m4, v3 } from '../src/manobras-vestibulares/math.js';
import { COUCH, patientSkeleton, poseTransforms } from '../src/manobras-vestibulares/patient.js';
import { PROTOCOLS, poseAt } from '../src/manobras-vestibulares/poses.js';

const close = (a,b) => assert.ok(Math.abs(a-b)<1e-8, `${a} ≠ ${b}`);
const headEdge = COUCH.center[2]-COUCH.size[2]/2;

test('Lasègue bilateral mantém o joelho estendido, os apoios e a base do examinador na ida e volta', () => {
  const m = MANEUVERS.find(item => item.id==='lasegue');
  for (const side of [-1,1]) {
    let feet, restingAnkle;
    for (let i=0;i<=20;i++) {
      const progress=i/10;
      const patient=frameAt({id:m.id,side,progress,examiner:false});
      const {contacts,skeleton}=buildExaminer(patient,m,side,Math.ceil(progress),{progress,showBody:false});
      const {hip,knee,ankle}=patient.points;
      const axis=v3.normalize(v3.sub(ankle,hip));
      close(v3.dot(axis,v3.normalize(v3.sub(knee,hip))),1);
      close(patient.limbs[-side].angles.knee,0);
      restingAnkle ??= patient.limbs[-side].ankle;
      assert.deepEqual(patient.limbs[-side].ankle,restingAnkle);
      if (progress===0 || progress===2) close(axis[1],0);
      if (progress===1) close(axis[1],Math.sin(Math.PI/3));
      if (progress>0 && progress<=1) {
        const {direction}=patient.meshes.find(mesh=>mesh.force).force;
        close(v3.dot(direction,axis),0);
        assert.ok(direction[1]>0);
      }
      const base=[-1,1].map(s=>skeleton.limbs[s].ankle);
      feet ??= base;
      assert.deepEqual(base,feet);
      const heel=contacts.find(c=>c.role==='working');
      assert.equal(heel.target,'heelPosterior');
      assert.ok(heel.normal[1]<0);
      assert.equal(contacts.find(c=>c.role==='support').target,'distalThighAnterior');
      for (const c of contacts) close(c.error,0);
    }
  }
});

test('Dix-Hallpike mantém a rotação nos dois retornos até o paciente sentar', () => {
  const {steps,defaultPoses:poses}=PROTOCOLS.dixHallpike;
  assert.equal(poses.length,steps.length);
  for (const [step,yaw] of [[2,45],[5,-45]]) {
    const {rightEar,leftEar,headCenter,shoulderLeft}=frameAt({id:'dix-hallpike',progress:step}).landmarks;
    assert.ok((leftEar[1]-rightEar[1])*yaw>0);
    assert.ok(headCenter[2]<headEdge && shoulderLeft[2]>headEdge);
    close(poses[step].neckExtension,20);
    let uprightWhileTurned=false;
    for (let i=-20;i<=20;i++) {
      const pose=poseAt(step+i/20,poses);
      if (pose.recline>0) close(pose.headYaw,yaw);
      if (i>0 && pose.recline===0 && pose.headYaw===yaw) uprightWhileTurned=true;
      close(pose.bodyRoll,0);
      close(pose.kneeFlex,0);
    }
    assert.ok(uprightWhileTurned);
    assert.deepEqual(poses[step+1],poses[0]);
  }
});

test('Epley direita gira só a cabeça em extensão, rola à esquerda e senta pela lateral', () => {
  const poses=PROTOCOLS.epleyRight.defaultPoses;
  const landmarks=progress=>frameAt({id:'epley',progress}).landmarks;
  const start=landmarks(1);
  assert.ok(start.rightEar[1]<start.leftEar[1]);
  for (let i=0;i<=20;i++) {
    const t=i/20;
    const turn=poseAt(1+t,poses);
    close(turn.neckExtension,20);
    close(v3.length(v3.sub(landmarks(1+t).headCenter,start.headCenter)),0);
    const roll=poseAt(2+t,poses), rise=poseAt(3+t,poses);
    close(roll.headYaw,-45);
    close(rise.headYaw,-45);
    close(m4.direction(poseTransforms(rise).root,[0,0,1])[0],1);
  }
  close(landmarks(1.5).noseDirection[0],0);
  assert.ok(landmarks(2).leftEar[1]<landmarks(2).rightEar[1]);
  const lateral=landmarks(3);
  close(lateral.noseElevation,-45);
  assert.ok(lateral.shoulderLeft[1]<lateral.shoulderRight[1]);
  const seated=patientSkeleton(poses[4],poseTransforms(poses[4]));
  for (const {ankle} of Object.values(seated.limbs)) {
    assert.ok(ankle[12]>COUCH.center[0]+COUCH.size[0]/2 && ankle[13]<COUCH.center[1]);
  }
  assert.ok(landmarks(4).noseElevation<0);
  close(landmarks(5).noseDirection[0],1);
});
