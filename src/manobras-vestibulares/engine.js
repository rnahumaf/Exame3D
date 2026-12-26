import { RAD, clamp, v3, m4 } from './math.js';
import { skinShading } from '../exame-fisico/hm08-shading.js';
import { bodyShading } from './body-shading.js';

// Small, dependency-free WebGL 1 renderer. Bundled locally so file:// and offline use work.
function makeGeometry(type, lowDetail=false) {
  const positions=[],normals=[],indices=[];
  if(type==='sphere') {
    const w=lowDetail?16:28,h=lowDetail?10:18;
    for(let i=0;i<=h;i++) for(let j=0;j<=w;j++) {
      const a=i*Math.PI/h,b=j*2*Math.PI/w,n=[Math.sin(a)*Math.cos(b),Math.cos(a),Math.sin(a)*Math.sin(b)];
      positions.push(...n); normals.push(...n);
    }
    for(let i=0;i<h;i++) for(let j=0;j<w;j++) {
      const k=i*(w+1)+j; indices.push(k,k+w+1,k+1,k+1,k+w+1,k+w+2);
    }
  } else if(type==='cylinder'||type==='cone') {
    const segments=lowDetail?16:24;
    for(let y=0;y<=1;y++) for(let i=0;i<=segments;i++) {
      const t=i*2*Math.PI/segments,r=type==='cone'&&y===1?0:1;
      positions.push(Math.cos(t)*r,y-.5,Math.sin(t)*r);
      normals.push(...v3.normalize([Math.cos(t),type==='cone'?1:0,Math.sin(t)]));
    }
    for(let i=0;i<segments;i++)indices.push(i,i+segments+1,i+1,i+1,i+segments+1,i+segments+2);
  } else if(type==='shadow') {
    positions.push(-1,0,-1,1,0,-1,1,0,1,-1,0,1);normals.push(0,1,0,0,1,0,0,1,0,0,1,0);indices.push(0,1,2,0,2,3);
  } else {
    const faces=[[[1,0,0],[.5,-.5,-.5],[.5,.5,-.5],[.5,.5,.5],[.5,-.5,.5]],
      [[-1,0,0],[-.5,-.5,.5],[-.5,.5,.5],[-.5,.5,-.5],[-.5,-.5,-.5]],
      [[0,1,0],[-.5,.5,-.5],[-.5,.5,.5],[.5,.5,.5],[.5,.5,-.5]],
      [[0,-1,0],[-.5,-.5,.5],[-.5,-.5,-.5],[.5,-.5,-.5],[.5,-.5,.5]],
      [[0,0,1],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5],[-.5,-.5,.5]],
      [[0,0,-1],[-.5,-.5,-.5],[-.5,.5,-.5],[.5,.5,-.5],[.5,-.5,-.5]]];
    for(const [n,...p] of faces) {
      const start=positions.length/3;
      if(type==='tiledCube'){
        // The painter's algorithm sorts triangles by depth. Tile broad transparent
        // faces so the far end of a couch cannot cover a body resting on it.
        const u=v3.sub(p[1],p[0]),v=v3.sub(p[3],p[0]);
        const divisions=axis=>Math.abs(axis[1])>.5?1:Math.abs(axis[2])>.5?32:16;
        const cols=divisions(u),rows=divisions(v);
        for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
          positions.push(...p[0].map((a,k)=>a+u[k]*i/cols+v[k]*j/rows));
          normals.push(...n);
        }
        for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
          const a=start+j*(cols+1)+i,b=a+cols+1;
          indices.push(a,a+1,b+1,a,b+1,b);
        }
      }else{
        for(const v of p){positions.push(...v);normals.push(...n);}
        indices.push(start,start+1,start+2,start,start+2,start+3);
      }
    }
  }
  return {positions:new Float32Array(positions),normals:new Float32Array(normals),indices:new Uint16Array(indices)};
}
const vertexSource=`
attribute vec3 aPosition, aNormal, aTint;
attribute vec3 aNextPosition, aNextNormal;
uniform float uFraction;
uniform bool uDepthPass;
attribute vec4 aDetail;
uniform mat4 uModel, uVP;
uniform mat3 uNormal;
uniform vec3 uSkin, uScalp;
uniform float uMaterial, uHeight;
uniform mat3 uCamera;
varying vec3 vNormal, vWorld, vTint;
varying vec4 vDetail;
void main(){
  vec3 position=mix(aPosition,aNextPosition,uFraction);
  vec4 world = uModel * vec4(position, 1.0);
  gl_Position = uVP * world;
  if(uDepthPass)return;
  vec3 normal=mix(aNormal,aNextNormal,uFraction);
  vWorld = world.xyz;
  vDetail = aDetail.w == 0.0 ? vec4(position, 0.0) : aDetail;
  vTint = aTint;
  // Replace the low-resolution brow tint only on the detailed surface.
  if (aDetail.w == 1.0 && aDetail.y > .753 && aDetail.y < .79 && aDetail.z > .047 && abs(aDetail.x) < .061) {
    vTint = max(aTint, uSkin * vec3(.96, .937, .933));
  }
  vNormal = normalize(uNormal * normal);
  if(uMaterial==3.0) {
    vec3 axis=uCamera*normalize(normal);
    vec2 side=vec2(-axis.y,axis.x)/max(.0001,length(axis.xy));
    float t=aDetail.y;
    vec2 projection=vec2(length(vec3(uVP[0].x,uVP[1].x,uVP[2].x)),length(vec3(uVP[0].y,uVP[1].y,uVP[2].y)));
    float radius=max(.00055,1.06*gl_Position.w/(uHeight*projection.y));
    gl_Position.xy+=side*projection*radius*(1.-.92*t*t)*aDetail.x;
    vNormal=normalize(position-uScalp);
    float spec=dot(axis,normalize(vec3(-.33,.46,.83)));
    vDetail.w=pow(max(0.,1.-spec*spec),14.);
  }
}`;
const fragmentSource=`
#ifdef GL_OES_standard_derivatives
#extension GL_OES_standard_derivatives : enable
#endif
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 uColor; uniform float uAlpha; uniform float uShadow; uniform float uSpecular; uniform vec3 uEye;
uniform mat4 uVP;
uniform mat3 uCamera;
uniform float uMaterial;
uniform bool uDepthPass;
uniform vec4 uShadowBounds;
varying vec3 vNormal, vWorld, vTint;
varying vec4 vDetail;
${bodyShading}
#define EXAM_LIGHT
${skinShading}
void main(){
 if(uDepthPass){
   float z = 1.0 / (gl_FragCoord.w * 12.0);
   gl_FragColor = vec4(floor(z * 255.0) / 255.0, fract(z * 255.0), 0.0, 1.0);
   return;
 }
 if(uShadow>0.5){
   if(uShadow>1.5 && (any(lessThan(vWorld.xz, uShadowBounds.xy)) || any(greaterThan(vWorld.xz, uShadowBounds.zw)))) discard;
   float a = (1.0 - smoothstep(.03, 1.0, length(vDetail.xz))) * uAlpha;
   gl_FragColor = vec4(uColor, a);
   return;
 }
 vec3 n=normalize(vNormal);vec3 light=normalize(vec3(-2.2,4.8,3.2));vec3 view=normalize(uEye-vWorld);
 if(uMaterial>0.5){
   vec3 oriented=normalize(uCamera*n);
   vec3 rgb;
   if(uMaterial<1.5) rgb=skinLight(vDetail.xyz,oriented,vTint);
   else if(uMaterial<2.5) rgb=eyeLight(vDetail.xyz);
   else if(uMaterial<3.5) {
     float key=max(0.,dot(oriented,normalize(vec3(-.48,.72,.46))));
     float tone=(.52+.91*vDetail.z)*(.78+.22*smoothstep(.04,.65,vDetail.y));
     vec3 glint=vec3(.119,.109,.098)*vDetail.w*(.15+.85*key)*(.36+vDetail.z);
     gl_FragColor=vec4(uColor*tone*(.63+.69*key)+glint,1.);
     return;
   } else {
     float key=max(0.,dot(oriented,normalize(vec3(-.48,.72,.46))));
     float cloth=.59+.43*key+.09*oriented.y+.021*grainAt(floor(vDetail.xyz*1200.));
     rgb=uColor*vTint*cloth*(gl_FrontFacing?1.:.71);
   }
   gl_FragColor=vec4(rgb*occlusion(n),uAlpha);
   return;
 }
 if(vDetail.w>.5){gl_FragColor=vec4(bodyColor(n,view),uAlpha);return;}
 float diffuse=max(dot(n,light),0.0);float hemi=n.y*0.5+0.5;
 float spec=pow(max(dot(n,normalize(light+view)),0.0),38.0)*uSpecular;
 vec3 color=uColor*vTint*(0.60+0.32*diffuse+0.14*hemi)+vec3(spec);
 gl_FragColor=vec4(color,uAlpha);
}`;
export class SceneRenderer {
  constructor(canvas,{inset=false}={}) {
    this.canvas=canvas;this.inset=inset;this.lost=false;this.colors=new Map();this.buffers=new Map();
    // A composited inset must not occlude pixels in the main WebGL canvas.
    this.gl=canvas.getContext('webgl',{antialias:true,alpha:inset,preserveDrawingBuffer:false}) || canvas.getContext('experimental-webgl');
    if(!this.gl) return new SoftwareRenderer(canvas,{inset});
    this.initialize();
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.lost=true;canvas.dispatchEvent(new CustomEvent('rendererlost'));});
    canvas.addEventListener('webglcontextrestored',()=>{this.lost=false;this.buffers.clear();this.initialize();canvas.dispatchEvent(new CustomEvent('rendererrestored'));});
  }
  initialize() {
    const gl=this.gl;
    gl.getExtension('OES_standard_derivatives');
    const shader=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
    const vs=shader(gl.VERTEX_SHADER,vertexSource),fs=shader(gl.FRAGMENT_SHADER,fragmentSource),program=gl.createProgram();
    gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vs);gl.deleteShader(fs);this.program=program;gl.useProgram(program);
    const uniforms = ['uModel','uVP','uNormal','uColor','uAlpha','uShadow','uSpecular','uEye','uSkin','uFraction',
      'uMaterial','uCamera','uScalp','uHeight','uOcclusion','uScreen','uDepthMap','uDepthPass','uShadowBounds'];
    this.uniforms = Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(program, name)]));
    this.attributes={p:gl.getAttribLocation(program,'aPosition'),n:gl.getAttribLocation(program,'aNormal'),
      pNext:gl.getAttribLocation(program,'aNextPosition'),nNext:gl.getAttribLocation(program,'aNextNormal'),
      tint:gl.getAttribLocation(program,'aTint'),detail:gl.getAttribLocation(program,'aDetail')};
    this.depth = null;
    this.useDepth = !this.inset && gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision > 0;
    gl.uniform1i(this.uniforms.uDepthMap, 0);
    gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  }
  // Each new interval starts on the previous end sample. Reuse those
  // buffers and upload only the new endpoint, even with two render passes.
  sampleBuffers(cache,{from,to,fraction}) {
    const gl=this.gl;
    function upload(pair,sample) {
      if(pair?.token===sample.token)return pair;
      pair??={};
      for(const key of ['positions','normals']) {
        if(pair[key]) {
          gl.bindBuffer(gl.ARRAY_BUFFER,pair[key]);
          gl.bufferSubData(gl.ARRAY_BUFFER,0,sample[key]);
        } else {
          pair[key]=gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER,pair[key]);
          gl.bufferData(gl.ARRAY_BUFFER,sample[key],gl.DYNAMIC_DRAW);
        }
      }
      pair.token=sample.token;
      return pair;
    }
    // Backward scrubbing reuses the old start as the new end. Preserve
    // it before uploading the missing sample, including exact frame steps.
    if(cache.start && cache.start.token!==from.token &&
       (cache.end?.token===from.token || cache.start.token===to.token || (!fraction && !cache.fraction))) {
      [cache.start,cache.end]=[cache.end,cache.start];
    }
    cache.start=upload(cache.start,from);
    if(fraction)cache.end=upload(cache.end,to);
    cache.fraction=fraction;
    cache.positions=cache.start.positions;
    cache.normals=cache.start.normals;
  }
  geometry(type) {
    const gl=this.gl, cached=this.buffers.get(type);
    if(cached){
      if(cached.version!==type.version){
        if(type.samples)this.sampleBuffers(cached,type.samples);
        else for(const key of ['positions','normals']){
          gl.bindBuffer(gl.ARRAY_BUFFER,cached[key]);
          gl.bufferSubData(gl.ARRAY_BUFFER,0,type[key]);
        }
        cached.version=type.version;
      }
      if(cached.colors && cached.colorVersion!==type.colorVersion){
        gl.bindBuffer(gl.ARRAY_BUFFER,cached.colors);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,type.colors);
        cached.colorVersion=type.colorVersion;
      }
      return cached;
    }
    const dynamic=typeof type==='object',data=dynamic?type:makeGeometry(type);
    const o={count:data.indices.length,version:data.version,colorVersion:data.colorVersion};
    if(data.samples)this.sampleBuffers(o,data.samples);
    for(const key of ['positions','normals','indices','colors','detail']){
      if(o[key]||!data[key])continue;
      const target=key==='indices'?gl.ELEMENT_ARRAY_BUFFER:gl.ARRAY_BUFFER,b=gl.createBuffer();
      gl.bindBuffer(target,b);gl.bufferData(target,data[key],dynamic&&key!=='indices'&&key!=='detail'?gl.DYNAMIC_DRAW:gl.STATIC_DRAW);o[key]=b;
    }
    if(data.motionIndices) {
      o.motion=gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,o.motion);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,data.motionIndices,gl.STATIC_DRAW);
      o.motionCount=data.motionIndices.length;
    }
    this.buffers.set(type,o);return o;
  }
  color(hex) {if(!this.colors.has(hex))this.colors.set(hex,[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255));return this.colors.get(hex);}
  // Only the main camera needs contact shadows. Keep one depth target per
  // context and cap its resolution independently of the device pixel ratio.
  prepareDepth(w, h) {
    const gl = this.gl, scale = Math.min(1, 1280 / Math.max(w, h));
    const width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale));
    if (!this.depth) {
      this.depth = { target: gl.createFramebuffer(), texture: gl.createTexture(), buffer: gl.createRenderbuffer() };
    }
    const depth = this.depth;
    gl.bindFramebuffer(gl.FRAMEBUFFER, depth.target);
    if (depth.width !== width || depth.height !== height) {
      gl.bindTexture(gl.TEXTURE_2D, depth.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST);
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, depth.texture, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth.buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth.buffer);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.useDepth = false;
        return false;
      }
      depth.width = width;
      depth.height = height;
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.viewport(0, 0, width, height);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    return true;
  }
  draw(meshes,camera,fast=false) {
    if(this.lost)return;
    const gl=this.gl,rect=this.canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,fast?1:2);
    const w=Math.max(1,Math.round(rect.width*dpr)),h=Math.max(1,Math.round(rect.height*dpr));
    this.viewport=rect;
    if(this.canvas.width!==w)this.canvas.width=w;
    if(this.canvas.height!==h)this.canvas.height=h;
    gl.viewport(0,0,w,h);gl.depthMask(true);
    const bg=this.inset?[.95,.965,.946]:[.898,.926,.937];gl.clearColor(...bg,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.useProgram(this.program);
    const eye=camera.eye(),view=m4.lookAt(eye,camera.target,camera.up);
    const vp=m4.mul(m4.perspective(36*RAD,w/h,.035,50),view);this.vp=vp;this.eye=eye;
    gl.uniform1f(this.uniforms.uHeight,h);
    gl.uniformMatrix3fv(this.uniforms.uCamera,false,new Float32Array(m4.normal(view)));
    gl.uniformMatrix4fv(this.uniforms.uVP,false,new Float32Array(vp));gl.uniform3fv(this.uniforms.uEye,new Float32Array(eye));
    const opaque=meshes.filter(m=>m.alpha>=1),transparent=meshes.filter(m=>m.alpha<1).sort((a,b)=>v3.length(v3.sub(m4.point(b.matrix,[0,0,0]),eye))-v3.length(v3.sub(m4.point(a.matrix,[0,0,0]),eye)));
    const bodies = opaque.filter(mesh => mesh.geometry.detail && mesh.material!==3);
    const depth = !fast && this.useDepth && bodies.length && this.prepareDepth(w, h);
    if (depth) {
      gl.uniform1i(this.uniforms.uDepthPass, 1);
      this.drawDepth(bodies);
      gl.uniform1i(this.uniforms.uDepthPass, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, this.depth.texture);
      gl.viewport(0, 0, w, h);
      gl.uniform2f(this.uniforms.uScreen, w, h);
    }
    gl.uniform1i(this.uniforms.uOcclusion, depth ? 1 : 0);
    this.drawMeshes([...opaque, ...transparent],fast);
  }
  // The contact map uses exactly the same projected vertices as the
  // opaque pass. Hair ribbons are excluded before reaching this pass.
  drawDepth(bodies) {
    const {gl,attributes:{p,pNext,n,nNext,tint,detail},uniforms}=this;
    for(const attribute of [n,nNext,tint,detail])gl.disableVertexAttribArray(attribute);
    for(const mesh of bodies) {
      const g=this.geometry(mesh.geometry);
      this.bindMotion(g,{p,pNext},uniforms.uFraction);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.indices);
      gl.uniformMatrix4fv(uniforms.uModel,false,mesh.matrix);
      gl.drawElements(gl.TRIANGLES,g.count,gl.UNSIGNED_SHORT,0);
    }
  }
  drawMeshes(list,fast=false) {
    const gl = this.gl;
    let wasTransparent=false;
    for(const m of list) {
      if(m.alpha<1&&!wasTransparent){gl.depthMask(false);wasTransparent=true;}
      const g=this.geometry(m.geometry);
      gl.uniform1f(this.uniforms.uMaterial,m.material??0);
      if(m.center)gl.uniform3fv(this.uniforms.uScalp,m.center);
      this.bindMotion(g,this.attributes,this.uniforms.uFraction);
      if(g.colors){
        gl.bindBuffer(gl.ARRAY_BUFFER,g.colors);gl.enableVertexAttribArray(this.attributes.tint);gl.vertexAttribPointer(this.attributes.tint,3,gl.UNSIGNED_BYTE,true,0,0);
      }else{
        gl.disableVertexAttribArray(this.attributes.tint);gl.vertexAttrib3f(this.attributes.tint,1,1,1);
      }
      if (g.detail) {
        gl.bindBuffer(gl.ARRAY_BUFFER, g.detail);
        gl.enableVertexAttribArray(this.attributes.detail);
        gl.vertexAttribPointer(this.attributes.detail, 4, gl.FLOAT, false, 0, 0);
        gl.uniform3fv(this.uniforms.uSkin, m.skin);
      } else {
        gl.disableVertexAttribArray(this.attributes.detail);
        gl.vertexAttrib4f(this.attributes.detail, 0, 0, 0, 0);
      }
      const coarse=fast && g.motion;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,coarse?g.motion:g.indices);
      gl.uniformMatrix4fv(this.uniforms.uModel,false,m.matrix);gl.uniformMatrix3fv(this.uniforms.uNormal,false,m4.normal(m.matrix));
      gl.uniform3fv(this.uniforms.uColor,this.color(m.color));gl.uniform1f(this.uniforms.uAlpha,m.alpha);
      gl.uniform1f(this.uniforms.uShadow, m.shadowBounds ? 2 : m.geometry==='shadow' ? 1 : 0);
      if (m.shadowBounds) gl.uniform4fv(this.uniforms.uShadowBounds, m.shadowBounds);
      gl.uniform1f(this.uniforms.uSpecular,m.specular??.12);
      gl.drawElements(gl.TRIANGLES,coarse?g.motionCount:g.count,gl.UNSIGNED_SHORT,0);
    }
    gl.depthMask(true);
  }
  bindMotion(g,{p,n,pNext,nNext},fraction) {
    const gl=this.gl;
    function bind(attribute,buffer) {
      if(!buffer){gl.disableVertexAttribArray(attribute);return;}
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.enableVertexAttribArray(attribute);
      gl.vertexAttribPointer(attribute,3,gl.FLOAT,false,0,0);
    }
    gl.uniform1f(fraction,g.fraction||0);
    bind(p,g.positions);
    bind(pNext,g.fraction && g.end.positions);
    if(n!=null) {
      bind(n,g.normals);
      bind(nNext,g.fraction && g.end.normals);
    }
  }
  project(point) {
    if(!this.vp)return null;
    const projected=m4.point(this.vp,point),r=this.viewport;
    return {x:(projected[0]+1)*r.width/2,y:(1-projected[1])*r.height/2,visible:projected[2]>-1&&projected[2]<1};
  }
}
export class OrbitCamera {
  constructor(canvas,onChange=()=>{}) {
    this.target=[0,.89,.43];this.radius=4.25;this.azimuth=-43*RAD;this.elevation=22*RAD;this.onChange=onChange;
    this.pointers=new Map();this.focus=false;this.offset=[0,0,0];
    if(canvas)this.bind(canvas);
  }
  get up() { return this.frame?.slice(4,7); }
  eye() {
    const r=this.radius, c=Math.cos(this.elevation);
    const offset=[r*c*Math.sin(this.azimuth),r*Math.sin(this.elevation),r*c*Math.cos(this.azimuth)];
    return v3.add(this.target,this.frame ? m4.direction(this.frame,offset) : offset);
  }
  zoom(factor) {
    const radius=clamp(this.radius*factor,.53,8);
    if(radius===this.radius)return;
    this.radius=radius;
    this.onChange();
  }
  track(point) {this.target=v3.add(point,this.offset);}
  basis() {
    const back=v3.normalize(v3.sub(this.eye(),this.target));
    const right=v3.normalize(v3.cross(this.up??[0,1,0],back));
    return [right,v3.cross(back,right),back];
  }
  orbit(yaw,pitch) {
    // Rotate the whole camera about the selected landmark, including
    // any pan. Preserve its camera-space depth as well as its pixel.
    const point=this.pivot?.();
    const before=point && this.basis();
    this.azimuth+=yaw;
    this.elevation=clamp(this.elevation+pitch,-.12,Math.PI/2-.008);
    if(point) {
      const relative=v3.sub(this.target,point);
      const target=this.basis().reduce((p,axis,i)=>v3.add(p,v3.scale(axis,v3.dot(relative,before[i]))),point);
      this.offset=v3.add(this.offset,v3.sub(target,this.target));
      this.target=target;
    }
    this.onChange();
  }
  pan(dx,dy,height) {
    const [right,up]=this.basis();
    const units=2*this.radius*Math.tan(18*RAD)/Math.max(height,1);
    const shift=v3.add(v3.scale(right,-dx*units),v3.scale(up,dy*units));
    this.offset=v3.add(this.offset,shift);
    this.target=v3.add(this.target,shift);
    this.onChange();
  }
  set(name,head) {
    this.offset=[0,0,0];
    this.focus=name==='head';this.target=this.focus?[...head]:[0,1.04,.43];this.radius=this.focus?.83:3.75;
    this.frame=null;
    const angles={iso:[-57,20],top:[0,89.5],side:[90,7],headend:[180,17],head:[3,7]};
    if(!Object.hasOwn(angles,name))throw new Error('Câmera desconhecida.');
    [this.azimuth,this.elevation]=angles[name].map(a=>a*RAD);this.onChange();
  }
  bind(canvas) {
    // Suppress native middle-click autoscroll only on the viewport.
    canvas.addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
    canvas.addEventListener('pointerdown',e=>{
      if(e.button===1)e.preventDefault();
      canvas.focus({preventScroll:true});canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId,[e.clientX,e.clientY]);
    });
    canvas.addEventListener('pointermove',e=>{
      const current=this.pointers.get(e.pointerId);
      if(!current)return;
      const [x,y]=current,dx=e.clientX-x,dy=e.clientY-y;
      if(!dx&&!dy)return;
      current[0]=e.clientX;current[1]=e.clientY;
      if(this.pointers.size===2) {
        // Use the actual previous separation even on the first move.
        const [a,b]=this.pointers.values(),other=a===current?b:a;
        const before=Math.hypot(x-other[0],y-other[1]);
        const after=Math.hypot(e.clientX-other[0],e.clientY-other[1]);
        if(before>0&&after>0)this.zoom(before/after);
      } else if(this.pointers.size===1) {
        if(e.pointerType==='mouse' && ((e.buttons&4) || e.shiftKey)) this.pan(dx,dy,canvas.clientHeight);
        else this.orbit(-dx*.006,dy*.006);
      }
    });
    const release=e=>this.pointers.delete(e.pointerId);
    canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);canvas.addEventListener('lostpointercapture',release);
    canvas.addEventListener('wheel',e=>{e.preventDefault();this.zoom(Math.exp(clamp(e.deltaY,-200,200)*.001));},{passive:false});
    canvas.addEventListener('keydown',e=>{
      if(!e.shiftKey)return;
      const a={ArrowLeft:[-.1,0],ArrowRight:[.1,0],ArrowUp:[0,.1],ArrowDown:[0,-.1]}[e.key];
      if(a){e.preventDefault();e.stopPropagation();this.orbit(...a);}
    });
  }
}

