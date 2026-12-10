import type { DistortionWaveHandle } from "@cire/waves/distortion";
import { Portal, type JSX } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createSignal,
  flush,
  onFlush,
  onSettled,
  untrack,
} from "solid-js";

import { chromeFoot, scrollToResults } from "../../lib/scroll-to-results";
import PreviewPane, { type PreviewPaneProps } from "./PreviewPane";

export type PreviewWave = "gilded" | "distortion";

type GildedModule = typeof import("@cire/waves/gilded");
type DistortionModule = typeof import("@cire/waves/distortion");

/** The wave a page asks for: `?preview-wave=distortion`, or Gilded for anything else. */
export function previewWaveFrom(search: string): PreviewWave {
  return new URLSearchParams(search).get("preview-wave") === "distortion" ? "distortion" : "gilded";
}

let gildedLoad: Promise<GildedModule> | undefined;
let distortionLoad: Promise<DistortionModule> | undefined;

function loadGilded(): Promise<GildedModule> {
  gildedLoad ??= import("@cire/waves/gilded").catch((error: unknown) => {
    gildedLoad = undefined;
    throw error;
  });
  return gildedLoad;
}

function loadDistortion(): Promise<DistortionModule> {
  distortionLoad ??= import("@cire/waves/distortion").catch((error: unknown) => {
    distortionLoad = undefined;
    throw error;
  });
  return distortionLoad;
}

/** Where the Gilded frame lies: under the view bar, across the panel, to the window's foot. */
interface FrameBox {
  readonly top: number;
  readonly left: number;
  readonly width: number;
}

function frameBox(button: Element | undefined, builder: Element | undefined): FrameBox {
  const bar = button?.closest("[data-view-bar]") ?? null;
  const across = (bar ?? builder)?.getBoundingClientRect();
  const top = builder ? chromeFoot(builder) : 0;
  return across
    ? { top: Math.max(0, top), left: across.left, width: across.width }
    : { top: Math.max(0, top), left: 0, width: window.innerWidth };
}

export interface NarrowPreviewOptions {
  readonly kind: PreviewWave;
  /** The Preview button and its wave can show: not wide, not on Codes. */
  readonly previewable: Accessor<boolean>;
  /** What closes the preview at once when it changes: the section and the view. */
  readonly place: Accessor<unknown>;
}

export interface NarrowPreview {
  readonly kind: PreviewWave;
  /** The bar's word: "Back to editing" once the preview has taken over. */
  readonly labelBack: Accessor<boolean>;
  /** The builder is under the Gilded frame, or on its way there: inert. */
  readonly away: Accessor<boolean>;
  /** The Gilded frame is in the DOM, and the module it runs on. */
  readonly mounted: Accessor<boolean>;
  readonly gilded: Accessor<GildedModule | null>;
  /** The loaded Distortion module, once the page asks for it and it arrives. */
  readonly distortion: Accessor<DistortionModule | null>;
  readonly revealed: Accessor<boolean>;
  readonly button: Accessor<HTMLButtonElement | undefined>;
  readonly box: Accessor<FrameBox>;
  setButton(el: HTMLButtonElement): void;
  setBuilder(el: HTMLElement): void;
  /** The preview's region, where focus lands once it has taken over. */
  setRegion(el: HTMLElement): void;
  setDistortion(handle: DistortionWaveHandle): void;
  /** The press: open, or go back. */
  toggle(): void;
  /** Loads the wave before the press. */
  warm(): void;
  /** Escape goes back. */
  onKeyDown(e: KeyboardEvent): void;
  onGildedHandover(revealed: boolean): void;
  onGildedFinish(revealed: boolean): void;
  onDistortionFinish(revealed: boolean): void;
}

