import { For, Show } from "solid-js";

import type { SeatFace } from "../lib/hosts-store";
import { mentionName, segments, UNNAMED_MENTION } from "../lib/mentions";

interface MentionTextProps {
  notes: string;
  /** The seat, when the reader was given it. */
  seatOf: (hostId: string) => SeatFace | undefined;
  /** The reader's own seat. */
  viewerHostId: string | null;
}

/**
 * A task's notes with each mention read as the person's name: on the run sheet
 * and in a task's details, in the muted ink their line takes.
 *
 * A mention is a name in the body ink. The reader's own says so in words, "Ana
 * Okafor (you)" or "you" when no name is known, and is heavier and on a tint
 * besides, so colour is never what tells it apart. A seat with no name to give,
 * one that has left the wedding among them, reads "a co-host"; an id is never
 * shown.
 */
export default function MentionText(props: MentionTextProps) {
  return (
    <p class="font-body text-text-muted text-ui-sm wrap-break-word whitespace-pre-line">
      <MentionWords {...props} />
    </p>
  );
}

/** The same words with no paragraph of their own, for a line that says more
 *  than the notes. */
export function MentionWords(props: MentionTextProps) {
  return (
    <For each={segments(props.notes)}>
      {(segment) => {
        if (segment.kind === "text") return segment.text;
        const name = () => mentionName(props.seatOf(segment.hostId));
        return (
          <Show
            when={segment.hostId === props.viewerHostId}
            fallback={
              <span
                data-mention="other"
                class={["text-text", { "whitespace-nowrap": name() === null }]}
              >
                {name() ?? UNNAMED_MENTION}
              </span>
            }
          >
            <mark
              data-mention="you"
              class="bg-gold/15 text-text rounded-hair box-decoration-clone px-1 py-0.5 font-medium"
            >
              {name() ? `${name()} (you)` : "you"}
            </mark>
          </Show>
        );
      }}
    </For>
  );
}
