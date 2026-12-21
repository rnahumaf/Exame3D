import { drawPalm } from '../src/palm-rays.js';
import { skinShading } from '../src/exame-fisico/hm08-shading.js';
import { BODY_COLORS } from '../src/exame-fisico/materials.js';

const vertex = `
attribute vec4 position;
attribute vec3 rest;
varying vec3 local;
attribute float shadow;
attribute vec3 normal,bary;
uniform vec3 scalp;
uniform float segments,pixels;
uniform vec2 angles,zoom,pan;
uniform vec3 center;
varying vec3 N,B;
varying float occlusion;
void main(){
  vec3 x=vec3(cos(angles.x),0.,-sin(angles.x));
  vec3 z=vec3(sin(angles.x),0.,cos(angles.x));
  vec3 y=vec3(0.,1.,0.)*cos(angles.y)-z*sin(angles.y);
  z=cross(x,y);
  local=rest;
  occlusion=shadow;
  vec3 q=position.xyz-center;
  vec2 projected=vec2(dot(q,x),dot(q,y))+pan;
  if(segments>0.) {
    vec3 tangent=normalize(bary-normal);
    vec2 dir=vec2(dot(tangent,x),dot(tangent,y));
    float t=floor(abs(position.w))/segments;
    float shade=fract(abs(position.w));
    float radius=max(.000175*(.82+.36*shade),.36/pixels)*(1.-.92*t*t);
    projected+=sign(position.w)*radius*vec2(-dir.y,dir.x)/max(.0001,length(dir));
    vec3 outwards=normalize(position.xyz-scalp);
    N=vec3(dot(outwards,x),dot(outwards,y),dot(outwards,z));
    vec3 axis=vec3(dir,dot(tangent,z));
    float spec=dot(axis,normalize(vec3(-.33,.46,.83)));
    B=vec3(t,shade,pow(max(0.,1.-spec*spec),14.));
  } else {
    B=bary;
    N=vec3(dot(normal,x),dot(normal,y),dot(normal,z));
  }
  gl_Position=vec4(projected*zoom,-dot(q,z)*.32,1.);
}`;
const fragment = `
#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec3 N,B;
varying float occlusion;
uniform vec3 tint;
uniform float wire,segments;
uniform float surface;
uniform vec3 skinTone;
varying vec3 local;
${skinShading}
void main(){
  vec3 n=normalize(N);
  float key=max(0.,dot(n,normalize(vec3(-.48,.72,.46))));
  float rim=pow(1.-abs(n.z),2.);
  if(segments>0.) {
    float tone=(.52+.91*B.y)*(.78+.22*smoothstep(.04,.65,B.x));
    vec3 base=tint*tone*(.63+.69*key);
    vec3 glint=vec3(.15,.131,.116)*B.z*(.15+.85*key)*(.36+B.y);
    gl_FragColor=vec4(base+glint+vec3(.034,.03,.027)*rim,1.);
    return;
  }
  vec3 v=tint*(.65+.42*key+.12*n.y)+vec3(.03,.04,.05)*rim;
  if(surface>0.) v=surface<1.5?skinLight(local,n,skinTone):eyeLight(local);
  v*=mix(vec3(1.),vec3(.19,.119,.082),smoothstep(.14,.97,occlusion));
  vec3 d=fwidth(B);
  vec3 bands=B/max(d,vec3(.00001));
  float dist=min(min(bands.x,bands.y),bands.z);
  float line=1.-smoothstep(.06*wire,.63*wire,dist);
  float fade=clamp(1.08-1.2*max(max(d.x,d.y),d.z),.19,1.);
  gl_FragColor=vec4(mix(v,vec3(.065,.14,.20),wire>0. ? .8*line*fade : 0.),1.);
}`;

