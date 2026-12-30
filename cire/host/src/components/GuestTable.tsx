import Button from "@cire/ui/button";
import { createSelected } from "@cire/ui/lib/selected";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { tokeniseQuery, tokensPrefixName } from "@shared/db-utils/search";
import { useAuth } from "@shared/rp-auth/solid";
import { epochMilliseconds } from "@shared/temporal/now";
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
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createProjection,
  createSignal,
  createUniqueId,
  onCleanup,
  onSettled,
  Show,
  For,
  createMemo,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { countedDay, localDay } from "../lib/days";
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
import { CODE_CHANGED_MESSAGE, markHouseholdShared } from "../lib/mark-shared";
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
import { isNarrowFrame, rootScale, scaledGuess } from "../lib/root-font";
import { plusOneShort } from "../lib/rsvp-filter";
import { chromeFoot, scrollDelta } from "../lib/scroll-to-results";
import { createWindowList, type ListPlace } from "../lib/window-list";
import { WINDOW_ROW, WindowedRows } from "../lib/windowed-rows";
import { IconButton, TipNote } from "./ActionTip";
import { CsvExportButton } from "./CsvExportButton";
import { FilterSearch } from "./FilterField";
import { Ban, Copy, Ellipsis, RotateCcw, UserCheck, UserX } from "./icons";
import type { InviteCustomisation } from "./invite/model";
import { OpenedGlyph, SentGlyph } from "./InviteGlyphs";
import SectionIntro from "./SectionIntro";
import { StatusMark } from "./StatusMark";
import { createCompact, holdUntilReady, ViewBar } from "./ViewBar";

interface FamilyMember {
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
  emailUnsubscribed: boolean;
}

interface FamilyGroup {
  key: string;
  familyId: string;
  publicId: string;
  familyName: string;
  codeSharedAt: number | null;
  firstOpenedAt: number | null;
  deactivatedAt: number | null;
  members: FamilyMember[];
}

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
      emailUnsubscribed: guest.emailUnsubscribed === true,
    });
  }
  for (const family of map.values()) family.members = placePlusOnesAfterInviters(family.members);
  return Array.from(map.values());
}

function GuestEmailLine(props: { member: FamilyMember }) {
  const source = () =>
    props.member.emailSource === "guest" ? "added by the guest" : "added by a host";
  const held = () =>
    props.member.emailOptedOut
      ? "opted out: no wedding email goes here"
      : props.member.emailUnsubscribed
        ? "unsubscribed: the guest must confirm first"
        : null;
  return (
    <Show
      when={props.member.email}
      fallback={
        <Show when={props.member.emailUnsubscribed}>
          <span
            class="text-warn text-ui-xs mt-0.5 block truncate"
            title="unsubscribed from wedding emails"
          >
            unsubscribed from wedding emails
          </span>
        </Show>
      }
    >
      {(email) => (
        <span
          class="text-text-muted text-ui-xs mt-0.5 block truncate"
          title={[held(), email(), source()].filter(Boolean).join(" · ")}
        >
          <Show when={held()}>
            <span class="text-warn">{held()}</span>
            {" · "}
          </Show>
          {email()}
          {" · "}
          {source()}
        </span>
      )}
    </Show>
  );
}

const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.trim();

interface NamedPlusOne extends ConfirmedPlusOne {
  name: string;
  inviterName: string;
}

interface PendingRemoval {
  scope: PlusOneScope;
  familyName: string;
  plusOnes: NamedPlusOne[];
  changed: boolean;
}

const openedDate = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

const formatOpenedDate = (epochMs: number): string =>
  openedDate.format(countedDay(localDay(epochMs))!);

const isOpened = (family: FamilyGroup) => Number.isFinite(family.firstOpenedAt);

const SEARCH_DEBOUNCE_MS = 200;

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

const TABLE_MIN_REM = { plusOnes: 47, plain: 41 } as const;
const COUNT_IN_BAR_REM = 61;

