import Button, { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestCenter,
  createDraggable,
  createDroppable,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  SortableProvider,
} from "@shared/sortable";
import { Chip, type ChipTone } from "@shared/ui/ui/chip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
} from "solid-js";
import { Portal } from "solid-js/web";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { downloadLockedExport, SEATING_VENUE_FILE } from "../lib/locked-exports";
import {
  copyName,
  guestName,
  nextPlanName,
  planReview,
  refusalMessage,
  type RsvpBadge,
  rsvpBadge,
  type SeatingChart,
  type SeatingGuest,
  type PlanScope,
  type SeatingPlan,
  SeatingRequestError,
  type SeatingTable,
  seatAnnouncement,
  seatingApi,
} from "../lib/seating-api";
import { sameButOrder } from "../lib/sortable-rows";
import { haptic } from "../lib/touch-feedback";
import { DownloadButton } from "./CsvExportButton";
import { FilterSelect } from "./FilterField";
import ReorderControls from "./ReorderControls";

const PLACE_CLASS = `${cardClass({ padding: "sm" })} transition-ui-colors duration-(--dur-fast) ease-(--ease-out)`;

/** The drop zone that unseats a guest dropped on it. Table ids are `stb_…`. */
const NOT_SEATED = "not-seated";

/** A word on every badge, so the colour never carries the meaning alone. */
const BADGE_TONE = {
  Declined: "danger",
  "Invite withdrawn": "danger",
  Maybe: "accent",
  "No reply": "neutral",
} as const satisfies Record<RsvpBadge, ChipTone>;

interface SeatingViewProps {
  weddingId: string;
  weddingSlug: string;
  /** Owner or editor: may set out tables and seat guests. A viewer reads. */
  canEdit: boolean;
  /** Owner: may download the venue file. */
  canManage: boolean;
}

/**
 * The seating chart for one event at a time ([[wiki/cire/cire-seating]]), one
 * of its plans at a time. An event can hold several plans — a copy to try an
 * idea in, a blank one to start again — and one is in use: the one the venue
 * file prints. The plan in use opens first; any other is chosen from the plan
 * picker, and editing it changes no other plan. Each plan lists what needs a
 * host's eye — guests seated who declined or whose invitation was withdrawn,
 * and guests who said yes with no seat — and never moves a seat by itself.
 *
 * Two ways to seat, move or unseat a guest, each complete on its own: drag
 * their row onto a table (or back onto "Not seated"), or choose a table from
 * their menu — the keyboard, screen-reader and phone path, since a touch drag
 * cannot scroll the page mid-gesture. Every change is said in the status line, which is also the
 * live region. Tables are re-ordered in "Arrange tables", a uniform list where
 * the sortable package's keyboard path applies as it does everywhere else.
 *
 * State is the view's own: it is dropped with the view, so it holds a wedding's
 * guest names only while the chart is on screen.
 */