export function renderer(canvas,framing) {
  const gl=canvas.getContext('webgl',{antialias:true,alpha:true,premultipliedAlpha:false});
  if (!gl || !gl.getExtension('OES_standard_derivatives')) throw Error('WebGL indisponível. Ative a aceleração gráfica do navegador.');
  const program=gl.createProgram();
  for (const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,code);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.SCISSOR_TEST);
  const param=name=>gl.getUniformLocation(program,name);
  const uniforms=Object.fromEntries(['angles','zoom','pan','center','wire','tint','segments','pixels','scalp','surface','skinTone'].map(k=>[k,param(k)]));
  gl.uniform3fv(uniforms.skinTone,BODY_COLORS.skin.map(c=>c/255));
  const rest=gl.getAttribLocation(program,'rest');
  const shadow=gl.getAttribLocation(program,'shadow');
  const attrs=['position','normal','bary'].map(name=>gl.getAttribLocation(program,name));
  for(const a of attrs) gl.enableVertexAttribArray(a);
  let layers, center=framing?.center, size=framing?.size, bounds;

  // Keep one 16-bit ribbon index buffer for the three views. The pointers
  // stride through repeated endpoints within each independent strand.
  let ribbons,shadeBuffer;
  const references={};
  function drawHair({count,segments,scalp},pixels) {
    const stride=2*(segments+3),batch=Math.floor(65535/stride);
    if (ribbons?.segments!==segments) {
      if (ribbons) gl.deleteBuffer(ribbons.buffer);
      const ids=new Uint16Array(batch*segments*6);
      for(let i=0;i<batch;i++) for(let j=0;j<segments;j++) {
        const a=i*stride+2*j;
        ids.set([a,a+1,a+2,a+2,a+1,a+3],6*(i*segments+j));
      }
      ribbons={segments,buffer:gl.createBuffer()};
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ribbons.buffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,ids,gl.STATIC_DRAW);
    }
    gl.uniform3fv(uniforms.scalp,scalp);
    gl.uniform1f(uniforms.pixels,pixels);
    for(let i=0;i<count;i+=batch) {
      const start=i*stride*16;
      gl.vertexAttribPointer(attrs[0],4,gl.FLOAT,false,16,start+32);
      gl.vertexAttribPointer(attrs[1],3,gl.FLOAT,false,16,start);
      gl.vertexAttribPointer(attrs[2],3,gl.FLOAT,false,16,start+64);
      gl.drawElements(gl.TRIANGLES,Math.min(batch,count-i)*segments*6,gl.UNSIGNED_SHORT,0);
    }
  }

  function replace(packets,fit=true,mapping) {
    const next={};
    for(const [name,{data,color,segments=0,center:scalp}] of Object.entries(packets)) {
      const buffer=gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      const dynamic=segments || name==='shirt' || name==='trousers';
      gl.bufferData(gl.ARRAY_BUFFER,data,dynamic?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);
      const count=data.length/(segments?8*(segments+3):9);
      next[name]={buffer,count,color,scalp,segments,length:data.length};
      if(mapping?.[name]) {
        references[name] ??= gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,references[name]);
        gl.bufferData(gl.ARRAY_BUFFER,mapping[name],gl.STATIC_DRAW);
      }
    }
    if (packets.body.shadow) {
      shadeBuffer ??= gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER,shadeBuffer);
      gl.bufferData(gl.ARRAY_BUFFER,packets.body.shadow,gl.STATIC_DRAW);
      next.body.shaded=true;
    }
    if(gl.getError()!==gl.NO_ERROR) {
      for (const {buffer} of Object.values(next)) gl.deleteBuffer(buffer);
      throw Error('Não foi possível enviar a malha à placa gráfica.');
    }
    if(layers) for(const {buffer} of Object.values(layers)) gl.deleteBuffer(buffer);
    layers=next;
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    const data=packets.body.data;
    for(let i=0;i<data.length;i+=9) for(let c=0;c<3;c++) {
      min[c]=Math.min(min[c],data[i+c]); max[c]=Math.max(max[c],data[i+c]);
    }
    bounds={center:min.map((v,i)=>(v+max[i])*.5),size:min.map((v,i)=>max[i]-v)};
    if (fit || !center) recenter();
  }

  // A physics tick never replaces skin, cameras or inspection bounds.
  function updateMotion(packets) {
    if (!layers || gl.isContextLost()) return;
    for (const [name,{data}] of Object.entries(packets)) {
      if (data.length!==layers[name].length) throw Error('A malha em movimento mudou de tamanho.');
      gl.bindBuffer(gl.ARRAY_BUFFER,layers[name].buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,data);
    }
  }
  function draw(views,options) {
    if(!layers || gl.isContextLost())return;
    const bounds=canvas.getBoundingClientRect();
    const ratio=Math.min(2,Math.max(1.4,devicePixelRatio),4096/Math.max(bounds.width,bounds.height));
    const width=Math.round(bounds.width*ratio),height=Math.round(bounds.height*ratio);
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    gl.uniform3fv(uniforms.center,center);
    gl.uniform1f(uniforms.wire,options.wire?ratio:0);
    const active=options.clothes?['body','shirt','trousers','shoes','eyes']:['body','eyes'];
    if(options.hair && layers.hair)active.push('hair');
    for(const {el,camera} of views) {
      const r=el.getBoundingClientRect();
      const x=Math.round((r.left-bounds.left)*ratio),y=Math.round((bounds.bottom-r.bottom)*ratio);
      const w=Math.round(r.width*ratio),h=Math.round(r.height*ratio);
      gl.viewport(x,y,w,h);
      gl.scissor(x,y,w,h);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const aspect=w/h;
      const base=1.78/Math.max(size[1],Math.max(size[0],size[2])/aspect);
      const z=camera.scale*base;
      camera.pixels=z*r.height*.5;
      gl.uniform2f(uniforms.angles,camera.yaw,camera.pitch);
      gl.uniform2f(uniforms.pan,camera.x,camera.y);
      gl.uniform2f(uniforms.zoom,z/aspect,z);
      for(const name of active) {
        const {buffer,count,color}=layers[name];
        const skin=options.skin && references[name];
        gl.uniform1f(uniforms.surface,skin?(name==='eyes'?2:1):0);
        if (skin) {
          gl.bindBuffer(gl.ARRAY_BUFFER,references[name]);
          gl.enableVertexAttribArray(rest);
          gl.vertexAttribPointer(rest,3,gl.FLOAT,false,12,0);
        } else gl.disableVertexAttribArray(rest);
        if (name==='body' && options.hair && layers.body.shaded) {
          gl.bindBuffer(gl.ARRAY_BUFFER,shadeBuffer);
          gl.enableVertexAttribArray(shadow);
          gl.vertexAttribPointer(shadow,1,gl.UNSIGNED_BYTE,true,0,0);
        } else gl.disableVertexAttribArray(shadow);
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        gl.uniform3fv(uniforms.tint,color);
        gl.uniform1f(uniforms.segments,layers[name].segments);
        if(name==='hair') {drawHair(layers[name],camera.pixels*ratio);continue;}
        attrs.forEach((a,i)=>gl.vertexAttribPointer(a,3,gl.FLOAT,false,36,i*12));
        gl.drawArrays(gl.TRIANGLES,0,count);
      }
    }
  }
  function recenter() { if(bounds) ({center,size}=bounds); }
  return {replace,updateMotion,draw,recenter,get center(){return center;},get framing(){return center && {center,size};}};
}

