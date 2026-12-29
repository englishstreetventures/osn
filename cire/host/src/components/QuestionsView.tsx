import { MAX_LIVE_QUESTIONS_PER_EVENT, MAX_QUESTIONS_PER_EVENT } from "@cire/dietary";
import Button from "@cire/ui/button";
import ReorderControls, { StillGrip } from "@cire/ui/reorder-controls";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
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
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import {
  type Accessor,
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

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { createQuestionLists } from "../lib/question-lists";
import { HINT, TEXT_BUTTON, WORDS } from "../lib/question-look";
import { quoted } from "../lib/record-reply";
import {
  isOutOfDate,
  LIMITS,
  type NewQuestion,
  type QuestionOption,
  QuestionRefused,
  questionsApi,
  refusalWords,
  type RsvpQuestion,
} from "../lib/rsvp-questions-api";
import { createSharedSignal } from "../lib/shared-signal";
import { type Tier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import { TOUCH_TARGET } from "../lib/touch-target";
import { deleteWithUndo, isReturning, returned } from "../lib/undo-delete";
import EventStrip from "./EventStrip";
import QuestionEditor, { choiceKey, offersChoices, type Rewording } from "./QuestionEditor";
import QuestionForm, { emptyDraft, type QuestionDraft } from "./QuestionForm";
import SectionIntro from "./SectionIntro";
import UpgradeDialog from "./UpgradeDialog";
import { holdUntilReady, ViewBar } from "./ViewBar";

interface QuestionsViewProps {
  weddingId: string;
  /** The wedding's plan. Guests are asked questions from Gold up. */
  tier: Tier;
  /** An editor or an owner: may change the questions. */
  canEdit: boolean;
  /** An owner: may buy a plan. */
  canManage: boolean;
  /** The event the address names. Absent, or no event of this wedding: the
   *  first one. */
  event?: string;
  onEvent?: (eventId: string) => void;
}

interface Opening {
  id: string;
}

interface Problem {
  at: string;
  words: string;
}

const IN_LIST = "list";
const IN_FORM = "form";

const INTRO =
  "Guests see these under their reply once they say yes. Each one is optional, and guests agree before anything they answer is stored.";

const ROW = "relative rounded-sm border";
const ROW_AT_REST = "border-border bg-surface/10 p-3";
const ROW_OPEN = "border-gold/30 bg-surface/60 p-4";

const KIND_WORDS = {
  meal: "Meal choice",
  single_choice: "One choice",
  yes_no: "Yes or no",
  text: "Short answer",
} as const;

const answersWords = (count: number) => {
  if (count === 0) return "No answers yet";
  return count === 1 ? "1 answer" : `${count} answers`;
};

const metaOf = (question: RsvpQuestion) =>
  [
    KIND_WORDS[question.kind],
    question.scope === "person" ? "each guest" : "the household, once",
    answersWords(question.answerCount),
  ].join(" · ");

const offered = (question: RsvpQuestion) => question.options.filter(({ retired }) => !retired);

const questionKey = (id: string) => `question:${id}`;

const SAMPLE: readonly RsvpQuestion[] = ["What would you like for dinner?", "A song for us?"].map(
  (prompt, sortOrder) => ({
    id: `sample_${sortOrder}`,
    eventId: "sample",
    kind: "text",
    scope: "person",
    prompt,
    sortOrder,
    rev: 0,
    retired: false,
    answerCount: 12,
    retiredSelections: 0,
    options: [],
  }),
);

const [hidden, setHidden] = createSharedSignal<ReadonlySet<string>>(new Set());
const isHidden = (id: string) => hidden().has(id);
const hide = (id: string) => setHidden((was) => new Set(was).add(id));
const unhide = (id: string) =>
  setHidden((was) => {
    const next = new Set(was);
    next.delete(id);
    return next;
  });

/**
 * The couple's questions for the RSVP form, one event at a time: what guests
 * are asked, in order, and below it what they no longer are. Words an answer
 * was given to are fixed, so the page offers to retire such a question instead
 * of changing or deleting it.
 */
export default function QuestionsView(props: QuestionsViewProps) {
  const { authFetch } = useAuth();
  const weddingId = untrack(() => props.weddingId);
  const api = questionsApi(authFetch, weddingId);
  const lists = createQuestionLists(api);
  const ready = holdUntilReady();

  const events = eventsAccessor(weddingId);
  const [eventsFailed, setEventsFailed] = createSignal(false);
  const [unread, setUnread] = createSharedSignal<ReadonlyMap<string, string>>(new Map());
  const [problem, setProblem] = createSignal<Problem | null>(null);
  const [editing, setEditing] = createSignal<Opening | null>(null);
  const [draft, setDraft] = createSignal<QuestionDraft | null>(null);
  const [adding, setAdding] = createSignal(false);
  const [upgrading, setUpgrading] = createSignal(false);

  const [chosen, setChosen] = createSignal(untrack(() => props.event));
  createEffect(
    () => props.event,
    (event) => {
      setChosen(event);
    },
  );

  const event = createMemo(() => {
    const all = events() ?? [];
    return all.find(({ id }) => id === chosen()) ?? all[0];
  });
  const eventId = createMemo(() => event()?.id);
  const eventName = () => event()?.name ?? "";

  const rows = () => lists.of(eventId() ?? "");
  const live = createMemo(() => (rows() ?? []).filter(({ retired }) => !retired));
  const asked = createMemo(() => live().filter(({ id }) => !isHidden(id)));
  const retired = createMemo(() =>
    (rows() ?? []).filter((question) => question.retired && !isHidden(question.id)),
  );
  const hasMeal = () => live().some(({ kind }) => kind === "meal");
  const onPlan = () => tierAtLeast(props.tier, "gold");
  const writable = () => props.canEdit && onPlan();

  const loading = () =>
    !eventsFailed() && (events() === null || (eventId() !== undefined && !rows() && !failure()));
  const failure = () => unread().get(eventId() ?? "");

  const full = () => {
    if (live().length >= MAX_LIVE_QUESTIONS_PER_EVENT) return LIMITS.question_limit;
    return (rows() ?? []).length >= MAX_QUESTIONS_PER_EVENT ? LIMITS.question_history_limit : null;
  };

  async function read(id: string): Promise<void> {
    try {
      await lists.read(id);
      setUnread((was) => {
        if (!was.has(id)) return was;
        const next = new Map(was);
        next.delete(id);
        return next;
      });
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      const named = err instanceof QuestionRefused && err.code === "event_not_found";
      setUnread((was) =>
        new Map(was).set(
          id,
          named ? refusalWords(err) : "Could not load this event's questions. Is the API running?",
        ),
      );
    } finally {
      if (events() !== null || eventsFailed()) ready();
    }
  }

  let left = false;
  onCleanup(() => {
    left = true;
  });

  let early = untrack(() => (events() === null ? props.event : undefined));
  onSettled(() => {
    if (early !== undefined) void read(early);
    void (async () => {
      try {
        await ensureEventsLoaded(weddingId, async () => {
          const res = await authFetch(apiUrl(weddingPath(weddingId, "/events")));
          if (res.status === 401) {
            redirectToLogin();
            throw new Error("unauthenticated");
          }
          if (!res.ok) throw new Error("Failed to load");
          return (await res.json()) as EventRow[];
        });
        flush();
        if (!eventId() || rows() || failure()) ready();
      } catch (err) {
        ready();
        if (isAuthExpired(err)) return redirectToLogin();
        setEventsFailed(true);
      }
    })();
  });

  createEffect(eventId, (id) => {
    if (id === undefined) return;
    const underWay = early;
    early = undefined;
    if (id !== underWay) void read(id);
  });

  const selectEvent = (id: string) => {
    setChosen(id);
    setEditing(null);
    setProblem(null);
    props.onEvent?.(id);
  };

  let root: HTMLDivElement | undefined;
  const focusOn = (...selectors: readonly string[]) => {
    flush();
    for (const selector of selectors) {
      const found = root?.querySelector<HTMLElement>(selector);
      if (found) return found.focus();
    }
  };
  const rowOf = (id: string) => `[data-question="${CSS.escape(id)}"]`;
  const focusFree = (closing: string) => {
    const held = document.activeElement;
    return held === null || held === document.body || held.closest(closing) !== null;
  };

  function report(forEvent: string, at: string, words: string) {
    if (!left && eventId() === forEvent) return setProblem({ at, words });
    const name = events()?.find(({ id }) => id === forEvent)?.name;
    toast.error(name === undefined ? words : `${name}: ${words}`);
  }

  async function attempt(
    forEvent: string,
    at: string,
    task: () => Promise<void>,
  ): Promise<boolean> {
    setProblem(null);
    let done = false;
    try {
      await task();
      done = true;
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return false;
      }
      haptic("reject");
      const error = err instanceof Error ? err : new Error("refused");
      const gone = error instanceof QuestionRefused && error.code === "question_not_found";
      if (gone && editing()?.id === at) setEditing(null);
      report(forEvent, gone ? IN_LIST : at, refusalWords(error));
      if (isOutOfDate(error) || at === IN_LIST) void read(forEvent);
    }
    for (const owed of lists.takeOwed()) void read(owed);
    return done;
  }

  const change = (question: RsvpQuestion, send: () => Promise<RsvpQuestion>) =>
    attempt(question.eventId, question.id, async () => {
      lists.put(await lists.write(question.id, send));
    });

  async function add(question: NewQuestion) {
    setAdding(true);
    const added = await attempt(question.eventId, IN_FORM, async () => {
      const made = await lists.write(IN_FORM, () => api.add(question));
      lists.put(made);
    });
    setAdding(false);
    if (!added) return;
    haptic("commit");
    toast.success("Question added");
    const free = editing() === null && focusFree("[data-question-form]");
    setDraft(null);
    if (!free) return;
    focusOn("[data-add-question]", `${rowOf(asked().at(-1)?.id ?? "")} button`);
  }

  async function save(question: RsvpQuestion, next: Rewording): Promise<boolean> {
    const { prompt, labels, added } = next;
    const sends = [
      ...(prompt === undefined ? [] : [() => api.reword(question.id, prompt)]),
      ...labels.map(
        ({ optionId, label }) =>
          () =>
            api.rewordOption(question.id, optionId, label),
      ),
      ...(added === undefined ? [] : [() => api.addOption(question.id, added)]),
    ];
    for (const send of sends) {
      // oxlint-disable-next-line no-await-in-loop -- each change waits for the last, so a refusal stops the rest
      if (!(await change(question, send))) return false;
    }
    haptic("commit");
    toast.success("Question saved");
    return true;
  }

  const closeEditor = (opening: Opening) => {
    if (editing() !== opening) return;
    const { id } = opening;
    const free = focusFree("[data-question-editor]");
    setEditing(null);
    if (!free) return;
    focusOn(`${rowOf(id)} [data-edit]`, `${rowOf(id)} button`, "[data-add-question]");
  };

  async function setRetired(question: RsvpQuestion, to: boolean) {
    if (!(await change(question, () => api.setRetired(question.id, to)))) return;
    haptic("commit");
    toast.success(`${to ? "Retired" : "Restored"} ${quoted(question.prompt)}`);
    flush();
    if (document.activeElement === document.body) {
      focusOn(`${rowOf(question.id)} [data-retire]`, rowOf(question.id));
    }
  }

  const deleteQuestion = (question: RsvpQuestion, click: MouseEvent) => {
    const words = quoted(question.prompt);
    deleteWithUndo(
      {
        key: questionKey(question.id),
        message: `Deleted ${words}`,
        undoName: `Undo deleting ${words}`,
        restored: `Restored ${words}`,
        hide: () => hide(question.id),
        restore: () => unhide(question.id),
        commit: async ({ keepalive }) => {
          const deleted = await attempt(question.eventId, question.id, async () => {
            await lists.write(question.id, () => api.remove(question.id, keepalive));
            lists.drop(question);
          });
          if (!deleted) unhide(question.id);
        },
      },
      click,
    );
  };

  const deleteChoice = (question: RsvpQuestion, option: QuestionOption, click: MouseEvent) => {
    const words = quoted(option.label);
    deleteWithUndo(
      {
        key: choiceKey(option.id),
        message: `Deleted ${words}`,
        undoName: `Undo deleting ${words}`,
        restored: `Restored ${words}`,
        hide: () => hide(option.id),
        restore: () => unhide(option.id),
        commit: async ({ keepalive }) => {
          const deleted = await change(question, () =>
            api.removeOption(question.id, option.id, keepalive),
          );
          if (!deleted) unhide(option.id);
        },
      },
      click,
    );
  };

  const orderWaits = new Set<string>();
  function move(from: number, to: number) {
    const id = eventId();
    const list = asked();
    if (id === undefined || from === to || to < 0 || to >= list.length) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    const inOrder = next.values();
    const placed = new Set(next.map((question) => question.id));
    lists.set(
      id,
      (rows() ?? []).map((question) =>
        placed.has(question.id) ? inOrder.next().value! : question,
      ),
    );
    if (orderWaits.has(id)) return;
    orderWaits.add(id);
    void attempt(id, IN_LIST, async () => {
      await lists.write(`order:${id}`, () => {
        orderWaits.delete(id);
        return api.reorder(
          id,
          (lists.of(id) ?? []).map((question) => question.id),
        );
      });
    }).then((saved) => saved || reorder.clearAnnouncement());
  }

  const ids = createMemo(() => asked().map(({ id }) => id));
  const count = createMemo(() => asked().length);
  const reorder = createSortableList({
    ids,
    labelFor: (id) => untrack(() => asked().find((question) => question.id === id)?.prompt) ?? "",
    noun: "question",
    onMove: move,
    onPhase: (phase) => haptic(phase),
  });

  const idPrefix = `questions-${createUniqueId()}`;
  const panelId = `${idPrefix}-panel`;
  const tabId = (id: string) => `${idPrefix}-tab-${id}`;
  const eventItems = createMemo(() =>
    (events() ?? []).map(({ id, name }) => ({ value: id, label: name })),
  );

  const openForm = () => {
    setProblem(null);
    setEditing(null);
    setDraft(emptyDraft(hasMeal()));
    focusOn("[data-question-form] input:checked");
  };
  const closeForm = () => {
    setDraft(null);
    setProblem(null);
    focusOn("[data-add-question]");
  };

  const said = (at: string) => {
    const now = problem();
    return now?.at === at ? now.words : null;
  };
  const errorLine = (at: string) => (
    <Show when={said(at)}>
      {(words) => (
        <Notice size="inline" tone="danger" alert>
          {words()}
        </Notice>
      )}
    </Show>
  );

  const details = (question: Accessor<RsvpQuestion>) => (
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <p dir="auto" class={WORDS}>
        {question().prompt}
      </p>
      <p class={HINT}>{metaOf(question())}</p>
      <Show when={offersChoices(question())}>
        <Show
          when={offered(question()).length > 0}
          fallback={
            <Show when={!question().retired}>
              <p class={HINT}>Guests aren&apos;t asked this until it offers a choice.</p>
            </Show>
          }
        >
          <ul
            aria-label="Choices"
            class="font-body text-text text-ui-sm leading-ui-normal flex flex-wrap gap-x-4 gap-y-0.5"
          >
            <For each={offered(question())} keyed={({ id }) => id}>
              {(option) => (
                <li dir="auto" class="min-w-0 wrap-anywhere">
                  {option().label}
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  );

  const deleteButton = (question: Accessor<RsvpQuestion>) => (
    <Show when={question().answerCount === 0}>
      <Button
        variant="bareDanger"
        size="sm"
        type="button"
        class={TEXT_BUTTON}
        data-undo-key={questionKey(question().id)}
        aria-label={`Delete “${question().prompt}”`}
        onClick={(e) => deleteQuestion(question(), e)}
      >
        Delete
      </Button>
    </Show>
  );

  const retireButton = (question: Accessor<RsvpQuestion>) => (
    <Button
      variant="subtle"
      size="sm"
      type="button"
      class={TEXT_BUTTON}
      data-retire
      aria-label={`${question().retired ? "Restore" : "Retire"} “${question().prompt}”`}
      onClick={() => void setRetired(question(), !question().retired)}
    >
      {question().retired ? "Restore" : "Retire"}
    </Button>
  );

  const body =
    "flex min-w-0 flex-1 flex-col gap-3 @xl/questions:flex-row @xl/questions:items-start @xl/questions:gap-6";
  const actions =
    "flex shrink-0 items-center gap-4 empty:hidden max-[20rem]:max-w-full max-[20rem]:flex-wrap";
  const returning = (id: string) => ({ "row-return": isReturning(questionKey(id)) });
  const settleReturn = (id: string) => (e: AnimationEvent) => {
    if (e.target === e.currentTarget) returned(questionKey(id));
  };

  const closedRow = (question: Accessor<RsvpQuestion>, grip: () => JSX.Element) => {
    const id = untrack(() => question().id);
    return (
      <div class="flex items-start gap-3">
        <Show when={writable()}>{grip()}</Show>
        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <div class={body}>
            {details(question)}
            <Show when={writable()}>
              <div class={actions}>
                <Show when={question().answerCount === 0 || offersChoices(question())}>
                  <Button
                    variant="subtle"
                    size="sm"
                    type="button"
                    class={TEXT_BUTTON}
                    data-edit
                    aria-label={`Edit “${question().prompt}”`}
                    onClick={() => {
                      setProblem(null);
                      setEditing({ id });
                      focusOn(`${rowOf(id)} input`, `${rowOf(id)} [data-editor-close]`);
                    }}
                  >
                    Edit
                  </Button>
                </Show>
                {retireButton(question)}
                {deleteButton(question)}
              </div>
            </Show>
          </div>
          {errorLine(id)}
        </div>
      </div>
    );
  };

  const askedRow = (question: Accessor<RsvpQuestion>, i: Accessor<number>) => {
    const id = untrack(() => question().id);
    const sortable = createSortable(id);
    const [dndState] = useDragDropContext()!;
    const item = reorder.item(id, i, count);
    const open = () => {
      const opening = editing();
      return writable() && opening?.id === id ? opening : null;
    };
    return (
      <li
        ref={sortable.ref}
        data-question={id}
        tabindex="-1"
        style={maybeTransformStyle(sortable.transform())}
        onAnimationEnd={settleReturn(id)}
        class={[
          ROW,
          open() ? ROW_OPEN : ROW_AT_REST,
          returning(id),
          {
            "border-gold/60 bg-surface/80 z-10 shadow-(--elev-2)": sortable.isActiveDraggable(),
            "transition-transform duration-(--dur-base) ease-(--ease-in-out)":
              dndState.dragging() && !sortable.isActiveDraggable(),
          },
        ]}
      >
        <Show
          when={open()}
          keyed
          fallback={closedRow(question, () => (
            <ReorderControls sortable={sortable} item={item} />
          ))}
        >
          {(opening) => (
            <QuestionEditor
              question={question()}
              isHidden={isHidden}
              error={said(id)}
              onSave={(next) => save(question(), next)}
              onAddChoice={(label) => change(question(), () => api.addOption(id, label))}
              onRetireChoice={(option, to) =>
                void change(question(), () => api.setOptionRetired(id, option.id, to))
              }
              onDeleteChoice={(option, click) => deleteChoice(question(), option, click)}
              onClose={() => closeEditor(opening)}
            />
          )}
        </Show>
      </li>
    );
  };

  const askedList = () => (
    <DragDropProvider {...reorder.dragHandlers} collisionDetector={closestCenter}>
      <DragDropSensors />
      <ul class="flex flex-col gap-2" aria-label={`Questions for ${eventName()}`}>
        <SortableProvider ids={ids()}>
          <For each={asked()} keyed={({ id }) => id}>
            {askedRow}
          </For>
        </SortableProvider>
      </ul>
    </DragDropProvider>
  );

  const retiredRow = (question: Accessor<RsvpQuestion>) => {
    const id = untrack(() => question().id);
    return (
      <li
        data-question={id}
        tabindex="-1"
        onAnimationEnd={settleReturn(id)}
        class={[ROW, ROW_AT_REST, "flex flex-col gap-2", returning(id)]}
      >
        <div class={body}>
          {details(question)}
          <Show when={writable()}>
            <div class={actions}>
              <Show
                when={
                  full() !== LIMITS.question_limit && !(question().kind === "meal" && hasMeal())
                }
              >
                {retireButton(question)}
              </Show>
              {deleteButton(question)}
            </div>
          </Show>
        </div>
        {errorLine(id)}
      </li>
    );
  };

  const retiredList = () => (
    <section class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <h3 class="font-display text-text text-ui-md leading-ui-tight font-light">
          No longer asked
        </h3>
        <p class={[HINT, "max-w-prose"]}>
          Anyone who answered still sees their answer, and can clear it while RSVPs are open.
        </p>
        <Show
          when={
            writable() &&
            full() === null &&
            hasMeal() &&
            retired().some(({ kind }) => kind === "meal")
          }
        >
          <p class={[HINT, "max-w-prose"]}>
            An event asks for one meal choice. To bring an old one back, retire the one guests are
            asked now.
          </p>
        </Show>
      </div>
      <ul class="flex flex-col gap-2" aria-label={`Retired questions for ${eventName()}`}>
        <For each={retired()} keyed={({ id }) => id}>
          {(question) => retiredRow(question)}
        </For>
      </ul>
    </section>
  );

  const planOffer = () => (
    <Notice
      tone="info"
      action={
        props.canManage ? (
          <Button variant="primary" size="sm" type="button" onClick={() => setUpgrading(true)}>
            Upgrade to {TIER_LABEL.gold}
          </Button>
        ) : undefined
      }
    >
      Asking guests questions comes with {TIER_LABEL.gold}.
      {(rows() ?? []).length > 0 ? " Guests aren't asked these until then." : ""}
      {props.canManage ? "" : " An owner can upgrade this wedding."}
    </Notice>
  );

  const addButton = (variant: "dashed" | "outline") => (
    <Button
      variant={variant}
      size="sm"
      type="button"
      class={`self-start ${TOUCH_TARGET}`}
      data-add-question
      onClick={openForm}
    >
      Add a question
    </Button>
  );

  const adder = () => (
    <Show
      when={draft()}
      fallback={
        <Show when={full() === null} fallback={<p class={HINT}>{full()}</p>}>
          {addButton("dashed")}
        </Show>
      }
    >
      {(now) => (
        <QuestionForm
          eventId={eventId() ?? ""}
          eventName={eventName()}
          draft={now()}
          onDraft={setDraft}
          hasMeal={hasMeal()}
          saving={adding()}
          error={said(IN_FORM)}
          onAdd={(question) => void add(question)}
          onCancel={closeForm}
        />
      )}
    </Show>
  );

  return (
    <div ref={(el) => (root = el)} class="@container/questions flex flex-col gap-6">
      <SectionIntro title="Questions" hideTitle description={INTRO} />

      <ViewBar slot="end">
        <Show
          when={events() !== null}
          fallback={
            <Show when={!eventsFailed()}>
              <span
                data-bar-divider
                aria-hidden="true"
                class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
              />
              <Skeleton standsFor="pill" class="mr-auto h-(--strip-h) w-56 max-w-full min-w-0" />
            </Show>
          }
        >
          <Show when={eventId() !== undefined}>
            <EventStrip
              items={eventItems()}
              value={eventId() ?? ""}
              onChange={selectEvent}
              tabId={tabId}
              panelId={panelId}
            />
          </Show>
        </Show>
      </ViewBar>

      <Show when={props.canEdit && !onPlan() && !eventsFailed()}>{planOffer()}</Show>

      <Show when={eventsFailed()}>
        <Notice tone="danger">Could not load events. Is the API running?</Notice>
      </Show>

      <Show when={events()?.length === 0}>
        <EmptyState
          title="No events yet"
          description="Add your events, then ask the guests of each one what you need to know."
        />
      </Show>

      <div class="flex flex-col gap-6 empty:hidden" aria-busy={loading() ? "true" : undefined}>
        <Show when={loading()}>
          <SkeletonOutline>
            <ul class="flex flex-col gap-2">
              <For each={SAMPLE}>
                {(question) => (
                  <li class={[ROW, ROW_AT_REST]}>
                    {closedRow(
                      () => question,
                      () => (
                        <StillGrip />
                      ),
                    )}
                  </li>
                )}
              </For>
            </ul>
          </SkeletonOutline>
        </Show>

        <Show when={eventId() !== undefined && !loading()}>
          <div
            role="tabpanel"
            id={panelId}
            aria-labelledby={tabId(eventId() ?? "")}
            class="flex flex-col gap-6"
          >
            <Show when={failure()}>
              {(words) => (
                <Notice
                  tone="danger"
                  alert
                  action={
                    <NoticeAction onClick={() => void read(eventId() ?? "")}>
                      Try again
                    </NoticeAction>
                  }
                >
                  {words()}
                </Notice>
              )}
            </Show>
            {errorLine(IN_LIST)}

            <Show when={rows()}>
              <div class="flex flex-col gap-3">
                <Show when={asked().length > 0}>{askedList()}</Show>
                <Show when={asked().length === 0 && draft() === null}>
                  <EmptyState
                    title="No questions yet"
                    description={
                      writable()
                        ? "Ask what each guest would like to eat, who needs the bus, or for a song."
                        : "The wedding's owners and editors add questions here."
                    }
                    action={writable() && full() === null ? addButton("outline") : undefined}
                  />
                </Show>
                <Show when={writable() && asked().some(({ answerCount }) => answerCount > 0)}>
                  <p class={[HINT, "max-w-prose"]}>
                    A question someone has answered keeps its words and can&apos;t be deleted.
                    Retire it to stop asking it.
                  </p>
                </Show>
                <Show
                  when={writable() && (asked().length > 0 || draft() !== null || full() !== null)}
                >
                  {adder()}
                </Show>
              </div>
              <Show when={retired().length > 0}>{retiredList()}</Show>
            </Show>
          </div>
        </Show>
      </div>

      <Show when={writable()}>
        <p {...reorder.hintProps()}>{reorder.hintText}</p>
        <p {...reorder.liveRegionProps()}>{reorder.announcement()}</p>
      </Show>

      <Show when={upgrading()}>
        <UpgradeDialog
          open
          weddingId={weddingId}
          tier="gold"
          module="guests"
          title={TIER_LABEL.gold}
          blurb={`Questions for your guests on the RSVP form, and everything else ${TIER_LABEL.gold} includes.`}
          onClose={() => setUpgrading(false)}
        />
      </Show>
    </div>
  );
}
