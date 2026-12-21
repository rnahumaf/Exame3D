import { loadStudio } from './body.js';
import { scene, clothLayers, hairLayer, skinMapping } from './scene.js';
import { poses } from './poses.js';
import { thumbAngles } from '../src/exame-fisico/extremities.js';
import { presetAngles } from '../src/exame-fisico/articulation.js';

async function bytes(path) {
  const response = await fetch(new URL(path,import.meta.url));
  if (!response.ok) throw Error('Arquivo indisponível ' + path);
  return response.arrayBuffer();
}
let model,revision;
self.onmessage = async ({data:{id,serial,values,edit,seconds,hair,clothes,needMapping}}) => {
  try {
    model ??= Promise.all([bytes('../src/exame-fisico/manequim.glb'),bytes('../src/exame-fisico/hm08.glb')])
      .then(parts=>loadStudio(...parts));
    if (seconds!==undefined) {
      if (serial!==revision) return;
      const actor=await model;
      const motion=clothes?clothLayers(actor.clothing.advance(seconds)):{};
      if (hair) motion.hair=hairLayer(actor.hair.advance(seconds));
      self.postMessage({serial,motion},Object.values(motion).map(layer=>layer.data.buffer));
      return;
    }
    revision=serial;
    const selected = Object.hasOwn(poses,id) ? id : 'crane';
    const initial = presetAngles(poses[selected]);
    // Keep existing poses made before the thumb gained separate hinges.
    if(values)for(const side of ['right','left']) {
      const {lift,fold}=thumbAngles(values[side+'.thumb']/100,values[side+'.grip']/100);
      values[side+'.thumbLift']??=lift;
      values[side+'.thumbFold']??=fold;
    }
    let fallback=false;
    if (!values || selected!==id) values=initial;
    else if (!Object.keys(initial).every(code=>Number.isFinite(values[code])) ||
             Object.keys(values).some(code=>!Object.hasOwn(initial,code))) {
      fallback=true;values=initial;
    }
    if(edit && !Object.hasOwn(initial,edit.code))throw Error('Controle desconhecido.');
    const actor=await model;
    const mapping=needMapping ? skinMapping(actor) : undefined;
    const {layers,count,rig,values:accepted,reason} = scene(actor,selected,values,edit,hair);
    const names = Object.entries(poses).map(([value,pose])=>[value,pose.label]);
    self.postMessage({id:selected,serial,layers,mapping,count,names,rig,values:accepted,initial,reason,fallback},
      Object.values(layers).map(layer=>layer.data.buffer).concat(Object.values(mapping??{}).map(array=>array.buffer)));
  } catch (error) {
    self.postMessage({serial,error:error.message});
  }
};
