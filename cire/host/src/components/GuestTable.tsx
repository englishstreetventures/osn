import Button from "@cire/ui/button";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { tokeniseQuery, tokensPrefixName } from "@shared/db-utils/search";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuHandle,
  type DropdownMenuHandleValue,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@shared/ui/ui/dropdown-menu";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Switch } from "@shared/ui/ui/switch";
import { Table, Td, Th } from "@shared/ui/ui/table";
import Ban from "lucide-solid/icons/ban";
import Copy from "lucide-solid/icons/copy";
import Ellipsis from "lucide-solid/icons/ellipsis";
import Eye from "lucide-solid/icons/eye";
import RotateCcw from "lucide-solid/icons/rotate-ccw";
import Send from "lucide-solid/icons/send";
import UserCheck from "lucide-solid/icons/user-check";
import UserX from "lucide-solid/icons/user-x";
import {
  createComputed,
  createEffect,
  on,
  createSelector,
  createSignal,
  createUniqueId,
  onCleanup,
  onMount,
  Show,
  For,
  createMemo,
  type JSX,
  untrack,
} from "solid-js";
import { createStore, reconcile } from "solid-js/store";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  ensureEventsLoaded,
  type EventRow as CachedEventRow,
  eventsAccessor,
} from "../lib/events-store";
import { guestListChanged } from "../lib/guest-list-changed";
import {
  ensureGuestsLoaded,
  guestsAccessor,
  hasCachedGuests,
  invalidateGuests,
  type OrganiserGuestRow,
  peekCachedGuests,
  setCachedGuests,
} from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { buildInviteMessage, copyToClipboard } from "../lib/invite-message";
import { ensureInviteLoaded, inviteAccessor } from "../lib/invite-store";
import { markHouseholdShared } from "../lib/mark-shared";
import {
  type ConfirmedPlusOne,
  householdPermission,
  isPlusOne,
  placePlusOnesAfterInviters,
  plusOnesRemovedBy,
  type PlusOneScope,
  putPlusOnePermission,
  supportsPlusOnes,
  withPermission,
} from "../lib/plus-one-permission";
import { plusOneShort } from "../lib/rsvp-filter";
import { chromeFoot, scrollDelta } from "../lib/scroll-to-results";
import { createWindowList } from "../lib/window-list";
import { IconButton, TipNote } from "./ActionTip";
import { CsvExportButton } from "./CsvExportButton";
import { FilterSearch } from "./FilterField";
import type { InviteCustomisation } from "./invite/model";
import SectionIntro from "./SectionIntro";
import { StatusMark } from "./StatusMark";
import { createCompact, holdUntilReady, ViewBar } from "./ViewBar";

interface FamilyMember {
  /** Identity for `reconcile`: the guest id. */
  key: string;
  guestId: string;
  firstName: string;
  lastName: string;
  events: string[];
  plusOneAllowed?: boolean;
  plusOneOf: string | null;
  email: string | null;
  emailSource: "guest" | "organiser_attested" | null;
  emailOptedOut: boolean;
}

interface FamilyGroup {
  /** Identity for `reconcile`: the household's code, which is what groups it. */
  key: string;
  familyId: string;
  publicId: string;
  familyName: string;
  codeSharedAt: number | null;
  firstOpenedAt: number | null;
  deactivatedAt: number | null;
  members: FamilyMember[];
}

/** The guest rows grouped into households, each plus-one after the guest who
 *  brought them. */
function groupIntoFamilies(rows: readonly OrganiserGuestRow[]): FamilyGroup[] {
  const map = new Map<string, FamilyGroup>();
  for (const guest of rows) {
    let family = map.get(guest.publicId);
    if (!family) {
      family = {
        key: guest.publicId,
        familyId: guest.familyId,
        publicId: guest.publicId,
        familyName: guest.familyName,
        codeSharedAt: guest.codeSharedAt,
        firstOpenedAt: guest.firstOpenedAt,
        deactivatedAt: guest.deactivatedAt,
        members: [],
      };
      map.set(guest.publicId, family);
    }
    family.members.push({
      // A row always carries its id; the fallback only keeps two id-less rows
      // from being taken for one.
      key: guest.guestId ?? `${guest.publicId}#${family.members.length}`,
      guestId: guest.guestId,
      firstName: guest.firstName,
      lastName: guest.lastName,
      events: guest.events,
      plusOneAllowed: guest.plusOneAllowed,
      plusOneOf: guest.plusOneOf ?? null,
      email: guest.email ?? null,
      emailSource: guest.emailSource ?? null,
      emailOptedOut: guest.emailOptedOut === true,
    });
  }
  for (const family of map.values()) family.members = placePlusOnesAfterInviters(family.members);
  return Array.from(map.values());
}

/**
 * The guest's address under their name, saying who gave it, and — when a
 * guest withdrew it — that guest comms will not mail it. In words, not colour
 * alone.
 */
function GuestEmailLine(props: { member: FamilyMember }) {
  return (
    <Show when={props.member.email}>
      {(email) => (
        <span class="text-text-muted text-ui-xs mt-0.5 block break-all">
          {email()}
          <span class="whitespace-nowrap">
            {" · "}
            {props.member.emailSource === "guest" ? "added by the guest" : "added by a host"}
          </span>
          <Show when={props.member.emailOptedOut}>
            <span class="text-warn whitespace-nowrap">
              {" · "}
              opted out: no wedding email goes here
            </span>
          </Show>
        </span>
      )}
    </Show>
  );
}

const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.trim();

/** One plus-one a confirmation names, and whose they are. Carries the first
 *  and last name exactly as the guest list served them: that is what the
 *  removal sends back for the API to check against. */
interface NamedPlusOne extends ConfirmedPlusOne {
  name: string;
  inviterName: string;
}

/** A turn-off that would delete named plus-ones, waiting on the organiser. */
interface PendingRemoval {
  scope: PlusOneScope;
  /** The household, for the household-wide wording. */
  familyName: string;
  plusOnes: NamedPlusOne[];
  /** Asked again because the household changed its plus-ones meanwhile. */
  changed: boolean;
}

/** Friendly date for the "Opened" tooltip (e.g. "19 Jun 2026"). */
function formatOpenedDate(epochMs: number): string {
  return new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(epochMs));
}

// "Opened" is a reliable, server-only signal: a guest actually claimed/opened
// the invite with the family's current code (host-preview claims excluded). No
// optimistic flip — unlike "Sent", it never comes from a local action, so it's
// a pure function of the server row (kept at module scope).
const isOpened = (family: FamilyGroup) => family.firstOpenedAt !== null;

// A family whose code the organiser cut off (withdrawn invite). Pure function of
// the server row plus the local optimistic override (see `deactivatedNow` /
// `reactivatedNow` below), so the row mutes + relabels immediately on toggle.

/** Debounce window (ms) before a typed search prefix re-filters the roster —
 *  a wedding on Crimson can hold up to 1000 guests (`TIER_GUEST_CAP` in
 *  cire-api's `services/tiers.ts`), and
 *  without this every keystroke re-tokenises + re-scans the whole roster
 *  synchronously on the main thread. */
const SEARCH_DEBOUNCE_MS = 200;

/** True when `family` itself (name or code) matches the query — as opposed to
 *  one of its members. */
function householdMatches(family: FamilyGroup, tokens: string[], lowerQuery: string): boolean {
  return (
    tokensPrefixName(family.familyName, tokens) ||
    family.publicId.toLowerCase().includes(lowerQuery)
  );
}

interface GuestTableProps {
  weddingId: string;
  /** True when the signed-in organiser OWNS this wedding. Claim codes are the
   *  guest credential, so cutting one off (deactivate/reactivate) is
   *  owner-only, and so are the CSV downloads — the API gates them with
   *  weddingOwner(); this hides those buttons. */
  canManage: boolean;
  /** Owner or editor? Who may bring a plus-one, and marking a household's code
   *  sent when its message is copied, are editor writes (the API gates them
   *  with weddingEditor()); anyone else sees each guest's switch read-only, no
   *  household controls, and copies without marking. Absent reads as
   *  read-only. */
  canEdit?: boolean;
  /** Display name of the wedding — used in the copied invite message. */
  weddingName: string;
  /** URL slug of the wedding — the copied invite message puts it in the query
   *  of the fixed guest invitation route. */
  weddingSlug: string;
  /** The line pointing at the other places that shape the invite message, shown
   *  under the introduction. */
  inviteMessageLinks?: JSX.Element;
  /** Drawn alone, outside the module shell: whether to draw the narrow layout.
   *  Inside the shell the panel's width decides. */
  compact?: boolean;
}

