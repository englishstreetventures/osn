import {
  formatDietaryCell,
  ORGANISER_DIETARY_ATTESTATION,
  ORGANISER_PLUS_ONE_DIETARY_ATTESTATION,
} from "@cire/dietary";
import Button, { proseLinkClass } from "@cire/ui/button";
import DietaryPresetsInline from "@cire/ui/dietary-presets";
import DietaryPresets from "@cire/ui/dietary-presets-popover";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { Popover } from "@kobalte/core/popover";
import { useAuth } from "@shared/rp-auth/solid";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import type { SafeProps } from "@shared/ui/ui/props";
import { Select } from "@shared/ui/ui/select";
import { Table, Td, Th } from "@shared/ui/ui/table";
import { Textarea } from "@shared/ui/ui/textarea";
import { Tooltip } from "@shared/ui/ui/tooltip";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  mapArray,
  onCleanup,
  onSettled,
  Show,
  untrack,
  createStore,
  reconcile,
  snapshot,
} from "solid-js";

import { afterPaint } from "../lib/after-paint";
import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { CIRE_MARKETING_URL } from "../lib/osn";
import { createPanelFocus } from "../lib/popover-open";
import {
  fetchRsvpChangeRows,
  isRsvpChangeRows,
  markRsvpChangesSeen,
  newRowCheck,
  type RsvpChangeRows,
  UNSEEN_ROWS_CAP,
} from "../lib/rsvp-changes";
import {
  DEFAULT_RSVP_SORT,
  filterRows,
  holdPlaces,
  mergeRows,
  nextSort,
  plusOneMarker,
  plusOneShort,
  RSVP_FILTERS,
  type RsvpFilterKey,
  type RsvpRow,
  type RsvpRowStatus,
  type RsvpSort,
  type RsvpSortKey,
  type RsvpStatus,
  sortRows,
  statusCounts,
} from "../lib/rsvp-filter";
import { applySavedReply, isSavedReply } from "../lib/rsvp-save";
import {
  ensureRsvpsLoaded,
  hasTableRsvps,
  invalidateRsvps,
  noteRsvpChangesSeen,
  peekCachedRsvps,
  refuseRsvps,
  type RsvpEvent,
  setCachedRsvpEvents,
} from "../lib/rsvps-store";
import { chromeFoot, scrollDelta, scrollToResults } from "../lib/scroll-to-results";
import { haptic } from "../lib/touch-feedback";
import { createWindowList, type WindowList } from "../lib/window-list";
import { flowSpacing, RangeLine } from "../lib/windowed-rows";
import { CsvExportButton } from "./CsvExportButton";
import { FilterSearch, FilterSelect } from "./FilterField";
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Info,
  Link2,
  PencilLine,
  UserRoundPen,
  UsersRound,
  Utensils,
} from "./icons";
import { type MarkTone, StatusDot, StatusMark } from "./StatusMark";
import { createCompact, holdUntilReady, useViewBar, ViewBar } from "./ViewBar";

interface RsvpViewProps {
  weddingId: string;
  /** Owner/editor may record RSVPs; a viewer sees the read-only summary only. */
  canEdit?: boolean;
  /** Owner only: offered the RSVP download, which the API gates with
   *  `weddingOwner()`. */
  canManage?: boolean;
  /** Names the downloaded file, as the Guests tab names its own; absent, the
   *  wedding id does, as in the API's Content-Disposition. */
  weddingSlug?: string;
  /** The event to show, from the page address. Absent, or naming no event the
   *  API returned: the first event. */
  event?: string;
  /** A host picked an event, reported so the address can name it. */
  onEvent?: (eventId: string) => void;
  /** Drawn alone, outside the module shell: whether to draw the narrow layout.
   *  Inside the shell the panel's width decides. */
  compact?: boolean;
}

const TABLE_MIN_REM = { editor: 45, viewer: 37 } as const;

type RsvpViewEvent = RsvpEvent;

interface RsvpSection {
  event: RsvpViewEvent;
  rows: () => RsvpRow[];
  visible: () => RsvpRow[];
  hasNew: () => boolean;
}

const SAMPLE_EVENT: RsvpViewEvent = {
  id: "sample-event",
  name: "Ceremony",
  invited: 120,
  attending: 64,
  declined: 12,
  maybe: 4,
  responded: 80,
  noResponse: 40,
  guests: [],
  unresponded: [],
};

const sampleReply = (
  guestId: string,
  [firstName, lastName]: readonly [string, string],
  status: RsvpRowStatus,
  dietary: string,
): RsvpRow => ({
  guestId,
  firstName,
  lastName,
  familyName: lastName,
  familyCode: "SAMPLE",
  status,
  dietary,
  dietaryPresets: [],
  consentSource: status === "none" ? null : "guest",
  statusRecordedByHost: false,
  submittedBy: null,
  plusOneOf: null,
  plusOneOfName: null,
  responded: status !== "none",
  search: "",
  sortSurname: lastName,
  sortHousehold: lastName,
});

const SAMPLE_REPLIES: RsvpRow[] = [
  sampleReply("sample-1", ["Chiamaka", "Okonkwo"], "attending", "Vegetarian"),
  sampleReply("sample-2", ["Hamish", "MacLeod"], "declined", ""),
  sampleReply("sample-3", ["Elif", "Haddad"], "none", ""),
];

const STATUS_META = {
  attending: { label: "Attending", tone: "yes" },
  declined: { label: "Declined", tone: "no" },
  maybe: { label: "Maybe", tone: "maybe" },
  none: { label: "No reply", tone: "none" },
} satisfies Record<RsvpRowStatus, { label: string; tone: MarkTone }>;

const SORT_LABEL = {
  guest: "Guest",
  household: "Household",
  status: "Status",
} satisfies Record<RsvpSortKey, string>;

const SORT_ICON_CLASS = "size-3.5 shrink-0";

const countClass = (chosen: boolean) =>
  `font-ui-mono text-ui-xs ${chosen ? "text-gold-ink" : "text-text-muted"}`;

const PROVENANCE = {
  hostEntered: {
    name: "Host-entered",
    text: "Recorded by a host (phone/paper RSVP)",
    icon: UserRoundPen,
  },
  hostUpdated: {
    name: "Host-updated",
    text: "A host last set this status. The dietary requirements are still the ones the guest or their household gave.",
    icon: PencilLine,
  },
  household: {
    name: "Household-entered",
    text: "Given by the household that brought them, not by the plus-one. A host may have changed the status since; the dietary requirements are the household's.",
    icon: UsersRound,
  },
  musubi: {
    name: "linked musubi",
    text: "Sent from a signed-in linked musubi account",
    icon: Link2,
  },
} as const;

type Provenance = (typeof PROVENANCE)[keyof typeof PROVENANCE];

const sentence = (text: string) => (text.endsWith(".") ? text : `${text}.`);

function KeyButton(props: SafeProps<"button">) {
  return <Button variant="bar" size="icon" {...props} aria-label={KEY_LABEL} class="ml-auto" />;
}

const NEW_TEXT = "Changed by the guest since you last looked";

