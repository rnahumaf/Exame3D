import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { scene, skinMapping } from '../studio/scene.js';
import { loadStudio } from '../studio/body.js';
import { manualAngles, manualStance, poses, stance } from '../studio/poses.js';
import { articulations, presetAngles, setChannel, motionRange, verifyAngles } from '../src/exame-fisico/articulation.js';
import { articulate, landmarks, editMotion } from '../src/exame-fisico/pose-editor.js';
import { inspectActor } from '../src/inspection-rig.js';
import { loadExamSurfaces } from '../src/exame-fisico/exam-surfaces.js';
import { frameAt } from '../src/exame-fisico/runtime.js';
import { v3 } from '../src/manobras-vestibulares/math.js';
import { bodyFrames } from '../src/exame-fisico/surface.js';
import { penetrationCheck } from '../src/exame-fisico/skin-contact.js';
import { subdivideCage } from '../src/exame-fisico/subdivision.js';
import { sewnClothing } from '../src/exame-fisico/sewn-clothing.js';
import { strandHair } from '../src/exame-fisico/strand-hair.js';
import { exportGLB } from '../src/glb.js';

const bytes = async name => {
  const file=await readFile(new URL('../src/exame-fisico/'+name+'.glb',import.meta.url));
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
};
const model=loadStudio(await bytes('manequim'),await bytes('hm08'));
const {full}=model;
const rest=presetAngles(poses.rest);

test('a mão MHR acompanha a edição do polegar na pose Garça sem alterar a mão oposta',async()=>{
  const studio=loadStudio(await bytes('manequim'),await bytes('hm08'),await bytes('mhr-hand'));
  const values={...manualAngles('crane'),'left.baseX':-18.7,'left.baseY':.7,'left.open':20.1};
  const initial=scene(studio,'crane',values,null,false);
  const edit=scene(studio,'crane',values,{code:'left.thumbFold',value:12},false);
  assert.equal(edit.count,58936);
  assert.equal(edit.values['left.thumbFold'],12);
  assert.equal(skinMapping(studio).body.length*3,edit.layers.body.data.length);
  const thumb=(frame,side)=>frame.rig.paths[frame.rig.palms[side].first];
  assert.deepEqual(thumb(initial,'right'),thumb(edit,'right'));
  assert.deepEqual(thumb(initial,'left').slice(0,3),thumb(edit,'left').slice(0,3));
  assert.notDeepEqual(thumb(initial,'left')[3],thumb(edit,'left')[3]);
  assert.ok(edit.layers.body.data.some((x,i)=>i%9<3 && Math.abs(x-initial.layers.body.data[i])>.001));
});

test('a base do polegar move o primeiro metacarpo e a ponta gira só na interfalângica',()=>{
  const args=articulate(rest);
  const {hands}=inspectActor(...args).rig;
  for(const s of [-1,1]){
    const id=full.bones.findIndex(b=>b.name==='thumbMeta'+(s<0?'.R':'.L'));
    assert.ok(full.joints.some((joint,i)=>joint===id && full.weights[i]>0));
    const thumb=hands[s].paths[0];
    const node=landmarks(args).nodes.find(n=>n.id===(s<0?'right.thumb':'left.thumb'));
    assert.equal(thumb.length,4);
    assert.deepEqual(node.pivots,thumb.slice(0,3));
    assert.deepEqual(thumb.slice(0,3),['base','mcp','ip'].map(id=>hands[s].nodes[id].p));
    const moved=edit=>inspectActor(...args,{[s]:edit}).rig.hands;
    const ip=moved({ip:17}), mcp=moved({mcp:12}), opposed=moved({opp:14});
    assert.deepEqual(ip[s].paths[0].slice(0,3),thumb.slice(0,3));
    assert.notDeepEqual(ip[s].paths[0][3],thumb[3]);
    assert.deepEqual(mcp[s].paths[0].slice(0,2),thumb.slice(0,2));
    assert.notDeepEqual(mcp[s].paths[0][2],thumb[2]);
    assert.deepEqual(opposed[s].paths[0][0],thumb[0]);
    assert.notDeepEqual(opposed[s].paths[0][1],thumb[1]);
    for(const pose of [hands,ip,mcp,opposed,moved({opp:12,open:9,mcp:14,ip:25})]){
      assert.deepEqual(pose[-s].paths,hands[-s].paths);
      const line=pose[s].paths[0];
      for(const [j,length] of [.046,.034,.021].entries()){
        assert.ok(Math.abs(v3.length(v3.sub(line[j+1],line[j]))-length)<1e-7);
      }
    }
  }
});

