import Button, { type ButtonProps } from "@cire/ui/button";
import type { JSX } from "@solidjs/web";
import { Popover, PopoverContent } from "@ui-sdk/solid/popover";
import { createSignal, onSettled, Show, omit } from "solid-js";

const PANEL =
  "bg-surface-raised text-text border-border tip-pop z-50 max-w-xs rounded-md border px-2 py-1 text-ui-xs leading-ui-snug shadow-md";

type Tip = { el: HTMLElement; text: string; delayed: boolean };

const OPEN_DELAY_MS = 300;
const SKIP_DELAY_MS = 300;

/** An icon-only `Button`, named by `label`, with the label as its tooltip.
 *  `tipDisabled` keeps the name and drops the tooltip, for a control whose
 *  words are on screen at the moment. */
export function IconButton(
  props: Omit<ButtonProps, "aria-label" | "type"> & { label: string; tipDisabled?: boolean },
) {
  const rest = omit(props, "label", "tipDisabled");
  return (
    <Button
      type="button"
      {...rest}
      aria-label={props.label}
      data-tip={props.tipDisabled ? undefined : props.label}
    />
  );
}

/**
 * A passive badge that explains itself on hover: a screen reader gets the
 * explanation once, as hidden text after the children; a mouse user sees it in
 * the panel. No tab stop. The hidden copy is `normal-case`, so a badge inside
 * an `uppercase` run does not hand it to a screen reader in capitals. An
 * explanation a host needs in order to act belongs in visible text instead.
 */
export function TipNote(props: { text: string; children: JSX.Element }) {
  return (
    <span data-tip={props.text} class="inline-block">
      {props.children}
      <span class="sr-only normal-case">{props.text}</span>
    </span>
  );
}

function tipOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>("[data-tip]") : null;
}

function onPanel(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-tip-panel]") !== null;
}

/**
 * The page's one tooltip panel. Mount it once.
 *
 * - A mouse or pen resting on a `[data-tip]` opens it after `OPEN_DELAY_MS`,
 *   at once within `SKIP_DELAY_MS` of the last one closing. It stays open while
 *   the pointer moves onto the panel and rests there, and closes when the
 *   pointer leaves both. A touch never opens it.
 * - Keyboard focus on one opens it at once; blur closes it. A focus that comes
 *   with a pointer press does not open it.
 * - Escape, a pointer press anywhere, and activating the control (a click, or
 *   Enter and Space, which click) close it — activation usually changes what
 *   the control is, or takes it away. Escape closes it as the key goes down
 *   the page, before any popup hears it, and the key goes on to whatever else
 *   listens.
 * - It closes when its control leaves the page, rather than drifting to a
 *   corner with nothing to point at.
 *
 * The panel is UI SDK's `Popover`, opened by this layer alone: no trigger, no
 * focus moved in or back, `role="tooltip"` and hidden from assistive tech. It
 * renders into `<body>`, in the top layer where the browser has one and at
 * `z-50` where not, so it paints over the sticky top bar. UI SDK places it
 * above its control, flipping below when there is no room, and follows the
 * control as the page scrolls.
 *
 * Only an open that waited out `OPEN_DELAY_MS` is marked `data-delayed`, and
 * only that one pops in (`tip-pop`): a keyboard open, and the next tip in a run,
 * show at once. Each tip mounts its own panel, and a closing one leaves at once.
 */
export function TipLayer() {
  const [shown, setShown] = createSignal<Tip | null>(null);
  const [drawn, setDrawn] = createSignal<Tip | null>(null);
  let via: "pointer" | "focus" = "pointer";
  let timer: number | undefined;
  let pending: HTMLElement | undefined;
  let lastClosed = Number.NEGATIVE_INFINITY;
  let pressing = false;
  let pressTimer: number | undefined;

  const cancel = () => {
    window.clearTimeout(timer);
    timer = undefined;
    pending = undefined;
  };

  function show(el: HTMLElement, how: "pointer" | "focus", now: boolean) {
    cancel();
    const text = el.dataset.tip;
    if (!text) return;
    const open = (delayed: boolean) => {
      if (!el.isConnected) return;
      via = how;
      const tip = { el, text, delayed };
      setDrawn(tip);
      setShown(tip);
    };
    if (now || shown() !== null || performance.now() - lastClosed < SKIP_DELAY_MS) open(false);
    else {
      pending = el;
      timer = window.setTimeout(() => {
        pending = undefined;
        open(true);
      }, OPEN_DELAY_MS);
    }
  }

  function hide() {
    cancel();
    if (shown() === null) return;
    lastClosed = performance.now();
    setShown(null);
  }

  onSettled(() => {
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = tipOf(e.target);
      if (!el || el === shown()?.el || el === pending) return;
      show(el, "pointer", false);
    };
    const out = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const to = e.relatedTarget as Node | null;
      const current = shown();
      if (onPanel(e.target)) {
        if (via === "pointer" && !onPanel(to) && !current?.el.contains(to)) hide();
        return;
      }
      const el = tipOf(e.target);
      if (!el || el.contains(to)) return;
      if (current === null) cancel();
      else if (current.el === el && via === "pointer" && !onPanel(to)) hide();
    };
    const released = () => {
      window.clearTimeout(pressTimer);
      pressing = false;
    };
    const down = () => {
      pressing = true;
      window.clearTimeout(pressTimer);
      pressTimer = window.setTimeout(released, 1000);
      hide();
    };
    const focusIn = (e: FocusEvent) => {
      const el = tipOf(e.target);
      if (!el || pressing || el !== e.target) return;
      show(el, "focus", true);
    };
    const focusOut = (e: FocusEvent) => {
      if (via === "focus" && shown()?.el === e.target) hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    const click = (e: MouseEvent) => {
      const current = shown()?.el;
      if (current?.contains(e.target as Node | null)) hide();
      queueMicrotask(released);
    };
    const doc = document;
    doc.addEventListener("pointerover", over);
    doc.addEventListener("pointerout", out);
    doc.addEventListener("pointerdown", down, true);
    doc.addEventListener("pointercancel", released, true);
    doc.addEventListener("focusin", focusIn);
    doc.addEventListener("focusout", focusOut);
    doc.addEventListener("keydown", key, true);
    doc.addEventListener("click", click, true);
    return () => {
      cancel();
      released();
      doc.removeEventListener("pointerover", over);
      doc.removeEventListener("pointerout", out);
      doc.removeEventListener("pointerdown", down, true);
      doc.removeEventListener("pointercancel", released, true);
      doc.removeEventListener("focusin", focusIn);
      doc.removeEventListener("focusout", focusOut);
      doc.removeEventListener("keydown", key, true);
      doc.removeEventListener("click", click, true);
    };
  });

  const anchorRect = (el: HTMLElement) => {
    if (!el.isConnected) queueMicrotask(hide);
    return el.getBoundingClientRect();
  };

  return (
    <Show when={drawn()} keyed>
      {(tip) => (
        <Popover open={shown() === tip} container={document.body}>
          <PopoverContent
            anchor={{ getBoundingClientRect: () => anchorRect(tip.el) }}
            side="top"
            sideOffset={4}
            initialFocus="none"
            finalFocus="none"
            data-tip-panel
            data-delayed={tip.delayed ? "" : undefined}
            aria-hidden="true"
            class={PANEL}
            render={(attrs) => (
              <div {...omit(attrs, "aria-labelledby", "tabindex")} role="tooltip" />
            )}
          >
            {tip.text}
          </PopoverContent>
        </Popover>
      )}
    </Show>
  );
}
