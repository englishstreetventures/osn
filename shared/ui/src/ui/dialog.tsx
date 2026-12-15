import {
  Dialog as KobalteDialog,
  useDialogContext,
  type DialogContentOptions,
  type DialogContextValue,
  type DialogRootProps,
} from "@kobalte/core/dialog";
import type { PolymorphicProps } from "@kobalte/core/polymorphic";
import type { ComponentProps, JSX, ValidComponent } from "@solidjs/web";
import { clsx } from "clsx";
import {
  createContext,
  createEffect,
  createSignal,
  flush,
  omit,
  onSettled,
  Show,
  useContext,
  type Accessor,
  type Component,
  type ParentComponent,
} from "solid-js";

import { readsLinearEasing, settleCurve } from "../lib/spring";
import { createExitHold, ExitHoldContext, useExitPart } from "./exit-hold";
import type { PartProps } from "./props";
import {
  CLOSE_ENDS_WITHIN_PX,
  closesOnRelease,
  dragOffset,
  releaseSpeed,
  SAMPLE_KEEP_MS,
  sheetSpeed,
  slopFor,
  type DragSample,
} from "./sheet-drag";

/**
 * The dialog's root: Kobalte's, with the open state held here so the scrim and
 * the panel stay drawn while they leave (`exit-hold.ts`). It takes Kobalte's
 * root props, `open`, `defaultOpen` and `onOpenChange` among them, as
 * Kobalte's root does.
 */
function Dialog(props: DialogRootProps) {
  const [held, setHeld] = createSignal(() => props.defaultOpen ?? false);
  const isOpen = () => props.open ?? held();
  const change = (open: boolean) => {
    setHeld(open);
    props.onOpenChange?.(open);
  };
  const exit = createExitHold(isOpen);
  const others = omit(props, "open", "defaultOpen", "onOpenChange", "forceMount", "children");
  return (
    <ExitHoldContext value={exit}>
      <KobalteDialog
        {...others}
        open={isOpen()}
        onOpenChange={change}
        forceMount={props.forceMount === true || exit.mounted()}
      >
        {props.children}
      </KobalteDialog>
    </ExitHoldContext>
  );
}

const DialogTrigger = KobalteDialog.Trigger;
const DIALOG_CLOSE_TREATMENT = {
  bare: "",
  glyph:
    "base:text-ui-ink-secondary base:hover:text-ui-ink base:text-ui-lg base:leading-none " +
    "base:cursor-pointer base:[transition-property:color] " +
    "base:[transition-duration:var(--ui-dur-fast)] base:[transition-timing-function:var(--ui-ease-out)]",
} satisfies Readonly<Record<"bare" | "glyph", string>>;

/**
 * Polymorphic, because `as={Button}` is the documented way to spell the labelled
 * close control the `bare` treatment exists for. A concrete
 * `ComponentProps<"button">` here would drop Kobalte's `as` from the type while
 * leaving it working at runtime — the prop lands in `others` and Kobalte honours
 * it — so the contract and the behaviour would disagree silently.
 */
type DialogCloseProps<T extends ValidComponent = "button"> = PolymorphicProps<
  T,
  { treatment?: keyof typeof DIALOG_CLOSE_TREATMENT; class?: string; children?: JSX.Element }
>;

function DialogClose<T extends ValidComponent = "button">(props: DialogCloseProps<T>) {
  const own = props as DialogCloseProps;
  const others = omit(own, "class", "treatment");
  return (
    <KobalteDialog.CloseButton
      class={clsx(DIALOG_CLOSE_TREATMENT[own.treatment ?? "bare"], own.class)}
      {...(others as object)}
    />
  );
}

const DialogPortal: ParentComponent = (props) => {
  return <KobalteDialog.Portal>{props.children}</KobalteDialog.Portal>;
};