test('o arco da palma cresce até o mínimo e conserva cada metacarpo nas duas vistas',()=>{
  for(const s of [-1,1]){
    const side=s<0?'right.':'left.';
    let spans,previous;
    for(const [wFlex,wDev,pron,grip,thumb] of [[0,0,0,0,0],[-36,-8,42,60,35],[80,-12,-80,100,70]]){
      let angles=rest;
      for(const [key,value] of Object.entries({wFlex,wDev,pron,grip,thumb})){
        angles=setChannel(angles,side+key,value);
      }
      const args=articulate(angles);
      const {paths,nodes}=inspectActor(...args).rig.hands[s];
      const border=paths.at(-1);
      assert.ok(landmarks(args).paths.some(line=>line.length===border.length &&
        line.every((p,i)=>v3.length(v3.sub(p,border[i]))<1e-7)));
      const sockets=[nodes.base.p,...[0,1,2,3].map(f=>nodes['f'+f+'0'].p)];
      sockets.forEach((p,i)=>assert.ok(v3.length(v3.sub(p,border[i]))<1e-7));
      const frames=bodyFrames(...args), suffix=s<0?'.R':'.L', wrist=frames['wrist'+suffix];
      const lengths=[],heights=[];
      for(let f=0;f<4;f++) {
        const base=nodes['c'+f].p, mcp=sockets[f+1];
        const id=full.bones.findIndex(b=>b.name==='metacarpal'+f+suffix);
        assert.ok(id>=0 && full.joints.some((joint,i)=>joint===id && full.weights[i]>0));
        lengths.push(v3.length(v3.sub(mcp,base)),v3.length(v3.sub(base,border.at(-2))));
        heights.push(v3.dot(v3.sub(mcp,base),wrist.slice(8,11)));
      }
      if(previous) {
        const delta=heights.map((h,i)=>h-previous[i]);
        assert.ok(Math.abs(delta[0])<1e-7);
        assert.ok(delta[1]>0 && delta[2]>delta[1] && delta[3]>delta[2]);
        assert.ok(delta[3]>.003);
      }
      previous=heights;
      spans??=lengths;
      lengths.forEach((length,i)=>assert.ok(Math.abs(length-spans[i])<1e-7));
      const edited=inspectActor(...args,{[s]:{opp:15,open:8,f00:76,f30:67}}).rig.hands[s];
      assert.deepEqual(edited.paths.at(-1),border);
      assert.notDeepEqual(edited.nodes.mcp.p,nodes.mcp.p);
      assert.notDeepEqual(edited.nodes.f01.p,nodes.f01.p);
    }
  }
});

test('as bases dos dedos formam um arco e cada articulação dobra sem atravessar a pele vizinha',()=>{
  const pose=manualStance('rest'), check=penetrationCheck(full);
  const open=setChannel(setChannel(rest,'left.grip',0),'right.grip',0);
  const {hands}=inspectActor(...pose(open)).rig;
  for(const s of [-1,1]) {
    const {paths}=hands[s], wrist=paths.at(-1).at(-2);
    const reach=line=>v3.length(v3.sub(line.at(-1),wrist));
    const [index,middle,ring,little]=paths.slice(1,5);
    assert.ok(reach(middle)>reach(index) && reach(middle)>reach(ring));
    assert.ok(reach(ring)-reach(little)>.012);
    assert.ok(v3.length(v3.sub(middle[0],wrist))-v3.length(v3.sub(little[0],wrist))>.006);
  }
  for(let f=0;f<4;f++) {
    for(const [j,angle] of [[0,45],[0,90],[1,95],[2,65]]) {
      const key='f'+f+j;
      const args=pose({...open,['right.'+key]:angle,['left.'+key]:angle});
      const {positions}=model.body(...args).geometry;
      assert.equal(check(positions),false,key+' / '+angle);
    }
  }
});

