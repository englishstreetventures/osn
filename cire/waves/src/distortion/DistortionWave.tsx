/* Distortion Waves — Copyright (c) 2026 Jakub Antalik. MIT licence:
 * cire/waves/vendor/LICENSE, which ships in the bundle as
 * `DistortionWave.licence` (below). This file ports upstream's React wrapper,
 * packages/distortion-waves/src/DistortionWave.tsx, to Solid. */

/**
 * A wave that leaves a button, an edge or a point and crosses the element,
 * bending what is there and carrying one view into another. The engine is the
 * vendored `WaveController` (`../../vendor/controller.ts`), unedited; this is
 * the Solid wrapper round it, with upstream's defaults: the element is
 * pictured for the lens, the picture is taken at idle after mounting, and the
 * palette is the type's own.
 *
 * ```tsx
 * <DistortionWave revealed={sent()} revealedContent={<Receipt />}>
 *   <Review onSend={() => setSent(true)} />
 * </DistortionWave>
 * ```
 *
 * Three departures from upstream's wrapper. It has no `overlay` slot: nothing
 * here uses one, and it injected a `<style>` element. Its handle carries only
 * what a caller uses — `reset`, the element and the controller — not
 * upstream's `play`, `reverse` and `prepare`: `revealed` runs the wave both
 * ways, and the controller has all three for a caller that needs one. And a
 * controller call that throws (a shader the driver will not compile) does not
 * leave the view stuck: the wave becomes the controller's crossfade from then
 * on.
 */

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

/* The two views share one grid cell. These objects never change, so Solid
   never writes over what the controller sets on the layers as it runs. */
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

/** The controller most recently mounted, for the development test hook. */
let latest: WaveController | null = null;
exposeHooks({ distortion: () => latest?.debug ?? null });

export function DistortionWave(props: DistortionWaveProps): JSX.Element {
  const rest = omit(props, "children", "revealedContent", "style", "handle", ...OPTION_KEYS);

  let root!: HTMLDivElement;
  let first!: HTMLDivElement;
  let second: HTMLDivElement | undefined;
  let controller: WaveController | null = null;
  /** A controller call threw: every wave since is the crossfade. */
  let broken = false;
  /** The options the controller last took, so the same set is not handed over twice. */
  let pushed: WaveOptions | undefined;

  // Which view the markup starts on. After that the controller decides.
  const startRevealed = untrack(() => !!props.revealed);
  // Resolved once: reading a JSX prop again would build its DOM again.
  const revealedView = children(() => props.revealedContent);
  const two = () =>
    revealedView.toArray().some((v) => v !== null && v !== undefined && v !== false);
  /** `ref` for the second view, called where it is built: it lets go when that view goes. */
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

  // Every option, and whether there is a second view, so a change to any of
  // them reaches the controller.
  const wanted = createMemo(() => {
    two();
    return current();
  });

  /** Ends on the view `revealed` asks for, by the crossfade, after a throw. */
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

  /** Hands the controller `next`, and the second view as it is now. */
  function push(made: WaveController, next: WaveOptions) {
    pushed = next;
    made.setRevealedLayer(second ?? null);
    try {
      made.update(next);
    } catch {
      recover();
    }
  }

  // Made once the refs are set, and handed the options as they are then.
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

/**
 * Upstream's copyright and MIT notice, word for word. The licence asks that it
 * travel with every copy of the vendored core, the built chunk included, and a
 * minified Vite 8 build keeps no comment, legal ones included. So the notice
 * is a string the component holds, which a bundle keeps for as long as it
 * keeps the component; `tests/hooks.test.ts` fails a production bundle
 * without it.
 */
DistortionWave.licence = LICENCE;
