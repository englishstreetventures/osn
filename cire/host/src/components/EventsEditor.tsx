import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Skeleton from "@cire/ui/skeleton";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  type Id,
  maybeTransformStyle,
  type SortableItem,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { toast } from "@shared/toast";
import { Chip } from "@shared/ui/ui/chip";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { Portal } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { afterPaint } from "../lib/after-paint";
import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { basisFor, recordBasis } from "../lib/change-basis";
import {
  isHeadMoved,
  HeadRefusedError,
  isPreviewExpired,
  loadHeadRevision,
  revisionOf,
} from "../lib/change-revision";
import { type DateTimeParts, joinIso, splitIso } from "../lib/event-datetime";
import { formatEventWhen } from "../lib/event-display";
import {
  CHILDREN_POLICY_OPTIONS,
  childrenPolicyOf,
  MAX_RUN_OF_SHOW_LABEL,
  PLUS_ONE_POLICY_OPTIONS,
  plusOnePolicyOf,
  readsAfterMidnight,
  startMinutes,
} from "../lib/event-guest-details";
import {
  ensureEventsLoaded,
  type EventRow,
  eventsAccessor,
  hasCachedEvents,
  invalidateEvents,
} from "../lib/events-store";
import {
  createGuestEventDraft,
  type DraftEvent,
  type DraftRunOfShowItem,
  type FieldError,
  runOfShowItem,
} from "../lib/guest-event-draft";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { CLEAR_OF_SAVE_BAR, saveBarHeight } from "../lib/save-bar";
import { scheduleChanged } from "../lib/schedule-changed";
import { describeTimeZone, timeZoneGroups, zoneOffset } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
import { registerUnsavedGuard } from "../lib/unsaved-guard";
import ChangePreview, {
  type ApplyChangeBody,
  type ChangeChoice,
  type ChangePlan,
  type ClearedHalves,
} from "./ChangePreview";
import ColorPicker from "./ColorPicker";
import DatePicker from "./DatePicker";
import SectionIntro from "./SectionIntro";

const EVENT_ROW_CLASS = `${cardClass({ padding: "sm" })} flex-row flex-wrap items-center`;

interface PreviewResponse {
  changeId: string;
  plan: ChangePlan;
  warnings: string[];
  baseRevision: string;
  /** Set when the save removes every event; apply echoes it back. */
  clears: ClearedHalves | null;
}

/** Stand-in for a not-yet-named event. Deliberately the same string the row
 *  displays, so a grip's label, the move announcement and the visible row all
 *  call a blank event by the same name. */
const UNNAMED_EVENT = "Untitled event";

/**
 * The Events EDITOR (guest+event editor E6, §8). A re-orderable list of events
 * on top of the SHARED draft store (the same one the Guests editor uses — E6
 * mutates the `events` slice E5 carried through untouched). Add/edit an event
 * via a drawer form (name, start/end + timezone, venue name, address,
 * description, dress-code + palette reusing {@link ColorPicker}, Pinterest/Maps
 * URLs); delete with an impact
 * confirm; re-order by DRAGGING a row's grip handle (`@shared/sortable`), writing
 * `sortOrder`. Save posts only the events half of the draft as a DesiredState
 * with `scope: "events"` to `changes/preview` → the shared {@link ChangePreview}
 * modal → `changes/apply` on confirm → refetch + toast. The scope flag tells the
 * diff to leave households/guests/attendance untouched, so this tab never has to
 * load them just to avoid reading their absence as a delete.
 *
 * Field-invalid drafts can't be submitted — Save disables and the drawer shows
 * errors inline. Guests and households are outside this save's scope entirely,
 * so they are neither loaded nor sent.
 *
 * Re-ordering has THREE input paths, and all three are load-bearing: dragging
 * the grip, Arrow Up/Down from the focused grip, and per-row `sr-only` move
 * buttons (NVDA/JAWS browse mode never forwards the grip's arrow keys, so
 * without an Enter/Space-activated path those users have none). Every move is
 * reported through a polite live region. That's what stops "drag instead of ▲/▼
 * buttons" from being an accessibility regression.
 *
 * All three now come from `createSortableList` in `@shared/sortable`, which
 * owns and tests the five obligations that make them work — see its docblock,
 * and `wiki/shared/drag-and-drop.md`, before changing any of it.
 */
