import { TINEL_BEATS, tinelPulse } from './tinel.js';
import { postureCut } from './runtime.js';
import { poseCache } from './pose-cache.js';

// Always sample each impact and rebound, including fast playback.
export const intervalsForSpeed = (speed, id) => id === 'tinel'
  ? 2 * TINEL_BEATS * Math.max(1, Math.ceil(1/speed)) : Math.max(10, Math.ceil(16/speed));
export const motionPulse = (time, id, reduced = false) => id === 'tinel'
  ? tinelPulse(time, reduced) : reduced ? 0 : Math.sin(time*Math.PI*8);

// Keep the solver off the event loop. The active queue brackets the
// visible pose. Reuse solved samples without changing the playback grid.
function mix(out,a,b,t) {
  if(!t) {out.set(a);return;}
  for(let i=0;i<a.length;i++) out[i]=a[i]+t*(b[i]-a[i]);
}

// WebGL interpolates the two samples directly. Keep the ordinary array
// interface for the software renderer and callers that inspect vertices.
function streamedGeometry(g) {
  g.version=g.colorVersion=0;
  for(const key of ['positions','normals']) {
    let data,version;
    Object.defineProperty(g,key,{enumerable:true,get(){
      if(version!==g.version) {
        const {from,to,fraction}=g.samples;
        data??=new Float32Array(from[key].length);
        mix(data,from[key],to[key],fraction);
        version=g.version;
      }
      return data;
    }});
  }
}

// Only the two visible endpoints need the paired vertices. Keep the
// CPU inspection mesh and shader inputs identical to the original ones.
function vectors(part,g) {
  if(!part.ribbon)return part;
  const slots=g.ribbons??=[];
  const hit=slots.findIndex(s=>s.token===part.token);
  if(hit>=0) {
    const [found]=slots.splice(hit,1);
    slots.push(found);
    return found;
  }
  const slot=slots.length===2?slots.shift():{};
  for(const key of ['positions','normals']){
    const src=part[key],out=slot[key]??=new Float32Array(src.length*2);
    for(let i=0,j=0;i<src.length;i+=3,j+=6){
      out[j]=out[j+3]=src[i];
      out[j+1]=out[j+4]=src[i+1];
      out[j+2]=out[j+5]=src[i+2];
    }
  }
  slot.token=part.token;
  slots.push(slot);
  return slot;
}

