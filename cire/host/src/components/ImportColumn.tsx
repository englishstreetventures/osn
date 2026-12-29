import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** A spreadsheet's column by its heading, in the import's guide and report. */
export default function ImportColumn(props: { children: JSX.Element; required?: boolean }) {
  return (
    <code
      class={[
        "text-ui-xs rounded-hair font-ui-mono border px-1.5 py-0.5",
        {
          "text-gold-ink bg-gold/12 border-gold/45": props.required === true,
          "text-text-muted bg-bg/60 border-border": props.required !== true,
        },
      ]}
    >
      {props.children}
      <Show when={props.required === true}>
        <span aria-hidden="true">*</span>
        <span class="sr-only"> (mandatory)</span>
      </Show>
    </code>
  );
}
