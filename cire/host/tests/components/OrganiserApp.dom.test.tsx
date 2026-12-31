import { proseLinkClass } from "@cire/ui/button";
import { LEGAL_ENTITY } from "@shared/legal";
import type { SignalKind } from "@shared/realtime";
import type { SignalEvent, SubscriptionOptions } from "@shared/realtime/client";
import { epochMilliseconds } from "@shared/temporal/now";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from "vitest";

const authFetchMock = vi.fn();
const logoutMock = vi.fn().mockResolvedValue(undefined);
const refreshMock = vi.fn().mockResolvedValue(undefined);
let sessionOverride: (() => unknown) | null = null;
let sessionErrorOverride: (() => "network" | "server" | "rate_limited" | null) | null = null;

vi.mock("@shared/rp-auth/solid", async () => {
  const { createContext, useContext } = await import("solid-js");
  const defaultSession = {
    osnProfileId: "usr_owner",
    displayName: "Alex Host",
    handle: "alex",
    email: null,
    avatarUrl: null,
    expiresAt: "2099-01-01T00:00:00Z",
  };
  const base = {
    authFetch: (...args: unknown[]) => authFetchMock(...args),
    logout: (...args: unknown[]) => logoutMock(...args),
    refresh: (...args: unknown[]) => refreshMock(...args),
    session: () => (sessionOverride ? sessionOverride() : defaultSession),
    sessionError: () => (sessionErrorOverride ? sessionErrorOverride() : null),
  };
  const AuthContext = createContext<typeof base | null>(null);
  return {
    AuthContext,
    AuthProvider: (props: { children: unknown }) => props.children,
    useAuth: () => useContext(AuthContext) ?? base,
  };
});

const toastSuccess = vi.fn();
const toastError = vi.fn();
const toastInfo = vi.fn();
vi.mock("@shared/toast", () => ({
  Toaster: () => null,
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
    info: (...args: unknown[]) => toastInfo(...args),
  },
}));

vi.mock("../../src/lib/api", async () => {
  const { organiserApiMock } = await import("../test-support/mocks");
  return organiserApiMock();
});

vi.mock("../../src/components/WeddingList", () => ({
  default: (props: {
    weddings: { id: string; displayName: string }[];
    deleted?: { id: string }[];
    onSelect: (w: unknown) => void;
    onRestored?: (weddingId: string) => void;
    onRestoreExpired?: (weddingId: string) => void;
  }) => (
    <div data-testid="wedding-list">
      <span data-testid="count">{props.weddings.length}</span>
      <span data-testid="deleted-count">{(props.deleted ?? []).length}</span>
      <span data-testid="deleted-ids">{(props.deleted ?? []).map((w) => w.id).join(",")}</span>
      <button onClick={() => props.onSelect(props.weddings[0])}>select-first</button>
      <button onClick={() => props.onRestored?.(props.deleted![0]!.id)}>
        restore-first-deleted
      </button>
      <button onClick={() => props.onRestoreExpired?.(props.deleted![0]!.id)}>
        expire-first-deleted
      </button>
    </div>
  ),
}));

let shellMounts = 0;
const warmPanelSpy = vi.hoisted(() => vi.fn());
vi.mock("../../src/components/ModuleShell", async () => {
  const { useAuth } = await import("@shared/rp-auth/solid");
  const { useMembersChanged } = await import("../../src/lib/members-changed");
  const { useTasksChanged } = await import("../../src/lib/tasks-changed");
  return {
    warmPanel: (...args: unknown[]) => warmPanelSpy(...args),
    default: (props: {
      weddingId: string;
      canManage: boolean;
      canEdit: boolean;
      module: string;
      sub: string;
      tier: string;
      entitlements: string[];
      hostName?: string;
      onModule: (m: string, sub?: string) => void;
      onSub: (s: string) => void;
      pageEvent?: string;
      onPageEvent?: (eventId: string) => void;
      onWeddingUpdated?: (patch: { displayName: string; slug: string }) => void;
      onWeddingDeleted?: (restoreUntil: string) => void;
      onTierRaised?: (tier: "gold" | "crimson") => void;
      onTierOutdated?: () => void;
      onLeftWedding?: () => void;
      onOwnRoleChanged?: (role: "owner" | "editor" | "viewer" | "helper") => void;
    }) => {
      const { authFetch } = useAuth();
      const membersChanged = useMembersChanged();
      const tasksChanged = useTasksChanged();
      shellMounts += 1;
      const mount = shellMounts;
      return (
        <div
          data-testid="module-shell"
          data-can-manage={String(props.canManage)}
          data-can-edit={String(props.canEdit)}
          data-module={props.module}
          data-sub={props.sub}
          data-tier={props.tier}
          data-entitlements={props.entitlements.join(" ")}
          data-host-name={props.hostName ?? ""}
          data-mount={String(mount)}
          data-members-changed={String(membersChanged())}
          data-tasks-changed={String(tasksChanged())}
          data-page-event={props.pageEvent ?? ""}
        >
          {props.weddingId}
          <button onClick={() => props.onModule("guests")}>go-guests</button>
          <button onClick={() => props.onSub("rsvps")}>go-rsvps</button>
          <button onClick={() => props.onSub("questions")}>go-questions</button>
          <button onClick={() => props.onSub("list")}>go-households</button>
          <button onClick={() => props.onPageEvent?.("evt_2")}>pick-event</button>
          <button onClick={() => props.onModule("invite", "codes")}>go-invite-codes</button>
          <button onClick={() => props.onModule("guests", "codes")}>go-guests-codes</button>
          <button onClick={() => props.onModule("vendors")}>go-vendors</button>
          <button onClick={() => props.onModule("vendors", "index")}>go-vendors-list</button>
          <button
            onClick={() =>
              void authFetch(`https://api.test/api/organiser/weddings/${props.weddingId}/vendors`)
            }
          >
            read-vendors
          </button>
          <button
            onClick={() => props.onWeddingUpdated?.({ displayName: "Renamed", slug: "renamed" })}
          >
            rename
          </button>
          <button onClick={() => props.onWeddingDeleted?.("2026-10-08T12:00:00.000Z")}>
            delete-wedding
          </button>
          <button onClick={() => props.onTierRaised?.("gold")}>redeem-code</button>
          <button onClick={() => props.onTierRaised?.("crimson")}>redeem-crimson-code</button>
          <button onClick={() => props.onTierOutdated?.()}>tier-outdated</button>
          <button onClick={() => props.onLeftWedding?.()}>leave</button>
          <button onClick={() => props.onOwnRoleChanged?.("editor")}>step-down</button>
        </div>
      );
    },
  };
});
vi.mock("../../src/components/PreviewInviteButton", () => ({
  default: () => <div data-testid="preview-button" />,
}));
vi.mock("../../src/components/SecurityPanel", () => ({
  default: () => <div data-testid="security-panel">passkeys</div>,
}));
const topic = vi.hoisted(() => ({
  url: null as null | (() => string | null | undefined),
  onSignal: null as null | ((event: SignalEvent) => void),
  options: null as null | SubscriptionOptions,
}));
vi.mock("@shared/realtime/solid", () => ({
  useTopic: (
    url: () => string | null | undefined,
    onSignal: (event: SignalEvent) => void,
    options?: SubscriptionOptions,
  ) => {
    topic.url = url;
    topic.onSignal = onSignal;
    topic.options = options ?? null;
  },
}));

vi.mock("../../src/components/RunSheetView", async () => {
  const { useMembersChanged } = await import("../../src/lib/members-changed");
  return {
    default: (p: { weddingId: string; tier: string; callerRole: string; canEdit: boolean }) => {
      const membersChanged = useMembersChanged();
      return (
        <div
          data-testid="run-sheet"
          data-wedding={p.weddingId}
          data-tier={p.tier}
          data-role={p.callerRole}
          data-can-edit={String(p.canEdit)}
          data-members-changed={String(membersChanged())}
        />
      );
    },
  };
});

import OrganiserApp from "../../src/components/OrganiserApp";
import { eventTimesChanged } from "../../src/lib/event-times-changed";
import { __resetHostsCache, hasCachedHosts, setFreshHosts } from "../../src/lib/hosts-store";
import { ensureInviteLoaded } from "../../src/lib/invite-store";
import {
  __resetRunSheetCache,
  ensureRunSheetLoaded,
  type RunSheet,
  runSheetAccessor,
} from "../../src/lib/run-sheet-store";
import { __resetTasksCache, hasCachedTasks, setCachedTasks } from "../../src/lib/tasks-store";
import { registerUnsavedGuard } from "../../src/lib/unsaved-guard";
import { pollDelayMs } from "../../src/lib/upgrade-return";
import { hasCachedCatalogue, setCatalogue } from "../../src/lib/upgrade-store";
import {
  __resetVendorsCache,
  peekCachedVendors,
  setCachedVendors,
  type VendorRow,
} from "../../src/lib/vendors-store";
import { __resetWeddingScope } from "../../src/lib/wedding-scope";
import { leaveSpy, redirectSpy, resetOrganiserMocks } from "../test-support/mocks";

const message = (kind: SignalKind): SignalEvent => ({
  reason: "message",
  signal: { topic: "cire:wedding:wed_a", kind, at: epochMilliseconds() },
});

