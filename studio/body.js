import { loadSkin, bodySurface } from '../src/exame-fisico/surface.js';
import { accessories } from '../src/exame-fisico/hm08-accessories.js';
import { strandHair } from '../src/exame-fisico/strand-hair.js';
import { penetrationCheck } from '../src/exame-fisico/skin-contact.js';
import { bindBody } from '../src/exame-fisico/bind-hm08.js';
import { bindHands } from '../src/exame-fisico/hand-surface.js';
import { handAngles } from '../src/exame-fisico/mhr-hand.js';
import { m4, v3 } from '../src/manobras-vestibulares/math.js';
import { sewnClothing } from '../src/exame-fisico/sewn-clothing.js';

function studioHands(model,bytes) {
  const bind=bindHands(model,bytes),geometry=bind.createGeometry();
  function pose(source,limbs,rig,values,baseline) {
    return bind.pose(geometry,source,side=>{
      const limb=limbs[side==='left'?1:-1];
      const start=rig.paths[rig.palms[side].arm][3];
      const shift=v3.sub(start,limb.wrist.slice(12,15));
      const wrist=m4.mul(m4.translation(...shift),limb.palm??limb.wrist);
      const get=k=>values[side+'.'+k]??0;
      const turns=handAngles(get,k=>get(k)-baseline[side+'.'+k]);
      return {wrist,turns};
    },rig);
  }
  return {positions:bind.positions,indices:bind.indices,quads:bind.quads,scalp:bind.scalp,pose};
}

export function loadStudio(glb,control,hand) {
  const {examiner}=loadSkin(glb);
  const full=bindBody(control,examiner);
  const hands=hand && studioHands(full,hand);
  const {faces,pose,bind}=accessories(examiner);
  let hair;
  return {full,faces,body:bodySurface(full,'patient',{}),accessories:pose,accessoryBind:bind,
    get hair(){return hair ??= strandHair(full);},
    clothing:sewnClothing(full),hands,intersects:penetrationCheck(hands ?? full)};
}