const HOUSEHOLD_STACK_VAR =
  "[--hh-stack:calc(var(--chrome-h)+var(--bar-h,0px)+var(--heads-h,0px))]";

const ROWS_SCROLL_MARGIN =
  "[&_:is(button,input,a,[tabindex])]:scroll-mt-[calc(var(--hh-stack)+var(--hh-bar-h)+1rem)]";

const HOUSEHOLD_GUESS = {
  wide: { fixed: 46, perPart: 56 },
  compact: { fixed: 70, perPart: 120 },
  narrow: { fixed: 98, perPart: 120 },
} as const;

const HALF_EDGE = "min-w-0 not-first:border-l print:not-first:border-t print:not-first:border-l-0";

const HOUSEHOLD_EDGE = { alone: "border-b last:border-b-0", half: HALF_EDGE } as const;

interface HouseholdRow {
  key: string;
  families: readonly FamilyGroup[];
}

const HOUSEHOLD_CONTROL = "button, input, a[href], [tabindex='0']";

interface HeldControl {
  family: string;
  nth: number;
}

function controlInHand(box: HTMLElement | undefined): HeldControl | null {
  const at = document.activeElement;
  const group = box?.contains(at) ? at?.closest<HTMLElement>("[data-household]") : null;
  if (!at || !group) return null;
  const nth = [...group.querySelectorAll(HOUSEHOLD_CONTROL)].indexOf(at);
  return nth < 0 ? null : { family: group.dataset.household!, nth };
}

const HOUSEHOLD_BAR =
  "border-border bg-surface sticky top-(--hh-stack) z-5 flex h-(--hh-bar-h) items-center gap-3 border-b px-4 whitespace-nowrap @max-[20rem]/frame:static @max-[20rem]/frame:h-auto @max-[20rem]/frame:min-h-(--hh-bar-h) @max-[20rem]/frame:flex-wrap @max-[20rem]/frame:gap-y-1 @max-[20rem]/frame:py-2";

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
  emailUnsubscribed: false,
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

const SAMPLE_COUNT = { guests: 120, households: 48 } as const;

