import lazyPart from "@cire/ui/lazy-part";
import { createAutoSize } from "@cire/ui/lib/auto-size";
import { keepFocusThrough } from "@cire/ui/lib/panel-focus";
import { whenIdle } from "@cire/ui/lib/when-idle";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { useAuth } from "@shared/rp-auth/solid";
import { Notice } from "@shared/ui/ui/notice";
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  Loading,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import { budgetAccessor, ensureBudget } from "../lib/budget-store";
import {
  DEFAULT_MODULE,
  defaultSub,
  type InviteView,
  isSubOf,
  type Module,
  serializeRoute,
} from "../lib/dashboard-route";
import { createDayClock } from "../lib/day-clock";
import { ensureEvents, eventsAccessor, eventsFailedAccessor } from "../lib/events-store";
import { HelpPlaceContext, helpPageKey, type HostHelpPlace } from "../lib/help";
import { keepFieldInView } from "../lib/keep-field-in-view";
import type { InAppLink } from "../lib/link-click";
import { isModuleLocked, moduleDef, vendorListOpen } from "../lib/module-nav";
import { railCard } from "../lib/rail-card";
import { railCounts } from "../lib/rail-counts";
import { rootFontPx } from "../lib/root-font";
import {
  ensureReplies,
  rsvpsAccessor,
  rsvpsFailedAccessor,
  watchReplies,
} from "../lib/rsvps-store";
import { ROOM_FOR_FIXED_BAR } from "../lib/save-bar";
import { scrollDelta, sticks } from "../lib/scroll-to-results";
import {
  ensureSettings,
  refreshSettings,
  settingsAccessor,
  settingsFailedAccessor,
} from "../lib/settings-store";
import { ensureTasks, tasksAccessor } from "../lib/tasks-store";
import type { PaidTier, Tier } from "../lib/tiers";
import { ensureVendors, vendorsAccessor } from "../lib/vendors-store";
import type { WeddingRole } from "../lib/wedding-roles";
import { TipLayer } from "./ActionTip";
import BudgetView from "./BudgetView";
import ChecklistView from "./ChecklistView";
import EditWorkspace from "./EditWorkspace";
import GuestTable from "./GuestTable";
import HelpWithPage from "./HelpWithPage";
import HostsPanel from "./HostsPanel";
import {
  BriefcaseBusiness,
  Compass,
  FolderDown,
  Gift,
  House,
  IdCard,
  Inbox,
  KeyRound,
  LayoutGridCircles,
  List,
  MailCheck,
  MessageCircleQuestionMark,
  MessageSquareText,
  PackageCheck,
  Palette,
  PencilLine,
  Rows3,
  Settings2,
  Type,
  UsersRound,
} from "./icons";
import InviteMessageLinks, { type InviteMessagePlace } from "./InviteMessageLinks";
import LockedVendorList from "./LockedVendorList";
import ModuleSidebar, { BESIDE_RAIL } from "./ModuleSidebar";
import Overview from "./Overview";
import PanelLoading from "./PanelLoading";
import RemintPanel from "./RemintPanel";
import RsvpView from "./RsvpView";
import SettingsPanel from "./SettingsPanel";
import { SHELL_PANEL, splitsAtFold } from "./shell-layout";
import { ViewBarContext, type ViewBarContextValue, type ViewBarSlot } from "./ViewBar";
import WeddingExport from "./WeddingExport";

const loadAnswers = () => import("./AnswersView");
const loadEvents = () => import("./EventsView");
const loadGuestsEditor = () => import("./GuestsEditor");
const loadInviteBuilder = () => import("./InviteBuilder");

const loadQuestions = () => import("./QuestionsView");
const loadRegistry = () => import("./RegistryView");
const loadRegistrySettings = () => import("./RegistrySettingsView");
const loadVendors = () => import("./VendorsView");
const loadDirectoryBrowse = () => import("./DirectoryBrowseView");
const loadEnquiries = () => import("./EnquiriesView");
const loadSeating = () => import("./SeatingView");
const loadSeatingFloor = () =>
  Promise.all([loadSeating(), import("./seating/FloorView")]).then(([seating]) => seating);
const loadRunSheet = () => import("./RunSheetView");

