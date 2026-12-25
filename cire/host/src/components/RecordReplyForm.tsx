import { formatDietaryCell, MAX_TEXT_ANSWER_CHARS } from "@cire/dietary";
import Button, { proseLinkClass } from "@cire/ui/button";
import DietaryPresetsInline from "@cire/ui/dietary-presets";
import DietaryPresets from "@cire/ui/dietary-presets-popover";
import Eyebrow from "@cire/ui/eyebrow";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { RadioGroup, RadioGroupItem } from "@shared/ui/ui/radio-group";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import { createMemo, createUniqueId, flush, For, onSettled, Show, untrack } from "solid-js";

import { optionalLabel } from "../lib/optional-label";
import { CIRE_MARKETING_URL } from "../lib/osn";
import { HINT, TEXT_BUTTON, WORDS } from "../lib/question-look";
import {
  type AnswerRow,
  answerRows,
  asksConsent,
  type AskedQuestion,
  attestation,
  dietaryEdited,
  dietaryOf,
  guestName,
  hiddenNote,
  isPlusOne,
  land,
  maybeNote,
  openForm,
  type OpenedRow,
  type QuestionScope,
  quoted,
  type RemovalKind,
  removalWords,
  renamedTo,
  type ReplyRead,
  savable,
  shortName,
  statusOf,
  unreadWords,
} from "../lib/record-reply";
import { CONSENT_BOX, type EditorView, type ReplyEditor } from "../lib/reply-editor";
import type { RsvpStatus } from "../lib/rsvp-filter";
import HollowWait from "./HollowWait";

interface RecordReplyFormProps {
  editor: ReplyEditor;
  /** Drawn in the phone list: the dietary picker opens in place. */
  compact: boolean;
  /** Whether anyone else of the household is coming to the event. */
  othersComing: boolean;
  /** Save; with the list the host was shown, once they confirmed it. */
  onSave: (confirmed?: readonly RemovalKind[]) => void;
  onCancel: () => void;
}

const YES_NO = [
  { id: "yes", label: "Yes" },
  { id: "no", label: "No" },
] as const;

const SAMPLE_QUESTION: AskedQuestion = {
  id: "sample",
  kind: "meal",
  scope: "person",
  prompt: "What would you like for dinner?",
  rev: 0,
  options: ["Slow-roast lamb", "Barramundi", "Mushroom risotto"].map((label) => ({
    id: label,
    label,
  })),
};

const SAMPLE_ROW: AnswerRow = {
  questionId: SAMPLE_QUESTION.id,
  prompt: SAMPLE_QUESTION.prompt,
  question: SAMPLE_QUESTION,
  value: "",
  words: "",
  retired: null,
  held: false,
  cleared: false,
  given: null,
};

/**
 * The form while its reply is being read, for a page that knows only whose it
 * is: the form itself on a sample yes, to be drawn hollow.
 */
export function ReplyFormSample(props: { opened: OpenedRow; compact: boolean }) {
  const { opened } = untrack(() => props);
  const read: ReplyRead = {
    name: `${opened.firstName} ${opened.lastName}`.trim(),
    plusOne: false,
    reply: { status: "attending", dietary: "", dietaryPresets: [], consentSource: "guest" },
    canAsk: true,
    questions: [SAMPLE_QUESTION],
    answers: [],
    hidden: [],
    removedBy: { declined: [], maybe: [] },
    basis: "",
  };
  const view: EditorView = {
    form: land(openForm(opened), read),
    reading: false,
    unread: null,
    error: null,
    confirming: null,
    saving: false,
  };
  const nothing = () => {};
  return (
    <RecordReplyForm
      editor={{
        opened,
        view: () => view,
        change: nothing,
        answer: nothing,
        tick: nothing,
        retry: nothing,
        keepForm: nothing,
        save: async () => null,
        close: nothing,
      }}
      compact={props.compact}
      othersComing={false}
      onSave={nothing}
      onCancel={nothing}
    />
  );
}

/**
 * The form an editor records one guest's reply in: the status, the dietary
 * requirements, the couple's questions, and one box for the guest's consent to
 * whatever is new. `record-reply.ts` decides what shows and what a save sends,
 * and `reply-editor.ts` reads and saves; this draws them.
 */
