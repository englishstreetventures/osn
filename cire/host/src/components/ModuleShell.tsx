import { createAutoSize } from "@cire/ui/lib/auto-size";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import BriefcaseBusiness from "lucide-solid/icons/briefcase-business";
import Compass from "lucide-solid/icons/compass";
import FolderDown from "lucide-solid/icons/folder-down";
import Gift from "lucide-solid/icons/gift";
import House from "lucide-solid/icons/house";
import IdCard from "lucide-solid/icons/id-card";
import Inbox from "lucide-solid/icons/inbox";
import KeyRound from "lucide-solid/icons/key-round";
import List from "lucide-solid/icons/list";
import MailCheck from "lucide-solid/icons/mail-check";
import PackageCheck from "lucide-solid/icons/package-check";
import Palette from "lucide-solid/icons/palette";
import PencilLine from "lucide-solid/icons/pencil-line";
import Rows3 from "lucide-solid/icons/rows-3";
import Settings2 from "lucide-solid/icons/settings-2";
import Type from "lucide-solid/icons/type";
import UsersRound from "lucide-solid/icons/users-round";
import {
  type Component,
  createComputed,
  createEffect,
  createMemo,
  createSignal,
  lazy,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
} from "solid-js";

import { peekCachedBudget } from "../lib/budget-store";
import {
  DEFAULT_MODULE,
  defaultSub,
  type InviteView,
  isSubOf,
  type Module,
  serializeRoute,
} from "../lib/dashboard-route";
import type { InAppLink } from "../lib/link-click";
import { isModuleLocked, moduleDef } from "../lib/module-nav";
import { scrollDelta } from "../lib/scroll-to-results";
import type { PaidTier, Tier } from "../lib/tiers";
import type { WeddingRole } from "../lib/wedding-roles";
import { TipLayer } from "./ActionTip";
import BudgetView from "./BudgetView";
import ChecklistView from "./ChecklistView";
import EditWorkspace from "./EditWorkspace";
import EventTable from "./EventTable";
import GuestTable from "./GuestTable";
import HostsPanel from "./HostsPanel";
import InviteMessageLinks, { type InviteMessagePlace } from "./InviteMessageLinks";
import ModuleSidebar from "./ModuleSidebar";
import Overview from "./Overview";
import PanelLoading from "./PanelLoading";
import RemintPanel from "./RemintPanel";
import RsvpView from "./RsvpView";
import SettingsPanel from "./SettingsPanel";
import { ViewBarContext, type ViewBarContextValue, type ViewBarSlot } from "./ViewBar";
import WeddingExport from "./WeddingExport";

const loadEventsEditor = () => import("./EventsEditor");
const loadGuestsEditor = () => import("./GuestsEditor");
const loadInviteBuilder = () => import("./InviteBuilder");

const loadRegistry = () => import("./RegistryView");
const loadRegistrySettings = () => import("./RegistrySettingsView");
const loadVendors = () => import("./VendorsView");
const loadDirectoryBrowse = () => import("./DirectoryBrowseView");
const loadEnquiries = () => import("./EnquiriesView");
const loadSeating = () => import("./SeatingView");
const loadRunSheet = () => import("./RunSheetView");

const EventsEditor = lazy(loadEventsEditor);
const GuestsEditor = lazy(loadGuestsEditor);
const InviteBuilder = lazy(loadInviteBuilder);
const RegistryView = lazy(loadRegistry);
const RegistrySettingsView = lazy(loadRegistrySettings);
const VendorsView = lazy(loadVendors);
const DirectoryBrowseView = lazy(loadDirectoryBrowse);
const EnquiriesView = lazy(loadEnquiries);
const SeatingView = lazy(loadSeating);
const RunSheetView = lazy(loadRunSheet);

type PanelModule = { readonly default: Component<never> };

interface PanelLoaders {
  readonly [key: `${Module}:${string}`]: (() => Promise<PanelModule>) | undefined;
}

const PANEL_LOADERS: PanelLoaders = {
  "events:edit": loadEventsEditor,
  "guests:edit": loadGuestsEditor,
  "invite:template": loadInviteBuilder,
  "invite:style": loadInviteBuilder,
  "invite:content": loadInviteBuilder,
  "invite:codes": loadInviteBuilder,
  "registry:list": loadRegistry,
  "registry:gifts": loadRegistry,
  "registry:settings": loadRegistrySettings,
  "vendors:index": loadVendors,
  "vendors:browse": loadDirectoryBrowse,
  "vendors:enquiries": loadEnquiries,
};

