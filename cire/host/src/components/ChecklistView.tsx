import Button from "@cire/ui/button";
import { cardBoxClass, cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice } from "@shared/ui/ui/notice";
import { Portal } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import {
  bandOf,
  checklistGroups,
  type HeldSpot,
  isLine,
  isReadable,
  type MonthAhead,
  monthsAhead,
  monthWords,
  type Place,
  placeOfMonth,
  placeOfTask,
} from "../lib/checklist-groups";
import { createDayClock } from "../lib/day-clock";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { dueWords, SOON_DAYS } from "../lib/due-dates";
import {
  ensureEvents,
  type EventRow,
  eventsAccessor,
  eventsFailedAccessor,
} from "../lib/events-store";
import { createHolderWrites, readerFirst } from "../lib/holder-writes";
import {
  ensureHostsLoaded,
  type HostSeat,
  hostsAccessor,
  invalidateHosts,
  seatName,
  sharedNames,
  tellingHandle,
} from "../lib/hosts-store";
import { useMembersChanged } from "../lib/members-changed";
import { type Draft, hasMention } from "../lib/mentions";
import { editRefusal } from "../lib/row-edits";
import { ensureSettings, settingsAccessor, settingsFailedAccessor } from "../lib/settings-store";
import { showNewRow } from "../lib/show-new-row";
import { patchTask, type TaskPatch } from "../lib/task-patch";
import { useTasksChanged } from "../lib/tasks-changed";
import {
  beginTaskWrite,
  ensureTasksLoaded,
  fetchTasks,
  invalidateTasks,
  peekCachedTasks,
  readTaskRow,
  rereadTasks,
  setCachedTasks,
  type TaskRow,
  type TaskWire,
  tasksAccessor,
  viewerHostIdOf,
} from "../lib/tasks-store";
import { haptic } from "../lib/touch-feedback";
import { arrive, deleteWithUndo } from "../lib/undo-delete";
import { weddingAnchorDay } from "../lib/wedding-month";
import { needsSignIn } from "../lib/wedding-read";
import { normaliseWeddingRole } from "../lib/wedding-roles";
import { Bench, createPick, ListHead, PickedHere, PickRow } from "./Bench";
import ChecklistRun from "./ChecklistRun";
import ChecklistStarter, { createStarter, StarterLink } from "./ChecklistStarter";
import ChecklistTask, { AddTask, type NewTask, TaskWords } from "./ChecklistTask";
import Fold from "./Fold";
import { MentionWords } from "./MentionText";
import PanelLoading from "./PanelLoading";
import PeoplePicker, { type PersonChoice } from "./PeoplePicker";
import { runTimeWords } from "./RunTimeEditor";
import TaskHolders, { type Holder } from "./TaskHolders";

const NEW_TASK = "new";
const EVERYONE = "all";
const NOBODY = "none";
const DONE = "done";
const NOTHING_SOON = `Nothing due in the next ${SOON_DAYS} days`;

const LIST = `${cardBoxClass()} overflow-clip`;
const LATE_LIST = `${cardBoxClass({ fill: "none", tone: "danger" })} bg-error/8 overflow-clip`;

const taskKey = (taskId: string) => `task:${taskId}`;
const isOpen = (task: TaskRow) => task.status === "open";
const NOT_HELD: readonly string[] = [];
const sameRows = <T,>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((row, k) => row === b[k]);

interface ChecklistViewProps {
  weddingId: string;
  /** Owner/editor may add, edit and complete; a viewer sees a read-only list. */
  canEdit?: boolean;
  /** Owner? Decides how the starter list asks for a missing month or event. */
  canManage?: boolean;
}

/**
 * The wedding's tasks by when they are due: overdue, the next 30 days, no date
 * yet, then a closed row for each later month and one for what is done. A task
 * opens to its details, beside the list or under its row.
 *
 * A row keeps its place while someone is working on it. A tick leaves it where
 * it stands, struck, until the page is next opened or the filter changes, and
 * a date changed under its row moves it as it is closed.
 */