export function createNarrowPreview(options: NarrowPreviewOptions): NarrowPreview {
  const [wanted, setWanted] = createSignal(false);
  const [mounted, setMounted] = createSignal(false);
  const [revealed, setRevealed] = createSignal(false);
  const [labelBack, setLabelBack] = createSignal(false);
  const [away, setAway] = createSignal(false);
  const [gilded, setGilded] = createSignal<GildedModule | null>(null);
  const [distortion, setDistortion] = createSignal<DistortionModule | null>(null);
  const [button, setButton] = createSignal<HTMLButtonElement>();
  const [box, setBox] = createSignal<FrameBox>({ top: 0, left: 0, width: 0 });
  let builder: HTMLElement | undefined;
  let region: HTMLElement | undefined;
  let handle: DistortionWaveHandle | undefined;
  let scrolled: number | null = null;
  let viaDistortion = false;

  createEffect(
    () => options.kind === "distortion" && options.previewable(),
    (warm) => {
      if (!warm) return;
      loadDistortion().then(
        (mod) => setDistortion(() => mod),
        () => setDistortion(null),
      );
    },
  );

  createEffect(mounted, (up) => {
    if (!up) return;
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox(frameBox(button(), builder)));
    };
    window.addEventListener("resize", follow, { passive: true });
    window.addEventListener("scroll", follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow);
    };
  });

  const focusButton = () => {
    const b = button();
    if (b?.isConnected) b.focus({ preventScroll: true });
  };
  const focusRegion = () => region?.focus({ preventScroll: true });

  function closeAtOnce() {
    if (!wanted() && !mounted() && !revealed() && !labelBack()) return;
    handle?.reset();
    scrolled = null;
    viaDistortion = false;
    setWanted(false);
    setRevealed(false);
    setMounted(false);
    setLabelBack(false);
    setAway(false);
  }

  createEffect(
    options.place,
    () => {
      closeAtOnce();
    },
    { defer: true },
  );
  createEffect(options.previewable, (previewable) => {
    if (!previewable) closeAtOnce();
  });

  async function open() {
    setWanted(true);
    flush();
    if (options.kind === "distortion" && distortion() && handle) {
      viaDistortion = true;
      setLabelBack(true);
      const root = handle.element;
      if (root) {
        scrolled = window.scrollY;
        scrollToResults(root, chromeFoot(root));
      }
      setRevealed(true);
      return;
    }
    viaDistortion = false;
    const mod = options.kind === "gilded" ? await loadGilded().catch(() => null) : null;
    if (!wanted()) return;
    setAway(true);
    setBox(frameBox(button(), builder));
    setGilded(() => mod);
    setMounted(true);
    setRevealed(true);
  }

  function close() {
    setWanted(false);
    if (viaDistortion) setLabelBack(false);
    setRevealed(false);
  }

  return {
    kind: options.kind,
    labelBack,
    away,
    mounted,
    gilded,
    distortion,
    revealed,
    button,
    box,
    setButton,
    setBuilder: (el) => (builder = el),
    setRegion: (el) => (region = el),
    setDistortion: (h) => (handle = h),
    toggle() {
      if (wanted()) close();
      else void open();
    },
    warm() {
      if (options.kind === "gilded") void loadGilded().catch(() => undefined);
    },
    onKeyDown(e) {
      if (e.key !== "Escape" || !wanted()) return;
      e.preventDefault();
      close();
    },
    onGildedHandover(shown) {
      setLabelBack(shown);
      if (shown) {
        focusRegion();
        return;
      }
      setAway(false);
      onFlush(focusButton);
    },
    onGildedFinish(shown) {
      if (!shown) setMounted(false);
    },
    onDistortionFinish(shown) {
      if (shown) {
        focusRegion();
        return;
      }
      viaDistortion = false;
      if (scrolled !== null) window.scrollTo({ top: scrolled, behavior: "instant" });
      scrolled = null;
      focusButton();
    },
  };
}

/** The region's name, the same in the frame and in Distortion's view. Not drawn:
 *  the pane's own first line, "Live invite preview", already says it. */
export const PREVIEW_REGION = "Live preview";

/**
 * Where focus lands once the preview has taken over, so a screen reader starts
 * at its top. The house ring is drawn inside the region's edge: the frame
 * spans the window, whose edges would clip a ring drawn outside it.
 */
export const PREVIEW_REGION_FOCUS = "focus-visible:-outline-offset-2";

/** The composed preview, the same in the frame and in Distortion's view. */
export function PreviewView(props: PreviewPaneProps) {
  return (
    <div class="mx-auto w-full max-w-md">
      <PreviewPane {...props} />
    </div>
  );
}

/**
 * The Gilded frame: fixed over the panel under the view bar, portalled to
 * `<body>`, scrolling inside itself. With the Gilded module it runs the wave;
 * without (an import that failed, or Distortion's page with no Distortion) it
 * shows and hides at once.
 */
export function PreviewFrame(props: { preview: NarrowPreview; children: JSX.Element }) {
  let frame!: HTMLElement;
  const p = props.preview;
  const [wave, setWave] = createSignal<InstanceType<GildedModule["GildedWave"]> | null>();
  onSettled(() => {
    p.setRegion(frame);
    frame.addEventListener("keydown", p.onKeyDown);
    const Wave = untrack(p.gilded)?.GildedWave;
    if (!Wave) {
      setWave(null);
      return;
    }
    const made = new Wave(frame);
    made.update({ revealed: false });
    setWave(made);
    return () => made.destroy();
  });
  createEffect(
    () => {
      const now = wave();
      return { now, revealed: p.revealed(), source: now ? (p.button() ?? null) : null };
    },
    ({ now, revealed, source }) => {
      if (now === undefined) return;
      if (now === null) {
        frame.hidden = !revealed;
        p.onGildedHandover(revealed);
        p.onGildedFinish(revealed);
        return;
      }
      now.update({
        revealed,
        source,
        onHandover: p.onGildedHandover,
        onFinish: p.onGildedFinish,
      });
    },
  );
  return (
    <Portal>
      <section
        ref={frame}
        hidden
        data-preview-frame
        aria-label={PREVIEW_REGION}
        tabindex={-1}
        class={`bg-bg fixed bottom-(--foot-h) z-30 overflow-y-auto overscroll-contain px-4 pt-4 pb-8 ${PREVIEW_REGION_FOCUS}`}
        style={{
          top: `${p.box().top}px`,
          left: `${p.box().left}px`,
          width: `${p.box().width}px`,
        }}
      >
        {props.children}
      </section>
    </Portal>
  );
}
