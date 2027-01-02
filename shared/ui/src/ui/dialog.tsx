import { Portal, type ComponentProps, type JSX } from "@solidjs/web";
import {
  createDialogController,
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
  DialogTrigger as SdkDialogTrigger,
  type DialogDismissAttemptDetails,
  type DialogFinalFocus,
  type DialogInitialFocus,
  type DialogOpenChangeDetails,
} from "@ui-sdk/solid/dialog";
import { clsx } from "clsx";
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  omit,
  onCleanup,
  onSettled,
  Show,
  untrack,
  useContext,
  type Accessor,
  type Component,
  type ParentComponent,
} from "solid-js";

import { passRef } from "../lib/pass-ref";
import { readsLinearEasing, settleCurve } from "../lib/spring";
import {
  CLOSE_GLYPH,
  FOOTER_ROW,
  HEADER_ROW,
  SCROLL_EDGE,
  stickyHeader,
  TITLE_TYPE,
} from "./modal-parts";
import type { PartProps, SafeProps } from "./props";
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

interface DialogState {
  open: Accessor<boolean>;
  dismissible: () => boolean;
  close: (event?: Event) => void;
  scrim: Accessor<HTMLElement | undefined>;
  setScrim: (el: HTMLElement) => void;
  drag: { sync?: (open: boolean) => void };
}

const DialogStateContext = createContext<DialogState | null>(null);

const TOASTER = [".ui-toaster"];
const SHIELD_LAYER = "2147483000";

type DialogProps = {
  /** Whether the dialog is open. Pass it with `onOpenChange` to control the dialog. */
  open?: boolean;
  /** Whether the dialog starts open, when nothing passes `open`. */
  defaultOpen?: boolean;
  /**
   * Runs when the dialog asks to open or close, with why in `details.reason`.
   * A controlled dialog changes only when its host passes the new `open`; a
   * host that leaves `open` alone refuses.
   */
  onOpenChange?: (open: boolean, details: DialogOpenChangeDetails) => void;
  /**
   * Runs once the dialog has finished opening or closing, after its animation.
   * A dialog removed while it closes runs nothing.
   */
  onOpenChangeComplete?: (open: boolean) => void;
  /**
   * False while the host refuses to be dismissed: Escape, a press outside and
   * Android's back then do nothing but call `onDismissAttempt`, and a drag of
   * the sheet gives with resistance and goes back, calling nothing. A close
   * button inside the dialog is the host's to disable. Defaults to true.
   */
  dismissible?: boolean;
  /** Runs when a dismissal was refused because `dismissible` is false. */
  onDismissAttempt?: (details: DialogDismissAttemptDetails) => void;
  children?: JSX.Element;
};

/**
 * The dialog's root: UI SDK's modal dialog, drawn in `<body>`. While it is
 * open the rest of the page is inert to the pointer, the keyboard and
 * assistive tech, except the toaster (`.ui-toaster`), so a toast is still
 * announced, and every live region on the page as it opens (`aria-live`,
 * `status`, `alert`, `log`, `<output>`), which UI SDK keeps readable with
 * whatever is inside it; a node added to `<body>` after it opens is not made
 * inert. While it leaves, a clear layer over the page takes any press, so a
 * tap during the exit reaches nothing. Focus goes back as it closes: to the
 * content's `finalFocus` where one is given, else to where it was before the
 * dialog opened. When that has gone, a dialog its own `DialogTrigger` opened
 * gives it to the nearest control still on the page, and any other leaves it
 * on `<body>`.
 */
