import { clamp, lerp, smooth, v3 } from '../manobras-vestibulares/math.js';

const ramp=(a,b,x)=>smooth(clamp((x-a)/(b-a),0,1));

// Hairline on the hm08 bind surface, in metres. Leave the ears, forehead,
// temples and neck free. Break up the perimeter with fine, shorter hairs.
function hairline(x,z) {
  const side=Math.abs(x);
  const nape=.669+.016*ramp(.015,.063,side);
  const behind=lerp(nape,.7356,ramp(-.039,-.003,z));
  const temple=.7356-.0296*ramp(.002,.016,z)*ramp(.038,.025,z);
  const front=.776+.008*ramp(.019,.058,side)-.002*ramp(.014,0,side);
  return lerp(lerp(behind,temple,ramp(-.008,.008,z)),front,ramp(.037,.059,z));
}

function brush([x,y,z],normal,edge,random) {
  const front=ramp(.015,.084,z);
  const top=ramp(.769,.812,y+.019*front);
  const fade=ramp(0,.026,edge);
  const wave=Math.sin(x*118+y*95+z*65);
  const spread=random()-.5;
  const cut=ramp(.002,.008,z)*ramp(.021,.013,z)*ramp(.765,.747,y);
  const length=(1-.36*cut)*lerp(.009+.011*fade,.047+.016*front,top)*
    (.79+.32*random()+.08*wave)*lerp(.48+.52*fade,.46+.54*ramp(-.003,.012,edge),top);
  // Neighbouring roots share the sweep, with individual changes in lift,
  // length, colour and curl. The sides turn down as they leave the crown.
  const sweep=lerp(-x*2,.94,top)+.13*wave+.24*spread;
  const sideburn=ramp(.773,.746,y)*ramp(.000,.009,z);
  const comb=[sweep,lerp(-1,.46,top)+.28*front,lerp(-.42-.36*top,.36,sideburn)+.13*Math.sin(x*81-z*60)+.18*(random()-.5)];
  const along=v3.normalize(v3.sub(comb,v3.scale(normal,v3.dot(normal,comb))));
  const across=v3.cross(normal,along);
  const curl=.09*Math.sin(70*y+110*z)+spread*.17;
  const lift=.13+.14*top+.037*wave+.07*random();
  const shade=.07+.74*random()+.09*wave+.06*top;
  return {length,shade:clamp(shade,.02,.98),along,across,curl,lift};
}

export function shortHair(body,segments) {
  const {positions:p,normals:n,indices}=body;
  let seed=70437;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const roots=[],weights=[],guide=[],shades=[];
  const coverage=new Float32Array(p.length/3);
  // Sample by surface area, independent of the local subdivision density.
  for(let i=0;i<indices.length;i+=3) {
    const a=3*indices[i], b=3*indices[i+1], c=3*indices[i+2];
    if (Math.max(p[a+1],p[b+1],p[c+1])<.664) continue;
    const ab=[0,1,2].map(k=>p[b+k]-p[a+k]),ac=[0,1,2].map(k=>p[c+k]-p[a+k]);
    const count=Math.floor(.5*v3.length(v3.cross(ab,ac))*420000+random());
    for(let h=0;h<count;h++) {
      let u=random(),v=random();
      if (u+v>1) {u=1-u;v=1-v;}
      const w=1-u-v;
      const sample=arr=>[0,1,2].map(k=>w*arr[a+k]+u*arr[b+k]+v*arr[c+k]);
      const root=sample(p),[x,y,z]=root;
      const nearEar=ramp(-.035,-.014,z)*ramp(.022,.009,z)*ramp(.768,.742,y);
      const jitter=.0014*Math.sin(x*380+z*540)+.007*(random()-.5);
      const edge=y-hairline(x,z)+jitter*(1-.65*nearEar);
      if (edge<0 || Math.abs(x)>.077 || (y<.730 && z>-.011 && z<.0115)) continue;
      const normal=v3.normalize(sample(n));
      const {length,shade,along,across,curl,lift}=brush(root,normal,edge,random);
      roots.push(a,b,c);
      coverage[a/3]+=w;coverage[b/3]+=u;coverage[c/3]+=v;
      weights.push(w,u,v);
      shades.push(shade);
      for(let j=0;j<=segments;j++) {
        const t=j/segments, run=length*t*.92;
        const height=length*(lift*Math.sin(Math.PI*.87*t)+.07*t)-run*run/.19;
        const bend=length*curl*t*t;
        for(let k=0;k<3;k++) guide.push(along[k]*run+normal[k]*height+across[k]*bend);
      }
    }
  }
  // Ambient shadow from the actual follicles, interpolated by the skin
  // triangles only while hair is visible. No separate scalp shell.
  for(let i=0;i<coverage.length;i++) {
    if (!coverage[i]) continue;
    const edge=p[i*3+1]-hairline(p[i*3],p[i*3+2]);
    coverage[i]=(1-Math.exp(-coverage[i]*.24))*ramp(-.004,.009,edge);
  }
  const shadow=Uint8Array.from(indices,i=>Math.round(255*coverage[i]));
  return {shadow,coverage,roots:Uint32Array.from(roots),weights:Float32Array.from(weights),
    guide:Float32Array.from(guide),shades:Float32Array.from(shades)};
}
