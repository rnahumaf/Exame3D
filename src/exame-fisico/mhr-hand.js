// MHR 1.2.2, left LOD0 in metres, mirrored in the wrist
// frame. The rotation curves and sparse solver follow Humanoit (see NOTICE).
import { chain, clamp, m4, RAD, smooth, v3 } from '../manobras-vestibulares/math.js';
import { FINGER } from './anatomy.js';

const fingers=['index','middle','ring','pinky'];
const ramp=(a,b,v)=>smooth(clamp((v-a)/(b-a),0,1));
const origin=m=>m.slice(12,15);
const rotation=([x,y,z])=>chain(m4.rz(z*RAD),m4.ry(y*RAD),m4.rx(x*RAD));

// The studio shades nails and folds in the original HM08 bind coordinates.
// Unroll each phalanx into that material space without moving the mesh.
function skinCoordinates(base,bones,dominant) {
  const bind=base.slice();
  const thumb=bones.find(b=>b.name==='thumb3');
  for(let i=0;i<base.length;i+=3) {
    const name=bones[dominant[4*i/3]].name;
    if(name==='wrist' || name.endsWith('0'))continue;
    const p=base.subarray(i,i+3);
    if(name.startsWith('thumb')) {
      const [d,depth,side]=m4.point(thumb.inverse,p);
      if(d<-.006)continue;
      const u=-side, v=d-.0165;
      bind.set([.0658+.966*u+.259*v,-.091+.259*u-.966*v,depth],i);
      continue;
    }
    const digit=fingers.findIndex(f=>name.startsWith(f));
    const segment=name.endsWith('_null')?3:Number(name.at(-1));
    const joint=bones.find(b=>b.name===fingers[digit]+segment);
    const [d,depth,side]=m4.point(joint.inverse,p);
    const {socket,lengths}=FINGER.rays[digit];
    const span=bones.find(b=>b.parent===joint.name).matrix[12];
    const start=lengths.slice(0,segment-1).reduce((a,b)=>a+b,0);
    bind.set([socket[0]-side,socket[1]-start-d*lengths[segment-1]/span,socket[2]+depth],i);
  }
  return bind;
}

// Humanoit digitAngles. Manual offsets stay independent of grip and cup.
export function handAngles(get,delta,{digits,curl,straight=false}={}) {
  const grip=get('grip')/100,opp=Math.max(get('thumb')/100,.90*grip);
  const arc=4.25*ramp(.59,.76,grip)*ramp(.99,.87,grip);
  const pose={
    thumb1:[get('baseY')-24*opp,get('open')+19*opp+4.2*grip*grip+arc,get('baseX')+14*opp],
    thumb2:[get('mcpY'),get('mcpZ'),delta('thumbLift')+9*grip+13*opp],
    thumb3:[get('ipY'),get('ipZ'),delta('thumbFold')+14*grip+5*opp],
  };
  const close=ramp(.74,1,grip);
  for(const [i,name] of fingers.entries()) {
    const id='f'+i,meta='c'+i;
    pose[name+'0']=[get(meta+'Y'),get(meta+'Z'),get(meta)+[0,1,6,11][i]*grip];
    const base=[45,45,43,42][i],extra=[4,5,4,4][i];
    const flex=[
      base*grip+extra*close,
      [62,57,53,57][i]*grip+16*close,
      [40,44,42,41][i]*grip+16*close,
    ];
    for(let j=0;j<3;j++) {
      const key=id+j;
      const rest=straight?0:FINGER.restingFlexionDegrees[i][j]*(1-grip);
      const bend=digits?.[i]?.[j] ?? (curl ? curl[i]*FINGER.flexionDegrees[j] : flex[j]+rest);
      pose[name+(j+1)]=[get(key+'Y'),get(key+'Z'),delta(key)+bend];
    }
    // The contact rig can curl the MCP farther than the native fist.
    // Carry the remaining bend to the PIP to preserve the pad direction.
    if(digits || curl) {
      const excess=Math.max(0,pose[name+'1'][2]-base-extra);
      pose[name+'1'][2]-=excess;
      pose[name+'2'][2]+=excess;
    }
    pose[name+'1'][0]+=[-1,0,1,6][i]*close;
    pose[name+'1'][1]+=[11,3,-5,-15][i]*(grip*.46+.08*close);
  }
  return pose;
}

