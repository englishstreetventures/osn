import UnreadDot from "@cire/ui/help/unread-dot";
import { For } from "solid-js";

import { helpStory } from "./help-panel.tsx";

export const meta = { title: "cire/ui/UnreadDot", layout: "padded" as const };

export const InAMenuRow = helpStory({
  title: "UnreadDot — in a menu row",
  intro:
    "Beside the word it belongs to. It draws nothing at zero, and one and three look the same: the number is for a screen reader.",
  draw: () => (
    <ul class="font-ui-body text-ui-base flex list-none flex-col gap-3 p-0">
      <For each={[0, 1, 3]}>
        {(count) => (
          <li class="flex items-center gap-2">
            Help
            <UnreadDot count={count} />
            <span class="text-ui-xs text-ui-ink-secondary ml-auto">count {count}</span>
          </li>
        )}
      </For>
    </ul>
  ),
});