const DIALOG_SCRIM_MOTION = {
  centred:
    "base:data-[expanded]:animate-in base:data-[closed]:animate-out base:data-[closed]:fade-out-0 base:data-[expanded]:fade-in-0",
  sheet:
    "md:base:data-[expanded]:animate-in md:base:data-[closed]:animate-out md:base:data-[closed]:fade-out-0 md:base:data-[expanded]:fade-in-0 " +
    "max-md:base:data-[expanded]:animate-sheet-in max-md:base:data-[closed]:animate-sheet-out " +
    "max-md:base:data-[closed]:opacity-0 max-md:base:starting:opacity-0",
  bottom:
    "base:data-[expanded]:animate-sheet-in base:data-[closed]:animate-sheet-out " +
    "base:data-[closed]:opacity-0 base:starting:opacity-0",
} satisfies Readonly<Record<"centred" | "sheet" | "bottom", string>>;

/**
 * The veil behind the panel. It paints the contract's scrim role,
 * `--ui-scrim`, which `Modal`'s `::backdrop` reads too, so an app that maps it
 * once gets one backdrop for both; unmapped, it is black at 50%.
 * `presentation` matches the panel's, which `DialogContent` passes on.
 */
const DialogOverlay: Component<
  PartProps<ComponentProps<"div">> & { presentation?: keyof typeof DIALOG_SCRIM_MOTION }
> = (props) => {
  const others = omit(props, "class", "presentation", "ref");
  const ref = useExitPart<HTMLDivElement>(props.ref);
  return (
    <KobalteDialog.Overlay
      ref={ref}
      class={clsx(
        "base:fixed base:inset-0 base:z-50 base:bg-ui-scrim",
        DIALOG_SCRIM_MOTION[props.presentation ?? "centred"],
        props.class,
      )}
      {...others}
    />
  );
};

const DIALOG_CENTRED =
  "base:top-1/2 base:left-1/2 base:max-w-lg base:-translate-x-1/2 base:-translate-y-1/2 base:rounded-ui-lg";

const DIALOG_PRESENTATION = {
  centred: "",
  sheet:
    "max-md:base:top-auto max-md:base:bottom-0 max-md:base:left-0 " +
    "max-md:base:max-w-none max-md:base:translate-x-0 max-md:base:translate-y-0 " +
    "max-md:base:rounded-t-ui-sheet max-md:base:rounded-b-none " +
    "max-md:base:border-x-0 max-md:base:border-b-0 " +
    "max-md:base:pb-[max(0px,env(safe-area-inset-bottom))] " +
    "max-md:base:[--ui-sheet-drag:1] max-md:base:overscroll-y-contain",
  bottom:
    "base:bottom-0 base:left-0 " +
    "base:rounded-t-ui-sheet " +
    "base:border-x-0 base:border-b-0 " +
    "base:pb-[max(0px,env(safe-area-inset-bottom))] " +
    "base:[--ui-sheet-drag:1] base:overscroll-y-contain base:data-[dragging]:cursor-grabbing",
} satisfies Readonly<Record<"centred" | "sheet" | "bottom", string>>;

const DIALOG_MOTION = {
  centred:
    "base:data-[expanded]:animate-in base:data-[closed]:animate-out base:data-[closed]:fade-out-0 base:data-[expanded]:fade-in-0 base:data-[closed]:zoom-out base:data-[expanded]:zoom-in",
  sheet:
    "md:base:data-[expanded]:animate-in md:base:data-[closed]:animate-out md:base:data-[closed]:fade-out-0 md:base:data-[expanded]:fade-in-0 md:base:data-[closed]:zoom-out md:base:data-[expanded]:zoom-in " +
    "max-md:base:data-[expanded]:animate-sheet-in max-md:base:data-[closed]:animate-sheet-out " +
    "max-md:base:data-[closed]:sheet-hidden max-md:base:starting:sheet-hidden",
  bottom:
    "base:data-[expanded]:animate-sheet-in base:data-[closed]:animate-sheet-out " +
    "base:data-[closed]:sheet-hidden base:starting:sheet-hidden",
} satisfies Readonly<Record<keyof typeof DIALOG_PRESENTATION, string>>;

const DIALOG_SCROLL_PADDING =
  "base:scroll-pt-[calc(var(--ui-dialog-header-height,0px)+var(--ui-scroll-edge-size,1rem)+1.5rem)]";

