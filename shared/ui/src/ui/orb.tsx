import { clsx } from "clsx";
import { createEffect, createMemo, onSettled } from "solid-js";

import type * as Api from "./orb-api";
import type { OrbProps, OrbState } from "./orb-api";

export type { OrbProps, OrbState } from "./orb-api";
import { type OrbFrame, type OrbTint, paintFrame } from "../../vendor/thinking-orbs/engine/core";
import { MODE_FRAMES } from "../../vendor/thinking-orbs/engine/registry";
import { type Resolved, resolvePreset } from "../../vendor/thinking-orbs/presets";

const STILL_TIME = 0.6;
const MAX_PIXEL_RATIO = 2;
const MOTION_LIMIT_MS = 5000;
const EVEN_CONTRAST_LUMINANCE = 0.179;

const BOX = {
  20: "base:size-5",
  64: "base:size-16",
} satisfies Readonly<Record<OrbProps["size"], string>>;

interface Mounted {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  style: CSSStyleDeclaration | undefined;
  state: OrbState;
  size: OrbProps["size"];
  preset: Resolved;
  color: string | undefined;
  tint: OrbTint | undefined;
  dark: boolean;
  box: number;
  scale: number;
  onScreen: boolean;
  movingSince: number | undefined;
  settled: boolean;
}

const mounted = new Map<Element, Mounted>();
let pending = 0;
let onScreenObserver: IntersectionObserver | undefined;
let boxObserver: ResizeObserver | undefined;
let rootObserver: MutationObserver | undefined;
let motion: MediaQueryList | undefined;
let resolution: MediaQueryList | undefined;
let colourQueries: MediaQueryList[] = [];
let held = false;
const built = new Map<string, OrbFrame>();
const tints = new Map<string, OrbTint | undefined>();
let probe: CanvasRenderingContext2D | null | undefined;

function reduced(): boolean {
  return motion?.matches ?? false;
}

function canMove(orb: Mounted): boolean {
  return orb.context !== null && orb.onScreen && !orb.settled;
}

function draw(orb: Mounted, frame: OrbFrame) {
  const context = orb.context;
  if (!context) return;
  context.setTransform(orb.scale, 0, 0, orb.scale, 0, 0);
  context.clearRect(0, 0, orb.size, orb.size);
  paintFrame(context, frame, orb.dark, orb.tint);
}

function frameAt(orb: Mounted, seconds: number): OrbFrame {
  const { mode, speed, opts } = orb.preset;
  return MODE_FRAMES[mode](orb.size, seconds * speed, opts);
}

function paintNow(orb: Mounted) {
  if (!orb.context) return;
  if (orb.settled || reduced()) {
    const { mode, opts } = orb.preset;
    draw(orb, MODE_FRAMES[mode](orb.size, STILL_TIME, opts));
  } else {
    draw(orb, frameAt(orb, performance.now() / 1000));
  }
}

function resolveColor(color: string): OrbTint | undefined {
  if (tints.has(color)) return tints.get(color);
  if (probe === undefined) {
    const scratch = document.createElement("canvas");
    scratch.width = 1;
    scratch.height = 1;
    probe = scratch.getContext("2d", { willReadFrequently: true });
  }
  let tint: OrbTint | undefined;
  if (probe && color) {
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = "transparent";
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 0] = probe.getImageData(0, 0, 1, 1).data;
    if (a > 0) tint = { r, g, b };
  }
  tints.set(color, tint);
  return tint;
}

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function isLight({ r, g, b }: OrbTint): boolean {
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return luminance > EVEN_CONTRAST_LUMINANCE;
}

function readInk(orb: Mounted): boolean {
  const color = orb.style?.color ?? "";
  if (color === orb.color) return false;
  orb.color = color;
  orb.tint = resolveColor(color);
  orb.dark = orb.tint !== undefined && isLight(orb.tint);
  return true;
}

function recolour() {
  for (const orb of mounted.values()) if (readInk(orb)) paintNow(orb);
}

function fit(orb: Mounted): boolean {
  const ratio = Math.min(MAX_PIXEL_RATIO, devicePixelRatio || 1);
  const backing = Math.round((orb.box || orb.size) * ratio);
  orb.scale = backing / orb.size;
  if (orb.canvas.width === backing && orb.canvas.height === backing) return false;
  orb.canvas.width = backing;
  orb.canvas.height = backing;
  return true;
}

function tick(time: number) {
  pending = 0;
  followMotion();
  if (!held) {
    for (const orb of mounted.values()) {
      if (!canMove(orb)) continue;
      orb.movingSince ??= time;
      if (time - orb.movingSince >= MOTION_LIMIT_MS) {
        orb.settled = true;
        paintNow(orb);
        continue;
      }
      readInk(orb);
      const key = `${orb.state}-${orb.size}`;
      let frame = built.get(key);
      if (!frame) {
        frame = frameAt(orb, time / 1000);
        built.set(key, frame);
      }
      draw(orb, frame);
    }
    built.clear();
  }
  schedule();
}

