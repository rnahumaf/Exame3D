import { axisInput, ringDrag } from './axis-input.js';
import { clamp, m4 } from './manobras-vestibulares/math.js';
import { controls, inputsFor } from './inspection-pose.js';
import { onHand } from './palm-rays.js';
import { dressView, meshOverlay, interpolateRig, skeletonOverlay } from './inspection-overlay.js';

const get=id=>document.getElementById(id);
const panelKeys=['clothes','wire'];
const actors=['patient','examiner'];

function init(state) {
  state.actor??='examiner';
  state.skeleton??=state.layers?.[state.actor]?.skeleton??true;
  state.layers??={};
  state.selection??={examiner:'right.elbow',patient:'right.knee'};
  state.edits??={};
  for(const role of actors) {
    const layer=state.layers[role]??={clothes:true,wire:false};
    delete layer.skeleton;
    const edits=state.edits[role];
    if(!edits)continue;
    delete edits.free;
    for(const s of [-1,1]) {
      const prefix=s<0?'right.':'left.';
      for(const [key,value] of Object.entries(edits[s]??{}))edits[prefix+key]=value;
      delete edits[s];
      delete edits[prefix+'lateral'];
    }
  }
  // Migrate the active inspection once, keeping the user's camera.
  if(state.hand && state.joint)state.selection[state.actor]=(state.hand<0?'right.':'left.')+state.joint;
  for(const key of ['hand','joint','focus','tracking','inspection'])delete state[key];
}