// Pack only live influences in glTF group order. Preserve the per-vertex
// accumulation order, including the web shared by neighbouring digits.
function skinWeights(groups) {
  const end=new Uint32Array(groups[0].joints.length/4);
  const bones=[],weights=[];
  for(let i=0;i<end.length;i++) {
    for(const group of groups)for(let k=4*i;k<4*i+4;k++) {
      if(!group.weights[k])break;
      bones.push(group.joints[k]);
      weights.push(group.weights[k]);
    }
    end[i]=bones.length;
  }
  return {end,bones:Uint16Array.from(bones),weights:Float32Array.from(weights)};
}

export function handAsset(buffer) {
  const size=new DataView(buffer).getUint32(12,true);
  const gltf=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,size)));
  const {attributes,extras}=gltf.meshes[0].primitives[0];
  function read(id) {
    const a=gltf.accessors[id],view=gltf.bufferViews[a.bufferView];
    const Type=({5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array})[a.componentType];
    return new Type(buffer,28+size+view.byteOffset,view.byteLength/Type.BYTES_PER_ELEMENT);
  }
  const base=read(attributes.POSITION),quads=read(extras.quads);
  const groups=[0,1].map(i=>({joints:read(attributes['JOINTS_'+i]),weights:read(attributes['WEIGHTS_'+i])}));
  const skin=skinWeights(groups);
  const inverse=read(gltf.skins[0].inverseBindMatrices);
  const bones=gltf.skins[0].joints.map((id,j)=>{
    const {matrix,name}=gltf.nodes[id];
    const parent=gltf.nodes.find(node=>node.children?.includes(id))?.name;
    return {name,parent,matrix,inverse:inverse.subarray(16*j,16*j+16)};
  });
  const features=read(extras.features),rows=read(extras.hidden),coeff=read(extras.coefficients);
  const offsets=read(extras.offsets),vertices=read(extras.vertices),moves=read(extras.deltas);
  const input=new Float32Array(6*(bones.length-1)),hidden=new Float32Array(offsets.length-1);
  const corrections=new WeakMap();
  const bits=new Uint32Array(input.buffer);
  // The learned displacement depends only on the Float32 turn features.
  // Cache it before world transforms and contacts, per actor and hand.
  function correct(out,side) {
    let pair=corrections.get(out);
    if(!pair)corrections.set(out,pair={});
    let saved=pair[side];
    if(saved) {
      let i=0;
      while(i<bits.length && bits[i]===saved.features[i])i++;
      if(i===bits.length)return saved.corrected;
    } else saved=pair[side]={features:new Uint32Array(bits.length),corrected:new Float32Array(base.length)};
    const {corrected}=saved;
    saved.features.set(bits);
    hidden.fill(0);
    for(let i=0;i<rows.length;i++)hidden[rows[i]]+=coeff[i]*input[features[i]];
    corrected.set(base);
    for(let j=0;j<hidden.length;j++) {
      if(hidden[j]<=0)continue;
      const amount=hidden[j]*extras.unit;
      for(let p=offsets[j];p<offsets[j+1];p++) {
        const i=3*vertices[p];
        corrected[i]+=amount*moves[3*p];
        corrected[i+1]+=amount*moves[3*p+1];
        corrected[i+2]+=amount*moves[3*p+2];
      }
    }
    return corrected;
  }
  function pose(out,offset,side,{wrist,turns,directions,manual}) {
    const sign=side==='left'?1:-1;
    const frame=m4.mul(wrist,m4.scale(sign,1,1));
    const joints={},palette=[];
    for(const [j,bone] of bones.entries()) {
      const {name,parent,matrix,inverse}=bone;
      let angles=turns[name]??[0,0,0];
      // Preserve the solved pinch directions across rigs with different
      // joint origins and phalanx lengths.
      if(directions?.[name]) {
        const parentFrame=m4.mul(joints[parent],matrix);
        const dir=directions[name];
        const [x,y,z]=[0,4,8].map(k=>v3.dot(dir,parentFrame.slice(k,k+3)));
        angles=[angles[0],-Math.atan2(z,Math.hypot(x,y))/RAD,Math.atan2(y,x)/RAD];
      }
      const solved=rotation(angles);
      const turn=manual?.[name]?m4.mul(solved,rotation(manual[name])):solved;
      if(j)input.set([turn[0]-1,turn[1],turn[2],turn[4],turn[5]-1,turn[6]],6*(j-1));
      // MHR has a separate metacarpal on the little finger. Carry the
      // other three rays about the same row for the studio's CMC controls.
      let local=matrix;
      if(parent==='wrist' && /^(index|middle|ring)1$/.test(name)) {
        const meta=name.slice(0,-1)+'0';
        const pivot=origin(matrix).map(x=>x*.32);
        const start=matrix.slice(),end=m4.identity();
        start.splice(12,3,...pivot);
        const shaft=v3.sub(origin(matrix),pivot);
        end.splice(12,3,...[0,4,8].map(k=>v3.dot(shaft,matrix.slice(k,k+3))));
        joints[meta]=chain(joints.wrist,start,rotation(turns[meta]));
        if(manual)joints[meta]=m4.mul(joints[meta],rotation(manual[meta]));
        local=m4.mul(end,turn);
        joints[name]=m4.mul(joints[meta],local);
      } else joints[name]=chain(joints[parent]??frame,local,turn);
      palette.push(m4.mul(joints[name],inverse));
    }
    const corrected=correct(out,side);
    for(let i=0,j=0,k=0;i<base.length;i+=3,j++) {
      const x=corrected[i],y=corrected[i+1],z=corrected[i+2];
      let a=0,b=0,c=0;
      for(;k<skin.end[j];k++) {
        const w=skin.weights[k],m=palette[skin.bones[k]];
        a+=w*(x*m[0]+y*m[4]+z*m[8]+m[12]);
        b+=w*(x*m[1]+y*m[5]+z*m[9]+m[13]);
        c+=w*(x*m[2]+y*m[6]+z*m[10]+m[14]);
      }
      out[offset+i]=a;
      out[offset+i+1]=b;
      out[offset+i+2]=c;
    }
    return joints;
  }
  function placeRig(joints,side,rig) {
    const sign=side==='left'?1:-1;
    const {first,arm}=rig.palms[side];
    // The free-pose studio keeps a list. Maneuver inspection indexes
    // nodes by id and shares the wrist and palm points with the arm.
    const indexed=!Array.isArray(rig.nodes);
    if(indexed) {
      const line=rig.paths[arm],shift=v3.sub(origin(joints.wrist),line[3]);
      for(const point of line.slice(3))for(let k=0;k<3;k++)point[k]+=shift[k];
    }
    function place(id,m) {
      const key=side+'.'+id;
      const node=indexed?rig.nodes[key]:rig.nodes.find(n=>n.id===key);
      node.p=origin(m);
      node.axes=[8,0,4].map(k=>v3.scale(m.slice(k,k+3),sign));
      return node.p;
    }
    for(const [i,name] of ['thumb',...fingers].entries()) {
      if(i)place('c'+(i-1),joints[name+'0']);
      const ids=i?[0,1,2].map(k=>'f'+(i-1)+k):['base','mcp','ip'];
      const line=ids.map((id,j)=>place(id,joints[name+(j+1)]));
      rig.paths[first+i]=[...line,origin(joints[name+'_null'])];
    }
  }
  return {bind:skinCoordinates(base,bones,groups[0].joints),quads,pose,placeRig,base,bones,groups};
}
