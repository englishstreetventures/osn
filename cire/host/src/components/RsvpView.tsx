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

/** The narrowest panel the table fits, by its fixed columns plus 7rem of
 *  Dietary: an editor's five columns, a viewer's four. Narrower, the rows stack. */
const TABLE_MIN_REM = { editor: 45, viewer: 37 } as const;

type RsvpViewEvent = RsvpEvent;

/** One event's replies as the view draws them: every row, the rows the search
 *  and filter leave, and whether any holds a change the host has not seen. */
interface RsvpSection {
  event: RsvpViewEvent;
  rows: () => RsvpRow[];
  visible: () => RsvpRow[];
  hasNew: () => boolean;
}

/**
 * What the replies draw hollow from while they load (`SkeletonOutline`): an
 * event's tallies and three replies, run through the same legend, table and
 * stacked list as the loaded ones. Never shown — every word in the outline is
 * transparent — so they only have to be shaped like real replies: a name, a
 * household, a dietary answer on one, each reply state the list opens with.
 * The owner's call (englishstreetventures/osn#1955): typed samples beside the
 * view, not data.
 */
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

/** Each row status's word and mark (`StatusMark`). "No reply" is the quiet
 *  one, an empty ring: it is the most common state early on, and a loud mark
 *  on every second row would drown the answers that did come in. */
const STATUS_META = {
  attending: { label: "Attending", tone: "yes" },
  declined: { label: "Declined", tone: "no" },
  maybe: { label: "Maybe", tone: "maybe" },
  none: { label: "No reply", tone: "none" },
} satisfies Record<RsvpRowStatus, { label: string; tone: MarkTone }>;

/** The column head that sorts, by column. */
const SORT_LABEL = {
  guest: "Guest",
  household: "Household",
  status: "Status",
} satisfies Record<RsvpSortKey, string>;

const SORT_ICON_CLASS = "size-3.5 shrink-0";

/** A count after a strip's word: muted at rest, the readable gold on the chosen glass. */
const countClass = (chosen: boolean) =>
  `font-ui-mono text-ui-xs ${chosen ? "text-gold-ink" : "text-text-muted"}`;

/**
 * How a reply was given, beside the name as an icon. Each icon's name and
 * explanation are hidden text, the explanation also a hover panel
 * (`Tooltip`); nothing is written beside it.
 */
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

/** `text` closed with one full stop: a mark's explanation of two sentences already has its own. */
const sentence = (text: string) => (text.endsWith(".") ? text : `${text}.`);

/** The reply key's button: the bar's icon button, `Button`'s `bar` at
 *  `icon`, the search box's 28px, so the bar's row does not grow for it.
 *  `PopoverTrigger` renders it `as` this, so its handlers, ref and
 *  `aria-expanded` arrive in `props`; the raised surface while the key is open
 *  comes from that `aria-expanded`. */
function KeyButton(props: SafeProps<"button">) {
  return <Button variant="bar" size="icon" {...props} aria-label={KEY_LABEL} class="ml-auto" />;
}

/** What "New" on a guest's meta line says. */
const NEW_TEXT = "Changed by the guest since you last looked";

/** A read refused 403 or 404: the seat's access changed, and a reload shows
 *  what it is now. Worded as the editors and Settings word the same cause. */
const ACCESS_LOST =
  "You can no longer see these replies. Reload the page to see your current access.";

/** The reply key's name, which is also its button's. */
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

/** Each reply's circle alone, as the reply filter's icon: the word is the choice's own. */
const REPLY_DOT = {
  yes: () => <StatusDot tone="yes" />,
  no: () => <StatusDot tone="no" />,
  maybe: () => <StatusDot tone="maybe" />,
  none: () => <StatusDot tone="none" />,
} satisfies Record<MarkTone, () => JSX.Element>;

/** What the sort select offers, in `RsvpSort` terms. */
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

/** Where a stuck head row's bottom is, for a focused control's scroll margin:
 *  the top bar, the view bar, and the head row (`--rsvp-head-h`), with room
 *  for the focus ring above the control. */
const ROW_SCROLL_MARGIN =
  "[&_:is(button,input,select,textarea,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+var(--rsvp-head-h)+0.5rem)]";

/** The stuck stack the table's rows pass under: the top bar, the view bar
 *  and the head row. */
const TABLE_STACK = "calc(var(--chrome-h) + var(--bar-h, 0px) + var(--rsvp-head-h))";
/** The stacked replies have no head row. */
const BLOCK_STACK = "calc(var(--chrome-h) + var(--bar-h, 0px))";