interface SheetHandle {
  dragging: Accessor<boolean>;
  always: boolean;
}
const SheetHandleContext = createContext<SheetHandle | null>(null);

const TEXT_ENTRY = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

const PANEL_OWNS = ["transform", "transition", "opacity", "box-shadow"] as const;
const SCRIM_OWNS = ["opacity", "transition"] as const;

interface Press {
  id: number;
  type: string;
  x0: number;
  y0: number;
  handle: boolean;
  owned: boolean | undefined;
  moved: boolean;
  dragging: boolean;
  originY: number;
  base: number;
  raw: number;
  offset: number;
  height: number;
  refused: boolean;
  samples: DragSample[];
}

type SheetPhase = "idle" | "dragging" | "settling" | "closing" | "dismissing";

const translate = (y: number) => `translate3d(0, ${y}px, 0)`;

function millis(value: string): number {
  const first = value.split(",")[0]!.trim();
  const n = Number.parseFloat(first);
  if (!Number.isFinite(n)) return 0;
  return first.endsWith("ms") ? n : n * 1000;
}

function transitionOf(el: Element, property: string): Animation | undefined {
  if (typeof CSSTransition === "undefined" || typeof el.getAnimations !== "function") return;
  return el
    .getAnimations()
    .find((a) => a instanceof CSSTransition && a.transitionProperty === property);
}

