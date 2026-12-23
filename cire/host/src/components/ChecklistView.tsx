import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import Reveal from "@cire/ui/reveal";
import { useAuth } from "@shared/rp-auth/solid";
import {
  closestCenter,
  createSortable,
  createSortableList,
  DragDropProvider,
  DragDropSensors,
  maybeTransformStyle,
  SortableProvider,
  useDragDropContext,
} from "@shared/sortable";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { Select } from "@shared/ui/ui/select";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { TIMEFRAME_BUCKETS, type TimeframeBucket } from "../lib/checklist-buckets";
import { createDeleteRefusal, isGone } from "../lib/delete-refusal";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { FIELD_BAR_CLASS } from "../lib/form-field";
import { createHolderWrites, readerFirst } from "../lib/holder-writes";
import {
  ensureHostsLoaded,
  type HostSeat,
  hostsAccessor,
  invalidateHosts,
} from "../lib/hosts-store";
import { useMembersChanged } from "../lib/members-changed";
import { type Draft, hasMention } from "../lib/mentions";
import { optionalLabel } from "../lib/optional-label";
import { createRowEdit, createRowEdits } from "../lib/row-edits";
import { inTaskTurn } from "../lib/task-patch";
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
import { deleteWithUndo, isReturning, returned } from "../lib/undo-delete";
import { needsSignIn } from "../lib/wedding-read";
import { normaliseWeddingRole } from "../lib/wedding-roles";
import ChecklistStarter from "./ChecklistStarter";
import MentionText from "./MentionText";
import NotesEditor from "./NotesEditor";
import ReorderControls from "./ReorderControls";
import { PencilGlyph } from "./RunGlyphs";
import RunTimeEditor, { RunTimeChip } from "./RunTimeEditor";
import TaskEditor, { type TaskEdit } from "./TaskEditor";
import TaskHolders, { type Holder } from "./TaskHolders";
const NO_TASKS: TaskRow[] = [];

const sameRows = <T,>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((row, k) => row === b[k]);

const taskKey = (taskId: string) => `task:${taskId}`;

function TaskTitle(props: { task: TaskRow }) {
  return (
    <span
      class={`text-ui-base min-w-0 wrap-break-word ${
        props.task.status === "done" ? "text-text-muted line-through" : "text-text"
      }`}
    >
      {props.task.title}
      <Show when={props.task.dueAt}>
        {" "}
        <span class="text-text-muted text-ui-xs">
          · <span class="whitespace-nowrap">{`due ${props.task.dueAt}`}</span>
        </span>
      </Show>
    </span>
  );
}

interface ChecklistViewProps {
  weddingId: string;
  /** Owner/editor may add, edit, complete, reorder; a viewer sees a read-only list. */
  canEdit?: boolean;
  /** Owner? Decides how the starter checklist asks for a missing month or event. */
  canManage?: boolean;
}

