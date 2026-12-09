import Button, { type ButtonProps } from "@cire/ui/button";
import { Popper } from "@kobalte/core/popper";
import { createSignal, type JSX, onCleanup, onMount, Show, splitProps } from "solid-js";
import { Portal } from "solid-js/web";

const PANEL =
  "bg-surface-raised text-text border-border tip-pop z-50 max-w-xs rounded-md border px-2 py-1 text-ui-xs leading-ui-snug shadow-md";

const OPEN_DELAY_MS = 300;
const SKIP_DELAY_MS = 300;

/** An icon-only `Button`, named by `label`, with the label as its tooltip.
 *  `tipDisabled` keeps the name and drops the tooltip, for a control whose
 *  words are on screen at the moment. */
export function IconButton(
  props: Omit<ButtonProps, "aria-label" | "type"> & { label: string; tipDisabled?: boolean },
) {
  const [own, rest] = splitProps(props, ["label", "tipDisabled"]);
  return (
    <Button
      type="button"
      {...rest}
      aria-label={own.label}
      data-tip={own.tipDisabled ? undefined : own.label}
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

/**
 * The page's one tooltip panel. Mount it once.
 *
 * - A mouse or pen resting on a `[data-tip]` opens it after `OPEN_DELAY_MS`,
 *   at once within `SKIP_DELAY_MS` of the last one closing; leaving closes it.
 *   A touch never opens it.
 * - Keyboard focus on one opens it at once; blur closes it. A focus that comes
 *   with a pointer press does not open it.
 * - Escape, a pointer press anywhere, and activating the control (a click, or
 *   Enter and Space, which click) close it — activation usually changes what
 *   the control is, or takes it away.
 * - It closes when its control leaves the page, rather than drifting to a
 *   corner with nothing to point at.
 *
 * The panel portals to `<body>` at `z-50`: inside the shell, a container and
 * so a stacking context of its own, it would paint under the sticky top bar.
 * Kobalte's `Popper` places it, above its control, flipping below when there is
 * no room, and follows the control as the page scrolls.
 *
 * Only an open that waited out `OPEN_DELAY_MS` is marked `data-delayed`, and
 * only that one pops in (`tip-pop`): a keyboard open, and the next tip in a run,
 * show at once.
 */
export function TipLayer() {
  const [shown, setShown] = createSignal<{
    el: HTMLElement;
    text: string;
    delayed: boolean;
  } | null>(null);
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
      setShown({ el, text, delayed });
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

  onMount(() => {
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = tipOf(e.target);
      if (!el || el === shown()?.el || el === pending) return;
      show(el, "pointer", false);
    };
    const out = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = tipOf(e.target);
      if (!el || el.contains(e.relatedTarget as Node | null)) return;
      if (shown() === null) cancel();
      else if (shown()?.el === el && via === "pointer") hide();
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
    doc.addEventListener("keydown", key);
    doc.addEventListener("click", click, true);
    onCleanup(() => {
      cancel();
      released();
      doc.removeEventListener("pointerover", over);
      doc.removeEventListener("pointerout", out);
      doc.removeEventListener("pointerdown", down, true);
      doc.removeEventListener("pointercancel", released, true);
      doc.removeEventListener("focusin", focusIn);
      doc.removeEventListener("focusout", focusOut);
      doc.removeEventListener("keydown", key);
      doc.removeEventListener("click", click, true);
    });
  });

  const anchorRect = (el: HTMLElement) => {
    if (!el.isConnected) queueMicrotask(hide);
    return el.getBoundingClientRect();
  };

  let content: HTMLDivElement | undefined;
  return (
    <Show when={shown()} keyed>
      {(tip) => (
        <Portal>
          <Popper
            anchorRef={() => tip.el}
            getAnchorRect={() => anchorRect(tip.el)}
            contentRef={() => content}
            placement="top"
            gutter={4}
          >
            <Popper.Positioner class="pointer-events-none">
              <div
                ref={content}
                data-tip-panel
                data-delayed={tip.delayed ? "" : undefined}
                role="tooltip"
                aria-hidden="true"
                class={PANEL}
              >
                {tip.text}
              </div>
            </Popper.Positioner>
          </Popper>
        </Portal>
      )}
    </Show>
  );
}
