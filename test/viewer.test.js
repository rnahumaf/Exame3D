import test from 'node:test';
import assert from 'node:assert/strict';
import { poseStream } from '../src/exame-fisico/pose-stream.js';
import { frameAt } from '../src/exame-fisico/runtime.js';
import { dressView } from '../src/inspection-overlay.js';
import { SceneRenderer } from '../src/manobras-vestibulares/engine.js';

function streamAt(id,progress=0) {
  const state={id,progress,side:-1,examiner:true,playing:true,speed:1};
  const worker={postMessage(data){this.request=data;}};
  const stream=poseStream(()=>{},assert.fail,worker);
  const view=time=>stream.view({...state,progress:time},6,false);
  assert.equal(view(progress),null);
  const known=new Set();
  function send(value,ids=[0]) {
    const parts=ids.map(id=>{
      const base=known.has(id)?undefined:{
        tag:id===1?'examiner':'body',material:id<2?1:4,geometry:{indices:new Uint16Array([0,1,2])},
      };
      known.add(id);
      return {id,base,positions:new Float32Array(9).fill(value),normals:new Float32Array(9).fill(-value),
        colors:new Uint8Array(9).fill(value)};
    });
    worker.onmessage({data:{parts,channels:{value}}});
  }
  return {view,send,worker};
}

test('o modo de compatibilidade e a malha de inspeção acompanham os mesmos intervalos',()=>{
  const {view,send}=streamAt('hawkins-kennedy');
  send(2,[0,1,2]);
  const skin=view(0).patient();
  const [study]=dressView([skin],{patient:{clothes:false}});
  send(10,[0,1,2]);
  assert.equal(skin.geometry.colors[0],2);
  const mid=view(1/32);
  assert.equal(mid.patient(),skin);
  assert.equal(mid.examiner().geometry.positions[0],6);
  assert.equal(mid.channels.fraction,.5);
  assert.equal(study.geometry.normals[0],-6);
  assert.equal(study.geometry.colors,null);
  assert.equal(skin.geometry.positions[0],6);
  send(18,[0,3]);
  const next=view(3/32);
  assert.equal(next.examiner(),undefined);
  assert.equal(study.geometry.positions[0],14);
  const scene={meshes:[]};
  next.dress(scene);
  assert.equal(scene.meshes.length,1);
  assert.equal(scene.meshes[0].geometry.positions[0],18);
});

test('preparar o examinador preserva o alvo sem interpolar a pele na CPU',()=>{
  const geometry={get positions(){assert.fail('a leitura materializou os vértices antes do desenho');}};
  let target;
  const scene=frameAt({id:'hawkins-kennedy',progress:.5},{
    advance(){},
    patient:()=>({tag:'body',geometry}),
    examiner(...args){
      target=args.at(-1).target;
      return {tag:'examiner',geometry:{}};
    },
  });
  assert.equal(target,geometry);
  assert.ok(scene.meshes.some(mesh=>mesh.tag==='examiner'));
});

test('o corte de Ottawa zera a inércia e troca o corpo e o esqueleto juntos',()=>{
  const {view,send,worker}=streamAt('ottawa-tornozelo-pe',4);
  send(1,[0,1,2]);
  const before=view(4);
  assert.equal(worker.request.elapsed,0);
  send(9,[0,3]);
  assert.equal(before.patient().geometry.positions[0],1);
  assert.equal(before.patient().geometry.colors[0],1);
  assert.ok(before.examiner());
  const cut=view(4.001);
  assert.equal(cut.patient().geometry.positions[0],9);
  assert.equal(cut.examiner(),undefined);
  assert.equal(cut.channels.from.value,9);
  assert.equal(cut.channels.fraction,0);
});

