import {
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_OPTION_LABEL_CHARS,
  MAX_OPTIONS_PER_QUESTION,
  MAX_QUESTION_PROMPT_CHARS,
} from "@cire/dietary";
import Button from "@cire/ui/button";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, flush, For, Show } from "solid-js";

import { HINT, TEXT_BUTTON, WORDS } from "../lib/question-look";
import {
  LIMITS,
  QUESTION_ANSWERED,
  type QuestionOption,
  type RsvpQuestion,
  wordingFault,
} from "../lib/rsvp-questions-api";
import { isReturning, returned } from "../lib/undo-delete";

/** Whether a kind of question offers choices of its own to keep. */
export const offersChoices = (question: RsvpQuestion): boolean =>
  question.kind === "meal" || question.kind === "single_choice";

/** The name one choice's delete goes by while it can be taken back. */
export const choiceKey = (optionId: string): string => `choice:${optionId}`;

/** What an edit changes: new words, and a choice written but not yet added. */
export interface Rewording {
  prompt?: string;
  labels: readonly { optionId: string; label: string }[];
  added?: string;
}

interface QuestionEditorProps {
  question: RsvpQuestion;
  /** A choice whose delete can still be taken back is not drawn. */
  isHidden: (id: string) => boolean;
  /** Why the last change to this question went nowhere. */
  error: string | null;
  /** Send every change. False when one was refused. */
  onSave: (changes: Rewording) => Promise<boolean>;
  onAddChoice: (label: string) => Promise<boolean>;
  onRetireChoice: (option: QuestionOption, retired: boolean) => void;
  onDeleteChoice: (option: QuestionOption, click: MouseEvent) => void;
  onClose: () => void;
}

const choseWords = (count: number) => {
  if (count === 0) return "Someone chose this";
  return count === 1 ? "1 answer chose this" : `${count} answers chose this`;
};

/**
 * One question, open for changes. Words nobody has answered are fields, saved
 * together; words somebody has answered are fixed, with the reason. Adding,
 * retiring and deleting a choice each happen at once.
 */
