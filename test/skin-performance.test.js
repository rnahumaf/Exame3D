import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { frameAt, loadExamSurfaces } from '../src/index.js';
import { GripSkin } from '../src/exame-fisico/grip-skin.js';
import { handAngles, handAsset } from '../src/exame-fisico/mhr-hand.js';
import { m4 } from '../src/manobras-vestibulares/math.js';

const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;
const hand=await bytes('mhr-hand');

test('A grade densa mantém o desempate, o sinal e a ordem dos vértices após reindexar',()=>{
  const positions=[],normals=[];
  for(let i=0;i<400;i++) {
    positions.push(.001+.0007*(i%20),.001+.0007*Math.floor(i/20),0);
    normals.push(0,0,1);
  }
  positions.push(...positions.slice(0,3),.227,.227,.227,-.227,-.227,-.227);
  normals.push(0,0,-1,1,0,0,0,1,0);
  const mesh={positions:Float32Array.from(positions),normals:Float32Array.from(normals),indices:new Uint16Array()};
  const field=new GripSkin(mesh);
  field.index(mesh,[0,0,0]);
  assert.deepEqual(field.near,Array.from({length:403},(_,j)=>3*j));
  const [x,y]=mesh.positions;
  assert.equal(field.sample(x,y,.002),-.002);
  assert.equal(field.z,-1);
  assert.equal(field.sample(x,y,-.003),.003);
  assert.equal(field.sample(.227,.227,.227),Math.sqrt(3*(mesh.positions.at(-6)-.227)**2));
  field.index(mesh,[.3,.3,.3]);
  assert.deepEqual(field.near,[1203]);
  assert.equal(field.sample(x,y,0),Infinity);
});

test('A busca em células vizinhas mede o triângulo mesmo após uma compressão da pele',()=>{
  const mesh={
    positions:Float32Array.of(.024,.024,.020,.032,.024,.020,.024,.032,.020),
    normals:Float32Array.of(0,0,1,0,0,1,0,0,1),
    indices:Uint16Array.of(0,1,2),
  };
  const field=new GripSkin(mesh);
  field.index(mesh,[0,0,0]);
  assert.equal(field.sample(.026,.026,.018),.018-mesh.positions[2]);
  for(let k=2;k<9;k+=3)mesh.positions[k]-=.003;
  assert.equal(field.sample(.026,.026,.018),.018-mesh.positions[2]);
});

test('A correção MHR acompanha a rotação e ignora deformações anteriores do contato',()=>{
  const asset=handAsset(hand);
  const out=new Float32Array(asset.base.length);
  const reference=out.slice();
  const turns=handAngles(key=>key==='grip'?46:0,()=>0);
  const control={wrist:m4.identity(),turns};
  asset.pose(out,0,'left',control);
  out.fill(NaN);
  control.wrist=m4.translation(.08,.12,-.09);
  asset.pose(out,0,'left',control);
  asset.pose(reference,0,'left',control);
  assert.deepEqual(out,reference);
  turns.thumb1[1]+=.001;
  asset.pose(out,0,'left',control);
  assert.notDeepEqual(out,reference);
  asset.pose(out,0,'right',control);
  asset.pose(out,0,'left',control);
  const fresh=new Float32Array(out.length);
  asset.pose(fresh,0,'left',control);
  assert.deepEqual(out,fresh);
});

test('Arrastar e voltar à pinça reproduz todas as posições e normais nas duas peles',async()=>{
  const surfaces=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),hand});
  const pose=(id,progress,side)=>frameAt({id,progress,side,elapsed:0,guides:false,room:false},surfaces)
    .meshes.filter(mesh=>mesh.material===1).map(mesh=>mesh.geometry);
  const initial=pose('finkelstein',1.75,1).map(({positions,normals})=>[positions.slice(),normals.slice()]);
  assert.equal(initial.length,2);
  pose('gaveta-anterior',1.5,-1);
  pose('finkelstein',1.25,-1);
  const result=pose('finkelstein',1.75,1);
  for(const [i,{positions,normals}] of result.entries()) {
    assert.deepEqual(positions,initial[i][0]);
    assert.deepEqual(normals,initial[i][1]);
  }
});
