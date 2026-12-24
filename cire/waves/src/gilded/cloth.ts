/** The most folds a wave draws at once. */
export const MOST_FOLDS = 3;

/** The gold of a wave from behind its source: a glow round the source's outline as it
 *  gathers, then folds of cloth running out from there, lit from the upper left. */
export const CLOTH = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 res, src; uniform vec4 room, folds[${MOST_FOLDS}]; uniform float halfLen, tight, hem, radius, stray, sheet, time, band, reach;
uniform vec3 pal[5];
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 w = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1,0)), w.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), w.x), w.y); }
const float PI = 3.14159265;
vec3 toSrgb(vec3 c){ c = max(c, 0.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 fromOklab(vec3 L){ vec3 lms = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * L;
  lms = lms * lms * lms; return toSrgb(mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * lms); }
vec3 paletteAt(float f){ f = fract(f) * 5.; int i = int(floor(f)); float k = fract(f); k = k * k * (3. - 2. * k); return fromOklab(mix(pal[i], pal[(i + 1) % 5], k)); }
float bandProfile(float d, float lead, float tail){
  if (d > 0.) { float k = clamp(1. - d / lead, 0., 1.); return k * k * k * (k * (k * 6. - 15.) + 10.); }
  return pow(1. - clamp(-d / tail, 0., 1.), 2.3);
}
vec4 glow(float d, vec2 raw){
  float lead = .14 * reach * tight, tail = .28 * reach * tight;
  float a = min(bandProfile(d, lead, tail) * band * 1.05, .96);
  vec3 c = paletteAt(.62 + atan(raw.y, raw.x) / (2. * PI) + time * .13 + d / reach * 1.4);
  return vec4(c * 1.01, 1.) * a;
}
void main(){
  vec2 P = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  vec2 raw = P - src, off = raw - vec2(clamp(raw.x, -halfLen, halfLen), 0.);
  float l = length(off);
  vec2 n = off / max(l, 1.) * smoothstep(0., .16 * reach, l);
  vec4 c = vec4(0.);
  if (hem < 1.) {
    float gold = 0., slope = 0.;
    vec2 at = P / (.42 * reach);
    for (int i = 0; i < ${MOST_FOLDS}; i++) {
      vec4 fold = folds[i];
      if (fold.z <= 0.) continue;
      float k = float(i);
      vec2 drift = vec2(time * .5 + 5.3 * k, 2.1 * k - time * .34);
      float bent = vnoise(at + drift) - .5 + .45 * (vnoise(at * 2.3 - drift) - .5);
      float x = (l - fold.x + 2. * bent * stray) / fold.y;
      x *= mix(.72, 1.3, smoothstep(-1.4, 1.4, x));
      float up = exp(-x * x) * mix(.2, 1.3, vnoise(at * 1.25 + drift.yx + 9.));
      if (i == 0 && x < 0.) gold += sheet * .62 * (1. - exp(-x * x)) * exp(-.035 * x * x);
      gold += fold.w * up;
      slope += fold.z * 2.33 * x * up;
    }
    float lit = slope * (.9 * dot(n, vec2(-.57, -.82)) - .34);
    vec3 base = mix(mix(pal[0], pal[1], .35), pal[3], .3 * vnoise(at * 1.1 + time * .3));
    float turn = 1.25 * lit / (.8 + abs(lit));
    vec3 lab = mix(base, lit > 0. ? pal[4] : pal[2], abs(turn));
    float a = 1. - exp(-gold) * (1. - .3 * (1. - exp(-7. * lit * lit / (.16 + abs(lit)))));
    c = vec4(fromOklab(lab), 1.) * a;
  }
  if (hem > 0.) {
    vec4 edge = smoothstep(vec4(0.), room, vec4(P, res - P));
    c = mix(c, glow(l - radius, raw) * edge.x * edge.y * edge.z * edge.w, hem);
  }
  o = c + (hash(gl_FragCoord.xy) - .5) / 255. * smoothstep(0., .015, c.a);
}`;
