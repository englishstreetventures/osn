import Button from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import Disclosure from "@cire/ui/disclosure";
import Skeleton from "@cire/ui/skeleton";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { useAuth } from "@shared/rp-auth/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { toast } from "@shared/toast";
import { EmptyState } from "@shared/ui/ui/empty-state";
import { Field } from "@shared/ui/ui/field";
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

import {
  type AnswerChoice,
  type AnsweredQuestion,
  type AnswerPerson,
  type AnswerSections,
  answerSections,
  personMatcher,
  type MealAnswers,
} from "../lib/answer-sections";
import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { claimFocus, type FocusClaim } from "../lib/focus-claim";
import { HINT as HINT_LINE, TEXT_BUTTON, WORDS } from "../lib/question-look";
import {
  goneWords,
  lostWords,
  NOT_ALLOWED,
  type RemovalKind,
  unheardWords,
} from "../lib/record-reply";
import { createReplyEditor, type Landed, type ReplyEditor } from "../lib/reply-editor";
import { ANSWER_FILE_ROWS, readAnswers } from "../lib/rsvp-answers-api";
import {
  QuestionRefused,
  questionsApi,
  refusalWords,
  type RsvpQuestion,
} from "../lib/rsvp-questions-api";
import { applySavedReply } from "../lib/rsvp-save";
import {
  peekCachedRsvps,
  refuseRsvps,
  rereadReplies,
  rsvpsAccessor,
  setCachedRsvpEvents,
} from "../lib/rsvps-store";
import { chromeFoot, scrollToResults } from "../lib/scroll-to-results";
import { createSharedSignal } from "../lib/shared-signal";
import { type Tier, TIER_LABEL, tierAtLeast } from "../lib/tiers";
import { haptic } from "../lib/touch-feedback";
import { RETURN_FRESH_MS } from "../lib/wedding-cache";
import AnswerReply from "./AnswerReply";
import AnswersDownloads from "./AnswersDownloads";
import EventStrip from "./EventStrip";
import { FilterSearch, FilterSelect } from "./FilterField";
import SectionIntro from "./SectionIntro";
import UpgradeDialog from "./UpgradeDialog";
import { createCompact, holdUntilReady, ViewBar } from "./ViewBar";

interface AnswersViewProps {
  weddingId: string;
  weddingSlug?: string;
  /** The wedding's plan. Guests are asked questions from Gold up. */
  tier: Tier;
  /** An editor or an owner: may record a guest's reply. */
  canEdit: boolean;
  /** An owner: may download the answers. */
  canManage: boolean;
  /** The event the address names. Absent, or no event of this wedding: the
   *  first one. */
  event?: string;
  onEvent?: (eventId: string) => void;
  /** Go to the Questions page. */
  onQuestions: () => void;
}

type ListId = "again" | "none";

interface Editing {
  editor: ReplyEditor;
  person: AnswerPerson;
  list: ListId;
  at: number;
}

interface Failure {
  words: string;
  retry: boolean;
}

interface Held {
  sections: AnswerSections | null;
  complete: boolean;
  readAt: number;
  failure: Failure | null;
}

const NARROW_REM = 36;
const FIRST_SHOWN = 60;

const SEARCH_SETTLES_MS = 150;
const ANNOUNCE_AFTER_MS = 450;

const HINT = `${HINT_LINE} max-w-prose`;
const INTRO = "What guests who are coming told you, event by event.";
const ACCESS_LOST =
  "You can no longer see these answers. Reload the page to see your current access.";
const NOT_LOADED = "Could not load this event's answers. Is the API running?";
const CHANGING = "Answers are changing as you read. Refresh for the latest.";
const NOBODY = "No answers yet from anyone who is coming.";

const HEADING = "font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere";
const SUBHEADING = "font-body text-text text-ui-sm font-medium";
const COUNT = "text-text-muted text-ui-sm tabular-nums";
const LINE = "border-border border-b last:border-b-0";
const CLEAR_OF_STACK =
  "[&_:is(button,input,select,textarea,a,summary,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";

const people = (count: number) => (count === 1 ? "1 person" : `${count} people`);