const AnswersView = lazyPart(loadAnswers);
const EventsView = lazyPart(loadEvents);
const GuestsEditor = lazyPart(loadGuestsEditor);
const InviteBuilder = lazyPart(loadInviteBuilder);
const QuestionsView = lazyPart(loadQuestions);
const RegistryView = lazyPart(loadRegistry);
const RegistrySettingsView = lazyPart(loadRegistrySettings);
const VendorsView = lazyPart(loadVendors);
const DirectoryBrowseView = lazyPart(loadDirectoryBrowse);
const EnquiriesView = lazyPart(loadEnquiries);
const SeatingView = lazyPart(loadSeating);
const RunSheetView = lazyPart(loadRunSheet);

type PanelModule = { readonly default: Component<never> };

interface PanelLoaders {
  readonly [key: `${Module}:${string}`]: (() => Promise<PanelModule>) | undefined;
}

const NO_ITEMS = { items: [] };

const PANEL_LOADERS: PanelLoaders = {
  "events:index": loadEvents,
  "guests:edit": loadGuestsEditor,
  "guests:questions": loadQuestions,
  "guests:answers": loadAnswers,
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
  "seating:list": loadSeating,
  "seating:floor": loadSeatingFloor,
};

/** The map's keys, for the drift guard in `ModuleShell.dom.test.tsx`. */
export const PANEL_LOADER_KEYS = Object.keys(PANEL_LOADERS);

/** Fetch a panel's chunk before it is asked for. */
export function warmPanel(module: Module, sub: string): void {
  void PANEL_LOADERS[`${module}:${sub}`]?.().catch(() => {});
}

interface ModuleShellProps {
  weddingId: string;
  weddingName: string;
  weddingSlug: string;
  /** What the rail's card calls the signed-in host on the Overview: their
   *  display name, else their handle. Absent, it greets them by no name. */
  hostName?: string;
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
  /** Opens the search palette, for the phone's More menu. */
  onSearch?: () => void;
  /** Report a sub-view switch up so the parent updates the hash. */
  onSub: (sub: string) => void;
  /** The event the RSVPs or Questions page shows, from the hash. Absent: the
   *  first event. */
  pageEvent?: string;
  /** Report either page's event switch up so the parent updates the hash. */
  onPageEvent?: (eventId: string) => void;
  onWeddingUpdated?: (patch: { displayName: string; slug: string }) => void;
  /** An owner deleted the wedding from Settings (restorable until the ISO date). */
  onWeddingDeleted?: (restoreUntil: string) => void;
  /** An owner redeemed an unlock code from Settings; the wedding is on `tier` now. */
  onTierRaised?: (tier: PaidTier) => void;
  /** Settings read a tier that is not {@link ModuleShellProps.tier}. */
  onTierOutdated?: () => void;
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
    { id: "questions", label: "Questions", icon: MessageCircleQuestionMark },
    { id: "answers", label: "Answers", icon: MessageSquareText },
  ],
  invite: [
    { id: "template", label: "Template", icon: Palette, edit: true },
    { id: "style", label: "Style", icon: Type, edit: true },
    { id: "content", label: "Content", icon: Rows3, edit: true },
    { id: "codes", label: "Codes", icon: KeyRound, edit: true },
  ],
  seating: [
    { id: "list", label: "List", icon: List },
    { id: "floor", label: "Floor", icon: LayoutGridCircles },
  ],
  settings: [
    { id: "wedding", label: "Profile", icon: IdCard },
    { id: "hosts", label: "Co-hosts", icon: UsersRound },
    { id: "export", label: "Export", icon: FolderDown },
  ],
};