export default function SeatingView(props: SeatingViewProps) {
  const { authFetch } = useAuth();
  const events = eventsAccessor(props.weddingId);
  const [eventsFailed, setEventsFailed] = createSignal(false);
  const [eventId, setEventId] = createSignal<string | null>(null);
  const [chart, setChart] = createSignal<SeatingChart | null>(null);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [status, setStatus] = createSignal("");

  /** A live region speaks only when its text changes; clear it first so a
   *  repeated sentence is said again. */
  const say = (message: string) => {
    setStatus("");
    setStatus(message);
  };

  onMount(() => {
    ensureEventsLoaded(props.weddingId, async () => {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/events")));
      if (res.status === 401) redirectToLogin();
      if (!res.ok) throw new Error(`events ${res.status}`);
      return (await res.json()) as EventRow[];
    }).catch((err: unknown) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setEventsFailed(true);
    });
  });

  const sortedEvents = createMemo(() =>
    (events() ?? []).toSorted((a, b) => a.sortOrder - b.sortOrder),
  );

  // The first event, once the list is in, unless one is already chosen.
  createEffect(() => {
    const first = sortedEvents()[0];
    if (eventId() === null && first) setEventId(first.id);
  });

  /** Bumped on each load, so a slow answer for an event or plan no longer on
   *  screen is dropped rather than painted over the current one. */
  let loadGeneration = 0;
  /** The event's chart in `planId`, or in its plan in use when `planId` is
   *  `null`. Nothing for an event no longer on screen: a plan write's
   *  follow-up read, after the host has moved to another event, would
   *  otherwise drop that event's read and paint the old event's chart, and
   *  the next seat would go to the old event's plan. */
  const load = async (id: string, planId: string | null = null) => {
    if (eventId() !== id) return;
    const generation = ++loadGeneration;
    setLoadFailed(false);
    try {
      const next = await seatingApi.chart(authFetch, props.weddingId, id, planId);
      if (generation === loadGeneration) setChart(next);
    } catch {
      if (generation === loadGeneration) setLoadFailed(true);
    }
  };
  createEffect(
    on(eventId, (id) => {
      setChart(null);
      if (id) void load(id);
    }),
  );

  /** The plan on screen, and the event's plan in use. */
  const shownPlan = createMemo(() => {
    const now = chart();
    return now?.plans.find((plan) => plan.id === now.planId) ?? null;
  });
  const planInUse = createMemo(() => chart()?.plans.find((plan) => plan.selected) ?? null);

  const tables = createMemo(() =>
    (chart()?.tables ?? []).toSorted((a, b) => a.sortOrder - b.sortOrder),
  );
  const tableById = createMemo(() => new Map(tables().map((t) => [t.id, t])));
  /** The tables' ids in order. Both lists iterate these and look each table up
   *  through `sameButOrder`, so a re-order moves a card or a row rather than
   *  rebuilding it (and a rename form left open stays open); any other change
   *  to a table rebuilds it, as an edit always has. */
  const tableIds = createMemo(() => tables().map((t) => t.id), undefined, {
    equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  });
  const tableRow = (id: string) =>
    createMemo(() => tableById().get(id), undefined, { equals: sameButOrder });
  const guestsAt = createMemo(() => {
    const byTable = new Map<string, SeatingGuest[]>();
    for (const guest of chart()?.guests ?? []) {
      const key = guest.tableId ?? NOT_SEATED;
      const list = byTable.get(key);
      if (list) list.push(guest);
      else byTable.set(key, [guest]);
    }
    return byTable;
  });
  const seatedCount = (tableId: string) => guestsAt().get(tableId)?.length ?? 0;

  const summary = createMemo(() => {
    const guests = chart()?.guests ?? [];
    const seated = guests.filter((g) => g.tableId !== null).length;
    const declined = guests.filter((g) => g.rsvp === "declined").length;
    const noReply = guests.filter((g) => g.rsvp === null && !g.withdrawn).length;
    return `${seated} of ${guests.length} seated · ${declined} declined · ${noReply} no reply`;
  });

  const patchGuest = (guestId: string, tableId: string | null) =>
    setChart((now) =>
      now
        ? { ...now, guests: now.guests.map((g) => (g.id === guestId ? { ...g, tableId } : g)) }
        : now,
    );

  /** Seat, move or unseat a guest in the plan on screen: shown at once, then
   *  saved; a refusal puts them back and says why. */
  async function seat(guest: SeatingGuest, tableId: string | null) {
    const id = eventId();
    if (!id || guest.tableId === tableId) return;
    const from = guest.tableId;
    const to = tableId === null ? null : (tableById().get(tableId) ?? null);
    const name = guestName(guest);
    // A full table is refused here, as the menu refuses it, rather than sent
    // for the server to refuse.
    if (to && seatedCount(to.id) >= to.capacity) {
      haptic("reject");
      say(refusalMessage("table_full", name, to.name));
      return;
    }
    patchGuest(guest.id, tableId);
    try {
      await seatingApi.seat(authFetch, props.weddingId, scope(id), guest.id, tableId);
      haptic("commit");
      say(seatAnnouncement(name, to, from));
    } catch (err) {
      patchGuest(guest.id, from);
      haptic("reject");
      say(
        refusalMessage(
          err instanceof SeatingRequestError ? err.code : null,
          name,
          to?.name ?? null,
        ),
      );
    }
  }

  // ── Tables ───────────────────────────────────────────────────────────────

  const [newName, setNewName] = createSignal("");
  const [newCapacity, setNewCapacity] = createSignal("10");

  /** Where the view's table, order and seat writes go: see `PlanScope`. */
  const scope = (id: string): PlanScope => ({ eventId: id, planId: chart()?.planId ?? null });

  async function addTable(e: Event) {
    e.preventDefault();
    const id = eventId();
    const capacity = Number(newCapacity());
    if (!id || !Number.isInteger(capacity) || capacity < 1) return;
    const name = newName().trim() || `Table ${tables().length + 1}`;
    try {
      const where = scope(id);
      const { table } = await seatingApi.createTable(authFetch, props.weddingId, where, {
        name,
        capacity,
      });
      setChart((now) => (now ? { ...now, tables: [...now.tables, table] } : now));
      setNewName("");
      // The event's first table made its plan in use: read the chart again
      // to show that plan.
      if (where.planId === null) await load(id);
      haptic("commit");
      say(`${table.name} added.`);
    } catch (err) {
      haptic("reject");
      say(
        err instanceof SeatingRequestError && err.code === "table_limit"
          ? "This plan already has as many tables as it can hold."
          : "Could not add that table.",
      );
    }
  }

  // ── Plans ────────────────────────────────────────────────────────────────

  /** A plan write is in flight: every plan control is locked until it
   *  answers, so a double press makes one plan, not two. Locked with
   *  `aria-disabled`, never `disabled`: a disabled button drops the focus to
   *  `<body>`, and the keyboard user who pressed it loses their place. */
  const [planBusy, setPlanBusy] = createSignal(false);
  const [renaming, setRenaming] = createSignal(false);
  const [planName, setPlanName] = createSignal("");

  /** Runs one plan write with the controls held, and says a refusal. */
  async function planWrite(write: () => Promise<void>, failed: string) {
    // The locked buttons swallow a press; this refuses the rest, the rename
    // field's Enter among them.
    if (planBusy()) return;
    setPlanBusy(true);
    try {
      await write();
      haptic("commit");
    } catch (err) {
      haptic("reject");
      say(
        err instanceof SeatingRequestError && err.code === "plan_limit"
          ? "This event already has as many plans as it can hold. Delete one first."
          : err instanceof SeatingRequestError && err.code === "plan_selected"
            ? "That plan is in use. Choose another plan to use first."
            : err instanceof SeatingRequestError && err.code === "copy_budget"
              ? "This wedding has copied as many tables and seats as it can today. Try again tomorrow, or start a new plan."
              : failed,
      );
    } finally {
      setPlanBusy(false);
      flushFocus();
    }
  }

  /** The control that takes the focus next; see `focusNext`. */
  let pendingFocus: (() => HTMLElement | undefined) | null = null;
  function flushFocus() {
    const target = pendingFocus;
    pendingFocus = null;
    if (target) queueMicrotask(() => target()?.focus());
  }

  /** Opens another plan from the picker. The picker is hidden while a rename
   *  form is open, so none is left open here. */
  function openPlan(planId: string) {
    const id = eventId();
    if (!id || planId === chart()?.planId) return;
    void load(id, planId);
  }

  /** A blank plan, opened. */
  const newPlan = () =>
    planWrite(async () => {
      const id = eventId();
      const now = chart();
      if (!id || !now) return;
      const { plan } = await seatingApi.createPlan(authFetch, props.weddingId, id, {
        name: nextPlanName(now.plans),
      });
      if (eventId() !== id) return;
      // A blank plan needs no read: no tables, and every guest the chart holds
      // unseated, less the withdrawn, whom a plan shows only while seated. A
      // load still in flight is dropped rather than painted over it.
      ++loadGeneration;
      setChart({
        ...now,
        plans: [...now.plans, plan],
        planId: plan.id,
        tables: [],
        guests: now.guests
          .filter((guest) => !guest.withdrawn)
          .map((guest) => Object.assign({}, guest, { tableId: null })),
      });
      say(`${plan.name} added, with no tables.`);
    }, "Could not add a plan.");

  /** A copy of the plan on screen, opened. */
  const duplicatePlan = () =>
    planWrite(async () => {
      const id = eventId();
      const source = shownPlan();
      if (!id || !source) return;
      const { plan } = await seatingApi.createPlan(authFetch, props.weddingId, id, {
        name: copyName(source.name),
        copyFrom: source.id,
      });
      await load(id, plan.id);
      say(`${plan.name} made from ${source.name}. Changes to it leave ${source.name} as it is.`);
    }, "Could not copy that plan.");

  // A plan control that goes away hands the focus to the control that takes
  // its place, so a keyboard user keeps their place: the name field when the
  // rename form opens, Rename when it closes, the plan picker when Use this
  // plan or Delete plan has done its work.
  let planPicker: HTMLSelectElement | undefined;
  let planNameField: HTMLInputElement | undefined;
  let renameButton: HTMLButtonElement | undefined;
  /** Focuses what `target` names once the controls are drawn and no plan write
   *  holds them disabled; a write in flight hands it on as it finishes. */
  const focusNext = (target: () => HTMLElement | undefined) => {
    pendingFocus = target;
    if (!planBusy()) flushFocus();
  };

  const startRename = () => {
    setPlanName(shownPlan()?.name ?? "");
    setRenaming(true);
    focusNext(() => planNameField);
  };

  const closeRename = () => {
    setRenaming(false);
    focusNext(() => renameButton);
  };

  const renamePlan = (e: Event) => {
    e.preventDefault();
    const plan = shownPlan();
    const name = planName().trim();
    if (!plan || !name) return;
    void planWrite(async () => {
      const { plan: saved } = await seatingApi.renamePlan(
        authFetch,
        props.weddingId,
        plan.id,
        name,
      );
      setChart((now) =>
        now ? { ...now, plans: now.plans.map((p) => (p.id === saved.id ? saved : p)) } : now,
      );
      closeRename();
      say(`${plan.name} renamed ${saved.name}.`);
    }, `Could not rename ${plan.name}.`);
  };

  /** Make the plan on screen the one in use, after the host says so. */
  const usePlan = () => {
    const id = eventId();
    const plan = shownPlan();
    const before = planInUse();
    if (!id || !plan || plan.selected) return;
    const ok = window.confirm(
      `Use ${plan.name} for this event? The venue file will print ${plan.name}` +
        (before ? ` instead of ${before.name}, which stays saved.` : "."),
    );
    if (!ok) return;
    void planWrite(async () => {
      await seatingApi.selectPlan(authFetch, props.weddingId, id, plan.id);
      setChart((now) =>
        now
          ? {
              ...now,
              plans: now.plans
                .map((p): SeatingPlan => ({ ...p, selected: p.id === plan.id }))
                .toSorted((a, b) => Number(b.selected) - Number(a.selected)),
            }
          : now,
      );
      focusNext(() => planPicker);
      say(`${plan.name} is now in use. The venue file prints it.`);
    }, `Could not start using ${plan.name}.`);
  };

  /** Delete the plan on screen, which is not the one in use, after the host
   *  says so; the plan in use opens. */
  const deletePlan = () => {
    const id = eventId();
    const plan = shownPlan();
    if (!id || !plan || plan.selected) return;
    const ok = window.confirm(
      `Delete ${plan.name}? Its tables and seats go with it. ${planInUse()?.name ?? "The plan in use"} stays in use.`,
    );
    if (!ok) return;
    void planWrite(async () => {
      await seatingApi.deletePlan(authFetch, props.weddingId, plan.id);
      await load(id);
      focusNext(() => planPicker);
      say(`${plan.name} deleted.`);
    }, `Could not delete ${plan.name}.`);
  };

  /** What the plan on screen asks a host to look at. */
  const review = createMemo(() => planReview(chart()?.guests ?? []));
  const reviewCount = () =>
    review().declinedSeated.length +
    review().withdrawnSeated.length +
    review().attendingUnseated.length;

  async function saveTable(table: SeatingTable, patch: { name: string; capacity: number }) {
    try {
      const { table: saved } = await seatingApi.updateTable(
        authFetch,
        props.weddingId,
        table.id,
        patch,
      );
      setChart((now) =>
        now ? { ...now, tables: now.tables.map((t) => (t.id === saved.id ? saved : t)) } : now,
      );
      haptic("commit");
      say(`${saved.name} saved.`);
      return true;
    } catch (err) {
      haptic("reject");
      say(
        err instanceof SeatingRequestError && err.code === "capacity_below_seated"
          ? `${table.name} has more guests seated than that. Move some first.`
          : `Could not save ${table.name}.`,
      );
      return false;
    }
  }

  async function deleteTable(table: SeatingTable) {
    const seated = seatedCount(table.id);
    const ok = window.confirm(
      seated > 0
        ? `Delete ${table.name}? Its ${seated} ${seated === 1 ? "guest goes" : "guests go"} back to Not seated.`
        : `Delete ${table.name}?`,
    );
    if (!ok) return;
    try {
      await seatingApi.deleteTable(authFetch, props.weddingId, table.id);
      setChart((now) =>
        now
          ? {
              ...now,
              tables: now.tables.filter((t) => t.id !== table.id),
              guests: now.guests.map((g) => (g.tableId === table.id ? { ...g, tableId: null } : g)),
            }
          : now,
      );
      haptic("commit");
      say(`${table.name} deleted.`);
    } catch {
      haptic("reject");
      say(`Could not delete ${table.name}.`);
    }
  }

  const arrange = createSortableList({
    ids: () => tables().map((t) => t.id),
    labelFor: (id) => untrack(() => tableById().get(String(id))?.name) ?? "table",
    noun: "table",
    onPhase: haptic,
    onMove: (from, to) => {
      const id = eventId();
      if (!id) return;
      const where = scope(id);
      const order = tables().map((t) => t.id);
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved!);
      const rank = new Map(order.map((tableId, i) => [tableId, i]));
      // Only a table whose place changed gets a new object.
      setChart((now) =>
        now
          ? {
              ...now,
              tables: now.tables.map((t) => {
                const sortOrder = rank.get(t.id) ?? t.sortOrder;
                return sortOrder === t.sortOrder ? t : { ...t, sortOrder };
              }),
            }
          : now,
      );
      seatingApi.reorderTables(authFetch, props.weddingId, where, order).catch(() => {
        arrange.clearAnnouncement();
        haptic("reject");
        say("Could not save the order of the tables.");
        void load(id, where.planId);
      });
    },
  });

  // ── Print ────────────────────────────────────────────────────────────────

  // Printing the page while the chart is on screen prints the chart. The sheet
  // is built when the page starts printing and dropped when it stops, so a
  // chart on screen keeps no hidden copy of itself current; <html> carries the
  // mark for the same span, and the stylesheet then hides every other child of
  // <body>. The button and the browser's own print both fire the pair.
  const [printing, setPrinting] = createSignal(false);
  onMount(() => {
    const before = () => {
      // With no chart on screen (loading, failed, no events) the page prints
      // as it looks.
      if (!chart()) return;
      document.documentElement.setAttribute("data-print-sheet", "");
      setPrinting(true);
    };
    const after = () => {
      setPrinting(false);
      document.documentElement.removeAttribute("data-print-sheet");
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    onCleanup(() => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
    });
  });

  // One download at a time, as every page download runs: the button is
  // `aria-disabled` until this settles, so a second press spends no second
  // call from the owner's export rate limit.
  const [downloading, setDownloading] = createSignal(false);
  async function downloadCsv() {
    setDownloading(true);
    try {
      await downloadLockedExport(authFetch, props.weddingId, props.weddingSlug, SEATING_VENUE_FILE);
    } catch {
      say("Could not download the seating chart. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div class="flex flex-col gap-6">
      <Show
        when={sortedEvents().length > 0}
        fallback={
          <Show
            when={events() !== null}
            fallback={
              <p class="font-body text-text-muted text-ui-sm">
                {eventsFailed() ? "Couldn't load your events. Refresh to try again." : "Loading…"}
              </p>
            }
          >
            <EmptyState
              title="No events yet"
              description="A seating chart belongs to one event. Add your events first."
            />
          </Show>
        }
      >
        <div class="flex flex-wrap items-end justify-between gap-4">
          <Field label="Event">
            {(field) => (
              <FilterSelect
                {...field}
                onChange={(e) => setEventId(e.currentTarget.value)}
                class="min-w-56"
              >
                {/* Each option carries its own selection, so a refreshed event
                    list, which rebuilds the options, keeps showing the event
                    whose chart is on screen. */}
                <For each={sortedEvents()}>
                  {(event) => (
                    <option value={event.id} selected={event.id === eventId()}>
                      {event.name}
                    </option>
                  )}
                </For>
              </FilterSelect>
            )}
          </Field>
          {/* The event picker is a filter — which chart to show — so it is a 28px
              pill, and the bar's actions beside it are its height (DESIGN.md
              §4, "One form-field height"). */}
          <div class="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              Print
            </Button>
            <Show when={props.canManage}>
              <DownloadButton
                label="Download seating CSV"
                busyLabel="Exporting seating…"
                busy={downloading()}
                onClick={() => void downloadCsv()}
              />
            </Show>
          </div>
        </div>

        <Show when={chart()?.plans.length ? chart() : null}>
          {(current) => (
            <section aria-label="Seating plans" class="flex flex-col gap-2">
              {/* Which plan to show is a filter, as the event is: a 28px pill
                  with its actions at its height. Renaming edits a value, so the
                  name field and its buttons are 34px (DESIGN.md §4, "One
                  form-field height"). */}
              <Show
                when={renaming()}
                fallback={
                  <div class="flex flex-wrap items-end gap-3">
                    <Field label="Plan">
                      {(field) => (
                        <FilterSelect
                          {...field}
                          ref={planPicker}
                          onChange={(e) => openPlan(e.currentTarget.value)}
                          class="min-w-56"
                        >
                          <For each={current().plans}>
                            {(plan) => (
                              <option value={plan.id} selected={plan.id === current().planId}>
                                {plan.selected ? `${plan.name} (in use)` : plan.name}
                              </option>
                            )}
                          </For>
                        </FilterSelect>
                      )}
                    </Field>
                    <Show when={props.canEdit}>
                      <div class="flex flex-wrap gap-2">
                        <Show when={shownPlan() && !shownPlan()?.selected}>
                          <Button
                            variant="primary"
                            size="sm"
                            aria-disabled={planBusy() ? "true" : undefined}
                            onClick={usePlan}
                          >
                            Use this plan
                          </Button>
                        </Show>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-disabled={planBusy() ? "true" : undefined}
                          onClick={() => void duplicatePlan()}
                        >
                          Duplicate
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-disabled={planBusy() ? "true" : undefined}
                          onClick={() => void newPlan()}
                        >
                          New plan
                        </Button>
                        <Button
                          ref={renameButton}
                          variant="quiet"
                          size="sm"
                          aria-disabled={planBusy() ? "true" : undefined}
                          onClick={startRename}
                        >
                          Rename
                        </Button>
                        <Show when={shownPlan() && !shownPlan()?.selected}>
                          <Button
                            variant="quietDanger"
                            size="sm"
                            aria-disabled={planBusy() ? "true" : undefined}
                            onClick={deletePlan}
                          >
                            Delete plan
                          </Button>
                        </Show>
                      </div>
                    </Show>
                  </div>
                }
              >
                <form class="flex flex-wrap items-end gap-2" onSubmit={renamePlan}>
                  <Field label="Plan name">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        ref={planNameField}
                        value={planName()}
                        maxLength={80}
                        onInput={(e) => setPlanName(e.currentTarget.value)}
                        class="w-56"
                      />
                    )}
                  </Field>
                  <Button
                    type="submit"
                    variant="primary"
                    size="form"
                    aria-disabled={planBusy() ? "true" : undefined}
                  >
                    Save
                  </Button>
                  <Button type="button" variant="quiet" size="form" onClick={closeRename}>
                    Cancel
                  </Button>
                </form>
              </Show>
              <p class="font-body text-text-muted text-ui-sm">
                {shownPlan()?.selected
                  ? "This plan is in use: the venue file prints it."
                  : `This plan is not in use. The venue file prints ${planInUse()?.name ?? "the plan in use"}.`}
              </p>
            </section>
          )}
        </Show>

        <div class="flex flex-col gap-1">
          <Show
            when={chart()}
            fallback={
              <p class="font-body text-text-muted text-ui-sm">
                {loadFailed()
                  ? "Couldn't load the seating chart. Refresh to try again."
                  : "Loading…"}
              </p>
            }
          >
            <p class="font-body text-text text-ui-sm" data-numeric>
              {summary()}
            </p>
          </Show>
          {/* The live region: every seat, move, refusal and table change is said
              here, and shown, so a sighted host sees what a screen reader hears. */}
          <output aria-live="polite" class="font-body text-gold-ink text-ui-sm block min-h-5">
            {status()}
          </output>
        </div>

        {/* What changed among the guests since the plan was arranged. A
            standing note, not an alert: it was there before the host looked,
            and nothing here moves a seat. */}
        <Show when={chart() && reviewCount() > 0}>
          <Notice tone="warn">
            <section aria-labelledby="seating-review-heading" class="flex flex-col gap-1">
              <h3 id="seating-review-heading" class="font-medium">
                {`Needs review: ${reviewCount()} ${reviewCount() === 1 ? "guest" : "guests"} in this plan`}
              </h3>
              <ul class="flex flex-col gap-0.5">
                <ReviewLine label="Seated, but declined" guests={review().declinedSeated} />
                <ReviewLine
                  label="Seated, but their invitation was withdrawn"
                  guests={review().withdrawnSeated}
                />
                <ReviewLine label="Said yes, but not seated" guests={review().attendingUnseated} />
              </ul>
            </section>
          </Notice>
        </Show>

        <Show when={chart()}>
          {(current) => (
            <>
              <Show when={props.canEdit}>
                {/* On a card bar (`FIELD_BAR_CLASS`), as the Budget, Registry,
                    Vendors and Checklist add forms are. */}
                <form class={FIELD_BAR_CLASS} onSubmit={addTable}>
                  <Field label="Table name">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        value={newName()}
                        placeholder={`Table ${tables().length + 1}`}
                        maxLength={80}
                        onInput={(e) => setNewName(e.currentTarget.value)}
                        class="w-48"
                      />
                    )}
                  </Field>
                  <Field label="Seats">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        type="number"
                        min="1"
                        max="100"
                        value={newCapacity()}
                        onInput={(e) => setNewCapacity(e.currentTarget.value)}
                        class="w-24"
                      />
                    )}
                  </Field>
                  <Button type="submit" variant="primary" size="form">
                    Add table
                  </Button>
                </form>

                <Show when={tables().length > 1}>
                  <Disclosure summary="Arrange tables">
                    <DragDropProvider {...arrange.dragHandlers} collisionDetector={closestCenter}>
                      <DragDropSensors />
                      <p {...arrange.hintProps()}>{arrange.hintText}</p>
                      <ol class="flex flex-col gap-1">
                        <SortableProvider ids={tableIds()}>
                          <For each={tableIds()}>
                            {(id, index) => (
                              <Show when={tableRow(id)()} keyed>
                                {(table) => (
                                  <ArrangeRow
                                    table={table}
                                    item={arrange.item(table.id, index, () => tableIds().length)}
                                  />
                                )}
                              </Show>
                            )}
                          </For>
                        </SortableProvider>
                      </ol>
                      <p {...arrange.liveRegionProps()}>{arrange.announcement()}</p>
                    </DragDropProvider>
                  </Disclosure>
                </Show>
              </Show>

              <DragDropProvider
                onDragStart={() => haptic("pickup")}
                onDragEnd={({ draggable, droppable }) => {
                  if (!droppable) return;
                  const guest = current().guests.find((g) => g.id === draggable.id);
                  if (!guest) return;
                  void seat(guest, droppable.id === NOT_SEATED ? null : String(droppable.id));
                }}
              >
                <DragDropSensors />
                <div class="grid gap-6 @4xl/panel:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]">
                  <Place
                    id={NOT_SEATED}
                    title="Not seated"
                    class="self-start"
                    guests={guestsAt().get(NOT_SEATED) ?? []}
                    tables={tables()}
                    seatedCount={seatedCount}
                    canEdit={props.canEdit}
                    onSeat={seat}
                  />
                  <div class="flex flex-col gap-4">
                    <Show
                      when={tables().length > 0}
                      fallback={
                        <EmptyState
                          title="No tables yet"
                          description={
                            props.canEdit
                              ? "Add a table, then drag guests onto it or choose their table from their menu."
                              : "Nobody has set out tables for this event yet."
                          }
                        />
                      }
                    >
                      <For each={tableIds()}>
                        {(id) => (
                          <Show when={tableRow(id)()} keyed>
                            {(table) => (
                              <Place
                                id={table.id}
                                title={table.name}
                                table={table}
                                guests={guestsAt().get(table.id) ?? []}
                                tables={tables()}
                                seatedCount={seatedCount}
                                canEdit={props.canEdit}
                                onSeat={seat}
                                onSave={(patch) => saveTable(table, patch)}
                                onDelete={() => void deleteTable(table)}
                              />
                            )}
                          </Show>
                        )}
                      </For>
                    </Show>
                  </div>
                </div>
              </DragDropProvider>

              <Show when={printing()}>
                <Portal ref={markPrintSheet}>
                  <PrintSheet
                    chart={current()}
                    planName={shownPlan()?.name ?? null}
                    tables={tables()}
                    guestsAt={guestsAt()}
                  />
                </Portal>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}