const SAMPLE_PERSON: AnswerPerson = {
  key: "sample",
  guestId: "sample",
  firstName: "Ada",
  lastName: "Sampleton",
  familyName: "Sampleton",
  name: "Ada Sampleton",
  aside: null,
};
const SAMPLE_QUESTION: RsvpQuestion = {
  id: "sample",
  eventId: "sample",
  kind: "meal",
  scope: "person",
  prompt: "What would you like for dinner?",
  sortOrder: 0,
  rev: 0,
  retired: false,
  answerCount: 0,
  retiredSelections: 0,
  options: [],
};
const SAMPLE: AnswerSections = {
  meal: {
    question: SAMPLE_QUESTION,
    attending: 48,
    dishes: ["Slow-roast lamb", "Pumpkin pie"].map((label) => ({
      key: label,
      label,
      count: 20,
      removed: false,
      people: [SAMPLE_PERSON],
    })),
    chooseAgain: [],
    noChoice: [SAMPLE_PERSON],
  },
  asked: [],
  retired: [],
  agrees: true,
};

function Names<T extends AnswerPerson>(props: {
  label: string;
  people: readonly T[];
  kept?: string;
  line: (person: Accessor<T>) => JSX.Element;
  list?: ListId;
}) {
  const [all, setAll] = createSignal(false);
  const shown = createMemo(() =>
    all() ? props.people : props.people.filter((p, i) => i < FIRST_SHOWN || p.key === props.kept),
  );
  let rows: HTMLUListElement | undefined;
  function showAll() {
    setAll(true);
    flush();
    const next = rows?.querySelectorAll<HTMLElement>(":scope > li")[FIRST_SHOWN];
    if (!next) return;
    next.tabIndex = -1;
    next.focus({ preventScroll: true });
  }
  return (
    <>
      <ul
        ref={(el) => (rows = el)}
        aria-label={props.label}
        data-answer-list={props.list}
        class="flex flex-col"
      >
        <For each={shown()} keyed={({ key }) => key}>
          {(person) => (
            <li class={`${LINE} ${props.list ? "py-2.5" : "py-2"}`}>{props.line(person)}</li>
          )}
        </For>
      </ul>
      <Show when={shown().length < props.people.length}>
        <Button
          variant="subtle"
          size="sm"
          type="button"
          class={`self-start ${TEXT_BUTTON}`}
          aria-label={`Show all ${props.people.length}: ${props.label}`}
          onClick={showAll}
        >
          Show all {props.people.length}
        </Button>
      </Show>
    </>
  );
}

function PersonName(props: { person: AnswerPerson; chose?: string }) {
  const meta = () =>
    [props.person.aside, props.chose && `Chose ${props.chose}, no longer offered`]
      .filter(Boolean)
      .join(" · ");
  return (
    <span class="font-body flex min-w-0 flex-col">
      <span dir="auto" class="text-text text-ui-sm leading-ui-normal block truncate">
        {props.person.name}
      </span>
      <Show when={meta()}>
        {(words) => (
          <span dir="auto" class="text-text-muted text-ui-xs block truncate">
            {words()}
          </span>
        )}
      </Show>
    </span>
  );
}

/**
 * What the guests coming to one event answered: the meal first, with the count
 * a caterer needs and who has still to choose, then each question in the
 * couple's order. An editor can open the reply of anyone the meal is waiting
 * on, in place, and an owner can download the answers.
 */
