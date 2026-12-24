import { useAuth } from "@osn/client/solid";
import {
  DropdownMenu,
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
import { createMemo, For, Show } from "solid-js";

import { openCreateProfile, preloadCreateProfile } from "../lib/create-profile";
import { profileCapLine, useProfileCapReached } from "../lib/profile-cap";
import { switching, switchToProfile } from "../lib/profile-switch";
import { signOut } from "../lib/sign-out";
import { getTokenClaims } from "../lib/utils";
import { ProfileAvatar } from "./Avatars";

/**
 * The signed-in account menu, shared by the desktop rail and the mobile top
 * bar: who is signed in, the account's profiles to switch between, a row to
 * add one, and Sign out, which says how it went in one toast (`lib/sign-out.ts`).
 * The caller supplies the trigger's content and styling; the menu itself is
 * identical in both shells.
 *
 * The profiles are the switcher: one `menuitemradio` row each, the active one
 * checked, and choosing another switches to it and closes the menu. The rows
 * follow the active profile, so a row is checked only once its switch has
 * landed; while one runs every row is disabled, in this menu and the other
 * shell's. A single profile is not a choice, so an account with one shows no
 * rows.
 *
 * The account's main profile says "Main profile" at the end of its row, before
 * the check, and so in the row's accessible name. A row is one line: where it
 * runs short the handle gives way first, down to 48px, then the name, each
 * ending in an ellipsis.
 *
 * "Add a profile" opens the create-profile sheet once the menu has closed and
 * handed focus back to its trigger, so the sheet gives focus back there when
 * it closes. The sheet's chunk is fetched as the menu opens. An account at
 * the cap osn-api sent with its list has no such row: in its place, a row
 * that cannot be chosen says it has reached its limit (`lib/profile-cap.ts`).
 */
export function AccountMenu(props: {
  triggerClass?: string;
  /**
   * The trigger's name, for a trigger whose content says nothing (the top
   * bar's avatar). A trigger that shows the name and handle needs none.
   */
  triggerLabel?: string;
  children: JSX.Element;
}) {
  const { session, logout, profiles, activeProfileId, mainProfileId, switchProfile } = useAuth();
  const claims = createMemo(() => getTokenClaims(session()?.accessToken ?? null));
  const all = () => profiles() ?? [];
  const capReached = useProfileCapReached();

  let addOnClose = false;

  function choose(id: string) {
    const profile = all().find((p) => p.id === id);
    if (profile) void switchToProfile(switchProfile, profile);
  }

  return (
    <DropdownMenu
      onOpenChange={(isOpen) => {
        if (!isOpen) return;
        addOnClose = false;
        preloadCreateProfile();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen || !addOnClose) return;
        addOnClose = false;
        void openCreateProfile();
      }}
    >
      <DropdownMenuTrigger
        class={props.triggerClass}
        aria-label={props.triggerLabel}
        data-account-menu=""
      >
        {props.children}
      </DropdownMenuTrigger>
      <DropdownMenuContent class="w-60">
        <DropdownMenuGroup>
          <DropdownMenuLabel tone="identity">@{claims().handle ?? "…"}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <Show when={all().length > 1}>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={activeProfileId() ?? ""} onChange={choose}>
            <For each={all()}>
              {(profile) => (
                <DropdownMenuRadioItem value={profile.id} disabled={switching()} closeOnSelect>
                  <span class="mr-2.5 inline-flex shrink-0">
                    <ProfileAvatar profile={profile} class="size-5" letters={1} decorative />
                  </span>
                  <Show when={profile.displayName}>
                    <span class="mr-1.5 min-w-0 truncate">{profile.displayName}</span>
                  </Show>
                  <span
                    class={[
                      "min-w-12 flex-1 truncate",
                      { "text-muted-foreground": !!profile.displayName },
                    ]}
                  >
                    @{profile.handle}
                  </span>
                  <Show when={profile.id === mainProfileId()}>
                    <span class="text-muted-foreground text-meta mr-1.5 ml-2 shrink-0 last:mr-0">
                      Main profile
                    </span>
                  </Show>
                </DropdownMenuRadioItem>
              )}
            </For>
          </DropdownMenuRadioGroup>
        </Show>
        <Show when={all().length <= 1}>
          <DropdownMenuSeparator />
        </Show>
        <Show
          when={capReached() !== null}
          fallback={
            <DropdownMenuItem
              onSelect={() => {
                addOnClose = true;
              }}
            >
              <span class="text-subtle mr-2.5 inline-flex size-5 shrink-0 items-center justify-center">
                <PlusIcon />
              </span>
              Add a profile
            </DropdownMenuItem>
          }
        >
          <DropdownMenuItem disabled>{profileCapLine(capReached()!)}</DropdownMenuItem>
        </Show>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void signOut(logout)}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PlusIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="h-3.5 w-3.5"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}