function Dialog(props: DialogProps) {
  const [held, setHeld] = createSignal(() => props.defaultOpen ?? false);
  const [present, setPresent] = createSignal(false);
  const [scrim, setScrim] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  const controller = createDialogController();
  const drag: DialogState["drag"] = {};
  let last: boolean | undefined;
  const open = createMemo(() => {
    const value = props.open ?? held();
    if (value !== last) {
      last = value;
      const sync = drag.sync;
      if (sync) untrack(() => sync(value));
    }
    return value;
  });
  createEffect(open, (value) => {
    if (value) setPresent(true);
  });
  const change = (value: boolean, details: DialogOpenChangeDetails) => {
    setHeld(value);
    props.onOpenChange?.(value, details);
  };
  let removed = false;
  onCleanup(() => {
    removed = true;
  });
  const complete = (value: boolean) => {
    if (value) {
      props.onOpenChangeComplete?.(true);
      return;
    }
    // WARNING: UI SDK also calls this from a Solid cleanup, where Solid refuses a state write.
    queueMicrotask(() => {
      if (removed || untrack(open)) return;
      setPresent(false);
      props.onOpenChangeComplete?.(false);
    });
  };
  const state: DialogState = {
    open,
    dismissible: () => props.dismissible !== false,
    close: (event) => {
      controller.close({ reason: "swipe", event });
    },
    scrim,
    setScrim,
    drag,
  };
  return (
    <DialogStateContext value={state}>
      <SdkDialog
        open={open()}
        onOpenChange={change}
        onOpenChangeComplete={complete}
        dismissible={props.dismissible !== false}
        onDismissAttempt={props.onDismissAttempt}
        persistentElements={TOASTER}
        container={typeof document === "undefined" ? undefined : document.body}
        controller={controller}
      >
        {props.children}
      </SdkDialog>
      <Show when={!open() && present()}>
        <Portal>
          <div
            data-dialog-shield=""
            class="base:fixed base:inset-0"
            style={{ "z-index": SHIELD_LAYER }}
          />
        </Portal>
      </Show>
    </DialogStateContext>
  );
}

type DialogTriggerProps = Omit<
  ComponentProps<typeof SdkDialogTrigger>,
  "innerHTML" | "innerText" | "textContent" | "controller"
>;

/** The button that opens the dialog: a native `<button type="button">`, unless `render` draws it. */
function DialogTrigger(props: DialogTriggerProps) {
  return <SdkDialogTrigger {...props} />;
}

const DIALOG_CLOSE_TREATMENT = {
  bare: "",
  glyph: CLOSE_GLYPH,
} satisfies Readonly<Record<"bare" | "glyph", string>>;

type DialogCloseProps = Omit<
  ComponentProps<typeof SdkDialogClose>,
  "class" | "innerHTML" | "innerText" | "textContent"
> & {
  treatment?: keyof typeof DIALOG_CLOSE_TREATMENT;
  class?: string;
};

/**
 * A button that closes the dialog: a native `<button>`, unless `render` draws
 * it, as `render={(attrs) => <Button {...attrs} variant="outline" />}` draws
 * the labelled close control the `bare` treatment is for. `treatment="glyph"`
 * is the corner cross.
 */
function DialogClose(props: DialogCloseProps) {
  const others = omit(props, "class", "treatment");
  return (
    <SdkDialogClose
      class={clsx(DIALOG_CLOSE_TREATMENT[props.treatment ?? "bare"], props.class)}
      {...others}
    />
  );
}

