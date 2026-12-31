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
  flush,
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
import { tooManySaves } from "../lib/change-limit";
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
  markEventsStale,
  noteEventsUnread,
} from "../lib/events-store";
import {
  createGuestEventDraft,
  type DraftFamily,
  type DraftGuest,
  EMAIL_ERROR,
} from "../lib/guest-event-draft";
import { guestListChanged } from "../lib/guest-list-changed";
import { normaliseName } from "../lib/guest-validation";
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
import { rootScale, scaledGuess } from "../lib/root-font";
import { CLEAR_OF_SAVE_BAR, FIXED_BAR, saveBarHeight } from "../lib/save-bar";
import { chromeFoot } from "../lib/scroll-to-results";
import { haptic } from "../lib/touch-feedback";
import { registerUnsavedGuard } from "../lib/unsaved-guard";
import { createWindowList } from "../lib/window-list";
import { WINDOW_ROW, WindowedRows } from "../lib/windowed-rows";
import { IconButton } from "./ActionTip";
import ChangePreview, {
  type ApplyChangeBody,
  type ChangeChoice,
  type ChangePlan,
  type RemovalCounts,
} from "./ChangePreview";
import { PlanFullHelp } from "./HelpWithPage";
import { Minus, Plus } from "./icons";
import SectionIntro from "./SectionIntro";
import { StatusDot, StatusMark } from "./StatusMark";
import { createCompact, holdUntilReady, ViewBar } from "./ViewBar";

const NARROW_BAR_REM = 39;
const COUNT_IN_BAR_REM = 67;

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

const EDIT_STACK_VAR = "[--edit-stack:calc(var(--chrome-h)+var(--bar-h,0px))]";

const ROWS_SCROLL_MARGIN =
  "[&_:is(button,input,a)]:scroll-mt-[calc(var(--edit-stack)+var(--card-head-h)+var(--head-strip-h)+0.5rem)]";

const CARD_GUESS = {
  wide: { fixed: 175, perPart: 61 },
  compact: { fixed: 221, perPart: 61 },
} as const;

const cardKey = (family: DraftFamily) => family.id ?? family.key;

type FocusPick = (card: HTMLElement) => HTMLElement | null;
interface PendingFocus {
  key: string;
  pick: FocusPick;
  centre: boolean;
  stop: AbortController;
}
interface PreviewResponse {
  changeId: string;
  plan: ChangePlan;
  warnings: string[];
  baseRevision: string;
  clears: RemovalCounts | null;
  invitationRemoves?: number;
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
 * A guest with no event ticked is marked under their row. A count of them, in
 * the view bar where its words fit and above the list where they do not, goes
 * from one to the next, and so does a button in the row it went to. It is
 * information, never an error: a guest may be invited to nothing on purpose, so
 * nothing is ticked for the host and Save stays open. A wedding with no events
 * shows none of this.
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
  let rowsBox!: HTMLDivElement;
  const { compact } = createCompact(
    () => NARROW_BAR_REM,
    () => props.compact ?? false,
  );
  const ready = holdUntilReady();

  const [pendingFocus, setPendingFocus] = createSignal<PendingFocus | null>(null);
  let cards:
    | {
        drawn: (key: string) => HTMLElement | undefined;
        reveal: (key: string, signal: AbortSignal) => Promise<HTMLElement | undefined>;
      }
    | undefined;

  function takeFocus(el: HTMLElement | null, centre: boolean) {
    if (!centre) {
      el?.focus();
      return;
    }
    flush();
    el?.focus({ focusVisible: true, preventScroll: true });
    el?.scrollIntoView({ block: "center", inline: compact() ? "center" : "nearest" });
  }

  function focusCard(key: string, pick: FocusPick, centre = false) {
    const drawn = cards?.drawn(key);
    if (drawn) {
      setPendingFocus(null);
      takeFocus(pick(drawn), centre);
      return;
    }
    const want = { key, pick, centre, stop: new AbortController() };
    setPendingFocus(want);
    void takeUp(want);
  }

