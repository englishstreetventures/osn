import { MAX_TEXT_ANSWER_CHARS } from "@cire/dietary";
import Button from "@cire/ui/button";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { createUniqueId, flush, For, Show } from "solid-js";

import { moveFocus, pressedByPointer } from "./quiet-focus";
import type { AnswerRow, Draft, RsvpQuestion } from "./rsvp-answers";

interface RsvpQuestionsProps {
  rows: readonly AnswerRow[];
  /** A save is in flight, or has landed: every control keeps its look and its
   *  focus, and takes no change. */
  locked: boolean;
  /** The answer a save was refused for, and the line that says why. */
  fault: { key: string; errorId: string } | null;
  /** The guest's change to one answer: a value, null for a clear, or undefined
   *  to leave the one on file as it is again. */
  onAnswer: (key: string, draft: Draft | undefined) => void;
}

const PROMPT = "font-body text-text text-ui-base leading-ui-snug wrap-anywhere";
const HINT = "font-body text-text-muted text-ui-sm";
const CLEAR = "relative min-h-6 shrink-0 after:absolute after:-inset-x-2 after:-inset-y-2.5";

const YES_NO = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
] as const;

/**
 * The couple's questions as one guest, or the household, answers them: each
 * with its control, and with Clear once it holds an answer. An answer on file
 * that can no longer be changed shows in words, with Clear and then Undo.
 * `rsvp-answers.ts` decides what is shown and what a change means.
 */
export function RsvpQuestions(props: RsvpQuestionsProps) {
  return (
    <div class="flex flex-col gap-8">
      <For each={props.rows} keyed={(row) => row.key}>
        {(row) => (
          <Show
            when={row().question}
            fallback={<FixedAnswer row={row()} locked={props.locked} onAnswer={props.onAnswer} />}
          >
            {(question) => (
              <Question
                row={row()}
                question={question()}
                locked={props.locked}
                errorId={props.fault?.key === row().key ? props.fault.errorId : undefined}
                onAnswer={props.onAnswer}
              />
            )}
          </Show>
        )}
      </For>
    </div>
  );
}

interface QuestionProps {
  row: AnswerRow;
  question: RsvpQuestion;
  locked: boolean;
  errorId: string | undefined;
  onAnswer: RsvpQuestionsProps["onAnswer"];
}

function Question(props: QuestionProps) {
  const promptId = createUniqueId();
  const fieldId = createUniqueId();
  const hintId = createUniqueId();
  const retiredId = createUniqueId();
  let root: HTMLDivElement | undefined;

  const describedBy = () =>
    [hintId, props.row.retired === null ? null : retiredId, props.errorId]
      .filter((id) => typeof id === "string")
      .join(" ");

  function answer(value: string) {
    if (props.locked) return;
    props.onAnswer(props.row.key, { kind: props.question.kind, value });
  }

  function clear(e: MouseEvent) {
    if (props.locked) return;
    props.onAnswer(props.row.key, null);
    flush();
    moveFocus(root?.querySelector("input") ?? undefined, pressedByPointer(e));
  }

  const choices = () => (props.question.kind === "yes_no" ? YES_NO : props.question.options);

  return (
    <div ref={root}>
      <Show
        when={props.question.kind === "text"}
        fallback={
          <p id={promptId} class={PROMPT}>
            {props.row.prompt}
          </p>
        }
      >
        <label for={fieldId} class={`${PROMPT} block`}>
          {props.row.prompt}
        </label>
      </Show>
      <div class="mt-1 flex min-h-6 items-center justify-between gap-4">
        <span id={hintId} class={HINT}>
          Optional
        </span>
        <Show when={props.row.held || props.row.value !== ""}>
          <ClearButton prompt={props.row.prompt} onClick={clear} />
        </Show>
      </div>
      <Show when={props.row.retired !== null}>
        <Notice id={retiredId} size="inline" tone="warn" class="mt-2 wrap-anywhere">
          {`${props.row.retired} is no longer on offer. Please choose again.`}
        </Notice>
      </Show>
      <Show
        when={props.question.kind === "text"}
        fallback={
          <div class="mt-5 md:mt-3">
            <RadioGroup
              box="native"
              size="sm"
              touch
              orientation={props.question.kind === "yes_no" ? "horizontal" : "vertical"}
              value={props.row.value}
              onChange={answer}
              aria-labelledby={promptId}
              aria-describedby={describedBy()}
            >
              <For each={choices()} keyed={(choice) => choice.id}>
                {(choice) => (
                  <RadioGroupItem
                    value={choice().id}
                    label={<span class="wrap-anywhere">{choice().label}</span>}
                  />
                )}
              </For>
            </RadioGroup>
          </div>
        }
      >
        <Input
          fill="ink"
          size="touch"
          class="mt-3"
          id={fieldId}
          type="text"
          value={props.row.value}
          onInput={(e) => answer(e.currentTarget.value)}
          maxlength={MAX_TEXT_ANSWER_CHARS}
          autocomplete="off"
          readonly={props.locked}
          aria-describedby={describedBy()}
          aria-invalid={props.errorId === undefined ? undefined : "true"}
        />
      </Show>
    </div>
  );
}

function FixedAnswer(props: Omit<QuestionProps, "question" | "errorId">) {
  let root: HTMLDivElement | undefined;

  function change(e: MouseEvent, draft: null | undefined) {
    if (props.locked) return;
    props.onAnswer(props.row.key, draft);
    flush();
    moveFocus(root?.querySelector("button") ?? undefined, pressedByPointer(e));
  }

  return (
    <div ref={root}>
      <p class={PROMPT}>{props.row.prompt}</p>
      <div class="mt-1 flex min-h-6 items-center justify-between gap-4">
        <Show
          when={props.row.cleared}
          fallback={
            <>
              <p class="font-body text-text text-ui-sm min-w-0 wrap-anywhere">{props.row.words}</p>
              <ClearButton prompt={props.row.prompt} onClick={(e) => change(e, null)} />
            </>
          }
        >
          <p class={HINT}>Cleared</p>
          <Button variant="touchLink" class={CLEAR} onClick={(e) => change(e, undefined)}>
            <span>
              Undo<span class="sr-only">: {props.row.prompt}</span>
            </span>
          </Button>
        </Show>
      </div>
    </div>
  );
}

function ClearButton(props: { prompt: string; onClick: (e: MouseEvent) => void }) {
  return (
    <Button variant="touchLink" class={CLEAR} onClick={(e) => props.onClick(e)}>
      <span>
        Clear <span class="sr-only">your answer: {props.prompt}</span>
      </span>
    </Button>
  );
}

/** Answers on file in words, once RSVPs have closed and nothing can change. */
export function RsvpAnswersOnFile(props: {
  rows: readonly AnswerRow[];
  /** That the couple cannot see these answers, when they cannot. */
  note?: string;
}) {
  return (
    <div class="flex flex-col gap-4">
      <dl class="flex flex-col gap-4">
        <For each={props.rows} keyed={(row) => row.key}>
          {(row) => (
            <div>
              <dt class="font-body text-text-muted text-ui-sm leading-ui-snug wrap-anywhere">
                {row().prompt}
              </dt>
              <dd class="font-body text-text text-ui-base leading-ui-snug mt-1 wrap-anywhere">
                {row().words}
              </dd>
            </div>
          )}
        </For>
      </dl>
      <Show when={props.note}>
        <p class={HINT}>{props.note}</p>
      </Show>
    </div>
  );
}