/**
 * A guest's row before it is measured, per layout: a fixed height plus one
 * line per part (`replyParts`). Measured from `RSVPS_300` in the browser
 * tests (the table at 1280px, the stacked replies at 390px) and fitted over
 * again from the first rows drawn, so only the first screen ever uses these.
 */
const REPLY_GUESS = {
  table: { fixed: 39, perPart: 14 },
  blocks: { fixed: 18, perPart: 24 },
} as const;
/** How many characters of a dietary answer one line of a stacked reply holds
 *  across a panel `width` px wide: what the mark, the button and the padding
 *  leave, at the small type's average character. A longer answer wraps, and
 *  its row is a line taller per this many. */
const blockDietaryChars = (width: number) => Math.max(20, (width - 150) / 6.5);
/** The table's editor row before it is measured, measured as `REPLY_GUESS`. */
const EDITOR_GUESS = 395;

/**
 * One item of the replies drawn near the screen: a guest's row, or, in the
 * table, the editor's own row under its guest. Keyed by event and guest, so a
 * size learnt for one event is never another's.
 */
interface ReplyItem {
  kind: "guest" | "editor";
  key: string;
  /** The reply as it was when drawn, its own copy. */
  row: RsvpRow;
  /** The row this was copied from, and the copy's every field as text. */
  from: RsvpRow;
  text: string;
}

/**
 * A plain copy of a reply row. A row from `mergeRows` holds the store's own
 * arrays and objects, and a read of the replies writes the store in place by
 * position: a row kept to draw would show another guest's answer.
 */
function copyReply(row: RsvpRow): RsvpRow {
  return {
    ...row,
    dietaryPresets: [...row.dietaryPresets],
    submittedBy: row.submittedBy ? { ...row.submittedBy } : null,
  };
}

/**
 * What takes focus away from a pending return to a reply's button: the host
 * scrolling, touching or typing. From then on focus is where they put it.
 */
const FOCUS_TAKERS = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

/** A focus move waiting on a save or a scroll, dropped once the host acts. */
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
/** Likewise for the stacked rows on a phone, which have no head row. */
const BLOCK_SCROLL_MARGIN =
  "[&_:is(button,input,select,textarea,a)]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";
/** The stacked replies' frame, loaded or as their outline. */
const BLOCK_FRAME = `border-border flex flex-col rounded-sm border ${BLOCK_SCROLL_MARGIN}`;

/** Identifies the row being edited (event + guest) so only one form is open. */
interface EditTarget {
  eventId: string;
  guestId: string;
  guestName: string;
  status: RsvpStatus;
  dietary: string;
  /** May hold a key this build does not know; see `RsvpFilterGuest`. */
  dietaryPresets: readonly string[];
  /** A plus-one's reply: dietary data on it is attested in the plus-one's
   *  wording, for the name the form showed. */
  plusOne: boolean;
}

/** API refusals that mean the page was built or loaded against other copy or
 *  another plus-one, so a reload is the fix. */
const STALE_PAGE_ERRORS = new Set([
  "dietary_attestation_outdated",
  "dietary_attestation_mismatch",
  "plus_one_dietary_unavailable",
  "plus_one_changed",
]);

/** The attestation the organiser makes for this reply: the plus-one's own
 *  wording on a plus-one's reply, the guest's on anyone else's. */
function attestationFor(target: EditTarget) {
  return target.plusOne ? ORGANISER_PLUS_ONE_DIETARY_ATTESTATION : ORGANISER_DIETARY_ATTESTATION;
}

