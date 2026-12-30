import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { epochMilliseconds } from "@shared/temporal/now";
import { Card } from "@shared/ui/ui/card";
import { For, Show } from "solid-js";

import { createRead } from "../lib/read";
import { fetchCommsSummary } from "../lib/rsvps";

function formatRelative(iso: string): string {
  const diff = epochMilliseconds() - isoToEpochMilliseconds(iso);
  if (Number.isNaN(diff)) return "";
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

/**
 * Renders the configured comms channels and any blasts the organiser
 * has sent. Sits directly above the event chat on the detail page.
 */
export function CommsSummary(props: { eventId: string }) {
  const data = createRead(() => props.eventId, fetchCommsSummary);

  return (
    <Card padding="sm">
      <div class="mb-2 flex items-center justify-between">
        <h3 class="text-foreground text-sm font-semibold">Announcements</h3>
        <Show when={data()?.channels}>
          {(channels) => (
            <span class="text-muted-foreground text-xs">via {channels().join(" + ")}</span>
          )}
        </Show>
      </div>
      <Show
        when={(data()?.blasts.length ?? 0) > 0}
        fallback={
          <p class="text-muted-foreground text-xs">
            The organiser hasn't sent any announcements yet.
          </p>
        }
      >
        <ul class="flex flex-col gap-2">
          <For each={data()!.blasts.slice(0, 3)}>
            {(blast) => (
              <li class="border-primary/40 border-l-2 pl-3 text-sm">
                <p class="text-foreground break-words whitespace-pre-wrap">{blast.body}</p>
                <p class="text-muted-foreground text-ui-xs mt-0.5 font-mono tracking-wide uppercase">
                  {[blast.channel, formatRelative(blast.createdAt)].filter(Boolean).join(" · ")}
                </p>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Card>
  );
}
