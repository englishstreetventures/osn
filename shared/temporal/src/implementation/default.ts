import { formatFor, found } from "./select";

const chosen = found();

/**
 * Browsers, Node and Bun take this entry. It chooses once, when the module
 * loads: the runtime's own `globalThis.Temporal` or the polyfill. A global
 * a page script defines later cannot switch implementations while values
 * from the first are alive.
 */
export const Temporal = chosen;

/** The `DateTimeFormat` that formats {@link Temporal}'s values. */
export const DateTimeFormat = formatFor(chosen);
