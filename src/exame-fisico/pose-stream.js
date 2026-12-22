import { TINEL_BEATS, tinelPulse } from './tinel.js';

// Always sample each impact and rebound, including fast playback.
export const intervalsForSpeed = (speed, id) => id === 'tinel'
  ? 2 * TINEL_BEATS * Math.max(1, Math.ceil(1/speed)) : Math.max(10, Math.ceil(16/speed));
export const motionPulse = (time, id, reduced = false) => id === 'tinel'
  ? tinelPulse(time, reduced) : reduced ? 0 : Math.sin(time*Math.PI*8);

// Keep the expensive pose solver off the event loop. Retain the bracketing
// poses plus at most one future sample. Guides and camera use the exact UI
// time via frameAt. Mesh identities stay stable for the renderer's buffers.
function mix(out,a,b,t) {
  if(!t) {out.set(a);return;}
  for(let i=0;i<a.length;i++) out[i]=a[i]+t*(b[i]-a[i]);
}

export function poseStream(schedule,fallback,worker=new Worker(new URL('./pose-worker.js',import.meta.url),{type:'module'})) {
  const assets=new Map();
  let queue=[],pending,signature,start,display,stopped=false;
  function fail(error) {
    if(stopped)return;
    stopped=true;
    worker.terminate();
    fallback(error);
  }
  worker.onerror=event=>fail(event.message);
  worker.onmessage=({data:{parts,channels,error}})=>{
    if(error) return fail(error);
    const job=pending;
    pending=null;
    // Static data is sent once, even when a seek cancels its first pose.
    for(const part of parts) {
      const {base,id,positions,normals,colors}=part;
      if(base) {
        const g=base.geometry;
        g.version=g.colorVersion=0;
        g.positions=new Float32Array(positions.length);
        g.normals=new Float32Array(normals.length);
        if(part.center) base.center=new Float32Array(3);
        assets.set(id,base);
        delete part.base;
      }
      if(colors) {
        const g=assets.get(id).geometry;
        g.colors=colors;
        g.colorVersion++;
      }
    }
    if(job.queue===queue) queue.push({time:job.time,channels,parts:new Map(parts.map(p=>[p.id,p]))});
    schedule();
  };
  const key=(s,reduced)=>[s.id,s.side,s.examiner,reduced,s.variant].join('|');
  function limit(state,next,reduced) {
    if(key(state,reduced)!==signature || !queue.length || state.progress<start) return state.progress;
    // Interpolation alone can skip the exact frame where the fingertip
    // meets the wrist, even with both poses ready in the worker queue.
    if(state.id==='tinel' && !reduced && state.examiner && state.progress<1) {
      const impact = Math.max(2, Math.floor(state.progress * TINEL_BEATS) + 1) / TINEL_BEATS;
      next = Math.min(next, impact);
    }
    return Math.max(state.progress,Math.min(next,queue.at(-1).time));
  }
  function view(state,end,reduced) {
    const {progress:t,id,side,examiner,speed,playing,stepSeconds=2.4}=state,identity=key(state,reduced);
    if(identity!==signature || t<(queue[0]?.time??start) || t>(queue.at(-1)?.time??start)) {
      signature=identity;
      display=null;
      start=t;
      queue=[];
    }
    while(queue.length>1 && t>=queue[1].time) queue.shift();
    // One step in reserve even when paused, so Play can start immediately.
    const tail=queue.at(-1);
    if(!pending && (!tail || (queue.length<(playing?3:2) && tail.time<end))) {
      const last=tail?.time??t, n=intervalsForSpeed(speed,id);
      const time=tail?Math.min(end,(Math.floor(last*n+1e-7)+1)/n):t;
      pending={time,queue};
      worker.postMessage({id,side,examiner,variant:state.variant,progress:time,elapsed:(time-last)*stepSeconds/speed,
        pulse:motionPulse(time,id,reduced),room:false,guides:false});
    }
    if(!queue.length) return null;
    if(display?.time===t) return display.surfaces;
    const [a,b]=queue;
    const fraction=b?(t-a.time)/(b.time-a.time):0;
    // An examiner may enter or leave at a step boundary. Never morph
    // between actors or between different patterns of clothing.
    const parts=fraction>0?b.parts:a.parts;
    let patient,examinerBody;
    const clothing=[];
    for(const [id,part] of parts) {
      const mesh=assets.get(id),g=mesh.geometry;
      const before=a.parts.get(id)??part;
      mix(g.positions,before.positions,part.positions,fraction);
      mix(g.normals,before.normals,part.normals,fraction);
      if(part.center) mix(mesh.center,before.center,part.center,fraction);
      g.version++;
      if(mesh.material!==1) clothing.push(mesh);
      else if(mesh.tag==='body') patient=mesh;
      else examinerBody=mesh;
    }
    const surfaces={advance(){},patient:()=>patient,examiner:()=>examinerBody,
      dress(scene){scene.meshes.push(...clothing);}};
    if(a.channels) surfaces.channels={from:a.channels,to:b?.channels,fraction};
    display={time:t,surfaces};
    return surfaces;
  }
  return {view,limit};
}
