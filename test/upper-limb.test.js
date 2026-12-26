import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { frameAt, loadExamSurfaces } from '../src/index.js';
import { m4, v3 } from '../src/manobras-vestibulares/math.js';
import { handAsset } from '../src/exame-fisico/mhr-hand.js';
import { bodyFrames } from '../src/exame-fisico/surface.js';
import { headFrames } from '../src/exame-fisico/head.js';
import { MANEUVERS, sample } from '../src/exame-fisico/data.js';
import { kinematics } from '../src/exame-fisico/rig.js';
import { tinelPulse } from '../src/exame-fisico/tinel.js';

const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;
const hand=await bytes('mhr-hand'), {bind,bones,groups}=handAsset(hand);
const surfaces=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),hand});
const distance=(a,b)=>v3.length(v3.sub(a,b));
const skin=(scene,index=0)=>scene.meshes.filter(m=>m.material===1)[index].geometry.positions;
function vertices(positions,side,accept) {
  const points=[],offset=positions.length-(side===1?2:1)*bind.length;
  for(let i=0;i<bind.length;i+=3) {
    if(accept(bind[i],bind[i+1],i/3))points.push(positions.slice(offset+i,offset+i+3));
  }
  assert.ok(points.length);
  return points;
}
const center=points=>v3.scale(points.reduce(v3.add,[0,0,0]),1/points.length);

test('Phalen aproxima os dorsos e a oração aproxima as palmas enquanto abaixa os punhos',()=>{
  for(const id of ['phalen','phalen-invertido']) {
    const prayer=id==='phalen-invertido';
    let lastGap=Infinity,lastHeight=Infinity;
    for(const progress of [0,.5,1]) {
      const scene=frameAt({id,progress},surfaces);
      const gap=Math.min(...vertices(skin(scene),1,(_,y)=>y<-.025).map(p=>p[0]));
      assert.ok(gap>=0 && gap<lastGap);
      if(progress===0)assert.ok(gap>.03);
      if(progress===1) {
        assert.ok(gap<.001);
        const wrist=scene.limbs[1].wrist;
        assert.ok((prayer?-1:1)*wrist[8]>.99);
        assert.ok((prayer?-1:1)*wrist[5]>.99);
        assert.ok(distance(scene.points.wrist,wrist.slice(12,15))<.05);
        assert.ok((prayer?1:-1)*(scene.points.hand[1]-scene.points.wrist[1])>.095);
      }
      if(prayer)assert.ok(scene.points.wrist[1]<lastHeight);
      lastGap=gap;
      lastHeight=scene.points.wrist[1];
    }
  }
});

test('a polpa do polegar fica na pinça de Finkelstein, dentro da mão em Eichhoff e fora em Cozen',()=>{
  for(const side of [-1,1])for(const id of ['finkelstein','eichhoff','cozen']) {
    const scene=frameAt({id,side,progress:2,examiner:false,guides:false},surfaces);
    const p=skin(scene),w=scene.limbs[side].wrist;
    const thumb=center(vertices(p,side,(x,y)=>x>.053 && y<-.096));
    const index=center(vertices(p,side,(x,y)=>x>.014 && x<.045 && y<-.151));
    const depth=v3.dot(v3.sub(thumb,index),w.slice(8,11));
    if(id==='finkelstein')assert.ok(distance(thumb,scene.points.thumb)<.012);
    if(id==='eichhoff')assert.ok(depth<-.012 && distance(thumb,index)<.035);
    if(id==='cozen')assert.ok(depth>.02 && scene.limbs[side].elbow[9]<-.95);
  }
});

test('o polegar e o médio do examinador mantêm a pinça durante o desvio de Finkelstein',()=>{
  const digit=name=>(x,y,i)=>bones[groups[0].joints[4*i]].name.startsWith(name);
  for(const side of [-1,1])for(const progress of [1,1.5,2]) {
    const scene=frameAt({id:'finkelstein',side,progress},surfaces);
    const thumb=vertices(skin(scene),side,digit('thumb'));
    for(const name of ['thumb','middle']) {
      const finger=vertices(skin(scene,1),side,digit(name));
      assert.ok(finger.some(a=>thumb.some(b=>Math.abs(a[0]-b[0])<.0015 &&
        distance(a,b)<.0015)),name+' / '+side+' / '+progress);
    }
  }
});

