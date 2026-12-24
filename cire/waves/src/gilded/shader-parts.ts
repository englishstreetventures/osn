/** What both waves' shaders draw their gold with. It reads the uniform `pal`, so it goes
 *  below that. `noiseIn` is value noise in the cell `i`, `w` of the way across it: each
 *  shader eases `w` its own way. */
export const GOLD_PARTS = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noiseIn(vec2 i, vec2 w){
  return mix(mix(hash(i), hash(i + vec2(1,0)), w.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), w.x), w.y); }
const float PI = 3.14159265;
vec3 toSrgb(vec3 c){ c = max(c, 0.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }
vec3 fromOklab(vec3 L){ vec3 lms = mat3(1., 1., 1., .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.2914855480) * L;
  lms = lms * lms * lms; return toSrgb(mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * lms); }
vec3 paletteAt(float f){ f = fract(f) * 5.; int i = int(floor(f)); float k = fract(f); k = k * k * (3. - 2. * k); return fromOklab(mix(pal[i], pal[(i + 1) % 5], k)); }
float bandProfile(float d, float lead, float tail){
  if (d > 0.) { float k = clamp(1. - d / lead, 0., 1.); return k * k * k * (k * (k * 6. - 15.) + 10.); }
  return pow(1. - clamp(-d / tail, 0., 1.), 2.3);
}`;