export function inspector(renderer,state,seek,schedule,camera) {
  init(state);
  const overlay=get('exam-joints'),actor=get('actor'),sliders=get('sliders');
  const restore=get('restore-actor'),wire=meshOverlay(renderer);
  const selected=()=>controls[state.selection[state.actor]]??controls['right.elbow'];
  const layer=()=>state.layers[state.actor];
  let last,drag,rig;
  camera.pivot=()=>state.skeleton && rig?.nodes[selected().id]?.p;
  function settings() {
    for(const button of actor.children)button.setAttribute('aria-pressed',String(button.value===state.actor));
    for(const key of panelKeys)get('exam-'+key).checked=layer()[key];
    get('exam-skeleton').checked=state.skeleton;
    get('exam-wire').disabled=!wire;
    if(!wire)get('exam-wire').title='A malha requer WebGL.';
    last=null;
  }
  const focus=document.createElement('button');
  focus.type='button';
  focus.id='focus-hand';
  focus.hidden=true;
  get('joint-info').append(focus);
  function leaveHand() {
    if(!state.handView)return;
    Object.assign(camera,state.handView.orbit);
    delete state.handView;
  }
  focus.onclick=()=>{
    if(state.handView)leaveHand();
    else if(rig) {
      const side=selected().id.split('.')[0];
      state.handView={side,orbit:{azimuth:camera.azimuth,elevation:camera.elevation,
        target:camera.target,radius:camera.radius,offset:camera.offset}};
      camera.offset=[0,0,0];
      camera.radius=.53;
    }
    seek(state.progress);
  };
  function choose(id) {
    if(!rig || !Object.hasOwn(controls,id))return;
    if(state.handView && !onHand(controls[id],state.handView.side))leaveHand();
    state.selection[state.actor]=id;
    seek(state.progress);
  }
  for(const button of actor.children)button.onclick=()=>{
    leaveHand();
    state.actor=button.value;
    rig=null;
    settings();
    schedule();
  };
  for(const key of panelKeys)get('exam-'+key).onchange=e=>{
    layer()[key]=e.target.checked;
    schedule();
  };
  get('exam-skeleton').onchange=e=>{
    state.skeleton=e.target.checked;
    if(!state.skeleton)leaveHand();
    schedule();
  };
  function edit(code,value) {
    if(!rig || !state.skeleton || !Number.isFinite(value))return;
    const request={role:state.actor,code,value};
    if(state.request)state.nextEdit=request;
    else state.request=request;
    seek(state.progress);
  }
  restore.onclick=()=>{
    delete state.request;delete state.nextEdit;delete state.contact;
    delete state.edits[state.actor];
    seek(state.progress);
  };

  overlay.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    const keys=Object.keys(controls).filter(id=>!state.handView || onHand(controls[id],state.handView.side));
    const index=keys.indexOf(selected().id);
    if(e.key==='Enter'||e.key===' ')sliders.querySelector('input')?.focus();
    else if(e.key==='Home')choose(keys[0]);
    else if(e.key==='End')choose(keys.at(-1));
    else if(['ArrowDown','ArrowRight'].includes(e.key))choose(keys[(index+1)%keys.length]);
    else if(['ArrowUp','ArrowLeft'].includes(e.key))choose(keys[(index+keys.length-1)%keys.length]);
    else return;
    e.preventDefault();
  });
  overlay.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
  overlay.addEventListener('wheel',e=>{
    e.preventDefault();
    camera.zoom(Math.exp(clamp(e.deltaY,-200,200)*.001));
  },{passive:false});
  overlay.addEventListener('pointerdown',e=>{
    if(!rig)return;
    if(e.pointerType==='mouse' && (e.button===1 || (e.button===0 && e.shiftKey))) {
      e.preventDefault();
      drag={id:e.pointerId,pan:true,x:e.clientX,y:e.clientY};
      overlay.setPointerCapture(e.pointerId);
      return;
    }
    if(e.button!==0)return;
    const dot=e.target.closest('[data-joint]');
    if(dot) {
      e.preventDefault();
      // Resolve overlapping hit targets by the nearest visible centre.
      const rect=overlay.getBoundingClientRect();
      let best=Infinity,id=dot.dataset.joint;
      for(const pt of overlay.querySelectorAll('.dot')) {
        const d=Math.hypot(pt.cx.baseVal.value+rect.left-e.clientX,pt.cy.baseVal.value+rect.top-e.clientY);
        if(d<best) {best=d;id=pt.parentNode.dataset.joint;}
      }
      choose(id);
    } else if(e.target.hasAttribute('data-axis')) {
      const axis=Number(e.target.dataset.axis),{code}=selected().fields[axis];
      const box=overlay.getBoundingClientRect();
      drag={id:e.pointerId,code,value:rig.values[code],
        angle:ringDrag(e.target.curve,e.clientX-box.left,e.clientY-box.top)};
      overlay.setPointerCapture(e.pointerId);
      seek(state.progress);
    }
  });
  overlay.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id)return;
    if(drag.pan) {
      camera.pan(e.clientX-drag.x,e.clientY-drag.y,renderer.canvas.clientHeight);
      drag.x=e.clientX;drag.y=e.clientY;
      return;
    }
    const rect=overlay.getBoundingClientRect();
    const delta=drag.angle(e.clientX-rect.left,e.clientY-rect.top);
    if(!delta && !drag.moved)return;
    drag.moved=true;
    edit(drag.code,Math.round(drag.value+delta));
  });
  overlay.addEventListener('lostpointercapture',()=>{drag=null;});

  const widgets=new Map();
  function axisField(joint,field) {
    const {code,label,axis}=field;
    const row=document.createElement('div'),name=document.createElement('label');
    row.className='axis-field axis-'+axis;
    if(code.endsWith('.shR') || code.endsWith('.hR'))row.classList.add('rotation');
    name.className='motion-label';
    name.textContent=label;
    const control=axisInput(field,joint.label,n=>edit(code,n),()=>{
      if(state.playing)seek(state.progress);
    });
    name.htmlFor=control.input.id='adjust-'+code.replace('.','-');
    row.append(name,control.box);
    widgets.set(code,control);
    return row;
  }
  function updateControls() {
    const j=selected();
    const key=!rig?'absent':!state.skeleton?'hidden':j.id;
    restore.disabled=!Object.keys(state.edits[state.actor]??{}).length;
    const note=get('exam-note');
    focus.hidden=!state.handView && (key!==j.id || !onHand(j));
    const action=state.handView?'Voltar à vista':'Focar mão';
    if(focus.textContent!==action)focus.textContent=action;
    if(last!==key) {
      last=key;
      widgets.clear();
      sliders.replaceChildren(...(key===j.id?inputsFor(j).map(f=>axisField(j,f)):[]));
      get('exam-joint').textContent=!rig?'Fora da cena':state.skeleton?j.label:'Esqueleto oculto';
    }
    const info=key!==j.id?(!rig?'Escolha outro quadro':'Ative para editar'):
      j.relative?'Variação neste quadro':'Ajuste neste quadro';
    if(note.textContent!==info)note.textContent=info;
    if(key!==j.id)return;
    for(const {code} of inputsFor(j))widgets.get(code).sync(rig.values[code],state.contact===code);
  }
  settings();
  return {
    configure(hasExaminer) {
      actor.querySelector('[value=examiner]').disabled=!hasExaminer;
      if(!hasExaminer)state.actor='patient';
      settings();
    },
    draw(scene,camera,{from,to,fraction}) {
      const meshes=dressView(scene.meshes,state.layers);
      // The ear markers and direction arrow in vestibular tests are
      // separate primitives outside the skinned head in the worker.
      if(meshes.some(mesh=>mesh.tag==='head')) {
        const move=from.patient.headMotion;
        for(const mesh of meshes)if(mesh.tag==='head'||mesh.tag==='guide')mesh.matrix=m4.mul(move,mesh.matrix);
      }
      rig=interpolateRig(from[state.actor],to?.[state.actor],fraction);
      if(!rig)leaveHand();
      if(state.handView) {
        const side=state.handView.side;
        const wrist=rig.nodes[side+'.wrist'].p,tip=rig.nodes[side+'.f12'].p;
        camera.track(wrist.map((n,i)=>n+.55*(tip[i]-n)));
      }
      renderer.draw(meshes,camera);
      wire?.(meshes,state.layers);
      updateControls();
      skeletonOverlay(overlay,renderer,state.skeleton && rig,selected(),controls,state.handView?.side);
    },
  };
}
