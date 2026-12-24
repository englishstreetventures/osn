import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import PersonAvatar from "@cire/ui/person-avatar";
import SegmentedTabs from "@cire/ui/segmented-tabs";
import { toast } from "@shared/toast";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { createMemo, createSignal, For, Show } from "solid-js";

import { TIMEFRAME_BUCKETS } from "../../src/lib/checklist-buckets";
import { seats, task as newTask, type Task, TODAY, WEDDING_DAY } from "../data";
import { Bench, createPick, Fold, Head, LATE_LIST, LIST, Panel, Row, Split, TopRow } from "./kit";
import {
  daysTo,
  events,
  fresh,
  lateBy,
  monthKey,
  monthName,
  patchTask,
  setTasks,
  tasks,
  when,
  windowStart,
} from "./state";

const seatOf = (id: string) => seats.find((s) => s.hostId === id);
type Who = "all" | "none" | string;

export default function Checklist() {
  const pick = createPick();
  const [who, setWho] = createSignal<Who>("all");
  const [ticked, setTicked] = createSignal<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = createSignal<ReadonlySet<string>>(new Set());
  const fold = (key: string, force?: boolean) =>
    setOpened((now) => {
      const next = new Set(now);
      if (force || !next.has(key)) next.add(key);
      else next.delete(key);
      return next;
    });

  const holds = (t: Task, w: Who) =>
    w === "all" || (w === "none" ? t.assigneeHostIds.length === 0 : t.assigneeHostIds.includes(w));
  const isOpen = (t: Task) => t.status === "open";
  const openFor = (w: Who) => tasks().filter((t) => isOpen(t) && holds(t, w)).length;

  const groups = createMemo(() => {
    const mine = tasks().filter((t) => holds(t, who()));
    const live = mine.filter((t) => isOpen(t) || ticked().has(t.id));
    const byDue = (a: Task, b: Task) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9");
    const late: Task[] = [];
    const soon: Task[] = [];
    const undated: Task[] = [];
    const months = new Map<string, Task[]>();
    for (const t of live.toSorted(byDue)) {
      const key = t.dueAt ?? windowStart(t.timeframeBucket);
      if (!t.dueAt && daysTo(key) < 0) undated.push(t);
      else if (daysTo(key) < 0) late.push(t);
      else if (daysTo(key) <= 30) soon.push(t);
      else months.set(monthKey(key), [...(months.get(monthKey(key)) ?? []), t]);
    }
    return {
      late,
      soon,
      undated,
      months: [...months].toSorted(([a], [b]) => a.localeCompare(b)),
      done: mine.filter((t) => !isOpen(t) && !ticked().has(t.id)),
    };
  });

  const tick = (t: Task) => {
    const done = t.status !== "done";
    if (done) setTicked((now) => new Set(now).add(t.id));
    patchTask(t.id, { status: done ? "done" : "open" });
  };

  const row = (t: () => Task) => (
    <Row
      id={t().id}
      pick={pick}
      struck={t().status === "done"}
      title={t().title}
      lead={
        <span class="relative z-1 flex">
          <Checkbox
            box="native"
            aria-label={`${t().title}, done`}
            checked={t().status === "done"}
            onChange={() => tick(t())}
          />
        </span>
      }
      meta={
        <>
          <Show when={t().dueAt} fallback="No date">
            {(due) => (
              <span class={isOpen(t()) && daysTo(due()) < 0 ? "text-error" : ""}>
                {isOpen(t()) && daysTo(due()) < 0
                  ? lateBy(due())
                  : when(due()).replace(/^./, (c) => c.toUpperCase())}
              </span>
            )}
          </Show>
          <Show when={t().notes}> · {t().notes}</Show>
        </>
      }
      end={<Faces ids={t().assigneeHostIds} />}
      detail={() => <TaskDetail task={t()} onDelete={() => drop(t())} />}
    />
  );
  const drop = (t: Task) => {
    const kept = tasks();
    pick.close();
    setTasks((all) => all.filter((x) => x.id !== t.id));
    toast.success(`Deleted “${t.title}”`, {
      action: { label: "Undo", onClick: () => setTasks(kept) },
    });
  };
  const picked = () => tasks().find((t) => t.id === pick.id());
  const addForm = () => (
    <AddTask
      onAdd={(t) => {
        const mine = seatOf(who());
        setTasks((all) => [...all, mine ? { ...t, assigneeHostIds: [mine.hostId] } : t]);
        const key = t.dueAt ?? windowStart(t.timeframeBucket);
        if (daysTo(key) > 30) fold(monthKey(key), true);
        pick.open(t.id);
      }}
    />
  );
  const doneCount = () => tasks().filter((t) => !isOpen(t)).length;

  const run = createMemo(() => {
    const keys: string[] = [];
    const d = new Date(`${TODAY}T12:00:00`);
    d.setDate(1);
    while (
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` <= monthKey(WEDDING_DAY)
    ) {
      keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
      d.setMonth(d.getMonth() + 1);
    }
    const monthOf = (t: Task) => monthKey(t.dueAt ?? windowStart(t.timeframeBucket));
    return keys.map((key, i) => ({
      key,
      tasks: tasks()
        .filter((t) =>
          i === 0 ? monthOf(t) <= key && (isOpen(t) || monthOf(t) === key) : monthOf(t) === key,
        )
        .toSorted((a, b) => (a.dueAt ?? "0").localeCompare(b.dueAt ?? "0")),
      events: events().filter((e) => monthKey(e.startAt) === key),
    }));
  });
  const jump = (key: string) => {
    const target = groups().months.some(([m]) => m === key)
      ? `m-${key}`
      : groups().late.length > 0 && key === monthKey(TODAY)
        ? "m-late"
        : "m-soon";
    if (target.startsWith("m-2")) fold(key, true);
    requestAnimationFrame(() =>
      document.getElementById(target)?.scrollIntoView({ block: "center" }),
    );
  };

  const people = () => [
    { value: "all", label: "Everyone" },
    { value: "h_rosa", label: "Mine" },
    ...seats.slice(1).map((s) => ({ value: s.hostId, label: s.displayName })),
    { value: "none", label: "Nobody yet" },
  ];

  return (
    <Bench
      label="The months ahead and task details"
      side={
        <Show
          when={pick.pane() && pick.id()}
          fallback={
            <div class="hidden @3xl/panel:block">
              <Panel
                title="The run to the wedding"
                sub={`${doneCount()} of ${tasks().length} tasks done`}
              >
                <ul>
                  <For each={run()}>
                    {(m) => (
                      <li class="border-border/60 border-t first:border-t-0">
                        <button
                          type="button"
                          onClick={() => jump(m.key)}
                          class="hover:bg-surface/60 focus-visible:outline-focus -mx-2 grid w-[calc(100%+1rem)] cursor-pointer grid-cols-[5.5rem_minmax(0,1fr)_auto] items-start gap-2 rounded-sm px-2 py-3 text-left focus-visible:outline-2"
                        >
                          <span class="text-text text-ui-base leading-none">
                            {monthName(`${m.key}-01`)}
                          </span>
                          <span class="flex flex-col gap-2">
                            <span aria-hidden="true" class="flex flex-wrap gap-1">
                              <For each={m.tasks}>
                                {(t) => (
                                  <span
                                    class={[
                                      "rounded-hair size-3.5 border",
                                      t.status === "done"
                                        ? "border-gold-mark bg-gold-mark"
                                        : t.dueAt && daysTo(t.dueAt) < 0
                                          ? "border-error bg-error/25"
                                          : "border-border-strong",
                                    ]}
                                  />
                                )}
                              </For>
                            </span>
                            <For each={m.events}>
                              {(e) => (
                                <span class="text-gold-ink text-ui-sm leading-none">
                                  {e.name}, {when(e.startAt)}
                                </span>
                              )}
                            </For>
                          </span>
                          <span class="text-text-muted text-ui-sm leading-none tabular-nums">
                            {m.tasks.filter(isOpen).length} to do
                          </span>
                        </button>
                      </li>
                    )}
                  </For>
                </ul>
              </Panel>
            </div>
          }
        >
          <Show
            when={picked()}
            fallback={
              <Panel title="Add a task" onClose={pick.close}>
                {addForm()}
              </Panel>
            }
          >
            {(t) => (
              <Panel title={t().title} onClose={pick.close}>
                <TaskDetail task={t()} onDelete={() => drop(t())} />
              </Panel>
            )}
          </Show>
        </Show>
      }
    >
      <TopRow
        actions={
          <>
            <Button
              variant="quiet"
              size="form"
              type="button"
              onClick={() => toast("The starter checklist stays as it is today")}
            >
              Starter checklist
            </Button>
            <Button
              variant="primary"
              size="form"
              type="button"
              data-pick="new"
              onClick={() => pick.open("new")}
            >
              Add task
            </Button>
          </>
        }
      >
        <SegmentedTabs
          semantics="radio"
          scroll
          label="Whose tasks"
          value={who()}
          onChange={setWho}
          items={people().map((p) => ({
            ...p,
            name: `${p.label}, ${openFor(p.value)} to do`,
            after: () => <span class="font-ui-mono tabular-nums">{openFor(p.value)}</span>,
          }))}
        />
      </TopRow>
      <Show when={!pick.pane() && pick.id() === "new"}>
        <div data-open-form class={cardClass({ padding: "md" })}>
          {addForm()}
        </div>
      </Show>

      <Split
        class="@min-[80rem]/panel:grid-cols-2"
        second={
          <section>
            <Head>Later</Head>
            <div class={LIST}>
              <For each={groups().months} keyed={([key]) => key}>
                {(m) => (
                  <Fold
                    id={`m-${m()[0]}`}
                    name={monthName(`${m()[0]}-01`)}
                    preview={m()[1]
                      .map((t) => t.title)
                      .join(", ")}
                    count={m()[1].filter(isOpen).length}
                    open={opened().has(m()[0])}
                    onToggle={() => fold(m()[0])}
                  >
                    <ul>
                      <For each={m()[1]} keyed={(t) => t.id}>
                        {row}
                      </For>
                    </ul>
                  </Fold>
                )}
              </For>
              <Show when={groups().done.length > 0}>
                <Fold
                  id="m-done"
                  name="Done"
                  preview={groups()
                    .done.map((t) => t.title)
                    .join(", ")}
                  count={groups().done.length}
                  open={opened().has("done")}
                  onToggle={() => fold("done")}
                >
                  <ul>
                    <For each={groups().done} keyed={(t) => t.id}>
                      {row}
                    </For>
                  </ul>
                </Fold>
              </Show>
            </div>
          </section>
        }
      >
        <Show when={groups().late.length > 0}>
          <section id="m-late">
            <Head late end={`${groups().late.filter(isOpen).length}`}>
              Overdue
            </Head>
            <ul class={LATE_LIST}>
              <For each={groups().late} keyed={(t) => t.id}>
                {row}
              </For>
            </ul>
          </section>
        </Show>
        <section id="m-soon">
          <Head end={`${groups().soon.filter(isOpen).length}`}>Next 30 days</Head>
          <Show
            when={groups().soon.length > 0}
            fallback={
              <p class="text-text-muted text-ui-base px-1">Nothing due in the next 30 days.</p>
            }
          >
            <ul class={LIST}>
              <For each={groups().soon} keyed={(t) => t.id}>
                {row}
              </For>
            </ul>
          </Show>
        </section>
        <Show when={groups().undated.length > 0}>
          <section>
            <Head end="usually done by now">No date yet</Head>
            <ul class={LIST}>
              <For each={groups().undated} keyed={(t) => t.id}>
                {row}
              </For>
            </ul>
          </section>
        </Show>
      </Split>
    </Bench>
  );
}

function Faces(props: { ids: string[] }) {
  return (
    <Show
      when={props.ids.length > 0}
      fallback={<span class="text-text-muted text-ui-sm shrink-0">Nobody yet</span>}
    >
      <span class="flex shrink-0 gap-1">
        <For each={props.ids}>
          {(id) => (
            <span title={seatOf(id)?.displayName}>
              <PersonAvatar
                fallback="initial"
                name={seatOf(id)?.displayName ?? "?"}
                ring
                class="size-7"
              />
              <span class="sr-only">{seatOf(id)?.displayName}</span>
            </span>
          )}
        </For>
      </span>
    </Show>
  );
}

function TaskDetail(props: { task: Task; onDelete: () => void }) {
  const [runs, setRuns] = createSignal("");
  return (
    <div class="flex flex-col gap-4">
      <Field label="Task">
        {(field) => (
          <Input
            size="form"
            class="w-full"
            {...field}
            value={props.task.title}
            onChange={(e) =>
              e.currentTarget.value.trim() &&
              patchTask(props.task.id, { title: e.currentTarget.value.trim() })
            }
          />
        )}
      </Field>
      <fieldset class="flex flex-col gap-1.5">
        <legend class="text-text-muted text-ui-xs tracking-ui-wider mb-1.5 uppercase">Who</legend>
        <div class="flex flex-wrap gap-2">
          <For each={seats}>
            {(s) => {
              const on = () => props.task.assigneeHostIds.includes(s.hostId);
              return (
                <Button
                  variant="toggle"
                  size="sm"
                  type="button"
                  aria-pressed={on() ? "true" : "false"}
                  onClick={() =>
                    patchTask(props.task.id, {
                      assigneeHostIds: on()
                        ? props.task.assigneeHostIds.filter((h) => h !== s.hostId)
                        : [...props.task.assigneeHostIds, s.hostId],
                    })
                  }
                >
                  {s.displayName}
                </Button>
              );
            }}
          </For>
        </div>
      </fieldset>
      <div class="grid grid-cols-[9.75rem_minmax(0,1fr)] gap-3 *:min-w-0">
        <Field label="Due">
          {(field) => (
            <Input
              size="form"
              class="w-full"
              {...field}
              type="date"
              value={props.task.dueAt ?? ""}
              onChange={(e) => patchTask(props.task.id, { dueAt: e.currentTarget.value || null })}
            />
          )}
        </Field>
        <Field label="Run sheet">
          {(field) => (
            <Select
              size="form"
              class="w-full min-w-0"
              {...field}
              value={runs()}
              onChange={(e) => setRuns(e.currentTarget.value)}
            >
              <option value="">No</option>
              <For each={events()}>{(e) => <option value={e.id}>{e.name}</option>}</For>
            </Select>
          )}
        </Field>
      </div>
      <Field label="Notes">
        {(field) => (
          <Textarea
            size="form"
            class="w-full"
            rows={3}
            {...field}
            value={props.task.notes ?? ""}
            onChange={(e) =>
              patchTask(props.task.id, { notes: e.currentTarget.value.trim() || null })
            }
          />
        )}
      </Field>
      <Button
        variant="quietDanger"
        size="sm"
        type="button"
        class="self-start"
        onClick={() => props.onDelete()}
      >
        Delete task
      </Button>
    </div>
  );
}

function AddTask(props: { onAdd: (t: Task) => void }) {
  return (
    <form
      class="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const title = String(form.get("title")).trim();
        if (title)
          props.onAdd({
            ...newTask(fresh(), title, String(form.get("bucket")), null),
            dueAt: String(form.get("due")) || null,
          });
      }}
    >
      <Field label="Task">
        {(field) => (
          <Input size="form" class="w-full" {...field} name="title" placeholder="Book the venue" />
        )}
      </Field>
      <div class="grid grid-cols-[9.75rem_minmax(0,1fr)] gap-3 *:min-w-0">
        <Field label="Due">
          {(field) => <Input size="form" class="w-full" {...field} name="due" type="date" />}
        </Field>
        <Field label="Or roughly">
          {(field) => (
            <Select size="form" class="w-full" {...field} name="bucket" value="1m">
              <For each={TIMEFRAME_BUCKETS}>{(b) => <option value={b.key}>{b.label}</option>}</For>
            </Select>
          )}
        </Field>
      </div>
      <Button variant="primary" size="form" type="submit" class="self-start">
        Add task
      </Button>
    </form>
  );
}
