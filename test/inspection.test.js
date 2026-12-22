import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {controls,inputsFor,inspectPose} from '../src/inspection-pose.js';
import {inspectionScene} from '../src/inspection-scene.js';
import {loadExamSurfaces} from '../src/exame-fisico/exam-surfaces.js';
import {m4,v3,RAD} from '../src/manobras-vestibulares/math.js';
import {OrbitCamera} from '../src/manobras-vestibulares/engine.js';
import {turnView,viewPlane} from '../src/selection-orbit.js';

const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;
const {poseTransform,prepare,render}=inspectionScene();
const inputs={};
const surfaces=await loadExamSurfaces({
  base:await bytes('hm08'),rig:await bytes('manequim'),
  poseTransform(role,...args) {
    inputs[role]??=args;
    return poseTransform(role,...args);
  },
});
function frame(id,edits={},side=-1) {
  delete inputs.examiner;
  delete inputs.patient;
  const state={id,side,progress:1,guides:false,variant:JSON.stringify(edits)};
  const channels=prepare(state);
  const scene=render(state,surfaces);
  const skin=tag=>scene.meshes.find(m=>m.tag===tag && m.material===1)?.geometry.positions.slice();
  return {...channels,patientSkin:skin('body'),examinerSkin:skin('examiner')};
}
const distance=(a,b)=>v3.length(v3.sub(a,b));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7, a+' ≠ '+b);

test('as duas câmeras giram no ponto selecionado mesmo após deslocamento, zoom e troca de articulação',()=>{
  const camera=new OrbitCamera(null);
  const center=[.1,.9,.2], view={yaw:.4,pitch:.1,x:.21,y:-.15};
  camera.pan(80,-65,780);
  camera.zoom(.7);
  const flat=p=>{
    const [x,y]=viewPlane(view)(v3.sub(p,center));
    return [x+view.x,y+view.y];
  };
  const perspective=p=>m4.point(m4.lookAt(camera.eye(),camera.target,camera.up),p);
  for(const pivot of [[.25,1.36,.5],[-.24,.85,.17]]) {
    camera.pivot=()=>pivot;
    const a=flat(pivot), b=perspective(pivot), other=perspective(center);
    for(const [dx,dy] of [[.71,.5],[-.24,1.6],[1.7,-2]]) {
      turnView(view,dx,dy,center,pivot);
      camera.orbit(dx,dy);
      near(distance(flat(pivot),a),0);
      near(distance(perspective(pivot),b),0);
      assert.ok(distance(perspective(center),other)>.01);
    }
  }
});

test('cada um dos 58 pontos dos dois personagens oferece os três eixos locais e mantém os controles de preensão',()=>{
  for(const [id,side] of [['gaveta-anterior',-1],['gaveta-posterior',1],['jobe',1],['epley',-1]]) {
    const view=frame(id,{},side);
    for(const [role,args] of Object.entries(inputs)) {
      const rig=view[role];
      assert.equal(Object.keys(rig.nodes).length,58);
      assert.equal(Object.keys(rig.values).length,178);
      for(const joint of Object.values(controls)) {
        const node=rig.nodes[joint.id];
        assert.deepEqual(joint.fields.map(f=>f.axis),['X','Y','Z']);
        assert.equal(node.axes.length,3);
        for(let i=0;i<3;i++){
          near(v3.length(node.axes[i]),1);
          near(v3.dot(node.axes[i],node.axes[(i+1)%3]),0);
        }
        for(const {code,axis} of inputsFor(joint)) {
          const [lo,hi]=rig.ranges[code], v=rig.values[code];
          const step=Math.min(5,Math.max(v-lo,hi-v));
          assert.ok(step>0,code);
          const requested=v+(hi-v<step?-step:step);
          assert.ok(requested>=lo && requested<=hi,code);
          const after=inspectPose(...args,{[code]:requested}).rig;
          near(after.values[code],requested);
          // A terminal phalanx can turn on its own axis with a fixed tip.
          if(axis==='Y' && (joint.fine || joint.id.endsWith('.hallux'))) {
            assert.ok(distance(after.nodes[joint.id].axes[0],node.axes[0])>.01,code);
          } else assert.notDeepEqual(after.paths,rig.paths,id+' · '+role+' · '+code);
        }
      }
    }
  }
});

