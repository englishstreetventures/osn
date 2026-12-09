/* Distortion Waves — Copyright (c) 2026 Jakub Antalik. MIT licence:
 * cire/waves/vendor/LICENSE, which ships in the bundle as
 * `DistortionWave.licence` (below). This file ports upstream's React wrapper,
 * packages/distortion-waves/src/DistortionWave.tsx, to Solid.
 * @license MIT */

import {
  children,
  createEffect,
  onCleanup,
  onMount,
  Show,
  splitProps,
  untrack,
  type JSX,
} from "solid-js";

import { WaveController, type WaveOptions } from "../../vendor/controller";
import LICENCE from "../../vendor/LICENSE?raw";
import { exposeHooks } from "../hooks";

export type {
  PaletteLike,
  PlayOptions,
  SourceLike,
  WaveOptions,
  WaveStyleInput,
} from "../../vendor/controller";
export { WaveController } from "../../vendor/controller";

export interface DistortionWaveProps
  extends
    WaveOptions,
    Omit<JSX.HTMLAttributes<HTMLDivElement>, keyof WaveOptions | "children" | "ref" | "style"> {
  /** What the wave passes over: the view that shows first. Give it an opaque
   *  background, or one behind the whole element. */
  children?: JSX.Element;
  /** The view the wave leaves behind it. Without one the wave passes over
   *  `children` and leaves them as they were. */
  revealedContent?: JSX.Element;
  /** Styles for the element, over its grid and isolation. */
  style?: JSX.CSSProperties;
  /** Receives the handle once the controller is made. */
  handle?: (handle: DistortionWaveHandle) => void;
}

export interface DistortionWaveHandle {
  /** Straight back to the first view, with no wave. */
  reset(): void;
  /** The wave's element. */
  readonly element: HTMLDivElement | null;
  /** The engine behind it, for benches; `null` once unmounted. */
  readonly controller: WaveController | null;
}

const LAYER: JSX.CSSProperties = {
  "grid-area": "1 / 1",
  "min-width": "0",
  "min-height": "0",
  isolation: "isolate",
};
const LAYER_HIDDEN: JSX.CSSProperties = { ...LAYER, opacity: "0", "pointer-events": "none" };

const OPTION_KEYS = [
  "revealed",
  "type",
  "source",
  "focus",
  "waveStyle",
  "palette",
  "scale",
  "cornerRadius",
  "scrub",
  "capture",
  "live",
  "prewarm",
  "resolution",
  "reducedMotion",
  "onFinish",
] as const satisfies readonly (keyof WaveOptions)[];

let latest: WaveController | null = null;
exposeHooks({ distortion: () => latest?.debug ?? null });

export function DistortionWave(props: DistortionWaveProps): JSX.Element {
  const [local, options, rest] = splitProps(
    props,
    ["children", "revealedContent", "style", "handle"],
    OPTION_KEYS,
  );

  let root!: HTMLDivElement;
  let first!: HTMLDivElement;
  let second: HTMLDivElement | undefined;
  let controller: WaveController | null = null;
  let broken = false;

  const startRevealed = untrack(() => !!options.revealed);
  const revealedView = children(() => local.revealedContent);
  const two = () =>
    revealedView.toArray().some((v) => v !== null && v !== undefined && v !== false);
  const keepSecond = (el: HTMLDivElement) => {
    second = el;
    onCleanup(() => {
      if (second === el) second = undefined;
    });
  };

  const current = (): WaveOptions => ({
    revealed: options.revealed,
    type: options.type,
    source: options.source,
    focus: options.focus,
    waveStyle: options.waveStyle,
    palette: options.palette,
    scale: options.scale,
    cornerRadius: options.cornerRadius,
    scrub: options.scrub,
    capture: options.capture,
    live: options.live,
    prewarm: options.prewarm,
    resolution: options.resolution,
    reducedMotion: broken ? "always" : options.reducedMotion,
    onFinish: options.onFinish,
  });

  function recover() {
    broken = true;
    const c = controller;
    if (!c) return;
    c.update(current());
    if (options.revealed === true) {
      c.play();
    } else if (options.revealed === false) {
      // oxlint-disable-next-line unicorn/no-array-reverse -- WaveController#reverse, not an array's
      c.reverse();
    }
  }

  onMount(() => {
    const made = new WaveController(root, first, second ?? null);
    controller = made;
    latest = made;
    onCleanup(() => {
      made.destroy();
      controller = null;
      if (latest === made) latest = null;
    });

    createEffect(() => {
      const next = current();
      two();
      made.setRevealedLayer(second ?? null);
      try {
        made.update(next);
      } catch {
        recover();
      }
    });

    local.handle?.({
      reset: () => controller?.reset(),
      get element() {
        return root ?? null;
      },
      get controller() {
        return controller;
      },
    });
  });

  return (
    <div
      ref={root}
      data-distortion-wave=""
      {...rest}
      style={{ display: "grid", isolation: "isolate", ...local.style }}
    >
      <div
        ref={first}
        data-dw-layer="content"
        style={two() && startRevealed ? LAYER_HIDDEN : LAYER}
      >
        {local.children}
      </div>
      <Show when={two()}>
        <div ref={keepSecond} data-dw-layer="revealed" style={startRevealed ? LAYER : LAYER_HIDDEN}>
          {revealedView()}
        </div>
      </Show>
    </div>
  );
}

DistortionWave.licence = LICENCE;
