import { render, screen, waitFor } from "@tools/solid-testing";
import { expect } from "vitest";

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetHostsCache } from "../../src/lib/hosts-store";
import { __resetUpgradeStore } from "../../src/lib/upgrade-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { FakeApi, said, serve, type World } from "./setup-api";
import { resetViewCaches } from "./view-caches";

/** Opens the portal at `address` on a history entry of its own, over `world`. */
export function openPortal(address: string, world: Partial<World> = {}): FakeApi {
  const api = serve(new FakeApi(world));
  history.pushState(null, "", address);
  render(() => (
    <div class="@container/frame">
      <OrganiserApp />
    </div>
  ));
  return api;
}

/** Call after `cleanup()`. */
export function resetPortal(): void {
  said.length = 0;
  sessionStorage.clear();
  resetViewCaches();
  __resetHostsCache();
  __resetUpgradeStore();
  __resetWeddingScope();
  history.replaceState(null, "", "/");
}

/** The question setup shows, once it does. */
export const question = (words: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("heading", { level: 1, name: words });

export const hash = (): string => window.location.hash;

export const button = (name: string | RegExp): HTMLElement => screen.getByRole("button", { name });

export const setupIsGone = (): Promise<void> =>
  waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull());
