import type { Intl as SpecIntl, Temporal as Spec } from "temporal-spec";

const runtime = (globalThis as { Temporal?: typeof Spec }).Temporal;

if (runtime === undefined) {
  throw new Error(
    "Temporal is not defined: this Worker runs without the `temporal` compatibility flag. Add it to the Worker's compatibility flags (wiki/shared/dates-and-times.md).",
  );
}

/**
 * workerd's own `Temporal`, the one a Worker with the `temporal`
 * compatibility flag has. This entry imports no polyfill, and a Worker
 * without the flag fails while its modules load, so Cloudflare refuses the
 * upload instead of the first request throwing.
 */
export const Temporal: typeof Spec = runtime;

/** workerd's own `Intl.DateTimeFormat`, which formats its Temporal values. */
export const DateTimeFormat = Intl.DateTimeFormat as typeof SpecIntl.DateTimeFormat;
