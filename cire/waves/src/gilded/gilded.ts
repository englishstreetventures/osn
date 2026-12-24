import "./gilded.css";
import { exposeHooks } from "../hooks";
import { readColours } from "./colours";
import { createOverlay, type Colours, type Gold, type Overlay } from "./overlay";
import { durationOf, handoverAt, maskAt, waveAt, type Stage } from "./wave";

export type { Stage } from "./wave";

export interface GildedOptions {
  /** Whether the frame shows. Changing it runs the wave: out from the source
   *  to reveal the frame, and out from it again to give the page back. */
  revealed: boolean;
  /** The control the wave leaves from, read as a wave starts. A press on it
   *  leans the wave toward the side pressed; a key press goes straight. */
  source?: Element | null;
  /** Where the source was pressed, as a `clientX`, or null for a key press: for a
   *  wave that may start long after it. Left out, the wave leans to a press it saw
   *  itself within the two seconds before. */
  pressedX?: number | null;
  /** The wave leaves from behind its source, which must be a pill inside the frame:
   *  the gold gathers all the way round the source's outline, with the source whole
   *  above it, and the front grows from that outline. Only as the frame leaves. */
  fromBehind?: boolean;
  /** "system" (default) follows the reader's reduced-motion setting and fades instead. */
  reducedMotion?: "system" | "always" | "never";
  /** Called in the turn the frame shows or hides, by wave or by fade, and never
   *  for its first placement. A wave swaps as it starts, under the page's still
   *  picture, well before `onHandover`; a fade shows the frame as it begins and
   *  hides it as it ends. */
  onSwap?: (revealed: boolean) => void;
  /** Called when the new side has taken over and is live: the frame, or the
   *  page. The gold may still be fading on the edges. */
  onHandover?: (revealed: boolean) => void;
  /** Called when the wave, or the fade standing in for it, has ended. */
  onFinish?: (revealed: boolean) => void;
}

export interface GildedDebug {
  /** Progress of the wave running, 0–1. */
  readonly progress: number;
  /** What is running: the wave, the fade standing in for it, or nothing. */
  readonly mode: "wave" | "fade" | null;
  /** The wave running draws its gold. */
  readonly overlay: boolean;
  /** Where the wave running lies, in the overlay's device pixels. */
  readonly stage: Stage | null;
}

const ROOT_CLASS = "cire-gilded";
const FRAME_NAME = "cire-gilded-frame";
const FX_NAME = "cire-gilded-fx";
const SOURCE_NAME = "cire-gilded-source";
const MASK = "--cire-gilded-mask";
const FACE = "--cire-gilded-face";
const DUR = "--cire-gilded-dur";
const CLEAR = "linear-gradient(transparent, transparent)";
const WHOLE = "linear-gradient(#000, #000)";
const HELD_FOR = "600s";
const DEADLINE_SLACK_MS = 2500;
const PRESS_WINDOW_MS = 2000;
const FADE_FALLBACK_MS = 200;
const ABOVE_SOURCE_PX = 8;

interface Run {
  readonly to: boolean;
  readonly stage: Stage;
  readonly colours: Colours;
  readonly overlay: Overlay | null;
  readonly offset: { readonly x: number; readonly y: number };
  readonly width: number;
  readonly above: HTMLElement | null;
  vt: ViewTransition | null;
  ready: Promise<boolean>;
  p: number;
  t0: number;
  raf: number;
  deadline: number;
  held: boolean;
  handed: boolean;
  ended: boolean;
}

interface Fade {
  readonly to: boolean;
  readonly animation: Animation | null;
  settled: boolean;
}

let heldAt: number | null = null;
const live = new Set<GildedWave>();

/** Holds the Gilded wave, the one running or the next, at `p` (0–1) of its
 *  run; resolves once that frame is drawn. A development and test hook. */
