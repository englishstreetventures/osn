import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authFetchMock = vi.fn<(url: string) => Promise<Response>>();
vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const base = {
    authFetch: (url: string) => authFetchMock(url),
    logout: async () => {},
    refresh: async () => null,
    session: () => ({
      osnProfileId: "usr_owner",
      displayName: "Alex Host",
      handle: "alex",
      email: null,
      avatarUrl: null,
      expiresAt: "2099-01-01T00:00:00Z",
    }),
    sessionError: () => null,
  };
  const AuthContext = createContext<typeof base | null>(null);
  return {
    AuthContext,
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => useContext(AuthContext) ?? base,
  };
});

const said = vi.hoisted(() => [] as { tone: string; text: unknown }[]);
vi.mock("@shared/toast", () => {
  const say = (tone: string) => (text: unknown) => void said.push({ tone, text });
  return {
    Toaster: () => null,
    toast: { success: say("success"), error: say("error"), info: say("info") },
  };
});

vi.mock("@shared/realtime/solid", () => ({ useTopic: () => {} }));
vi.mock("../../src/components/CommandPalette", () => ({ default: () => null }));
vi.mock("../../src/components/setup/Setup", () => ({ default: () => null }));
vi.mock("../../src/components/WeddingList", () => ({
  default: () => <div data-testid="wedding-list" />,
}));
vi.mock("../../src/components/ModuleShell", () => ({
  warmPanel: () => {},
  default: () => <div data-testid="dashboard" />,
}));

import OrganiserApp from "../../src/components/OrganiserApp";
import { __resetUpgradeStore, hasCachedCatalogue, setCatalogue } from "../../src/lib/upgrade-store";

const list = () =>
  new Response(
    JSON.stringify({
      weddings: [
        {
          id: "wed_a",
          slug: "a",
          displayName: "Alice & Bob",
          role: "owner",
          tier: "ivory",
          entitlements: [],
          guestCap: 100,
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );

function comeBack(
  search: string,
  status: string,
  secondList: () => Promise<Response> = async () => list(),
) {
  history.replaceState(null, "", `/${search}`);
  const reads = { purchase: 0, list: 0 };
  authFetchMock.mockImplementation(async (url) => {
    if (url.includes("/upgrade/purchases/")) {
      reads.purchase += 1;
      return new Response(JSON.stringify({ purchase: { status, tier: "gold" } }), { status: 200 });
    }
    reads.list += 1;
    return reads.list === 1 ? list() : secondList();
  });
  render(() => <OrganiserApp />);
  return reads;
}

const PAID = { tone: "success", text: "Upgrade complete — this wedding is on Gold." };
const TO_REGISTRY = "?w=wed_a&m=registry&upgrade=upg_1";

beforeEach(() => {
  authFetchMock.mockReset();
  said.length = 0;
  __resetUpgradeStore();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("OrganiserApp, back from Stripe", () => {
  it.each(["failed", "expired"])("says a payment that %s charged nothing", async (status) => {
    comeBack(TO_REGISTRY, status);
    await pass(0);
    expect(said).toEqual([
      { tone: "error", text: "That payment did not go through. Nothing was charged." },
    ]);
  });

  it("says a payment is still being confirmed only after the last read", async () => {
    const reads = comeBack(TO_REGISTRY, "pending");
    await pass(31_499);
    expect(said).toEqual([]);
    await pass(1);
    expect(reads.purchase).toBe(8);
    expect(said).toEqual([
      {
        tone: "info",
        text: "Your payment is still being confirmed. This page will show it once it is.",
      },
    ]);
  });

  it("says a plan is bought only once the list is read again", async () => {
    let answer!: (res: Response) => void;
    const reads = comeBack(
      TO_REGISTRY,
      "succeeded",
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await pass(0);
    expect(reads.list).toBe(2);
    expect(said).toEqual([]);
    answer(list());
    await pass(0);
    expect(said).toEqual([PAID]);
  });

  it("says a plan is bought when the list cannot be read again", async () => {
    const reads = comeBack(TO_REGISTRY, "succeeded", async () => {
      throw new TypeError("Failed to fetch");
    });
    await pass(0);
    expect(reads.list).toBe(2);
    expect(said).toEqual([PAID]);
  });

  it.each([
    ["succeeded", false],
    ["failed", true],
  ])("keeps the prices it had read only if nothing was bought (%s)", async (status, kept) => {
    setCatalogue("wed_a", { tier: "ivory", upgrades: [] });
    comeBack(TO_REGISTRY, status);
    expect(hasCachedCatalogue("wed_a")).toBe(true);
    await pass(0);
    expect(said).toHaveLength(1);
    expect(hasCachedCatalogue("wed_a")).toBe(kept);
  });

  it("says nothing for a portal that went away while the list was read again", async () => {
    let answer!: (res: Response) => void;
    const reads = comeBack(
      TO_REGISTRY,
      "succeeded",
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await pass(0);
    expect(reads.list).toBe(2);
    cleanup();
    answer(list());
    await pass(0);
    expect(said).toEqual([]);
  });

  it("asks and says nothing more for a portal that went away between two reads", async () => {
    const reads = comeBack(TO_REGISTRY, "pending");
    await pass(0);
    expect(reads.purchase).toBe(1);
    cleanup();
    await pass(60_000);
    expect(reads.purchase).toBe(1);
    expect(said).toEqual([]);
  });
});

describe("OrganiserApp, back from Stripe to a wedding whose setup is finished", () => {
  it("says a paid plan as it does for a module", async () => {
    comeBack("?w=wed_a&m=setup&upgrade=upg_1", "succeeded");
    await pass(0);
    expect(said).toEqual([PAID]);
    expect(window.location.hash).toBe("#/w/wed_a");
    expect(window.location.search).toBe("");
  });

  it("takes a cancel off the address, asks about no purchase and says nothing", async () => {
    const reads = comeBack("?w=wed_a&m=setup&keep=1", "succeeded");
    await pass(60_000);
    expect(window.location.search).toBe("?keep=1");
    expect(reads.purchase).toBe(0);
    expect(said).toEqual([]);
    expect(screen.getByTestId("dashboard")).toBeTruthy();
  });
});
