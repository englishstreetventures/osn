import { createSignal } from "solid-js";

import type { Toast, ToastOptions, ToastTone } from "./types";

/**
 * The toast queue.
 *
 * A module-level signal rather than a context, deliberately: `toast.success(…)`
 * is called from event handlers, `catch` blocks and non-component modules all
 * over the apps, none of which sit inside a provider's reactive scope. A
 * context would force every one of those call sites to become a hook.
 *
 * The trade is that there is ONE queue per page. That is what we want — the
 * `<Toaster>` is mounted once at a page root, and a second one rendering the
 * same toasts twice would be a bug, not a feature.
 *
 * Written from anywhere, a cleanup or a component's body included, so the
 * signal takes writes from owned scopes.
 */
const [toasts, setToastsSignal] = createSignal<Toast[]>([], { ownedWrite: true });

export { toasts };

let queue: Toast[] = [];

function setToasts(next: Toast[]) {
  queue = next;
  setToastsSignal(next);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * How long a dismissing toast stays mounted so its exit animation can run.
 * Must stay >= the `--toast-exit-duration` the stylesheet uses; under
 * `prefers-reduced-motion` the animation collapses to ~0 and this just becomes
 * a short delay nobody sees.
 */
export const EXIT_MS = 200;

let seq = 0;
let autoId = 0;

const MAX_QUEUED = 24;

function clearTimer(id: string) {
  const t = timers.get(id);
  if (t !== undefined) {
    clearTimeout(t);
    timers.delete(id);
  }
}

/** Remove immediately, no exit animation. Used once the animation has run. */
export function remove(id: string) {
  clearTimer(id);
  setToasts(queue.filter((t) => t.id !== id));
}

/**
 * Start a toast leaving: mark it `dismissing` so the exit animation plays,
 * then drop it. Idempotent — dismissing an already-dismissing toast is a no-op
 * rather than a second timer racing the first.
 */
export function dismiss(id?: string) {
  if (id === undefined) {
    for (const t of queue) dismiss(t.id);
    return;
  }
  const current = queue.find((t) => t.id === id);
  if (!current || current.dismissing) return;
  clearTimer(id);
  setToasts(queue.map((t) => (t.id === id ? { ...t, dismissing: true } : t)));
  timers.set(
    id,
    setTimeout(() => remove(id), EXIT_MS),
  );
}

function leaving(id: string): boolean {
  return queue.some((t) => t.id === id && t.dismissing);
}

/**
 * (Re)start the auto-dismiss clock for a toast. `Infinity` pins it. Does
 * nothing for a toast that is leaving — see `leaving`.
 */
export function scheduleDismiss(id: string, duration: number) {
  if (leaving(id)) return;
  clearTimer(id);
  if (!Number.isFinite(duration)) return;
  timers.set(
    id,
    setTimeout(() => dismiss(id), duration),
  );
}

/**
 * Stop a toast's clock — hover/focus pauses it, so a toast can be read. Does
 * nothing for a toast that is leaving, whose removal must still run.
 */
export function pause(id: string) {
  if (leaving(id)) return;
  clearTimer(id);
}

/**
 * The dwell a toast gets when it does not ask for one. Long enough to read a
 * sentence, short enough not to nag.
 *
 * It lives here because the STORE owns the clock — see `upsert`. There is
 * deliberately no per-`Toaster` default: two owners of one timer is what made
 * the first cut of this fragile, and the only mount that ever passed one passed
 * exactly this value.
 */
export const DEFAULT_DURATION = 4000;

interface UpsertInput extends ToastOptions {
  tone: ToastTone;
  message: Toast["message"];
}

/**
 * Raise a toast, or update the one already carrying this id.
 *
 * The update path is what makes `toast.promise` work: the same id goes from
 * `loading` to `success` in place, so the user sees one toast change rather
 * than a spinner vanishing and a tick appearing somewhere else in the stack.
 * An update also clears `dismissing`, so re-raising an id mid-exit revives it
 * rather than leaving a zombie that is about to disappear.
 */
export function upsert(input: UpsertInput): string {
  const id = input.id ?? `t${++autoId}`;
  const existing = queue.find((t) => t.id === id);

  if (existing) {
    if (existing.dismissing) clearTimer(id);
    setToasts(
      queue.map((t) => (t.id === id ? { ...input, id, seq: t.seq, dismissing: false } : t)),
    );
  } else {
    const next = [...queue, { ...input, id, seq: ++seq }];
    if (next.length <= MAX_QUEUED) {
      setToasts(next);
    } else {
      const overflow = next.length - MAX_QUEUED;
      const doomed = next.filter((t) => !t.dismissing).slice(0, overflow);
      for (const t of doomed) clearTimer(t.id);
      const drop = new Set(doomed.map((t) => t.id));
      setToasts(next.filter((t) => !drop.has(t.id)));
    }
  }

  scheduleDismiss(id, input.duration ?? DEFAULT_DURATION);
  return id;
}

/** Test seam — drop everything and cancel every timer. */
export function resetToasts() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  setToasts([]);
  seq = 0;
  autoId = 0;
}