/** The map's keys, for the drift guard in `ModuleShell.dom.test.tsx`. */
export const PANEL_LOADER_KEYS = Object.keys(PANEL_LOADERS);

function warmPanel(module: Module, sub: string): void {
  void PANEL_LOADERS[`${module}:${sub}`]?.().catch(() => {});
}

interface ModuleShellProps {
  weddingId: string;
  weddingName: string;
  weddingSlug: string;
  /** The signed-in organiser's role here. The host panel asks it what they may
   *  grant; everything else reads the two flags below, which come from it. */
  callerRole: WeddingRole;
  /** An owner of this wedding? Owners get the destructive/owner-only sub-views
   *  (invite/codes, settings save, host management). */
  canManage: boolean;
  /** Owner or editor co-host? Editors get the module write surfaces (invite
   *  design, import, events/guests editors) plus the RSVP-by date on the
   *  otherwise owner-only settings panel; a viewer co-host is read-only. */
  canEdit: boolean;
  /** Active module — controlled by the parent (URL-hash driven). */
  module: Module;
  /** Active sub-view within the module — controlled by the parent. */
  sub: string;
  /** Report a module switch up so the parent updates the hash — onto `sub`
   *  when given and the module has it, else the module's default sub. One
   *  call, one route write. */
  onModule: (module: Module, sub?: string) => void;
  /** Report a sub-view switch up so the parent updates the hash. */
  onSub: (sub: string) => void;
  /** The event the RSVP page shows, from the hash. Absent: its first event. */
  rsvpEvent?: string;
  /** Report the RSVP page's event switch up so the parent updates the hash. */
  onRsvpEvent?: (eventId: string) => void;
  onWeddingUpdated?: (patch: { displayName: string; slug: string }) => void;
  /** An owner deleted the wedding from Settings (restorable until the ISO date). */
  onWeddingDeleted?: (restoreUntil: string) => void;
  /** An owner redeemed an unlock code from Settings; the wedding is on `tier` now. */
  onTierRaised?: (tier: PaidTier) => void;
  /** The organiser left this wedding from the co-host panel. */
  onLeftWedding?: () => void;
  /** The organiser changed their own role from the co-host panel. */
  onOwnRoleChanged?: (role: WeddingRole) => void;
  /** The wedding's plan tier (from the API list response). A module the tier
   *  does not include is locked: its nav row fades and offers the upgrade, and
   *  the module itself never renders — the shell coerces it to Overview. */
  tier: Tier;
  /** Entitlement keys on this wedding, from the same response. The invite
   *  builder reads `premium_templates` from them to lock premium designs;
   *  nothing else here does. */
  entitlements: string[];
  /** The tier's guest ceiling. Surfaced for informational display —
   *  enforcement is server-side. */
  guestCap: number;
}

interface SubDef {
  id: string;
  label: string;
  icon: Component<{ class?: string; strokeWidth?: number; "aria-hidden"?: "true" }>;
  manage?: boolean;
  edit?: boolean;
}

interface ModuleSubTabs extends Partial<Record<Module, SubDef[]>> {}

const MODULE_SUB_TABS: ModuleSubTabs = {
  events: [
    { id: "list", label: "List", icon: List },
    { id: "edit", label: "Edit", icon: PencilLine, edit: true },
  ],
  vendors: [
    { id: "index", label: "My vendors", icon: BriefcaseBusiness },
    { id: "browse", label: "Browse", icon: Compass },
    { id: "enquiries", label: "Enquiries", icon: Inbox },
  ],
  registry: [
    { id: "list", label: "Gift list", icon: Gift },
    { id: "gifts", label: "Gifts received", icon: PackageCheck },
    { id: "settings", label: "Settings", icon: Settings2, edit: true },
  ],
  guests: [
    { id: "list", label: "Households", icon: House },
    { id: "edit", label: "Edit", icon: PencilLine, edit: true },
    { id: "rsvps", label: "RSVPs", icon: MailCheck },
  ],
  invite: [
    { id: "template", label: "Template", icon: Palette, edit: true },
    { id: "style", label: "Style", icon: Type, edit: true },
    { id: "content", label: "Content", icon: Rows3, edit: true },
    { id: "codes", label: "Codes", icon: KeyRound, edit: true },
  ],
  settings: [
    { id: "wedding", label: "Profile", icon: IdCard },
    { id: "hosts", label: "Co-hosts", icon: UsersRound },
    { id: "export", label: "Export", icon: FolderDown },
  ],
};

