import { editGrip } from '../src/exame-fisico/articulation.js';
import { sweep, cycle, supportContact } from '../src/contact-sweep.js';
import { manualAngles, manualStance, poses } from './poses.js';

function packet(geometry, indices, color, edges) {
  const {positions,normals} = geometry;
  if (!positions.every(Number.isFinite) || !normals.every(Number.isFinite)) throw Error('Coordenadas inválidas na superfície.');
  const data = new Float32Array(indices.length*9);
  for (let t=0;t<indices.length;t+=3) {
    for (let k=0;k<3;k++) {
      const j=t+k, v=indices[j]*3;
      const other = t%6===0 ? t+3 : t-3;
      const show = edges === 'panels'
        ? indices[j]===indices[other] || indices[j]===indices[other+1] || indices[j]===indices[other+2]
        : edges && k !== (t%6===0 ? 1 : 2);
      for (let a=0;a<3;a++) {
        data[9*j+a]=positions[v+a];
        data[9*j+3+a]=normals[v+a];
        data[9*(t+a)+6+k]=!show || a===k ? 1 : 0;
      }
    }
  }
  return {data,color};
}

// Expanded in the same triangle order as packet(). A new worker sends
// this mapping once, even if the first view uses the inspection material.
function bindPoints(points,indices) {
  const rest=new Float32Array(indices.length*3);
  for(let i=0;i<indices.length;i++) for(let k=0;k<3;k++) rest[3*i+k]=points[3*indices[i]+k];
  return rest;
}

export function skinMapping(model) {
  const body=model.hands ?? model.full;
  return {body:bindPoints(body.positions,body.indices),
    eyes:bindPoints(model.accessoryBind,model.faces.eyes)};
}

export function clothLayers({shirt,trousers}) {
  return {
    shirt:packet(shirt,shirt.indices,[.33,.57,.68],true),
    trousers:packet(trousers,trousers.indices,[.31,.40,.49],true),
  };
}

// Each sample has two ribbon edges. Repeat the endpoints so the renderer
// can read previous and next positions for a tangent in any of the views.
export function hairLayer({positions,segments,shades,center}) {
  const data=new Float32Array(shades.length*(segments+3)*8);
  let offset=0;
  for(let i=0;i<shades.length;i++) {
    for(let k=-1;k<=segments+1;k++) {
      const j=Math.max(0,Math.min(segments,k)), p=3*(i*(segments+1)+j);
      for(let axis=0;axis<3;axis++) data[offset+axis]=data[offset+4+axis]=positions[p+axis];
      data[offset+3]=-(j+shades[i]);
      data[offset+7]=j+shades[i];
      offset+=8;
    }
  }
  return {data,segments,center,color:[.255,.176,.124]};
}

function adjusted(id,current,code,value) {
  const next={...current,[code]:value};
  if(code.endsWith('.grip')) {
    const side=code.split('.')[0];
    const preset=poses[id][side];
    editGrip(next,current,side,value,!preset.grip,preset);
  }
  return next;
}

export function scene(model,id,current,edit,showHair=true) {
  const poseAt=manualStance(id);
  const initial=manualAngles(id);
  function evaluate(values) {
    const {args,rig}=poseAt(values,true);
    const body=model.body(...args).geometry;
    if(!model.hands)return {pose:args,rig,body,skin:body};
    // Subtract the preset's closure once. The native rig drives the curl,
    // while any individual rotations already saved in this session survive.
    const baseline={...initial};
    for(const side of ['right','left']) {
      const preset=poses[id][side];
      editGrip(baseline,initial,side,values[side+'.grip'],!preset.grip,preset);
    }
    const skin=model.hands.pose(body,args[0].limbs,rig,values,baseline);
    return {pose:args,rig,body,skin};
  }
  let values=current,reason='';
  let {pose,rig,skin,body}=evaluate(values);
  if(model.intersects(skin.positions))throw Error('A pele se cruza nesta posição. Confira a malha ou restaure a pose.');
  if(edit) {
    const {code,value}=edit;
    const before=skin.positions.slice();
    const result=sweep(current[code],value,n=>{
      const p=evaluate(adjusted(id,current,code,n)).skin.positions;
      if(supportContact(before,p) || model.intersects(p))return true;
      before.set(p);
      return false;
    },cycle(code));
    values=adjusted(id,current,code,result.value);
    if(result.contact)reason='Contato com o corpo ou apoio';
    ({pose,rig,skin,body}=evaluate(values));
  }
  const outfit = model.accessories(...pose);
  const {faces} = model;
  const clay = [.81,.85,.87];
  const layers = {
    body: packet(skin,skin.indices,clay,true),
    ...clothLayers(model.clothing.pose(body,Boolean(edit),pose[0])),
    shoes: packet(outfit,faces.shoes,[.62,.69,.74],'panels'),
    eyes: packet(outfit,faces.eyes,[.73,.78,.80],'panels'),
  };
  if (showHair) {
    layers.body.shadow=model.hands ? model.hands.scalp(model.hair.shadow) : model.hair.shadow;
    layers.hair=hairLayer(model.hair.pose(body,pose[4].head,Boolean(edit)));
  }
  return {layers, values, reason, rig, count: skin.positions.length/3};
}