export default function EventsEditor(props: { weddingId: string }) {
  const { authFetch } = useAuth();
  const store = createGuestEventDraft(
    untrack(() => {
      const rows = cachedRows();
      return rows && { ...rows, guests: [], households: [] };
    }),
  );
  /** The box that holds the rows. The unsaved-changes bar writes its height
   *  here, so a control focused behind the bar scrolls clear of it. */
  let rowsBox!: HTMLDivElement;

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  // Set when a save is refused because someone else's change landed after
  // this draft was loaded; offers to reload with the unsaved edits kept.
  const [stale, setStale] = createSignal(false);
  // What the last keep-edits reload could not keep, or wants checked.
  const [replayNotes, setReplayNotes] = createSignal<string[]>([]);
  const [preview, setPreview] = createSignal<PreviewResponse | null>(null);
  const shownPreview = heldWhileClosing(preview);
  /** The draft key of the event whose drawer is open, or null when closed. */
  const [editingKey, setEditingKey] = createSignal<string | null>(null);

  /** The draft keys in current schedule order — `SortableProvider`'s id list, and
   *  what a drop's draggable/droppable ids are resolved against. */
  const eventKeys = createMemo(() => store.draft.events.map((e) => e.key));

  const nameForKey = (key: Id) =>
    store.draft.events.find((e) => e.key === key)?.name || UNNAMED_EVENT;

  /**
   * The whole keyboard / screen-reader / announcement layer, owned by
   * `@shared/sortable`, as it is for every sortable list in the portal.
   * `createSortableList` documents and tests the five obligations it carries;
   * see its docblock.
   *
   * Haptics stay here. They are the portal's vocabulary, not the package's, so
   * the package reports phases and this decides what they feel like.
   */
  const reorder = createSortableList({
    ids: eventKeys,
    labelFor: nameForKey,
    noun: "event",
    onMove: (from, to) => store.reorderEvents(from, to),
    onPhase: (phase) => haptic(phase),
  });

  const changesUrl = (op: string) => apiUrl(weddingPath(props.weddingId, `/changes/${op}`));

  /** Read the change head, then load the events fresh and seed the draft at
   *  that head. The head comes first and the cached events are dropped: rows
   *  loaded before the head could miss an event a co-host committed, which the
   *  save would then read as a removal while the head already counted it.
   *
   *  Guests and households are NOT loaded here: the save posts
   *  `scope: "events"`, so the server-side diff leaves households/guests/
   *  attendance alone regardless of what the draft carries for them — passing
   *  empty arrays is safe.
   *
   *  The EVENTS slice is a different matter, because `scope: "events"` is
   *  exactly what makes the server act on it. A load that resolves without
   *  filling the cache — a generation-discarded one, e.g. an invalidate landing
   *  mid-fetch — would fall through `?? []` and seed a draft saying the wedding
   *  has no events, which reads as "delete every event". `ensureEventsLoaded`
   *  resolving `false` is what the check below refuses. */
  async function fetchRows(knownRevision?: string) {
    // After a save, the apply response already names the head its own commit
    // left, and it was read before the rows below are: no second request.
    const revision = knownRevision ?? (await loadHeadRevision(authFetch, props.weddingId));
    invalidateEvents(props.weddingId);
    const events = await ensureEventsLoaded(props.weddingId, async () => {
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
    });
    recordBasis(props.weddingId, revision, { events });
    return { revision, events };
  }

  /** The events the cache holds, when they were read after a head an editor
   *  read and have not changed since (`change-basis.ts`): a draft built from
   *  them may carry that head, so a visit draws at once. */
  function cachedRows() {
    const events = eventsAccessor(props.weddingId)();
    const revision = basisFor(props.weddingId, {
      events: { rows: events, fresh: hasCachedEvents(props.weddingId) },
    });
    return revision && events ? { revision, events } : null;
  }

  async function loadInto(knownRevision?: string) {
    const rows = await fetchRows(knownRevision);
    store.load(rows.events, [], [], rows.revision);
  }

  /** Reload the schedule after someone else's change and put the organiser's
   *  unsaved edits back on top, so the next save is built on the new head. */
  async function handleKeepEdits() {
    setSaveError(null);
    setBusy(true);
    try {
      const rows = await fetchRows();
      setReplayNotes(store.rebase(rows.events, [], [], rows.revision));
      setStale(false);
      setEditingKey(null);
      haptic("commit");
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      setSaveError("Could not reload the schedule. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // Drawn at once from the cache when it holds events read after a head, then
  // checked against the head once drawn. The check acts only on the draft it
  // started from: a save or a reload that moved the draft's head meanwhile, or
  // one still running, owns the draft. Moved by someone else's change, an
  // edited draft says it is stale. An untouched one reloads with Save held
  // until the events land, and edits made meanwhile go back on top of the new
  // events as "Reload and keep my edits" puts them; an open drawer stays on its
  // event, which the new events give a new key.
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
        setSaveError("Someone else changed the schedule since you opened the editor.");
        return;
      }
      setBusy(true);
      try {
        const rows = await fetchRows(head);
        if (gone) return;
        if (!store.dirty()) {
          store.load(rows.events, [], [], rows.revision);
          return;
        }
        const openKey = editingKey();
        const openId = editingEvent()?.id ?? null;
        setReplayNotes(store.rebase(rows.events, [], [], rows.revision));
        if (openKey !== null) {
          // A saved event takes a new key; one added in this draft keeps its own.
          // The rebased events are read once they show.
          flush();
          const now = store.draft.events.find((e) =>
            openId ? e.id === openId : e.key === openKey,
          );
          setEditingKey(now?.key ?? null);
        }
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
          "You can no longer edit the schedule. Reload the page to see your current access.",
        );
      }
    }
  }

  onSettled(() => {
    // Same two-layer guard as the guests editor + invite builder: SPA navigation
    // asks before switching away, the browser asks on close/reload.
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
        setLoadError("Could not load the schedule. Is the API running?");
      }
    })();
    return unregister;
  });

  // The second layer the comment above promises, and it is not decoration here:
  // a deleted event cascades to its attendance links and RSVPs, so losing an
  // unsaved schedule draft to a tab close is the same silent loss the guest
  // editor's guard exists to prevent. Registered ONLY while dirty — a
  // permanently-attached listener makes the page bfcache-ineligible in
  // Firefox/Safari even with a clean draft.
  createEffect(store.dirty, (dirty) => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  });

  /** Field errors indexed by the offending event's draft key, for the drawer:
   *  a run-of-show item's own ones are shown under that item, the rest above
   *  the form. */
  const errorsByKey = createMemo(() => {
    const map = new Map<string, FieldError[]>();
    for (const e of store.errors()) {
      const list = map.get(e.key) ?? [];
      list.push(e);
      map.set(e.key, list);
    }
    return map;
  });

  const hasErrors = () => store.errors().length > 0;

  /** The messages for values each event would save as stored, by draft key. */
  const storedByKey = createMemo(() => {
    const map = new Map<string, string[]>();
    for (const e of store.storedErrors()) {
      const list = map.get(e.key) ?? [];
      list.push(e.message);
      map.set(e.key, list);
    }
    return map;
  });

  const editingEvent = (): DraftEvent | null =>
    store.draft.events.find((e) => e.key === editingKey()) ?? null;

  function handleAdd() {
    const key = store.addEvent();
    setEditingKey(key);
  }

  function handleDelete(evt: DraftEvent) {
    const ok = window.confirm(
      `Delete "${evt.name || "this event"}"? Any RSVPs for it are discarded, every seating plan for it is deleted and its uploaded image is removed. You'll confirm the full impact before it's applied.`,
    );
    if (!ok) return;
    // The row is gone from the draft the moment this returns — the buzz confirms
    // the confirm dialog's answer took, before the save that makes it permanent.
    haptic("commit");
    store.removeEvent(evt.key);
    if (editingKey() === evt.key) setEditingKey(null);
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
          desiredState: store.toWire("events"),
          scope: "events",
          removeManual: true,
          baseRevision: store.baseRevision(),
        }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        if (res.status === 409 && body.reason === "stale_draft") {
          setStale(true);
          throw new Error("Someone else changed the schedule since you opened the editor.");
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

  async function handleApply(choice: ChangeChoice) {
    const p = preview();
    if (!p) return;
    setSaveError(null);
    setBusy(true);
    // Removing every event is applied only with the count the preview showed
    // echoed back. Checklist tasks linked to a removed event are kept unless
    // the organiser chose to remove them.
    const applyBody: ApplyChangeBody = { changeId: p.changeId };
    if (p.clears) applyBody.confirmClears = p.clears;
    if (choice.removeLinkedTasks.length > 0) applyBody.removeLinkedTasks = choice.removeLinkedTasks;
    try {
      const res = await authFetch(changesUrl("apply"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(applyBody),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        if (res.status === 409 && isHeadMoved(body)) {
          setPreview(null);
          setStale(true);
          throw new Error("Someone else changed the schedule since you opened the editor.");
        }
        // A preview too old to apply: confirming it again could only be refused
        // again, and the draft is not stale, so Save previews the same edits.
        if (isPreviewExpired(body)) {
          setPreview(null);
          throw new Error(
            "This preview has expired. Press Save changes to preview your edits again.",
          );
        }
        // 409 is usually a co-host applying in between, which makes the previewed
        // diff stale. It is no longer only that: the server also 409s a stored
        // change whose scope it cannot read, and telling that organiser the
        // schedule changed elsewhere would send them looking for an edit nobody
        // made. The server's own sentence names the actual cause in each case, so
        // prefer it and keep the co-host wording as the fallback.
        if (res.status === 409) {
          throw new Error(
            body.error ?? "The schedule changed elsewhere. Re-open Save to preview afresh.",
          );
        }
        throw new Error(body.error ?? `Apply failed (${res.status})`);
      }
      const applied: unknown = await res.json().catch(() => null);
      invalidateEvents(props.weddingId);
      // The times of tasks linked to the events moved, or the tasks were kept
      // or removed with them: the checklist and the run sheet read again.
      scheduleChanged(props.weddingId);
      // Guests too, but NOT households: a `scope: "events"` save can remove an
      // event, and that cascades the per-guest attendance rows for it. No path
      // through this editor can touch a household, so invalidating that cache
      // only costs every open consumer a refetch of rows it already has.
      invalidateGuests(props.weddingId);
      // The RSVP replies name the events and who is invited to each.
      guestListChanged(props.weddingId);
      setPreview(null);
      setEditingKey(null);
      try {
        await loadInto(revisionOf(applied));
        store.commit();
        setStale(false);
        setReplayNotes([]);
      } catch (err) {
        // The save went through, so the draft describes rows the server has
        // since given ids the draft never received: saving it again would post
        // every new event as new a second time. So the draft is dropped — before
        // any redirect too, since the tab-close guard would otherwise hold a
        // dirty draft open — and the editor stays shut until it reloads.
        store.reset();
        if (isAuthExpired(err)) return redirectToLogin();
        setLoadError("Saved, but the editor could not reload. Refresh to continue.");
        return;
      }
      haptic("commit");
      toast.success("Schedule saved");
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
      <SectionIntro
        title="Edit your events"
        description="Add the events your guests can be invited to, drag them by the grip to re-order, set the details, and save. Every change is previewed before it's applied — you'll see exactly what will change, including anything that affects RSVPs or images."
        holdActions={!store.loaded()}
        actions={
          <Show when={store.loaded() || !loadError()}>
            <Button variant="outline" size="sm" onClick={handleAdd}>
              Add event
            </Button>
          </Show>
        }
      />

      <Show when={loadError()}>
        <Notice tone="danger" alert>
          {loadError()}
        </Notice>
      </Show>

      <Show when={replayNotes().length > 0}>
        <Notice tone="warn" alert>
          <p>Your edits are back on top of the latest schedule. Check these before saving:</p>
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
        class={`flex flex-col gap-8 empty:hidden ${CLEAR_OF_SAVE_BAR}`}
        aria-busy={!store.loaded() && !loadError() ? "true" : undefined}
      >
        <Show when={!store.loaded() && !loadError()}>
          {/* Event rows at the height a loaded row draws (DESIGN.md §4,
            Skeletons). */}
          <div class="flex flex-col gap-3">
            <For each={[1, 2, 3]}>{() => <Skeleton class="h-20" />}</For>
          </div>
        </Show>

        <Show when={store.loaded()}>
          <Show
            when={store.draft.events.length > 0}
            fallback={
              <EmptyState
                title="No events yet"
                description="Add an event to start building your schedule. Guests are matched to events that exist."
                action={
                  <Button variant="outline" size="sm" onClick={handleAdd}>
                    Add event
                  </Button>
                }
              />
            }
          >
            {/* `DragDropSensors` registers the pointer sensor; the keyboard and
              screen-reader paths come from `createSortableList` above.
              `closestCenter` is the right detector for a single-column list. */}
            <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
              <DragDropSensors />
              <ul class="flex flex-col gap-3" data-testid="event-list">
                <SortableProvider ids={eventKeys()}>
                  <For each={store.draft.events}>
                    {(event, index) => (
                      <EventRowCard
                        event={event}
                        index={index()}
                        count={store.draft.events.length}
                        hasError={(errorsByKey().get(event.key)?.length ?? 0) > 0}
                        hasStored={storedByKey().has(event.key)}
                        onEdit={() => setEditingKey(event.key)}
                        onDelete={() => handleDelete(event)}
                        sortableItem={reorder.item(
                          event.key,
                          index,
                          () => store.draft.events.length,
                        )}
                      />
                    )}
                  </For>
                </SortableProvider>
              </ul>
            </DragDropProvider>

            {/* Keyboard instructions, referenced by every grip's aria-describedby —
              the drag affordance is invisible to a screen-reader user otherwise.
              The id is generated per list, so several sortable lists can share a
              page without every grip describing itself with whichever won. */}
            <p {...reorder.hintProps()}>{reorder.hintText}</p>
            {/* Screen-reader feedback for a completed move (drag or keyboard). */}
            <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
          </Show>
        </Show>
      </div>

      {/* Drawer form for the event being edited/added. */}
      <Show when={editingEvent()}>
        {(evt) => (
          <EventDrawer
            event={evt()}
            errors={(errorsByKey().get(evt().key) ?? [])
              .filter((e) => e.item === undefined)
              .map((e) => e.message)}
            itemErrors={(errorsByKey().get(evt().key) ?? []).filter((e) => e.item !== undefined)}
            storedErrors={storedByKey().get(evt().key) ?? []}
            eventDetails={store.eventDetails()}
            onPatch={(patch) => store.updateEvent(evt().key, patch)}
            onClose={() => {
              haptic("dismiss");
              setEditingKey(null);
            }}
          />
        )}
      </Show>

      {/* Preview modal (the shared ChangePreview). */}
      {/* Was a `fixed inset-0 z-50` scrim in a `<Portal>` — see `GuestsEditor`
          for the containment reason. A top-layer dialog needs neither, and
          brings the focus trap and Escape this never had.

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
            <ChangePreview
              plan={p().plan}
              warnings={p().warnings}
              clears={p().clears}
              busy={busy()}
              confirmLabel="Confirm & save"
              onConfirm={(choice) => void handleApply(choice)}
              onCancel={() => setPreview(null)}
            />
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
                    <Show when={hasErrors()} fallback="You have unsaved changes.">
                      <span class="text-error">
                        Fix {store.errors().length}{" "}
                        {store.errors().length === 1 ? "error" : "errors"} before saving.
                      </span>
                    </Show>
                  </span>
                  <div class="flex flex-wrap items-center gap-2">
                    <Button
                      variant="quiet"
                      size="sm"
                      onClick={() => {
                        store.undo();
                        reorder.clearAnnouncement();
                      }}
                      disabled={!store.canUndo() || busy()}
                    >
                      Undo
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => {
                        store.discard();
                        reorder.clearAnnouncement();
                        setEditingKey(null);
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
                <Show when={store.warnings().length > 0 && !hasErrors()}>
                  <div class="page-frame pb-3">
                    <Notice tone="warn" size="inline">
                      {store.warnings().join(" ")}
                    </Notice>
                  </div>
                </Show>
                {/* The bar's own error, boxed as the guest editor's is, rather than
                a full-bleed strip that reads as part of the chrome. Announced:
                a refused apply closes the preview, and focus returning to Save
                says nothing about why. */}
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

/** One event summary row: a drag handle to re-order, plus edit/delete controls.
 *  Must be rendered inside the list's `DragDropProvider` + `SortableProvider`. */
function EventRowCard(props: {
  event: DraftEvent;
  index: number;
  count: number;
  hasError: boolean;
  /** It holds a value saved before the checks that it would save as is. */
  hasStored: boolean;
  onEdit: () => void;
  onDelete: () => void;
  /** The row's slice of `createSortableList` — grip, move controls, labels. */
  sortableItem: SortableItem;
}) {
  const sortable = createSortable(props.event.key);
  // Non-null: the row only ever renders inside the list's DragDropProvider.
  const [dndState] = useDragDropContext()!;

  /** One screen-reader move control. Activated with Enter/Space (or an AT's
   *  "activate" command), so it works from browse mode where the grip's arrow
   *  keys don't reach. `moveProps` disables it at the list ends rather than
   *  silently no-opping, so AT reports the boundary instead of the user
   *  pressing into nothing. */
  const moveButton = (delta: -1 | 1) => (
    <Button
      variant="primary"
      size="sm"
      {...props.sortableItem.moveProps(delta)}
      class="sr-only focus:not-sr-only focus:relative focus:z-20"
    >
      {props.sortableItem.moveLabel(delta)}
    </Button>
  );

  return (
    <li
      ref={sortable.ref}
      // `ref` registers the node WITHOUT applying the drag transform, which is
      // what lets the grip — rather than the whole row — be the drag affordance.
      // So apply it here. `transform` is an accessor: CALL it, or
      // `maybeTransformStyle` sees a truthy function and paints
      // `translate3d(undefinedpx, …)`.
      style={maybeTransformStyle(sortable.transform())}
      class={[
        EVENT_ROW_CLASS,
        {
          "border-error/50": props.hasError,
          "border-warn/50": props.hasStored && !props.hasError,
          // Lift the row being dragged clear of its neighbours.
          "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)": sortable.isActiveDraggable(),
          // Animate the OTHER rows shifting aside, but never the dragged one —
          // that must track the pointer without easing. Only while a drag is live,
          // so the post-drop settle isn't double-animated.
          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
            dndState.dragging() && !sortable.isActiveDraggable(),
        },
      ]}
    >
      {/* Re-order controls: a grip you drag, plus two activate-to-move buttons
          that are only rendered for assistive tech. See `moveButton` above for
          why the second path is NOT redundant. `touch-none` on the grip is
          required — without it the browser scrolls instead of handing the
          gesture to the sensor. */}
      <div class="flex items-center">
        <Button
          variant="bare"
          size="icon"
          // `dragActivators` FIRST, so the pointer sensor can never clobber the
          // grip's own keyboard handler — later props win in Solid's spread,
          // and `gripProps` is what carries `onKeyDown`, the label and the ref.
          {...sortable.dragActivators}
          {...props.sortableItem.gripProps()}
          // No size classes here: `size="icon"` on a borderless variant carries
          // its own 24px WCAG 2.5.8 floor, and this row's grip is what that
          // floor was measured against — see `EventsEditor.grip.browser.test.tsx`.
          class="cursor-grab touch-none active:cursor-grabbing"
        >
          ⠿
        </Button>

        {/* The arrow-key handler on the grip above is NOT enough on its own:
            NVDA and JAWS run in browse mode by default and consume unmodified
            arrow keys for their own virtual cursor, forwarding them to a plain
            <button> only in focus mode (which buttons don't trigger). Those
            users would read the hint, press the arrows and get nothing. The
            ▲/▼ buttons this list replaced were Enter/Space-activated, which
            browse mode DOES forward — so without these the swap to dragging is
            a straight regression for screen-reader users. Visually hidden, but
            revealed on focus so a sighted keyboard user never lands on an
            invisible control (WCAG 2.4.7). */}
        <span class="flex flex-col">
          {moveButton(-1)}
          {moveButton(1)}
        </span>
      </div>

      <div class="min-w-0 flex-1">
        <p class="font-display text-text text-ui-md truncate">
          {props.event.name || <span class="text-text-muted not-italic">{UNNAMED_EVENT}</span>}
        </p>
        {/* The stored value is never printed raw: it carries a derived UTC
            offset, and showing that next to the zone named right after it says
            the same fact twice — once in a form the organiser can't edit. */}
        <p class="font-body text-text-muted text-ui-sm truncate">
          <Show when={props.event.startAt} fallback="No start time set">
            {formatEventWhen(props.event.startAt, props.event.endAt, props.event.timezone)}
          </Show>
          {props.event.timezone ? ` · ${props.event.timezone}` : ""}
        </p>
        <Show when={props.hasError}>
          <p class="text-error text-ui-sm">This event has errors — open it to fix them.</p>
        </Show>
        {/* Below an error, which says to open the event already. */}
        <Show when={props.hasStored && !props.hasError}>
          <Notice size="inline" tone="warn">
            Saved details need fixing — open it to see them.
          </Notice>
        </Show>
        <Show when={props.event.id === null}>
          <Chip variant="outline" tone="accent" class="mt-1">
            New — saved on apply
          </Chip>
        </Show>
      </div>

      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={props.onEdit}>
          Edit
        </Button>
        <Button variant="quiet" size="sm" onClick={props.onDelete}>
          Delete
        </Button>
      </div>
    </li>
  );
}

/** The palette group's heading. Not a `Field` label: the group holds a list of
 *  swatch rows rather than one control, so there is nothing for a `for` to point
 *  at. Kept in step with `Field`'s own label by hand. */
const fieldLabel = "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase";

/** The add/edit drawer — a right-hand panel with the full event form. Every
 *  field writes straight through to the draft (no local staging), so undo/
 *  discard on the sticky bar reach these edits too. */
function EventDrawer(props: {
  event: DraftEvent;
  /** The event's own errors, shown above the form. */
  errors: string[];
  /** Its run-of-show items' errors, shown under each item. */
  itemErrors: FieldError[];
  /** Values saved before the checks that this save sends as they are, which
   *  the API takes so: said above the form, never blocking. */
  storedErrors: string[];
  /** Whether the API reads the run of show, notes and guest policy; when it
   *  does not, the drawer leaves them out rather than take what it would drop. */
  eventDetails: boolean;
  onPatch: (patch: Parameters<ReturnType<typeof createGuestEventDraft>["updateEvent"]>[1]) => void;
  onClose: () => void;
}) {
  // Memos, not plain accessors: the drawer reads each of these from several
  // places per render (the picker, the time input, `stamped`, the hint), and a
  // plain accessor re-runs `splitIso`'s regex on every one of them.
  const start = createMemo(() => splitIso(props.event.startAt));
  const end = createMemo(() => splitIso(props.event.endAt));

  /** Stamp the offset the event's ZONE is on for this wall-clock date + time.
   *  The organiser never types an offset any more — it is a fact about the zone
   *  on that day, so it's derived (DST and all). Falls back to whatever offset
   *  the stored value already carried when the zone can't be resolved (a
   *  stored zone this browser's tz database doesn't know), so an edit elsewhere
   *  in the drawer can't silently move the stored time. A time set on such a
   *  zone keeps Save shut until a zone is picked (`validateDraft`). */
  const stamped = (parts: DateTimeParts, zone: string): DateTimeParts => ({
    ...parts,
    offset: zoneOffset(zone, parts.date, parts.time) ?? parts.offset,
  });

  const setStart = (part: "date" | "time", value: string | null) => {
    const next = { ...start(), [part]: value ?? "" };
    props.onPatch({ startAt: joinIso(stamped(next, props.event.timezone)) });
  };
  const setEnd = (part: "date" | "time", value: string | null) => {
    // An end with a cleared date collapses to "" (open-ended), which the
    // validator + parser accept as "no stated end".
    const next = { ...end(), [part]: value ?? "" };
    props.onPatch({ endAt: joinIso(stamped(next, props.event.timezone)) });
  };

  /** Changing the zone re-stamps BOTH timestamps in ONE patch — one undo step,
   *  and no window in which Start is in the new zone and End still in the old.
   *  A value with no date to re-stamp (blank, or free text saved before the
   *  checks) is left as it is: rebuilt from empty parts it would be cleared. */
  const restamp = (value: string, parts: DateTimeParts, zone: string) =>
    parts.date === "" ? value : joinIso(stamped(parts, zone));
  const setTimezone = (zone: string) => {
    props.onPatch({
      timezone: zone,
      startAt: restamp(props.event.startAt, start(), zone),
      endAt: restamp(props.event.endAt, end(), zone),
    });
  };

  /** The zone spelled out with the abbreviation it is on for this event's own
   *  start date — "Australia/Sydney (AEDT)", the thing an organiser recognises.
   *  Deliberately NO UTC offset: the times either side of this field are already
   *  the local ones, so the offset adds no information an organiser can act on,
   *  and printing it invites the "is that the number I'm meant to set?" question
   *  that removing the offset picker was supposed to answer. A zone this runtime
   *  can't resolve (an imported free-text value) gets the bare name.
   *
   *  Memoised because `Field` reads `props.hint` from four places — the
   *  `aria-describedby` id, the spread getter, the `<Show>` gate and the text
   *  insert — and each read would otherwise redo an `Intl` lookup. */
  const zoneHint = createMemo(() => {
    const zone = props.event.timezone.trim();
    if (zone.length === 0) return "Pick the zone the event's times are in.";
    return `Times below are local to ${describeTimeZone(zone, start().date || null)}.`;
  });

  /** The dropdown's option groups. Memoised so the ~900-node option list is not
   *  rebuilt on every zone change — `timeZoneGroups` returns a stable
   *  identity for a known zone, and this stops the `each` expression re-running
   *  for one anyway. */
  const zoneGroups = createMemo(() => timeZoneGroups(props.event.timezone));

  /** A blank zone matches no option, and a `<select>` whose value matches none
   *  displays the FIRST one — so a legacy row with `timezone: ""` would read as
   *  "Africa/Abidjan" while the draft still held "", with the free-text escape
   *  hatch now gone. An explicit empty option keeps the field honestly empty and
   *  lets `validateDraft`'s "Timezone is required" mean what it says. */
  const zoneUnset = () => props.event.timezone.trim().length === 0;

  const addSwatch = () =>
    props.onPatch({
      dressCodePalette: [...props.event.dressCodePalette, { name: "", color: "#d4af37" }],
    });
  const updateSwatch = (i: number, patch: { name?: string; color?: string | null }) => {
    const next = props.event.dressCodePalette.map((s, idx) =>
      idx === i ? { name: patch.name ?? s.name, color: patch.color ?? s.color } : s,
    );
    props.onPatch({ dressCodePalette: next });
  };
  /** The palette's rows, for putting focus back after a Remove. */
  let palette: HTMLDivElement | undefined;
  /** Remove a swatch, then focus the name of the swatch that took its place,
   *  else the one before it, else "Add swatch": the Remove that had focus is
   *  gone with its row. */
  const removeSwatch = (i: number) => {
    props.onPatch({
      dressCodePalette: props.event.dressCodePalette.filter((_, idx) => idx !== i),
    });
    // Drawn first, so the rows read are the ones left. A press, never inside
    // a computation.
    flush();
    const names = palette?.querySelectorAll<HTMLElement>("[data-swatch-name]") ?? [];
    (names[i] ?? names[i - 1] ?? palette?.querySelector<HTMLElement>("[data-swatch-add]"))?.focus();
  };

  return (
    /* A right-hand drawer rather than a centred sheet: pinned to the trailing
       edge, full height, square corners and a single left border. That is one
       shape rather than six utilities, which is why it is a `presentation`
       rather than a class list — set any part of it without the rest and the
       result is a centred card with a corner missing. Everything else it used
       to hand-roll — the scrim, the `z-50`, the portal past the shell's
       `container-type`, the dialog ARIA — is the element's. */
    <Modal open onClose={props.onClose} label="Edit event" presentation="drawer" class="max-w-md">
      <div class="mb-6 flex items-center justify-between">
        <h2 class="font-display text-gold-ink text-ui-lg">Event details</h2>
        <Button variant="bare" size="icon" type="button" onClick={props.onClose} aria-label="Close">
          ✕
        </Button>
      </div>

      <Show when={props.errors.length > 0}>
        <Notice tone="danger" alert class="mb-5">
          <For each={props.errors}>{(msg) => <p>{msg}</p>}</For>
        </Notice>
      </Show>
      {/* Not an alert: it was there when the drawer opened. */}
      <Show when={props.storedErrors.length > 0}>
        <Notice tone="warn" class="mb-5">
          <p>These saved details need fixing. Your other changes still save.</p>
          <For each={props.storedErrors}>{(msg) => <p>{msg}</p>}</For>
        </Notice>
      </Show>

      <div class="flex flex-col gap-5">
        <Field label="Event name">
          {(field) => (
            <Input
              size="form"
              {...field}
              value={props.event.name}
              onInput={(e) => props.onPatch({ name: e.currentTarget.value })}
            />
          )}
        </Field>

        {/* Timezone FIRST — it governs both the Start and the End below, and
                it is the one field a new event arrives with already answered
                (the organiser's own zone). The UTC offset each timestamp carries
                is derived from this, never typed: an offset is a fact about a
                zone on a particular date, so asking for it separately only
                created a way for the two to disagree. */}
        <Field label="Timezone" hint={zoneHint()}>
          {(field) => (
            <Select
              size="form"
              {...field}
              value={props.event.timezone}
              onChange={(e) => setTimezone(e.currentTarget.value)}
            >
              <Show when={zoneUnset()}>
                <option value="">Select a timezone…</option>
              </Show>
              <For each={zoneGroups()}>
                {(group) => (
                  <optgroup label={group.label}>
                    <For each={group.zones}>{(zone) => <option value={zone}>{zone}</option>}</For>
                  </optgroup>
                )}
              </For>
            </Select>
          )}
        </Field>

        {/* Start: date + time, in the zone above. */}
        <Fieldset legend="Start">
          <DatePicker
            label="Start date"
            value={start().date || null}
            onChange={(v) => setStart("date", v)}
          />
          <div class="flex flex-wrap items-end gap-3">
            {/* The visible label is "Time" — the legend above says which time.
                    An `aria-label` names it in full anyway: a legend is only
                    reliably announced for a radio group, and "Time" on its own is
                    the same word as the end field's. Keeping the visible text
                    inside the spoken name is what WCAG 2.5.3 asks for. */}
            <Field label="Time">
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  type="time"
                  value={start().time}
                  aria-label="Start time"
                  onInput={(e) => setStart("time", e.currentTarget.value)}
                />
              )}
            </Field>
          </div>
        </Fieldset>

        {/* End (optional). */}
        <Fieldset legend="End (optional)">
          <DatePicker
            label="End date"
            value={end().date || null}
            onChange={(v) => setEnd("date", v)}
          />
          <div class="flex flex-wrap items-end gap-3">
            <Field label="Time">
              {(field) => (
                <Input
                  size="form"
                  {...field}
                  type="time"
                  value={end().time}
                  aria-label="End time"
                  onInput={(e) => setEnd("time", e.currentTarget.value)}
                />
              )}
            </Field>
          </div>
        </Fieldset>

        <Show when={props.eventDetails}>
          <RunOfShowField event={props.event} errors={props.itemErrors} onPatch={props.onPatch} />
        </Show>

        <Field label="Venue name" hint="Shown above the address on the invite.">
          {(field) => (
            <Input
              size="form"
              {...field}
              value={props.event.venueName ?? ""}
              placeholder="The Grounds of Alexandria"
              onInput={(e) =>
                props.onPatch({
                  venueName: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                })
              }
            />
          )}
        </Field>

        <Field label="Address">
          {(field) => (
            <Input
              size="form"
              {...field}
              value={props.event.address ?? ""}
              onInput={(e) =>
                props.onPatch({
                  address: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                })
              }
            />
          )}
        </Field>

        <Show when={props.eventDetails}>
          <Field
            label="Getting there (optional)"
            hint="Parking, transport and access. Shown last in the event's details."
          >
            {(field) => (
              <Textarea
                {...field}
                value={props.event.gettingThere ?? ""}
                rows={3}
                placeholder="Free parking on Sample Lane. The nearest station is a 10-minute walk."
                onInput={(e) =>
                  props.onPatch({
                    gettingThere: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                  })
                }
                // `resize-none` for the reason the dress-code field below gives.
                resize="none"
              />
            )}
          </Field>

          {/* Wording only: who may bring a plus-one is each guest's own
            permission, on the Households tab. The guest site never shows
            "Plus-ones welcome" to a household that has none. */}
          <Fieldset legend="Guest policy (optional)">
            <div class="flex flex-wrap gap-3">
              <Field label="Children" class="min-w-44 flex-1">
                {(field) => (
                  <Select
                    size="form"
                    {...field}
                    value={props.event.childrenPolicy ?? ""}
                    onChange={(e) =>
                      props.onPatch({ childrenPolicy: childrenPolicyOf(e.currentTarget.value) })
                    }
                  >
                    <For each={CHILDREN_POLICY_OPTIONS}>
                      {(option) => <option value={option.value}>{option.label}</option>}
                    </For>
                  </Select>
                )}
              </Field>
              <Field label="Plus-ones" class="min-w-44 flex-1">
                {(field) => (
                  <Select
                    size="form"
                    {...field}
                    value={props.event.plusOnePolicy ?? ""}
                    onChange={(e) =>
                      props.onPatch({ plusOnePolicy: plusOnePolicyOf(e.currentTarget.value) })
                    }
                  >
                    <For each={PLUS_ONE_POLICY_OPTIONS}>
                      {(option) => <option value={option.value}>{option.label}</option>}
                    </For>
                  </Select>
                )}
              </Field>
            </div>
            <Field
              label="Note"
              hint="Who may bring a plus-one is set per guest, on the Households tab."
            >
              {(field) => (
                <Textarea
                  {...field}
                  value={props.event.guestPolicyNote ?? ""}
                  rows={2}
                  placeholder="Babes in arms are welcome."
                  onInput={(e) =>
                    props.onPatch({
                      guestPolicyNote:
                        e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                    })
                  }
                  resize="none"
                />
              )}
            </Field>
          </Fieldset>
        </Show>

        <Field
          label="Description"
          hint="Shown under About in the event's details, and in guests' calendar entries."
        >
          {(field) => (
            <Textarea
              {...field}
              value={props.event.description}
              rows={4}
              onInput={(e) => props.onPatch({ description: e.currentTarget.value })}
              // `resize-none` for the reason the dress-code field below gives.
              resize="none"
            />
          )}
        </Field>

        <Field label="Dress code description">
          {(field) => (
            <Textarea
              {...field}
              value={props.event.dressCodeDescription ?? ""}
              rows={2}
              onInput={(e) =>
                props.onPatch({
                  dressCodeDescription:
                    e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                })
              }
              // This editor is a module view, and every module view
              // renders inside `ModuleShell`'s auto-sized frame, whose
              // reflow guard keys on width only. A vertically resizable
              // textarea holds its width steady while its height changes,
              // so the guard reads that as a content swap — keep textareas
              // in an auto-sized panel `resize-none`.
              resize="none"
            />
          )}
        </Field>

        {/* Dress-code palette — each swatch a name + a ColorPicker. */}
        <div ref={palette} class="flex flex-col gap-2">
          <span class={fieldLabel}>Dress code palette</span>
          <For each={props.event.dressCodePalette}>
            {(swatch, i) => (
              <div class="flex flex-wrap items-end gap-2">
                <Field labelHidden label={`Swatch ${i() + 1} name`} class="flex-1">
                  {(field) => (
                    <Input
                      size="form"
                      {...field}
                      data-swatch-name
                      value={swatch.name}
                      placeholder="Blush"
                      onInput={(e) => updateSwatch(i(), { name: e.currentTarget.value })}
                    />
                  )}
                </Field>
                <ColorPicker
                  label={`Swatch ${i() + 1} colour`}
                  value={swatch.color}
                  onChange={(c) => updateSwatch(i(), { color: c })}
                />
                <Button
                  variant="bareDanger"
                  size="sm"
                  type="button"
                  onClick={() => removeSwatch(i())}
                  aria-label={`Remove swatch ${i() + 1}`}
                >
                  Remove
                </Button>
              </div>
            )}
          </For>
          <Button
            variant="outline"
            size="sm"
            onClick={addSwatch}
            class="self-start"
            data-swatch-add
          >
            Add swatch
          </Button>
        </div>

        <Field label="Pinterest URL">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="url"
              value={props.event.pinterestUrl ?? ""}
              placeholder="https://www.pinterest.com/…"
              onInput={(e) =>
                props.onPatch({
                  pinterestUrl: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                })
              }
            />
          )}
        </Field>

        <Field label="Maps URL">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="url"
              value={props.event.mapsUrl ?? ""}
              placeholder="https://maps.google.com/…"
              onInput={(e) =>
                props.onPatch({
                  mapsUrl: e.currentTarget.value.length > 0 ? e.currentTarget.value : null,
                })
              }
            />
          )}
        </Field>

        <Button variant="primary" onClick={props.onClose} class="mt-2 self-start">
          Done
        </Button>
      </div>
    </Modal>
  );
}

