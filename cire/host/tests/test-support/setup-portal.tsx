import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { expect } from "vitest";

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { FakeApi, said, serve, type World } from "./setup-api";
import { resetViewCaches } from "./view-caches";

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

/** Long enough for the envelope, the seal and the wait for the wave's code. */
export const SEALED_MS = 5_000;

/** Passes as soon as setup's frame hides, or has gone: a wave may still be running,
 *  and the address may still name setup. */
export const setupHasHidden = (timeout = 1_000): Promise<void> =>
  waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull(), { timeout });
