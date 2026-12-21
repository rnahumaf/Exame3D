import { loadSkin, bodySurface } from '../src/exame-fisico/surface.js';
import { accessories } from '../src/exame-fisico/hm08-accessories.js';
import { strandHair } from '../src/exame-fisico/strand-hair.js';
import { penetrationCheck } from '../src/exame-fisico/skin-contact.js';
import { bindBody } from '../src/exame-fisico/bind-hm08.js';
import { sewnClothing } from '../src/exame-fisico/sewn-clothing.js';

export function loadStudio(glb,control) {
  const {examiner}=loadSkin(glb);
  const full=bindBody(control,examiner);
  const {faces,pose,bind}=accessories(examiner);
  let hair;
  return {full,faces,body:bodySurface(full,'patient',{}),accessories:pose,accessoryBind:bind,
    get hair(){return hair ??= strandHair(full);},
    clothing:sewnClothing(full),intersects:penetrationCheck(full)};
}
