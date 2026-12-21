import { ANATOMICAL_MODEL, FINGER, JOINT_CHANNELS, PATIENT_REST, POSE_NEUTRAL } from './anatomy.js';
import { handGrip, thumbAngles, thumbLimits } from './extremities.js';
import { clamp } from '../manobras-vestibulares/math.js';

// Studio ranges are a subset of the engine's coordinate domains. A protocol
// may encode the same orientation with angles outside the editor's convention.
const field = (key, axis, label, min, max, unit='°') => ({key,axis,label,min,max,unit});
const spine = (flex,extension,turn,tilt) => [
  field('flex','X','Extensão / flexão',-extension,flex),
  field('turn','Y','Rotação',-turn,turn),
  field('tilt','Z','Inclinação lateral',-tilt,tilt),
];
const common = {
  pelvis:['Pelve',[field('turn','Y','Giro do corpo',-25,25)]],
  lumbar:['Coluna lombar',spine(50,20,8,20)],
  thoracic:['Coluna torácica',spine(18,12,30,20)],
  neck:['Coluna cervical',spine(45,55,70,40)],
};
const paired = {
  shoulder:['Ombro',[
    field('shF','X','Extensão / flexão',-20,180), field('shR','Y','Rotação interna / externa',-70,90),
    field('shA','Z','Adução / abdução',-10,120)]],
  elbow:['Cotovelo',[field('elbow','X','Flexão',0,150),field('pron','Y','Pronação / supinação',-80,80)]],
  wrist:['Punho',[field('wFlex','X','Extensão / flexão',-70,80),field('wDev','Z','Desvio radial / ulnar',-20,30)]],
  hand:['Mão',[field('grip','X','Fechamento',0,100,'%')]],
  thumb:['Polegar',[
    field('thumb','Y','Oposição',0,70,'%'),
    field('thumbLift','X','Elevação proximal',...thumbLimits.lift),
    field('thumbFold','X','Interfalângica',...thumbLimits.fold)]],
  hip:['Quadril',[field('hF','X','Extensão / flexão',-20,110),field('hR','Y','Rotação interna / externa',-40,45),
    field('hA','Z','Adução / abdução',-30,35)]],
  knee:['Joelho',[field('knee','X','Flexão',0,140),field('tibR','Y','Rotação da tíbia',-25,25)]],
  ankle:['Tornozelo',[field('aF','X','Dorsiflexão / plantar',-20,45)]],
  hallux:['Hálux',[field('hallux','X','Flexão / extensão',-5,65)]],
};
const digits = ['Indicador','Médio','Anular','Mínimo'];
export const sides = ['right','left'];
export const articulations = {};
const declare = (id, label, fields, prefix) => {
  articulations[id] = {id,label,fields:fields.map(f => ({...f,code:prefix+'.'+f.key}))};
};
for (const [key,[name,fields]] of Object.entries(common)) declare(key,name,fields,key);
for (const side of sides) {
  const direction = side === 'right' ? 'direit' : 'esquerd';
  for (const [key,[name,fields]] of Object.entries(paired)) {
    declare(side+'.'+key,name+' '+direction+(key==='hand'?'a':'o'),fields,side);
  }
  for (const [i,name] of digits.entries()) {
    const id = side+'.finger'+i;
    declare(id,name+' '+direction+'o',FINGER.flexionDegrees.map((max,k) =>
      field('f'+i+k,'X',['Base','Interfalângica proximal','Interfalângica distal'][k],0,max)),side);
  }
}
const controls = Object.values(articulations).flatMap(joint => joint.fields);
const byCode = Object.fromEntries(controls.map(c => [c.code,c]));

export function presetAngles(spec) {
  const values = {};
  for (const c of controls) {
    const [prefix] = c.code.split('.');
    if (!sides.includes(prefix)) {
      values[c.code] = prefix==='neck' ? ({turn:spec.yaw,flex:4,tilt:0})[c.key] : 0;
      continue;
    }
    const limb = spec[prefix];
    const relaxed = !(limb.hA || limb.hF || limb.hR || limb.knee);
    const angle = limb[c.key] ?? (relaxed ? PATIENT_REST.leg.standing[c.key] : undefined) ?? POSE_NEUTRAL[c.key];
    if (c.key==='pron') values[c.code] = angle+90;
    else if (c.key==='thumb') values[c.code] = Math.round(100*(limb.thumb ?? PATIENT_REST.activeOpenThumb));
    else if (c.key==='grip') values[c.code] = Math.round(100*(limb.grip || 0));
    else if (/^f\d\d$/.test(c.key)) {
      const grip = handGrip({},limb,{},true);
      values[c.code] = grip == null ? FINGER.restingFlexionDegrees[Number(c.key[1])][Number(c.key[2])] : c.max*grip;
    } else values[c.code] = Number(angle || 0);
  }
  for (const side of sides) {
    const {lift,fold}=thumbAngles(values[side+'.thumb']/100,values[side+'.grip']/100);
    values[side+'.thumbLift']=lift;
    values[side+'.thumbFold']=fold;
  }
  return values;
}

