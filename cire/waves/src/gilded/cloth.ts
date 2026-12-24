import { GOLD_PARTS } from "./shader-parts";

/** The gold of a wave from behind its source: a glow round the source's outline as it
 *  gathers, then one fold of cloth running out from there, lit from the upper left. */
export const CLOTH = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 res, src; uniform vec4 room, fold; uniform float halfLen, tight, hem, radius, time, band, reach;
uniform vec3 pal[5];${GOLD_PARTS}
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 w = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1,0)), w.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), w.x), w.y); }
// how far round the outline the nearest point of it lies, from its right end: 0 to a half, the same on both sides
float shareOf(vec2 raw, vec2 off){
  float past = halfLen - clamp(raw.x, -halfLen, halfLen);
  return (atan(abs(off.y), off.x) * radius + past) / (2. * (PI * radius + 2. * halfLen));
}
vec4 glow(float d, vec2 raw, vec2 off){
  float lead = .14 * reach * tight, tail = .28 * reach * tight;
  float a = min(bandProfile(d, lead, tail) * band * 1.05, .96);
  float share = shareOf(raw, off), at = .62 + time * .13 + d / reach * 1.4;
  vec3 c = mix(paletteAt(at - share), paletteAt(at + share), smoothstep(-.4 * radius, .4 * radius, raw.y));
  return vec4(c * 1.01, 1.) * a;
}
void main(){
  vec2 P = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  vec2 raw = P - src, off = raw - vec2(clamp(raw.x, -halfLen, halfLen), 0.);
  float l = length(off);
  vec2 n = off / max(l, 1.) * smoothstep(0., .16 * reach, l);
  vec4 c = vec4(0.);
  if (hem < 1.) {
    vec2 at = P / (.42 * reach), drift = vec2(time * .4, -time * .27);
    float bent = vnoise(at + drift) - .5 + .45 * (vnoise(at * 2.3 - drift) - .5);
    float x = (l - radius + 2. * bent * fold.w) / fold.x;
    x *= mix(.62, 1.3, smoothstep(-1.4, 1.4, x));
    float up = exp(-x * x), uneven = vnoise(at * 1.25 + drift.yx + 9.);
    float gold = fold.z * mix(.85, 1.15, uneven) * (up + (x < 0. ? mix(.6, .22, smoothstep(.1, .5, radius / reach)) * (1. - up) * exp(-.16 * x * x) : 0.));
    float lit = fold.y * 2.33 * x * up * mix(.3, 1.25, uneven) * (.9 * dot(n, vec2(-.57, -.82)) - .34);
    vec3 base = mix(mix(pal[0], pal[1], .35), pal[3], .3 * vnoise(at * 1.1 + time * .2));
    float turn = 1.25 * lit / (.8 + abs(lit));
    vec3 lab = mix(base, lit > 0. ? pal[4] : pal[2], abs(turn));
    float a = 1. - exp(-gold) * (1. - .3 * (1. - exp(-7. * lit * lit / (.16 + abs(lit)))));
    c = vec4(fromOklab(lab), 1.) * a;
  }
  if (hem > 0.) {
    vec4 edge = smoothstep(vec4(0.), room, vec4(P, res - P));
    c = mix(c, glow(l - radius, raw, off) * edge.x * edge.y * edge.z * edge.w, hem);
  }
  o = c + (hash(gl_FragCoord.xy) - .5) / 255. * smoothstep(0., .015, c.a);
}`;
