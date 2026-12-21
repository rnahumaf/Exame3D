// Material coordinates come from the bind pose. The pattern stays attached to
// the skin, eyes and clothes while the joints move or the user orbits the model.
export const bodyShading = `
uniform vec2 uScreen;
uniform sampler2D uDepthMap;
uniform bool uOcclusion;

float band(float x, float inner, float outer) {
  return 1.0 - smoothstep(inner, outer, abs(x));
}
float speckle(vec2 v) {
  vec3 p = fract(vec3(v.xyx) * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z) - .5;
}

// A short spiral in view space darkens nearby folds and contacts. The first
// pass encodes linear depth over 12 m in the red and green channels (WebGL 1).
float occlusion(vec3 n) {
  if (!uOcclusion) return 1.0;
  float depth = 1.0 / gl_FragCoord.w;
  float pixel = 2.0 / (length(vec3(uVP[0].y, uVP[1].y, uVP[2].y)) * uScreen.y);
  vec4 normal = uVP * vec4(n, 0.0);
  vec3 cameraN = vec3(normal.xy * uScreen * pixel * .5, normal.w);
  vec3 ray = vec3((gl_FragCoord.xy - uScreen * .5) * pixel, 1.0);
  float angle = fract(52.982 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711, .005837)))) * 6.2831853;
  vec2 dir = vec2(sin(angle), cos(angle));
  float sum = 0.0;
  const int samples = 16;
  for (int i = 0; i < samples; i++) {
    float r = (float(i) + .5) / float(samples);
    vec2 offset = dir * (1.35 + .115 * r * r / (depth * pixel));
    dir = mat2(-.73737, .67549, -.67549, -.73737) * dir;
    vec2 sampleZ = texture2D(uDepthMap, (gl_FragCoord.xy + offset) / uScreen).rg;
    float z = dot(sampleZ, vec2(12.0, 12.0 / 255.0));
    vec3 v = ray * (z - depth) + vec3(offset * pixel * z, 0.0);
    float d = max(.0002, length(v));
    sum += max((dot(v, cameraN) - .00065) / d - .075, 0.0) * (1.0 - smoothstep(.004, .138, d));
  }
  return exp(-1.84 * sum / float(samples));
}

// Smooth, non-repeating variation in rest coordinates.
float noise2d(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(speckle(i), speckle(i + vec2(1, 0)), f.x),
             mix(speckle(i + vec2(0, 1)), speckle(i + 1.0), f.x), f.y);
}

// Blend the densities of three comb directions instead of interpolating
// texture coordinates across the parting. The latter pinches the fibres.
vec2 lockTexture(vec2 flow) {
  flow.x += .005 * noise2d(flow * vec2(48, 27)) + .0008 * noise2d(flow * vec2(144, 59));
  return vec2(noise2d(flow * vec2(216, 32)), noise2d(flow * vec2(1410, 73))
              + .65 * noise2d(flow * vec2(2700, 99)));
}

vec3 nailPlate(vec3 skin, vec2 uv, float top) {
  vec2 sq = uv * uv;
  float d = sqrt(sqrt(dot(sq, sq)));
  skin *= 1.0 - .086 * top * band(d - 1.03, .017, .31);
  vec3 nail = skin * vec3(1.018, .954, .924) + vec3(.024, .041, .051);
  float tip = smoothstep(.58, .92, -uv.y + .11 * sq.x);
  nail += .084 * tip + .042 * band(uv.x + .35, .01, .37);
  return mix(skin, nail, top * band(d, .81, 1.06));
}

// Rest coordinates keep the nail and cuticle on their own phalanx.
vec3 fingernails(vec3 skin, vec3 p) {
  float x = abs(p.x);
  if (x > .273) {
    float t = p.y + .127;
    vec2 uv = vec2((x - .291 + .36 * t) / .0048, t / .0060);
    return nailPlate(skin, uv, 1.0 - smoothstep(.001, .005, p.z));
  }
  float i = floor(clamp((.266 - x) / .022, 0.0, 3.0));
  float cx = .255 - .022 * i;
  float y = i < .5 ? .201 : i < 1.5 ? .206 : i < 2.5 ? .204 : .199;
  float narrow = step(2.5, i);
  vec2 uv = vec2((x - cx) / (.0051 - .001 * narrow), (p.y + y) / (.0058 - .001 * narrow));
  return nailPlate(skin, uv, 1.0 - smoothstep(-.005, -.002, p.z));
}

vec3 toes(vec3 skin, vec3 p) {
  float x = abs(p.x);
  float toe = x < .061 ? 0.0 : x < .082 ? 1.0 : x < .102 ? 2.0 : x < .121 ? 3.0 : 4.0;
  float big = 1.0 - step(.5, toe);
  float cx = mix(.0498 + .0223 * toe - .00055 * toe * toe, .046, big);
  float tip = .170 - .00373 * toe - .00032 * toe * toe;
  float len = mix(.0058, .0080, big) - .00032 * toe;
  vec2 uv = vec2((x - cx) / (.0074 + big * .0026 - .00051 * toe),
                 (tip - p.z - .0034) / len - 1.0);
  float top = smoothstep(-.801, -.795, p.y);
  float joint = p.z - mix(.125 - .0016 * toe, tip, .516) + .0011 * uv.x * uv.x;
  float crease = band(joint, .00009, .0014) + .43 * band(joint + .0028, .0, .001);
  skin *= 1.0 - vec3(.089, .132, .118) * crease * top * band(uv.x, .56, 1.13);
  return nailPlate(skin, uv, top);
}

// Longitudinal colour follows the armature on the radial side. The warm
// patch and fine transverse lines are centred over the olecranon.
vec3 elbowSkin(vec3 base, vec3 p, float tone) {
  float u = abs(p.x) - .222, h = p.y - .207;
  float front = smoothstep(.009, .030, p.z);
  float back = 1.0 - smoothstep(-.031, -.007, p.z);
  float arc = h + .16 * u - .004 + .006 * band(u, 0.0, .029) + .0005 * tone;
  float crease = band(arc, .0001, .00135) + .36 * band(arc + .004, 0.0, .00145);
  float inner = front * band(u, .012, .034);
  base *= 1.0 - vec3(.076, .137, .122) * inner * crease;
  float tip = band(h + .006, .005, .045) * band(u + .003, .004, .032) * back;
  float fine = noise2d(vec2(u * 78.0, (h - 7.0 * u * u) * 372.0));
  base *= 1.0 - vec3(.043, .113, .099) * tip * (.78 - 1.55 * fine);
  base *= 1.0 - vec3(.019, .066, .057) * band(arc, .007, .052) * (1.0 - inner * .52);

  float ripple = noise2d(vec2(h * 32.0, u * 48.0));
  float radial = u - .023 - .005 * sin(h * 36.0) + .004 * ripple;
  float diagonal = u + .72 * h + .003 + .003 * ripple;
  float vein = band(diagonal, .0001, .0041) * band(h, .007, .036)
             + band(radial, .0003, .0047) * band(h + .069, .045, .127);
  base *= 1.0 - vec3(.057, .014, .004) * vein * front * (.72 + tone);
  return base * (1.0 + vec3(.029, .044, .051) * ripple * band(h + .043, .081, .153));
}

vec3 skinDetail(vec3 base, vec3 p, float grain) {
  float x = abs(p.x), y = p.y, z = p.z;
  vec2 uv = p.xy + vec2(.59, .83) * z;
  float tone = noise2d(uv * 92.0) + .47 * noise2d(uv * 405.0);
  base *= 1.0 + vec3(.028, .039, .048) * tone + .034 * grain;
  if (y < -.77 && z > .105) return toes(base, p);
  if (x > .165 && y < -.108 && y > -.222 && z < .006) return fingernails(base, p);
  if (y < .62) {
    float sleeve = smoothstep(.307, .352, y) * smoothstep(.127, .166, x);
    if (x > .162 && y > 0.0 && y < .317) base = elbowSkin(base, p, tone);
    return base * (1.0 - .69 * sleeve);
  }
  if (z > .01) {
    float t = (x - .012) / .046;
    float brow = .757 + .0067 * sin(3.2 * t) - .001 * t;
    float width = .0037 - .0025 * smoothstep(.23, .99, t);
    float density = smoothstep(-.05, .11, t) * (1.0 - smoothstep(.8, 1.04, t));
    float strand = sin(3100.0 * (x - (y - .75) * (.26 + 1.32 * t)) + .8 * sin(x * 710.0));
    float hair = density * band(y - brow + .00032 * strand, .2 * width, width + .0021);
    base = mix(base, vec3(.20, .128, .094) + .035 * strand, hair * (.69 + .22 * grain + .20 * tone + .11 * strand));
    float eyelid = length(vec2(x - .032, (y - .734) * 1.78));
    base *= 1.0 - .095 * band(eyelid - .010, .002, .011);
    float lid = y - .7386 + .004 * pow(abs(x - .032) / .013, 2.0);
    float span = band(x - .032, .008, .014);
    base *= 1.0 - span * (.36 * band(lid, .00018, .00127) + .105 * band(lid - .0035, .00027, .00135));
    float cheek = length(vec2((x - .04) * .85, (y - .709) * 1.1));
    base *= mix(vec3(.97, 1.063, 1.032), vec3(1.0), smoothstep(.002, .032, cheek));
    float lip = band(y - .662, .004, .012) * band(x, .016, .028) * smoothstep(.086, .097, z);
    base *= mix(vec3(1.0), vec3(.92, .991, .956), lip);
    float mouth = y - .6618 - .00055 * cos(231.0 * x);
    base *= 1.0 - .22 * band(mouth, .00012, .0010) * lip;
    float chin = (1.0 - smoothstep(.649, .698, y)) * smoothstep(.073, .087, z + x * .78) * (1.0 - lip);
    base *= 1.0 - chin * (.119 + .135 * grain + .079 * tone) * smoothstep(.024, .051, z) * smoothstep(.627, .636, y);
    float fold = x - .017 + .52 * (y - .691);
    base *= 1.0 - .069 * band(fold, .00001, .0032) * band(y - .68, .002, .017);
    float nostril = length(vec2(x - .009, 1.8 * (y - .685)));
    base *= 1.0 - .38 * band(nostril, 0.0, .006);
  }
  return base * mix(vec3(1.0), vec3(1.0, .936, .925), smoothstep(.071, .079, x) * (1.0 - smoothstep(.001, .016, z)));
}

vec3 bodyColor(vec3 n, vec3 view) {
  float nv = max(0.0, dot(n, view));
  vec3 key = normalize(vec3(-.59, .87, .68) + view * .33);
  float wrap = clamp((dot(n, key) + .23) / 1.23, 0.0, 1.0);
  float soft = wrap * wrap * (2.0 - wrap);
  float spec = max(0.0, dot(n, normalize(key + view)));
  float edge = pow(max(0.0, 1.0 - nv), 3.0);
  float sky = pow(max(0.0, dot(n, normalize(vec3(.85, .74, -.88)))), 3.0);
  float light = .464 + .186 * (.5 + .5 * n.y) + .373 * soft + .093 * nv;
  vec3 p = vDetail.xyz, base = vTint, shine;
  float grain = speckle(floor(p.xy * 2700.0) + floor(p.zy * 2400.0));
  if (vDetail.w < 1.5) {
    base = skinDetail(base, p, grain);
    shine = vec3(.049, .041, .039) * (pow(spec, 26.0) + .48 * pow(spec, 80.0));
  } else if (vDetail.w < 2.5) {
    float d = vDetail.w - 2.0;
    float trim = 1.0 - smoothstep(.010, .012, d);
    base *= 1.0 - .25 * trim + .15 * band(d - .014, 0.0, .00115);
    base *= 1.0 - .15 * band(d - .0108, 0.0, .0025);
    float wave = sin(145.0 * (p.y + .041 * sin(p.x * 12.0) + .05 * p.z) + sin(p.x * 52.0));
    float fold = (1.0 - smoothstep(0.0, .052, d)) + .55 * (1.0 - smoothstep(0.0, .24, p.y));
    base *= 1.0 + .054 * grain + .019 * wave * fold;
    // A raglan seam follows the original pattern as the sleeve turns.
    float raglan = abs(p.x) - .166 + .57 * (p.y - .39);
    float join = smoothstep(.35, .397, p.y) * smoothstep(.006, .022, d);
    float stitch = .094 * band(raglan - .004, .0004, .0028) - .19 * band(raglan, .0008, .0037);
    base *= 1.0 + join * (stitch - .06 * smoothstep(-.003, .001, raglan));
    if (p.y < .022) {
      // Longitudinal seams and a shallow fold drawn from the hip.
      float x = abs(p.x);
      float seam = band(p.z - .012, .0005, .0033) * smoothstep(.125, .148, x);
      float seat = band(p.x, .0008, .0027) * smoothstep(.067, .119, -p.z);
      float diagonal = p.y + .094 - .41 * x;
      float tension = smoothstep(.044, .096, p.z) * band(x - .08, .045, .087);
      base *= 1.0 - (1.0 - smoothstep(-.019, .022, p.y)) * (.184 * seam + .102 * seat) + tension *
          (.093 * band(diagonal - .002, .0002, .011) - .12 * band(diagonal + .006, .0, .01));
    }
    if (!gl_FrontFacing) base *= .53;
    shine = vec3(.025 * pow(spec, 11.0) + .044 * edge);
  } else if (vDetail.w < 3.5) {
    // The crown sweeps across the forehead. Taper finer, shorter
    // locks down the temples and nape towards the actual mesh edge.
    float side = smoothstep(.048, .085, abs(p.x));
    float top = smoothstep(.755, .862, p.y) * (1.0 - side * .8);
    float sweep = p.x - .48 * (p.y - .802) + .63 * p.z;
    vec2 crown = vec2(p.z + .46 * p.x - 3.8 * p.x * p.x - .86 * p.y, sweep);
    vec2 nape = vec2(p.x - sign(p.x) * (.19 * p.z + .12 * (p.y - .76)), p.y);
    vec2 temple = vec2(p.z - .31 * (p.y - .74) + 6.0 * (p.y - .76) * (p.y - .76), p.y);
    vec2 locks = mix(mix(lockTexture(nape), lockTexture(temple), side), lockTexture(crown), top);
    float tuft = locks.x, fine = locks.y;
    float roots = smoothstep(.002, .026, vDetail.w - 3.0 + .006 * tuft + .009 * fine);
    float streak = .28 * tuft + .29 * fine + .12 * grain;
    base = mix(vec3(.871, .625, .506), base * (.785 + streak), .13 + .87 * roots);
    shine = vec3(.086, .078, .068) * (.64 + .58 * fine + .34 * tuft) * pow(spec, 12.0) + vec3(.037) * edge;
  } else {
    vec2 v = vec2(p.x - sign(p.x) * .032, p.y - .73442);
    float r = length(v);
    float fibres = noise2d(vec2(atan(v.x, v.y) * 19.0, 310.0 * r));
    vec3 iris = vec3(.336, .219, .132) + vec3(.137, .131, .091) * fibres;
    iris *= 1.0 - .67 * smoothstep(.00465, .00596, r);
    base = mix(vec3(.038, .028, .025), iris, smoothstep(.0022, .00262, r));
    float corner = smoothstep(.008, .013, abs(v.x));
    vec3 white = vec3(.857, .818, .791) - corner * vec3(.079, .147, .137);
    base = mix(base, white, smoothstep(.00575, .00617, r));
    base *= 1.0 - .48 * smoothstep(-.001, .0046, v.y);
    float window = band(length(v - vec2(-.0021, .00176)), .00038, .00102);
    float tear = band(length(v - vec2(.0026, -.0029)), .00014, .00059);
    shine = vec3(.87 * window + .19 * tear + .38 * pow(spec, 105.0));
  }
  return (base * light + shine + vec3(.058, .067, .073) * (sky + edge * .62)) * occlusion(n);
}
`;
