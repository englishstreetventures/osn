import {
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_OPTION_LABEL_CHARS,
  MAX_QUESTION_PROMPT_CHARS,
} from "@cire/dietary";
import Button from "@cire/ui/button";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { createSignal, createUniqueId, flush, For, Show } from "solid-js";

import { HINT } from "../lib/question-look";
import type { QuestionKind, QuestionScope } from "../lib/record-reply";
import { LIMITS, type NewQuestion, wordingFault } from "../lib/rsvp-questions-api";
import { TOUCH_TARGET } from "../lib/touch-target";

const KINDS = [
  { kind: "meal", label: "A meal choice", example: "What would you like for dinner?" },
  { kind: "single_choice", label: "One choice from a list", example: "Which bus suits you?" },
  { kind: "yes_no", label: "Yes or no", example: "Would you like a seat on the bus?" },
  { kind: "text", label: "A short answer", example: "Which song gets you dancing?" },
] as const;

const GROUP_LABEL = "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase";

const isKind = (value: string): value is QuestionKind => KINDS.some(({ kind }) => kind === value);

/** A question being written, before it is asked. */
export interface QuestionDraft {
  kind: QuestionKind;
  scope: QuestionScope;
  prompt: string;
  choices: readonly string[];
}

/** A new question, as the form opens on it. */
export const emptyDraft = (hasMeal: boolean): QuestionDraft => ({
  kind: hasMeal ? "single_choice" : "meal",
  scope: "person",
  prompt: "",
  choices: ["", ""],
});

const takesChoices = (kind: QuestionKind) => kind === "meal" || kind === "single_choice";

interface QuestionFormProps {
  eventId: string;
  eventName: string;
  draft: QuestionDraft;
  onDraft: (draft: QuestionDraft) => void;
  /** The event already asks for a meal, so this can't. */
  hasMeal: boolean;
  saving: boolean;
  /** Why the last save went nowhere. */
  error: string | null;
  onAdd: (question: NewQuestion) => void;
  onCancel: () => void;
}

/**
 * The form that asks guests something new: the kind of answer and who gives
 * it, which stay as they are once the question is added, its words, and the
 * choices of a kind that offers them. The page holds the draft, so it outlives
 * a switch to another event.
 */