test('o fechamento manual parte do repouso, aproxima os dedos e conserva os ajustes ao reabrir',()=>{
  const start={...rest,'left.f02':rest['left.f02']-3};
  const change=(values,value)=>scene(model,'rest',values,{code:'left.grip',value},false);
  const half=change(start,50);
  assert.equal(half.values['left.grip'],50);
  assert.ok(half.values['left.f30']>half.values['left.f00']);
  const closed=change(half.values,100);
  assert.equal(closed.values['left.grip'],100);
  const tips=values=>inspectActor(...manualStance('rest')(values)).rig.hands[1].paths.slice(1,5).map(line=>line.at(-1));
  const spread=([index,,,little])=>v3.length(v3.sub(index,little));
  assert.ok(spread(tips(closed.values))<spread(tips(start)));
  const opened=change(closed.values,0);
  for(const key in start)assert.ok(Math.abs(opened.values[key]-start[key])<1e-8,key);
});

// Cast a ray along +X through the closed, posed surface. This check uses
// the actual triangles after contact, independently of the fitting solver.
function insideSkin({positions:p,indices},[x,y,z]){
  let inside=false;
  for(let t=0;t<indices.length;t+=3){
    const i=3*indices[t],j=3*indices[t+1],k=3*indices[t+2];
    if(y<Math.min(p[i+1],p[j+1],p[k+1]) || y>Math.max(p[i+1],p[j+1],p[k+1]) ||
       z<Math.min(p[i+2],p[j+2],p[k+2]) || z>Math.max(p[i+2],p[j+2],p[k+2])) continue;
    const ay=p[i+1]-y,az=p[i+2]-z,by=p[j+1]-y,bz=p[j+2]-z,cy=p[k+1]-y,cz=p[k+2]-z;
    const a=by*cz-bz*cy,b=cy*az-cz*ay,c=ay*bz-az*by,det=a+b+c;
    if(Math.abs(det)<1e-14 || a*det<0 || b*det<0 || c*det<0)continue;
    if((a*p[i]+b*p[j]+c*p[k])/det>x)inside=!inside;
  }
  return inside;
}

test('os eixos locais acompanham cada osso da mão e o giro axial move a pele da ponta',()=>{
  const pose=manualStance('crane');
  const values={...manualAngles('crane'),'left.c2':4,'left.f20Z':-6,'left.f21Y':12,'left.elbowZ':5};
  const {args,rig}=pose(values,true);
  const node=id=>rig.nodes.find(n=>n.id===id);
  assert.equal(rig.nodes.length,58);
  for(const {axes} of rig.nodes) {
    assert.equal(axes.length,3);
    for(const [i,axis] of axes.entries()) {
      assert.ok(Math.abs(v3.length(axis)-1)<1e-7);
      assert.ok(Math.abs(v3.dot(axis,axes[(i+1)%3]))<1e-7);
    }
  }
  for(const side of ['right','left']) {
    const prefix=side+'.', first=rig.palms[side].first;
    for(let f=0;f<5;f++) {
      const ids=f===0?['base','mcp','ip']:['c'+(f-1),...[0,1,2].map(j=>'f'+(f-1)+j)];
      const chain=ids.map(id=>node(prefix+id));
      const tip=rig.paths[first+f].at(-1);
      for(const [i,{p,axes}] of chain.entries()) {
        const shaft=v3.normalize(v3.sub(chain[i+1]?.p??tip,p));
        assert.ok(Math.abs(v3.dot(shaft,axes[1]))>1-1e-7,side+' '+ids[i]);
      }
    }
  }
  const initial=model.body(...args).geometry.positions.slice();
  const rolled=pose({...values,'left.f22Y':19},true);
  const tip=r=>r.paths[r.palms.left.first+3].at(-1);
  assert.ok(v3.length(v3.sub(tip(rig),tip(rolled.rig)))<1e-7);
  const after=model.body(...rolled.args).geometry.positions;
  assert.ok(after.some((v,i)=>Math.abs(v-initial[i])>.001));
});