function sheetDrag(
  panel: HTMLElement,
  context: DialogContextValue,
  options: { dismissible: () => boolean; setDragging: (dragging: boolean) => void },
) {
  let phase: SheetPhase = "idle";
  let press: Press | undefined;
  let landing = 0;
  let landingTimer: ReturnType<typeof setTimeout> | undefined;
  let swallowUntil = 0;

  const scrim = () => context.overlayRef();
  const style = () => getComputedStyle(panel);
  const draggable = () => style().getPropertyValue("--ui-sheet-drag").trim() === "1";
  const fades = () => style().getPropertyValue("--ui-sheet-transition").trim() === "opacity";
  const offsetNow = () => {
    const transform = style().transform;
    return transform && transform !== "none" ? new DOMMatrixReadOnly(transform).m42 : 0;
  };

  function release(el: HTMLElement | undefined, owns: readonly string[]) {
    for (const property of owns) el?.style.removeProperty(property);
  }
  function releaseAll() {
    release(panel, PANEL_OWNS);
    release(scrim(), SCRIM_OWNS);
  }
  function cancelLanding() {
    landing++;
    clearTimeout(landingTimer);
  }

  function place(offset: number, height: number) {
    panel.style.transform = translate(offset);
    const shown = 1 - Math.min(1, Math.max(0, offset / height));
    scrim()?.style.setProperty("opacity", String(shown));
  }

  function hold(motion = !fades()) {
    if (motion) panel.style.transition = "none";
    scrim()?.style.setProperty("transition", "none");
  }

  function freeze(motion: boolean): number {
    const y = offsetNow();
    const shown = scrim() ? getComputedStyle(scrim()!).opacity : undefined;
    cancelLanding();
    panel.style.removeProperty("opacity");
    panel.style.removeProperty("transition");
    hold(motion);
    panel.style.transform = translate(y);
    if (shown !== undefined) scrim()?.style.setProperty("opacity", shown);
    return y;
  }

  const moving = () => phase === "settling" || transitionOf(panel, "transform") !== undefined;

  function startDrag(p: Press, event: PointerEvent, fromPress: boolean) {
    const caught = moving();
    const motion = !fades();
    const computed = style();
    const surface = computed.backgroundColor;
    const corner = Number.parseFloat(computed.borderTopLeftRadius) || 0;
    p.height = panel.offsetHeight;
    p.base = caught ? freeze(motion) : 0;
    if (!caught) hold(motion);
    p.originY = caught || !fromPress ? event.clientY : p.y0;
    p.refused = !options.dismissible();
    p.dragging = true;
    phase = "dragging";
    panel.setAttribute("data-dragging", "");
    options.setDragging(true);
    panel.style.boxShadow = `0 ${p.height - corner}px 0 0 ${surface}, var(--ui-elev-2)`;
    if (p.type !== "touch") window.getSelection()?.removeAllRanges();
  }

  function atTop(target: Element): boolean {
    for (let el: Element | null = target; el; el = el.parentElement) {
      if (el.scrollTop > 0) return false;
      if (el === panel) return true;
    }
    return true;
  }

  function onPointerDown(event: PointerEvent) {
    swallowUntil = 0;
    if (press || !event.isPrimary) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!context.isOpen() || phase === "closing" || phase === "dismissing") return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(TEXT_ENTRY)) return;
    if (!draggable()) return;
    if (target === panel) {
      const box = panel.getBoundingClientRect();
      if (event.clientX >= box.left + panel.clientLeft + panel.clientWidth) return;
    }
    const handle = target.closest("[data-dialog-header]");
    press = {
      id: event.pointerId,
      type: event.pointerType,
      x0: event.clientX,
      y0: event.clientY,
      handle: handle !== null && panel.contains(handle),
      owned: undefined,
      moved: false,
      dragging: false,
      originY: event.clientY,
      base: 0,
      raw: 0,
      offset: 0,
      height: 0,
      refused: false,
      samples: [{ y: event.clientY, t: event.timeStamp }],
    };
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
  }

  function onPointerMove(event: PointerEvent) {
    const p = press;
    if (!p || event.pointerId !== p.id) return;
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const e of coalesced.length > 0 ? coalesced : [event]) {
      p.samples.push({ y: e.clientY, t: e.timeStamp || event.timeStamp });
    }
    while (p.samples.length > 2 && p.samples[0]!.t < event.timeStamp - SAMPLE_KEEP_MS) {
      p.samples.shift();
    }
    const dx = event.clientX - p.x0;
    const dy = event.clientY - p.y0;
    const pastSlop = Math.max(Math.abs(dx), Math.abs(dy)) > slopFor(p.type);
    if (!p.dragging) {
      if (!p.handle) {
        p.owned ??= dy > 0 && Math.abs(dy) >= Math.abs(dx) && atTop(event.target as Element);
        if (!p.owned) return end(true);
        if (!pastSlop) return;
      }
      startDrag(p, event, p.handle);
    }
    if (pastSlop && !p.moved) {
      p.moved = true;
      try {
        panel.setPointerCapture(p.id);
      } catch {}
    }
    p.raw = p.base + (event.clientY - p.originY);
    p.offset = dragOffset(p.raw, p.height, p.refused);
    place(p.offset, p.height);
  }

  function onPointerUp(event: PointerEvent) {
    if (!press || event.pointerId !== press.id) return;
    press.samples.push({ y: event.clientY, t: event.timeStamp });
    end(false);
  }
  function onPointerCancel(event: PointerEvent) {
    if (press && event.pointerId === press.id) end(true);
  }
  function onLostCapture(event: PointerEvent) {
    if (event.target !== panel) return;
    if (press?.dragging && event.pointerId === press.id) end(true);
  }

  function onTouchMove(event: TouchEvent) {
    if (!event.cancelable || !press) return;
    if (press.dragging || press.owned === true) event.preventDefault();
  }

  function onClick(event: MouseEvent) {
    if (performance.now() > swallowUntil) return;
    swallowUntil = 0;
    event.preventDefault();
    event.stopPropagation();
  }

  function end(cancelled: boolean) {
    const p = press;
    press = undefined;
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    if (!p) return;
    if (panel.hasPointerCapture?.(p.id)) panel.releasePointerCapture(p.id);
    if (!p.dragging) return;
    panel.removeAttribute("data-dragging");
    options.setDragging(false);
    if (p.moved) swallowUntil = performance.now() + 350;
    const speed = cancelled ? 0 : releaseSpeed(p.samples);
    const refused = p.refused || !options.dismissible();
    const closes = closesOnRelease({
      offset: p.offset,
      travel: (p.samples[p.samples.length - 1]?.y ?? p.y0) - p.y0,
      speed,
      height: p.height,
      refused,
      cancelled,
    });
    const leaving = sheetSpeed(speed, p.raw, p.height, refused);
    if (closes && dismiss(p, leaving)) return;
    springBack(p, leaving);
  }

  function dismiss(p: Press, speed: number): boolean {
    const motion = !fades();
    const curve = motion
      ? settleCurve(p.offset, p.height, speed, { endWithinPx: CLOSE_ENDS_WITHIN_PX })
      : null;
    const timed = [panel, scrim()].filter((el) => el !== undefined);
    phase = "closing";
    for (const el of timed) {
      el.style.removeProperty("transition");
      if (!curve) continue;
      const time = `${curve.duration}ms`;
      el.style.transitionDuration = time;
      el.style.transitionTimingFunction = readsLinearEasing() ? curve.easing : curve.fallback;
    }
    context.close();
    flush();
    if (context.isOpen()) {
      for (const el of timed) el.style.removeProperty("transition");
      hold();
      phase = "dragging";
      return false;
    }
    phase = "dismissing";
    if (motion) panel.style.removeProperty("transform");
    scrim()?.style.removeProperty("opacity");
    return true;
  }

  function springBack(p: Press, speed: number) {
    phase = "settling";
    const token = ++landing;
    const land = () => {
      if (token !== landing) return;
      clearTimeout(landingTimer);
      releaseAll();
      phase = "idle";
    };
    const after = (el: HTMLElement, property: string, next: () => void) => {
      if (token !== landing) return;
      const run = transitionOf(el, property);
      const wait = millis(getComputedStyle(el).transitionDuration) + 100;
      clearTimeout(landingTimer);
      landingTimer = setTimeout(next, wait);
      run?.addEventListener(
        "finish",
        () => {
          if (token === landing) next();
        },
        { once: true },
      );
    };
    if (fades()) {
      if (Math.abs(p.offset) < 1) return land();
      const half = (el: HTMLElement) => {
        el.style.removeProperty("transition");
        el.style.transitionProperty = "opacity";
        el.style.transitionDuration = "calc(var(--ui-dur-base) / 2)";
        el.style.transitionTimingFunction = "var(--ui-ease-sheet)";
      };
      half(panel);
      void style().opacity;
      panel.style.opacity = "0";
      after(panel, "opacity", () => {
        if (token !== landing) return;
        panel.style.removeProperty("transform");
        const veil = scrim();
        if (veil) {
          half(veil);
          veil.style.removeProperty("opacity");
        }
        panel.style.opacity = "1";
        after(panel, "opacity", land);
      });
      return;
    }
    const curve = settleCurve(p.offset, 0, speed);
    if (!curve) return land();
    void style().transform;
    const time = `${curve.duration}ms`;
    const ease = readsLinearEasing() ? curve.easing : curve.fallback;
    for (const el of [panel, scrim()]) {
      if (!el) continue;
      el.style.removeProperty("transition");
      el.style.transitionDuration = time;
      el.style.transitionTimingFunction = ease;
    }
    panel.style.removeProperty("transform");
    scrim()?.style.removeProperty("opacity");
    after(panel, "transform", land);
  }

  function openChanged(open: boolean) {
    if (open) {
      if (phase !== "dismissing") return;
      cancelLanding();
      releaseAll();
      phase = "idle";
      return;
    }
    if (phase === "closing" || phase === "dismissing") return;
    if (press) {
      const p = press;
      press = undefined;
      window.removeEventListener("pointermove", onPointerMove, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerCancel, true);
      if (panel.hasPointerCapture?.(p.id)) panel.releasePointerCapture(p.id);
      panel.removeAttribute("data-dragging");
      options.setDragging(false);
    }
    if (phase === "idle") return;
    cancelLanding();
    releaseAll();
    phase = "idle";
  }

  panel.addEventListener("pointerdown", onPointerDown);
  panel.addEventListener("lostpointercapture", onLostCapture);
  panel.addEventListener("touchmove", onTouchMove, { passive: false });
  panel.addEventListener("click", onClick, true);
  return {
    openChanged,
    detach() {
      cancelLanding();
      end(true);
      panel.removeEventListener("pointerdown", onPointerDown);
      panel.removeEventListener("lostpointercapture", onLostCapture);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("click", onClick, true);
    },
  };
}