/**
 * The narrowest panel the households' tables fit: the fixed Plus-one (7rem)
 * and Code (12rem, a 16-character code in the code face with the cell's
 * padding) columns, Events at a third, and room for a 12rem Guest column —
 * about 47rem. Without the Plus-one column, 41rem. Narrower, the rows stack.
 */
const TABLE_MIN_REM = { plusOnes: 47, plain: 41 } as const;

/**
 * The stuck stack a household sits under: the top bar, the view bar, and the
 * head strip when there is one. Set once, as `--hh-stack`, on the households'
 * frame (`householdFrame`): a household's bar sticks at it, a focused
 * control's scroll margin counts from it, and the list drawn near the screen
 * reads where its rows meet the stack from it, so the three cannot part.
 */
const HOUSEHOLD_STACK_VAR =
  "[--hh-stack:calc(var(--chrome-h)+var(--bar-h,0px)+var(--heads-h,0px))]";

/** Where a focused control in a household's rows must stay below: the stuck
 *  stack and the household's bar, and a rem more, because a switch's
 *  focusable input sits inside its label, below the track's top edge. */
const ROWS_SCROLL_MARGIN =
  "[&_:is(button,input,a,[tabindex])]:scroll-mt-[calc(var(--hh-stack)+var(--hh-bar-h)+1rem)]";

/**
 * A household's height before it is drawn, per layout: its bar and rules,
 * plus each guest it shows. The list fits better numbers from the first
 * households it measures; these only stand in until then.
 */
const HOUSEHOLD_GUESS = {
  wide: { fixed: 46, perPart: 56 },
  compact: { fixed: 70, perPart: 120 },
} as const;

/** One row of a household's bar: its name and state, then what can be done. */
const HOUSEHOLD_BAR =
  "border-border bg-surface sticky top-(--hh-stack) z-5 flex h-(--hh-bar-h) items-center gap-3 border-b px-4 whitespace-nowrap";

/**
 * What the households draw hollow from while they load (`SkeletonOutline`):
 * three households, run through the same bar, table and stacked list as the
 * loaded ones. Never shown — every word in the outline is transparent — so
 * they only have to be shaped like real households: two or three guests, a
 * plus-one, an address under a name, a code shared. The owner's call
 * (englishstreetventures/osn#1955): typed samples beside the view, not data.
 */
const sampleMember = (
  key: string,
  [firstName, lastName]: readonly [string, string],
  more: Partial<FamilyMember> = {},
): FamilyMember => ({
  key,
  guestId: key,
  firstName,
  lastName,
  events: ["sample-ceremony", "sample-reception"],
  plusOneAllowed: false,
  plusOneOf: null,
  email: null,
  emailSource: null,
  emailOptedOut: false,
  ...more,
});

const sampleHousehold = (
  publicId: string,
  familyName: string,
  members: FamilyMember[],
  codeSharedAt: number | null = null,
): FamilyGroup => ({
  key: publicId,
  familyId: publicId,
  publicId,
  familyName,
  codeSharedAt,
  firstOpenedAt: null,
  deactivatedAt: null,
  members,
});

const SAMPLE_HOUSEHOLDS: FamilyGroup[] = [
  sampleHousehold(
    "SAMPLE1",
    "Okonkwo",
    [
      sampleMember("sample-1", ["Chiamaka", "Okonkwo"], {
        plusOneAllowed: true,
        email: "guest@example.com",
        emailSource: "guest",
      }),
      sampleMember("sample-2", ["Obinna", "Okonkwo"]),
    ],
    1,
  ),
  sampleHousehold("SAMPLE2", "MacLeod", [
    sampleMember("sample-3", ["Hamish", "MacLeod"], { plusOneAllowed: true }),
    sampleMember("sample-4", ["Isla", "Grant"], { plusOneOf: "sample-3" }),
  ]),
  sampleHousehold("SAMPLE3", "Haddad", [
    sampleMember("sample-5", ["Elif", "Haddad"]),
    sampleMember("sample-6", ["Omar", "Haddad"]),
    sampleMember("sample-7", ["Leyla", "Haddad"]),
  ]),
];

/** The count line's numbers for the samples: a list the size weddings reach. */
const SAMPLE_COUNT = { guests: 120, households: 48 } as const;