export function holdGilded(p: number): Promise<void> {
  heldAt = Math.min(Math.max(p, 0), 1);
  const at = heldAt;
  return Promise.all([...live].map((wave) => wave.hold(at))).then(() => undefined);
}

/** Lets a held wave go: it ends where it was going, at once. */
export function releaseGilded(): void {
  heldAt = null;
  for (const wave of live) wave.release();
}

exposeHooks({ holdGilded, releaseGilded });

const ROUND = "radial-gradient(circle at";

function holeMask(
  cut: { x: number; y: number; half: number; a: number; b: number },
  width: number,
) {
  const { x, y, half, a, b } = cut;
  const ends = `transparent ${a.toFixed(1)}px, #000 ${b.toFixed(1)}px`;
  if (half < 0.5) return `${ROUND} ${x.toFixed(1)}px ${y.toFixed(1)}px, ${ends})`;
  const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  const [from, to] = [snap(x - half), snap(x + half)];
  const at = (v: number) => `${(y + v).toFixed(1)}px`;
  const strip = `#000 ${at(-b)}, transparent ${at(-a)}, transparent ${at(a)}, #000 ${at(b)}`;
  return [
    `${ROUND} ${from}px ${at(0)}, ${ends}) 0 0 / ${from}px 100% no-repeat`,
    `linear-gradient(${strip}) ${from}px 0 / ${to - from}px 100% no-repeat`,
    `${ROUND} 0px ${at(0)}, ${ends}) ${to}px 0 / ${width - to}px 100% no-repeat`,
  ].join(", ");
}

interface FadeTiming {
  readonly ms: number;
  readonly easing: string;
}

function fadeTiming(): FadeTiming {
  const probe = document.createElement("span");
  probe.style.cssText =
    "position:absolute;visibility:hidden;transition-delay:var(--dur-slow);transition-timing-function:var(--ease-out)";
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const delay = style.transitionDelay;
  const easing = style.transitionTimingFunction;
  probe.remove();
  const n = Number.parseFloat(delay);
  const ms = delay.endsWith("ms") ? n : n * 1000;
  return { ms: ms > 0 ? ms : FADE_FALLBACK_MS, easing: easing || "ease-out" };
}

export class GildedWave {
  readonly frame: HTMLElement;
  private opts: GildedOptions = { revealed: false };
  private first = true;
  private destroyed = false;
  private run: Run | null = null;
  private fade: Fade | null = null;
  private overlays = new Map<Gold, Overlay | null>();
  private press: { x: number; t: number } | null = null;
  private abort = new AbortController();

  constructor(frame: HTMLElement) {
    this.frame = frame;
    live.add(this);
    document.addEventListener(
      "pointerdown",
      (e) => {
        const source = this.opts.source;
        if (source && e.target instanceof Node && source.contains(e.target)) {
          this.press = { x: e.clientX, t: performance.now() };
        }
      },
      { capture: true, passive: true, signal: this.abort.signal },
    );
  }

  /** The options as they now stand. The first call places the frame with no
   *  wave; a later one that changes `revealed` runs it. */
  update(next: GildedOptions): void {
    if (this.destroyed) return;
    const prev = this.opts;
    this.opts = next;
    if (this.first) {
      this.first = false;
      this.frame.hidden = !next.revealed;
      return;
    }
    if (next.revealed !== prev.revealed) this.go(next.revealed);
  }

  /** Makes the overlay and draws it once, unseen, so that the next wave starts on
   *  time. Call it while the page is idle, some time before that wave, and with the
   *  `fromBehind` that wave will have: each kind draws its gold with a shader of its
   *  own. */
  prepare(next: Pick<GildedOptions, "fromBehind"> = {}): void {
    const kind = next.fromBehind ? "cloth" : "band";
    if (this.destroyed || this.overlays.has(kind) || !this.waves()) return;
    this.makeOverlay(kind)?.warm(readColours(this.frame, true));
  }