  async function takeUp(want: PendingFocus) {
    const card = await cards?.reveal(want.key, want.stop.signal);
    if (pendingFocus() !== want) return;
    setPendingFocus(null);
    if (card?.isConnected) takeFocus(want.pick(card), want.centre);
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
  createEffect(
    () => {
      const want = pendingFocus();
      return want !== null && !store.draft.families.some((f) => cardKey(f) === want.key);
    },
    (gone) => {
      if (gone) setPendingFocus(null);
    },
  );

  function addHousehold() {
    const key = store.addFamily();
    onFlush(() =>
      focusCard(key, (card) =>
        card.querySelector<HTMLElement>("input[aria-label='Household name']"),
      ),
    );
  }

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
  onSettled(() => {
    void document.fonts?.ready.then(measureHeads);
  });

  const [openHead, setOpenHead] = createSignal<{
    el: HTMLElement;
    name: string;
    key: string;
  } | null>(null);
  const shownHead = heldWhileClosing(openHead);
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
  function dropHead(el: HTMLElement) {
    if (untrack(openHead)?.el === el) setOpenHead(null);
  }

  function dropCardState() {
    setPendingFocus(null);
    setOpenHead(null);
    sideways.clear();
  }

  const [loadError, setLoadError] = createSignal<string | null>(null);
  createEffect(
    () => store.loaded() || loadError() !== null,
    (done) => {
      if (done) ready();
    },
  );
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [planFull, setPlanFull] = createSignal<string | null>(null);
  const isPlanFull = () => saveError() !== null && saveError() === planFull();
  const [busy, setBusy] = createSignal(false);
  const [stale, setStale] = createSignal(false);
  const [replayNotes, setReplayNotes] = createSignal<string[]>([]);
  const [preview, setPreview] = createSignal<PreviewResponse | null>(null);
  const shownPreview = heldWhileClosing(preview);

  const changesUrl = (op: string) => apiUrl(weddingPath(props.weddingId, `/changes/${op}`));

  async function fetchRows(knownRevision?: string) {
    const revision =
      knownRevision ??
      (await loadHeadRevision(authFetch, props.weddingId).catch((err: unknown) => {
        noteEventsUnread(props.weddingId);
        throw err;
      }));
    markEventsStale(props.weddingId);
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
      if (err instanceof HeadRefusedError && !gone) {
        store.reset();
        setLoadError(
          "You can no longer edit the guest list. Reload the page to see your current access.",
        );
      }
    }
  }