function SheetDrag(props: {
  dismissible: () => boolean;
  setDragging: (dragging: boolean) => void;
}) {
  const context = useDialogContext();
  let drag: ReturnType<typeof sheetDrag> | undefined;
  createEffect(
    () => context.contentRef(),
    (panel) => {
      if (!panel) return;
      const wired = sheetDrag(panel, context, props);
      drag = wired;
      return () => {
        wired.detach();
        if (drag === wired) drag = undefined;
      };
    },
  );
  createEffect(
    () => context.isOpen(),
    (open) => {
      drag?.openChanged(open);
    },
    { defer: true },
  );
  return null;
}

type DialogContentProps = PartProps<ComponentProps<"div">> &
  Pick<
    DialogContentOptions,
    "onEscapeKeyDown" | "onInteractOutside" | "onOpenAutoFocus" | "onCloseAutoFocus"
  > & {
    presentation?: keyof typeof DIALOG_PRESENTATION;
    /**
     * False while the host refuses to close: a drag then gives with resistance
     * and goes back, and Escape and a press outside do nothing. A close button
     * inside the dialog is the host's to disable, as `StepUpDialog` disables
     * Cancel. Defaults to true.
     */
    dismissible?: boolean;
  };

/**
 * The panel. Its plane is `--ui-surface`, its shadow the contract's raised
 * elevation, `--ui-elev-2` — the one `Modal`, the raised `Card` and the accent
 * menu cast — so an app that maps it once themes every raised panel.
 *
 * At every width, sheet or card, it is at most 85% of the window tall and
 * scrolls past that, as one box, header and footer included. It names its
 * scroll position (`scroll-edge-timeline`) for the fade under `DialogHeader`,
 * and keeps focus clear of that header as it scrolls (`DIALOG_SCROLL_PADDING`),
 * a control the focus trap wraps onto included: the trap focuses it with the
 * browser's own scroll into view.
 *
 * As a sheet below `md` it can be dragged down to close (`sheetDrag`); while a
 * drag holds it, no text in it is selected. `dismissible={false}` refuses the
 * drag, Escape and a press outside. A press on a node marked
 * `data-kb-top-layer`, such as a `PopoverContent` opened from inside it, is
 * not outside, and never reaches `onInteractOutside`. A host closes or refuses in
 * `onOpenChange` at once: one that closes later is read as a refusal, and
 * its sheet springs back before it leaves.
 */
