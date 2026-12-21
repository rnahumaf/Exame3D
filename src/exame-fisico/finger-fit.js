import { clamp, lerp, m4, smooth, v3 } from '../manobras-vestibulares/math.js';
import { FINGER, fingerFrames, metacarpalBase } from './anatomy.js';

const ramp = (a,b,x) => smooth(clamp((x-a)/(b-a),0,1));

// The two source meshes share the GLB guides. Measure before changing any
// inverse bind. The last station marks the skin beyond the contact centre.
export function fingerGuides(bones) {
  return FINGER.rays.map((_,f) => {
    const points = [0,1,2].map(j=>bones.find(b=>b.name==='finger'+f+'_'+j+'.L').origin);
    return [...points,v3.add(points[2],[0,-.018,0])];
  });
}

// Carry the web across neighbouring metacarpals, then follow one finger
// through the PIP and DIP. Distal offsets transport the nail as a unit.
function displacement(guide,ray,wrist) {
  const [a,b,c] = guide.map(p=>wrist[1]-p[1]);
  const {socket:[x,y,z],lengths:[proximal,middle,distal]} = ray;
  return (depth,out) => {
    const palm = ramp(.035,a,depth);
    out[0] = (wrist[0]+x-guide[0][0])*palm;
    out[1] = (-y-a)*palm + (proximal-(b-a))*clamp((depth-a)/(b-a),0,1)
      + (middle-(c-b))*clamp((depth-b)/(c-b),0,1) + (distal-.015)*ramp(c,c+.014,depth);
    out[2] = z*palm;
  };
}

// A cross-section through actual triangle edges avoids bias from the
// dense rings at creases and the sparse ones halfway down each shaft.
function measureSections(model,owner,rays) {
  const {positions:p,indices} = model;
  for (let k=0;k<indices.length;k++) {
    const a=indices[k], b=indices[k%3===2?k-2:k+1];
    const id=owner[a];
    if (id<0 || owner[b]!==id) continue;
    const i=3*a,j=3*b;
    if (p[i+1]>=p[j+1]) continue;
    for (const s of rays[id].sections) {
      if (s.y<p[i+1] || s.y>p[j+1]) continue;
      const t=(s.y-p[i+1])/(p[j+1]-p[i+1]);
      const x=lerp(p[i],p[j],t), z=lerp(p[i+2],p[j+2],t);
      s.lo=Math.min(s.lo,x); s.hi=Math.max(s.hi,x);
      s.back=Math.min(s.back,z); s.pad=Math.max(s.pad,z);
    }
  }
  for (const {sections,origin} of rays) {
    for (const s of sections) {
      if (!(s.hi>s.lo && s.pad>s.back)) throw Error('Seção de falange sem superfície.');
      s.x=(s.lo+s.hi)/2;
      s.z=(s.back+s.pad)/2;
      s.width=clamp(s.size/(s.hi-s.lo),.84,1.22);
      s.height=clamp(s.size*.94/(s.pad-s.back),.82,1.25);
      s.dx=(origin[0]-s.x)*.65;
      s.dz=(origin[2]+.0007-s.z)*.82;
    }
  }
}

function shapeSection(p,i,{origin,sections}) {
  const y=p[i+1], first=sections[0], last=sections.at(-1);
  const weight=ramp(origin[1]-.009,first.y-.002,y);
  if (!weight) return;
  let k=1;
  while (k<sections.length-1 && y<sections[k].y) k++;
  const a=sections[k-1], b=sections[k], t=ramp(a.y,b.y,y);
  const at=key=>lerp(a[key],b[key],t);
  const taper=weight*ramp(last.y-.009,last.y,y);
  p[i]   += weight*at('dx') + taper*(p[i]-at('x'))*(at('width')-1);
  p[i+2] += weight*at('dz') + taper*(p[i+2]-at('z'))*(at('height')-1);
}

// Broaden the transition on the inside of a bend. Rotating a narrow
// ring by the entire angle turns the palmar surface through itself.
function hingeWeights(model,j,{ids,origin,lengths},y,z) {
  const t=origin[1]-y, [proximal,middle]=lengths;
  const inside=ramp(-.005,.006,z-origin[2]);
  const half=Math.min(.010+.005*inside,.59*middle);
  const bend=ramp(-half,half,t-proximal);
  const end=ramp(-.74*half,.74*half,t-proximal-middle);
  if (t<proximal-half) return;
  const middleWeight=Math.round((bend-end)*255), tipWeight=Math.round(end*255);
  const weights=[255-middleWeight-tipWeight,middleWeight,tipWeight];
  const order=[0,1,2].sort((a,b)=>weights[b]-weights[a]);
  for (let k=0;k<3;k++) {
    model.joints[j+k]=ids[order[k]];
    model.weights[j+k]=weights[order[k]];
  }
  model.weights[j+3]=0;
}

// Sizes are model targets in metres at the proximal shaft, PIP, middle
// shaft and DIP. Keep both hands on the same mirrored rest profile.
const widths=[
  [.0166,.0179,.0149,.0156], [.0174,.0186,.0154,.0160],
  [.0161,.0173,.0143,.0151], [.0135,.0145,.0120,.0126],
];