export default function GuestTable(props: GuestTableProps) {
  const { authFetch } = useAuth();
  // Guest rows live in a module-scoped, weddingId-keyed cache (`guests-store`,
  // the fetch-lift sibling of `events-store`) so this fetch fires once per
  // wedding and is reused when the module shell unmounts/remounts us on a
  // Guests ↔ Schedule switch. An import apply invalidates the entry.
  const guests = () => guestsAccessor(props.weddingId)() ?? [];
  // The event id→name chip map reads the SHARED events cache instead of a second
  // `/events` fetch (the same fetch-lift pattern as the guest cache above): a
  // Schedule visit already populated it, and if not we `ensureEventsLoaded` it
  // once below.
  const eventNameById = createMemo(
    () => new Map((eventsAccessor(props.weddingId)() ?? []).map((e) => [e.id, e.name])),
  );
  // Optional host override for the first line of the copied invite message. Read
  // through the invite cache the Invite builder writes; `null` ⇒
  // buildInviteMessage falls back to its default prose.
  const invite = inviteAccessor(props.weddingId);
  const inviteMessage = () => invite()?.inviteMessage ?? null;
  // Whether that read has settled — cached, answered, failed or thrown. Copy
  // waits for it: on a remount the cached rows paint at once, and a copy before
  // the read lands would send the default first line in place of the host's own.
  const [messageSettled, setMessageSettled] = createSignal(untrack(invite) !== null);
  // Skip the skeleton on a cache hit — a remount already has rows to paint.
  const [loading, setLoading] = createSignal(!hasCachedGuests(props.weddingId));
  const [error, setError] = createSignal<string | null>(null);
  // Optimistic "Sent" state keyed by family public_id — flips the instant a
  // copy succeeds, so the indicator updates without a reload while the
  // best-effort mark-shared POST settles in the background.
  const [sharedNow, setSharedNow] = createSignal<Set<string>>(new Set());
  // Optimistic deactivation overrides keyed by family id, applied over the
  // server's `deactivatedAt` so a confirmed toggle mutes/relabels the row at once
  // while the POST settles. A family id can appear in at most one set; clearing
  // the other on each toggle keeps them mutually exclusive.
  const [deactivatedNow, setDeactivatedNow] = createSignal<Set<string>>(new Set());
  const [reactivatedNow, setReactivatedNow] = createSignal<Set<string>>(new Set());
  // Per-family in-flight + confirm state for the deactivate/reactivate toggle.
  const [togglingId, setTogglingId] = createSignal<string | null>(null);
  const [confirmingId, setConfirmingId] = createSignal<string | null>(null);

  // Households live in a store that each new set of rows is RECONCILED into,
  // keyed by household code and guest id, rather than rebuilt: a household or
  // guest that is still there keeps its object, so `<For>` keeps its row and
  // the DOM inside it. Rebuilding would remount every row on any change to the
  // cached rows — a plus-one switch the organiser just pressed would leave the
  // page, and focus with it.
  const [families, setFamilies] = createStore<FamilyGroup[]>([]);
  createComputed(() => setFamilies(reconcile(groupIntoFamilies(guests()), { key: "key" })));

  // Whether the API serving this list knows about plus-ones (see
  // `supportsPlusOnes`), and so whether the column shows at all.
  // While the list loads, the samples answer, so the outline draws the
  // Plus-one column the cire API serves.
  const plusOnesShown = createMemo(() =>
    supportsPlusOnes(loading() ? SAMPLE_HOUSEHOLDS.flatMap((family) => family.members) : guests()),
  );
  const canEdit = () => props.canEdit === true;
  // The one plus-one write — or the reload that goes with one — in flight, by
  // what it covers: `guest:<id>`, `family:<id>`. One at a time across the
  // table, so a reload never lands over a write that finished after it read,
  // and a household write never races one of its members'. A control asked
  // for meanwhile does nothing, and a switch stays as it was.
  const [plusOneBusy, setPlusOneBusy] = createSignal<string | null>(null);
  // Which controls show the write as theirs. A selector, so a write re-renders
  // only the switches it covers rather than every row in the roster; the lock
  // itself is the check in `exclusively` and `requestPermission`.
  const isBusy = createSelector(plusOneBusy);
  const [pendingRemoval, setPendingRemoval] = createSignal<PendingRemoval | null>(null);
  // What the dialog renders while it fades out: its body names people.
  const shownRemoval = heldWhileClosing(pendingRemoval);
  const removalTitleId = `plus-one-removal-title-${createUniqueId()}`;
  const removalBodyId = `plus-one-removal-body-${createUniqueId()}`;

  // Free-text search over the already-loaded roster — the whole list is
  // fetched up front for this wedding (bounded by guest-list size, not
  // paginated), so this filters client-side rather than round-tripping a
  // `/guests?q=` search. Matches a household name (any member visible once it
  // does), a member's full name (word-prefix, via the same tokeniser the rest
  // of the monorepo's name search uses), or the family code verbatim.
  //
  // `searchInput` is the raw, un-debounced box value (so typing feels
  // instant); `search` is what actually drives filtering, debounced so a
  // 1000-guest roster (the top of cire-api's plan tiers) isn't re-tokenised
  // and re-scanned on every keystroke.
  const [searchInput, setSearchInput] = createSignal("");
  const [search, setSearch] = createSignal("");
  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(searchDebounceTimer));

  /** The search that filters, trimmed. */
  const searchQuery = createMemo(() => search().trim());

  function handleSearchInput(value: string) {
    setSearchInput(value);
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => setSearch(value), SEARCH_DEBOUNCE_MS);
  }

  /**
   * What the search leaves: each household it finds, by key, with the members
   * it shows — all of them when the household itself matches, else those
   * whose names do. The query is tokenised once and each household matched
   * once per settled search; the list, the size it draws each household at
   * and each household's own rows all read this. `null` with no search, when
   * every household shows every member.
   */
  const searchShown = createMemo((): ReadonlyMap<string, FamilyMember[]> | null => {
    const query = searchQuery();
    if (!query) return null;
    const tokens = tokeniseQuery(query);
    const lowerQuery = query.toLowerCase();
    const shown = new Map<string, FamilyMember[]>();
    for (const family of families) {
      if (householdMatches(family, tokens, lowerQuery)) {
        shown.set(family.key, family.members);
        continue;
      }
      const members = family.members.filter((m) =>
        tokensPrefixName(`${m.firstName} ${m.lastName}`, tokens),
      );
      if (members.length > 0) shown.set(family.key, members);
    }
    return shown;
  });

  /** The members `family`'s rows draw: every one, unless a search shows fewer. */
  const membersShown = (family: FamilyGroup) => searchShown()?.get(family.key) ?? family.members;

  // Membership only — which households have a match. Returns the ORIGINAL
  // `family` references from `families` unchanged (never a copy), so a
  // household whose visibility doesn't change between two searches keeps its
  // identity and `<For>` reuses its row instead of tearing it down and
  // remounting it. Which of a matched household's members are actually shown
  // is each row's own read of `searchShown` (`visibleMembers`).
  const visibleFamilies = createMemo(() => {
    const shown = searchShown();
    return shown === null ? families : families.filter((family) => shown.has(family.key));
  });

  const isShared = (family: FamilyGroup) =>
    family.codeSharedAt !== null || sharedNow().has(family.publicId);

  /** Resolve a family's deactivation, blending the server row with the local
   *  optimistic override so a just-toggled row reflects the new state at once. */
  const isDeactivated = (family: FamilyGroup) => {
    if (reactivatedNow().has(family.familyId)) return false;
    if (deactivatedNow().has(family.familyId)) return true;
    return family.deactivatedAt !== null;
  };

  /** The guest list, fresh from the API — the fetcher behind the guest cache. */
  async function fetchGuests(): Promise<OrganiserGuestRow[]> {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/guests")));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error("Failed to load");
    return (await res.json()) as OrganiserGuestRow[];
  }

  onMount(async () => {
    try {
      // Guests, events and the invite all flow through their shared caches (one
      // fetch each per wedding, deduped across module switches). Events are
      // needed only for the chip map; the invite only for the message's first
      // line, which is non-essential: a failed read leaves the default prose.
      await Promise.all([
        ensureGuestsLoaded(props.weddingId, fetchGuests),
        ensureEventsLoaded(props.weddingId, async () => {
          const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/events")));
          if (res.status === 401) {
            redirectToLogin();
            throw new Error("unauthenticated");
          }
          if (!res.ok) throw new Error("Failed to load");
          return (await res.json()) as CachedEventRow[];
        }),
        ensureInviteLoaded(props.weddingId, async () => {
          const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/invite")));
          if (res.status === 401) {
            redirectToLogin();
            throw new Error("unauthenticated");
          }
          if (!res.ok) throw new Error(`invite ${res.status}`);
          return (await res.json()) as InviteCustomisation;
        }).catch((err: unknown) => {
          if (isAuthExpired(err)) throw err;
        }),
      ]);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Could not load guest list. Is the API running?");
    } finally {
      setMessageSettled(true);
      setLoading(false);
    }
  });

  /** Best-effort: tell the API the family's code was just shared. Never blocks
   *  or surfaces an error to the organiser — the copy already succeeded. The
   *  API records it for an owner or an editor, so a viewer's copy marks
   *  nothing: no request that can only be refused, and no "Sent" the server
   *  never saw. */
  function markShared(family: FamilyGroup) {
    if (!canEdit()) return;
    // The flip stays if the POST fails: a missed mark only under-counts the
    // remint warning.
    setSharedNow((prev) => new Set(prev).add(family.publicId));
    void markHouseholdShared(authFetch, props.weddingId, family.familyId);
  }

  /**
   * Deactivate (cut off a withdrawn invite) or reactivate a family. Confirm-gated
   * for the destructive deactivate direction; reactivate fires directly. Flips the
   * optimistic override on success, surfaces an inline error + toast on failure,
   * and redirects on 401 — matching the mark-shared / copy patterns. The family's
   * guests/RSVPs are never deleted, so reactivating restores the code's data.
   */
  async function toggleDeactivated(family: FamilyGroup, deactivate: boolean) {
    if (togglingId() === family.familyId) return;
    setTogglingId(family.familyId);
    setError(null);
    const action = deactivate ? "deactivate" : "reactivate";
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/families/${encodeURIComponent(family.familyId)}/${action}`,
          ),
        ),
        { method: "POST" },
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        setError(
          deactivate
            ? `Could not deactivate ${family.familyName}. Please try again.`
            : `Could not reactivate ${family.familyName}. Please try again.`,
        );
        toast.error(
          deactivate ? "Could not deactivate household" : "Could not reactivate household",
        );
        return;
      }
      // The cached rows say the same, so the next visit draws it at once; the
      // households list (the invite message's picker) reads it again.
      const rows = peekCachedGuests(props.weddingId);
      if (rows) {
        const deactivatedAt = deactivate ? Date.now() : null;
        setCachedGuests(
          props.weddingId,
          // New row objects: the cache's readers compare rows by identity.
          rows.map((row) =>
            row.familyId === family.familyId ? Object.assign({}, row, { deactivatedAt }) : row,
          ),
        );
      }
      invalidateHouseholds(props.weddingId);
      // Flip the optimistic override (mutually exclusive sets).
      if (deactivate) {
        setDeactivatedNow((prev) => new Set(prev).add(family.familyId));
        setReactivatedNow((prev) => {
          const next = new Set(prev);
          next.delete(family.familyId);
          return next;
        });
        toast.success(`Deactivated ${family.familyName} — code disabled`);
      } else {
        setReactivatedNow((prev) => new Set(prev).add(family.familyId));
        setDeactivatedNow((prev) => {
          const next = new Set(prev);
          next.delete(family.familyId);
          return next;
        });
        toast.success(`Reactivated ${family.familyName} — code enabled`);
      }
      setConfirmingId(null);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      setError("Could not update the household. Is the API running?");
    } finally {
      setTogglingId(null);
    }
  }

  async function copyMessage(family: FamilyGroup) {
    const message = buildInviteMessage(
      props.weddingName,
      family.publicId,
      props.weddingSlug,
      inviteMessage(),
    );
    const ok = await copyToClipboard(message);
    if (ok) {
      toast.success(`Copied ${family.familyName}'s invite message`);
      markShared(family);
    } else {
      toast.error("Couldn't copy automatically. Select and copy the code manually.");
    }
  }

  // ── Plus-one permission ─────────────────────────────────────────────────
  // Contract: `wiki/cire/cire-plus-ones.md`. Turning permission off where a
  // plus-one is named deletes them with their replies, outside the change
  // history, so it is never sent without the organiser having been shown who
  // and said yes. The write carries the plus-ones the confirmation showed, and
  // the API refuses it if the household has changed them since.

  /** The plus-ones `scope` would delete, named with whose they are. Built from
   *  the whole list, never the search-filtered rows. */
  function namePlusOnes(rows: readonly OrganiserGuestRow[], scope: PlusOneScope): NamedPlusOne[] {
    const byId = new Map(rows.map((row) => [row.guestId, row]));
    return plusOnesRemovedBy(rows, scope).map((plusOne) => {
      const inviter = plusOne.plusOneOf ? byId.get(plusOne.plusOneOf) : undefined;
      return {
        guestId: plusOne.guestId,
        firstName: plusOne.firstName,
        lastName: plusOne.lastName,
        name: fullName(plusOne),
        inviterName: inviter ? fullName(inviter) : "",
      };
    });
  }

  /** The household a scope sits in, for the wording. */
  function familyNameOf(rows: readonly OrganiserGuestRow[], scope: PlusOneScope): string {
    const row =
      scope.kind === "guest"
        ? rows.find((r) => r.guestId === scope.guestId)
        : rows.find((r) => r.familyId === scope.familyId);
    return row?.familyName ?? "";
  }

  const busyKey = (scope: PlusOneScope) =>
    scope.kind === "guest" ? `guest:${scope.guestId}` : `family:${scope.familyId}`;

  /** Run one plus-one write at a time; a second asked for meanwhile is dropped. */
  async function exclusively(scope: PlusOneScope, work: () => Promise<void>) {
    if (plusOneBusy() !== null) return;
    setPlusOneBusy(busyKey(scope));
    try {
      await work();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      toast.error("Could not change the plus-one setting. Try again.");
    } finally {
      setPlusOneBusy(null);
    }
  }

  /** Read the guest list again. `null` when it could not be read — the error
   *  is then on screen, in place of a list that would read as empty. */
  async function reloadGuests(): Promise<OrganiserGuestRow[] | null> {
    invalidateGuests(props.weddingId);
    try {
      const loaded = await ensureGuestsLoaded(props.weddingId, fetchGuests);
      const rows = peekCachedGuests(props.weddingId);
      if (!loaded || rows == null) throw new Error("guest list unavailable");
      return rows;
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return null;
      }
      setError("Could not reload the guest list. Refresh to try again.");
      return null;
    }
  }

  /** Ask for the removal, naming everyone it deletes. */
  function askToRemove(rows: readonly OrganiserGuestRow[], scope: PlusOneScope, changed: boolean) {
    setPendingRemoval({
      scope,
      familyName: familyNameOf(rows, scope),
      plusOnes: namePlusOnes(rows, scope),
      changed,
    });
  }

  /**
   * Send one permission write and apply its answer. `remove` is the plus-ones
   * the organiser confirmed, as the confirmation captured them; `null` for a
   * write that confirms nobody.
   */
  async function sendPermission(
    scope: PlusOneScope,
    allowed: boolean,
    remove: readonly NamedPlusOne[] | null,
  ): Promise<void> {
    const familyName = familyNameOf(guests(), scope);
    const answer = await putPlusOnePermission(authFetch, props.weddingId, scope, allowed, remove);
    switch (answer.kind) {
      case "unauthenticated":
        redirectToLogin();
        return;
      case "saved": {
        const rows = peekCachedGuests(props.weddingId);
        if (rows) setCachedGuests(props.weddingId, withPermission(rows, scope, allowed));
        // A removal changes the household's guest count, and the RSVP replies
        // lose the plus-ones removed.
        if (answer.removed > 0) {
          invalidateHouseholds(props.weddingId);
          guestListChanged(props.weddingId);
        }
        // Fewer than confirmed is not an error: the household took one back
        // meanwhile, and the API deletes only people on the confirmed list.
        if (answer.removed > 0) {
          toast.success(
            answer.removed === 1 && remove?.length === 1
              ? `Removed ${remove[0]!.name}`
              : `Removed ${answer.removed} ${answer.removed === 1 ? "plus-one" : "plus-ones"}`,
          );
        }
        if (scope.kind === "household") {
          toast.success(
            allowed
              ? `Everyone in ${familyName} may bring a plus-one`
              : `No one in ${familyName} may bring a plus-one`,
          );
        }
        return;
      }
      case "named": {
        // A plus-one in scope was not among those confirmed: named after this
        // list was read, or swapped or renamed since the confirmation opened.
        // Show who is there now, and ask.
        const fresh = await reloadGuests();
        if (!fresh) return;
        if (plusOnesRemovedBy(fresh, scope).length > 0) askToRemove(fresh, scope, true);
        else toast.error("The guest list changed. Try again.");
        return;
      }
      case "refused":
        if (answer.status === 404) {
          await reloadGuests();
          toast.error("That guest is no longer on the list.");
        } else if (answer.status === 403) {
          toast.error("Only owners and editors can change plus-ones.");
        } else {
          toast.error("Could not change the plus-one setting. Try again.");
        }
        return;
    }
  }

  /** A switch or household button asked for `allowed` on `scope`. */
  function requestPermission(scope: PlusOneScope, allowed: boolean) {
    if (!canEdit() || plusOneBusy() !== null) return;
    if (!allowed && plusOnesRemovedBy(guests(), scope).length > 0) {
      // Opened once the gesture has finished, not inside it: a switch pressed
      // with a pointer asks for the change before it takes focus, and the
      // dialog returns focus to whatever held it when it opened.
      queueMicrotask(() => askToRemove(guests(), scope, false));
      return;
    }
    void exclusively(scope, () => sendPermission(scope, allowed, null));
  }

  /**
   * The organiser said yes to removing the plus-ones the dialog named. The
   * write carries the dialog's own snapshot of them — never the list as it is
   * now, which would confirm whoever the household has named since. If they
   * have changed, the API refuses and the organiser is asked again.
   */
  function confirmRemoval() {
    const pending = pendingRemoval();
    if (!pending) return;
    setPendingRemoval(null);
    void exclusively(pending.scope, () => sendPermission(pending.scope, false, pending.plusOnes));
  }

  const hasGuests = () => families.length > 0;

  // The narrow layout, from the width the module panel has (or, drawn alone,
  // from the `compact` prop). One variant is drawn, never both.
  const layout = createCompact(
    () => (plusOnesShown() ? TABLE_MIN_REM.plusOnes : TABLE_MIN_REM.plain),
    () => props.compact ?? false,
  );
  const compact = layout.compact;

  // Hold the module panel open until the list is in, so a sub-tab change made
  // deep in another list does not clamp the page meanwhile.
  const ready = holdUntilReady();
  createEffect(() => {
    if (!loading()) ready();
  });

  // A search redraws the list once the debounce settles. If the host had
  // scrolled into it, the page brings the list's top back to the foot of the
  // stuck chrome; otherwise nothing moves, and focus stays in the field. The
  // move goes through the list drawn near the screen when there is one
  // (`scrollList`), so its corrections start from where the page now is.
  let results: HTMLDivElement | undefined;
  let scrollList: ((delta: number) => void) | undefined;
  createEffect(
    on(
      search,
      () => {
        if (!results?.isConnected) return;
        const move = scrollDelta(results.getBoundingClientRect().top, chromeFoot(results));
        if (move === 0) return;
        if (scrollList) scrollList(move);
        else window.scrollBy({ top: move, behavior: "instant" });
      },
      { defer: true },
    ),
  );

  // The narrow layout's Deactivate asks in a dialog: a menu closes as soon as
  // an item is chosen, so the wide bar's inline "Disable this code?" has
  // nowhere to live.
  const [confirmingDialog, setConfirmingDialog] = createSignal<FamilyGroup | null>(null);
  const shownConfirm = heldWhileClosing(confirmingDialog);
  const confirmTitleId = `deactivate-title-${createUniqueId()}`;

  const countLine = (guestCount = guests().length, householdCount = families.length) =>
    `${guestCount} ${guestCount === 1 ? "guest" : "guests"} across ${householdCount} ${
      householdCount === 1 ? "household" : "households"
    }`;

  /**
   * The count line's paragraph, loaded or drawn hollow: in the view bar on a
   * wide panel, where it ends in an ellipsis, else over the list.
   */
  const countParagraph = (text: () => string, inBar: boolean) => (
    <p class={`font-body text-text-muted text-ui-sm${inBar ? " truncate" : ""}`}>{text()}</p>
  );

  /**
   * The household's state, as a mark (`StatusMark`): Deactivated on the red
   * circle, else Opened on the gold, else Sent on the tint. Its explanation —
   * and, for Opened, the day — is a `TipNote`: hidden text for a screen
   * reader, the shell's one panel on hover. On a narrow bar Deactivated says it
   * in a word.
   */
  const householdBadge = (family: FamilyGroup) => (
    <>
      <Show when={isDeactivated(family)}>
        <TipNote text="This household's code no longer opens the invite. Reactivate to restore it.">
          <StatusMark
            tone="no"
            glyph={Ban}
            label={compact() ? "Deactivated" : "Deactivated — code disabled"}
            more={
              <Show when={compact()}>
                <span class="sr-only"> — code disabled</span>
              </Show>
            }
          />
        </TipNote>
      </Show>
      {/* Suppressed while deactivated — that is the only relevant state then.
          "Opened" (a real guest claim) takes precedence over the copy-only
          "Sent". */}
      <Show when={!isDeactivated(family)}>
        <Show
          when={isOpened(family)}
          fallback={
            <Show when={isShared(family)}>
              <TipNote text="You copied this household's invite message">
                <StatusMark tone="maybe" glyph={Send} label="Sent" />
              </TipNote>
            </Show>
          }
        >
          <TipNote
            text={`A guest opened this invite (code used) on ${formatOpenedDate(
              family.firstOpenedAt!,
            )}`}
          >
            <StatusMark tone="yes" glyph={Eye} label="Opened" />
          </TipNote>
        </Show>
      </Show>
    </>
  );

  /** The four columns, shared by every household's table and the head strip,
   *  so they line up. They follow whether the Plus-one column is shown. */
  const colgroup = () => (
    <colgroup>
      <col />
      <col class="w-1/3" />
      <Show when={plusOnesShown()}>
        <col class="w-28" />
      </Show>
      <col class="w-48" />
    </colgroup>
  );

  /** The column heads: in words for a screen reader, the plus-one column as
   *  "+1" for the eye (DESIGN.md §Names and meta lines). */
  const HEADS = () =>
    plusOnesShown() ? ["Guest", "Events", "Plus-one", "Code"] : ["Guest", "Events", "Code"];
  const shownHead = (name: string) => (name === "Plus-one" ? "+1" : name);

  /**
   * The wide bar's actions: four icons, each named and with its name as a
   * tooltip — Allow everyone, Allow no one, Copy message, Deactivate (or
   * Reactivate). Deactivate's confirmation takes their place in the same
   * row, so the bar never grows.
   */
  function wideActions(
    family: FamilyGroup,
    permission: () => { allowed: number; total: number },
    householdScope: PlusOneScope,
    plusOneControls: () => boolean,
  ) {
    return (
      <div class="flex shrink-0 items-center gap-1">
        <Show
          when={props.canManage && !isDeactivated(family) && confirmingId() === family.familyId}
          fallback={
            <>
              {/* Editors only: these write. A viewer reads each guest's
                  switch instead. `aria-disabled`, never `disabled`: the button
                  keeps focus through its own write and stays reachable when it
                  would change nothing. */}
              <Show when={plusOneControls()}>
                <fieldset class="m-0 flex min-w-0 items-center gap-1 border-0 p-0">
                  <legend class="sr-only">Plus-ones for the {family.familyName} household</legend>
                  <span class="font-body text-text-muted text-ui-xs font-ui-mono mr-1 shrink-0">
                    <span aria-hidden="true">
                      +1 {permission().allowed}/{permission().total}
                    </span>
                    <span class="sr-only">
                      Plus-ones: {permission().allowed} of {permission().total}
                    </span>
                  </span>
                  <IconButton
                    variant="quiet"
                    size="icon"
                    label="Allow everyone"
                    aria-disabled={permission().allowed === permission().total}
                    aria-busy={isBusy(busyKey(householdScope)) ? "true" : undefined}
                    onClick={() => requestPermission(householdScope, true)}
                  >
                    <UserCheck aria-hidden="true" strokeWidth={1.75} class="size-4" />
                  </IconButton>
                  <IconButton
                    variant="quiet"
                    size="icon"
                    label="Allow no one"
                    aria-disabled={permission().allowed === 0}
                    aria-busy={isBusy(busyKey(householdScope)) ? "true" : undefined}
                    onClick={() => requestPermission(householdScope, false)}
                  >
                    <UserX aria-hidden="true" strokeWidth={1.75} class="size-4" />
                  </IconButton>
                </fieldset>
              </Show>
              <IconButton
                variant="quiet"
                size="icon"
                label="Copy message"
                disabled={!messageSettled()}
                onClick={() => void copyMessage(family)}
              >
                <Copy aria-hidden="true" strokeWidth={1.75} class="size-4" />
              </IconButton>
              {/* Deactivate is confirm-gated (cuts off a live code);
                  Reactivate is a direct restore. Owner-only — code management
                  sits above editor writes. */}
              <Show when={props.canManage}>
                <Show
                  when={isDeactivated(family)}
                  fallback={
                    <IconButton
                      variant="quietDanger"
                      size="icon"
                      label="Deactivate"
                      onClick={() => setConfirmingId(family.familyId)}
                      disabled={togglingId() === family.familyId}
                    >
                      <Ban aria-hidden="true" strokeWidth={1.75} class="size-4" />
                    </IconButton>
                  }
                >
                  <IconButton
                    variant="quiet"
                    size="icon"
                    label={togglingId() === family.familyId ? "Reactivating…" : "Reactivate"}
                    onClick={() => void toggleDeactivated(family, false)}
                    disabled={togglingId() === family.familyId}
                  >
                    <RotateCcw aria-hidden="true" strokeWidth={1.75} class="size-4" />
                  </IconButton>
                </Show>
              </Show>
            </>
          }
        >
          <span class="font-body text-text-muted text-ui-xs tracking-ui-wide">
            Disable this code?
          </span>
          <Button
            variant="danger"
            size="sm"
            type="button"
            onClick={() => void toggleDeactivated(family, true)}
            disabled={togglingId() === family.familyId}
          >
            {togglingId() === family.familyId ? "Deactivating…" : "Confirm"}
          </Button>
          <Button
            variant="subtle"
            size="sm"
            type="button"
            onClick={() => setConfirmingId(null)}
            disabled={togglingId() === family.familyId}
          >
            Cancel
          </Button>
        </Show>
      </div>
    );
  }

  /**
   * The narrow bar's actions: the same, in a "⋯" menu. One menu serves the
   * whole list — a household's "⋯" is a plain button that opens it for that
   * household — so 300 households mount one menu, not 300. It opens as
   * Kobalte's own trigger opens one: a click opens it on the panel, the
   * keyboard on its first item (its last for ArrowUp). It is placed against the
   * pressed household's "⋯", found by id each time, so a list redrawn
   * meanwhile still has it in the right place; and it closes once that "⋯" is
   * no longer drawn — the household gone, or a search hiding it.
   */
  const [menuFamilyId, setMenuFamilyId] = createSignal<string | null>(null);
  // The household whose menu is open, or has closed and not yet given focus
  // back to its "⋯": the list keeps its row drawn until then, wherever the
  // page has gone. A click on a button need not focus it (Safari's does
  // not), so focus alone does not keep the row.
  const [menuHeld, setMenuHeld] = createSignal<string | null>(null);
  // Deactivate, chosen in the menu: its dialog opens once the menu has gone
  // and focus is back on the "⋯". A modal dialog gives focus back, when it
  // closes, to what had it when it opened, and a menu item would be gone.
  let confirmAfterMenu: FamilyGroup | null = null;
  const [menuOpen, setMenuOpen] = createSignal(false);
  const menuFamily = () => {
    const id = menuFamilyId();
    return id === null ? undefined : families.find((f) => f.familyId === id);
  };
  const isMenuFor = createSelector(() => (menuOpen() ? menuFamilyId() : null));
  let householdMenu: DropdownMenuHandleValue | undefined;
  const actionsButton = (familyId: string) =>
    document.querySelector<HTMLElement>(`[data-actions-for="${CSS.escape(familyId)}"]`);
  createEffect(
    on([visibleFamilies, menuOpen], () => {
      const id = menuFamilyId();
      if (!menuOpen() || id === null) return;
      // After the list has redrawn for this change.
      queueMicrotask(() => {
        if (menuFamilyId() === id && !actionsButton(id)) householdMenu?.close();
      });
    }),
  );

  /** Open the menu for `family` — once the last one has finished leaving, so
   *  its panel is mounted afresh at the new "⋯" and takes focus as it opens. */
  function openMenu(family: FamilyGroup, focus: true | "first" | "last", frames = 12) {
    const menu = householdMenu;
    if (!menu) return;
    if (!menu.isOpen() && menu.contentPresent() && frames > 0) {
      requestAnimationFrame(() => openMenu(family, focus, frames - 1));
      return;
    }
    setMenuFamilyId(family.familyId);
    setMenuHeld(family.familyId);
    confirmAfterMenu = null;
    menu.open(focus);
  }

  function narrowActions(family: FamilyGroup) {
    const open = (focus: true | "first" | "last") => openMenu(family, focus);
    return (
      <Button
        variant="quiet"
        size="icon"
        type="button"
        class="shrink-0"
        aria-label={`Actions for ${family.familyName}`}
        aria-haspopup="menu"
        aria-expanded={isMenuFor(family.familyId)}
        data-actions-for={family.familyId}
        onClick={() => open(true)}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
            e.preventDefault();
            open("first");
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            open("last");
          }
        }}
      >
        <Ellipsis aria-hidden="true" strokeWidth={1.75} class="size-4" />
      </Button>
    );
  }

  /** The chosen household's choices: its plus-ones, its message, its code. */
  function menuItems(family: FamilyGroup) {
    const permission = householdPermission(family.members);
    const householdScope: PlusOneScope = { kind: "household", familyId: family.familyId };
    const plusOneControls = plusOnesShown() && canEdit() && permission.total > 0;
    return (
      <>
        <Show when={plusOneControls}>
          <DropdownMenuItem
            disabled={permission.allowed === permission.total}
            onSelect={() => requestPermission(householdScope, true)}
          >
            Everyone may bring a +1
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={permission.allowed === 0}
            onSelect={() => requestPermission(householdScope, false)}
          >
            No one may bring a +1
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </Show>
        <DropdownMenuItem disabled={!messageSettled()} onSelect={() => void copyMessage(family)}>
          {/* Led by the copy glyph, as every copy action is; the other rows
              keep their words alone, as the invite builder's menu marks only
              the rows its icon means. */}
          <span class="flex items-center gap-2">
            <Copy aria-hidden="true" strokeWidth={1.75} class="size-3.5 shrink-0" />
            Copy message
          </span>
        </DropdownMenuItem>
        <Show when={props.canManage}>
          <Show
            when={isDeactivated(family)}
            fallback={
              <DropdownMenuItem
                disabled={togglingId() === family.familyId}
                onSelect={() => (confirmAfterMenu = family)}
              >
                Deactivate
              </DropdownMenuItem>
            }
          >
            <DropdownMenuItem
              disabled={togglingId() === family.familyId}
              onSelect={() => void toggleDeactivated(family, false)}
            >
              Reactivate
            </DropdownMenuItem>
          </Show>
        </Show>
      </>
    );
  }

  /** The one menu, drawn with the narrow list. */
  const householdMenuView = () => (
    <DropdownMenu
      placement="bottom-end"
      gutter={4}
      getAnchorRect={() => {
        const id = menuFamilyId();
        return id === null ? undefined : actionsButton(id)?.getBoundingClientRect();
      }}
      onOpenChange={setMenuOpen}
    >
      <DropdownMenuHandle ref={(menu) => (householdMenu = menu)} />
      <DropdownMenuContent
        variant="accent"
        class="min-w-48"
        aria-label={`Actions for ${menuFamily()?.familyName ?? "this household"}`}
        // No trigger of Kobalte's to return to: focus goes back to the "⋯"
        // that opened the menu, as it would to the trigger. Then a Deactivate
        // chosen in it asks, with the "⋯" as where its dialog gives focus
        // back; focus there keeps the household drawn until then.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const id = menuFamilyId();
          if (id !== null) actionsButton(id)?.focus({ preventScroll: true });
          setMenuHeld(null);
          const confirm = confirmAfterMenu;
          confirmAfterMenu = null;
          if (confirm) setConfirmingDialog(confirm);
        }}
      >
        <Show when={menuFamily()}>{(family) => menuItems(family())}</Show>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div
      class="flex flex-col gap-8"
      // Whether a head strip (its row and its hairline) sits between the view
      // bar and each household's bar: the households' bars stick below it.
      style={{ "--heads-h": compact() ? "0px" : "calc(var(--head-strip-h) + 1px)" }}
    >
      {/* The pointer to where the message is written sits with the intro, not
          a whole section gap below it. */}
      <div class="flex flex-col gap-3">
        <SectionIntro
          title="Households, invites & RSVPs"
          holdActions={loading()}
          actions={
            <Show when={props.canManage && !error() && (loading() || hasGuests())}>
              <CsvExportButton
                weddingId={props.weddingId}
                weddingSlug={props.weddingSlug}
                kind="guests"
              />
            </Show>
          }
        />
        {props.inviteMessageLinks}
      </div>

      {/* Busy while the first read is out: it holds the placeholders and what
          replaces them, never a form or the heading. Hidden when empty, so it
          adds no gap. */}
      <div class="flex flex-col gap-8 empty:hidden" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading()}>
          {/* The count line drawn hollow where the wide layout puts it, then
              the search field's block. On a phone the count is in the list. */}
          <ViewBar slot="end">
            <Show when={!compact()}>
              <div class="min-w-0">
                <SkeletonOutline>
                  {countParagraph(
                    () => countLine(SAMPLE_COUNT.guests, SAMPLE_COUNT.households),
                    true,
                  )}
                </SkeletonOutline>
              </div>
            </Show>
            <Skeleton standsFor="field" class="h-7 w-64 max-w-full min-w-0" />
          </ViewBar>
          {/* The list drawn hollow from the samples, in the layout the loaded
              one takes: on a phone the count line over stacked guests, else
              the head strip over each household's table (DESIGN.md §4, Hollow
              rows). One outline per layout, so a layout change draws a new
              one. */}
          <Show
            when={compact()}
            fallback={<SkeletonOutline>{hollowHouseholds(false)}</SkeletonOutline>}
          >
            <SkeletonOutline>{hollowHouseholds(true)}</SkeletonOutline>
          </Show>
        </Show>

        <Show when={error()}>
          <Notice tone="danger">{error()}</Notice>
        </Show>

        <Show when={!loading() && !error() && !hasGuests()}>
          <EmptyState
            title="No guests yet"
            description="Head to Edit to build the list — add households by hand, or upload a guests sheet. Each household gets its own code and invite message to share."
          />
        </Show>

        <Show when={!loading() && !error() && hasGuests() && layout.known()}>
          {/* The count and the search, lent to the view bar's first row. On a
            narrow panel the count stays here, under the bar. */}
          <ViewBar slot="end">
            <Show when={!compact()}>{countParagraph(() => countLine(), true)}</Show>
            <Field
              label="Search guests"
              labelHidden
              class={compact() ? "min-w-0 flex-1" : "w-64 shrink-0"}
            >
              {(field) => (
                <FilterSearch
                  {...field}
                  type="search"
                  value={searchInput()}
                  onInput={(e) => handleSearchInput(e.currentTarget.value)}
                  placeholder={compact() ? "Search guests…" : "Name, household or code…"}
                />
              )}
            </Field>
          </ViewBar>
          <Show when={compact()}>{countParagraph(() => countLine(), false)}</Show>

          <div ref={results}>
            {/* How many households a search leaves, said once it settles. */}
            <output class="sr-only">
              {searchQuery()
                ? `${visibleFamilies().length} ${
                    visibleFamilies().length === 1 ? "household matches" : "households match"
                  }`
                : ""}
            </output>
            <Show when={visibleFamilies().length === 0}>
              <p class="font-body text-text-muted text-ui-sm italic">
                No guests match “{searchQuery()}”.
              </p>
            </Show>

            <Show when={visibleFamilies().length > 0}>
              <WindowedHouseholds list={visibleFamilies} />
            </Show>
          </div>
        </Show>
      </div>

      {/* The narrow layout's one household menu. */}
      <Show when={compact()}>{householdMenuView()}</Show>

      {/* The narrow layout's Deactivate confirmation. */}
      <Modal
        open={confirmingDialog() !== null}
        onClose={() => setConfirmingDialog(null)}
        labelledBy={confirmTitleId}
        class="w-full max-w-md"
      >
        <Show when={shownConfirm()}>
          {(family) => {
            let cancel: HTMLButtonElement | undefined;
            onMount(() => cancel?.focus());
            return (
              <div class="flex flex-col gap-4">
                <p id={confirmTitleId} class="font-display text-text text-ui-md font-light">
                  Disable {family().familyName}’s code?
                </p>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                  Their link stops opening the invite. Their guests and replies are kept, and you
                  can reactivate the code at any time.
                </p>
                <div class="flex flex-wrap justify-end gap-2">
                  <Button
                    ref={cancel}
                    variant="quiet"
                    type="button"
                    autofocus
                    onClick={() => setConfirmingDialog(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    type="button"
                    disabled={togglingId() === family().familyId}
                    onClick={() => {
                      const target = family();
                      void toggleDeactivated(target, true).then(() => setConfirmingDialog(null));
                    }}
                  >
                    {togglingId() === family().familyId ? "Deactivating…" : "Deactivate"}
                  </Button>
                </div>
              </div>
            );
          }}
        </Show>
      </Modal>

      {/* Asks before a turn-off that deletes named plus-ones. `onClose` is the
          one place the pending removal is dropped: the dialog also closes on
          Escape and a backdrop click. It opens on Cancel, and closing hands
          focus back to the control that asked. */}
      <Modal
        open={pendingRemoval() !== null}
        onClose={() => setPendingRemoval(null)}
        labelledBy={removalTitleId}
        class="w-full max-w-md"
      >
        <Show when={shownRemoval()}>
          {(removal) => {
            // The body mounts just after `showModal()` has run, which by then
            // has found nothing inside to focus and focused the dialog itself.
            // So Cancel takes focus here; `autofocus` covers a reopen during the
            // exit, when the body is still mounted as the dialog opens.
            let cancel: HTMLButtonElement | undefined;
            onMount(() => cancel?.focus());
            const single = () =>
              removal().scope.kind === "guest" && removal().plusOnes.length === 1
                ? removal().plusOnes[0]!
                : null;
            return (
              <div class="flex flex-col gap-4">
                <p id={removalTitleId} class="font-display text-text text-ui-md font-light">
                  <Show
                    when={single()}
                    fallback={<>Turn off plus-ones for {removal().familyName}?</>}
                  >
                    {(plusOne) => <>Remove {plusOne().name}?</>}
                  </Show>
                </p>
                <Show when={removal().changed}>
                  <Notice tone="warn">
                    The household has changed its plus-ones since the list loaded. Check who this
                    removes now.
                  </Notice>
                </Show>
                <div id={removalBodyId} class="flex flex-col gap-2">
                  <Show
                    when={single()}
                    fallback={
                      <>
                        <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                          This removes{" "}
                          {removal().plusOnes.length === 1
                            ? "the plus-one"
                            : `the ${removal().plusOnes.length} plus-ones`}{" "}
                          the household has named from the guest list, with any replies they have
                          given. This cannot be undone.
                        </p>
                        <ul class="font-body text-text text-ui-sm list-disc pl-5">
                          <For each={removal().plusOnes}>
                            {(plusOne) => (
                              <li>
                                {plusOne.name}
                                <Show when={plusOne.inviterName}>
                                  {(inviter) => (
                                    <span class="text-text-muted"> — {inviter()}’s plus-one</span>
                                  )}
                                </Show>
                              </li>
                            )}
                          </For>
                        </ul>
                      </>
                    }
                  >
                    {(plusOne) => (
                      <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                        {plusOne().inviterName || "Their guest"} named {plusOne().name} as their
                        plus-one. Turning this off removes {plusOne().name} from the guest list,
                        with any replies they have given. This cannot be undone.
                      </p>
                    )}
                  </Show>
                </div>
                <div class="flex flex-wrap justify-end gap-2">
                  {/* First, and focused on opening: the safe answer is the
                      one under the keyboard. */}
                  <Button
                    ref={cancel}
                    variant="quiet"
                    type="button"
                    autofocus
                    onClick={() => setPendingRemoval(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    type="button"
                    aria-describedby={removalBodyId}
                    onClick={confirmRemoval}
                  >
                    <Show
                      when={single()}
                      fallback={
                        <>
                          Turn off and remove{" "}
                          {removal().plusOnes.length === 1
                            ? removal().plusOnes[0]!.name
                            : removal().plusOnes.length}
                        </>
                      }
                    >
                      {(plusOne) => <>Remove {plusOne().name}</>}
                    </Show>
                  </Button>
                </div>
              </div>
            );
          }}
        </Show>
      </Modal>
    </div>
  );

  /**
   * The households in their frame: the head strip on a wide panel, then the
   * households under it. The frame and the head strip are the same whether
   * the list is the loaded one, drawn near the screen, or the outline drawn
   * while it loads (`hollowHouseholds`), which draws every sample.
   */
  function householdFrame(rows: JSX.Element) {
    return (
      <div
        data-household-list
        class={`border-border flex flex-col rounded-sm border ${HOUSEHOLD_STACK_VAR}`}
      >
        {/* The column heads, once for the whole list, stuck under the
          view bar. A table of its own with the households' columns, so
          it lines up with every one of them; hidden from assistive
          technology, which reads each household table's own heads. */}
        <Show when={!compact()}>
          <div
            aria-hidden="true"
            data-head-strip
            class="border-border bg-bg sticky top-[calc(var(--chrome-h)+var(--bar-h,0px))] z-10 border-b"
          >
            <table class="w-full table-fixed border-separate border-spacing-0 text-left">
              {colgroup()}
              <thead>
                <tr>
                  <For each={HEADS()}>
                    {(name) => (
                      <th class="font-body text-gold-ink text-ui-xs tracking-ui-wider h-(--head-strip-h) px-4 py-0 align-middle font-normal whitespace-nowrap uppercase">
                        {shownHead(name)}
                      </th>
                    )}
                  </For>
                </tr>
              </thead>
            </table>
          </div>
        </Show>
        {rows}
      </div>
    );
  }

  /** Every household in `list`, in the page's flow: the outline's samples. */
  function staticHouseholds(list: () => readonly FamilyGroup[]) {
    return householdFrame(<For each={list()}>{(family) => householdRow(family)}</For>);
  }

  /**
   * The loaded households, drawn near the screen (`lib/window-list.ts`,
   * DESIGN.md §Long lists draw near the screen): a box as tall as every
   * household, with those near the screen drawn at their places. A
   * household whose menu is open stays drawn wherever the page goes, until
   * focus is back on its "⋯"; from there focus holds it, through the
   * Deactivate dialog the menu can open. A line for a screen reader says
   * which are drawn and that there are more, read in place rather than
   * announced as the page scrolls.
   */
  function WindowedHouseholds(p: { list: () => readonly FamilyGroup[] }) {
    const keyOfFamily = (familyId: string | null | undefined) =>
      familyId ? families.find((f) => f.familyId === familyId)?.key : undefined;
    const windowed = createWindowList<FamilyGroup>({
      items: p.list,
      key: (family) => family.key,
      parts: (family) => membersShown(family).length,
      layout: () => (compact() ? "compact" : "wide"),
      guess: (name) => (name === "compact" ? HOUSEHOLD_GUESS.compact : HOUSEHOLD_GUESS.wide),
      pins: () => {
        const key = keyOfFamily(menuHeld());
        return key === undefined ? [] : [key];
      },
      stack: "var(--hh-stack)",
    });
    scrollList = windowed.scrollBy;
    onCleanup(() => {
      if (scrollList === windowed.scrollBy) scrollList = undefined;
    });
    const rangeLine = () => {
      const range = windowed.range();
      if (!range) return "";
      const whole = range.first === 0 && range.last === range.count - 1;
      return `Showing households ${range.first + 1}–${range.last + 1} of ${range.count}${
        whole ? "" : "; scroll or Tab for more"
      }`;
    };
    return (
      <>
        <p class="sr-only">{rangeLine()}</p>
        {householdFrame(
          <div
            ref={windowed.box}
            data-household-rows
            class="relative [overflow-anchor:none] print:h-auto!"
            style={{ height: `${windowed.totalSize()}px` }}
          >
            <For each={windowed.rows()}>
              {(family) =>
                householdRow(family, {
                  index: () => windowed.place(family)?.index,
                  top: () => windowed.place(family)?.top ?? 0,
                  last: () => windowed.place(family)?.index === p.list().length - 1,
                  ref: (el) => windowed.row(el, family),
                })
              }
            </For>
          </div>,
        )}
      </>
    );
  }

  /**
   * One household: its bar over its guests. `at` places it in the list drawn
   * near the screen; without it, it sits in the page's flow.
   */
  function householdRow(
    family: FamilyGroup,
    at?: {
      index: () => number | undefined;
      top: () => number;
      last: () => boolean;
      ref: (el: HTMLElement) => void;
    },
  ) {
    // Which of this household's members to show — reactive on
    // the search and the household's own members, so a keystroke
    // that leaves this household's own visibility unchanged (see
    // `visibleFamilies` above) still updates its member rows
    // without the outer `<For>` remounting the whole household.
    const visibleMembers = createMemo(() => membersShown(family));
    // Counted over every member, whatever the search shows.
    const permission = createMemo(() => householdPermission(family.members));
    const householdScope: PlusOneScope = {
      kind: "household",
      familyId: family.familyId,
    };
    const inviterName = (member: FamilyMember) => {
      const inviter = family.members.find((m) => m.guestId === member.plusOneOf);
      return inviter ? fullName(inviter) : "";
    };
    const nameId = `household-${createUniqueId()}`;
    const plusOneControls = () => plusOnesShown() && canEdit() && permission().total > 0;
    const plusOneSwitch = (member: FamilyMember, labelHidden: boolean) => (
      <Switch
        checked={member.plusOneAllowed === true}
        label={labelHidden ? `${fullName(member)} may bring a plus-one` : "+1"}
        labelHidden={labelHidden}
        aria-label={labelHidden ? undefined : `${fullName(member)} may bring a plus-one`}
        readOnly={!canEdit()}
        busy={isBusy(`guest:${member.guestId}`) || isBusy(busyKey(householdScope))}
        onChange={(allowed) =>
          requestPermission({ kind: "guest", guestId: member.guestId }, allowed)
        }
      />
    );
    /** The events a guest is invited to, as a quiet line of
     *  names with a dot between: each name whole, the line free
     *  to wrap between them. Nothing boxed that needs no box. */
    const eventChips = (member: FamilyMember) => (
      <p class="font-body text-text-muted text-ui-sm flex flex-wrap gap-x-1.5 gap-y-0.5">
        <For each={member.events}>
          {(eventId, i) => (
            <span class="whitespace-nowrap">
              <Show when={i() > 0}>
                <span aria-hidden="true" class="text-text-faint mr-1.5">
                  ·
                </span>
              </Show>
              {eventNameById().get(eventId) ?? eventId}
            </span>
          )}
        </For>
        <Show when={member.events.length === 0}>
          <span>--</span>
        </Show>
      </p>
    );
    /** A guest's name on one line, cut short; under it, muted,
     *  whose plus-one they are ("+1 · Kai" — the words in full
     *  for a screen reader) and their address. */
    const nameAndMeta = (member: FamilyMember) => (
      <>
        <span data-name class="text-text block truncate">
          {member.firstName} {member.lastName}
        </span>
        <Show when={isPlusOne(member)}>
          <span data-meta class="font-body text-gold-ink text-ui-xs mt-0.5 block truncate">
            <span aria-hidden="true">{plusOneShort({ plusOneOfName: inviterName(member) })}</span>
            <span class="sr-only">Plus-one of {inviterName(member) || "another guest"}</span>
          </span>
        </Show>
        <GuestEmailLine member={member} />
      </>
    );
    return (
      // A group named by its household, so a screen reader hears
      // whose rows these are; not a `fieldset`, which brings form
      // semantics and a `min-content` inline size the table
      // inside would be held to, nor a named `section`, which
      // would make 300 landmarks.
      <div
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="group"
        aria-labelledby={nameId}
        ref={(el) => at?.ref(el)}
        data-index={at?.index()}
        class={
          at
            ? `border-border absolute inset-x-0 print:static! print:top-auto!${
                at.last() ? "" : " border-b"
              }`
            : "border-border border-b last:border-b-0"
        }
        style={at ? { top: `${at.top()}px` } : undefined}
      >
        {/* The household's bar: one fixed-height row, stuck
          under the head strip while the household is on
          screen, and gone with it. Opaque, so the rows
          passing under it never show through. */}
        <div class={HOUSEHOLD_BAR} data-household-bar>
          {/* A deactivated household's name recedes; its mark
            stays at full strength, so its word still reads. */}
          <div class="flex min-w-0 flex-1 items-center gap-3">
            <span
              id={nameId}
              class={`font-display text-ui-md min-w-12 truncate ${
                isDeactivated(family) ? "text-text-muted" : "text-text"
              }`}
            >
              {family.familyName}
            </span>
            {householdBadge(family)}
          </div>
          {/* The count, shortened to an icon and a fraction: the
            narrow bar holds the name, its state and this. */}
          <Show when={compact() && plusOneControls()}>
            <span class="font-body text-text-muted text-ui-xs font-ui-mono flex shrink-0 items-center gap-1">
              <span aria-hidden="true">
                +1 {permission().allowed}/{permission().total}
              </span>
              <span class="sr-only">
                Plus-ones: {permission().allowed} of {permission().total}
              </span>
            </span>
          </Show>
          <Show
            when={compact()}
            fallback={wideActions(family, permission, householdScope, plusOneControls)}
          >
            {narrowActions(family)}
          </Show>
        </div>

        <Show
          when={compact()}
          fallback={
            <Table
              scroll="page"
              aria-labelledby={nameId}
              frame="none"
              class={`[&>table]:table-fixed ${ROWS_SCROLL_MARGIN}`}
            >
              {colgroup()}
              {/* The real heads, for assistive technology: kept
                in the table's layout, their words hidden and
                the row given no height. The head strip above
                is what the eye reads. */}
              <thead>
                <tr>
                  <For each={HEADS()}>{(name) => <Th srOnly>{name}</Th>}</For>
                </tr>
              </thead>
              <tbody>
                <For each={visibleMembers()}>
                  {(member, index) => (
                    <tr class="hover:[&>td]:bg-surface">
                      <Td valign="middle">{nameAndMeta(member)}</Td>
                      <Td valign="middle">{eventChips(member)}</Td>
                      <Show when={plusOnesShown()}>
                        <Td valign="middle">
                          {/* A plus-one cannot bring one, so
                            their row has no switch. */}
                          <Show when={!isPlusOne(member)}>{plusOneSwitch(member, true)}</Show>
                        </Td>
                      </Show>
                      <Td tone="muted" valign="middle" code class="whitespace-nowrap">
                        <Show when={index() === 0}>{family.publicId}</Show>
                      </Td>
                    </tr>
                  )}
                </For>
              </tbody>
            </Table>
          }
        >
          {/* Each guest a block on a narrow panel — name; email;
            events; their plus-one switch; the household's code
            once — so nothing scrolls sideways. */}
          <ul aria-labelledby={nameId} class={ROWS_SCROLL_MARGIN}>
            <For each={visibleMembers()}>
              {(member, index) => (
                <li class="border-border/40 flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                  <div class="font-body text-ui-base min-w-0">{nameAndMeta(member)}</div>
                  {eventChips(member)}
                  <Show when={plusOnesShown() && !isPlusOne(member)}>
                    <div class="font-body text-text-muted text-ui-sm">
                      {plusOneSwitch(member, false)}
                    </div>
                  </Show>
                  <Show when={index() === 0}>
                    <p class="text-text-muted text-ui-sm tracking-ui-wide font-ui-mono">
                      <span class="sr-only">Family code </span>
                      {family.publicId}
                    </p>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    );
  }

  /**
   * The list as it loads: the samples' count line on a phone, then the
   * samples' households, in the busy region's own column and gap.
   */
  function hollowHouseholds(stacked: boolean) {
    return (
      <div class="flex flex-col gap-8">
        <Show when={stacked}>
          {countParagraph(() => countLine(SAMPLE_COUNT.guests, SAMPLE_COUNT.households), false)}
        </Show>
        <div>{staticHouseholds(() => SAMPLE_HOUSEHOLDS)}</div>
      </div>
    );
  }
}