/**
 * What the marks on a guest's meta line mean, for a host who cannot hover —
 * on a phone, or from the keyboard. The icons themselves stay out of the tab
 * order, one stop per row being far too many (DESIGN.md §A badge that
 * explains itself); this one button in the bar opens a key naming each, with
 * what it says. Its words are the marks' own (`PROVENANCE`, `NEW_TEXT`), so
 * the key and the hover panels cannot drift apart, and its panel is drawn
 * only while open, so a screen reader never meets the words twice.
 *
 * Not modal, so Kobalte moves the focus neither into the key as it opens nor
 * back to its button as it closes: `createPanelFocus` does both.
 */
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
      {/* Kobalte's own popover, as the portal's other popovers are, so it
          takes every floating panel's depth: the raised surface, lit by the
          inner lip, on the floating shadow (`--elev-2`), at the 10px corner,
          popping from the trigger's side (`menu-pop`). */}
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
  // Drawn at once from the replies cache when it holds any (`rsvps-store.ts`),
  // from a copy: the store changes the objects it is given in place.
  const cached = untrack(() => peekCachedRsvps(props.weddingId));
  const [state, setState] = createStore<{ events: RsvpViewEvent[] }>({
    events: cached ? structuredClone(cached.events) : [],
  });
  const [loading, setLoading] = createSignal(cached === null);
  const [error, setError] = createSignal<string | null>(null);

  // The control bar: a search box and one reply filter, applied to every event:
  // the table shows the one on screen, and each tab counts its own. Kept
  // across a switch of event, as is the sort.
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal<RsvpFilterKey>("all");
  const [sort, setSort] = createSignal<RsvpSort>(DEFAULT_RSVP_SORT);
  // Bumped by every read of the replies but a save's own: the next order is
  // drawn fresh, never held from rows a cache or an older read drew.
  const [readsDone, setReadsDone] = createSignal(0);

  // The event the host chose, seeded from the address and following it on
  // Back/Forward. Written here on a click as well as reported up, so the view
  // also works where nothing writes an address.
  const [chosen, setChosen] = createSignal(untrack(() => props.event));
  createEffect(
    () => props.event,
    (event) => {
      setChosen(event);
    },
    { defer: true },
  );

  // The open editor form (one at a time), plus its transient field state.
  const [edit, setEdit] = createSignal<EditTarget | null>(null);
  const [formStatus, setFormStatus] = createSignal<RsvpStatus>("attending");
  const [formDietary, setFormDietary] = createSignal("");
  const [formPresets, setFormPresets] = createSignal<readonly string[]>([]);
  const [formConsent, setFormConsent] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [formError, setFormErrorText] = createSignal<string | null>(null);
  // Whether the editor's error line refuses the consent box: the box is named
  // by the line and marked wrong until the line next changes.
  const [consentRefused, setConsentRefused] = createSignal(false);
  const setFormError = (text: string | null, consent = false) => {
    setFormErrorText(text);
    setConsentRefused(consent);
  };
  /** Replies this view has recorded, so a read that a save dropped is known. */
  let saves = 0;

  // The guest whose reply button takes focus once their editor has closed:
  // kept drawn until it has.
  const [returnTo, setReturnTo] = createSignal<string | null>(null);
  /** The replies drawn near the screen, while a list of them is mounted. */
  let replies:
    | {
        list: WindowList<ReplyItem>;
        items: Accessor<readonly ReplyItem[]>;
        box: () => HTMLElement | undefined;
        /** The stuck stack's foot, in px from the window's top. */
        foot: () => number;
      }
    | undefined;
  /** The search box, for focus when a save leaves no guest to give it to. */
  let searchField: HTMLInputElement | undefined;

  /**
   * Reads the RSVPs and, beside them, the rows a guest changed since this
   * organiser last looked, and caches the RSVPs as read with their badges.
   * Resolves to the badge rows when the table has something real to show
   * (`null` when they could not be read), or `false` when it has not.
   *
   * A reply recorded while the read is out drops that read (the cache keeps
   * the reply, not an answer sent before it), so the replies are read once
   * more: the reply has committed by then, and the table would otherwise keep
   * whatever it drew at mount for the rest of the visit.
   *
   * `forSave` marks the read a save makes when its answer cannot be folded
   * in: the rows keep the places the host saw them in. Any other read draws
   * the order afresh.
   */
  const load = async (retried = false, forSave = false): Promise<RsvpChangeRows | null | false> => {
    let feed: RsvpChangeRows | null = null;
    const savesBefore = saves;
    let refused = false;
    try {
      // Whatever the cache holds is shown meanwhile; the read replaces it.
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
      // Rows drawn from the cache stop being shown once a read is refused.
      setState((s) => {
        s.events = [];
      });
      setError(refused ? ACCESS_LOST : "Could not load RSVPs. Is the API running?");
      return false;
    } finally {
      setLoading(false);
    }
  };

  // Rows a guest changed since this organiser last opened the table. Read with
  // each read of the RSVPs, so the badges stay put while the organiser records
  // replies; once the table has loaded, those changes are marked seen for this
  // organiser, and the next read starts clean. A visit that finds the RSVPs
  // fresh in the cache, as the table last read them, draws no badges: what
  // they held was marked seen then.
  const [newRows, setNewRows] = createSignal<{
    isNew: (guestId: string, eventId: string) => boolean;
  }>({ isNew: () => false });

  // The narrow layout, from the width the module panel has (or, drawn alone,
  // from the `compact` prop). One variant is drawn, never both.
  const viewBar = useViewBar();
  const layout = createCompact(
    () => (props.canEdit ? TABLE_MIN_REM.editor : TABLE_MIN_REM.viewer),
    () => props.compact ?? false,
  );
  const compact = layout.compact;

  // Hold the module panel open until the first read has landed, so a sub-tab
  // change made deep in another list does not clamp the page meanwhile.
  const ready = holdUntilReady();

  // A fresh read of the table's own is drawn at once, and once drawn only the
  // badge rows are read: that read confirms this seat may still see the
  // replies, and a change a guest made since sends the table to read the
  // replies too, badged. Otherwise both are read now.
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
        // This seat may no longer see the replies: they stop being shown.
        refuseRsvps(props.weddingId);
        setState((s) => {
          s.events = [];
        });
        setError(ACCESS_LOST);
        return;
      }
      // Anything else unread leaves the rows drawn; nothing new was seen.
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
      // The Overview's card counts what this organiser has not seen: nothing,
      // once the marker is saved and the read held every change (a read at
      // the cap may have left some out).
      noteRsvpChangesSeen(props.weddingId, saved && feed.rows.length < UNSEEN_ROWS_CAP);
      return true;
    });
  }

  const hasEvents = () => state.events.length > 0;
  /** A file with no guests in it is only its header row, so none is offered. */
  const hasGuests = () => state.events.some((event) => event.invited > 0);

  // A store, not a signal: reload writes patch each event's own fields in
  // place, so an event nothing touched keeps its object identity. That alone
  // is not enough, though — a plain memo over the whole event list reads every
  // event's guests, so it subscribes to all of them and re-merges every row
  // when any one changes. `mapArray` is the fix: its callback runs once per
  // event, cached by identity, so the per-event row memos below only re-run
  // for the event whose own guests actually changed. Everything reads
  // `sections()`.
  //
  // Sorted before filtered, so a keystroke only filters: the sort runs again
  // when the rows or the sort change, never while the host types. Every event
  // is filtered, not only the one on screen, because each tab counts its own
  // matches.
  //
  // A saved reply keeps its guest's row: a first reply files a guest with the
  // replies, which may be far from where the host saw them, so the order holds
  // until the sort changes, a read other than a save's own lands, or the view
  // is left (`holdPlaces`). The page and the guest's reply button stay put.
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
        // Every row, whatever the filter: the mark says the event holds a
        // change the host has not seen, which a search does not undo.
        const hasNew = createMemo(() => {
          const { isNew } = newRows();
          return rows().some((row) => isNew(row.guestId, event.id));
        });
        return { event, rows, visible, hasNew };
      },
    ),
  );

  // The event on screen: the one chosen, or the first when none is, or when
  // the one named has gone (a stale link, a deleted event).
  const selected = createMemo(() => {
    const all = sections();
    const id = chosen();
    return all.find((section) => section.event.id === id) ?? all[0];
  });

  /** The samples as a section, for the outline drawn while the replies load. */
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
    // One change: an editor open on another guest closes with the fields it
    // showed, never redrawn first with these, so the list sees one move.
    setFormError(null);
    setFormStatus(existing?.status ?? "attending");
    setFormDietary(existing?.dietary ?? "");
    setFormPresets(existing?.dietaryPresets ?? []);
    // Never ticked on opening: a box that opens ticked is no attestation,
    // and a save that leaves the dietary answer alone needs none.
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

  /** Open the editor on a list row: prefilled when there is a reply to edit,
   *  blank when the guest has said nothing yet. */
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

  /** Whether the form's dietary answer differs from the stored one. Presets
   *  compare as sets: the picker may hold them in another order. */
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

  /**
   * Closes the editor and gives focus back to its guest's reply button, as a
   * dialog does to what opened it: at once when the guest is on screen, the
   * page still; otherwise once the page has moved, in one move, to put the
   * guest at the stack's foot. A guest the list no longer holds (saved out of
   * the reply filter) hands focus to the guest now at its place, or to the
   * search box when no guest is left. Dropped the moment the host scrolls,
   * touches or types: focus is theirs.
   */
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

  // A filter that hides the row an editor is open on would otherwise leave the
  // form floating under a row that is no longer there — and a Save would write
  // an RSVP the host can't see. Close it instead. A switch of event does not
  // close it: the form belongs to its own event, is not drawn while another
  // one shows, and comes back with what was typed when the host returns.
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

  // The count a screen reader hears, held back until the typing stops. Read
  // live, a status region interrupts on every keystroke and says a number the
  // host is already halfway past; the printed line beside it stays immediate,
  // because a sighted host reading a stale number is the worse failure.
  const [announcement, setAnnouncement] = createSignal("");
  createEffect(
    () => (filtering() ? showing() : ""),
    (message) => {
      const timer = setTimeout(() => setAnnouncement(message), 450);
      return () => clearTimeout(timer);
    },
  );

  /** The status line: how much of the event on screen the search and filter
   *  leave, naming the event, since that is all they act on. */
  function showing() {
    return `Showing ${shownCount()} of ${counts().all} guests for ${selected()?.event.name ?? ""}.`;
  }

  // ── The event tabs ────────────────────────────────────────────────────────
  // Ids carry a per-view prefix, so they can never meet the module shell's
  // `subtab-*` / `subpanel-*` around this view.
  const idPrefix = `rsvp-${createUniqueId()}`;
  const panelId = `${idPrefix}-panel`;
  const tabId = (eventId: string) => `${idPrefix}-tab-${eventId}`;

  // A search, a reply filter, a sort or another event redraws the list. If the
  // host had scrolled into it, the page brings the list's top back to the foot
  // of the stuck chrome (`lib/scroll-to-results.ts`); otherwise nothing moves.
  // Focus stays where it was. The search acts at once here: the list filters
  // as the host types.
  let results: HTMLDivElement | undefined;
  createEffect(
    () => [query(), filter(), sort(), selected()?.event.id],
    () => {
      // The replies drawn near the screen move the page through their list,
      // which draws the rows where it lands and keeps the first one there
      // as it measures them (another event's rows are new to it); their
      // first row, not the table's top, comes to the foot of the stack,
      // head row and all.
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

  /** The sort a column head is showing, as `aria-sort` spells it. */
  const ariaSort = (key: RsvpSortKey) => {
    const current = sort();
    return current.key === key ? current.direction : undefined;
  };

  /** A sortable column head's control. A button inside the `<th>`, which
   *  carries `aria-sort`, as the APG sortable table does. */
  const sortButton = (key: RsvpSortKey) => (
    <button
      type="button"
      // Words and an arrow, not a boxed control: hollow, a bar and a glyph.
      data-skeleton="text"
      onClick={() => setSort(nextSort(sort(), key))}
      // `uppercase` again: a button does not inherit the head's transform.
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
    // Unedited, the save is status-only and the API keeps the stored answer
    // with its consent record; nothing is attested.
    const edited = dietaryEdited(target);
    // Presets are special-category exactly as the free text is, so either one
    // being present is what the attestation has to cover.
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
                  // The version of the words beside the box, and for a plus-one
                  // the name it was shown for. The API refuses dietary data
                  // unless the version is the one it stamps for this person
                  // and the name is the row's, so a stale portal cannot store
                  // evidence of copy it did not show.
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
      // Recorded. The PUT answers with the stored row, which patches that one
      // row and its event's tallies in place; only a page out of step with
      // the API (the guest in neither list) reloads. The buzz is what tells
      // the host the save landed, not the redraw.
      haptic("commit");
      saves += 1;
      // Focus goes back to the guest's reply once the row is redrawn with it.
      await closeAndReturn(target, claim, async () => {
        const body = (await res.json().catch(() => null)) as { rsvp?: unknown } | null;
        const at = state.events.findIndex((event) => event.id === target.eventId);
        const event = at >= 0 ? state.events[at] : undefined;
        const next = event && isSavedReply(body?.rsvp) ? applySavedReply(event, body.rsvp) : null;
        if (next) {
          setState((s) => {
            reconcile(next, "guestId")(s.events[at]!);
          });
          // The Overview's tallies and the next visit read the reply from here:
          // a copy of the one event it changed, never the store's own objects.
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

  /** One item per event, made again only when the events change: a search
   *  keystroke updates each tab's count and name where they are drawn. */
  const eventItems = createMemo(() =>
    sections().map((section) => ({
      value: section.event.id,
      label: section.event.name,
      // The tab's whole name, in sentence case, with its count.
      get name() {
        const shown = section.visible().length;
        return `${section.event.name}, ${shown} ${
          filtering() ? "matching" : shown === 1 ? "guest" : "guests"
        }${section.hasNew() ? ", changed since you last looked" : ""}`;
      },
      after: (isChosen: boolean) => (
        <>
          {/* The rows this tab would show: the whole list, or what the search
              and filter leave of it — so a search run on one event still says
              which others it would find guests in. */}
          <span data-count class={countClass(isChosen)}>
            {section.visible().length}
          </span>
          {/* Opening the table marks every event's changes seen, so an event
              not on screen says it holds some, in a word. */}
          <Show when={section.hasNew()}>
            <span class="text-ui-xs tracking-ui-wider text-gold-ink font-medium uppercase">
              New
            </span>
          </Show>
        </>
      ),
    })),
  );

  /**
   * The event tabs, lent to the view bar's first row after a divider: a glass
   * strip like the module's own views beside it, the owner's one look for a
   * tab strip. Each tab carries its count, and "New" while it holds changes
   * the host has not seen. The strip scrolls sideways rather than wrapping,
   * and brings the chosen tab, and one the arrows reach, into view without
   * moving the page. Manual activation: a big event is not drawn in an
   * instant, and each choice writes the address.
   */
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

  /** One choice per reply, made once: a keystroke updates each count and name in place. */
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
      // On a phone a reply is its mark and its count; All keeps its word.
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

  /**
   * The search and the reply filter, lent to the view bar's second row. They
   * act on the event on screen, and say so: the search names the event's tab
   * panel through `aria-controls`, and both name the event.
   *
   * The filter is one glass strip of radios (owner, 2026-11-04): All and each
   * reply, the reply's mark before its word and how many rows it holds after
   * it, so it is filter, legend and counter at once. Choosing a reply keeps it
   * until All or another reply is chosen; a second press changes nothing. On a
   * phone the marks stand for their words, which stay each choice's name and
   * tip, and the strip takes a row of its own under the search and the sort.
   */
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

  /**
   * The whole wedding's RSVP sheet as a CSV, every event: the portal's
   * download button. Owner only, as the API's `weddingOwner()` gate is, and
   * only while some event invites someone: a file with no guests is only its
   * header row.
   *
   * Wide, it ends the bar's first row, after the event strip, where the other
   * Guests tabs keep their download at the top right; the second row has no
   * room for its word beside the search, the reply filter and the key, and
   * the strip scrolls where the row runs short. On a phone it ends the search
   * row as a circle, its word hidden text, since that row has no room for it
   * either.
   */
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
      {/* A phone has no head row to sort from: the sort is a select beside
          the search, and the reply filter takes the line under them. */}
      <div class="flex w-full min-w-0 flex-col gap-2">
        <div class="flex min-w-0 items-center gap-2">
          {searchBox(section)}
          {/* At the search box's height, so the two read as one bar. */}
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

  /**
   * A guest's name: one line, cut short with an ellipsis, never broken
   * mid-word. Everything else about them goes on the meta line under it.
   */
  const nameLine = (row: RsvpRow) => (
    <span data-name class="text-text block truncate">
      {row.firstName} {row.lastName}
    </span>
  );

  /**
   * The muted line under a guest's name: whose plus-one they are, as "+1 ·
   * Kai" (the full words are for a screen reader), what changed, who answered,
   * and how the reply was given — each provenance an icon that explains itself
   * through `Tooltip`: its name and its explanation are hidden text a screen
   * reader gets once, and a mouse sees the explanation on hover; a host on a
   * phone or a keyboard opens the bar's key (`replyKey`) instead. Never a
   * `title`, which Chrome would read a second time as a description. Each
   * piece stays whole; the line is cut short at its end, never wrapped.
   */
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
          {/* A plus-one's reply a host has since changed carries both marks. */}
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

  /** The whole dietary answer, presets and free text, rendered the way the
   *  caterer's sheet renders it — a preset-only reply is not blank. */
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

  /** The head row's offset: under the top bar and the view bar. */
  // A fixed height, so the stack a row passes under is a sum of tokens, never
  // a guess (DESIGN.md §The stuck stack): the hairline under it counted in.
  const HEAD_TOP = "top-[calc(var(--chrome-h)+var(--bar-h,0px))] h-(--rsvp-head-h)";

  return (
    <div class="flex flex-col gap-8">
      {/* The view's name for a reader moving by headings, as Households and
          Edit name theirs; the chosen sub-tab already says it on screen. */}
      <h2 class="sr-only">RSVPs</h2>

      {/* What the view lends the bar. While the replies load, a placeholder
          the size of each row holds its place, so the bar does not grow under
          the host when they land. */}
      <Show
        when={!loading()}
        fallback={
          <>
            {/* The divider the event tabs follow, so they land where their
                placeholder stood. */}
            <ViewBar slot="end">
              <span data-bar-divider aria-hidden="true" class="bg-border h-5 w-px shrink-0" />
              <Skeleton standsFor="pill" class="mr-auto h-7 w-56 max-w-full min-w-0" />
            </ViewBar>
            {/* On a phone the search and the reply filter take a line each. */}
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

      {/* Busy while the first read is out: it holds the placeholders and what
          replaces them, never a form or the heading. Hidden when empty, so it
          adds no gap. */}
      <div class="flex flex-col gap-8 empty:hidden" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading()}>
          {/* The legend and three replies drawn hollow from the samples, in
              the layout the loaded ones take: the table, or on a phone the
              stacked list (DESIGN.md §4, Hollow rows). One outline per
              layout, so a layout change draws a new one. */}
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
                {/* The event's tallies (`tallies`), below the bar, so they
                  scroll away under it with the rest. */}
                {tallies(section().event)}

                {/* Two readings of one fact: the printed count updates as you
                  type, the announced one waits for you to stop. Kept out of
                  the stuck bar, so the bar is one height whatever is typed. */}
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

  /**
   * The API's own tallies for an event, a word and a count each. Not the
   * filter's counts: those count the rows listed, and a guest taken off the
   * event after replying keeps a row but is no longer invited.
   */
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

  /**
   * The replies as they load: the samples' legend over the samples' rows, in
   * the loaded panel's own column and gap.
   */
  function hollowReplies(stacked: boolean) {
    return (
      <div class="flex flex-col gap-4">
        {tallies(SAMPLE_EVENT)}
        <div>{stacked ? renderBlocks(() => sampleSection) : renderTable(() => sampleSection)}</div>
      </div>
    );
  }

  /**
   * The replies drawn near the screen (`lib/window-list.ts`, DESIGN.md §Long
   * lists draw near the screen), as the table or as the stacked list. A
   * table's rows cannot be placed out of its flow, so the rows not drawn are
   * made up by a spacer before a drawn row and one after the last
   * (`flowSpacing`); the stacked list draws the same way, so both work alike.
   * The table's editor is an item of its own under its guest's row; the
   * stacked editor opens inside its guest's block. An open editor and its
   * guest stay drawn wherever the page goes, and so does a guest whose
   * reply button is about to take focus back. A line for a screen reader
   * says which guests are drawn and how many there are, and the rows carry
   * their numbers (`aria-rowindex`, `aria-posinset`).
   *
   * A change that is not a search, a filter, a sort or another event — an
   * editor opening or closing, a save, a read that drops a guest — holds the
   * guest across the stack's foot where it was; those four move the page
   * themselves, to the list's first row.
   */
  function WindowedReplies(p: { section: () => RsvpSection; layout: "table" | "blocks" }) {
    const table = p.layout === "table";
    // Read once: a panel that changes width without crossing the line keeps
    // these keys, and its rows are measured again where they are drawn.
    const panel = untrack(() => viewBar?.panelWidth()) ?? window.innerWidth;
    const dietaryChars = blockDietaryChars(panel);
    // One object per key while its reply is unchanged, so a read or a save
    // that hands back every row redraws only the rows it changed.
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
          // The same reply, read again: drawn as it was, by the same object.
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
      // A dietary answer can wrap a row taller than its parts say: fitted
      // from a screen of rows, not the first few.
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

    // The guest across the stack's foot, held where it was through any change
    // that is not one of the four that move the page themselves. Read before
    // the rows redraw, from the rows still where the reader saw them; put
    // back after, once the rows have. The guest is read in the effect's
    // first half, before the DOM is written for the change; the second half
    // runs after.
    let criteria = "";
    let hold: { key: string; top: number } | null = null;
    const holdPlace = (before: readonly ReplyItem[] | undefined) => {
      const now = `${query()}\n${filter()}\n${JSON.stringify(sort())}\n${p.section().event.id}`;
      const moving = now !== criteria;
      criteria = now;
      // A change made while one is still to be put back (a read that drops
      // a guest, then the editor on them closing) keeps the first place.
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

    // The table's row count for a screen reader: the head row, every guest,
    // and the editor's row while it is open. `Table` takes no attributes for
    // its `<table>`, so it is set on it here.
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
          // WebKit drops the role of a list styled without markers.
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

  /**
   * How many lines a guest's row draws beyond its name, for the size it is
   * cached under: the meta line when there is one (never for "New" alone,
   * which a badge read can add to a row already measured), and in the stacked
   * list (`dietaryChars` to a line) the household line and the lines the
   * dietary answer wraps to.
   */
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

  /** Where a row drawn near the screen sits in its list, and its ref. */
  interface RowAt {
    key: string;
    index: () => number | undefined;
    ref: (el: HTMLElement) => void;
  }

  /**
   * The wide layout: one table that scrolls with the page, its head row stuck
   * under the view bar at a fixed height (`--rsvp-head-h`).
   *
   * Fixed layout, so a search that removes rows never makes the browser measure
   * every remaining cell to size the columns again — auto layout does exactly
   * that on each keystroke. The widths below are what it reads instead: room
   * for the widest badge, button and heading in each column, with Dietary
   * taking what is left. The panel is never narrower than their sum and 7rem of
   * Dietary (`TABLE_MIN_REM`): below that the rows stack instead, because a
   * page-scrolling table is clipped, not scrolled.
   *
   * The head row sticks to the page, so the pinned heads paint the page's
   * ground and the rows passing under them never show through. A focused
   * control's scroll margin is the stuck stack's height, so the browser never
   * leaves focus under it. `body` draws the rows; without it, every row is
   * drawn in flow, as the outline drawn while the replies load is.
   */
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

  /** A guest's row of the table; `at` places it in the list drawn near the screen. */
  function guestRow(eventId: string, row: RsvpRow, at?: RowAt) {
    return (
      <tr
        ref={at?.ref}
        data-index={at?.index()}
        data-row-key={at?.key}
        aria-rowindex={at ? (at.index() ?? 0) + 2 : undefined}
        class="hover:[&>td]:bg-surface"
      >
        {/* A name holds its line and ends in an ellipsis: under fixed layout it
            can no longer widen its column. The household and the dietary
            answer may wrap, at words. */}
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

  /**
   * The narrow layout: each guest a row of three — the reply's mark, its word
   * under it, in a fixed column at the start; the name on one line, cut short,
   * with the household, whose plus-one and how they answered on a muted line
   * under it and the dietary answer under that; the button at the end — so
   * nothing scrolls sideways on a phone and a column of marks reads down the
   * list. The editor opens as a block under the guest it edits. Every row is
   * drawn: this is the outline drawn while the replies load, and
   * `WindowedReplies` draws the loaded list.
   */
  function renderBlocks(section: () => RsvpSection) {
    return (
      <ul aria-label={`Replies for ${section().event.name}`} class={BLOCK_FRAME}>
        <For each={section().visible()}>{(row) => guestBlock(section().event.id, row)}</For>
      </ul>
    );
  }

  /** A guest's block of the stacked list, its editor inside it while open. */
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

  /** The editor form body. `guest` names whoever the reply is being recorded
   *  for — the form reads the same whether or not they answered before. */
  function renderEditorForm(guest: { firstName: string; lastName: string }, target: EditTarget) {
    /** The stored dietary answer, which a save that leaves the fields alone keeps. */
    const storedDietary = formatDietaryCell(target.dietaryPresets, target.dietary);
    // Read with Save, so a keyboard or screen-reader user hears what a save
    // keeps where they decide, not only a sighted one.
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

        {/* The presets and the free text answer one question, so one legend
            names both, lettered as the Status label above them. `min-w-0`
            because a fieldset will not shrink below its content, and the
            inline presets are one long row that scrolls inside the panel. */}
        <Fieldset legend="Dietary requirements (optional)" class="min-w-0">
          <div class="flex flex-col gap-3">
            <div>
              {/* Inline on a narrow panel, where answering should be a tap,
                  behind a trigger on a wide one. The panel decides, not the
                  window: a narrow panel on a wide screen is still narrow. */}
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

            {/* Free text for whatever the vocabulary has no key for. Always
                shown here rather than behind an "Other" tick: an organiser is
                copying down a reply someone gave on the phone, so the box has
                to be ready for words they are already hearing. */}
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

        {/* Gated on the SAME condition the submit gate and the payload use.
            Gating visibility on the free text alone left a preset-only reply
            attested with no control on screen. Shown only once the answer is
            edited: an unedited one is kept as it was given, and needs no new
            attestation. */}
        <Show
          when={
            dietaryEdited(target) && (formDietary().trim().length > 0 || formPresets().length > 0)
          }
        >
          {/* A plus-one may never see the invite or the notice it links, so
              the organiser recording their answer is asked to pass on the
              privacy page the line names, which leads to the guests' notice.
              It is the box's note: outside the label, so it is no part of what
              the box attests or of its accessible name; a new tab, so the form
              keeps what was typed. */}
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
          {/* Both at the default size, so the two controls in this row are one
              height. */}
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

  /** The editor form wrapped in a full-width row, opened under the row it edits. */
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

  /** The same form as a block, under the guest block it edits. */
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