export default function ChecklistView(props: ChecklistViewProps) {
  const { authFetch } = useAuth();
  const tasks = tasksAccessor(props.weddingId);
  const [error, setError] = createSignal<string | null>(null);
  const refuseDelete = createDeleteRefusal(setError);
  const [newTitle, setNewTitle] = createSignal("");
  const [newBucket, setNewBucket] = createSignal<TimeframeBucket>(TIMEFRAME_BUCKETS[0]!.key);
  const [newDue, setNewDue] = createSignal("");
  const [arriving, setArriving] = createSignal<ReadonlySet<string>>(new Set());
  const arrived = (taskId: string) =>
    setArriving((ids) => {
      if (!ids.has(taskId)) return ids;
      const rest = new Set(ids);
      rest.delete(taskId);
      return rest;
    });

  const listUrl = () => apiUrl(weddingPath(props.weddingId, "/tasks"));

  const load = (): Promise<TaskRow[]> => fetchTasks(props.weddingId, authFetch);

  onSettled(() => {
    ensureTasksLoaded(props.weddingId, load).catch((err) => {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't load your checklist. Refresh to try again.");
    });
  });

  const seats = hostsAccessor(props.weddingId);
  const seatById = createMemo(() => new Map(seats()?.map((s) => [s.hostId, s])));
  const [seatsFailed, setSeatsFailed] = createSignal(false);
  let seatsReadThisVisit = false;
  const viewerHostId = () => viewerHostIdOf(props.weddingId);

  const loadSeats = async (): Promise<HostSeat[]> => {
    seatsReadThisVisit = true;
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/hosts")));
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
    return ensureHostsLoaded(props.weddingId, loadSeats).catch((err: unknown) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setSeatsFailed(true);
    });
  };

  const events = eventsAccessor(props.weddingId);
  const [eventsFailed, setEventsFailed] = createSignal(false);
  const openEvents = () => {
    setEventsFailed(false);
    ensureEventsLoaded(props.weddingId, async () => {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/events")));
      if (res.status === 401) redirectToLogin();
      if (!res.ok) throw new Error(`Failed to load the events (${res.status})`);
      return (await res.json()) as EventRow[];
    }).catch((err: unknown) => {
      if (isAuthExpired(err)) return redirectToLogin();
      setEventsFailed(true);
    });
  };

  const anyoneNamed = createMemo(() =>
    (tasks() ?? []).some((t) => t.assigneeHostIds.length > 0 || hasMention(t.notes)),
  );
  createEffect(anyoneNamed, (named) => {
    if (named) void ensureSeats();
  });
  const noteDrafts = new Map<string, Draft>();
  const edits = createRowEdits<TaskEdit>();
  const toggleEdit = (task: TaskRow) => {
    const open = edits.of(task.id);
    if (!open)
      return edits.open(task.id, createRowEdit(task, { title: task.title, due: task.dueAt ?? "" }));
    if (!open.saving()) edits.close(task.id);
  };

  const openPeople = () => {
    if (!seatsReadThisVisit) invalidateHosts(props.weddingId);
    void ensureSeats();
  };

  const holderWrites = createHolderWrites({
    send: async (taskId, hostId, putOn) => {
      const done = beginTaskWrite(props.weddingId);
      try {
        return await authFetch(
          apiUrl(
            weddingPath(
              props.weddingId,
              `/tasks/${encodeURIComponent(taskId)}/assignees/${encodeURIComponent(hostId)}`,
            ),
          ),
          { method: putOn ? "PUT" : "DELETE" },
        );
      } finally {
        done();
      }
    },
    holdersOf: (taskId) =>
      peekCachedTasks(props.weddingId)?.find((t) => t.id === taskId)?.assigneeHostIds,
    setHolders: (taskId, assigneeHostIds) =>
      patchTasks((rows) => rows.map((t) => (t.id === taskId ? { ...t, assigneeHostIds } : t))),
    isAuthExpired,
    onSignedOut: redirectToLogin,
    onSeatGone: () => {
      invalidateHosts(props.weddingId);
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

  const holdersOf = (holding: readonly string[]): Holder[] => {
    const ids = readerFirst(holding, viewerHostId());
    if (seats() === null) return ids.map((hostId) => ({ hostId }));
    return ids.flatMap((hostId) => {
      const seat = seatById().get(hostId);
      return seat ? [{ hostId, seat }] : [];
    });
  };

  const refreshed = async (read: Promise<boolean>) => {
    try {
      await read;
    } catch (err) {
      if (needsSignIn(err)) return redirectToLogin();
      setError("Couldn't refresh your checklist.");
    }
  };

  const reload = () => {
    invalidateTasks(props.weddingId);
    return refreshed(ensureTasksLoaded(props.weddingId, load));
  };

  createEffect(
    useTasksChanged(),
    () => {
      void refreshed(rereadTasks(props.weddingId, load));
    },
    { defer: true },
  );
  createEffect(
    useMembersChanged(),
    () => {
      if (!anyoneNamed() && !seatsReadThisVisit) return;
      invalidateHosts(props.weddingId);
      void ensureSeats();
    },
    { defer: true },
  );

  const tasksByBucket = createMemo(() => {
    const byBucket = new Map<TimeframeBucket, TaskRow[]>();
    for (const task of tasks() ?? []) {
      const bucket = byBucket.get(task.timeframeBucket as TimeframeBucket);
      if (bucket) bucket.push(task);
      else byBucket.set(task.timeframeBucket as TimeframeBucket, [task]);
    }
    for (const bucket of byBucket.values()) bucket.sort((a, c) => a.sortOrder - c.sortOrder);
    return byBucket;
  });

  const patchTasks = (fn: (rows: TaskRow[]) => TaskRow[]): boolean => {
    const cur = peekCachedTasks(props.weddingId);
    if (!cur) return false;
    setCachedTasks(props.weddingId, fn(cur));
    return true;
  };

  const addTask = async (e: Event) => {
    e.preventDefault();
    const title = newTitle().trim();
    if (!title) return;
    setError(null);
    const body = {
      title,
      timeframeBucket: newBucket(),
      dueAt: newDue() || null,
    };
    setNewTitle("");
    setNewDue("");
    const done = beginTaskWrite(props.weddingId);
    try {
      const res = await authFetch(listUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`create ${res.status}`);
      const task = readTaskRow(((await res.json()) as { task: TaskWire }).task);
      setArriving((ids) => new Set(ids).add(task.id));
      const added = patchTasks((rows) => [...rows, task]);
      done();
      if (!added) void reload();
      haptic("commit");
    } catch {
      done();
      haptic("reject");
      setError("Couldn't add that task.");
      void reload();
    } finally {
      done();
    }
  };

  const toggleDone = async (task: TaskRow) => {
    const nextStatus = task.status === "done" ? "open" : "done";
    const done = beginTaskWrite(props.weddingId);
    patchTasks((rows) => rows.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    haptic("commit");
    try {
      const res = await inTaskTurn(task.id, () =>
        authFetch(apiUrl(weddingPath(props.weddingId, `/tasks/${encodeURIComponent(task.id)}`)), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        }),
      );
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`patch ${res.status}`);
      const updated = readTaskRow(((await res.json()) as { task: TaskWire }).task);
      patchTasks((rows) => rows.map((t) => (t.id === updated.id ? updated : t)));
    } catch {
      done();
      haptic("reject");
      setError("Couldn't update that task.");
      void reload();
    } finally {
      done();
    }
  };

  const deleteTask = (task: TaskRow, click: MouseEvent) => {
    const kept = peekCachedTasks(props.weddingId)?.find((t) => t.id === task.id) ?? task;
    const done = beginTaskWrite(props.weddingId);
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
          done();
        },
        commit: async ({ keepalive }) => {
          try {
            const res = await authFetch(
              apiUrl(weddingPath(props.weddingId, `/tasks/${encodeURIComponent(task.id)}`)),
              { method: "DELETE", keepalive },
            );
            if (!isGone(res)) throw new Error(`delete ${res.status}`);
            edits.close(task.id);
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

  const move = async (bucket: TimeframeBucket, from: number, to: number, onFailure: () => void) => {
    const items = tasksByBucket().get(bucket) ?? [];
    if (from === to || to < 0 || to >= items.length) return;
    const reordered = [...items];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved!);
    const orderedIds = reordered.map((t) => t.id);
    const bySort = new Map(orderedIds.map((id, i) => [id, i]));
    const done = beginTaskWrite(props.weddingId);
    const moves = patchTasks((rows) =>
      rows.map((t) => {
        const next = t.timeframeBucket === bucket ? bySort.get(t.id) : undefined;
        return next === undefined || next === t.sortOrder ? t : { ...t, sortOrder: next };
      }),
    );
    if (!moves) return done();
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/tasks/reorder")), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timeframeBucket: bucket, orderedIds }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) throw new Error(`reorder ${res.status}`);
    } catch {
      done();
      haptic("reject");
      setError("Couldn't save the new order.");
      onFailure();
      void reload();
    } finally {
      done();
    }
  };

  return (
    <div class="flex flex-col gap-6">
      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <Show when={props.canEdit}>
        <ChecklistStarter
          weddingId={props.weddingId}
          canManage={props.canManage}
          taskCount={tasks()?.length ?? null}
        />
      </Show>

      <Show when={props.canEdit}>
        <form onSubmit={addTask} class={FIELD_BAR_CLASS}>
          <Field label="Task" class="min-w-48 flex-1">
            {(field) => (
              <Input
                size="form"
                {...field}
                value={newTitle()}
                onInput={(e) => setNewTitle(e.currentTarget.value)}
                placeholder="Book the venue"
              />
            )}
          </Field>
          <Field label="When">
            {(field) => (
              <Select
                size="form"
                {...field}
                value={newBucket()}
                onChange={(e) => setNewBucket(e.currentTarget.value as TimeframeBucket)}
              >
                <For each={TIMEFRAME_BUCKETS}>
                  {(b) => <option value={b.key}>{b.label}</option>}
                </For>
              </Select>
            )}
          </Field>
          <Field label={optionalLabel("Due")}>
            {(field) => (
              <Input
                size="form"
                {...field}
                type="date"
                value={newDue()}
                onInput={(e) => setNewDue(e.currentTarget.value)}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="form">
            Add task
          </Button>
        </form>
      </Show>

      <Show when={tasks()?.length === 0}>
        <EmptyState
          title="No tasks yet"
          description={
            props.canEdit
              ? "Add one above with the time before the day it is due, or start from the suggested checklist."
              : "The wedding's owners and editors add its planning tasks here."
          }
        />
      </Show>
      <div
        class={`auto-grid items-start [--auto-grid-gap:1.5rem] [--auto-grid-min:22rem]${
          tasks()?.length === 0 ? " hidden" : ""
        }`}
      >
        <For each={TIMEFRAME_BUCKETS}>
          {(bucket) => {
            const bucketTasks = createMemo(() => tasksByBucket().get(bucket.key) ?? NO_TASKS, {
              equals: sameRows,
            });
            const count = createMemo(() => bucketTasks().length);
            const ids = createMemo(() => bucketTasks().map((t) => t.id));
            const taskById = createMemo(() => new Map(bucketTasks().map((t) => [t.id, t])));
            const reorder = createSortableList({
              ids,
              labelFor: (id) => taskById().get(String(id))?.title ?? "task",
              noun: "task",
              onMove: (from, to) => void move(bucket.key, from, to, reorder.clearAnnouncement),
              onPhase: (phase) => haptic(phase),
            });
            return (
              <section class="flex flex-col gap-2">
                <Eyebrow as="h3" tone="muted">
                  {bucket.label}
                </Eyebrow>
                <Show
                  when={bucketTasks().length > 0}
                  fallback={<p class="text-text-muted text-ui-sm">Nothing due in this window.</p>}
                >
                  <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
                    <DragDropSensors />
                    <ul class="flex flex-col gap-1" data-testid={`tasks-${bucket.key}`}>
                      <SortableProvider ids={ids()}>
                        <For each={ids()}>
                          {(id, i) => {
                            const row = createMemo(() => taskById().get(id), {
                              equals: (a, b) => a?.id === b?.id,
                            });
                            return (
                              <Show when={row()} keyed>
                                {(first) => {
                                  const task = createMemo(() => taskById().get(id) ?? first);
                                  const sortable = createSortable(id);
                                  const [dndState] = useDragDropContext()!;
                                  const item = reorder.item(id, i, count);
                                  const holding = createMemo(
                                    () => holderWrites.shown(id, task().assigneeHostIds),
                                    { equals: sameRows },
                                  );
                                  const holders = createMemo(() => holdersOf(holding()));
                                  return (
                                    <li
                                      ref={sortable.ref}
                                      style={maybeTransformStyle(sortable.transform())}
                                      class={[
                                        "border-border bg-surface/10 relative rounded-sm border px-3 py-2",
                                        {
                                          "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)":
                                            sortable.isActiveDraggable(),
                                          "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
                                            dndState.dragging() && !sortable.isActiveDraggable(),
                                          "row-return":
                                            isReturning(taskKey(id)) || arriving().has(id),
                                        },
                                      ]}
                                      onAnimationEnd={(e) => {
                                        if (e.target !== e.currentTarget) return;
                                        returned(taskKey(id));
                                        arrived(id);
                                      }}
                                    >
                                      <div
                                        class={`flex flex-wrap gap-x-3 gap-y-2 ${task().notes ? "items-start" : "items-center"}`}
                                      >
                                        <Show when={props.canEdit}>
                                          <ReorderControls sortable={sortable} item={item} />
                                        </Show>
                                        <Checkbox
                                          box="native"
                                          class={task().notes ? "mt-1" : undefined}
                                          aria-label={task().title}
                                          checked={task().status === "done"}
                                          disabled={!props.canEdit}
                                          onChange={() => props.canEdit && toggleDone(task())}
                                        />
                                        <div
                                          class={`flex flex-1 flex-col gap-1 ${
                                            task().notes ? "min-w-48" : "min-w-32"
                                          }`}
                                        >
                                          <Show
                                            when={props.canEdit}
                                            fallback={<TaskTitle task={task()} />}
                                          >
                                            <Button
                                              variant="bare"
                                              size="swatch"
                                              class="group/title min-h-6 max-w-full justify-start self-start text-start whitespace-normal"
                                              aria-expanded={edits.of(id) ? "true" : "false"}
                                              aria-disabled={
                                                edits.of(id)?.saving() ? "true" : undefined
                                              }
                                              data-edit-key={taskKey(id)}
                                              onClick={() => toggleEdit(task())}
                                            >
                                              <span class="text-ui-base min-w-0">
                                                <span class="sr-only">Edit </span>
                                                <TaskTitle task={task()} />{" "}
                                                <PencilGlyph class="group-hover/title:text-gold-ink transition-ui-colors inline-block size-3 duration-(--dur-fast) ease-(--ease-out)" />
                                              </span>
                                            </Button>
                                          </Show>
                                          <Show when={task().notes}>
                                            {(notes) => (
                                              <MentionText
                                                notes={notes()}
                                                seatOf={(hostId) => seatById().get(hostId)}
                                                viewerHostId={viewerHostId()}
                                              />
                                            )}
                                          </Show>
                                        </div>
                                        <div class="ms-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
                                          <Show
                                            when={props.canEdit}
                                            fallback={<RunTimeChip task={task()} />}
                                          >
                                            <div class="flex items-center gap-1.5">
                                              <NotesEditor
                                                weddingId={props.weddingId}
                                                task={task()}
                                                seats={seats()}
                                                seatsFailed={seatsFailed()}
                                                seatOf={(hostId) => seatById().get(hostId)}
                                                viewerHostId={viewerHostId()}
                                                drafts={noteDrafts}
                                                onOpen={openPeople}
                                              />
                                              <RunTimeEditor
                                                weddingId={props.weddingId}
                                                task={task()}
                                                events={events()}
                                                eventsFailed={eventsFailed()}
                                                onOpen={openEvents}
                                              />
                                            </div>
                                          </Show>
                                          <div class="flex items-center gap-3">
                                            <TaskHolders
                                              title={task().title}
                                              open={task().status === "open"}
                                              holders={holders()}
                                              canAssign={props.canEdit === true}
                                              seats={seats()}
                                              seatsFailed={seatsFailed()}
                                              viewerHostId={viewerHostId()}
                                              holds={(hostId) => holding().includes(hostId)}
                                              busy={holderWrites.busy(id)}
                                              onOpen={openPeople}
                                              onToggle={(hostId) => {
                                                haptic("commit");
                                                holderWrites.toggle(id, hostId);
                                              }}
                                            />
                                            <Show when={props.canEdit}>
                                              <Button
                                                variant="bareDanger"
                                                type="button"
                                                aria-label={`Delete ${task().title}`}
                                                data-undo-key={taskKey(id)}
                                                onClick={(e) => deleteTask(task(), e)}
                                              >
                                                ✕
                                              </Button>
                                            </Show>
                                          </div>
                                        </div>
                                      </div>
                                      <Show when={props.canEdit}>
                                        <Reveal when={edits.of(id) !== undefined}>
                                          <Show when={edits.of(id)} keyed>
                                            {(edit) => (
                                              <div class="pt-2">
                                                <TaskEditor
                                                  weddingId={props.weddingId}
                                                  edit={edit}
                                                  editKey={taskKey(id)}
                                                  onClose={() => edits.close(id, edit)}
                                                />
                                              </div>
                                            )}
                                          </Show>
                                        </Reveal>
                                      </Show>
                                    </li>
                                  );
                                }}
                              </Show>
                            );
                          }}
                        </For>
                      </SortableProvider>
                    </ul>
                  </DragDropProvider>
                </Show>
                <Show when={props.canEdit}>
                  <p {...reorder.hintProps()}>{reorder.hintText}</p>
                  <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
                </Show>
              </section>
            );
          }}
        </For>
      </div>
    </div>
  );
}
