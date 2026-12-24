import { CLOTH } from "./cloth";
import { GOLD_PARTS } from "./shader-parts";
import { dustAt, dustCount, waveAt, type Stage, type WaveFrame } from "./wave";

/** The overlay's colours: five for the band (OKLab), and the dust's two (sRGB). */
export interface Colours {
  readonly palette: readonly number[];
  readonly gold: readonly [number, number, number];
  readonly hi: readonly [number, number, number];
  /** Luma of the ground under the bar, the view leaving and the view arriving. */
  readonly barLum: number;
  readonly lumA: number;
  readonly lumB: number;
}

/** What an overlay draws: the gold band of a wave from beside its source, or the fold
 *  of cloth of one from behind it. */
export type Gold = "band" | "cloth";

export interface Overlay {
  readonly canvas: HTMLCanvasElement;
  /** Whether its shaders built, waiting for them where they are still compiling. Ask
   *  before it is sized or drawn on. */
  isBuilt(): boolean;
  /** Sizes the drawing buffer to the stage. */
  resize(stage: Stage): void;
  draw(stage: Stage, w: WaveFrame, colours: Colours): void;
  clear(): void;
  /** Draws a few pixels and clears them, as the first use of a shader is slow. Where
   *  the browser compiles beside the page this is once that is done, and never after
   *  `isBuilt` has been asked. */
  warm(colours: Colours): void;
  dispose(): void;
}

const VERT = `#version 300 es
in vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;

const MAIN = `#version 300 es
precision highp float; out vec4 o;
uniform vec2 res, src; uniform float dpr, vTop, tilt, radius, swell, time, clearR, hairR, rimOn, band, reach, barLum, lumA, lumB;
uniform vec3 pal[5]; uniform vec3 deep, shine;${GOLD_PARTS}
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 w = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), w.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), w.x), w.y); }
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

const DOT_VERT = `#version 300 es
in vec4 a; uniform vec2 res; out float vA; out float vT;
void main(){ gl_Position = vec4(a.x / res.x * 2. - 1., 1. - a.y / res.y * 2., 0., 1.); gl_PointSize = a.w; vA = a.z; vT = fract(float(gl_VertexID) * .618034); }`;

const DOT_FRAG = `#version 300 es
precision highp float; in float vA; in float vT; out vec4 o; uniform vec3 hi, gold;
void main(){ vec2 c = gl_PointCoord * 2. - 1.; float m = smoothstep(1., .2, dot(c, c)); vec3 col = mix(gold, hi, vT * .6 + .4);
  float a = m * vA; o = vec4(col * a, a); }`;

const DEEP = [0.5, 0.36, 0.15] as const;
const SHINE = [1, 0.96, 0.84] as const;

const SPECK: Stage = { W: 16, H: 16, vTop: 0, dpr: 1, src: [8, 8], tilt: 0 };
const WARMING = {
  band: SPECK,
  cloth: { ...SPECK, pill: { x: 8, y: 8, half: 2, round: 2 } },
} satisfies Record<Gold, Stage>;
const COMPILING_MS = 16;

function roomRound({ pill, W, H }: Stage): [number, number, number, number] {
  if (!pill) return [1, 1, 1, 1];
  const { x, y, half, round } = pill;
  const gaps = [x - half - round, y - round, W - x - half - round, H - y - round];
  return gaps.map((gap) => Math.max(gap * 0.7, 1)) as [number, number, number, number];
}

interface Program {
  readonly p: WebGLProgram;
  isBuilt(): boolean;
  u(name: string): WebGLUniformLocation | null;
}

function build(gl: WebGL2RenderingContext, vs: string, fs: string): Program {
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) throw new Error("no shader");
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const p = gl.createProgram();
  if (!p) throw new Error("no program");
  const shaders = [shader(gl.VERTEX_SHADER, vs), shader(gl.FRAGMENT_SHADER, fs)];
  for (const s of shaders) gl.attachShader(p, s);
  gl.bindAttribLocation(p, 0, "a");
  gl.linkProgram(p);
  const cache = new Map<string, WebGLUniformLocation | null>();
  return {
    p,
    isBuilt: () =>
      shaders.every((s) => gl.getShaderParameter(s, gl.COMPILE_STATUS)) &&
      !!gl.getProgramParameter(p, gl.LINK_STATUS),
    u: (name) => {
      if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
      return cache.get(name) ?? null;
    },
  };
}

/**
 * The overlay for a wave of `kind` on `canvas`, or `null` where the browser gives no
 * WebGL 2 context. Its shaders are only sent to be compiled: ask `isBuilt`.
 */