export default function RecordReplyForm(props: RecordReplyFormProps) {
  const view = () => props.editor.view();
  const form = () => view().form;
  const status = createMemo(() => statusOf(form()));
  const dietary = createMemo(() => dietaryOf(form()));
  const row = props.editor.opened;

  const keepsId = createUniqueId();
  const errorId = createUniqueId();
  const unreadId = createUniqueId();
  let statusField: HTMLSelectElement | undefined;

  const stored = createMemo(() => {
    const reply = form().read ? form().read?.reply : row.reply;
    return reply ? formatDietaryCell(reply.dietaryPresets, reply.dietary) : "";
  });
  const keeps = () => status() !== "declined" && stored() !== "" && !dietaryEdited(form());
  const blocked = () => view().unread !== null && !savable(form());
  const errorAbout = (part: string) =>
    view().error?.about === part && !view().saving ? errorId : undefined;

  const saveDescribedBy = () => {
    const ids = [keeps() && keepsId, blocked() && unreadId].filter((id) => id !== false);
    return ids.length > 0 ? ids.join(" ") : undefined;
  };

  const picker = {
    get value() {
      return dietary().presets;
    },
    onChange: (presets: readonly string[]) => props.editor.change({ dietaryPresets: presets }),
    get disabled() {
      return view().saving;
    },
    label: `Dietary requirements for ${`${row.firstName} ${row.lastName}`.trim()}`,
  };

  const confirming = heldWhileClosing(() => view().confirming);

  const holdStatus = (el: HTMLSelectElement) => {
    statusField = el;
  };

  const retry = () => {
    props.editor.retry();
    flush();
    statusField?.focus({ preventScroll: true });
  };

  return (
    <>
      <form
        class="border-gold/30 bg-surface/60 flex flex-col gap-3 rounded-sm border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSave();
        }}
      >
        <p class="font-body text-text text-ui-sm wrap-anywhere">
          Recording for <span class="text-gold-ink">{guestName(form())}</span>
        </p>

        <Show when={renamedTo(form())} fallback={fields()}>
          {(name) => (
            <>
              <Notice tone="warn" size="inline" alert>
                This plus-one is now {name()}. Close this and open their reply again.
              </Notice>
              <div>
                <Button variant="quiet" type="button" onClick={() => props.onCancel()}>
                  Close
                </Button>
              </div>
            </>
          )}
        </Show>
      </form>

      <Modal
        open={view().confirming !== null}
        onClose={() => props.editor.keepForm()}
        label={confirmTitle()}
        class="w-full max-w-md"
      >
        <Show when={confirming()}>
          {(kinds) => {
            let cancel: HTMLButtonElement | undefined;
            onSettled(() => {
              cancel?.focus();
            });
            return (
              <div class="flex flex-col gap-4">
                <p class="font-display text-text text-ui-md leading-ui-tight font-light wrap-anywhere">
                  {confirmTitle()}
                </p>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal wrap-anywhere">
                  {removalWords(form(), kinds())}
                </p>
                <div class="flex flex-wrap justify-end gap-2">
                  <Button
                    ref={(el) => (cancel = el)}
                    variant="quiet"
                    type="button"
                    autofocus
                    onClick={() => props.editor.keepForm()}
                  >
                    Cancel
                  </Button>
                  <Button variant="danger" type="button" onClick={() => props.onSave(kinds())}>
                    Record the {status() === "declined" ? "no" : "maybe"}
                  </Button>
                </div>
              </div>
            );
          }}
        </Show>
      </Modal>
    </>
  );

  function confirmTitle() {
    return `Record a ${status() === "declined" ? "no" : "maybe"} for ${shortName(form())}?`;
  }

  function fields() {
    return (
      <>
        <Field label="Status">
          {(field) => (
            <Select
              size="form"
              {...field}
              ref={holdStatus}
              value={status()}
              onChange={(e) => props.editor.change({ status: e.currentTarget.value as RsvpStatus })}
              disabled={view().saving}
            >
              <option value="attending">Attending</option>
              <option value="declined">Declined</option>
              <option value="maybe">Maybe</option>
            </Select>
          )}
        </Field>

        <Show when={status() !== "declined"}>
          <Fieldset legend={optionalLabel("Dietary requirements")} class="min-w-0">
            <div class="flex flex-col gap-3">
              <div>
                <Show when={props.compact} fallback={<DietaryPresets {...picker} />}>
                  <DietaryPresetsInline {...picker} />
                </Show>
              </div>

              <Field label="Anything else">
                {(field) => (
                  <Textarea
                    {...field}
                    rows={2}
                    maxlength={500}
                    value={dietary().text}
                    onInput={(e) => props.editor.change({ dietaryText: e.currentTarget.value })}
                    disabled={view().saving}
                  />
                )}
              </Field>
            </div>
          </Fieldset>
        </Show>

        <Show when={keeps()}>
          <p id={keepsId} class="font-body text-text-muted text-ui-sm wrap-anywhere">
            Saving without changing these keeps the dietary requirements already given: {stored()}.
          </p>
        </Show>

        <Show when={view().reading}>
          <HollowWait says="Loading questions…">
            <div class="pt-2 max-md:pb-3">
              <Question
                row={SAMPLE_ROW}
                question={SAMPLE_QUESTION}
                locked={false}
                errorId={undefined}
                onAnswer={() => {}}
              />
            </div>
          </HollowWait>
        </Show>
        <Show when={view().unread}>
          {(unread) => (
            <Notice
              id={unreadId}
              tone="warn"
              size="sm"
              alert
              action={
                unread().retry ? <NoticeAction onClick={retry}>Try again</NoticeAction> : undefined
              }
            >
              {unreadWords(form(), unread().text)}
            </Notice>
          )}
        </Show>

        {answers("person")}
        <Show when={maybeNote(form(), props.othersComing)}>
          {(note) => <p class={`${HINT} wrap-anywhere`}>{note()}</p>}
        </Show>
        {answers("household")}

        <Show when={asksConsent(form())}>
          <Checkbox
            box="native"
            size="sm"
            touch
            checked={form().ticked !== null}
            onChange={(on) => props.editor.tick(on)}
            disabled={view().saving}
            aria-describedby={errorAbout(CONSENT_BOX)}
            aria-invalid={errorAbout(CONSENT_BOX) ? "true" : undefined}
            label={attestation(form()).text}
            note={
              <Show when={isPlusOne(form())}>
                <p class={HINT}>
                  Share our privacy notice with them:{" "}
                  <a
                    href={`${CIRE_MARKETING_URL}/privacy/`}
                    target="_blank"
                    rel="noopener noreferrer"
                    class={proseLinkClass()}
                  >
                    cireweddings.com/privacy<span class="sr-only"> (opens in a new tab)</span>
                  </a>
                </p>
              </Show>
            }
          />
        </Show>

        <Show when={view().error}>
          {(error) => (
            <Notice id={errorId} size="inline" tone="danger" alert class="wrap-anywhere">
              {error().text}
            </Notice>
          )}
        </Show>

        <div class="flex items-center gap-2 max-[20rem]:flex-wrap">
          <Button
            variant="primary"
            type="submit"
            aria-disabled={view().saving || blocked() ? "true" : undefined}
            aria-describedby={saveDescribedBy()}
          >
            {view().saving ? "Saving…" : "Save reply"}
          </Button>
          <Button
            variant="quiet"
            type="button"
            onClick={() => props.onCancel()}
            disabled={view().saving}
          >
            Cancel
          </Button>
        </div>
      </>
    );
  }

  function answers(scope: QuestionScope) {
    const rows = createMemo(() => answerRows(form(), scope));
    const note = () => hiddenNote(form(), scope);
    return (
      <Show when={rows().length > 0}>
        <div class="flex flex-col gap-5 pt-2 max-md:gap-8 max-md:pb-3">
          <Show when={scope === "household"}>
            <Eyebrow as="h3" tone="muted">
              For the household
            </Eyebrow>
          </Show>
          <Show when={note()}>{(words) => <p class={`${HINT} wrap-anywhere`}>{words()}</p>}</Show>
          <For each={rows()} keyed={(answerRow) => answerRow.questionId}>
            {(answerRow) => (
              <Show
                when={answerRow().question}
                fallback={
                  <FixedAnswer
                    row={answerRow()}
                    locked={view().saving}
                    onAnswer={props.editor.answer}
                  />
                }
              >
                {(question) => (
                  <Question
                    row={answerRow()}
                    question={question()}
                    locked={view().saving}
                    errorId={errorAbout(answerRow().questionId)}
                    onAnswer={props.editor.answer}
                  />
                )}
              </Show>
            )}
          </For>
        </div>
      </Show>
    );
  }
}

