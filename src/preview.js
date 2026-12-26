// Local inspection of the same worker stream and geometry used by the player.
import { inspector } from './inspection.js';
import { OrbitCamera, SceneRenderer } from './manobras-vestibulares/engine.js';
import { MANEUVERS } from './exame-fisico/data.js';
import { cameraPreset } from './exame-fisico/rig.js';
import { catalog, frameAt, postureCut } from './exame-fisico/runtime.js';
import { intervalsForSpeed, motionPulse, poseStream } from './exame-fisico/pose-stream.js';

export { catalog };

export function preview(canvas, state, update, fail) {
  let pending, last, stopped, reset = !state.orbit, shown;
  const schedule = () => {
    if (!pending && !stopped) pending=requestAnimationFrame(draw);
  };
  const camera = new OrbitCamera(canvas,schedule);
  const renderer = new SceneRenderer(canvas);
  if (state.orbit) Object.assign(camera,state.orbit);
  const worker=new Worker(new URL('./preview-worker.js',import.meta.url),{type:'module'});
  const stream = poseStream(schedule,error=>{stopped=true;fail(error);},worker);
  const editor=inspector(renderer,state,seek,schedule,camera);
  const current = () => catalog.find(m=>m.id===state.id);
  new ResizeObserver(schedule).observe(canvas);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();fail('Contexto gráfico perdido.');});
  canvas.addEventListener('webglcontextrestored',()=>location.reload());

  function draw(time) {
    pending=0;
    try {
      const {id,side,playing,speed}=state, end=current().steps.length-1;
      if (playing && last!=null) {
        const next=Math.min(end,state.progress+Math.min(time-last,125)*speed/2400);
        state.progress=stream.limit(state,next,false);
        if (state.progress>=end) state.playing=false;
      }
      last=time;
      state.variant=JSON.stringify({...state.edits,request:state.request});
      // Edited frames are stationary. A future sample would otherwise
      // apply the same manual gesture to a different pose.
      const frozen=state.request||Object.keys(state.edits).length;
      const surfaces=stream.view(state,frozen?state.progress:end,false);
      if (!surfaces) { update(false); return; }
      if(state.request) {
        const role=state.request.role;
        const {accepted,contact}=surfaces.channels.from;
        if(accepted) {
          if(Object.keys(accepted).length)state.edits[role]=accepted;
          else delete state.edits[role];
        }
        state.contact=contact?state.request.code:null;
        state.request=state.nextEdit;
        delete state.nextEdit;
        if(state.request)schedule();
      }
      const scene=frameAt({...state,pulse:motionPulse(state.progress,id)},surfaces);
      if (shown?.id===id && postureCut(id,shown.progress,state.progress)) {
        delete state.handView;
        reset=true;
      }
      shown={id,progress:state.progress};
      if (reset) {
        camera.offset=[0,0,0];
        const m=MANEUVERS.find(m=>m.id===id);
        const posture=m?.steps[Math.ceil(state.progress-1e-8)]?.posture;
        if (m) Object.assign(camera,cameraPreset(posture?{...m,posture}:m,side));
        else camera.set('iso');
        reset=false;
      }
      editor.draw(scene,camera,surfaces.channels);
      const {azimuth,elevation,radius}=camera;
      state.orbit={azimuth,elevation,radius,target:camera.target,offset:camera.offset};
      update(true);
      if (state.playing) schedule();
    } catch(error) { state.playing=false; fail(error.message); }
  }

  function seek(value, recenter=false) {
    if (value!==state.progress || recenter) {
      if(value!==state.progress)state.edits={};
      delete state.request;delete state.nextEdit;delete state.contact;
    }
    state.playing=false;
    state.progress=Math.max(0,Math.min(current().steps.length-1,value));
    if (recenter) {delete state.handView;reset=true;}
    schedule();
  }
  function play() {
    state.edits={};
    delete state.request;delete state.nextEdit;delete state.contact;
    if (state.progress>=current().steps.length-1) state.progress=0;
    state.playing=!state.playing;
    last=null;
    schedule();
  }
  schedule();
  editor.configure(current().examiner);
  return {seek,play,schedule,configure:editor.configure,step:direction=>{
    const n=intervalsForSpeed(state.speed,state.id);
    seek((Math.round(state.progress*n)+direction)/n);
  }};
}