/**
 * The event's run of show: a list of a time and a name, in the organiser's
 * order, reordered as the events list is — the grip, Arrow keys from it, and
 * the `sr-only` move buttons, all from `createSortableList`. Each change is one
 * patch of the whole list, which the draft merges by item key, so the row being
 * typed in keeps its node and its focus. The guest sheet reads the list in time
 * order from the event's start, so an item earlier on the clock than the start
 * is marked as reading after midnight.
 *
 * Focus goes somewhere on purpose whenever the control that had it goes: Add
 * item moves to the new item's name, and Remove to the next item's grip, else
 * the previous one's, else Add item. An item's own errors show under its
 * fields, and not for a new item until focus has left it, so a row is not
 * called wrong while it is still being filled in.
 */
function RunOfShowField(props: {
  event: DraftEvent;
  errors: FieldError[];
  onPatch: (patch: Parameters<ReturnType<typeof createGuestEventDraft>["updateEvent"]>[1]) => void;
}) {
  const items = () => props.event.runOfShow;
  const keys = createMemo(() => items().map((item) => item.key));
  const patch = (next: DraftRunOfShowItem[]) => props.onPatch({ runOfShow: next });
  /** An item with no name is "item N", the number its fields are labelled with. */
  const nameOf = (at: number) => items()[at]?.label.trim() || `item ${at + 1}`;

  const reorder = createSortableList({
    ids: keys,
    labelFor: (key) => nameOf(items().findIndex((item) => item.key === key)),
    noun: "item",
    onMove: (from, to) => {
      const next = [...items()];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      patch(next);
    },
    onPhase: (phase) => haptic(phase),
  });

  let root: HTMLDivElement | undefined;
  const focusIn = (selector: string, at: number) =>
    root?.querySelectorAll<HTMLElement>(selector)[at]?.focus();

  /** Items added here whose row focus has not left yet. */
  const [fresh, setFresh] = createSignal<ReadonlySet<string>>(new Set());
  const left = (key: string) => {
    if (!fresh().has(key)) return;
    const next = new Set(fresh());
    next.delete(key);
    setFresh(next);
  };

  /** A new item starts at the last one's time, the usual next step being later. */
  const add = () => {
    const item = runOfShowItem(items().at(-1)?.time ?? "");
    setFresh(new Set([...fresh(), item.key]));
    patch([...items(), item]);
    // Drawn first, so the new row is there to focus.
    flush();
    focusIn("[data-ros-name]", items().length - 1);
  };
  const update = (key: string, change: Partial<Pick<DraftRunOfShowItem, "time" | "label">>) => {
    const next = [...items()];
    const at = next.findIndex((item) => item.key === key);
    if (at === -1) return;
    next[at] = { ...next[at]!, ...change };
    patch(next);
  };
  const remove = (key: string) => {
    const at = items().findIndex((item) => item.key === key);
    left(key);
    patch(items().filter((item) => item.key !== key));
    // Drawn first, so the grips read are the ones left.
    flush();
    const grips = root?.querySelectorAll<HTMLElement>("[data-ros-grip]") ?? [];
    (grips[at] ?? grips[at - 1] ?? root?.querySelector<HTMLElement>("[data-ros-add]"))?.focus();
  };

  /** The start on the event's own clock, read once for every row. */
  const start = createMemo(() => startMinutes(props.event.startAt, props.event.timezone));

  /** The zone as the timezone field's hint spells it, for this event's date. */
  const zone = createMemo(() => {
    const name = props.event.timezone.trim();
    return name ? describeTimeZone(name, splitIso(props.event.startAt).date || null) : null;
  });

  /** An item's errors on one of its fields, held back while it is new. */
  const errorsFor = (key: string, field: "time" | "label") =>
    fresh().has(key)
      ? []
      : props.errors.filter((e) => e.item === key && e.field === field).map((e) => e.message);

  return (
    <Fieldset legend="Run of show (optional)">
      {/* `contents`, so the fieldset lays these out as its own children; the
          element is here to find the rows' controls by. */}
      <div ref={root} class="contents">
        <p class="font-body text-text-muted text-ui-xs leading-ui-snug">
          {zone() ? `Times are local to ${zone()}.` : "Times are the event's own."} Guests see them
          in time order from the event's start.
        </p>
        <Show when={items().length > 0}>
          <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
            <DragDropSensors />
            <ol class="m-0 flex list-none flex-col gap-2 p-0" data-testid="run-of-show">
              <SortableProvider ids={keys()}>
                <For each={items()}>
                  {(item, index) => (
                    <RunOfShowRow
                      item={item}
                      number={index() + 1}
                      afterMidnight={readsAfterMidnight(item.time, start())}
                      timeErrors={errorsFor(item.key, "time")}
                      labelErrors={errorsFor(item.key, "label")}
                      sortableItem={reorder.item(item.key, index, () => items().length)}
                      onTime={(time) => update(item.key, { time })}
                      onLabel={(label) => update(item.key, { label })}
                      onLeave={() => left(item.key)}
                      onRemove={() => remove(item.key)}
                    />
                  )}
                </For>
              </SortableProvider>
            </ol>
          </DragDropProvider>
          <p {...reorder.hintProps()}>{reorder.hintText}</p>
          <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
        </Show>
        <Button variant="outline" size="sm" onClick={add} class="self-start" data-ros-add>
          Add item
        </Button>
      </div>
    </Fieldset>
  );
}