/** One kind of thing a plan asks a host to look at, with the guests it names;
 *  nothing when it names nobody. */
function ReviewLine(props: { label: string; guests: SeatingGuest[] }) {
  return (
    <Show when={props.guests.length > 0}>
      <li>
        <span class="font-medium">{`${props.label} (${props.guests.length})`}</span>
        {`: ${props.guests.map(guestName).join(", ")}`}
      </li>
    </Show>
  );
}

function ArrangeRow(props: {
  table: SeatingTable;
  item: ReturnType<ReturnType<typeof createSortableList>["item"]>;
}) {
  const sortable = createSortable(props.table.id);
  return (
    <li
      ref={sortable.ref}
      style={maybeTransformStyle(sortable.transform())}
      class="bg-surface/30 flex items-center gap-2 rounded-sm px-2 py-1"
      classList={{ "relative z-30 shadow-(--elev-2)": sortable.isActiveDraggable() }}
    >
      <ReorderControls sortable={sortable} item={props.item} />
      <span class="font-body text-text text-ui-sm">{props.table.name}</span>
    </li>
  );
}

/**
 * The "Not seated" list or one table: a drop zone holding guest rows. A table
 * also carries its count and, for an editor, its rename and delete.
 */
function Place(props: {
  id: string;
  title: string;
  table?: SeatingTable;
  guests: SeatingGuest[];
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  canEdit: boolean;
  onSeat: (guest: SeatingGuest, tableId: string | null) => Promise<void>;
  onSave?: (patch: { name: string; capacity: number }) => Promise<boolean>;
  onDelete?: () => void;
  class?: string;
}) {
  const zone = createDroppable(props.id);
  const headingId = createUniqueId();
  const [editing, setEditing] = createSignal(false);
  const [name, setName] = createSignal("");
  const [capacity, setCapacity] = createSignal("");

  const startEdit = () => {
    setName(props.table?.name ?? "");
    setCapacity(String(props.table?.capacity ?? ""));
    setEditing(true);
  };
  const save = async (e: Event) => {
    e.preventDefault();
    const seats = Number(capacity());
    if (!props.onSave || !name().trim() || !Number.isInteger(seats) || seats < 1) return;
    if (await props.onSave({ name: name().trim(), capacity: seats })) setEditing(false);
  };

  return (
    <section
      ref={zone.ref}
      aria-labelledby={editing() ? undefined : headingId}
      aria-label={editing() ? props.title : undefined}
      data-table-id={props.table?.id}
      data-over={zone.isOver() ? "true" : "false"}
      class={`${PLACE_CLASS} ${props.class ?? ""}`}
      classList={{ "border-gold bg-gold/10": zone.isOver() }}
    >
      <Show
        when={!editing()}
        fallback={
          <form class="flex flex-wrap items-end gap-2" onSubmit={(e) => void save(e)}>
            <Input
              size="form"
              aria-label={`Name of ${props.title}`}
              value={name()}
              maxLength={80}
              onInput={(e) => setName(e.currentTarget.value)}
              class="w-44"
            />
            <Input
              size="form"
              aria-label={`Seats at ${props.title}`}
              type="number"
              min="1"
              max="100"
              value={capacity()}
              onInput={(e) => setCapacity(e.currentTarget.value)}
              class="w-20"
            />
            <Button type="submit" variant="primary" size="form">
              Save
            </Button>
            <Button variant="quiet" size="form" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </form>
        }
      >
        <header class="flex flex-wrap items-baseline justify-between gap-2">
          <Eyebrow as="h3" id={headingId} tone="muted">
            {props.title}
          </Eyebrow>
          <div class="flex items-center gap-2">
            <Show when={props.table}>
              {(table) => (
                <span class="font-body text-text-muted text-ui-sm" data-numeric>
                  {`${props.seatedCount(table().id)} of ${table().capacity}`}
                </span>
              )}
            </Show>
            <Show when={props.canEdit && props.table}>
              <Button
                variant="quiet"
                size="sm"
                aria-label={`Edit ${props.title}`}
                onClick={startEdit}
              >
                Edit
              </Button>
              <Button
                variant="quiet"
                size="sm"
                aria-label={`Delete ${props.title}`}
                onClick={() => props.onDelete?.()}
              >
                Delete
              </Button>
            </Show>
          </div>
        </header>
      </Show>
      <Show
        when={props.guests.length > 0}
        fallback={
          <p class="font-body text-text-muted text-ui-sm">
            {props.table
              ? props.canEdit
                ? "Drop guests here."
                : "No one seated yet."
              : "Everyone is seated."}
          </p>
        }
      >
        <ul class="flex flex-col gap-1">
          <For each={props.guests}>
            {(guest) => (
              <GuestRow
                guest={guest}
                tables={props.tables}
                seatedCount={props.seatedCount}
                canEdit={props.canEdit}
                onSeat={props.onSeat}
              />
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}

/** A guest's "Seat" or "Move": a word that opens a menu, so `subtle`'s text
 *  action, with padding kept so the word is a 24px target. */
const menuTriggerClass = `${buttonClass({ variant: "subtle", size: "sm" })} shrink-0 px-2 py-1`;

/** The seat menu's trigger, with the plain button's look it replaces: the
 *  menu's trigger renders as it (`as`), as it would a `Button`. */
function SeatButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} class={menuTriggerClass} />;
}

/** The keys a menu button opens on, as Kobalte's trigger takes them. */
const MENU_OPEN_KEYS = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

/** Hands the event that opened a guest's menu to the menu's own trigger. */
type MenuOpener = (trigger: HTMLElement) => void;

function GuestRow(props: {
  guest: SeatingGuest;
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  canEdit: boolean;
  onSeat: (guest: SeatingGuest, tableId: string | null) => Promise<void>;
}) {
  const item = createDraggable(props.guest.id);
  const name = () => guestName(props.guest);
  const badge = () => rsvpBadge(props.guest);
  return (
    <li
      ref={item.ref}
      style={maybeTransformStyle(item.transform())}
      class="bg-surface flex items-center gap-2 rounded-sm px-2 py-1.5"
      classList={{ "relative z-30 shadow-(--elev-2)": item.isActiveDraggable() }}
    >
      <Show when={props.canEdit && !props.guest.withdrawn}>
        {/* Pointer only. The menu beside it is the keyboard path, so the
            handle stays out of the tab order and out of the accessibility tree. */}
        <button
          type="button"
          tabindex="-1"
          aria-hidden="true"
          data-drag-handle
          class="text-text-faint hover:text-text min-h-6 min-w-6 cursor-grab touch-none active:cursor-grabbing"
          {...item.dragActivators}
        >
          ⠿
        </button>
      </Show>
      <span class="font-body text-text text-ui-sm min-w-0 flex-1 truncate">{name()}</span>
      <Show when={badge()}>
        {(word) => (
          <Chip variant="outline" tone={BADGE_TONE[word()]} data-rsvp-badge>
            {word()}
          </Chip>
        )}
      </Show>
      <Show when={props.canEdit}>
        <GuestMenu
          guest={props.guest}
          tables={props.tables}
          seatedCount={props.seatedCount}
          onSeat={props.onSeat}
        />
      </Show>
    </li>
  );
}

/**
 * A guest's seat menu. Until it is first used it is a plain button that looks
 * like the menu's trigger, so a chart of a thousand guests builds no menu state
 * nobody opens. The event that opens it is replayed on Kobalte's own trigger,
 * so the menu opens as Kobalte's would: on a mouse press; on a tap's click, and
 * on a click no press came before (a screen reader's or voice control's); and
 * on the keys of a menu button, where Enter, Space and ArrowDown focus the
 * first item and ArrowUp the last. The state is the menu's own, so a menu
 * mounted again (an editor's role restored) starts closed.
 */
function GuestMenu(props: {
  guest: SeatingGuest;
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  onSeat: (guest: SeatingGuest, tableId: string | null) => Promise<void>;
}) {
  const action = () => (props.guest.tableId === null ? "Seat" : "Move");
  const label = () => `${action()} ${guestName(props.guest)}`;
  const choices = () => (props.guest.withdrawn ? [] : props.tables);
  const [opener, setOpener] = createSignal<MenuOpener | null>(null);
  const replay = (handOver: MenuOpener) => setOpener(() => handOver);
  // A click no press came before; the trigger below opens on one.
  const click: MenuOpener = (trigger) => trigger.click();
  return (
    <Show
      when={opener()}
      fallback={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded="false"
          aria-label={label()}
          class={menuTriggerClass}
          onPointerDown={(e) => {
            if (e.pointerType === "touch" || e.button !== 0) return;
            // Kobalte opens on a press of anything but a touch.
            replay((trigger) =>
              trigger.dispatchEvent(
                new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
              ),
            );
          }}
          // A mouse press has already swapped this button out by its click, so
          // a click that reaches it is a tap's or one no press came before.
          onClick={() => replay(click)}
          onKeyDown={(e) => {
            if (!MENU_OPEN_KEYS.has(e.key)) return;
            e.preventDefault();
            const key = e.key;
            replay((trigger) => {
              // Focus moves from this button to the trigger in the same task,
              // so assistive tech hears one move, not one to the page between.
              trigger.focus({ preventScroll: true });
              trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
            });
          }}
        >
          {action()}
        </button>
      }
    >
      {(open) => {
        let trigger!: HTMLButtonElement;
        onMount(() => open()(trigger));
        return (
          <DropdownMenu placement="bottom-end" gutter={4}>
            <DropdownMenuTrigger
              as={SeatButton}
              ref={trigger}
              aria-label={label()}
              onClick={(e: MouseEvent & { currentTarget: HTMLButtonElement }) => {
                // A click no press came before opens the menu, as a tap's does.
                if (e.detail === 0) e.currentTarget.dataset.pointerType = "touch";
              }}
            >
              {action()}
            </DropdownMenuTrigger>
            <DropdownMenuContent variant="accent" class="max-h-80 min-w-56 overflow-y-auto">
              <DropdownMenuRadioGroup
                value={props.guest.tableId ?? NOT_SEATED}
                onChange={(value) =>
                  void props.onSeat(props.guest, value === NOT_SEATED ? null : value)
                }
              >
                <DropdownMenuRadioItem value={NOT_SEATED}>Not seated</DropdownMenuRadioItem>
                <For each={choices()}>
                  {(table) => {
                    const seated = () => props.seatedCount(table.id);
                    const full = () =>
                      seated() >= table.capacity && props.guest.tableId !== table.id;
                    return (
                      <DropdownMenuRadioItem value={table.id} disabled={full()}>
                        <span class="min-w-0 flex-1 truncate">{table.name}</span>
                        <span class="sr-only">, </span>
                        {/* The secondary ink: `--text-faint` reads under 4.5:1. */}
                        <span class="text-text-muted" data-numeric>
                          {`${seated()} of ${table.capacity}`}
                        </span>
                      </DropdownMenuRadioItem>
                    );
                  }}
                </For>
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      }}
    </Show>
  );
}

/** Marks the print sheet's portal as the one child of <body> that prints.
 *  A named function rather than an arrow written in the `ref`: Solid compiles a
 *  component's `ref` expression as written, and one wrapped in a condition (as
 *  the mutation tester wraps every arrow) is never called. */
function markPrintSheet(el: HTMLDivElement) {
  el.setAttribute("data-print-sheet", "");
}

/** What the page prints while the chart is on screen: every table of the
 *  event with the guests at it, for the venue. Seated guests only. */
function PrintSheet(props: {
  chart: SeatingChart;
  planName: string | null;
  tables: SeatingTable[];
  guestsAt: Map<string, SeatingGuest[]>;
}) {
  return (
    <article class="seating-print-sheet">
      <h1>{props.chart.event.name}</h1>
      <p>{props.planName ? `Seating chart: ${props.planName}` : "Seating chart"}</p>
      <For each={props.tables}>
        {(table) => (
          <section>
            <h2>
              {table.name}{" "}
              <span>{`(${props.guestsAt.get(table.id)?.length ?? 0} of ${table.capacity})`}</span>
            </h2>
            <ol>
              <For each={props.guestsAt.get(table.id) ?? []}>
                {(guest) => {
                  const note = guest.withdrawn
                    ? "invite withdrawn"
                    : guest.rsvp === "declined"
                      ? "declined"
                      : null;
                  return (
                    <li>
                      {guestName(guest)}
                      {note ? ` (${note})` : ""}
                    </li>
                  );
                }}
              </For>
            </ol>
          </section>
        )}
      </For>
    </article>
  );
}
