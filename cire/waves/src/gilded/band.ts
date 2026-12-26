import type { Gold } from "./overlay";
import { GOLD_PARTS } from "./shader-parts";

const SHADER = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 res, src; uniform float dpr, vTop, tilt, radius, swell, time, clearR, hairR, rimOn, band, reach, barLum, lumA, lumB;
uniform vec3 pal[5]; uniform vec3 deep, shine;${GOLD_PARTS}
float vnoise(vec2 p){ vec2 f = fract(p); return noiseIn(floor(p), f * f * (3. - 2. * f)); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p *= 2.03; a *= .5; } return s; }
void main(){
  vec2 P = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y);
  float R = reach;
  vec2 raw = P - src; float r = max(length(raw), 1.); vec2 n = raw / r;
  float cs = cos(tilt), sn = sin(tilt); vec2 q = vec2(cs * raw.x + sn * raw.y, -sn * raw.x + cs * raw.y);
  float ang = atan(q.y, q.x);
  float bend = .62 * sin(2. * ang + time * 1.1) + .38 * sin(3. * ang - time * 1.5 + 1.7);
  // a circle, the shape the transition's mask follows
  float l = length(raw);
  float d = (l - radius) + swell * bend;
  vec3 C = vec3(0.); float Al = 0.;
  bool onPage = P.y >= vTop;
  // the hand-over's edge, roughened like ink taking to paper: which ground the rim sits on
  float m = smoothstep(.05 * R, -.035 * R, d + (fbm(P / (.1 * R) + vec2(time * .25, 0.)) - .5) * .06 * R);

  // the gold band rides the front, lit as metal from its own slope
  float lead = .14 * R, tail = .28 * R;
  float bandA = min(bandProfile(d, lead, tail) * band * 1.05, .96);
  float slope = (bandProfile(d + dpr, lead, tail) - bandProfile(d - dpr, lead, tail)) / (2. * dpr) * band;
  vec3 L = normalize(vec3(-.45, -.65, .62));
  vec3 nn = normalize(vec3(-n * slope * .06 * R, 1.));
  float lit = dot(nn, L);
  vec3 bc = paletteAt(.62 + ang / (2. * PI) + time * .13 + d / R * 1.4);
  bc = bc * (.78 + .38 * lit) + shine * pow(max(lit, 0.), 22.) * .55;
  C = bc * bandA + C * (1. - bandA); Al = bandA + Al * (1. - bandA);
  // a fine crest of light exactly on the front
  float crest = exp(-pow(d / (3. * dpr), 2.)) * .5 * band;
  C = shine * crest + C * (1. - crest); Al = crest + Al * (1. - crest);

  // the colour stays on the frame's edges, unevenly, until a later front clears it
  vec2 hs = res * .5, pc = P - hs; float rr = 17. * dpr; vec2 qd = abs(pc) - (hs - rr);
  float inset = -(length(max(qd, 0.)) + min(max(qd.x, qd.y), 0.) - rr);
  float per = atan(pc.y, pc.x);
  float thick = .014 * R * (.45 + 1.1 * fbm(vec2(cos(per), sin(per)) * 1.3 + vec2(time * .22, 3.7)));
  float reached = 1. - smoothstep(-lead * .7, lead * .5, d);
  float soft = .24 * R;
  float shimmer = .5 + .5 * sin(time * 3.4 - per * 4.);
  float rimA = (1. - smoothstep(0., thick, inset)) * reached * smoothstep(-soft, soft, l - clearR) * rimOn * (.7 + .3 * shimmer) * .85;
  // on a light ground the rim turns to antique gold, or it vanishes into the paper
  float lum = onPage ? mix(lumA, lumB, m) : barLum;
  float onLight = smoothstep(.55, .8, lum);
  vec3 rc = mix(paletteAt(per / (2. * PI) + time * .13 + .3), deep, onLight * .75);
  C = rc * rimA + C * (1. - rimA); Al = rimA + Al * (1. - rimA);
  float hair = (1. - smoothstep(.75 * dpr, 1.5 * dpr, abs(inset - dpr))) * reached * smoothstep(-soft, soft, l - hairR) * rimOn * .9;
  vec3 hc = mix(mix(rc, vec3(1.), .55), deep, onLight * .8);
  C = hc * hair + C * (1. - hair); Al = hair + Al * (1. - hair);
  C += (hash(gl_FragCoord.xy) - .5) / 255. * Al;
  o = vec4(C, Al);
}`;

const DEEP = [0.5, 0.36, 0.15] as const;
const SHINE = [1, 0.96, 0.84] as const;

/** The gold band of a wave from beside its source. */
export const BAND: Gold = {
  shader: SHADER,
  hasEdges: true,
  speck: { W: 16, H: 16, vTop: 0, dpr: 1, src: [8, 8], tilt: 0 },
  tell(gl, u, stage, w, colours) {
    gl.uniform2f(u("res"), stage.W, stage.H);
    gl.uniform2f(u("src"), stage.src[0], stage.src[1]);
    gl.uniform1f(u("dpr"), stage.dpr);
    gl.uniform1f(u("vTop"), stage.vTop);
    gl.uniform1f(u("tilt"), stage.tilt);
    gl.uniform1f(u("radius"), w.radius);
    gl.uniform1f(u("swell"), w.swell);
    gl.uniform1f(u("clearR"), w.clearR);
    gl.uniform1f(u("hairR"), w.hairR);
    gl.uniform1f(u("rimOn"), w.rimOn);
    gl.uniform1f(u("band"), w.band);
    gl.uniform1f(u("time"), w.t);
    gl.uniform1f(u("reach"), w.reach);
    gl.uniform1f(u("barLum"), colours.barLum);
    gl.uniform1f(u("lumA"), colours.lumA);
    gl.uniform1f(u("lumB"), colours.lumB);
    gl.uniform3fv(u("deep"), DEEP);
    gl.uniform3fv(u("shine"), SHINE);
    gl.uniform3fv(u("pal"), colours.palette);
  },
};
