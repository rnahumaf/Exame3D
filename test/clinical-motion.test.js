import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {v3} from '../src/manobras-vestibulares/math.js';
import {frameAt, postureCut} from '../src/exame-fisico/runtime.js';
import {loadExamContacts, loadExamSurfaces} from '../src/exame-fisico/exam-surfaces.js';
import {inspectionScene} from '../src/inspection-scene.js';
import {buildExaminer} from '../src/exame-fisico/examiner.js';
import {MANEUVERS} from '../src/exame-fisico/data.js';

const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;

test('a carga passiva mantém a trajetória do cotovelo após ajustar a pele',async()=>{
  const {patient,solve}=await loadExamContacts({base:await bytes('hm08'),rig:await bytes('manequim')});
  let fitted;
  const surfaces={
    patient,advance(){},
    examiner(skeleton,pose,m,side,head,table,interaction){
      fitted=solve(skeleton,interaction).skeleton;
      return {tag:'examiner'};
    },
  };
  for(const side of [-1,1]){
    let previous;
    for(let i=250;i<=300;i++){
      frameAt({id:'rotacao-externa-passiva',side,progress:i/100,guides:false,room:false},surfaces);
      const elbow=fitted.limbs[side].elbow.slice(12,15);
      if(previous)assert.ok(v3.length(v3.sub(elbow,previous))<.025,`cotovelo ${side} em ${i/100}`);
      previous=elbow;
    }
  }
});

test('a aproximação mantém o examinador em cena sem antecipar a fase passiva',()=>{
  for(const id of ['gaveta-anterior','gaveta-posterior','tinel','eichhoff','cozen','rotacao-externa-passiva','ottawa-tornozelo-pe']) {
    const m=MANEUVERS.find(item=>item.id===id);
    for(const side of [-1,1]) {
      let previous;
      for(let i=0;i<=20*(m.steps.length-1);i++) {
        const progress=i/20;
        const patient=frameAt({id,progress,side,room:false,examiner:false,guides:false});
        const {skeleton,contacts}=buildExaminer(patient,m,side,Math.ceil(progress),{progress});
        if(id==='ottawa-tornozelo-pe' && progress>4) {
          assert.equal(skeleton,null);
          continue;
        }
        assert.ok(skeleton,id);
        if(id==='rotacao-externa-passiva') {
          assert.equal(contacts.length,2);
          for(const c of contacts)assert.equal(c.established,progress>=2);
        }
        if(previous)for(const s of [-1,1]) {
          const point=k=>k.limbs[s].wrist.slice(12,15);
          assert.ok(v3.length(v3.sub(point(skeleton),point(previous)))<.025,id+' '+progress);
        }
        previous=skeleton;
      }
    }
  }
});

test('Ottawa corta para a postura em pé sem arrastar a perna nem a maca',()=>{
  const id='ottawa-tornozelo-pe';
  assert.ok(postureCut(id,4,4.001) && postureCut(id,5,4));
  assert.ok(!postureCut(id,3.99,4) && !postureCut('dix-hallpike',2,3));
  const next=frameAt({id,progress:4.001});
  assert.ok(!next.meshes.some(m=>m.tag==='room' || m.tag==='examiner'));
  assert.deepEqual(next.limbs,frameAt({id,progress:5}).limbs);
});

test('a inspeção usa os dedos MHR do player e transporta só a cadeia editada',async()=>{
  const assets={base:await bytes('hm08'),rig:await bytes('manequim'),hand:await bytes('mhr-hand')};
  const {poseTransform,prepare,render}=inspectionScene({manual:true});
  const viewer=await loadExamSurfaces(assets),studio=await loadExamSurfaces({...assets,poseTransform});
  const skin=(scene,tag)=>scene.meshes.find(m=>m.material===1 && m.tag===tag).geometry.positions;
  const state={id:'tinel',side:-1,progress:1,guides:false};
  const rig=prepare(state),original=render(state,studio),web=frameAt(state,viewer);
  for(const tag of ['body','examiner']) {
    assert.equal(skin(original,tag).length,58936*3);
    assert.deepEqual(skin(original,tag),skin(web,tag));
  }
  const before=skin(original,'body').slice(),finger='left.f01',end='left.f02';
  const pivot=rig.patient.nodes[finger].p,tip=rig.patient.nodes[end].p;
  const variant=JSON.stringify({request:{role:'patient',code:finger,value:rig.patient.values[finger]+8}});
  const edited=prepare({...state,variant}),scene=render({...state,variant},studio);
  assert.equal(edited.accepted[finger],rig.patient.values[finger]+8);
  assert.deepEqual(edited.patient.nodes[finger].p,pivot);
  assert.ok(v3.length(v3.sub(edited.patient.nodes[end].p,tip))>.001);
  assert.deepEqual(edited.patient.nodes['left.f12'],rig.patient.nodes['left.f12']);
  assert.ok(skin(scene,'body').some((v,i)=>Math.abs(v-before[i])>.001));
  assert.deepEqual(skin(scene,'examiner'),skin(web,'examiner'));
  prepare(state);
  assert.deepEqual(skin(render(state,studio),'body'),before);
});
