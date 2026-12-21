// Sweep one manual edit from the accepted pose. Angular steps set the
// sampling resolution, never a permitted range. Refine first contact without
// skipping across an obstacle on a large typed or coalesced pointer change.
export function sweep(start,goal,blocked,period=360) {
  if(!Number.isFinite(goal)||!Number.isFinite(start))throw Error('Valor inválido.');
  if(start===goal)return {value:start,contact:false};
  // One full cycle already tests every orientation. Preserve the user's
  // turn count in the control when the whole path is clear.
  const delta=goal-start;
  const extent=Math.sign(delta)*Math.min(Math.abs(delta),period);
  const count=Math.ceil(Math.abs(extent)/4);
  let safe=start;
  for(let i=1;i<=count;i++) {
    const value=i===count && Math.abs(delta)<=period?goal:start+extent*i/count;
    if(!blocked(value)) {safe=value;continue;}
    let stop=value;
    while(Math.abs(stop-safe)>.025) {
      const mid=(safe+stop)/2;
      if(mid===safe || mid===stop)break;
      if(blocked(mid))stop=mid;
      else safe=mid;
    }
    return {value:safe,contact:true};
  }
  return {value:goal,contact:false};
}

export function cycle(code) {
  // The neck shares rotation between the two cervical frames (.32 / .68).
  // A grip changes several phalanges together in percentages.
  if(code.startsWith('neck.'))return 25*360;
  if(code.endsWith('.grip'))return 20*360;
  return 360;
}

// The room uses axis-aligned unit cubes and a rounded head pad with
// x⁴ + y⁴ + z⁴ = 1. Read the transforms from this frame, excluding shadows.
export function roomSupports(meshes) {
  const supports=[];
  for(const {tag,geometry,matrix:m} of meshes) {
    if(tag!=='room' || (geometry!=='cube' && !geometry?.positions))continue;
    const pad=geometry!=='cube',scale=pad?1:.5;
    const half=[m[0]*scale,m[5]*scale,m[10]*scale];
    supports.push({center:m.slice(12,15),half,pad});
  }
  return supports;
}

// Clip the vertex path against each slab. A narrow leg can be crossed
// entirely between two samples. At an existing contact allow sliding out.
function entersSupport(p,q,i,{center,half,pad}) {
  let first=0,last=1,from=-Infinity,to=-Infinity;
  for(let j=0;j<3;j++) {
    const a=p[i+j]-center[j],b=q[i+j]-center[j],h=half[j];
    if(Math.min(a,b)>=h || Math.max(a,b)<=-h)return false;
    from=Math.max(from,Math.abs(a)-h);
    to=Math.max(to,Math.abs(b)-h);
    if(a===b)continue;
    const u=(-h-a)/(b-a),v=(h-a)/(b-a);
    first=Math.max(first,Math.min(u,v));
    last=Math.min(last,Math.max(u,v));
    if(first>=last)return false;
  }
  if(!pad)return from>=0 || to<from-.00001;
  function radius(t) {
    let r=0;
    for(let j=0;j<3;j++)r+=((p[i+j]*(1-t)+q[i+j]*t-center[j])/half[j])**4;
    return r;
  }
  const before=radius(0);
  return before<1 ? radius(1)<before-.00001 : Math.min(radius(1),radius((first+last)/2))<1;
}

export function supportContact(before,after,supports=[]) {
  for(let i=0;i<after.length;i+=3) {
    if(after[i+1]<Math.min(0,before[i+1])-.00001)return true;
    if(!supports.length || (after[i]===before[i] && after[i+1]===before[i+1] && after[i+2]===before[i+2]))continue;
    for(const support of supports)if(entersSupport(before,after,i,support))return true;
  }
  return false;
}
