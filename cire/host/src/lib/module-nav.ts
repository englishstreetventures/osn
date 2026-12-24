import {
  Armchair,
  CalendarClock,
  CalendarDays,
  Gift,
  ListChecks,
  MailOpen,
  PiggyBank,
  Settings,
  Store,
  Users,
} from "../components/icons";
import type { LucideIcon } from "../components/lucide-icon";
import NestedDiamondIcon from "../components/NestedDiamondIcon";
import type { Module } from "./dashboard-route";
import { type PaidTier, type Tier, tierAtLeast } from "./tiers";

/** What a module costs to reach, when the wedding has to pay for it. `title` and
 *  `blurb` are the popover's own copy — the row itself only ever shows the
 *  module's label. */
export interface ModuleLock {
  /** The lowest tier that includes the module — the API's tier gate for the
   *  module's routes names the same one. */
  tier: PaidTier;
  /** Popover heading. */
  title: string;
  /** One sentence on what unlocking gives. */
  blurb: string;
}

/** A module's nav entry. `icon` is a small leading mark that makes the row
 *  scannable, drawn through `ModuleIcon` so every surface sizes it alike;
 *  `hint` is its one-line description — a native tooltip on the expanded
 *  rail, the second line of the row's tooltip on the collapsed rail, and
 *  visible text in the command palette. A locked row is the one
 *  exception on the rail: it carries no `title`, because a native
 *  tooltip appears in well under the dwell its upgrade popover waits for and
 *  the two would race, and its collapsed label names the tier instead.
 *  `lock`, where present, names the tier that unlocks the module. */
export interface ModuleDef {
  id: Module;
  label: string;
  icon: LucideIcon;
  hint: string;
  lock?: ModuleLock;
  /** The rail's group the module sits in; see {@link MODULE_SECTIONS}. */
  section: ModuleSectionId;
}

/** The rail's groups, top to bottom. */
export type ModuleSectionId = "start" | "planning" | "people" | "footer";

/** A group of the rail and of the phone's menu. `heading` is the small-caps
 *  label drawn above it; the first group and the footer have none. */
export interface ModuleSection {
  id: ModuleSectionId;
  heading?: string;
}

/** The groups in order: where a host lands, then planning the day, then the
 *  people, then the footer that holds Settings beside the wedding's plan. */
export const MODULE_SECTIONS: readonly ModuleSection[] = [
  { id: "start" },
  { id: "planning", heading: "Planning" },
  { id: "people", heading: "People" },
  { id: "footer" },
];

/** The module nav, in workflow order and grouped by section: land on Overview
 *  and Events → plan the day (Checklist, Run sheet, Budget, Vendors) → the
 *  people (Guests, Seating, Invite, Registry) → housekeeping (Settings).
 *  Every row is visible to every organiser: a module the wedding's tier does
 *  not include stays in the nav, faded and inert, rather than disappearing.
 *  Read-only gating works the same way — write surfaces are gated inside each
 *  module, not hidden here.
 *
 *  This lives in `lib/` rather than in the sidebar because four surfaces now
 *  read it — the rail, the phone's bar and menu, the command palette and the
 *  Overview cards — and a module that exists in one but not the others is a
 *  bug nobody notices. */
export const MODULE_NAV: ModuleDef[] = [
  {
    id: "overview",
    section: "start",
    label: "Overview",
    icon: NestedDiamondIcon,
    hint: "Your wedding at a glance",
  },
  {
    id: "events",
    section: "start",
    label: "Events",
    icon: CalendarDays,
    hint: "Your ceremony, reception, and more",
  },
  {
    id: "checklist",
    section: "planning",
    label: "Checklist",
    icon: ListChecks,
    hint: "Your planning tasks by lead time",
    lock: {
      tier: "gold",
      title: "Planning checklist",
      blurb: "Every task in order of lead time, so nothing is left to the last week.",
    },
  },
  {
    id: "run-sheet",
    section: "planning",
    label: "Run sheet",
    icon: CalendarClock,
    hint: "The day, hour by hour, and who does what",
    lock: {
      tier: "gold",
      title: "Run sheet",
      blurb: "Every event and timed task of the day in order, with who does what.",
    },
  },
  {
    id: "budget",
    section: "planning",
    label: "Budget",
    icon: PiggyBank,
    hint: "Estimates, quotes, and payments",
    lock: {
      tier: "gold",
      title: "Budget",
      blurb: "Track estimates, quotes and payments against your total, and see what is due next.",
    },
  },
  {
    id: "vendors",
    section: "planning",
    label: "Vendors",
    icon: Store,
    hint: "Find vendors and talk to them",
  },
  {
    id: "guests",
    section: "people",
    label: "Guests",
    icon: Users,
    hint: "Households, invites, and RSVPs",
  },
  {
    id: "seating",
    section: "people",
    label: "Seating",
    icon: Armchair,
    hint: "Tables and who sits where",
    lock: {
      tier: "gold",
      title: "Seating chart",
      blurb:
        "Set out the tables for each event, seat your guests, and print the chart for the venue.",
    },
  },
  {
    id: "invite",
    section: "people",
    label: "Invite",
    icon: MailOpen,
    hint: "Photos, story, colours, and codes",
  },
  {
    id: "registry",
    section: "people",
    label: "Registry",
    icon: Gift,
    hint: "Your gift list and what has arrived",
    lock: {
      tier: "gold",
      title: "Gift registry",
      blurb: "List the gifts you'd like, and see what guests have claimed and sent.",
    },
  },
  {
    id: "settings",
    section: "footer",
    label: "Settings",
    icon: Settings,
    hint: "Profile, budget, co-hosts, and export",
  },
];

const BY_ID = new Map(MODULE_NAV.map((mod) => [mod.id, mod]));

/** The entry for a module. Falls back to Overview, which is also where an
 *  unparseable route lands, so the two agree. */
export function moduleDef(id: Module): ModuleDef {
  return BY_ID.get(id) ?? MODULE_NAV[0]!;
}

/** Whether this wedding has to upgrade to reach the module. Derived from the
 *  wedding's tier alone, so a wedding on the module's tier or above keeps a
 *  working module and every other one sees the same faded row. */
export function isModuleLocked(id: Module, tier: Tier): boolean {
  const { lock } = moduleDef(id);
  return lock !== undefined && !tierAtLeast(tier, lock.tier);
}

/** What a plan adds inside Vendors, a module every plan opens: the couple's
 *  own list. The API's gate on the list and on its budget links names the same
 *  tier. */
export const VENDOR_LIST_LOCK: ModuleLock = {
  tier: "crimson",
  title: "My vendors",
  blurb:
    "Keep the vendors you're considering in one list, with their quotes, and link them to your budget.",
};

/** Whether this wedding's plan has the vendor list, and so its budget links. */
export const vendorListOpen = (tier: Tier): boolean => tierAtLeast(tier, VENDOR_LIST_LOCK.tier);

/** The view Vendors opens on: the couple's list, or Browse on a plan without it. */
export const vendorsOpensOn = (tier: Tier): "index" | "browse" =>
  vendorListOpen(tier) ? "index" : "browse";
