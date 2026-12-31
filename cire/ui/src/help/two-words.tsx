import type { JSX } from "@solidjs/web";

/**
 * A button's word at rest and its word while it waits, one shown at a time. The
 * other holds its width, so nothing beside the button moves when they change.
 */
export default function TwoWords(props: {
  rest: string;
  busy: string;
  waiting: boolean;
}): JSX.Element {
  return (
    <span class="base:grid base:justify-items-center">
      <span>{props.waiting ? props.busy : props.rest}</span>
      <span aria-hidden="true" class="base:invisible base:h-0 base:overflow-hidden">
        {props.waiting ? props.rest : props.busy}
      </span>
    </span>
  );
}
