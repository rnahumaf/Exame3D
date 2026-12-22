import { axisInput } from '../src/axis-input.js';
import { turnView } from '../src/selection-orbit.js';
import * as initialControls from './poses.js';
import { renderer, jointOverlay } from './render.js';

const get = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const read = () => {
  try { return JSON.parse(sessionStorage.getItem('exame3d')) || {}; }
  catch { return {}; }
};
const saved = read();
let id = saved.id || 'crane';
const defaults = [.42, -Math.PI/2, Math.PI+.4].map(yaw=>({yaw,pitch:.09,x:0,y:0,scale:1}));
const views = [...document.querySelectorAll('section')].map((el,i)=>({
  el, camera:{...defaults[i],...saved.views?.[i]},
}));
const options = {};
for (const key of ['clothes','skin','hair','wire','skeleton']) {
  const el=get(key);
  options[key]=el.checked=saved[key]??el.checked;
  el.addEventListener('change',()=>{
    options[key]=el.checked;
    if (key==='hair' && el.checked && !hairLoaded && loaded && !inFlight) requestPose();
    else if ((key==='clothes' || key==='hair') && el.checked) settle();
    schedule();
    save();
  });
}
const cameras = () => views.map(({camera:{yaw,pitch,scale,x,y}})=>({yaw,pitch,scale,x,y}));
function save() {
  sessionStorage.setItem('exame3d',JSON.stringify({...options,id,selection,active,field,values:dirty?values:undefined,views:cameras(),framing:screen?.framing}));
}
function status(label,state='live',message='') {
  get('status').dataset.state=state;
  get('status').textContent=label;
  get('message').textContent=message;
  get('message').hidden=!message;
}
let screen, pending=0;
function schedule() {
  if(pending)return;
  pending=requestAnimationFrame(()=>{
    pending=0;
    screen?.draw(views,options);
    redraw();
  });
}
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
for (const {el,camera:c} of views) {
  let last;
  const orbit=(dx,dy)=>{
    const node=options.skeleton && rig?.nodes.find(n=>n.id===selection);
    turnView(c,dx,dy,screen?.center,node?.p);
  };
  const zoom=(factor,x=0,y=0)=>{
    const scale=clamp(c.scale*factor,.42,14);
    const shift=(1-c.scale/scale)/(c.pixels||1);
    c.x-=x*shift;c.y-=y*shift;
    c.scale=scale;
    schedule();
    save();
  };
  el.addEventListener('pointerdown',e=>{
    if(!e.isPrimary)return;
    el.setPointerCapture(e.pointerId);
    last=e;
  });
  el.addEventListener('lostpointercapture',()=>{last=null;save();});
  el.addEventListener('pointermove',e=>{
    if(!last || last.pointerId!==e.pointerId)return;
    const dx=e.clientX-last.clientX,dy=e.clientY-last.clientY;
    if(e.shiftKey || e.buttons!==1){
      c.x+=dx/(c.pixels||1);c.y-=dy/(c.pixels||1);
    }else{
      orbit(-dx*.009,dy*.009);
    }
    last=e;
    schedule();
  });
  el.addEventListener('contextmenu',e=>e.preventDefault());
  el.addEventListener('wheel',e=>{
    if(e.ctrlKey)return;
    e.preventDefault();
    const box=el.getBoundingClientRect();
    zoom(Math.exp(-clamp(e.deltaY*(e.deltaMode?16:1),-180,180)*.0017),
      e.clientX-box.left-box.width/2,box.top+box.height/2-e.clientY);
  },{passive:false});
  el.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.key==='+'||e.key==='=')zoom(1.18);
    else if(e.key==='-')zoom(1/1.18);
    else if(e.key.startsWith('Arrow')){
      const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
      const dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
      if(e.shiftKey){c.x+=dx*.05/c.scale;c.y+=dy*.05/c.scale;}
      else orbit(dx*.15,dy*.15);
    }else if(e.key==='Home') Object.assign(c,defaults[views.findIndex(v=>v.el===el)]);
    else return;
    e.preventDefault();schedule();save();
  });
}
get('reset').onclick=()=>{
  views.forEach((v,i)=>Object.assign(v.camera,defaults[i]));
  screen?.recenter();
  schedule();save();
};