test('os 19 centros e os segmentos do polegar ficam dentro da pele durante a preensão',async()=>{
  const rigs=new Map();
  const skins=await loadExamSurfaces({base:await bytes('hm08'),rig:await bytes('manequim'),
    poseTransform(role,...args){
      const actor=inspectActor(...args);
      rigs.set(role,actor.rig);
      return actor.skeleton;
    }});
  for(const [id,progress] of [['gaveta-anterior',1],['gaveta-posterior',1.5],['noble',.5],
      ['apley',1],['lachman',2],['mcmurray',.5],['mcmurray',1.5],['finkelstein',1],['cozen',2],
      ['estresse-varo',1.5],['estresse-valgo',2]]){
    for(const side of [-1,1]){
      rigs.clear();
      const frame=frameAt({id,progress,side,guides:false},skins);
      assert.ok(rigs.has('patient') && rigs.has('examiner'),id);
      for(const [role,{hands}] of rigs){
        const tag=role==='patient'?'body':'examiner';
        const skin=frame.meshes.find(m=>m.tag===tag && m.material===1).geometry;
        for(const s of [-1,1]){
          const nodes=Object.entries(hands[s].nodes);
          assert.equal(nodes.length,19);
          for(const [name,{p}] of nodes){
            assert.ok(insideSkin(skin,p),[id,side,role,s,name].join(' '));
          }
          const ray=hands[s].paths[0];
          for(let i=1;i<ray.length;i++){
            const start=ray[i-1],d=v3.sub(ray[i],start);
            for(const f of [.25,.5,.7,.85]){
              const p=v3.add(start,v3.scale(d,f));
              assert.ok(insideSkin(skin,p),[id,side,role,s,'polegar',i,f].join(' '));
            }
          }
        }
      }
    }
  }
});

test('uma superfície de quadriláteros fechada, conexa e orientada',()=>{
  const size=full.positions.length/3, quads=full.quads, edges=new Set();
  const neighbors=Array.from({length:size},()=>[]);
  assert.equal(size,53514);
  assert.equal(quads.length,53512*4);
  for (let i=0; i<quads.length; i++) {
    const a=quads[i], b=quads[(i&~3)+((i+1)&3)];
    assert.ok(a<size && b<size && a!==b);
    assert.ok(!edges.has(a*size+b));
    edges.add(a*size+b);
    neighbors[a].push(b);
  }
  const connected=new Set([0]);
  for (const i of connected) for (const j of neighbors[i]) {
    assert.ok(edges.has(j*size+i));
    connected.add(j);
  }
  assert.equal(connected.size,size);
  assert.equal(size-edges.size/2+quads.length/4,2);
  assert.throws(()=>subdivideCage(4,[0,1,2,3]),/aberta/);
  for (let i=0;i<size;i++) {
    const sum=full.weights.subarray(i*4,i*4+4).reduce((a,b)=>a+b,0);
    assert.equal(sum,255);
  }
});

