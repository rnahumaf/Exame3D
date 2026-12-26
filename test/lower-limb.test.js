import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MANEUVERS, sample } from '../src/exame-fisico/data.js';
import { buildExaminer } from '../src/exame-fisico/examiner.js';
import { loadExamSurfaces } from '../src/exame-fisico/exam-surfaces.js';
import { handAsset } from '../src/exame-fisico/mhr-hand.js';
import { frameAt } from '../src/exame-fisico/runtime.js';
import { buildScene } from '../src/exame-fisico/rig.js';
import { wrappedArm } from '../src/exame-fisico/wrap.js';
import { m4, v3 } from '../src/manobras-vestibulares/math.js';

function frame(id, side, progress) {
  const m = MANEUVERS.find(item => item.id === id);
  const pose = sample(m, progress), stepIndex = Math.ceil(progress);
  const patient = buildScene(pose, m, side, {stepIndex, room:false});
  const {skeleton, contacts} = buildExaminer(patient, m, side, stepIndex, {progress, showBody:false});
  const forces = patient.meshes.flatMap(mesh => mesh.force ? [mesh.force.direction] : []);
  return {patient, pose, skeleton, contacts, forces};
}

test('FABER troca os apoios com o tornozelo assentado antes de abaixar o joelho', () => {
  for (const side of [-1,1]) {
    const start = frame('faber', side, 1);
    assert.ok(start.pose.hA > 0 && start.pose.hR > 0);
    for (let t = 1; t <= 3; t += .125) {
      const {patient, pose, contacts, forces} = frame('faber', side, t);
      const {knee, ankle} = patient.points;
      assert.ok(pose.hR <= 45);
      if (t === 3) assert.ok(start.patient.points.knee[1] - knee[1] > .08);
      assert.ok(v3.length(v3.sub(ankle, start.patient.points.ankle)) < .012);
      assert.ok(ankle[0]*side < 0 && ankle[1] > patient.limbs[-side].knee[13]);
      if (t <= 2) {
        assert.deepEqual(knee, start.patient.points.knee);
        assert.equal(forces.length, 0);
      } else {
        assert.ok(contacts.every(c => c.established));
        assert.deepEqual(contacts.map(c => c.target), ['oppositePelvis','kneeAnterior']);
        assert.ok(forces[0][1] < -.99);
        assert.ok(knee[1] < start.patient.points.knee[1]);
      }
    }
  }
});

test('Ober mantém a mão de apoio fixa na pelve enquanto a coxa se move', () => {
  for (const side of [-1,1]) {
    const start = frame('ober', side, 0);
    for (let t = 0; t <= 2; t += .25) {
      const {patient, pose, contacts} = frame('ober', side, t);
      assert.equal(contacts[0].target, 'pelvis');
      assert.deepEqual(contacts[0].position, start.contacts[0].position);
      assert.deepEqual(patient.pelvisFrame, start.patient.pelvisFrame);
      assert.equal(pose.knee, 90);
      if (t > 1) assert.ok(pose.hF < 0 && pose.hA < start.pose.hA);
    }
  }
});

test('gavetas e Lachman aplicam força perpendicular à tíbia sem simular frouxidão', () => {
  for (const side of [-1,1]) for (const id of ['gaveta-anterior','gaveta-posterior','lachman','gaveta-tornozelo']) {
    const base = frame(id, side, 1);
    const sign = id === 'gaveta-posterior' ? -1 : 1;
    for (const t of [1.25,1.5,2]) {
      const {patient, forces} = frame(id, side, t);
      const {knee, ankle} = patient.limbs[side];
      assert.deepEqual(knee, base.patient.limbs[side].knee);
      assert.deepEqual(ankle, base.patient.limbs[side].ankle);
      assert.ok(v3.dot(forces[0], m4.direction(knee,[0,0,sign])) > .999);
      assert.ok(Math.abs(v3.dot(forces[0], v3.sub(patient.points.ankle, patient.points.knee))) < 1e-8);
    }
  }
});

