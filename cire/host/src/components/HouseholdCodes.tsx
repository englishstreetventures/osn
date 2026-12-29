import { proseLinkClass } from "@cire/ui/button";
import { createUniqueId, Show } from "solid-js";

import { CODE_STYLES } from "../lib/code-styles";
import { followInApp, type InAppLink } from "../lib/link-click";
import type { CodeStyle } from "../lib/wedding-summary";
import { hintClass } from "./MonthField";

/**
 * The style the wedding's new household codes are made in, in Settings, and an owner's way
 * to the page that changes it. A change replaces every code, so it is made
 * there, behind that page's warning. Draws nothing for a style it was not told
 * or does not know.
 */
export default function HouseholdCodes(props: {
  style: CodeStyle | undefined;
  /** Invite › Codes. Left out for anyone who may not change the style. */
  codesPage?: InAppLink;
}) {
  const headingId = createUniqueId();
  const words = () => CODE_STYLES.find((style) => style.value === props.style);
  return (
    <Show when={words()}>
      {(style) => (
        <section
          aria-labelledby={headingId}
          class="border-border flex flex-col gap-2 border-t pt-5"
        >
          <h3 id={headingId} class="font-display text-text text-ui-md leading-ui-tight font-light">
            Household codes
          </h3>
          <p class={hintClass}>
            Style for new codes: {style().label}. {style().hint}
            <Show when={props.codesPage}>
              {(page) => (
                <>
                  {" "}
                  <a
                    href={page().href}
                    class={proseLinkClass()}
                    onClick={(event) => followInApp(page())(event)}
                  >
                    Change the codes&apos; style
                  </a>
                </>
              )}
            </Show>
          </p>
        </section>
      )}
    </Show>
  );
}
