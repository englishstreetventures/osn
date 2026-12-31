import { cleanup, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

const realtime = vi.hoisted(() => ({ base: "" }));
const reportFallback = vi.hoisted(() => vi.fn());
const authFetchMock = vi.hoisted(() => vi.fn());
const { listReads, sheetReads } = vi.hoisted(() => {
  const readsOf = (path: string) => {
    let sent = 0;
    let waiting: { count: number; reached: () => void }[] = [];
    return {
      sent: () => sent,
      note(url: unknown) {
        if (!String(url).endsWith(path)) return;
        sent += 1;
        for (const one of waiting) if (one.count <= sent) one.reached();
      },
      reach: (count: number) =>
        new Promise<void>((reached) => {
          if (count <= sent) reached();
          else waiting.push({ count, reached });
        }),
      reset() {
        sent = 0;
        waiting = [];
      },
    };
  };
  return { listReads: readsOf("/organiser/weddings"), sheetReads: readsOf("/run-sheet") };
});

vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const base = {
    authFetch: (...args: unknown[]) => {
      const answer: unknown = authFetchMock(...args);
      listReads.note(args[0]);
      sheetReads.note(args[0]);
      return answer;
    },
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
import { __resetRunSheetCache, runSheetAccessor } from "../../src/lib/run-sheet-store";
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

function listResponse(weddings: { id: string; role?: string; tier?: string }[]) {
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

beforeEach(async () => {
  const { port } = await commands.startRealtimeServer();
  realtime.base = `ws://127.0.0.1:${port}`;
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  authFetchMock.mockReset();
  listReads.reset();
  sheetReads.reset();
  reportFallback.mockReset();
  __resetWeddingScope();
  __resetVendorsCache();
  __resetRunSheetCache();
  history.replaceState(null, "", window.location.pathname + window.location.search);
  await vi.waitFor(async () => {
    const open = await commands.realtimeSocketCount();
    if (open > 0) throw new Error(`the closed page left ${open} socket(s) open`);
  });
  await commands.stopRealtimeServer();
});

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface OpenWedding {
  remove: () => void;
  narrow: () => void;
}

async function openRemovableWedding(startAs = "editor"): Promise<OpenWedding> {
  const wedding = await showRemovableWedding(startAs);
  await expect.poll(() => commands.realtimeSocketCount()).toBe(1);
  await listReads.reach(2);
  await settle(0);
  return wedding;
}

async function showRemovableWedding(startAs = "editor"): Promise<OpenWedding> {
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

describe("OrganiserApp — the live connection's first open", () => {
  it("reads the list once more when the connection first opens, and no more after", async () => {
    await showRemovableWedding();
    await expect.poll(() => commands.realtimeSocketCount()).toBe(1);
    await listReads.reach(2);
    await settle(1_500);
    expect(listReads.sent()).toBe(2);
    expect(screen.getByTestId("module-shell").textContent).toContain("wed_a");
  });

  it("shows the list when the wedding has left it by the first open", async () => {
    await commands.gateRealtime("hold");
    const wedding = await showRemovableWedding();

    wedding.remove();
    await settle(300);
    expect(listReads.sent()).toBe(1);
    await commands.gateRealtime("admit");

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(peekCachedVendors("wed_a")).toBeNull();
    expect(listReads.sent()).toBe(2);
  });

  it("shows the helper's seat when the role is helper by the first open", async () => {
    await commands.gateRealtime("hold");
    const wedding = await showRemovableWedding();

    wedding.narrow();
    await settle(300);
    expect(listReads.sent()).toBe(1);
    await commands.gateRealtime("admit");

    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(peekCachedVendors("wed_a")).toBeNull();
  });
});

describe("OrganiserApp — a connection the hub refuses", () => {
  beforeEach(() => {
    vi.spyOn(Math, "random").mockReturnValue(0);
  });

  it("reads the list when the connection gives up, after six attempts", async () => {
    await commands.gateRealtime("hold");
    const wedding = await showRemovableWedding();

    wedding.remove();
    await settle(300);
    expect(listReads.sent()).toBe(1);
    await commands.gateRealtime("refuse");

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy(), {
      timeout: 10_000,
    });
    expect(await commands.realtimeRefusals()).toBe(6);
    expect(reportFallback.mock.calls).toEqual([["exhausted"]]);
    expect(peekCachedVendors("wed_a")).toBeNull();
    expect(listReads.sent()).toBe(2);
  });

  it("reads the list once for ten weddings opened one after another", async () => {
    await commands.gateRealtime("refuse");
    const ids = Array.from({ length: 10 }, (_, n) => `wed_${n}`);
    const reported: (() => void)[] = [];
    const gaveUp = ids.map((_, n) => new Promise<void>((resolve) => (reported[n] = resolve)));
    reportFallback.mockImplementation(() => reported[reportFallback.mock.calls.length - 1]?.());
    authFetchMock.mockImplementation(async () => listResponse(ids.map((id) => ({ id }))));
    history.replaceState(null, "", "#/w/wed_0");
    render(() => <OrganiserApp />);
    await expect.poll(() => commands.realtimeRefusals(), { timeout: 10_000 }).toBe(6);
    await listReads.reach(2);

    for (const [n, id] of ids.entries()) {
      if (n === 0) continue;
      window.location.hash = `#/w/${id}`;
      await waitFor(() => expect(screen.getByTestId("module-shell").textContent).toBe(id));
      await expect.poll(() => commands.realtimeRefusals()).toBe(6 + n);
      await gaveUp[n];
    }

    await settle(1_500);
    expect(listReads.sent()).toBe(2);
  });
});

describe("OrganiserApp — how much of the run sheet a helper reads", () => {
  async function showSheet() {
    let scope = "full";
    let failing = false;
    const item = (id: string, title: string) => ({ kind: "task", id, title, status: "open" });
    authFetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/run-sheet")
        ? Response.json({
            scope,
            viewerHostId: "whost_h",
            items: [
              item("mine", "Bring the rings"),
              ...(scope === "full" ? [item("other", "Set up the cake table")] : []),
            ],
            people: [],
          })
        : failing
          ? new Response(null, { status: 500 })
          : listResponse([{ id: "wed_a", role: "helper", tier: "gold" }]),
    );
    history.replaceState(null, "", "#/w/wed_a");
    render(() => <OrganiserApp />);
    await screen.findByText("Set up the cake table");
    return { narrow: () => (scope = "own"), failTheList: () => (failing = true) };
  }

  const showsOwnOnly = async () => {
    await waitFor(() => expect(screen.queryByText("Set up the cake table")).toBeNull(), {
      timeout: 10_000,
    });
    expect(screen.getByText("Bring the rings")).toBeTruthy();
  };

  it("follows what they may read by the connection's first open", async () => {
    await commands.gateRealtime("hold");
    const sheet = await showSheet();
    sheet.narrow();
    await commands.gateRealtime("admit");
    await showsOwnOnly();
    expect(await commands.realtimeSocketCount()).toBe(1);
  });

  it("follows what they may read when the connection gives up", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await commands.gateRealtime("hold");
    const sheet = await showSheet();
    sheet.narrow();
    await commands.gateRealtime("refuse");
    await showsOwnOnly();
    expect(await commands.realtimeRefusals()).toBe(6);
  });

  it("follows what they may read when the hub closes the connection for good", async () => {
    await commands.gateRealtime("hold");
    const sheet = await showSheet();
    await commands.gateRealtime("admit");
    await sheetReads.reach(2);
    sheet.narrow();
    await commands.dropRealtime(1008);
    await showsOwnOnly();
    expect(reportFallback).toHaveBeenCalledWith("refused");
  });

  it("keeps the sheet on screen, and reads it no more, when the list read fails", async () => {
    await commands.gateRealtime("hold");
    const sheet = await showSheet();
    sheet.failTheList();
    await commands.gateRealtime("admit");
    await listReads.reach(2);
    await settle(200);
    expect(sheetReads.sent()).toBe(1);
    expect(screen.getByText("Set up the cake table")).toBeTruthy();
  });
});

describe("OrganiserApp — a role that changes while the wedding is open", () => {
  async function openAs(startAs: string) {
    let role = startAs;
    const item = (id: string, title: string) => ({ kind: "task", id, title, status: "open" });
    authFetchMock.mockImplementation(async (url: string) =>
      String(url).endsWith("/run-sheet")
        ? Response.json({
            scope: "own",
            viewerHostId: "whost_h",
            items: [item("mine", "Bring the rings")],
            people: [],
          })
        : listResponse([{ id: "wed_a", role, tier: "gold" }]),
    );
    history.replaceState(null, "", "#/w/wed_a");
    render(() => <OrganiserApp />);
    await screen.findByTestId(startAs === "helper" ? "run-sheet-seat" : "module-shell");
    await expect.poll(() => commands.realtimeSocketCount()).toBe(1);
    await listReads.reach(2);
    return { become: (next: string) => (role = next) };
  }

  it("shows the run sheet's rows to an editor who becomes a helper", async () => {
    const seat = await openAs("editor");
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    seat.become("helper");
    await commands.pushRealtime(SIGNAL);

    await screen.findByTestId("run-sheet-seat");
    expect(await screen.findByText("Bring the rings")).toBeTruthy();
    expect(peekCachedVendors("wed_a")).toBeNull();
  });

  it("opens a dashboard whose stores take a write to a helper who becomes an editor", async () => {
    const seat = await openAs("helper");
    await screen.findByText("Bring the rings");

    seat.become("editor");
    await commands.pushRealtime(SIGNAL);

    await screen.findByTestId("module-shell");
    expect(runSheetAccessor("wed_a")()).toBeNull();
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);
  });

  it("shows the rows again to a helper who becomes an editor and then a helper", async () => {
    const seat = await openAs("helper");
    await screen.findByText("Bring the rings");
    seat.become("editor");
    await commands.pushRealtime(SIGNAL);
    await screen.findByTestId("module-shell");

    seat.become("helper");
    await expect.poll(() => commands.realtimeSocketCount()).toBe(1);
    await commands.pushRealtime(SIGNAL);

    expect(await screen.findByText("Bring the rings")).toBeTruthy();
  });

  it("empties the stores once the wedding is left after the change", async () => {
    const seat = await openAs("helper");
    seat.become("editor");
    await commands.pushRealtime(SIGNAL);
    await screen.findByTestId("module-shell");
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);

    window.location.hash = "#/weddings";

    await screen.findByTestId("wedding-list");
    expect(peekCachedVendors("wed_a")).toBeNull();
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toBeNull();
  });
});
