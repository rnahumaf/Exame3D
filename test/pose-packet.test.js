import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadExamSurfaces } from '../src/exame-fisico/exam-surfaces.js';
import { frameAt } from '../src/exame-fisico/runtime.js';
import {
  flattenPose, packetLayout, packetParts, packetReference, restoreNormals, unpackPose,
} from '../src/exame-fisico/pose-packet.js';

const asset=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;

test('diferenças de um bit no centro do cabelo não invalidam a referência nem alteram os quadros',()=>{
  const positions=new Float32Array([.45,.62,.11]);
  const make=x=>[{positions,tag:'patient',material:3,center:Float64Array.of(x,1,2)}];
  const chrome=make(.04224738702640589),node=make(.042247387026405896);
  const before=flattenPose(node);
  assert.notDeepEqual(before,flattenPose(chrome));
  assert.deepEqual(packetReference(node),packetReference(chrome));
  assert.deepEqual(flattenPose(node),before);
  assert.deepEqual(unpackPose(packetLayout(node),before)[0].center,node[0].center);
  const other=make(node[0].center[0]);
  other[0].positions=positions.slice();
  new Uint32Array(other[0].positions.buffer)[0]++;
  assert.notDeepEqual(packetReference(node),packetReference(other));
});

test('uma pose fria recupera todos os vetores do paciente e examinador, inclusive as duas bordas dos fios',async()=>{
  const surfaces=await loadExamSurfaces({base:await asset('hm08'),rig:await asset('manequim'),hand:await asset('mhr-hand')});
  const scene=frameAt({id:'hawkins-kennedy',progress:1,elapsed:0,guides:false},surfaces);
  const meshes=scene.meshes.filter(m=>m.material!=null);
  assert.deepEqual(new Set(meshes.map(m=>m.material)),new Set([0,1,2,3,4]));
  const parts=packetParts(scene),layout=packetLayout(parts);
  assert.deepEqual(layout,meshes.map(({material,tag,geometry})=>({
    material,tag,length:geometry.positions.length/(material===3?2:1),center:material===3,
  })));
  const data=flattenPose(parts);
  assert.equal(data.length,meshes.reduce((sum,{material,geometry:g})=>
    sum+(material===3?g.positions.length/2+6:g.positions.length*([0,2].includes(material)?2:1)),0));
  const decoded=unpackPose(layout,data);
  for(const [i,{geometry:g,material,center}] of meshes.entries()) {
    const part=decoded[i];
    assert.equal(part.positions.buffer,data.buffer);
    assert.equal('normals' in part,material===0 || material===2);
    if(part.normals)assert.equal(part.normals.buffer,data.buffer);
    const normals=restoreNormals(part,material,g.indices);
    if(material===3) {
      assert.deepEqual(part.center,Float64Array.from(center));
      for(const [line,source] of [[part.positions,g.positions],[normals,g.normals]]) {
        const expanded=new Float32Array(source.length);
        for(let a=0,b=0;a<line.length;a+=3,b+=6) {
          for(let k=0;k<3;k++)expanded[b+k]=expanded[b+k+3]=line[a+k];
        }
        assert.deepEqual(expanded,source);
      }
    } else {
      assert.deepEqual(part.positions,g.positions);
      assert.deepEqual(normals,g.normals);
    }
  }
});

test('o centro em precisão dupla mantém os bits em subarrays sem alinhamento de oito bytes',()=>{
  const center=new Float64Array([1,-0,Math.PI]);
  // A signalling NaN as Float32 is part of a finite Float64 coordinate.
  new Uint32Array(center.buffer)[0]=0x7fa12345;
  const parts=[{material:3,tag:'patient',positions:new Float32Array(27),center}];
  const data=flattenPose(parts),layout=packetLayout(parts);
  const block=new Float32Array(data.length+4);
  block.set(data,2);
  const view=block.subarray(2,2+data.length);
  const [part]=unpackPose(layout,view);
  assert.equal(part.positions.byteOffset,view.byteOffset);
  assert.notEqual(part.center.buffer,view.buffer);
  assert.deepEqual(new Uint32Array(part.center.buffer),new Uint32Array(center.buffer));
  assert.throws(()=>unpackPose(layout,view.subarray(1)));
  assert.throws(()=>unpackPose(layout,block));
});