// The GLB assigns the palm to the wrist. Split just that share between
// the carpus and the two surrounding rays, preserving the thumb and MCP
// contributions. The span fans out from the CMC row to the knuckles.
function bindPalm({bones,positions:p,joints,weights},side) {
  const suffix=side>0?'.L':'.R';
  const hand=bones.findIndex(b=>b.name==='wrist'+suffix);
  const wrist=bones[hand].origin;
  const rays=FINGER.rays.map(({socket},i)=>{
    const base=metacarpalBase(side,i), origin=v3.add(wrist,base);
    const index=bones.length;
    bones.push({name:'metacarpal'+i+suffix,origin,inverse:m4.translation(...v3.scale(origin,-1))});
    return {index,at:d=>lerp(side*base[0],socket[0],clamp((d+base[1])/(base[1]-socket[1]),0,1))};
  });
  for(let i=0,j=0;i<p.length;i+=3,j+=4) {
    const depth=wrist[1]-p[i+1];
    if(depth<.023 || side*p[i]<.15)continue;
    let weight=0;
    for(let k=j;k<j+4;k++)if(joints[k]===hand)weight+=weights[k];
    if(!weight)continue;
    const x=side*(p[i]-wrist[0]);
    let a=0;
    while(a<2 && x<rays[a+1].at(depth))a++;
    const left=rays[a],right=rays[a+1];
    const t=clamp((x-left.at(depth))/(right.at(depth)-left.at(depth)),0,1);
    const share=weight*ramp(.023,.053,depth);
    const groups=[[hand,weight-share],[left.index,share*(1-t)],[right.index,share*t]];
    for(let k=j;k<j+4;k++)if(joints[k]!==hand && weights[k])groups.push([joints[k],weights[k]]);
    groups.sort((a,b)=>b[1]-a[1]);
    const total=groups.slice(0,4).reduce((sum,g)=>sum+g[1],0);
    let sum=0;
    for(let k=0;k<4;k++) {
      const [id,w]=groups[k]??[hand,0];
      joints[j+k]=id;
      sum+=weights[j+k]=Math.round(255*w/total);
    }
    weights[j]+=255-sum;
  }
}

export function fitFingers(model) {
  const {positions:p,bones,joints,weights} = model;
  const wrist=bones.find(b=>b.name==='wrist.L').origin;
  const guides=fingerGuides(bones);
  const warp=guides.map((g,f)=>displacement(g,FINGER.rays[f],wrist));
  const rays=[], bind=bones.slice(), part=new Int8Array(bones.length).fill(-1);
  for (const side of [1,-1]) {
    const suffix=side>0?'.L':'.R';
    const hand=bones.find(b=>b.name==='wrist'+suffix);
    part[bones.indexOf(hand)]=-2;
    for (const [f,{lengths,roll}] of FINGER.rays.entries()) {
      const frames=fingerFrames(m4.translation(...hand.origin),side,0,f);
      const ids=frames.map((frame,n)=>{
        const id=bones.findIndex(b=>b.name==='finger'+f+'_'+n+suffix);
        const origin=frame.slice(12,15);
        const inverse=m4.mul(m4.ry(-side*roll),m4.translation(...v3.scale(origin,-1)));
        bind[id]={...bones[id],origin,inverse};
        part[id]=rays.length;
        return id;
      });
      const origin=bind[ids[0]].origin, [a,b]=lengths;
      const sections=[.58*a,a,a+.55*b,a+b].map((t,k)=>({
        y:origin[1]-t,size:widths[f][k],lo:Infinity,hi:-Infinity,back:Infinity,pad:-Infinity,
      }));
      rays.push({origin,lengths,sections,ids});
    }
  }
  model.bones=bind;
  const owner=new Int8Array(p.length/3).fill(-1);
  const left=[0,0,0], right=[0,0,0];
  for (let i=0,j=0;i<p.length;i+=3,j+=4) {
    const id=part[joints[j]];
    if (id===-1) continue;
    const x=Math.abs(p[i]), depth=wrist[1]-p[i+1];
    if (depth<=.035) continue;
    owner[i/3]=id;
    let a=0;
    while (a<2 && x<guides[a+1][0][0]) a++;
    const t=ramp(guides[a][0][0],guides[a+1][0][0],x);
    warp[a](depth,left);
    warp[a+1](depth,right);
    // The two sides of each web are one continuous patch. Recess its
    // centre before switching from the palm chart to a single digit.
    const web=ramp(.076,.109,depth)*ramp(.139,.115,depth);
    p[i+1]+=.004*web*Math.exp(-(((t-.5)/.35)**2));
    const along=id<0?0:ramp(.116,.136,depth);
    const f=id%4;
    let amount=0;
    for (let n=j;n<j+4;n++) if (part[joints[n]]!==-1) amount+=weights[n]/255;
    const sign=Math.sign(p[i]);
    for (let k=0;k<3;k++) {
      const offset=lerp(left[k],right[k],t);
      const local=f===a?left[k]:right[k];
      p[i+k]+=amount*lerp(offset,local,along)*(k===0?sign:k===1?-1:1);
    }
  }
  measureSections(model,owner,rays);
  for (let v=0;v<owner.length;v++) {
    if (owner[v]<0) continue;
    const r=rays[owner[v]], i=3*v;
    shapeSection(p,i,r);
    hingeWeights(model,4*v,r,p[i+1],p[i+2]);
  }
  for(const side of [-1,1])bindPalm(model,side);
}