export default function GuestTable(props: GuestTableProps) {
  const { authFetch } = useAuth();
  const guests = () => guestsAccessor(props.weddingId)() ?? [];
  const eventNameById = createMemo(
    () => new Map((eventsAccessor(props.weddingId)() ?? []).map((e) => [e.id, e.name])),
  );
  const invite = inviteAccessor(props.weddingId);
  const inviteMessage = () => invite()?.inviteMessage ?? null;
  const [messageSettled, setMessageSettled] = createSignal(untrack(invite) !== null);
  const [loading, setLoading] = createSignal(!hasCachedGuests(props.weddingId));
  const [error, setError] = createSignal<string | null>(null);
  const [sharedNow, setSharedNow] = createSignal<Set<string>>(new Set());
  const [deactivatedNow, setDeactivatedNow] = createSignal<Set<string>>(new Set());
  const [reactivatedNow, setReactivatedNow] = createSignal<Set<string>>(new Set());
  const [togglingId, setTogglingId] = createSignal<string | null>(null);
  const [confirmingId, setConfirmingId] = createSignal<string | null>(null);

  const families = createProjection<FamilyGroup[]>(() => groupIntoFamilies(guests()), [], {
    key: "key",
  });

  const plusOnesShown = createMemo(() =>
    supportsPlusOnes(loading() ? SAMPLE_HOUSEHOLDS.flatMap((family) => family.members) : guests()),
  );
  const canEdit = () => props.canEdit === true;
  const [plusOneBusy, setPlusOneBusy] = createSignal<string | null>(null);
  const isBusy = createSelected(plusOneBusy);
  const [pendingRemoval, setPendingRemoval] = createSignal<PendingRemoval | null>(null);
  const shownRemoval = heldWhileClosing(pendingRemoval);
  const removalTitleId = `plus-one-removal-title-${createUniqueId()}`;
  const removalBodyId = `plus-one-removal-body-${createUniqueId()}`;

  const [searchInput, setSearchInput] = createSignal("");
  const [search, setSearch] = createSignal("");
  let searchDebounceTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(searchDebounceTimer));

  const searchQuery = createMemo(() => search().trim());

  function handleSearchInput(value: string) {
    setSearchInput(value);
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => setSearch(value), SEARCH_DEBOUNCE_MS);
  }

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

  const membersShown = (family: FamilyGroup) => searchShown()?.get(family.key) ?? family.members;

  const visibleFamilies = createMemo(() => {
    const shown = searchShown();
    return shown === null ? families : families.filter((family) => shown.has(family.key));
  });

  const isShared = (family: FamilyGroup) =>
    family.codeSharedAt !== null || sharedNow().has(family.publicId);

  const isDeactivated = (family: FamilyGroup) => {
    if (reactivatedNow().has(family.familyId)) return false;
    if (deactivatedNow().has(family.familyId)) return true;
    return family.deactivatedAt !== null;
  };

  async function fetchGuests(): Promise<OrganiserGuestRow[]> {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/guests")));
    if (res.status === 401) {
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error("Failed to load");
    return (await res.json()) as OrganiserGuestRow[];
  }

  onSettled(() => {
    void (async () => {
      try {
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
    })();
  });

  function markShared(family: FamilyGroup) {
    if (!canEdit()) return;
    setSharedNow((prev) => new Set(prev).add(family.publicId));
    void markHouseholdShared(authFetch, props.weddingId, family).then((outcome) => {
      if (outcome !== "code_changed") return;
      toast.error(CODE_CHANGED_MESSAGE);
      return reloadGuests();
    });
  }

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
      const rows = peekCachedGuests(props.weddingId);
      if (rows) {
        const deactivatedAt = deactivate ? epochMilliseconds() : null;
        setCachedGuests(
          props.weddingId,
          rows.map((row) =>
            row.familyId === family.familyId ? Object.assign({}, row, { deactivatedAt }) : row,
          ),
        );
      }
      invalidateHouseholds(props.weddingId);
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

  function familyNameOf(rows: readonly OrganiserGuestRow[], scope: PlusOneScope): string {
    const row =
      scope.kind === "guest"
        ? rows.find((r) => r.guestId === scope.guestId)
        : rows.find((r) => r.familyId === scope.familyId);
    return row?.familyName ?? "";
  }

  const busyKey = (scope: PlusOneScope) =>
    scope.kind === "guest" ? `guest:${scope.guestId}` : `family:${scope.familyId}`;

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

  function askToRemove(rows: readonly OrganiserGuestRow[], scope: PlusOneScope, changed: boolean) {
    setPendingRemoval({
      scope,
      familyName: familyNameOf(rows, scope),
      plusOnes: namePlusOnes(rows, scope),
      changed,
    });
  }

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
        if (answer.removed > 0) {
          invalidateHouseholds(props.weddingId);
          guestListChanged(props.weddingId);
        }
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

  function requestPermission(scope: PlusOneScope, allowed: boolean) {
    if (!canEdit() || plusOneBusy() !== null) return;
    if (!allowed && plusOnesRemovedBy(guests(), scope).length > 0) {
      queueMicrotask(() => askToRemove(guests(), scope, false));
      return;
    }
    void exclusively(scope, () => sendPermission(scope, allowed, null));
  }

  function confirmRemoval() {
    const pending = pendingRemoval();
    if (!pending) return;
    setPendingRemoval(null);
    void exclusively(pending.scope, () => sendPermission(pending.scope, false, pending.plusOnes));
  }

  const hasGuests = () => families.length > 0;

  const layout = createCompact(
    () => (plusOnesShown() ? TABLE_MIN_REM.plusOnes : TABLE_MIN_REM.plain),
    () => props.compact ?? false,
  );
  const compact = layout.compact;
  const { compact: countAboveList } = createCompact(
    () => COUNT_IN_BAR_REM,
    () => props.compact ?? false,
  );

  const oneAcross = createCompact(
    () => 2 * (plusOnesShown() ? TABLE_MIN_REM.plusOnes : TABLE_MIN_REM.plain),
    () => true,
  );
  const halves = () => oneAcross.known() && !oneAcross.compact();

  let household:
    | { where: () => ListPlace | null; rows: () => readonly HouseholdRow[]; box?: HTMLElement }
    | undefined;
  let carried: { family: string; gone: number; held: HeldControl | null } | null = null;
  const across = createMemo<1 | 2>((was) => {
    const next = halves() ? 2 : 1;
    if (was !== undefined && was !== next) carried = leaveList();
    return next;
  });
  function leaveList() {
    const place = household?.where();
    const row = place && untrack(household!.rows).find(({ key }) => key === place.key);
    const held = controlInHand(household?.box);
    const family = row?.families[0]?.key;
    if (family === undefined && held === null) return null;
    return { family: family ?? "", gone: place?.gone ?? 0, held };
  }

  const listLayout = () => {
    if (compact()) return "compact";
    if (halves()) return "halves";
    return countAboveList() ? "counted" : "wide";
  };

  const ready = holdUntilReady();
  createEffect(loading, (isLoading) => {
    if (!isLoading) ready();
  });

  let results: HTMLDivElement | undefined;
  let scrollList: ((delta: number) => void) | undefined;
  createEffect(
    search,
    () => {
      if (!results?.isConnected) return;
      const move = scrollDelta(results.getBoundingClientRect().top, chromeFoot(results));
      if (move === 0) return;
      if (scrollList) scrollList(move);
      else window.scrollBy({ top: move, behavior: "instant" });
    },
    { defer: true },
  );

  const [confirmingDialog, setConfirmingDialog] = createSignal<FamilyGroup | null>(null);
  const shownConfirm = heldWhileClosing(confirmingDialog);
  const confirmTitleId = `deactivate-title-${createUniqueId()}`;

  const countLine = (guestCount = guests().length, householdCount = families.length) =>
    `${guestCount} ${guestCount === 1 ? "guest" : "guests"} across ${householdCount} ${
      householdCount === 1 ? "household" : "households"
    }`;

  const countParagraph = (text: () => string, inBar: boolean) => (
    <p class={`font-body text-text-muted text-ui-sm${inBar ? " truncate" : ""}`}>{text()}</p>
  );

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
      <Show when={!isDeactivated(family)}>
        <Show
          when={isOpened(family)}
          fallback={
            <Show when={isShared(family)}>
              <TipNote text="You copied this household's invite message">
                <StatusMark tone="maybe" glyph={SentGlyph} label="Sent" />
              </TipNote>
            </Show>
          }
        >
          <TipNote
            text={`A guest opened this invite (code used) on ${formatOpenedDate(
              family.firstOpenedAt!,
            )}`}
          >
            <StatusMark tone="yes" glyph={OpenedGlyph} label="Opened" />
          </TipNote>
        </Show>
      </Show>
    </>
  );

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

  const HEADS = () =>
    plusOnesShown() ? ["Guest", "Events", "Plus-one", "Code"] : ["Guest", "Events", "Code"];
  const shownHead = (name: string) => (name === "Plus-one" ? "+1" : name);

  function wideActions(
    family: FamilyGroup,
    permission: () => { allowed: number; total: number },
    householdScope: () => PlusOneScope,
    plusOneControls: () => boolean,
  ) {
    return (
      <div class="flex shrink-0 items-center gap-1">
        <Show
          when={props.canManage && !isDeactivated(family) && confirmingId() === family.familyId}
          fallback={
            <>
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
                    aria-disabled={permission().allowed === permission().total ? "true" : "false"}
                    aria-busy={isBusy(busyKey(householdScope())) ? "true" : undefined}
                    onClick={() => requestPermission(householdScope(), true)}
                  >
                    <UserCheck aria-hidden="true" strokeWidth={1.75} class="size-4" />
                  </IconButton>
                  <IconButton
                    variant="quiet"
                    size="icon"
                    label="Allow no one"
                    aria-disabled={permission().allowed === 0 ? "true" : "false"}
                    aria-busy={isBusy(busyKey(householdScope())) ? "true" : undefined}
                    onClick={() => requestPermission(householdScope(), false)}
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

  const [menuFamilyId, setMenuFamilyId] = createSignal<string | null>(null);
  const [menuHeld, setMenuHeld] = createSignal<string | null>(null);
  let confirmAfterMenu: FamilyGroup | null = null;
  const [menuOpen, setMenuOpen] = createSignal(false);
  const menuFamily = () => {
    const id = menuFamilyId();
    return id === null ? undefined : families.find((f) => f.familyId === id);
  };
  const isMenuFor = createSelected(() => (menuOpen() ? menuFamilyId() : null));
  let householdMenu: DropdownMenuHandleValue | undefined;
  const actionsButton = (familyId: string) =>
    document.querySelector<HTMLElement>(`[data-actions-for="${CSS.escape(familyId)}"]`);
  const menuActionsButton = () => {
    const id = menuFamilyId();
    return id === null ? null : actionsButton(id);
  };
  const householdAnchor = {
    getBoundingClientRect: () => menuActionsButton()?.getBoundingClientRect() ?? new DOMRect(),
  };
  function menuClosed() {
    setMenuHeld(null);
    const confirm = confirmAfterMenu;
    confirmAfterMenu = null;
    if (confirm) setConfirmingDialog(confirm);
  }
  createEffect(
    () => ({ shown: visibleFamilies(), id: menuOpen() ? menuFamilyId() : null }),
    ({ id }) => {
      if (id === null) return;
      queueMicrotask(() => {
        if (menuFamilyId() === id && !actionsButton(id)) householdMenu?.close();
      });
    },
  );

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
        aria-expanded={isMenuFor(family.familyId) ? "true" : "false"}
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

  function menuItems(family: Accessor<FamilyGroup>) {
    const permission = createMemo(() => householdPermission(family().members));
    const householdScope = (): PlusOneScope => ({
      kind: "household",
      familyId: family().familyId,
    });
    const plusOneControls = () => plusOnesShown() && canEdit() && permission().total > 0;
    return (
      <>
        <Show when={plusOneControls()}>
          <DropdownMenuItem
            disabled={permission().allowed === permission().total}
            onSelect={() => requestPermission(householdScope(), true)}
          >
            Everyone may bring a +1
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={permission().allowed === 0}
            onSelect={() => requestPermission(householdScope(), false)}
          >
            No one may bring a +1
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </Show>
        <DropdownMenuItem disabled={!messageSettled()} onSelect={() => void copyMessage(family())}>
          <span class="flex items-center gap-2">
            <Copy aria-hidden="true" strokeWidth={1.75} class="size-3.5 shrink-0" />
            Copy message
          </span>
        </DropdownMenuItem>
        <Show when={props.canManage}>
          <Show
            when={isDeactivated(family())}
            fallback={
              <DropdownMenuItem
                disabled={togglingId() === family().familyId}
                onSelect={() => (confirmAfterMenu = family())}
              >
                Deactivate
              </DropdownMenuItem>
            }
          >
            <DropdownMenuItem
              disabled={togglingId() === family().familyId}
              onSelect={() => void toggleDeactivated(family(), false)}
            >
              Reactivate
            </DropdownMenuItem>
          </Show>
        </Show>
      </>
    );
  }

  const householdMenuView = () => (
    <DropdownMenu
      placement="bottom-end"
      gutter={4}
      anchor={householdAnchor}
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (!open) menuClosed();
      }}
    >
      <DropdownMenuHandle ref={(menu) => (householdMenu = menu)} />
      <DropdownMenuContent
        variant="accent"
        class="min-w-[min(12rem,100vw-1rem)]"
        aria-label={`Actions for ${menuFamily()?.familyName ?? "this household"}`}
        finalFocus={menuActionsButton}
      >
        <Show when={menuFamily()}>{(family) => menuItems(family)}</Show>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const download = () => (
    <Show when={props.canManage && !error() && (loading() || hasGuests())}>
      <CsvExportButton weddingId={props.weddingId} weddingSlug={props.weddingSlug} kind="guests" />
    </Show>
  );

  const countInIntro = () => {
    if (!compact() || error()) return undefined;
    if (loading()) {
      return (
        <span aria-hidden="true" class="invisible">
          {countLine(SAMPLE_COUNT.guests, SAMPLE_COUNT.households)}
        </span>
      );
    }
    return hasGuests() ? countLine() : undefined;
  };

  return (
    <div
      class="tight:gap-3 flex flex-col gap-8"
      style={{ "--heads-h": compact() ? "0px" : "calc(var(--head-strip-h) + 1px)" }}
    >
      <div class="flex flex-col gap-3">
        <SectionIntro
          title="Households, invites & RSVPs"
          hideTitle={compact()}
          description={countInIntro()}
          actionsBeside={compact()}
          holdActions={loading()}
          actions={download()}
        />
        {props.inviteMessageLinks}
      </div>

      <div
        class="tight:gap-3 flex flex-col gap-8 empty:hidden"
        aria-busy={loading() ? "true" : undefined}
      >
        <Show when={loading()}>
          <ViewBar slot="end">
            <Show when={!countAboveList()}>
              <div class="min-w-0">
                <SkeletonOutline>
                  {countParagraph(
                    () => countLine(SAMPLE_COUNT.guests, SAMPLE_COUNT.households),
                    true,
                  )}
                </SkeletonOutline>
              </div>
            </Show>
            <Skeleton standsFor="field" class="h-(--strip-h) w-64 max-w-full min-w-0" />
          </ViewBar>
          <Show when={layout.known() && listLayout()} keyed>
            {(drawnAs) => <SkeletonOutline>{hollowHouseholds(drawnAs)}</SkeletonOutline>}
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
          <ViewBar slot="end">
            <Show when={!countAboveList()}>{countParagraph(() => countLine(), true)}</Show>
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
          <Show when={listLayout() === "counted"}>{countParagraph(() => countLine(), false)}</Show>

          <div ref={results}>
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
              <Show when={across()} keyed>
                {(drawn) => <WindowedHouseholds list={visibleFamilies} across={drawn} />}
              </Show>
            </Show>
          </div>
        </Show>
      </div>

      <Show when={compact()}>{householdMenuView()}</Show>

      <Modal
        open={confirmingDialog() !== null}
        onClose={() => setConfirmingDialog(null)}
        labelledBy={confirmTitleId}
        class="w-full max-w-md"
      >
        <Show when={shownConfirm()}>
          {(family) => {
            let cancel: HTMLButtonElement | undefined;
            onSettled(() => {
              cancel?.focus();
            });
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

      <Modal
        open={pendingRemoval() !== null}
        onClose={() => setPendingRemoval(null)}
        labelledBy={removalTitleId}
        class="w-full max-w-md"
      >
        <Show when={shownRemoval()}>
          {(removal) => {
            let cancel: HTMLButtonElement | undefined;
            onSettled(() => {
              cancel?.focus();
            });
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

  function householdFrame(rows: JSX.Element) {
    return (
      <div
        data-household-list
        class={`border-border flex flex-col rounded-sm border ${HOUSEHOLD_STACK_VAR}`}
      >
        <Show when={!compact()}>
          <div
            aria-hidden="true"
            data-head-strip
            data-halves={halves() ? "" : undefined}
            class="bench-halves border-border bg-bg sticky top-[calc(var(--chrome-h)+var(--bar-h,0px))] z-10 border-b"
          >
            <For each={halves() ? [0, 1] : [0]}>
              {() => (
                <div class="border-border min-w-0 not-first:border-l print:not-first:hidden">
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
              )}
            </For>
          </div>
        </Show>
        {rows}
      </div>
    );
  }

  function pairs(list: readonly FamilyGroup[], each: 1 | 2): HouseholdRow[] {
    const rows: HouseholdRow[] = [];
    for (let i = 0; i < list.length; i += each) {
      const held = list.slice(i, i + each);
      rows.push({ key: held.map((family) => family.key).join("|"), families: held });
    }
    return rows;
  }

  function halvesOf(row: HouseholdRow) {
    return (
      <>
        <For each={row.families}>{(family) => householdRow(family, "half")}</For>
        <Show when={row.families.length === 1}>
          <div aria-hidden="true" class={`border-border print:hidden ${HALF_EDGE}`} />
        </Show>
      </>
    );
  }

  function staticHouseholds(list: readonly FamilyGroup[]) {
    return householdFrame(
      <Show
        when={halves()}
        fallback={<For each={list}>{(family) => householdRow(family, "alone")}</For>}
      >
        <For each={pairs(list, 2)}>
          {(row) => (
            <div data-halves="" class="bench-halves border-border border-b last:border-b-0">
              {halvesOf(row)}
            </div>
          )}
        </For>
      </Show>,
    );
  }

  function WindowedHouseholds(p: { list: () => readonly FamilyGroup[]; across: 1 | 2 }) {
    const { across: each } = untrack(() => p);
    const arrival = carried;
    carried = null;
    let boxEl: HTMLElement | undefined;
    let lost: HeldControl | null = null;
    const [refocus, setRefocus] = createSignal(arrival?.held ?? null);

    const rows = createMemo((before: readonly HouseholdRow[] = []): readonly HouseholdRow[] => {
      const kept = new Map(before.map((row) => [row.key, row]));
      const next = pairs(p.list(), each).map((row) => {
        const was = kept.get(row.key);
        return was?.families.every((family, i) => family === row.families[i]) ? was : row;
      });
      if (each > 1 && before.length > 0) {
        const held = controlInHand(boxEl);
        const row = held && next.find((r) => r.families.some(({ key }) => key === held.family));
        if (row && !before.includes(row)) lost = held;
      }
      return next;
    });
    createEffect(rows, () => {
      if (lost) setRefocus(lost);
      lost = null;
    });
    const rowKeyOf = (familyKey: string | null | undefined) =>
      familyKey == null
        ? undefined
        : rows().find(({ families: held }) => held.some(({ key }) => key === familyKey))?.key;
    const startAt = untrack(() => rowKeyOf(arrival?.family));

    const scale = rootScale();
    const stacked = isNarrowFrame() ? HOUSEHOLD_GUESS.narrow : HOUSEHOLD_GUESS.compact;
    const windowed = createWindowList<HouseholdRow>({
      items: rows,
      key: (row) => row.key,
      parts: (row) => Math.max(...row.families.map((family) => membersShown(family).length)),
      layout: listLayout,
      guess: (name) => scaledGuess(name === "compact" ? stacked : HOUSEHOLD_GUESS.wide, scale),
      pins: () => {
        const menu = menuHeld();
        const inMenu = menu === null ? undefined : families.find((f) => f.familyId === menu)?.key;
        return [rowKeyOf(inMenu), rowKeyOf(refocus()?.family)].filter((key) => key !== undefined);
      },
      stack: "var(--hh-stack)",
      start: startAt === undefined ? null : { key: startAt, gone: arrival?.gone ?? 0 },
    });
    const handle = {
      where: windowed.where,
      rows,
      get box() {
        return boxEl;
      },
    };
    household = handle;
    scrollList = windowed.scrollBy;
    onCleanup(() => {
      if (scrollList === windowed.scrollBy) scrollList = undefined;
      if (household === handle) household = undefined;
    });
    createEffect(
      () => {
        const held = refocus();
        const key = rowKeyOf(held?.family);
        return held && windowed.rows().some((row) => row.key === key) ? held : null;
      },
      (held) => {
        if (!held) return;
        if (document.activeElement === document.body) {
          const controls = boxEl
            ?.querySelector(`[data-household="${CSS.escape(held.family)}"]`)
            ?.querySelectorAll<HTMLElement>(HOUSEHOLD_CONTROL);
          controls?.item(held.nth)?.focus({ preventScroll: true });
        }
        setRefocus(null);
      },
    );

    return (
      <WindowedRows
        list={windowed}
        noun="households"
        each={each}
        count={() => p.list().length}
        frame={householdFrame}
        ref={(el) => (boxEl = el)}
        data-household-rows=""
      >
        {(row) => {
          const at = {
            index: () => windowed.place(row)?.index,
            top: () => windowed.place(row)?.top ?? 0,
            last: () => windowed.place(row)?.index === rows().length - 1,
            ref: windowed.row(row),
          };
          if (each === 1) return householdRow(row.families[0]!, at);
          return (
            <div
              ref={at.ref}
              data-index={at.index()}
              data-halves=""
              class={["bench-halves border-border", WINDOW_ROW, { "border-b": !at.last() }]}
              style={{ top: `${at.top()}px` }}
            >
              {halvesOf(row)}
            </div>
          );
        }}
      </WindowedRows>
    );
  }

  function householdRow(
    family: FamilyGroup,
    place:
      | "alone"
      | "half"
      | {
          index: () => number | undefined;
          top: () => number;
          last: () => boolean;
          ref: (el: HTMLElement) => void;
        },
  ) {
    const at = typeof place === "string" ? undefined : place;
    const visibleMembers = createMemo(() => membersShown(family));
    const permission = createMemo(() => householdPermission(family.members));
    const householdScope = (): PlusOneScope => ({
      kind: "household",
      familyId: family.familyId,
    });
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
        busy={isBusy(`guest:${member.guestId}`) || isBusy(busyKey(householdScope()))}
        onChange={(allowed) =>
          requestPermission({ kind: "guest", guestId: member.guestId }, allowed)
        }
      />
    );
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
      <div
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        role="group"
        aria-labelledby={nameId}
        ref={(el) => at?.ref(el)}
        data-household={family.key}
        data-index={at?.index()}
        class={[
          "border-border",
          typeof place === "string"
            ? HOUSEHOLD_EDGE[place]
            : [WINDOW_ROW, { "border-b": !place.last() }],
        ]}
        style={at ? { top: `${at.top()}px` } : undefined}
      >
        <div class={HOUSEHOLD_BAR} data-household-bar>
          <div class="flex min-w-0 flex-1 items-center gap-3 @max-[20rem]/frame:basis-full @max-[20rem]/frame:flex-wrap @max-[20rem]/frame:gap-y-1">
            <span
              id={nameId}
              class={`font-display text-ui-md min-w-12 truncate @max-[20rem]/frame:wrap-anywhere @max-[20rem]/frame:whitespace-normal ${
                isDeactivated(family) ? "text-text-muted" : "text-text"
              }`}
            >
              {family.familyName}
            </span>
            {householdBadge(family)}
          </div>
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
                      <span class="sr-only">Household code </span>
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

  function hollowHouseholds(drawnAs: ReturnType<typeof listLayout>) {
    return (
      <div class="flex flex-col gap-8">
        <Show when={drawnAs === "counted"}>
          {countParagraph(() => countLine(SAMPLE_COUNT.guests, SAMPLE_COUNT.households), false)}
        </Show>
        <div>{staticHouseholds(SAMPLE_HOUSEHOLDS)}</div>
      </div>
    );
  }
}