test('varo e valgo aliviam a pressão durante a extensão e reaplicam forças opostas', () => {
  for (const side of [-1,1]) for (const id of ['estresse-varo','estresse-valgo']) {
    const sign = id === 'estresse-valgo' ? side : -side;
    for (const t of [1,3]) {
      const {forces, pose} = frame(id, side, t);
      assert.equal(pose.knee, t === 1 ? 30 : 0);
      assert.ok(forces[0][0]*sign > .99 && forces[1][0]*sign < -.99);
    }
    for (const t of [1.25,1.5,1.75,2]) assert.equal(frame(id, side, t).forces.length, 0);
  }
});

test('Apley repete o arco tibial e a pega com a força axial invertida', () => {
  for (const side of [-1,1]) for (let t = 1; t <= 2; t += .25) {
    const a = frame('apley', side, t), b = frame('apley', side, t+2);
    assert.deepEqual(a.pose, b.pose);
    assert.equal(b.pose.knee, 90);
    assert.ok(a.forces[0][1] < -.99 && b.forces[0][1] > .99);
    for (const c of b.contacts.filter(c => c.part === 'hand')) {
      assert.deepEqual(wrappedArm(a.skeleton, {}, c).wrist, wrappedArm(b.skeleton, {}, c).wrist);
    }
  }
});

test('Thessaly completa três ciclos com o pé fixo e retorna ao centro', () => {
  for (const side of [-1,1]) {
    const base = frame('thessaly', side, 1), turns = [];
    for (let t = 1; t <= 8; t += .25) {
      const {patient, pose, contacts} = frame('thessaly', side, t);
      assert.equal(pose.knee, 20);
      assert.ok(contacts.length === 2 && contacts.every(c => c.established));
      assert.ok(patient.limbs[-side].footRays.every(ray => ray.toeWorld[1] > .04));
      const ankle = patient.limbs[side].ankle;
      assert.ok(ankle.every((x,i) => Math.abs(x-base.patient.limbs[side].ankle[i]) < 1e-8));
      if (Number.isInteger(t)) turns.push(Math.sign(pose.bodyTurn));
    }
    assert.deepEqual(turns, [0,1,-1,1,-1,1,-1,0]);
  }
});

test('Windlass e Ottawa aproximam a mão MHR dos alvos plantares e mediais', async () => {
  const bytes = async name => {
    const data = await readFile(new URL('../src/exame-fisico/'+name+'.glb', import.meta.url));
    return data.buffer.slice(data.byteOffset, data.byteOffset+data.byteLength);
  };
  const hand = await bytes('mhr-hand');
  const surfaces = await loadExamSurfaces({base:await bytes('hm08'), rig:await bytes('manequim'), hand});
  const {bones, groups, bind} = handAsset(hand);
  const distal = [];
  for (let i=0; i<bind.length; i+=3) {
    const bone = bones[groups[0].joints[4*i/3]].name;
    if (/^(index|middle|thumb|ring)(3|_null)$/.test(bone)) distal.push(i);
  }
  const render = surfaces.examiner;
  let contact;
  surfaces.examiner = (skeleton,...args) => {
    contact = skeleton.contacts.find(c => c.role === 'working');
    return render(skeleton,...args);
  };
  for (const side of [-1,1]) {
    for (const [id, progress, target] of [
      ['windlass',.5,'hallux'], ['windlass',1,'hallux'],
      ['ottawa-tornozelo-pe',1.85], ['ottawa-tornozelo-pe',2,'malleolusMedial'],
      ['ottawa-tornozelo-pe',3,'navicular'],
    ]) {
      const scene = frameAt({id, side, progress, guides:false}, surfaces);
      if (!target) {
        assert.equal(contact.established, false);
        continue;
      }
      assert.equal(contact.target, target);
      const {positions} = scene.meshes.find(m => m.tag === 'examiner' && m.material === 1).geometry;
      const [x,y,z] = contact.position;
      let distance = Infinity;
      // The palm can cross the landmark while all fingertips miss it.
      const start = positions.length-(contact.side === 1 ? 2 : 1)*bind.length;
      for (const offset of distal) {
        const i = start+offset;
        distance = Math.min(distance, Math.hypot(positions[i]-x,positions[i+1]-y,positions[i+2]-z));
      }
      assert.ok(distance < .018, target+' a '+Math.round(distance*1000)+' mm da falange distal');
    }
  }
});
