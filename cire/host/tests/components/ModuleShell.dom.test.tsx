import { epochMillisecondsToIso, isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createEffect, createSignal, flush, onSettled, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { __resetBudgetCache, setCachedBudget } from "../../src/lib/budget-store";
import { isModule, isSubOf, type Module } from "../../src/lib/dashboard-route";
import {
  __resetEventsCache,
  ensureEventsLoaded,
  invalidateEvents,
  setCachedEvents,
} from "../../src/lib/events-store";
import type { HostHelpPlace } from "../../src/lib/help";
import type { InAppLink } from "../../src/lib/link-click";
import { MODULE_NAV } from "../../src/lib/module-nav";
import { __resetRsvpsCache, ensureRsvpsLoaded } from "../../src/lib/rsvps-store";
import {
  __resetSettingsCache,
  ensureSettingsLoaded,
  invalidateSettings,
  setFreshSettings,
  type WeddingSettings,
} from "../../src/lib/settings-store";
import { __resetTasksCache, setCachedTasks, type TaskRow } from "../../src/lib/tasks-store";
import type { Tier } from "../../src/lib/tiers";
import { __resetVendorsCache, setCachedVendors, type VendorRow } from "../../src/lib/vendors-store";
import type { WeddingRole } from "../../src/lib/wedding-roles";

const soon = () => addDays(localDay(epochMilliseconds()), 3);

const TASK: Omit<TaskRow, "dueAt"> = {
  id: "tsk_1",
  weddingId: "wed_1",
  title: "Book the florist",
  notes: null,
  timeframeBucket: "3m",
  status: "open",
  sortOrder: 0,
  createdAt: 0,
  completedAt: null,
  assigneeHostIds: [],
};

const VENDOR: VendorRow = {
  id: "ven_1",
  weddingId: "wed_1",
  directoryVendorId: null,
  name: "Petal & Stem",
  category: "florist",
  status: "quoted",
  contactName: null,
  email: null,
  phone: null,
  notes: null,
  quotedMinor: null,
  sortOrder: 0,
  createdAt: 0,
  updatedAt: 0,
};

const REPLY_EVENT = {
  id: "evt_1",
  name: "Ceremony",
  invited: 4,
  attending: 1,
  declined: 0,
  maybe: 0,
  responded: 1,
  noResponse: 3,
  guests: [],
  unresponded: [],
};

const startsIn = (days: number, name = "Ceremony") => {
  const start = isoToEpochMilliseconds(`${addDays(localDay(epochMilliseconds()), days)}T15:00:00`);
  return { id: `evt_${name}`, name, startAt: epochMillisecondsToIso(start) } as never;
};

const SETTINGS: WeddingSettings = {
  id: "wed_1",
  slug: "r-and-v",
  displayName: "R & V",
  weddingMonth: "2099-06",
  guestCountEstimate: null,
  currency: "AUD",
  budgetTotalMinor: null,
  rsvpDeadline: null,
  rsvpDeadlineTimezone: null,
};

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
const auth = vi.hoisted(() => ({ redirect: vi.fn(), expired: new Error("session expired") }));
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return {
    ...actual,
    redirectToLogin: auth.redirect,
    isAuthExpired: (err: unknown) => err === auth.expired,
  };
});
vi.mock("@shared/rp-auth/solid", () => ({ useAuth: () => ({ authFetch }) }));

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

let pageRead: ((weddingId: string) => Promise<unknown>) | undefined;
function PageRead(props: { weddingId: string }) {
  onSettled(() => {
    pageRead?.(props.weddingId).catch(() => {});
  });
  return null;
}
const readFails = () => Promise.reject(new Error("down"));

beforeEach(() => {
  pageRead = undefined;
  auth.redirect.mockReset();
  __resetEventsCache();
  __resetRsvpsCache();
  __resetSettingsCache();
  __resetTasksCache();
  __resetVendorsCache();
  __resetBudgetCache();
  authFetch.mockReset();
  authFetch.mockImplementation(async (input: unknown) => {
    const path = String(input).split("?")[0]!;
    if (path.endsWith("/tasks"))
      return json({ tasks: [{ ...TASK, dueAt: soon() }], viewerHostId: null });
    if (path.endsWith("/vendors")) return json({ vendors: [VENDOR] });
    if (path.endsWith("/budget")) return json(NO_BUDGET);
    if (path.endsWith("/rsvps")) return json({ events: [REPLY_EVENT] });
    if (path.endsWith("/settings")) return json({ wedding: SETTINGS });
    if (path.endsWith("/events")) return json([startsIn(12)]);
    return json({});
  });
});

const readsOf = (path: string) =>
  authFetch.mock.calls.filter(([url]) => String(url).split("?")[0]!.endsWith(path)).length;

vi.mock("../../src/components/LockedExport", () => ({
  default: (p: { weddingSlug: string; spec: { path: string } }) => (
    <div data-testid="locked-export" data-slug={p.weddingSlug} data-path={p.spec.path} />
  ),
}));

