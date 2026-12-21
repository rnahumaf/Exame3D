import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { catalog, generate, describe, frameAt, exportGLB, loadBodySurfaces } from '../src/index.js';

const bytes = await readFile(new URL('../src/exame-fisico/manequim.glb', import.meta.url));

test('rig e contatos finitos nos dois lados, inclusive entre etapas', async () => {
  const surfaces = await loadBodySurfaces({bytes});
  assert.equal(catalog.length, 34);
  for (const {id, steps, sides} of catalog) {
    for (const side of sides.length ? [-1,1] : [-1]) {
      for (let progress = 0; progress <= steps.length - 1; progress += .5) {
        const scene = frameAt({id, side, progress, elapsed: progress ? 1/30 : 0}, surfaces);
        assert.ok(scene.meshes.some(m => m.tag === 'body' && m.geometry.positions));
        for (const {matrix, geometry} of scene.meshes) {
          assert.ok(matrix.every(Number.isFinite), id);
          if (!geometry.positions) continue;
          assert.ok(geometry.positions.every(Number.isFinite), id);
          assert.ok(geometry.normals.every(Number.isFinite), id);
        }
      }
    }
  }
});

test('cores independentes e deformação reversível só no tecido', async () => {
  const test = {id: 'neer', progress: .7};
  const body = surfaces => frameAt(test, surfaces).meshes.find(m => m.tag === 'body').geometry;
  const base = await loadBodySurfaces({bytes});
  const a = body(base);
  const initial = a.positions.slice();
  const b = body(await loadBodySurfaces({bytes, fit:'tight', colors:{patient:{shirt:'#cb3725'}}}));
  let change = 0;
  for (let i=0; i<initial.length; i++) {
    if (Math.floor(a.detail[4*Math.floor(i/3)+3]) !== 2) assert.equal(initial[i], b.positions[i]);
    else change = Math.max(change, Math.abs(initial[i] - b.positions[i]));
  }
  assert.ok(change > .001 && change < .013);
  assert.notDeepEqual(a.colors, b.colors);
  frameAt({...test, progress: .6}, base);
  base.advance(1/60);
  const animated = frameAt({...test, elapsed: 1/60}, base).meshes.find(m => m.tag === 'body').geometry;
  assert.notDeepEqual(initial, animated.positions);
  assert.deepEqual(initial, body(base).positions);
});

test('o agente recusa perfis, parâmetros e posições não suportados', async () => {
  for (const request of [{pose:{elbow:190}}, {pose:{extra:2}}, {id:'epley',side:'E'}, {id:'neer',progress:5},
    {id:'neer',examiner:true}, {id:'dix-hallpike',pose:{}}, {id:'neer',extra:0}]) assert.throws(()=>describe(request));
  for (const request of [{pose:{shA:-10,elbow:90}}, {profile:'future',pose:{}}, {pose:{},fit:'unknown'},
    {pose:{},colors:{patient:{shirt:'#000'}}}]) await assert.rejects(generate(request,bytes));
});

test('GLB autônomo inclui apenas as superfícies visíveis e os dois papéis quando aplicável', async () => {
  for (const [request, names] of [[{pose:{elbow:90}},['patient']], [{id:'hawkins-kennedy',progress:1},['patient','examiner']],
    [{id:'dix-hallpike',progress:2},['patient']]]) {
    const glb = exportGLB(await generate(request,bytes));
    const data = new DataView(glb.buffer);
    assert.equal(data.getUint32(0,true),0x46546c67);
    assert.equal(data.getUint32(8,true),glb.length);
    const length = data.getUint32(12,true);
    const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20,20+length)));
    assert.deepEqual(gltf.nodes.map(node => node.name),names);
    assert.equal(gltf.buffers[0].byteLength, glb.length - length - 28);
    for (const view of gltf.bufferViews) {
      assert.equal(view.byteOffset%4,0);
      assert.ok(view.byteOffset + view.byteLength <= gltf.buffers[0].byteLength);
    }
    for (const mesh of gltf.meshes) {
      const {indices, attributes} = mesh.primitives[0];
      const count = gltf.accessors[attributes.POSITION].count;
      assert.equal(gltf.accessors[attributes.COLOR_0].count,count);
      const accessor = gltf.accessors[indices];
      const start = 28 + length + gltf.bufferViews[accessor.bufferView].byteOffset;
      assert.ok(new Uint16Array(glb.buffer, start, accessor.count).every(i => i < count));
    }
  }
});