let {articulations} = initialControls;
const panel = get('selection'), joint = get('joint'), axes = get('axes');
// Formerly one select option described all three hinges of a digit.
if(saved.selection && /\.(finger\d|thumb)$/.test(saved.selection)) {
  const [side,key]=saved.selection.split('.');
  const part=saved.field??0;
  saved.selection=side+'.'+(key==='thumb'?['base','mcp','ip'][part]:'f'+key.at(-1)+part);
  saved.field=key==='thumb' && part===0?3:0;
}
let selection = articulations[saved.selection] ? saved.selection : 'right.elbow';
let active = saved.active ?? 0, field = articulations[selection].fields[saved.field] ? saved.field : 0;
let values = saved.values, rig, pendingEdit, inFlight=false, dirty=!!saved.values;
function installControls(controls) {
  ({articulations}=controls);
  if (!Object.hasOwn(articulations,selection)) selection='right.elbow';
  if (!articulations[selection].fields[field]) field=0;
  joint.replaceChildren(...Object.values(articulations).map(item=>new Option(item.label,item.id)));
  buildPanel();
}
function notice(text) {
  get('notice').textContent=text;
}
function selectJoint(key,index=0,part=0) {
  field=part;
  active=index;
  selection=key;
  joint.value=key;
  notice('');
  buildPanel();
  schedule();save();
  return values?.[articulations[selection].fields[part].code];
}
joint.addEventListener('change',()=>selectJoint(joint.value));
function panelPosition(p) {
  if (panel.hidden || !p) return;
  const w=panel.offsetWidth, h=panel.offsetHeight;
  const region=views[active].el, main=region.parentElement;
  const left=region.offsetLeft, right=left+region.clientWidth;
  const narrow=main.clientWidth<=520;
  let x = p.x-left>w+50 ? left+16 : right-w-16;
  if (active!==0 && region.clientWidth<w+135) x=left-w-12;
  const y=narrow ? (p.y<main.clientHeight/2 ? main.clientHeight-h-9 : 8)
    : p.y+86+h<main.clientHeight ? p.y+86 : p.y-h-76;
  panel.style.left=Math.round(narrow?9:clamp(x,8,main.clientWidth-w-8))+'px';
  panel.style.top=Math.round(clamp(y,8,main.clientHeight-h-8))+'px';
}
function redraw() {
  const shown=options.skeleton && rig;
  panel.hidden=!shown;
  const anchor=overlay.draw(shown,screen?.center,selection,active,field,articulations);
  if (!panel.matches(':has(.dragging,input:focus)')) panelPosition(anchor);
}
const axisFields=[];
function buildPanel() {
  joint.value=selection;
  axes.replaceChildren();
  axisFields.length=0;
  if (!values) return;
  for (const [i,c] of articulations[selection].fields.entries()) {
    const row=document.createElement('div');
    row.className='axis axis-'+c.axis;
    const angle=axisInput(c,articulations[selection].label,n=>edit(c.code,n),()=>{field=i;schedule();});
    const name=document.createElement('label');
    name.textContent=c.label;
    name.htmlFor=angle.input.id='move-'+i;
    row.append(name,angle.box);
    axes.append(row);
    axisFields.push({c,angle});
  }
  syncPanel();
}
function syncPanel(contact=false) {
  if (!values) return;
  for (const {c,angle} of axisFields)angle.sync(values[c.code],contact);
}
function edit(code,value) {
  if (!values || !Number.isFinite(value)) return;
  if (inFlight) {pendingEdit={code,value};return;}
  requestPose({code,value});
}
const overlay=jointOverlay(views,selectJoint,edit);
get('restore').addEventListener('click',()=>{
  values=undefined;dirty=false;pendingEdit=null;
  notice('');
  requestPose();
});
get('copy').addEventListener('click',async()=>{
  if (!values || inFlight) {notice('Aguarde a posição final.');return;}
  const state={format:'exame3d-pose/1',pose:id,joint:selection,channel:articulations[selection].fields[field].code,
    values,view:active,cameras:cameras(),framing:screen.framing};
  try {
    await navigator.clipboard.writeText(JSON.stringify(state,null,2));
    notice('Pose copiada.');
  } catch {
    const area=document.createElement('textarea');
    area.setAttribute('aria-label','Dados da pose');
    area.value=JSON.stringify(state);
    get('notice').replaceChildren('Use Ctrl+C para copiar.',area);area.select();
  }
});