const ICON_TABS_BELOW_PX = 36 * 16;

interface PlaceRoute {
  module: Module;
  sub: string;
}

const INVITE_MESSAGE_ROUTES = {
  codes: { module: "invite", sub: "codes" },
  households: { module: "guests", sub: "list" },
} satisfies Readonly<Record<InviteMessagePlace, PlaceRoute>>;

const tabId = (module: Module, sub: string) => `subtab-${module}-${sub}`;
const panelId = (module: Module) => `subpanel-${module}`;

/**
 * The per-wedding module shell — the IA replacement for the flat DashboardTabs.
 * A left module rail (Overview / Events / Guests / Invite / Settings) plus,
 * inside a module that has them, a row of sub-tabs. The active module + sub are
 * controlled by the parent (OrganiserApp owns the URL hash so a deep link /
 * hard refresh restores the exact view), reported back via `onModule` / `onSub`.
 *
 * Role handling mirrors the old tabs: viewers get read views everywhere and the
 * write-only subs are hidden; the owner-only invite/codes sub is not selectable
 * for co-hosts even via a stale deep link — {@link resolveSub} falls it back to
 * the module's default sub so the panel is never blank.
 */
export default function ModuleShell(props: ModuleShellProps) {
  const module = createMemo<Module>(() =>
    isModuleLocked(props.module, props.tier) ? DEFAULT_MODULE : props.module,
  );

  const subTabs = (): SubDef[] => {
    const defs = MODULE_SUB_TABS[module()] ?? [];
    return defs.filter((s) => {
      if (s.manage && !props.canManage) return false;
      if (s.edit && !props.canEdit) return false;
      return true;
    });
  };

  const resolveSub = (): string => {
    const sub = props.sub;
    const visible = subTabs();
    if (visible.length === 0) return defaultSub(module());
    const allowed = visible.some((s) => s.id === sub);
    if (allowed) return sub;
    if (isSubOf(module(), sub) && !allowed) return visible[0]!.id;
    return visible[0]!.id;
  };

  const active = () => resolveSub();

  let heading: HTMLHeadingElement | undefined;
  let shellEl: HTMLDivElement | undefined;
  let sentinel: HTMLDivElement | undefined;
  let frameEl: HTMLDivElement | undefined;
  let barContent: HTMLDivElement | undefined;

  function stackFoot(): number {
    const chrome = sentinel?.offsetHeight ?? 0;
    return barContent?.isConnected
      ? chrome + barContent.getBoundingClientRect().height + 1
      : chrome;
  }

  function isStuck(): boolean {
    if (!sentinel?.isConnected) return false;
    return sentinel.getBoundingClientRect().top < sentinel.offsetHeight - 0.5;
  }

  function openPlace(to: PlaceRoute) {
    if (to.module !== module()) props.onModule(to.module, to.sub);
    else if (to.sub !== active()) props.onSub(to.sub);
    if (module() === to.module && active() === to.sub && heading) {
      heading.focus({ preventScroll: true });
      const move = scrollDelta(heading.getBoundingClientRect().top, sentinel?.offsetHeight ?? 0);
      if (move !== 0) window.scrollBy({ top: move, behavior: "instant" });
    }
  }

  function openInviteMessagePlace(place: InviteMessagePlace) {
    openPlace(INVITE_MESSAGE_ROUTES[place]);
  }

  function settingsLink(sub: string): InAppLink {
    return placeLink({ module: "settings", sub });
  }

  function placeLink(to: PlaceRoute): InAppLink {
    return {
      href: serializeRoute({ view: "weddings", weddingId: props.weddingId, ...to }),
      onOpen: () => openPlace(to),
    };
  }

  const moneyGiftsLink = (): InAppLink | undefined =>
    isModuleLocked("registry", props.tier)
      ? undefined
      : placeLink({ module: "registry", sub: "settings" });

  const inviteMessageLinks = (here: InviteMessagePlace) => (
    <InviteMessageLinks
      here={here}
      canEdit={props.canEdit}
      canManage={props.canManage}
      href={inviteMessageHref}
      onNavigate={openInviteMessagePlace}
    />
  );

  function inviteMessageHref(place: InviteMessagePlace): string {
    const to: PlaceRoute = INVITE_MESSAGE_ROUTES[place];
    return serializeRoute({
      view: "weddings",
      weddingId: props.weddingId,
      module: to.module,
      sub: to.sub,
    });
  }

  const panelSize = createAutoSize();

  const [panelWidth, setPanelWidth] = createSignal<number | null>(null);
  let panelEl: HTMLDivElement | undefined;
  onMount(() => {
    if (!panelEl) return;
    setPanelWidth(panelEl.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPanelWidth(entry.contentRect.width);
    });
    observer.observe(panelEl);
    onCleanup(() => observer.disconnect());
  });
  const iconTabs = () => {
    const width = panelWidth();
    return width !== null && width < ICON_TABS_BELOW_PX;
  };

  const [endMount, setEndMount] = createSignal<HTMLElement>();
  const [row2Mount, setRow2Mount] = createSignal<HTMLElement>();

  const [holding, setHolding] = createSignal(false);
  let holds = 0;
  function hold(): () => void {
    holds += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      holds -= 1;
      if (holds === 0) setHolding(false);
    };
  }

  const [codesRevision, setCodesRevision] = createSignal(0);

  const [replacements, setReplacements] = createSignal(0);
  function replaceTabs(): () => void {
    setReplacements((n) => n + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setReplacements((n) => n - 1);
    };
  }

  const viewBar: ViewBarContextValue = {
    mount: (slot: ViewBarSlot) => (slot === "end" ? endMount() : row2Mount()),
    panelWidth,
    hold,
    replaceTabs,
  };

  let wasStuck = false;
  const [swapped, setSwapped] = createSignal(false);
  createComputed(
    on(
      [module, active],
      () => {
        wasStuck = isStuck();
        setHolding(true);
        setSwapped(true);
      },
      { defer: true },
    ),
  );
  createEffect(
    on(
      [module, active],
      () => {
        if (wasStuck && frameEl) {
          const move = frameEl.getBoundingClientRect().top - stackFoot();
          if (move !== 0) window.scrollBy({ top: move, behavior: "instant" });
        }
        requestAnimationFrame(() => {
          if (holds === 0) setHolding(false);
        });
      },
      { defer: true },
    ),
  );

  function ShellBar() {
    const size = createAutoSize();
    let bar: HTMLElement | undefined;

    onMount(() => {
      const content = barContent;
      if (!bar || !content) return;
      const hairline = parseFloat(getComputedStyle(bar).borderBottomWidth) || 0;
      let written: string | undefined;
      const write = () => {
        const value = `${content.getBoundingClientRect().height + hairline}px`;
        if (value === written) return;
        written = value;
        shellEl?.style.setProperty("--bar-h", value);
      };
      write();
      const observer = new ResizeObserver(write);
      observer.observe(content, { box: "border-box" });
      onCleanup(() => {
        observer.disconnect();
        written = undefined;
        shellEl?.style.removeProperty("--bar-h");
      });
    });
    onCleanup(() => {
      setEndMount(undefined);
      setRow2Mount(undefined);
      barContent = undefined;
    });

    return (
      <section
        ref={bar}
        aria-label={`${moduleDef(module()).label} controls`}
        data-view-bar
        class="border-border bg-bg sticky top-(--chrome-h) z-20 mb-6 border-b"
      >
        <div ref={size.frame}>
          <div
            ref={(el) => {
              barContent = el;
              size.content(el);
            }}
            class="flow-root"
          >
            <div class="flex items-center gap-2 py-2">
              <div class={replacements() > 0 ? "hidden" : "contents"}>
                <SegmentedTabs
                  items={subTabs().map((subTab) => ({
                    value: subTab.id,
                    label: subTab.label,
                    icon: subTab.icon,
                  }))}
                  value={active()}
                  onChange={(sub) => props.onSub(sub)}
                  label="Views"
                  semantics="tabs"
                  iconOnly={iconTabs()}
                  tipAttribute="data-tip"
                  tabId={(sub) => tabId(module(), sub)}
                  panelId={() => panelId(module())}
                  onIntent={(sub) => warmPanel(module(), sub)}
                  class="shrink-0"
                />
              </div>
              <div
                ref={setEndMount}
                class="flex min-w-0 flex-1 items-center justify-end gap-2 [&>div]:contents"
              />
            </div>
            <div
              ref={setRow2Mount}
              class="flex flex-wrap items-center gap-2 pb-2 empty:hidden [&>div]:contents"
            />
          </div>
        </div>
      </section>
    );
  }

  return (
    <div ref={shellEl} class="@container/shell">
      <div class="flex flex-col gap-5 pb-(--foot-h) @2xl/shell:flex-row @2xl/shell:gap-8 @2xl/shell:pb-0 @5xl/shell:gap-10">
        <ModuleSidebar
          active={module()}
          weddingId={props.weddingId}
          weddingSlug={props.weddingSlug}
          tier={props.tier}
          canManage={props.canManage}
          onSelect={props.onModule}
        />

        <div ref={panelEl} class="@container/panel relative min-w-0 flex-1">
          <header class="mb-4 flex flex-col gap-4">
            <h2
              ref={heading}
              tabindex="-1"
              class="font-display text-text text-ui-lg leading-ui-none font-light"
            >
              {moduleDef(module()).label}
            </h2>

            <hr class="gilt-rule opacity-60" />
          </header>

          <div
            ref={sentinel}
            aria-hidden="true"
            class="pointer-events-none invisible absolute h-(--chrome-h) w-px"
          />

          <Show when={subTabs().length > 1}>
            <ShellBar />
          </Show>

          <ViewBarContext.Provider value={viewBar}>
            <div
              ref={(el) => {
                frameEl = el;
                panelSize.frame(el);
              }}
              id={panelId(module())}
              role={subTabs().length > 1 ? "tabpanel" : undefined}
              aria-labelledby={subTabs().length > 1 ? tabId(module(), active()) : undefined}
              tabindex={subTabs().length > 1 ? 0 : undefined}
              class="outline-none"
              style={{ "min-height": holding() ? "100svh" : undefined }}
            >
              <div
                ref={panelSize.content}
                class="view-arrive flow-root"
                data-swapped={swapped() ? "" : undefined}
              >
                <Show when={module() === "overview"}>
                  <Overview
                    weddingId={props.weddingId}
                    tier={props.tier}
                    onNavigate={props.onModule}
                  />
                </Show>

                <Show when={module() === "events"}>
                  <Show when={active() === "list"}>
                    <EventTable
                      weddingId={props.weddingId}
                      weddingSlug={props.weddingSlug}
                      canManage={props.canManage}
                    />
                  </Show>
                  <Show when={active() === "edit" && props.canEdit}>
                    <EditWorkspace
                      weddingId={props.weddingId}
                      kind="events"
                      canManage={props.canManage}
                      editor={() => (
                        <Suspense fallback={<PanelLoading />}>
                          <EventsEditor weddingId={props.weddingId} />
                        </Suspense>
                      )}
                    />
                  </Show>
                </Show>

                <Show when={module() === "checklist"}>
                  <ChecklistView
                    weddingId={props.weddingId}
                    canEdit={props.canEdit}
                    canManage={props.canManage}
                  />
                </Show>

                <Show when={module() === "run-sheet"}>
                  <Suspense fallback={<PanelLoading />}>
                    <div>
                      <RunSheetView
                        weddingId={props.weddingId}
                        tier={props.tier}
                        callerRole={props.callerRole}
                        canEdit={props.canEdit}
                        onOpenChecklist={
                          props.canEdit ? () => props.onModule("checklist") : undefined
                        }
                      />
                    </div>
                  </Suspense>
                </Show>

                <Show when={module() === "budget"}>
                  <BudgetView
                    weddingId={props.weddingId}
                    canEdit={props.canEdit}
                    canManage={props.canManage}
                  />
                </Show>

                <Show when={module() === "vendors"}>
                  <Suspense fallback={<PanelLoading />}>
                    <Show when={active() === "index"}>
                      <VendorsView
                        weddingId={props.weddingId}
                        currency={peekCachedBudget(props.weddingId)?.currency ?? "AUD"}
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                      />
                    </Show>
                    <Show when={active() === "browse"}>
                      <DirectoryBrowseView weddingId={props.weddingId} canEdit={props.canEdit} />
                    </Show>
                    <Show when={active() === "enquiries"}>
                      <EnquiriesView
                        weddingId={props.weddingId}
                        currency={peekCachedBudget(props.weddingId)?.currency ?? "AUD"}
                        canEdit={props.canEdit}
                      />
                    </Show>
                  </Suspense>
                </Show>

                <Show when={module() === "registry"}>
                  <Suspense fallback={<PanelLoading />}>
                    <Show when={active() === "list"}>
                      <RegistryView
                        weddingId={props.weddingId}
                        weddingSlug={props.weddingSlug}
                        view="list"
                        canEdit={props.canEdit}
                      />
                    </Show>
                    <Show when={active() === "gifts"}>
                      <RegistryView
                        weddingId={props.weddingId}
                        weddingSlug={props.weddingSlug}
                        view="gifts"
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                      />
                    </Show>
                    <Show when={active() === "settings"}>
                      <RegistrySettingsView
                        weddingId={props.weddingId}
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                      />
                    </Show>
                  </Suspense>
                </Show>

                <Show when={module() === "guests"}>
                  <Show when={active() === "list"}>
                    <GuestTable
                      weddingId={props.weddingId}
                      canManage={props.canManage}
                      canEdit={props.canEdit}
                      weddingName={props.weddingName}
                      weddingSlug={props.weddingSlug}
                      inviteMessageLinks={inviteMessageLinks("households")}
                    />
                  </Show>
                  <Show when={active() === "edit" && props.canEdit}>
                    <EditWorkspace
                      weddingId={props.weddingId}
                      kind="guests"
                      canManage={props.canManage}
                      editor={() => (
                        <Suspense fallback={<PanelLoading />}>
                          <GuestsEditor weddingId={props.weddingId} />
                        </Suspense>
                      )}
                    />
                  </Show>
                  <Show when={active() === "rsvps"}>
                    <RsvpView
                      weddingId={props.weddingId}
                      canEdit={props.canEdit}
                      canManage={props.canManage}
                      weddingSlug={props.weddingSlug}
                      event={props.rsvpEvent}
                      onEvent={props.onRsvpEvent}
                    />
                  </Show>
                </Show>

                <Show when={module() === "seating"}>
                  <Suspense fallback={<PanelLoading />}>
                    <SeatingView
                      weddingId={props.weddingId}
                      weddingSlug={props.weddingSlug}
                      canEdit={props.canEdit}
                      canManage={props.canManage}
                    />
                  </Suspense>
                </Show>

                <Show when={module() === "invite"}>
                  <Show
                    when={props.canEdit}
                    fallback={
                      <p class="border-border bg-surface/30 text-text-muted text-ui-base rounded-sm border p-6">
                        You have view-only access to this wedding. Use “Preview invite” above to see
                        the invitation as guests will — ask an owner for editor access to customise
                        it.
                      </p>
                    }
                  >
                    <div class="flex flex-col gap-6">
                      <Show when={active() === "codes" && props.canManage}>
                        <RemintPanel
                          weddingId={props.weddingId}
                          onReminted={() => setCodesRevision((n) => n + 1)}
                        />
                      </Show>
                      <Suspense fallback={<PanelLoading />}>
                        <InviteBuilder
                          weddingId={props.weddingId}
                          weddingSlug={props.weddingSlug}
                          weddingName={props.weddingName}
                          canEdit={props.canEdit}
                          entitlements={props.entitlements}
                          view={active() as InviteView}
                          onView={(view) => props.onSub(view)}
                          inviteMessageLinks={inviteMessageLinks("codes")}
                          codesRevision={codesRevision()}
                        />
                      </Suspense>
                    </div>
                  </Show>
                </Show>

                <Show when={module() === "settings"}>
                  <Show when={active() === "wedding"}>
                    <SettingsPanel
                      weddingId={props.weddingId}
                      canManage={props.canManage}
                      canEditRsvpDeadline={props.canEdit}
                      tier={props.tier}
                      onWeddingUpdated={props.onWeddingUpdated}
                      onWeddingDeleted={props.onWeddingDeleted}
                      onTierRaised={props.onTierRaised}
                      exportPage={settingsLink("export")}
                    />
                  </Show>
                  <Show when={active() === "hosts"}>
                    <HostsPanel
                      weddingId={props.weddingId}
                      callerRole={props.callerRole}
                      tier={props.tier}
                      canLeave
                      onLeft={props.onLeftWedding}
                      onOwnRoleChanged={props.onOwnRoleChanged}
                      moneyGifts={moneyGiftsLink()}
                    />
                  </Show>
                  <Show when={active() === "export"}>
                    <WeddingExport
                      weddingId={props.weddingId}
                      weddingSlug={props.weddingSlug}
                      canManage={props.canManage}
                      coHosts={settingsLink("hosts")}
                    />
                  </Show>
                </Show>
              </div>
            </div>
          </ViewBarContext.Provider>
        </div>
      </div>
      <TipLayer />
    </div>
  );
}
