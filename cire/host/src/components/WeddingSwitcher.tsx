import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import type { WeddingSummary } from "../lib/wedding-summary";
import { warmSetupIn } from "./setup/setup-host";

function NameButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      class="group hover:bg-surface/60 transition-ui-colors flex min-w-0 items-center gap-2 rounded-sm px-2 py-1 duration-(--dur-fast) ease-(--ease-out) @max-[20rem]/frame:gap-0 @max-[20rem]/frame:px-1"
    />
  );
}

/**
 * The top bar's wedding context — which wedding is open, and the way to any
 * other one.
 *
 * The old chrome answered this with a full-width header band under a masthead
 * under a portal nav: three stacked rows before the first piece of content.
 * This is the same information as one control. The name is the trigger, so the
 * thing you read to know where you are is also the thing you press to leave.
 *
 * A menu rather than a `<select>`: each entry carries its slug as a second
 * line, and the list ends with a way back to the list view, neither of which an
 * option element can hold. The shared menu's accent look, as every portal
 * menu draws it, under a muted "Switch to" eyebrow.
 */
export default function WeddingSwitcher(props: {
  current: WeddingSummary;
  weddings: WeddingSummary[];
  onSelect: (wedding: WeddingSummary) => void;
  onAll: () => void;
}) {
  const others = () => props.weddings.filter((w) => w.id !== props.current.id);

  return (
    <DropdownMenu
      placement="bottom-start"
      gutter={8}
      onOpenChange={(open) => open && warmSetupIn(others())}
    >
      <DropdownMenuTrigger
        render={(attrs) => <NameButton {...attrs} />}
        aria-label={`${props.current.displayName}, switch wedding`}
      >
        <span class="font-display text-text text-ui-md leading-ui-none @max-[20rem]/frame:text-ui-sm @max-[20rem]/frame:leading-ui-tight min-w-0 truncate py-0.5 text-left font-light @max-[20rem]/frame:line-clamp-2 @max-[20rem]/frame:py-0 @max-[20rem]/frame:wrap-anywhere @max-[20rem]/frame:whitespace-normal @max-[14rem]/frame:line-clamp-3">
          {props.current.displayName}
        </span>
        <span
          aria-hidden="true"
          class="text-text-faint group-hover:text-gold-mark text-ui-xs transition-ui-colors shrink-0 duration-(--dur-fast) ease-(--ease-out)"
        >
          ▾
        </span>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        variant="accent"
        class="max-h-[min(24rem,70vh)] max-w-[calc(100vw-1rem)] min-w-[min(16rem,100vw-1rem)] overflow-y-auto"
      >
        <Show when={others().length > 0}>
          <DropdownMenuGroup>
            <DropdownMenuLabel tone="eyebrow">Switch to</DropdownMenuLabel>
            <For each={others()}>
              {(wedding) => (
                <DropdownMenuItem onSelect={() => props.onSelect(wedding)}>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span class="truncate max-[20rem]:wrap-anywhere max-[20rem]:whitespace-normal">
                      {wedding.displayName}
                    </span>
                    <span class="text-text-muted text-ui-xs tracking-ui-widest truncate uppercase max-[20rem]:wrap-anywhere max-[20rem]:whitespace-normal">
                      {wedding.slug}
                    </span>
                  </span>
                </DropdownMenuItem>
              )}
            </For>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
        </Show>

        <DropdownMenuItem onSelect={() => props.onAll()}>
          <span class="flex items-center gap-2">
            <span aria-hidden="true">←</span>
            All weddings
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