test('o cotovelo transporta a mão, a outra pessoa fica estável e restaurar recompõe a pele',()=>{
  const id='gaveta-anterior',from=frame(id);
  const after=frame(id,{examiner:{'right.elbow':62,'left.f11':48}});
  const a=from.examiner.nodes,b=after.examiner.nodes;
  assert.deepEqual(a['left.wrist'],b['left.wrist']);
  assert.ok(distance(a['right.wrist'].p,b['right.wrist'].p)>.04);
  near(distance(a['right.wrist'].p,a['right.ip'].p),distance(b['right.wrist'].p,b['right.ip'].p));
  assert.deepEqual(after.patient,from.patient);
  assert.deepEqual(after.patientSkin,from.patientSkin);
  assert.ok(after.examinerSkin.some((v,i)=>Math.abs(v-from.examinerSkin[i])>.03));
  assert.deepEqual(frame(id).examinerSkin,from.examinerSkin);
});

test('limites acoplados, orientação da pelve e rotação do ombro com abdução de 90°',()=>{
  frame('gaveta-anterior');
  const pose=edits=>inspectPose(...inputs.patient,edits);
  const {rig}=pose({'right.wFlex':73,'left.knee':2,'left.tibR':45});
  assert.deepEqual(rig.ranges['right.wDev'],[-12,12]);
  assert.deepEqual(rig.ranges['left.tibR'],[-5,5]);
  near(rig.values['left.knee'],2);
  near(rig.values['left.tibR'],5);
  const original=inputs.patient[0].pelvisFrame;
  const turned=pose({'pelvis.turn':9}).skeleton.pelvisFrame;
  near(distance(m4.mul(original,m4.ry(9*RAD)),turned),0);
  frame('jobe');
  const base=inputs.patient[0].limbs[-1].shoulder;
  const start=pose({}).rig.values;
  near(start['right.shA'],90);
  const moved=pose({'right.shR':start['right.shR']+5}).skeleton.limbs[-1].shoulder;
  near(distance(m4.mul(base,m4.ry(-5*RAD)),moved),0);
});

test('a abertura e a flexão da MCF preservam o metacarpo e as falanges',()=>{
  frame('gaveta-anterior');
  for(const args of Object.values(inputs))for(const prefix of ['right.','left.']) {
    const pose=values=>inspectPose(...args,Object.fromEntries(Object.entries(values).map(([k,v])=>[prefix+k,v]))).rig;
    const p=(rig,node)=>rig.nodes[prefix+node].p;
    const start=pose({mcp:0}),bent=pose({mcp:30});
    assert.equal(start.nodes[prefix+'mcp'].axes.length,3);
    assert.equal(start.nodes[prefix+'base'].axes.length,3);
    assert.ok(!Object.hasOwn(start.values,prefix+'lateral'));
    assert.deepEqual(p(pose({mcp:0,lateral:30}),'ip'),p(start,'ip'));
    for(const joint of ['wrist','base','mcp'])assert.deepEqual(p(start,joint),p(bent,joint));
    near(distance(p(start,'ip'),p(bent,'ip')),2*.034*Math.sin(15*RAD));
    const max=pose({open:999,mcp:999,ip:999});
    const min=pose({open:-999,mcp:-999});
    near(min.values[prefix+'mcp'],0);
    near(max.values[prefix+'mcp'],65);
    for(const [rig,angle] of [[start,0],[bent,30],[max,65],[min,0]]) {
      const a=v3.normalize(v3.sub(p(rig,'mcp'),p(rig,'base')));
      const b=v3.normalize(v3.sub(p(rig,'ip'),p(rig,'mcp')));
      near(v3.dot(a,b),Math.cos(angle*RAD));
    }
    for(const rig of [start,bent,max,min]) {
      near(distance(p(rig,'base'),p(rig,'mcp')),.046);
      near(distance(p(rig,'mcp'),p(rig,'ip')),.034);
      const ray=rig.paths.find(path=>path[0]===p(rig,'base'));
      near(distance(p(rig,'ip'),ray[3]),.021);
    }
    assert.ok(max.values[prefix+'open']-min.values[prefix+'open']>=62-1e-7);
  }
});