export default function AnswersView(props: AnswersViewProps) {
  const { authFetch } = useAuth();
  const weddingId = untrack(() => props.weddingId);
  const api = questionsApi(authFetch, weddingId);
  const ready = holdUntilReady();
  const layout = createCompact(
    () => NARROW_REM,
    () => false,
  );
  const compact = layout.compact;

  const events = eventsAccessor(weddingId);
  const replies = rsvpsAccessor(weddingId);
  const [eventsFailed, setEventsFailed] = createSignal(false);
  const [held, setHeld] = createSharedSignal<ReadonlyMap<string, Held>>(new Map());
  const [query, setQuery] = createSignal("");
  const [only, setOnly] = createSignal("");
  const [edit, setEdit] = createSharedSignal<Editing | null>(null);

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

  const heldNow = () => held().get(eventId() ?? "");
  const sections = () => heldNow()?.sections ?? null;
  const [lost, setLost] = createSignal(false);
  const failure = () =>
    lost() ? { words: ACCESS_LOST, retry: false } : (heldNow()?.failure ?? null);
  const loading = () =>
    !eventsFailed() &&
    !lost() &&
    (events() === null || (eventId() !== undefined && heldNow() === undefined));

  const onPlan = () => tierAtLeast(props.tier, "gold");
  const mayEdit = () => props.canEdit && onPlan() && (sections()?.meal?.dishes.length ?? 0) > 0;

  let left = false;
  onCleanup(() => {
    left = true;
    untrack(edit)?.editor.close();
  });

  const turns = new Map<string, number>();
  let era = 0;

  function loseAccess() {
    era += 1;
    setLost(true);
    setHeld(new Map());
    closeForm();
    refuseRsvps(weddingId);
  }

  async function readBoth(id: string) {
    const [questions, view] = await Promise.all([
      api.list(id),
      readAnswers(authFetch, weddingId, id),
    ]);
    return { sections: answerSections(questions, view), complete: view.complete };
  }

  function failed(id: string, err: unknown) {
    const refused = err instanceof QuestionRefused ? err : null;
    const deleted = refused?.code === "event_not_found";
    if (refused !== null && !deleted && (refused.status === 403 || refused.status === 404)) {
      loseAccess();
      return;
    }
    setHeld((was) =>
      new Map(was).set(id, {
        sections: deleted ? null : (was.get(id)?.sections ?? null),
        complete: was.get(id)?.complete ?? true,
        readAt: was.get(id)?.readAt ?? 0,
        failure: deleted
          ? { words: refusalWords(refused), retry: false }
          : { words: NOT_LOADED, retry: true },
      }),
    );
  }

  async function read(id: string): Promise<void> {
    const turn = (turns.get(id) ?? 0) + 1;
    turns.set(id, turn);
    const began = era;
    const overtaken = () => left || began !== era || turns.get(id) !== turn;
    try {
      let got = await readBoth(id);
      if (!overtaken() && !got.sections.agrees) got = await readBoth(id);
      if (overtaken()) return;
      setLost(false);
      setHeld((was) =>
        new Map(was).set(id, { ...got, readAt: epochMilliseconds(), failure: null }),
      );
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      if (overtaken() || (err instanceof QuestionRefused && err.status === 401)) return;
      failed(id, err);
    } finally {
      if (events() !== null || eventsFailed()) ready();
    }
  }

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
        if (!eventId() || heldNow()) ready();
      } catch (err) {
        ready();
        if (isAuthExpired(err)) return redirectToLogin();
        setEventsFailed(true);
      }
    })();

    const onVisible = () => {
      const id = eventId();
      if (document.visibilityState !== "visible" || id === undefined) return;
      const last = held().get(id);
      if (last?.sections && epochMilliseconds() - last.readAt >= RETURN_FRESH_MS) void read(id);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  });

  const isFresh = (id: string) => {
    const last = untrack(held).get(id);
    return (
      last !== undefined &&
      last.failure === null &&
      last.sections?.agrees === true &&
      epochMilliseconds() - last.readAt < RETURN_FRESH_MS
    );
  };
  createEffect(eventId, (id) => {
    if (id === undefined) return;
    const underWay = early;
    early = undefined;
    if (id !== underWay && !isFresh(id)) void read(id);
  });

  createEffect(
    () => replies() === null,
    (gone, was) => {
      const id = untrack(eventId);
      if (gone && was === false && !untrack(lost) && id !== undefined) void read(id);
    },
  );
  createEffect(
    () => props.canEdit,
    (may) => {
      const open = untrack(edit);
      if (may || !open) return;
      const { form, saving } = untrack(open.editor.view);
      if (!saving) toast.error(lostWords(form, NOT_ALLOWED));
      closeForm();
      if (document.activeElement === document.body) {
        root?.querySelector<HTMLElement>("[data-meal-heading]")?.focus();
      }
    },
    { defer: true },
  );

  const selectEvent = (id: string) => {
    setChosen(id);
    setOnly("");
    props.onEvent?.(id);
  };

  let root: HTMLDivElement | undefined;
  let results: HTMLDivElement | undefined;

  const isEditing = (person: AnswerPerson) => {
    const open = edit();
    return open?.editor.opened.eventId === eventId() && open?.person.key === person.key;
  };

  function closeForm() {
    untrack(edit)?.editor.close();
    setEdit(null);
  }

  const listOf = (list: ListId): readonly AnswerPerson[] => {
    const meal = sections()?.meal;
    return (list === "again" ? meal?.chooseAgain : meal?.noChoice) ?? [];
  };

  function openReply(list: ListId, person: AnswerPerson) {
    const at = event();
    if (!at || person.guestId === null || isEditing(person)) return;
    closeForm();
    const editor: ReplyEditor = createReplyEditor({
      weddingId,
      authFetch,
      opened: {
        eventId: at.id,
        eventName: at.name,
        guestId: person.guestId,
        firstName: person.firstName,
        lastName: person.lastName,
        familyName: person.familyName,
        plusOne: false,
        reply: null,
      },
      onSignedOut: redirectToLogin,
      onGone: () => {
        const words = goneWords(at.name);
        const open = edit()?.editor === editor;
        toast.error(open ? words : lostWords(editor.view().form, words));
        void closeAndReturn(editor, claimFocus(), () => read(at.id));
      },
      onRefused: () => void read(at.id),
      onRenamed: () => void read(at.id),
      onLost: (why) => toast.error(lostWords(editor.view().form, why)),
      onUnheard: () => toast.error(unheardWords(editor.view().form)),
    });
    setEdit({ editor, person, list, at: listOf(list).findIndex(({ key }) => key === person.key) });
  }

  async function closeAndReturn(
    editor: ReplyEditor,
    claim: FocusClaim,
    settle?: () => Promise<void>,
  ) {
    const open = edit();
    if (open?.editor !== editor) {
      claim.end();
      return settle?.();
    }
    closeForm();
    try {
      await settle?.();
      if (claim.signal.aborted || left || eventId() !== editor.opened.eventId) return;
      flush();
      const list = root?.querySelector(`[data-answer-list="${open.list}"]`);
      const buttons = [...(list?.querySelectorAll<HTMLElement>("[data-answer-edit]") ?? [])];
      const own = buttons.find(({ dataset }) => dataset.answerEdit === open.person.key);
      const next = own ?? buttons[Math.min(open.at, buttons.length - 1)];
      (next ?? root?.querySelector<HTMLElement>("[data-meal-heading]"))?.focus();
    } finally {
      claim.end();
    }
  }

  function keepReplies(id: string, { saved }: Landed) {
    const kept = peekCachedRsvps(weddingId);
    const was = kept?.events.find((each) => each.id === id);
    const next = was && saved ? applySavedReply(was, saved) : null;
    if (!kept || !next) {
      rereadReplies(weddingId, authFetch).catch(() => {});
      return;
    }
    setCachedRsvpEvents(
      weddingId,
      kept.events.map((each) => (each.id === id ? next : each)),
    );
  }

  async function save(confirmed?: readonly RemovalKind[]) {
    const editor = edit()?.editor;
    if (!editor) return;
    const claim = claimFocus();
    const landed = await editor.save(confirmed);
    if (!landed) {
      claim.end();
      return;
    }
    haptic("commit");
    keepReplies(editor.opened.eventId, landed);
    await closeAndReturn(editor, claim, () => read(editor.opened.eventId));
  }

  const othersComing = createMemo(() => {
    const editor = edit()?.editor;
    if (!editor) return false;
    const { eventId: at, guestId } = editor.opened;
    const guests = replies()?.events.find(({ id }) => id === at)?.guests ?? [];
    const household = guests.find((guest) => guest.guestId === guestId)?.familyCode;
    return guests.some(
      (guest) =>
        guest.familyCode === household && guest.guestId !== guestId && guest.status === "attending",
    );
  });

  const matcher = createMemo(() => personMatcher(query()));
  const found = <T extends AnswerPerson>(all: readonly T[]) => all.filter(matcher());
  const searching = () => query().trim() !== "";
  const [settled, setSettled] = createSignal("");
  createEffect(query, (typed) => {
    if (typed.trim() === "") {
      setSettled("");
      return;
    }
    const timer = setTimeout(() => setSettled(typed), SEARCH_SETTLES_MS);
    return () => clearTimeout(timer);
  });
  const settledMatcher = createMemo(() => personMatcher(settled()));

  function rowsIn<T extends AnswerPerson>(
    list: ListId,
    all: readonly T[],
  ): readonly AnswerPerson[] {
    const open = edit();
    if (!open || open.editor.opened.eventId !== eventId()) return found(all);
    const others = found(all).filter(({ key }) => key !== open.person.key);
    if (open.list !== list) return others;
    const rest = new Set(all.slice(0, open.at).map(({ key }) => key));
    const before = others.filter(({ key }) => rest.has(key)).length;
    return [...others.slice(0, before), open.person, ...others.slice(before)];
  }

  const idPrefix = `answers-${createUniqueId()}`;
  const panelId = `${idPrefix}-panel`;
  const tabId = (id: string) => `${idPrefix}-tab-${id}`;
  const eventItems = createMemo(() =>
    (events() ?? []).map(({ id, name }) => ({ value: id, label: name })),
  );

  const personLine = (person: Accessor<AnswerPerson>) => <PersonName person={person()} />;

  const choiceRow = (choice: Accessor<AnswerChoice>) => {
    const summary = () => (
      <span class="flex items-baseline justify-between gap-4">
        <span dir="auto" class={["min-w-0 wrap-anywhere", { "text-text-muted": choice().removed }]}>
          {choice().label}
          <Show when={choice().removed}>
            <span class="text-ui-sm"> · No longer offered</span>
          </Show>
        </span>
        <span class={COUNT}>
          <span data-count>{choice().count}</span>
        </span>
      </span>
    );
    const matches = createMemo(() => choice().people.filter(settledMatcher()));
    const [pressed, setPressed] = createSignal(false);
    const holdsMatch = () => settled() !== "" && matches().length > 0;
    const nobody = () =>
      choice().people.length > 0
        ? "Nobody here matches."
        : heldNow()?.complete === false
          ? "Too many answers to list these names here."
          : "These names are still changing.";
    return (
      <Show
        when={choice().count > 0}
        fallback={
          <div
            data-empty-choice
            class={`${cardBoxClass({ fill: "well" })} font-ui-body text-ui-base text-text flex items-center gap-2 px-4 py-3`}
          >
            <span aria-hidden="true" class="invisible shrink-0 leading-none">
              ›
            </span>
            <span class="min-w-0 flex-1">{summary()}</span>
          </div>
        }
      >
        <Disclosure summary={summary()} open={holdsMatch()} onSummaryClick={() => setPressed(true)}>
          <Show when={pressed() || holdsMatch()}>
            <Show when={matches().length > 0} fallback={<p class={HINT}>{nobody()}</p>}>
              <Names label={choice().label} people={matches()} line={personLine} />
            </Show>
          </Show>
        </Disclosure>
      </Show>
    );
  };

  const choiceRows = (choices: () => readonly AnswerChoice[]) => (
    <div class="flex flex-col gap-2">
      <For each={choices()} keyed={({ key }) => key}>
        {choiceRow}
      </For>
    </div>
  );

  const waitingList = (
    list: ListId,
    title: string,
    hint: string,
    all: () => readonly (AnswerPerson & { chose?: string })[],
    editable: () => boolean,
  ) => {
    const rows = createMemo(() => rowsIn(list, all()));
    const dishes = createMemo(() => new Map(all().map(({ key, chose }) => [key, chose])));
    const line = (person: Accessor<AnswerPerson>) => (
      <>
        <div class="flex items-baseline justify-between gap-4">
          <PersonName person={person()} chose={dishes().get(person().key)} />
          <Show when={editable()}>
            <Button
              variant="subtle"
              size="sm"
              type="button"
              class={TEXT_BUTTON}
              data-answer-edit={person().key}
              aria-label={`Edit reply for ${person().name}`}
              aria-expanded={isEditing(person()) ? "true" : "false"}
              onClick={() => openReply(list, person())}
            >
              Edit reply
            </Button>
          </Show>
        </div>
        <Show when={props.canEdit && isEditing(person()) ? edit()?.editor : undefined} keyed>
          {(editor) => (
            <AnswerReply
              editor={editor}
              name={person().name}
              compact={compact()}
              othersComing={othersComing()}
              focus={editor.view().form.read === null}
              onSave={(confirmed) => void save(confirmed)}
              onCancel={() => void closeAndReturn(editor, claimFocus())}
            />
          )}
        </Show>
      </>
    );
    return (
      <Show when={all().length > 0 || rows().length > 0}>
        <div class="flex flex-col gap-1">
          <h4 class={SUBHEADING}>
            {title}{" "}
            <span class={COUNT}>
              <span data-count>{all().length}</span>
            </span>
          </h4>
          <p class={HINT}>{hint}</p>
          <Show when={rows().length > 0} fallback={<p class={HINT}>Nobody here matches.</p>}>
            <Names
              label={title}
              list={list}
              people={rows()}
              kept={edit()?.person.key}
              line={line}
            />
          </Show>
        </div>
      </Show>
    );
  };

  const section = (
    id: string,
    prompt: () => string,
    meta: () => JSX.Element,
    body: () => JSX.Element,
    under = false,
  ) => (
    <section
      aria-labelledby={`${idPrefix}-q-${id}`}
      class="flex flex-col gap-3"
      data-answer-section={id}
    >
      <div class="flex flex-col gap-1">
        <Show
          when={under}
          fallback={
            <h3
              id={`${idPrefix}-q-${id}`}
              dir="auto"
              tabindex="-1"
              data-meal-heading={id === "meal" ? "" : undefined}
              class={`${HEADING} rounded-sm`}
            >
              {prompt()}
            </h3>
          }
        >
          <h4 id={`${idPrefix}-q-${id}`} dir="auto" class={`${SUBHEADING} wrap-anywhere`}>
            {prompt()}
          </h4>
        </Show>
        <p class={HINT}>{meta()}</p>
      </div>
      {body()}
    </section>
  );

  const mealSection = (meal: Accessor<MealAnswers>, editable: () => boolean) =>
    section(
      "meal",
      () => meal().question?.prompt ?? "",
      () => (
        <>
          Meal choice · <span data-count>{meal().attending}</span> coming
        </>
      ),
      () => (
        <div class="flex flex-col gap-5">
          <Show
            when={meal().dishes.length > 0}
            fallback={<p class={HINT}>Guests aren&apos;t asked this until it offers a choice.</p>}
          >
            {choiceRows(() => meal().dishes)}
          </Show>
          {waitingList(
            "again",
            "Choose again",
            "Their dish is off the menu, so no dish counts them.",
            () => meal().chooseAgain,
            editable,
          )}
          {waitingList(
            "none",
            "No choice yet",
            "Coming, with no meal chosen.",
            () => meal().noChoice,
            editable,
          )}
        </div>
      ),
    );

  const questionSection = (answered: Accessor<AnsweredQuestion>, under: boolean) =>
    section(
      untrack(() => answered().question.id),
      () => answered().question.prompt,
      () => {
        const { question, total } = answered();
        if (total === 0) return NOBODY;
        if (question.scope === "household") {
          return `${total} ${total === 1 ? "household" : "households"}`;
        }
        return people(total);
      },
      () => (
        <Show when={answered().total > 0}>
          <Show when={answered().choices}>{(choices) => choiceRows(choices)}</Show>
          <Show when={answered().texts}>
            {(texts) => {
              const said = createMemo(() => found(texts()));
              return (
                <Show when={said().length > 0} fallback={<p class={HINT}>Nobody here matches.</p>}>
                  <Names
                    label={answered().question.prompt}
                    people={said()}
                    line={(person) => (
                      <div class="flex flex-col gap-0.5">
                        <PersonName person={person()} />
                        <p dir="auto" class={`${WORDS} whitespace-pre-line`}>
                          {person().text}
                        </p>
                      </div>
                    )}
                  />
                </Show>
              );
            }}
          </Show>
        </Show>
      ),
      under,
    );

  const choices = createMemo(() => {
    const all = sections();
    if (!all) return [];
    const meal = all.meal?.question ? [all.meal.question] : [];
    return [...meal, ...[...all.asked, ...all.retired].map(({ question }) => question)];
  });
  const picked = createMemo(() => (choices().some(({ id }) => id === only()) ? only() : ""));
  const isShown = (id: string | undefined) => picked() === "" || picked() === id;
  const narrowed = (all: readonly AnsweredQuestion[] | undefined) =>
    (all ?? []).filter(({ question }) => isShown(question.id));

  const searchBox = () => (
    <Field
      label={`Search answers for ${eventName()}`}
      labelHidden
      class={compact() ? "min-w-0 flex-1" : "w-72 shrink-0"}
    >
      {(field) => (
        <FilterSearch
          {...field}
          type="search"
          aria-controls={panelId}
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          placeholder="Search guests…"
        />
      )}
    </Field>
  );
  const picker = () => (
    <Field label="Question" labelHidden class={compact() ? "w-full min-w-0" : "w-64 min-w-0"}>
      {(field) => (
        <FilterSelect
          {...field}
          class="min-w-0 grid-cols-1"
          value={picked()}
          onChange={(e) => setOnly(e.currentTarget.value)}
        >
          <option value="">All questions</option>
          <For each={choices()} keyed={({ id }) => id}>
            {(question) => <option value={question().id}>{question().prompt}</option>}
          </For>
        </FilterSelect>
      )}
    </Field>
  );
  const download = () => (
    <Show when={props.canManage}>
      <AnswersDownloads weddingId={weddingId} weddingSlug={props.weddingSlug} compact={compact()} />
    </Show>
  );

  const barWait = () => (
    <>
      <ViewBar slot="end">
        <span
          data-bar-divider
          aria-hidden="true"
          class="bg-border h-5 w-px shrink-0 @max-[20rem]/frame:hidden"
        />
        <Skeleton standsFor="pill" class="mr-auto h-(--strip-h) w-56 max-w-full min-w-0" />
      </ViewBar>
      <ViewBar slot="row2">
        <Show
          when={compact()}
          fallback={
            <>
              <Skeleton standsFor="field" class="h-(--strip-h) w-72 shrink-0" />
              <Skeleton standsFor="field" class="h-(--strip-h) w-64 min-w-0" />
            </>
          }
        >
          <div class="flex w-full min-w-0 flex-col gap-2">
            <Skeleton standsFor="field" class="h-(--strip-h) w-full" />
            <Skeleton standsFor="field" class="h-(--strip-h) w-full" />
          </div>
        </Show>
      </ViewBar>
    </>
  );

  const matching = createMemo(() => {
    if (!searching()) return 0;
    const all = sections();
    const meal = isShown(all?.meal?.question?.id) ? all?.meal : null;
    const questions = narrowed(all?.asked).concat(narrowed(all?.retired));
    const picks = [...(meal?.dishes ?? []), ...questions.flatMap((asked) => asked.choices ?? [])];
    const everyone: AnswerPerson[] = [
      ...picks.flatMap((pick) => pick.people),
      ...(meal?.chooseAgain ?? []),
      ...(meal?.noChoice ?? []),
      ...questions.flatMap((asked) => asked.texts ?? []),
    ];
    return new Set(found(everyone).map(({ key }) => key)).size;
  });
  const result = () => {
    if (sections() === null) return "";
    const count = matching();
    if (count === 0) return "Nobody matches.";
    return count === 1 ? "1 match." : `${count} matches.`;
  };
  const [announcement, setAnnouncement] = createSignal("");
  createEffect(
    () => (searching() ? result() : ""),
    (words) => {
      const timer = setTimeout(() => setAnnouncement(words), ANNOUNCE_AFTER_MS);
      return () => clearTimeout(timer);
    },
  );

  createEffect(
    () => [settled(), picked(), eventId()] as const,
    () => {
      if (results?.isConnected) scrollToResults(results, chromeFoot(results));
    },
    { defer: true },
  );

  const [upgrading, setUpgrading] = createSignal(false);

  return (
    <div ref={(el) => (root = el)} class={`flex flex-col gap-6 ${CLEAR_OF_STACK}`}>
      <SectionIntro
        title="Answers"
        hideTitle
        description={
          searching() && sections() !== null ? (
            <>
              <span>Counts are for everyone.</span> <span>{result()}</span>
            </>
          ) : (
            INTRO
          )
        }
      />
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
      <p role="status" class="sr-only">
        {announcement()}
      </p>

      <Show when={events() !== null} fallback={<Show when={!eventsFailed()}>{barWait()}</Show>}>
        <Show when={eventId() !== undefined}>
          <ViewBar slot="end">
            <EventStrip
              items={eventItems()}
              value={eventId() ?? ""}
              onChange={selectEvent}
              tabId={tabId}
              panelId={panelId}
            />
            <Show when={!compact()}>{download()}</Show>
          </ViewBar>
          <ViewBar slot="row2">
            <Show
              when={compact()}
              fallback={
                <>
                  {searchBox()}
                  {picker()}
                </>
              }
            >
              <div class="flex w-full min-w-0 flex-col gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  {searchBox()}
                  {download()}
                </div>
                {picker()}
              </div>
            </Show>
          </ViewBar>
        </Show>
      </Show>

      <Show when={!onPlan() && !eventsFailed() && choices().length > 0}>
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
          Guests aren&apos;t asked these until the wedding is on {TIER_LABEL.gold}.
        </Notice>
      </Show>

      <Show when={eventsFailed()}>
        <Notice tone="danger">Could not load events. Is the API running?</Notice>
      </Show>

      <Show when={events()?.length === 0}>
        <EmptyState
          title="No events yet"
          description="Add your events and ask their guests a question. Their answers land here."
        />
      </Show>

      <div
        ref={(el) => (results = el)}
        class="flex flex-col gap-6 empty:hidden"
        aria-busy={loading() ? "true" : undefined}
      >
        <Show when={loading()}>
          <SkeletonOutline>
            {mealSection(
              () => SAMPLE.meal!,
              () => false,
            )}
          </SkeletonOutline>
        </Show>

        <Show when={eventId() !== undefined && !loading()}>
          <div
            role="tabpanel"
            id={panelId}
            aria-labelledby={tabId(eventId() ?? "")}
            class="flex flex-col gap-10"
          >
            <Show when={failure()}>
              {(why) => (
                <Notice
                  tone="danger"
                  alert
                  action={
                    why().retry ? (
                      <NoticeAction onClick={() => void read(eventId() ?? "")}>
                        Try again
                      </NoticeAction>
                    ) : undefined
                  }
                >
                  {why().words}
                </Notice>
              )}
            </Show>
            <Show when={sections()}>
              {(all) => (
                <>
                  <Show when={!all().agrees}>
                    <Notice tone="warn">{CHANGING}</Notice>
                  </Show>
                  <Show when={heldNow()?.complete === false}>
                    <Notice tone="warn">
                      This event has more than {ANSWER_FILE_ROWS.toLocaleString("en")} answers, and
                      the page stops there. The meal counts are whole.
                    </Notice>
                  </Show>
                  <Show when={choices().length === 0 && all().agrees}>
                    <EmptyState
                      title="Nothing asked yet"
                      description={`Guests coming to ${eventName()} have no questions to answer.`}
                      action={
                        props.canEdit ? (
                          <Button
                            variant="outline"
                            size="sm"
                            type="button"
                            onClick={() => props.onQuestions()}
                          >
                            Go to Questions
                          </Button>
                        ) : undefined
                      }
                    />
                  </Show>
                  <Show when={isShown(all().meal?.question?.id) ? all().meal : null}>
                    {(meal) => <Show when={meal().question}>{mealSection(meal, mayEdit)}</Show>}
                  </Show>
                  <For each={narrowed(all().asked)} keyed={({ question }) => question.id}>
                    {(answered) => questionSection(answered, false)}
                  </For>
                  <Show when={narrowed(all().retired).length > 0}>
                    <div class="border-border flex flex-col gap-6 border-t pt-6">
                      <h3 class={HEADING}>No longer asked</h3>
                      <For each={narrowed(all().retired)} keyed={({ question }) => question.id}>
                        {(answered) => questionSection(answered, true)}
                      </For>
                    </div>
                  </Show>
                </>
              )}
            </Show>
          </div>
        </Show>
      </div>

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