function listResponse(
  weddings: {
    id: string;
    slug: string;
    displayName: string;
    role?: string;
    tier?: string;
    entitlements?: string[];
    guestCap?: number;
    guestDataBound?: unknown;
  }[],
  deleted?: { id: string; slug: string; displayName: string }[],
  status = 200,
) {
  return new Response(
    JSON.stringify({
      weddings: weddings.map((w) => ({
        role: "owner",
        tier: "ivory",
        entitlements: [],
        guestCap: 100,
        ...w,
      })),
      ...(deleted && {
        deleted: deleted.map((w) => ({
          deletedAt: "2026-10-01T12:00:00.000Z",
          restoreUntil: "2026-10-08T12:00:00.000Z",
          ...w,
        })),
      }),
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("OrganiserApp Dashboard", () => {
  beforeEach(() => {
    authFetchMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
    toastInfo.mockReset();
    __resetWeddingScope();
    __resetVendorsCache();
    __resetTasksCache();
    __resetHostsCache();
  });

  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    resetOrganiserMocks();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    topic.url = null;
    topic.onSignal = null;
    topic.options = null;
    history.replaceState(null, "", window.location.pathname + window.location.search);
  });

  it("renders the wedding list once the fetch resolves", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(screen.getByTestId("count").textContent).toBe("1");
  });

  it("writes the theme onto the page as it starts", async () => {
    document.documentElement.removeAttribute("data-theme");
    authFetchMock.mockResolvedValue(listResponse([]));
    render(() => <OrganiserApp />);
    await waitFor(() =>
      expect(document.documentElement.getAttribute("data-theme")).toMatch(/^(light|dark)$/),
    );
  });

  it("draws the account menu while the wedding list is still being read", async () => {
    authFetchMock.mockImplementation(() => new Promise<Response>(() => {}));
    render(() => <OrganiserApp />);
    expect(await screen.findByRole("button", { name: /account menu/i })).toBeTruthy();
    expect(screen.queryByTestId("wedding-list")).toBeNull();
  });

  it("reloads a page the browser restores from its back-forward cache", async () => {
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    const pageshow = (persisted: boolean) =>
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    pageshow(false);
    expect(reload).not.toHaveBeenCalled();
    pageshow(true);
    expect(reload).toHaveBeenCalledTimes(1);
    reload.mockRestore();
  });

  it("says how a Stripe connect ended, once, and strips the word", async () => {
    for (const [outcome, said] of [
      ["connected", toastSuccess],
      ["expired", toastError],
      ["denied", toastInfo],
    ] as const) {
      toastSuccess.mockReset();
      toastError.mockReset();
      toastInfo.mockReset();
      history.replaceState(
        null,
        "",
        `/?keep=1&stripe_connect=${outcome}#/w/wed_a/registry/settings`,
      );
      authFetchMock.mockResolvedValue(
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(said).toHaveBeenCalledTimes(1));
      expect(String(said.mock.calls[0]?.[0])).toMatch(
        outcome === "connected"
          ? /is connected/
          : outcome === "denied"
            ? /didn’t connect/
            : /run out or was already used/,
      );
      expect(window.location.search).toBe("?keep=1");
      expect(window.location.hash).toBe("#/w/wed_a/registry/settings");
      cleanup();
    }
    history.replaceState(null, "", "/");
  });

  it("says nothing about Stripe on an ordinary load", async () => {
    history.replaceState(null, "", "/?keep=1");
    authFetchMock.mockResolvedValue(listResponse([]));
    render(() => <OrganiserApp />);
    await waitFor(() => expect(authFetchMock).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
    history.replaceState(null, "", "/");
  });

  it("shows an error banner when the list fetch fails", async () => {
    authFetchMock.mockResolvedValue(new Response(null, { status: 500 }));
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByText("Could not load weddings (500).")).toBeTruthy());
    expect(screen.queryByTestId("wedding-list")).toBeNull();
  });

  it("fetches the panel the address names as the portal starts", () => {
    window.location.hash = "#/w/wed_1/guests/edit";
    warmPanelSpy.mockReset();
    render(() => <OrganiserApp />);
    expect(warmPanelSpy.mock.calls).toEqual([["guests", "edit"]]);
  });

  describe("the weddings read", () => {
    const WEDDINGS = "https://api.test/api/organiser/weddings";
    const answerWeddings = (answer: () => Promise<Response>) =>
      authFetchMock.mockImplementation((url: unknown) =>
        String(url) === WEDDINGS ? answer() : Promise.resolve(listResponse([])),
      );
    const banner = () => screen.queryByText(/^Could not load weddings/);
    const weddingsAsked = () =>
      authFetchMock.mock.calls.filter(([url]) => String(url) === WEDDINGS).length;

    it("sends a 401 to sign-in, with no banner", async () => {
      answerWeddings(async () => new Response(null, { status: 401 }));
      render(() => <OrganiserApp />);
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText("Loading weddings…")).toBeNull());
      expect(weddingsAsked()).toBe(1);
      expect(banner()).toBeNull();
    });

    it("sends an expired session to sign-in, with no banner", async () => {
      answerWeddings(async () => {
        throw Object.assign(new Error("session ended"), { name: "AuthExpiredError" });
      });
      render(() => <OrganiserApp />);
      await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByText("Loading weddings…")).toBeNull());
      expect(banner()).toBeNull();
    });

    it("names the status the API refused with", async () => {
      answerWeddings(async () => new Response(null, { status: 503 }));
      render(() => <OrganiserApp />);
      await waitFor(() => expect(banner()?.textContent).toBe("Could not load weddings (503)."));
      expect(redirectSpy).not.toHaveBeenCalled();
      expect(screen.queryByTestId("wedding-list")).toBeNull();
    });

    it("asks whether the API is running when the read throws", async () => {
      answerWeddings(async () => {
        throw new TypeError("Failed to fetch");
      });
      render(() => <OrganiserApp />);
      await waitFor(() =>
        expect(banner()?.textContent).toBe("Could not load weddings. Is the API running?"),
      );
      expect(redirectSpy).not.toHaveBeenCalled();
    });

    it("offers a failed read again on Remove my Cire data, then links the weddings this profile holds", async () => {
      history.replaceState(null, "", "/#/remove-data");
      let up = false;
      authFetchMock.mockImplementation(async (url: unknown) => {
        const path = String(url).replace("https://api.test/api/organiser", "");
        if (path === "/weddings") {
          return up
            ? listResponse([
                { id: "wed_a", slug: "a", displayName: "Alice & Bob" },
                { id: "wed_c", slug: "c", displayName: "Cleo & Dan" },
              ])
            : new Response(null, { status: 500 });
        }
        const body =
          path === "/account/removal/preview"
            ? {
                weddings: [
                  {
                    weddingId: "wed_a",
                    name: "Alice & Bob",
                    role: "owner",
                    soleOwner: true,
                    deleted: false,
                  },
                  {
                    weddingId: "wed_b",
                    name: "Rosa & Viktor",
                    role: "owner",
                    soleOwner: true,
                    deleted: false,
                  },
                ],
                more: 0,
                openActions: [
                  { id: "cire:wedding:wed_a", weddingId: "wed_a" },
                  { id: "cire:wedding:wed_b", weddingId: "wed_b" },
                ],
                confirmed: false,
              }
            : { weddings: [], more: 0, confirmed: false };
        return new Response(JSON.stringify(body), {
          headers: { "Content-Type": "application/json" },
        });
      });
      render(() => <OrganiserApp />);
      expect(await screen.findByText("Alice & Bob")).toBeTruthy();
      expect(
        await screen.findByText(/^Cire couldn't check which of these weddings you can open/),
      ).toBeTruthy();
      expect(screen.queryByText(/Another of your Musubi profiles/)).toBeNull();
      expect(screen.queryByRole("link", { name: "Download wedding" })).toBeNull();

      up = true;
      const askedBefore = weddingsAsked();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByText(/^Another of your Musubi profiles owns this/)).toBeTruthy();
      expect(screen.getAllByRole("link", { name: "Download wedding" })).toHaveLength(1);
      expect(screen.queryByText(/^Cire couldn't check which/)).toBeNull();
      expect(weddingsAsked()).toBe(askedBefore + 1);
      history.replaceState(null, "", "/");
    });

    it("draws the list and no banner when the read answers", async () => {
      answerWeddings(async () =>
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("1"));
      expect(banner()).toBeNull();
      expect(redirectSpy).not.toHaveBeenCalled();
    });
  });

  it.each([
    ["the display name", { displayName: "Priya Raman", handle: "priya" }, "Priya Raman"],
    ["the handle, with no display name", { displayName: null, handle: "priya" }, "@priya"],
    ["nothing, with neither", { displayName: null, handle: null }, ""],
  ])("greets the host by %s", async (_, names, greeted) => {
    const signedIn = { osnProfileId: "usr_owner", email: "p@example.test", ...names };
    sessionOverride = () => signedIn;
    onTestFinished(() => {
      sessionOverride = null;
    });
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    fireEvent.click(await screen.findByText("select-first"));
    expect(screen.getByTestId("module-shell").getAttribute("data-host-name")).toBe(greeted);
  });

  it("opens the dashboard for a selected wedding", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").textContent).toContain("wed_a");
    expect(screen.getByTestId("module-shell").getAttribute("data-can-manage")).toBe("true");
    expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("overview");
  });

  it("keeps the cached invite while the tier holds, and drops it once the tier changes", async () => {
    authFetchMock.mockImplementation(async () =>
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    await ensureInviteLoaded("wed_a", async () => ({ frameId: "classic" }) as never);
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));
    const readAgain = vi.fn(async () => ({ frameId: "classic" }) as never);
    await ensureInviteLoaded("wed_a", readAgain);
    expect(readAgain).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("redeem-code"));
    await waitFor(() =>
      expect(screen.getByTestId("module-shell").getAttribute("data-tier")).toBe("gold"),
    );
    await ensureInviteLoaded("wed_a", readAgain);
    expect(readAgain).toHaveBeenCalledTimes(1);
  });

  it("passes editor edit rights (no owner management) through to the module shell", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_c", slug: "c", displayName: "Co-hosted", role: "editor" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").textContent).toContain("wed_c");
    expect(screen.getByTestId("module-shell").getAttribute("data-can-manage")).toBe("false");
    expect(screen.getByTestId("module-shell").getAttribute("data-can-edit")).toBe("true");
  });

  it("passes viewer read-only rights through to the module shell", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_v", slug: "v", displayName: "Viewed", role: "viewer" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").textContent).toContain("wed_v");
    expect(screen.getByTestId("module-shell").getAttribute("data-can-manage")).toBe("false");
    expect(screen.getByTestId("module-shell").getAttribute("data-can-edit")).toBe("false");
    expect(screen.getByText("Viewer")).toBeTruthy();
  });

  it("opens a HELPER onto their seat, not onto a dashboard that would 403", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_h", slug: "h", displayName: "Helped", role: "helper" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(screen.getByTestId("run-sheet-seat")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Run sheet" })).toBeTruthy();
    expect(
      screen.queryByText("The day, hour by hour, and who does what", { ignore: "[hidden]" }),
    ).toBeNull();
    expect(screen.queryByTestId("preview-button")).toBeNull();
  });

  it("gives a helper a nav of one tab, the run sheet, which no plan locks", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([
        { id: "wed_h", slug: "h", displayName: "Helped", role: "helper", tier: "ivory" },
      ]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));

    for (const name of ["Wedding modules", "Main modules"]) {
      const nav = screen.getByRole("navigation", { name });
      const tabs = within(nav).getAllByRole("button");
      expect(tabs).toEqual([within(nav).getByRole("button", { name: "Run sheet" })]);
      expect(tabs[0]!.getAttribute("aria-current")).toBe("page");
      const shown = nav.cloneNode(true) as HTMLElement;
      for (const unseen of shown.querySelectorAll("[hidden]")) unseen.remove();
      expect(shown.textContent).toBe("Run sheet");
    }
    const seat = screen.getByTestId("run-sheet-seat");
    const heading = within(seat).getByRole("heading", { level: 2, name: "Run sheet" });
    expect(heading.classList.contains("sr-only")).toBe(true);
    expect(seat.querySelector("hr")).toBeNull();
  });

  it("lets a helper leave from the run-sheet screen, which drops the wedding", async () => {
    authFetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return new Response(JSON.stringify({ left: true }));
      return listResponse([{ id: "wed_h", slug: "h", displayName: "Helped", role: "helper" }]);
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("run-sheet-seat")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Leave this wedding/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, leave/i }));

    await waitFor(() => expect(screen.getByTestId("count").textContent).toBe("0"));
    expect(screen.queryByTestId("run-sheet-seat")).toBeNull();
    const del = authFetchMock.mock.calls.find(([, init]) => init?.method === "DELETE");
    expect(String(del?.[0])).toBe("https://api.test/api/organiser/weddings/wed_h/hosts/me");
  });

  it("treats a role it has never heard of as the narrowest one, not as an editor", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_x", slug: "x", displayName: "Strange", role: "planner" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(screen.getByTestId("run-sheet-seat")).toBeTruthy();
  });

  it("hands the wedding's tier to the module shell", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_g", slug: "g", displayName: "Golden", tier: "gold" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").getAttribute("data-tier")).toBe("gold");
  });

  it("opens nothing paid for a wedding listed with no tier, whatever keys come with it", async () => {
    authFetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          weddings: [
            {
              id: "wed_l",
              slug: "l",
              displayName: "No tier",
              role: "owner",
              entitlements: ["vendors"],
              guestCap: 1000,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").getAttribute("data-tier")).toBe("ivory");
  });

  it("treats a tier it has never heard of as Ivory, which opens nothing paid", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([
        {
          id: "wed_p",
          slug: "p",
          displayName: "Platinum",
          tier: "platinum",
          entitlements: ["vendors"],
        },
      ]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(screen.getByTestId("module-shell").getAttribute("data-tier")).toBe("ivory");
  });

  it("names the tier bought when a returning purchase has settled, and refreshes the list", async () => {
    history.replaceState(null, "", "/?w=wed_a&m=registry&upgrade=upg_1#/w/wed_a");
    let listReads = 0;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/upgrade/purchases/upg_1")) {
        return new Response(JSON.stringify({ purchase: { status: "succeeded", tier: "gold" } }), {
          status: 200,
        });
      }
      listReads += 1;
      return listResponse([
        {
          id: "wed_a",
          slug: "a",
          displayName: "Alice & Bob",
          tier: listReads > 1 ? "gold" : "ivory",
        },
      ]);
    });
    render(() => <OrganiserApp />);

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Upgrade complete — this wedding is on Gold."),
    );
    expect(listReads).toBe(2);
    await waitFor(() =>
      expect(screen.getByTestId("module-shell").getAttribute("data-tier")).toBe("gold"),
    );
    expect(window.location.search).toBe("");
    toastSuccess.mockReset();
  });

  it("says the upgrade is complete without naming a tier this build does not know", async () => {
    history.replaceState(null, "", "/?w=wed_a&m=registry&upgrade=upg_1");
    let listReads = 0;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/upgrade/purchases/upg_1")) {
        return new Response(
          JSON.stringify({ purchase: { status: "succeeded", tier: "platinum" } }),
          { status: 200 },
        );
      }
      listReads += 1;
      return listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", tier: "gold" }]);
    });
    render(() => <OrganiserApp />);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Upgrade complete."));
    expect(listReads).toBe(2);
    expect(window.location.search).toBe("");
    toastSuccess.mockReset();
  });

  function returnFromStripe(statuses: string[]) {
    history.replaceState(null, "", "/?w=wed_a&m=registry&upgrade=upg_1");
    const reads = { purchase: 0, list: 0 };
    authFetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith("/upgrade/purchases/upg_1")) {
        const status = statuses[Math.min(reads.purchase, statuses.length - 1)];
        reads.purchase += 1;
        if (status === "missing") return new Response("{}", { status: 404 });
        return new Response(JSON.stringify({ purchase: { status, tier: "gold" } }), {
          status: 200,
        });
      }
      if (url.endsWith("/api/organiser/weddings")) reads.list += 1;
      return listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", tier: "ivory" }]);
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    render(() => <OrganiserApp />);
    return reads;
  }

  it.each(["refunding", "auto_refunded", "refund_failed"])(
    "ends the poll on a payment refunded automatically (%s), and says so with a contact address",
    async (status) => {
      const reads = returnFromStripe(["missing", status]);
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(reads.purchase).toBe(1);
        expect(toastError).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(pollDelayMs(0));
        expect(reads.purchase).toBe(2);
        expect(toastError).toHaveBeenCalledTimes(1);
        const [shown, options] = toastError.mock.calls[0] as [HTMLElement, unknown];
        expect(shown.textContent).toBe(
          "Your payment could not upgrade this wedding, so we are refunding it in full. " +
            `Questions? Write to us at ${LEGAL_ENTITY.supportEmail}.`,
        );
        const link = shown.querySelector("a");
        expect(link?.getAttribute("href")).toBe(`mailto:${LEGAL_ENTITY.supportEmail}`);
        expect(link?.textContent).toBe(LEGAL_ENTITY.supportEmail);
        expect(link?.getAttribute("class")).toBe(proseLinkClass());
        expect(options).toEqual({ duration: Number.POSITIVE_INFINITY, dismissible: true });

        await vi.advanceTimersByTimeAsync(pollDelayMs(1));
        expect(reads.purchase).toBe(2);
        expect(toastInfo).not.toHaveBeenCalled();
        expect(toastSuccess).not.toHaveBeenCalled();
        expect(reads.list).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("holds the refund notice until an open modal dialog closes", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    const reads = returnFromStripe(["missing", "auto_refunded"]);
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(pollDelayMs(0));
      expect(reads.purchase).toBe(2);
      expect(toastError).not.toHaveBeenCalled();

      dialog.removeAttribute("open");
      dialog.dispatchEvent(new Event("close"));
      expect(toastError).toHaveBeenCalledTimes(1);
      dialog.dispatchEvent(new Event("close"));
      expect(toastError).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      dialog.remove();
    }
  });

  it("raises no refund notice for a portal that went away while a dialog was open", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    const reads = returnFromStripe(["missing", "auto_refunded"]);
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(pollDelayMs(0));
      expect(reads.purchase).toBe(2);
      cleanup();
      dialog.removeAttribute("open");
      dialog.dispatchEvent(new Event("close"));
      expect(toastError).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      dialog.remove();
    }
  });

  it("ends the poll on a purchase a person refunded, and says it no longer applies", async () => {
    const reads = returnFromStripe(["missing", "refunded"]);
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(reads.purchase).toBe(1);
      expect(toastInfo).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(pollDelayMs(0));
      expect(reads.purchase).toBe(2);
      expect(toastInfo).toHaveBeenCalledWith(
        "That purchase was refunded, so it no longer applies to this wedding.",
      );

      await vi.advanceTimersByTimeAsync(pollDelayMs(1));
      expect(reads.purchase).toBe(2);
      expect(toastInfo).toHaveBeenCalledTimes(1);
      expect(toastError).not.toHaveBeenCalled();
      expect(toastSuccess).not.toHaveBeenCalled();
      expect(reads.list).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens the Security (devices / passkeys) panel from the profile menu", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
    const item = await screen.findByText(/Security & passkeys/i);
    fireEvent.click(item);
    expect(screen.getByTestId("security-panel")).toBeTruthy();
    expect(screen.queryByTestId("wedding-list")).toBeNull();
    expect(window.location.hash).toBe("#/security");

    const back = await waitFor(() => screen.getByRole("button", { name: /All weddings/i }));
    fireEvent.click(back);
    expect(screen.getByTestId("wedding-list")).toBeTruthy();
    expect(screen.queryByTestId("security-panel")).toBeNull();
  });

  it("restores the security view from a #/security deep link on load", async () => {
    history.replaceState(null, "", "#/security");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);

    expect(screen.getByTestId("security-panel")).toBeTruthy();
    expect(screen.queryByTestId("wedding-list")).toBeNull();
  });

  it("signs out from the profile menu", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.pointerDown(screen.getByRole("button", { name: /account menu/i }), { button: 0 });
    const item = await screen.findByText(/Sign out/i);
    fireEvent.click(item);

    await waitFor(() => expect(logoutMock).toHaveBeenCalled());
    await waitFor(() => expect(leaveSpy).toHaveBeenCalled());
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("restores a wedding + module/sub from the URL hash on load (survives a hard refresh)", async () => {
    history.replaceState(null, "", "#/w/wed_a/guests/rsvps");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);

    await waitFor(() => expect(screen.getByTestId("module-shell")).toBeTruthy());
    expect(screen.queryByTestId("wedding-list")).toBeNull();
    expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("guests");
    expect(screen.getByTestId("module-shell").getAttribute("data-sub")).toBe("rsvps");
  });

  it("opens the RSVP page on the event its address names, and keeps the address", async () => {
    history.replaceState(null, "", "#/w/wed_a/guests/rsvps/evt_2");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);

    await waitFor(() => expect(screen.getByTestId("module-shell")).toBeTruthy());
    expect(screen.getByTestId("module-shell").getAttribute("data-page-event")).toBe("evt_2");
    expect(window.location.hash).toBe("#/w/wed_a/guests/rsvps/evt_2");
  });

  it("hands the shell an event named by an address the host changes", async () => {
    history.replaceState(null, "", "#/w/wed_a/guests/rsvps/evt_2");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("module-shell")).toBeTruthy());

    history.replaceState(null, "", "#/w/wed_a/guests/rsvps/evt_3");
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(screen.getByTestId("module-shell").getAttribute("data-page-event")).toBe("evt_3");
  });

  it("writes nothing for an event reported off the RSVP page", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));
    fireEvent.click(screen.getByText("go-guests"));

    fireEvent.click(screen.getByText("pick-event"));
    expect(window.location.hash).toBe("#/w/wed_a/guests");
    expect(screen.getByTestId("module-shell").getAttribute("data-page-event")).toBe("");
  });

  it("writes a chosen RSVP event into the address without a new history entry", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));
    fireEvent.click(screen.getByText("go-guests"));
    fireEvent.click(screen.getByText("go-rsvps"));

    const pushState = vi.spyOn(history, "pushState");
    fireEvent.click(screen.getByText("pick-event"));
    expect(window.location.hash).toBe("#/w/wed_a/guests/rsvps/evt_2");
    expect(screen.getByTestId("module-shell").getAttribute("data-page-event")).toBe("evt_2");
    expect(pushState).not.toHaveBeenCalled();
    pushState.mockRestore();

    fireEvent.click(screen.getByText("go-guests"));
    expect(window.location.hash).toBe("#/w/wed_a/guests");
    expect(screen.getByTestId("module-shell").getAttribute("data-page-event")).toBe("");
  });

  it("keeps the event between RSVPs and Questions, and drops it on another tab", async () => {
    history.replaceState(null, "", "#/w/wed_a/guests/rsvps/evt_2");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("module-shell")).toBeTruthy());

    fireEvent.click(screen.getByText("go-questions"));
    expect(window.location.hash).toBe("#/w/wed_a/guests/questions/evt_2");
    fireEvent.click(screen.getByText("pick-event"));
    fireEvent.click(screen.getByText("go-rsvps"));
    expect(window.location.hash).toBe("#/w/wed_a/guests/rsvps/evt_2");
    fireEvent.click(screen.getByText("go-households"));
    expect(window.location.hash).toBe("#/w/wed_a/guests");
  });

  it("falls back to the list for a #/weddings/:id/:tab address", async () => {
    history.replaceState(null, "", "#/weddings/wed_a/rsvps");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(window.location.hash).toBe("#/weddings");
  });

  it("falls back to the list for a hash naming a wedding the organiser can't load", async () => {
    history.replaceState(null, "", "#/w/wed_missing/invite");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(window.location.hash).toBe("#/weddings");
  });

  it("writes the wedding to the hash when one is opened, and clears it on back", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    fireEvent.click(screen.getByText("select-first"));
    expect(window.location.hash).toBe("#/w/wed_a");

    fireEvent.click(screen.getByText("go-guests"));
    expect(window.location.hash).toBe("#/w/wed_a/guests");
    expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("guests");

    fireEvent.click(screen.getByText("go-rsvps"));
    expect(window.location.hash).toBe("#/w/wed_a/guests/rsvps");
    expect(screen.getByTestId("module-shell").getAttribute("data-sub")).toBe("rsvps");

    fireEvent.click(screen.getByRole("button", { name: /All weddings/i }));
    expect(screen.getByTestId("wedding-list")).toBeTruthy();
    expect(window.location.hash).toBe("#/weddings");
  });

  it.each([
    ["ivory", "#/w/wed_a/vendors/browse"],
    ["gold", "#/w/wed_a/vendors/browse"],
    ["crimson", "#/w/wed_a/vendors"],
  ])("opens Vendors on %s at %s, and its list where the list is asked for", async (tier, hash) => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", tier }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));

    fireEvent.click(screen.getByText("go-vendors"));
    expect(window.location.hash).toBe(hash);

    fireEvent.click(screen.getByText("go-vendors-list"));
    expect(window.location.hash).toBe("#/w/wed_a/vendors");
    expect(shell().getAttribute("data-sub")).toBe("index");
  });

  it("moves to another module's sub in one history entry, never through its default sub", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));

    const pushState = vi.spyOn(history, "pushState");
    const replaceState = vi.spyOn(history, "replaceState");
    fireEvent.click(screen.getByText("go-invite-codes"));

    expect(window.location.hash).toBe("#/w/wed_a/invite/codes");
    expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("invite");
    expect(screen.getByTestId("module-shell").getAttribute("data-sub")).toBe("codes");
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(replaceState).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("go-guests-codes"));
    expect(window.location.hash).toBe("#/w/wed_a/guests");
  });

  it("vetoes navigation while a dirty guard declines, proceeds when accepted", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));
    expect(window.location.hash).toBe("#/w/wed_a");

    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    const unregister = registerUnsavedGuard(() => true);
    try {
      fireEvent.click(screen.getByText("go-guests"));
      expect(confirmSpy).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe("#/w/wed_a");
      expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("overview");

      confirmSpy.mockReturnValue(true);
      fireEvent.click(screen.getByText("go-guests"));
      expect(window.location.hash).toBe("#/w/wed_a/guests");
      expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("guests");

      confirmSpy.mockClear();
      confirmSpy.mockReturnValue(false);
      fireEvent.click(screen.getByText("go-guests"));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(window.location.hash).toBe("#/w/wed_a/guests");
    } finally {
      unregister();
    }
  });

  it("never prompts when the registered guard reports clean", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    fireEvent.click(screen.getByText("select-first"));

    const confirmSpy = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirmSpy);
    const unregister = registerUnsavedGuard(() => false);
    try {
      fireEvent.click(screen.getByText("go-guests"));
      expect(window.location.hash).toBe("#/w/wed_a/guests");
      expect(confirmSpy).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it("re-syncs on a browser Back/Forward style hashchange", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());

    window.location.hash = "#/w/wed_a/invite";
    fireEvent(window, new HashChangeEvent("hashchange"));

    await waitFor(() => expect(screen.getByTestId("module-shell")).toBeTruthy());
    expect(screen.getByTestId("module-shell").getAttribute("data-module")).toBe("invite");
  });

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

  const LIST_URL = "https://api.test/api/organiser/weddings";
  const listCalls = () => authFetchMock.mock.calls.filter(([url]) => url === LIST_URL).length;
  const shell = () => screen.getByTestId("module-shell");

  it("listens on the open wedding's topic, and on nothing from the list", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(topic.url?.()).toMatch(/\/realtime\/cire%3Awedding%3Awed_a$/);

    fireEvent.click(screen.getByRole("button", { name: /All weddings/i }));
    expect(topic.url?.()).toBeNull();
  });

  it("listens for a helper, whose run sheet follows the wedding's changes", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", role: "helper" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
    expect(topic.url?.()).toMatch(/\/realtime\/cire%3Awedding%3Awed_a$/);
  });

  it("opens the dashboard for a helper promoted on a signal, with no click", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let role = "helper";
    authFetchMock.mockImplementation(async () =>
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", role }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());

    role = "viewer";
    topic.onSignal?.(message("members-changed"));

    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(listCalls()).toBe(2);
  });

  it("marks the open wedding's seats stale on members-changed, for the next view that shows them", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setFreshHosts("wed_a", []);
    expect(hasCachedHosts("wed_a")).toBe(true);

    topic.onSignal?.(message("members-changed"));

    await waitFor(() => expect(hasCachedHosts("wed_a")).toBe(false));
  });

  it("tells the open wedding's task views on tasks-changed, without reading the list", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedTasks("wed_a", []);
    expect(hasCachedTasks("wed_a")).toBe(true);

    topic.onSignal?.(message("tasks-changed"));

    await waitFor(() => expect(shell().dataset.tasksChanged).toBe("1"));
    expect(hasCachedTasks("wed_a")).toBe(false);
    expect(shell().dataset.membersChanged).toBe("0");
    expect(authFetchMock).toHaveBeenCalledTimes(1);
  });

  describe("a helper's run sheet", () => {
    const day: RunSheet = { scope: "own", viewerHostId: "whost_h", items: [], people: [] };

    async function helperSeat(listed: () => boolean = () => true) {
      history.replaceState(null, "", "#/w/wed_a");
      authFetchMock.mockImplementation(async () =>
        listResponse(
          listed()
            ? [{ id: "wed_a", slug: "a", displayName: "Alice & Bob", role: "helper", tier: "gold" }]
            : [],
        ),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
      let reads = 0;
      const fetcher = async () => {
        reads += 1;
        return day;
      };
      await ensureRunSheetLoaded("wed_a", fetcher);
      return { fetcher, reads: () => reads };
    }

    afterEach(() => __resetRunSheetCache());

    it("opens a helper onto the run sheet, handed the wedding's tier and no editing", async () => {
      await helperSeat();
      expect((await screen.findByTestId("run-sheet")).dataset).toMatchObject({
        wedding: "wed_a",
        tier: "gold",
        role: "helper",
        canEdit: "false",
      });
      expect(screen.getByRole("button", { name: /Leave this wedding/i })).toBeTruthy();
    });

    it.each([
      ["tasks-changed", message("tasks-changed")],
      ["members-changed", message("members-changed")],
      ["a reconnect", { reason: "reconnected" } as const],
    ])("reads the run sheet again after %s", async (_label, event) => {
      const seat = await helperSeat();
      await ensureRunSheetLoaded("wed_a", seat.fetcher);
      expect(seat.reads()).toBe(1);

      topic.onSignal?.(event);

      await ensureRunSheetLoaded("wed_a", seat.fetcher);
      expect(seat.reads()).toBe(2);
    });

    it("17. tells a helper who opens the export page's address that only an owner can download it", async () => {
      const ownerOnly = () => screen.queryByText(/only an owner can download the whole wedding/i);
      await helperSeat();
      expect(ownerOnly()).toBeNull();
      cleanup();

      history.replaceState(null, "", "#/w/wed_a/settings/hosts");
      render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
      expect(ownerOnly()).toBeNull();
      cleanup();

      history.replaceState(null, "", "#/w/wed_a/settings/export");
      render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
      expect(ownerOnly()).not.toBeNull();
      expect(screen.queryByRole("link", { name: "Co-hosts" })).toBeNull();

      const tab = () =>
        within(screen.getByRole("navigation", { name: "Wedding modules" })).getByRole("button");
      fireEvent.click(tab());
      await waitFor(() => expect(ownerOnly()).toBeNull());
      const [entries, hash] = [history.length, window.location.hash];
      fireEvent.click(tab());
      expect([history.length, window.location.hash]).toEqual([entries, hash]);
      cleanup();

      history.replaceState(null, "", "#/w/wed_a");
      render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
      const [before, at] = [history.length, window.location.hash];
      fireEvent.click(tab());
      expect([history.length, window.location.hash]).toEqual([before, at]);
    });

    it("releases the run sheet when the wedding leaves the helper's list", async () => {
      let listed = true;
      await helperSeat(() => listed);
      expect(runSheetAccessor("wed_a")()).toEqual(day);

      listed = false;
      topic.onSignal?.(message("members-changed"));

      await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
      expect(runSheetAccessor("wed_a")()).toBeNull();
    });
  });

  it("marks a dashboard's run sheet stale on either kind of signal too", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    let reads = 0;
    const fetcher = async () => {
      reads += 1;
      return { scope: "full" as const, viewerHostId: "w", items: [], people: [] };
    };
    await ensureRunSheetLoaded("wed_a", fetcher);
    for (const kind of ["tasks-changed", "members-changed"] as const) {
      topic.onSignal?.(message(kind));
      await ensureRunSheetLoaded("wed_a", fetcher);
    }
    expect(reads).toBe(3);
    __resetRunSheetCache();
  });

  it("tells both kinds of view on a reconnect, which may have missed either", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedTasks("wed_a", []);

    topic.onSignal?.({ reason: "reconnected" });

    await waitFor(() => expect(shell().dataset.tasksChanged).toBe("1"));
    expect(shell().dataset.membersChanged).toBe("1");
    expect(hasCachedTasks("wed_a")).toBe(false);
  });

  it("re-reads the list on a signal and drops a wedding the organiser was removed from", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let removed = false;
    authFetchMock.mockImplementation(async () =>
      listResponse(removed ? [] : [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(listCalls()).toBe(1);

    removed = true;
    topic.onSignal?.(message("members-changed"));

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(listCalls()).toBe(2);
    expect(peekCachedVendors("wed_a")).toBeNull();
  });

  it("tells the open wedding's views its seats may have changed on a signal or a reconnect", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(shell().dataset.membersChanged).toBe("0");

    topic.onSignal?.(message("members-changed"));
    await waitFor(() => expect(shell().dataset.membersChanged).toBe("1"));
    topic.onSignal?.({ reason: "dropped" });
    topic.onSignal?.({ reason: "stopped" });
    await Promise.resolve();
    expect(shell().dataset.membersChanged).toBe("1");
    topic.onSignal?.({ reason: "reconnected" });
    await waitFor(() => expect(shell().dataset.membersChanged).toBe("2"));
  });

  it("re-reads at once on a signal, inside the once-a-minute window", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    topic.onSignal?.({ reason: "reconnected" });
    await waitFor(() => expect(listCalls()).toBe(2));
  });

  it("tells cire-api why when the socket gives up", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(fetchMock).not.toHaveBeenCalled();

    topic.options?.onFallback?.("exhausted");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.test/api/realtime/fallback",
      expect.objectContaining({ method: "POST", body: "exhausted" }),
    );
  });

  it("drops the rows of a wedding the organiser leaves, from a deep link onward", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([
        { id: "wed_a", slug: "a", displayName: "Alice & Bob" },
        { id: "wed_b", slug: "b", displayName: "Bea & Cal" },
      ]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    const firstMount = shell().getAttribute("data-mount");

    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);

    window.location.hash = "#/w/wed_b";
    fireEvent(window, new HashChangeEvent("hashchange"));

    await waitFor(() => expect(shell().textContent).toContain("wed_b"));
    expect(shell().getAttribute("data-mount")).not.toBe(firstMount);
    expect(peekCachedVendors("wed_a")).toBeNull();
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toBeNull();

    setCachedVendors("wed_b", [vendorRow("wed_b")]);
    expect(peekCachedVendors("wed_b")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /All weddings/i }));
    expect(screen.getByTestId("wedding-list")).toBeTruthy();
    expect(peekCachedVendors("wed_b")).toBeNull();

    window.location.hash = "#/w/wed_a";
    fireEvent(window, new HashChangeEvent("hashchange"));
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);
  });

  it("drops a wedding the organiser leaves from the list, the route and the caches", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([
        { id: "wed_a", slug: "a", displayName: "Alice & Bob", role: "editor" },
        { id: "wed_b", slug: "b", displayName: "Bea & Cal", role: "viewer" },
      ]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);

    fireEvent.click(screen.getByText("leave"));

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(screen.getByTestId("count").textContent).toBe("1");
    expect(window.location.hash).not.toContain("wed_a");
    expect(peekCachedVendors("wed_a")).toBeNull();
    expect(listCalls()).toBe(1);
  });

  it("narrows the open dashboard when its owner steps down, without a refetch or a remount", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(shell().getAttribute("data-can-manage")).toBe("true");
    const mount = shell().getAttribute("data-mount");
    const reads = authFetchMock.mock.calls.length;

    fireEvent.click(screen.getByText("step-down"));

    expect(shell().getAttribute("data-can-manage")).toBe("false");
    expect(shell().getAttribute("data-can-edit")).toBe("true");
    expect(shell().getAttribute("data-mount")).toBe(mount);
    expect(authFetchMock.mock.calls.length).toBe(reads);
  });

  it.each([
    ["Gold", [], "gold", "redeem-code", ""],
    ["Gold", ["premium_templates"], "gold", "redeem-code", "premium_templates"],
    ["Crimson", [], "crimson", "redeem-crimson-code", "premium_templates"],
    ["Crimson", ["premium_templates"], "crimson", "redeem-crimson-code", "premium_templates"],
  ])(
    "puts the open wedding on %s, holding %j, the moment a code is redeemed, with no request",
    async (name, entitlements, tier, press, listed) => {
      history.replaceState(null, "", "#/w/wed_a");
      authFetchMock.mockImplementation(async () =>
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", entitlements }]),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().getAttribute("data-tier")).toBe("ivory"));
      const mount = shell().getAttribute("data-mount");
      const requests = authFetchMock.mock.calls.length;

      fireEvent.click(screen.getByText(press));

      expect(shell().getAttribute("data-tier")).toBe(tier);
      expect(shell().getAttribute("data-entitlements")).toBe(listed);
      expect(shell().getAttribute("data-mount")).toBe(mount);
      expect(toastSuccess).toHaveBeenCalledWith(`Code accepted. This wedding is now on ${name}.`);
      expect(authFetchMock).toHaveBeenCalledTimes(requests);
    },
  );

  it("drops the upgrade prices quoted from the old tier when a code is redeemed", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockImplementation(async () =>
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().getAttribute("data-tier")).toBe("ivory"));
    setCatalogue("wed_a", {
      tier: "ivory",
      upgrades: [
        {
          tier: "gold",
          fromTier: "ivory",
          title: "Gold",
          blurb: "…",
          amountMinor: 2900,
          currency: "AUD",
        },
      ],
    });

    fireEvent.click(screen.getByText("redeem-code"));

    expect(hasCachedCatalogue("wed_a")).toBe(false);
  });

  it.each(["gold", "ivory"])(
    "follows the list to %s, up or down, once Settings says the tier is out of date",
    async (now) => {
      history.replaceState(null, "", "#/w/wed_a");
      const before = now === "gold" ? "ivory" : "gold";
      let tier = before;
      authFetchMock.mockImplementation(async () =>
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", tier }]),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().getAttribute("data-tier")).toBe(before));
      const mount = shell().getAttribute("data-mount");
      setCatalogue("wed_a", { tier: "ivory", upgrades: [] });
      tier = now;

      fireEvent.click(screen.getByText("tier-outdated"));

      await waitFor(() => expect(shell().getAttribute("data-tier")).toBe(now));
      expect(listCalls()).toBe(2);
      expect(hasCachedCatalogue("wed_a")).toBe(false);
      expect(shell().getAttribute("data-mount")).toBe(mount);
      expect(toastSuccess).not.toHaveBeenCalled();
    },
  );

  it("keeps the tier it has when the list cannot be read again", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let fail = false;
    authFetchMock.mockImplementation(async () =>
      fail
        ? new Response("{}", { status: 500 })
        : listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().getAttribute("data-tier")).toBe("ivory"));
    const mount = shell().getAttribute("data-mount");
    fail = true;

    fireEvent.click(screen.getByText("tier-outdated"));

    await waitFor(() => expect(listCalls()).toBe(2));
    await new Promise((resolve) => setTimeout(resolve));
    expect(shell().getAttribute("data-tier")).toBe("ivory");
    expect(shell().getAttribute("data-mount")).toBe(mount);
  });

  it("sends an expired session to sign-in when the list is read again", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let expired = false;
    authFetchMock.mockImplementation(async () => {
      if (expired) throw new Error("AuthExpiredError");
      return listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]);
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().getAttribute("data-tier")).toBe("ivory"));
    expect(redirectSpy).not.toHaveBeenCalled();
    expired = true;

    fireEvent.click(screen.getByText("tier-outdated"));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalled());
    expect(shell().getAttribute("data-tier")).toBe("ivory");
  });

  it("keeps the same dashboard when the open wedding is renamed", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    const mount = shell().getAttribute("data-mount");
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    fireEvent.click(screen.getByText("rename"));

    expect(shell().getAttribute("data-mount")).toBe(mount);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);
  });

  it("rechecks the list on a refusal, and drops a wedding the organiser was removed from", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let removed = false;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url === LIST_URL) {
        return listResponse(
          removed ? [] : [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }],
        );
      }
      return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);
    expect(listCalls()).toBe(1);

    removed = true;
    fireEvent.click(screen.getByText("read-vendors"));

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(listCalls()).toBe(2);
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(peekCachedVendors("wed_a")).toBeNull();
  });

  it("drops the rows when a recheck finds the role narrowed to one with no dashboard", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let role = "editor";
    authFetchMock.mockImplementation(async (url: string) => {
      if (url === LIST_URL) {
        return listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", role }]);
      }
      return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    role = "helper";
    fireEvent.click(screen.getByText("read-vendors"));

    await waitFor(() => expect(screen.getByTestId("run-sheet-seat")).toBeTruthy());
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(peekCachedVendors("wed_a")).toBeNull();
  });

  it("keeps the dashboard and its rows when a refusal changes nothing", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockImplementation(async (url: string) =>
      url === LIST_URL
        ? listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", role: "editor" }])
        : new Response(JSON.stringify({ error: "owner_only_fields" }), { status: 403 }),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    const mount = shell().getAttribute("data-mount");
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    fireEvent.click(screen.getByText("read-vendors"));

    await waitFor(() => expect(listCalls()).toBe(2));
    expect(shell().getAttribute("data-mount")).toBe(mount);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);
  });

  it("moves a wedding its owner deleted from the dashboard to the restorable list", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockImplementation(async (url: string) =>
      url === LIST_URL
        ? listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }])
        : new Response("{}", { status: 200 }),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    fireEvent.click(screen.getByText("delete-wedding"));

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(screen.getByTestId("count").textContent).toBe("0");
    expect(screen.getByTestId("deleted-count").textContent).toBe("1");
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(peekCachedVendors("wed_a")).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/restore it .* until/));
  });

  it("rechecks on a wedding_not_found 404, and drops a wedding another owner deleted", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let deleted = false;
    authFetchMock.mockImplementation(async (url: string) => {
      if (url === LIST_URL) {
        return deleted
          ? new Response(
              JSON.stringify({
                weddings: [],
                deleted: [
                  {
                    id: "wed_a",
                    slug: "a",
                    displayName: "Alice & Bob",
                    deletedAt: "2026-10-01T12:00:00.000Z",
                    restoreUntil: "2026-10-08T12:00:00.000Z",
                  },
                ],
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            )
          : listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]);
      }
      return new Response(JSON.stringify({ error: "wedding_not_found" }), { status: 404 });
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    deleted = true;
    fireEvent.click(screen.getByText("read-vendors"));

    await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    expect(listCalls()).toBe(2);
    expect(screen.getByTestId("deleted-count").textContent).toBe("1");
  });

  const deletedA = { id: "wed_a", slug: "a", displayName: "Alice & Bob" };

  it("opens a restored wedding, takes it off the restorable list, and says so", async () => {
    let listReads = 0;
    authFetchMock.mockImplementation(async () => {
      listReads += 1;
      return listReads === 1 ? listResponse([], [deletedA]) : listResponse([deletedA], []);
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("deleted-count").textContent).toBe("1"));

    fireEvent.click(screen.getByText("restore-first-deleted"));

    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    expect(window.location.hash).toBe("#/w/wed_a");
    expect(toastSuccess).toHaveBeenCalledWith("Wedding restored.");
    expect(listReads).toBe(2);

    fireEvent.click(screen.getByRole("button", { name: /All weddings/i }));
    expect(screen.getByTestId("count").textContent).toBe("1");
    expect(screen.getByTestId("deleted-count").textContent).toBe("0");
  });

  it("shows the lists the API answers when they do not yet carry the restored wedding", async () => {
    const deletedC = { id: "wed_c", slug: "c", displayName: "Cal & Dee" };
    const liveB = { id: "wed_b", slug: "b", displayName: "Bea & Cal" };
    let listReads = 0;
    authFetchMock.mockImplementation(async () => {
      listReads += 1;
      return listReads === 1
        ? listResponse([], [deletedA, deletedC])
        : listResponse([liveB], [deletedA]);
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("deleted-ids").textContent).toBe("wed_a,wed_c"));
    const hash = window.location.hash;

    fireEvent.click(screen.getByText("restore-first-deleted"));

    await waitFor(() => expect(screen.getByTestId("deleted-ids").textContent).toBe("wed_a"));
    expect(screen.getByTestId("count").textContent).toBe("1");
    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(window.location.hash).toBe(hash);
    expect(toastSuccess).toHaveBeenCalledWith("Wedding restored.");
  });

  it("sends the organiser to sign-in when the session lapses as the restored list loads", async () => {
    let listReads = 0;
    authFetchMock.mockImplementation(() => {
      listReads += 1;
      return listReads === 1
        ? Promise.resolve(listResponse([], [deletedA]))
        : Promise.reject(new Error("AuthExpiredError"));
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("deleted-count").textContent).toBe("1"));

    fireEvent.click(screen.getByText("restore-first-deleted"));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByTestId("deleted-count").textContent).toBe("1");
  });

  it.each([
    ["refused", () => Promise.resolve(listResponse([deletedA], [], 503))],
    ["lost to the network", () => Promise.reject(new Error("network down"))],
  ])("changes nothing when the list read after a restore is %s", async (_label, failedRead) => {
    let listReads = 0;
    authFetchMock.mockImplementation(() => {
      listReads += 1;
      return listReads === 1 ? Promise.resolve(listResponse([], [deletedA])) : failedRead();
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("deleted-count").textContent).toBe("1"));

    fireEvent.click(screen.getByText("restore-first-deleted"));
    await waitFor(() => expect(listReads).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.queryByTestId("module-shell")).toBeNull();
    expect(screen.getByTestId("count").textContent).toBe("0");
    expect(screen.getByTestId("deleted-count").textContent).toBe("1");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("drops a deleted wedding from the restorable list once its restore window has passed", async () => {
    authFetchMock.mockResolvedValue(
      listResponse([], [deletedA, { id: "wed_c", slug: "c", displayName: "Cal & Dee" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(screen.getByTestId("deleted-ids").textContent).toBe("wed_a,wed_c"));

    fireEvent.click(screen.getByText("expire-first-deleted"));

    expect(screen.getByTestId("deleted-ids").textContent).toBe("wed_c");
    expect(listCalls()).toBe(1);
  });

  it("does not recheck on a 404 for a row inside the wedding", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockImplementation(async (url: string) =>
      url === LIST_URL
        ? listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }])
        : new Response(JSON.stringify({ error: "vendor_not_found" }), { status: 404 }),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    fireEvent.click(screen.getByText("read-vendors"));
    await waitFor(() => expect(authFetchMock.mock.calls.length).toBe(2));
    expect(listCalls()).toBe(1);
  });

  it("does not recheck on a response that is not a refusal", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockImplementation(async (url: string) =>
      url === LIST_URL
        ? listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }])
        : new Response(JSON.stringify({ vendors: [] }), { status: 200 }),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    fireEvent.click(screen.getByText("read-vendors"));
    await waitFor(() => expect(authFetchMock.mock.calls.length).toBe(2));
    expect(listCalls()).toBe(1);
  });

  const BOUND = {
    state: "near",
    reason: "unreadable-date",
    from: "2026-11-30T12:00:00.000Z",
    events: ["Ceremony"],
    eventCount: 1,
  };
  const banner = () => screen.queryByTestId("guest-data-bound");
  const announced = () => banner()?.querySelector('[role="alert"]') ?? null;

  it("shows the guest-data warning there at first paint as a standing note, and announces one a schedule save brings", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let bound: typeof BOUND | undefined = BOUND;
    authFetchMock.mockImplementation(async () =>
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob", guestDataBound: bound }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(banner()).not.toBeNull());
    expect(announced()).toBeNull();

    bound = undefined;
    eventTimesChanged("wed_a");
    await waitFor(() => expect(banner()?.closest("[hidden]")).not.toBeNull());
    expect(banner()!.closest("[inert]")).not.toBeNull();
    expect(listCalls()).toBe(2);

    bound = { ...BOUND, state: "passed", reason: "no-events", events: [], eventCount: 0 };
    eventTimesChanged("wed_a");
    await waitFor(() => expect(announced()).not.toBeNull());
    expect(banner()!.closest("[hidden]")).toBeNull();
    expect(announced()!.textContent).toContain("Cire is deleting this wedding's guest list.");
  });

  it("keeps a schedule save's newer list over an older one a paid upgrade read", async () => {
    history.replaceState(null, "", "/?w=wed_a&m=registry&upgrade=upg_1#/w/wed_a");
    const wedding = { id: "wed_a", slug: "a", displayName: "Alice & Bob" };
    let releaseUpgradeRead: (res: Response) => void = () => {};
    let listReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url.includes("/upgrade/purchases/")) {
        return Promise.resolve(
          new Response(JSON.stringify({ purchase: { status: "succeeded", tier: "gold" } })),
        );
      }
      if (url !== LIST_URL) return Promise.resolve(new Response("{}", { status: 404 }));
      listReads += 1;
      if (listReads === 2) {
        return new Promise<Response>((resolve) => (releaseUpgradeRead = resolve));
      }
      return Promise.resolve(
        listResponse([listReads === 1 ? wedding : { ...wedding, guestDataBound: BOUND }]),
      );
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    await waitFor(() => expect(listReads).toBe(2));
    eventTimesChanged("wed_a");
    await waitFor(() => expect(banner()).not.toBeNull());

    releaseUpgradeRead(listResponse([wedding]));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(banner()!.closest("[hidden]")).toBeNull();
  });

  it("throws away a recheck answer the list was written over, and asks again", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    const wedA = [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }];
    let releaseStale: (res: Response) => void = () => {};
    let listReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== LIST_URL) {
        return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
      }
      listReads += 1;
      if (listReads === 2) return new Promise<Response>((resolve) => (releaseStale = resolve));
      return Promise.resolve(listResponse(wedA));
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    fireEvent.click(screen.getByText("read-vendors"));
    await waitFor(() => expect(listReads).toBe(2));
    fireEvent.click(screen.getByText("rename"));
    releaseStale(listResponse([]));

    await waitFor(() => expect(listReads).toBe(3));
    expect(shell().textContent).toContain("wed_a");
  });

  it("rechecks when the tab comes back into view, at most once a minute", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "Temporal", "performance"] });
    try {
      expect(listCalls()).toBe(1);

      await vi.advanceTimersByTimeAsync(30_000);
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(listCalls()).toBe(1);

      await vi.advanceTimersByTimeAsync(30_000);
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(listCalls()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  function heldList() {
    let answer: (res: Response) => void = () => {};
    const promise = new Promise<Response>((resolve) => (answer = resolve));
    return { promise, answer };
  }

  it.each([
    ["answers 500", () => Promise.resolve(new Response(null, { status: 500 }))],
    ["fails outright", () => Promise.reject(new Error("network down"))],
    [
      "answers without a list",
      () => Promise.resolve(new Response(JSON.stringify({ weddings: null }), { status: 200 })),
    ],
  ])("changes nothing when the recheck %s", async (_label, failedRead) => {
    history.replaceState(null, "", "#/w/wed_a");
    let listReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== LIST_URL) {
        return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
      }
      listReads += 1;
      return listReads === 1
        ? Promise.resolve(listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]))
        : failedRead();
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    const mount = shell().getAttribute("data-mount");
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    fireEvent.click(screen.getByText("read-vendors"));
    await waitFor(() => expect(listReads).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(shell().getAttribute("data-mount")).toBe(mount);
    expect(peekCachedVendors("wed_a")).toHaveLength(1);
    expect(redirectSpy).not.toHaveBeenCalled();
  });

  it("sends the organiser to sign-in when the recheck finds the session gone", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    let listReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== LIST_URL) {
        return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
      }
      listReads += 1;
      return listReads === 1
        ? Promise.resolve(listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]))
        : Promise.reject(new Error("AuthExpiredError"));
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    fireEvent.click(screen.getByText("read-vendors"));

    await waitFor(() => expect(redirectSpy).toHaveBeenCalledTimes(1));
  });

  it("shares one list read between refusals that arrive together", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    const held = heldList();
    let listReads = 0;
    authFetchMock.mockImplementation((url: string) => {
      if (url !== LIST_URL) {
        return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
      }
      listReads += 1;
      return listReads === 1
        ? Promise.resolve(listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]))
        : held.promise;
    });
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));

    for (let i = 0; i < 3; i += 1) fireEvent.click(screen.getByText("read-vendors"));
    await waitFor(() => expect(authFetchMock.mock.calls.length).toBe(5));
    expect(listReads).toBe(2);

    held.answer(listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]));
  });

  it("gives up on a recheck left unanswered, and lets the newest answer win", async () => {
    const start = 1_900_000_000_000;
    vi.setSystemTime(start);
    try {
      history.replaceState(null, "", "#/w/wed_a");
      const wedA = [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }];
      const hung = heldList();
      const newer = heldList();
      let listReads = 0;
      authFetchMock.mockImplementation((url: string) => {
        if (url !== LIST_URL) {
          return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
        }
        listReads += 1;
        if (listReads === 2) return hung.promise;
        if (listReads === 3) return newer.promise;
        return Promise.resolve(listResponse(wedA));
      });
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().textContent).toContain("wed_a"));
      setCachedVendors("wed_a", [vendorRow("wed_a")]);

      fireEvent.click(screen.getByText("read-vendors"));
      await waitFor(() => expect(listReads).toBe(2));

      vi.setSystemTime(start + 31_000);
      fireEvent.click(screen.getByText("read-vendors"));
      await waitFor(() => expect(listReads).toBe(3));

      newer.answer(listResponse([]));
      await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
      expect(peekCachedVendors("wed_a")).toBeNull();

      hung.answer(listResponse(wedA));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.getByTestId("count").textContent).toBe("0");
      expect(screen.queryByTestId("module-shell")).toBeNull();
      expect(peekCachedVendors("wed_a")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the wedding's rows when the organiser opens Security", async () => {
    history.replaceState(null, "", "#/w/wed_a");
    authFetchMock.mockResolvedValue(
      listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
    );
    render(() => <OrganiserApp />);
    await waitFor(() => expect(shell().textContent).toContain("wed_a"));
    setCachedVendors("wed_a", [vendorRow("wed_a")]);

    window.location.hash = "#/security";
    fireEvent(window, new HashChangeEvent("hashchange"));

    await waitFor(() => expect(screen.getByTestId("security-panel")).toBeTruthy());
    expect(peekCachedVendors("wed_a")).toBeNull();
  });

  it("rechecks when the organiser moves within the dashboard, at most once a minute", async () => {
    const start = 1_900_000_000_000;
    vi.setSystemTime(start);
    try {
      history.replaceState(null, "", "#/w/wed_a");
      authFetchMock.mockResolvedValue(
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
      );
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().textContent).toContain("wed_a"));

      vi.setSystemTime(start + 30_000);
      fireEvent.click(screen.getByText("go-guests"));
      expect(listCalls()).toBe(1);

      vi.setSystemTime(start + 61_000);
      fireEvent.click(screen.getByText("go-rsvps"));
      await waitFor(() => expect(listCalls()).toBe(2));
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks again when a refusal comes from a request sent after the check in flight", async () => {
    const start = 1_900_000_000_000;
    vi.setSystemTime(start);
    try {
      history.replaceState(null, "", "#/w/wed_a");
      const wedA = [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }];
      const early = heldList();
      let listReads = 0;
      authFetchMock.mockImplementation((url: string) => {
        if (url !== LIST_URL) {
          return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
        }
        listReads += 1;
        if (listReads === 2) return early.promise;
        return Promise.resolve(listResponse(listReads === 3 ? [] : wedA));
      });
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().textContent).toContain("wed_a"));

      fireEvent.click(screen.getByText("read-vendors"));
      await waitFor(() => expect(listReads).toBe(2));

      vi.setSystemTime(start + 1_000);
      fireEvent.click(screen.getByText("read-vendors"));

      await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
      expect(listReads).toBe(3);
      early.answer(listResponse(wedA));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(screen.queryByTestId("module-shell")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("a push event while a list re-read is in flight", () => {
    const start = 1_900_000_000_000;
    const wedA = [{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }];

    it.each([
      ["members-changed", message("members-changed")],
      ["reconnected", { reason: "reconnected" } as const],
      ["stopped", { reason: "stopped" } as const],
    ] satisfies [string, SignalEvent][])(
      "sends a fresh read for a %s event that arrives after the read started",
      async (_label, event) => {
        vi.setSystemTime(start);
        try {
          history.replaceState(null, "", "#/w/wed_a");
          const early = heldList();
          let listReads = 0;
          authFetchMock.mockImplementation((url: string) => {
            if (url !== LIST_URL) return Promise.resolve(listResponse(wedA));
            listReads += 1;
            if (listReads === 2) return early.promise;
            return Promise.resolve(listResponse(listReads === 3 ? [] : wedA));
          });
          render(() => <OrganiserApp />);
          await waitFor(() => expect(shell().textContent).toContain("wed_a"));
          setCachedVendors("wed_a", [vendorRow("wed_a")]);

          topic.onSignal?.(message("members-changed"));
          await waitFor(() => expect(listReads).toBe(2));

          vi.setSystemTime(start + 1);
          topic.onSignal?.(event);

          await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
          expect(listReads).toBe(3);
          expect(peekCachedVendors("wed_a")).toBeNull();

          early.answer(listResponse(wedA));
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(screen.queryByTestId("module-shell")).toBeNull();
          expect(peekCachedVendors("wed_a")).toBeNull();
        } finally {
          vi.useRealTimers();
        }
      },
    );

    it("lets a dropped socket join the read in flight rather than send another", async () => {
      vi.setSystemTime(start);
      try {
        history.replaceState(null, "", "#/w/wed_a");
        const held = heldList();
        let listReads = 0;
        authFetchMock.mockImplementation((url: string) => {
          if (url !== LIST_URL) return Promise.resolve(listResponse(wedA));
          listReads += 1;
          return listReads === 2 ? held.promise : Promise.resolve(listResponse(wedA));
        });
        render(() => <OrganiserApp />);
        await waitFor(() => expect(shell().textContent).toContain("wed_a"));

        topic.onSignal?.(message("members-changed"));
        await waitFor(() => expect(listReads).toBe(2));
        vi.setSystemTime(start + 1);
        topic.onSignal?.({ reason: "dropped" });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(listReads).toBe(2);

        held.answer(listResponse(wedA));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(listReads).toBe(2);
        expect(shell().textContent).toContain("wed_a");
      } finally {
        vi.useRealTimers();
      }
    });

    it("reads on a dropped socket when no read is in flight", async () => {
      history.replaceState(null, "", "#/w/wed_a");
      authFetchMock.mockResolvedValue(listResponse(wedA));
      render(() => <OrganiserApp />);
      await waitFor(() => expect(shell().textContent).toContain("wed_a"));
      expect(listCalls()).toBe(1);

      topic.onSignal?.({ reason: "dropped" });
      await waitFor(() => expect(listCalls()).toBe(2));
    });
  });

  describe("when the live connection first opens, or never does", () => {
    const wedA = { id: "wed_a", slug: "a", displayName: "Alice & Bob" };
    const MINUTE = 60_000;
    let listed: (typeof wedA)[];
    let failing: boolean;

    beforeEach(() => {
      listed = [wedA];
      failing = false;
      authFetchMock.mockImplementation(async () =>
        failing ? new Response(null, { status: 500 }) : listResponse(listed),
      );
    });
    afterEach(() => vi.useRealTimers());

    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const say = async (reason: "opened" | "stopped" | "unreachable") => {
      topic.onSignal?.({ reason });
      await pass(0);
    };

    async function show(hash: string, shown: string) {
      history.replaceState(null, "", hash);
      const page = render(() => <OrganiserApp />);
      await waitFor(() => expect(screen.getByTestId(shown)).toBeTruthy());
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "Date", "Temporal", "performance"],
      });
      expect(listCalls()).toBe(1);
      return page;
    }

    async function openFromAnOldList() {
      await show("#/weddings", "wedding-list");
      await pass(MINUTE);
      window.location.hash = "#/w/wed_a";
      fireEvent(window, new HashChangeEvent("hashchange"));
      await pass(100);
      expect(shell().textContent).toContain("wed_a");
    }

    it("reads the list on the first open, and tells the dashboard's views nothing", async () => {
      await show("#/w/wed_a", "module-shell");
      await say("opened");
      expect(listCalls()).toBe(2);
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(2);
      expect(shell().dataset.membersChanged).toBe("0");
      expect(shell().dataset.tasksChanged).toBe("0");
    });

    it("reads at once when the connection gives up, then once a minute however many more do", async () => {
      await show("#/w/wed_a", "module-shell");
      await say("unreachable");
      expect(listCalls()).toBe(2);
      for (let n = 1; n < 10; n += 1) {
        await pass(1_000);
        await say("unreachable");
      }
      expect(listCalls()).toBe(2);

      listed = [];
      await pass(MINUTE - 9_000 - 1);
      expect(listCalls()).toBe(2);
      await pass(1);
      expect(listCalls()).toBe(3);
      expect(screen.getByTestId("wedding-list")).toBeTruthy();
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(3);
    });

    it("reads once for a wedding opened from a list over a minute old", async () => {
      await openFromAnOldList();
      expect(listCalls()).toBe(1);
      await say("opened");
      expect(listCalls()).toBe(2);
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(2);
    });

    it("reads a second after such a wedding is opened when no connection has", async () => {
      await openFromAnOldList();
      await pass(899);
      expect(listCalls()).toBe(1);
      await pass(1);
      expect(listCalls()).toBe(2);
    });

    it("reads again each minute until the first open's read is answered", async () => {
      await show("#/w/wed_a", "module-shell");
      failing = true;
      await say("opened");
      expect(listCalls()).toBe(2);
      await pass(MINUTE);
      expect(listCalls()).toBe(3);
      failing = false;
      listed = [];
      await pass(MINUTE);
      expect(listCalls()).toBe(4);
      expect(screen.getByTestId("wedding-list")).toBeTruthy();
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(4);
    });

    it("moves inside such a wedding without a read of its own", async () => {
      await openFromAnOldList();
      fireEvent.click(screen.getByText("go-guests"));
      await pass(100);
      expect(listCalls()).toBe(1);
      await say("opened");
      expect(listCalls()).toBe(2);
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(2);
    });

    it.each(["opened", "stopped"] as const)(
      "lets %s share a signal's read when both come in the same millisecond",
      async (reason) => {
        await show("#/w/wed_a", "module-shell");
        topic.onSignal?.(message("members-changed"));
        await say(reason);
        expect(listCalls()).toBe(2);
        await pass(3 * MINUTE);
        expect(listCalls()).toBe(2);
      },
    );

    it("takes the answer of a newer read that overtook the first open's", async () => {
      await show("#/w/wed_a", "module-shell");
      const early = heldList();
      const newer = heldList();
      authFetchMock.mockImplementationOnce(() => early.promise);
      authFetchMock.mockImplementationOnce(() => newer.promise);
      await say("opened");
      await pass(10);
      topic.onSignal?.(message("members-changed"));
      expect(listCalls()).toBe(3);
      early.answer(listResponse([wedA]));
      await pass(100);
      newer.answer(listResponse([wedA]));
      await pass(3 * MINUTE);
      expect(listCalls()).toBe(3);
    });

    it("reads again a minute after the first open's read has gone unanswered for thirty seconds", async () => {
      await show("#/w/wed_a", "module-shell");
      authFetchMock.mockImplementationOnce(() => new Promise<Response>(() => {}));
      await say("opened");
      listed = [];
      await pass(MINUTE + 30_000 - 1);
      expect(listCalls()).toBe(2);
      await pass(1);
      expect(listCalls()).toBe(3);
      expect(screen.getByTestId("wedding-list")).toBeTruthy();
    });

    it("sends no read for a wedding opened just before the page has gone", async () => {
      const page = await show("#/weddings", "wedding-list");
      await pass(MINUTE);
      window.location.hash = "#/w/wed_a";
      fireEvent(window, new HashChangeEvent("hashchange"));
      await pass(100);
      page.unmount();
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(1);
    });

    it("lets a read that fails after the page has gone be the last", async () => {
      const page = await show("#/w/wed_a", "module-shell");
      failing = true;
      topic.onSignal?.({ reason: "opened" });
      page.unmount();
      await pass(3 * MINUTE);
      expect(listCalls()).toBe(2);
    });

    it("sends nothing once the page has gone", async () => {
      const page = await show("#/w/wed_a", "module-shell");
      await say("unreachable");
      await say("unreachable");
      failing = true;
      topic.onSignal?.({ reason: "opened" });
      page.unmount();
      await pass(2 * MINUTE);
      expect(listCalls()).toBe(3);
    });
  });

  describe("returning to the tab", () => {
    const RETURN = 70_000;
    const wedding = (more: { tier?: string; role?: string } = {}) => [
      { id: "wed_a", slug: "a", displayName: "Alice & Bob", tier: "gold", ...more },
    ];
    const onGold = () => Promise.resolve(listResponse(wedding()));
    const failed = () => new Response(null, { status: 500 });
    const tier = () => shell().getAttribute("data-tier");
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
    const look = () => document.dispatchEvent(new Event("visibilitychange"));
    const reconnect = async () => {
      topic.onSignal?.({ reason: "reconnected" });
      await pass(0);
    };
    const hide = () => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      look();
    };
    const show = () => {
      Reflect.deleteProperty(document, "visibilityState");
      look();
    };
    afterEach(() => {
      vi.useRealTimers();
      Reflect.deleteProperty(document, "visibilityState");
    });

    async function openWedding(
      reread: (read: number) => Promise<Response> = onGold,
      hash = "#/w/wed_a",
    ) {
      history.replaceState(null, "", hash);
      let reads = 0;
      authFetchMock.mockImplementation((url: string) => {
        if (url !== LIST_URL) {
          return Promise.resolve(new Response(JSON.stringify({ error: "x" }), { status: 403 }));
        }
        reads += 1;
        return reads === 1
          ? Promise.resolve(listResponse(wedding({ tier: "ivory" })))
          : reread(reads);
      });
      render(() => <OrganiserApp />);
      await waitFor(() =>
        expect(
          screen.queryByTestId("module-shell") ?? screen.queryByTestId("wedding-list"),
        ).toBeTruthy(),
      );
      vi.useFakeTimers({
        toFake: ["setTimeout", "clearTimeout", "Date", "Temporal", "performance"],
      });
      expect(listCalls()).toBe(1);
    }

    async function returnAfter(ms: number) {
      hide();
      await pass(ms);
      expect(listCalls()).toBe(1);
      show();
      await pass(0);
    }

    it.each([0, 300, 999])(
      "reads once on a return whose socket reopens after %i ms, as it reopens",
      async (gap) => {
        await openWedding();
        await returnAfter(RETURN);
        await pass(gap);
        expect(listCalls()).toBe(1);
        await reconnect();
        expect(listCalls()).toBe(2);
        expect(tier()).toBe("gold");
        await pass(5_000);
        expect(listCalls()).toBe(2);
      },
    );

    it("lets the return join the reconnect's read when it is still out after a second", async () => {
      const reopened = heldList();
      await openWedding(() => reopened.promise);
      await returnAfter(RETURN);
      await pass(300);
      await reconnect();
      await pass(5_000);
      expect(listCalls()).toBe(2);

      reopened.answer(listResponse(wedding()));
      await pass(5_000);
      expect(tier()).toBe("gold");
      expect(listCalls()).toBe(2);
    });

    it("reads a second after the return when no socket has reopened", async () => {
      await openWedding();
      await returnAfter(RETURN);
      await pass(999);
      expect(listCalls()).toBe(1);
      await pass(1);
      expect(listCalls()).toBe(2);
      expect(tier()).toBe("gold");
    });

    it("reads at once on a return to a page with no wedding open", async () => {
      await openWedding(onGold, "#/weddings");
      await returnAfter(RETURN);
      expect(listCalls()).toBe(2);
      await pass(5_000);
      expect(listCalls()).toBe(2);
    });

    it("shows the helper's seat when the role changes between the return and the reconnect", async () => {
      let role = "editor";
      await openWedding(() => Promise.resolve(listResponse(wedding({ role }))));
      await returnAfter(RETURN);
      await pass(60);
      role = "helper";
      await pass(40);
      await reconnect();
      expect(screen.getByTestId("run-sheet-seat")).toBeTruthy();
      expect(screen.queryByTestId("module-shell")).toBeNull();
    });

    it("reads nothing for a return the tab has left again within the second", async () => {
      await openWedding();
      await returnAfter(RETURN);
      await pass(500);
      hide();
      await pass(RETURN);
      expect(listCalls()).toBe(1);
      show();
      await pass(1_000);
      expect(listCalls()).toBe(2);
    });

    it("reads on a reconnect while the return's own read is still out", async () => {
      const returned = heldList();
      await openWedding((read) => (read === 2 ? returned.promise : onGold()));
      await returnAfter(RETURN);
      await pass(1_300);
      expect(listCalls()).toBe(2);
      await reconnect();
      expect(listCalls()).toBe(3);
      expect(tier()).toBe("gold");

      returned.answer(listResponse(wedding({ tier: "ivory" })));
      await pass(0);
      expect(tier()).toBe("gold");
      expect(listCalls()).toBe(3);
    });

    it("reads on a reconnect after the return's read failed", async () => {
      await openWedding((read) => (read === 2 ? Promise.resolve(failed()) : onGold()));
      await returnAfter(RETURN);
      await pass(1_300);
      expect(listCalls()).toBe(2);
      await reconnect();
      expect(listCalls()).toBe(3);
      expect(tier()).toBe("gold");
    });

    it("reads on a reconnect after the list was written locally", async () => {
      await openWedding();
      await returnAfter(RETURN);
      await pass(1_000);
      expect(tier()).toBe("gold");
      fireEvent.click(screen.getByText("rename"));
      await pass(300);
      expect(listCalls()).toBe(2);
      await reconnect();
      expect(listCalls()).toBe(3);
    });

    it("reads on a reconnect more than a second after the return", async () => {
      await openWedding();
      await returnAfter(RETURN);
      await pass(1_001);
      expect(tier()).toBe("gold");
      expect(listCalls()).toBe(2);
      await reconnect();
      expect(listCalls()).toBe(3);
    });

    it("reads nothing when the tab is hidden, however long since the last read", async () => {
      await openWedding();
      await pass(RETURN);
      hide();
      await pass(5_000);
      expect(listCalls()).toBe(1);
    });

    it("reads on a reconnect after a return too soon to read", async () => {
      await openWedding();
      await returnAfter(30_000);
      await pass(300);
      expect(listCalls()).toBe(1);
      await reconnect();
      expect(listCalls()).toBe(2);
    });

    it.each([
      ["fails", () => Promise.resolve(failed()), 60_000],
      ["is never answered", () => new Promise<Response>(() => {}), 90_000],
    ] as const)("reads again when a reconnect's read %s", async (_how, bad, wait) => {
      await openWedding((read) => (read === 2 ? bad() : onGold()));
      await returnAfter(RETURN);
      await reconnect();
      await pass(wait - 1);
      expect(listCalls()).toBe(2);
      await pass(1);
      expect(listCalls()).toBe(3);
      expect(tier()).toBe("gold");
      await pass(5 * 60_000);
      expect(listCalls()).toBe(3);
    });

    it.each([
      ["fails", () => Promise.resolve(failed()), 60_000],
      ["is never answered", () => new Promise<Response>(() => {}), 90_000],
    ] as const)("reads again when a signal's read %s", async (_how, bad, wait) => {
      await openWedding((read) => (read === 2 ? bad() : onGold()));
      topic.onSignal?.(message("members-changed"));
      await pass(wait - 1);
      expect(listCalls()).toBe(2);
      await pass(1);
      expect(listCalls()).toBe(3);
      expect(tier()).toBe("gold");
    });

    it("reads again when the return's own read fails and no socket opens", async () => {
      await openWedding((read) => (read === 2 ? Promise.resolve(failed()) : onGold()));
      await returnAfter(RETURN);
      await pass(1_000);
      expect(listCalls()).toBe(2);
      await pass(60_000);
      expect(listCalls()).toBe(3);
      expect(tier()).toBe("gold");
    });

    it("tells a helper's run sheet once on a reconnect, and not on a return's own read", async () => {
      await openWedding(() => Promise.resolve(listResponse(wedding({ role: "helper" }))));
      await reconnect();
      const sheet = await vi.waitFor(() => screen.getByTestId("run-sheet"));
      const told = Number(sheet.dataset.membersChanged);
      await reconnect();
      await pass(1_000);
      expect(sheet.dataset.membersChanged).toBe(String(told + 1));

      hide();
      await pass(RETURN);
      show();
      await pass(1_000);
      expect(listCalls()).toBe(4);
      expect(sheet.dataset.membersChanged).toBe(String(told + 1));
    });

    it("reads on a reconnect when the read in flight started before the return", async () => {
      const hidden = heldList();
      await openWedding((read) => (read === 2 ? hidden.promise : onGold()));
      await pass(RETURN - 1_000);
      fireEvent.click(screen.getByText("read-vendors"));
      await pass(1_000);
      expect(listCalls()).toBe(2);
      show();
      await pass(300);
      expect(listCalls()).toBe(2);
      await reconnect();
      expect(listCalls()).toBe(3);

      hidden.answer(listResponse(wedding({ tier: "ivory" })));
      await pass(1_000);
      expect(tier()).toBe("gold");
      expect(listCalls()).toBe(3);
    });

    describe("with a read owed", () => {
      const MINUTE = 60_000;
      const gaveUp = async () => {
        topic.onSignal?.({ reason: "unreachable" });
        await pass(0);
      };
      const helper = () => Promise.resolve(listResponse(wedding({ role: "helper" })));
      const sheetTold = () => screen.getByTestId("run-sheet").dataset.membersChanged;

      async function owedWhileFailing(reread: (read: number) => Promise<Response>) {
        await openWedding((read) => (read === 2 ? Promise.resolve(failed()) : reread(read)));
        topic.onSignal?.({ reason: "opened" });
        await pass(0);
        expect(listCalls()).toBe(2);
      }

      it("holds it while the tab is hidden, then sends it once for the return", async () => {
        await owedWhileFailing(onGold);
        hide();
        await pass(60 * MINUTE);
        expect(listCalls()).toBe(2);
        show();
        await pass(999);
        expect(listCalls()).toBe(2);
        await pass(1);
        expect(listCalls()).toBe(3);
        expect(tier()).toBe("gold");
        await pass(5 * MINUTE);
        expect(listCalls()).toBe(3);
      });

      it("holds one that arises while the tab is hidden", async () => {
        await openWedding();
        hide();
        await gaveUp();
        await pass(5 * MINUTE);
        expect(listCalls()).toBe(1);
        show();
        await pass(1_000);
        expect(listCalls()).toBe(2);
        await pass(5 * MINUTE);
        expect(listCalls()).toBe(2);
      });

      it.each([
        ["has been answered", 0],
        ["is still out", 3_000],
      ])("lets the reconnect's read serve for it when that %s", async (_label, wait) => {
        await owedWhileFailing(
          () => new Promise((answer) => setTimeout(() => answer(listResponse(wedding())), wait)),
        );
        hide();
        await pass(5 * MINUTE);
        show();
        await pass(300);
        await reconnect();
        expect(listCalls()).toBe(3);
        await pass(5 * MINUTE);
        expect(tier()).toBe("gold");
        expect(listCalls()).toBe(3);
      });

      it("sends it a minute later when the reconnect's read fails", async () => {
        await owedWhileFailing((read) => (read === 3 ? Promise.resolve(failed()) : onGold()));
        hide();
        await pass(5 * MINUTE);
        show();
        await reconnect();
        await pass(1_000);
        expect(listCalls()).toBe(3);
        await pass(MINUTE - 1_001);
        expect(listCalls()).toBe(3);
        await pass(1);
        expect(listCalls()).toBe(4);
        expect(tier()).toBe("gold");
      });

      it("keeps it to the minute when the tab comes back sooner", async () => {
        await owedWhileFailing(onGold);
        await pass(10_000);
        hide();
        await pass(10_000);
        show();
        await pass(MINUTE - 20_001);
        expect(listCalls()).toBe(2);
        await pass(1);
        expect(listCalls()).toBe(3);
      });

      it("keeps it to the minute when the wall clock is set back an hour", async () => {
        await owedWhileFailing(onGold);
        await pass(10_000);
        hide();
        vi.setSystemTime(epochMilliseconds() - 60 * MINUTE);
        show();
        await pass(MINUTE - 10_001);
        expect(listCalls()).toBe(2);
        await pass(1);
        expect(listCalls()).toBe(3);
      });

      it("tells a helper's run sheet once the held read is answered", async () => {
        await openWedding(helper);
        await reconnect();
        await vi.waitFor(() => expect(screen.getByTestId("run-sheet")).toBeTruthy());
        const told = Number(sheetTold());
        hide();
        await gaveUp();
        await pass(5 * MINUTE);
        expect(sheetTold()).toBe(String(told));
        show();
        await pass(1_000);
        expect(listCalls()).toBe(3);
        expect(sheetTold()).toBe(String(told + 1));
      });
    });
  });

  describe("session outage handling", () => {
    afterEach(() => {
      sessionOverride = null;
      sessionErrorOverride = null;
      refreshMock.mockReset().mockResolvedValue(undefined);
    });

    it("shows a retryable outage notice inside <main>, keeps it in place through one check at a time, announces the next failure, and recovers", async () => {
      redirectSpy.mockClear();
      const [sessionSig, setSessionSig] = createSignal<unknown>(undefined);
      const [errSig, setErrSig] = createSignal<"network" | "rate_limited" | "server" | null>(
        "network",
      );
      sessionOverride = () => sessionSig();
      sessionErrorOverride = () => errSig();

      let finishRefresh!: () => void;
      refreshMock.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishRefresh = resolve;
          }),
      );

      render(() => <OrganiserApp />);

      expect(screen.getByRole("main")).toBeTruthy();
      const alert = screen.getByRole("alert");
      const firstWords = alert.lastElementChild;
      expect(alert.textContent).toMatch(/couldn't reach cire/i);
      expect(redirectSpy).not.toHaveBeenCalled();

      const btn = screen.getByRole("button", { name: "Try again" });
      fireEvent.click(btn);
      expect(screen.getByRole("button", { name: "Checking…" })).toBe(btn);
      expect(screen.getByRole("alert")).toBe(alert);
      fireEvent.click(btn);
      await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));

      setErrSig("rate_limited");
      finishRefresh();
      await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBe(btn));
      expect(screen.getByRole("alert")).toBe(alert);
      expect(alert.textContent).toBe(
        "Warning: Too many tries for now. Wait a minute, then try again.",
      );
      expect(alert.lastElementChild).not.toBe(firstWords);

      authFetchMock.mockResolvedValue(
        listResponse([{ id: "wed_a", slug: "a", displayName: "Alice & Bob" }]),
      );
      refreshMock.mockImplementationOnce(async () => {
        setErrSig(null);
        setSessionSig({ osnProfileId: "usr_org" });
      });
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.getByTestId("wedding-list")).toBeTruthy());
    });
  });
});