  get debug(): GildedDebug {
    const run = this.run;
    return {
      progress: run?.p ?? 0,
      mode: run ? "wave" : this.fade && !this.fade.settled ? "fade" : null,
      overlay: !!run?.overlay,
      stage: run?.stage ?? null,
    };
  }

  /** Holds the wave running at `p`, or does nothing when none is; the next
   *  wave starts held at `heldAt` by itself. */
  async hold(p: number): Promise<void> {
    const run = this.run;
    if (!run || run.ended) return;
    if (!run.held) {
      run.held = true;
      cancelAnimationFrame(run.raf);
      clearTimeout(run.deadline);
      if (!run.handed) document.documentElement.style.setProperty(DUR, HELD_FOR);
    }
    if (await run.ready) this.frameAt(run, p);
  }

  /** Ends a held wave where it was going. */
  release(): void {
    if (this.run?.held) this.end(this.run);
  }

  /** Ends any wave at once, with no callback, and lets its canvases go. */
  destroy(): void {
    if (this.destroyed) return;
    if (this.run) this.end(this.run, false);
    if (this.fade) this.settle(this.fade, false);
    this.destroyed = true;
    live.delete(this);
    this.abort.abort();
    for (const overlay of this.overlays.values()) {
      overlay?.dispose();
      overlay?.canvas.remove();
    }
    this.overlays.clear();
  }

  private show(on: boolean, notify = true) {
    if (this.frame.hidden !== on) return;
    this.frame.hidden = !on;
    if (notify) this.opts.onSwap?.(on);
  }

  private motionless(): boolean {
    const r = this.opts.reducedMotion ?? "system";
    if (r !== "system") return r === "always";
    return (
      typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  private waves(): boolean {
    return !this.motionless() && typeof document.startViewTransition === "function";
  }

  private go(to: boolean) {
    if (this.run) this.end(this.run);
    if (this.fade) this.settle(this.fade);
    if (this.frame.hidden !== to) return;
    if (this.waves()) this.wave(to);
    else this.fadeTo(to);
  }

  private fadeTo(to: boolean) {
    const { ms, easing } = fadeTiming();
    this.show(true);
    const animation =
      typeof this.frame.animate === "function"
        ? this.frame.animate([{ opacity: to ? 0 : 1 }, { opacity: to ? 1 : 0 }], {
            duration: ms,
            easing,
          })
        : null;
    const fade: Fade = { to, animation, settled: false };
    this.fade = fade;
    if (!animation) {
      this.settle(fade);
      return;
    }
    animation.addEventListener("finish", () => this.settle(fade), { once: true });
  }

  private settle(fade: Fade, notify = true) {
    if (fade.settled) return;
    fade.settled = true;
    fade.animation?.cancel();
    this.show(fade.to, notify);
    if (this.fade === fade) this.fade = null;
    if (!notify) return;
    this.opts.onHandover?.(fade.to);
    this.opts.onFinish?.(fade.to);
  }

  private measure(to: boolean) {
    const frame = this.frame;
    const hidden = frame.hidden;
    if (hidden) {
      frame.style.visibility = "hidden";
      frame.hidden = false;
    }
    const box = frame.getBoundingClientRect();
    if (hidden) {
      frame.hidden = true;
      frame.style.visibility = "";
    }
    const source = this.opts.source;
    const from = source?.isConnected ? source.getBoundingClientRect() : null;
    const at =
      from && from.width > 0 && from.height > 0
        ? from
        : { left: box.left + box.width / 2, top: box.top, width: 0, height: 0 };
    const seen =
      this.press && performance.now() - this.press.t < PRESS_WINDOW_MS ? this.press.x : null;
    this.press = null;
    const { pressedX = seen } = this.opts;
    const lean =
      pressedX !== null && at.width > 0
        ? Math.max(-1, Math.min(1, (pressedX - (at.left + at.width / 2)) / (at.width / 2)))
        : 0;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const top = Math.max(0, Math.min(box.top, at.top - ABOVE_SOURCE_PX));
    const area = { left: box.left, top, width: box.width, height: Math.max(box.bottom - top, 1) };
    const stage: Stage = {
      W: Math.max(1, Math.round(area.width * dpr)),
      H: Math.max(1, Math.round(area.height * dpr)),
      vTop: (box.top - top) * dpr,
      dpr,
      src: [
        (at.left + at.width / 2 - area.left + lean * at.width * 0.3) * dpr,
        (at.top + at.height / 2 - top) * dpr,
      ],
      tilt: lean * 0.91 * 0.45,
    };
    const canBeAbove = this.opts.fromBehind && !to && at === from;
    const above =
      canBeAbove && source instanceof HTMLElement && frame.contains(source) ? source : null;
    const pill = above && {
      x: (at.left + at.width / 2 - area.left) * dpr,
      y: (at.top + at.height / 2 - top) * dpr,
      half: (Math.max(at.width - at.height, 0) / 2) * dpr,
      round: (Math.min(at.width, at.height) / 2) * dpr,
    };
    return {
      area,
      above,
      stage: pill ? { ...stage, pill } : stage,
      offset: { x: area.left - box.left, y: area.top - box.top },
    };
  }

  private makeOverlay(kind: Gold): Overlay | null {
    const canvas = document.createElement("canvas");
    canvas.setAttribute("data-gilded-fx", "");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText = "position:fixed;pointer-events:none;display:none";
    const overlay = createOverlay(canvas, kind);
    this.overlays.set(kind, overlay);
    if (!overlay) return null;
    canvas.addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        if (this.overlays.get(kind) !== overlay) return;
        this.overlays.delete(kind);
        canvas.remove();
      },
      { signal: this.abort.signal },
    );
    document.body.append(canvas);
    return overlay;
  }

