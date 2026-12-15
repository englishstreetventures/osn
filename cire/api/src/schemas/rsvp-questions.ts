import { RSVP_QUESTION_KINDS, RSVP_QUESTION_SCOPES } from "@cire/db";
import type { RsvpQuestionKind } from "@cire/db";
import {
  hasHiddenCharacter,
  MAX_LIVE_OPTIONS_PER_QUESTION,
  MAX_OPTION_LABEL_CHARS,
  MAX_QUESTION_PROMPT_CHARS,
  MAX_QUESTIONS_PER_EVENT,
  normaliseRsvpText,
} from "@cire/dietary";
import { Schema, SchemaTransformation } from "effect";

/** Whether a question of `kind` offers options to choose from. */
export const takesOptions = (kind: RsvpQuestionKind): boolean =>
  kind === "single_choice" || kind === "meal";

const Id = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[\w-]+$/),
);

const wording = (max: number) =>
  Schema.String.check(Schema.isMaxLength(max * 4)).pipe(
    Schema.decodeTo(
      Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(max),
        Schema.makeFilter((value: string) =>
          hasHiddenCharacter(value)
            ? "Must not contain invisible or control characters"
            : undefined,
        ),
      ),
      SchemaTransformation.transform({ decode: normaliseRsvpText, encode: (value) => value }),
    ),
  );

const Prompt = wording(MAX_QUESTION_PROMPT_CHARS);
const Label = wording(MAX_OPTION_LABEL_CHARS);

const fitsKind = Schema.makeFilter(
  (body: { kind: RsvpQuestionKind; scope: string; options?: readonly string[] }) => {
    if (body.kind === "meal" && body.scope !== "person") return "A meal is asked per person";
    if (body.options !== undefined && body.options.length > 0 && !takesOptions(body.kind)) {
      return "Only a choice or meal question has options";
    }
    return undefined;
  },
);

/** A new question at an event, with the options it starts with. */
export const CreateQuestionBody = Schema.Struct({
  eventId: Id,
  kind: Schema.Literals(RSVP_QUESTION_KINDS),
  scope: Schema.Literals(RSVP_QUESTION_SCOPES),
  prompt: Prompt,
  options: Schema.optional(
    Schema.Array(Label).check(Schema.isMaxLength(MAX_LIVE_OPTIONS_PER_QUESTION)),
  ),
}).check(fitsKind);
export type CreateQuestionBody = Schema.Schema.Type<typeof CreateQuestionBody>;

/** A question's new prompt. Its kind and scope never change. */
export const UpdateQuestionBody = Schema.Struct({ prompt: Prompt });
export type UpdateQuestionBody = Schema.Schema.Type<typeof UpdateQuestionBody>;

/** Retire a question or option, or bring it back. */
export const SetRetiredBody = Schema.Struct({ retired: Schema.Boolean });
export type SetRetiredBody = Schema.Schema.Type<typeof SetRetiredBody>;

/** An event's questions in their new order. */
export const ReorderQuestionsBody = Schema.Struct({
  eventId: Id,
  orderedIds: Schema.Array(Id).check(Schema.isMaxLength(MAX_QUESTIONS_PER_EVENT)),
});
export type ReorderQuestionsBody = Schema.Schema.Type<typeof ReorderQuestionsBody>;

/** A new option's label, or an option's new label. */
export const OptionBody = Schema.Struct({ label: Label });
export type OptionBody = Schema.Schema.Type<typeof OptionBody>;

/** The questions read's query: the event to read. */
export const QuestionsQuery = Schema.Struct({ event: Id });
export type QuestionsQuery = Schema.Schema.Type<typeof QuestionsQuery>;
