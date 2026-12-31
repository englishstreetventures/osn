import { formatDietaryCell } from "@cire/dietary";
import Button from "@cire/ui/button";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import { Table, Td, Th } from "@shared/ui/ui/table";
import { Tooltip } from "@shared/ui/ui/tooltip";
import { type JSX, Portal } from "@solidjs/web";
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
import { claimFocus, type FocusClaim } from "../lib/focus-claim";
import {
  goneWords,
  guestName,
  lostWords,
  NOT_ALLOWED,
  type RemovalKind,
  unheardWords,
} from "../lib/record-reply";
import { createReplyEditor, type Landed, type ReplyEditor } from "../lib/reply-editor";
import { isNarrowFrame, rootScale, scaledGuess } from "../lib/root-font";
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
  sortRows,
  statusCounts,
} from "../lib/rsvp-filter";
import { applySavedReply } from "../lib/rsvp-save";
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
import { createWindowList, type ListPlace, type WindowList } from "../lib/window-list";
import { flowSpacing, RangeLine } from "../lib/windowed-rows";
import {
  Bench,
  BENCH_SIDE_REM,
  createSplit,
  type Crossing,
  fieldInHand,
  focusPickHeading,
  PickedHere,
} from "./Bench";
import ConfirmRemoval from "./ConfirmRemoval";
import { CsvExportButton } from "./CsvExportButton";
import EventStrip from "./EventStrip";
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
import RecordReplyForm from "./RecordReplyForm";
import { RsvpGlance, RsvpGlanceLine } from "./RsvpGlance";
import { type MarkTone, StatusDot, StatusMark } from "./StatusMark";
import { createCompact, createPane, holdUntilReady, useViewBar, ViewBar } from "./ViewBar";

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

const TABLE_MIN_REM = { editor: 42, viewer: 35.5 } as const;
const ONE_LINE_BAR_REM = { editor: 45, viewer: 37 } as const;

const REPLY_WORDS_REM = 58.5;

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
    name: "linked Musubi",
    text: "Sent from a signed-in linked Musubi account",
    icon: Link2,
  },
} as const;

type Provenance = (typeof PROVENANCE)[keyof typeof PROVENANCE];

const sentence = (text: string) => (text.endsWith(".") ? text : `${text}.`);

function KeyButton(props: SafeProps<"button">) {
  return (
    <Button
      variant="bar"
      size="icon"
      {...props}
      aria-label={KEY_LABEL}
      class="ml-auto size-(--strip-h)"
    />
  );
}

const NEW_TEXT = "Changed by the guest since you last looked";

const ACCESS_LOST =
  "You can no longer see these replies. Reload the page to see your current access.";

const KEY_LABEL = "What the reply icons mean";

const NO_DIETARY = "A host last set this status";

function provenanceIcon(p: Provenance, text: string = p.text) {
  const Icon = p.icon;
  return (
    <Tooltip text={text}>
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
  table: { fixed: 31, perPart: 21.6 },
  blocks: { fixed: 18, perPart: 24 },
  narrowBlocks: { fixed: 67, perPart: 24 },
} as const;
const besideColumn = (panel: number, scale: number) =>
  panel < 56 * 16 * scale ? panel * 0.44 : panel - BENCH_SIDE_REM * 16 * scale;
const TABLE_BUTTON_PARTS = 1;
const TABLE_MARKS_PARTS = 1.6;
const TABLE_LINE_PARTS = 0.7;
const TABLE_CHAR_PX = 7.4;
const DIETARY_CHAR_PX = 6.5;
const blockDietaryChars = (width: number, scale: number) =>
  Math.max(20, (width / scale - 150) / DIETARY_CHAR_PX);
const tableDietaryChars = (width: number, scale: number, canEdit: boolean) =>
  Math.max(1, (width / scale - 16 * (canEdit ? 35.5 : 29) - 34) / TABLE_CHAR_PX);

function wrappedLines(text: string, chars: number): number {
  let lines = 0;
  let used = Infinity;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (used + 1 + word.length <= chars) used += 1 + word.length;
    else {
      lines += Math.max(1, Math.ceil(word.length / chars));
      used = word.length % chars || chars;
    }
  }
  return lines;
}

