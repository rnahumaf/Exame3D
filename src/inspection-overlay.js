import { drawPalm, onHand } from './palm-rays.js';
import { v3, lerp } from './manobras-vestibulares/math.js';

const actor=m=>m.tag==='body'?'patient':m.tag;

// The body remains complete under both garments. A diagnostic ungarmented
// surface uses matte clay, without the photographic skin or pressure tint.
const clay=new WeakMap();
function studyMesh(mesh) {
  const g=mesh.geometry;
  if(!clay.has(g))clay.set(g,Object.assign(Object.create(g),{colors:null,detail:null}));
  const muted=clay.get(g);
  return {...mesh,study:true,material:0,color:'#bacbd1',specular:.02,geometry:muted};
}

export function dressView(meshes,layers) {
  const result=[];
  for(const m of meshes) {
    const hidden=layers[actor(m)]?.clothes===false;
    if(hidden && (m.material===4 || m.material===0))continue;
    result.push(hidden && m.material===1?studyMesh(m):m);
  }
  return result;
}

// Each quad is encoded as ABC, ACD. Trace the perimeter, never the
// tessellation diagonal. Read the same GPU vertex buffer that was just drawn.
export function meshOverlay(renderer) {
  const {gl}=renderer;
  if(!gl)return;
  const program=gl.createProgram(),cache=new WeakMap();
  for(const [type,code] of [[gl.VERTEX_SHADER,
    'attribute vec3 p,q;uniform float t;uniform mat4 vp;void main(){gl_Position=vp*vec4(mix(p,q,t),1.);gl_Position.z-=0.00005;}'],
    [gl.FRAGMENT_SHADER,'precision mediump float;void main(){gl_FragColor=vec4(.08,.20,.27,.63);}']]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,code);gl.compileShader(shader);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  const motion={p:gl.getAttribLocation(program,'p'),pNext:gl.getAttribLocation(program,'q')};
  const fraction=gl.getUniformLocation(program,'t'),vp=gl.getUniformLocation(program,'vp');
  return (meshes,layers)=>{
    const bodies=meshes.filter(m=>(m.material===1 || m.study) && layers[actor(m)].wire);
    if(!bodies.length)return;
    gl.useProgram(program);
    gl.uniformMatrix4fv(vp,false,new Float32Array(renderer.vp));
    gl.depthMask(false);
    for(const {geometry} of bodies) {
      const {indices}=geometry;
      if(!cache.has(indices)) {
        const edges=[];
        for(let i=0;i<indices.length;i+=6) {
          const quad=[indices[i],indices[i+1],indices[i+2],indices[i+5]];
          for(let j=0;j<4;j++) {
            const a=quad[j],b=quad[(j+1)%4];
            if(a<b)edges.push(a,b);
          }
        }
        const buffer=gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buffer);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(edges),gl.STATIC_DRAW);
        cache.set(indices,{buffer,count:edges.length});
      }
      renderer.bindMotion(renderer.geometry(geometry),motion,fraction);
      const {buffer,count}=cache.get(indices);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buffer);
      gl.drawElements(gl.LINES,count,gl.UNSIGNED_SHORT,0);
    }
    gl.depthMask(true);
    gl.useProgram(renderer.program);
  };
}

// Match the player's interpolation of both bracketing skin samples.
export function interpolateRig(from,to,f) {
  if(!f || from==null || to==null)return f?to:from;
  if(typeof from==='number')return lerp(from,to,f);
  if(Array.isArray(from))return from.map((v,i)=>interpolateRig(v,to[i],f));
  return Object.fromEntries(Object.entries(from).map(([key,v])=>[key,interpolateRig(v,to[key],f)]));
}

const svg=(name,attrs)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for (const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  return node;
};
const coords=p=>p.x.toFixed(2)+','+p.y.toFixed(2);
export function skeletonOverlay(layer,renderer,rig,selected,controls,focusSide) {
  const content=document.createDocumentFragment();
  if(!rig) {
    layer.replaceChildren();
    layer.removeAttribute('aria-activedescendant');
    layer.setAttribute('tabindex','-1');
    return;
  }
  const project=p=>renderer.project(p);
  const palms=Object.entries(rig.palms);
  if(!focusSide)for(const [i,path] of rig.paths.entries()) {
    // Draw the five rays in place of the original palm outline.
    if(palms.some(([,hand])=>i>=hand.first && i<=hand.end))continue;
    const line=palms.some(([,hand])=>hand.arm===i)?path.slice(0,4):path;
    const vertices=line.map(project);
    if(vertices.some(v=>!v?.visible))continue;
    const points=vertices.map(coords).join(' ');
    for(const name of ['border','bone'])content.append(svg('polyline',{points,class:name}));
  }
  const screen=p=>{
    const q=project(p);
    return q?.visible?[q.x,q.y]:null;
  };
  for(const [side,{first,end}] of palms) {
    if(focusSide && focusSide!==side)continue;
    drawPalm(content,screen,rig.nodes[side+'.wrist'].p,rig.paths.slice(first,end),
      [0,1,2,3].map(i=>rig.nodes[side+'.c'+i].p));
  }
  const {p,axes}=rig.nodes[selected.id], center=project(p);
  if(center?.visible)axes.forEach((axis,i)=>{
    const u=v3.normalize(v3.cross(axis,Math.abs(axis[2])<.8?[0,0,1]:[0,1,0]));
    const v=v3.normalize(v3.cross(axis,u));
    const r=clampRadius(v3.length(v3.sub(renderer.eye,p)),renderer.canvas.clientHeight);
    const ring=Array.from({length:360},(_,n)=>{
      const t=n*Math.PI/180;
      return project(v3.add(p,v3.add(v3.scale(u,r*Math.cos(t)),v3.scale(v,r*Math.sin(t)))));
    });
    if(ring.some(pt=>!pt.visible))return;
    const points=ring.filter((_,k)=>k%5===0).concat(ring[0]).map(coords).join(' ');
    const handle=svg('polyline',{points,class:'grab-ring','data-axis':i});
    handle.curve=ring.map(q=>[q.x,q.y]);
    content.append(svg('polyline',{points,class:'orbit axis-'+selected.fields[i].axis}),handle);
  });
  // Use compact targets at a distance. Keep every finger of both hands
  // selectable without changing the orbit or switching inspection modes.
  let active;
  for(const joint of Object.values(controls)) {
    if(focusSide && !onHand(joint,focusSide))continue;
    const pt=project(rig.nodes[joint.id].p), chosen=joint===selected;
    const dot=svg('g',{id:'point-'+joint.id,class:'landmark'+(joint.fine?' finger':'')+(chosen?' selected':''),
      'data-joint':joint.id,role:'option','aria-label':joint.label,'aria-selected':chosen});
    const title=svg('title',{});
    title.textContent=joint.label;
    dot.append(title);
    if(pt?.visible) {
      const cx=pt.x,cy=pt.y;
      const compact=joint.fine && v3.length(v3.sub(renderer.eye,rig.nodes[joint.id].p))>renderer.canvas.clientHeight/640;
      dot.append(svg('circle',{cx,cy,r:compact?4:9,class:'target'}),
        svg('circle',{cx,cy,r:chosen?6:compact?2.65:joint.fine?4:4.7,class:'dot'}));
    }
    if(chosen)active=dot;
    else content.append(dot);
  }
  content.append(active);
  layer.replaceChildren(content);
  layer.setAttribute('tabindex','0');
  layer.setAttribute('aria-activedescendant',active.id);
}

function clampRadius(distance,height) {
  return Math.max(.009,Math.min(.17,distance*25/height));
}