/** One run-of-show item: its grip, its time and name, and a way to remove it. */
function RunOfShowRow(props: {
  item: DraftRunOfShowItem;
  number: number;
  afterMidnight: boolean;
  timeErrors: string[];
  labelErrors: string[];
  sortableItem: SortableItem;
  onTime: (time: string) => void;
  onLabel: (label: string) => void;
  onLeave: () => void;
  onRemove: () => void;
}) {
  const sortable = createSortable(props.item.key);
  const [dndState] = useDragDropContext()!;
  const name = () => props.item.label.trim() || `item ${props.number}`;
  const hintId = createUniqueId();

  return (
    <li
      ref={sortable.ref}
      // The transform is applied here, not by `ref`, so the grip alone is the
      // drag affordance (see `EventRowCard`).
      style={maybeTransformStyle(sortable.transform())}
      class={[
        "flex flex-col gap-1",
        {
          "relative z-10": sortable.isActiveDraggable(),
          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
            dndState.dragging() && !sortable.isActiveDraggable(),
        },
      ]}
      // The row is left when focus moves to something outside it.
      onFocusOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) props.onLeave();
      }}
    >
      {/* Wraps, and the fields keep a floor: a move button revealed on focus
          is wider than the space beside the grip on a phone, and pushes the
          fields and Remove onto the next line rather than under itself. */}
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center">
          <Button
            variant="bare"
            size="icon"
            {...sortable.dragActivators}
            {...props.sortableItem.gripProps()}
            class="cursor-grab touch-none active:cursor-grabbing"
            data-ros-grip
          >
            ⠿
          </Button>
          <span class="flex flex-col">
            <For each={[-1, 1] as const}>
              {(delta) => (
                <Button
                  variant="primary"
                  size="sm"
                  {...props.sortableItem.moveProps(delta)}
                  class="sr-only focus:not-sr-only focus:relative focus:z-20"
                >
                  {props.sortableItem.moveLabel(delta)}
                </Button>
              )}
            </For>
          </span>
        </div>
        <div class="flex min-w-34 flex-1 flex-wrap items-center gap-2">
          <Field
            labelHidden
            label={`Time of item ${props.number}`}
            errors={props.timeErrors}
            class="w-34"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                // The after-midnight line describes the time it is about.
                aria-describedby={
                  [field["aria-describedby"], props.afterMidnight ? hintId : undefined]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                type="time"
                value={props.item.time}
                onInput={(e) => props.onTime(e.currentTarget.value)}
              />
            )}
          </Field>
          <Field
            labelHidden
            label={`Item ${props.number}`}
            errors={props.labelErrors}
            class="min-w-32 flex-1"
          >
            {(field) => (
              <Input
                size="form"
                {...field}
                data-ros-name
                value={props.item.label}
                maxlength={MAX_RUN_OF_SHOW_LABEL}
                placeholder="Ceremony"
                onInput={(e) => props.onLabel(e.currentTarget.value)}
              />
            )}
          </Field>
        </div>
        <Button
          variant="bareDanger"
          size="icon"
          type="button"
          onClick={() => props.onRemove()}
          aria-label={`Remove ${name()}`}
        >
          ✕
        </Button>
      </div>
      <Show when={props.afterMidnight}>
        <p id={hintId} class="font-body text-text-muted text-ui-xs ml-8">
          Earlier than the start, so guests read it as after midnight.
        </p>
      </Show>
    </li>
  );
}
