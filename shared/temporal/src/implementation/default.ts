import { found, select, type Namespace } from "./select";

let chosen: Namespace | undefined;

/**
 * Browsers, Node and Bun take this entry. It chooses at the first access,
 * the runtime's own `globalThis.Temporal` or the polyfill, and keeps that
 * choice, so a global a page script defines later cannot switch
 * implementations while values from the first are alive.
 */
export const { Temporal, DateTimeFormat } = select(() => {
  chosen ??= found();
  return chosen;
});