interface AnswerProps {
  row: AnswerRow;
  locked: boolean;
  onAnswer: ReplyEditor["answer"];
}

function Question(props: AnswerProps & { question: AskedQuestion; errorId: string | undefined }) {
  const promptId = createUniqueId();
  const fieldId = createUniqueId();
  const hintId = createUniqueId();
  const retiredId = createUniqueId();
  let root: HTMLDivElement | undefined;

  const describedBy = () =>
    [hintId, props.row.retired !== null && retiredId, props.errorId].filter(Boolean).join(" ");
  const choices = () => (props.question.kind === "yes_no" ? YES_NO : props.question.options);
  const isText = () => props.question.kind === "text";

  const clear = () => {
    props.onAnswer(props.row.questionId, null);
    flush();
    root?.querySelector("input")?.focus({ preventScroll: true });
  };

  return (
    <div ref={(el) => (root = el)} class="flex flex-col gap-2">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p class={`${WORDS} min-w-0`}>
          <Show
            when={isText()}
            fallback={
              <span id={promptId} dir="auto">
                {props.row.prompt}
              </span>
            }
          >
            <label for={fieldId} dir="auto">
              {props.row.prompt}
            </label>
          </Show>{" "}
          <span id={hintId} class="text-text-muted text-ui-sm">
            (optional)
          </span>
        </p>
        <Show when={props.row.held || props.row.value !== ""}>
          <TextButton
            name={`Clear the answer: ${props.row.prompt}`}
            locked={props.locked}
            onClick={clear}
          >
            Clear
          </TextButton>
        </Show>
      </div>
      <Show when={props.row.retired}>
        {(label) => (
          <Notice id={retiredId} size="inline" tone="warn" class="wrap-anywhere">
            {`${quoted(label())} is no longer on offer. It stays on file unless you choose again.`}
          </Notice>
        )}
      </Show>
      <div class={isText() ? "max-md:pt-0.5" : "max-md:pt-3.5"}>
        <Show
          when={isText()}
          fallback={
            <RadioGroup
              box="native"
              size="sm"
              touch
              orientation={props.question.kind === "yes_no" ? "horizontal" : "vertical"}
              value={props.row.value}
              onChange={(value) => props.onAnswer(props.row.questionId, value)}
              disabled={props.locked}
              aria-labelledby={promptId}
              aria-describedby={describedBy()}
            >
              <For each={choices()} keyed={(choice) => choice.id}>
                {(choice) => (
                  <RadioGroupItem
                    value={choice().id}
                    label={
                      <span dir="auto" class="wrap-anywhere">
                        {choice().label}
                      </span>
                    }
                  />
                )}
              </For>
            </RadioGroup>
          }
        >
          <Input
            size="form"
            id={fieldId}
            type="text"
            dir="auto"
            value={props.row.value}
            onInput={(e) => props.onAnswer(props.row.questionId, e.currentTarget.value)}
            maxlength={MAX_TEXT_ANSWER_CHARS}
            autocomplete="off"
            disabled={props.locked}
            aria-describedby={describedBy()}
            aria-invalid={props.errorId === undefined ? undefined : "true"}
          />
        </Show>
      </div>
    </div>
  );
}

