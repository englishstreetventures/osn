import Button, { proseLinkClass } from "@cire/ui/button";
import { createSelected } from "@cire/ui/lib/selected";
import Skeleton from "@cire/ui/skeleton";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Input } from "@shared/ui/ui/input";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Popover, PopoverContent } from "@shared/ui/ui/popover";
import { Table, Td, Th } from "@shared/ui/ui/table";
import { Portal } from "@solidjs/web";
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onFlush,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { afterPaint } from "../lib/after-paint";
import { allAuthFirst, apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { basisFor, recordBasis } from "../lib/change-basis";
import {
  isChangeInProgress,
  isHeadMoved,
  HeadRefusedError,
  isPreviewExpired,
  loadHeadRevision,
  revisionOf,
} from "../lib/change-revision";
import {
  ensureEventsLoaded,
  type EventRow,
  eventsAccessor,
  hasCachedEvents,
  invalidateEvents,
} from "../lib/events-store";
import {
  createGuestEventDraft,
  type DraftFamily,
  type DraftGuest,
  EMAIL_ERROR,
} from "../lib/guest-event-draft";
import { guestListChanged } from "../lib/guest-list-changed";
import {
  ensureGuestsLoaded,
  guestsAccessor,
  hasCachedGuests,
  invalidateGuests,
  type OrganiserGuestRow,
} from "../lib/guests-store";
import {
  ensureHouseholdsLoaded,
  hasCachedHouseholds,
  householdsAccessor,
  invalidateHouseholds,
  type OrganiserHouseholdRow,
} from "../lib/households-store";
import { capacityMessage, type ImportErrorBody } from "../lib/import-errors";
import { createPanelFocus } from "../lib/popover-open";
import { CLEAR_OF_SAVE_BAR, saveBarHeight } from "../lib/save-bar";
import { haptic } from "../lib/touch-feedback";
import { registerUnsavedGuard } from "../lib/unsaved-guard";
import { createWindowList } from "../lib/window-list";
import { WINDOW_ROW, WindowedRows } from "../lib/windowed-rows";
import { IconButton } from "./ActionTip";
import ChangePreview, {
  type ApplyChangeBody,
  type ChangeChoice,
  type ChangePlan,
  type ClearedHalves,
} from "./ChangePreview";
import { Plus } from "./icons";
import SectionIntro from "./SectionIntro";
import { createCompact, holdUntilReady, ViewBar } from "./ViewBar";

/** Below this panel width the bar's controls show their icons alone, and a
 *  card's stuck header holds the household's name and nothing else. The same
 *  line as the shell's sub-tabs (`ModuleShell.tsx`). */
const NARROW_BAR_REM = 36;

/** The editor table's fixed columns, in rem: names, nickname, email, one per
 *  event, then the remove button. Shared by each card's table and its head
 *  strip, so the two line up. */
const COLUMNS = { first: 9, last: 9, nickname: 8, email: 14, event: 8, actions: 6.5 } as const;

const tableWidth = (events: number) =>
  `max(100%, ${
    COLUMNS.first +
    COLUMNS.last +
    COLUMNS.nickname +
    COLUMNS.email +
    COLUMNS.actions +
    COLUMNS.event * events
  }rem)`;

/**
 * The stuck stack a card's header sits under: the top bar and the view bar.
 * Set once, as `--edit-stack`, on the box round the cards: a card's header
 * sticks at it, a focused field's scroll margin counts from it, and the cards
 * drawn near the screen read where they meet the stack from it, so the three
 * cannot part.
 */
const EDIT_STACK_VAR = "[--edit-stack:calc(var(--chrome-h)+var(--bar-h,0px))]";

/** Where a focused field in a card's rows must stay below: the stuck stack,
 *  and the card's stuck header and head strip. */
const ROWS_SCROLL_MARGIN =
  "[&_:is(button,input,a)]:scroll-mt-[calc(var(--edit-stack)+var(--card-head-h)+var(--head-strip-h)+0.5rem)]";

/**
 * A card's height before it is drawn, per layout: its header, Add guest and
 * the 24px after it, plus each guest's row. Fitted to every card of the
 * 300-household test wedding (`tests/test-support/guests-300.ts`, five
 * events): a one-guest card is 230px wide and 276px narrow, each guest's row
 * 59px, and a row holding an address the guest gave 25px more. The list fits
 * its own numbers from the first cards it measures; these only stand in until
 * then.
 */
const CARD_GUESS = {
  wide: { fixed: 175, perPart: 61 },
  compact: { fixed: 221, perPart: 61 },
} as const;

/** A card's identity in the list drawn near the screen: the household's id,
 *  which holds across a reload, or, for one not saved yet, its draft key. */
const cardKey = (family: DraftFamily) => family.id ?? family.key;

/** Where to take focus in a card once it is drawn. */
type FocusPick = (card: HTMLElement) => HTMLElement | null;
/** A card waiting for focus, and what ends the list's wait for it. */
interface PendingFocus {
  key: string;
  pick: FocusPick;
  stop: AbortController;
}
interface PreviewResponse {
  changeId: string;
  plan: ChangePlan;
  warnings: string[];
  baseRevision: string;
  /** Set when the save removes every household; apply echoes it back. */
  clears: ClearedHalves | null;
  /** How many guest addresses the save sets on the organiser's word. Absent
   *  from an API older than addresses. */
  emailAttestations?: number;
}

/**
 * The Guests EDITOR (guest+event editor E5, §8). A household-grouped, inline-
 * editable list on top of the shared draft store: add/rename/delete households
 * and guests (id-preserving so a rename is an UPDATE, not remove+create), edit
 * nickname, and tick a per-guest × per-event attendance matrix. All edits are
 * local (no server round-trips while editing — the store gives in-session undo +
 * discard for free); Save posts the whole draft as DesiredState JSON to
 * `changes/preview`, shows the shared {@link ChangePreview} (diff + confirm-gated
 * impact warnings), then `changes/apply` on confirm, refetches, and toasts.
 *
 * Field-invalid drafts can't be submitted — the Save button disables and errors
 * render inline next to the offending row.
 */
export default function GuestsEditor(props: {
  weddingId: string;
  /** Drawn alone, outside the module shell: whether to draw the narrow bar
   *  and card headers. Inside the shell the panel's width decides. */
  compact?: boolean;
}) {
  const { authFetch } = useAuth();
  const store = createGuestEventDraft(untrack(cachedRows));
  /** The box that holds the rows. The unsaved-changes bar writes its height
   *  here, so a control focused behind the bar scrolls clear of it. */
  let rowsBox!: HTMLDivElement;
  const { compact } = createCompact(
    () => NARROW_BAR_REM,
    () => props.compact ?? false,
  );
  const ready = holdUntilReady();

  // ── Taking focus to a card ──────────────────────────────────────────────
  // The cards are drawn near the screen, so the one Add household or "Fix N
  // errors" means may not be in the page. Drawn, it takes focus at once, and
  // the browser brings the field on screen. Not drawn, it waits here: the
  // page moves to it, and focus is taken once the card is drawn and the page
  // has come to rest, so the browser's own scroll — which keeps a field
  // clear of the stack and the save bar — has the last word. The wait ends
  // when it is taken, when the host scrolls, presses or types meanwhile,
  // when the card leaves the list, and on a reload; however it ends, the
  // list stops reading the page for it.
  const [pendingFocus, setPendingFocus] = createSignal<PendingFocus | null>(null);
  /** The cards drawn near the screen, while they are. */
  let cards:
    | {
        drawn: (key: string) => HTMLElement | undefined;
        reveal: (key: string, signal: AbortSignal) => Promise<HTMLElement | undefined>;
      }
    | undefined;

  function focusCard(key: string, pick: FocusPick) {
    const drawn = cards?.drawn(key);
    if (drawn) {
      setPendingFocus(null);
      pick(drawn)?.focus();
      return;
    }
    const want = { key, pick, stop: new AbortController() };
    setPendingFocus(want);
    void takeUp(want);
  }

  async function takeUp(want: PendingFocus) {
    const card = await cards?.reveal(want.key, want.stop.signal);
    if (pendingFocus() !== want) return;
    setPendingFocus(null);
    if (card?.isConnected) want.pick(card)?.focus();
  }

  createEffect(pendingFocus, (want) => {
    if (!want) return;
    const drop = () => setPendingFocus(null);
    const kinds = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    for (const kind of kinds) {
      window.addEventListener(kind, drop, { capture: true, passive: true });
    }
    return () => {
      for (const kind of kinds) window.removeEventListener(kind, drop, { capture: true });
      want.stop.abort();
    };
  });
  // A wait whose card has left the draft ends.
  createEffect(
    () => {
      const want = pendingFocus();
      return want !== null && !store.draft.families.some((f) => cardKey(f) === want.key);
    },
    (gone) => {
      if (gone) setPendingFocus(null);
    },
  );

  /** Add a household at the end of the list, and hand focus to its name. */
  function addHousehold() {
    const key = store.addFamily();
    // Once the new household is drawn: the write shows on the next flush.
    onFlush(() =>
      focusCard(key, (card) =>
        card.querySelector<HTMLElement>("input[aria-label='Household name']"),
      ),
    );
  }

  // Each card's head strip follows its table's sideways scroll. One listener
  // for the whole editor, in the capture phase because `scroll` does not
  // bubble; it finds the strip from the box that scrolled. Where each card's
  // table was scrolled to is kept by card, so a card drawn again — after the
  // page took it out of the document — opens where it was left.
  const sideways = new Map<string, number>();
  function restoreSideways(row: HTMLElement) {
    const left = sideways.get(row.dataset.familyKey ?? "");
    if (left === undefined) return;
    const box = row.querySelector<HTMLElement>("[data-edit-card] section");
    const strip = row.querySelector<HTMLElement>("[data-head-strip]");
    if (box) box.scrollLeft = left;
    if (strip) strip.scrollLeft = left;
  }
  onSettled(() => {
    const follow = (event: Event) => {
      const box = event.target;
      if (!(box instanceof HTMLElement) || !box.matches("[data-edit-card] section")) return;
      const strip = box
        .closest("[data-edit-card]")
        ?.querySelector<HTMLElement>("[data-head-strip]");
      if (strip) strip.scrollLeft = box.scrollLeft;
      const key = box.closest<HTMLElement>("[data-family-key]")?.dataset.familyKey;
      if (key === undefined) return;
      if (box.scrollLeft > 0) sideways.set(key, box.scrollLeft);
      else sideways.delete(key);
    };
    document.addEventListener("scroll", follow, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", follow, { capture: true });
  });

  // Which event heads do not fit their column, read from the first card's
  // strip drawn: every strip has the same columns, so one answer serves all.
  // Those heads become buttons that show the whole name. Read again from
  // another card's once the one it was read from has left the page.
  const [clipped, setClipped] = createSignal<ReadonlySet<string>>(new Set());
  let firstStrip: HTMLElement | undefined;
  function measureHeads() {
    const strip = document.querySelector<HTMLElement>("[data-edit-card] [data-head-strip]");
    if (!strip) return;
    const next = new Set<string>();
    for (const label of strip.querySelectorAll<HTMLElement>("[data-event-head]")) {
      if (label.scrollWidth > label.clientWidth + 1) next.add(label.dataset.eventHead!);
    }
    const prev = clipped();
    if (next.size !== prev.size || [...next].some((k) => !prev.has(k))) setClipped(next);
    if (strip !== firstStrip) {
      firstStrip = strip;
      headObserver?.disconnect();
      headObserver = new ResizeObserver(measureHeads);
      headObserver.observe(strip);
    }
  }
  let headObserver: ResizeObserver | undefined;
  onCleanup(() => headObserver?.disconnect());
  // The words change width when the face arrives, the columns do not.
  onSettled(() => {
    void document.fonts?.ready.then(measureHeads);
  });

  // One popover for every cut-short head in every card: a head is a plain
  // button that opens it at itself, so a long event name on a 300-household
  // draft mounts one popover, not one per card. Its card stays drawn while it
  // is open, wherever the page goes.
  const [openHead, setOpenHead] = createSignal<{
    el: HTMLElement;
    name: string;
    key: string;
  } | null>(null);
  const shownHead = heldWhileClosing(openHead);
  // Each head button's key for `createSelected`, so a toggle re-runs only the
  // two buttons whose answer flips.
  const headKeys = new WeakMap<HTMLElement, number>();
  let headCount = 0;
  const headKey = (el: HTMLElement) => {
    let key = headKeys.get(el);
    if (key === undefined) headKeys.set(el, (key = ++headCount));
    return key;
  };
  const openHeadKey = createSelected(() => {
    const el = openHead()?.el;
    return el ? headKey(el) : null;
  });
  const isOpenHead = (el: HTMLElement | undefined) => el !== undefined && openHeadKey(headKey(el));
  function toggleHead(el: HTMLElement, name: string) {
    const key = el.closest<HTMLElement>("[data-family-key]")?.dataset.familyKey ?? "";
    setOpenHead((now) => (now?.el === el ? null : { el, name, key }));
  }

  /** What belongs to the cards as drawn, dropped when the draft is read
   *  again: the card waiting for focus, the open head, and each card's
   *  sideways scroll. */
  function dropCardState() {
    setPendingFocus(null);
    setOpenHead(null);
    sideways.clear();
  }
  // The popover is not modal, so Kobalte moves the focus neither into it as it
  // opens nor back to the head as it closes. A close the host made elsewhere —
  // a press or focus outside — leaves the focus where they took it.
  const headFocus = createPanelFocus(() => openHead() !== null, {
    trigger: () => shownHead()?.el,
    giveBack: () => shownHead()?.el.isConnected ?? false,
  });

  const [loadError, setLoadError] = createSignal<string | null>(null);
  createEffect(
    () => store.loaded() || loadError() !== null,
    (done) => {
      if (done) ready();
    },
  );
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  // Set when a save is refused because someone else's change landed after
  // this draft was loaded; offers to reload with the unsaved edits kept.
  const [stale, setStale] = createSignal(false);
  // What the last keep-edits reload could not keep, or wants checked.
  const [replayNotes, setReplayNotes] = createSignal<string[]>([]);
  const [preview, setPreview] = createSignal<PreviewResponse | null>(null);
  const shownPreview = heldWhileClosing(preview);

  const changesUrl = (op: string) => apiUrl(weddingPath(props.weddingId, `/changes/${op}`));

  /** Read the change head, then load events + guests + households and seed the
   *  draft at that head.
   *
   *  The head comes FIRST and the rows after it, fetched fresh: the shared
   *  caches may hold rows loaded long before, and a row a co-host committed in
   *  between would be missing from the draft while the head already counted it
   *  — the save would read it as a removal and the API could not tell. Dropping
   *  the cached rows here makes every row the draft sees at least as new as the
   *  head it sends back.
   *
   *  Households are read separately because the guest rows only describe
   *  households that HOLD a guest — see `buildDraft`. The draft-save posts the
   *  WHOLE DesiredState, so a slice that resolves without filling the cache (a
   *  generation-discarded load, e.g. an invalidate landing mid-fetch) must not
   *  fall back to `?? []` — that reads as "delete everything in this slice".
   *  The `!fresh` checks below throw instead, so the load error is surfaced
   *  rather than seeding an empty draft. */
  async function fetchRows(knownRevision?: string) {
    // After a save, the apply response already names the head its own commit
    // left, and it was read before the rows below are: no second request.
    const revision = knownRevision ?? (await loadHeadRevision(authFetch, props.weddingId));
    invalidateEvents(props.weddingId);
    invalidateGuests(props.weddingId);
    invalidateHouseholds(props.weddingId);
    const [events, guests, households] = await allAuthFirst([
      ensureEventsLoaded(props.weddingId, async () => {
        const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/events")));
        if (res.status === 401) {
          redirectToLogin();
          throw new Error("unauthenticated");
        }
        if (!res.ok) throw new Error("Failed to load events");
        return (await res.json()) as EventRow[];
      }).then((fresh) => {
        const rows = eventsAccessor(props.weddingId)();
        if (!fresh || rows == null) throw new Error("event slice unavailable");
        return rows;
      }),
      ensureGuestsLoaded(props.weddingId, async () => {
        const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/guests")));
        if (res.status === 401) {
          redirectToLogin();
          throw new Error("unauthenticated");
        }
        if (!res.ok) throw new Error("Failed to load guests");
        return (await res.json()) as OrganiserGuestRow[];
      }).then((fresh) => {
        const rows = guestsAccessor(props.weddingId)();
        if (!fresh || rows == null) throw new Error("guest slice unavailable");
        return rows;
      }),
      ensureHouseholdsLoaded(props.weddingId, async () => {
        const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/households")));
        if (res.status === 401) {
          redirectToLogin();
          throw new Error("unauthenticated");
        }
        if (!res.ok) throw new Error("Failed to load households");
        return (await res.json()) as OrganiserHouseholdRow[];
      }).then((fresh) => {
        const rows = householdsAccessor(props.weddingId)();
        if (!fresh || rows == null) throw new Error("household slice unavailable");
        return rows;
      }),
    ]);
    recordBasis(props.weddingId, revision, { events, guests, households });
    return { revision, events, guests, households };
  }

  /** The rows the shared caches hold, when they were read after a head this
   *  editor read and have not changed since (`change-basis.ts`): a draft built
   *  from them may carry that head, so a visit draws at once. */
  function cachedRows() {
    const events = eventsAccessor(props.weddingId)();
    const guests = guestsAccessor(props.weddingId)();
    const households = householdsAccessor(props.weddingId)();
    const revision = basisFor(props.weddingId, {
      events: { rows: events, fresh: hasCachedEvents(props.weddingId) },
      guests: { rows: guests, fresh: hasCachedGuests(props.weddingId) },
      households: { rows: households, fresh: hasCachedHouseholds(props.weddingId) },
    });
    return revision && events && guests && households
      ? { revision, events, guests, households }
      : null;
  }

  async function loadInto(knownRevision?: string) {
    const rows = await fetchRows(knownRevision);
    dropCardState();
    store.load(rows.events, rows.guests, rows.households, rows.revision);
  }

  /** Reload the rows after someone else's change and put the organiser's
   *  unsaved edits back on top, so the next save is built on the new head. */
  async function handleKeepEdits() {
    setSaveError(null);
    setBusy(true);
    try {
      const rows = await fetchRows();
      dropCardState();
      setReplayNotes(store.rebase(rows.events, rows.guests, rows.households, rows.revision));
      setStale(false);
      haptic("commit");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setSaveError("Could not reload the guest list. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // Drawn at once from the caches when they hold rows read after a head, then
  // checked against the head once drawn. The check acts only on the draft it
  // started from: a save or a reload that moved the draft's head meanwhile, or
  // one still running, owns the draft. Moved by someone else's change, an
  // edited draft says it is stale. An untouched one reloads with Save held
  // until the rows land, and edits made meanwhile go back on top of the new
  // rows as "Reload and keep my edits" puts them; the rows are drawn again, so
  // a field being typed in loses focus.
  // The draft was seeded from them as it was made.
  const cached = untrack(store.loaded);
  let gone = false;
  onCleanup(() => {
    gone = true;
  });
  async function checkHead() {
    const from = store.baseRevision();
    try {
      const head = await loadHeadRevision(authFetch, props.weddingId);
      if (gone || busy() || from === null || store.baseRevision() !== from || head === from) {
        return;
      }
      if (store.dirty()) {
        setStale(true);
        setSaveError("Someone else changed the guest list since you opened the editor.");
        return;
      }
      setBusy(true);
      try {
        const rows = await fetchRows(head);
        if (gone) return;
        dropCardState();
        if (store.dirty()) {
          setReplayNotes(store.rebase(rows.events, rows.guests, rows.households, rows.revision));
        } else store.load(rows.events, rows.guests, rows.households, rows.revision);
      } finally {
        setBusy(false);
      }
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      // Refused: this seat may no longer edit, so the rows drawn from the
      // cache stop being shown. Any other failure leaves the draft as drawn:
      // a save still carries its head.
      if (err instanceof HeadRefusedError && !gone) {
        store.reset();
        setLoadError(
          "You can no longer edit the guest list. Reload the page to see your current access.",
        );
      }
    }
  }

  onSettled(() => {
    // A dirty draft is guarded twice: the dashboard's SPA navigation asks before
    // switching module/tab (unsaved-guard), and the browser asks on tab close /
    // reload. Without this, every unsaved edit — including a deletion — was
    // dropped silently by a stray sidebar click, which reads exactly like "the
    // guest I deleted came back".
    const unregister = registerUnsavedGuard(() => store.dirty());
    void (async () => {
      if (cached) {
        afterPaint(() => void checkHead());
        return;
      }
      try {
        await loadInto();
      } catch (err) {
        if (isAuthExpired(err)) return redirectToLogin();
        setLoadError("Could not load the guest list. Is the API running?");
      }
    })();
    return unregister;
  });

  // The beforeunload listener exists ONLY while dirty — a persistently
  // registered one makes the page ineligible for the back/forward cache in
  // Firefox/Safari even with a clean draft (same rule as the invite builder).
  createEffect(store.dirty, (dirty) => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  });

  // The draft's event list drives the attendance-matrix columns.
  const eventColumns = () => store.draft.events;

  /** Field errors indexed by the offending row's draft key, for inline display. */
  const errorsByKey = createMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of store.errors()) {
      const list = map.get(e.key) ?? [];
      list.push(e.message);
      map.set(e.key, list);
    }
    return map;
  });

  const hasErrors = () => store.errors().length > 0;

  // Whether any error sits on a card — a household's or a guest's — rather
  // than on an event, which this editor does not show. Only then is there a
  // field for "Fix N errors" to take the host to.
  const eventKeys = createMemo(() => new Set(store.draft.events.map((e) => e.key)));
  const errorsOnCards = () => store.errors().some((e) => !eventKeys().has(e.key));

  /** Take focus to the first error on a card, in list order: the household's
   *  name, or the guest's field — the Email field when the address is all
   *  that is wrong, otherwise the first field marked invalid. */
  function fixFirstError() {
    const errors = errorsByKey();
    for (const family of store.draft.families) {
      const guest = errors.has(family.key)
        ? undefined
        : family.guests.find((g) => errors.has(g.key));
      if (!errors.has(family.key) && !guest) continue;
      const emailOnly =
        guest !== undefined && errors.get(guest.key)!.every((m) => m === EMAIL_ERROR);
      const guestKey = guest?.key;
      focusCard(cardKey(family), (card) => {
        const scope = guestKey ? card.querySelector(`tr[data-guest-key="${guestKey}"]`) : card;
        return (
          (emailOnly
            ? scope?.querySelector<HTMLElement>("input[type=email][aria-invalid='true']")
            : null) ??
          scope?.querySelector<HTMLElement>("[aria-invalid='true']") ??
          null
        );
      });
      return;
    }
  }

  /**
   * The cards, drawn near the screen (`lib/window-list.ts`, DESIGN.md §Long
   * lists draw near the screen): a box as tall as every card, with those near
   * the screen drawn at their places, 24px apart. A card whose cut-short head
   * has the popover open stays drawn wherever the page goes. The list is
   * drawn within the update that adds its first household, so it is in place
   * before Add household asks it for the new card. A card the host edits
   * grows or shrinks at its foot, and a household put back or taken away
   * above them leaves the card they are reading where it was. A line for a
   * screen reader says which are drawn and that there are more.
   */
  function WindowedCards() {
    const windowed = createWindowList<DraftFamily>({
      items: () => store.draft.families,
      key: cardKey,
      parts: (family) => family.guests.length,
      layout: () => (compact() ? "compact" : "wide"),
      guess: (name) => (name === "compact" ? CARD_GUESS.compact : CARD_GUESS.wide),
      pins: () => {
        const head = shownHead()?.key;
        return head ? [head] : [];
      },
      stack: "var(--edit-stack)",
      overscan: 2,
      inPlace: true,
      onRowAdded: restoreSideways,
    });
    let box: HTMLElement | undefined;
    const handle = {
      drawn: (key: string) =>
        [...(box?.children ?? [])].find(
          (el): el is HTMLElement =>
            el instanceof HTMLElement && el.dataset.familyKey === key && el.isConnected,
        ),
      reveal: (key: string, signal: AbortSignal) => {
        const index = store.draft.families.findIndex((f) => cardKey(f) === key);
        return index === -1
          ? Promise.resolve(undefined)
          : windowed.reveal(index, 0, { settle: true, signal });
      },
    };
    cards = handle;
    onCleanup(() => {
      if (cards === handle) cards = undefined;
    });
    return (
      <WindowedRows
        list={windowed}
        noun="households"
        ref={(el) => {
          box = el;
        }}
        data-edit-rows=""
      >
        {(family) => {
          const measure = windowed.row(family);
          return (
            <div
              ref={(el) => {
                measure(el);
                // The strip the heads were read from may have left with its
                // card: read them from one in the page.
                queueMicrotask(() => {
                  if (!firstStrip?.isConnected) measureHeads();
                });
              }}
              data-index={windowed.place(family)?.index}
              data-family-key={cardKey(family)}
              class={`${WINDOW_ROW}${
                windowed.place(family)?.index === store.draft.families.length - 1 ? "" : " pb-6"
              }`}
              style={{ top: `${windowed.place(family)?.top ?? 0}px` }}
            >
              <FamilyCard
                family={family}
                events={eventColumns()}
                errorsByKey={errorsByKey()}
                store={store}
                compact={compact}
                clipped={clipped}
                onHead={toggleHead}
                isOpenHead={isOpenHead}
              />
            </div>
          );
        }}
      </WindowedRows>
    );
  }

  async function handleSave() {
    if (hasErrors() || !store.dirty()) return;
    setSaveError(null);
    setBusy(true);
    try {
      const res = await authFetch(changesUrl("preview"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `scope: "guests"`: this editor never changes the schedule, so its save
        // carries no authority over it — the events ride along only so the
        // attendance columns can name them.
        body: JSON.stringify({
          desiredState: store.toWire("guests"),
          scope: "guests",
          removeManual: true,
          baseRevision: store.baseRevision(),
        }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        if (res.status === 409 && body.reason === "stale_draft") {
          setStale(true);
          throw new Error("Someone else changed the guest list since you opened the editor.");
        }
        throw new Error(body.error ?? `Preview failed (${res.status})`);
      }
      setPreview((await res.json()) as PreviewResponse);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setSaveError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setBusy(false);
    }
  }

  /** The apply body: the change, the counts a clear needs echoed back, and
   *  the address attestation once ticked. */
  function applyBody(p: PreviewResponse, choice: ChangeChoice): ApplyChangeBody {
    const body: ApplyChangeBody = { changeId: p.changeId };
    if (p.clears) body.confirmClears = p.clears;
    if (choice.emailAttestation !== undefined) body.emailAttestation = choice.emailAttestation;
    return body;
  }

  async function handleApply(choice: ChangeChoice) {
    const p = preview();
    if (!p) return;
    setSaveError(null);
    setBusy(true);
    try {
      const res = await authFetch(changesUrl("apply"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Removing every household is applied only with the count the preview
        // showed echoed back.
        body: JSON.stringify(applyBody(p, choice)),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as ImportErrorBody;
        // 409 = a co-host applied in between; the previewed diff is stale, so
        // the modal is dismissed — re-confirming it could only 409 again, and
        // the error itself renders in the sticky bar the modal was covering.
        // Another save still being written, or a preview too old to apply, are
        // the 409s that are not stale: say so, since the same edit will save
        // once that change finishes, or from a fresh preview.
        if (res.status === 409) {
          setPreview(null);
          if (isHeadMoved(body)) {
            setStale(true);
            throw new Error("Someone else changed the guest list since you opened the editor.");
          }
          if (isPreviewExpired(body)) {
            throw new Error(
              "This preview has expired. Press Save changes to preview your edits again.",
            );
          }
          throw new Error(
            isChangeInProgress(body) && body.error
              ? body.error
              : "The guest list changed elsewhere. Re-open Save to preview afresh.",
          );
        }
        // 402 = the save would take the wedding past its tier's guest cap.
        // Refused while writing, its first batches are saved and the head has
        // moved: the preview is spent and the draft stale, as with a 409
        // head_moved, and the shared guest and household caches lack what was
        // saved. A guests save writes no event row, so the events cache holds.
        // Refused before writing, nothing was saved and the modal stays, since
        // the same preview applies after an upgrade.
        if (res.status === 402) {
          if (isHeadMoved(body)) {
            setPreview(null);
            setStale(true);
            invalidateGuests(props.weddingId);
            invalidateHouseholds(props.weddingId);
            guestListChanged(props.weddingId);
          }
          throw new Error(capacityMessage(body, "editor"));
        }
        throw new Error(body.error ?? `Apply failed (${res.status})`);
      }
      const applied: unknown = await res.json().catch(() => null);
      // The roster changed — drop the caches, refetch, and re-seed the draft so
      // the editor reflects server-assigned ids (new households/guests) and the
      // baseline resets (dirty ⇒ false).
      invalidateGuests(props.weddingId);
      invalidateEvents(props.weddingId);
      invalidateHouseholds(props.weddingId);
      guestListChanged(props.weddingId);
      setPreview(null);
      try {
        await loadInto(revisionOf(applied));
        store.commit();
        setStale(false);
        setReplayNotes([]);
      } catch (err) {
        // The save went through, so the draft describes rows the server has
        // since given ids the draft never received: saving it again would post
        // every new household as new a second time, and the server would
        // remove and re-create them under fresh claim codes. So the draft is dropped — before
        // any redirect too, since the tab-close guard would otherwise hold a
        // dirty draft open — and the editor stays shut until it reloads.
        store.reset();
        if (isAuthExpired(err)) return redirectToLogin();
        setLoadError("Saved, but the editor could not reload. Refresh to continue.");
        return;
      }
      haptic("commit");
      toast.success("Guest list saved");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setSaveError(err instanceof Error ? err.message : "Apply failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="flex flex-col gap-8 pb-24">
      <SectionIntro title="Edit households & guests" />

      {/* Add household, in the view bar beside the mode switch, so it is to
          hand however far down the list the host is. 28px, the height of the
          search box the Households tab puts in the same place: a bar's action
          is the height of its filters (DESIGN.md §4, "One form-field height"). */}
      <Show when={store.loaded()}>
        <ViewBar slot="end">
          <Show
            when={compact()}
            fallback={
              <Button variant="outline" size="sm" class="shrink-0" onClick={addHousehold}>
                <Plus aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
                Add household
              </Button>
            }
          >
            <IconButton variant="bar" size="icon" label="Add household" onClick={addHousehold}>
              <Plus aria-hidden="true" strokeWidth={1.75} class="size-4" />
            </IconButton>
          </Show>
        </ViewBar>
      </Show>

      <Show when={loadError()}>
        <Notice tone="danger" alert>
          {loadError()}
        </Notice>
      </Show>

      <Show when={replayNotes().length > 0}>
        <Notice tone="warn" alert>
          <p>Your edits are back on top of the latest guest list. Check these before saving:</p>
          <ul class="mt-2 list-disc pl-5">
            <For each={replayNotes()}>{(note) => <li>{note}</li>}</For>
          </ul>
        </Notice>
      </Show>

      {/* Busy while the first read is out: it holds the placeholders and what
          replaces them, never a form or the heading. Hidden when empty, so it
          adds no gap. */}
      <div
        ref={rowsBox}
        class={`flex flex-col gap-8 empty:hidden ${EDIT_STACK_VAR} ${CLEAR_OF_SAVE_BAR}`}
        aria-busy={!store.loaded() && !loadError() ? "true" : undefined}
      >
        <Show when={!store.loaded() && !loadError()}>
          {/* Household cards at the height and spacing a loaded card draws
            (DESIGN.md §4, Skeletons). */}
          <div class="flex flex-col gap-6">
            <For each={[1, 2, 3]}>{() => <Skeleton class="h-58" />}</For>
          </div>
        </Show>

        <Show when={store.loaded()}>
          <Show
            when={store.draft.families.length > 0}
            fallback={
              <EmptyState
                title="No households yet"
                description="Add a household to start building your guest list."
                action={
                  <Button variant="outline" size="sm" onClick={addHousehold}>
                    Add household
                  </Button>
                }
              />
            }
          >
            <WindowedCards />
          </Show>
        </Show>
      </div>

      {/* The cut-short heads' one popover, at whichever head was pressed. It
          goes when that head does — a card removed, or its column grown to
          fit — rather than stay open over nothing. */}
      <Popover
        open={openHead() !== null}
        onOpenChange={(open) => {
          if (!open) setOpenHead(null);
        }}
        anchorRef={() => openHead()?.el}
        getAnchorRect={(anchor) => {
          if (anchor && !anchor.isConnected) queueMicrotask(() => setOpenHead(null));
          return anchor?.getBoundingClientRect();
        }}
        placement="bottom"
      >
        <PopoverContent
          ref={headFocus.panel}
          aria-label={`Event: ${shownHead()?.name ?? ""}`}
          onInteractOutside={(e) => {
            // A second press on the open head closes it through its own click.
            if (openHead()?.el.contains(e.target as Node)) e.preventDefault();
            else headFocus.onInteractOutside();
          }}
        >
          {shownHead()?.name}
        </PopoverContent>
      </Popover>

      {/* Preview modal (the shared ChangePreview) — shown after a successful
          preview, gates the apply. */}
      {/* Was a `fixed inset-0 z-50` scrim in a `<Portal>`, portalled because the
          dashboard shell sets `container-type` on its layout boxes, which brings
          `contain: layout` and makes them the containing block for
          `position: fixed` descendants. A top-layer dialog is outside every
          stacking context, so there is nothing to escape and nothing to portal
          past — and it brings the focus trap and Escape this never had.

          `heldWhileClosing` because the body cannot render without a plan, and
          confirming sets `preview()` null: without it the modal would fade out
          as an empty box. */}
      <Modal
        open={preview() !== null}
        onClose={() => setPreview(null)}
        label="Review changes before applying"
        class="w-full max-w-lg overflow-y-auto"
      >
        <Show when={shownPreview()}>
          {(p) => (
            <>
              <ChangePreview
                plan={p().plan}
                warnings={p().warnings}
                clears={p().clears}
                emailAttestations={p().emailAttestations ?? 0}
                busy={busy()}
                confirmLabel="Confirm & save"
                onConfirm={(choice) => void handleApply(choice)}
                onCancel={() => setPreview(null)}
              />
              {/* An apply error has to render HERE as well as in the sticky
                  bar: the bar sits behind this dialog, so a failed apply
                  otherwise looked like nothing happened at all. */}
              <Show when={saveError()}>
                <Notice tone="danger" alert class="mt-4">
                  {saveError()}
                </Notice>
              </Show>
            </>
          )}
        </Show>
      </Modal>

      {/* Sticky unsaved-changes bar (§8) — only while dirty. */}
      <Show when={store.loaded() && store.dirty()}>
        {(_shown) => {
          const saveBar = saveBarHeight(() => rowsBox);
          // Portalled for the same containment reason as the preview modal
          // above — a `fixed` bar inside a `container-type` box pins to that
          // box, not the viewport, so it would ride inside the panel instead
          // of the window.
          return (
            <Portal>
              <div
                ref={saveBar}
                class="border-border bg-surface/95 bar-rise fixed inset-x-0 bottom-(--foot-h) z-40 border-t backdrop-blur"
              >
                <div class="page-frame flex flex-wrap items-center justify-between gap-3 py-3">
                  <span class="font-body text-text-muted text-ui-sm">
                    {/* With an error on a card, "Fix N errors" is the way to it: a
                    button in the line's own ink that takes focus to the first,
                    wherever it is in the list — the page draws only the cards
                    near the screen, so find in page cannot. */}
                    <Show when={hasErrors()} fallback="You have unsaved changes.">
                      <span class="text-error">
                        <Show
                          when={errorsOnCards()}
                          fallback={
                            <>
                              Fix {store.errors().length}{" "}
                              {store.errors().length === 1 ? "error" : "errors"} before saving.
                            </>
                          }
                        >
                          <button
                            type="button"
                            class={proseLinkClass({ tone: "danger" })}
                            onClick={fixFirstError}
                          >
                            Fix {store.errors().length}{" "}
                            {store.errors().length === 1 ? "error" : "errors"}
                          </button>{" "}
                          before saving.
                        </Show>
                      </span>
                    </Show>
                  </span>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() => {
                        haptic("step");
                        store.undo();
                      }}
                      disabled={!store.canUndo() || busy()}
                    >
                      Undo
                    </Button>
                    {/* Danger, where the card's "Delete household" is quiet: this
                    one throws away every unsaved edit at once and there is no
                    preview between the click and the loss. */}
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        haptic("dismiss");
                        store.discard();
                        setReplayNotes([]);
                      }}
                      disabled={busy()}
                    >
                      Discard changes
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleSave()}
                      disabled={busy() || hasErrors()}
                    >
                      {busy() ? "Working…" : "Save changes"}
                    </Button>
                  </div>
                </div>
                {/* The bar's own error, in its own box rather than a full-bleed
                strip: the strip shared the bar's background and read as part of
                the chrome instead of as something that just failed. */}
                <Show when={saveError()}>
                  <div class="page-frame pb-3">
                    <Notice tone="danger" alert>
                      <p>{saveError()}</p>
                      <Show when={stale()}>
                        <Button
                          class="mt-3"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleKeepEdits()}
                          disabled={busy()}
                        >
                          Reload and keep my edits
                        </Button>
                      </Show>
                    </Notice>
                  </div>
                </Show>
              </div>
            </Portal>
          );
        }}
      </Show>
    </div>
  );
}

/** The ground a card sits on — `bg-surface/30` over the page — as one opaque
 *  paint, for the card's stuck header, which rows scroll beneath. */
const CARD_GROUND =
  "bg-bg bg-[image:linear-gradient(color-mix(in_oklab,var(--color-surface)_30%,transparent),color-mix(in_oklab,var(--color-surface)_30%,transparent))]";

/** The column widths, one `<col>` each, for a card's table and its strip. */
function EditorColumns(props: { events: { key: string }[] }) {
  return (
    <colgroup>
      <col style={{ width: `${COLUMNS.first}rem` }} />
      <col style={{ width: `${COLUMNS.last}rem` }} />
      <col style={{ width: `${COLUMNS.nickname}rem` }} />
      <col style={{ width: `${COLUMNS.email}rem` }} />
      <For each={props.events}>{() => <col style={{ width: `${COLUMNS.event}rem` }} />}</For>
      <col style={{ width: `${COLUMNS.actions}rem` }} />
    </colgroup>
  );
}

/** An event head cut short by its column: a button that opens the whole name
 *  in the editor's one popover. Dotted underline, the portal's mark for "there
 *  is more here".
 *
 *  No spread on the button: Solid sets a plain `ref` after a spread, and the
 *  spread reads `aria-expanded` at once, so the head would ask about no
 *  element and never be asked again. */
function ClippedHead(props: {
  eventHead: string;
  label: string;
  name: string;
  onHead: (el: HTMLElement, name: string) => void;
  isOpenHead: (el: HTMLElement | undefined) => boolean;
}) {
  let el: HTMLButtonElement | undefined;
  return (
    <button
      ref={el}
      type="button"
      data-event-head={props.eventHead}
      aria-label={props.label}
      aria-haspopup="dialog"
      aria-expanded={props.isOpenHead(el) ? "true" : "false"}
      onClick={(e) => props.onHead(e.currentTarget, props.name)}
      class="block w-full truncate uppercase underline decoration-dotted underline-offset-4"
    >
      {props.name}
    </button>
  );
}

const STRIP_HEAD =
  "font-body text-gold-ink text-ui-xs tracking-ui-wider h-(--head-strip-h) px-4 py-0 align-middle font-normal whitespace-nowrap uppercase";

/**
 * One editable household card: its header — the name field, the claim code
 * and delete, then the column heads — and its guests as rows in a per-guest ×
 * per-event attendance matrix, plus an "Add guest" action.
 *
 * The header sticks under the view bar while the card is on screen and lets
 * go at its end; it paints the card's ground opaque, so the rows pass beneath.
 * Its column heads are a copy of the table's in a table of their own with the
 * same columns, kept level with the rows as the table scrolls sideways (the
 * editor's one scroll listener). The table's own heads stay for assistive
 * technology, their words hidden and their row given no height.
 */
function FamilyCard(props: {
  family: DraftFamily;
  events: { key: string; name: string }[];
  errorsByKey: Map<string, string[]>;
  store: ReturnType<typeof createGuestEventDraft>;
  compact: Accessor<boolean>;
  clipped: Accessor<ReadonlySet<string>>;
  onHead: (el: HTMLElement, name: string) => void;
  isOpenHead: (el: HTMLElement | undefined) => boolean;
}) {
  const famErrors = () => props.errorsByKey.get(props.family.key) ?? [];
  const width = () => tableWidth(props.events.length);
  const eventName = (evt: { name: string }) => evt.name || "Untitled event";

  const code = () => (
    <Show
      when={props.family.publicId}
      fallback={
        <Chip variant="outline" tone="accent">
          New — code minted on save
        </Chip>
      }
    >
      <span
        class="text-text-muted text-ui-xs font-ui-mono shrink-0"
        title="This household's claim code — deleting the household disables it."
      >
        {props.family.publicId}
      </span>
    </Show>
  );

  // Quiet, not danger: nothing is destroyed on this click. It marks the
  // household for removal, and `ChangePreview` spells out the cost before
  // anything is applied. A red button per card would shout louder than what
  // the button does.
  const remove = () => (
    <Button
      variant="quiet"
      size="form"
      class="shrink-0"
      onClick={() => props.store.removeFamily(props.family.key)}
      title="Delete this household. Its claim code is disabled and any RSVPs are discarded — you'll confirm the impact before it's applied."
    >
      Delete household
    </Button>
  );

  return (
    <div
      // Drawn by hand, not `cardClass`: the stuck head sits flush with the top edge, and no padding step leaves the top at 0.
      data-edit-card
      class="border-border bg-surface/30 rounded-ui-lg flex flex-col overflow-clip border px-4 pb-4"
      style={{ "--edit-table-w": width() }}
    >
      <div
        data-card-head
        class={`border-border sticky top-(--edit-stack) z-10 -mx-4 border-b px-4 ${CARD_GROUND}`}
      >
        {/* One fixed-height row. On a narrow panel it holds the name alone,
            its label carried by the field itself; the code and delete move
            under the header. */}
        <div class="flex h-(--card-head-h) items-center gap-3">
          <Show when={!props.compact()}>
            <span
              aria-hidden="true"
              class="font-body text-text-muted text-ui-xs tracking-ui-widest shrink-0 uppercase"
            >
              Household
            </span>
          </Show>
          <Input
            size="form-compact"
            value={props.family.familyName}
            aria-label="Household name"
            placeholder="Household name"
            aria-invalid={famErrors().length > 0 ? "true" : "false"}
            onInput={(e) => props.store.renameFamily(props.family.key, e.currentTarget.value)}
            class="min-w-0 flex-1"
          />
          <Show when={!props.compact()}>
            {code()}
            {remove()}
          </Show>
        </div>
        {/* The column heads, for the eye; the table below names its own for
            assistive technology, so the strip is no table to it and its words
            are hidden. An event name too long for its column is cut short
            here, and becomes a button that shows the whole name — by touch or
            keyboard, not hover alone. Scrolled to match the table by the
            editor. */}
        <div data-head-strip class="-mx-4 overflow-hidden">
          <table
            role="presentation"
            class="table-fixed border-separate border-spacing-0 text-left"
            style={{ width: width() }}
          >
            <EditorColumns events={props.events} />
            <thead>
              <tr>
                <th class={STRIP_HEAD}>
                  <span aria-hidden="true">First name</span>
                </th>
                <th class={STRIP_HEAD}>
                  <span aria-hidden="true">Last name</span>
                </th>
                <th class={STRIP_HEAD}>
                  <span aria-hidden="true">Nickname</span>
                </th>
                <th class={STRIP_HEAD}>
                  <span aria-hidden="true">Email</span>
                </th>
                <For each={props.events}>
                  {(evt) => (
                    <th class={`${STRIP_HEAD} text-center`}>
                      <Show
                        when={props.clipped().has(evt.key)}
                        fallback={
                          <span aria-hidden="true" data-event-head={evt.key} class="block truncate">
                            {eventName(evt)}
                          </span>
                        }
                      >
                        <ClippedHead
                          eventHead={evt.key}
                          label={`Event: ${eventName(evt)}`}
                          name={eventName(evt)}
                          onHead={props.onHead}
                          isOpenHead={props.isOpenHead}
                        />
                      </Show>
                    </th>
                  )}
                </For>
                <th class={STRIP_HEAD} aria-hidden="true">
                  {/* The remove buttons' column has no head. */}
                </th>
              </tr>
            </thead>
          </table>
        </div>
      </div>

      <Show when={props.compact()}>
        <div class="flex flex-wrap items-center justify-between gap-3 pt-3">
          {code()}
          {remove()}
        </div>
      </Show>

      <For each={famErrors()}>{(msg) => <p class="text-error text-ui-sm pt-2">{msg}</p>}</For>

      {/* The shared `Table`, which also makes the sideways scroll reachable from
          a keyboard — this is the one table in the portal that grows a column
          per event, so it scrolls in its own box at any width. */}
      <Table
        label={`Guests in ${props.family.familyName || "this household"}`}
        frame="none"
        class={`-mx-4 [&>table]:w-(--edit-table-w) [&>table]:table-fixed ${ROWS_SCROLL_MARGIN}`}
      >
        <EditorColumns events={props.events} />
        {/* The real heads: in the table's layout, their words hidden and the
            row given no height. The strip above is what the eye reads. */}
        <thead>
          <tr>
            <Th srOnly>First name</Th>
            <Th srOnly>Last name</Th>
            <Th srOnly>Nickname</Th>
            <Th srOnly>Email</Th>
            <For each={props.events}>
              {(evt) => (
                <Th align="center" srOnly>
                  {eventName(evt)}
                </Th>
              )}
            </For>
            <Th srOnly>Actions</Th>
          </tr>
        </thead>
        <tbody>
          <For each={props.family.guests}>
            {(guest) => (
              <GuestRow
                guest={guest}
                events={props.events}
                errors={props.errorsByKey.get(guest.key) ?? []}
                store={props.store}
              />
            )}
          </For>
        </tbody>
      </Table>

      {/* A household CAN legitimately hold no guests — one added but not yet
          filled in, or emptied by an earlier save. It stays in the list (and
          keeps its claim code) until it is deleted on purpose, so say so rather
          than rendering a bare header row. */}
      <Show when={props.family.guests.length === 0}>
        <p class="font-body text-text-muted text-ui-sm pt-3">
          No guests in this household yet — its invite code won’t show anyone.
        </p>
      </Show>

      <Button
        variant="outline"
        size="form"
        class="mt-4 self-start"
        onClick={() => props.store.addGuest(props.family.key)}
      >
        Add guest
      </Button>
    </div>
  );
}

/**
 * A guest's address in the editor. The organiser types one for a guest who
 * has none, or changes one an organiser added; saving asks them to confirm
 * the guest agreed. An address the guest gave themselves on the invite is
 * theirs: it shows as text with Remove, never as a field, and a removal can be
 * undone until the save. With no `email` on the draft row (an API older than
 * addresses) the cell is empty and the draft sends nothing.
 */
function GuestEmailCell(props: {
  guest: DraftGuest;
  store: ReturnType<typeof createGuestEventDraft>;
  /** The row's address is not one address. */
  invalid: boolean;
  /** The id of the row's error list, when it has one. */
  describedBy: string | undefined;
}) {
  const guestsOwn = () => props.guest.emailSource === "guest" && Boolean(props.guest.emailLoaded);
  return (
    <Show when={props.guest.email !== undefined}>
      <Show
        when={guestsOwn()}
        fallback={
          <Input
            size="form-compact"
            type="email"
            autocomplete="off"
            value={props.guest.email ?? ""}
            aria-label="Email"
            aria-invalid={props.invalid ? "true" : "false"}
            aria-describedby={props.describedBy}
            placeholder="—"
            onInput={(e) =>
              props.store.updateGuest(props.guest.key, { email: e.currentTarget.value })
            }
          />
        }
      >
        <Show
          when={(props.guest.email ?? "").length > 0}
          fallback={
            <span class="text-text-muted text-ui-sm flex flex-wrap items-center gap-x-2">
              Removed on save
              <Button
                variant="bare"
                size="sm"
                type="button"
                onClick={() =>
                  props.store.updateGuest(props.guest.key, { email: props.guest.emailLoaded ?? "" })
                }
                aria-label={`Keep ${props.guest.firstName || "the guest"}’s email address`}
              >
                Undo
              </Button>
            </span>
          }
        >
          <span class="text-ui-sm flex flex-wrap items-center gap-x-2">
            <span class="text-text break-all">{props.guest.email}</span>
            <span class="text-text-muted">added by the guest</span>
            <Button
              variant="bareDanger"
              size="sm"
              type="button"
              onClick={() => props.store.updateGuest(props.guest.key, { email: "" })}
              aria-label={`Remove ${props.guest.firstName || "the guest"}’s email address`}
            >
              Remove email
            </Button>
          </span>
        </Show>
      </Show>
    </Show>
  );
}

/** One guest row: editable name/nickname fields + an attendance checkbox per
 *  event column + a delete action. */
function GuestRow(props: {
  guest: DraftGuest;
  events: { key: string; name: string }[];
  errors: string[];
  store: ReturnType<typeof createGuestEventDraft>;
}) {
  const errorsId = createUniqueId();
  return (
    <>
      <tr data-guest-key={props.guest.key} class="hover:[&>td]:bg-surface/50">
        <Td>
          {/* No `Field` around these: the column heading names the control, so a
              visible label per cell would repeat it 200 times down the page.
              `aria-label` carries the name instead. */}
          <Input
            size="form-compact"
            value={props.guest.firstName}
            aria-label="First name"
            aria-invalid={props.errors.length > 0 ? "true" : "false"}
            onInput={(e) =>
              props.store.updateGuest(props.guest.key, { firstName: e.currentTarget.value })
            }
          />
        </Td>
        <Td>
          <Input
            size="form-compact"
            value={props.guest.lastName}
            aria-label="Last name"
            onInput={(e) =>
              props.store.updateGuest(props.guest.key, { lastName: e.currentTarget.value })
            }
          />
        </Td>
        <Td>
          {/* The muted text colour is gone on purpose: it set `color`, which
              `Input` also sets, and two utilities on one property resolve by
              stylesheet order rather than by class order. The em-dash
              placeholder already says the field is optional. */}
          <Input
            size="form-compact"
            value={props.guest.nickname ?? ""}
            aria-label="Nickname"
            placeholder="—"
            onInput={(e) =>
              props.store.updateGuest(props.guest.key, {
                nickname: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
              })
            }
          />
        </Td>
        <Td>
          <GuestEmailCell
            guest={props.guest}
            store={props.store}
            invalid={props.errors.includes(EMAIL_ERROR)}
            describedBy={props.errors.length > 0 ? errorsId : undefined}
          />
        </Td>
        <For each={props.events}>
          {(evt) => (
            <Td align="center">
              <Checkbox
                box="native"
                size="sm"
                class="items-center"
                checked={props.guest.eventKeys.includes(evt.key)}
                aria-label={`${props.guest.firstName || "Guest"} attends ${evt.name || "event"}`}
                onChange={() => props.store.toggleAttendance(props.guest.key, evt.key)}
              />
            </Td>
          )}
        </For>
        <Td align="end">
          <Button
            variant="bareDanger"
            size="sm"
            type="button"
            onClick={() => props.store.removeGuest(props.guest.key)}
            aria-label={`Remove ${props.guest.firstName || "guest"}`}
          >
            Remove
          </Button>
        </Td>
      </tr>
      <Show when={props.errors.length > 0}>
        <tr>
          <td id={errorsId} colspan={4 + props.events.length + 1} class="px-2 pb-2">
            <For each={props.errors}>{(msg) => <p class="text-error text-ui-sm">{msg}</p>}</For>
          </td>
        </tr>
      </Show>
    </>
  );
}