vi.mock("../../src/components/Overview", () => ({
  default: (p: {
    weddingId: string;
    tier: Tier;
    onNavigate: (module: "guests", sub?: string) => void;
  }) => (
    <div data-testid="overview" data-tier={p.tier}>
      {p.weddingId}
      <button onClick={() => p.onNavigate("guests", "rsvps")}>overview-to-rsvps</button>
    </div>
  ),
}));
vi.mock("../../src/components/EventsView", () => ({
  default: (p: {
    weddingId: string;
    canEdit: boolean;
    replies?: (eventId: string) => InAppLink;
    runSheet?: InAppLink;
    seating?: InAppLink;
    justRead?: () => boolean;
  }) => {
    const [justRead, setJustRead] = createSignal<boolean | undefined>(undefined);
    onSettled(() => void setJustRead(p.justRead?.()));
    return (
      <div
        data-testid="events"
        data-can-edit={String(p.canEdit)}
        data-just-read={String(justRead())}
      >
        {p.weddingId}
        <PageRead weddingId={p.weddingId} />
        <button type="button" onClick={() => p.replies?.("evt_1").onOpen()}>
          events-to-replies
        </button>
        <span data-testid="event-links">
          {[p.replies?.("evt_1"), p.runSheet, p.seating].flatMap((to) => to?.href ?? []).join(" ")}
        </span>
      </div>
    );
  },
}));
vi.mock("../../src/components/GuestsEditor", () => ({
  default: (p: { weddingId: string }) => (
    <div data-testid="guests-editor">
      {p.weddingId}
      <PageRead weddingId={p.weddingId} />
    </div>
  ),
}));
vi.mock("../../src/components/GuestTable", () => ({
  default: (p: {
    weddingId: string;
    canManage: boolean;
    canEdit?: boolean;
    inviteMessageLinks?: JSX.Element;
  }) => (
    <div
      data-testid="guests"
      data-can-manage={String(p.canManage)}
      data-can-edit={String(p.canEdit)}
    >
      {p.weddingId}
      {p.inviteMessageLinks}
    </div>
  ),
}));
vi.mock("../../src/components/ImportPanel", () => ({
  default: (p: { weddingId: string; kind: string }) => (
    <div data-testid="import" data-kind={p.kind}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/RsvpView", () => ({
  default: (p: {
    weddingId: string;
    canManage?: boolean;
    weddingSlug?: string;
    event?: string;
    onEvent?: (eventId: string) => void;
  }) => (
    <div
      data-testid="rsvps"
      data-event={p.event ?? ""}
      data-can-manage={String(p.canManage)}
      data-slug={p.weddingSlug ?? ""}
    >
      {p.weddingId}
      <button onClick={() => p.onEvent?.("evt_9")}>rsvp-pick-event</button>
      <PageRead weddingId={p.weddingId} />
    </div>
  ),
}));
let builderMounts = 0;
let builderReplacesTabs = false;
const [pillMounted, setPillShown] = createSignal(false);
const setPillMounted = (mounted: boolean) => {
  setPillShown(mounted);
  flush();
};
vi.mock("../../src/components/InviteBuilder", async () => {
  const { useViewBar } = await import("../../src/components/ViewBar");
  return {
    default: (p: {
      weddingId: string;
      weddingName: string;
      canEdit: boolean;
      view: string;
      codesRevision?: number;
      onHouseholdsUnread?: (isUnread: boolean) => void;
      inviteMessageLinks?: JSX.Element;
    }) => {
      builderMounts += 1;
      if (builderReplacesTabs) {
        const bar = useViewBar();
        createEffect(pillMounted, (mounted) => {
          if (!mounted) return;
          const first = bar?.replaceTabs();
          const second = bar?.replaceTabs();
          first?.();
          first?.();
          return () => second?.();
        });
      }
      return (
        <div
          data-testid="invite-builder"
          data-view={p.view}
          data-codes-revision={String(p.codesRevision ?? "")}
          data-wedding-name={p.weddingName}
          data-can-edit={String(p.canEdit)}
        >
          {p.weddingId}
          {p.inviteMessageLinks}
          <button type="button" onClick={() => p.onHouseholdsUnread?.(true)}>
            stub-unread
          </button>
        </div>
      );
    },
  };
});
vi.mock("../../src/components/RemintPanel", () => ({
  default: (p: {
    weddingId: string;
    onReminted?: () => void;
    isUnreadBelow?: boolean;
    inviteMessageLinks?: JSX.Element;
  }) => (
    <div data-testid="codes" data-unread-below={String(p.isUnreadBelow)}>
      <button type="button" onClick={() => p.onReminted?.()}>
        stub-remint
      </button>
      {p.weddingId}
      {p.inviteMessageLinks}
    </div>
  ),
}));
vi.mock("../../src/components/HostsPanel", () => ({
  default: (p: {
    weddingId: string;
    callerRole: string;
    canLeave?: boolean;
    tier?: string;
    onLeft?: () => void;
  }) => (
    <div
      data-testid="hosts"
      data-caller-role={p.callerRole}
      data-can-leave={String(p.canLeave)}
      data-tier={p.tier}
    >
      {p.weddingId}
      <button onClick={() => p.onLeft?.()}>hosts-left</button>
    </div>
  ),
}));
vi.mock("../../src/components/SettingsPanel", () => ({
  default: (p: {
    weddingId: string;
    canManage: boolean;
    canEditRsvpDeadline?: boolean;
    exportPage?: { href: string; onOpen: () => void };
    codesPage?: { href: string; onOpen: () => void };
    onTierOutdated?: () => void;
  }) => (
    <div
      data-testid="settings"
      data-can-manage={String(p.canManage)}
      data-can-edit-rsvp={String(p.canEditRsvpDeadline)}
      data-export-href={p.exportPage?.href}
      data-codes-href={p.codesPage?.href}
    >
      {p.weddingId}
      <button onClick={() => p.codesPage?.onOpen()}>settings-open-codes</button>
      <button onClick={() => p.onTierOutdated?.()}>settings-tier-outdated</button>
      <button onClick={() => p.exportPage?.onOpen()}>settings-open-export</button>
      <PageRead weddingId={p.weddingId} />
    </div>
  ),
}));
vi.mock("../../src/components/WeddingExport", () => ({
  default: (p: {
    weddingId: string;
    weddingSlug: string;
    canManage: boolean;
    coHosts?: { href: string; onOpen: () => void };
  }) => (
    <div
      data-testid="export"
      data-can-manage={String(p.canManage)}
      data-slug={p.weddingSlug}
      data-co-hosts-href={p.coHosts?.href}
    >
      {p.weddingId}
      <button onClick={() => p.coHosts?.onOpen()}>export-open-co-hosts</button>
    </div>
  ),
}));
vi.mock("../../src/components/VendorsView", () => ({
  default: (p: { weddingId: string; currency: string | null; browse?: { href: string } }) => (
    <div
      data-testid="vendors"
      data-currency={p.currency ?? "unknown"}
      data-browse-href={p.browse?.href}
    >
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/RegistryView", () => ({
  default: (p: { weddingId: string; view: string; weddingSlug: string }) => (
    <div data-testid="registry" data-view={p.view} data-slug={p.weddingSlug}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/DirectoryBrowseView", () => ({
  default: (p: { weddingId: string; enquiriesLink?: { href: string; onOpen: () => void } }) => (
    <div data-testid="directory-browse" data-enquiries={p.enquiriesLink?.href ?? "none"}>
      {p.weddingId}
      <button onClick={() => p.enquiriesLink?.onOpen()}>see-enquiries</button>
    </div>
  ),
}));
vi.mock("../../src/components/ChecklistView", () => ({
  default: (p: { weddingId: string; canManage: boolean }) => (
    <div data-testid="checklist" data-can-manage={String(p.canManage)}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/RunSheetView", () => ({
  default: (p: {
    weddingId: string;
    tier: string;
    callerRole: string;
    canEdit: boolean;
    onOpenChecklist?: () => void;
  }) => (
    <div
      data-testid="run-sheet"
      data-tier={p.tier}
      data-role={p.callerRole}
      data-can-edit={String(p.canEdit)}
    >
      {p.weddingId}
      <button onClick={() => p.onOpenChecklist?.()} disabled={!p.onOpenChecklist}>
        open-checklist
      </button>
    </div>
  ),
}));
vi.mock("../../src/components/BudgetView", () => ({
  default: (p: { weddingId: string; vendorsOpen?: boolean }) => (
    <div data-testid="budget" data-vendors-open={String(p.vendorsOpen)}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/SeatingView", () => ({
  default: (p: {
    weddingId: string;
    weddingSlug: string;
    canEdit: boolean;
    canManage: boolean;
    view?: "list" | "floor";
  }) => (
    <div
      data-testid="seating"
      data-slug={p.weddingSlug}
      data-can-edit={String(p.canEdit)}
      data-can-manage={String(p.canManage)}
      data-view={p.view ?? "absent"}
    >
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/EnquiriesView", () => ({
  default: (p: { weddingId: string; currency: string | null; listLocked?: boolean }) => (
    <div
      data-testid="enquiries-view"
      data-currency={p.currency ?? "unknown"}
      data-list-locked={String(p.listLocked ?? false)}
    >
      {p.weddingId}
    </div>
  ),
}));

import ModuleShell, { PANEL_LOADER_KEYS } from "../../src/components/ModuleShell";
import { addDays, localDay } from "../../src/lib/days";
import { WithHelp } from "../test-support/help";
import { lineRow, NO_BUDGET } from "../test-support/vendor-budget-server";

function renderShell(opts: {
  canManage?: boolean;
  canEdit?: boolean;
  module?: Module;
  sub?: string;
  tier?: Tier;
  entitlements?: string[];
  guestCap?: number;
  refuseModule?: boolean;
  role?: WeddingRole;
  onLeftWedding?: () => void;
  onTierOutdated?: () => void;
  pageEvent?: string;
  onPageEvent?: (eventId: string) => void;
  help?: { ask: (place: HostHelpPlace) => void; on?: boolean | null };
}) {
  const [module, setModule] = createSignal<Module>(opts.module ?? "overview");
  const [sub, setSub] = createSignal(opts.sub ?? "index");
  const [tier, setTier] = createSignal<Tier>(opts.tier ?? "ivory");
  const onModule = vi.fn((m: Module, next?: string) => {
    if (opts.refuseModule) return;
    setModule(m);
    setSub(
      next !== undefined && isSubOf(m, next)
        ? next
        : m === "guests" || m === "registry"
          ? "list"
          : m === "invite"
            ? "template"
            : m === "settings"
              ? "wedding"
              : "index",
    );
  });
  const onSub = vi.fn((s: string) => setSub(s));
  const shell = () => (
    <ModuleShell
      weddingId="wed_1"
      weddingName="R & V"
      weddingSlug="r-and-v"
      hostName="Priya Raman"
      callerRole={
        opts.role ??
        ((opts.canManage ?? true) ? "owner" : (opts.canEdit ?? true) ? "editor" : "viewer")
      }
      canManage={opts.canManage ?? true}
      canEdit={opts.canEdit ?? true}
      module={module()}
      sub={sub()}
      onModule={onModule}
      onSub={onSub}
      tier={tier()}
      entitlements={opts.entitlements ?? []}
      guestCap={opts.guestCap ?? 100}
      onLeftWedding={opts.onLeftWedding}
      onTierOutdated={opts.onTierOutdated}
      pageEvent={opts.pageEvent}
      onPageEvent={opts.onPageEvent}
    />
  );
  const utils = render(() => (
    <Show when={opts.help} fallback={shell()}>
      {(help) => (
        <WithHelp ask={(place) => help().ask(place)} on={help().on}>
          {shell()}
        </WithHelp>
      )}
    </Show>
  ));
  return {
    ...utils,
    onModule,
    onSub,
    setModule: (m: Module) => {
      setModule(m);
      flush();
    },
    setSub: (s: string) => {
      setSub(s);
      flush();
    },
    setTier: (t: Tier) => {
      setTier(t);
      flush();
    },
  };
}

describe("ModuleShell", () => {
  afterEach(() => cleanup());

  describe("help with the page it shows", () => {
    const link = () => screen.queryByRole("button", { name: "Help with this page" });

    it("asks about the page on screen, by its key, and the wedding", () => {
      const ask = vi.fn();
      const { setModule, setSub } = renderShell({ help: { ask }, module: "guests", sub: "list" });
      fireEvent.click(link()!);
      expect(ask).toHaveBeenLastCalledWith({
        page: "host/guests/list",
        weddingId: "wed_1",
        weddingName: "R & V",
      });
      setSub("rsvps");
      fireEvent.click(link()!);
      expect(ask.mock.lastCall![0].page).toBe("host/guests/rsvps");
      setModule("budget");
      expect(screen.getAllByRole("button", { name: "Help with this page" })).toHaveLength(1);
    });

    it("names the page a locked module falls back to, which is what is on screen", () => {
      const ask = vi.fn();
      renderShell({ help: { ask }, module: "registry", sub: "gifts", tier: "ivory" });
      fireEvent.click(link()!);
      expect(ask.mock.lastCall![0].page).toBe("host/overview/index");
    });

    it.each([false, null])("is not there while Help reads %s", (on) => {
      renderShell({ help: { ask: vi.fn(), on } });
      expect(link()).toBeNull();
    });
  });

  describe("the rail's counts", () => {
    const named = (name: string) => within(rail()).queryByRole("button", { name });

    it("reads each count once as the wedding opens, and never again on a module switch", async () => {
      const { setModule } = renderShell({ tier: "crimson" });
      await waitFor(() => expect(named("Guests, 1 of 4 replied")).toBeTruthy());
      await waitFor(() => expect(named("Checklist, 1 task due within 14 days")).toBeTruthy());
      await waitFor(() => expect(named("Vendors, 1 service to book")).toBeTruthy());
      for (const module of ["events", "invite", "settings", "overview"] as const) setModule(module);
      expect(["/rsvps", "/tasks", "/vendors", "/budget"].map(readsOf)).toEqual([1, 1, 1, 1]);
    });

    it("follows a ticked task and a booked vendor without reading again", async () => {
      renderShell({ tier: "crimson" });
      await waitFor(() => expect(named("Vendors, 1 service to book")).toBeTruthy());
      await waitFor(() => expect(named("Checklist, 1 task due within 14 days")).toBeTruthy());
      setCachedTasks("wed_1", [{ ...TASK, dueAt: soon(), status: "done" }]);
      setCachedVendors("wed_1", [{ ...VENDOR, status: "booked" }]);
      flush();
      expect(named("Checklist")).toBeTruthy();
      expect(named("Vendors")).toBeTruthy();
      expect([readsOf("/tasks"), readsOf("/vendors")]).toEqual([1, 1]);
    });

    it("leaves the replies to the RSVP page when the wedding opens there", async () => {
      renderShell({ tier: "crimson", module: "guests", sub: "rsvps" });
      await waitFor(() => expect(readsOf("/tasks")).toBe(1));
      expect(readsOf("/rsvps")).toBe(0);
    });

    it("reads the replies when the wedding opens on another Guests page", async () => {
      renderShell({ tier: "crimson", module: "guests", sub: "list" });
      await waitFor(() => expect(named("Guests, 1 of 4 replied")).toBeTruthy());
      expect(readsOf("/rsvps")).toBe(1);
    });

    it("reads a module's count once when the plan rises to include it, and not again", async () => {
      const { setTier } = renderShell({ tier: "ivory" });
      await waitFor(() => expect(named("Guests, 1 of 4 replied")).toBeTruthy());
      expect(["/tasks", "/vendors", "/budget"].map(readsOf)).toEqual([0, 0, 0]);
      setTier("crimson");
      await waitFor(() => expect(named("Vendors, 1 service to book")).toBeTruthy());
      await waitFor(() => expect(named("Checklist, 1 task due within 14 days")).toBeTruthy());
      setTier("crimson");
      expect(["/tasks", "/vendors", "/budget"].map(readsOf)).toEqual([1, 1, 1]);
    });

    const answering = (path: string, status: number) => {
      const answer = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) =>
        String(input).split("?")[0]!.endsWith(path)
          ? new Response("{}", { status })
          : answer(input),
      );
    };

    for (const [path, row] of [
      ["/rsvps", "Guests"],
      ["/tasks", "Checklist"],
      ["/vendors", "Vendors"],
    ] as const) {
      it(`sends a signed-out organiser to sign in from the shell's ${path} read, and counts nothing`, async () => {
        answering(path, 401);
        renderShell({ tier: "crimson" });
        await waitFor(() => expect(auth.redirect).toHaveBeenCalledTimes(1));
        await waitFor(() => expect(readsOf(path)).toBe(1));
        expect(named(row)).toBeTruthy();
      });

      it(`shows no ${row} count when the shell's ${path} read fails, and stays signed in`, async () => {
        answering(path, 500);
        renderShell({ tier: "crimson" });
        await waitFor(() => expect(readsOf(path)).toBe(1));
        await Promise.all(authFetch.mock.results.map((result) => result.value));
        await new Promise<void>((resolve) => queueMicrotask(resolve));
        flush();
        expect(named(row)).toBeTruthy();
        expect(auth.redirect).not.toHaveBeenCalled();
      });
    }

    it("sends the organiser to sign in when the session expires under a read", async () => {
      const answer = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) => {
        if (String(input).endsWith("/rsvps")) throw auth.expired;
        return answer(input);
      });
      renderShell({ tier: "ivory" });
      await waitFor(() => expect(auth.redirect).toHaveBeenCalledTimes(1));
      expect(named("Guests")).toBeTruthy();
    });

    it("reads nothing for a module the plan locks", async () => {
      renderShell({ tier: "ivory" });
      await waitFor(() => expect(named("Guests, 1 of 4 replied")).toBeTruthy());
      expect(["/tasks", "/vendors", "/budget"].map(readsOf)).toEqual([0, 0, 0]);
    });

    it("counts a service set aside in the budget that nobody has been added for", async () => {
      renderShell({ tier: "crimson" });
      await waitFor(() => expect(named("Vendors, 1 service to book")).toBeTruthy());
      setCachedBudget("wed_1", { ...NO_BUDGET, items: [lineRow({ category: "transport" })] });
      flush();
      expect(named("Vendors, 2 services to book")).toBeTruthy();
    });

    it("counts by the vendors alone when the budget cannot be read", async () => {
      answering("/budget", 500);
      renderShell({ tier: "crimson" });
      await waitFor(() => expect(named("Vendors, 1 service to book")).toBeTruthy());
      expect(auth.redirect).not.toHaveBeenCalled();
    });

    it("sends a signed-out organiser to sign in from the budget read", async () => {
      answering("/budget", 401);
      renderShell({ tier: "crimson" });
      await waitFor(() => expect(auth.redirect).toHaveBeenCalledTimes(1));
    });
  });

  describe("the rail's wedding card", () => {
    const card = () =>
      within(rail()).queryByRole("group", { name: "Countdown and replies" })?.textContent;
    const setMonth = () => within(rail()).queryByRole("link", { name: "Set a month" });
    const noEvents = () => answer("/events", () => json([]));
    const UNDECIDED = { ...SETTINGS, weddingMonth: null };
    const answer = (path: string, respond: () => Response | Promise<Response>) => {
      const rest = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) =>
        String(input).split("?")[0]!.endsWith(path) ? respond() : rest(input),
      );
    };
    const held = () => {
      let release!: (res: Response) => void;
      const answered = new Promise<Response>((resolve) => {
        release = resolve;
      });
      return { answered, release };
    };
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
    };

    it("reads the settings and the events once on a deep link to a module, and never on a move after it", async () => {
      const { setModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).toContain("Ceremony");
      expect(card()).toContain("1 of 4 replied");
      for (const module of ["guests", "invite", "overview", "events"] as const) {
        setModule(module);
        await settle();
      }
      expect([readsOf("/settings"), readsOf("/rsvps"), readsOf("/events")]).toEqual([1, 1, 1]);
      expect(card()).toContain("12 days to go");
    });

    it("greets the host on the Overview, and turns its date over at midnight", async () => {
      vi.useFakeTimers({
        now: isoToEpochMilliseconds("2026-12-24T23:59:00"),
        toFake: ["Date", "Temporal", "setTimeout", "clearTimeout"],
        shouldAdvanceTime: true,
      });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      renderShell({ module: "overview" });
      const welcome = () => within(rail()).getByRole("group", { name: "Welcome" }).textContent;
      expect(welcome()).toBe("Welcome back,Priya RamanThursday 24 December");
      vi.advanceTimersByTime(66_000);
      flush();
      expect(welcome()).toBe("Welcome back,Priya RamanFriday 25 December");
    });

    it("sends nothing on a move once the settings are a minute old", async () => {
      const { setModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      const read = epochMilliseconds();
      vi.setSystemTime(read + 2 * 60_000);
      onTestFinished(() => {
        vi.useRealTimers();
      });
      setModule("invite");
      await settle();
      expect(epochMilliseconds()).toBe(read + 2 * 60_000);
      expect([readsOf("/settings"), readsOf("/events")]).toEqual([1, 1]);
    });

    it("moves to the next event when the day turns, with no new read", async () => {
      vi.useFakeTimers({
        now: isoToEpochMilliseconds("2026-10-14T23:59:00"),
        toFake: ["Date", "Temporal", "setTimeout", "clearTimeout"],
        shouldAdvanceTime: true,
      });
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const events = [startsIn(0, "Mehndi"), startsIn(5)];
      answer("/events", () => json(events));
      renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("Today"));
      expect(card()).toContain("Mehndi");
      vi.advanceTimersByTime(66_000);
      flush();
      expect(card()).toContain("4 days to go");
      expect(card()).toContain("Ceremony");
      expect(card()).not.toMatch(/Today|Mehndi/);
      expect(readsOf("/events")).toBe(1);
    });

    it("keeps the replies when a later settings read fails, with no month made up", async () => {
      noEvents();
      renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("June 2099"));
      invalidateSettings("wed_1");
      await expect(
        ensureSettingsLoaded("wed_1", () => Promise.reject(new Error("down"))),
      ).rejects.toThrow("down");
      flush();
      expect(card()).toBe("1 of 4 replied");
    });

    it("shows the countdown once a refresh finds the replies cannot be read, on the RSVP page", async () => {
      answer("/rsvps", () => new Response("{}", { status: 500 }));
      renderShell({ module: "guests", sub: "rsvps" });
      await waitFor(() => expect(readsOf("/settings")).toBe(1));
      await settle();
      expect(card()).toBeUndefined();
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).not.toContain("replied");
    });

    it("shows the countdown alone when the RSVP page's own read fails, and reads the replies on a move off it", async () => {
      pageRead = (id) => ensureRsvpsLoaded(id, readFails);
      const { setModule } = renderShell({ module: "guests", sub: "rsvps" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).not.toContain("replied");
      expect(readsOf("/rsvps")).toBe(0);
      setModule("events");
      await waitFor(() => expect(card()).toContain("1 of 4 replied"));
      expect(card()).toContain("12 days to go");
      setModule("checklist");
      await settle();
      expect(readsOf("/rsvps")).toBe(1);
      expect(readsOf("/settings")).toBe(1);
    });

    it("still counts to the event when the Profile page's own settings read fails", async () => {
      pageRead = (id) => ensureSettingsLoaded(id, readFails);
      renderShell({ module: "settings", sub: "wedding" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).toContain("1 of 4 replied");
      expect(readsOf("/settings")).toBe(0);
      expect(auth.redirect).not.toHaveBeenCalled();
    });

    it("shows the month and the replies when the guests editor's own events read fails", async () => {
      pageRead = (id) => ensureEventsLoaded(id, readFails);
      renderShell({ module: "guests", sub: "edit" });
      await waitFor(() => expect(card()).toBe("June 20991 of 4 replied"));
      expect(readsOf("/events")).toBe(0);
      expect(auth.redirect).not.toHaveBeenCalled();
    });

    it("leaves the settings to the Profile page when the wedding opens there", async () => {
      const { setSub } = renderShell({ module: "settings", sub: "wedding" });
      await settle();
      expect(readsOf("/settings")).toBe(0);
      expect(card()).toBeUndefined();
      setSub("hosts");
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(readsOf("/settings")).toBe(1);
    });

    it("takes the month the Profile page read or saved, with no read of its own", async () => {
      noEvents();
      const { setSub } = renderShell({ module: "settings", sub: "wedding" });
      await settle();
      setFreshSettings("wed_1", { ...SETTINGS, weddingMonth: "2099-09" });
      flush();
      expect(card()).toContain("September 2099");
      setFreshSettings("wed_1", UNDECIDED);
      flush();
      expect(setMonth()).toBeTruthy();
      setSub("hosts");
      await settle();
      expect(readsOf("/settings")).toBe(0);
    });

    it.each([
      ["/rsvps", { events: [REPLY_EVENT] }],
      ["/settings", { wedding: SETTINGS }],
      ["/events", [startsIn(12)]],
    ])("draws nothing until %s has answered too, so nothing in it shifts", async (path, body) => {
      const last = held();
      answer(path, () => last.answered);
      renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(readsOf(path)).toBe(1));
      await settle();
      expect(card()).toBeUndefined();
      expect(rail().textContent).not.toMatch(/Set a month|No month yet|June 2099/);
      last.release(json(body));
      await waitFor(() => expect(card()).toContain("1 of 4 replied"));
      expect(card()).toContain("12 days to go");
    });

    it("shows the replies alone when the settings read fails and no event is coming, and tries again on the next move", async () => {
      noEvents();
      let status = 500;
      answer("/settings", () =>
        status === 200 ? json({ wedding: SETTINGS }) : new Response("{}", { status }),
      );
      const { setModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("1 of 4 replied"));
      expect(card()).toBe("1 of 4 replied");
      expect(auth.redirect).not.toHaveBeenCalled();
      status = 200;
      setModule("invite");
      await waitFor(() => expect(card()).toContain("June 2099"));
      expect(readsOf("/settings")).toBe(2);
    });

    it("still counts to the event when the settings read fails", async () => {
      answer("/settings", () => new Response("{}", { status: 500 }));
      renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).toContain("Ceremony");
    });

    it("shows the month and no number when the events read fails, and tries again on the next move", async () => {
      let failing = true;
      answer("/events", () =>
        failing ? new Response("{}", { status: 500 }) : json([startsIn(12)]),
      );
      const { setModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toBe("June 20991 of 4 replied"));
      expect(auth.redirect).not.toHaveBeenCalled();
      failing = false;
      setModule("invite");
      await waitFor(() => expect(card()).toContain("12 days to go"));
      setModule("checklist");
      await settle();
      expect(readsOf("/events")).toBe(2);
    });

    it("follows the events another page reads or changes, and reads none for rows left stale", async () => {
      const { setModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      invalidateEvents("wed_1");
      setModule("invite");
      await settle();
      expect(card()).toContain("12 days to go");
      setCachedEvents("wed_1", [startsIn(12), startsIn(5, "Mehndi")]);
      flush();
      expect(card()).toContain("5 days to go");
      expect(card()).toContain("Mehndi");
      setCachedEvents("wed_1", [startsIn(-3)]);
      flush();
      expect(card()).toContain("June 2099");
      expect(card()).not.toMatch(/to go|ago/);
      expect(readsOf("/events")).toBe(1);
    });

    it("asks for no events on the guests editor, and reads them on a move off it", async () => {
      const { setModule } = renderShell({ module: "guests", sub: "edit" });
      await waitFor(() => expect(readsOf("/settings")).toBe(1));
      await settle();
      expect(readsOf("/events")).toBe(0);
      expect(card()).toBeUndefined();
      setModule("invite");
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(readsOf("/events")).toBe(1);
    });

    it("reads the events for the Events page's editor, and tells the page of that visit alone", async () => {
      const { setModule } = renderShell({ module: "events", sub: "index" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(readsOf("/events")).toBe(1);
      setModule("overview");
      flush();
      setModule("events");
      const page = await screen.findByTestId("events");
      await waitFor(() => expect(page.dataset.justRead).toBe("false"));
      expect(readsOf("/events")).toBe(1);
    });

    it("reads the events for a viewer on the Events page, whose page asks for nothing else", async () => {
      renderShell({ module: "events", sub: "index", canManage: false, canEdit: false });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(readsOf("/events")).toBe(1);
    });

    it("shows the countdown alone when the replies read fails", async () => {
      answer("/rsvps", () => new Response("{}", { status: 500 }));
      renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      expect(card()).not.toContain("replied");
    });

    it.each(["/settings", "/events"])(
      "sends a signed-out organiser to sign in from the %s read",
      async (path) => {
        answer(path, () => new Response("{}", { status: 401 }));
        renderShell({ module: "guests", sub: "list" });
        await waitFor(() => expect(auth.redirect).toHaveBeenCalled());
      },
    );

    it.each(["/settings", "/events"])(
      "sends the organiser to sign in when the session expires under the %s read",
      async (path) => {
        answer(path, () => {
          throw auth.expired;
        });
        renderShell({ module: "guests", sub: "list" });
        await waitFor(() => expect(auth.redirect).toHaveBeenCalledTimes(1));
      },
    );

    it("links an owner with no month to Settings, Profile", async () => {
      noEvents();
      answer("/settings", () => json({ wedding: UNDECIDED }));
      const { onModule } = renderShell({ module: "guests", sub: "list" });
      await waitFor(() => expect(setMonth()).toBeTruthy());
      expect(setMonth()!.getAttribute("href")).toBe("#/w/wed_1/settings");
      fireEvent.click(setMonth()!);
      expect(onModule.mock.calls).toEqual([["settings", "wedding"]]);
    });

    it("tells a co-host there is no month, and offers no link", async () => {
      noEvents();
      answer("/settings", () => json({ wedding: UNDECIDED }));
      renderShell({ module: "guests", sub: "list", canManage: false, canEdit: true });
      await waitFor(() => expect(card()).toContain("No month yet"));
      expect(setMonth()).toBeNull();
    });

    it("counts down on every module but the Overview", async () => {
      const { setModule } = renderShell({ tier: "crimson", module: "guests", sub: "list" });
      await waitFor(() => expect(card()).toContain("12 days to go"));
      const without = MODULE_NAV.map(({ id }) => id).filter((id) => {
        setModule(id);
        return !card()?.includes("12 days to go");
      });
      expect(without).toEqual(["overview"]);
      setModule("overview");
      expect(card()).toBeUndefined();
    });
  });

  const rail = () => screen.getByRole("navigation", { name: /Wedding modules/i });

  it("renders the module rail with every module and lands on Overview", () => {
    renderShell({});
    for (const label of ["Overview", "Events", "Guests", "Invite", "Settings"]) {
      expect(within(rail()).getByRole("button", { name: new RegExp(label) })).toBeTruthy();
    }
    expect(screen.getByTestId("overview")).toBeTruthy();
  });

  it("marks the active module with aria-current", () => {
    renderShell({ module: "guests", sub: "list" });
    const guests = within(rail()).getByRole("button", { name: /Guests/ });
    expect(guests.getAttribute("aria-current")).toBe("page");
    const overview = within(rail()).getByRole("button", { name: /Overview/ });
    expect(overview.getAttribute("aria-current")).toBeNull();
  });

  it("reports a module switch up via onModule and follows the controlled prop", () => {
    const { onModule } = renderShell({});
    fireEvent.click(within(rail()).getByRole("button", { name: /Events/ }));
    expect(onModule).toHaveBeenCalledWith("events");
    expect(screen.getByTestId("events")).toBeTruthy();
  });

  it("holds the panel a screen tall across a module switch, and not on first load", async () => {
    renderShell({});
    const minHeight = (id: string) => document.getElementById(id)!.style.minHeight;
    expect(minHeight("subpanel-overview")).toBe("");

    fireEvent.click(within(rail()).getByRole("button", { name: /Events/ }));
    flush();
    expect(minHeight("subpanel-events")).toBe("100svh");
    await waitFor(() => expect(minHeight("subpanel-events")).toBe(""));
  });

  it("moves an Overview card's target module and sub in one step", () => {
    const { onModule, onSub } = renderShell({});
    fireEvent.click(screen.getByRole("button", { name: "overview-to-rsvps" }));
    expect(onModule.mock.calls).toEqual([["guests", "rsvps"]]);
    expect(onSub).not.toHaveBeenCalled();
    expect(screen.getByTestId("rsvps")).toBeTruthy();
  });

  it("shows one Events page, with no sub-tabs, to an editor and to a viewer", async () => {
    renderShell({ module: "events", sub: "index" });
    expect((await screen.findByTestId("events")).dataset.canEdit).toBe("true");
    expect(screen.queryByRole("tab")).toBeNull();
    cleanup();
    renderShell({ canManage: false, canEdit: false, module: "events", sub: "index" });
    expect((await screen.findByTestId("events")).dataset.canEdit).toBe("false");
  });

  it("links an event to its replies, and to the run sheet and seating its plan includes", async () => {
    renderShell({ module: "events", sub: "index", tier: "crimson" });
    expect((await screen.findByTestId("event-links")).textContent).toBe(
      "#/w/wed_1/guests/rsvps/evt_1 #/w/wed_1/run-sheet #/w/wed_1/seating",
    );
    cleanup();
    renderShell({ module: "events", sub: "index", tier: "ivory" });
    expect((await screen.findByTestId("event-links")).textContent).toBe(
      "#/w/wed_1/guests/rsvps/evt_1",
    );
  });

  it("opens the RSVPs page on the event a card's Replies names", async () => {
    const onPageEvent = vi.fn();
    const { onModule } = renderShell({ module: "events", sub: "index", onPageEvent });
    fireEvent.click(await screen.findByRole("button", { name: "events-to-replies" }));
    expect(onModule.mock.calls).toEqual([["guests", "rsvps"]]);
    expect(onPageEvent).toHaveBeenCalledWith("evt_1");
  });

  it("shows the Guests sub-tabs (Households + RSVPs) and switches between them", () => {
    const { onSub } = renderShell({ module: "guests", sub: "list" });
    expect(screen.getByRole("tab", { name: /Households/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /RSVPs/ })).toBeTruthy();
    expect(screen.getByTestId("guests")).toBeTruthy();
    expect(screen.queryByTestId("import")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /RSVPs/ }));
    expect(onSub).toHaveBeenCalledWith("rsvps");
    expect(screen.getByTestId("rsvps")).toBeTruthy();
    expect(screen.queryByTestId("guests")).toBeNull();
  });

  it("hands the RSVP page the owner flag and the slug its download is named by", () => {
    renderShell({ canManage: false, canEdit: true, module: "guests", sub: "rsvps" });
    expect(screen.getByTestId("rsvps").getAttribute("data-can-manage")).toBe("false");
    cleanup();

    renderShell({ canManage: true, canEdit: true, module: "guests", sub: "rsvps" });
    const page = screen.getByTestId("rsvps");
    expect(page.getAttribute("data-can-manage")).toBe("true");
    expect(page.getAttribute("data-slug")).toBe("r-and-v");
  });

  it("hands the builder the wedding's name and an owner's right to mark households sent", async () => {
    renderShell({ canManage: true, canEdit: true, module: "invite", sub: "template" });
    const builder = await screen.findByTestId("invite-builder");
    expect(builder.getAttribute("data-wedding-name")).toBe("R & V");
    expect(builder.getAttribute("data-can-edit")).toBe("true");
  });

  it("tells the builder a co-host editor may mark households sent too", async () => {
    renderShell({ canManage: false, canEdit: true, module: "invite", sub: "template" });
    const builder = await screen.findByTestId("invite-builder");
    expect(builder.getAttribute("data-can-edit")).toBe("true");
  });

  it("gives an owner the four invite views, and Codes with the re-mint above the message", async () => {
    renderShell({ canManage: true, canEdit: true, module: "invite", sub: "codes" });
    const views = within(screen.getByRole("tablist", { name: "Views" })).getAllByRole("tab");
    expect(views.map((tab) => tab.textContent)).toEqual(["Template", "Style", "Content", "Codes"]);
    const codes = screen.getByTestId("codes");
    const builder = await screen.findByTestId("invite-builder");
    expect(builder.getAttribute("data-view")).toBe("codes");
    expect(codes.compareDocumentPosition(builder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(builder.getAttribute("data-codes-revision")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "stub-remint" }));
    expect(builder.getAttribute("data-codes-revision")).toBe("1");
    expect(codes.getAttribute("data-unread-below")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "stub-unread" }));
    expect(codes.getAttribute("data-unread-below")).toBe("true");
  });

  it("gives an editor co-host Codes for the message, without the owner's re-mint", async () => {
    renderShell({ canManage: false, canEdit: true, module: "invite", sub: "codes" });
    expect(screen.getByRole("tab", { name: /Codes/ })).toBeTruthy();
    expect(screen.queryByTestId("codes")).toBeNull();
    expect((await screen.findByTestId("invite-builder")).getAttribute("data-view")).toBe("codes");
  });

  it("keeps one builder across the four invite views", async () => {
    const { setSub } = renderShell({
      canManage: true,
      canEdit: true,
      module: "invite",
      sub: "template",
    });
    await screen.findByTestId("invite-builder");
    const mounts = builderMounts;
    for (const view of ["style", "content", "codes", "template"]) {
      setSub(view);
      expect(screen.getByTestId("invite-builder").getAttribute("data-view")).toBe(view);
      expect(screen.queryByTestId("codes") !== null).toBe(view === "codes");
    }
    expect(builderMounts).toBe(mounts);
  });

  it("hides its own strip, kept in the page, while a view draws its own in its place", async () => {
    builderReplacesTabs = true;
    try {
      const { setModule, setSub } = renderShell({
        canManage: true,
        canEdit: true,
        module: "invite",
        sub: "style",
      });
      const views = screen.getByRole("tablist", { name: "Views" });
      await screen.findByTestId("invite-builder");
      expect(views.closest(".hidden")).toBeNull();
      setPillMounted(true);
      expect(views.isConnected).toBe(true);
      expect(views.closest(".hidden")).not.toBeNull();
      const panel = document.getElementById(
        screen.getByRole("tab", { name: "Style", hidden: true }).getAttribute("aria-controls")!,
      )!;
      expect(document.getElementById(panel.getAttribute("aria-labelledby")!)).not.toBeNull();
      expect(views.closest(".hidden")).not.toBeNull();

      setModule("guests");
      setSub("list");
      expect(screen.getByRole("tablist", { name: "Views" }).closest(".hidden")).toBeNull();
      cleanup();
    } finally {
      builderReplacesTabs = false;
      setPillMounted(false);
    }
  });

  describe("settings profile — RSVP-by is the co-host's one writable field", () => {
    it("gives an editor co-host the RSVP-by date but not the rest of the profile", () => {
      renderShell({ canManage: false, canEdit: true, module: "settings", sub: "wedding" });
      const panel = screen.getByTestId("settings");
      expect(panel.getAttribute("data-can-manage")).toBe("false");
      expect(panel.getAttribute("data-can-edit-rsvp")).toBe("true");
    });

    it("gives a viewer co-host neither", () => {
      renderShell({ canManage: false, canEdit: false, module: "settings", sub: "wedding" });
      const panel = screen.getByTestId("settings");
      expect(panel.getAttribute("data-can-manage")).toBe("false");
      expect(panel.getAttribute("data-can-edit-rsvp")).toBe("false");
    });

    it("gives the owner both", () => {
      renderShell({ canManage: true, canEdit: true, module: "settings", sub: "wedding" });
      const panel = screen.getByTestId("settings");
      expect(panel.getAttribute("data-can-manage")).toBe("true");
      expect(panel.getAttribute("data-can-edit-rsvp")).toBe("true");
    });
  });

  describe("export — the whole wedding as one archive", () => {
    it.each([
      ["owner", true, true],
      ["editor", false, true],
      ["viewer", false, false],
    ] as const)(
      "15. opens the export page for an %s, handed whether they own it",
      (role, canManage, canEdit) => {
        renderShell({ role, canManage, canEdit, module: "settings", sub: "export" });
        expect(screen.getByRole("tab", { name: "Export" }).getAttribute("aria-selected")).toBe(
          "true",
        );
        const page = screen.getByTestId("export");
        expect(page.getAttribute("data-can-manage")).toBe(String(canManage));
        expect(page.getAttribute("data-slug")).toBe("r-and-v");
        expect(screen.queryByTestId("settings")).toBeNull();
      },
    );

    it("16. takes the delete dialog's pointer and a non-owner's way to the owners to their pages", () => {
      const shell = renderShell({ module: "settings", sub: "wedding" });
      expect(screen.queryByTestId("export")).toBeNull();
      expect(screen.getByTestId("settings").getAttribute("data-export-href")).toBe(
        "#/w/wed_1/settings/export",
      );
      fireEvent.click(screen.getByText("settings-open-export"));
      expect(shell.onSub).toHaveBeenLastCalledWith("export");
      expect(screen.getByTestId("export")).toBeTruthy();

      cleanup();
      const viewer = renderShell({
        role: "viewer",
        canManage: false,
        canEdit: false,
        module: "settings",
        sub: "export",
      });
      expect(screen.getByTestId("export").getAttribute("data-co-hosts-href")).toBe(
        "#/w/wed_1/settings/hosts",
      );
      fireEvent.click(screen.getByText("export-open-co-hosts"));
      expect(viewer.onSub).toHaveBeenLastCalledWith("hosts");
      expect(screen.getByTestId("hosts")).toBeTruthy();
    });
  });

  describe("the Settings page's way to the household codes, and its word on the tier", () => {
    it("leads an owner to Invite › Codes", () => {
      const { onModule } = renderShell({ module: "settings", sub: "wedding" });
      expect(screen.getByTestId("settings").getAttribute("data-codes-href")).toBe(
        "#/w/wed_1/invite/codes",
      );
      fireEvent.click(screen.getByText("settings-open-codes"));
      expect(onModule).toHaveBeenLastCalledWith("invite", "codes");
    });

    it("gives a co-host no way there", () => {
      renderShell({ role: "editor", canManage: false, module: "settings", sub: "wedding" });
      expect(screen.getByTestId("settings").getAttribute("data-codes-href")).toBeNull();
    });

    it("hands up that the tier is out of date", () => {
      const onTierOutdated = vi.fn();
      renderShell({ module: "settings", sub: "wedding", onTierOutdated });
      fireEvent.click(screen.getByText("settings-tier-outdated"));
      expect(onTierOutdated).toHaveBeenCalledTimes(1);
    });
  });

  describe("co-hosts — the panel is handed the caller's own role", () => {
    for (const role of ["owner", "editor", "viewer"] as const) {
      it(`passes ${role} through`, () => {
        renderShell({ role, module: "settings", sub: "hosts" });
        expect(screen.getByTestId("hosts").getAttribute("data-caller-role")).toBe(role);
      });
    }

    it("lets every seat leave, an owner too: the API refuses only the last owner", () => {
      for (const role of ["owner", "editor", "viewer"] as const) {
        renderShell({ role, module: "settings", sub: "hosts" });
        expect(screen.getByTestId("hosts").getAttribute("data-can-leave")).toBe("true");
        cleanup();
      }
    });

    it("hands the panel the wedding's tier, which decides whether a helper needs Gold", () => {
      for (const tier of ["ivory", "gold"] as const) {
        renderShell({ role: "owner", module: "settings", sub: "hosts", tier });
        expect(screen.getByTestId("hosts").getAttribute("data-tier")).toBe(tier);
        cleanup();
      }
    });

    it("hands the panel's leave up to the dashboard", () => {
      const onLeftWedding = vi.fn();
      renderShell({ role: "editor", module: "settings", sub: "hosts", onLeftWedding });
      fireEvent.click(screen.getByRole("button", { name: "hosts-left" }));
      expect(onLeftWedding).toHaveBeenCalledTimes(1);
    });
  });

  describe("chunk prefetch map", () => {
    it("keys PANEL_LOADERS on module:sub pairs that actually exist", () => {
      expect(PANEL_LOADER_KEYS.length).toBeGreaterThan(0);
      for (const key of PANEL_LOADER_KEYS) {
        const [module, sub] = key.split(":");
        expect(isModule(module!), `${key}: "${module}" is not a module`).toBe(true);
        expect(isSubOf(module as Module, sub!), `${key}: "${sub}" is not a sub of ${module}`).toBe(
          true,
        );
      }
    });
  });

  describe("edit sub — web editor or spreadsheet import", () => {
    const importMode = () => screen.getByRole("radio", { name: /spreadsheet import/i });

    it("lands on the editor, with import one click away", async () => {
      renderShell({ module: "guests", sub: "edit" });
      expect(await screen.findByTestId("guests-editor")).toBeTruthy();
      expect(screen.queryByTestId("import")).toBeNull();
      expect(importMode().getAttribute("aria-checked")).toBe("false");
    });

    it("swaps the guests editor for a GUESTS import", async () => {
      renderShell({ module: "guests", sub: "edit" });
      await screen.findByTestId("guests-editor");
      fireEvent.click(importMode());
      expect((await screen.findByTestId("import")).getAttribute("data-kind")).toBe("guests");
      expect(screen.queryByTestId("guests-editor")).toBeNull();
    });

    it("keeps the import out of a viewer's reach entirely", () => {
      renderShell({ canManage: false, canEdit: false, module: "guests", sub: "edit" });
      expect(screen.queryByRole("radiogroup")).toBeNull();
      expect(screen.queryByTestId("import")).toBeNull();
    });
  });

  describe("viewer read-only", () => {
    it("hides the import write surface from the guest list", () => {
      renderShell({ canManage: false, canEdit: false, module: "guests", sub: "list" });
      expect(screen.getByTestId("guests")).toBeTruthy();
      expect(screen.queryByTestId("import")).toBeNull();
    });

    it("shows a read-only fallback instead of the invite builder", () => {
      renderShell({ canManage: false, canEdit: false, module: "invite", sub: "template" });
      expect(screen.queryByTestId("invite-builder")).toBeNull();
      expect(screen.getByText(/view-only access/i)).toBeTruthy();
      expect(screen.queryByRole("tablist", { name: "Views" })).toBeNull();
    });

    it("gives the guest list the viewer's read-only plus-one switches", () => {
      renderShell({ canManage: false, canEdit: false, module: "guests", sub: "list" });
      expect(screen.getByTestId("guests").dataset.canEdit).toBe("false");
    });

    it("gives an editor who is not the owner the plus-one switches but not the codes", () => {
      renderShell({ canManage: false, canEdit: true, module: "guests", sub: "list" });
      const guests = screen.getByTestId("guests");
      expect(guests.dataset.canEdit).toBe("true");
      expect(guests.dataset.canManage).toBe("false");
    });

    it("still gives a viewer the read RSVPs view", () => {
      renderShell({ canManage: false, canEdit: false, module: "guests", sub: "rsvps" });
      expect(screen.getByTestId("rsvps")).toBeTruthy();
    });

    it("hands the RSVP view the event from the address, and reports the one picked", () => {
      const onPageEvent = vi.fn();
      renderShell({ module: "guests", sub: "rsvps", pageEvent: "evt_2", onPageEvent });
      expect(screen.getByTestId("rsvps").dataset.event).toBe("evt_2");
      fireEvent.click(screen.getByRole("button", { name: "rsvp-pick-event" }));
      expect(onPageEvent).toHaveBeenCalledWith("evt_9");
    });
  });

  describe("the currency vendor quotes are read in", () => {
    const UNAVAILABLE = /Couldn't load your wedding's currency/;
    const answerSettings = (respond: () => Response) => {
      const rest = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) =>
        String(input).endsWith("/settings") ? respond() : rest(input),
      );
    };
    const inCurrency = (currency: string) => json({ wedding: { ...SETTINGS, currency } });
    const down = () => new Response("{}", { status: 500 });
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
    };
    const currencyOf = (view: string) => screen.queryByTestId(view)?.dataset.currency;

    beforeEach(() => {
      setCachedBudget("wed_1", {
        items: [],
        payments: [],
        budgetTotalMinor: null,
        currency: "USD",
      });
    });
    afterEach(() => {
      __resetBudgetCache();
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it.each([
      { sub: "index", view: "vendors" },
      { sub: "enquiries", view: "enquiries-view" },
    ])("comes from the settings, never the budget, on $view", async ({ sub, view }) => {
      answerSettings(() => inCurrency("JPY"));
      renderShell({ module: "vendors", sub, tier: "crimson" });
      await waitFor(() => expect(currencyOf(view)).toBe("JPY"));
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    });

    it("stays unknown and says so when the settings cannot be read, until a later view reads them", async () => {
      let respond = down;
      answerSettings(() => respond());
      const { setSub } = renderShell({ module: "vendors", sub: "index", tier: "crimson" });
      expect((await screen.findByText(UNAVAILABLE)).textContent).toMatch(
        /so quotes can't be shown or added\. Refresh to try again\.$/,
      );
      expect(currencyOf("vendors")).toBe("unknown");

      setSub("browse");
      expect(await screen.findByTestId("directory-browse")).toBeTruthy();
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
      await settle();

      respond = () => inCurrency("KWD");
      setSub("enquiries");
      await waitFor(() => expect(currencyOf("enquiries-view")).toBe("KWD"));
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    });

    it("reads the currency again for the list and not for its locked card, and once the plan rises", async () => {
      const { setSub, setTier } = renderShell({ module: "vendors", sub: "browse", tier: "gold" });
      await waitFor(() => expect(readsOf("/settings")).toBe(1));
      await settle();
      vi.setSystemTime(epochMilliseconds() + 2 * 60_000);
      setSub("index");
      expect(screen.getByText("Included with Crimson")).toBeTruthy();
      await settle();
      expect(readsOf("/settings")).toBe(1);
      setTier("crimson");
      await waitFor(() => expect(readsOf("/settings")).toBe(2));
    });

    it("is read again on a vendors view once it is a minute old, and a failed read keeps it", async () => {
      let respond = () => inCurrency("AUD");
      answerSettings(() => respond());
      const { setSub } = renderShell({ module: "vendors", sub: "index", tier: "crimson" });
      await waitFor(() => expect(currencyOf("vendors")).toBe("AUD"));
      setSub("enquiries");
      await waitFor(() => expect(currencyOf("enquiries-view")).toBe("AUD"));
      expect(readsOf("/settings")).toBe(1);

      const start = epochMilliseconds();
      vi.setSystemTime(start + 2 * 60_000);
      setSub("browse");
      expect(await screen.findByTestId("directory-browse")).toBeTruthy();
      expect(readsOf("/settings")).toBe(1);
      respond = down;
      setSub("index");
      await waitFor(() => expect(readsOf("/settings")).toBe(2));
      await settle();
      expect(currencyOf("vendors")).toBe("AUD");
      expect(screen.queryByText(UNAVAILABLE)).toBeNull();

      respond = () => inCurrency("JPY");
      vi.setSystemTime(start + 3 * 60_000);
      setSub("enquiries");
      await waitFor(() => expect(currencyOf("enquiries-view")).toBe("JPY"));
    });
  });

  describe("tier gating — the vendor list (Crimson)", () => {
    const BLURB =
      "Keep the vendors you're considering in one list, with their quotes, and link them to your budget.";
    const upgrade = () => screen.queryByRole("button", { name: "Upgrade to Crimson" });

    for (const tier of ["ivory", "gold"] as const) {
      it(`shows what the plan adds in place of the list on ${tier}, and reads no vendors`, async () => {
        renderShell({ module: "vendors", sub: "index", tier });
        const panel = within(screen.getByRole("tabpanel"));
        expect(panel.getByRole("heading", { name: "My vendors" })).toBeTruthy();
        expect(panel.getByText("Included with Crimson")).toBeTruthy();
        expect(panel.getByText(BLURB)).toBeTruthy();
        expect(upgrade()).not.toBeNull();
        expect(screen.queryByTestId("vendors")).toBeNull();
        expect(screen.queryByTestId("overview")).toBeNull();
        await waitFor(() => expect(readsOf("/settings")).toBe(1));
        expect(readsOf("/vendors")).toBe(0);
      });

      it(`opens Browse and Enquiries on ${tier}, and tells both that the list is locked`, async () => {
        const { setSub } = renderShell({ module: "vendors", sub: "browse", tier });
        const browse = await screen.findByTestId("directory-browse");
        expect(browse.dataset.enquiries).toBe("#/w/wed_1/vendors/enquiries");
        setSub("enquiries");
        expect((await screen.findByTestId("enquiries-view")).dataset.listLocked).toBe("true");
        expect(readsOf("/vendors")).toBe(0);
      });
    }

    it("opens the offer of Crimson from the card, with the card's own words", async () => {
      renderShell({ module: "vendors", sub: "index", tier: "gold" });
      fireEvent.click(upgrade()!);
      const dialog = await screen.findByRole("dialog", { name: "Upgrade: Crimson" });
      expect(within(dialog).getByText(BLURB)).toBeTruthy();
    });

    it("gives a co-host the card's words and nothing to buy", () => {
      renderShell({ module: "vendors", sub: "index", tier: "ivory", canManage: false });
      expect(screen.getByText("Included with Crimson")).toBeTruthy();
      expect(screen.getByText(BLURB)).toBeTruthy();
      expect(upgrade()).toBeNull();
    });

    it("says nothing of a currency that did not load over a card that shows no quote", async () => {
      const rest = authFetch.getMockImplementation()!;
      authFetch.mockImplementation(async (input: unknown) =>
        String(input).endsWith("/settings") ? new Response("{}", { status: 500 }) : rest(input),
      );
      const { setSub } = renderShell({ module: "vendors", sub: "enquiries", tier: "ivory" });
      expect(
        await screen.findByText(
          "Couldn't load your wedding's currency, so quotes can't be shown. Refresh to try again.",
        ),
      ).toBeTruthy();
      setSub("index");
      expect(screen.queryByText(/Couldn't load your wedding's currency/)).toBeNull();
    });

    it("turns the card into the list when the plan rises with the page open, and keeps the person there", async () => {
      const { setTier } = renderShell({ module: "vendors", sub: "index", tier: "gold" });
      upgrade()!.focus();
      setTier("crimson");
      expect(await screen.findByTestId("vendors")).toBeTruthy();
      expect(upgrade()).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole("tabpanel"));
      await waitFor(() => expect(readsOf("/vendors")).toBe(1));
    });

    it("turns the list into the card when the plan falls with the page open", async () => {
      const { setTier } = renderShell({ module: "vendors", sub: "index", tier: "crimson" });
      expect(await screen.findByTestId("vendors")).toBeTruthy();
      setTier("gold");
      expect(screen.queryByTestId("vendors")).toBeNull();
      expect(screen.getByText("Included with Crimson")).toBeTruthy();
    });

    it("goes from a listing to Enquiries, and puts focus on the page's heading", async () => {
      renderShell({ module: "vendors", sub: "browse", tier: "ivory" });
      fireEvent.click(await screen.findByText("see-enquiries"));
      expect(await screen.findByTestId("enquiries-view")).toBeTruthy();
      expect(document.activeElement?.tagName).toBe("H2");
    });

    it("tells neither view that the list is locked on Crimson", async () => {
      const { setSub } = renderShell({ module: "vendors", sub: "browse", tier: "crimson" });
      expect((await screen.findByTestId("directory-browse")).dataset.enquiries).toBe("none");
      setSub("enquiries");
      expect((await screen.findByTestId("enquiries-view")).dataset.listLocked).toBe("false");
    });

    it("renders the vendors feature views on Crimson", async () => {
      renderShell({ module: "vendors", sub: "index", tier: "crimson" });
      expect(screen.queryByTestId("overview")).toBeNull();
      const vendors = await screen.findByTestId("vendors");
      expect(vendors.dataset["browseHref"]).toMatch(/[?#&/]browse$|sub=browse/);
    });

    it("renders the browse sub-view on Crimson when active() is 'browse'", async () => {
      renderShell({ module: "vendors", sub: "browse", tier: "crimson" });
      expect(screen.queryByTestId("overview")).toBeNull();
      expect(await screen.findByTestId("directory-browse")).toBeTruthy();
    });

    it.each([
      ["gold", "false"],
      ["crimson", "true"],
    ] as const)("on %s the Budget is told that the vendor list is open: %s", async (tier, open) => {
      renderShell({ module: "budget", tier });
      const budget = await screen.findByTestId("budget");
      expect(budget.dataset["vendorsOpen"]).toBe(open);
    });

    it("headlines Vendors and keeps the My vendors tab below Crimson", () => {
      renderShell({ module: "vendors", sub: "index", tier: "gold" });
      expect(screen.getByRole("heading", { level: 2, name: /Vendors/ })).toBeTruthy();
      expect(screen.getByRole("tab", { name: "My vendors" }).getAttribute("aria-selected")).toBe(
        "true",
      );
    });

    it("keeps the address it was given, whatever the plan", () => {
      const { onModule, onSub } = renderShell({
        module: "vendors",
        sub: "index",
        tier: "ivory",
      });
      expect(screen.getByText("Included with Crimson")).toBeTruthy();
      expect(onModule).not.toHaveBeenCalled();
      expect(onSub).not.toHaveBeenCalled();
    });

    it("passes the tier down to Overview", () => {
      renderShell({ module: "overview", tier: "gold" });
      expect(screen.getByTestId("overview").getAttribute("data-tier")).toBe("gold");
    });
  });

  describe("tier gating — seating module (Gold)", () => {
    it("renders Overview instead on Ivory, and never asks for the chunk", () => {
      renderShell({ module: "seating", sub: "list", tier: "ivory" });
      expect(screen.getByTestId("overview")).toBeTruthy();
      expect(screen.queryByTestId("seating")).toBeNull();
    });

    it("hands each role its own write and download flags on Gold", async () => {
      for (const [canEdit, canManage] of [
        [false, false],
        [true, false],
        [true, true],
      ] as const) {
        const { unmount } = renderShell({
          module: "seating",
          sub: "list",
          tier: "gold",
          canEdit,
          canManage,
        });
        const view = await screen.findByTestId("seating");
        expect({
          edit: view.getAttribute("data-can-edit"),
          manage: view.getAttribute("data-can-manage"),
          slug: view.getAttribute("data-slug"),
        }).toEqual({ edit: String(canEdit), manage: String(canManage), slug: "r-and-v" });
        unmount();
      }
    });

    it("offers List and Floor, and hands the view to the one seating panel", async () => {
      const { onSub } = renderShell({ module: "seating", sub: "floor", tier: "gold" });
      expect(screen.getByRole("tab", { name: /List/ }).getAttribute("aria-selected")).toBe("false");
      expect(screen.getByRole("tab", { name: /Floor/ }).getAttribute("aria-selected")).toBe("true");
      const view = await screen.findByTestId("seating");
      expect(view.getAttribute("data-view")).toBe("floor");

      fireEvent.click(screen.getByRole("tab", { name: /List/ }));
      expect(onSub).toHaveBeenCalledWith("list");
      expect(screen.getByTestId("seating")).toBe(view);
      expect(view.getAttribute("data-view")).toBe("list");
    });

    it("reads an old index route as the list", async () => {
      renderShell({ module: "seating", sub: "index", tier: "gold" });
      expect((await screen.findByTestId("seating")).getAttribute("data-view")).toBe("list");
    });
  });

  describe("tier gating — registry module (Gold)", () => {
    it("renders Overview instead on Ivory", () => {
      renderShell({ module: "registry", sub: "list", tier: "ivory" });
      expect(screen.getByTestId("overview")).toBeTruthy();
      expect(screen.queryByTestId("registry")).toBeNull();
    });

    it("renders the gift list on Gold", async () => {
      renderShell({ module: "registry", sub: "list", tier: "gold" });
      expect(screen.queryByTestId("overview")).toBeNull();
      expect((await screen.findByTestId("registry")).getAttribute("data-view")).toBe("list");
    });

    it("renders the gift log on the gifts sub", async () => {
      renderShell({ module: "registry", sub: "gifts", tier: "gold" });
      const view = await screen.findByTestId("registry");
      expect(view.getAttribute("data-view")).toBe("gifts");
      expect(view.getAttribute("data-slug")).toBe("r-and-v");
    });

    it("stays open on Crimson, which includes everything Gold does", async () => {
      renderShell({ module: "registry", sub: "list", tier: "crimson" });
      expect((await screen.findByTestId("registry")).getAttribute("data-view")).toBe("list");
    });

    it("gives a viewer the module read-only rather than hiding it", async () => {
      renderShell({
        canManage: false,
        canEdit: false,
        module: "registry",
        sub: "gifts",
        tier: "gold",
      });
      expect(within(rail()).getByRole("button", { name: /Registry/ })).toBeTruthy();
      expect((await screen.findByTestId("registry")).getAttribute("data-view")).toBe("gifts");
    });

    it("offers both sub-tabs and reports a switch up", async () => {
      const { onSub } = renderShell({
        module: "registry",
        sub: "list",
        tier: "gold",
      });
      expect(screen.getByRole("tab", { name: /Gift list/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("tab", { name: /Gifts received/ }));
      expect(onSub).toHaveBeenCalledWith("gifts");
      expect((await screen.findByTestId("registry")).getAttribute("data-view")).toBe("gifts");
    });
  });

  describe("tier gating — checklist, run sheet and budget (Gold)", () => {
    it.each(["checklist", "run-sheet", "budget"] as const)(
      "renders Overview instead of %s on Ivory",
      (id) => {
        renderShell({ module: id, tier: "ivory" });
        expect(screen.getByTestId("overview")).toBeTruthy();
        expect(screen.queryByTestId(id)).toBeNull();
        expect(screen.getByRole("heading", { name: /Overview/ })).toBeTruthy();
      },
    );

    it.each(["checklist", "run-sheet", "budget"] as const)("renders %s on Gold", async (id) => {
      renderShell({ module: id, tier: "gold" });
      expect(await screen.findByTestId(id)).toBeTruthy();
      expect(screen.queryByTestId("overview")).toBeNull();
    });

    it("hands the run sheet the tier and role, and a way to the checklist only to an editor", async () => {
      const editor = renderShell({
        module: "run-sheet",
        tier: "gold",
        canEdit: true,
        role: "editor",
      });
      const view = await screen.findByTestId("run-sheet");
      expect(view.dataset).toMatchObject({ tier: "gold", role: "editor", canEdit: "true" });
      fireEvent.click(screen.getByRole("button", { name: "open-checklist" }));
      expect(editor.onModule).toHaveBeenCalledWith("checklist");
      cleanup();

      renderShell({ module: "run-sheet", tier: "gold", canEdit: false, role: "viewer" });
      expect((await screen.findByTestId("run-sheet")).dataset).toMatchObject({
        role: "viewer",
        canEdit: "false",
      });
      expect(
        (screen.getByRole("button", { name: "open-checklist" }) as HTMLButtonElement).disabled,
      ).toBe(true);
    });

    it.each([true, false])("hands the checklist the caller's owner flag (%s)", (canManage) => {
      renderShell({ module: "checklist", tier: "gold", canManage, canEdit: true });
      expect(screen.getByTestId("checklist").getAttribute("data-can-manage")).toBe(
        String(canManage),
      );
    });

    it("opens the module once the tier rises, without a remount", () => {
      const [tier, setTier] = createSignal<Tier>("ivory");
      render(() => (
        <ModuleShell
          weddingId="wed_1"
          weddingName="R & V"
          weddingSlug="r-and-v"
          callerRole="owner"
          canManage
          canEdit
          module="budget"
          sub="index"
          onModule={vi.fn()}
          onSub={vi.fn()}
          tier={tier()}
          entitlements={[]}
          guestCap={100}
        />
      ));
      expect(screen.queryByTestId("budget")).toBeNull();
      setTier("gold");
      flush();
      expect(screen.getByTestId("budget")).toBeTruthy();
    });
  });

  describe("the locked cards' downloads", () => {
    class NoopResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    beforeEach(() => vi.stubGlobal("ResizeObserver", NoopResizeObserver));
    afterEach(() => vi.unstubAllGlobals());

    const openBudgetCard = () => {
      const railNav = screen
        .getAllByRole("navigation", { name: /Wedding modules/i })
        .find((nav) => !nav.closest('[role="dialog"]'))!;
      fireEvent.click(within(railNav).getByRole("button", { name: /^Budget/ }));
    };

    it("offers an owner the budget file, named for the wedding", async () => {
      renderShell({ canManage: true, tier: "ivory" });
      openBudgetCard();
      const offer = await screen.findByTestId("locked-export");
      expect(offer.dataset.slug).toBe("r-and-v");
      expect(offer.dataset.path).toBe("/budget.csv");
    });

    it("offers an editor nothing", async () => {
      renderShell({ canManage: false, canEdit: true, tier: "ivory" });
      openBudgetCard();
      expect(await screen.findByText("Included with Gold")).toBeTruthy();
      expect(screen.queryByTestId("locked-export")).toBeNull();
    });
  });

  describe("sub-tab keyboard semantics (APG tabs, manual activation)", () => {
    const tabs = () => screen.getAllByRole("tab");

    it("keeps only the selected tab in the tab order", () => {
      renderShell({ module: "guests", sub: "edit" });
      const order = tabs().map((t) => [t.textContent, t.getAttribute("tabindex")]);
      expect(order).toEqual([
        ["Households", "-1"],
        ["Edit", "0"],
        ["RSVPs", "-1"],
        ["Questions", "-1"],
        ["Answers", "-1"],
      ]);
    });

    it("points every tab at the module's one panel, and the panel back at the selected tab", () => {
      renderShell({ module: "guests", sub: "rsvps" });
      const panel = screen.getByRole("tabpanel");
      expect(panel.id).toBe("subpanel-guests");
      for (const tab of tabs()) expect(tab.getAttribute("aria-controls")).toBe("subpanel-guests");
      expect(panel.getAttribute("aria-labelledby")).toBe("subtab-guests-rsvps");
      expect(document.getElementById("subtab-guests-rsvps")?.textContent).toBe("RSVPs");
    });

    it("moves focus with the arrow keys without selecting", () => {
      const { onSub } = renderShell({ module: "guests", sub: "list" });
      const [households, edit] = tabs();
      households!.focus();
      fireEvent.keyDown(households!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(edit);
      expect(onSub).not.toHaveBeenCalled();
      expect(screen.queryByTestId("guests-editor")).toBeNull();
    });

    it("wraps at both ends", () => {
      renderShell({ module: "guests", sub: "list" });
      const list = tabs();
      const [households, , , , answers] = list;
      households!.focus();
      fireEvent.keyDown(households!, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(answers);
      fireEvent.keyDown(answers!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(households);
    });

    it("jumps to the ends with Home and End", () => {
      renderShell({ module: "guests", sub: "edit" });
      const [households, edit, , , answers] = tabs();
      edit!.focus();
      fireEvent.keyDown(edit!, { key: "End" });
      expect(document.activeElement).toBe(answers);
      fireEvent.keyDown(answers!, { key: "Home" });
      expect(document.activeElement).toBe(households);
    });

    it("selects the focused tab on click, and only then swaps the panel", async () => {
      const { onSub } = renderShell({ module: "guests", sub: "list" });
      const [, edit] = tabs();
      edit!.focus();
      fireEvent.click(edit!);
      expect(onSub).toHaveBeenCalledWith("edit");
      expect(await screen.findByTestId("guests-editor")).toBeTruthy();
      expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
        "subtab-guests-edit",
      );
    });

    it("claims no tab role at all for a module with a single view", () => {
      renderShell({ module: "overview" });
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.queryByRole("tab")).toBeNull();
      expect(screen.queryByRole("tabpanel")).toBeNull();
      expect(document.querySelector("[data-view-bar]")).toBeNull();
    });

    it("holds the sub-tabs in a bar named for the module, outside its panel", () => {
      renderShell({ module: "guests", sub: "list" });
      const bar = screen.getByRole("region", { name: "Guests controls" });
      const strip = within(bar).getByRole("tablist", { name: "Views" });
      const panel = screen.getByRole("tabpanel");
      expect(panel.contains(bar)).toBe(false);
      for (const tab of within(strip).getAllByRole("tab")) {
        expect(tab.getAttribute("aria-controls")).toBe(panel.id);
      }
    });

    it("re-mints the tab/panel id pair when the module changes", () => {
      const { setModule, setSub } = renderShell({ module: "guests", sub: "list" });
      expect(screen.getByRole("tabpanel").id).toBe("subpanel-guests");
      setModule("settings");
      setSub("hosts");
      const panel = screen.getByRole("tabpanel");
      expect(panel.id).toBe("subpanel-settings");
      expect(panel.getAttribute("aria-labelledby")).toBe("subtab-settings-hosts");
      expect(document.getElementById("subtab-settings-hosts")).toBeTruthy();
    });
  });

  describe("invite message links", () => {
    const CODES = { name: "Invite, Codes" };
    const HOUSEHOLDS = { name: "Guests, Households" };

    it("gives each place its own address, for a click that opens it in a new tab", async () => {
      renderShell({ module: "guests", sub: "list" });
      const guests = within(screen.getByTestId("guests"));
      expect(guests.getByRole("link", CODES).getAttribute("href")).toBe("#/w/wed_1/invite/codes");
    });

    it("moves a Households reader to Codes, the message's place, in one step", async () => {
      const { onModule, onSub, setModule, setSub } = renderShell({
        module: "invite",
        sub: "template",
      });
      await screen.findByTestId("invite-builder");
      setModule("guests");
      setSub("list");
      onSub.mockClear();
      const mountsBefore = builderMounts;

      fireEvent.click(within(screen.getByTestId("guests")).getByRole("link", CODES));

      expect(onModule.mock.calls).toEqual([["invite", "codes"]]);
      expect(onSub).not.toHaveBeenCalled();
      expect(screen.getByTestId("codes")).toBeTruthy();
      expect((await screen.findByTestId("invite-builder")).getAttribute("data-view")).toBe("codes");
      expect(builderMounts).toBe(mountsBefore + 1);
    });

    it("sends the message's reader in Codes to Households", async () => {
      const { onModule } = renderShell({ module: "invite", sub: "codes" });

      const builder = await screen.findByTestId("invite-builder");
      fireEvent.click(within(builder).getByRole("link", HOUSEHOLDS));

      expect(onModule.mock.calls).toEqual([["guests", "list"]]);
      expect(screen.getByTestId("guests")).toBeTruthy();
    });

    it("asks nothing more when the move is refused", async () => {
      const { onModule, onSub } = renderShell({
        module: "invite",
        sub: "codes",
        refuseModule: true,
      });

      const builder = await screen.findByTestId("invite-builder");
      fireEvent.click(within(builder).getByRole("link", HOUSEHOLDS));

      expect(onModule).toHaveBeenCalledTimes(1);
      expect(onSub).not.toHaveBeenCalled();
      expect(screen.getByTestId("invite-builder")).toBeTruthy();
    });

    it("links an editor co-host to Codes, where the message is written", () => {
      renderShell({ canManage: false, canEdit: true, module: "guests", sub: "list" });

      const households = screen.getByTestId("guests");
      expect(within(households).getByRole("link", CODES)).toBeTruthy();
    });

    it("moves focus to the new view's heading", () => {
      renderShell({ module: "guests", sub: "list" });

      fireEvent.click(within(screen.getByTestId("guests")).getByRole("link", CODES));

      expect(document.activeElement).toBe(
        screen.getByRole("heading", { level: 2, name: "Invite" }),
      );
    });
  });
});
