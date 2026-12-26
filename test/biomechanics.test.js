import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { frameAt } from '../src/exame-fisico/runtime.js';
import { loadExamSurfaces } from '../src/exame-fisico/exam-surfaces.js';
import { GripSkin } from '../src/exame-fisico/grip-skin.js';
import { handAsset } from '../src/exame-fisico/mhr-hand.js';

const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;

test('as duas mãos MHR apoiam a pele visível em preensões, compressão e suporte palmar',async()=>{
  const hand=await bytes('mhr-hand');
  const span=handAsset(hand).bind.length;
  const surfaces=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),hand});
  let field;
  for(const [id,progress,side] of [
    ['hawkins-kennedy',.5,-1],['gaveta-anterior',1,1],
    ['compressao-antepe',1,-1],['thessaly',1,-1],['windlass',1,-1],
  ]) {
    const scene=frameAt({id,progress,side,guides:false,room:false},surfaces);
    const [patient,examiner]=scene.meshes.filter(m=>m.material===1).map(m=>m.geometry);
    const p=examiner.positions;
    field??=new GripSkin(patient);
    for(const start of [p.length-2*span,p.length-span]) {
      // Measure after replacement and wrist smoothing, independently of
      // the original HM08 anchors and of the sparse solver witnesses.
      field.index(patient,p.slice(start,start+3));
      let min=Infinity,near=0;
      for(let i=start;i<start+span;i+=3) {
        const gap=field.sample(p[i],p[i+1],p[i+2]);
        min=Math.min(min,gap);
        if(gap<.002)near++;
      }
      assert.ok(min>-.0005 && min<.001 && near>=5,
        `${id} · distância mínima ${min*1000} mm, ${near} vértices em apoio`);
    }
  }
});