  private overlayFor(kind: Gold): Overlay | null {
    const overlay = this.overlays.has(kind) ? this.overlays.get(kind)! : this.makeOverlay(kind);
    if (!overlay || overlay.isBuilt()) return overlay;
    this.overlays.set(kind, null);
    overlay.dispose();
    overlay.canvas.remove();
    return null;
  }

  private wave(to: boolean) {
    const { area, above, stage, offset } = this.measure(to);
    const overlay = this.overlayFor(stage.pill ? "cloth" : "band");
    if (overlay) {
      const z = Number.parseInt(getComputedStyle(this.frame).zIndex, 10);
      Object.assign(overlay.canvas.style, {
        left: `${area.left}px`,
        top: `${area.top}px`,
        width: `${area.width}px`,
        height: `${area.height}px`,
        zIndex: String(Number.isFinite(z) ? z + 1 : 1),
        display: "block",
      });
      overlay.resize(stage);
      overlay.clear();
    }
    try {
      this.launch(to, { area, above, stage, offset, overlay });
    } catch (err) {
      this.run = null;
      this.clearMarks({ above, overlay });
      if (overlay) overlay.canvas.style.display = "none";
      throw err;
    }
  }

  private launch(
    to: boolean,
    laid: ReturnType<GildedWave["measure"]> & { readonly overlay: Overlay | null },
  ) {
    const { area, above, stage, offset, overlay } = laid;
    const root = document.documentElement;
    const held = heldAt;
    root.classList.add(ROOT_CLASS);
    root.style.setProperty(
      DUR,
      held !== null
        ? HELD_FOR
        : `${Math.max(150, Math.round(durationOf(stage) * 1000 * handoverAt(stage)))}ms`,
    );
    root.style.setProperty(MASK, to ? CLEAR : WHOLE);
    this.frame.style.viewTransitionName = FRAME_NAME;
    if (above) {
      above.style.viewTransitionName = SOURCE_NAME;
      root.style.setProperty(FACE, "1");
    }
    if (overlay) overlay.canvas.style.viewTransitionName = FX_NAME;

    const run: Run = {
      to,
      stage,
      colours: readColours(this.frame, to),
      overlay,
      offset,
      width: area.width,
      above,
      vt: null,
      ready: Promise.resolve(false),
      p: 0,
      t0: -1,
      raf: 0,
      deadline: 0,
      held: held !== null,
      handed: false,
      ended: false,
    };
    this.run = run;
    const vt = document.startViewTransition(() => {
      if (!run.ended) this.show(to);
    });
    run.vt = vt;
    run.ready = vt.ready.then(
      () => !run.ended,
      () => false,
    );
    const handOver = () => this.handOver(run);
    vt.finished.then(handOver, handOver);
    void run.ready.then((running) => this.start(run, running));
  }