const DIALOG_SCRIM_MOTION = {
  centred:
    "base:data-[open]:animate-in base:data-[open]:fade-in-0 base:data-[ending-style]:animate-out base:data-[ending-style]:fade-out-0",
  sheet:
    "md:base:data-[open]:animate-in md:base:data-[open]:fade-in-0 md:base:data-[ending-style]:animate-out md:base:data-[ending-style]:fade-out-0 " +
    "max-md:base:data-[open]:animate-sheet-in max-md:base:data-[ending-style]:animate-sheet-out " +
    "max-md:base:data-[ending-style]:opacity-0 max-md:base:data-[starting-style]:opacity-0",
  bottom:
    "base:data-[open]:animate-sheet-in base:data-[ending-style]:animate-sheet-out " +
    "base:data-[ending-style]:opacity-0 base:data-[starting-style]:opacity-0",
} satisfies Readonly<Record<"centred" | "sheet" | "bottom", string>>;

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
    "base:data-[open]:animate-in base:data-[open]:fade-in-0 base:data-[open]:zoom-in base:data-[ending-style]:animate-out base:data-[ending-style]:fade-out-0 base:data-[ending-style]:zoom-out",
  sheet:
    "md:base:data-[open]:animate-in md:base:data-[open]:fade-in-0 md:base:data-[open]:zoom-in md:base:data-[ending-style]:animate-out md:base:data-[ending-style]:fade-out-0 md:base:data-[ending-style]:zoom-out " +
    "max-md:base:data-[open]:animate-sheet-in max-md:base:data-[ending-style]:animate-sheet-out " +
    "max-md:base:data-[ending-style]:sheet-hidden max-md:base:data-[starting-style]:sheet-hidden",
  bottom:
    "base:data-[open]:animate-sheet-in base:data-[ending-style]:animate-sheet-out " +
    "base:data-[ending-style]:sheet-hidden base:data-[starting-style]:sheet-hidden",
} satisfies Readonly<Record<keyof typeof DIALOG_PRESENTATION, string>>;

const DIALOG_SCROLL_PADDING =
  "base:scroll-pt-[calc(var(--ui-dialog-header-height,0px)+var(--ui-scroll-edge-size,1rem)+1.5rem)]";