test('Tinel toca a prega do punho com o médio e conserva o apoio após a última batida',()=>{
  for(const reduced of [false,true]) {
    assert.equal(tinelPulse(1,reduced),1);
    for(const t of [1.5,1.75,2])assert.equal(tinelPulse(t,reduced),-1);
  }
  for(const side of [-1,1]) {
    let support;
    for(const progress of [1,1.5,2]) {
      const scene=frameAt({id:'tinel',side,progress},surfaces);
      const p=skin(scene,1);
      const middle=vertices(p,side,(x,y)=>Math.abs(x-.008)<.008 && y<-.168);
      const gap=Math.min(...middle.map(point=>distance(point,scene.points.median)));
      assert.ok(progress===1?gap<.008:gap>.02);
      const palm=center(vertices(p,-side,(_,y)=>y<-.04 && y>-.08));
      if(support)assert.ok(distance(palm,support)<.003);
      support=palm;
    }
  }
});

test('a escápula acompanha a elevação ativa e o cotovelo permanece estável nas rotações',()=>{
  for(const side of [-1,1]) {
    const elevation=MANEUVERS.find(m=>m.id==='neer');
    const heights=[0,.5,1,1.5,2].map(t=>{
      const pose=sample(elevation,t),s=kinematics(pose,elevation,side);
      const frames=bodyFrames(s,pose,elevation,side,headFrames(s,elevation,side));
      return frames[side===1?'scapula.L':'scapula.R'][13];
    });
    assert.ok(heights[0]<heights[1] && heights[1]<heights[2]);
    assert.deepEqual(heights.slice(0,2),heights.slice(3).reverse());
    for(const id of ['hawkins-kennedy','rotacao-externa','rotacao-externa-passiva']) {
      const m=MANEUVERS.find(item=>item.id===id);
      const {elbow,shoulder}=kinematics(sample(m,0),m,side).points;
      if(id!=='hawkins-kennedy')assert.ok(Math.abs(elbow[0]-shoulder[0])<.01);
      for(let t=0;t<=m.steps.length-1;t+=.25) {
        const p=kinematics(sample(m,t),m,side).points;
        assert.ok(distance(p.elbow,elbow)<.001);
        assert.ok(Math.abs(v3.dot(v3.sub(p.wrist,elbow),v3.sub(elbow,shoulder)))<.001);
      }
    }
  }
});

test('as mãos do examinador deixam o cotovelo e o punho livres na fase ativa da comparação',()=>{
  for(const progress of [0,.5,1,2,2.5,3]) {
    const scene=frameAt({id:'rotacao-externa-passiva',side:-1,progress},surfaces);
    const p=skin(scene,1);
    for(const [side,target] of [[1,'elbow'],[-1,'wrist']]) {
      const hand=vertices(p,side,()=>true);
      const nearest=Math.min(...hand.map(point=>distance(point,scene.points[target])));
      assert.ok(progress<=1 ? nearest>.05 : nearest<.04,target+' / '+progress);
    }
  }
});

test('a resistência aponta para o antebraço distal em Jobe e rotação e para o dorso em Cozen',()=>{
  for(const side of [-1,1])for(const id of ['jobe','rotacao-externa','cozen']) {
    const scene=frameAt({id,side,progress:2,examiner:false});
    const {contact,direction}=scene.meshes.find(m=>m.force).force;
    const {wrist,elbow}=scene.limbs[side];
    if(id==='cozen') {
      assert.ok(distance(contact,m4.point(wrist,[0,-.068,-.023]))<.005);
      assert.ok(v3.dot(direction,wrist.slice(8,11))>.99);
    } else {
      assert.ok(distance(contact,m4.point(elbow,[0,-.205,0]))<.005);
      if(id==='jobe')assert.ok(direction[1]<-.99 && side*wrist[1]<-.99);
      else assert.ok(side*direction[0]<-.9);
    }
  }
});
