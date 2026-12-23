/**
 * Warm a dynamically-imported chunk once the page has loaded and the browser is
 * idle.
 *
 * The invite's unlock sequence (`UnlockReveal.motion`) is imported at the
 * moment it is needed, inside the claim handler, so its network fetch is
 * serialised AFTER the interaction the guest is waiting on. It is on the
 * critical path of a moment that should feel instant, and it already carries a
 * failure branch precisely because that late fetch can fail. The same is true
 * of each `lazy` component the page splits out.
 *
 * Prefetching at idle removes the fetch from the interaction without changing
 * any behaviour: the call sites keep their `await import(...)` (module
 * resolution is cached, so the second import resolves from memory) and keep
 * their fallbacks (a prefetch that failed leaves them exactly as they are
 * today). This is a hint, never a dependency.
 *
 * It waits for the page's `load` event first, when the hero photo and the rest
 * of the page are in, so a warm-up never shares the line with them. A browser
 * with no `requestIdleCallback` (Safari has it off by default) then runs it in
 * the next task.
 *
 * Returns a cancel function for the case where the component unmounts before
 * the callback runs.
 *
 * `load` is generic rather than `() => Promise<unknown>` so a call site keeps
 * the type of what it warms: `TChunk` is inferred from the `import()` handed in
 * (the chunk's own module namespace), never asserted here. Nothing in this file
 * reads the resolved value — the warm-up only cares that the chunk landed — but
 * an `unknown` in the signature would erase the module type on the way in, and
 * a caller that later wants the module back would have no type to recover.
 */
export function prefetchOnIdle<TChunk>(load: () => Promise<TChunk>): () => void {
  if (typeof window === "undefined") return () => {};

  const run = () => {
    void load().catch(() => {});
  };

  let cancel = () => {};
  const whenIdle = () => {
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(run, { timeout: 3000 });
      cancel = () => {
        if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(handle);
      };
      return;
    }
    const timer = window.setTimeout(run, 0);
    cancel = () => window.clearTimeout(timer);
  };

  if (document.readyState === "complete") whenIdle();
  else {
    window.addEventListener("load", whenIdle, { once: true });
    cancel = () => window.removeEventListener("load", whenIdle);
  }
  return () => cancel();
}
