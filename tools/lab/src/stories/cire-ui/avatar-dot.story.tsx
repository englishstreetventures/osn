import { avatarTriggerClass } from "@cire/ui/avatar-trigger-class";
import AvatarDot from "@cire/ui/help/avatar-dot";
import { accountMenuName } from "@cire/ui/lib/support-requests";
import PersonAvatar from "@cire/ui/person-avatar";
import { For } from "solid-js";

import { helpStory } from "./help-panel.tsx";

export const meta = { title: "cire/ui/AvatarDot", layout: "padded" as const };

export const OnTheAccountMenu = helpStory({
  title: "AvatarDot — on the account menu",
  intro:
    "On the avatar's edge, cut out of the page's ground. The button says the number in its own name, shown beside it here.",
  draw: () => (
    <ul class="font-ui-body text-ui-sm flex list-none flex-col gap-3 p-0">
      <For each={[0, 1, 3]}>
        {(count) => (
          <li class="flex items-center gap-3">
            <button
              type="button"
              class={`${avatarTriggerClass} relative`}
              aria-label={accountMenuName(count)}
            >
              <PersonAvatar fallback="initial" name="Rosa" url={undefined} class="size-full" />
              <AvatarDot count={count} />
            </button>
            <span class="text-ui-ink-secondary">{accountMenuName(count)}</span>
          </li>
        )}
      </For>
    </ul>
  ),
});
