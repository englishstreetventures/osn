import type { ComponentProps, JSX } from "@solidjs/web";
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
} from "solid-js";

export type ModalProps = Omit<ComponentProps<"dialog">, "open" | "onClose" | "children"> & {
  /** Whether the dialog is showing. Reactive — set it false to close. */
  open: boolean;
  /**
   * Called once for each close. Treat it as the single place that flips `open`
   * back to false.
   *
   * Escape and a backdrop press ask: `Modal` calls `onClose` and plays its exit
   * only if the caller then sets `open` false, in the same handler. A caller
   * that is busy ignores the call and the dialog stays open. A close the caller
   * starts by setting `open` false calls it once the exit has finished. A close
   * the element makes by itself — a `form method="dialog"`, an outside
   * `close()` — calls it at once. Unmounting an open `Modal` calls nothing, and
   * neither does a close that `open` going true again overtakes.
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
  /**
   * Called once the dialog has closed and its exit has finished, after any
   * `onClose` call, for every close whatever started it. Not called when an
   * open `Modal` is unmounted, or is open again by then. A caller that mounts
   * `Modal` only while it is wanted keeps its own `open`, sets it false in
   * `onClose`, and unmounts from here, so the exit plays first.
   */
  afterClose?: () => void;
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
   * `PopoverContent` or `DropdownMenuContent` inside it paints in the top
   * layer and is not clipped where the browser has the Popover API.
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

/* Under reduced motion the panel and its backdrop still fade, on the same
   times, but the panel neither rises nor sinks. Every rule above that moves the
   panel is named here, and this block stays last, so none outranks it. */
@media (prefers-reduced-motion: reduce) {
  .ui-modal,
  .ui-modal[data-closing] {
    transform: none;
    transition-property: opacity;
  }
  @starting-style {
    .ui-modal[open] { transform: none; }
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

const ModalCloseContext = /* @__PURE__ */ createContext<(() => void) | null>(null);

/**
 * Asks the `Modal` it is called inside to close, as Escape and a backdrop
 * press do: `Modal` calls its `onClose` once, and plays the exit if the caller
 * sets `open` false there. For a button inside the body that ends the task —
 * Apply, Done — so the close is announced once, not once by the button and
 * again when the exit ends. Undefined outside a `Modal`.
 */
export function useModalClose(): (() => void) | undefined {
  return useContext(ModalCloseContext) ?? undefined;
}

const EXIT_SLACK_MS = 50;

const OPEN_MODALS: HTMLDialogElement[] = [];

const HELD_INPUT = ["keydown", "pointerdown", "click"] as const;

function focusAutofocus(dialog: HTMLDialogElement): void {
  if (!dialog.open || document.activeElement !== dialog) return;
  dialog.querySelector<HTMLElement>("[autofocus]")?.focus();
}

function leave(dialog: HTMLDialogElement): void {
  const at = OPEN_MODALS.indexOf(dialog);
  if (at !== -1) OPEN_MODALS.splice(at, 1);
}

function exitOf(dialog: HTMLDialogElement): Promise<void> {
  if (typeof dialog.getAnimations !== "function") return Promise.resolve();
  const running = dialog.getAnimations({ subtree: true }).filter((animation) => {
    const end = animation.effect?.getComputedTiming().endTime;
    return animation.timeline === dialog.ownerDocument.timeline && end !== Infinity;
  });
  if (running.length === 0) return Promise.resolve();
  const left = Math.max(
    ...running.map((animation) => {
      const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
      const at = Number(animation.currentTime ?? 0);
      return (end - at) / Math.abs(animation.playbackRate || 1);
    }),
  );
  return Promise.race([
    Promise.allSettled(running.map((animation) => animation.finished)).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, left) + EXIT_SLACK_MS)),
  ]);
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
    "afterClose",
    "frame",
    "presentation",
    "surface",
    "class",
    "children",
  );

  let ref: HTMLDialogElement | undefined;

  injectModalStyle();

  let closingToken = 0;
  let asking = false;
  let announced = false;
  let quiet = false;
  let disposed = false;

  const [rendered, setRendered] = createSignal(untrack(() => props.open));

  createEffect(
    () => props.open,
    (wanted) => {
      const dialog = ref;
      if (!dialog) return;

      if (wanted) {
        closingToken++;
        announced = false;
        const mounted = untrack(rendered);
        setRendered(true);
        dialog.removeAttribute("data-closing");
        if (dialog.open) return;
        open(dialog);
        if (!mounted) queueMicrotask(() => focusAutofocus(dialog));
      } else if (dialog.open) {
        announced = asking;
        void closeWhenAnimationsFinish(dialog);
      }
    },
  );

  function open(dialog: HTMLDialogElement): void {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    leave(dialog);
    OPEN_MODALS.push(dialog);
  }

  function close(dialog: HTMLDialogElement): void {
    if (typeof dialog.close === "function") {
      dialog.close();
      return;
    }
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  }

  function request(dialog: HTMLDialogElement): void {
    if (dialog.hasAttribute("data-closing")) return;
    asking = true;
    try {
      props.onClose();
      flush();
    } finally {
      asking = false;
    }
  }

  async function closeWhenAnimationsFinish(dialog: HTMLDialogElement): Promise<void> {
    const token = ++closingToken;
    dialog.setAttribute("data-closing", "");

    void dialog.offsetHeight;

    await exitOf(dialog);

    if (token !== closingToken || !dialog.isConnected) return;

    dialog.removeAttribute("data-closing");
    if (dialog.open) {
      quiet = announced;
      close(dialog);
    }
    announced = false;
    setRendered(false);
  }

  onSettled(() => {
    const dialog = ref;
    const view = dialog?.ownerDocument.defaultView;
    if (!dialog || !view) return;

    const handleClose = () => {
      const announcedAlready = quiet;
      quiet = false;
      if (dialog.open) return;
      leave(dialog);
      if (disposed) return;
      if (!announcedAlready) props.onClose();
      props.afterClose?.();
    };

    const handleCancel = (event: Event) => {
      if (!event.isTrusted || !event.cancelable || event.defaultPrevented) return;
      event.preventDefault();
      request(dialog);
    };

    const decide = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (!dialog.open) return;
      const home = event.target instanceof Element ? event.target.closest("dialog") : null;
      if (home !== dialog && (home !== null || OPEN_MODALS.at(-1) !== dialog)) return;
      event.preventDefault();
      if (dialog.getAttribute("closedby") === "none") return;
      if (dialog.hasAttribute("data-closing")) return;
      if (!dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) return;
      request(dialog);
    };

    const hold = (event: Event) => {
      if (!dialog.hasAttribute("data-closing")) return;
      event.preventDefault();
      event.stopPropagation();
    };

    const arm = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !dialog.open) return;
      view.removeEventListener("keydown", decide);
      view.addEventListener("keydown", decide, { once: true });
    };

    dialog.addEventListener("close", handleClose);
    dialog.addEventListener("cancel", handleCancel);
    for (const type of HELD_INPUT) dialog.addEventListener(type, hold, { capture: true });
    view.addEventListener("keydown", arm, { capture: true });
    return () => {
      dialog.removeEventListener("close", handleClose);
      dialog.removeEventListener("cancel", handleCancel);
      for (const type of HELD_INPUT) dialog.removeEventListener(type, hold, { capture: true });
      view.removeEventListener("keydown", arm, { capture: true });
      view.removeEventListener("keydown", decide);
    };
  });

  onCleanup(() => {
    disposed = true;
    closingToken++;
    if (ref?.open) close(ref);
    if (ref) leave(ref);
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
        if (!inside) request(event.currentTarget);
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
      <ModalCloseContext value={() => ref && request(ref)}>
        <Show when={rendered()}>{props.children}</Show>
      </ModalCloseContext>
    </dialog>
  );
}