export function poseStream(schedule,fallback,worker=new Worker(new URL('./pose-worker.js',import.meta.url),{type:'module'}),seeks) {
  const assets=new Map(),palettes=new Map();
  const smallDevice=globalThis.navigator?.deviceMemory<=4 || globalThis.matchMedia?.('(pointer: coarse)').matches;
  const cache=poseCache((smallDevice?192:256)*1024*1024);
  let queue=[],pending,signature,start,display,stopped=false,previous,request,preview;
  let idle,settled=false,looking=false,exactTarget;
  const key=(s,reduced)=>[s.id,s.side,s.examiner,reduced,s.variant,s.speed,s.stepSeconds].join('|');
  const tick=(time,n)=>Math.floor(time*n+1e-7);
  function remember(sample,n,sequence) {
    const index=tick(sample.time,n);
    if(index/n===sample.time)cache.add(sequence,index,sample);
  }
  function solve(time,last,background=false) {
    const {id,side,examiner,variant,speed,stepSeconds,reduced,n}=request;
    const continuous=previous?.signature===signature && previous.time===last && !postureCut(id,last,time);
    pending={time,queue,signature,background,n,manual:variant && variant!=='{}'};
    worker.postMessage({id,side,examiner,variant,progress:time,
      elapsed:continuous?(time-last)*stepSeconds/speed:0,
      pulse:motionPulse(time,id,reduced),room:false,guides:false});
  }
  // A paused viewer can prepare the next exact poses at idle. Never
  // evict a useful sample just to speculate, or replay an editing gesture.
  function prefetch() {
    if(!settled||stopped||pending||looking||!previous||
       globalThis.document?.hidden||request.playing||request.scrubbing)return;
    const {n,end}=request;
    let last=previous.signature===signature?previous.time:queue.at(-1)?.time;
    if(last==null)return;
    let index=tick(last,n)+1;
    // Hovering another entry can briefly borrow the solver. Resume at
    // the first missing neighbour without carrying the other pose's inertia.
    if(previous.signature!==signature){
      while(index<=end*n&&cache.get(signature,index))last=index++/n;
    }
    if(last>=end||!cache.canPrefetch(signature,index)||last!==tick(last,n)/n)return;
    solve(index/n,last,true);
  }
  function fail(error) {
    if(stopped)return;
    stopped=true;
    seeks?.reset();
    worker.terminate();
    fallback(error);
  }
  worker.onerror=event=>fail(event.message);
  worker.onmessage=({data:{parts,channels,error}})=>{
    if(error) return fail(error);
    const job=pending;
    pending=null;
    // Static data is sent once, even when a seek cancels its first pose.
    // A small identity lets the GPU cache track samples without keeping
    // position arrays alive after they leave the queue.
    const token={};
    for(const part of parts) {
      const {base,id,colors}=part;
      part.token=token;
      if(base) {
        streamedGeometry(base.geometry);
        if(part.center) base.center=new Float32Array(3);
        assets.set(id,base);
        delete part.base;
      }
      if(colors)palettes.set(id,colors);
      else part.colors=palettes.get(id);
    }
    const sample={time:job.time,channels,parts:new Map(parts.map(p=>[p.id,p]))};
    previous={time:job.time,signature:job.signature};
    if(!job.manual&&(job.signature===signature||job.time===0))remember(sample,job.n,job.signature);
    if(job.queue===queue&&!job.background)queue.push(sample);
    if(job.signature===signature&&job.queue!==queue&&!job.background&&!job.manual)preview=sample;
    if(job.background&&job.queue===queue&&!request.playing&&!request.scrubbing&&queue.length>=2){
      prefetch();
      return;
    }
    schedule();
  };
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
    const n=intervalsForSpeed(speed,id);
    const release=request?.scrubbing&&!state.scrubbing&&!playing&&identity===signature;
    if(release)seeks?.finish();
    if(playing||state.scrubbing||identity!==signature||t!==exactTarget)exactTarget=undefined;
    request={id,side,examiner,speed,stepSeconds,playing,reduced,n,end,variant:state.variant,scrubbing:state.scrubbing};
    if(identity!==signature){
      seeks?.reset();
      seeks?.warm?.(request);
      cache.reserve(0);
      preview=null;
      // Avoid starting a long simulation while browsing the catalogue.
      clearTimeout(idle);
      idle=null;
      settled=false;
    }
    if(seeks&&state.scrubbing&&!playing&&identity===signature) {
      const i=tick(t,n);
      // A continuous simulation may already have the two adjacent samples.
      // Only request the optional packet on an actual seek cache miss.
      if(!cache.get(identity,i)||t!==i/n&&!cache.get(identity,i+1)){
        const zero=cache.get(identity,0);
        // A side change keeps the slider position. Prepare the missing
        // origin for that side without replacing the visible selection.
        if(!zero&&!pending&&t>0&&seeks.available?.(request))solve(0,0,true);
        const pair=seeks.read(request,t,i,zero,assets,
          bytes=>cache.reserve(bytes,identity),()=>{if(request.scrubbing)schedule();});
        if(pair){
          if(queue.length||pending?.queue===queue)queue=[];
          start=t;
          preview=null;
          if(pair.length===1)return present(id,pair[0].time,pair[0]);
          return between(id,t,...pair);
        }
      }
    }
    // On release, an off-grid target needs its own solved mesh, even when
    // the interpolated preview has already reached the same timestamp.
    const exact=release&&tick(t,n)/n!==t;
    if(exact)exactTarget=t;
    if(exact || identity!==signature || t<(queue[0]?.time??start) || t>(queue.at(-1)?.time??start)) {
      signature=identity;
      display=null;
      start=t;
      queue=[];
    }
    if(!queue.length&&t!==exactTarget){
      const i=tick(t,n),a=cache.get(signature,i),b=cache.get(signature,i+1);
      if(a&&(a.time===t||b))queue=b?[a,b]:[a];
    }
    if(queue[0]?.time===exactTarget)exactTarget=undefined;
    while(queue.length>1 && t>=queue[1].time) queue.shift();
    while(queue.length<(playing?3:2)){
      const tail=queue.at(-1);
      if(tail&&tail.time>=end)break;
      const last=tail?.time??t,index=tick(last,n)+1;
      const hit=tail&&cache.get(signature,index);
      if(hit){queue.push(hit);continue;}
      if(tail&&!playing&&!settled){
        idle??=setTimeout(()=>{settled=true;idle=null;schedule();},400);
        break;
      }
      if(!pending)solve(tail?Math.min(end,index/n):t,last);
      break;
    }
    if(!queue.length){
      // During a cold drag, present completed requests in order instead
      // of continuously discarding them. Their own time drives the guides.
      if(!state.scrubbing||!preview)return null;
      const ready=preview;
      preview=null;
      return present(id,ready.time,ready);
    }
    if(t===0&&queue[0].time===0&&!playing)seeks?.prepare?.(request,queue[0],assets,
      bytes=>cache.reserve(bytes,identity),()=>{if(request.scrubbing)schedule();});
    preview=null;
    prefetch();
    if(display?.time===t&&display.from===queue[0])return display.surfaces;
    return between(id,t,queue[0],queue[1]);
  }
  function between(id,t,a,b) {
    // Switch both the surface and the inspection rig with the posture.
    if(b && postureCut(id,a.time,b.time)) {
      if(postureCut(id,a.time,t))a=b;
      b=null;
    }
    return present(id,t,a,b);
  }
  function present(id,t,a,b) {
    const fraction=b?(t-a.time)/(b.time-a.time):0;
    // An examiner may enter or leave at a step boundary. Never morph
    // between actors or between different patterns of clothing.
    const parts=fraction>0?b.parts:a.parts;
    let patient,examinerBody;
    const clothing=[];
    for(const [id,part] of parts) {
      const mesh=assets.get(id),g=mesh.geometry;
      const before=a.parts.get(id)??part;
      if(part.colors && part.colors!==g.colors) {
        g.colors=part.colors;
        g.colorVersion++;
      }
      const from=vectors(before,g);
      g.samples={from,to:before===part?from:vectors(part,g),fraction:before===part?0:fraction};
      if(part.center) mix(mesh.center,before.center,part.center,fraction);
      g.version++;
      if(mesh.material!==1) clothing.push(mesh);
      else if(mesh.tag==='body') patient=mesh;
      else examinerBody=mesh;
    }
    const surfaces={time:t,advance(){},patient:()=>patient,examiner:()=>examinerBody,
      dress(scene){scene.meshes.push(...clothing);}};
    if(a.channels) surfaces.channels={from:a.channels,to:b?.channels,fraction};
    display={time:t,surfaces,from:a};
    return surfaces;
  }
  function prime(state,end,reduced) {
    if(!stopped&&state.progress===0&&!state.playing)view(state,end,reduced);
  }
  // Give a selection priority over idle simulation. A hover only prepares
  // the initial pose. It never changes what is on screen.
  function anticipate(state,reduced) {
    if(stopped||pending||!request||request.playing||request.scrubbing||state.variant)return;
    const target=key(state,reduced);
    if(target===signature||cache.get(target,0))return;
    const {id,side,examiner,speed}=state,n=intervalsForSpeed(speed,id);
    pending={time:0,signature:target,background:true,n};
    worker.postMessage({id,side,examiner,progress:0,elapsed:0,
      pulse:motionPulse(0,id,reduced),room:false,guides:false});
  }
  function browsing(active) {
    looking=active;
    if(!active)prefetch();
  }
  return {view,limit,prime,anticipate,browsing};
}