let current,revision,serial=0,loaded=false,needMapping=true,hairLoaded=false,fit=!saved.framing;
function fail(detail){
  inFlight=false;
  pendingEdit=null;
  if (loaded) {get('pose').disabled=false;syncPanel();}
  status(loaded?'Última malha válida':'Não foi possível carregar','error',detail);
}
// A new pose invalidates any pending frame. Stop ticking hidden layers.
let remaining=0,lastTick=0,motionFrame=0;
function settle() {
  remaining=.85;
  lastTick=performance.now();
  scheduleMotion();
}
function dynamic() {return options.clothes || (options.hair && hairLoaded);}
function scheduleMotion() {
  if (!remaining || !dynamic() || inFlight || motionFrame) return;
  const token=serial;
  motionFrame=requestAnimationFrame(now=>{
    motionFrame=0;
    if (token!==serial || !dynamic() || inFlight || !loaded) return;
    const seconds=Math.min(.067,(now-lastTick)/1000);
    if (seconds<1/60) {scheduleMotion();return;}
    lastTick=now;
    remaining=Math.max(0,remaining-seconds);
    current.postMessage({serial:token,seconds,hair:options.hair && hairLoaded,clothes:options.clothes});
  });
}
function requestPose(edit){
  cancelAnimationFrame(motionFrame);motionFrame=remaining=0;
  inFlight=true;
  if (!edit) {
    get('pose').disabled=true;
    status('Atualizando','busy');
  }
  const keep=edit || dirty;
  current.postMessage({id,serial:++serial,values:keep?values:undefined,edit,needMapping,hair:options.hair});
}
function reload(stamp){
  current?.terminate();
  pendingEdit=null;
  revision=stamp;needMapping=true;
  let nextControls;
  current=new Worker('/rev/'+stamp+'/studio/worker.js',{type:'module'});
  current.onerror=e=>fail(e.message||'Confira os módulos do motor. A janela tentará novamente ao salvar.');
  current.onmessage=async ({data})=>{
    if(data.serial!==serial)return;
    if(data.error){fail(data.error);return;}
    try {
      if(data.motion){
        screen.updateMotion(data.motion);
        schedule();
        scheduleMotion();
        return;
      }
      const newRevision=document.body.dataset.revision!==stamp;
      if (newRevision) {
        nextControls=await import('/rev/'+stamp+'/studio/poses.js');
        if (data.serial!==serial || stamp!==revision) return;
      }
      screen.replace(data.layers,fit,data.mapping);
      needMapping=false;
      fit=false;
      loaded=true;inFlight=false;hairLoaded=Boolean(data.layers.hair);
      rig=data.rig;values=data.values;
      dirty=Object.keys(values).some(k=>values[k]!==data.initial[k]);
      id=data.id;
      if (get('pose').disabled) {
        get('pose').replaceChildren(...data.names.map(([key,label])=>new Option(label,key)));
        get('pose').value=id;
        get('pose').disabled=false;
        get('metrics').textContent=data.count.toLocaleString('pt-BR')+' vértices';
      }
      if (newRevision) installControls(nextControls);
      get('status').title='Atualizado às '+new Date().toLocaleTimeString('pt-BR');
      document.body.dataset.revision=stamp;
      status('Ao vivo');
      if (!pendingEdit) {syncPanel(!!data.reason);notice(data.fallback?'Os campos inválidos voltaram aos valores iniciais.':'');}
      schedule();save();
      if (pendingEdit) {
        const next=pendingEdit;pendingEdit=null;
        requestPose(next);
      } else if (options.hair && !hairLoaded) requestPose();
      else settle();
    }catch(error){fail(error.message);}
  };
  requestPose();
}
get('pose').onchange=e=>{
  id=e.target.value;values=undefined;dirty=false;fit=true;
  pendingEdit=null;requestPose();
};
function start() {
  screen=renderer(canvas,screen?.framing ?? saved.framing);
  new ResizeObserver(schedule).observe(canvas);
  const stream=new EventSource('/events');
  stream.onmessage=({data})=>{
    const event=JSON.parse(data);
    if(event.kind==='layout'){save();location.reload();return;}
    if(event.revision!==revision||event.kind==='connect')reload(event.revision);
  };
  stream.onerror=()=>status('Reconectando','busy');
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();fail('Aguardando a recuperação do contexto gráfico.');
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    screen=renderer(canvas,screen?.framing ?? saved.framing);
    reload(revision);
  });
}
const mode=get('mode');
const params=new URLSearchParams(location.search);
const requested=params.get('manobra');
mode.value=requested?'exam':'pose';
mode.addEventListener('change',()=>{
  if (mode.value==='pose') location.search='';
  else {
    const last=sessionStorage.getItem('exam-id')||'gaveta-anterior';
    location.search='?manobra='+encodeURIComponent(last);
  }
});