export default function QuestionForm(props: QuestionFormProps) {
  const [tried, setTried] = createSignal(false);
  const fixedId = createUniqueId();
  const kindId = createUniqueId();
  const scopeId = createUniqueId();
  const choicesId = createUniqueId();
  let root: HTMLFormElement | undefined;

  const patch = (next: Partial<QuestionDraft>) => props.onDraft({ ...props.draft, ...next });
  const choices = () => props.draft.choices;
  const written = () => choices().filter((label) => label.trim() !== "");

  const promptFault = () => wordingFault(props.draft.prompt, MAX_QUESTION_PROMPT_CHARS);
  const choiceFault = (label: string) =>
    label.trim() === "" ? null : wordingFault(label, MAX_OPTION_LABEL_CHARS);
  const tooFew = () => takesChoices(props.draft.kind) && written().length < 2;
  const mealTwice = () => props.draft.kind === "meal" && props.hasMeal;
  const fits = () =>
    promptFault() === null &&
    !mealTwice() &&
    (!takesChoices(props.draft.kind) || (!tooFew() && written().every((l) => !choiceFault(l))));

  const faults = (fault: string | null) => (tried() && fault !== null ? [fault] : undefined);

  const example = () => KINDS.find(({ kind }) => kind === props.draft.kind)?.example;

  const focusFirst = (selector: string) => {
    flush();
    root?.querySelector<HTMLElement>(selector)?.focus();
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (props.saving) return;
    setTried(true);
    if (!fits()) return focusFirst("[aria-invalid=true]");
    const { kind, scope, prompt } = props.draft;
    const asked = { eventId: props.eventId, kind, prompt };
    if (!takesChoices(kind)) return props.onAdd({ ...asked, scope });
    props.onAdd({ ...asked, scope: kind === "meal" ? "person" : scope, options: written() });
  };

  const addChoice = () => {
    patch({ choices: [...choices(), ""] });
    flush();
    root?.querySelector<HTMLInputElement>("[data-choice]:last-child input")?.focus();
  };

  const removeChoice = (index: number) => {
    patch({ choices: choices().filter((_, i) => i !== index) });
    flush();
    const fields = root?.querySelectorAll<HTMLInputElement>("[data-choice] input");
    fields?.item(Math.max(0, index - 1)).focus();
  };

  return (
    <form
      ref={(el) => (root = el)}
      data-question-form
      aria-label={`Add a question for ${props.eventName}`}
      class="border-gold/30 bg-surface/60 flex flex-col gap-4 rounded-sm border p-4"
      onSubmit={submit}
    >
      <p id={fixedId} class={HINT}>
        How guests answer and who answers can&apos;t be changed once the question is added.
      </p>

      <div class="flex min-w-0 flex-col gap-1.5">
        <p id={kindId} class={GROUP_LABEL}>
          Answer
        </p>
        <RadioGroup
          box="native"
          size="sm"
          touch
          orientation="vertical"
          value={props.draft.kind}
          onChange={(value) => isKind(value) && patch({ kind: value })}
          disabled={props.saving}
          aria-labelledby={kindId}
          aria-describedby={fixedId}
        >
          <For each={KINDS}>
            {({ kind, label }) => (
              <RadioGroupItem
                value={kind}
                label={label}
                disabled={kind === "meal" && props.hasMeal}
                description={kind === "meal" && props.hasMeal ? LIMITS.meal_exists : undefined}
              />
            )}
          </For>
        </RadioGroup>
      </div>

      <Show
        when={props.draft.kind !== "meal"}
        fallback={<p class={HINT}>A meal is asked of each guest who is coming.</p>}
      >
        <div class="flex min-w-0 flex-col gap-1.5">
          <p id={scopeId} class={GROUP_LABEL}>
            Who answers
          </p>
          <RadioGroup
            box="native"
            size="sm"
            touch
            orientation="vertical"
            value={props.draft.scope}
            onChange={(value) => patch({ scope: value === "household" ? "household" : "person" })}
            disabled={props.saving}
            aria-labelledby={scopeId}
            aria-describedby={fixedId}
          >
            <RadioGroupItem value="person" label="Each guest who is coming" />
            <RadioGroupItem value="household" label="The household, once" />
          </RadioGroup>
        </div>
      </Show>

      <Field label="Question" errors={faults(promptFault())} class="min-w-0">
        {(field) => (
          <Input
            size="form"
            {...field}
            type="text"
            dir="auto"
            autocomplete="off"
            value={props.draft.prompt}
            maxlength={MAX_QUESTION_PROMPT_CHARS}
            placeholder={example()}
            onInput={(e) => patch({ prompt: e.currentTarget.value })}
            disabled={props.saving}
          />
        )}
      </Field>

      <Show when={takesChoices(props.draft.kind)}>
        <Fieldset legend="Choices" class="min-w-0">
          <div class="flex flex-col gap-2">
            <For each={choices()} keyed={false}>
              {(label, i) => (
                <div data-choice>
                  <Field
                    label={`Choice ${i + 1}`}
                    labelHidden
                    errors={faults(choiceFault(label()))}
                    class="min-w-0"
                  >
                    {(field) => (
                      <div class="flex items-center gap-2">
                        <div class="min-w-0 flex-1">
                          <Input
                            size="form"
                            {...field}
                            type="text"
                            dir="auto"
                            autocomplete="off"
                            value={label()}
                            maxlength={MAX_OPTION_LABEL_CHARS}
                            aria-describedby={
                              [field["aria-describedby"], tried() && tooFew() && choicesId]
                                .filter(Boolean)
                                .join(" ") || undefined
                            }
                            aria-invalid={
                              tried() &&
                              (choiceFault(label()) !== null || (tooFew() && !label().trim()))
                                ? "true"
                                : undefined
                            }
                            onInput={(e) => {
                              const typed = e.currentTarget.value;
                              patch({
                                choices: choices().map((was, at) => (at === i ? typed : was)),
                              });
                            }}
                            disabled={props.saving}
                          />
                        </div>
                        <Show when={choices().length > 2}>
                          <Button
                            variant="bareDanger"
                            size="icon"
                            type="button"
                            aria-label={`Remove choice ${i + 1}`}
                            onClick={() => removeChoice(i)}
                          >
                            ✕
                          </Button>
                        </Show>
                      </div>
                    )}
                  </Field>
                </div>
              )}
            </For>
            <Show when={tried() && tooFew()}>
              <Notice id={choicesId} size="inline" tone="danger" alert>
                Give at least two choices.
              </Notice>
            </Show>
            <Show when={choices().length < MAX_LIVE_OPTIONS_PER_QUESTION}>
              <Button
                variant="outline"
                size="sm"
                type="button"
                class={`self-start ${TOUCH_TARGET}`}
                onClick={addChoice}
              >
                Add another choice
              </Button>
            </Show>
          </div>
        </Fieldset>
      </Show>

      <Show when={props.error ?? (tried() && mealTwice() ? LIMITS.meal_exists : null)}>
        {(words) => (
          <Notice size="inline" tone="danger" alert>
            {words()}
          </Notice>
        )}
      </Show>

      <div class="flex flex-wrap items-center gap-2">
        <Button variant="primary" type="submit" aria-disabled={props.saving ? "true" : undefined}>
          {props.saving ? "Adding…" : "Add question"}
        </Button>
        <Button
          variant="quiet"
          type="button"
          onClick={() => props.onCancel()}
          disabled={props.saving}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