function followMotion() {
  const now = reduced();
  if (now === held) return;
  held = now;
  for (const orb of mounted.values()) paintNow(orb);
}

function shouldRun(): boolean {
  if (reduced() || document.visibilityState === "hidden") return false;
  for (const orb of mounted.values()) if (canMove(orb)) return true;
  return false;
}

function schedule() {
  if (shouldRun()) {
    if (pending === 0) pending = requestAnimationFrame(tick);
  } else if (pending !== 0) {
    cancelAnimationFrame(pending);
    pending = 0;
  }
}

function onIntersect(entries: IntersectionObserverEntry[]) {
  for (const entry of entries) {
    const orb = mounted.get(entry.target);
    if (orb) orb.onScreen = entry.isIntersecting;
  }
  schedule();
}

function onResize(entries: ResizeObserverEntry[]) {
  for (const entry of entries) {
    const orb = mounted.get(entry.target);
    if (!orb) continue;
    orb.box = entry.contentRect.width;
    if (fit(orb)) paintNow(orb);
  }
}

function onMotionChange() {
  followMotion();
  schedule();
}

function watchResolution() {
  resolution?.removeEventListener("change", onResolution);
  resolution = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
  resolution.addEventListener("change", onResolution);
}

function onResolution() {
  watchResolution();
  for (const orb of mounted.values()) if (fit(orb)) paintNow(orb);
}

function start() {
  if (typeof IntersectionObserver !== "undefined") {
    onScreenObserver = new IntersectionObserver(onIntersect);
  }
  if (typeof ResizeObserver !== "undefined") boxObserver = new ResizeObserver(onResize);
  if (typeof MutationObserver !== "undefined") {
    rootObserver = new MutationObserver(recolour);
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
  }
  if (typeof matchMedia === "function") {
    motion = matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change", onMotionChange);
    colourQueries = ["(prefers-color-scheme: dark)", "(forced-colors: active)"].map((query) => {
      const list = matchMedia(query);
      list.addEventListener("change", recolour);
      return list;
    });
    watchResolution();
  }
  held = reduced();
  document.addEventListener("visibilitychange", schedule);
}

function stop() {
  onScreenObserver?.disconnect();
  onScreenObserver = undefined;
  boxObserver?.disconnect();
  boxObserver = undefined;
  rootObserver?.disconnect();
  rootObserver = undefined;
  motion?.removeEventListener("change", onMotionChange);
  motion = undefined;
  for (const list of colourQueries) list.removeEventListener("change", recolour);
  colourQueries = [];
  resolution?.removeEventListener("change", onResolution);
  resolution = undefined;
  tints.clear();
  document.removeEventListener("visibilitychange", schedule);
}

function attach(orb: Mounted) {
  if (mounted.size === 0) start();
  mounted.set(orb.canvas, orb);
  orb.onScreen = onScreenObserver === undefined;
  onScreenObserver?.observe(orb.canvas);
  boxObserver?.observe(orb.canvas);
}

function detach(orb: Mounted) {
  onScreenObserver?.unobserve(orb.canvas);
  boxObserver?.unobserve(orb.canvas);
  mounted.delete(orb.canvas);
  if (mounted.size === 0) stop();
  schedule();
}

export const Orb: typeof Api.Orb = (props) => {
  let canvas!: HTMLCanvasElement;
  let mountedOrb: Mounted | undefined;
  const wantedSize = createMemo(() => props.size);
  const wantedState = createMemo(() => props.state ?? "working");

  const show = (orb: Mounted, state: Mounted["state"], size: Mounted["size"]) => {
    if (size !== orb.size) orb.box = 0;
    orb.state = state;
    orb.size = size;
    orb.preset = resolvePreset(state, size);
    fit(orb);
    readInk(orb);
    paintNow(orb);
    schedule();
  };

  onSettled(() => {
    const orb: Mounted = {
      canvas,
      context: canvas.getContext("2d"),
      style: typeof getComputedStyle === "function" ? getComputedStyle(canvas) : undefined,
      state: "working",
      size: wantedSize(),
      preset: resolvePreset("working", wantedSize()),
      color: undefined,
      tint: undefined,
      dark: false,
      box: 0,
      scale: 1,
      onScreen: false,
      movingSince: undefined,
      settled: false,
    };
    attach(orb);
    mountedOrb = orb;
    show(orb, wantedState(), wantedSize());
    return () => {
      if (mountedOrb === orb) mountedOrb = undefined;
      detach(orb);
    };
  });

  createEffect(
    () => [wantedState(), wantedSize()] as const,
    ([state, size]) => {
      if (mountedOrb) show(mountedOrb, state, size);
    },
  );

  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      class={clsx(
        "base:inline-block base:shrink-0 base:align-middle",
        BOX[wantedSize()],
        props.class,
      )}
    />
  );
};