const ICON_TABS_BELOW_REM = 36;
const GUESTS_ICON_TABS_BELOW_REM = 50;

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

  const { authFetch } = useAuth();
  const onReadError = (err: unknown) => {
    if (isAuthExpired(err)) redirectToLogin();
  };
  watchReplies(props.weddingId, authFetch, onReadError);
  const settings = settingsAccessor(props.weddingId);
  const replies = rsvpsAccessor(props.weddingId);
  const events = eventsAccessor(props.weddingId);
  const settingsFailed = settingsFailedAccessor(props.weddingId);
  const repliesFailed = rsvpsFailedAccessor(props.weddingId);
  const eventsFailed = eventsFailedAccessor(props.weddingId);
  onSettled(() => whenIdle(() => warmPanel("events", "index")));
  let eventsJustRead = false;
  const listLocked = () => !vendorListOpen(props.tier);
  const listLockedOn = (sub: string) => module() === "vendors" && sub === "index" && listLocked();
  createEffect(
    () => (listLockedOn(active()) ? "vendors:locked" : `${module()}:${active()}`),
    (view) => {
      if (view !== "guests:rsvps" && untrack(replies) === null) {
        untrack(() => ensureReplies(props.weddingId, authFetch)).catch(onReadError);
      }
      const reads =
        untrack(events) === null && !(view === "guests:edit" && untrack(() => props.canEdit));
      eventsJustRead = reads && view === "events:index";
      if (reads) {
        untrack(() => ensureEvents(props.weddingId, authFetch)).catch(onReadError);
      }
      if (view === "settings:wedding") return;
      if (untrack(settings) != null) {
        if (view === "vendors:index" || view === "vendors:enquiries") {
          refreshSettings(props.weddingId, authFetch).catch(onReadError);
        }
        return;
      }
      ensureSettings(props.weddingId, authFetch).catch(onReadError);
    },
  );
  const [budgetFailed, setBudgetFailed] = createSignal(false);
  createEffect(
    () => props.tier,
    (tier) => {
      if (!isModuleLocked("checklist", tier)) {
        ensureTasks(props.weddingId, authFetch).catch(onReadError);
      }
      if (vendorListOpen(tier)) {
        ensureVendors(props.weddingId, authFetch).catch(onReadError);
        ensureBudget(props.weddingId, authFetch).catch((err: unknown) => {
          setBudgetFailed(true);
          onReadError(err);
        });
      }
    },
  );
  const tasks = tasksAccessor(props.weddingId);
  const vendors = vendorsAccessor(props.weddingId);
  const budget = budgetAccessor(props.weddingId);
  const today = createDayClock();
  const counts = createMemo(() =>
    railCounts({
      tier: props.tier,
      replies: replies()?.events ?? null,
      tasks: tasks(),
      vendors: vendors() ?? null,
      budget: budget() ?? (budgetFailed() ? NO_ITEMS : null),
      now: today(),
    }),
  );
  const cardReady = createMemo<boolean>(
    (was) =>
      was === true ||
      ((settings() != null || settingsFailed()) &&
        (events() !== null || eventsFailed()) &&
        (replies() !== null || repliesFailed())),
  );
  const card = createMemo(() =>
    cardReady()
      ? railCard({
          settings: settings() ?? null,
          events: events(),
          replies: replies()?.events ?? null,
          now: today(),
        })
      : null,
  );

  let heading: HTMLHeadingElement | undefined;
  let shellEl: HTMLDivElement | undefined;
  let sentinel: HTMLDivElement | undefined;
  let frameEl: HTMLDivElement | undefined;
  let panelEl: HTMLDivElement | undefined;
  let barContent: HTMLDivElement | undefined;

  function stackFoot(): number {
    const chrome = sentinel?.offsetHeight ?? 0;
    return barContent?.isConnected && sticks(barContent.closest("[data-view-bar]"))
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
    flush();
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

  const setMonthLink = () => (props.canManage ? settingsLink("wedding") : undefined);

  function placeLink(to: PlaceRoute): InAppLink {
    return {
      href: serializeRoute({ view: "weddings", weddingId: props.weddingId, ...to }),
      onOpen: () => openPlace(to),
    };
  }

  keepFocusThrough(
    listLocked,
    () => panelEl,
    () => frameEl,
  );

  const moneyGiftsLink = (): InAppLink | undefined =>
    isModuleLocked("registry", props.tier)
      ? undefined
      : placeLink({ module: "registry", sub: "settings" });

  const eventReplies = (eventId: string): InAppLink => {
    const to: PlaceRoute = { module: "guests", sub: "rsvps" };
    return {
      href: serializeRoute({
        view: "weddings",
        weddingId: props.weddingId,
        ...to,
        pageEvent: eventId,
      }),
      onOpen: () => {
        openPlace(to);
        if (module() === to.module && active() === to.sub) props.onPageEvent?.(eventId);
      },
    };
  };

  const openModuleLink = (to: Module): InAppLink | undefined =>
    isModuleLocked(to, props.tier) ? undefined : placeLink({ module: to, sub: defaultSub(to) });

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

  const [panelWidth, setPanelWidth] = createSignal<number | null>(null);
  onSettled(() => {
    if (!panelEl) return;
    setPanelWidth(panelEl.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPanelWidth(entry.contentRect.width);
    });
    observer.observe(panelEl);
    return () => observer.disconnect();
  });
  onSettled(() => (panelEl ? keepFieldInView(panelEl) : undefined));
  const panelSize = createAutoSize();
  let panelContent: HTMLDivElement | undefined;
  createEffect(
    () => panelWidth() !== null,
    (known) => {
      if (!known) return;
      const frame = requestAnimationFrame(() => {
        if (panelContent) panelSize.content(panelContent);
      });
      return () => cancelAnimationFrame(frame);
    },
  );
  const iconTabs = createMemo(() => {
    const width = panelWidth();
    const below = module() === "guests" ? GUESTS_ICON_TABS_BELOW_REM : ICON_TABS_BELOW_REM;
    return width !== null && width < below * rootFontPx();
  });

  const [endMount, setEndMount] = createSignal<HTMLElement | undefined>(undefined, {
    ownedWrite: true,
  });
  const [row2Mount, setRow2Mount] = createSignal<HTMLElement | undefined>(undefined, {
    ownedWrite: true,
  });

  const [holding, setHolding] = createSignal<boolean>(
    (held) => {
      module();
      active();
      return held !== undefined;
    },
    { ownedWrite: true },
  );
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
  const [isUnreadBelow, setUnreadBelow] = createSignal(false);

  const [replacements, setReplacements] = createSignal(0, { ownedWrite: true });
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

  const swapped = createMemo<boolean>((was) => {
    module();
    active();
    return was !== undefined;
  });
  createEffect(
    () => {
      module();
      active();
      return isStuck();
    },
    (wasStuck) => {
      if (wasStuck && frameEl) {
        const move = frameEl.getBoundingClientRect().top - stackFoot();
        if (move !== 0) window.scrollBy({ top: move, behavior: "instant" });
      }
      requestAnimationFrame(() => {
        if (holds === 0) setHolding(false);
      });
    },
    { defer: true },
  );

  function ShellBar() {
    const size = createAutoSize();
    let bar: HTMLElement | undefined;

    onSettled(() => {
      const content = barContent;
      if (!bar || !content) return;
      const hairline = parseFloat(getComputedStyle(bar).borderBottomWidth) || 0;
      let written: string | undefined;
      const write = () => {
        const value = sticks(bar)
          ? `${content.getBoundingClientRect().height + hairline}px`
          : "0px";
        if (value === written) return;
        written = value;
        shellEl?.style.setProperty("--bar-h", value);
      };
      write();
      const observer = new ResizeObserver(write);
      observer.observe(content, { box: "border-box" });
      return () => {
        observer.disconnect();
        written = undefined;
        shellEl?.style.removeProperty("--bar-h");
      };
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
        class="border-border bg-bg tight:-mt-1 tight:mb-3 sticky top-(--chrome-h) z-20 mb-6 border-b @max-[20rem]/frame:static"
      >
        <div ref={size.frame}>
          <div
            ref={(el) => {
              barContent = el;
              size.content(el);
            }}
            class="flow-root"
          >
            <div class="tight:pt-1 flex items-center gap-2 py-2 @max-[20rem]/frame:flex-wrap">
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
                  dense={iconTabs() && module() === "guests"}
                  tipAttribute="data-tip"
                  tabId={(sub) => tabId(module(), sub)}
                  panelId={() => panelId(module())}
                  onIntent={(sub) => {
                    if (!listLockedOn(sub)) warmPanel(module(), sub);
                  }}
                  class="shrink-0"
                />
              </div>
              <div
                ref={setEndMount}
                class="flex min-w-0 flex-1 items-center justify-end gap-2 @max-[20rem]/frame:basis-40 @max-[20rem]/frame:flex-wrap @max-[20rem]/frame:justify-start [&>div]:contents"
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

  const helpPlace = createMemo<HostHelpPlace>(() => ({
    page: helpPageKey(module(), active()),
    weddingId: props.weddingId,
    weddingName: props.weddingName,
  }));

  return (
    <HelpPlaceContext value={helpPlace}>
      <div ref={shellEl} class="@container/shell">
        <div
          class={BESIDE_RAIL}
          data-splits-at-fold={splitsAtFold(module(), active()) ? "" : undefined}
          style={{ "--shell-measure": module() === "seating" ? "100%" : undefined }}
        >
          <ModuleSidebar
            active={module()}
            weddingId={props.weddingId}
            weddingSlug={props.weddingSlug}
            tier={props.tier}
            canManage={props.canManage}
            counts={counts()}
            card={card()}
            welcome={{ name: props.hostName, now: today() }}
            setMonthLink={setMonthLink()}
            onSelect={props.onModule}
            onSearch={props.onSearch}
          />

          <div
            ref={panelEl}
            class={`${SHELL_PANEL} ${ROOM_FOR_FIXED_BAR} has-[>h2:focus-visible]:outline-focus has-[>h2:focus-visible]:outline-2 has-[>h2:focus-visible]:outline-offset-2`}
          >
            <h2 ref={heading} tabindex="-1" class="sr-only">
              {moduleDef(module()).label}
            </h2>

            <div
              ref={sentinel}
              aria-hidden="true"
              class="pointer-events-none invisible absolute h-(--chrome-h) w-px"
            />

            <Show when={subTabs().length > 1}>
              <ShellBar />
            </Show>

            <ViewBarContext value={viewBar}>
              <div
                ref={(el) => {
                  frameEl = el;
                  panelSize.frame(el);
                }}
                id={panelId(module())}
                role={subTabs().length > 1 ? "tabpanel" : undefined}
                aria-labelledby={subTabs().length > 1 ? tabId(module(), active()) : undefined}
                tabindex={subTabs().length > 1 ? 0 : undefined}
                style={{ "min-height": holding() ? "100svh" : undefined }}
              >
                <div
                  ref={(el) => (panelContent = el)}
                  class="view-arrive flow-root"
                  data-swapped={swapped() ? "" : undefined}
                >
                  <Show when={module() === "overview"}>
                    <Overview
                      weddingId={props.weddingId}
                      tier={props.tier}
                      canManage={props.canManage}
                      today={today}
                      setMonthLink={setMonthLink()}
                      onNavigate={props.onModule}
                    />
                  </Show>

                  <Show when={module() === "events"}>
                    <Loading fallback={<PanelLoading />}>
                      <EventsView
                        weddingId={props.weddingId}
                        weddingSlug={props.weddingSlug}
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                        justRead={() => eventsJustRead}
                        replies={eventReplies}
                        runSheet={openModuleLink("run-sheet")}
                        seating={openModuleLink("seating")}
                      />
                    </Loading>
                  </Show>

                  <Show when={module() === "checklist"}>
                    <ChecklistView
                      weddingId={props.weddingId}
                      canEdit={props.canEdit}
                      canManage={props.canManage}
                    />
                  </Show>

                  <Show when={module() === "run-sheet"}>
                    <Loading fallback={<PanelLoading />}>
                      <div>
                        <RunSheetView
                          weddingId={props.weddingId}
                          weddingName={props.weddingName}
                          weddingSlug={props.weddingSlug}
                          tier={props.tier}
                          callerRole={props.callerRole}
                          canEdit={props.canEdit}
                          onOpenChecklist={
                            props.canEdit ? () => props.onModule("checklist") : undefined
                          }
                        />
                      </div>
                    </Loading>
                  </Show>

                  <Show when={module() === "budget"}>
                    <BudgetView
                      weddingId={props.weddingId}
                      canEdit={props.canEdit}
                      canManage={props.canManage}
                      vendorsOpen={vendorListOpen(props.tier)}
                    />
                  </Show>

                  <Show when={module() === "vendors"}>
                    <Show
                      when={
                        active() !== "browse" &&
                        !(active() === "index" && listLocked()) &&
                        settingsFailed() &&
                        settings() == null
                      }
                    >
                      <Notice tone="danger" alert class="mb-6">
                        Couldn't load your wedding's currency, so quotes can't be shown
                        {listLocked() ? "" : " or added"}. Refresh to try again.
                      </Notice>
                    </Show>
                    <Show when={active() === "index" && listLocked()}>
                      <LockedVendorList weddingId={props.weddingId} canManage={props.canManage} />
                    </Show>
                    <Loading fallback={<PanelLoading />}>
                      <Show when={active() === "index" && !listLocked()}>
                        <VendorsView
                          weddingId={props.weddingId}
                          currency={settings()?.currency ?? null}
                          canEdit={props.canEdit}
                          canManage={props.canManage}
                          browse={placeLink({ module: "vendors", sub: "browse" })}
                        />
                      </Show>
                      <Show when={active() === "browse"}>
                        <DirectoryBrowseView
                          weddingId={props.weddingId}
                          canEdit={props.canEdit}
                          enquiriesLink={
                            listLocked()
                              ? placeLink({ module: "vendors", sub: "enquiries" })
                              : undefined
                          }
                        />
                      </Show>
                      <Show when={active() === "enquiries"}>
                        <EnquiriesView
                          weddingId={props.weddingId}
                          currency={settings()?.currency ?? null}
                          canEdit={props.canEdit}
                          listLocked={listLocked()}
                        />
                      </Show>
                    </Loading>
                  </Show>

                  <Show when={module() === "registry"}>
                    <Loading fallback={<PanelLoading />}>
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
                    </Loading>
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
                        canManage={props.canManage}
                        editor={() => (
                          <Loading fallback={<PanelLoading />}>
                            <GuestsEditor weddingId={props.weddingId} />
                          </Loading>
                        )}
                      />
                    </Show>
                    <Show when={active() === "rsvps"}>
                      <RsvpView
                        weddingId={props.weddingId}
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                        weddingSlug={props.weddingSlug}
                        event={props.pageEvent}
                        onEvent={props.onPageEvent}
                      />
                    </Show>
                    <Show when={active() === "questions"}>
                      <Loading fallback={<PanelLoading />}>
                        <QuestionsView
                          weddingId={props.weddingId}
                          tier={props.tier}
                          canEdit={props.canEdit}
                          canManage={props.canManage}
                          event={props.pageEvent}
                          onEvent={props.onPageEvent}
                        />
                      </Loading>
                    </Show>
                    <Show when={active() === "answers"}>
                      <Loading fallback={<PanelLoading />}>
                        <AnswersView
                          weddingId={props.weddingId}
                          weddingSlug={props.weddingSlug}
                          tier={props.tier}
                          canEdit={props.canEdit}
                          canManage={props.canManage}
                          event={props.pageEvent}
                          onEvent={props.onPageEvent}
                          onQuestions={() => props.onSub("questions")}
                        />
                      </Loading>
                    </Show>
                  </Show>

                  <Show when={module() === "seating"}>
                    <Loading fallback={<PanelLoading />}>
                      <SeatingView
                        weddingId={props.weddingId}
                        weddingSlug={props.weddingSlug}
                        canEdit={props.canEdit}
                        canManage={props.canManage}
                        view={active() === "floor" ? "floor" : "list"}
                      />
                    </Loading>
                  </Show>

                  <Show when={module() === "invite"}>
                    <Show
                      when={props.canEdit}
                      fallback={
                        <Notice tone="info">
                          You have view-only access to this wedding. Use “Preview invite” above to
                          see the invitation as guests will — ask an owner for editor access to
                          customise it.
                        </Notice>
                      }
                    >
                      <div class="flex flex-col gap-6">
                        <Show when={active() === "codes" && props.canManage}>
                          <RemintPanel
                            weddingId={props.weddingId}
                            onReminted={() => setCodesRevision((n) => n + 1)}
                            isUnreadBelow={isUnreadBelow()}
                          />
                        </Show>
                        <Loading fallback={<PanelLoading />}>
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
                            onHouseholdsUnread={setUnreadBelow}
                          />
                        </Loading>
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
                        onTierOutdated={props.onTierOutdated}
                        codesPage={
                          props.canManage ? placeLink(INVITE_MESSAGE_ROUTES.codes) : undefined
                        }
                        coHosts={settingsLink("hosts")}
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
            </ViewBarContext>
            <HelpWithPage />
          </div>
        </div>
        <TipLayer />
      </div>
    </HelpPlaceContext>
  );
}
