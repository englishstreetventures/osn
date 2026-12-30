import { toast, toasts } from "@shared/toast";
import { createEffect, createRoot, flush as flushWrites, runWithOwner } from "solid-js";

import { createSharedSignal } from "./shared-signal";
import { haptic } from "./touch-feedback";

/**
 * How long a delete can be taken back: the undo toast's own dwell. The toast's
 * clock is the window, so it pauses with the toast while the pointer or focus
 * is on it, and a toast held there holds its delete back with it.
 */
export const UNDO_MS = 5000;

const UNDO_TOAST_CLASS = "undo-toast";

export interface UndoableDelete {
  /**
   * The row's name in this helper, unique across lists: `task:<id>`, say. A
   * control in the row carries it as `data-undo-key`, so Undo can hand focus
   * back to it: the ✕, or the row's own button where the row opens.
   */
  key: string;
  /** What the toast says while Undo is offered: `Deleted “Book the venue”`. */
  message: string;
  /**
   * The Undo button's name for a screen reader, which starts with "Undo" and
   * names the row: `Undo deleting “Book the venue”`. Several undo toasts can
   * be up at once, and a list of buttons all called "Undo" says nothing.
   */
  undoName: string;
  /** What a second toast says once Undo has put the row back. */
  restored: string;
  /** Take the row off the screen. Runs at once. */
  hide: () => void;
  /** Put the row back. Runs when Undo is pressed; no DELETE was sent. */
  restore: () => void;
  /**
   * Send the delete. Runs once: when the toast has gone without Undo, or with
   * `keepalive`, so the request outlives the page, as the page is left or a
   * sign-out begins with the toast still up, or at once while one runs.
   */
  commit: (init: { keepalive: boolean }) => Promise<void> | void;
}

interface Pending {
  row: UndoableDelete;
  toastId: string;
  stop: () => void;
}

const pending = new Map<string, Pending>();

const sending = new Map<string, Promise<void>>();

let signingOut = false;

type Arrival = "fade" | "open";

const [arriving, setArriving] = createSharedSignal<ReadonlyMap<string, Arrival>>(new Map());

/**
 * The row is waiting on its toast: hidden, and not yet deleted on the server.
 * A list whose reads are not held back by its own writes filters these out of
 * what it reads, or a read in the window would put the row back.
 */
export function isPendingDelete(key: string): boolean {
  return pending.has(key);
}

/** The row's delete has not been answered: it waits on its toast, or is out. */
export function isDeleting(key: string): boolean {
  return pending.has(key) || sending.has(key);
}

/**
 * The row came back by Undo, or was just added ({@link arrive}) to fade in, and
 * has not finished arriving. Reactive: the row carries the `row-return`
 * animation while this holds, and calls {@link returned} when it ends, so a
 * later rebuild of the row does not fade it in a second time.
 */
export function isReturning(key: string): boolean {
  return arriving().get(key) === "fade";
}

/**
 * The row was just added ({@link arrive}) to open a gap in its list, and has
 * not finished opening it. Reactive, as {@link isReturning} is.
 */
export function isOpening(key: string): boolean {
  return arriving().get(key) === "open";
}

/** Have a row just added come in: fade as one that came back does, or open a
 *  gap in its list and be uncovered in it. Call it before the row is drawn. */
export function arrive(key: string, how: Arrival = "fade"): void {
  setArriving((keys) => new Map(keys).set(key, how));
}

/** The row has finished coming in, either way. */
export function returned(key: string): void {
  if (!arriving().has(key)) return;
  setArriving((keys) => {
    const next = new Map(keys);
    next.delete(key);
    return next;
  });
}

function take(entry: Pending): boolean {
  if (pending.get(entry.row.key) !== entry) return false;
  pending.delete(entry.row.key);
  entry.stop();
  if (pending.size === 0) window.removeEventListener("pagehide", flush);
  return true;
}

function send(row: UndoableDelete, keepalive: boolean): void {
  const sent = Promise.resolve(row.commit({ keepalive })).finally(() => {
    if (sending.get(row.key) === sent) sending.delete(row.key);
  });
  sending.set(row.key, sent);
}

function settle(entry: Pending, keepalive: boolean): void {
  if (take(entry)) send(entry.row, keepalive);
}

const toastElement = (id: string) =>
  document.querySelector<HTMLElement>(`.ui-toast[data-toast-id="${CSS.escape(id)}"]`);