export function createOverlay(canvas: HTMLCanvasElement, kind: Gold): Overlay | null {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: kind === "band",
    depth: false,
    stencil: false,
  });
  if (!gl) return null;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  let gold: Program;
  let dots: Program;
  try {
    gold = build(gl, VERT, kind === "band" ? MAIN : CLOTH);
    dots = build(gl, DOT_VERT, DOT_FRAG);
  } catch {
    release();
    return null;
  }
  const beside = gl.getExtension("KHR_parallel_shader_compile");
  const areCompiled = () =>
    !beside ||
    [gold, dots].every(({ p }) => gl.getProgramParameter(p, beside.COMPLETION_STATUS_KHR));
  let built: boolean | null = null;
  let warming: ReturnType<typeof setTimeout> | undefined;

  const quad = gl.createVertexArray();
  gl.bindVertexArray(quad);
  const quadBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const dustData = new Float32Array(dustCount(WARMING[kind]) * 4);
  const dust = gl.createVertexArray();
  gl.bindVertexArray(dust);
  const dustBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
  gl.bufferData(gl.ARRAY_BUFFER, dustData.byteLength, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const clear = () => {
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const drawBand = (stage: Stage, w: WaveFrame, colours: Colours) => {
    gl.useProgram(gold.p);
    gl.uniform2f(gold.u("res"), stage.W, stage.H);
    gl.uniform2f(gold.u("src"), stage.src[0], stage.src[1]);
    gl.uniform1f(gold.u("dpr"), stage.dpr);
    gl.uniform1f(gold.u("vTop"), stage.vTop);
    gl.uniform1f(gold.u("tilt"), stage.tilt);
    gl.uniform1f(gold.u("radius"), w.radius);
    gl.uniform1f(gold.u("swell"), w.swell);
    gl.uniform1f(gold.u("clearR"), w.clearR);
    gl.uniform1f(gold.u("hairR"), w.hairR);
    gl.uniform1f(gold.u("rimOn"), w.rimOn);
    gl.uniform1f(gold.u("band"), w.band);
    gl.uniform1f(gold.u("time"), w.t);
    gl.uniform1f(gold.u("reach"), w.reach);
    gl.uniform1f(gold.u("barLum"), colours.barLum);
    gl.uniform1f(gold.u("lumA"), colours.lumA);
    gl.uniform1f(gold.u("lumB"), colours.lumB);
    gl.uniform3fv(gold.u("deep"), DEEP);
    gl.uniform3fv(gold.u("shine"), SHINE);
    gl.uniform3fv(gold.u("pal"), colours.palette);
  };
  const drawCloth = (stage: Stage, w: WaveFrame, colours: Colours) => {
    const fold = w.fold ?? { breadth: 1, height: 0, gold: 0, stray: 0 };
    gl.useProgram(gold.p);
    gl.uniform2f(gold.u("res"), stage.W, stage.H);
    gl.uniform2f(gold.u("src"), w.x, w.y);
    gl.uniform4fv(gold.u("room"), roomRound(stage));
    gl.uniform4f(gold.u("fold"), fold.breadth, fold.height, fold.gold, fold.stray);
    gl.uniform1f(gold.u("halfLen"), w.half);
    gl.uniform1f(gold.u("tight"), w.tight);
    gl.uniform1f(gold.u("hem"), w.hem);
    gl.uniform1f(gold.u("radius"), w.radius);
    gl.uniform1f(gold.u("time"), w.t);
    gl.uniform1f(gold.u("band"), w.band);
    gl.uniform1f(gold.u("reach"), w.reach);
    gl.uniform3fv(gold.u("pal"), colours.palette);
  };
  const drawGold = kind === "band" ? drawBand : drawCloth;

  const isBuilt = () => {
    clearTimeout(warming);
    built ??= gold.isBuilt() && dots.isBuilt();
    return built;
  };

  const overlay: Overlay = {
    canvas,
    isBuilt,
    resize(stage) {
      if (canvas.width !== stage.W || canvas.height !== stage.H) {
        canvas.width = stage.W;
        canvas.height = stage.H;
      }
      gl.viewport(0, 0, stage.W, stage.H);
    },
    warm(colours) {
      if (!areCompiled()) {
        warming = setTimeout(() => overlay.warm(colours), COMPILING_MS);
        return;
      }
      if (!isBuilt()) return;
      const stage = WARMING[kind];
      overlay.resize(stage);
      overlay.draw(stage, waveAt(stage, 0.3), colours);
      overlay.clear();
      gl.flush();
    },
    draw(stage, w, colours) {
      if (gl.isContextLost()) return;
      clear();
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      drawGold(stage, w, colours);
      gl.bindVertexArray(quad);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.useProgram(dots.p);
      gl.uniform2f(dots.u("res"), stage.W, stage.H);
      gl.uniform3fv(dots.u("hi"), colours.hi);
      gl.uniform3fv(dots.u("gold"), colours.gold);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(dust);
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, dustAt(stage, w, dustData));
      gl.drawArrays(gl.POINTS, 0, dustCount(stage));
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    },
    clear() {
      if (!gl.isContextLost()) clear();
    },
    dispose() {
      clearTimeout(warming);
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(dustBuf);
      gl.deleteVertexArray(quad);
      gl.deleteVertexArray(dust);
      gl.deleteProgram(gold.p);
      gl.deleteProgram(dots.p);
      release();
    },
  };
  return overlay;
}
