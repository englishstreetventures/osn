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
  markEventsStale,
  noteEventsUnread,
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
  type RemovalCounts,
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
  clears: RemovalCounts | null;
  invitationRemoves?: number;
  eventsChanged?: number;
}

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
  let rowsBox!: HTMLDivElement;

  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [stale, setStale] = createSignal(false);
  const [replayNotes, setReplayNotes] = createSignal<string[]>([]);
  const [preview, setPreview] = createSignal<PreviewResponse | null>(null);
  const shownPreview = heldWhileClosing(preview);
  const [editingKey, setEditingKey] = createSignal<string | null>(null);

  const eventKeys = createMemo(() => store.draft.events.map((e) => e.key));

  const nameForKey = (key: Id) =>
    store.draft.events.find((e) => e.key === key)?.name || UNNAMED_EVENT;

  const reorder = createSortableList({
    ids: eventKeys,
    labelFor: nameForKey,
    noun: "event",
    onMove: (from, to) => store.reorderEvents(from, to),
    onPhase: (phase) => haptic(phase),
  });

  const changesUrl = (op: string) => apiUrl(weddingPath(props.weddingId, `/changes/${op}`));

  async function fetchRows(knownRevision?: string) {
    const revision =
      knownRevision ??
      (await loadHeadRevision(authFetch, props.weddingId).catch((err: unknown) => {
        noteEventsUnread(props.weddingId);
        throw err;
      }));
    markEventsStale(props.weddingId);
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
      if (err instanceof HeadRefusedError && !gone) {
        store.reset();
        setLoadError(
          "You can no longer edit the schedule. Reload the page to see your current access.",
        );
      }
    }
  }

  onSettled(() => {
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

  createEffect(store.dirty, (dirty) => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  });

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
        if (isPreviewExpired(body)) {
          setPreview(null);
          throw new Error(
            "This preview has expired. Press Save changes to preview your edits again.",
          );
        }
        if (res.status === 409) {
          throw new Error(
            body.error ?? "The schedule changed elsewhere. Re-open Save to preview afresh.",
          );
        }
        throw new Error(body.error ?? `Apply failed (${res.status})`);
      }
      const applied: unknown = await res.json().catch(() => null);
      invalidateEvents(props.weddingId);
      scheduleChanged(props.weddingId);
      invalidateGuests(props.weddingId);
      guestListChanged(props.weddingId);
      setPreview(null);
      setEditingKey(null);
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

      <div
        ref={rowsBox}
        class={`flex flex-col gap-8 empty:hidden ${CLEAR_OF_SAVE_BAR}`}
        aria-busy={!store.loaded() && !loadError() ? "true" : undefined}
      >
        <Show when={!store.loaded() && !loadError()}>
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

            <p {...reorder.hintProps()}>{reorder.hintText}</p>
            <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
          </Show>
        </Show>
      </div>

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
            onClose={() => setEditingKey(null)}
          />
        )}
      </Show>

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
              invitationRemoves={p().invitationRemoves}
              eventsChanged={p().eventsChanged}
              busy={busy()}
              confirmLabel="Confirm & save"
              onConfirm={(choice) => void handleApply(choice)}
              onCancel={() => setPreview(null)}
            />
          )}
        </Show>
      </Modal>

      <Show when={store.loaded() && store.dirty()}>
        {(_shown) => {
          const saveBar = saveBarHeight(() => rowsBox, { column: true });
          return (
            <Portal>
              <div
                ref={saveBar}
                class="border-border bg-surface/95 bar-rise fixed inset-x-0 bottom-(--foot-h) z-40 border-t backdrop-blur max-[20rem]:max-h-[40svh] max-[20rem]:overflow-y-auto max-[20rem]:overscroll-contain"
              >
                <div class="save-bar-column flex flex-wrap items-center justify-between gap-3 py-3">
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
                <Show when={store.warnings().length > 0 && !hasErrors()}>
                  <div class="save-bar-column pb-3">
                    <Notice tone="warn" size="inline">
                      {store.warnings().join(" ")}
                    </Notice>
                  </div>
                </Show>
                <Show when={saveError()}>
                  <div class="save-bar-column pb-3">
                    <Notice
                      tone="danger"
                      alert
                      action={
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

function EventRowCard(props: {
  event: DraftEvent;
  index: number;
  count: number;
  hasError: boolean;
  hasStored: boolean;
  onEdit: () => void;
  onDelete: () => void;
  sortableItem: SortableItem;
}) {
  const sortable = createSortable(props.event.key);
  const [dndState] = useDragDropContext()!;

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
      style={maybeTransformStyle(sortable.transform())}
      class={[
        EVENT_ROW_CLASS,
        {
          "border-error/50": props.hasError,
          "border-warn/50": props.hasStored && !props.hasError,
          "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)": sortable.isActiveDraggable(),
          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
            dndState.dragging() && !sortable.isActiveDraggable(),
        },
      ]}
    >
      <div class="flex items-center max-[20rem]:flex-wrap">
        <Button
          variant="bare"
          size="icon"
          {...sortable.dragActivators}
          {...props.sortableItem.gripProps()}
          class="cursor-grab touch-none active:cursor-grabbing"
        >
          ⠿
        </Button>

        <span class="flex flex-col">
          {moveButton(-1)}
          {moveButton(1)}
        </span>
      </div>

      <div class="min-w-0 flex-1">
        <p class="font-display text-text text-ui-md truncate @max-[20rem]/frame:wrap-anywhere @max-[20rem]/frame:whitespace-normal">
          {props.event.name || <span class="text-text-muted not-italic">{UNNAMED_EVENT}</span>}
        </p>
        <p class="font-body text-text-muted text-ui-sm truncate @max-[20rem]/frame:whitespace-normal">
          <Show when={props.event.startAt} fallback="No start time set">
            {formatEventWhen(props.event.startAt, props.event.endAt, props.event.timezone)}
          </Show>
          {props.event.timezone ? ` · ${props.event.timezone}` : ""}
        </p>
        <Show when={props.hasError}>
          <p class="text-error text-ui-sm">This event has errors — open it to fix them.</p>
        </Show>
        <Show when={props.hasStored && !props.hasError}>
          <Notice size="inline" tone="warn">
            Saved details need fixing — open it to see them.
          </Notice>
        </Show>
        <Show when={props.event.id === null}>
          <Chip variant="outline" tone="accent" class="mt-1 max-[20rem]:whitespace-normal">
            New — saved on apply
          </Chip>
        </Show>
      </div>

      <div class="flex items-center gap-2 @max-[20rem]/frame:basis-full @max-[20rem]/frame:flex-wrap">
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

const fieldLabel = "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase";

function EventDrawer(props: {
  event: DraftEvent;
  errors: string[];
  itemErrors: FieldError[];
  storedErrors: string[];
  eventDetails: boolean;
  onPatch: (patch: Parameters<ReturnType<typeof createGuestEventDraft>["updateEvent"]>[1]) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = createSignal(true);
  const dismiss = () => {
    if (!open()) return;
    haptic("dismiss");
    setOpen(false);
  };
  const start = createMemo(() => splitIso(props.event.startAt));
  const end = createMemo(() => splitIso(props.event.endAt));

  const stamped = (parts: DateTimeParts, zone: string): DateTimeParts => ({
    ...parts,
    offset: zoneOffset(zone, parts.date, parts.time) ?? parts.offset,
  });

  const setStart = (part: "date" | "time", value: string | null) => {
    const next = { ...start(), [part]: value ?? "" };
    props.onPatch({ startAt: joinIso(stamped(next, props.event.timezone)) });
  };
  const setEnd = (part: "date" | "time", value: string | null) => {
    const next = { ...end(), [part]: value ?? "" };
    props.onPatch({ endAt: joinIso(stamped(next, props.event.timezone)) });
  };

  const restamp = (value: string, parts: DateTimeParts, zone: string) =>
    parts.date === "" ? value : joinIso(stamped(parts, zone));
  const setTimezone = (zone: string) => {
    props.onPatch({
      timezone: zone,
      startAt: restamp(props.event.startAt, start(), zone),
      endAt: restamp(props.event.endAt, end(), zone),
    });
  };

  const zoneHint = createMemo(() => {
    const zone = props.event.timezone.trim();
    if (zone.length === 0) return "Pick the zone the event's times are in.";
    return `Times below are local to ${describeTimeZone(zone, start().date || null)}.`;
  });

  const zoneGroups = createMemo(() => timeZoneGroups(props.event.timezone));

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
  let palette: HTMLDivElement | undefined;
  const removeSwatch = (i: number) => {
    props.onPatch({
      dressCodePalette: props.event.dressCodePalette.filter((_, idx) => idx !== i),
    });
    flush();
    const names = palette?.querySelectorAll<HTMLElement>("[data-swatch-name]") ?? [];
    (names[i] ?? names[i - 1] ?? palette?.querySelector<HTMLElement>("[data-swatch-add]"))?.focus();
  };

  return (
    <Modal
      open={open()}
      onClose={dismiss}
      afterClose={props.onClose}
      label="Edit event"
      presentation="drawer"
      class="max-w-md"
    >
      <div class="mb-6 flex items-center justify-between">
        <h2 class="font-display text-gold-ink text-ui-lg">Event details</h2>
        <Button variant="bare" size="icon" type="button" onClick={dismiss} aria-label="Close">
          ✕
        </Button>
      </div>

      <Show when={props.errors.length > 0}>
        <Notice tone="danger" alert class="mb-5">
          <For each={props.errors}>{(msg) => <p>{msg}</p>}</For>
        </Notice>
      </Show>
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

        <Fieldset legend="Start">
          <DatePicker
            label="Start date"
            value={start().date || null}
            onChange={(v) => setStart("date", v)}
          />
          <div class="flex flex-wrap items-end gap-3">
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
                resize="none"
              />
            )}
          </Field>

          <Fieldset legend="Guest policy (optional)">
            <div class="flex flex-wrap gap-3">
              <Field label="Children" class="min-w-44 flex-1 max-[20rem]:min-w-[min(100%,11rem)]">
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
              <Field label="Plus-ones" class="min-w-44 flex-1 max-[20rem]:min-w-[min(100%,11rem)]">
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
              resize="none"
            />
          )}
        </Field>

        <div ref={palette} class="flex flex-col gap-2">
          <span class={fieldLabel}>Dress code palette</span>
          <For each={props.event.dressCodePalette} keyed={false}>
            {(swatch, i) => (
              <div class="flex flex-wrap items-end gap-2">
                <Field labelHidden label={`Swatch ${i + 1} name`} class="flex-1">
                  {(field) => (
                    <Input
                      size="form"
                      {...field}
                      data-swatch-name
                      value={swatch().name}
                      placeholder="Blush"
                      onInput={(e) => updateSwatch(i, { name: e.currentTarget.value })}
                    />
                  )}
                </Field>
                <ColorPicker
                  label={`Swatch ${i + 1} colour`}
                  value={swatch().color}
                  onChange={(c) => updateSwatch(i, { color: c })}
                />
                <Button
                  variant="bareDanger"
                  size="sm"
                  type="button"
                  onClick={() => removeSwatch(i)}
                  aria-label={`Remove swatch ${i + 1}`}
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

        <Button variant="primary" onClick={dismiss} class="mt-2 self-start">
          Done
        </Button>
      </div>
    </Modal>
  );
}

function RunOfShowField(props: {
  event: DraftEvent;
  errors: FieldError[];
  onPatch: (patch: Parameters<ReturnType<typeof createGuestEventDraft>["updateEvent"]>[1]) => void;
}) {
  const items = () => props.event.runOfShow;
  const keys = createMemo(() => items().map((item) => item.key));
  const patch = (next: DraftRunOfShowItem[]) => props.onPatch({ runOfShow: next });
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

  const [fresh, setFresh] = createSignal<ReadonlySet<string>>(new Set());
  const left = (key: string) => {
    if (!fresh().has(key)) return;
    const next = new Set(fresh());
    next.delete(key);
    setFresh(next);
  };

  const add = () => {
    const item = runOfShowItem(items().at(-1)?.time ?? "");
    setFresh(new Set([...fresh(), item.key]));
    patch([...items(), item]);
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
    flush();
    const grips = root?.querySelectorAll<HTMLElement>("[data-ros-grip]") ?? [];
    (grips[at] ?? grips[at - 1] ?? root?.querySelector<HTMLElement>("[data-ros-add]"))?.focus();
  };

  const start = createMemo(() => startMinutes(props.event.startAt, props.event.timezone));

  const zone = createMemo(() => {
    const name = props.event.timezone.trim();
    return name ? describeTimeZone(name, splitIso(props.event.startAt).date || null) : null;
  });

  const errorsFor = (key: string, field: "time" | "label") =>
    fresh().has(key)
      ? []
      : props.errors.filter((e) => e.item === key && e.field === field).map((e) => e.message);

  return (
    <Fieldset legend="Run of show (optional)">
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
      style={maybeTransformStyle(sortable.transform())}
      class={[
        "flex flex-col gap-1",
        {
          "relative z-10": sortable.isActiveDraggable(),
          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
            dndState.dragging() && !sortable.isActiveDraggable(),
        },
      ]}
      onFocusOut={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) props.onLeave();
      }}
    >
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center max-[20rem]:flex-wrap">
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
        <div class="flex min-w-34 flex-1 flex-wrap items-center gap-2 max-[20rem]:min-w-[min(100%,8.5rem)]">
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
            class="min-w-32 flex-1 max-[20rem]:min-w-[min(100%,8rem)]"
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