// True 3D software fallback: same hierarchical geometry, perspective and camera, no flat poses.
// Low-poly triangles are projected and depth-sorted when GPU acceleration is unavailable.
export class SoftwareRenderer {
  constructor(canvas,{inset=false}={}) {
    this.canvas=canvas;this.inset=inset;this.lost=false;this.gl=null;this.cache=new Map();this.colors=new Map();
    this.ctx=canvas.getContext('2d');
    if(!this.ctx)throw new Error('O navegador não disponibilizou um contexto gráfico.');
  }
  color(hex){if(!this.colors.has(hex))this.colors.set(hex,[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)));return this.colors.get(hex);}
  draw(meshes,camera){
    const rect=this.canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,1.5),w=rect.width,h=rect.height,ctx=this.ctx;
    this.viewport=rect;
    if(this.canvas.width!==Math.round(w*dpr))this.canvas.width=Math.round(w*dpr);
    if(this.canvas.height!==Math.round(h*dpr))this.canvas.height=Math.round(h*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle=this.inset?'#f2f6f0':'#e5ecef';ctx.fillRect(0,0,w,h);
    const eye=camera.eye(),vp=m4.mul(m4.perspective(36*RAD,w/h,.035,50),m4.lookAt(eye,camera.target,camera.up));this.vp=vp;
    const project=pt=>{const n=m4.point(vp,pt);return [(n[0]+1)*w/2,(1-n[1])*h/2,n[2]];};
    const light=v3.normalize([-2.2,4.8,3.2]),triangles=[];
    for(const mesh of meshes){
      if(mesh.geometry==='shadow'){
        const c=project(m4.point(mesh.matrix,[0,0,0])),x=project(m4.point(mesh.matrix,[1,0,0])),z=project(m4.point(mesh.matrix,[0,0,1]));
        let clip;
        if (mesh.shadowBounds) {
          const [x0,z0,x1,z1] = mesh.shadowBounds;
          clip = [[x0,z0],[x0,z1],[x1,z1],[x1,z0]].map(([x,z]) => project([x,mesh.matrix[13],z]));
        }
        triangles.push({shadow:true,c,x,z,depth:c[2],alpha:mesh.alpha,clip});continue;
      }
      if (mesh.material===3) continue; // The scalp tint covers roots in the 2D fallback.
      const shape=mesh.softwareGeometry??mesh.geometry;
      if(!this.cache.has(shape))this.cache.set(shape,typeof shape==='object'?shape:makeGeometry(shape,true));
      const geometry=this.cache.get(shape),points=[],world=[],normalMatrix=m4.normal(mesh.matrix),normals=[];
      const indices=geometry.motionIndices??geometry.indices;
      const {positions,normals:directions}=geometry;
      for(const vertex of indices){
        if (points[vertex]) continue;
        const i = vertex * 3;
        const pt=m4.point(mesh.matrix,[positions[i],positions[i+1],positions[i+2]]);
        world[vertex]=pt;points[vertex]=project(pt);
        const n=[directions[i],directions[i+1],directions[i+2]];
        normals[vertex]=v3.normalize([0,1,2].map(j=>normalMatrix[j]*n[0]+normalMatrix[j+3]*n[1]+normalMatrix[j+6]*n[2]));
      }
      const base=this.color(mesh.color);
      for(let i=0;i<indices.length;i+=3){
        const ia=indices[i],ib=indices[i+1],ic=indices[i+2],a=points[ia],b=points[ib],c=points[ic];
        if([a,b,c].some(pt=>pt[2]<=-1||pt[2]>=1))continue;
        if(Math.max(a[0],b[0],c[0])<0||Math.min(a[0],b[0],c[0])>w||Math.max(a[1],b[1],c[1])<0||Math.min(a[1],b[1],c[1])>h)continue;
        const n=v3.normalize(v3.add(v3.add(normals[ia],normals[ib]),normals[ic]));
        const center=v3.scale(v3.add(v3.add(world[ia],world[ib]),world[ic]),1/3),view=v3.normalize(v3.sub(eye,center));
        if(v3.dot(n,view)<0)continue;
        const spec=Math.pow(Math.max(v3.dot(n,v3.normalize(v3.add(light,view))),0),38)*(mesh.specular??.12);
        const shade=.60+.32*Math.max(v3.dot(n,light),0)+.14*(n[1]*.5+.5);
        const colors=geometry.colors;
        // In canvas mode identify the iris in the same resting eye
        // coordinates used by the procedural WebGL material.
        let pigment=base;
        if(mesh.material===2) {
          const p=geometry.detail;
          const x=(p[ia*4]+p[ib*4]+p[ic*4])/3;
          const y=(p[ia*4+1]+p[ib*4+1]+p[ic*4+1])/3;
          const r=Math.hypot(Math.abs(x)-.030,y-.7232);
          if(r<.0056) pigment=r<.0025?[18,10,8]:[75,47,29];
        }
        const color=pigment.map((value,j)=>{
          const tint=colors?(colors[ia*3+j]+colors[ib*3+j]+colors[ic*3+j])/(3*255):1;
          return clamp(Math.round(value*tint*shade+spec*255),0,255);
        });
        // Canvas paints whole triangles in order. A coarse skin triangle can
        // span the depth of several panels. Sort opaque outer layers by
        // their near edge, with a small perspective-scaled seam allowance.
        let depth = (a[2] + b[2] + c[2]) / 3;
        const outer=mesh.material===4 || mesh.material===0;
        if (outer || Math.floor(geometry.detail?.[ia * 4 + 3]) === 3) {
          const delta = v3.sub(eye, center);
          if(outer) depth=Math.min(a[2],b[2],c[2]);
          depth -= .07 * .010 / Math.max(.001, v3.dot(delta, delta));
        }
        triangles.push({a,b,c,depth,color:`rgba(${color.join(',')},${mesh.alpha})`,alpha:mesh.alpha,strokeWidth:colors ? .9 : .55});
      }
    }
    triangles.sort((a,b)=>b.depth-a.depth);
    for(const t of triangles){
      if(t.shadow){
        ctx.save();
        if (t.clip) {
          ctx.beginPath();
          for (const [x,z] of t.clip) ctx.lineTo(x,z);
          ctx.closePath();
          ctx.clip();
        }
        ctx.transform(t.x[0]-t.c[0],t.x[1]-t.c[1],t.z[0]-t.c[0],t.z[1]-t.c[1],t.c[0],t.c[1]);
        const g=ctx.createRadialGradient(0,0,.12,0,0,1);g.addColorStop(0,`rgba(97,127,111,${t.alpha})`);g.addColorStop(1,'rgba(97,127,111,0)');ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,1,0,Math.PI*2);ctx.fill();ctx.restore();continue;
      }
      ctx.beginPath();ctx.moveTo(t.a[0],t.a[1]);ctx.lineTo(t.b[0],t.b[1]);ctx.lineTo(t.c[0],t.c[1]);ctx.closePath();ctx.fillStyle=t.color;ctx.fill();
      if(t.alpha>=1){ctx.strokeStyle=t.color;ctx.lineWidth=t.strokeWidth;ctx.stroke();}
    }
  }
  project(point){
    if(!this.vp)return null;
    const p=m4.point(this.vp,point),r=this.viewport;return {x:(p[0]+1)*r.width/2,y:(1-p[1])*r.height/2,visible:p[2]>-1&&p[2]<1};
  }
}
