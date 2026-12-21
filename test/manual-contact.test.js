import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sweep, roomSupports, supportContact} from '../src/contact-sweep.js';
import {skinSweep} from '../src/skin-sweep.js';
import {inspectionScene} from '../src/inspection-scene.js';
import {loadExamSurfaces} from '../src/exame-fisico/exam-surfaces.js';

test('digitação atravessa voltas livres e para no primeiro obstáculo do trajeto',()=>{
  const free=sweep(-70,824.5,()=>false);
  assert.deepEqual(free,{value:824.5,contact:false});
  const stop=sweep(0,-480,n=>n<=-42 && n>=-49);
  assert.ok(stop.contact && stop.value>-42 && stop.value<-41.97);
  assert.deepEqual(sweep(stop.value,7,n=>n<=-42),{value:7,contact:false});
});

test('piso, estrutura fina da maca e apoio arredondado permitem recuar e deslizar',()=>{
  const box={tag:'room',geometry:'cube',matrix:[.04,0,0,0,0,.5,0,0,0,0,.04,0,0,.25,0,1]};
  const pad={tag:'room',geometry:{positions:[]},matrix:[.15,0,0,0,0,.05,0,0,0,0,.12,0,0,.75,0,1]};
  const room=roomSupports([box,pad,{tag:'room',geometry:'shadow'}]);
  assert.equal(room.length,2);
  const hit=(a,b)=>supportContact(a,b,room);
  assert.ok(hit([1,.01,1],[1,-.02,1]));
  assert.ok(!hit([1,-.02,1],[1,.01,1]));
  assert.ok(hit([-.04,.25,0],[.04,.25,0]));
  assert.ok(!hit([-.02,.25,0],[-.02,.30,0]));
  assert.ok(!hit([.018,.25,0],[.04,.25,0]));
  assert.ok(hit([0,.81,0],[0,.79,0]));
  assert.ok(!hit([.14,.81,.11],[.14,.79,.11]));
});

test('um dedo e uma superfície oposta colidem nos dois sentidos de edição',()=>{
  function surface(xyz,z) {
    return {positions:Float32Array.from(xyz),indices:[0,1,2],normals:[0,0,z,0,0,z,0,0,z]};
  }
  for(const fixedFinger of [false,true]) {
    const palm=surface([-.1,1,0, .1,1,0, 0,1.2,0],1);
    const finger=surface([-.01,1.06,.02, 0,1.08,.02, .01,1.06,.02],-1);
    const moving=fixedFinger?palm:finger;
    const blocked=skinSweep(moving,fixedFinger?finger:palm);
    const advance=d=>{for(const i of [2,5,8])moving.positions[i]+=fixedFinger?d:-d;return blocked();};
    assert.equal(advance(.015),false);
    assert.equal(advance(.03),true);
    assert.equal(advance(-.04),false);
  }
});

test('o quadro manual aceita o punho fora da faixa e conserva o apoio dos dois personagens quando o giro é bloqueado',async()=>{
  const bytes=async name=>new Uint8Array(await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url))).buffer;
  const {poseTransform,prepare,render}=inspectionScene({manual:true});
  const surfaces=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),poseTransform});
  function frame(variant,id='hawkins-kennedy',progress=0) {
    const state={id,side:-1,progress,guides:false,room:false,variant:JSON.stringify(variant)};
    const channels=prepare(state);
    const scene=render(state,surfaces);
    const skins=scene.meshes.filter(m=>m.material===1).map(m=>m.geometry.positions.slice());
    return {...channels,skins};
  }
  const start=frame({});
  assert.equal(start.skins.length,2);
  for(const [role,delta] of [['patient',10],['examiner',-10]]) {
    const code='right.shF',value=start[role].values[code]+delta;
    const held=frame({request:{role,code,value}});
    assert.equal(held.contact,true);
    assert.deepEqual(held.accepted,{});
    assert.deepEqual(held.skins,start.skins);
    assert.deepEqual(held[role].nodes,start[role].nodes);
  }
  const mcp=start.patient.values['right.mcp'];
  const fine=frame({request:{role:'patient',code:'right.mcp',value:mcp+.1}});
  assert.equal(fine.contact,false);
  const ip=start.patient.nodes['right.ip'].p;
  const displacement=Math.hypot(...fine.patient.nodes['right.ip'].p.map((v,i)=>v-ip[i]));
  assert.ok(displacement>0 && displacement<.0001,'O primeiro décimo não deve retificar o polegar');
  const index=frame({request:{role:'patient',code:'right.f01',value:36.3}});
  assert.equal(index.accepted['right.f01'],36.3);
  const both=frame({patient:index.accepted,request:{role:'patient',code:'right.mcp',value:mcp+1.5}});
  assert.equal(both.accepted['right.f01'],36.3);
  assert.equal(both.accepted['right.mcp'],mcp+1.5);
  const request={role:'patient',code:'left.wDev',value:-42.5};
  const away=frame({request});
  assert.ok(request.value<start.patient.ranges[request.code][0]);
  assert.equal(away.contact,false);
  assert.equal(away.accepted[request.code],request.value);
  assert.equal(away.patient.values[request.code],request.value);
  const leg=(value,patient)=>frame({patient,request:{role:'patient',code:'left.hF',value}},'gaveta-anterior',1);
  const supported=leg(-65);
  assert.equal(supported.contact,true);
  assert.ok(supported.patient.values['left.hF']>-65);
  const raised=leg(16,supported.accepted);
  assert.equal(raised.contact,false);
  assert.equal(raised.patient.values['left.hF'],16);
});