const DialogContent: ParentComponent<DialogContentProps> = (props) => {
  const others = omit(
    props,
    "class",
    "children",
    "presentation",
    "dismissible",
    "onEscapeKeyDown",
    "onInteractOutside",
    "onOpenAutoFocus",
    "ref",
  );
  const ref = useExitPart<HTMLDivElement>(props.ref);
  const presentation = () => props.presentation ?? "centred";
  const dismissible = () => props.dismissible !== false;
  const [dragging, setDragging] = createSignal(false);
  const onEscapeKeyDown: DialogContentOptions["onEscapeKeyDown"] = (event) => {
    props.onEscapeKeyDown?.(event);
    if (!dismissible()) event.preventDefault();
  };
  const onInteractOutside: DialogContentOptions["onInteractOutside"] = (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest("[data-kb-top-layer]") !== null) {
      event.preventDefault();
      return;
    }
    props.onInteractOutside?.(event);
    if (!dismissible()) event.preventDefault();
  };
  const onOpenAutoFocus = (event: Event) => {
    props.onOpenAutoFocus?.(event);
    const panel = event.currentTarget;
    const active = document.activeElement;
    if (panel instanceof Element && active !== panel && panel.contains(active)) {
      event.preventDefault();
    }
  };
  return (
    <DialogPortal>
      <DialogOverlay presentation={presentation()} />
      <KobalteDialog.Content
        ref={ref}
        class={clsx(
          "base:bg-ui-surface base:border-ui-hairline base:fixed base:z-50 base:w-full base:border base:shadow-[var(--ui-elev-2)] base:focus:outline-none",
          presentation() !== "bottom" && DIALOG_CENTRED,
          "base:max-h-[85dvh] base:overflow-y-auto base:scroll-edge-timeline",
          "base:data-[dragging]:select-none max-md:base:data-[dragging]:cursor-grabbing",
          DIALOG_SCROLL_PADDING,
          DIALOG_PRESENTATION[presentation()],
          DIALOG_MOTION[presentation()],
          props.class,
        )}
        onEscapeKeyDown={onEscapeKeyDown}
        onInteractOutside={onInteractOutside}
        onOpenAutoFocus={onOpenAutoFocus}
        {...others}
      >
        <Show when={presentation() !== "centred"}>
          <SheetDrag dismissible={dismissible} setDragging={setDragging} />
        </Show>
        <SheetHandleContext
          value={
            presentation() === "centred" ? null : { dragging, always: presentation() === "bottom" }
          }
        >
          {props.children}
        </SheetHandleContext>
      </KobalteDialog.Content>
    </DialogPortal>
  );
};

