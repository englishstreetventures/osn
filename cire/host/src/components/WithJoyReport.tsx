import Button from "@cire/ui/button";
import { eyebrowClass } from "@cire/ui/eyebrow";
import { Field } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Select } from "@shared/ui/ui/select";
import { type JSX, Portal } from "@solidjs/web";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import { listOfNamesInParts } from "../lib/list-of-names";
import { saveBarHeight } from "../lib/save-bar";
import { TOUCH_TARGET } from "../lib/touch-target";
import ImportColumn from "./ImportColumn";

interface Listed<T> {
  readonly items: readonly T[];
  readonly more: number;
}

interface AskedOf {
  readonly row: number;
  readonly about: string;
}

interface IdentityQuestion extends AskedOf {
  readonly now: string;
  readonly was: string;
  readonly fileWith: readonly string[];
  readonly with: readonly string[];
  readonly answer: "same" | "new" | null;
}

interface PlaceQuestion extends AskedOf {
  readonly guest: string;
  readonly with: readonly string[];
  readonly fileWith: readonly string[];
  readonly joins: readonly string[];
  readonly inTheWay: readonly string[];
  readonly answer: "keep" | "move";
}

type IgnoredReason = "contact" | "replies" | "tags" | "titles" | "answers";

/** What `changes/preview` says of a WithJoy file (`WithJoyReport` in cire-api's
 *  `services/upload-match.ts`). */
export interface WithJoyFile {
  readonly households: number;
  readonly guests: number;
  readonly mainEvent: string | null;
  readonly eventOptions: readonly string[];
  readonly sideEvents: Listed<{
    readonly name: string;
    readonly matched: string | null;
    readonly replied: number;
    readonly noReply: number;
  }>;
  readonly ignored: readonly {
    readonly why: IgnoredReason;
    readonly columns: readonly string[];
    readonly more: number;
  }[];
  readonly unnamedRows: { readonly rows: readonly number[]; readonly more: number };
  readonly identity: readonly IdentityQuestion[];
  readonly regrouped: readonly PlaceQuestion[];
  readonly added: Listed<string>;
  readonly notInvited: Listed<{ readonly guest: string; readonly events: readonly string[] }>;
  readonly leaving: Listed<string>;
  readonly apart: Listed<string>;
  readonly plusOnes: Listed<string>;
  readonly emptied: Listed<string>;
}

interface RowAnswer extends AskedOf {
  readonly person?: "same" | "new";
  readonly place?: "keep" | "move";
}

/** What the couple has picked for a WithJoy file: its main event, and one
 *  answer for each row that asks. */
export interface WithJoyPicks {
  readonly mainEvent: string | null;
  readonly answers: ReadonlyMap<number, RowAnswer>;
}

/** Nothing picked, as before a file's first preview. */
export const NO_PICKS: WithJoyPicks = { mainEvent: null, answers: new Map() };

const answerTo = (
  { answers }: Pick<WithJoyPicks, "answers">,
  { row, about }: AskedOf,
): RowAnswer => {
  const given = answers.get(row);
  return given?.about === about ? given : { row, about };
};

const answered = (
  picks: WithJoyPicks,
  questions: readonly AskedOf[],
  change: Pick<RowAnswer, "person" | "place">,
): WithJoyPicks => {
  const answers = new Map(picks.answers);
  for (const question of questions) {
    answers.set(question.row, { ...answerTo(picks, question), ...change });
  }
  return { ...picks, answers };
};

/** The picks a preview was made with. An answer the server dropped is not among
 *  them, so its question is open again. */
export function picksOf(report: WithJoyFile): WithJoyPicks {
  const answers = new Map<number, RowAnswer>();
  for (const { row, about, answer } of report.identity) {
    if (answer) answers.set(row, { row, about, person: answer });
  }
  for (const question of report.regrouped) {
    answers.set(question.row, { ...answerTo({ answers }, question), place: question.answer });
  }
  return { mainEvent: report.mainEvent, answers };
}

/** What `changes/preview` takes beside the file's text. */
export interface WithJoyPicksBody {
  mainEvent?: string;
  answers?: RowAnswer[];
}

