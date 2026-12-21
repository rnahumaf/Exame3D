import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { frameAt, loadExamSurfaces } from '../src/index.js';
import { penetrationCheck } from '../src/exame-fisico/skin-contact.js';
import { COUCH } from '../src/manobras-vestibulares/patient.js';

async function bytes(name) {
  const file=await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url));
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
}
const surfaces=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),hand:await bytes('mhr-hand')});
const parts=(scene,material)=>scene.meshes.filter(m=>m.material===material);

test('as duas costuras do punho permanecem fechadas nas duas resoluções',()=>{
  const [skin]=parts(frameAt({id:'phalen',progress:1},surfaces),1);
  const {indices,motionIndices,positions,colors,detail}=skin.geometry;
  assert.equal(colors.length,positions.length);
  assert.equal(detail.length,positions.length/3*4);
  for(const triangles of [indices,motionIndices]) {
    const unmatched=new Set();
    for(let i=0;i<triangles.length;i++) {
      const a=triangles[i],b=triangles[i%3===2?i-2:i+1];
      if(unmatched.delete(b*65536+a))continue;
      assert.notEqual(a,b);
      assert.ok(!unmatched.has(a*65536+b));
      unmatched.add(a*65536+b);
    }
    assert.equal(unmatched.size,0);
  }
});

test('as duas pessoas usam a mesma pele, com poses, roupas e fios independentes',()=>{
  for(const [id,progress] of [['hawkins-kennedy',1],['rotacao-externa',1],['rotacao-externa-passiva',3]]) {
    for(const side of [-1,1]) {
      const scene=frameAt({id,side,progress},surfaces);
      const [a,b]=parts(scene,1).map(m=>m.geometry);
      assert.equal(a.positions.length,58936*3);
      assert.equal(a.indices,b.indices);
      assert.equal(a.detail,b.detail);
      assert.notEqual(a.positions,b.positions);
      assert.equal(a.indices.length,58934*6);
      assert.equal(a.motionIndices.length,171204);
      assert.equal(parts(scene,4).length,4);
      assert.equal(parts(scene,2).length,2);
      assert.equal(parts(scene,3).length,2);
      for(const {geometry:g,material} of scene.meshes) {
        if(material==null) continue;
        assert.ok(g.positions.every(Number.isFinite) && g.normals.every(Number.isFinite),id);
        for(const indices of [g.indices,g.motionIndices].filter(Boolean)) {
          assert.ok(indices instanceof Uint16Array && indices.every(i=>3*i<g.positions.length));
        }
      }
      // The overlay belongs to the patient's selected sleeve.
      const shirt=parts(scene,4)[0].geometry;
      let peak=0;
      for(let j=0;j<shirt.colors.length;j+=3) if(shirt.colors[j]>shirt.colors[peak])peak=j;
      assert.ok(shirt.colors[peak]>100 && shirt.detail[peak/3*4]*side>0,id);
    }
  }
  const alone=frameAt({id:'hawkins-kennedy',progress:1,examiner:false},surfaces);
  assert.equal(parts(alone,1).length,1);
  assert.equal(parts(alone,4).length,2);
  assert.equal(parts(frameAt({id:'lachman',progress:1},surfaces),0).filter(m=>m.tag==='patient').length,0);
});

test('a roupa e os dois tênis respeitam a superfície da maca nas poses vestibulares',()=>{
  const {center:c,size:s}=COUCH,top=c[1]+s[1]/2;
  for(const [id,progress] of [['dix-hallpike',0],['dix-hallpike',1.5],['dix-hallpike',2],['dix-hallpike',5],['epley',3]]) {
    const scene=frameAt({id,progress,elapsed:.05},surfaces);
    const garments=[...parts(scene,0),...parts(scene,4)];
    assert.equal(garments.length,3);
    let nearest=Infinity;
    for(const {geometry:{positions:p,indices}} of garments) {
      for(const i of indices) {
        if(Math.abs(p[3*i]-c[0])>s[0]/2 || Math.abs(p[3*i+2]-c[2])>s[2]/2) continue;
        nearest=Math.min(nearest,p[3*i+1]-top);
      }
    }
    assert.ok(nearest>=0 && nearest<.003,id+' '+progress+' / '+nearest);
  }
});

test('o braço não atravessa a pele durante a elevação ou a volta à posição sentada',()=>{
  const {indices,positions}=parts(frameAt({id:'epley'},surfaces),1)[0].geometry;
  const quads=Uint16Array.from({length:indices.length/6*4},(_,i)=>indices[(i>>2)*6+[0,1,2,5][i%4]]);
  const crossed=penetrationCheck({positions,indices,quads});
  for(const progress of [3.45,3.5,3.55,3.6,3.65,3.7,3.75]) {
    frameAt({id:'epley',progress,elapsed:.05},surfaces);
    assert.equal(crossed(positions),false,'Epley '+progress);
  }
  for(const side of [-1,1]) {
    for(const progress of [0,.5,1,1.5,2]) {
      frameAt({id:'hawkins-kennedy',side,progress,elapsed:.05},surfaces);
      assert.equal(crossed(positions),false,'Hawkins '+side+' / '+progress);
    }
  }
});