test('WebGL envia apenas a nova amostra e descarta a resposta anterior a um salto',()=>{
  const {view,send}=streamAt('hawkins-kennedy');
  const uploads=[];
  const renderer=Object.create(SceneRenderer.prototype);
  renderer.gl={
    createBuffer:()=>({}),bindBuffer(){},
    bufferData(target,data){uploads.push(data[0]);},
    bufferSubData(target,offset,data){uploads.push(data[0]);},
  };
  const cache={};
  function draw(time) {
    const g=view(time).patient().geometry;
    renderer.sampleBuffers(cache,g.samples);
  }
  send(1);
  draw(0);
  send(2);
  draw(1/32);
  draw(3/64);
  assert.deepEqual(uploads,[1,-1,2,-2]);
  send(3);
  draw(3/32);
  assert.deepEqual(uploads,[1,-1,2,-2,3,-3]);
  assert.equal(view(2),null);
  send(4);
  assert.equal(view(2),null);
  send(9);
  draw(2);
  assert.equal(cache.fraction,0);
  assert.deepEqual(uploads.slice(6),[9,-9]);
});

test('arrastar usa a grade original e nunca mistura lados, velocidades ou edições',()=>{
  const worker={postMessage(data){this.job=data;this.posts++;},posts:0};
  const stream=poseStream(()=>{},assert.fail,worker);
  const state={id:'jobe',side:-1,examiner:true,speed:1,playing:true};
  const view=progress=>stream.view({...state,progress},2,false);
  let first=true;
  const send=()=>{
    const positions=new Float32Array(9).fill(worker.job.progress);
    worker.onmessage({data:{parts:[{id:0,positions,normals:positions,
      base:first?{tag:'body',material:1,geometry:{}}:undefined}]}});
    first=false;
  };
  assert.equal(view(0),null);
  for(let i=0;i<=32;i++){
    assert.equal(worker.job.progress,i/16);
    send();
    assert.equal(view(i/16).patient().geometry.positions[0],i/16);
  }
  Object.assign(state,{playing:false,scrubbing:true});
  for(const t of [.01,1.59,1.01,2,.375,0]){
    const skin=view(t);
    assert.equal(skin.time,t);
    assert.equal(skin.patient().geometry.positions[0],Math.fround(t));
  }
  assert.equal(worker.posts,33);
  for(const other of [{side:1},{speed:2},{examiner:false},{variant:'{"patient":{"left.f01":3}}'}]){
    Object.assign(state,other);
    assert.equal(view(0),null);
    assert.equal(worker.job.elapsed,0);
    send();
  }
});

test('um arraste a frio mostra o instante já calculado e termina na posição solicitada',()=>{
  const worker={postMessage(job){this.job=job;}};
  const stream=poseStream(()=>{},assert.fail,worker);
  const state={id:'apley',side:-1,examiner:true,speed:1,scrubbing:true};
  const view=progress=>stream.view({...state,progress},4,false);
  assert.equal(view(.23),null);
  assert.equal(view(.51),null);
  worker.onmessage({data:{parts:[],channels:{}}});
  assert.equal(view(.69).time,.23);
  assert.equal(worker.job.progress,.69);
  state.scrubbing=false;
  assert.equal(view(.8),null);
  worker.onmessage({data:{parts:[],channels:{}}});
  assert.equal(view(.8),null);
  assert.equal(worker.job.progress,.8);
  worker.onmessage({data:{parts:[],channels:{}}});
  assert.equal(view(.8).time,.8);
});

test('as duas bordas dos fios recuperam cada vetor sem perda, inclusive no retrocesso',()=>{
  const worker={postMessage(job){this.job=job;}};
  const stream=poseStream(()=>{},assert.fail,worker);
  const view=progress=>stream.view({id:'phalen',side:1,speed:1,playing:true,progress},1,false);
  assert.equal(view(0),null);
  for(let i=0;i<3;i++){
    const positions=new Float32Array([i,2,3,4,5,-i]);
    worker.onmessage({data:{parts:[{id:1,ribbon:true,positions,normals:positions,
      base:i?undefined:{geometry:{},material:3}}]}});
    view(i/16);
  }
  for(const t of [1.5,.5,2]){
    const scene={meshes:[]};
    view(t/16).dress(scene);
    const expected=new Float32Array([t,2,3,t,2,3,4,5,-t,4,5,-t]);
    assert.deepEqual(scene.meshes[0].geometry.positions,expected);
    assert.deepEqual(scene.meshes[0].geometry.normals,expected);
  }
});
