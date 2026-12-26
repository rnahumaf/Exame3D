import test from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCamera, SceneRenderer, SoftwareRenderer } from '../src/manobras-vestibulares/engine.js';
import { m4 } from '../src/manobras-vestibulares/math.js';

test('a pinça usa o primeiro movimento e a órbita continua com o dedo restante',()=>{
  const listeners={};
  const canvas={
    addEventListener(name,f){listeners[name]=f;},focus(){},setPointerCapture(){},
  };
  const event=(type,pointerId,clientX,clientY=0)=>listeners[type]({pointerType:'touch',pointerId,clientX,clientY});
  let changes=0;
  const camera=new OrbitCamera(canvas,()=>changes++);
  const {radius,azimuth}=camera;
  event('pointerdown',1,0);
  event('pointerdown',2,100);
  event('pointermove',2,200);
  assert.equal(camera.radius,radius/2);
  event('pointermove',1,100);
  assert.equal(camera.radius,radius);
  event('pointerup',2,200);
  event('lostpointercapture',2,200);
  event('pointermove',1,110);
  assert.equal(camera.azimuth,azimuth-.06);
  event('pointermove',1,110);
  event('pointercancel',1,110);
  event('pointermove',1,120);
  assert.equal(changes,3);
  camera.zoom(.001);
  camera.zoom(.5);
  assert.equal(changes,4);
  assert.equal(camera.radius,.53);
});

test('o retrocesso reutiliza a extremidade comum e os passos exatos alternam dois buffers',()=>{
  const renderer=Object.create(SceneRenderer.prototype),cache={},uploads=[];
  let buffers=0;
  renderer.gl={
    createBuffer:()=>({id:++buffers}),bindBuffer(){},
    bufferData(target,data){uploads.push(data[0]);},
    bufferSubData(target,offset,data){uploads.push(data[0]);},
  };
  const sample=i=>({token:{},positions:new Float32Array([i]),normals:new Float32Array([-i])});
  const [a,b,c]=[1,2,3].map(sample);
  const draw=(from,to=from,fraction=0)=>renderer.sampleBuffers(cache,{from,to,fraction});
  draw(b,c,.3);
  draw(a,b,.7);
  assert.deepEqual(uploads,[2,-2,3,-3,1,-1]);
  assert.equal(cache.start.token,a.token);
  assert.equal(cache.end.token,b.token);
  draw(b);
  draw(a);
  draw(c);
  draw(a);
  assert.equal(cache.start.token,a.token);
  assert.deepEqual(uploads,[2,-2,3,-3,1,-1,3,-3]);
  assert.equal(buffers,4);
});

test('o mapa de contato usa os mesmos índices e posições sem buscar atributos de iluminação',()=>{
  const renderer=Object.create(SceneRenderer.prototype);
  const log=[];
  renderer.attributes={p:0,pNext:1,n:2,nNext:3,tint:4,detail:5};
  renderer.uniforms={uModel:'model',uFraction:'fraction'};
  renderer.gl={
    disableVertexAttribArray(){},enableVertexAttribArray(){},
    bindBuffer(target,buffer){log.push(buffer);},vertexAttribPointer(){},
    uniform1f(name,t){log.push(t);},
    uniformMatrix4fv(name,transpose,matrix){log.push(matrix);},
    drawElements(mode,count){log.push(count);},
  };
  renderer.geometry=g=>g;
  const matrix=m4.identity();
  const geometry={positions:'p0',end:{positions:'p1'},fraction:.375,indices:'full',count:90,motionCount:12};
  renderer.drawDepth([{matrix,geometry}]);
  assert.deepEqual(log,[.375,'p0','p1','full',matrix,90]);
});

test('a projeção dos anéis mede o canvas uma vez por desenho e acompanha o redimensionamento',t=>{
  const previous=globalThis.window;
  globalThis.window={devicePixelRatio:1};
  t.after(()=>{if(previous)globalThis.window=previous;else delete globalThis.window;});
  for(const Renderer of [SceneRenderer,SoftwareRenderer]){
    let reads=0,width=800;
    const renderer=Object.create(Renderer.prototype);
    renderer.canvas={getBoundingClientRect(){reads++;return {width,height:500};}};
    renderer.gl={viewport(){},depthMask(){},clearColor(){},clear(){},useProgram(){},
      uniform1f(){},uniform1i(){},uniformMatrix3fv(){},uniformMatrix4fv(){},uniform3fv(){}};
    renderer.uniforms={};
    renderer.ctx={setTransform(){},fillRect(){}};
    const camera=new OrbitCamera(null);
    renderer.draw([],camera);
    for(let i=0;i<1080;i++)renderer.project([i/1080,1,0]);
    assert.equal(reads,1);
    width=600;
    renderer.draw([],camera);
    const p=renderer.project(camera.target);
    assert.ok(Math.abs(p.x-300)<1e-8 && Math.abs(p.y-250)<1e-8 && p.visible);
    assert.equal(reads,2);
  }
});
