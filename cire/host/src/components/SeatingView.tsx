import Button, { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import Eyebrow from "@cire/ui/eyebrow";
import LateIn from "@cire/ui/late-in";
import lazyPart from "@cire/ui/lazy-part";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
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
import { Chip } from "@shared/ui/ui/chip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Portal, type JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  For,
  Loading,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { browserHasSwiped } from "../lib/browser-swipe";
import { TOO_MANY_DOWNLOADS } from "../lib/download-limit";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import {
  downloadLockedExport,
  LockedExportError,
  SEATING_VENUE_FILE,
  sessionExpired,
} from "../lib/locked-exports";
import { createPrintSheet } from "../lib/print-sheet";
import {
  LAYOUT_BUDGET_WORDS,
  byChair,
  chairLabel,
  copyName,
  guestName,
  lowerQuestion,
  nextPlanName,
  planReview,
  refusalMessage,
  RSVP_BADGE_TONE,
  rsvpBadge,
  type SeatingChart,
  type SeatingFeature,
  type SeatingGuest,
  type SeatingHousehold,
  type SeatingRoom,
  type PlanScope,
  type SeatingPlan,
  SeatingRequestError,
  type SeatingTable,
  type TableUpdate,
  seatAnnouncement,
  unseatedMessage,
  seatingApi,
} from "../lib/seating-api";
import { undoKey } from "../lib/seating-arrange";
import type { ArrangeController } from "../lib/seating-arrange-controller";
import { chairsFirst, partyOf } from "../lib/seating-seats";
import { swapSeatingView } from "../lib/seating-swap";
import { shortName } from "../lib/short-name";
import { sameButOrder } from "../lib/sortable-rows";
import { haptic } from "../lib/touch-feedback";
import { IconButton } from "./ActionTip";
import { DownloadButton } from "./CsvExportButton";
import { FilterSelect } from "./FilterField";
import { Redo2, Undo2, X } from "./icons";
import PanelLoading, { PanelBlocks } from "./PanelLoading";
import ReorderControls from "./ReorderControls";
import DeleteTableDialog from "./seating/DeleteTableDialog";
import type { FloorArrange, FloorMode, FloorSeating } from "./seating/FloorView";
import { GUEST_NAME_CLASS, GUEST_ROW_CLASS } from "./seating/row-class";
import { createSeatFloor } from "./seating/seat-floor";

import "./seating/seating-swap.css";

const FloorView = lazyPart(() => import("./seating/FloorView"), {
  what: "The floor plan",
  besideForm: true,
});

type SeatingViewName = "list" | "floor";

const CHART_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)] gap-6 @4xl/panel:grid-cols-[minmax(15rem,20rem)_minmax(0,1fr)]";

const PLACE_CLASS = `${cardClass({ padding: "sm" })} transition-ui-colors duration-(--dur-fast) ease-(--ease-out)`;

const NOT_SEATED = "not-seated";

const DEFAULT_ROOM: SeatingRoom = { ratio: "3:2", widthCm: null, lengthCm: null };

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const UNDO_TIP = IS_MAC ? "Undo (⌘Z)" : "Undo (Ctrl+Z)";
const REDO_TIP = IS_MAC ? "Redo (⌘⇧Z)" : "Redo (Ctrl+Shift+Z)";

const PICKED_ROW_CLASS =
  "shadow-[inset_0_0_0_999px_var(--brand-wash)] inset-ring inset-ring-brand-ink";

const ROW_WASH_MOTION = "transition-[box-shadow] duration-(--dur-fast) ease-(--ease-out)";

const CLEAR_OF_STACK =
  "[&_:is(button,input,select,textarea,a,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";

interface SeatingViewProps {
  weddingId: string;
  weddingSlug: string;
  /** Owner or editor: may set out tables and seat guests. A viewer reads. */
  canEdit: boolean;
  /** Owner: may download the venue file. */
  canManage: boolean;
  /** The list of tables and their guests, or the plan drawn as a room. */
  view?: SeatingViewName;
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
 * The floor view draws the same plan as a room beside the same "Not seated"
 * column: the list's add-table form, "Arrange tables" and table cards give way
 * to it. An editor on a plan can switch it to Arrange room, where every layout
 * change runs through one arrange controller, saved in order and undoable;
 * it opens on Seat guests. A table is deleted from either view after one
 * question in a dialog. Printing prints the list either way.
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

  const say = (message: string) => {
    setStatus("");
    setStatus(message);
  };