test('cinco poses sem cruzamento da pele, com pontos ligados ao esqueleto e GLB exportável',()=>{
  const check=penetrationCheck(full);
  assert.equal(check(full.positions),false);
  for (const [id,spec] of Object.entries(poses)) {
    const values=verifyAngles(presetAngles(spec));
    const pose=stance(id,values), mesh=model.body(...pose), {positions,normals}=mesh.geometry;
    assert.ok(positions.every(Number.isFinite) && normals.every(Number.isFinite));
    assert.equal(check(positions),false,id);
    assert.equal(landmarks(pose).nodes.length,Object.keys(articulations).length);
    for (const {id:key,p,axes} of landmarks(pose).nodes) {
      assert.ok(p.every(Number.isFinite));
      assert.equal(axes.length,articulations[key].fields.length);
      assert.ok(axes.every(v=>Math.abs(Math.hypot(...v)-1)<1e-5));
    }
    const before=positions.slice();
    const packet=scene(model,id,values);
    assert.equal(packet.count,positions.length/3);
    assert.equal(packet.layers.body.data.length,full.indices.length*9);
    assert.ok(!('skin' in packet.layers));
    for (let j=0;j<full.indices.length;j++) for(let k=0;k<3;k++) {
      assert.equal(packet.layers.body.data[9*j+k],before[3*full.indices[j]+k]);
    }
    for (const name of ['shirt','trousers','shoes','hair']) {
      const {data}=packet.layers[name];
      assert.ok(data.length>0 && data.every(Number.isFinite),id+' · '+name);
    }
    assert.equal(new DataView(exportGLB({meshes:[mesh]}).buffer).getUint32(0,true),0x46546c67);
  }
});

test('os 70 controles respeitam limites, valores não finitos e restrições acopladas nos dois sentidos',()=>{
  assert.equal(Object.keys(rest).length,70);
  for (const [code] of Object.entries(rest)) {
    const [lo,hi]=motionRange(code,rest);
    assert.equal(setChannel(rest,code,-10000)[code],lo);
    assert.equal(setChannel(rest,code,10000)[code],hi);
    assert.throws(()=>setChannel(rest,code,NaN));
    assert.throws(()=>articulate({...rest,[code]:hi+1}));
  }
  for (const side of ['right.','left.']) {
    const pose=setChannel(rest,side+'wFlex',75);
    assert.deepEqual(motionRange(side+'wDev',pose),[-12,12]);
    assert.deepEqual(motionRange(side+'wFlex',setChannel(rest,side+'wDev',20)),[-60,60]);
    assert.deepEqual(motionRange(side+'tibR',rest),[-5,5]);
    const bent=setChannel(rest,side+'knee',70);
    assert.equal(motionRange(side+'knee',setChannel(bent,side+'tibR',22))[0],10);
    assert.deepEqual(motionRange(side+'elbow',rest,{[side+'elbow']:[-40,180]}),[0,150]);
    const narrow=editMotion(rest,side+'elbow',154,{[side+'elbow']:[null,93.5]});
    assert.equal(narrow.values[side+'elbow'],93.5);
    assert.equal(narrow.reason,'Limite da articulação');
  }
});

test('o membro oposto fica estável e o contato bloqueia a adução antes de atravessar a coxa',()=>{
  const key='right.elbow';
  const initial=landmarks(articulate(rest)).nodes;
  const changed=landmarks(articulate(setChannel(rest,key,100))).nodes;
  for (let i=0;i<initial.length;i++) if (initial[i].id.startsWith('left.')) {
    assert.deepEqual(initial[i],changed[i]);
  }
  const check=penetrationCheck(full);
  const colliding=setChannel(rest,'right.shA',-10);
  const penetrated=model.body(...articulate(colliding)).geometry.positions;
  assert.equal(check(penetrated),true);
  const safe=scene(model,'rest',rest,{code:'right.shA',value:-10});
  assert.ok(safe.values['right.shA']>-10 && safe.values['right.shA']<rest['right.shA']);
  assert.match(safe.reason,/contato/i);
  assert.equal(check(model.body(...articulate(safe.values)).geometry.positions),false);
  const across=scene(model,'rest',rest,{code:'right.hA',value:-30});
  assert.ok(across.values['right.hA']>-30);
});

