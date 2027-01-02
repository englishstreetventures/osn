import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { expect, vi } from "vitest";

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { FakeApi, said, serve, type World } from "./setup-api";
import { resetViewCaches } from "./view-caches";

// WARNING: a browser marks a cancelled animation's `finished` as handled; happy-dom does not, and the run fails.
const cancel = Animation.prototype.cancel;
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => {});
  cancel.call(this);
};

/** Opens the portal at `address` on a history entry of its own, over `world`, or over
 *  an API that has been told what to answer already. */
export function openPortal(address: string, world: Partial<World> | FakeApi = {}): FakeApi {
  const api = serve(world instanceof FakeApi ? world : new FakeApi(world));
  history.pushState(null, "", address);
  draw();
  return api;
}

const draw = () =>
  render(() => (
    <div class="@container/frame">
      <OrganiserApp />
    </div>
  ));

/** Reloads the page: a new portal on the history entry the browser is at. */
export function reloadPortal(): void {
  cleanup();
  resetCaches();
  draw();
}

function resetCaches(): void {
  resetViewCaches();
  __resetHostsCache();
  __resetUpgradeStore();
  __resetWeddingScope();
}

/** Call after `cleanup()`. */
export function resetPortal(): void {
  said.length = 0;
  sessionStorage.clear();
  resetCaches();
  history.replaceState(null, "", "/");
}

/** The question setup shows, once it does. */
export const question = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("heading", { level: 1, name: words });

export const hash = (): string => window.location.hash;

export const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });

/** The address of one of setup's pages, for the wedding `inSetup` makes. */
export const wed = (page: string): string => `/#/w/wed_a/setup/${page}`;

/** Two frames: what has changed by now is laid out and drawn. */
export async function painted(): Promise<void> {
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
}

/** Comes back to the tab after a minute, and waits until the portal has read its list
 *  again. With a wedding open it reads a second after the return, when no socket has
 *  opened by then: a test that must act sooner needs another trigger. */
export async function readListAgain(api: FakeApi): Promise<void> {
  const before = api.count("GET", /^\/weddings$/);
  const now = epochMilliseconds();
  const wasFaked = vi.isFakeTimers();
  vi.setSystemTime(now + 61_000);
  document.dispatchEvent(new Event("visibilitychange"));
  await waitFor(() => expect(api.count("GET", /^\/weddings$/)).toBeGreaterThan(before), {
    timeout: 5_000,
  });
  if (wasFaked) vi.setSystemTime(now);
  else vi.useRealTimers();
}

/** Long enough for the envelope, the seal and the wait for the wave's code. */
export const SEALED_MS = 5_000;

/** Passes as soon as setup's frame hides, or has gone: a wave may still be running,
 *  and the address may still name setup. */
export const setupHasHidden = (timeout = 1_000): Promise<void> =>
  waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull(), { timeout });