export default function ChecklistView(props: ChecklistViewProps) {
  const { authFetch } = useAuth();
  const weddingId = untrack(() => props.weddingId);
  const tasks = tasksAccessor(weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const today = createDayClock();
  const find = (taskId: string) => peekCachedTasks(weddingId)?.find((t) => t.id === taskId);
  let list!: HTMLDivElement;

  const load = (): Promise<TaskRow[]> => fetchTasks(weddingId, authFetch);
  onSettled(() => {
    ensureTasksLoaded(weddingId, load).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't load your checklist. Refresh to try again.");
    });
  });
  const refreshed = async (read: Promise<boolean>) => {
    try {
      await read;
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't refresh your checklist.");
    }
  };
  const reload = () => {
    invalidateTasks(weddingId);
    return refreshed(ensureTasksLoaded(weddingId, load));
  };
  createEffect(
    useTasksChanged(),
    () => {
      void refreshed(rereadTasks(weddingId, load));
    },
    { defer: true },
  );

  const settings = settingsAccessor(weddingId);
  const settingsFailed = settingsFailedAccessor(weddingId);
  const events = eventsAccessor(weddingId);
  const eventsFailed = eventsFailedAccessor(weddingId);
  const signInAgain = (err: unknown) => {
    if (needsSignIn(err)) redirectToLogin();
  };
  const readEvents = () => void ensureEvents(weddingId, authFetch).catch(signInAgain);
  onSettled(() => {
    void ensureSettings(weddingId, authFetch).catch(signInAgain);
    readEvents();
  });
  const weddingDay = createMemo(() => {
    const profile = settings();
    const all = events();
    return profile && all ? weddingAnchorDay(profile, all) : null;
  });
  const dayUnread = () =>
    (settings() === null && !settingsFailed()) || (events() === null && !eventsFailed());
  const waiting = createMemo<boolean>((was = true) => {
    const rows = tasks();
    if (!was || rows === null) return was;
    return dayUnread() && rows.some((t) => isOpen(t) && !isReadable(t.dueAt, today()));
  });

  const seats = hostsAccessor(weddingId);
  const seatById = createMemo(() => new Map(seats()?.map((s) => [s.hostId, s])));
  const seatOf = (hostId: string) => seatById().get(hostId);
  const shared = createMemo(() => sharedNames(seats() ?? []));
  const fullName = (seat: HostSeat) =>
    [seatName(seat), tellingHandle(seat, shared())].filter(Boolean).join(" ");
  const [seatsFailed, setSeatsFailed] = createSignal(false);
  let seatsReadThisVisit = false;
  const viewerHostId = () => viewerHostIdOf(weddingId);
  const seatsInOrder = createMemo(() => {
    const all = seats();
    if (!all) return null;
    const isReader = (seat: HostSeat) => seat.hostId === viewerHostId();
    return [...all.filter(isReader), ...all.filter((seat) => !isReader(seat))];
  });

  const loadSeats = async (): Promise<HostSeat[]> => {
    seatsReadThisVisit = true;
    const res = await authFetch(apiUrl(weddingPath(weddingId, "/hosts")));
    if (res.status === 401) {
      redirectToLogin();
      return [];
    }
    if (!res.ok) throw new Error(`Failed to load the wedding's people (${res.status})`);
    const { hosts } = (await res.json()) as { hosts: HostSeat[] };
    for (const seat of hosts) seat.role = normaliseWeddingRole(seat.role);
    return hosts;
  };
  const ensureSeats = () => {
    setSeatsFailed(false);
    return untrack(() => ensureHostsLoaded(weddingId, loadSeats)).catch((err: unknown) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setSeatsFailed(true);
    });
  };
  const readSeats = () => {
    if (!seatsReadThisVisit) invalidateHosts(weddingId);
    void ensureSeats();
  };
  const anyoneNamed = createMemo(() =>
    (tasks() ?? []).some((t) => t.assigneeHostIds.length > 0 || hasMention(t.notes)),
  );
  createEffect(anyoneNamed, (named) => {
    if (named) void ensureSeats();
  });
  createEffect(
    useMembersChanged(),
    () => {
      if (!anyoneNamed() && !seatsReadThisVisit) return;
      invalidateHosts(weddingId);
      void ensureSeats();
    },
    { defer: true },
  );

  const patchTasks = (fn: (rows: TaskRow[]) => TaskRow[]) => {
    const cur = peekCachedTasks(weddingId);
    if (cur) setCachedTasks(weddingId, fn(cur));
  };
  const patchRow = (taskId: string, patch: Partial<TaskRow>) =>
    patchTasks((rows) => rows.map((t) => (t.id === taskId ? Object.assign({}, t, patch) : t)));

  const holderWrites = createHolderWrites({
    send: async (taskId, hostId, putOn) => {
      const done = beginTaskWrite(weddingId);
      try {
        const path = `/tasks/${encodeURIComponent(taskId)}/assignees/${encodeURIComponent(hostId)}`;
        return await authFetch(apiUrl(weddingPath(weddingId, path)), {
          method: putOn ? "PUT" : "DELETE",
        });
      } finally {
        done();
      }
    },
    holdersOf: (taskId) => find(taskId)?.assigneeHostIds,
    setHolders: (taskId, assigneeHostIds) => patchRow(taskId, { assigneeHostIds }),
    isAuthExpired,
    onSignedOut: redirectToLogin,
    onSeatGone: () => {
      invalidateHosts(weddingId);
      void ensureSeats();
    },
    onRefused: (why) => {
      haptic("reject");
      toast.error(
        why === "not_in_wedding"
          ? "That person is no longer on this wedding. Pick someone else."
          : "Couldn't change who holds that task.",
      );
      void reload();
    },
  });
  const heldBy = createMemo(
    () => new Map((tasks() ?? []).map((t) => [t.id, holderWrites.shown(t.id, t.assigneeHostIds)])),
  );
  const holdersOf = (task: () => TaskRow) => {
    const held = createMemo(() => heldBy().get(task().id) ?? NOT_HELD, { equals: sameRows });
    return createMemo<Holder[]>(() => {
      const ids = readerFirst(held(), viewerHostId());
      if (seats() === null) return ids.map((hostId) => ({ hostId }));
      return ids.flatMap((hostId) => {
        const seat = seatOf(hostId);
        return seat ? [{ hostId, seat }] : [];
      });
    });
  };

  const [chosen, setChosen] = createSignal(EVERYONE);
  const who = createMemo(() => {
    const is = chosen();
    const stands = is === NOBODY || is === viewerHostId() || seatById().has(is);
    return stands ? is : EVERYONE;
  });
  const newHolder = () => (who() === EVERYONE || who() === NOBODY ? null : who());
  const newHolderName = () => {
    const holder = newHolder();
    if (holder === null) return null;
    if (holder === viewerHostId()) return "you";
    const seat = seatOf(holder);
    return seat ? `${fullName(seat)}${seat.role === "helper" ? " (helper)" : ""}` : null;
  };
  const isFor = (task: TaskRow, whose: string) => {
    if (whose === EVERYONE) return true;
    const ids = heldBy().get(task.id) ?? NOT_HELD;
    return whose === NOBODY ? ids.length === 0 : ids.includes(whose);
  };
  const left = createMemo(() => {
    const counts = new Map<string, number>();
    const count = (whose: string) => counts.set(whose, (counts.get(whose) ?? 0) + 1);
    for (const task of tasks() ?? []) {
      if (!isOpen(task)) continue;
      count(EVERYONE);
      const ids = heldBy().get(task.id) ?? NOT_HELD;
      if (ids.length === 0) count(NOBODY);
      for (const hostId of ids) count(hostId);
    }
    return counts;
  });
  const leftFor = (whose: string) => left().get(whose) ?? 0;
  const choices = createMemo<PersonChoice[]>(() => {
    const me = viewerHostId();
    const holding = new Set([...heldBy().values()].flat());
    if (holding.size === 0 && who() === EVERYONE) return [];
    const people = (seats() ?? []).filter(
      ({ hostId }) => hostId !== me && (holding.has(hostId) || hostId === who()),
    );
    return [
      { value: EVERYONE, label: "Everyone", count: leftFor(EVERYONE) },
      ...(me === null ? [] : [{ value: me, label: "Mine", seat: seatOf(me), count: leftFor(me) }]),
      ...people.map((seat) => ({
        value: seat.hostId,
        label: seatName(seat),
        aside: shared().has(seat.hostId) ? (tellingHandle(seat, shared()) ?? undefined) : undefined,
        seat,
        count: leftFor(seat.hostId),
      })),
      { value: NOBODY, label: "Nobody yet", count: leftFor(NOBODY) },
    ];
  });

  const [unfolded, setUnfolded] = createSignal<ReadonlySet<string>>(new Set());
  const setFold = (key: string, open: boolean) =>
    setUnfolded((keys) => {
      const next = new Set(keys);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const foldOf = (task: TaskRow) =>
    placeOfTask(
      checklistGroups([task], {
        weddingDay: untrack(weddingDay),
        nowMs: untrack(today),
        held: untrack(ticked),
      }),
      task.id,
    );
  const unfoldRoundTask = (taskId: string) => {
    const task = find(taskId);
    const place = task ? foldOf(task) : null;
    if (place !== null) setFold(place, true);
  };

  const pick = createPick({ leaving: unfoldRoundTask });
  const [ticked, setTicked] = createSignal<ReadonlyMap<string, HeldSpot>>(new Map());
  const pinned = createMemo<[string, HeldSpot] | null>(() => {
    const id = pick.id();
    if (id === null || pick.pane()) return null;
    const task = untrack(() => find(id));
    return task ? [id, { dueAt: task.dueAt }] : null;
  });
  const held = createMemo(() => {
    const pin = pinned();
    if (!pin) return ticked();
    const [id, spot] = pin;
    return new Map(ticked()).set(id, { ...ticked().get(id), ...spot });
  });
  const opened = createMemo<{ who: string; ids: readonly string[] }>((was) => {
    const id = pick.id();
    const before = was?.who === who() ? was.ids : [];
    return { who: who(), ids: id === null || before.includes(id) ? before : [...before, id] };
  });

  const theirs = createMemo(() => (tasks() ?? []).filter((t) => isFor(t, who())), { lazy: true });
  const listed = createMemo(
    () =>
      (tasks() ?? []).filter(
        (t) => isFor(t, who()) || ticked().has(t.id) || opened().ids.includes(t.id),
      ),
    { equals: sameRows },
  );
  const groups = createMemo(() =>
    checklistGroups(listed(), { weddingDay: weddingDay(), nowMs: today(), held: held() }),
  );
  const hasFirst = () => {
    const { late, soon, undated } = groups();
    return late.length + soon.length + undated.length > 0;
  };
  const hasLater = () => groups().months.length > 0 || groups().done.length > 0;
  const columns = createMemo<{ whose: string; open: boolean; moves: boolean }>((was) => {
    const now = { whose: who(), open: hasFirst() || !hasLater() };
    if (was?.whose === now.whose && was.open === now.open) return was;
    return { ...now, moves: was?.whose === now.whose };
  });
  const [atRest, setAtRest] = createSignal<object | null>(null);
  const moving = () => columns().moves && atRest() !== columns();
  createEffect(columns, (now) => {
    if (!now.moves) return;
    const runs = list?.querySelector("[data-columns]")?.getAnimations?.({ subtree: true }) ?? [];
    void Promise.allSettled(runs.map((run) => run.finished)).then(() => setAtRest(now));
  });
  const openPlace = createMemo(() => {
    const id = pick.id();
    return id === null ? null : placeOfTask(groups(), id);
  });
  const isUnfolded = (key: string) => unfolded().has(key) || (!pick.pane() && openPlace() === key);
  const [doneAt, setDoneAt] = createSignal<string | null>(null);
  const toggleFold = (key: string) => {
    const open = !isUnfolded(key);
    if (key === DONE) setDoneAt(null);
    if (!open && !pick.pane() && openPlace() === key) pick.drop();
    setFold(key, open);
  };

  const chooseWho = (next: string) => {
    if (next === who()) return;
    const id = pick.id();
    const task = id === null ? undefined : find(id);
    if (task && !isFor(task, next)) pick.drop();
    setTicked(new Map<string, HeldSpot>());
    setChosen(next);
  };

  const listHeading = () => list.querySelector<HTMLElement>("h3[tabindex]");
  const controlOf = (el: HTMLElement) => {
    const tickOf = el.closest<HTMLElement>("[data-tick]")?.dataset.tick;
    if (tickOf !== undefined) return `[data-tick="${CSS.escape(tickOf)}"] input`;
    const id = el.dataset.pick;
    return id === undefined ? null : `[data-pick="${CSS.escape(id)}"]`;
  };
  createEffect(
    () => {
      groups();
      const at = document.activeElement;
      const inList = at instanceof HTMLElement && list?.contains(at);
      return { at: inList ? at : null };
    },
    ({ at }) => {
      if (at === null || document.activeElement !== document.body) return;
      const again = at.isConnected
        ? at
        : list.querySelector<HTMLElement>(controlOf(at) ?? ":not(*)");
      (again ?? listHeading())?.focus({ preventScroll: true });
    },
  );

  const save = async (taskId: string, patch: TaskPatch): Promise<string | null> => {
    const before = find(taskId);
    if (!before) return editRefusal(404, "task");
    const shown: Partial<TaskRow> = patch.status
      ? { ...patch, completedAt: patch.status === "done" ? Date.now() : null }
      : patch;
    patchRow(taskId, shown);
    haptic("commit");
    const result = await patchTask(authFetch, weddingId, taskId, patch);
    if (result.ok) return null;
    if (result.reason === "signed_out") {
      redirectToLogin();
      return null;
    }
    haptic("reject");
    const now = find(taskId);
    const refused = (Object.keys(shown) as (keyof TaskPatch)[]).filter(
      (field) => now?.[field] === shown[field],
    );
    patchRow(taskId, Object.fromEntries(refused.map((field) => [field, before[field]])));
    void reload();
    return editRefusal(result.status, "task");
  };

  const saveField = (taskId: string, patch: TaskPatch) => {
    const saved = save(taskId, patch);
    if (patch.dueAt !== undefined && pick.pane()) unfoldRoundTask(taskId);
    flush();
    return saved;
  };

  const opensAGap = (added: TaskRow, unfolds: boolean) =>
    untrack(() => {
      const listed = tasks() ?? [];
      if (!list?.isConnected || listed.length === 0) return false;
      if (listed.some((task) => task.id === added.id)) return false;
      const place = foldOf(added);
      if (place === null || !isLine(place)) return columns().open;
      if (groups().months.some((month) => month.key === place)) return isUnfolded(place);
      return unfolds || unfolded().has(place);
    });

  const tick = async (task: TaskRow) => {
    setError(null);
    setTicked((spots) =>
      spots.has(task.id)
        ? spots
        : new Map(spots).set(task.id, { status: task.status, completedAt: task.completedAt }),
    );
    const refused = await save(task.id, { status: isOpen(task) ? "done" : "open" });
    if (refused !== null) setError("Couldn't update that task.");
  };

  const addTask = async (task: NewTask): Promise<string | null> => {
    const band = (task.dueAt && bandOf(task.dueAt, weddingDay())) || task.band;
    const holder = newHolder();
    const done = beginTaskWrite(weddingId);
    try {
      const res = await authFetch(apiUrl(weddingPath(weddingId, "/tasks")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: task.title, timeframeBucket: band, dueAt: task.dueAt }),
      });
      if (res.status === 401) {
        redirectToLogin();
        return null;
      }
      if (!res.ok) throw new Error(`create ${res.status}`);
      const added = readTaskRow(((await res.json()) as { task: TaskWire }).task);
      if (opensAGap(added, untrack(pick.id) === NEW_TASK)) arrive(taskKey(added.id), "open");
      patchTasks((rows) => [...rows.filter((t) => t.id !== added.id), added]);
      if (holder !== null) holderWrites.toggle(added.id, holder);
      done();
      haptic("commit");
      if (untrack(pick.id) === NEW_TASK) {
        unfoldRoundTask(added.id);
        pick.show(added.id);
      }
      flush();
      showNewRow(added.id);
      return null;
    } catch {
      done();
      haptic("reject");
      void reload();
      return "Couldn't add that task.";
    } finally {
      done();
    }
  };

  const deleteTask = (task: TaskRow, click: MouseEvent) => {
    const kept = find(task.id) ?? task;
    const done = beginTaskWrite(weddingId);
    const drop = () => patchTasks((rows) => rows.filter((t) => t.id !== task.id));
    deleteWithUndo(
      {
        key: taskKey(task.id),
        message: `Deleted “${task.title}”`,
        undoName: `Undo deleting “${task.title}”`,
        restored: `Restored “${task.title}”`,
        hide: drop,
        restore: () => {
          patchTasks((rows) => (rows.some((t) => t.id === task.id) ? rows : [...rows, kept]));
          unfoldRoundTask(task.id);
          done();
        },
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(
              apiUrl(weddingPath(weddingId, `/tasks/${encodeURIComponent(task.id)}`)),
              { method: "DELETE", keepalive },
            );
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
            drop();
          } catch (err) {
            done();
            if (isAuthExpired(err)) return redirectToLogin();
            refuseDelete(
              "Couldn't delete that task.",
              `Couldn't delete “${task.title}”. It is back on the checklist.`,
            );
            void reload();
          } finally {
            done();
          }
        },
      },
      click,
    );
  };

  const taskById = createMemo(() => new Map((tasks() ?? []).map((t) => [t.id, t])));
  const openGone = createMemo(() => {
    const id = pick.id();
    return id !== null && id !== NEW_TASK && !taskById().has(id);
  });
  createEffect(openGone, (gone) => {
    if (gone)
      queueMicrotask(() => {
        if (untrack(openGone) && pick.drop()) listHeading()?.focus({ preventScroll: true });
      });
  });
  const openTask = createMemo<TaskRow | undefined>((was) => {
    const id = pick.id();
    return id === null || id === NEW_TASK ? undefined : (taskById().get(id) ?? was);
  });
  createEffect(
    () => props.canEdit === true && pick.id() !== null && pick.id() !== NEW_TASK && pick.id(),
    (open) => {
      if (open) readSeats();
    },
  );
  const noteDrafts = new Map<string, Draft>();

  const starter = createStarter(props);

  const openNew = (click: MouseEvent & { pointerType?: string }) => {
    pick.toggle(NEW_TASK, click);
    if (click.detail === 0 || click.pointerType === "mouse")
      pick.details.querySelector<HTMLElement>("[data-new-task]")?.focus();
  };

  const months = createMemo(
    () => monthsAhead(theirs(), events() ?? [], { weddingDay: weddingDay(), nowMs: today() }),
    { lazy: true },
  );
  const goTo = (place: Place) => {
    const isFold = unfolded().has(place) || groups().months.some((month) => month.key === place);
    if (isFold) setFold(place, true);
    flush();
    const target = list.querySelector<HTMLElement>(
      isFold ? `[data-fold="${CSS.escape(place)}"]` : `[data-group="${CSS.escape(place)}"] h3`,
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center" });
  };
  const goToDone = (month: MonthAhead<EventRow>) => {
    setDoneAt(month.key);
    setFold(DONE, true);
    flush();
    const first = groups().done.find(({ id }) => month.tasks.some((task) => task.id === id));
    const line = list.querySelector(`[data-testid="tasks-${DONE}"]`)?.closest("section");
    for (const opening of line?.getAnimations?.({ subtree: true }) ?? []) opening.finish();
    const target =
      first && list.querySelector<HTMLElement>(`[data-pick="${CSS.escape(first.id)}"]`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "center" });
  };
  const placeOf = (month: MonthAhead<EventRow>) => placeOfMonth(month, groups());
  const leads = (month: MonthAhead<EventRow>) => {
    const place = placeOf(month);
    if (place === null) return null;
    return isLine(place) ? "toggle" : "go";
  };
  const isMonthOpen = (month: MonthAhead<EventRow>) => {
    const place = placeOf(month);
    if (place === DONE) return isUnfolded(DONE) && doneAt() === month.key;
    return place !== null && isUnfolded(place);
  };
  const pressMonth = (month: MonthAhead<EventRow>) => {
    const place = placeOf(month);
    if (place === null) return;
    if (isMonthOpen(month)) toggleFold(place);
    else if (place === DONE) goToDone(month);
    else goTo(place);
  };

  const row = (task: () => TaskRow) => {
    const holders = holdersOf(task);
    const due = createMemo(() => dueWords(task().dueAt, today()));
    const when = () => {
      if (!isOpen(task())) return "Done";
      return (due().text ?? "No date").replace(/^./, (first) => first.toUpperCase());
    };
    return (
      <PickRow
        id={task().id}
        pick={pick}
        name={task().title}
        struck={!isOpen(task())}
        undoKey={taskKey(task().id)}
        lead={
          props.canEdit ? (
            <Checkbox
              box="native"
              data-tick={task().id}
              aria-label={task().title}
              checked={!isOpen(task())}
              onChange={() => void tick(task())}
            />
          ) : undefined
        }
        meta={
          <span class="line-clamp-2">
            <span class={{ "text-error": isOpen(task()) && due().late }}>{when()}</span>
            <Show when={runTimeWords(task())}>{(words) => ` · ${words()}`}</Show>
            <Show when={task().notes}>
              {(notes) => (
                <>
                  {" · "}
                  <bdi>
                    <MentionWords notes={notes()} seatOf={seatOf} viewerHostId={viewerHostId()} />
                  </bdi>
                </>
              )}
            </Show>
          </span>
        }
        end={<TaskHolders open={isOpen(task())} holders={holders()} />}
      />
    );
  };
  const rows = (tasksHere: () => readonly TaskRow[], place: string, box?: string) => (
    <ul class={box} data-testid={`tasks-${place}`}>
      <For each={tasksHere()} keyed={(task) => task.id}>
        {(task) => row(task)}
      </For>
    </ul>
  );

  const fold = (key: string, name: () => string, tasksHere: () => readonly TaskRow[]) => (
    <Fold
      id={key}
      as="h4"
      name={name()}
      preview={tasksHere()
        .map((t) => t.title)
        .join(", ")}
      count={(key === DONE ? tasksHere() : tasksHere().filter(isOpen)).length}
      counts={key === DONE ? "done" : "to do"}
      open={isUnfolded(key)}
      onToggle={() => toggleFold(key)}
    >
      {rows(tasksHere, key)}
    </Fold>
  );

  const details = (task: () => TaskRow) => {
    const holders = holdersOf(task);
    return (
      <Show
        when={props.canEdit}
        fallback={
          <TaskWords
            task={task()}
            holders={holders()}
            seatOf={seatOf}
            viewerHostId={viewerHostId()}
          />
        }
      >
        <ChecklistTask
          weddingId={weddingId}
          task={task()}
          seats={seatsInOrder()}
          seatsFailed={seatsFailed()}
          seatOf={seatOf}
          viewerHostId={viewerHostId()}
          holders={holders()}
          holdersBusy={holderWrites.busy(task().id)}
          onToggleHolder={(hostId) => {
            haptic("commit");
            holderWrites.toggle(task().id, hostId);
          }}
          events={events()}
          eventsFailed={eventsFailed()}
          onOpenEvents={readEvents}
          noteDrafts={noteDrafts}
          onSave={(patch) => saveField(task().id, patch)}
          onDelete={(click) => deleteTask(task(), click)}
        />
      </Show>
    );
  };

  return (
    <div class="flex flex-col gap-6 @3xl/panel:gap-8">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>
      <Show
        when={tasks() !== null && !waiting()}
        fallback={error() === null ? <PanelLoading /> : undefined}
      >
        <Show when={pick.pane()}>
          <Portal mount={pick.resting}>
            <ChecklistRun
              months={months()}
              done={theirs().filter((t) => !isOpen(t)).length}
              total={theirs().length}
              nowMs={today()}
              leads={leads}
              isOpen={isMonthOpen}
              onLead={pressMonth}
            />
          </Portal>
        </Show>
        <Show when={pick.id()} keyed>
          {(id) => (
            <Portal mount={pick.details}>
              <Show
                when={id !== NEW_TASK}
                fallback={
                  <AddTask goesTo={newHolderName()} onAdd={addTask}>
                    <StarterLink starter={starter} />
                  </AddTask>
                }
              >
                <Show when={openTask()}>{(task) => details(task)}</Show>
              </Show>
            </Portal>
          )}
        </Show>

        <Bench
          pick={pick}
          label="The months ahead and task details"
          title={pick.id() === NEW_TASK ? "Add a task" : openTask()?.title}
        >
          <div ref={(el) => (list = el)} class="flex flex-col gap-6 @3xl/panel:gap-8">
            <div class="flex flex-wrap items-center justify-end gap-x-2 gap-y-3 empty:hidden">
              <Show when={choices().length > 0}>
                <div class="flex min-w-0 grow basis-40">
                  <PeoplePicker
                    label="Whose tasks"
                    choices={choices()}
                    value={who()}
                    onChange={chooseWho}
                  />
                </div>
              </Show>
              <Show when={props.canEdit}>
                <Button
                  variant="primary"
                  size="form"
                  data-pick={NEW_TASK}
                  aria-expanded={pick.id() === NEW_TASK ? "true" : "false"}
                  onClick={openNew}
                >
                  Add task
                </Button>
              </Show>
            </div>
            <Show when={!pick.pane() && pick.id() === NEW_TASK}>
              <div class={cardClass({ padding: "md" })}>
                <PickedHere pick={pick} />
              </div>
            </Show>

            <Show
              when={(tasks()?.length ?? 0) > 0}
              fallback={
                <EmptyState
                  title="No tasks yet"
                  description={
                    props.canEdit
                      ? "Press Add task to add one with a date or a rough time, or to start from a list."
                      : "The wedding's owners and editors add its planning tasks here."
                  }
                />
              }
            >
              <div class="@container/columns">
                <div
                  data-columns
                  class="later-columns"
                  data-open={columns().open ? "" : undefined}
                  data-moving={moving() ? "" : undefined}
                >
                  <div>
                    <div class="min-h-0 min-w-0">
                      <Show when={columns().open}>
                        <div class="flex flex-col gap-6 @3xl/panel:gap-8">
                          <Show when={groups().late.length > 0}>
                            <section data-group="late">
                              <ListHead late end={<ToDo tasks={groups().late} />}>
                                Overdue
                              </ListHead>
                              {rows(() => groups().late, "late", LATE_LIST)}
                            </section>
                          </Show>
                          <section data-group="soon">
                            <ListHead
                              end={
                                groups().soon.length > 0 ? (
                                  <ToDo tasks={groups().soon} />
                                ) : undefined
                              }
                            >
                              Next {SOON_DAYS} days
                            </ListHead>
                            <Show
                              when={groups().soon.length > 0}
                              fallback={
                                <p class="text-text-muted text-ui-base px-1">{NOTHING_SOON}.</p>
                              }
                            >
                              {rows(() => groups().soon, "soon", LIST)}
                            </Show>
                          </section>
                          <Show when={groups().undated.length > 0}>
                            <section data-group="undated">
                              <ListHead
                                end={weddingDay() === null ? undefined : "usually done by now"}
                              >
                                No date yet
                              </ListHead>
                              {rows(() => groups().undated, "undated", LIST)}
                            </section>
                          </Show>
                        </div>
                      </Show>
                    </div>
                  </div>
                  <Show when={hasLater()}>
                    <section class="min-w-0">
                      <ListHead end={columns().open ? undefined : NOTHING_SOON}>Later</ListHead>
                      <div class={LIST}>
                        <For each={groups().months} keyed={(month) => month.key}>
                          {(month) =>
                            fold(
                              untrack(month).key,
                              () => monthWords(month().key, today()),
                              () => month().tasks,
                            )
                          }
                        </For>
                        <Show when={groups().done.length > 0}>
                          {fold(
                            DONE,
                            () => "Done",
                            () => groups().done,
                          )}
                        </Show>
                      </div>
                    </section>
                  </Show>
                </div>
              </div>
            </Show>
          </div>
        </Bench>
      </Show>
      <Show when={props.canEdit}>
        <ChecklistStarter starter={starter} />
      </Show>
    </div>
  );
}

function ToDo(props: { tasks: readonly TaskRow[] }) {
  return (
    <>
      {props.tasks.filter(isOpen).length}
      <span class="sr-only"> to do</span>
    </>
  );
}
