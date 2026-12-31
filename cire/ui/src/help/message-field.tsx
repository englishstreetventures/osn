import { Field } from "@shared/ui/ui/field";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { TEXT_LIMIT, textProblem } from "./rules";

const COUNT_FROM = 400;
const NEARLY_FULL = 100;

const PROBLEM = {
  empty: "Write your message first.",
  long: `Your message is too long. Shorten it to ${TEXT_LIMIT.toLocaleString("en")} characters.`,
} as const;

/** The words for a message that cannot go, or none when it can. */
export function messageError(text: string): string | undefined {
  const problem = textProblem(text);
  return problem ? PROBLEM[problem] : undefined;
}

const characters = (count: number) => `${count} ${count === 1 ? "character" : "characters"}`;

function RoomLeft(props: { left: number }): JSX.Element {
  return (
    <span
      class={[
        "base:tabular-nums",
        { "base:text-ui-danger": props.left < 0, "base:text-ui-ink": props.left >= 0 },
      ]}
    >
      {props.left < 0 ? `${characters(-props.left)} too many.` : `${characters(props.left)} left.`}
    </span>
  );
}

function spokenRoom(left: number): string {
  if (left < 0) return "Your message is too long";
  if (left <= NEARLY_FULL) return `${NEARLY_FULL} characters or fewer left`;
  if (left <= COUNT_FROM) return `${COUNT_FROM} characters or fewer left`;
  return "";
}

/**
 * The box a message for support is written in. It grows with the words, and
 * counts down over the last 400 characters. It never cuts a paste short: a
 * message past the limit stays whole and says by how much. The count is shown
 * at each key and spoken at three points only. The browser is asked to keep
 * none of the words, so an unsent message goes when the page does.
 */
export default function MessageField(props: {
  label: string;
  value: string;
  error: string | undefined;
  readOnly: boolean;
  onInput: (value: string) => void;
  ref: (box: HTMLTextAreaElement) => void;
}): JSX.Element {
  const left = () => TEXT_LIMIT - props.value.trim().length;
  return (
    <div>
      <Field
        label={props.label}
        errors={props.error ? [props.error] : []}
        hint={
          <>
            Please leave out card numbers and health details.
            <Show when={left() <= COUNT_FROM}>
              {" "}
              <RoomLeft left={left()} />
            </Show>
          </>
        }
      >
        {(field) => (
          <Textarea
            {...field}
            ref={props.ref}
            size="form"
            resize="none"
            rows={5}
            autocomplete="off"
            value={props.value}
            readonly={props.readOnly}
            onInput={(event) => props.onInput(event.currentTarget.value)}
            class="field-sizing-content max-h-60 min-h-32 w-full wrap-anywhere"
          />
        )}
      </Field>
      <output class="base:sr-only">{spokenRoom(left())}</output>
    </div>
  );
}