interface SheetHandle {
  dragging: Accessor<boolean>;
  presentation: () => keyof typeof DIALOG_PRESENTATION;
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

function raiseToasters(event: Event) {
  if ((event as ToggleEvent).newState !== "open") return;
  for (const toaster of document.querySelectorAll<HTMLElement>(".ui-toaster:popover-open")) {
    toaster.hidePopover();
    toaster.showPopover();
  }
}

function revealFocus(event: FocusEvent) {
  const target = event.target;
  if (target instanceof HTMLElement && target.matches(":focus-visible")) {
    target.scrollIntoView({ block: "nearest" });
  }
}

function sheetDrag(
  panel: HTMLElement,
  dialog: DialogState,
  setDragging: (dragging: boolean) => void,
) {
  let phase: SheetPhase = "idle";
  let press: Press | undefined;
  let landing = 0;
  let landingTimer: ReturnType<typeof setTimeout> | undefined;
  let swallowUntil = 0;
  let leavingMotion = true;

  const scrim = () => dialog.scrim();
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
  const leaving = () => phase === "dismissing";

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
    p.refused = !dialog.dismissible();
    p.dragging = true;
    phase = "dragging";
    panel.setAttribute("data-dragging", "");
    setDragging(true);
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
    if (!dialog.open() || phase === "closing" || phase === "dismissing") return;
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
    end(false, event);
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

  function unlisten() {
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
  }

  function end(cancelled: boolean, event?: Event) {
    const p = press;
    press = undefined;
    unlisten();
    if (!p) return;
    if (panel.hasPointerCapture?.(p.id)) panel.releasePointerCapture(p.id);
    if (!p.dragging) return;
    panel.removeAttribute("data-dragging");
    setDragging(false);
    if (p.moved) swallowUntil = performance.now() + 350;
    const speed = cancelled ? 0 : releaseSpeed(p.samples);
    const refused = p.refused || !dialog.dismissible();
    const closes = closesOnRelease({
      offset: p.offset,
      travel: (p.samples[p.samples.length - 1]?.y ?? p.y0) - p.y0,
      speed,
      height: p.height,
      refused,
      cancelled,
    });
    const pace = sheetSpeed(speed, p.raw, p.height, refused);
    if (closes && dismiss(p, pace, event)) return;
    springBack(p, pace);
  }

  function dismiss(p: Press, speed: number, event?: Event): boolean {
    leavingMotion = !fades();
    const curve = leavingMotion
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
    flush();
    dialog.close(event);
    flush();
    if (leaving()) return true;
    for (const el of timed) el.style.removeProperty("transition");
    hold();
    phase = "dragging";
    return false;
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
    if (phase === "closing") {
      phase = "dismissing";
      if (leavingMotion) panel.style.removeProperty("transform");
      scrim()?.style.removeProperty("opacity");
      return;
    }
    if (phase === "dismissing") return;
    if (press) {
      const p = press;
      press = undefined;
      unlisten();
      if (panel.hasPointerCapture?.(p.id)) panel.releasePointerCapture(p.id);
      panel.removeAttribute("data-dragging");
      setDragging(false);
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

type DialogContentProps = PartProps<SafeProps<"div">> & {
  presentation?: keyof typeof DIALOG_PRESENTATION;
  /**
   * Where focus goes as it opens: by default an `autofocus` control, else the
   * first control, else the panel. `"content"` is the panel itself, `"none"`
   * leaves focus where it is, and an element, a selector or a function names
   * one.
   */
  initialFocus?: DialogInitialFocus;
  /**
   * Where focus goes as it closes: an element, a selector, or a function read
   * at the close, which may run twice and so must not change anything; one
   * that returns `null` falls back to where focus was before it opened.
   * `"none"` leaves focus alone, for a host that places it itself.
   */
  finalFocus?: DialogFinalFocus;
};

/**
 * The scrim and the panel. The scrim paints the contract's scrim role,
 * `--ui-scrim`, which `Modal`'s `::backdrop` reads too, so an app that maps it
 * once gets one backdrop for both; unmapped, it is black at 50%. The panel's
 * plane is `--ui-surface`, its shadow the contract's raised elevation,
 * `--ui-elev-2` — the one `Modal`, the raised `Card` and the accent menu cast
 * — so an app that maps it once themes every raised panel.
 *
 * At every width, sheet or card, the panel is at most 85% of the window tall
 * and scrolls past that, as one box, header and footer included. It names its
 * scroll position (`scroll-edge-timeline`) for the fade under `DialogHeader`,
 * and keeps focus clear of that header as it scrolls (`DIALOG_SCROLL_PADDING`),
 * a control the focus trap wraps onto included.
 *
 * `presentation="sheet"` is a sheet below `md` and the card from `md`;
 * `"bottom"` is a sheet at every width. A sheet can be dragged down to close
 * (`sheetDrag`); while a drag holds it, no text in it is selected. The root's
 * `dismissible={false}` refuses the drag. A host closes or refuses in
 * `onOpenChange`: one that refuses and closes later sees its sheet spring back
 * and then leave from where it is.
 *
 * A popover, info popover or tooltip opened from inside it draws above it and
 * takes presses; a press on one is not a press outside. A toaster in the top
 * layer is raised above it as it opens, so toasts keep painting over the
 * scrim where they did.
 */
const DialogContent: ParentComponent<DialogContentProps> = (props) => {
  const dialog = useContext(DialogStateContext);
  if (!dialog) throw new Error("DialogContent must be used inside <Dialog>.");
  const others = omit(
    props,
    "class",
    "children",
    "presentation",
    "initialFocus",
    "finalFocus",
    "ref",
  );
  const presentation = () => props.presentation ?? "centred";
  const [panel, setPanel] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  const [dragging, setDragging] = createSignal(false, { ownedWrite: true });
  createEffect(
    () => [panel(), presentation() !== "centred"] as const,
    ([el, sheet]) => {
      if (!el) return;
      el.addEventListener("toggle", raiseToasters);
      el.addEventListener("focusin", revealFocus);
      const wired = sheet ? sheetDrag(el, dialog, setDragging) : undefined;
      if (wired) dialog.drag.sync = wired.openChanged;
      return () => {
        el.removeEventListener("toggle", raiseToasters);
        el.removeEventListener("focusin", revealFocus);
        if (!wired) return;
        wired.detach();
        if (dialog.drag.sync === wired.openChanged) dialog.drag.sync = undefined;
      };
    },
  );
  return (
    <>
      <SdkDialogBackdrop
        ref={(el: HTMLElement) => {
          dialog.setScrim(el);
        }}
        class={clsx(
          "base:fixed base:inset-0 base:z-50 base:bg-ui-scrim",
          DIALOG_SCRIM_MOTION[presentation()],
        )}
      />
      <SdkDialogContent
        ref={(el) => {
          setPanel(el);
          passRef(props.ref, el);
        }}
        initialFocus={props.initialFocus}
        finalFocus={props.finalFocus}
        class={clsx(
          "base:bg-ui-surface base:border-ui-hairline base:fixed base:z-50 base:w-full base:border base:shadow-[var(--ui-elev-2)] base:outline-none",
          presentation() !== "bottom" && DIALOG_CENTRED,
          "base:max-h-[85dvh] base:overflow-y-auto base:scroll-edge-timeline",
          "base:data-[dragging]:select-none max-md:base:data-[dragging]:cursor-grabbing",
          DIALOG_SCROLL_PADDING,
          DIALOG_PRESENTATION[presentation()],
          DIALOG_MOTION[presentation()],
          "[&[data-ending-style]_*]:transition-none",
          props.class,
        )}
        {...others}
      >
        <SheetHandleContext value={{ dragging, presentation }}>{props.children}</SheetHandleContext>
      </SdkDialogContent>
    </>
  );
};

const SHEET_HANDLE = "max-md:base:touch-none max-md:base:select-none";
const BOTTOM_HANDLE = "base:touch-none base:select-none";

function handleClasses(sheet: SheetHandle | null) {
  const presentation = sheet?.presentation() ?? "centred";
  if (!sheet || presentation === "centred") return undefined;
  if (presentation === "bottom") {
    return [BOTTOM_HANDLE, sheet.dragging() ? "base:cursor-grabbing" : "base:cursor-grab"];
  }
  return [
    SHEET_HANDLE,
    sheet.dragging() ? "max-md:base:cursor-grabbing" : "max-md:base:cursor-grab",
  ];
}

const DialogHeader: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class", "ref");
  const sheet = useContext(SheetHandleContext);
  let header: HTMLDivElement | undefined;
  onSettled(() => (header ? stickyHeader(header) : undefined));
  return (
    <div
      ref={(el) => {
        header = el;
        if (typeof props.ref === "function") props.ref(el);
      }}
      data-dialog-header=""
      class={clsx(HEADER_ROW, "base:bg-ui-surface", SCROLL_EDGE, handleClasses(sheet), props.class)}
      {...others}
    />
  );
};

const DialogFooter: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={clsx(FOOTER_ROW, props.class)} {...others} />;
};

type TextPartProps<P> = Omit<P, "class" | "innerHTML" | "innerText" | "textContent"> & {
  class?: string;
};

/**
 * The dialog's heading, which names it: an `<h2>`, unless `render` draws it.
 * Its weight is the contract's title weight, `--ui-weight-title` through
 * `font-ui-title`, which falls back to 600, so an app that maps nothing keeps
 * the semibold title it always had.
 */
function DialogTitle(props: TextPartProps<ComponentProps<typeof SdkDialogTitle>>) {
  const others = omit(props, "class");
  return <SdkDialogTitle class={clsx(TITLE_TYPE, props.class)} {...others} />;
}

/** A sentence that describes the dialog while it is open: a `<p>`, unless `render` draws it. */
function DialogDescription(props: TextPartProps<ComponentProps<typeof SdkDialogDescription>>) {
  const others = omit(props, "class");
  return (
    <SdkDialogDescription
      class={clsx("base:text-ui-ink-secondary base:text-ui-base", props.class)}
      {...others}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
export type { DialogProps, DialogContentProps, DialogCloseProps, DialogTriggerProps };
