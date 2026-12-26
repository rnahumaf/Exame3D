// A sheet in metres, with one particle per pattern vertex. The integrator
// has no skeleton dependency. Bodies, seams and supports enter as contacts.
export const STEP = 1/90;

export function fabric({positions,quads,mobility,stretch=.8,shear=.35,bend=.15,damping=12}) {
  const count=positions.length/3;
  if (mobility.length!==count || quads.length%4) throw Error('Molde de tecido inválido.');
  const current=positions.slice(), previous=positions.slice(), velocity=new Float32Array(positions.length);
  const ends=[],edges=[], neighbors=Array.from({length:count},()=>[]), linked=new Set();
  function link(i,j,stiffness) {
    const key=Math.min(i,j)*count+Math.max(i,j);
    if (linked.has(key)) return;
    linked.add(key);
    const a=3*i,b=3*j,total=mobility[i]+mobility[j];
    if (!total) return;
    const rest=Math.hypot(positions[a]-positions[b],positions[a+1]-positions[b+1],positions[a+2]-positions[b+2]);
    if (rest>1e-6) {
      ends.push(a,b);
      edges.push(rest,stiffness*mobility[i]/total,stiffness*mobility[j]/total);
    }
  }
  for (let q=0;q<quads.length;q+=4) {
    for (let j=0;j<4;j++) {
      const a=quads[q+j],b=quads[q+(j+1)%4];
      if (!neighbors[a].includes(b)) {neighbors[a].push(b);neighbors[b].push(a);}
      link(a,b,stretch);
    }
    link(quads[q],quads[q+2],shear);
    link(quads[q+1],quads[q+3],shear);
  }
  // Resist a sharp fold by joining the opposite ends of two adjacent spans.
  // Panel diagonals already have a shear constraint.
  for (const row of neighbors) for (const i of row) for (const j of row) if (i<j) link(i,j,bend);
  const indices=Uint32Array.from(ends),constraints=Float32Array.from(edges), decay=Math.exp(-STEP*damping);
  function relax(reverse) {
    const stride=reverse?-1:1;
    let j=reverse?constraints.length-3:0;
    for(let i=reverse?indices.length-2:0;i>=0 && i<indices.length;i+=2*stride,j+=3*stride) {
      const a=indices[i],b=indices[i+1];
      const x=current[b]-current[a], y=current[b+1]-current[a+1], z=current[b+2]-current[a+2];
      const d=Math.sqrt(x*x+y*y+z*z);
      if (d<1e-8) continue;
      const strain=1-constraints[j]/d;
      const u=strain*constraints[j+1],v=strain*constraints[j+2];
      current[a]+=u*x;current[a+1]+=u*y;current[a+2]+=u*z;
      current[b]-=v*x;current[b+1]-=v*y;current[b+2]-=v*z;
    }
  }
  function reset(points=positions) {
    current.set(points);
    velocity.fill(0);
  }
  function step(contact,gravity=[0,-9.81,0]) {
    previous.set(current);
    for (let v=0;v<current.length;v+=3) {
      if (!mobility[v/3]) continue;
      for (let k=0;k<3;k++) current[v+k]+=STEP*(decay*velocity[v+k]+STEP*gravity[k]);
    }
    contact(current,true);
    // Complete the same symmetric sweep each tick to avoid a two-frame
    // oscillation when a stretched panel comes to rest.
    for (let pass=0;pass<4;pass++) {
      relax(pass%2);
      contact(current,false);
    }
    let peak=0;
    for (let v=0;v<current.length;v+=3) {
      if (!mobility[v/3]) continue;
      const x=current[v]-previous[v], y=current[v+1]-previous[v+1], z=current[v+2]-previous[v+2];
      const speed=Math.sqrt(x*x+y*y+z*z)/STEP;
      // A pose edit can move a support by tens of centimetres in one tick.
      // Do not launch the sheet when the editor teleports a limb.
      const rate=Math.min(1,1.8/Math.max(speed,1e-8))/STEP;
      velocity[v]=x*rate; velocity[v+1]=y*rate; velocity[v+2]=z*rate;
      peak=Math.max(peak,speed);
    }
    return peak;
  }
  return {positions:current,neighbors,reset,step};
}