const ACCESS_LOST =
  "You can no longer see these replies. Reload the page to see your current access.";

const KEY_LABEL = "What the reply icons mean";

function provenanceIcon(p: Provenance) {
  const Icon = p.icon;
  return (
    <Tooltip text={p.text}>
      <span data-provenance class="text-text-muted inline-flex items-center whitespace-nowrap">
        <Icon aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
        <span class="sr-only">{p.name}</span>
      </span>
    </Tooltip>
  );
}

const REPLY_DOT = {
  yes: () => <StatusDot tone="yes" />,
  no: () => <StatusDot tone="no" />,
  maybe: () => <StatusDot tone="maybe" />,
  none: () => <StatusDot tone="none" />,
} satisfies Record<MarkTone, () => JSX.Element>;

const SORT_CHOICES = [
  {
    value: "status:ascending",
    label: "Replied first",
    sort: { key: "status", direction: "ascending" },
  },
  {
    value: "status:descending",
    label: "Not replied first",
    sort: { key: "status", direction: "descending" },
  },
  { value: "guest:ascending", label: "Guest A–Z", sort: { key: "guest", direction: "ascending" } },
  {
    value: "guest:descending",
    label: "Guest Z–A",
    sort: { key: "guest", direction: "descending" },
  },
  {
    value: "household:ascending",
    label: "Household A–Z",
    sort: { key: "household", direction: "ascending" },
  },
  {
    value: "household:descending",
    label: "Household Z–A",
    sort: { key: "household", direction: "descending" },
  },
] as const satisfies readonly { value: string; label: string; sort: RsvpSort }[];

const ROW_SCROLL_MARGIN =
  "[&_:is(button,input,select,textarea,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+var(--rsvp-head-h)+0.5rem)]";

const TABLE_STACK = "calc(var(--chrome-h) + var(--bar-h, 0px) + var(--rsvp-head-h))";
const BLOCK_STACK = "calc(var(--chrome-h) + var(--bar-h, 0px))";

const REPLY_GUESS = {
  table: { fixed: 39, perPart: 14 },
  blocks: { fixed: 18, perPart: 24 },
} as const;
const blockDietaryChars = (width: number) => Math.max(20, (width - 150) / 6.5);
const EDITOR_GUESS = 395;

interface ReplyItem {
  kind: "guest" | "editor";
  key: string;
  row: RsvpRow;
  from: RsvpRow;
  text: string;
}

function copyReply(row: RsvpRow): RsvpRow {
  return {
    ...row,
    dietaryPresets: [...row.dietaryPresets],
    submittedBy: row.submittedBy ? { ...row.submittedBy } : null,
  };
}

const FOCUS_TAKERS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

interface FocusClaim {
  signal: AbortSignal;
  end: () => void;
}

function claimFocus(): FocusClaim {
  const dropped = new AbortController();
  const listening = new AbortController();
  const drop = () => {
    dropped.abort();
    listening.abort();
  };
  for (const type of FOCUS_TAKERS) {
    window.addEventListener(type, drop, { capture: true, passive: true, signal: listening.signal });
  }
  return { signal: dropped.signal, end: () => listening.abort() };
}
const BLOCK_SCROLL_MARGIN =
  "[&_:is(button,input,select,textarea,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";
const BLOCK_FRAME = `border-border flex flex-col rounded-sm border ${BLOCK_SCROLL_MARGIN}`;

interface EditTarget {
  eventId: string;
  guestId: string;
  guestName: string;
  status: RsvpStatus;
  dietary: string;
  dietaryPresets: readonly string[];
  plusOne: boolean;
}

const STALE_PAGE_ERRORS = new Set([
  "dietary_attestation_outdated",
  "dietary_attestation_mismatch",
  "plus_one_dietary_unavailable",
  "plus_one_changed",
]);

function attestationFor(target: EditTarget) {
  return target.plusOne ? ORGANISER_PLUS_ONE_DIETARY_ATTESTATION : ORGANISER_DIETARY_ATTESTATION;
}