test('o ombro elevado acompanha o braço sem inflar a axila nos dois lados',()=>{
  const check=penetrationCheck(full);
  for (const [side,sign] of [['right',-1],['left',1]]) {
    for (const flex of [130,150,165,180]) {
      const values={...presetAngles(poses.crane),[side+'.shF']:flex,[side+'.shR']:-4,[side+'.shA']:4};
      if (side==='left') values['thoracic.turn']=20;
      const pose=articulate(values), {root}=pose[0];
      const socket=landmarks(pose).nodes.find(node=>node.id===side+'.shoulder').p;
      const {positions:p}=model.body(...pose).geometry;
      const label=side+' '+flex+'°';
      assert.equal(check(p),false,label);
      // Compare the lateral outlines below and above the socket in trunk
      // coordinates. Exclude the forearm even when it crosses the torso.
      let shoulder=-Infinity, arm=-Infinity;
      for (let v=0;v<p.length;v+=3) {
        if (sign*full.positions[v]<.03 || full.positions[v+1]<.255 || full.positions[v+1]>.589) continue;
        const x=p[v]-socket[0], y=p[v+1]-socket[1], z=p[v+2]-socket[2];
        const height=x*root[4]+y*root[5]+z*root[6];
        const outer=sign*(x*root[0]+y*root[1]+z*root[2]);
        if (height>-.16 && height<.03) shoulder=Math.max(shoulder,outer);
        if (height>.065 && height<.17) arm=Math.max(arm,outer);
      }
      assert.ok(shoulder>.038 && shoulder<.068,label+' · contorno do ombro');
      assert.ok(Math.abs(shoulder-arm)<.012,label+' · transição para o braço');
    }
  }
});

test('os anéis do braço não invertem a torção ao cruzar meia volta',()=>{
  for (const side of ['right','left']) {
    for (const flex of [100,150,180]) {
      const skin=rotation=>model.body(...articulate({...rest,[side+'.shF']:flex,
        [side+'.shA']:4,[side+'.shR']:rotation})).geometry.positions;
      const before=skin(180-flex-.01).slice(), after=skin(180-flex+.01);
      let peak=0;
      for (let i=0;i<before.length;i+=3) {
        peak=Math.max(peak,Math.hypot(after[i]-before[i],after[i+1]-before[i+1],after[i+2]-before[i+2]));
      }
      assert.ok(peak<.0003,side+' '+flex+'° · salto de '+peak*1000+' mm');
    }
  }
});

// Both solvers reuse their output arrays, so take a snapshot before the
// next tick. Compare to the same body and constraints with gravity disabled.
function settle(simulation) {
  for(let k=0;k<8;k++) simulation.advance(.1);
  return simulation.advance(.05);
}
function maxMove(a,b) {
  let peak=0;
  for(let i=0;i<a.length;i+=3) peak=Math.max(peak,Math.hypot(a[i]-b[i],a[i+1]-b[i+1],a[i+2]-b[i+2]));
  return peak;
}

test('a roupa preserva a pele e as barras cedem para o chão quando o corpo gira',()=>{
  const zero=sewnClothing(full,{gravity:[0,0,0]});
  for(const posture of ['standing','supine','lateral','prone']) {
    const args=stance('rest',rest,posture), skin=model.body(...args).geometry;
    const before=skin.positions.slice();
    for(const sim of [model.clothing,zero]) sim.pose(skin,false,args[0]);
    const draped=settle(model.clothing),unloaded=settle(zero);
    assert.deepEqual(skin.positions,before);
    for(const part of ['shirt','trousers']) {
      let sum=0,count=0;
      for (const [i,row] of model.clothing[part].pattern.samples.entries()) {
        if (!row.rim || full.positions[3*row.skin+1]>(part==='shirt'?.08:-.665)) continue;
        sum+=unloaded[part].positions[3*i+1]-draped[part].positions[3*i+1];
        count++;
      }
      assert.ok(count>0 && sum/count>.003,posture+' · '+part);
    }
  }
});