// Evaluate both directions of every coupling. Bending a wrist with a large
// deviation must be bounded just like deviating an already flexed wrist.
export function motionRange(code,values,overrides={}) {
  const control = byCode[code];
  if (!Object.hasOwn(byCode,code)) throw Error('Eixo desconhecido.');
  const prefix = code.split('.')[0]+'.', key=control.key;
  let {min,max} = control;
  if (JOINT_CHANNELS[key] && control.unit==='°' && key!=='pron') {
    min = Math.max(min,JOINT_CHANNELS[key][0]); max = Math.min(max,JOINT_CHANNELS[key][1]);
  }
  for (const rule of ANATOMICAL_MODEL.coupledLimits) {
    const value = values[prefix+rule.dependsOn];
    const restrict = rule.condition==='absolute-below' ? Math.abs(value)<rule.threshold
      : rule.condition==='absolute-above' ? Math.abs(value)>rule.threshold : value>rule.threshold;
    if (key===rule.channel && restrict) {
      min=Math.max(min,rule.range[0]); max=Math.min(max,rule.range[1]);
    }
    const other=values[prefix+rule.channel];
    if (key!==rule.dependsOn || !(other<rule.range[0] || other>rule.range[1])) continue;
    if (rule.condition==='absolute-below') min=Math.max(min,rule.threshold);
    else {min=Math.max(min,-rule.threshold);max=Math.min(max,rule.threshold);}
  }
  const tighter = overrides[code];
  if (Array.isArray(tighter) && tighter.length===2 && tighter.every(n=>n===null || Number.isFinite(n))) {
    min=Math.max(min,tighter[0] ?? min);max=Math.min(max,tighter[1] ?? max);
  }
  return [min,max];
}

export function verifyAngles(values,overrides={}) {
  if (!values || Object.keys(values).length!==controls.length) throw Error('Pose incompleta.');
  for (const {code} of controls) {
    const [a,b]=motionRange(code,values,overrides), value=values[code];
    if (!Number.isFinite(value) || value<a || value>b) throw Error('Limite articular excedido em '+code);
  }
  return values;
}

export function setChannel(current,code,value,overrides={}) {
  if (!Number.isFinite(value)) throw Error('Ângulo inválido.');
  const [lo,hi] = motionRange(code,current,overrides);
  if (lo>hi) throw Error('Limites incompatíveis.');
  const next = {...current,[code]:clamp(value,lo,hi)};
  if (byCode[code].key==='grip') {
    const side=code.split('.')[0];
    const grip=handGrip({},{grip:next[code]/100,thumb:next[side+'.thumb']/100},{},true) ?? 0;
    for (let i=0; i<4; i++) for (let j=0; j<3; j++) {
      const joint = side+'.f'+i+j;
      next[joint] = clamp(FINGER.flexionDegrees[j]*grip,...motionRange(joint,current,overrides));
    }
  }
  if (['grip','thumb'].includes(byCode[code].key)) {
    const prefix=code.split('.')[0]+'.';
    const angles=pose=>thumbAngles(pose[prefix+'thumb']/100,pose[prefix+'grip']/100);
    const from=angles(current),to=angles(next);
    for(const [field,name] of [['lift','thumbLift'],['fold','thumbFold']]) {
      const joint=prefix+name;
      next[joint]=clamp(current[joint]+to[field]-from[field],...motionRange(joint,current,overrides));
    }
  }
  return next;
}

// Manual closure is relative to the accepted pose. The ulnar fingers
// lead, with the distal joints trailing the PIP. Take a difference of
// the same curve on every drag so reopening preserves individual edits.
export function editGrip(next,current,side,value,relaxed,preset) {
  const start=current[side+'.grip']/100, end=value/100;
  // A preset can leave room for the thumb even at high grip. Unwind
  // only the flexion it actually authored when returning to zero.
  const anchor=preset?.grip ?? 0;
  const flex=anchor ? handGrip({},preset,{},true) : 0;
  const amount=g=>g<=0 ? g : g<anchor ? g*flex/anchor : flex+g-anchor;
  const arc=g=>g<anchor ? g*(anchor-g) : (g-anchor)*(1-g);
  const lead=arc(clamp(end,0,1))-arc(clamp(start,0,1));
  const delta=amount(end)-amount(start);
  for (const [i,rest] of FINGER.restingFlexionDegrees.entries()) {
    for (const [j,span] of FINGER.flexionDegrees.entries()) {
      const key=side+'.f'+i+j;
      const travel=relaxed ? .95*span-rest[j] : span;
      const timing=(i-1.5)*.1+[0,.18,-.16][j];
      next[key]=current[key]+travel*(delta+timing*lead);
    }
  }
}

export function limbInput(values,side) {
  const pose = {};
  for (const fields of Object.values(paired)) {
    for (const {key,unit} of fields[1]) {
      if(key==='thumbLift' || key==='thumbFold')continue;
      const value=values[side+'.'+key];
      pose[key] = unit==='%' ? value/100 : key==='pron' ? value-90 : value;
    }
  }
  return pose;
}
