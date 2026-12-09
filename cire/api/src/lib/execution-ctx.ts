/** The slice of the Workers `ExecutionContext` we depend on. */
interface WaitUntilCtx {
  waitUntil(promise: Promise<unknown>): void;
}

const ctxByRequest = new WeakMap<Request, WaitUntilCtx>();

/** Associate a Workers execution context with the in-flight request. Called by
 *  the top-level Worker `fetch` before dispatching into Elysia. */
export function setExecutionCtx(request: Request, ctx: WaitUntilCtx): void {
  ctxByRequest.set(request, ctx);
}

/**
 * Return a `waitUntil` bound to the request's execution context, or `undefined`
 * when none was registered (unit tests / non-Workers runtimes). Callers that get
 * `undefined` must do the background work inline (e.g. `await`) instead.
 */
export function getWaitUntil(request: Request): ((promise: Promise<unknown>) => void) | undefined {
  const ctx = ctxByRequest.get(request);
  return ctx ? (promise) => ctx.waitUntil(promise) : undefined;
}