interface ReplyItem {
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

const FIELD_AIR_PX = 8;
const LANDING_FRAMES = 60;
const SETTLING_FRAMES = 12;

const BLOCK_SCROLL_MARGIN =
  "[&_:is(button,input,select,textarea,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";
const BLOCK_FRAME = `border-border flex flex-col rounded-sm border ${BLOCK_SCROLL_MARGIN}`;

function ReplyKey() {
  return (
    <Popover>
      <PopoverTrigger
        aria-label={KEY_LABEL}
        data-tip={KEY_LABEL}
        render={(attrs) => <KeyButton {...attrs} />}
      >
        <Info aria-hidden="true" strokeWidth={1.75} class="size-4" />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        flipAlign={false}
        sideOffset={4}
        initialFocus="content"
        motion="menu-pop"
        variant="accent"
        padding="loose"
        container={null}
        aria-label={KEY_LABEL}
        class="w-72"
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
      </PopoverContent>
    </Popover>
  );
}

/**
 * In-dashboard RSVP summary, one event at a time. A tab list picks the event,
 * and a search box and a reply filter act on that event; all three sit in the
 * module's view bar, which sticks under the top bar (`ViewBar.tsx`). The
 * event's panel holds every guest invited to it — those who replied, with
 * status + dietary + a provenance badge (organiser-entered, or
 * household-entered for a plus-one, vs guest-submitted), and those who have
 * not, as "No reply" rows in the same list. A plus-one's row names the guest
 * who brought them.
 *
 * Beside the guests stands a column (`Bench`) with the event's counts and what
 * the caterer needs, and it is where a reply opens. A panel with no room for it
 * folds both to lines above the list, and a reply opens under its guest.
 *
 * The list is a table where it has the width for one: its Guest and Household
 * heads sort it, and its head row sticks under the view bar. Elsewhere the rows
 * stack and the sort is a select. An editor has the table only beside the
 * column: a form that opens in the list needs a stacked row to stand in.
 *
 * Editors get a "Record / Edit" button in each row, which opens
 * `RecordReplyForm` to enter a phone or paper reply on the guest's behalf. The
 * open form is held here, not in the row, so it outlives the row being redrawn.
 * Viewers see the same list, read-only.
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

  const [edit, setEdit] = createSignal<ReplyEditor | null>(null);
  let openEditor: ReplyEditor | null = null;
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
  const seat = () => (props.canEdit ? "editor" : "viewer");
  const split = createSplit({
    roomy: viewBar ? createPane() : () => !(props.compact ?? false),
    landed: (crossing) => landed(crossing),
  });
  const { pane } = split;
  const layout = createCompact(
    () => {
      if (pane()) return TABLE_MIN_REM[seat()] + BENCH_SIDE_REM;
      return props.canEdit ? Infinity : TABLE_MIN_REM.viewer;
    },
    () => props.compact ?? false,
  );
  const compact = layout.compact;
  const { compact: stackedBar } = createCompact(
    () => ONE_LINE_BAR_REM[seat()],
    () => props.compact ?? false,
  );
  const { compact: marksAlone } = createCompact(
    () => REPLY_WORDS_REM,
    () => props.compact ?? false,
  );

  let carried: { place: ListPlace | null; focus: string | null } | null = null;
  const drawnAs = createMemo<"table" | "blocks">((was) => {
    const next = compact() ? "blocks" : "table";
    if (was !== undefined && was !== next) carried = leaveList();
    return next;
  });
  createEffect(
    () => {
      pane();
      const list = untrack(() => replies?.list);
      return { list, place: list?.where() ?? null };
    },
    ({ list, place }) => {
      if (place && list === replies?.list) list?.stand(place);
    },
    { defer: true },
  );
  function leaveList() {
    const at = document.activeElement;
    const row = at?.matches("[data-reply]") ? at.closest("[data-row-key]") : null;
    const held = row && replies?.box()?.contains(row) ? row.getAttribute("data-row-key") : null;
    return { place: replies?.list.where() ?? null, focus: held };
  }

  const ready = holdUntilReady();

  let gone = false;
  onCleanup(() => {
    gone = true;
    openEditor?.close();
    openEditor = null;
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

  const openRow = (event: RsvpViewEvent, row: RsvpRow, click: MouseEvent) => {
    const byKey = click.detail === 0;
    if (isEditing(event.id, row.guestId)) {
      if (byKey) focusPickHeading();
      return;
    }
    openEditor?.close();
    const editor: ReplyEditor = createReplyEditor({
      weddingId: props.weddingId,
      authFetch,
      opened: {
        eventId: event.id,
        eventName: event.name,
        guestId: row.guestId,
        firstName: row.firstName,
        lastName: row.lastName,
        familyName: row.familyName,
        plusOne: row.plusOneOf !== null,
        reply:
          row.status === "none"
            ? null
            : {
                status: row.status,
                dietary: row.dietary,
                dietaryPresets: [...row.dietaryPresets],
              },
      },
      onSignedOut: redirectToLogin,
      onGone: () => {
        const words = goneWords(event.name);
        toast.error(openEditor === editor ? words : lostWords(editor.view().form, words));
        void closeAndReturn(editor, claimFocus(), reload);
      },
      onRefused: () => void checkBadges(),
      onRenamed: () => void reload(),
      onLost: (why) => toast.error(lostWords(editor.view().form, why)),
      onUnheard: () => toast.error(unheardWords(editor.view().form)),
    });
    openEditor = editor;
    setEdit(editor);
    flush();
    if (byKey) focusPickHeading();
  };

  const reload = async () => {
    await load(false, true);
  };

  const closeEditor = () => {
    openEditor?.close();
    openEditor = null;
    setEdit(null);
  };

  const closeAndReturn = async (
    editor: ReplyEditor,
    claim: FocusClaim,
    settle?: () => Promise<void>,
  ) => {
    if (openEditor !== editor) {
      claim.end();
      return settle?.();
    }
    const { opened } = editor;
    const key = keyOf(opened);
    const position =
      selected()
        ?.visible()
        .findIndex((row) => row.guestId === opened.guestId) ?? -1;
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
    if (index < 0) index = Math.min(position, items.length - 1);
    if (index < 0) {
      searchField?.focus({ preventScroll: true });
      return;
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

  const keyOf = ({ eventId, guestId }: { eventId: string; guestId: string }) =>
    `${eventId}/${guestId}`;

  const openHere = createMemo(() => {
    const opened = edit()?.opened;
    return opened && opened.eventId === selected()?.event.id ? keyOf(opened) : null;
  });

  const editButton = (key: string) =>
    replies?.box()?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"] [data-reply]`);

  const footOfPage = () =>
    document.querySelector("nav[data-tab-bar]")?.getBoundingClientRect().height ?? 0;

  function showInList(el: Element) {
    const list = replies;
    if (!list) return;
    const { top, bottom } = el.getBoundingClientRect();
    const from = list.foot() + FIELD_AIR_PX;
    const to = window.innerHeight - footOfPage() - FIELD_AIR_PX;
    const move = top < from ? top - from : Math.max(0, Math.min(bottom - to, top - from));
    if (move !== 0) list.list.scrollBy(move);
  }

  const showHeld = () => {
    const at = document.activeElement;
    if (!at || at === document.body) return;
    if (pane()) at.scrollIntoView({ block: "nearest" });
    else showInList(at);
  };

  function landed({ restore, beside }: Crossing) {
    const editor = edit();
    const key = openHere();
    if (key === null || !(restore || beside)) return restore?.();
    const claim = claimFocus();
    const step = (left: number) => {
      if (claim.signal.aborted || edit() !== editor || left === 0) return claim.end();
      if (!split.details.isConnected) return void requestAnimationFrame(() => step(left - 1));
      if (restore) restore();
      else editButton(key)?.focus({ preventScroll: true });
      settle(SETTLING_FRAMES);
    };
    const settle = (left: number) => {
      if (claim.signal.aborted || edit() !== editor || left === 0) return claim.end();
      showHeld();
      requestAnimationFrame(() => settle(left - 1));
    };
    step(LANDING_FRAMES);
  }

  const askedAndKept = (editor: ReplyEditor) => {
    if (edit() !== editor || editor.view().confirming !== null || openHere() === null) return;
    if (!split.details.contains(document.activeElement)) {
      split.details.querySelector<HTMLElement>("[type=submit]")?.focus({ preventScroll: true });
    }
    showHeld();
  };

  const cancelEditor = () => {
    const editor = edit();
    if (editor) void closeAndReturn(editor, claimFocus());
  };

  const isEditing = (eventId: string, guestId: string) => {
    const opened = edit()?.opened;
    return opened?.eventId === eventId && opened.guestId === guestId;
  };

  createEffect(
    () => {
      const target = edit()?.opened;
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

  createEffect(
    () => props.canEdit,
    (may) => {
      const editor = untrack(edit);
      if (may || !editor) return;
      const { form, saving } = untrack(editor.view);
      if (!saving) toast.error(lostWords(form, NOT_ALLOWED));
      closeEditor();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) searchField?.focus({ preventScroll: true });
      });
    },
    { defer: true },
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

  const save = async (confirmed?: readonly RemovalKind[]) => {
    const editor = edit();
    if (!editor) return;
    const claim = claimFocus();
    const result = await editor.save(confirmed);
    if (!result) {
      claim.end();
      return;
    }
    haptic("commit");
    saves += 1;
    await closeAndReturn(editor, claim, () => showSaved(editor.opened.eventId, result));
  };

  async function showSaved(eventId: string, { saved }: Landed) {
    const at = state.events.findIndex((event) => event.id === eventId);
    const event = at >= 0 ? state.events[at] : undefined;
    const next = event && saved ? applySavedReply(event, saved) : null;
    if (!next) return reload();
    setState((s) => {
      reconcile(next, "guestId")(s.events[at]!);
    });
    flush();
    const kept = peekCachedRsvps(props.weddingId);
    if (!kept) return;
    const shown = structuredClone(snapshot(state.events[at]!));
    setCachedRsvpEvents(
      props.weddingId,
      kept.events.map((cachedEvent) => (cachedEvent.id === shown.id ? shown : cachedEvent)),
    );
  }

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
        return marksAlone() && reply.key !== "all";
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
      class={
        stackedBar()
          ? "min-w-0 flex-1 @max-[20rem]/frame:basis-full"
          : "max-w-72 min-w-0 grow basis-36"
      }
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
        compact={stackedBar()}
        class={stackedBar() ? "size-(--strip-h) shrink-0" : "shrink-0"}
      />
    </Show>
  );

  const sortSelect = () => (
    <FilterSelect
      class="w-auto shrink-0 @max-[20rem]/frame:max-w-full @max-[20rem]/frame:grow"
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
  );

  const controls = (section: () => RsvpSection) => (
    <Show
      when={stackedBar()}
      fallback={
        <>
          {searchBox(section)}
          <Show when={compact()}>{sortSelect()}</Show>
          {replyFilter(section)}
          <ReplyKey />
        </>
      }
    >
      <div class="flex w-full min-w-0 flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2 @max-[20rem]/frame:flex-wrap">
          {searchBox(section)}
          {sortSelect()}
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

  const hasDietary = (row: RsvpRow) => formatDietaryCell(row.dietaryPresets, row.dietary) !== "";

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
          {provenance &&
            provenanceIcon(
              provenance,
              provenance === PROVENANCE.hostUpdated && !hasDietary(row) ? NO_DIETARY : undefined,
            )}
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

  const replyButton = (event: RsvpViewEvent, row: RsvpRow) => (
    <Button
      variant="quiet"
      size="sm"
      type="button"
      data-reply
      aria-label={`${row.responded ? "Edit" : "Record"} reply for ${row.firstName} ${row.lastName}`}
      aria-current={isEditing(event.id, row.guestId) ? "true" : undefined}
      onClick={(e) => openRow(event, row, e)}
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
              <span
                data-bar-divider
                aria-hidden="true"
                class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
              />
              <Skeleton standsFor="pill" class="mr-auto h-(--strip-h) w-56 max-w-full min-w-0" />
            </ViewBar>
            <ViewBar slot="row2">
              <Show
                when={stackedBar()}
                fallback={<Skeleton standsFor="field" class="h-(--strip-h) w-full" />}
              >
                <div class="flex w-full min-w-0 flex-col gap-2">
                  <Skeleton standsFor="field" class="h-(--strip-h) w-full" />
                  <Skeleton standsFor="pill" class="h-(--strip-h) w-full" />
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
                <EventStrip
                  items={eventItems()}
                  value={selected()?.event.id ?? ""}
                  onChange={selectEvent}
                  tabId={tabId}
                  panelId={panelId}
                />
                <Show when={!stackedBar()}>{download()}</Show>
              </ViewBar>
              <ViewBar slot="row2">{controls(section)}</ViewBar>
            </>
          )}
        </Show>
      </Show>

      <div class="flex flex-col gap-8 empty:hidden" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading() && layout.known()}>
          <Show when={`${drawnAs()} ${pane()}`} keyed>
            {(_drawn) => <SkeletonOutline>{hollowReplies()}</SkeletonOutline>}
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
                <Bench
                  pick={{ ...split, id: openHere, close: cancelEditor }}
                  label="Reply counts and details"
                  title={openName()}
                  sub={section().event.name}
                >
                  <div class="flex flex-col gap-4">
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
                          <Show when={drawnAs()} keyed>
                            {(drawn) => <WindowedReplies section={section} layout={drawn} />}
                          </Show>
                        </Show>
                      </Show>
                    </div>
                  </div>
                </Bench>
                <Portal mount={split.resting}>
                  <Show
                    when={pane()}
                    fallback={<RsvpGlanceLine event={section().event} filtered={filtering()} />}
                  >
                    <RsvpGlance event={section().event} filtered={filtering()} />
                  </Show>
                </Portal>
              </div>
            )}
          </Show>
        </Show>
      </div>

      <Show when={edit()} keyed>
        {(editor) => (
          <>
            <Portal mount={split.details}>{editorForm(editor)}</Portal>
            <ConfirmRemoval
              editor={editor}
              shown={openHere() !== null}
              onSave={(confirmed) => void save(confirmed)}
              afterClose={() => askedAndKept(editor)}
            />
          </>
        )}
      </Show>
    </div>
  );

  function openName() {
    const editor = edit();
    return editor ? guestName(editor.view().form) : "";
  }

  function hollowReplies() {
    return (
      <div class="bench" data-pane={pane() ? "" : undefined}>
        <Show when={!pane()}>
          <RsvpGlanceLine event={SAMPLE_EVENT} />
        </Show>
        <div class="min-w-0">
          <Show when={compact()} fallback={renderTable(() => sampleSection)}>
            {renderBlocks(() => sampleSection)}
          </Show>
        </div>
        <Show when={pane()}>
          <RsvpGlance event={SAMPLE_EVENT} />
        </Show>
      </div>
    );
  }

  function WindowedReplies(p: { section: () => RsvpSection; layout: "table" | "blocks" }) {
    const table = p.layout === "table";
    const arrival = carried;
    carried = null;
    const scale = rootScale();
    const panel = untrack(() => viewBar?.panelWidth()) ?? window.innerWidth;
    const width = untrack(pane) ? besideColumn(panel, scale) : panel;
    const blocks = isNarrowFrame() ? REPLY_GUESS.narrowBlocks : REPLY_GUESS.blocks;
    const canEdit = untrack(() => props.canEdit ?? false);
    const dietaryChars = table
      ? tableDietaryChars(width, scale, canEdit)
      : blockDietaryChars(width, scale);
    let inHand: (() => void) | null = null;
    let kept = new Map<string, ReplyItem>();
    const items = createMemo((): readonly ReplyItem[] => {
      const eventId = p.section().event.id;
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
          } else {
            item = { key, row: copy, from: row, text };
            if (was && untrack(openHere) === key && !untrack(pane)) {
              inHand ??= fieldInHand(split.details);
            }
          }
        }
        next.set(key, item);
        out.push(item);
      }
      kept = next;
      return out;
    });
    const guests = () => p.section().visible().length;

    const [refocus, setRefocus] = createSignal(arrival?.focus ?? null);
    const list = createWindowList<ReplyItem>({
      start: arrival?.place,
      items,
      key: (item) => item.key,
      parts: (item) => replyParts(item.row, { table, canEdit, dietaryChars }),
      layout: () => p.layout,
      guess: (name) => scaledGuess(name === "blocks" ? blocks : REPLY_GUESS.table, scale),
      pins: () => {
        return [openHere(), returnTo(), refocus()].filter((key) => key !== null);
      },
      stack: table ? TABLE_STACK : BLOCK_STACK,
      fitFrom: table ? Infinity : 12,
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
        if (key === null) continue;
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
        inHand?.();
        inHand = null;
        const held = hold;
        hold = null;
        if (!held || !boxEl) return;
        list.remeasure();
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

    createEffect(
      () => {
        const key = refocus();
        return key !== null && list.rows().some((item) => item.key === key) ? key : null;
      },
      (key) => {
        if (key === null) return;
        if (document.activeElement === document.body) {
          editButton(key)?.focus({ preventScroll: true });
        }
        setRefocus(null);
      },
    );

    const line = <RangeLine range={list.range} noun="guests" />;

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
                    {guestRow(p.section().event, item.row, at(item))}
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
                {guestBlock(p.section().event, item.row, { ...at(item), setSize: guests })}
              </>
            )}
          </For>
          <Show when={spacing.after()}>{(px) => spacer(px)}</Show>
        </ul>
      </>
    );
  }

  function replyParts(
    row: RsvpRow,
    { table, canEdit, dietaryChars }: { table: boolean; canEdit: boolean; dietaryChars: number },
  ): number {
    const meta =
      row.plusOneOf !== null ||
      row.consentSource === "organiser_attested" ||
      row.consentSource === "inviter_attested" ||
      row.statusRecordedByHost ||
      row.submittedBy !== null;
    const text = formatDietaryCell(row.dietaryPresets, row.dietary);
    if (!table) return 2 + (meta ? 1 : 0) + Math.ceil(text.length / dietaryChars);
    return Math.max(
      canEdit ? TABLE_BUTTON_PARTS : 0,
      meta ? TABLE_MARKS_PARTS : 0,
      Math.max(1, wrappedLines(text, dietaryChars)) - 1 + TABLE_LINE_PARTS,
    );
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
          <col class="w-34" />
          <col class="w-34" />
          <col />
          <Show when={props.canEdit}>
            <col class="w-26" />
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
            <For each={section().visible()}>{(row) => guestRow(section().event, row)}</For>
          </tbody>
        )}
      </Table>
    );
  }

  function guestRow(event: RsvpViewEvent, row: RsvpRow, at?: RowAt) {
    return (
      <tr
        ref={at?.ref}
        data-index={at?.index()}
        data-row-key={at?.key}
        aria-rowindex={at ? (at.index() ?? 0) + 2 : undefined}
        class={
          isEditing(event.id, row.guestId)
            ? "[&>td]:bg-brand-wash open-mark"
            : "hover:[&>td]:bg-surface"
        }
      >
        <Td valign="middle">
          {nameLine(row)}
          {metaLine(row, event.id)}
        </Td>
        <Td tone="muted" valign="middle">
          <span class="block truncate">{row.familyName}</span>
        </Td>
        <Td valign="middle">{statusMark(row)}</Td>
        <Td tone="muted" valign="middle" class="wrap-break-word">
          {formatDietaryCell(row.dietaryPresets, row.dietary)}
        </Td>
        <Show when={props.canEdit}>
          <Td align="end" valign="middle">
            {replyButton(event, row)}
          </Td>
        </Show>
      </tr>
    );
  }

  function renderBlocks(section: () => RsvpSection) {
    return (
      <ul aria-label={`Replies for ${section().event.name}`} class={BLOCK_FRAME}>
        <For each={section().visible()}>{(row) => guestBlock(section().event, row)}</For>
      </ul>
    );
  }

  function guestBlock(event: RsvpViewEvent, row: RsvpRow, at?: RowAt & { setSize: () => number }) {
    return (
      <li
        ref={at?.ref}
        data-index={at?.index()}
        data-row-key={at?.key}
        aria-setsize={at?.setSize()}
        aria-posinset={at ? (at.index() ?? 0) + 1 : undefined}
        class={[
          "border-border/40 flex flex-col gap-2 border-b px-3 py-3 last:border-b-0",
          { "bg-brand-wash open-mark": isEditing(event.id, row.guestId) },
        ]}
      >
        <div class="flex items-start gap-3 @max-[20rem]/frame:flex-wrap @max-[20rem]/frame:items-center">
          <div class="flex w-17 shrink-0 justify-center pt-0.5 @max-[20rem]/frame:order-1 @max-[20rem]/frame:w-auto">
            {statusMark(row, true)}
          </div>
          <div class="font-body text-ui-base min-w-0 flex-1 @max-[20rem]/frame:basis-full @max-[20rem]/frame:[&_.truncate]:wrap-anywhere @max-[20rem]/frame:[&_.truncate]:whitespace-normal">
            {nameLine(row)}
            <span class="font-body text-text-muted text-ui-xs mt-0.5 block truncate">
              {row.familyName}
            </span>
            {metaLine(row, event.id)}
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
            <div class="-my-1 shrink-0 @max-[20rem]/frame:order-2 @max-[20rem]/frame:my-0 @max-[20rem]/frame:ml-auto">
              {replyButton(event, row)}
            </div>
          </Show>
        </div>
        <Show when={!pane() && isEditing(event.id, row.guestId)}>
          <div class="pt-2">
            <PickedHere pick={split} />
          </div>
        </Show>
      </li>
    );
  }

  function editorForm(editor: ReplyEditor) {
    const { eventId, guestId } = editor.opened;
    const othersComing = createMemo(() => {
      const rows = sections()
        .find((section) => section.event.id === eventId)
        ?.rows();
      const household = rows?.find((row) => row.guestId === guestId)?.familyCode;
      return (
        rows?.some(
          (row) =>
            row.familyCode === household && row.guestId !== guestId && row.status === "attending",
        ) ?? false
      );
    });
    return (
      <RecordReplyForm
        editor={editor}
        compact
        framed={!pane()}
        othersComing={othersComing()}
        onSave={(confirmed) => void save(confirmed)}
        onCancel={cancelEditor}
      />
    );
  }
}
