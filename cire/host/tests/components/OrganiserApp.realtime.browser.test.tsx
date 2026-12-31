import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

const realtime = vi.hoisted(() => ({ base: "" }));
const reportFallback = vi.hoisted(() => vi.fn());
const authFetchMock = vi.hoisted(() => vi.fn());

vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const base = {
    authFetch: (...args: unknown[]) => authFetchMock(...args),
    logout: async () => {},
    sessionError: () => null,
    refresh: async () => null,
    session: () => ({
      osnProfileId: "usr_cohost",
      displayName: "Co Host",
      handle: "cohost",
      email: null,
      avatarUrl: null,
      expiresAt: "2099-01-01T00:00:00Z",
    }),
  };
  const AuthContext = createContext<typeof base | null>(null);
  return {
    AuthContext,
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => useContext(AuthContext) ?? base,
  };
});
vi.mock("@shared/toast", () => ({
  Toaster: () => null,
  toast: { success: () => {}, error: () => {} },
  toasts: () => [],
}));
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    apiUrl: (path: string) => `https://api.test${path}`,
    isAuthExpired: () => false,
    redirectToLogin: () => {},
    signOutToLogin: async () => {},
  };
});
vi.mock("../../src/lib/realtime", () => ({
  weddingTopicUrl: (weddingId: string) =>
    `${realtime.base}/realtime/${encodeURIComponent(`cire:wedding:${weddingId}`)}`,
  reportRealtimeFallback: (outcome: string) => reportFallback(outcome),
}));
const { testNode } = vi.hoisted(() => ({
  testNode: (testId: string, text = ""): HTMLElement => {
    const node = document.createElement("div");
    node.dataset.testid = testId;
    node.textContent = text;
    return node;
  },
}));
vi.mock("../../src/components/WeddingList", () => ({
  default: () => testNode("wedding-list"),
}));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: (props: { weddingId: string }) => testNode("module-shell", props.weddingId),
}));
vi.mock("../../src/components/PreviewInviteButton", () => ({ default: () => null }));
vi.mock("../../src/components/SecurityPanel", () => ({ default: () => null }));

import OrganiserApp from "../../src/components/OrganiserApp";
import {
  __resetVendorsCache,
  peekCachedVendors,
  setCachedVendors,
  type VendorRow,
} from "../../src/lib/vendors-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";

const vendorRow = (weddingId: string): VendorRow => ({
  id: `ven_${weddingId}`,
  weddingId,
  directoryVendorId: null,
  name: "Florist",
  category: "florals",
  status: "researching",
  contactName: "Sam",
  email: "sam@example.com",
  phone: "0400 000 000",
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
});

function listResponse(weddings: { id: string; role?: string }[]) {
  return new Response(
    JSON.stringify({
      weddings: weddings.map((w) => ({
        slug: w.id,
        displayName: w.id,
        role: "editor",
        entitlements: [],
        guestCap: 100,
        ...w,
      })),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

const SIGNAL = JSON.stringify({ topic: "cire:wedding:wed_a", kind: "members-changed", at: 1 });

beforeAll(async () => {
  const { port } = await commands.startRealtimeServer();
  realtime.base = `ws://127.0.0.1:${port}`;
});

afterAll(async () => {
  await commands.stopRealtimeServer();
});

afterEach(async () => {
  cleanup();
  authFetchMock.mockReset();
  reportFallback.mockReset();
  __resetWeddingScope();
  __resetVendorsCache();
  history.replaceState(null, "", window.location.pathname + window.location.search);
  await vi.waitFor(async () => {
    const open = await commands.realtimeSocketCount();
    if (open > 0) throw new Error(`the closed page left ${open} socket(s) open`);
  });
});

async function openRemovableWedding(
  startAs = "editor",
): Promise<{ remove: () => void; narrow: () => void }> {
  history.replaceState(null, "", "#/w/wed_a");
  let removed = false;
  let role = startAs;
  authFetchMock.mockImplementation(async () =>
    listResponse(removed ? [] : [{ id: "wed_a", role }]),
  );
  render(() => <OrganiserApp />);
  await waitFor(() =>
    expect(
      screen.queryByTestId("module-shell") ?? screen.queryByTestId("run-sheet-seat"),
    ).toBeTruthy(),
  );
  if (startAs !== "helper") setCachedVendors("wed_a", [vendorRow("wed_a")]);
  await expect.poll(() => commands.realtimeSocketCount()).toBe(1);
  return { remove: () => (removed = true), narrow: () => (role = "helper") };
}

describe("OrganiserApp — push, in a real browser", () => {
  it("drops a removed co-host's rows from an idle tab, with no interaction", async () => {
    const wedding = await openRemovableWedding();

    wedding.remove();
    await commands.pushRealtime(SIGNAL);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(peekCachedVendors("wed_a")).toBeNull();
    await expect.poll(() => commands.realtimeSocketCount()).toBe(0);
  });

  it("drops a narrowed co-host's rows on a signal and shows the helper's seat", async () => {
    const wedding = await openRemovableWedding();

    wedding.narrow();
    await commands.pushRealtime(SIGNAL);

    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(peekCachedVendors("wed_a")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await commands.realtimeSocketCount()).toBe(1);
  });

  it("returns a removed helper's idle tab to the list, from their own socket", async () => {
    const wedding = await openRemovableWedding("helper");

    wedding.remove();
    await commands.pushRealtime(SIGNAL);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    await expect.poll(() => commands.realtimeSocketCount()).toBe(0);
  });

  it("drops the rows when the hub revokes the socket with 1008 and no signal", async () => {
    const wedding = await openRemovableWedding();

    wedding.remove();
    await commands.dropRealtime(1008);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(peekCachedVendors("wed_a")).toBeNull();
    expect(reportFallback).toHaveBeenCalledWith("refused");
  });

  it("does not reconnect after a 1008 close, even on a wedding it still shows", async () => {
    await openRemovableWedding();

    await commands.dropRealtime(1008);

    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await commands.realtimeSocketCount()).toBe(0);
    expect(screen.getByTestId("module-shell").textContent).toContain("wed_a");
  });

  it("re-reads when the socket is dropped, as on a deploy or an eviction", async () => {
    const wedding = await openRemovableWedding();

    wedding.remove();
    await commands.dropRealtime(4001);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(peekCachedVendors("wed_a")).toBeNull();
  });
});
