import type { ComponentProps, JSX } from "@solidjs/web";
import { clsx } from "clsx";
import {
  createEffect,
  createMemo,
  createSignal,
  omit,
  onCleanup,
  onSettled,
  Show,
  untrack,
  type Accessor,
} from "solid-js";

export type ModalProps = Omit<ComponentProps<"dialog">, "open" | "onClose" | "children"> & {
  /** Whether the dialog is showing. Reactive — set it false to close. */
  open: boolean;
  /**
   * Called whenever the dialog closes, from any cause: the Escape key, a
   * backdrop click, or a form submit inside it. Treat it as the single place
   * that flips `open` back to false — the element can close itself without
   * asking, so a caller that only clears `open` in its own button handler will
   * fall out of sync with the DOM the first time someone presses Escape.
   */
  onClose: () => void;
  /**
   * The accessible name. Required rather than optional: an unnamed dialog is
   * announced as just "dialog", which tells a screen-reader user that something
   * appeared and nothing about what.
   *
   * Pass `labelledBy` instead when a visible heading already says it, so the two
   * cannot drift.
   */
  label?: string;
  /** `id` of the element naming this dialog — a visible heading, usually. Wins over {@link ModalProps.label}. */
  labelledBy?: string;
  /** Whether clicking the backdrop closes it. Default `true`; turn it off for a dialog with unsaved input. */
  dismissable?: boolean;
  /**
   * The panel is a non-scrolling frame and a child owns the scrollport.
   *
   * The default is the simple shape: the panel itself scrolls and carries the
   * padding. That breaks the moment anything has to stay put while the body
   * moves under it — a close button in the corner, a sticky action bar at the
   * foot — because a child of the scrollport scrolls away with the content, and
   * a `position: sticky` bottom bar resolves its offset against the scrollport
   * rather than its parent. `frame` drops the panel's own padding and overflow
   * so the caller can lay those out itself, and makes it a column flex
   * container, which is what lets the scrolling child shrink under the panel's
   * `max-height` (with its own `min-h-0`).
   *
   * The frame panel clips rather than hides. `overflow: clip` is not a scroll
   * container, so nothing inside it can scroll the dialog itself — which a
   * `hidden` panel accepts from `scrollIntoView` and from focus. A
   * `PopoverContent` inside it paints in the top layer and is not clipped
   * where the browser has the Popover API; a `DropdownMenuContent` is.
   */
  frame?: boolean;
  /**
   * Where the dialog sits and what shape that makes it. See {@link MODAL_PRESENTATION}.
   *
   * Default `centred`.
   */
  presentation?: ModalPresentation;
  /**
   * Which plane the panel is painted on. See {@link MODAL_SURFACE}.
   *
   * Defaults with the presentation: `raised` for `centred`, `surface` for
   * `sheet` and `drawer`.
   */
  surface?: ModalSurface;
  children: JSX.Element;
};

export type ModalPresentation = "centred" | "sheet" | "drawer";

export type ModalSurface = "raised" | "surface" | "ground";

const MODAL_SURFACE = {
  raised: "base:bg-ui-surface-raised",
  surface: "base:bg-ui-surface",
  ground: "base:bg-ui-ground",
} satisfies Readonly<Record<ModalSurface, string>>;

const PRESENTATION_SURFACE = {
  centred: "raised",
  sheet: "surface",
  drawer: "surface",
} satisfies Readonly<Record<ModalPresentation, ModalSurface>>;

const MODAL_PRESENTATION = {
  centred: "base:m-auto base:max-h-[85vh] base:rounded-ui-lg",
  sheet:
    "base:mt-auto base:mb-0 base:max-h-[85dvh] base:rounded-t-ui-sheet base:rounded-b-none " +
    "md:base:m-auto md:base:max-h-[85vh] md:base:rounded-ui-lg",
  drawer:
    "base:my-0 base:mr-0 base:ml-auto base:h-full base:max-h-none base:rounded-none base:border-l",
} satisfies Readonly<Record<ModalPresentation, string>>;

const MODAL_PADDING = {
  centred: "base:p-6",
  sheet: "base:px-6 base:pt-8 base:pb-[max(2.5rem,env(safe-area-inset-bottom))] md:base:pb-10",
  drawer: "base:p-6",
} satisfies Readonly<Record<ModalPresentation, string>>;