  private start(run: Run, running: boolean) {
    if (!running) {
      this.end(run);
      return;
    }
    if (run.held) {
      this.frameAt(run, heldAt ?? 0);
      return;
    }
    run.deadline = window.setTimeout(
      () => this.end(run),
      durationOf(run.stage) * 1000 + DEADLINE_SLACK_MS,
    );
    run.raf = requestAnimationFrame((ts) => this.tick(run, ts));
  }

  private tick(run: Run, ts: number) {
    if (run.ended || run.held) return;
    if (run.t0 < 0) run.t0 = ts;
    const p = (ts - run.t0) / (durationOf(run.stage) * 1000);
    if (p >= 1) {
      this.end(run);
      return;
    }
    this.frameAt(run, p);
    run.raf = requestAnimationFrame((next) => this.tick(run, next));
  }

  private frameAt(run: Run, p: number) {
    if (run.ended) return;
    run.p = p;
    const now = waveAt(run.stage, p);
    if (!run.handed) {
      const m = maskAt(run.stage, p);
      const k = 1 / run.stage.dpr;
      const x = m.x * k + run.offset.x;
      const y = m.y * k + run.offset.y;
      const a = Math.max(0, (m.r - m.inner) * k);
      const b = Math.max(a + 1, (m.r + m.outer) * k);
      const mask = run.to
        ? `${ROUND} ${x.toFixed(1)}px ${y.toFixed(1)}px, #000 ${a.toFixed(1)}px, transparent ${b.toFixed(1)}px)`
        : holeMask({ x, y, half: m.half * k, a, b }, run.width);
      // WARNING: set these on <html> only: view-transition pseudo-elements inherit from the document element alone, so a value anywhere else never reaches them.
      const { style } = document.documentElement;
      style.setProperty(MASK, mask);
      if (run.above) style.setProperty(FACE, now.face.toFixed(3));
    }
    run.overlay?.draw(run.stage, now, run.colours);
  }

  private handOver(run: Run, notify = true) {
    if (run.handed) return;
    run.handed = true;
    if (this.run === run) this.clearMarks(run);
    if (notify) this.opts.onHandover?.(run.to);
  }

  private clearMarks({ above, overlay }: Pick<Run, "above" | "overlay">) {
    const root = document.documentElement;
    root.classList.remove(ROOT_CLASS);
    root.style.removeProperty(MASK);
    root.style.removeProperty(DUR);
    root.style.removeProperty(FACE);
    if (above) above.style.viewTransitionName = "";
    this.frame.style.viewTransitionName = "";
    if (overlay) overlay.canvas.style.viewTransitionName = "";
  }

  private end(run: Run, notify = true) {
    if (run.ended) return;
    run.ended = true;
    cancelAnimationFrame(run.raf);
    clearTimeout(run.deadline);
    this.show(run.to, notify);
    if (!run.handed) {
      run.vt?.skipTransition();
      this.handOver(run, notify);
    }
    if (run.overlay) {
      run.overlay.clear();
      run.overlay.canvas.style.display = "none";
    }
    if (this.run === run) this.run = null;
    if (notify) this.opts.onFinish?.(run.to);
  }
}
