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
vec3 complexion(vec3 base,vec3 p,float grain) {
  float x=abs(p.x),y=p.y,z=p.z;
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
  vec3 base=complexion(color,p,grain);
  vec3 L=normalize(vec3(-.52,.75,.77));
  float wrap=clamp((dot(n,L)+.33)/1.33,0.,1.);
  float diffuse=.50275+.115*n.y+.525*wrap+.061*max(0.,n.z);
  float edge=pow(1.-abs(n.z),3.);
  float reflection=max(0.,dot(n,normalize(L+vec3(0.,0.,1.))));
  float gloss=.046*pow(reflection,24.)+.018*pow(reflection,74.);
  vec3 lit=base*diffuse+vec3(.049,.059,.074)*edge;
  return lit*(1.+recess)+vec3(1.,.94,.89)*gloss*(1.14+grain);
}
`;