const MODAL_STYLE = `
.ui-modal:not([open]) {
  display: none;
}

.ui-modal::backdrop {
  background-color: var(--ui-scrim, rgb(0 0 0 / 0.5));
  opacity: 0;
  /* motion-literal: exit curve */
  transition: opacity var(--ui-modal-exit, 150ms) ease-in;
}
.ui-modal[open]::backdrop {
  opacity: 1;
  /* motion-literal: fade curve */
  transition: opacity var(--ui-modal-enter, 250ms) ease-out;
}
@starting-style {
  .ui-modal[open]::backdrop { opacity: 0; }
}

.ui-modal {
  opacity: 1;
  transform: none;
  transition:
    opacity var(--ui-modal-enter, 250ms) var(--ui-ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    transform var(--ui-modal-enter, 350ms) var(--ui-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}
@starting-style {
  .ui-modal[open] {
    opacity: 0;
    transform: translateY(var(--ui-distance-enter, 24px)) scale(0.98);
  }
}

/* After \`[open]\` in source order, so it wins on equal specificity. This is the
   state \`Modal\` holds the element in while it waits for the exit to finish. */
.ui-modal[data-closing] {
  opacity: 0;
  transform: translateY(var(--ui-distance-exit, 8px)) scale(var(--ui-scale-exit, 0.98));
  /* motion-literal: exit curve */
  transition:
    opacity var(--ui-modal-exit, 150ms) ease-in,
    transform var(--ui-modal-exit, 150ms) ease-in;
}

/* \`[open]\` stays on through the exit, so without this the backdrop holds at
   full strength and drops the moment \`close()\` runs. */
.ui-modal[data-closing]::backdrop {
  opacity: 0;
  /* motion-literal: exit curve */
  transition: opacity var(--ui-modal-exit, 150ms) ease-in;
}

/* Near-zero rather than \`none\`: the exit is awaited, and a transition that was
   never started is one there is nothing to wait for. 1ms keeps the code path
   identical and the motion imperceptible. Every rule above that sets a
   transition is named here, and this block stays last, so none outranks it. */
@media (prefers-reduced-motion: reduce) {
  .ui-modal,
  .ui-modal[open],
  .ui-modal[data-closing],
  .ui-modal::backdrop,
  .ui-modal[open]::backdrop,
  .ui-modal[data-closing]::backdrop {
    transition-duration: 1ms;
  }
}
`;

let styleInjected = false;

function injectModalStyle(): void {
  if (styleInjected || typeof document === "undefined") return;
  const style = document.createElement("style");
  style.dataset.osnModal = "";
  style.textContent = MODAL_STYLE;
  document.head.append(style);
  styleInjected = true;
}

/**
 * Keep the last value a modal's body was built from, so the body survives the
 * modal's own exit.
 *
 * The case: `const [plan, setPlan] = createSignal<Plan | null>(null)`, a modal
 * open when `plan()` is set, and a body that cannot render without it.
 * Confirming sets it null — which closes the modal, correctly, and unmounts the
 * body on the same tick, so what animates away is an empty bordered box.
 *
 * ```tsx
 * const shown = heldWhileClosing(plan);
 * <Modal open={plan() !== null} onClose={() => setPlan(null)} label="…">
 *   <Show when={shown()}>{(p) => <Body plan={p()} />}</Show>
 * </Modal>
 * ```
 *
 * Only needed when the body depends on a value that goes away. A modal whose
 * contents stand on their own needs nothing: `Modal` already holds its children
 * until the exit finishes.
 */
export function heldWhileClosing<T>(
  source: Accessor<T | null | undefined>,
): Accessor<T | undefined> {
  return createMemo<T | undefined>((prev) => source() ?? prev);
}

export function Modal(props: ModalProps) {
  const rest = omit(
    props,
    "open",
    "onClose",
    "label",
    "labelledBy",
    "dismissable",
    "frame",
    "presentation",
    "surface",
    "class",
    "children",
  );

  let ref: HTMLDialogElement | undefined;

  injectModalStyle();

  let closingToken = 0;

  const [rendered, setRendered] = createSignal(untrack(() => props.open));

  createEffect(
    () => props.open,
    (wanted) => {
      const dialog = ref;
      if (!dialog) return;

      if (wanted) {
        closingToken++;
        setRendered(true);
        dialog.removeAttribute("data-closing");
        if (!dialog.open) open(dialog);
      } else if (dialog.open) {
        void closeWhenAnimationsFinish(dialog);
      }
    },
  );

  function open(dialog: HTMLDialogElement): void {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function close(dialog: HTMLDialogElement): void {
    if (typeof dialog.close === "function") {
      dialog.close();
      return;
    }
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  }

  async function closeWhenAnimationsFinish(dialog: HTMLDialogElement): Promise<void> {
    const token = ++closingToken;
    dialog.setAttribute("data-closing", "");

    void dialog.offsetHeight;

    const running =
      typeof dialog.getAnimations === "function"
        ? dialog
            .getAnimations({ subtree: true })
            .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        : [];
    await Promise.allSettled(running.map((a) => a.finished));

    if (token !== closingToken || !dialog.isConnected) return;

    dialog.removeAttribute("data-closing");
    if (dialog.open) close(dialog);
    setRendered(false);
  }

  onSettled(() => {
    const dialog = ref;
    if (!dialog) return;

    const handleClose = () => props.onClose();
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  });

  onCleanup(() => {
    closingToken++;
    if (ref?.open) close(ref);
  });

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      onClick={(event) => {
        if (props.dismissable === false) return;
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom;
        if (!inside) props.onClose();
      }}
      class={clsx(
        "ui-modal",
        "base:w-full base:max-w-ui-sm",
        MODAL_PRESENTATION[props.presentation ?? "centred"],
        MODAL_SURFACE[props.surface ?? PRESENTATION_SURFACE[props.presentation ?? "centred"]],
        "base:border base:border-ui-hairline",
        "base:text-ui-ink base:shadow-[var(--ui-elev-2)]",
        props.frame
          ? "base:flex base:flex-col base:overflow-clip base:p-0"
          : `base:overflow-y-auto ${MODAL_PADDING[props.presentation ?? "centred"]}`,
        props.class,
      )}
      {...rest}
    >
      <Show when={rendered()}>{props.children}</Show>
    </dialog>
  );
}