test('o tecido acompanha o ombro e se acomoda depois de soltar o controle',()=>{
  const suit=model.clothing;
  const pose=(values,edit)=>{
    const args=articulate(values);
    return suit.pose(model.body(...args).geometry,edit,args[0]).shirt.positions;
  };
  pose(rest,false);
  const initial=pose({...rest,'right.shF':45,'thoracic.tilt':10},true).slice();
  assert.ok(maxMove(initial,suit.advance(1/30).shirt.positions)>.003);
  const end=settle(suit).shirt.positions.slice();
  assert.ok(maxMove(end,suit.advance(1/30).shirt.positions)<.0002);
});

test('as raízes seguem os triângulos e os fios cedem à gravidade sem esticar',()=>{
  const hair=model.hair, zero=strandHair(full,{gravity:[0,0,0]});
  const {roots,weights}=hair;
  assert.ok(roots.length>30000);
  assert.deepEqual(roots,zero.roots);
  for(const posture of ['standing','supine','lateral','prone']) {
    const pose=stance('rest',rest,posture),skin=model.body(...pose).geometry;
    for(const sim of [hair,zero]) sim.pose(skin,pose[4].head);
    const {positions:p,segments}=settle(hair),q=settle(zero).positions;
    const stride=3*(segments+1);
    let drop=0,count=0;
    const length=(v,j)=>Math.hypot(v[j]-v[j-3],v[j+1]-v[j-2],v[j+2]-v[j-1]);
    for(let i=0,r=0;i<p.length;i+=stride,r+=3) {
      for(let k=0;k<3;k++) {
        let root=0;
        for(let b=r;b<r+3;b++) root+=weights[b]*skin.positions[roots[b]+k];
        assert.ok(Math.abs(p[i+k]-root)<1e-6);
        assert.equal(p[i+k],q[i+k]);
      }
      let total=0;
      for(let j=i+3;j<i+stride;j+=3) {
        const span=length(p,j);
        total+=span;
        assert.ok(span>0 && Math.abs(span-length(q,j))<1e-6);
      }
      if (total>.04) {drop+=q[i+stride-2]-p[i+stride-2];count++;}
    }
    assert.ok(count>0 && drop/count>.004,posture);
  }
});

test('o cabelo responde à inclinação cervical mesmo sem roupa e perde velocidade',()=>{
  const hair=model.hair;
  const pose=(values,edit)=>{
    const args=articulate(values);
    return hair.pose(model.body(...args).geometry,args[4].head,edit).positions;
  };
  pose(rest,false);
  settle(hair);
  const tilted=pose({...rest,'neck.tilt':25},true).slice();
  assert.ok(maxMove(tilted,hair.advance(1/30).positions)>.002);
  const end=settle(hair).positions.slice();
  assert.ok(maxMove(end,hair.advance(1/30).positions)<.0001);
});

test('as duas têmporas chegam à orelha e a textura acompanha os vértices da pele',()=>{
  const {roots,weights}=model.hair,p=full.positions;
  for(const side of [-1,1]) {
    let ear=0,lowest=Infinity;
    for(let i=0;i<p.length;i+=3) {
      if(side*p[i]>.077 && Math.abs(p[i+2])<.008) ear=Math.max(ear,p[i+1]);
    }
    for(let r=0;r<roots.length;r+=3) {
      let x=0,y=0,z=0;
      for(let j=r;j<r+3;j++) {
        x+=weights[j]*p[roots[j]];
        y+=weights[j]*p[roots[j]+1];
        z+=weights[j]*p[roots[j]+2];
      }
      if(side*x>.065 && Math.abs(z)<.0035) lowest=Math.min(lowest,y);
    }
    assert.ok(lowest-ear>.001 && lowest-ear<.006,side+' / '+(lowest-ear));
  }
  const {body,eyes}=skinMapping(model);
  assert.equal(body.length,3*full.indices.length);
  assert.equal(eyes.length,3*model.faces.eyes.length);
  for(let i=0;i<full.indices.length;i+=37) {
    for(let k=0;k<3;k++) assert.equal(body[3*i+k],p[3*full.indices[i]+k]);
  }
});