function ReplyKey() {
  const [open, setOpen] = createSignal(false);
  const focus = createPanelFocus(open);
  return (
    <Popover placement="bottom-end" gutter={4} open={open()} onOpenChange={setOpen}>
      <Popover.Trigger
        as={KeyButton}
        ref={focus.trigger}
        aria-label={KEY_LABEL}
        data-tip={KEY_LABEL}
      >
        <Info aria-hidden="true" strokeWidth={1.75} class="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={focus.panel}
          aria-label={KEY_LABEL}
          onInteractOutside={focus.onInteractOutside}
          class="border-border bg-surface-raised text-text menu-pop text-ui-sm z-50 w-72 rounded-md border p-3 shadow-(--elev-2) outline-none"
        >
          <ul class="font-body text-text-muted text-ui-sm leading-ui-snug flex flex-col gap-2.5">
            <li class="flex items-start gap-2">
              <span class="text-gold-ink text-ui-xs tracking-ui-wider flex w-8 shrink-0 justify-center pt-0.5 font-medium uppercase">
                New
              </span>
              <span>{NEW_TEXT}.</span>
            </li>
            <For each={Object.values(PROVENANCE)}>
              {(p) => (
                <li class="flex items-start gap-2">
                  <span class="flex w-8 shrink-0 justify-center pt-0.5">
                    <p.icon aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
                  </span>
                  <span>
                    <span class="text-text inline-block font-medium first-letter:uppercase">
                      {p.name}
                    </span>{" "}
                    — {sentence(p.text)}
                  </span>
                </li>
              )}
            </For>
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

/**
 * In-dashboard RSVP summary, one event at a time. A tab list picks the event,
 * and a search box and a reply filter act on that event; all three sit in the
 * module's view bar, which sticks under the top bar (`ViewBar.tsx`). The
 * event's panel holds its status tally and every guest invited to it — those
 * who replied, with status + dietary + a provenance badge (organiser-entered,
 * or household-entered for a plus-one, vs guest-submitted), and those who have
 * not, as "No reply" rows in the same list. A plus-one's row names the guest
 * who brought them. The Guest and Household heads sort the list. The table
 * scrolls with the page and its head row sticks under the view bar; on a panel
 * too narrow for its columns the rows stack instead, and the sort and reply
 * filter become selects.
 *
 * Editors get a "Record / Edit" button in each row to enter a phone/paper RSVP
 * on a guest's behalf — the API stamps such rows
 * `consent_source='organiser_attested'` and they VISIBLY OVERWRITE a prior
 * guest reply (platform-plan §3.3). A save that leaves the dietary fields as
 * they were sends the status only, and the API keeps the stored dietary answer
 * and whoever gave it. The attestation box opens unticked and appears only once
 * the dietary answer is edited; on a plus-one's reply it speaks of the
 * plus-one, with a line under it asking the organiser to share the privacy
 * page. Viewers see the same list, read-only.
 */
export default function RsvpView(props: RsvpViewProps) {
  const { authFetch } = useAuth();
  const cached = untrack(() => peekCachedRsvps(props.weddingId));
  const [state, setState] = createStore<{ events: RsvpViewEvent[] }>({
    events: cached ? structuredClone(cached.events) : [],
  });
  const [loading, setLoading] = createSignal(cached === null);
  const [error, setError] = createSignal<string | null>(null);

  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal<RsvpFilterKey>("all");
  const [sort, setSort] = createSignal<RsvpSort>(DEFAULT_RSVP_SORT);
  const [readsDone, setReadsDone] = createSignal(0);

  const [chosen, setChosen] = createSignal(untrack(() => props.event));
  createEffect(
    () => props.event,
    (event) => {
      setChosen(event);
    },
    { defer: true },
  );

  const [edit, setEdit] = createSignal<EditTarget | null>(null);
  const [formStatus, setFormStatus] = createSignal<RsvpStatus>("attending");
  const [formDietary, setFormDietary] = createSignal("");
  const [formPresets, setFormPresets] = createSignal<readonly string[]>([]);
  const [formConsent, setFormConsent] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [formError, setFormErrorText] = createSignal<string | null>(null);
  const [consentRefused, setConsentRefused] = createSignal(false);
  const setFormError = (text: string | null, consent = false) => {
    setFormErrorText(text);
    setConsentRefused(consent);
  };
  let saves = 0;

  const [returnTo, setReturnTo] = createSignal<string | null>(null);
  let replies:
    | {
        list: WindowList<ReplyItem>;
        items: Accessor<readonly ReplyItem[]>;
        box: () => HTMLElement | undefined;
        foot: () => number;
      }
    | undefined;
  let searchField: HTMLInputElement | undefined;

  const load = async (retried = false, forSave = false): Promise<RsvpChangeRows | null | false> => {
    let feed: RsvpChangeRows | null = null;
    const savesBefore = saves;
    let refused = false;
    try {
      invalidateRsvps(props.weddingId);
      const loaded = await ensureRsvpsLoaded(props.weddingId, async () => {
        const [res, rows] = await Promise.all([
          authFetch(apiUrl(weddingPath(props.weddingId, "/rsvps"))),
          fetchRsvpChangeRows(authFetch, props.weddingId),
        ]);
        if (res.status === 401) {
          redirectToLogin();
          throw new Error("unauthenticated");
        }
        refused = res.status === 403 || res.status === 404;
        if (!res.ok) throw new Error(`Failed to load (${res.status})`);
        const body = (await res.json()) as { events: RsvpViewEvent[] };
        feed = rows;
        return { events: body.events, withBadges: rows !== null };
      });
      const read = peekCachedRsvps(props.weddingId);
      if (!loaded && !retried && !gone && saves !== savesBefore) return await load(true, forSave);
      if (!loaded || !read) return false;
      setState((s) => {
        reconcile(structuredClone(read.events), "id")(s.events);
      });
      if (!forSave) setReadsDone((n) => n + 1);
      return feed;
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return false;
      }
      setState((s) => {
        s.events = [];
      });
      setError(refused ? ACCESS_LOST : "Could not load RSVPs. Is the API running?");
      return false;
    } finally {
      setLoading(false);
    }
  };

  const [newRows, setNewRows] = createSignal<{
    isNew: (guestId: string, eventId: string) => boolean;
  }>({ isNew: () => false });

  const viewBar = useViewBar();
  const layout = createCompact(
    () => (props.canEdit ? TABLE_MIN_REM.editor : TABLE_MIN_REM.viewer),
    () => props.compact ?? false,
  );
  const compact = layout.compact;

  const ready = holdUntilReady();

  let gone = false;
  onCleanup(() => {
    gone = true;
  });
  onSettled(() => {
    const drawn = hasTableRsvps(props.weddingId);
    if (drawn) {
      ready();
      afterPaint(() => {
        if (!gone) void checkBadges();
      });
      return;
    }
    readAndMark();
  });
  async function checkBadges() {
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/rsvp-changes/rows")));
      if (gone) return;
      if (res.status === 403 || res.status === 404) {
        refuseRsvps(props.weddingId);
        setState((s) => {
          s.events = [];
        });
        setError(ACCESS_LOST);
        return;
      }
      if (!res.ok) return;
      const body: unknown = await res.json().catch(() => null);
      if (!gone && isRsvpChangeRows(body) && body.markSeq > 0) readAndMark();
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
    }
  }
  function readAndMark() {
    const first = load();
    void first.finally(ready);
    void first.then(async (feed) => {
      if (!feed) return false;
      setNewRows({ isNew: newRowCheck(feed.rows) });
      if (feed.markSeq === 0) return false;
      const saved = await markRsvpChangesSeen(authFetch, props.weddingId, feed.markSeq);
      noteRsvpChangesSeen(props.weddingId, saved && feed.rows.length < UNSEEN_ROWS_CAP);
      return true;
    });
  }

  const hasEvents = () => state.events.length > 0;
  const hasGuests = () => state.events.some((event) => event.invited > 0);

  const sections = createMemo(
    mapArray(
      () => state.events,
      (event) => {
        const rows = createMemo(() => mergeRows(event));
        let sortedBy: RsvpSort | undefined;
        let readsSeen = -1;
        const sorted = createMemo<RsvpRow[]>((before) => {
          const by = sort();
          const reads = readsDone();
          const next = sortRows(rows(), by);
          const fresh = by !== sortedBy || reads !== readsSeen;
          sortedBy = by;
          readsSeen = reads;
          return fresh ? next : holdPlaces(next, before);
        });
        const visible = createMemo(() => filterRows(sorted(), query(), filter()));
        const hasNew = createMemo(() => {
          const { isNew } = newRows();
          return rows().some((row) => isNew(row.guestId, event.id));
        });
        return { event, rows, visible, hasNew };
      },
    ),
  );

  const selected = createMemo(() => {
    const all = sections();
    const id = chosen();
    return all.find((section) => section.event.id === id) ?? all[0];
  });

  const sampleSection = {
    event: SAMPLE_EVENT,
    rows: () => SAMPLE_REPLIES,
    visible: () => SAMPLE_REPLIES,
    hasNew: () => false,
  } satisfies RsvpSection;

  const counts = createMemo(() => statusCounts(selected()?.rows() ?? []));
  const shownCount = () => selected()?.visible().length ?? 0;
  const filtering = () => query().trim().length > 0 || filter() !== "all";

  const selectEvent = (eventId: string) => {
    setChosen(eventId);
    props.onEvent?.(eventId);
  };

  const openEditor = (
    eventId: string,
    guest: { guestId: string; firstName: string; lastName: string; plusOneOf: string | null },
    existing?: { status: RsvpStatus; dietary: string; dietaryPresets: readonly string[] },
  ) => {
    setFormError(null);
    setFormStatus(existing?.status ?? "attending");
    setFormDietary(existing?.dietary ?? "");
    setFormPresets(existing?.dietaryPresets ?? []);
    setFormConsent(false);
    setEdit({
      eventId,
      guestId: guest.guestId,
      guestName: `${guest.firstName} ${guest.lastName}`,
      status: existing?.status ?? "attending",
      dietary: existing?.dietary ?? "",
      dietaryPresets: existing?.dietaryPresets ?? [],
      plusOne: guest.plusOneOf !== null,
    });
  };

  const openRow = (eventId: string, row: RsvpRow) => {
    if (row.responded && row.status !== "none") {
      openEditor(eventId, row, {
        status: row.status,
        dietary: row.dietary,
        dietaryPresets: row.dietaryPresets,
      });
      return;
    }
    openEditor(eventId, row);
  };

  const dietaryEdited = (target: EditTarget): boolean => {
    if (formDietary().trim() !== target.dietary.trim()) return true;
    const stored = new Set(target.dietaryPresets);
    const now = new Set(formPresets());
    return stored.size !== now.size || [...now].some((key) => !stored.has(key));
  };

  const closeEditor = () => {
    setEdit(null);
    setSaving(false);
    setFormError(null);
  };

  const closeAndReturn = async (
    target: EditTarget,
    claim: FocusClaim,
    settle?: () => Promise<void>,
  ) => {
    const key = `${target.eventId}/${target.guestId}`;
    const position =
      selected()
        ?.visible()
        .findIndex((row) => row.guestId === target.guestId) ?? -1;
    setReturnTo(key);
    closeEditor();
    try {
      await settle?.();
      if (claim.signal.aborted || position < 0) return;
      await giveFocusTo(key, position, claim);
    } finally {
      claim.end();
      if (returnTo() === key) setReturnTo(null);
    }
  };

  async function giveFocusTo(key: string, position: number, claim: FocusClaim) {
    const list = replies;
    if (!list) {
      searchField?.focus({ preventScroll: true });
      return;
    }
    const items = list.items();
    let index = items.findIndex((item) => item.key === key);
    if (index < 0) {
      const guests = items.filter((item) => item.kind === "guest");
      const now = guests[Math.min(position, guests.length - 1)];
      if (!now) {
        searchField?.focus({ preventScroll: true });
        return;
      }
      index = items.indexOf(now);
    }
    const at = items[index]!.key;
    const button = (row: Element | null | undefined) =>
      row?.querySelector<HTMLElement>("[data-reply]") ?? null;
    const drawn = list.box()?.querySelector(`[data-row-key="${CSS.escape(at)}"]`);
    if (drawn) {
      const box = drawn.getBoundingClientRect();
      if (box.top >= list.foot() - 1 && box.bottom <= window.innerHeight + 1) {
        button(drawn)?.focus({ preventScroll: true });
        return;
      }
    }
    const shown = await list.list.reveal(index, 0, { settle: true, signal: claim.signal });
    if (!claim.signal.aborted) button(shown)?.focus({ preventScroll: true });
  }

  const cancelEditor = () => {
    const target = edit();
    if (target) void closeAndReturn(target, claimFocus());
  };

  const isEditing = (eventId: string, guestId: string) => {
    const e = edit();
    return e !== null && e.eventId === eventId && e.guestId === guestId;
  };

  createEffect(
    () => {
      const target = edit();
      if (!target) return false;
      const rows = sections()
        .find((section) => section.event.id === target.eventId)
        ?.visible();
      return !rows?.some((row) => row.guestId === target.guestId);
    },
    (hidden) => {
      if (hidden) closeEditor();
    },
  );

  const [announcement, setAnnouncement] = createSignal("");
  createEffect(
    () => (filtering() ? showing() : ""),
    (message) => {
      const timer = setTimeout(() => setAnnouncement(message), 450);
      return () => clearTimeout(timer);
    },
  );

  function showing() {
    return `Showing ${shownCount()} of ${counts().all} guests for ${selected()?.event.name ?? ""}.`;
  }

  const idPrefix = `rsvp-${createUniqueId()}`;
  const panelId = `${idPrefix}-panel`;
  const tabId = (eventId: string) => `${idPrefix}-tab-${eventId}`;

  let results: HTMLDivElement | undefined;
  createEffect(
    () => [query(), filter(), sort(), selected()?.event.id],
    () => {
      const box = replies?.box();
      if (replies && box?.isConnected) {
        const move = scrollDelta(box.getBoundingClientRect().top + box.clientTop, replies.foot());
        if (move !== 0) replies.list.reveal(0);
        return;
      }
      if (results?.isConnected) scrollToResults(results, chromeFoot(results));
    },
    { defer: true },
  );

  const ariaSort = (key: RsvpSortKey) => {
    const current = sort();
    return current.key === key ? current.direction : undefined;
  };

  const sortButton = (key: RsvpSortKey) => (
    <button
      type="button"
      data-skeleton="text"
      onClick={() => setSort(nextSort(sort(), key))}
      class="hover:text-text transition-ui-colors -mx-1 inline-flex items-center gap-1.5 rounded-sm px-1 uppercase duration-(--dur-fast) ease-(--ease-out)"
    >
      {SORT_LABEL[key]}
      <Show
        when={ariaSort(key)}
        fallback={
          <ChevronsUpDown
            aria-hidden="true"
            strokeWidth={1.75}
            class={`${SORT_ICON_CLASS} opacity-50`}
          />
        }
      >
        {(direction) => (
          <Show
            when={direction() === "ascending"}
            fallback={<ArrowDown aria-hidden="true" strokeWidth={1.75} class={SORT_ICON_CLASS} />}
          >
            <ArrowUp aria-hidden="true" strokeWidth={1.75} class={SORT_ICON_CLASS} />
          </Show>
        )}
      </Show>
    </button>
  );

  const save = async () => {
    const target = edit();
    if (!target) return;
    const dietary = formDietary().trim();
    const dietaryPresets = formPresets();
    const edited = dietaryEdited(target);
    const hasDietaryData = dietary.length > 0 || dietaryPresets.length > 0;
    if (edited && hasDietaryData && !formConsent()) {
      haptic("reject");
      setFormError(
        `Confirm ${target.plusOne ? "the plus-one" : "the guest"} consented before storing dietary requirements.`,
        true,
      );
      return;
    }
    setSaving(true);
    setFormError(null);
    const claim = claimFocus();
    try {
      const res = await authFetch(
        apiUrl(
          weddingPath(
            props.weddingId,
            `/guests/${encodeURIComponent(target.guestId)}/rsvps/${encodeURIComponent(target.eventId)}`,
          ),
        ),
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            edited
              ? {
                  status: formStatus(),
                  dietary,
                  dietaryPresets,
                  dietaryConsent: hasDietaryData ? formConsent() : false,
                  dietaryAttestation: hasDietaryData ? attestationFor(target).version : "",
                  dietaryAttestedName: target.plusOne && hasDietaryData ? target.guestName : "",
                }
              : { status: formStatus() },
          ),
        },
      );
      if (res.status === 401) {
        claim.end();
        return redirectToLogin();
      }
      if (res.status === 403) {
        claim.end();
        haptic("reject");
        setFormError("You don't have permission to record RSVPs.");
        setSaving(false);
        return;
      }
      if (!res.ok) {
        claim.end();
        haptic("reject");
        const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
        setFormError(
          typeof body?.error === "string" && STALE_PAGE_ERRORS.has(body.error)
            ? "This page is out of date. Reload it and try again."
            : "Could not save this RSVP. Please try again.",
        );
        setSaving(false);
        return;
      }
      haptic("commit");
      saves += 1;
      await closeAndReturn(target, claim, async () => {
        const body = (await res.json().catch(() => null)) as { rsvp?: unknown } | null;
        const at = state.events.findIndex((event) => event.id === target.eventId);
        const event = at >= 0 ? state.events[at] : undefined;
        const next = event && isSavedReply(body?.rsvp) ? applySavedReply(event, body.rsvp) : null;
        if (next) {
          setState((s) => {
            reconcile(next, "guestId")(s.events[at]!);
          });
          flush();
          const kept = peekCachedRsvps(props.weddingId);
          if (kept) {
            const saved = structuredClone(snapshot(state.events[at]!));
            setCachedRsvpEvents(
              props.weddingId,
              kept.events.map((cachedEvent) => (cachedEvent.id === saved.id ? saved : cachedEvent)),
            );
          }
        } else await load(false, true);
      });
    } catch (err) {
      claim.end();
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setFormError("Could not save this RSVP. Please try again.");
      setSaving(false);
    }
  };

  const eventItems = createMemo(() =>
    sections().map((section) => ({
      value: section.event.id,
      label: section.event.name,
      get name() {
        const shown = section.visible().length;
        return `${section.event.name}, ${shown} ${
          filtering() ? "matching" : shown === 1 ? "guest" : "guests"
        }${section.hasNew() ? ", changed since you last looked" : ""}`;
      },
      after: (isChosen: boolean) => (
        <>
          <span data-count class={countClass(isChosen)}>
            {section.visible().length}
          </span>
          <Show when={section.hasNew()}>
            <span class="text-ui-xs tracking-ui-wider text-gold-ink font-medium uppercase">
              New
            </span>
          </Show>
        </>
      ),
    })),
  );

  const eventStrip = () => (
    <>
      <span data-bar-divider aria-hidden="true" class="bg-border h-5 w-px shrink-0" />
      <SegmentedTabs
        items={eventItems()}
        value={selected()?.event.id ?? ""}
        onChange={selectEvent}
        label="Events"
        semantics="tabs"
        tabId={tabId}
        panelId={() => panelId}
        scroll
        class="mr-auto max-w-full min-w-0"
      />
    </>
  );

  const replyItems = RSVP_FILTERS.map((reply) => {
    const tone = reply.key === "all" ? undefined : STATUS_META[reply.key].tone;
    return {
      value: reply.key,
      label: reply.label,
      icon: tone ? REPLY_DOT[tone] : undefined,
      get name() {
        const n = counts()[reply.key];
        return `${reply.label}, ${n} ${n === 1 ? "guest" : "guests"}`;
      },
      get iconOnly() {
        return compact() && reply.key !== "all";
      },
      after: (isChosen: boolean) => (
        <span data-count class={countClass(isChosen)}>
          {counts()[reply.key]}
        </span>
      ),
    };
  });

  const replyFilter = (section: () => RsvpSection) => (
    <SegmentedTabs
      items={replyItems}
      value={filter()}
      onChange={setFilter}
      label={`Filter ${section().event.name} by reply`}
      semantics="radio"
      tipAttribute="data-tip"
      scroll
      class="max-w-full min-w-0"
    />
  );

  const searchBox = (section: () => RsvpSection) => (
    <Field
      label={`Search ${section().event.name} guests`}
      labelHidden
      class={compact() ? "min-w-0 flex-1" : "w-72 shrink-0"}
    >
      {(field) => (
        <FilterSearch
          {...field}
          ref={(el: HTMLInputElement) => (searchField = el)}
          type="search"
          aria-controls={panelId}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder={compact() ? "Search guests…" : `Search ${section().event.name} guests…`}
        />
      )}
    </Field>
  );

  const download = () => (
    <Show when={props.canManage && hasGuests()}>
      <CsvExportButton
        weddingId={props.weddingId}
        weddingSlug={props.weddingSlug}
        kind="rsvps"
        compact={compact()}
        class="shrink-0"
      />
    </Show>
  );

  const controls = (section: () => RsvpSection) => (
    <Show
      when={compact()}
      fallback={
        <>
          {searchBox(section)}
          {replyFilter(section)}
          <ReplyKey />
        </>
      }
    >
      <div class="flex w-full min-w-0 flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2">
          {searchBox(section)}
          <FilterSelect
            class="max-w-34 min-w-0"
            aria-label="Sort guests"
            value={`${sort().key}:${sort().direction}`}
            onChange={(e) => {
              const choice = SORT_CHOICES.find((c) => c.value === e.currentTarget.value);
              if (choice) setSort(choice.sort);
            }}
          >
            <For each={SORT_CHOICES}>
              {(choice) => <option value={choice.value}>{choice.label}</option>}
            </For>
          </FilterSelect>
          <ReplyKey />
          {download()}
        </div>
        {replyFilter(section)}
      </div>
    </Show>
  );

  const nameLine = (row: RsvpRow) => (
    <span data-name class="text-text block truncate">
      {row.firstName} {row.lastName}
    </span>
  );

  const metaLine = (row: RsvpRow, eventId: string) => {
    const isNew = () => newRows().isNew(row.guestId, eventId);
    const provenance =
      row.consentSource === "organiser_attested"
        ? PROVENANCE.hostEntered
        : row.statusRecordedByHost
          ? PROVENANCE.hostUpdated
          : row.consentSource === "inviter_attested"
            ? PROVENANCE.household
            : null;
    const household = row.consentSource === "inviter_attested" && row.statusRecordedByHost;
    return (
      <Show when={isNew() || row.plusOneOf !== null || provenance || household || row.submittedBy}>
        <span
          data-meta
          class="font-body text-text-muted text-ui-xs mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap"
        >
          <Show when={isNew()}>
            <Tooltip text={NEW_TEXT}>
              <span class="text-gold-ink tracking-ui-wider font-medium uppercase">New</span>
            </Tooltip>
          </Show>
          <Show when={row.plusOneOf !== null}>
            <span class="text-gold-ink min-w-0 truncate">
              <span aria-hidden="true">{plusOneShort(row)}</span>
              <span class="sr-only">{plusOneMarker(row)}</span>
            </span>
          </Show>
          <Show when={provenance}>{(p) => provenanceIcon(p())}</Show>
          <Show when={household}>{provenanceIcon(PROVENANCE.household)}</Show>
          <Show when={row.submittedBy}>
            {(by) => (
              <span class="flex min-w-0 items-center gap-1">
                <span class="truncate">Answered by {by().firstName}</span>
                <Show when={by().viaLink}>{provenanceIcon(PROVENANCE.musubi)}</Show>
              </span>
            )}
          </Show>
        </span>
      </Show>
    );
  };

  const statusMark = (row: RsvpRow, stacked = false) => (
    <StatusMark
      tone={STATUS_META[row.status].tone}
      label={STATUS_META[row.status].label}
      status={row.status}
      stacked={stacked}
    />
  );

  const dietaryCell = (row: RsvpRow) => (
    <Show
      when={formatDietaryCell(row.dietaryPresets, row.dietary)}
      fallback={<span class="text-text-muted">--</span>}
    >
      {(cell) => cell()}
    </Show>
  );

  const replyButton = (eventId: string, row: RsvpRow) => (
    <Button
      variant="quiet"
      size="sm"
      type="button"
      data-reply
      aria-label={`${row.responded ? "Edit" : "Record"} reply for ${row.firstName} ${row.lastName}`}
      onClick={() => openRow(eventId, row)}
    >
      {row.responded ? "Edit" : "Record"}
    </Button>
  );

  const HEAD_TOP = "top-[calc(var(--chrome-h)+var(--bar-h,0px))] h-(--rsvp-head-h)";

  return (
    <div class="flex flex-col gap-8">
      <h2 class="sr-only">RSVPs</h2>

      <Show
        when={!loading()}
        fallback={
          <>
            <ViewBar slot="end">
              <span data-bar-divider aria-hidden="true" class="bg-border h-5 w-px shrink-0" />
              <Skeleton standsFor="pill" class="mr-auto h-7 w-56 max-w-full min-w-0" />
            </ViewBar>
            <ViewBar slot="row2">
              <Show when={compact()} fallback={<Skeleton standsFor="field" class="h-7 w-full" />}>
                <div class="flex w-full min-w-0 flex-col gap-2">
                  <Skeleton standsFor="field" class="h-7 w-full" />
                  <Skeleton standsFor="pill" class="h-7 w-full" />
                </div>
              </Show>
            </ViewBar>
          </>
        }
      >
        <Show when={!error() && hasEvents() && selected()}>
          {(section) => (
            <>
              <ViewBar slot="end">
                {eventStrip()}
                <Show when={!compact()}>{download()}</Show>
              </ViewBar>
              <ViewBar slot="row2">{controls(section)}</ViewBar>
            </>
          )}
        </Show>
      </Show>

      <div class="flex flex-col gap-8 empty:hidden" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading()}>
          <Show
            when={compact()}
            fallback={<SkeletonOutline>{hollowReplies(false)}</SkeletonOutline>}
          >
            <SkeletonOutline>{hollowReplies(true)}</SkeletonOutline>
          </Show>
        </Show>

        <Show when={error()}>
          <Notice tone="danger">{error()}</Notice>
        </Show>

        <Show when={!loading() && !error() && !hasEvents()}>
          <EmptyState
            title="No events yet"
            description="Add your events and invite guests — their replies will appear here."
          />
        </Show>

        <Show when={!loading() && !error() && hasEvents() && layout.known()}>
          <Show when={selected()}>
            {(section) => (
              <div
                role="tabpanel"
                id={panelId}
                aria-labelledby={tabId(selected()?.event.id ?? "")}
                class="flex flex-col gap-4"
              >
                {tallies(section().event)}

                <Show when={filtering()}>
                  <p class="font-body text-text-muted text-ui-sm">{showing()}</p>
                </Show>
                {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
                <p role="status" class="sr-only">
                  {announcement()}
                </p>

                <div ref={results}>
                  <Show
                    when={section().rows().length > 0}
                    fallback={
                      <p class="font-body text-text-muted text-ui-sm italic">
                        No guests to show for this event.
                      </p>
                    }
                  >
                    <Show
                      when={section().visible().length > 0}
                      fallback={
                        <p class="font-body text-text-muted text-ui-sm italic">
                          No guests match this filter.
                        </p>
                      }
                    >
                      <Show
                        when={compact()}
                        fallback={<WindowedReplies section={section} layout="table" />}
                      >
                        <WindowedReplies section={section} layout="blocks" />
                      </Show>
                    </Show>
                  </Show>
                </div>
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );

  function tallies(event: RsvpViewEvent) {
    return (
      <dl class="font-body text-text-muted text-ui-sm flex flex-wrap gap-x-4 gap-y-1">
        <div class="flex items-center gap-1.5">
          <dt class="text-gold-ink tracking-ui-wider uppercase">Attending</dt>
          <dd class="text-text font-ui-mono">{event.attending}</dd>
        </div>
        <div class="flex items-center gap-1.5">
          <dt class="tracking-ui-wider uppercase">Declined</dt>
          <dd class="text-text font-ui-mono">{event.declined}</dd>
        </div>
        <div class="flex items-center gap-1.5">
          <dt class="tracking-ui-wider uppercase">Maybe</dt>
          <dd class="text-text font-ui-mono">{event.maybe}</dd>
        </div>
        <div class="flex items-center gap-1.5">
          <dt class="tracking-ui-wider uppercase">No reply</dt>
          <dd class="text-text font-ui-mono">{event.noResponse}</dd>
        </div>
        <div class="flex items-center gap-1.5">
          <dt class="tracking-ui-wider uppercase">Invited</dt>
          <dd class="text-text font-ui-mono">{event.invited}</dd>
        </div>
      </dl>
    );
  }

  function hollowReplies(stacked: boolean) {
    return (
      <div class="flex flex-col gap-4">
        {tallies(SAMPLE_EVENT)}
        <div>{stacked ? renderBlocks(() => sampleSection) : renderTable(() => sampleSection)}</div>
      </div>
    );
  }

  function WindowedReplies(p: { section: () => RsvpSection; layout: "table" | "blocks" }) {
    const table = p.layout === "table";
    const panel = untrack(() => viewBar?.panelWidth()) ?? window.innerWidth;
    const dietaryChars = blockDietaryChars(panel);
    let kept = new Map<string, ReplyItem>();
    const items = createMemo((): readonly ReplyItem[] => {
      const eventId = p.section().event.id;
      const target = edit();
      const next = new Map<string, ReplyItem>();
      const out: ReplyItem[] = [];
      for (const row of p.section().visible()) {
        const key = `${eventId}/${row.guestId}`;
        const was = kept.get(key);
        let item: ReplyItem;
        if (was?.from === row) item = was;
        else {
          const copy = copyReply(row);
          const text = JSON.stringify(copy);
          if (was?.text === text) {
            was.from = row;
            item = was;
          } else item = { kind: "guest", key, row: copy, from: row, text };
        }
        next.set(key, item);
        out.push(item);
        if (table && target?.eventId === eventId && target.guestId === row.guestId) {
          const editorKey = `${key}/editor`;
          const editor = kept.get(editorKey) ?? { ...item, kind: "editor", key: editorKey };
          next.set(editorKey, editor);
          out.push(editor);
        }
      }
      kept = next;
      return out;
    });
    const guests = () => p.section().visible().length;
    const editorAt = () => items().findIndex((item) => item.kind === "editor");

    const list = createWindowList<ReplyItem>({
      items,
      key: (item) => item.key,
      parts: (item) =>
        item.kind === "editor" ? 0 : replyParts(item.row, table ? null : dietaryChars),
      layout: () => p.layout,
      guess: (name) => (name === "blocks" ? REPLY_GUESS.blocks : REPLY_GUESS.table),
      guessItem: (item) => (item.kind === "editor" ? EDITOR_GUESS : undefined),
      pins: () => {
        const keys: string[] = [];
        const target = edit();
        if (target && target.eventId === p.section().event.id) {
          const key = `${target.eventId}/${target.guestId}`;
          keys.push(key);
          if (table) keys.push(`${key}/editor`);
        }
        const back = returnTo();
        if (back) keys.push(back);
        return keys;
      },
      stack: table ? TABLE_STACK : BLOCK_STACK,
      fitFrom: 12,
    });
    const spacing = flowSpacing(list, (item) => item.key);

    let boxEl: HTMLElement | undefined;
    const foot = list.foot;
    const handle = { list, items, box: () => boxEl, foot };
    replies = handle;
    onCleanup(() => {
      if (replies === handle) replies = undefined;
    });

    let criteria = "";
    let hold: { key: string; top: number } | null = null;
    const holdPlace = (before: readonly ReplyItem[] | undefined) => {
      const now = `${query()}\n${filter()}\n${JSON.stringify(sort())}\n${p.section().event.id}`;
      const moving = now !== criteria;
      criteria = now;
      if (hold || moving || !before || !boxEl?.isConnected) return;
      const line = foot();
      if (boxEl.getBoundingClientRect().top >= line) return;
      for (const child of boxEl.children) {
        const key = child.getAttribute("data-row-key");
        if (key === null || key.endsWith("/editor")) continue;
        const { top, bottom } = child.getBoundingClientRect();
        if (bottom > line + 0.5) {
          hold = { key, top };
          return;
        }
      }
    };
    createEffect(
      (before: readonly ReplyItem[] | undefined) => {
        const now = items();
        untrack(() => holdPlace(before));
        return now;
      },
      () => {
        const held = hold;
        hold = null;
        if (!held || !boxEl) return;
        const el = boxEl.querySelector(`[data-row-key="${CSS.escape(held.key)}"]`);
        if (!el) return;
        const moved = el.getBoundingClientRect().top - held.top;
        if (Math.abs(moved) > 0.5) list.scrollBy(moved);
      },
    );

    if (table) {
      createEffect(
        () => String(items().length + 1),
        (count) => {
          boxEl?.closest("table")?.setAttribute("aria-rowcount", count);
        },
      );
      onCleanup(() => boxEl?.closest("table")?.removeAttribute("aria-rowcount"));
    }

    const toGuest = (index: number) => {
      const editor = editorAt();
      return editor >= 0 && index >= editor ? index - 1 : index;
    };
    const line = <RangeLine range={list.range} noun="guests" toRow={toGuest} count={guests} />;

    const ref = (el: HTMLElement) => {
      boxEl = el;
      list.box(el);
    };
    const at = (item: ReplyItem) => ({
      key: item.key,
      index: () => list.place(item)?.index,
      ref: list.row(item),
    });

    if (table) {
      const cols = props.canEdit ? 5 : 4;
      const spacer = (px: Accessor<number>) => (
        <tr data-spacer aria-hidden="true" class="print:hidden">
          <td
            colspan={cols}
            aria-hidden="true"
            class="border-0 p-0"
            style={{ height: `${px()}px` }}
          />
        </tr>
      );
      return (
        <>
          {line}
          {renderTable(p.section, () => (
            <tbody ref={ref} class="[overflow-anchor:none]">
              <For each={list.rows()}>
                {(item) => (
                  <>
                    <Show when={spacing.before(item)}>{(px) => spacer(px)}</Show>
                    {item.kind === "editor"
                      ? renderEditorRow(at(item))
                      : guestRow(p.section().event.id, item.row, at(item))}
                  </>
                )}
              </For>
              <Show when={spacing.after()}>{(px) => spacer(px)}</Show>
            </tbody>
          ))}
        </>
      );
    }
    const spacer = (px: Accessor<number>) => (
      <li data-spacer aria-hidden="true" class="print:hidden" style={{ height: `${px()}px` }} />
    );
    return (
      <>
        {line}
        <ul
          ref={ref}
          // oxlint-disable-next-line jsx-a11y/no-redundant-roles
          role="list"
          aria-label={`Replies for ${p.section().event.name}`}
          class={`${BLOCK_FRAME} [overflow-anchor:none]`}
        >
          <For each={list.rows()}>
            {(item) => (
              <>
                <Show when={spacing.before(item)}>{(px) => spacer(px)}</Show>
                {guestBlock(p.section().event.id, item.row, { ...at(item), setSize: guests })}
              </>
            )}
          </For>
          <Show when={spacing.after()}>{(px) => spacer(px)}</Show>
        </ul>
      </>
    );
  }

  function replyParts(row: RsvpRow, dietaryChars: number | null): number {
    const meta =
      row.plusOneOf !== null ||
      row.consentSource === "organiser_attested" ||
      row.consentSource === "inviter_attested" ||
      row.statusRecordedByHost ||
      row.submittedBy !== null;
    if (dietaryChars === null) return 1 + (meta ? 1 : 0);
    const dietary = formatDietaryCell(row.dietaryPresets, row.dietary);
    return 2 + (meta ? 1 : 0) + Math.ceil(dietary.length / dietaryChars);
  }

  interface RowAt {
    key: string;
    index: () => number | undefined;
    ref: (el: HTMLElement) => void;
  }

  function renderTable(section: () => RsvpSection, body?: () => JSX.Element) {
    return (
      <Table
        scroll="page"
        class={`[&>table]:table-fixed ${body ? "[overflow-anchor:none]" : ""} ${ROW_SCROLL_MARGIN}`}
      >
        <caption class="sr-only">RSVPs for {section().event.name}</caption>
        <colgroup>
          <col class="w-48" />
          <col class="w-36" />
          <col class="w-36" />
          <col />
          <Show when={props.canEdit}>
            <col class="w-32" />
          </Show>
        </colgroup>
        <thead>
          <tr aria-rowindex={body ? 1 : undefined}>
            <Th aria-sort={ariaSort("guest")} pin="top" class={HEAD_TOP}>
              {sortButton("guest")}
            </Th>
            <Th aria-sort={ariaSort("household")} pin="top" class={HEAD_TOP}>
              {sortButton("household")}
            </Th>
            <Th aria-sort={ariaSort("status")} pin="top" class={HEAD_TOP}>
              {sortButton("status")}
            </Th>
            <Th pin="top" class={HEAD_TOP}>
              Dietary
            </Th>
            <Show when={props.canEdit}>
              <Th align="end" pin="top" class={HEAD_TOP}>
                <span class="sr-only">Actions</span>
              </Th>
            </Show>
          </tr>
        </thead>
        {body ? (
          body()
        ) : (
          <tbody>
            <For each={section().visible()}>{(row) => guestRow(section().event.id, row)}</For>
          </tbody>
        )}
      </Table>
    );
  }

  function guestRow(eventId: string, row: RsvpRow, at?: RowAt) {
    return (
      <tr
        ref={at?.ref}
        data-index={at?.index()}
        data-row-key={at?.key}
        aria-rowindex={at ? (at.index() ?? 0) + 2 : undefined}
        class="hover:[&>td]:bg-surface"
      >
        <Td valign="middle">
          {nameLine(row)}
          {metaLine(row, eventId)}
        </Td>
        <Td tone="muted" valign="middle">
          <span class="block truncate">{row.familyName}</span>
        </Td>
        <Td valign="middle">{statusMark(row)}</Td>
        <Td tone="muted" valign="middle" class="wrap-break-word">
          {dietaryCell(row)}
        </Td>
        <Show when={props.canEdit}>
          <Td align="end" valign="middle">
            {replyButton(eventId, row)}
          </Td>
        </Show>
      </tr>
    );
  }

  function renderBlocks(section: () => RsvpSection) {
    return (
      <ul aria-label={`Replies for ${section().event.name}`} class={BLOCK_FRAME}>
        <For each={section().visible()}>{(row) => guestBlock(section().event.id, row)}</For>
      </ul>
    );
  }

  function guestBlock(eventId: string, row: RsvpRow, at?: RowAt & { setSize: () => number }) {
    return (
      <li
        ref={at?.ref}
        data-index={at?.index()}
        data-row-key={at?.key}
        aria-setsize={at?.setSize()}
        aria-posinset={at ? (at.index() ?? 0) + 1 : undefined}
        class="border-border/40 flex flex-col gap-2 border-b px-3 py-3 last:border-b-0"
      >
        <div class="flex items-start gap-3">
          <div class="flex w-17 shrink-0 justify-center pt-0.5">{statusMark(row, true)}</div>
          <div class="font-body text-ui-base min-w-0 flex-1">
            {nameLine(row)}
            <span class="font-body text-text-muted text-ui-xs mt-0.5 block truncate">
              {row.familyName}
            </span>
            {metaLine(row, eventId)}
            <Show when={formatDietaryCell(row.dietaryPresets, row.dietary)}>
              {(cell) => (
                <span class="font-body text-text-muted text-ui-sm mt-1 flex items-start gap-1.5">
                  <Utensils
                    aria-hidden="true"
                    strokeWidth={1.75}
                    class="mt-0.5 size-3.5 shrink-0"
                  />
                  <span class="sr-only">Dietary: </span>
                  <span class="min-w-0 wrap-break-word">{cell()}</span>
                </span>
              )}
            </Show>
          </div>
          <Show when={props.canEdit}>
            <div class="-my-1 shrink-0">{replyButton(eventId, row)}</div>
          </Show>
        </div>
        <Show when={props.canEdit && isEditing(eventId, row.guestId)}>{renderEditorBlock()}</Show>
      </li>
    );
  }

  function renderEditorForm(guest: { firstName: string; lastName: string }, target: EditTarget) {
    const storedDietary = formatDietaryCell(target.dietaryPresets, target.dietary);
    const keepsId = createUniqueId();
    const errorId = createUniqueId();
    const keeps = () => storedDietary !== "" && !dietaryEdited(target);
    return (
      <form
        class="border-gold/30 bg-surface/60 flex flex-col gap-3 rounded-sm border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p class="font-body text-text text-ui-sm">
          Recording for{" "}
          <span class="text-gold-ink">
            {guest.firstName} {guest.lastName}
          </span>
        </p>

        <Field label="Status">
          {(field) => (
            <Select
              size="form"
              {...field}
              value={formStatus()}
              onChange={(e) => setFormStatus(e.currentTarget.value as RsvpStatus)}
              disabled={saving()}
            >
              <option value="attending">Attending</option>
              <option value="declined">Declined</option>
              <option value="maybe">Maybe</option>
            </Select>
          )}
        </Field>

        <Fieldset legend="Dietary requirements (optional)" class="min-w-0">
          <div class="flex flex-col gap-3">
            <div>
              <Show
                when={compact()}
                fallback={
                  <DietaryPresets
                    value={formPresets()}
                    onChange={setFormPresets}
                    disabled={saving()}
                    label={`Dietary requirements for ${guest.firstName} ${guest.lastName}`}
                  />
                }
              >
                <DietaryPresetsInline
                  value={formPresets()}
                  onChange={setFormPresets}
                  disabled={saving()}
                  label={`Dietary requirements for ${guest.firstName} ${guest.lastName}`}
                />
              </Show>
            </div>

            <Field label="Anything else">
              {(field) => (
                <Textarea
                  {...field}
                  rows={2}
                  maxlength={500}
                  value={formDietary()}
                  onInput={(e) => setFormDietary(e.currentTarget.value)}
                  disabled={saving()}
                />
              )}
            </Field>
          </div>
        </Fieldset>

        <Show when={keeps()}>
          <p id={keepsId} class="font-body text-text-muted text-ui-sm">
            Saving without changing these keeps the dietary requirements already given:{" "}
            {storedDietary}.
          </p>
        </Show>

        <Show
          when={
            dietaryEdited(target) && (formDietary().trim().length > 0 || formPresets().length > 0)
          }
        >
          <Checkbox
            box="native"
            size="sm"
            checked={formConsent()}
            onChange={setFormConsent}
            disabled={saving()}
            aria-describedby={consentRefused() ? errorId : undefined}
            aria-invalid={consentRefused() ? "true" : undefined}
            label={attestationFor(target).text}
            note={
              <Show when={target.plusOne}>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                  Share our privacy notice with them:{" "}
                  <a
                    href={`${CIRE_MARKETING_URL}/privacy/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    class={proseLinkClass()}
                  >
                    cireweddings.com/privacy<span class="sr-only"> (opens in a new tab)</span>
                  </a>
                </p>
              </Show>
            }
          />
        </Show>

        <Show when={formError()}>
          <Notice id={errorId} size="inline" tone="danger" alert>
            {formError()}
          </Notice>
        </Show>

        <div class="flex items-center gap-2">
          <Button
            variant="primary"
            type="submit"
            disabled={saving()}
            aria-describedby={keeps() ? keepsId : undefined}
          >
            {saving() ? "Saving…" : "Save reply"}
          </Button>
          <Button variant="quiet" type="button" onClick={cancelEditor} disabled={saving()}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  function renderEditorRow(at: RowAt) {
    const target = edit();
    if (!target) return null;
    const [firstName, ...rest] = target.guestName.split(" ");
    return (
      <tr
        ref={at.ref}
        data-index={at.index()}
        data-row-key={at.key}
        aria-rowindex={(at.index() ?? 0) + 2}
      >
        <td colspan={props.canEdit ? 5 : 4} class="border-border border-b px-4 py-3">
          {renderEditorForm({ firstName: firstName ?? "", lastName: rest.join(" ") }, target)}
        </td>
      </tr>
    );
  }

  function renderEditorBlock() {
    const target = edit();
    if (!target) return null;
    const [firstName, ...rest] = target.guestName.split(" ");
    return (
      <div class="pt-2">
        {renderEditorForm({ firstName: firstName ?? "", lastName: rest.join(" ") }, target)}
      </div>
    );
  }
}