// Overlay in CSS pixels. Share the exact orthographic basis, pivot and pan
// with the WebGL view. No depth test: joints remain selectable through skin.
import { v3 } from '../src/manobras-vestibulares/math.js';

function svg(name,attrs={}) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',name);
  for (const [key,val] of Object.entries(attrs)) el.setAttribute(key,val);
  return el;
}
const sequence = points=>points.map(p=>p.join(',')).join(' ');
const radius = 49;

export function jointOverlay(views,select,edit) {
  let drag,articulations;
  const surfaces=views.map(({el},index)=>{
    const layer=svg('svg',{class:'joints','aria-label':'Articulações · '+el.getAttribute('aria-label')});
    el.append(layer);
    layer.addEventListener('keydown',e=>{
      const hit=e.target.closest('[data-point]');
      if (hit && ['Enter',' '].includes(e.key)) {
        e.preventDefault(); e.stopPropagation();
        select(hit.dataset.point,index,Number(hit.dataset.part||0));
      }
    });
    layer.addEventListener('pointerdown',e=>{
      if (e.button!==0 || !e.isPrimary) return;
      const hit=e.target.closest('[data-point]'), ring=e.target.closest('[data-code]');
      if (!hit && !ring) return;
      e.stopPropagation();e.preventDefault();
      const key=hit?.dataset.point ?? ring.dataset.joint;
      const part=Number((hit??ring).dataset.part || 0);
      const value=select(key,index,part);
      if (!Number.isFinite(value)) return;
      const code=articulations[key].fields[part].code;
      const box=layer.getBoundingClientRect();
      const x=e.clientX-box.left, y=e.clientY-box.top;
      const curve=ring?.curve;
      let nearest=0, distance=Infinity;
      if (curve) for (const [i,p] of curve.entries()) {
        const d=Math.hypot(x-p[0],y-p[1]);
        if (d<distance) {distance=d;nearest=i;}
      }
      layer.setPointerCapture(e.pointerId);
      drag={pointer:e.pointerId,code,value,x,y,curve,nearest,offset:0};
    });
    layer.addEventListener('pointermove',e=>{
      if (!drag || drag.pointer!==e.pointerId) return;
      e.stopPropagation();
      const b=layer.getBoundingClientRect(), x=e.clientX-b.left, y=e.clientY-b.top;
      const {curve,value,code}=drag;
      if (curve) {
        const n=curve.length;
        let best=Infinity, delta=0;
        for (let k=-n/4;k<=n/4;k++) {
          const p=curve[(drag.nearest+k+n)%n];
          const d=(p[0]-x)**2+(p[1]-y)**2+.002*k*k;
          if (d<best) {best=d;delta=k;}
        }
        drag.nearest=(drag.nearest+delta+n)%n;
        drag.offset+=delta*360/n;
      } else {
        const dx=x-drag.x,dy=drag.y-y;
        drag.offset=(Math.abs(dx)>Math.abs(dy)?dx:dy)*.72;
      }
      if (Math.abs(drag.offset)>.1 || drag.moved) {
        drag.moved=true;
        edit(code,Math.round(value+drag.offset));
      }
    });
    layer.addEventListener('lostpointercapture',()=>{drag=null;});
    return layer;
  });

  function draw(rig,center,selected,active,field,controls) {
    articulations=controls;
    let anchor;
    for (const [index,{el,camera:c}] of views.entries()) {
      const layer=surfaces[index];
      const focus=document.activeElement?.dataset?.point;
      const hadFocus=layer.contains(document.activeElement);
      layer.replaceChildren();
      if (!rig || !center) continue;
      const w=el.clientWidth,h=el.clientHeight;
      const x=[Math.cos(c.yaw),0,-Math.sin(c.yaw)];
      const y=[-Math.sin(c.yaw)*Math.sin(c.pitch),Math.cos(c.pitch),-Math.cos(c.yaw)*Math.sin(c.pitch)];
      const plane=v=>[v3.dot(x,v),-v3.dot(y,v)];
      const project=p=>{
        const [u,v]=plane(v3.sub(p,center));
        return [w/2+c.pixels*(u+c.x),h/2+c.pixels*(v-c.y)];
      };
      const close=c.pixels>815 || /\.(thumb|finger\d|wrist|hand)$/.test(selected);
      const wrists=rig.nodes.filter(n=>n.id.endsWith('.wrist'));
      for (const [i,path] of rig.paths.entries()) {
        if (rig.detailPaths.includes(i))continue;
        const arm=wrists.some(n=>n.p===path[3]);
        const points=sequence((arm?path.slice(0,4):path).map(project));
        for (const cls of ['border','bone']) layer.append(svg('polyline',{points,class:cls}));
      }
      if(close)for(const [i,node] of wrists.entries()){
        // landmarks emits four fingers, the thumb and the outline per hand.
        const rays=rig.detailPaths.slice(6*i,6*i+5).map(index=>rig.paths[index]);
        drawPalm(layer,project,node.p,rays);
      }
      const joint=rig.nodes.find(n=>n.id===selected);
      if (joint && index===active) {
        const p=project(joint.pivots?.[field] ?? joint.p);
        anchor={x:p[0]+el.offsetLeft,y:p[1]+el.offsetTop};
        const tags=[];
        for (const [part,n] of joint.axes.entries()) {
          if (joint.pivots && part!==field) continue;
          const f=articulations[selected].fields[part];
          const u=v3.normalize(v3.cross(n,Math.abs(n[1])<.85?[0,1,0]:[1,0,0]));
          const v=v3.cross(n,u);
          const r=Math.min(radius,w*.18,h*.18);
          const curve=Array.from({length:360},(_,i)=>{
            const t=Math.PI*i/180;
            const [a,b]=plane(v3.add(v3.scale(u,Math.cos(t)),v3.scale(v,Math.sin(t))));
            return [p[0]+r*a,p[1]+r*b];
          });
          const points=sequence(curve.filter((_,i)=>!(i%5)));
          const arc=svg('polygon',{points,class:'orbit axis-'+f.axis+(part===field?' chosen':'')});
          const handle=svg('polygon',{points,class:'grab-ring','data-code':f.code,'data-joint':selected,'data-part':part});
          handle.curve=curve;
          const title=svg('title');title.textContent=f.axis+' · '+f.label;handle.append(title);
          layer.append(arc,handle);
          const score=([a,b])=>Math.hypot(a-p[0],b-p[1])
            - (tags.some(([x,y])=>Math.hypot(x-a,y-b)<21)?r:0)
            - (a<15||b<15||a>w-15||b>h-15?r:0);
          const [cx,cy]=curve.reduce((best,q)=>score(q)>score(best)?q:best);
          tags.push([cx,cy]);
          const tag=svg('text',{x:p[0]+1.22*(cx-p[0]),y:p[1]+1.22*(cy-p[1])+4,class:'axis-'+f.axis});
          tag.textContent=f.axis;layer.append(tag);
        }
      }
      const head=rig.paths[1].at(-1);
      const ordered=rig.nodes.concat({id:'neck',p:head}).filter(n=>!n.fine || close || n.id===selected);
      ordered.sort((a,b)=>Number(a.id===selected)-Number(b.id===selected));
      for (const node of ordered) {
        const pivots=node.pivots && close ? node.pivots : [node.p];
        for (const [part,p] of pivots.entries()) {
          const [cx,cy]=project(p);
          if (cx<0 || cy<0 || cx>w || cy>h) continue;
          const chosen=node.id===selected && (part===field || !node.fine);
          const definition=articulations[node.id];
          const label=definition.label+(node.pivots?' · '+definition.fields[part].label:'');
          const g=svg('g',{class:'landmark'+(node.fine?' finger':'')+(chosen?' selected':''),'data-point':node.id,'data-part':part,
            role:'button','aria-label':label,'aria-pressed':chosen,tabindex:index===0?0:-1});
          const title=svg('title');title.textContent=label;
          const size=node.fine?3.3:index===0?5:3.7;
          g.append(title,svg('circle',{cx,cy,r:size+4,class:'target'}),svg('circle',{cx,cy,r:chosen?size+1.6:size,class:'dot'}));
          layer.append(g);
        }
      }
      if (hadFocus && focus) layer.querySelector('[data-point="'+focus+'"]')?.focus({preventScroll:true});
    }
    return anchor;
  }
  return {draw};
}