export default function QuestionEditor(props: QuestionEditorProps) {
  const [prompt, setPrompt] = createSignal<string | null>(null);
  const [labels, setLabels] = createSignal<ReadonlyMap<string, string>>(new Map());
  const [added, setAdded] = createSignal("");
  const [tried, setTried] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  let root: HTMLFormElement | undefined;

  const promptOpen = () => props.question.answerCount === 0;
  const typedPrompt = () => prompt() ?? props.question.prompt;
  const options = () => props.question.options.filter(({ id }) => !props.isHidden(id));
  const live = () => props.question.options.filter(({ retired }) => !retired);
  const canReword = (option: QuestionOption) => !option.chosen && !option.retired;
  const typedLabel = (option: QuestionOption) => labels().get(option.id) ?? option.label;

  const limit = () => {
    if (live().length >= MAX_LIVE_OPTIONS_PER_QUESTION) return LIMITS.option_limit;
    return props.question.options.length >= MAX_OPTIONS_PER_QUESTION
      ? LIMITS.option_history_limit
      : null;
  };

  const changes = (): Rewording => ({
    prompt: promptOpen() && typedPrompt() !== props.question.prompt ? typedPrompt() : undefined,
    labels: options()
      .filter((option) => canReword(option) && typedLabel(option) !== option.label)
      .map((option) => ({ optionId: option.id, label: typedLabel(option) })),
    added: limit() === null && added().trim() !== "" ? added() : undefined,
  });
  const dirty = () => {
    const { prompt: reworded, labels: relabelled, added: extra } = changes();
    return reworded !== undefined || relabelled.length > 0 || extra !== undefined;
  };

  const promptFault = () =>
    promptOpen() ? wordingFault(typedPrompt(), MAX_QUESTION_PROMPT_CHARS) : null;
  const labelFault = (option: QuestionOption) =>
    canReword(option) ? wordingFault(typedLabel(option), MAX_OPTION_LABEL_CHARS) : null;
  const addedFault = () =>
    added().trim() === "" ? null : wordingFault(added(), MAX_OPTION_LABEL_CHARS);
  const fits = () =>
    promptFault() === null &&
    addedFault() === null &&
    options().every((option) => labelFault(option) === null);
  const faults = (fault: string | null) => (tried() && fault !== null ? [fault] : undefined);

  const focusOn = (selector: string) => {
    flush();
    root?.querySelector<HTMLElement>(selector)?.focus();
  };

  const guarded = async (send: () => Promise<boolean>): Promise<boolean> => {
    setTried(true);
    flush();
    if (!fits()) {
      focusOn("[aria-invalid=true]");
      return false;
    }
    setSaving(true);
    flush();
    try {
      return await send();
    } finally {
      setSaving(false);
      flush();
      if (root?.isConnected && document.activeElement === document.body) {
        focusOn("[data-editor-close]");
      }
    }
  };

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (saving() || !dirty()) return;
    if (await guarded(() => props.onSave(changes()))) props.onClose();
  };

  const addChoice = async () => {
    if (saving()) return;
    const label = added();
    if (label.trim() === "") return focusOn("[data-new-choice] input");
    if (!(await guarded(() => props.onAddChoice(label)))) return;
    setAdded("");
    if (!root?.contains(document.activeElement)) return;
    focusOn(limit() === null ? "[data-new-choice] input" : "[data-editor-close]");
  };

  return (
    <form
      ref={(el) => (root = el)}
      data-question-editor
      aria-label={`Edit “${props.question.prompt}”`}
      class="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      <Show
        when={promptOpen()}
        fallback={
          <div class="flex flex-col gap-1">
            <p dir="auto" class={WORDS}>
              {props.question.prompt}
            </p>
            <Show when={props.error !== QUESTION_ANSWERED}>
              <p class={HINT}>{QUESTION_ANSWERED}</p>
            </Show>
          </div>
        }
      >
        <Field label="Question" errors={faults(promptFault())} class="min-w-0">
          {(field) => (
            <Input
              size="form"
              {...field}
              type="text"
              dir="auto"
              autocomplete="off"
              value={typedPrompt()}
              maxlength={MAX_QUESTION_PROMPT_CHARS}
              onInput={(e) => setPrompt(e.currentTarget.value)}
              disabled={saving()}
            />
          )}
        </Field>
      </Show>

      <Show when={offersChoices(props.question)}>
        <Fieldset legend="Choices" class="min-w-0">
          <div class="flex flex-col gap-4">
            <div class="flex flex-col gap-3">
              <ul class="flex flex-col gap-3">
                <For each={options()} keyed={({ id }) => id}>
                  {(option) => (
                    <li
                      data-choice={option().id}
                      class={[
                        "flex flex-wrap items-center gap-x-3 gap-y-2.5",
                        { "row-return": isReturning(choiceKey(option().id)) },
                      ]}
                      onAnimationEnd={(e) => {
                        if (e.target === e.currentTarget) returned(choiceKey(option().id));
                      }}
                    >
                      <div class="min-w-40 flex-1 max-[20rem]:min-w-[min(100%,10rem)]">
                        <Show
                          when={canReword(option())}
                          fallback={
                            <p dir="auto" class={[WORDS, { "text-text-muted": option().retired }]}>
                              {option().label}
                            </p>
                          }
                        >
                          <Field
                            label={`Words of “${option().label}”`}
                            labelHidden
                            errors={faults(labelFault(option()))}
                          >
                            {(field) => (
                              <Input
                                size="form"
                                {...field}
                                type="text"
                                dir="auto"
                                autocomplete="off"
                                value={typedLabel(option())}
                                maxlength={MAX_OPTION_LABEL_CHARS}
                                onInput={(e) => {
                                  const typed = e.currentTarget.value;
                                  setLabels((was) => new Map(was).set(option().id, typed));
                                }}
                                disabled={saving()}
                              />
                            )}
                          </Field>
                        </Show>
                        <Show when={option().retired || option().chosen}>
                          <p class={HINT}>
                            <Show when={option().retired}>
                              No longer offered
                              <Show when={option().chosen}> · </Show>
                            </Show>
                            <Show when={option().chosen}>
                              <span>{choseWords(option().shownCount)}</span>
                            </Show>
                          </p>
                        </Show>
                      </div>
                      <div class="flex shrink-0 items-center gap-4">
                        <Show
                          when={!option().retired || live().length < MAX_LIVE_OPTIONS_PER_QUESTION}
                        >
                          <Button
                            variant="subtle"
                            size="sm"
                            type="button"
                            class={TEXT_BUTTON}
                            aria-label={`${option().retired ? "Restore" : "Retire"} choice “${option().label}”`}
                            onClick={() => props.onRetireChoice(option(), !option().retired)}
                          >
                            {option().retired ? "Restore" : "Retire"}
                          </Button>
                        </Show>
                        <Show when={!option().chosen}>
                          <Button
                            variant="bareDanger"
                            size="sm"
                            type="button"
                            class={TEXT_BUTTON}
                            data-undo-key={choiceKey(option().id)}
                            aria-label={`Delete choice “${option().label}”`}
                            onClick={(e) => props.onDeleteChoice(option(), e)}
                          >
                            Delete
                          </Button>
                        </Show>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={live().length === 0}>
                <p class={HINT}>Guests aren&apos;t asked this until it offers a choice.</p>
              </Show>
              <Show when={options().some(({ chosen }) => chosen)}>
                <p class={HINT}>
                  A choice someone has chosen keeps its words. Retire it to stop offering it: anyone
                  who chose it keeps it until they change their answer.
                </p>
              </Show>
            </div>
            <Show when={limit() === null} fallback={<p class={HINT}>{limit()}</p>}>
              <div data-new-choice>
                <Field label="New choice" errors={faults(addedFault())} class="min-w-0">
                  {(field) => (
                    <div class="flex items-center gap-2">
                      <div class="min-w-0 flex-1">
                        <Input
                          size="form"
                          {...field}
                          type="text"
                          dir="auto"
                          autocomplete="off"
                          value={added()}
                          maxlength={MAX_OPTION_LABEL_CHARS}
                          onInput={(e) => setAdded(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key !== "Enter" || e.isComposing) return;
                            e.preventDefault();
                            void addChoice();
                          }}
                          disabled={saving()}
                        />
                      </div>
                      <Button
                        variant="outline"
                        size="form"
                        type="button"
                        class="shrink-0"
                        onClick={() => void addChoice()}
                      >
                        Add choice
                      </Button>
                    </div>
                  )}
                </Field>
              </div>
            </Show>
          </div>
        </Fieldset>
      </Show>

      <Show when={props.error}>
        {(words) => (
          <Notice size="inline" tone="danger" alert>
            {words()}
          </Notice>
        )}
      </Show>

      <div class="flex flex-wrap items-center gap-2">
        <Show when={dirty() || saving()}>
          <Button variant="primary" type="submit" aria-disabled={saving() ? "true" : undefined}>
            {saving() ? "Saving…" : "Save question"}
          </Button>
        </Show>
        <Button variant="quiet" type="button" data-editor-close onClick={() => props.onClose()}>
          {dirty() ? "Cancel" : "Done"}
        </Button>
      </div>
    </form>
  );
}
