// @vitest-environment happy-dom
import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, within } from "@tools/solid-testing";
import { createEffect, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isModule, isSubOf, type Module } from "../../src/lib/dashboard-route";
import type { Tier } from "../../src/lib/tiers";
import type { WeddingRole } from "../../src/lib/wedding-roles";

/**
 * ModuleShell is the IA replacement for the flat tab bar: a left module rail
 * (Overview / Events / Guests / Invite / Settings) plus, inside a module that
 * has them, a row of sub-tabs. The active module + sub are controlled by the
 * parent (OrganiserApp owns the URL hash). The leaf panels are stubbed to
 * data-testids so this asserts only the shell glue: module navigation + active
 * state, sub-tab routing, role-gated sub visibility, and that a viewer / co-host
 * never reaches a write-only or owner-only sub even via a stale deep link.
 */

// The locked card's download, stubbed: the real one reads `useAuth()`. What the
// shell owns is handing the sidebar the owner flag and the wedding's slug, so
// the stub shows both ends of that.
vi.mock("../../src/components/LockedExport", () => ({
  default: (p: { weddingSlug: string; spec: { path: string } }) => (
    <div data-testid="locked-export" data-slug={p.weddingSlug} data-path={p.spec.path} />
  ),
}));

// `tier` is on the mock deliberately. The shell is the only place its two ends
// meet — Overview's own tests pass the prop directly — and a required prop
// means deleting the pass-down fails typecheck while quietly passing a constant
// does not. Rendering it here is what makes the wrong value visible.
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
vi.mock("../../src/components/EventTable", () => ({
  default: (p: { weddingId: string }) => <div data-testid="events">{p.weddingId}</div>,
}));
vi.mock("../../src/components/EventsEditor", () => ({
  default: (p: { weddingId: string }) => <div data-testid="events-editor">{p.weddingId}</div>,
}));
vi.mock("../../src/components/GuestsEditor", () => ({
  default: (p: { weddingId: string }) => <div data-testid="guests-editor">{p.weddingId}</div>,
}));
// The three leaves that carry the invite-message links render the slot, so the
// shell's own links — the real component, wired to the shell's navigation — are
// clickable here. An optional slot dropped from the shell is otherwise silent.
// Surfaces both role flags too: the plus-one switches follow `canEdit` and the
// code controls `canManage`, and passing one where the other belongs would
// type-check.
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
  // Surfaces `kind`: the whole point of the split is that the events module gets
  // an events import and the guests module a guests one, and a mock that reads
  // only weddingId would keep passing if both panels asked for the same sheet.
  default: (p: { weddingId: string; kind: string }) => (
    <div data-testid="import" data-kind={p.kind}>
      {p.weddingId}
    </div>
  ),
}));
// Surfaces the owner flag and the slug: the download is owner-only, and passing
// `canEdit` where `canManage` belongs would type-check and offer an editor a
// file the API refuses.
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
    </div>
  ),
}));
// Counts mounts, so a test can tell a move that passed through the builder on
// its way somewhere else from one that never touched it. Surfaces the wedding
// name and `canEdit` too: the builder's copy action writes the name into the
// message and marks a household sent only for an owner or editor, and passing
// `canManage` where `canEdit` belongs would type-check.
let builderMounts = 0;
// Set by a test that stands in for the builder's phone pill, which hides the
// shell's own strip while it is mounted. The pill mounts when the test says,
// as the real one does once the builder's read is in: a builder chunk already
// loaded mounts in the same render, so the builder mounting is no gate.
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
      inviteMessageLinks?: JSX.Element;
    }) => {
      builderMounts += 1;
      if (builderReplacesTabs) {
        // Two replacements, the first released twice: only the second, held
        // until the builder goes, keeps the strip hidden.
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
        </div>
      );
    },
  };
});
vi.mock("../../src/components/RemintPanel", () => ({
  default: (p: {
    weddingId: string;
    onReminted?: () => void;
    inviteMessageLinks?: JSX.Element;
  }) => (
    <div data-testid="codes">
      <button type="button" onClick={() => p.onReminted?.()}>
        stub-remint
      </button>
      {p.weddingId}
      {p.inviteMessageLinks}
    </div>
  ),
}));
vi.mock("../../src/components/HostsPanel", () => ({
  // Surfaces the role it was handed, for the same reason SettingsPanel surfaces
  // canEditRsvpDeadline below: `callerRole={props.callerRole}` is the one line connecting
  // the caller's seat to what the panel offers — the add form, the role and
  // remove controls, and the roles an owner may grant — and with the mock
  // reading only weddingId, a wrong role there would leave every test green.
  // `canLeave` is surfaced for the same reason: it is derived here, and nothing
  // downstream can see a wrong derivation.
  // The tier too: below Gold it names the helper role as needing Gold.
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
  // Surfaces canEditRsvpDeadline: it is the one line connecting the API's
  // co-host deadline write to a real co-host, and nothing else can see it.
  default: (p: {
    weddingId: string;
    canManage: boolean;
    canEditRsvpDeadline?: boolean;
    exportPage?: { href: string; onOpen: () => void };
  }) => (
    <div
      data-testid="settings"
      data-can-manage={String(p.canManage)}
      data-can-edit-rsvp={String(p.canEditRsvpDeadline)}
      data-export-href={p.exportPage?.href}
    >
      {p.weddingId}
      <button onClick={() => p.exportPage?.onOpen()}>settings-open-export</button>
    </div>
  ),
}));
// Surfaces the owner flag and the slug: the first decides whether the page
// offers the download at all, the second names the saved file. And the way to
// the owners, which only a non-owner is shown.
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
  default: (p: { weddingId: string }) => <div data-testid="vendors">{p.weddingId}</div>,
}));
vi.mock("../../src/components/RegistryView", () => ({
  // Surfaces `view`: both sub-tabs mount the SAME component, so a mock reading
  // only weddingId would keep passing with the gift list and the gift log wired
  // to the same sub. Surfaces `weddingSlug` too, because the gift-log export
  // names the downloaded file after it and a dropped prop is otherwise silent.
  default: (p: { weddingId: string; view: string; weddingSlug: string }) => (
    <div data-testid="registry" data-view={p.view} data-slug={p.weddingSlug}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/DirectoryBrowseView", () => ({
  default: (p: { weddingId: string }) => <div data-testid="directory-browse">{p.weddingId}</div>,
}));
vi.mock("../../src/components/ChecklistView", () => ({
  // The owner flag decides how the starter checklist asks for a missing
  // wedding date, and a dropped prop is otherwise silent.
  default: (p: { weddingId: string; canManage: boolean }) => (
    <div data-testid="checklist" data-can-manage={String(p.canManage)}>
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/RunSheetView", () => ({
  // Surfaces what the shell derives for it: the tier (below Gold the view says
  // the run sheet is not available), the role, and whether the reader may go
  // and set times on the checklist.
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
  default: (p: { weddingId: string }) => <div data-testid="budget">{p.weddingId}</div>,
}));
vi.mock("../../src/components/SeatingView", () => ({
  // Surfaces the two role flags: the shell is the one place a role becomes
  // them, and a swapped pair would show a viewer the write controls.
  default: (p: {
    weddingId: string;
    weddingSlug: string;
    canEdit: boolean;
    canManage: boolean;
  }) => (
    <div
      data-testid="seating"
      data-slug={p.weddingSlug}
      data-can-edit={String(p.canEdit)}
      data-can-manage={String(p.canManage)}
    >
      {p.weddingId}
    </div>
  ),
}));
vi.mock("../../src/components/EnquiriesView", () => ({
  default: (p: { weddingId: string }) => <div data-testid="enquiries-view">{p.weddingId}</div>,
}));

import ModuleShell, { PANEL_LOADER_KEYS } from "../../src/components/ModuleShell";

/** Render with controllable module + sub signals so a test can drive the
 *  parent's "active view" the way OrganiserApp would on a hash change. */
function renderShell(opts: {
  canManage?: boolean;
  canEdit?: boolean;
  module?: Module;
  sub?: string;
  /** Defaults to Ivory, the tier that opens nothing paid. */
  tier?: Tier;
  entitlements?: string[];
  guestCap?: number;
  /** Stand in for a declined unsaved-changes prompt: every module switch is
   *  refused and the route stays where it is. */
  refuseModule?: boolean;
  /** The caller's role; derived from the two flags when a test names none. */
  role?: WeddingRole;
  onLeftWedding?: () => void;
  rsvpEvent?: string;
  onRsvpEvent?: (eventId: string) => void;
}) {
  const [module, setModule] = createSignal<Module>(opts.module ?? "overview");
  const [sub, setSub] = createSignal(opts.sub ?? "index");
  const onModule = vi.fn((m: Module, next?: string) => {
    if (opts.refuseModule) return;
    // Mirror OrganiserApp: a module switch lands on the sub asked for when the
    // module has it, else on the module default, in one write of the route.
    // Both land in one flush, so the shell never renders the new module with the old sub.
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
  const utils = render(() => (
    <ModuleShell
      weddingId="wed_1"
      weddingName="R & V"
      weddingSlug="r-and-v"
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
      tier={opts.tier ?? "ivory"}
      entitlements={opts.entitlements ?? []}
      guestCap={opts.guestCap ?? 100}
      onLeftWedding={opts.onLeftWedding}
      rsvpEvent={opts.rsvpEvent}
      onRsvpEvent={opts.onRsvpEvent}
    />
  ));
  // A test's own move of the route is drawn at once, as a click's would be.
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
  };
}

describe("ModuleShell", () => {
  afterEach(() => cleanup());

  /** The persistent rail. The nav also renders a narrow-container sheet trigger,
   *  so module queries are scoped to the rail landmark rather than the document. */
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

  it("moves an Overview card's target module and sub in one step", () => {
    const { onModule, onSub } = renderShell({});
    fireEvent.click(screen.getByRole("button", { name: "overview-to-rsvps" }));
    expect(onModule.mock.calls).toEqual([["guests", "rsvps"]]);
    expect(onSub).not.toHaveBeenCalled();
    expect(screen.getByTestId("rsvps")).toBeTruthy();
  });

  it("shows the Events sub-tabs (List + Edit) and switches to the events editor", async () => {
    const { onSub } = renderShell({ module: "events", sub: "list" });
    expect(screen.getByRole("tab", { name: /List/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /Edit/ })).toBeTruthy();
    // The read view shows the events table.
    expect(screen.getByTestId("events")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Edit/ }));
    expect(onSub).toHaveBeenCalledWith("edit");
    // `findBy`, not `getBy`: the editor is lazy() — it arrives a microtask after
    // the tab is chosen, behind the panel's Suspense fallback.
    expect(await screen.findByTestId("events-editor")).toBeTruthy();
    expect(screen.queryByTestId("events")).toBeNull();
  });

  it("hides the Events Edit sub from a read-only viewer", () => {
    // A viewer can't edit — the editor-only Edit sub is filtered out, so the
    // sub-tab bar collapses to a single view and the editor is never reachable.
    renderShell({ canManage: false, canEdit: false, module: "events", sub: "edit" });
    expect(screen.queryByRole("tab", { name: /Edit/ })).toBeNull();
    expect(screen.queryByTestId("events-editor")).toBeNull();
    // Falls back to the read events table.
    expect(screen.getByTestId("events")).toBeTruthy();
  });

  it("shows the Guests sub-tabs (Households + RSVPs) and switches between them", () => {
    const { onSub } = renderShell({ module: "guests", sub: "list" });
    expect(screen.getByRole("tab", { name: /Households/ })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /RSVPs/ })).toBeTruthy();
    // The Households sub is a READ view now — the import moved into Edit.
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
    // The builder is lazy() — awaited for the same reason the events editor is.
    const builder = await screen.findByTestId("invite-builder");
    expect(builder.getAttribute("data-view")).toBe("codes");
    expect(codes.compareDocumentPosition(builder) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A re-mint tells the builder, so its message reads the new codes.
    expect(builder.getAttribute("data-codes-revision")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "stub-remint" }));
    expect(builder.getAttribute("data-codes-revision")).toBe("1");
  });

  it("gives an editor co-host Codes for the message, without the owner's re-mint", async () => {
    // The message is written in Codes, and an editor writes it; re-minting
    // every code stays the owner's.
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
      // The owner's re-mint is Codes' alone.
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
      // Until the view's own way between views mounts, the strip is there to
      // leave by.
      const views = screen.getByRole("tablist", { name: "Views" });
      await screen.findByTestId("invite-builder");
      expect(views.closest(".hidden")).toBeNull();
      setPillMounted(true);
      // Hidden, not removed: the panel is still named by its chosen tab.
      expect(views.isConnected).toBe(true);
      expect(views.closest(".hidden")).not.toBeNull();
      const panel = document.getElementById(
        screen.getByRole("tab", { name: "Style", hidden: true }).getAttribute("aria-controls")!,
      )!;
      expect(document.getElementById(panel.getAttribute("aria-labelledby")!)).not.toBeNull();
      // A release counts once, however often it is called: the held one still
      // hides the strip.
      expect(views.closest(".hidden")).not.toBeNull();

      // Leaving the view releases it, and the next module's strip shows.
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
    // Without these, swapping canEditRsvpDeadline to props.canManage (or
    // dropping it) leaves the whole feature dead in the portal with every
    // organiser and API test still green.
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

  /**
   * 15. Anyone but an owner who opens the export page's address is sent to
   *     another view and never told only an owner can download it; or the page
   *     is handed the wrong owner flag or slug.
   * 16. The delete dialog's pointer to the page, or a non-owner's way to the
   *     owners, lands somewhere else.
   */
  describe("export — the whole wedding as one archive", () => {
    it.each([
      ["owner", true, true],
      ["editor", false, true],
      ["viewer", false, false],
    ] as const)(
      "15. opens the export page for an %s, handed whether they own it",
      (role, canManage, canEdit) => {
        renderShell({ role, canManage, canEdit, module: "settings", sub: "export" });
        // The view's tab is there for every seat, named, and chosen.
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

  describe("co-hosts — the panel is handed the caller's own role", () => {
    // What the panel offers — adding someone, changing or removing a seat, and
    // which roles may be granted — all follows from the caller's role, so the
    // role has to survive the trip from OrganiserApp through this shell intact.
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

  /**
   * The CSV import moved out of the Guests READ tab (where it sat above the
   * household list carrying BOTH sheets) and into each module's Edit sub, as the
   * alternative to the on-page editor. These pin the two halves that have no
   * visible symptom when they break: that Edit offers the choice at all, and that
   * each module's import is scoped to its OWN sheet.
   */
  describe("chunk prefetch map", () => {
    it("keys PANEL_LOADERS on module:sub pairs that actually exist", () => {
      // `warmPanel` looks these up as `${module}:${sub}` and swallows a miss
      // (`?.()` + `.catch(() => {})`), so a key naming a module or sub that no
      // longer exists is invisible: no error, no failing test, just the hover
      // prefetch quietly dead and `PanelLoading` flashing on every Edit click.
      // The `schedule` → `events` rename is exactly that hazard, and this is the
      // same drift-guard shape the root CLAUDE.md prescribes for any constant
      // that has to agree with a string somewhere else.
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
      // `EditWorkspace` now `lazy()`-loads ImportPanel, so the mount lands a
      // tick after the click even though nothing is actually fetched (mocked).
      expect((await screen.findByTestId("import")).getAttribute("data-kind")).toBe("guests");
      expect(screen.queryByTestId("guests-editor")).toBeNull();
    });

    it("swaps the events editor for an EVENTS import", async () => {
      renderShell({ module: "events", sub: "edit" });
      await screen.findByTestId("events-editor");
      fireEvent.click(importMode());
      expect((await screen.findByTestId("import")).getAttribute("data-kind")).toBe("events");
      expect(screen.queryByTestId("events-editor")).toBeNull();
    });

    it("keeps the import out of a viewer's reach entirely", () => {
      // Edit is editor-gated, so a viewer deep-linking it lands on the read view
      // and never sees the mode switch, let alone the import.
      renderShell({ canManage: false, canEdit: false, module: "events", sub: "edit" });
      expect(screen.queryByRole("radiogroup")).toBeNull();
      expect(screen.queryByTestId("import")).toBeNull();
    });
  });

  describe("viewer read-only", () => {
    it("hides the import write surface from the guest list", () => {
      renderShell({ canManage: false, canEdit: false, module: "guests", sub: "list" });
      expect(screen.getByTestId("guests")).toBeTruthy();
      // Import is a pure write surface — a viewer doesn't see it.
      expect(screen.queryByTestId("import")).toBeNull();
    });

    it("shows a read-only fallback instead of the invite builder", () => {
      renderShell({ canManage: false, canEdit: false, module: "invite", sub: "template" });
      expect(screen.queryByTestId("invite-builder")).toBeNull();
      expect(screen.getByText(/view-only access/i)).toBeTruthy();
      // Every invite view is an editor's, so a viewer is drawn no views at all.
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
      const onRsvpEvent = vi.fn();
      renderShell({ module: "guests", sub: "rsvps", rsvpEvent: "evt_2", onRsvpEvent });
      expect(screen.getByTestId("rsvps").dataset.event).toBe("evt_2");
      fireEvent.click(screen.getByRole("button", { name: "rsvp-pick-event" }));
      expect(onRsvpEvent).toHaveBeenCalledWith("evt_9");
    });
  });

  /**
   * A locked module has no page. The shell coerces it to Overview, so a deep
   * link or a stale hash naming one lands on a real view rather than on an
   * empty panel — the upgrade is offered on the faded nav row instead.
   */
  describe("tier gating — vendors module (Crimson)", () => {
    it("renders Overview instead on Ivory", () => {
      renderShell({ module: "vendors", sub: "index", tier: "ivory" });
      expect(screen.getByTestId("overview")).toBeTruthy();
      expect(screen.queryByTestId("vendors")).toBeNull();
      expect(screen.queryByTestId("directory-browse")).toBeNull();
    });

    // The three vendors panels are `lazy()`, like the registry and for the same
    // reason, so a mounted one arrives a microtask after the render. Every
    // positive assertion here has to await it; the NEGATIVE ones deliberately
    // do not, because the point of the locked case is that the chunk is never
    // asked for at all.
    it("renders the vendors feature views on Crimson", async () => {
      renderShell({ module: "vendors", sub: "index", tier: "crimson" });
      expect(screen.queryByTestId("overview")).toBeNull();
      expect(await screen.findByTestId("vendors")).toBeTruthy();
    });

    it("renders the browse sub-view on Crimson when active() is 'browse'", async () => {
      renderShell({ module: "vendors", sub: "browse", tier: "crimson" });
      expect(screen.queryByTestId("overview")).toBeNull();
      expect(await screen.findByTestId("directory-browse")).toBeTruthy();
    });

    it("stays locked on Gold, which opens every other module", () => {
      renderShell({ module: "vendors", sub: "index", tier: "gold" });
      expect(screen.getByTestId("overview")).toBeTruthy();
      expect(screen.queryByTestId("vendors")).toBeNull();
    });

    it("headlines the coerced module as Overview rather than as Vendors", () => {
      // The header, the sub-tabs and the rail's active row all read the same
      // coerced module, so nothing on screen claims a module that is not there.
      renderShell({ module: "vendors", sub: "index", tier: "gold" });
      expect(screen.getByRole("heading", { name: /Overview/ })).toBeTruthy();
      expect(screen.queryByRole("tab", { name: /My vendors/ })).toBeNull();
    });

    it("coerces without touching the route", () => {
      // The shell does not own the hash — `Dashboard` does — and pushing
      // history from a render path invites loops. So the hash keeps saying
      // `vendors` while Overview renders: stable, if not self-describing. This
      // is the only falsifiable form of that guarantee.
      const { onModule, onSub } = renderShell({
        module: "vendors",
        sub: "index",
        tier: "ivory",
      });
      expect(screen.getByTestId("overview")).toBeTruthy();
      expect(onModule).not.toHaveBeenCalled();
      expect(onSub).not.toHaveBeenCalled();
    });

    it("passes the tier down to Overview", () => {
      // Overview gates its own cards on the same predicate, so a shell that
      // forgot to thread the prop would put a card linking to a locked module
      // on the page the coercion sends you to.
      renderShell({ module: "overview", tier: "gold" });
      expect(screen.getByTestId("overview").getAttribute("data-tier")).toBe("gold");
    });
  });

  describe("tier gating — seating module (Gold)", () => {
    it("renders Overview instead on Ivory, and never asks for the chunk", () => {
      renderShell({ module: "seating", sub: "index", tier: "ivory" });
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
          sub: "index",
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
  });

  /**
   * `RegistryView` is `lazy()`, so a mounted registry panel arrives a microtask
   * after the render — every positive assertion here has to await it. The
   * NEGATIVE ones do not, and deliberately are not awaited: the point of the
   * locked case is that the chunk is never asked for at all.
   */
  describe("tier gating — registry module (Gold)", () => {
    it("renders Overview instead on Ivory", () => {
      // A wedding below Gold answers 402 on every registry route, so the
      // coercion has to keep the views unmounted, or the module fires a
      // guaranteed-failing fetch.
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
      // The export names its file after the slug, so the shell has to hand it down.
      expect(view.getAttribute("data-slug")).toBe("r-and-v");
    });

    it("stays open on Crimson, which includes everything Gold does", async () => {
      renderShell({ module: "registry", sub: "list", tier: "crimson" });
      expect((await screen.findByTestId("registry")).getAttribute("data-view")).toBe("list");
    });

    it("gives a viewer the module read-only rather than hiding it", async () => {
      // Role and tier gate different things: a Gold wedding's viewer gets the
      // read view, with the write controls gated INSIDE RegistryView by
      // canEdit rather than by hiding the module.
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

  /**
   * Budget and the checklist are read views with no sub-tabs, eager rather than
   * lazy, so their panels are in the DOM on the same render. Both answer 402
   * below Gold, reads included, so a locked one must never mount.
   */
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

    // The run sheet is its own chunk, so it may land after the first paint.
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
      // The list refetch after a purchase changes the tier prop on the same
      // shell; the coercion has to follow it rather than holding Overview.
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

  /**
   * An owner's locked Budget card offers the module's rows as a file. Only an
   * owner's: every export is owner-only, and `canEdit` is the flag that would
   * type-check in `canManage`'s place.
   */
  describe("the locked cards' downloads", () => {
    /** Kobalte's popper observes its elements; happy-dom ships no
     *  `ResizeObserver`, and runs no layout for one to report. */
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

  /**
   * The sub-tab strip follows the APG tabs pattern with **manual activation**:
   * arrows move focus, Enter/Space selects. That choice is load-bearing rather
   * than stylistic — every panel behind a tab mounts a view that fetches, so
   * selection-follows-focus would fire a request per keypress on the way past.
   * These tests pin the half of the pattern that has no visible symptom when it
   * breaks: the roving tabindex, the wiring between tab and panel, and the fact
   * that moving focus does *not* select.
   */
  describe("sub-tab keyboard semantics (APG tabs, manual activation)", () => {
    /** Guests carries three visible tabs for an editor — Households / Edit /
     *  RSVPs — so Home and End have somewhere to travel that the arrows don't. */
    const tabs = () => screen.getAllByRole("tab");

    it("keeps only the selected tab in the tab order", () => {
      renderShell({ module: "guests", sub: "edit" });
      const order = tabs().map((t) => [t.textContent, t.getAttribute("tabindex")]);
      expect(order).toEqual([
        ["Households", "-1"],
        ["Edit", "0"],
        ["RSVPs", "-1"],
      ]);
    });

    it("points every tab at the module's one panel, and the panel back at the selected tab", () => {
      renderShell({ module: "guests", sub: "rsvps" });
      const panel = screen.getByRole("tabpanel");
      expect(panel.id).toBe("subpanel-guests");
      for (const tab of tabs()) expect(tab.getAttribute("aria-controls")).toBe("subpanel-guests");
      // The panel names itself after whichever tab is selected, so a screen
      // reader entering the panel hears the view it is actually in.
      expect(panel.getAttribute("aria-labelledby")).toBe("subtab-guests-rsvps");
      expect(document.getElementById("subtab-guests-rsvps")?.textContent).toBe("RSVPs");
    });

    it("moves focus with the arrow keys without selecting", () => {
      const { onSub } = renderShell({ module: "guests", sub: "list" });
      const [households, edit] = tabs();
      households!.focus();
      fireEvent.keyDown(households!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(edit);
      // The whole point of manual activation: focus landed on Edit, but the
      // guest editor has not mounted and no sub change was reported.
      expect(onSub).not.toHaveBeenCalled();
      expect(screen.queryByTestId("guests-editor")).toBeNull();
    });

    it("wraps at both ends", () => {
      renderShell({ module: "guests", sub: "list" });
      const list = tabs();
      const [households, , rsvps] = list;
      households!.focus();
      fireEvent.keyDown(households!, { key: "ArrowLeft" });
      expect(document.activeElement).toBe(rsvps);
      fireEvent.keyDown(rsvps!, { key: "ArrowRight" });
      expect(document.activeElement).toBe(households);
    });

    it("jumps to the ends with Home and End", () => {
      renderShell({ module: "guests", sub: "edit" });
      const [households, edit, rsvps] = tabs();
      edit!.focus();
      fireEvent.keyDown(edit!, { key: "End" });
      expect(document.activeElement).toBe(rsvps);
      fireEvent.keyDown(rsvps!, { key: "Home" });
      expect(document.activeElement).toBe(households);
    });

    it("selects the focused tab on click, and only then swaps the panel", async () => {
      const { onSub } = renderShell({ module: "guests", sub: "list" });
      const [, edit] = tabs();
      edit!.focus();
      fireEvent.click(edit!);
      expect(onSub).toHaveBeenCalledWith("edit");
      // The guests editor is lazy() — awaited, like the other two write panels.
      expect(await screen.findByTestId("guests-editor")).toBeTruthy();
      expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(
        "subtab-guests-edit",
      );
    });

    it("claims no tab role at all for a module with a single view", () => {
      // Overview has no sub-tabs. A lone tab is not a tablist, and a panel with
      // nothing to label it must not advertise a tabpanel role — that would
      // promise a strip the host can never find.
      renderShell({ module: "overview" });
      expect(screen.queryByRole("tablist")).toBeNull();
      expect(screen.queryByRole("tab")).toBeNull();
      expect(screen.queryByRole("tabpanel")).toBeNull();
      // Nor any view bar: there is nothing to hold under the top bar.
      expect(document.querySelector("[data-view-bar]")).toBeNull();
    });

    it("holds the sub-tabs in a bar named for the module, outside its panel", () => {
      // The bar sticks under the top bar while the title above it scrolls
      // away; the tabs in it still control the module's one panel.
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
      // Ids are derived from the module so the pair can never straddle two
      // modules mid-switch and leave aria-labelledby pointing at a dead node.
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
      // Load the lazy builder first, so a stop at the module's default view on
      // the way would show up in the mount count.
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
      // Mounted once, on Codes: the move never stopped at the default view.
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
