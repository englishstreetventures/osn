import type { JSX } from "@solidjs/web";
import { children, createUniqueId, For, Show, untrack } from "solid-js";

import { LABEL_BASE, LABEL_SIZE_MD, LABEL_TONE_DEFAULT } from "./label-classes";

/**
 * What {@link Field} hands its child: everything the control needs in order to
 * be named, described and marked wrong. Spread it onto the control.
 */
export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": "true" | undefined;
}

export interface FieldProps {
  /**
   * JSX rather than a string: a label often carries a lower-case qualifier —
   * "Note (optional)", "events.csv (optional)" — that has to opt out of the
   * default label's `uppercase`.
   */
  label: JSX.Element;
  /** A standing note under the control — a format, a unit, a consequence, a running total. */
  hint?: JSX.Element;
  /** What is wrong with what is in the box. Announced, and it turns the control's border. */
  errors?: readonly string[];
  /**
   * Visually hide the label but keep it for a screen reader — for a control
   * whose column heading already says what it is. Never for one where nothing
   * else does: this hides the label, it does not remove the need for one.
   */
  labelHidden?: boolean;
  /**
   * How the label looks. `caps` (the default) is cire's small-caps label in the
   * secondary ink. `plain` is what `Label` draws by default — the words as
   * written, full ink, weight 500, the control type step — for an app whose
   * forms put a `Label` over each control. Only the label changes: the hint,
   * the errors, the gaps and the wiring are the same in both. `labelHidden`
   * wins over either.
   */
  labelTreatment?: "caps" | "plain";
  class?: string;
  /**
   * Called once, when the field mounts. Spread what it hands you onto the
   * control; the two `aria-*` values are getters, so they keep updating.
   */
  children: (field: FieldControlProps) => JSX.Element;
}

const LABEL =
  "base:font-ui-body base:text-ui-ink-secondary base:text-ui-xs " +
  "base:tracking-ui-wider base:uppercase";

const PLAIN_LABEL = `${LABEL_BASE} ${LABEL_TONE_DEFAULT} ${LABEL_SIZE_MD}`;

/** The label, the control, the hint and the errors — in that order, wired. */
export function Field(props: FieldProps) {
  const id = createUniqueId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  const hint = children(() => props.hint);
  const hasErrors = () => (props.errors?.length ?? 0) > 0;

  const describedBy = () => {
    const parts = [hasErrors() ? errorId : undefined, hint() ? hintId : undefined].filter(Boolean);
    return parts.length > 0 ? parts.join(" ") : undefined;
  };

  const control = untrack(() =>
    props.children({
      id,
      get "aria-describedby"() {
        return describedBy();
      },
      get "aria-invalid"() {
        return hasErrors() ? "true" : undefined;
      },
    }),
  );

  return (
    <div class={`base:flex base:flex-col base:gap-1.5${props.class ? ` ${props.class}` : ""}`}>
      <label
        for={id}
        class={
          props.labelHidden
            ? "base:sr-only"
            : props.labelTreatment === "plain"
              ? PLAIN_LABEL
              : LABEL
        }
      >
        {props.label}
      </label>
      {control}
      <Show when={hint()}>
        <p
          id={hintId}
          class="base:font-ui-body base:text-ui-ink-secondary base:text-ui-xs base:leading-ui-snug"
        >
          {hint()}
        </p>
      </Show>
      <Show when={hasErrors()}>
        <div id={errorId} role="alert" class="base:flex base:flex-col base:gap-0.5">
          <For each={props.errors}>
            {(message) => (
              <p class="base:font-ui-body base:text-ui-danger base:text-ui-sm">{message}</p>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

export interface FieldsetProps {
  /** JSX for the same reason {@link FieldProps.label} is. */
  legend: JSX.Element;
  class?: string;
  children: JSX.Element;
}

/**
 * A group of controls that answer one question — a radio set, a column of
 * category checkboxes.
 *
 * A `<fieldset>` rather than a `<div>` with a heading, because the grouping is
 * what a screen reader needs in order to announce "Categories" before each
 * option rather than reading fourteen unrelated checkboxes. The browser's
 * default border and padding come off; the legend looks like a default `Field`
 * label so the two line up in a column of fields.
 */
export function Fieldset(props: FieldsetProps) {
  return (
    <fieldset
      class={`base:m-0 base:flex base:flex-col base:gap-1.5 base:border-0 base:p-0${props.class ? ` ${props.class}` : ""}`}
    >
      <legend class={`${LABEL} base:mb-1.5`}>{props.legend}</legend>
      {props.children}
    </fieldset>
  );
}