/** The picks as `changes/preview` takes them, beside the file's text. */
export function picksBody(picks: WithJoyPicks): WithJoyPicksBody {
  return {
    ...(picks.mainEvent !== null && { mainEvent: picks.mainEvent }),
    ...(picks.answers.size > 0 && { answers: [...picks.answers.values()] }),
  };
}

/** How many questions of who a guest is have no answer. Apply waits for them. */
export const openQuestions = (report: WithJoyFile, picks: WithJoyPicks): number =>
  report.identity.filter((question) => !answerTo(picks, question).person).length;

/** Whether the couple has picked something the preview on screen does not show. */
export const picksDiffer = (report: WithJoyFile, picks: WithJoyPicks): boolean =>
  picks.mainEvent !== report.mainEvent ||
  report.identity.some((q) => (answerTo(picks, q).person ?? null) !== q.answer) ||
  report.regrouped.some((q) => answerTo(picks, q).place !== q.answer);

const sameName = ({ now, was }: IdentityQuestion): boolean => {
  const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  return plain(now) === plain(was);
};

const ALL_AT_ONCE = 3;

const MUTED_LINE =
  "font-body text-text-muted text-ui-sm leading-ui-normal max-w-prose wrap-anywhere";
const BODY_LINE = "font-body text-text text-ui-base leading-ui-snug max-w-prose wrap-anywhere";

const CONTROLS_CLEAR_OF_STUCK_STACK =
  "[&_:is(button,input,select,[tabindex])]:scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)]";
const QUESTION_CLEAR_OF_BARS =
  "scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+0.5rem)] scroll-mb-[calc(var(--foot-h,0px)+var(--save-bar-h,0px)+0.5rem)]";

function Names(props: { of: readonly string[]; more?: number; strong?: boolean }) {
  const names = () => (props.more ? [...props.of, `${props.more} more`] : props.of);
  return (
    <For each={listOfNamesInParts(names())}>
      {(part) =>
        part.type === "element" ? (
          <span dir="auto" class={{ "font-medium": props.strong === true }}>
            {part.value}
          </span>
        ) : (
          part.value
        )
      }
    </For>
  );
}

function BriefNames(props: { of: readonly string[] }) {
  return (
    <Show when={props.of.length > 2} fallback={<Names of={props.of} />}>
      <span dir="auto">{props.of[0]}</span>, <span dir="auto">{props.of[1]}</span> and others
    </Show>
  );
}

function Company(props: { of: readonly string[] }) {
  return (
    <Show when={props.of.length > 0} fallback="in a household of one">
      with <Names of={props.of} />
    </Show>
  );
}

function Group(props: { heading: string; action?: JSX.Element; children: JSX.Element }) {
  const headingId = createUniqueId();
  return (
    <section aria-labelledby={headingId} class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 max-md:gap-y-2.5">
        <h5 id={headingId} class={eyebrowClass()}>
          {props.heading}
        </h5>
        {props.action}
      </div>
      {props.children}
    </section>
  );
}

const showWhole = (question: Element, focused: EventTarget) => {
  const byKeyboard = focused instanceof Element && focused.matches(":focus-visible");
  if (byKeyboard) question.scrollIntoView({ block: "nearest" });
};

function Questions<Q extends AskedOf>(props: {
  heading: string;
  ask: string;
  cost: string;
  each: readonly Q[];
  action?: JSX.Element;
  children: (question: Q, ids: { textId: string; askId: string; costId: string }) => JSX.Element;
}) {
  const askId = createUniqueId();
  const costId = createUniqueId();
  return (
    <Show when={props.each.length > 0}>
      <Group heading={props.heading} action={props.action}>
        <p class={MUTED_LINE}>
          <span id={askId}>{props.ask}</span> <span id={costId}>{props.cost}</span>
        </p>
        <ul class="divide-border border-border divide-y border-y">
          <For each={props.each}>
            {(question) => (
              <li
                class={`flex flex-col gap-2 py-3 ${QUESTION_CLEAR_OF_BARS}`}
                onFocusIn={(e) => showWhole(e.currentTarget, e.target)}
              >
                {props.children(question, { textId: createUniqueId(), askId, costId })}
              </li>
            )}
          </For>
        </ul>
      </Group>
    </Show>
  );
}