test('Livre só amplia os ângulos escolhidos no quadro local, sem alterar o catálogo',()=>{
  const id='gaveta-anterior', original=frame(id);
  const edits={'left.mcp':85,'left.ip':150,'right.elbow':168,'right.f00':115,'left.grip':140};
  const free=['left.mcp','right.elbow','right.f00','left.hand','unknown'];
  const extended=frame(id,{examiner:{...edits,free}});
  const r=extended.examiner;
  for(const code of ['right.elbow','right.f00'])near(r.values[code],edits[code]);
  near(r.values['left.mcp'],85);
  near(r.values['left.ip'],r.ranges['left.ip'][1]);
  near(r.values['left.grip'],100);
  assert.deepEqual(extended.patientSkin,original.patientSkin);
  const locked=frame(id,{examiner:edits}).examiner;
  for(const key of Object.keys(edits))near(locked.values[key],locked.ranges[key][1]);
  assert.ok(distance(locked.nodes['left.ip'].p,r.nodes['left.ip'].p)>.004);
  const restored=frame(id);
  assert.deepEqual(restored.examinerSkin,original.examinerSkin);
  assert.deepEqual(restored.examiner,original.examiner);
});

test('na gaveta anterior a MCF fecha a pinça até a posição de 65° do modo Livre',()=>{
  for(const side of [-1,1]) {
    const prefix=side<0?'left.':'right.';
    const key=prefix+'mcp';
    let last=Infinity;
    for(const mcp of [0,15,30,45,65]) {
      const {examiner:r}=frame('gaveta-anterior',{examiner:{[key]:mcp}},side);
      const tip=r.paths.find(path=>path[0]===r.nodes[prefix+'base'].p)[3];
      const gap=distance(tip,r.nodes[prefix+'f00'].p);
      assert.ok(gap<last);
      last=gap;
      if(mcp===65){
        const trial=frame('gaveta-anterior',{examiner:{[key]:mcp,free:[key]}},side);
        assert.deepEqual(r.nodes,trial.examiner.nodes);
      }
    }
  }
});

test('o coxim tenar se liga ao punho sem entalhe na gaveta com o polegar alinhado e em meia flexão',()=>{
  const {dot,sub}=v3;
  for(const side of [-1,1])for(const mcp of [0,15,25,32.5]) {
    const key=side<0?'left.mcp':'right.mcp';
    const {examinerSkin:skin}=frame('gaveta-anterior',{examiner:{[key]:mcp}},side);
    const w=inputs.examiner[0].limbs[-side].wrist,origin=w.slice(12,15);
    // Scan the radial-palmar profile along the first metacarpal in
    // 5 mm slices, independent of camera, mesh density and handedness.
    const ridge=Array(10).fill(-Infinity);
    for(let i=0;i<skin.length;i+=3) {
      const d=sub(skin.subarray(i,i+3),origin);
      if(v3.length(d)>.1)continue;
      const x=-side*dot(d,w.slice(0,3)),y=-dot(d,w.slice(4,7)),z=dot(d,w.slice(8,11));
      const radial=(x+z)*Math.SQRT1_2, offset=(x-z)*Math.SQRT1_2;
      if(offset<-.002 || offset>.020)continue;
      const bin=Math.round((.9*y+.436*radial)/.005)-4;
      if(bin>=0 && bin<ridge.length)ridge[bin]=Math.max(ridge[bin],.9*radial-.436*y);
    }
    assert.ok(ridge[0]>.023 && ridge[4]>.030 && ridge[7]>.036);
    for(let i=1;i<ridge.length;i++) {
      const rise=ridge[i]-ridge[i-1];
      assert.ok(rise>-.001 && rise<.005,[side,mcp,i,rise].join(' '));
    }
  }
});