async function startExam() {
  document.body.classList.add('exam');
  const {catalog,preview}=await import('../src/preview.js');
  const select=get('maneuver'), range=get('timeline');
  get('transport').append(get('status'));
  get('view-tools').append(get('reset'));
  select.replaceChildren(...catalog.map(m=>new Option(m.title,m.id)));
  const find=id=>catalog.find(m=>m.id===id)??catalog[0];
  let item=find(requested);
  let saved={};
  try {saved=JSON.parse(sessionStorage.getItem('exam'))||{};} catch {}
  const state={speed:1,guides:false,side:-1,...(saved.id===item.id?saved:{}),
    id:item.id,examiner:true,playing:false};
  const failure=message=>status('Erro','error',String(message));
  function configure() {
    const end=item.steps.length-1;
    state.progress=clamp(state.progress??(item.id.startsWith('gaveta-')?1:0),0,end);
    if (!item.examiner) state.actor='patient';
    if (!item.sides.length) state.side=-1;
    select.value=state.id;
    select.title=item.title;
    get('side').hidden=!item.sides.length;
    get('side').value=state.side;
    get('guides').checked=state.guides;
    get('speed').value=state.speed;
    range.max=end;
    sessionStorage.setItem('exam-id',state.id);
    history.replaceState(null,'','?manobra='+state.id);
  }
  function update(ready) {
    const index=Math.ceil(state.progress-1e-8);
    range.value=state.progress;
    get('previous').disabled=state.progress<=0;
    get('next').disabled=state.progress>=item.steps.length-1;
    get('play').textContent=state.playing?'Pausar':'Reproduzir';
    get('stage').textContent=(index+1)+' / '+item.steps.length+' · '+item.steps[index];
    range.setAttribute('aria-valuetext',get('stage').textContent);
    sessionStorage.setItem('exam',JSON.stringify(state));
    if (ready) status('Ao vivo');
    else status('Carregando','busy');
  }
  configure();
  const view=preview(get('exam-canvas'),state,update,failure);
  select.onchange=()=>{
    item=find(select.value);
    state.edits={};
    state.id=item.id;
    view.configure(item.examiner);
    state.progress=undefined;
    configure();
    view.seek(state.progress,true);
  };
  get('guides').onchange=e=>{state.guides=e.target.checked;view.schedule();};
  get('speed').onchange=e=>{state.speed=Number(e.target.value);view.schedule();};
  get('side').onchange=e=>{state.edits={};state.side=Number(e.target.value);view.seek(state.progress,true);};
  range.oninput=()=>view.seek(Number(range.value));
  get('play').onclick=view.play;
  get('previous').onclick=()=>view.step(-1);
  get('next').onclick=()=>view.step(1);
  get('reset').onclick=()=>view.seek(state.progress,true);
  const stream=new EventSource('/events');
  stream.onmessage=({data})=>{
    const event=JSON.parse(data);
    if (event.kind!=='connect'||(revision && revision!==event.revision)) location.reload();
    else {revision=event.revision;document.body.dataset.revision=revision;view.schedule();}
  };
  stream.onerror=()=>status('Reconectando','busy');
}
if (requested) startExam().catch(e=>status('Erro','error',e.message));
else try{start();}catch(error){fail(error.message);}