  onSettled(() => {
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

  const eventList = () => events() ?? [];

  createEffect(
    () => (eventId() === null ? eventList()[0]?.id : undefined),
    (first) => {
      if (first) setEventId(first);
    },
  );

  const [arrangeController, setArrangeController] = createSignal<ArrangeController | null>(null);
  const startArranging = async (): Promise<ArrangeController> => {
    const { createArrangeController } = await import("../lib/seating-arrange-controller");
    const controller = createArrangeController({
      api: {
        saveLayout: async (planId, change) => {
          await seatingApi.saveLayout(authFetch, props.weddingId, planId, change);
        },
        createTable: async (planId, spec) => {
          const id = eventId() ?? "";
          const { table } = await seatingApi.createTable(
            authFetch,
            props.weddingId,
            { eventId: id, planId },
            spec,
          );
          return table;
        },
        createTables: (planId, specs) =>
          seatingApi.createTables(authFetch, props.weddingId, planId, specs),
        deleteTable: async (tableId, options) => {
          await seatingApi.deleteTable(authFetch, props.weddingId, tableId, options);
        },
        deleteTables: (planId, ids) =>
          seatingApi.deleteTables(authFetch, props.weddingId, planId, ids),
        createFeature: async (planId, spec) =>
          (await seatingApi.createFeature(authFetch, props.weddingId, planId, spec)).feature,
        deleteFeature: async (featureId) => {
          await seatingApi.deleteFeature(authFetch, props.weddingId, featureId);
        },
        seat: async (planId, guestId, tableId, chair) =>
          seatingApi.seat(
            authFetch,
            props.weddingId,
            { eventId: eventId() ?? "", planId },
            guestId,
            tableId,
            chair,
          ),
        seats: (planId, moves) => seatingApi.seatMany(authFetch, props.weddingId, planId, moves),
        reorder: async (planId, ids) => {
          await seatingApi.reorderTables(
            authFetch,
            props.weddingId,
            { eventId: eventId() ?? "", planId },
            ids,
          );
        },
        restoreTable: (planId, spec, seats) =>
          seatingApi.restoreTable(authFetch, props.weddingId, planId, spec, seats),
      },
      chart,
      setChart: (next) => {
        setChart((now) => (now ? next(now) : now));
        flush();
      },
      say: (text) => say(text),
      reload: async () => {
        const id = eventId();
        if (id) await load(id, chart()?.planId ?? null);
      },
    });
    setArrangeController(() => controller);
    flush();
    return controller;
  };
  let controllerLoad: Promise<ArrangeController | null> | null = null;
  const controllerNow = (): Promise<ArrangeController | null> => {
    if (!untrack(() => props.canEdit)) return Promise.resolve(null);
    controllerLoad ??= startArranging().catch(() => {
      controllerLoad = null;
      return null;
    });
    return controllerLoad;
  };
  createEffect(
    () => props.canEdit,
    (canEdit) => {
      if (canEdit) void controllerNow();
    },
  );
  const [historyVersion, setHistoryVersion] = createSignal(0);
  const [steps, setSteps] = createSignal({ undo: false, redo: false });
  createEffect(arrangeController, (controller) => {
    if (!controller) return;
    const read = () => {
      setHistoryVersion(controller.version());
      setSteps({ undo: controller.canUndo(), redo: controller.canRedo() });
    };
    read();
    const stop = controller.subscribe(read);
    return () => {
      stop();
    };
  });
  let beforeStep: (() => void) | null = null;
  const step = (which: "undo" | "redo") => {
    const controller = arrangeController();
    if (!controller) return;
    beforeStep?.();
    floorSeat.dismissOffer();
    void (which === "undo" ? controller.undo() : controller.redo());
  };
  const [floorMode, setFloorMode] = createSignal<FloorMode>("seat");

  let loadGeneration = 0;
  const load = async (id: string, planId: string | null = null) => {
    if (eventId() !== id) return false;
    const generation = ++loadGeneration;
    setLoadFailed(false);
    try {
      const next = await seatingApi.chart(authFetch, props.weddingId, id, planId);
      if (generation === loadGeneration) {
        arrangeController()?.reset();
        setChart(next);
      }
      return true;
    } catch {
      if (generation === loadGeneration) setLoadFailed(true);
      return false;
    }
  };
  createEffect(eventId, (id) => {
    untrack(arrangeController)?.reset();
    setChart(null);
    if (id) void load(id);
  });

  const shownPlan = createMemo(() => {
    const now = chart();
    return now?.plans.find((plan) => plan.id === now.planId) ?? null;
  });
  const planInUse = createMemo(() => chart()?.plans.find((plan) => plan.selected) ?? null);

  const tables = createMemo(() =>
    (chart()?.tables ?? []).toSorted((a, b) => a.sortOrder - b.sortOrder),
  );
  const tableById = createMemo(() => new Map(tables().map((t) => [t.id, t])));
  const tableIds = createMemo(() => tables().map((t) => t.id), {
    equals: (a, b) => a.length === b.length && a.every((id, i) => id === b[i]),
  });
  const tableRow = (id: string) => createMemo(() => tableById().get(id), { equals: sameButOrder });
  const guestsAt = createMemo(() => {
    const byTable = new Map<string, SeatingGuest[]>();
    for (const guest of chart()?.guests ?? []) {
      const key = guest.tableId ?? NOT_SEATED;
      const list = byTable.get(key);
      if (list) list.push(guest);
      else byTable.set(key, [guest]);
    }
    for (const [key, list] of byTable) byTable.set(key, byChair(list));
    return byTable;
  });
  const seatedCount = (tableId: string) => guestsAt().get(tableId)?.length ?? 0;

  const asked = (): SeatingViewName => props.view ?? "list";
  const [shown, setShown] = createSignal<SeatingViewName>(untrack(asked));
  const floor = () => shown() === "floor";
  let changing = false;
  async function showView(next: SeatingViewName) {
    const swiped = browserHasSwiped();
    await (next === "floor" ? FloorView.preload().catch(() => undefined) : undefined);
    if (changing || asked() !== next || shown() === next) return;
    const change = () => {
      changing = false;
      setShown(asked());
      flush();
    };
    changing = true;
    if (swiped) change();
    else swapSeatingView(change);
  }
  createEffect(asked, (next) => void showView(next));

  const summary = createMemo(() => {
    const guests = chart()?.guests ?? [];
    const seated = guests.filter((g) => g.tableId !== null).length;
    const declined = guests.filter((g) => g.rsvp === "declined").length;
    const noReply = guests.filter((g) => g.rsvp === null && !g.withdrawn).length;
    return `${seated} of ${guests.length} seated · ${declined} declined · ${noReply} no reply`;
  });

  const floorSeat = createSeatFloor({
    chart,
    controller: controllerNow,
    loaded: () => untrack(arrangeController),
    version: historyVersion,
    versionNow: () => untrack(arrangeController)?.version() ?? 0,
    status: () => untrack(status),
    say,
    felt: (ok) => haptic(ok ? "commit" : "reject"),
  });

  createEffect(floor, (on) => {
    if (!on) floorSeat.clear();
  });
  const shownPlanKey = createMemo(() => `${chart()?.event.id}:${chart()?.planId ?? ""}`);
  createEffect(shownPlanKey, () => floorSeat.clear(), { defer: true });

  const patchGuest = (guestId: string, tableId: string | null, chair: number | null) =>
    setChart((now) =>
      now
        ? {
            ...now,
            guests: now.guests.map((g) => (g.id === guestId ? { ...g, tableId, seat: chair } : g)),
          }
        : now,
    );

  const likelyChair = (guest: SeatingGuest, to: SeatingTable): number | null => {
    if (guest.tableId === to.id && guest.seat !== null) return guest.seat;
    const held = new Set(
      (guestsAt().get(to.id) ?? []).flatMap((g) =>
        g.id === guest.id || g.seat === null ? [] : [g.seat],
      ),
    );
    for (let chair = 0; chair < to.capacity; chair += 1) if (!held.has(chair)) return chair;
    return null;
  };

  async function seatAtEvent(guest: SeatingGuest, tableId: string | null, giveChair = false) {
    const id = eventId();
    const sameTable = guest.tableId === tableId;
    if (!id || (sameTable && !giveChair)) return;
    const from = guest.tableId;
    const fromSeat = guest.seat;
    const to = tableId === null ? null : (tableById().get(tableId) ?? null);
    const name = guestName(guest);
    if (to && !sameTable && seatedCount(to.id) >= to.capacity) {
      haptic("reject");
      say(refusalMessage("table_full", name, to.name));
      return;
    }
    patchGuest(guest.id, tableId, to ? likelyChair(guest, to) : null);
    try {
      const answer = await seatingApi.seat(
        authFetch,
        props.weddingId,
        scope(id),
        guest.id,
        tableId,
      );
      patchGuest(guest.id, tableId, answer.seat);
      haptic("commit");
      say(
        sameTable && to
          ? answer.seat === null
            ? `${name} stays at ${to.name} with no seat.`
            : `${name} has seat ${answer.seat + 1} at ${to.name}.`
          : seatAnnouncement(name, to, from),
      );
    } catch (err) {
      patchGuest(guest.id, from, fromSeat);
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

  async function seat(guest: SeatingGuest, tableId: string | null, giveChair = false) {
    if (guest.tableId === tableId && !giveChair) return;
    if (!chart()?.planId) return seatAtEvent(guest, tableId, giveChair);
    const controller = untrack(arrangeController) ?? (await controllerNow());
    if (!controller) return;
    floorSeat.dismissOffer();
    const out = await controller.seatOne(guest.id, tableId);
    haptic(out.ok ? "commit" : "reject");
    const now = untrack(chart);
    const landed = now?.guests.find((g) => g.id === guest.id);
    const table = now?.tables.find((t) => t.id === tableId);
    if (out.ok && giveChair && table && landed?.tableId === table.id && landed.seat === null) {
      say(`${guestName(guest)} stays at ${table.name} with no seat.`);
    }
  }

  const [newName, setNewName] = createSignal("");
  const [newCapacity, setNewCapacity] = createSignal("10");

  const scope = (id: string): PlanScope => ({ eventId: id, planId: chart()?.planId ?? null });

  async function addTable(e: Event) {
    e.preventDefault();
    const id = eventId();
    const capacity = Number(newCapacity());
    if (!id || !Number.isInteger(capacity) || capacity < 1) return;
    const name = newName().trim() || `Table ${tables().length + 1}`;
    if (chart()?.planId) {
      const controller = untrack(arrangeController) ?? (await controllerNow());
      if (!controller) return;
      const typed = newName();
      setNewName("");
      const out = await controller.addTable(name, capacity);
      if (!out.ok && newName() === "") setNewName(typed);
      haptic(out.ok ? "commit" : "reject");
      return;
    }
    try {
      const where = scope(id);
      const { table } = await seatingApi.createTable(authFetch, props.weddingId, where, {
        name,
        capacity,
      });
      setChart((now) => (now ? { ...now, tables: [...now.tables, table] } : now));
      setNewName("");
      if (where.planId === null) await load(id);
      haptic("commit");
      say(`${table.name} added.`);
    } catch (err) {
      haptic("reject");
      say(
        err instanceof SeatingRequestError && err.code === "table_limit"
          ? "This plan already has as many tables as it can hold."
          : err instanceof SeatingRequestError && err.code === "layout_budget"
            ? LAYOUT_BUDGET_WORDS
            : "Could not add that table.",
      );
    }
  }

  const [planBusy, setPlanBusy] = createSignal(false);
  const [renaming, setRenaming] = createSignal(false);
  const [planName, setPlanName] = createSignal("");

  async function planWrite(write: () => Promise<void>, failed: string) {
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

  let pendingFocus: (() => HTMLElement | undefined) | null = null;
  function flushFocus() {
    const target = pendingFocus;
    pendingFocus = null;
    if (target) queueMicrotask(() => target()?.focus());
  }

  function openPlan(planId: string) {
    const id = eventId();
    if (!id || planId === chart()?.planId) return;
    void load(id, planId);
  }

  const newPlan = () =>
    planWrite(async () => {
      const id = eventId();
      const now = chart();
      if (!id || !now) return;
      const { plan } = await seatingApi.createPlan(authFetch, props.weddingId, id, {
        name: nextPlanName(now.plans),
      });
      if (eventId() !== id) return;
      ++loadGeneration;
      arrangeController()?.reset();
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

  let planPicker: HTMLSelectElement | undefined;
  let planNameField: HTMLInputElement | undefined;
  let renameButton: HTMLButtonElement | undefined;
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

  const usePlan = () => {
    const id = eventId();
    const plan = shownPlan();
    const before = planInUse();
    if (!id || !plan || plan.selected) return;
    const called = shortName(plan.name);
    const ok = window.confirm(
      `Use ${called} for this event? The venue file will print ${called}` +
        (before ? ` instead of ${shortName(before.name)}, which stays saved.` : "."),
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

  const deletePlan = () => {
    const id = eventId();
    const plan = shownPlan();
    if (!id || !plan || plan.selected) return;
    const used = planInUse();
    const ok = window.confirm(
      `Delete ${shortName(plan.name)}? Its tables and seats go with it. ${used ? shortName(used.name) : "The plan in use"} stays in use.`,
    );
    if (!ok) return;
    void planWrite(async () => {
      await seatingApi.deletePlan(authFetch, props.weddingId, plan.id);
      await load(id);
      focusNext(() => planPicker);
      say(`${plan.name} deleted.`);
    }, `Could not delete ${plan.name}.`);
  };

  const review = createMemo(() => planReview(chart()?.guests ?? []));
  const reviewCount = () =>
    review().declinedSeated.length +
    review().withdrawnSeated.length +
    review().attendingUnseated.length;

  const applyTableUpdate = (update: TableUpdate) =>
    setChart((now) => {
      if (!now) return now;
      const { table: saved, seats, unseated } = update;
      const chairs = new Map(seats?.map((row) => [row.guestId, row.seat]) ?? []);
      const gone = new Set(unseated);
      const placed = (g: SeatingGuest): SeatingGuest => {
        if (gone.has(g.id)) return { ...g, tableId: null, seat: null };
        if (seats !== null && g.tableId === saved.id) {
          return { ...g, seat: chairs.get(g.id) ?? null };
        }
        return g;
      };
      return {
        ...now,
        tables: now.tables.map((t) => (t.id === saved.id ? saved : t)),
        guests: now.guests.filter((g) => !(gone.has(g.id) && g.withdrawn)).map(placed),
      };
    });

  async function saveTable(table: SeatingTable, patch: { name: string; capacity: number }) {
    const guestsById = new Map((chart()?.guests ?? []).map((g) => [g.id, g]));
    const named = (ids: readonly string[]) =>
      ids.flatMap((guestId) => guestsById.get(guestId) ?? []);
    const write = (unseat?: readonly string[]) =>
      seatingApi.updateTable(authFetch, props.weddingId, table.id, { ...patch, unseat });
    try {
      let update: TableUpdate;
      try {
        update = await write();
      } catch (err) {
        const wouldUnseat = err instanceof SeatingRequestError ? err.wouldUnseat : null;
        if (wouldUnseat === null) throw err;
        const going = named(wouldUnseat);
        if (going.length !== wouldUnseat.length) {
          throw new SeatingRequestError(409, "seating_changed");
        }
        const ok = window.confirm(lowerQuestion(table.name, patch.capacity, going));
        if (!ok) return false;
        update = await write(wouldUnseat);
      }
      applyTableUpdate(update);
      arrangeController()?.dropNaming(table.id);
      haptic("commit");
      say(
        update.unseated.length > 0
          ? `${update.table.name} saved. ${unseatedMessage(named(update.unseated))}`
          : `${update.table.name} saved.`,
      );
      return true;
    } catch (err) {
      haptic("reject");
      const code = err instanceof SeatingRequestError ? err.code : null;
      if (code === "seating_changed") {
        const id = eventId();
        const where = id ? scope(id) : null;
        const reloaded = where ? await load(where.eventId, where.planId) : false;
        say(
          reloaded
            ? `${table.name} changed while you were saving. The chart is up to date again; try once more.`
            : `${table.name} changed while you were saving, and the chart could not be loaded again. Reload the page.`,
        );
        return false;
      }
      say(
        code === "capacity_below_seated"
          ? `${table.name} has more guests seated than that. Move some first.`
          : `Could not save ${table.name}.`,
      );
      return false;
    }
  }

  const [deleting, setDeleting] = createSignal<SeatingTable | null>(null);

  async function deleteTable(table: SeatingTable) {
    const controller = untrack(arrangeController) ?? (await controllerNow());
    if (!controller) return;
    floorSeat.dismissOffer();
    const out = await controller.deleteTable(table.id);
    haptic(out.ok ? "commit" : "reject");
  }

  async function renameFeature(feature: SeatingFeature, name: string) {
    try {
      const { feature: saved } = await seatingApi.renameFeature(
        authFetch,
        props.weddingId,
        feature.id,
        name,
      );
      setChart((now) =>
        now ? { ...now, features: now.features.map((f) => (f.id === saved.id ? saved : f)) } : now,
      );
      haptic("commit");
      say(`${feature.name} renamed ${saved.name}.`);
    } catch {
      haptic("reject");
      say(`Could not rename ${feature.name}.`);
    }
  }

  const floorArrange = createMemo((): FloorArrange | undefined => {
    const controller = arrangeController();
    return props.canEdit && chart()?.planId && controller
      ? {
          mode: floorMode(),
          setMode: setFloorMode,
          controller,
          deleteTable: (table) => setDeleting(table),
          saveTable,
          renameFeature: (feature, name) => void renameFeature(feature, name),
          say,
          holdSteps: (finish) => {
            beforeStep = finish;
          },
        }
      : undefined;
  });

  const floorSeating = createMemo((): FloorSeating | undefined => {
    const now = chart();
    return props.canEdit && now?.planId ? { floor: floorSeat, chart: now } : undefined;
  });

  const offerHolds = () => props.canEdit && floorSeat.offer() !== null;
  let offerPress: string | null = null;

  onSettled(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!props.canEdit || (floor() && floorMode() === "arrange")) return;
      const target = event.target as Element | null;
      if (target?.closest?.("dialog, [role='dialog']")) return;
      const which = undoKey(event);
      if (!which || !arrangeController()) return;
      event.preventDefault();
      step(which);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const shownRoom = (): SeatingRoom => shownPlan()?.room ?? DEFAULT_ROOM;
  const tablesShown = () => tables().length > 0 || (floor() && floorArrange() !== undefined);
  const deletingSeated = () => {
    const table = deleting();
    return table ? seatedCount(table.id) : 0;
  };

  const reorder = createSortableList({
    ids: () => tables().map((t) => t.id),
    labelFor: (id) => untrack(() => tableById().get(String(id))?.name) ?? "table",
    noun: "table",
    onPhase: haptic,
    onMove: (from, to) => {
      const order = tables().map((t) => t.id);
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved!);
      void (async () => {
        const controller = untrack(arrangeController) ?? (await controllerNow());
        if (!controller) return;
        const out = await controller.order(order);
        if (!out.ok) {
          reorder.clearAnnouncement();
          haptic("reject");
        }
      })();
    },
  });

  const printing = createPrintSheet(() => chart() !== null);

  const venueFileId = createUniqueId();
  const [downloading, setDownloading] = createSignal(false);
  async function downloadCsv() {
    setDownloading(true);
    try {
      await downloadLockedExport(authFetch, props.weddingId, props.weddingSlug, SEATING_VENUE_FILE);
    } catch (err) {
      if (sessionExpired(err)) return redirectToLogin();
      say(
        err instanceof LockedExportError && err.status === 429
          ? TOO_MANY_DOWNLOADS
          : "Could not download the seating chart. Try again.",
      );
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div class={`flex flex-col gap-6 ${CLEAR_OF_STACK}`}>
      <Show
        when={eventList().length > 0}
        fallback={
          <Show
            when={events() !== null}
            fallback={
              <Show when={eventsFailed()} fallback={<PanelLoading />}>
                <p class="font-body text-text-muted text-ui-sm">
                  Couldn't load your events. Refresh to try again.
                </p>
              </Show>
            }
          >
            <EmptyState
              title="No events yet"
              description="A seating chart belongs to one event. Add your events first."
            />
          </Show>
        }
      >
        <div data-seating-part="event" class="flex flex-col gap-2">
          <div class="flex flex-wrap items-end justify-between gap-4">
            <Field label="Event">
              {(field) => (
                <FilterSelect
                  {...field}
                  onChange={(e) => setEventId(e.currentTarget.value)}
                  class="min-w-56 max-[20rem]:min-w-[min(100%,14rem)]"
                >
                  <For each={eventList()}>
                    {(event) => (
                      <option value={event.id} selected={event.id === eventId()}>
                        {event.name}
                      </option>
                    )}
                  </For>
                </FilterSelect>
              )}
            </Field>
            <div class="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => window.print()}>
                Print
              </Button>
              <Show when={props.canManage}>
                <DownloadButton
                  label="Download seating CSV"
                  busyLabel="Exporting seating…"
                  busy={downloading()}
                  describedBy={venueFileId}
                  onClick={() => void downloadCsv()}
                />
              </Show>
            </div>
          </div>
          <Show when={props.canManage}>
            <p
              id={venueFileId}
              class="font-body text-text-muted text-ui-sm leading-ui-snug @lg/panel:self-end"
            >
              The file includes meals and dietary needs.
            </p>
          </Show>
        </div>

        <Show when={chart()?.plans.length ? chart() : null}>
          {(current) => (
            <section
              aria-label="Seating plans"
              data-seating-part="plan"
              class="flex flex-col gap-2"
            >
              <Show
                when={renaming()}
                fallback={
                  <div class="flex flex-wrap items-end gap-3">
                    <Field label="Plan">
                      {(field) => (
                        <FilterSelect
                          {...field}
                          ref={planPicker}
                          value={current().planId ?? current().plans[0]?.id ?? ""}
                          onChange={(e) => openPlan(e.currentTarget.value)}
                          class="min-w-56 max-[20rem]:min-w-[min(100%,14rem)]"
                        >
                          <For each={current().plans}>
                            {(plan) => (
                              <option
                                value={plan.id}
                                selected={plan.id === (current().planId ?? current().plans[0]?.id)}
                              >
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
                        maxlength={80}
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

        <div class="flex items-start gap-3" data-seating-part="status-row">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <Show
              when={chart()}
              fallback={
                <Show
                  when={loadFailed()}
                  fallback={
                    <LateIn>
                      <SkeletonOutline>
                        <p class="font-body text-ui-sm">24 of 60 guests seated</p>
                      </SkeletonOutline>
                    </LateIn>
                  }
                >
                  <p class="font-body text-text-muted text-ui-sm">
                    Couldn't load the seating chart. Refresh to try again.
                  </p>
                </Show>
              }
            >
              <p data-seating-part="summary" class="font-body text-text text-ui-sm" data-numeric>
                {summary()}
              </p>
            </Show>
            <div
              class="flex min-h-5 flex-wrap items-center gap-x-1.5"
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !offerHolds()) return;
                event.preventDefault();
                floorSeat.dismissOffer();
              }}
            >
              <output
                aria-live="polite"
                data-seating-part="status"
                class="font-body text-gold-ink text-ui-sm min-h-5"
              >
                {status()}
                <Show when={offerHolds() ? floorSeat.offer() : null}>
                  {(offer) => <span class="sr-only">{` ${offer().question}`}</span>}
                </Show>
              </output>
              <Show when={offerHolds() ? floorSeat.offer() : null}>
                {(offer) => (
                  <span
                    class="inline-flex max-w-full min-w-0 items-center gap-0.5"
                    data-aside-offer
                  >
                    <span class="text-text-muted text-ui-sm" aria-hidden="true">
                      ·
                    </span>
                    <Button
                      variant="touchLink"
                      size="md"
                      class="max-w-full min-w-0"
                      data-armed={floorSeat.offerArmed() ? "" : undefined}
                      onPointerDown={(event) => {
                        offerPress = event.pointerType;
                      }}
                      onPointerEnter={() => floorSeat.hotOffer(true)}
                      onPointerLeave={() => floorSeat.hotOffer(false)}
                      onFocus={() => floorSeat.hotOffer(true)}
                      onBlur={() => floorSeat.hotOffer(false)}
                      onClick={() => {
                        const how = offerPress === "touch" ? "touch" : "pointer";
                        offerPress = null;
                        void floorSeat.takeOffer(how);
                      }}
                    >
                      <span class="min-w-0 truncate">{offer().words}</span>
                    </Button>
                    <IconButton
                      variant="bare"
                      size="icon"
                      label={`Dismiss: ${offer().words.charAt(0).toLowerCase()}${offer().words.slice(1)}`}
                      tipDisabled
                      onClick={() => floorSeat.dismissOffer()}
                    >
                      <X aria-hidden="true" strokeWidth={2} class="size-3" />
                    </IconButton>
                  </span>
                )}
              </Show>
            </div>
          </div>
          <Show when={props.canEdit && chart()?.planId}>
            <fieldset class="m-0 flex min-w-0 shrink-0 gap-1.5 border-0 p-0" aria-label="History">
              <Button
                variant="bar"
                size="icon"
                aria-label="Undo"
                data-tip={UNDO_TIP}
                aria-keyshortcuts={IS_MAC ? "Meta+Z" : "Control+Z"}
                disabled={!steps().undo}
                onClick={() => step("undo")}
              >
                <Undo2 aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
              </Button>
              <Button
                variant="bar"
                size="icon"
                aria-label="Redo"
                data-tip={REDO_TIP}
                aria-keyshortcuts={IS_MAC ? "Meta+Shift+Z" : "Control+Shift+Z"}
                disabled={!steps().redo}
                onClick={() => step("redo")}
              >
                <Redo2 aria-hidden="true" strokeWidth={1.75} class="size-3.5" />
              </Button>
            </fieldset>
          </Show>
        </div>

        <Show when={chart() && reviewCount() > 0}>
          <Notice tone="warn" data-seating-part="review">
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

        <Show when={!chart() && !loadFailed()}>
          <div>
            <output class="sr-only">Loading…</output>
            <div aria-busy="true">
              <LateIn>
                <div class={CHART_COLUMNS}>
                  <Skeleton class="h-80" />
                  <PanelBlocks />
                </div>
              </LateIn>
            </div>
          </div>
        </Show>

        <Show when={chart()}>
          {(current) => (
            <>
              <Show when={props.canEdit && !floor()}>
                <form class={FIELD_BAR_CLASS} onSubmit={addTable}>
                  <Field label="Table name">
                    {(field) => (
                      <Input
                        size="form"
                        {...field}
                        value={newName()}
                        placeholder={`Table ${tables().length + 1}`}
                        maxlength={80}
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
                    <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
                      <DragDropSensors />
                      <p {...reorder.hintProps()}>{reorder.hintText}</p>
                      <ol class="flex flex-col gap-1">
                        <SortableProvider ids={tableIds()}>
                          <For each={tableIds()}>
                            {(id, index) => (
                              <Show when={tableRow(id)()} keyed>
                                {(table) => (
                                  <ArrangeRow
                                    table={table}
                                    item={reorder.item(table.id, index, () => tableIds().length)}
                                  />
                                )}
                              </Show>
                            )}
                          </For>
                        </SortableProvider>
                      </ol>
                      <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
                    </DragDropProvider>
                  </Disclosure>
                </Show>
              </Show>

              <DragDropProvider
                freeCollisionDetector={chairsFirst}
                onDragStart={({ draggable }) => {
                  haptic("pickup");
                  floorSeat.startDrag(String(draggable.id));
                  const done = () => {
                    document.removeEventListener("pointerup", done);
                    document.removeEventListener("pointercancel", done);
                    queueMicrotask(() => floorSeat.cancelDrag());
                  };
                  document.addEventListener("pointerup", done);
                  document.addEventListener("pointercancel", done);
                }}
                onDragOver={({ droppable }) =>
                  floorSeat.dragOver(droppable ? String(droppable.id) : null)
                }
                onDragEnd={({ draggable, droppable }) => {
                  if (current().planId) {
                    void floorSeat.drop(droppable ? String(droppable.id) : null, NOT_SEATED);
                    return;
                  }
                  floorSeat.cancelDrag();
                  const guest = current().guests.find((g) => g.id === draggable.id);
                  if (!droppable || !guest) return;
                  void seat(guest, droppable.id === NOT_SEATED ? null : String(droppable.id));
                }}
              >
                <DragDropSensors />
                <div class={CHART_COLUMNS}>
                  <Place
                    id={NOT_SEATED}
                    title="Not seated"
                    part="unseated"
                    class="self-start"
                    guests={guestsAt().get(NOT_SEATED) ?? []}
                    tables={tables()}
                    seatedCount={seatedCount}
                    canEdit={props.canEdit}
                    onSeat={seat}
                    households={current().households}
                    party={
                      floor() && floorSeating()
                        ? {
                            size: (householdId) => partyOf(current(), householdId).length,
                            picked: floorSeat.pickedParty,
                            toggle: floorSeat.toggleParty,
                            pickGuest: (guestId) => floorSeat.pick({ guestId }),
                          }
                        : undefined
                    }
                  />
                  <div data-seating-part="main" class="flex min-w-0 flex-col gap-4">
                    <Show
                      when={tablesShown()}
                      fallback={
                        <EmptyState
                          title="No tables yet"
                          description={
                            !props.canEdit
                              ? "Nobody has set out tables for this event yet."
                              : floor()
                                ? "Add tables in List, and they show here in the room."
                                : "Add a table, then drag guests onto it or choose their table from their menu."
                          }
                        />
                      }
                    >
                      <Show when={floor()}>
                        <Loading fallback={<PanelLoading />}>
                          <FloorView
                            planKey={shownPlanKey()}
                            planName={shownPlan()?.name ?? current().event.name}
                            room={shownRoom()}
                            tables={tables()}
                            guestsAt={guestsAt()}
                            features={current().features}
                            arrange={floorArrange()}
                            seating={floorSeating()}
                          />
                        </Loading>
                      </Show>
                      <Show when={!floor()}>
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
                                  onDelete={() => setDeleting(table)}
                                />
                              )}
                            </Show>
                          )}
                        </For>
                      </Show>
                    </Show>
                  </div>
                </div>
              </DragDropProvider>

              <DeleteTableDialog
                table={deleting()}
                seated={deletingSeated()}
                onDelete={deleteTable}
                onClose={() => setDeleting(null)}
              />

              <Show when={printing()}>
                <Portal>
                  <div data-print-sheet="">
                    <PrintSheet
                      chart={current()}
                      planName={shownPlan()?.name ?? null}
                      tables={tables()}
                      guestsAt={guestsAt()}
                    />
                  </div>
                </Portal>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}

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
      class={[
        "bg-surface/30 flex items-center gap-2 rounded-sm px-2 py-1",
        { "relative z-30 shadow-(--elev-2)": sortable.isActiveDraggable() },
      ]}
    >
      <ReorderControls sortable={sortable} item={props.item} />
      <span class="font-body text-text text-ui-sm">{props.table.name}</span>
    </li>
  );
}

function Place(props: {
  id: string;
  title: string;
  table?: SeatingTable;
  guests: SeatingGuest[];
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  canEdit: boolean;
  onSeat: (guest: SeatingGuest, tableId: string | null, giveChair?: boolean) => Promise<void>;
  onSave?: (patch: { name: string; capacity: number }) => Promise<boolean>;
  onDelete?: () => void;
  part?: "unseated";
  class?: string;
  households?: SeatingHousehold[];
  party?: PartyControls;
}) {
  const zone = createDroppable(props.id);
  const groups = createMemo(() => householdGroups(props.guests, props.households ?? []));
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
      data-seating-part={props.part}
      data-over={zone.isOver() ? "true" : "false"}
      class={[
        `${PLACE_CLASS} ${props.class ?? ""}`,
        { "border-gold-mark bg-gold/10": zone.isOver() },
      ]}
    >
      <Show
        when={!editing()}
        fallback={
          <form class="flex flex-wrap items-end gap-2" onSubmit={(e) => void save(e)}>
            <Input
              size="form"
              aria-label={`Name of ${props.title}`}
              value={name()}
              maxlength={80}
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
          <div class="flex items-center gap-2 @max-[20rem]/frame:flex-wrap">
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
        <Show
          when={groups()}
          fallback={
            <ul class="flex flex-col gap-1">
              <For each={props.guests}>
                {(guest) => (
                  <GuestRow
                    guest={guest}
                    tables={props.tables}
                    seatedCount={props.seatedCount}
                    canEdit={props.canEdit}
                    onSeat={props.onSeat}
                    onPick={props.party ? () => props.party?.pickGuest(guest.id) : undefined}
                  />
                )}
              </For>
            </ul>
          }
        >
          {(grouped) => (
            <div class="flex flex-col gap-3">
              <For each={grouped()} keyed={(group) => group.id}>
                {(group) => (
                  <HouseholdGroup
                    group={group()}
                    tables={props.tables}
                    seatedCount={props.seatedCount}
                    canEdit={props.canEdit}
                    onSeat={props.onSeat}
                    party={props.party}
                  />
                )}
              </For>
            </div>
          )}
        </Show>
      </Show>
    </section>
  );
}

interface PartyControls {
  size: (householdId: string) => number;
  picked: () => string | null;
  toggle: (householdId: string) => void;
  pickGuest: (guestId: string) => void;
}

interface HouseholdGroupRows {
  id: string;
  name: string;
  guests: SeatingGuest[];
}

function householdGroups(
  guests: readonly SeatingGuest[],
  households: readonly SeatingHousehold[],
): HouseholdGroupRows[] | null {
  if (households.length === 0) return null;
  const names = new Map(households.map((h) => [h.id, h.name]));
  const out = new Map<string, HouseholdGroupRows>();
  for (const guest of guests) {
    const id = guest.householdId ?? `guest:${guest.id}`;
    const group = out.get(id);
    if (group) group.guests.push(guest);
    else out.set(id, { id, name: names.get(id)?.trim() || guestName(guest), guests: [guest] });
  }
  return [...out.values()];
}

function HouseholdGroup(props: {
  group: HouseholdGroupRows;
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  canEdit: boolean;
  onSeat: (guest: SeatingGuest, tableId: string | null, giveChair?: boolean) => Promise<void>;
  party?: PartyControls;
}) {
  const headingId = createUniqueId();
  const size = () => props.party?.size(props.group.id) ?? 0;
  const pressed = () => props.party?.picked() === props.group.id;
  return (
    <section
      aria-labelledby={headingId}
      class="flex flex-col gap-2"
      data-household={props.group.id}
    >
      <div class="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h4
          id={headingId}
          class="font-body text-text-muted text-ui-xs min-w-0 font-medium wrap-break-word"
        >
          {props.group.name}
        </h4>
        <Show when={props.party && size() > 1}>
          <Button
            variant="toggle"
            size="sm"
            aria-pressed={pressed() ? "true" : "false"}
            aria-label={`Seat ${size()} together: ${props.group.name}`}
            onClick={() => props.party?.toggle(props.group.id)}
          >
            {`Seat ${size()} together`}
          </Button>
        </Show>
      </div>
      <ul class="flex flex-col gap-1">
        <For each={props.group.guests}>
          {(guest) => (
            <GuestRow
              guest={guest}
              tables={props.tables}
              seatedCount={props.seatedCount}
              canEdit={props.canEdit}
              onSeat={props.onSeat}
              picked={pressed() && !guest.withdrawn && guest.rsvp !== "declined"}
              onPick={props.party ? () => props.party?.pickGuest(guest.id) : undefined}
            />
          )}
        </For>
      </ul>
    </section>
  );
}

const menuTriggerClass = `${buttonClass({ variant: "subtle", size: "sm" })} shrink-0 px-2 py-1`;

function SeatButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} class={menuTriggerClass} />;
}

const MENU_OPEN_KEYS = new Set(["Enter", " ", "ArrowDown", "ArrowUp"]);

type MenuOpener = (trigger: HTMLElement) => void;

const pressOn: MenuOpener = (trigger) => {
  trigger.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }),
  );
  const doc = trigger.ownerDocument;
  const swallowEcho = (event: MouseEvent) => {
    if (event.target instanceof Node && trigger.contains(event.target)) {
      event.stopImmediatePropagation();
    }
  };
  const end = (event: PointerEvent) => {
    doc.removeEventListener("pointerup", end);
    doc.removeEventListener("pointercancel", end);
    if (
      event.type !== "pointerup" ||
      !(event.target instanceof Node) ||
      !trigger.contains(event.target)
    ) {
      return;
    }
    trigger.click();
    doc.addEventListener("click", swallowEcho, true);
    setTimeout(() => doc.removeEventListener("click", swallowEcho, true), 0);
  };
  doc.addEventListener("pointerup", end);
  doc.addEventListener("pointercancel", end);
};

function GuestRow(props: {
  guest: SeatingGuest;
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  canEdit: boolean;
  onSeat: (guest: SeatingGuest, tableId: string | null, giveChair?: boolean) => Promise<void>;
  picked?: boolean;
  onPick?: () => void;
}) {
  const item = createDraggable(props.guest.id);
  const name = () => guestName(props.guest);
  const badge = () => rsvpBadge(props.guest);
  return (
    <li
      ref={item.ref}
      style={maybeTransformStyle(item.transform())}
      class={[
        GUEST_ROW_CLASS,
        {
          "relative z-30 shadow-(--elev-2)": item.isActiveDraggable(),
          [ROW_WASH_MOTION]: !item.isActiveDraggable(),
          [PICKED_ROW_CLASS]: props.picked === true && !item.isActiveDraggable(),
        },
      ]}
      data-picked={props.picked ? "" : undefined}
    >
      <Show when={props.canEdit && !props.guest.withdrawn}>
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
      <span class={GUEST_NAME_CLASS}>{name()}</span>
      <Show when={chairLabel(props.guest)}>
        {(chair) => (
          <span class="font-body text-text-muted text-ui-xs shrink-0" data-numeric data-chair>
            {chair()}
          </span>
        )}
      </Show>
      <Show when={badge()}>
        {(word) => (
          <Chip variant="outline" tone={RSVP_BADGE_TONE[word()]} data-rsvp-badge>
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
          onPick={props.onPick}
        />
      </Show>
    </li>
  );
}

function GuestMenu(props: {
  guest: SeatingGuest;
  tables: SeatingTable[];
  seatedCount: (tableId: string) => number;
  onSeat: (guest: SeatingGuest, tableId: string | null, giveChair?: boolean) => Promise<void>;
  onPick?: () => void;
}) {
  const action = () => (props.guest.tableId === null ? "Seat" : "Move");
  const label = () => `${action()} ${guestName(props.guest)}`;
  const choices = () => (props.guest.withdrawn ? [] : props.tables);
  const chairless = () =>
    !props.guest.withdrawn && props.guest.tableId !== null && props.guest.seat === null;
  const [opener, setOpener] = createSignal<MenuOpener | null>(null);
  const replay = (handOver: MenuOpener) => setOpener(() => handOver);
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
            replay((trigger) => queueMicrotask(() => pressOn(trigger)));
          }}
          onClick={() => replay(click)}
          onKeyDown={(e) => {
            if (!MENU_OPEN_KEYS.has(e.key)) return;
            e.preventDefault();
            const key = e.key;
            replay((trigger) => {
              trigger.focus({ preventScroll: true });
              if (key === "Enter" || key === " ") trigger.click();
              else trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
            });
          }}
        >
          {action()}
        </button>
      }
    >
      {(open) => {
        let trigger!: HTMLButtonElement;
        onSettled(() => {
          open()(trigger);
        });
        return (
          <DropdownMenu placement="bottom-end" gutter={4}>
            <DropdownMenuTrigger
              render={(attrs) => <SeatButton {...attrs} />}
              ref={trigger}
              aria-label={label()}
            >
              {action()}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              variant="accent"
              class="max-h-80 min-w-[min(14rem,100vw-1rem)] overflow-y-auto"
            >
              <Show when={props.onPick && !props.guest.withdrawn}>
                <DropdownMenuItem onSelect={() => props.onPick?.()}>
                  Choose a chair on the floor
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </Show>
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
                        <span class="text-text-muted" data-numeric>
                          {`${seated()} of ${table.capacity}`}
                        </span>
                      </DropdownMenuRadioItem>
                    );
                  }}
                </For>
              </DropdownMenuRadioGroup>
              <Show when={chairless()}>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => void props.onSeat(props.guest, props.guest.tableId, true)}
                >
                  Give a seat
                </DropdownMenuItem>
              </Show>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      }}
    </Show>
  );
}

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
                  const chair = chairLabel(guest);
                  return (
                    <li>
                      {chair ? `${chair} · ` : ""}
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
