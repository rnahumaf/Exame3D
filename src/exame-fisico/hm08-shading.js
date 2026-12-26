import { ANATOMY, FINGER } from './anatomy.js';

// Use the same rest-space landmarks as the fitted mesh. Interpolation of
// these coordinates carries the nail beds and creases through flexion.
const mm = v => (1000*v).toFixed(2);
const wristY = ANATOMY.shoulderHeight-ANATOMY.upperArm-ANATOMY.forearm;
const fingers = FINGER.rays.map(({socket:[x,y,z],lengths:[a,b,c]}) =>
  `vec4(${[x,-y,a,b].map(mm)}),vec2(${mm(z)},${mm(c)})`);

// hm08 coordinates in metres, sampled in the bind pose so texture and eyes
// follow the skin. Normals passed to the lighting function are in view space.
export const skinShading = `
float softBand(float d, float inner, float outer) {
  return 1.-smoothstep(inner,outer,abs(d));
}
float grainAt(vec3 p) {
  vec3 q=fract(p*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yxz+33.33);
  return fract((q.x+q.y)*q.z)-.5;
}
float tissue(vec3 p) {
  vec3 i=floor(p),t=fract(p);
  t=t*t*(3.-2.*t);
  vec3 x=vec3(1,0,0),y=vec3(0,1,0),z=vec3(0,0,1);
  return mix(mix(mix(grainAt(i),grainAt(i+x),t.x),mix(grainAt(i+y),grainAt(i+x+y),t.x),t.y),
             mix(mix(grainAt(i+z),grainAt(i+x+z),t.x),mix(grainAt(i+y+z),grainAt(i+x+y+z),t.x),t.y),t.z);
}
vec3 eyeLight(vec3 p) {
  vec2 q=p.xy-vec2(sign(p.x)*.030,.7232);
  float r=length(q);
  vec3 sclera=vec3(.87,.829,.795)*(1.-.25*smoothstep(.003,.012,abs(q.x)));
  vec3 iris=vec3(.295,.186,.112)*(.7+.35*softBand(r-.0037,.0001,.00185));
  iris*=1.+.51*tissue(vec3(q/max(r,.000001)*29.,r*270.));
  iris=mix(vec3(.068,.041,.030),iris,smoothstep(.0022,.0027,r));
  vec3 col=mix(iris,sclera,smoothstep(.00525,.00585,r));
  col*=1.-.49*smoothstep(-.001,.0048,q.y);
  float shine=softBand(length(q-vec2(-.0018,.0015)),.00023,.00092);
  return col+vec3(.73*shine);
}
vec3 nailBed(vec3 color,vec2 uv,float dorsal) {
  // A short rounded plate, slightly narrower towards the free edge.
  uv.x*=1.+.08*uv.y;
  float r=length(uv*uv);
  float plate=dorsal*(1.-smoothstep(.88,1.08,r));
  float rim=smoothstep(.65,.86,uv.y+.12*uv.x*uv.x);
  vec3 bed=mix(color*vec3(1.01,.96,1.025),vec3(.99,.818,.76),.48);
  return mix(color,mix(bed,vec3(.972,.902,.838),.78*rim),plate);
}
vec3 digitTone(vec3 base,vec3 p,vec4 joint,vec2 tip,float detail) {
  float x=p.x-joint.x, y=p.y-joint.y, z=p.z-tip.x;
  float pip=y-joint.z, dip=pip-joint.w;
  float side=softBand(x,5.,10.);
  float warmth=side*(.74*softBand(y,2.,12.)+softBand(pip,1.,7.)+.72*softBand(dip,2.,7.));
  float dorsal=1.-smoothstep(-2.,1.,z);
  float crease=min(abs(pip+.024*x*x),abs(dip+.016*x*x));
  float folds=softBand(crease,.14,.68)+.55*softBand(crease-1.5,.08,.5);
  base*=1.-vec3(.008,.064,.049)*warmth-.079*detail*side*folds*(1.-.5*dorsal);
  vec2 uv=vec2((x-.36)/(.32*tip.y),(dip-.73*tip.y)/(.37*tip.y));
  return nailBed(base,uv,dorsal);
}
vec3 handTone(vec3 base,vec3 p,float detail) {
  // The unrolled thumb has a separate oblique nail axis on HM08.
  if(p.x>45.) {
    vec2 q=p.xy-vec2(65.8,91.);
    vec2 uv=vec2(dot(q,vec2(.966,-.259))/5.7,dot(q,vec2(.259,.966))/7.);
    return nailBed(base,uv,1.-smoothstep(-1.,3.,p.z));
  }
  if(p.y<64.)return base;
  ${fingers.map((data,i)=>{
    const next=FINGER.rays[i+1];
    const test=next ? `if(p.x>${mm((FINGER.rays[i].socket[0]+next.socket[0])/2)})` : '';
    return `${test}return digitTone(base,p,${data},detail);`;
  }).join('\n  ')}
}
vec3 complexion(vec3 base,vec3 p,float grain,float detail) {
  float x=abs(p.x),y=p.y,z=p.z;
  if(x>.175 && x<.302 && y<-.097 && y>-.224 && abs(z)<.036) {
    base=handTone(base,vec3(x*1000.-${mm(ANATOMY.shoulderWidth/2)},(${mm(wristY)}-y*1000.),z*1000.),detail);
  }
  float ear=smoothstep(.071,.083,x)*softBand(y-.704,.026,.044)*softBand(z,.009,.024);
  base*=1.-vec3(.022,.111,.097)*ear;
  if(y>.61 && z>.055) {
    float cheek=softBand(length(vec2(x-.042,y-.698)),.003,.029);
    float eye=length(vec2(x-.030,(y-.723)*1.65));
    base*=1.-vec3(.018,.083,.052)*cheek;
    base*=1.-vec3(.102,.154,.130)*softBand(eye,.006,.020);
    float t=clamp((x-.011)/.044,0.,1.);
    float arch=.740+.0053*sin(t*3.42)-.0017*t;
    float density=smoothstep(.009,.015,x)*softBand(x,.042,.055);
    float width=.0044-.0027*t;
    float strokes=tissue(vec3(2150.*(x-(y-arch)*(.28+1.39*t)),y*357.,z*227.));
    float brow=density*softBand(y-arch+.00060*strokes,.28*width,width+.0012);
    base=mix(base,vec3(.202,.116,.073),brow*(.72+.23*strokes+.15*grain));
    float line=.6504-.0011*cos(215.*x)-.0011*smoothstep(.009,.022,x);
    float d=y-line;
    float lip=softBand(x,.015,.024)*softBand(d,.003,.008)*smoothstep(.093,.100,z);
    base*=1.-vec3(.067,.205,.132)*lip;
    base*=1.-.27*lip*softBand(d,0.,.00135);
    float nostril=length(vec2(x-.0095,(y-.674)*1.56));
    base*=1.-.25*softBand(nostril,.001,.005);
  }
  return base*(1.+(vec3(.034,.051,.059)*tissue(p*82.)+.044*grain));
}
vec3 skinLight(vec3 p,vec3 n,vec3 color) {
  float detail=0.,recess=0.;
#ifdef GL_OES_standard_derivatives
  detail=1.-smoothstep(.0004,.0026,length(fwidth(p)));
  recess=clamp((dFdx(n.x)+dFdy(n.y))/max(.0001,length(fwidth(p)))*.00067,-.094,.042);
#endif
  float grain=detail*tissue(p*1490.);
  vec3 base=complexion(color,p,grain,detail);
#ifdef EXAM_LIGHT
  vec3 L=normalize(vec3(-.78,.68,.67));
#else
  vec3 L=normalize(vec3(-.52,.75,.77));
#endif
  float wrap=clamp((dot(n,L)+.33)/1.33,0.,1.);
#ifdef EXAM_LIGHT
  float diffuse=.461+.09*n.y+.492*wrap+.105*max(0.,n.z);
#else
  float diffuse=.50275+.115*n.y+.525*wrap+.061*max(0.,n.z);
#endif
  float edge=pow(1.-abs(n.z),3.);
  float reflection=max(0.,dot(n,normalize(L+vec3(0.,0.,1.))));
#ifdef EXAM_LIGHT
  float gloss=.033*pow(reflection,24.)+.013*pow(reflection,74.);
#else
  float gloss=.046*pow(reflection,24.)+.018*pow(reflection,74.);
#endif
  vec3 lit=base*diffuse+vec3(.049,.059,.074)*edge;
  return lit*(1.+recess)+vec3(1.,.94,.89)*gloss*(1.14+grain);
}
`;
