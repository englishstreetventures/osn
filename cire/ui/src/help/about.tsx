import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

/** What a request is about, in words: a caller turns its keys into these. */
export interface HelpAbout {
  /** The screen the person was on: "Guests". */
  readonly page: string;
  /** The one thing on it: a wedding's or a listing's name. */
  readonly subject?: string | undefined;
  /** Which one that is, by id. Its name can arrive late, or change. */
  readonly subjectId?: string | undefined;
  /** Why they were sent here, when a screen sent them: "Our plan is full". */
  readonly reason?: string | undefined;
}

/** The words that stand for a request where it has no title of its own: the reason when there is one, else the page. */
export const aboutLead = (about: HelpAbout): string => about.reason || about.page;

const aboutRest = (about: HelpAbout): readonly string[] =>
  [about.reason ? about.page : undefined, about.subject].filter(
    (part): part is string => part !== undefined && part !== "",
  );

/** The rest of what a request is about, on one line, after {@link aboutLead}. Draws nothing when there is no more. */
export function AboutRest(props: { about: HelpAbout }): JSX.Element {
  return (
    <Show when={aboutRest(props.about).length > 0}>
      <span class="base:font-ui-body base:text-ui-sm base:leading-ui-snug base:text-ui-ink-secondary base:wrap-anywhere">
        <For each={aboutRest(props.about)}>
          {(part, place) => (
            <>
              <Show when={place() > 0}>
                <span aria-hidden="true"> · </span>
                <span class="base:sr-only">, </span>
              </Show>
              <bdi>{part}</bdi>
            </>
          )}
        </For>
      </span>
    </Show>
  );
}