/**
 * Say what was done, with an Undo that stays for {@link UNDO_MS}. Answers the
 * toast's id. `takesFocus` is for a press with no pointer behind it: the toast
 * is past every row, so focus goes to its Undo.
 */
export function offerUndo(offer: {
  message: string;
  /** The Undo button's name, as {@link UndoableDelete.undoName}. */
  undoName: string;
  onUndo: () => void;
  takesFocus: boolean;
}): string {
  const id = toast.success(offer.message, {
    duration: UNDO_MS,
    class: UNDO_TOAST_CLASS,
    action: { label: "Undo", ariaLabel: offer.undoName, onClick: offer.onUndo },
  });
  if (offer.takesFocus)
    queueMicrotask(() =>
      toastElement(id)?.querySelector<HTMLElement>(".ui-toast__action")?.focus(),
    );
  return id;
}

/** Focus is on nothing, or in this toast, so what the toast's Undo puts back may take it. */
export function mayTakeFocusFrom(toastId: string): boolean {
  const active = document.activeElement;
  return !active || active === document.body || !!toastElement(toastId)?.contains(active);
}

const crossOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-undo-key="${CSS.escape(key)}"]`);

function undo(entry: Pending): void {
  if (!take(entry)) return;
  const handBack = mayTakeFocusFrom(entry.toastId);
  arrive(entry.row.key);
  entry.row.restore();
  flushWrites();
  if (handBack) crossOf(entry.row.key)?.focus();
  haptic("commit");
  toast.success(entry.row.restored);
}

function flush(): void {
  for (const entry of pending.values()) {
    settle(entry, true);
    toast.remove(entry.toastId);
  }
}

async function allAnswered(): Promise<void> {
  if (sending.size === 0) return;
  await Promise.allSettled(sending.values());
  return allAnswered();
}

/**
 * See one row's delete through: send it now if it waits on its toast, and wait
 * until it has been answered. Nothing to do when none is waiting or out.
 */
export async function settleDelete(key: string): Promise<void> {
  const entry = pending.get(key);
  if (entry) {
    settle(entry, false);
    toast.remove(entry.toastId);
  }
  await sending.get(key);
}

/**
 * Send every delete still waiting on its toast, and wait until each one on its
 * way has been answered, for `atMostMs` at the longest. A delete sent after the
 * session has ended is refused, so a sign-out calls this first, and one pressed
 * from here on goes at once, with no toast to wait for.
 */
export async function settlePendingDeletes(atMostMs: number): Promise<void> {
  signingOut = true;
  flush();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const longEnough = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, atMostMs);
  });
  await Promise.race([allAnswered(), longEnough]);
  clearTimeout(timer);
}

/** Test-only. */
export function __resetUndoDelete(): void {
  signingOut = false;
}

/**
 * Delete a row so that it can be taken back.
 *
 * Nothing leaves the server until the toast has gone, the page is left or a
 * sign-out begins ({@link settlePendingDeletes}), so Undo needs no request
 * and puts back the very row that was there — its id, and everything that
 * hangs off it (a task's holders, a line's payments, a gift's claims and
 * picture). A re-created row would have none of them.
 *
 * `click` is the ✕'s click. One with no pointer behind it (`detail` 0: Enter
 * or Space, or a screen reader pressing the button) moves focus to the
 * toast's Undo. The toast sits at the end of the page, past every row, and its
 * clock stops while focus is inside it, so a keyboard user reaches Undo and
 * keeps it for as long as they stay there.
 */
export function deleteWithUndo(row: UndoableDelete, click?: MouseEvent): void {
  row.hide();
  haptic("commit");
  if (signingOut) return send(row, true);
  const entry: Pending = { row, toastId: "", stop: () => {} };
  entry.toastId = offerUndo({
    message: row.message,
    undoName: row.undoName,
    onUndo: () => undo(entry),
    takesFocus: click?.detail === 0,
  });
  if (pending.size === 0) window.addEventListener("pagehide", flush);
  pending.set(row.key, entry);
  flushWrites();
  runWithOwner(null, () =>
    createRoot((dispose) => {
      entry.stop = dispose;
      createEffect(
        () => toasts().some((t) => t.id === entry.toastId),
        (up) => {
          if (!up) settle(entry, false);
        },
      );
    }),
  );
}
