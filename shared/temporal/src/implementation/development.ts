import { found, select } from "./select";

/**
 * Vitest and Vite's dev server take this entry (the `development`
 * condition). It reads `globalThis.Temporal` again on every access, so a
 * test that installs Vitest's fake timers, which replace the global, gets
 * the fake.
 */
export const { Temporal, DateTimeFormat } = select(found);
