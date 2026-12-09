/* Distortion Waves — Copyright (c) 2026 Jakub Antalik. MIT licence:
 * cire/waves/vendor/LICENSE, which ships in the bundle as
 * `DistortionWave.licence` (below). This file ports upstream's React wrapper,
 * packages/distortion-waves/src/DistortionWave.tsx, to Solid.
 * @license MIT */

import type { JSX } from "@solidjs/web";
import {
  children,
  createEffect,
  createMemo,
  omit,
  onCleanup,
  onSettled,
  Show,
  untrack,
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
  const rest = omit(props, "children", "revealedContent", "style", "handle", ...OPTION_KEYS);

  let root!: HTMLDivElement;
  let first!: HTMLDivElement;
  let second: HTMLDivElement | undefined;
  let controller: WaveController | null = null;
  let broken = false;
  let pushed: WaveOptions | undefined;

  const startRevealed = untrack(() => !!props.revealed);
  const revealedView = children(() => props.revealedContent);
  const two = () =>
    revealedView.toArray().some((v) => v !== null && v !== undefined && v !== false);
  const keepSecond = () => {
    let held: HTMLDivElement | undefined;
    onCleanup(() => {
      if (held && second === held) second = undefined;
    });
    return (el: HTMLDivElement) => {
      held = el;
      second = el;
    };
  };

  const current = (): WaveOptions => ({
    revealed: props.revealed,
    type: props.type,
    source: props.source,
    focus: props.focus,
    waveStyle: props.waveStyle,
    palette: props.palette,
    scale: props.scale,
    cornerRadius: props.cornerRadius,
    scrub: props.scrub,
    capture: props.capture,
    live: props.live,
    prewarm: props.prewarm,
    resolution: props.resolution,
    reducedMotion: broken ? "always" : props.reducedMotion,
    onFinish: props.onFinish,
  });

  const wanted = createMemo(() => {
    two();
    return current();
  });

  function recover() {
    broken = true;
    const c = controller;
    if (!c) return;
    c.update(current());
    if (props.revealed === true) {
      c.play();
    } else if (props.revealed === false) {
      // oxlint-disable-next-line unicorn/no-array-reverse -- WaveController#reverse, not an array's
      c.reverse();
    }
  }

  function push(made: WaveController, next: WaveOptions) {
    pushed = next;
    made.setRevealedLayer(second ?? null);
    try {
      made.update(next);
    } catch {
      recover();
    }
  }

  onSettled(() => {
    const made = new WaveController(root, first, second ?? null);
    controller = made;
    latest = made;
    push(made, wanted());

    props.handle?.({
      reset: () => controller?.reset(),
      get element() {
        return root ?? null;
      },
      get controller() {
        return controller;
      },
    });

    return () => {
      made.destroy();
      controller = null;
      if (latest === made) latest = null;
    };
  });

  createEffect(wanted, (next) => {
    if (controller && next !== pushed) push(controller, next);
  });

  return (
    <div
      ref={root}
      data-distortion-wave=""
      {...rest}
      style={{ display: "grid", isolation: "isolate", ...props.style }}
    >
      <div
        ref={first}
        data-dw-layer="content"
        style={two() && startRevealed ? LAYER_HIDDEN : LAYER}
      >
        {props.children}
      </div>
      <Show when={two()}>
        <div
          ref={keepSecond()}
          data-dw-layer="revealed"
          style={startRevealed ? LAYER : LAYER_HIDDEN}
        >
          {revealedView()}
        </div>
      </Show>
    </div>
  );
}

DistortionWave.licence = LICENCE;
