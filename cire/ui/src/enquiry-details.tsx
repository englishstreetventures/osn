import { detailRows, type EnquiryDetails as Details } from "@cire/dietary/enquiry-details";
import type { JSX } from "@solidjs/web";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import { cardBoxClass } from "./card";
import Eyebrow from "./eyebrow";

/**
 * What a couple chose to send with an enquiry, as labelled rows. The composer's
 * preview, the couple's thread and the vendor's thread all draw this, and the
 * enquiry email prints the same rows, so what the couple reads before Send is
 * what the vendor reads after it. Nothing is drawn for a detail left out.
 */
export default function EnquiryDetails(props: { details: Details }): JSX.Element {
  const rows = createMemo(() => detailRows(props.details));
  return (
    <Show when={rows().length > 0}>
      <dl class="base:m-0 base:grid base:grid-cols-[max-content_minmax(0,1fr)] base:items-baseline base:gap-x-4 base:gap-y-1.5">
        <For each={rows()} keyed={(row) => row.label}>
          {(row) => (
            <>
              <Eyebrow as="dt" tone="muted">
                {row().label}
              </Eyebrow>
              <For each={row().values} keyed={false}>
                {(value) => (
                  <dd class="base:col-start-2 base:m-0 base:font-ui-body base:text-ui-base base:text-ui-ink base:wrap-anywhere">
                    {value()}
                  </dd>
                )}
              </For>
            </>
          )}
        </For>
      </dl>
    </Show>
  );
}

/** {@link EnquiryDetails} in a sunk box under its own small heading, with room for a line beneath. */
export function EnquiryDetailsBox(props: {
  title: string;
  details: Details;
  /** The box stands inside a sheet or a dialog, so it takes the small nested corner. */
  nested?: boolean;
  children?: JSX.Element;
}): JSX.Element {
  const titleId = createUniqueId();
  return (
    <section
      aria-labelledby={titleId}
      class={`${cardBoxClass({ fill: "well", nested: props.nested })} base:flex base:flex-col base:gap-2 base:px-4 base:py-3`}
    >
      <Eyebrow as="h3" id={titleId}>
        {props.title}
      </Eyebrow>
      <EnquiryDetails details={props.details} />
      {props.children}
    </section>
  );
}
