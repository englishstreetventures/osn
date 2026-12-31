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
  DropdownMenuHandle,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  type DropdownMenuHandleValue,
} from "@shared/ui/ui/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { For, onSettled, Show } from "solid-js";

import { accountName } from "../lib/account-name";
import { OSN_ACCOUNT_URL } from "../lib/osn";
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
  return <button type="button" {...props} class={`${avatarTriggerClass} relative`} />;
}

function buildVersion(): string {
  const sha = import.meta.env.PUBLIC_BUILD_SHA?.trim();
  return sha ? sha.slice(0, 7) : "local";
}

/**
 * The top bar's account affordance: an avatar button opening a menu with
 * everything scoped to the person rather than to an organisation — appearance,
 * haptics, help, account, sign out.
 *
 * Sign out lives here, not as a button in the bar beside "Listings" and
 * "Enquiries": there it would put "who am I" housekeeping on the same axis as
 * "what am I working on", one mis-click apart. The menu splits the two and
 * leaves the bar for the work.
 *
 * ## Account management is a link out, not a view
 *
 * The host portal's equivalent row opens an in-portal security panel. There is
 * no such panel here and there should not be: passkeys and recovery codes are
 * bound to the `musubi.social` RP ID, so every ceremony has to run on musubi's
 * own origin anyway. A row that opened a local screen whose every button then
 * redirected would be a hop that exists only to be got past. The shared link
 * row adds `noopener noreferrer` to a new tab itself, so the other origin gets
 * no `window.opener`.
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
  /** How many answers to the vendor's requests wait unread. */
  unreadAnswers?: number;
  onSignOut: () => void;
  /**
   * Open as soon as this mounts, with focus on the panel, as a press on the
   * trigger would.
   *
   * Set by `TopBar` when the vendor clicked the placeholder before this chunk
   * had landed. Without it that click is simply swallowed — the button they
   * pressed is replaced by a different button that is not open — and a control
   * that ignores the first press is worse than one that took a moment to arrive.
   */
  autoOpen?: boolean;
}) {
  let menu!: DropdownMenuHandleValue;
  const keepMenu = (handle: DropdownMenuHandleValue) => {
    menu = handle;
  };

  onSettled(() => {
    if (!props.autoOpen) return;
    requestAnimationFrame(() => menu.open(true));
  });

  const unread = () => (props.onHelp ? (props.unreadAnswers ?? 0) : 0);
  const name = () => accountName(props.session);
  const detail = () => {
    const s = props.session;
    if (!s) return null;
    if (s.displayName) return s.handle ? `@${s.handle}` : s.email;
    return s.handle ? s.email : null;
  };

  return (
    <DropdownMenu placement="bottom-end" gutter={8}>
      <DropdownMenuHandle ref={keepMenu} />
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
        <DropdownMenuItem as="a" href={`${OSN_ACCOUNT_URL}/settings`} target="_blank">
          Account &amp; passkeys
          <span aria-hidden="true" class="text-text-muted text-ui-xs ml-auto">
            ↗
          </span>
          <span class="sr-only">(opens Musubi in a new tab)</span>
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
