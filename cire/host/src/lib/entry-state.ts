import { parseRoute } from "./dashboard-route";
import { clearUpgradeParams, type UpgradeReturn } from "./upgrade-return";

interface EntryState {
  setupDepth?: number;
  setupBelow?: number;
  openedOverSetup?: string[];
  upgradeReturn?: UpgradeReturn;
}

function entryState(): EntryState {
  const state: unknown = history.state;
  return typeof state === "object" && state !== null ? state : {};
}

const here = (): string => window.location.pathname + window.location.search + window.location.hash;

/** How many of setup's own entries lie below this one. */
export function setupDepth(): number {
  const { setupDepth: depth } = entryState();
  return typeof depth === "number" ? depth : 0;
}

/** How many entries lie below this one down to setup's first: for a page opened
 *  over setup while its last wave ran, and 0 for any other. */
export function setupBelow(): number {
  const { setupBelow: below } = entryState();
  return typeof below === "number" ? below : 0;
}

/** The addresses of the pages opened over setup before this one, first to last. */
export function openedOverSetup(): string[] {
  const { openedOverSetup: opened } = entryState();
  return Array.isArray(opened) ? opened : [];
}

/** Forgets both, on an entry come to with no setup running: they are counted from
 *  the page it was opened over, and only while that is up. */
export function forgetSetupBelow(): void {
  const { setupBelow: below, openedOverSetup: opened, ...rest } = entryState();
  if (below === undefined && opened === undefined) return;
  history.replaceState(Object.keys(rest).length > 0 ? rest : null, "");
}

const isAtSetup = (): boolean => {
  const at = parseRoute(window.location.hash);
  return at.view === "weddings" && at.setup !== undefined;
};

/** The return from Stripe this history entry holds, or null. */
export function heldReturn(): UpgradeReturn | null {
  const { upgradeReturn: held } = entryState();
  return typeof held?.weddingId === "string" && held.purchaseId !== undefined ? held : null;
}

/**
 * Takes a return's parameters off the address and holds it in this history
 * entry instead, until {@link dropReturn}. A reload finds it there. The address
 * cannot keep it: every entry pushed after would copy it, and a browser fires no
 * `hashchange` between two entries whose queries differ.
 */
export function holdReturn(found: UpgradeReturn): void {
  history.replaceState(
    { ...entryState(), upgradeReturn: found },
    "",
    clearUpgradeParams(new URL(window.location.href)),
  );
}

/** Lets go of it, once how the payment ended has been said. */
export function dropReturn(): void {
  if (heldReturn() === null) return;
  const { upgradeReturn: _said, ...rest } = entryState();
  history.replaceState(rest, "");
}

/** The state to write with a new address: a pushed entry begins with none, or with
 *  what lies below it where it is opened over setup, and one whose address is
 *  replaced keeps that and the return it holds. */
export function stateFor(mode: "push" | "replace", depth?: number): EntryState | null {
  const below = setupBelow();
  if (mode === "push" && depth === undefined) {
    if (below === 0) return isAtSetup() ? { setupBelow: setupDepth() + 1 } : null;
    return { setupBelow: below + 1, openedOverSetup: [...openedOverSetup(), window.location.hash] };
  }
  const held = mode === "replace" ? heldReturn() : null;
  const over = mode === "replace" && depth === undefined && below > 0;
  if (depth === undefined && held === null && !over) return null;
  return {
    ...(depth === undefined ? undefined : { setupDepth: depth }),
    ...(over ? { setupBelow: below, openedOverSetup: openedOverSetup() } : undefined),
    ...(held ? { upgradeReturn: held } : undefined),
  };
}

/** The address to come back to after signing in. Signing in makes an entry of
 *  its own, so a return this one holds goes back into the address. */
export function addressToResume(): string {
  const held = heldReturn();
  if (!held) return here();
  const url = new URL(window.location.href);
  url.searchParams.set("w", held.weddingId);
  if (held.module) url.searchParams.set("m", held.module);
  if (held.purchaseId !== null) url.searchParams.set("upgrade", held.purchaseId);
  return url.pathname + url.search + url.hash;
}