const SCROLL_EDGE =
  "supports-[animation-timeline:scroll()]:base:border-b-transparent " +
  "supports-[animation-timeline:scroll()]:base:after:scroll-edge-fade";

const SHEET_HANDLE = "max-md:base:touch-none max-md:base:select-none";
const BOTTOM_HANDLE = "base:touch-none base:select-none";

const DialogHeader: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class", "ref");
  const sheet = useContext(SheetHandleContext);
  let header: HTMLDivElement | undefined;
  onSettled(() => {
    const row = header;
    const panel = row?.closest<HTMLElement>('[role="dialog"]');
    if (!row || !panel || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const tall = row.offsetHeight > panel.clientHeight / 3;
      row.style.position = tall ? "static" : "";
      panel.style.setProperty("--ui-dialog-header-height", `${tall ? 0 : row.offsetHeight}px`);
    });
    observer.observe(row);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      panel.style.removeProperty("--ui-dialog-header-height");
    };
  });
  return (
    <div
      ref={(el) => {
        header = el;
        if (typeof props.ref === "function") props.ref(el);
      }}
      data-dialog-header=""
      class={clsx(
        "base:sticky base:top-0 base:z-1 base:bg-ui-surface",
        "base:flex base:items-center base:justify-between base:border-b base:border-ui-hairline base:p-4",
        SCROLL_EDGE,
        sheet && (sheet.always ? BOTTOM_HANDLE : SHEET_HANDLE),
        sheet &&
          (sheet.always
            ? sheet.dragging()
              ? "base:cursor-grabbing"
              : "base:cursor-grab"
            : sheet.dragging()
              ? "max-md:base:cursor-grabbing"
              : "max-md:base:cursor-grab"),
        props.class,
      )}
      {...others}
    />
  );
};

const DialogFooter: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return (
    <div
      class={clsx(
        "base:flex base:items-center base:justify-end base:gap-2 base:border-t base:border-ui-hairline base:p-4",
        props.class,
      )}
      {...others}
    />
  );
};

/**
 * The dialog's heading. Its weight is the contract's title weight,
 * `--ui-weight-title` through `font-ui-title`, which falls back to 600, so an
 * app that maps nothing keeps the semibold title it always had.
 */
const DialogTitle: Component<PartProps<ComponentProps<"h2">>> = (props) => {
  const others = omit(props, "class");
  return (
    <KobalteDialog.Title
      class={clsx("base:text-ui-ink base:text-ui-md base:font-ui-title", props.class)}
      {...others}
    />
  );
};

const DialogDescription: Component<PartProps<ComponentProps<"p">>> = (props) => {
  const others = omit(props, "class");
  return (
    <KobalteDialog.Description
      class={clsx("base:text-ui-ink-secondary base:text-ui-base", props.class)}
      {...others}
    />
  );
};

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