  onSettled(() => {
    const unregister = registerUnsavedGuard(
      () => store.dirty(),
      undefined,
      () => "You have unsaved changes to your guest list. Leave without saving?",
    );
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

  createEffect(store.dirty, (dirty) => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  });

  const eventColumns = () => store.draft.events;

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

  const eventKeys = createMemo(() => new Set(store.draft.events.map((e) => e.key)));
  const errorsOnCards = () => store.errors().some((e) => !eventKeys().has(e.key));
  const sharedEventName = () => {
    const seen = new Set<string>();
    for (const { name } of store.draft.events) {
      const plain = normaliseName(name);
      if (plain !== "" && seen.has(plain)) return name.trim();
      seen.add(plain);
    }
    return null;
  };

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

  const { compact: countAboveList } = createCompact(
    () => COUNT_IN_BAR_REM,
    () => props.compact ?? false,
  );
  const noEventCount = createMemo(() =>
    store.draft.events.length === 0
      ? 0
      : store.draft.families.reduce(
          (n, family) => n + family.guests.filter((g) => g.eventKeys.length === 0).length,
          0,
        ),
  );
  const everHadNoEvent = createMemo<boolean>((was = false) => was || noEventCount() > 0);
  const hasInvitations = () =>
    store.draft.events.length > 0 && store.draft.families.some((f) => f.guests.length > 0);
  createEffect(
    () => {
      everHadNoEvent();
      const top = rowsBox?.getBoundingClientRect().top;
      return rowsBox && top !== undefined && top < chromeFoot(rowsBox) ? top : null;
    },
    (top) => {
      if (top === null || !rowsBox?.isConnected) return;
      const moved = rowsBox.getBoundingClientRect().top - top;
      if (Math.abs(moved) > 0.5) window.scrollBy({ top: moved, behavior: "instant" });
    },
    { defer: true },
  );

  const [shown, setShown] = createSignal<{ key: string; at: number }>();
  const offersNext = (guest: DraftGuest) =>
    shown()?.key === guest.key && noEventCount() > (guest.eventKeys.length === 0 ? 1 : 0);

  function showNextWithNoEvent() {
    const list = store.draft.families.flatMap((family) =>
      family.guests.map((guest) => ({ family, guest })),
    );
    const last = shown();
    const found = list.findIndex(({ guest }) => guest.key === last?.key);
    const from = found === -1 ? (last?.at ?? 0) : found + 1;
    const order = [...list.keys()];
    const at = [...order.slice(from), ...order.slice(0, from)].find(
      (i) => list[i]!.guest.eventKeys.length === 0,
    );
    if (at === undefined) return;
    const { family, guest } = list[at]!;
    const key = guest.key;
    focusCard(
      cardKey(family),
      (card) => {
        setShown({ key, at });
        return card.querySelector<HTMLElement>(`tr[data-guest-key="${key}"] input[type=checkbox]`);
      },
      true,
    );
  }

  function WindowedCards() {
    const scale = rootScale();
    const windowed = createWindowList<DraftFamily>({
      items: () => store.draft.families,
      key: cardKey,
      parts: (family) => family.guests.length,
      layout: () => (compact() ? "compact" : "wide"),
      guess: (name) =>
        scaledGuess(name === "compact" ? CARD_GUESS.compact : CARD_GUESS.wide, scale),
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
                offersNext={offersNext}
                onNext={showNextWithNoEvent}
                clipped={clipped}
                onHead={toggleHead}
                onHeadGone={dropHead}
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
        if (res.status === 429) throw new Error(tooManySaves("save again"));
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
        body: JSON.stringify(applyBody(p, choice)),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as ImportErrorBody;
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
        if (res.status === 402) {
          if (isHeadMoved(body)) {
            setPreview(null);
            setStale(true);
            invalidateGuests(props.weddingId);
            invalidateHouseholds(props.weddingId);
            guestListChanged(props.weddingId);
          }
          const message = capacityMessage(body, "editor");
          setPlanFull(message);
          throw new Error(message);
        }
        if (res.status === 429) throw new Error(tooManySaves("save again"));
        throw new Error(body.error ?? `Apply failed (${res.status})`);
      }
      const applied: unknown = await res.json().catch(() => null);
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
    <div class="flex flex-col gap-8" data-bar-room>
      <SectionIntro title="Edit households & guests" />

      <Show when={store.loaded()}>
        <ViewBar slot="end">
          <Show when={!countAboveList() && noEventCount() > 0}>
            <Button
              variant="quiet"
              size="sm"
              type="button"
              class="shrink-0"
              aria-label={`${noEventCount()} with no event, go to the next one`}
              data-tip="Go to the next guest with no event"
              onClick={showNextWithNoEvent}
            >
              <StatusDot tone="maybe" glyph={Minus} />
              {noEventCount()} with no event
            </Button>
          </Show>
          <Show
            when={compact()}
            fallback={
              <Button variant="outline" size="sm" class="shrink-0" onClick={addHousehold}>
                <Plus aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
                Add household
              </Button>
            }
          >
            <IconButton
              variant="bar"
              size="icon"
              label="Add household"
              class="size-(--strip-h)"
              onClick={addHousehold}
            >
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

      <Show when={countAboveList() && everHadNoEvent() && hasInvitations()}>
        <div data-no-event-count class="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-2">
          <p class="font-body text-text-muted text-ui-sm">
            {noEventCount() === 0
              ? "Every guest is invited to an event."
              : noEventCount() === 1
                ? "1 guest is invited to no event."
                : `${noEventCount()} guests are invited to no event.`}
          </p>
          <Show when={noEventCount() > 0}>
            <Button
              variant="quiet"
              size="sm"
              type="button"
              aria-label="Show next guest with no event"
              onClick={showNextWithNoEvent}
            >
              Show next
            </Button>
          </Show>
        </div>
      </Show>

      <Show when={replayNotes().length > 0}>
        <Notice tone="warn" alert>
          <p>Your edits are back on top of the latest guest list. Check these before saving:</p>
          <ul class="mt-2 list-disc pl-5">
            <For each={replayNotes()}>{(note) => <li>{note}</li>}</For>
          </ul>
        </Notice>
      </Show>

      <div
        ref={rowsBox}
        class={`flex flex-col gap-8 empty:hidden ${EDIT_STACK_VAR} ${CLEAR_OF_SAVE_BAR}`}
        aria-busy={!store.loaded() && !loadError() ? "true" : undefined}
      >
        <Show when={!store.loaded() && !loadError()}>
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

      <Popover
        open={openHead() !== null}
        onOpenChange={(open, details) => {
          if (open) return;
          const onHead = details.reason === "outside-press" || details.reason === "focus-out";
          const target = onHead ? details.event?.target : null;
          if (target instanceof Node && openHead()?.el.contains(target)) return;
          setOpenHead(null);
        }}
      >
        <PopoverContent
          variant="accent"
          anchor={shownHead()?.el}
          side="bottom"
          initialFocus="content"
          finalFocus={() => {
            const el = shownHead()?.el;
            return el?.isConnected ? el : undefined;
          }}
          aria-label={`Event: ${shownHead()?.name ?? ""}`}
        >
          <div class="text-ui-sm wrap-break-word">{shownHead()?.name}</div>
        </PopoverContent>
      </Popover>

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
                invitationRemoves={p().invitationRemoves}
                emailAttestations={p().emailAttestations ?? 0}
                busy={busy()}
                confirmLabel="Confirm & save"
                onConfirm={(choice) => void handleApply(choice)}
                onCancel={() => setPreview(null)}
              />
              <Show when={saveError()}>
                <Notice
                  tone="danger"
                  alert
                  class="mt-4"
                  action={
                    <Show when={isPlanFull()}>
                      <PlanFullHelp look="line" />
                    </Show>
                  }
                >
                  {saveError()}
                </Notice>
              </Show>
            </>
          )}
        </Show>
      </Modal>

      <Show when={store.loaded() && store.dirty()}>
        {(_shown) => {
          const saveBar = saveBarHeight(() => rowsBox, { column: true });
          return (
            <Portal>
              <div ref={saveBar} class={FIXED_BAR}>
                <div class="save-bar-column flex flex-wrap items-center justify-between gap-3 py-3">
                  <span class="font-body text-text-muted text-ui-sm">
                    <Show when={hasErrors()} fallback="You have unsaved changes.">
                      <span class="text-error">
                        <Show
                          when={errorsOnCards()}
                          fallback={
                            sharedEventName() === null
                              ? "An event has details to fix first. Open it on the Events page."
                              : `Two events are called ${sharedEventName()}. Rename one on the Events page.`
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
                      class="max-[20rem]:order-first"
                      variant="primary"
                      size="sm"
                      onClick={() => void handleSave()}
                      disabled={busy() || hasErrors()}
                    >
                      {busy() ? "Working…" : "Save changes"}
                    </Button>
                  </div>
                </div>
                <Show when={saveError()}>
                  <div class="save-bar-column pb-3">
                    <Notice
                      tone="danger"
                      alert
                      action={
                        <Show
                          when={stale()}
                          fallback={
                            <Show when={isPlanFull()}>
                              <PlanFullHelp look="line" />
                            </Show>
                          }
                        >
                          <div class="mt-3 flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleKeepEdits()}
                              disabled={busy()}
                            >
                              Reload and keep my edits
                            </Button>
                            <Show when={isPlanFull()}>
                              <PlanFullHelp look="button" />
                            </Show>
                          </div>
                        </Show>
                      }
                    >
                      <p>{saveError()}</p>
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

const CARD_GROUND =
  "bg-bg bg-[image:linear-gradient(color-mix(in_oklab,var(--color-surface)_30%,transparent),color-mix(in_oklab,var(--color-surface)_30%,transparent))]";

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

function ClippedHead(props: {
  eventHead: string;
  label: string;
  name: string;
  onHead: (el: HTMLElement, name: string) => void;
  onGone: (el: HTMLElement) => void;
  isOpenHead: (el: HTMLElement | undefined) => boolean;
}) {
  let el: HTMLButtonElement | undefined;
  onCleanup(() => {
    const gone = el;
    if (gone) queueMicrotask(() => props.onGone(gone));
  });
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

function FamilyCard(props: {
  family: DraftFamily;
  events: { key: string; name: string }[];
  errorsByKey: Map<string, string[]>;
  store: ReturnType<typeof createGuestEventDraft>;
  compact: Accessor<boolean>;
  clipped: Accessor<ReadonlySet<string>>;
  onHead: (el: HTMLElement, name: string) => void;
  onHeadGone: (el: HTMLElement) => void;
  isOpenHead: (el: HTMLElement | undefined) => boolean;
  offersNext: (guest: DraftGuest) => boolean;
  onNext: () => void;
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
      <span class="font-body text-text-muted text-ui-xs shrink-0">
        Code <span class="font-ui-mono">{props.family.publicId}</span>
      </span>
    </Show>
  );

  const remove = () => (
    <Button
      variant="quiet"
      size="form"
      class="shrink-0"
      onClick={() => props.store.removeFamily(props.family.key)}
    >
      Delete household
    </Button>
  );

  return (
    <div
      data-edit-card
      class="border-border bg-surface/30 rounded-ui-lg flex flex-col overflow-clip border px-4 pb-4"
      style={{ "--edit-table-w": width() }}
    >
      <div
        data-card-head
        class={`border-border sticky top-(--edit-stack) z-10 -mx-4 border-b px-4 ${CARD_GROUND}`}
      >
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
                          onGone={props.onHeadGone}
                          isOpenHead={props.isOpenHead}
                        />
                      </Show>
                    </th>
                  )}
                </For>
                <th class={STRIP_HEAD} aria-hidden="true"></th>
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

      <Table
        label={`Guests in ${props.family.familyName || "this household"}`}
        frame="none"
        class={`relative -mx-4 [&>table]:w-(--edit-table-w) [&>table]:table-fixed ${ROWS_SCROLL_MARGIN}`}
      >
        <EditorColumns events={props.events} />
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
        <For each={props.family.guests}>
          {(guest) => (
            <GuestRows
              guest={guest}
              events={props.events}
              errors={props.errorsByKey.get(guest.key) ?? []}
              store={props.store}
              compact={props.compact}
              offersNext={props.offersNext(guest)}
              onNext={props.onNext}
            />
          )}
        </For>
      </Table>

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

function GuestEmailCell(props: {
  guest: DraftGuest;
  store: ReturnType<typeof createGuestEventDraft>;
  invalid: boolean;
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

function GuestRows(props: {
  guest: DraftGuest;
  events: { key: string; name: string }[];
  errors: string[];
  store: ReturnType<typeof createGuestEventDraft>;
  compact: Accessor<boolean>;
  offersNext: boolean;
  onNext: () => void;
}) {
  const errorsId = createUniqueId();
  const noEventId = createUniqueId();
  const noEvent = () => props.events.length > 0 && props.guest.eventKeys.length === 0;
  const hasLine = () => noEvent() || props.offersNext;
  const name = () => `${props.guest.firstName} ${props.guest.lastName}`.trim();
  return (
    <tbody class="group/guest">
      <tr
        data-guest-key={props.guest.key}
        class={`group-hover/guest:[&>td]:bg-surface/50 ${hasLine() ? "[&>td]:border-b-0" : ""}`}
      >
        <Td>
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
                aria-describedby={
                  noEvent() && evt.key === props.events[0]?.key ? noEventId : undefined
                }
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
        <tr class="group-hover/guest:[&>td]:bg-surface/50">
          <td id={errorsId} colspan={4 + props.events.length + 1} class="px-2 pb-2">
            <For each={props.errors}>{(msg) => <p class="text-error text-ui-sm">{msg}</p>}</For>
          </td>
        </tr>
      </Show>
      <Show when={hasLine()}>
        <tr
          data-no-event={noEvent() ? props.guest.key : undefined}
          class="group-hover/guest:[&>td]:bg-surface/50"
        >
          <td
            colspan={4 + props.events.length + 1}
            class="border-ui-hairline/40 border-b px-4 pb-3"
          >
            <div class="sticky left-4 inline-flex min-h-7 max-w-[calc(100cqw-2rem)] flex-wrap items-center gap-x-3 gap-y-2">
              <Show when={noEvent()}>
                <span class="inline-flex max-w-52 items-center gap-1.5">
                  <span id={noEventId} class="inline-flex shrink-0">
                    <StatusMark tone="maybe" glyph={Minus} label="No event" />
                  </span>
                  <Show when={props.compact() && name()}>
                    <span class="text-text-muted text-ui-xs truncate">· {name()}</span>
                  </Show>
                </span>
              </Show>
              <Show when={props.offersNext}>
                <Button
                  variant="quiet"
                  size="sm"
                  type="button"
                  aria-label="Show next guest with no event"
                  onClick={props.onNext}
                >
                  Show next
                </Button>
              </Show>
            </div>
          </td>
        </tr>
      </Show>
    </tbody>
  );
}