function FixedAnswer(props: AnswerProps) {
  let root: HTMLDivElement | undefined;

  const change = (draft: null | undefined) => {
    props.onAnswer(props.row.questionId, draft);
    flush();
    root?.querySelector("button")?.focus({ preventScroll: true });
  };

  return (
    <div ref={(el) => (root = el)} class="flex flex-col gap-1">
      <p dir="auto" class={WORDS}>
        {props.row.prompt}
      </p>
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Show
          when={props.row.cleared}
          fallback={
            <>
              <p dir="auto" class="font-body text-text-muted text-ui-base min-w-0 wrap-anywhere">
                {props.row.words}
              </p>
              <TextButton
                name={`Clear the answer: ${props.row.prompt}`}
                locked={props.locked}
                onClick={() => change(null)}
              >
                Clear
              </TextButton>
            </>
          }
        >
          <p class="font-body text-text-muted text-ui-sm">Cleared when you save</p>
          <TextButton
            name={`Undo: ${props.row.prompt}`}
            locked={props.locked}
            onClick={() => change(undefined)}
          >
            Undo
          </TextButton>
        </Show>
      </div>
    </div>
  );
}

function TextButton(props: {
  name: string;
  locked: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <Button
      variant="subtle"
      size="sm"
      type="button"
      class={TEXT_BUTTON}
      aria-label={props.name}
      disabled={props.locked}
      onClick={() => props.onClick()}
    >
      {props.children}
    </Button>
  );
}