const PICK_HINT =
  "WithJoy doesn't say who is invited, so Cire invites new guests to the one you pick.";
const UNPICKED_HINT = `${PICK_HINT} If you pick none, new guests are added without an invitation to a main event.`;

const IGNORED = {
  replies: "Replies. Guests answer on their Cire invite.",
  contact: "Contact details. Cire doesn't take them from this file.",
  titles: "Titles and suffixes. Cire doesn't keep them.",
  tags: "Tags. Cire doesn't keep them.",
  answers: "Your own questions, and any column Cire doesn't know.",
} satisfies Record<IgnoredReason, string>;

function byEvent(guests: WithJoyFile["notInvited"]["items"]) {
  const events = new Map<string, string[]>();
  for (const { guest, events: missing } of guests) {
    for (const event of missing) events.set(event, [...(events.get(event) ?? []), guest]);
  }
  return [...events].map(([event, names]) => ({ event, names }));
}

function NewsOfNames(props: { said: string; names: Listed<string>; then?: string }) {
  return (
    <Show when={props.names.items.length > 0}>
      <li class="flex flex-col gap-0.5">
        <p class={MUTED_LINE}>{props.said}</p>
        <p class={BODY_LINE}>
          <Names of={props.names.items} more={props.names.more} />
        </p>
        <Show when={props.then}>
          <p class={MUTED_LINE}>{props.then}</p>
        </Show>
      </li>
    </Show>
  );
}

/**
 * What the preview of a WithJoy file says and asks: what the file holds, the
 * event everyone in it is invited to, who the guests it cannot be sure of are,
 * and what stays behind. Controlled: the panel holds the picks, sends them all
 * at once from `onUpdate`, and keeps them when a preview fails.
 *
 * While a question is open or the picks differ from the preview, a bar counts
 * the open questions and holds Update preview. It is fixed to the foot of the
 * window, since a file can ask about fifty guests, and rises there as the
 * guests editor's save bar does. It stands over the page and moves nothing in
 * it, so the page keeps room for it at its end.
 */
