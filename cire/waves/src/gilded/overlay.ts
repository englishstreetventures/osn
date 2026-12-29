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

/** One kind of gold, and how an overlay draws it. */
export interface Gold {
  /** Its fragment shader. */
  readonly shader: string;
  /** Whether it draws an edge that wants smoothing. */
  readonly hasEdges: boolean;
  /** A stage of a few pixels, to draw it on before it is wanted. */
  readonly speck: Stage;
  /** Gives the shader, by the places `u` finds, what it draws a frame from. */
  tell(
    gl: WebGL2RenderingContext,
    u: (name: string) => WebGLUniformLocation | null,
    stage: Stage,
    w: WaveFrame,
    colours: Colours,
  ): void;
}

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

const DOT_VERT = `#version 300 es
in vec4 a; uniform vec2 res; out float vA; out float vT;
void main(){ gl_Position = vec4(a.x / res.x * 2. - 1., 1. - a.y / res.y * 2., 0., 1.); gl_PointSize = a.w; vA = a.z; vT = fract(float(gl_VertexID) * .618034); }`;

const DOT_FRAG = `#version 300 es
precision highp float; in float vA; in float vT; out vec4 o; uniform vec3 hi, gold;
void main(){ vec2 c = gl_PointCoord * 2. - 1.; float m = smoothstep(1., .2, dot(c, c)); vec3 col = mix(gold, hi, vT * .6 + .4);
  float a = m * vA; o = vec4(col * a, a); }`;

const COMPILING_MS = 16;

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
    antialias: kind.hasEdges,
    depth: false,
    stencil: false,
  });
  if (!gl) return null;
  const release = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  let gold: Program;
  let dots: Program;
  try {
    gold = build(gl, VERT, kind.shader);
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

  const dustData = new Float32Array(dustCount(kind.speck) * 4);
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
      const stage = kind.speck;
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
      gl.useProgram(gold.p);
      kind.tell(gl, gold.u, stage, w, colours);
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
