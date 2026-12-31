import { epochMillisecondsToIso } from "@shared/temporal/iso";
import { EmptyState } from "@shared/ui/ui/empty-state";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import { cardClass } from "../card";
import { dividerLabel } from "../lib/message-time";
import { aboutLead, AboutRest, type HelpAbout } from "./about";
import StatusChip, { type HelpStatus } from "./status-chip";
import { Dot } from "./unread-dot";

/** One request in the list. It holds no message text. */
export interface HelpTicket {
  readonly id: string;
  readonly about: HelpAbout;
  readonly status: HelpStatus;
  /** When the last message came, in Unix milliseconds. */
  readonly date: number;
  /** Whether it holds an answer the person has not read. */
  readonly unread: boolean;
}

/**
 * The person's own requests for help, in the order the caller gives them. Each
 * is one press to open. An unread answer shows as a dot and in words. A row
 * keeps its element, and focus, when the list is read again.
 */
export default function TicketList(props: {
  tickets: readonly HelpTicket[];
  onOpen: (id: string) => void;
}): JSX.Element {
  return (
    <Show
      when={props.tickets.length > 0}
      fallback={
        <EmptyState
          title="No requests yet"
          description="When you ask for help, your request and our answer show here."
        />
      }
    >
      <ul class="base:flex base:list-none base:flex-col base:gap-2 base:p-0">
        <For each={props.tickets} keyed={(ticket) => ticket.id}>
          {(ticket) => (
            <li class="base:relative">
              <button
                type="button"
                data-skeleton="text"
                onClick={() => props.onOpen(ticket().id)}
                class={`${cardClass({ interactive: true, padding: "sm" })} w-full gap-1.5 max-[20rem]:p-2`}
              >
                <span class="base:flex base:flex-wrap base:items-start base:gap-x-3 base:gap-y-1.5">
                  <span
                    dir="auto"
                    class="base:min-w-0 base:flex-1 base:basis-32 base:font-ui-body base:text-ui-base base:leading-ui-snug base:font-medium base:text-ui-ink base:wrap-anywhere"
                  >
                    {aboutLead(ticket().about)}
                  </span>
                  <StatusChip status={ticket().status} />
                </span>
                <AboutRest about={ticket().about} />
                <span class="base:flex base:flex-wrap base:items-center base:gap-x-3 base:gap-y-1 base:font-ui-body base:text-ui-xs">
                  <Show when={ticket().unread}>
                    <span class="base:inline-flex base:items-center base:gap-1.5 base:font-medium base:text-ui-accent-ink">
                      <Dot />
                      New answer
                    </span>
                  </Show>
                  <time
                    datetime={epochMillisecondsToIso(ticket().date)}
                    class="base:ml-auto base:text-ui-ink-secondary"
                  >
                    {dividerLabel(ticket().date)}
                  </time>
                </span>
              </button>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}