export default function WithJoyReport(props: {
  report: WithJoyFile;
  picks: WithJoyPicks;
  /** Given the change rather than its result, so two picks made before the
   *  screen catches up are both kept. */
  onPick: (change: (picks: WithJoyPicks) => WithJoyPicks) => void;
  onUpdate: () => void;
  /** A request is out: the answers hold still. */
  busy: boolean;
  /** The request that is out is an update of this report. */
  updating: boolean;
  /** The box round everything the bar can stand over, which learns its height. */
  over: () => HTMLElement;
  /** The report's heading, which takes the focus when an update lands. */
  headingRef: (heading: HTMLElement) => void;
}) {
  const headingId = createUniqueId();
  const otherName = () => props.report.identity.filter((question) => !sameName(question));
  const ofOneName = () => props.report.identity.filter(sameName);
  const open = createMemo(() => openQuestions(props.report, props.picks));
  const stale = createMemo(() => picksDiffer(props.report, props.picks));
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const news = createMemo(() =>
    [
      open() > 0 && `${count(open(), "question is", "questions are")} still open.`,
      stale() && "The counts are from before your changes.",
    ]
      .filter(Boolean)
      .join(" "),
  );
  const pick = (questions: readonly AskedOf[], change: Parameters<typeof answered>[2]) =>
    props.onPick((picks) => answered(picks, questions, change));

  const pickEvent = (mainEvent: string | null) =>
    props.onPick((picks) => ({ ...picks, mainEvent }));

  let section!: HTMLElement;
  let reached: number | undefined;
  const nextOpen = () => {
    const asked = [...section.querySelectorAll<HTMLElement>("[data-question]")];
    const from = asked.findIndex((question) => question.dataset.question === String(reached)) + 1;
    const next = [...asked.slice(from), ...asked.slice(0, from)].find(
      (question) => question.dataset.openQuestion !== undefined,
    );
    next?.scrollIntoView({ block: "center" });
    next?.querySelector("input")?.focus({ preventScroll: true });
  };

  const identityQuestion = (
    question: IdentityQuestion,
    ids: { textId: string; askId: string; costId: string },
  ) => {
    const person = () => answerTo(props.picks, question).person;
    return (
      <div
        data-question={question.row}
        data-open-question={person() ? undefined : ""}
        class="flex flex-col gap-2"
        onFocusIn={() => (reached = question.row)}
      >
        <p id={ids.textId} class={BODY_LINE}>
          {sameName(question) ? (
            <>
              <Names of={[question.now]} strong /> is <Company of={question.fileWith} /> in this
              file, and <Company of={question.with} /> in Cire.
            </>
          ) : (
            <>
              This file has <Names of={[question.now]} strong /> where Cire has{" "}
              <Names of={[question.was]} strong />.
            </>
          )}
        </p>
        <RadioGroup
          box="native"
          touch
          value={person() ?? ""}
          onChange={(value) => pick([question], { person: value === "new" ? "new" : "same" })}
          disabled={props.busy}
          aria-labelledby={`${ids.textId} ${ids.askId}`}
        >
          <RadioGroupItem value="same" label="Same guest" />
          <RadioGroupItem value="new" label="Someone new" aria-describedby={ids.costId} />
        </RadioGroup>
      </div>
    );
  };

  const moveTo = (question: PlaceQuestion) => {
    if (question.joins.length > 0) {
      return (
        <>
          Move to <BriefNames of={question.joins} />
        </>
      );
    }
    if (question.inTheWay.length === 0) return "Move to a household of one";
    return (
      <>
        Move to a household of one: <BriefNames of={question.inTheWay} />{" "}
        {question.inTheWay.length === 1 ? "is" : "are"} still with{" "}
        <BriefNames of={question.fileWith} />
      </>
    );
  };

  return (
    <section ref={section} aria-labelledby={headingId}>
      <div class={`flex flex-col gap-6 ${CONTROLS_CLEAR_OF_STUCK_STACK}`}>
        <h4
          ref={props.headingRef}
          id={headingId}
          tabindex="-1"
          class="font-body text-text text-ui-md leading-ui-snug font-medium text-pretty"
        >
          From WithJoy: {count(props.report.guests, "guest", "guests")} in{" "}
          {count(props.report.households, "household", "households")}
        </h4>

        <Show
          when={props.report.eventOptions.length > 0}
          fallback={
            <p class={BODY_LINE}>
              Your schedule has no events yet, so new guests are added without an invitation. Add
              your events under Events, then upload this file again.
            </p>
          }
        >
          <Field
            class="max-w-prose"
            label="Which event is everyone in this file invited to?"
            hint={
              <span class="holds-longest" data-longest={UNPICKED_HINT}>
                <span>{props.picks.mainEvent === null ? UNPICKED_HINT : PICK_HINT}</span>
              </span>
            }
          >
            {(field) => (
              <Select
                {...field}
                size="form"
                class="max-w-sm"
                disabled={props.busy}
                onChange={(e) => pickEvent(e.currentTarget.value || null)}
              >
                <option value="" selected={props.picks.mainEvent === null}>
                  Choose an event
                </option>
                <For each={props.report.eventOptions}>
                  {(event) => (
                    <option value={event} selected={props.picks.mainEvent === event}>
                      {event}
                    </option>
                  )}
                </For>
              </Select>
            )}
          </Field>
        </Show>

        <Show when={props.report.sideEvents.items.length > 0}>
          <Group heading="Other events in this file">
            <ul class="flex flex-col gap-2">
              <For each={props.report.sideEvents.items}>
                {(event) => (
                  <li class={MUTED_LINE}>
                    <span dir="auto" class="text-text font-medium">
                      {event.name}
                    </span>
                    {event.matched === null ? (
                      " isn't in your schedule, so nobody is invited to it. Add it under Events, then upload this file again."
                    ) : (
                      <>
                        : this file invites new guests who answered on WithJoy, yes or no. Of
                        everyone in the file, {event.replied} replied.
                        <Show when={event.noReply > 0}>
                          {" "}
                          {event.noReply} did not, and the file doesn't say if they are invited.
                        </Show>
                      </>
                    )}
                  </li>
                )}
              </For>
              <Show when={props.report.sideEvents.more > 0}>
                <li class={MUTED_LINE}>
                  And {count(props.report.sideEvents.more, "more event", "more events")}.
                </li>
              </Show>
            </ul>
          </Group>
        </Show>

        <Questions
          heading="Another name in Cire"
          ask="Same guest, or someone new?"
          cost="Someone new doesn't get the reply or the invite of the guest in Cire."
          each={otherName()}
        >
          {identityQuestion}
        </Questions>

        <Questions
          heading="The same name in Cire"
          ask="Same guest, or someone new?"
          cost="Someone new doesn't get the reply or the invite of the guest in Cire."
          each={ofOneName()}
          action={
            <Show when={ofOneName().length >= ALL_AT_ONCE}>
              <Button
                variant="outline"
                size="sm"
                class={TOUCH_TARGET}
                type="button"
                aria-disabled={props.busy ? "true" : undefined}
                onClick={() => !props.busy && pick(ofOneName(), { person: "same" })}
              >
                Same guest for all
              </Button>
            </Show>
          }
        >
          {identityQuestion}
        </Questions>

        <Questions
          heading="Another household in Cire"
          ask="Keep, or move?"
          cost="A guest who moves keeps the reply and the seat, but needs the new household's invite code. The old code still opens the old household until you give that household a new one."
          each={props.report.regrouped}
          action={
            <Show when={props.report.regrouped.length >= ALL_AT_ONCE}>
              <div class="flex flex-wrap gap-2">
                <For each={["keep", "move"] as const}>
                  {(place) => (
                    <Button
                      variant="outline"
                      size="sm"
                      class={TOUCH_TARGET}
                      type="button"
                      aria-disabled={props.busy ? "true" : undefined}
                      onClick={() => !props.busy && pick(props.report.regrouped, { place })}
                    >
                      {place === "keep" ? "Keep all" : "Move all"}
                    </Button>
                  )}
                </For>
              </div>
            </Show>
          }
        >
          {(question, ids) => (
            <>
              <p id={ids.textId} class={BODY_LINE}>
                <Names of={[question.guest]} strong /> is <Company of={question.fileWith} /> in this
                file, and <Company of={question.with} /> in Cire.
              </p>
              <RadioGroup
                box="native"
                touch
                value={answerTo(props.picks, question).place ?? "keep"}
                onChange={(value) =>
                  pick([question], { place: value === "move" ? "move" : "keep" })
                }
                disabled={props.busy}
                aria-labelledby={`${ids.textId} ${ids.askId}`}
              >
                <RadioGroupItem
                  value="keep"
                  class="wrap-anywhere"
                  label={
                    <Show when={question.with.length > 0} fallback="Keep in a household of one">
                      Keep with <BriefNames of={question.with} />
                    </Show>
                  }
                />
                <RadioGroupItem
                  value="move"
                  class="wrap-anywhere"
                  label={moveTo(question)}
                  aria-describedby={ids.costId}
                />
              </RadioGroup>
            </>
          )}
        </Questions>

        <Show when={hasNews(props.report)}>
          <Group heading="What to know">
            <ul class="flex flex-col gap-4">
              <Show when={props.report.notInvited.items.length > 0}>
                <li class="flex flex-col gap-0.5">
                  <p class={MUTED_LINE}>
                    The file has these guests at events they aren't invited to in Cire. Tick them in
                    the guest list if they should be.
                  </p>
                  <For each={byEvent(props.report.notInvited.items)}>
                    {({ event, names }) => (
                      <p class={BODY_LINE}>
                        <span dir="auto" class="font-medium">
                          {event}
                        </span>
                        : <Names of={names} />
                      </p>
                    )}
                  </For>
                  <Show when={props.report.notInvited.more > 0}>
                    <p class={MUTED_LINE}>
                      And {count(props.report.notInvited.more, "more guest", "more guests")}.
                    </p>
                  </Show>
                </li>
              </Show>
              <Show when={props.report.leaving.items.length > 0}>
                <li>
                  <Notice tone="warn" size="sm">
                    <p>Not in this file, so removed with their replies:</p>
                    <p class={BODY_LINE}>
                      <Names of={props.report.leaving.items} more={props.report.leaving.more} />
                    </p>
                  </Notice>
                </li>
              </Show>
              <NewsOfNames
                said="New in this file, so added:"
                names={props.report.added}
                then="If you deleted someone from Cire on purpose, take them out of the file too."
              />
              <NewsOfNames
                said="In a new household, because their WithJoy household is shared with someone else in Cire:"
                names={props.report.apart}
              />
              <NewsOfNames
                said="Already here as a plus-one, so not added again:"
                names={props.report.plusOnes}
              />
              <Show when={props.report.unnamedRows.rows.length > 0}>
                <li class={MUTED_LINE}>
                  {props.report.unnamedRows.rows.length + props.report.unnamedRows.more === 1
                    ? "Row "
                    : "Rows "}
                  <Names
                    of={props.report.unnamedRows.rows.map(String)}
                    more={props.report.unnamedRows.more}
                  />
                  {props.report.unnamedRows.rows.length + props.report.unnamedRows.more === 1
                    ? " has no first name, so it is left out."
                    : " have no first name, so they are left out."}
                </li>
              </Show>
              <NewsOfNames
                said="Nobody is left in these households. Each stays until you delete it:"
                names={props.report.emptied}
              />
            </ul>
          </Group>
        </Show>

        <Show when={props.report.ignored.length > 0}>
          <Group heading="What stays behind">
            <dl class="flex flex-col gap-4">
              <For each={props.report.ignored}>
                {(left) => (
                  <div class="flex flex-col gap-1.5">
                    <dt class={MUTED_LINE}>{IGNORED[left.why]}</dt>
                    <dd>
                      <ul class="flex flex-wrap gap-1.5">
                        <For each={left.columns}>
                          {(column) => (
                            <li class="flex min-w-0 wrap-anywhere">
                              <ImportColumn>
                                <span dir="auto">{column}</span>
                              </ImportColumn>
                            </li>
                          )}
                        </For>
                        <Show when={left.more > 0}>
                          <li class={MUTED_LINE}>and {left.more} more</li>
                        </Show>
                      </ul>
                    </dd>
                  </div>
                )}
              </For>
            </dl>
          </Group>
        </Show>

        <p class={MUTED_LINE}>
          This file never takes an invitation away or changes a household's name.
        </p>
      </div>

      <output class="sr-only">{news()}</output>
      <Show when={news() !== ""}>
        {(_shown) => {
          const height = saveBarHeight(props.over);
          const column = saveBarHeight(() => section, { column: true });
          return (
            <Portal>
              <div
                ref={(bar) => {
                  height(bar);
                  column(bar);
                }}
                class="border-border bg-surface/95 bar-rise fixed inset-x-0 bottom-(--foot-h) z-40 border-t backdrop-blur max-[20rem]:max-h-[40svh] max-[20rem]:overflow-y-auto max-[20rem]:overscroll-contain"
              >
                <div class="save-bar-column flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <p class="font-body text-text text-ui-sm leading-ui-snug min-w-0 flex-1 basis-48">
                    {news()}
                  </p>
                  <div class="flex flex-wrap items-center gap-2 max-md:gap-y-4">
                    <Show when={open() > 0}>
                      <Button
                        variant="quiet"
                        size="sm"
                        class={TOUCH_TARGET}
                        type="button"
                        onClick={nextOpen}
                      >
                        Next open question
                      </Button>
                    </Show>
                    <Show when={stale()}>
                      <Button
                        variant="outline"
                        size="sm"
                        class={`${TOUCH_TARGET} max-[20rem]:order-first`}
                        type="button"
                        onClick={() => props.onUpdate()}
                        aria-disabled={props.busy ? "true" : undefined}
                      >
                        {props.updating ? "Updating…" : "Update preview"}
                      </Button>
                    </Show>
                  </div>
                </div>
              </div>
            </Portal>
          );
        }}
      </Show>
    </section>
  );
}

const hasNews = (report: WithJoyFile): boolean =>
  report.unnamedRows.rows.length > 0 ||
  [
    report.notInvited,
    report.leaving,
    report.added,
    report.apart,
    report.plusOnes,
    report.emptied,
  ].some(({ items }) => items.length > 0);
