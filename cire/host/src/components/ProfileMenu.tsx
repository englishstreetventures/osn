import { avatarTriggerClass } from "@cire/ui/avatar-trigger-class";
import AvatarDot from "@cire/ui/help/avatar-dot";
import UnreadDot from "@cire/ui/help/unread-dot";
import { accountMenuName } from "@cire/ui/lib/support-requests";
import PersonAvatar from "@cire/ui/person-avatar";
import type { RpSession } from "@shared/rp-auth";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";

import {
  hapticsEnabled,
  setHapticsEnabled,
  setThemePreference,
  type ThemePreference,
  themePreference,
} from "../lib/preferences";
import { haptic, hapticsAvailable } from "../lib/touch-feedback";

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function AvatarButton(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props} class={`${avatarTriggerClass} relative size-(--bar-button)`} />
  );
}

function buildVersion(): string {
  const sha = import.meta.env.PUBLIC_BUILD_SHA?.trim();
  return sha ? sha.slice(0, 7) : "local";
}

/**
 * The top bar's account affordance: an avatar button opening a menu with
 * everything scoped to the person rather than to a wedding — appearance,
 * haptics, help, security, removing their Cire data, sign out. In a portal-wide
 * nav row next to Weddings they would put "who am I" housekeeping on the same
 * axis as "what am I working on"; an avatar menu splits the two and leaves the
 * bar for the work.
 *
 * The trigger shows the account's avatar when the session carries one, else the
 * first letter of whatever identifies the account best (display name, then
 * handle, then email), drawn by `@cire/ui`'s `PersonAvatar`. The menu head names the account so a host juggling two OSN accounts
 * can tell which one is signed in before acting on it.
 *
 * The shared menu's accent look, as every portal menu draws it: full-ink rows,
 * the highlighted one a gold wash with readable gold, a muted eyebrow over the
 * theme choices, the shared `Switch`'s own track and thumb on the haptics row.
 */
export default function ProfileMenu(props: {
  session: RpSession | null | undefined;
  /** Opens Help. Absent while Help is closed, and the row and the dot with it. */
  onHelp?: (() => void) | undefined;
  /** The Help row is under the pointer, or highlighted: a press may follow. */
  onHelpNear?: () => void;
  /** How many answers to the person's requests wait unread. */
  unreadAnswers?: number;
  onSecurity: () => void;
  /** Opens "Remove my Cire data" (`#/remove-data`). */
  onRemoveData: () => void;
  onSignOut: () => void;
}) {
  const name = () =>
    props.session?.displayName ?? props.session?.handle ?? props.session?.email ?? "Your account";
  const detail = () => {
    const s = props.session;
    if (!s) return null;
    if (s.displayName) return s.handle ? `@${s.handle}` : s.email;
    return s.handle ? s.email : null;
  };
  const unread = () => (props.onHelp ? (props.unreadAnswers ?? 0) : 0);
  return (
    <DropdownMenu placement="bottom-end" gutter={8}>
      <DropdownMenuTrigger
        render={(attrs) => <AvatarButton {...attrs} />}
        aria-label={accountMenuName(unread())}
      >
        <PersonAvatar
          fallback="initial"
          name={name()}
          url={props.session?.avatarUrl}
          class="size-full"
        />
        <AvatarDot count={unread()} />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        variant="accent"
        class="max-h-[calc(100svh-4.5rem)] max-w-[calc(100vw-1rem)] min-w-[min(13rem,100vw-1rem)] overflow-y-auto"
      >
        <div class="flex flex-col gap-0.5 px-3 pt-2 pb-2.5">
          <span class="font-body text-text text-ui-sm truncate">{name()}</span>
          <Show when={detail()}>
            {(line) => <span class="font-body text-text-muted text-ui-xs truncate">{line()}</span>}
          </Show>
        </div>
        <DropdownMenuSeparator />

        <DropdownMenuGroup>
          <DropdownMenuLabel tone="eyebrow">Appearance</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={themePreference()}
            onChange={(next) => setThemePreference(next as ThemePreference, { fade: true })}
          >
            <For each={THEME_OPTIONS}>
              {(option) => (
                <DropdownMenuRadioItem value={option.value} closeOnSelect={false}>
                  {option.label}
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>

        <Show when={hapticsAvailable()}>
          <DropdownMenuCheckboxItem
            checked={hapticsEnabled()}
            indicator="switch"
            onChange={(checked) => {
              setHapticsEnabled(checked);
              if (checked) haptic("commit");
            }}
          >
            Haptics
          </DropdownMenuCheckboxItem>
        </Show>

        <DropdownMenuSeparator />
        <Show when={props.onHelp}>
          <DropdownMenuItem
            class="justify-between"
            onPointerEnter={() => props.onHelpNear?.()}
            onFocus={() => props.onHelpNear?.()}
            onSelect={() => props.onHelp?.()}
          >
            Help <UnreadDot count={unread()} />
          </DropdownMenuItem>
        </Show>
        <DropdownMenuItem onSelect={() => props.onSecurity()}>
          Security &amp; passkeys
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => props.onRemoveData()}>
          Remove my Cire data
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => props.onSignOut()}>Sign out</DropdownMenuItem>
        <DropdownMenuSeparator />
        <p
          class="font-body text-text-muted text-ui-xs px-3 pt-1.5 pb-2 tabular-nums"
          translate="no"
        >
          Version {buildVersion()}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
